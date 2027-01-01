import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { addDays, clock, longDay, parseDate, plural, shortDay, weekStart, weekday } from "../lib/format";
import { Modal } from "./Modal";
import { useConfirm } from "./Confirm";

/**
 * Adding a class, or changing one: the preview's class form. New classes can start from a template
 * (most details filled in) and repeat every week, 2 weeks or 4 weeks on chosen days. Changing a
 * class in a series asks whether it's just this one, this and later ones, or every upcoming one.
 * Anything unusual (a clash, the room's limit, people already booked) is asked about by the API
 * before it's saved, in its own words.
 */
export interface ExistingClass {
  id: string; className: string; classTypeId: string; locationId: string; roomId: string | null; instructorId: string | null;
  coverForInstructorId?: string | null; capacity: number; waitlistEnabled: boolean; seriesId: string | null;
  localDate: string; localTime: string; startsAt: string; endsAt: string; isAppointment: boolean;
  autoCancelHours?: number | null; autoCancelMin?: number | null; classpass?: { enabled: boolean; spots?: number };
}
interface Type { id: string; name: string; color: string; kind: string; defaultDurationMinutes?: number | null }
interface Loc { id: string; name: string }
interface Room { id: string; name: string; locationId: string; capacity: number | null }
interface Person { id: string; firstName: string; lastName: string; role: string }
interface Template {
  id: string; name: string; classTypeId: string; locationId: string; roomId: string | null; instructorId: string | null; capacity: number;
  durationMinutes: number; startTime: string | null; waitlistEnabled: boolean; classpassEnabled: boolean; classpassSpots: number | null;
  autoCancelHours: number | null; autoCancelMin: number | null;
}
type AutoCancel = { hoursBefore: number; minBookings: number } | null;

