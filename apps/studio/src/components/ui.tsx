import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import { api } from "../lib/api";
import { ROLE_LABEL, useSession } from "../lib/session";
import { Ask, Bell, useAgentMessages } from "./Assistant";
import { applyTheme } from "../lib/theme";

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
  sun: <><circle cx="12" cy="12" r="3" /><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8" /></>,
  star: <path d="m12 4 2.4 5 5.3.6-4 3.6 1.1 5.3L12 15.8 7.2 18.5l1.1-5.3-4-3.6 5.3-.6z" />,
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

type IconName = keyof typeof I;
type Role = "owner" | "admin" | "front_desk" | "instructor";
/**
 * Pages that share one menu item, shown as tabs across the top (as in the preview's menu). The
 * menu item opens the tab last used; a hub with only one tab for someone is just that page.
 */
const HUBS: { id: string; label: string; icon: IconName; roles: Role[]; tabs: [string, string][] }[] = [
  { id: "comms", label: "Communication", icon: "chat", roles: ["owner", "admin", "front_desk"], tabs: [["/inbox", "Inbox"], ["/tell", "Tell clients"]] },
  { id: "clients", label: "Clients", icon: "people", roles: ["owner", "admin"], tabs: [["/clients", "Clients"], ["/leads", "Leads"]] },
  { id: "money", label: "Money", icon: "receipt", roles: ["owner", "admin"], tabs: [["/sales", "Sales"], ["/fees", "Fees"], ["/shop", "Shop"]] },
  { id: "feedback", label: "Feedback", icon: "chat", roles: ["owner", "admin", "front_desk"], tabs: [["/feedback", "Feedback"], ["/reviews", "Reviews"]] },
  { id: "staff", label: "Staff and pay", icon: "badge", roles: ["owner", "admin"], tabs: [["/team", "Staff"], ["/payroll", "Payroll"]] },
  { id: "setup", label: "Setup", icon: "sliders", roles: ["owner", "admin"], tabs: [["/studio-details", "Studio details"], ["/payments", "Payments"], ["/booking-page", "Booking page"], ["/class-types", "Class types"], ["/templates", "Templates"], ["/locations", "Locations and rooms"], ["/closures", "Closures and holidays"], ["/rules", "Studio rules"], ["/features", "Features"]] },
];
type Entry = { to: string; label: string; icon: IconName; end?: boolean; hub?: (typeof HUBS)[number] };
type Features = Partial<Record<"marketing" | "giftCards" | "loyalty" | "referrals" | "leads" | "reviews" | "shop" | "payroll" | "inbox" | "agents", boolean>>;
/** Pages hidden when their feature is switched off (Setup, Features), as in the preview. */
const pageOn = (path: string, f: Features) =>
  path === "/leads" ? f.leads !== false
    : path === "/payroll" || path === "/my-pay" ? f.payroll !== false
    : path === "/inbox" ? f.inbox !== false
    : path === "/reviews" ? f.reviews !== false
    : path === "/shop" ? f.shop !== false || f.giftCards !== false
    : path === "/pickups" ? f.shop !== false || f.loyalty !== false
    : true;
/** Pages within a hub that only some roles open (Reviews: owners and admins; Front of House has Feedback). */
const ROLE_PAGES: Record<string, Role[]> = { "/reviews": ["owner", "admin"] };
const tabsFor = (hub: (typeof HUBS)[number], f: Features, role: Role) => hub.tabs.filter(([t]) => pageOn(t, f) && (!ROLE_PAGES[t] || ROLE_PAGES[t]!.includes(role)));
const hubOf = (path: string) => HUBS.find((h) => h.tabs.some(([t]) => path === t || path.startsWith(`${t}/`)));

/** Tabs across the top of a page that shares a menu item with others. */
function HubTabs({ path, role, features }: { path: string; role: Role; features: Features }) {
  const hub = hubOf(path);
  const tabs = hub ? tabsFor(hub, features, role) : [];
  if (!hub || !hub.roles.includes(role) || tabs.length < 2 || !tabs.some(([t]) => t === path)) return null;
  return (
    <div className="hubtabs" role="tablist" aria-label={hub.label}>
      <span className="hubname">{hub.label}</span>
      {tabs.map(([t, l]) => <Link key={t} to={t} role="tab" aria-selected={t === path}>{l}</Link>)}
    </div>
  );
}

