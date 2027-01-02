// Intercept navigation, subresources and the feed before opening the client.
// The Discord page checks location.origin. No traffic goes to that origin.
const home = "https://pitwalls.live";
const data = name => require("../../static/fixtures/" + name + ".json");
const live = data("state");
const schedule = {
  ...data("schedule"), live_estimates: true,
  races: data("schedule").races.map((r, i) => ({
    ...r, state: i < 4 ? "done" : i === 4 ? "live" : i === 5 ? "next" : "later",
  })),
};

// Three divisions of equal length for measuring vertical distance. Only F1
// exists in the original fixtures. The order is for layout, not scoring.
function results(id) {
  const { results, quali } = data("results/" + (id === "2026-11-28-1100" ? "2026-12-01-1230" : id));
  const r = results && { ...results, rows: results.rows.slice(0, 22) };
  const q = { ...quali, grid: quali.grid.slice(0, 22) };
  return { results: r, quali: q, f3: r, f3_quali: q, race_b: r, race_b_quali: q };
}

module.exports = async function open(page, role, phone, opts) {
  const { phase = "race", division = 1, fresh, draft, password, consent = true, quality = "low" } = opts;
  const signedIn = role !== "Public";
  const user = { user: "will", token: "test", verified: !opts.unverified, admin: role === "Admin" };
  let running = !!opts.running, profile = {}, livery = opts.livery ? "png" : null;
  const owned = live.cars.filter(c => c.owner === user.user);
  await page.addInitScript(({ signedIn, draft, consent, quality }) => {
    if (signedIn) localStorage.pw_token = "test";
    if (draft) localStorage.setItem("pw_profile_draft:will", JSON.stringify({ headline: "Draft" }));
    if (consent) localStorage.pw_consent = JSON.stringify({ v: 1, analytics: false, media: false });
    localStorage.pw_quality = quality;
    localStorage.pw_gfx = JSON.stringify({ level: "low" });
    // Use the app's polling fallback so practice can gain or lose a car.
    window.WebSocket = class { constructor() { throw Error("Offline test"); } };
    window.google = { accounts: { id: {
      initialize(opts) { this.callback = opts.callback; },
      renderButton(el) {
        el.innerHTML = '<button type="button">Continue with Google</button>';
        el.firstChild.onclick = () => this.callback({ credential: "test" });
      },
    } } };
  }, { signedIn, draft, consent, quality });

  await page.context().route("**/*", route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    if (url.origin !== home) return route.abort();
    const json = (json, status = 200) => route.fulfill({ json, status });
    const post = req.method() === "POST";
    if (path === "/config.js") return route.fulfill({ contentType: "application/javascript", body: "" });
    if (path.endsWith("/api/track")) return json(data("track"));
    if (path.endsWith("/api/snapshot")) {
      const practice = path.startsWith("/practice");
      const tier = path.startsWith("/race-b") ? 2 : path.startsWith("/f3") ? 3 : 1;
      const cars = live.cars.filter(c => c.owner !== user.user ||
        (practice ? running && c === owned[0] : tier === division));
      const endurance = opts.endurance ? { tiers: [1, 2, 3] } : undefined;
      const radio = opts.radio ? cars.map(c => ({
        id: c.id, t: 10, car: c.id, n: c.name, d: "d", lap: 2, x: "Radio check",
      })) : [];
      return json({ ...live, cars, endurance, radio, now: Date.now() / 1000, phase, race: { ...live.race, phase, hours: endurance ? 24 : undefined } });
    }
    if (path === "/api/auth/config") return json({ google_client_id: password ? null : "test", google_signup_only: !password });
    if (path === "/api/me") return json(req.headers().authorization ? { ...user, livery } : {});
    if (/^\/api\/(signup|login)/.test(path)) return json(user);
    if (path === "/api/my/livery/design" && !post) return json({}, 404);
    if (path === "/api/my/livery") livery = "png";
    if (path === "/api/my/livery/remove") livery = null;
    if (path.startsWith("/api/my/livery")) return json({ ok: true, livery });
    if (path.startsWith("/api/livery/")) return route.fulfill({ path: "static/assets/car_nova_mask.png" });
    if (path === "/api/races") return json({
      races: ["2026-11-28-1100"],
      details: { "2026-11-28-1100": { at: Date.parse("2026-11-24T16:00:00Z") / 1000, name: "Altenbruck" } },
    });
    if (path === "/api/schedule") return json(schedule);
    if (path === "/api/divisions") return json({ teams: { will: division } });
    if (path.endsWith("/standings") && path.includes("/api/")) {
      const season = url.searchParams.get("season");
      return json(season === "all" ? data("standings-alltime") : { ...data("standings"), season: season || "v3", seasons: ["v4", "v3", "v2"] });
    }
    if (path === "/api/results") return json(results(url.searchParams.get("race")));
    if (path.endsWith("/events")) return json(data("events"));
    if (path.startsWith("/api/telemetry/")) return json({
      centerline: data("track").centerline,
      cars: [{ name: "will#1", laps: [{ time: 56.3 }], violations: [
        { kind: "Track limits", pen: 3, t: 10, lap: 1, x: 0, y: 0 },
      ] }],
    });
    if (path === "/api/my/bot") return json(post ? { swapped: true } : { code: fresh ? null : "def drive(): pass" });
    if (path === "/api/my/versions") return json(url.search ?
      { code: "version old" } : { versions: ["20260101T125000Z-1234567890.py"] });
    if (path === "/api/template") return json({ code: "starter" });
    if (path === "/api/my/decisions") return json({ cars: Object.fromEntries(owned.map(c =>
      [c.id, { throttle: .8, steer: .2, intent: "Live decision confirmed" }])) });
    if (path === "/api/practice/me") return json({ running, code: running ? "practice" : null, cars: 3, max: 10 });
    if (path === "/api/practice/bot") running = true;
    if (path === "/api/practice/stop") running = false;
    if (path === "/api/my/profile") profile = req.postDataJSON();
    if (path === "/api/my/profile" || path === "/api/team/will") return json(profile);
    if (path === "/api/my/setup" && !post)
      return json({ levels: null, locked: false, available: ["break", "overnight"].includes(phase) });
    if (path === "/api/my/setup" && !["break", "overnight"].includes(phase))
      return json({ error: "setups are locked during a session" }, 409);
    if (path.startsWith("/api/")) return json({ ok: true });
    return route.fulfill({ path: "static" + (path.includes(".") ? path : "/index.html") });
  });
  await page.goto(home);
  await page.locator(signedIn ? "#acct .acct__name" : "#acct [data-a=signup]").waitFor();
  // The first owned-car update replaces the whole account menu.
  if (signedIn && division === 1) await page.waitForFunction(() => document.querySelector("#acct")._colored);
  if (phase === "race") await page.locator(phone ? "#sheet [data-tab=grid]" : "#tower [data-mode=grid]").waitFor();
};
