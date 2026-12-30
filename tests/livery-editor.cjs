// Serve static/ on localhost:8189 and run node tests/livery-editor.cjs with Playwright installed.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader"] });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.route("**/config.js", r => r.fulfill({ contentType: "application/javascript", body: "window.PITWALL_API = ''" }));
    let pending, stored, requests = 0;
    const png = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 32;
      canvas.getContext("2d").fillRect(0, 0, 16, 32);
      return canvas.toDataURL().split(",")[1];
    }), "base64");
    await page.route("**/api/**", r => {
      const req = r.request(), path = new URL(req.url()).pathname;
      const user = req.headers().authorization?.slice(7);
      const reply = json => r.fulfill({ json });
      if (path === "/api/login") return reply({ user: "bob", token: "bob" });
      if (path === "/api/me") return reply({ user, livery: stored ? "v1" : null });
      if (path === "/api/snapshot") return reply({ cars: [] });
      if (path === "/api/my/livery") return reply({ ok: true, livery: "v1" });
      if (path === "/api/my/livery/design") {
        if (req.method() === "POST") {
          stored = req.postDataJSON().design;
          if (pending) return pending.then(() => reply({ ok: true }));
          return reply({ ok: true });
        }
        if (!stored) return r.fulfill({ status: 404, json: {} });
        if (user === "bob") return reply({ design: { ...stored, images: [{ k: "shape", s: "star", name: "Bob's star", c: "#ffffff" }], decals: [stored.decals[0]] } });
        return reply({ design: stored });
      }
      if (path === "/api/livery/alice.png") {
        if (++requests === 1) return r.fulfill({ status: 503 });
        return r.fulfill({ contentType: "image/png", body: png });
      }
      return reply({});
    });
    await page.addInitScript(() => {
      localStorage.setItem("pw_token", "alice");
      localStorage.setItem("pw_consent", JSON.stringify({ v: 1, analytics: false, media: false }));
    });
    await page.goto("http://127.0.0.1:8189/livery.html");
    await page.waitForSelector("body[data-ready]");
    const finish = () => page.waitForFunction(() => !window.__lv.S.busy);
    const click = selector => page.locator(selector).click();
    const unsaved = async () => {
      assert.equal(await page.textContent("#status"), "Unsaved changes");
      assert.equal(await page.isEnabled("#save"), true);
    };
    await click('[data-shape="circle"]');
    await click("#save");
    await finish();
    assert.equal(await page.textContent("#status"), "Saved: this is on your car");
    await page.locator("#size").press("ArrowRight");
    await unsaved();
    await click("#undo");
    await click("#flip");
    await unsaved();
    await page.evaluate(() => { for (let i = 0; i < 8; i++) window.__lv.addShape("rect"); });
    let release;
    pending = new Promise(resolve => { release = resolve; });
    const posted = page.waitForRequest(req => req.url().endsWith("/api/my/livery/design") && req.method() === "POST");
    await click("#save");
    await posted;
    await click("#add-text");
    release();
    await finish();
    assert.equal(stored.images.length, 9);
    await unsaved();
    await click("#revert");
    await finish();
    assert.equal(await page.locator("#list [data-i]").count(), 9);
    assert.equal(await page.evaluate(() => window.__lv.S.images.length), 9);

    const imports = await page.evaluate(async b64 => {
      const file = new File([await (await fetch("data:image/png;base64," + b64)).blob()], "logo.png", { type: "image/png" });
      const lv = window.__lv;
      for (let i = 0; i < 9; i++) {
        const count = lv.S.layers.length;
        await lv.importFiles([file]);
        if (lv.S.layers.length !== count + 1) return i;
        lv.remove();
      }
      return 9;
    }, png.toString("base64"));
    assert.equal(imports, 9);
    assert.equal(await page.evaluate(async () => {
      const { liveryTexture } = await import("/js/three/livery.js");
      return !!(await liveryTexture("/api/livery/alice.png?v=v1"));
    }), true);
    assert.equal(requests, 2);
    await click('#acct [data-a="menu"]');
    await click('#acct [data-a="logout"]');
    await click('#acct [data-a="login"]');
    assert.equal(await page.locator("#list [data-i]").count(), 0);
    await page.fill("form [name=user]", "bob");
    await page.fill("form [name=pass]", "test-password");
    await click('form [type="submit"]');
    await page.getByText("Bob's star").first().waitFor();
    assert.equal(await page.isDisabled("#undo"), true);
    assert.equal(await page.isDisabled("#redo"), true);
    assert.deepEqual(errors, []);
    console.log("Livery edits, delayed saves, image limits, retry and account switch passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
