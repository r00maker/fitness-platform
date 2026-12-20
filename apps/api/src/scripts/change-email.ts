/**
 * Our staff: correct the email on an account that hasn't signed in yet (for example an owner
 * set up with a typo), so the right person gets in on their first sign-in.
 *
 *   node dist/scripts/change-email.mjs wrong@example.com right@example.com [--yes]
 *
 * Without --yes it only says what it would change.
 */
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { fixEmail, planEmailFix, type EmailFix } from "../modules/account/change-email.js";

const [from, to, ...rest] = process.argv.slice(2);
if (!from || !to || !from.includes("@")) {
  console.error("Usage: change-email wrong@example.com right@example.com [--yes]");
  process.exit(1);
}
const yes = rest.includes("--yes");
const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
const describe = (p: EmailFix) => [
  p.account ? `Account: ${p.account.name} <${p.from}>` : "",
  p.studios.length ? `On: ${p.studios.map((s) => `${s.name} (${s.role})`).join(", ")}` : p.account ? "Not on any studio's team." : "",
  p.hq ? "On our team for HQ." : "",
].filter(Boolean).join("\n");
try {
  const plan = yes ? await fixEmail(db, from, to) : await planEmailFix(db, from, to);
  const info = describe(plan);
  if (info) console.log(info);
  if (plan.problem) { console.log(`\nNot changed: ${plan.problem}`); process.exitCode = 2; }
  else if (!yes) console.log(`\nIt would become ${plan.to}. Nothing was changed. Run again with --yes to change it.`);
  else console.log(`\nDone: the email is now ${plan.to}. They sign in with it and the emailed code.`);
} finally {
  await pool.end();
}
