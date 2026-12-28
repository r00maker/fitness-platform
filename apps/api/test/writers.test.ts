import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { aiDraftSessions, assistantSettings, assistantUsage, emailCampaigns, emailDesigns } from "../src/db/schema.js";
import Anthropic from "@anthropic-ai/sdk";
import { setWriterModel, type WriterRequest } from "../src/modules/assistant/model.js";
import { app, db, person, pool, reset, studio } from "./helpers.js";

beforeEach(reset);
afterEach(() => setWriterModel(null));
afterAll(async () => {
  await app.close();
  await pool.end();
});

const usage = { input_tokens: 900, output_tokens: 150, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } as never;
function writer(json: unknown) {
  const seen: WriterRequest[] = [];
  setWriterModel(async (req) => {
    seen.push(req);
    return { json, stop_reason: "end_turn", usage };
  });
  return seen;
}

describe("writing agents: drafts that don't match the shape", () => {
  it("asks once more, and gives a draft when the second try matches", async () => {
    const s = await studio();
    let n = 0;
    setWriterModel(async () => (++n === 1 ? { json: null, stop_reason: "schema_enforcement_failed", usage } : { json: { title: "Closed Monday", message: "We're closed on Monday for a public holiday.", importance: "info" }, stop_reason: "end_turn", usage }));
    const r = await s.owner.call("POST", "/agents/write/announcement", { brief: "closed monday" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.draft).toMatchObject({ title: "Closed Monday" });
    expect(n).toBe(2);
    // If both tries fail, it says so instead of guessing.
    setWriterModel(async () => ({ json: null, stop_reason: "schema_enforcement_failed", usage }));
    expect((await s.owner.call("POST", "/agents/write/announcement", { brief: "closed monday" })).body.error.code).toBe("couldnt_write");
  });
});

describe("draft sessions: one credit covers a draft and a few changes", () => {
  const announcement = { title: "Lift out of order today", message: "Our lift is being repaired. Please take the stairs to Studio 1.", importance: "important" };
  it("gives 3 free changes, then a change uses 1 credit and brings 3 more", async () => {
    const s = await studio();
    const seen = writer(announcement);
    const d = await s.owner.call("POST", "/agents/write/announcement", { brief: "lift broken, use stairs" });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.session).toMatchObject({ tweaksLeft: 3 });
    const tweak = (instruction: string, extra: object = {}) => s.owner.call("POST", "/ai/tweak", { sessionId: d.body.session.id, instruction, current: { title: "Lift out of order", text: "Please take the stairs to Studio 1 (my edit).", importance: "important" }, ...extra });
    for (const [i, left] of [[1, 2], [2, 1], [3, 0]] as const) {
      const t = await tweak(i === 1 ? "friendlier" : i === 2 ? "shorter" : "more formal");
      expect(t.status, JSON.stringify(t.body)).toBe(200);
      expect(t.body).toMatchObject({ creditsUsed: 0, session: { tweaksLeft: left } });
    }
    // The writer is told to keep the facts and gets the person's own edits, kept apart from its rules.
    const last = seen.at(-1)!;
    expect(last.prompt).toMatch(/Keep every fact exactly as it is/);
    expect(last.prompt).toMatch(/<change>\nmore formal\n<\/change>/);
    expect(last.prompt).toMatch(/Text: Please take the stairs to Studio 1 \(my edit\)\./);
    // Free changes count their tokens but not credits.
    let [u] = await db.select().from(assistantUsage);
    expect(u!.replies).toBe(1);
    expect(u!.inputTokens).toBe(4 * 900);
    // The 4th change needs a credit, and asks first.
    const no = await tweak("even shorter");
    expect(no.status).toBe(409);
    expect(no.body.error.code).toBe("free_changes_used");
    expect(no.body.error.message).toMatch(/3 free changes are used up\. Another change uses 1 AI credit/);
    const paid = await tweak("even shorter", { useCredit: true });
    expect(paid.body).toMatchObject({ creditsUsed: 1, session: { tweaksLeft: 3 } });
    [u] = await db.select().from(assistantUsage);
    expect(u!.replies).toBe(2);
  });

  it("only the person who drafted it can use its changes; an old draft's changes run out", async () => {
    const s = await studio();
    writer(announcement);
    const d = await s.owner.call("POST", "/agents/write/announcement", { brief: "lift broken, use stairs" });
    const body = { sessionId: d.body.session.id, instruction: "friendlier", current: { title: "Lift", text: "Use the stairs." } };
    const fd = await person(s.orgId, "front_desk", "Faye");
    expect((await fd.call("POST", "/ai/tweak", body)).status).toBe(404);
    const other = await studio();
    expect((await other.owner.call("POST", "/ai/tweak", body)).status).toBe(404);
    await db.update(aiDraftSessions).set({ expiresAt: new Date(Date.now() - 60_000) });
    const old = await s.owner.call("POST", "/ai/tweak", body);
    expect(old.body.error).toMatchObject({ code: "free_changes_used", message: expect.stringMatching(/run out of time/) });
    expect((await s.owner.call("POST", "/ai/tweak", { ...body, useCredit: true })).body).toMatchObject({ creditsUsed: 1, session: { tweaksLeft: 3 } });
  });

  it("gives a free change back if the writer fails, and works for offers too", async () => {
    const s = await studio();
    writer(announcement);
    const d = await s.owner.call("POST", "/agents/write/announcement", { brief: "lift broken, use stairs" });
    setWriterModel(async () => { throw new Error("socket hang up"); });
    expect((await s.owner.call("POST", "/ai/tweak", { sessionId: d.body.session.id, instruction: "friendlier", current: { title: "Lift", text: "Use the stairs." } })).status).toBe(502);
    expect((await db.select().from(aiDraftSessions))[0]!.tweaksUsed).toBe(0);
    // An offer drafted with "Write with AI": the change comes back as a title and text.
    writer({ title: "Bring a friend free", text: "This Saturday your friend's first class is on us." });
    const o = await s.owner.call("POST", "/ai/write", { kind: "message", brief: "bring a friend free on saturday" });
    expect(o.body.session).toMatchObject({ tweaksLeft: 3 });
    writer({ title: "Bring a friend, on us", text: "Saturday: your friend's first class is free!" });
    const t = await s.owner.call("POST", "/ai/tweak", { sessionId: o.body.session.id, instruction: "more excited", current: { title: "Bring a friend free", text: "This Saturday your friend's first class is on us." } });
    expect(t.body).toMatchObject({ draft: { title: "Bring a friend, on us", text: "Saturday: your friend's first class is free!" }, creditsUsed: 0, session: { tweaksLeft: 2 } });
  });
});

