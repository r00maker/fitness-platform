import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { clock, plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";
import { fullName, type Tag } from "./Clients";

interface Note { id: string; label: string; description: string; since: string; needsReview: boolean }
interface Visit { bookingId: string; sessionId: string; status: "confirmed" | "cancelled" | "late_cancelled"; attendance: "unmarked" | "present" | "no_show"; startsAt: string; endsAt: string; classStatus: string; className: string; color: string | null }
interface Fee { id: string; type: string; amount: string; status: "pending" | "waived" | "charged"; createdAt: string; waivedReason: string | null }
interface Client {
  id: string; firstName: string; lastName: string; email: string; phone: string | null; source: string; showInAttendeeList: boolean;
  timezone: string; waiverRequired: boolean; tags: Tag[];
  waiver: { status: "complete" | "missing" | "not_required"; method?: string; recordedAt?: string };
  healthNotes: { active: Note[]; resolved: Note[] };
  summary: { attended: number; noShows: number; lateCancels: number };
  history: Visit[]; fees: Fee[];
}
interface Pkg {
  id: string; name: string; kind: "credits" | "unlimited"; state: string; stateLabel: string; creditsTotal: number | null; creditsLeft: number | null;
  yourCreditsLeft?: number | null; validUntil: string | null; purchasedOn: string; pricePaid: string; paymentHold: string | null; startNote: string | null;
  renewal?: { renewsOn: string | null; endsOn: string | null } | null;
}
interface Plan { id: string; name: string; price: string; terms: string }

const FEE_TYPE: Record<string, string> = { late_cancel: "Late-cancellation fee", no_show: "No-show fee", package_extension: "Extension fee", early_cancellation: "Early cancellation fee" };
const FEE_STATUS: Record<Fee["status"], [string, string]> = { pending: ["To be collected", "warn"], waived: ["Waived", ""], charged: ["Paid", "ok"] };
const PAY_METHODS: [string, string][] = [["card", "Card"], ["cash", "Cash"], ["qr", "PayNow / QR"], ["bank_transfer", "Bank transfer"], ["other", "Other"]];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "3 Mar 2027" from a YYYY-MM-DD date. */
const dateText = (d: string) => { const [y, m, day] = d.slice(0, 10).split("-").map(Number); return `${day} ${MON[m! - 1]} ${y}`; };
/** "Mon 3 Mar, 9am" in the studio's time zone. */
function when(iso: string, timeZone: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const thisYear = new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric" }).format(new Date());
  return `${p.weekday} ${p.day} ${p.month}${p.year !== thisYear ? ` ${p.year}` : ""}, ${clock(`${p.hour}:${p.minute}`)}`;
}
const visitTag = (v: Visit): [string, string] =>
  v.classStatus === "cancelled" ? ["Class cancelled", ""]
    : v.status === "late_cancelled" ? ["Late cancel", "warn"]
      : v.status === "cancelled" ? ["Cancelled", ""]
        : v.attendance === "present" ? ["Attended", "ok"]
          : v.attendance === "no_show" ? ["No-show", "bad"]
            : ["Not marked", ""];

type Dialog = "sell" | "tags" | "health" | "undoWaiver" | { fee: Fee };

/** One client: contact details, waiver, health, tags, packages, classes and fees. */
export function ClientPage() {
  const { id = "" } = useParams();
  const [c, setC] = useState<Client | null>(null);
  const [pkgs, setPkgs] = useState<Pkg[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    api<Client>("GET", `/clients/${id}`).then((x) => { setC(x); setErr(null); }, (e: ApiError) => setErr(e.status === 404 ? "This person isn't one of your clients." : e.message));
    api<Pkg[]>("GET", `/clients/${id}/packages`).then(setPkgs, () => setPkgs([]));
  }, [id]);
  useEffect(() => { load(); }, [load]);
  if (err) return <><Link to="/clients">← Clients</Link><Notice kind="error" title="Client not found">{err}</Notice></>;
  if (!c) return <p className="loading">Loading…</p>;

  const name = fullName(c) || c.email;
  const done = (msg: string) => { setDialog(null); say(msg); load(); };
  const now = Date.now();
  const upcoming = c.history.filter((v) => v.status === "confirmed" && v.classStatus !== "cancelled" && Date.parse(v.endsAt) > now).reverse();
  const past = c.history.filter((v) => !upcoming.includes(v));
  const usable = (pkgs ?? []).filter((p) => p.state === "active" || p.state === "not_started");
  const oldPkgs = (pkgs ?? []).filter((p) => !usable.includes(p));
  const classpass = c.source === "classpass";
  const markWaiver = () => void act.run((ack) => api("POST", `/clients/${c.id}/waiver/mark-done`, { acknowledge: ack }), () => done(`${c.firstName || "Their"} waiver is marked done.`));
  const resolve = (n: Note) => void act.run(() => api("POST", `/clients/${c.id}/health-notes/${n.id}/resolve`, {}), () => done(`Marked resolved: ${n.label}.`));

  return (
    <>
      <Link to="/clients">← Clients</Link>
      <div className="pagehead">
        <div className="cellp">
          <Avatar name={name} />
          <div><h1>{name}</h1><p className="muted">{classpass ? "Books through ClassPass" : "Studio member"}</p></div>
        </div>
      </div>
      {act.node}
      <div className="homegrid">
        <div>
          <section className="card" aria-labelledby="cdT">
            <header><h2 id="cdT">Details</h2></header>
            <div className="facts three">
              <div className="fact"><b>{c.summary.attended}</b><span>Attended</span></div>
              <div className="fact"><b>{c.summary.noShows}</b><span>No-shows</span></div>
              <div className="fact"><b>{c.summary.lateCancels}</b><span>Late cancels</span></div>
            </div>
            <dl className="cdetail">
              <dt>Phone</dt><dd>{c.phone ? <a href={`tel:${c.phone}`}>{c.phone}</a> : <span className="muted">Not given</span>}</dd>
              <dt>Email</dt><dd className="wrap"><a href={`mailto:${c.email}`}>{c.email}</a></dd>
              <dt>Class lists</dt><dd>{c.showInAttendeeList ? "Visible to other members" : "Hidden from other members"}</dd>
              {c.waiverRequired && <>
                <dt>Waiver</dt>
                <dd>{c.waiver.status === "complete"
                  ? <><span className="tag ok">Done</span> {c.waiver.method === "signed_by_client" ? "Signed in the app" : "Marked done by staff"}{c.waiver.recordedAt ? `, ${dateText(new Date(c.waiver.recordedAt).toLocaleDateString("en-CA", { timeZone: c.timezone }))}` : ""} <button type="button" className="linkbtn" onClick={() => setDialog("undoWaiver")}>Undo</button></>
                  : <><span className="tag bad">No waiver</span> <button type="button" className="linkbtn" disabled={act.busy} onClick={markWaiver}>Mark done</button></>}</dd>
              </>}
              <dt>Health</dt>
              <dd>
                {c.healthNotes.active.map((n) => (
                  <span key={n.id} className="note"><b>{n.label}</b> · {n.description} <button type="button" className="linkbtn" aria-label={`Mark ${n.label} resolved`} disabled={act.busy} onClick={() => resolve(n)}>Resolved</button></span>
                ))}
                {!c.healthNotes.active.length && <span className="muted">Nothing noted </span>}
                <button type="button" className="linkbtn" onClick={() => setDialog("health")}>+ Add</button>
              </dd>
              <dt>Tags</dt>
              <dd><span className="tags">{c.tags.map((t) => <span key={t.id} className="ctag" style={{ ["--c" as string]: t.color }}>{t.name}</span>)}{!c.tags.length && <span className="muted">None</span>}<button type="button" className="linkbtn" onClick={() => setDialog("tags")}>{c.tags.length ? "Edit" : "+ Tag"}</button></span></dd>
            </dl>
          </section>

          <section className="card" aria-labelledby="cpT">
            <header><h2 id="cpT">Packages</h2>{!classpass && <button type="button" className="btn sm push" onClick={() => setDialog("sell")}>Sell a package</button>}</header>
            {classpass && <span className="hint">Books through ClassPass, so pays ClassPass, not you.</span>}
            {pkgs === null && <span className="muted">Loading…</span>}
            {pkgs && !classpass && !usable.length && <span className="muted">No packages they can use right now.</span>}
            {usable.map((p) => <PackageRow key={p.id} p={p} />)}
            {oldPkgs.length > 0 && (
              <details>
                <summary>Past packages ({oldPkgs.length})</summary>
                {oldPkgs.map((p) => <PackageRow key={p.id} p={p} />)}
              </details>
            )}
          </section>
        </div>

        <div>
          <section className="card" aria-labelledby="cuT">
            <header><h2 id="cuT">Coming up</h2></header>
            {upcoming.length ? <div className="visits">{upcoming.map((v) => <VisitRow key={v.bookingId} v={v} tz={c.timezone} />)}</div> : <span className="muted">No classes booked.</span>}
          </section>
          <section className="card" aria-labelledby="chT">
            <header><h2 id="chT">History</h2></header>
            {past.length ? <div className="visits">{(showPast ? past : past.slice(0, 8)).map((v) => <VisitRow key={v.bookingId} v={v} tz={c.timezone} />)}</div> : <span className="muted">No classes or cancellations yet.</span>}
            {past.length > 8 && <button type="button" className="linkbtn" onClick={() => setShowPast(!showPast)}>{showPast ? "Show fewer" : `Show all ${past.length}`}</button>}
          </section>
          <section className="card" aria-labelledby="cfT2">
            <header><h2 id="cfT2">Fees</h2></header>
            {c.fees.length ? c.fees.map((f) => (
              <div key={f.id} className="feerow">
                <span>{FEE_TYPE[f.type] ?? "Fee"} · {f.amount}<span className="hint" style={{ display: "block" }}>{dateText(new Date(f.createdAt).toLocaleDateString("en-CA", { timeZone: c.timezone }))}{f.waivedReason ? ` · ${f.waivedReason}` : ""}</span></span>
                <span className="row"><span className={`tag ${FEE_STATUS[f.status][1]}`}>{FEE_STATUS[f.status][0]}</span>{f.status === "pending" && <button type="button" className="linkbtn" onClick={() => setDialog({ fee: f })}>Waive</button>}</span>
              </div>
            )) : <span className="muted">No fees.</span>}
          </section>
        </div>
      </div>

      {dialog === "sell" && <SellPackage c={c} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "tags" && <EditTags c={c} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "health" && <AddHealthNote c={c} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === "undoWaiver" && <UndoWaiver c={c} onClose={() => setDialog(null)} onDone={done} />}
      {dialog && typeof dialog === "object" && <WaiveFee c={c} fee={dialog.fee} onClose={() => setDialog(null)} onDone={done} />}
      {toast}
    </>
  );
}

