/**
 * Who a sign-in is, as one of our user ids.
 *
 * Supabase's user id is normally ours too: people who sign up themselves get an account with
 * that id. But some accounts are made before the person ever signs in: an owner our team set up
 * in HQ, staff a studio added, a client added at the desk. Those have an id of our own. The first
 * time that person signs in with the same email, confirmed by the sign-in provider (an emailed
 * code or link), their account is linked to the provider's id (`users.auth_subject`), and from
 * then on that sign-in is that account.
 *
 * Only a confirmed email links, and only an account not linked yet, so nobody can take over an
 * account by typing someone else's email.
 */
import { and, eq, isNull, or, sql } from "drizzle-orm";
import type { JWTPayload } from "jose";
import type { DbOrTx } from "../db/client.js";
import { users } from "../db/schema.js";
import { emailVerified } from "../plugins/auth.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Sign-ins already worked out, so each request doesn't look them up again (a minute at most).
const known = new Map<string, { id: string; at: number }>();
const KEEP_MS = 60_000;

export async function resolveUserId(db: DbOrTx, payload: JWTPayload): Promise<string | undefined> {
  const sub = payload.sub;
  if (!sub || !UUID.test(sub)) return undefined;
  const hit = known.get(sub);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.id;

  const rows = await db.select({ id: users.id, authSubject: users.authSubject }).from(users).where(or(eq(users.id, sub), eq(users.authSubject, sub))).limit(2);
  const own = rows.find((r) => r.id === sub) ?? rows[0];
  if (own) { known.set(sub, { id: own.id, at: Date.now() }); return own.id; }

  // Not seen before: link an account made for this email before they signed in, if there is one.
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  if (email && emailVerified(payload)) {
    const [linked] = await db
      .update(users)
      .set({ authSubject: sub })
      .where(and(sql`lower(${users.email}) = ${email}`, isNull(users.authSubject)))
      .returning({ id: users.id });
    if (linked) { known.set(sub, { id: linked.id, at: Date.now() }); return linked.id; }
  }
  // Someone new: their own account (if they make one) will have the provider's id.
  return sub;
}

/** Tests: forget what's been worked out. */
export const forgetSignIns = () => known.clear();
