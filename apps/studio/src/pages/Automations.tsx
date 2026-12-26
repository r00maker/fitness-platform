import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { Notice, useToast } from "../components/ui";
import { Modal } from "../components/Modal";
import { AskFirst } from "./marketing/shared";
import { ReminderEditor } from "./ReminderEditor";
import type { AgentDefinition } from "@studio/shared";

/**
 * Automations (owners and admins), as in the preview: everything that runs by itself, in one list.
 *  - For clients: journeys (Marketing, on Growth and Signature). Opening one goes to its editor.
 *  - For your team: reminders that tell staff (never clients) about things like cover classes or
 *    quiet classes (AI workflows, on Signature). Set one up (when it runs, what it checks, who it
 *    tells, what it can see), switch it on or off, see what it would send right now, add one from a
 *    ready-made starter, or remove it.
 */
interface Item { id: string; for: "clients" | "team"; name: string; when: string; does: string; on: boolean; status: string; edit: { kind: "journey" | "team_reminder"; id: string } }
interface Sections { clients: { available: boolean; note?: string } | null; team: { available: boolean; note?: string; starters?: { key: string; title: string; pitch: string }[] } | null }
interface Starter { key: string; suggestedName: string; title: string; pitch: string; description: string; definition: AgentDefinition }
interface Agent { id: string; name: string; definition: AgentDefinition }
interface Preview { description: string; summary: string; messages: { to: string; role: string; title: string; body: string }[] }

const JOURNEY_STATUS: Record<string, string> = { live: "On", paused: "Paused", draft: "Draft" };

