import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { app, dayOffset, outbox, person, pool, reset, studio } from "./helpers.js";
import { render } from "../src/modules/notifications/templates.js";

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

describe("cover for several classes", () => {
  const block = async () => {
    const s = await studio({ substituteApproval: "manual" });
    const cara = await person(s.orgId, "instructor", "Cara");
    const mk = async (day: number, time = "07:00", instructorId = s.ana.id) =>
      (await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId, capacity: 10, durationMinutes: 50, date: dayOffset(day), startTime: time, acknowledge: ["room_double_booked", "possible_duplicate"] })).body.id as string;
    const ids = [await mk(2), await mk(3), await mk(4), await mk(5)];
    const later = await mk(12);
    return { s, cara, ids, later, mk };
  };
  const plan = (s: Awaited<ReturnType<typeof studio>>, who: { call: typeof s.owner.call }, instructorId: string, from = dayOffset(1), to = dayOffset(6)) =>
    who.call("GET", `/cover/plan?instructorId=${instructorId}&from=${from}&to=${to}`);
  const statuses = async (ids: string[]) =>
    (await pool.query("select session_id, status, filled_by, invited_instructor_ids from substitute_requests where session_id = any($1)", [ids])).rows;

  it("lists someone's classes in a date range, with their cover state and who could cover", async () => {
    const { s, cara, ids, later } = await block();
    await s.owner.call("POST", `/sessions/${ids[0]}/cover`, { instructorId: s.ben.id });
    await s.ana.call("POST", "/substitute-requests", { sessionId: ids[1] });
    const r = await plan(s, s.owner, s.ana.id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.instructorName).toMatch(/^Ana /);
    expect(r.body.classes.map((c: { id: string }) => c.id)).toEqual(ids); // not the one outside the range
    expect(r.body.classes.map((c: { id: string }) => c.id)).not.toContain(later);
    expect(r.body.classes.map((c: { state: string }) => c.state)).toEqual(["covered", "requested", "needs_cover", "needs_cover"]);
    expect(r.body.classes[0].coveredByName).toMatch(/^Ben /);
    expect(r.body.classes[2].options.map((o: { id: string }) => o.id).sort()).toEqual([s.ben.id, cara.id].sort());
    // Instructors see their own (without the options), not anyone else's.
    const own = await plan(s, s.ana, s.ana.id);
    expect(own.status).toBe(200);
    expect(own.body.classes[2].options).toBeUndefined();
    expect((await plan(s, s.ana, s.ben.id)).status).toBe(403);
    expect((await plan(s, s.owner, s.ana.id, dayOffset(6), dayOffset(1))).status).toBe(400);
  });

  it("assigns cover for a block in one go, asking once about any clash, and all or nothing", async () => {
    const { s, cara, ids, mk } = await block();
    // Ben already teaches at the same time as the third class.
    await mk(4, "07:00", s.ben.id);
    const assignments = [{ sessionId: ids[0], instructorId: s.ben.id }, { sessionId: ids[1], instructorId: s.ben.id }, { sessionId: ids[2], instructorId: s.ben.id }, { sessionId: ids[3], instructorId: cara.id }];
    const asked = await s.owner.call("POST", "/cover/assign", { assignments });
    expect(asked.status).toBe(409);
    expect(asked.body.error.flags).toMatchObject([{ code: "instructor_double_booked", sessionId: ids[2] }]);
    expect(await statuses(ids)).toEqual([]); // nothing saved
    const done = await s.owner.call("POST", "/cover/assign", { assignments, acknowledge: ["instructor_double_booked"] });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect(done.body).toMatchObject({ covered: 4 });
    const covered = (await s.owner.call("GET", "/substitute-requests?status=filled&upcoming=true")).body;
    expect(covered.map((r: { sessionId: string; filledBy: string }) => [r.sessionId, r.filledBy])).toEqual([[ids[0], s.ben.id], [ids[1], s.ben.id], [ids[2], s.ben.id], [ids[3], cara.id]]);
    expect((await plan(s, s.owner, s.ana.id)).body.classes.every((c: { state: string }) => c.state === "covered")).toBe(true);
    // Instructors can't.
    expect((await s.ana.call("POST", "/cover/assign", { assignments: [{ sessionId: ids[0], instructorId: cara.id }] })).status).toBe(403);
  });

  it("says which class a problem is about", async () => {
    const { s, ids } = await block();
    const r = await s.owner.call("POST", "/cover/assign", { assignments: [{ sessionId: ids[0], instructorId: s.ben.id }, { sessionId: ids[1], instructorId: s.ana.id }] });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toMatch(/^Reformer Pilates, \w{3} \d+ \w{3} at 07:00: They're already teaching this class\./);
    expect(await statuses(ids)).toEqual([]);
  });

  it("ends cover on several classes at once", async () => {
    const { s, ids } = await block();
    await s.owner.call("POST", "/cover/assign", { assignments: ids.map((sessionId) => ({ sessionId, instructorId: s.ben.id })) });
    const r = await s.owner.call("POST", "/cover/end", { sessionIds: ids.slice(0, 3) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ ended: 3 });
    expect((await plan(s, s.owner, s.ana.id)).body.classes.map((c: { state: string }) => c.state)).toEqual(["needs_cover", "needs_cover", "needs_cover", "covered"]);
    expect((await s.ana.call("POST", "/cover/end", { sessionIds: [ids[3]] })).status).toBe(403);
  });

  it("asks for cover on several classes: an instructor's own, or an admin's chosen instructors, minus anyone busy", async () => {
    const { s, cara, ids, mk } = await block();
    expect((await s.ben.call("POST", "/substitute-requests/bulk", { sessionIds: ids })).status).toBe(403);
    const mine = await s.ana.call("POST", "/substitute-requests/bulk", { sessionIds: ids.slice(0, 2), reason: "Away for a few days" });
    expect(mine.status, JSON.stringify(mine.body)).toBe(200);
    expect(mine.body).toEqual({ requested: 2 });
    const open = (await s.owner.call("GET", "/substitute-requests")).body;
    expect(open.map((r: { sessionId: string; reason: string }) => [r.sessionId, r.reason])).toEqual([[ids[0], "Away for a few days"], [ids[1], "Away for a few days"]]);
    // Instructors can't choose who's asked.
    expect((await s.ana.call("POST", "/substitute-requests/bulk", { sessionIds: [ids[2]], invitedInstructorIds: [s.ben.id] })).status).toBe(403);

    await mk(5, "07:00", s.ben.id); // Ben is busy at the time of the fourth class
    const asked = await s.owner.call("POST", "/substitute-requests/bulk", { sessionIds: ids.slice(2), invitedInstructorIds: [s.ben.id, cara.id] });
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const rows = await statuses(ids.slice(2));
    const invited = new Map(rows.map((r) => [r.session_id, (r.invited_instructor_ids as string[]).sort()]));
    expect(invited.get(ids[2])).toEqual([s.ben.id, cara.id].sort());
    expect(invited.get(ids[3])).toEqual([cara.id]);
  });
});

