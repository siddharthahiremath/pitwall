// PITWALL client entry: top bar, routes, live feed, accounts.
import { S, guestMode, on, phase, serverNow, myCars, local } from "./store.js";
import { start, api, resolveApi, feedStale } from "./net.js";
import { route, startRouter } from "./router.js";
import { refreshMe, openLogin, openScript, openSetup, openPractice, openVerify, logout } from "./ui/account.js";
import { authConfig } from "./ui/google.js";
import { at, until, divisionHold, esc, cap, pct } from "./fmt.js";
import { icon, discordLink, launchBotLink, toastErr } from "./ui/components.js";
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
route("/discord", () => import("./ui/pages/discord.js"), { name: "discord" });
route("/schedule", () => import("./ui/pages/schedule.js"), { name: "schedule" });
route("/standings", () => import("./ui/pages/standings.js"), { name: "standings" });
route("/markets", () => import("./ui/pages/markets.js"), { name: "markets" });
route("/team/:name/telemetry", () => import("./ui/pages/telemetry.js"), { name: "team" });
route("/team/:name", () => import("./ui/pages/team.js"), { name: "team" });
route("/race/:id", () => import("./ui/pages/race.js"), { name: "race" });
route("/livery", () => import("./ui/pages/livery.js"), { name: "livery" });   // the livery designer
route("/rules", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.rules })), { name: "rules" });
route("/docs/api", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV3 })), { name: "docs" });
route("/docs/api/v3", () => import("./ui/pages/docs.js").then((m) => ({ mount: m.apiV3 })), { name: "docs" });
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
const NAV = [["/", "F1"], ["/race-b", "F2"], ["/f3", "F3"], ["/schedule", "Schedule"], ["/standings", "Standings"], ["/practice", "Practice track"], ["/markets", "Markets"]];
const MORE = [["/rules", "Rules"], ["/docs/api/v3", "API"], ["/privacy", "Privacy"], ["/terms", "Terms"]];   // rarely needed: tucked under "More" to keep the bar short
bar.innerHTML = `<a class="wordmark" href="/" aria-label="PITWALL home">PIT<b>WALL</b></a>
  <nav class="topbar__nav" id="site-nav" aria-label="Site"><div class="pills">${NAV.map(([h, n]) => `<a href="${h}">${n}</a>`).join("")}
    <button data-race-now hidden>Sign up &amp; race</button>
    <div class="menu navmore"><button type="button" class="navmore__btn" aria-haspopup="true" aria-expanded="false">More${icon.chevronD}</button>
      <div class="menu__list glass" hidden>${MORE.map(([h, n]) => `<a href="${h}">${n}</a>`).join("")}</div></div></div></nav>
  <div class="topbar__sp"><div class="topbar__race glass" id="racebar" hidden></div></div>
  ${discordLink}
  <div class="topbar__acct" id="acct"></div>
  <button class="btn btn--icon topbar__menu" id="menubtn" aria-label="Menu" aria-controls="site-nav" aria-expanded="false">${icon.menu}</button>
  <nav id="driver-tools" aria-label="Driver tools" hidden></nav>`;
