import { useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { clock } from "../lib/format";
import { Avatar, Notice } from "./ui";
import { useConfirm } from "./Confirm";
import { Modal } from "./Modal";

/**
 * Cover: an instructor asks for someone to take their class, and the studio's owners and admins
 * choose who is asked, approve whoever offers, or give the class straight to someone. Until the
 * class starts, they can change who covers or end cover (the usual instructor is back).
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

function WhoPicker({ o, multi, picked, onToggle }: { o: Options; multi: boolean; picked: Set<string>; onToggle(id: string): void }) {
  return (
    <fieldset className="plainset picklist">
      <legend className="sr">{multi ? "Who to ask" : "Who covers"}</legend>
      {o.options.map((x) => (
        <label key={x.id} className="pickrow who">
          <input type={multi ? "checkbox" : "radio"} name={multi ? undefined : "coverWho"} checked={picked.has(x.id)} onChange={() => onToggle(x.id)} />
          <Avatar name={x.name} size="xs" />
          <span className="txt"><b>{x.name}</b></span>
          <OptionTags o={x} />
        </label>
      ))}
    </fieldset>
  );
}

/**
 * An owner or admin arranging cover from a class: assign someone now (the class is theirs straight
 * away), or ask instructors first and approve whoever offers on Cover requests.
 */
export function ArrangeCover({ c, onClose, onDone }: { c: CoverClass; onClose(): void; onDone(msg: string): void }) {
  const [o, err] = useOptions(c.id);
  const [mode, setMode] = useState<"assign" | "ask">("assign");
  const [who, setWho] = useState<string | null>(null);
  const [asked, setAsked] = useState<Set<string> | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  useEffect(() => { if (o && !asked) setAsked(new Set(o.suggested)); }, [o, asked]);
  const toggle = (id: string) => setAsked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const save = () => {
    if (mode === "assign") {
      const person = o?.options.find((x) => x.id === who);
      if (!person) { setProblem("Choose who covers."); return; }
      setProblem(null);
      void confirm.run((ack) => api("POST", `/sessions/${c.id}/cover`, { instructorId: person.id, acknowledge: ack }), () => onDone(`${person.name} is covering. They, the usual instructor and booked clients have been told.`));
      return;
    }
    const ids = [...(asked ?? [])];
    if (!ids.length) { setProblem("Choose at least one instructor to ask."); return; }
    setProblem(null);
    const names = o!.options.filter((x) => ids.includes(x.id)).map((x) => x.name.split(" ")[0]);
    const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "the instructors you chose");
    void confirm.run(() => api("POST", "/substitute-requests", { sessionId: c.id, invitedInstructorIds: ids, reason: note.trim() || undefined }), () => onDone(`Cover request sent to ${list} by email and push.`));
  };
  return (
    <Modal title="Arrange cover" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !o?.options.length}>{mode === "assign" ? "Assign cover" : "Send request"}</button>
    </>}>
      <span className="hint">{what(c)}</span>
      <div className="seg" role="group" aria-label="How to arrange cover">
        <button type="button" aria-pressed={mode === "assign"} onClick={() => { setMode("assign"); setProblem(null); }}>Assign someone now</button>
        <button type="button" aria-pressed={mode === "ask"} onClick={() => { setMode("ask"); setProblem(null); }}>Ask instructors first</button>
      </div>
      <span className="hint">{mode === "assign"
        ? "The class is theirs straight away. They, the usual instructor and booked clients are told."
        : `They're asked by email and push, and you approve whoever offers on Cover requests. ${o?.hasTeachingList ? "Ticked: the instructors who teach this class, minus anyone busy then." : "Ticked: everyone free then."}`}</span>
      {err && <Notice kind="error">{err}</Notice>}
      {!o && !err && <span className="muted">Loading…</span>}
      {o && !o.options.length && <Notice kind="info">There's no other instructor. Add instructors under Team.</Notice>}
      {o && o.options.length > 0 && (mode === "assign"
        ? <WhoPicker key="assign" o={o} multi={false} picked={new Set(who ? [who] : [])} onToggle={setWho} />
        : asked && <WhoPicker key="ask" o={o} multi picked={asked} onToggle={toggle} />)}
      {mode === "ask" && (
        <label className="fld"><span>Note for instructors <span className="hint">(optional)</span></span>
          <textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Class is mostly beginners" />
        </label>
      )}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

/** Who's covering a class, and for whom. */
export interface Covering { name: string; forName: string }

/**
 * An owner or admin giving a class straight to someone: one that already has a cover request, or
 * (with `covering`) changing who covers it.
 */
export function AssignCover({ c, covering, onClose, onDone }: { c: CoverClass; covering?: Covering; onClose(): void; onDone(msg: string): void }) {
  const [o, err] = useOptions(c.id);
  const [pick, setPick] = useState("");
  const confirm = useConfirm();
  const save = () => {
    const who = o?.options.find((x) => x.id === pick);
    if (!who) return;
    void confirm.run(
      (ack) => api("POST", `/sessions/${c.id}/cover`, { instructorId: pick, acknowledge: ack }),
      () => onDone(covering ? `${who.name} is covering instead of ${covering.name}. They, ${first(covering.name)} and booked clients have been told.` : `${who.name} is covering. They, the usual instructor and booked clients have been told.`),
    );
  };
  return (
    <Modal title={covering ? "Change cover" : "Assign cover"} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !pick}>{covering ? "Change cover" : "Assign"}</button>
    </>}>
      <span className="hint">{what(c)}. {covering
        ? `${covering.name} is covering for ${covering.forName}. Choose who covers instead; the class is theirs straight away. To give it back to ${first(covering.forName)}, use End cover.`
        : "The class is theirs straight away; anyone else who was asked is told it's sorted."}</span>
      {err && <Notice kind="error">{err}</Notice>}
      {!o && !err && <span className="muted">Loading…</span>}
      {o && !o.options.length && <Notice kind="info">There's no other instructor. Add instructors under Team.</Notice>}
      {o && o.options.length > 0 && <WhoPicker o={o} multi={false} picked={new Set(pick ? [pick] : [])} onToggle={setPick} />}
      {confirm.node}
    </Modal>
  );
}

/** An owner or admin ending cover before the class: the usual instructor teaches it again. */
export function EndCover({ c, covering, onClose, onDone }: { c: CoverClass; covering: Covering; onClose(): void; onDone(msg: string): void }) {
  const confirm = useConfirm();
  const save = () => void confirm.run(
    (ack) => api("POST", `/sessions/${c.id}/cover/end`, { acknowledge: ack }),
    () => onDone(`Cover ended. ${covering.forName} is teaching again; they, ${first(covering.name)} and booked clients have been told.`),
  );
  return (
    <Modal title="End cover?" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep cover</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>End cover</button>
    </>}>
      <span className="hint">{what(c)}</span>
      <p><b>{covering.forName}</b> teaches this class again, instead of {covering.name}. {first(covering.forName)}, {first(covering.name)} and booked clients are told by email and push.</p>
      {confirm.node}
    </Modal>
  );
}

const first = (name: string) => name.split(" ")[0];
