const assert = require("node:assert/strict");
// Canned responses for the UI only. Each journey starts with its own wallet.
const { cars } = require("../../static/fixtures/state.json");
const car = "will#2";
const boxes = {
  price: 500,
  odds: { daily: { common: 70, rare: 24, epic: 5, legendary: 1 }, premium: { common: 35, rare: 40, epic: 20, legendary: 5 } },
  themes: [{ id: "autumn", name: "Autumn", rarity: "common", grass: ["#6b4a1c"], asphalt: "#3a3430", kerb: ["#c2501b"] }],
};

async function marketMocks(page, { guest = false, held = false, cash = held ? 9900 : 10000 } = {}) {
  // A 100-coin order at 20% and b=1000. Keep purchase and resale traces independent.
  const position = { market: "race", title: "Race winner", car, shares: 422.555, cost: 100, value: 100, p: 0.27613 };
  const wallet = { cash, items: [], daily_box: true, settled: [], reset_to: 100 };
  const market = { id: "race", title: position.title, kind: "race", info: { laps: 50 }, status: "open", liquidity: 1000, volume: 500 };
  const unexpected = route => route.fulfill({ status: 400, json: { error: "Unexpected fixture request" } });
  await page.route("**/api/book", route => route.fulfill({ json: { hall: [] } }));
  await page.route("**/api/markets**", route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/api/markets/trade") {
      const order = req.postDataJSON();
      if (order.market !== market.id || order.car !== car ||
          !(held ? order.side === "sell" && order.shares === "all" : order.side === "buy" && order.coins === 100)) {
        return unexpected(route);
      }
      wallet.cash += held ? 100 : -100;
      held = !held;
      return route.fulfill({ json: { trade: { side: order.side, car, shares: position.shares, coins: 100, price: 100 / position.shares } } });
    }
    if (path === "/api/markets/race") {
      const now = Date.now() / 1000;
      const p = Object.fromEntries(market.outcomes.map(o => [o.car, [
        o.car === car ? 0.18 : 0.82 / (cars.length - 1), o.p,
      ]]));
      return route.fulfill({ json: { hist: { t: [now - 30, now], p } } });
    }
    if (path !== "/api/markets") return unexpected(route);
    const price = held ? position.p : 0.2;
    market.outcomes = cars.map(({ name, color }) => ({
      car: name, color, p: name === car ? price : (1 - price) / (cars.length - 1),
    }));
    market.mine = held ? { [car]: { sh: position.shares, cost: position.cost } } : {};
    wallet.worth = wallet.cash + (held ? position.value : 0);
    wallet.open = held ? [position] : [];
    wallet.can_reset = wallet.worth < wallet.reset_to;
    return route.fulfill({ json: {
      start: 10000, reset_to: 100, markets: [market], boxes, wallet: guest ? null : wallet,
      leaderboard: [{ user: "will", worth: wallet.worth }], recent: [], settled: [],
    } });
  });
  await page.route("**/api/wallet**", route => {
    const path = new URL(route.request().url()).pathname;
    const { coins, to } = route.request().postDataJSON();
    if (path === "/api/wallet/reset" && wallet.can_reset) wallet.cash = wallet.reset_to;
    else if (path === "/api/wallet/transfer" && to === "sid" && coins === 25) wallet.cash -= coins;
    else return unexpected(route);
    return route.fulfill({ json: { wallet } });
  });
  await page.route("**/api/boxes**", route => {
    const path = new URL(route.request().url()).pathname;
    const { kind, item } = route.request().postDataJSON();
    if (path === "/api/boxes/equip" && wallet.items.includes(item)) wallet.theme = item;
    else if (path === "/api/boxes/open") {
      if (kind === "daily" && wallet.daily_box) wallet.daily_box = false;
      else if (kind === "premium") wallet.cash -= boxes.price;
      else return unexpected(route);
      wallet.items.push("autumn");
    } else return unexpected(route);
    return route.fulfill({ json: { wallet, box: { item: "autumn" } } });
  });
}

async function discordMock(page, state) {
  await page.route("**/api/my/discord", route => {
    const { action } = route.request().postDataJSON();
    if (action === "start") return route.fulfill({ json: { state: "fixture" } });
    if (action === "refresh") state = "ready";
    if (action === "unlink") state = "unlinked";
    return route.fulfill({ json: {
      state, linked: state !== "unlinked", badges: state === "ready" ? ["linked", "engineer", "f1"] : [],
    } });
  });
}

