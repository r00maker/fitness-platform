import { and, asc, count, eq, inArray, lt } from "drizzle-orm";
import { can, type WaitlistMode, type WaitlistModeSetting } from "@studio/shared";
import type { DbOrTx } from "../../db/client.js";
import { bookings, classSessions, rooms, waitlistEntries } from "../../db/schema.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import type { Flags } from "../../lib/flags.js";
import type { AuthContext } from "../../plugins/auth.js";
import { bookingWindow, weeklyBookings, windowMessage, windowStatus } from "../bookings/rules.js";
import { choosePayment, createBooking } from "../bookings/service.js";
import { assertMemberWithRole, confirmedCount, describeSession, getOrg, heldOfferCount, locationZone, lockSession, userName } from "../sessions/context.js";
import { audit } from "../../lib/audit.js";
import { notify } from "../notifications/outbox.js";
import { DateTime } from "luxon";
import { fillOpenSpots } from "./engine.js";
import { requireWaiver } from "../clients/waivers.js";

export async function joinWaitlist(
  tx: DbOrTx,
  auth: AuthContext,
  input: { sessionId: string; clientId?: string; mode?: WaitlistMode; expiresHoursBeforeStart: number | null; waiver?: { signedName: string } },
  flags: Flags,
  now = new Date(),
) {
  let clientId = auth.userId;
  if (auth.role !== "client") {
    if (!can(auth.role, "manageBookings")) throw forbidden("Only admins can add clients to a waitlist.");
    if (!input.clientId) throw badRequest("client_required", "Choose which client to add.");
    await assertMemberWithRole(tx, auth.orgId, input.clientId, ["client"], "client");
    clientId = input.clientId;
  } else if (input.clientId && input.clientId !== auth.userId) {
    throw forbidden("You can only join the waitlist for yourself.");
  }

  const session = await lockSession(tx, auth.orgId, input.sessionId);
  if (session.status !== "scheduled" || now >= session.startsAt) throw conflict("booking_closed", "This class is no longer taking bookings.");
  if (!session.waitlistEnabled) throw conflict("waitlist_off", "This class doesn't have a waitlist.");

  const org = await getOrg(tx, auth.orgId);
  const mode = waitlistModeFor(org.waitlistModes, input.mode);
  // Waiting stops at the client's cut-off, or when booking closes, whichever is first.
  const zone = await locationZone(tx, auth.orgId, session.locationId);
  const win = bookingWindow(org, session.startsAt, zone);
  const status = windowStatus(now, win);
  if (status !== "open") {
    if (auth.role === "client") throw conflict(status === "closed" ? "booking_closed" : "booking_not_open", windowMessage(status, win, zone, org));
    flags.info({ code: "outside_booking_window", sessionId: session.id, message: `${windowMessage(status, win, zone, org)} You're adding them as an admin, so the rule doesn't apply.` });
  }
  if (org.weeklyBookingLimit != null) {
    const week = await weeklyBookings(tx, auth.orgId, clientId, session.startsAt, zone);
    if (week.count >= org.weeklyBookingLimit) {
      const message = `${auth.role === "client" ? "You've" : "This client has"} reached the studio's limit of ${org.weeklyBookingLimit} ${org.weeklyBookingLimit === 1 ? "class" : "classes"} a week (${week.label}).`;
      if (auth.role === "client") throw conflict("weekly_limit", message);
      flags.confirm({ code: "over_weekly_limit", sessionId: session.id, message });
    }
  }
  const open = session.capacity - (await confirmedCount(tx, session.id)) - (await heldOfferCount(tx, session.id));
  if (open > 0) throw conflict("spots_available", "There's still space in this class – you can book it directly.");

  // They may be booked in automatically later, so the waiver and a package that covers the class are needed now.
  await requireWaiver(tx, auth, org, clientId, input.waiver, flags, session.id);
  await choosePayment(tx, auth, org, clientId, session, {}, flags, now);

  const hours = input.expiresHoursBeforeStart;
  if (hours !== null && !org.waitlistExpiryOptionsHours.includes(hours)) {
    throw badRequest("invalid_expiry", `Pick one of: ${org.waitlistExpiryOptionsHours.map((h) => `${h}h`).join(", ")} before class.`);
  }
  const cutoff = session.startsAt.getTime() - (hours ?? 0) * 3_600_000;
  const expiresAt = new Date(status === "open" ? Math.min(cutoff, win.closesAt.getTime()) : cutoff);
  if (expiresAt <= now) throw badRequest("expiry_passed", "That cut-off has already passed. Pick a shorter one.");

  const [booked] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.sessionId, session.id), eq(bookings.clientId, clientId), eq(bookings.status, "confirmed")));
  if (booked) throw conflict("already_booked", "You're already booked into this class.");

  const [active] = await tx
    .select({ n: count() })
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.sessionId, session.id), inArray(waitlistEntries.status, ["waiting", "offered"])));
  if (session.waitlistCapacity != null && (active?.n ?? 0) >= session.waitlistCapacity) {
    throw conflict("waitlist_full", "The waitlist for this class is full.");
  }

  const [entry] = await tx
    .insert(waitlistEntries)
    .values({ orgId: auth.orgId, sessionId: session.id, clientId, mode, expiresHoursBeforeStart: hours, expiresAt })
    .onConflictDoNothing()
    .returning();
  if (!entry) throw conflict("already_waitlisted", "You're already on the waitlist for this class.");
  return { ...entry, position: await waitlistPosition(tx, entry) };
}

