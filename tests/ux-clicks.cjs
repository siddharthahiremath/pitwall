// Run from the repo root with Playwright and Chrome. See docs/ux-clicks.md.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const open = require("./ux-clicks/fixture.cjs");
const suites = ["shortcuts", "watch", "results", "account", "racers", "livery", "markets", "benchmarks", "recap"];

function actions(page, phone, record) {
  const steps = [];
  const loc = s => typeof s === "string" ? page.locator(s) : s;
  async function click(label, selector, options) {
    if (phone) await loc(selector).tap(options);
    else await loc(selector).click(options);
    steps.push(label);
  }
  async function nav(label, path) {
    const link = 'a[href="' + path + '"]';
    const dock = page.locator("#race-dock > " + link);
    if (phone && await dock.isVisible()) return click(label, dock);
    if (phone) await click("Menu", "#menubtn");
    await click(label, "#site-nav " + link + (path === "/schedule" ? ":not(.nav-endurance)" : ""));
    // Switching feeds reloads the page. Don't measure touch positions on the outgoing document.
    if (["/practice", "/race-b", "/f3", "/endurance"].includes(path)) {
      await page.waitForURL(url => url.pathname === path);
      await page.locator(phone ? "#sheet .sheet__tabs" : "#tower").waitFor();
    }
  }
  async function account(key, label) {
    // Every selection is a real click or tap. No hover, drag or keyboard shortcuts.
    if (["livery", "garage", "script", "practice"].includes(key)) {
      const panel = phone ? "#sheetbody" : "#timing-tools";
      return click(label, panel + ' [data-racer="' + key + '"]');
    }
    if (key === "setup") return click(label, '#center [data-act="setup"]');
    if (["team", "profile", "privacy", "recap", "telemetry"].includes(key)) {
      await click("Garage", "#garage-toggle");
      return click(label, '#driver-tools [data-tool="' + key + '"]');
    }
    await click("Account", "#acct [data-a=menu]");
    await click(label, '#acct [data-a="' + key + '"]');
  }
  async function file(label, selector, item) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click(label, selector)]);
    await chooser.setFiles(item);
  }
  async function accept(label, action, answer) {
    let seen = false;
    const onDialog = dialog => { seen = true; return dialog.accept(answer); };
    page.once("dialog", onDialog);
    await action();
    assert(seen, "Missing confirmation: " + label);
    steps.push(label);
  }
  async function confirm(label, selector, yes, answer) {
    await accept(yes, () => click(label, selector), answer);
  }
  async function select(label, selector, option, value, yes) {
    const pick = async () => {
      await loc(selector).selectOption(value);
      steps.push(label, option);
    };
    if (yes) await accept(yes, pick);
    else await pick();
  }
  async function check(goal, target, note = "") {
    if (typeof target === "function") await target();
    else await loc(target).waitFor({ state: "visible" });
    record({ goal, note, steps: [...steps] });
  }
  return { phone, page, steps, click, nav, account, file, confirm, select, check };
}

async function run(browser, targets, phone, suite) {
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  await require("./ux-clicks/" + suite + ".cjs")(async (area, role, scenario, options = {}) => {
    const page = await browser.newPage({ viewport, timezoneId: options.timezoneId, hasTouch: phone, isMobile: phone,
      reducedMotion: "reduce", serviceWorkers: "block" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(20000);
    page.setDefaultNavigationTimeout(45000);
    const ui = actions(page, phone, row => {
      console.log(viewport.width, area, row.goal, row.steps.length, row.steps.join(" > "));
      targets.push({ area, role, phone, cohort: options.cohort || "Baseline", ...row });
    });
    try {
      await open(page, role, phone, options);
      await scenario(ui);
      assert.deepEqual(errors, []);
    } catch (e) {
      console.error("FAIL", viewport.width, area, ui.steps, errors, e);
      process.exitCode = 1;
    } finally {
      await page.close();
    }
  });
}

(async () => {
  const requested = process.argv.slice(2).filter(name => !["--write", "--check"].includes(name));
  assert(!requested.length || !process.argv.includes("--check"), "--check requires a full run");
  assert(!requested.length || !process.argv.includes("--write"), "--write requires a full run");
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader", "--mute-audio"] });
  const targets = [];
  try {
    for (const suite of requested.length ? requested : suites) {
      assert(suites.includes(suite), "Unknown suite " + suite);
      // Contexts are independent. Collect in desktop/phone order for a stable CSV.
      const layouts = await Promise.all([false, true].map(async phone => {
        const checks = [];
        await run(browser, checks, phone, suite);
        return checks;
      }));
      targets.push(...layouts.flat());
    }
  } finally {
    // macOS Chrome helpers sometimes retain pipes after the last page closes.
    await Promise.race([browser.close(), new Promise(resolve => setTimeout(resolve, 8000))]);
  }
  if (!process.exitCode && !requested.length) {
    require("./ux-clicks/report.cjs")(targets, process.argv.includes("--write"), process.argv.includes("--check"));
  }
  // Flush the summary before exiting even if a Chrome helper is still running.
  process.stdout.write("", () => process.exit(process.exitCode || 0));
})().catch(e => { console.error(e); process.exit(1); });
