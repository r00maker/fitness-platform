import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { clock, plural } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { Modal } from "../components/Modal";
import { useConfirm } from "../components/Confirm";
import { AC_HOURS, LENGTHS, TimePick, lengthText } from "../components/ClassForm";
import type { ClassType } from "./ClassTypes";

/**
 * Templates (owners and admins), as in the preview: saved class details. Picking one when adding a
 * class fills in everything here, including the length. Click a row to edit it; deleting one asks
 * first (classes made from it keep their details).
 */
interface Template {
  id: string; name: string; classTypeId: string; locationId: string; roomId: string | null; instructorId: string | null; capacity: number; durationMinutes: number;
  startTime: string | null; waitlistEnabled: boolean; classpassEnabled: boolean; classpassSpots: number | null; autoCancelHours: number | null; autoCancelMin: number | null;
}
interface Loc { id: string; name: string }
interface Room { id: string; name: string; locationId: string; capacity: number | null }
interface Person { id: string; firstName: string; lastName: string; role: string }
const nameOf = (p: Person) => `${p.firstName} ${p.lastName}`.trim();

export function Templates() {
  const [list, setList] = useState<Template[] | null>(null);
  const [types, setTypes] = useState<ClassType[]>([]);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ t?: Template } | null>(null);
  const [toast, say] = useToast();
  const load = useCallback(() => {
    Promise.all([api<Template[]>("GET", "/templates"), api<ClassType[]>("GET", "/class-types"), api<Loc[]>("GET", "/locations"), api<Room[]>("GET", "/rooms"), api<Person[]>("GET", "/staff")])
      .then(([t, ct, l, r, s]) => { setList(t); setTypes(ct); setLocs(l); setRooms(r); setPeople(s.filter((x) => x.role !== "front_desk")); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <Notice kind="error" title="Templates didn't load">{err}</Notice>;
  if (!list) return <p className="loading">Loading…</p>;
  const ref = { types, locs, rooms, people };
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Templates</h1>
          <p className="muted">Saved class details. Pick one when adding a class and everything here is filled in, including the length.</p>
        </div>
        <button type="button" className="btn primary" disabled={!types.length || !locs.length} onClick={() => setEdit({})}>New template</button>
      </div>
      <div className="tblwrap">
        <table className="tbl cards">
          <thead><tr><th>Template</th><th>Class</th><th>Length</th><th>Usual start</th><th>Room</th><th>Instructor</th><th className="num">Spots</th></tr></thead>
          <tbody>
            {list.map((t) => {
              const type = types.find((x) => x.id === t.classTypeId);
              const room = rooms.find((r) => r.id === t.roomId);
              const who = people.find((p) => p.id === t.instructorId);
              return (
                <tr key={t.id} className="click" tabIndex={0} aria-label={`Edit ${t.name}`} onClick={() => setEdit({ t })} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setEdit({ t }); } }}>
                  <td><b>{t.name}</b></td>
                  <td><div className="cellp">{type && <span className="sw" style={{ background: type.color }} />}{type?.name ?? "Deleted class"}</div></td>
                  <td data-label="Length">{lengthText(t.durationMinutes)}</td>
                  <td data-label="Starts">{t.startTime ? clock(t.startTime.slice(0, 5)) : <span className="muted">Any time</span>}</td>
                  <td data-label="Room">{room?.name ?? `No room · ${locs.find((l) => l.id === t.locationId)?.name ?? ""}`}</td>
                  <td>{who ? <div className="cellp"><Avatar name={nameOf(who)} size="xs" />{nameOf(who)}</div> : <span className="muted">TBC</span>}</td>
                  <td className="num" data-label="Spots">{t.capacity}</td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={7} className="empty">No templates yet. Save the details of a class you run often to add it in a couple of clicks.</td></tr>}
          </tbody>
        </table>
      </div>
      {edit && <TemplateForm t={edit.t} ref_={ref} onClose={() => setEdit(null)} onDone={(m) => { setEdit(null); say(m); load(); }} />}
      {toast}
    </>
  );
}

function TemplateForm({ t, ref_, onClose, onDone }: { t?: Template; ref_: { types: ClassType[]; locs: Loc[]; rooms: Room[]; people: Person[] }; onClose(): void; onDone(m: string): void }) {
  const { types, locs, rooms, people } = ref_;
  const firstRoom = rooms.find((r) => r.locationId === locs[0]?.id);
  const [name, setName] = useState(t?.name ?? "");
  const [typeId, setTypeId] = useState(t?.classTypeId ?? types.find((x) => x.kind === "class")?.id ?? types[0]?.id ?? "");
  const [len, setLen] = useState(t?.durationMinutes ?? types.find((x) => x.id === typeId)?.defaultDurationMinutes ?? 50);
  const [hasStart, setHasStart] = useState(t ? !!t.startTime : true);
  const [start, setStart] = useState(t?.startTime?.slice(0, 5) ?? "09:00");
  const [place, setPlace] = useState(t ? (t.roomId ? `room:${t.roomId}` : `loc:${t.locationId}`) : firstRoom ? `room:${firstRoom.id}` : `loc:${locs[0]?.id ?? ""}`);
  const [instr, setInstr] = useState(t?.instructorId ?? "");
  const [cap, setCap] = useState(String(t?.capacity ?? 12));
  const [wl, setWl] = useState(t?.waitlistEnabled ?? true);
  const [cpOn, setCpOn] = useState(t?.classpassEnabled ?? false);
  const [cpSpots, setCpSpots] = useState(String(t?.classpassSpots ?? 3));
  const [ac, setAc] = useState<{ hoursBefore: number; minBookings: number } | null>(t?.autoCancelHours ? { hoursBefore: t.autoCancelHours, minBookings: t.autoCancelMin ?? 1 } : null);
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const confirm = useConfirm();
  const type = types.find((x) => x.id === typeId);
  const appt = type?.kind === "appointment";
  const room = place.startsWith("room:") ? rooms.find((r) => `room:${r.id}` === place) : undefined;
  const locationId = room?.locationId ?? place.slice(4);
  const capN = Math.max(1, Number(cap) || 1);
  const lengths = [...new Set([...LENGTHS, len])].sort((a, b) => a - b);
  const save = () => {
    if (!name.trim()) { setProblem("Give the template a name."); return; }
    if (room?.capacity && capN > room.capacity) { setProblem(`${room.name} holds up to ${room.capacity} people.`); return; }
    if (ac && ac.minBookings > capN) { setProblem(`The minimum can be at most ${capN}, the number of spots.`); return; }
    setProblem(null);
    const body = {
      name: name.trim(), classTypeId: typeId, locationId, roomId: room?.id ?? null, instructorId: instr || null, capacity: capN, durationMinutes: len,
      startTime: hasStart ? start : null, waitlistEnabled: appt ? false : wl,
      classpassEnabled: appt ? false : cpOn, classpassSpots: !appt && cpOn ? Math.max(1, Number(cpSpots) || 1) : null, autoCancel: appt ? null : ac,
    };
    void confirm.run(() => api(t ? "PATCH" : "POST", t ? `/templates/${t.id}` : "/templates", body), () => onDone(t ? "Template saved." : "Template created. You'll find it under + New class."));
  };
  const remove = async (ack: string[] = []) => {
    try { await api("DELETE", `/templates/${t!.id}`, { acknowledge: ack }); onDone(`${t!.name} deleted.`); }
    catch (e) { const err = e as ApiError; if (err.needsConfirmation && err.details.flags?.length) setAsking(err.details.flags.map((f) => f.message).join(" ")); else setProblem(err.message); }
  };
  return (
    <Modal title={t ? "Edit template" : "New template"} wide onClose={onClose} onSubmit={save} footer={<>
      {t && <button type="button" className="btn ghost danger" style={{ marginRight: "auto" }} onClick={() => void remove()}>Delete template</button>}
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>{t ? "Save template" : "Create template"}</button>
    </>}>
      {asking && (
        <Notice kind="warn" title={`Delete ${t?.name}?`}>
          {asking}
          <span className="row" style={{ marginTop: 6 }}><button type="button" className="btn danger sm" onClick={() => void remove(["delete_template"])}>Delete template</button><button type="button" className="btn sm" onClick={() => setAsking(null)}>Keep it</button></span>
        </Notice>
      )}
      <div className="formgrid">
        <label className="fld full">Template name<input aria-label="Template name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Reformer – 50 min" /><span className="hint">Only your team sees this. Include the length so it's easy to pick the right one.</span></label>
        <label className="fld">Class
          <select aria-label="Class" value={typeId} onChange={(e) => { setTypeId(e.target.value); const d = types.find((x) => x.id === e.target.value)?.defaultDurationMinutes; if (d && !t) setLen(d); }}>
            {types.map((x) => <option key={x.id} value={x.id}>{x.name}{x.kind === "appointment" ? " (appointment)" : ""}</option>)}
          </select>
        </label>
        <label className="fld">Length<select aria-label="Length" value={len} onChange={(e) => setLen(Number(e.target.value))}>{lengths.map((d) => <option key={d} value={d}>{lengthText(d)}</option>)}</select></label>
        <div className="fld"><span>Usual start</span>
          <span className="row">
            <label className="check"><input type="checkbox" checked={hasStart} onChange={(e) => setHasStart(e.target.checked)} /> At</label>
            {hasStart ? <TimePick id="tplStart" label="Usual start time" value={start} onChange={setStart} /> : <span className="muted">Any time</span>}
          </span>
        </div>
        <label className="fld">Room
          <select aria-label="Room" value={place} onChange={(e) => setPlace(e.target.value)}>
            {locs.map((l) => (
              <optgroup key={l.id} label={l.name}>
                {rooms.filter((r) => r.locationId === l.id).map((r) => <option key={r.id} value={`room:${r.id}`}>{r.name}{r.capacity ? ` (holds ${r.capacity})` : ""}</option>)}
                <option value={`loc:${l.id}`}>No room: anywhere at {l.name}</option>
              </optgroup>
            ))}
          </select>
        </label>
        <label className="fld">Instructor
          <select aria-label="Instructor" value={instr} onChange={(e) => setInstr(e.target.value)}>
            <option value="">TBC</option>
            {people.map((p) => <option key={p.id} value={p.id}>{nameOf(p)}</option>)}
          </select>
        </label>
        <label className="fld">{appt ? "Spots" : "Spots available"}<input aria-label={appt ? "Spots" : "Spots available"} type="number" inputMode="numeric" min={1} max={1000} value={cap} onChange={(e) => setCap(e.target.value)} /></label>
        {!appt && <div className="fld"><span>Waitlist</span><label className="check"><input type="checkbox" checked={wl} onChange={(e) => setWl(e.target.checked)} /> Allow waitlist</label></div>}
      </div>
      {appt ? <span className="hint">Appointments don't take ClassPass and aren't cancelled automatically: you book people into them.</span> : <>
        <div className="box">
          <label className="check"><input type="checkbox" checked={cpOn} onChange={(e) => setCpOn(e.target.checked)} /> Take ClassPass bookings</label>
          {cpOn && <label className="inline">Spots for ClassPass <input aria-label="Spots for ClassPass" type="number" inputMode="numeric" min={1} max={capN} value={cpSpots} onChange={(e) => setCpSpots(e.target.value)} /> <span className="muted">of {capN}</span></label>}
        </div>
        <div className="box">
          <label className="check"><input type="checkbox" checked={!!ac} onChange={(e) => setAc(e.target.checked ? { hoursBefore: 12, minBookings: Math.min(3, capN) } : null)} /> Cancel automatically if not enough people book</label>
          {ac && <>
            <span className="inline">If fewer than <input type="number" inputMode="numeric" aria-label="Fewest people" min={1} max={capN} value={ac.minBookings} onChange={(e) => setAc({ ...ac, minBookings: Math.max(1, Number(e.target.value) || 1) })} /> are booked
              <select aria-label="How long before" value={ac.hoursBefore} onChange={(e) => setAc({ ...ac, hoursBefore: Number(e.target.value) })}>{AC_HOURS.map((h) => <option key={h} value={h}>{plural(h, "hour")}</option>)}</select> before it starts</span>
          </>}
        </div>
      </>}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
