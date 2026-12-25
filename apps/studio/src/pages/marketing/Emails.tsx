import { useCallback, useEffect, useRef, useState } from "react";
import { api, upload, type ApiError } from "../../lib/api";
import { Notice, useToast } from "../../components/ui";
import { useConfirm } from "../../components/Confirm";
import { Modal } from "../../components/Modal";
import { AskFirst, NumberField } from "./shared";

/**
 * Emails: designs built from blocks (heading, text, image, button, package, social links, two
 * columns…), with the studio's colours and fonts. Start blank or from a ready-made email. The
 * preview on the right is rendered by the API, so it's exactly what clients get, filled in with
 * sample details. Send yourself a test copy any time. Marketing emails only go to people who
 * agreed and carry an unsubscribe link; service emails are about their account or bookings.
 * Used by campaigns (send once) and journeys (send automatically).
 */
type Align = "left" | "center" | "right";
type Inner =
  | { type: "heading"; text: string; level: 1 | 2; align: Align }
  | { type: "text"; text: string; align: Align }
  | { type: "image"; fileId: string; alt: string; link?: string; width: "full" | "medium" | "small"; align: Align; _url?: string }
  | { type: "button"; label: string; url: string; align: Align; style: "filled" | "outline" }
  | { type: "spacer"; height: number };
type Block = Inner
  | { type: "divider" }
  | { type: "package"; planId: string; buttonLabel: string }
  | { type: "social"; style: "icons" | "text"; links: Partial<Record<"instagram" | "facebook" | "tiktok" | "youtube" | "website", string>>; align: Align }
  | { type: "columns"; columns: [Inner[], Inner[]] };
interface Theme { background: string; content: string; text: string; accent: string; font: string; headingFont?: string | null; buttonShape: "rounded" | "pill" | "square"; logoFileId?: string | null }
interface Design { subject: string; preheader: string; theme: Theme; blocks: Block[] }
interface EmailRow { id: string; name: string; purpose: "marketing" | "service"; category: string | null; subject: string; updatedAt: string }
interface Email extends EmailRow { design: Design }
interface Starter { id: string; name: string; purpose: "marketing" | "service"; design: Design }
interface Options { blockTypes: Record<string, { label: string; help: string }>; mergeTags: Record<string, string>; fonts: Record<string, { label: string }>; emailCategories: string[] }
type Named = { id: string; name: string };

const THEME: Theme = { background: "#f4f6f4", content: "#ffffff", text: "#17201c", accent: "#0e6b5f", font: "sans", headingFont: null, buttonShape: "rounded", logoFileId: null };
const BLANK: Design = { subject: "", preheader: "", theme: THEME, blocks: [{ type: "heading", text: "Hi {{first_name}}", level: 1, align: "left" }, { type: "text", text: "", align: "left" }] };
const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

function newBlock(type: string, plans: Named[]): Block {
  switch (type) {
    case "heading": return { type: "heading", text: "A heading", level: 2, align: "left" };
    case "image": return { type: "image", fileId: "", alt: "", width: "full", align: "center" };
    case "button": return { type: "button", label: "Book a class", url: "https://", align: "center", style: "filled" };
    case "divider": return { type: "divider" };
    case "spacer": return { type: "spacer", height: 24 };
    case "package": return { type: "package", planId: plans[0]?.id ?? "", buttonLabel: "Buy now" };
    case "social": return { type: "social", style: "text", links: {}, align: "center" };
    case "columns": return { type: "columns", columns: [[{ type: "text", text: "Left", align: "left" }], [{ type: "text", text: "Right", align: "left" }]] };
    default: return { type: "text", text: "", align: "left" };
  }
}
/** What's sent to the API (image previews kept only in the editor). */
const clean = (d: Design): Design => JSON.parse(JSON.stringify(d, (k, v) => (k === "_url" ? undefined : v)));