function PackageRow({ p }: { p: Pkg }) {
  const left = p.yourCreditsLeft !== undefined ? p.yourCreditsLeft : p.creditsLeft;
  const bits = [
    p.kind === "unlimited" ? "Unlimited classes" : `${plural(left ?? 0, "class", "classes")} left of ${p.creditsTotal ?? 0}`,
    p.renewal?.renewsOn ? `Renews ${dateText(p.renewal.renewsOn)}` : p.validUntil ? `${p.state === "expired" ? "Ended" : "Valid until"} ${dateText(p.validUntil)}` : p.startNote,
    `Bought ${dateText(p.purchasedOn)} · ${p.pricePaid}`,
  ].filter(Boolean);
  return (
    <div className="pkgrow">
      <div className="row" style={{ justifyContent: "space-between" }}><b>{p.name}</b><span className={`tag ${p.state === "active" ? "ok" : ""}`}>{p.stateLabel}</span></div>
      <span className="hint">{bits.join(" · ")}</span>
      {p.paymentHold && <span className="hint" style={{ color: "var(--danger)" }}>{p.paymentHold}</span>}
    </div>
  );
}

function VisitRow({ v, tz }: { v: Visit; tz: string }) {
  const [label, kind] = visitTag(v);
  const future = Date.parse(v.endsAt) > Date.now() && v.status === "confirmed" && v.classStatus !== "cancelled";
  return (
    <Link to={`/classes/${v.sessionId}`} className="visit" style={{ ["--t" as string]: v.color ?? "var(--accent)" }}>
      <span className="bar" aria-hidden="true" />
      <span className="txt"><b>{v.className}</b><span className="hint">{when(v.startsAt, tz)}</span></span>
      {!future && <span className={`tag ${kind}`}>{label}</span>}
    </Link>
  );
}

