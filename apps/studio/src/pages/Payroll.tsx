import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, fileUrl, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Payroll (owners and admins) and My pay (instructors and Front of House), as in the preview.
 *
 * Payroll shows one pay period at a time (‹ › to move between them): the total, and a card for each
 * person with their classes (date, class, clients counted, pay), salary, one-off adjustments and
 * anything to check (no pay rate, attendance not taken). Classes count once they've finished.
 * "Mark as paid" locks the period's figures; later changes then show as differences. "Export CSV"
 * downloads the period for a bank or payroll provider.
 *
 * My pay is the same view of your own pay, if Studio rules let instructors see it.
 */
interface Line { sessionId: string; date: string; time: string; className: string; minutes: number; clients: number; booked: number; attendanceTaken: boolean; cover: boolean; rate: string | null; amountCents: number | null; amount: string | null }
interface Adj { id: string; date: string; amountCents: number; amount: string; reason: string }
interface StaffPay {
  staffId: string; name: string; role: string; rates: { appliesTo: string; description: string; classTypeIds: string[]; type: string }[];
  classes: Line[]; salaryCents: number; adjustments: Adj[]; totalCents: number; total: string; upcomingClasses: number; warnings: string[];
}
interface Period { start: string; end: string; lastDay: string; label: string; previous: string; next: string }
interface Report {
  period: Period; currency: string; headcountRule: string; staff: StaffPay[]; totalCents: number; total: string; periodOver: boolean;
  paid: { paidAt: string; total: string; changesSince: { name: string; difference: string }[] } | null;
}
const day = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
const money = (cur: string, c: number) => `${c < 0 ? "−" : ""}${cur} ${(Math.abs(c) / 100).toFixed(2)}`;

/** Move between pay periods: ‹ label ›. */
function PeriodNav({ p, onGo }: { p: Period; onGo(date: string): void }) {
  return (
    <span className="periodnav">
      <button type="button" className="iconbtn" aria-label="Previous pay period" onClick={() => onGo(p.previous)}>‹</button>
      <b>{p.label}</b>
      <button type="button" className="iconbtn" aria-label="Next pay period" onClick={() => onGo(p.next)}>›</button>
    </span>
  );
}

