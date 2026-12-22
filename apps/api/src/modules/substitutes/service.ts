/**
 * Substitute (cover) requests.
 *  - Instructors can ask for cover on their own classes, but don't choose who covers:
 *    their request goes to the class's teaching list (set by admins) and admins are told.
 *  - Admins can ask for cover on any class and choose exactly who is asked, or assign someone directly.
 *  - Invited instructors (or everyone who teaches, if there's no list) get email + push.
 *  - "Automatic" studios: the first instructor to accept gets the class.
 *    "Manual" studios: acceptances are collected and an admin picks one.
 *  - Admins can change who covers, or end cover (the usual instructor is back), until the class starts.
 *  - However the instructor changes, the cover record is kept in step (see records.ts).
 */
import { and, eq, gt, inArray } from "drizzle-orm";
import { can } from "@studio/shared";
import type { DbOrTx } from "../../db/client.js";
import { classSessions, classTypeInstructors, classTypes, substituteRequests, substituteResponses, users } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import type { AuthContext } from "../../plugins/auth.js";
import { notify } from "../notifications/outbox.js";
import type { Flags } from "../../lib/flags.js";
import { checkInstructorListed, checkSlot } from "../checks/session-checks.js";
import { findOverlaps } from "../sessions/context.js";
import { describeSession, getOrg, getSession, locationZone, lockSession, staffIds, userName, type SessionRow } from "../sessions/context.js";
import { notifyInstructorChange } from "../sessions/service.js";
import { invitees, openCoverRequest, syncCoverRecord } from "./records.js";

type RequestRow = typeof substituteRequests.$inferSelect;
const isManager = (a: AuthContext) => can(a.role, "manageCover");

async function getRequest(tx: DbOrTx, orgId: string, id: string): Promise<RequestRow> {
  const [r] = await tx
    .select()
    .from(substituteRequests)
    .where(and(eq(substituteRequests.id, id), eq(substituteRequests.orgId, orgId)))
    .for("update");
  if (!r) throw notFound("cover request");
  return r;
}

export async function createSubRequest(tx: DbOrTx, auth: AuthContext, input: { sessionId: string; reason?: string; invitedInstructorIds?: string[] }, now = new Date()) {
  const s = await lockSession(tx, auth.orgId, input.sessionId);
  if (!isManager(auth) && !(auth.role === "instructor" && s.instructorId === auth.userId)) {
    throw forbidden("You can only ask for cover on classes you teach.");
  }
  if (s.status !== "scheduled" || s.startsAt <= now) throw conflict("class_not_upcoming", "Cover can only be requested for upcoming classes.");
  if (input.invitedInstructorIds?.length && !isManager(auth)) {
    throw forbidden("Your studio's admin arranges who covers. Just send the request and you'll be told once it's sorted.");
  }

  const org = await getOrg(tx, auth.orgId);
  const instructors = new Set(await staffIds(tx, auth.orgId, ["owner", "admin", "instructor"]));
  for (const id of input.invitedInstructorIds ?? []) if (!instructors.has(id)) throw notFound("instructor");
  // No one chosen: ask the class type's teaching list if the studio keeps one, otherwise every instructor.
  const invited = input.invitedInstructorIds?.length ? input.invitedInstructorIds : (await teachingList(tx, s.classTypeId)).filter((id) => id !== s.instructorId);

  const [r] = await tx
    .insert(substituteRequests)
    .values({
      orgId: auth.orgId,
      sessionId: s.id,
      requestedBy: auth.userId,
      originalInstructorId: s.instructorId,
      reason: input.reason ?? null,
      approvalMode: org.substituteApproval,
      invitedInstructorIds: invited,
    })
    .onConflictDoNothing()
    .returning();
  if (!r) throw conflict("already_requested", "Cover has already been requested for this class.");

  const info = await describeSession(tx, s);
  const requesterName = await userName(tx, auth.userId);
  await notify(tx, {
    orgId: auth.orgId,
    userIds: await invitees(tx, r),
    template: "sub.requested",
    data: { ...info, requestId: r.id, reason: input.reason, requesterName },
  });
  // Admins hear about every request an instructor makes, so they can step in and choose.
  if (!isManager(auth)) {
    await notify(tx, {
      orgId: auth.orgId,
      userIds: await staffIds(tx, auth.orgId, ["owner", "admin"]),
      template: "sub.request_made",
      data: { ...info, requestId: r.id, reason: input.reason, requesterName },
    });
  }
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "sub.requested", entityType: "substitute_request", entityId: r.id });
  return r;
}

