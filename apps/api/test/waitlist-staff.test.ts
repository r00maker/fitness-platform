import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { bookings, classSessions, waitlistEntries } from "../src/db/schema.js";
import { app, db, dayOffset, person, pool, reset, studio } from "./helpers.js";

beforeEach(reset);
afterAll(async () => {
  await app.close();
  await pool.end();
});

/** A full class (1 spot, Chloe booked) with two people waiting to be asked first: c2, then c3. */
async function setup() {
  const s = await studio();
  const session = await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId: s.ana.id, capacity: 1, durationMinutes: 50, date: dayOffset(3), startTime: "09:00" });
  const sessionId = session.body.id as string;
  await s.c1.call("POST", "/bookings", { sessionId });
  const w2 = (await s.c2.call("POST", "/waitlist", { sessionId, mode: "manual" })).body;
  const w3 = (await s.c3.call("POST", "/waitlist", { sessionId, mode: "manual" })).body;
  return { s, sessionId, w2, w3 };
}

describe("the waitlist, by hand (owners and admins)", () => {
  it("books someone in now, adding a spot after asking when the class is full", async () => {
    const { s, sessionId, w2, w3 } = await setup();
    const ask = await s.owner.call("POST", `/waitlist/${w3.id}/book`, {});
    expect(ask.status).toBe(409);
    expect(ask.body.error.flags[0]).toMatchObject({ code: "adds_spot", message: expect.stringMatching(/The class is full \(1 of 1\)\. Booking .* in adds a spot, so it goes up to 2\./) });
    // Nothing changed yet.
    expect((await db.select().from(classSessions).where(eq(classSessions.id, sessionId)))[0]!.capacity).toBe(1);
    const ok = await s.owner.call("POST", `/waitlist/${w3.id}/book`, { acknowledge: ["adds_spot"] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ addedSpot: true, capacity: 2 });
    const [b] = await db.select().from(bookings).where(and(eq(bookings.sessionId, sessionId), eq(bookings.clientId, s.c3.id), eq(bookings.status, "confirmed")));
    expect(b).toBeTruthy();
    expect((await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, w3.id)))[0]!.status).toBe("enrolled");
    // The person ahead keeps their place.
    expect((await db.select().from(waitlistEntries).where(eq(waitlistEntries.id, w2.id)))[0]!.status).toBe("waiting");
    // Front of House and clients can't.
    const fd = await person(s.orgId, "front_desk", "Faye");
    expect((await fd.call("POST", `/waitlist/${w2.id}/book`, { acknowledge: ["adds_spot"] })).status).toBe(403);
    expect((await s.c2.call("POST", `/waitlist/${w2.id}/book`, { acknowledge: ["adds_spot"] })).status).toBe(403);
  });

  it("holds a free spot for someone, asking first when others are ahead, and they can confirm it", async () => {
    const { s, sessionId, w3 } = await setup();
    const none = await s.owner.call("POST", `/waitlist/${w3.id}/offer`, {});
    expect(none.body.error).toMatchObject({ code: "no_open_spot", message: "There's no free spot to hold. To add one for them, use Book in now." });
    // A spot opens without the engine offering it yet (e.g. the studio makes room).
    await db.update(classSessions).set({ capacity: 2 }).where(eq(classSessions.id, sessionId));
    const ask = await s.owner.call("POST", `/waitlist/${w3.id}/offer`, {});
    expect(ask.status).toBe(409);
    expect(ask.body.error.flags[0]).toMatchObject({ code: "skips_queue", message: expect.stringMatching(/^1 person is ahead of .* on the waitlist\. Hold the spot for .* anyway\?$/) });
    const ok = await s.owner.call("POST", `/waitlist/${w3.id}/offer`, { acknowledge: ["skips_queue"] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body).toMatchObject({ offered: true, holdMinutes: expect.any(Number) });
    expect((await s.owner.call("POST", `/waitlist/${w3.id}/offer`, { acknowledge: ["skips_queue"] })).body.error.code).toBe("already_offered");
    // They confirm it and are booked in.
    expect((await s.c3.call("POST", `/waitlist/${w3.id}/claim`, {})).status).toBe(201);
    expect((await db.select().from(bookings).where(and(eq(bookings.sessionId, sessionId), eq(bookings.clientId, s.c3.id), eq(bookings.status, "confirmed")))).length).toBe(1);
  });
});
