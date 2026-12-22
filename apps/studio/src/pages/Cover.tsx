import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { clock } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { AssignCover, EndCover, type CoverClass } from "../components/Cover";

interface Request {
  id: string; status: "open" | "awaiting_approval" | "filled" | "cancelled"; reason: string | null; requestedBy: string;
  approvalMode: "automatic" | "manual";
  session: { sessionId: string; className: string; locationName: string; displayDate: string; localTime: string; startsAt: string; color: string | null };
  requestedByName: string | null; arrangedByManager: boolean; originalInstructorName: string | null; filledByName: string | null;
  asked: { id: string; name: string; reply: "accepted" | "declined" | null }[];
  yourReply: "accepted" | "declined" | null; youWereAsked: boolean;
}
const first = (n: string | null) => (n ?? "").split(" ")[0] || "them";
const toClass = (r: Request): CoverClass => ({ id: r.session.sessionId, className: r.session.className, displayDate: r.session.displayDate, localTime: r.session.localTime });

/**
 * Cover requests. Owners and admins: every class that needs cover (approve whoever offers, assign
 * someone, or cancel), and what's been covered. Instructors: requests asked of them, and their own.
 */
export function Cover() {
  const { studio, userId } = useSession();
  const manager = studio?.role === "owner" || studio?.role === "admin";
  const [open, setOpen] = useState<Request[] | null>(null);
  const [filled, setFilled] = useState<Request[]>([]);
  const [mode, setMode] = useState<"automatic" | "manual" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [assign, setAssign] = useState<Request | null>(null);
  const [change, setChange] = useState<Request | null>(null);
  const [end, setEnd] = useState<Request | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    api<Request[]>("GET", "/substitute-requests").then((x) => { setOpen(x); setErr(null); }, (e: ApiError) => setErr(e.message));
    api<Request[]>("GET", "/substitute-requests?status=filled&upcoming=true").then(setFilled, () => setFilled([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (manager) api<{ substituteApproval?: "automatic" | "manual" }>("GET", "/settings").then((s) => setMode(s.substituteApproval ?? null), () => setMode(null)); }, [manager]);

  const go = (path: string, msg: string, body: unknown = {}) => void act.run((ack) => api("POST", path, { ...(body as object), acknowledge: ack }), () => { say(msg); load(); });
  if (err) return <Notice kind="error" title="Cover requests didn't load">{err}</Notice>;
  if (!open) return <p className="loading">Loading…</p>;

  const mine = (r: Request) => r.requestedBy === userId;
  const covers = (r: Request) => ({ name: r.filledByName ?? "The cover instructor", forName: r.originalInstructorName ?? "the usual instructor" });
  const card = (r: Request) => {
    const live = r.status === "open" || r.status === "awaiting_approval";
    const ownReq = !manager && mine(r);
    const [cls, label] = r.status === "filled" ? ["ok", "Covered"]
      : r.status === "awaiting_approval" ? (manager ? ["warn", "Needs your approval"] : ownReq ? ["", "Admin is arranging cover"] : ["", "Waiting for admin approval"])
        : ownReq ? ["", "Admin is arranging cover"] : ["warn", "Waiting for replies"];
    const accepted = r.asked.filter((a) => a.reply === "accepted");
    return (
      <article key={r.id} className="card reqcard" style={{ ["--t" as string]: r.session.color ?? "var(--accent)" }} aria-label={`${r.session.className}, ${r.session.displayDate}`}>
        <div className="when"><span className={`tag ${cls}`}>{label}</span><b>{r.session.className}</b><span className="muted">{r.session.displayDate}, {clock(r.session.localTime)} · {r.session.locationName}</span></div>
        <div className="who">
          <span>{r.arrangedByManager ? <>Arranged by {r.requestedByName ?? "an admin"}{r.originalInstructorName ? <> for <b>{r.originalInstructorName}</b></> : ""}</> : <>Asked by <b>{r.requestedByName}</b></>}{r.reason ? `: “${r.reason}”` : ""}</span>
          {r.status === "filled" && <span>Covered by <b>{r.filledByName}</b></span>}
        </div>
        {live && !ownReq && r.asked.length > 0 && (
          <div className="row" aria-label="Replies">
            {r.asked.map((a) => <span key={a.id} className={`resp ${a.reply === "accepted" ? "yes" : a.reply === "declined" ? "no" : ""}`}><Avatar name={a.name} size="xs" />{a.name} · {a.reply === "accepted" ? "can cover" : a.reply === "declined" ? "can't" : "no reply yet"}</span>)}
          </div>
        )}
        <div className="row">
          {manager && live && accepted.map((a) => (
            <button key={a.id} type="button" className="btn primary sm" disabled={act.busy} onClick={() => go(`/substitute-requests/${r.id}/approve`, `${a.name} is covering. They, ${first(r.originalInstructorName)} and booked clients have been told.`, { instructorId: a.id })}>Approve {first(a.name)}</button>
          ))}
          {manager && live && <button type="button" className="btn sm" onClick={() => setAssign(r)}>Assign someone</button>}
          {!manager && live && r.youWereAsked && !r.yourReply && <>
            <button type="button" className="btn primary sm" disabled={act.busy} onClick={() => go(`/substitute-requests/${r.id}/accept`, r.approvalMode === "automatic" ? "Thanks! If you were first, the class is yours. You'll be told by email and push." : "Thanks! An admin will confirm, and you'll get an email and push when they do.")}>I can cover</button>
            <button type="button" className="btn sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/substitute-requests/${r.id}/decline`, {}), () => { say("Thanks for letting us know."); load(); })}>I can't</button>
          </>}
          {!manager && r.yourReply && live && <span className="muted">{r.yourReply === "accepted" ? "You said you can cover. An admin will confirm." : "You said you can't cover this one."}</span>}
          {manager && r.status === "filled" && <>
            <button type="button" className="btn sm" onClick={() => setChange(r)}>Change cover</button>
            <button type="button" className="btn sm" onClick={() => setEnd(r)}>End cover</button>
          </>}
          {live && (manager || mine(r)) && <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => void act.run(() => api("POST", `/substitute-requests/${r.id}/cancel`, {}), () => { say("Cover request cancelled. Everyone who was asked has been told."); load(); })}>Cancel request</button>}
          <Link className="btn ghost sm" to={`/classes/${r.session.sessionId}`}>Open class</Link>
        </div>
      </article>
    );
  };
  const section = (title: string, list: Request[], empty: string) => (
    <section className="covergrp" aria-label={title}>
      <h2>{title}</h2>
      {list.length ? list.map(card) : <div className="card"><span className="muted">{empty}</span></div>}
    </section>
  );

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Cover requests</h1>
          <p className="muted">{manager
            ? mode === "automatic" ? "Cover is given to the first instructor who accepts." : mode === "manual" ? "Cover is approved by an owner or admin." : "Classes that need another instructor."
            : "Classes other instructors need covering, and your own requests."}</p>
        </div>
      </div>
      {act.node}
      {manager ? <>
        {section("Needs attention", open, "No classes need cover right now. To arrange cover, open a class and choose Arrange cover.")}
        {section("Covered", filled, "Nothing covered coming up.")}
      </> : <>
        {section("Asked of you", open.filter((r) => !mine(r) && r.youWereAsked), "Nothing waiting for you.")}
        {section("Your requests", [...open, ...filled].filter(mine), "You haven't asked for cover. Use “Ask for cover” on one of your classes. Your admin arranges who covers.")}
      </>}
      {assign && <AssignCover c={toClass(assign)} onClose={() => setAssign(null)} onDone={(m) => { setAssign(null); say(m); load(); }} />}
      {change && <AssignCover c={toClass(change)} covering={covers(change)} onClose={() => setChange(null)} onDone={(m) => { setChange(null); say(m); load(); }} />}
      {end && <EndCover c={toClass(end)} covering={covers(end)} onClose={() => setEnd(null)} onDone={(m) => { setEnd(null); say(m); load(); }} />}
      {toast}
    </>
  );
}
