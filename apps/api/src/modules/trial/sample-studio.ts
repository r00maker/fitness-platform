/**
 * A sample studio to look around in: three weeks of classes (one before today, two after), sample
 * instructors and clients with bookings, and packages, owned by a real person beside their own
 * studio. It's marked as sample data, so nothing is ever sent from it (no emails, no WhatsApp), and
 * removing it deletes it whole. Run by our staff from the command line (scripts/sample-studio.ts).
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../../db/client.js";
import { locations, memberships, organizations, users } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { Flags } from "../../lib/flags.js";
import { uniqueSlug } from "../booking-page/routes.js";
import { setPlan } from "../settings/plans.js";
import { seedSandbox } from "./sandbox.js";

async function ownerByEmail(db: Db, email: string) {
  const [u] = await db.select({ id: users.id, firstName: users.firstName }).from(users).where(sql`lower(${users.email}) = ${email.trim().toLowerCase()}`);
  return u ?? null;
}

/** Sample studios this person owns. */
export async function sampleStudiosOf(db: Db, email: string) {
  const u = await ownerByEmail(db, email);
  if (!u) return { owner: null, studios: [] as { id: string; name: string }[] };
  const studios = await db.select({ id: organizations.id, name: organizations.name }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId)).where(and(eq(memberships.userId, u.id), eq(memberships.role, "owner"), eq(organizations.isSample, true)));
  return { owner: u, studios };
}

export async function createSampleStudio(db: Db, email: string, name = "Sample studio", timezone = "Asia/Singapore") {
  const u = await ownerByEmail(db, email);
  if (!u) throw new Error(`No account has the email ${email}. Set up their studio first (create-studio), or check the email.`);
  return db.transaction(async (tx) => {
    const [org] = await tx.insert(organizations).values({ name, timezone, currency: "SGD", lifecycle: "live", isSample: true, bookingPageEnabled: false, slug: await uniqueSlug(tx, name) }).returning();
    const [loc] = await tx.insert(locations).values({ orgId: org!.id, name: "Sample location", timezone }).returning();
    await setPlan(tx, new Flags(["plan_changes"]), org!.id, { plan: "signature" }, null);
    await tx.insert(memberships).values({ orgId: org!.id, userId: u.id, role: "owner" });
    await seedSandbox(tx, org!, loc!.id);
    await audit(tx, { orgId: org!.id, actorId: null, action: "studio.created", entityType: "organization", entityId: org!.id, details: { by: "command line", sample: true } });
    return { id: org!.id, name: org!.name };
  });
}

/** Deletes this person's sample studios, with everything in them. Never touches a real studio. */
export async function removeSampleStudios(db: Db, email: string) {
  const { studios } = await sampleStudiosOf(db, email);
  if (!studios.length) return [];
  const ids = studios.map((s) => s.id);
  await db.transaction(async (tx) => {
    // The sample people exist only in the sample studio: their accounts go with it.
    const people = await tx.select({ id: users.id }).from(users).innerJoin(memberships, eq(memberships.userId, users.id)).where(and(inArray(memberships.orgId, ids), sql`${users.email} ilike '%@example.com'`));
    await tx.delete(organizations).where(and(inArray(organizations.id, ids), eq(organizations.isSample, true)));
    if (people.length) await tx.delete(users).where(and(inArray(users.id, people.map((p) => p.id)), sql`${users.email} ilike '%@example.com'`));
  });
  return studios;
}
