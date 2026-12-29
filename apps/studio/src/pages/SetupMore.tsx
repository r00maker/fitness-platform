import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { useSession } from "../lib/session";
import { Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * The rest of Setup (owners and admins), as in the preview: Studio details, Payments, Booking page,
 * Closures and holidays, and Features. Each is a tab under Setup.
 */

const UEN = /^(\d{8}[A-Z]|\d{9}[A-Z]|[TSR]\d{2}[A-Z]{2}\d{4}[A-Z])$/;
/** Tell the menu to look again at which features are on. */
export const FEATURES_CHANGED = "skedoo:features-changed";
const dayText = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const addDaysIso = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

// --- Studio details ---------------------------------------------------------------------
interface Biz { legalName: string | null; uen: string | null; gstNumber: string | null; address: string | null; phone: string | null; website: string | null; instagram: string | null; currency: string }
const BIZ: [keyof Biz, string, string][] = [
  ["legalName", "Registered business name", "e.g. Harbour Pilates Pte. Ltd."],
  ["uen", "UEN", "e.g. 201912345K"],
  ["gstNumber", "GST registration number", "Leave empty if not GST-registered"],
  ["address", "Registered address", ""],
  ["phone", "Studio phone", ""],
  ["website", "Website", ""],
  ["instagram", "Instagram", "@yourstudio"],
];

/** Business details shown on invoices and receipts. */
export function StudioDetails() {
  const [d, setD] = useState<Biz | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  useEffect(() => { api<Biz>("GET", "/settings").then(setD, (e: ApiError) => setErr(e.message)); }, []);
  const save = async () => {
    if (!d) return;
    const uen = (d.uen ?? "").trim().toUpperCase();
    if (uen && d.currency === "SGD" && !UEN.test(uen)) { setFields({ uen: "That UEN isn't in the right format (like 201912345K or 53412345D)." }); return; }
    setBusy(true); setFields({});
    const body = Object.fromEntries(BIZ.map(([k]) => [k, (d[k] ?? "").toString().trim() || null]));
    body.uen = uen || null;
    body.gstNumber = body.gstNumber ? String(body.gstNumber).toUpperCase() : null;
    try { setD({ ...d, ...(await api<Biz>("PATCH", "/settings", body)) }); say("Studio details saved."); }
    catch (e) { const ae = e as ApiError; setFields((ae.details.fields as Record<string, string>) ?? {}); say(ae.message); }
    finally { setBusy(false); }
  };
  return (
    <>
      <div className="pagehead"><div><h1>Studio details</h1><p className="muted">Your business details, shown on invoices and receipts.</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {d && (
        <form className="card bizgrid" style={{ maxWidth: 720 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
          {BIZ.map(([k, label, ph]) => (
            <label key={k} className="fld">{label}
              <input value={(d[k] as string | null) ?? ""} placeholder={ph} maxLength={k === "address" ? 300 : k === "legalName" ? 160 : 200} aria-invalid={!!fields[k]}
                onChange={(e) => setD({ ...d, [k]: e.target.value })} />
              {fields[k] && <span className="warntext" role="alert">{fields[k]}</span>}
            </label>
          ))}
          <div className="row" style={{ gridColumn: "1 / -1" }}><button type="submit" className="btn primary" disabled={busy}>Save details</button></div>
        </form>
      )}
      {toast}
    </>
  );
}

// --- Payments ---------------------------------------------------------------------------
interface Pay {
  status: "unavailable" | "not_connected" | "needs_details" | "pending" | "restricted" | "off" | "ready"; statusText: string;
  account: { chargesEnabled: boolean; payoutsEnabled: boolean; detailsSubmitted: boolean; stillNeeded: number } | null;
  settings: { onlinePayments: boolean; payAtDesk: boolean; passOnFees: boolean; cardFeeBps: number; cardFeeFixedCents: number; grabpayFeeBps: number };
  fees: { card: string; grabpay: string; example: { price: string; card: string; grabpay: string; paynow: string }; note: string };
  methodsNote: string; dashboardUrl: string;
  recent: { id: string; client: string; amount: string; fee: string | null; paidWith: string; at: string }[];
}
const STEPS = ["Connect Stripe", "Stripe checks your details", "Take payments"];
const PAID_WITH: Record<string, string> = { card: "Card", paynow: "PayNow", grabpay: "GrabPay" };

/** Take cards, PayNow and GrabPay online through the studio's own Stripe account. */
export function Payments() {
  const { studio } = useSession();
  const [p, setP] = useState<Pay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fee, setFee] = useState<{ card: string; fixed: string; grab: string } | null>(null);
  const [toast, say] = useToast();
  const confirm = useConfirm();
  const [params] = useSearchParams();
  const owner = studio?.role === "owner";
  const fromStripe = params.get("stripe");
  const show = (x: Pay) => { setP(x); setFee({ card: String(x.settings.cardFeeBps / 100), fixed: (x.settings.cardFeeFixedCents / 100).toFixed(2), grab: String(x.settings.grabpayFeeBps / 100) }); };
  // Back from Stripe: ask it how things stand now.
  useEffect(() => { api<Pay>(fromStripe ? "POST" : "GET", fromStripe ? "/payments/refresh" : "/payments", fromStripe ? {} : undefined).then(show, (e: ApiError) => setErr(e.message)); }, [fromStripe]);
  const connect = async () => {
    setBusy(true);
    try { const r = await api<{ url: string }>("POST", "/payments/connect", {}); window.location.assign(r.url); }
    catch (e) { say((e as ApiError).message); setBusy(false); }
  };
  const check = async () => { setBusy(true); try { show(await api<Pay>("POST", "/payments/refresh", {})); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  const put = (next: Partial<Pay["settings"]>, msg: string) => {
    if (!p) return;
    const s = { ...p.settings, ...next };
    let out: Pay | null = null;
    void confirm.run(async (ack) => { out = await api<Pay>("PUT", "/payments/settings", { onlinePayments: s.onlinePayments, payAtDesk: s.payAtDesk, passOnFees: s.passOnFees, cardFeeBps: s.cardFeeBps, cardFeeFixedCents: s.cardFeeFixedCents, grabpayFeeBps: s.grabpayFeeBps, acknowledge: ack }); },
      () => { if (out) show(out); say(msg); });
  };
  const saveFees = () => {
    if (!fee) return;
    const n = (v: string) => Math.round(Number(v) * 100);
    if ([fee.card, fee.fixed, fee.grab].some((v) => v === "" || Number.isNaN(Number(v)) || Number(v) < 0)) { say("Fees need to be numbers, 0 or more."); return; }
    put({ cardFeeBps: n(fee.card), cardFeeFixedCents: n(fee.fixed), grabpayFeeBps: n(fee.grab) }, "Fees saved.");
  };
  const at = !p ? 0 : p.status === "ready" || p.status === "off" ? 2 : p.status === "not_connected" || p.status === "unavailable" ? 0 : 1;
  const onlineReady = !!p && (p.status === "ready" || p.status === "off");
  const sw = (on: boolean, label: string, disabled: boolean, set: (v: boolean) => void) => (
    <label className="switch"><input type="checkbox" aria-label={label} checked={on} disabled={disabled || confirm.busy} onChange={(e) => set(e.target.checked)} /><span>{on ? "On" : "Off"}</span></label>
  );
  return (
    <>
      <div className="pagehead"><div><h1>Payments</h1><p className="muted">Take cards, PayNow and GrabPay online. Money goes straight to your own Stripe account; the studio is the seller, and Stripe's fees are paid from each payment.</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {fromStripe === "back" && p && <Notice kind="info" title="Back from Stripe">{p.statusText}</Notice>}
      {p && (
        <div className="stack" style={{ gap: 16, maxWidth: 820 }}>
          <section className="card stack" aria-label="Stripe" style={{ gap: 12 }}>
            {p.status !== "unavailable" && (
              <ol className="paysteps">{STEPS.map((l, i) => <li key={l} className={i < at ? "done" : i === at ? "now" : ""}><span>{i < at ? "✓" : i + 1}</span>{l}</li>)}</ol>
            )}
            <p style={{ margin: 0 }}>{p.statusText}</p>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              {(p.status === "not_connected" || p.status === "needs_details" || p.status === "restricted") && (
                owner ? <button type="button" className="btn primary" disabled={busy} onClick={() => void connect()}>{p.status === "not_connected" ? "Connect Stripe" : "Continue on Stripe"}</button>
                  : <span className="hint">Only the studio's owner can connect Stripe, as the account is in the business's name.</span>
              )}
              {p.status === "pending" && <button type="button" className="btn" disabled={busy} onClick={() => void check()}>Check again</button>}
              {onlineReady && <a className="btn" href={p.dashboardUrl} target="_blank" rel="noopener noreferrer">Open your Stripe dashboard</a>}
            </div>
          </section>
          <section className="card stack" aria-label="How clients pay" style={{ gap: 4 }}>
            <h2>How clients pay</h2>
            {confirm.node}
            <div className="payrow"><div><b>Online payments</b><span>{onlineReady ? "Clients can pay online when they buy packages, gift cards and shop items, and memberships renew on the card they used." : "Switches on once Stripe has checked your details."}</span></div>
              {sw(p.settings.onlinePayments && onlineReady, "Online payments", !onlineReady, (v) => put({ onlinePayments: v }, v ? "Clients can pay online." : "Online payments are off. Clients pay at the studio."))}</div>
            <div className="payrow"><div><b>Paying at the studio</b><span>Clients can still choose to pay at the front desk. Staff mark it paid, as now.</span></div>
              {sw(p.settings.payAtDesk, "Paying at the studio", false, (v) => put({ payAtDesk: v }, v ? "Clients can pay at the studio." : "Clients pay online only."))}</div>
            <div className="payrow"><div><b>Pass the fee on to clients</b><span>Add Stripe's fee for cards and GrabPay, shown as its own line before they pay. Never for PayNow: the banks' PayNow rules don't allow it.</span></div>
              {sw(p.settings.passOnFees, "Pass the fee on to clients", false, (v) => put({ passOnFees: v }, v ? "The fee is shown to clients before they pay." : "Clients no longer pay the fee."))}</div>
            {p.settings.passOnFees && fee && (
              <div className="payfees">
                <label className="fld">Card fee<span className="row" style={{ gap: 6 }}><input type="number" min={0} max={10} step={0.01} value={fee.card} aria-label="Card fee percent" onChange={(e) => setFee({ ...fee, card: e.target.value })} style={{ width: 90 }} /> % + {p.fees.example.price.replace(/[\d.,\s]+$/, "")}<input type="number" min={0} max={5} step={0.01} value={fee.fixed} aria-label="Card fee fixed" onChange={(e) => setFee({ ...fee, fixed: e.target.value })} style={{ width: 90 }} /></span></label>
                <label className="fld">GrabPay fee<span className="row" style={{ gap: 6 }}><input type="number" min={0} max={10} step={0.01} value={fee.grab} aria-label="GrabPay fee percent" onChange={(e) => setFee({ ...fee, grab: e.target.value })} style={{ width: 90 }} /> %</span></label>
                <div className="payex"><b>On a {p.fees.example.price} package</b><span>Card: +{p.fees.example.card}</span><span>GrabPay: +{p.fees.example.grabpay}</span><span>PayNow: no fee</span></div>
                <span className="row"><button type="button" className="btn sm" disabled={confirm.busy} onClick={saveFees}>Save fees</button></span>
                <span className="hint">{p.fees.note}</span>
              </div>
            )}
            <span className="hint" style={{ marginTop: 8 }}>{p.methodsNote}</span>
          </section>
          <section className="card stack" aria-label="Recent online payments" style={{ gap: 8 }}>
            <h2>Recent online payments</h2>
            {p.recent.length ? (
              <div className="tablewrap"><table className="tbl">
                <thead><tr><th>Client</th><th>Paid with</th><th className="num">Amount</th><th>When</th></tr></thead>
                <tbody>{p.recent.map((r) => <tr key={r.id}><td>{r.client}</td><td>{PAID_WITH[r.paidWith] ?? r.paidWith}</td><td className="num">{r.amount}{r.fee && <><br /><span className="muted" style={{ fontSize: 12 }}>incl. {r.fee} fee</span></>}</td><td>{new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</td></tr>)}</tbody>
              </table></div>
            ) : <span className="muted">No online payments yet. They'll show here, and in your Stripe dashboard.</span>}
            <span className="hint">Refunds are made from the sale (Money, Sales): ones back to how they paid go through Stripe. Disputes are answered in your Stripe dashboard.</span>
          </section>
        </div>
      )}
      {toast}
    </>
  );
}

// --- Booking page -----------------------------------------------------------------------
interface Booking {
  slug: string; saved: boolean; enabled: boolean; intro: string | null; accent: string | null; accentInUse: string; url: string; live: boolean;
  widget: { code: string; options: { attribute: string; what: string }[]; locations: { id: string; name: string }[]; link: string; note: string };
}

/** The public booking page and the timetable widget for the studio's own website. */
export function BookingPage() {
  const [b, setB] = useState<Booking | null>(null);
  const [d, setD] = useState<{ slug: string; enabled: boolean; intro: string; accent: string | null } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [slugErr, setSlugErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loc, setLoc] = useState("");
  const [theme, setTheme] = useState("light");
  const [toast, say] = useToast();
  const show = (x: Booking) => { setB(x); setD({ slug: x.slug, enabled: x.enabled, intro: x.intro ?? "", accent: x.accent }); };
  useEffect(() => { api<Booking>("GET", "/booking-page").then(show, (e: ApiError) => setErr(e.message)); }, []);
  const save = async () => {
    if (!d) return;
    setBusy(true); setSlugErr(null);
    try { const x = await api<Booking>("PUT", "/booking-page", { slug: d.slug.trim().toLowerCase(), enabled: d.enabled, intro: d.intro.trim() || null, accent: d.accent }); show(x); say(x.enabled ? `Saved. Your booking page is ${x.url.replace(/^https?:\/\//, "")}` : "Saved. Your booking page is off."); }
    catch (e) { const ae = e as ApiError; setSlugErr((ae.details.fields as Record<string, string> | undefined)?.slug ?? ae.message); }
    finally { setBusy(false); }
  };
  const copy = (text: string, msg: string) => { void navigator.clipboard?.writeText(text).then(() => say(msg), () => say("Couldn't copy. Select it and copy it yourself.")); };
  const code = b ? b.widget.code.replace("<div data-studio-schedule", `<div data-studio-schedule`).replace(/(<div data-studio-schedule="[^"]+")/, `$1${loc ? ` data-location="${loc}"` : ""}${theme !== "light" ? ` data-theme="${theme}"` : ""}`) : "";
  const state = !b ? null : b.live ? ["Live", "ok"] : !b.enabled ? ["Off", ""] : !b.saved ? ["Not saved", "warn"] : ["Opens with the studio", "warn"];
  return (
    <>
      <div className="pagehead">
        <div><h1>Booking page</h1><p className="muted">Your public booking page, and the timetable for your own website. Visitors see classes and packages without signing in; they sign in to book.</p></div>
        {b?.live && <a className="btn primary" href={b.url} target="_blank" rel="noopener noreferrer">Open booking page</a>}
      </div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {b && d && (
        <div className="stack" style={{ gap: 16, maxWidth: 900 }}>
          <form className="card stack" aria-label="Your link" style={{ gap: 12 }} onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div className="row" style={{ justifyContent: "space-between" }}><h2>Your link</h2>{state && <span className={`tag ${state[1]}`}>{state[0]}</span>}</div>
            <label className="fld">Link
              <span className="bplink"><span className="muted">{b.url.replace(/^https?:\/\//, "").replace(/\/s\/.*$/, "")}/s/</span><input aria-label="Link" value={d.slug} autoComplete="off" spellCheck={false} aria-invalid={!!slugErr} onChange={(e) => setD({ ...d, slug: e.target.value })} /></span>
              {slugErr && <span className="warntext" role="alert">{slugErr}</span>}
            </label>
            <div className="payrow"><div><b>Booking page on</b><span>Off hides the page and the widget (people with the link see "not found").</span></div>
              <label className="switch"><input type="checkbox" aria-label="Booking page on" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} /><span>{d.enabled ? "On" : "Off"}</span></label></div>
            <label className="fld"><span>A line at the top <span className="hint" style={{ fontWeight: 400 }}>{d.intro.length}/300</span></span><textarea rows={3} maxLength={300} value={d.intro} onChange={(e) => setD({ ...d, intro: e.target.value })} /></label>
            <label className="fld">Button colour<span className="row" style={{ gap: 8 }}><input type="color" aria-label="Button colour" value={d.accent ?? b.accentInUse} onChange={(e) => setD({ ...d, accent: e.target.value })} style={{ width: 48, padding: 2 }} /><span className="muted" style={{ fontWeight: 400 }}>{d.accent ?? "Your invoice colour"}</span>{d.accent && <button type="button" className="linkbtn" onClick={() => setD({ ...d, accent: null })}>Use the invoice colour</button>}</span></label>
            <span className="row" style={{ gap: 8 }}><button type="submit" className="btn primary" disabled={busy}>Save</button><button type="button" className="btn" onClick={() => copy(b.url, "Link copied.")}>Copy link</button></span>
          </form>
          <section className="card stack" aria-label="On your website" style={{ gap: 12 }}>
            <h2>On your website</h2>
            <span className="hint">{b.widget.note}</span>
            <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
              <label className="fld" style={{ minWidth: 180 }}>Location<select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">All locations</option>{b.widget.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              <label className="fld" style={{ minWidth: 180 }}>Look<select value={theme} onChange={(e) => setTheme(e.target.value)}><option value="light">Light</option><option value="dark">Dark</option><option value="auto">Follow the visitor's device</option></select></label>
            </div>
            <div className="bpcode"><pre aria-label="Code for your website">{code}</pre><button type="button" className="btn" onClick={() => copy(code, "Code copied. Paste it into your website's embed block.")}>Copy code</button></div>
            <span className="hint">No website? Put the link in your Instagram bio and Google Business profile instead.</span>
          </section>
        </div>
      )}
      {toast}
    </>
  );
}

// --- Closures and holidays --------------------------------------------------------------
interface Closure { id: string; name: string; locationId: string | null; locationName: string; startDate: string; endDate: string; dates: string; message: string | null }
interface Preview { dates: string; days: number; classes: number; peopleBooked: number; waitlisted: number; sample: { id: string; className?: string; displayDate?: string; localTime?: string; locationName?: string; booked: number }[]; alreadyClosed: { id: string; name: string; dates: string }[]; text: string }

/** Days the studio (or one location) is closed: recurring classes skip them; the classes on them are cancelled in one go. */
export function Closures() {
  const [list, setList] = useState<Closure[] | null>(null);
  const [past, setPast] = useState<Closure[]>([]);
  const [locs, setLocs] = useState<{ id: string; name: string }[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Closure | "new" | null>(null);
  const [removing, setRemoving] = useState<Closure | null>(null);
  const [toast, say] = useToast();
  const remove = useConfirm();
  const load = useCallback(() => {
    Promise.all([api<{ closures: Closure[] }>("GET", "/closures"), api<{ closures: Closure[] }>("GET", "/closures?include=all")]).then(([u, a]) => {
      setList(u.closures);
      const up = new Set(u.closures.map((c) => c.id));
      setPast(a.closures.filter((c) => !up.has(c.id)).reverse());
      setErr(null);
    }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); api<{ id: string; name: string }[]>("GET", "/locations").then(setLocs, () => {}); }, [load]);
  const today = todayIso();
  const del = (c: Closure) => {
    let text = "";
    void remove.run(async () => { const r = await api<{ text: string }>("DELETE", `/closures/${c.id}`, { restoreClasses: true }); text = r.text; }, () => { setRemoving(null); say(`“${c.name}” removed. ${text}`); load(); });
  };
  const days = (c: Closure) => Math.round((Date.parse(`${c.endDate}T00:00:00`) - Date.parse(`${c.startDate}T00:00:00`)) / 864e5) + 1;
  return (
    <>
      <div className="pagehead">
        <div><h1>Closures and holidays</h1><p className="muted">Days you're closed, like public holidays or repairs. Recurring classes skip them, and clients see them on the schedule.</p></div>
        <button type="button" className="btn primary" onClick={() => setEditing("new")}>+ Add closure</button>
      </div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {list && (list.length ? (
        <div className="stack" style={{ gap: 10 }}>
          {list.map((c) => {
            const now = c.startDate <= today;
            return (
              <article key={c.id} className="card clcard" aria-label={c.name}>
                <div className="stack" style={{ gap: 4, minWidth: 0 }}>
                  <span className="row" style={{ gap: 8 }}><b>{c.name}</b><span className={`tag ${now ? "bad" : "warn"}`}>{now ? "Closed now" : "Coming up"}</span></span>
                  <span style={{ fontSize: 13.5 }}>{c.dates}{days(c) > 1 ? ` (${plural(days(c), "day")})` : ""} · {c.locationName}</span>
                  {c.message && <span className="muted" style={{ fontSize: 13 }}>Clients see: “{c.message}”</span>}
                  <span className="muted" style={{ fontSize: 12.5 }}>Recurring classes skip these days.</span>
                </div>
                <span className="row" style={{ gap: 8, flexWrap: "nowrap" }}>
                  <button type="button" className="btn" onClick={() => setEditing(c)}>Edit</button>
                  <button type="button" className="btn ghost danger" onClick={() => setRemoving(c)}>Remove</button>
                </span>
              </article>
            );
          })}
        </div>
      ) : <div className="card"><span className="muted">No closures coming up. Add one when you know you'll be closed, and the classes on those days are cancelled in one go.</span></div>)}
      <span className="hint">Open on a public holiday? There's nothing to do: classes run as normal unless you add a closure.</span>
      {past.length > 0 && (
        <details className="card"><summary>Past closures ({past.length})</summary>
          <div className="stack" style={{ marginTop: 8, gap: 4 }}>{past.map((c) => <span key={c.id} style={{ fontSize: 13 }}>{c.name} · {c.dates} · {c.locationName}</span>)}</div>
        </details>
      )}
      {removing && (
        <Modal title={`Remove “${removing.name}”?`} onClose={() => setRemoving(null)} onSubmit={(e) => { e.preventDefault(); del(removing); }} footer={<>
          <button type="button" className="btn ghost" onClick={() => setRemoving(null)}>Keep it</button>
          <button type="submit" className="btn danger" disabled={remove.busy}>Remove closure</button>
        </>}>
          <p style={{ margin: 0 }}>Recurring classes it left out come back on the schedule. Classes it already cancelled stay cancelled, because people were told and given their class back. Add them again from the schedule if you need to.</p>
          {remove.node}
        </Modal>
      )}
      {editing && <ClosureForm closure={editing === "new" ? null : editing} locs={locs} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); load(); }} />}
      {toast}
    </>
  );
}

function ClosureForm({ closure, locs, onClose, onDone }: { closure: Closure | null; locs: { id: string; name: string }[]; onClose(): void; onDone(msg: string): void }) {
  const start0 = addDaysIso(todayIso(), 7);
  const [name, setName] = useState(closure?.name ?? "");
  const [msg, setMsg] = useState(closure?.message ?? "");
  const [loc, setLoc] = useState("");
  const [start, setStart] = useState(start0);
  const [end, setEnd] = useState(start0);
  const [cancel, setCancel] = useState(true);
  const [refund, setRefund] = useState<"credit" | "none">("credit");
  const [notify, setNotify] = useState(true);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  // What it would do, as the days and location change.
  useEffect(() => {
    if (closure || !start || !end || end < start) { setPrev(null); return; }
    const t = setTimeout(() => { api<Preview>("POST", "/closures/preview", { locationId: loc || null, startDate: start, endDate: end }).then(setPrev, () => setPrev(null)); }, 250);
    return () => clearTimeout(t);
  }, [closure, loc, start, end]);
  const submit = () => {
    if (!name.trim()) { setProblem("Give the closure a name, like “Hari Raya”."); return; }
    setProblem(null);
    if (closure) {
      void confirm.run(() => api("PATCH", `/closures/${closure.id}`, { name: name.trim(), message: msg.trim() || null }), () => onDone("Closure saved."));
      return;
    }
    if (!start || !end) { setProblem("Choose the first and last days you're closed."); return; }
    if (end < start) { setProblem("The last day can't be before the first day."); return; }
    let out: { info?: { message: string }[] } = {};
    void confirm.run(async (ack) => {
      out = await api("POST", "/closures", { locationId: loc || null, startDate: start, endDate: end, name: name.trim(), message: msg.trim() || null, cancelClasses: cancel, refund, notifyClients: notify, acknowledge: ack });
    }, () => {
      const n = prev?.classes ?? 0;
      onDone(cancel && n ? `Closure added. ${plural(n, "class", "classes")} cancelled.${notify ? " Everyone booked was told, one message each." : ""}` : `Closure added for ${dayText(start)}${end !== start ? ` to ${dayText(end)}` : ""}.${out.info?.[0] ? ` ${out.info[0].message}` : ""}`);
    });
  };
  return (
    <Modal title={closure ? "Edit closure" : "Add a closure"} onClose={onClose} onSubmit={(e) => { e.preventDefault(); submit(); }} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>{closure ? "Save" : "Add closure"}</button>
    </>}>
      <label className="fld">Name<input maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Hari Raya Puasa" /></label>
      {closure ? (
        <div className="fld">When<span style={{ fontWeight: 400, fontSize: 13.5 }}>{closure.dates} · {closure.locationName}</span><span className="hint" style={{ fontWeight: 400 }}>To change the days or location, remove this closure and add it again.</span></div>
      ) : <>
        <label className="fld">Location<select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">All locations</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <div className="two">
          <label className="fld">First day closed<input type="date" value={start} min={todayIso()} onChange={(e) => { const one = start === end; setStart(e.target.value); if (one || end < e.target.value) setEnd(e.target.value); }} /></label>
          <label className="fld">Last day closed<input type="date" value={end} min={start || todayIso()} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
      </>}
      <label className="fld"><span>Message to clients <span className="hint" style={{ fontWeight: 400 }}>(optional) Shown on the schedule and in the email</span></span><textarea rows={2} maxLength={500} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Back on Monday!" style={{ minHeight: 60 }} /></label>
      {!closure && <>
        <label className="check"><input type="checkbox" checked={cancel} onChange={(e) => setCancel(e.target.checked)} /> Cancel the classes already on these days</label>
        {cancel && (
          <div className="two" style={{ marginLeft: 26 }}>
            <label className="fld">Refund<select value={refund} onChange={(e) => setRefund(e.target.value as "credit" | "none")}><option value="credit">Return class credit</option><option value="none">No refund</option></select></label>
            <label className="check" style={{ alignSelf: "end" }}><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell clients</label>
          </div>
        )}
        {prev && (
          <Notice kind={prev.classes && cancel ? "warn" : "info"} title="What will happen">
            {prev.text} {prev.classes ? (cancel ? `They'll be cancelled. ${notify ? "Everyone booked or on the waitlist gets one message listing their classes." : "Clients will NOT be told."}` : "They stay on the schedule.") : ""} Recurring classes skip these days from now on.
            {prev.alreadyClosed.length > 0 && ` Already closed on some of these days: ${prev.alreadyClosed.map((c) => `${c.name} (${c.dates})`).join(", ")}.`}
            {prev.sample.length > 0 && <ul className="cllist">{prev.sample.slice(0, 6).map((s) => <li key={s.id}>{s.className}, {s.displayDate} {s.localTime} · {s.booked} booked</li>)}{prev.classes > 6 && <li>and {prev.classes - 6} more</li>}</ul>}
          </Notice>
        )}
      </>}
      {problem && <p className="warntext" role="alert">{problem}</p>}
      {confirm.node}
    </Modal>
  );
}

// --- Features ---------------------------------------------------------------------------
interface Feature { key: string; group: "Grow" | "Run"; label: string; help: string; on: boolean; inPlan: boolean; includedIn: string | null }

/** Switch on what the studio uses. Off hides it from the menus and stops it running; nothing is deleted. */
export function Features() {
  const [list, setList] = useState<Feature[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [toast, say] = useToast();
  const confirm = useConfirm();
  useEffect(() => { api<{ features: Feature[] }>("GET", "/features").then((r) => setList(r.features), (e: ApiError) => setErr(e.message)); }, []);
  const flip = (f: Feature, on: boolean) => {
    let out: { features: Feature[]; next?: string | null } | null = null;
    void confirm.run(async (ack) => { out = await api("PUT", `/features/${f.key}`, { on, acknowledge: ack }); }, () => {
      const o = out as { features: Feature[]; next?: string | null } | null;
      if (o) setList(o.features);
      say(on ? `${f.label} is on.${o?.next ? ` ${o.next}` : ""}` : `${f.label} is off. Nothing is deleted; switch it back on any time.`);
      window.dispatchEvent(new Event(FEATURES_CHANGED));
    });
  };
  const card = (g: Feature["group"], title: string) => (
    <section className="card" aria-label={title}>
      <h2>{title}</h2>
      <div className="featlist">
        {list!.filter((f) => f.group === g).map((f) => (
          <div key={f.key} className="featrow">
            <div><b>{f.label}</b>{!f.inPlan && f.includedIn && <span className="tag" style={{ marginLeft: 6 }}>In {f.includedIn}</span>}<p>{f.help}</p></div>
            <label className="switch"><input type="checkbox" aria-label={f.label} checked={f.on} disabled={confirm.busy || (!f.inPlan && !f.on)} onChange={(e) => flip(f, e.target.checked)} /><span>{f.on ? "On" : "Off"}</span></label>
          </div>
        ))}
      </div>
    </section>
  );
  return (
    <>
      <div className="pagehead"><div><h1>Features</h1><p className="muted">Switch on what your studio uses. Switching something off hides it from the menus and stops it running. Nothing is deleted, so you can switch it back on any time.</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {confirm.node}
      {list && <>
        <p className="featsum"><b>{list.filter((f) => f.on).length} of {list.length}</b> switched on. Features your plan doesn't include say which plan has them; talk to us to change your plan.</p>
        <div className="stack" style={{ gap: 16, maxWidth: 820 }}>{card("Grow", "Growing the studio")}{card("Run", "Running the studio")}</div>
      </>}
      {toast}
    </>
  );
}
