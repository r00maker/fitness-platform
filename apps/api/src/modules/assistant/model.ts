/**
 * The connection to Claude (Anthropic's API), in one place and swappable in tests.
 *
 * - One platform key (ANTHROPIC_API_KEY), server side only. Studios never see it.
 * - The guide and instructions come first and are cached, so each question costs a fraction of
 *   the full price for them.
 * - If the model declines a request for safety reasons, the API retries once on its default
 *   fallback model (server-side fallback). If that declines too, the person is told politely.
 * - If the configured model is ever retired (the API answers "not found"), the request is made
 *   again on ASSISTANT_FALLBACK_MODEL and a warning is logged, so AI features keep working until
 *   ASSISTANT_MODEL is updated.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Config } from "../../config.js";

export type ModelMessage = Anthropic.Beta.BetaMessageParam;
export type ModelTool = Anthropic.Beta.BetaTool;
export type ModelResponse = Pick<Anthropic.Beta.BetaMessage, "content" | "stop_reason" | "usage">;
export interface ModelRequest {
  system: Anthropic.Beta.BetaTextBlockParam[];
  messages: ModelMessage[];
  tools: ModelTool[];
}
export type ModelCall = (req: ModelRequest) => Promise<ModelResponse>;

let override: ModelCall | null = null;
/** Tests: answer with a script instead of calling the real API. */
export const setAssistantModel = (fn: ModelCall | null) => (override = fn);

let client: Anthropic | null = null;
/** Try the configured model; if it's been retired ("not found"), try the fallback model once. */
export async function withModel<T>(cfg: Pick<Config, "ASSISTANT_MODEL" | "ASSISTANT_FALLBACK_MODEL">, run: (model: string) => Promise<T>): Promise<T> {
  try {
    return await run(cfg.ASSISTANT_MODEL);
  } catch (e) {
    if (!(e instanceof Anthropic.NotFoundError) || !cfg.ASSISTANT_FALLBACK_MODEL || cfg.ASSISTANT_FALLBACK_MODEL === cfg.ASSISTANT_MODEL) throw e;
    console.warn(`[assistant] Model "${cfg.ASSISTANT_MODEL}" wasn't found (retired?). Using "${cfg.ASSISTANT_FALLBACK_MODEL}" instead. Update ASSISTANT_MODEL.`);
    return run(cfg.ASSISTANT_FALLBACK_MODEL);
  }
}

/** Output that never matched a schema (a strict tool or structured output) is discarded and asked for once more. */
export const SCHEMA_FAILED = "schema_enforcement_failed";
function retryOnSchemaFailure<R, T extends { stop_reason: string | null; usage: ModelResponse["usage"] }>(call: (req: R) => Promise<T>): (req: R) => Promise<T> {
  return async (req) => {
    const first = await call(req);
    if (first.stop_reason !== SCHEMA_FAILED) return first;
    const again = await call(req);
    // Both attempts are paid for, so both count towards the studio's usage.
    return { ...again, usage: { ...again.usage, input_tokens: again.usage.input_tokens + first.usage.input_tokens, output_tokens: again.usage.output_tokens + first.usage.output_tokens } };
  };
}

export function modelFor(cfg: Pick<Config, "ANTHROPIC_API_KEY" | "ASSISTANT_MODEL" | "ASSISTANT_FALLBACK_MODEL">): ModelCall | null {
  if (override) return retryOnSchemaFailure(override);
  if (!cfg.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
  const c = client;
  return retryOnSchemaFailure(async (req: ModelRequest) =>
    withModel(cfg, (model) => c.beta.messages.create({
      model,
      max_tokens: 4096,
      // Short, practical answers: medium effort is plenty and keeps replies quick.
      output_config: { effort: "medium" },
      // Earlier thinking in a chat is tied to the instructions and tools it was written with. Those
      // change when we deploy (the guide, the tools), so older blocks are dropped rather than refused.
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      // Cache the conversation so far, as well as the guide (marked on the system block).
      cache_control: { type: "ephemeral" },
      betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
      fallbacks: "default",
      system: req.system,
      messages: req.messages,
      tools: req.tools,
    })));
}

// --- Writers (announcements, campaign drafts) ---------------------------------------------
export interface WriterRequest {
  system: string;
  prompt: string;
  /** JSON schema the answer must follow (structured output). */
  schema: Record<string, unknown>;
}
export type WriterCall = (req: WriterRequest) => Promise<{ json: unknown; stop_reason: string | null; usage: ModelResponse["usage"] }>;
let writerOverride: WriterCall | null = null;
/** Tests: answer with a script instead of calling the real API. */
export const setWriterModel = (fn: WriterCall | null) => (writerOverride = fn);

/**
 * Writing is a short, well-specified job, so it runs at low effort: quick and cheap, with the
 * writing guide doing the heavy lifting. Answers come back as JSON in a fixed shape.
 */
export function writerFor(cfg: Pick<Config, "ANTHROPIC_API_KEY" | "ASSISTANT_MODEL" | "ASSISTANT_FALLBACK_MODEL">): WriterCall | null {
  if (writerOverride) return retryOnSchemaFailure(writerOverride);
  if (!cfg.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
  const c = client;
  return retryOnSchemaFailure(async (req: WriterRequest) => {
    const res = await withModel(cfg, (model) => c.beta.messages.create({
      model,
      max_tokens: 4000,
      output_config: { effort: "low", format: { type: "json_schema", schema: req.schema } },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: req.prompt }],
    }));
    // Output that never matched the schema is discarded (and asked for once more).
    if ((res.stop_reason as string) === SCHEMA_FAILED) return { json: null, stop_reason: res.stop_reason as string, usage: res.usage };
    const text = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text").map((b) => b.text).join("");
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { json, stop_reason: res.stop_reason, usage: res.usage };
  });
}

