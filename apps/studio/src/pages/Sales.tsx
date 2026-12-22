import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, apiHtml, type ApiError } from "../lib/api";
import { addDays, plural, todayIn } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";
import { InvoiceDesign } from "../components/InvoiceDesign";

/**
 * Sales (owners and admins), as in the preview: every sale with its invoice and receipt.
 * Transactions lists them with what's been taken in, refunded and still to collect; opening one
 * shows its invoice and receipt (to print, save as PDF or email), and takes a payment at the desk
 * or gives a refund, back to how they paid (through Stripe when it was paid online) or as studio
 * credit. Invoice design sets the studio's details, look, numbering and tax, with a live preview.
 */
export interface Sale {
  id: string; number: string; receiptNumber: string | null; status: "open" | "paid" | "partly_refunded" | "refunded" | "void"; statusLabel: string;
  source: string; sourceLabel: string; client: { id: string; name: string; email: string | null }; description: string;
  lines: { description: string; detail?: string | null; quantity: number; amount: string; unit: string }[];
  subtotal: string; discount: string | null; credit: string | null; total: string; totalCents: number; tax: { label: string; amount: string } | null;
  refunded: string | null; refundableCents: number; issuedAt: string; paidAt: string | null; paymentMethod: string | null; receiptSentAt: string | null;
  refunds?: { id: string; amount: string; method: string; reason: string; undidSale: boolean; at: string }[];
}
interface List { summary: { takenIn: string; refunded: string; nett: string; toCollect: string; unpaid: number }; transactions: Sale[] }

const STATUSES: [string, string][] = [["all", "All"], ["open", "Not paid yet"], ["paid", "Paid"], ["refunded", "Refunded"], ["void", "Cancelled"]];
const SOURCES: [string, string][] = [["all", "Everything"], ["package", "Packages"], ["desk_sale", "Packages sold at the desk"], ["renewal", "Membership renewals"], ["gift_card", "Gift cards"], ["product", "Shop"], ["fee", "Fees"]];
const PERIODS: [number, string][] = [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [0, "All time"]];
const PAY_METHODS: [string, string][] = [["card", "Card"], ["cash", "Cash"], ["qr", "QR payment (PayNow, DuitNow, PromptPay)"], ["bank_transfer", "Bank transfer"], ["other", "Other"]];
export const TONE: Record<Sale["status"], string> = { open: "warn", paid: "ok", partly_refunded: "", refunded: "", void: "" };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export function Sales() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "design" ? "design" : "transactions";
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Sales</h1>
          <p className="muted">Every sale, with its invoice and receipt. Take payments, email receipts and give refunds here.</p>
        </div>
      </div>
      <div className="seg" role="group" aria-label="Sales" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={tab === "transactions"} onClick={() => setParams({})}>Transactions</button>
        <button type="button" aria-pressed={tab === "design"} onClick={() => setParams({ tab: "design" })}>Invoice design</button>
      </div>
      {tab === "design" ? <InvoiceDesign /> : <Transactions />}
    </>
  );
}

