/**
 * Staff accounts. Owners and admins add staff by email; the new person gets an email pointing to
 * the studio app, where they sign in with that email address and a code emailed to them (there's
 * no password to set). Their account is linked to that sign-in the first time (lib/identity.ts),
 * and the invite counts as accepted when they first open the app (GET /me/studios).
 *
 * Safeguards: only the owner adds or removes admins; nobody can remove the owner or themselves;
 * invite links are random, stored only as a hash, single-use and expire after 7 days.
 */
import type { FastifyInstance } from "fastify";
import { and, eq, inArray, sql } from "drizzle-orm";
import { OPTION_LABELS, schemas } from "@studio/shared";
import { z } from "zod";
import type { DbOrTx } from "../../db/client.js";
import { memberships, organizations, staffInvites, users } from "../../db/schema.js";
import { audit } from "../../lib/audit.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { inTx } from "../../lib/route.js";
import { randomToken, sha256 } from "../../lib/secrets.js";
import { parse } from "../../lib/validate.js";
import { requirePermission } from "../../plugins/auth.js";
import { notify } from "../notifications/outbox.js";
import { checkAdminSeats } from "../settings/plans.js";
import { getOrg } from "../sessions/context.js";

const INVITE_DAYS = 7;
const STAFF_ROLES = ["owner", "admin", "front_desk", "instructor"] as const;
const userParam = z.object({ userId: schemas.id });
const roleLabel = (r: string) => OPTION_LABELS.role[r as keyof typeof OPTION_LABELS.role] ?? r;

/** Record a fresh invite and email it, pointing to the studio app. (Also used by HQ to invite a new studio's owner.) */
export async function sendStaffInvite(tx: DbOrTx, appUrl: string, orgId: string, userId: string, role: string, invitedBy: string | null) {
  const [u] = await tx.select().from(users).where(eq(users.id, userId));
  const [org] = await tx.select({ name: organizations.name }).from(organizations).where(eq(organizations.id, orgId));
  const [by] = invitedBy ? await tx.select({ first: users.firstName, last: users.lastName }).from(users).where(eq(users.id, invitedBy)) : [];
  await tx.delete(staffInvites).where(and(eq(staffInvites.orgId, orgId), eq(staffInvites.userId, userId), sql`${staffInvites.acceptedAt} is null`));
  const token = randomToken(24);
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await tx.insert(staffInvites).values({ orgId, userId, email: u!.email, role: role as never, tokenHash: sha256(token), expiresAt, invitedBy });
  await notify(tx, {
    orgId, userIds: [userId], template: "staff.invite", channels: ["email"],
    data: { firstName: u!.firstName, email: u!.email, studioName: org!.name, invitedBy: by ? `${by.first} ${by.last}` : invitedBy ? "The studio" : "Our team", roleLabel: roleLabel(role).toLowerCase(), link: appUrl },
  });
  return expiresAt;
}

