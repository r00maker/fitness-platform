// Free trials switched off (SITE_TRIAL=off): builds the site that way, serves it with a stand-in
// API that records walkthrough requests, and checks that nothing offers a trial, every call to
// action books a walkthrough, old trial links land on the form, and the form sends its details.
// Rebuilds the normal way at the end. Usage: node trialoffcheck.mjs   (Playwright from NODE_PATH)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
const types = { ".html": "text/html", ".txt": "text/plain", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".webm": "video/webm" };

// The stand-in API: takes walkthrough requests (with the browser's CORS check) and keeps them.
const got = [];
const api = createServer((req, res) => {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST" };
  if (req.method === "OPTIONS") { res.writeHead(204, cors).end(); return; }
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => { if (req.url === "/v1/public/walkthrough") got.push(JSON.parse(body)); res.writeHead(204, cors).end(); });
}).listen(0);
const API = `http://127.0.0.1:${api.address().port}`;
const build = (env) => execFileSync("node", ["build.mjs"], { cwd: here, stdio: "ignore", env: { ...process.env, RENDER: "1", ...env } });
build({ SITE_TRIAL: "off", SITE_API_URL: API });
const site = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  const f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(0);
const base = `http://127.0.0.1:${site.address().port}`;
let failed = 0, passed = 0;
const ok = (label, cond, extra = "") => { if (cond) passed++; else failed++; console.log(`${cond ? "PASS" : "FAIL"} ${label}${!cond && extra ? `  (${extra})` : ""}`); };
const browser = await chromium.launch();
try {
  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 860 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    const ctx = await browser.newContext(opts);
    const p = await ctx.newPage();
    const errors = []; p.on("pageerror", (e) => errors.push(e.message));
    for (const page of ["index", "product", "pricing", "switching"]) {
      await p.goto(`${base}/${page}.html`);
      await p.waitForLoadState("networkidle");
      const text = await p.evaluate(() => document.body.innerText);
      const links = await p.evaluate(() => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href") ?? ""));
      ok(`${label} ${page}: no free trial offered`, !/free trial|14 days free|try .* free/i.test(text) && !links.some((h) => h.startsWith("trial.html")), (text.match(/.{0,30}(free trial|14 days free|try .* free).{0,30}/i) ?? [])[0]);
      ok(`${label} ${page}: a way to book a walkthrough`, links.some((h) => h.endsWith("#walkthrough")));
    }
    await p.goto(`${base}/pricing.html`);
    const planBtns = await p.locator("#plans a.btn").allInnerTexts().catch(() => []);
    ok(`${label}: each plan says Talk to us (${planBtns.join(", ")})`, planBtns.length > 0 && planBtns.every((t) => /^Talk to us about /.test(t)));
    await p.goto(`${base}/trial.html`);
    await p.waitForURL(/index\.html#walkthrough$/, { timeout: 5000 }).catch(() => {});
    ok(`${label}: an old trial link lands on the walkthrough form`, /index\.html#walkthrough$/.test(p.url()), p.url());
    // The form.
    const before = got.length;
    await p.locator("#join").scrollIntoViewIfNeeded();
    // Off-screen rather than display:none, since some bots skip fields that aren't displayed.
    const hp = await p.locator("#join input[name=website]").boundingBox();
    ok(`${label}: the bots' field is off-screen, out of people's way`, !!hp && hp.x + hp.width <= 0 && (await p.locator("#join input[name=website]").getAttribute("tabindex")) === "-1");
    await p.click("#join button[type=submit]");
    ok(`${label}: missing details are explained`, /Add your name/.test(await p.locator("#joinNote").innerText()) && got.length === before);
    await p.fill("#fName", "Olivia Tan");
    await p.fill("#fStudio", `Breathe Pilates ${label}`);
    await p.fill("#fEmail", "olivia@breathe.sg");
    await p.selectOption("#fLocs", "2 or 3");
    await p.click("#join button[type=submit]");
    await p.locator("#join .thanks").waitFor({ timeout: 5000 }).catch(() => {});
    ok(`${label}: sent, with a thank-you`, /Thanks, Olivia/.test(await p.locator("#join").innerText()));
    const sent = got.at(-1) ?? {};
    ok(`${label}: the request carries the details`, got.length === before + 1 && sent.name === "Olivia Tan" && sent.studio === `Breathe Pilates ${label}` && sent.email === "olivia@breathe.sg" && sent.locations === "2 or 3" && !sent.website, JSON.stringify(sent));
    ok(`${label}: no page errors${errors.length ? ` (${errors[0]})` : ""}`, errors.length === 0);
    await ctx.close();
  }
} finally {
  await browser.close();
  site.close(); api.close();
  build({});
}
ok("rebuilt with trials on: the trial page is back", readFileSync(join(dist, "index.html"), "utf8").includes('href="trial.html"'));
console.log(`${failed} failed of ${passed + failed}`);
process.exit(failed ? 1 : 0);
