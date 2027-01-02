// PITWALL client entry: top bar, routes, live feed, accounts.
import { S, guestMode, on, phase, serverNow, myCars, local } from "./store.js";
import { start, api, resolveApi, feedStale, behindLive } from "./net.js";
import { route, startRouter } from "./router.js";
import { refreshMe, openLogin, openScript, openSetup, openPractice, openVerify, logout } from "./ui/account.js";
import { authConfig } from "./ui/google.js";
import { at, until, divisionHold, esc, cap, pct, falling } from "./fmt.js";
import { icon, discordLink, launchBotLink, toast, toastErr } from "./ui/components.js";
import { lockPageZoom } from "./gestures.js";
import "./festive.js";   // the holiday look (December to Epiphany): lights, snow, see js/three/christmas.js
import "./track.js";   // site analytics (what people click and watch), see analytics.py; only with consent

route("/", () => import("./ui/broadcast.js"), { name: "live" });
if (guestMode) {
  route("/demo", () => import("./ui/broadcast.js"), { name: "live" });
  if (/^\/demo\/?$/.test(location.pathname)) S.demo = { owner: "You", setup: "balanced", pass: "normal" };
}
route("/practice", () => import("./ui/broadcast.js"), { name: "live" });   // same full-screen layout as the race
if (/^\/practice\/?$/.test(location.pathname)) S.feed = "/practice";   // this page shows the practice track's feed
route("/f3", () => import("./ui/broadcast.js"), { name: "live" });
if (/^\/f3\/?$/.test(location.pathname)) S.feed = "/f3";
route("/race-b", () => import("./ui/broadcast.js"), { name: "live" });     // F2: the second division
if (/^\/race-b\/?$/.test(location.pathname)) S.feed = "/race-b";
route("/recap", () => import("./ui/pages/recap.js"), { name: "recap" });
for (const p of ["/endurance", "/endurance-f2", "/endurance-f3"]) {        // the 24-hour race, one feed for each division
  route(p, () => import("./ui/broadcast.js"), { name: "live" });
  if (location.pathname.replace(/\/$/, "") === p) S.feed = p;
}
route("/discord", () => import("./ui/pages/discord.js"), { name: "discord" });
route("/schedule", () => import("./ui/pages/schedule.js"), { name: "schedule" });
route("/standings", () => import("./ui/pages/standings.js"), { name: "standings" });
route("/benchmarks", () => import("./ui/pages/benchmarks.js"), { name: "benchmarks" });
route("/markets", () => import("./ui/pages/markets.js"), { name: "markets" });
route("/team/:name/telemetry", () => import("./ui/pages/telemetry.js"), { name: "team" });
route("/team/:name", () => import("./ui/pages/team.js"), { name: "team" });
route("/results/:division/:number", () => import("./ui/pages/race.js"), { name: "race" });
route("/results/:division", () => import("./ui/pages/race.js"), { name: "race" });     // its latest race
route("/results", () => import("./ui/pages/race.js"), { name: "race" });
route("/race/:id", () => import("./ui/pages/race.js"), { name: "race" });               // by start time: moves to /results/...
route("/customizer", () => import("./ui/pages/livery.js"), { name: "customizer" });   // the Customizer (was the livery designer; /livery stays as an alias)
route("/livery", () => import("./ui/pages/livery.js"), { name: "livery" });
route("/rules", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.rules })), { name: "rules" });
route("/docs/api", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV4 })), { name: "docs" });
route("/docs/api/v3", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV3 })), { name: "docs" });
route("/docs/api/v4", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV4 })), { name: "docs" });
route("/docs/api/v2", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV2 })), { name: "docs" });
route("/docs/api/v1", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV1 })), { name: "docs" });
route("/privacy", () => import("./ui/pages/legal.js").then((m) => ({ mount: m.privacy })), { name: "legal" });
route("/terms", () => import("./ui/pages/legal.js").then((m) => ({ mount: m.terms })), { name: "legal" });
route("/cookies", () => import("./ui/pages/legal.js").then((m) => ({ mount: m.cookies })), { name: "legal" });
route("/credits", () => import("./ui/pages/legal.js").then((m) => ({ mount: m.credits })), { name: "legal" });
route("/accessibility", () => import("./ui/pages/legal.js").then((m) => ({ mount: m.accessibility })), { name: "legal" });
route("/404", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.notFound })), { name: "404", notFound: true });

