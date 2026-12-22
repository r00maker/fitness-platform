import { useEffect, useMemo, useState } from "react";
import { describePackage } from "@studio/shared";
import { api, fileUrl, upload, type ApiError, type Flag } from "../lib/api";
import { plural } from "../lib/format";
import { Notice } from "./ui";
import { useConfirm } from "./Confirm";
import { Modal } from "./Modal";

/**
 * Setting up a package type, changing one, or copying one. As in the preview: a name, description,
 * photo, category and price; one-time or recurring; a class pack or unlimited; how long it lasts
 * and when the countdown starts; and, under More options, sharing, a weekly limit and which
 * classes it covers. "What clients see" reads exactly as the buying page will.
 *
 * Anything can change. Once sold, a change can apply to new sales, packages clients already have,
 * or both, and the API judges what it would do: fine, ask first (saying who's affected) or refused
 * (with why). Those warnings show here as options are chosen (POST /package-plans/:id/check), before
 * Save. Where a change would make one package type run two ways, "Make a new package type" sets one
 * up from these settings instead, and can stop selling the original.
 */
export interface Plan {
  id: string; name: string; description: string | null; photoFileId: string | null; photoUrl: string | null; categoryId: string | null;
  billing: "one_time" | "recurring"; kind: "credits" | "unlimited"; credits: number | null; priceCents: number; price: string;
  validityValue: number | null; validityUnit: "days" | "weeks" | "months" | null; startsOn: "purchase" | "first_booking"; activateWithinDays: number | null;
  maxUsers: number; sharingMode: "pool" | "allocated" | null; weeklyLimit: number | null; classTypeIds: string[]; onSale: boolean; archivedAt: string | null;
  rolloverCap: number | null; commitmentCycles: number | null; earlyCancelFeeMode: "none" | "flat" | "remaining"; earlyCancelFeeCents: number | null;
  terms: string[]; usage?: { clientsUsing: number; timesSold: number; lastSoldAt: string | null; suggestArchive: boolean };
}
export interface Category { id: string; name: string; description: string | null }
interface ClassType { id: string; name: string; color: string; kind: string }

type Draft = Omit<Plan, "id" | "price" | "photoUrl" | "archivedAt" | "terms" | "usage"> & { expires: boolean };
const UNITS = ["days", "weeks", "months"] as const;
const SHARE_SIZES = [1, 2, 3, 4, 5, 6, 8, 10];
/** Everything that can change (schemas.updatePackagePlan). */
const CHANGEABLE = ["name", "description", "photoFileId", "categoryId", "priceCents", "onSale", "billing", "kind", "startsOn", "sharingMode", "credits", "validityValue", "validityUnit", "activateWithinDays", "maxUsers", "weeklyLimit", "classTypeIds", "rolloverCap", "commitmentCycles", "earlyCancelFeeMode", "earlyCancelFeeCents"] as const;

const blank: Draft = {
  name: "", description: "", photoFileId: null, categoryId: null, billing: "one_time", kind: "credits", credits: 10, priceCents: 0,
  validityValue: 3, validityUnit: "months", startsOn: "purchase", activateWithinDays: null, maxUsers: 1, sharingMode: null, weeklyLimit: null,
  classTypeIds: [], onSale: true, rolloverCap: null, commitmentCycles: null, earlyCancelFeeMode: "none", earlyCancelFeeCents: null, expires: true,
};
const fromPlan = (p: Plan): Draft => {
  const { id: _i, price: _p, photoUrl: _u, archivedAt: _a, terms: _t, usage: _s, ...rest } = p;
  return { ...rest, description: p.description ?? "", expires: !!p.validityValue };
};
const toDollars = (cents: number | null) => (cents == null ? "" : (cents / 100).toFixed(cents % 100 ? 2 : 0));
const toCents = (v: string) => Math.round(Number(v || 0) * 100);

