import { useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { addDays, clock, plural, shortDay } from "../lib/format";
import { Avatar, Notice } from "./ui";
import { useConfirm } from "./Confirm";
import { Modal } from "./Modal";
import type { CalSession } from "../pages/Schedule";

/**
 * Owners and admins acting for a client from the class page: book them in (or onto the
 * waitlist when it's full), move them to another class, cancel for them, or refund afterwards.
 * The API decides what's allowed and asks before anything unusual; these screens explain it.
 */

/** The studio rules the booking screens need (GET /settings: full settings for owners, plain terms for others). */
export interface Rules {
  lateCancelWindowHours: number;
  lateCancelFee: string | null;
  waitlistModes: "automatic" | "ask_first" | "both";
  clientsNeedPackage: boolean;
  allowBookingWithoutPackage: boolean;
}
export async function loadRules(): Promise<Rules> {
  const s = await api<Record<string, unknown>>("GET", "/settings");
  const money = (cents: number, currency: string) => {
    try { return new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "code" }).format(cents / 100).replace(/\u00a0/g, " "); } catch { return `${currency} ${(cents / 100).toFixed(2)}`; }
  };
  const fee = typeof s.lateCancelFee === "string" ? s.lateCancelFee : s.lateCancelFeeEnabled ? money(Number(s.lateCancelFeeCents), String(s.currency)) : null;
  return {
    lateCancelWindowHours: Number(s.lateCancelWindowHours ?? 12),
    lateCancelFee: fee,
    waitlistModes: (s.waitlistModes as Rules["waitlistModes"]) ?? "automatic",
    clientsNeedPackage: s.clientsNeedPackage !== false,
    allowBookingWithoutPackage: s.allowBookingWithoutPackage !== false,
  };
}

