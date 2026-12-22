import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { clock, longDay, plural, shortDay } from "../lib/format";
import { useSession } from "../lib/session";
import { Notice } from "../components/ui";
import { ClassForm } from "../components/ClassForm";

interface TodayClass {
  id: string; localTime: string; localEndTime: string; className: string; color: string; where: string;
  instructor: { id: string; name: string } | null; booked: number; capacity: number; waitlist: number; attended: number;
  state: "upcoming" | "on_now" | "finished"; todo: { kind: string; text: string }[];
}
interface Attention { kind: string; severity: "urgent" | "soon" | "fyi"; count: number; title: string; detail: string; action: { label: string; page: string; sessionId?: string } }
interface Kpi { key: string; label: string; display: string; change: { text: string; direction: "up" | "down" | "flat"; good: boolean | null }; explain: string }
interface Dashboard {
  greeting: { firstName: string; partOfDay: string };
  today: { date: string; classes: number; booked: number; capacity: number; fill: number; waitlisted: number; list: TodayClass[]; text: string };
  attention: Attention[];
  allClear: boolean;
  period: { days: number };
  kpis: Kpi[];
  weekAhead: { date: string; classes: number; booked: number; capacity: number; fill: number; closed: { name: string } | null }[];
  scope: { ownClassesOnly: boolean; money: boolean };
}

/** Pages built in this app so far; other actions are named but wait for their page. */
const PAGES: Record<string, string> = { schedule: "/schedule", cover: "/cover", clients: "/clients", packages: "/packages", fees: "/sales" };

