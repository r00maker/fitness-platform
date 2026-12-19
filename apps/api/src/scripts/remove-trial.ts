/**
 * Our staff: remove someone's free trial (for testing), by the email they signed up with.
 *
 *   pnpm --filter @studio/api trial:remove <email> [--yes]
 *   node dist/scripts/remove-trial.mjs <email> [--yes]      (in the API's container, e.g. Render's Shell)
 *
 * Without --yes it only says what would be removed. It removes only studios started as a trial
 * and never moved onto a paid plan, with everything in them, and the person's account when no
 * other studio uses it, so they can start a trial again with the same email. Their sign-in with
 * Supabase stays; that's harmless and is removed in Supabase's dashboard if wanted.
 */
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { planTrialRemoval, removeTrials, type RemovalPlan } from "../modules/trial/remove.js";

const [email, ...rest] = process.argv.slice(2);
if (!email || !email.includes("@")) {
  console.error("Usage: trial:remove <email> [--yes]");
  process.exit(1);
}
const yes = rest.includes("--yes");
const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);

const describe = (p: RemovalPlan) => {
  if (!p.found) return `Nobody has signed up with ${p.email}. Nothing to remove.`;
  const lines = p.trials.map((t) => `  - ${t.name} (${t.kind === "existing" ? "test studio" : "new studio"}, started ${t.startedAt.toISOString().slice(0, 10)}): ${t.clients} clients, ${t.classes} classes`);
  const kept = p.kept.map((k) => `  - ${k.name}`);
  return [
    p.trials.length ? `Trial studios for ${p.email}:\n${lines.join("\n")}` : `${p.email} has no trial studios to remove.`,
    kept.length ? `Not touched (on a paid plan):\n${kept.join("\n")}` : "",
    p.trials.length ? (p.removesAccount ? "Their account goes too, so they can start a trial again." : "Their account stays, because another studio uses it.") : "",
  ].filter(Boolean).join("\n");
};

try {
  if (!yes) {
    const plan = await planTrialRemoval(db, email);
    console.log(describe(plan));
    if (plan.trials.length) console.log("\nNothing was changed. Run again with --yes to remove it.");
  } else {
    const done = await removeTrials(db, email);
    console.log(describe(done));
    if (done.trials.length) console.log(`\nRemoved ${done.trials.length === 1 ? "it" : `all ${done.trials.length}`}.`);
  }
} finally {
  await pool.end();
}