export function Automations() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [sections, setSections] = useState<Sections | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [preview, setPreview] = useState<{ name: string; p: Preview } | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; name: string; definition: AgentDefinition; starter?: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const load = useCallback(() => {
    api<{ items: Item[]; sections: Sections }>("GET", "/automations").then((r) => {
      setItems(r.items); setSections(r.sections); setErr(null);
      if (r.sections.team?.available) api<{ agents: Agent[] }>("GET", "/agents").then((a) => setAgents(a.agents), () => {});
    }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const run = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); say(msg); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  const showPreview = async (it: Item) => {
    const a = agents.find((x) => x.id === it.id);
    if (!a) return;
    try { setPreview({ name: it.name, p: await api<Preview>("POST", "/agents/preview", { name: a.name, definition: a.definition }) }); } catch (e) { say((e as ApiError).message); }
  };
  if (err) return <Notice kind="error" title="Automations didn't load">{err}</Notice>;
  if (!items || !sections) return <p className="loading">Loading…</p>;
  const group = (who: "clients" | "team") => items.filter((i) => i.for === who);
  return (
    <>
      <div className="pagehead"><div><h1>Automations</h1><p className="muted">Everything that runs by itself: journeys for clients, and reminders for your team.</p></div></div>
      {sections.clients && (
        <section className="card" aria-label="For clients" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <div><h2>For clients</h2><span className="muted">Journeys: messages and actions when clients do something, or stop doing it.</span></div>
            {sections.clients.available && <Link className="btn" to="/marketing">Journeys in Marketing</Link>}
          </div>
          {!sections.clients.available ? <Notice kind="info">{sections.clients.note}</Notice> : group("clients").length ? group("clients").map((it) => (
            <div key={it.id} className="aurow" aria-label={it.name}>
              <span className="aufor clients">For clients</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{it.name}</b><br /><span className="hint">When a client {it.when.charAt(0).toLowerCase() + it.when.slice(1)} · {it.does}</span></span>
              <span className={`tag ${it.on ? "ok" : it.status === "paused" ? "warn" : ""}`}>{JOURNEY_STATUS[it.status] ?? it.status}</span>
              <Link className="btn sm" to={`/marketing?open=${it.id}`}>Open</Link>
            </div>
          )) : <p className="muted">No journeys yet. Make one in Marketing, Journeys.</p>}
        </section>
      )}
      {sections.team && (
        <section className="card" aria-label="For your team" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <div><h2>For your team</h2><span className="muted">Reminders that tell staff, never clients, as push notifications and in the bell. They don't see client names, contact details, health notes or payments, and never change anything.</span></div>
            {sections.team.available && <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ New team reminder</button>}
          </div>
          {!sections.team.available ? <Notice kind="info">{sections.team.note}</Notice> : group("team").length ? group("team").map((it) => (
            <div key={it.id} className="aurow" aria-label={it.name}>
              <span className="aufor team">For your team</span>
              <span style={{ flex: 1, minWidth: 0 }}><b>{it.name}</b><br /><span className="hint">{it.does}</span></span>
              {removing === it.id
                ? <AskFirst title={`Remove “${it.name}”?`} yes="Remove reminder" busy={busy} onYes={() => { setRemoving(null); void run(() => api("DELETE", `/agents/${it.id}`), `“${it.name}” removed.`); }} onNo={() => setRemoving(null)}>It stops running. Messages it already sent stay where they are.</AskFirst>
                : <span className="row" style={{ flexWrap: "wrap" }}>
                  <label className="check"><input type="checkbox" aria-label={`${it.name} on`} checked={it.on} disabled={busy} onChange={(e) => void run(() => api("PATCH", `/agents/${it.id}`, { enabled: e.target.checked }), e.target.checked ? `“${it.name}” is on.` : `“${it.name}” is off.`)} /> On</label>
                  <button type="button" className="btn sm" onClick={() => { const a = agents.find((x) => x.id === it.id); if (a) setEditing({ id: a.id, name: a.name, definition: a.definition }); }}>Set up</button>
                  <button type="button" className="btn ghost sm" onClick={() => void showPreview(it)}>Preview</button>
                  <button type="button" className="btn ghost sm danger" onClick={() => setRemoving(it.id)}>Remove…</button>
                </span>}
            </div>
          )) : <p className="muted">No team reminders yet. Start from a ready-made one.</p>}
        </section>
      )}
      {adding && <NewReminder onClose={() => setAdding(false)} onPick={(st, nm) => { setAdding(false); setEditing({ id: null, name: nm, definition: st.definition, starter: st.key }); }} />}
      {editing && <ReminderEditor id={editing.id} name={editing.name} definition={editing.definition} starter={editing.starter} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); load(); }} />}
      {preview && (
        <Modal wide title={`What “${preview.name}” would send right now`} onClose={() => setPreview(null)} onSubmit={() => setPreview(null)} footer={<button type="submit" className="btn primary">Done</button>}>
          <span className="muted">{preview.p.description}</span>
          <div className="preview-terms"><h4>Right now</h4><span>{preview.p.summary}</span></div>
          {preview.p.messages.length ? preview.p.messages.map((m, i) => <div key={i} className="tcpush"><span className="ap" aria-hidden="true">{m.to.charAt(0)}</span><div><b>{m.title}</b><span>{m.body}</span><span className="hint">To {m.to} ({m.role})</span></div></div>)
            : <p className="muted">Nothing to send right now.</p>}
        </Modal>
      )}
      {toast}
    </>
  );
}

function NewReminder({ onClose, onPick }: { onClose(): void; onPick(s: Starter, name: string): void }) {
  const [starters, setStarters] = useState<Starter[] | null>(null);
  const [pick, setPick] = useState<Starter | null>(null);
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<{ starters: Starter[] }>("GET", "/agents/starters").then((r) => setStarters(r.starters), (e: ApiError) => setErr(e.message)); }, []);
  return (
    <Modal title="New team reminder" onClose={onClose} onSubmit={() => pick && name.trim() && onPick(pick, name.trim())} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={!pick || !name.trim()}>Next: set it up</button>
    </>}>
      {err && <Notice kind="error">{err}</Notice>}
      {!starters && !err && <p className="loading">Loading…</p>}
      <div className="startlist" role="radiogroup" aria-label="Start from">
        {starters?.map((s) => (
          <label key={s.key} className={`pickrow startpick${pick?.key === s.key ? " on" : ""}`}>
            <input type="radio" name="starter" checked={pick?.key === s.key} onChange={() => { setPick(s); if (!name || starters.some((x) => x.suggestedName === name)) setName(s.suggestedName); }} />
            <span><b>{s.title}</b><br /><span className="muted">{s.pitch}</span></span>
          </label>
        ))}
      </div>
      {pick && <label className="fld">Name it<input aria-label="Reminder name" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} /></label>}
      {pick && <span className="hint">{pick.description}. Next, adjust when it runs, what it checks and who it tells, and see what it would send.</span>}
    </Modal>
  );
}
