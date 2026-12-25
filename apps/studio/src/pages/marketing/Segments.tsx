import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst, NumberField } from "./shared";

/**
 * Segments: groups of clients by rules (classes, spend, packages, tags…), with a live count.
 * Used by Tell clients, banners, campaigns and journeys. The count is always worked out now, so
 * a segment's people change as clients do.
 */
export type Field = { group: string; kind: "number" | "choice" | "pick"; label: string; unit?: string; within?: boolean; help: string; options?: string[]; pick?: string };
export interface Options { segmentFields: Record<string, Field>; optionLabels: Record<string, string>; pick: Record<string, { id: string; name: string }[]> }
export type Rule = { field: string; op?: "at_least" | "at_most" | "between"; value?: number | string; value2?: number; ids?: string[]; withinDays?: number };
interface Definition { match: "all" | "any"; rules: Rule[] }
interface Segment { id: string; name: string; description: string | null; definition: Definition; count: number; rules: string[] }

const OPS = { at_least: "at least", at_most: "at most", between: "between" } as const;

/** A sensible first rule for a field. */
export function blank(field: string, f: Field): Rule {
  if (f.kind === "number") return { field, op: "at_least", value: 1 };
  if (f.kind === "choice") return { field, value: f.options?.[0] ?? "" };
  return { field, ids: [] };
}

export function Segments({ currency }: { currency: string }) {
  const [list, setList] = useState<Segment[] | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Segment | "new" | null>(null);
  const [deleting, setDeleting] = useState<Segment | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const load = useCallback(() => { api<Segment[]>("GET", "/segments").then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => { load(); api<Options>("GET", "/marketing/options").then(setOpts, (e: ApiError) => setErr(e.message)); }, [load]);
  const remove = async (s: Segment) => {
    setBusy(true);
    try { await api("DELETE", `/segments/${s.id}`); say(`“${s.name}” deleted.`); setDeleting(null); load(); } catch (e) { say((e as ApiError).message); setDeleting(null); } finally { setBusy(false); }
  };
  if (err) return <Notice kind="error" title="Segments didn't load">{err}</Notice>;
  if (!list || !opts) return <p className="loading">Loading…</p>;
  return (
    <section aria-label="Segments" className="stack" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <span className="muted">Groups of clients by what they do. Use them in Tell clients, banners, campaigns and journeys. Counts are always up to date.</span>
        <button type="button" className="btn primary" onClick={() => setEditing("new")}>+ New segment</button>
      </div>
      <div className="mgrid">
        {list.map((s) => (
          <div key={s.id} className="card mcard" aria-label={s.name}>
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
              <span style={{ minWidth: 0 }}><b>{s.name}</b>{s.description && <><br /><span className="muted">{s.description}</span></>}</span>
              <span className="mcount"><b>{s.count}</b><span className="muted">{s.count === 1 ? "client" : "clients"}</span></span>
            </div>
            <ul className="rulelist">{s.rules.map((r) => <li key={r}>{r}</li>)}{!s.rules.length && <li>Every client</li>}</ul>
            {s.definition.rules.length > 1 && <span className="hint">{s.definition.match === "all" ? "Clients who match all of these." : "Clients who match any of these."}</span>}
            {deleting?.id === s.id
              ? <AskFirst title={`Delete “${s.name}”?`} yes="Delete segment" busy={busy} onYes={() => void remove(s)} onNo={() => setDeleting(null)}>Banners showing to it stop showing. Campaigns and Tell clients already sent aren't affected. A journey that starts from it has to be changed first.</AskFirst>
              : <span className="row"><button type="button" className="btn sm" onClick={() => setEditing(s)}>Edit</button><button type="button" className="btn ghost sm danger" onClick={() => setDeleting(s)}>Delete…</button></span>}
          </div>
        ))}
      </div>
      {!list.length && <Notice kind="info" title="No segments yet">Make one to reach, for example, clients who haven't come in 30 days, or who have a package running out.</Notice>}
      {editing && <SegmentForm seg={editing === "new" ? null : editing} opts={opts} currency={currency} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); load(); }} />}
      {toast}
    </section>
  );
}