export function Emails({ onChanged }: { onChanged?(): void }) {
  const [list, setList] = useState<EmailRow[] | null>(null);
  const [opts, setOpts] = useState<Options | null>(null);
  const [starters, setStarters] = useState<Starter[]>([]);
  const [plans, setPlans] = useState<Named[]>([]);
  const [cat, setCat] = useState("");
  const [open, setOpen] = useState<Email | "new" | null>(null);
  const [draftFrom, setDraftFrom] = useState<Starter | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [toast, say] = useToast();
  const load = useCallback(() => { api<EmailRow[]>("GET", "/emails").then((l) => { setList(l); setErr(null); }, (e: ApiError) => setErr(e.message)); }, []);
  useEffect(() => {
    load();
    api<Options>("GET", "/marketing/options").then(setOpts, (e: ApiError) => setErr(e.message));
    api<Starter[]>("GET", "/emails/starters").then(setStarters, () => {});
    api<(Named & { archivedAt?: string | null })[]>("GET", "/package-plans").then((p) => setPlans(p.filter((x) => !x.archivedAt)), () => {});
  }, [load]);
  const openEmail = async (id: string) => { try { setOpen(await api<Email>("GET", `/emails/${id}`)); } catch (e) { say((e as ApiError).message); } };
  if (err) return <Notice kind="error" title="Emails didn't load">{err}</Notice>;
  if (!list || !opts) return <p className="loading">Loading…</p>;
  if (open) return <Editor email={open === "new" ? null : open} from={draftFrom} opts={opts} plans={plans} onBack={(m) => { setOpen(null); setDraftFrom(null); if (m) say(m); load(); onChanged?.(); }} onSaved={(e) => setOpen(e)} />;
  const cats = [...new Set(list.map((e) => e.category).filter(Boolean))] as string[];
  const shown = list.filter((e) => !cat || e.category === cat);
  return (
    <section aria-label="Emails" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <span className="muted">Designs for campaigns and journeys. Marketing emails only go to people who agreed to them.</span>
        <button type="button" className="btn primary" onClick={() => setChoosing(true)}>+ New email</button>
      </div>
      {cats.length > 0 && (
        <div className="chips" role="group" aria-label="Category">
          <button type="button" aria-pressed={!cat} onClick={() => setCat("")}>All ({list.length})</button>
          {cats.map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => setCat(c)}>{c} ({list.filter((e) => e.category === c).length})</button>)}
        </div>
      )}
      <div className="mgrid">
        {shown.map((e) => (
          <button key={e.id} type="button" className="card mcard emailcard" aria-label={`Open ${e.name}`} onClick={() => void openEmail(e.id)}>
            <span className="row" style={{ flexWrap: "wrap" }}><b>{e.name}</b><span className={`tag ${e.purpose === "marketing" ? "warn" : ""}`}>{e.purpose === "marketing" ? "Marketing" : "Service"}</span>{e.category && <span className="tag">{e.category}</span>}</span>
            <span className="inboxline"><b>{e.subject || "No subject"}</b></span>
            <span className="hint">Edited {day(e.updatedAt)}</span>
          </button>
        ))}
      </div>
      {!list.length && <Notice kind="info" title="No emails yet">Start from a ready-made email (a welcome, an intro offer, “we miss you”) or a blank one.</Notice>}
      {choosing && (
        <Modal title="New email" onClose={() => setChoosing(false)} onSubmit={() => {}} footer={<button type="button" className="btn ghost" onClick={() => setChoosing(false)}>Cancel</button>}>
          <div className="startlist" role="list" aria-label="Start from">
            <button type="button" className="pickrow" role="listitem" onClick={() => { setChoosing(false); setDraftFrom(null); setOpen("new"); }}><b>A blank email</b> <span className="muted">Your colours, a heading and some text.</span></button>
            {starters.map((st) => <button key={st.id} type="button" className="pickrow" role="listitem" onClick={() => { setChoosing(false); setDraftFrom(st); setOpen("new"); }}><b>{st.name}</b> <span className="muted">{st.design.subject}</span></button>)}
          </div>
        </Modal>
      )}
      {toast}
    </section>
  );
}

