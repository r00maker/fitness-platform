import { and, eq, inArray } from "drizzle-orm";
import { can, type Attendance, type ClassRefund, type RefundMethod } from "@studio/shared";
import type { DbOrTx } from "../../db/client.js";
import { bookings, classSessions, classTypes, fees, refunds, waitlistEntries } from "../../db/schema.js";
import type { Flags } from "../../lib/flags.js";
import { checkClientOverlap, clock } from "../checks/session-checks.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { audit } from "../../lib/audit.js";
import type { AuthContext } from "../../plugins/auth.js";
import { notify } from "../notifications/outbox.js";
import { assertMemberWithRole, classpassBooked, confirmedCount, describeSession, getOrg, getSession, heldOfferCount, locationZone, lockSession, type SessionRow } from "../sessions/context.js";
import { fillOpenSpots } from "../waitlist/engine.js";
import { applyFee, bookingWindow, feeFor, waivePendingFees, weeklyBookings, windowMessage, windowStatus } from "./rules.js";
import { pickSpot, spotLabels } from "./spots.js";
import { requireWaiver } from "../clients/waivers.js";
import { giveClassCredit, orgZone, packageOptions, returnCredit, useCredit, whyNoPackage, type PackageOption } from "../packages/service.js";
import type { BookingPayment } from "@studio/shared";
import { userName } from "../sessions/context.js";
import { paidRunFor } from "../payroll/service.js";
import { classpassLead } from "../marketing/ads.js";
import type { TZ } from "../../lib/time.js";
import { DateTime } from "luxon";
import { attendedEvent, bookedEvent } from "../marketing/events.js";
import { loyaltyForAttendance, loyaltyForRefund } from "../marketing/loyalty.js";

export type BookingRow = typeof bookings.$inferSelect;
/** Admins (and owners) can book, cancel, move and refund for clients, and go outside booking rules. */
const isBookingManager = (a: AuthContext) => can(a.role, "manageBookings");

export function refundNote(method: RefundMethod | undefined): string {
  if (method === "credit") return "Your class credit has been returned to your account.";
  if (method === "original_payment") return "Your payment will be refunded to your original payment method.";
  return "";
}

export async function getBooking(db: DbOrTx, orgId: string, bookingId: string): Promise<BookingRow> {
  const [b] = await db.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.orgId, orgId)));
  if (!b) throw notFound("booking");
  return b;
}

/** Clients act only for themselves; only admins act for clients. */
function assertOwnOrManager(auth: AuthContext, booking: BookingRow) {
  if (auth.role === "client") {
    if (booking.clientId !== auth.userId) throw notFound("booking");
  } else if (!isBookingManager(auth)) {
    throw forbidden("Only admins can change bookings for clients.");
  }
}

/** Work out who the booking is for, enforcing that clients can only act for themselves. */
async function resolveClient(tx: DbOrTx, auth: AuthContext, clientId?: string): Promise<string> {
  if (auth.role === "client") {
    if (clientId && clientId !== auth.userId) throw forbidden("You can only book for yourself.");
    return auth.userId;
  }
  if (!isBookingManager(auth)) throw forbidden("Only admins can book clients in.");
  if (!clientId) throw badRequest("client_required", "Choose which client to book.");
  await assertMemberWithRole(tx, auth.orgId, clientId, ["client"], "client");
  return clientId;
}

const hoursUntil = (s: SessionRow, now: Date) => (s.startsAt.getTime() - now.getTime()) / 3_600_000;

type Org = Awaited<ReturnType<typeof getOrg>>;
interface Payment {
  payment: BookingPayment;
  option?: PackageOption;
}

/**
 * How a booking is paid for:
 *  - staff can book someone in for free (complimentary);
 *  - otherwise a package: the one chosen, or the one that runs out soonest;
 *  - no package that fits: clients are told why; staff are asked whether to book anyway
 *    as "pay at studio". Studios that don't need packages book as "pay at studio".
 */
