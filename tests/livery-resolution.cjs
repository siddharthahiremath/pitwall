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
      const a = raceTrim(car), b = raceTrim({...car,num:2});
      const other = raceTrim({...car,color:"#19aae3"});
      const {liveryTexture,buildTemplate} = await import("/js/three/livery.js");
      const old = document.createElement("canvas");
      old.width=old.height=512;
      const legacy = await liveryTexture(old.toDataURL());
      let disposed = 0;
      a.addEventListener("dispose", () => disposed++);
      const shared = a === b && a !== other;
      a.userData.release();
      const retained = disposed === 0;
      for (const tex of [b,other]) tex.userData.release();

      const lv = window.__lv;
      lv.addText("PITWALL");
      lv.bakeNow();
      const {blob} = await lv.bk.toPNG();
      const image = await createImageBitmap(blob);
      const template = await buildTemplate();
      return {shared, retained, disposed, high:a.image.width, legacy:legacy.image.width,
        editor:[image.width,image.height], template:[template.width,template.height],
        bytes:blob.size};
    });
    assert.deepEqual(errors,[]);
    assert.ok(result.shared && result.retained && result.disposed === 1);
    assert.equal(result.high,2048);
    assert.equal(result.legacy,2048);
    assert.deepEqual(result.editor,[2048,2048]);
    assert.deepEqual(result.template,result.editor);
    assert.ok(result.bytes <= 256*1024);
    console.log(result);
    const base = "http://127.0.0.1:"+(process.argv[2] || 8195);
    await page.close();
    for (const level of ["low","medium","high"]) {
      const race = await browser.newPage({viewport:{width:1024,height:576}});
      race.on("pageerror", e => errors.push(e.message));
      race.on("console", m => {
        if (/GL_INVALID|GL_OUT_OF_MEMORY|Shader Error|context lost/i.test(m.text())) errors.push(m.text());
      });
      await race.addInitScript(level => {
        localStorage.pw_consent=JSON.stringify({v:1,media:false,analytics:false});
        localStorage.pw_gfx=JSON.stringify({level});
      },level);
      await race.goto(base+"/?broadcast=pit");
      await race.waitForFunction(() => window.v3?.temporal?.frame>20 && v3.cars.size===22 &&
        Array.from(v3.cars.values()).every(m=>m.mats?.liv && m.print), null, {timeout:90000});
      const grid = await race.evaluate(() => Array.from(v3.cars.values(),m=>({
        team:m.owner, texture:m.mats.liv.uuid, width:m.mats.liv.image.width,
        height:m.mats.liv.image.height, print:m.print.image.width
      })));
      assert.equal(grid.length,22);
      assert.ok(grid.every(m=>m.width===2048 && m.height===2048 && m.print===1024),level);
      assert.equal(new Set(grid.map(m=>m.texture)).size,new Set(grid.map(m=>m.team)).size);
      assert.deepEqual(errors,[]);
      console.log(level,grid.length,"cars verified");
      await race.close();
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exitCode=1; });
