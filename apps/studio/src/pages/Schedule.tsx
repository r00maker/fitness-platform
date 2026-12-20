import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { addDays, addMonths, clock, dayNum, dowShort, longDay, minutesBetween, monthLabel, monthStart, plural, sameMonth, shortDay, todayIn, weekLabel, weekStart } from "../lib/format";
import { useSession } from "../lib/session";
import { Notice } from "../components/ui";

export interface CalSession {
  id: string; startsAt: string; endsAt: string; localDate: string; localStartTime: string; localEndTime: string;
  status: "scheduled" | "cancelled" | string; color: string;
  classType: { id: string; name: string; kind: string };
  location: { id: string; name: string }; roomName: string | null;
  instructor: { id: string; name: string } | null; cover: unknown;
  capacity: number; booked: number; spotsLeft: number; isFull: boolean; waitlistCount: number; isAppointment: boolean;
  flags: (string | { code?: string; text?: string; message?: string })[];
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
const flagText = (f: CalSession["flags"][number]) => (typeof f === "string" ? f : f.text ?? f.message ?? f.code ?? "");
const firstName = (n: string) => n.split(" ")[0]!;

export function Schedule() {
  const { studio } = useSession();
  const staffView = studio?.role !== "instructor";
  const [params, setParams] = useSearchParams();
  const [tz, setTz] = useState<string | null>(null);
  const [locations, setLocations] = useState<{ id: string; name: string; timezone: string }[]>([]);
  const [instructors, setInstructors] = useState<{ id: string; name: string }[]>([]);
  const [cal, setCal] = useState<Calendar | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const phone = usePhone();

  // The studio's time zone (from its first location) decides what "today" is.
  useEffect(() => {
    api<{ id: string; name: string; timezone: string }[]>("GET", "/locations").then((l) => { setLocations(l); setTz(l[0]?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone); }, () => setTz(Intl.DateTimeFormat().resolvedOptions().timeZone));
    if (staffView) api<{ id: string; firstName: string; lastName: string; role: string }[]>("GET", "/staff").then((s) => setInstructors(s.filter((x) => x.role !== "front_desk").map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}`.trim() }))), () => setInstructors([]));
  }, [staffView]);

  const today = tz ? todayIn(tz) : null;
  const view = (["day", "week", "month"].includes(params.get("view") ?? "") ? params.get("view") : "week") as View;
  const date = params.get("date") ?? today;
  const loc = params.get("location") ?? "";
  const instr = params.get("instructor") ?? "";
  const showCx = params.get("cancelled") === "1";
  const set = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) (v ? p.set(k, v) : p.delete(k));
    setParams(p, { replace: true });
  };

  useEffect(() => {
    if (!date) return;
    let live = true;
    setCal(null);
    const q = new URLSearchParams({ view, date, includeCancelled: String(showCx) });
    if (loc) q.set("locationId", loc);
    if (instr) q.set("instructorId", instr);
    api<Calendar>("GET", `/calendar?${q}`).then((c) => live && (setCal(c), setErr(null)), (e: ApiError) => live && setErr(e.message));
    return () => { live = false; };
  }, [view, date, loc, instr, showCx]);

  if (!date || !today) return <p className="loading">Loading…</p>;
  const move = (dir: number) => set({ date: view === "day" ? addDays(date, dir) : view === "week" ? addDays(date, 7 * dir) : addMonths(date, dir) });
  const label = view === "day" ? longDay(date) : view === "week" ? weekLabel(date) : monthLabel(date);

  return (
    <>
      <div className="pagehead"><h1>{staffView ? "Schedule" : "My schedule"}</h1></div>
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
      {err && <Notice kind="error" title="The schedule didn't load">{err}</Notice>}
      {!cal && !err && <p className="loading">Loading…</p>}
      {cal && (
        <div className="canvas">
          {view === "month"
            ? phone ? <PhoneMonth cal={cal} date={date} today={today} staffView={staffView} onPick={(d) => set({ date: d })} onDay={(d) => set({ view: "day", date: d })} />
              : <Month cal={cal} date={date} today={today} staffView={staffView} onDay={(d) => set({ view: "day", date: d })} />
            : view === "week" && !phone ? <Week cal={cal} date={date} today={today} staffView={staffView} />
            : <DayList cal={cal} days={view === "day" ? [date] : Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i))} today={today} staffView={staffView} />}
        </div>
      )}
    </>
  );
}

const closedOn = (cal: Calendar, d: string) => cal.closures.filter((c) => c.startDate <= d && c.endDate >= d);
const forDay = (cal: Calendar, d: string) => cal.sessions.filter((s) => s.localDate === d).sort((a, b) => a.startsAt.localeCompare(b.startsAt));

/** A class as a row: time, colour, name, who and where, how full. */
export function ClassRow({ s, staffView }: { s: CalSession; staffView: boolean }) {
  const cx = s.status === "cancelled";
  const flags = s.flags.map(flagText).filter(Boolean);
  return (
    <Link to={`/classes/${s.id}`} className={`crow ${cx ? "cx" : ""}`} style={{ ["--t" as string]: s.color }}>
      <span className="t"><b>{clock(s.localStartTime)}</b>{minutesBetween(s.startsAt, s.endsAt)} min</span>
      <span className="c" aria-hidden="true" />
      <span className="m"><b>{s.classType.name}</b>
        <span>{cx ? "Cancelled · " : ""}{staffView ? `${s.instructor?.name ?? "No instructor"} · ` : ""}{s.roomName ? `${s.roomName}, ` : ""}{s.location.name}{flags.length ? <> · <span className="flag">{flags[0]}</span></> : null}</span>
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

function Week({ cal, date, today, staffView }: { cal: Calendar; date: string; today: string; staffView: boolean }) {
  const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart(date), i));
  return (
    <div className="wkgrid">
      {days.map((d) => {
        const list = forDay(cal, d), closed = closedOn(cal, d);
        return (
          <section key={d} className={`wkcol ${d === today ? "today" : ""}`} aria-label={longDay(d)}>
            <header><small>{dowShort(d)}</small><b>{dayNum(d)}</b></header>
            <div className="list">
              {closed.map((c) => <span key={c.id} className="closedtag">Closed: {c.name}</span>)}
              {list.map((s) => (
                <Link key={s.id} to={`/classes/${s.id}`} className={`ev ${s.status === "cancelled" ? "cx" : ""}`} style={{ ["--t" as string]: s.color }}>
                  <span className="et">{clock(s.localStartTime)}</span>
                  <b>{s.classType.name}</b>
                  <span className="es">{staffView && s.instructor ? `${firstName(s.instructor.name)} · ` : ""}{s.booked}/{s.capacity}</span>
                </Link>
              ))}
              {!list.length && !closed.length && <span className="muted" style={{ fontSize: 12, padding: "2px 2px" }}>No classes</span>}
            </div>
          </section>
        );
      })}
    </div>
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
