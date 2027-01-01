import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { clock, dayNum, dowShort, minutesBetween, plural, shortDay } from "../lib/format";
import { Avatar } from "../components/ui";
import { PickContext, type CalSession } from "./Schedule";

/** The hour-by-hour calendar, as in the preview: a column per day, each class placed at its time and
 *  as tall as it is long. Classes at the same time sit side by side. A class's full name always
 *  shows: names wrap, and a block too short for its name first drops its second line, then grows
 *  taller (over the grid, with a shadow). */
const HOUR = 72;
const toMin = (hm: string) => { const [h, m] = hm.split(":").map(Number) as [number, number]; return h * 60 + m; };
export const flagText = (f: CalSession["flags"][number]) => (typeof f === "string" ? f : f.title ?? f.text ?? f.message ?? f.code ?? "");

interface Placed { s: CalSession; start: number; end: number; lane: number; lanes: number }
function layoutLanes(list: CalSession[]): Placed[] {
  const items = list.map((s) => { const start = toMin(s.localStartTime); return { s, start, end: start + Math.max(15, minutesBetween(s.startsAt, s.endsAt)), lane: 0, lanes: 1 }; })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: Placed[] = [], clusterEnd = 0;
  const flush = () => {
    const lanes: number[] = [];
    for (const e of cluster) {
      let i = lanes.findIndex((end) => end <= e.start);
      if (i < 0) { i = lanes.length; lanes.push(0); }
      lanes[i] = e.end; e.lane = i;
    }
    for (const e of cluster) e.lanes = lanes.length;
    cluster = []; clusterEnd = 0;
  };
  for (const e of items) {
    if (cluster.length && e.start >= clusterEnd) flush();
    cluster.push(e); clusterEnd = Math.max(clusterEnd, e.end);
  }
  if (cluster.length) flush();
  return items;
}

