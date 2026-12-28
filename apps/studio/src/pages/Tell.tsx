import { useCallback, useEffect, useRef, useState } from "react";
import { api, upload, type ApiError } from "../lib/api";
import { useSession } from "../lib/session";
import { Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Tell clients (owners, admins and Front of House), as in the preview: say it once, then choose
 * who and where. Studio news reaches everyone it's about; an offer only reaches people who agreed
 * to marketing and can't be a notice. A notice shows at the top of Home and Book a class; a banner
 * is a picture on Home, Book a class or Packages; push and email go to people's phones and inboxes.
 * The API asks once with the numbers. The right-hand list shows what clients have been told lately;
 * notices can be fixed or taken down there.
 * Front of House can send studio news (notices and push); offers, banners and emails are for owners
 * and admins, with Marketing on Growth and Signature.
 */
type Kind = "news" | "offer";
type Who = "everyone" | "location" | "booked_at_location" | "segment";
type Placement = "home" | "schedule" | "packages";
interface Place { id: string; name: string }
interface Segment { id: string; name: string; count: number }
interface Told { id: string; place: "notice" | "banner" | "email"; title: string; at: string; detail: string }
interface Announcement { id: string; title: string; message: string; importance: "info" | "important"; startsAt: string; endsAt: string; state: "showing" | "scheduled" | "ended"; audience: "everyone" | "location" | "booked_at_location"; locationId: string | null; bookedWithinDays: number; pushedTo: number; endedEarlyAt: string | null }

const DURATIONS: [string, string][] = [["2h", "2 hours"], ["end_of_day", "Until the end of today"], ["24h", "24 hours"], ["3d", "3 days"], ["1w", "1 week"], ["custom", "Until a date and time I choose"]];
const PLACEMENTS: Record<Placement, string> = { home: "Home", schedule: "Book a class", packages: "Packages" };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

/** A draft is kept in this browser for this long after it was last worked on, so a misclick doesn't lose it (or its credit). */
const KEEP_MINUTES = 10;
interface WriterSnap { brief: string; versions: Version[]; session: DraftSession | null; suggestion: Version | null }
interface Kept { savedAt: number; kind: Kind; title: string; message: string; important: boolean; writer: WriterSnap | null }
const keepKey = (studioId: string, userId: string) => `skedoo.tell-draft.${studioId}.${userId}`;
function readKept(key: string): Kept | null {
  try {
    const k = JSON.parse(localStorage.getItem(key) ?? "null") as Kept | null;
    if (!k || Date.now() - k.savedAt > KEEP_MINUTES * 60_000) { localStorage.removeItem(key); return null; }
    return k;
  } catch { return null; }
}
const agoText = (ms: number) => { const m = Math.round(ms / 60_000); return m < 1 ? "just now" : `${m} ${m === 1 ? "minute" : "minutes"} ago`; };

export function Tell() {
  const { studio, userId } = useSession();
  const key = keepKey(studio?.id ?? "", userId ?? "");
  // A draft from the last few minutes comes back (read once, before the form's first render).
  const [kept] = useState(() => readKept(key));
  const [restored, setRestored] = useState(kept ? Date.now() - kept.savedAt : null);
  const [writerSnap, setWriterSnap] = useState<WriterSnap | null>(kept?.writer ?? null);
  const [writerKey, setWriterKey] = useState(0);
  const manager = studio?.role === "owner" || studio?.role === "admin";
  const [marketing, setMarketing] = useState(false);
  const [locations, setLocations] = useState<Place[]>([]);
  const [segments, setSegments] = useState<Segment[]>([]);
  const [told, setTold] = useState<Told[] | null>(null);
  const [notices, setNotices] = useState<Announcement[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [toast, say] = useToast();

  // The form
  const [kind, setKind] = useState<Kind>(kept?.kind ?? "news");
  const [title, setTitle] = useState(kept?.title ?? "");
  const [message, setMessage] = useState(kept?.message ?? "");
  const [who, setWho] = useState<Who>("everyone");
  const [locationId, setLocationId] = useState("");
  const [within, setWithin] = useState(7);
  const [segmentId, setSegmentId] = useState("");
  const [notice, setNotice] = useState(true);
  const [push, setPush] = useState(false);
  const [email, setEmail] = useState(false);
  const [banner, setBanner] = useState(false);
  const [important, setImportant] = useState(kept?.important ?? false);
  const [duration, setDuration] = useState("24h");
  const [until, setUntil] = useState("");
  const [writerOn, setWriterOn] = useState(false);
  const [image, setImage] = useState<{ id: string; url: string } | null>(null);
  const [placement, setPlacement] = useState<Placement>("home");
  const [later, setLater] = useState(false);
  const [at, setAt] = useState("");
  const [missing, setMissing] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState<Announcement | null>(null);
  const confirm = useConfirm();
  const file = useRef<HTMLInputElement>(null);

  const loadTold = useCallback(() => {
    Promise.all([api<{ items: Told[] }>("GET", "/tell-clients"), api<Announcement[]>("GET", "/announcements")]).then(([t, a]) => { setTold(t.items); setNotices(a); setErr(null); }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => {
    loadTold();
    api<Place[]>("GET", "/locations").then(setLocations, () => {});
    // "Write it for me" is an AI workflow (Signature); front desk sees it too when it's on.
    api<{ features?: Record<string, boolean> }>("GET", "/settings").then((s) => setWriterOn(!!s.features?.agents), () => {});
    if (manager) {
      api<{ plan?: string; features?: Record<string, boolean> }>("GET", "/settings").then((s) => {
        const on = (s.plan === "growth" || s.plan === "signature") && s.features?.marketing !== false;
        setMarketing(on);
        if (on) api<Segment[]>("GET", "/segments").then(setSegments, () => {});
      }, () => {});
    }
  }, [loadTold, manager]);
  useEffect(() => { if (!locationId && locations[0]) setLocationId(locations[0].id); }, [locations, locationId]);
  // Keep the draft while it's being worked on; clear it once there's nothing to keep.
  const firstSave = useRef(true);
  useEffect(() => {
    if (firstSave.current) { firstSave.current = false; return; } // restoring isn't "working on it"
    const something = title.trim() || message.trim() || writerSnap?.brief.trim() || writerSnap?.versions.length;
    try {
      if (something) localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), kind, title, message, important, writer: writerSnap } satisfies Kept));
      else localStorage.removeItem(key);
    } catch { /* storage full or off: nothing to keep */ }
  }, [key, kind, title, message, important, writerSnap]);
  const forget = () => { try { localStorage.removeItem(key); } catch { /* */ } setWriterSnap(null); setWriterKey((k) => k + 1); setRestored(null); };

  const canMarket = manager && marketing;
  const offer = kind === "offer";
  // What each place can't do right now, and why (shown in place of its hint).
  const blocked = {
    notice: offer ? "Offers can't be notices. Use a banner, push or email." : "",
    push: "",
    email: canMarket ? "" : manager ? "Emails come with Marketing on Growth and Signature." : "Emails are for owners and admins.",
    banner: !canMarket ? (manager ? "Banners come with Marketing on Growth and Signature." : "Banners are for owners and admins.") : "",
  };
  const on = { notice: notice && !blocked.notice, push, email: email && !blocked.email, banner: banner && !blocked.banner };
  const anywhere = on.notice || on.push || on.email || on.banner;

  const reset = () => { setTitle(""); setMessage(""); setImportant(false); setImage(null); setLater(false); setAt(""); setUntil(""); setMissing(null); };
  const send = () => {
    const miss = [!title.trim() && "a title", !message.trim() && "the message", !anywhere && "where it goes", (who === "location" || who === "booked_at_location") && !locationId && "a location", who === "segment" && !segmentId && "a segment", on.banner && !image && "the banner picture", later && !at && "when to send it", (on.notice || on.banner) && duration === "custom" && !until && "when it stops showing"].filter(Boolean);
    if (miss.length) { setMissing(`Add ${miss.join(", ")}.`); return; }
    setMissing(null);
    let out: { message?: string } = {};
    void confirm.run(async (ack) => {
      out = await api("POST", "/tell-clients", {
        kind, title: title.trim(), message: message.trim(),
        audience: { type: who, locationId: who === "location" || who === "booked_at_location" ? locationId : null, bookedWithinDays: within, segmentId: who === "segment" ? segmentId : null },
        places: { notice: on.notice, push: on.push, email: on.email, banner: on.banner && image ? { imageFileId: image.id, placement, linkType: "none" } : null },
        importance: on.notice && important ? "important" : "info",
        duration: on.notice || on.banner ? duration : "24h", endsAt: (on.notice || on.banner) && duration === "custom" && until ? new Date(until).toISOString() : null, startsAt: later && at ? new Date(at).toISOString() : null, acknowledge: ack,
      });
    }, () => { say(out.message ?? "Sent."); reset(); forget(); loadTold(); });
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true);
    try { const u = await upload(f, "banner"); setImage({ id: u.id, url: u.publicUrl ?? u.url }); } catch (e) { say((e as ApiError).message); } finally { setUploading(false); if (file.current) file.current.value = ""; }
  };
  const takeDown = async (a: Announcement) => {
    try { await api("POST", `/announcements/${a.id}/end`, {}); say(`“${a.title}” is taken down.`); loadTold(); } catch (e) { say((e as ApiError).message); }
  };

  const placeBox = (key: keyof typeof on, label: string, hint: string, set: (v: boolean) => void) => (
    <label className={`tcplace${on[key] ? " on" : ""}${blocked[key] ? " off" : ""}`}>
      <input type="checkbox" checked={on[key]} disabled={!!blocked[key]} onChange={(e) => set(e.target.checked)} aria-describedby={`tc-${key}`} />
      <span><b>{label}</b><span id={`tc-${key}`}>{blocked[key] || hint}</span></span>
    </label>
  );
  const noticeFor = (t: Told) => (t.place === "notice" ? notices.find((n) => n.id === t.id) : undefined);

  return (
    <>
      <div className="pagehead"><div><h1>Tell clients</h1><p className="muted">Say it once, then choose who and where: a notice in the app, a banner, a push notification or an email.</p></div></div>
      {err && <Notice kind="error" title="This didn't load">{err}</Notice>}
      <div className="tcgrid">
        <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
        {restored !== null && (
          <div className="keptnote" role="status">
            <span>Your draft from {agoText(restored)} is back. Drafts are kept on this device for {KEEP_MINUTES} minutes after you last change them.</span>
            <button type="button" className="linkbtn" onClick={() => { reset(); forget(); }}>Start again</button>
          </div>
        )}
        {writerOn && <Writer key={writerKey} offer={offer} initial={writerSnap} onSnap={setWriterSnap} current={{ title, message, important }} onApply={(d) => { setTitle(d.title); setMessage(d.message); if (d.important !== undefined) setImportant(d.important); }} />}
        <section className="card tccompose" aria-label="Write it">
          <div className="seg" role="group" aria-label="What is it?" style={{ alignSelf: "flex-start" }}>
            <button type="button" aria-pressed={!offer} onClick={() => { setKind("news"); setNotice(true); }}>Studio news</button>
            <button type="button" aria-pressed={offer} disabled={!canMarket} title={canMarket ? undefined : "Offers are for owners and admins, with Marketing on Growth and Signature."} onClick={() => setKind("offer")}>An offer</button>
          </div>
          <span className="hint">{offer ? "Offers only reach people who agreed to marketing, and can't be notices." : "News reaches everyone it's about: a closure, a change, something people need to know."}</span>
          <label className="fld"><span>Title <span className="hint" style={{ fontWeight: 400 }}>{title.length}/80</span></span><input aria-label="Title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={offer ? "e.g. Bring a friend free this weekend" : "e.g. Lift out of order"} /></label>
          <label className="fld"><span>Message <span className="hint" style={{ fontWeight: 400 }}>{message.length}/500</span></span><textarea aria-label="Message" rows={4} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={offer ? "What it is, when, and how to get it." : "What's happening, and what people need to do."} /></label>
          <div className="fld"><b>Who</b>
            <span className="row" style={{ flexWrap: "wrap" }}>
              <select aria-label="Who" value={who} onChange={(e) => setWho(e.target.value as Who)}>
                <option value="everyone">Everyone</option>
                <option value="location">People who come to one location</option>
                <option value="booked_at_location">People booked at a location soon</option>
                {canMarket && <option value="segment">A segment</option>}
              </select>
              {(who === "location" || who === "booked_at_location") && <select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>}
              {who === "booked_at_location" && <select aria-label="Booked within" value={within} onChange={(e) => setWithin(Number(e.target.value))}>{[1, 3, 7, 14].map((d) => <option key={d} value={d}>in the next {d === 1 ? "day" : `${d} days`}</option>)}</select>}
              {who === "segment" && <select aria-label="Segment" value={segmentId} onChange={(e) => setSegmentId(e.target.value)}><option value="">Choose a segment</option>{segments.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.count})</option>)}</select>}
            </span>
          </div>
          <div className="fld"><b>Where</b>
            <div className="tcplaces" role="group" aria-label="Where">
              {placeBox("notice", "Notice in the app", "At the top of Home and Book a class until it ends.", setNotice)}
              {placeBox("push", "Push notification", offer ? "Only people who agreed to marketing pushes." : "To everyone it's about.", setPush)}
              {placeBox("email", "Email", offer ? "Only people who agreed to marketing emails." : "To everyone it's about.", setEmail)}
              {placeBox("banner", "Banner", "A picture in the app, on the page you choose.", setBanner)}
            </div>
          </div>
          {on.notice && <label className="check"><input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} /> Important (in red, for disruptions and safety)</label>}
          {(on.notice || on.banner) && <label className="fld">How long it shows<select aria-label="How long it shows" value={duration} onChange={(e) => setDuration(e.target.value)}>{DURATIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>}
          {(on.notice || on.banner) && duration === "custom" && <label className="fld">Shows until<input type="datetime-local" aria-label="Shows until" value={until} onChange={(e) => setUntil(e.target.value)} /></label>}
          {on.banner && (
            <div className="fld"><b>Banner</b>
              <span className="row" style={{ flexWrap: "wrap" }}>
                {image && <img src={image.url} alt="The banner picture" className="tcbanimg" />}
                <button type="button" className="btn sm" disabled={uploading} onClick={() => file.current?.click()}>{uploading ? "Uploading…" : image ? "Change picture" : "Upload a picture"}</button>
                <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Banner picture" onChange={(e) => void pick(e.target.files?.[0])} />
                <select aria-label="Show it on" value={placement} onChange={(e) => setPlacement(e.target.value as Placement)}>{Object.entries(PLACEMENTS).map(([v, l]) => <option key={v} value={v}>On {l}</option>)}</select>
              </span>
              <span className="hint">A wide picture works best (about 3:1).</span>
            </div>
          )}
          <span className="row" style={{ flexWrap: "wrap" }}>
            <div className="seg" role="group" aria-label="When">
              <button type="button" aria-pressed={!later} onClick={() => setLater(false)}>Now</button>
              <button type="button" aria-pressed={later} onClick={() => setLater(true)}>Schedule</button>
            </div>
            {later && <input type="datetime-local" aria-label="When to send" value={at} onChange={(e) => setAt(e.target.value)} />}
          </span>
          {missing && <p className="warntext" role="alert">{missing}</p>}
          <span className="row"><button type="button" className="btn primary" disabled={confirm.busy} onClick={send}>{later ? "Schedule" : "Send"}</button><span className="hint">You're asked once, with how many people it reaches.</span></span>
          {confirm.node}
        </section>
        </div>
        <div className="tcside">
          <section className="card" aria-label="How it looks">
            <h2>How it looks</h2>
            {on.notice && <div className={`annbar ${important ? "important" : "info"}`}><span className="ic" aria-hidden="true">{important ? "!" : "i"}</span><div><b>{title || "Your title"}</b> {message || "Your message"}</div></div>}
            {on.push && <div className="tcpush"><span className="ap" aria-hidden="true">{(studio?.name ?? "S")[0]}</span><div><b>{title || "Your title"}</b><span>{(message || "Your message").slice(0, 110)}</span></div><i>now</i></div>}
            {on.email && <div className="tcmail"><span className="hint">Subject</span><b>{title || "Your title"}</b><p>{message || "Your message"}</p><span className="btn sm" aria-hidden="true">Open the app</span></div>}
            {on.banner && <div className="tcban" style={image ? { backgroundImage: `linear-gradient(90deg, rgba(0,0,0,.55), rgba(0,0,0,.1)), url(${image.url})` } : undefined}><b>{title || "Your title"}</b><span>{message.slice(0, 80)}</span></div>}
            {!anywhere && <span className="hint">Choose where it goes to see it here.</span>}
          </section>
          <section className="card" aria-label="What clients have been told">
            <h2>What clients have been told</h2>
            {!told && !err && <p className="loading">Loading…</p>}
            {told?.slice(0, 12).map((t) => {
              const n = noticeFor(t);
              return (
                <div key={`${t.place}${t.id}`} className="tchist" aria-label={t.title}>
                  <span className="tcpl">{t.place === "notice" ? "Notice" : t.place === "banner" ? "Banner" : "Email"}</span>
                  <span style={{ minWidth: 0, flex: 1 }}><b>{t.title}</b><br /><span className="hint">{when(t.at)} · {t.detail}{n ? ` · ${n.state === "showing" ? `showing until ${when(n.endsAt)}` : n.state === "scheduled" ? `starts ${when(n.startsAt)}` : "ended"}` : ""}</span></span>
                  {n && n.state !== "ended" && <span className="row"><button type="button" className="btn ghost sm" onClick={() => setEditing(n)}>Edit</button><button type="button" className="btn ghost sm danger" onClick={() => void takeDown(n)}>Take down</button></span>}
                </div>
              );
            })}
            {told && !told.length && <p className="muted">Nothing yet. What you send shows here.</p>}
          </section>
        </div>
      </div>
      <AllNotices notices={notices} locations={locations} onEdit={setEditing} onTakeDown={(a) => void takeDown(a)} />
      {editing && <EditNotice a={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); say("Notice updated. A push already sent stays as it was."); loadTold(); }} />}
      {toast}
    </>
  );
}

