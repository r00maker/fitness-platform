/**
 * Our staff: set up a studio that's ready to use, with its owner, from the command line. For our
 * own studio and for founding studios we set up with them. The owner signs in to the studio app
 * with their email and an emailed code; their account is linked on that first sign-in.
 *
 *   node dist/scripts/create-studio.mjs --studio "Name" --email owner@studio.com --first Ana --last Lim [options] [--yes]
 *   pnpm --filter @studio/api studio:create -- (the same options)
 *
 * Options: --plan essentials|growth|signature (default signature), --location "Name" (default the
 * studio's name), --timezone Asia/Singapore, --currency SGD, --app (the branded client app),
 * --hq (also add the owner to our team, for HQ). Without --yes it only says what it would do.
 */
import { and, eq, sql } from "drizzle-orm";
import { PLANS, type Plan, schemas } from "@studio/shared";
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { locations, memberships, organizations, platformStaff, users } from "../db/schema.js";
import { audit } from "../lib/audit.js";
import { Flags } from "../lib/flags.js";
import { uniqueSlug } from "../modules/booking-page/routes.js";
import { setPlan } from "../modules/settings/plans.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const flag = (name: string) => args.includes(`--${name}`);
const plan = (opt("plan") ?? "signature") as Plan;
const parsed = schemas.createStudio.safeParse({
  name: opt("studio"), timezone: opt("timezone"), currency: opt("currency"), plan, brandedApp: flag("app"),
  locationName: opt("location"), inviteOwner: false,
  owner: { email: opt("email"), firstName: opt("first"), lastName: opt("last") },
});
if (!parsed.success || !PLANS.includes(plan)) {
  console.error('Usage: create-studio --studio "Name" --email owner@studio.com --first Ana --last Lim [--plan essentials|growth|signature] [--location "Name"] [--timezone Asia/Singapore] [--currency SGD] [--app] [--hq] [--yes]');
  if (!parsed.success) for (const i of parsed.error.issues) console.error(`  ${i.path.join(".")}: ${i.message}`);
  process.exit(1);
}
const input = parsed.data;
const email = input.owner.email.trim().toLowerCase();
const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
try {
  const [existing] = await db.select({ id: users.id, firstName: users.firstName }).from(users).where(sql`lower(${users.email}) = ${email}`);
  const owned = existing ? await db.select({ name: organizations.name }).from(memberships).innerJoin(organizations, eq(organizations.id, memberships.orgId)).where(and(eq(memberships.userId, existing.id), eq(memberships.role, "owner"))) : [];
  console.log([
    `Studio: ${input.name} (${input.plan}${input.brandedApp ? ", with its own app" : ""}), ${input.timezone}, ${input.currency}`,
    `First location: ${input.locationName ?? input.name}`,
    `Owner: ${input.owner.firstName} ${input.owner.lastName} <${email}>${existing ? ` (an account with this email already exists${owned.length ? `, owner of ${owned.map((o) => o.name).join(", ")}` : ""})` : ""}`,
    ...(flag("hq") ? ["Also added to our team for HQ."] : []),
  ].join("\n"));
  if (!flag("yes")) {
    console.log("\nNothing was changed. Run again with --yes to set it up.");
  } else {
    const out = await db.transaction(async (tx) => {
      const [org] = await tx.insert(organizations).values({ name: input.name, timezone: input.timezone, currency: input.currency, lifecycle: "live", slug: await uniqueSlug(tx, input.name) }).returning();
      await tx.insert(locations).values({ orgId: org!.id, name: input.locationName ?? input.name, timezone: input.timezone });
      await setPlan(tx, new Flags(["plan_changes"]), org!.id, { plan: input.plan, brandedApp: input.brandedApp }, null);
      const u = existing ?? (await tx.insert(users).values({ email, firstName: input.owner.firstName, lastName: input.owner.lastName }).returning())[0]!;
      await tx.insert(memberships).values({ orgId: org!.id, userId: u.id, role: "owner" });
      if (flag("hq")) {
        const [already] = await tx.select({ id: platformStaff.id }).from(platformStaff).where(eq(platformStaff.userId, u.id));
        if (!already) await tx.insert(platformStaff).values({ userId: u.id, role: "owner" });
      }
      await audit(tx, { orgId: org!.id, actorId: null, action: "studio.created", entityType: "organization", entityId: org!.id, details: { by: "command line", plan: input.plan, ownerEmail: email } });
      return org!;
    });
    console.log(`\nDone. ${out.name} is ready (${out.id}). The owner signs in at the studio app with ${email} and the emailed code.`);
  }
} finally {
  await pool.end();
}
