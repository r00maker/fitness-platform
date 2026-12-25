import { useEffect, useState } from "react";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { NumberField, RewardFields, describeReward, fmtMoney, type Reward } from "./shared";

/**
 * Referrals: clients share a code; when a friend qualifies (classes, spend or a package bought
 * within a set time), the referrer gets a reward. An optional welcome gift for the friend.
 * Settings, how it reads to clients, and everyone referred so far.
 */
type Qualify = "classes_attended" | "spend" | "package_bought";
interface Settings {
  referralsEnabled: boolean; referralQualify: Qualify; referralQualifyValue: number; referralQualifyWithinDays: number;
  referrerReward: Reward; refereeReward: Reward | null; referralCodeWindowDays: number; referralMonthlyCap: number | null;
  qualifyOptions: Record<Qualify, string>; howItWorks: string[];
}
interface Referral { id: string; referrer: string; referee: string; code: string; via: string; status: "pending" | "rewarded" | "capped" | "expired" | "void"; createdAt: string; rewardedAt: string | null }

const STATUS: Record<Referral["status"], [string, string]> = { pending: ["Waiting to qualify", ""], rewarded: ["Rewarded", "ok"], capped: ["Over the monthly limit", "warn"], expired: ["Didn't qualify in time", ""], void: ["Cancelled", ""] };
const VIA: Record<string, string> = { joined: "Code at sign-up", later: "Code added later", staff: "Added by the studio" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function Referrals({ currency }: { currency: string }) {
  const [s, setS] = useState<Settings | null>(null);
  const [draft, setDraft] = useState<Partial<Settings>>({});
  const [list, setList] = useState<Referral[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  useEffect(() => {
    api<Settings>("GET", "/referrals/settings").then(setS, (e: ApiError) => setErr(e.message));
    api<Referral[]>("GET", "/referrals").then(setList, (e: ApiError) => setErr(e.message));
  }, []);
  const save = async (patch: Partial<Settings>, msg: string) => {
    setBusy(true);
    const { qualifyOptions: _q, howItWorks: _h, ...body } = patch as Settings;
    try { setS(await api<Settings>("PATCH", "/referrals/settings", body)); setDraft({}); say(msg); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  if (err) return <Notice kind="error" title="Referrals didn't load">{err}</Notice>;
  if (!s || !list) return <p className="loading">Loading…</p>;
  const v = { ...s, ...draft } as Settings;
  const dirty = Object.keys(draft).length > 0;
  const money = v.referralQualify === "spend";
  return (
    <section aria-label="Referrals" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <section className="card" aria-label="Referral settings" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div><h2>Refer a friend</h2><span className="muted">Clients share a code. When the friend qualifies, the client gets a reward.</span></div>
          <label className="check"><input type="checkbox" aria-label="Referrals on" checked={s.referralsEnabled} disabled={busy} onChange={(e) => void save({ referralsEnabled: e.target.checked }, e.target.checked ? "Referrals are on. Clients see their code in the app." : "Referrals are off. Friends already referred can still qualify.")} /> On</label>
        </div>
        <div className="formgrid">
          <label className="fld">The friend qualifies when they<select aria-label="The friend qualifies when they" value={v.referralQualify} onChange={(e) => {
            const q = e.target.value as Qualify;
            setDraft({ ...draft, referralQualify: q, referralQualifyValue: q === "spend" ? 10000 : q === "classes_attended" ? 1 : v.referralQualifyValue });
          }}>{Object.entries(s.qualifyOptions).map(([k, l]) => <option key={k} value={k}>{l.charAt(0).toLowerCase() + l.slice(1)}</option>)}</select></label>
          {v.referralQualify !== "package_bought" && (money
            ? <NumberField label={`Amount (${currency})`} aria="Qualifying amount" value={v.referralQualifyValue / 100} step={1} onChange={(n) => setDraft({ ...draft, referralQualifyValue: Math.max(1, Math.round((n ?? 0) * 100)) })} />
            : <NumberField label="Classes" aria="Qualifying classes" value={v.referralQualifyValue} min={1} onChange={(n) => setDraft({ ...draft, referralQualifyValue: Math.max(1, n ?? 1) })} />)}
          <NumberField label="Within" aria="Days to qualify" value={v.referralQualifyWithinDays} min={7} suffix="days of joining" onChange={(n) => setDraft({ ...draft, referralQualifyWithinDays: n ?? 7 })} />
        </div>
        <h3 className="subhead">What the client gets</h3>
        <RewardFields value={v.referrerReward} onChange={(r) => setDraft({ ...draft, referrerReward: r })} currency={currency} prefix="Referrer reward" />
        <label className="check"><input type="checkbox" checked={!!v.refereeReward} onChange={(e) => setDraft({ ...draft, refereeReward: e.target.checked ? { type: "discount", percent: 10, amountCents: null, validDays: 30 } : null })} /> Give the friend a welcome gift too</label>
        {v.refereeReward && <RewardFields value={v.refereeReward} onChange={(r) => setDraft({ ...draft, refereeReward: r })} currency={currency} prefix="Welcome gift" />}
        <div className="formgrid">
          <NumberField label="Friends can add a code up to" aria="Days to add a code" value={v.referralCodeWindowDays} min={0} suffix="days after joining" onChange={(n) => setDraft({ ...draft, referralCodeWindowDays: n ?? 0 })} />
          <label className="fld">Limit per client<select aria-label="Limit per client" value={v.referralMonthlyCap === null ? "" : "cap"} onChange={(e) => setDraft({ ...draft, referralMonthlyCap: e.target.value ? 3 : null })}><option value="">No limit</option><option value="cap">At most a set number each month</option></select></label>
          {v.referralMonthlyCap !== null && <NumberField label="Rewards a month, at most" aria="Rewards a month" value={v.referralMonthlyCap} min={1} onChange={(n) => setDraft({ ...draft, referralMonthlyCap: Math.max(1, n ?? 1) })} />}
        </div>
        <div className="preview-terms"><h4>How it reads to clients{dirty ? " (once saved)" : ""}</h4>
          {dirty
            ? <span>When a friend {v.referralQualify === "spend" ? `spends ${fmtMoney(v.referralQualifyValue, currency)}` : v.referralQualify === "classes_attended" ? `attends ${v.referralQualifyValue} ${v.referralQualifyValue === 1 ? "class" : "classes"}` : "buys a package"} within {v.referralQualifyWithinDays} days of joining, you get {describeReward(v.referrerReward, currency)}.{v.refereeReward ? ` They get ${describeReward(v.refereeReward, currency)} as a welcome gift.` : ""}</span>
            : s.howItWorks.map((x) => <span key={x}>{x}</span>)}
        </div>
        <span className="row"><button type="button" className="btn primary" disabled={busy || !dirty} onClick={() => void save(draft, "Referral settings saved.")}>Save</button>{dirty && <button type="button" className="btn ghost" onClick={() => setDraft({})}>Undo changes</button>}</span>
      </section>

      <section className="card" aria-label="Referred so far" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <h2>Referred so far</h2>
        {list.length ? (
          <div className="tblwrap"><table className="tbl">
            <thead><tr><th>Friend</th><th>Referred by</th><th>Code</th><th>How</th><th>Status</th><th>Joined</th></tr></thead>
            <tbody>{list.map((r) => <tr key={r.id}><td>{r.referee}</td><td>{r.referrer}</td><td><code>{r.code}</code></td><td>{VIA[r.via] ?? r.via}</td><td><span className={`tag ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>{r.rewardedAt ? <span className="hint"> {day(r.rewardedAt)}</span> : null}</td><td>{day(r.createdAt)}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="muted">Nobody yet. Friends who join with a client's code show here.</p>}
      </section>
      {toast}
    </section>
  );
}
