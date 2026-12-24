import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, apiHtml, fileUrl, type ApiError } from "../lib/api";
import { Notice, useToast } from "../components/ui";

/**
 * Reports (owners and admins), as in the preview: six tabs, each answering one question, for the
 * last 7, 30 or 90 days or 12 months. Every headline number comes with the period before, whether
 * the change is good or bad, and a plain sentence on what it means (all from the API).
 *  - Overview: how is the studio doing?    - Sales: where does the money come from?
 *  - Classes: which fill up, and which don't (narrowed by class, location, instructor, time)?
 *  - Instructors: classes, how full, no-shows, covers; one instructor in detail.
 *  - Clients: are people coming back?      - Conversion: are new people becoming paying clients?
 * Each tab downloads as a CSV, or opens as a one-page summary to print or save as PDF.
 *
 * Charts are one series in one colour (validated for light and dark; see styles.css "Reports"),
 * with the value written at each bar's end, so nothing depends on colour or hover alone.
 */
type Tab = "overview" | "sales" | "classes" | "instructors" | "clients" | "conversion";
const TABS: [Tab, string][] = [["overview", "Overview"], ["sales", "Sales"], ["classes", "Classes"], ["instructors", "Instructors"], ["clients", "Clients"], ["conversion", "Conversion"]];
const PERIODS: [number, string][] = [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last 12 months"]];
interface Change { text: string; direction: "up" | "down" | "flat"; good: boolean | null }
interface Metric { key: string; label: string; display: string; change: Change; explain: string }
interface Period { label: string; comparedWith: string }
interface Bar { label: string; value: number; display: string; note?: string }
interface Cell { weekday: number; day: string; timeOfDay: string; classes: number; fill: number }
interface Slot { label: string; classes: number; averageBooked: number; fill: number }
interface Row { name: string; classes: number; averageBooked: number; fill: number }
interface Inst { id: string; name: string; classes: number; appointments: number; covers: number; visits: number; averageBooked: number; fill: number; noShow: number; change: { classes: Change; fill: Change } }
interface Base { period: Period; metrics: Metric[]; summary: string }

/** Headline numbers: value, change against the period before, and what it means. */
function Metrics({ ms }: { ms: Metric[] }) {
  return (
    <div className="kpis rkpis">
      {ms.map((m) => (
        <div key={m.key} className="kpi" aria-label={m.label}>
          <small>{m.label}</small>
          <b>{m.display}</b>
          {m.change.text && <small className={m.change.good === true ? "up" : m.change.good === false ? "down" : ""}>{m.change.direction === "up" ? "↑ " : m.change.direction === "down" ? "↓ " : ""}{m.change.text}</small>}
          <small>{m.explain}</small>
        </div>
      ))}
    </div>
  );
}

/** Horizontal bars, one series: label, bar from a common baseline, the value at the tip. */
function HBars({ items, max, empty }: { items: Bar[]; max?: number; empty: string }) {
  if (!items.length) return <p className="muted">{empty}</p>;
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="hbars">
      {items.map((i) => (
        <li key={i.label} title={i.note ? `${i.label}: ${i.display} · ${i.note}` : `${i.label}: ${i.display}`}>
          <span className="hl">{i.label}{i.note && <small>{i.note}</small>}</span>
          <span className="ht"><span className="hb" style={{ width: i.value > 0 ? `${Math.max(1.5, Math.min(100, (i.value / top) * 100))}%` : 0 }} /></span>
          <b className="hv">{i.display}</b>
        </li>
      ))}
    </ul>
  );
}

/** Columns over time, one series, with the numbers in a table underneath. */
function Columns({ series, title, unitLabel }: { series: { label: string; value: number; display: string }[]; title: string; unitLabel: string }) {
  if (!series.length) return <p className="muted">Nothing in this period yet.</p>;
  const top = Math.max(1, ...series.map((s) => s.value));
  const best = series.reduce((a, s) => (s.value > a.value ? s : a), series[0]!);
  return (
    <>
      <div className="cols" role="img" aria-label={`${title}. Highest: ${best.label}, ${best.display}.`}>
        {series.map((s) => (
          <div key={s.label} className="col" title={`${s.label}: ${s.display}`}>
            <span className="cv">{s === best ? s.display : ""}</span>
            <span className="cb" style={{ height: s.value > 0 ? `${Math.max(1, (s.value / top) * 100)}%` : 0 }} />
            <span className="cl">{s.label}</span>
          </div>
        ))}
      </div>
      <details className="nums"><summary>See the numbers</summary>
        <table className="tbl"><thead><tr><th>{unitLabel}</th><th className="num">Value</th></tr></thead><tbody>{series.map((s) => <tr key={s.label}><td>{s.label}</td><td className="num">{s.display}</td></tr>)}</tbody></table>
      </details>
    </>
  );
}

