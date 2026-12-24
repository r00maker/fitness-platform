import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api, upload, type ApiError } from "../lib/api";
import { Notice, useToast } from "../components/ui";
import { useConfirm } from "../components/Confirm";
import { Modal } from "../components/Modal";

/**
 * Shop (owners and admins), as in the preview: studio merch, drinks and mats clients buy in the app
 * and collect at the desk, and gift cards. Clients only see a Shop when there's something in it.
 *  - Products: name, price, photo, category, sizes or colours each with its own stock (or one
 *    stock count, or not tracked), on sale or not. Removing one keeps past orders as they were.
 *  - Gift cards: on or off, the amounts (and a custom range), how long they last, how long a card
 *    can wait to be given, the designs clients choose from, and every card sold.
 * Orders are handed over under Pickups.
 */
interface Option { name: string; stock: number | null; soldOut?: boolean }
interface Product { id: string; name: string; description: string; price: string; priceCents: number; photoUrl: string | null; category: string; options: Option[]; stock: number | null; onSale: boolean; soldOut: boolean }

export function Shop() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "gift-cards" ? "gift-cards" : "products";
  return (
    <>
      <div className="pagehead">
        <div>
          <h1>Shop</h1>
          <p className="muted">Things clients buy in the app and collect at the desk, and gift cards. Hand orders over under Pickups.</p>
        </div>
      </div>
      <div className="seg" role="group" aria-label="Shop" style={{ alignSelf: "flex-start" }}>
        <button type="button" aria-pressed={tab === "products"} onClick={() => setParams({})}>Products</button>
        <button type="button" aria-pressed={tab === "gift-cards"} onClick={() => setParams({ tab: "gift-cards" })}>Gift cards</button>
      </div>
      {tab === "products" ? <Products /> : <GiftCards />}
    </>
  );
}

