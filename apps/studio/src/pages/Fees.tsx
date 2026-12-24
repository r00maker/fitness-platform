import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Fees (owners and admins), as in the preview: late-cancellation and no-show fees (and package
 * extension and early cancellation fees) to collect or waive. Late-cancellation fees are final
 * straight away; no-show fees follow attendance until it locks at midnight after the class.
 */
interface Fee {
  id: string; clientId: string; clientName: string; type: string; typeLabel: string; amount: string; amountCents: number; currency: string; status: "pending" | "waived" | "charged";
  className: string | null; classWhen: string | null; createdAt: string; final: boolean; finalNote: string | null; waivedReason: string | null;
}
const VIEWS: [string, string][] = [["pending", "To collect"], ["charged", "Paid"], ["waived", "Waived"], ["all", "All"]];
const PAY_METHODS: [string, string][] = [["card", "Card"], ["cash", "Cash"], ["qr", "QR payment (PayNow, DuitNow, PromptPay)"], ["bank_transfer", "Bank transfer"], ["other", "Other"]];
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function Fees() {
  const [view, setView] = useState("pending");
  const [list, setList] = useState<Fee[] | null>(null);
  const [due, setDue] = useState<Fee[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState<Fee | null>(null);
  const [waiving, setWaiving] = useState<Fee | null>(null);
  const [toast, say] = useToast();
  const load = useCallback(() => {
    Promise.all([api<Fee[]>("GET", `/fees?status=${view}`), view === "pending" ? null : api<Fee[]>("GET", "/fees")])
      .then(([l, d]) => { setList(l); setDue(d ?? l); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [view]);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setPaying(null); setWaiving(null); say(m); load(); };
  const total = due.reduce((n, f) => n + f.amountCents, 0);
  const cur = due[0]?.currency ?? "SGD";
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Fees</h1>
          <p className="muted">{due.length ? `${cur} ${(total / 100).toFixed(2)} to collect from ${plural(new Set(due.map((f) => f.clientId)).size, "client")}. ` : "Nothing to collect. "}Late-cancellation fees are final straight away; no-show fees become final at midnight after the class, when attendance locks.</p>
        </div>
      </div>
      <div className="seg" role="group" aria-label="Show" style={{ alignSelf: "flex-start" }}>
        {VIEWS.map(([v, l]) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{l}</button>)}
      </div>
      {err && <Notice kind="error" title="Fees didn't load">{err}</Notice>}
      {!list && !err && <p className="loading">Loading…</p>}
      {list && (
        <div className="tblwrap">
          <table className="tbl cards">
            <thead><tr><th>Client</th><th>Fee</th><th>Class</th><th className="num">Amount</th><th>Added</th><th>Status</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {list.map((f) => (
                <tr key={f.id} aria-label={`${f.typeLabel}, ${f.clientName}`}>
                  <td><Link className="cellp" to={`/clients/${f.clientId}`}><Avatar name={f.clientName} size="xs" /><b>{f.clientName}</b></Link></td>
                  <td>{f.typeLabel}</td>
                  <td className="full">{f.className ? <>{f.className}<br /><span className="muted">{f.classWhen}</span></> : <span className="muted">–</span>}</td>
                  <td className="num" data-label="Amount"><b>{f.amount}</b></td>
                  <td className="nowrap" data-label="Added">{day(f.createdAt)}</td>
                  <td className="full">
                    {f.status === "pending" ? (f.final ? <span className="tag warn">To collect</span> : <><span className="tag">Final after midnight</span><br /><span className="muted">{f.finalNote}</span></>)
                      : f.status === "charged" ? <span className="tag ok">Paid</span>
                        : <><span className="tag">Waived</span>{f.waivedReason && <><br /><span className="muted">{f.waivedReason}</span></>}</>}
                  </td>
                  <td className="full">{f.status === "pending" && <span className="row nowrap"><button type="button" className="btn sm" onClick={() => setPaying(f)}>Mark paid…</button><button type="button" className="btn ghost sm" onClick={() => setWaiving(f)}>Waive…</button></span>}</td>
                </tr>
              ))}
              {!list.length && <tr><td colSpan={7} className="empty">{view === "pending" ? "Nothing to collect." : "No fees here."}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {paying && <PayFee f={paying} onClose={() => setPaying(null)} onDone={done} />}
      {waiving && <WaiveFee f={waiving} onClose={() => setWaiving(null)} onDone={done} />}
      {toast}
    </>
  );
}

function PayFee({ f, onClose, onDone }: { f: Fee; onClose(): void; onDone(m: string): void }) {
  const [method, setMethod] = useState("card");
  const confirm = useConfirm();
  const save = () => void confirm.run((ack) => api("POST", `/fees/${f.id}/mark-paid`, { method, acknowledge: ack }), () => onDone(`${f.clientName}'s ${f.typeLabel.toLowerCase()} is paid. A receipt is on the sale.`));
  return (
    <Modal title={`${f.clientName} paid ${f.amount}?`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Mark paid</button>
    </>}>
      <span className="hint">{f.typeLabel}{f.className ? ` · ${f.className}, ${f.classWhen}` : ""}.</span>
      <label className="fld">How they paid<select aria-label="How they paid" value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {confirm.node}
    </Modal>
  );
}

function WaiveFee({ f, onClose, onDone }: { f: Fee; onClose(): void; onDone(m: string): void }) {
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const save = () => {
    if (!reason.trim()) { setProblem("Add a short reason. It's kept on their history."); return; }
    void confirm.run(() => api("POST", `/fees/${f.id}/waive`, { reason: reason.trim() }), () => onDone(`Waived ${f.clientName}'s ${f.typeLabel.toLowerCase()}.`));
  };
  return (
    <Modal title={`Waive ${f.clientName}'s fee?`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Waive fee</button>
    </>}>
      <span className="hint">{f.typeLabel}, {f.amount}{f.className ? ` · ${f.className}, ${f.classWhen}` : ""}.</span>
      <label className="fld">Reason<input aria-label="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. First visit, unwell, our mistake" /></label>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
