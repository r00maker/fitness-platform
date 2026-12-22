import { useCallback, useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { plural } from "../lib/format";
import { Notice } from "./ui";
import { Modal } from "./Modal";

/**
 * Categories: the groups on the buying page, in order, and which packages are in each (and their
 * order), all in one window as in the preview. Each change is saved as it's made. A package sits in
 * one category at a time; removing a category keeps its packages, under "No category".
 */
interface CatPackage { id: string; name: string; onSale: boolean; archived: boolean }
interface Cat { id: string; name: string; description: string | null; packages: CatPackage[] }
interface PlanLite { id: string; name: string; onSale: boolean; categoryId: string | null }

export function PackageCategories({ focus, onClose }: { focus?: string | null; onClose(): void }) {
  const [cats, setCats] = useState<Cat[] | null>(null);
  const [plans, setPlans] = useState<PlanLite[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [said, setSaid] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [c, p] = await Promise.all([api<Cat[]>("GET", "/package-categories"), api<PlanLite[]>("GET", "/package-plans")]);
    setCats(c); setPlans(p);
  }, []);
  useEffect(() => { load().catch((e: ApiError) => setErr(e.message)); }, [load]);
  useEffect(() => {
    if (focus && cats) document.getElementById(`cat-${focus}`)?.scrollIntoView({ block: "start" });
  }, [focus, cats]);

  /** Run a change, then reload what's shown. */
  const act = async (run: () => Promise<unknown>, msg?: string) => {
    setBusy(true); setErr(null);
    try { await run(); await load(); setSaid(msg ?? null); } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const done = <button type="button" className="btn primary" onClick={onClose}>Done</button>;
  if (!cats) return <Modal title="Categories" onClose={onClose} onSubmit={() => {}} footer={done}>{err ? <Notice kind="error">{err}</Notice> : <span className="muted">Loading…</span>}</Modal>;

  const live = (c: Cat) => c.packages.filter((p) => !p.archived);
  /** A category's packages in a new order; archived ones stay in it, at the end. */
  const setList = (c: Cat, ids: string[]) => api("PUT", `/package-categories/${c.id}/packages`, { planIds: [...ids, ...c.packages.filter((p) => p.archived).map((p) => p.id)] });
  const loose = plans.filter((p) => !p.categoryId || !cats.some((c) => c.id === p.categoryId));
  const whereIs = (id: string) => cats.find((c) => c.packages.some((p) => p.id === id))?.name ?? "No category";
  const moveCat = (i: number, dir: number) => {
    const ids = cats.map((c) => c.id);
    [ids[i], ids[i + dir]] = [ids[i + dir]!, ids[i]!];
    void act(() => api("PUT", "/package-categories/order", { ids }));
  };
  const movePkg = (c: Cat, j: number, dir: number) => {
    const ids = live(c).map((p) => p.id);
    [ids[j], ids[j + dir]] = [ids[j + dir]!, ids[j]!];
    void act(() => setList(c, ids));
  };
  const addTo = (c: Cat, planId: string) => {
    const from = cats.find((x) => x.packages.some((p) => p.id === planId));
    void act(async () => {
      if (from && from.id !== c.id) await setList(from, live(from).map((p) => p.id).filter((id) => id !== planId));
      await setList(c, [...live(c).map((p) => p.id), planId]);
    });
  };
  const rename = (c: Cat, patch: { name?: string; description?: string | null }) => {
    if (patch.name !== undefined && (!patch.name.trim() || patch.name.trim() === c.name)) return;
    if (patch.description !== undefined && (patch.description ?? "") === (c.description ?? "")) return;
    void act(() => api("PATCH", `/package-categories/${c.id}`, patch), "Saved.");
  };
  const add = () => {
    if (!name.trim()) { setErr("Give the category a name."); return; }
    void act(async () => { await api("POST", "/package-categories", { name: name.trim(), description: desc.trim() || null }); setName(""); setDesc(""); }, `Added “${name.trim()}”.`);
  };

  return (
    // Changes save as they're made, so Enter doesn't close it (except in the new category's name, where it adds it).
    <Modal title="Categories" wide onClose={onClose} onSubmit={() => {}} footer={done}>
      <span className="hint">The groups on the buying page, in this order. A package can be in one category at a time; removing a category keeps its packages.</span>
      {cats.map((c, i) => (
        <section key={c.id} id={`cat-${c.id}`} className={`catbox${focus === c.id ? " flash" : ""}`} aria-label={c.name}>
          <div className="cbhead">
            <input aria-label="Category name" defaultValue={c.name} maxLength={60} onBlur={(e) => rename(c, { name: e.target.value })} />
            <button type="button" className="iconbtn" aria-label={`Move ${c.name} up`} disabled={busy || i === 0} onClick={() => moveCat(i, -1)}>↑</button>
            <button type="button" className="iconbtn" aria-label={`Move ${c.name} down`} disabled={busy || i === cats.length - 1} onClick={() => moveCat(i, 1)}>↓</button>
            <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void act(() => api("DELETE", `/package-categories/${c.id}`), `Removed “${c.name}”.${live(c).length ? ` ${plural(live(c).length, "package")} moved to No category.` : ""}`)}>Remove</button>
          </div>
          <textarea aria-label={`Description for ${c.name}`} rows={2} maxLength={300} defaultValue={c.description ?? ""} placeholder="Description (optional): a line clients see under the name" onBlur={(e) => rename(c, { description: e.target.value.trim() || null })} />
          <ul className="cblist" aria-label={`Packages in ${c.name}`}>
            {live(c).map((p, j, all) => (
              <li key={p.id}>
                <span className="grow"><b>{p.name}</b>{!p.onSale && <span className="muted"> · Not on sale</span>}</span>
                <button type="button" className="iconbtn" aria-label={`Move ${p.name} up`} disabled={busy || j === 0} onClick={() => movePkg(c, j, -1)}>↑</button>
                <button type="button" className="iconbtn" aria-label={`Move ${p.name} down`} disabled={busy || j === all.length - 1} onClick={() => movePkg(c, j, 1)}>↓</button>
                <button type="button" className="btn ghost sm" disabled={busy} onClick={() => void act(() => setList(c, live(c).map((x) => x.id).filter((id) => id !== p.id)))}>Take out</button>
              </li>
            ))}
            {!live(c).length && <li className="muted">No packages yet. Add one below.</li>}
          </ul>
          {plans.some((p) => !live(c).some((x) => x.id === p.id)) && (
            <select aria-label={`Add a package to ${c.name}`} value="" disabled={busy} onChange={(e) => e.target.value && addTo(c, e.target.value)}>
              <option value="">+ Add a package…</option>
              {plans.filter((p) => !live(c).some((x) => x.id === p.id)).map((p) => <option key={p.id} value={p.id}>{p.name} (now in {whereIs(p.id)})</option>)}
            </select>
          )}
        </section>
      ))}
      {loose.length > 0 && (
        <section className="catbox loose" aria-label="No category">
          <div className="cbhead"><b>No category</b><span className="muted">Shown under “Other” on the buying page.</span></div>
          <ul className="cblist">
            {loose.map((p) => (
              <li key={p.id}>
                <span className="grow"><b>{p.name}</b>{!p.onSale && <span className="muted"> · Not on sale</span>}</span>
                {cats.length > 0 && (
                  <select aria-label={`Move ${p.name} to a category`} value="" disabled={busy} onChange={(e) => { const c = cats.find((x) => x.id === e.target.value); if (c) addTo(c, p.id); }}>
                    <option value="">Move to…</option>
                    {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="catbox add" aria-label="Add a category">
        <b>Add a category</b>
        <input aria-label="New category name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }} placeholder="Name, e.g. Corporate packages" />
        <textarea aria-label="New category description" rows={2} maxLength={300} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Description (optional), e.g. For teams of 5 or more" />
        <span><button type="button" className="btn" disabled={busy} onClick={add}>Add category</button></span>
      </section>
      {err && <Notice kind="error">{err}</Notice>}
      {said && !err && <span className="hint" role="status">{said}</span>}
    </Modal>
  );
}