describe("one message for several classes", () => {
  const clearOutbox = () => pool.query("delete from notifications");
  const setup = async () => {
    const s = await studio({ substituteApproval: "manual" });
    const mk = async (day: number) =>
      (await s.owner.call("POST", "/sessions", { classTypeId: s.classTypeId, locationId: s.locationId, instructorId: s.ana.id, capacity: 10, durationMinutes: 50, date: dayOffset(day), startTime: "07:00", acknowledge: ["possible_duplicate"] })).body.id as string;
    const ids = [await mk(2), await mk(3), await mk(4)];
    await s.c1.call("POST", "/bookings", { sessionId: ids[0] });
    await s.c1.call("POST", "/bookings", { sessionId: ids[1] });
    await s.c2.call("POST", "/bookings", { sessionId: ids[2] });
    await clearOutbox();
    return { s, ids };
  };
  /** Each person's messages of one kind: how many there are, and how many classes each covers. */
  const sent = async (template: string, userId: string) => {
    const rows = (await outbox(template)).filter((n) => n.userId === userId);
    return { emails: rows.filter((n) => n.channel === "email").length, pushes: rows.filter((n) => n.channel === "push").length, classes: rows.map((n) => (n.data as { many?: unknown[] }).many?.length ?? 1) };
  };

  it("covering a block sends each person one email and push listing their classes", async () => {
    const { s, ids } = await setup();
    expect((await s.owner.call("POST", "/cover/assign", { assignments: ids.map((sessionId) => ({ sessionId, instructorId: s.ben.id })) })).status).toBe(200);
    expect(await sent("instructor.assigned", s.ben.id)).toEqual({ emails: 1, pushes: 1, classes: [3, 3] });
    expect(await sent("instructor.removed", s.ana.id)).toEqual({ emails: 1, pushes: 1, classes: [3, 3] });
    expect(await sent("instructor.changed_for_client", s.c1.id)).toEqual({ emails: 1, pushes: 1, classes: [2, 2] });
    // One class is an ordinary message.
    expect(await sent("instructor.changed_for_client", s.c2.id)).toEqual({ emails: 1, pushes: 1, classes: [1, 1] });
    const [single] = (await outbox("instructor.changed_for_client")).filter((n) => n.userId === s.c2.id);
    expect((single!.data as { many?: unknown }).many).toBeUndefined();

    const [email] = (await outbox("instructor.assigned")).filter((n) => n.channel === "email");
    const msg = render("instructor.assigned", email!.data as Record<string, unknown>);
    expect(msg.subject).toBe("You're teaching 3 classes");
    expect(msg.body.split("\n")).toHaveLength(4);
    expect(msg.body).toMatch(/^You've been added as the instructor for:\n- Reformer Pilates on .* at 07:00 at Central\n/);
    expect(msg.pushBody).toMatch(/^You're teaching 3 classes, from Reformer Pilates on /);

    // Ending cover on them is one message each too.
    await clearOutbox();
    expect((await s.owner.call("POST", "/cover/end", { sessionIds: ids })).status).toBe(200);
    expect(await sent("instructor.removed", s.ben.id)).toEqual({ emails: 1, pushes: 1, classes: [3, 3] });
    expect(await sent("instructor.assigned", s.ana.id)).toEqual({ emails: 1, pushes: 1, classes: [3, 3] });
  });

  it("asking for cover on several classes sends each instructor asked one message, with the note once", async () => {
    const { s, ids } = await setup();
    expect((await s.ana.call("POST", "/substitute-requests/bulk", { sessionIds: ids.slice(0, 2), reason: "Away for a few days" })).status).toBe(200);
    expect(await sent("sub.requested", s.ben.id)).toEqual({ emails: 1, pushes: 1, classes: [2, 2] });
    expect(await sent("sub.request_made", s.owner.id)).toEqual({ emails: 1, pushes: 1, classes: [2, 2] });
    const [email] = (await outbox("sub.requested")).filter((n) => n.channel === "email");
    const msg = render("sub.requested", email!.data as Record<string, unknown>);
    expect(msg.subject).toBe("Cover needed: 2 classes");
    expect(msg.body).toMatch(/^Ana .* is looking for someone to cover:\n- .*\n- .*\n\nNote: Away for a few days\.\n\nOpen the app to accept the ones you can take\.$/);
  });

  it("anything without its own wording lists each message, and a failed batch sends nothing", async () => {
    const msg = render("sub.awaiting_approval", { many: [{ instructorName: "Ben", className: "Mat", displayDate: "Mon 1 Jan", localTime: "07:00" }, { instructorName: "Ben", className: "Mat", displayDate: "Tue 2 Jan", localTime: "07:00" }] });
    expect(msg.subject).toBe("Cover offered: Mat on Mon 1 Jan at 07:00 (and 1 more)");
    expect(msg.body.split("\n\n")).toHaveLength(2);

    const { s, ids } = await setup();
    // The second class can't be given to Ana (she teaches it), so nothing is saved or sent.
    const r = await s.owner.call("POST", "/cover/assign", { assignments: [{ sessionId: ids[0], instructorId: s.ben.id }, { sessionId: ids[1], instructorId: s.ana.id }] });
    expect(r.status).toBe(400);
    expect(await outbox()).toEqual([]);
  });
});
