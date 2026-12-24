/** Client directory, history and fees. Admins (and owners) only. */
import type { FastifyInstance } from "fastify";
import { and, count, desc, eq, ilike, inArray, isNull, max, or, sql } from "drizzle-orm";
import { FEE_STATUSES, OPTION_LABELS, schemas } from "@studio/shared";
import { z } from "zod";
import { bookings, classSessions, classTypes, clientPackageMembers, clientPackages, fees, memberships, users } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { conflict, notFound } from "../../lib/errors.js";
import { inTx } from "../../lib/route.js";
import { feeFinalAt } from "../bookings/service.js";
import { parse } from "../../lib/validate.js";
import { voidFor } from "../sales/invoices.js";
import { requirePermission } from "../../plugins/auth.js";
import { money } from "../bookings/rules.js";
import { tagsFor } from "../sessions/people.js";
import { getOrg } from "../sessions/context.js";
import { activeHealthNotes, notesFor } from "./health.js";
import { nettSpend } from "../marketing/segments.js";
import { packageState } from "../packages/service.js";
import { waiverHistory, waiverStatuses } from "./waivers.js";

const idParam = z.object({ id: schemas.id });
const feeQuery = z.object({ status: z.enum([...FEE_STATUSES, "all"]).optional() });
const overviewQuery = z.object({
  q: z.string().trim().max(100).optional(),
  tagId: schemas.id.optional(),
  sort: z.enum(["name", "classes", "last_class", "spend", "joined"]).default("name"),
});

