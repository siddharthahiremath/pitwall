const assert = require("node:assert/strict");

module.exports = async function shortcuts(test) {
  await test("First visit", "Public", async ui => {
    await ui.click("Sign up", "#acct [data-a=signup]");
    await ui.check("Review optional account analytics", async () => {
      assert.equal(await ui.page.locator(".consent").count(), 0);
      const choice = ui.page.locator(".auth-form [name=analytics]");
      if (await choice.count()) assert(!await choice.isChecked());
    }, "Analytics opt-in moved to signup. Do Not Track or GPC can suppress it");
  }, { consent: false, cohort: "Variant" });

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
    ["Duplicate a decal", "#dup", "#list [data-i='1'][aria-selected=true]"],
    ["Flip a decal", "#flip", "#flip:checked"],
    ["Remove an unsaved decal", "#del", "#list:not(:has([data-i]))"],
    ["Undo a decal edit", "#undo", "#list:not(:has([data-i]))"],
    ["Discard unsaved livery changes", "#revert", "#list:not(:has([data-i]))"],
  ]) {
    await test("Livery", "Racer", async ui => {
      await ui.account("livery", "Customizer");
      await ui.page.locator('body[data-ready="1"] #tabs').waitFor();
      await ui.click("Star", "[data-shape=star]");
      await ui.page.locator('#list [aria-selected=true] b:text-is("Star")').waitFor();
      const button = selector === "#flip" ? "Flip" : await ui.page.locator(selector).innerText();
      await ui.click(button.trim(), selector);
      await ui.check(label, () => ui.page.locator(target).waitFor({ state: "attached" }),
        "From home, including adding the original star. Editor only");
      if (selector === "#undo") {
        await ui.click("Redo", "#redo");
        await ui.check("Redo a decal edit", '#list b:text-is("Star")', "Includes adding and undoing the original star");
      }
    }, { cohort: "Variant" });
  }
};