/** When classes are busiest: days down, mornings/afternoons/evenings across, how full in each. */
function Heat({ cells, explain }: { cells: Cell[]; explain: string }) {
  const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], bands = ["morning", "afternoon", "evening"];
  return (
    <>
      <table className="heat">
        <thead><tr><th /><th>Mornings</th><th>Afternoons</th><th>Evenings</th></tr></thead>
        <tbody>
          {days.map((d, i) => (
            <tr key={d}><th scope="row">{d}</th>
              {bands.map((b) => {
                const c = cells.find((x) => x.weekday === i + 1 && x.timeOfDay === b);
                return <td key={b} title={c ? `${d} ${b}s: ${c.fill}% full, ${c.classes} classes` : `${d} ${b}s: no classes`} style={c ? { ["--a" as string]: 0.08 + (0.52 * c.fill) / 100 } : undefined} className={c ? "on" : ""}>{c ? `${c.fill}%` : "–"}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <span className="hint">{explain}</span>
    </>
  );
}

const fillBars = (rows: Row[]) => rows.map((t) => ({ label: t.name, value: t.fill, display: `${t.fill}%`, note: `${t.classes} held · ${t.averageBooked} booked on average` }));
const slotBars = (rows: Slot[]) => rows.map((x) => ({ label: x.label, value: x.fill, display: `${x.fill}%`, note: `${x.classes} classes · ${x.averageBooked} booked on average` }));
const Section = ({ title, children, wide }: { title: string; children: React.ReactNode; wide?: boolean }) => <section className={`card${wide ? " wide" : ""}`} aria-label={title}><h2>{title}</h2>{children}</section>;

export function Reports() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find(([t]) => t === params.get("tab"))?.[0] ?? "overview") as Tab;
  const [days, setDays] = useState(Number(params.get("days")) || 30);
  const [filters, setFilters] = useState<{ classTypeId: string; locationId: string; instructorId: string; timeOfDay: string }>({ classTypeId: "", locationId: "", instructorId: "", timeOfDay: "" });
  const [opts, setOpts] = useState<{ types: { id: string; name: string }[]; locs: { id: string; name: string }[]; people: { id: string; firstName: string; lastName: string; role: string }[] }>({ types: [], locs: [], people: [] });
  // The data and which view it's for, so a tab never draws another tab's data while the next loads.
  const [data, setData] = useState<{ key: string; d: Record<string, unknown> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [instructor, setInstructor] = useState<string | null>(null);
  const [toast, say] = useToast();
  useEffect(() => {
    Promise.all([api<{ id: string; name: string }[]>("GET", "/class-types"), api<{ id: string; name: string }[]>("GET", "/locations"), api<{ id: string; firstName: string; lastName: string; role: string }[]>("GET", "/staff")])
      .then(([types, locs, people]) => setOpts({ types, locs, people: people.filter((p) => p.role !== "front_desk") }), () => {});
  }, []);
  const query = () => {
    const q = new URLSearchParams({ days: String(days) });
    if (tab === "classes") for (const [k, v] of Object.entries(filters)) if (v) q.set(k, v);
    return q;
  };
  useEffect(() => {
    let live = true;
    setData(null); setErr(null);
    const path = tab === "instructors" ? (instructor ? `/reports/instructors/${instructor}` : "/reports/instructors") : `/reports/${tab}`;
    api<Record<string, unknown>>("GET", `${path}?${query()}`).then((d) => live && setData({ key: `${tab}:${instructor ?? ""}`, d }), (e: ApiError) => live && setErr(e.message));
    return () => { live = false; };
  }, [tab, days, JSON.stringify(filters), instructor]); // eslint-disable-line react-hooks/exhaustive-deps
  const go = (t: Tab) => { setInstructor(null); setParams({ tab: t, days: String(days) }); };

  const csv = async () => {
    try {
      const url = await fileUrl(`/v1/reports/export/${tab}?${query()}&format=csv`);
      const a = document.createElement("a");
      a.href = url; a.download = `${tab}-report.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) { say((e as ApiError).message); }
  };
  const summary = async () => {
    const w = window.open("", "_blank");
    try {
      const html = await apiHtml(`/reports/export/${tab}?${query()}&format=visual`);
      if (w) { w.document.open(); w.document.write(html); w.document.close(); }
      else say("Your browser blocked the new tab. Allow pop-ups for this site and try again.");
    } catch (e) { w?.close(); say((e as ApiError).message); }
  };

  const d = data && data.key === `${tab}:${instructor ?? ""}` ? (data.d as Base & Record<string, unknown>) : null;
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Reports</h1>
          <p className="muted">How the studio is doing, compared with the period before.</p>
        </div>
        <div className="row">
          <select aria-label="Period" value={days} onChange={(e) => { setDays(Number(e.target.value)); setParams({ tab, days: e.target.value }); }}>{PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <button type="button" className="btn" onClick={() => void csv()}>Download CSV</button>
          <button type="button" className="btn" onClick={() => void summary()}>Print summary</button>
        </div>
      </div>
      <div className="seg rtabs" role="group" aria-label="Report">
        {TABS.map(([t, l]) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => go(t)}>{l}</button>)}
      </div>
      {tab === "classes" && (
        <div className="sfilters" role="group" aria-label="Narrow the classes report">
          <select aria-label="Class" value={filters.classTypeId} onChange={(e) => setFilters({ ...filters, classTypeId: e.target.value })}><option value="">Every class</option>{opts.types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          {opts.locs.length > 1 && <select aria-label="Location" value={filters.locationId} onChange={(e) => setFilters({ ...filters, locationId: e.target.value })}><option value="">Every location</option>{opts.locs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
          <select aria-label="Instructor" value={filters.instructorId} onChange={(e) => setFilters({ ...filters, instructorId: e.target.value })}><option value="">Every instructor</option>{opts.people.map((p) => <option key={p.id} value={p.id}>{p.firstName} {p.lastName}</option>)}</select>
          <select aria-label="Time of day" value={filters.timeOfDay} onChange={(e) => setFilters({ ...filters, timeOfDay: e.target.value })}><option value="">Any time</option><option value="morning">Mornings (before 12pm)</option><option value="afternoon">Afternoons (12pm to 5pm)</option><option value="evening">Evenings (5pm on)</option></select>
        </div>
      )}
      {err && <Notice kind="error" title="This report didn't load">{err}</Notice>}
      {!d && !err && <p className="loading">Loading…</p>}
      {d && (
        <>
          <p className="muted rper">{d.period.label}, compared with {d.period.comparedWith}.{d.summary ? ` ${d.summary}` : ""}</p>
          {d.metrics && <Metrics ms={d.metrics} />}
          <div className="rgrid">
            {tab === "overview" && <Section title="Worth knowing" wide>{(d.highlights as string[]).length ? <ul className="plainlist">{(d.highlights as string[]).map((h) => <li key={h}>{h}</li>)}</ul> : <p className="muted">Nothing stands out yet.</p>}</Section>}
            {tab === "sales" && (() => {
              const chart = d.chart as { title: string; unit: string; series: { label: string; cents: number; display: string }[] };
              return <>
                <Section title={chart.title} wide><Columns title={chart.title} unitLabel={chart.unit === "month" ? "Month" : "Week of"} series={chart.series.map((s) => ({ label: s.label, value: s.cents, display: s.display }))} /></Section>
                <Section title="Where the money came from"><HBars empty="No sales in this period." items={(d.breakdown as { label: string; cents: number; display: string; share: number }[]).filter((b) => b.cents).map((b) => ({ label: b.label, value: b.cents, display: b.display, note: `${b.share}% of sales` }))} /></Section>
                <Section title="Best-selling packages"><HBars empty="No packages sold in this period." items={(d.topPackages as { name: string; sold: number; cents: number; display: string }[]).map((t) => ({ label: t.name, value: t.cents, display: t.display, note: `${t.sold} sold` }))} /></Section>
              </>;
            })()}
            {tab === "classes" && (() => {
              const byTime = d.byTime as { cells: Cell[]; explain: string };
              const cancelled = d.cancelled as { text: string };
              return <>
                <Section title="How full each class was"><HBars max={100} empty="No classes held in this period." items={fillBars(d.byClassType as Row[])} /></Section>
                {opts.locs.length > 1 && <Section title="By location"><HBars max={100} empty="No classes held in this period." items={fillBars(d.byLocation as Row[])} /></Section>}
                <Section title="When classes are busiest"><Heat cells={byTime.cells} explain={byTime.explain} /></Section>
                <Section title="Fullest regular classes"><HBars max={100} empty="Regular classes show here once they've run at least twice." items={slotBars(d.fullest as Slot[])} /></Section>
                {(d.quietest as Slot[]).length > 0 && <Section title="Quietest regular classes"><HBars max={100} empty="" items={slotBars(d.quietest as Slot[])} /></Section>}
                <Section title="Cancelled classes"><p>{cancelled.text}</p></Section>
              </>;
            })()}
            {tab === "instructors" && !instructor && (() => {
              const list = d.instructors as Inst[];
              return <>
                <Section title="How full each instructor's classes were" wide><span className="hint">{d.explain as string}</span><HBars max={100} empty="No classes taught in this period." items={list.map((i) => ({ label: i.name, value: i.fill, display: `${i.fill}%`, note: `${i.classes} classes · ${i.averageBooked} booked on average` }))} /></Section>
                <Section title="Everyone who teaches" wide>
                  <div className="tblwrap"><table className="tbl cards">
                    <thead><tr><th>Instructor</th><th className="num">Classes</th><th className="num">Appointments</th><th className="num">Covers</th><th className="num">Booked per class</th><th className="num">How full</th><th className="num">No-shows</th></tr></thead>
                    <tbody>{list.map((i) => (
                      <tr key={i.id} className="click" tabIndex={0} aria-label={`Open ${i.name}`} onClick={() => setInstructor(i.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setInstructor(i.id); } }}>
                        <td><b>{i.name}</b></td><td className="num" data-label="Classes">{i.classes}</td><td className="num" data-label="Appointments">{i.appointments}</td><td className="num" data-label="Covers">{i.covers}</td><td className="num" data-label="Booked per class">{i.averageBooked}</td><td className="num" data-label="How full">{i.fill}%</td><td className="num" data-label="No-shows">{i.noShow}%</td>
                      </tr>))}
                      {!list.length && <tr><td colSpan={7} className="empty">No classes taught in this period.</td></tr>}
                    </tbody>
                  </table></div>
                </Section>
              </>;
            })()}
            {tab === "instructors" && instructor && (() => {
              const trend = d.trend as { title: string; unit: string; series: { start: string; averageBooked: number }[] };
              return <>
                <div className="wide row"><button type="button" className="btn ghost sm" onClick={() => setInstructor(null)}>‹ Everyone who teaches</button><h2 style={{ margin: 0 }}>{(d.instructor as { name: string }).name}</h2></div>
                <Section title={trend.title} wide><Columns title={trend.title} unitLabel={trend.unit === "month" ? "Month" : "Week of"} series={trend.series.map((s) => ({ label: new Date(`${s.start}T00:00:00`).toLocaleDateString("en-GB", trend.unit === "month" ? { month: "short" } : { day: "numeric", month: "short" }), value: s.averageBooked, display: String(s.averageBooked) }))} /></Section>
                <Section title="How full each class was"><HBars max={100} empty="No classes held in this period." items={fillBars(d.byClassType as Row[])} /></Section>
                <Section title="When their classes are busiest"><Heat cells={(d.byTime as { cells: Cell[] }).cells} explain={(d.byTime as { explain: string }).explain} /></Section>
                <Section title="Their regulars"><HBars empty="No visits in this period." items={(d.regulars as { name: string; visits: number }[]).map((r) => ({ label: r.name, value: r.visits, display: String(r.visits), note: "visits" }))} /></Section>
              </>;
            })()}
            {tab === "clients" && (() => {
              const risk = d.atRisk as { explain: string; clients: { id: string; name: string; visits: number; lastVisit: string }[] };
              return <>
                <Section title="Regulars you might be losing">
                  <span className="hint">{risk.explain}</span>
                  {risk.clients.length ? <ul className="plainlist">{risk.clients.map((c) => <li key={c.id}><Link to={`/clients/${c.id}`}><b>{c.name}</b></Link> <span className="muted">· {c.visits} visits · last came {new Date(c.lastVisit).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span></li>)}</ul> : <p className="muted">Nobody at the moment.</p>}
                </Section>
                <Section title="Most visits"><HBars empty="No visits in this period." items={(d.regulars as { name: string; visits: number }[]).map((r) => ({ label: r.name, value: r.visits, display: String(r.visits) }))} /></Section>
              </>;
            })()}
            {tab === "conversion" && (() => {
              const f = d.funnel as { sources: { source: string; label: string; leads: number; joined: number; bought: number; revenue: string }[]; total: { leads: number; joined: number; bought: number; revenue: string } };
              const js = d.journeys as { name: string; started: number; converted: number; rate: number }[];
              const rows = f.sources.filter((x) => x.leads + x.joined);
              return <>
                <Section title="Leads by where they came from" wide>
                  <div className="tblwrap"><table className="tbl">
                    <thead><tr><th>Source</th><th className="num">Came in</th><th className="num">Joined</th><th className="num">Bought</th><th className="num">First purchases</th></tr></thead>
                    <tbody>{rows.map((x) => <tr key={x.source}><td>{x.label}</td><td className="num">{x.leads}</td><td className="num">{x.joined}</td><td className="num">{x.bought}</td><td className="num">{x.revenue}</td></tr>)}
                      {!rows.length && <tr><td colSpan={5} className="empty">No leads in this period.</td></tr>}
                    </tbody>
                  </table></div>
                </Section>
                {js.length > 0 && <Section title="Journeys that reached their goal" wide><HBars max={100} empty="" items={js.map((j) => ({ label: j.name, value: j.rate, display: `${j.rate}%`, note: `${j.converted} of ${j.started}` }))} /></Section>}
              </>;
            })()}
          </div>
        </>
      )}
      {toast}
    </>
  );
}