export async function choosePayment(
  tx: DbOrTx,
  auth: AuthContext,
  org: Org,
  clientId: string,
  session: SessionRow,
  input: { clientPackageId?: string; complimentary?: boolean },
  flags: Flags | undefined,
  now: Date,
  opts: { ignoreSessionId?: string; preferPackageId?: string | null } = {},
): Promise<Payment> {
  const isClient = auth.role === "client";
  if (input.complimentary) {
    if (isClient) throw forbidden("Only staff can book complimentary classes.");
    return { payment: "complimentary" };
  }
  const options = await packageOptions(tx, org, clientId, session, now, opts.ignoreSessionId);
  if (input.clientPackageId) {
    const chosen = options.find((o) => o.pkg.id === input.clientPackageId);
    if (!chosen) throw notFound("package");
    if (!chosen.ok) throw conflict("package_not_usable", `${chosen.pkg.name} can't be used for this class: ${chosen.reason!.charAt(0).toLowerCase()}${chosen.reason!.slice(1)}.`);
    return { payment: "package", option: chosen };
  }
  const preferred = opts.preferPackageId ? options.find((o) => o.ok && o.pkg.id === opts.preferPackageId) : undefined;
  const best = preferred ?? options.find((o) => o.ok);
  if (best) return { payment: "package", option: best };
  /*
   * No package that covers it:
   *  - studios that don't need packages book group classes as "pay at studio";
   *  - appointments always need a package (or the setting below);
   *  - clients booking themselves are told why;
   *  - staff can book anyway as "pay at studio" only if the studio allows bookings without a
   *    package (Studio rules). If it doesn't, they sell a package first or book it as complimentary.
   */
  const [type] = await tx.select({ kind: classTypes.kind, name: classTypes.name }).from(classTypes).where(eq(classTypes.id, session.classTypeId));
  const appointment = type?.kind === "appointment";
  if (!org.clientsNeedPackage && !appointment) return { payment: "pay_later" };
  const packages = options.map((o) => ({ id: o.pkg.id, name: o.pkg.name, reason: o.reason }));
  if (isClient) {
    throw conflict(appointment ? "appointment_package_needed" : "package_needed", appointment ? `You need a package that covers ${type!.name} appointments before you can be booked in.` : whyNoPackage(options, true), { packages });
  }
  const name = await userName(tx, clientId);
  const why = appointment ? `${name} doesn't have a package that covers ${type!.name} appointments.` : whyNoPackage(options, false, name);
  if (!org.allowBookingWithoutPackage) {
    throw conflict(appointment ? "appointment_package_needed" : "package_required", `${why} Your studio only allows bookings with a package, so sell them one first, or book it as complimentary.`, { packages });
  }
  flags?.confirm({ code: "no_package", sessionId: session.id, message: `${why} Book anyway? It'll show as “Pay at studio”. You can also book it as complimentary, or sell them a package first.` });
  return { payment: "pay_later" };
}

/**
 * Book a client in. Pass `flags` to run the "please check" warnings (e.g. the client
 * is already in another class at that time); internal callers like waitlist claims skip them.
 */
