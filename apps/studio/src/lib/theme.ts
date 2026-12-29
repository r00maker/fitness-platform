/**
 * Light, dark, or the device's own setting (Preferences, Appearance). Saved to the person's
 * account so it's the same on every device, and kept here too so the right colours show at once.
 */
export type Theme = "system" | "light" | "dark";
const KEY = "skedoo.theme";

export function applyTheme(t: Theme) {
  const root = document.documentElement;
  if (t === "system") delete root.dataset.theme;
  else root.dataset.theme = t;
  try { localStorage.setItem(KEY, t); } catch { /* storage off */ }
}

/** The last choice on this device (before the account says otherwise). */
export function storedTheme(): Theme {
  try { const t = localStorage.getItem(KEY); return t === "light" || t === "dark" ? t : "system"; } catch { return "system"; }
}
