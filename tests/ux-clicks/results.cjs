const assert = require("node:assert/strict");
const recent = "2026-12-01-1230";
const live = "2026-12-01-1400";
const team = 'tr[data-href^="/team/will?"]';
const standings = ui => ui.nav("Standings", "/standings");
const schedule = ui => ui.nav("Schedule", "/schedule");

async function division(ui, key, label) {
  await ui.click(label, 'main [data-tab="' + key + '"]');
  await ui.page.locator('main [data-tab="' + key + '"].on').waitFor();
}

module.exports = async function results(test) {
  await test("Race results", "Public", async ui => {
    await schedule(ui);
    await ui.check("Check the next qualifying time", ".nextrace .countdown");
    await ui.check("Check the last race winners by division", '.rc[href="/race/' + recent + '"] .rc__win:has-text("F3")');
    await ui.click("Incidents", '.race-incidents[href="/race/' + recent + '?show=control"]');
    await ui.check("Review race incidents", ".report-grid [data-active] li:first-child");
  });
  for (const tier of [1, 2, 3]) {
    for (const quali of [false, true]) {
      await test("Race results", "Public", async ui => {
        const key = "f" + tier + (quali ? "-grid" : "-results");
        await schedule(ui);
        await ui.click("F" + tier + (quali ? " qualifying" : " results"),
          '#race-matches a[href="/race/' + recent + '?show=' + key + '"]');
        const panel = ui.page.locator('[data-report="' + key + '"][data-active]');
        await panel.locator("tr[data-href]").first().waitFor();
        assert.equal(await panel.locator("tbody tr").count(), 22);
        assert.match(await ui.page.locator("[data-session]").innerText(), new RegExp("^F" + tier + " "));
        const href = new URL(await panel.locator(".team a").first().getAttribute("href"), ui.page.url());
        assert.equal(href.searchParams.get("view"), ["teams", "race-b", "f3"][tier - 1]);
        assert.equal(href.searchParams.get("season"), recent.slice(0, 7));
        const top = await panel.locator("h2").evaluate(h => Math.round(h.getBoundingClientRect().top));
        const first = await panel.locator("tr[data-href]").first().boundingBox();
        assert(first.y >= 0 && first.y + first.height <= ui.page.viewportSize().height);
        const visible = await panel.locator("tbody tr").evaluateAll(rows => rows.filter(row => {
          const { top, bottom, height } = row.getBoundingClientRect();
          return height > 0 && top >= 0 && bottom <= innerHeight;
        }).length);
        assert(visible >= 10, "At least ten complete rows should fit above the fold");
        assert(await panel.locator(".table-wrap").evaluate(el => el.scrollWidth <= el.clientWidth + 1),
          "Race tables should fit without horizontal scrolling");
        assert.equal(await ui.page.locator(".report-nav summary").innerText(), "F" + tier);
        assert.equal(await ui.page.locator(".report-nav > [aria-current]").getAttribute("data-kind"), quali ? "grid" : "results");
        const goal = quali ? "Check F" + tier + " qualifying times" : "See F" + tier + " classification";
        await ui.check(goal, panel.locator(quali ? "td:nth-child(3):not(:has(.faint))" : "tr[data-href]").first(),
          "Finished race. " + visible + " complete rows in view. Heading at " + top + " px");
      });
    }
  }
  await test("Race results", "Public", async ui => {
    await schedule(ui);
    await ui.click("Find race", ".race-archive input");
    const finished = await ui.page.evaluate(() => {
      const d = new Date("2026-11-24T16:00:00Z");
      return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-");
    });
    await ui.page.keyboard.type(finished);
    const match = ui.page.locator('#race-matches .race-time[href="/race/2026-11-28-1100"]');
    assert((await match.innerText()).includes(finished));
    assert((await match.innerText()).includes("Altenbruck"));
    await ui.click("F3 qualifying", '#race-matches [data-show=f3-grid]');
    assert.equal(new URL(ui.page.url()).pathname, "/race/2026-11-28-1100");
    await ui.check("Find qualifying by date outside the queue", '[data-report="f3-grid"][data-active] tbody tr:first-child',
      "Actual finish date differs from the archive ID. Requires the division to have published its grid");
  });
  await test("Race results", "Public", async ui => {
    await schedule(ui);
    await ui.click("Live race card", '.rc[href="/race/' + live + '"]');
    await ui.check("Compare all three live starting grids", "h2:has-text('F3 grid')",
      "Grid or race phase. The big live banner returns to F1 instead");
  });

  await test("Race results", "Public", async ui => {
    await schedule(ui);
    await ui.click("Enter a bot", ".nextrace a");
    await ui.check("Reach signup via the next race", ".auth-form [name=agree]", "From the next race card");
  }, { cohort: "Variant" });

  for (const [key, label] of [["cars", "F1 cars"], ["race-b", "F2"], ["f3", "F3"], ["legacy", "Full season"], ["alltime", "All-time"]]) {
    await test("Standings", "Public", async ui => {
      await standings(ui);
      await division(ui, key, label);
      await ui.check("See " + label + " standings", ui.page.locator("main .tbl tbody tr").first());
    });
  }

  await test("Standings", "Public", async ui => {
    await standings(ui);
    await ui.check("See F1 team standings", "main h1:has-text('F1')");
    await ui.click("Season", "input[type=month]");
    await ui.page.locator("input[type=month]").fill("2026-11");
    await ui.check("Request a different F1 season", 'input[type=month][value="2026-11"]',
      "Focus plus month entry. Excludes native date picker interactions");
  });

  await test("Team results", "Public", async ui => {
    await standings(ui);
    await ui.click("Team row", ui.page.locator(team).first());
    await ui.check("Read a team's season and car stats", ".teamhead h1:has-text('will')");
    await ui.click("Race in team history", 'main a[href="/race/' + recent + '"]');
    await ui.check("Find a race via a participant's history", "h2:has-text('F3 grid')",
      "Requires a current-season history entry. Also works outside the queue");
  });

  await test("Team results", "Public", async ui => {
    await standings(ui);
    await division(ui, "f3", "F3");
    const [request] = await Promise.all([
      ui.page.waitForRequest("**/api/f3/standings?**"),
      ui.click("F3 team row", ui.page.locator(team).first()),
    ]);
    assert.equal(new URL(request.url()).searchParams.get("season"), "2026-12");
    await ui.check("Keep F3 scope on team points", ".teamhead h1:has-text('will')");
    assert.equal(new URL(ui.page.url()).searchParams.get("view"), "f3");
    await ui.page.locator('main a[href="/race/' + recent + '?show=f3-results"]').waitFor();
  });

  await test("Team results", "Racer", async ui => {
    await ui.account("team", "My team");
    await ui.check("Check my team and recent points", "main .tbl a[href='/race/" + recent + "']");
    await ui.click("Qualifying in my history", 'main a[data-quali][href^="/race/' + recent + '?"]');
    await ui.check("Read qualifying for one of my races", '[data-report="f1-grid"][data-active]', "Current-season history");
  });
  for (const role of ["Public", "Racer"]) {
    await test("Telemetry", role, async ui => {
      if (role === "Public") {
        await standings(ui);
        await ui.click("Laps", ui.page.locator(team + " [data-telemetry]").first());
      } else {
        await ui.account("team", "My team");
        await ui.click("Telemetry", 'main a[href*="/telemetry"]');
      }
      const whose = role === "Public" ? "another team's" : "my";
      await ui.check("See " + whose + " lap times", "td.lt--pb", "Current F1 race");
      await ui.click("Penalty dot", ".telemap__dot");
      await ui.check("Pin " + whose + " penalty details", ".telemap__dot.on", "Current F1 race");
    });
  }
};