const navLinks = [...bar.querySelectorAll(".topbar__nav a, .discord-link")];
function markNav() {
  const p = location.pathname;
  navLinks.forEach((a) => {
    const h = a.getAttribute("href");
    const on = h === "/" ? p === "/" : p.startsWith(h) || (h === "/standings" && p.startsWith("/team")) || (h === "/schedule" && p.startsWith("/race/")) || (h.startsWith("/docs") && p.startsWith("/docs"));
    a.toggleAttribute("aria-current", on); if (on) a.setAttribute("aria-current", "page");
  });
  const mb = bar.querySelector(".navmore__btn"); mb.toggleAttribute("data-on", !!bar.querySelector(".navmore a[aria-current]"));
  closeMore();
  closeNav();
  // Restore the active division in the scrollable phone navigation.
  const active = bar.querySelector("#site-nav .pills > [aria-current]");
  if (active && matchMedia("(max-width: 1120px)").matches)
    active.scrollIntoView({ inline: "nearest", block: "nearest" });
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
  if (S.feed === "/f3") parts.push(`<div><span class="big">F3</span></div>`);
  if (S.feed === "/race-b") parts.push(`<div><span class="big">F2</span></div>`);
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
    const rain = w.rain > 0.1, sky = !rain && (w.sky === "cloudy" || w.sky === "sunny") ? cap(w.sky) : "";
    parts.push(`<div class="hide-sm">${rain ? icon.rain : w.sky === "sunny" ? icon.sun : icon.cloud}${rain ? (w.kind === "heavy" ? "Heavy rain" : "Light rain") : wet ? "Drying" : "Dry"}${sky ? `<span class="muted">· ${sky}</span>` : ""}${wet ? `<span class="muted">· ${pct(w.wetness)}% wet</span>` : ""}</div>`);
  }
  if (!S.feed && s.race_b && ["quali", "grid", "race"].includes(s.race_b.phase))
    parts.push(`<div class="hide-sm racebar__other"><a class="plain" href="/race-b" data-external><span class="muted">F2</span>${s.race_b.phase === "race" && s.race_b.lap ? "L" + s.race_b.lap : s.race_b.phase === "quali" ? "Quali" : "Grid"}</a></div>`);
  const hold = divisionHold(r.next, now);
  if (hold)
    parts.push(`<div class="racebar__wait"><span class="muted">Waiting for F2/F3</span>${hold}</div>`);
  else if (r.next && (ph === "break" || ph === "overnight" || ph === "results"))
    parts.push(`<div class="hide-sm"><span class="muted">Qualifying</span>${at(r.next.quali_at)}<span class="muted">· ${until(r.next.quali_at - now)}</span></div>`);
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
function paintTools() {
  const name = S.auth.user;
  bar.querySelector("[data-race-now]").hidden = !!name || guestMode;
  if (name === tools._owner) return;
  tools._owner = name;
  tools.hidden = !name;
  if (!name) return tools.replaceChildren();
  const team = "/team/" + encodeURIComponent(name);
  tools.innerHTML = `
    <button data-tool="script">My script</button>
    <button data-tool="practice">Practice bot</button>
    <button data-tool="setup">Setup</button>
    <a data-tool="livery" href="/livery.html">Livery</a>
    <a data-tool="team" href="${team}">My team</a>
    <a data-tool="recap" href="/recap">Race recap</a>
    <a data-tool="decisions" href="${S.feed || "/"}?decisions=1" data-external>Decisions</a>
    <a data-tool="profile" href="${team}?edit=1">Edit profile</a>
    <a data-tool="privacy" href="/privacy#your-data">Your data</a>`;
}
bar.querySelector("[data-race-now]").addEventListener("click", () => {
  closeNav();
  openLogin(true, null, { raceNow: true });
});
tools.addEventListener("click", e => {
  const button = e.target.closest("button");
  if (!button) return;
  ({ script: openScript, practice: openPractice, setup: openSetup })[button.dataset.tool]();
});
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
  acct.innerHTML = `<div class="menu"><button class="acct glass" data-a="menu" aria-haspopup="true" aria-expanded="false"><i style="background:${esc(color)}"></i><span class="acct__name">${esc(S.auth.user)}</span>${icon.chevronD}</button>
    <div class="menu__list glass" hidden role="menu">
      <a role="menuitem" href="${S.feed || "/"}?decisions=1" data-external>Live decisions</a>
      <button role="menuitem" data-a="script">My script</button><button role="menuitem" data-a="practice">Practice</button><button role="menuitem" data-a="setup">Car setup</button><button role="menuitem" data-a="livery">Livery</button><a role="menuitem" href="/markets">Markets</a>
      <a role="menuitem" href="/recap">Race recap &amp; emails</a>
      <a role="menuitem" href="/discord">Discord &amp; badges</a>
      <a role="menuitem" href="/team/${encodeURIComponent(S.auth.user)}">${guestMode ? "My team &amp; results" : "My team"}</a>
      ${showVerified() ? `<span role="menuitem" class="muted" aria-disabled="true">Verified ✓</span>` : ""}
      ${googleOn && verifyAction ? `<button role="menuitem" data-a="verify">${verifyAction}</button>` : ""}
      ${S.auth.admin ? `<hr><button role="menuitem" data-a="pause">Pause / resume</button><button role="menuitem" data-a="speed">Sim speed…</button>` : ""}
      <hr><a role="menuitem" href="/privacy#your-data">Privacy &amp; your data</a><button role="menuitem" data-a="logout">Log out</button></div></div>`;
}
acct.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]"); if (!b) return;
  const list = acct.querySelector(".menu__list");
  if (b.dataset.a !== "menu") closeAccount();
  switch (b.dataset.a) {
    case "login": return openLogin(false);
    case "signup": return openLogin(true);
    case "menu": list.hidden = !list.hidden; b.setAttribute("aria-expanded", String(!list.hidden)); return;
    case "script": return openScript();
    case "practice": return openPractice();
    case "setup": return openSetup();
    case "livery": location.href = "/livery.html"; return;   // the designer is a full-screen page of its own
    case "verify": return openVerify();
    case "logout": return logout();
    case "pause": return api("/api/control", { action: S.latest && S.latest.paused ? "resume" : "pause" }).catch(toastErr);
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
