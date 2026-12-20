// The password screen (SITE_PASSWORD_SHA256): builds the site with a test password, serves it on
// localhost (the check needs a secure page for the browser's hashing), and checks nothing shows
// until the right password is entered, and that it's remembered. Rebuilds without it at the end.
// Usage: node gatecheck.mjs   (Playwright from NODE_PATH)
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { extname, join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium, devices } = createRequire(import.meta.url)("playwright");
const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
const PASSWORD = "424242";
const build = (env) => execFileSync("node", ["build.mjs"], { cwd: here, stdio: "ignore", env: { ...process.env, RENDER: "1", ...env } });
build({ SITE_PASSWORD_SHA256: createHash("sha256").update(PASSWORD).digest("hex") });
const types = { ".html": "text/html", ".txt": "text/plain", ".mp4": "video/mp4", ".jpg": "image/jpeg", ".webm": "video/webm" };
const server = createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p === "/") p = "/index.html";
  const f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f)) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "content-type": types[extname(f)] ?? "application/octet-stream" }).end(readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}`;
let failed = 0, passed = 0;
const ok = (label, cond) => { if (cond) passed++; else failed++; console.log(`${cond ? "PASS" : "FAIL"} ${label}`); };
const browser = await chromium.launch();
try {
  for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 800 } }], ["phone", { ...devices["iPhone 13"] }]]) {
    const ctx = await browser.newContext(opts);
    const p = await ctx.newPage();
    const errors = []; p.on("pageerror", (e) => errors.push(e.message));
    for (const page of ["index", "trial", "pricing"]) {
      await p.goto(`${base}/${page}.html`);
      await p.waitForSelector("#gate");
      ok(`${label} ${page}: the password screen, and nothing else`, (await p.locator("#gate").isVisible()) && !(await p.locator("header, main, footer").first().isVisible()));
    }
    ok(`${label}: search engines told to stay out`, (await p.locator('meta[name="robots"][content*="noindex"]').count()) === 1);
    await p.fill("#gatePw", "123456");
    await p.click("#gate button");
    await p.waitForTimeout(150);
    ok(`${label}: a wrong password says so and stays locked`, /not the password/.test(await p.locator("#gateErr").textContent()) && (await p.locator("#gate").count()) === 1);
    await p.fill("#gatePw", PASSWORD);
    await p.press("#gatePw", "Enter");
    await p.waitForSelector("#gate", { state: "detached" });
    ok(`${label}: the right password shows the page`, await p.locator("main, header").first().isVisible());
    await p.goto(`${base}/index.html`);
    await p.waitForTimeout(200);
    ok(`${label}: remembered on this device`, (await p.locator("#gate").count()) === 0 && await p.locator("main, header").first().isVisible());
    ok(`${label}: nothing wider than the screen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
    ok(`${label}: no page errors${errors.length ? ` (${errors[0]})` : ""}`, errors.length === 0);
    await ctx.close();
  }
  const robots = await (await fetch(`${base}/robots.txt`)).text();
  ok("robots.txt keeps search engines out", /Disallow: \//.test(robots));
  ok("the password itself isn't in the pages", !readFileSync(join(dist, "index.html"), "utf8").includes(PASSWORD));
} finally {
  await browser.close();
  server.close();
  build({});
}
ok("without the setting, no password screen", !readFileSync(join(dist, "index.html"), "utf8").includes("skedoo-site-unlocked") && /Allow: \//.test(readFileSync(join(dist, "robots.txt"), "utf8")));
console.log(`${failed} failed of ${passed + failed}`);
process.exit(failed ? 1 : 0);