export async function waitlistPosition(db: DbOrTx, entry: { id: string; sessionId: string }): Promise<number> {
  const queue = await db
    .select({ id: waitlistEntries.id })
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.sessionId, entry.sessionId), eq(waitlistEntries.status, "waiting")))
    .orderBy(asc(waitlistEntries.createdAt));
  return queue.findIndex((q) => q.id === entry.id) + 1;
}

async function ownEntry(tx: DbOrTx, auth: AuthContext, entryId: string) {
  const [e] = await tx
    .select()
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.id, entryId), eq(waitlistEntries.orgId, auth.orgId)))
    .for("update");
  if (!e || (auth.role === "client" && e.clientId !== auth.userId)) throw notFound("waitlist spot");
  if (auth.role !== "client" && !can(auth.role, "manageBookings")) throw forbidden();
  return e;
}

/**
 * The waitlist mode to use. When the studio uses one way for everyone, that's it (a client
 * asking for the other way is told plainly). When clients choose, they must pick one.
 */
export function waitlistModeFor(setting: WaitlistModeSetting, asked?: WaitlistMode): WaitlistMode {
  if (setting === "both") {
    if (!asked) throw badRequest("invalid_input", "Some details need fixing.", { fields: { mode: "Choose “Book me in automatically” or “Ask me first”." } });
    return asked;
  }
  if (asked && asked !== setting) {
    throw badRequest("waitlist_mode_not_offered", setting === "automatic" ? "This studio books people in from the waitlist automatically when a spot opens." : "This studio holds an open spot for you to confirm, rather than booking you in automatically.");
  }
  return setting;
}

/** Confirm a held spot ("Ask me first" mode). */
export async function claimOffer(tx: DbOrTx, auth: AuthContext, entryId: string, now = new Date()) {
  const e = await ownEntry(tx, auth, entryId);
  if (e.status !== "offered" || !e.offerExpiresAt || e.offerExpiresAt <= now) {
    throw conflict("offer_expired", "Sorry, this held spot has expired and gone to the next person.");
  }
  return createBooking(tx, auth, { sessionId: e.sessionId, clientId: e.clientId }, undefined, now);
}

export async function declineOffer(tx: DbOrTx, auth: AuthContext, entryId: string, now = new Date()) {
  const e = await ownEntry(tx, auth, entryId);
  if (e.status !== "offered") throw conflict("no_offer", "There's no held spot to decline.");
  await tx.update(waitlistEntries).set({ status: "declined" }).where(eq(waitlistEntries.id, e.id));
  await fillOpenSpots(tx, auth.orgId, e.sessionId, now);
}

export async function leaveWaitlist(tx: DbOrTx, auth: AuthContext, entryId: string, now = new Date()) {
  const e = await ownEntry(tx, auth, entryId);
  if (!["waiting", "offered"].includes(e.status)) throw conflict("not_waiting", "You're not on this waitlist any more.");
  await tx.update(waitlistEntries).set({ status: "left" }).where(eq(waitlistEntries.id, e.id));
  if (e.status === "offered") await fillOpenSpots(tx, auth.orgId, e.sessionId, now);
}

// --- Staff, by hand (owners and admins) ---------------------------------------------------

/** A waiting (or offered) entry staff can act on, with its class. */
async function staffEntry(tx: DbOrTx, auth: AuthContext, entryId: string, now: Date) {
  if (!can(auth.role, "manageBookings")) throw forbidden();
  const e = await ownEntry(tx, auth, entryId);
  if (!["waiting", "offered"].includes(e.status)) throw conflict("not_waiting", "They're not on this waitlist any more.");
  const session = await lockSession(tx, auth.orgId, e.sessionId);
  if (session.status !== "scheduled") throw conflict("class_cancelled", "This class has been cancelled.");
  if (session.endsAt <= now) throw conflict("class_finished", "This class has finished.");
  return { e, session };
}

