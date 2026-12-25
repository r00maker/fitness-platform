import { useEffect, useState } from "react";

/** What one reward is: used by referrals (and journeys and loyalty, which reuse the same shape). */
export type Reward =
  | { type: "credit"; amountCents: number; validDays: number }
  | { type: "free_classes"; classes: number; validDays: number }
  | { type: "discount"; percent?: number | null; amountCents?: number | null; validDays: number };

export const REWARD_LABELS: Record<Reward["type"], string> = { credit: "Studio credit", free_classes: "Free classes", discount: "One-time discount" };

export const fmtMoney = (cents: number, currency: string) => `${currency} ${(cents / 100).toFixed(2)}`;

export function describeReward(r: Reward, currency: string) {
  if (r.type === "credit") return `${fmtMoney(r.amountCents, currency)} studio credit, valid for ${r.validDays} days`;
  if (r.type === "free_classes") return `${r.classes} free ${r.classes === 1 ? "class" : "classes"}, valid for ${r.validDays} days`;
  return `${r.percent ? `${r.percent}%` : fmtMoney(r.amountCents ?? 0, currency)} off one purchase, used within ${r.validDays} days`;
}

/** Number input that keeps what's typed (empty while editing) and reports numbers. */
export function NumberField({ label, value, onChange, min = 0, step = 1, suffix, aria }: { label: string; value: number | null; onChange(v: number | null): void; min?: number; step?: number; suffix?: string; aria?: string }) {
  const [text, setText] = useState(value === null ? "" : String(value));
  useEffect(() => { if ((value === null && text !== "") || (value !== null && Number(text) !== value)) setText(value === null ? "" : String(value)); }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="fld">{label}
      <span className="row" style={{ alignItems: "center", flexWrap: "nowrap" }}>
        <input type="number" inputMode="decimal" aria-label={aria ?? label} min={min} step={step} value={text} style={{ flex: "1 1 auto", minWidth: 0, maxWidth: 160 }} onChange={(e) => { setText(e.target.value); onChange(e.target.value === "" ? null : Number(e.target.value)); }} />
        {suffix && <span className="muted" style={{ fontWeight: 400, whiteSpace: "nowrap" }}>{suffix}</span>}
      </span>
    </label>
  );
}

/** Choose what someone gets: studio credit, free classes, or a one-time discount. */
export function RewardFields({ value, onChange, currency, prefix }: { value: Reward; onChange(r: Reward): void; currency: string; prefix: string }) {
  const set = (patch: Partial<Reward>) => onChange({ ...value, ...patch } as Reward);
  return (
    <div className="formgrid">
      <label className="fld">{prefix}<select aria-label={prefix} value={value.type} onChange={(e) => {
        const t = e.target.value as Reward["type"];
        onChange(t === "credit" ? { type: "credit", amountCents: 1000, validDays: 90 } : t === "free_classes" ? { type: "free_classes", classes: 1, validDays: 60 } : { type: "discount", percent: 10, amountCents: null, validDays: 60 });
      }}>{Object.entries(REWARD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      {value.type === "credit" && <NumberField label={`Amount (${currency})`} aria={`${prefix}: amount`} value={value.amountCents / 100} step={0.5} onChange={(v) => set({ amountCents: Math.round((v ?? 0) * 100) })} />}
      {value.type === "free_classes" && <NumberField label="Classes" aria={`${prefix}: classes`} value={value.classes} min={1} onChange={(v) => set({ classes: v ?? 1 })} />}
      {value.type === "discount" && <>
        <label className="fld">Off<select aria-label={`${prefix}: off`} value={value.percent ? "percent" : "amount"} onChange={(e) => set(e.target.value === "percent" ? { percent: 10, amountCents: null } : { percent: null, amountCents: 1000 })}><option value="percent">A percentage</option><option value="amount">An amount</option></select></label>
        {value.percent ? <NumberField label="Percent" aria={`${prefix}: percent`} value={value.percent} min={1} suffix="%" onChange={(v) => set({ percent: v ?? 1 })} />
          : <NumberField label={`Amount (${currency})`} aria={`${prefix}: amount`} value={(value.amountCents ?? 0) / 100} step={0.5} onChange={(v) => set({ amountCents: Math.round((v ?? 0) * 100) })} />}
      </>}
      <NumberField label={value.type === "discount" ? "Use within" : "Valid for"} aria={`${prefix}: days`} value={value.validDays} min={1} suffix="days" onChange={(v) => set({ validDays: v ?? 1 })} />
    </div>
  );
}

/** Ask before something can't be undone, inline (the same look as the API's questions). */
export function AskFirst({ title, children, yes, onYes, onNo, busy }: { title: string; children: React.ReactNode; yes: string; onYes(): void; onNo(): void; busy?: boolean }) {
  return (
    <div className="notice warn" role="alertdialog" aria-label={title} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <b>{title}</b><span>{children}</span>
      <span className="row"><button type="button" className="btn danger sm" disabled={busy} onClick={onYes}>{yes}</button><button type="button" className="btn ghost sm" onClick={onNo}>Keep it</button></span>
    </div>
  );
}