/** Warn (not block) if the cover instructor is already teaching at that time. */
async function checkCover(tx: DbOrTx, orgId: string, flags: Flags, s: SessionRow, instructorId: string) {
  const zone = await locationZone(tx, orgId, s.locationId);
  await checkSlot(tx, orgId, flags, zone, { sessionId: s.id, instructorId, startsAt: s.startsAt, endsAt: s.endsAt, excludeIds: [s.id] });
}

/**
 * Put someone on the class: as cover for the usual instructor, or the usual instructor back (which
 * ends cover). Keeps the cover record in step and tells the instructors and booked clients.
 */
async function putOnClass(tx: DbOrTx, auth: AuthContext, s: SessionRow, instructorId: string, flags: Flags, now: Date, keepId?: string) {
  await checkCover(tx, auth.orgId, flags, s, instructorId);
  await checkInstructorListed(tx, flags, { sessionId: s.id, classTypeId: s.classTypeId, instructorId });
  const usual = s.coverForInstructorId ?? s.instructorId;
  const [updated] = await tx
    .update(classSessions)
    .set({ instructorId, coverForInstructorId: instructorId === usual ? null : usual })
    .where(eq(classSessions.id, s.id))
    .returning();
  await syncCoverRecord(tx, auth, updated!, now, keepId);
  await notifyInstructorChange(tx, auth.orgId, updated!, s.instructorId, { notifyClients: true, actorId: "" });
  return updated!;
}

/** Fill a cover request: put the new instructor on the class and tell everyone involved. */
async function fill(tx: DbOrTx, auth: AuthContext, r: RequestRow, instructorId: string, flags: Flags, now: Date) {
  const s = await lockSession(tx, auth.orgId, r.sessionId);
  const [filled] = await tx
    .update(substituteRequests)
    .set({ status: "filled", filledBy: instructorId, resolvedAt: now })
    .where(eq(substituteRequests.id, r.id))
    .returning();
  const updated = await putOnClass(tx, auth, s, instructorId, flags, now, r.id);

  const info = { ...(await describeSession(tx, updated)), requestId: r.id, instructorName: await userName(tx, instructorId) };
  const admins = await staffIds(tx, auth.orgId, ["owner", "admin"]);
  // Whoever did it (approved, assigned, or accepted first) doesn't need telling.
  const tell = [...new Set([r.requestedBy, ...admins])].filter((id) => id !== instructorId && id !== s.instructorId && id !== auth.userId);
  await notify(tx, { orgId: auth.orgId, userIds: tell, template: "sub.filled", data: info });
  // Anyone else who offered is told it's sorted.
  const others = await tx
    .select({ id: substituteResponses.instructorId })
    .from(substituteResponses)
    .where(and(eq(substituteResponses.requestId, r.id), eq(substituteResponses.accepted, true)));
  await notify(tx, { orgId: auth.orgId, userIds: others.map((o) => o.id).filter((id) => id !== instructorId), template: "sub.no_longer_needed", data: info });
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "sub.filled", entityType: "substitute_request", entityId: r.id, details: { instructorId } });
  return filled!;
}

