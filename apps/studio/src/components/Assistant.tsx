import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { useSession } from "../lib/session";
import { useConfirm } from "./Confirm";

/**
 * Ask (the support assistant) and the bell (messages from the studio's reminder agents), as in
 * the preview. Ask is a button at the bottom right that opens a chat; it sees only what the
 * person's role can see, and never handles payments. Offers to book, cancel or add to a waitlist
 * come as cards to Confirm or turn down. The bell lists what agents have sent this person, and
 * lets them mute an agent.
 */

// --- The bell -------------------------------------------------------------------------------
interface AgentMsg { id: string; agentId: string; title: string; body: string; link: { screen?: string; sessionId?: string; date?: string } | null; read: boolean; at: string }
/** Where tapping a message goes: one class, or that day on the schedule. */
const hrefOf = (l: AgentMsg["link"]) => (!l ? null : l.screen === "class" && l.sessionId ? `/classes/${l.sessionId}` : l.screen === "schedule" ? `/schedule?view=day${l.date ? `&date=${l.date}` : ""}` : null);
interface MyAgent { id: string; name: string; job?: string; jobLabel?: string; muted: boolean }

/** What agents have sent me (checked every couple of minutes), shared by the two bells. */
export function useAgentMessages(enabled: boolean) {
  const [msgs, setMsgs] = useState<AgentMsg[] | null>(null);
  const [agents, setAgents] = useState<MyAgent[]>([]);
  const load = useCallback(() => {
    api<{ unread: number; messages: AgentMsg[] }>("GET", "/me/agent-messages").then((r) => setMsgs(r.messages), () => setMsgs(null));
    api<{ agents: MyAgent[] }>("GET", "/me/agents").then((r) => setAgents(r.agents), () => setAgents([]));
  }, []);
  useEffect(() => {
    if (!enabled) { setMsgs(null); return; }
    load();
    const t = setInterval(load, 120_000);
    return () => clearInterval(t);
  }, [enabled, load]);
  const markRead = useCallback(() => {
    setMsgs((m) => (m && m.some((x) => !x.read) ? (void api("POST", "/me/agent-messages/read", {}).catch(() => {}), m.map((x) => ({ ...x, read: true }))) : m));
  }, []);
  const toggleMute = async (a: MyAgent) => {
    await api(a.muted ? "DELETE" : "POST", `/me/agents/${a.id}/mute`, {});
    setAgents((list) => list.map((x) => (x.id === a.id ? { ...x, muted: !x.muted } : x)));
  };
  return { msgs, agents, markRead, toggleMute };
}

const BELL = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></svg>;
const ago = (iso: string) => {
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
};