export async function createBooking(
  tx: DbOrTx,
  auth: AuthContext,
  input: { sessionId: string; clientId?: string; spot?: number; waiver?: { signedName: string }; clientPackageId?: string; complimentary?: boolean; notifyClient?: boolean; viaClasspass?: boolean },
  flags?: Flags,
  now = new Date(),
  opts: { ignoreSessionId?: string; preferPackageId?: string | null; silent?: boolean } = {},
) {
  const clientId = await resolveClient(tx, auth, input.clientId);
  const isClient = auth.role === "client";
  if (input.viaClasspass && isClient) throw forbidden("ClassPass bookings are added by the studio.");
  const session = await lockSession(tx, auth.orgId, input.sessionId);
  if (session.status !== "scheduled") throw conflict("class_cancelled", "This class has been cancelled.");
  // Admins can add walk-ins until the class ends.
  if (now >= session.endsAt) throw conflict("booking_closed", "This class has finished.");

  const [existing] = await tx
    .select({ id: bookings.id })
    .from(bookings)
    .where(and(eq(bookings.sessionId, session.id), eq(bookings.clientId, clientId), eq(bookings.status, "confirmed")));
  if (existing) throw conflict("already_booked", isClient ? "You're already booked into this class." : "This client is already booked into this class.");

  // Appointments are private: the studio books people in.
  const [type] = await tx.select({ kind: classTypes.kind }).from(classTypes).where(eq(classTypes.id, session.classTypeId));
  if (type?.kind === "appointment" && isClient) throw forbidden("Appointments are booked by the studio. Get in touch with them to arrange one.");
  // ClassPass: only on classes that take ClassPass, and only up to the spots opened to it.
  if (input.viaClasspass) {
    if (!session.classpassEnabled) throw conflict("classpass_off", "ClassPass isn't switched on for this class. Turn it on in the class's settings first.");
    const cpTaken = await classpassBooked(tx, session.id);
    if (cpTaken >= (session.classpassSpots ?? 0)) throw conflict("classpass_full", `All ${session.classpassSpots} ClassPass ${session.classpassSpots === 1 ? "spot is" : "spots are"} taken. Raise the number in the class's settings to add more.`);
  }

  const [entry] = await tx
    .select()
    .from(waitlistEntries)
    .where(and(eq(waitlistEntries.sessionId, session.id), eq(waitlistEntries.clientId, clientId), inArray(waitlistEntries.status, ["waiting", "offered"])))
    .for("update");
  // A spot held for this client is theirs to take, even though the class looks full to others.
  const holdingOffer = entry?.status === "offered" && !!entry.offerExpiresAt && entry.offerExpiresAt > now;

  // --- Booking rules -------------------------------------------------------
  const org = await getOrg(tx, auth.orgId);
  const zone = await locationZone(tx, auth.orgId, session.locationId);
  const win = bookingWindow(org, session.startsAt, zone);
  const status = windowStatus(now, win);
  if (status !== "open" && !holdingOffer) {
    if (isClient) throw conflict(status === "closed" ? "booking_closed" : "booking_not_open", windowMessage(status, win, zone, org), { bookingOpensAt: win.opensAt, bookingClosesAt: win.closesAt });
    if (now < session.startsAt) flags?.info({ code: "outside_booking_window", sessionId: session.id, message: `${windowMessage(status, win, zone, org)} You're booking as an admin, so the rule doesn't apply.` });
  }
  if (org.weeklyBookingLimit != null) {
    const week = await weeklyBookings(tx, auth.orgId, clientId, session.startsAt, zone, opts.ignoreSessionId);
    if (week.count >= org.weeklyBookingLimit) {
      const message = `${isClient ? "You've" : "This client has"} reached the studio's limit of ${org.weeklyBookingLimit} ${org.weeklyBookingLimit === 1 ? "class" : "classes"} a week (${week.label}).`;
      if (isClient) throw conflict("weekly_limit", message);
      flags?.confirm({ code: "over_weekly_limit", sessionId: session.id, message });
    }
  }

  if (flags) {
    await checkClientOverlap(tx, flags, zone, { clientId, sessionId: session.id, startsAt: session.startsAt, endsAt: session.endsAt, self: isClient, ignoreSessionId: opts.ignoreSessionId });
    if (now >= session.startsAt) flags.info({ code: "late_booking", sessionId: session.id, message: `This class started at ${clock(session.startsAt, zone)}. The client is being added as a walk-in.` });
    // Booking inside the late-cancellation window means it can't be cancelled for free, so make sure clients know first.
    if (isClient && hoursUntil(session, now) < org.lateCancelWindowHours) {
      const fee = feeFor(org, "late_cancel");
      flags.confirm({
        code: "no_free_cancel",
        sessionId: session.id,
        message: `This class starts in less than ${org.lateCancelWindowHours} hours. If you book and then cancel, you won't get your class credit back${fee ? `, and a late-cancellation fee of ${fee.text} applies` : ""}.`,
      });
    }
  }

  if (!holdingOffer) {
    const open = session.capacity - (await confirmedCount(tx, session.id)) - (await heldOfferCount(tx, session.id));
    if (open <= 0) {
      throw conflict("class_full", "This class is full. Join the waitlist and we'll let you know if a spot opens.", {
        canJoinWaitlist: session.waitlistEnabled,
      });
    }
  }

  // First booking: studio members sign the waiver (in the same step if they've sent it).
  await requireWaiver(tx, auth, org, clientId, input.waiver, flags, session.id);

  // ClassPass clients pay ClassPass, so there's nothing to take from a package.
  const pay: Payment = input.viaClasspass ? { payment: "classpass" } : await choosePayment(tx, auth, org, clientId, session, input, flags, now, opts);

  const spot = await pickSpot(tx, session, input.spot);
  const [booking] = await tx
    .insert(bookings)
    .values({
      orgId: auth.orgId,
      sessionId: session.id,
      clientId,
      spot,
      source: input.viaClasspass ? "classpass" : holdingOffer ? "waitlist_claimed" : isClient ? "client" : "staff",
      bookedBy: auth.userId,
      payment: pay.payment,
      clientPackageId: pay.option?.pkg.id ?? null,
    })
    .returning();
  if (pay.option) await useCredit(tx, org, pay.option, booking!.id, clientId, auth.userId, now);
  if (input.viaClasspass) await classpassLead(tx, auth.orgId, clientId, now);
  if (entry) await tx.update(waitlistEntries).set({ status: "enrolled", bookingId: booking!.id }).where(eq(waitlistEntries.id, entry.id));
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "booking.created", entityType: "booking", entityId: booking!.id, details: { payment: pay.payment, packageId: pay.option?.pkg.id } });
  // Booked in by staff: let the client know (moves send their own message).
  if (!isClient && !opts.silent && input.notifyClient !== false) {
    const ahead = pay.option?.holdForPeriod ? ` It's booked ahead into the period starting ${DateTime.fromJSDate(pay.option.periodStarts!, { zone: orgZone(org) }).toFormat("d LLL")}${pay.option.pkg.kind === "credits" ? ", and the class is taken from that period when it renews" : ""}.` : "";
    const paymentNote = pay.payment === "package" ? `It uses your ${pay.option!.pkg.name}.${ahead}` : pay.payment === "complimentary" ? "This one's on us." : pay.payment === "classpass" ? "Booked through ClassPass." : "Please pay at the studio.";
    await notify(tx, { orgId: auth.orgId, userIds: [clientId], template: "booking.confirmed", data: { ...(await describeSession(tx, session)), bookingId: booking!.id, paymentNote } });
  }
  await bookedEvent(tx, auth.orgId, clientId, booking!.id, now);
  return {
    ...booking!,
    packageName: pay.option?.pkg.name ?? null,
    /** Memberships: booked into a later period, taken from it when it renews. */
    bookedAhead: pay.option?.holdForPeriod ? { period: pay.option.holdForPeriod, periodStarts: DateTime.fromJSDate(pay.option.periodStarts!, { zone: orgZone(org) }).toISODate() } : null,
  };
}

