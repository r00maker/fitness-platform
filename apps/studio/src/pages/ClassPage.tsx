import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { addDays, clock, minutesBetween, plural, shortDay } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { Modal } from "../components/Modal";
import { useConfirm } from "../components/Confirm";
import { CancelClass, ClassForm, type ExistingClass } from "../components/ClassForm";
import { ArrangeCover, AskForCover, AssignCover, EndCover } from "../components/Cover";
import { AddClient, CancelBooking, MoveBooking, RefundBooking, SpotGrid, canRefund, loadRules, useSpots, type Booked, type Rules } from "../components/Bookings";

type Attendance = "unmarked" | "present" | "no_show";
interface RosterRow extends Booked {
  status: string; attendance: Attendance;
  upFront?: { kind: string; text: string; color?: string }[];
  waiver?: { status: "complete" | "missing" | "not_required"; method?: string; recordedAt?: string; canMarkDone?: boolean; canUndo?: boolean } | null;
  /** Staff who can see the whole list (and instructors on their own classes) get these. */
  email?: string | null; phone?: string | null; spotLabel?: string | null;
  healthNotes?: { id: string; label: string; description: string; since: string }[];
  attendedCount?: number; classesWithInstructor?: number; favouriteInstructor?: boolean;
  tags?: { id: string; name: string; color: string }[]; moreTags?: number;
}
interface ClassDetail extends ExistingClass {
  className: string; status: string; localDate: string; localTime: string; displayDate: string; startsAt: string; endsAt: string;
  locationName: string; roomName?: string | null; timezone: string; booked: number; notes: string | null;
  instructor: { id: string; name: string } | null; cover: { forInstructor?: { name: string } | null } | null; cancelReason: string | null;
  spotSelection?: boolean;
  roster?: RosterRow[]; waitlist?: { id: string; clientId: string; firstName: string; lastName: string; status?: string; position?: number; mode?: string; offerExpiresAt?: string | null }[];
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
  /** Whose details are open (tap a name, as in the preview). */
  const [openRows, setOpenRows] = useState<Set<string>>(new Set());
  const toggle = (rid: string) => setOpenRows((o) => { const n = new Set(o); if (n.has(rid)) n.delete(rid); else n.add(rid); return n; });
  const [undoFor, setUndoFor] = useState<RosterRow | null>(null);
  const [spotsReload, setSpotsReload] = useState(0);
  const waiverAct = useConfirm();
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
  const { spots, cols } = useSpots({ id, spotSelection: c?.spotSelection, roomId: c?.roomId }, spotsReload);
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
  const doneAct = (msg: string) => { setAct(null); say(msg); void load(); setSpotsReload((n) => n + 1); };
  const moveSpot = async (r: RosterRow, to: number) => {
    try { const x = await api<{ spotLabel: string | null }>("PUT", `/bookings/${r.id}/spot`, { spot: to }); say(`${r.firstName} is on ${x.spotLabel ?? "the new spot"} now.`); void load(); setSpotsReload((n) => n + 1); }
    catch (e) { say((e as ApiError).message); }
  };
  // The waitlist by hand (owners and admins): book someone in now, or hold a free spot for them.
  const bookWaiting = (w: NonNullable<ClassDetail["waitlist"]>[number]) => {
    let out: { addedSpot?: boolean } = {};
    void wl.run(async (ack) => { out = await api("POST", `/waitlist/${w.id}/book`, { acknowledge: ack }); }, () => { say(`${name(w)} is booked in${out.addedSpot ? ", with a spot added for them" : ""}. They've been told.`); void load(); setSpotsReload((n) => n + 1); });
  };
  const holdFor = (w: NonNullable<ClassDetail["waitlist"]>[number]) => {
    let out: { holdMinutes?: number } = {};
    void wl.run(async (ack) => { out = await api("POST", `/waitlist/${w.id}/offer`, { acknowledge: ack }); }, () => { say(`A spot is held for ${w.firstName} for ${plural(out.holdMinutes ?? 0, "minute")}. They've been asked to confirm.`); void load(); });
  };
  const openSpots = c ? c.capacity - c.booked - (c.waitlist ?? []).filter((x) => x.status === "offered").length : 0;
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
          {waiverAct.node}
          {roster.length > 6 && <input type="search" aria-label="Find a name" placeholder="Find a name" value={q} onChange={(e) => setQ(e.target.value)} />}
          {roster.length ? (
            <ul className="plain people">
              {shown.map((r) => (
                <li key={r.id} className="person">
                  <div className="who">
                    <Avatar name={name(r)} />
                    <div style={{ minWidth: 0 }}>
                      <button type="button" className="pname" aria-expanded={openRows.has(r.id)} aria-controls={`pd-${r.id}`} onClick={() => toggle(r.id)}>
                        <b>{name(r)}</b>{r.favouriteInstructor && <span className="fav" title="This class's instructor is their favourite" aria-label="Favourite instructor">★</span>}<span className="chev" aria-hidden="true">›</span>
                      </button>
                      {(r.spotLabel || r.attendedCount) ? <span className="psub">{[r.spotLabel, r.attendedCount ? plural(r.attendedCount, "class", "classes") : ""].filter(Boolean).join(" · ")}</span> : null}
                      {(r.upFront?.length || r.source === "classpass") ? (
                        <span className="flags">
                          {r.upFront?.map((f, i) => <span key={i} className={`tag ${f.kind === "waiver_missing" ? "bad" : f.kind === "health" ? "warn" : f.kind === "first_class" ? "ok" : ""}`}>{f.text}</span>)}
                          {r.source === "classpass" && <span className="tag">ClassPass</span>}
                          {!!r.moreTags && <span className="tag" title="More tags: tap the name to see them">+{r.moreTags}</span>}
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
                  {openRows.has(r.id) && (
                    <PersonDetails r={r} instructor={c.instructor?.name ?? null} youTeach={!!userId && c.instructor?.id === userId} canOpenAccount={canEdit}
                      freeSpots={canEdit && !ended && !cancelled && spots ? spots.filter((x) => x.status === "free") : undefined} onSpot={(n) => void moveSpot(r, n)}
                      busy={waiverAct.busy}
                      onMarkWaiver={() => void waiverAct.run((ack) => api("POST", `/clients/${r.clientId}/waiver/mark-done`, { acknowledge: ack }), () => { say(`${r.firstName || "Their"} waiver is marked done.`); void load(); })}
                      onUndoWaiver={() => setUndoFor(r)} />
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
      {spots && spots.length > 0 && (
        <section className="card" aria-labelledby="roomT">
          <header><h2 id="roomT">Room layout</h2><span className="muted">{plural(spots.filter((x) => x.status !== "free").length, "spot")} taken of {spots.length}</span></header>
          <SpotGrid spots={spots} cols={cols} label="Room layout" />
          {canEdit && !ended && !cancelled && <span className="hint">To move someone, open their name above and choose another spot.</span>}
        </section>
      )}
      {!!c.waitlist?.length && (
        <section className="card" aria-labelledby="waitT">
          <header><h2 id="waitT">Waitlist</h2><span className="muted">{plural(c.waitlist.length, "person", "people")}</span></header>
          {wl.node}
          <ol className="plain people">{c.waitlist.map((w, i) => (
            <li key={w.id} className="person">
              <div className="who"><span className="pos" aria-hidden="true">{i + 1}</span><Avatar name={name(w)} /><div style={{ minWidth: 0 }}><b>{name(w)}</b>
                <span className="flags">
                  {w.status === "offered" ? <span className="tag ok">Spot held for them{w.offerExpiresAt ? ` until ${at(w.offerExpiresAt, c.timezone)}` : ""}</span>
                    : <span className="tag">{w.mode === "automatic" ? "Books automatically" : "Ask first"}</span>}
                </span>
                {canBook && !ended && (
                  <span className="pacts" role="group" aria-label={`Waitlist for ${name(w)}`}>
                    <button type="button" className="linkbtn" disabled={wl.busy} onClick={() => bookWaiting(w)}>Book in now</button>
                    {w.status !== "offered" && !started && openSpots > 0 && <button type="button" className="linkbtn" disabled={wl.busy} onClick={() => holdFor(w)}>Hold a spot</button>}
                  </span>
                )}
              </div></div>
              {canBook && <button type="button" className="btn sm" disabled={wl.busy} onClick={() => removeWaiting(w)} aria-label={`Remove ${name(w)} from the waitlist`}>Remove</button>}
            </li>
          ))}</ol>
        </section>
      )}
      {c.cancellations && studio?.role !== "instructor" && <p className="muted">{c.cancellations.summary.text}</p>}
      {undoFor && <UndoWaiver r={undoFor} onClose={() => setUndoFor(null)} onDone={(m) => { setUndoFor(null); say(m); void load(); }} />}
      {act?.kind === "add" && <AddClient c={c} rules={rules} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "cancel" && <CancelBooking c={c} r={act.r} rules={rules} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "move" && <MoveBooking c={c} r={act.r} onClose={() => setAct(null)} onDone={doneAct} />}
      {act?.kind === "refund" && <RefundBooking c={c} r={act.r} onClose={() => setAct(null)} onDone={doneAct} />}
      {toast}
    </>
  );
}

const paidText = (r: RosterRow) =>
  r.payment === "package" ? `${r.packageName ?? "A package"}${r.packageKind === "unlimited" ? " (unlimited)" : r.packageKind === "credits" ? " (1 class used)" : ""}`
    : r.payment === "complimentary" ? "Complimentary" : r.payment === "classpass" || r.bookedVia === "classpass" ? "ClassPass" : r.payment === "pay_later" ? "Pay at the studio" : "Not recorded";
const sinceText = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/**
 * A booked person's details, opened by tapping their name (as in the preview): waiver, health notes,
 * how they paid, how often they've come, contact details and tags. Owners and admins can open their
 * account from here.
 */
function PersonDetails({ r, instructor, youTeach, canOpenAccount, busy, onMarkWaiver, onUndoWaiver, freeSpots, onSpot }: {
  r: RosterRow; instructor: string | null; youTeach: boolean; canOpenAccount: boolean; busy: boolean; onMarkWaiver(): void; onUndoWaiver(): void;
  freeSpots?: { spot: number; label: string }[]; onSpot?(spot: number): void;
}) {
  const who = youTeach ? "you" : instructor?.split(" ")[0] ?? "";
  const w = r.waiver;
  return (
    <dl className="pdetail" id={`pd-${r.id}`} aria-label={`About ${name(r)}`}>
      {w && w.status !== "not_required" && <>
        <dt>Waiver</dt>
        <dd>
          {w.status === "complete" ? `Done${w.recordedAt ? ` ${sinceText(w.recordedAt)}` : ""}${w.method === "confirmed_by_staff" ? " (marked by staff)" : ""}` : r.source === "classpass" ? "Not done yet. Booked through ClassPass, so check it at the studio." : "Not done yet. Check it with them before class."}
          {w.canMarkDone && <> <button type="button" className="linkbtn" disabled={busy} onClick={onMarkWaiver}>Mark waiver done</button></>}
          {w.canUndo && <> <button type="button" className="linkbtn" onClick={onUndoWaiver}>Undo</button></>}
        </dd>
      </>}
      {!!r.healthNotes?.length && <>
        <dt>Health</dt>
        <dd>{r.healthNotes.map((h) => <span key={h.id} className="hn"><b>{h.label}</b> {h.description} <span className="muted">· since {sinceText(h.since)}</span></span>)}</dd>
      </>}
      {r.payment !== undefined && <><dt>Paid with</dt><dd>{paidText(r)}</dd></>}
      {r.attendedCount !== undefined && <>
        <dt>Attended</dt>
        <dd>
          {r.attendedCount ? `${plural(r.attendedCount, "class", "classes")}${r.classesWithInstructor && who ? ` · ${r.classesWithInstructor} with ${who}` : ""}` : "First class today"}
          {r.favouriteInstructor && who && <><br /><span className="fav">★</span> {youTeach ? "You're their favourite instructor" : `${who} is their favourite instructor`}</>}
        </dd>
      </>}
      {r.spotLabel && <><dt>Spot</dt><dd>{freeSpots && freeSpots.length && onSpot
        ? <select aria-label={`Spot for ${name(r)}`} value="" onChange={(e) => e.target.value && onSpot(Number(e.target.value))} style={{ width: "auto" }}>
            <option value="">{r.spotLabel} · move to…</option>
            {freeSpots.map((x) => <option key={x.spot} value={x.spot}>{x.label}</option>)}
          </select>
        : r.spotLabel}</dd></>}
      {r.phone !== undefined && <><dt>Phone</dt><dd>{r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : <span className="muted">Not given</span>}</dd></>}
      {r.email !== undefined && <><dt>Email</dt><dd className="wrap">{r.email ? <a href={`mailto:${r.email}`}>{r.email}</a> : <span className="muted">Not given</span>}</dd></>}
      {r.tags && <><dt>Tags</dt><dd>{r.tags.length ? <span className="flags">{r.tags.map((t) => <span key={t.id} className="ctag" style={{ ["--c" as string]: t.color }}>{t.name}</span>)}</span> : <span className="muted">None</span>}</dd></>}
      {canOpenAccount && <><dt></dt><dd><Link to={`/clients/${r.clientId}`} className="btn sm">Open their account →</Link></dd></>}
    </dl>
  );
}

/** Undo a waiver marked done by mistake (owners and admins), with a reason. */
function UndoWaiver({ r, onClose, onDone }: { r: RosterRow; onClose(): void; onDone(msg: string): void }) {
  const [reason, setReason] = useState("");
  const confirm = useConfirm();
  const save = () => void confirm.run(() => api("POST", `/clients/${r.clientId}/waiver/undo`, { reason: reason.trim() }), () => onDone(`Waiver undone. ${r.firstName || "They"} will be asked to do it again before their next class.`));
  return (
    <Modal title="Undo waiver" onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep it</button>
      <button type="submit" className="btn danger" disabled={confirm.busy || reason.trim().length < 3}>Undo waiver</button>
    </>}>
      <p style={{ margin: 0 }}>Only do this if it was marked done by mistake. {r.firstName || "They"} will need to do the waiver again before their next class.</p>
      <label className="fld">Reason
        <input type="text" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Marked for the wrong person" />
      </label>
      {confirm.node}
    </Modal>
  );
}
