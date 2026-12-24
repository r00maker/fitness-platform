import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Leads (owners and admins), as in the preview: people who aren't paying members yet, from lead
 * ads, ClassPass and walk-ins or calls. When they join or buy, their lead updates by itself.
 * To follow up: mark contacted, add a note, or mark not interested (which stops follow-up emails).
 */
interface Lead {
  id: string; name: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null; note: string | null;
  source: string; sourceLabel: string; status: "new" | "contacted" | "joined" | "bought" | "lost"; statusLabel: string;
  campaignName: string | null; adName: string | null; clientId: string | null; firstPurchaseCents: number | null; createdAt: string;
}
const VIEWS: [string, string][] = [["open", "To follow up"], ["joined", "Joined"], ["bought", "Bought"], ["lost", "Not interested"], ["all", "All"]];
const SOURCES: [string, string][] = [["", "Everywhere"], ["meta", "Meta"], ["google", "Google"], ["classpass", "ClassPass"], ["manual", "Added by the studio"]];
const TONE: Record<Lead["status"], string> = { new: "warn", contacted: "", joined: "ok", bought: "ok", lost: "" };
const ago = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return days < 1 ? "Today" : days === 1 ? "Yesterday" : days < 30 ? `${days} days ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};
const inView = (l: Lead, v: string) => (v === "all" ? true : v === "open" ? l.status === "new" || l.status === "contacted" : l.status === v);

export function Leads() {
  const [all, setAll] = useState<Lead[] | null>(null);
  const [view, setView] = useState("open");
  const [source, setSource] = useState("");
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [noting, setNoting] = useState<Lead | null>(null);
  const [erasing, setErasing] = useState<Lead | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => { api<Lead[]>("GET", "/leads?status=all").then((l) => { setAll(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setAdding(false); setNoting(null); setErasing(null); say(m); load(); };
  const set = (l: Lead, status: "new" | "contacted" | "lost", msg: string) => void act.run(() => api("PATCH", `/leads/${l.id}`, { status }), () => done(msg));
  if (err) return <Notice kind="error" title="Leads didn't load">{err}</Notice>;
  if (!all) return <p className="loading">Loading…</p>;
  const term = q.trim().toLowerCase();
  const shown = all.filter((l) => inView(l, view) && (!source || l.source === source) && (!term || [l.name, l.email, l.phone, l.campaignName].join(" ").toLowerCase().includes(term)));
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Leads</h1>
          <p className="muted">People who aren't paying members yet: enquiries from your ads, ClassPass clients and walk-ins. When they join or buy, their lead updates by itself.</p>
        </div>
        <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ Add lead</button>
      </div>
      {act.node}
      <div className="card">
        <div className="chips" role="group" aria-label="Show">
          {VIEWS.map(([v, l]) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}>{l} <span className="muted">{all.filter((x) => inView(x, v)).length}</span></button>)}
        </div>
        <div className="sfilters">
          <input type="search" aria-label="Search leads" placeholder="Search name, email, phone or campaign" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Came from" value={source} onChange={(e) => setSource(e.target.value)}>{SOURCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        </div>
        <div className="tblwrap">
          <table className="tbl cards">
            <thead><tr><th>Name</th><th>Contact</th><th>Came from</th><th>When</th><th>Status</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {shown.map((l) => {
                const open = l.status === "new" || l.status === "contacted";
                return (
                  <tr key={l.id} aria-label={l.name}>
                    <td><div className="cellp"><Avatar name={l.name} size="xs" /><span><b>{l.clientId ? <Link to={`/clients/${l.clientId}`}>{l.name}</Link> : l.name}</b>{l.note && <><br /><span className="muted">{l.note}</span></>}</span></div></td>
                    <td className="full">{l.email && <a href={`mailto:${l.email}`}>{l.email}</a>}{l.email && l.phone && <br />}{l.phone && <a href={`https://wa.me/${l.phone.replace(/\D/g, "")}`} target="_blank" rel="noopener noreferrer" title="Opens WhatsApp">{l.phone}</a>}</td>
                    <td className="full">{l.sourceLabel}{l.campaignName && <><br /><span className="muted">{l.campaignName}{l.adName ? ` · ${l.adName}` : ""}</span></>}</td>
                    <td className="nowrap" data-label="Came in">{ago(l.createdAt)}</td>
                    <td><span className={`tag ${TONE[l.status]}`}>{l.statusLabel}</span>{l.status === "bought" && l.firstPurchaseCents ? <><br /><span className="muted">{(l.firstPurchaseCents / 100).toFixed(2)} first purchase</span></> : null}</td>
                    <td className="full">
                      <span className="row nowrap">
                        {l.status === "new" && <button type="button" className="btn sm" disabled={act.busy} onClick={() => set(l, "contacted", `${l.name} is marked as contacted.`)}>Contacted</button>}
                        {open && <button type="button" className="btn ghost sm" onClick={() => setNoting(l)}>Note</button>}
                        {open && <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => set(l, "lost", `${l.name} is marked as not interested. Follow-up emails have stopped.`)}>Not interested</button>}
                        {l.status === "lost" && <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => set(l, "new", `${l.name} is back on the follow-up list.`)}>Follow up again</button>}
                        <button type="button" className="btn ghost sm danger" onClick={() => setErasing(l)}>Erase</button>
                      </span>
                    </td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan={6} className="empty">{view === "open" && !term && !source ? "Nobody waiting. Nice work." : "No leads here."}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
      <Notice kind="info" title="ClassPass clients">Everyone who books through ClassPass is added here. They pay ClassPass, not you, so turning them into members (with an intro offer at the desk, for example) is often your cheapest way to grow.</Notice>
      {adding && <AddLead onClose={() => setAdding(false)} onDone={done} />}
      {noting && <LeadNote l={noting} onClose={() => setNoting(null)} onDone={done} />}
      {erasing && <EraseLead l={erasing} onClose={() => setErasing(null)} onDone={done} />}
      {toast}
    </>
  );
}

