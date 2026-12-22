import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Notice, useToast } from "../components/ui";

/**
 * Studio rules (owners and admins), as in the preview: booking, cancellations and fees, waivers
 * and spots, reviews and celebrations, the waitlist, package extensions and rollovers, payroll, and
 * cover. They apply to every location; clients see them when they book and cancel. Search narrows
 * the list; Save sends only what changed, and the API's field messages show by the setting.
 */
interface Rules {
  bookingOpensDaysBefore: number; bookingClosesMinutesBefore: number; clientsNeedPackage: boolean; allowBookingWithoutPackage: boolean; membersBookAhead: boolean; weeklyBookingLimit: number | null;
  lateCancelWindowHours: number; lateCancelFeeEnabled: boolean; lateCancelFeeCents: number; noShowFeeEnabled: boolean; noShowFeeCents: number; currency: string;
  waiverRequired: boolean; waiverText: string | null; spotBookingEnabled: boolean;
  reviewsEnabled: boolean; googleReviewUrl: string | null; celebrationsEnabled: boolean; aiRecaps: boolean;
  waitlistModes: "both" | "automatic" | "manual"; waitlistHoldMinutes: number; waitlistExpiryOptionsHours: number[];
  extensionMode: "off" | "review" | "auto"; extensionAutoDays: number; extensionMaxDays: number; extensionAttachment: "off" | "optional" | "required"; extensionFeeMode: "free" | "flat" | "per_week"; extensionFeeCents: number;
  rolloverMode: "off" | "staff" | "clients"; rolloverMaxCredits: number | null; rolloverWithinDays: number;
  payPeriod: "weekly" | "fortnightly" | "twice_monthly" | "monthly"; payPeriodAnchor: string | null; payHeadcount: "attended" | "booked"; instructorsSeeOwnPay: boolean;
  substituteApproval: "automatic" | "manual"; notifyClientsOnInstructorChange: boolean; observesDaylightSaving: boolean;
}
const KEYS: (keyof Rules)[] = [
  "bookingOpensDaysBefore", "bookingClosesMinutesBefore", "clientsNeedPackage", "allowBookingWithoutPackage", "membersBookAhead", "weeklyBookingLimit",
  "lateCancelWindowHours", "lateCancelFeeEnabled", "lateCancelFeeCents", "noShowFeeEnabled", "noShowFeeCents", "currency",
  "waiverRequired", "waiverText", "spotBookingEnabled", "reviewsEnabled", "googleReviewUrl", "celebrationsEnabled", "aiRecaps",
  "waitlistModes", "waitlistHoldMinutes", "waitlistExpiryOptionsHours",
  "extensionMode", "extensionAutoDays", "extensionMaxDays", "extensionAttachment", "extensionFeeMode", "extensionFeeCents", "rolloverMode", "rolloverMaxCredits", "rolloverWithinDays",
  "payPeriod", "payPeriodAnchor", "payHeadcount", "instructorsSeeOwnPay", "substituteApproval", "notifyClientsOnInstructorChange", "observesDaylightSaving",
];
const CURRENCIES = ["SGD", "MYR", "THB", "IDR", "PHP", "VND", "USD", "AUD"];
const opts = <T extends string | number>(list: [T, string][], cur: T) => (list.some(([v]) => v === cur) ? list : [...list, [cur, String(cur)] as [T, string]]);

