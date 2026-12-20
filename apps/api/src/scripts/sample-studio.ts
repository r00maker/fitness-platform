/**
 * Our staff: give someone a sample studio to look around in (beside their own studio), or remove it.
 *
 *   node dist/scripts/sample-studio.mjs owner@example.com [--name "Sample studio"] [--yes]
 *   node dist/scripts/sample-studio.mjs owner@example.com --remove [--yes]
 *
 * It's full of classes, instructors, clients and bookings, marked as sample data so nothing is
 * ever sent from it, and removing it deletes it whole. Without --yes it only says what it would do.
 */
import { loadConfig } from "../config.js";
import { createDb } from "../db/client.js";
import { createSampleStudio, removeSampleStudios, sampleStudiosOf } from "../modules/trial/sample-studio.js";

const args = process.argv.slice(2);
const email = args[0];
const opt = (n: string) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
if (!email || !email.includes("@")) {
  console.error('Usage: sample-studio owner@example.com [--name "Sample studio"] [--remove] [--yes]');
  process.exit(1);
}
const remove = args.includes("--remove"), yes = args.includes("--yes");
const name = opt("name") ?? "Sample studio";
const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
try {
  const { owner, studios } = await sampleStudiosOf(db, email);
  if (!owner) { console.log(`No account has the email ${email}. Set up their studio first, or check the email.`); process.exitCode = 2; }
  else if (remove) {
    if (!studios.length) console.log(`${email} has no sample studio.`);
    else if (!yes) console.log(`Would remove: ${studios.map((s) => s.name).join(", ")} (sample data only).\nNothing was changed. Run again with --yes to remove it.`);
    else console.log(`Removed: ${(await removeSampleStudios(db, email)).map((s) => s.name).join(", ")}.`);
  } else if (!yes) {
    console.log(`Would add "${name}" for ${owner.firstName} <${email}>: three weeks of sample classes, 3 instructors, 12 clients with bookings, and packages. Marked as sample data: nothing is ever sent from it.${studios.length ? `\nThey already have: ${studios.map((s) => s.name).join(", ")}.` : ""}\nNothing was changed. Run again with --yes to add it.`);
  } else {
    const s = await createSampleStudio(db, email, name);
    console.log(`Done. "${s.name}" is ready. In the studio app, choose it from the studio menu (or sign in again to see it).`);
  }
} finally {
  await pool.end();
}
