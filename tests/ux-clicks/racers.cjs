// Signed-in F1 journeys. Each test starts with the director showing another team.
const assert = require("node:assert/strict");

const { readFile } = require("node:fs/promises");
const path = require("node:path");
const editor = ".ed__code";
const fileCode = "API = 4\n\ndef drive(state):\n    return {'line': 0}\n";
const practice = ui => ui.account("practice", "Practice bot");
const script = ui => ui.account("script", "My script");
const ownRow = ({ page, phone }) => page.locator(phone ? "#sheetbody .trow--own" : "#twl .trow--own").first();
const carPanel = phone => phone ? "#sheet" : "#card";

async function inspectFeed(click, feed, label) {
  await click("Garage", "#garage-toggle");
  await click(label + " decisions", '#driver-tools [data-feed="' + feed + '"]');
}

async function posted(page, path, action) {
  const [req] = await Promise.all([
    page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === path),
    action(),
  ]);
  return req.postDataJSON();
}

// Opening a file only changes the editor. The explicit deploy or run posts the reviewed code.
async function save(ui, label = "Deploy", upload = false) {
  const { page, click, file } = ui;
  const race = label === "Deploy";
  const code = upload ? fileCode : await page.locator(editor).inputValue();
  const endpoint = race ? "/api/my/bot" : "/api/practice/bot";
  if (upload) {
    const writes = [];
    const track = req => { if (req.method() === "POST" && new URL(req.url()).pathname === endpoint) writes.push(req.url()); };
    page.on("request", track);
    await file("Open .py", ".ed label:has(input[type=file])", {
      name: "driver.py", mimeType: "text/plain", buffer: Buffer.from(code),
    });
    await page.locator('.ed__status:has-text("driver.py")').waitFor();
    assert.equal(await page.locator(editor).inputValue(), code);
    page.off("request", track);
    assert.deepEqual(writes, []);
  }
  const payload = await posted(page, endpoint, () => click(label, ".ed [data-deploy]"));
  assert.equal(payload.code, code);
  await page.locator(".ed__status").filter({ hasText: race ? /swapped|deployed|queued/ : /running/ }).waitFor();
}

async function loadVersion(ui, api) {
  const { page, click } = ui;
  const before = await page.locator(editor).inputValue();
  let code;
  if (api) {
    code = await readFile(path.resolve(__dirname, "../../examples/v" + api + "_template.py"), "utf8");
    await page.route(url => url.pathname === "/api/template" && (url.searchParams.get("api") || "3") === String(api),
      route => route.fulfill({ json: { code } }));
  }
  if (api) await click("API v" + api + " starter", api === 3 ? "[data-load=starter3]" : "[data-load=starter]");
  else await click("Saved version", page.locator(".ed__history [data-load]").first());
  await page.locator(".ed__status").filter({ hasText: "Loaded for review" }).waitFor();
  const loaded = await page.locator(editor).inputValue();
  assert.notEqual(loaded, before);
  if (api) assert.equal(loaded, code);
}

// Extend only these scenarios with optional v4 telemetry and an active endurance race.
async function liveSnapshot(page) {
  const live = require("../../static/fixtures/state.json");
  await page.route(url => url.pathname.endsWith("/api/snapshot"), route => {
    const now = Date.now() / 1000;
    const long = new URL(route.request().url()).pathname.startsWith("/endurance/");
    const cars = live.cars.map(c => c.owner !== "will" ? c : {
      ...c, api: 4, parts: { front_wing_l: 0.4 }, et: 133, fuel: 32.5, fuel0: 105, emode: 2,
    });
    return route.fulfill({ json: { ...live, now, cars, endurance: { tiers: [1, 2, 3] },
      race: long ? { ...live.race, hours: 24, flag_by: now + 3600 } : live.race } });
  });
  // Wait for the next poll to offer the event in the navigation, even under the phone menu.
  await page.locator('#site-nav a[href="/endurance"]:not([hidden])').waitFor({ state: "attached" });
}

async function followPractice(ui, goal) {
  const { phone, click, check } = ui;
  // A timing row locks the selected car without switching from Map to a 3D camera.
  await click("Own timing row", ownRow(ui));
  await check(goal, carPanel(phone) + ' [data-lock][aria-pressed=true]',
    "Wait for the car to appear. Watch my car on mobile also selects Chase at the same click count.");
}

