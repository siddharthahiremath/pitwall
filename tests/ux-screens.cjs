// Run from the repo root. Compare two committed clients against one local click-audit fixture.
// node tests/ux-screens.cjs <before-ref> <after-ref> <new-output-directory>
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const root = process.cwd();
const open = require(path.join(root, "tests/ux-clicks/fixture.cjs"));
const args = process.argv.slice(2);
assert.equal(args.length, 3, "Expected before-ref, after-ref and a new output directory");
const out = path.resolve(args[2]);
const git = (...args) => execFileSync("git", args, { cwd: root, maxBuffer: 128 * 1024 * 1024 });
const refs = args.slice(0, 2).map(ref => git("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").toString().trim());
const race = "/race/2026-12-01-1230";

function measureHeader() {
  const bar = document.querySelector("#topbar");
  const nav = bar.querySelector("#site-nav .pills");
  const tools = bar.querySelector("#driver-tools");
  const bottom = el => el?.getBoundingClientRect().bottom || 0;
  const rails = [nav, tools].filter(el => el?.clientWidth).map(el => {
    const bounds = el.getBoundingClientRect();
    const items = Array.from(el.querySelectorAll(":scope > a, :scope > button"))
      .filter(item => item.clientWidth);
    return {
      label: el.parentElement.id === "site-nav" ? "Site" : "Driver tools",
      width: el.clientWidth, content: el.scrollWidth,
      visible: items.filter(item => item.getBoundingClientRect().right <= bounds.right + 1).map(item => item.innerText),
      clipped: items.filter(item => item.getBoundingClientRect().right > bounds.right + 1).map(item => item.innerText),
    };
  });
  return { height: Math.round(Math.max(bottom(bar), bottom(nav), bottom(tools))), rails };
}

async function capture(browser, side, device, role) {
  const phone = device === "phone";
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const page = await browser.newPage({ viewport, isMobile: phone, hasTouch: phone, serviceWorkers: "block",
    reducedMotion: "reduce", timezoneId: "America/Los_Angeles", locale: "en-US" });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(20000);
  const click = selector => phone ? page.locator(selector).first().tap() : page.locator(selector).first().click();
  async function shot(name) {
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.fonts.ready);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(out, [device, name, side].join("-") + ".png"), animations: "disabled" });
  }
  try {
    await open(page, role, phone, {});
    await page.waitForFunction(() => document.fonts.status === "loaded");
    await page.waitForTimeout(750); // Allow the first broadcast frame to paint.
    const header = await page.evaluate(measureHeader);
    await shot(role === "Public" ? "visitor" : "live");
    if (role === "Public") return { header };
    await click('#acct [data-a="menu"]');
    await shot("account");
    await click('#acct [data-a="menu"]');
    if (await page.locator("#garage-toggle").isVisible()) {
      await click("#garage-toggle");
      await page.locator("#driver-tools").waitFor();
      await shot("garage");
      await click("#driver-tools [data-dismiss]");
    }
    let schedule = '#site-nav a[href="/schedule"]:not(.nav-endurance)';
    if (phone) {
      await click("#menubtn");
      await shot("menu");
      if (await page.locator("#driver-tools").count()) await click("#menubtn");
      const dock = '#race-dock > a[href="/schedule"]';
      if (await page.locator(dock).isVisible()) schedule = dock;
    }
    await click(schedule);
    const listed = '.rc[href="' + race + '"]';
    await page.locator(listed).first().waitFor();
    await shot("schedule");
    const direct = await page.locator('#race-matches a[href="' + race + '?show=f3-grid"]').count() > 0;
    await click(listed);
    const grid = page.locator("main h2").filter({ hasText: /^F3 grid/ }).first();
    await grid.waitFor();
    await shot("results");
    const resultRows = await page.locator("main .stack table").first().locator("tbody tr").evaluateAll(rows =>
      rows.filter(row => {
        const rect = row.getBoundingClientRect();
        return rect.top >= 0 && rect.bottom <= innerHeight;
      }).length);
    if (direct) {
      // Capture the actual Schedule shortcut, including the initial scroll position.
      await page.goBack();
      await click('#race-matches a[href="' + race + '?show=f3-grid"]');
      await page.locator('[data-report="f3-grid"][data-active]').waitFor();
    }
    await page.evaluate(() => document.fonts.ready);
    const gridY = await grid.evaluate(el => Math.round(el.getBoundingClientRect().top + scrollY));
    await shot("arrival");
    if (!direct) {
      await grid.evaluate((el, height) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - height - 12), header.height);
    }
    await shot("qualifying");
    const rect = await grid.boundingBox();
    assert(rect && rect.y >= 0 && rect.y + rect.height < viewport.height, "F3 grid is off-screen");
    return { header, gridY, resultRows, direct };
  } finally {
    await page.close();
    assert.deepEqual(errors, []);
  }
}

(async () => {
  fs.mkdirSync(out);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pitwall-screens-"));
  const report = {};
  let browser;
  try {
    browser = await chromium.launch({ channel: "chrome", args: ["--enable-unsafe-swiftshader", "--mute-audio"] });
    for (const [i, side] of ["before", "after"].entries()) {
      const dir = path.join(tmp, side);
      fs.mkdirSync(dir);
      execFileSync("tar", ["-xf", "-", "-C", dir], { input: git("archive", "--format=tar", refs[i], "static") });
      process.chdir(dir); // The fixture serves relative static paths. Only switch after closing the last page.
      const data = report[side] = { commit: refs[i] };
      for (const device of ["phone", "desktop"]) {
        data[device] = {};
        for (const role of ["Racer", "Public"]) {
          const result = await capture(browser, side, device, role);
          data[device][role] = result;
          console.log(side, device, role, JSON.stringify(result));
        }
      }
    }
    fs.writeFileSync(path.join(out, "measurements.json"), JSON.stringify(report, null, 2) + "\n");
    const images = {};
    for (const file of fs.readdirSync(out).filter(file => file.endsWith(".png"))) {
      images[file.slice(0, -4)] = "data:image/png;base64," + fs.readFileSync(path.join(out, file)).toString("base64");
    }
    const template = fs.readFileSync(path.join(__dirname, "ux-screens.html"), "utf8");
    const data = JSON.stringify({ report, images }).replaceAll("<", "\\u003c");
    fs.writeFileSync(path.join(out, "index.html"), template.replace("__SCREEN_DATA__", () => data));
  } finally {
    process.chdir(root);
    fs.rmSync(tmp, { recursive: true, force: true });
    await browser?.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