export async function staffRoutes(app: FastifyInstance) {
  const { db, config } = app;
  const appUrl = config.STUDIO_APP_URL.replace(/\/$/, "");

  const sendInvite = (tx: DbOrTx, orgId: string, userId: string, role: string, invitedBy: string) => sendStaffInvite(tx, appUrl, orgId, userId, role, invitedBy);

  app.register(async (admin) => {
    admin.addHook("preHandler", async (req) => requirePermission(req, "manageStaff"));

    /** Everyone on the team, with whether they've set their password yet. */
    admin.get("/staff/team", async (req) => {
      const rows = await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email, phone: users.phone, role: memberships.role, active: memberships.active })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.orgId, req.auth.orgId), inArray(memberships.role, [...STAFF_ROLES])));
      const invites = await db.select().from(staffInvites).where(eq(staffInvites.orgId, req.auth.orgId));
      return rows
        .filter((r) => r.active)
        .map((r) => {
          const mine = invites.filter((i) => i.userId === r.id);
          const pending = mine.find((i) => !i.acceptedAt);
          const accepted = mine.some((i) => i.acceptedAt);
          return {
            ...r,
            roleLabel: roleLabel(r.role),
            // Invited: they haven't opened the studio app yet.
            status: accepted || !mine.length ? "active" : "invited",
            invitedAt: pending?.createdAt ?? null,
          };
        });
    });

    /** Add a staff member: they get an email to set their password. */
    admin.post("/staff/invites", async (req, reply) => {
      const input = parse(schemas.inviteStaff, req.body);
      if (input.role === "admin" && req.auth.role !== "owner") throw forbidden("Only the owner can add admins.");
      const email = input.email.trim().toLowerCase();
      const out = await inTx(app, async (tx) => {
        if (input.role === "admin") await checkAdminSeats(tx, await getOrg(tx, req.auth.orgId));
        let [u] = await tx.select().from(users).where(sql`lower(${users.email}) = ${email}`);
        if (u) {
          const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, req.auth.orgId), eq(memberships.userId, u.id)));
          if (m?.role === "client") throw conflict("already_client", `${email} belongs to one of your clients. Staff need their own sign-in: use a different email address (for example a work one).`);
          if (m?.active) throw conflict("already_staff", `${u.firstName} ${u.lastName} is already on your team.`);
          if (m) await tx.update(memberships).set({ active: true, role: input.role }).where(eq(memberships.id, m.id));
          else await tx.insert(memberships).values({ orgId: req.auth.orgId, userId: u.id, role: input.role });
        } else {
          [u] = await tx.insert(users).values({ email, firstName: input.firstName, lastName: input.lastName, phone: input.phone ?? null }).returning();
          await tx.insert(memberships).values({ orgId: req.auth.orgId, userId: u!.id, role: input.role });
        }
        const expiresAt = await sendInvite(tx, req.auth.orgId, u!.id, input.role, req.auth.userId);
        await audit(tx, { orgId: req.auth.orgId, actorId: req.auth.userId, action: "staff.invited", entityType: "user", entityId: u!.id, details: { role: input.role } });
        return { id: u!.id, email, role: input.role, status: "invited", inviteExpiresAt: expiresAt };
      });
      reply.code(201);
      return out;
    });

    admin.post("/staff/:userId/resend-invite", async (req) => {
      const { userId } = parse(userParam, req.params);
      return inTx(app, async (tx) => {
        const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, req.auth.orgId), eq(memberships.userId, userId), eq(memberships.active, true)));
        if (!m || m.role === "client") throw notFound("staff member");
        const [done] = await tx.select({ id: staffInvites.id }).from(staffInvites).where(and(eq(staffInvites.orgId, req.auth.orgId), eq(staffInvites.userId, userId), sql`${staffInvites.acceptedAt} is not null`));
        if (done) throw conflict("already_accepted", "They've already set their password. If they've forgotten it, they can reset it from the sign-in page.");
        return { inviteExpiresAt: await sendInvite(tx, req.auth.orgId, userId, m.role, req.auth.userId) };
      });
    });

    admin.patch("/staff/:userId/role", async (req) => {
      const { userId } = parse(userParam, req.params);
      const { role } = parse(schemas.changeStaffRole, req.body);
      return inTx(app, async (tx) => {
        const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, req.auth.orgId), eq(memberships.userId, userId), eq(memberships.active, true)));
        if (!m || m.role === "client") throw notFound("staff member");
        if (m.role === "owner") throw forbidden("The owner's role can't be changed here.");
        if (userId === req.auth.userId) throw badRequest("own_role", "You can't change your own role. Ask the owner.");
        if ((role === "admin" || m.role === "admin") && req.auth.role !== "owner") throw forbidden("Only the owner can make someone an admin or change an admin's role.");
        if (role === "admin" && m.role !== "admin") await checkAdminSeats(tx, await getOrg(tx, req.auth.orgId));
        await tx.update(memberships).set({ role }).where(eq(memberships.id, m.id));
        await audit(tx, { orgId: req.auth.orgId, actorId: req.auth.userId, action: "staff.role_changed", entityType: "user", entityId: userId, details: { from: m.role, to: role } });
        return { id: userId, role, roleLabel: roleLabel(role) };
      });
    });

    /** Remove someone's access to this studio. Their past classes and pay records stay. */
    admin.delete("/staff/:userId", async (req, reply) => {
      const { userId } = parse(userParam, req.params);
      await inTx(app, async (tx) => {
        const [m] = await tx.select().from(memberships).where(and(eq(memberships.orgId, req.auth.orgId), eq(memberships.userId, userId), eq(memberships.active, true)));
        if (!m || m.role === "client") throw notFound("staff member");
        if (m.role === "owner") throw forbidden("The owner can't be removed.");
        if (userId === req.auth.userId) throw badRequest("remove_self", "You can't remove yourself.");
        if (m.role === "admin" && req.auth.role !== "owner") throw forbidden("Only the owner can remove an admin.");
        await tx.update(memberships).set({ active: false }).where(eq(memberships.id, m.id));
        await tx.delete(staffInvites).where(and(eq(staffInvites.orgId, req.auth.orgId), eq(staffInvites.userId, userId), sql`${staffInvites.acceptedAt} is null`));
        await audit(tx, { orgId: req.auth.orgId, actorId: req.auth.userId, action: "staff.removed", entityType: "user", entityId: userId });
      });
      return reply.code(204).send();
    });
  });
}
