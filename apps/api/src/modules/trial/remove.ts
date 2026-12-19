/**
 * Removing a free trial, for our own testing: the studios a person started as trials and never
 * turned into a paid plan, with everything in them (classes, clients, bookings and so on are
 * deleted with the studio). Studios on a paid plan are never touched. The person's account goes
 * too when no other studio uses it, so they can sign up for a trial again with the same email.
 *
 * Run by our staff only, from the command line (src/scripts/remove-trial.ts), never from the app.
 */
import { and, count, eq, inArray, isNotNull, isNull, notInArray } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { classSessions, memberships, organizations, users } from "../../db/schema.js";

export interface TrialToRemove { id: string; name: string; startedAt: Date; kind: string | null; clients: number; classes: number }
export interface RemovalPlan {
  email: string;
  found: boolean;
  trials: TrialToRemove[];
  /** Studios they own that aren't unconverted trials: left exactly as they are. */
  kept: { id: string; name: string }[];
  /** Whether their account goes too (only when no other studio uses it). */
  removesAccount: boolean;
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** What would be removed for this email. Changes nothing. */
export async function planTrialRemoval(db: Db | Tx, rawEmail: string): Promise<RemovalPlan> {
  const email = rawEmail.trim().toLowerCase();
  const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (!u) return { email, found: false, trials: [], kept: [], removesAccount: false };
  const owned = await db
    .select({ id: organizations.id, name: organizations.name, startedAt: organizations.trialStartedAt, convertedAt: organizations.trialConvertedAt, kind: organizations.trialKind })
    .from(memberships)
    .innerJoin(organizations, eq(organizations.id, memberships.orgId))
    .where(and(eq(memberships.userId, u.id), eq(memberships.role, "owner")));
  const isTrial = (o: (typeof owned)[number]) => o.startedAt !== null && o.convertedAt === null;
  const trials: TrialToRemove[] = [];
  for (const o of owned.filter(isTrial)) {
    const [c] = await db.select({ n: count() }).from(memberships).where(and(eq(memberships.orgId, o.id), eq(memberships.role, "client")));
    const [s] = await db.select({ n: count() }).from(classSessions).where(eq(classSessions.orgId, o.id));
    trials.push({ id: o.id, name: o.name, startedAt: o.startedAt!, kind: o.kind, clients: c?.n ?? 0, classes: s?.n ?? 0 });
  }
  const trialIds = trials.map((t) => t.id);
  const [other] = await db
    .select({ n: count() })
    .from(memberships)
    .where(trialIds.length ? and(eq(memberships.userId, u.id), notInArray(memberships.orgId, trialIds)) : eq(memberships.userId, u.id));
  return { email, found: true, trials, kept: owned.filter((o) => !isTrial(o)).map((o) => ({ id: o.id, name: o.name })), removesAccount: (other?.n ?? 0) === 0 };
}

/** Removes what planTrialRemoval found, in one transaction. Returns the plan that was carried out. */
export async function removeTrials(db: Db, email: string): Promise<RemovalPlan> {
  return db.transaction(async (tx) => {
    const plan = await planTrialRemoval(tx, email);
    if (!plan.trials.length) return plan;
    const ids = plan.trials.map((t) => t.id);
    // Only unconverted trials, checked again inside the delete itself.
    await tx.delete(organizations).where(and(inArray(organizations.id, ids), isNotNull(organizations.trialStartedAt), isNull(organizations.trialConvertedAt)));
    if (plan.removesAccount) {
      const [u] = await tx.select({ id: users.id }).from(users).where(eq(users.email, plan.email));
      if (u) {
        // Kept if anything still points at it; their studios are gone either way.
        try {
          await tx.transaction(async (inner) => { await inner.delete(users).where(eq(users.id, u.id)); });
        } catch {
          plan.removesAccount = false;
        }
      }
    }
    return plan;
  });
}