/** What the form sends: the draft tidied to the rules (e.g. nothing about expiry if it doesn't expire). */
function clean(d: Draft) {
  const rec = d.billing === "recurring";
  const expires = d.kind === "unlimited" || rec || d.expires;
  const firstBooking = !rec && expires && d.startsOn === "first_booking";
  const commit = rec ? d.commitmentCycles : null;
  return {
    name: d.name.trim(), description: d.description?.trim() || null, photoFileId: d.photoFileId, categoryId: d.categoryId, billing: d.billing, kind: d.kind,
    credits: d.kind === "credits" ? d.credits : null, priceCents: d.priceCents,
    validityValue: expires ? d.validityValue : null, validityUnit: expires ? d.validityUnit : null,
    startsOn: firstBooking ? "first_booking" as const : "purchase" as const, activateWithinDays: firstBooking ? d.activateWithinDays : null,
    maxUsers: d.maxUsers, sharingMode: d.maxUsers > 1 && d.kind === "credits" ? (d.sharingMode ?? "pool") : null, weeklyLimit: d.weeklyLimit,
    classTypeIds: d.classTypeIds, onSale: d.onSale,
    rolloverCap: rec && d.kind === "credits" ? d.rolloverCap || null : null, commitmentCycles: commit,
    earlyCancelFeeMode: rec && (commit ?? 0) > 1 ? d.earlyCancelFeeMode : "none" as const,
    earlyCancelFeeCents: rec && (commit ?? 0) > 1 && d.earlyCancelFeeMode === "flat" ? d.earlyCancelFeeCents : null,
  };
}

