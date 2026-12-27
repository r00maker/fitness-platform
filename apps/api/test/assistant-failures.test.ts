import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import { eq } from "drizzle-orm";
import { assistantMessages, assistantUsage } from "../src/db/schema.js";
import { setAssistantModel, withModel, type ModelRequest, type ModelResponse } from "../src/modules/assistant/model.js";
import { app, db, pool, reset, studio } from "./helpers.js";

// Its own file, so these questions don't count towards the other assistant tests' rate limit.
beforeEach(reset);
afterEach(() => setAssistantModel(null));
afterAll(async () => {
  await app.close();
  await pool.end();
});

const usage = { input_tokens: 1200, output_tokens: 80, cache_read_input_tokens: 9000, cache_creation_input_tokens: 0 } as ModelResponse["usage"];
const tool = (name: string, input: unknown): ModelResponse => ({ content: [{ type: "tool_use", id: `t_${name}_${Math.random().toString(36).slice(2, 8)}`, name, input, caller: { type: "direct" } }] as ModelResponse["content"], stop_reason: "tool_use", usage });
const say = (text: string): ModelResponse => ({ content: [{ type: "text", text, citations: null }] as ModelResponse["content"], stop_reason: "end_turn", usage });
function script(steps: ((req: ModelRequest) => ModelResponse)[]) {
  const seen: ModelRequest[] = [];
  let i = 0;
  setAssistantModel(async (req) => {
    seen.push(structuredClone(req));
    const step = steps[i++];
    if (!step) throw new Error("script ran out");
    return step(req);
  });
  return seen;
}
async function setup() {
  const s = await studio();
  const ask = (who: { call: (m: "POST", u: string, b: unknown) => Promise<{ status: number; body: any }> }, text: string, chatId?: string) => who.call("POST", "/assistant/ask", { text, ...(chatId ? { chatId } : {}) });
  return { s, ask };
}

describe("support assistant: answers that fail or are refused", () => {
  const failed = (): ModelResponse => ({ ...tool("find_client", { query: "Dev" }), stop_reason: "schema_enforcement_failed" as never });
  it("asks once more when an answer doesn't match a tool's schema, and never runs that answer's tools", async () => {
    const { s, ask } = await setup();
    const seen = script([() => failed(), () => say("You can book from the class page.")]);
    const r = await ask(s.owner, "How do I book someone in?");
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.reply).toBe("You can book from the class page.");
    expect(seen).toHaveLength(2);
    // The failed answer isn't part of the conversation the second try sees.
    expect(JSON.stringify(seen[1]!.messages)).not.toContain("find_client");
    // Both tries count towards usage.
    expect((await db.select().from(assistantUsage))[0]!.inputTokens).toBe(2 * 1200 + 2 * 0);
  });
  it("gives a plain reply when it fails twice, or refuses, and keeps only that reply in the chat", async () => {
    const { s, ask } = await setup();
    script([() => failed(), () => failed()]);
    const r = await ask(s.owner, "How do I book someone in?");
    expect(r.body.reply).toMatch(/couldn't come up with an answer/);
    script([() => ({ ...tool("find_client", { query: "Dev" }), stop_reason: "refusal" })]);
    const r2 = await ask(s.owner, "Something odd", r.body.chatId);
    expect(r2.body.reply).toMatch(/can't help with that one/);
    const stored = await db.select().from(assistantMessages).where(eq(assistantMessages.chatId, r.body.chatId));
    // No cut-off tool calls are kept (they'd break the next question).
    expect(JSON.stringify(stored.map((m) => m.content))).not.toContain("tool_use");
    // The chat carries on.
    script([() => say("Sure.")]);
    expect((await ask(s.owner, "Thanks", r.body.chatId)).status).toBe(200);
  });
  it("falls back to the backup model if the configured one has been retired", async () => {
    const cfg = { ASSISTANT_MODEL: "claude-old-model", ASSISTANT_FALLBACK_MODEL: "claude-opus-5-6" };
    const tried: string[] = [];
    const out = await withModel(cfg, async (model) => {
      tried.push(model);
      if (model === "claude-old-model") throw new Anthropic.NotFoundError(404, { type: "error", error: { type: "not_found_error", message: "model: claude-old-model" } }, "not found", new Headers());
      return "ok";
    });
    expect(out).toBe("ok");
    expect(tried).toEqual(["claude-old-model", "claude-opus-5-6"]);
    // Other errors aren't hidden.
    await expect(withModel(cfg, async () => { throw new Anthropic.RateLimitError(429, undefined, "slow down", new Headers()); })).rejects.toBeInstanceOf(Anthropic.RateLimitError);
  });
});

