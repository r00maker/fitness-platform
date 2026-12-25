import { useCallback, useEffect, useRef, useState } from "react";
import { api, upload, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst, NumberField } from "./shared";

/**
 * Banners: pictures in the client app (Home, Book a class or Packages) that can open a package,
 * a category, a class type, gift cards, referrals or a web page. Each shows to everyone, new
 * clients, a segment, people who come to a location, or people booked there soon, optionally
 * between two dates. They rotate in the order set here.
 */
type Placement = "home" | "schedule" | "packages";
type Audience = "everyone" | "new_clients" | "segment" | "location" | "booked_at_location";
type LinkType = "none" | "package" | "category" | "class_type" | "gift_cards" | "referrals" | "url";
interface Banner {
  id: string; title: string; subtitle: string | null; imageFileId: string; imageUrl: string; placement: Placement; linkType: LinkType; linkTarget: string | null;
  audience: Audience; segmentId: string | null; locationId: string | null; bookedWithinDays: number; startsAt: string | null; endsAt: string | null; active: boolean;
  views: number; clicks: number; clickRate: string | null; state: "live" | "scheduled" | "paused" | "ended";
}
type Named = { id: string; name: string };

const PLACES: Record<Placement, string> = { home: "Home", schedule: "Book a class", packages: "Packages" };
const LINKS: Record<LinkType, string> = { none: "Nothing (just a picture)", package: "A package", category: "A package category", class_type: "A class type", gift_cards: "Gift cards", referrals: "Refer a friend", url: "A web page" };
const AUDIENCES: Record<Audience, string> = { everyone: "Everyone", new_clients: "New clients (not been to a class yet)", segment: "A segment", location: "People who come to one location", booked_at_location: "People booked at a location soon" };
const STATES = { live: ["Showing", "ok"], scheduled: ["Scheduled", ""], paused: ["Paused", "warn"], ended: ["Ended", ""] } as const;
const toLocal = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Banners() {
  const [list, setList] = useState<Banner[] | null>(null);
  const [rotate, setRotate] = useState<number | null>(null);
  const [names, setNames] = useState<{ segments: Named[]; locations: Named[]; plans: Named[]; categories: Named[]; types: Named[] }>({ segments: [], locations: [], plans: [], categories: [], types: [] });
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<Banner | "new" | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const load = useCallback(() => { api<Banner[]>("GET", "/banners").then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => {
    load();
    api<{ bannerRotateSeconds: number }>("GET", "/banners/settings").then((s) => setRotate(s.bannerRotateSeconds), () => {});
    Promise.all([
      api<Named[]>("GET", "/segments").catch(() => []), api<Named[]>("GET", "/locations").catch(() => []), api<(Named & { archivedAt?: string | null })[]>("GET", "/package-plans").catch(() => []),
      api<Named[]>("GET", "/package-categories").catch(() => []), api<Named[]>("GET", "/class-types").catch(() => []),
    ]).then(([segments, locations, plans, categories, types]) => setNames({ segments, locations, plans: plans.filter((p) => !p.archivedAt), categories, types }));
  }, [load]);
  const run = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); say(msg); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); } };
  const move = (place: Placement, id: string, by: -1 | 1) => {
    const ids = list!.filter((b) => b.placement === place).map((b) => b.id);
    const i = ids.indexOf(id), j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void run(() => api("PUT", "/banners/order", { ids }), "Order saved.");
  };
  const audienceText = (b: Banner) => b.audience === "segment" ? `Segment: ${names.segments.find((s) => s.id === b.segmentId)?.name ?? "(removed)"}`
    : b.audience === "location" ? `People who come to ${names.locations.find((l) => l.id === b.locationId)?.name ?? "a location"}`
      : b.audience === "booked_at_location" ? `Booked at ${names.locations.find((l) => l.id === b.locationId)?.name ?? "a location"} in the next ${b.bookedWithinDays} days` : AUDIENCES[b.audience];
  if (err) return <Notice kind="error" title="Banners didn't load">{err}</Notice>;
  if (!list) return <p className="loading">Loading…</p>;
  return (
    <section aria-label="Banners" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <span className="row" style={{ alignItems: "flex-end" }}>
          {rotate !== null && <NumberField label="Change banner every" aria="Seconds between banners" value={rotate} min={3} suffix="seconds" onChange={(v) => setRotate(v)} />}
          {rotate !== null && <button type="button" className="btn sm" disabled={busy || !rotate || rotate < 3 || rotate > 30} onClick={() => void run(() => api("PATCH", "/banners/settings", { bannerRotateSeconds: rotate }), "Saved.")}>Save</button>}
        </span>
        <button type="button" className="btn primary" onClick={() => setEditing("new")}>+ New banner</button>
      </div>
      {(Object.keys(PLACES) as Placement[]).map((place) => {
        const here = list.filter((b) => b.placement === place);
        if (!here.length) return null;
        return (
          <div key={place} className="card" aria-label={`Banners on ${PLACES[place]}`} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <h2>On {PLACES[place]}</h2>
            {here.map((b, i) => (
              <div key={b.id} className="banrow" aria-label={b.title}>
                <img src={b.imageUrl} alt="" className="banthumb" />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{b.title}</b> <span className={`tag ${STATES[b.state][1]}`}>{STATES[b.state][0]}</span>
                  {b.subtitle && <><br /><span className="muted">{b.subtitle}</span></>}
                  <br /><span className="hint">{audienceText(b)} · opens {LINKS[b.linkType].toLowerCase()}{b.startsAt ? ` · from ${when(b.startsAt)}` : ""}{b.endsAt ? ` · until ${when(b.endsAt)}` : ""} · {b.views} views, {b.clicks} taps{b.clickRate ? ` (${b.clickRate})` : ""}</span>
                </span>
                {deleting === b.id
                  ? <AskFirst title={`Delete “${b.title}”?`} yes="Delete banner" busy={busy} onYes={() => { setDeleting(null); void run(() => api("DELETE", `/banners/${b.id}`), "Banner deleted."); }} onNo={() => setDeleting(null)}>It stops showing in the app. Its views and taps go with it.</AskFirst>
                  : <span className="row banacts">
                    <button type="button" className="iconbtn" aria-label={`Move “${b.title}” up`} disabled={busy || i === 0} onClick={() => move(place, b.id, -1)}>↑</button>
                    <button type="button" className="iconbtn" aria-label={`Move “${b.title}” down`} disabled={busy || i === here.length - 1} onClick={() => move(place, b.id, 1)}>↓</button>
                    <button type="button" className="btn sm" onClick={() => setEditing(b)}>Edit</button>
                    <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void run(() => api("PATCH", `/banners/${b.id}`, { active: !b.active }), b.active ? "Paused. It's hidden until you resume it." : "Resumed.")}>{b.active ? "Pause" : "Resume"}</button>
                    <button type="button" className="btn ghost sm danger" onClick={() => setDeleting(b.id)}>Delete…</button>
                  </span>}
              </div>
            ))}
          </div>
        );
      })}
      {!list.length && <Notice kind="info" title="No banners yet">Banners are pictures in the client app, for an offer, a new class or a workshop. They can open a package, a class type or a web page when tapped.</Notice>}
      {editing && <BannerForm b={editing === "new" ? null : editing} names={names} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); say(m); load(); }} />}
      {toast}
    </section>
  );
}

