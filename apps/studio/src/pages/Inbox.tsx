import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Inbox (owners, admins and Front of House), as in the preview: every message from clients in one
 * place, WhatsApp and email, alongside the WhatsApp Business app on the studio's phone.
 *  - Inbox: conversations (open, assigned to me, closed, all; search), and a thread with the reply
 *    box. WhatsApp replies are free within 24 hours of the client's last message; after that only an
 *    approved template can be sent, and the API asks first, saying what Meta charges.
 *  - Templates (owners and admins): the approved WhatsApp templates, fetched from WhatsApp or added.
 *  - Settings (owners and admins): how Meta is paid (first), connecting WhatsApp through Meta's
 *    sign-up window, and connecting a Gmail or Outlook mailbox.
 */
interface Status {
  billing: { mode: "none" | "meta_direct" | "credits"; label: string; ready: boolean; balanceCents: number; creditsOffered: boolean };
  whatsapp: { connected: boolean; coexistence: boolean; phone: string | null; lastError: string | null; signupReady: boolean; signup: { appId: string; configId: string; graphVersion: string } | null };
  unread: number; notice: string;
}
interface EmailStatus { available: { gmail: boolean; outlook: boolean }; account: { provider: string; address: string; lastSyncAt: string | null; lastError: string | null } | null; note: string }
interface Conv { id: string; channel: "whatsapp" | "email"; name: string; contact: string; clientId: string | null; status: "open" | "closed"; assignedTo: string | null; unread: number; lastMessageAt: string; lastPreview: string | null; replyWindowOpen: boolean; replyWindowEndsAt: string | null }
interface Msg { id: string; direction: "in" | "out"; origin: string; kind: string; body: string | null; template: { name: string; category: string } | null; status: string; error: string | null; createdAt: string; costCents: number; meta?: { subject?: string } | null }
interface Template { name: string; language: string; category: string; body: string; variables: number }
interface Thread { conversation: Conv; messages: Msg[]; canReply: { freeText: boolean; why: string | null }; templates: Template[] }
type Person = { id: string; firstName: string; lastName: string; role: string };