async function recordRefund(
  tx: DbOrTx,
  auth: AuthContext,
  booking: BookingRow,
  method: RefundMethod,
  opts: { amountCents?: number; reason?: string },
) {
  if (method === "none") return;
  // TODO(payments module): call the payment provider (e.g. Stripe) or credit ledger here and store its reference.
  await tx.insert(refunds).values({
    orgId: auth.orgId,
    bookingId: booking.id,
    method,
    amountCents: opts.amountCents ?? null,
    reason: opts.reason ?? null,
    createdBy: auth.userId,
  });
  if (method === "original_payment" && opts.amountCents) await loyaltyForRefund(tx, auth.orgId, booking.clientId, opts.amountCents, booking.id);
}

export async function cancelBooking(
  tx: DbOrTx,
  auth: AuthContext,
  bookingId: string,
  input: { refund?: ClassRefund; reason?: string; notifyClient: boolean; lateCancel?: boolean; chargeLateFee?: boolean },
  flags: Flags,
  now = new Date(),
) {
  const booking = await getBooking(tx, auth.orgId, bookingId);
  assertOwnOrManager(auth, booking);
  if (booking.status !== "confirmed") throw conflict("already_cancelled", "This booking is already cancelled.");

  const session = await lockSession(tx, auth.orgId, booking.sessionId);
  const org = await getOrg(tx, auth.orgId);
  let status: "cancelled" | "late_cancelled" = "cancelled";
  let refund: RefundMethod = input.refund ?? "credit";
  let lateFee = false;

  if (auth.role === "client") {
    if (now >= session.startsAt) throw conflict("class_started", "This class has already started, so it can't be cancelled. Please contact the studio.");
    const late = hoursUntil(session, now) < org.lateCancelWindowHours;
    status = late ? "late_cancelled" : "cancelled";
    // Clients can't choose their own refund; the studio policy decides.
    refund = late ? "none" : "credit";
    if (late) {
      const fee = feeFor(org, "late_cancel");
      lateFee = !!fee;
      flags.confirm({
        code: "late_cancel",
        sessionId: session.id,
        message: `This class starts in less than ${org.lateCancelWindowHours} hours, so you won't get your class credit back${fee ? `, and a late-cancellation fee of ${fee.text} applies` : ""}. Cancel anyway?`,
      });
    }
  } else {
    // Staff cancelling for a client: the studio's policy by default, which they can override.
    const insideWindow = now < session.startsAt && hoursUntil(session, now) < org.lateCancelWindowHours;
    const late = input.lateCancel ?? insideWindow;
    status = late ? "late_cancelled" : "cancelled";
    refund = input.refund ?? (late ? "none" : "credit");
    lateFee = late && input.chargeLateFee !== false && !!feeFor(org, "late_cancel");
    if (insideWindow && input.lateCancel === undefined) {
      flags.info({
        code: "late_cancel",
        sessionId: session.id,
        message: `This is inside the ${org.lateCancelWindowHours}-hour late-cancellation window, so it counts as a late cancellation${refund === "none" ? " and the class isn't given back" : ""}${lateFee ? ` and a ${feeFor(org, "late_cancel")!.text} fee applies` : ""}. You can change this when cancelling.`,
      });
    }
  }

  // ClassPass handles its own late-cancellation fees, and nothing was paid to the studio to give back.
  if (booking.source === "classpass") { lateFee = false; refund = "none"; }

  const [updated] = await tx
    .update(bookings)
    .set({ status, cancelledAt: now, cancelledBy: auth.userId, cancelledVia: auth.userId === booking.clientId ? "self" : "staff", cancelReason: input.reason ?? null })
    .where(eq(bookings.id, booking.id))
    .returning();
  await recordRefund(tx, auth, booking, refund, { reason: input.reason });
  // "Credit" = the class goes back to the package it came from.
  const credit = refund === "credit" ? await returnCredit(tx, org, booking, "returned", auth.userId, input.reason ?? "Cancelled", flags, now) : { returned: false };
  const fee = lateFee ? await applyFee(tx, org, booking, session, "late_cancel") : null;
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "booking.cancelled", entityType: "booking", entityId: booking.id, details: { status, refund, reason: input.reason, feeId: fee?.id, creditReturned: credit.returned } });

  if (input.notifyClient && auth.role !== "client") {
    const info = await describeSession(tx, session);
    await notify(tx, { orgId: auth.orgId, userIds: [booking.clientId], template: "booking.cancelled", data: { ...info, bookingId: booking.id, refundNote: refundNote(refund) } });
  }
  await fillOpenSpots(tx, auth.orgId, session.id, now);
  return { booking: updated!, refund, fee, lateCancel: status === "late_cancelled", classReturnedToPackage: credit.returned };
}

