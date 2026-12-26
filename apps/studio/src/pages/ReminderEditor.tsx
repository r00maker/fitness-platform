import { useEffect, useState } from "react";
import { AGENT_JOBS, AGENT_NEVER_SEES, AGENT_RECIPIENT_ROLES, AGENT_SEES, type AgentDefinition, type AgentJobType, type AgentSees } from "@studio/shared";
import { api, type ApiError } from "../lib/api";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";
import { NumberField } from "./marketing/shared";

/**
 * Set up a team reminder: its name, when it runs, what it checks, who it tells and what it can
 * see, with a live preview of exactly what it would send right now. Reminders only ever tell
 * staff, never clients, and never change anything. They can never see client names, contact
 * details, health notes, payments, prices, packages or pay; an instructor only hears about their
 * own classes. What the job needs to see is ticked and can't be unticked.
 */
type Named = { id: string; name: string };
interface Preview { description: string; summary: string; messages: { to: string; role: string; title: string; body: string }[] }

const ROLE_LABELS: Record<(typeof AGENT_RECIPIENT_ROLES)[number], string> = { owner: "Owners", admin: "Admins", front_desk: "Front of House", instructor: "Instructors" };
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAYS_AHEAD: Record<AgentJobType, { min: number; max: number; label: string }> = {
  cover_classes: { min: 1, max: 14, label: "Covers in the next" },
  low_bookings: { min: 0, max: 7, label: "Classes in the next" },
  teaching: { min: 0, max: 7, label: "Classes in the next" },
  no_instructor: { min: 1, max: 30, label: "Classes in the next" },
  busy_waitlist: { min: 0, max: 7, label: "Classes in the next" },
  open_cover: { min: 1, max: 14, label: "Requests for classes in the next" },
};
/** A sensible job when switching type (keeps what the job needs to see ticked). */
function jobFor(type: AgentJobType): AgentDefinition["job"] {
  switch (type) {
    case "cover_classes": return { type, daysAhead: 1 };
    case "low_bookings": return { type, daysAhead: 1, below: { mode: "count", value: 3 } };
    case "teaching": return { type, daysAhead: 1 };
    case "no_instructor": return { type, daysAhead: 7 };
    case "busy_waitlist": return { type, daysAhead: 1, atLeast: 3 };
    case "open_cover": return { type, daysAhead: 3 };
  }
}
/** "18:30" → "6:30pm". */
const clock = (t: string) => { const [h, m] = t.split(":").map(Number) as [number, number]; return `${((h + 11) % 12) + 1}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const daysText = (n: number) => (n === 0 ? "later today" : n === 1 ? "tomorrow" : `${n} days`);

export function ReminderEditor({ id, name: startName, definition, starter, onClose, onDone }: { id: string | null; name: string; definition: AgentDefinition; starter?: string; onClose(): void; onDone(msg: string): void }) {
  const [name, setName] = useState(startName);
  const [def, setDef] = useState<AgentDefinition>(definition);
  const [staff, setStaff] = useState<{ id: string; firstName: string; lastName: string; role: string }[]>([]);
  const [types, setTypes] = useState<Named[]>([]);
  const [locations, setLocations] = useState<Named[]>([]);
  const [preview, setPreview] = useState<Preview | { error: string } | null>(null);
  const confirm = useConfirm();
  useEffect(() => {
    api<typeof staff>("GET", "/staff").then((s) => setStaff(s.filter((p) => p.role !== "client")), () => {});
    api<(Named & { kind?: string })[]>("GET", "/class-types").then((t) => setTypes(t.filter((x) => x.kind !== "appointment")), () => {});
    api<Named[]>("GET", "/locations").then(setLocations, () => {});
  }, []);
  // Live preview, a moment after each change.
  const key = JSON.stringify(def) + name;
  useEffect(() => {
    const t = setTimeout(() => { api<Preview>("POST", "/agents/preview", { name: name.trim() || "Your reminder", definition: def }).then(setPreview, (e: ApiError) => setPreview({ error: e.message })); }, 400);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const job = AGENT_JOBS[def.job.type];
  const needs = job.needs as readonly AgentSees[];
  const setJob = (p: Partial<AgentDefinition["job"]>) => setDef({ ...def, job: { ...def.job, ...p } as AgentDefinition["job"] });
  const switchJob = (type: AgentJobType) => {
    const j = AGENT_JOBS[type];
    setDef({ ...def, job: jobFor(type), sees: [...new Set([...def.sees, ...j.needs])] as AgentSees[], when: def.when.type === "before_class" && !j.perClass ? { type: "daily", time: "19:00" } : def.when });
  };
  const n = def.notify;
  const ready = !!name.trim() && n.roles.length + n.userIds.length > 0;
  const range = DAYS_AHEAD[def.job.type];
  const lb = def.job.type === "low_bookings" ? def.job : null;
  return (
    <Modal wide title={id ? `Set up “${startName}”` : "New team reminder"} onClose={onClose} onSubmit={() => ready && void confirm.run(() => api(id ? "PATCH" : "POST", id ? `/agents/${id}` : "/agents", id ? { name: name.trim(), definition: def } : { name: name.trim(), definition: def, enabled: true, ...(starter ? { starter } : {}) }), () => onDone(id ? `“${name.trim()}” saved.` : `“${name.trim()}” is on.`))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !ready}>{id ? "Save" : "Add and switch on"}</button>
    </>}>
      <div className="remgrid">
        <div className="remform">
          <label className="fld">Name<input aria-label="Reminder name" maxLength={30} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Jeff" /></label>

          <fieldset className="remset"><legend>What it checks</legend>
            <label className="fld">Job<select aria-label="Job" value={def.job.type} onChange={(e) => switchJob(e.target.value as AgentJobType)}>{(Object.keys(AGENT_JOBS) as AgentJobType[]).map((k) => <option key={k} value={k}>{AGENT_JOBS[k].label}</option>)}</select></label>
            <span className="hint">{job.explain}</span>
            {!(def.when.type === "before_class" && job.perClass) && (
              <NumberField label={range.label} aria="Days ahead" value={def.job.daysAhead} min={range.min} suffix={def.job.daysAhead === 0 ? "days (later today)" : def.job.daysAhead === 1 ? "day (tomorrow)" : "days"} onChange={(v) => setJob({ daysAhead: Math.min(range.max, Math.max(range.min, v ?? range.min)) })} />
            )}
            {lb && <>
              <div className="formgrid">
                <label className="fld">Flag classes with fewer than<select aria-label="Measure" value={lb.below.mode} onChange={(e) => setJob({ below: e.target.value === "count" ? { mode: "count", value: 3 } : { mode: "percent", value: 30 } })}><option value="count">A number of people</option><option value="percent">A share of spots</option></select></label>
                <NumberField label={lb.below.mode === "count" ? "People booked" : "Percent of spots"} aria="Fewer than" value={lb.below.value} min={1} suffix={lb.below.mode === "count" ? "booked" : "% full"} onChange={(v) => setJob({ below: { ...lb.below, value: Math.max(1, Math.min(lb.below.mode === "count" ? 200 : 100, v ?? 1)) } })} />
              </div>
              <Picks label="Only these classes" none="Every class" items={types} ids={lb.classTypeIds ?? []} set={(ids) => setJob({ classTypeIds: ids.length ? ids : undefined })} />
              {locations.length > 1 && <Picks label="Only these locations" none="Every location" items={locations} ids={lb.locationIds ?? []} set={(ids) => setJob({ locationIds: ids.length ? ids : undefined })} />}
            </>}
            {def.job.type === "busy_waitlist" && <NumberField label="With at least" aria="Waiting at least" value={def.job.atLeast} min={1} suffix="people waiting" onChange={(v) => setJob({ atLeast: Math.max(1, Math.min(50, v ?? 1)) })} />}
          </fieldset>

          <fieldset className="remset"><legend>When it runs</legend>
            <div className="seg" role="group" aria-label="When it runs" style={{ alignSelf: "flex-start" }}>
              <button type="button" aria-pressed={def.when.type === "daily"} onClick={() => setDef({ ...def, when: { type: "daily", time: def.when.type === "daily" ? def.when.time : "19:00" } })}>At a set time</button>
              <button type="button" aria-pressed={def.when.type === "before_class"} disabled={!job.perClass} title={job.perClass ? undefined : `${job.label} runs once a day.`} onClick={() => setDef({ ...def, when: { type: "before_class", hoursBefore: 2 } })}>Before each class</button>
            </div>
            {def.when.type === "daily" ? (<>
              <label className="fld">Time<input type="time" aria-label="Time" value={def.when.time} onChange={(e) => e.target.value && setDef({ ...def, when: { ...def.when, time: e.target.value } as AgentDefinition["when"] })} style={{ maxWidth: 140 }} /></label>
              <div className="fld">On
                <div className="pickset" role="group" aria-label="Days of the week">
                  {WEEKDAYS.map((d, i) => {
                    const w = def.when.type === "daily" ? (def.when.weekdays ?? [1, 2, 3, 4, 5, 6, 7]) : [];
                    const on = w.includes(i + 1);
                    return <label key={d} className="check"><input type="checkbox" checked={on} disabled={on && w.length === 1} onChange={(e) => { const next = e.target.checked ? [...w, i + 1].sort() : w.filter((x) => x !== i + 1); setDef({ ...def, when: { type: "daily", time: (def.when as { time: string }).time, ...(next.length === 7 ? {} : { weekdays: next }) } }); }} />{d}</label>;
                  })}
                </div>
              </div>
            </>) : <NumberField label="Hours before each class" aria="Hours before" value={def.when.hoursBefore} min={1} suffix="hours" onChange={(v) => setDef({ ...def, when: { type: "before_class", hoursBefore: Math.max(1, Math.min(72, v ?? 1)) } })} />}
          </fieldset>

          <fieldset className="remset"><legend>Who it tells</legend>
            <span className="hint">Staff only, never clients. Instructors only hear about their own classes.</span>
            <div className="pickset" role="group" aria-label="Roles">
              {AGENT_RECIPIENT_ROLES.map((r) => <label key={r} className="check"><input type="checkbox" checked={n.roles.includes(r)} onChange={(e) => setDef({ ...def, notify: { ...n, roles: e.target.checked ? [...n.roles, r] : n.roles.filter((x) => x !== r) } })} />{ROLE_LABELS[r]}</label>)}
            </div>
            {staff.length > 0 && <Picks label="And these people" none="Nobody else" items={staff.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}` }))} ids={n.userIds} set={(ids) => setDef({ ...def, notify: { ...n, userIds: ids } })} />}
            {!(n.roles.length + n.userIds.length) && <span className="warntext">Choose who it tells.</span>}
          </fieldset>

          <fieldset className="remset"><legend>What it can see</legend>
            <div className="pickset col" role="group" aria-label="What it can see">
              {(Object.keys(AGENT_SEES) as AgentSees[]).map((k) => {
                const needed = needs.includes(k);
                return <label key={k} className="check"><input type="checkbox" checked={def.sees.includes(k)} disabled={needed} onChange={(e) => setDef({ ...def, sees: e.target.checked ? [...def.sees, k] : def.sees.filter((x) => x !== k) })} />{AGENT_SEES[k]}{needed && <span className="hint"> (this job needs it)</span>}</label>;
              })}
            </div>
            <span className="hint">It can never see: {AGENT_NEVER_SEES.join("; ").toLowerCase()}. And it never changes anything.</span>
          </fieldset>
        </div>

        <div className="rempreview" aria-label="What it would send right now">
          <h3 className="subhead">What it would send right now</h3>
          {!preview ? <p className="loading">Loading…</p> : "error" in preview ? <p className="warntext">{preview.error}</p> : <>
            <span className="muted">{preview.description}</span>
            <div className="preview-terms"><h4>Right now</h4><span>{preview.summary}</span></div>
            {preview.messages.length ? preview.messages.map((m, i) => <div key={i} className="tcpush"><span className="ap" aria-hidden="true">{m.to.charAt(0)}</span><div><b>{m.title}</b><span>{m.body}</span><span className="hint">To {m.to} ({m.role})</span></div></div>)
              : <p className="muted">Nothing to send right now. It checks again {def.when.type === "daily" ? `at ${clock(def.when.time)}` : "before each class"}.</p>}
          </>}
          <span className="hint">Looking {def.when.type === "before_class" ? "at each class before it starts" : `at ${daysText(def.job.daysAhead)}`}.</span>
        </div>
      </div>
      {confirm.node}
    </Modal>
  );
}

function Picks({ label, none, items, ids, set }: { label: string; none: string; items: Named[]; ids: string[]; set(ids: string[]): void }) {
  return (
    <div className="fld">{label} <span className="hint" style={{ fontWeight: 400 }}>(none ticked = {none.toLowerCase()})</span>
      <div className="pickset" role="group" aria-label={label}>
        {items.map((x) => <label key={x.id} className="check"><input type="checkbox" checked={ids.includes(x.id)} onChange={(e) => set(e.target.checked ? [...ids, x.id] : ids.filter((y) => y !== x.id))} />{x.name}</label>)}
      </div>
    </div>
  );
}
