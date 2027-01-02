const assert = require("node:assert/strict");

async function view({ phone, click }) {
  if (phone) await click("View", "[data-view]");
}

// Phone closes View as soon as a choice is applied. Inspect the resulting
// button state without an extra menu tap just to see the control again.
function applied(ui, selector) {
  return () => ui.page.locator(selector).waitFor({ state: "attached", timeout: 30000 });
}

module.exports = async function watch(test) {
  for (const [label, path] of [["F1", "/endurance"], ["F2", "/endurance-f2"], ["F3", "/endurance-f3"]]) {
    await test("Endurance", "Public", async ui => {
      await ui.nav("24h", "/endurance");
      if (label !== "F1") await ui.click(label, '#pill a[href="' + path + '"]');
      await ui.page.waitForURL(url => url.pathname === path);
      await ui.page.locator(ui.phone ? "#sheet .trow" : "#tower .trow").first().waitFor();
      await ui.check("Watch the " + label + " endurance race", '#pill [aria-current=page]:text-is("' + label + '")',
        "All three endurance divisions live");
    }, { endurance: true });
  }
  await test("Live racing", "Public", async ui => {
    if (ui.phone) await ui.click("Radio", "#sheet [data-tab=radio]");
    await ui.check("Read the selected car's radio", (ui.phone ? "#sheet" : "#radio") + " .rd__x:has-text('Radio check')");
  }, { radio: true });
  await test("Live racing", "Public", async ui => {
    if (ui.phone) return;
    await ui.click("Collapse radio", "#radio .rdp__c");
    await ui.check("Minimize team radio", "#radio.is-min");
  }, { radio: true, cohort: "Single layout" });
  await test("Broadcast", "Public", async ui => {
    await view(ui);
    await ui.click("Cinematic", "[data-cine]");
    await ui.check("Switch to cinematic mode", applied(ui, "body.cine"));
  });
  for (const [label, path] of [["F1", "/"], ["F2", "/race-b"], ["F3", "/f3"]]) {
    await test("Live racing", "Public", async ({ page, phone, nav, click, check }) => {
      if (path !== "/") {
        await nav(label, path);
        await page.waitForURL(url => url.pathname === path);
      }
      const panel = phone ? "#sheet" : "#tower";
      await check("Watch " + label + " live", page.locator(panel + " .trow").first());
      await click("Grid", phone ? "#sheet [data-tab=grid]" : "#tower [data-mode=grid]");
      await check("Check current " + label + " qualifying", panel + " [data-" + (phone ? "tab" : "mode") + "=grid].on",
        "After qualifying. The live view gives pole time and gaps");
      await page.locator(panel + " .trow__g").filter({ hasText: /56\.143/ }).first().waitFor();
    });
  }

  await test("Live racing", "Public", async ({ click, phone, check }) => {
    const panel = phone ? "#sheet" : "#card";
    await click("Timing row", (phone ? "#sheet" : "#tower") + ' .trow[data-id="102"]');
    await check("Lock onto a particular car", panel + " [data-lock][aria-pressed=true]", "Visible car. Phone expands the Car panel");
  });
  await test("Live racing", "Public", async ({ click, phone, check }) => {
    const panel = phone ? "#sheet" : "#card";
    if (phone) await click("Car", "#sheet [data-tab=car]");
    await check("Inspect the selected car's telemetry", panel + " .cc__spd");
    await click("Speed unit", panel + " [data-units]");
    await check("Change to mph and °F", panel + " [data-units]:has-text('mph')");
  });

  await test("Live racing", "Public", async ({ page, phone, click, check }) => {
    if (phone) await click("Live order", "#sheet [data-tab=standings]");
    await check("Expand the full live order", phone ? "#sheet.is-open" : "#twl",
      "Distinct from championship standings");
    assert(await page.locator((phone ? "#sheetbody" : "#twl") + " .trow").count() >= 20);
  });

  await test("Broadcast", "Public", async ui => {
    ui.page.setDefaultTimeout(30000);
    await view(ui);
    await ui.click("Onboard", "[data-cam=cockpit]");
    await ui.check("Switch to an onboard camera", applied(ui, '[data-cam=cockpit][aria-pressed=true]'), "Represents single camera switches");
  });
  await test("Broadcast", "Public", async ui => {
    await view(ui);
    await ui.click("Map", "[data-cam=map]");
    await ui.check("Switch from Director to Map", applied(ui, "[data-cam=map][aria-pressed=true]"));
  }, { quality: "auto" });
  await test("Broadcast", "Public", async ui => {
    if (ui.phone) await view(ui);
    else await ui.click("Map", "[data-cam=map]");
    await ui.click(ui.phone ? "Map + follow" : "Follow", "[data-follow]");
    await ui.check("Keep the map on the selected car", applied(ui, "[data-follow][aria-pressed=true]"), "Starts in Director");
  }, { quality: "auto" });

  await test("Broadcast", "Public", async ui => {
    await view(ui);
    await ui.click("Hide HUD", "[data-hud]");
    await ui.check("Hide race overlays", applied(ui, "body.hud-off"));
  });
  await test("Broadcast", "Public", async ui => {
    await view(ui);
    await ui.click("Edit HUD", "[data-layout]");
    await ui.check("Open the HUD editor", ".hud-editor select");
  });
  await test("Broadcast", "Public", async ui => {
    await ui.click("Graphics", (ui.phone ? "#mtop" : "#cam") + " [data-gfx]");
    await ui.confirm("Reset HUD", "[data-reset-layout]", "Confirm reset");
    await ui.check("Save the default layout", async () => {
      assert(await ui.page.evaluate(() => localStorage.getItem("pw.hudLayout.v1")));
    });
  });
  await test("Broadcast", "Public", async ui => {
    await ui.click("Graphics", (ui.phone ? "#mtop" : "#cam") + " [data-gfx]");
    await ui.click("Car panel", ".gfx [data-car-panel]");
    await ui.check("Hide just the Car panel", async () => {
      const layout = await ui.page.evaluate(() => JSON.parse(localStorage.getItem("pw.hudLayout.v1")));
      assert(ui.phone ? layout.mobile.car.hidden : layout.desktop.card.hidden);
    }, "Saved immediately for this screen size");
  });
  await test("Broadcast", "Public", async ui => {
    await view(ui);
    await ui.click("Stream quality", "[data-q]");
    await ui.check("Cycle stream quality", '[data-q][aria-label*="quality: auto"]', "From Low to Auto");
  });

  await test("Broadcast", "Public", async ({ page, phone, click, check }) => {
    await click("Graphics", (phone ? "#mtop" : "#cam") + " [data-gfx]");
    await click("High", ".gfx label:has([value=high])");
    await check("Set High graphics", ".gfx [data-fixed]");
    await click("Fixed 4K", ".gfx .sw");
    await check("Enable Fixed 4K", async () => assert(await page.locator("[data-uhd]").isChecked()));
  });
  for (const mute of [true, false]) {
    await test("Broadcast", "Public", async ({ page, phone, click, check }) => {
      await click("Sound", (phone ? "#mtop" : "#cam") + " [data-snd]");
      if (mute) {
        await click("Sound on/off", ".snd .sw");
        await check("Mute all sound", ".snd.is-off");
      } else {
        await click("Music level", ".snd [data-k=music]");
        await check("Change music volume", async () => {
          assert.notEqual(await page.locator(".snd [data-k=music]").inputValue(), "32");
        }, "Same path for volume, engines and effects");
      }
    });
  }

  for (const [label, selector, target] of [
    ["Show tyre timing", "[data-mode=tyres]", "[data-mode=tyres].on"],
    ["See gaps to the leader", "[data-mode=leader]", "[data-mode=leader].on"],
    ["Focus the timing tower", "[data-collapse]", ".tower--collapsed"],
    ["Read the live incident log", "#sheet [data-tab=rc]", "#sheet.is-open [data-tab=rc].on"],
  ]) {
    await test("Live racing", "Public", async ui => {
      if (ui.phone !== selector.startsWith("#sheet")) return;
      await ui.click(label, selector);
      await ui.check(label, target, "Layout specific");
    }, { cohort: "Single layout" });
  }
};