export function StudioRules() {
  const [saved, setSaved] = useState<Rules | null>(null);
  const [d, setD] = useState<Rules | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  useEffect(() => {
    api<Rules>("GET", "/settings").then((s) => { const r = Object.fromEntries(KEYS.map((k) => [k, s[k]])) as unknown as Rules; setSaved(r); setD(r); }, (e: ApiError) => setErr(e.message));
  }, []);
  const changed = useMemo(() => (d && saved ? KEYS.filter((k) => JSON.stringify(d[k]) !== JSON.stringify(saved[k])) : []), [d, saved]);
  if (err) return <Notice kind="error" title="Studio rules didn't load">{err}</Notice>;
  if (!d || !saved) return <p className="loading">Loading…</p>;
  const set = (p: Partial<Rules>) => setD({ ...d, ...p });
  const money = (c: number) => (c / 100).toFixed(2);
  const cents = (v: string) => Math.round(Number(v || 0) * 100);
  const save = async () => {
    setBusy(true); setFields({});
    try {
      const body = Object.fromEntries(changed.map((k) => [k, d[k]]));
      const r = await api<Rules>("PATCH", "/settings", body);
      const next = Object.fromEntries(KEYS.map((k) => [k, r[k]])) as unknown as Rules;
      setSaved(next); setD(next);
      say("Studio rules saved.");
    } catch (e) {
      const a = e as ApiError;
      setFields((a.details.fields as Record<string, string>) ?? {});
      say(a.message);
    } finally { setBusy(false); }
  };

  const term = q.trim().toLowerCase();
  /** One rule: what it is, a line on what it does, and its control. Hidden when the search doesn't match. */
  const rule = (key: keyof Rules | string, title: string, hint: string, control: ReactNode, words = "") => {
    if (term && !`${title} ${hint} ${words}`.toLowerCase().includes(term)) return null;
    return (
      <div key={String(key)} className={`rule${changed.includes(key as keyof Rules) ? " changed" : ""}`}>
        <div className="rl"><b>{title}</b><span>{hint}</span></div>
        <div className="rc">{control}</div>
        {fields[String(key)] && <span className="hint warntext" role="alert">{fields[String(key)]}</span>}
      </div>
    );
  };
  const toggle = (k: keyof Rules, label: string) => <label className="switch"><input type="checkbox" aria-label={label} checked={!!d[k]} onChange={(e) => set({ [k]: e.target.checked } as Partial<Rules>)} /><span>{d[k] ? "On" : "Off"}</span></label>;
  const pick = <T extends string | number>(k: keyof Rules, label: string, list: [T, string][]) => (
    <select aria-label={label} value={String(d[k])} onChange={(e) => set({ [k]: typeof list[0]![0] === "number" ? Number(e.target.value) : e.target.value } as Partial<Rules>)}>
      {opts(list, d[k] as T).map(([v, l]) => <option key={String(v)} value={String(v)}>{l}</option>)}
    </select>
  );
  const section = (title: string, rows: (ReactNode | null)[]) => {
    const shown = rows.filter(Boolean);
    return shown.length ? <section key={title} className="card rules" aria-label={title}><h2>{title}</h2>{shown}</section> : null;
  };
  const sections = [
    section("Booking", [
      rule("bookingOpensDaysBefore", "Booking opens", "How far ahead clients can book.", pick("bookingOpensDaysBefore", "Booking opens", [1, 2, 3, 5, 7, 10, 14, 21, 28, 30].map((n) => [n, `${plural(n, "day")} before`]))),
      rule("bookingClosesMinutesBefore", "Booking closes", "When online booking stops. Owners and admins can still add people.", pick("bookingClosesMinutesBefore", "Booking closes", [[0, "When class starts"], [15, "15 min before"], [30, "30 min before"], [60, "1 hour before"], [120, "2 hours before"], [180, "3 hours before"], [360, "6 hours before"], [720, "12 hours before"], [1440, "1 day before"]])),
      rule("clientsNeedPackage", "Clients need a package to book", "Off: clients can book and pay at the studio.", toggle("clientsNeedPackage", "Clients need a package to book")),
      rule("allowBookingWithoutPackage", "Allow bookings without a package", "Lets staff book someone in anyway, as “Pay at studio”, after a check. Off: a package (or a free class) is always needed.", toggle("allowBookingWithoutPackage", "Allow bookings without a package")),
      rule("membersBookAhead", "Members can book into their next period", "Members can book classes after their membership renews; the class is taken from the next period's classes.", toggle("membersBookAhead", "Members can book into their next period")),
      rule("weeklyBookingLimit", "Weekly class limit", "Off means unlimited, which suits most studios. Packages can also have their own weekly limit.", <span className="row">
        <label className="switch"><input type="checkbox" aria-label="Weekly class limit" checked={d.weeklyBookingLimit != null} onChange={(e) => set({ weeklyBookingLimit: e.target.checked ? 3 : null })} /><span>{d.weeklyBookingLimit != null ? "On" : "Off"}</span></label>
        {d.weeklyBookingLimit != null && <><input aria-label="Classes a week" type="number" min={1} max={100} style={{ width: 72 }} value={d.weeklyBookingLimit} onChange={(e) => set({ weeklyBookingLimit: Math.max(1, Number(e.target.value) || 1) })} /><span className="muted">a week</span></>}
      </span>),
    ]),
    section("Cancellations and fees", [
      rule("lateCancelWindowHours", "Late-cancellation window", "Cancelling inside this loses the class, and clients can't move their booking.", pick("lateCancelWindowHours", "Late-cancellation window", [1, 2, 3, 4, 6, 8, 12, 24, 48].map((n) => [n, `${plural(n, "hour")} before`]))),
      rule("lateCancelFeeCents", "Late-cancellation fee", "Charged on top of losing the class.", <span className="row">
        {toggle("lateCancelFeeEnabled", "Late-cancellation fee")}
        {d.lateCancelFeeEnabled && <><span className="muted">{d.currency}</span><input aria-label="Late-cancellation fee amount" type="number" min={0} step="0.5" style={{ width: 96 }} value={money(d.lateCancelFeeCents)} onChange={(e) => set({ lateCancelFeeCents: cents(e.target.value) })} /></>}
      </span>, "fee"),
      rule("noShowFeeCents", "No-show fee", "Added when a client is marked as a no-show; removed if that's corrected before attendance locks at midnight after the class.", <span className="row">
        {toggle("noShowFeeEnabled", "No-show fee")}
        {d.noShowFeeEnabled && <><span className="muted">{d.currency}</span><input aria-label="No-show fee amount" type="number" min={0} step="0.5" style={{ width: 96 }} value={money(d.noShowFeeCents)} onChange={(e) => set({ noShowFeeCents: cents(e.target.value) })} /></>}
      </span>, "fee"),
      rule("currency", "Currency", "Used for prices and fees.", pick("currency", "Currency", CURRENCIES.map((c) => [c, c]))),
    ]),
    section("Waivers and spots", [
      rule("waiverRequired", "Clients must sign a waiver", "Studio members sign in the app at their first booking. Staff mark ClassPass clients' waivers done.", toggle("waiverRequired", "Clients must sign a waiver")),
      d.waiverRequired ? rule("waiverText", "Your waiver", "Paste in your own wording. Changing it keeps existing signatures; new clients sign the new version.", <textarea aria-label="Your waiver" rows={5} maxLength={20000} value={d.waiverText ?? ""} onChange={(e) => set({ waiverText: e.target.value || null })} placeholder="Leave empty to use the standard wording." />, "waiver") : null,
      rule("spotBookingEnabled", "Clients choose a spot", "In rooms with named spots. Off: clients just book.", toggle("spotBookingEnabled", "Clients choose a spot")),
    ]),
    section("Reviews and celebrations", [
      rule("reviewsEnabled", "Ask clients for reviews", "After a class they came to, clients are asked for 1 to 5 stars and a comment. They can skip, or pause it for a few weeks.", toggle("reviewsEnabled", "Ask clients for reviews")),
      rule("googleReviewUrl", "Google review link", "After any review, clients are offered this link to share it on Google too. Everyone is asked, whatever they gave, as Google requires.", <input aria-label="Google review link" type="url" style={{ width: "100%", maxWidth: 340 }} value={d.googleReviewUrl ?? ""} onChange={(e) => set({ googleReviewUrl: e.target.value.trim() || null })} placeholder="https://g.page/r/…/review" />),
      rule("celebrationsEnabled", "Celebration pop-ups for staff", "A fun recap every two weeks, and milestones like 100 classes taught. Each person can turn them off for themselves.", toggle("celebrationsEnabled", "Celebration pop-ups for staff")),
      rule("aiRecaps", "Write recaps with AI", "Claude summarises the fortnight's review comments and adds two self-care tips. It sees numbers and comment text only, never names.", toggle("aiRecaps", "Write recaps with AI")),
    ]),
    section("Waitlist", [
      rule("waitlistModes", "How waitlists work", "Let clients choose, or use one way for everyone. People already waiting keep the choice they made.", pick("waitlistModes", "How waitlists work", [["both", "Clients choose"], ["automatic", "Always book in automatically"], ["manual", "Always ask first"]])),
      rule("waitlistHoldMinutes", "Hold time", "How long a spot is held for someone who chose “Ask me first”.", pick("waitlistHoldMinutes", "Hold time", [5, 10, 15, 20, 30].map((m) => [m, `${m} minutes`]))),
      rule("waitlistExpiryOptionsHours", "Cut-off choices", "The three options clients pick from for when to stop waiting.", <span className="row">
        {d.waitlistExpiryOptionsHours.map((h, i) => <input key={i} aria-label={`Choice ${i + 1}, hours before class`} type="number" min={0} max={168} style={{ width: 70 }} value={h} onChange={(e) => set({ waitlistExpiryOptionsHours: d.waitlistExpiryOptionsHours.map((x, j) => (j === i ? Math.max(0, Math.min(168, Number(e.target.value) || 0)) : x)) })} />)}
        <span className="muted">hours before</span>
      </span>),
    ]),
    section("Package extensions and rollovers", [
      rule("extensionMode", "Extension requests", "How clients asking for more time is handled.", pick("extensionMode", "Extension requests", [["off", "Off: you extend packages yourself"], ["review", "Review each one"], ["auto", "Approve automatically up to a limit"]])),
      d.extensionMode === "auto" ? rule("extensionAutoDays", "Approve automatically up to", "Once per package. Longer requests come to you.", <span className="row"><input aria-label="Days approved automatically" type="number" min={1} max={365} style={{ width: 80 }} value={d.extensionAutoDays} onChange={(e) => set({ extensionAutoDays: Math.max(1, Number(e.target.value) || 1) })} /><span className="muted">days</span></span>, "extension") : null,
      d.extensionMode !== "off" ? rule("extensionMaxDays", "Longest a client can ask for", "You can still extend by longer.", <span className="row"><input aria-label="Longest extension" type="number" min={1} max={365} style={{ width: 80 }} value={d.extensionMaxDays} onChange={(e) => set({ extensionMaxDays: Math.max(1, Number(e.target.value) || 1) })} /><span className="muted">days</span></span>, "extension") : null,
      d.extensionMode !== "off" ? rule("extensionAttachment", "Ask for a document", "e.g. a doctor's note.", pick("extensionAttachment", "Ask for a document", [["off", "No"], ["optional", "Optional"], ["required", "Required"]]), "extension") : null,
      d.extensionMode !== "off" ? rule("extensionFeeCents", "Extension fee", "Charged when an extension is approved. You can waive it each time.", <span className="row">
        {pick("extensionFeeMode", "Extension fee", [["free", "Free"], ["flat", "A set fee"], ["per_week", "Per week added"]])}
        {d.extensionFeeMode !== "free" && <><span className="muted">{d.currency}</span><input aria-label="Extension fee amount" type="number" min={0} step="0.5" style={{ width: 96 }} value={money(d.extensionFeeCents)} onChange={(e) => set({ extensionFeeCents: cents(e.target.value) })} /></>}
      </span>, "extension") : null,
      rule("rolloverMode", "Rolling classes over", "Moving unused classes from one package to a new one.", pick("rolloverMode", "Rolling classes over", [["off", "Off"], ["staff", "Staff only"], ["clients", "Staff, and clients when they buy"]])),
      d.rolloverMode !== "off" ? rule("rolloverMaxCredits", "Most classes rolled over", "Per rollover. Empty for no limit.", <span className="row"><input aria-label="Most classes rolled over" type="number" min={1} max={1000} style={{ width: 80 }} value={d.rolloverMaxCredits ?? ""} onChange={(e) => set({ rolloverMaxCredits: e.target.value ? Math.max(1, Number(e.target.value)) : null })} /><span className="muted">classes</span></span>, "rollover") : null,
      d.rolloverMode !== "off" ? rule("rolloverWithinDays", "From packages that ended up to", "0 = only from packages still running.", <span className="row"><input aria-label="Days since the package ended" type="number" min={0} max={365} style={{ width: 80 }} value={d.rolloverWithinDays} onChange={(e) => set({ rolloverWithinDays: Math.max(0, Number(e.target.value) || 0) })} /><span className="muted">days ago</span></span>, "rollover") : null,
    ]),
    section("Payroll", [
      rule("payPeriod", "Pay period", "How often you pay staff. The payroll report is split into these periods.", pick("payPeriod", "Pay period", [["weekly", "Weekly"], ["fortnightly", "Every two weeks"], ["twice_monthly", "Twice a month (1st and 16th)"], ["monthly", "Monthly"]])),
      d.payPeriod === "fortnightly" ? rule("payPeriodAnchor", "Fortnights start on", "The first day of any one pay fortnight.", <input aria-label="Fortnights start on" type="date" value={d.payPeriodAnchor ?? ""} onChange={(e) => set({ payPeriodAnchor: e.target.value || null })} />, "pay") : null,
      rule("payHeadcount", "Who counts towards pay", "For per-client and tiered pay. Late cancellations never count.", pick("payHeadcount", "Who counts towards pay", [["attended", "Clients who attended"], ["booked", "Everyone booked (including no-shows)"]])),
      rule("instructorsSeeOwnPay", "Instructors can see their own pay", "They see their classes and earnings, never anyone else's.", toggle("instructorsSeeOwnPay", "Instructors can see their own pay")),
    ]),
    section("Instructors and cover", [
      rule("substituteApproval", "Approving cover", "What happens when an instructor offers to cover a class.", pick("substituteApproval", "Approving cover", [["automatic", "First to accept gets it"], ["manual", "An owner or admin chooses"]])),
      rule("notifyClientsOnInstructorChange", "Tell clients about instructor changes", "Booked clients get an email and push when someone else will teach.", toggle("notifyClientsOnInstructorChange", "Tell clients about instructor changes")),
      rule("observesDaylightSaving", "Adjust for daylight saving", "Only needed where clocks change, e.g. the UK or Australia.", toggle("observesDaylightSaving", "Adjust for daylight saving")),
    ]),
  ].filter(Boolean);

  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Studio rules</h1>
          <p className="muted">These apply to every location. Clients see them when they book and cancel.</p>
        </div>
      </div>
      <input type="search" className="rulesearch" aria-label="Search studio rules" placeholder="Search studio rules, e.g. waitlist or fee" value={q} onChange={(e) => setQ(e.target.value)} />
      <form className="rulesform" aria-label="Studio rules" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {sections.length ? sections : <p className="muted">No settings match. Try another word, like “cancel”, “spot” or “pay”.</p>}
        <div className="savebar">
          {changed.length > 0 && <span className="muted">{plural(changed.length, "change")} not saved yet</span>}
          <button type="button" className="btn ghost" disabled={!changed.length || busy} onClick={() => { setD(saved); setFields({}); }}>Undo changes</button>
          <button type="submit" className="btn primary" disabled={!changed.length || busy}>Save studio rules</button>
        </div>
      </form>
      {toast}
    </>
  );
}