/**
 * Move a client to a different class in one step (cancels the old spot, books the new one).
 * Clients can't move inside the late-cancellation window; admins can.
 */
export async function moveBooking(tx: DbOrTx, auth: AuthContext, bookingId: string, input: { targetSessionId: string; notifyClient: boolean }, flags: Flags, now = new Date()) {
  const booking = await getBooking(tx, auth.orgId, bookingId);
  assertOwnOrManager(auth, booking);
  if (booking.status !== "confirmed") throw conflict("not_active", "Only active bookings can be moved.");
  if (booking.sessionId === input.targetSessionId) throw badRequest("same_class", "Pick a different class to move to.");
  if (booking.source === "classpass") throw conflict("classpass_move", "ClassPass bookings are changed in ClassPass. Cancel this one, then add the new class as a ClassPass booking.");

  // Lock both classes in a fixed order so two simultaneous moves can't deadlock.
  const [firstId, secondId] = [booking.sessionId, input.targetSessionId].sort();
  await lockSession(tx, auth.orgId, firstId!);
  await lockSession(tx, auth.orgId, secondId!);
  const from = await getSession(tx, auth.orgId, booking.sessionId);
  const org = await getOrg(tx, auth.orgId);
  const insideLateWindow = hoursUntil(from, now) < org.lateCancelWindowHours;

  if (auth.role === "client") {
    if (now >= from.startsAt) throw conflict("class_started", "This class has already started, so the booking can't be moved.");
    if (insideLateWindow) {
      throw conflict("late_move", `Your class starts in less than ${org.lateCancelWindowHours} hours, so it can't be moved. Please contact the studio if you need help.`);
    }
  } else if (insideLateWindow) {
    flags.info({ code: "late_move", sessionId: from.id, message: `This is inside the ${org.lateCancelWindowHours}-hour late-cancellation window. Clients can't do this themselves, but admins can.` });
  }

  await tx.update(bookings).set({ status: "cancelled", cancelledAt: now, cancelledBy: auth.userId, cancelledVia: "moved" }).where(eq(bookings.id, booking.id));
  // The class goes back to the package and the new booking uses the same one if it can.
  await returnCredit(tx, org, booking, "returned", auth.userId, "Moved to another class", undefined, now);
  const moved = await createBooking(
    tx,
    auth,
    { sessionId: input.targetSessionId, clientId: booking.clientId, complimentary: booking.payment === "complimentary" && auth.role !== "client" ? true : undefined },
    flags,
    now,
    { ignoreSessionId: booking.sessionId, preferPackageId: booking.clientPackageId, silent: true },
  );
  await tx.update(bookings).set({ source: "moved" }).where(eq(bookings.id, moved.id));
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "booking.moved", entityType: "booking", entityId: booking.id, details: { to: moved.id } });

  if (input.notifyClient && auth.role !== "client") {
    const oldInfo = await describeSession(tx, from);
    const newInfo = await describeSession(tx, await getSession(tx, auth.orgId, input.targetSessionId));
    await notify(tx, {
      orgId: auth.orgId,
      userIds: [booking.clientId],
      template: "booking.moved",
      data: { ...newInfo, bookingId: moved.id, oldClassName: oldInfo.className, oldLocalDate: oldInfo.localDate, oldLocalTime: oldInfo.localTime },
    });
  }
  await fillOpenSpots(tx, auth.orgId, from.id, now);
  return { ...moved, source: "moved" as const };
}

