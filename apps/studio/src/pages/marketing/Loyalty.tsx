import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst, NumberField, RewardFields, type Reward } from "./shared";

/**
 * Loyalty: clients earn points for classes (or spend) and swap them for rewards. Settings (name,
 * how they're earned, when they expire), the rewards list, and giving or taking points by hand.
 * In-person rewards are handed over under Pickups.
 */
interface Settings {
  loyaltyEnabled: boolean; loyaltyName: string; loyaltyNamePlural: string; loyaltyEarn: "classes" | "spend"; loyaltyPointsPerClass: number; loyaltyPointsPerUnit: number;
  loyaltyExpiry: "inactivity" | "fixed" | "never"; loyaltyExpiryMonths: number; loyaltyIncludeClasspass: boolean;
  earnOptions: Record<string, string>; expiryOptions: Record<string, { label: string; help: string }>; rewardKinds: Record<string, { label: string; help: string }>;
  example: string; rules: Record<string, string>;
}
type Kind = "free_classes" | "discount" | "credit" | "gift_card" | "experience";
interface RewardRow { id: string; name: string; description: string | null; kind: Kind; kindLabel: string; cost: number; costText: string; whatYouGet: string; stock: number | null; soldOut: boolean; active: boolean; reward: Reward | null; giftCardCents: number | null }

