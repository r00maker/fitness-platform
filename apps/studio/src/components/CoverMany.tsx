import { useEffect, useMemo, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { addDays, clock, plural, todayIn } from "../lib/format";
import { Avatar, Notice } from "./ui";
import { useConfirm } from "./Confirm";
import { Modal } from "./Modal";

/**
 * Cover for several classes at once: someone away for a few days. Choose who's away and the dates;
 * their classes in that range are listed, and the ones needing cover are ticked.
 *  - Owners and admins: assign one cover instructor for all of them (or someone different per
 *    class), or ask instructors first. Assigning also changes cover on classes already covered.
 *  - Instructors (`self`): ask for cover on their own classes, with one reason.
 * Everything is saved in one go, and the API asks once about any clashes, naming each class.
 */
interface Option { id: string; name: string; onTeachingList: boolean; busy: boolean }
interface PlanClass {
  id: string; className: string; displayDate: string; localDate: string; localTime: string; locationName: string; color: string | null;
  state: "needs_cover" | "requested" | "covered"; coveredByName: string | null; options?: Option[]; suggested?: string[];
}
interface Plan { instructorId: string; instructorName: string; classes: PlanClass[] }
interface Person { id: string; firstName: string; lastName: string; role: string }

const label = (c: PlanClass) => `${c.className}, ${c.displayDate} at ${clock(c.localTime)}`;
const STATE: Record<PlanClass["state"], [string, string]> = { needs_cover: ["warn", "Needs cover"], requested: ["", "Cover requested"], covered: ["ok", "Covered"] };

export function CoverMany({ self, onClose, onDone }: { self?: { userId: string }; onClose(): void; onDone(msg: string): void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [who, setWho] = useState(self?.userId ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mode, setMode] = useState<"assign" | "ask">(self ? "ask" : "assign");
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [forAll, setForAll] = useState("");
  const [per, setPer] = useState<Record<string, string>>({});
  const [asked, setAsked] = useState<Set<string> | null>(null);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm({ where: (id) => { const c = plan?.classes.find((x) => x.id === id); return c ? label(c) : undefined; } });

  // Dates start at today in the studio's time zone, for a week.
  useEffect(() => {
    // Only fills dates nobody has typed yet.
    const start = (t: string) => { setFrom((x) => x || t); setTo((x) => x || addDays(t, 6)); };
    api<{ timezone: string }[]>("GET", "/locations").then(
      (l) => start(todayIn(l[0]?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)),
      () => start(todayIn(Intl.DateTimeFormat().resolvedOptions().timeZone)),
    );
    if (!self) api<Person[]>("GET", "/staff").then((s) => setPeople(s.filter((x) => x.role !== "front_desk")), () => setPeople([]));
  }, [self]);

  useEffect(() => {
    if (!who || !from || !to) { setPlan(null); return; }
    if (to < from) { setErr("The end date is before the start date."); setPlan(null); return; }
    let live = true;
    setErr(null);
    api<Plan>("GET", `/cover/plan?instructorId=${who}&from=${from}&to=${to}`).then((p) => {
      if (!live) return;
      setPlan(p);
      setTicked(new Set(p.classes.filter((c) => c.state === "needs_cover").map((c) => c.id)));
      setPer({});
      setAsked(null);
    }, (e: ApiError) => { if (live) { setErr(e.message); setPlan(null); } });
    return () => { live = false; };
  }, [who, from, to]);

  // Everyone who could cover any of these classes, with how many of them they're busy for.
  const candidates = useMemo(() => {
    const m = new Map<string, { id: string; name: string; busy: number }>();
    for (const c of plan?.classes ?? []) for (const o of c.options ?? []) {
      const x = m.get(o.id) ?? { id: o.id, name: o.name, busy: 0 };
      if (o.busy && ticked.has(c.id)) x.busy++;
      m.set(o.id, x);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [plan, ticked]);
  useEffect(() => {
    if (plan && !asked) setAsked(new Set(plan.classes.flatMap((c) => c.suggested ?? [])));
  }, [plan, asked]);

  const selectable = (c: PlanClass) => (mode === "ask" ? c.state === "needs_cover" : true);
  const chosen = (plan?.classes ?? []).filter((c) => ticked.has(c.id) && selectable(c));
  const coverFor = (c: PlanClass) => per[c.id] ?? (c.options?.some((o) => o.id === forAll) ? forAll : "");
  const toggle = (id: string) => setTicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAsk = (id: string) => setAsked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const save = () => {
    if (!chosen.length) { setProblem("Tick at least one class."); return; }
    if (mode === "assign") {
      const missing = chosen.filter((c) => !coverFor(c));
      if (missing.length) { setProblem(`Choose who covers ${missing.length === chosen.length ? "these classes" : label(missing[0]!)}.`); return; }
      setProblem(null);
      void confirm.run(
        (ack) => api("POST", "/cover/assign", { assignments: chosen.map((c) => ({ sessionId: c.id, instructorId: coverFor(c) })), acknowledge: ack }),
        () => onDone(`Cover assigned for ${plural(chosen.length, "class", "classes")}. The instructors and booked clients have been told.`),
      );
      return;
    }
    const ids = self ? undefined : [...(asked ?? [])];
    if (ids && !ids.length) { setProblem("Choose at least one instructor to ask."); return; }
    setProblem(null);
    void confirm.run(
      () => api("POST", "/substitute-requests/bulk", { sessionIds: chosen.map((c) => c.id), reason: note.trim() || undefined, invitedInstructorIds: ids }),
      () => onDone(self
        ? `Cover requested for ${plural(chosen.length, "class", "classes")}. Your admin will arrange who covers, and you'll be told by email and push.`
        : `Cover requested for ${plural(chosen.length, "class", "classes")}. Approve whoever offers on Cover requests.`),
    );
  };

  return (
    <Modal title={self ? "Ask for cover on several classes" : "Cover several classes"} wide onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !plan}>
        {mode === "assign" ? `Assign cover${chosen.length ? ` (${plural(chosen.length, "class", "classes")})` : ""}` : `Send ${chosen.length === 1 ? "request" : "requests"}${chosen.length ? ` (${plural(chosen.length, "class", "classes")})` : ""}`}
      </button>
    </>}>
      <div className="covermany-when">
        {!self && (
          <label className="fld">Who's away
            <select aria-label="Who's away" value={who} onChange={(e) => setWho(e.target.value)}>
              <option value="">Choose…</option>
              {people.map((p) => <option key={p.id} value={p.id}>{`${p.firstName} ${p.lastName}`.trim()}</option>)}
            </select>
          </label>
        )}
        <label className="fld">From<input aria-label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="fld">To<input aria-label="To" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {!self && (
        <div className="seg" role="group" aria-label="How to arrange cover">
          <button type="button" aria-pressed={mode === "assign"} onClick={() => { setMode("assign"); setProblem(null); }}>Assign someone now</button>
          <button type="button" aria-pressed={mode === "ask"} onClick={() => { setMode("ask"); setProblem(null); }}>Ask instructors first</button>
        </div>
      )}
      {err && <Notice kind="error">{err}</Notice>}
      {!who && !self && <span className="muted">Choose who's away to see their classes.</span>}
      {who && !plan && !err && <span className="muted">Loading…</span>}
      {plan && !plan.classes.length && <Notice kind="info">{self ? "You have no classes" : `${plan.instructorName} has no classes`} between those dates.</Notice>}
      {plan && plan.classes.length > 0 && <>
        {mode === "assign" && (
          <label className="fld">Who covers
            <select aria-label="Who covers" value={forAll} onChange={(e) => { setForAll(e.target.value); setPer({}); }}>
              <option value="">Choose…</option>
              {candidates.map((x) => <option key={x.id} value={x.id}>{x.name}{x.busy ? ` · busy for ${plural(x.busy, "class", "classes")}` : ""}</option>)}
            </select>
            <span className="hint">For all the ticked classes. You can change it for any one below.</span>
          </label>
        )}
        <fieldset className="plainset covermany" aria-label="Classes">
          <legend className="sr">Classes</legend>
          {plan.classes.map((c) => {
            const on = ticked.has(c.id) && selectable(c);
            const pick = coverFor(c);
            const busy = c.options?.find((o) => o.id === pick)?.busy;
            const [tone, text] = STATE[c.state];
            return (
              <div key={c.id} className={`cmrow${on ? "" : " off"}`} style={{ ["--t" as string]: c.color ?? "var(--accent)" }}>
                <label className="check">
                  <input type="checkbox" checked={on} disabled={!selectable(c)} onChange={() => toggle(c.id)} aria-label={label(c)} />
                  <span className="txt"><b>{c.className}</b> <span className="muted">{c.displayDate}, {clock(c.localTime)} · {c.locationName}</span></span>
                </label>
                <span className={`tag ${tone}`}>{c.state === "covered" && c.coveredByName ? `${c.coveredByName} covering` : text}</span>
                {mode === "assign" && on && (
                  <span className="cmwho">
                    <select aria-label={`Who covers ${label(c)}`} value={pick} onChange={(e) => setPer((m) => ({ ...m, [c.id]: e.target.value }))}>
                      <option value="">Choose…</option>
                      {(c.options ?? []).map((o) => <option key={o.id} value={o.id}>{o.name}{o.busy ? " · busy then" : ""}</option>)}
                    </select>
                    {busy && <span className="tag warn">Busy then</span>}
                  </span>
                )}
              </div>
            );
          })}
        </fieldset>
        {mode === "ask" && !self && asked && (
          <fieldset className="plainset picklist">
            <legend>Who to ask</legend>
            {candidates.map((x) => (
              <label key={x.id} className="pickrow who">
                <input type="checkbox" checked={asked.has(x.id)} onChange={() => toggleAsk(x.id)} />
                <Avatar name={x.name} size="xs" />
                <span className="txt"><b>{x.name}</b></span>
                {x.busy > 0 && <span className="tag">Busy for {plural(x.busy, "class", "classes")}</span>}
              </label>
            ))}
            <span className="hint">Each class is sent to those ticked, minus anyone busy then.</span>
          </fieldset>
        )}
        {mode === "ask" && (
          <label className="fld"><span>{self ? "Reason or note" : "Note for instructors"} <span className="hint">(optional)</span></span>
            <textarea maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={self ? "e.g. Away for a few days" : "e.g. Ana is on leave"} />
          </label>
        )}
      </>}
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}
