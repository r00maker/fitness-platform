import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app, dayOffset, outbox, person, pool, reset, studio } from "./helpers.js";

beforeEach(reset);
afterAll(async () => {
  await app.close();
  await pool.end();
});

async function classFor(mode: "automatic" | "manual") {
  const s = await studio({ substituteApproval: mode });
  const session = await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId: s.ana.id, capacity: 10, durationMinutes: 50, date: dayOffset(2), startTime: "07:00" });
  await s.c1.call("POST", "/bookings", { sessionId: session.body.id });
  return { s, sessionId: session.body.id as string };
}

describe("substitutes", () => {
  it("only lets instructors request cover for their own classes", async () => {
    const { s, sessionId } = await classFor("manual");
    expect((await s.ben.call("POST", "/substitute-requests", { sessionId })).status).toBe(403);
    expect((await s.c1.call("POST", "/substitute-requests", { sessionId })).status).toBe(403);
    expect((await s.ana.call("POST", "/substitute-requests", { sessionId, reason: "Dentist" })).status).toBe(201);
    expect((await outbox("sub.requested")).map((n) => n.userId)).toContain(s.ben.id);
  });

  it("automatic: first to accept gets the class and everyone is told", async () => {
    const { s, sessionId } = await classFor("automatic");
    const req = await s.ana.call("POST", "/substitute-requests", { sessionId });
    const res = await s.ben.call("POST", `/substitute-requests/${req.body.id}/accept`);
    expect(res.body.status).toBe("filled");
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body.instructorId).toBe(s.ben.id);
    expect((await outbox("instructor.removed")).map((n) => n.userId)).toContain(s.ana.id);
    expect((await outbox("instructor.assigned")).map((n) => n.userId)).toContain(s.ben.id);
    expect((await outbox("instructor.changed_for_client")).map((n) => n.userId)).toContain(s.c1.id);
  });

  it("manual: acceptances wait for an admin to approve", async () => {
    const { s, sessionId } = await classFor("manual");
    const req = await s.ana.call("POST", "/substitute-requests", { sessionId });
    expect((await s.ana.call("POST", `/substitute-requests/${req.body.id}/accept`)).status).toBe(400); // can't cover your own class
    const accepted = await s.ben.call("POST", `/substitute-requests/${req.body.id}/accept`);
    expect(accepted.body.status).toBe("awaiting_approval");
    expect((await outbox("sub.awaiting_approval")).map((n) => n.userId)).toContain(s.owner.id);
    expect((await s.ben.call("POST", `/substitute-requests/${req.body.id}/approve`, { instructorId: s.ben.id })).status).toBe(403);
    const approved = await s.owner.call("POST", `/substitute-requests/${req.body.id}/approve`, { instructorId: s.ben.id });
    expect(approved.body.status).toBe("filled");
  });
});

describe("the cover requests page", () => {
  it("lists each request with the class, who asked, who was asked and their replies", async () => {
    const { s, sessionId } = await classFor("manual");
    const req = await s.ana.call("POST", "/substitute-requests", { sessionId, reason: "Physio" });
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body.coverRequest).toMatchObject({ id: req.body.id, status: "open" });
    await s.ben.call("POST", `/substitute-requests/${req.body.id}/accept`);

    const [mine] = (await s.owner.call("GET", "/substitute-requests")).body;
    expect(mine).toMatchObject({
      id: req.body.id, status: "awaiting_approval", reason: "Physio", requestedByName: expect.stringMatching(/^Ana /), originalInstructorName: expect.stringMatching(/^Ana /), arrangedByManager: false,
      session: { sessionId, className: "Reformer Pilates", startsAt: expect.any(String), color: "#4F46E5" },
      asked: [{ id: s.ben.id, name: expect.stringMatching(/^Ben /), reply: "accepted" }],
    });
    // Ben sees it as asked of him, with his reply; Ana sees her own request.
    expect((await s.ben.call("GET", "/substitute-requests")).body[0]).toMatchObject({ youWereAsked: true, yourReply: "accepted" });
    expect((await s.ana.call("GET", "/substitute-requests")).body[0]).toMatchObject({ youWereAsked: false, yourReply: null });

    // Filled: on the "Covered" list while the class is still to come, and off the open list.
    await s.owner.call("POST", `/substitute-requests/${req.body.id}/approve`, { instructorId: s.ben.id });
    expect((await s.owner.call("GET", "/substitute-requests")).body).toEqual([]);
    expect((await s.owner.call("GET", "/substitute-requests?status=filled&upcoming=true")).body[0]).toMatchObject({ filledByName: expect.stringMatching(/^Ben /), status: "filled" });
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body.coverRequest).toBeNull();
  });
});

