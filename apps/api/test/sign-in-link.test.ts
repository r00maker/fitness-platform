import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { locations, memberships, organizations, platformStaff, users } from "../src/db/schema.js";
import { app, config, db, pool, reset } from "./helpers.js";
import { fixEmail, planEmailFix } from "../src/modules/account/change-email.js";

beforeEach(reset);
afterAll(async () => {
  await app.close();
  await pool.end();
});

/** A sign-in from the provider: its own id for the person, and their email (confirmed or not). */
const signIn = (email: string, confirmed = true, sub = randomUUID()) =>
  new SignJWT({ email, ...(confirmed ? { email_verified: true } : {}) }).setProtectedHeader({ alg: "HS256" }).setSubject(sub).setExpirationTime("1h").sign(new TextEncoder().encode(config.AUTH_DEV_SECRET!)).then((token) => ({ sub, token }));
const get = (token: string, url: string, studio?: string) => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}`, ...(studio ? { "x-studio-id": studio } : {}) } });

/** A studio our team set up, with an owner account made before they've ever signed in. */
async function studioSetUpForOwner(email: string) {
  const [org] = await db.insert(organizations).values({ name: "Breathe Pilates", timezone: "Asia/Singapore", currency: "SGD", lifecycle: "live" }).returning();
  await db.insert(locations).values({ orgId: org!.id, name: "Tanjong Pagar", timezone: "Asia/Singapore" });
  const [owner] = await db.insert(users).values({ email, firstName: "Olivia", lastName: "Tan" }).returning();
  await db.insert(memberships).values({ orgId: org!.id, userId: owner!.id, role: "owner" });
  return { orgId: org!.id, ownerId: owner!.id };
}

describe("signing in to an account made before the person first signed in", () => {
  it("links it on the first sign-in with that confirmed email, and keeps it linked", async () => {
    const { orgId, ownerId } = await studioSetUpForOwner("olivia@breathe.sg");
    const me = await signIn("Olivia@Breathe.SG");
    expect(me.sub).not.toBe(ownerId);
    const mine = (await get(me.token, "/v1/me/studios")).json();
    expect(mine).toMatchObject({ hasAccount: true, firstName: "Olivia", studios: [{ id: orgId, role: "owner" }] });
    expect((await get(me.token, "/v1/dashboard", orgId)).statusCode).toBe(200);
    const [u] = await db.select().from(users).where(eq(users.id, ownerId));
    expect(u!.authSubject).toBe(me.sub);
    // Signing in again later is the same account.
    const again = await signIn("olivia@breathe.sg", true, me.sub);
    expect((await get(again.token, "/v1/dashboard", orgId)).statusCode).toBe(200);
  });

  it("doesn't link without a confirmed email, or to an account already linked to someone else", async () => {
    const { orgId } = await studioSetUpForOwner("olivia@breathe.sg");
    const unconfirmed = await signIn("olivia@breathe.sg", false);
    expect((await get(unconfirmed.token, "/v1/me/studios")).json().studios).toEqual([]);
    expect((await get(unconfirmed.token, "/v1/dashboard", orgId)).statusCode).toBe(403);
    const real = await signIn("olivia@breathe.sg");
    expect((await get(real.token, "/v1/me/studios")).json().studios).toHaveLength(1);
    // A second sign-in account with the same email can't take it over.
    const other = await signIn("olivia@breathe.sg");
    expect((await get(other.token, "/v1/me/studios")).json().studios).toEqual([]);
    expect((await get(other.token, "/v1/dashboard", orgId)).statusCode).toBe(403);
  });

  it("people who signed up themselves are unchanged (their account has the provider's id)", async () => {
    const own = await signIn("new@studio.sg");
    await db.insert(users).values({ id: own.sub, email: "new@studio.sg", firstName: "New", lastName: "Person" });
    expect((await get(own.token, "/v1/me/studios")).json()).toMatchObject({ hasAccount: true, firstName: "New" });
    const [u] = await db.select().from(users).where(eq(users.id, own.sub));
    expect(u!.authSubject).toBeNull();
  });

  it("our own team, added for HQ before they signed in, get into HQ", async () => {
    const [staff] = await db.insert(users).values({ email: "ops@skedoo.io", firstName: "Ops", lastName: "Team" }).returning();
    await db.insert(platformStaff).values({ userId: staff!.id, role: "owner" });
    const me = await signIn("ops@skedoo.io");
    expect((await get(me.token, "/v1/platform/studios")).statusCode).toBe(200);
    const stranger = await signIn("someone@else.sg");
    expect((await get(stranger.token, "/v1/platform/studios")).statusCode).toBe(404);
  });
});

describe("correcting the email on an account that hasn't signed in yet", () => {
  it("fixes a typo so the right person gets in, and the wrong email doesn't", async () => {
    const { orgId } = await studioSetUpForOwner("olivia@breath.sg");
    const plan = await planEmailFix(db, "Olivia@Breath.SG", "olivia@breathe.sg");
    expect(plan).toMatchObject({ problem: null, account: { name: "Olivia Tan" }, studios: [{ name: "Breathe Pilates", role: "owner" }] });
    // Looking changes nothing.
    expect((await db.select().from(users).where(eq(users.email, "olivia@breath.sg")))).toHaveLength(1);
    expect((await fixEmail(db, "olivia@breath.sg", "olivia@breathe.sg")).problem).toBeNull();
    const right = await signIn("olivia@breathe.sg");
    expect((await get(right.token, "/v1/me/studios")).json().studios).toMatchObject([{ id: orgId, role: "owner" }]);
    const wrong = await signIn("olivia@breath.sg");
    expect((await get(wrong.token, "/v1/me/studios")).json().studios).toEqual([]);
  });

  it("refuses once the account has signed in, when the new email is taken, or when there's no such account", async () => {
    await studioSetUpForOwner("olivia@breathe.sg");
    await db.insert(users).values({ email: "taken@studio.sg", firstName: "Ana", lastName: "Lim" });
    expect((await planEmailFix(db, "olivia@breathe.sg", "taken@studio.sg")).problem).toMatch(/already exists/);
    expect((await planEmailFix(db, "nobody@studio.sg", "x@studio.sg")).problem).toMatch(/No account/);
    expect((await planEmailFix(db, "olivia@breathe.sg", "not-an-email")).problem).toMatch(/doesn't look like an email/);
    const me = await signIn("olivia@breathe.sg");
    await get(me.token, "/v1/me/studios"); // signs in: linked
    const after = await fixEmail(db, "olivia@breathe.sg", "olivia@new.sg");
    expect(after.problem).toMatch(/already signed in/);
    expect((await db.select().from(users).where(eq(users.email, "olivia@breathe.sg")))).toHaveLength(1);
  });
});
