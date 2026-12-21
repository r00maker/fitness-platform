// End-to-end: the real API (seeded, on a throwaway database) and the studio app, in a real browser.
// The owner signs in and sees Home, the schedule (day, week, month; the phone month) and a class
// starting in 30 minutes, checks people in, undoes it, and checks everyone in at once. The
// instructor sees only their own classes. A client's account and a new trial owner each get the
// right first screen. Desktop and phone. Usage: pnpm --filter @studio/studio e2e
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const { chromium, devices } = createRequire(import.meta.url)("playwright");

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../..");
const out = path.join(here, "shots");
mkdirSync(out, { recursive: true });
const API = "http://127.0.0.1:3997", APP = "http://127.0.0.1:5198";
const DB = process.env.E2E_DATABASE_URL ?? "postgres://studio:studio@localhost:5432/studio_e2e";
const procs = [];
const start = (cmd, args, cwd, env, ready) => new Promise((resolve, reject) => {
  const p = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  procs.push(p);
  let log = "";
  const on = (b) => { log += b; const m = log.match(ready); if (m) resolve(m); };
  p.stdout.on("data", on); p.stderr.on("data", on);
  p.on("exit", (c) => reject(new Error(`${cmd} exited ${c}\n${log.slice(-2000)}`)));
  setTimeout(() => reject(new Error(`${cmd} didn't start\n${log.slice(-2000)}`)), 60_000);
});
const stop = () => procs.forEach((p) => { try { process.kill(-p.pid, "SIGTERM"); } catch { /* already gone */ } });
process.on("exit", stop);

const results = [];
const ok = (name, cond, extra = "") => results.push([cond ? "PASS" : "FAIL", name + (extra ? `  (${extra})` : "")]);
const signIn = async (email) => (await (await fetch(`${API}/v1/dev/sign-in`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email }) })).json()).token;