export async function respondToSubRequest(tx: DbOrTx, auth: AuthContext, requestId: string, accepted: boolean, flags: Flags, now = new Date()) {
  if (!["instructor", "admin", "owner"].includes(auth.role)) throw forbidden();
  const r = await getRequest(tx, auth.orgId, requestId);
  if (!["open", "awaiting_approval"].includes(r.status)) throw conflict("request_closed", "This class no longer needs cover.");
  if (r.originalInstructorId === auth.userId) throw badRequest("own_class", "You can't cover your own class.");
  if (r.invitedInstructorIds.length && !r.invitedInstructorIds.includes(auth.userId)) throw forbidden("You weren't asked to cover this class.");
  const s = await getSession(tx, auth.orgId, r.sessionId);
  if (s.startsAt <= now) throw conflict("class_started", "This class has already started.");
  if (accepted) await checkCover(tx, auth.orgId, flags, s, auth.userId);

  await tx
    .insert(substituteResponses)
    .values({ orgId: auth.orgId, requestId: r.id, instructorId: auth.userId, accepted })
    .onConflictDoUpdate({ target: [substituteResponses.requestId, substituteResponses.instructorId], set: { accepted } });
  if (!accepted) return r;

  if (r.approvalMode === "automatic") return fill(tx, auth, r, auth.userId, flags, now);

  const [updated] = await tx.update(substituteRequests).set({ status: "awaiting_approval" }).where(eq(substituteRequests.id, r.id)).returning();
  await notify(tx, {
    orgId: auth.orgId,
    userIds: await staffIds(tx, auth.orgId, ["owner", "admin"]),
    template: "sub.awaiting_approval",
    data: { ...(await describeSession(tx, s)), requestId: r.id, instructorName: await userName(tx, auth.userId) },
  });
  return updated!;
}

export async function approveSub(tx: DbOrTx, auth: AuthContext, requestId: string, instructorId: string, flags: Flags, now = new Date()) {
  if (!isManager(auth)) throw forbidden();
  const r = await getRequest(tx, auth.orgId, requestId);
  if (!["open", "awaiting_approval"].includes(r.status)) throw conflict("request_closed", "This class no longer needs cover.");
  const [resp] = await tx
    .select()
    .from(substituteResponses)
    .where(and(eq(substituteResponses.requestId, r.id), eq(substituteResponses.instructorId, instructorId), eq(substituteResponses.accepted, true)));
  if (!resp) throw badRequest("not_accepted", "That instructor hasn't offered to cover this class.");
  return fill(tx, auth, r, instructorId, flags, now);
}

/** Admins can also skip the request flow and assign cover directly. */
export async function assignSubDirectly(tx: DbOrTx, auth: AuthContext, requestId: string, instructorId: string, flags: Flags, now = new Date()) {
  if (!isManager(auth)) throw forbidden();
  const r = await getRequest(tx, auth.orgId, requestId);
  if (!["open", "awaiting_approval"].includes(r.status)) throw conflict("request_closed", "This class no longer needs cover.");
  const teachers = await staffIds(tx, auth.orgId, ["owner", "admin", "instructor"]);
  if (!teachers.includes(instructorId)) throw notFound("instructor");
  return fill(tx, auth, r, instructorId, flags, now);
}

async function upcomingForCover(tx: DbOrTx, auth: AuthContext, sessionId: string, now: Date) {
  if (!isManager(auth)) throw forbidden("Your studio's admin arranges who covers.");
  const s = await lockSession(tx, auth.orgId, sessionId);
  if (s.status !== "scheduled" || s.startsAt <= now) throw conflict("class_not_upcoming", "Cover can only be arranged for upcoming classes.");
  return s;
}

/**
 * An owner or admin putting someone on a class as cover straight away, with no request first, or
 * changing who covers a class that's already covered.
 * If cover was requested, that request is filled (and everyone asked is told it's sorted);
 * otherwise the cover is recorded as filled, so it shows under Covered like any other.
 */
