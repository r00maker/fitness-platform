import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Pickups (owners, admins and Front of House), as in the preview: shop orders and loyalty rewards
 * to hand over at the desk. An order that isn't paid yet takes payment first (cash, card, QR…).
 * A reward can be cancelled, which gives the client their points back.
 */
interface Order { id: string; client: string; status: string; statusLabel: string; toPay: string | null; total: string; items: { name: string; option: string | null; quantity: number }[]; at: string }
interface Reward { id: string; clientName: string; rewardName: string; costText: string; status: "waiting" | "given" | "cancelled"; createdAt: string }
const PAY_METHODS: [string, string][] = [["cash", "Cash"], ["card", "Card"], ["qr", "QR payment (PayNow, DuitNow, PromptPay)"], ["bank_transfer", "Bank transfer"], ["other", "Other"]];
const when = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
const itemsText = (o: Order) => o.items.map((i) => `${i.quantity > 1 ? `${i.quantity} × ` : ""}${i.name}${i.option ? ` (${i.option})` : ""}`).join(", ");

export function Pickups() {
  const [view, setView] = useState<"waiting" | "done">("waiting");
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [paying, setPaying] = useState<Order | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    Promise.all([
      api<{ orders: Order[] }>("GET", `/shop/orders?show=${view === "waiting" ? "to_hand_over" : "collected"}`),
      api<Reward[]>("GET", `/loyalty/redemptions?status=${view === "waiting" ? "waiting" : "given"}`).catch(() => [] as Reward[]),
    ]).then(([o, r]) => { setOrders(o.orders); setRewards(r); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [view]);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setPaying(null); say(m); load(); };
  const handOver = (o: Order) => (o.toPay ? setPaying(o) : void act.run(() => api("POST", `/shop/orders/${o.id}/collected`, {}), () => done(`${o.client}'s order is handed over.`)));
  if (err) return <Notice kind="error" title="Pickups didn't load">{err}</Notice>;
  if (!orders) return <p className="loading">Loading…</p>;
  const total = orders.length + rewards.length;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Pickups</h1>
          <p className="muted">{view === "waiting" ? (total ? `${plural(total, "thing")} to hand over at the desk.` : "Nothing waiting to be collected.") : "Recently handed over."} Shop orders and rewards clients collect in person.</p>
        </div>
      </div>
      <div className="seg" role="group" aria-label="Show" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={view === "waiting"} onClick={() => setView("waiting")}>To hand over</button>
        <button type="button" aria-pressed={view === "done"} onClick={() => setView("done")}>Handed over</button>
      </div>
      {act.node}
      <section className="card" aria-label="Shop orders">
        <h2>Shop orders</h2>
        {orders.map((o) => (
          <div key={o.id} className="reqrow" aria-label={`Order for ${o.client}`}>
            <span className="who"><Avatar name={o.client} size="xs" /><span><b>{o.client}</b> · {itemsText(o)}<br /><span className="muted">{o.total} · ordered {when(o.at)}</span></span></span>
            <span className="row">
              <span className={`tag ${o.toPay ? "warn" : o.status === "collected" ? "" : "ok"}`}>{o.toPay ? `${o.toPay} to pay` : o.statusLabel}</span>
              {view === "waiting" && <button type="button" className="btn primary sm" disabled={act.busy} onClick={() => handOver(o)}>{o.toPay ? "Take payment…" : "Hand over"}</button>}
            </span>
          </div>
        ))}
        {!orders.length && <p className="muted">{view === "waiting" ? "No shop orders to hand over." : "None yet."}</p>}
      </section>
      <section className="card" aria-label="Rewards">
        <h2>Rewards</h2>
        {rewards.map((r) => (
          <div key={r.id} className="reqrow" aria-label={`Reward for ${r.clientName}`}>
            <span className="who"><Avatar name={r.clientName} size="xs" /><span><b>{r.clientName}</b> · {r.rewardName}<br /><span className="muted">{r.costText} · chosen {when(r.createdAt)}</span></span></span>
            {view === "waiting" && <span className="row">
              <button type="button" className="btn primary sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/loyalty/redemptions/${r.id}/given`, {}), () => done(`${r.rewardName} handed to ${r.clientName}.`))}>Hand over</button>
              <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/loyalty/redemptions/${r.id}/cancel`, {}), () => done(`Cancelled. ${r.clientName} has their points back.`))}>Cancel</button>
            </span>}
          </div>
        ))}
        {!rewards.length && <p className="muted">{view === "waiting" ? "No rewards to hand over." : "None yet."}</p>}
      </section>
      {paying && <TakePayment o={paying} onClose={() => setPaying(null)} onDone={done} />}
      {toast}
    </>
  );
}

/** Not paid yet: choose how they're paying, then it's handed over. */
function TakePayment({ o, onClose, onDone }: { o: Order; onClose(): void; onDone(m: string): void }) {
  const [method, setMethod] = useState("cash");
  const confirm = useConfirm();
  return (
    <Modal title={`${o.client} pays ${o.toPay}`} onClose={onClose} onSubmit={() => void confirm.run(() => api("POST", `/shop/orders/${o.id}/collected`, { method }), () => onDone(`Paid and handed over to ${o.client}. A receipt is on the sale.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Paid, hand over</button>
    </>}>
      <span className="hint">{itemsText(o)}.</span>
      <label className="fld">How they're paying<select aria-label="How they're paying" value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {confirm.node}
    </Modal>
  );
}