export interface GridProps {
  days: string[]; sessions: CalSession[]; today: string; nowMin: number; staffView: boolean;
  closedOn(d: string): { id: string; name: string }[];
  /** Double-clicking an empty time (people who can change the schedule): add a class there. */
  onSlot?(date: string, startTime: string): void;
  /** Dragging a class to another time or day (people who can change the schedule, with a mouse). */
  onMove?(s: CalSession, date: string, startTime: string): void;
  /** Said when a class is dropped somewhere it can't go. */
  onRefuse?(msg: string): void;
}
const SNAP = 15;
const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export function TimeGrid({ days, sessions, today, nowMin, staffView, closedOn, onSlot, onMove, onRefuse }: GridProps) {
  const single = days.length === 1;
  const byDay = days.map((d) => layoutLanes(sessions.filter((s) => s.localDate === d)));
  // 6am to 10pm, or wider when a class starts earlier or ends later.
  const all = byDay.flat();
  const first = Math.min(6, ...all.map((e) => Math.floor(e.start / 60)));
  const last = Math.min(24, Math.max(22, ...all.map((e) => Math.ceil(e.end / 60))));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const ref = useRef<HTMLDivElement>(null);

  // Make room for full names once the blocks are drawn (and again when the window changes size).
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const fit = () => {
      const evs = [...root.querySelectorAll<HTMLElement>(".ev")];
      for (const ev of evs) { ev.style.height = ev.dataset.h!; ev.classList.remove("nometa", "grown"); }
      for (const ev of evs) {
        const b = ev.firstElementChild as HTMLElement | null;
        if (!b || b.scrollHeight <= b.clientHeight + 1) continue;
        const top = ev.offsetTop, left = ev.offsetLeft, right = left + ev.offsetWidth;
        let room = ev.parentElement!.clientHeight - top;
        for (const o of evs) {
          if (o === ev || o.parentElement !== ev.parentElement || o.offsetTop <= top) continue;
          if (o.offsetLeft < right - 1 && o.offsetLeft + o.offsetWidth > left + 1) room = Math.min(room, o.offsetTop - top);
        }
        const full = b.scrollHeight + 4;
        if (full <= room) { ev.style.height = `${full}px`; continue; }
        ev.classList.add("nometa");
        if (b.scrollHeight <= b.clientHeight + 1) continue;
        ev.classList.add("grown");
        ev.style.height = `${b.scrollHeight + 4}px`;
      }
    };
    fit();
    let t = 0;
    const onResize = () => { clearTimeout(t); t = window.setTimeout(fit, 80); };
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("resize", onResize); clearTimeout(t); };
  });

  // Drag to move (as in the preview): press on a class and move the mouse; it snaps to the quarter
  // hour, shows the new time, and asks before moving. A plain click still opens the class.
  const drag = useRef<{ s: CalSession; x: number; y: number; grab: number; len: number; moving: boolean; el: HTMLElement } | null>(null);
  const swallow = useRef(false);
  const [ghost, setGhostState] = useState<{ date: string; start: number; len: number } | null>(null);
  const ghostRef = useRef<typeof ghost>(null);
  const setGhost = (g: typeof ghost) => { ghostRef.current = g; setGhostState(g); };
  const minAt = (col: HTMLElement, clientY: number) => first * 60 + ((clientY - col.getBoundingClientRect().top) / HOUR) * 60;
  useEffect(() => {
    if (!onMove) return;
    const move = (e: PointerEvent) => {
      const d = drag.current;
      if (!d) return;
      if (!d.moving) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
        d.moving = true;
        d.el.classList.add("dragging");
        document.body.classList.add("caldrag");
      }
      d.el.style.pointerEvents = "none";
      const col = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>(".dcol[data-date]");
      d.el.style.pointerEvents = "";
      if (!col) return;
      const raw = minAt(col, e.clientY) - d.grab;
      const start = Math.max(first * 60, Math.min(last * 60 - d.len, Math.round(raw / SNAP) * SNAP));
      setGhost({ date: col.dataset.date!, start, len: d.len });
    };
    const up = () => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      document.body.classList.remove("caldrag");
      d.el.classList.remove("dragging");
      if (!d.moving) return;
      swallow.current = true;
      setTimeout(() => { swallow.current = false; }, 0);
      const g = ghostRef.current;
      setGhost(null);
      if (g && (g.date !== d.s.localDate || hm(g.start) !== d.s.localStartTime.slice(0, 5))) {
        if (g.date < today || (g.date === today && g.start < nowMin)) onRefuse?.("Classes can't be moved to a time that has passed.");
        else onMove(d.s, g.date, hm(g.start));
      }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    return () => { document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); };
  });
  const grab = (s: CalSession, past: boolean) => onMove && s.status !== "cancelled" && !past ? (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.pointerType !== "mouse") return;
    const col = e.currentTarget.closest<HTMLElement>(".dcol");
    if (!col) return;
    drag.current = { s, x: e.clientX, y: e.clientY, grab: minAt(col, e.clientY) - toMin(s.localStartTime), len: Math.max(15, minutesBetween(s.startsAt, s.endsAt)), moving: false, el: e.currentTarget };
  } : undefined;

  const empty = single && !byDay[0]!.length;
  return (
    <div className="gridscroll">
      <div className={`wgrid ${single ? "single" : ""}`} style={{ ["--cols" as string]: days.length, ["--hour" as string]: `${HOUR}px` }} ref={ref}>
        <div className="wg-head">
          <div />
          {days.map((d, i) => {
            const n = byDay[i]!.filter((e) => e.s.status !== "cancelled").length;
            return (
              <div key={d} className={`dh ${d === today ? "today" : ""}`}>
                <span className="dow">{dowShort(d)}</span><span className="dnum">{dayNum(d)}</span>
                <span className="dcount">{n ? plural(n, "class", "classes") : ""}</span>
                {closedOn(d).map((c) => <span key={c.id} className="closedtag">Closed: {c.name}</span>)}
              </div>
            );
          })}
        </div>
        {empty && <div className="empty">{closedOn(days[0]!).length ? "The studio is closed this day." : staffView ? "No classes this day." : "You're not teaching this day."}</div>}
        <div className="wg-body">
          <div className="gutter" aria-hidden="true">{hours.map((h) => <div key={h} className="hr">{h === first ? "" : clock(`${h}:00`)}</div>)}</div>
          {days.map((d, i) => (
            <div key={d} data-date={d} className={`dcol ${d === today ? "today" : ""} ${closedOn(d).length ? "closed" : ""}`} style={{ height: hours.length * HOUR }} aria-label={shortDay(d)} role="group"
              onClickCapture={(ev) => { if (swallow.current) { ev.preventDefault(); ev.stopPropagation(); swallow.current = false; } }}
              onDoubleClick={onSlot ? (ev) => {
                if (ev.target !== ev.currentTarget) return;
                // To the quarter hour under the pointer.
                const y = ev.clientY - ev.currentTarget.getBoundingClientRect().top;
                const m = Math.min(23 * 60 + 45, first * 60 + Math.floor((y / HOUR) * 4) * 15);
                onSlot(d, `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`);
              } : undefined}>
              {d === today && nowMin >= first * 60 && nowMin <= last * 60 && <div className="nowline" style={{ top: (nowMin - first * 60) * (HOUR / 60) }} aria-hidden="true" />}
              {byDay[i]!.map((e) => { const past = d < today || (d === today && e.start <= nowMin); return <Block key={e.s.id} e={e} first={first} single={single} past={d < today || (d === today && e.end <= nowMin)} staffView={staffView} onGrab={grab(e.s, past)} />; })}
              {ghost && ghost.date === d && (
                <div className="evghost" aria-hidden="true" style={{ top: (ghost.start - first * 60) * (HOUR / 60), height: Math.max(24, ghost.len * (HOUR / 60)) }}>{clock(hm(ghost.start))} – {clock(hm(ghost.start + ghost.len))}</div>
              )}
            </div>
          ))}
        </div>
      </div>
      {onSlot && <p className="calhint">Double-click an empty time to add a class there.{onMove ? " Drag a class to move it." : ""}</p>}
    </div>
  );
}