function Transactions() {
  const [status, setStatus] = useState("all");
  const [source, setSource] = useState("all");
  const [days, setDays] = useState(30);
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [tz, setTz] = useState<string | null>(null);
  const [data, setData] = useState<List | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [toast, say] = useToast();

  useEffect(() => { api<{ timezone: string }[]>("GET", "/locations").then((l) => setTz(l[0]?.timezone ?? "Asia/Singapore"), () => setTz("Asia/Singapore")); }, []);
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(() => {
    if (!tz) return;
    const p = new URLSearchParams({ status, source, limit: "200" });
    if (days) p.set("from", addDays(todayIn(tz), -days));
    if (query) p.set("q", query);
    api<List>("GET", `/sales/transactions?${p}`).then((d) => { setData(d); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [status, source, days, query, tz]);
  useEffect(() => { load(); }, [load]);

  const tiles = data ? [
    ["Taken in", data.summary.takenIn, "Paid sales in this period."],
    ["Refunded", data.summary.refunded, "Paid back or given as credit."],
    ["Nett", data.summary.nett, "Taken in, minus refunds."],
    ["Still to collect", data.summary.toCollect, `${plural(data.summary.unpaid, "invoice")} not paid yet.`],
  ] : [];
  return (
    <>
      {data && <div className="kpis" aria-label="Totals">{tiles.map(([l, v, h]) => <div key={l} className="kpi"><small>{l}</small><b>{v}</b><small>{h}</small></div>)}</div>}
      <div className="card">
        <div className="sfilters">
          <input type="search" aria-label="Search transactions" placeholder="Search by client or number" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="What was sold" value={source} onChange={(e) => setSource(e.target.value)}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        <div className="chips" role="group" aria-label="Status">
          {STATUSES.map(([v, l]) => <button key={v} type="button" aria-pressed={status === v} onClick={() => setStatus(v)}>{l}{v === "open" && data?.summary.unpaid && status === "all" ? ` · ${data.summary.unpaid}` : ""}</button>)}
        </div>
        {err && <Notice kind="error" title="Sales didn't load">{err}</Notice>}
        {!data && !err && <p className="loading">Loading…</p>}
        {data && (
          <div className="tblwrap">
            <table className="tbl cards">
              <thead><tr><th>Date</th><th>Invoice</th><th>Client</th><th>What</th><th className="num">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {data.transactions.map((t) => (
                  <tr key={t.id} className="click" tabIndex={0} aria-label={`Open ${t.number}, ${t.client.name}`} onClick={() => setOpen(t.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(t.id); } }}>
                    <td className="nowrap">{day(t.paidAt ?? t.issuedAt)}</td>
                    <td><b>{t.number}</b>{t.receiptNumber && <><br /><span className="muted">{t.receiptNumber}</span></>}</td>
                    <td className="full"><div className="cellp"><Avatar name={t.client.name} size="xs" />{t.client.name}</div></td>
                    <td className="full">{t.description}<br /><span className="muted">{t.sourceLabel}</span></td>
                    <td className="num"><b>{t.total}</b>{t.refunded && <><br /><span className="muted">−{t.refunded} refunded</span></>}</td>
                    <td><span className={`tag ${TONE[t.status]}`}>{t.statusLabel}</span>{t.paymentMethod && t.status !== "open" && <><br /><span className="muted">{t.paymentMethod}</span></>}</td>
                  </tr>
                ))}
                {!data.transactions.length && <tr><td colSpan={6} className="empty">{status !== "all" || source !== "all" || query ? "No sales match." : "No sales in this period."}</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {open && <SaleView id={open} onClose={() => setOpen(null)} onChanged={(m) => { say(m); load(); }} />}
      {toast}
    </>
  );
}

/** One sale: what it was, when it was paid, any refunds, and what can be done with it. */
export function SaleView({ id, onClose, onChanged }: { id: string; onClose(): void; onChanged(msg: string): void }) {
  const [s, setS] = useState<Sale | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [doc, setDoc] = useState<"invoice" | "receipt" | null>(null);
  const [paying, setPaying] = useState(false);
  const [refunding, setRefunding] = useState(false);
  const act = useConfirm();
  const load = useCallback(() => api<Sale>("GET", `/sales/invoices/${id}`).then(setS, (e: ApiError) => setErr(e.message)), [id]);
  useEffect(() => { void load(); }, [load]);
  const changed = (m: string) => { setPaying(false); setRefunding(false); void load(); onChanged(m); };

  if (doc && s) return <DocView sale={s} kind={doc} onClose={() => setDoc(null)} onEmailed={(m) => { setDoc(null); changed(m); }} />;
  if (paying && s) return <MarkPaid sale={s} onClose={() => setPaying(false)} onDone={changed} />;
  if (refunding && s) return <Refund sale={s} onClose={() => setRefunding(false)} onDone={changed} />;
  return (
    <Modal title={s ? `${s.number} · ${s.client.name}` : "Sale"} onClose={onClose} onSubmit={onClose} footer={s ? <div className="row ivacts">
      <button type="button" className="btn" onClick={() => setDoc("invoice")}>View invoice</button>
      {s.receiptNumber && <button type="button" className="btn" onClick={() => setDoc("receipt")}>View receipt</button>}
      {s.receiptNumber && s.client.email && <button type="button" className="btn" disabled={act.busy} onClick={() => void act.run(() => api<{ sentTo: string }>("POST", `/sales/invoices/${s.id}/email-receipt`), () => changed(`Receipt ${s.receiptNumber} emailed to ${s.client.email}.`))}>Email receipt</button>}
      {s.status === "open" && <button type="button" className="btn primary" onClick={() => setPaying(true)}>Mark as paid…</button>}
      {s.refundableCents > 0 && <button type="button" className="btn danger" onClick={() => setRefunding(true)}>Refund…</button>}
    </div> : <button type="button" className="btn" onClick={onClose}>Close</button>}>
      {err && <Notice kind="error">{err}</Notice>}
      {!s && !err && <span className="muted">Loading…</span>}
      {s && <>
        <div className="row" style={{ justifyContent: "space-between" }}><span className={`tag ${TONE[s.status]}`}>{s.statusLabel}</span><b className="bignum">{s.total}</b></div>
        <dl className="ivdl">
          <dt>What</dt><dd>{s.lines.map((l, i) => <span key={i} style={{ display: "block" }}>{l.description}{l.quantity > 1 ? ` × ${l.quantity}` : ""} <span className="muted">{l.amount}</span></span>)}</dd>
          <dt>Type</dt><dd>{s.sourceLabel}</dd>
          <dt>Issued</dt><dd>{day(s.issuedAt)}</dd>
          {s.discount && <><dt>Discount</dt><dd>−{s.discount}</dd></>}
          {s.credit && <><dt>Studio credit used</dt><dd>−{s.credit}</dd></>}
          {s.tax && <><dt>Includes</dt><dd>{s.tax.label}: {s.tax.amount}</dd></>}
          {s.paidAt && <><dt>Paid</dt><dd>{day(s.paidAt)}{s.paymentMethod ? ` · ${s.paymentMethod}` : ""} · receipt {s.receiptNumber}</dd></>}
          {s.receiptSentAt && <><dt>Receipt emailed</dt><dd>{day(s.receiptSentAt)}{s.client.email ? ` to ${s.client.email}` : ""}</dd></>}
        </dl>
        {!!s.refunds?.length && (
          <section aria-label="Refunds">
            <h3 className="sub">Refunds</h3>
            <ul className="plainlist">{s.refunds.map((r) => <li key={r.id}><b>{r.amount}</b> {r.method === "Studio credit" ? "as studio credit" : "back to how they paid"} · {day(r.at)}{r.undidSale ? " · sale undone" : ""}<br /><span className="muted">{r.reason}</span></li>)}</ul>
          </section>
        )}
        {s.status === "void" && <Notice kind="info">{s.source === "fee" ? "The fee was waived, so this invoice was cancelled." : "This order was cancelled before it was paid."}</Notice>}
        {act.node}
      </>}
    </Modal>
  );
}

/** The invoice or receipt exactly as the client gets it, to print or save as PDF. */
function DocView({ sale, kind, onClose, onEmailed }: { sale: Sale; kind: "invoice" | "receipt"; onClose(): void; onEmailed(m: string): void }) {
  const [html, setHtml] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const act = useConfirm();
  useEffect(() => { apiHtml(`/sales/invoices/${sale.id}/document?kind=${kind}`).then(setHtml, (e: ApiError) => setErr(e.message)); }, [sale.id, kind]);
  const label = kind === "receipt" ? `Receipt ${sale.receiptNumber}` : `Invoice ${sale.number}`;
  return (
    <Modal title={label} wide onClose={onClose} onSubmit={onClose} footer={<>
      {kind === "receipt" && sale.client.email && <button type="button" className="btn" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/sales/invoices/${sale.id}/email-receipt`), () => onEmailed(`Receipt ${sale.receiptNumber} emailed to ${sale.client.email}.`))}>Email to {sale.client.name.split(" ")[0]}</button>}
      <button type="button" className="btn" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}>Print or save as PDF</button>
      <button type="submit" className="btn primary">Close</button>
    </>}>
      {err && <Notice kind="error">{err}</Notice>}
      {!html && !err && <span className="muted">Loading…</span>}
      {html && <iframe ref={frame} className="docframe" title={label} srcDoc={html} />}
      {act.node}
    </Modal>
  );
}

function MarkPaid({ sale, onClose, onDone }: { sale: Sale; onClose(): void; onDone(m: string): void }) {
  const [method, setMethod] = useState("card");
  const confirm = useConfirm();
  const save = () => void confirm.run(
    (ack) => api<Sale>("POST", `/sales/invoices/${sale.id}/mark-paid`, { method, acknowledge: ack }),
    () => onDone(`${sale.number} is paid (${PAY_METHODS.find(([v]) => v === method)?.[1].toLowerCase()}).`),
  );
  return (
    <Modal title={`Mark ${sale.number} as paid`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Mark as paid</button>
    </>}>
      <span className="hint">{sale.client.name} · {sale.total} · {sale.description}. A receipt is issued; you can email it from the sale.</span>
      <label className="fld">How they paid<select aria-label="How they paid" value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {confirm.node}
    </Modal>
  );
}

/** Refund all or part of a sale: back to how they paid, or as studio credit; optionally undo the sale. */
function Refund({ sale, onClose, onDone }: { sale: Sale; onClose(): void; onDone(m: string): void }) {
  const left = sale.refundableCents;
  const [amount, setAmount] = useState((left / 100).toFixed(2));
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<"original_payment" | "credit">("original_payment");
  const undoLabel = ["package", "desk_sale", "renewal"].includes(sale.source) ? "Also end the package (any classes left on it can't be used)"
    : sale.source === "gift_card" ? "Also cancel the gift card (only if none of it has been spent)"
      : sale.source === "product" ? "Also put the items back in stock" : null;
  const [undo, setUndo] = useState(!!undoLabel && !sale.refunded);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const already = sale.refunded ? ` ${sale.refunded} has already been refunded.` : "";
  const cur = sale.total.split(" ")[0];
  const money = (cents: number) => `${cur} ${(cents / 100).toFixed(2)}`;
  const save = () => {
    const cents = Math.round(Number(amount) * 100);
    if (!(cents > 0)) { setProblem("Enter how much to refund."); return; }
    if (cents > left) { setProblem(`You can refund up to ${money(left)}.`); return; }
    if (!reason.trim()) { setProblem("Add a short reason. It's kept with the sale."); return; }
    setProblem(null);
    let sent: string | undefined;
    void confirm.run(
      async (ack) => { sent = (await api<{ message?: string }>("POST", `/sales/invoices/${sale.id}/refunds`, { amountCents: cents, reason: reason.trim(), method, undoSale: !!undoLabel && undo, acknowledge: ack })).message; },
      () => onDone(`Refunded ${money(cents)}${method === "credit" ? " as studio credit" : ""}. ${sale.client.name.split(" ")[0]} has been emailed.${sent ? ` ${sent}` : ""}`),
    );
  };
  return (
    <Modal title={`Refund ${sale.number}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Refund</button>
    </>}>
      <span className="hint">{sale.client.name} paid {sale.total}{sale.paymentMethod ? ` (${sale.paymentMethod.toLowerCase()})` : ""}.{already}</span>
      <label className="fld"><span>Amount to refund ({cur}) <span className="hint">up to {money(left)}</span></span><input aria-label="Amount to refund" type="number" inputMode="decimal" min={0.01} step="0.01" max={left / 100} style={{ maxWidth: 180 }} value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
      <label className="fld">Reason<input aria-label="Reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Moving overseas, studio cancelled the class" /></label>
      <fieldset className="plainset"><legend>How they get it back</legend>
        <div className="optgrid">
          <label className={`opt${method === "original_payment" ? " on" : ""}`}><input type="radio" name="how" checked={method === "original_payment"} onChange={() => setMethod("original_payment")} /><span><b>The way they paid</b><span className="hint">{sale.paymentMethod === "Paid online" ? "Sent back through Stripe now." : "Pay it back by cash, card terminal or transfer; this records it and emails them."}</span></span></label>
          <label className={`opt${method === "credit" ? " on" : ""}`}><input type="radio" name="how" checked={method === "credit"} onChange={() => setMethod("credit")} /><span><b>As studio credit</b><span className="hint">Added to their account now and used automatically at checkout (valid a year).</span></span></label>
        </div>
      </fieldset>
      {undoLabel && <label className="check"><input type="checkbox" checked={undo} onChange={(e) => setUndo(e.target.checked)} /> {undoLabel}</label>}
      <span className="hint">They're emailed a refund note. Refunds can't be undone.</span>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