export const LENGTHS = [30, 45, 50, 55, 60, 75, 90, 120];
export const AC_HOURS = [1, 2, 3, 4, 6, 8, 12, 24, 48];
const DAYS: [number, string][] = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"]];
const iso = (d: string) => ((weekday(d) + 6) % 7) + 1;
const pad = (n: number) => String(n).padStart(2, "0");
const toMin = (hm: string) => { const [h, m] = hm.split(":").map(Number) as [number, number]; return h * 60 + m; };
const toHm = (m: number) => `${pad(Math.floor((((m % 1440) + 1440) % 1440) / 60))}:${pad((((m % 1440) + 1440) % 1440) % 60)}`;
export const lengthText = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m / 60} hour${m === 60 ? "" : "s"}`);
const minutesBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 60000);

/** The dates a repeat gives (for the summary; the API makes the classes and skips closed days). */
function repeatDates(first: string, every: number, days: number[], end: "count" | "until" | "never", count: number, until: string) {
  const out: string[] = [];
  if (!first || !days.length) return out;
  const wk0 = weekStart(first);
  const last = end === "until" && until ? until : addDays(first, end === "never" ? 8 * 7 - 1 : 366);
  for (let d = first; d <= last && out.length < (end === "count" ? Math.max(1, count) : 400); d = addDays(d, 1)) {
    const wk = Math.round((parseDate(weekStart(d)).getTime() - parseDate(wk0).getTime()) / (7 * 86_400_000));
    if (wk % every === 0 && days.includes(iso(d))) out.push(d);
  }
  return out;
}

export function TimePick({ id, label, value, onChange }: { id: string; label: string; value: string; onChange(v: string): void }) {
  const [h, m] = value.split(":").map(Number) as [number, number];
  const hours = [...new Set([...Array.from({ length: 19 }, (_, i) => i + 5), h])].sort((a, b) => a - b);
  const mins = [...new Set([...Array.from({ length: 12 }, (_, i) => i * 5), m])].sort((a, b) => a - b);
  return (
    <span className="timepick">
      <select id={id} aria-label={`${label}, hour`} value={h} onChange={(e) => onChange(`${pad(Number(e.target.value))}:${pad(m)}`)}>
        {hours.map((x) => <option key={x} value={x}>{clock(`${x}:00`)}</option>)}
      </select>
      <span aria-hidden="true">:</span>
      <select aria-label={`${label}, minutes`} value={m} onChange={(e) => onChange(`${pad(h)}:${pad(Number(e.target.value))}`)}>
        {mins.map((x) => <option key={x} value={x}>{pad(x)}</option>)}
      </select>
    </span>
  );
}

export function ClassForm({ existing, preset, onClose, onDone }: {
  existing?: ExistingClass; preset?: { date: string; startTime?: string; appointment?: boolean }; onClose(): void; onDone(r: { date: string; count: number; message: string }): void;
}) {
  const [types, setTypes] = useState<Type[] | null>(null);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const confirm = useConfirm();

  // The form.
  const [tpl, setTpl] = useState("");
  const [typeId, setTypeId] = useState(existing?.classTypeId ?? "");
  const [date, setDate] = useState(existing?.localDate ?? preset?.date ?? "");
  const [start, setStart] = useState(existing?.localTime ?? preset?.startTime ?? "07:00");
  const origLen = existing ? minutesBetween(existing.startsAt, existing.endsAt) : 50;
  const [len, setLen] = useState(origLen);
  const [instr, setInstr] = useState(existing?.instructorId ?? "");
  const [place, setPlace] = useState(existing ? (existing.roomId ? `room:${existing.roomId}` : `loc:${existing.locationId}`) : "");
  const [cap, setCap] = useState(String(existing?.capacity ?? 10));
  const [wl, setWl] = useState(existing?.waitlistEnabled ?? true);
  const [cpOn, setCpOn] = useState(existing?.classpass?.enabled ?? false);
  const [cpSpots, setCpSpots] = useState(String(existing?.classpass?.spots ?? 3));
  const [ac, setAc] = useState<AutoCancel>(existing?.autoCancelHours ? { hoursBefore: existing.autoCancelHours, minBookings: existing.autoCancelMin ?? 1 } : null);
  const [every, setEvery] = useState(0);
  const [days, setDays] = useState<number[]>([]);
  const [end, setEnd] = useState<"count" | "until" | "never">("count");
  const [count, setCount] = useState(8);
  const [until, setUntil] = useState("");
  const [scope, setScope] = useState<"this" | "following" | "all">("this");
  /** When the instructor changes: one-off cover for the usual instructor, or a new instructor. */
  const [kind, setKind] = useState<"cover" | "new">("cover");
  const appt = existing?.isAppointment ?? !!preset?.appointment;
  /** New appointments: the clients booked in as it's created (as in the preview). */
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ id: string; firstName: string; lastName: string; email: string | null }[]>([]);
  useEffect(() => {
    if (!appt || existing || q.trim().length < 2) { setFound([]); return; }
    let live = true;
    const t = setTimeout(() => { api<{ id: string; firstName: string; lastName: string; email: string | null }[]>("GET", `/clients?${new URLSearchParams({ q: q.trim() })}`).then((r) => live && setFound(r.slice(0, 6)), () => live && setFound([])); }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q, appt, existing]);

  const applyTemplate = (t: Template | undefined) => {
    if (!t) return;
    setTypeId(t.classTypeId); setInstr(t.instructorId ?? ""); setPlace(t.roomId ? `room:${t.roomId}` : `loc:${t.locationId}`);
    if (t.startTime) setStart(t.startTime.slice(0, 5));
    setCap(String(t.capacity)); setLen(t.durationMinutes); setWl(t.waitlistEnabled);
    setCpOn(t.classpassEnabled); setCpSpots(String(t.classpassSpots ?? 3));
    setAc(t.autoCancelHours ? { hoursBefore: t.autoCancelHours, minBookings: t.autoCancelMin ?? 1 } : null);
  };

  useEffect(() => {
    Promise.all([
      api<Type[]>("GET", "/class-types"), api<Loc[]>("GET", "/locations"), api<Room[]>("GET", "/rooms"), api<Person[]>("GET", "/staff"),
      existing ? Promise.resolve([] as Template[]) : api<Template[]>("GET", "/templates").catch(() => [] as Template[]),
    ]).then(([t, l, r, p, tp]) => {
      setTypes(t); setLocs(l); setRooms(r); setPeople(p.filter((x) => x.role !== "front_desk")); setTemplates(tp);
      if (!existing && appt) {
        // A private session: one spot, the type's usual length, no template.
        const a = t.find((x) => x.kind === "appointment");
        setTypeId(a?.id ?? ""); setLen(a?.defaultDurationMinutes ?? 55); setCap("1"); setWl(false);
        const r0 = r.find((x) => x.locationId === l[0]?.id);
        setPlace(r0 ? `room:${r0.id}` : l[0] ? `loc:${l[0].id}` : "");
      } else if (!existing) {
        const classTypes = t.filter((x) => x.kind === "class");
        // Start from the first template when there is one, as the preview does.
        const first = tp.find((x) => classTypes.some((c) => c.id === x.classTypeId));
        if (first) { setTpl(first.id); applyTemplate(first); if (preset?.startTime) setStart(preset.startTime); }
        else {
          setTypeId(classTypes[0]?.id ?? "");
          setLen(classTypes[0]?.defaultDurationMinutes ?? 50);
          const r0 = r.find((x) => x.locationId === l[0]?.id);
          setPlace(r0 ? `room:${r0.id}` : l[0] ? `loc:${l[0].id}` : "");
        }
      }
    }, (e: Error) => setLoadErr(e.message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const kindTypes = (types ?? []).filter((t) => (t.kind === "appointment") === appt);
  const room = place.startsWith("room:") ? rooms.find((r) => `room:${r.id}` === place) : undefined;
  const locationId = room?.locationId ?? (place.startsWith("loc:") ? place.slice(4) : "");
  const capN = Math.max(0, Number(cap) || 0);
  const template = templates.find((t) => t.id === tpl);
  const repeating = !existing && every > 0;
  const repDays = days.length ? days : date ? [iso(date)] : [];
  const dates = useMemo(() => (repeating ? repeatDates(date, every, repDays, end, count, until) : []), [repeating, date, every, repDays.join(), end, count, until]); // eslint-disable-line react-hooks/exhaustive-deps
  const usual = existing?.coverForInstructorId ?? existing?.instructorId ?? null;
  // Changing the instructor of one class is cover for the usual instructor unless you say it's a new
  // instructor. On a covered class, picking someone else changes the cover; picking the usual
  // instructor ends it. The API keeps the cover record in step either way.
  const changingTo = existing && instr && instr !== (existing.instructorId ?? "") ? instr : null;
  const canCover = !!changingTo && !!usual && changingTo !== usual;
  const asCover = canCover && kind === "cover";
  const nameOf = (id: string | null) => { const p = people.find((x) => x.id === id); return p ? `${p.firstName} ${p.lastName}`.trim() : "the usual instructor"; };
  const noun = appt ? "appointment" : "class";
  const lengths = [...new Set([...LENGTHS, len, ...(types?.find((t) => t.id === typeId)?.defaultDurationMinutes ? [types.find((t) => t.id === typeId)!.defaultDurationMinutes!] : [])])].sort((a, b) => a - b);

  const problems: string[] = [];
  if (!typeId) problems.push(appt ? "Choose the appointment type." : "Choose the class.");
  if (appt && !existing && clients.length > capN) problems.push(`There ${capN === 1 ? "is 1 spot" : `are ${capN} spots`} but ${plural(clients.length, "client")} chosen.`);
  if (!date) problems.push("Choose the date.");
  if (!locationId) problems.push("Choose where it's held.");
  if (capN < 1) problems.push("It needs at least 1 spot.");
  if (room?.capacity && capN > room.capacity) problems.push(`${room.name} holds up to ${room.capacity} people.`);
  if (cpOn && !appt && (Number(cpSpots) < 1 || Number(cpSpots) > capN)) problems.push(`ClassPass can have between 1 and ${capN} spots.`);
  if (ac && !appt && ac.minBookings > capN) problems.push(`The minimum to run can be at most ${capN}, the number of spots.`);
  if (repeating && !dates.length) problems.push("Those repeat settings don't give any dates.");
  if (repeating && end === "until" && !until) problems.push("Choose the last date.");
  const [tried, setTried] = useState(false);

  const save = () => {
    setTried(true);
    if (problems.length) return;
    const common = {
      classTypeId: typeId, locationId, roomId: room?.id ?? null, instructorId: instr || null, capacity: capN,
      ...(appt ? {} : { waitlistEnabled: wl, classpassEnabled: cpOn, classpassSpots: cpOn ? Number(cpSpots) : null, autoCancel: ac }),
    };
    if (!existing) {
      const base = { ...(template && !appt ? { templateId: template.id } : {}), ...common, startTime: start, durationMinutes: len, ...(appt ? { waitlistEnabled: false, clientIds: clients.map((c) => c.id) } : {}) };
      const body = repeating
        ? { ...base, daysOfWeek: repDays, everyNWeeks: every, startDate: date, ...(end === "count" ? { occurrences: count } : end === "until" ? { endDate: until } : {}) }
        : { ...base, date };
      void confirm.run((ack) => api(repeating ? "POST" : "POST", repeating ? "/series" : "/sessions", { ...body, acknowledge: ack }), () => {
        const n = repeating ? dates.length : 1;
        const who = people.find((p) => p.id === instr);
        const booked = appt && clients.length ? ` ${clients.map((c) => c.name.split(" ")[0]).join(" and ")} ${clients.length === 1 ? "is" : "are"} booked in.` : "";
        onDone({ date: repeating ? dates[0] ?? date : date, count: n, message: `${repeating ? `${plural(n, noun, appt ? "appointments" : "classes")} created` : appt ? "Appointment created" : "Class created"}.${booked}${who ? ` ${who.firstName} has been told.` : ""}` });
      });
      return;
    }
    // Only what changed is sent.
    const before = {
      classTypeId: existing.classTypeId, locationId: existing.locationId, roomId: existing.roomId, instructorId: existing.instructorId, capacity: existing.capacity,
      waitlistEnabled: existing.waitlistEnabled, classpassEnabled: !!existing.classpass?.enabled, classpassSpots: existing.classpass?.enabled ? existing.classpass.spots ?? null : null,
      autoCancel: existing.autoCancelHours ? { hoursBefore: existing.autoCancelHours, minBookings: existing.autoCancelMin ?? 1 } : null,
    };
    const changes: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(common)) if (JSON.stringify(v) !== JSON.stringify((before as Record<string, unknown>)[k])) changes[k] = v;
    if (changes.roomId !== undefined || changes.locationId !== undefined) { changes.roomId = room?.id ?? null; changes.locationId = locationId; }
    if (scope === "this" && date !== existing.localDate) changes.date = date;
    if (start !== existing.localTime) changes.startTime = start;
    if (start !== existing.localTime || len !== origLen) changes.endTime = toHm(toMin(start) + len);
    if (!Object.keys(changes).length && !asCover) { onClose(); return; }
    if (!Object.keys(changes).length) changes.instructorId = instr || null;
    void confirm.run((ack) => api("PATCH", `/sessions/${existing.id}`, { changes, scope: asCover ? "this" : scope, asCover, acknowledge: ack }), () => {
      onDone({ date: scope === "this" ? date : existing.localDate, count: 1, message: "Saved. Anyone affected has been told." });
    });
  };

  const title = existing ? `Edit ${existing.className}` : `New ${noun}`;
  return (
    <Modal title={title} onClose={onClose} onSubmit={save} wide footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !types}>{existing ? "Save changes" : repeating ? `Create ${plural(dates.length, noun, appt ? "appointments" : "classes")}` : `Create ${noun}`}</button>
    </>}>
      {loadErr && <div className="notice error" role="alert">{loadErr}</div>}
      {!types && !loadErr && <p className="loading">Loading…</p>}
      {types && (
        <div className="form">
          {appt && !existing && !kindTypes.length && (
            <div className="notice warn full" role="status"><b>No appointment types yet</b><span>Add one under <Link to="/class-types">Setup, Class types</Link> (for example “Private Reformer”), then book it here.</span></div>
          )}
          {!existing && !appt && templates.length > 0 && (
            <label className="fld full">Template
              <select aria-label="Template" value={tpl} onChange={(e) => { setTpl(e.target.value); applyTemplate(templates.find((t) => t.id === e.target.value)); }}>
                {templates.filter((t) => kindTypes.some((k) => k.id === t.classTypeId)).map((t) => <option key={t.id} value={t.id}>{t.name} – {lengthText(t.durationMinutes)}</option>)}
                <option value="">No template (set the length)</option>
              </select>
            </label>
          )}
          <label className="fld full">{appt ? "Appointment type" : "Class"}
            <select aria-label={appt ? "Appointment type" : "Class"} value={typeId} onChange={(e) => { setTypeId(e.target.value); const d = types.find((t) => t.id === e.target.value)?.defaultDurationMinutes; if (d && !template) setLen(d); }}>
              {kindTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {appt && !existing && (
            <div className="fld full" role="group" aria-label="Clients">
              <span>Clients <span className="hint" style={{ fontWeight: 400 }}>Booked in as it's created. They need a package that covers it, and they're told.</span></span>
              {clients.length > 0 && (
                <span className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  {clients.map((c) => <span key={c.id} className="pchip">{c.name}<button type="button" className="tagx" aria-label={`Remove ${c.name}`} onClick={() => setClients(clients.filter((x) => x.id !== c.id))}>×</button></span>)}
                </span>
              )}
              {clients.length < Math.max(1, capN) && <input type="search" aria-label="Find a client" placeholder="Find a client by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} />}
              {found.filter((f) => !clients.some((c) => c.id === f.id)).length > 0 && (
                <div className="cpick" role="listbox" aria-label="Matching clients">
                  {found.filter((f) => !clients.some((c) => c.id === f.id)).map((f) => (
                    <button key={f.id} type="button" role="option" aria-selected={false} className="listrow" onClick={() => { setClients([...clients, { id: f.id, name: `${f.firstName} ${f.lastName}`.trim() }]); setQ(""); setFound([]); }}>
                      <b>{`${f.firstName} ${f.lastName}`.trim()}</b>{f.email && <span className="muted"> · {f.email}</span>}
                    </button>
                  ))}
                </div>
              )}
              {q.trim().length >= 2 && !found.length && <span className="hint">No client by that name.</span>}
            </div>
          )}
          <label className="fld full">Date
            <input aria-label="Date" type="date" value={date} required disabled={!!existing && scope !== "this"} onChange={(e) => { setDate(e.target.value); if (every && e.target.value) setDays([iso(e.target.value)]); }} />
            {existing && scope !== "this" && <span className="hint">Each class keeps its own date. To move the day of a repeating class, change them one at a time.</span>}
          </label>
          <div className="fld"><span>Starts</span><TimePick id="fStart" label="Start time" value={start} onChange={setStart} /></div>
          {existing || !template ? (
            <label className="fld">Length
              <select aria-label="Length" value={len} onChange={(e) => setLen(Number(e.target.value))}>
                {lengths.map((d) => <option key={d} value={d}>{lengthText(d)} · ends {clock(toHm(toMin(start) + d))}</option>)}
              </select>
            </label>
          ) : (
            <div className="fld"><span>Ends</span><span className="ro">{clock(toHm(toMin(start) + len))} <span className="hint">· {lengthText(len)} from the template</span></span></div>
          )}
          <label className="fld">Instructor
            <select aria-label="Instructor" value={instr} onChange={(e) => setInstr(e.target.value)}>
              <option value="">TBC</option>
              {people.map((p) => <option key={p.id} value={p.id}>{`${p.firstName} ${p.lastName}`.trim()}</option>)}
            </select>
            {existing?.coverForInstructorId && !changingTo && <span className="hint">{nameOf(instr)} is covering for {nameOf(usual)}. Choose {nameOf(usual)} to end cover, or someone else to change it.</span>}
            {existing?.coverForInstructorId && changingTo && changingTo === usual && <span className="hint">Ends cover: {nameOf(usual)} teaches it again.</span>}
          </label>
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
          {canCover && (
            <fieldset className="plainset full coverkind">
              <legend>Is {nameOf(changingTo)} covering?</legend>
              <label className="check"><input type="radio" name="coverKind" checked={kind === "cover"} onChange={() => { setKind("cover"); setScope("this"); }} /> <span><b>Cover for {nameOf(usual)}</b> <span className="hint">Just this class. It shows as cover and is listed under Covered.</span></span></label>
              <label className="check"><input type="radio" name="coverKind" checked={kind === "new"} onChange={() => setKind("new")} /> <span><b>New instructor</b> <span className="hint">{nameOf(changingTo)} teaches it instead, not as cover.{existing?.seriesId ? " You can apply it to later classes too." : ""}</span></span></label>
            </fieldset>
          )}
          <label className="fld">{appt ? "Spots" : "Spots available"}
            <input aria-label={appt ? "Spots" : "Spots available"} type="number" inputMode="numeric" min={1} max={1000} value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
          {!appt && <div className="fld"><span>Waitlist</span><label className="check"><input type="checkbox" checked={wl} onChange={(e) => setWl(e.target.checked)} /> Allow waitlist</label></div>}
          {!appt && (
            <div className="box full">
              <label className="check"><input type="checkbox" checked={cpOn} onChange={(e) => setCpOn(e.target.checked)} /> Take ClassPass bookings</label>
              {cpOn ? <>
                <label className="inline">Spots for ClassPass <input type="number" inputMode="numeric" min={1} max={capN || 1} value={cpSpots} onChange={(e) => setCpSpots(e.target.value)} /> <span className="muted">of {capN}</span></label>
                <span className="hint">ClassPass can book up to {plural(Number(cpSpots) || 0, "spot")}. Any it doesn't fill stay open to your members.</span>
              </> : <span className="hint">Only your members can book this class.</span>}
            </div>
          )}
          {!appt && (
            <div className="box full">
              <label className="check"><input type="checkbox" checked={!!ac} onChange={(e) => setAc(e.target.checked ? { hoursBefore: 12, minBookings: Math.min(3, Math.max(1, capN)) } : null)} /> Cancel automatically if not enough people book</label>
              {ac && <>
                <span className="inline">If fewer than <input type="number" inputMode="numeric" aria-label="Fewest people" min={1} max={capN || 1} value={ac.minBookings} onChange={(e) => setAc({ ...ac, minBookings: Math.max(1, Number(e.target.value) || 1) })} /> are booked
                  <select aria-label="How long before" value={ac.hoursBefore} onChange={(e) => setAc({ ...ac, hoursBefore: Number(e.target.value) })}>{AC_HOURS.map((h) => <option key={h} value={h}>{plural(h, "hour")}</option>)}</select> before it starts</span>
                <span className="hint">Cancels automatically if fewer than {ac.minBookings} {ac.minBookings === 1 ? "is" : "are"} booked {plural(ac.hoursBefore, "hour")} before. Everyone booked is told and gets their class back.</span>
              </>}
            </div>
          )}
          {!existing && (
            <div className="box full">
              <label className="fld">Repeat
                <select aria-label="Repeat" value={every} onChange={(e) => { const n = Number(e.target.value); setEvery(n); if (n && !days.length && date) setDays([iso(date)]); }}>
                  <option value={0}>Doesn't repeat</option><option value={1}>Every week</option><option value={2}>Every 2 weeks</option><option value={4}>Every 4 weeks</option>
                </select>
              </label>
              {repeating && <>
                <div className="inline">On
                  <span className="seg dows" role="group" aria-label="Days">
                    {DAYS.map(([d, n]) => <button key={d} type="button" aria-pressed={repDays.includes(d)} onClick={() => setDays(repDays.includes(d) ? (repDays.length > 1 ? repDays.filter((x) => x !== d) : repDays) : [...repDays, d])}>{n}</button>)}
                  </span>
                </div>
                <div className="ends" role="radiogroup" aria-label="Ends">
                  <span>Ends</span>
                  <label className="check"><input type="radio" name="end" checked={end === "count"} onChange={() => setEnd("count")} /> After <input type="number" inputMode="numeric" aria-label="Number of classes" min={1} max={520} value={count} onChange={(e) => { setCount(Math.max(1, Math.min(520, Number(e.target.value) || 1))); setEnd("count"); }} /> classes</label>
                  <label className="check"><input type="radio" name="end" checked={end === "until"} onChange={() => { setEnd("until"); if (!until && date) setUntil(addDays(date, 55)); }} /> On <input type="date" aria-label="Last date" value={until} onChange={(e) => { setUntil(e.target.value); setEnd("until"); }} /></label>
                  <label className="check"><input type="radio" name="end" checked={end === "never"} onChange={() => setEnd("never")} /> Keep going <span className="muted">(dates are added ahead as time goes on)</span></label>
                </div>
                <span className="hint" aria-live="polite">{dates.length
                  ? `${every === 1 ? "Every" : `Every ${every} weeks on`} ${DAYS.filter(([d]) => repDays.includes(d)).map(([, n]) => n).join(" & ")} at ${clock(start)}: ${end === "never" ? `starting ${shortDay(dates[0]!)}, and keeps going` : `${plural(dates.length, "class", "classes")}, ${shortDay(dates[0]!)} to ${shortDay(dates[dates.length - 1]!)}`}. Days the studio is closed are skipped.`
                  : "Those settings don't give any dates."}</span>
              </>}
            </div>
          )}
          {existing?.seriesId && (
            <label className="fld full">Apply changes to
              <select aria-label="Apply changes to" value={scope} onChange={(e) => { setScope(e.target.value as typeof scope); if (e.target.value !== "this") setKind("new"); }}>
                <option value="this">This class only</option>
                <option value="following">This and later classes in the series</option>
                <option value="all">Every upcoming class in the series</option>
              </select>
            </label>
          )}
        </div>
      )}
      {tried && problems.length > 0 && <div className="notice error" role="alert"><b>Please check</b>{problems.map((p) => <span key={p}>{p}</span>)}</div>}
      {confirm.node}
      {existing && date && date !== existing.localDate && scope === "this" && <span className="hint">Moving it to {longDay(date)}. Anyone booked is told.</span>}
    </Modal>
  );
}

/** Cancelling a class: what booked clients get back, a message for them, and (for a series) how many. */
export function CancelClass({ c, onClose, onDone }: { c: { id: string; className: string; displayDate: string; localTime: string; seriesId: string | null; booked: number }; onClose(): void; onDone(msg: string): void }) {
  const [refund, setRefund] = useState<"credit" | "none">("credit");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<"this" | "following" | "all">("this");
  const [notify, setNotify] = useState(true);
  const confirm = useConfirm();
  const save = () => void confirm.run((ack) => api("POST", `/sessions/${c.id}/cancel`, { refund, reason: reason.trim() || undefined, notifyClients: notify, scope, acknowledge: ack }), () => {
    onDone(scope === "this" ? `Cancelled.${c.booked && notify ? ` ${plural(c.booked, "booked client")} told.` : ""}` : "Cancelled. Everyone booked has been told.");
  });
  return (
    <Modal title={`Cancel ${c.className}, ${c.displayDate} ${clock(c.localTime)}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep class</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Cancel class</button>
    </>}>
      <div className="form one">
        <label className="fld">What booked clients get back
          <select aria-label="What booked clients get back" value={refund} onChange={(e) => setRefund(e.target.value as typeof refund)}>
            <option value="credit">Their class back (credit returned)</option>
            <option value="none">Nothing back</option>
          </select>
          <span className="hint">To refund a payment, use Stripe or the Transactions page.</span>
        </label>
        <label className="fld">Message to clients
          <textarea aria-label="Message to clients" rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Ana is unwell today. We're sorry for the late notice. Your class has been returned, and you're welcome to book another this week." />
          <span className="hint">{reason.length.toLocaleString("en")} / 1,000 · included in the email and push.</span>
        </label>
        <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell booked clients and the waitlist</label>
        {c.seriesId && (
          <label className="fld">Apply to
            <select aria-label="Apply to" value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
              <option value="this">This class only</option>
              <option value="following">This and later classes in the series</option>
              <option value="all">Every upcoming class in the series</option>
            </select>
          </label>
        )}
      </div>
      {confirm.node}
    </Modal>
  );
}