export function Bell({ feed }: { feed: ReturnType<typeof useAgentMessages> }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const { msgs, agents, markRead, toggleMute } = feed;
  // Close when tapping elsewhere or pressing Escape; what was shown counts as read.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) { setOpen(false); markRead(); } };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); markRead(); } };
    document.addEventListener("mousedown", away); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open, markRead]);
  if (!msgs) return null;
  const unread = msgs.filter((m) => !m.read).length;
  return (
    <div className="agchrome" ref={box}>
      <button type="button" className="iconbtn bell" aria-haspopup="dialog" aria-expanded={open} aria-label={`Messages from agents${unread ? `, ${unread} new` : ""}`} onClick={() => { if (open) markRead(); setOpen(!open); }}>
        {BELL}{unread > 0 && <span className="bdot">{unread}</span>}
      </button>
      {open && (
        <div className="bellpanel" role="dialog" aria-label="Messages from agents">
          <h3>From your agents</h3>
          {msgs.length ? (
            <ul className="agmsgs">{msgs.map((m) => (
              <li key={m.id}>
                {hrefOf(m.link) ? <Link to={hrefOf(m.link)!} className={m.read ? "" : "new"} onClick={() => { setOpen(false); markRead(); }}><Msg m={m} /></Link>
                  : <div className={`agmsg ${m.read ? "" : "new"}`}><Msg m={m} /></div>}
              </li>
            ))}</ul>
          ) : <p className="muted" style={{ margin: 0, fontSize: 13 }}>Nothing yet. Agents your studio sets up will remind you here and on your phone.</p>}
          {agents.length > 0 && (
            <div className="agmutes"><span className="muted" style={{ fontSize: 12 }}>Agents that can message you</span>
              {agents.map((a) => (
                <div key={a.id} className="row" style={{ justifyContent: "space-between", gap: 8, fontSize: 13 }}>
                  <span>{a.name}{a.jobLabel ? <span className="muted"> · {a.jobLabel}</span> : null}</span>
                  <button type="button" className="tagbtn" onClick={() => void toggleMute(a)}>{a.muted ? "Turn on" : "Mute"}</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
const Msg = ({ m }: { m: AgentMsg }) => (
  <><span className="agav sm" style={{ ["--h" as string]: [...m.title].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360 }} aria-hidden="true">{m.title[0]}</span>
    <span><b>{m.title}</b> <span className="muted">· {ago(m.at)}</span><br />{m.body}</span></>
);

// --- Ask --------------------------------------------------------------------------------------
interface Action { id: string; summary: string; status: "proposed" | "done" | "declined" | "expired" }
interface Line { who: "me" | "bot"; text: string; actions?: Action[] }

/** A reply's text as paragraphs and bullet lists (the assistant writes plain text with simple lists). */
function Rich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { out.push(<ul key={`l${out.length}`}>{list.map((x, i) => <li key={i}>{bold(x)}</li>)}</ul>); list = []; } };
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    const item = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (item) { list.push(item[1]!); continue; }
    flush();
    if (line) out.push(<p key={`p${out.length}`}>{bold(line)}</p>);
  }
  flush();
  return <>{out}</>;
}
const bold = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((p, i) => (p.startsWith("**") && p.endsWith("**") ? <b key={i}>{p.slice(2, -2)}</b> : p));

const ASK_ICON = <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 18l-1 3 3.5-1.5A8 8 0 1 0 5 18z" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.3 2.4c-.5.2-.8.6-.8 1.1v.5M12 16.5h.01" /></svg>;
const SUGGEST: Record<string, string[]> = {
  owner: ["How do I arrange cover for a class?", "Why can't a client be booked into a class?", "How do I add a closure for a public holiday?"],
  admin: ["How do I arrange cover for a class?", "Why can't a client be booked into a class?", "How do I add a closure for a public holiday?"],
  front_desk: ["Why can't a client be booked into a class?", "How do I mark a paper waiver as done?", "How do I move someone to another class?"],
  instructor: ["How do I ask for cover?", "How do I check people in?", "Where do I see my pay?"],
};

/** The Ask button and chat. Hidden when the studio has the assistant off for this role. */
export function Ask() {
  const { studio } = useSession();
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const confirm = useConfirm();
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const manager = studio?.role === "owner" || studio?.role === "admin";
  // Only show Ask when the studio has it on for this person's role.
  useEffect(() => { api("GET", "/assistant/chats").then(() => setAllowed(true), () => setAllowed(false)); }, [studio?.id]);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines, busy]);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); }, [open]);
  if (!allowed) return null;
  const send = async (q: string) => {
    const question = q.trim();
    if (!question || busy) return;
    setText("");
    setLines((l) => [...l, { who: "me", text: question }]);
    setBusy(true);
    try {
      const r = await api<{ chatId: string; reply: string; actions: Action[]; usage: { leftThisMonth: number; topUpsLeft: number } }>("POST", "/assistant/ask", { text: question, ...(chatId ? { chatId } : {}) });
      setChatId(r.chatId);
      setLines((l) => [...l, { who: "bot", text: r.reply, actions: r.actions }]);
      setLeft(r.usage.leftThisMonth + r.usage.topUpsLeft);
    } catch (e) {
      const ae = e as ApiError;
      setLines((l) => [...l, { who: "bot", text: ae.message }]);
      if (ae.code === "chat_too_long") setChatId(null);
    } finally { setBusy(false); }
  };
  const setAction = (id: string, status: Action["status"]) => setLines((l) => l.map((x) => ({ ...x, actions: x.actions?.map((a) => (a.id === id ? { ...a, status } : a)) })));
  const yes = (a: Action) => {
    void confirm.run((ack) => api("POST", `/assistant/actions/${a.id}/confirm`, { acknowledge: ack }), () => { setAction(a.id, "done"); setLines((l) => [...l, { who: "bot", text: `Done: ${a.summary}.` }]); });
  };
  const no = async (a: Action) => {
    try { await api("POST", `/assistant/actions/${a.id}/decline`, {}); setAction(a.id, "declined"); setLines((l) => [...l, { who: "bot", text: "No problem, I've left it." }]); }
    catch (e) { setLines((l) => [...l, { who: "bot", text: (e as ApiError).message }]); }
  };
  if (!open) return <button type="button" className="askbtn" onClick={() => setOpen(true)} aria-label="Ask the assistant">{ASK_ICON}<span>Ask</span></button>;
  return (
    <section className="askpanel" role="dialog" aria-label="Assistant">
      <header>
        <div><b>Assistant</b><span className="muted">Sees only what your role can see. Never handles payments.</span></div>
        <span className="row" style={{ gap: 4 }}>
          {lines.length > 0 && <button type="button" className="linkbtn" style={{ fontSize: 12.5 }} onClick={() => { setLines([]); setChatId(null); }}>New chat</button>}
          <button type="button" className="iconbtn" aria-label="Close assistant" onClick={() => setOpen(false)}>✕</button>
        </span>
      </header>
      <div className="askmsgs" aria-live="polite">
        {!lines.length && <div className="askhi"><p>Hi! Ask me how to do something in the app, or why something isn't working, like why a client can't be booked in.</p></div>}
        {lines.map((m, i) => (
          <div key={i} className={`askmsg ${m.who}`}>
            {m.who === "me" ? m.text : <Rich text={m.text} />}
            {m.actions?.map((a) => (
              <div key={a.id} className={`askact ${a.status}`}>
                <b>{a.summary}</b>
                {a.status === "proposed" ? (
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn primary sm" disabled={confirm.busy} onClick={() => yes(a)}>Confirm</button>
                    <button type="button" className="btn ghost sm" onClick={() => void no(a)}>No thanks</button>
                  </div>
                ) : <span className="muted">{a.status === "done" ? "✓ Done" : "Not done"}</span>}
              </div>
            ))}
          </div>
        ))}
        {busy && <div className="askmsg bot typing" aria-label="Thinking"><span /><span /><span /></div>}
        <div ref={end} />
      </div>
      {confirm.node}
      {lines.length < 2 && !busy && (
        <div className="asksugg">{(SUGGEST[studio?.role ?? "admin"] ?? SUGGEST.admin!).map((s) => <button key={s} type="button" onClick={() => void send(s)}>{s}</button>)}</div>
      )}
      <form className="askform" onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <input ref={input} aria-label="Your question" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask a question…" autoComplete="off" />
        <button type="submit" className="btn primary" disabled={busy || !text.trim()}>Send</button>
      </form>
      {manager && left !== null && <div className="askfoot">{left} AI {left === 1 ? "credit" : "credits"} left this month. Each answer uses 1.</div>}
    </section>
  );
}
