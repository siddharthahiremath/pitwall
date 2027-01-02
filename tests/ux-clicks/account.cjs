const assert = require("node:assert/strict");
const { upload } = require("./livery.cjs");

async function username({ page, click }, signUp) {
  await click(signUp ? "Sign up" : "Log in", signUp ? "#acct [data-a=signup]" : "#acct [data-a=login]");
  await page.locator(".auth-form [name=user]:focus").waitFor();
  await page.keyboard.type("will");
}

async function signup(ui) {
  await username(ui, true);
  await ui.click("Agree", "[name=agree]");
  await ui.click("Continue with Google", "[data-g] button");
  await ui.page.locator(".first-drive").waitFor();
  assert.equal(await ui.page.evaluate(() => localStorage.pw_token), "test");
}

async function more({ phone, click }, label, path) {
  if (phone) await click("Menu", "#menubtn");
  else await click("More", ".navmore__btn");
  await click(label, ".navmore " + path);
}

async function privacy({ account }) {
  await account("privacy", "Your data");
}

module.exports = async function account(test) {
  await test("Getting started", "Public", async ui => {
    await signup(ui);
    await ui.check("Create a Pitwall account with Google", ".first-drive",
      "Username autofocuses. Type it and accept terms before Google. Provider steps excluded");
  }, { fresh: true });

  await test("Getting started", "Public", async ui => {
    await ui.click("Sign up & race", "[data-race-now]");
    await ui.page.locator(".auth-form [name=user]:focus").waitFor();
    await ui.page.keyboard.type("will");
    await ui.click("Agree", "[name=agree]");
    await ui.click("Continue with Google", "[data-g] button");
    await ui.check("Enter qualifying and start default practice", ".toast:has-text('Following your practice car')",
      "Explicit sign up and race option. Balanced starter. Provider actions excluded");
  }, { fresh: true });

  await test("Getting started", "Public", async ui => {
    await signup(ui);
    await ui.click("Speed", ".first-drive label:has([value=speed])");
    await ui.click("Early", ".first-drive label:has([value=early])");
    await ui.click("Send it", ".first-drive [type=submit]");
    await ui.check("Sign up and start with two custom presets", ".toast:has-text('Following your practice car')");
  }, { fresh: true, cohort: "Variant" });

  await test("Getting started", "Public", async ui => {
    await ui.click("Sign up", "#acct [data-a=signup]");
    await ui.click("Continue with Google", "[data-g] button");
    await ui.page.locator("[name=user]:focus").waitFor();
    await ui.page.keyboard.type("will");
    await ui.click("Agree", "[name=agree]");
    await ui.click("Sign up", ".auth-form [type=submit]");
    await ui.check("Sign up with Google first", ".first-drive", "Submitting Google before filling in the form adds a final submit");
  }, { cohort: "Variant" });

  await test("Getting started", "Public", async ui => {
    await signup(ui);
    await upload(ui, true);
  }, { fresh: true, cohort: "Chain" });

  await test("Account", "Public", async ui => {
    await ui.click("Log in", "#acct [data-a=login]");
    await ui.click("Continue with Google", "[data-g] button");
    await ui.check("Log in with Google", "#acct .acct__name");
  });
  for (const signUp of [false, true]) {
    await test("Account", "Public", async ui => {
      await username(ui, signUp);
      await ui.click("Password", ".auth-form [name=pass]");
      await ui.page.keyboard.type("mock-only");
      if (signUp) {
        await ui.click("Confirm password", ".auth-form [name=pass2]");
        await ui.page.keyboard.type("mock-only");
        await ui.click("Agree", "[name=agree]");
      }
      await ui.click(signUp ? "Sign up" : "Log in", ".auth-form [type=submit]");
      await ui.check(signUp ? "Create account with password" : "Log in with password",
        signUp ? ".first-drive" : "#acct .acct__name", signUp ? "Requires password signup enabled" : "Existing password");
    }, signUp ? { password: true, cohort: "Variant" } : {});
  }
  await test("Account", "Racer", async ui => {
    await ui.account("verify", "Verify with Google");
    await ui.click("Google", "[data-g] button");
    await ui.check("Verify an existing account", ".toast:has-text('Verified')", "Unverified account, no reminder banner");
  }, { unverified: true });
  await test("Account", "Racer", async ui => {
    await ui.account("logout", "Log out");
    await ui.check("Log out", "#acct [data-a=login]");
  });

  await test("Privacy", "Racer", async ui => {
    await privacy(ui);
    const [download] = await Promise.all([
      ui.page.waitForEvent("download"), ui.click("Download my data", "[data-export]"),
    ]);
    await ui.check("Export account data", async () => assert.equal(download.suggestedFilename(), "pitwall-will-data.json"));
  });

  await test("Privacy", "Racer", async ui => {
    const requests = [];
    ui.page.on("request", req => {
      if (new URL(req.url()).pathname === "/api/my/delete") requests.push([req.method(), req.postDataJSON()]);
    });
    await ui.account("delete", "Delete account…");
    await ui.page.locator(".auth-form [name=confirm]:focus").waitFor();
    const submit = ui.page.locator(".auth-form [type=submit]");
    assert(await submit.isDisabled());
    await ui.page.keyboard.type("wil");
    assert(await submit.isDisabled());
    await ui.page.keyboard.type("l");
    assert(await submit.isEnabled());
    assert.deepEqual(requests, []);
    await ui.click("Delete forever", submit);
    await ui.check("Delete a test account", ".toast:has-text('deleted')",
      "Local stub only. The account menu opens a confirmation dialog. Type the username and choose Delete forever.");
    assert.deepEqual(requests, [["POST", { confirm: "will" }]]);
  });

  for (const [label, path] of [["Rules", "/rules"], ["API", "/docs/api/v3"], ["Privacy", "/privacy"], ["Terms", "/terms"]]) {
    await test(path.startsWith("/docs") || path === "/rules" ? "Help" : "Privacy", "Public", async ui => {
      await more(ui, label, 'a[href="' + path + '"]:not([data-privacy-choices])');
      await ui.check("Read " + (label === "API" ? "API v3" : label), ".doc h1");
      if (path === "/docs/api/v3") {
        await ui.click("API v2", ".doc__nav [href='/docs/api/v2']");
        await ui.check("Read a legacy API version", "h1:has-text('API v2')", "v1 follows the same path");
      }
    });
  }
  await test("Help", "Public", async ui => {
    await more(ui, "API", 'a[href="/docs/api/v3"]');
    await ui.click("API v4", ".doc__nav [href='/docs/api/v4']");
    await ui.check("Read API v4", "h1:has-text('API v4')");
  });
  for (const [label, path] of [["Cookies & storage", "/cookies"], ["Accessibility", "/accessibility"], ["Credits", "/credits"]]) {
    await test("Help", "Public", async ui => {
      await ui.nav("Schedule", "/schedule");
      await ui.click("Footer " + label, 'footer [href="' + path + '"]:not([data-privacy-choices])');
      await ui.check("Read " + label, ".doc h1", "Footer shortcut. More or Menu then Privacy also exposes the legal navigation");
    });
  }
  await test("Privacy", "Public", async ui => {
    await ui.click("Sound", (ui.phone ? "#mtop" : "#cam") + " [data-snd]");
    await ui.click("Team anthems", ".snd [data-anthems]");
    await ui.check("Allow anthem playback", ".snd [data-anthems]:checked");
  });

  await test("Car setup", "Racer", async ui => {
    await ui.click("Garage", "#garage-toggle");
    await ui.click("Car setup", '#driver-tools [data-tool="setup"]');
    await ui.check("Check availability during an active session", ".modal [data-availability]:has-text('locked')",
      "The server accepts setup changes only between races. Status appears before editing");
    assert(await ui.page.locator(".modal [data-save]").isDisabled());
  }, { cohort: "Variant" });

  await test("Admin", "Admin", async ui => {
    const [req] = await Promise.all([ui.page.waitForRequest("**/api/control"), ui.account("pause", "Pause / resume")]);
    await ui.check("Request a race pause", async () => assert.equal(req.postDataJSON().action, "pause"));
  });
  await test("Admin", "Admin", async ui => {
    const [req] = await Promise.all([
      ui.page.waitForRequest("**/api/control"),
      ui.click("Account", "#acct [data-a=menu]").then(() =>
        ui.confirm("Sim speed", "[data-a=speed]", "Confirm speed", "2")),
    ]);
    await ui.check("Submit simulation speed", async () => assert.equal(req.postDataJSON().action, "speed"));
  });
  await test("Admin", "Admin", async ui => {
    await ui.click("Account", "#acct [data-a=menu]");
    await ui.click("Next tracks city", "[data-a=setting][data-value=city]");
    await ui.check("Set next tracks to city", ".toast:has-text('city')", "Same path for forest or automatic");
  });
  await test("Admin", "Admin", async ui => {
    await ui.account("livery", "Customizer");
    await ui.click("Username", "#admin-user");
    await ui.page.keyboard.type("sid");
    const [req] = await Promise.all([ui.page.waitForRequest("**/api/control"), ui.click("Remove", "#admin-go")]);
    await ui.check("Request removal of a player's livery", async () => assert.equal(req.postDataJSON().action, "livery_reset"));
  });
};
