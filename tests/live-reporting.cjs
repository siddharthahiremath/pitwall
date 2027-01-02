// From the repo root, run node tests/live-reporting.cjs with Playwright and Chromium installed.
// Exercise the actual router, poller and UI. No network or running race server needed.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { existsSync } = require("node:fs");

const origin = "https://pitwall.test";
const state = require("../static/fixtures/state.json");
state.cars = state.cars.slice(0, 2);
state.cars.forEach((c, i) => Object.assign(c, {
  name: c.owner + "#1", num: 1, s: 3500, laps: i ? 20 : 22, lead: i ? 125 : 0, int: i ? 125 : null,
}));
state.quali = { [state.cars[0].name]: 67, [state.cars[1].name]: 68, "otherDivision#1": 60 };
const race_id = "2026-12-30-1400";
const race = { race_id, type: "classic", at: Date.parse("2026-12-30T18:55:00Z") / 1000, laps: 50 };
const winner = { pos: 1, car: "bravo#1", owner: "bravo", laps: 50, time: 3002, classified: true };
const runner = { pos: 2, car: "alpha#1", owner: "alpha", laps: 50, time: 3000, penalty: 5, classified: true };
const grid = { grid: [winner, runner], times: { "bravo#1": 73, "alpha#1": 60 } };
let result = {
  results: { ...race, rows: [winner, runner] },
  race_b: { ...race, rows: [winner, { ...runner, laps: 49, penalty: 35.95000000000023 }] },
};
let points = 15;
let endurance = [], eventNow;