export async function clientRoutes(app: FastifyInstance) {
  const { db } = app;
  app.addHook("preHandler", async (req) => requirePermission(req, "viewClientDetails"));

  app.get("/clients", async (req) => {
    const { q } = parse(schemas.clientSearch, req.query);
    const search = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    return db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, since: memberships.createdAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(
        and(
          eq(memberships.orgId, req.auth.orgId),
          eq(memberships.role, "client"),
          search ? or(ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, search), ilike(users.email, search), ilike(users.phone, search)) : undefined,
        ),
      )
      .orderBy(users.firstName)
      .limit(200);
  });

  /**
   * The Clients page: everyone, with what's worth seeing at a glance (waiver, health, package,
   * classes, last class, nett spend, tags). Search by name, email or phone; filter by a tag.
   */
  app.get("/clients/overview", async (req) => {
    const { q, tagId, sort } = parse(overviewQuery, req.query);
    const orgId = req.auth.orgId;
    const search = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
    const people = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, source: memberships.source, joinedAt: memberships.createdAt })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.orgId, orgId), eq(memberships.role, "client"), search ? or(ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, search), ilike(users.email, search), ilike(users.phone, search)) : undefined));
    const org = await getOrg(db, orgId);
    const ids = people.map((p) => p.id);
    const [tags, waivers, health, spend] = await Promise.all([tagsFor(db, orgId, ids), waiverStatuses(db, org, ids), activeHealthNotes(db, orgId, ids), nettSpend(db, orgId, null)]);
    const att = ids.length
      ? await db
          .select({ id: bookings.clientId, n: count(), last: max(classSessions.startsAt) })
          .from(bookings)
          .innerJoin(classSessions, eq(classSessions.id, bookings.sessionId))
          .where(and(eq(bookings.orgId, orgId), eq(bookings.attendance, "present"), inArray(bookings.clientId, ids)))
          .groupBy(bookings.clientId)
      : [];
    const attended = new Map(att.map((r) => [r.id, { n: Number(r.n), last: r.last ? new Date(r.last as unknown as string) : null }]));
    // Packages they can use now (or that start at their first class): "5-class pack · 4 left".
    const pk = ids.length
      ? await db
          .select({ p: clientPackages, userId: clientPackageMembers.userId, allocated: clientPackageMembers.allocatedCredits })
          .from(clientPackageMembers)
          .innerJoin(clientPackages, eq(clientPackages.id, clientPackageMembers.packageId))
          .where(and(eq(clientPackageMembers.orgId, orgId), inArray(clientPackageMembers.userId, ids), isNull(clientPackages.cancelledAt)))
      : [];
    const now = new Date();
    const packages = new Map<string, string[]>();
    for (const { p, userId, allocated } of pk) {
      const state = packageState(p, now);
      if (state !== "active" && state !== "not_started") continue;
      const left = p.kind === "credits" ? (p.sharingMode === "allocated" ? allocated : p.creditsLeft) : null;
      packages.set(userId, [...(packages.get(userId) ?? []), left == null ? p.name : `${p.name} · ${left} left`]);
    }
    let rows = people.map((p) => {
      const a = attended.get(p.id);
      const cents = spend.get(p.id) ?? 0;
      return {
        ...p,
        waiver: waivers.get(p.id)?.status ?? "missing",
        health: (health.get(p.id) ?? []).map((h) => h.label),
        packages: packages.get(p.id) ?? [],
        classesAttended: a?.n ?? 0,
        lastClassAt: a?.last ?? null,
        nettSpendCents: cents,
        nettSpend: money(cents, org.currency),
        tags: tags.get(p.id) ?? [],
      };
    });
    if (tagId) rows = rows.filter((r) => r.tags.some((t: { id: string }) => t.id === tagId));
    const name = (r: (typeof rows)[number]) => `${r.firstName} ${r.lastName}`.trim().toLowerCase();
    rows.sort(
      sort === "classes" ? (a, b) => b.classesAttended - a.classesAttended || name(a).localeCompare(name(b))
        : sort === "spend" ? (a, b) => b.nettSpendCents - a.nettSpendCents || name(a).localeCompare(name(b))
        : sort === "last_class" ? (a, b) => (b.lastClassAt?.getTime() ?? 0) - (a.lastClassAt?.getTime() ?? 0) || name(a).localeCompare(name(b))
        : sort === "joined" ? (a, b) => b.joinedAt.getTime() - a.joinedAt.getTime()
        : (a, b) => name(a).localeCompare(name(b)),
    );
    const [{ total } = { total: 0 }] = await db.select({ total: count() }).from(memberships).where(and(eq(memberships.orgId, orgId), eq(memberships.role, "client")));
    return { total: Number(total), timezone: org.timezone, waiverRequired: org.waiverRequired, clients: rows };
  });

  app.get("/clients/:id", async (req) => {
    const { id } = parse(idParam, req.params);
    const [client] = await db
      .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, photoUrl: users.photoUrl, source: memberships.source, showInAttendeeList: memberships.showInAttendeeList })
      .from(memberships)
      .innerJoin(users, eq(users.id, memberships.userId))
      .where(and(eq(memberships.orgId, req.auth.orgId), eq(memberships.userId, id), eq(memberships.role, "client")));
    if (!client) throw notFound("client");
    const history = await db
      .select({ bookingId: bookings.id, sessionId: classSessions.id, status: bookings.status, attendance: bookings.attendance, payment: bookings.payment, startsAt: classSessions.startsAt, endsAt: classSessions.endsAt, classStatus: classSessions.status, className: classTypes.name, color: classTypes.color })
      .from(bookings)
      .innerJoin(classSessions, eq(classSessions.id, bookings.sessionId))
      .innerJoin(classTypes, eq(classTypes.id, classSessions.classTypeId))
      .where(and(eq(bookings.orgId, req.auth.orgId), eq(bookings.clientId, id)))
      .orderBy(desc(classSessions.startsAt))
      .limit(100);
    const clientFees = await db.select().from(fees).where(and(eq(fees.orgId, req.auth.orgId), eq(fees.clientId, id))).orderBy(desc(fees.createdAt));
    const attended = history.filter((h) => h.attendance === "present").length;
    const org = await getOrg(db, req.auth.orgId);
    return {
      ...client,
      timezone: org.timezone,
      waiverRequired: org.waiverRequired,
      tags: (await tagsFor(db, req.auth.orgId, [id])).get(id) ?? [],
      waiver: { ...(await waiverStatuses(db, org, [id])).get(id)!, history: await waiverHistory(db, req.auth.orgId, id) },
      healthNotes: await notesFor(db, req.auth.orgId, id),
      summary: {
        attended,
        noShows: history.filter((h) => h.attendance === "no_show").length,
        lateCancels: history.filter((h) => h.status === "late_cancelled").length,
      },
      history,
      fees: clientFees.map((f) => ({ ...f, amount: money(f.amountCents, f.currency) })),
    };
  });

  /** Fees to collect (or ?status=waived, charged or all), with the class each one is for. */
  app.get("/fees", async (req) => {
    const { status } = parse(feeQuery, req.query);
    const org = await getOrg(db, req.auth.orgId);
    const rows = await db
      .select({ fee: fees, firstName: users.firstName, lastName: users.lastName, className: classTypes.name, startsAt: classSessions.startsAt })
      .from(fees)
      .innerJoin(users, eq(users.id, fees.clientId))
      .leftJoin(bookings, eq(bookings.id, fees.bookingId))
      .leftJoin(classSessions, eq(classSessions.id, bookings.sessionId))
      .leftJoin(classTypes, eq(classTypes.id, classSessions.classTypeId))
      .where(and(eq(fees.orgId, req.auth.orgId), status === "all" ? undefined : inArray(fees.status, status ? [status] : ["pending"])))
      .orderBy(desc(fees.createdAt))
      .limit(500);
    const now = new Date();
    const when = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: org.timezone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(d).replace(",", "");
    return Promise.all(
      rows.map(async (r) => {
        // No-show fees follow attendance until it locks at midnight after the class; others are final straight away.
        const f = r.fee.status === "pending" ? await feeFinalAt(db, req.auth.orgId, r.fee) : null;
        const final = !f || now >= f.at;
        return {
          ...r.fee,
          amount: money(r.fee.amountCents, r.fee.currency),
          typeLabel: OPTION_LABELS.feeType[r.fee.type],
          clientName: `${r.firstName} ${r.lastName}`,
          /** The class it's for, e.g. "Reformer Flow, Tue 22 Dec 7:00 pm" (none for package fees). */
          className: r.className ?? null,
          classWhen: r.startsAt ? when(r.startsAt) : null,
          final,
          finalAt: f?.at.toISOString() ?? null,
          finalNote: final ? null : `Can still change until ${f!.text} (if attendance is corrected)`,
        };
      }),
    );
  });

  app.post("/fees/:id/waive", async (req) => {
    requirePermission(req, "manageBookings");
    const { id } = parse(idParam, req.params);
    const { reason } = parse(schemas.waiveFee, req.body);
    return inTx(app, async (tx) => {
      const [fee] = await tx.select().from(fees).where(and(eq(fees.id, id), eq(fees.orgId, req.auth.orgId))).for("update");
      if (!fee) throw notFound("fee");
      if (fee.status !== "pending") throw conflict("fee_not_pending", fee.status === "waived" ? "This fee has already been waived." : "This fee has already been paid. Refund it instead.");
      const [updated] = await tx.update(fees).set({ status: "waived", waivedBy: req.auth.userId, waivedAt: new Date(), waivedReason: reason }).where(eq(fees.id, id)).returning();
      await voidFor(tx, { feeId: id });
      await audit(tx, { orgId: req.auth.orgId, actorId: req.auth.userId, action: "fee.waived", entityType: "fee", entityId: id, details: { reason } });
      return updated;
    });
  });
}
