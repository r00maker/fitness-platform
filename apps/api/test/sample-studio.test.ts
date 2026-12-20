import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { count, eq, sql } from "drizzle-orm";
import { classSessions, memberships, notifications, organizations, users } from "../src/db/schema.js";
import { notify } from "../src/modules/notifications/outbox.js";
import { isReservedEmail } from "../src/modules/notifications/providers.js";
import { createSampleStudio, removeSampleStudios, sampleStudiosOf } from "../src/modules/trial/sample-studio.js";
import { app, db, pool, reset, tokenFor } from "./helpers.js";

beforeEach(reset);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function realStudio() {
  const [org] = await db.insert(organizations).values({ name: "Skedoo Studio", timezone: "Asia/Singapore", currency: "SGD", lifecycle: "live" }).returning();
  const [owner] = await db.insert(users).values({ email: "owner@skedoo.io", firstName: "Reuben", lastName: "Tan" }).returning();
  await db.insert(memberships).values({ orgId: org!.id, userId: owner!.id, role: "owner" });
  return { orgId: org!.id, ownerId: owner!.id };
}

describe("a sample studio beside someone's own", () => {
  it("is full of classes, shows as sample in their studios, and sends nothing", async () => {
    const { orgId, ownerId } = await realStudio();
    const s = await createSampleStudio(db, "Owner@Skedoo.io");
    const [{ n }] = await db.select({ n: count() }).from(classSessions).where(eq(classSessions.orgId, s.id)) as [{ n: number }];
    expect(n).toBeGreaterThan(50);
    const token = await tokenFor(ownerId, orgId);
    const mine = (await app.inject({ method: "GET", url: "/v1/me/studios", headers: { authorization: `Bearer ${token}` } })).json();
    expect(mine.studios).toEqual(expect.arrayContaining([expect.objectContaining({ id: orgId, sample: false, role: "owner" }), expect.objectContaining({ id: s.id, sample: true, role: "owner" })]));
    // Its Home works for the owner.
    const home = await app.inject({ method: "GET", url: "/v1/dashboard", headers: { authorization: `Bearer ${await tokenFor(ownerId, s.id)}`, "x-studio-id": s.id } });
    expect(home.statusCode).toBe(200);
    // Nothing is queued to send from it; the real studio sends as usual.
    const [anyone] = await db.select({ id: memberships.userId }).from(memberships).where(eq(memberships.orgId, s.id)).limit(1);
    await notify(db, { orgId: s.id, userIds: [anyone!.id], template: "booking.confirmed", data: {} });
    expect((await db.select().from(notifications).where(eq(notifications.orgId, s.id)))).toHaveLength(0);
    await notify(db, { orgId, userIds: [ownerId], template: "booking.confirmed", data: {} });
    expect((await db.select().from(notifications).where(eq(notifications.orgId, orgId))).length).toBeGreaterThan(0);
  });

  it("removing it deletes it and its sample people, and never the real studio", async () => {
    const { orgId, ownerId } = await realStudio();
    const s = await createSampleStudio(db, "owner@skedoo.io");
    expect((await sampleStudiosOf(db, "owner@skedoo.io")).studios).toHaveLength(1);
    const removed = await removeSampleStudios(db, "owner@skedoo.io");
    expect(removed.map((x) => x.id)).toEqual([s.id]);
    expect(await db.select().from(organizations).where(eq(organizations.id, s.id))).toHaveLength(0);
    expect(await db.select().from(organizations).where(eq(organizations.id, orgId))).toHaveLength(1);
    expect(await db.select().from(users).where(eq(users.id, ownerId))).toHaveLength(1);
    const [{ n }] = await db.select({ n: count() }).from(users).where(sql`${users.email} ilike '%@example.com'`) as [{ n: number }];
    expect(n).toBe(0);
    await expect(createSampleStudio(db, "nobody@skedoo.io")).rejects.toThrow(/No account/);
  });

  it("never emails made-up addresses", () => {
    for (const e of ["chloe.ab12cd34@example.com", "mia@client.test", "x@sub.example.org"]) expect(isReservedEmail(e)).toBe(true);
    for (const e of ["hello@skedoo.io", "someone@gmail.com", "owner@examples.com"]) expect(isReservedEmail(e)).toBe(false);
  });
});
