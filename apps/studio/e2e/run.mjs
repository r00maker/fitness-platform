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
const plusDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const weekMonday = (d) => plusDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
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
  // Two more clients to book in from the class page: Zoe has a 5-class pack, Leo has no package.
  const extra = {};
  for (const [first, last, email] of [["Zoe", "Lee", "zoe@client.test"], ["Leo", "Ng", "leo@client.test"]]) {
    await call(await signIn(email), "POST", "/join", { firstName: first, lastName: last, phone: "+6591234568" });
    extra[first] = (await call(owner, "GET", "/clients")).find((c) => c.email === email);
    await call(owner, "POST", `/clients/${extra[first].id}/waiver/mark-done`, { acknowledge: ["confirm_waiver_complete"] });
  }
  const pack = (await call(owner, "GET", "/package-plans")).find((x) => x.name === "5-class pack");
  const sold = await call(owner, "POST", `/clients/${extra.Zoe.id}/packages`, { planId: pack.id, notifyClient: false });
  ok("setup: Zoe has a 5-class pack", !!sold.id, JSON.stringify(sold).slice(0, 200));
  const zoeCredits = async () => (await call(owner, "GET", `/clients/${extra.Zoe.id}/packages`)).find?.((x) => x.name === "5-class pack")?.creditsLeft;
  // A new studio on a free trial, for the trial bar.
  const trialToken = await signIn("trial.owner@studio.test");
  const trial = await call(trialToken, "POST", "/trials", { kind: "new", plan: "growth", studioName: "Breathe Pilates", firstName: "Olivia", lastName: "Lim", acceptTerms: true }, null);
  ok("setup: a trial studio", !!trial.orgId, JSON.stringify(trial).slice(0, 200));

  const browser = await chromium.launch();
  for (const [label, opts] of [["desk", { viewport: { width: 1360, height: 900 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    const ctx = await browser.newContext(opts);
    const p = await ctx.newPage();
    /** The schedule keeps the last view on screen (dimmed, aria-busy) while the next loads: wait for it to finish. */
    const settled = () => p.waitForFunction(() => { const c = document.querySelector(".canvas"); return !!c && c.getAttribute("aria-busy") !== "true"; }, null, { timeout: 10000 }).catch(() => {});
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
      await p.goto(`${APP}/schedule?view=week`); await settled();
      if (label === "desk") ok(`${label}: today is marked, with the time now`, (await p.locator(".dh.today .dnum").count()) === 1 && (await p.locator(".dcol.today").count()) === 1);
      // On computers, the week with tomorrow in it: late on a Sunday, this week has only tonight's classes left.
      if (label === "desk") { await p.goto(`${APP}/schedule?view=week&date=${plusDays(today, 1)}`); await settled(); }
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
        ok(`${label}: classes placed at their time (${at("7am")}, ${at("12:30pm")})`, at("7am") % 72 === 0 && at("12:30pm") - at("7am") === 5.5 * 72);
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
        await p.goto(`${APP}/schedule?view=week&date=${plusDays(today, 1)}`); await settled();
        await p.locator(".ev").first().waitFor();
      } else ok(`${label}: week as a list on phones`, (await p.locator(".dayhead").count()) === 7);
      await p.getByRole("group", { name: "View" }).getByRole("button", { name: "Month" }).click();
      // Switching views keeps the schedule on screen (dimmed) while the next one loads: no blank "Loading…".
      { const blank = await p.evaluate(() => new Promise((res) => { let seen = false; const t0 = performance.now(); const tick = () => { if (!document.querySelector(".canvas") || document.querySelector("main p.loading")) seen = true; if (performance.now() - t0 < 1500) requestAnimationFrame(tick); else res(seen); }; tick(); }));
        ok(`${label}: switching views doesn't flash blank`, blank === false); }
      if (label === "desk") {
        // The month grid replaces the week's while it loads, so wait for it to settle.
        await p.waitForFunction(() => document.querySelectorAll(".mc").length >= 28, null, { timeout: 10000 }).catch(() => {});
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
      await settled();
      // Today's classes, whatever the hour (late in the evening there may be none left): the day
      // view shows exactly the ones the API has for today, once they're drawn.
      const todays = (await call(owner, "GET", `/calendar?view=day&date=${today}`)).sessions.filter((x) => x.localDate === today && x.status !== "cancelled").length;
      await p.waitForFunction((n) => document.querySelectorAll(".wgrid.single .ev").length === n && document.querySelector(".canvas")?.getAttribute("aria-busy") !== "true", todays, { timeout: 30000 }).catch(() => {});
      { const evs = await p.locator(".wgrid.single .ev").count(), lines = await p.locator(".nowline").count();
        ok(`${label}: day view hour by hour, today's classes in it`, evs === todays && lines <= 1, `${evs} classes shown, ${todays} today, ${lines} now lines`); }
      if (todays) ok(`${label}: day view shows how full each class is`, /\d+\/\d+/.test(await p.locator(".wgrid.single .ev .evr").first().innerText()));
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
      // Tap a name for their details (as in the preview), and owners can open their account from there.
      await ben.getByRole("button", { name: /^Ben Tan/ }).click();
      const benD = p.getByRole("definition").first().locator("xpath=ancestor::dl");
      await benD.waitFor({ timeout: 5000 }).catch(() => {});
      const benText = await benD.innerText().catch(() => "");
      ok(`${label}: tap a name to see how they paid, how often they come and how to reach them`, /Paid with/.test(benText) && /Attended/.test(benText) && /Phone/.test(benText) && /Email/.test(benText) && /Tags/.test(benText), benText);
      ok(`${label}: the name says it's open`, (await ben.getByRole("button", { name: /^Ben Tan/ }).getAttribute("aria-expanded")) === "true");
      ok(`${label}: the details fit`, await noHScroll());
      if (label === "phone") await shot("class-person");
      await benD.getByRole("link", { name: "Open their account →" }).click();
      await p.waitForURL(/\/clients\/[0-9a-f-]+$/, { timeout: 5000 }).catch(() => {});
      await p.getByRole("heading", { name: "Ben Tan", level: 1 }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: owners go straight to their account`, (await p.getByRole("heading", { name: "Ben Tan", level: 1 }).count()) === 1);
      await p.goBack();
      await p.getByRole("heading", { name: "Who's coming" }).waitFor();

      // Adding and changing classes (owners and admins). Desktop works two weeks ahead, phones five, so the runs don't meet.
      const D = plusDays(today, label === "desk" ? 14 : 35);
      const dialog = p.getByRole("dialog");
      const calOn = async (d) => (await call(owner, "GET", `/calendar?view=week&date=${d}`)).sessions;
      await p.goto(`${APP}/schedule?view=week&date=${D}`); await settled();
      await p.getByRole("button", { name: "+ New class" }).click();
      await dialog.getByRole("heading", { name: "New class" }).waitFor();
      ok(`${label}: New class opens the class form`, await dialog.isVisible());
      ok(`${label}: the form fits the screen`, await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }) && (await noHScroll()));
      if (label === "phone") await shot("class-form");
      await dialog.getByLabel("Class", { exact: true }).selectOption({ label: "Mat Pilates" });
      await dialog.getByLabel("Date", { exact: true }).fill(D);
      await dialog.getByLabel("Start time, hour").selectOption("9");
      await dialog.getByLabel("Start time, minutes").selectOption("30");
      await dialog.getByLabel("Length").selectOption("45");
      await dialog.getByLabel("Instructor").selectOption({ label: "Ana Lim" });
      await dialog.getByLabel("Spots available").fill("6");
      if (label === "desk") await shot("class-form");
      await dialog.getByRole("button", { name: "Create class" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const made1 = (await calOn(D)).find((s) => s.localDate === D && s.localStartTime === "09:30");
      ok(`${label}: a one-off class is created`, !!made1 && made1.capacity === 6 && made1.classType.name === "Mat Pilates" && Date.parse(made1.endsAt) - Date.parse(made1.startsAt) === 45 * 60_000, JSON.stringify(made1 ?? {}).slice(0, 160));
      ok(`${label}: and says so`, /Class created/.test(await p.locator(".toast").innerText().catch(() => "")));
      await p.locator(label === "phone" ? ".crow" : ".ev", { hasText: "9:30am" }).first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: it shows on the schedule straight away`, label === "phone" ? (await p.locator(".crow", { hasText: "9:30am" }).count()) >= 1 : (await p.locator(".ev", { hasText: "9:30am" }).count()) === 1);

      // Every week, 3 times.
      await p.getByRole("button", { name: "+ New class" }).click();
      await dialog.getByLabel("Date", { exact: true }).fill(plusDays(D, 1));
      await dialog.getByLabel("Start time, hour").selectOption("17");
      await dialog.getByLabel("Start time, minutes").selectOption("0");
      await dialog.getByLabel("Repeat").selectOption("1");
      await dialog.getByLabel("Number of classes", { exact: true }).fill("3");
      ok(`${label}: the repeat says what it will make`, /3 classes/.test(await dialog.locator(".box", { hasText: "Repeat" }).innerText()));
      await dialog.getByRole("button", { name: "Create 3 classes" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const weekly = [];
      for (const w of [0, 7, 14]) weekly.push(...(await calOn(plusDays(D, 1 + w))).filter((s) => s.localDate === plusDays(D, 1 + w) && s.localStartTime === "17:00"));
      ok(`${label}: a weekly class makes 3, a week apart`, weekly.length === 3);

      // Change one: open it, Edit, a new time.
      await p.goto(`${APP}/classes/${made1.id}`);
      await p.getByRole("button", { name: "Edit" }).click();
      await dialog.getByRole("heading", { name: /Edit Mat Pilates/ }).waitFor();
      await dialog.getByLabel("Start time, hour").selectOption("10");
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.waitForFunction(() => /10:30am/.test(document.querySelector(".classhead")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
      ok(`${label}: Edit moves the class, keeping its length`, /10:30am · 45 min/.test(await p.locator(".classhead").innerText()));
      // Copy to next week.
      await p.getByRole("button", { name: "Duplicate to next week" }).click();
      await p.waitForFunction(() => /Copied to/.test(document.querySelector(".toast")?.textContent ?? ""), null, { timeout: 8000 }).catch(() => {});
      ok(`${label}: Duplicate to next week`, /Copied to/.test(await p.locator(".toast").innerText().catch(() => "")) && (await calOn(plusDays(D, 7))).some((s) => s.localDate === plusDays(D, 7) && s.localStartTime === "10:30"));
      // Booking clients in (owners and admins), on the class page.
      await p.getByRole("button", { name: "+ Add client" }).click();
      await dialog.getByRole("heading", { name: "Add a client to Mat Pilates" }).waitFor();
      await dialog.getByLabel("Find a client").fill("Zoe");
      await dialog.locator(".pickrow", { hasText: "Zoe Lee" }).click();
      await dialog.getByLabel("Pay with").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Add client finds them and picks their package`, /5-class pack · 5 classes left/.test(await dialog.getByLabel("Pay with").innerText().catch(() => "")));
      // She may have more than one (an extension can make the pack the one ending later): use the pack.
      await dialog.getByLabel("Pay with").selectOption((await dialog.getByLabel("Pay with").locator("option", { hasText: "5-class pack" }).first().getAttribute("value")) ?? "");
      ok(`${label}: the booking dialog fits the screen`, await dialog.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; }) && (await noHScroll()));
      if (label === "phone") await shot("add-client");
      await dialog.getByRole("button", { name: "Book in" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".person", { hasText: "Zoe Lee" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Zoe is booked in with her package`, /booked in with their 5-class pack/.test(await p.locator(".toast").innerText().catch(() => "")) && (await p.locator(".person", { hasText: "Zoe Lee" }).count()) === 1 && (await zoeCredits()) === 4, String(await zoeCredits()));
      // Leo has no package: the dialog says so, and the API asks before booking him in as "Pay at studio".
      await p.getByRole("button", { name: "+ Add client" }).click();
      await dialog.getByLabel("Find a client").fill("leo@");
      await dialog.locator(".pickrow", { hasText: "Leo Ng" }).click();
      await dialog.getByText("No package for this class").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: no package is explained before booking`, await dialog.getByText("No package for this class").isVisible());
      if (label === "desk") await shot("add-client");
      await dialog.getByRole("button", { name: "Book in" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and asks first, in the API's words`, /Book anyway/.test(await dialog.getByRole("alertdialog").innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Yes, go ahead" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".person", { hasText: "Leo Ng" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Leo is booked in to pay at the studio`, (await p.locator(".person", { hasText: "Leo Ng" }).count()) === 1);
      ok(`${label}: the class page with bookings fits`, await noHScroll());
      await shot("class-bookings");
      // Move Leo to the 5pm class the next day.
      await p.locator(".person", { hasText: "Leo Ng" }).getByRole("button", { name: "Move" }).click();
      await dialog.getByRole("heading", { name: "Move Leo Ng" }).waitFor();
      // The next day's 5pm (other weeks' 5pm classes can be listed first, depending on today's date).
      const nextDay = new Date(`${plusDays(D, 1)}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
      const fivePmRow = dialog.locator(".pickrow", { hasText: `${nextDay} 5pm` }).first();
      await fivePmRow.waitFor({ timeout: 5000 }).catch(() => {});
      await fivePmRow.click();
      await dialog.getByRole("button", { name: "Move booking" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 4000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".person", { hasText: "Leo Ng" }).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      const fivePm = weekly.find((x) => x.localDate === plusDays(D, 1));
      const fivePmList = fivePm ? (await call(owner, "GET", `/sessions/${fivePm.id}`)).roster ?? [] : [];
      ok(`${label}: Move takes Leo to the other class`, (await p.locator(".person", { hasText: "Leo Ng" }).count()) === 0 && fivePmList.some((r) => r.clientId === extra.Leo.id && r.status === "confirmed") && /moved to Mat Pilates/.test(await p.locator(".toast").innerText().catch(() => "")));
      // Cancel Zoe's booking: in good time, so the class goes back on her pack.
      await p.locator(".person", { hasText: "Zoe Lee" }).getByRole("button", { name: "Cancel booking" }).click();
      await dialog.getByRole("heading", { name: "Cancel Zoe Lee's booking" }).waitFor();
      ok(`${label}: cancelling offers the class back, and says what will happen`, await dialog.getByLabel("Give the class back to their 5-class pack").isChecked() && /What happens: Counts as a normal cancellation, the class goes back to their 5-class pack/.test(await dialog.locator(".box").innerText()));
      await dialog.getByRole("button", { name: "Cancel booking" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".person", { hasText: "Zoe Lee" }).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: Cancel booking gives the class back`, (await p.locator(".person", { hasText: "Zoe Lee" }).count()) === 0 && (await zoeCredits()) === 5 && /back on their 5-class pack/.test(await p.locator(".toast").innerText().catch(() => "")), String(await zoeCredits()));
      // A full class: Add client puts them on the waitlist instead, and they can be taken off it.
      const one = await call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, instructorId: ana.id, capacity: 1, durationMinutes: 50, date: plusDays(D, 2), startTime: "08:00", acknowledge: ["unusual_start_time", "possible_duplicate", "far_future"] });
      await call(owner, "POST", "/bookings", { sessionId: one.id, clientId: extra.Leo.id, notifyClient: false, acknowledge: ["no_package", "outside_booking_window"] });
      await p.goto(`${APP}/classes/${one.id}`);
      await p.getByRole("button", { name: "+ Add client" }).click();
      await dialog.getByRole("heading", { name: /Add a client to the waitlist for/ }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a full class offers the waitlist`, await dialog.getByRole("heading", { name: /waitlist/ }).isVisible() && !(await dialog.locator(".pickrow", { hasText: "Leo Ng" }).count()));
      await dialog.getByLabel("Find a client").fill("Zoe");
      await dialog.locator(".pickrow", { hasText: "Zoe Lee" }).click();
      await dialog.getByRole("button", { name: "Add to waitlist" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.getByRole("heading", { name: "Waitlist" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Zoe is on the waitlist`, /Zoe Lee/.test(await p.locator(".card", { hasText: "Waitlist" }).innerText().catch(() => "")));
      await p.getByRole("button", { name: "Remove Zoe Lee from the waitlist" }).click();
      await p.getByRole("heading", { name: "Waitlist" }).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: and taken off it`, (await p.getByRole("heading", { name: "Waitlist" }).count()) === 0 && /off the waitlist/.test(await p.locator(".toast").innerText().catch(() => "")));
      // The waitlist by hand: Book in now adds a spot for someone on a full class's waitlist (after asking).
      await call(owner, "POST", "/waitlist", { sessionId: one.id, clientId: extra.Zoe.id, mode: "automatic", acknowledge: ["outside_booking_window"] }).then(async (r) => r.error?.flags ? call(owner, "POST", "/waitlist", { sessionId: one.id, clientId: extra.Zoe.id, mode: "automatic", acknowledge: r.error.flags.map((f) => f.code) }) : r);
      await p.reload();
      const zoeWait = p.getByRole("group", { name: "Waitlist for Zoe Lee" });
      await zoeWait.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: each person waiting shows how they'll be booked, with Book in now (no spot to hold while full)`, /Books automatically/.test(await p.locator(".card", { hasText: "Waitlist" }).innerText().catch(() => "")) && (await zoeWait.getByRole("button", { name: "Book in now" }).count()) === 1 && (await zoeWait.getByRole("button", { name: "Hold a spot" }).count()) === 0);
      await zoeWait.getByRole("button", { name: "Book in now" }).click();
      const addSpot = p.getByRole("alertdialog");
      await addSpot.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Book in now on a full class asks first, saying it adds a spot`, /The class is full \(1 of 1\)\. Booking Zoe Lee in adds a spot, so it goes up to 2\./.test(await addSpot.innerText().catch(() => "")), await addSpot.innerText().catch(() => ""));
      // The question shows in the waitlist card, at the foot of the page: bring it to the middle (clear of the Ask button).
      await addSpot.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await addSpot.getByRole("button", { name: "Yes, go ahead" }).click();
      // While the answer is sent the question stays, greyed out; wait for it to go (or a new question).
      const settledAsk = () => p.waitForFunction(() => { const d = document.querySelector('[role="alertdialog"]'); return !d || !d.querySelector("button")?.hasAttribute("disabled"); }, null, { timeout: 10000 }).catch(() => {});
      await settledAsk();
      for (let i = 0; i < 2; i++) { const more = p.getByRole("alertdialog"); if (!(await more.count())) break; await more.evaluate((el) => el.scrollIntoView({ block: "center" })); await more.getByRole("button", { name: "Yes, go ahead" }).click(); await settledAsk(); }
      await p.getByText(/Zoe Lee is booked in, with a spot added for them/).waitFor({ timeout: 8000 }).catch(() => {});
      const oneNow = await call(owner, "GET", `/sessions/${one.id}`);
      ok(`${label}: Zoe is booked in from the waitlist, with a second spot`, oneNow.capacity === 2 && oneNow.roster.some((r) => r.clientId === extra.Zoe.id && r.status === "confirmed") && !(oneNow.waitlist ?? []).length, `${oneNow.capacity} ${JSON.stringify(oneNow.waitlist)}`);
      if (label === "desk") await shot("waitlist-by-hand");
      // Tidy up: Zoe's booking is cancelled with her class given back.
      { const zb = oneNow.roster.find((r) => r.clientId === extra.Zoe.id); const c1 = await call(owner, "POST", `/bookings/${zb.id}/cancel`, { refund: "credit", notifyClient: false }); if (c1.error?.flags) await call(owner, "POST", `/bookings/${zb.id}/cancel`, { refund: "credit", notifyClient: false, acknowledge: c1.error.flags.map((f) => f.code) }); }
      // Yesterday's class: Ivy paid at the studio, so Refund gives her a free class credit (never money).
      const past = [...(await calOn(plusDays(today, -1))), ...(await calOn(plusDays(today, -2)))].find((x) => Date.parse(x.endsAt) < Date.now() && x.capacity === 6 && x.classType.name === "Mat Pilates");
      await p.goto(`${APP}/classes/${past.id}`);
      const ivy = p.locator(".person", { hasText: "Ivy Ong" });
      await ivy.waitFor();
      ok(`${label}: a past class offers Refund, not Move or Cancel`, (await ivy.getByRole("button", { name: "Refund" }).count()) === 1 && (await ivy.getByRole("button", { name: "Move" }).count()) === 0 && (await p.getByRole("button", { name: "+ Add client" }).count()) === 0);
      await ivy.getByRole("button", { name: "Refund" }).click();
      await dialog.getByRole("heading", { name: "Refund Ivy Ong's class" }).waitFor();
      ok(`${label}: Refund explains the free class credit`, /free class credit/.test(await dialog.innerText()) && /Stripe or the Transactions page/.test(await dialog.innerText()));
      await dialog.getByLabel("Reason").fill("Heating broken");
      if (label === "desk") await shot("refund");
      await dialog.getByRole("button", { name: "Give a class credit" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const ivyId = (await call(owner, "GET", "/clients?q=Ivy"))[0]?.id;
      const ivyPacks = ivyId ? await call(owner, "GET", `/clients/${ivyId}/packages`) : [];
      ok(`${label}: Ivy gets a free class credit`, /free class credit/.test(await p.locator(".toast").innerText().catch(() => "")) && Array.isArray(ivyPacks) && ivyPacks.some((x) => x.name === "Class credit" && x.creditsLeft === 1), JSON.stringify(ivyPacks).slice(0, 160));
      await p.goto(`${APP}/classes/${made1.id}`);
      await p.getByRole("button", { name: "Cancel class" }).waitFor();
      // Cancel it.
      await p.getByRole("button", { name: "Cancel class" }).click();
      ok(`${label}: cancelling a class gives the class back or nothing, never money`, (await dialog.getByLabel("What booked clients get back").locator("option").allInnerTexts()).join("|") === "Their class back (credit returned)|Nothing back" && /Stripe or the Transactions page/.test(await dialog.innerText()));
      await dialog.getByLabel("Message to clients").fill("Sorry, the studio is being repaired.");
      await dialog.getByRole("button", { name: "Cancel class" }).click();
      await p.locator(".classhead .tag.bad").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Cancel class`, /Cancelled/.test(await p.locator(".classhead").innerText()) && (await p.getByRole("button", { name: "Edit" }).count()) === 0);
      // Clients: the list, then Zoe's page.
      if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
      await p.getByRole("link", { name: "Clients", exact: true }).click();
      await p.getByRole("heading", { name: "Clients", exact: true }).waitFor();
      await p.locator(".tbl tbody tr.click").first().waitFor();
      const heads = (await p.locator(".tbl th").allInnerTexts()).join("|");
      ok(`${label}: Clients lists everyone with waiver, health, package, classes, last class, spend and tags`, (await p.locator(".tbl tbody tr.click").count()) >= 5 && /WAIVER/i.test(heads) && /NETT SPEND/i.test(heads) && /TAGS/i.test(heads), heads);
      ok(`${label}: Zoe's row shows her pack`, /5-class pack · \d left/.test(await p.locator("tr", { hasText: "Zoe Lee" }).innerText()));
      ok(`${label}: Clients fits`, await noHScroll());
      await p.waitForTimeout(300); // the phone menu slides away first
      await shot("clients");
      if (label === "phone") {
        // Phones show each client as a card, with a Sort menu instead of column headings.
        ok(`${label}: clients as cards on phones`, !(await p.locator(".tbl thead").isVisible()) && (await p.locator(".tbl tr.click").first().evaluate((el) => getComputedStyle(el).display)) === "flex");
        await p.getByLabel("Sort").selectOption("classes");
        await p.locator(".tbl tbody tr.click").first().waitFor();
        ok(`${label}: sort by classes attended`, /Ivy Ong|Mia Tan|Ben Tan/.test(await p.locator(".tbl tbody tr.click").first().innerText()));
      } else {
        await p.getByRole("button", { name: /^Classes/ }).click();
        await p.waitForFunction(() => document.querySelector(".thsort[aria-pressed='true']")?.textContent?.startsWith("Classes"));
        ok(`${label}: sort by classes attended`, (await p.locator(".thsort[aria-pressed='true']").textContent()) === "Classes ↓");
      }
      await p.getByLabel("Search clients").fill("zoe");
      await p.waitForFunction(() => document.querySelectorAll(".tbl tbody tr.click").length === 1, null, { timeout: 5000 }).catch(() => {});
      ok(`${label}: search finds Zoe`, (await p.locator(".tbl tbody tr.click").count()) === 1 && /1<\/b> of/.test(await p.locator("main").innerHTML()));
      await p.locator("tr", { hasText: "Zoe Lee" }).click();
      await p.getByRole("heading", { name: "Zoe Lee", level: 1 }).waitFor();
      ok(`${label}: Zoe's page: details, packages, classes and fees`, (await p.getByRole("heading", { name: "Packages" }).isVisible()) && (await p.getByRole("heading", { name: "Fees" }).isVisible()) && (await p.getByRole("heading", { name: "History" }).isVisible()) && /5-class pack/.test(await p.locator(".card", { hasText: "Packages" }).innerText()) && /zoe@client\.test/.test(await p.locator(".cdetail").innerText()));
      ok(`${label}: waiver shows as done`, /Done/.test(await p.locator(".cdetail").innerText()));
      // A health note from the desk, then resolved.
      await p.getByRole("button", { name: "+ Add" }).click();
      await dialog.getByLabel("What should instructors know?").fill("Sore left knee, avoid deep lunges");
      await dialog.getByRole("button", { name: "Add note" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".cdetail .note").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: health note added`, /Injury · Knee/.test(await p.locator(".cdetail").innerText()), await p.locator(".cdetail").innerText().catch(() => ""));
      await p.getByRole("button", { name: /Mark Injury · Knee resolved/ }).click();
      await p.locator(".cdetail .note").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: and marked resolved`, (await p.locator(".cdetail .note").count()) === 0);
      // A new tag.
      await p.getByRole("button", { name: /^(\+ Tag|Edit)$/ }).click();
      await dialog.getByLabel("New tag").fill(`Regular ${label}`);
      await dialog.getByRole("button", { name: "Save tags" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".cdetail .ctag", { hasText: `Regular ${label}` }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: tag added`, (await p.locator(".cdetail .ctag", { hasText: `Regular ${label}` }).count()) === 1);
      // Sell a package at the desk.
      await p.getByRole("button", { name: "Sell a package" }).click();
      await dialog.getByLabel("Package").selectOption({ label: (await dialog.getByLabel("Package").locator("option", { hasText: "Unlimited" }).innerText()) });
      await dialog.getByLabel("How they paid").selectOption("cash");
      if (label === "desk") await shot("sell");
      await dialog.getByRole("button", { name: "Sell package" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".pkgrow", { hasText: "Unlimited monthly" }).first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: package sold and on her account`, /Sold/.test(await p.locator(".toast").innerText().catch(() => "")) && (await p.locator(".pkgrow", { hasText: "Unlimited monthly" }).count()) >= 1);
      ok(`${label}: client page fits`, await noHScroll());
      await shot("client");

      // Packages: an extension request and a pay-at-the-desk order wait at the top.
      const extReq = await call(await signIn("zoe@client.test"), "POST", `/client-packages/${sold.id}/extension-requests`, { days: 14, reason: `Knee injury, physio says two weeks (${label})` });
      const buyer = { first: "Pat", last: label === "desk" ? "Desk" : "Phone", email: `pat-${label}@client.test` };
      const buyerToken = await signIn(buyer.email);
      await call(buyerToken, "POST", "/join", { firstName: buyer.first, lastName: buyer.last, phone: "+6591234569" });
      const deskOrder = await call(buyerToken, "POST", "/checkout", { planId: pack.id, payWith: "desk" });
      const buyerName = `${buyer.first} ${buyer.last}`;
      ok(`${label}: setup: Zoe asks for an extension, ${buyerName} orders to pay at the desk`, extReq.request?.status === "pending" && deskOrder.order?.status === "pending", JSON.stringify([extReq, deskOrder]).slice(0, 300));
      if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
      await p.locator(".navitem", { hasText: "Packages" }).click();
      await p.getByRole("heading", { name: "Packages", level: 1 }).waitFor();
      const packCard = p.getByRole("article", { name: "5-class pack" });
      await packCard.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Packages lists what's sold, with terms and who's using it`, /5 classes/.test(await packCard.innerText()) && /clients? (is|are) using it/.test(await packCard.innerText()) && (await p.getByRole("article", { name: "Unlimited monthly" }).count()) === 1);
      const extCard = p.getByRole("region", { name: "Extension requests" });
      ok(`${label}: Zoe's extension request waits at the top`, /Zoe Lee asks for 14 more days on 5-class pack/.test(await extCard.innerText().catch(() => "")));
      await extCard.locator(".reqrow", { hasText: `(${label})` }).getByRole("button", { name: "Approve…" }).click();
      await dialog.getByLabel("Days to add").waitFor();
      await dialog.getByRole("button", { name: "Approve" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: extension approved`, /Extended Zoe Lee's 5-class pack by 14 days/.test(await p.locator(".toast").innerText().catch(() => "")));
      const ordCard = p.getByRole("region", { name: "Orders to confirm" });
      await ordCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: ${buyerName}'s desk order waits to be confirmed`, (await ordCard.innerText().catch(() => "")).includes(`${buyerName} · 5-class pack`));
      await ordCard.locator(".reqrow", { hasText: buyerName }).first().getByRole("button", { name: "Mark paid…" }).click();
      await dialog.getByLabel("How they paid").selectOption("cash");
      await dialog.getByRole("button", { name: "Mark paid" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      { const buyerId = (await call(owner, "GET", "/clients")).find((c) => c.email === buyer.email)?.id;
        ok(`${label}: marked paid: the pack is on ${buyerName}'s account`, (await p.locator(".toast").innerText().catch(() => "")).includes(`Paid. 5-class pack is on ${buyerName}'s account`) && (await call(owner, "GET", `/clients/${buyerId}/packages`)).some?.((x) => x.name === "5-class pack")); }

      // A new package type, then edit, copy, archive, restore and delete.
      const intro = `Intro 3-pack ${label}`;
      await p.getByRole("button", { name: "New package type" }).click();
      await dialog.getByLabel("Package name").fill(intro);
      await dialog.getByLabel("Price").fill("45");
      await dialog.getByLabel("Number of classes", { exact: true }).fill("3");
      await dialog.getByLabel("How many").fill("1");
      await dialog.getByRole("radio", { name: /At the first booking/ }).check();
      ok(`${label}: the form shows what clients will see`, /3 classes/.test(await dialog.getByLabel("What clients see").innerText()) && /first class/i.test(await dialog.getByLabel("What clients see").innerText()), await dialog.getByLabel("What clients see").innerText());
      if (label === "desk") await shot("package-form");
      await dialog.getByRole("button", { name: "Create package type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const introCard = p.getByRole("article", { name: intro, exact: true });
      await introCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: package type created and on sale`, /ready to sell/.test(await p.locator(".toast").innerText().catch(() => "")) && /On sale/.test(await introCard.innerText().catch(() => "")) && /45\.00/.test(await introCard.innerText().catch(() => "")));
      await introCard.getByRole("button", { name: "Edit" }).click();
      await dialog.getByLabel("Price").fill("50");
      ok(`${label}: a package type not sold yet can change anything, with no choice of what it applies to`, /hasn't been sold yet, so anything can change/.test(await dialog.innerText()) && (await dialog.getByRole("radio", { name: /New sales only/ }).count()) === 0 && !(await dialog.getByRole("radio", { name: /Recurring/ }).isDisabled()));
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await introCard.getByText(/50\.00/).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: price changed`, /50\.00/.test(await introCard.innerText().catch(() => "")) && /^Saved\./.test(await p.locator(".toast").innerText().catch(() => "")));

      // A package type clients have: each change is judged as it's chosen, before Save.
      const checks = dialog.getByLabel("What this change would do");
      await packCard.getByRole("button", { name: "Edit" }).click();
      await dialog.getByRole("radio", { name: /Recurring/ }).check();
      await dialog.getByRole("radio", { name: /^Both/ }).check();
      await checks.getByText("This change can't be made").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: one-time to recurring for packs clients have is refused, with why, and Save is off`, /paid once and didn't agree to be charged again/.test(await checks.innerText().catch(() => "")) && await dialog.getByRole("button", { name: "Save changes" }).isDisabled());
      await dialog.getByRole("radio", { name: /New sales only/ }).check();
      await checks.getByText("One package type, two ways").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: for new sales only, it says the package type would run two ways`, /new sales would be a membership that renews/.test(await checks.innerText().catch(() => "")) && (await checks.getByRole("button", { name: "Make a new package type" }).count()) === 1);
      if (label === "desk") await shot("package-rules");
      await checks.getByRole("button", { name: "Make a new package type" }).click();
      const member = `5-class membership ${label}`;
      ok(`${label}: Make a new package type keeps the settings as a new one`, /New package type from 5-class pack/.test(await dialog.getByRole("heading").first().innerText()) && (await dialog.getByLabel("Package name").inputValue()) === "5-class pack (new)" && await dialog.getByRole("checkbox", { name: /Stop selling 5-class pack/ }).isChecked());
      await dialog.getByLabel("Package name").fill(member);
      await dialog.getByRole("checkbox", { name: /Stop selling 5-class pack/ }).uncheck(); // the other checks still sell it
      await dialog.getByRole("button", { name: "Create package type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const memberCard = p.getByRole("article", { name: member, exact: true });
      await memberCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: the new package type is set up; the original is unchanged`, /Recurring/.test(await memberCard.innerText().catch(() => "")) && /On sale/.test(await packCard.innerText()) && !/Recurring/.test(await packCard.innerText()));
      // Making it shareable for packs clients have takes nothing away, so nothing needs confirming.
      await packCard.getByRole("button", { name: "Edit" }).click();
      await dialog.getByText("More options: sharing, weekly limit, which classes").click();
      await dialog.getByLabel("Can be shared by").selectOption("2");
      await dialog.getByRole("radio", { name: /^Both/ }).check();
      await checks.locator(".notice").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: making it shareable for packs clients have just tells them`, /can be shared by up to 2/.test(await checks.innerText().catch(() => "")) && !/confirm when you save/.test(await checks.innerText().catch(() => "")) && !(await dialog.getByRole("button", { name: "Save changes" }).isDisabled()));
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await introCard.getByRole("button", { name: "Copy" }).click();
      ok(`${label}: Copy starts from its settings`, (await dialog.getByLabel("Package name").inputValue()) === `${intro} (copy)` && (await dialog.getByLabel("Number of classes", { exact: true }).inputValue()) === "3");
      await dialog.getByRole("button", { name: "Create package type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const copyCard = p.getByRole("article", { name: `${intro} (copy)`, exact: true });
      await copyCard.waitFor({ timeout: 5000 }).catch(() => {});
      await copyCard.getByRole("button", { name: "Archive" }).click();
      await copyCard.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await p.getByRole("button", { name: /^Archived \(/ }).click();
      await copyCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: archived, and listed under Archived`, /Archived/.test(await copyCard.innerText().catch(() => "")));
      await copyCard.getByRole("button", { name: "Restore" }).click();
      await copyCard.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await p.getByRole("button", { name: "Current" }).click();
      await copyCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: restored`, (await copyCard.count()) === 1);
      await copyCard.getByRole("button", { name: "Delete" }).click();
      await dialog.getByLabel("Type the package's name to confirm").fill(`${intro} (copy)`);
      await dialog.getByRole("button", { name: "Delete permanently" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await copyCard.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: deleted after typing its name`, (await copyCard.count()) === 0 && /is deleted/.test(await p.locator(".toast").innerText().catch(() => "")));

      // Categories: add one and put the new package in it.
      const catName = `Intro offers ${label}`;
      await p.getByRole("button", { name: "Categories", exact: true }).click();
      await dialog.getByLabel("New category name").fill(catName);
      await dialog.getByRole("button", { name: "Add category" }).click();
      await dialog.getByRole("region", { name: catName }).waitFor({ timeout: 5000 }).catch(() => {});
      // New packages go in the first category if there is one, so it may already be in another.
      { const add = dialog.getByLabel(`Add a package to ${catName}`);
        await add.selectOption((await add.locator("option", { hasText: `${intro} (now in` }).first().getAttribute("value")) ?? ""); }
      await dialog.getByRole("list", { name: `Packages in ${catName}` }).getByText(intro).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: category added with the package in it`, (await dialog.getByRole("list", { name: `Packages in ${catName}` }).innerText().catch(() => "")).includes(intro));
      if (label === "desk") await shot("package-categories");
      await dialog.getByRole("button", { name: "Done" }).click();
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await p.getByRole("region", { name: catName }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Packages groups it under the new category`, (await p.getByRole("region", { name: catName }).getByRole("article", { name: intro, exact: true }).count()) === 1);
      ok(`${label}: Packages fits`, await noHScroll());
      await shot("packages");

      // Sales: find a sale, see its receipt, email it, refund part as credit; take a desk payment.
      const payer = { email: `sam-${label}@client.test`, last: label === "desk" ? "Desk" : "Phone" };
      const payerToken = await signIn(payer.email);
      await call(payerToken, "POST", "/join", { firstName: "Sam", lastName: payer.last, phone: "+6591234570" });
      const owed = await call(payerToken, "POST", "/checkout", { planId: pack.id, payWith: "desk" });
      ok(`${label}: setup: Sam Lee orders to pay later`, owed.order?.status === "pending", JSON.stringify(owed).slice(0, 200));
      if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
      await p.locator(".navitem", { hasText: "Money" }).click();
      await p.getByRole("tablist", { name: "Money" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Money opens Sales, with Fees and Shop as tabs`, (await p.getByRole("tablist", { name: "Money" }).getByRole("tab").allInnerTexts()).join("|") === "Sales|Fees|Shop" && (await p.getByRole("tab", { name: "Sales" }).getAttribute("aria-selected")) === "true");
      await p.getByRole("heading", { name: "Sales", level: 1 }).waitFor();
      await p.getByLabel("Totals").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Sales shows what's been taken in, refunded and still to collect`, /Taken in\s*SGD [1-9]/.test(await p.getByLabel("Totals").innerText().catch(() => "")) && /Still to collect/.test(await p.getByLabel("Totals").innerText().catch(() => "")));
      await p.getByLabel("Search transactions").fill(buyerName);
      const patRow = p.getByRole("row", { name: new RegExp(`Open .*, ${buyerName}$`) });
      await p.waitForFunction(() => document.querySelectorAll("tbody tr.click").length === 1, null, { timeout: 8000 }).catch(() => {});
      ok(`${label}: search finds ${buyerName}'s sale, paid in cash`, (await p.locator("tbody tr.click").count()) === 1 && /Paid/.test(await patRow.first().innerText().catch(() => "")) && /Cash/.test(await patRow.first().innerText().catch(() => "")), (await p.locator("tbody").innerText().catch(() => "")).slice(0, 400));
      await patRow.first().click();
      await dialog.getByText("receipt RCT-").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: the sale shows what, when and how it was paid`, /5-class pack/.test(await dialog.innerText()) && /Cash · receipt RCT-\d+/.test(await dialog.innerText()));
      await dialog.getByRole("button", { name: "View receipt" }).click();
      const receipt = p.frameLocator("iframe.docframe").locator("body");
      await receipt.getByText(buyerName).first().waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the receipt shows as the client gets it`, /Receipt/.test(await receipt.innerText().catch(() => "")) && (await receipt.innerText().catch(() => "")).includes(buyerName));
      if (label === "desk") await shot("receipt");
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.getByRole("button", { name: "Email receipt" }).click();
      await p.locator(".toast", { hasText: "emailed" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: receipt emailed`, (await p.locator(".toast").innerText().catch(() => "")).includes(`emailed to ${buyer.email}`));
      await dialog.getByRole("button", { name: "Refund…" }).click();
      ok(`${label}: refund starts with the full amount`, (await dialog.getByLabel("Amount to refund").inputValue()) === "150.00");
      await dialog.getByLabel("Amount to refund").fill("50");
      await dialog.getByLabel("Reason").fill("Changed plans");
      await dialog.getByRole("radio", { name: /As studio credit/ }).check();
      await dialog.getByRole("checkbox", { name: /Also end the package/ }).uncheck();
      if (label === "desk") await shot("refund");
      await dialog.getByRole("button", { name: "Refund", exact: true }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await p.locator(".toast", { hasText: "Refunded" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: part refunded as studio credit`, /Refunded SGD 50\.00 as studio credit/.test(await p.locator(".toast").innerText().catch(() => "")) && /Partly refunded/.test(await dialog.innerText().catch(() => "")) && /SGD 50\.00 as studio credit/.test(await dialog.getByLabel("Refunds").innerText().catch(() => "")));
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      // Take a payment at the desk.
      await p.getByLabel("Search transactions").fill(`Sam ${payer.last}`);
      await p.getByRole("button", { name: /^Not paid yet/ }).click();
      const samRow = p.getByRole("row", { name: new RegExp(`Sam ${payer.last}$`) });
      await p.waitForFunction(() => document.querySelectorAll("tbody tr.click").length === 1, null, { timeout: 8000 }).catch(() => {});
      await samRow.first().getByText("Not paid yet").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Not paid yet lists Sam's order`, (await p.locator("tbody tr.click").count()) === 1 && /Not paid yet/.test(await samRow.first().innerText().catch(() => "")));
      await samRow.first().click();
      await dialog.getByRole("button", { name: "Mark as paid…" }).click();
      await dialog.getByLabel("How they paid").selectOption("card");
      await dialog.getByRole("button", { name: "Mark as paid" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await p.locator(".toast", { hasText: "is paid" }).waitFor({ timeout: 8000 }).catch(() => {});
      { const samId = (await call(owner, "GET", "/clients")).find((c) => c.email === payer.email)?.id;
        ok(`${label}: paid at the desk: the pack is on Sam's account`, /is paid \(card\)/.test(await p.locator(".toast").innerText().catch(() => "")) && /Paid/.test(await dialog.innerText().catch(() => "")) && (await call(owner, "GET", `/clients/${samId}/packages`)).some?.((x) => x.name === "5-class pack")); }
      await p.keyboard.press("Escape");
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: Sales fits`, await noHScroll());
      if (label === "desk") await shot("sales");
      // Invoice design: the preview follows the form; too light a colour can't be saved.
      await p.getByRole("button", { name: "Invoice design" }).click();
      await p.getByLabel("Business name").waitFor();
      const biz = `Harbour Pilates Pte Ltd ${label}`;
      await p.getByLabel("Business name").fill(biz);
      const sample = p.frameLocator("iframe.docframe").locator("body");
      await sample.getByText(biz).first().waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the preview shows changes before they're saved`, (await sample.innerText().catch(() => "")).includes(biz) && /Not saved yet/.test(await p.getByLabel("Invoice design").innerText()));
      await p.getByLabel("Accent colour code").fill("#EEEEEE");
      ok(`${label}: too light a colour can't be saved`, /Pick a darker colour/.test(await p.getByLabel("Invoice design").innerText()) && await p.getByRole("button", { name: "Save", exact: true }).isDisabled());
      await p.getByLabel("Accent colour code").fill("#0C6156");
      if (label === "desk") await shot("invoice-design");
      await p.getByRole("button", { name: "Save", exact: true }).click();
      await p.locator(".toast", { hasText: "Saved" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: invoice design saved`, /Saved\. New invoices and receipts use this design/.test(await p.locator(".toast").innerText().catch(() => "")) && (await call(owner, "GET", "/sales/settings")).settings?.businessName === biz);
      ok(`${label}: Invoice design fits`, await noHScroll());

      // Setup: class types (with teaching lists) and templates.
      // As in the preview, related pages share one menu item and show as tabs across the top.
      const HUB = { "Studio details": "Setup", "Payments": "Setup", "Booking page": "Setup", "Closures and holidays": "Setup", "Features": "Setup", "Class types": "Setup", "Templates": "Setup", "Locations and rooms": "Setup", "Studio rules": "Setup", "Staff": "Staff and pay", "Payroll": "Staff and pay", "Sales": "Money", "Fees": "Money", "Shop": "Money", "Clients": "Clients", "Leads": "Clients", "Inbox": "Communication", "Tell clients": "Communication" };
      const nav = async (name) => {
        if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
        await p.locator(".navitem").filter({ hasText: new RegExp(`^${HUB[name] ?? name}$`) }).click();
        if (HUB[name]) { const tab = p.getByRole("tablist", { name: HUB[name], exact: true }).getByRole("tab", { name, exact: true }); await tab.waitFor(); if ((await tab.getAttribute("aria-selected")) !== "true") await tab.click(); await p.waitForFunction((n) => [...document.querySelectorAll(".hubtabs [role=tab]")].some((t) => t.textContent === n && t.getAttribute("aria-selected") === "true"), name); }
      };
      await nav("Class types");
      await p.getByRole("heading", { name: "Class types", level: 1 }).waitFor();
      const classesSec = p.getByRole("region", { name: "Classes" });
      await classesSec.getByRole("row", { name: "Reformer Flow" }).waitFor({ timeout: 8000 }).catch(() => {});
      // This week's count matches the calendar (on a weekend, earlier checks may have cancelled or moved them all).
      const wk = await call(owner, "GET", `/calendar?view=week&date=${today}`);
      const flowThisWeek = (wk.sessions ?? []).filter((x) => x.classType?.name === "Reformer Flow" && x.status === "scheduled").length;
      // The counts load just after the table, so give them a moment.
      await classesSec.getByRole("row", { name: "Reformer Flow" }).locator("td.num").filter({ hasText: new RegExp(`^\\s*${flowThisWeek}\\s*$`) }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Class types lists classes with who teaches and this week's count`, /Anyone who teaches/.test(await classesSec.getByRole("row", { name: "Reformer Flow" }).innerText().catch(() => "")) && (await classesSec.getByRole("row", { name: "Reformer Flow" }).locator("td.num").innerText().catch(() => "")).trim() === String(flowThisWeek), `shown ${await classesSec.getByRole("row", { name: "Reformer Flow" }).locator("td.num").innerText().catch(() => "?")}, calendar ${flowThisWeek}`);
      const barre = `Barre ${label}`;
      await p.getByRole("button", { name: "+ New class" }).click();
      await dialog.getByLabel("Name").fill(barre);
      await dialog.getByLabel("Hex colour").fill("#EEEEEE");
      ok(`${label}: a colour too light for white text can't be used`, /too light for white text/.test(await dialog.innerText()) && await dialog.getByRole("button", { name: "Add class type" }).isDisabled());
      await dialog.getByRole("radio", { name: "Red" }).click();
      await dialog.getByLabel("Usual length (minutes)").fill("45");
      if (label === "desk") await shot("class-type");
      await dialog.getByRole("button", { name: "Add class type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await classesSec.getByRole("row", { name: barre }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: new class type added`, /45 min/.test(await classesSec.getByRole("row", { name: barre }).innerText().catch(() => "")) && /Barre .* added/.test(await p.locator(".toast").innerText().catch(() => "")));
      await p.getByRole("button", { name: "Edit teaching lists" }).click();
      await dialog.getByRole("group", { name: `Who teaches ${barre}` }).getByRole("button", { name: /Kai Wong/ }).click();
      await dialog.getByRole("button", { name: "Save lists" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await classesSec.getByRole("row", { name: barre }).getByText("Kai Wong").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: teaching list saved: Kai teaches ${barre}`, /Kai Wong/.test(await classesSec.getByRole("row", { name: barre }).innerText().catch(() => "")) && /Anyone who teaches/.test(await classesSec.getByRole("row", { name: "Reformer Flow" }).innerText().catch(() => "")));
      const privateType = `Private ${label}`;
      await p.getByRole("button", { name: "+ New appointment type" }).click();
      await dialog.getByLabel("Name").fill(privateType);
      await dialog.getByRole("button", { name: "Add appointment type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const apptSec = p.getByRole("region", { name: "Appointments" });
      await apptSec.getByRole("row", { name: privateType }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: appointment type listed under Appointments`, (await apptSec.getByRole("row", { name: privateType }).count()) === 1 && (await classesSec.getByRole("row", { name: privateType }).count()) === 0);
      await classesSec.getByRole("row", { name: "Reformer Flow" }).getByRole("button", { name: "Delete" }).click();
      await dialog.getByText(/still on the calendar/).first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a class type on the calendar can't be deleted`, /Cancel them or change them to another class type first/.test(await dialog.innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await apptSec.getByRole("row", { name: privateType }).getByRole("button", { name: "Delete" }).click();
      await dialog.getByRole("button", { name: "Delete appointment type" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: deleting asks first, saying what happens`, /removed from the class list/.test(await dialog.innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Delete appointment type" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await apptSec.getByRole("row", { name: privateType }).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: appointment type deleted`, (await apptSec.getByRole("row", { name: privateType }).count()) === 0);
      ok(`${label}: Class types fits`, await noHScroll());
      if (label === "desk") await shot("class-types");

      await nav("Templates");
      await p.getByRole("heading", { name: "Templates", level: 1 }).waitFor();
      const tplName = `Barre 45 ${label}`;
      await p.getByRole("button", { name: "New template" }).click();
      await dialog.getByLabel("Template name").fill(tplName);
      await dialog.getByLabel("Class", { exact: true }).selectOption({ label: barre });
      ok(`${label}: a new template takes the class's usual length`, (await dialog.getByLabel("Length").inputValue()) === "45");
      await dialog.getByLabel("Usual start time, hour").selectOption("10");
      await dialog.getByLabel("Instructor").selectOption({ label: "Kai Wong" });
      await dialog.getByLabel("Spots available").fill("10");
      if (label === "desk") await shot("template-form");
      await dialog.getByRole("button", { name: "Create template" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const tplRow = p.getByRole("row", { name: `Edit ${tplName}` });
      await tplRow.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: template created`, /45 min/.test(await tplRow.innerText().catch(() => "")) && /10am/.test(await tplRow.innerText().catch(() => "")) && /Kai Wong/.test(await tplRow.innerText().catch(() => "")) && /\b10\b/.test(await tplRow.locator("td.num").innerText().catch(() => "")));
      await tplRow.click();
      await dialog.getByLabel("Spots available").fill("8");
      await dialog.getByRole("button", { name: "Save template" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await tplRow.locator("td.num", { hasText: "8" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: template edited`, (await tplRow.locator("td.num").innerText().catch(() => "")).trim().endsWith("8"));
      ok(`${label}: Templates fits`, await noHScroll());
      if (label === "desk") await shot("templates");
      await tplRow.click();
      await dialog.getByRole("button", { name: "Delete template" }).first().click();
      await dialog.getByText(/Delete Barre 45/).waitFor({ timeout: 5000 }).catch(() => {});
      await dialog.locator(".notice").getByRole("button", { name: "Delete template" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await tplRow.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: template deleted after asking`, (await tplRow.count()) === 0 && /deleted/.test(await p.locator(".toast").innerText().catch(() => "")));
      // Tidy up: the new class type would otherwise come first in later forms (and on the phone run).
      { const id = (await call(owner, "GET", "/class-types")).find((x) => x.name === barre)?.id;
        const gone = id ? await call(owner, "DELETE", `/class-types/${id}`, { acknowledge: ["delete_class_type"] }) : null;
        ok(`${label}: tidy up: ${barre} removed`, gone?.deleted === barre, JSON.stringify(gone)); }

      // Locations & rooms: a room with named spots, changed to a plain one, then removed (its classes move).
      await nav("Locations and rooms");
      await p.getByRole("heading", { name: "Locations & rooms", level: 1 }).waitFor();
      const keppel = p.getByRole("region", { name: "Keppel Bay" });
      ok(`${label}: Locations & rooms lists each location with its time zone`, /Singapore time \(UTC\+8\)/.test(await keppel.innerText().catch(() => "")));
      const reformerRoom = `Reformer room ${label}`, matRoom = `Mat room ${label}`;
      await keppel.getByRole("button", { name: "+ Add room" }).click();
      await dialog.getByLabel("Name").fill(reformerRoom);
      await dialog.getByRole("checkbox", { name: /Clients choose a spot/ }).check();
      await dialog.getByLabel("Spot name", { exact: true }).fill("Reformer");
      await dialog.getByLabel("Number of spots").fill("6");
      await dialog.getByRole("button", { name: "Number them" }).click();
      await dialog.getByLabel("Spots per row").fill("3");
      ok(`${label}: the room's layout shows as clients will see it`, (await dialog.getByLabel("Room layout").locator(".spot").count()) === 6 && /Reformer 6/.test(await dialog.getByLabel("Room layout").innerText()));
      if (label === "desk") await shot("room-editor");
      await dialog.getByRole("button", { name: "Add room" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const rRow = keppel.getByRole("row", { name: reformerRoom });
      await rRow.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: room with named spots added`, /6 spots · Reformer 1 to Reformer 6/.test(await rRow.innerText().catch(() => "")) && (await rRow.locator("td.num").first().innerText().catch(() => "")).trim() === "6");
      await rRow.getByRole("button", { name: "Edit" }).click();
      await dialog.getByRole("checkbox", { name: /Clients choose a spot/ }).uncheck();
      await dialog.getByLabel("Holds (people)").fill("10");
      await dialog.getByRole("button", { name: "Save" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await rRow.getByText("No named spots").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: room changed to hold 10 with no named spots`, /No named spots/.test(await rRow.innerText().catch(() => "")) && (await rRow.locator("td.num").first().innerText().catch(() => "")).trim() === "10");
      await keppel.getByRole("button", { name: "+ Add room" }).click();
      await dialog.getByLabel("Name").fill(matRoom);
      await dialog.getByLabel("Holds (people)").fill("8");
      await dialog.getByRole("button", { name: "Add room" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await keppel.getByRole("row", { name: matRoom }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Locations & rooms fits`, await noHScroll());
      if (label === "desk") await shot("rooms");
      await rRow.getByRole("button", { name: "Remove" }).click();
      ok(`${label}: removing offers to move its classes to another room here`, (await dialog.getByLabel("Move its upcoming classes to").inputValue()) !== "" && /Mat room/.test(await dialog.getByLabel("Move its upcoming classes to").innerText()));
      await dialog.getByRole("button", { name: "Remove room" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await rRow.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: room removed`, (await rRow.count()) === 0 && /removed/.test(await p.locator(".toast").innerText().catch(() => "")));
      // Tidy up: the remaining room would otherwise be the default in later class forms.
      { const r = (await call(owner, "GET", "/rooms")).find((x) => x.name === matRoom);
        const gone = r ? await call(owner, "POST", `/rooms/${r.id}/remove`, { acknowledge: ["room_has_classes"] }) : null;
        ok(`${label}: tidy up: ${matRoom} removed`, gone?.removed === matRoom, JSON.stringify(gone)); }

      // Studio rules: search, change one and save; a fee with no amount is refused by the setting.
      const holdBefore = (await call(owner, "GET", "/settings")).waitlistHoldMinutes;
      await nav("Studio rules");
      await p.getByRole("heading", { name: "Studio rules", level: 1 }).waitFor();
      await p.getByLabel("Search studio rules").fill("waitlist");
      ok(`${label}: searching narrows the rules`, (await p.getByRole("region", { name: "Waitlist" }).count()) === 1 && (await p.getByRole("region", { name: "Booking" }).count()) === 0);
      await p.getByLabel("Search studio rules").fill("");
      const newHold = holdBefore === 10 ? "20" : "10";
      await p.getByLabel("Hold time").selectOption(newHold);
      ok(`${label}: it says what's not saved yet`, /1 change not saved yet/.test(await p.getByRole("form", { name: "Studio rules" }).innerText()));
      await p.getByRole("button", { name: "Save studio rules" }).click();
      await p.locator(".toast", { hasText: "Studio rules saved" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: studio rules saved`, (await call(owner, "GET", "/settings")).waitlistHoldMinutes === Number(newHold));
      await p.getByLabel("No-show fee", { exact: true }).check();
      await p.getByLabel("No-show fee amount").fill("0");
      await p.getByRole("button", { name: "Save studio rules" }).click();
      await p.getByText("Set the fee amount, or switch the fee off.").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a fee with no amount is refused, by the setting`, (await p.getByRole("region", { name: "Cancellations and fees" }).getByText("Set the fee amount, or switch the fee off.").count()) === 1);
      if (label === "desk") await shot("studio-rules");
      await p.getByRole("button", { name: "Undo changes" }).click();
      ok(`${label}: Studio rules fits`, await noHScroll());
      await call(owner, "PATCH", "/settings", { waitlistHoldMinutes: holdBefore });

      // The rest of Setup, as in the preview: studio details, payments, booking page, closures and features.
      {
        await nav("Studio details");
        await p.getByRole("heading", { name: "Studio details", level: 1 }).waitFor();
        await p.getByLabel("UEN").waitFor();
        ok(`${label}: Setup has the preview's tabs`, (await p.getByRole("tablist", { name: "Setup" }).getByRole("tab").allInnerTexts()).join("|") === "Studio details|Payments|Booking page|Class types|Templates|Locations and rooms|Closures and holidays|Studio rules|Features");
        await p.getByLabel("Registered business name").fill("Harbour Pilates Pte. Ltd.");
        await p.getByLabel("UEN").fill("12345");
        await p.getByRole("button", { name: "Save details" }).click();
        ok(`${label}: a UEN in the wrong format is caught`, /right format/.test(await p.getByRole("alert").first().innerText().catch(() => "")));
        await p.getByLabel("UEN").fill("201912345k");
        await p.getByRole("button", { name: "Save details" }).click();
        await p.getByText("Studio details saved.").waitFor({ timeout: 5000 }).catch(() => {});
        const biz = await call(owner, "GET", "/settings");
        ok(`${label}: studio details are saved for invoices`, biz.legalName === "Harbour Pilates Pte. Ltd." && biz.uen === "201912345K", `${biz.legalName} ${biz.uen}`);
        ok(`${label}: Studio details fits`, await noHScroll());

        await nav("Payments");
        await p.getByRole("heading", { name: "Payments", level: 1 }).waitFor();
        await p.getByRole("region", { name: "How clients pay" }).waitFor();
        ok(`${label}: Payments says how things stand with Stripe, and how clients pay`, /aren't set up on this platform yet/.test(await p.getByRole("region", { name: "Stripe" }).innerText()) && (await p.getByRole("checkbox", { name: "Paying at the studio" }).isChecked()) && (await p.getByRole("checkbox", { name: "Online payments" }).isDisabled()) && !(await p.getByRole("checkbox", { name: "Online payments" }).isChecked()));
        ok(`${label}: Payments fits`, await noHScroll());
        if (label === "desk") await shot("payments");

        await nav("Booking page");
        await p.getByRole("heading", { name: "Booking page", level: 1 }).waitFor();
        const link = p.getByRole("form", { name: "Your link" }).getByLabel("Link", { exact: true });
        await link.waitFor();
        await link.fill("-x");
        await p.getByRole("button", { name: "Save", exact: true }).click();
        await p.getByRole("form", { name: "Your link" }).getByRole("alert").waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: a link that won't work is caught`, /lowercase letters, numbers and dashes/.test(await p.getByRole("form", { name: "Your link" }).getByRole("alert").innerText().catch(() => "")));
        const slug = `harbour-${label}-${Date.now().toString(36)}`;
        await link.fill(slug);
        const on = p.getByRole("checkbox", { name: "Booking page on" });
        if (!(await on.isChecked())) await on.check();
        await p.getByRole("button", { name: "Save", exact: true }).click();
        await p.getByText(/Saved\. Your booking page is/).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: the booking page link is saved, and the website code uses it`, (await call(owner, "GET", "/booking-page")).slug === slug && (await p.getByLabel("Code for your website").innerText()).includes(`data-studio-schedule="${slug}"`));
        ok(`${label}: Booking page fits`, await noHScroll());
        if (label === "desk") await shot("booking-page");

        await nav("Closures and holidays");
        await p.getByRole("heading", { name: "Closures and holidays", level: 1 }).waitFor();
        const shut = plusDays(today, label === "desk" ? 200 : 230);
        const shutName = `Floor repairs ${label}`;
        await p.getByRole("button", { name: "+ Add closure" }).click();
        await dialog.getByLabel("Name").fill(shutName);
        await dialog.getByLabel("First day closed").fill(shut);
        await dialog.getByLabel("Last day closed").fill(plusDays(shut, 1));
        await dialog.getByText("What will happen").waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: adding a closure says what will happen first`, /No classes are on the schedule for these days/.test(await dialog.innerText()) && /Recurring classes skip these days/.test(await dialog.innerText()));
        await dialog.getByRole("button", { name: "Add closure" }).click();
        await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
        const shutCard = p.getByRole("article", { name: shutName });
        await shutCard.waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: the closure is listed, for all locations, over 2 days`, /\(2 days\) · All locations/.test(await shutCard.innerText().catch(() => "")) && /Coming up/.test(await shutCard.innerText().catch(() => "")));
        await shutCard.getByRole("button", { name: "Edit" }).click();
        await dialog.getByLabel(/Message to clients/).fill("Back on Monday!");
        await dialog.getByRole("button", { name: "Save" }).click();
        await shutCard.getByText(/Back on Monday/).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: and its message to clients can be changed`, /Clients see: “Back on Monday!”/.test(await shutCard.innerText().catch(() => "")));
        if (label === "desk") await shot("closures");
        await shutCard.getByRole("button", { name: "Remove" }).click();
        ok(`${label}: removing a closure asks first`, /Recurring classes it left out come back/.test(await dialog.innerText().catch(() => "")));
        await dialog.getByRole("button", { name: "Remove closure" }).click();
        await shutCard.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
        ok(`${label}: and it's gone`, (await p.getByRole("article", { name: shutName }).count()) === 0);
        ok(`${label}: Closures fits`, await noHScroll());

        await nav("Features");
        await p.getByRole("heading", { name: "Features", level: 1 }).waitFor();
        const leadsSw = p.getByRole("checkbox", { name: "Leads", exact: true });
        await leadsSw.waitFor();
        ok(`${label}: Features lists what's on, in two groups`, (await p.getByRole("region", { name: "Growing the studio" }).count()) === 1 && (await p.getByRole("region", { name: "Running the studio" }).count()) === 1 && (await leadsSw.isChecked()));
        if (label === "desk") await shot("features");
        // The switch changes once the API has done it (it may ask first).
        await leadsSw.click();
        const sure = p.getByRole("alertdialog");
        if (await sure.waitFor({ timeout: 2500 }).then(() => true, () => false)) await sure.getByRole("button", { name: "Yes, go ahead" }).click();
        await p.getByText(/Leads is off/).waitFor({ timeout: 5000 }).catch(() => {});
        if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
        await p.locator(".navitem").filter({ hasText: /^Clients$/ }).click();
        await p.getByRole("heading", { name: "Clients", level: 1 }).waitFor();
        ok(`${label}: with Leads off, Clients has no Leads tab`, (await p.getByRole("tablist", { name: "Clients" }).count()) === 0);
        await nav("Features");
        await p.getByRole("checkbox", { name: "Leads", exact: true }).click();
        await p.getByText(/Leads is on/).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: and switching it back on brings it back`, (await call(owner, "GET", "/settings")).features?.leads === true);
        ok(`${label}: Features fits`, await noHScroll());
      }

      // Team: add someone (they sign in with their email; no password), set a pay rate, change access.
      await nav("Staff");
      await p.getByRole("heading", { name: "Staff & pay", level: 1 }).waitFor();
      const anaRow = p.getByRole("row", { name: "Open Ana Lim" });
      await anaRow.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Staff & pay lists the team, with who has no pay rate`, /Instructor/.test(await anaRow.innerText().catch(() => "")) && /No pay rate/.test(await anaRow.innerText().catch(() => "")) && /\(you\)/.test(await p.getByRole("row", { name: "Open Olivia Tan" }).innerText().catch(() => "")));
      const rose = { first: "Rose", last: label === "desk" ? "Desk" : "Phone", email: `rose-${label}@staff.test` };
      await p.getByRole("button", { name: "+ Add staff" }).click();
      await dialog.getByLabel("First name").fill(rose.first);
      await dialog.getByLabel("Last name").fill(rose.last);
      await dialog.getByLabel("Email").fill(rose.email);
      await dialog.getByRole("radio", { name: /Front of House/ }).check();
      ok(`${label}: adding staff says they sign in with a code, no password`, /there's no password to set/.test(await dialog.innerText()));
      if (label === "desk") await shot("add-staff");
      await dialog.getByRole("button", { name: "Add and email them" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const waiting = p.getByRole("region", { name: "Added, not signed in yet" });
      await waiting.getByText(`${rose.first} ${rose.last}`).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: ${rose.first} waits as not signed in yet`, /Front of House/.test(await waiting.innerText().catch(() => "")) && (await waiting.innerText().catch(() => "")).includes(rose.email));
      await waiting.locator(".reqrow", { hasText: rose.email }).getByRole("button", { name: "Resend email" }).click();
      await p.locator(".toast", { hasText: "Sent again" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: the email can be sent again`, (await p.locator(".toast").innerText().catch(() => "")).includes(`Sent again to ${rose.email}`));
      const invite = (await call(owner, "GET", "/staff/team")).find((x) => x.email === rose.email);
      ok(`${label}: the email points to the studio app`, invite?.status === "invited");
      // Rose opens the studio app for the first time: she's in.
      await call(await signIn(rose.email), "GET", "/me/studios", undefined, null);
      await p.reload();
      await p.getByRole("row", { name: `Open ${rose.first} ${rose.last}` }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: once she signs in, she's no longer waiting`, (await p.getByRole("region", { name: "Added, not signed in yet" }).count()) === 0 || !(await p.getByRole("region", { name: "Added, not signed in yet" }).innerText()).includes(rose.email));
      // A pay rate for Ana.
      await anaRow.click();
      await dialog.getByRole("heading", { name: "Ana Lim" }).waitFor();
      await dialog.getByText(/No pay rate yet/).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: someone with no pay rate says so`, /No pay rate yet/.test(await dialog.innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Change pay rate" }).click();
      await dialog.getByRole("radio", { name: /^Per class/ }).check();
      await dialog.getByLabel("Per class", { exact: true }).fill("45");
      ok(`${label}: the rate editor shows what a class would pay`, /A 50-minute class with 3 clients pays SGD 45\.00/.test(await dialog.innerText()));
      if (label === "desk") await shot("pay-rate");
      await dialog.getByRole("button", { name: "Save rate" }).click();
      await dialog.getByRole("region", { name: "Pay now" }).getByText("SGD 45.00 per class").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Ana's pay rate is set`, /Usual rate: SGD 45\.00 per class/.test(await dialog.getByRole("region", { name: "Pay now" }).innerText().catch(() => "")));
      ok(`${label}: small Remove and Take off the team buttons are text, not filled red`, await dialog.evaluate((el) => [...el.querySelectorAll(".btn.ghost.danger")].every((b) => getComputedStyle(b).backgroundColor === "rgba(0, 0, 0, 0)")));
      await dialog.getByRole("region", { name: "Pay now" }).getByRole("button", { name: /^Remove/ }).click();
      await dialog.getByRole("region", { name: "Pay now" }).getByText(/No pay rate yet/).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and can be removed`, /No pay rate yet/.test(await dialog.getByRole("region", { name: "Pay now" }).innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Close" }).click();
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      // Access: Rose becomes an instructor, then leaves the team.
      const roseRow = p.getByRole("row", { name: `Open ${rose.first} ${rose.last}` });
      await roseRow.click();
      await dialog.getByLabel("Access level").selectOption("instructor");
      await p.locator(".toast", { hasText: "is now Instructor" }).waitFor({ timeout: 5000 }).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await roseRow.getByText("Instructor").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: access changed`, /Instructor/.test(await roseRow.innerText().catch(() => "")), await roseRow.innerText().catch(() => ""));
      await roseRow.click();
      await dialog.getByRole("button", { name: "Take off the team" }).click();
      await dialog.getByRole("button", { name: "Take off the team" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await roseRow.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: taken off the team`, (await roseRow.count()) === 0 && /is off the team/.test(await p.locator(".toast").innerText().catch(() => "")));
      ok(`${label}: Staff & pay fits`, await noHScroll());
      if (label === "desk") await shot("team");

      // Payroll: a per-class rate for Ana pays for yesterday's class; an adjustment; the CSV; mark as paid.
      const anaId = (await call(owner, "GET", "/staff/team")).find((x) => x.firstName === "Ana")?.id;
      const rate = await call(owner, "POST", "/pay-rates", { staffId: anaId, type: "per_class", amountCents: 4000, effectiveFrom: "2020-01-01" });
      await nav("Payroll");
      await p.getByRole("heading", { name: "Payroll", level: 1 }).waitFor();
      const yesterday = plusDays(today, -1);
      const nowPeriod = (await call(owner, "GET", "/payroll")).period;
      if (yesterday < nowPeriod.start) await p.getByRole("button", { name: "Previous pay period" }).click();
      const anaCard = p.getByRole("article", { name: "Ana Lim" });
      await anaCard.waitFor({ timeout: 8000 }).catch(() => {});
      await anaCard.locator(".ph").click();
      await anaCard.getByText("Mat Pilates").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Payroll pays Ana for her finished class at her rate`, /SGD 40\.00 per class/.test(await anaCard.innerText().catch(() => "")) && /Mat Pilates/.test(await anaCard.innerText().catch(() => "")) && /SGD 40\.00/.test(await anaCard.locator("tbody").innerText().catch(() => "")), (await anaCard.innerText().catch(() => "")).slice(0, 400));
      const totalBefore = await p.getByLabel("Total pay").innerText();
      await anaCard.getByRole("button", { name: "+ Adjustment" }).click();
      await dialog.getByLabel("Amount").fill("25");
      await dialog.getByLabel("Reason").fill(`Workshop ${label}`);
      if (label === "desk") await shot("adjustment");
      await dialog.getByRole("button", { name: "Save adjustment" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await anaCard.getByText(`Workshop ${label}`).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: an adjustment adds to Ana's pay and the total`, /\+SGD 25\.00/.test(await anaCard.innerText().catch(() => "")) && (await p.getByLabel("Total pay").innerText()) !== totalBefore);
      await anaCard.getByRole("button", { name: `Remove Workshop ${label}` }).click();
      await anaCard.getByText(`Workshop ${label}`).waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: and can be removed`, (await anaCard.getByText(`Workshop ${label}`).count()) === 0 && (await p.getByLabel("Total pay").innerText()) === totalBefore);
      const [download] = await Promise.all([p.waitForEvent("download", { timeout: 8000 }).catch(() => null), p.getByRole("button", { name: "Export CSV" }).click()]);
      ok(`${label}: Export CSV downloads the period`, /^pay-\d{4}-\d{2}-\d{2}\.csv$/.test(download?.suggestedFilename() ?? ""), download?.suggestedFilename());
      if (label === "desk") {
        await p.getByRole("button", { name: "Mark as paid" }).click();
        // A period that isn't over yet asks first (on the page). On the first day of a period the
        // page shows the one that just ended, which doesn't need asking.
        if (yesterday >= nowPeriod.start) {
          await p.getByRole("alertdialog").waitFor({ timeout: 5000 }).catch(() => {});
          ok(`${label}: marking a period that isn't over as paid asks first`, /hasn't finished yet/.test(await p.getByRole("alertdialog").innerText().catch(() => "")));
        }
        await p.getByRole("alertdialog").getByRole("button", { name: "Yes, go ahead" }).click().catch(() => {});
        await p.getByText(/^Paid /).first().waitFor({ timeout: 8000 }).catch(() => {});
      }
      ok(`${label}: the period is marked as paid`, (await p.locator(".sumbar .tag.ok").count()) === 1 && (await p.getByRole("button", { name: "Mark as paid" }).count()) === 0);
      ok(`${label}: Payroll fits`, await noHScroll());
      if (label === "desk") await shot("payroll");
      await fetch(`${API}/v1/pay-rates/${rate.id}`, { method: "DELETE", headers: { authorization: `Bearer ${owner}`, "x-studio-id": orgId } });
      await call(owner, "PATCH", "/settings", { instructorsSeeOwnPay: true });

      // Reports: each tab, narrowing Classes, one instructor, the period, the CSV and the summary.
      await nav("Reports");
      await p.getByRole("heading", { name: "Reports", level: 1 }).waitFor();
      await p.locator(".rkpis .kpi").first().waitFor({ timeout: 10000 }).catch(() => {});
      ok(`${label}: Reports opens on the overview, with each number against the period before`, (await p.locator(".rkpis .kpi").count()) >= 3 && /Last 30 days, compared with the 30 days before/.test(await p.locator(".rper").innerText().catch(() => "")));
      await p.getByLabel("Period").selectOption("90");
      await p.getByText(/Last 90 days, compared with/).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the period can change`, /Last 90 days, compared with the 90 days before/.test(await p.locator(".rper").innerText().catch(() => "")));
      await p.getByRole("button", { name: "Sales", exact: true }).click();
      await p.getByRole("region", { name: "Where the money came from" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Sales shows money over time and where it came from`, (await p.locator(".cols .col").count()) >= 1 && /Packages and memberships/.test(await p.getByRole("region", { name: "Where the money came from" }).innerText().catch(() => "")) && /5-class pack/.test(await p.getByRole("region", { name: "Best-selling packages" }).innerText().catch(() => "")));
      if (label === "desk") await shot("reports-sales");
      await p.getByRole("button", { name: "Classes", exact: true }).click();
      await p.getByRole("region", { name: "When classes are busiest" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Classes shows how full each class was and when it's busiest`, (await p.locator(".heat td.on").count()) >= 1 && /Mat Pilates/.test(await p.getByRole("region", { name: "How full each class was" }).innerText().catch(() => "")));
      await p.getByLabel("Class", { exact: true }).selectOption({ label: "Reformer Flow" });
      await p.getByRole("region", { name: "How full each class was" }).getByText("Mat Pilates").waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: Classes can be narrowed to one class`, !/Mat Pilates/.test(await p.getByRole("region", { name: "How full each class was" }).innerText().catch(() => "x Mat Pilates")));
      if (label === "desk") await shot("reports-classes");
      await p.getByRole("button", { name: "Instructors", exact: true }).click();
      await p.getByRole("row", { name: "Open Ana Lim" }).waitFor({ timeout: 8000 }).catch(() => {});
      await p.getByRole("row", { name: "Open Ana Lim" }).click();
      await p.getByRole("heading", { name: "Ana Lim", level: 2 }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: one instructor in detail`, (await p.locator(".rkpis .kpi", { hasText: "Classes taught" }).count()) === 1 && (await p.getByRole("region", { name: "Their regulars" }).count()) === 1);
      await p.getByRole("button", { name: "‹ Everyone who teaches" }).click();
      await p.getByRole("button", { name: "Clients", exact: true }).click();
      await p.getByRole("region", { name: "Regulars you might be losing" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Clients shows who's coming back`, (await p.getByRole("region", { name: "Most visits" }).count()) === 1);
      await p.getByRole("button", { name: "Conversion", exact: true }).click();
      await p.getByRole("region", { name: "Leads by where they came from" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Conversion shows leads by source`, (await p.locator(".rkpis .kpi", { hasText: "New clients who bought a package" }).count()) === 1);
      const [rcsv] = await Promise.all([p.waitForEvent("download", { timeout: 8000 }).catch(() => null), p.getByRole("button", { name: "Download CSV" }).click()]);
      ok(`${label}: a report downloads as a CSV`, rcsv?.suggestedFilename() === "conversion-report.csv", rcsv?.suggestedFilename());
      const [popup] = await Promise.all([p.waitForEvent("popup", { timeout: 8000 }).catch(() => null), p.getByRole("button", { name: "Print summary" }).click()]);
      await popup?.getByText("Conversion report").first().waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: and opens as a summary to print`, /Conversion report/.test(await popup?.locator("body").innerText().catch(() => "") ?? ""));
      await popup?.close().catch(() => {});
      ok(`${label}: Reports fits`, await noHScroll());
      if (label === "desk") await shot("reports");

      // Fees: two late-cancellation fees (charged by the owner's late cancel); waive one, mark the other paid.
      await call(owner, "PATCH", "/settings", { lateCancelFeeEnabled: true, lateCancelFeeCents: 1500 });
      // This week and next (late in the week, this week alone may not have enough classes left).
      const twoWeeks = [...(await call(owner, "GET", `/calendar?view=week&date=${today}`)).sessions, ...(await call(owner, "GET", `/calendar?view=week&date=${plusDays(today, 7)}`)).sessions];
      const soon = twoWeeks.filter((x) => x.status === "scheduled" && Date.parse(x.startsAt) > Date.now() + 3600_000 && x.classType.name === "Reformer Flow").sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
      const feeFor = async (clientId, i) => {
        const b = await call(owner, "POST", "/bookings", { sessionId: soon[i].id, clientId, acknowledge: ["no_package", "late_booking", "late_cancel", "outside_booking_window", "client_double_booked"] });
        return call(owner, "POST", `/bookings/${b.id}/cancel`, { lateCancel: true, chargeLateFee: true, acknowledge: ["late_cancel", "fee_applies", "fee_not_final"] });
      };
      const off = label === "desk" ? 0 : 2;
      const f1 = await feeFor(extra.Zoe.id, off), f2 = await feeFor(extra.Leo.id, off + 1);
      ok(`${label}: setup: two late-cancellation fees`, (await call(owner, "GET", "/fees")).filter?.((f) => f.typeLabel === "Late-cancellation fee").length >= 2, JSON.stringify([f1, f2]).slice(0, 300));
      await nav("Fees");
      await p.getByRole("heading", { name: "Fees", level: 1 }).waitFor();
      const zoeFee = p.getByRole("row", { name: "Late-cancellation fee, Zoe Lee" }).first();
      await zoeFee.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Fees lists what's to collect, with the class`, /SGD 15\.00/.test(await zoeFee.innerText().catch(() => "")) && /Reformer Flow/.test(await zoeFee.innerText().catch(() => "")) && /to collect from/.test(await p.locator(".pagehead").innerText()));
      await zoeFee.getByRole("button", { name: "Waive…" }).click();
      await dialog.getByLabel("Reason").fill("Unwell");
      await dialog.getByRole("button", { name: "Waive fee" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".toast", { hasText: "Waived" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a fee is waived with a reason`, /Waived Zoe Lee's late-cancellation fee/.test(await p.locator(".toast").innerText().catch(() => "")));
      const leoFee = p.getByRole("row", { name: "Late-cancellation fee, Leo Ng" }).first();
      await leoFee.getByRole("button", { name: "Mark paid…" }).click();
      await dialog.getByLabel("How they paid").selectOption("cash");
      await dialog.getByRole("button", { name: "Mark paid" }).click();
      await p.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => p.getByRole("alertdialog").getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".toast", { hasText: "is paid" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and another marked paid`, /Leo Ng's late-cancellation fee is paid/.test(await p.locator(".toast").innerText().catch(() => "")));
      await p.getByRole("button", { name: "All", exact: true }).click();
      await p.getByText("Unwell").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: All shows waived (with why) and paid fees`, (await p.locator("tbody .tag", { hasText: "Waived" }).count()) >= 1 && (await p.locator("tbody .tag", { hasText: "Paid" }).count()) >= 1 && /Unwell/.test(await p.locator("tbody").innerText()));
      ok(`${label}: Fees fits`, await noHScroll());
      if (label === "desk") await shot("fees");
      await call(owner, "PATCH", "/settings", { lateCancelFeeEnabled: false });

      // Leads: add a walk-in, follow up, note, not interested, follow up again, erase.
      await nav("Leads");
      await p.getByRole("heading", { name: "Leads", level: 1 }).waitFor();
      const walkIn = `Wendy ${label === "desk" ? "Desk" : "Phone"}`;
      await p.getByRole("button", { name: "+ Add lead" }).click();
      await dialog.getByLabel("First name").fill(walkIn.split(" ")[0]);
      await dialog.getByLabel("Last name").fill(walkIn.split(" ")[1]);
      await dialog.getByLabel("Phone").fill("+65 9123 4500");
      await dialog.getByLabel("Note").fill("Walked in, asked about beginners");
      await dialog.getByRole("button", { name: "Add lead" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const lead = p.getByRole("row", { name: walkIn });
      await lead.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a walk-in is added to follow up`, /New/.test(await lead.innerText().catch(() => "")) && /Added by the studio/.test(await lead.innerText().catch(() => "")) && /wa\.me\/6591234500/.test(await lead.locator("a").first().getAttribute("href").catch(() => "") ?? ""));
      await lead.getByRole("button", { name: "Contacted" }).click();
      await lead.locator(".tag", { hasText: /contacted/i }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: marked as contacted`, /^contacted$/i.test((await lead.locator(".tag").innerText().catch(() => "")).trim()) && (await lead.getByRole("button", { name: "Contacted" }).count()) === 0, await lead.innerText().catch(() => ""));
      await lead.getByRole("button", { name: "Note" }).click();
      await dialog.getByLabel("Note").fill("Called back, coming Saturday");
      await dialog.getByRole("button", { name: "Save note" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await lead.getByText("Called back, coming Saturday").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a note is saved`, /Called back, coming Saturday/.test(await lead.innerText().catch(() => "")));
      await lead.getByRole("button", { name: "Not interested" }).click();
      await lead.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: not interested leaves the follow-up list`, (await lead.count()) === 0);
      await p.getByRole("button", { name: /^Not interested/ }).first().click();
      await lead.getByRole("button", { name: "Follow up again" }).click();
      await lead.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      await p.getByRole("button", { name: /^To follow up/ }).click();
      await lead.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and can come back to it`, (await lead.count()) === 1);
      ok(`${label}: Leads fits`, await noHScroll());
      if (label === "desk") await shot("leads");
      await lead.getByRole("button", { name: "Erase" }).click();
      await dialog.getByRole("button", { name: "Erase lead" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await lead.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: a lead can be erased`, (await lead.count()) === 0 && /is erased/.test(await p.locator(".toast").innerText().catch(() => "")));

      // Shop: a product with sizes and stock; Zoe orders one to pay at the desk; it's paid and handed over under Pickups.
      const PNG = { name: "photo.png", mimeType: "image/png", buffer: Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4000000000049454e44ae426082", "hex") };
      await nav("Shop");
      await p.getByRole("heading", { name: "Shop", level: 1 }).waitFor();
      const tee = `Studio tee ${label}`;
      await p.getByRole("button", { name: "+ New product" }).click();
      await dialog.getByLabel("Name").fill(tee);
      await dialog.getByLabel("Price").fill("35");
      await dialog.getByLabel("Category").fill("Apparel");
      await dialog.locator('input[type="file"]').setInputFiles(PNG);
      await dialog.locator("img.pkphoto").waitFor({ timeout: 8000 }).catch(() => {});
      await dialog.getByRole("checkbox", { name: /comes in sizes or colours/ }).check();
      await dialog.getByLabel("Option 1 stock").fill("2");
      await dialog.getByLabel("Option 2 stock").fill("3");
      await dialog.getByLabel("Option 3 stock").fill("0");
      if (label === "desk") await shot("product-form");
      await dialog.getByRole("button", { name: "Add product" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const teeCard = p.getByRole("article", { name: tee });
      await teeCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a product with a photo, sizes and stock is in the shop`, /On sale/i.test(await teeCard.innerText().catch(() => "")) && /S: 2 · M: 3 · L: 0/.test(await teeCard.innerText().catch(() => "")) && (await teeCard.locator("img.prodphoto").count()) === 1);
      await teeCard.locator("img.prodphoto").evaluate((img) => img.complete || new Promise((r) => { img.onload = img.onerror = r; })).catch(() => {});
      ok(`${label}: the product photo loads`, (await teeCard.locator("img.prodphoto").evaluate((img) => img.naturalWidth).catch(() => 0)) > 0);
      const teeId = (await call(owner, "GET", "/shop/products")).products.find((x) => x.name === tee)?.id;
      const teeOrder = await call(await signIn("zoe@client.test"), "POST", "/shop/checkout", { items: [{ productId: teeId, option: "M", quantity: 1 }], useCredit: false, payWith: "desk" });
      ok(`${label}: setup: Zoe orders a tee to pay at the desk`, !!teeOrder.order?.id || !!teeOrder.id, JSON.stringify(teeOrder).slice(0, 200));
      await p.reload();
      await teeCard.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the order holds the stock`, /M: 2/.test(await teeCard.innerText().catch(() => "")));
      if (label === "desk") await shot("shop");
      await nav("Pickups");
      await p.getByRole("heading", { name: "Pickups", level: 1 }).waitFor();
      const zoeOrder = p.getByRole("region", { name: "Shop orders" }).locator(".reqrow", { hasText: tee });
      await zoeOrder.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Pickups lists Zoe's order, with what's to pay`, /Zoe Lee/.test(await zoeOrder.innerText().catch(() => "")) && /\(M\)/.test(await zoeOrder.innerText().catch(() => "")) && /SGD 35\.00 to pay/i.test(await zoeOrder.innerText().catch(() => "")));
      await zoeOrder.getByRole("button", { name: "Take payment…" }).click();
      await dialog.getByLabel("How they're paying").selectOption("card");
      if (label === "desk") await shot("pickup-pay");
      await dialog.getByRole("button", { name: "Paid, hand over" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await zoeOrder.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: paid and handed over`, (await zoeOrder.count()) === 0 && /Paid and handed over to Zoe Lee/.test(await p.locator(".toast").innerText().catch(() => "")));
      await p.getByRole("button", { name: "Handed over" }).click();
      await zoeOrder.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and listed as handed over`, /Collected/i.test(await zoeOrder.innerText().catch(() => "")));
      ok(`${label}: Pickups fits`, await noHScroll());
      // Gift cards: a design, amounts, then on sale.
      await nav("Shop");
      await p.getByRole("button", { name: "Gift cards" }).click();
      await p.getByLabel("Sell gift cards").waitFor({ timeout: 8000 }).catch(() => {});
      if (!(await p.getByRole("region", { name: "Designs" }).locator("figure").count())) {
        await p.getByLabel("New design name").fill("Birthday");
        await p.getByRole("region", { name: "Designs" }).locator('input[type="file"]').setInputFiles(PNG);
        await p.getByRole("region", { name: "Designs" }).locator("figure").first().waitFor({ timeout: 8000 }).catch(() => {});
      }
      ok(`${label}: a gift card design is added`, (await p.getByRole("region", { name: "Designs" }).locator("figure", { hasText: "Birthday" }).count()) === 1);
      await p.getByRole("region", { name: "Designs" }).locator("img").first().evaluate((img) => img.complete || new Promise((r) => { img.onload = img.onerror = r; })).catch(() => {});
      ok(`${label}: the design's picture loads`, (await p.getByRole("region", { name: "Designs" }).locator("img").first().evaluate((img) => img.naturalWidth).catch(() => 0)) > 0);
      await p.getByLabel("Amounts").fill("50, 100");
      await p.getByRole("region", { name: "Gift cards", exact: true }).getByRole("button", { name: "Save" }).click();
      await p.locator(".toast", { hasText: "Gift card settings saved" }).waitFor({ timeout: 5000 }).catch(() => {});
      if (!(await p.getByLabel("Sell gift cards").isChecked())) await p.getByLabel("Sell gift cards").click();
      await p.locator(".toast", { hasText: /Gift cards are on sale|Add at least/ }).waitFor({ timeout: 5000 }).catch(() => {});
      await p.waitForFunction(() => document.querySelector('input[aria-label="Sell gift cards"]')?.checked === true, null, { timeout: 5000 }).catch(() => {});
      { const g = await call(owner, "GET", "/gift-cards/settings");
        ok(`${label}: gift cards go on sale with the amounts set`, await p.getByLabel("Sell gift cards").isChecked() && g.giftCardsEnabled === true && g.giftCardAmounts?.join() === "5000,10000", `${JSON.stringify({ on: g.giftCardsEnabled, a: g.giftCardAmounts })} ${await p.locator(".toast").innerText().catch(() => "")}`); }
      ok(`${label}: Shop fits`, await noHScroll());
      if (label === "desk") await shot("gift-cards");

      // Inbox: reply to Mei (written in an hour ago: free); Raj wrote two days ago, so only a template (asks first).
      await nav("Inbox");
      await p.getByRole("heading", { name: "Inbox", level: 1 }).waitFor();
      await p.getByRole("button", { name: "All", exact: true }).click();
      const meiRow = p.getByRole("button", { name: /^Mei Chan/ });
      await meiRow.waitFor({ timeout: 8000 }).catch(() => {});
      // Raj's is closed after the desktop run, so it only shows once the "All" list is in.
      await p.getByRole("button", { name: /^Raj Kumar/ }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the inbox lists WhatsApp conversations${label === "desk" ? ", with unread messages" : ""}`, (await meiRow.count()) === 1 && (label !== "desk" || /1 unread/.test(await meiRow.getAttribute("aria-label") ?? "")) && (await p.getByRole("button", { name: /^Raj Kumar/ }).count()) === 1);
      await meiRow.click();
      const thread = p.getByRole("region", { name: "Conversation with Mei Chan" });
      await thread.getByText("Do you have beginner classes on Saturday?").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a conversation shows their messages and that replying is free for now`, /Free to reply until/.test(await thread.innerText().catch(() => "")));
      const replyText = `Yes! Beginners Reformer at 10am (${label})`;
      await thread.getByLabel("Reply").fill(replyText);
      await thread.getByRole("button", { name: "Send", exact: true }).click();
      await thread.locator(".bub.out", { hasText: replyText }).waitFor({ timeout: 8000 }).catch(() => {});
      // (On a phone the list is hidden while reading, so look the row up without the accessibility tree.)
      ok(`${label}: a reply is sent`, (await thread.locator(".bub.out", { hasText: replyText }).count()) === 1 && /Sent/.test(await thread.locator(".bub.out", { hasText: replyText }).innerText().catch(() => "")) && !/unread/.test(await p.locator(".ibx-row", { hasText: "Mei Chan" }).getAttribute("aria-label") ?? ""));
      if (label === "desk") await shot("inbox");
      if (label === "phone") await thread.getByRole("button", { name: "Back to conversations" }).click();
      await p.getByRole("button", { name: /^Raj Kumar/ }).click();
      const raj = p.getByRole("region", { name: "Conversation with Raj Kumar" });
      await raj.getByText("Reply window closed").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: after 24 hours, only a template can be sent`, (await raj.getByLabel("Reply").count()) === 0 && /more than 24 hours/.test(await raj.innerText().catch(() => "")));
      await raj.getByRole("button", { name: "Send a template…" }).click();
      await dialog.getByLabel("Blank 1").fill("Raj");
      await dialog.getByLabel("Blank 2").fill("Mat Pilates on Monday");
      ok(`${label}: the template shows what they'll get`, /Hi Raj, see you at Mat Pilates on Monday!/.test(await dialog.innerText()));
      await dialog.getByRole("button", { name: "Send", exact: true }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: it asks first, saying what Meta charges`, /Meta charges for this service message/.test(await dialog.getByRole("alertdialog").innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Yes, go ahead" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await raj.locator(".bub.out", { hasText: "Mat Pilates on Monday" }).first().waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the template is sent`, (await raj.locator(".bub.out", { hasText: "Mat Pilates on Monday" }).count()) >= 1);
      await raj.getByLabel("Assigned to").selectOption({ label: "Me" });
      await p.locator(".toast", { hasText: "Assigned to you" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: assigned to me`, (await raj.getByLabel("Assigned to").inputValue()) !== "");
      const closeBtn = raj.getByRole("button", { name: /^(Close|Reopen)$/ });
      const was = await closeBtn.innerText();
      await closeBtn.click();
      await raj.getByRole("button", { name: was === "Close" ? "Reopen" : "Close" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: closed and reopened`, (await raj.getByRole("button", { name: was === "Close" ? "Reopen" : "Close" }).count()) === 1);
      ok(`${label}: Inbox fits`, await noHScroll());
      if (label === "desk") {
        await p.getByRole("button", { name: "Templates" }).click();
        await p.getByRole("region", { name: "WhatsApp templates" }).getByText("class_reminder").waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: Templates lists the approved templates`, /Hi \{\{1\}\}, see you at \{\{2\}\}!/.test(await p.getByRole("region", { name: "WhatsApp templates" }).innerText().catch(() => "")));
        await p.getByRole("button", { name: "Settings" }).click();
        await p.getByRole("region", { name: "WhatsApp" }).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: Settings shows how Meta is paid and that WhatsApp is connected`, /Pay Meta directly/.test(await p.getByRole("region", { name: "How Meta is paid" }).innerText().catch(() => "")) && /Connected/.test(await p.getByRole("region", { name: "WhatsApp" }).innerText().catch(() => "")) && /\+65 6123 4567/.test(await p.getByRole("region", { name: "WhatsApp" }).innerText().catch(() => "")));
        await p.getByRole("region", { name: "WhatsApp" }).getByRole("button", { name: "Disconnect…" }).click();
        ok(`${label}: disconnecting WhatsApp asks first`, /stop coming in here/.test(await p.getByRole("alertdialog", { name: "Disconnect WhatsApp?" }).innerText().catch(() => "")));
        await shot("inbox-settings");
        await p.getByRole("button", { name: "Keep it" }).click();
        ok(`${label}: and keeping it changes nothing`, /Connected/.test(await p.getByRole("region", { name: "WhatsApp" }).innerText().catch(() => "")) && (await p.getByRole("alertdialog").count()) === 0);
      }
      // Tell clients: studio news as an important notice with a push; it's listed, fixed and taken down. Offers can't be notices.
      await nav("Tell clients");
      await p.getByRole("heading", { name: "Tell clients", level: 1 }).waitFor();
      // Write it for me: a sentence becomes a title and message to check (the test server's stand-in writer).
      const writer = p.getByRole("region", { name: "Write it for me" });
      await writer.getByLabel("What's it about?").fill("lift broken today, use the stairs");
      await writer.getByRole("button", { name: "Write a draft" }).click();
      await p.waitForFunction(() => (document.querySelector('[aria-label="Title"]')?.value ?? "") === "Lift out of order today", null, { timeout: 8000 }).catch(() => {});
      ok(`${label}: Write it for me fills in the title and message to check`, (await p.getByLabel("Title").inputValue()) === "Lift out of order today" && /stairs by reception/.test(await p.getByLabel("Message", { exact: true }).inputValue()) && /AI credits? left/.test(await writer.innerText()), await writer.innerText());
      // Change it for free: the change is offered as a suggestion (the boxes aren't empty), and versions can be switched back.
      await p.getByRole("group", { name: "Change the draft" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a draft comes with 3 free changes`, /3 free changes left/.test(await p.getByRole("group", { name: "Change the draft" }).innerText().catch(() => "")));
      await p.getByRole("group", { name: "Quick changes" }).getByRole("button", { name: "Friendlier" }).click();
      const sug = p.getByRole("group", { name: "Suggested version" });
      await sug.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a change is offered as a suggestion, without overwriting the boxes`, /Friendlier/.test(await sug.innerText().catch(() => "")) && /2 free changes left/.test(await p.getByRole("group", { name: "Change the draft" }).innerText().catch(() => "")));
      if (label === "desk") await shot("tell-writer");
      await sug.getByRole("button", { name: "Use this" }).click();
      ok(`${label}: and the versions can be switched back for free`, (await p.getByRole("group", { name: "Versions" }).getByRole("button").count()) >= 2);
      // A misclick away doesn't lose the draft (or its credit): it's kept for 10 minutes.
      const draftTitle = await p.getByLabel("Title").inputValue();
      await p.getByRole("tablist", { name: "Communication" }).getByRole("tab", { name: "Inbox" }).click();
      await p.getByRole("heading", { name: "Inbox", level: 1 }).waitFor();
      await p.getByRole("tablist", { name: "Communication" }).getByRole("tab", { name: "Tell clients" }).click();
      await p.getByRole("heading", { name: "Tell clients", level: 1 }).waitFor();
      const kept = await p.locator(".keptnote").innerText().catch(() => "");
      ok(`${label}: after clicking away, the draft is back, with its versions and free changes`, /Your draft from .* is back/.test(kept) && (await p.getByLabel("Title").inputValue()) === draftTitle && (await p.getByRole("group", { name: "Versions" }).getByRole("button").count()) >= 2 && /2 free changes left/.test(await p.getByRole("group", { name: "Change the draft" }).innerText().catch(() => "")), kept);
      const newsTitle = `Lift out of order ${label}`;
      await p.getByLabel("Title").fill(newsTitle);
      await p.getByLabel("Message", { exact: true }).fill("Please use the stairs by reception today.");
      await p.getByRole("checkbox", { name: /Push notification/ }).check();
      await p.getByRole("checkbox", { name: /Important/ }).check();
      const look = p.getByRole("region", { name: "How it looks" });
      ok(`${label}: Tell clients shows how it looks`, (await look.locator(".annbar.important", { hasText: newsTitle }).count()) === 1 && (await look.locator(".tcpush", { hasText: newsTitle }).count()) === 1);
      await p.getByRole("button", { name: "An offer" }).click();
      ok(`${label}: an offer can't be a notice`, await p.getByRole("checkbox", { name: /Notice in the app/ }).isDisabled() && /Offers can't be notices/.test(await p.getByRole("group", { name: "Where" }).innerText()));
      await p.getByRole("button", { name: "Studio news" }).click();
      // Shows until a date and time chosen: tomorrow at 6pm.
      await p.getByLabel("How long it shows").selectOption("custom");
      const untilLocal = `${plusDays(today, 1)}T18:00`;
      await p.getByLabel("Shows until").fill(untilLocal);
      if (label === "desk") await shot("tell");
      await p.getByRole("button", { name: "Send", exact: true }).click();
      const tellAsk = p.getByRole("alertdialog");
      await tellAsk.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: it asks once, with the numbers`, /an important notice in the app for \d+ (person|people), a push notification to \d+ (person|people)/.test(await tellAsk.innerText().catch(() => "")), await tellAsk.innerText().catch(() => ""));
      await tellAsk.getByRole("button", { name: "Yes, go ahead" }).click();
      const toldRow = p.getByRole("region", { name: "What clients have been told" }).locator(".tchist", { hasText: newsTitle });
      await toldRow.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: it's sent and listed as showing`, /Important notice, push to \d+/.test(await toldRow.innerText().catch(() => "")) && /showing until/.test(await toldRow.innerText().catch(() => "")) && (await p.getByLabel("Title").inputValue()) === "");
      const notes = await call(owner, "GET", "/announcements");
      ok(`${label}: the notice is in the app for clients`, notes.some((a) => a.title === newsTitle && a.importance === "important" && a.state === "showing"));
      // The time is read in the browser's own time zone, as the person typing it means it.
      const untilMs = await p.evaluate((u) => new Date(u).getTime(), untilLocal);
      ok(`${label}: it shows until the date and time chosen`, notes.some((a) => a.title === newsTitle && Math.abs(Date.parse(a.endsAt) - untilMs) < 60_000), JSON.stringify(notes.find((a) => a.title === newsTitle)?.endsAt));
      const allN = p.getByRole("region", { name: "All notices" });
      ok(`${label}: All notices lists it under Showing now`, (await allN.getByRole("group", { name: "Showing now" }).locator(".noticerow", { hasText: newsTitle }).count()) === 1);
      await toldRow.getByRole("button", { name: "Edit" }).click();
      await dialog.getByLabel("Notice message").fill("Please use the stairs by reception until 6pm.");
      await dialog.getByRole("button", { name: "Save" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: a notice can be fixed`, (await call(owner, "GET", "/announcements")).some((a) => a.title === newsTitle && /until 6pm/.test(a.message)));
      await toldRow.getByRole("button", { name: "Take down" }).click();
      await p.locator(".toast", { hasText: "taken down" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: and taken down`, (await call(owner, "GET", "/announcements")).some((a) => a.title === newsTitle && a.state === "ended") && /ended/.test(await toldRow.innerText().catch(() => "")));
      await allN.getByRole("group", { name: "Ended recently" }).locator(".noticerow", { hasText: newsTitle }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: and then under Ended recently, saying when it was taken down`, /taken down/.test(await allN.getByRole("group", { name: "Ended recently" }).locator(".noticerow", { hasText: newsTitle }).innerText().catch(() => "")));
      // Banners can go to people who come to one location.
      await p.getByLabel("Who").selectOption("location");
      ok(`${label}: a banner can go to people who come to one location`, await p.getByRole("checkbox", { name: /Banner/ }).isEnabled());
      await p.getByLabel("Who").selectOption("everyone");
      // News that reads like a promotion, by push: it asks first, and saying No sends nothing.
      await p.getByLabel("Title").fill(`Gift cards at 10% off ${label}`);
      await p.getByLabel("Message", { exact: true }).fill("Get a $100 gift card for just $90 this week.");
      await p.getByRole("checkbox", { name: /Notice in the app/ }).uncheck();
      await p.getByRole("checkbox", { name: /Push notification/ }).check();
      await p.getByRole("button", { name: "Send", exact: true }).click();
      const promoAsk = p.getByRole("alertdialog");
      await promoAsk.waitFor({ timeout: 5000 }).catch(() => {});
      const promoText = await promoAsk.innerText().catch(() => "");
      ok(`${label}: news that reads like an offer asks first`, /This looks like an offer/.test(promoText) && /including people who said no to marketing/.test(promoText) && /choose “An offer” instead/.test(promoText), promoText);
      if (label === "desk") await shot("tell-looks-like-offer");
      await promoAsk.getByRole("button", { name: "No" }).click();
      ok(`${label}: and saying No sends nothing`, !(await call(owner, "GET", "/tell-clients")).items.some((i) => i.title === `Gift cards at 10% off ${label}`) && (await p.getByLabel("Title").inputValue()).startsWith("Gift cards"));
      ok(`${label}: Tell clients fits`, await noHScroll());

      // Marketing: segments, banners, loyalty, referrals.
      await nav("Marketing");
      await p.getByRole("heading", { name: "Marketing", level: 1 }).waitFor();
      // Journeys: a ready-made one goes live, Zoe is added and shows as in progress, then it's paused.
      const recipeCard = p.getByRole("region", { name: "Journeys" }).locator(".mcard").filter({ has: p.getByRole("button", { name: "Use this" }) }).first();
      await recipeCard.waitFor({ timeout: 8000 });
      const recipeName = (await recipeCard.locator("b").innerText()).trim();
      await recipeCard.getByRole("button", { name: "Use this" }).click();
      const jed = p.getByRole("region", { name: "Journey editor" });
      await jed.waitFor({ timeout: 8000 });
      ok(`${label}: a ready-made journey opens as a draft with its steps`, (await jed.getByLabel("Journey name").inputValue()) === recipeName && (await jed.getByRole("group", { name: /^Step 1:/ }).count()) === 1 && /Draft/.test(await jed.locator(".emhead").innerText()));
      if (label === "desk") await shot("journey-editor");
      await jed.getByRole("button", { name: "Put live…" }).click();
      const jAsk = jed.getByRole("alertdialog");
      await jAsk.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: putting it live asks first, saying what will happen`, /will start running/.test(await jAsk.innerText().catch(() => "")));
      await jAsk.getByRole("button", { name: "Yes, go ahead" }).click();
      await jed.locator(".emhead .tag", { hasText: "Live" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: and it's live`, (await call(owner, "GET", "/journeys")).some((x) => x.name === recipeName && x.status === "live"));
      await jed.getByRole("button", { name: "Add someone" }).click();
      await dialog.getByLabel("Find a client").fill("zoe");
      await dialog.locator(".pickrow", { hasText: "Zoe Lee" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await jed.getByRole("button", { name: "Who's in it" }).click();
      await dialog.getByText("Zoe Lee").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Zoe is added by hand and shows as in progress`, (await dialog.getByText("Zoe Lee").count()) >= 1);
      await dialog.getByRole("button", { name: "Close" }).click();
      await jed.getByRole("button", { name: "Pause" }).click();
      await jed.locator(".emhead .tag", { hasText: "Paused" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a journey can be paused`, (await call(owner, "GET", "/journeys")).some((x) => x.name === recipeName && x.status === "paused"));
      await jed.getByRole("button", { name: "← Journeys" }).click();
      // A blank journey: hasn't come for 30 days, wait, then a check whose Yes side sends a push.
      const jName = `Win back ${label}`;
      await p.getByRole("button", { name: "+ New journey" }).click();
      await jed.waitFor({ timeout: 8000 });
      await jed.getByLabel("Journey name").fill(jName);
      await jed.getByLabel("Starts when they").selectOption("inactive");
      await jed.getByLabel("Trigger days").fill("30");
      await jed.getByLabel("Step to add", { exact: true }).selectOption("check");
      await jed.getByRole("button", { name: "+ Add step" }).first().click();
      await jed.getByLabel("Step 2 check", { exact: true }).selectOption("hasActivePackage");
      await jed.getByLabel("Step to add (2Y)").selectOption("send_push");
      await jed.getByRole("group", { name: "Step 2 Yes" }).getByRole("button", { name: "+ Add step" }).click();
      await jed.getByLabel("Step 2Y.1 push title").fill("We miss you");
      await jed.getByLabel("Step 2Y.1 push message").fill("Your package is waiting. Book a class this week?");
      if (label === "desk") await shot("journey-branch");
      await jed.getByRole("button", { name: "Save", exact: true }).click();
      await p.locator(".toast", { hasText: "Saved." }).waitFor({ timeout: 8000 }).catch(() => {});
      const jSaved = (await call(owner, "GET", "/journeys")).find((x) => x.name === jName);
      const chk = jSaved?.definition.steps[1];
      ok(`${label}: a blank journey with a yes/no check is saved`, jSaved?.definition.trigger.type === "inactive" && jSaved.definition.trigger.days === 30 && chk?.type === "check" && chk.rule.field === "hasActivePackage" && chk.yes[0]?.type === "send_push" && chk.yes[0].title === "We miss you", JSON.stringify(jSaved?.definition));
      await jed.getByRole("button", { name: "Delete…" }).click();
      await jed.getByRole("button", { name: "Delete journey" }).click();
      await p.getByRole("region", { name: "Journeys" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a draft journey is deleted after asking`, !(await call(owner, "GET", "/journeys")).some((x) => x.name === jName));
      ok(`${label}: Journeys fits`, await noHScroll());
      // Emails: a blank email with a button, live preview, saved, and a test copy sent to me.
      await p.getByRole("button", { name: "Emails", exact: true }).click();
      const emName = `Winter newsletter ${label}`, emSubject = `Winter at the studio ${label}`;
      await p.getByRole("button", { name: "+ New email" }).click();
      await dialog.getByRole("listitem").filter({ hasText: "A blank email" }).click();
      const designer = p.getByRole("region", { name: "Email designer" });
      await designer.waitFor({ timeout: 8000 });
      await designer.getByLabel("Email name").fill(emName);
      await designer.getByLabel("Subject line").fill(emSubject);
      await designer.getByLabel("Block 2 text").fill("Hi {{first_name}}, here's what's on this winter.");
      await designer.getByLabel("Block to add").selectOption("button");
      await designer.getByRole("button", { name: "+ Add", exact: true }).click();
      await designer.getByLabel("Block 3 button label").fill("See the timetable");
      await designer.getByLabel("Block 3 button link").fill("https://harbour.example.com/timetable");
      await p.waitForFunction((t) => (document.querySelector('iframe[title="Email preview"]')?.getAttribute("srcdoc") ?? "").includes(t), "See the timetable", { timeout: 8000 }).catch(() => {});
      const srcdoc = await p.locator('iframe[title="Email preview"]').getAttribute("srcdoc").catch(() => "");
      ok(`${label}: the email preview is filled in as clients will see it`, (srcdoc ?? "").includes("Hi Chloe") && (srcdoc ?? "").includes("See the timetable") && /unsubscribe/i.test(srcdoc ?? "") && (await designer.locator(".eminbox").innerText()).includes(emSubject));
      if (label === "desk") await shot("email-designer");
      await designer.getByRole("button", { name: "Save", exact: true }).click();
      await p.locator(".toast", { hasText: "Saved." }).waitFor({ timeout: 8000 }).catch(() => {});
      const emails = await call(owner, "GET", "/emails");
      const em = emails.find((e) => e.name === emName);
      ok(`${label}: the email is saved`, !!em && em.subject === emSubject && em.purpose === "marketing");
      await designer.getByRole("button", { name: "Send me a test" }).click();
      await p.locator(".toast", { hasText: "test copy is on its way" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a test copy is sent to me`, (await p.locator(".toast").innerText().catch(() => "")).includes("test copy is on its way"));
      await designer.getByRole("button", { name: "← Emails" }).click();
      await p.getByRole("button", { name: `Open ${emName}` }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: it's listed with the other emails`, (await p.getByRole("button", { name: `Open ${emName}` }).count()) === 1);
      if (label === "desk") await shot("emails");
      // Campaigns: Zoe agrees to marketing emails; the campaign asks first with the numbers, then sends.
      await call(await signIn("zoe@client.test"), "PATCH", "/me/marketing", { marketingEmail: true });
      await p.getByRole("button", { name: "Campaigns", exact: true }).click();
      const cpName = `Winter send ${label}`;
      await p.getByRole("button", { name: "+ New campaign" }).click();
      await dialog.getByLabel("Campaign name").fill(cpName);
      await dialog.getByLabel("Email", { exact: true }).selectOption({ label: emName });
      await dialog.getByRole("button", { name: "Save and send…" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const cpAsk = p.getByRole("region", { name: "Campaigns" }).getByRole("alertdialog");
      await cpAsk.waitFor({ timeout: 8000 }).catch(() => {});
      const cpText = await cpAsk.innerText().catch(() => "");
      ok(`${label}: sending asks first, with how many get it and how many are skipped`, new RegExp(`Send “${emSubject}” to \\d+ (person|people) now\\?`).test(cpText) && /haven't agreed to marketing emails/.test(cpText), cpText);
      if (label === "desk") await shot("campaign-send");
      await cpAsk.getByRole("button", { name: "Yes, go ahead" }).click();
      const cpRow = p.getByRole("row", { name: cpName });
      await cpRow.getByText("Sent", { exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
      const cp = (await call(owner, "GET", "/campaigns")).find((x) => x.name === cpName);
      ok(`${label}: the campaign is sent to people who agreed`, cp?.status === "sent" && cp.recipients >= 1 && cp.skipped >= 1 && /Sent/.test(await cpRow.innerText().catch(() => "")), JSON.stringify(cp));
      // A scheduled one can be cancelled, and any can be removed after asking.
      const laterName = `Next week ${label}`;
      await p.getByRole("button", { name: "+ New campaign" }).click();
      await dialog.getByLabel("Campaign name").fill(laterName);
      await dialog.getByLabel("Email", { exact: true }).selectOption({ label: emName });
      await dialog.getByRole("button", { name: "At a set time" }).click();
      await dialog.getByLabel("Send at").fill(new Date(Date.now() + 7 * 86400000 - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16));
      await dialog.getByRole("button", { name: "Save and schedule…" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await cpAsk.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: scheduling asks first too`, /^Schedule/m.test((await cpAsk.innerText().catch(() => "")).split("\n").slice(1).join("\n")) || /Schedule “/.test(await cpAsk.innerText().catch(() => "")));
      await cpAsk.getByRole("button", { name: "Yes, go ahead" }).click();
      const laterRow = p.getByRole("row", { name: laterName });
      await laterRow.getByText("Scheduled", { exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: and it's scheduled`, (await call(owner, "GET", "/campaigns")).some((x) => x.name === laterName && x.status === "scheduled"));
      await laterRow.getByRole("button", { name: "Cancel", exact: true }).click();
      await laterRow.getByText("Cancelled", { exact: true }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a scheduled campaign can be cancelled`, (await call(owner, "GET", "/campaigns")).some((x) => x.name === laterName && x.status === "cancelled"));
      await laterRow.getByRole("button", { name: "Remove…" }).click();
      await laterRow.getByRole("button", { name: "Remove campaign" }).click();
      await laterRow.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: and removed after asking`, !(await call(owner, "GET", "/campaigns")).some((x) => x.name === laterName));
      ok(`${label}: Campaigns fits`, await noHScroll());
      await p.getByRole("button", { name: "Segments", exact: true }).click();
      // Segments: a rule with a live count, saved, then deleted after asking.
      const segName = `Came at least once ${label}`;
      await p.getByRole("button", { name: "+ New segment" }).click();
      await dialog.getByLabel("Segment name").fill(segName);
      await dialog.getByRole("button", { name: "+ Add a filter" }).click();
      await dialog.getByLabel("Filter 1", { exact: true }).selectOption("classesAttended");
      await dialog.getByLabel("Filter 1 value").fill("1");
      await dialog.locator(".segcount b").waitFor({ timeout: 8000 }).catch(() => {});
      const segPreview = await dialog.locator(".segcount").innerText().catch(() => "");
      ok(`${label}: a segment shows a live count as you build it`, /^\d+ of \d+ clients$/.test(segPreview.trim()) && /Classes attended/i.test(await dialog.locator(".preview-terms").innerText().catch(() => "")), segPreview);
      if (label === "desk") await shot("segment-form");
      await dialog.getByRole("button", { name: "Add segment" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const segCard = p.getByRole("region", { name: "Segments" }).locator(".mcard", { hasText: segName });
      await segCard.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: the segment is saved with its count and rules`, /\d+\s*clients?/.test(await segCard.innerText().catch(() => "")) && /Classes attended/i.test(await segCard.innerText().catch(() => "")));
      if (label === "desk") await shot("segments");
      await segCard.getByRole("button", { name: "Delete…" }).click();
      await segCard.getByRole("alertdialog").getByRole("button", { name: "Delete segment" }).click();
      await segCard.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: a segment is deleted after asking`, !(await call(owner, "GET", "/segments")).some((x) => x.name === segName));
      // Banners: a picture for people who come to one location; paused; deleted.
      await p.getByRole("button", { name: "Banners", exact: true }).click();
      await p.getByRole("button", { name: "+ New banner" }).click();
      await dialog.locator('input[type="file"]').setInputFiles(PNG);
      await dialog.getByAltText("The banner picture").waitFor({ timeout: 8000 }).catch(() => {});
      const banTitle = `Keppel open day ${label}`;
      await dialog.getByLabel("Banner title").fill(banTitle);
      await dialog.getByLabel("Who sees it").selectOption("location");
      await dialog.getByRole("button", { name: "Add banner" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const banRow = p.locator(".banrow", { hasText: banTitle });
      await banRow.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a banner is added for people who come to one location`, /Showing/.test(await banRow.innerText().catch(() => "")) && /People who come to Keppel Bay/.test(await banRow.innerText().catch(() => "")));
      if (label === "desk") await shot("banners");
      await banRow.getByRole("button", { name: "Pause" }).click();
      await banRow.getByRole("button", { name: "Resume" }).waitFor({ timeout: 10000 }).catch(() => {});
      ok(`${label}: a banner can be paused`, /Paused/.test(await banRow.innerText().catch(() => "")));
      await banRow.getByRole("button", { name: "Delete…" }).click();
      await banRow.getByRole("button", { name: "Delete banner" }).click();
      await banRow.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: and deleted after asking`, !(await call(owner, "GET", "/banners")).some((x) => x.title === banTitle));
      // Loyalty: on, a reward, and points given by hand.
      await p.getByRole("button", { name: "Loyalty", exact: true }).click();
      const loyOn = p.getByLabel("Loyalty on");
      await loyOn.waitFor({ timeout: 8000 });
      if (!(await loyOn.isChecked())) { await loyOn.click(); await p.waitForFunction(() => document.querySelector('[aria-label="Loyalty on"]')?.checked, null, { timeout: 8000 }).catch(() => {}); }
      ok(`${label}: loyalty is switched on`, (await call(owner, "GET", "/loyalty/settings")).loyaltyEnabled === true);
      const pt = label === "desk" ? ["Petal", "Petals"] : ["Star", "Stars"];
      await p.getByLabel("Point name", { exact: true }).fill(pt[0]);
      await p.getByLabel("Point name, plural").fill(pt[1]);
      await p.getByRole("region", { name: "Loyalty settings" }).getByRole("button", { name: "Save" }).click();
      await p.locator(".toast", { hasText: "Loyalty settings saved" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: points can be renamed`, (await call(owner, "GET", "/loyalty/settings")).loyaltyNamePlural === pt[1]);
      const rewardName = `Free class ${label}`;
      await p.getByRole("button", { name: "+ New reward" }).click();
      await dialog.getByLabel("Reward name").fill(rewardName);
      await dialog.getByLabel("Cost in points").fill("100");
      await dialog.getByRole("button", { name: "Add reward" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const rewardRow = p.getByRole("region", { name: "Rewards" }).locator(".reqrow", { hasText: rewardName });
      await rewardRow.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a reward is added`, new RegExp(`100 ${pt[1]}`).test(await rewardRow.innerText().catch(() => "")) && /1 free class/.test(await rewardRow.innerText().catch(() => "")));
      if (label === "desk") await shot("loyalty");
      const before = (await call(owner, "GET", `/clients/${extra.Zoe.id}/loyalty`)).balance ?? 0;
      await p.getByRole("button", { name: `Give or take ${pt[1].toLowerCase()}` }).click();
      await dialog.getByLabel("Find a client").fill("zoe");
      await dialog.locator(".pickrow", { hasText: "Zoe Lee" }).click();
      await dialog.getByLabel("Points", { exact: true }).fill("50");
      await dialog.getByLabel("Reason").fill("Sorry about the cancelled class");
      await dialog.getByRole("button", { name: `Give 50 ${pt[1].toLowerCase()}` }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const after = (await call(owner, "GET", `/clients/${extra.Zoe.id}/loyalty`)).balance ?? 0;
      ok(`${label}: points are given by hand`, after - before === 50, `${before} -> ${after}`);
      // Referrals: on, qualify after two classes.
      await p.getByRole("button", { name: "Referrals", exact: true }).click();
      const refOn = p.getByLabel("Referrals on");
      await refOn.waitFor({ timeout: 8000 });
      if (!(await refOn.isChecked())) { await refOn.click(); await p.waitForFunction(() => document.querySelector('[aria-label="Referrals on"]')?.checked, null, { timeout: 8000 }).catch(() => {}); }
      await p.getByLabel("The friend qualifies when they").selectOption("classes_attended");
      await p.getByLabel("Qualifying classes").fill("2");
      ok(`${label}: referral settings read back before saving`, /When a friend attends 2 classes/.test(await p.getByRole("region", { name: "Referral settings" }).locator(".preview-terms").innerText()));
      await p.getByRole("region", { name: "Referral settings" }).getByRole("button", { name: "Save" }).click();
      await p.locator(".toast", { hasText: "Referral settings saved" }).waitFor({ timeout: 8000 }).catch(() => {});
      const refs = await call(owner, "GET", "/referrals/settings");
      ok(`${label}: referrals are on, qualifying after two classes`, refs.referralsEnabled === true && refs.referralQualify === "classes_attended" && refs.referralQualifyValue === 2 && refs.howItWorks.some((x) => /attends 2 classes/.test(x)));
      if (label === "desk") await shot("referrals");
      // Ads: results, connecting Meta and Google (tokens never shown again), and follow-up for new leads.
      await p.getByRole("button", { name: "Ads", exact: true }).click();
      const fnl = p.getByRole("region", { name: "From ad to paying client" });
      await fnl.locator(".fnl").first().waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Ads shows the funnel from ad to paying client, by platform`, /Came in/.test(await fnl.innerText().catch(() => "")) && /Added by the studio/.test(await p.getByRole("region", { name: "By platform" }).innerText().catch(() => "")));
      if (label === "desk") await shot("ads-results");
      await p.getByRole("button", { name: "Connect ads" }).click();
      const metaSec = p.getByRole("region", { name: "Meta (Facebook and Instagram)" });
      await metaSec.getByLabel("Facebook Page ID").fill(label === "desk" ? "1234567890" : "1234567891");
      await metaSec.getByRole("button", { name: "Save" }).first().click();
      await p.locator(".toast", { hasText: "Page ID saved" }).waitFor({ timeout: 8000 }).catch(() => {});
      if (await metaSec.getByLabel("Page access token").count()) {
        await metaSec.getByLabel("Page access token").fill("EAAtest-page-token-0123456789abcdef");
        await metaSec.getByLabel("Page access token").locator("xpath=..").getByRole("button", { name: "Save" }).click();
      }
      await metaSec.getByText("Stored encrypted").first().waitFor({ timeout: 8000 }).catch(() => {});
      const adsS = await call(owner, "GET", "/ads/settings");
      ok(`${label}: the Meta Page is connected, and its token isn't shown again`, adsS.meta.pageId === (label === "desk" ? "1234567890" : "1234567891") && adsS.meta.pageConnected === true && !JSON.stringify(adsS).includes("EAAtest") && !(await metaSec.innerText()).includes("EAAtest"));
      const gSec = p.getByRole("region", { name: "Google" });
      ok(`${label}: the Google key is hidden until shown`, (await gSec.getByLabel("Key", { exact: true }).inputValue()).startsWith("••"));
      await gSec.getByRole("button", { name: "Show" }).first().click();
      ok(`${label}: and shown on request`, (await gSec.getByLabel("Key", { exact: true }).inputValue()) === adsS.google.key);
      const feed = gSec.getByLabel("Share results with Google");
      if (!(await feed.isChecked())) { await feed.click(); await gSec.getByLabel("Conversions address").waitFor({ timeout: 8000 }).catch(() => {}); }
      ok(`${label}: Google can be let in to read results`, (await call(owner, "GET", "/ads/settings")).google.feedEnabled === true && (await gSec.getByLabel("Conversions address").count()) === 1);
      if (label === "desk") await shot("ads-connect");
      await gSec.getByRole("button", { name: "Make new keys…" }).click();
      await gSec.getByRole("button", { name: "Make new keys", exact: true }).click();
      await p.locator(".toast", { hasText: "New keys made" }).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: new Google keys are made after asking`, (await call(owner, "GET", "/ads/settings")).google.key !== adsS.google.key);
      await p.getByRole("button", { name: "Follow-up" }).click();
      const fu = p.getByRole("region", { name: "Follow-up for new leads" });
      await fu.getByLabel("First email").selectOption({ label: emName });
      await fu.getByRole("button", { name: "Save" }).click();
      await p.locator(".toast", { hasText: "Follow-up saved" }).waitFor({ timeout: 8000 }).catch(() => {});
      const fuOn = fu.getByLabel("Follow-up on");
      if (!(await fuOn.isChecked())) { await fuOn.click(); await p.waitForFunction(() => document.querySelector('[aria-label="Follow-up on"]')?.checked, null, { timeout: 8000 }).catch(() => {}); }
      const fuS = (await call(owner, "GET", "/ads/settings")).followUp;
      ok(`${label}: new leads get the chosen first email`, fuS.enabled === true && fuS.firstEmailId === emails.find((e) => e.name === emName)?.id, JSON.stringify(fuS));
      ok(`${label}: Marketing fits`, await noHScroll());
      // Automations: the journey for clients, and a team reminder added, previewed, switched off and removed.
      await nav("Automations");
      await p.getByRole("heading", { name: "Automations", level: 1 }).waitFor();
      ok(`${label}: Automations lists journeys for clients`, (await p.getByRole("region", { name: "For clients" }).locator(".aurow", { hasText: recipeName }).count()) >= 1);
      await p.getByRole("button", { name: "+ New team reminder" }).click();
      await dialog.getByRole("radio").first().check();
      const remName = `Jeff ${label}`;
      await dialog.getByLabel("Reminder name").fill(remName);
      await dialog.getByRole("button", { name: "Next: set it up" }).click();
      // Set it up before it's added: 6:30pm, and admins too; the preview shows what it would send.
      await dialog.getByRole("heading", { name: "New team reminder" }).waitFor({ timeout: 8000 });
      await dialog.getByLabel("Time", { exact: true }).fill("18:30");
      await dialog.getByRole("group", { name: "Roles" }).getByLabel("Admins").check();
      await dialog.locator(".rempreview .preview-terms").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: setting up a reminder shows what it would send right now`, /right now/i.test(await dialog.locator(".rempreview").innerText().catch(() => "")) && /6:30pm/.test(await dialog.locator(".rempreview").innerText().catch(() => "")), await dialog.locator(".rempreview").innerText().catch(() => ""));
      if (label === "desk") await shot("reminder-editor");
      await dialog.getByRole("button", { name: "Add and switch on" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const remDef = (await call(owner, "GET", "/agents")).agents.find((a) => a.name === remName)?.definition;
      ok(`${label}: it's added with those settings`, remDef?.when.time === "18:30" && remDef.notify.roles.includes("admin"), JSON.stringify(remDef));
      const remRow = p.getByRole("region", { name: "For your team" }).locator(".aurow", { hasText: remName });
      await remRow.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: a team reminder is added from a ready-made one, switched on`, await remRow.getByLabel(`${remName} on`).isChecked().catch(() => false));
      // Change it later: warn about quiet classes (fewer than 5 booked), telling owners only.
      await remRow.getByRole("button", { name: "Set up" }).click();
      await dialog.getByLabel("Job", { exact: true }).selectOption("low_bookings");
      await dialog.getByLabel("Fewer than", { exact: true }).fill("5");
      const rolesG = dialog.getByRole("group", { name: "Roles" });
      for (const r of ["Owners", "Admins", "Front of House", "Instructors"]) { const c = rolesG.getByLabel(r); if ((await c.isChecked()) !== (r === "Owners")) await c.click(); }
      ok(`${label}: what the job needs to see is ticked and locked`, await dialog.getByRole("group", { name: "What it can see" }).getByLabel(/How many people are booked/).isChecked() && await dialog.getByRole("group", { name: "What it can see" }).getByLabel(/How many people are booked/).isDisabled());
      await dialog.getByRole("button", { name: "Save" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const remDef2 = (await call(owner, "GET", "/agents")).agents.find((a) => a.name === remName)?.definition;
      ok(`${label}: a reminder's settings can be changed`, remDef2?.job.type === "low_bookings" && remDef2.job.below.value === 5 && remDef2.notify.roles.join() === "owner" && remDef2.sees.includes("booking_counts"), JSON.stringify(remDef2));
      await remRow.getByRole("button", { name: "Preview" }).click();
      await dialog.getByText("Right now").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: its preview shows what it would send right now`, /Right now/i.test(await dialog.innerText().catch(() => "")) && /Every day at/.test(await dialog.innerText().catch(() => "")));
      if (label === "desk") await shot("automations-preview");
      await dialog.getByRole("button", { name: "Done" }).click();
      await remRow.getByLabel(`${remName} on`).click();
      await p.waitForFunction((n) => !document.querySelector(`[aria-label="${n} on"]`)?.checked, remName, { timeout: 8000 }).catch(() => {});
      ok(`${label}: it can be switched off`, (await call(owner, "GET", "/agents")).agents.some((a) => a.name === remName && a.enabled === false));
      if (label === "desk") await shot("automations");
      await remRow.getByRole("button", { name: "Remove…" }).click();
      await remRow.getByRole("button", { name: "Remove reminder" }).click();
      await remRow.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      ok(`${label}: and removed after asking`, !(await call(owner, "GET", "/agents")).agents.some((a) => a.name === remName));
      ok(`${label}: Automations fits`, await noHScroll());
      if (label === "desk") {
        // Double-click an empty time: the form opens on that day and hour.
        await p.goto(`${APP}/schedule?view=week&date=${D}`); await settled();
        const col = p.locator(".dcol").nth(3);
        await col.waitFor();
        const box = await col.boundingBox();
        await p.mouse.dblclick(box.x + box.width / 2, box.y + 8 * 72 + 10); // 6am + 8 hours = 2pm
        await dialog.getByRole("heading", { name: "New class" }).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: double-clicking 2pm opens the form at 2pm that day`, (await dialog.getByLabel("Start time, hour").inputValue().catch(() => "")) === "14" && (await dialog.getByLabel("Date", { exact: true }).inputValue()) === plusDays(weekMonday(D), 3));
        await p.keyboard.press("Escape");
        await dialog.waitFor({ state: "detached", timeout: 3000 }).catch(() => {});
        ok(`${label}: Escape closes it`, (await dialog.count()) === 0);

        // Drag a class to move it (as in the preview): 10am, two hours down to noon.
        const dragDay = plusDays(D, 4);
        const toMove = await call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, instructorId: ana.id, capacity: 8, durationMinutes: 50, date: dragDay, startTime: "10:00", acknowledge: ["unusual_start_time", "possible_duplicate", "far_future", "room_double_booked", "instructor_double_booked", "closed_day"] });
        await p.goto(`${APP}/schedule?view=day&date=${dragDay}`); await settled();
        const block = p.locator(".ev.movable", { has: p.locator(`a[href="/classes/${toMove.id}"]`) });
        await block.waitFor({ timeout: 8000 }).catch(() => {});
        const bb = await block.boundingBox();
        await p.mouse.move(bb.x + bb.width / 2, bb.y + 10);
        await p.mouse.down();
        await p.mouse.move(bb.x + bb.width / 2, bb.y + 10 + 72, { steps: 6 });
        await p.mouse.move(bb.x + bb.width / 2, bb.y + 10 + 144, { steps: 6 });
        ok(`${label}: dragging a class shows where it would go`, /12pm – 12:50pm/.test(await p.locator(".evghost").innerText().catch(() => "")), await p.locator(".evghost").innerText().catch(() => ""));
        if (label === "desk") await shot("drag");
        await p.mouse.up();
        await dialog.getByRole("heading", { name: "Move this class?" }).waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: dropping it asks first, with the new time`, /to .* at 12pm/.test(await dialog.innerText().catch(() => "")) && /Nobody is booked yet/.test(await dialog.innerText().catch(() => "")));
        ok(`${label}: and doesn't open the class`, !/\/classes\//.test(p.url()));
        await dialog.getByRole("button", { name: "Move it" }).click();
        const sure = p.getByRole("alertdialog");
        if (await sure.waitFor({ timeout: 2500 }).then(() => true, () => false)) await sure.getByRole("button", { name: "Yes, go ahead" }).click();
        await p.getByText(/^Moved to /).waitFor({ timeout: 5000 }).catch(() => {});
        const moved = await call(owner, "GET", `/sessions/${toMove.id}`);
        ok(`${label}: Move it moves the class`, moved.localTime?.slice(0, 5) === "12:00" && moved.localDate === dragDay, `${moved.localDate} ${moved.localTime}`);
        // A plain click still opens the class.
        await p.locator(`a[href="/classes/${toMove.id}"]`).click();
        await p.waitForURL(new RegExp(`/classes/${toMove.id}$`), { timeout: 5000 }).catch(() => {});
        ok(`${label}: a plain click still opens the class`, p.url().endsWith(`/classes/${toMove.id}`));
        await call(owner, "DELETE", `/sessions/${toMove.id}`, {});

        // + New appointment (as in the preview): a private session with the client booked in.
        const apptType = await call(owner, "POST", "/class-types", { name: "Private Reformer", color: "#6D28D9", kind: "appointment", defaultDurationMinutes: 55 });
        await p.goto(`${APP}/schedule?view=week&date=${dragDay}`); await settled();
        await p.getByRole("button", { name: "+ New appointment" }).click();
        await dialog.getByRole("heading", { name: "New appointment" }).waitFor();
        await dialog.getByLabel("Appointment type").waitFor();
        ok(`${label}: a new appointment has the appointment's type, 1 spot and its usual length, with no waitlist or ClassPass`,
          (await dialog.getByLabel("Appointment type").inputValue()) === apptType.id && (await dialog.getByLabel("Spots", { exact: true }).inputValue()) === "1" && /55 min/.test(await dialog.getByLabel("Length").locator("option:checked").innerText()) && (await dialog.getByText("Allow waitlist").count()) === 0 && (await dialog.getByText("Take ClassPass bookings").count()) === 0);
        await dialog.getByLabel("Date", { exact: true }).fill(dragDay);
        await dialog.getByLabel("Start time, hour").selectOption("15");
        await dialog.getByLabel("Find a client").fill("Leo");
        await dialog.getByRole("option", { name: /Leo Ng/ }).click();
        ok(`${label}: the client is chosen, and the search makes way (1 spot)`, (await dialog.getByRole("button", { name: "Remove Leo Ng" }).count()) === 1 && (await dialog.getByLabel("Find a client").count()) === 0);
        if (label === "desk") await shot("appointment");
        await dialog.getByRole("button", { name: "Create appointment" }).click();
        // Leo has no package for appointments: the API asks once ("Book anyway? Pay at studio").
        const askPkg = dialog.getByRole("alertdialog");
        await askPkg.waitFor({ timeout: 8000 }).catch(() => {});
        ok(`${label}: it asks first when the client has no package for it`, /doesn't have a package that covers Private Reformer/.test(await askPkg.innerText().catch(() => "")), await askPkg.innerText().catch(() => ""));
        try { await askPkg.getByRole("button", { name: "Yes, go ahead" }).click({ timeout: 8000 }); }
        catch (e) { await shot("appointment-ask"); throw e; }
        await p.getByText(/Appointment created\. Leo is booked in\./).waitFor({ timeout: 8000 }).catch(() => {});
        const made = (await calOn(dragDay)).find((x) => x.localDate === dragDay && x.classType.id === apptType.id);
        ok(`${label}: it's on the schedule as an appointment, with Leo booked in`, !!made && made.isAppointment === true && made.booked === 1 && made.localStartTime.startsWith("15:00"), JSON.stringify(made ?? {}).slice(0, 200));
        if (made) {
          // Tidy up: it has a booking, so the API asks first; answer it.
          const first = await call(owner, "DELETE", `/sessions/${made.id}`, { reason: "Test", refund: "credit", notifyClients: false });
          if (first.error?.flags) await call(owner, "DELETE", `/sessions/${made.id}`, { reason: "Test", refund: "credit", notifyClients: false, acknowledge: first.error.flags.map((f) => f.code) });
        }
        await call(owner, "DELETE", `/class-types/${apptType.id}`, {});

        // Edit many (as in the preview): choose classes with filters and change them together, then
        // pick them on the calendar and cancel them together.
        const samId = (await call(owner, "GET", "/staff")).find((x) => x.firstName === "Sam")?.id;
        const manyDay = plusDays(D, 9);
        const mk = (t) => call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, instructorId: samId, capacity: 8, durationMinutes: 50, date: manyDay, startTime: t, acknowledge: ["unusual_start_time", "possible_duplicate", "far_future", "room_double_booked", "instructor_double_booked", "closed_day"] });
        const m1 = await mk("08:00"), m2 = await mk("09:00");
        await p.goto(`${APP}/schedule?view=week&date=${manyDay}`); await settled();
        await p.getByRole("button", { name: "Edit many" }).click();
        await dialog.getByRole("heading", { name: "Edit many classes" }).waitFor();
        await dialog.getByRole("button", { name: "Choose dates" }).click();
        await dialog.getByLabel("From").fill(manyDay);
        await dialog.getByLabel("To", { exact: true }).fill(manyDay);
        await dialog.getByRole("group", { name: "Instructors" }).getByRole("button", { name: "Sam Lee" }).click();
        await dialog.locator(".bkcount", { hasText: "2 classes" }).waitFor({ timeout: 8000 }).catch(() => {});
        ok(`${label}: Edit many counts the classes the filters match`, /2 classes, none booked yet/.test(await dialog.locator(".bkcount").innerText().catch(() => "")), await dialog.locator(".bkcount").innerText().catch(() => ""));
        if (label === "desk") await shot("edit-many");
        await dialog.getByRole("button", { name: "Next: what to change" }).click();
        await dialog.getByLabel("Spots available").fill("12");
        await dialog.getByRole("button", { name: "Change 2 classes" }).click();
        for (let i = 0; i < 2; i++) { const sure = dialog.getByRole("alertdialog"); if (!(await sure.waitFor({ timeout: 2500 }).then(() => true, () => false))) break; await sure.getByRole("button", { name: "Yes, go ahead" }).click(); }
        await p.getByText(/^Changed 2 classes\./).waitFor({ timeout: 8000 }).catch(() => {});
        const caps = await Promise.all([m1, m2].map(async (x) => (await call(owner, "GET", `/sessions/${x.id}`)).capacity));
        ok(`${label}: and changes them together`, caps.every((c) => c === 12), caps.join(","));
        // Pick on the calendar, then cancel both.
        await p.getByRole("button", { name: "Edit many" }).click();
        await dialog.getByRole("button", { name: "Pick on the calendar" }).click();
        await p.getByRole("region", { name: "Picked classes" }).waitFor();
        for (const x of [m1, m2]) await p.locator(`a[href="/classes/${x.id}"]`).click();
        ok(`${label}: picking classes on the calendar picks them, without opening them`, /2 classes/.test(await p.getByRole("region", { name: "Picked classes" }).innerText()) && /\/schedule/.test(p.url()) && (await p.locator(".ev.pickedon").count()) === 2);
        const stepClick = async (name, loc) => { try { await loc.click({ timeout: 8000 }); } catch (e) { await shot(`edit-many-stuck-${name}`); throw new Error(`${name}: ${e.message.split("\n")[0]} · url ${p.url()} · dialog: ${(await dialog.innerText().catch(() => "none")).slice(0, 300)}`); } };
        await stepClick("next", p.getByRole("region", { name: "Picked classes" }).getByRole("button", { name: "Next" }));
        await dialog.getByRole("button", { name: "Picked on the calendar (2)" }).waitFor({ timeout: 5000 }).catch(() => {});
        await stepClick("cancel-these", dialog.getByRole("button", { name: "Cancel these classes…" }));
        // Nothing is cancelled until the last step: it asks for a reason and what booked clients get.
        ok(`${label}: Cancel these classes… asks first, and cancels nothing yet`, (await dialog.getByRole("heading", { name: "Cancel many classes" }).count()) === 1 && (await call(owner, "GET", `/sessions/${m1.id}`)).status === "scheduled");
        await stepClick("cancel-2", dialog.getByRole("button", { name: "Cancel 2 classes" }));
        for (let i = 0; i < 2; i++) { const sure = dialog.getByRole("alertdialog"); if (!(await sure.waitFor({ timeout: 2500 }).then(() => true, () => false))) break; await sure.getByRole("button", { name: "Yes, go ahead" }).click(); }
        await p.getByText(/^Cancelled 2 classes\./).waitFor({ timeout: 8000 }).catch(() => {});
        const sts = await Promise.all([m1, m2].map(async (x) => (await call(owner, "GET", `/sessions/${x.id}`)).status));
        ok(`${label}: and cancels the picked ones together`, sts.every((x) => x === "cancelled"), sts.join(","));

        // Rooms with named spots: choose a spot when booking someone in, see the room, move someone.
        await call(owner, "PATCH", "/settings", { spotBookingEnabled: true });
        const spotRoom = await call(owner, "POST", "/rooms", { locationId: loc.id, name: `Reformer room ${label}`, spotLabels: ["Reformer 1", "Reformer 2", "Reformer 3", "Reformer 4"], spotColumns: 2 });
        const spotClass = await call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, roomId: spotRoom.id, instructorId: ana.id, capacity: 4, durationMinutes: 50, date: plusDays(D, 10), startTime: "07:30", acknowledge: ["unusual_start_time", "possible_duplicate", "far_future", "room_double_booked", "instructor_double_booked", "closed_day"] });
        const book1 = (ack) => call(owner, "POST", "/bookings", { sessionId: spotClass.id, clientId: extra.Leo.id, spot: 1, complimentary: true, notifyClient: false, acknowledge: ack });
        let leoIn = await book1([]);
        if (leoIn.error?.flags) leoIn = await book1(leoIn.error.flags.map((f) => f.code));
        ok(`${label}: setup: Leo is on Reformer 1`, leoIn.spot === 1, JSON.stringify(leoIn).slice(0, 200));
        const skyTok = await signIn(`sky.${label}@client.test`);
        await call(skyTok, "POST", "/join", { firstName: "Sky", lastName: label === "desk" ? "Desk" : "Phone", phone: "+6591234599" });
        const sky = (await call(owner, "GET", "/clients")).find((x) => x.email === `sky.${label}@client.test`);
        await call(owner, "POST", `/clients/${sky.id}/waiver/mark-done`, { acknowledge: ["confirm_waiver_complete"] });
        const skyName = `Sky ${label === "desk" ? "Desk" : "Phone"}`;
        try {
          await p.goto(`${APP}/classes/${spotClass.id}`);
          const layout = p.getByRole("group", { name: "Room layout" });
          await layout.waitFor({ timeout: 8000 }).catch(() => {});
          ok(`${label}: the class page shows the room, with who's on which spot`, /Reformer 1\s*Leo Ng/.test(await layout.innerText().catch(() => "")) && (await layout.locator(".spot.free").count()) === 3, await layout.innerText().catch(() => ""));
          await p.getByRole("button", { name: "+ Add client" }).click();
          await dialog.getByLabel("Find a client").fill("Sky");
          await dialog.locator(".pickrow", { hasText: skyName }).click();
          const choose = dialog.getByRole("group", { name: "Choose a spot" });
          await choose.waitFor({ timeout: 8000 }).catch(() => {});
          ok(`${label}: booking someone in offers the free spots (taken ones can't be chosen)`, await choose.getByRole("button", { name: /^Reformer 1, taken/ }).isDisabled() && (await choose.getByRole("button", { name: "Reformer 3", exact: true }).isEnabled()));
          await choose.getByRole("button", { name: "Reformer 3", exact: true }).click();
          // Sky has no package yet (the studio asks for one), so this one's on the house.
          await dialog.getByRole("checkbox", { name: /Complimentary/ }).check();
          if (label === "desk") await shot("spot-choose");
          await dialog.getByRole("button", { name: "Book in" }).click();
          for (let i = 0; i < 2; i++) { const sure = dialog.getByRole("alertdialog"); if (!(await sure.waitFor({ timeout: 2500 }).then(() => true, () => false))) break; await sure.getByRole("button", { name: "Yes, go ahead" }).click(); }
          await p.getByText(new RegExp(`${skyName} is booked in.*on Reformer 3`)).waitFor({ timeout: 8000 }).catch(() => {});
          const skyRow = async () => (await call(owner, "GET", `/sessions/${spotClass.id}`)).roster.find((r) => r.clientId === sky.id);
          ok(`${label}: they're booked on the spot chosen`, (await skyRow())?.spotLabel === "Reformer 3", JSON.stringify(await skyRow() ?? {}).slice(0, 160));
          await p.locator(".person", { hasText: skyName }).getByRole("button", { name: new RegExp(`^${skyName}`) }).click();
          await p.getByLabel(`Spot for ${skyName}`).selectOption({ label: "Reformer 2" });
          await p.getByText(`Sky is on Reformer 2 now.`).waitFor({ timeout: 8000 }).catch(() => {});
          ok(`${label}: owners can move someone to another free spot`, (await skyRow())?.spotLabel === "Reformer 2" && /Reformer 2\s*Sky/.test(await layout.innerText().catch(() => "")));
          if (label === "desk") await shot("room-layout");
          ok(`${label}: the room layout fits`, await noHScroll());
        } finally {
          // Tidy up, so later checks (and the phone run) don't meet this room.
          { const first = await call(owner, "DELETE", `/sessions/${spotClass.id}`, { reason: "Test", refund: "credit", notifyClients: false }); if (first.error?.flags) await call(owner, "DELETE", `/sessions/${spotClass.id}`, { reason: "Test", refund: "credit", notifyClients: false, acknowledge: first.error.flags.map((f) => f.code) }); }
          { const first = await call(owner, "POST", `/rooms/${spotRoom.id}/remove`, {}); if (first?.error?.flags) await call(owner, "POST", `/rooms/${spotRoom.id}/remove`, { acknowledge: first.error.flags.map((f) => f.code) }); }
          await call(owner, "PATCH", "/settings", { spotBookingEnabled: false });
        }
      }

      // Feedback and Reviews (as in the preview): Ivy's 2-star review and her note about the changing room.
      {
        HUB.Feedback = "Feedback"; HUB.Reviews = "Feedback";
        await nav("Feedback");
        await p.getByRole("heading", { name: "Feedback", level: 1 }).waitFor();
        ok(`${label}: Feedback and Reviews share a menu item, under Growth`, (await p.getByRole("tablist", { name: "Feedback", exact: true }).getByRole("tab").allInnerTexts()).join("|") === "Feedback|Reviews");
        const topics = p.getByRole("tablist", { name: "Feedback topics" });
        await topics.waitFor();
        ok(`${label}: feedback is kept apart by topic, with what needs attention first`, /Needs attention/.test(await topics.innerText()) && /Facilities and comfort/.test(await topics.innerText()));
        const low = p.getByRole("article", { name: "Ivy Ong: 2 stars" });
        if (label === "desk") {
          await low.waitFor({ timeout: 5000 }).catch(() => {});
          ok(`${label}: a low review waits to be followed up, with the class time in the studio's time zone`, /The room was too cold/.test(await low.innerText().catch(() => "")) && /Mat Pilates · \w{3} \d+ \w{3}, 9:00 am/.test(await low.innerText().catch(() => "")), await low.innerText().catch(() => ""));
          await shot("feedback");
          await low.getByLabel("Private reply to Ivy Ong").fill("Sorry about that, Ivy. We've turned the heating up.");
          await low.getByRole("button", { name: "Mark as followed up" }).click();
          await low.waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
          ok(`${label}: following it up takes it off the list`, (await p.getByRole("article", { name: "Ivy Ong: 2 stars" }).count()) === 0 && /No low reviews waiting/.test(await p.locator("main").innerText()));
          const note = p.getByRole("article", { name: "Ivy Ong: Facilities and comfort" });
          await note.getByLabel("Reply to Ivy Ong").fill("Thanks Ivy, more hooks are on the way.");
          await note.getByRole("button", { name: "Send reply" }).click();
          await p.getByText("Reply sent to Ivy.").waitFor({ timeout: 5000 }).catch(() => {});
          await topics.getByRole("tab", { name: /Facilities and comfort/ }).click();
          const noteAgain = p.getByRole("article", { name: "Ivy Ong: Facilities and comfort" });
          await noteAgain.getByText("Thanks Ivy, more hooks are on the way.").waitFor({ timeout: 5000 }).catch(() => {});
          ok(`${label}: a reply shows in the thread, and it's marked Replied`, (await noteAgain.getByLabel("Status").inputValue()) === "in_progress");
          await noteAgain.getByLabel("Status").selectOption("resolved");
          await p.getByText("Marked as sorted.").waitFor({ timeout: 5000 }).catch(() => {});
          await p.getByRole("button", { name: "Sorted", exact: true }).click();
          ok(`${label}: sorted feedback moves under Sorted`, (await p.getByRole("article", { name: "Ivy Ong: Facilities and comfort" }).count()) === 1);
        } else {
          ok(`${label}: once followed up, nothing is waiting`, /No low reviews waiting/.test(await p.locator("main").innerText()) && /Nothing new/.test(await p.locator("main").innerText()));
        }
        ok(`${label}: Feedback fits`, await noHScroll());
        await nav("Reviews");
        await p.getByRole("heading", { name: "Reviews", level: 1 }).waitFor();
        const ivyRv = p.getByRole("article", { name: "2 stars from Ivy Ong" });
        await ivyRv.waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: Reviews shows the average, how people rated, and each review`, /^2$/.test((await p.locator(".rvbig b").first().innerText().catch(() => "")).trim()) && /The room was too cold/.test(await ivyRv.innerText().catch(() => "")) && /Followed up/.test(await ivyRv.innerText().catch(() => "")));
        ok(`${label}: and each instructor's average`, /Ana Lim/.test(await p.getByRole("region", { name: "By instructor" }).innerText().catch(() => "")));
        await p.getByRole("combobox", { name: "Stars" }).selectOption("5");
        await p.getByText("No reviews for this choice yet.").first().waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: filtering by stars narrows the list`, (await p.getByRole("article", { name: "2 stars from Ivy Ong" }).count()) === 0);
        ok(`${label}: Reviews fits`, await noHScroll());
        if (label === "desk") { await p.getByRole("combobox", { name: "Stars" }).selectOption(""); await ivyRv.waitFor({ timeout: 5000 }).catch(() => {}); await shot("reviews"); }
      }

      // The bell (messages from agents) and Ask (the assistant), as in the preview.
      {
        const bell = p.locator("button.bell:visible");
        await bell.waitFor({ timeout: 8000 }).catch(() => {});
        if (label === "desk") ok(`${label}: the bell says there's a new message from an agent`, /Messages from agents, 1 new/.test((await bell.getAttribute("aria-label").catch(() => "")) ?? ""), await bell.getAttribute("aria-label").catch(() => ""));
        await bell.click();
        const panel = p.getByRole("dialog", { name: "Messages from agents" });
        await panel.waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: the bell lists what agents sent, and which agents can message you`, /2 classes in the next week have no instructor yet/.test(await panel.innerText().catch(() => "")) && (await panel.getByRole("button", { name: /^(Mute|Turn on)$/ }).count()) === 1);
        if (label === "desk") await shot("bell");
        await panel.getByRole("link", { name: /Nina/ }).click();
        await p.waitForURL(/\/schedule\?view=day/, { timeout: 5000 }).catch(() => {});
        ok(`${label}: tapping a message opens that day on the schedule, and it's read`, /\/schedule\?view=day/.test(p.url()) && (await p.locator("button.bell:visible").getAttribute("aria-label")) === "Messages from agents");
        await settled();

        await p.getByRole("button", { name: "Ask the assistant" }).click();
        const ask = p.getByRole("dialog", { name: "Assistant" });
        await ask.waitFor();
        ok(`${label}: Ask opens a chat, with questions to start from`, /Sees only what your role can see/.test(await ask.innerText()) && (await ask.locator(".asksugg button").count()) >= 3);
        await ask.getByLabel("Your question").fill("How do I book someone into a class?");
        await ask.getByRole("button", { name: "Send" }).click();
        await ask.locator(".askmsg.bot li").first().waitFor({ timeout: 8000 }).catch(() => {});
        ok(`${label}: the answer shows as steps, with what to tap in bold`, (await ask.locator(".askmsg.bot li").count()) === 3 && (await ask.locator(".askmsg.bot b", { hasText: "+ Add client" }).count()) === 1);
        ok(`${label}: owners see how many AI credits are left`, /AI credits? left this month/.test(await ask.innerText()));
        ok(`${label}: the chat fits`, await noHScroll() && await ask.evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }));
        if (label === "phone") await shot("ask");
        await ask.getByRole("button", { name: "Close assistant" }).click();
        ok(`${label}: and it closes`, (await p.getByRole("dialog", { name: "Assistant" }).count()) === 0);
      }

      // Preferences: appearance follows the account to every device.
      {
        if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
        await p.locator(".navitem").filter({ hasText: /^Preferences$/ }).click();
        await p.getByRole("heading", { name: "Preferences", level: 1 }).waitFor();
        const look = p.getByRole("group", { name: "Appearance" });
        await look.getByRole("button", { name: /^Dark/ }).click();
        await p.waitForFunction(() => document.documentElement.dataset.theme === "dark", null, { timeout: 5000 }).catch(() => {});
        const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
        ok(`${label}: choosing Dark turns the app dark at once`, bg === "rgb(15, 21, 19)", bg);
        await p.getByText("Dark it is.").waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: and it's saved to the account`, (await call(owner, "GET", "/me")).theme === "dark");
        await p.reload();
        await p.getByRole("heading", { name: "Preferences", level: 1 }).waitFor();
        ok(`${label}: it stays dark after a reload`, (await p.evaluate(() => document.documentElement.dataset.theme)) === "dark" && (await look.getByRole("button", { name: /^Dark/ }).getAttribute("aria-pressed")) === "true");
        if (label === "desk") await shot("preferences-dark");
        await look.getByRole("button", { name: /^Match my device/ }).click();
        await p.waitForFunction(() => !document.documentElement.dataset.theme, null, { timeout: 5000 }).catch(() => {});
        await p.getByText("Matching your device.").waitFor({ timeout: 5000 }).catch(() => {});
        ok(`${label}: and back to matching the device`, (await call(owner, "GET", "/me")).theme === "system" && !(await p.evaluate(() => document.documentElement.dataset.theme)));
        ok(`${label}: Preferences fits`, await noHScroll());
      }
      await signOut();

      // Instructor: only their own classes.
      await login("ana@harbour.test");
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Ana/ }).waitFor();
      ok(`${label}: instructor menu says My day and My schedule`, (await p.locator(".navitem").allInnerTexts()).join("|").includes("My day") && (await p.locator(".navitem").allInnerTexts()).join("|").includes("My schedule"));
      ok(`${label}: instructors don't see Clients`, !(await p.locator(".navitem").allInnerTexts()).includes("Clients"));
      // My pay: her own classes this period (the studio shows pay in the app).
      if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
      await p.locator(".navitem", { hasText: "My pay" }).click();
      await p.getByRole("heading", { name: "My pay", level: 1 }).waitFor();
      await p.getByLabel("Your pay").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: instructors see their own pay`, (await p.getByLabel("Your pay").count()) === 1 && (await p.getByRole("button", { name: "Previous pay period" }).count()) === 1 && (await p.locator(".navitem", { hasText: "Payroll" }).count()) === 0);
      ok(`${label}: My pay fits`, await noHScroll());
      if (label === "phone") { await p.locator("nav.side.open").waitFor({ state: "detached", timeout: 3000 }).catch(() => {}); await p.waitForTimeout(400); await shot("my-pay"); }
      await p.goto(`${APP}/`);
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Ana/ }).waitFor();
      // Go there inside the app (no reload), as a typed link would.
      await p.evaluate(() => { history.pushState({}, "", "/clients"); dispatchEvent(new PopStateEvent("popstate")); });
      await p.waitForURL((u) => !u.pathname.startsWith("/clients"), { timeout: 5000 }).catch(() => {});
      ok(`${label}: or open the Clients page`, !/\/clients/.test(p.url()) && (await p.getByRole("heading", { name: "Clients", exact: true }).count()) === 0);
      await p.goto(`${APP}/schedule?view=day`); await settled();
      await p.locator(".wgrid.single .ev").first().waitFor();
      ok(`${label}: instructor's schedule has no instructor filter`, (await p.getByRole("combobox", { name: "Instructor" }).count()) === 0);
      ok(`${label}: instructors can't add classes`, (await p.getByRole("button", { name: "+ New class" }).count()) === 0);
      await p.locator(".wgrid.single .ev a").first().click();
      await p.locator(".classhead").waitFor();
      ok(`${label}: or change or cancel them`, (await p.getByRole("button", { name: "Edit" }).count()) === 0 && (await p.getByRole("button", { name: "Cancel class" }).count()) === 0);
      await p.goto(`${APP}/classes/${sessionId}`);
      await p.getByRole("heading", { name: "Who's coming" }).waitFor();
      await p.locator(".person", { hasText: "Ben Tan" }).getByRole("button", { name: /^Ben Tan/ }).click();
      const anaSees = await p.locator(".pdetail").first().innerText().catch(() => "");
      ok(`${label}: instructors see a client's details on their own class, but not a link to their account`, /Attended/.test(anaSees) && /Phone/.test(anaSees) && (await p.getByRole("link", { name: "Open their account →" }).count()) === 0, anaSees);
      ok(`${label}: instructors can't book, move or cancel for clients`, (await p.getByRole("button", { name: "+ Add client" }).count()) === 0 && (await p.getByRole("button", { name: "Cancel booking" }).count()) === 0 && (await p.getByRole("button", { name: "Move" }).count()) === 0);
      // Cover: Ana asks for cover, Kai offers, the owner approves.
      const inApp = (to) => p.evaluate((u) => { history.pushState({}, "", u); dispatchEvent(new PopStateEvent("popstate")); }, to);
      const coverDay = plusDays(today, label === "desk" ? 5 : 6);
      const onDay = (await calOn(coverDay)).filter((x) => x.localDate === coverDay);
      const askClass = onDay.find((x) => x.localStartTime === "07:00"), arrangeClass = onDay.find((x) => x.localStartTime === "18:30");
      const askDate = (await call(owner, "GET", `/sessions/${askClass.id}`)).displayDate;
      ok(`${label}: instructors see My reviews: their own classes, first names and initials only`, await (async () => {
        if (label === "phone") await p.getByRole("button", { name: "Menu" }).click();
        await p.locator(".navitem", { hasText: "My reviews" }).click();
        await p.getByRole("heading", { name: "My reviews", level: 1 }).waitFor();
        const rv = p.getByRole("article", { name: "2 stars from Ivy O." });
        await rv.waitFor({ timeout: 5000 }).catch(() => {});
        return (await rv.count()) === 1 && (await p.getByLabel("Instructor").count()) === 0 && !/Ivy Ong/.test(await p.locator("main").innerText());
      })());
      ok(`${label}: instructors have Cover requests in the menu`, (await p.locator(".navitem").allInnerTexts()).includes("Cover requests"));
      await inApp(`/classes/${askClass.id}`);
      await p.getByRole("button", { name: "Ask for cover" }).click();
      await dialog.getByLabel(/Reason or note/).fill("Physio appointment");
      if (label === "desk") await shot("ask-cover");
      await dialog.getByRole("button", { name: "Send request" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.getByText("Cover requested", { exact: true }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Ana asks for cover on her class`, /Cover requested/.test(await p.locator(".toast").innerText().catch(() => "")) && (await p.getByRole("button", { name: "Ask for cover" }).count()) === 0);
      await inApp("/cover");
      const yours = p.getByRole("region", { name: "Your requests" });
      await yours.locator(".reqcard").first().waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: and sees it under Your requests`, /Admin is arranging cover/.test(await yours.locator(".reqcard", { hasText: askDate }).innerText().catch(() => "")));
      // A block of Ana's classes far ahead: she asks for cover on two; the owner covers three in one go later.
      const staffList = await call(owner, "GET", "/staff");
      const kaiId = staffList.find((x) => x.firstName === "Kai").id, samId = staffList.find((x) => x.firstName === "Sam").id;
      const B = plusDays(today, label === "desk" ? 60 : 70);
      const mkAt = (date, instructorId) => call(owner, "POST", "/sessions", { classTypeId: type.id, locationId: loc.id, instructorId, capacity: 8, durationMinutes: 50, date, startTime: "09:00", acknowledge: ["unusual_start_time", "possible_duplicate", "far_future", "room_double_booked", "closed_day"] });
      const block = [await mkAt(B, ana.id), await mkAt(plusDays(B, 1), ana.id), await mkAt(plusDays(B, 2), ana.id)];
      await mkAt(plusDays(B, 2), kaiId); // Kai already teaches then
      const away = [await mkAt(plusDays(B, 3), ana.id), await mkAt(plusDays(B, 4), ana.id)];
      const dayOf = async (id) => (await call(owner, "GET", `/sessions/${id}`)).displayDate;
      await p.getByRole("button", { name: "Ask for cover on several classes" }).click();
      await dialog.getByLabel("From", { exact: true }).fill(plusDays(B, 3));
      await dialog.getByLabel("To", { exact: true }).fill(plusDays(B, 4));
      await dialog.getByRole("checkbox").nth(1).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Ana sees her two classes those days, both ticked`, (await dialog.getByRole("checkbox", { checked: true }).count()) === 2 && (await dialog.getByRole("combobox").count()) === 0);
      await dialog.getByLabel(/Reason or note/).fill("Away for a few days");
      await dialog.getByRole("button", { name: "Send requests (2 classes)" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await yours.locator(".reqcard", { hasText: await dayOf(away[1].id) }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Ana asks for cover on both in one go`, /Cover requested for 2 classes/.test(await p.locator(".toast").innerText().catch(() => "")) && /Away for a few days/.test(await yours.locator(".reqcard", { hasText: await dayOf(away[0].id) }).innerText().catch(() => "")));
      await signOut();
      await login("kai@harbour.test");
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Kai/ }).waitFor();
      await inApp("/cover");
      const askedCard = p.getByRole("region", { name: "Asked of you" }).locator(".reqcard", { hasText: askDate });
      await askedCard.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Kai is asked, with Ana's reason`, /Asked by Ana Lim: “Physio appointment”/.test(await askedCard.innerText().catch(() => "")));
      await askedCard.getByRole("button", { name: "I can cover" }).click();
      await askedCard.getByText(/You said you can cover/).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Kai offers to cover`, /admin will confirm/.test(await p.locator(".toast").innerText().catch(() => "")) && /You said you can cover/.test(await askedCard.innerText()));
      await signOut();
      await login("owner@harbour.test");
      await p.getByRole("heading", { name: /Good (morning|afternoon|evening), Olivia/ }).waitFor();
      await inApp("/cover");
      const needs = p.getByRole("region", { name: "Needs attention" }).locator(".reqcard", { hasText: askDate }).filter({ hasText: "7am" });
      await needs.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: the owner sees it needs approval, and Kai can cover`, /Needs your approval/.test(await needs.innerText().catch(() => "")) && /Kai Wong · can cover/.test(await needs.innerText().catch(() => "")));
      if (label === "desk") await shot("cover");
      await needs.getByRole("button", { name: "Approve Kai" }).click();
      const covered = p.getByRole("region", { name: "Covered" }).locator(".reqcard", { hasText: askDate }).filter({ hasText: "7am" });
      await covered.waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: approved: Kai covers Ana's class`, /Kai Wong is covering/.test(await p.locator(".toast").innerText().catch(() => "")) && /Covered by Kai Wong/.test(await covered.innerText().catch(() => "")));
      ok(`${label}: and the class says so`, (await call(owner, "GET", `/sessions/${askClass.id}`)).instructor?.name === "Kai Wong");
      // The owner gives another class to Kai in one step, with no request first.
      await inApp(`/classes/${arrangeClass.id}`);
      await p.getByRole("button", { name: "Arrange cover" }).click();
      await dialog.getByRole("radio", { name: /Kai Wong/ }).waitFor();
      ok(`${label}: Arrange cover starts with assigning someone now`, (await dialog.getByRole("button", { name: "Assign someone now" }).getAttribute("aria-pressed")) === "true");
      await dialog.getByRole("radio", { name: /Kai Wong/ }).check();
      if (label === "desk") await shot("assign-cover");
      await dialog.getByRole("button", { name: "Assign cover" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".classhead", { hasText: "Kai Wong" }).waitFor({ timeout: 5000 }).catch(() => {});
      { const t = await p.locator(".toast").innerText().catch(() => ""), h = await p.locator(".classhead").innerText(); ok(`${label}: assigned in one step: Kai covers for Ana`, /Kai Wong is covering/.test(t) && /With Kai Wong\s*Cover\s*for Ana Lim/i.test(h), `${t} | ${h}`); }
      // Or ask instructors first, then assign from Cover requests.
      const askFirst = onDay.find((x) => x.localStartTime === "12:30");
      await inApp(`/classes/${askFirst.id}`);
      await p.getByRole("button", { name: "Arrange cover" }).click();
      await dialog.getByRole("button", { name: "Ask instructors first" }).click();
      await dialog.getByRole("checkbox", { name: /Kai Wong/ }).waitFor();
      ok(`${label}: asking first ticks Kai, who's free`, await dialog.getByRole("checkbox", { name: /Kai Wong/ }).isChecked(), JSON.stringify(await call(owner, "GET", `/sessions/${askFirst.id}/cover-options`)) + " " + (await dialog.innerText()).replace(/\n/g, " / "));
      await dialog.getByRole("button", { name: "Send request" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.getByRole("button", { name: "Assign cover" }).waitFor({ timeout: 5000 }).catch(() => {});
      { const t = await p.locator(".toast").innerText().catch(() => ""), n = await p.getByRole("button", { name: "Assign cover" }).count(); ok(`${label}: cover request sent to Kai, and the class offers Assign cover`, /sent to .*Kai/.test(t) && n === 1, `${t} | ${n}`); }
      await inApp("/cover");
      const arranged = p.getByRole("region", { name: "Needs attention" }).locator(".reqcard", { hasText: askDate }).filter({ hasText: "12:30pm" });
      await arranged.waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: it shows as arranged by the owner for Ana`, /Arranged by Olivia Tan for Ana Lim/.test(await arranged.innerText().catch(() => "")) && /Waiting for replies/.test(await arranged.innerText().catch(() => "")));
      await arranged.getByRole("button", { name: "Assign someone" }).click();
      await dialog.getByRole("radio", { name: /Kai Wong/ }).check();
      await dialog.getByRole("button", { name: "Assign" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      const coveredHere = (t) => p.getByRole("region", { name: "Covered" }).locator(".reqcard", { hasText: askDate }).filter({ hasText: t });
      await coveredHere("12:30pm").waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: assigned from Cover requests`, (await coveredHere("12:30pm").count()) === 1);
      ok(`${label}: the one-step cover is listed as Covered too`, /Covered by Kai Wong/.test(await coveredHere("6:30pm").innerText().catch(() => "")));
      // Change who covers, then end cover, from the class.
      await inApp(`/classes/${arrangeClass.id}`);
      // Wait until the page has settled with the cover buttons (it can redraw just after loading).
      await p.waitForFunction(() => [...document.querySelectorAll(".actions button")].some((b) => b.textContent === "End cover"), null, { timeout: 10000 }).catch(() => {});
      await p.getByRole("button", { name: "End cover" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: a covered class offers Change cover and End cover, not Arrange cover`, (await p.getByRole("button", { name: "End cover" }).count()) === 1 && (await p.getByRole("button", { name: "Arrange cover" }).count()) === 0, `end=${await p.getByRole("button", { name: "End cover" }).count()} arrange=${await p.getByRole("button", { name: "Arrange cover" }).count()} url=${p.url()} head=${(await p.locator(".classhead").innerText().catch(() => "")).replace(/\n/g, " / ")} actions=${(await p.locator(".actions").allInnerTexts().catch(() => [])).join(" | ")} dialogs=${JSON.stringify(await p.locator('[role="dialog"] h2').allInnerTexts().catch(() => []))}`);
      await p.getByRole("button", { name: "Edit", exact: true }).click();
      await dialog.getByText(/is covering for Ana Lim/).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Edit says who's covering, and how to change or end it`, /Kai Wong is covering for Ana Lim\. Choose Ana Lim to end cover, or someone else to change it\./.test(await dialog.innerText()));
      await dialog.getByRole("combobox", { name: "Instructor" }).selectOption({ label: "Sam Lee" });
      ok(`${label}: picking Sam asks if it's cover, and starts on cover for Ana`, await dialog.getByRole("radio", { name: /Cover for Ana Lim/ }).isChecked());
      if (label === "desk") { await dialog.getByRole("group", { name: /Is Sam Lee covering/ }).scrollIntoViewIfNeeded().catch(() => {}); await shot("edit-cover"); }
      await dialog.getByRole("button", { name: "Save changes" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".classhead", { hasText: "Sam Lee" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Edit changed the cover to Sam`, /With Sam Lee\s*Cover\s*for Ana Lim/i.test(await p.locator(".classhead").innerText()));
      await p.getByRole("button", { name: "Change cover" }).click();
      await dialog.getByRole("radio", { name: /Kai Wong/ }).waitFor();
      ok(`${label}: Change cover offers others, not Sam or Ana`, (await dialog.getByRole("radio").count()) === 1);
      await dialog.getByRole("radio", { name: /Kai Wong/ }).check();
      if (label === "desk") await shot("change-cover");
      await dialog.getByRole("button", { name: "Change cover" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await p.locator(".classhead", { hasText: "Kai Wong" }).waitFor({ timeout: 5000 }).catch(() => {});
      { const t = await p.locator(".toast").innerText().catch(() => ""), h = await p.locator(".classhead").innerText(); ok(`${label}: Kai covers for Ana again instead of Sam`, /Kai Wong is covering instead of Sam Lee/.test(t) && /With Kai Wong\s*Cover\s*for Ana Lim/i.test(h), `${t} | ${h}`); }
      await inApp("/cover");
      await coveredHere("6:30pm").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Covered says Kai`, /Covered by Kai Wong/.test(await coveredHere("6:30pm").innerText().catch(() => "")));
      await coveredHere("6:30pm").getByRole("button", { name: "End cover" }).click();
      await dialog.waitFor();
      ok(`${label}: End cover says Ana teaches again`, /Ana Lim teaches this class again, instead of Kai Wong/.test(await dialog.innerText()));
      if (label === "desk") await shot("end-cover");
      await dialog.getByRole("button", { name: "End cover" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      await coveredHere("6:30pm").waitFor({ state: "detached", timeout: 5000 }).catch(() => {});
      ok(`${label}: cover ended: it leaves Covered`, (await coveredHere("6:30pm").count()) === 0 && /Cover ended\. Ana Lim is teaching again/.test(await p.locator(".toast").innerText().catch(() => "")));
      await inApp(`/classes/${arrangeClass.id}`);
      await p.locator(".classhead", { hasText: "Ana Lim" }).waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: Ana teaches it again, with Arrange cover back`, /With Ana Lim$/m.test(await p.locator(".classhead").innerText()) && (await p.getByRole("button", { name: "Arrange cover" }).count()) === 1);
      await inApp("/cover");
      await p.getByRole("button", { name: "Cover several classes" }).click();
      await dialog.getByRole("combobox", { name: "Who's away" }).selectOption({ label: "Ana Lim" });
      await dialog.getByLabel("From", { exact: true }).fill(B);
      await dialog.getByLabel("To", { exact: true }).fill(plusDays(B, 2));
      await dialog.getByRole("checkbox").nth(2).waitFor({ timeout: 8000 }).catch(() => {});
      ok(`${label}: Cover several classes lists Ana's three, ticked`, (await dialog.getByRole("checkbox", { checked: true }).count()) === 3);
      await dialog.getByRole("combobox", { name: "Who covers", exact: true }).selectOption(kaiId);
      ok(`${label}: Kai is marked busy for one of them`, /Kai Wong · busy for 1 class/.test(await dialog.getByRole("combobox", { name: "Who covers", exact: true }).innerText()) && (await dialog.locator(".cmrow .tag.warn", { hasText: "Busy then" }).count()) === 1);
      await dialog.getByRole("combobox", { name: /^Who covers .*, / }).nth(1).selectOption(samId);
      if (label === "desk") await shot("cover-many");
      await dialog.getByRole("button", { name: "Assign cover (3 classes)" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 5000 }).catch(() => {});
      ok(`${label}: it asks once about the clash, naming the class`, /at 9am: Kai Wong is also teaching/.test(await dialog.getByRole("alertdialog").innerText().catch(() => "")));
      await dialog.getByRole("button", { name: "Yes, go ahead" }).click();
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      { const who = await Promise.all(block.map(async (b) => { const x = await call(owner, "GET", `/sessions/${b.id}`); return `${x.instructorId === kaiId ? "Kai" : x.instructorId === samId ? "Sam" : "?"}:${x.coverForInstructorId === ana.id}`; }));
        ok(`${label}: the block is covered in one go: Kai, Sam, Kai, all for Ana`, /Cover assigned for 3 classes/.test(await p.locator(".toast").innerText().catch(() => "")) && who.join() === "Kai:true,Sam:true,Kai:true", who.join()); }
      // Ana's back early for the first two.
      const blockCard = async (i) => p.getByRole("region", { name: "Covered" }).locator(".reqcard", { hasText: await dayOf(block[i].id) }).filter({ hasText: "9am" });
      await (await blockCard(0)).waitFor({ timeout: 5000 }).catch(() => {});
      await (await blockCard(0)).locator(".pick").check();
      await (await blockCard(1)).locator(".pick").check();
      ok(`${label}: ticking two covered classes offers End cover for them`, /2 classes selected/.test(await p.getByRole("group", { name: "Selected classes" }).innerText().catch(() => "")));
      await p.getByRole("group", { name: "Selected classes" }).getByRole("button", { name: "End cover" }).click();
      await dialog.getByRole("heading", { name: "End cover for 2 classes?" }).waitFor({ timeout: 5000 }).catch(() => {});
      await dialog.getByRole("button", { name: "End cover" }).click();
      await dialog.getByRole("alertdialog").waitFor({ timeout: 3000 }).then(() => dialog.getByRole("button", { name: "Yes, go ahead" }).click()).catch(() => {});
      await dialog.waitFor({ state: "detached", timeout: 8000 }).catch(() => {});
      { const back = await Promise.all(block.map(async (b) => (await call(owner, "GET", `/sessions/${b.id}`)).instructorId === ana.id));
        ok(`${label}: cover ended on both together; the third stays covered`, /Cover ended for 2 classes/.test(await p.locator(".toast").innerText().catch(() => "")) && back.join() === "true,true,false", back.join()); }
      ok(`${label}: Cover requests fits`, await noHScroll());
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