/** Someone who called, messaged or walked in. */
function AddLead({ onClose, onDone }: { onClose(): void; onDone(m: string): void }) {
  const [f, setF] = useState({ firstName: "", lastName: "", email: "", phone: "", note: "" });
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const save = () => {
    if (!f.email.trim() && !f.phone.trim()) { setProblem("Add an email address or a phone number."); return; }
    setProblem(null);
    let dup = false;
    void confirm.run(
      async () => { dup = !!(await api<{ duplicate?: boolean }>("POST", "/leads", Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v.trim() || null])))).duplicate; },
      () => onDone(dup ? "They're already on your leads list, so nothing was added." : `${f.firstName.trim() || "They"} ${f.firstName.trim() ? "is" : "are"} added to your leads.`),
    );
  };
  const field = (k: keyof typeof f, label: string, type = "text", full = false) => (
    <label className={`fld${full ? " full" : ""}`}>{label}<input aria-label={label} type={type} maxLength={k === "note" ? 500 : 200} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>
  );
  return (
    <Modal title="Add a lead" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Add lead</button>
    </>}>
      <span className="hint">Someone who called, messaged or walked in. An email address or a phone number is enough.</span>
      <div className="formgrid">
        {field("firstName", "First name")}
        {field("lastName", "Last name")}
        {field("email", "Email", "email")}
        {field("phone", "Phone", "tel")}
        {field("note", "Note", "text", true)}
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

function LeadNote({ l, onClose, onDone }: { l: Lead; onClose(): void; onDone(m: string): void }) {
  const [note, setNote] = useState(l.note ?? "");
  const confirm = useConfirm();
  return (
    <Modal title={`Note on ${l.name}`} onClose={onClose} onSubmit={() => void confirm.run(() => api("PATCH", `/leads/${l.id}`, { note: note.trim() || null }), () => onDone("Note saved."))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Save note</button>
    </>}>
      <label className="fld">Note<textarea aria-label="Note" maxLength={500} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Called Tue, wants evening classes. Try again next week." /></label>
      {confirm.node}
    </Modal>
  );
}

/** Erase a lead completely, e.g. they asked for their details to be deleted. */
function EraseLead({ l, onClose, onDone }: { l: Lead; onClose(): void; onDone(m: string): void }) {
  const confirm = useConfirm();
  return (
    <Modal title={`Erase ${l.name}?`} onClose={onClose} onSubmit={() => void confirm.run(() => api("DELETE", `/leads/${l.id}`), () => onDone(`${l.name} is erased.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Erase lead</button>
    </>}>
      <span>Their details are deleted for good, and any follow-up emails waiting to go are cancelled. Use this if they've asked you to delete their details.{l.clientId ? " Their client account stays." : ""}</span>
      {confirm.node}
    </Modal>
  );
}