/** The menu (left on computers, behind a button on phones), the trial bar, and the page. */
export function Layout({ children }: { children: ReactNode }) {
  const { studio, studios, choose, signOut, email } = useSession();
  const [open, setOpen] = useState(false);
  const where = useLocation();
  useEffect(() => setOpen(false), [where.pathname]);
  // Each hub remembers its last tab, so the menu item takes you back to it.
  const lastTab = useRef<Record<string, string>>({});
  // Which features are on, so switched-off pages leave the menu (refreshed when Features changes).
  const [features, setFeatures] = useState<Features>({});
  useEffect(() => {
    const load = () => { api<{ features?: Features }>("GET", "/settings").then((s) => setFeatures(s.features ?? {}), () => {}); };
    load();
    window.addEventListener("skedoo:features-changed", load);
    return () => window.removeEventListener("skedoo:features-changed", load);
  }, [studio?.id]);
  const here = hubOf(where.pathname);
  if (here && here.tabs.some(([t]) => t === where.pathname)) lastTab.current[here.id] = where.pathname;
  // The account's appearance choice, so it's the same on every device.
  useEffect(() => { api<{ theme?: "system" | "light" | "dark" }>("GET", "/me").then((u) => { if (u.theme) applyTheme(u.theme); }, () => {}); }, [studio?.id]);
  // Messages from agents, for the bell (one feed for the menu's bell and the phone's top bar).
  const feed = useAgentMessages(!!studio && features.agents !== false);
  if (!studio) return null;
  const role = studio.role as Role;
  const inst = role === "instructor";
  const manager = role === "owner" || role === "admin";
  const hubEntry = (id: string): Entry[] => {
    const h = HUBS.find((x) => x.id === id)!;
    const tabs = tabsFor(h, features, role);
    if (!h.roles.includes(role) || !tabs.length) return [];
    // A hub left with one page is just that page ("Staff" when Payroll is off).
    if (tabs.length === 1) return [{ to: tabs[0]![0], label: tabs[0]![1], icon: h.icon }];
    const last = lastTab.current[h.id];
    return [{ to: last && tabs.some(([t]) => t === last) ? last : tabs[0]![0], label: h.label, icon: h.icon, hub: h }];
  };
  // As in the preview: grouped by what you're doing, with related pages under one item.
  const groups: [string, Entry[]][] = [
    ["Day to day", [
      { to: "/", label: inst ? "My day" : "Home", icon: "home", end: true },
      { to: "/schedule", label: inst ? "My schedule" : "Schedule", icon: "cal" },
      ...(role !== "front_desk" ? [{ to: "/cover", label: "Cover requests", icon: "swap" as const }] : []),
      ...hubEntry("comms"),
      ...(!inst && pageOn("/pickups", features) ? [{ to: "/pickups", label: "Pickups", icon: "bag" as const }] : []),
    ]],
    // Front of House answers feedback; for owners and admins it sits with Growth, beside Reviews.
    ["Clients & sales", manager ? [...hubEntry("clients"), ...hubEntry("money"), { to: "/packages", label: "Packages", icon: "pack" }] : role === "front_desk" ? hubEntry("feedback") : []],
    ["Growth", manager ? [{ to: "/marketing", label: "Marketing", icon: "spark" }, { to: "/reports", label: "Reports", icon: "chart" }, { to: "/automations", label: "Automations", icon: "flow" }, ...hubEntry("feedback")] : []],
    ["Team", hubEntry("staff")],
    ["Setup", hubEntry("setup")],
    ["Account", [
      ...((inst || role === "front_desk") && pageOn("/my-pay", features) ? [{ to: "/my-pay", label: "My pay", icon: "wallet" as const }] : []),
      ...(inst && pageOn("/reviews", features) ? [{ to: "/reviews", label: "My reviews", icon: "star" as const }] : []),
      { to: "/preferences", label: "Preferences", icon: "sun" as const },
    ]],
  ];
  const item = (n: Entry) => n.hub
    ? <Link key={n.label} to={n.to} onClick={() => setOpen(false)} className="navitem" aria-current={here?.id === n.hub.id ? "page" : undefined}><Icon name={n.icon} />{n.label}</Link>
    : <NavLink key={n.to} to={n.to} end={n.end} onClick={() => setOpen(false)} className="navitem"><Icon name={n.icon} />{n.label}</NavLink>;
  return (
    <div className="app">
      <a className="skip" href="#main">Skip to content</a>
      <div className="topbar">
        <button type="button" className="iconbtn" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(true)}><Icon name="menu" /></button>
        <span className="mark" aria-hidden="true">{studio.name.slice(0, 1)}</span>
        <b>{studio.name}</b>
        {studio.sample && <span className="tag warn" style={{ marginLeft: "auto" }}>Sample data</span>}
        <span style={{ marginLeft: studio.sample ? 0 : "auto" }}><Bell feed={feed} /></span>
      </div>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}
      <nav className={`side ${open ? "open" : ""}`} aria-label="Main">
        <div className="brand">
          <Link to="/" style={{ textDecoration: "none", color: "inherit", display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
            <span className="mark" aria-hidden="true">{studio.name.slice(0, 1)}</span>
            <span><b>{studio.name}</b><small>{ROLE_LABEL[studio.role]}{studio.sample ? " · Sample data" : ""}</small></span>
          </Link>
          <Bell feed={feed} />
        </div>
        {groups.map(([g, items], i) => {
          const last = i === groups.length - 1;
          if (!items.length && !last) return null;
          return (
            <div className="navgrp" key={g}>
              <h3>{g}</h3>
              {items.map(item)}
              {last && <button type="button" className="navitem" style={{ background: "none", textAlign: "left" }} onClick={() => void openHelp()} aria-label="Help centre (opens in a new tab)"><Icon name="book" />Help centre</button>}
            </div>
          );
        })}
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
        <HubTabs path={where.pathname} role={role} features={features} />
        {children}
        <Ask key={studio.id} />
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