export function Home() {
  const { studio } = useSession();
  const [d, setD] = useState<Dashboard | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const go = useNavigate();
  const [adding, setAdding] = useState(false);
  useEffect(() => { api<Dashboard>("GET", "/dashboard").then(setD, (e: ApiError) => setErr(e.message)); }, [studio?.id]);
  if (err) return <Notice kind="error" title="Home didn't load">{err}</Notice>;
  if (!d) return <p className="loading">Loading…</p>;
  const next = d.today.list.find((c) => c.state === "on_now") ?? d.today.list.find((c) => c.state === "upcoming");
  const maxWeek = Math.max(1, ...d.weekAhead.map((w) => w.capacity));
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Good {d.greeting.partOfDay}{d.greeting.firstName ? `, ${d.greeting.firstName}` : ""}</h1>
          <p className="muted">{longDay(d.today.date)}</p>
        </div>
        {(studio?.role === "owner" || studio?.role === "admin") && <button type="button" className="btn primary" onClick={() => setAdding(true)}>+ New class</button>}
      </div>
      {adding && <ClassForm preset={{ date: d.today.date }} onClose={() => setAdding(false)} onDone={(r) => go(`/schedule?view=week&date=${r.date}`)} />}
      <div className="homegrid">
        <div>
          <section className="card o1" aria-labelledby="todayT">
            <header><h2 id="todayT">Today</h2><Link to="/schedule?view=day">Open the schedule →</Link></header>
            {d.today.classes ? (
              <>
                <div className="todayline"><span className="big">{d.today.booked}</span><span>{d.today.text.replace(/^\d+ /, "")}{d.today.waitlisted ? `, ${d.today.waitlisted} waiting` : ""}</span></div>
                <div className="meter" role="img" aria-label={`${d.today.fill}% of today's spots booked`}><span style={{ width: `${d.today.fill}%` }} /></div>
                <span className="muted">{d.today.fill}% of today's {d.today.capacity} spots booked</span>
                {next && (
                  <Link to={`/classes/${next.id}`} className="upnext" style={{ ["--t" as string]: next.color, textDecoration: "none", color: "inherit" }}>
                    <span><small className="muted" style={{ fontWeight: 700, letterSpacing: ".05em" }}>{next.state === "on_now" ? "ON NOW" : "UP NEXT"}</small> <b>{next.className} · {clock(next.localTime)}</b><br /><span className="muted">{next.instructor?.name ?? "No instructor"} · {next.where} · {next.booked}/{next.capacity} booked</span></span>
                    <span className="btn primary">Open class</span>
                  </Link>
                )}
              </>
            ) : <p className="muted">{d.today.text}</p>}
          </section>
          {d.today.list.length > 0 && (
            <section className="card o3" aria-labelledby="listT">
              <header><h2 id="listT">{d.scope.ownClassesOnly ? "Your classes today" : "Today's classes"}</h2></header>
              <div className="canvas" style={{ border: 0 }}>
                {d.today.list.map((c) => (
                  <Link key={c.id} to={`/classes/${c.id}`} className="crow" style={{ ["--t" as string]: c.color }}>
                    <span className="t"><b>{clock(c.localTime)}</b>{c.state === "finished" ? "Finished" : c.state === "on_now" ? "On now" : clock(c.localEndTime)}</span>
                    <span className="c" aria-hidden="true" />
                    <span className="m"><b>{c.className}</b><span>{c.instructor?.name ?? "No instructor"} · {c.where}</span>
                      {c.todo.length > 0 && <span className="row" style={{ gap: 4 }}>{c.todo.map((t) => <span key={t.kind} className="tag warn">! {t.text}</span>)}</span>}
                    </span>
                    <span className="r"><b className={c.booked >= c.capacity ? "full" : ""}>{c.booked}/{c.capacity}</b>{c.waitlist ? `${c.waitlist} waiting` : ""}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
          <section className="card o4" aria-labelledby="weekT">
            <header><h2 id="weekT">The week ahead</h2><span className="muted">How full each day is so far</span></header>
            <div className="week">
              {d.weekAhead.map((w) => (
                <button key={w.date} type="button" className="wday" onClick={() => go(`/schedule?view=day&date=${w.date}`)} aria-label={`${shortDay(w.date)}: ${w.closed ? `closed, ${w.closed.name}` : `${plural(w.classes, "class", "classes")}, ${w.booked} of ${w.capacity} spots booked`}. Open the day.`}>
                  <span className="wbar"><span style={{ height: `${w.capacity ? Math.max(4, (w.booked / maxWeek) * 100) : 0}%` }} /></span>
                  <b>{w.closed ? "Closed" : `${w.fill}%`}</b>
                  <small>{shortDay(w.date).slice(0, 6)}</small>
                </button>
              ))}
            </div>
          </section>
        </div>
        <div>
          <section className="card o2" aria-labelledby="attnT">
            <header><h2 id="attnT">Needs attention</h2>{!d.allClear && <span className="muted">{plural(d.attention.length, "thing")}</span>}</header>
            {d.allClear ? <p className="muted">All clear. Nothing needs you right now.</p> : (
              <ul className="plain attn">
                {d.attention.map((a, i) => {
                  const to = a.action.sessionId ? `/classes/${a.action.sessionId}` : PAGES[a.action.page];
                  return (
                    <li key={`${a.kind}-${i}`} className={a.severity}>
                      <span><small>{{ urgent: "Urgent", soon: "Soon", fyi: "When you can" }[a.severity]}</small><br /><b>{a.title}</b><br /><span className="muted">{a.detail}</span></span>
                      {to ? <Link className="btn" to={to}>{a.action.label}</Link> : <span className="muted" style={{ fontSize: 12.5 }}>In the studio's other pages</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
          {d.kpis.length > 0 && (
            <section className="card o5" aria-labelledby="kpiT">
              <header><h2 id="kpiT">How it's going</h2><span className="muted">The last {d.period.days} days</span></header>
              <div className="kpis">
                {d.kpis.map((k) => (
                  <div key={k.key} className="kpi" title={k.explain}>
                    <small>{k.label}</small>
                    <b>{k.display}</b>
                    <small className={k.change.good === true ? "up" : k.change.good === false ? "down" : ""}>{k.change.text}</small>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
