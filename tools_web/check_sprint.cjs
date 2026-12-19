// Run with Chrome and playwright-core. Start an isolated localhost server for the whole check.
const { chromium } = require('playwright-core');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { once } = require('node:events');
const net = require('node:net');

async function check(browser, base) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [],
    entries = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', (e) => errors.push(e));
  page.on('request', (r) => {
    if (r.url().endsWith('/api/my/bot') && r.method() === 'POST') entries.push(r.postDataJSON());
  });
  const studio = base + '/design/studio/';
  await page.goto(studio);
  await page.getByText('Race your own bot', { exact: true }).click();
  const result = page.locator('.sprint-result');
  await page.locator('[data-play]', { hasText: 'Pause' }).click();
  assert.match(await page.locator('[data-play]').innerText(), /Resume/);
  await page.locator('[data-play]').click();
  await result.getByText(/You lost by/).waitFor();
  assert.equal(await page.locator('dialog[open]').count(), 0);
  assert.deepEqual(entries, []);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByText('Try Speed', { exact: true }).click();
  assert.match(await result.innerText(), /You won by.*[\s\S]*faster/);
  assert.ok((await page.locator('.sprint canvas').boundingBox()).y >= 0);
  await page.check('input[value=late]');
  await page.getByText('Race with changes').click();
  assert.match(await result.innerText(), /fastest combination/);
  const script = await page.locator('.sprint pre').textContent();
  assert.match(script, /PASS_DISTANCE = 22/);
  assert.match(script, /"downforce": 3/);
  await page.reload();
  await page.locator('[data-save]').click();
  await page.fill('[name=user]', 'rookie');
  await page.fill('[name=password]', 'local-test-only');
  await page.fill('[name=confirm]', 'mistyped');
  await page.locator('#auth .primary').click();
  assert.match(await page.locator('#auth [role=alert]').innerText(), /do not match/);
  await page.fill('[name=confirm]', 'local-test-only');
  await page.locator('#auth .primary').click();
  await page.locator('[data-local] span', { hasText: 'Car 1' }).waitFor();
  assert.deepEqual(entries, [{ code: script, create_only: true }]);
  await page.setViewportSize({ width: 1360, height: 840 });
  await page.goto(studio);
  await page.locator('[data-local] span', { hasText: 'Car 1' }).waitFor();
  assert.equal(await page.locator('.sprint pre').textContent(), script);
  await page.locator('header [data-action=garage]').click();
  assert.equal(await page.locator('.workshop textarea').inputValue(), script);
  await page.keyboard.press('Escape');
  await page.check('input[value=grip]');
  await page.locator('[data-run]').click();
  assert.equal(await page.locator('[data-save]').isVisible(), false);
  await page.getByRole('link', { name: 'Schedule' }).click();
  await page.getByRole('link', { name: 'Sprint' }).click();
  await page.locator('[data-local] span', { hasText: 'Car 1' }).waitFor();
  assert.equal(entries.length, 1);
  // A new browser should recognise the deployed starter without any local history.
  await page.evaluate(() => localStorage.clear());
  await page.goto(studio);
  await page.locator('#signin').click();
  await page.fill('[name=user]', 'rookie');
  await page.fill('[name=password]', 'local-test-only');
  await page.locator('#auth .primary').click();
  await page.locator('[data-local] span', { hasText: 'Car 1' }).waitFor();
  assert.equal(await page.locator('.sprint pre').textContent(), script);
  assert.equal(entries.length, 1);
  assert.deepEqual(errors, []);
}

(async () => {
  const socket = net.createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const port = socket.address().port;
  socket.close();
  const data = mkdtempSync(join(tmpdir(), 'pitwall-sprint-'));
  const server = spawn('python3', ['server.py'], {
    cwd: join(__dirname, '..'),
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), PITWALL_DATA: data, PITWALL_V2: '0' },
  });
  const exit = once(server, 'exit');
  let browser;
  try {
    for await (const output of server.stdout.iterator({ destroyOnReturn: false })) {
      if (output.toString().includes('PITWALL running')) break;
    }
    browser = await chromium.launch({ channel: 'chrome' });
    await check(browser, 'http://127.0.0.1:' + port);
    console.log('Studio sprint passed');
  } finally {
    await browser?.close();
    server.kill();
    await exit;
    rmSync(data, { recursive: true, force: true });
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
