// Serve static/ on 127.0.0.1:8189. Uses fake accounts, never contacts a mail provider.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const origin = "http://127.0.0.1:8189";
(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    page.setDefaultTimeout(8000);
    const best = { tier: 2, race: "2027-01-08-1230", points: 28, at: 1798674608 };
    const report = { season: "2027-01", tier: 1, starts: 15, points: 109, best,
      rank: { position: 4, points: 340, rival: "7 points behind rival in P3." }, recent: [best] };
    let enabled = false, stops = 0;
    await page.route("**/config.js", r => r.fulfill({ contentType: "application/javascript",
      body: 'window.PITWALL_API="https://race.test"' }));
    await page.route(origin + "/recap*", r => r.fulfill({ contentType: "text/html", body: fs.readFileSync("static/index.html") }));
    await page.route("https://race.test/**", r => {
      const path = new URL(r.request().url()).pathname;
      if (path === "/api/me") return r.fulfill({ json: { user: "driver", verified: true, google_email_status: "saved" } });
      if (path === "/api/my/recap") {
        enabled = r.request().postDataJSON().enabled ?? enabled;
        return r.fulfill({ json: { enabled, report, eligible: true, sending: false } });
      }
      if (path === "/api/recap/unsubscribe") {
        assert.equal(r.request().postDataJSON().token, "x".repeat(43));
        stops++;
      }
      return r.fulfill({ json: {} });
    });
    await page.goto(origin + "/recap?fixtures#stop=" + "x".repeat(43));
    await page.getByRole("button", { name: "Unsubscribe" }).waitFor();
    assert.equal(stops, 0);
    assert(!page.url().includes("stop="));
    await page.getByRole("button", { name: "Unsubscribe" }).click();
    await page.getByText("Unsubscribe request processed").waitFor();
    assert.equal(stops, 1);
    await page.evaluate(() => localStorage.setItem("pw_token", "test-session"));
    await page.goto(origin + "/recap?fixtures");
    await page.getByText(report.rank.rival).waitFor();
    assert.equal(await page.getByText("Review race").getAttribute("href"), "/race/" + best.race + "?show=f2-results");
    assert.equal(await page.getByText("Qualifying", { exact: true }).getAttribute("href"), "/race/" + best.race + "?show=f2-grid");
    for (const width of [1280, 390, 320]) {
      await page.setViewportSize({ width, height: 880 });
      assert(await page.locator("main.race-recap").evaluate(el => el.scrollWidth <= el.clientWidth), "overflow at " + width);
      if (process.env.RECAP_SHOTS) await page.screenshot({ path: process.env.RECAP_SHOTS + width + ".png" });
    }
    assert.equal(enabled, false);
    await page.getByText("Email me my weekly recap").click();
    await page.getByText("Turn off emails").click();
    await page.getByText("Weekly email preference saved · Off").waitFor();
    assert.equal(enabled, false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