function Editor({ email, from, opts, plans, onBack, onSaved }: { email: Email | null; from: Starter | null; opts: Options; plans: Named[]; onBack(msg?: string): void; onSaved(e: Email): void }) {
  const start = email ? { name: email.name, purpose: email.purpose, category: email.category ?? "", design: email.design } : from ? { name: from.name, purpose: from.purpose, category: "", design: from.design } : { name: "New email", purpose: "marketing" as const, category: "", design: BLANK };
  const [name, setName] = useState(start.name);
  const [purpose, setPurpose] = useState<"marketing" | "service">(start.purpose);
  const [category, setCategory] = useState(start.category);
  const [design, setDesign] = useState<Design>({ ...start.design, theme: { ...THEME, ...start.design.theme } });
  const [saved, setSaved] = useState(email ? JSON.stringify({ name: start.name, purpose: start.purpose, category: start.category, design: clean(design) }) : "");
  const [preview, setPreview] = useState<{ subject: string; preheader: string; html: string } | { error: string } | null>(null);
  const [asking, setAsking] = useState<"leave" | "delete" | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();
  const confirm = useConfirm();
  const now = JSON.stringify({ name, purpose, category, design: clean(design) });
  const dirty = now !== saved;
  // Live preview, rendered by the API a moment after each change.
  const key = JSON.stringify(clean(design)) + purpose;
  useEffect(() => {
    const t = setTimeout(() => { api<{ subject: string; preheader: string; html: string }>("POST", "/emails/preview", { design: clean(design), purpose }).then(setPreview, (e: ApiError) => setPreview({ error: e.message })); }, 450);
    return () => clearTimeout(t);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const body = () => ({ name: name.trim(), purpose, category: category.trim() || null, design: clean(design) });
  const save = async (): Promise<Email | null> => {
    let out: Email | null = null;
    await confirm.run(async () => { out = await api<Email>(email ? "PATCH" : "POST", email ? `/emails/${email.id}` : "/emails", body()); });
    if (out) { setSaved(now); onSaved(out); say("Saved."); }
    return out;
  };
  const test = async () => {
    setBusy(true);
    try {
      const e = email && !dirty ? email : await save();
      if (!e) return;
      const r = await api<{ message: string }>("POST", `/emails/${e.id}/test`, { design: clean(design) });
      say(r.message);
    } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  const act = async (f: () => Promise<unknown>, msg: string) => { setBusy(true); try { await f(); onBack(msg); } catch (e) { say((e as ApiError).message); setAsking(null); } finally { setBusy(false); } };
  const setBlocks = (blocks: Block[]) => setDesign({ ...design, blocks });
  const setTheme = (p: Partial<Theme>) => setDesign({ ...design, theme: { ...design.theme, ...p } });
  return (
    <section aria-label="Email designer" className="emailed">
      <div className="emhead">
        <button type="button" className="btn ghost" onClick={() => (dirty ? setAsking("leave") : onBack())}>← Emails</button>
        <input className="emname" aria-label="Email name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <span className={`tag ${purpose === "marketing" ? "warn" : ""}`}>{purpose === "marketing" ? "Marketing" : "Service"}</span>
        {dirty && <span className="hint">Unsaved changes</span>}
        <span className="row emacts">
          <button type="button" className="btn" disabled={busy || confirm.busy} onClick={() => void test()}>Send me a test</button>
          {email && <button type="button" className="btn ghost" disabled={busy} onClick={() => void act(() => api("POST", `/emails/${email.id}/duplicate`, {}), `A copy of “${email.name}” is in your emails.`)}>Duplicate</button>}
          {email && <button type="button" className="btn ghost danger" onClick={() => setAsking("delete")}>Delete…</button>}
          <button type="button" className="btn primary" disabled={confirm.busy || !name.trim() || (!dirty && !!email)} onClick={() => void save()}>Save</button>
        </span>
      </div>
      {asking === "leave" && <AskFirst title="Leave without saving?" yes="Leave without saving" onYes={() => onBack()} onNo={() => setAsking(null)}>Your changes to this email will be lost.</AskFirst>}
      {asking === "delete" && email && <AskFirst title={`Delete “${email.name}”?`} yes="Delete email" busy={busy} onYes={() => void act(() => api("DELETE", `/emails/${email.id}`), `“${email.name}” deleted.`)} onNo={() => setAsking(null)}>It's gone for good. Campaigns already sent keep its name. If a journey or a waiting campaign uses it, you'll be told which, to change them first.</AskFirst>}
      {confirm.node}
      <div className="emgrid">
        <div className="emform">
          <div className="formgrid">
            <label className="fld">Kind<select aria-label="Kind" value={purpose} onChange={(e) => setPurpose(e.target.value as "marketing" | "service")}><option value="marketing">Marketing (only people who agreed)</option><option value="service">Service (about their account or bookings)</option></select></label>
            <label className="fld"><span>Category <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label="Category" list="emcats" maxLength={40} value={category} onChange={(e) => setCategory(e.target.value)} /><datalist id="emcats">{opts.emailCategories.map((c) => <option key={c} value={c} />)}</datalist></label>
            <label className="fld full">Subject line<input aria-label="Subject line" maxLength={150} value={design.subject} onChange={(e) => setDesign({ ...design, subject: e.target.value })} placeholder="e.g. Your first class is on us, {{first_name}}" /></label>
            <label className="fld full"><span>Preview text <span className="hint" style={{ fontWeight: 400 }}>(the grey line after the subject in inboxes)</span></span><input aria-label="Preview text" maxLength={150} value={design.preheader} onChange={(e) => setDesign({ ...design, preheader: e.target.value })} /></label>
          </div>
          <h3 className="subhead">Blocks</h3>
          <BlockList blocks={design.blocks} setBlocks={setBlocks} opts={opts} plans={plans} types={Object.keys(opts.blockTypes)} say={say} />
          <details className="emtheme">
            <summary>Colours, fonts and logo</summary>
            <ThemeFields theme={design.theme} setTheme={setTheme} fonts={opts.fonts} say={say} />
          </details>
          <details className="emtheme">
            <summary>Personal details you can add</summary>
            <ul className="rulelist">{Object.entries(opts.mergeTags).map(([k, l]) => <li key={k}><code>{`{{${k}}}`}</code> {l}</li>)}</ul>
          </details>
        </div>
        <div className="empreview" aria-label="How it looks">
          {preview && "html" in preview ? <>
            <div className="eminbox"><b>{preview.subject}</b><span className="muted">{preview.preheader}</span></div>
            <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="emframe" />
            <span className="hint">Filled in with sample details.{purpose === "marketing" ? " Marketing emails end with an unsubscribe link." : ""}</span>
          </> : preview && "error" in preview ? <Notice kind="info" title="Not ready to preview">{preview.error}</Notice> : <p className="loading">Loading…</p>}
        </div>
      </div>
      {toast}
    </section>
  );
}

function BlockList({ blocks, setBlocks, opts, plans, types, say, inner }: { blocks: Block[]; setBlocks(b: Block[]): void; opts: Options; plans: Named[]; types: string[]; say(m: string): void; inner?: boolean }) {
  const [adding, setAdding] = useState(types[0] === "heading" ? "text" : types[0]!);
  const move = (i: number, by: number) => { const b = [...blocks]; const j = i + by; if (j < 0 || j >= b.length) return; [b[i], b[j]] = [b[j]!, b[i]!]; setBlocks(b); };
  return (
    <div className="blocks">
      {blocks.map((b, i) => (
        <div key={i} className={`blockrow${inner ? " inner" : ""}`} role="group" aria-label={`${inner ? "Column block" : "Block"} ${i + 1}: ${opts.blockTypes[b.type]?.label ?? b.type}`}>
          <div className="row blockhead">
            <b>{opts.blockTypes[b.type]?.label ?? b.type}</b>
            <span className="row" style={{ marginLeft: "auto" }}>
              <button type="button" className="iconbtn" aria-label={`Move block ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" className="iconbtn" aria-label={`Move block ${i + 1} down`} disabled={i === blocks.length - 1} onClick={() => move(i, 1)}>↓</button>
              <button type="button" className="btn ghost sm" aria-label={`Remove block ${i + 1}`} disabled={!inner && blocks.length === 1} onClick={() => setBlocks(blocks.filter((_, k) => k !== i))}>Remove</button>
            </span>
          </div>
          <BlockFields b={b} set={(nb) => setBlocks(blocks.map((x, k) => (k === i ? nb : x)))} opts={opts} plans={plans} say={say} n={i + 1} />
        </div>
      ))}
      <span className="row">
        <select aria-label={inner ? "Column block to add" : "Block to add"} value={adding} onChange={(e) => setAdding(e.target.value)}>{types.map((t) => <option key={t} value={t}>{opts.blockTypes[t]?.label ?? t}</option>)}</select>
        <button type="button" className="btn sm" disabled={blocks.length >= (inner ? 10 : 60)} onClick={() => setBlocks([...blocks, newBlock(adding, plans)])}>+ Add</button>
      </span>
      {!inner && <span className="hint">{opts.blockTypes[adding]?.help}</span>}
    </div>
  );
}

function AlignPick({ value, set, n }: { value: Align; set(a: Align): void; n: number }) {
  return <label className="fld">Line up<select aria-label={`Block ${n} alignment`} value={value} onChange={(e) => set(e.target.value as Align)}><option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option></select></label>;
}

function BlockFields({ b, set, opts, plans, say, n }: { b: Block; set(b: Block): void; opts: Options; plans: Named[]; say(m: string): void; n: number }) {
  const file = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  switch (b.type) {
    case "heading": return (
      <div className="formgrid">
        <label className="fld full">Text<input aria-label={`Block ${n} heading`} maxLength={200} value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} /></label>
        <label className="fld">Size<select aria-label={`Block ${n} size`} value={b.level} onChange={(e) => set({ ...b, level: Number(e.target.value) as 1 | 2 })}><option value={1}>Big</option><option value={2}>Smaller</option></select></label>
        <AlignPick value={b.align} set={(a) => set({ ...b, align: a })} n={n} />
      </div>
    );
    case "text": return (
      <div className="formgrid">
        <label className="fld full">Text<textarea aria-label={`Block ${n} text`} rows={4} maxLength={5000} value={b.text} onChange={(e) => set({ ...b, text: e.target.value })} /></label>
        <span className="hint full">**bold**, *italic*, [link text](https://…), and personal details like {"{{first_name}}"}.</span>
        <AlignPick value={b.align} set={(a) => set({ ...b, align: a })} n={n} />
      </div>
    );
    case "image": return (
      <div className="formgrid">
        <span className="row full" style={{ alignItems: "center", flexWrap: "wrap" }}>
          {b._url ? <img src={b._url} alt="" className="emimg" /> : b.fileId ? <span className="hint">Picture chosen.</span> : <span className="hint">No picture yet.</span>}
          <button type="button" className="btn sm" disabled={uploading} onClick={() => file.current?.click()}>{uploading ? "Uploading…" : b.fileId ? "Change picture" : "Upload a picture"}</button>
          <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" aria-label={`Block ${n} picture`} onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            setUploading(true);
            try { const u = await upload(f, "email_image"); set({ ...b, fileId: u.id, _url: u.publicUrl ?? u.url }); } catch (er) { say((er as ApiError).message); } finally { setUploading(false); if (file.current) file.current.value = ""; }
          }} />
        </span>
        <label className="fld">Description <input aria-label={`Block ${n} description`} maxLength={200} value={b.alt} onChange={(e) => set({ ...b, alt: e.target.value })} placeholder="For people who can't see images" /></label>
        <label className="fld"><span>Opens <span className="hint" style={{ fontWeight: 400 }}>(optional)</span></span><input aria-label={`Block ${n} link`} value={b.link ?? ""} onChange={(e) => set({ ...b, link: e.target.value || undefined })} placeholder="https://" /></label>
        <label className="fld">Width<select aria-label={`Block ${n} width`} value={b.width} onChange={(e) => set({ ...b, width: e.target.value as "full" })}><option value="full">Full</option><option value="medium">Medium</option><option value="small">Small</option></select></label>
        <AlignPick value={b.align} set={(a) => set({ ...b, align: a })} n={n} />
      </div>
    );
    case "button": return (
      <div className="formgrid">
        <label className="fld">Label<input aria-label={`Block ${n} button label`} maxLength={60} value={b.label} onChange={(e) => set({ ...b, label: e.target.value })} /></label>
        <label className="fld">Opens<input aria-label={`Block ${n} button link`} value={b.url} onChange={(e) => set({ ...b, url: e.target.value })} placeholder="https:// or {{join_link}}" /></label>
        <label className="fld">Style<select aria-label={`Block ${n} style`} value={b.style} onChange={(e) => set({ ...b, style: e.target.value as "filled" })}><option value="filled">Filled</option><option value="outline">Outline</option></select></label>
        <AlignPick value={b.align} set={(a) => set({ ...b, align: a })} n={n} />
      </div>
    );
    case "spacer": return <NumberField label="Height" aria={`Block ${n} height`} value={b.height} min={8} suffix="px" onChange={(v) => set({ ...b, height: Math.min(120, Math.max(8, v ?? 24)) })} />;
    case "divider": return null;
    case "package": return (
      <div className="formgrid">
        <label className="fld">Package<select aria-label={`Block ${n} package`} value={b.planId} onChange={(e) => set({ ...b, planId: e.target.value })}>{!plans.length && <option value="">No packages yet</option>}{plans.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
        <label className="fld">Button<input aria-label={`Block ${n} package button`} maxLength={60} value={b.buttonLabel} onChange={(e) => set({ ...b, buttonLabel: e.target.value })} /></label>
      </div>
    );
    case "social": return (
      <div className="formgrid">
        {(["instagram", "facebook", "tiktok", "youtube", "website"] as const).map((k) => <label key={k} className="fld">{k === "tiktok" ? "TikTok" : k === "youtube" ? "YouTube" : k.charAt(0).toUpperCase() + k.slice(1)}<input aria-label={`Block ${n} ${k}`} value={b.links[k] ?? ""} onChange={(e) => set({ ...b, links: { ...b.links, [k]: e.target.value || undefined } })} placeholder="https://" /></label>)}
        <label className="fld">Show as<select aria-label={`Block ${n} show as`} value={b.style} onChange={(e) => set({ ...b, style: e.target.value as "text" })}><option value="text">Names</option><option value="icons">Icons</option></select></label>
        <AlignPick value={b.align} set={(a) => set({ ...b, align: a })} n={n} />
      </div>
    );
    case "columns": return (
      <div className="emcols">
        {[0, 1].map((c) => (
          <div key={c}><span className="hint">{c === 0 ? "Left" : "Right"} (stacks on phones)</span>
            <BlockList inner blocks={b.columns[c]!} setBlocks={(nb) => { const cols = [...b.columns] as [Inner[], Inner[]]; cols[c] = nb as Inner[]; set({ ...b, columns: cols }); }} opts={opts} plans={plans} types={["heading", "text", "image", "button", "spacer"]} say={say} />
          </div>
        ))}
      </div>
    );
  }
}

function ThemeFields({ theme, setTheme, fonts, say }: { theme: Theme; setTheme(p: Partial<Theme>): void; fonts: Options["fonts"]; say(m: string): void }) {
  const file = useRef<HTMLInputElement>(null);
  const colour = (k: "background" | "content" | "text" | "accent", label: string) => (
    <label className="fld">{label}<span className="row" style={{ alignItems: "center", flexWrap: "nowrap" }}><input type="color" aria-label={label} value={theme[k]} onChange={(e) => setTheme({ [k]: e.target.value })} style={{ width: 44, padding: 2, flex: "none" }} /><code>{theme[k]}</code></span></label>
  );
  return (
    <div className="formgrid" style={{ marginTop: 10 }}>
      {colour("background", "Background")}{colour("content", "Email body")}{colour("text", "Text")}{colour("accent", "Buttons and links")}
      <label className="fld">Font<select aria-label="Font" value={theme.font} onChange={(e) => setTheme({ font: e.target.value })}>{Object.entries(fonts).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select></label>
      <label className="fld">Headings<select aria-label="Heading font" value={theme.headingFont ?? ""} onChange={(e) => setTheme({ headingFont: e.target.value || null })}><option value="">Same as the text</option>{Object.entries(fonts).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}</select></label>
      <label className="fld">Button shape<select aria-label="Button shape" value={theme.buttonShape} onChange={(e) => setTheme({ buttonShape: e.target.value as Theme["buttonShape"] })}><option value="rounded">Rounded</option><option value="pill">Pill</option><option value="square">Square</option></select></label>
      <div className="fld">Logo
        <span className="row">
          <button type="button" className="btn sm" onClick={() => file.current?.click()}>{theme.logoFileId ? "Change logo" : "Upload a logo"}</button>
          {theme.logoFileId && <button type="button" className="btn ghost sm" onClick={() => setTheme({ logoFileId: null })}>Remove</button>}
          <input ref={file} type="file" hidden accept="image/png,image/jpeg,image/webp" aria-label="Logo" onChange={async (e) => {
            const f = e.target.files?.[0]; if (!f) return;
            try { const u = await upload(f, "email_image"); setTheme({ logoFileId: u.id }); } catch (er) { say((er as ApiError).message); } finally { if (file.current) file.current.value = ""; }
          }} />
        </span>
      </div>
    </div>
  );
}
