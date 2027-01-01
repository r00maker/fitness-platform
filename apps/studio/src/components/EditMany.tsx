import { useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { addDays, clock, plural, shortDay } from "../lib/format";
import { Modal } from "./Modal";
import { useConfirm } from "./Confirm";
import { LENGTHS, TimePick, lengthText } from "./ClassForm";

/**
 * Edit many (owners and admins), as in the preview: change or cancel several classes at once.
 * Step 1, which classes: the ones picked on the calendar, or a filter (when, class or appointment,
 * class types, instructors, location, start time, days), with a live count from the API. Step 2,
 * what to change: everything starts at "Keep as is". The API asks about clashes, rooms that are too
 * small and people affected before anything changes, and tells booked clients.
 */
export interface Picked { id: string; booked: number; label: string }
interface Type { id: string; name: string; color: string; kind: string }
interface Loc { id: string; name: string }
interface Room { id: string; name: string; locationId: string; capacity: number | null }
interface Person { id: string; firstName: string; lastName: string; role: string }
interface Preview { count: number; withBookings: number; clientsBooked: number; sample: { id: string; className?: string; displayDate?: string; localTime?: string; booked: number }[]; text: string }

const KEEP = "__keep";
const PRESETS: [number, string][] = [[28, "Next 4 weeks"], [91, "Next 3 months"], [182, "Next 6 months"], [365, "Next 12 months"]];
const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
const toMin = (hm: string) => { const [h, m] = hm.split(":").map(Number) as [number, number]; return h * 60 + m; };

export function EditMany({ today, picked, onPick, onClose, onDone }: {
  today: string; picked: Picked[]; onPick(): void; onClose(): void; onDone(msg: string): void;
}) {
  const [step, setStep] = useState<1 | 2 | "cancel">(1);
  const [source, setSource] = useState<"filter" | "picked">(picked.length ? "picked" : "filter");
  // Which classes
  const [preset, setPreset] = useState<number | "custom">(91);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(addDays(today, 91));
  const [kind, setKind] = useState<"class" | "appointment" | "all">("class");
  const [typeIds, setTypeIds] = useState<string[]>([]);
  const [instrIds, setInstrIds] = useState<(string | null)[]>([]);
  const [loc, setLoc] = useState("");
  const [time, setTime] = useState("");
  const [days, setDays] = useState<number[]>([]);
  const [prev, setPrev] = useState<Preview | null>(null);
  const [prevErr, setPrevErr] = useState<string | null>(null);
  // What to change
  const [cType, setCType] = useState(KEEP);
  const [cInstr, setCInstr] = useState(KEEP);
  const [cover, setCover] = useState(false);
  const [cPlace, setCPlace] = useState(KEEP);
  const [cStart, setCStart] = useState<string | null>(null);
  const [cLen, setCLen] = useState("");
  const [cCap, setCCap] = useState("");
  const [cWl, setCWl] = useState(KEEP);
  const [cNotes, setCNotes] = useState(KEEP);
  const [notesText, setNotesText] = useState("");
  const [notify, setNotify] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  // Cancelling
  const [reason, setReason] = useState("");
  const [refund, setRefund] = useState<"credit" | "none">("credit");
  // Lists
  const [types, setTypes] = useState<Type[]>([]);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const confirm = useConfirm();

  useEffect(() => {
    api<Type[]>("GET", "/class-types").then(setTypes, () => {});
    api<Loc[]>("GET", "/locations").then(setLocs, () => {});
    api<Room[]>("GET", "/rooms").then(setRooms, () => {});
    api<Person[]>("GET", "/staff").then((p) => setPeople(p.filter((x) => x.role !== "front_desk")), () => {});
  }, []);
  const filter = {
    from, to, kind,
    ...(typeIds.length ? { classTypeIds: typeIds } : {}),
    ...(instrIds.length ? { instructorIds: instrIds } : {}),
    ...(loc ? { locationId: loc } : {}),
    ...(time ? { startTimes: [time] } : {}),
    ...(days.length ? { weekdays: days } : {}),
  };
  const key = JSON.stringify(filter);
  // The live count for a filter (what it would change), as the choices change.
  useEffect(() => {
    if (source !== "filter") return;
    if (to < from) { setPrev(null); setPrevErr("The end date must be on or after the start date."); return; }
    let live = true;
    const t = setTimeout(() => { api<Preview>("POST", "/sessions/bulk-preview", { filter }).then((p) => { if (live) { setPrev(p); setPrevErr(null); } }, (e: ApiError) => live && setPrevErr(e.message)); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [key, source]); // eslint-disable-line react-hooks/exhaustive-deps

  const usingPicked = source === "picked" && picked.length > 0;
  const count = usingPicked ? picked.length : prev?.count ?? 0;
  const booked = usingPicked ? picked.reduce((a, x) => a + x.booked, 0) : prev?.clientsBooked ?? 0;
  const withB = usingPicked ? picked.filter((x) => x.booked).length : prev?.withBookings ?? 0;
  const noun = (n: number) => plural(n, kind === "appointment" && !usingPicked ? "appointment" : "class", kind === "appointment" && !usingPicked ? "appointments" : "classes");
  const summary = count ? <><b>{noun(count)}</b>{withB ? `, ${withB} with bookings (${plural(booked, "person", "people")} booked)` : ", none booked yet"}</> : <>{prevErr ?? "No upcoming classes match."}</>;
  const which = usingPicked ? { sessionIds: picked.map((x) => x.id) } : { filter };
  const kindTypes = types.filter((t) => kind === "all" || (t.kind === "appointment") === (kind === "appointment"));

  const change = () => {
    const changes: Record<string, unknown> = {};
    if (cType !== KEEP) changes.classTypeId = cType;
    if (cInstr !== KEEP) changes.instructorId = cInstr || null;
    if (cPlace !== KEEP) {
      if (cPlace.startsWith("room:")) { const r = rooms.find((x) => `room:${x.id}` === cPlace)!; changes.roomId = r.id; changes.locationId = r.locationId; }
      else { changes.roomId = null; changes.locationId = cPlace.slice(4); }
    }
    if (cStart) changes.startTime = cStart;
    if (cLen) changes.durationMinutes = Number(cLen);
    if (cCap) {
      const n = Number(cCap);
      if (!Number.isInteger(n) || n < 1) { setProblem("Spots need to be a whole number, 1 or more."); return; }
      changes.capacity = n;
    }
    if (cWl !== KEEP) changes.waitlistEnabled = cWl === "on";
    if (cNotes === "set") changes.notes = notesText.trim() || null;
    if (cNotes === "clear") changes.notes = null;
    if (!Object.keys(changes).length) { setProblem("Change at least one thing."); return; }
    setProblem(null);
    let out: { updated?: unknown[] } = {};
    void confirm.run(async (ack) => { out = await api("POST", "/sessions/bulk-update", { ...which, changes, notifyClients: notify, asCover: cover && cInstr !== KEEP && !!cInstr, acknowledge: ack }); },
      () => { const n = Array.isArray(out.updated) ? out.updated.length : count; onDone(`Changed ${noun(n)}.${booked && notify ? " Anyone booked has been told about changes to time or place." : ""}`); });
  };
  const cancelAll = () => {
    let out: { cancelled?: unknown[] } = {};
    void confirm.run(async (ack) => { out = await api("POST", "/sessions/bulk-cancel", { ...which, reason: reason.trim() || undefined, refund, notifyClients: notify, acknowledge: ack }); },
      () => { const n = Array.isArray(out.cancelled) ? out.cancelled.length : count; onDone(`Cancelled ${noun(n)}.${booked && notify ? ` ${plural(booked, "booked client")} told${refund === "credit" ? ", with their class back" : ""}.` : ""}`); });
  };

  const chip = (on: boolean, label: string, click: () => void, key2?: string) => <button key={key2 ?? label} type="button" className="pickchip" aria-pressed={on} onClick={click}>{label}</button>;
  // Each button has its own key, so a button that moves to the next step is never reused as that
  // step's submit button (the same click would then submit it, e.g. cancel without the next step).
  const footer = step === 1 ? <>
    <button key="close" type="button" className="btn ghost" onClick={onClose}>Cancel</button>
    <button key="to-cancel" type="button" className="btn danger" disabled={!count} onClick={() => setStep("cancel")}>Cancel these classes…</button>
    <button key="to-change" type="submit" className="btn primary" disabled={!count}>Next: what to change</button>
  </> : step === 2 ? <>
    <button key="back" type="button" className="btn ghost" onClick={() => setStep(1)}>Back</button>
    <button key="do-change" type="submit" className="btn primary" disabled={confirm.busy}>Change {noun(count)}</button>
  </> : <>
    <button key="back" type="button" className="btn ghost" onClick={() => setStep(1)}>Back</button>
    <button key="do-cancel" type="submit" className="btn danger" disabled={confirm.busy}>Cancel {noun(count)}</button>
  </>;

  return (
    <Modal title={step === "cancel" ? "Cancel many classes" : "Edit many classes"} wide onClose={onClose} onSubmit={(e) => { e.preventDefault(); if (step === 1) { if (count) setStep(2); } else if (step === 2) change(); else cancelAll(); }} footer={footer}>
      <div className="bksteps" aria-label="Steps"><span aria-current={step === 1 ? "step" : undefined}>1. Which classes</span><span aria-current={step !== 1 ? "step" : undefined}>2. {step === "cancel" ? "Cancel them" : "What to change"}</span></div>
      {step === 1 ? <>
        <div className="seg" role="group" aria-label="Which classes" style={{ alignSelf: "flex-start" }}>
          <button type="button" aria-pressed={source === "filter"} onClick={() => setSource("filter")}>Choose with filters</button>
          <button type="button" aria-pressed={usingPicked} onClick={() => (picked.length ? setSource("picked") : onPick())}>{picked.length ? `Picked on the calendar (${picked.length})` : "Pick on the calendar"}</button>
        </div>
        {usingPicked && <span className="hint">{plural(picked.length, "class", "classes")} you picked. <button type="button" className="linkbtn" onClick={onPick}>Pick again</button></span>}
        {!usingPicked && (
          <div className="bkfilters">
            <div className="fld"><span>When</span>
              <div className="row" role="group" aria-label="When" style={{ gap: 6, flexWrap: "wrap" }}>
                {PRESETS.map(([d, l]) => chip(preset === d, l, () => { setPreset(d); setFrom(today); setTo(addDays(today, d)); }))}
                {chip(preset === "custom", "Choose dates", () => setPreset("custom"))}
              </div>
              {preset === "custom"
                ? <div className="two"><label className="fld">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label><label className="fld">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label></div>
                : <span className="hint">{shortDay(from)} to {shortDay(to)}</span>}
            </div>
            <div className="fld"><span>Class or appointment</span>
              <div className="row" role="group" aria-label="Class or appointment" style={{ gap: 6, flexWrap: "wrap" }}>
                {chip(kind === "class", "Classes", () => { setKind("class"); setTypeIds([]); })}
                {chip(kind === "appointment", "Appointments", () => { setKind("appointment"); setTypeIds([]); })}
                {chip(kind === "all", "Both", () => { setKind("all"); setTypeIds([]); })}
              </div>
            </div>
            <div className="fld"><span>Class types <span className="hint" style={{ fontWeight: 400 }}>(none = all)</span></span>
              <div className="row" role="group" aria-label="Class types" style={{ gap: 6, flexWrap: "wrap" }}>{kindTypes.map((t) => chip(typeIds.includes(t.id), t.name, () => setTypeIds(toggle(typeIds, t.id)), t.id))}</div>
            </div>
            <div className="fld"><span>Instructors <span className="hint" style={{ fontWeight: 400 }}>(none = all)</span></span>
              <div className="row" role="group" aria-label="Instructors" style={{ gap: 6, flexWrap: "wrap" }}>
                {people.map((p) => chip(instrIds.includes(p.id), `${p.firstName} ${p.lastName}`.trim(), () => setInstrIds(toggle(instrIds, p.id)), p.id))}
                {chip(instrIds.includes(null), "TBC", () => setInstrIds(toggle(instrIds, null)))}
              </div>
            </div>
            <div className="two">
              <label className="fld">Location<select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">Any</option>{locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
              <label className="fld">Start time<input type="time" step={300} value={time} onChange={(e) => setTime(e.target.value)} aria-label="Start time (leave empty for any)" /></label>
            </div>
            <div className="fld"><span>Days <span className="hint" style={{ fontWeight: 400 }}>(none = every day)</span></span>
              <span className="seg dows" role="group" aria-label="Days">{DAYS.map(([d, n]) => <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => setDays(toggle(days, d))}>{n}</button>)}</span>
            </div>
          </div>
        )}
        <div className="bkcount" aria-live="polite">{summary}</div>
        {!usingPicked && prev && prev.sample.length > 0 && (
          <ul className="bklist">{prev.sample.slice(0, 5).map((x) => <li key={x.id}>{x.displayDate} · {x.localTime ? clock(x.localTime) : ""} · {x.className}{x.booked ? <span className="muted"> ({x.booked} booked)</span> : null}</li>)}{prev.count > 5 && <li className="muted">and {prev.count - 5} more</li>}</ul>
        )}
        {usingPicked && <ul className="bklist">{picked.slice(0, 5).map((x) => <li key={x.id}>{x.label}{x.booked ? <span className="muted"> ({x.booked} booked)</span> : null}</li>)}{picked.length > 5 && <li className="muted">and {picked.length - 5} more</li>}</ul>}
      </> : step === 2 ? <>
        <div className="bkcount">{summary}</div>
        <span className="hint">Everything set to “Keep as is” stays as it is on each class.</span>
        <div className="form">
          <label className="fld">Class<select aria-label="Class" value={cType} onChange={(e) => setCType(e.target.value)}><option value={KEEP}>Keep as is</option>{kindTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
          <label className="fld">Instructor<select aria-label="Instructor" value={cInstr} onChange={(e) => setCInstr(e.target.value)}><option value={KEEP}>Keep as is</option><option value="">TBC</option>{people.map((p) => <option key={p.id} value={p.id}>{`${p.firstName} ${p.lastName}`.trim()}</option>)}</select></label>
          {cInstr !== KEEP && cInstr && <label className="check full"><input type="checkbox" checked={cover} onChange={(e) => setCover(e.target.checked)} /> Covering these classes (standing in for the usual instructor)</label>}
          <label className="fld">Room<select aria-label="Room" value={cPlace} onChange={(e) => setCPlace(e.target.value)}><option value={KEEP}>Keep as is</option>
            {locs.map((l) => <optgroup key={l.id} label={l.name}>{rooms.filter((r) => r.locationId === l.id).map((r) => <option key={r.id} value={`room:${r.id}`}>{r.name}{r.capacity ? ` (holds ${r.capacity})` : ""}</option>)}<option value={`loc:${l.id}`}>No room: anywhere at {l.name}</option></optgroup>)}
          </select></label>
          <div className="fld"><span>Starts</span>
            {cStart === null ? <button type="button" className="btn" onClick={() => setCStart("07:00")}>Keep as is · change</button>
              : <span className="row" style={{ gap: 6 }}><TimePick id="bkStart" label="New start time" value={cStart} onChange={setCStart} /><button type="button" className="linkbtn" onClick={() => setCStart(null)}>Keep as is</button></span>}
          </div>
          <label className="fld">Length<select aria-label="Length" value={cLen} onChange={(e) => setCLen(e.target.value)}><option value="">Keep as is</option>{LENGTHS.map((d) => <option key={d} value={d}>{lengthText(d)}{cStart ? ` · ends ${clock(`${Math.floor((toMin(cStart) + d) / 60) % 24}:${String((toMin(cStart) + d) % 60).padStart(2, "0")}`)}` : ""}</option>)}</select></label>
          <label className="fld">Spots available<input aria-label="Spots available" type="number" inputMode="numeric" min={1} placeholder="Keep as is" value={cCap} onChange={(e) => setCCap(e.target.value)} /></label>
          {kind !== "appointment" && <label className="fld">Waitlist<select aria-label="Waitlist" value={cWl} onChange={(e) => setCWl(e.target.value)}><option value={KEEP}>Keep as is</option><option value="on">Allow waitlist</option><option value="off">No waitlist</option></select></label>}
          <label className="fld full">Notes for the team<select aria-label="Notes for the team" value={cNotes} onChange={(e) => setCNotes(e.target.value)}><option value={KEEP}>Keep as is</option><option value="set">Replace with…</option><option value="clear">Remove notes</option></select>
            {cNotes === "set" && <input aria-label="New notes" maxLength={2000} value={notesText} onChange={(e) => setNotesText(e.target.value)} placeholder="e.g. Bring a mat" />}
          </label>
          <label className="check full"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell booked clients about time or place changes</label>
        </div>
        {problem && <p className="warntext" role="alert">{problem}</p>}
        {confirm.node}
      </> : <>
        <div className="bkcount">{summary}</div>
        <label className="fld">Reason <span className="hint" style={{ fontWeight: 400 }}>(optional, shared with booked clients)</span><input maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Studio maintenance" /></label>
        <div className="two">
          <label className="fld">Booked clients get<select value={refund} onChange={(e) => setRefund(e.target.value as "credit" | "none")}><option value="credit">Their class back</option><option value="none">No refund</option></select></label>
          <label className="check" style={{ alignSelf: "end" }}><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell booked clients</label>
        </div>
        {confirm.node}
      </>}
    </Modal>
  );
}
