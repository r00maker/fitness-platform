// Month on phones, for staff: the grid of days with dots, the chosen day's classes by name
// (with who teaches for admins and Front of House; only their own for instructors), choosing a
// day, moving months, Hour by hour, and computers keeping the full month grid.
const { chromium, devices } = require("playwright");
const path = require("path");
const fs = require("fs");
const outDir = path.join(__dirname, "pm");
fs.mkdirSync(outDir, { recursive: true });
const src = fs.readFileSync(path.join(__dirname, "..", "studio-calendar-preview.html"), "utf8").replace("  // MKT-JS-END", "  window.__t = (c) => eval(c);\n  // MKT-JS-END");
fs.writeFileSync(path.join(__dirname, "pm-test.html"), src);
const file = "file://" + path.join(__dirname, "pm-test.html");

(async () => {
  const browser = await chromium.launch();
  const results = [];
  const ok = (name, cond) => results.push([cond ? "PASS" : "FAIL", name]);
  for (const [label, opts] of [
    ["phone", { ...devices["iPhone 13"], colorScheme: "light" }],
    ["phone-dark", { ...devices["iPhone 13"], colorScheme: "dark" }],
    ["se", { ...devices["iPhone SE"], colorScheme: "light" }],
    ["desk", { viewport: { width: 1360, height: 900 }, colorScheme: "light" }],
  ]) {
    const p = await browser.newPage(opts);
    await p.addInitScript(() => { window.__quiet = true; });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    await p.goto(file);
    const desk = label === "desk";
    const ev = (code) => p.evaluate((c) => window.__t(c), code);
    const role = async (r) => { await p.evaluate((x) => document.querySelector(`#roles [data-role="${x}"]`).click(), r); await p.waitForTimeout(120); };
    const press = async (sel) => { await p.evaluate((s) => document.querySelector(s).click(), sel); await p.waitForTimeout(120); };
    const count = (sel) => p.locator(sel).count();
    const texts = (sel) => p.locator(sel).allTextContents();
    const noHScroll = () => p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    const month = async () => { await p.evaluate(() => (location.hash = "schedule")); await p.waitForTimeout(120); await press('#views [data-view="month"]'); };
    // What the preview's own rules say is on a day, for whoever is looking.
    const expected = (ymd) => ev(`visibleSessions().filter((s) => ymd(s.start) === "${ymd}").length`);

    await role("admin");
    await month();
    if (desk) {
      ok(`${label}: computers keep the full month grid`, (await count(".month .mc")) >= 28 && (await count(".pmonth")) === 0);
      ok(`${label}: class names in the grid`, (await count(".month .mchip")) > 0);
      const cells = await count(".month .mc");
      ok(`${label}: whole weeks, the last one too (${cells} days)`, cells % 7 === 0 && cells >= 35);
      const staff = await ev("Object.values(STAFF).map((n) => n.split(' ')[0])");
      const times = await texts(".month .mchip .mt");
      ok(`${label}: each class shows its time and who teaches`, times.length > 0 && times.every((t) => /\d(am|pm)/.test(t) && (t.includes("TBC") || staff.some((n) => t.includes(n)))));
      await role("instructor");
      await month();
      ok(`${label}: instructors see times without names`, (await texts(".month .mchip .mt")).every((t) => !t.includes("·")));
    } else {
      const today = await ev("ymd(NOW)");
      ok(`${label}: a grid of the month's days`, (await count(".pmonth .pmc")) >= 28);
      ok(`${label}: opens on today`, (await p.locator(".pmc.on").getAttribute("data-pmday")) === today && /Today/.test(await p.locator("#pmTitle").textContent()));
      const rows = await count(".pmrow");
      ok(`${label}: today's classes listed (${rows})`, rows > 0 && rows === (await expected(today)));
      const names = await texts(".pmrow .nm");
      const subs = await texts(".pmrow .s");
      ok(`${label}: admins see class names (${names[0]})`, names.every((n) => n.trim().length > 2));
      const staff = await ev("Object.values(STAFF)");
      ok(`${label}: admins see who teaches`, subs.every((s) => s.includes("TBC") || staff.some((n) => s.includes(n))));
      ok(`${label}: more than one instructor shown`, new Set(subs.map((s) => staff.find((n) => s.includes(n)))).size > 1);
      ok(`${label}: no sideways scrolling`, await noHScroll());
      await p.screenshot({ path: path.join(outDir, `${label}-admin.png`), fullPage: true });

      // Choose another day.
      const other = await ev("ymd(addDays(day(NOW), 1))");
      await press(`[data-pmday="${other}"]`);
      ok(`${label}: tapping a day chooses it`, (await p.locator(".pmc.on").getAttribute("data-pmday")) === other && (await count(".pmrow")) === (await expected(other)));
      ok(`${label}: only one day chosen`, (await count(".pmc.on")) === 1 && (await count('.pmc[aria-pressed="true"]')) === 1);

      // A class opens.
      await press(".pmrow");
      ok(`${label}: tapping a class opens it`, await p.locator(".drawer.open, #drawer:not([hidden]), .drawer[aria-hidden='false']").count() > 0 || await ev("state.openId !== null && state.openId !== undefined"));
      await ev("closeDrawer()");

      // Next month: picks the first day with classes, and the heading says the month.
      await press("#next");
      const ch = await p.locator(".pmc.on").getAttribute("data-pmday");
      const nextMonth = await ev("MONTH_FULL[(NOW.getMonth() + 1) % 12]");
      ok(`${label}: next month (${ch})`, (await p.locator("#rangeLabel").textContent()).startsWith(nextMonth) && (await count(".pmrow")) === (await expected(ch)));
      ok(`${label}: chosen day is in that month`, !(await p.locator(".pmc.on").getAttribute("class")).includes("out"));
      await press("#today");
      ok(`${label}: Today comes back to today`, (await p.locator(".pmc.on").getAttribute("data-pmday")) === today);

      // An empty or closed day says so.
      const closed = await ev("(() => { for (let i = 0; i < 40; i++) { const d = addDays(day(NOW), i); if (closedFor(d).length && sameDay(d, d)) return ymd(d); } return ''; })()");
      if (closed) {
        await press(`[data-pmday="${closed}"]`);
        const n = await count(".pmrow");
        ok(`${label}: a closed day is marked (${closed})`, (await count(".pmhead .closedtag")) > 0 && (n > 0 || /closed/.test(await p.locator(".pmempty").textContent())));
        await press("#today");
      }

      // Hour by hour opens the day view on the chosen day.
      await press(`[data-pmday="${other}"]`);
      await press("#pmHours");
      ok(`${label}: Hour by hour opens the day`, (await ev("state.view")) === "day" && (await ev("ymd(state.anchor)")) === other && (await count(".pmonth")) === 0);
      await press('#views [data-view="month"]');
      ok(`${label}: back to month keeps the day`, (await p.locator(".pmc.on").getAttribute("data-pmday")) === other);
      await press("#today");

      // Filters apply to the dots and the list.
      await ev(`state.instr = "${await ev("ME.instructor")}"; render();`);
      const fsubs = await texts(".pmrow .s");
      ok(`${label}: instructor filter applies`, fsubs.every((s) => s.includes("Ana")));
      await ev(`state.instr = ""; render();`);

      // Front of House sees the same names.
      await role("foh");
      await month();
      ok(`${label}: Front of House sees who teaches`, (await texts(".pmrow .s")).some((s) => staff.some((n) => s.includes(n))));

      // Instructors: only their own classes.
      await role("instructor");
      await month();
      const own = await ev("SESSIONS.filter((s) => s.status === 'scheduled' && s.instr === ME.instructor && ymd(s.start) === ymd(NOW)).length");
      ok(`${label}: instructors see their own classes (${own})`, (await count(".pmrow")) === own);
      const isubs = await texts(".pmrow .s");
      ok(`${label}: instructors aren't shown other instructors`, isubs.every((s) => !staff.some((n) => s.includes(n))));
      ok(`${label}: instructors see class names`, (await texts(".pmrow .nm")).every((n) => n.trim().length > 2));
      const myDots = await ev("visibleSessions().filter((s) => s.start.getMonth() === NOW.getMonth()).length");
      const dots = await p.evaluate(() => [...document.querySelectorAll(".pmc:not(.out) .pmdots")].reduce((a, el) => a + el.querySelectorAll("i").length + Number((el.querySelector("em")?.textContent || "+0").slice(1)), 0));
      ok(`${label}: a dot for each of their classes this month (${dots}/${myDots})`, dots === myDots);
      // A day off says so.
      const off = await ev("(() => { for (let i = 1; i < 28; i++) { const d = addDays(day(NOW), i); if (!visibleSessions().some((s) => sameDay(s.start, d)) && !closedFor(d).length) return ymd(d); } return ''; })()");
      if (off) { await press(`[data-pmday="${off}"]`); ok(`${label}: a day off says so`, /not teaching/.test(await p.locator(".pmempty").textContent())); }
      ok(`${label}: no sideways scrolling (instructor)`, await noHScroll());
      await press("#today");
      await p.screenshot({ path: path.join(outDir, `${label}-instructor.png`), fullPage: true });

      // Clients keep their date strip.
      await role("client");
      await p.evaluate(() => (location.hash = "schedule")); await p.waitForTimeout(120);
      ok(`${label}: clients keep the date strip`, (await count(".pbstrip")) === 1 && (await count(".pmonth")) === 0);
    }
    ok(`${label}: no page errors${errors.length ? ` (${errors[0]})` : ""}`, errors.length === 0);
    await p.close();
  }
  await browser.close();
  for (const [r, n] of results) console.log(r, n);
  const failed = results.filter(([r]) => r === "FAIL").length;
  console.log(`${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
