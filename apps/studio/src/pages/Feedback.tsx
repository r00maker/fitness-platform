import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { useSession } from "../lib/session";
import { Avatar, Notice, useToast } from "../components/ui";

/**
 * Feedback and Reviews, as in the preview.
 *  - Feedback (owners, admins and Front of House): what clients would like you to know, kept apart
 *    by topic, plus low reviews to follow up under Needs attention. Staff reply (the client gets it
 *    by email) and mark each one New, Replied or Sorted.
 *  - Reviews (owners and admins; instructors see their own classes as My reviews): the average,
 *    how people rated, Google reviews, each instructor's average, and every review, with filters.
 */
type Category = "facilities" | "classes" | "instructors" | "app" | "prices" | "other";
type Status = "new" | "in_progress" | "resolved";
interface Reply { id: string; fromStudio: boolean; body: string; createdAt: string; authorName: string | null }
interface Item { id: string; category: Category; categoryLabel: string; message: string; locationName: string | null; status: Status; statusLabel: string; createdAt: string; clientName: string; replies: Reply[] }
interface LowReview { id: string; rating: number; comment: string | null; createdAt: string; clientName: string; className: string; classStartsAt: string; instructorName: string | null }
interface Data { timezone?: string; needsAttention: { count: number; newFeedback: number; lowReviews: LowReview[] }; categories: { category: Category; label: string; new: number; open: number; total: number }[]; feedback: Item[] }

const STATUS: [Status, string][] = [["new", "New"], ["in_progress", "Replied"], ["resolved", "Sorted"]];
/** A moment in the studio's own time zone: "Mon 28 Dec, 9:00 am". */
const when = (iso: string, timeZone?: string) => new Date(iso).toLocaleString("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true });
const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);
const first = (name: string) => name.split(" ")[0] ?? name;

