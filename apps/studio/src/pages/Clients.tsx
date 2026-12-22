import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Avatar, Notice } from "../components/ui";

export interface Tag { id: string; name: string; color: string; pinned?: boolean }
interface Row {
  id: string; firstName: string; lastName: string; email: string; phone: string | null; source: string;
  waiver: "complete" | "missing" | "not_required"; health: string[]; packages: string[];
  classesAttended: number; lastClassAt: string | null; nettSpend: string; nettSpendCents: number; tags: Tag[];
}
interface Overview { total: number; waiverRequired: boolean; clients: Row[] }
type Sort = "name" | "classes" | "last_class" | "spend";

export const fullName = (r: { firstName: string; lastName: string }) => `${r.firstName} ${r.lastName}`.trim();
/** "Today", "3 days ago", "5 weeks ago". */
export function sinceText(iso: string | null) {
  if (!iso) return null;
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  if (days < 1) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return plural(Math.floor(days / 30), "month") + " ago";
}

/** Everyone who books with the studio: find someone, see who needs a waiver or has an injury, open their page. */
export function Clients() {
  const nav = useNavigate();
  const [q, setQ] = useState("");
  const [tagId, setTagId] = useState("");
  const [sort, setSort] = useState<Sort>("name");
  const [data, setData] = useState<Overview | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api<Tag[]>("GET", "/client-tags").then(setTags, () => setTags([])); }, []);
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams({ sort });
      if (q.trim()) p.set("q", q.trim());
      if (tagId) p.set("tagId", tagId);
      api<Overview>("GET", `/clients/overview?${p}`).then((d) => { setData(d); setErr(null); }, (e: ApiError) => setErr(e.message));
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q, tagId, sort]);

  const th = (k: Sort, label: string) => (
    <th className={k === "name" ? "" : "num"} aria-sort={sort === k ? (k === "name" ? "ascending" : "descending") : undefined}>
      <button type="button" className="thsort" aria-pressed={sort === k} onClick={() => setSort(k)}>{label}{sort === k ? " ↓" : ""}</button>
    </th>
  );
  const open = (r: Row) => nav(`/clients/${r.id}`);
  const filtered = !!q.trim() || !!tagId;
  const cols = data?.waiverRequired ? 8 : 7;

  return (
    <>
      <div className="pagehead">
        <div><h1>Clients</h1><p className="muted">{data ? `${plural(data.total, "client")}. Search by name, email or phone, or pick a tag.` : " "}</p></div>
      </div>
      <div className="row">
        <input type="search" className="search" placeholder="Search by name, email or phone" aria-label="Search clients" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: "1 1 240px" }} />
        <select className="phoneonly" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="name">Sort: name</option><option value="classes">Sort: most classes</option><option value="last_class">Sort: last class</option><option value="spend">Sort: nett spend</option>
        </select>
        {tags.length > 0 && (
          <select aria-label="Tag" value={tagId} onChange={(e) => setTagId(e.target.value)}>
            <option value="">All tags</option>
            {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>
      {err && <Notice kind="error" title="Clients didn't load">{err}</Notice>}
      {!data && !err && <p className="loading">Loading…</p>}
      {data && (
        <>
          {filtered && <p className="muted" style={{ margin: 0 }}><b>{data.clients.length}</b> of {plural(data.total, "client")}</p>}
          <div className="tblwrap">
            <table className="tbl cards">
              <thead><tr>{th("name", "Client")}{data.waiverRequired && <th>Waiver</th>}<th>Health</th><th>Package</th>{th("classes", "Classes")}{th("last_class", "Last class")}{th("spend", "Nett spend")}<th>Tags</th></tr></thead>
              <tbody>
                {data.clients.map((r) => (
                  <tr key={r.id} className="click" tabIndex={0} onClick={() => open(r)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(r); } }} aria-label={`Open ${fullName(r)}`}>
                    <td><div className="cellp"><Avatar name={fullName(r)} size="xs" /><b>{fullName(r) || r.email}</b>{r.source === "classpass" && <span className="tag">ClassPass</span>}</div></td>
                    {data.waiverRequired && <td className={r.waiver === "complete" ? "blank" : ""}>{r.waiver === "complete" ? <span className="tag ok">Done</span> : <span className="tag bad">No waiver</span>}</td>}
                    <td className={r.health.length ? "" : "blank"}>{r.health.length ? r.health.map((h) => <span key={h} className="tag warn">{h}</span>) : <span className="muted">–</span>}</td>
                    <td className="full" data-label="Package">{r.packages.length ? r.packages.join(", ") : <span className="muted">None</span>}</td>
                    <td className="num" data-label={r.classesAttended ? "Classes" : undefined}>{r.classesAttended || <span className="tag ok">New</span>}</td>
                    <td className={`num nowrap ${r.lastClassAt ? "" : "blank"}`} data-label="Last class">{sinceText(r.lastClassAt) ?? <span className="muted">–</span>}</td>
                    <td className={`num nowrap ${r.nettSpendCents ? "" : "blank"}`} data-label="Spent">{r.nettSpendCents ? r.nettSpend : <span className="muted">–</span>}</td>
                    <td className={r.tags.length ? "full" : "blank"}><span className="tags">{r.tags.map((t) => <span key={t.id} className="ctag" style={{ ["--c" as string]: t.color }}>{t.name}</span>)}</span></td>
                  </tr>
                ))}
                {!data.clients.length && <tr><td colSpan={cols} className="empty">{filtered ? "No clients match. Try another search or tag." : "No clients yet. They appear here when they sign up or you book them in."}</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
