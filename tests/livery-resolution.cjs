// Serve static/ on localhost, then run with Playwright and Chrome installed.
// No account or race service is needed.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");

(async () => {
  const browser = await chromium.launch({channel:"chrome",args:["--enable-gpu","--mute-audio"]});
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/api/**", route => route.fulfill({json:{}}));
    await page.goto("http://127.0.0.1:"+(process.argv[2] || 8195)+"/livery.html?test");
    await page.waitForFunction(() => document.body.dataset.ready === "1");
    const result = await page.evaluate(async () => {
      const {raceTrim} = await import("/js/three/race-finish.js");
      const car = {owner:"Atlas",num:1,color:"#385bee"};
      const a = raceTrim(car,false), b = raceTrim({...car,num:2},false);
      const other = raceTrim({...car,color:"#19aae3"},false);
      const low = raceTrim(car,true);
      let disposed = 0;
      a.addEventListener("dispose", () => disposed++);
      const shared = a === b && a !== other && a !== low;
      a.userData.release();
      const retained = disposed === 0;
      for (const tex of [b,other,low]) tex.userData.release();

      const lv = window.__lv;
      lv.addText("PITWALL");
      lv.bakeNow();
      const {blob} = await lv.bk.toPNG();
      const image = await createImageBitmap(blob);
      const {buildTemplate} = await import("/js/three/livery.js");
      const template = await buildTemplate();
      return {shared, retained, disposed, high:a.image.width, low:low.image.width,
        editor:[image.width,image.height], template:[template.width,template.height],
        bytes:blob.size};
    });
    assert.deepEqual(errors,[]);
    assert.ok(result.shared && result.retained && result.disposed === 1);
    assert.equal(result.high,2048);
    assert.equal(result.low,768);
    assert.deepEqual(result.editor,[2048,2048]);
    assert.deepEqual(result.template,result.editor);
    assert.ok(result.bytes <= 256*1024);
    console.log(result);
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode=1; });