/** A person's classes this period, with salary and adjustments. */
function Lines({ s, currency, onRemoveAdj }: { s: StaffPay; currency: string; onRemoveAdj?: (a: Adj) => void }) {
  return (
    <>
      {s.classes.length > 0 && (
        <div className="tblwrap">
          <table className="tbl">
            <thead><tr><th>Date</th><th>Class</th><th className="num">Clients</th><th className="num">Pay</th></tr></thead>
            <tbody>
              {s.classes.map((c) => (
                <tr key={c.sessionId}>
                  <td className="nowrap">{day(c.date)}</td>
                  <td>{c.time} {c.className}{c.cover && <span className="tag">Cover</span>}{!c.attendanceTaken && <span className="tag warn">Attendance not taken</span>}</td>
                  <td className="num">{c.clients}</td>
                  <td className="num">{c.amount ?? <span className="muted">No rate</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {s.salaryCents > 0 && <div className="rateline"><span>Salary</span><b>{money(currency, s.salaryCents)}</b></div>}
      {s.adjustments.map((a) => (
        <div key={a.id} className="rateline">
          <span>{a.reason} <span className="muted">· {day(a.date)}</span></span>
          <b>{a.amountCents > 0 ? "+" : ""}{money(currency, a.amountCents)}</b>
          {onRemoveAdj && <button type="button" className="btn ghost sm danger" aria-label={`Remove ${a.reason}`} onClick={() => onRemoveAdj(a)}>Remove</button>}
        </div>
      ))}
      {s.upcomingClasses > 0 && <span className="hint">{plural(s.upcomingClasses, "more class", "more classes")} this period still to come.</span>}
    </>
  );
}

export function Payroll() {
  const [date, setDate] = useState<string | null>(null);
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adj, setAdj] = useState<StaffPay | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    api<Report>("GET", `/payroll${date ? `?date=${date}` : ""}`).then((x) => { setR(x); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [date]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Notice kind="error" title="Payroll didn't load">{err}</Notice>;
  if (!r) return <p className="loading">Loading…</p>;

  const csv = async () => {
    try {
      const url = await fileUrl(`/v1/payroll/export.csv?date=${r.period.start}`);
      const a = document.createElement("a");
      a.href = url; a.download = `pay-${r.period.start}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) { say((e as ApiError).message); }
  };
  const markPaid = () => void act.run((ack) => api("POST", "/payroll/mark-paid", { date: r.period.start, acknowledge: ack }), () => { say(`${r.period.label} is marked as paid. Its figures are locked in.`); load(); });
  const removeAdj = (a: Adj) => void act.run(() => api("DELETE", `/pay-adjustments/${a.id}`), () => { say("Adjustment removed."); load(); });
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Payroll</h1>
          <p className="muted">Counting {r.headcountRule.toLowerCase()}. Change this under <Link to="/rules">Studio rules</Link>.</p>
        </div>
      </div>
      {act.node}
      <div className="card">
        <div className="sumbar">
          <PeriodNav p={r.period} onGo={setDate} />
          <span><span className="bignum" aria-label="Total pay">{r.total}</span><br /><span className="muted">{r.periodOver ? "Pay period finished" : "So far: classes count once they've finished"}</span></span>
          <span className="grow" />
          {r.paid
            ? <span className="tag ok">Paid {day(r.paid.paidAt)}</span>
            : <button type="button" className="btn primary" disabled={act.busy} onClick={markPaid}>Mark as paid</button>}
          <button type="button" className="btn" onClick={() => void csv()}>Export CSV</button>
        </div>
        {r.paid && r.paid.changesSince.length > 0 && (
          <Notice kind="warn" title="Changed since it was marked as paid">
            {r.paid.changesSince.map((c) => `${c.name}: ${c.difference}`).join(" · ")}. Settle these in the next pay run.
          </Notice>
        )}
      </div>
      <div className="stack">
        {r.staff.map((s) => {
          const isOpen = open === s.staffId;
          return (
            <article key={s.staffId} className="card paycard" aria-label={s.name}>
              <button type="button" className="ph" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.staffId)}>
                <Avatar name={s.name} />
                <span className="grow"><b>{s.name}</b> <span className="muted">· {s.role}</span><br /><span className="muted rates">{s.rates.map((x) => `${x.classTypeIds.length ? `${x.appliesTo}: ` : ""}${x.description}`).join(" · ") || "No pay rate yet"}</span></span>
                <span className="num"><b>{s.total}</b><br /><span className="muted">{plural(s.classes.length, "class", "classes")}</span></span>
              </button>
              {s.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
              {isOpen && <>
                <Lines s={s} currency={r.currency} onRemoveAdj={removeAdj} />
                <div className="row">
                  <button type="button" className="btn sm" onClick={() => setAdj(s)}>+ Adjustment</button>
                  <Link className="btn ghost sm" to="/team">Change pay rate</Link>
                </div>
              </>}
            </article>
          );
        })}
        {!r.staff.length && <div className="card"><span className="muted">No classes or pay in this period.</span></div>}
      </div>
      <span className="hint">Bank details aren't kept here: pay through your bank or payroll provider, using the CSV.</span>
      {adj && <Adjustment s={adj} currency={r.currency} period={r.period} onClose={() => setAdj(null)} onDone={(m) => { setAdj(null); say(m); load(); }} />}
      {toast}
    </>
  );
}

/** A one-off addition or deduction, e.g. a workshop, a bonus or a reimbursement. */
function Adjustment({ s, currency, period, onClose, onDone }: { s: StaffPay; currency: string; period: Period; onClose(): void; onDone(m: string): void }) {
  const [kind, setKind] = useState<"add" | "deduct">("add");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(period.lastDay < new Date().toISOString().slice(0, 10) ? period.lastDay : new Date().toISOString().slice(0, 10) < period.start ? period.start : new Date().toISOString().slice(0, 10));
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const save = () => {
    const cents = Math.round(Number(amount || 0) * 100);
    if (!(cents > 0)) { setProblem("Enter an amount."); return; }
    if (!reason.trim()) { setProblem("Add a short reason, e.g. “Workshop on 3 Nov”."); return; }
    setProblem(null);
    void confirm.run(
      () => api("POST", "/pay-adjustments", { staffId: s.staffId, date, amountCents: kind === "add" ? cents : -cents, reason: reason.trim() }),
      () => onDone(`${kind === "add" ? "Added" : "Deducted"} ${money(currency, cents)} for ${s.name.split(" ")[0]}.`),
    );
  };
  return (
    <Modal title={`Adjustment for ${s.name}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Save adjustment</button>
    </>}>
      <div className="seg" role="group" aria-label="Add or deduct" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={kind === "add"} onClick={() => setKind("add")}>Add</button>
        <button type="button" aria-pressed={kind === "deduct"} onClick={() => setKind("deduct")}>Deduct</button>
      </div>
      <div className="formgrid">
        <label className="fld">Amount ({currency})<input aria-label="Amount" type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
        <label className="fld">Date<input aria-label="Date" type="date" min={period.start} max={period.lastDay} value={date} onChange={(e) => setDate(e.target.value)} /><span className="hint">It's paid in the period this date is in.</span></label>
        <label className="fld full">Reason<input aria-label="Reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Workshop on 3 Nov, bonus, reimbursement" /></label>
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

/** Your own classes and pay, if the studio shows pay in the app. */
export function MyPay() {
  const [date, setDate] = useState<string | null>(null);
  const [r, setR] = useState<{ period: Period; currency: string; headcountRule: string; you: StaffPay | null } | null>(null);
  const [off, setOff] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    api<NonNullable<typeof r>>("GET", `/me/pay${date ? `?date=${date}` : ""}`).then((x) => { setR(x); setErr(null); }, (e: ApiError) => (e.status === 403 ? setOff(e.message) : setErr(e.message)));
  }, [date]);
  return (
    <>
      <div className="pagehead"><div><h1>My pay</h1><p className="muted">Your classes and what they pay. Only you and the studio's owners and admins can see this.</p></div></div>
      {off && <Notice kind="info">{off}</Notice>}
      {err && <Notice kind="error" title="Your pay didn't load">{err}</Notice>}
      {!r && !off && !err && <p className="loading">Loading…</p>}
      {r && <>
        <div className="card">
          <div className="sumbar">
            <PeriodNav p={r.period} onGo={setDate} />
            <span><span className="bignum" aria-label="Your pay">{r.you?.total ?? money(r.currency, 0)}</span><br /><span className="muted">So far · counting {r.headcountRule.toLowerCase()}</span></span>
          </div>
          {r.you?.rates.length ? <span className="muted">Your rate: {r.you.rates.map((x) => `${x.classTypeIds.length ? `${x.appliesTo}: ` : ""}${x.description}`).join(" · ")}</span> : null}
        </div>
        {r.you?.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
        {r.you && (r.you.classes.length || r.you.salaryCents || r.you.adjustments.length)
          ? <div className="card"><Lines s={r.you} currency={r.currency} /></div>
          : <div className="card"><span className="muted">No classes or pay in this period yet.{r.you?.upcomingClasses ? ` ${plural(r.you.upcomingClasses, "class", "classes")} still to come.` : ""}</span></div>}
      </>}
    </>
  );
}