describe("assigning cover straight away", () => {
  it("an owner puts someone on a class as cover with no request first, and everyone is told", async () => {
    const { s, sessionId } = await classFor("manual");
    expect((await s.ana.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id })).status).toBe(403);
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ana.id })).status).toBe(400); // already teaching it

    const r = await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "filled", filledBy: s.ben.id });
    const cls = (await s.owner.call("GET", `/sessions/${sessionId}`)).body;
    expect(cls).toMatchObject({ instructorId: s.ben.id, coverForInstructorId: s.ana.id, coverRequest: null });
    expect((await outbox("instructor.assigned")).map((n) => n.userId)).toContain(s.ben.id);
    expect((await outbox("instructor.removed")).map((n) => n.userId)).toContain(s.ana.id);
    expect((await outbox("instructor.changed_for_client")).map((n) => n.userId)).toContain(s.c1.id);
    // The owner did it, so isn't told it's done.
    expect((await outbox("sub.filled")).map((n) => n.userId)).not.toContain(s.owner.id);
    // It shows under Covered like any other.
    expect((await s.owner.call("GET", "/substitute-requests?status=filled&upcoming=true")).body.map((x: { sessionId: string }) => x.sessionId)).toEqual([sessionId]);
  });

  it("fills a request that's already open, and asks first if they're teaching then", async () => {
    const { s, sessionId } = await classFor("manual");
    const req = await s.ana.call("POST", "/substitute-requests", { sessionId });
    // Ben already teaches another class at the same time.
    const other = await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId: s.ben.id, capacity: 10, durationMinutes: 50, date: dayOffset(2), startTime: "07:00", acknowledge: ["room_double_booked", "possible_duplicate"] });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const asked = await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id });
    expect(asked.status).toBe(409);
    expect(asked.body.error.flags.map((f: { code: string }) => f.code)).toContain("instructor_double_booked");
    const done = await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id, acknowledge: ["instructor_double_booked"] });
    expect(done.body).toMatchObject({ id: req.body.id, status: "filled", filledBy: s.ben.id });
  });
});

