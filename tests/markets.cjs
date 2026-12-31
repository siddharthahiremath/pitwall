// Run with node tests/markets.cjs. All requests are intercepted by the local race fixture.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const open = require("./ux-clicks/fixture.cjs");

async function exercise(browser, width) {
  const phone = width < 760;
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: phone, hasTouch: phone, serviceWorkers: "block" });
  const errors = [], orders = [];
  page.on("pageerror", e => errors.push(e.message));
  page.setDefaultTimeout(10000);
  await open(page, "Racer", phone, {});
  const car = "will#2";
  const market = { id: "race", title: "Who wins Belrieux?", kind: "race", info: { laps: 50 }, status: "open",
    liquidity: 1000, volume: 500, mine: { [car]: { sh: 82.5, cost: 14 } },
    outcomes: [
      { car, color: "#00c2ff", p: .201, p0: .20, forecast: .19 },
      { car: "thelongestname12#1", color: "#39da55", p: .799, p0: .80, forecast: .81 },
    ] };
  const now = Date.now() / 1000;
  const hist = { t: [now - 360, now - 100, now - 25],
    p: { [car]: [.2, .23, .201], "thelongestname12#1": [.8, .77, .799] },
    forecast: { [car]: [null, .18, .19] } };
  const data = { start: 10000, reset_to: 100, markets: [market], wallet: { cash: 10000, worth: 10000, open: [], settled: [] },
    leaderboard: [], recent: [], settled: [] };
  await page.route("**/api/book", route => route.fulfill({ json: { hall: [] } }));
  await page.route("**/api/markets**", route => {
    const req = route.request();
    if (req.method() === "POST") {
      orders.push(req.postDataJSON());
      return route.fulfill({ status: 409, json: { error: "Price moved" } });
    }
    return route.fulfill({ json: req.url().endsWith("/race") ? { hist } : data });
  });
  if (phone) await page.locator('#race-dock a[href="/markets"]').tap();
  else await page.locator('#site-nav a[href="/markets"]').click();
  const el = selector => page.locator(selector);
  const hit = selector => phone ? el(selector).tap() : el(selector).click();
  await el("[data-search]").waitFor();
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  await hit('[data-range="60"]');
  assert.equal(await el(".mk-plot").getAttribute("aria-valuemin"), "2");
  await hit('[data-range="0"]');
  await el("[data-search]").fill("Will 2");
  assert.equal(await el("[data-buy]").count(), 1);
  await hit(".mk-select");
  assert.match(await el(".mk-legend").textContent(), /Forecast19.0%/);
  assert.equal(await el(".mk-line").count(), 2);
  await el(".mk-plot").press("Home");
  assert.match(await el(".mk-plot").getAttribute("aria-valuetext"), /Forecast —/);
  await el(".mk-plot").press("ArrowRight");
  assert.match(await el(".mk-plot").getAttribute("aria-valuetext"), /WILL 2 price 23.0%/);
  await hit(".mk-back");
  await hit("[data-buy]");
  await el("[data-size]").fill("500");
  assert.equal(await el("[data-input]").inputValue(), "1250");
  await el("[data-input]").fill("10001");
  assert(await el("[data-go]").isDisabled());
  await el("[data-input]").fill("25.354");
  assert(await el("[data-go]").isDisabled());
  await el("[data-input]").fill("25.35");
  assert.match(await el("[data-go]").textContent(), /25.35/);
  market.outcomes[0].p = .25;
  market.outcomes[1].p = .75;
  await el(".mk-impact b").first().filter({ hasText: "25.0¢" }).waitFor();
  assert.equal(await el("[data-input]").inputValue(), "25.35");
  assert.equal(await el("[data-search]").inputValue(), "Will 2");
  await hit("[data-go]");
  await el(".mk-slip .err").waitFor();
  assert.equal(orders[0].coins, 25.35);
  const shares = 1000 * Math.log(1 + Math.expm1(.02535) / .25);
  assert(Math.abs(orders[0].limit - 1.02 * 25.35 / shares) < 1e-8);
  await hit("[data-side=sell]");
  await el("[data-size]").fill("500");
  assert.equal(await el("[data-input]").inputValue(), "41.25");
  await hit("[data-go]");
  await el(".mk-slip .err").waitFor();
  assert.equal(orders[1].shares, 41.25);
  assert(orders[1].limit > 0 && orders[1].limit < .25);
  market.outcomes[0].out = true;
  await el(".mk-slip").waitFor({ state: "hidden" });
  assert.equal(await el("[data-buy]").count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(width, "px market controls passed");
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader", "--mute-audio"] });
  try {
    await Promise.all([390, 1440].map(width => exercise(browser, width)));
  } finally {
    await browser.close();
  }
})();