export function Feedback() {
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"attention" | Category>("attention");
  const [show, setShow] = useState<"open" | "resolved" | "all">("open");
  const [toast, say] = useToast();
  const load = useCallback(() => { api<Data>("GET", "/feedback").then((d) => { setData(d); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(load, [load]);
  const setStatus = async (f: Item, status: Status) => {
    try { await api("PATCH", `/feedback/${f.id}`, { status }); say(`Marked as ${STATUS.find(([k]) => k === status)![1].toLowerCase()}.`); load(); } catch (e) { say((e as ApiError).message); }
  };
  const fresh = data?.feedback.filter((f) => f.status === "new") ?? [];
  const list = data && tab !== "attention" ? data.feedback.filter((f) => f.category === tab && (show === "all" || (show === "open" ? f.status !== "resolved" : f.status === "resolved"))) : [];
  return (
    <>
      <div className="pagehead"><div><h1>Feedback</h1><p className="muted">What clients would like you to know, kept apart by topic, plus low reviews to follow up.</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      {data && <>
        <div className="seg fbtabs" role="tablist" aria-label="Feedback topics">
          <button type="button" role="tab" aria-selected={tab === "attention"} onClick={() => setTab("attention")}>Needs attention{data.needsAttention.count > 0 && <span className="n hot">{data.needsAttention.count}</span>}</button>
          {data.categories.map((c) => <button key={c.category} type="button" role="tab" aria-selected={tab === c.category} onClick={() => setTab(c.category)}>{c.label}{c.open > 0 && <span className="n">{c.open}</span>}</button>)}
        </div>
        {tab === "attention" ? (
          <div className="stack" style={{ gap: 12 }}>
            <h2 className="hsec">Low reviews to follow up{data.needsAttention.lowReviews.length ? ` · ${data.needsAttention.lowReviews.length}` : ""}</h2>
            {data.needsAttention.lowReviews.length ? data.needsAttention.lowReviews.map((r) => <LowCard key={r.id} r={r} tz={data.timezone} onDone={(m) => { say(m); load(); }} />)
              : <div className="card"><span className="muted">No low reviews waiting. 🎉</span></div>}
            <h2 className="hsec">New feedback{fresh.length ? ` · ${fresh.length}` : ""}</h2>
            {fresh.length ? fresh.map((f) => <FeedbackCard key={f.id} f={f} tz={data.timezone} onStatus={setStatus} onDone={(m) => { say(m); load(); }} />)
              : <div className="card"><span className="muted">Nothing new. You're all caught up.</span></div>}
          </div>
        ) : (
          <div className="stack" style={{ gap: 12 }}>
            <div className="row" role="group" aria-label="Show" style={{ gap: 6 }}>
              {([["open", "Open"], ["resolved", "Sorted"], ["all", "All"]] as const).map(([k, l]) => <button key={k} type="button" className="pickchip" aria-pressed={show === k} onClick={() => setShow(k)}>{l}</button>)}
            </div>
            {list.length ? list.map((f) => <FeedbackCard key={f.id} f={f} tz={data.timezone} onStatus={setStatus} onDone={(m) => { say(m); load(); }} />)
              : <div className="card"><span className="muted">Nothing here.</span></div>}
          </div>
        )}
      </>}
      {toast}
    </>
  );
}

function FeedbackCard({ f, tz, onStatus, onDone }: { f: Item; tz?: string; onStatus(f: Item, s: Status): void; onDone(msg: string): void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    try { await api("POST", `/feedback/${f.id}/replies`, { body: text.trim() }); setText(""); onDone(`Reply sent to ${first(f.clientName)}.`); }
    catch (e) { onDone((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <article className="card fbcard" aria-label={`${f.clientName}: ${f.categoryLabel}`}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
        <span className="row" style={{ gap: 10, minWidth: 0 }}><Avatar name={f.clientName} /><span className="stack" style={{ gap: 1, minWidth: 0 }}><b>{f.clientName}</b><span className="muted" style={{ fontSize: 12.5 }}>{f.categoryLabel}{f.locationName ? ` · ${f.locationName}` : ""} · {when(f.createdAt, tz)}</span></span></span>
        <select aria-label="Status" value={f.status} onChange={(e) => onStatus(f, e.target.value as Status)} style={{ width: "auto" }}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </div>
      <div className="fbmsg client"><span>{f.message}</span></div>
      {f.replies.map((r) => (
        <div key={r.id} className={`fbmsg ${r.fromStudio ? "studio" : "client"}`}><span>{r.body}</span><small className="muted">{r.fromStudio ? (r.authorName ?? "The studio") : first(f.clientName)} · {when(r.createdAt, tz)}</small></div>
      ))}
      <form className="row fbreply" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input aria-label={`Reply to ${f.clientName}`} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={`Reply to ${first(f.clientName)} (they get it by email)`} />
        <button type="submit" className="btn primary" disabled={busy || !text.trim()}>Send reply</button>
      </form>
    </article>
  );
}

function LowCard({ r, tz, onDone }: { r: LowReview; tz?: string; onDone(msg: string): void }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const done = async () => {
    setBusy(true);
    try { await api("POST", `/reviews/${r.id}/handle`, { reply: text.trim() || null }); onDone(text.trim() ? `Followed up. ${first(r.clientName)} gets your reply by email.` : "Marked as followed up."); }
    catch (e) { onDone((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <article className="card fbcard lowrv" aria-label={`${r.clientName}: ${r.rating} stars`}>
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
        <span className="row" style={{ gap: 10, minWidth: 0 }}><Avatar name={r.clientName} /><span className="stack" style={{ gap: 1, minWidth: 0 }}><b>{r.clientName}</b><span className="muted" style={{ fontSize: 12.5 }}>{r.className} · {when(r.classStartsAt, tz)}{r.instructorName ? ` · ${r.instructorName}` : ""}</span></span></span>
        <span className="rvst low" aria-label={`${r.rating} stars`}>{stars(r.rating)}</span>
      </div>
      {r.comment && <div className="fbmsg client"><span>“{r.comment}”</span></div>}
      <form className="row fbreply" onSubmit={(e) => { e.preventDefault(); void done(); }}>
        <input aria-label={`Private reply to ${r.clientName}`} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Reply privately (optional): they get it by email" />
        <button type="submit" className="btn primary" disabled={busy}>Mark as followed up</button>
      </form>
    </article>
  );
}

// --- Reviews ------------------------------------------------------------------------------
interface Reviews {
  summary: { count: number; average: number | null; distribution: { stars: number; count: number }[]; low: number; google: { offered: number; tapped: number }; text: string };
  byInstructor: { instructorId: string | null; name: string; count: number; average: number }[];
  reviews: { id: string; rating: number; comment: string | null; createdAt: string; low: boolean; handled: boolean; staffReply: string | null; googleTapped: boolean; clientName: string; className: string; color: string; locationName: string; instructorName: string | null; classStartsAt: string }[];
  scope: { allInstructors: boolean };
  timezone?: string;
}

export function ReviewsPage() {
  const { studio } = useSession();
  const own = studio?.role === "instructor";
  const [f, setF] = useState({ days: "90", classTypeId: "", instructorId: "", locationId: "", stars: "" });
  const [r, setR] = useState<Reviews | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [types, setTypes] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<{ id: string; firstName: string; lastName: string; role: string }[]>([]);
  const [locs, setLocs] = useState<{ id: string; name: string }[]>([]);
  const [google, setGoogle] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    api<{ id: string; name: string }[]>("GET", "/class-types").then(setTypes, () => {});
    api<{ id: string; name: string }[]>("GET", "/locations").then(setLocs, () => {});
    if (!own) {
      api<{ id: string; firstName: string; lastName: string; role: string }[]>("GET", "/staff").then(setStaff, () => {});
      api<{ googleReviewUrl?: string | null }>("GET", "/settings").then((s) => setGoogle(s.googleReviewUrl ?? null), () => {});
    }
  }, [own]);
  useEffect(() => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]);
    api<Reviews>("GET", `/reviews?${q}`).then((x) => { setR(x); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, [f]);
  const set = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const sel = (k: keyof typeof f, label: string, opts: [string, string][]) => (
    <label className="fld" style={{ minWidth: 150 }}>{label}<select value={f[k]} onChange={(e) => set(k, e.target.value)}>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  );
  const max = r ? Math.max(1, ...r.summary.distribution.map((d) => d.count)) : 1;
  return (
    <>
      <div className="pagehead"><div><h1>{own ? "My reviews" : "Reviews"}</h1><p className="muted">{own ? "How clients rated your classes. You see first names and initials only." : "How clients rate their classes, by class, instructor and location. Clients are asked after a class they came to."}</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      <div className="row rvfilters" role="group" aria-label="Filters" style={{ gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
        {sel("days", "Period", [["30", "Last 30 days"], ["90", "Last 90 days"], ["365", "Last year"], ["all", "All time"]])}
        {sel("classTypeId", "Class", [["", "All classes"], ...types.map((t) => [t.id, t.name] as [string, string])])}
        {!own && sel("instructorId", "Instructor", [["", "All instructors"], ...staff.filter((s) => s.role !== "client").map((s) => [s.id, `${s.firstName} ${s.lastName}`.trim()] as [string, string])])}
        {sel("locationId", "Location", [["", "All locations"], ...locs.map((l) => [l.id, l.name] as [string, string])])}
        {sel("stars", "Stars", [["", "Any"], ["low", "Low (1 or 2)"], ["5", "5 stars"], ["4", "4 stars"], ["3", "3 stars"], ["2", "2 stars"], ["1", "1 star"]])}
      </div>
      {r && <>
        <div className="rvsum">
          <section className="card rvhero" aria-label={own ? "Your average" : "Average rating"}>
            <span className="muted" style={{ fontSize: 13 }}>{own ? "Your average" : "Average rating"}</span>
            <div className="rvbig"><b>{r.summary.average ?? "–"}</b>{r.summary.average && <span className="rvst" aria-hidden="true">{stars(Math.round(r.summary.average))}</span>}</div>
            <span className="muted" style={{ fontSize: 13 }}>{r.summary.count ? `from ${plural(r.summary.count, "review")}` : "No reviews for this choice yet"}</span>
          </section>
          <section className="card" aria-label="How people rated">
            <h2>How people rated</h2>
            <div className="rvdist">{r.summary.distribution.map((d) => (
              <div key={d.stars} className="rvrow"><span>{d.stars} ★</span><span className="rvbar" role="img" aria-label={`${d.stars} stars: ${d.count}`}><span style={{ width: `${(d.count / max) * 100}%` }} /></span><b>{d.count}</b></div>
            ))}</div>
          </section>
          {!own && (
            <section className="card" aria-label="Google reviews">
              <h2>Google reviews</h2>
              {google ? <>
                <div className="rvbig sm"><b>{r.summary.google.offered ? Math.round((r.summary.google.tapped / r.summary.google.offered) * 100) : 0}%</b></div>
                <span className="muted" style={{ fontSize: 13 }}>{r.summary.google.tapped} of {r.summary.google.offered} people who reviewed here tapped “Share on Google”. Everyone is asked, whatever they gave, as Google requires.</span>
              </> : <span className="muted" style={{ fontSize: 13 }}>Add your Google review link under Setup, Studio rules, and clients are offered it after they review.</span>}
            </section>
          )}
        </div>
        {!own && r.byInstructor.length > 0 && (
          <section className="card" aria-label="By instructor">
            <h2>By instructor</h2>
            <div className="rvdist">{r.byInstructor.map((b) => (
              <button key={b.instructorId ?? b.name} type="button" className="rvrow rvinstr" aria-label={`Show ${b.name}'s reviews`} onClick={() => b.instructorId && set("instructorId", b.instructorId)}>
                <Avatar name={b.name} size="xs" /><span>{b.name}</span><span className="rvbar"><span style={{ width: `${(b.average / 5) * 100}%` }} /></span><b>{b.average} ★</b><span className="muted">{b.count}</span>
              </button>
            ))}</div>
          </section>
        )}
        <div className="stack" style={{ gap: 10 }}>
          {r.reviews.length ? r.reviews.slice(0, 60).map((x) => (
            <article key={x.id} className={`card rvcard ${x.low ? "low" : ""}`} aria-label={`${x.rating} stars from ${x.clientName}`}>
              <div className="row" style={{ justifyContent: "space-between", gap: 8 }}><span className={`rvst ${x.low ? "low" : ""}`} aria-label={`${x.rating} stars`}>{stars(x.rating)}</span><span className="muted" style={{ fontSize: 12.5 }}>{new Date(x.createdAt).toLocaleDateString("en-GB", { timeZone: r.timezone, day: "numeric", month: "short" })}</span></div>
              <span className="muted" style={{ fontSize: 12.5 }}>{x.className} · {when(x.classStartsAt, r.timezone)}{!own && x.instructorName ? ` · ${x.instructorName}` : ""} · {x.locationName} · {x.clientName}</span>
              {x.comment && <p style={{ margin: 0 }}>“{x.comment}”</p>}
              {(x.low || x.googleTapped) && <span className="row" style={{ gap: 6 }}>
                {x.low && <span className={`tag ${x.handled ? "ok" : "warn"}`}>{x.handled ? "Followed up" : "To follow up under Feedback"}</span>}
                {x.googleTapped && !own && <span className="tag">Shared on Google</span>}
              </span>}
              {x.staffReply && !own && <span className="muted" style={{ fontSize: 13 }}>Your reply: “{x.staffReply}”</span>}
            </article>
          )) : <div className="card"><span className="muted">No reviews for this choice yet.</span></div>}
          {r.reviews.length > 60 && <span className="hint">Showing the latest 60. Narrow the filters to see others.</span>}
        </div>
      </>}
    </>
  );
}
