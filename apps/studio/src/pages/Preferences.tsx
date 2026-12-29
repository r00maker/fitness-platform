import { useEffect, useState } from "react";
import { api, type ApiError } from "../lib/api";
import { applyTheme, storedTheme, type Theme } from "../lib/theme";
import { useToast } from "../components/ui";

/**
 * Preferences (everyone), as in the preview: personal settings, saved to the person's account so
 * they're the same on their phone and computer. Appearance: match my device, light or dark.
 */
export function Preferences() {
  const [theme, setTheme] = useState<Theme>(storedTheme());
  const [dark, setDark] = useState(() => matchMedia("(prefers-color-scheme: dark)").matches);
  const [toast, say] = useToast();
  useEffect(() => {
    api<{ theme?: Theme }>("GET", "/me").then((u) => { if (u.theme) setTheme(u.theme); }, () => {});
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const on = () => setDark(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const choose = async (t: Theme) => {
    const before = theme;
    setTheme(t); applyTheme(t);
    try { await api("PATCH", "/me/preferences", { theme: t }); say(t === "system" ? "Matching your device." : t === "dark" ? "Dark it is." : "Light it is."); }
    catch (e) { setTheme(before); applyTheme(before); say((e as ApiError).message); }
  };
  const opt = (v: Theme, label: string, mini: string, sub: string) => (
    <button type="button" aria-pressed={theme === v} onClick={() => void choose(v)}>
      <span className={`mini ${mini === "sys" ? "sys" : ""}`} aria-hidden="true"><i className={mini === "d" ? "d" : "l"} /><i /></span>
      <span>{label}<br /><span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>{sub}</span></span>
    </button>
  );
  return (
    <>
      <div className="pagehead"><div><h1>Preferences</h1><p className="muted">Personal settings. Saved to your account, so they're the same on your phone and computer.</p></div></div>
      <section className="card" aria-labelledby="apT" style={{ maxWidth: 720 }}>
        <h2 id="apT">Appearance</h2>
        <div className="themepick" role="group" aria-label="Appearance">
          {opt("system", "Match my device", "sys", `Currently ${dark ? "dark" : "light"}`)}
          {opt("light", "Light", "l", "Always light")}
          {opt("dark", "Dark", "d", "Always dark")}
        </div>
      </section>
      {toast}
    </>
  );
}
