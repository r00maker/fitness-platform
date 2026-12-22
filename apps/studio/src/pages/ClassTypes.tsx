import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CLASS_COLORS, whiteTextContrast } from "@studio/shared";
import { api, type ApiError } from "../lib/api";
import { plural, todayIn } from "../lib/format";
import { Avatar, Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Class types (owners and admins), as in the preview: group classes and private appointments,
 * each with its calendar colour, usual length, templates (or the packages that cover it), who
 * teaches and covers it, and how many are on this week. Edit or delete each one; "Edit teaching
 * lists" chooses who teaches what (cover requests go to them first).
 */
export interface ClassType { id: string; name: string; color: string; kind: "class" | "appointment"; description: string | null; defaultDurationMinutes: number | null; instructorIds: string[] }
interface Person { id: string; firstName: string; lastName: string; role: string }
interface Template { id: string; name: string; classTypeId: string }
interface PlanLite { id: string; name: string; classTypeIds: string[] }
const nameOf = (p: Person) => `${p.firstName} ${p.lastName}`.trim();

export function ClassTypes() {
  const [types, setTypes] = useState<ClassType[] | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [plans, setPlans] = useState<PlanLite[]>([]);
  const [week, setWeek] = useState<Map<string, number>>(new Map());
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ type?: ClassType; kind: "class" | "appointment" } | null>(null);
  const [del, setDel] = useState<ClassType | null>(null);
  const [lists, setLists] = useState(false);
  const [toast, say] = useToast();

  const load = useCallback(() => {
    Promise.all([api<ClassType[]>("GET", "/class-types"), api<Person[]>("GET", "/staff"), api<Template[]>("GET", "/templates"), api<PlanLite[]>("GET", "/package-plans"), api<{ timezone: string }[]>("GET", "/locations")])
      .then(async ([t, s, tp, pl, locs]) => {
        setTypes(t); setPeople(s.filter((x) => x.role !== "front_desk")); setTemplates(tp); setPlans(pl); setErr(null);
        const cal = await api<{ sessions: { classType: { id: string }; status: string }[] }>("GET", `/calendar?view=week&date=${todayIn(locs[0]?.timezone ?? "Asia/Singapore")}`).catch(() => ({ sessions: [] }));
        const m = new Map<string, number>();
        for (const x of cal.sessions) if (x.status === "scheduled") m.set(x.classType.id, (m.get(x.classType.id) ?? 0) + 1);
        setWeek(m);
      }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  const done = (m: string) => { setEdit(null); setDel(null); setLists(false); say(m); load(); };

  if (err) return <Notice kind="error" title="Class types didn't load">{err}</Notice>;
  if (!types) return <p className="loading">Loading…</p>;
  const teach = (t: ClassType) => t.instructorIds.length
    ? <span className="tags">{t.instructorIds.map((id) => { const p = people.find((x) => x.id === id); return p ? <span key={id} className="pchip"><Avatar name={nameOf(p)} size="xs" />{nameOf(p)}</span> : null; })}</span>
    : <span className="muted">Anyone who teaches</span>;
  const table = (kind: "class" | "appointment") => {
    const list = types.filter((t) => t.kind === kind);
    return (
      <div className="tblwrap">
        <table className="tbl cards">
          <thead><tr><th>{kind === "class" ? "Class" : "Appointment"}</th><th>Usual length</th><th>{kind === "class" ? "Templates" : "Packages that cover it"}</th><th>Who teaches{kind === "class" ? " and covers" : ""}</th><th className="num">This week</th><th aria-label="Actions" /></tr></thead>
          <tbody>
            {list.map((t) => {
              const tpls = templates.filter((x) => x.classTypeId === t.id).map((x) => x.name);
              const pkgs = plans.filter((p) => p.classTypeIds.includes(t.id)).map((p) => p.name);
              return (
                <tr key={t.id} aria-label={t.name}>
                  <td><div className="cellp"><span className="sw" style={{ background: t.color }} /><b>{t.name}</b></div></td>
                  <td data-label="Usual length">{t.defaultDurationMinutes ? `${t.defaultDurationMinutes} min` : <span className="muted">Not set</span>}</td>
                  <td className="full" data-label={kind === "class" ? "Templates" : "Packages"}>{(kind === "class" ? tpls : pkgs).join(", ") || <span className="muted">{kind === "class" ? "None" : "None yet. Add one under Packages."}</span>}</td>
                  <td className="full">{teach(t)}</td>
                  <td className="num" data-label="This week">{week.get(t.id) ?? 0}</td>
                  <td className="full"><span className="row nowrap"><button type="button" className="btn ghost sm" onClick={() => setEdit({ type: t, kind: t.kind })}>Edit</button><button type="button" className="btn ghost sm danger" onClick={() => setDel(t)}>Delete</button></span></td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={6} className="empty">{kind === "class" ? "No classes yet." : "No appointment types yet."}</td></tr>}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Class types</h1>
          <p className="muted">Your group classes and private appointments, their calendar colours and who can teach them.</p>
        </div>
        <button type="button" className="btn" onClick={() => setLists(true)}>Edit teaching lists</button>
      </div>
      <section className="ctsec" aria-label="Classes">
        <div className="ctsec-h"><div><h2>Classes</h2><span className="muted">Group classes on the schedule. Clients book a spot.</span></div><button type="button" className="btn primary" onClick={() => setEdit({ kind: "class" })}>+ New class</button></div>
        {table("class")}
      </section>
      <section className="ctsec" aria-label="Appointments">
        <div className="ctsec-h"><div><h2>Appointments</h2><span className="muted">Private or small-group sessions you book clients into. They need a package that covers them.</span></div><button type="button" className="btn primary" onClick={() => setEdit({ kind: "appointment" })}>+ New appointment type</button></div>
        {table("appointment")}
      </section>
      {edit && <TypeEditor type={edit.type} kind={edit.kind} taken={types} onClose={() => setEdit(null)} onDone={done} onDelete={(t) => { setEdit(null); setDel(t); }} />}
      {del && <DeleteType t={del} onClose={() => setDel(null)} onDone={done} />}
      {lists && <TeachingLists types={types} people={people} onClose={() => setLists(false)} onDone={done} />}
      {toast}
    </>
  );
}

/** Add or edit a class type: name, class or appointment, colour (readable with white text) and usual length. */
function TypeEditor({ type, kind, taken, onClose, onDone, onDelete }: { type?: ClassType; kind: "class" | "appointment"; taken: ClassType[]; onClose(): void; onDone(m: string): void; onDelete(t: ClassType): void }) {
  const firstFree = CLASS_COLORS.find((c) => !taken.some((t) => t.color.toUpperCase() === c.hex))?.hex ?? "#4F46E5";
  const [name, setName] = useState(type?.name ?? "");
  const [k, setK] = useState<"class" | "appointment">(type?.kind ?? kind);
  const [color, setColor] = useState(type?.color ?? firstFree);
  const [hex, setHex] = useState(type?.color ?? firstFree);
  const [len, setLen] = useState(String(type?.defaultDurationMinutes ?? 50));
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const valid = /^#[0-9a-f]{6}$/i.test(color);
  const readable = valid && whiteTextContrast(color) >= 3;
  const save = () => {
    const n = name.trim();
    if (!n) { setProblem("Give it a name."); return; }
    if (taken.some((t) => t.id !== type?.id && t.name.toLowerCase() === n.toLowerCase())) { setProblem(`There's already one called “${n}”.`); return; }
    if (!readable) { setProblem("Pick a darker colour, so white text on the calendar stays readable."); return; }
    setProblem(null);
    const body = { name: n, kind: k, color: color.toUpperCase(), defaultDurationMinutes: Math.max(5, Math.min(600, Number(len) || 50)) };
    let off = 0;
    void confirm.run(
      async () => { off = (await api<{ classpassSwitchedOff?: number }>(type ? "PATCH" : "POST", type ? `/class-types/${type.id}` : "/class-types", body)).classpassSwitchedOff ?? 0; },
      () => onDone(type ? `${n} saved.${off ? ` ${plural(off, "upcoming class", "upcoming classes")} stopped taking ClassPass.` : ""}` : `${n} added. ${k === "appointment" ? "Book one with + New class on the schedule." : "Pick it when you add a class."}`),
    );
  };
  return (
    <Modal title={type ? `Edit ${type.name}` : k === "appointment" ? "New appointment type" : "New class type"} onClose={onClose} onSubmit={save} footer={<>
      {type && <button type="button" className="btn ghost danger" style={{ marginRight: "auto" }} onClick={() => onDelete(type)}>Delete</button>}
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !readable}>{type ? "Save" : k === "appointment" ? "Add appointment type" : "Add class type"}</button>
    </>}>
      <label className="fld">Name<input aria-label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={k === "appointment" ? "e.g. Private reformer" : "e.g. Reformer Pilates"} /></label>
      <fieldset className="plainset"><legend>Kind</legend>
        <div className="optgrid">
          <label className={`opt${k === "class" ? " on" : ""}`}><input type="radio" name="kind" checked={k === "class"} onChange={() => setK("class")} /><span><b>Class</b><span className="hint">On your public schedule. Clients book themselves.</span></span></label>
          <label className={`opt${k === "appointment" ? " on" : ""}`}><input type="radio" name="kind" checked={k === "appointment"} onChange={() => setK("appointment")} /><span><b>Appointment</b><span className="hint">Private sessions, like one-to-ones. Not on the public schedule; you book the client in.</span></span></label>
        </div>
        {type?.kind === "class" && k === "appointment" && <Notice kind="info">Upcoming classes of this type stop taking ClassPass bookings (ClassPass is only for classes). Bookings already made stay.</Notice>}
      </fieldset>
      <fieldset className="plainset"><legend>Calendar colour</legend>
        <div className="ctswatches" role="radiogroup" aria-label="Colour">
          {CLASS_COLORS.map((c) => <button key={c.hex} type="button" role="radio" aria-checked={color.toUpperCase() === c.hex} aria-label={c.name} title={c.name} style={{ ["--c" as string]: c.hex }} onClick={() => { setColor(c.hex); setHex(c.hex); }} />)}
        </div>
        <span className="row">
          <span className="ctdot" style={{ background: valid ? color : "transparent" }} />
          <input aria-label="Hex colour" maxLength={7} style={{ width: 110, fontFamily: "ui-monospace, monospace" }} value={hex} onChange={(e) => { let v = e.target.value.trim(); if (v && v[0] !== "#") v = `#${v}`; setHex(v); setColor(v); }} />
          <span className="hint">Or type your studio's own colour, like #2F6B5A.</span>
        </span>
        {!valid ? <span className="hint warntext">Colours look like # and six letters or numbers, e.g. #4F46E5.</span> : !readable ? <span className="hint warntext">That colour is too light for white text on the calendar. Pick a darker shade.</span> : null}
      </fieldset>
      <label className="fld">Usual length (minutes)<input aria-label="Usual length (minutes)" type="number" min={5} max={600} style={{ maxWidth: 120 }} value={len} onChange={(e) => setLen(e.target.value)} /></label>
      <div className="fld"><span>Preview</span>
        <div className="ctprev" style={{ ["--t" as string]: valid ? color : "#888" }}><span>9:00 to {k === "appointment" ? "9:55" : "9:50"}</span><b>{name.trim() || (k === "appointment" ? "Appointment name" : "Class name")}</b><span>{k === "appointment" ? "Appointment · Ana Lim" : "Ana Lim · 4 spots left"}</span></div>
      </div>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

/** Delete: refused while it's on the calendar (with a link to them); otherwise asks first and says what else goes. */
function DeleteType({ t, onClose, onDone }: { t: ClassType; onClose(): void; onDone(m: string): void }) {
  const [state, setState] = useState<{ kind: "checking" } | { kind: "blocked"; message: string } | { kind: "ask"; message: string; codes: string[] } | { kind: "error"; message: string }>({ kind: "checking" });
  const [busy, setBusy] = useState(false);
  const attempt = async (ack: string[]) => {
    setBusy(true);
    try {
      await api("DELETE", `/class-types/${t.id}`, { acknowledge: ack });
      onDone(`${t.name} deleted.`);
    } catch (e) {
      const err = e as ApiError;
      if (err.code === "class_type_in_use") setState({ kind: "blocked", message: err.message });
      else if (err.needsConfirmation && err.details.flags?.length) setState({ kind: "ask", message: err.details.flags.map((f) => f.message).join(" "), codes: err.details.flags.map((f) => f.code) });
      else setState({ kind: "error", message: err.message });
    } finally { setBusy(false); }
  };
  // Ask the API what deleting it would mean before anything is deleted.
  useEffect(() => { void attempt([]); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title={state.kind === "blocked" ? `${t.name} is still on the calendar` : `Delete ${t.name}?`} onClose={onClose} onSubmit={() => state.kind === "ask" && void attempt(state.codes)} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>{state.kind === "blocked" ? "Close" : "Keep it"}</button>
      {state.kind === "blocked" && <Link className="btn primary" to="/schedule?view=month">Show the schedule</Link>}
      {state.kind === "ask" && <button type="submit" className="btn danger" disabled={busy}>Delete {t.kind === "appointment" ? "appointment type" : "class type"}</button>}
    </>}>
      {state.kind === "checking" && <span className="muted">Checking what this would affect…</span>}
      {state.kind === "blocked" && <Notice kind="error">{state.message}</Notice>}
      {state.kind === "ask" && <Notice kind="warn">{state.message}</Notice>}
      {state.kind === "error" && <Notice kind="error">{state.message}</Notice>}
    </Modal>
  );
}

/** Who teaches (and covers) each class type. No one ticked: anyone who teaches can be asked. */
function TeachingLists({ types, people, onClose, onDone }: { types: ClassType[]; people: Person[]; onClose(): void; onDone(m: string): void }) {
  const [draft, setDraft] = useState<Record<string, string[]>>(() => Object.fromEntries(types.map((t) => [t.id, [...t.instructorIds]])));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const toggle = (tid: string, pid: string) => setDraft((d) => ({ ...d, [tid]: d[tid]!.includes(pid) ? d[tid]!.filter((x) => x !== pid) : [...d[tid]!, pid] }));
  const save = async () => {
    setBusy(true); setProblem(null);
    try {
      for (const t of types) if (JSON.stringify([...draft[t.id]!].sort()) !== JSON.stringify([...t.instructorIds].sort())) await api("PUT", `/class-types/${t.id}/instructors`, { instructorIds: draft[t.id] });
      onDone("Teaching lists saved.");
    } catch (e) { setProblem((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Teaching lists" wide onClose={onClose} onSubmit={() => void save()} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={busy}>Save lists</button>
    </>}>
      <span className="hint">Who teaches and covers each class. Cover requests go to these instructors first.</span>
      {types.map((t) => (
        <div key={t.id} className="tl-row" style={{ ["--t" as string]: t.color }} role="group" aria-label={`Who teaches ${t.name}`}>
          <b><span className="sw" style={{ background: t.color }} />{t.name}</b>
          <div className="chips">
            {people.map((p) => <button key={p.id} type="button" aria-pressed={draft[t.id]!.includes(p.id)} onClick={() => toggle(t.id, p.id)}><Avatar name={nameOf(p)} size="xs" />{nameOf(p)}</button>)}
          </div>
          <span className="hint">{draft[t.id]!.length ? `${plural(draft[t.id]!.length, "instructor")} on the list.` : "No list: anyone who teaches can be asked."}</span>
        </div>
      ))}
      {problem && <Notice kind="error">{problem}</Notice>}
    </Modal>
  );
}
