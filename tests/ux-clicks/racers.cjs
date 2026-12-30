// Signed-in F1 journeys. Each test starts with the director showing another team.
const assert = require("node:assert/strict");

const editor = ".ed__code";
const versionList = ".ed [data-versions]";
const fileCode = "API = 3\n\ndef drive(state):\n    return {'line': 0}\n";
const practice = ui => ui.account("practice", "Practice");
const script = ui => ui.account("script", "My script");
const ownRow = ({ page, phone }) => page.locator(phone ? "#sheetbody .trow--own" : "#twl .trow--own").first();
const carPanel = phone => phone ? "#sheet" : "#card";

async function posted(page, path, action) {
  const [req] = await Promise.all([
    page.waitForRequest(r => r.method() === "POST" && new URL(r.url()).pathname === path),
    action(),
  ]);
  return req.postDataJSON();
}

// Upload submits as soon as a file is picked. Ordinary saves post the current text.
async function save(ui, label = "Deploy", upload = false) {
  const { page, click, file } = ui;
  const race = label === "Deploy";
  const code = upload ? fileCode : await page.locator(editor).inputValue();
  const payload = await posted(page, race ? "/api/my/bot" : "/api/practice/bot", () =>
    upload ? file("Upload .py", ".ed label:has(input[type=file])", {
      name: "driver.py", mimeType: "text/plain", buffer: Buffer.from(code),
    }) : click(label, ".ed [data-deploy]"));
  assert.equal(payload.code, code);
  await page.locator(".ed__status").filter({ hasText: race ? /swapped|deployed|queued/ : /running/ }).waitFor();
}

async function loadVersion(ui, starter = false) {
  const { page, select } = ui;
  const before = await page.locator(editor).inputValue();
  const value = starter ? "starter" : { index: 3 };
  if (!starter) await page.locator(versionList + " option").nth(3).waitFor({ state: "attached" });
  await select("Load a script", versionList, starter ? "API v3 starter" : "Saved timestamp", value);
  await page.locator(".ed__status").filter({ hasText: "Loaded for review" }).waitFor();
  assert.notEqual(await page.locator(editor).inputValue(), before);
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
  await account("setup", "Car setup");
  const sliders = page.locator('.modal input[type="range"]');
  await sliders.first().waitFor();
  if (count === 1 && locked) {
    await check("Open the setup controls", ".modal [name=locked]",
      "Starts from the first own car in this feed or all fives. Lock always starts clear.");
  }
  assert.equal(await sliders.count(), 5);
  assert.equal(await page.locator(".modal [name=locked]").isChecked(), false);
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
  if (locked) await click("Lock this setup", ".modal [name=locked]");
  const payload = await posted(page, "/api/my/setup", () => click("Save setup", ".modal [data-save]"));
  assert.equal(payload.locked, locked);
  assert.equal(Object.keys(original).filter(k => original[k] !== payload.levels[k]).length, count);
  const goal = count === 5 ? "Override all five setup levels" : locked ? "Apply a one-level manual override"
    : count ? "Save one level without a manual override" : "Remove the manual override";
  await check(goal, '.toast:has-text("Setup saved")', locked
    ? "Break or overnight only. Lock applies the change to v2/v3 cars. Save is disabled above 60 points."
    : "Break or overnight only. Without Lock the simulation uses bot setup or neutral levels.");
}

