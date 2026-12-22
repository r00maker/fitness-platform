/**
 * Cover for several classes at once: an instructor away for a few days, or back early.
 *  - The plan lists someone's upcoming classes in a date range, each with its cover state and
 *    (for owners and admins) who could cover it.
 *  - Owners and admins assign cover, ask instructors first, or end cover for many classes in one
 *    go; instructors ask for cover on several of their own classes. Each class goes through the
 *    same steps as doing it one at a time, all in one transaction: any warnings are gathered and
 *    asked once, and nothing is saved unless all of it is. Each person gets one message per kind
 *    (one email and push listing their classes), not one per class.
 */
import { and, eq, inArray } from "drizzle-orm";
import { can } from "@studio/shared";
import type { DbOrTx } from "../../db/client.js";
import { classTypes, substituteRequests } from "../../db/schema.js";
import { AppError, badRequest, forbidden } from "../../lib/errors.js";
import type { Flags } from "../../lib/flags.js";
import type { AuthContext } from "../../plugins/auth.js";
import { describeSession, findOverlaps, getSession, staffIds, userName, type SessionRow } from "../sessions/context.js";
import { findSessions } from "../sessions/service.js";
import { inOneMessage } from "../notifications/outbox.js";
import { coverDirectly, coverOptions, createSubRequest, endCover } from "./service.js";

const isManager = (a: AuthContext) => can(a.role, "manageCover");
/** Enough for a few weeks away; more is better done as a permanent change. */
export const MAX_COVER_CLASSES = 60;

/** Which class a problem is about, so a message about one of many classes says which. */
async function aboutClass<T>(db: DbOrTx, orgId: string, sessionId: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (!(e instanceof AppError) || e.status === 409) throw e;
    const d = await getSession(db, orgId, sessionId).then((s) => describeSession(db, s), () => null);
    throw d ? new AppError(e.status, e.code, `${d.className}, ${d.displayDate} at ${d.localTime}: ${e.message}`, e.details) : e;
  }
}

export async function coverPlan(db: DbOrTx, auth: AuthContext, input: { instructorId: string; from: string; to: string }, now = new Date()) {
  const self = auth.role === "instructor" && input.instructorId === auth.userId;
  if (!isManager(auth) && !self) throw forbidden("You can only ask for cover on classes you teach.");
  if (input.to < input.from) throw badRequest("dates", "The end date is before the start date.");
  const teachers = await staffIds(db, auth.orgId, ["owner", "admin", "instructor"]);
  if (!teachers.includes(input.instructorId)) throw badRequest("instructor", "Choose someone on your team.");
  const theirs = (await findSessions(db, auth.orgId, { from: input.from, to: input.to, kind: "all" }, now)).filter(
    (s) => s.instructorId === input.instructorId || s.coverForInstructorId === input.instructorId,
  );
  if (theirs.length > MAX_COVER_CLASSES) throw badRequest("too_many", `That's ${theirs.length} classes. Choose a shorter range (up to ${MAX_COVER_CLASSES} classes at a time).`);
  const open = theirs.length
    ? await db
        .select({ sessionId: substituteRequests.sessionId })
        .from(substituteRequests)
        .where(and(inArray(substituteRequests.sessionId, theirs.map((s) => s.id)), inArray(substituteRequests.status, ["open", "awaiting_approval"])))
    : [];
  const requested = new Set(open.map((r) => r.sessionId));
  const colors = new Map((await db.select({ id: classTypes.id, color: classTypes.color }).from(classTypes).where(eq(classTypes.orgId, auth.orgId))).map((t) => [t.id, t.color]));

  const classes = [];
  for (const s of theirs) {
    const d = await describeSession(db, s);
    const covered = s.coverForInstructorId === input.instructorId;
    const state = covered ? "covered" : requested.has(s.id) ? "requested" : "needs_cover";
    classes.push({
      id: s.id,
      className: d.className,
      displayDate: d.displayDate,
      localDate: d.localDate,
      localTime: d.localTime,
      locationName: d.locationName,
      startsAt: s.startsAt,
      color: colors.get(s.classTypeId) ?? null,
      state,
      coveredByName: covered && s.instructorId ? await userName(db, s.instructorId) : null,
      ...(isManager(auth) ? await coverOptions(db, auth, s.id) : {}),
    });
  }
  return { instructorId: input.instructorId, instructorName: await userName(db, input.instructorId), classes };
}

/** Owners and admins: give each class to someone now (or change who covers it). */
export async function assignMany(tx: DbOrTx, auth: AuthContext, assignments: { sessionId: string; instructorId: string }[], flags: Flags, now = new Date()) {
  if (!isManager(auth)) throw forbidden("Your studio's admin arranges who covers.");
  if (new Set(assignments.map((a) => a.sessionId)).size !== assignments.length) throw badRequest("duplicate", "Each class can only be given to one person.");
  await inOneMessage(tx, async () => {
    for (const a of assignments) await aboutClass(tx, auth.orgId, a.sessionId, () => coverDirectly(tx, auth, a.sessionId, a.instructorId, flags, now));
  });
  return { covered: assignments.length };
}

/** Owners and admins: end cover on several classes, so the usual instructor teaches them again. */
export async function endMany(tx: DbOrTx, auth: AuthContext, sessionIds: string[], flags: Flags, now = new Date()) {
  if (!isManager(auth)) throw forbidden("Your studio's admin arranges who covers.");
  await inOneMessage(tx, async () => {
    for (const id of new Set(sessionIds)) await aboutClass(tx, auth.orgId, id, () => endCover(tx, auth, id, flags, now));
  });
  return { ended: new Set(sessionIds).size };
}

/**
 * Ask for cover on several classes. Instructors: their own classes, to each class's teaching list.
 * Owners and admins: the instructors chosen, minus anyone teaching that class or busy then (unless
 * that leaves no one, when everyone chosen is asked).
 */
export async function requestMany(tx: DbOrTx, auth: AuthContext, input: { sessionIds: string[]; reason?: string; invitedInstructorIds?: string[] }, now = new Date()) {
  const ids = [...new Set(input.sessionIds)];
  const made: unknown[] = [];
  await inOneMessage(tx, async () => {
    for (const sessionId of ids) {
      made.push(
        await aboutClass(tx, auth.orgId, sessionId, async () => {
          let invited: string[] | undefined;
          if (input.invitedInstructorIds?.length) {
            if (!isManager(auth)) throw forbidden("Your studio's admin arranges who covers. Just send the request and you'll be told once it's sorted.");
            const s: SessionRow = await getSession(tx, auth.orgId, sessionId);
            const others = input.invitedInstructorIds.filter((id) => id !== s.instructorId);
            const free = [];
            for (const id of others) if (!(await findOverlaps(tx, auth.orgId, { instructorId: id, startsAt: s.startsAt, endsAt: s.endsAt, excludeIds: [s.id] })).length) free.push(id);
            invited = free.length ? free : others;
            if (!invited.length) throw badRequest("no_one_to_ask", "Choose at least one instructor who doesn't teach this class.");
          }
          return createSubRequest(tx, auth, { sessionId, reason: input.reason, invitedInstructorIds: invited }, now);
        }),
      );
    }
  });
  return { requested: made.length };
}