function Products() {
  const [list, setList] = useState<Product[] | null>(null);
  const [currency, setCurrency] = useState("SGD");
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ p?: Product } | null>(null);
  const [toast, say] = useToast();
  const act = useConfirm();
  const load = useCallback(() => {
    api<{ products: Product[] }>("GET", "/shop/products").then((r) => { setList(r.products); setErr(null); }, (e: ApiError) => setErr(e.message));
    api<{ currency: string }>("GET", "/settings").then((s) => setCurrency(s.currency), () => {});
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <Notice kind="error" title="Products didn't load">{err}</Notice>;
  if (!list) return <p className="loading">Loading…</p>;
  const stockText = (p: Product) => p.options.length
    ? p.options.map((o) => `${o.name}: ${o.stock === null ? "not tracked" : o.stock}`).join(" · ")
    : p.stock === null ? "Stock not tracked" : `${p.stock} in stock`;
  const groups = [...new Set(list.map((p) => p.category || ""))].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
  return (
    <>
      <div className="row" style={{ justifyContent: "flex-end" }}><button type="button" className="btn primary" onClick={() => setEdit({})}>+ New product</button></div>
      {act.node}
      {groups.map((g) => (
        <section key={g || "none"} className="catsec" aria-label={g || "Other"}>
          {groups.length > 1 && <h2>{g || "Other"}</h2>}
          <div className="pkggrid">
            {list.filter((p) => (p.category || "") === g).map((p) => (
              <article key={p.id} className="card pkgcard" aria-label={p.name}>
                {p.photoUrl && <img className="prodphoto" src={p.photoUrl} alt="" />}
                <div className="top">
                  <b>{p.name}</b>
                  <span className={`tag ${p.onSale ? (p.soldOut ? "warn" : "ok") : ""}`}>{!p.onSale ? "Not on sale" : p.soldOut ? "Sold out" : "On sale"}</span>
                  <span className="price">{p.price}</span>
                </div>
                {p.description && <span className="desc">{p.description}</span>}
                <span className="muted">{stockText(p)}</span>
                <div className="row">
                  <button type="button" className="btn sm" onClick={() => setEdit({ p })}>Edit</button>
                  <button type="button" className="btn ghost sm" disabled={act.busy} onClick={() => void act.run(() => api("PATCH", `/shop/products/${p.id}`, { onSale: !p.onSale }), () => { say(p.onSale ? `${p.name} is off sale.` : `${p.name} is on sale.`); load(); })}>{p.onSale ? "Take off sale" : "Put on sale"}</button>
                  <button type="button" className="btn ghost sm danger" disabled={act.busy} onClick={() => void act.run(() => api("DELETE", `/shop/products/${p.id}`), () => { say(`${p.name} is removed. Past orders keep their details.`); load(); })}>Remove</button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ))}
      {!list.length && <div className="card"><span className="muted">Nothing in the shop yet. Add a product, like grip socks or a water bottle, and clients see a Shop in the app.</span></div>}
      {edit && <ProductForm p={edit.p} currency={currency} categories={groups.filter(Boolean)} onClose={() => setEdit(null)} onDone={(m) => { setEdit(null); say(m); load(); }} />}
      {toast}
    </>
  );
}

function ProductForm({ p, currency, categories, onClose, onDone }: { p?: Product; currency: string; categories: string[]; onClose(): void; onDone(m: string): void }) {
  const [name, setName] = useState(p?.name ?? "");
  const [description, setDescription] = useState(p?.description ?? "");
  const [price, setPrice] = useState(p ? (p.priceCents / 100).toFixed(2) : "");
  const [category, setCategory] = useState(p?.category ?? "");
  const [photo, setPhoto] = useState<{ id: string | null; url: string | null }>({ id: null, url: p?.photoUrl ?? null });
  const [photoChanged, setPhotoChanged] = useState(false);
  const [hasOptions, setHasOptions] = useState(!!p?.options.length);
  const [options, setOptions] = useState<{ name: string; stock: string }[]>(p?.options.length ? p.options.map((o) => ({ name: o.name, stock: o.stock === null ? "" : String(o.stock) })) : [{ name: "S", stock: "" }, { name: "M", stock: "" }, { name: "L", stock: "" }]);
  const [stock, setStock] = useState(p?.stock === null || p?.stock === undefined ? "" : String(p.stock));
  const [onSale, setOnSale] = useState(p?.onSale ?? true);
  const [problem, setProblem] = useState<string | null>(null);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const confirm = useConfirm();
  const num = (v: string) => (v.trim() === "" ? null : Math.max(0, Math.floor(Number(v) || 0)));
  const choosePhoto = async (f: File | undefined) => {
    if (!f) return;
    setBusyPhoto(true); setProblem(null);
    try { const r = await upload(f, "email_image"); setPhoto({ id: r.id, url: r.publicUrl ?? r.url }); setPhotoChanged(true); }
    catch (e) { setProblem((e as ApiError).message); } finally { setBusyPhoto(false); }
  };
  const save = () => {
    const cents = Math.round(Number(price || 0) * 100);
    if (!name.trim()) { setProblem("Give it a name."); return; }
    if (!(cents > 0)) { setProblem("Set a price."); return; }
    const opts = hasOptions ? options.filter((o) => o.name.trim()).map((o) => ({ name: o.name.trim(), stock: num(o.stock) })) : [];
    if (hasOptions && !opts.length) { setProblem("Add at least one size or colour, or switch them off."); return; }
    setProblem(null);
    const body = { name: name.trim(), description: description.trim(), priceCents: cents, category: category.trim(), options: opts, stock: hasOptions ? null : num(stock), onSale, ...(photoChanged || !p ? { photoFileId: photo.id } : {}) };
    void confirm.run(() => api(p ? "PATCH" : "POST", p ? `/shop/products/${p.id}` : "/shop/products", body), () => onDone(p ? `${name.trim()} saved.` : `${name.trim()} is ${onSale ? "in the shop" : "added (not on sale yet)"}.`));
  };
  return (
    <Modal title={p ? `Edit ${p.name}` : "New product"} wide onClose={onClose} onSubmit={save} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
      <button type="submit" className="btn primary" disabled={confirm.busy || busyPhoto}>{p ? "Save" : "Add product"}</button>
    </>}>
      <div className="formgrid">
        <label className="fld">Name<input aria-label="Name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Grip socks" /></label>
        <label className="fld">Price ({currency})<input aria-label="Price" type="number" inputMode="decimal" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label className="fld full"><span>Description <span className="hint">(optional)</span></span><textarea aria-label="Description" rows={2} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="fld"><span>Category <span className="hint">(optional)</span></span><input aria-label="Category" list="prodcats" maxLength={40} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Apparel" /><datalist id="prodcats">{categories.map((c) => <option key={c} value={c} />)}</datalist></label>
        <div className="fld"><span>Photo <span className="hint">(optional)</span></span>
          <span className="row">
            {photo.url && <img className="pkphoto" src={photo.url} alt="" />}
            <label className="btn">{busyPhoto ? "Uploading…" : photo.url ? "Change photo" : "Upload a photo"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void choosePhoto(e.target.files?.[0])} /></label>
            {photo.url && <button type="button" className="btn ghost sm" onClick={() => { setPhoto({ id: null, url: null }); setPhotoChanged(true); }}>Remove</button>}
          </span>
        </div>
      </div>
      <label className="check"><input type="checkbox" checked={hasOptions} onChange={(e) => setHasOptions(e.target.checked)} /> It comes in sizes or colours</label>
      {hasOptions ? (
        <div className="fld"><span>Sizes or colours, and how many of each <span className="hint">Leave the number empty to not track stock.</span></span>
          {options.map((o, i) => (
            <span key={i} className="row">
              <input aria-label={`Option ${i + 1}`} maxLength={40} style={{ flex: "1 1 140px" }} value={o.name} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <input aria-label={`Option ${i + 1} stock`} type="number" min={0} placeholder="Not tracked" style={{ width: 120 }} value={o.stock} onChange={(e) => setOptions(options.map((x, j) => (j === i ? { ...x, stock: e.target.value } : x)))} />
              {options.length > 1 && <button type="button" className="btn ghost sm" onClick={() => setOptions(options.filter((_, j) => j !== i))}>Remove</button>}
            </span>
          ))}
          {options.length < 20 && <span><button type="button" className="btn sm" onClick={() => setOptions([...options, { name: "", stock: "" }])}>+ Add a size or colour</button></span>}
        </div>
      ) : (
        <label className="fld"><span>In stock <span className="hint">Leave empty to not track stock.</span></span><input aria-label="In stock" type="number" min={0} placeholder="Not tracked" style={{ maxWidth: 160 }} value={stock} onChange={(e) => setStock(e.target.value)} /></label>
      )}
      <label className="check"><input type="checkbox" checked={onSale} onChange={(e) => setOnSale(e.target.checked)} /> On sale: clients can buy it in the app</label>
      {problem && <Notice kind="error">{problem}</Notice>}
      {confirm.node}
    </Modal>
  );
}

interface GiftSettings {
  giftCardsEnabled: boolean; giftCardAmounts: number[]; giftCardCustomMinCents: number | null; giftCardCustomMaxCents: number | null; giftCardValidityDays: number; giftCardGiveWithinDays: number;
  designs: { id: string; name: string; imageUrl: string; active: boolean }[];
}
interface Card { id: string; code: string; amount: string; status: string; buyer: string; recipient: string | null; createdAt: string }
const CARD_STATUS: Record<string, string> = { pending_payment: "Waiting for payment", unsent: "Not given yet", given: "Given", kept: "Kept as credit", cancelled: "Cancelled" };

function GiftCards() {
  const [s, setS] = useState<GiftSettings | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [currency, setCurrency] = useState("SGD");
  const [err, setErr] = useState<string | null>(null);
  const [amounts, setAmounts] = useState("");
  const [custom, setCustom] = useState(false);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const [validity, setValidity] = useState("");
  const [giveWithin, setGiveWithin] = useState("");
  const [busy, setBusy] = useState(false);
  const [designName, setDesignName] = useState("");
  const [toast, say] = useToast();
  const load = useCallback(() => {
    Promise.all([api<GiftSettings>("GET", "/gift-cards/settings"), api<Card[]>("GET", "/gift-cards"), api<{ currency: string }>("GET", "/settings")]).then(([g, c, st]) => {
      setS(g); setCards(c); setCurrency(st.currency); setErr(null);
      setAmounts(g.giftCardAmounts.map((a) => String(a / 100)).join(", "));
      setCustom(g.giftCardCustomMinCents !== null);
      setMin(g.giftCardCustomMinCents !== null ? String(g.giftCardCustomMinCents / 100) : "20");
      setMax(g.giftCardCustomMaxCents !== null ? String(g.giftCardCustomMaxCents / 100) : "500");
      setValidity(String(g.giftCardValidityDays)); setGiveWithin(String(g.giftCardGiveWithinDays));
    }, (e: ApiError) => setErr(e.message));
  }, []);
  useEffect(() => { load(); }, [load]);
  if (err) return <Notice kind="error" title="Gift cards didn't load">{err}</Notice>;
  if (!s) return <p className="loading">Loading…</p>;
  const patch = async (body: Record<string, unknown>, msg: string) => {
    setBusy(true);
    try { await api("PATCH", "/gift-cards/settings", body); say(msg); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  const saveSettings = () => {
    const list = amounts.split(/[,\s]+/).map((x) => Math.round(Number(x) * 100)).filter((n) => n >= 100);
    void patch({
      giftCardAmounts: [...new Set(list)].sort((a, b) => a - b).slice(0, 8),
      giftCardCustomMinCents: custom ? Math.round(Number(min) * 100) : null,
      giftCardCustomMaxCents: custom ? Math.round(Number(max) * 100) : null,
      giftCardValidityDays: Number(validity) || 365,
      giftCardGiveWithinDays: Number(giveWithin) || 60,
    }, "Gift card settings saved.");
  };
  const addDesign = async (f: File | undefined) => {
    if (!f) return;
    if (!designName.trim()) { say("Give the design a name first, e.g. Birthday."); return; }
    setBusy(true);
    try {
      const up = await upload(f, "gift_card_design");
      await api("POST", "/gift-cards/designs", { name: designName.trim(), fileId: up.id });
      setDesignName(""); say("Design added."); load();
    } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  const toggleDesign = async (d: GiftSettings["designs"][number]) => {
    setBusy(true);
    try { await api("PATCH", `/gift-cards/designs/${d.id}`, { active: !d.active }); say(d.active ? `${d.name} is hidden from clients.` : `${d.name} is shown to clients.`); load(); } catch (e) { say((e as ApiError).message); } finally { setBusy(false); }
  };
  return (
    <>
      <section className="card" aria-label="Gift cards">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><h2>Gift cards</h2><span className="muted">Studio credit clients buy for themselves or someone else, for anything in your online store.</span></div>
          <label className="switch"><input type="checkbox" aria-label="Sell gift cards" checked={s.giftCardsEnabled} disabled={busy} onChange={(e) => void patch({ giftCardsEnabled: e.target.checked }, e.target.checked ? "Gift cards are on sale in the app." : "Gift cards are off. Cards already sold still work.")} /><span>{s.giftCardsEnabled ? "On sale" : "Off"}</span></label>
        </div>
        <div className="formgrid">
          <label className="fld full"><span>Amounts ({currency}) <span className="hint">Up to 8, separated by commas, e.g. 50, 100, 200.</span></span><input aria-label="Amounts" value={amounts} onChange={(e) => setAmounts(e.target.value)} /></label>
          <div className="fld full">
            <label className="check"><input type="checkbox" checked={custom} onChange={(e) => setCustom(e.target.checked)} /> Let clients choose their own amount</label>
            {custom && <span className="row"><span className="muted">From</span><input aria-label="Lowest custom amount" type="number" min={1} style={{ width: 100 }} value={min} onChange={(e) => setMin(e.target.value)} /><span className="muted">to</span><input aria-label="Highest custom amount" type="number" min={1} style={{ width: 100 }} value={max} onChange={(e) => setMax(e.target.value)} /><span className="muted">{currency}</span></span>}
          </div>
          <label className="fld">Valid for (days)<input aria-label="Valid for (days)" type="number" min={30} max={3650} value={validity} onChange={(e) => setValidity(e.target.value)} /><span className="hint">From when they're given.</span></label>
          <label className="fld">Can wait to be given (days)<input aria-label="Can wait to be given (days)" type="number" min={1} max={365} value={giveWithin} onChange={(e) => setGiveWithin(e.target.value)} /><span className="hint">After that, they become the buyer's own credit.</span></label>
        </div>
        <span><button type="button" className="btn primary" disabled={busy} onClick={saveSettings}>Save</button></span>
      </section>
      <section className="card" aria-label="Designs">
        <h2>Designs</h2>
        <span className="hint">Clients pick one when they buy. At least one is needed before gift cards go on sale.</span>
        <div className="designs">
          {s.designs.map((d) => (
            <figure key={d.id} className={`design${d.active ? "" : " off"}`}>
              <img src={d.imageUrl} alt="" />
              <figcaption><b>{d.name}</b>{!d.active && <span className="muted"> · hidden</span>}<button type="button" className="btn ghost sm" disabled={busy} onClick={() => void toggleDesign(d)}>{d.active ? "Hide" : "Show"}</button></figcaption>
            </figure>
          ))}
        </div>
        <span className="row">
          <input aria-label="New design name" maxLength={60} value={designName} onChange={(e) => setDesignName(e.target.value)} placeholder="Name, e.g. Birthday" style={{ flex: "1 1 180px", maxWidth: 260 }} />
          <label className="btn">{busy ? "Uploading…" : "Upload a design"}<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void addDesign(e.target.files?.[0])} /></label>
        </span>
      </section>
      <section className="card" aria-label="Gift cards sold">
        <h2>Gift cards sold</h2>
        <div className="tblwrap">
          <table className="tbl cards">
            <thead><tr><th>Code</th><th className="num">Amount</th><th>Bought by</th><th>For</th><th>Status</th><th>When</th></tr></thead>
            <tbody>
              {cards.map((c) => <tr key={c.id}><td><b>{c.code}</b></td><td className="num" data-label="Amount">{c.amount}</td><td data-label="Bought by">{c.buyer}</td><td data-label="For">{c.recipient ?? <span className="muted">–</span>}</td><td><span className="tag">{CARD_STATUS[c.status] ?? c.status}</span></td><td className="nowrap" data-label="When">{new Date(c.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td></tr>)}
              {!cards.length && <tr><td colSpan={6} className="empty">No gift cards sold yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
      {toast}
    </>
  );
}