// ---------------------------------------------------------------- top bar
const bar = document.getElementById("topbar");
const NAV = [["/", "F1"], ["/race-b", "F2"], ["/f3", "F3"], ["/endurance", "24h"], ["/schedule", "Schedule"], ["/standings", "Standings"], ["/practice", "Practice track"], ["/benchmarks", "Benchmarks"], ["/markets", "Markets"]];
const MORE = [["/rules", "Rules"], ["/docs/api/v4", "API"], ["/privacy", "Privacy"], ["/terms", "Terms"]];   // rarely needed: tucked under "More" to keep the bar short
// Keep the track unobstructed. The five-destination dock only appears on narrow live feeds.
const navIcon = d => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const garageMark = navIcon("M3 21V8l9-5 9 5v13M7 21V11h10v10M7 15h10m-10 4h10");
const dock = [
  ["/", "Live", "M8 8a6 6 0 0 0 0 8m8-8a6 6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14M11 12a1 1 0 1 0 2 0 1 1 0 1 0-2 0"],
  ["/schedule", "Schedule", "M4 5h16v16H4zM8 3v4m8-4v4M4 10h16m-12 4h2m4 0h2m-8 3h2"],
  ["/standings", "Standings", "M3 20h18M5 16V9h3v7m3 0V4h3v12m3 0v-5h3v5"],
  ["/markets", "Markets", "M3 17l6-7 4 4 8-9m-6 0h6v6"],
];
const garageButton = `<button id="garage-toggle" aria-controls="driver-tools" aria-expanded="false" hidden>
  ${garageMark}<span>Garage</span>${icon.chevronD}</button>`;
bar.innerHTML = `<a class="wordmark" href="/" aria-label="PITWALL home">PIT<b>WALL</b></a>
  <nav class="topbar__nav" id="site-nav" aria-label="Site"><div class="pills">${NAV.map(([h, n]) => `<a href="${h}">${n}</a>`).join("")}
    <div class="menu navmore"><button type="button" class="navmore__btn" aria-haspopup="true" aria-expanded="false">More${icon.chevronD}</button>
      <div class="menu__list glass" hidden>${MORE.map(([h, n]) => `<a href="${h}">${n}</a>`).join("")}</div></div></div></nav>
  <div class="topbar__sp"><div class="topbar__race glass" id="racebar" hidden></div></div>
  ${discordLink}
  <div class="topbar__acct" id="acct"></div>
  <button class="btn btn--icon topbar__menu" id="menubtn" aria-label="Menu" aria-controls="site-nav" aria-expanded="false">${icon.menu}</button>
  <nav id="race-dock" aria-label="Quick navigation">
    ${dock.map(([href, name, shape]) => `<a href="${href}">${navIcon(shape)}<span>${name}</span></a>`).join("")}
    <div class="garage-menu">${garageButton}<nav id="driver-tools" aria-label="Driver tools" hidden></nav></div>
    <button data-race-now hidden aria-label="Sign up &amp; race">${navIcon("M5 21V4l5-1 5 2 5-1v10l-5 1-5-2-5 1")}<span>Race now</span></button>
  </nav>`;