/**
 * Refund without cancelling – e.g. after the class, if something went wrong. Refunds from a class
 * are class credits, never money (that's refunded from the sale, in Stripe or on the Transactions page):
 *  - paid from a class pack: the class goes back on the pack;
 *  - otherwise (paid at the studio, an unlimited membership): the client gets a free class credit.
 */
export async function refundBooking(tx: DbOrTx, auth: AuthContext, bookingId: string, input: { method: "credit"; reason: string }, flags: Flags, now = new Date()) {
  if (!isBookingManager(auth)) throw forbidden("Only admins can give refunds.");
  const booking = await getBooking(tx, auth.orgId, bookingId);
  const previous = await tx.select().from(refunds).where(eq(refunds.bookingId, booking.id));
  for (const p of previous) {
    flags.confirm({ code: "already_refunded", message: `This booking was already refunded on ${p.createdAt.toISOString().slice(0, 10)} (${p.method === "credit" ? "class credit" : "payment"}).`, details: { refundId: p.id } });
  }
  if (booking.attendance === "present") flags.info({ code: "refund_after_attending", message: "This client was marked as attended." });
  if (booking.payment === "complimentary") throw badRequest("complimentary", "This class was complimentary, so there's nothing to refund.");
  if (booking.payment === "classpass") throw badRequest("classpass_refund", "ClassPass bookings are refunded in ClassPass.");
  await recordRefund(tx, auth, booking, "credit", input);
  const org = await getOrg(tx, auth.orgId);
  const session = await getSession(tx, auth.orgId, booking.sessionId);
  const info = await describeSession(tx, session);
  const credit = await returnCredit(tx, org, booking, "refunded", auth.userId, input.reason, flags, now);
  let given: Awaited<ReturnType<typeof giveClassCredit>> | null = null;
  const [type] = await tx.select({ kind: classTypes.kind }).from(classTypes).where(eq(classTypes.id, session.classTypeId));
  const appointment = type?.kind === "appointment";
  if (!credit.returned) {
    given = await giveClassCredit(tx, org, { clientId: booking.clientId, bookingId: booking.id, classTypeId: session.classTypeId, appointment, note: `Refund for ${info.className} on ${info.displayDate}: ${input.reason}`, actorId: auth.userId }, now);
  }
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "booking.refunded", entityType: "booking", entityId: booking.id, details: { ...input, classCreditId: given?.id } });
  const note = given
    ? `You've been given a free class to use for another ${appointment ? `${info.className} appointment` : "class"}. Book it by ${DateTime.fromISO(given.validUntil).toFormat("d LLL yyyy")}.`
    : refundNote("credit");
  await notify(tx, { orgId: auth.orgId, userIds: [booking.clientId], template: "booking.refunded", data: { ...info, bookingId: booking.id, reason: input.reason, refundNote: note } });
  return { classReturnedToPackage: credit.returned, classCredit: given };
}

/** Instructors take attendance for their own classes; Front of House and admins for any class. */
/**
 * Attendance locks at midnight at the end of the class's day (in the location's time zone).
 * Until then anyone who can take attendance can change it, and no-show fees follow it. After it,
 * the record (and any no-show fee) is final: only owners and admins can correct it, after a warning.
 */
