// Serve static/ on localhost:8189 and run node tests/livery-png.cjs with Playwright installed.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors = [], logins = [], uploads = [];
    let livery = null, expired = false;
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/config.js", r => r.fulfill({
      contentType: "application/javascript", body: "window.PITWALL_API = 'https://race.test/'",
    }));
    await page.route("https://race.test/**", r => {
      const req = r.request(), path = new URL(req.url()).pathname;
      const auth = req.headers().authorization;
      if (path === "/api/auth/config") return r.fulfill({ json: { google_client_id: null } });
      if (path === "/api/login") {
        logins.push(path);
        return r.fulfill({ json: { user: "driver", token: "new-token" } });
      }
      if (path === "/api/me") return r.fulfill({ json: { user: auth ? "driver" : null, livery } });
      if (path === "/api/snapshot") return r.fulfill({ json: { cars: [] } });
      if (path === "/api/my/livery/design") return r.fulfill({ status: 404, json: {} });
      if (path === "/api/my/livery") {
        uploads.push({ auth, type: req.headers()["content-type"], body: req.postDataBuffer() });
        if (expired) return r.fulfill({ status: 401, json: { error: "log in first" } });
        if (uploads.length === 1) return r.fulfill({ status: 429, json: { error: "Try again shortly" } });
        livery = "abc123";
        return r.fulfill({ json: { ok: true, livery } });
      }
      if (path === "/api/my/livery/remove" && auth === "Bearer new-token") livery = null;
      return r.fulfill({ json: { ok: true, livery } });
    });
    await page.addInitScript(() => localStorage.setItem("pw_token", "saved-token"));
    await page.goto("http://127.0.0.1:8189/customizer.html", { waitUntil: "domcontentloaded" });
    await page.locator("#acct .acct__name").waitFor();
    await page.locator('[data-t="paint"]').click();
    await page.locator("#upng").click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.equal(await dialog.locator(".auth-form").count(), 0, "existing sessions must go straight to upload");
    const png = Buffer.from(await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = c.height = 512;
      c.getContext("2d").fillRect(0, 0, 128, 512);
      return c.toDataURL().split(",")[1];
    }), "base64");
    const choose = () => dialog.locator('input[type="file"]').setInputFiles({ name: "team.png", mimeType: "image/png", buffer: png });
    const upload = () => dialog.locator("[data-up]").click();
    await choose();
    await upload();
    await dialog.getByText("Try again shortly").waitFor();
    await upload();
    await dialog.locator("[data-rm]").waitFor();
    assert.deepEqual(logins, []);
    assert.deepEqual(uploads[1], { auth: "Bearer saved-token", type: "image/png", body: png });
    await dialog.locator("[data-close]").click();
    await page.locator("#mode").getByText(/PNG/).waitFor();

    await page.locator('#acct [data-a="menu"]').click();
    await page.locator('#acct [data-a="logout"]').click();
    await page.locator('#acct [data-a="login"]').waitFor();
    await page.locator("#upng").click();
    await dialog.locator("[name=user]").fill("driver");
    await dialog.locator("[name=pass]").fill("test-password");
    await dialog.locator("[type=submit]").click();
    await choose();
    await upload();
    await dialog.locator("[data-rm]:enabled").waitFor();
    assert.deepEqual(logins, ["/api/login"]);
    assert.deepEqual(uploads[2], { auth: "Bearer new-token", type: "image/png", body: png });
    await dialog.locator("[data-rm]").click();
    await dialog.locator("[data-rm]").waitFor({ state: "hidden" });
    assert.equal(livery, null);
    expired = true;
    await choose();
    await upload();
    await dialog.waitFor({ state: "hidden" });
    await page.locator('#acct [data-a="login"]').waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem("pw_token")), null);
    assert.deepEqual(errors, []);
    console.log("PNG upload, retry, logout, login continuation, removal and expiry passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