async function setup(ui, count, locked) {
  const { account, page, click, check } = ui;
  if (count === 0) await page.route(url => url.pathname === "/api/my/setup", route =>
    route.request().method() === "GET" ? route.fulfill({ json: { locked: true, available: true,
      levels: { downforce: 7, drag: 3, battery: 5, tyres: 5, weight: 5 } } }) : route.fallback());
  await account("setup", "Setup");
  const sliders = page.locator('.modal input[type="range"]');
  await sliders.first().waitFor();
  if (count === 1 && locked) {
    await check("Open the setup controls", ".modal [data-availability]",
      "The saved mode, point cost and availability are shown before editing.");
  }
  assert.equal(await sliders.count(), 5);
  if (!count) await page.locator('.setup-note:has-text("Manual")').waitFor();
  const original = {};
  for (const [index, field] of (await sliders.all()).entries()) {
    const name = await field.getAttribute("name");
    original[name] = Number(await field.inputValue());
    if (index >= count) continue;
    // A low value stays within the shared 60-point limit on both layouts.
    const { width, height } = await field.boundingBox();
    const x = original[name] > 1 ? 8 : Math.round(width * 0.3);
    await click(await field.getAttribute("aria-label"), field, { position: { x, y: Math.floor(height / 2) } });
  }
  const payload = await posted(page, "/api/my/setup", () => locked
    ? click("Apply manual setup", ".modal [data-save]") : click("Use bot setup", ".modal [data-bot]"));
  assert.equal(payload.locked, locked);
  assert.equal(Object.keys(original).filter(k => original[k] !== payload.levels[k]).length, count);
  const goal = count === 5 ? "Override all five setup levels with sliders" : locked ? "Apply a one-level manual override"
    : count ? "Save one level without a manual override" : "Remove the manual override";
  await check(goal, '.toast:has-text("Setup saved")', locked
    ? "Break or overnight only. The override applies to API v2 and later. Save is disabled above 60 points."
    : "Break or overnight only. Bot mode keeps the levels on file for later.");
}

async function profile({ account, page }) {
  await account("profile", "Edit profile");
  await page.locator("form.team-intro [name=headline]:focus").waitFor();
}

async function publish({ click, page }) {
  const fields = await page.locator("form.team-intro").evaluate(el => Object.fromEntries(new FormData(el)));
  const payload = await posted(page, "/api/my/profile", () => click("Publish team page", '[value="publish"]'));
  assert.deepEqual(payload, fields);
  await page.locator("main [data-edit]").waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem("pw_profile_draft:will")), null);
}

