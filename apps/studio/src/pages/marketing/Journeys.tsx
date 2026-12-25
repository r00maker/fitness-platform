import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst, NumberField, RewardFields, type Reward } from "./shared";
import { RuleRow, blank, type Options as SegOptions, type Rule } from "./Segments";

/**
 * Journeys: messages and actions that run by themselves. A trigger ("buys a package", "hasn't come
 * for 30 days"…), then steps one after another: wait, send an email, push or WhatsApp, add or
 * remove a tag, give a reward, tell the team. A "check" or "wait for" step splits into Yes and No.
 * It reads top to bottom and can't loop. An optional goal (books a class, comes to a class, buys a
 * package) counts conversions and stops the journey for people who reach it.
 * Changes apply to people who start from then on; anyone part-way through finishes their version.
 */
type Unit = "minutes" | "hours" | "days" | "weeks";
type Duration = { value: number; unit: Unit };
type Step =
  | { id: string; type: "wait"; for: Duration }
  | { id: string; type: "send_email"; emailId: string }
  | { id: string; type: "send_push"; title: string; body: string }
  | { id: string; type: "send_whatsapp"; template: string; language: string; variables: string[] }
  | { id: string; type: "add_tag" | "remove_tag"; tagId: string }
  | { id: string; type: "give_reward"; reward: Reward }
  | { id: string; type: "notify_staff"; message: string }
  | { id: string; type: "check"; rule: Rule; yes: Step[]; no: Step[] }
  | { id: string; type: "wait_for"; event: "package_bought" | "class_booked" | "class_attended"; planIds?: string[]; within: Duration; yes: Step[]; no: Step[] };
type TriggerType = string;
interface Trigger { type: TriggerType; planIds?: string[]; count?: number; days?: number; segmentId?: string }
interface Definition { trigger: Trigger; goal?: { event: "class_booked" | "class_attended" | "package_bought"; planIds?: string[] } | null; steps: Step[] }
interface Stats { started: number; inProgress: number; finished: number; steps: Record<string, Record<string, number>>; waitingAt: Record<string, number>; converted?: number; conversionRate?: number }
interface Journey { id: string; name: string; category: string | null; description: string | null; definition: Definition; reentry: "once" | "every_time"; quietHours: boolean; status: "draft" | "live" | "paused"; triggerText: string; stats?: Stats }
interface Options extends SegOptions {
  triggers: Record<string, { label: string; help: string }>; waitEvents: Record<string, string>; stepTypes: Record<string, { label: string; help: string }>;
  recipes: { id: string; name: string; description: string }[]; segments: { id: string; name: string }[]; emails: { id: string; name: string; purpose: string }[]; journeyCategories: string[];
}
interface WaTemplate { name: string; language: string; category: string; body: string; variables: number }
interface Person { clientId: string; name: string; startedAt: string; finishedAt: string | null; atStep: string | null; nextRunAt: string | null }