describe("changing and ending cover", () => {
  const covered = async () => {
    const { s, sessionId } = await classFor("manual");
    const cara = await person(s.orgId, "instructor", "Cara");
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id })).status).toBe(200);
    await pool.query("delete from notifications"); // just what happens next
    return { s, sessionId, cara };
  };
  const coveredList = async (s: Awaited<ReturnType<typeof studio>>) =>
    (await s.owner.call("GET", "/substitute-requests?status=filled&upcoming=true")).body as { sessionId: string; filledBy: string; filledByName: string }[];
  const told = async (template: string) => [...new Set((await outbox(template)).map((n) => n.userId))];
  const records = async (sessionId: string) =>
    (await pool.query("select status, filled_by from substitute_requests where session_id = $1 order by created_at", [sessionId])).rows;

  it("changes who covers: the class and the record move to the new instructor, still as cover for the usual one", async () => {
    const { s, sessionId, cara } = await covered();
    // Not the usual instructor (that's ending cover), and not whoever's already covering.
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ana.id })).body.error.code).toBe("usual_instructor");
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id })).body.error.code).toBe("already_teaching");
    const options = (await s.owner.call("GET", `/sessions/${sessionId}/cover-options`)).body.options.map((o: { id: string }) => o.id);
    expect(options).toEqual([cara.id]);

    const r = await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: cara.id });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body).toMatchObject({ instructorId: cara.id, coverForInstructorId: s.ana.id });
    expect(await coveredList(s)).toMatchObject([{ sessionId, filledBy: cara.id }]);
    expect(await records(sessionId)).toEqual([{ status: "filled", filled_by: cara.id }]);
    expect((await told("instructor.removed"))).toEqual([s.ben.id]);
    expect((await told("instructor.assigned"))).toEqual([cara.id]);
  });

  it("ends cover: the usual instructor is back, everyone's told, and it leaves Covered", async () => {
    const { s, sessionId } = await covered();
    expect((await s.ana.call("POST", `/sessions/${sessionId}/cover/end`, {})).status).toBe(403);
    const r = await s.owner.call("POST", `/sessions/${sessionId}/cover/end`, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body).toMatchObject({ instructorId: s.ana.id, coverForInstructorId: null });
    expect(await coveredList(s)).toEqual([]);
    expect(await records(sessionId)).toEqual([{ status: "ended", filled_by: s.ben.id }]);
    expect((await told("instructor.removed"))).toEqual([s.ben.id]);
    expect((await told("instructor.assigned"))).toEqual([s.ana.id]);
    expect((await told("instructor.changed_for_client"))).toEqual([s.c1.id]);
    // Nothing left to end, and cover can be arranged again.
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover/end`, {})).body.error.code).toBe("not_covered");
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover`, { instructorId: s.ben.id })).status).toBe(200);
    expect(await coveredList(s)).toMatchObject([{ sessionId, filledBy: s.ben.id }]);
  });

  it("asks first if the usual instructor now teaches elsewhere at that time", async () => {
    const { s, sessionId } = await covered();
    const other = await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId: s.ana.id, capacity: 10, durationMinutes: 50, date: dayOffset(2), startTime: "07:00", acknowledge: ["room_double_booked", "possible_duplicate"] });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    const asked = await s.owner.call("POST", `/sessions/${sessionId}/cover/end`, {});
    expect(asked.status).toBe(409);
    expect(asked.body.error.flags.map((f: { code: string }) => f.code)).toContain("instructor_double_booked");
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cover/end`, { acknowledge: ["instructor_double_booked"] })).status).toBe(200);
  });

  it("Edit keeps the cover record in step", async () => {
    const { s, sessionId, cara } = await covered();
    // Edit marking Cara as cover instead: the record follows.
    expect((await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: cara.id }, asCover: true })).status).toBe(200);
    expect(await coveredList(s)).toMatchObject([{ sessionId, filledBy: cara.id }]);
    // Edit giving it to Cara for good, not as cover: asks first, then the cover ends.
    const edit = await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ben.id } });
    expect(edit.status).toBe(409);
    expect(edit.body.error.flags[0]).toMatchObject({ code: "cover_replaced", message: expect.stringMatching(/^Cara .* is covering this class for Ana .*\. This ends the cover, and Ben .* teaches it instead\.$/) });
    expect((await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ben.id }, acknowledge: ["cover_replaced"] })).status).toBe(200);
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body).toMatchObject({ instructorId: s.ben.id, coverForInstructorId: null });
    expect(await coveredList(s)).toEqual([]);
    expect((await records(sessionId)).map((r) => r.status)).toEqual(["ended"]);
  });

  it("Edit back to the usual instructor ends cover without asking; Edit as cover records it", async () => {
    const { s, sessionId } = await covered();
    expect((await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ana.id } })).status).toBe(200);
    expect(await coveredList(s)).toEqual([]);
    expect((await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ben.id }, asCover: true })).status).toBe(200);
    expect(await coveredList(s)).toMatchObject([{ sessionId, filledBy: s.ben.id }]);
    expect((await records(sessionId)).map((r) => r.status)).toEqual(["ended", "filled"]);
  });

  it("Edit while cover is being arranged fills or cancels the request", async () => {
    const { s, sessionId } = await classFor("manual");
    const cara = await person(s.orgId, "instructor", "Cara");
    const req = await s.ana.call("POST", "/substitute-requests", { sessionId });
    const asked = await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ben.id }, asCover: true });
    expect(asked.body.error.flags.map((f: { code: string }) => f.code)).toContain("cover_request_closed");
    await pool.query("delete from notifications");
    expect((await s.owner.call("PATCH", `/sessions/${sessionId}`, { changes: { instructorId: s.ben.id }, asCover: true, acknowledge: ["cover_request_closed"] })).status).toBe(200);
    expect(await records(sessionId)).toEqual([{ status: "filled", filled_by: s.ben.id }]);
    expect((await s.owner.call("GET", `/sessions/${sessionId}`)).body.coverRequest).toBeNull();
    expect((await told("sub.no_longer_needed"))).toEqual([cara.id]);
    expect(req.body.id).toBeTruthy();

    // A permanent change cancels it.
    const { s: s2, sessionId: other } = await classFor("manual");
    await s2.ana.call("POST", "/substitute-requests", { sessionId: other });
    expect((await s2.owner.call("PATCH", `/sessions/${other}`, { changes: { instructorId: s2.ben.id }, acknowledge: ["cover_request_closed"] })).status).toBe(200);
    expect(await records(other)).toEqual([{ status: "cancelled", filled_by: null }]);
  });

  it("a cancelled class leaves Covered", async () => {
    const { s, sessionId } = await covered();
    const c = await s.owner.call("POST", `/sessions/${sessionId}/cancel`, {});
    expect(c.status, JSON.stringify(c.body)).toBe(409);
    expect((await s.owner.call("POST", `/sessions/${sessionId}/cancel`, { acknowledge: c.body.error.flags.map((f: { code: string }) => f.code) })).status).toBe(200);
    expect(await coveredList(s)).toEqual([]);
  });
});