module.exports = async function racers(test) {
  const race = (fn, opts) => test("My script", "Racer", fn, opts);
  const run = (fn, opts) => test("Practice", "Racer", fn, opts);
  const decisions = (fn, opts) => test("Live decisions", "Racer", fn, opts);
  const team = (fn, opts) => test("Team profile", "Racer", fn, opts);

  await race(async ui => {
    await script(ui);
    await ui.check("Open race code and see bot output", ".ed__code:focus",
      "Existing script. The editor gets focus and displays the queued version first.");
    await ui.page.keyboard.insertText("# revised race code\n");
    await save(ui);
    await ui.check("Edit and deploy race code", ".ed__status", "Ctrl/⌘S also submits. A rejected hot swap keeps the old bot.");
  });
  await race(async ui => {
    await script(ui);
    await save(ui, "Deploy", true);
    await ui.check("Upload and deploy a Python file", ".ed__status", "Review the selected file in the editor before deploying.");
  });
  await race(async ui => {
    await script(ui);
    await loadVersion(ui);
    await ui.check("Review a saved version", ".ed__status", "Selecting a version replaces the editor text only.");
    await save(ui);
    await ui.check("Restore a saved race version", ".ed__status", "Deployment submits the selected code.");
  });
  await race(async ui => {
    await script(ui);
    await loadVersion(ui, 3);
    await save(ui);
    await ui.check("Deploy the API v3 starter", ".ed__status", "Existing race script. Stop one click earlier to review.");
  });
  await race(async ui => {
    await script(ui);
    await loadVersion(ui, 4);
    await ui.check("Review the API v4 damage starter", ".ed__status", "The editor loads the damage-aware template.");
    await save(ui);
    await ui.check("Deploy the API v4 starter", ".ed__status", "Existing race script.");
  });
  await race(async ui => {
    await ui.page.route("**/api/my/bot", route => route.request().method() === "POST"
      ? route.fulfill({ json: { swapped: true, relief: true } }) : route.fallback());
    await script(ui);
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.insertText("# endurance update\n");
    await save(ui);
    await ui.check("Queue a replacement driver for the endurance race", '.ed__status:has-text("next pit stop")',
      "Team entered in both events. The main race swaps immediately. Each endurance car changes at its next stop.");
  });
  await race(async ui => {
    await script(ui);
    const code = await ui.page.locator(editor).inputValue();
    await ui.page.keyboard.insertText("# unsaved edit\n");
    await ui.confirm("Revert", ".ed [data-load=original]", "Confirm replacement");
    await ui.check("Undo unsaved edits without closing", async () => {
      assert.equal(await ui.page.locator(editor).inputValue(), code);
    }, "Restores the editor’s opening text. Closing also discards unsaved edits without prompting.");
  });
  await race(async ui => {
    await script(ui);
    const [raceBot, practiceBot] = await Promise.all([
      posted(ui.page, "/api/my/bot", () => ui.click("Send it", ".first-drive [type=submit]")),
      ui.page.waitForRequest(r => r.url().endsWith("/api/practice/bot") && r.method() === "POST"),
    ]);
    assert.equal(raceBot.create_only, true);
    assert.deepEqual(practiceBot.postDataJSON(), raceBot);
    await ui.page.waitForURL(url => url.pathname === "/practice");
    await ui.check("Start a first driver and follow it in practice",
      ui.phone ? "#sheet [data-watch][aria-pressed=true]" : "#card [data-lock][aria-pressed=true]",
      "No race or practice script. Wait for the intro and keep both defaults. Each changed preset adds a click.");
  }, { fresh: true });
  await race(async ui => {
    await script(ui);
    await ui.click("Write my own script", ".first-drive [data-code]");
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.insertText("# first driver\n");
    await save(ui);
    await ui.check("Deploy a custom first race script", ".ed__status",
      "No race script. The intro advances automatically. Skip to setup adds one click.");
  }, { fresh: true });
  await race(async ui => {
    await ui.click("My script", "#center [data-act=script]");
    await ui.check("Open the editor during a break", ".ed__code:focus", "The F1 break panel offers direct access.");
  }, { phase: "break" });

  await run(async ui => {
    await practice(ui);
    await ui.check("Open practice code and lap log", ".ed__code:focus",
      "Shows practice code, otherwise race code or the starter. Practice must be open.");
    await ui.page.keyboard.insertText("# practice only\n");
    await save(ui, "Run in practice");
    await ui.check("Start a practice run", ".ed [data-stop]", "The editor stays open. The race script is unchanged.");
  });
  await run(async ui => {
    await practice(ui);
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.insertText("# revised practice\n");
    await save(ui, "Restart");
    await ui.check("Restart with revised practice code", ".ed [data-stop]", "Car already running.");
  }, { running: true });
  await run(async ui => {
    await practice(ui);
    await save(ui, "Run in practice", true);
    await ui.check("Upload a practice file and run it", ".ed [data-stop]", "Review the selected file before starting or restarting.");
  });
  await run(async ui => {
    await practice(ui);
    await loadVersion(ui);
    await save(ui, "Run in practice");
    await ui.check("Test an archived race version", ".ed [data-stop]", "The picker shows race history. Practice has no separate version list.");
  });
  await run(async ui => {
    await practice(ui);
    await loadVersion(ui, 4);
    await save(ui, "Run in practice");
    await ui.check("Test the API v4 starter in practice", ".ed [data-stop]", "The race script stays unchanged.");
  });
  await run(async ui => {
    await practice(ui);
    const code = await ui.page.locator(editor).inputValue();
    const payload = await posted(ui.page, "/api/practice/bot", () => ui.click("Run & follow", ".ed [data-run-follow]"));
    assert.equal(payload.code, code);
    await ui.page.waitForURL(url => url.pathname === "/practice");
    await ui.check("Run and watch the practice broadcast", "#pill [data-act=practice]");
    await ui.check("Start practice and follow your own car",
      carPanel(ui.phone) + ' .cc__h:has(.cc__nm:has-text("will")) [data-lock][aria-pressed=true]',
      "The broadcast locks onto the practice car as soon as it appears.");
  });
  await run(async ui => {
    await ui.nav("Practice track", "/practice");
    await ui.check("Open the live practice track", "#pill [data-act=practice]",
      "The navigation link opens the broadcast. The timing panel opens the editor.");
    await followPractice(ui, "Follow a running practice car");
  }, { running: true });
  await run(async ui => {
    await practice(ui);
    await posted(ui.page, "/api/practice/stop", () => ui.click("Stop", ".ed [data-stop]"));
    await ui.check("Stop practice", '.ed__status:has-text("stopped")', "Stop removes the practice file. Copy changes first to keep them.");
  }, { running: true });
  await run(async ui => {
    await practice(ui);
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.insertText("# race update\n");
    const code = await ui.page.locator(editor).inputValue();
    const sent = await posted(ui.page, "/api/my/bot", () =>
      ui.confirm("Deploy to race", ".ed [data-promote]", "Confirm race deployment"));
    assert.equal(sent.code, code);
    await ui.check("Promote practice edits to the race bot", '.ed__status:has-text("Race script swapped")',
      "Confirm to deploy the editor contents. The practice run stays unchanged.");
  }, { running: true });

  await test("Car setup", "Racer", async ui => {
    await ui.account("setup", "Setup");
    await ui.click("Grip", ".setup-panel [data-preset=grip]");
    const sent = await posted(ui.page, "/api/my/setup", () => ui.click("Apply manual setup", ".modal [data-save]"));
    assert.deepEqual(sent, { locked: true, levels: { downforce: 7, drag: 3, battery: 5, tyres: 5, weight: 5 } });
    await ui.check("Apply a setup preset", '.toast:has-text("Setup saved")', "Grip, Balanced and Speed each fill five sliders. Break or overnight only.");
  }, { phase: "break" });
  await test("Car setup", "Racer", async ui => {
    await ui.account("setup", "Setup");
    await ui.click("All levels", ".setup-panel [data-levels]");
    await ui.page.keyboard.insertText("6, 4, 3, 2, 7");
    const sent = await posted(ui.page, "/api/my/setup", () => ui.click("Apply manual setup", ".modal [data-save]"));
    assert.deepEqual(sent, { locked: true, levels: { downforce: 6, drag: 4, battery: 3, tyres: 2, weight: 7 } });
    await ui.check("Override all five setup levels", '.toast:has-text("Setup saved")',
      "Enter five numbers in slider order. Break or overnight only.");
  }, { phase: "break" });
  for (const [count, locked] of [[1, true], [5, true], [1, false], [0, false]]) {
    await test("Car setup", "Racer", ui => setup(ui, count, locked), { phase: "break", cohort: count === 5 ? "Variant" : "Baseline" });
  }

  await decisions(async ({ click, phone, check }) => {
    await inspectFeed(click, "/", "F1");
    await check("Enable the private overlay", phone ? '#sheet [data-tab=car].on' : '#card .decision-toggle[aria-pressed=true]',
      "Requires an active owned car in this feed.");
    await check("Read live F1 decision values", carPanel(phone) + " .decision-data",
      "Enabling opens the Car panel and reads the private feed.");
  });
  await decisions(async ui => {
    await ui.click("Own timing row", ownRow(ui));
    await ui.click("Live decisions", carPanel(ui.phone) + " .decision-toggle");
    await ui.check("Read a specific own car’s decisions", carPanel(ui.phone) + " .decision-data");
  });
  await decisions(async ({ click, phone, check }) => {
    await inspectFeed(click, "/race-b", "F2");
    await check("Read F2 decision values", carPanel(phone) + " .decision-data",
      "Requires a running car in F2. F3 uses the same steps.");
  }, { division: 2 });
  await decisions(async ({ phone, check, click }) => {
    await inspectFeed(click, "/practice", "Practice");
    await check("Read a running practice bot’s decisions", carPanel(phone) + " .decision-data", "Requires an active practice car and fresh private data.");
  }, { running: true });

  await decisions(async ({ phone, page, check, click }) => {
    await liveSnapshot(page);
    const poll = page.waitForRequest(r => {
      const url = new URL(r.url());
      return url.pathname === "/api/my/decisions" && url.searchParams.get("feed") === "/endurance";
    });
    await inspectFeed(click, "/endurance", "24h");
    await check("Read live endurance decisions", carPanel(phone) + " .decision-data",
      "The server offers the 24h event and an owned car is active in its first division.");
    await poll;
  });

  await test("Live racing", "Racer", async ui => {
    await liveSnapshot(ui.page);
    await ui.click("Own timing row", ownRow(ui));
    const panel = carPanel(ui.phone);
    await ui.check("Inspect damage and engine heat on my car", panel + ' .cc__dmg:has-text("OVERHEATING")',
      "Requires a live feed with per-part telemetry. Fuel and engine mode are in the same panel.");
    await ui.page.locator(panel + ' .cc__dml li:has-text("Front wing L"):has-text("40%")').waitFor();
    await ui.page.locator(panel + ' .kv:has-text("32.5 kg"):has-text("PUSH")').waitFor();
  });

  await team(async ui => {
    await profile(ui);
    await ui.check("Open the profile editor", '[name=headline]:focus', "Owner only. The headline gets focus.");
    await ui.page.keyboard.insertText("Latest news");
    await publish(ui);
    await ui.check("Publish a new headline", '.team-intro h2:has-text("Latest news")');
  });
  await team(async ui => {
    await ui.account("intro", "Edit introduction");
    await ui.page.locator("form.team-intro [name=about]:focus").waitFor();
    await ui.page.keyboard.insertText("Pitwall drivers");
    await publish(ui);
    await ui.check("Publish an introduction", '.team-intro p:has-text("Pitwall drivers")', "Opens the introduction field from Account.");
  });
  await team(async ui => {
    await profile(ui);
    await ui.page.locator("[name=headline]:focus").waitFor();
    await ui.page.keyboard.insertText("Race team");
    for (const [field, label, value] of [
      ["about", "Introduction", "Pitwall drivers"],
      ["anthem", "Team anthem", "https://example.com/anthem.mp3"],
      ["video", "Launch video", "https://example.com/launch.mp4"],
    ]) {
      await ui.click(label, '.team-intro [name="' + field + '"]');
      await ui.page.keyboard.insertText(value);
    }
    await publish(ui);
    await ui.check("Publish all four profile fields individually", ".team-intro .team-media:nth-of-type(2)", "Headline autofocuses. Media links must use HTTPS.");
  }, { cohort: "Variant" });
  await team(async ui => {
    await profile(ui);
    const values = ["Race team", "Pitwall drivers", "https://example.com/anthem.mp3", "https://example.com/launch.mp4"];
    // Deliver paste data to the focused input without touching the system clipboard.
    await ui.page.locator("form.team-intro [name=headline]:focus").evaluate((input, row) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", row);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, values.join("\t"));
    assert.deepEqual(await ui.page.locator("form.team-intro").evaluate(el => [...new FormData(el).values()]), values);
    await publish(ui);
    await ui.check("Publish all four profile fields", ".team-intro .team-media:nth-of-type(2)",
      "Blank profile. Paste a tab-separated row into the headline and review. Replacing existing values adds a confirmation.");
  });
  await team(async ui => {
    await profile(ui);
    await ui.page.locator("[name=headline]:focus").waitFor();
    await ui.page.keyboard.insertText("Local draft");
    await ui.click("Save draft on device", '.team-intro [value=draft]');
    await ui.check("Save a local headline draft", '[data-edit]:has-text("Review draft")', "Requires browser storage.");
    assert.match(await ui.page.evaluate(() => JSON.parse(localStorage.getItem("pw_profile_draft:will")).headline), /Local draft/);
  });
  await team(async ui => {
    await profile(ui);
    await publish(ui);
    await ui.check("Publish a saved draft", '[data-edit]:has-text("Edit team page")', "Replaces all fields, including blanks, and clears the local draft.");
  }, { draft: true });
  await team(async ui => {
    await profile(ui);
    await ui.click("Discard draft", ".team-intro [data-discard]");
    await ui.check("Discard a saved draft", '[data-edit]:has-text("Edit team page")', "Removes the draft on this device without confirmation.");
    assert.equal(await ui.page.evaluate(() => localStorage.getItem("pw_profile_draft:will")), null);
  }, { draft: true });
};