try {
  // The API serves the help centre from its build (apps/help/dist).
  execFileSync("node", ["apps/help/build.mjs"], { cwd: root, stdio: "ignore" });
  const m = await start("npx", ["tsx", "src/scripts/e2e-server.ts"], path.join(root, "apps/api"), { E2E_DATABASE_URL: DB, PORT: "3997", WEB_ORIGIN: APP, PUBLIC_API_URL: API }, /E2E_API_READY (\S+)/);
  const orgId = m[1];
  await start("npx", ["vite", "--port", "5198", "--host", "127.0.0.1", "--strictPort"], path.join(root, "apps/studio"), { VITE_API_URL: API, VITE_AUTH: "dev" }, /Local:/);

  // A class starting in 30 minutes (check-in is open), with two clients booked.
  const owner = await signIn("owner@harbour.test");
  const call = (token, method, p, body, studio = orgId) => fetch(`${API}/v1${p}`, { method, headers: { authorization: `Bearer ${token}`, ...(studio ? { "x-studio-id": studio } : {}), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then((r) => r.json());
  const [loc] = await call(owner, "GET", "/locations");
  const [type] = await call(owner, "GET", "/class-types");
  const ana = (await call(owner, "GET", "/staff")).find((s) => s.firstName === "Ana");
  // It starts in 30 minutes, or sooner late at night so it's still today in the studio (Home's checks
  // look at today). In the last few minutes before midnight, wait for the new day.
  const parts = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: loc.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(d).reduce((a, p) => ({ ...a, [p.type]: p.value }), {});
  const toMidnight = () => { const n = parts(new Date()); return 24 * 60 - (Number(n.hour) * 60 + Number(n.minute)); };
  if (toMidnight() < 5) await new Promise((r) => setTimeout(r, (toMidnight() + 1) * 60_000));
  const soon = new Date(Date.now() + Math.min(30, toMidnight() - 2) * 60_000);
  const local = parts(soon);
  const today = `${local.year}-${local.month}-${local.day}`;
  const made = await call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, instructorId: ana.id, capacity: 8, durationMinutes: 50, date: today, startTime: `${local.hour}:${local.minute}`, acknowledge: ["unusual_start_time", "possible_duplicate", "short_notice", "late_booking", "closed_day", "ends_after_midnight"] });
  const sessionId = made.id ?? made.session?.id;
  ok("setup: a class starting soon", !!sessionId, JSON.stringify(made).slice(0, 200));
  for (const [first, email] of [["Mia", "mia@client.test"], ["Ben", "ben@client.test"]]) {
    const t = await signIn(email);
    await call(t, "POST", "/join", { firstName: first, lastName: "Tan", phone: "+6591234567" });
    const client = (await call(owner, "GET", "/clients")).find((c) => c.email === email);
    await call(owner, "POST", `/clients/${client.id}/waiver/mark-done`, { acknowledge: ["confirm_waiver_complete"] });
    const b = await call(owner, "POST", "/bookings", { sessionId, clientId: client.id, acknowledge: ["no_package", "late_booking", "late_cancel", "outside_booking_window"] });
    ok(`setup: ${first} booked`, !!b.id, JSON.stringify(b).slice(0, 200));
  }
  // A new studio on a free trial, for the trial bar.
  const trialToken = await signIn("trial.owner@studio.test");
  const trial = await call(trialToken, "POST", "/trials", { kind: "new", plan: "growth", studioName: "Breathe Pilates", firstName: "Olivia", lastName: "Lim", acceptTerms: true }, null);
  ok("setup: a trial studio", !!trial.orgId, JSON.stringify(trial).slice(0, 200));

  const browser = await chromium.launch();
  for (const [label, opts] of [["desk", { viewport: { width: 1360, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    const ctx = await browser.newContext(opts);
    const p = await ctx.newPage();
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.on("console", (msg) => msg.type() === "error" && !/40\d|Failed to load resource/.test(msg.text()) && errors.push(msg.text()));
    const shot = (n) => p.screenshot({ path: path.join(out, `${label}-${n}.png`), fullPage: true });
    const noHScroll = () => p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    const login = async (email) => {
      await p.goto(APP);
      await p.locator("#email").fill(email);
      await p.getByRole("button", { name: "Send me a code" }).click();
      await p.locator("#code").fill("000000");
      await p.getByRole("button", { name: "Sign in" }).click();
    };
    const signOut = async () => {
      if (label === "phone" && await p.getByRole("button", { name: "Menu" }).isVisible().catch(() => false)) await p.getByRole("button", { name: "Menu" }).click();
      await p.getByRole("button", { name: "Sign out" }).click();
      await p.locator("#email").waitFor();
    };
    try {
      // Owner: Home.
      await login("owner@harbour.test");
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Olivia/ }).waitFor();
      ok(`${label}: owner sees Home`, await p.getByRole("heading", { name: "Today", exact: true }).isVisible());
      ok(`${label}: today's classes listed`, (await p.locator(".crow").count()) >= 1);
      ok(`${label}: up next is the class starting soon`, /Up next|On now/i.test(await p.locator(".upnext").innerText()));
      ok(`${label}: needs attention and how it's going`, await p.getByRole("heading", { name: "Needs attention" }).isVisible() && await p.getByRole("heading", { name: "How it's going" }).isVisible());
      ok(`${label}: week ahead has 7 days`, (await p.locator(".wday").count()) === 7);
      ok(`${label}: Home fits`, await noHScroll());
      const order = await p.locator(".homegrid h2").evaluateAll((hs) => hs.map((h) => [h.textContent, h.getBoundingClientRect().top]).sort((a, b) => a[1] - b[1]).map((x) => x[0]));
      if (label === "phone") ok(`${label}: on phones, what needs attention comes right after Today (${order.join(", ")})`, order[0] === "Today" && order[1] === "Needs attention");
      await shot("home");
      if (label === "desk") {
        const [tab] = await Promise.all([p.waitForEvent("popup"), p.getByRole("button", { name: "Help centre (opens in a new tab)" }).click()]);
        // The signed link sets the help centre's cookie, then the API takes the key out of the address.
        await tab.waitForURL(/\/help\/$/, { timeout: 8000 }).catch(() => {});
        await tab.waitForLoadState();
        ok(`${label}: Help centre opens in a new tab, signed in`, /\/help\/$/.test(tab.url()) && /help/i.test(await tab.title()), `${tab.url()} · ${await tab.title()}`);
        await tab.close();
      }

      // The schedule.
      await p.goto(`${APP}/schedule?view=week`);
      await p.locator(label === "desk" ? ".ev" : ".crow").first().waitFor();
      if (label === "desk") {
        // Hour by hour, as in the preview: a column per day, each class placed at its time.
        ok(`${label}: week hour by hour in 7 columns`, (await p.locator(".wgrid .dcol").count()) === 7 && (await p.locator(".wgrid .hr").count()) >= 16);
        const widths = await p.locator(".dcol").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().width)));
        ok(`${label}: columns the same width (${widths.join(",")})`, Math.max(...widths) - Math.min(...widths) <= 2);
        ok(`${label}: each class shows who teaches`, /Ana/.test(await p.locator(".ev").first().innerText()));
        // A 7am class sits one hour below 6am, a 12:30pm class six and a half (72px an hour).
        const tops = await p.locator(".ev").evaluateAll((els) => els.map((e) => [e.querySelector(".et")?.textContent ?? "", parseFloat(e.style.top)]));
        const at = (t) => tops.find(([x]) => x.trim() === t)?.[1];
        ok(`${label}: classes placed at their time (${at("7am")}, ${at("12:30pm")})`, at("7am") === 72 && at("12:30pm") === 468);
        ok(`${label}: today is marked, with the time now`, (await p.locator(".dh.today .dnum").count()) === 1 && (await p.locator(".dcol.today").count()) === 1);
        ok(`${label}: full class names, never cut short`, await p.locator(".ev").evaluateAll((els) => els.every((e) => e.firstElementChild.scrollHeight <= e.firstElementChild.clientHeight + 1)));
        // The class-type key filters.
        const chips = p.locator(".legend .chip");
        ok(`${label}: the class-type key`, (await chips.count()) >= 2);
        const before = await p.locator(".ev").count();
        const first = (await chips.first().innerText()).trim();
        await chips.first().click();
        await p.waitForFunction((n) => document.querySelectorAll(".ev").length !== n, before, { timeout: 3000 }).catch(() => {});
        const names = await p.locator(".ev .en").allInnerTexts();
        ok(`${label}: tapping a type shows only that type (${names.length} of ${before})`, names.length > 0 && names.length < before && names.every((n) => n.includes(first)) && /types=/.test(p.url()));
        await chips.first().click();
        await p.waitForFunction((n) => document.querySelectorAll(".ev").length === n, before, { timeout: 3000 }).catch(() => {});
        ok(`${label}: tap again to show all`, (await p.locator(".ev").count()) === before);
        await shot("week");
        // Every screen size: the schedule fills the space beside the menu (ultrawide too); Home stops at a reading width, centred.
        for (const [w, h] of [[1280, 800], [1920, 1080], [2560, 1440], [3440, 1440]]) {
          await p.setViewportSize({ width: w, height: h });
          await p.waitForTimeout(150);
          const [mainW, canvasW, colW] = await p.evaluate(() => [document.querySelector("main").clientWidth, document.querySelector(".canvas").getBoundingClientRect().width, document.querySelector(".dcol").getBoundingClientRect().width]);
          ok(`${label} ${w}px: the week fills the screen (${Math.round(canvasW)} of ${mainW}px, days ${Math.round(colW)}px)`, canvasW >= mainW - 60 && (await noHScroll()));
          if (w === 3440) await p.screenshot({ path: path.join(out, `${label}-week-ultrawide.png`) });
        }
        await p.goto(`${APP}/`);
        await p.locator(".homegrid").waitFor();
        const [left, right, homeW] = await p.evaluate(() => { const r = document.querySelector("main").getBoundingClientRect(), side = document.querySelector(".side").getBoundingClientRect(); return [r.left - side.right, innerWidth - r.right, r.width]; });
        ok(`${label} 3440px: Home at a reading width, centred (${Math.round(homeW)}px)`, homeW <= 1680 && Math.abs(left - right) < 4);
        await p.setViewportSize(opts.viewport);
        await p.goto(`${APP}/schedule?view=week`);
        await p.locator(".ev").first().waitFor();
      } else ok(`${label}: week as a list on phones`, (await p.locator(".dayhead").count()) === 7);
      await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Month" }).click();
      if (label === "desk") {
        await p.locator(".mc").first().waitFor();
        const cells = await p.locator(".mc").count();
        ok(`${label}: month in whole weeks (${cells})`, cells % 7 === 0 && cells >= 28);
        ok(`${label}: month shows time and instructor`, /\d(am|pm) · Ana/.test(await p.locator(".mchip").first().innerText()));
      } else {
        await p.locator(".pmc").first().waitFor();
        ok(`${label}: phone month as a grid of days`, (await p.locator(".pmc").count()) >= 28);
        ok(`${label}: today chosen, its classes listed`, /Today/.test(await p.locator(".pmday h3").innerText()) && (await p.locator(".crow").count()) >= 1);
      }
      ok(`${label}: schedule fits`, await noHScroll());
      await shot("month");
      await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Day" }).click();
      await p.getByRole("button", { name: "Today" }).click();
      await p.locator(".wgrid.single .ev").first().waitFor();
      ok(`${label}: day view hour by hour, today's classes in it`, (await p.locator(".wgrid.single .ev").count()) >= 1 && (await p.locator(".nowline").count()) <= 1);
      ok(`${label}: day view shows how full each class is`, /\d+\/\d+/.test(await p.locator(".wgrid.single .ev .evr").first().innerText()));
      ok(`${label}: day view fits`, await noHScroll());
      await shot("day");

      // The class starting soon: check-in.
      await p.goto(`${APP}/classes/${sessionId}`);
      await p.getByRole("heading", { name: "Who's coming" }).waitFor();
      ok(`${label}: class shows who's coming`, (await p.locator(".person").count()) === 2 && /Ben Tan/.test(await p.locator(".people").innerText()));
      ok(`${label}: check-in is open`, /Check-in is open/.test(await p.locator(".card").first().innerText()));
      const ben = p.locator(".person", { hasText: "Ben Tan" });
      await ben.getByRole("button", { name: "Check in" }).click();
      await ben.getByRole("button", { name: "✓ In" }).waitFor();
      ok(`${label}: checked in`, (await p.locator(".fact").nth(2).innerText()).startsWith("1"));
      await ben.getByRole("button", { name: "✓ In" }).click();
      await ben.getByRole("button", { name: "Check in" }).waitFor();
      ok(`${label}: tap again to undo`, (await p.locator(".fact").nth(2).innerText()).startsWith("0"));
      await p.getByRole("button", { name: "Check in everyone not marked" }).click();
      // It hasn't started yet, so the API asks first.
      const ask = p.getByRole("alertdialog");
      await ask.waitFor({ timeout: 5000 });
      ok(`${label}: asked first, in the API's words`, /hasn't started yet/.test(await ask.innerText()));
      await ask.getByRole("button", { name: "Yes, go ahead" }).click();
      await p.waitForFunction(() => document.querySelectorAll(".att button.in[aria-pressed='true']").length === 2, null, { timeout: 5000 }).catch(() => {});
      ok(`${label}: everyone checked in at once`, (await p.locator(".att button.in[aria-pressed='true']").count()) === 2);
      ok(`${label}: class page fits`, await noHScroll());
      await shot("class");
      // Undo both for the next run.
      for (const n of ["Ben Tan", "Mia Tan"]) { await p.locator(".person", { hasText: n }).getByRole("button", { name: "✓ In" }).click(); await p.locator(".person", { hasText: n }).getByRole("button", { name: "Check in" }).waitFor(); }
      await signOut();

      // Instructor: only their own classes.
      await login("ana@harbour.test");
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Ana/ }).waitFor();
      ok(`${label}: instructor menu says My day and My schedule`, (await p.locator(".navitem").allInnerTexts()).join("|").includes("My day") && (await p.locator(".navitem").allInnerTexts()).join("|").includes("My schedule"));
      await p.goto(`${APP}/schedule?view=day`);
      await p.locator(".wgrid.single .ev").first().waitFor();
      ok(`${label}: instructor's schedule has no instructor filter`, (await p.getByRole("combobox", { name: "Instructor" }).count()) === 0);
      await signOut();

      // A client's account, and someone who isn't on a team.
      await login("mia@client.test");
      await p.getByRole("heading", { name: "No studio to open" }).waitFor();
      ok(`${label}: a client is pointed to the studio's app`, /client's account/.test(await p.locator(".notice").innerText()));
      await p.getByRole("button", { name: "Sign out" }).click();
      await p.locator("#email").waitFor();

      // A new trial studio: the trial bar.
      await login("trial.owner@studio.test");
      await p.locator(".trialbar").waitFor();
      { const tb = await p.locator(".trialbar").innerText(); ok(`${label}: trial bar with days left and what's not included`, /14 days left/.test(tb) && /taking payments, WhatsApp, more than 25 clients/.test(tb), tb); }
      await shot("trial");
      await signOut();
    } catch (e) {
      ok(`${label}: no unexpected stop`, false, e.message.split("\n")[0]);
      await shot("error").catch(() => {});
    }
    ok(`${label}: no page errors${errors.length ? ` (${errors[0]})` : ""}`, errors.length === 0);
    await ctx.close();
  }
  await browser.close();
} finally {
  stop();
}
for (const [r, n] of results) console.log(r, n);
const failed = results.filter(([r]) => r === "FAIL").length;
console.log(`${failed} failed of ${results.length}`);
process.exit(failed ? 1 : 0);