const GOALS = { class_booked: "Books a class", class_attended: "Comes to a class", package_bought: "Buys a package" } as const;
const STATUS = { draft: ["Draft", ""], live: ["Live", "ok"], paused: ["Paused", "warn"] } as const;
const UNITS: Record<Unit, string> = { minutes: "minutes", hours: "hours", days: "days", weeks: "weeks" };
/** A trigger with its settings filled in, so what's shown is what's saved. */
const triggerDefaults = (type: string): Trigger => type === "inactive" ? { type, days: 30 } : type === "package_expiring" ? { type, days: 7 } : type === "attendance_milestone" ? { type, count: 10 } : { type };
const uid = () => `s${Math.random().toString(36).slice(2, 9)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

function newStep(type: string, o: Options): Step {
  const id = uid();
  switch (type) {
    case "wait": return { id, type, for: { value: 1, unit: "days" } };
    case "send_email": return { id, type, emailId: o.emails[0]?.id ?? "" };
    case "send_whatsapp": return { id, type, template: "", language: "en", variables: [] };
    case "add_tag": case "remove_tag": return { id, type, tagId: o.pick.tags?.[0]?.id ?? "" };
    case "give_reward": return { id, type, reward: { type: "free_classes", classes: 1, validDays: 30 } };
    case "notify_staff": return { id, type, message: "" };
    case "check": { const f = Object.keys(o.segmentFields)[0]!; return { id, type, rule: blank(f, o.segmentFields[f]!), yes: [], no: [] }; }
    case "wait_for": return { id, type, event: "package_bought", within: { value: 7, unit: "days" }, yes: [], no: [] };
    default: return { id, type: "send_push", title: "", body: "" };
  }
}

export function Journeys({ currency, openId, onOpened }: { currency: string; openId?: string | null; onOpened?(): void }) {
  const [list, setList] = useState<Journey[] | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [open, setOpen] = useState<Journey | "new" | null>(null);
  const [cat, setCat] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, say] = useToast();
  const load = useCallback(() => { api<Journey[]>("GET", "/journeys").then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  const loadOpts = useCallback(() => { api<Options>("GET", "/marketing/options").then(setOpts, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => { load(); loadOpts(); }, [load, loadOpts]);
  useEffect(() => { if (openId) { api<Journey>("GET", `/journeys/${openId}`).then((j) => { setOpen(j); onOpened?.(); }, () => onOpened?.()); } }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  const fromRecipe = async (id: string) => {
    setBusy(true);
    try { const j = await api<Journey>("POST", "/journeys/from-recipe", { recipe: id }); loadOpts(); setOpen(j); say("Added as a draft, with its emails. Change anything, then put it live."); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  if (err) return <Notice kind="error" title="Journeys didn't load">{err}</Notice>;
  if (!list || !opts) return <p className="loading">Loading…</p>;
  if (open) return <Editor j={open === "new" ? null : open} opts={opts} currency={currency} onBack={(m) => { setOpen(null); if (m) say(m); load(); }} onSaved={(j) => { setOpen(j); load(); }} />;
  const cats = [...new Set(list.map((j) => j.category).filter(Boolean))] as string[];
  return (
    <section aria-label="Journeys" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <span className="muted">Messages and actions that run by themselves when clients do something, or stop doing it.</span>
        <button type="button" className="btn primary" onClick={() => setOpen("new")}>+ New journey</button>
      </div>
      {cats.length > 0 && <div className="chips" role="group" aria-label="Category"><button type="button" aria-pressed={!cat} onClick={() => setCat("")}>All</button>{cats.map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}>{c}</button>)}</div>}
      <div className="mgrid">
        {list.filter((j) => !cat || j.category === cat).map((j) => (
          <button key={j.id} type="button" className="card mcard emailcard" aria-label={`Open ${j.name}`} onClick={() => setOpen(j)}>
            <span className="row" style={{ flexWrap: "wrap" }}><b>{j.name}</b><span className={`tag ${STATUS[j.status][1]}`}>{STATUS[j.status][0]}</span>{j.category && <span className="tag">{j.category}</span>}</span>
            <span className="muted">{j.triggerText}</span>
            {j.stats && <span className="hint">{j.stats.started} started · {j.stats.inProgress} in progress · {j.stats.finished} finished{j.stats.conversionRate !== undefined ? ` · ${j.stats.conversionRate}% reached the goal` : ""}</span>}
          </button>
        ))}
      </div>
      {!list.length && <Notice kind="info" title="No journeys yet">Start from a ready-made one below, or a blank one.</Notice>}
      <h3 className="subhead">Start from a ready-made journey</h3>
      <div className="mgrid">
        {opts.recipes.map((r) => (
          <div key={r.id} className="card mcard" aria-label={r.name}>
            <b>{r.name}</b><span className="muted">{r.description}</span>
            <span><button type="button" className="btn sm" disabled={busy} onClick={() => void fromRecipe(r.id)}>Use this</button></span>
          </div>
        ))}
      </div>
      {toast}
    </section>
  );
}

function Editor({ j, opts, currency, onBack, onSaved }: { j: Journey | null; opts: Options; currency: string; onBack(m?: string): void; onSaved(j: Journey): void }) {
  const firstTrigger = Object.keys(opts.triggers)[0]!;
  const [name, setName] = useState(j?.name ?? "New journey");
  const [category, setCategory] = useState(j?.category ?? "");
  const [description, setDescription] = useState(j?.description ?? "");
  const [reentry, setReentry] = useState<"once" | "every_time">(j?.reentry ?? "once");
  const [quiet, setQuiet] = useState(j?.quietHours ?? true);
  const [def, setDef] = useState<Definition>(j?.definition ?? { trigger: triggerDefaults(firstTrigger), goal: null, steps: [{ id: uid(), type: "wait", for: { value: 1, unit: "days" } }] });
  const [saved, setSaved] = useState(j ? JSON.stringify({ name: j.name, category: j.category ?? "", description: j.description ?? "", reentry: j.reentry, quiet: j.quietHours, def: j.definition }) : "");
  const [templates, setTemplates] = useState<WaTemplate[]>([]);
  const [asking, setAsking] = useState<"leave" | "delete" | null>(null);
  const [adding, setAdding] = useState(false);
  const [people, setPeople] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const confirm = useConfirm();
  const live = useConfirm();
  useEffect(() => { api<{ templates: WaTemplate[] }>("GET", "/whatsapp/settings").then((s) => setTemplates(s.templates), () => {}); }, []);
  const now = JSON.stringify({ name, category, description, reentry, quiet, def });
  const dirty = now !== saved;
  const t = def.trigger;
  const setTrigger = (p: Partial<Trigger>) => setDef({ ...def, trigger: { ...t, ...p } });
  const save = async (): Promise<Journey | null> => {
    let out: (Journey & { note?: string | null }) | null = null;
    await confirm.run(async () => { out = await api(j ? "PATCH" : "POST", j ? `/journeys/${j.id}` : "/journeys", { name: name.trim(), category: category.trim() || null, description: description.trim() || null, reentry, quietHours: quiet, definition: def }); });
    if (out) { const o = out as Journey & { note?: string | null }; setSaved(now); onSaved(o); say(o.note ?? "Saved."); }
    return out;
  };
  const goLive = async () => {
    const cur = j && !dirty ? j : await save();
    if (!cur) return;
    let out: { journey?: Journey } = {};
    void live.run(async (ack) => { out = await api("POST", `/journeys/${cur.id}/go-live`, { acknowledge: ack }); }, () => { if (out.journey) { onSaved(out.journey); setSaved(JSON.stringify({ name: out.journey.name, category: out.journey.category ?? "", description: out.journey.description ?? "", reentry: out.journey.reentry, quiet: out.journey.quietHours, def: out.journey.definition })); } say("It's live. New people start from now on."); });
  };
  const act = async (f: () => Promise<unknown>, msg: string, back = false) => {
    setBusy(true);
    try { const r = await f(); if (back) onBack(msg); else { if (r && typeof r === "object" && "id" in r) onSaved(r as Journey); say(msg); } } catch (e) { say((e as ApiError).message); setAsking(null); } finally { setBusy(false); }
  };
  const stats = j?.stats;
  return (
    <section aria-label="Journey editor" className="emailed">
      <div className="emhead">
        <button type="button" className="btn ghost" onClick={() => (dirty ? setAsking("leave") : onBack())}>← Journeys</button>
        <input className="emname" aria-label="Journey name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        {j && <span className={`tag ${STATUS[j.status][1]}`}>{STATUS[j.status][0]}</span>}
        {dirty && <span className="hint">Unsaved changes</span>}
        <span className="row emacts">
          {j?.status === "live" && <button type="button" className="btn" onClick={() => setAdding(true)}>Add someone</button>}
          {j && <button type="button" className="btn ghost" onClick={() => setPeople(true)}>Who's in it</button>}
          {j?.status === "live" && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act(() => api("POST", `/journeys/${j.id}/pause`, {}), "Paused. Nobody new starts, and everyone waits where they are until you put it live again.")}>Pause</button>}
          {j && j.status !== "live" && <button type="button" className="btn ghost danger" onClick={() => setAsking("delete")}>Delete…</button>}
          <button type="button" className="btn" disabled={confirm.busy || !name.trim() || (!dirty && !!j)} onClick={() => void save()}>Save</button>
          {j?.status !== "live" && <button type="button" className="btn primary" disabled={confirm.busy || live.busy || !name.trim()} onClick={() => void goLive()}>{j?.status === "paused" ? "Put live again…" : "Put live…"}</button>}
        </span>
      </div>
      {asking === "leave" && <AskFirst title="Leave without saving?" yes="Leave without saving" onYes={() => onBack()} onNo={() => setAsking(null)}>Your changes to this journey will be lost.</AskFirst>}
      {asking === "delete" && j && <AskFirst title={`Delete “${j.name}”?`} yes="Delete journey" busy={busy} onYes={() => void act(() => api("DELETE", `/journeys/${j.id}`), `“${j.name}” deleted.`, true)} onNo={() => setAsking(null)}>It's gone for good, with its history. Its emails stay in Emails.</AskFirst>}
      {confirm.node}{live.node}
      {j?.status === "live" && dirty && <Notice kind="info">Changes apply to people who start after you save. Anyone part-way through finishes the version they started.</Notice>}
      {stats && stats.started > 0 && <div className="resultline"><span><b>{stats.started}</b> started</span><span><b>{stats.inProgress}</b> in progress</span><span><b>{stats.finished}</b> finished</span>{stats.converted !== undefined && <span><b>{stats.converted}</b> reached the goal ({stats.conversionRate}%)</span>}</div>}
      <div className="jgrid">
        <div className="jflow" aria-label="Steps">
          <div className="jcard jtrigger" role="group" aria-label="Trigger">
            <b>When a client…</b>
            <div className="formgrid">
              <label className="fld full">Starts when they<select aria-label="Starts when they" value={t.type} onChange={(e) => setDef({ ...def, trigger: triggerDefaults(e.target.value) })}>{Object.entries(opts.triggers).map(([k, x]) => <option key={k} value={k}>{x.label.charAt(0).toLowerCase() + x.label.slice(1)}</option>)}</select></label>
              {t.type === "attendance_milestone" && <NumberField label="Which class" aria="Which class" value={t.count ?? 10} min={1} suffix="th" onChange={(v) => setTrigger({ count: v ?? 1 })} />}
              {(t.type === "package_expiring" || t.type === "inactive") && <NumberField label={t.type === "inactive" ? "Days since their last class" : "Days before it expires"} aria="Trigger days" value={t.days ?? (t.type === "inactive" ? 30 : 7)} min={1} suffix="days" onChange={(v) => setTrigger({ days: v ?? 1 })} />}
              {t.type === "joins_segment" && <label className="fld">Segment<select aria-label="Trigger segment" value={t.segmentId ?? ""} onChange={(e) => setTrigger({ segmentId: e.target.value || undefined })}><option value="">Choose a segment</option>{opts.segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
              {t.type === "package_bought" && <PlanPick label="Which packages" ids={t.planIds ?? []} set={(ids) => setTrigger({ planIds: ids })} opts={opts} />}
            </div>
            <span className="hint">{opts.triggers[t.type]?.help}</span>
          </div>
          <StepList steps={def.steps} set={(steps) => setDef({ ...def, steps })} opts={opts} templates={templates} stats={stats} path="" currency={currency} />
          <div className="jend">End</div>
        </div>
        <div className="jside">
          <section className="card" aria-label="About this journey" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2>About this journey</h2>
            <label className="fld"><span>Description <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Journey description" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
            <label className="fld"><span>Category <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Journey category" list="jcats" maxLength={40} value={category} onChange={(e) => setCategory(e.target.value)} /><datalist id="jcats">{opts.journeyCategories.map((c) => <option key={c} value={c} />)}</datalist></label>
            <label className="fld">Goal<select aria-label="Goal" value={def.goal?.event ?? ""} onChange={(e) => setDef({ ...def, goal: e.target.value ? { event: e.target.value as keyof typeof GOALS } : null })}><option value="">No goal</option>{Object.entries(GOALS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            {def.goal?.event === "package_bought" && <PlanPick label="Which packages count" ids={def.goal.planIds ?? []} set={(ids) => setDef({ ...def, goal: { ...def.goal!, planIds: ids } })} opts={opts} />}
            <span className="hint">Reaching the goal counts as a success and stops the journey for them, so nobody gets “we miss you” the day after they book.</span>
            <label className="fld">Each client goes through it<select aria-label="Each client goes through it" value={reentry} onChange={(e) => setReentry(e.target.value as "once")}><option value="once">Once at most</option><option value="every_time">Each time it starts (never twice at once)</option></select></label>
            <label className="check"><input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} /> Hold messages due overnight until the morning</label>
          </section>
        </div>
      </div>
      {adding && j && <AddSomeone journey={j} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); say(m); }} />}
      {people && j && <People journey={j} onClose={() => setPeople(false)} />}
      {toast}
    </section>
  );
}

function PlanPick({ label, ids, set, opts }: { label: string; ids: string[]; set(ids: string[]): void; opts: Options }) {
  const plans = opts.pick.packageTypes ?? [];
  return (
    <div className="fld full">{label} <span className="hint" style={{ fontWeight: 400 }}>(none ticked = any)</span>
      <div className="pickset" role="group" aria-label={label}>
        {plans.map((p) => <label key={p.id} className="check"><input type="checkbox" checked={ids.includes(p.id)} onChange={(e) => set(e.target.checked ? [...ids, p.id] : ids.filter((x) => x !== p.id))} />{p.name}</label>)}
        {!plans.length && <span className="hint">No packages yet.</span>}
      </div>
    </div>
  );
}

function DurationField({ label, aria, d, set }: { label: string; aria: string; d: Duration; set(d: Duration): void }) {
  return (
    <span className="row" style={{ alignItems: "flex-end", flexWrap: "nowrap" }}>
      <NumberField label={label} aria={aria} value={d.value} min={1} onChange={(v) => set({ ...d, value: Math.max(1, v ?? 1) })} />
      <select aria-label={`${aria} unit`} value={d.unit} onChange={(e) => set({ ...d, unit: e.target.value as Unit })} style={{ width: "auto" }}>{Object.entries(UNITS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
    </span>
  );
}

function StepList({ steps, set, opts, templates, stats, path, currency }: { steps: Step[]; set(s: Step[]): void; opts: Options; templates: WaTemplate[]; stats?: Stats; path: string; currency: string }) {
  const [adding, setAdding] = useState("send_email");
  const move = (i: number, by: number) => { const s = [...steps]; const k = i + by; if (k < 0 || k >= s.length) return; [s[i], s[k]] = [s[k]!, s[i]!]; set(s); };
  return (
    <div className="jsteps">
      {steps.map((s, i) => {
        const label = `Step ${path}${i + 1}`;
        const n = stats?.waitingAt[s.id];
        return (
          <div key={s.id} className="jcard" role="group" aria-label={`${label}: ${opts.stepTypes[s.type]?.label ?? s.type}`}>
            <div className="row blockhead">
              <b>{opts.stepTypes[s.type]?.label ?? s.type}</b>
              {n ? <span className="tag">{n} here now</span> : null}
              <span className="row" style={{ marginLeft: "auto" }}>
                <button type="button" className="iconbtn" aria-label={`Move ${label.toLowerCase()} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                <button type="button" className="iconbtn" aria-label={`Move ${label.toLowerCase()} down`} disabled={i === steps.length - 1} onClick={() => move(i, 1)}>↓</button>
                <button type="button" className="btn ghost sm" aria-label={`Remove ${label.toLowerCase()}`} onClick={() => set(steps.filter((_, k) => k !== i))}>Remove</button>
              </span>
            </div>
            <StepFields s={s} set={(ns) => set(steps.map((x, k) => (k === i ? ns : x)))} opts={opts} templates={templates} label={label} currency={currency} />
            {(s.type === "check" || s.type === "wait_for") && (
              <div className="jbranches">
                {(["yes", "no"] as const).map((side) => (
                  <div key={side} className={`jbranch ${side}`} role="group" aria-label={`${label} ${side === "yes" ? "Yes" : "No"}`}>
                    <span className="jbranchlab">{side === "yes" ? (s.type === "wait_for" ? "Yes: they did" : "Yes") : (s.type === "wait_for" ? "No: time ran out" : "No")}</span>
                    <StepList steps={s[side]} set={(b) => set(steps.map((x, k) => (k === i ? { ...s, [side]: b } as Step : x)))} opts={opts} templates={templates} stats={stats} path={`${path}${i + 1}${side === "yes" ? "Y" : "N"}.`} currency={currency} />
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <span className="row jadd">
        <select aria-label={`Step to add${path ? ` (${path.slice(0, -1)})` : ""}`} value={adding} onChange={(e) => setAdding(e.target.value)}>{Object.entries(opts.stepTypes).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</select>
        <button type="button" className="btn sm" disabled={steps.length >= 50} onClick={() => set([...steps, newStep(adding, opts)])}>+ Add step</button>
      </span>
    </div>
  );
}

function StepFields({ s, set, opts, templates, label, currency }: { s: Step; set(s: Step): void; opts: Options; templates: WaTemplate[]; label: string; currency: string }) {
  switch (s.type) {
    case "wait": return <DurationField label="Wait for" aria={`${label} wait`} d={s.for} set={(d) => set({ ...s, for: d })} />;
    case "send_email": {
      const e = opts.emails.find((x) => x.id === s.emailId);
      return (<>
        <label className="fld">Email<select aria-label={`${label} email`} value={s.emailId} onChange={(ev) => set({ ...s, emailId: ev.target.value })}>
          {!e && <option value={s.emailId}>{s.emailId ? "An email that's been archived or deleted" : "Choose an email"}</option>}
          {opts.emails.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select></label>
        {!e && s.emailId && <span className="warntext">This email has been archived or deleted, so this step would be skipped. Choose another.</span>}
        {!opts.emails.length && <span className="hint">Make an email under Emails first.</span>}
        {e?.purpose === "marketing" && <span className="hint">A marketing email: skipped for people who haven't agreed to marketing emails.</span>}
      </>);
    }
    case "send_push": return (
      <div className="formgrid">
        <label className="fld">Title<input aria-label={`${label} push title`} maxLength={60} value={s.title} onChange={(e) => set({ ...s, title: e.target.value })} /></label>
        <label className="fld full">Message<input aria-label={`${label} push message`} maxLength={180} value={s.body} onChange={(e) => set({ ...s, body: e.target.value })} /></label>
      </div>
    );
    case "send_whatsapp": {
      const tpl = templates.find((x) => x.name === s.template && x.language === s.language);
      return (
        <div className="formgrid">
          {templates.length ? <label className="fld full">Template<select aria-label={`${label} template`} value={tpl ? `${tpl.name}|${tpl.language}` : ""} onChange={(e) => { const [nm, lang] = e.target.value.split("|"); const x = templates.find((y) => y.name === nm && y.language === lang); set({ ...s, template: nm ?? "", language: lang ?? "en", variables: Array.from({ length: x?.variables ?? 0 }, (_, k) => s.variables[k] ?? "") }); }}><option value="">Choose a template</option>{templates.map((x) => <option key={`${x.name}|${x.language}`} value={`${x.name}|${x.language}`}>{x.name} ({x.language})</option>)}</select></label>
            : <span className="hint full">Add your approved WhatsApp templates under Inbox, Templates first.</span>}
          {tpl && <span className="hint full">{tpl.body}</span>}
          {tpl && Array.from({ length: tpl.variables }).map((_, k) => <label key={k} className="fld">Blank {k + 1}<input aria-label={`${label} blank ${k + 1}`} maxLength={200} value={s.variables[k] ?? ""} onChange={(e) => { const v = [...s.variables]; v[k] = e.target.value; set({ ...s, variables: v }); }} placeholder="e.g. {{first_name}}" /></label>)}
        </div>
      );
    }
    case "add_tag": case "remove_tag": return <label className="fld">Tag<select aria-label={`${label} tag`} value={s.tagId} onChange={(e) => set({ ...s, tagId: e.target.value })}>{!(opts.pick.tags ?? []).length && <option value="">No tags yet (add them on a client's page)</option>}{(opts.pick.tags ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>;
    case "give_reward": return <RewardFields value={s.reward} onChange={(r) => set({ ...s, reward: r })} currency={currency} prefix={`${label} reward`} />;
    case "notify_staff": return <label className="fld">Message to your admins<input aria-label={`${label} message to the team`} maxLength={500} value={s.message} onChange={(e) => set({ ...s, message: e.target.value })} placeholder="e.g. Give {{first_name}} a call about their intro offer" /></label>;
    case "check": return <RuleRow r={s.rule} label={`${label} check`} opts={opts} currency={currency} set={(r) => set({ ...s, rule: r })} />;
    case "wait_for": return (
      <div className="formgrid">
        <label className="fld">Wait for them to<select aria-label={`${label} event`} value={s.event} onChange={(e) => set({ ...s, event: e.target.value as "class_booked" })}>{Object.entries(opts.waitEvents).map(([k, l]) => <option key={k} value={k}>{l.charAt(0).toLowerCase() + l.slice(1)}</option>)}</select></label>
        <DurationField label="For up to" aria={`${label} for up to`} d={s.within} set={(d) => set({ ...s, within: d })} />
        {s.event === "package_bought" && <PlanPick label="Which packages" ids={s.planIds ?? []} set={(ids) => set({ ...s, planIds: ids })} opts={opts} />}
      </div>
    );
  }
}

function AddSomeone({ journey, onClose, onDone }: { journey: Journey; onClose(): void; onDone(m: string): void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; firstName: string; lastName: string; email: string | null }[]>([]);
  const confirm = useConfirm();
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => { api<typeof found>("GET", `/clients?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.slice(0, 8)), () => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <Modal title={`Add someone to “${journey.name}”`} onClose={onClose} onSubmit={() => {}} footer={<button type="button" className="btn ghost" onClick={onClose}>Cancel</button>}>
      <span className="hint">They start at the first step now, as if the trigger happened. Handy for trying it on yourself.</span>
      <label className="fld">Find a client<input aria-label="Find a client" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></label>
      <div className="picklist">{found.map((f) => <button key={f.id} type="button" className="pickrow" disabled={confirm.busy} onClick={() => void confirm.run(() => api("POST", `/journeys/${journey.id}/enroll`, { clientId: f.id }), () => onDone(`${f.firstName} ${f.lastName} has started “${journey.name}”.`))}><b>{f.firstName} {f.lastName}</b> <span className="muted">{f.email ?? ""}</span></button>)}</div>
      {confirm.node}
    </Modal>
  );
}

function People({ journey, onClose }: { journey: Journey; onClose(): void }) {
  const [status, setStatus] = useState<"active" | "completed" | "exited">("active");
  const [list, setList] = useState<Person[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => { setList(null); api<Person[]>("GET", `/journeys/${journey.id}/people?status=${status}`).then(setList, (e: ApiError) => setErr(e.message)); }, [journey.id, status]);
  useEffect(() => { load(); }, [load]);
  const remove = async (p: Person) => { try { await api("POST", `/journeys/${journey.id}/people/${p.clientId}/remove`, {}); load(); } catch (e) { setErr((e as ApiError).message); } };
  return (
    <Modal wide title={`Who's in “${journey.name}”`} onClose={onClose} onSubmit={() => {}} footer={<button type="button" className="btn ghost" onClick={onClose}>Close</button>}>
      <div className="seg" role="group" aria-label="Show" style={{ alignSelf: "flex-start" }}>
        {(["active", "completed", "exited"] as const).map((k) => <button key={k} type="button" aria-pressed={status === k} onClick={() => setStatus(k)}>{k === "active" ? "In progress" : k === "completed" ? "Finished" : "Left early"}</button>)}
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      {!list ? <p className="loading">Loading…</p> : list.length ? (
        <div className="tblwrap"><table className="tbl">
          <thead><tr><th>Client</th><th>Started</th><th>{status === "active" ? "Next step" : "Finished"}</th><th /></tr></thead>
          <tbody>{list.map((p) => <tr key={p.clientId}><td>{p.name}</td><td>{day(p.startedAt)}</td><td>{status === "active" ? (p.nextRunAt ? `Due ${day(p.nextRunAt)}` : "Waiting") : p.finishedAt ? day(p.finishedAt) : "–"}</td><td>{status === "active" && <button type="button" className="btn ghost sm" onClick={() => void remove(p)}>Take out</button>}</td></tr>)}</tbody>
        </table></div>
      ) : <p className="muted">Nobody here.</p>}
    </Modal>
  );
}