export function PackageForm({ existing, copyOf, categories, currency, onClose, onDone }: {
  existing?: Plan; copyOf?: Plan; categories: Category[]; currency: string; onClose(): void; onDone(msg: string): void;
}) {
  const [d, setD] = useState<Draft>(() => existing ? fromPlan(existing) : copyOf ? { ...fromPlan(copyOf), name: `${copyOf.name} (copy)`, onSale: true } : { ...blank, categoryId: categories[0]?.id ?? null });
  const [types, setTypes] = useState<ClassType[]>([]);
  const [more, setMore] = useState(() => d.maxUsers > 1 || !!d.weeklyLimit || d.classTypeIds.length > 0);
  const [applyTo, setApplyTo] = useState<"new" | "existing" | "both">("new");
  const [tell, setTell] = useState(true);
  const [photo, setPhoto] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  /** Editing turned into setting up a new package type from these settings. */
  const [asNew, setAsNew] = useState(false);
  const [stopOld, setStopOld] = useState(true);
  const [check, setCheck] = useState<{ flags: Flag[]; blocked: string | null } | null>(null);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const editing = existing && !asNew ? existing : undefined;
  const sold = existing?.usage?.clientsUsing ?? 0;
  const everSold = (existing?.usage?.timesSold ?? 0) > 0;
  const rec = d.billing === "recurring";
  const expires = d.kind === "unlimited" || rec || d.expires;

  useEffect(() => { api<ClassType[]>("GET", "/class-types").then((t) => setTypes(t.filter((x) => x.kind !== "appointment")), () => setTypes([])); }, []);
  useEffect(() => {
    if (!d.photoFileId) { setPhoto(null); return; }
    let url: string | null = null;
    fileUrl(`/v1/files/${d.photoFileId}`).then((u) => { url = u; setPhoto(u); }, () => setPhoto(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [d.photoFileId]);

  const out = clean(d);
  /** What's changed, as the API takes it. */
  const changes = useMemo(() => {
    if (!editing) return {};
    const before = clean(fromPlan(editing)) as Record<string, unknown>;
    const ch: Record<string, unknown> = {};
    for (const k of CHANGEABLE) if (JSON.stringify((out as Record<string, unknown>)[k]) !== JSON.stringify(before[k])) ch[k] = (out as Record<string, unknown>)[k];
    // The number and unit go together.
    if ("validityValue" in ch || "validityUnit" in ch) { ch.validityValue = out.validityValue; ch.validityUnit = out.validityUnit; }
    return ch;
  }, [JSON.stringify(out), editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const changeKey = JSON.stringify(changes);
  // What the change would do, shown before Save.
  useEffect(() => {
    if (!editing || changeKey === "{}") { setCheck(null); return; }
    let live = true;
    const t = setTimeout(() => {
      api<{ flags: Flag[]; blocked: string | null }>("POST", `/package-plans/${editing.id}/check`, { changes: JSON.parse(changeKey), applyTo, notifyClients: tell })
        .then((r) => live && setCheck(r), (e: ApiError) => live && setCheck({ flags: [], blocked: e.message }));
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [changeKey, applyTo, tell, editing]);
  const terms = useMemo(() => describePackage(out, out.classTypeIds.map((id) => types.find((t) => t.id === id)?.name ?? "").filter(Boolean), (c) => `${currency} ${(c / 100).toFixed(2)}`), [JSON.stringify(out), types, currency]); // eslint-disable-line react-hooks/exhaustive-deps
  const per = rec && d.validityValue && d.validityUnit ? (d.validityValue === 1 ? `a ${d.validityUnit.replace(/s$/, "")}` : `every ${d.validityValue} ${d.validityUnit}`) : "";

  const choosePhoto = async (f: File | undefined) => {
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) { setProblem("Photos need to be JPG, PNG or WebP."); return; }
    if (f.size > 2 * 1024 * 1024) { setProblem("That photo is too big. The limit is 2 MB."); return; }
    setUploading(true); setProblem(null);
    try { set({ photoFileId: (await upload(f, "package_photo")).id }); } catch (e) { setProblem((e as ApiError).message); } finally { setUploading(false); }
  };

  const save = () => {
    if (!out.name) { setProblem("Give the package a name."); return; }
    if (d.kind === "credits" && !(out.credits && out.credits >= 1)) { setProblem("How many classes does it include?"); return; }
    if (expires && !(out.validityValue && out.validityValue >= 1)) { setProblem(rec ? "How often does it renew? e.g. every 1 month." : "How long is it valid for?"); return; }
    setProblem(null);
    if (!editing) {
      const from = existing;
      void confirm.run(async () => {
        await api("POST", "/package-plans", out);
        // Set up as a new package type instead of changing the original: stop selling the original if asked.
        if (from && stopOld && from.onSale) await api("PATCH", `/package-plans/${from.id}`, { changes: { onSale: false }, applyTo: "new" });
      }, () => onDone(from ? `${out.name} is ${out.onSale ? "ready to sell" : "set up"}.${stopOld && from.onSale ? ` ${from.name} is no longer on sale; clients who have it keep using it.` : ""}` : `${out.name} is ${out.onSale ? "ready to sell" : "set up (not on sale yet)"}.`));
      return;
    }
    if (check?.blocked) { setProblem(check.blocked); return; }
    if (changeKey === "{}") { onClose(); return; }
    void confirm.run(
      (ack) => api<{ packagesChanged?: number }>("PATCH", `/package-plans/${editing.id}`, { changes, applyTo, notifyClients: tell, acknowledge: ack }),
      () => onDone(!everSold ? "Saved." : applyTo === "new" ? "Saved for new sales. Packages clients already have are unchanged." : "Saved. Clients' packages have been updated."),
    );
  };
  const makeNew = () => {
    setAsNew(true);
    if (existing && d.name.trim() === existing.name) set({ name: `${existing.name} (new)` });
  };

  const radio = <K extends keyof Draft>(name: K, value: Draft[K], title: string, sub: string) => (
    <label className={`opt${d[name] === value ? " on" : ""}`}>
      <input type="radio" name={String(name)} checked={d[name] === value} onChange={() => set({ [name]: value } as Partial<Draft>)} />
      <span><b>{title}</b><span className="hint">{sub}</span></span>
    </label>
  );

  return (
    <Modal title={editing ? `Edit ${editing.name}` : asNew && existing ? `New package type from ${existing.name}` : copyOf ? `Copy ${copyOf.name}` : "New package type"} wide onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || uploading || !!(editing && check?.blocked)}>{editing ? "Save changes" : "Create package type"}</button>
    </>}>
      <div className="formgrid">
        <label className="fld full">Package name
          <input aria-label="Package name" maxLength={120} value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. 10-class pack" />
        </label>
        <label className="fld full"><span>Description <span className="hint">(optional)</span></span>
          <textarea maxLength={2000} value={d.description ?? ""} onChange={(e) => set({ description: e.target.value })} placeholder="What clients read before buying: who it's for, what's included, anything to know." />
        </label>
        <div className="fld full"><span>Photo <span className="hint">(optional)</span></span>
          <div className="row">
            {photo && <img className="pkphoto" src={photo} alt="" />}
            <label className="btn">{uploading ? "Uploading…" : d.photoFileId ? "Change photo" : "Upload a photo"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void choosePhoto(e.target.files?.[0])} /></label>
            {d.photoFileId && <button type="button" className="btn ghost sm" onClick={() => set({ photoFileId: null })}>Remove</button>}
            <span className="hint">JPG, PNG or WebP, up to 2 MB.</span>
          </div>
        </div>
        <label className="fld">Category
          <select aria-label="Category" value={d.categoryId ?? ""} onChange={(e) => set({ categoryId: e.target.value || null })}>
            <option value="">No category</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="fld">Price ({currency}){per ? ` ${per}` : ""}
          <input aria-label="Price" type="number" inputMode="decimal" min={0} step="0.01" value={toDollars(d.priceCents)} onChange={(e) => set({ priceCents: toCents(e.target.value) })} />
        </label>
      </div>

      <fieldset className="plainset"><legend>How it's paid</legend>
        <div className="optgrid">
          {radio("billing", "one_time", "One-time", "Bought once, used until it runs out or expires")}
          {radio("billing", "recurring", "Recurring", "A membership that renews until it's stopped")}
        </div>
      </fieldset>
      <fieldset className="plainset"><legend>Type</legend>
        <div className="optgrid">
          {radio("kind", "credits", "Class pack", rec ? "A set number of classes each period" : "A set number of classes")}
          {radio("kind", "unlimited", "Unlimited", "As many as they like while it's valid")}
        </div>
      </fieldset>

      <div className="formgrid">
        {d.kind === "credits" && (
          <label className="fld">{rec ? "Classes each period" : "Number of classes"}
            <input aria-label={rec ? "Classes each period" : "Number of classes"} type="number" inputMode="numeric" min={1} max={1000} value={d.credits ?? ""} onChange={(e) => set({ credits: Number(e.target.value) || null })} />
          </label>
        )}
        <div className="fld"><span>{rec ? "Renews every" : "Valid for"}</span>
          <div className="row">
            {d.kind === "credits" && !rec && <label className="check"><input type="checkbox" checked={d.expires} onChange={(e) => set({ expires: e.target.checked })} /> Expires</label>}
            {expires ? <>
              <input aria-label="How many" type="number" inputMode="numeric" min={1} max={1000} style={{ width: 80 }} value={d.validityValue ?? ""} onChange={(e) => set({ validityValue: Number(e.target.value) || null })} />
              <select aria-label="Days, weeks or months" style={{ width: "auto" }} value={d.validityUnit ?? "months"} onChange={(e) => set({ validityUnit: e.target.value as Draft["validityUnit"] })}>{UNITS.map((u) => <option key={u} value={u}>{u}</option>)}</select>
            </> : <span className="muted">Never expires</span>}
          </div>
        </div>
        {rec && d.kind === "credits" && (
          <label className="fld">Unused classes carry over
            <span className="row"><span className="muted">Up to</span><input aria-label="Classes carried over" type="number" min={0} max={1000} style={{ width: 80 }} value={d.rolloverCap ?? 0} onChange={(e) => set({ rolloverCap: Number(e.target.value) || null })} /><span className="muted">to the next period</span></span>
          </label>
        )}
        {rec && (
          <label className="fld"><span>Minimum term <span className="hint">(optional)</span></span>
            <span className="row"><input aria-label="Minimum term" type="number" min={1} max={60} style={{ width: 80 }} value={d.commitmentCycles ?? ""} placeholder="None" onChange={(e) => set({ commitmentCycles: Number(e.target.value) || null })} /><span className="muted">periods</span></span>
          </label>
        )}
      </div>

      {rec && (d.commitmentCycles ?? 0) > 1 && (
        <fieldset className="plainset"><legend>Leaving before the minimum term</legend>
          <div className="optgrid three">
            {radio("earlyCancelFeeMode", "none", "Not allowed", "If they stop, it runs until the term ends")}
            {radio("earlyCancelFeeMode", "flat", "A set fee", "They can leave at the end of the current period")}
            {radio("earlyCancelFeeMode", "remaining", "Charge the rest", "They pay for the periods left")}
          </div>
          {d.earlyCancelFeeMode === "flat" && <label className="fld">Fee ({currency})<input aria-label="Early cancellation fee" type="number" min={0} step="0.01" style={{ maxWidth: 160 }} value={toDollars(d.earlyCancelFeeCents)} onChange={(e) => set({ earlyCancelFeeCents: toCents(e.target.value) })} /></label>}
        </fieldset>
      )}

      {!rec && expires && (
        <fieldset className="plainset"><legend>Countdown starts</legend>
          <div className="optgrid">
            {radio("startsOn", "purchase", "When it's bought", "Simple, and suits memberships")}
            {radio("startsOn", "first_booking", "At the first booking", "Nothing wasted if they buy ahead")}
          </div>
          {d.startsOn === "first_booking" && (
            <span className="row">
              <label className="check"><input type="checkbox" checked={!!d.activateWithinDays} onChange={(e) => set({ activateWithinDays: e.target.checked ? 30 : null })} /> Must book within</label>
              {!!d.activateWithinDays && <><input aria-label="Days to book the first class" type="number" min={1} max={365} style={{ width: 80 }} value={d.activateWithinDays} onChange={(e) => set({ activateWithinDays: Number(e.target.value) || 1 })} /><span className="muted">days of buying</span></>}
            </span>
          )}
        </fieldset>
      )}

      <details className="more" open={more} onToggle={(e) => setMore((e.target as HTMLDetailsElement).open)}>
        <summary>More options: sharing, weekly limit, which classes</summary>
        <div className="formgrid">
          <label className="fld">Can be shared by
            <select aria-label="Can be shared by" value={d.maxUsers} onChange={(e) => set({ maxUsers: Number(e.target.value) })}>{SHARE_SIZES.map((n) => <option key={n} value={n}>{n === 1 ? "Just the buyer" : `Up to ${n} people`}</option>)}</select>
          </label>
          <div className="fld"><span>Weekly limit</span>
            <span className="row">
              <label className="check"><input type="checkbox" checked={!!d.weeklyLimit} onChange={(e) => set({ weeklyLimit: e.target.checked ? 3 : null })} /> Up to</label>
              {!!d.weeklyLimit && <><input aria-label="Classes a week" type="number" min={1} max={50} style={{ width: 70 }} value={d.weeklyLimit} onChange={(e) => set({ weeklyLimit: Number(e.target.value) || 1 })} /><span className="muted">classes a week</span></>}
            </span>
          </div>
        </div>
        {d.maxUsers > 1 && d.kind === "credits" && (
          <fieldset className="plainset"><legend>How classes are shared</legend>
            <div className="optgrid">
              {radio("sharingMode", "pool", "One shared pool", "Anyone can use any of the classes")}
              {!rec && radio("sharingMode", "allocated", "Each gets their own share", "The buyer splits the classes")}
            </div>
          </fieldset>
        )}
        <fieldset className="plainset"><legend>Can be used for</legend>
          <div className="chips" role="group" aria-label="Classes it covers">
            {types.map((t) => {
              const on = d.classTypeIds.includes(t.id);
              return <button key={t.id} type="button" aria-pressed={on} onClick={() => set({ classTypeIds: on ? d.classTypeIds.filter((x) => x !== t.id) : [...d.classTypeIds, t.id] })}><span className="sw" style={{ background: t.color }} />{t.name}</button>;
            })}
          </div>
          {!d.classTypeIds.length && <span className="hint">Nothing ticked: every class.</span>}
        </fieldset>
      </details>

      <label className="check"><input type="checkbox" checked={d.onSale} onChange={(e) => set({ onSale: e.target.checked })} /> On sale: clients can buy it in the app</label>

      <div className="preview-terms" aria-label="What clients see">
        <h4>What clients see</h4>
        <b>{d.name.trim() || "Package name"} · {currency} {(d.priceCents / 100).toFixed(2)}{per ? ` ${per}` : ""}</b>
        {d.description?.trim() && <span>{d.description.trim()}</span>}
        <ul className="terms">{terms.map((t) => <li key={t}>{t}</li>)}</ul>
      </div>

      {editing && !everSold && <span className="hint">{editing.name} hasn't been sold yet, so anything can change.</span>}
      {editing && everSold && (
        <fieldset className="plainset"><legend>Apply changes to</legend>
          <div className="optgrid three">
            {([["new", "New sales only", "Packages bought from now on"], ["existing", "Existing packages only", `The ${plural(sold, "package", "packages")} clients have now`], ["both", "Both", "New sales and existing packages"]] as const).map(([v, t, s]) => (
              <label key={v} className={`opt${applyTo === v ? " on" : ""}`}><input type="radio" name="applyTo" checked={applyTo === v} onChange={() => setApplyTo(v)} /><span><b>{t}</b><span className="hint">{s}</span></span></label>
            ))}
          </div>
          <span className="hint">{applyTo === "new" ? "Clients who already have it keep it as it is." : "Price, minimum term and early cancellation fee only ever affect new sales."}</span>
          {applyTo !== "new" && <label className="check"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} /> Tell clients what changed (email and push)</label>}
        </fieldset>
      )}
      {editing && check && (check.blocked || check.flags.length > 0) && (
        <div className="checks" aria-label="What this change would do" aria-live="polite">
          {check.blocked && <Notice kind="error" title="This change can't be made">{check.blocked}</Notice>}
          {!check.blocked && check.flags.map((f) => (
            <Notice key={`${f.code}${f.message}`} kind={f.severity === "confirm" ? "warn" : "info"} title={f.title}>
              {f.message}
              {f.code === "plan_runs_two_ways" && <span className="row" style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={makeNew}>Make a new package type</button></span>}
            </Notice>
          ))}
          {!check.blocked && check.flags.some((f) => f.severity === "confirm") && <span className="hint">You'll be asked to confirm when you save.</span>}
        </div>
      )}
      {asNew && existing && (
        <Notice kind="info" title={`A new package type, from ${existing.name}`}>
          These settings are saved as a new package type; {existing.name} stays as it is.
          {existing.onSale && <label className="check" style={{ marginTop: 6 }}><input type="checkbox" checked={stopOld} onChange={(e) => setStopOld(e.target.checked)} /> Stop selling {existing.name} (clients who have it keep using it)</label>}
        </Notice>
      )}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
