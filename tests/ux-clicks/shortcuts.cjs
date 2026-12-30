const assert = require("node:assert/strict");

module.exports = async function shortcuts(test) {
  await test("First visit", "Public", async ui => {
    await ui.click("Necessary only", ".consent [data-c=none]");
    await ui.check("Decline optional storage on first visit", async () => {
      const c = await ui.page.evaluate(() => JSON.parse(localStorage.pw_consent));
      assert(!c.analytics && !c.media);
    }, "Opt-in banner. Other tests start with preferences set");
  }, { consent: false, timezoneId: "Europe/London", cohort: "Variant" });

  await test("First visit", "Public", async ui => {
    await ui.click("Privacy choices", ".consent [data-c=choose]");
    await ui.click("Necessary only", ".consent-form [data-none]");
    await ui.check("Decline optional storage via Privacy choices", async () => {
      const c = await ui.page.evaluate(() => JSON.parse(localStorage.pw_consent));
      assert(!c.analytics && !c.media);
    }, "Notice with OK and Privacy choices");
  }, { consent: false, timezoneId: "America/Los_Angeles", cohort: "Variant" });

  for (const division of [1, 2, 3]) {
    await test("Live racing", "Racer", async ui => {
      const name = "F" + division;
      const path = ["", "/", "/race-b", "/f3"][division];
      const shortcut = ui.phone && division !== 1;
      if (shortcut) await ui.click("Watch my team in " + name, '#sheet a.watch-team[href^="' + path + '?"]');
      else {
        if (division !== 1) await ui.nav(name, path);
        const tower = ui.phone ? "#sheet" : "#tower";
        await ui.click("Own timing row", ui.page.locator(tower + " .trow--own").first());
      }
      const panel = ui.phone ? "#sheet" : "#card";
      await ui.page.waitForURL(url => url.pathname === path);
      await ui.check("Follow my " + name + " car", panel + " [data-lock][aria-pressed=true]",
        "Active car in " + name + ". Division known. The camera starts on another team");
    }, { division, quality: "auto" });
  }

  for (const [label, selector, target] of [
    ["Duplicate a decal", "#dup", "#list [data-i='1']"],
    ["Flip a decal", "#flip", "#flip:checked"],
    ["Remove an unsaved decal", "#del", "#list:not(:has([data-i]))"],
    ["Undo a decal edit", "#undo", "#redo:enabled"],
    ["Discard unsaved livery changes", "#revert", "#list:not(:has([data-i]))"],
  ]) {
    await test("Livery", "Racer", async ui => {
      await ui.account("livery", "Livery");
      await ui.page.locator('body[data-ready="1"] #tabs').waitFor();
      await ui.click("Star", "[data-shape=star]");
      await ui.page.locator("#list [data-i]").waitFor();
      const button = selector === "#flip" ? "Flip" : await ui.page.locator(selector).innerText();
      await ui.click(button.trim(), selector);
      await ui.check(label, () => ui.page.locator(target).waitFor({ state: "attached" }),
        "From home, including adding the original star. Editor only");
      if (selector === "#undo") {
        await ui.click("Redo", "#redo");
        await ui.check("Redo a decal edit", "#list [data-i]", "Includes adding and undoing the original star");
      }
    }, { cohort: "Variant" });
  }
};