/** The class, as the booking screens need it. */
export interface BookClass {
  id: string; className: string; displayDate: string; localDate: string; localTime: string; startsAt: string; endsAt: string;
  capacity: number; booked: number; waitlistEnabled: boolean; isAppointment?: boolean; spotSelection?: boolean; roomId?: string | null;
  roster?: { clientId: string; status: string }[]; waitlist?: { clientId: string }[];
}
/** One person on the class list. */
export interface Booked {
  id: string; clientId: string; firstName: string; lastName: string; source: string; bookedVia?: string; attendance: string;
  payment?: "package" | "complimentary" | "classpass" | "pay_later"; packageName?: string | null; packageKind?: "credits" | "unlimited" | null;
}
const fullName = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`.trim();
const paidWith = (r: Booked) =>
  r.payment === "package" ? (r.packageName ?? "A package") : r.payment === "complimentary" ? "Complimentary" : r.payment === "classpass" || r.bookedVia === "classpass" ? "ClassPass" : r.payment === "pay_later" ? "Pay at studio" : "Not recorded";

interface Client { id: string; firstName: string; lastName: string; email: string | null; phone: string | null }
interface PkgOption { id: string; name: string; kind: string; creditsLeft: number | null; usable: boolean; reason: string | null; stateLabel?: string }
interface PkgOptions { packageNeeded: boolean; suggested: string | null; options: PkgOption[]; message?: string }

export interface Spot { spot: number; label: string; status: "free" | "taken" | "yours"; attendee: { name: string } | null }
/** The room's spots for a class (rooms with named spots), and how many sit side by side. */
export function useSpots(c: { id: string; spotSelection?: boolean; roomId?: string | null }, reload = 0) {
  const [spots, setSpots] = useState<Spot[] | null>(null);
  const [cols, setCols] = useState(4);
  useEffect(() => {
    if (!c.spotSelection) { setSpots(null); return; }
    api<{ spots: Spot[] | null }>("GET", `/sessions/${c.id}/attendees`).then((r) => setSpots(r.spots), () => setSpots(null));
    if (c.roomId) api<{ id: string; spotColumns?: number | null }[]>("GET", "/rooms").then((rs) => setCols(rs.find((r) => r.id === c.roomId)?.spotColumns ?? 4), () => {});
  }, [c.id, c.spotSelection, c.roomId, reload]);
  return { spots, cols };
}

/** The room as a grid of spots (as in the preview's "Choose a spot"): free ones can be picked. */
export function SpotGrid({ spots, cols, selected, onSelect, label }: { spots: Spot[]; cols: number; selected?: number | null; onSelect?(spot: number): void; label: string }) {
  return (
    <div className="spotgrid" role="group" aria-label={label} style={{ ["--cols" as string]: Math.min(cols, spots.length) }}>
      {spots.map((x) => {
        const free = x.status === "free";
        const on = selected === x.spot;
        return onSelect ? (
          <button key={x.spot} type="button" className={`spot ${free ? "free" : "taken"} ${on ? "on" : ""}`} disabled={!free} aria-pressed={on} onClick={() => onSelect(x.spot)}
            aria-label={free ? x.label : `${x.label}, taken${x.attendee ? ` by ${x.attendee.name}` : ""}`}>
            <b>{x.label}</b><span>{free ? (on ? "Chosen" : "Free") : x.attendee?.name ?? "Taken"}</span>
          </button>
        ) : (
          <div key={x.spot} className={`spot ${free ? "free" : "taken"}`} aria-label={`${x.label}: ${free ? "free" : x.attendee?.name ?? "taken"}`}>
            <b>{x.label}</b><span>{free ? "Free" : x.attendee?.name ?? "Taken"}</span>
          </div>
        );
      })}
    </div>
  );
}

/** "Add a client to Reformer Flow": find them, see how it'll be paid for, book them in. */
export function AddClient({ c, rules, onClose, onDone }: { c: BookClass; rules: Rules | null; onClose(): void; onDone(msg: string): void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Client[] | null>(null);
  const [who, setWho] = useState<Client | null>(null);
  const [opts, setOpts] = useState<PkgOptions | null>(null);
  const [pkg, setPkg] = useState("");
  const [comp, setComp] = useState(false);
  const [notify, setNotify] = useState(true);
  const [mode, setMode] = useState<"automatic" | "ask_first">("automatic");
  /** Rooms with named spots: the spot to give them (null = the next free one). */
  const [spot, setSpot] = useState<number | null>(null);
  const { spots, cols } = useSpots(c);
  const confirm = useConfirm();
  const full = c.booked >= c.capacity;
  const toWaitlist = full && c.waitlistEnabled;
  const taken = new Set([...(c.roster ?? []).filter((r) => r.status === "confirmed").map((r) => r.clientId), ...(c.waitlist ?? []).map((w) => w.clientId)]);

  // Search as they type (a short pause first, so it isn't a request per key).
  useEffect(() => {
    if (who) return;
    let live = true;
    const t = setTimeout(() => {
      api<Client[]>("GET", `/clients?${new URLSearchParams(q.trim() ? { q: q.trim() } : {})}`).then((r) => live && setFound(r), () => live && setFound([]));
    }, q ? 200 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, who]);
  // Picked someone: which of their packages can pay for this class, and which we'd use.
  useEffect(() => {
    if (!who) return;
    let live = true;
    setOpts(null);
    api<PkgOptions>("GET", `/sessions/${c.id}/package-options?clientId=${who.id}`).then((o) => { if (!live) return; setOpts(o); setPkg(o.suggested ?? ""); }, () => live && setOpts({ packageNeeded: false, suggested: null, options: [] }));
    return () => { live = false; };
  }, [who, c.id]);

  const usable = opts?.options.filter((o) => o.usable) ?? [];
  const blocked = !comp && !!opts && !usable.length && (rules?.clientsNeedPackage || c.isAppointment) && rules?.allowBookingWithoutPackage === false;
  const first = who?.firstName || "them";
  const chosen = usable.find((o) => o.id === pkg);
  const save = () => {
    if (!who || blocked) return;
    const name = fullName(who);
    if (toWaitlist) {
      void confirm.run((ack) => api("POST", "/waitlist", { sessionId: c.id, clientId: who.id, ...(rules?.waitlistModes === "both" ? { mode } : {}), acknowledge: ack }), () => onDone(`${name} is on the waitlist.`));
      return;
    }
    void confirm.run(
      (ack) => api("POST", "/bookings", { sessionId: c.id, clientId: who.id, ...(comp ? { complimentary: true } : chosen ? { clientPackageId: chosen.id } : {}), ...(spot ? { spot } : {}), notifyClient: notify, acknowledge: ack }),
      () => onDone(`${name} is booked in${comp ? " (complimentary)" : chosen ? ` with their ${chosen.name}` : " (pay at studio)"}${spot && spots ? `, on ${spots.find((x) => x.spot === spot)?.label}` : ""}.${notify ? " They've been sent a confirmation." : ""}`),
    );
  };
  const shown = (found ?? []).filter((x) => !taken.has(x.id)).slice(0, 8);

  return (
    <Modal title={`${toWaitlist ? "Add a client to the waitlist for" : "Add a client to"} ${c.className}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={!who || blocked || confirm.busy || (!!who && !opts)}>{toWaitlist ? "Add to waitlist" : "Book in"}</button>
    </>}>
      <span className="hint">{c.displayDate} · {clock(c.localTime)} · {c.booked}/{c.capacity} booked{full ? " · full" : ""}</span>
      {full && !c.waitlistEnabled && <Notice kind="warn" title="This class is full">Edit the class to add more spots, or turn on its waitlist.</Notice>}
      {toWaitlist && <Notice kind="info" title="This class is full">They'll go on the waitlist and get a spot if one opens. To book them in now, edit the class to add a spot.</Notice>}
      {who ? (
        <div className="picked">
          <Avatar name={fullName(who)} />
          <span className="txt"><b>{fullName(who)}</b><span className="hint">{who.email ?? who.phone ?? ""}</span></span>
          <button type="button" className="btn ghost sm" onClick={() => { setWho(null); setOpts(null); setComp(false); }}>Change</button>
        </div>
      ) : (
        <>
          <label className="fld">Client
            <input type="search" aria-label="Find a client" placeholder="Search by name, email or phone" value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
          </label>
          <div className="picklist" role="list" aria-label="Clients">
            {found === null ? <span className="hint">Loading…</span> : shown.length ? shown.map((x) => (
              <button key={x.id} type="button" role="listitem" className="pickrow" onClick={() => setWho(x)}>
                <Avatar name={fullName(x)} size="xs" />
                <span className="txt"><b>{fullName(x)}</b><span className="hint">{x.email ?? x.phone ?? ""}</span></span>
              </button>
            )) : <span className="hint">{q ? "No one matches. Check the spelling, or search by email or phone." : "No clients to add yet."}</span>}
          </div>
        </>
      )}
      {who && !opts && <span className="hint">Checking {first}'s packages…</span>}
      {who && opts && !toWaitlist && (
        <>
          <label className="check"><input type="checkbox" checked={comp} onChange={(e) => setComp(e.target.checked)} /> Complimentary (free, no package used)</label>
          {!comp && (usable.length ? (
            <label className="fld">Pay with
              <select aria-label="Pay with" value={pkg} onChange={(e) => setPkg(e.target.value)}>
                {usable.map((o) => <option key={o.id} value={o.id}>{o.name}{o.kind === "credits" && o.creditsLeft != null ? ` · ${plural(o.creditsLeft, "class", "classes")} left` : ""}</option>)}
              </select>
              <span className="hint">We've picked the one that runs out soonest.</span>
            </label>
          ) : blocked ? (
            <Notice kind="error" title="A package is needed">{opts.message ?? `${first} doesn't have a package that covers this class.`} Your studio only allows bookings with a package, so sell them one first, or tick Complimentary.</Notice>
          ) : (
            <Notice kind="warn" title="No package for this class">{opts.message ?? `${first} doesn't have a package that covers this class.`} You can still book them in as “Pay at studio”, tick Complimentary, or sell them a package first.</Notice>
          ))}
          {spots && spots.some((x) => x.status === "free") && (
            <div className="fld"><span>Spot <span className="hint" style={{ fontWeight: 400 }}>{spot ? "" : "Left as is, they get the next free spot."}</span></span>
              <SpotGrid spots={spots} cols={cols} selected={spot} onSelect={(n) => setSpot(spot === n ? null : n)} label="Choose a spot" />
            </div>
          )}
          <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Send {first} a confirmation by email and push</label>
        </>
      )}
      {who && toWaitlist && rules?.waitlistModes === "both" && (
        <fieldset className="fld plainset">
          <legend>When a spot opens</legend>
          <label className="check"><input type="radio" name="wlmode" checked={mode === "automatic"} onChange={() => setMode("automatic")} /> Book {first} in automatically</label>
          <label className="check"><input type="radio" name="wlmode" checked={mode === "ask_first"} onChange={() => setMode("ask_first")} /> Hold the spot and ask {first} first</label>
        </fieldset>
      )}
      {confirm.node}
    </Modal>
  );
}

