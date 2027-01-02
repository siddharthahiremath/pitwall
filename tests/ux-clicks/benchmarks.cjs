// Benchmark sessions are synthetic. Sid leads overall while Will leads race pace.
const since = 1796165520;
function version(owner, n, quali, pace, craft, clean) {
  const overall = .2 * quali + .4 * pace + .25 * craft + .15 * clean;
  return {
    owner, n, current: n === 2, era: 1, since: since + 3600 * n, solo: 8, races: 10,
    scores: { overall: [overall, 2], quali: [quali, 1], pace: [pace, 1], craft: [craft, 3], clean: [clean, 2] },
    quali_gap: (100 - quali) / 5, pace_gap: (100 - pace) / 5, places: (craft - 50) / 10,
    won: 6, lost: 4, inc10: -5 * Math.log2(clean / 100), rank: owner === "sid" ? [1, 1] : [2, 2],
  };
}

async function openBenchmarks({ page, nav, click }, pending = false) {
  const versions = [
    version("will", 1, 72, 76, 53, 80),
    version("sid", 1, 82, 84, 62, 82),
    version("will", 2, 89, 100, 60, 80),
    version("sid", 2, 100, 92, 72, 100),
  ];
  if (pending) {
    versions.find(v => v.owner === "will" && v.current).current = false;
    versions.push({ owner: "will", n: 3, current: true, new: true, since: since + 10800, scores: {} });
  }
  await page.route("**/api/benchmarks", route => route.fulfill({ json: {
    on: true, running: true, session: { kind: "race" }, versions, h2h: { "sid|will": [10, 6] },
  } }));
  if (pending) await click("Benchmarks", ".ed a[href='/benchmarks']");
  else await nav("Benchmarks", "/benchmarks");
}

module.exports = async function benchmarks(test) {
  await test("Benchmarks", "Public", async ui => {
    await openBenchmarks(ui);
    await ui.check("Find the overall benchmark leader", ".bench li:first-child [data-team=sid]");
    await ui.check("Check if a benchmark round is running", "main .title:has-text('A round is in progress')");
    await ui.click("How scoring works", ".bench__guide summary");
    await ui.check("Read the benchmark scoring rules", ".bench__guide dd:has-text('20% qualifying')",
      "Scoring explained next to the rankings");
  });

  for (const [score, label, leader] of [
    ["quali", "Qualifying", "sid"], ["pace", "Race pace", "will"],
    ["craft", "Racecraft", "sid"], ["clean", "Clean racing", "sid"],
  ]) {
    await test("Benchmarks", "Public", async ui => {
      await openBenchmarks(ui);
      await ui.click(label, `[data-score=${score}]`);
      await ui.page.locator(`[data-score=${score}][aria-current=page]`).waitFor();
      await ui.check("Find the " + label.toLowerCase() + " leader", `.bench li:first-child [data-team=${leader}]`);
    });
  }

  await test("Benchmarks", "Racer", async ui => {
    await openBenchmarks(ui);
    await ui.check("Compare my scores with my previous bot", ".bench__card th:has-text('VS v1')",
      "Two tested versions. My team is selected by default");
    await ui.check("See my head-to-head record", ".bench__duels tr:has-text('sid'):has-text('40%')",
      "Includes every version");
    await ui.click("v1", ".bench__vers [data-ver='1']");
    await ui.check("Read my earlier version's scorecard", ".bench__card tr:has-text('Race pace'):has-text('76.0')");
  });

  await test("Benchmarks", "Public", async ui => {
    await openBenchmarks(ui);
    await ui.click("Will", ".bench [data-team=will]");
    await ui.check("Inspect a team below first place", ".bench__card a[href='/team/will']");
    await ui.click("Will team page", ".bench__card a[href='/team/will']");
    await ui.check("Check a benchmark rival's season points", ".teamhead:has-text('will'):has-text('points')");
  });

  await test("Benchmarks", "Racer", async ui => {
    await openBenchmarks(ui);
    await ui.click("Racecraft", "[data-score=craft]");
    await ui.check("Compare the racecraft leader's previous score",
      ".bench li:first-child [data-team=sid]:has-text('72.0') .bench__prev:has-text('62.0'):has-text('v1')");
    await ui.page.route("**/api/telemetry/sid", route => route.fulfill({ json: {
      centerline: require("../../static/fixtures/track.json").centerline,
      cars: [{ name: "sid#1", laps: [{ time: 56.7 }, { time: 56.4 }], violations: [] }],
    } }));
    await ui.click("Sid laps", ".bench li:first-child a[href='/team/sid/telemetry']");
    await ui.check("Review the rival's laps after comparing versions", "td.lt--pb", "Current F1 race");
  }, { cohort: "Chain" });

  await test("Benchmarks", "Racer", async ui => {
    await ui.account("script", "My script");
    await ui.page.locator(".ed__code:focus").waitFor();
    await ui.page.keyboard.type("# New version");
    await ui.page.keyboard.press("Enter");
    await ui.click("Deploy", ".ed [data-deploy]");
    await ui.page.locator(".ed__status:has-text('swapped')").waitFor();
    await openBenchmarks(ui, true);
    await ui.page.locator(".ed").waitFor({ state: "hidden" });
    await ui.check("Deploy and check for the pending benchmark", ".bench__row.own:has-text('v3 waiting')",
      "The last tested version stays in the ranking");
    await ui.page.locator(".bench__vers [data-ver='3'][aria-pressed=true]").waitFor();
    await ui.check("Confirm when the new bot will be tested", ".bench__card .empty:has-text('next round')",
      "Waiting for its first benchmark");
  }, { cohort: "Chain" });
};