interface DialogProps { c: Client; onClose(): void; onDone(msg: string): void }

function SellPackage({ c, onClose, onDone }: DialogProps) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [planId, setPlanId] = useState("");
  const [method, setMethod] = useState("card");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  useEffect(() => { api<Plan[]>("GET", "/package-plans").then((p) => { setPlans(p); if (p[0]) setPlanId(p[0].id); }, (e: ApiError) => setProblem(e.message)); }, []);
  const plan = plans?.find((p) => p.id === planId);
  const save = () => {
    if (!planId) { setProblem("Pick a package."); return; }
    setProblem(null);
    void confirm.run(() => api("POST", `/clients/${c.id}/packages`, { planId, paymentMethod: method, note: note.trim() || undefined }), () => onDone(`Sold: ${plan?.name ?? "the package"} is on ${c.firstName || "their"}'s account.`));
  };
  return (
    <Modal title={`Sell ${c.firstName || "them"} a package`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !plans?.length}>Sell package</button>
    </>}>
      <span className="hint">For a package they've paid for at the desk. They get a receipt by email.</span>
      {plans && !plans.length && <Notice kind="info">You don't have any packages on sale yet.</Notice>}
      {!!plans?.length && <>
        <label className="fld">Package
          <select value={planId} onChange={(e) => setPlanId(e.target.value)}>{plans.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.price}</option>)}</select>
        </label>
        {plan && <span className="hint">{([] as string[]).concat(plan.terms).join(" · ")}</span>}
        <label className="fld">How they paid
          <select value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </label>
        <label className="fld"><span>Note <span className="hint">(optional, for your team)</span></span>
          <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </>}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