/** Cancel for a client. It starts from the studio's policy; each part can be changed, and the summary says what will happen. */
export function CancelBooking({ c, r, rules, onClose, onDone }: { c: BookClass; r: Booked; rules: Rules | null; onClose(): void; onDone(msg: string): void }) {
  const hours = rules?.lateCancelWindowHours ?? 12;
  const now = Date.now();
  const inside = now < Date.parse(c.startsAt) && (Date.parse(c.startsAt) - now) / 3_600_000 < hours;
  const credits = r.payment === "package" && r.packageKind === "credits";
  const classpass = r.payment === "classpass" || r.bookedVia === "classpass";
  const [late, setLate] = useState(inside);
  const [back, setBack] = useState(!inside);
  const [fee, setFee] = useState(inside && !!rules?.lateCancelFee);
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  const confirm = useConfirm();
  const feeOn = late && !!rules?.lateCancelFee && !classpass;
  const what = [
    late ? "Counts as a late cancellation" : "Counts as a normal cancellation",
    credits ? (back ? `the class goes back to their ${r.packageName}` : "the class isn't given back") : null,
    feeOn ? (fee ? `a ${rules!.lateCancelFee} late-cancellation fee is added` : "no late fee") : null,
  ].filter(Boolean).join(", ") + ".";
  const save = () => void confirm.run(
    (ack) => api<{ classReturnedToPackage: boolean; fee: unknown }>("POST", `/bookings/${r.id}/cancel`, {
      lateCancel: late, refund: credits ? (back ? "credit" : "none") : late ? "none" : "credit", chargeLateFee: feeOn ? fee : false,
      reason: reason.trim() || undefined, notifyClient: notify, acknowledge: ack,
    }),
    () => onDone(`${fullName(r)}'s booking is cancelled${credits && back ? `; the class is back on their ${r.packageName}` : ""}${feeOn && fee ? `; ${rules!.lateCancelFee} fee added` : ""}.`),
  );
  return (
    <Modal title={`Cancel ${fullName(r)}'s booking`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Keep booking</button>
      <button type="submit" className="btn danger" disabled={confirm.busy}>Cancel booking</button>
    </>}>
      <span className="hint">{c.className}, {c.displayDate} at {clock(c.localTime)} · paid with: {paidWith(r)}</span>
      {inside && <Notice kind="warn" title={`Inside the ${hours}-hour late-cancellation window`}>We've set it up as your policy says. Change anything below if you're making an exception.</Notice>}
      {classpass && <Notice kind="info" title="ClassPass booking">ClassPass handles its own fees and refunds, so there's nothing to give back here.</Notice>}
      <label className="check"><input type="checkbox" checked={late} onChange={(e) => { setLate(e.target.checked); setBack(!e.target.checked); setFee(e.target.checked && !!rules?.lateCancelFee); }} /> Count as a late cancellation</label>
      {credits ? (
        <label className="check"><input type="checkbox" checked={back} onChange={(e) => setBack(e.target.checked)} /> Give the class back to their {r.packageName}</label>
      ) : !classpass && r.payment === "package" ? <span className="hint">Paid with {r.packageName}, which is unlimited, so there's no class to give back.</span> : null}
      {feeOn && <label className="check"><input type="checkbox" checked={fee} onChange={(e) => setFee(e.target.checked)} /> Charge the {rules!.lateCancelFee} late-cancellation fee</label>}
      <label className="fld">Reason (optional)
        <input type="text" aria-label="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Called in sick" />
      </label>
      <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell {r.firstName || "them"} by email and push</label>
      <div className="box"><span><b>What happens:</b> {what}</span></div>
      {confirm.node}
    </Modal>
  );
}

/** Move a client to another class in the next week. Their package is used for the new class. */
export function MoveBooking({ c, r, onClose, onDone }: { c: BookClass; r: Booked; onClose(): void; onDone(msg: string): void }) {
  const [options, setOptions] = useState<CalSession[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [to, setTo] = useState("");
  const [notify, setNotify] = useState(true);
  const confirm = useConfirm();
  useEffect(() => {
    let live = true;
    const until = Date.parse(c.startsAt) + 8 * 86_400_000;
    Promise.all([c.localDate, addDays(c.localDate, 7)].map((d) => api<{ sessions: CalSession[] }>("GET", `/calendar?${new URLSearchParams({ view: "week", date: d })}`)))
      .then((weeks) => {
        if (!live) return;
        const seen = new Set<string>();
        const list = weeks.flatMap((w) => w.sessions)
          .filter((s) => !seen.has(s.id) && seen.add(s.id) && s.id !== c.id && s.status === "scheduled" && !s.isAppointment && Date.parse(s.startsAt) > Date.now() && Date.parse(s.startsAt) < until)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
          .slice(0, 20);
        setOptions(list);
        setTo(list.find((s) => !s.isFull)?.id ?? "");
      }, (e: ApiError) => live && setErr(e.message));
    return () => { live = false; };
  }, [c.id, c.localDate, c.startsAt]);
  const target = options?.find((s) => s.id === to);
  const save = () => {
    if (!target) return;
    void confirm.run(
      (ack) => api<{ packageName?: string | null }>("POST", `/bookings/${r.id}/move`, { targetSessionId: target.id, notifyClient: notify, acknowledge: ack }),
      () => onDone(`${fullName(r)} moved to ${target.classType.name}, ${shortDay(target.localDate)} at ${clock(target.localStartTime)}.${notify ? " They've been told." : ""}`),
    );
  };
  return (
    <Modal title={`Move ${fullName(r)}`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={!target || target.isFull || confirm.busy}>Move booking</button>
    </>}>
      <span className="hint">From {c.className}, {c.displayDate} at {clock(c.localTime)} · paid with: {paidWith(r)}. Their package is used for the new class if it covers it.</span>
      {err && <Notice kind="error">{err}</Notice>}
      {!options && !err && <span className="hint">Finding classes…</span>}
      {options && !options.length && <span className="hint">There are no other classes in the next week to move them to.</span>}
      {!!options?.length && (
        <fieldset className="plainset">
          <legend className="sr">Move to</legend>
          <div className="picklist tall">
            {options.map((s) => (
              <label key={s.id} className={`pickrow opt ${s.isFull ? "off" : ""}`} style={{ ["--t" as string]: s.color }}>
                <input type="radio" name="moveto" value={s.id} checked={to === s.id} disabled={s.isFull} onChange={() => setTo(s.id)} />
                <span className="txt"><b>{s.classType.name} · {shortDay(s.localDate)} {clock(s.localStartTime)}</b>
                  <span className="hint">{s.instructor?.name ?? "Instructor to be confirmed"} · {s.location.name} · {s.isFull ? "Full" : `${plural(s.spotsLeft, "spot")} left`}</span></span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className="check"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Tell {r.firstName || "them"} by email and push</label>
      {confirm.node}
    </Modal>
  );
}

/**
 * After the class: refund with a class, never money (that's refunded from the sale, in Stripe or on
 * the Transactions page). Paid from a class pack: the class goes back on the pack. Otherwise (paid at
 * the studio, an unlimited membership): they get a free class credit for another class.
 */
export const canRefund = (r: Booked) => r.payment !== "complimentary" && r.payment !== "classpass" && r.bookedVia !== "classpass";
export function RefundBooking({ c, r, onClose, onDone }: { c: BookClass; r: Booked; onClose(): void; onDone(msg: string): void }) {
  const pack = r.payment === "package" && r.packageKind === "credits";
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const confirm = useConfirm();
  const save = () => {
    if (!reason.trim()) { setProblem("Add a short reason. It's kept on their history and included in the message to them."); return; }
    setProblem(null);
    void confirm.run(
      (ack) => api<{ classCredit: { validUntil: string } | null }>("POST", `/bookings/${r.id}/refund`, { method: "credit", reason: reason.trim(), acknowledge: ack }),
      () => onDone(pack ? `Refunded: the class is back on ${r.firstName}'s ${r.packageName}.` : `Refunded: ${r.firstName} has a free class credit to use for another class.`),
    );
  };
  return (
    <Modal title={`Refund ${fullName(r)}'s class`} onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy}>{pack ? "Give the class back" : "Give a class credit"}</button>
    </>}>
      <span className="hint">{c.className}, {c.displayDate} · {r.attendance === "present" ? "attended" : r.attendance === "no_show" ? "no-show" : "attendance not taken"} · paid with: {paidWith(r)}</span>
      {pack
        ? <p style={{ margin: 0 }}>The class goes back on their <b>{r.packageName}</b>, and they're told by email and push.</p>
        : <p style={{ margin: 0 }}>{r.firstName || "The client"} gets a <b>free class credit</b> for another class, valid for 3 months, and is told by email and push. It shows on their account like a 1-class pack.</p>}
      <label className="fld">Reason
        <input type="text" aria-label="Reason" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Heating broken, class ran short" />
      </label>
      {problem && <Notice kind="error">{problem}</Notice>}
      <span className="hint">To refund money, use Stripe or the Transactions page.</span>
      {confirm.node}
    </Modal>
  );
}