/** Fix a typo or change how long a notice shows. (A push already sent can't be changed.) */
function EditNotice({ a, onClose, onDone }: { a: Announcement; onClose(): void; onDone(): void }) {
  const [title, setTitle] = useState(a.title);
  const [message, setMessage] = useState(a.message);
  const [important, setImportant] = useState(a.importance === "important");
  const local = (iso: string) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
  const [ends, setEnds] = useState(local(a.endsAt));
  const confirm = useConfirm();
  return (
    <Modal title="Edit notice" onClose={onClose} onSubmit={() => void confirm.run(() => api("PATCH", `/announcements/${a.id}`, { title: title.trim(), message: message.trim(), importance: important ? "important" : "info", endsAt: new Date(ends).toISOString() }), onDone)} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || !title.trim() || !message.trim() || !ends}>Save</button>
    </>}>
      <label className="fld">Title<input aria-label="Notice title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label className="fld">Message<textarea aria-label="Notice message" rows={4} maxLength={500} value={message} onChange={(e) => setMessage(e.target.value)} /></label>
      <label className="check"><input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} /> Important (in red)</label>
      <label className="fld">Shows until<input type="datetime-local" aria-label="Shows until" value={ends} onChange={(e) => setEnds(e.target.value)} /></label>
      <span className="hint">A push notification that's already gone out stays as it was.</span>
      {confirm.node}
    </Modal>
  );
}

