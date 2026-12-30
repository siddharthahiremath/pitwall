// Serve static/ on localhost:8189, then run node tests/discord-entry.cjs with Playwright installed.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  try {
    for (const signedIn of [false, true]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      let joined = false;
      if (signedIn) await page.addInitScript(() => localStorage.setItem("pw_token", "test-session"));
      await page.route("**/config.js", r => r.fulfill({ contentType: "application/javascript",
        body: 'window.PITWALL_API="https://race.test"' }));
      await page.route("https://race.test/**", r => {
        const path = new URL(r.request().url()).pathname;
        if (path === "/api/me") return r.fulfill({ json: { user: "W".repeat(16), verified: true } });
        if (path === "/api/my/discord") {
          if (r.request().postDataJSON().action === "refresh") joined = true;
          return r.fulfill({ json: { linked: true, state: joined ? "ready" : "join" } });
        }
        return r.fulfill({ json: {} });
      });
      await page.goto("http://127.0.0.1:8189/?fixtures", { waitUntil: "domcontentloaded" });
      await page.locator("#racebar:not([hidden])").waitFor({ state: "attached" });
      await page.evaluate(() => document.fonts.ready);
      const entry = page.locator("#topbar").getByRole("link", { name: "Discord", exact: true });
      async function checkHeader() {
        for (const width of [1440, 1281, 1121, 768, 390, 375, 320]) {
          await page.setViewportSize({ width, height: 800 });
          assert(await entry.isVisible());
          assert(await page.locator("#topbar").evaluate(el => {
            const menu = el.querySelector("#menubtn").getBoundingClientRect();
            const account = el.querySelector("#acct").lastElementChild.getBoundingClientRect();
            return el.scrollWidth <= innerWidth && account.right <= (menu.width ? menu.left : innerWidth);
          }), "Header overlap at " + width);
        }
      }
      await checkHeader();
      await entry.click();
      await page.locator(".driver-pass").waitFor();
      assert.equal(await entry.getAttribute("aria-current"), "page");
      await checkHeader();
      if (signedIn) {
        const invite = page.getByRole("link", { name: "Join Discord", exact: true });
        assert.match(await invite.getAttribute("href"), /^https:\/\/discord\.gg\//);
        // Simulate returning from Discord without contacting the real server.
        await invite.evaluate(a => a.addEventListener("click", e => e.preventDefault(), { once: true }));
        await invite.click();
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await page.getByRole("link", { name: "Open Discord" }).waitFor();
        assert(joined);
      } else {
        await page.getByRole("button", { name: "Create account" }).click();
        await page.getByRole("dialog", { name: "Start your team" }).waitFor();
      }
      await page.close();
    }
    console.log("Discord entry, signup and return checks passed");
  } finally { await browser.close(); }
})();