module.exports = async function markets(test) {
  await test("Markets", "Public", async ({ page, nav, click, check }) => {
    await marketMocks(page, { guest: true });
    await nav("Markets", "/markets");
    await check("Read the trading rules", ".mk-how", "First visit");
    assert.equal(await page.locator("[data-buy]").count(), cars.length);
    await check("Find the last car on the market", `[data-buy="${cars.at(-1).name}"]`);
    await click("Buy the last car", `[data-buy="${cars.at(-1).name}"]`);
    await check("Reach the sign-in prompt from a trade", ".auth-form h2:has-text('Log in')", "Scroll to the last car in the field");
  });

  await test("Markets", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await check("See cash and net worth", "[data-wallet] [data-worth]:has-text('10,000')");
    await check("See the price history", page.locator("[data-chart] svg .mk-line").first());
    await click("Buy Will 2", `[data-buy="${car}"]`);
    await check("Review the purchase quote", ".mk-slip [data-sum]:has-text('422.6 shares')");
    await click("Buy for 100 coins", "[data-go]");
    await check("Buy shares", `[data-mine] [data-sell="${car}"]`, "Default stake of 100 play coins");
  });

  await test("Markets", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page, { held: true });
    await nav("Markets", "/markets");
    await check("Find an open position", "[data-mine] .mk-pos", "Existing holding");
    await click("Sell", `[data-sell="${car}"]`);
    await check("Review the sale quote", ".mk-slip [data-go]:has-text('Sell')");
    await click("Sell all shares", "[data-go]");
    await check("Sell the entire position", "[data-mine] .empty", "Existing holding");
  });

  await test("Wallet", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await click("Open daily box", "[data-box=daily]");
    await check("Claim a daily theme", ".mk-box__won:has-text('Autumn')");
    await click("Use Autumn", "[data-equip=autumn]");
    await check("Apply the new map theme", ".mk-board li.own:has-text('Autumn')");
  });

  await test("Wallet", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await click("Buy a box", "[data-box=premium]");
    await check("Buy a premium box", "[data-wallet] [data-worth]:has-text('9,500')", "Spends 500 play coins without confirmation");
  });

  await test("Wallet", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await click("Player and amount", "[data-send]");
    await page.keyboard.type("sid 25");
    await click("Send 25 to sid", "[data-a=send]:has-text('Send 25 to sid')");
    await check("Send 25 coins to a player", "[data-wallet] [data-worth]:has-text('9,975')", "Eligible account. Type sid 25 and review the recipient and amount on Send");
  });

  await test("Wallet", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await click("Player and amount", "[data-send]");
    await page.keyboard.type("sid");
    assert(await page.locator("[data-a=send]").isDisabled());
    await page.keyboard.type(" 25.50");
    await click("Open daily box", "[data-box=daily]");
    await page.locator(".mk-box__won").waitFor();
    await check("Keep an unsent payment while opening a box", "[data-a=send]:has-text('Send 25.5 to sid')",
      "The reward and the draft both survive the wallet refresh");
  }, { cohort: "Variant" });

  await test("Wallet", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page, { cash: 20 });
    await nav("Markets", "/markets");
    await click("Reset to 100 coins", "[data-a=reset]");
    await check("Reset a low balance", "[data-wallet] [data-worth]:has-text('100')", "Starts below 100 coins");
  });

  await test("Markets", "Racer", async ({ page, nav, click, check }) => {
    await marketMocks(page);
    await nav("Markets", "/markets");
    await click("Buy Will 2", `[data-buy="${car}"]`);
    await click("Buy for 100 coins", "[data-go]");
    await click("Sell", `[data-sell="${car}"]`);
    await click("Sell all shares", "[data-go]");
    await check("Buy and sell a new position", "[data-mine] .empty", "Price held constant between trades");
  }, { cohort: "Chain" });

  await test("Discord", "Public", async ({ click, check }) => {
    await click("Discord", ".discord-link");
    await check("Find Discord from F1 while signed out", ".driver-pass li:has-text('Deploy a race bot')");
    await click("Create account", "[data-do=signup]");
    await check("Start signup from Discord", ".auth-form [name=agree]");
  });

  await test("Discord", "Public", async ({ page, click, check }) => {
    await discordMock(page, "unlinked");
    await click("Log in", "#acct [data-a=login]");
    await click("Continue with Google", "[data-g] button");
    await click("Discord", ".discord-link");
    await check("Log in and read badge requirements", ".driver-pass li:has-text('Deploy a race bot')",
      "Existing account with mocked Google login");
  }, { cohort: "Chain" });

  await test("Discord", "Racer", async ({ page, click, check }) => {
    await discordMock(page, "unlinked");
    await page.route("https://discord.com/oauth2/authorize**", route => route.fulfill({
      contentType: "text/html", body: "<p id=handoff>Authorization handoff</p>",
    }));
    await click("Discord", ".discord-link");
    await check("Read badge requirements", ".driver-pass li:has-text('Deploy a race bot')");
    await click("Connect Discord", "[data-do=connect]");
    await check("Start linking Discord", "#handoff", "Stops at the mocked authorization page");
  });

  await test("Discord", "Racer", async ({ page, click, check }) => {
    await discordMock(page, "join");
    await click("Discord", ".discord-link");
    await check("Find the Discord invite", "a[data-join][href^='https://discord.gg/']", "Already linked. Stops before opening the invite");
    await click("Refresh", "[data-do=refresh]");
    await check("Refresh badges after joining", ".driver-pass li:has-text('F1 Driver') strong:has-text('Earned')", "Membership simulated");
  });

  await test("Discord", "Racer", async ({ page, click, check }) => {
    await discordMock(page, "ready");
    await click("Discord", ".discord-link");
    await check("See earned badges", ".driver-pass li:has-text('Engineer') strong:has-text('Earned')", "Verified member");
    await click("My bot", "[data-do=drive]");
    await check("Open the bot editor from Discord", ".modal .ed__code", "Verified member with a bot");
  });

  await test("Discord", "Racer", async ({ page, click, check }) => {
    await discordMock(page, "join");
    await click("Discord", ".discord-link");
    // Simulate the handoff and return without leaving the local fixture.
    await page.locator("[data-join]").evaluate(a => a.addEventListener("click", e => e.preventDefault(), { once: true }));
    await click("Join Discord", "[data-join]");
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await check("Collect roles on return from Discord", ".driver-pass li:has-text('F1 Driver') strong:has-text('Earned')",
      "Membership simulated. No manual refresh");
  }, { cohort: "Variant" });

  await test("Discord", "Racer", async ({ page, click, check, confirm }) => {
    await discordMock(page, "ready");
    await click("Discord", ".discord-link");
    await confirm("Unlink", "[data-do=unlink]", "Confirm unlink");
    await check("Unlink Discord", "[data-do=connect]", "Verified member");
  });
};