const time = (iso: string) => {
  const d = new Date(iso), today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

export function Inbox() {
  const { studio } = useSession();
  const manager = studio?.role === "owner" || studio?.role === "admin";
  const [params, setParams] = useSearchParams();
  const tab = manager && (params.get("tab") === "settings" || params.get("tab") === "templates") ? params.get("tab")! : "inbox";
  const [status, setStatus] = useState<Status | null>(null);
  const [email, setEmail] = useState<EmailStatus | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const loadStatus = useCallback(() => {
    Promise.all([api<Status>("GET", "/comms/status"), api<EmailStatus>("GET", "/comms/email")]).then(([s, e]) => { setStatus(s); setEmail(e); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { loadStatus(); }, [loadStatus]);
  if (err) return <Notice kind="error" title="The inbox didn't load">{err}</Notice>;
  if (!status || !email) return <p className="loading">Loading…</p>;
  const nothing = !status.whatsapp.connected && !email.account;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Inbox</h1>
          <p className="muted">Every message from clients in one place: WhatsApp and email.</p>
        </div>
        <span className="row">
          <span className={`tag ${status.whatsapp.connected ? "ok" : ""}`}>WhatsApp {status.whatsapp.connected ? "connected" : "not connected"}</span>
          <span className={`tag ${email.account ? "ok" : ""}`}>Email {email.account ? "connected" : "not connected"}</span>
        </span>
      </div>
      {manager && (
        <div className="seg" role="group" aria-label="Inbox" style={{ alignSelf: "flex-start" }}>
          <button type="button" aria-pressed={tab === "inbox"} onClick={() => setParams({})}>Inbox{status.unread ? ` · ${status.unread}` : ""}</button>
          <button type="button" aria-pressed={tab === "templates"} onClick={() => setParams({ tab: "templates" })}>Templates</button>
          <button type="button" aria-pressed={tab === "settings"} onClick={() => setParams({ tab: "settings" })}>Settings</button>
        </div>
      )}
      {tab === "settings" ? <Settings status={status} email={email} onChange={loadStatus} />
        : tab === "templates" ? <Templates connected={status.whatsapp.connected} />
          : nothing ? <Notice kind="info" title="Nothing connected yet">{manager ? <>Connect WhatsApp or your email under <button type="button" className="linkbtn" onClick={() => setParams({ tab: "settings" })}>Settings</button>, and messages from clients show up here.</> : "Ask an owner or admin to connect WhatsApp or email, and messages from clients show up here."}</Notice>
            : <Conversations status={status} email={email} onUnread={loadStatus} />}
    </>
  );
}

function Conversations({ status, email, onUnread }: { status: Status; email: EmailStatus; onUnread(): void }) {
  const { userId } = useSession();
  const [filter, setFilter] = useState<"open" | "mine" | "closed" | "all">("open");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<Conv[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [team, setTeam] = useState<Person[]>([]);
  const [starting, setStarting] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const load = useCallback(() => {
    const p = new URLSearchParams({ status: filter === "mine" ? "open" : filter, ...(filter === "mine" ? { mine: "true" } : {}), ...(query ? { q: query } : {}) });
    api<Conv[]>("GET", `/comms/conversations?${p}`).then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [filter, query]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { api<Person[]>("GET", "/staff").then((s) => setTeam(s.filter((p) => p.role !== "instructor")), () => {}); }, []);
  const changed = () => { load(); onUnread(); };
  return (
    <div className={`ibx${open ? " reading" : ""}`}>
      <section className="ibx-list" aria-label="Conversations">
        <div className="ibx-tools">
          <span className="row"><input type="search" aria-label="Search messages" placeholder="Search messages" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 0 }} /><button type="button" className="btn sm" onClick={() => setStarting(true)}>+ New</button></span>
          <div className="chips" role="group" aria-label="Show">
            {([["open", "Open"], ["mine", "Assigned to me"], ["closed", "Closed"], ["all", "All"]] as const).map(([v, l]) => <button key={v} type="button" aria-pressed={filter === v} onClick={() => setFilter(v)}>{l}</button>)}
          </div>
        </div>
        {err && <Notice kind="error">{err}</Notice>}
        {!list && !err && <p className="loading">Loading…</p>}
        {list?.map((c) => (
          <button key={c.id} type="button" className={`ibx-row${open === c.id ? " on" : ""}`} aria-label={`${c.name}${c.unread ? `, ${c.unread} unread` : ""}`} onClick={() => setOpen(c.id)}>
            <Avatar name={c.name} size="xs" />
            <span className="ibx-main">
              <span className="ibx-top"><b><span className={`srcdot ${c.channel === "email" ? "em" : "wa"}`} aria-label={c.channel === "email" ? "Email" : "WhatsApp"}>{c.channel === "email" ? "@" : "W"}</span>{c.name}</b><span className="muted">{time(c.lastMessageAt)}</span></span>
              <span className="ibx-prev">{c.lastPreview ?? ""}</span>
            </span>
            {c.unread > 0 && <span className="ibx-unread">{c.unread}</span>}
          </button>
        ))}
        {list && !list.length && <p className="muted ibx-none">{filter === "open" && !query ? "No open conversations." : "Nothing here."}</p>}
      </section>
      {open ? <ThreadView key={open} id={open} me={userId} team={team} onBack={() => setOpen(null)} onChange={changed} status={status} />
        : <section className="ibx-thread ibx-empty" aria-label="Conversation"><span className="muted">Choose a conversation.</span></section>}
      {starting && <StartMessage status={status} email={email} onClose={() => setStarting(false)} onDone={(id) => { setStarting(false); if (id) setOpen(id); changed(); }} />}
    </div>
  );
}

function ThreadView({ id, me, team, status, onBack, onChange }: { id: string; me: string | null; team: Person[]; status: Status; onBack(): void; onChange(): void }) {
  const [t, setT] = useState<Thread | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [templating, setTemplating] = useState(false);
  const [toast, say] = useToast();
  const box = useRef<HTMLDivElement>(null);
  const load = useCallback(async () => {
    try {
      const x = await api<Thread>("GET", `/comms/conversations/${id}`);
      setT(x); setErr(null);
      if (x.conversation.unread) { await api("POST", `/comms/conversations/${id}/read`, {}); onChange(); }
    } catch (e) { setErr((e as ApiError).message); }
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { box.current?.scrollTo({ top: box.current.scrollHeight }); }, [t?.messages.length]);
  if (err) return <section className="ibx-thread" aria-label="Conversation"><Notice kind="error">{err}</Notice></section>;
  if (!t) return <section className="ibx-thread" aria-label="Conversation"><p className="loading">Loading…</p></section>;
  const c = t.conversation;
  const isEmail = c.channel === "email";
  const send = async () => {
    if (!text.trim()) return;
    setSending(true);
    try { await api("POST", `/comms/conversations/${id}/messages`, { text: text.trim() }); setText(""); await load(); onChange(); }
    catch (e) { say((e as ApiError).message); await load(); } finally { setSending(false); }
  };
  const patch = async (body: Record<string, unknown>, msg: string) => {
    try { await api("PATCH", `/comms/conversations/${id}`, body); say(msg); await load(); onChange(); } catch (e) { say((e as ApiError).message); }
  };
  const until = c.replyWindowEndsAt ? new Date(c.replyWindowEndsAt) : null;
  return (
    <section className="ibx-thread" aria-label={`Conversation with ${c.name}`}>
      <div className="ibx-head">
        <button type="button" className="iconbtn ibx-back" aria-label="Back to conversations" onClick={onBack}>‹</button>
        <Avatar name={c.name} size="xs" />
        <span style={{ minWidth: 0 }}><b>{c.clientId ? <Link to={`/clients/${c.clientId}`}>{c.name}</Link> : c.name}</b><br /><span className="muted">{isEmail ? c.contact : `+${c.contact}`}{c.clientId ? " · client" : ""}</span></span>
        <span className="row ibx-acts">
          <select aria-label="Assigned to" value={c.assignedTo ?? ""} onChange={(e) => void patch({ assignedTo: e.target.value || null }, e.target.value ? `Assigned to ${e.target.value === me ? "you" : team.find((p) => p.id === e.target.value)?.firstName ?? "them"}.` : "Unassigned.")}>
            <option value="">Unassigned</option>
            {team.map((p) => <option key={p.id} value={p.id}>{p.id === me ? "Me" : `${p.firstName} ${p.lastName}`}</option>)}
          </select>
          <button type="button" className="btn sm" onClick={() => void patch({ status: c.status === "open" ? "closed" : "open" }, c.status === "open" ? "Closed. It opens again if they write in." : "Reopened.")}>{c.status === "open" ? "Close" : "Reopen"}</button>
        </span>
      </div>
      <div className="ibx-msgs" ref={box} aria-label="Messages">
        {t.messages.map((m) => (
          <div key={m.id} className={`bub ${m.direction}`}>
            <div className="bubin">
              {m.template && <span className="bubtpl">Template · {m.template.category === "marketing" ? "Marketing" : "Service"}</span>}
              {m.meta?.subject && isEmail && <b className="bubsubj">{m.meta.subject}</b>}
              <span className="bubtext">{m.meta?.subject && m.body?.startsWith(m.meta.subject) ? m.body.slice(m.meta.subject.length).trim() : m.body}</span>
              <span className="bubmeta">{m.origin === "phone_app" ? "From the phone app · " : ""}{time(m.createdAt)}{m.direction === "out" && <> · {m.status === "failed" ? <span className="warntext">Not sent{m.error ? `: ${m.error}` : ""}</span> : m.status === "read" ? "Read" : m.status === "delivered" ? "Delivered" : m.status === "queued" ? "Sending" : "Sent"}</>}</span>
            </div>
          </div>
        ))}
      </div>
      <div className="ibx-compose">
        {t.canReply.freeText ? <>
          <span className="hint">{isEmail ? "Replies go from your connected mailbox, in the same email thread." : until ? `Free to reply until ${until.toLocaleString("en-GB", { weekday: "short", hour: "numeric", minute: "2-digit" })} (24 hours after their last message).` : ""}</span>
          <span className="row" style={{ alignItems: "flex-end" }}>
            <textarea aria-label="Reply" rows={2} maxLength={isEmail ? 20000 : 4096} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply" onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(); } }} />
            <button type="button" className="btn primary" disabled={sending || !text.trim() || (!isEmail && !status.billing.ready)} onClick={() => void send()}>{sending ? "Sending…" : "Send"}</button>
          </span>
          {!isEmail && t.templates.length > 0 && <span><button type="button" className="linkbtn" onClick={() => setTemplating(true)}>Send a template instead</button></span>}
        </> : <>
          <Notice kind="info" title="Reply window closed">{t.canReply.why}</Notice>
          <span><button type="button" className="btn primary" disabled={!t.templates.length} onClick={() => setTemplating(true)}>Send a template…</button>{!t.templates.length && <span className="hint"> No templates yet: an owner or admin adds them under Templates.</span>}</span>
        </>}
      </div>
      {templating && <SendTemplate templates={t.templates} name={c.name} path={`/comms/conversations/${id}/template`} onClose={() => setTemplating(false)} onDone={() => { setTemplating(false); say("Template sent."); void load(); onChange(); }} />}
      {toast}
    </section>
  );
}

/** A template's picker, blanks and preview. */
function TemplateFields({ templates, i, setI, vars, setVars }: { templates: Template[]; i: number; setI(n: number): void; vars: string[]; setVars(v: string[]): void }) {
  const t = templates[i]!;
  const filled = t.body.replace(/\{\{(\d+)\}\}/g, (m, n) => vars[Number(n) - 1]?.trim() || m);
  return <>
    <label className="fld">Template<select aria-label="Template" value={i} onChange={(e) => { setI(Number(e.target.value)); setVars([]); }}>{templates.map((x, k) => <option key={`${x.name}${x.language}`} value={k}>{x.name} ({x.language}) · {x.category === "marketing" ? "Marketing" : "Service update"}</option>)}</select></label>
    {Array.from({ length: t.variables }).map((_, k) => <label key={k} className="fld">Blank {k + 1}<input aria-label={`Blank ${k + 1}`} maxLength={200} value={vars[k] ?? ""} onChange={(e) => { const v = [...vars]; v[k] = e.target.value; setVars(v); }} /></label>)}
    <div className="preview-terms"><h4>What they'll get</h4><span>{filled}</span></div>
    <span className="hint">{t.category === "marketing" ? "Meta charges for marketing messages every time, and only clients who agreed to WhatsApp marketing can get them." : "Service updates are free within 24 hours of their last message; otherwise Meta charges."} You're told the cost before it sends.</span>
  </>;
}
const blanksFilled = (t: Template, vars: string[]) => Array.from({ length: t.variables }).every((_, k) => vars[k]?.trim());

/** Pick an approved template, fill in its blanks, see it, and send (the API asks first about any charge). */
function SendTemplate({ templates, name, path, onClose, onDone }: { templates: Template[]; name: string; path: string; onClose(): void; onDone(): void }) {
  const [i, setI] = useState(0);
  const [vars, setVars] = useState<string[]>([]);
  const confirm = useConfirm();
  const t = templates[i]!;
  const ready = blanksFilled(t, vars);
  return (
    <Modal title={`Send a template to ${name}`} onClose={onClose} onSubmit={() => ready && void confirm.run((ack) => api("POST", path, { template: t.name, language: t.language, variables: vars.slice(0, t.variables).map((v) => v.trim()), acknowledge: ack }), onDone)} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !ready}>Send</button>
    </>}>
      <TemplateFields templates={templates} i={i} setI={setI} vars={vars} setVars={setVars} />
      {confirm.node}
    </Modal>
  );
}

/** Start a conversation: a WhatsApp template, or an email, to one of your clients. */
function StartMessage({ status, email, onClose, onDone }: { status: Status; email: EmailStatus; onClose(): void; onDone(conversationId: string | null): void }) {
  const [channel, setChannel] = useState<"whatsapp" | "email">(status.whatsapp.connected ? "whatsapp" : "email");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; firstName: string; lastName: string; email: string | null; phone: string | null }[]>([]);
  const [client, setClient] = useState<{ id: string; name: string } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [subject, setSubject] = useState("");
  const [text, setText] = useState("");
  const confirm = useConfirm();
  useEffect(() => { if (status.whatsapp.connected) api<{ templates: Template[] }>("GET", "/whatsapp/settings").then((s) => setTemplates(s.templates), () => {}); }, [status.whatsapp.connected]);
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    const t = setTimeout(() => { api<typeof found>("GET", `/clients?q=${encodeURIComponent(q.trim())}`).then((r) => setFound(r.slice(0, 8)), () => setFound([])); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const [ti, setTi] = useState(0);
  const [vars, setVars] = useState<string[]>([]);
  const tpl = templates[ti];
  let made: { conversationId?: string } = {};
  const canSend = !!client && (channel === "email" ? !!subject.trim() && !!text.trim() : !!tpl && blanksFilled(tpl, vars));
  const send = () => {
    if (!client || !canSend) return;
    if (channel === "email") void confirm.run(async () => { made = await api<{ conversationId: string }>("POST", "/comms/email/messages", { clientId: client.id, subject: subject.trim(), text: text.trim() }); }, () => onDone(made.conversationId ?? null));
    else void confirm.run(async (ack) => { made = await api<{ conversationId: string }>("POST", "/comms/conversations", { clientId: client.id, template: tpl!.name, language: tpl!.language, variables: vars.slice(0, tpl!.variables).map((v) => v.trim()), acknowledge: ack }); }, () => onDone(made.conversationId ?? null));
  };
  return (
    <Modal title="New message" onClose={onClose} onSubmit={send} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !canSend}>{channel === "email" ? "Send email" : "Send on WhatsApp"}</button>
    </>}>
      {status.whatsapp.connected && email.account && (
        <div className="seg" role="group" aria-label="Send by" style={{ alignSelf: "flex-start" }}>
          <button type="button" aria-pressed={channel === "whatsapp"} onClick={() => setChannel("whatsapp")}>WhatsApp</button>
          <button type="button" aria-pressed={channel === "email"} onClick={() => setChannel("email")}>Email</button>
        </div>
      )}
      {client ? <span className="row"><b>To {client.name}</b><button type="button" className="btn ghost sm" onClick={() => setClient(null)}>Change</button></span> : <>
        <label className="fld">Find a client<input aria-label="Find a client" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" /></label>
        <div className="picklist">{found.map((f) => <button key={f.id} type="button" className="pickrow" onClick={() => setClient({ id: f.id, name: `${f.firstName} ${f.lastName}` })}><b>{f.firstName} {f.lastName}</b> <span className="muted">{channel === "email" ? (f.email ?? "no email") : (f.phone ?? "no mobile")}</span></button>)}</div>
      </>}
      {client && channel === "email" && <>
        <label className="fld">Subject<input aria-label="Subject" maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
        <label className="fld">Message<textarea aria-label="Message" rows={5} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <span className="hint">It goes from {email.account?.address}, and shows in that mailbox's Sent folder too.</span>
      </>}
      {client && channel === "whatsapp" && (tpl
        ? <><span className="hint">They haven't written in, so WhatsApp only allows an approved template.</span><TemplateFields templates={templates} i={ti} setI={setTi} vars={vars} setVars={setVars} /></>
        : <Notice kind="info">WhatsApp messages to clients who haven't written in need an approved template. An owner or admin adds them under Templates.</Notice>)}
      {confirm.node}
    </Modal>
  );
}

function Templates({ connected }: { connected: boolean }) {
  const [list, setList] = useState<Template[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const load = useCallback(() => { api<{ templates: Template[] }>("GET", "/whatsapp/settings").then((s) => { setList(s.templates); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); say(msg); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  if (err) return <Notice kind="error">{err}</Notice>;
  if (!list) return <p className="loading">Loading…</p>;
  return (
    <section className="card" aria-label="WhatsApp templates">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div><h2>WhatsApp templates</h2><span className="muted">Messages WhatsApp has approved, for clients who haven't written in the last 24 hours. Blanks like {"{{1}}"} are filled in when you send.</span></div>
        <span className="row">
          <button type="button" className="btn" disabled={busy || !connected} onClick={() => void run(() => api("POST", "/whatsapp/templates/sync", {}), "Templates fetched from WhatsApp.")}>Fetch from WhatsApp</button>
          <button type="button" className="btn" onClick={() => setAdding(true)}>+ Add by hand</button>
        </span>
      </div>
      {list.map((t) => (
        <div key={`${t.name}${t.language}`} className="reqrow" aria-label={t.name}>
          <span><b>{t.name}</b> <span className="muted">· {t.language} · {t.category === "marketing" ? "Marketing" : "Service update"}</span><br /><span>{t.body}</span></span>
          <button type="button" className="btn ghost sm danger" disabled={busy} onClick={() => void run(() => api("DELETE", "/whatsapp/templates", { name: t.name, language: t.language }), `${t.name} removed from the list.`)}>Remove</button>
        </div>
      ))}
      {!list.length && <p className="muted">No templates yet. {connected ? "Fetch them from WhatsApp, or add one by hand." : "Connect WhatsApp under Settings, then fetch them."}</p>}
      {adding && <AddTemplate onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); say(m); load(); }} />}
      {toast}
    </section>
  );
}

function AddTemplate({ onClose, onDone }: { onClose(): void; onDone(m: string): void }) {
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en");
  const [category, setCategory] = useState("utility");
  const [body, setBody] = useState("");
  const confirm = useConfirm();
  return (
    <Modal title="Add a template" onClose={onClose} onSubmit={() => void confirm.run(() => api("POST", "/whatsapp/templates", { name: name.trim(), language: language.trim(), category, body: body.trim() }), () => onDone(`${name.trim()} added.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Add template</button>
    </>}>
      <span className="hint">Copy it exactly as it was approved in WhatsApp Manager.</span>
      <div className="formgrid">
        <label className="fld">Name<input aria-label="Template name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. class_reminder" /></label>
        <label className="fld">Language<input aria-label="Language" value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. en" /></label>
        <label className="fld">Kind<select aria-label="Kind" value={category} onChange={(e) => setCategory(e.target.value)}><option value="utility">Service update</option><option value="marketing">Marketing</option></select></label>
        <label className="fld full">Text<textarea aria-label="Text" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Hi {{1}}, see you at {{2}}!" /></label>
      </div>
      {confirm.node}
    </Modal>
  );
}

// --- Settings --------------------------------------------------------------------------------
declare global { interface Window { FB?: { init(o: object): void; login(cb: (r: { authResponse?: { code?: string } }) => void, o: object): void }; fbAsyncInit?: () => void } }

/** Load Meta's SDK once, for the sign-up window. */
function loadFacebook(appId: string, version: string) {
  return new Promise<void>((resolve, reject) => {
    if (window.FB) { resolve(); return; }
    window.fbAsyncInit = () => { window.FB!.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(); };
    const s = document.createElement("script");
    s.src = "https://connect.facebook.net/en_US/sdk.js"; s.async = true; s.crossOrigin = "anonymous";
    s.onerror = () => reject(new Error("Meta's sign-up window couldn't load. Check your connection, or allow connect.facebook.net."));
    document.body.appendChild(s);
  });
}

function Settings({ status, email, onChange }: { status: Status; email: EmailStatus; onChange(): void }) {
  const [params, setParams] = useSearchParams();
  const [paid, setPaid] = useState(false);
  const [coexist, setCoexist] = useState(true);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"whatsapp" | "email" | null>(null);
  const [toast, say] = useToast();
  // Back from Google or Microsoft: say how it went, once.
  useEffect(() => {
    const r = params.get("email");
    if (!r) return;
    const words: Record<string, string> = { connected: "Your mailbox is connected.", cancelled: "Connecting your mailbox was cancelled.", expired: "That took too long. Try connecting again.", not_allowed: "Only owners and admins can connect a mailbox.", no_offline_access: "The mailbox didn't allow ongoing access. Try again and allow everything it asks for.", failed: "Your mailbox couldn't be connected. Try again." };
    say(words[r] ?? "Done.");
    setParams({ tab: "settings" }, { replace: true });
    onChange();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = async (f: () => Promise<unknown>, msg?: string) => { setBusy(true); try { await f(); if (msg) say(msg); onChange(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  const connectWhatsapp = () => void run(async () => {
    const s = status.whatsapp.signup!;
    await loadFacebook(s.appId, s.graphVersion);
    const ids = new Promise<{ phoneNumberId: string; businessAccountId: string }>((resolve, reject) => {
      const on = (e: MessageEvent) => {
        if (!/facebook\.com$/.test(new URL(e.origin).hostname)) return;
        try {
          const d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
          if (d?.type !== "WA_EMBEDDED_SIGNUP") return;
          window.removeEventListener("message", on);
          if (d.event === "CANCEL" || d.event === "ERROR") reject(new Error("WhatsApp sign-up was closed before it finished."));
          else resolve({ phoneNumberId: d.data.phone_number_id, businessAccountId: d.data.waba_id });
        } catch { /* not ours */ }
      };
      window.addEventListener("message", on);
    });
    const code = await new Promise<string>((resolve, reject) => window.FB!.login((r) => (r.authResponse?.code ? resolve(r.authResponse.code) : reject(new Error("WhatsApp sign-up was closed before it finished."))), {
      config_id: s.configId, response_type: "code", override_default_response_type: true,
      extras: { setup: {}, sessionInfoVersion: "3", ...(coexist ? { featureType: "whatsapp_business_app_onboarding" } : {}) },
    }));
    await api("POST", "/comms/whatsapp/connect", { code, ...(await ids), coexistence: coexist });
  }, "WhatsApp is connected. New messages show up in the inbox.");
  return (
    <>
      <section className="card" aria-label="How Meta is paid">
        <h2>1. How Meta is paid</h2>
        <span className="muted">{status.notice}</span>
        {status.billing.ready ? <span><span className="tag ok">{status.billing.label}</span>{status.billing.mode === "credits" && <span className="muted"> · US${(status.billing.balanceCents / 100).toFixed(2)} of credits left</span>}</span> : <>
          <label className="check"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} /> I've added a payment method for our WhatsApp account in Meta's WhatsApp Manager</label>
          <span className="row">
            <button type="button" className="btn primary" disabled={busy || !paid} onClick={() => void run(() => api("PUT", "/comms/billing", { mode: "meta_direct", paymentMethodAdded: true }), "Saved: Meta bills your WhatsApp account directly.")}>Pay Meta directly</button>
            {status.billing.creditsOffered && <button type="button" className="btn" disabled={busy} onClick={() => void run(() => api("PUT", "/comms/billing", { mode: "credits" }), "Saved: messages use credits you buy here.")}>Buy message credits instead</button>}
          </span>
        </>}
      </section>
      <section className="card" aria-label="WhatsApp">
        <h2>2. WhatsApp</h2>
        {status.whatsapp.connected ? <>
          <span><span className="tag ok">Connected</span> {status.whatsapp.phone}{status.whatsapp.coexistence && <span className="muted"> · the WhatsApp Business app on your phone keeps working, and messages sent from it show here too</span>}</span>
          {status.whatsapp.lastError && <Notice kind="warn">{status.whatsapp.lastError}</Notice>}
          {asking === "whatsapp"
            ? <div className="notice warn" style={{ display: "flex", flexDirection: "column", gap: 8 }} role="alertdialog" aria-label="Disconnect WhatsApp?"><span>New WhatsApp messages stop coming in here, and replies and reminders can't be sent on WhatsApp. Past messages stay. Connecting again goes through Meta's sign-up window.</span><span className="row"><button type="button" className="btn danger sm" disabled={busy} onClick={() => { setAsking(null); void run(() => api("POST", "/comms/whatsapp/disconnect", {}), "WhatsApp is disconnected. Past messages stay here."); }}>Disconnect WhatsApp</button><button type="button" className="btn ghost sm" onClick={() => setAsking(null)}>Keep it</button></span></div>
            : <span><button type="button" className="btn ghost sm danger" disabled={busy} onClick={() => setAsking("whatsapp")}>Disconnect…</button></span>}
        </> : !status.billing.ready ? <span className="muted">Choose how Meta is paid first.</span>
          : !status.whatsapp.signup ? <Notice kind="info">Connecting WhatsApp isn't set up on this server yet. Ask whoever runs it to add Meta's app details (META_APP_ID, META_APP_SECRET and META_SIGNUP_CONFIG_ID).</Notice>
            : <>
              <span className="muted">Meta's window opens: sign in with the Facebook account that manages your business, and choose your WhatsApp number.</span>
              <label className="check"><input type="checkbox" checked={coexist} onChange={(e) => setCoexist(e.target.checked)} /> Keep using the WhatsApp Business app on our phone too</label>
              <span><button type="button" className="btn primary" disabled={busy} onClick={connectWhatsapp}>Connect WhatsApp</button></span>
            </>}
      </section>
      <section className="card" aria-label="Email">
        <h2>3. Email</h2>
        <span className="muted">{email.note}</span>
        {email.account ? <>
          <span><span className="tag ok">Connected</span> {email.account.address} <span className="muted">· {email.account.provider === "gmail" ? "Gmail" : "Outlook"}{email.account.lastSyncAt ? ` · checked ${new Date(email.account.lastSyncAt).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" })}` : ""}</span></span>
          {email.account.lastError && <Notice kind="warn">{email.account.lastError}</Notice>}
          <span className="row">
            <button type="button" className="btn sm" disabled={busy} onClick={() => void run(() => api("POST", "/comms/email/sync", {}), "Checked for new emails.")}>Check now</button>
            {asking !== "email" && <button type="button" className="btn ghost sm danger" disabled={busy} onClick={() => setAsking("email")}>Disconnect…</button>}
          </span>
          {asking === "email" && <div className="notice warn" style={{ display: "flex", flexDirection: "column", gap: 8 }} role="alertdialog" aria-label="Disconnect your mailbox?"><span>New emails stop coming in here, and replies can't be sent from the inbox. Past emails stay.</span><span className="row"><button type="button" className="btn danger sm" disabled={busy} onClick={() => { setAsking(null); void run(() => api("DELETE", "/comms/email"), "Your mailbox is disconnected. Past emails stay here."); }}>Disconnect mailbox</button><button type="button" className="btn ghost sm" onClick={() => setAsking(null)}>Keep it</button></span></div>}
        </> : (email.available.gmail || email.available.outlook) ? (
          <span className="row">
            {email.available.gmail && <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => { window.location.assign((await api<{ url: string }>("POST", "/comms/email/connect", { provider: "gmail" })).url); })}>Connect Gmail</button>}
            {email.available.outlook && <button type="button" className="btn" disabled={busy} onClick={() => void run(async () => { window.location.assign((await api<{ url: string }>("POST", "/comms/email/connect", { provider: "outlook" })).url); })}>Connect Outlook</button>}
          </span>
        ) : <Notice kind="info">Connecting a mailbox isn't set up on this server yet. Ask whoever runs it to add the Google or Microsoft app details.</Notice>}
      </section>
      {toast}
    </>
  );
}