export function attendanceLocksAt(startsAt: Date, zone: TZ): Date {
  return DateTime.fromJSDate(startsAt, { zone }).startOf("day").plus({ days: 1 }).toJSDate();
}
/** When a fee becomes final: no-show fees when the class's attendance locks; other fees straight away. */
export async function feeFinalAt(db: DbOrTx, orgId: string, fee: { type: string; bookingId: string | null }): Promise<{ at: Date; text: string } | null> {
  if (fee.type !== "no_show" || !fee.bookingId) return null;
  const [r] = await db.select({ startsAt: classSessions.startsAt, locationId: classSessions.locationId }).from(bookings).innerJoin(classSessions, eq(classSessions.id, bookings.sessionId)).where(eq(bookings.id, fee.bookingId));
  if (!r) return null;
  const zone = await locationZone(db, orgId, r.locationId);
  const at = attendanceLocksAt(r.startsAt, zone);
  return { at, text: lockText(at, zone) };
}
/** Collecting a no-show fee before attendance locks: ask first, because correcting attendance would remove it. */
export async function checkFeeFinal(db: DbOrTx, orgId: string, fee: { type: string; bookingId: string | null }, flags: Flags, now = new Date()) {
  const f = await feeFinalAt(db, orgId, fee);
  if (f && now < f.at) flags.confirm({ code: "fee_not_final", message: `Attendance for this class can still change until ${f.text}, which would remove this no-show fee. Collect it now anyway?` });
}
export const lockText = (at: Date, zone: TZ) => `midnight at the end of ${DateTime.fromJSDate(at, { zone }).minus({ days: 1 }).toFormat("ccc d LLL")}`;

async function assertCanTakeAttendance(tx: DbOrTx, auth: AuthContext, sessionId: string, now: Date, flags?: Flags) {
  const session = await getSession(tx, auth.orgId, sessionId);
  if (!can(auth.role, "takeAttendanceAnyClass") && !(auth.role === "instructor" && session.instructorId === auth.userId)) throw forbidden();
  if (now.getTime() < session.startsAt.getTime() - 60 * 60_000) {
    throw conflict("too_early", "Attendance can be taken from an hour before class starts.");
  }
  const zone = await locationZone(tx, auth.orgId, session.locationId);
  const locks = attendanceLocksAt(session.startsAt, zone);
  if (now >= locks) {
    if (!can(auth.role, "manageBookings")) {
      throw conflict("attendance_locked", `Attendance for this class closed at ${lockText(locks, zone)}. Ask an admin if it needs correcting.`);
    }
    flags?.confirm({
      code: "attendance_locked",
      sessionId,
      message: `Attendance for this class was locked at ${lockText(locks, zone)}, and any no-show fees are final. Changing it now adds or removes a no-show fee. Change it anyway?`,
    });
  }
  return session;
}

/** No-show fees follow attendance: added when marked no-show, removed if it's corrected. */
async function syncNoShowFee(tx: DbOrTx, auth: AuthContext, booking: BookingRow, session: SessionRow, attendance: Attendance, flags?: Flags) {
  if (attendance === "no_show") {
    const org = await getOrg(tx, auth.orgId);
    const fee = await applyFee(tx, org, booking, session, "no_show");
    if (fee) flags?.info({ code: "fee_applies", sessionId: session.id, message: `A no-show fee of ${feeFor(org, "no_show")!.text} has been added for this client. Admins can waive it.` });
  } else {
    await waivePendingFees(tx, booking.id, "no_show", auth.userId, "Attendance corrected");
    const [paid] = await tx.select({ id: fees.id }).from(fees).where(and(eq(fees.bookingId, booking.id), eq(fees.type, "no_show"), eq(fees.status, "charged")));
    if (paid) flags?.info({ code: "fee_applies", sessionId: session.id, message: "This client already paid the no-show fee. Refund it under Sales if they shouldn't have been charged." });
  }
}

export async function markAttendance(tx: DbOrTx, auth: AuthContext, bookingId: string, attendance: Attendance, flags: Flags, now = new Date()) {
  const booking = await getBooking(tx, auth.orgId, bookingId);
  if (booking.status !== "confirmed") throw conflict("not_active", "Attendance can only be taken for active bookings.");
  const session = await assertCanTakeAttendance(tx, auth, booking.sessionId, now, flags);
  const [b] = await tx
    .update(bookings)
    .set({ attendance, attendanceMarkedAt: now, attendanceMarkedBy: auth.userId })
    .where(eq(bookings.id, bookingId))
    .returning();
  if (attendance !== booking.attendance) {
    await syncNoShowFee(tx, auth, b!, session, attendance, flags);
    await warnIfPaid(tx, auth, session, flags);
    if (attendance === "present") await attendedEvent(tx, auth.orgId, b!.clientId, b!.id, now);
    if (attendance === "present" || booking.attendance === "present") await loyaltyForAttendance(tx, auth.orgId, b!.clientId, b!.id, attendance === "present", now);
  }
  return b!;
}