const navLinks = [...bar.querySelectorAll(".topbar__nav a, #race-dock > a, .discord-link")];
const longLink = bar.querySelector('a[href="/endurance"]');
longLink.className = "nav-endurance";
longLink.title = "24 Hours of Pitwalls";
longLink.hidden = !S.feed.startsWith("/endurance");      // a server can run without the 24-hour race
on("state", (s) => {
  const tier = s?.endurance?.tiers?.[0];
  longLink.hidden = !s?.endurance && !S.feed.startsWith("/endurance");
  const path = tier ? ["/endurance", "/endurance-f2", "/endurance-f3"][tier - 1] : "/schedule";
  if (longLink.pathname !== path) longLink.href = path;
});
function markNav() {
  const p = location.pathname;
  navLinks.forEach((a) => {
    const h = a.getAttribute("href");
    const on = a === longLink ? p.startsWith("/endurance") : h === "/" ? p === "/"
      : p.startsWith(h) || (h === "/standings" && p.startsWith("/team")) || (h === "/schedule" && /^\/(race|results)(\/|$)/.test(p)) || (h.startsWith("/docs") && p.startsWith("/docs"));
    a.toggleAttribute("aria-current", on); if (on) a.setAttribute("aria-current", "page");
  });
  const mb = bar.querySelector(".navmore__btn"); mb.toggleAttribute("data-on", !!bar.querySelector(".navmore a[aria-current]"));
  closeMore();
  closeNav();
}
function closeNav() {
  document.body.classList.remove("menu-open");
  bar.querySelector("#menubtn").setAttribute("aria-expanded", "false");
}
document.addEventListener("pointerdown", e => {
  if (document.body.classList.contains("menu-open") && !e.target.closest("#site-nav, #menubtn")) closeNav();
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.body.classList.contains("menu-open")) {
    closeNav();
    bar.querySelector("#menubtn").focus();
  }
});
function closeMore() { const l = bar.querySelector(".navmore .menu__list"); l.hidden = true; bar.querySelector(".navmore__btn").setAttribute("aria-expanded", "false"); }
bar.querySelector(".navmore__btn").addEventListener("click", (e) => { const l = bar.querySelector(".navmore .menu__list"); l.hidden = !l.hidden; e.currentTarget.setAttribute("aria-expanded", String(!l.hidden)); });
document.addEventListener("click", (e) => { if (!e.target.closest(".navmore")) closeMore(); });
window.addEventListener("pw:route", markNav);
bar.querySelector("#menubtn").addEventListener("click", (e) => {
  const open = document.body.classList.toggle("menu-open");
  e.currentTarget.setAttribute("aria-expanded", String(open));
});