describe("writing agents: when the AI service refuses", () => {
  it("says what's wrong: no credit, a rejected key, a missing model, or just busy", async () => {
    const s = await studio();
    const err = (Cls: unknown, status: number, message: string) => new (Cls as new (...a: unknown[]) => Error)(status, { type: "error", error: { type: "invalid_request_error", message } }, message, new Headers());
    const cases: [Error, string, RegExp][] = [
      [err(Anthropic.BadRequestError, 400, "Your credit balance is too low to access the Anthropic API."), "ai_out_of_credit", /run out of credit.*Claude Console/],
      [err(Anthropic.AuthenticationError, 401, "invalid x-api-key"), "ai_key_rejected", /didn't accept Skedoo's key.*ANTHROPIC_API_KEY/],
      [err(Anthropic.NotFoundError, 404, "model: claude-typo"), "ai_model_missing", /ASSISTANT_MODEL/],
      [err(Anthropic.RateLimitError, 429, "rate limited"), "ai_busy", /try again in a minute/],
      [new Error("socket hang up"), "assistant_error", /couldn't draft that just now/],
    ];
    for (const [e, code, msg] of cases) {
      setWriterModel(async () => { throw e; });
      const r = await s.owner.call("POST", "/agents/write/announcement", { brief: "closed monday" });
      expect(r.status).toBe(502);
      expect(r.body.error.code).toBe(code);
      expect(r.body.error.message).toMatch(msg);
      expect(JSON.stringify(r.body)).not.toMatch(/sk-ant/);
    }
    // Nothing was charged for the failed tries.
    expect(await db.select().from(assistantUsage)).toHaveLength(0);
  });
});

describe("writing agents", () => {
  it("drafts an announcement in the studio's voice, for staff who can post them", async () => {
    const s = await studio();
    const fd = await person(s.orgId, "front_desk", "Faye");
    const seen = writer({ title: "Lift out of order today", message: "The lift at Central is being repaired. Please take the stairs to Studio 1, and give yourself a few extra minutes.", importance: "important" });
    const r = await fd.call("POST", "/agents/write/announcement", { brief: "lift broken at central, use stairs" });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ draft: { title: "Lift out of order today", importance: "important" }, creditsUsed: 1 });
    // The writer gets the guide, the studio's real names and the brief, kept apart from its rules.
    expect(seen[0]!.system).toMatch(/Never invent dates, times, prices/);
    expect(seen[0]!.prompt).toMatch(/Studio: Test Studio/);
    expect(seen[0]!.prompt).toMatch(/Classes: Reformer Pilates/);
    expect(seen[0]!.prompt).toMatch(/<brief>\nlift broken at central, use stairs\n<\/brief>/);
    expect(seen[0]!.prompt).not.toMatch(/Chloe|Dev|Eve|@example\.com/); // no client details
    expect(seen[0]!.schema).toMatchObject({ required: ["title", "message", "importance"] });
    expect((await db.select().from(assistantUsage))[0]!.replies).toBe(1);
    // Instructors don't post announcements.
    expect((await s.ana.call("POST", "/agents/write/announcement", { brief: "hello there" })).status).toBe(403);
  });

  it("drafts a campaign email in the builder (never sends it) and uses 3 credits", async () => {
    const s = await studio();
    writer({ name: "December intro offer", subject: "Your first Reformer class, on us", preheader: "New to the studio? Try a class this December.", heading: "Hi {{first_name}}, try Reformer this December", paragraphs: ["Bring a friend to Central and both of you get [offer].", "- 50 minutes\n- All levels"], buttonLabel: "Book a class" });
    const r = await s.owner.call("POST", "/agents/write/campaign", { brief: "intro offer for december, reformer, bring a friend" });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ name: "December intro offer", creditsUsed: 3 });
    const [email] = await db.select().from(emailDesigns).where(eq(emailDesigns.id, r.body.emailId));
    expect(email!.design.subject).toBe("Your first Reformer class, on us");
    expect(email!.design.blocks.map((b) => b.type)).toEqual(["heading", "text", "text", "button"]);
    expect(email!.design.blocks.at(-1)).toMatchObject({ type: "button", label: "Book a class", url: "http://localhost:5173" });
    const [campaign] = await db.select().from(emailCampaigns).where(eq(emailCampaigns.id, r.body.campaignId));
    expect(campaign).toMatchObject({ status: "draft", sentAt: null, emailId: email!.id });
    expect((await db.select().from(assistantUsage))[0]!.replies).toBe(3);
    expect((await s.ana.call("POST", "/agents/write/campaign", { brief: "intro offer" })).status).toBe(403);
  });

  it("checks there are enough AI credits first", async () => {
    const s = await studio();
    await db.insert(assistantSettings).values({ orgId: s.orgId, monthlyAllowance: 2 });
    writer({ name: "x", subject: "x", preheader: "x", heading: "x", paragraphs: ["x"], buttonLabel: "Book" });
    const r = await s.owner.call("POST", "/agents/write/campaign", { brief: "intro offer for december" });
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({ code: "assistant_limit", message: expect.stringMatching(/needs 3 AI credits and your studio has 2 left/) });
    setWriterModel(null);
    expect((await s.owner.call("POST", "/agents/write/announcement", { brief: "hello world" })).body.error.code).toBe("assistant_unavailable");
  });
});
