/**
 * Who's signed in and which studio they're working in. Only staff roles use this app (owners,
 * admins, Front of House, instructors); clients have the client app. The chosen studio is kept
 * on this device, and every API call sends it (X-Studio-Id); the API decides what the role allows.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { api, setStudio, setTokenSource } from "./api";
import { auth } from "./auth";

export type StaffRole = "owner" | "admin" | "front_desk" | "instructor";
export const STAFF_ROLES: StaffRole[] = ["owner", "admin", "front_desk", "instructor"];
export interface StudioChoice { id: string; name: string; slug: string | null; role: StaffRole; sample?: boolean }
export interface Trial { onTrial: boolean; state?: "active" | "ended"; kind?: "new" | "existing"; plan?: string; daysLeft?: number; message?: string; notIncluded?: string[] }

interface Ctx {
  loading: boolean;
  signedIn: boolean;
  email: string | null;
  firstName: string | null;
  /** The signed-in person (for "your request", "your class"). */
  userId: string | null;
  /** Studios where they're staff. */
  studios: StudioChoice[];
  /** Studios where they're only a client (told to use the client app). */
  clientOnly: boolean;
  studio: StudioChoice | null;
  trial: Trial | null;
  choose(id: string): void;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
}
const SessionCtx = createContext<Ctx | null>(null);
setTokenSource(() => auth.token());
const KEY = "skedoo.studio";
const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

export function SessionProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [firstName, setFirstName] = useState<string | null>(null);
  const [userId, setUserId] = useState<string | null>(null);
  const [studios, setStudios] = useState<StudioChoice[]>([]);
  const [clientOnly, setClientOnly] = useState(false);
  const [chosen, setChosen] = useState<string | null>(remembered);
  const [trial, setTrial] = useState<Trial | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (!(await auth.token())) { setSignedIn(false); setStudios([]); return; }
      const mine = await api<{ userId: string | null; firstName: string | null; studios: { id: string; name: string; slug: string | null; role: string; sample?: boolean }[] }>("GET", "/me/studios", undefined, { studio: null });
      const staff = mine.studios.filter((s): s is StudioChoice => (STAFF_ROLES as string[]).includes(s.role));
      setSignedIn(true);
      setEmail(await auth.email());
      setFirstName(mine.firstName);
      setUserId(mine.userId);
      setStudios(staff);
      setClientOnly(!staff.length && mine.studios.length > 0);
      // Keep the remembered studio if they're still staff there; with only one, use it.
      setChosen((c) => (c && staff.some((s) => s.id === c) ? c : staff.length === 1 ? staff[0]!.id : null));
    } catch (e) {
      if ((e as { status?: number }).status === 401) { await auth.signOut(); setSignedIn(false); setStudios([]); }
      else throw e;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); return auth.onChange(() => void refresh()); }, [refresh]);

  const studio = studios.find((s) => s.id === chosen) ?? null;
  useEffect(() => {
    setStudio(studio?.id ?? null);
    if (!studio) { setTrial(null); return; }
    try { localStorage.setItem(KEY, studio.id); } catch { /* private mode */ }
    document.title = `${studio.name} · Skedoo`;
    let live = true;
    api<Trial>("GET", "/trial").then((t) => live && setTrial(t), () => live && setTrial(null));
    return () => { live = false; };
  }, [studio?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = useCallback((id: string) => setChosen(id), []);
  const signOut = useCallback(async () => {
    await auth.signOut();
    try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    setChosen(null); setSignedIn(false); setStudios([]);
  }, []);
  return <SessionCtx.Provider value={{ loading, signedIn, email, firstName, userId, studios, clientOnly, studio, trial, choose, refresh, signOut }}>{children}</SessionCtx.Provider>;
}

export function useSession() {
  const c = useContext(SessionCtx);
  if (!c) throw new Error("useSession outside SessionProvider");
  return c;
}

/** What each role sees in the menu (the preview's grouping, for the pages built so far). */
export const ROLE_LABEL: Record<StaffRole, string> = { owner: "Owner", admin: "Admin", front_desk: "Front of House", instructor: "Instructor" };