/** Draft the title and message from a sentence or two (an AI workflow, 1 AI credit). Nothing is sent. */
interface Version { label: string; title: string; message: string; important?: boolean }
interface DraftSession { id: string; tweaksLeft: number; expiresAt: string; offer: boolean }
const TONES = ["Friendlier", "More formal", "Shorter", "More urgent"];
const clockAt = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit" });

/**
 * Write it for me (an AI workflow). A draft uses 1 AI credit and comes with a few free changes
 * ("friendlier", "shorter", or in your own words) for a while; after that a change uses 1 credit and
 * brings more. Changes rewrite what's in the boxes now, own edits included, keeping every fact.
 * New drafts and changes appear as suggestions (unless the boxes are empty), so nothing is
 * overwritten; every version, including your own text, can be brought back for free.
 */
function Writer({ offer, current, onApply, initial, onSnap }: { offer: boolean; current: { title: string; message: string; important: boolean }; onApply(d: { title: string; message: string; important?: boolean }): void; initial: WriterSnap | null; onSnap(s: WriterSnap): void }) {
  const [brief, setBrief] = useState(initial?.brief ?? "");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [session, setSession] = useState<DraftSession | null>(initial?.session ?? null);
  const [versions, setVersions] = useState<Version[]>(initial?.versions ?? []);
  const [suggestion, setSuggestion] = useState<Version | null>(initial?.suggestion ?? null);
  // Tell the page what to keep (it saves it for a few minutes, in case of a misclick).
  const snapRef = useRef(onSnap); snapRef.current = onSnap;
  const firstSnap = useRef(true);
  useEffect(() => { if (firstSnap.current) { firstSnap.current = false; return; } snapRef.current({ brief, versions, session, suggestion }); }, [brief, versions, session, suggestion]);
  const [how, setHow] = useState("");
  const [needCredit, setNeedCredit] = useState<string | null>(null);
  const credits = (n: number) => `${n} AI ${n === 1 ? "credit" : "credits"} left.`;
  const same = (v: Version) => v.title === current.title && v.message === current.message;
  /** Put a version in the boxes, first keeping what's there if it isn't saved as a version yet. */
  const use = (v: Version) => {
    const mine = current.title.trim() || current.message.trim();
    setVersions((vs) => (mine && !vs.some(same) ? [...vs, { label: "Your text", title: current.title, message: current.message, important: current.important }] : vs).concat(vs.some((x) => x === v) ? [] : [v]));
    onApply(v);
    setSuggestion(null);
  };
  /** A new draft or change: straight into empty boxes, otherwise offered as a suggestion. */
  const arrive = (v: Version) => {
    if (!current.title.trim() && !current.message.trim()) { setVersions((vs) => [...vs, v]); onApply(v); setSuggestion(null); }
    else { setVersions((vs) => [...vs, v]); setSuggestion(v); }
  };
  const write = async () => {
    setBusy(true); setErr(null); setNote(null); setNeedCredit(null);
    try {
      const n = versions.filter((v) => v.label.startsWith("Draft")).length + 1;
      if (offer) {
        const r = await api<{ draft: { title?: string; text: string }; session: Omit<DraftSession, "offer">; creditsLeft: number; note: string }>("POST", "/ai/write", { kind: "message", brief: brief.trim() });
        arrive({ label: `Draft ${n}`, title: r.draft.title ?? "", message: r.draft.text });
        setSession({ ...r.session, offer: true });
        setNote(`${r.note} ${credits(r.creditsLeft)}`);
      } else {
        const r = await api<{ draft: { title: string; message: string; importance: "info" | "important" }; session: Omit<DraftSession, "offer">; creditsLeft: number; note: string }>("POST", "/agents/write/announcement", { brief: brief.trim() });
        arrive({ label: `Draft ${n}`, title: r.draft.title, message: r.draft.message, important: r.draft.importance === "important" });
        setSession({ ...r.session, offer: false });
        setNote(`${r.note} ${credits(r.creditsLeft)}`);
      }
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const change = async (instruction: string, useCredit = false) => {
    if (!session || !instruction.trim()) return;
    setBusy(true); setErr(null); setNeedCredit(null);
    try {
      const r = await api<{ draft: { title?: string; message?: string; text?: string; importance?: "info" | "important" }; session: Omit<DraftSession, "offer">; creditsUsed: number; creditsLeft: number }>("POST", "/ai/tweak", {
        sessionId: session.id, instruction: instruction.trim(), useCredit,
        current: { title: current.title, text: current.message, ...(session.offer ? {} : { importance: current.important ? "important" : "info" }) },
      });
      arrive({ label: instruction.trim().charAt(0).toUpperCase() + instruction.trim().slice(1, 40), title: r.draft.title ?? "", message: r.draft.message ?? r.draft.text ?? "", ...(r.draft.importance ? { important: r.draft.importance === "important" } : {}) });
      setSession({ ...r.session, offer: session.offer });
      setHow("");
      setNote(r.creditsUsed ? `That change used 1 AI credit. ${credits(r.creditsLeft)}` : null);
    } catch (e) {
      const ae = e as ApiError;
      if (ae.code === "free_changes_used") { setNeedCredit(ae.message); setSession({ ...session, tweaksLeft: 0 }); }
      else setErr(ae.message);
    } finally { setBusy(false); }
  };
  const sessionFits = session && session.offer === offer;
  const freeLeft = sessionFits && session!.tweaksLeft > 0 && new Date(session!.expiresAt) > new Date();
  const pending = how.trim();
  return (
    <section className="card writer" aria-label="Write it for me" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}><h2>✦ Write it for me</h2><span className="hint">1 AI credit a draft, with {3} free changes</span></div>
      <label className="fld"><span>What's it about? <span className="hint" style={{ fontWeight: 400 }}>A sentence or two is plenty.</span></span><textarea aria-label="What's it about?" rows={2} maxLength={1000} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder={offer ? "e.g. bring a friend free this Saturday" : "e.g. lift broken at Keppel Bay today, use the stairs"} /></label>
      <span className="row" style={{ flexWrap: "wrap" }}><button type="button" className="btn" disabled={busy || brief.trim().length < 3} onClick={() => void write()}>{busy ? "Writing…" : versions.length ? "Write a new draft" : "Write a draft"}</button><span className="hint">It fills in the title and message below for you to check. Nothing is sent until you press Send.</span></span>

      {sessionFits && (
        <div className="tweaks" role="group" aria-label="Change the draft">
          <span className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
            <b>Change it</b>
            <span className="hint">{freeLeft ? `${session!.tweaksLeft} free ${session!.tweaksLeft === 1 ? "change" : "changes"} left, until ${clockAt(session!.expiresAt)}` : "Free changes used: the next one uses 1 AI credit and brings 3 more"}</span>
          </span>
          <span className="hint">It rewrites what's in the boxes now, your own edits included, and keeps every date, time and place.</span>
          <div className="chips" role="group" aria-label="Quick changes">
            {TONES.map((t) => <button key={t} type="button" disabled={busy || !current.message.trim()} onClick={() => void change(t.toLowerCase(), !freeLeft)}>{t}</button>)}
          </div>
          <span className="row" style={{ flexWrap: "nowrap" }}>
            <input aria-label="Say how to change it" maxLength={300} value={how} onChange={(e) => setHow(e.target.value)} placeholder="Or say how, e.g. mention the stairs by reception" style={{ flex: 1, minWidth: 0 }} onKeyDown={(e) => { if (e.key === "Enter" && pending) { e.preventDefault(); void change(pending, !freeLeft); } }} />
            <button type="button" className="btn sm" disabled={busy || !pending || !current.message.trim()} onClick={() => void change(pending, !freeLeft)}>{freeLeft ? "Change it" : "Change it (1 credit)"}</button>
          </span>
          {needCredit && <span className="hint" role="status">{needCredit}</span>}
        </div>
      )}
      {session && !sessionFits && versions.length > 0 && <span className="hint">Changes apply to the kind it was drafted as. Write a new draft for {offer ? "an offer" : "studio news"}.</span>}

      {suggestion && (
        <div className="suggestion" role="group" aria-label="Suggested version">
          <span className="hint">Suggested: {suggestion.label}</span>
          {suggestion.title && <b>{suggestion.title}</b>}
          <span>{suggestion.message}</span>
          <span className="row"><button type="button" className="btn primary sm" onClick={() => use(suggestion)}>Use this</button><button type="button" className="btn ghost sm" onClick={() => setSuggestion(null)}>Keep mine</button></span>
        </div>
      )}
      {versions.length > 1 && (
        <div className="chips" role="group" aria-label="Versions">
          <span className="hint" style={{ alignSelf: "center" }}>Versions (free to switch):</span>
          {versions.map((v, i) => <button key={i} type="button" aria-pressed={same(v)} title={v.message} onClick={() => use(v)}>{v.label}</button>)}
        </div>
      )}
      {note && <span className="hint">{note}</span>}
      {err && <p className="warntext" role="alert">{err}</p>}
    </section>
  );
}

/** Every notice from the last month: showing now, scheduled, and ended recently. */
function AllNotices({ notices, locations, onEdit, onTakeDown }: { notices: Announcement[]; locations: Place[]; onEdit(a: Announcement): void; onTakeDown(a: Announcement): void }) {
  const who = (a: Announcement) => {
    const loc = locations.find((l) => l.id === a.locationId)?.name ?? "a location";
    return a.audience === "location" ? `People who come to ${loc}` : a.audience === "booked_at_location" ? `Booked at ${loc} in the next ${a.bookedWithinDays} days` : "Everyone";
  };
  const groups: [Announcement["state"], string][] = [["showing", "Showing now"], ["scheduled", "Scheduled"], ["ended", "Ended recently"]];
  return (
    <section className="card" aria-label="All notices" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <h2>All notices</h2>
      <span className="muted">Notices at the top of Home and Book a class, from the last month.</span>
      {groups.map(([st, label]) => {
        const list = notices.filter((a) => a.state === st);
        if (!list.length) return null;
        return (
          <div key={st} role="group" aria-label={label} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <h3 className="noticegrp">{label}</h3>
            {list.map((a) => (
              <div key={a.id} className={`noticerow ${a.importance}`} aria-label={a.title}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{a.title}</b>{a.importance === "important" && <span className="tag bad" style={{ marginLeft: 6 }}>Important</span>}
                  <br /><span>{a.message}</span>
                  <br /><span className="hint">{who(a)} · {st === "scheduled" ? `starts ${when(a.startsAt)}, ` : `from ${when(a.startsAt)} `}{st === "ended" ? (a.endedEarlyAt ? `taken down ${when(a.endedEarlyAt)}` : `to ${when(a.endsAt)}`) : `until ${when(a.endsAt)}`}{a.pushedTo ? ` · push to ${a.pushedTo}` : ""}</span>
                </span>
                {st !== "ended" && <span className="row"><button type="button" className="btn ghost sm" onClick={() => onEdit(a)}>Edit</button><button type="button" className="btn ghost sm danger" onClick={() => onTakeDown(a)}>Take down</button></span>}
              </div>
            ))}
          </div>
        );
      })}
      {!notices.length && <p className="muted">No notices in the last month.</p>}
    </section>
  );
}