export async function coverDirectly(tx: DbOrTx, auth: AuthContext, sessionId: string, instructorId: string, flags: Flags, now = new Date()) {
  const s = await upcomingForCover(tx, auth, sessionId, now);
  if (instructorId === s.instructorId) throw badRequest("already_teaching", "They're already teaching this class. Choose someone else to cover.");
  if (instructorId === s.coverForInstructorId) throw badRequest("usual_instructor", "They usually teach this class. To give it back to them, end cover instead.");
  const teachers = await staffIds(tx, auth.orgId, ["owner", "admin", "instructor"]);
  if (!teachers.includes(instructorId)) throw notFound("instructor");
  const open = await openCoverRequest(tx, s.id);
  if (open) return fill(tx, auth, open, instructorId, flags, now);
  const updated = await putOnClass(tx, auth, s, instructorId, flags, now);
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: s.coverForInstructorId ? "cover.changed" : "cover.assigned", entityType: "session", entityId: s.id, details: { instructorId, from: s.instructorId } });
  return (await tx.select().from(substituteRequests).where(and(eq(substituteRequests.sessionId, updated.id), eq(substituteRequests.status, "filled"))))[0]!;
}

/** An owner or admin ending cover before the class: the usual instructor teaches it again. */
export async function endCover(tx: DbOrTx, auth: AuthContext, sessionId: string, flags: Flags, now = new Date()) {
  const s = await upcomingForCover(tx, auth, sessionId, now);
  const usual = s.coverForInstructorId;
  if (!usual) throw conflict("not_covered", "This class isn't being covered.");
  const teachers = await staffIds(tx, auth.orgId, ["owner", "admin", "instructor"]);
  if (!teachers.includes(usual)) throw conflict("usual_instructor_gone", "The usual instructor is no longer on your team. Change cover to someone else instead.");
  await putOnClass(tx, auth, s, usual, flags, now);
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "cover.ended", entityType: "session", entityId: s.id, details: { coveredBy: s.instructorId } });
  return { sessionId: s.id, instructorId: usual };
}

export async function cancelSubRequest(tx: DbOrTx, auth: AuthContext, requestId: string, now = new Date()) {
  const r = await getRequest(tx, auth.orgId, requestId);
  if (!isManager(auth) && r.requestedBy !== auth.userId) throw forbidden();
  if (!["open", "awaiting_approval"].includes(r.status)) throw conflict("request_closed", "This request is already closed.");
  const [updated] = await tx.update(substituteRequests).set({ status: "cancelled", resolvedAt: now }).where(eq(substituteRequests.id, r.id)).returning();
  const info = { ...(await describeSession(tx, await getSession(tx, auth.orgId, r.sessionId))), requestId: r.id };
  await notify(tx, { orgId: auth.orgId, userIds: await invitees(tx, r), template: "sub.no_longer_needed", data: info });
  return updated!;
}

export async function teachingList(db: DbOrTx, classTypeId: string): Promise<string[]> {
  const rows = await db.select({ id: classTypeInstructors.instructorId }).from(classTypeInstructors).where(eq(classTypeInstructors.classTypeId, classTypeId));
  return rows.map((r) => r.id);
}

/**
 * Who could cover a class, for the admin's "Arrange cover" screen: every other instructor,
 * marked if they're on the class's teaching list and if they're busy at that time.
 * `suggested` is the default selection (listed and free, or everyone free if there's no list).
 */
export async function coverOptions(db: DbOrTx, auth: AuthContext, sessionId: string) {
  if (!isManager(auth)) throw forbidden("Your studio's admin arranges who covers.");
  const s = await getSession(db, auth.orgId, sessionId);
  const ids = (await staffIds(db, auth.orgId, ["instructor"])).filter((id) => id !== s.instructorId && id !== s.coverForInstructorId);
  const list = new Set(await teachingList(db, s.classTypeId));
  const options = [];
  for (const id of ids) {
    const [u] = await db.select({ f: users.firstName, l: users.lastName, photoUrl: users.photoUrl }).from(users).where(eq(users.id, id));
    const busy = (await findOverlaps(db, auth.orgId, { instructorId: id, startsAt: s.startsAt, endsAt: s.endsAt, excludeIds: [s.id] })).length > 0;
    options.push({ id, name: `${u?.f} ${u?.l}`, photoUrl: u?.photoUrl ?? null, onTeachingList: list.has(id), busy });
  }
  const suggested = options.filter((o) => !o.busy && (list.size === 0 || o.onTeachingList)).map((o) => o.id);
  return { hasTeachingList: list.size > 0, options, suggested };
}

