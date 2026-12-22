import { useCallback, useEffect, useState } from "react";
import { api, fileUrl, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";
import { PackageForm, type Category, type Plan } from "../components/PackageForm";
import { PackageCategories } from "../components/PackageCategories";

/**
 * Packages (owners and admins): what the studio sells, grouped the way clients see them, as in the
 * preview. Extension requests and pay-at-the-desk orders wait at the top. Each package type shows
 * its terms, who's using it and when it last sold, with Edit, Copy, Archive and Delete; one no one
 * uses that hasn't sold for six months suggests archiving.
 */
interface ExtRequest {
  id: string; days: number; reason: string; clientName: string; packageName: string; currentlyValidUntil: string | null;
  feeIfApproved: string; requestedOn: string; attachment: { url: string; kind: "pdf" | "image"; size: string } | null;
}
interface Order { id: string; total: string; packageName: string; clientName: string; createdAt: string; isRenewal: boolean }
const PAY_METHODS: [string, string][] = [["card", "Card"], ["cash", "Cash"], ["qr", "PayNow / QR"], ["bank_transfer", "Bank transfer"], ["other", "Other"]];

const ago = (iso: string | null) => {
  if (!iso) return "never sold";
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days < 1 ? "last sold today" : days === 1 ? "last sold yesterday" : days < 60 ? `last sold ${days} days ago` : `last sold ${Math.round(days / 30)} months ago`;
};
const shortDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });

export function Packages() {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [archived, setArchived] = useState<Plan[]>([]);
  const [cats, setCats] = useState<Category[]>([]);
  const [ext, setExt] = useState<ExtRequest[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [currency, setCurrency] = useState("SGD");
  const [showArchived, setShowArchived] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState<{ existing?: Plan; copyOf?: Plan } | null>(null);
  const [catsOpen, setCatsOpen] = useState<{ focus: string | null } | null>(null);
  const [del, setDel] = useState<Plan | null>(null);
  const [approve, setApprove] = useState<ExtRequest | null>(null);
  const [decline, setDecline] = useState<ExtRequest | null>(null);
  const [paying, setPaying] = useState<Order | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();

  const load = useCallback(() => {
    Promise.all([
      api<Plan[]>("GET", "/package-plans"), api<Plan[]>("GET", "/package-plans?archived=true"), api<Category[]>("GET", "/package-categories"),
      api<ExtRequest[]>("GET", "/extension-requests"), api<Order[]>("GET", "/orders"),
    ]).then(([p, a, c, e, o]) => { setPlans(p); setArchived(a); setCats(c); setExt(e); setOrders(o); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); api<{ currency?: string }>("GET", "/settings").then((s) => s.currency && setCurrency(s.currency), () => {}); }, [load]);
  const done = (msg: string) => { setForm(null); setDel(null); setApprove(null); setDecline(null); setPaying(null); say(msg); load(); };

  if (err) return <Notice kind="error" title="Packages didn't load">{err}</Notice>;
  if (!plans) return <p className="loading">Loading…</p>;

  const list = showArchived ? archived : plans;
  const groups = [
    ...cats.map((c) => ({ c, items: list.filter((p) => p.categoryId === c.id) })),
    { c: { id: null as string | null, name: "No category", description: null as string | null }, items: list.filter((p) => !p.categoryId || !cats.some((c) => c.id === p.categoryId)) },
  ].filter((g) => g.items.length);
  const tidy = plans.filter((p) => p.usage?.suggestArchive);
  const archive = (p: Plan) => void act.run(() => api("POST", `/package-plans/${p.id}/archive`), () => done(`${p.name} is archived. Clients who have it can keep using it.`));

  const card = (p: Plan) => {
    const rec = p.billing === "recurring";
    const per = rec && p.validityValue && p.validityUnit ? (p.validityValue === 1 ? ` a ${p.validityUnit.replace(/s$/, "")}` : ` every ${p.validityValue} ${p.validityUnit}`) : "";
    return (
      <article key={p.id} className="card pkgcard" aria-label={p.name}>
        <div className="top">
          <b>{p.name}</b>
          <span className={`tag ${p.archivedAt ? "" : p.onSale ? "ok" : ""}`}>{p.archivedAt ? "Archived" : p.onSale ? "On sale" : "Not on sale"}</span>
          {rec && <span className="tag">Recurring</span>}
          <span className="price">{p.price}<span className="muted">{per}</span></span>
        </div>
        {p.description && <span className="desc">{p.description}</span>}
        <ul className="terms">{p.terms.map((t) => <li key={t}>{t}</li>)}</ul>
        <div className="row use">
          <span className="muted">{plural(p.usage?.clientsUsing ?? 0, "client is", "clients are")} using it · {ago(p.usage?.lastSoldAt ?? null)}</span>
          {p.usage?.suggestArchive && !p.archivedAt && <button type="button" className="chipbtn" onClick={() => archive(p)}>No one's using this · Archive?</button>}
        </div>
        <div className="row">
          {p.archivedAt
            ? <button type="button" className="btn sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/package-plans/${p.id}/restore`), () => done(`${p.name} is back. Put it on sale from Edit when you're ready.`))}>Restore</button>
            : <>
              <button type="button" className="btn sm" onClick={() => setForm({ existing: p })}>Edit</button>
              <button type="button" className="btn sm" onClick={() => setForm({ copyOf: p })}>Copy</button>
              <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => archive(p)}>Archive</button>
            </>}
          <button type="button" className="btn ghost sm danger" onClick={() => setDel(p)}>Delete</button>
        </div>
      </article>
    );
  };

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Packages</h1>
          <p className="muted">What you sell, grouped the way clients see them.</p>
        </div>
        <div className="row">
          <button type="button" className="btn" onClick={() => setCatsOpen({ focus: null })}>Categories</button>
          <button type="button" className="btn primary" onClick={() => setForm({})}>New package type</button>
        </div>
      </div>
      {act.node}

      {ext.length > 0 && (
        <section className="card" aria-label="Extension requests">
          <h2>Extension requests · {ext.length}</h2>
          {ext.map((r) => (
            <div key={r.id} className="reqrow">
              <span className="who"><Avatar name={r.clientName} size="xs" /><span><b>{r.clientName}</b> asks for <b>{plural(r.days, "more day")}</b> on {r.packageName}<br /><span className="muted">“{r.reason}” · {r.currentlyValidUntil ? `valid until ${r.currentlyValidUntil}` : "not started yet"} · asked {shortDate(r.requestedOn)}</span></span></span>
              <span className="row">
                {r.attachment && <button type="button" className="btn ghost sm" onClick={() => void fileUrl(r.attachment!.url).then((u) => window.open(u, "_blank"), (e: ApiError) => say(e.message))}>{r.attachment.kind === "pdf" ? "Open PDF" : "Open photo"} ({r.attachment.size})</button>}
                <button type="button" className="btn primary sm" onClick={() => setApprove(r)}>Approve…</button>
                <button type="button" className="btn sm" onClick={() => setDecline(r)}>Decline…</button>
              </span>
            </div>
          ))}
        </section>
      )}

      {orders.length > 0 && (
        <section className="card" aria-label="Orders to confirm">
          <h2>Orders to confirm · {orders.length}</h2>
          <span className="hint">Clients who checked out and will pay at the desk. Marking one paid adds the package to their account.</span>
          {orders.map((o) => (
            <div key={o.id} className="reqrow">
              <span className="who"><Avatar name={o.clientName} size="xs" /><span><b>{o.clientName}</b> · {o.packageName}{o.isRenewal ? " (renewal)" : ""}<br /><span className="muted">{o.total} · ordered {shortDate(o.createdAt)}</span></span></span>
              <span className="row">
                <button type="button" className="btn primary sm" onClick={() => setPaying(o)}>Mark paid…</button>
                <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/orders/${o.id}/cancel`), () => done(`${o.clientName}'s order is cancelled.`))}>Cancel order</button>
              </span>
            </div>
          ))}
        </section>
      )}

      {tidy.length > 0 && !showArchived && (
        <Notice kind="info" title={`${plural(tidy.length, "package type looks", "package types look")} unused`}>
          {tidy.map((p) => p.name).join(", ")}: no one's using {tidy.length === 1 ? "it" : "them"}, and {tidy.length === 1 ? "it hasn't" : "they haven't"} sold for six months (or {tidy.length === 1 ? "isn't" : "aren't"} on sale). Archive to tidy up; you can restore any time.
        </Notice>
      )}

      <div className="seg" role="group" aria-label="Show" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={!showArchived} onClick={() => setShowArchived(false)}>Current</button>
        <button type="button" aria-pressed={showArchived} onClick={() => setShowArchived(true)}>Archived ({archived.length})</button>
      </div>

      {groups.map((g) => (
        <section key={g.c.id ?? "none"} className="catsec" aria-label={g.c.name}>
          <div className="cathead">
            <h2>{g.c.name}</h2>
            {g.c.description && <span className="muted">{g.c.description}</span>}
            {!showArchived && <button type="button" className="btn ghost sm" onClick={() => setCatsOpen({ focus: g.c.id })}>{g.c.id ? "Manage" : "Sort into categories"}</button>}
          </div>
          <div className="pkggrid">{g.items.map(card)}</div>
        </section>
      ))}
      {!groups.length && <div className="card"><span className="muted">{showArchived ? "Nothing archived." : "No package types yet. Choose New package type to set up what you sell."}</span></div>}

      {form && <PackageForm existing={form.existing} copyOf={form.copyOf} categories={cats} currency={currency} onClose={() => setForm(null)} onDone={done} />}
      {catsOpen && <PackageCategories focus={catsOpen.focus} onClose={() => { setCatsOpen(null); load(); }} />}
      {del && <DeletePlan p={del} onClose={() => setDel(null)} onDone={done} onArchive={() => { setDel(null); archive(del); }} />}
      {approve && <ApproveExtension r={approve} currency={currency} onClose={() => setApprove(null)} onDone={done} />}
      {decline && <DeclineExtension r={decline} onClose={() => setDecline(null)} onDone={done} />}
      {paying && <MarkOrderPaid o={paying} onClose={() => setPaying(null)} onDone={done} />}
      {toast}
    </>
  );
}

/** Delete: exactly what goes, and the name typed to confirm. Archiving is offered instead. */
function DeletePlan({ p, onClose, onDone, onArchive }: { p: Plan; onClose(): void; onDone(m: string): void; onArchive(): void }) {
  const [typed, setTyped] = useState("");
  const confirm = useConfirm();
  const sold = p.usage?.timesSold ?? 0, using = p.usage?.clientsUsing ?? 0;
  const ok = typed.trim().toLowerCase() === p.name.trim().toLowerCase();
  return (
    <Modal title={`Delete ${p.name} permanently?`} onClose={onClose} onSubmit={() => ok && void confirm.run(() => api("DELETE", `/package-plans/${p.id}`, { confirmName: typed.trim() }), () => onDone(`${p.name} is deleted.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep it</button>
      <button type="submit" className="btn danger" disabled={!ok || confirm.busy}>Delete permanently</button>
    </>}>
      <Notice kind="error" title="This can't be undone">
        {sold
          ? <>It deletes this package type <b>and all {plural(sold, "package", "packages")} sold from it</b>, including each client's package history, sharing and extension requests.{using ? <> <b>{plural(using, "client is", "clients are")} still using one.</b></> : null} Bookings stay on clients' class history, but won't show which package paid.</>
          : "It deletes this package type. None have been sold, so no client loses anything."}
      </Notice>
      {!p.archivedAt && <span className="hint">Only want it out of the way? <button type="button" className="linkbtn" onClick={onArchive}>Archive it instead</button>: it's hidden, but nothing is lost.</span>}
      <label className="fld"><span>Type <b>{p.name}</b> to confirm</span><input aria-label="Type the package's name to confirm" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} /></label>
      {confirm.node}
    </Modal>
  );
}

function ApproveExtension({ r, currency, onClose, onDone }: { r: ExtRequest; currency: string; onClose(): void; onDone(m: string): void }) {
  const [days, setDays] = useState(String(r.days));
  const [fee, setFee] = useState(r.feeIfApproved.replace(/[^0-9.]/g, ""));
  const [note, setNote] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(
    () => api("POST", `/extension-requests/${r.id}/approve`, { days: Number(days) || r.days, feeCents: Math.round(Number(fee || 0) * 100), note: note.trim() || undefined }),
    () => onDone(`Extended ${r.clientName}'s ${r.packageName} by ${plural(Number(days) || r.days, "day")}. They've been told.`),
  );
  return (
    <Modal title={`Extend ${r.clientName}'s package?`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Approve</button>
    </>}>
      <span className="hint">{r.packageName} · {r.currentlyValidUntil ? `valid until ${r.currentlyValidUntil}` : "not started yet"}. They asked for {plural(r.days, "day")}: “{r.reason}”</span>
      <label className="fld">Days to add<input aria-label="Days to add" type="number" min={1} max={365} style={{ maxWidth: 120 }} value={days} onChange={(e) => setDays(e.target.value)} /></label>
      <label className="fld"><span>Fee ({currency}) <span className="hint">0 for free this time</span></span><input aria-label="Fee" type="number" min={0} step="0.01" style={{ maxWidth: 160 }} value={fee} onChange={(e) => setFee(e.target.value)} /></label>
      <label className="fld"><span>Note to them <span className="hint">(optional)</span></span><input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Get well soon!" /></label>
      {confirm.node}
    </Modal>
  );
}

function DeclineExtension({ r, onClose, onDone }: { r: ExtRequest; onClose(): void; onDone(m: string): void }) {
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const save = () => {
    if (!note.trim()) { setProblem("Let them know why."); return; }
    void confirm.run(() => api("POST", `/extension-requests/${r.id}/decline`, { note: note.trim() }), () => onDone(`Declined. ${r.clientName} has been told why.`));
  };
  return (
    <Modal title={`Decline ${r.clientName}'s request?`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Decline</button>
    </>}>
      <span className="hint">{plural(r.days, "more day")} on {r.packageName}: “{r.reason}”</span>
      <label className="fld">Why<textarea aria-label="Why" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Extensions need a doctor's note. Send one and we'll look again." /></label>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

function MarkOrderPaid({ o, onClose, onDone }: { o: Order; onClose(): void; onDone(m: string): void }) {
  const [method, setMethod] = useState("card");
  const confirm = useConfirm();
  return (
    <Modal title={`${o.clientName} paid ${o.total}?`} onClose={onClose} onSubmit={() => void confirm.run((ack) => api("POST", `/orders/${o.id}/mark-paid`, { method, acknowledge: ack }), () => onDone(`Paid. ${o.packageName} is on ${o.clientName}'s account, and they've been emailed a receipt.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Mark paid</button>
    </>}>
      <span className="hint">{o.packageName}{o.isRenewal ? " (renewal)" : ""}. {o.isRenewal ? "This settles the renewal." : "Marking it paid adds the package to their account."}</span>
      <label className="fld">How they paid<select aria-label="How they paid" value={method} onChange={(e) => setMethod(e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {confirm.node}
    </Modal>
  );
}