export function Loyalty({ currency }: { currency: string }) {
  const [s, setS] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Partial<Settings>>({});
  const [rewards, setRewards] = useState<RewardRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<RewardRow | "new" | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [giving, setGiving] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const loadRewards = useCallback(() => { api<RewardRow[]>("GET", "/loyalty/rewards").then(setRewards, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => { api<Settings>("GET", "/loyalty/settings").then((x) => { setS(x); setDraft({}); }, (e: ApiError) => setErr(e.message)); loadRewards(); }, [loadRewards]);
  const v = { ...s, ...draft } as Settings;
  const save = async (patch: Partial<Settings>, msg: string) => {
    setBusy(true);
    try { const x = await api<Settings>("PATCH", "/loyalty/settings", patch); setS(x); setDraft({}); say(msg); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  const run = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); say(msg); loadRewards(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  if (err) return <Notice kind="error" title="Loyalty didn't load">{err}</Notice>;
  if (!s || !rewards) return <p className="loading">Loading…</p>;
  const dirty = Object.keys(draft).length > 0;
  const plural = v.loyaltyNamePlural.toLowerCase();
  return (
    <section aria-label="Loyalty" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="card" aria-label="Loyalty settings" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div><h2>Loyalty points</h2><span className="muted">Clients earn {plural} and swap them for rewards in the app.</span></div>
          <label className="check"><input type="checkbox" aria-label="Loyalty on" checked={s.loyaltyEnabled} disabled={busy} onChange={(e) => void save({ loyaltyEnabled: e.target.checked }, e.target.checked ? `Loyalty is on. Clients see their ${plural} in the app.` : "Loyalty is off. Points are kept if you turn it back on.")} /> On</label>
        </div>
        <div className="formgrid">
          <label className="fld">What a point is called<input aria-label="Point name" maxLength={24} value={v.loyaltyName} onChange={(e) => setDraft({ ...draft, loyaltyName: e.target.value })} /></label>
          <label className="fld">More than one<input aria-label="Point name, plural" maxLength={24} value={v.loyaltyNamePlural} onChange={(e) => setDraft({ ...draft, loyaltyNamePlural: e.target.value })} /></label>
          <label className="fld">How they earn<select aria-label="How they earn" value={v.loyaltyEarn} onChange={(e) => setDraft({ ...draft, loyaltyEarn: e.target.value as Settings["loyaltyEarn"] })}>{Object.entries(s.earnOptions).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          {v.loyaltyEarn === "classes"
            ? <NumberField label={`${v.loyaltyNamePlural} per class`} aria="Points per class" value={v.loyaltyPointsPerClass} min={1} onChange={(n) => setDraft({ ...draft, loyaltyPointsPerClass: n ?? 1 })} />
            : <NumberField label={`${v.loyaltyNamePlural} per ${currency} 1 spent`} aria="Points per unit spent" value={v.loyaltyPointsPerUnit} min={1} onChange={(n) => setDraft({ ...draft, loyaltyPointsPerUnit: n ?? 1 })} />}
          <label className="fld">When they expire<select aria-label="When they expire" value={v.loyaltyExpiry} onChange={(e) => setDraft({ ...draft, loyaltyExpiry: e.target.value as Settings["loyaltyExpiry"] })}>{Object.entries(s.expiryOptions).map(([k, o]) => <option key={k} value={k}>{o.label}</option>)}</select></label>
          {v.loyaltyExpiry !== "never" && <NumberField label={v.loyaltyExpiry === "inactivity" ? "After this long without a visit" : "Each point lasts"} aria="Expiry months" value={v.loyaltyExpiryMonths} min={1} suffix="months" onChange={(n) => setDraft({ ...draft, loyaltyExpiryMonths: n ?? 1 })} />}
        </div>
        <span className="hint">{s.expiryOptions[v.loyaltyExpiry]?.help}</span>
        <label className="check"><input type="checkbox" checked={v.loyaltyIncludeClasspass} onChange={(e) => setDraft({ ...draft, loyaltyIncludeClasspass: e.target.checked })} /> ClassPass clients earn too <span className="hint">(they pay ClassPass, not you)</span></label>
        <div className="preview-terms"><h4>What clients see</h4><span>{s.example}</span>{Object.values(s.rules).filter((x) => x && x !== s.rules.earn).map((x) => <span key={x}>{x}</span>)}</div>
        <span className="row"><button type="button" className="btn primary" disabled={busy || !dirty || !v.loyaltyName.trim() || !v.loyaltyNamePlural.trim()} onClick={() => void save(draft, "Loyalty settings saved.")}>Save</button>{dirty && <button type="button" className="btn ghost" onClick={() => setDraft({})}>Undo changes</button>}</span>
      </section>

      <section className="card" aria-label="Rewards" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
          <div><h2>Rewards</h2><span className="muted">What clients can swap their {plural} for. In-person rewards are handed over under Pickups.</span></div>
          <span className="row"><button type="button" className="btn" onClick={() => setGiving(true)}>Give or take {plural}</button><button type="button" className="btn primary" onClick={() => setEditing("new")}>+ New reward</button></span>
        </div>
        {rewards.map((r) => (
          <div key={r.id} className="reqrow" aria-label={r.name}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <b>{r.name}</b> <span className="tag">{r.costText}</span> {!r.active ? <span className="tag">Hidden</span> : r.soldOut ? <span className="tag warn">All gone</span> : null}
              <br /><span className="muted">{r.kindLabel}: {r.whatYouGet}{r.stock !== null ? ` · ${r.stock} left` : ""}</span>
            </span>
            {removing === r.id
              ? <AskFirst title={`Remove “${r.name}”?`} yes="Remove reward" busy={busy} onYes={() => { setRemoving(null); void run(() => api("DELETE", `/loyalty/rewards/${r.id}`), "Reward removed. Anything already swapped for it is kept."); }} onNo={() => setRemoving(null)}>Clients can't swap for it any more. Anything already swapped (and waiting to be handed over) is kept.</AskFirst>
              : <span className="row">
                <button type="button" className="btn sm" onClick={() => setEditing(r)}>Edit</button>
                <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(() => api("PATCH", `/loyalty/rewards/${r.id}`, { active: !r.active }), r.active ? "Hidden from clients." : "Shown to clients.")}>{r.active ? "Hide" : "Show"}</button>
                <button type="button" className="btn ghost sm danger" onClick={() => setRemoving(r.id)}>Remove…</button>
              </span>}
          </div>
        ))}
        {!rewards.length && <p className="muted">No rewards yet. Add a free class, a discount, studio credit or something in person, like a smoothie.</p>}
      </section>
      {editing && <RewardForm r={editing === "new" ? null : editing} kinds={s.rewardKinds} currency={currency} pointsName={v.loyaltyNamePlural} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); loadRewards(); }} />}
      {giving && <GivePoints name={s.loyaltyName} plural={s.loyaltyNamePlural} onClose={() => setGiving(false)} onDone={(m) => { setGiving(false); say(m); }} />}
      {toast}
    </section>
  );
}

function RewardForm({ r, kinds, currency, pointsName, onClose, onDone }: { r: RewardRow | null; kinds: Settings["rewardKinds"]; currency: string; pointsName: string; onClose(): void; onDone(m: string): void }) {
  const [name, setName] = useState(r?.name ?? "");
  const [description, setDescription] = useState(r?.description ?? "");
  const [cost, setCost] = useState<number | null>(r?.cost ?? 100);
  const [kind, setKind] = useState<Kind>(r?.kind ?? "free_classes");
  const [reward, setReward] = useState<Reward>(r?.reward ?? { type: "free_classes", classes: 1, validDays: 60 });
  const [gift, setGift] = useState<number | null>(r?.giftCardCents ? r.giftCardCents / 100 : 25);
  const [limited, setLimited] = useState(r?.stock !== null && r?.stock !== undefined);
  const [stock, setStock] = useState<number | null>(r?.stock ?? 20);
  const confirm = useConfirm();
  const needsReward = kind === "free_classes" || kind === "discount" || kind === "credit";
  const setKindTo = (k: Kind) => {
    setKind(k);
    if (k === "free_classes" && reward.type !== "free_classes") setReward({ type: "free_classes", classes: 1, validDays: 60 });
    if (k === "discount" && reward.type !== "discount") setReward({ type: "discount", percent: 10, amountCents: null, validDays: 60 });
    if (k === "credit" && reward.type !== "credit") setReward({ type: "credit", amountCents: 1000, validDays: 90 });
  };
  const body = { name: name.trim(), description: description.trim() || null, cost: cost ?? 0, kind, reward: needsReward ? reward : null, giftCardCents: kind === "gift_card" ? Math.round((gift ?? 0) * 100) : null, stock: limited ? (stock ?? 0) : null };
  return (
    <Modal title={r ? `Edit “${r.name}”` : "New reward"} onClose={onClose} onSubmit={() => void confirm.run(() => api(r ? "PATCH" : "POST", r ? `/loyalty/rewards/${r.id}` : "/loyalty/rewards", body), () => onDone(r ? "Reward saved." : `“${name.trim()}” added.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !name.trim() || !cost}>{r ? "Save" : "Add reward"}</button>
    </>}>
      <div className="formgrid">
        <label className="fld">Name<input aria-label="Reward name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. A free class" /></label>
        <NumberField label="Costs" aria="Cost in points" value={cost} min={1} suffix={pointsName.toLowerCase()} onChange={setCost} />
        <label className="fld full"><span>Description <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Reward description" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="fld full">What they get<select aria-label="What they get" value={kind} onChange={(e) => setKindTo(e.target.value as Kind)}>{Object.entries(kinds).map(([k, o]) => <option key={k} value={k}>{o.label}</option>)}</select></label>
      </div>
      <span className="hint">{kinds[kind]?.help}</span>
      {needsReward && <RewardFields value={reward} onChange={setReward} currency={currency} prefix="Reward" />}
      {kind === "gift_card" && <NumberField label={`Gift card value (${currency})`} aria="Gift card value" value={gift} min={1} step={1} onChange={setGift} />}
      <label className="check"><input type="checkbox" checked={limited} onChange={(e) => setLimited(e.target.checked)} /> Only a set number available</label>
      {limited && <NumberField label="How many" aria="How many available" value={stock} min={0} onChange={setStock} />}
      {confirm.node}
    </Modal>
  );
}

/** Give or take points by hand (a goodwill gesture, or fixing a mistake). The client sees the reason. */
function GivePoints({ name, plural, onClose, onDone }: { name: string; plural: string; onClose(): void; onDone(m: string): void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; firstName: string; lastName: string; email: string | null }[]>([]);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  const [take, setTake] = useState(false);
  const [points, setPoints] = useState<number | null>(50);
  const [reason, setReason] = useState("");
  const confirm = useConfirm();
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => { api<typeof found>("GET", `/clients?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.slice(0, 8)), () => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const n = Math.abs(points ?? 0);
  const label = `${n} ${n === 1 ? name.toLowerCase() : plural.toLowerCase()}`;
  return (
    <Modal title={`Give or take ${plural.toLowerCase()}`} onClose={onClose} onSubmit={() => client && void confirm.run(() => api("POST", `/clients/${client.id}/loyalty`, { points: take ? -n : n, reason: reason.trim() }), () => onDone(take ? `Took ${label} from ${client.name}.` : `Gave ${client.name} ${label}.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !client || !n || !reason.trim()}>{take ? `Take ${label}` : `Give ${label}`}</button>
    </>}>
      {client ? <span className="row"><b>{client.name}</b><button type="button" className="btn ghost sm" onClick={() => setClient(null)}>Change</button></span> : <>
        <label className="fld">Find a client<input aria-label="Find a client" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></label>
        <div className="picklist">{found.map((f) => <button key={f.id} type="button" className="pickrow" onClick={() => setClient({ id: f.id, name: `${f.firstName} ${f.lastName}` })}><b>{f.firstName} {f.lastName}</b> <span className="muted">{f.email ?? ""}</span></button>)}</div>
      </>}
      <div className="seg" role="group" aria-label="Give or take" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={!take} onClick={() => setTake(false)}>Give</button>
        <button type="button" aria-pressed={take} onClick={() => setTake(true)}>Take away</button>
      </div>
      <div className="formgrid">
        <NumberField label={plural} aria="Points" value={points} min={1} onChange={setPoints} />
        <label className="fld">Reason<input aria-label="Reason" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={take ? "e.g. Added by mistake" : "e.g. Sorry about the cancelled class"} /></label>
      </div>
      <span className="hint">They see the reason in their points history.</span>
      {confirm.node}
    </Modal>
  );
}
