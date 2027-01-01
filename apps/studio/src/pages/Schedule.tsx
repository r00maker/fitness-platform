import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { addDays, addMonths, clock, dayNum, longDay, minutesBetween, monthLabel, monthStart, plural, sameMonth, shortDay, todayIn, weekLabel, weekStart } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { TimeGrid, flagText } from "./TimeGrid";
import { ClassForm } from "../components/ClassForm";
import { CoverMany } from "../components/CoverMany";
import { EditMany, type Picked } from "../components/EditMany";
import { Modal } from "../components/Modal";
import { useConfirm } from "../components/Confirm";

export interface CalSession {
  id: string; startsAt: string; endsAt: string; localDate: string; localStartTime: string; localEndTime: string;
  status: "scheduled" | "cancelled" | string; color: string;
  classType: { id: string; name: string; kind: string };
  location: { id: string; name: string }; roomName: string | null;
  instructor: { id: string; name: string } | null; cover: unknown;
  capacity: number; booked: number; spotsLeft: number; isFull: boolean; waitlistCount: number; isAppointment: boolean;
  flags: (string | { code?: string; title?: string; text?: string; message?: string })[];
}
interface Closure { id: string; name: string; locationId: string | null; startDate: string; endDate: string; dates: string }
interface Calendar { view: string; timezone: string; closures: Closure[]; sessions: CalSession[] }
type View = "day" | "week" | "month";

const usePhone = () => {
  const q = "(max-width: 760px)";
  const [m, setM] = useState(() => typeof matchMedia === "function" && matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q); const f = () => setM(mq.matches); mq.addEventListener("change", f); return () => mq.removeEventListener("change", f); }, []);
  return m;
};
/** Minutes since midnight in the studio's time zone, kept current for the red "now" line. */
function useNowMin(tz: string | null) {
  const calc = () => { if (!tz) return 0; const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date()).split(":").map(Number); return h! * 60 + m!; };
  const [n, setN] = useState(calc);
  useEffect(() => { setN(calc()); const t = setInterval(() => setN(calc()), 60_000); return () => clearInterval(t); }, [tz]); // eslint-disable-line react-hooks/exhaustive-deps
  return n;
}
const firstName = (n: string) => n.split(" ")[0]!;