// race-state bar: lap X/50, flag, weather, next race
const raceBar = bar.querySelector("#racebar");
function paintRaceBar() {
  const s = S.latest;
  if (!s || feedStale()) {
    raceBar.hidden = !feedStale();
    raceBar.innerHTML = raceBar.hidden ? "" : '<div><span class="dot dot--alert"></span>Feed offline</div>';
    raceBar._h = null;
    return;
  }
  const ph = phase(s), r = s.race || {}, now = serverNow();
  const parts = [];
  if (S.demo) {
    raceBar.hidden = false;
    raceBar.innerHTML = '<div><span class="big">Recorded demo</span></div><div class="hide-sm">Classic · ' + S.demo.distance + ' m</div>';
    return;
  }
  if (S.feed === "/practice") {   // the practice track
    const html = `<div><span class="big">Practice</span></div><div class="hide-sm"><span class="muted">${esc(s.track_name || "Classic")} ·</span>${s.cars.length} car${s.cars.length === 1 ? "" : "s"}<span class="muted">· not scored</span></div>`;
    raceBar.hidden = false;
    if (raceBar._h !== html) { raceBar.innerHTML = html; raceBar._h = html; }
    return;
  }
  if (r.flag_by) parts.push(`<div><span class="big">${r.hours}H</span></div>`);
  if (S.feed === "/f3") parts.push(`<div><span class="big">F3</span></div>`);
  if (S.feed === "/race-b") parts.push(`<div><span class="big">F2</span></div>`);
  if (r.flag_by) parts.push(`<div><span class="big">${r.hours}h</span></div>`);
  if (ph === "race") {
    const circuit = s.track_name || S.track?.name || (r.type && cap(r.type));
    if (circuit) parts.push(`<div class="racebar__circuit"><b>${esc(circuit)}</b></div>`);
    parts.push(`<div class="racebar__lap"><span class="label">Lap</span><span class="big">${r.lap ?? (Math.max(0, ...s.cars.map((c) => c.laps || 0)) + 1)}${r.laps_total ? `<span class="muted"> / ${r.laps_total}</span>` : ""}</span></div>`);
  } else {
    const far = !r.next || r.next.quali_at - now > 2 * 3600;   // "Overnight" only when racing is hours away
    parts.push(`<div><span class="big">${ph === "quali" ? "Qualifying" : ph === "grid" ? "Grid" : ph === "results" ? "Results" : ph === "overnight" && far ? "Overnight" : ph === "break" || ph === "overnight" ? "Break" : cap(ph)}</span></div>`);
  }
  const sc = s.sc && s.sc.on, flag = r.flag || ph === "results";
  parts.push(`<div><span class="flag${sc ? " flag--sc" : flag ? " flag--chequered" : ""}"></span>${sc ? (s.sc.ending ? "SC in this lap" : "Safety car") : flag ? "Chequered" : "Green"}</div>`);
  if (s.weather) {
    const w = s.weather, wet = w.wetness > 0.05;
    const fall = falling(w), rain = !!fall, sky = !rain && (w.sky === "cloudy" || w.sky === "sunny") ? cap(w.sky) : "";
    parts.push(`<div class="hide-sm">${rain ? icon.rain : w.sky === "sunny" ? icon.sun : icon.cloud}${rain ? fall : wet ? "Drying" : "Dry"}${sky ? `<span class="muted">· ${sky}</span>` : ""}${wet ? `<span class="muted">· ${pct(w.wetness)}% wet</span>` : ""}</div>`);
  }
  if (!S.feed && s.race_b && ["quali", "grid", "race"].includes(s.race_b.phase))
    parts.push(`<div class="hide-sm racebar__other"><a class="plain" href="/race-b" data-external><span class="muted">F2</span>${s.race_b.phase === "race" && s.race_b.lap ? "L" + s.race_b.lap : s.race_b.phase === "quali" ? "Quali" : "Grid"}</a></div>`);
  if (r.flag_by && r.flag_by > now) parts.push(`<div class="hide-sm">${until(r.flag_by - now)}<span class="muted">left</span></div>`);
  const hold = divisionHold(r.next, now);
  if (hold)
    parts.push(`<div class="racebar__wait"><span class="muted">Waiting for F2/F3</span>${hold}</div>`);
  else if (r.next && (ph === "break" || ph === "overnight" || ph === "results"))
    parts.push(`<div class="hide-sm"><span class="muted">Qualifying</span>${at(r.next.quali_at)}<span class="muted">· ${until(r.next.quali_at - now)}</span></div>`);
  if (behindLive()) parts.push(`<div>${behindLive()}</div>`);
  if (S.sample) parts.push(`<div class="racebar__sample"><span class="sample">${s.pitReplay ? "Pitwall replay" : "Sample data"}</span></div>`);
  const html = parts.join("");
  raceBar.hidden = false;
  if (raceBar._h !== html) { raceBar.innerHTML = html; raceBar._h = html; }
}
on("state", paintRaceBar);
on("conn", paintRaceBar);
setInterval(paintRaceBar, 1000);