function SegmentForm({ seg, opts, currency, onClose, onDone }: { seg: Segment | null; opts: Options; currency: string; onClose(): void; onDone(m: string): void }) {
  const fields = opts.segmentFields;
  const [name, setName] = useState(seg?.name ?? "");
  const [description, setDescription] = useState(seg?.description ?? "");
  const [match, setMatch] = useState<"all" | "any">(seg?.definition.match ?? "all");
  const [rules, setRules] = useState<Rule[]>(seg?.definition.rules ?? []);
  const [preview, setPreview] = useState<{ count: number; of: number; rules: string[] } | { error: string } | null>(null);
  const confirm = useConfirm();
  const definition = { match, rules };
  const ready = rules.every((r) => fields[r.field]?.kind !== "pick" || (r.ids?.length ?? 0) > 0);
  // Live count, a moment after each change.
  const key = JSON.stringify(definition);
  useEffect(() => {
    if (!ready) { setPreview(null); return; }
    const t = setTimeout(() => { api<{ count: number; of: number; rules: string[] }>("POST", "/segments/preview", definition).then(setPreview, (e: ApiError) => setPreview({ error: e.message })); }, 300);
    return () => clearTimeout(t);
  }, [key, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const setRule = (i: number, r: Rule) => setRules(rules.map((x, k) => (k === i ? r : x)));
  const firstField = Object.keys(fields)[0]!;
  return (
    <Modal wide title={seg ? `Edit “${seg.name}”` : "New segment"} onClose={onClose} onSubmit={() => void confirm.run(() => api(seg ? "PATCH" : "POST", seg ? `/segments/${seg.id}` : "/segments", { name: name.trim(), description: description.trim() || null, definition }), () => onDone(seg ? "Segment saved." : `“${name.trim()}” added.`))} footer={<>
      <span className="segcount" aria-live="polite">{preview && "count" in preview ? <><b>{preview.count}</b> of {preview.of} clients</> : preview && "error" in preview ? <span className="warntext">{preview.error}</span> : !ready ? <span className="hint">Choose at least one for each filter.</span> : null}</span>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !name.trim() || !ready}>{seg ? "Save" : "Add segment"}</button>
    </>}>
      <div className="formgrid">
        <label className="fld">Name<input aria-label="Segment name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Haven't come in a month" /></label>
        <label className="fld"><span>Description <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Segment description" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      </div>
      {rules.length > 1 && (
        <div className="seg" role="group" aria-label="Match" style={{ alignSelf: "flex-start" }}>
          <button type="button" aria-pressed={match === "all"} onClick={() => setMatch("all")}>Match all filters</button>
          <button type="button" aria-pressed={match === "any"} onClick={() => setMatch("any")}>Match any filter</button>
        </div>
      )}
      <div className="rules" role="group" aria-label="Filters">
        {rules.map((r, i) => <RuleRow key={i} r={r} label={`Filter ${i + 1}`} opts={opts} currency={currency} set={(nr) => setRule(i, nr)} onRemove={() => setRules(rules.filter((_, k) => k !== i))} />)}
        <span><button type="button" className="btn sm" disabled={rules.length >= 20} onClick={() => setRules([...rules, blank(firstField, fields[firstField]!)])}>+ Add a filter</button></span>
        {!rules.length && <span className="hint">With no filters, the segment is every client.</span>}
      </div>
      {preview && "rules" in preview && preview.rules.length > 0 && <div className="preview-terms"><h4>Who's in it</h4><ul className="rulelist">{preview.rules.map((x) => <li key={x}>{x}</li>)}</ul></div>}
      {confirm.node}
    </Modal>
  );
}

/** One filter: a field, then a comparison and value, a choice, or a pick list (and "in the last N days"). Used by segments and journey checks. */
export function RuleRow({ r, label, opts, currency, set, onRemove }: { r: Rule; label: string; opts: Options; currency: string; set(r: Rule): void; onRemove?(): void }) {
  const fields = opts.segmentFields;
  const groups = [...new Set(Object.values(fields).map((f) => f.group))];
  const f = fields[r.field]!;
  const money = f.unit === "money";
  return (
    <div className="rulerow">
      <select aria-label={label} value={r.field} onChange={(e) => set(blank(e.target.value, fields[e.target.value]!))}>
        {groups.map((g) => <optgroup key={g} label={g}>{Object.entries(fields).filter(([, x]) => x.group === g).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}</optgroup>)}
      </select>
      {f.kind === "number" && <>
        <select aria-label={`${label} comparison`} value={r.op} onChange={(e) => set({ ...r, op: e.target.value as Rule["op"], value2: e.target.value === "between" ? Math.max(Number(r.value ?? 0), 1) * 2 : undefined })}>{Object.entries(OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <NumberField label="" aria={`${label} value`} value={money ? Number(r.value ?? 0) / 100 : Number(r.value ?? 0)} suffix={money ? currency : f.unit} onChange={(v) => set({ ...r, value: Math.max(0, money ? Math.round((v ?? 0) * 100) : (v ?? 0)) })} />
        {r.op === "between" && <NumberField label="" aria={`${label} up to`} value={money ? (r.value2 ?? 0) / 100 : (r.value2 ?? 0)} suffix={`and ${money ? currency : f.unit}`} onChange={(v) => set({ ...r, value2: Math.max(0, money ? Math.round((v ?? 0) * 100) : (v ?? 0)) })} />}
      </>}
      {f.kind === "choice" && <select aria-label={`${label} value`} value={String(r.value ?? "")} onChange={(e) => set({ ...r, value: e.target.value })}>{(f.options ?? []).map((o) => <option key={o} value={o}>{opts.optionLabels[o] ?? o}</option>)}</select>}
      {f.kind === "pick" && (
        <div className="pickset" role="group" aria-label={`${label} choices`}>
          {(opts.pick[f.pick!] ?? []).map((o) => (
            <label key={o.id} className="check"><input type="checkbox" checked={r.ids?.includes(o.id) ?? false} onChange={(e) => set({ ...r, ids: e.target.checked ? [...(r.ids ?? []), o.id] : (r.ids ?? []).filter((x) => x !== o.id) })} />{o.name}</label>
          ))}
          {!(opts.pick[f.pick!] ?? []).length && <span className="hint">Nothing to choose from yet.</span>}
        </div>
      )}
      {f.within && <label className="check"><input type="checkbox" checked={!!r.withinDays} onChange={(e) => set({ ...r, withinDays: e.target.checked ? 30 : undefined })} />in the last</label>}
      {f.within && r.withinDays && <NumberField label="" aria={`${label} days`} value={r.withinDays} min={1} suffix="days" onChange={(v) => set({ ...r, withinDays: Math.max(1, v ?? 1) })} />}
      {onRemove && <button type="button" className="btn ghost sm" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}>Remove</button>}
      <span className="hint rulehelp">{f.help}</span>
    </div>
  );
}