export function Schedule() {
  const { studio, userId } = useSession();
  const role = studio?.role;
  const staffView = studio?.role !== "instructor";
  const [params, setParams] = useSearchParams();
  const [tz, setTz] = useState<string | null>(null);
  const [locations, setLocations] = useState<{ id: string; name: string; timezone: string }[]>([]);
  const [instructors, setInstructors] = useState<{ id: string; name: string }[]>([]);
  const [types, setTypes] = useState<{ id: string; name: string; color: string }[]>([]);
  const [cal, setCal] = useState<Calendar | null>(null);
  /** A new view or date is loading: the current one stays on screen (dimmed) until it arrives, so nothing flashes blank. */
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhone();
  const canEdit = studio?.role === "owner" || studio?.role === "admin";
  const [adding, setAdding] = useState<{ date: string; startTime?: string; appointment?: boolean } | null>(null);
  const [coverMany, setCoverMany] = useState(false);
  /** Edit many: the window, and classes picked on the calendar (null when not picking). */
  const [editMany, setEditMany] = useState(false);
  const [picking, setPicking] = useState<Map<string, Picked> | null>(null);
  const [pickedList, setPickedList] = useState<Picked[]>([]);
  const togglePick = (s: CalSession) => setPicking((m) => {
    const n = new Map(m ?? []);
    if (n.has(s.id)) n.delete(s.id);
    else n.set(s.id, { id: s.id, booked: s.booked, label: `${shortDay(s.localDate)} · ${clock(s.localStartTime)} · ${s.classType.name}${s.instructor ? ` · ${s.instructor.name}` : ""}` });
    return n;
  });
  /** A class dragged to a new time, waiting for "Move it". */
  const [moving, setMoving] = useState<{ s: CalSession; date: string; startTime: string } | null>(null);
  const [reload, setReload] = useState(0);
  const [toast, say] = useToast();
  const nowMin = useNowMin(tz);

  // The studio's time zone (from its first location) decides what "today" is.
  useEffect(() => {
    api<{ id: string; name: string; timezone: string }[]>("GET", "/locations").then((l) => { setLocations(l); setTz(l[0]?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone); }, () => setTz(Intl.DateTimeFormat().resolvedOptions().timeZone));
    api<{ id: string; name: string; color: string }[]>("GET", "/class-types").then(setTypes, () => setTypes([]));
    if (staffView) api<{ id: string; firstName: string; lastName: string; role: string }[]>("GET", "/staff").then((s) => setInstructors(s.filter((x) => x.role !== "front_desk").map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}`.trim() }))), () => setInstructors([]));
  }, [staffView]);

  const today = tz ? todayIn(tz) : null;
  const view = (["day", "week", "month"].includes(params.get("view") ?? "") ? params.get("view") : "week") as View;
  const date = params.get("date") ?? today;
  const loc = params.get("location") ?? "";
  const instr = params.get("instructor") ?? "";
  const showCx = params.get("cancelled") === "1";
  const picked = new Set((params.get("types") ?? "").split(",").filter(Boolean));
  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  useEffect(() => {
    if (!date) return;
    let live = true;
    setLoading(true);
    const q = new URLSearchParams({ view, date, includeCancelled: String(showCx) });
    if (loc) q.set("locationId", loc);
    if (instr) q.set("instructorId", instr);
    api<Calendar>("GET", `/calendar?${q}`).then((c) => { if (live) { setCal(c); setErr(null); setLoading(false); } }, (e: ApiError) => { if (live) { setErr(e.message); setLoading(false); } });
    return () => { live = false; };
  }, [view, date, loc, instr, showCx, reload]);

  if (!date || !today) return <p className="loading">Loading…</p>;
  const shown = cal && picked.size ? { ...cal, sessions: cal.sessions.filter((s) => picked.has(s.classType.id)) } : cal;
  const move = (dir: number) => set({ date: view === "day" ? addDays(date, dir) : view === "week" ? addDays(date, 7 * dir) : addMonths(date, dir) });
  const label = view === "day" ? `${shortDay(date)} ${date.slice(0, 4)}` : view === "week" ? weekLabel(date) : monthLabel(date);

  return (
    <>
      <div className="pagehead"><h1>{staffView ? "Schedule" : "My schedule"}</h1>
        <div className="row">
          {(canEdit || role === "instructor") && <button type="button" className="btn" onClick={() => setCoverMany(true)}>{canEdit ? "Cover several classes" : "Ask for cover on several classes"}</button>}
          {canEdit && <button type="button" className="btn" aria-pressed={!!picking} onClick={() => { setPicking(null); setEditMany(true); }}>Edit many</button>}
          {canEdit && <button type="button" className="btn" onClick={() => setAdding({ date, appointment: true })}>+ New appointment</button>}
          {canEdit && <button type="button" className="btn primary" onClick={() => setAdding({ date })}>+ New class</button>}
        </div>
      </div>
      {coverMany && <CoverMany self={canEdit || !userId ? undefined : { userId }} onClose={() => setCoverMany(false)} onDone={(m) => { setCoverMany(false); say(m); setReload((n) => n + 1); }} />}
      {adding && <ClassForm preset={adding} onClose={() => setAdding(null)} onDone={(r) => { setAdding(null); say(r.message); setReload((n) => n + 1); if (r.date !== date) set({ date: r.date }); }} />}
      {editMany && today && <EditMany today={today} picked={pickedList}
        onPick={() => { setEditMany(false); setPicking(new Map()); say("Tap the classes you want to change, then press Next."); }}
        onClose={() => { setEditMany(false); setPickedList([]); }}
        onDone={(msg) => { setEditMany(false); setPickedList([]); say(msg); setReload((n) => n + 1); }} />}
      {picking && (
        <div className="pickbar" role="region" aria-label="Picked classes">
          <span><b>{plural(picking.size, "class", "classes")}</b> picked. Tap classes to pick or unpick them.</span>
          <span className="row" style={{ gap: 6 }}>
            <button type="button" className="btn ghost" onClick={() => { setPicking(null); setPickedList([]); }}>Stop picking</button>
            <button type="button" className="btn primary" disabled={!picking.size} onClick={() => { setPickedList([...picking.values()]); setPicking(null); setEditMany(true); }}>Next</button>
          </span>
        </div>
      )}
      {moving && <MoveClass m={moving} onClose={() => setMoving(null)} onDone={(msg) => { setMoving(null); say(msg); setReload((n) => n + 1); }} />}
      {toast}
      <div className="toolbar">
        <div className="datenav">
          <button type="button" className="iconbtn" aria-label={`Previous ${view}`} onClick={() => move(-1)}>‹</button>
          <button type="button" className="iconbtn" aria-label={`Next ${view}`} onClick={() => move(1)}>›</button>
          <button type="button" className="btn" onClick={() => set({ date: today })}>Today</button>
          <h2 aria-live="polite">{label}</h2>
        </div>
        <div className="seg" role="group" aria-label="View">
          {(["day", "week", "month"] as View[]).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => set({ view: v })}>{v[0]!.toUpperCase() + v.slice(1)}</button>)}
        </div>
        {(locations.length > 1 || (staffView && instructors.length > 1) || staffView) && (
          <div className="filters">
            {locations.length > 1 && <select aria-label="Location" value={loc} onChange={(e) => set({ location: e.target.value || null })}><option value="">All locations</option>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
            {staffView && instructors.length > 1 && <select aria-label="Instructor" value={instr} onChange={(e) => set({ instructor: e.target.value || null })}><option value="">All instructors</option>{instructors.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>}
            {staffView && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={showCx} onChange={(e) => set({ cancelled: e.target.checked ? "1" : null })} /> Show cancelled</label>}
          </div>
        )}
      </div>
      {types.length > 1 && (
        <div className="legend" role="group" aria-label="Show only these class types">
          {types.map((t) => (
            <button key={t.id} type="button" className="chip" style={{ ["--t" as string]: t.color }} aria-pressed={picked.has(t.id)}
              onClick={() => { const n = new Set(picked); if (n.has(t.id)) n.delete(t.id); else n.add(t.id); set({ types: [...n].join(",") || null }); }}>
              <span className="sw" />{t.name}
            </button>
          ))}
        </div>
      )}
      {err && <Notice kind="error" title="The schedule didn't load">{err}</Notice>}
      {!cal && !err && <p className="loading">Loading…</p>}
      {shown && (
        <PickContext.Provider value={picking ? { picked: new Set(picking.keys()), toggle: togglePick } : null}>
        <div className={`canvas${loading ? " stale" : ""}${picking ? " picking" : ""}`} aria-busy={loading}>
          {view === "month"
            ? phone ? <PhoneMonth cal={shown} date={date} today={today} staffView={staffView} onPick={(d) => set({ date: d })} onDay={(d) => set({ view: "day", date: d })} />
              : <Month cal={shown} date={date} today={today} staffView={staffView} onDay={(d) => set({ view: "day", date: d })} />
            : view === "week" && phone ? <DayList cal={shown} days={Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i))} today={today} staffView={staffView} />
            : <TimeGrid days={view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i))} sessions={shown.sessions} today={today} nowMin={nowMin} staffView={staffView} closedOn={(d) => closedOn(shown, d)} onSlot={canEdit && !phone && !picking ? (d, t) => setAdding({ date: d, startTime: t }) : undefined}  onMove={canEdit && !phone && !picking ? (s, d, t) => setMoving({ s, date: d, startTime: t }) : undefined} onRefuse={say} />}
        </div>
        </PickContext.Provider>
      )}
    </>
  );
}

const closedOn = (cal: Calendar, d: string) => cal.closures.filter((c) => c.startDate <= d && c.endDate >= d);
const forDay = (cal: Calendar, d: string) => cal.sessions.filter((s) => s.localDate === d).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

/** Edit many: while picking classes on the calendar, tapping a class picks it instead of opening it. */
export const PickContext = createContext<{ picked: Set<string>; toggle(s: CalSession): void } | null>(null);

/** A class as a row: time, colour, name, who and where, how full. */
export function ClassRow({ s, staffView }: { s: CalSession; staffView: boolean }) {
  const cx = s.status === "cancelled";
  const flags = s.flags.map(flagText).filter(Boolean);
  const pick = useContext(PickContext);
  const canPick = !!pick && !cx;
  return (
    <Link to={`/classes/${s.id}`} className={`crow ${cx ? "cx" : ""} ${canPick && pick!.picked.has(s.id) ? "pickedon" : ""}`} style={{ ["--t" as string]: s.color }}
      aria-pressed={canPick ? pick!.picked.has(s.id) : undefined} onClick={canPick ? (e) => { e.preventDefault(); pick!.toggle(s); } : undefined}>
      <span className="t"><b>{clock(s.localStartTime)}</b>{minutesBetween(s.startsAt, s.endsAt)} min</span>
      <span className="c" aria-hidden="true" />
      <span className="m"><b>{s.classType.name}</b>
        <span>{cx ? "Cancelled · " : ""}{staffView ? <>{s.instructor ? <><Avatar name={s.instructor.name} size="xs" />{s.instructor.name}</> : "No instructor yet"}{s.cover ? <span className="covertag">Cover</span> : null} · </> : ""}{s.roomName ? `${s.roomName}, ` : ""}{s.location.name}{flags.length ? <> · <span className="flag">{flags[0]}</span></> : null}</span>
      </span>
      {!cx && <span className="r"><b className={s.isFull ? "full" : ""}>{s.booked}/{s.capacity}</b>{s.waitlistCount ? `${s.waitlistCount} waiting` : s.isFull ? "Full" : ""}</span>}
    </Link>
  );
}

function DayList({ cal, days, today, staffView }: { cal: Calendar; days: string[]; today: string; staffView: boolean }) {
  return (
    <>
      {days.map((d) => {
        const list = forDay(cal, d), closed = closedOn(cal, d);
        return (
          <section key={d} aria-label={longDay(d)}>
            <h3 className={`dayhead ${d === today ? "today" : ""}`}>{d === today ? "Today" : shortDay(d)}<small>{list.length ? plural(list.length, "class", "classes") : days.length === 1 ? "" : "No classes"}</small>{closed.map((c) => <span key={c.id} className="closedtag">Closed: {c.name}</span>)}</h3>
            {list.map((s) => <ClassRow key={s.id} s={s} staffView={staffView} />)}
            {days.length === 1 && !list.length && <p className="empty">{closed.length ? "The studio is closed this day." : staffView ? "No classes this day." : "You're not teaching this day."}</p>}
          </section>
        );
      })}
    </>
  );
}

/** Whole weeks (Monday to Sunday) that the month touches. */
function monthDays(date: string) {
  const first = monthStart(date), start = weekStart(first), lastDay = addDays(addMonths(first, 1), -1);
  const days: string[] = [];
  for (let d = start; days.length < 42; d = addDays(d, 1)) { days.push(d); if (d >= lastDay && days.length % 7 === 0) break; }
  return days;
}

function Month({ cal, date, today, staffView, onDay }: { cal: Calendar; date: string; today: string; staffView: boolean; onDay(d: string): void }) {
  return (
    <div className="month">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((x) => <div key={x} className="mh">{x}</div>)}
      {monthDays(date).map((d) => {
        const list = forDay(cal, d), shown = list.slice(0, 3), closed = closedOn(cal, d);
        return (
          <button key={d} type="button" className={`mc ${sameMonth(d, date) ? "" : "out"} ${d === today ? "today" : ""}`} onClick={() => onDay(d)} aria-label={`${longDay(d)}: ${closed.length ? `closed, ${closed[0]!.name}, ` : ""}${plural(list.length, "class", "classes")}. Open the day.`}>
            <span className="n">{dayNum(d)}</span>
            {closed.map((c) => <span key={c.id} className="closedtag">Closed</span>)}
            {shown.map((s) => (
              <span key={s.id} className="mchip" style={{ ["--t" as string]: s.color, opacity: s.status === "cancelled" ? .6 : 1 }}>
                <i /><span><small>{clock(s.localStartTime)}{staffView && s.instructor ? ` · ${firstName(s.instructor.name)}` : ""}</small>{s.classType.name}</span>
              </span>
            ))}
            {list.length > shown.length && <span className="more">+{list.length - shown.length} more</span>}
          </button>
        );
      })}
    </div>
  );
}

function PhoneMonth({ cal, date, today, staffView, onPick, onDay }: { cal: Calendar; date: string; today: string; staffView: boolean; onPick(d: string): void; onDay(d: string): void }) {
  const list = useMemo(() => forDay(cal, date), [cal, date]);
  const closed = closedOn(cal, date);
  return (
    <>
      <div className="pmonth" role="group" aria-label="Choose a day">
        {["M", "T", "W", "T", "F", "S", "S"].map((x, i) => <span key={i} className="pmh" aria-hidden="true">{x}</span>)}
        {monthDays(date).map((d) => {
          const items = forDay(cal, d), shut = closedOn(cal, d).length > 0;
          return (
            <button key={d} type="button" className={`pmc ${sameMonth(d, date) ? "" : "out"} ${d === today ? "today" : ""} ${shut ? "closed" : ""}`} aria-pressed={d === date} onClick={() => onPick(d)} aria-label={`${longDay(d)}: ${shut ? "closed, " : ""}${items.length ? plural(items.length, "class", "classes") : "no classes"}`}>
              <span className="n">{dayNum(d)}</span>
              <span className="dots" aria-hidden="true">{items.slice(0, 4).map((s) => <i key={s.id} style={{ ["--t" as string]: s.color }} />)}</span>
            </button>
          );
        })}
      </div>
      <div className="pmday">
        <h3>{date === today ? "Today" : longDay(date)}</h3>
        <span className="muted">{list.length ? plural(list.length, "class", "classes") : ""}</span>
        <button type="button" className="linkbtn" onClick={() => onDay(date)}>Open the day</button>
        {closed.map((c) => <span key={c.id} className="closedtag">Closed: {c.name}</span>)}
      </div>
      {list.map((s) => <ClassRow key={s.id} s={s} staffView={staffView} />)}
      {!list.length && <p className="empty">{closed.length ? "The studio is closed this day." : staffView ? "No classes this day." : "You're not teaching this day."}</p>}
    </>
  );
}

/**
 * A class dragged to a new time (as in the preview): asks once, saying who'll be told, then moves
 * only this class (the rest of a series stays put). The API's own questions (a clash, an
 * instructor teaching elsewhere) follow if there are any.
 */
function MoveClass({ m, onClose, onDone }: { m: { s: CalSession; date: string; startTime: string }; onClose(): void; onDone(msg: string): void }) {
  const { s, date, startTime } = m;
  const confirm = useConfirm();
  const len = Math.max(15, minutesBetween(s.startsAt, s.endsAt));
  const [h, mm] = startTime.split(":").map(Number) as [number, number];
  const endMin = h * 60 + mm + len;
  const endTime = `${String(Math.floor(endMin / 60) % 24).padStart(2, "0")}:${String(endMin % 60).padStart(2, "0")}`;
  const people = s.booked + (s.waitlistCount ?? 0);
  const noun = s.isAppointment ? "appointment" : "class";
  const go = () => void confirm.run(
    (ack) => api("PATCH", `/sessions/${s.id}`, { changes: { date, startTime, endTime }, scope: "this", notifyClients: true, acknowledge: ack }),
    () => onDone(`Moved to ${shortDay(date)} at ${clock(startTime)}.${people ? ` ${plural(people, "person", "people")} told about the new time.` : ""}`),
  );
  return (
    <Modal title={`Move this ${noun}?`} onClose={onClose} onSubmit={(e) => { e.preventDefault(); go(); }} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep it where it is</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>Move it</button>
    </>}>
      <p style={{ margin: 0 }}>Move <b>{s.classType.name}</b> from {shortDay(s.localDate)} at {clock(s.localStartTime)} to <b>{shortDay(date)} at {clock(startTime)}</b>?</p>
      <p className="muted" style={{ margin: 0 }}>{people ? `${plural(people, "person who's booked or waiting", "people who are booked or waiting")} will be told about the new time.` : "Nobody is booked yet."} Only this {noun} moves; any others in its series stay where they are.</p>
      {confirm.node}
    </Modal>
  );
}