// account
const acct = bar.querySelector("#acct");
function closeAccount() {
  const list = acct.querySelector(".menu__list");
  if (!list || list.hidden) return;
  list.hidden = true;
  acct.querySelector('[data-a="menu"]').setAttribute("aria-expanded", "false");
}
let googleOn = false;
// An admin can exercise the ordinary linking flow without losing race controls.
const testVerification = () => S.auth.admin && new URLSearchParams(location.search).get("testVerification") === "1";
const showVerified = () => S.auth.verified && !testVerification();
const tools = bar.querySelector("#driver-tools");
const garage = bar.querySelector("#garage-toggle");
const raceNow = bar.querySelector("[data-race-now]");
function paintTools() {
  const name = S.auth.user;
  raceNow.hidden = !!name || guestMode;
  garage.hidden = !name;
  if (name === tools._owner) return;
  tools._owner = name;
  closeGarage();
  if (!name) return tools.replaceChildren();
  const team = "/team/" + encodeURIComponent(name);
  tools.innerHTML = `
    <div class="garage-heading"><strong>Garage</strong>
      <button type="button" data-import>Import PNG</button>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden data-sheet>
      <button type="button" data-dismiss aria-label="Close garage">${icon.close}</button></div>
    <div class="garage-actions">
      <button data-tool="script">${icon.code}My script</button>
      <button data-tool="practice">${navIcon("M8 4v16l12-8z")}Practice bot</button>
      <button data-tool="setup">${icon.sliders}Car setup</button>
      <a data-tool="livery" href="/customizer.html">${navIcon("M4 21l2-6L18 3l3 3L9 18zM15 6l3 3")}Livery</a>
      <a data-tool="garage" href="/customizer.html?tab=garage">${garageMark}Pit garage</a>
      <a data-tool="recap" href="/recap">${navIcon("M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h5")}Race recap</a>
      <a data-tool="telemetry" href="${team}/telemetry">${navIcon("M2 12h5l3-8 4 16 3-8h5")}Telemetry</a>
    </div>
    <div class="decision-feeds" role="group" aria-label="Live decisions">
      <span>Decisions</span>
      ${[["/", "F1"], ["/race-b", "F2"], ["/f3", "F3"], ["/endurance", "24h"], ["/practice", "Practice"]]
        .map(([path, label]) => `<a data-tool="decisions" data-feed="${path}" href="${path}?decisions=1" data-external aria-label="${label} decisions">${label}</a>`).join("")}
    </div>
    <div class="garage-links">
      <a data-tool="team" href="${team}">My team</a>
      <a data-tool="profile" href="${team}?edit=1">Edit profile</a>
      <a data-tool="privacy" href="/privacy#your-data">Your data</a>
    </div>`;
  const picker = tools.querySelector("[data-sheet]");
  const session = S.auth;
  tools.querySelector("[data-import]").onclick = () => picker.click();
  picker.onchange = async () => {
    const image = picker.files[0];
    picker.value = "";
    if (!image || session !== S.auth) return;
    closeGarage();
    try {
      const { openLiveryUpload } = await import("./ui/livery-upload.js");
      if (session !== S.auth || !picker.isConnected) return;
      openLiveryUpload({
        initialFile: image, color: myCars()[0]?.color || "#ff2d55",
        onChange(version) { if (session === S.auth) session.livery = version; },
        onClose() { garage.focus({ preventScroll: true }); },
        onExpired() { if (session === S.auth) logout(); },
      });
    } catch (error) { toastErr(error); }
  };
}
raceNow.addEventListener("click", () => {
  closeNav();
  openLogin(true, null, { raceNow: true });
});
function closeGarage() {
  tools.hidden = true;
  garage.setAttribute("aria-expanded", "false");
}
function openGarage() {
  if (garage.hidden) return;
  closeNav();
  closeMore();
  closeAccount();
  const endurance = tools.querySelector('[data-feed="/endurance"]');
  const feed = S.feed.startsWith("/endurance") ? S.feed : longLink.pathname;
  endurance.hidden = longLink.hidden || !feed.startsWith("/endurance");
  endurance.href = feed + "?decisions=1";
  tools.hidden = false;
  garage.setAttribute("aria-expanded", "true");
}
const trigger = garage.parentElement;
garage.addEventListener("click", e => {
  if (tools.hidden) openGarage();
  else closeGarage();
  if (!e.detail && !tools.hidden) tools.querySelector("[data-tool]").focus();
});
garage.addEventListener("keydown", e => {
  if (e.key !== "ArrowDown") return;
  e.preventDefault();
  openGarage();
  tools.querySelector("[data-tool]").focus();
});
tools.addEventListener("click", e => {
  const item = e.target.closest("[data-tool], [data-dismiss]");
  if (!item) return;
  closeGarage();
  garage.focus({ preventScroll: true });
  const action = { script: openScript, practice: openPractice, setup: openSetup }[item.dataset.tool];
  if (action) action();
});
document.addEventListener("pointerdown", e => { if (!trigger.contains(e.target)) closeGarage(); });
document.addEventListener("focusin", e => { if (!trigger.contains(e.target)) closeGarage(); });
document.addEventListener("keydown", e => {
  if (e.key !== "Escape" || tools.hidden) return;
  closeGarage();
  garage.focus({ preventScroll: true });
});
window.addEventListener("pw:route", closeGarage);
function paintAcct() {
  paintTools();
  if (!S.auth.user) {
    const hasDriver = S.demo || S.guest;
    const primary = guestMode && !hasDriver ? launchBotLink
      : `<button class="btn btn--primary btn--sm" data-a="signup">${hasDriver ? "Save driver" : "Sign up"}</button>`;
    acct.innerHTML = `<button class="btn btn--ghost btn--sm" data-a="login">Log in</button>${primary}`;
    return;
  }
  const verifyAction = !showVerified() ? "Verify with Google"
    : S.auth.googleEmailStatus === "pending" ? "Confirm email"
    : S.auth.googleEmailStatus === "unlinked" ? "Link Google account" : null;
  const color = myCars()[0]?.color || "var(--text-2)";
  acct.innerHTML = `<div class="menu"><button class="acct glass" data-a="menu" aria-label="Account · ${esc(S.auth.user)}" aria-haspopup="true" aria-expanded="false"><i style="background:${esc(color)}"></i><span class="acct__name">${esc(S.auth.user)}</span>${icon.chevronD}</button>
    <div class="menu__list glass" hidden role="menu">
      <a role="menuitem" href="/discord">Discord &amp; badges</a>
      <a role="menuitem" href="/team/${encodeURIComponent(S.auth.user)}">${guestMode ? "My team &amp; results" : "My team"}</a>
      <a role="menuitem" href="/team/${encodeURIComponent(S.auth.user)}?edit=1">Edit profile</a>
      <a role="menuitem" data-a="intro" href="/team/${encodeURIComponent(S.auth.user)}?edit=1&amp;focus=about">Edit introduction</a>
      ${showVerified() ? `<span role="menuitem" class="muted" aria-disabled="true">Verified ✓</span>` : ""}
      ${googleOn && verifyAction ? `<button role="menuitem" data-a="verify">${verifyAction}</button>` : ""}
      ${S.auth.admin ? `<hr><button role="menuitem" data-a="pause">Pause / resume</button><button role="menuitem" data-a="speed">Sim speed…</button>
        <button role="menuitem" data-a="setting" data-value="auto">Next tracks: automatic setting</button>
        <button role="menuitem" data-a="setting" data-value="city">Next tracks: city</button>
        <button role="menuitem" data-a="setting" data-value="forest">Next tracks: forest</button>` : ""}
      <hr><a role="menuitem" href="/privacy#your-data">Privacy &amp; your data</a>
      <button type="button" role="menuitem" data-a="delete" aria-haspopup="dialog">Delete account…</button>
      <hr><button role="menuitem" data-a="logout">Log out</button></div></div>`;
}
acct.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const list = acct.querySelector(".menu__list");
  if (b.dataset.a !== "menu") closeAccount();
  switch (b.dataset.a) {
    case "login": return openLogin(false);
    case "signup": return openLogin(true);
    case "menu": list.hidden = !list.hidden; b.setAttribute("aria-expanded", String(!list.hidden)); return;
    case "verify": return openVerify();
    case "delete": return import("./ui/pages/legal.js").then(m => m.confirmDelete());
    case "logout": return logout();
    case "pause": return api("/api/control", { action: S.latest && S.latest.paused ? "resume" : "pause" }).catch(toastErr);
    case "setting": {
      const value = b.dataset.value, done = { auto: "Street circuits run through a city, the rest through forest.", city: "The next tracks run through a city.", forest: "The next tracks run through forest." };
      return api("/api/control", { action: "setting", value }).then(() => toast(done[value])).catch(toastErr);
    }
    case "speed": {
      const v = Number(window.prompt ? window.prompt("Sim speed (0.1 to 50)", "1") : 1);
      if (isFinite(v) && v > 0) api("/api/control", { action: "speed", value: Math.min(50, Math.max(0.1, v)) }).then(() => api("/api/control", { action: "resume" })).catch(toastErr);
    }
  }
});
document.addEventListener("click", e => {
  if (!acct.contains(e.target) || e.target.closest("a")) closeAccount();
});
on("auth", paintAcct);
on("state", () => { if (S.auth.user && !acct._colored && myCars().length) { acct._colored = true; paintAcct(); } });