// --- HQ assistant (our own team) --------------------------------------------------------------
let hqOverride: ModelCall | null = null;
/** Tests: answer with a script instead of calling the real API. */
export const setHqModel = (fn: ModelCall | null) => (hqOverride = fn);

/**
 * For our team, accuracy matters more than speed or cost: the most capable model at high effort,
 * with thinking (always on for it) kept in the conversation. Streamed, so long, careful answers
 * don't hit request time-outs. If the model declines, the API retries once on its default fallback.
 */
export function hqModelFor(cfg: Pick<Config, "ANTHROPIC_API_KEY" | "HQ_ASSISTANT_MODEL" | "HQ_ASSISTANT_EFFORT">): ModelCall | null {
  if (hqOverride) return hqOverride;
  if (!cfg.ANTHROPIC_API_KEY) return null;
  client ??= new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY, maxRetries: 2, timeout: 60_000 });
  const c = client;
  return async (req) =>
    c.beta.messages
      .stream(
        {
          model: cfg.HQ_ASSISTANT_MODEL,
          max_tokens: 32_000,
          output_config: { effort: cfg.HQ_ASSISTANT_EFFORT },
          cache_control: { type: "ephemeral" },
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system: req.system,
          messages: req.messages,
          // Tool inputs stream as they're written; they're checked against their schema before running.
          tools: req.tools.map((t) => ({ ...t, eager_input_streaming: true })),
        },
        { timeout: 10 * 60_000 },
      )
      .finalMessage();
}

/**
 * Why a call to Claude failed, in words the person can act on. Most of these are for whoever runs
 * the server (the key, the account's credit, the model setting), so the message says so; the rest
 * are worth trying again. Never includes the key itself.
 */
export function explainAiError(e: unknown, what: "writer" | "assistant"): { code: string; message: string; retry: boolean } {
  const who = what === "writer" ? "The writer" : "The assistant";
  const detail = e instanceof Anthropic.APIError ? String(e.message ?? "") : "";
  if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
    return { code: "ai_key_rejected", message: `${who} isn't working: the AI service didn't accept Skedoo's key. Whoever runs your server needs to check ANTHROPIC_API_KEY.`, retry: false };
  }
  if (e instanceof Anthropic.BadRequestError && /credit balance/i.test(detail)) {
    return { code: "ai_out_of_credit", message: `${who} isn't working: the AI service account has run out of credit. Whoever runs your server needs to add credit in the Claude Console (Billing).`, retry: false };
  }
  if (e instanceof Anthropic.NotFoundError) {
    return { code: "ai_model_missing", message: `${who} isn't working: the AI model it's set to use isn't available. Whoever runs your server needs to check ASSISTANT_MODEL.`, retry: false };
  }
  if (e instanceof Anthropic.RateLimitError) return { code: "ai_busy", message: `${who} is busy right now. Please try again in a minute.`, retry: true };
  if (e instanceof Anthropic.BadRequestError) {
    return { code: "ai_request_rejected", message: `${who} couldn't draft that: the AI service turned the request down. Please try again, and tell Skedoo support if it keeps happening.`, retry: false };
  }
  return { code: "assistant_error", message: `${who} couldn't ${what === "writer" ? "draft that" : "answer"} just now. Please try again in a minute.`, retry: true };
}
