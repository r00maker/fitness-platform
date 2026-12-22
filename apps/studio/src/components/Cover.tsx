import { useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { clock } from "../lib/format";
import { Avatar, Notice } from "./ui";
import { useConfirm } from "./Confirm";
import { Modal } from "./Modal";

/**
 * Cover: an instructor asks for someone to take their class, and the studio's owners and admins
 * choose who is asked, approve whoever offers, or give the class straight to someone.
 * The API decides who may do what and asks before anything unusual (someone already teaching then).
 */

/** The class a cover screen is about. */
export interface CoverClass { id: string; className: string; displayDate: string; localTime: string }
interface Option { id: string; name: string; onTeachingList: boolean; busy: boolean }
interface Options { hasTeachingList: boolean; options: Option[]; suggested: string[] }

const what = (c: CoverClass) => `${c.className} · ${c.displayDate} at ${clock(c.localTime)}`;

/** An instructor asking for cover on their own class. Their studio's admin arranges who covers. */
export function AskForCover({ c, onClose, onDone }: { c: CoverClass; onClose(): void; onDone(msg: string): void }) {
  const [reason, setReason] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(() => api("POST", "/substitute-requests", { sessionId: c.id, reason: reason.trim() || undefined }), () => onDone("Cover requested. Your admin will arrange who covers, and you'll be told by email and push."));
  return (
    <Modal title="Ask for cover" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Send request</button>
    </>}>
      <span className="hint">{what(c)}</span>
      <Notice kind="info" title="Your admin arranges who covers">Your request goes to the instructors who teach this class, and your admin is told. You'll get an email and push once it's sorted.</Notice>
      <label className="fld"><span>Reason or note <span className="hint">(optional)</span></span>
        <textarea maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Physio appointment" />
      </label>
      {confirm.node}
    </Modal>
  );
}

function useOptions(sessionId: string) {
  const [o, setO] = useState<Options | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Options>("GET", `/sessions/${sessionId}/cover-options`).then(setO, (e: ApiError) => setErr(e.message)); }, [sessionId]);
  return [o, err] as const;
}

function OptionTags({ o }: { o: Option }) {
  return <>{o.onTeachingList && <span className="tag">Teaches this class</span>}{o.busy && <span className="tag warn">Busy then</span>}</>;
}

/** An owner or admin asking instructors to cover a class: who's asked starts from the class's teaching list, minus anyone busy. */
export function ArrangeCover({ c, onClose, onDone }: { c: CoverClass; onClose(): void; onDone(msg: string): void }) {
  const [o, err] = useOptions(c.id);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  useEffect(() => { if (o && !picked) setPicked(new Set(o.suggested)); }, [o, picked]);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = () => {
    const ids = [...(picked ?? [])];
    if (!ids.length) { setProblem("Choose at least one instructor to ask."); return; }
    setProblem(null);
    const names = o!.options.filter((x) => ids.includes(x.id)).map((x) => x.name.split(" ")[0]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
    void confirm.run(() => api("POST", "/substitute-requests", { sessionId: c.id, invitedInstructorIds: ids, reason: note.trim() || undefined }), () => onDone(`Cover request sent to ${list} by email and push.`));
  };
  return (
    <Modal title="Arrange cover" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !o?.options.length}>Send request</button>
    </>}>
      <span className="hint">{what(c)}. {o?.hasTeachingList ? "Ticked: the instructors who teach this class, minus anyone busy then." : "Ticked: everyone free then."}</span>
      {err && <Notice kind="error">{err}</Notice>}
      {!o && !err && <span className="muted">Loading…</span>}
      {o && !o.options.length && <Notice kind="info">There's no other instructor to ask. Add instructors under Team.</Notice>}
      {o && picked && o.options.length > 0 && (
        <fieldset className="plainset picklist">
          <legend className="sr">Who to ask</legend>
          {o.options.map((x) => (
            <label key={x.id} className="pickrow who">
              <input type="checkbox" checked={picked.has(x.id)} onChange={() => toggle(x.id)} />
              <Avatar name={x.name} size="xs" />
              <span className="txt"><b>{x.name}</b></span>
              <OptionTags o={x} />
            </label>
          ))}
        </fieldset>
      )}
      <label className="fld"><span>Note for instructors <span className="hint">(optional)</span></span>
        <textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Class is mostly beginners" />
      </label>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

/** An owner or admin giving the class straight to someone, without waiting for replies. */
export function AssignCover({ c, requestId, onClose, onDone }: { c: CoverClass; requestId: string; onClose(): void; onDone(msg: string): void }) {
  const [o, err] = useOptions(c.id);
  const [pick, setPick] = useState("");
  const confirm = useConfirm();
  const save = () => {
    const who = o?.options.find((x) => x.id === pick);
    if (!who) return;
    void confirm.run((ack) => api("POST", `/substitute-requests/${requestId}/assign`, { instructorId: pick, acknowledge: ack }), () => onDone(`${who.name} is covering. They, the instructor and booked clients have been told.`));
  };
  return (
    <Modal title="Assign cover" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !pick}>Assign</button>
    </>}>
      <span className="hint">{what(c)}. The class is theirs straight away; anyone else who was asked is told it's sorted.</span>
      {err && <Notice kind="error">{err}</Notice>}
      {!o && !err && <span className="muted">Loading…</span>}
      {o && (
        <fieldset className="plainset picklist">
          <legend className="sr">Who covers</legend>
          {o.options.map((x) => (
            <label key={x.id} className="pickrow who">
              <input type="radio" name="assign" value={x.id} checked={pick === x.id} onChange={() => setPick(x.id)} />
              <Avatar name={x.name} size="xs" />
              <span className="txt"><b>{x.name}</b></span>
              <OptionTags o={x} />
            </label>
          ))}
        </fieldset>
      )}
      {confirm.node}
    </Modal>
  );
}
