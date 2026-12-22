import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { addDays, clock, minutesBetween, plural, shortDay } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { CancelClass, ClassForm, type ExistingClass } from "../components/ClassForm";
import { ArrangeCover, AskForCover, AssignCover, EndCover } from "../components/Cover";
import { AddClient, CancelBooking, MoveBooking, RefundBooking, canRefund, loadRules, type Booked, type Rules } from "../components/Bookings";

type Attendance = "unmarked" | "present" | "no_show";
interface RosterRow extends Booked {
  status: string; attendance: Attendance;
  upFront?: { kind: string; text: string; color?: string }[]; waiver?: { status: string } | null;
}
interface ClassDetail extends ExistingClass {
  className: string; status: string; localDate: string; localTime: string; displayDate: string; startsAt: string; endsAt: string;
  locationName: string; roomName?: string | null; timezone: string; booked: number; notes: string | null;
  instructor: { id: string; name: string } | null; cover: { forInstructor?: { name: string } | null } | null; cancelReason: string | null;
  roster?: RosterRow[]; waitlist?: { id: string; clientId: string; firstName: string; lastName: string; status?: string; position?: number }[];
  attendanceWindow?: { opensAt: string; locksAt: string; locked: boolean };
  cancellations?: { summary: { text: string } };
  coverRequest?: { id: string; status: string; requestedBy: string } | null;
}
const name = (r: { firstName: string; lastName: string }) => `${r.firstName} ${r.lastName}`.trim();
/** A moment in the studio's time zone, the way the app says times: "Mon 6am", "Tue 12:30pm". */
const at = (iso: string, timeZone: string) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.weekday} ${clock(`${parts.hour}:${parts.minute}`)}`;
};

/** One class: when and where, who's booked, and check-in (attendance). */
export function ClassPage() {
  const { id = "" } = useParams();
  const { studio, userId } = useSession();
  const [c, setC] = useState<ClassDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [toast, say] = useToast();
  const confirm = useConfirm();
  const dup = useConfirm();
  const [editing, setEditing] = useState<"edit" | "cancel" | "cover" | "assign" | "change" | "end" | null>(null);
  // Booking for clients: which dialog is open, and for whom.
  const [act, setAct] = useState<{ kind: "add" } | { kind: "move" | "cancel" | "refund"; r: RosterRow } | null>(null);
  const [rules, setRules] = useState<Rules | null>(null);
  const wl = useConfirm();
  const canEdit = studio?.role === "owner" || studio?.role === "admin";
  useEffect(() => { if (canEdit) loadRules().then(setRules, () => setRules(null)); }, [canEdit]);
  const load = useCallback(() => api<ClassDetail>("GET", `/sessions/${id}`).then((x) => { setC(x); setErr(null); }, (e: ApiError) => setErr(e.status === 404 ? "This class isn't on your schedule." : e.message)), [id]);
  useEffect(() => { void load(); }, [load]);
  if (err) return <><Link to="/schedule">← Schedule</Link><Notice kind="error" title="Class not found">{err}</Notice></>;
  if (!c) return <p className="loading">Loading…</p>;

  const now = Date.now();
  const roster = (c.roster ?? []).filter((r) => r.status === "confirmed");
  const win = c.attendanceWindow;
  const open = !!win && now >= Date.parse(win.opensAt);
  const locked = !!win?.locked;
  const started = now >= Date.parse(c.startsAt);
  const inn = roster.filter((r) => r.attendance === "present").length;
  const ns = roster.filter((r) => r.attendance === "no_show").length;
  const shown = roster.filter((r) => !q.trim() || name(r).toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => name(a).localeCompare(name(b)));
  const cancelled = c.status === "cancelled";
  const ownClass = studio?.role === "instructor" && !!userId && c.instructor?.id === userId;
  /** Who is covering this class, and for whom (changed or ended from here until it starts). */
  const covering = c.instructor && c.cover?.forInstructor ? { name: c.instructor.name, forName: c.cover.forInstructor.name } : undefined;
  const ended = now >= Date.parse(c.endsAt);
  const canBook = canEdit && !cancelled;
  const doneAct = (msg: string) => { setAct(null); say(msg); void load(); };
  const removeWaiting = (w: NonNullable<ClassDetail["waitlist"]>[number]) =>
    void wl.run(() => api("DELETE", `/waitlist/${w.id}`), () => { say(`${name(w)} is off the waitlist.`); void load(); });

  const mark = (r: RosterRow, value: Attendance) => {
    const next: Attendance = r.attendance === value ? "unmarked" : value;
    void confirm.run((ack) => api("PUT", `/bookings/${r.id}/attendance`, { attendance: next, acknowledge: ack }), () => {
      say(next === "present" ? `${r.firstName} is checked in.` : next === "no_show" ? `${r.firstName} marked as a no-show.` : `Undone: ${r.firstName} isn't marked yet.`);
      if (q) setQ("");
      void load();
    });
  };
  const markRest = (value: "present" | "no_show") => {
    void confirm.run((ack) => api("POST", `/sessions/${c.id}/attendance/mark-all`, { attendance: value, acknowledge: ack }), () => {
      say(value === "present" ? "Everyone not marked yet is checked in." : "Everyone not here is marked as a no-show.");
      void load();
    });
  };

  return (
    <>
      <Link to={`/schedule?view=day&date=${c.localDate}`}>← {c.displayDate}</Link>
      <div className="classhead" style={{ ["--t" as string]: "var(--accent)" }}>
        <h1>{c.className}{cancelled && <span className="tag bad" style={{ marginLeft: 8, verticalAlign: "middle" }}>Cancelled</span>}</h1>
        <span className="muted">{c.displayDate}, {clock(c.localTime)} · {minutesBetween(c.startsAt, c.endsAt)} min · {c.roomName ? `${c.roomName}, ` : ""}{c.locationName}</span>
        <span>{c.instructor ? <>With <b>{c.instructor.name}</b>{c.cover?.forInstructor ? <> <span className="covertag">Cover</span> for {c.cover.forInstructor.name}</> : ""}</> : <span className="tag warn">No instructor yet</span>}</span>
      </div>
      {canEdit && !cancelled && (
        <div className="row actions" role="group" aria-label="Class actions">
          <button type="button" className="btn" onClick={() => setEditing("edit")}>Edit</button>
          <button type="button" className="btn" disabled={dup.busy} onClick={() => { const d = addDays(c.localDate, 7); void dup.run((ack) => api("POST", `/sessions/${c.id}/duplicate`, { dates: [d], acknowledge: ack }), () => say(`Copied to ${shortDay(d)} at ${clock(c.localTime)}.`)); }}>Duplicate to next week</button>
          {!started && covering && <>
            <button type="button" className="btn" onClick={() => setEditing("change")}>Change cover</button>
            <button type="button" className="btn" onClick={() => setEditing("end")}>End cover</button>
          </>}
          {!started && !covering && !c.coverRequest && <button type="button" className="btn" onClick={() => setEditing("cover")}>Arrange cover</button>}
          <button type="button" className="btn danger" onClick={() => setEditing("cancel")}>Cancel class</button>
        </div>
      )}
      {ownClass && !cancelled && !started && !c.coverRequest && (
        <div className="row actions" role="group" aria-label="Class actions">
          <button type="button" className="btn" onClick={() => setEditing("cover")}>Ask for cover</button>
        </div>
      )}
      {c.coverRequest && !cancelled && !started && (canEdit || ownClass) && (
        <Notice kind="info" title="Cover requested">
          {canEdit ? "Instructors have been asked. Approve whoever offers on " : "Your admin is arranging who covers. You'll be told by email and push once it's sorted. See "}
          <Link to="/cover">Cover requests</Link>{canEdit ? ", or give the class to someone now." : "."}
          {canEdit && <span className="row" style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={() => setEditing("assign")}>Assign cover</button></span>}
        </Notice>
      )}
      {dup.node}
      {editing === "cover" && (canEdit
        ? <ArrangeCover c={c} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />
        : <AskForCover c={c} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />)}
      {editing === "change" && covering && <AssignCover c={c} covering={covering} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />}
      {editing === "end" && covering && <EndCover c={c} covering={covering} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />}
      {editing === "assign" && <AssignCover c={c} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />}
      {editing === "edit" && <ClassForm existing={c} onClose={() => setEditing(null)} onDone={(r) => { setEditing(null); say(r.message); void load(); }} />}
      {editing === "cancel" && <CancelClass c={c} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); void load(); }} />}
      {cancelled && c.cancelReason && <Notice kind="warn" title="Why it was cancelled">{c.cancelReason}</Notice>}
      {c.notes && <Notice kind="info" title="Notes for the class">{c.notes}</Notice>}
      <div className="facts">
        <div className="fact"><b>{c.booked}/{c.capacity}</b><span>Booked</span></div>
        <div className="fact"><b>{c.waitlist?.length ?? 0}</b><span>Waiting</span></div>
        <div className="fact"><b>{inn}</b><span>Checked in{ns ? ` · ${ns} no-show` : ""}</span></div>
      </div>
      {c.roster && (
        <section className="card" aria-labelledby="rosterT">
          <header><h2 id="rosterT">Who's coming</h2><span className="muted">{plural(roster.length, "person", "people")}</span>
            {canBook && !ended && <button type="button" className="btn primary sm push" onClick={() => setAct({ kind: "add" })}>+ Add client</button>}
          </header>
          {!cancelled && win && (
            <span className="muted" style={{ fontSize: 13 }}>
              {!open ? `Check-in opens ${at(win.opensAt, c.timezone)}, an hour before class.` : locked ? `Attendance locked ${at(win.locksAt, c.timezone)}. Changes now add or remove no-show fees.` : `Check-in is open until ${at(win.locksAt, c.timezone)}.`}
            </span>
          )}
          {confirm.node}
          {roster.length > 6 && <input type="search" aria-label="Find a name" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} />}
          {roster.length ? (
            <ul className="plain people">
              {shown.map((r) => (
                <li key={r.id} className="person">
                  <div className="who">
                    <Avatar name={name(r)} />
                    <div style={{ minWidth: 0 }}>
                      <b>{name(r)}</b>
                      {(r.upFront?.length || r.source === "classpass") ? (
                        <span className="flags">
                          {r.upFront?.map((f, i) => <span key={i} className={`tag ${f.kind === "waiver_missing" ? "bad" : f.kind === "health" ? "warn" : f.kind === "first_class" ? "ok" : ""}`}>{f.text}</span>)}
                          {r.source === "classpass" && <span className="tag">ClassPass</span>}
                        </span>
                      ) : null}
                      {canBook && (
                        <span className="pacts" role="group" aria-label={`Booking for ${name(r)}`}>
                          {!ended ? <>
                            {r.bookedVia !== "classpass" && <button type="button" className="linkbtn" onClick={() => setAct({ kind: "move", r })}>Move</button>}
                            <button type="button" className="linkbtn danger" onClick={() => setAct({ kind: "cancel", r })}>Cancel booking</button>
                          </> : canRefund(r) && <button type="button" className="linkbtn" onClick={() => setAct({ kind: "refund", r })}>Refund</button>}
                        </span>
                      )}
                    </div>
                  </div>
                  {!cancelled && (
                    <span className="att" role="group" aria-label={`Attendance for ${name(r)}`}>
                      <button type="button" className="in" aria-pressed={r.attendance === "present"} disabled={!open || confirm.busy} onClick={() => mark(r, "present")}>{r.attendance === "present" ? "✓ In" : "Check in"}</button>
                      {started && <button type="button" className="ns" aria-pressed={r.attendance === "no_show"} disabled={!open || confirm.busy} onClick={() => mark(r, "no_show")}>No-show</button>}
                    </span>
                  )}
                </li>
              ))}
              {!shown.length && <li className="muted" style={{ padding: "10px 0" }}>Nobody by that name is booked.</li>}
            </ul>
          ) : <p className="muted">Nobody's booked yet.</p>}
          {open && !locked && !cancelled && roster.some((r) => r.attendance === "unmarked") && (
            <div className="row">
              <button type="button" className="btn" disabled={confirm.busy} onClick={() => markRest("present")}>Check in everyone not marked</button>
              {started && <button type="button" className="btn" disabled={confirm.busy} onClick={() => markRest("no_show")}>Mark everyone not here as no-show</button>}
            </div>
          )}
        </section>
      )}
      {!!c.waitlist?.length && (
        <section className="card" aria-labelledby="waitT">
          <header><h2 id="waitT">Waitlist</h2><span className="muted">{plural(c.waitlist.length, "person", "people")}</span></header>
          {wl.node}
          <ol className="plain people">{c.waitlist.map((w, i) => (
            <li key={w.id} className="person">
              <div className="who"><span className="pos" aria-hidden="true">{i + 1}</span><Avatar name={name(w)} /><div style={{ minWidth: 0 }}><b>{name(w)}</b>{w.status === "offered" && <span className="flags"><span className="tag ok">Spot held for them</span></span>}</div></div>
              {canBook && <button type="button" className="btn sm" disabled={wl.busy} onClick={() => removeWaiting(w)} aria-label={`Remove ${name(w)} from the waitlist`}>Remove</button>}
            </li>
          ))}</ol>
        </section>
      )}
      {c.cancellations && studio?.role !== "instructor" && <p className="muted">{c.cancellations.summary.text}</p>}
      {act?.kind === "add" && <AddClient c={c} rules={rules} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "cancel" && <CancelBooking c={c} r={act.r} rules={rules} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "move" && <MoveBooking c={c} r={act.r} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "refund" && <RefundBooking c={c} r={act.r} onClose={() => setAct(null)} onDone={doneAct} />}
      {toast}
    </>
  );
}