// ---------------------------------------------------------------- boot
paintAcct();
lockPageZoom();
const ready = resolveApi().catch(() => "").then(base => {
  // An inactive division may never return a track. Its retries must not block sign-in.
  start(base);
  startRouter(document.getElementById("view"));
  return refreshMe();
});
ready.then(() => authConfig()).then((c) => { googleOn = !!c.google_client_id; verifyBy = c.verify_by || null; paintAcct(); paintVerify(); }).catch(() => {}); // The account form retries on open.

// "verify by" banner: logged-in players who haven't linked Google yet (the site's deadline comes from the server)
let verifyBy = null, testDismissed = false;
const vb = document.createElement("div");
vb.className = "verify-strip glass"; vb.hidden = true; vb.setAttribute("role", "status");
document.body.append(vb);
const emailDismissKey = () => `pw_email_dismissed_${S.auth.user}`;
function paintVerify() {
  if (googleOn && S.auth.user && !testVerification() && S.auth.googleEmailStatus === "pending") {
    vb.hidden = !!local.get(emailDismissKey());
    vb.innerHTML = `<span>Confirm your Google account to save your email privately with Pitwall.</span>
      <button class="btn btn--primary btn--sm" data-v>Confirm email</button>
      <button class="btn btn--ghost btn--sm" data-dismiss-email aria-label="Dismiss email reminder">✕</button>`;
    return;
  }
  const snoozed = Number(local.get("pw_verify_snooze") || 0) > Date.now();
  const show = !!(googleOn && verifyBy && S.auth.user && !showVerified() && (testVerification() ? !testDismissed : !snoozed || S.auth.benched));
  vb.hidden = !show;
  if (!show) return;
  const d = new Date(verifyBy);
  const when = d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const left = Math.max(0, Math.ceil((d - Date.now()) / 86400000));
  if (S.auth.benched || d <= Date.now()) {
    vb.innerHTML = `<span><b>Your team is benched until you verify with Google.</b> <span class="muted">Your cars, script and coins are safe; verify to rejoin qualifying.</span></span>
    <button class="btn btn--primary btn--sm" data-v>Verify now</button>`;
    return;
  }
  vb.innerHTML = `<span><b>Verify your account with Google by ${esc(when)}</b> <span class="muted">(${left === 0 ? "today" : left === 1 ? "1 day left" : left + " days left"}). One Google account per player.</span></span>
    <button class="btn btn--primary btn--sm" data-v>Verify now</button><button class="btn btn--ghost btn--sm" data-x aria-label="Hide for today">✕</button>`;
}
vb.addEventListener("click", (e) => {
  if (e.target.closest("[data-v]")) return openVerify();
  if (e.target.closest("[data-dismiss-email]")) { local.set(emailDismissKey(), "1"); paintVerify(); }
  if (e.target.closest("[data-x]")) {
    if (testVerification()) testDismissed = true;
    else local.set("pw_verify_snooze", String(Date.now() + 12 * 3600e3));
    paintVerify();
  }
});
on("auth", paintVerify);
if (new URLSearchParams(location.search).has("signup")) {
  const url = new URL(location.href);
  url.searchParams.delete("signup");
  history.replaceState(null, "", url);
  ready.then(() => S.auth.user ? openScript() : openLogin(true));
}
if (location.pathname === "/rules/") history.replaceState(null, "", "/rules");
if (location.pathname === "/bets") history.replaceState(null, "", "/markets");
