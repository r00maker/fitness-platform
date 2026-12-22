import { AsyncLocalStorage } from "node:async_hooks";
import type { DbOrTx } from "../../db/client.js";
import { eq } from "drizzle-orm";
import { notifications, organizations } from "../../db/schema.js";
import { TEMPLATES } from "./templates.js";

type Channel = "email" | "push";
type Queued = { orgId: string; userIds: string[]; template: string; data: Record<string, unknown>; channels: readonly Channel[] };
const CHANNELS = ["email", "push"] as const;

/** Messages gathered while a batch runs (see inOneMessage), to send as one per person. */
const gathering = new AsyncLocalStorage<Queued[]>();

/**
 * Queue email + push messages for people. Call this inside the same transaction
 * as the change that caused it: if the change rolls back, so do the messages.
 * Inside inOneMessage, they're held and combined at the end instead.
 */
export async function notify(
  db: DbOrTx,
  opts: { orgId: string; userIds: (string | null | undefined)[]; template: string; data: Record<string, unknown>; channels?: readonly Channel[] },
): Promise<void> {
  if (!TEMPLATES[opts.template]) throw new Error(`Unknown notification template: ${opts.template}`);
  const ids = [...new Set(opts.userIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return;
  const queued: Queued = { orgId: opts.orgId, userIds: ids, template: opts.template, data: opts.data, channels: opts.channels ?? CHANNELS };
  const held = gathering.getStore();
  if (held) held.push(queued);
  else await write(db, queued.orgId, ids.flatMap((userId) => rows(queued, userId, queued.data)));
}

/**
 * Run a change to several things at once (cover for a block of classes, say) so each person gets
 * one message per kind, listing everything, instead of one per thing. A message about only one
 * thing is sent as usual; several are sent with `data.many` holding each one's details.
 */
export async function inOneMessage<T>(db: DbOrTx, run: () => Promise<T>): Promise<T> {
  if (gathering.getStore()) return run(); // already gathering
  const held: Queued[] = [];
  const result = await gathering.run(held, run);
  // Group by person, kind of message and channels, keeping the order things happened in.
  const groups = new Map<string, { q: Queued; userId: string; items: Record<string, unknown>[] }>();
  for (const q of held) {
    for (const userId of q.userIds) {
      const key = JSON.stringify([q.orgId, userId, q.template, q.channels]);
      const g = groups.get(key) ?? { q, userId, items: [] };
      g.items.push(q.data);
      groups.set(key, g);
    }
  }
  const byOrg = new Map<string, ReturnType<typeof rows>>();
  for (const { q, userId, items } of groups.values()) {
    const list = byOrg.get(q.orgId) ?? [];
    list.push(...rows(q, userId, items.length === 1 ? items[0]! : { many: items }));
    byOrg.set(q.orgId, list);
  }
  for (const [orgId, list] of byOrg) await write(db, orgId, list);
  return result;
}

function rows(q: Queued, userId: string, data: Record<string, unknown>) {
  return q.channels.map((channel) => ({ orgId: q.orgId, userId, channel, template: q.template, data }));
}

async function write(db: DbOrTx, orgId: string, values: ReturnType<typeof rows>) {
  if (!values.length) return;
  // Sample data (a free trial's test studio, or a sample studio): nothing is sent to anyone.
  const [org] = await db.select({ trialKind: organizations.trialKind, trialConvertedAt: organizations.trialConvertedAt, isSample: organizations.isSample }).from(organizations).where(eq(organizations.id, orgId));
  if (org && (org.isSample || (org.trialKind === "existing" && !org.trialConvertedAt))) return;
  await db.insert(notifications).values(values);
}
