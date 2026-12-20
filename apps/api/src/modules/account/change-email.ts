/**
 * Correcting the email on an account that hasn't signed in yet: for example an owner set up with
 * a typo. Only accounts not yet linked to a sign-in (users.auth_subject empty, and not one made
 * by signing up, whose id is the sign-in's) can be changed this way: once someone has signed in,
 * their email is theirs to change. Our staff run it from the command line (change-email.ts).
 */
import { eq, sql } from "drizzle-orm";
import type { DbOrTx } from "../../db/client.js";
import { auditLog, memberships, organizations, platformStaff, users } from "../../db/schema.js";

export interface EmailFix {
  from: string;
  to: string;
  /** Why it can't be done, in plain words; null when it can. */
  problem: string | null;
  account: { id: string; name: string } | null;
  studios: { name: string; role: string }[];
  hq: boolean;
}

export async function planEmailFix(db: DbOrTx, rawFrom: string, rawTo: string): Promise<EmailFix> {
  const from = rawFrom.trim().toLowerCase(), to = rawTo.trim().toLowerCase();
  const base = { from, to, account: null, studios: [], hq: false };
  if (!/^\S+@\S+\.\S+$/.test(to)) return { ...base, problem: `${to} doesn't look like an email address.` };
  const [u] = await db.select().from(users).where(sql`lower(${users.email}) = ${from}`);
  if (!u) return { ...base, problem: `No account has the email ${from}.` };
  const studios = await db.select({ name: organizations.name, role: memberships.role }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId)).where(eq(memberships.userId, u.id));
  const hq = (await db.select({ id: platformStaff.id }).from(platformStaff).where(eq(platformStaff.userId, u.id))).length > 0;
  const view = { from, to, account: { id: u.id, name: `${u.firstName} ${u.lastName}`.trim() }, studios, hq };
  if (u.authSubject) return { ...view, problem: "This account has already signed in, so its email is theirs to change (in their own profile)." };
  // Signed up themselves: the account's id is their sign-in's, and it has signed in at least once.
  const [selfMade] = await db.select({ id: auditLog.id }).from(auditLog).where(sql`${auditLog.actorId} = ${u.id}`).limit(1);
  if (selfMade) return { ...view, problem: "This account has been used to sign in, so its email is theirs to change (in their own profile)." };
  const [taken] = await db.select({ id: users.id }).from(users).where(sql`lower(${users.email}) = ${to}`);
  if (taken) return { ...view, problem: `An account with ${to} already exists. Set the studio up for that account instead, or ask us to merge them.` };
  return { ...view, problem: null };
}

export async function fixEmail(db: DbOrTx, from: string, to: string): Promise<EmailFix> {
  const plan = await planEmailFix(db, from, to);
  if (plan.problem || !plan.account) return plan;
  await db.update(users).set({ email: plan.to, updatedAt: new Date() }).where(eq(users.id, plan.account.id));
  return plan;
}
