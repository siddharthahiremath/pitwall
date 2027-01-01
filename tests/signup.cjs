// Serve static/ on localhost:8189 and run node tests/signup.cjs with Playwright installed.
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  try {
    for (const { path, config = "", preview } of [
      { path: "/livery.html" },
      { path: "/", config: "window.PITWALL_GOOGLE_ORIGIN = location.origin;" },
      { path: "/?fixtures" },
      { path: "/livery.html?preview=1#private", config: readFileSync("static/config.js", "utf8"), preview: true },
    ]) {
      const page = await browser.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", console.error);
      let googleLoads = 0;
      const requests = [];
      await page.route("**/config.js", r => r.fulfill({ contentType: "application/javascript",
        body: config + "\nwindow.PITWALL_API = 'https://race.test';" }));
      await page.route("https://race.test/**", r => {
        const url = new URL(r.request().url());
        if (url.pathname === "/api/track") return r.fulfill({ path: "static/fixtures/track.json" });
        if (url.pathname === "/api/auth/config") return r.fulfill({ json: {google_client_id:"test", google_signup_only:true} });
        if (url.pathname.startsWith("/api/signup")) {
          requests.push([url.pathname, r.request().postDataJSON()]);
          return r.fulfill({ json: { user:"driver", token:"test-token", verified:true } });
        }
        return r.fulfill({ json: {} });
      });
      await page.route("https://accounts.google.com/gsi/client", r => {
        if (++googleLoads === 1) return r.abort();
        return r.fulfill({ contentType:"application/javascript", body:`
          window.google = { accounts: { id: {
            initialize(opts) { this.callback = opts.callback; },
            renderButton(el) {
              el.innerHTML = '<button type="button">Test Google</button>';
              el.firstChild.onclick = () => this.callback({credential:"test"});
            }
          } } };
        ` });
      });
      await page.goto("http://127.0.0.1:8189" + path, {waitUntil:"domcontentloaded"});
      await page.locator('#acct [data-a="signup"]').click();
      if (preview) {
        const link = page.getByRole("link", { name: "Open pitwalls.live for Google sign-in" });
        assert.equal(await link.getAttribute("href"), "https://pitwalls.live/livery.html");
        assert.equal(googleLoads, 0, "must not load Google on a preview host");
        assert.equal(await page.locator("[name=pass]").isVisible(), false);
        await page.locator("[data-toggle]").click();
        assert(await link.isVisible());
        assert(await page.locator("[name=pass]").isVisible());
        assert.deepEqual(requests, []);
        await page.close();
        console.log(path, "passed");
        continue;
      }
      await page.locator("[data-retry]").click();
      await page.getByText("Test Google").click();
      assert.equal(await page.locator("[name=pass]").isVisible(), false);
      await page.locator("[name=user]").fill("driver");
      await page.locator(".auth-form [type=submit]").click();
      assert.equal(requests.length, 0);
      const analytics = path === "/";
      assert.equal(await page.locator("[name=analytics]").isChecked(), false);
      if (analytics) await page.locator("[name=analytics]").check();
      await page.locator("[name=agree]").check();
      await page.locator(".auth-form [type=submit]").click();
      await page.waitForFunction(() => localStorage.pw_token === "test-token");
      assert.deepEqual(requests, [["/api/signup/google", {user:"driver", credential:"test", agree:true, analytics}]]);
      await page.close();
      console.log(path, "passed");
    }
  } finally { await browser.close(); }
})();
