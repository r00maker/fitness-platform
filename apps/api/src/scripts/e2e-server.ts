/**
 * A seeded API for the web app's end-to-end run (apps/web/e2e). Never for production: it wipes
 * the database it's given. Usage: E2E_DATABASE_URL=... PORT=3998 tsx src/scripts/e2e-server.ts
 */
import { migrate } from "drizzle-orm/node-postgres/migrator";

const url = process.env.E2E_DATABASE_URL;
if (!url || !/_e2e\b|_e2e$/.test(url)) throw new Error("Set E2E_DATABASE_URL to a database whose name ends in _e2e (it is wiped).");
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = url;
// The browser checks sign in and out many times a minute from one address.
process.env.RATE_LIMITS_OFF = "true";
process.env.AUTH_DEV_SECRET ||= "e2e-secret-e2e-secret-e2e-secret-0123456789";
process.env.CORS_ORIGINS = process.env.WEB_ORIGIN ?? "http://127.0.0.1:5199";
process.env.PUBLIC_APP_URL = process.env.WEB_ORIGIN ?? "http://127.0.0.1:5199";
process.env.STUDIO_APP_URL = process.env.WEB_ORIGIN ?? "http://127.0.0.1:5199";
// Encrypts the test WhatsApp token below (any 64 hex characters will do here).
process.env.SECRETS_KEY ||= "0".repeat(64);

const { loadConfig } = await import("../config.js");
const { createDb } = await import("../db/client.js");
const { buildApp } = await import("../app.js");
const S = await import("../db/schema.js");
const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
await pool.query("drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public;");
await migrate(db, { migrationsFolder: new URL("../../drizzle", import.meta.url).pathname });

const [org] = await db.insert(S.organizations).values({ name: "Harbour Pilates", slug: "harbour-pilates", timezone: "Asia/Singapore", currency: "SGD", waiverRequired: true, clientsNeedPackage: true, bookingIntro: "Small reformer and mat classes by the harbour. New here? Start with the 5-class pack.", lifecycle: "live" }).returning();
const [owner] = await db.insert(S.users).values({ firstName: "Olivia", lastName: "Tan", email: "owner@harbour.test" }).returning();
const [ana] = await db.insert(S.users).values({ firstName: "Ana", lastName: "Lim", email: "ana@harbour.test" }).returning();
// A second instructor, to cover Ana's classes.
const [kai] = await db.insert(S.users).values({ firstName: "Kai", lastName: "Wong", email: "kai@harbour.test" }).returning();
// And a third, to change who covers.
const [sam] = await db.insert(S.users).values({ firstName: "Sam", lastName: "Lee", email: "sam@harbour.test" }).returning();
await db.insert(S.memberships).values([{ orgId: org!.id, userId: owner!.id, role: "owner" }, { orgId: org!.id, userId: ana!.id, role: "instructor" }, { orgId: org!.id, userId: kai!.id, role: "instructor" }, { orgId: org!.id, userId: sam!.id, role: "instructor" }]);
const [tp] = await db.insert(S.locations).values({ orgId: org!.id, name: "Keppel Bay", address: "2 Keppel Bay Vista, Singapore", timezone: "Asia/Singapore" }).returning();
const [hv] = await db.insert(S.locations).values({ orgId: org!.id, name: "Sentosa Cove", timezone: "Asia/Singapore" }).returning();
const [reformer] = await db.insert(S.classTypes).values({ orgId: org!.id, name: "Reformer Flow", color: "#4F46E5", description: "A full-body reformer class for every level. Grip socks needed." }).returning();
const [mat] = await db.insert(S.classTypes).values({ orgId: org!.id, name: "Mat Pilates", color: "#0E7490" }).returning();
// Classes for the next 7 days at 07:00, 12:30 and 18:30 Singapore time (UTC+8).
for (let d = 0; d < 7; d++) {
  for (const [h, m, type, loc, cap] of [[7, 0, reformer, tp, 8], [12, 30, mat, hv, 3], [18, 30, reformer, tp, 10]] as const) {
    // The Singapore date (8 hours ahead of UTC), so the days line up with the studio's "today" at any hour.
    const day = new Date(Date.now() + 8 * 3600_000 + d * 86_400_000);
    const starts = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h - 8, m));
    if (starts.getTime() < Date.now() + 3600_000) continue;
    await db.insert(S.classSessions).values({ orgId: org!.id, classTypeId: type!.id, locationId: loc!.id, instructorId: ana!.id, startsAt: starts, endsAt: new Date(starts.getTime() + 50 * 60_000), capacity: cap });
  }
}
// Yesterday's 9am class, with Ivy booked to pay at the studio (for Refund, which gives her a free class credit).
{
  const y = new Date(Date.now() + 8 * 3600_000 - 86_400_000);
  const starts = new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), 9 - 8, 0));
  const [past] = await db.insert(S.classSessions).values({ orgId: org!.id, classTypeId: mat!.id, locationId: tp!.id, instructorId: ana!.id, startsAt: starts, endsAt: new Date(starts.getTime() + 50 * 60_000), capacity: 6 }).returning();
  const [ivy] = await db.insert(S.users).values({ firstName: "Ivy", lastName: "Ong", email: "ivy@client.test" }).returning();
  await db.insert(S.memberships).values({ orgId: org!.id, userId: ivy!.id, role: "client" });
  const [ivyBooking] = await db.insert(S.bookings).values({ orgId: org!.id, sessionId: past!.id, clientId: ivy!.id, source: "staff", payment: "pay_later", attendance: "present" }).returning();
  // Feedback and Reviews: Ivy rated the class 2 stars, and left a note about the changing room.
  await db.insert(S.reviews).values({ orgId: org!.id, bookingId: ivyBooking!.id, sessionId: past!.id, clientId: ivy!.id, instructorId: ana!.id, classTypeId: mat!.id, locationId: tp!.id, rating: 2, comment: "The room was too cold." });
  await db.insert(S.feedback).values({ orgId: org!.id, clientId: ivy!.id, category: "facilities", message: "The changing room could use more hooks.", locationId: tp!.id });
}
await db.insert(S.packagePlans).values([
  { orgId: org!.id, name: "5-class pack", kind: "credits", credits: 5, priceCents: 15000, validityValue: 2, validityUnit: "months", onSale: true },
  { orgId: org!.id, name: "Unlimited monthly", kind: "unlimited", billing: "recurring", priceCents: 32000, validityValue: 1, validityUnit: "months", onSale: true },
]);