/**
 * Book someone in from the waitlist now. If the class is full, it asks first and adds a spot
 * for them (never past what the room holds). They're told, as with any staff booking.
 */
export async function bookFromWaitlist(tx: DbOrTx, auth: AuthContext, entryId: string, input: { notifyClient: boolean }, flags: Flags, now = new Date()) {
  const { e, session } = await staffEntry(tx, auth, entryId, now);
  const holding = e.status === "offered" && !!e.offerExpiresAt && e.offerExpiresAt > now;
  const open = session.capacity - (await confirmedCount(tx, session.id)) - (await heldOfferCount(tx, session.id));
  let addedSpot = false;
  if (!holding && open <= 0) {
    const name = await userName(tx, e.clientId);
    if (session.roomId) {
      const [r] = await tx.select({ name: rooms.name, capacity: rooms.capacity }).from(rooms).where(eq(rooms.id, session.roomId));
      if (r?.capacity && session.capacity + 1 > r.capacity) throw conflict("room_full", `${r.name} holds ${r.capacity} people and the class is full, so there's no room to add ${name}. Move the class to a bigger room first.`);
    }
    flags.confirm({ code: "adds_spot", sessionId: session.id, message: `The class is full (${session.capacity} of ${session.capacity}). Booking ${name} in adds a spot, so it goes up to ${session.capacity + 1}.` });
    await tx.update(classSessions).set({ capacity: session.capacity + 1 }).where(eq(classSessions.id, session.id));
    addedSpot = true;
  }
  const booking = await createBooking(tx, auth, { sessionId: session.id, clientId: e.clientId, notifyClient: input.notifyClient }, flags, now);
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "waitlist.booked_by_staff", entityType: "waitlist_entry", entityId: e.id, details: { addedSpot } });
  return { booking, addedSpot, capacity: session.capacity + (addedSpot ? 1 : 0) };
}

/**
 * Hold a free spot for this person (as "Ask me first" does), even if others are ahead of them: it
 * asks first when they are. They're told and have the studio's hold time to confirm.
 */
export async function offerSpot(tx: DbOrTx, auth: AuthContext, entryId: string, flags: Flags, now = new Date()) {
  const { e, session } = await staffEntry(tx, auth, entryId, now);
  if (e.status === "offered") throw conflict("already_offered", "A spot is already being held for them.");
  if (session.startsAt <= now) throw conflict("class_started", "This class has started, so a spot can't be held. Book them in instead.");
  const open = session.capacity - (await confirmedCount(tx, session.id)) - (await heldOfferCount(tx, session.id));
  if (open <= 0) throw conflict("no_open_spot", "There's no free spot to hold. To add one for them, use Book in now.");
  const [{ n: ahead } = { n: 0 }] = await tx
    .select({ n: count() })
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.sessionId, session.id), eq(waitlistEntries.status, "waiting"), lt(waitlistEntries.createdAt, e.createdAt)));
  const name = await userName(tx, e.clientId);
  if (ahead) flags.confirm({ code: "skips_queue", sessionId: session.id, message: `${ahead === 1 ? "1 person is" : `${ahead} people are`} ahead of ${name} on the waitlist. Hold the spot for ${name} anyway?` });
  const org = await getOrg(tx, auth.orgId);
  const zone = await locationZone(tx, auth.orgId, session.locationId);
  const { closesAt } = bookingWindow(org, session.startsAt, zone);
  const holdEnds = new Date(Math.min(now.getTime() + org.waitlistHoldMinutes * 60_000, Math.max(closesAt.getTime(), now.getTime() + 60_000), session.startsAt.getTime()));
  await tx.update(waitlistEntries).set({ status: "offered", offerExpiresAt: holdEnds }).where(eq(waitlistEntries.id, e.id));
  const info = await describeSession(tx, session);
  await notify(tx, { orgId: auth.orgId, userIds: [e.clientId], template: "waitlist.offered", data: { ...info, waitlistEntryId: e.id, holdUntil: holdEnds.toISOString(), holdUntilLocal: DateTime.fromJSDate(holdEnds, { zone: info.timezone }).toFormat("HH:mm") } });
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "waitlist.offered_by_staff", entityType: "waitlist_entry", entityId: e.id, details: { ahead } });
  return { offered: true, holdUntil: holdEnds.toISOString(), holdMinutes: Math.round((holdEnds.getTime() - now.getTime()) / 60_000) };
}
