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
      if (path === "/api/auth/config") return reply({ google_signup_only: true, google_client_id: "test" });
      if (path === "/api/signup/google") return reply({ user: "gina", token: "gina", verified: true });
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
      if (path === "/api/my/garage") return reply({ garage: { banner: user.toUpperCase() } });
      if (path === "/api/garage/bob.json") {
        const variant = Number(new URL(req.url()).searchParams.get("v"));
        return reply({ main: "#ff8800", floor: "#098702", variant, banner: "GALAXY" });
      }
      return reply({});
    });
    await page.addInitScript(() => {
      // Exercise the site's Google-only signup flow without loading an external SDK.
      let choose;
      window.google = { accounts: { id: {
        initialize(options) { choose = options.callback; },
        renderButton(host) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Test Google";
          button.onclick = () => choose({ credential: "local-fixture" });
          host.append(button);
        },
      } } };
      localStorage.setItem("pw_token", "alice");
      localStorage.setItem("pw_consent", JSON.stringify({ v: 1, analytics: false, media: false }));
    });
    await page.goto("http://127.0.0.1:8189/customizer.html");
    await page.waitForSelector("body[data-ready]");
    assert.equal(await page.inputValue("#g-banner"), "ALICE");
    assert.equal(await page.isDisabled("#g-save"), true);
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
    await page.waitForFunction(() => document.querySelector("#g-banner").value === "BOB");
    assert.equal(await page.isDisabled("#g-save"), true);

    // Drive the live paddock with one pit slot and the version from the race feed.
    const look = await page.evaluate(async () => {
      const { paddock } = await import("/js/three/paddock.js");
      const T = window.__lv.THREE, scene = new T.Scene(), camera = new T.PerspectiveCamera();
      const update = paddock({ scene, pit: { boxes: [{ heading: 0, x: 0, y: 0, slot: 0 }] },
        addPt() {}, audience: { batch: () => ({ add() {}, build() {}, uniform() {} }) },
        noise: "", wet: { value: 0 }, random: () => 0.5, mobile: true });
      const car = { owner: "bob", color: "#000088", slot: 0 };
      const read = () => {
        const instances = scene.children.filter(m => m.isInstancedMesh);
        const image = scene.getObjectByName("Team identifiers").material.map.image;
        return [image.toDataURL(), JSON.stringify(instances.map(m => m.instanceColor?.array)),
          JSON.stringify(instances.map(m => m.instanceMatrix.array))];
      };
      update([car], 0, camera, 640);
      const before = read();
      car.gar = "1";
      update([car], 2, camera, 640);
      let after = read();
      for (let i = 0; i < 50 && after[0] === before[0]; i++) {
        await new Promise(resolve => setTimeout(resolve, 20));
        update([car], 4 + 2 * i, camera, 640);
        after = read();
      }
      car.gar = null;
      update([car], 120, camera, 640);
      return { changed: after.map((x, i) => x !== before[i]), restored: read().every((x, i) => x === before[i]) };
    });
    assert.deepEqual(look, { changed: [true, true, true], restored: true });
    await click('#acct [data-a="menu"]');
    await click('#acct [data-a="logout"]');
    await click('#acct [data-a="signup"]');
    await page.getByText("Test Google").waitFor();
    assert.equal(await page.isVisible("form [name=pass]"), false);
    await page.fill("form [name=user]", "gina");
    await page.check("form [name=agree]");
    await page.getByText("Test Google").click();
    await page.locator("#acct").getByText("gina").waitFor();
    assert.deepEqual(errors, []);
    console.log("Livery edits, delayed saves, image limits, retry and account switch passed");
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