async function profile({ account, click }, draft = false) {
  await account("team", "My team");
  await click(draft ? "Review draft" : "Edit team page", "main [data-edit]");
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
    await ui.check("Upload and deploy a Python file", ".ed__status", "Choosing a file submits immediately.");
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
    await loadVersion(ui, true);
    await save(ui);
    await ui.check("Deploy the API v3 starter", ".ed__status", "Existing race script. Stop one click earlier to review.");
  });
  await race(async ui => {
    await script(ui);
    const code = await ui.page.locator(editor).inputValue();
    await ui.page.keyboard.insertText("# unsaved edit\n");
    await ui.select("Load a script", versionList, "Revert to opening version", "original", "Confirm replacement");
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
    await ui.check("Upload a practice file and run it", ".ed [data-stop]", "Selecting a file starts or restarts practice immediately.");
  });
  await run(async ui => {
    await practice(ui);
    await loadVersion(ui);
    await save(ui, "Run in practice");
    await ui.check("Test an archived race version", ".ed [data-stop]", "The picker shows race history. Practice has no separate version list.");
  });
  await run(async ui => {
    await ui.nav("Practice", "/practice");
    await ui.check("Open the live practice track", "#pill [data-act=practice]",
      "The navigation link opens the broadcast. Practice under Account opens the editor.");
    await ui.click("Run my bot here", "#pill [data-act=practice]");
    await save(ui, "Run in practice");
    await ui.click("Close", ".ed [data-close]");
    await ui.check("Run and watch the practice broadcast", ownRow(ui), "The director may still follow another car.");
    await followPractice(ui, "Start practice and follow your own car");
  });
  await run(async ui => {
    await ui.nav("Practice", "/practice");
    await followPractice(ui, "Follow a running practice car");
  }, { running: true });
  await run(async ui => {
    await practice(ui);
    await posted(ui.page, "/api/practice/stop", () => ui.click("Stop", ".ed [data-stop]"));
    await ui.check("Stop practice", '.ed__status:has-text("stopped")', "Stop removes the practice file. Copy changes first to keep them.");
  }, { running: true });
  await run(async ui => {
    await practice(ui);
    const code = await ui.page.locator(editor).inputValue();
    await ui.click("Close", ".ed [data-close]");
    await script(ui);
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.press("ControlOrMeta+a");
    await ui.page.keyboard.insertText(code);
    assert.equal(await ui.page.locator(editor).inputValue(), code);
    await save(ui);
    await ui.check("Promote practice edits to the race bot", ".ed__status", "Manual transfer. Copy before Close and paste into the focused race editor.");
  }, { running: true });

  for (const [count, locked] of [[1, true], [5, true], [1, false], [0, false]]) {
    await test("Car setup", "Racer", ui => setup(ui, count, locked), { phase: "break" });
  }

  await decisions(async ({ account, phone, click, check }) => {
    if (phone) await account("decisions", "Live decisions");
    else await click("Live decisions (car card)", "#card .decision-toggle");
    await check("Enable the private overlay", phone ? '#sheet [data-tab=car].on' : '#card .decision-toggle[aria-pressed=true]',
      "Requires an active owned car in this feed. Follow my bot also enables the overlay.");
    if (phone) await click("Car", "#sheet [data-tab=car]");
    await check("Read live F1 decision values", carPanel(phone) + " .decision-data",
      "Enabling collapses the mobile Car panel. Reopen it to see the values.");
  });
  await decisions(async ui => {
    await ui.click("Own timing row", ownRow(ui));
    await ui.click("Live decisions", carPanel(ui.phone) + " .decision-toggle");
    if (ui.phone) await ui.click("Car", "#sheet [data-tab=car]");
    await ui.check("Read a specific own car’s decisions", carPanel(ui.phone) + " .decision-data",
      "The mobile timing row opens Car. Enabling collapses it again.");
  });
  await decisions(async ({ phone, click, check, nav }) => {
    if (phone) {
      await click("Watch my team in F2", '#sheet a.watch-team[href*="race-b"]');
      await click("Car", "#sheet [data-tab=car].on");
    } else await nav("F2", "/race-b");
    await click("Live decisions", carPanel(phone) + " .decision-toggle");
    if (phone) await click("Car", "#sheet [data-tab=car]");
    await check("Read F2 decision values", carPanel(phone) + " .decision-data",
      "The mobile shortcut requires a known division and no F1 car. F3 uses the same steps.");
  }, { division: 2 });
  await decisions(async ({ phone, click, check, nav, account }) => {
    await nav("Practice", "/practice");
    if (phone) {
      await account("decisions", "Live decisions");
      await click("Car", "#sheet [data-tab=car].on");
    } else await click("Live decisions", "#card .decision-toggle");
    await check("Read a running practice bot’s decisions", carPanel(phone) + " .decision-data", "Requires an active practice car and fresh private data.");
  }, { running: true });

  await team(async ui => {
    await profile(ui);
    await ui.check("Open the profile editor", '[name=headline]:focus', "Owner only. The headline gets focus.");
    await ui.page.keyboard.insertText("Latest news");
    await publish(ui);
    await ui.check("Publish a new headline", '.team-intro h2:has-text("Latest news")');
  });
  await team(async ui => {
    await profile(ui);
    await ui.click("Introduction", ".team-intro [name=about]");
    await ui.page.keyboard.insertText("Pitwall drivers");
    await publish(ui);
    await ui.check("Publish an introduction", '.team-intro p:has-text("Pitwall drivers")', "An anthem or launch video alone takes the same number of clicks.");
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
    await ui.check("Publish all four profile fields", ".team-intro .team-media:nth-of-type(2)", "Headline autofocuses. Media links must use HTTPS.");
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
    await profile(ui, true);
    await publish(ui);
    await ui.check("Publish a saved draft", '[data-edit]:has-text("Edit team page")', "Replaces all fields, including blanks, and clears the local draft.");
  }, { draft: true });
  await team(async ui => {
    await profile(ui, true);
    await ui.click("Discard draft", ".team-intro [data-discard]");
    await ui.check("Discard a saved draft", '[data-edit]:has-text("Edit team page")', "Removes the draft on this device without confirmation.");
    assert.equal(await ui.page.evaluate(() => localStorage.getItem("pw_profile_draft:will")), null);
  }, { draft: true });
};