// The inbox: WhatsApp connected (paid to Meta directly), with a stand-in for WhatsApp's servers so
// replies "send" without leaving this machine. Two conversations: one written in an hour ago (free to
// reply), one two days ago (only a template now).
{
  const { encryptSecret } = await import("../lib/secrets.js");
  const { setWhatsappFetch } = await import("../modules/comms/wa-api.js");
  const { conversationFor, recordMessage } = await import("../modules/comms/threads.js");
  let n = 0;
  setWhatsappFetch(async () => new Response(JSON.stringify({ messages: [{ id: `wamid.test${++n}` }] }), { status: 200, headers: { "content-type": "application/json" } }));
  await db.insert(S.commsBilling).values({ orgId: org!.id, mode: "meta_direct", metaPaymentConfirmedAt: new Date() }).onConflictDoNothing();
  await db.insert(S.whatsappSettings).values({
    orgId: org!.id, phoneNumberId: "1112223334", businessAccountId: "9876543210", accessToken: encryptSecret("test-token"), displayPhone: "+65 6123 4567", coexistence: true, connectedAt: new Date(),
    templates: [{ name: "class_reminder", language: "en", category: "utility", body: "Hi {{1}}, see you at {{2}}!", variables: 2 }],
  }).onConflictDoNothing();
  const mei = await conversationFor(db, org!.id, "6591112222", "Mei Chan");
  await recordMessage(db, mei, { direction: "in", origin: "contact", kind: "text", body: "Hi! Do you have beginner classes on Saturday?", status: "received", at: new Date(Date.now() - 3600_000) });
  const raj = await conversationFor(db, org!.id, "6593334444", "Raj Kumar");
  await recordMessage(db, raj, { direction: "in", origin: "contact", kind: "text", body: "Thanks, see you next week", status: "received", at: new Date(Date.now() - 2 * 86_400_000) });
}

// The bell: an agent that told the owner about classes with no instructor.
{
  const [nina] = await db.insert(S.agents).values({ orgId: org!.id, name: "Nina", definition: { when: { type: "daily", time: "09:00" }, job: { type: "no_instructor", daysAhead: 7 }, notify: { roles: [], userIds: [owner!.id] }, sees: ["schedule", "instructors"] } as never }).returning();
  await db.insert(S.agentMessages).values({ orgId: org!.id, agentId: nina!.id, userId: owner!.id, title: "Nina", body: "2 classes in the next week have no instructor yet.", link: { screen: "schedule", date: new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10) } });
}

// A stand-in for the assistant (Ask): a short answer with a list, as the real one writes.
{
  const { setAssistantModel } = await import("../modules/assistant/model.js");
  setAssistantModel(async () => ({
    content: [{ type: "text", text: "To book someone into a class:\n- Open the class from the Schedule\n- Choose **+ Add client**\n- Pick them and check the package", citations: null }],
    stop_reason: "end_turn",
    usage: { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  }) as never);
}

// A stand-in for the AI writer, so "Write it for me" works without an AI key.
{
  const { setWriterModel } = await import("../modules/assistant/model.js");
  setWriterModel(async () => ({
    json: { title: "Lift out of order today", message: "Our lift is being repaired today. Please use the stairs by reception. Sorry for the trouble!", text: "Our lift is being repaired today. Please use the stairs by reception. Sorry for the trouble!", importance: "important" },
    stop_reason: "end_turn",
    usage: { input_tokens: 400, output_tokens: 60, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  }) as never);
}

const app = await buildApp({ config, db });
await app.listen({ port: Number(process.env.PORT ?? 3998), host: "127.0.0.1" });
console.log(`E2E_API_READY ${org!.id}`);
