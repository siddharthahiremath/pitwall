const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");

async function openDesigner({ page, account }) {
  await account("livery", "Livery");
  // The static tabs are visible behind the loading overlay before the car and account are ready.
  await page.locator('body[data-ready="1"] #tabs').waitFor();
}

async function imageFile(page) {
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 512;
    canvas.getContext("2d").fillRect(0, 0, 128, 512);
    return canvas.toDataURL().split(",")[1];
  });
  return { name: "stripe.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") };
}

function verifySheet(request) {
  assert.equal(request.method(), "POST");
  assert.equal(request.headers()["content-type"], "image/png");
  assert.match(request.headers().authorization, /^Bearer .+/);
}

async function upload(ui, afterSignup = false) {
  const { page, click, check, file } = ui;
  await openDesigner(ui);
  if (!afterSignup) await check("Open livery designer", "#tabs");
  await click("Paint", "#tabs [data-t=paint]");
  await click("Upload a PNG", "#upng");
  await file("Choose image", ".modal label:has(input[type=file])", await imageFile(page));
  await page.locator('.modal [data-st]:has-text("ready to upload")').waitFor();
  const [sheet] = await Promise.all([
    page.waitForRequest("**/api/my/livery"),
    click("Upload", ".modal [data-up]"),
  ]);
  verifySheet(sheet);
  const goal = typeof afterSignup === "string" ? afterSignup :
    "Apply a finished PNG livery" + (afterSignup ? " after signup" : "");
  await check(goal, '.modal [data-st]:has-text("Livery on your car")');
}

// Saving in the designer publishes a sheet and separately stores the editable layers.
async function save({ page, click, check }, goal, verifyDesign) {
  const [sheet, editable] = await Promise.all([
    page.waitForRequest("**/api/my/livery"),
    page.waitForRequest("**/api/my/livery/design"),
    click("Save", "#save"),
  ]);
  verifySheet(sheet);
  assert.equal(editable.method(), "POST");
  verifyDesign(editable.postDataJSON().design);
  await check(goal, '#status.ok:has-text("Saved")');
}

module.exports = async function livery(test) {
  await test("Livery", "Racer", upload, { livery: false });

  await test("Livery", "Racer", async ui => {
    const { page, click, check } = ui;
    await openDesigner(ui);
    await click("Paint", "#tabs [data-t=paint]");
    await check("Find the PNG import control", "#upng");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      click("Download template", "#tpl"),
    ]);
    await check("Download the livery template", async () => {
      assert.equal(download.suggestedFilename(), "pitwall-livery-template.png");
      const png = await readFile(await download.path());
      assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(png.readUInt32BE(16), 1024);
      assert.equal(png.readUInt32BE(20), 1024);
    });
  });

  await test("Livery", "Racer", async ui => {
    await openDesigner(ui);
    await ui.click("Paint", "#tabs [data-t=paint]");
    await ui.click("Centre stripe", "[data-pat=stripe]");
    await ui.check("Preview a centre stripe", '[data-pat=stripe][aria-pressed=true]');
    await save(ui, "Save a centre stripe", design => assert.equal(design.pat.k, "stripe"));
  });

  await test("Livery", "Racer", async ui => {
    await openDesigner(ui);
    await ui.file("Add image", "#add", await imageFile(ui.page));
    await ui.check("Add an image as a decal", '#list [aria-selected=true] b:text-is("stripe")');
    await save(ui, "Save an image decal", design => {
      const image = design.images[design.decals[0].i];
      assert.equal(image.k, "img");
      assert.equal(image.name, "stripe");
      assert.ok(image.d);
    });
  });

  await test("Livery", "Racer", async ui => {
    await openDesigner(ui);
    await ui.click("Star", "[data-shape=star]");
    await ui.click("Mirror to the other side", "#mirror");
    await ui.check("Mirror a shape on both sides", '#list small:has-text("mirrored")');
    await save(ui, "Save a mirrored star", design => {
      assert.equal(design.images[design.decals[0].i].s, "star");
      assert.equal(design.decals[0].m, 1);
    });
  });

  await test("Livery", "Racer", async ui => {
    await openDesigner(ui);
    await ui.click("Add text", "#add-text");
    await ui.check("Add a text layer", "#text");
    await ui.click("Text", "#text");
    await ui.page.locator("#text").fill("42");
    await save(ui, "Save a custom racing number", design => {
      const text = design.images[design.decals[0].i];
      assert.equal(text.k, "text");
      assert.equal(text.s, "42");
    });
  });

  await test("Livery", "Racer", async ui => {
    await openDesigner(ui);
    await ui.click("Clear", "#clear");
    const [request] = await Promise.all([
      ui.page.waitForRequest("**/api/my/livery/remove"),
      ui.click("Confirm clear", ".modal [data-ok]"),
    ]);
    assert.equal(request.method(), "POST");
    await ui.check("Remove a saved livery", '#status:text-is("No livery yet")');
  }, { livery: true });
};

module.exports.upload = upload;
