import { useEffect, useState } from "react";
import { api, apiHtml, fileUrl, upload, type ApiError } from "../lib/api";
import { Notice, useToast } from "./ui";

/**
 * Invoice design (Sales): the studio's details, logo, colour, numbering, tax and wording on
 * invoices and receipts, as in the preview. The preview on the right shows unsaved changes as
 * they're made (POST /sales/settings/sample), and the API checks them the same way it does on
 * Save (for example, a colour too light to read on white paper). Changes apply to new invoices
 * and receipts; ones already issued keep the details they were issued with.
 */
interface Settings {
  businessName: string; address: string; registrationLabel: string; registrationNumber: string; email: string; phone: string; website: string;
  logoFileId: string | null; accentColor: string; invoicePrefix: string; receiptPrefix: string; paymentTerms: string; footerNote: string;
  tax: { enabled: boolean; label: string; ratePercent: number }; autoEmailReceipts: boolean;
}

/** Readable on white: the same rule the API uses (3:1 contrast). */
function darkEnough(c: string) {
  if (!/^#[0-9a-f]{6}$/i.test(c)) return false;
  const v = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * v[0]! + 0.7152 * v[1]! + 0.0722 * v[2]! + 0.05) >= 3;
}

export function InvoiceDesign() {
  const [saved, setSaved] = useState<Settings | null>(null);
  const [d, setD] = useState<Settings | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [kind, setKind] = useState<"invoice" | "receipt">("invoice");
  const [html, setHtml] = useState<string | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [logo, setLogo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, say] = useToast();

  useEffect(() => { api<{ settings: Settings }>("GET", "/sales/settings").then((r) => { setSaved(r.settings); setD(r.settings); }, (e: ApiError) => setErr(e.message)); }, []);
  const changes = d && saved ? (Object.keys(d) as (keyof Settings)[]).filter((k) => JSON.stringify(d[k]) !== JSON.stringify(saved[k])) : [];
  const draft = d && changes.length ? Object.fromEntries(changes.map((k) => [k, d[k]])) : {};
  const draftKey = JSON.stringify(draft);
  // The preview follows the form (shortly after typing stops).
  useEffect(() => {
    if (!d) return;
    let live = true;
    const t = setTimeout(() => {
      apiHtml("/sales/settings/sample", { kind, settings: JSON.parse(draftKey) }).then((h) => { if (live) { setHtml(h); setPreviewErr(null); } }, (e: ApiError) => live && setPreviewErr(e.message));
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [draftKey, kind, !!d]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!d?.logoFileId) { setLogo(null); return; }
    let url: string | null = null;
    fileUrl(`/v1/files/${d.logoFileId}`).then((u) => { url = u; setLogo(u); }, () => setLogo(null));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [d?.logoFileId]);

  if (err) return <Notice kind="error" title="Invoice design didn't load">{err}</Notice>;
  if (!d || !saved) return <p className="loading">Loading…</p>;
  const set = (p: Partial<Settings>) => setD({ ...d, ...p });
  const colourOk = darkEnough(d.accentColor);
  const chooseLogo = async (f: File | undefined) => {
    if (!f) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(f.type)) { say("Logos need to be JPG, PNG or WebP."); return; }
    if (f.size > 2 * 1024 * 1024) { say("That logo is too big. The limit is 2 MB."); return; }
    try { set({ logoFileId: (await upload(f, "email_image")).id }); } catch (e) { say((e as ApiError).message); }
  };
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ settings: Settings }>("PATCH", "/sales/settings", draft);
      setSaved(r.settings); setD(r.settings);
      say("Saved. New invoices and receipts use this design.");
    } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  const text = (k: keyof Settings, label: string, opts: { max: number; placeholder?: string; type?: string } = { max: 120 }) => (
    <label className="fld">{label}<input aria-label={label} type={opts.type ?? "text"} maxLength={opts.max} placeholder={opts.placeholder} value={String(d[k] ?? "")} onChange={(e) => set({ [k]: e.target.value } as Partial<Settings>)} /></label>
  );

  return (
    <div className="ivdesign">
      <form className="card ivform" aria-label="Invoice design" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <h2>Your details</h2>
        {text("businessName", "Business name")}
        <label className="fld">Address<textarea aria-label="Address" rows={3} maxLength={300} value={d.address} onChange={(e) => set({ address: e.target.value })} /></label>
        <div className="formgrid">
          {text("registrationLabel", "Registration label", { max: 30, placeholder: "e.g. UEN, GST Reg. No." })}
          {text("registrationNumber", "Registration number", { max: 40 })}
          {text("email", "Email", { max: 200, type: "email" })}
          {text("phone", "Phone", { max: 40 })}
        </div>
        {text("website", "Website", { max: 200, placeholder: "https://" })}

        <h2>Look</h2>
        <div className="fld"><span>Logo</span>
          <div className="row">
            {logo ? <img className="ivlogo" src={logo} alt="" /> : <span className="muted">None: your business name is shown instead.</span>}
            <label className="btn">{d.logoFileId ? "Change" : "Upload logo"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void chooseLogo(e.target.files?.[0])} /></label>
            {d.logoFileId && <button type="button" className="btn ghost sm" onClick={() => set({ logoFileId: null })}>Remove</button>}
          </div>
          <span className="hint">JPG, PNG or WebP, up to 2 MB. A wide logo on a white or clear background works best.</span>
        </div>
        <div className="fld"><span>Accent colour</span>
          <span className="row">
            <input type="color" aria-label="Pick a colour" value={/^#[0-9a-f]{6}$/i.test(d.accentColor) ? d.accentColor : "#0C6156"} onChange={(e) => set({ accentColor: e.target.value.toUpperCase() })} style={{ width: 44, height: 36, padding: 2 }} />
            <input aria-label="Accent colour code" maxLength={7} style={{ maxWidth: 110 }} value={d.accentColor} onChange={(e) => set({ accentColor: e.target.value.trim() })} />
          </span>
          {!colourOk && <span className="hint warntext">Pick a darker colour, so text in it stays readable on white paper.</span>}
        </div>

        <h2>Numbers, tax and wording</h2>
        <div className="formgrid">
          <label className="fld">Invoice numbers start with<input aria-label="Invoice numbers start with" maxLength={8} value={d.invoicePrefix} onChange={(e) => set({ invoicePrefix: e.target.value.toUpperCase() })} /></label>
          <label className="fld">Receipt numbers start with<input aria-label="Receipt numbers start with" maxLength={8} value={d.receiptPrefix} onChange={(e) => set({ receiptPrefix: e.target.value.toUpperCase() })} /></label>
        </div>
        <span className="hint">Capital letters, numbers and dashes, up to 8. Numbers carry on and are never reused.</span>
        <label className="check"><input type="checkbox" checked={d.tax.enabled} onChange={(e) => set({ tax: { ...d.tax, enabled: e.target.checked } })} /> Prices include a sales tax (e.g. GST or SST)</label>
        {d.tax.enabled && <>
          <div className="formgrid">
            <label className="fld">Tax name<input aria-label="Tax name" maxLength={20} value={d.tax.label} onChange={(e) => set({ tax: { ...d.tax, label: e.target.value } })} /></label>
            <label className="fld">Rate (%)<input aria-label="Rate (%)" type="number" min={0} max={30} step={0.1} value={d.tax.ratePercent} onChange={(e) => set({ tax: { ...d.tax, ratePercent: Math.min(30, Math.max(0, Number(e.target.value) || 0)) } })} /></label>
          </div>
          <span className="hint">Invoices show how much of each price is tax. Prices themselves don't change.</span>
        </>}
        <label className="fld"><span>How to pay <span className="hint">(on unpaid invoices)</span></span><textarea aria-label="How to pay" rows={2} maxLength={300} value={d.paymentTerms} onChange={(e) => set({ paymentTerms: e.target.value })} placeholder="e.g. Pay at the front desk before your first class." /></label>
        <label className="fld">Note at the bottom<textarea aria-label="Note at the bottom" rows={2} maxLength={500} value={d.footerNote} onChange={(e) => set({ footerNote: e.target.value })} placeholder="e.g. Thank you! Packages can't be exchanged for cash." /></label>
        <label className="check"><input type="checkbox" checked={d.autoEmailReceipts} onChange={(e) => set({ autoEmailReceipts: e.target.checked })} /> Email receipts automatically when a sale is paid</label>
        <div className="row">
          <button type="submit" className="btn primary" disabled={busy || !changes.length || !colourOk}>Save</button>
          <button type="button" className="btn ghost" disabled={!changes.length} onClick={() => setD(saved)}>Undo changes</button>
          {changes.length > 0 && <span className="muted">Not saved yet</span>}
        </div>
      </form>
      <section className="ivprev" aria-label="Preview">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>Preview</h2>
          <div className="seg" role="group" aria-label="Show">
            <button type="button" aria-pressed={kind === "invoice"} onClick={() => setKind("invoice")}>Invoice</button>
            <button type="button" aria-pressed={kind === "receipt"} onClick={() => setKind("receipt")}>Receipt</button>
          </div>
        </div>
        {previewErr && <Notice kind="warn">{previewErr}</Notice>}
        {html ? <iframe className="docframe" title={`Sample ${kind}`} srcDoc={html} /> : <span className="muted">Loading…</span>}
        <span className="hint">Changes apply to new invoices and receipts. Ones already issued keep the details they were issued with.</span>
      </section>
      {toast}
    </div>
  );
}
