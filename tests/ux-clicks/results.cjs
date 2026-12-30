const assert = require("node:assert/strict");
const recent = "2026-12-01-1230";
const live = "2026-12-01-1400";
const team = 'tr[data-href="/team/will"]';
const standings = ui => ui.nav("Standings", "/standings");
const schedule = ui => ui.nav("Schedule", "/schedule");

async function division(ui, key, label) {
  await ui.click(label, 'main [data-tab="' + key + '"]');
  await ui.page.locator('main [data-tab="' + key + '"].on').waitFor();
}

module.exports = async function results(test) {
  await test("Race results", "Public", async ui => {
    const { page, click, check } = ui;
    await schedule(ui);
    await check("Check the next qualifying time", ".nextrace .countdown");
    await check("Check the last race winners by division", '.rc[href="/race/' + recent + '"] .rc__win:has-text("F3")');
    await click("Finished race", '.rc[href="/race/' + recent + '"]');
    await page.locator("h2:has-text('F3 grid')").waitFor();
    await page.evaluate(() => document.fonts.ready);
    for (const [heading, goal] of [
      ["Results", "See F1 classification"], ["F2", "See F2 classification"], ["F3", "See F3 classification"],
      ["Race control", "Review race incidents"], ["Grid", "Check F1 qualifying times"],
      ["F2 grid", "Check F2 qualifying times"], ["F3 grid", "Check F3 qualifying times"],
    ]) {
      const section = page.locator("section.card").filter({ has: page.locator("h2", {
        hasText: new RegExp("^" + heading + "(?! grid)"),
      }) });
      const top = await section.evaluate(s => Math.round(s.querySelector("h2").getBoundingClientRect().top + scrollY));
      const incident = heading === "Race control";
      if (!incident) assert.equal(await section.locator("tbody tr").count(), 22);
      const content = incident ? "li" : heading.toLowerCase().includes("grid") ? "td:nth-child(3):not(:has(.faint))" : "tr[data-href]";
      await check(goal, section.locator(content).first(), "Finished race. " + heading + " heading at " + top + " px");
    }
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
    await ui.click("Start racing", ".cta a[href='/?signup']");
    await ui.check("Reach signup via the next race", ".auth-form [name=agree]", "Detour through Rules");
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
      ui.page.waitForRequest("**/api/standings"),
      ui.click("F3 team row", ui.page.locator(team).first()),
    ]);
    assert.equal(new URL(request.url()).search, "");
    await ui.check("Keep F3 scope on team points", ".teamhead h1:has-text('will')",
      "Scope lost. Team reloads unfiltered current standings");
    assert.equal(new URL(ui.page.url()).pathname, "/team/will");
  }, { cohort: "Blocked" });

  await test("Team results", "Racer", async ui => {
    await ui.account("team", "My team");
    await ui.check("Check my team and recent points", "main .tbl a[href='/race/" + recent + "']");
    await ui.click("Race in my history", 'main a[href="/race/' + recent + '"]');
    await ui.check("Read qualifying for one of my races", "h2:has-text('F3 grid')", "Current-season history");
  });
  for (const role of ["Public", "Racer"]) {
    await test("Telemetry", role, async ui => {
      if (role === "Public") {
        await standings(ui);
        await ui.click("Team row", ui.page.locator(team).first());
      } else await ui.account("team", "My team");
      await ui.click("Telemetry", 'main a[href$="/telemetry"]');
      const whose = role === "Public" ? "another team's" : "my";
      await ui.check("See " + whose + " lap times", "td.lt--pb", "Current F1 race");
      await ui.click("Penalty dot", ".telemap__dot");
      await ui.check("Pin " + whose + " penalty details", ".telemap__dot.on", "Current F1 race");
    });
  }
};
