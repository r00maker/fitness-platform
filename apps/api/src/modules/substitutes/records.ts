/**
 * Keeping the cover record in step with the class. A class's "cover for" marker and its filled
 * cover request must always agree, however the instructor was changed (approve, assign, change or
 * end cover, or Edit): while a class is covered it has exactly one filled request naming who
 * covers; once it isn't, that request is "ended".
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import type { DbOrTx } from "../../db/client.js";
import { substituteRequests } from "../../db/schema.js";
import type { AuthContext } from "../../plugins/auth.js";
import { notify } from "../notifications/outbox.js";
import { describeSession, getOrg, staffIds, type SessionRow } from "../sessions/context.js";

type RequestRow = typeof substituteRequests.$inferSelect;

/** Who a request went to (everyone who teaches, if no one was chosen), minus the instructor it's for. */
export async function invitees(tx: DbOrTx, r: Pick<RequestRow, "orgId" | "invitedInstructorIds" | "originalInstructorId">) {
  const ids = r.invitedInstructorIds.length ? r.invitedInstructorIds : await staffIds(tx, r.orgId, ["instructor"]);
  return ids.filter((id) => id !== r.originalInstructorId);
}

/**
 * The instructor was changed through Edit while cover was being arranged: the request is filled
 * (if the new instructor is covering) or cancelled, and everyone else asked is told it's sorted.
 * Returns the request's id if it's now the class's cover record.
 */
export async function closeOpenRequest(tx: DbOrTx, r: RequestRow, s: SessionRow, now: Date) {
  const covering = !!s.coverForInstructorId && !!s.instructorId;
  await tx
    .update(substituteRequests)
    .set(covering ? { status: "filled", filledBy: s.instructorId, resolvedAt: now } : { status: "cancelled", resolvedAt: now })
    .where(eq(substituteRequests.id, r.id));
  const info = { ...(await describeSession(tx, s)), requestId: r.id };
  await notify(tx, { orgId: r.orgId, userIds: (await invitees(tx, r)).filter((id) => id !== s.instructorId), template: "sub.no_longer_needed", data: info });
  return covering ? r.id : undefined;
}

/** The class's open cover request, if cover is being arranged. */
export async function openCoverRequest(tx: DbOrTx, sessionId: string) {
  const [open] = await tx
    .select()
    .from(substituteRequests)
    .where(and(eq(substituteRequests.sessionId, sessionId), inArray(substituteRequests.status, ["open", "awaiting_approval"])))
    .for("update");
  return open ?? null;
}

/**
 * Call after changing who teaches `s` (already saved). `keepId`: a request the caller has just
 * marked filled for this change, so it's the one kept.
 */
export async function syncCoverRecord(tx: DbOrTx, auth: AuthContext, s: SessionRow, now: Date, keepId?: string) {
  const filled = await tx
    .select()
    .from(substituteRequests)
    .where(and(eq(substituteRequests.sessionId, s.id), eq(substituteRequests.status, "filled")))
    .orderBy(desc(substituteRequests.resolvedAt));
  const end = (ids: string[]) =>
    ids.length ? tx.update(substituteRequests).set({ status: "ended", updatedAt: now }).where(inArray(substituteRequests.id, ids)) : null;

  if (!s.coverForInstructorId || !s.instructorId) {
    await end(filled.map((r) => r.id));
    return null;
  }
  const keep = keepId ?? filled[0]?.id;
  await end(filled.filter((r) => r.id !== keep).map((r) => r.id));
  if (keep) {
    // Says who covers now, and for whom (if the cover instructor asked for cover in turn, it's still for the usual one).
    await tx
      .update(substituteRequests)
      .set({ filledBy: s.instructorId, originalInstructorId: s.coverForInstructorId, resolvedAt: now })
      .where(eq(substituteRequests.id, keep));
    return keep;
  }
  const org = await getOrg(tx, auth.orgId);
  const [row] = await tx
    .insert(substituteRequests)
    .values({
      orgId: auth.orgId,
      sessionId: s.id,
      requestedBy: auth.userId,
      originalInstructorId: s.coverForInstructorId,
      approvalMode: org.substituteApproval,
      invitedInstructorIds: [s.instructorId],
      status: "filled",
      filledBy: s.instructorId,
      resolvedAt: now,
    })
    .returning();
  return row!.id;
}