function Block({ e, first, single, past, staffView, onGrab }: { e: Placed; first: number; single: boolean; past: boolean; staffView: boolean; onGrab?: (ev: React.PointerEvent<HTMLDivElement>) => void }) {
  const { s } = e;
  const pick = useContext(PickContext);
  const canPick = !!pick && s.status !== "cancelled";
  const top = (e.start - first * 60) * (HOUR / 60);
  const height = Math.max(24, (e.end - e.start) * (HOUR / 60));
  const cx = s.status === "cancelled";
  const flags = cx ? [] : s.flags.map(flagText).filter(Boolean);
  const onlyNoInstructor = s.flags.every((f) => typeof f !== "string" && f.code === "no_instructor");
  const where = s.roomName ? `${s.roomName}, ${s.location.name}` : s.location.name;
  const full = s.booked >= s.capacity;
  const cover = s.cover ? <span className="covertag" title="Standing in for the usual instructor">Cover</span> : null;
  const who = (avatar: boolean) => s.instructor
    ? <>{avatar && <Avatar name={s.instructor.name} size="xs" />}{s.instructor.name}{cover}</>
    : <>No instructor yet</>;
  const spots = <>{full ? <span className="full">{s.booked}/{s.capacity}</span> : `${s.booked}/${s.capacity}`}{s.waitlistCount ? ` · ${s.waitlistCount} waiting` : ""}</>;
  // Instructors see their own classes, so the room says more than their own name.
  const meta = cx ? "Cancelled" : staffView ? <>{who(false)} · {spots}</> : <>{where} · {spots}</>;
  const compact = height < 40, tight = height < 46;
  const right = cx
    ? <span className="evr"><span className="evcount">Cancelled</span></span>
    : <span className="evr"><span className="evcount"><b>{s.booked}</b>/{s.capacity}{s.waitlistCount ? ` · ${s.waitlistCount} waiting` : ""}</span><span className="bar"><span style={{ width: `${Math.min(100, (s.booked / Math.max(1, s.capacity)) * 100)}%` }} /></span></span>;
  const line2 = cx ? "Cancelled" : staffView ? <>{who(!tight)} · {where}</> : where;
  const inner = single
    ? tight
      ? <><span className="evline"><span className="et">{clock(s.localStartTime)}</span><span className="en">{s.classType.name}</span><span className="em">{line2}</span></span>{right}</>
      : <><span className="col"><span className="evtop"><span className="en">{s.classType.name}</span><span className="et">{clock(s.localStartTime)} – {clock(s.localEndTime)}</span>{s.isAppointment && <span className="evtag">Appointment</span>}</span><span className="em">{line2}</span></span>{right}</>
    : compact
      ? <span className="en"><span className="et">{clock(s.localStartTime)}</span>{s.classType.name}</span>
      : <><span className="et">{clock(s.localStartTime)}</span><span className="en">{s.classType.name}</span><span className="em">{meta}</span></>;
  const h = `${height}px`;
  return (
    <div className={`ev ${past ? "past" : ""} ${cx ? "cx" : ""} ${s.isAppointment ? "appt" : ""} ${single && tight ? "tight" : ""} ${onGrab ? "movable" : ""} ${canPick && pick!.picked.has(s.id) ? "pickedon" : ""}`} data-h={h} onPointerDown={onGrab}
      style={{ top, height: h, left: `${(e.lane / e.lanes) * 100}%`, width: `${100 / e.lanes}%`, ["--t" as string]: s.color }}>
      <Link to={`/classes/${s.id}`} draggable={false} onDragStart={(ev) => ev.preventDefault()} aria-pressed={canPick ? pick!.picked.has(s.id) : undefined} onClick={canPick ? (ev) => { ev.preventDefault(); pick!.toggle(s); } : undefined} aria-label={`${s.classType.name}, ${shortDay(s.localDate)} ${clock(s.localStartTime)}${cx ? ", cancelled" : ""}${flags.length ? `. ${flags.join(", ")}` : ""}`}>
        {inner}
        {flags.length > 0 && <span className={`flag ${onlyNoInstructor ? "info" : ""}`} title={flags.join(", ")} aria-hidden="true">{onlyNoInstructor ? "i" : "!"}</span>}
      </Link>
    </div>
  );
}
