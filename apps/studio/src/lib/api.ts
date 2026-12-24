/**
 * Talking to the API. Every call sends the sign-in token and the studio being used
 * (X-Studio-Id); the API reads the person's role from its own records.
 */
export const API_URL = (import.meta.env.VITE_API_URL ?? "http://localhost:3000").replace(/\/$/, "");

export interface Flag {
  code: string;
  message: string;
  /** The class it's about, when a change covers several. */
  sessionId?: string;
  title?: string;
  severity: "confirm" | "info";
}

/** An error the API explained: code, plain-English message, and any "please check" flags or field problems. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: { flags?: Flag[]; info?: Flag[]; fields?: Record<string, string>; [k: string]: unknown } = {},
  ) {
    super(message);
  }
  get needsConfirmation() {
    return this.code === "needs_confirmation";
  }
}

let tokenSource: () => Promise<string | null> = async () => null;
let studioId: string | null = null;
export const setTokenSource = (f: () => Promise<string | null>) => (tokenSource = f);
export const setStudio = (id: string | null) => (studioId = id);

export async function api<T = unknown>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown, opts: { auth?: boolean; studio?: string | null } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (opts.auth !== false) {
    const t = await tokenSource();
    if (t) headers.authorization = `Bearer ${t}`;
    const s = opts.studio === undefined ? studioId : opts.studio;
    if (s) headers["x-studio-id"] = s;
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "offline", "We couldn't reach the studio's system. Check your connection and try again.");
  }
  const text = await res.text();
  const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const e = (json.error ?? {}) as { code?: string; message?: string } & Record<string, unknown>;
    const { code, message, ...rest } = e;
    throw new ApiError(res.status, code ?? "error", message ?? "Something went wrong. Please try again.", rest as ApiError["details"]);
  }
  return json as T;
}

/** Public, no sign-in. */
export const pub = <T,>(path: string) => api<T>("GET", `/public${path}`, undefined, { auth: false });

/** Upload a file (e.g. a package photo). The API checks its type and size. */
export async function upload(file: File, purpose: string): Promise<{ id: string; url: string; publicUrl: string | null }> {
  const headers: Record<string, string> = { "content-type": file.type || "application/octet-stream" };
  const t = await tokenSource();
  if (t) headers.authorization = `Bearer ${t}`;
  if (studioId) headers["x-studio-id"] = studioId;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/v1/files?purpose=${encodeURIComponent(purpose)}`, { method: "POST", headers, body: file });
  } catch {
    throw new ApiError(0, "offline", "We couldn't reach the studio's system. Check your connection and try again.");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const e = (json.error ?? {}) as { code?: string; message?: string };
    throw new ApiError(res.status, e.code ?? "error", res.status === 415 ? "Photos need to be JPG, PNG or WebP." : (e.message ?? "That file didn't upload. Please try again."));
  }
  return json as { id: string; url: string; publicUrl: string | null };
}

/**
 * A private file (a package photo, a client's attachment) as a local address the page can show or
 * open: files need the sign-in token, so they can't be linked to directly.
 */
export async function fileUrl(path: string): Promise<string> {
  const headers: Record<string, string> = {};
  const t = await tokenSource();
  if (t) headers.authorization = `Bearer ${t}`;
  if (studioId) headers["x-studio-id"] = studioId;
  const res = await fetch(`${API_URL}${path}`, { headers });
  if (!res.ok) throw new ApiError(res.status, "file", "That file couldn't be opened.");
  return URL.createObjectURL(await res.blob());
}

/** A page the API draws (an invoice or receipt), as HTML to show in a frame. */
export async function apiHtml(path: string, body?: unknown): Promise<string> {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  const t = await tokenSource();
  if (t) headers.authorization = `Bearer ${t}`;
  if (studioId) headers["x-studio-id"] = studioId;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/v1${path}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "offline", "We couldn't reach the studio's system. Check your connection and try again.");
  }
  const text = await res.text();
  if (!res.ok) {
    const e = ((JSON.parse(text || "{}") as { error?: { code?: string; message?: string } }).error ?? {});
    throw new ApiError(res.status, e.code ?? "error", e.message ?? "That page couldn't be shown.");
  }
  return text;
}
