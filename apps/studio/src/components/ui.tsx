import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { ROLE_LABEL, useSession } from "../lib/session";

export function Notice({ kind = "info", title, children }: { kind?: "info" | "ok" | "warn" | "error"; title?: string; children?: ReactNode }) {
  return (
    <div className={`notice ${kind}`} role={kind === "error" ? "alert" : "status"}>
      {title && <b>{title}</b>}
      {children && <span>{children}</span>}
    </div>
  );
}

/** Initials on a colour picked from the name, so the same person always looks the same. */
export function Avatar({ name, size }: { name: string; size?: "xs" }) {
  const h = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % 360;
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  return <span className={`av ${size ?? ""}`} style={{ ["--h" as string]: h }} aria-hidden="true">{initials}</span>;
}

/** A short message at the bottom of the screen. */
export function useToast() {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => { if (!text) return; const t = setTimeout(() => setText(null), 3500); return () => clearTimeout(t); }, [text]);
  const node = text ? <div className="toast" role="status">{text}</div> : null;
  return [node, useCallback((t: string) => setText(t), [])] as const;
}

const I = {
  home: <path d="M4 11.5 12 5l8 6.5V20h-5v-5H9v5H4z" />,
  cal: <><rect x="4" y="5.5" width="16" height="14.5" rx="2" /><path d="M4 10h16M9 3.5v4M15 3.5v4" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  swap: <path d="M7 4 3.5 7.5 7 11M3.5 7.5H17M17 13l3.5 3.5L17 20M20.5 16.5H7" />,
  people: <><circle cx="9" cy="8.5" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M15.5 5.6a3.2 3.2 0 0 1 0 5.8M17.5 14.2A5.5 5.5 0 0 1 20.5 19" /></>,
  receipt: <><path d="M6 3.5h12v17l-2.5-1.5-2 1.5-1.5-1.5-1.5 1.5-2-1.5L6 20.5z" /><path d="M9 8h6M9 11.5h6M9 15h4" /></>,
  shapes: <><circle cx="7.5" cy="7.5" r="3.5" /><rect x="13" y="4" width="7" height="7" rx="1.5" /><path d="M7.5 13.5 11.5 20h-8z" /><rect x="13" y="13" width="7" height="7" rx="3.5" /></>,
  copy: <><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8" /></>,
  pin: <><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z" /><circle cx="12" cy="10" r="2.4" /></>,
  sliders: <path d="M5 4v6M5 14v6M12 4v3M12 11v9M19 4v9M19 17v3M3 10h4M10 7h4M17 13h4" />,
  badge: <><rect x="4" y="5" width="16" height="15" rx="2" /><circle cx="12" cy="11" r="2.6" /><path d="M8 17.5a4 4 0 0 1 8 0M9.5 5V3.5h5V5" /></>,
  wallet: <><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3" /><rect x="4" y="8" width="16" height="11" rx="2" /><circle cx="15.5" cy="13.5" r="1.3" /></>,
  chart: <path d="M4 20h16M7 16v-5M12 16V7M17 16v-8" />,
  flow: <path d="M6 4h4v4H6zM14 16h4v4h-4zM8 8v4a2 2 0 0 0 2 2h6v2" />,
  spark: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" />,
  coin: <><circle cx="12" cy="12" r="8" /><path d="M14.5 9.2c-.5-.8-1.4-1.2-2.5-1.2-1.5 0-2.6.8-2.6 2s1.1 1.6 2.6 2c1.6.4 2.7.9 2.7 2.1 0 1.2-1.2 2-2.7 2-1.2 0-2.2-.5-2.7-1.3M12 6.5v11" /></>,
  bag: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  store: <><path d="M4 9 5.5 4h13L20 9" /><path d="M4 9h16v2a3 3 0 0 1-5.3 1.9A3 3 0 0 1 12 14a3 3 0 0 1-2.7-1.1A3 3 0 0 1 4 11z" /><path d="M5.5 13.5V20h13v-6.5M10 20v-4h4v4" /></>,
  megaphone: <path d="M4 10v4a1 1 0 0 0 1 1h2l5 4V5L7 9H5a1 1 0 0 0-1 1zM16 8.5a4 4 0 0 1 0 7M18.5 6a7.5 7.5 0 0 1 0 12" />,
  chat: <path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-4 3.5V16H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" />,
  pack: <><path d="M4 8.5 12 4l8 4.5v7L12 20l-8-4.5z" /><path d="M4 8.5 12 13l8-4.5M12 13v7" /></>,
  book: <><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a1.5 1.5 0 0 0-1.5-1.5h-5A1.5 1.5 0 0 1 4 16Z" /><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a1.5 1.5 0 0 1 1.5-1.5h5A1.5 1.5 0 0 0 20 16Z" /></>,
};
export const Icon = ({ name }: { name: keyof typeof I }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{I[name]}</svg>;

/** The trial's state, on every page while a studio is on a free trial. */
function TrialBar() {
  const { trial } = useSession();
  if (!trial?.onTrial) return null;
  const ended = trial.state === "ended";
  return (
    <div className={`trialbar ${ended ? "ended" : ""}`} role="status">
      <span><b>{trial.message ?? (ended ? "Your free trial has ended." : `${trial.daysLeft} days left in your free trial.`)}</b>{trial.notIncluded?.length ? <span className="muted"> Not included in the trial: {trial.notIncluded.map((x) => (/^[A-Z][a-z]*(\s|$)/.test(x) ? x[0]!.toLowerCase() + x.slice(1) : x)).join(", ")}.</span> : null}</span>
    </div>
  );
}

/** The menu (left on computers, behind a button on phones), the trial bar, and the page. */
export function Layout({ children }: { children: ReactNode }) {
  const { studio, studios, choose, signOut, email } = useSession();
  const [open, setOpen] = useState(false);
  const where = useLocation();
  useEffect(() => setOpen(false), [where.pathname]);
  if (!studio) return null;
  const inst = studio.role === "instructor";
  const nav = [
    { to: "/", label: inst ? "My day" : "Home", icon: "home" as const, end: true },
    { to: "/schedule", label: inst ? "My schedule" : "Schedule", icon: "cal" as const },
    ...(studio.role !== "front_desk" ? [{ to: "/cover", label: "Cover requests", icon: "swap" as const }] : []),
    ...(studio.role !== "instructor" ? [{ to: "/inbox", label: "Inbox", icon: "chat" as const }, { to: "/tell", label: "Tell clients", icon: "megaphone" as const }, { to: "/pickups", label: "Pickups", icon: "bag" as const }] : []),
  ];
  // As in the preview: Clients, Leads, Sales, Packages and Fees together, for owners and admins.
  const sales = studio.role === "owner" || studio.role === "admin"
    ? [{ to: "/clients", label: "Clients", icon: "people" as const }, { to: "/leads", label: "Leads", icon: "spark" as const }, { to: "/sales", label: "Sales", icon: "receipt" as const }, { to: "/packages", label: "Packages", icon: "pack" as const }, { to: "/shop", label: "Shop", icon: "store" as const }, { to: "/fees", label: "Fees", icon: "coin" as const }]
    : [];
  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <div className="topbar">
        <button type="button" className="iconbtn" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button>
        <span className="mark" aria-hidden="true">{studio.name.slice(0, 1)}</span>
        <b>{studio.name}</b>
        {studio.sample && <span className="tag warn" style={{ marginLeft: "auto" }}>Sample data</span>}
      </div>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <nav className={`side ${open ? "open" : ""}`} aria-label="Main">
        <Link to="/" className="brand" style={{ textDecoration: "none", color: "inherit" }}>
          <span className="mark" aria-hidden="true">{studio.name.slice(0, 1)}</span>
          <span><b>{studio.name}</b><small>{ROLE_LABEL[studio.role]}{studio.sample ? " · Sample data" : ""}</small></span>
        </Link>
        <div className="navgrp">
          <h3>Day to day</h3>
          {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end} className="navitem"><Icon name={n.icon} />{n.label}</NavLink>)}
        </div>
        {sales.length > 0 && (
          <div className="navgrp">
            <h3>Clients &amp; sales</h3>
            {sales.map((n) => <NavLink key={n.to} to={n.to} className="navitem"><Icon name={n.icon} />{n.label}</NavLink>)}
          </div>
        )}
        {sales.length > 0 && (
          <div className="navgrp">
            <h3>Growth</h3>
            <NavLink to="/reports" className="navitem"><Icon name="chart" />Reports</NavLink>
            <NavLink to="/marketing" className="navitem"><Icon name="spark" />Marketing</NavLink>
            <NavLink to="/automations" className="navitem"><Icon name="flow" />Automations</NavLink>
          </div>
        )}
        {sales.length > 0 && (
          <div className="navgrp">
            <h3>Team</h3>
            <NavLink to="/team" className="navitem"><Icon name="badge" />Staff &amp; pay</NavLink>
            <NavLink to="/payroll" className="navitem"><Icon name="wallet" />Payroll</NavLink>
          </div>
        )}
        {sales.length > 0 && (
          <div className="navgrp">
            <h3>Setup</h3>
            <NavLink to="/class-types" className="navitem"><Icon name="shapes" />Class types</NavLink>
            <NavLink to="/templates" className="navitem"><Icon name="copy" />Templates</NavLink>
            <NavLink to="/locations" className="navitem"><Icon name="pin" />Locations &amp; rooms</NavLink>
            <NavLink to="/rules" className="navitem"><Icon name="sliders" />Studio rules</NavLink>
          </div>
        )}
        {(studio.role === "instructor" || studio.role === "front_desk") && (
          <div className="navgrp">
            <h3>Account</h3>
            <NavLink to="/my-pay" className="navitem"><Icon name="wallet" />My pay</NavLink>
          </div>
        )}
        <div className="navgrp">
          <h3>Help</h3>
          <button type="button" className="navitem" style={{ background: "none", textAlign: "left" }} onClick={() => void openHelp()} aria-label="Help centre (opens in a new tab)"><Icon name="book" />Help centre</button>
        </div>
        <p className="muted" style={{ padding: "0 10px", fontSize: 12.5 }}>More pages from the preview are on their way.</p>
        <div className="sidefoot">
          {studios.length > 1 && (
            <label className="field" style={{ fontSize: 12 }}>Studio
              <select value={studio.id} onChange={(e) => choose(e.target.value)}>{studios.map((s) => <option key={s.id} value={s.id}>{s.name}{s.sample ? " (sample data)" : ""}</option>)}</select>
            </label>
          )}
          <span className="muted" style={{ overflowWrap: "anywhere" }}>{email}</span>
          <button type="button" className="btn" onClick={() => void signOut()}>Sign out</button>
        </div>
      </nav>
      <main id="main" className={`main ${where.pathname.startsWith("/schedule") ? "full" : ""}`}>
        <TrialBar />
        {children}
      </main>
    </div>
  );
}

/**
 * The help centre is private to signed-in staff: the API gives a signed 12-hour link (GET /help/link).
 * The tab opens straight away (so the browser doesn't block it), then goes to the link.
 */
async function openHelp() {
  const tab = window.open("", "_blank");
  try {
    const { url } = await api<{ url: string }>("GET", "/help/link");
    if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url;
  } catch {
    tab?.close();
    alert("The help centre didn't open. Please try again.");
  }
}