export async function listSubRequests(db: DbOrTx, auth: AuthContext, statuses: RequestRow["status"][], opts: { upcomingOnly?: boolean } = {}, now = new Date()) {
  const rows = await db
    .select({ r: substituteRequests, startsAt: classSessions.startsAt, endsAt: classSessions.endsAt, color: classTypes.color })
    .from(substituteRequests)
    .innerJoin(classSessions, eq(classSessions.id, substituteRequests.sessionId))
    .innerJoin(classTypes, eq(classTypes.id, classSessions.classTypeId))
    .where(and(eq(substituteRequests.orgId, auth.orgId), inArray(substituteRequests.status, statuses), opts.upcomingOnly ? and(gt(classSessions.endsAt, now), eq(classSessions.status, "scheduled")) : undefined))
    .orderBy(classSessions.startsAt);
  // Instructors see requests they made or were asked to cover.
  const manager = isManager(auth);
  const visible = manager ? rows : rows.filter(({ r }) => r.requestedBy === auth.userId || canSeeRequest(r, auth.userId));
  if (!visible.length) return [];
  const responses = await db
    .select({ requestId: substituteResponses.requestId, instructorId: substituteResponses.instructorId, accepted: substituteResponses.accepted })
    .from(substituteResponses)
    .where(inArray(substituteResponses.requestId, visible.map(({ r }) => r.id)));
  const managers = new Set(await staffIds(db, auth.orgId, ["owner", "admin"]));
  const everyone = await staffIds(db, auth.orgId, ["instructor"]);
  const ids = new Set<string>(everyone);
  for (const { r } of visible) [r.requestedBy, r.originalInstructorId, r.filledBy, ...r.invitedInstructorIds].forEach((id) => id && ids.add(id));
  const people = await db.select({ id: users.id, f: users.firstName, l: users.lastName }).from(users).where(inArray(users.id, [...ids]));
  const name = (id: string | null) => { const u = people.find((p) => p.id === id); return u ? `${u.f} ${u.l}`.trim() : null; };
  // Include the class details, since instructors can't open other people's classes on the calendar.
  return Promise.all(
    visible.map(async ({ r, startsAt, endsAt, color }) => {
      const replies = responses.filter((x) => x.requestId === r.id);
      const reply = (id: string) => { const x = replies.find((y) => y.instructorId === id); return x ? (x.accepted ? "accepted" : "declined") : null; };
      const askedIds = (r.invitedInstructorIds.length ? r.invitedInstructorIds : everyone).filter((id) => id !== r.originalInstructorId);
      return {
        ...r,
        session: { ...(await describeSession(db, await getSession(db, auth.orgId, r.sessionId))), startsAt, endsAt, color },
        requestedByName: name(r.requestedBy),
        /** Asked for by an owner or admin (on the instructor's behalf, or for a class with no instructor). */
        arrangedByManager: managers.has(r.requestedBy),
        originalInstructorName: name(r.originalInstructorId),
        filledByName: name(r.filledBy),
        /** Who was asked, and what each said (accepted, declined, or not yet). */
        asked: askedIds.map((id) => ({ id, name: name(id) ?? "Instructor", reply: reply(id) })),
        /** What the person viewing said, if they were asked. */
        yourReply: reply(auth.userId),
        youWereAsked: askedIds.includes(auth.userId),
      };
    }),
  );
}

/** Whether an instructor has been asked to cover this request. */
export function canSeeRequest(r: Pick<RequestRow, "invitedInstructorIds" | "originalInstructorId">, userId: string) {
  return r.originalInstructorId !== userId && (r.invitedInstructorIds.length === 0 || r.invitedInstructorIds.includes(userId));
}
