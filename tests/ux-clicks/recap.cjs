const assert = require("node:assert/strict");

async function openRecap(ui, enabled = false) {
  const best = { race: "2026-12-01-1230", tier: 3, points: 18, at: 1796157000 };
  const report = { season: "2026-12", tier: 2, points: 32, starts: 3, best, recent: [best],
    rank: { position: 4, points: 32, rival: "One point behind P3" } };
  const writes = [];
  await ui.page.route("**/api/my/recap", route => {
    const change = route.request().postDataJSON();
    if ("enabled" in change) {
      enabled = change.enabled;
      writes.push(enabled);
    }
    return route.fulfill({ json: { eligible: true, enabled, sending: false, report } });
  });
  await ui.click("Race recap", '[data-tool="recap"]');
  await ui.page.locator(".race-recap .stat").first().waitFor();
  assert.deepEqual(writes, []);
  return writes;
}

module.exports = async function recap(test) {
  for (const enabled of [false, true]) {
    await test("Race recap", "Racer", async ui => {
      const writes = await openRecap(ui, enabled);
      const label = enabled ? "Turn off emails" : "Email me my weekly recap";
      await ui.click(label, ui.page.getByRole("button", { name: label }));
      await ui.check(enabled ? "Stop weekly emails" : "Enable weekly emails", '.race-recap [role=status]:has-text("' + (enabled ? "Off" : "On") + '")',
        "Eligible test account. No email sent");
      assert.deepEqual(writes, [!enabled]);
    });
  }
  for (const kind of ["results", "grid"]) {
    await test("Race recap", "Racer", async ui => {
      await openRecap(ui);
      if (kind === "results") await ui.check("Read my weekly championship gap", ".race-recap p:has-text('One point behind P3')");
      const name = kind === "grid" ? "Qualifying" : "Review race";
      await ui.click(name, ui.page.getByRole("link", { name, exact: true }));
      await ui.check("Review my best race this week · " + (kind === "grid" ? "qualifying" : "results"),
        '[data-report="f3-' + kind + '"][data-active] tbody tr:first-child',
        "Uses the race division even when the team has since been promoted");
    });
  }
};