/** Attendance changed for a class whose pay was already marked as paid: tell admins it won't change what was paid. */
async function warnIfPaid(tx: DbOrTx, auth: AuthContext, session: SessionRow, flags: Flags) {
  if (!can(auth.role, "managePayroll")) return;
  const zone = await locationZone(tx, auth.orgId, session.locationId);
  const run = await paidRunFor(tx, auth.orgId, DateTime.fromJSDate(session.startsAt, { zone }).toISODate()!);
  if (run) {
    flags.info({
      code: "pay_already_marked_paid",
      sessionId: session.id,
      message: `Pay for this period was marked as paid on ${DateTime.fromJSDate(run.paidAt, { zone }).toFormat("d LLL")}. The payroll report will show the difference; add an adjustment if pay needs to change.`,
    });
  }
}

/** "Mark everyone present" – only touches people not yet marked, unless overwrite is set. */
export async function markAllAttendance(
  tx: DbOrTx,
  auth: AuthContext,
  sessionId: string,
  input: { attendance: "present" | "no_show"; overwrite: boolean },
  flags: Flags,
  now = new Date(),
) {
  const session = await assertCanTakeAttendance(tx, auth, sessionId, now, flags);
  if (now < session.startsAt) {
    flags.confirm({ code: "class_not_started", sessionId, message: `This class hasn't started yet. Mark everyone as ${input.attendance === "present" ? "attended" : "no-show"} anyway?` });
  }
  const before = await tx
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.sessionId, sessionId),
        eq(bookings.orgId, auth.orgId),
        eq(bookings.status, "confirmed"),
        input.overwrite ? undefined : eq(bookings.attendance, "unmarked"),
      ),
    );
  if (!before.length) return { updated: 0 };
  await tx
    .update(bookings)
    .set({ attendance: input.attendance, attendanceMarkedAt: now, attendanceMarkedBy: auth.userId })
    .where(inArray(bookings.id, before.map((b) => b.id)));
  for (const b of before) if (b.attendance !== input.attendance) await syncNoShowFee(tx, auth, b, session, input.attendance, flags);
  if (input.attendance === "present") for (const b of before) if (b.attendance !== "present") await attendedEvent(tx, auth.orgId, b.clientId, b.id, now);
  for (const b of before) if ((b.attendance === "present") !== (input.attendance === "present")) await loyaltyForAttendance(tx, auth.orgId, b.clientId, b.id, input.attendance === "present", now);
  if (before.some((b) => b.attendance !== input.attendance)) await warnIfPaid(tx, auth, session, flags);
  return { updated: before.length };
}

/**
 * Move a booked client to another spot in the same class (owners and admins), e.g. swapping
 * reformers at the desk. The spot must exist and be free, and the class mustn't have finished.
 */
export async function changeSpot(tx: DbOrTx, auth: AuthContext, bookingId: string, spot: number, now = new Date()) {
  if (!can(auth.role, "manageBookings")) throw forbidden();
  const [b] = await tx.select().from(bookings).where(and(eq(bookings.id, bookingId), eq(bookings.orgId, auth.orgId)));
  if (!b) throw notFound("booking");
  if (b.status !== "confirmed") throw conflict("not_active", "Only active bookings can change spot.");
  const session = await lockSession(tx, auth.orgId, b.sessionId);
  if (session.endsAt <= now) throw conflict("class_finished", "This class has finished, so spots can't be changed.");
  const labels = await spotLabels(tx, session);
  if (!labels) throw badRequest("no_spots", "This class doesn't have spot selection.");
  if (b.spot === spot) return { id: b.id, spot, spotLabel: labels[spot - 1] ?? null, changed: false };
  const picked = await pickSpot(tx, session, spot);
  await tx.update(bookings).set({ spot: picked }).where(eq(bookings.id, b.id));
  await audit(tx, { orgId: auth.orgId, actorId: auth.userId, action: "booking.spot_changed", entityType: "booking", entityId: b.id, details: { from: b.spot, to: picked } });
  return { id: b.id, spot: picked, spotLabel: labels[picked! - 1] ?? null, from: b.spot ? labels[b.spot - 1] ?? null : null, changed: true };
}
