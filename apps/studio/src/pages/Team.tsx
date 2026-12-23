import { useCallback, useEffect, useState } from "react";
import { classPay, describePayRate, type PayRateTerms } from "@studio/shared";
import { api, type ApiError } from "../lib/api";
import { plural, todayIn } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Staff & pay (owners and admins), as in the preview: the team and how each person is paid.
 * People added but not signed in yet wait at the top (they sign in at the studio app with their
 * email and a code; there's no password). Click someone for their access and pay details: change
 * their role or take them off the team, and set pay rates (a usual rate, or one for particular
 * classes, from a date). Only the owner adds, changes or removes admins (the API checks).
 */
interface Member { id: string; firstName: string; lastName: string; email: string; phone: string | null; role: string; roleLabel: string; status: "active" | "invited"; invitedAt: string | null }
interface Rate { id: string; staffId: string; classTypeIds: string[]; appliesTo: string; type: string; typeLabel: string; description: string; effectiveFrom: string; scope?: string; startsLater?: boolean }
interface PayLine { staffId: string; total: string; totalCents: number; classes: unknown[] }
interface Report { period: { label: string }; currency: string; staff: PayLine[] }
interface ClassType { id: string; name: string; color: string }
const nameOf = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();
const ROLES: [string, string, string][] = [
  ["instructor", "Instructor", "Sees their own classes and client lists, takes attendance, and asks for cover."],
  ["front_desk", "Front of House", "Sees the whole schedule and every client list, takes attendance. Can't change classes or prices."],
  ["admin", "Admin", "Sees and changes everything. Only the owner can add admins."],
];
const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function Team() {
  const { studio, userId } = useSession();
  const owner = studio?.role === "owner";
  const [team, setTeam] = useState<Member[] | null>(null);
  const [rates, setRates] = useState<Rate[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [types, setTypes] = useState<ClassType[]>([]);
  const [currency, setCurrency] = useState("SGD");
  const [payPeriod, setPayPeriod] = useState("monthly");
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<Member | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    Promise.all([api<Member[]>("GET", "/staff/team"), api<Rate[]>("GET", "/pay-rates"), api<Report>("GET", "/payroll"), api<ClassType[]>("GET", "/class-types"), api<{ currency: string; payPeriod: string }>("GET", "/settings")])
      .then(([t, r, p, ct, s]) => { setTeam(t); setRates(r); setReport(p); setTypes(ct); setCurrency(s.currency); setPayPeriod(s.payPeriod); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setAdding(false); setOpen(null); say(m); load(); };
  if (err) return <Notice kind="error" title="Staff & pay didn't load">{err}</Notice>;
  if (!team || !report) return <p className="loading">Loading…</p>;

  const today = new Date().toISOString().slice(0, 10);
  /** Each person's current rates: the latest started one for each scope (usual, each set of classes, salary). */
  const current = (id: string) => {
    const started = rates.filter((r) => r.staffId === id && r.effectiveFrom <= today).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    const key = (r: Rate) => (r.type === "salary" ? "salary" : [...r.classTypeIds].sort().join(",") || "usual");
    return started.filter((r, i) => started.findIndex((x) => key(x) === key(r)) === i);
  };
  const waiting = team.filter((m) => m.status === "invited");
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Staff &amp; pay</h1>
          <p className="muted">Your team and how each person is paid. Click someone for their access and pay details.</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ Add staff</button>
      </div>
      {act.node}
      {waiting.length > 0 && (
        <section className="card" aria-label="Added, not signed in yet">
          <h2>Added, not signed in yet · {waiting.length}</h2>
          <span className="hint">They sign in at the studio app with their email address and a code we email them. There's no password.</span>
          {waiting.map((m) => (
            <div key={m.id} className="reqrow">
              <span className="who"><Avatar name={nameOf(m)} size="xs" /><span><b>{nameOf(m)}</b> · {m.roleLabel}<br /><span className="muted">{m.email}{m.invitedAt ? ` · added ${day(m.invitedAt)}` : ""}</span></span></span>
              <span className="row">
                <button type="button" className="btn sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/staff/${m.id}/resend-invite`), () => { say(`Sent again to ${m.email}.`); load(); })}>Resend email</button>
                <button type="button" className="btn ghost sm" onClick={() => setOpen(m)}>Details</button>
              </span>
            </div>
          ))}
        </section>
      )}
      <div className="tblwrap">
        <table className="tbl cards">
          <thead><tr><th>Name</th><th>Access</th><th>Pay</th><th className="num">{report.period.label} so far</th></tr></thead>
          <tbody>
            {team.map((m) => {
              const cur = current(m.id);
              const later = rates.filter((r) => r.staffId === m.id && r.effectiveFrom > today);
              const paid = report.staff.find((x) => x.staffId === m.id);
              return (
                <tr key={m.id} className="click" tabIndex={0} aria-label={`Open ${nameOf(m)}`} onClick={() => setOpen(m)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(m); } }}>
                  <td><div className="cellp"><Avatar name={nameOf(m)} size="xs" /><b>{nameOf(m)}</b>{m.id === userId && <span className="muted"> (you)</span>}</div></td>
                  <td>{m.roleLabel}{m.status === "invited" && <><br /><span className="tag">Not signed in yet</span></>}</td>
                  <td className="full">{cur.length ? cur.map((r) => <span key={r.id} style={{ display: "block" }}>{r.classTypeIds.length || r.type === "salary" ? `${r.appliesTo}: ` : ""}{r.description}</span>) : <span className="tag warn">No pay rate</span>}{later.length > 0 && <span className="tag">Changes {day(later[0]!.effectiveFrom)}</span>}</td>
                  <td className="num" data-label="So far">{paid ? paid.total : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <span className="hint">Bank details aren't kept here: pay through your bank or payroll provider. Payroll for each pay period is on its way.</span>
      {adding && <AddStaff owner={owner} onClose={() => setAdding(false)} onDone={done} />}
      {open && <Person m={open} me={userId} owner={owner} types={types} currency={currency} payPeriod={payPeriod} onClose={() => { setOpen(null); load(); }} onDone={done} say={say} />}
      {toast}
    </>
  );
}

/** Add someone: they get an email to sign in at the studio app with that address (no password). */
function AddStaff({ owner, onClose, onDone }: { owner: boolean; onClose(): void; onDone(m: string): void }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState("instructor");
  const confirm = useConfirm();
  const save = () => void confirm.run(
    () => api("POST", "/staff/invites", { firstName: first.trim(), lastName: last.trim(), email: email.trim(), phone: phone.trim() || null, role }),
    () => onDone(`${first.trim()} is added and has been emailed how to sign in. They show as “not signed in yet” until they do.`),
  );
  return (
    <Modal title="Add staff" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Add and email them</button>
    </>}>
      <div className="formgrid">
        <label className="fld">First name<input aria-label="First name" maxLength={60} autoComplete="off" value={first} onChange={(e) => setFirst(e.target.value)} /></label>
        <label className="fld">Last name<input aria-label="Last name" maxLength={60} autoComplete="off" value={last} onChange={(e) => setLast(e.target.value)} /></label>
        <label className="fld full">Email<input aria-label="Email" type="email" maxLength={200} autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="e.g. mia@yourstudio.com" /><span className="hint">Their sign-in. Use a different email from any client account they have.</span></label>
        <label className="fld full"><span>Phone <span className="hint">(optional)</span></span><input aria-label="Phone" maxLength={30} value={phone} onChange={(e) => setPhone(e.target.value)} /></label>
      </div>
      <fieldset className="plainset"><legend>What they can do</legend>
        <div className="optgrid three">
          {ROLES.filter(([v]) => v !== "admin" || owner).map(([v, l, h]) => <label key={v} className={`opt${role === v ? " on" : ""}`}><input type="radio" name="role" checked={role === v} onChange={() => setRole(v)} /><span><b>{l}</b><span className="hint">{h}</span></span></label>)}
        </div>
      </fieldset>
      <Notice kind="info">They'll get an email telling them to sign in at the studio app with this address. We email them a 6-digit code each time; there's no password to set.</Notice>
      {confirm.node}
    </Modal>
  );
}

interface PayDetail { current: Rate[]; history: Rate[]; upcoming: Rate[]; thisPeriod: { period: { label: string }; total: string | null; classes: number; warnings: string[] }; adjustments: { id: string; date: string; amountCents: number; reason: string }[] }

/** One person: access (role, take off the team) and pay (rates now, coming up, history; adjustments). */
function Person({ m, me, owner, types, currency, payPeriod, onClose, onDone, say }: { m: Member; me: string | null; owner: boolean; types: ClassType[]; currency: string; payPeriod: string; onClose(): void; onDone(msg: string): void; say(msg: string): void }) {
  const [pay, setPay] = useState<PayDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [rating, setRating] = useState(false);
  const [removing, setRemoving] = useState(false);
  const act = useConfirm();
  const load = useCallback(() => api<PayDetail>("GET", `/staff/${m.id}/pay`).then(setPay, (e: ApiError) => setErr(e.message)), [m.id]);
  useEffect(() => { void load(); }, [load]);
  const isOwner = m.role === "owner", isMe = m.id === me;
  const canChange = !isOwner && !isMe && (owner || m.role !== "admin");
  if (rating) return <RateEditor m={m} types={types} currency={currency} payPeriod={payPeriod} onClose={() => setRating(false)} onDone={(msg) => { setRating(false); say(msg); void load(); }} />;
  if (removing) return (
    <Modal title={`Take ${m.firstName} off the team?`} onClose={() => setRemoving(false)} onSubmit={() => void act.run(() => api("DELETE", `/staff/${m.id}`), () => onDone(`${nameOf(m)} is off the team. Their past classes and pay records stay.`))} footer={<>
      <button type="button" className="btn ghost" onClick={() => setRemoving(false)}>Keep them</button>
      <button type="submit" className="btn danger" disabled={act.busy}>Take off the team</button>
    </>}>
      <span>{nameOf(m)} loses access to the studio from now. Their past classes and pay records stay. Upcoming classes they teach keep them as the instructor until you change it.</span>
      {act.node}
    </Modal>
  );
  const line = (r: Rate) => <div key={r.id} className="rateline"><span><b>{r.type === "salary" ? "Salary" : r.classTypeIds.length ? r.appliesTo : "Usual rate"}</b>: {r.description}</span><span className="muted nowrap">{r.startsLater ? "Starts" : "From"} {day(r.effectiveFrom)}</span>
    <button type="button" className="btn ghost sm danger" aria-label={`Remove ${r.description} from ${day(r.effectiveFrom)}`} disabled={act.busy} onClick={() => void act.run(() => api("DELETE", `/pay-rates/${r.id}`), () => { say("Pay rate removed."); void load(); })}>Remove</button></div>;
  const older = pay ? pay.history.filter((r) => !r.startsLater && !pay.current.some((c) => c.effectiveFrom === r.effectiveFrom && c.description === r.description)) : [];
  return (
    <Modal title={nameOf(m)} wide onClose={onClose} onSubmit={onClose} footer={<>
      <button type="button" className="btn primary" onClick={() => setRating(true)}>Change pay rate</button>
      <button type="submit" className="btn">Close</button>
    </>}>
      <span className="muted">{m.email}{m.phone ? ` · ${m.phone}` : ""}</span>
      <section className="dsec" aria-label="Access">
        <h3 className="sub">Access</h3>
        {canChange ? (
          <div className="row">
            <select aria-label="Access level" value={m.role} disabled={act.busy} onChange={(e) => { const role = e.target.value; void act.run(() => api("PATCH", `/staff/${m.id}/role`, { role }), () => onDone(`${m.firstName} is now ${ROLES.find(([v]) => v === role)?.[1]}.`)); }}>
              {ROLES.filter(([v]) => v !== "admin" || owner).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <button type="button" className="btn ghost sm danger" onClick={() => setRemoving(true)}>Take off the team</button>
          </div>
        ) : <span>{m.roleLabel}<span className="muted"> · {isOwner ? "the owner's access can't be changed" : isMe ? "you can't change your own access" : "only the owner changes an admin's access"}</span></span>}
        {m.status === "invited" && <span className="hint">Not signed in yet. They sign in at the studio app with {m.email} and an emailed code.</span>}
      </section>
      {err && <Notice kind="error">{err}</Notice>}
      {!pay && !err && <span className="muted">Loading…</span>}
      {pay && <>
        <div className="kpis">
          <div className="kpi"><small>{pay.thisPeriod.period.label} so far</small><b>{pay.thisPeriod.total ?? "–"}</b></div>
          <div className="kpi"><small>Classes taught</small><b>{pay.thisPeriod.classes}</b></div>
        </div>
        {pay.thisPeriod.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
        <section className="dsec" aria-label="Pay now"><h3 className="sub">Pay now</h3>{pay.current.length ? pay.current.map(line) : <span className="hint">No pay rate yet. Classes they teach show with no pay until one is added.</span>}</section>
        {pay.upcoming.length > 0 && <section className="dsec" aria-label="Coming up"><h3 className="sub">Coming up</h3>{pay.upcoming.map(line)}</section>}
        <section className="dsec" aria-label="Rate history"><h3 className="sub">Rate history</h3>{older.length ? older.map(line) : <span className="hint">No earlier rates.</span>}<span className="hint">Past classes keep the rate that applied on the day.</span></section>
        {pay.adjustments.length > 0 && <section className="dsec" aria-label="Adjustments"><h3 className="sub">Adjustments</h3>{pay.adjustments.map((a) => <div key={a.id} className="rateline"><span>{a.reason} <span className="muted">· {day(a.date)}</span></span><b>{a.amountCents < 0 ? "−" : "+"}{currency} {(Math.abs(a.amountCents) / 100).toFixed(2)}</b></div>)}</section>}
      </>}
      {act.node}
    </Modal>
  );
}

const PAY_TYPES: [string, string, string][] = [
  ["per_class", "Per class", "A flat amount for each class"],
  ["per_client", "Per client", "An amount for each client, with an optional base and minimum"],
  ["tiered", "Tiered by size", "Set amounts by how many come"],
  ["hourly", "Hourly", "Paid on how long the class is"],
  ["salary", "Salary", "A fixed amount each pay period"],
];
const PERIOD_NOUN: Record<string, string> = { weekly: "week", fortnightly: "fortnight", twice_monthly: "half-month", monthly: "month" };

/** A new pay rate for someone, from a date: for every class (their usual rate) or for particular classes. */
function RateEditor({ m, types, currency, payPeriod, onClose, onDone }: { m: Member; types: ClassType[]; currency: string; payPeriod: string; onClose(): void; onDone(msg: string): void }) {
  const [group, setGroup] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [type, setType] = useState(m.role === "front_desk" ? "salary" : "per_class");
  const [amount, setAmount] = useState("50");
  const [perClient, setPerClient] = useState("3");
  const [after, setAfter] = useState("0");
  const [min, setMin] = useState("");
  const [tiers, setTiers] = useState<[string, string][]>([["0", "40"], ["6", "55"], ["12", "70"]]);
  const [from, setFrom] = useState(todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone));
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const c = (v: string) => Math.round(Number(v || 0) * 100);
  const terms: PayRateTerms = { type: type as PayRateTerms["type"], amountCents: type === "tiered" ? null : c(amount), perClientCents: c(perClient), clientsIncluded: Number(after) || 0, minimumCents: min ? c(min) : null, tiers: tiers.map(([f, a]) => ({ fromClients: Number(f) || 0, amountCents: c(a) })) };
  const fmt = (cents: number) => `${currency} ${(cents / 100).toFixed(2)}`;
  const example = type === "salary"
    ? `Pays ${fmt(c(amount))} every ${PERIOD_NOUN[payPeriod] ?? "pay period"}, whatever classes they teach.`
    : `A 50-minute class with 3 clients pays ${fmt(classPay(terms, { headcount: 3, minutes: 50 }))}; with 8, ${fmt(classPay(terms, { headcount: 8, minutes: 50 }))}; with 14, ${fmt(classPay(terms, { headcount: 14, minutes: 50 }))}.`;
  const save = () => {
    if (group && !ids.length) { setProblem("Pick the classes this rate is for."); return; }
    if (type === "tiered" && new Set(tiers.map(([f]) => Number(f))).size !== tiers.length) { setProblem("Each tier needs a different starting number."); return; }
    setProblem(null);
    const body = {
      staffId: m.id, classTypeIds: group ? ids : [], type, effectiveFrom: from,
      ...(type === "per_class" || type === "hourly" || type === "salary" ? { amountCents: c(amount) } : {}),
      ...(type === "per_client" ? { amountCents: c(amount) || null, perClientCents: c(perClient), clientsIncluded: Number(after) || 0, minimumCents: min ? c(min) : null } : {}),
      ...(type === "tiered" ? { tiers: terms.tiers } : {}),
    };
    void confirm.run(() => api("POST", "/pay-rates", body), () => onDone(`Saved: ${describePayRate(terms, fmt, PERIOD_NOUN[payPeriod])}. Classes from ${day(from)} use it; earlier ones keep the old rate.`));
  };
  const money = (label: string, v: string, set: (x: string) => void, hint?: string) => <label className="fld">{label} ({currency})<input aria-label={label} type="number" min={0} step="0.5" value={v} onChange={(e) => set(e.target.value)} />{hint && <span className="hint">{hint}</span>}</label>;
  return (
    <Modal title={`Pay rate for ${nameOf(m)}`} wide onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Save rate</button>
    </>}>
      <fieldset className="plainset"><legend>For</legend>
        <div className="optgrid">
          <label className={`opt${!group ? " on" : ""}`}><input type="radio" name="for" checked={!group} onChange={() => setGroup(false)} /><span><b>Every class</b><span className="hint">Their usual rate</span></span></label>
          <label className={`opt${group ? " on" : ""}`}><input type="radio" name="for" checked={group} onChange={() => { setGroup(true); if (type === "salary") setType("per_class"); }} /><span><b>Particular classes</b><span className="hint">One or a group sharing this rate</span></span></label>
        </div>
        {group && <>
          <div className="chips" role="group" aria-label="Classes this rate is for">{types.map((t) => <button key={t.id} type="button" aria-pressed={ids.includes(t.id)} onClick={() => setIds(ids.includes(t.id) ? ids.filter((x) => x !== t.id) : [...ids, t.id])}><span className="sw" style={{ background: t.color }} />{t.name}</button>)}</div>
          <span className="hint">{ids.length ? "Other classes use their usual rate." : "Pick the classes that share this rate."}</span>
        </>}
      </fieldset>
      <fieldset className="plainset"><legend>Pay type</legend>
        <div className="optgrid three">
          {PAY_TYPES.filter(([v]) => !(v === "salary" && group)).map(([v, l, h]) => <label key={v} className={`opt${type === v ? " on" : ""}`}><input type="radio" name="paytype" checked={type === v} onChange={() => setType(v)} /><span><b>{l}</b><span className="hint">{h}</span></span></label>)}
        </div>
      </fieldset>
      <div className="formgrid">
        {type === "per_class" && money("Per class", amount, setAmount)}
        {type === "hourly" && money("Per hour of class", amount, setAmount)}
        {type === "salary" && money(`Per ${PERIOD_NOUN[payPeriod] ?? "pay period"}`, amount, setAmount, "Paid each pay period.")}
        {type === "per_client" && <>
          {money("Per client", perClient, setPerClient)}
          <label className="fld">Starting after<input aria-label="Starting after" type="number" min={0} value={after} onChange={(e) => setAfter(e.target.value)} /><span className="hint">0 = every client counts.</span></label>
          {money("Base per class", amount, setAmount, "Optional.")}
          {money("Minimum per class", min, setMin, "Optional.")}
        </>}
        {type === "tiered" && (
          <div className="fld full"><span>Tiers</span>
            {tiers.map(([f, a], i) => (
              <span key={i} className="row">
                <span className="muted">From</span>
                <input aria-label={`Tier ${i + 1}, from how many clients`} type="number" min={0} style={{ width: 70 }} value={f} disabled={i === 0} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? [e.target.value, t[1]] : t)))} />
                <span className="muted">clients:</span>
                <input aria-label={`Tier ${i + 1}, pay`} type="number" min={0} step="0.5" style={{ width: 90 }} value={a} onChange={(e) => setTiers(tiers.map((t, j) => (j === i ? [t[0], e.target.value] : t)))} />
                <span className="muted">{currency}</span>
                {i > 0 && tiers.length > 2 && <button type="button" className="btn ghost sm" onClick={() => setTiers(tiers.filter((_, j) => j !== i))}>Remove</button>}
              </span>
            ))}
            {tiers.length < 10 && <span><button type="button" className="btn sm" onClick={() => { const last = tiers.at(-1)!; setTiers([...tiers, [String((Number(last[0]) || 0) + 5), String((Number(last[1]) || 0) + 15)]]); }}>+ Add a tier</button></span>}
          </div>
        )}
        <label className="fld">Starting from<input aria-label="Starting from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><span className="hint">Classes from this date use it. Earlier ones keep the rate they had.</span></label>
      </div>
      <div className="preview-terms"><h4>Example</h4><span>{example}</span></div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