function EditTags({ c, onClose, onDone }: DialogProps) {
  const [all, setAll] = useState<Tag[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set(c.tags.map((t) => t.id)));
  const [fresh, setFresh] = useState("");
  const confirm = useConfirm();
  useEffect(() => { api<Tag[]>("GET", "/client-tags").then(setAll, () => setAll([])); }, []);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = () => void confirm.run(async () => {
    const ids = [...picked];
    if (fresh.trim()) ids.push((await api<Tag>("POST", "/client-tags", { name: fresh.trim() })).id);
    await api("PUT", `/clients/${c.id}/tags`, { tagIds: ids });
  }, () => onDone("Tags saved."));
  return (
    <Modal title={`Tags for ${c.firstName || "this client"}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Save tags</button>
    </>}>
      <span className="hint">Your studio's own labels. Your team sees them on class lists; clients don't.</span>
      {all === null ? <span className="muted">Loading…</span> : (
        <fieldset className="plainset">
          <legend className="sr">Tags</legend>
          {all.map((t) => <label key={t.id} className="check"><input type="checkbox" checked={picked.has(t.id)} onChange={() => toggle(t.id)} /><span className="ctag" style={{ ["--c" as string]: t.color }}>{t.name}</span></label>)}
          {!all.length && <span className="muted">No tags yet. Make the first one below.</span>}
        </fieldset>
      )}
      <label className="fld"><span>New tag <span className="hint">(optional)</span></span>
        <input type="text" maxLength={40} value={fresh} onChange={(e) => setFresh(e.target.value)} placeholder="e.g. Regular, Teacher training" />
      </label>
      {confirm.node}
    </Modal>
  );
}

function AddHealthNote({ c, onClose, onDone }: DialogProps) {
  const [text, setText] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(() => api("POST", `/clients/${c.id}/health-notes`, { description: text.trim() }), () => onDone("Health note added. Instructors see it on their class lists."));
  return (
    <Modal title={`Health note for ${c.firstName || "this client"}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Add note</button>
    </>}>
      <span className="hint">Something they told you, e.g. at the desk. Instructors see it on class lists, and the client can see and update it too.</span>
      <label className="fld">What should instructors know?
        <textarea maxLength={280} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Sore left knee, avoid deep lunges" />
      </label>
      {confirm.node}
    </Modal>
  );
}

function UndoWaiver({ c, onClose, onDone }: DialogProps) {
  const [reason, setReason] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(() => api("POST", `/clients/${c.id}/waiver/undo`, { reason: reason.trim() }), () => onDone("Waiver undone. They'll be asked to do it again before their next class."));
  return (
    <Modal title="Undo waiver" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep it</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Undo waiver</button>
    </>}>
      <p style={{ margin: 0 }}>Only do this if it was marked done by mistake. {c.firstName || "They"} will need to do the waiver again before their next class.</p>
      <label className="fld">Reason
        <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Marked for the wrong person" />
      </label>
      {confirm.node}
    </Modal>
  );
}

function WaiveFee({ c, fee, onClose, onDone }: DialogProps & { fee: Fee }) {
  const [reason, setReason] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(() => api("POST", `/fees/${fee.id}/waive`, { reason: reason.trim() }), () => onDone(`Fee waived for ${c.firstName || "them"}.`));
  return (
    <Modal title="Waive fee" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Waive fee</button>
    </>}>
      <p style={{ margin: 0 }}>{FEE_TYPE[fee.type] ?? "Fee"} of {fee.amount}. {c.firstName || "They"} won't be asked to pay it.</p>
      <label className="fld">Reason
        <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. First time, let off" />
      </label>
      {confirm.node}
    </Modal>
  );
}
