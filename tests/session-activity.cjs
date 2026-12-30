// Run from the repository root with Playwright installed. All requests stay in this fixture.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { existsSync } = require("node:fs");

const origin = "https://pitwall.test";
async function check(browser, blocked) {
  const page = await browser.newPage();
  const errors = [], packets = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(block => {
    localStorage.pw_token = "example";
    if (block) localStorage.pw_consent = JSON.stringify({ v: 1, analytics: false, media: false });
    window.WebSocket = class { constructor() { throw Error("use polling"); } };
  }, blocked);
  let analytics = true;
  await page.route("**/*", route => {
    const url = new URL(route.request().url()), path = url.pathname;
    if (url.origin !== origin) return route.abort();
    const json = body => route.fulfill({ json: body });
    if (path === "/config.js") return route.fulfill({ body: "", contentType: "application/javascript" });
    if (path === "/api/track") return route.fulfill({ path: "static/fixtures/track.json" });
    if (path === "/api/me") return json({ user: "driver", analytics });
    if (path === "/api/my/analytics/withdraw") { analytics = false; return json({ ok: true }); }
    if (path === "/api/t") { packets.push(route.request().postDataJSON()); return json({ ok: true }); }
    if (path === "/api/divisions") return json({ teams: { driver: 3 } });
    if (path === "/api/f3/standings") return json({
      season: "2027-01", constructors: [{ name: "driver", pos: 1, points: 962, history: [] }],
    });
    if (path === "/f3/api/snapshot") return json({
      cars: [{ owner: "driver", name: "driver#1", num: 1, pos: 3, laps: 37, tyre: "soft", wear: 0.2 }],
    });
    if (path === "/api/snapshot") return json({ t: 2, cars: [], phase: "break" });
    if (path.startsWith("/api/")) return json({});
    const file = route.request().isNavigationRequest() ? "static/index.html" : "static" + path;
    return existsSync(file) ? route.fulfill({ path: file }) : route.abort();
  });
  await page.goto(origin + "/team/driver");
  await page.getByText("962", { exact: true }).first().waitFor();
  assert.match(await page.locator("main").innerText(), /P3 · lap 37/i);
  assert.equal(await page.locator(".consent").count(), 0);
  await page.locator("#acct [data-a=menu]").waitFor();
  // Trigger a flush while interception is still attached to this document.
  const flushed = blocked ? null : page.waitForResponse(r => r.url() === origin + "/api/t");
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await flushed;
  await page.goto(origin + "/privacy");
  await page.locator("[data-withdraw]").click();
  await page.locator("[data-withdraw]").waitFor({ state: "detached" });
  assert.equal(analytics, false);
  const previous = packets.length;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  await page.reload();
  await page.locator("[data-export]").waitFor();
  assert.equal(packets.length, previous);
  assert.equal(packets.length > 0, !blocked);
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch();
  try { for (const blocked of [false, true]) await check(browser, blocked); }
  finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