function BannerForm({ b, names, onClose, onDone }: { b: Banner | null; names: { segments: Named[]; locations: Named[]; plans: Named[]; categories: Named[]; types: Named[] }; onClose(): void; onDone(m: string): void }) {
  const [title, setTitle] = useState(b?.title ?? "");
  const [subtitle, setSubtitle] = useState(b?.subtitle ?? "");
  const [image, setImage] = useState<{ id: string; url: string } | null>(b ? { id: b.imageFileId, url: b.imageUrl } : null);
  const [placement, setPlacement] = useState<Placement>(b?.placement ?? "home");
  const [linkType, setLinkType] = useState<LinkType>(b?.linkType ?? "none");
  const [linkTarget, setLinkTarget] = useState(b?.linkTarget ?? "");
  const [audience, setAudience] = useState<Audience>(b?.audience ?? "everyone");
  const [segmentId, setSegmentId] = useState(b?.segmentId ?? names.segments[0]?.id ?? "");
  const [locationId, setLocationId] = useState(b?.locationId ?? names.locations[0]?.id ?? "");
  const [within, setWithin] = useState(b?.bookedWithinDays ?? 7);
  const [startsAt, setStartsAt] = useState(toLocal(b?.startsAt ?? null));
  const [endsAt, setEndsAt] = useState(toLocal(b?.endsAt ?? null));
  const [uploading, setUploading] = useState(false);
  const [upErr, setUpErr] = useState<string | null>(null);
  const confirm = useConfirm();
  const file = useRef<HTMLInputElement>(null);
  const targets = linkType === "package" ? names.plans : linkType === "category" ? names.categories : linkType === "class_type" ? names.types : null;
  useEffect(() => { if (targets && !targets.some((t) => t.id === linkTarget)) setLinkTarget(targets[0]?.id ?? ""); if (!targets && linkType !== "url") setLinkTarget(""); }, [linkType]); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setUploading(true); setUpErr(null);
    try { const u = await upload(f, "banner"); setImage({ id: u.id, url: u.publicUrl ?? u.url }); } catch (e) { setUpErr((e as ApiError).message); } finally { setUploading(false); if (file.current) file.current.value = ""; }
  };
  const body = () => ({
    title: title.trim(), subtitle: subtitle.trim() || null, imageFileId: image?.id, placement, linkType, linkTarget: linkType === "url" || targets ? linkTarget.trim() || null : null,
    audience, segmentId: audience === "segment" ? segmentId || null : null, locationId: audience === "location" || audience === "booked_at_location" ? locationId || null : null, bookedWithinDays: within,
    startsAt: startsAt ? new Date(startsAt).toISOString() : null, endsAt: endsAt ? new Date(endsAt).toISOString() : null,
  });
  return (
    <Modal wide title={b ? `Edit “${b.title}”` : "New banner"} onClose={onClose} onSubmit={() => void confirm.run(() => api(b ? "PATCH" : "POST", b ? `/banners/${b.id}` : "/banners", body()), () => onDone(b ? "Banner saved." : "Banner added."))} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || uploading || !title.trim() || !image}>{b ? "Save" : "Add banner"}</button>
    </>}>
      <div className="row" style={{ alignItems: "center", flexWrap: "wrap" }}>
        {image ? <img src={image.url} alt="The banner picture" className="banpreview" /> : <span className="banpreview empty">No picture yet</span>}
        <button type="button" className="btn sm" disabled={uploading} onClick={() => file.current?.click()}>{uploading ? "Uploading…" : image ? "Change picture" : "Upload a picture"}</button>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label="Banner picture" onChange={(e) => void pick(e.target.files?.[0])} />
        <span className="hint">Wide pictures work best (about 3:1).</span>
      </div>
      {upErr && <p className="warntext">{upErr}</p>}
      <div className="formgrid">
        <label className="fld">Title<input aria-label="Banner title" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Intro offer: 3 classes for $45" /></label>
        <label className="fld"><span>Line under it <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Line under it" maxLength={160} value={subtitle} onChange={(e) => setSubtitle(e.target.value)} /></label>
        <label className="fld">Shows on<select aria-label="Shows on" value={placement} onChange={(e) => setPlacement(e.target.value as Placement)}>{Object.entries(PLACES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label className="fld">When tapped, it opens<select aria-label="When tapped, it opens" value={linkType} onChange={(e) => setLinkType(e.target.value as LinkType)}>{Object.entries(LINKS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {targets && <label className="fld">Which one<select aria-label="Which one" value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)}>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
        {linkType === "url" && <label className="fld">Web address<input aria-label="Web address" type="url" value={linkTarget} onChange={(e) => setLinkTarget(e.target.value)} placeholder="https://" /></label>}
        <label className="fld">Who sees it<select aria-label="Who sees it" value={audience} onChange={(e) => setAudience(e.target.value as Audience)}>{Object.entries(AUDIENCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        {audience === "segment" && <label className="fld">Segment<select aria-label="Segment" value={segmentId} onChange={(e) => setSegmentId(e.target.value)}>{!names.segments.length && <option value="">No segments yet</option>}{names.segments.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
        {(audience === "location" || audience === "booked_at_location") && <label className="fld">Location<select aria-label="Location" value={locationId} onChange={(e) => setLocationId(e.target.value)}>{names.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>}
        {audience === "booked_at_location" && <NumberField label="Booked within" aria="Booked within days" value={within} min={1} suffix="days" onChange={(v) => setWithin(Math.min(30, Math.max(1, v ?? 1)))} />}
        <label className="fld"><span>Starts <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input type="datetime-local" aria-label="Starts" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} /></label>
        <label className="fld"><span>Ends <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input type="datetime-local" aria-label="Ends" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} /></label>
      </div>
      <span className="hint">Who sees it is checked each time a client opens the app, so it follows what they do.</span>
      {confirm.node}
    </Modal>
  );
}