async function check(browser) {
  const page = await browser.newPage({ timezoneId: "Asia/Tokyo", viewport: { width: 1450, height: 900 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.pw_token = "example";
    localStorage.pw_consent = JSON.stringify({ v: 1, analytics: false, media: false });
    localStorage.pw_quality = "low";
    window.WebSocket = class { constructor() { throw Error("force polling"); } };
    const interval = window.setInterval;
    window.setInterval = (fn, delay, ...args) => {
      if (delay === 15000) window.refreshSchedule = fn;
      return interval(fn, delay, ...args);
    };
  });
  await page.route("**/*", route => {
    const u = new URL(route.request().url()), a = u.pathname;
    if (u.origin !== origin) return route.abort();
    if (a === "/config.js") return route.fulfill({ body: "", contentType: "application/javascript" });
    if (a === "/api/track") return route.fulfill({ path: "static/fixtures/track.json" });
    if (a.endsWith("/api/track")) return route.fulfill({ status: 404, json: { error: "inactive" } });
    if (a === "/api/snapshot") return route.fulfill({ json: { ...state, now: eventNow ?? Date.now() / 1000 } });
    if (a === "/api/me") return route.fulfill({ json: { user: "viewer", verified: true } });
    if (a === "/api/my/bot") return route.fulfill({ json: { code: "API = 4" } });
    if (a === "/api/divisions") return route.fulfill({ json: { teams: { viewer: 2 } } });
    if (a === "/api/schedule") return route.fulfill({ json: { live_estimates: true, endurance, races: [
      { race_id, state: "done", type: "classic", quali_at: race.at },
      { race_id: state.race.race_id, state: "live", phase: "race", type: "classic", quali_at: race.at + 5000 },
    ] } });
    if (a === "/api/standings") return route.fulfill({ json: {
      season: "2026-12", races: [race_id], constructors: [{ name: "bravo", pos: 1, points }],
    } });
    if (a === "/api/results") return route.fulfill({ json: u.searchParams.get("race") === race_id ? result : {} });
    if (a.includes("/api/")) return route.fulfill({ json: {} });
    const path = route.request().isNavigationRequest() ? "static/index.html" : "static" + a;
    return existsSync(path) ? route.fulfill({ path }) : route.fulfill({ status: 404, body: "" });
  });

  await page.goto(origin + "/schedule");
  await page.locator(".rc.card--on .rc__win").last().waitFor();
  assert.match(await page.locator(".rc.card--on").innerText(), /SID 1\s+on pole/i);
  assert.match(await page.locator(".rc__win").first().innerText(), /won by 3.0 s/);
  assert.match(await page.locator(".sc2__pts").textContent(), /^15/);
  result.f3 = { ...race, rows: [{ ...winner, laps: 48, time: null }] };
  points = 30;
  await page.evaluate(() => window.refreshSchedule());
  assert.match(await page.locator(".sc2__pts").textContent(), /^30/);
  assert.match(await page.locator(".sched").first().innerText(), /F3:/);

  await page.goto(origin + "/race/" + race_id);
  await page.locator("table").first().waitFor();
  assert.match(await page.locator("main .report-title").innerText(), /Thu, Dec 31/);
  const times = await page.locator("main tbody td:nth-child(4)").allTextContents();
  assert.deepEqual(await page.locator(".classification .chip--alert").allTextContents(), ["+5s", "+35.95s"]);
  assert.deepEqual(times, ["50:02.000", "+3.000", "50:02.000", "+1 lap", "—"]);

  result = { quali: grid, race_b: result.race_b };
  await page.reload();
  await page.locator("table").first().waitFor();
  assert.match(await page.locator("main").innerText(), /F2 results/);
  assert.equal(await page.getByText("Watch F1").getAttribute("href"), "/");

  await page.goto(origin + "/practice");
  await page.locator("#acct [data-a=menu]").waitFor();
  assert.match(await page.locator("#acct").innerText(), /viewer/i);

  await page.goto(origin + "/");
  await page.locator("#twl .trow").nth(1).waitFor();
  await page.locator("[data-mode=leader]").click();
  await page.locator("#twl").getByText("+2 LAPS", { exact: true }).waitFor();
  const radio = await page.evaluate(async () => {
    const { ingest, S } = await import("/js/store.js");
    const prev = S.latest;
    ingest({ ...prev, radio: [{ id: 42, car: S.selected, x: "Final lap" }] });
    const before = S.radio.length;
    ingest({ ...prev, radio: [], race: { ...prev.race, race_id: "2026-12-31-1400" } });
    return [before, S.radio.length];
  });
  assert.deepEqual(radio, [1, 0]);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.reload();
  assert.equal(await page.locator("a.watch-team").getAttribute("href"), "/race-b?watch=mine");

  result = { endurance: true, quali: grid, race_b_quali: grid };
  await page.goto(origin + "/race/" + race_id);
  assert.equal(await page.getByText("Watch F1").getAttribute("href"), "/endurance");
  assert.equal(await page.getByText("Watch F2").getAttribute("href"), "/endurance-f2");
  assert.doesNotMatch(await page.locator("main").innerText(), /\+-/);
  result = { results: { ...race, endurance: true, event: "24 Hours of Pitwalls", points_x: 0, rows: [{ ...winner, points: 0 }] } };
  await page.reload();
  await page.locator("main .classification").first().waitFor();
  assert.match(await page.locator("main .report-title").innerText(), /No championship points/);
  assert.equal(await page.locator("main .classification .points").count(), 0);
  // A single event, including on dates when the local clock differs from Pacific.
  const start = Date.parse("2027-01-01T08:00:00Z") / 1000;
  const special = { race_id: "2027-01-01-0000", event: "24 Hours of Pitwalls", state: "next", points_x: 0,
    start_at: start, flag_at: start + 86400, grid_at: start - 300, reveal_at: start - 900, refuel_kg_s: 8 };
  endurance = [special];
  state.endurance = { start_at: start, tiers: [] };
  eventNow = start - 3600;
  await page.addInitScript(ms => { Date.now = () => ms; }, eventNow * 1000);
  await page.goto(origin + "/schedule");
  const card = page.locator("section.special");
  await card.waitFor();
  assert.match(await card.innerText(), /24 Hours of Pitwalls/);
  assert.match(await card.innerText(), /No championship points/);
  assert.match(await card.innerText(), /viewer, you’re invited. Eligible bots enter automatically/);
  assert.match(await card.innerText(), /Jan 1.*5:00 PM.*Jan 2.*5:00 PM/);
  assert.match(await card.innerText(), /Refueling at 8 kg\/s/);
  assert.equal(await card.locator(".countdown").textContent(), "1:00:00");
  assert.equal(await card.getByRole("link", { name: /Watch/ }).count(), 0);
  assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  const shortcut = page.locator(".nav-endurance");
  await page.waitForSelector('.nav-endurance[href="/schedule"]:not([hidden])', { state: "attached" });
  await card.getByRole("button", { name: "My script" }).click();
  await page.locator(".ed__code").waitFor();
  await page.keyboard.press("Escape");
  state.endurance = { tiers: [2] };
  endurance = [{ ...special, state: "live", name: "Classic", length_km: 4.73,
    outline: [[0,0],[0,80],[40,100],[100,20]], divisions: [{ name: "F2", url: "/endurance-f2", lap: 4, phase: "race" }] }];
  eventNow = start + 3600;
  await page.evaluate(ms => { Date.now = () => ms; }, eventNow * 1000);
  await page.evaluate(() => window.refreshSchedule());
  assert.equal(await card.locator(".countdown").textContent(), "23:00:00");
  assert.equal(await card.locator(".special__invite").count(), 0);
  assert.equal(await card.getByText(/Watch F2/).getAttribute("href"), "/endurance-f2");
  await page.waitForSelector('.nav-endurance[href="/endurance-f2"]:not([hidden])', { state: "attached" });
  endurance[0].divisions = [1, 2, 3].map(t => ({
    name: "F" + t, url: t === 1 ? "/endurance" : "/endurance-f" + t, phase: "race", lap: 1054, leader: "a_long_team_name#2",
  }));
  await page.setViewportSize({ width: 320, height: 720 });
  await page.evaluate(() => window.refreshSchedule());
  assert.equal(await card.getByRole("link", { name: /Watch/ }).count(), 3);
  assert.equal(await card.evaluate(el => el.scrollWidth <= el.clientWidth), true);
  delete state.endurance;
  endurance[0].state = "finalizing";
  await page.evaluate(() => window.refreshSchedule());
  assert.match(await card.innerText(), /Finalizing results/);
  assert.equal(await card.getByText(/Watch F2/).count(), 0);
  endurance[0].state = "done";
  await page.evaluate(() => window.refreshSchedule());
  assert.equal(await card.getByText("Full results").getAttribute("href"), "/race/" + special.race_id);
  assert.equal(await card.getByText(/Watch F2/).count(), 0);
  await card.getByText("Event rules").click();
  await page.locator("#endurance").waitFor();
  assert.equal(new URL(page.url()).hash, "#endurance");
  assert.ok((await page.locator("#endurance").boundingBox()).y >= 50);
  await page.goto(origin + "/schedule");
  await card.waitFor();
  assert.ok(await shortcut.evaluate(el => el.hidden));
  endurance = [];
  await page.evaluate(() => window.refreshSchedule());
  assert.equal(await card.count(), 0);
  assert.deepEqual(errors, []);
}

(async () => {
  const browser = await chromium.launch();
  try { await check(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
