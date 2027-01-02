// "/" : the live broadcast. The 3D view fills the screen; these are the thin overlays on top:
// timing tower, event banner, battle panel, selected-car card, camera picker, start lights / quali sheet,
// and on phones a compact control bar and expandable live timing.
import { S, guestMode, on, interpCars, renderTime, select, unlock, selectedCar, multiCar, phase, serverNow, myCars, lapsBehind } from "../store.js";
import { getProfile } from "./pages/profile.js";
import { finale } from "./finale.js";
import { api, want, setView, getData, feedStale, behindLive } from "../net.js";
import { setQualityPref, nextPref } from "../quality.js";
import * as C from "./components.js";
import { esc, lap, gap as fmtGap, countdown, divisionHold, speed, speedUnit, temp, tempUnit, isImperial, toggleUnits, pct, tyreName, tyreCode, carParts, carLabel, hhmm, cap, inkFor, at, until, falling } from "../fmt.js";
import { v3ready } from "../three/boot.js";
import { liveGap, gapSlot, penSlot, penBar, owes, paintGaps } from "../gaps.js";
import { behindPole, divisionOf, noEndurance, penaltyHeadline, provisionalGrid, recordSpeeds } from "./race-data.js";
import { insetBattle, timingPitch, timingRows } from "./hud-geometry.js";
import { hudLayout } from "./hud-layout.js";
import { decisionPanel, inspecting, startDecisions, stopDecisions, invalidateDecisions } from "./decisions.js";
import { wheelTemperatures } from "./wheel-temps.js";
import { setMap, setFollow } from "../map2d.js";
import { openFirstDrive, runGuest } from "./first-drive.js";
import { openScript, openLogin, openPractice, openSetup } from "./account.js";
import { teamColor } from "./pages/common.js";
import { PLAN, BOX } from "./carplan.js";
import { act } from "../track.js";
import { gearbox, RPM_MAX } from "../sound/model.js";
import { attachSound, toggleSound, onSound, soundState, setSoundView } from "../sound/index.js";
import { paintSoundBtn, toggleSoundPanel, closeSoundPanel } from "../sound/panel.js";
import { mountRadio, listHTML as radioList } from "./radio.js";
import { onGraphics, sceneMode } from "../graphics.js";
import { paintGfxBtn, toggleGfxPanel, closeGfxPanel } from "./gfxpanel.js";

const MOBILE = matchMedia("(max-width: 1024px)");
const CAMS = [["auto", "Director"], ["chase", "Chase"], ["tv", "TV"], ["cockpit", "Onboard"], ["heli", "Heli"], ["hover", "Hover"], ["fixed", "Fixed"], ["free", "Free"], ["map", "Map"]];
const CAM_HELP = {
  hover: "Floats along above your car, always from the same side. Scroll to zoom, drag to turn. Double-click to reset (9)",
  fixed: "Stands still over the whole track. Scroll to zoom in on a spot, drag to move, Shift+drag to turn. Double-click for the whole track (0)",
};
if (sceneMode(new URLSearchParams(location.search)) === "broadcast") {
  CAMS.splice(3,0,["tcam", "T-cam"],["rear", "Rear"]);
}

// Each feed has its own store. Close the old broadcast before the countdown,
// then use a full navigation when the corresponding qualifying server is ready.
export async function mount(el) {
  if (S.demo || S.sample || S.feed === "/practice") return mountFeed(el);
  const target = ({ "": "/endurance", "/race-b": "/endurance-f2", "/f3": "/endurance-f3" })[S.feed] || S.feed;
  const stop = await mountFeed(el);
  let disposed = false, timer, event, offset, waiting = false;
  const now = () => Date.now() / 1000 + offset;
  const refresh = async () => {
    try {
      const sched = await api("/api/schedule");
      if (disposed) return;
      offset = sched.now - Date.now() / 1000;
      event = sched.endurance?.[0];
      if (event && !event.pause_at && event.state === "next") {
        // A cached schedule from before the race server updated.
        timer = setTimeout(refresh, 60000);
        return;
      }
      if (!event?.pause_at || now() >= event.flag_at) {
        if (waiting && !C.modalOpen()) location.reload();
        else if (waiting) timer = setTimeout(refresh, 2000);
        return;
      }
      tick();
    } catch {
      if (!disposed) timer = setTimeout(refresh, 5000);
    }
  };
  function tick() {
    const t = now();
    if (t < event.pause_at) {
      timer = setTimeout(refresh, Math.min(60000, 1000 * (event.pause_at - t)));
      return;
    }
    const feeds = event.divisions || [];
    const live = feeds.find(d => d.url === target) || feeds.find(d => /^\/endurance(?:-f[23])?$/.test(d.url));
    if (live && live.ready !== false && t >= event.quali_at && !C.modalOpen()) {
      if (live.url !== S.feed || waiting) location.replace(live.url + location.search);
      return;
    }
    if (!waiting) {
      waiting = true;
      stop();
      document.body.classList.add("event-wait");
      el.innerHTML = `<section class="event-clock">
        <h1>${esc(event.event)}</h1>
        <div class="label">F1 · F2 · F3 qualifying</div>
        <div class="event-clock__time" role="timer"></div>
        <div class="event-clock__track"></div>
        <div class="muted">Grid lock ${at(event.grid_at)} · Lights out ${at(event.start_at, true)}</div>
        <a class="btn btn--sm" href="/schedule">Event schedule</a>
      </section>`;
    }
    const remaining = event.quali_at - t;
    el.querySelector(".event-clock__time").textContent = remaining > 0 ? countdown(remaining) : countdown(event.start_at - t);
    if (remaining <= 0) el.querySelector(".label").textContent = live?.ready === false ? "Opening " + live.name + " · Lights out in" : "Lights out";
    el.querySelector(".event-clock__track").textContent = event.name || (t < event.reveal_at ? "Track reveal " + at(event.reveal_at) : "Revealing track…");
    const retry = remaining <= 0 || (!event.name && t >= event.reveal_at);
    timer = setTimeout(retry ? refresh : tick, retry ? 2000 : 500);
  }
  refresh();
  return () => {
    disposed = true;
    clearTimeout(timer);
    if (!waiting) stop();
    document.body.classList.remove("event-wait");
  };
}

async function mountFeed(el) {
  const demo = S.demo;
  const PR = S.feed === "/practice";   // the practice track: lap times, no race
  const LONG = S.feed.startsWith("/endurance"), LONG_FEEDS = ["/endurance", "/endurance-f2", "/endurance-f3"];      // the 24-hour race
  const F3 = S.feed === "/f3" || S.feed === "/endurance-f3", RB = F3 || LONG || S.feed === "/race-b";     // not the main race
  const division = F3 ? "F3" : !RB || S.feed === "/endurance" ? "F1" : "F2";     // F2: the second division, alongside the main race
  const release = want();
  const subs = [];
  // On Low quality the page starts on the map and fetches the 3D view (three.js + models, ~2 MB) only when the
  // viewer chooses a camera or the connection recovers to High
  const lazy3d = S.quality === "low";
  let v3 = null, no3d = false, gone = false, loading3d = false, cameraRequest = 0;
  document.getElementById("stage").hidden = false;
  let cam = "auto", last3d = "auto", userMap = false, topReady = false;   // userMap: the viewer picked the map (vs. a Low start)
  // the server sends only what this view draws (the sound adds just what the engines read: server.py feed_plan)
  const tellFeed = () => setView(cam === "map" ? "map" : "3d", soundState().playing);
  const setCamMode = async (k, byUser = false) => {
    const request = ++cameraRequest;
    if (byUser) userMap = k === "map";
    if (k !== "map" && !v3 && !no3d) {
      loading3d = true; repaintTop();
      const loaded = await v3ready();
      if (gone || request !== cameraRequest) return;
      loading3d = false;
      v3 = loaded;
      if (v3) setSoundView(v3);
      else {
        no3d = true;
        camBar.querySelectorAll('[data-cam]:not([data-cam="map"])').forEach(b => { b.disabled = true; });
        if (byUser) C.toast("3D unavailable. Showing the map.");
      }
      if (!byUser && S.quality === "low") k = "map";
    }
    if (k !== "map" && !v3) k = "map";
    if (k === "map") loading3d = false;
    if (k !== "map") last3d = k;
    if (k !== cam) act("cam", { mode: k });
    else if (byUser) v3?.resetView();   // picked again: back to how it opens
    if (k === "hover" && byUser && S.selBy !== "user") {   // your own car, unless you picked another one
      const own = myCars().find(c => c.st === "track") || myCars().find(c => !out(c));
      if (own) pick(own.id);
    }
    cam = k;
    if (k === "map") { v3 && v3.set3d(false); setMap(true); }
    else { setMap(false); if (v3) { v3.set3d(true); v3.setCam(k); } }
    camBar.querySelectorAll("[data-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cam === k)));
    paintFollow();
    tellFeed();
    repaintTop();
  };
  const repaintTop = () => { if (topReady) paintMobileTop(); };   // the phone top bar is built further down
  // a Low start put this viewer on the map; once the connection is good enough for High, give it the broadcast back
  const upgrade3d = () => { if (S.quality === "high" && cam === "map" && !userMap && !no3d && !loading3d) setCamMode(last3d); };

  el.innerHTML = `<div class="bc bc--race">
    <div class="bc__scrim"></div>
    <div class="preview-cars glass" id="preview-cars" hidden>
      <select aria-label="Watch car"></select>
      <button type="button">Standings</button>
      <a href="/practice" data-external>Live practice</a>
    </div>
    <div class="bc__tower glass" id="tower"></div>
    <div class="bc__top"><div class="bc__pillslot" id="pill"></div><div class="bc__banner" id="banner"></div><div class="bc__pen glass" id="penclock" role="status" hidden></div></div>
    <div class="bc__finish glass" role="status"></div>
    <div class="bc__center" id="center"></div>
    <div class="bc__battle glass" id="battle" hidden></div>
    <div class="bc__card glass" id="card" hidden></div>
    <div class="bc__cam glass pills" id="cam" role="group" aria-label="Camera"><button class="bc__lock" data-lock hidden></button>${CAMS.map(([k, n]) => `<button data-cam="${k}" aria-pressed="${k === "auto"}"${CAM_HELP[k] ? ` title="${CAM_HELP[k]}"` : ""}>${n}</button>`).join("")}<button data-follow aria-pressed="false" title="Keep the map on the selected car (F)" hidden>Follow</button><button class="bc__q" data-q></button><button class="bc__snd" data-snd aria-haspopup="dialog" aria-expanded="false"></button><button class="bc__gfx" data-gfx aria-haspopup="dialog" aria-expanded="false"></button><button data-layout aria-haspopup="dialog" aria-expanded="false">Edit HUD</button><button class="bc__hud" data-hud></button><button class="bc__cine" data-cine aria-label="Cinematic: hide every menu" title="Cinematic: hide every menu, just the picture (C)"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/></svg></button></div>
    <button class="bc__cinex glass" data-cinex>Exit cinematic <span class="muted">C / Esc</span></button>
    <div class="bc__credit">Car: “F1 NOVA”, built for Pitwall by a friend of the grid · press X to see inside</div>
    <div class="bc__mtop" id="mtop">
      <div class="bc__status glass" id="mstatus"></div>
      <div class="bc__tools glass">
        <button data-view aria-expanded="false" aria-controls="cam">View ${C.icon.chevronD}</button>
        <button class="bc__msnd" data-snd aria-haspopup="dialog" aria-expanded="false"></button>
        <button class="bc__msnd" data-gfx aria-haspopup="dialog" aria-expanded="false"></button>
      </div>
      <button class="bc__mlock glass" data-lock aria-label="Unlock camera" hidden></button>
    </div>
    <div class="bc__radio glass" id="radio" role="log" aria-label="Team radio" hidden></div>
    <div class="sheet bc__sheet" id="sheet"><button class="sheet__handle" aria-label="Expand live timing" aria-expanded="false" aria-controls="sheetbody"></button>
      <div class="sheet__tabs" role="tablist"><button data-tab="standings" role="tab">Live order</button><button data-tab="car" role="tab">Car</button><button data-tab="grid" role="tab" hidden>Grid</button><button data-tab="rc" role="tab" aria-label="Race control">Control</button><button data-tab="radio" role="tab">Radio</button></div>
      <div class="sheet__body" id="sheetbody"></div></div>
  </div>`;
  const $ = (id) => el.querySelector("#" + id);
  const camBar = $("cam");
  const radioUi = mountRadio($("radio"));   // team radio panel (js/ui/radio.js)
  camBar.addEventListener("click", (e) => {
    if (e.target.closest("[data-lock]")) return toggleLock();
    if (e.target.closest("[data-snd]")) { closeGfxPanel(); return toggleSoundPanel(sndBtn, el); }
    if (e.target.closest("[data-gfx]")) { closeSoundPanel(); return toggleGfxPanel(gfxBtn, el, layout); }
    if (e.target.closest("[data-q]")) return cycleQuality();
    if (e.target.closest("[data-layout]")) { closeView(); closeSoundPanel(); closeGfxPanel(); return layout.open(); }
    if (e.target.closest("[data-hud]")) { closeView(); return toggleHud(); }
    if (e.target.closest("[data-follow]")) { closeView(); return toggleFollow(); }
    if (e.target.closest("[data-cine]")) { closeView(); return setCine(true); }
    const b = e.target.closest("[data-cam]"); if (b) { closeView(); setCamMode(b.dataset.cam, true); }
  });
  // stream quality: Auto (measured, js/quality.js) / High / Low. Low = fewer, leaner frames; it doesn't change how the 3D picture is drawn
  const qBtn = camBar.querySelector("[data-q]");
  function cycleQuality() { setQualityPref(nextPref()); act("quality", { pref: S.qualityPref }); }
  const qLabel = () => S.qualityPref === "auto" ? `Auto<span class="muted"> · ${S.quality === "low" ? "Low" : "High"}</span>` : S.qualityPref === "low" ? "Low" : "High";
  function paintQuality(b) {
    if (!b) return;
    const n = S.net || {}, html = qLabel();
    if (b._h !== html) { b.innerHTML = html; b._h = html; }
    b.setAttribute("aria-label", `Stream quality: ${S.qualityPref}${S.qualityPref === "auto" ? ", now " + S.quality : ""}. Change`);
    b.title = `Stream quality: ${S.qualityPref === "auto" ? "Auto (picks Low on a slow or unsteady connection)" : S.qualityPref === "low" ? "Low" : "High"}.`
      + ` Low sends fewer, smaller updates; the picture and the race itself are the same.`
      + (n.kbps ? ` Now ${n.kbps.toFixed(0)} kbit/s, ${(n.delay * 1000).toFixed(0)} ms behind.` : "");
  }
  subs.push(on("quality", () => { paintQuality(qBtn); paintMobileTop(); upgrade3d(); }));
  // sound (js/sound): engines, battery, effects and music while this page is open; the button opens its mixer
  const sndBtn = camBar.querySelector("[data-snd]");
  const detachSound = attachSound(v3, el.querySelector(".bc"), name => S.sample || demo ? Promise.resolve({}) : getProfile(name));
  subs.push(onSound(tellFeed));   // engines and effects need the scene detail even on the map
  paintSoundBtn(sndBtn);
  // Rendering quality is independent of the network stream.
  const gfxBtn = camBar.querySelector("[data-gfx]");
  subs.push(onGraphics(() => { paintGfxBtn(gfxBtn); paintMobileTop(); }));
  paintGfxBtn(gfxBtn);
  // camera lock: picking a car locks onto it (the director varies the shot but never leaves it); one click unlocks,
  // or locks onto whatever car is on screen
  const lockBtn = camBar.querySelector("[data-lock]");
  function toggleLock() {
    if (S.locked != null) unlock();
    else if (S.selected != null) select(S.selected, "user");
    paintLock();
  }
  const driverParts = (c) => demo?.owner === c.owner || (PR && !S.auth.user && c.owner === S.guest?.owner)
    ? ["YOUR BOT", ""] : carParts(c);
  const shortName = (c) => { const [o, n] = driverParts(c); return esc(o) + (multiCar() && n ? " " + esc(n) : ""); };
  function lockHTML(compact) {
    const lk = carById(S.locked), sel = carById(S.selected);
    if (lk) return `${C.icon.lock}<span>${compact ? "" : "Locked on "}<b>${shortName(lk)}</b></span>${compact ? C.icon.close : '<span class="muted">Unlock</span>'}`;
    return sel ? `${C.icon.unlock}<span>Lock on <b>${shortName(sel)}</b></span>` : "";
  }
  function paintLock() {
    const html = lockHTML(false);
    lockBtn.hidden = !html;
    lockBtn.setAttribute("aria-pressed", String(S.locked != null));
    lockBtn.setAttribute("aria-label", S.locked != null ? "Unlock camera" : "Lock camera on this car");
    lockBtn.title = S.locked != null ? "The camera stays on this car. Click (or press L) to let the director choose." : "Keep the camera on this car (L)";
    if (lockBtn._h !== html) { lockBtn.innerHTML = html; lockBtn._h = html; }
  }
  subs.push(on("lock", paintLock), on("select", paintLock));
  // Follow (map only): the 2D map stays zoomed in on the selected car; dragging the map lets go again
  const followBtn = camBar.querySelector("[data-follow]");
  function paintFollow() {
    followBtn.hidden = cam !== "map" && !MOBILE.matches;
    followBtn.textContent = cam === "map" ? "Follow" : "Map + follow";
    followBtn.setAttribute("aria-pressed", String(cam === "map" && !!S.opts.follow));
  }
  function toggleFollow() {
    const enteringMap = cam !== "map";
    if (enteringMap) setCamMode("map", true);
    setFollow(enteringMap || !S.opts.follow);
    paintFollow();
    act("follow", { on: S.opts.follow });
  }
  subs.push(on("follow", paintFollow));
  // Subscribe immediately so the timing tower and controls work during the
  // Three.js download. A later camera choice wins if the import is still pending.
  if (!lazy3d) tellFeed();
  // Share repeatable camera previews without changing live viewer defaults.
  const watchQuery = new URLSearchParams(location.search);
  const directorReplay = !demo && watchQuery.get("broadcast") === "director";
  // A local Director clip has no live stream. A saved low-bandwidth
  // preference should not open the track map in place of this replay.
  const previewCam = directorReplay ? "auto" :
    watchQuery.has("fixtures") && CAMS.find(([key])=>key===watchQuery.get("camera"))?.[0];
  const cameraReady = previewCam ? setCamMode(previewCam,true) : setCamMode(lazy3d ? "map" : demo ? "chase" : "auto");
  paintQuality(qBtn);

  // ---------------------------------------------------------------- tower
  const towerEl = $("tower");
  let rowHeight;
  let towerMode = "int", towerPicked = false, collapsed = false;
  try { collapsed = localStorage.getItem("pw_tower") === "focus"; } catch {}
  const rowEls = new Map(), flashes = new Map();
  towerEl.innerHTML = `<div class="tower__race" id="twRace"></div><div class="tower__head" id="twh"></div><div class="tower__list" id="twl"></div><div id="twt"></div><div id="timing-tools"></div>`;
  const twl = $("twl"), twh = $("twh"), twt = $("twt");
  // The rain fixture has no signed-in team. Keep a picker outside the
  // configurable HUD so even a hidden timing tower can be recovered.
  const preview = $("preview-cars"), picker = preview.querySelector("select");
  function paintPreview() {
    if (!S.sample || !S.latest || demo) return;
    if (preview.hidden) {
      const cars = S.latest.cars.slice().sort((a,b) => a.name.localeCompare(b.name, undefined, {numeric:true}));
      if (!cars.length) return;
      picker.add(new Option("Watch car", ""));
      for (const c of cars) picker.add(new Option(c.name, c.id));
      preview.hidden = false;
    }
    if (document.activeElement !== picker) picker.value = S.locked ?? "";
  }
  function revealPreview(tab) {
    if (hudOff) { hudOff = false; paintHud(); }
    layout.revealMobileTiming();
    showSheet(true, tab);
  }
  preview.querySelector("button").addEventListener("click", () => revealPreview("standings"));
  picker.addEventListener("change", () => {
    if (!picker.value) return unlock();
    pick(Number(picker.value));
    revealPreview("car");
    if (cam === "auto" || cam === "map" || cam === "orbit") setCamMode("chase", true);
  });
  let rosterKey, otherDivision;
  let autoWatch = watchQuery.get("watch") === "mine";
  function watchCar(id) {
    const car = myCars().find(c => c.id === id);
    if (!car || out(car)) return;
    pick(id);
    if (cam === "auto" || cam === "orbit" || cam === "map") setCamMode("chase", true);
    if (MOBILE.matches) showSheet(false, "car");
  }
  // These actions belong to the signed-in driver's timing panel. Leave the
  // public broadcast and the navigation dock alone.
  const timingTools = $("timing-tools");
  const editors = `<div class="driver-editors" role="group" aria-label="My team tools">
    <button type="button" data-racer="script" aria-label="My script">Script</button>
    <button type="button" data-racer="practice" aria-label="Practice bot">Practice</button>
    <a data-racer="livery" href="/customizer.html" data-external>Livery</a>
    <a data-racer="garage" href="/customizer.html?tab=garage" data-external aria-label="Pit garage">Pit</a>
  </div>`;
  function editDriver(e) {
    const action = e.target.closest("[data-racer]")?.dataset.racer;
    if (action === "script") openScript();
    if (action === "practice") openPractice();
  }
  towerEl.addEventListener("click", editDriver);
  const canEdit = () => !!S.auth.user && !demo && !S.sample;
  function watchButtons() {
    const cars = myCars().sort((a,b) => a.num - b.num);
    if (!cars.length) {
      if (PR || !otherDivision) return "";
      const url = LONG ? LONG_FEEDS[otherDivision - 1] : ["", "/", "/race-b", "/f3"][otherDivision];
      return `<a class="watch-team btn btn--sm" href="${url}?watch=mine" data-external>Watch my team in F${otherDivision} ›</a>`;
    }
    return '<div class="watch-team" role="group" aria-label="Watch my cars"><span>Watch</span>' + cars.map(c => {
      const name = cars.length > 1 ? "Car " + c.num : "my car";
      const label = out(c) ? name + " · Out" : "Watch " + name;
      return `<button type="button" data-watch="${c.id}" aria-label="${esc(label)}" title="${esc(label)}" aria-pressed="${S.locked === c.id}" ${out(c) ? "disabled" : ""}>${out(c) ? "Out" : cars.length > 1 ? esc(c.num) : "Car"}</button>`;
    }).join("") + '</div>';
  }
  function updateWatch() {
    const owner = S.auth.user;
    if (!owner || demo || S.sample || !S.latest) {
      rosterKey = otherDivision = null;
    } else if (!PR && !myCars().length) {
      const key = owner + "/" + S.latest.race?.race_id + "/" + phase();
      if (key !== rosterKey) {
        rosterKey = key;
        otherDivision = null;
        api(LONG ? "/api/schedule" : "/api/divisions").then((data) => {
          const level = divisionOf(owner, LONG, data);
          if (!gone && key === rosterKey && [1,2,3].includes(level) && level !== +division[1])
            otherDivision = level;
        }).catch(() => {});
      }
    }
    if (autoWatch && owner && !demo && !S.sample) {
      const car = myCars().find(c => !out(c));
      if (car) {
        autoWatch = false;
        watchQuery.delete("watch");
        history.replaceState(null, "", location.pathname + (watchQuery.size ? "?" + watchQuery : "") + location.hash);
        watchCar(car.id);
      }
    }
  }
  function watchClick(e) {
    const button = e.target.closest("[data-watch]");
    if (button) watchCar(+button.dataset.watch);
  }
  towerEl.addEventListener("click", (e) => {
    const m = e.target.closest("[data-mode]");
    if (m) { towerMode = m.dataset.mode; towerPicked = true; return paint(); }
    const toggle = e.target.closest("[data-collapse]");
    if (toggle) {
      toggleTower();
      if (!e.detail) twh.querySelector("[data-collapse]")?.focus();
      return;
    }
    const r = e.target.closest(".trow[data-id]");
    if (r && r.dataset.id) pick(+r.dataset.id);
  });
  function toggleTower() {
    collapsed = !collapsed;
    try { localStorage.setItem("pw_tower", collapsed ? "focus" : "full"); } catch {}
    towerEl.scrollTop = 0;
    paint();
  }
  function pick(id) { select(id, "user"); if (v3 && v3.director) v3.director.until = 0; }   // locks the camera on it
  subs.push(on("flash", ({ id, dir }) => flashes.set(id, { dir, at: performance.now() })));

  // ---------------------------------------------------------------- qualifying grid (GRID tower mode, Grid tab)
  // Saved when the grid forms (race/director.py form_grid): /api/results?race=<id> has it as quali (main race)
  // and race_b_quali (F2). Until it loads, the live quali times stand in.
  let qg = { rid: null, data: null, at: 0 };
  function loadGrid(s) {
    // The local replay contains a race segment without a qualifying grid.
    if (s?.pitReplay || directorReplay) return;
    const rid = s && s.race && s.race.race_id, ph = phase(s);
    if (!rid || PR || !["grid", "race", "results"].includes(ph)) return;
    if (qg.rid === rid && (qg.data || Date.now() - qg.at < 15000)) return;
    if (qg.rid !== rid) qg = { rid, data: null, at: 0 };
    qg.at = Date.now();
    getData("/api/results?race=" + rid, `results/${rid}.json`).then(({ data: j }) => { const q = F3 ? j.f3_quali : division === "F2" ? j.race_b_quali : j.quali; if (q && q.grid && qg.rid === rid) { qg.data = q; paint(); paintSheet(); } }).catch(() => {});
  }
  const hasGrid = (s) => !PR && ["grid", "race", "results"].includes(phase(s)) && (!!qg.data || Object.keys(s.quali || {}).length > 0);
  /** The cars in grid order: [{car (live, may be missing), name, gpos, time}], then cars that weren't on it. */
  function gridRows(s) {
    const byName = new Map(s.cars.map((c) => [c.name, c]));
    const times = (qg.data && qg.data.times) || s.quali || {};
    const grid = qg.data && qg.data.grid ? qg.data.grid.map((g) => g.car)
      : LONG ? [] : provisionalGrid(s.cars, times);      // endurance: lap times of different sessions, only the server knows the order
    const out = grid.map((name, i) => ({ car: byName.get(name), name, gpos: i + 1, time: times[name] }));
    const seen = new Set(grid);
    for (const c of s.cars.filter((c) => c.pos != null && !seen.has(c.name)).sort((a, b) => a.pos - b.pos)) out.push({ car: c, name: c.name, gpos: null, time: null });
    return out;
  }
  function gridGap(r, pole, racing) {
    const gap = LONG || r.gpos === 1 ? null : behindPole(r.time, pole);
    const q = r.time == null ? `<span class="faint">no time</span>` : gap == null ? lap(r.time) : "+" + gap.toFixed(3);
    const c = r.car, d = racing && c && c.pos != null && r.gpos != null ? r.gpos - c.pos : 0;
    return q + (d ? ` <span class="${d > 0 ? "good" : "bad"}" title="${d > 0 ? "Up" : "Down"} ${Math.abs(d)} since the start">${d > 0 ? "▲" : "▼"}${Math.abs(d)}</span>` : "");
  }
  function gridRowHTML(r, pole, racing, mine) {
    const c = r.car || { id: "", color: teamColor(r.name.split("#")[0]) };
    const [o, n] = carParts(r.name);
    return C.towerRow({ id: c.id, pos: r.gpos ?? "–", color: c.color, owner: o, num: multiCar() ? n : "", gapHTML: gridGap(r, pole, racing),
      cls: [mine.has(c.id) && "own", c.id === S.selected && "sel", (!r.car || out(r.car)) && "out"].filter(Boolean).join(" ") });
  }
  function gridFoot() {
    const dnq = qg.data && qg.data.dnq;
    if (RB || !dnq || !dnq.length) return "";
    return `<div class="tower__foot"><span>Other divisions · ${dnq.map((o) => esc(String(o).toUpperCase())).join(", ")} · <a href="/race-b" data-external>F2</a> · <a href="/f3" data-external>F3</a></span></div>`;
  }

  // qualifying: the time that sets the grid (race/director.py lap_done), not the car's raw best lap, which also has
  // laps started after the flag or deleted for track limits. Practice: the best lap.
  const qBest = (c) => PR ? c.best : ((S.latest && S.latest.quali) || {})[c.name];
  function runningOrder(s, inQ) {
    const rows = s.cars.filter(c => c.pos != null).sort((a, b) => a.pos - b.pos);
    if (inQ) rows.sort((a, b) => (qBest(a) ?? Infinity) - (qBest(b) ?? Infinity));
    return rows;
  }
  function gapHTML(c, i, rows, inQ) {
    if (c.retired) return C.chip("OUT", "alert");
    if (demo?.finished) return (c.owner === demo.owner ? demo.time : demo.rival).toFixed(3) + " s";
    if (inQ) return qBest(c) != null ? lap(qBest(c)) : "";
    if (inPits(c)) return C.chip("pit");
    if (i === 0) return towerMode === "tyres" ? `${c.age ?? "–"} L` : "Leader";
    if (towerMode === "tyres") return `${c.age ?? "–"} L`;
    const laps = towerMode === "leader" ? c.lapsDown : lapsBehind(c, rows[i - 1]);   // INT: to the car ahead, not the leader
    if (laps >= 1) return fmtGap(0, laps);
    return gapSlot(c, towerMode === "leader" ? "lead" : "int");
  }
  const inPits = (c) => c.inPit ?? !!(c.st && c.st !== "track");   // the flag comes with every position, st once a second
  const out = (c) => c.retired || c.st === "retired";
  function battlePair(rows) {   // a fight for a place: cars within 3 s
    const sel = rows.find((c) => c.id === S.selected);
    if (!sel) return null;
    const i = rows.indexOf(sel);
    const ahead = rows[i - 1], behind = rows[i + 1];
    const fights = (a, b) => {
      if (!a || !b || a.lapsDown || out(a) || out(b) || inPits(a) || inPits(b)) return false;
      const g = liveGap(a);
      return g != null && g < 3.0;
    };
    return fights(sel, ahead) ? [sel, ahead] : fights(behind, sel) ? [behind, sel] : null;
  }

  function paint() {
    const s = S.latest;
    if (!s) { towerEl.hidden = true; return; }
    const ph = phase(s), inQ = ph === "quali" || PR;
    loadGrid(s);
    if (MOBILE.matches) return;   // The sheet owns timing on narrow screens.
    if (twl.matches(":active")) return;
    const gridOk = hasGrid(s);
    if (towerMode === "grid" && !gridOk) towerMode = "int";
    const mode = gridOk && (towerMode === "grid" || (ph === "grid" && !towerPicked)) ? "grid" : towerMode;   // on the grid: the grid
    const grid = mode === "grid" && !collapsed ? gridRows(s) : null;
    const showTools = canEdit();
    if (showTools !== timingTools._shown) {
      timingTools.innerHTML = showTools ? editors : "";
      timingTools._shown = showTools;
    }
    const timingHeight = innerHeight - (showTools ? 37 : 0);
    const pitch = timingPitch(timingHeight, grid?.length ?? s.cars.length);
    if (rowHeight !== pitch) {
      rowHeight = pitch;
      towerEl.style.setProperty("--row-height", pitch + "px");
    }
    const rows = runningOrder(s, inQ);
    const pair = battlePair(rows);
    const mine = new Set(myCars().map((c) => c.id));
    const bestTime = c => inQ ? qBest(c) : c.best;
    let fastest = Infinity;
    for (const c of rows) {
      const best = bestTime(c);
      if (best > 0 && best < fastest) fastest = best;
    }
    towerEl.hidden = false;
    towerEl.classList.toggle("tower--collapsed", collapsed);
    towerEl.classList.add("tower");
    const sc = s.sc && s.sc.on;
    const race = $("twRace");
    const distance = s.race?.laps_total;
    const raceTitle = demo ? "Sprint" : PR ? "Practice" : inQ ? "Qualifying" : ph === "grid" ? "Starting grid" :
      ph === "race" ? `Lap <b>${s.race?.lap || (rows[0]?.laps ?? 0) + 1}</b>${distance ? `<span>/ ${distance}</span>` : ""}` : "Classification";
    const record = ph === "race" && Number.isFinite(fastest)
      ? `<span class="tower__record" title="Fastest lap" aria-label="Fastest lap ${lap(fastest)}">${lap(fastest)}</span>` : "";
    const heading = `<i class="tower__mark" aria-hidden="true"></i><strong>${raceTitle}</strong>${sc ? '<b class="tower__sc">SC</b>' : record}`;
    if (race._h !== heading) { race.innerHTML = heading; race._h = heading; }
    twh.className = "tower__head" + (sc && collapsed ? " tower__head--sc" : "");
    const collapseBtn = `<button class="btn btn--icon" data-collapse aria-label="Focus standings on selected driver" aria-expanded="true" aria-controls="twl" title="Focus on selected driver (T)">${C.icon.chevronL}</button>`;
    const head = collapsed
      ? `<button class="tower__expand" data-collapse aria-expanded="false" aria-controls="twl" title="All standings (T)">
          <span class="label">${sc ? "Safety car" : demo ? "Sprint" : PR ? "Practice" : inQ ? "Qualifying" : "Standings"}</span>
          <span>All ${rows.length}${C.icon.chevronD}</span></button>`
      : PR || demo ? `<span class="label">${demo ? "SPRINT" : "BEST LAPS"}</span>${collapseBtn}` : `<div class="seg" role="group" aria-label="Tower shows">${[["int", "INT"], ["leader", "LEADER"], ["tyres", "TYRES"], ...(gridOk ? [["grid", "GRID", "Qualifying: the starting grid and lap times"]] : [])].map(([k, n, t]) => `<button data-mode="${k}" class="${mode === k ? "on" : ""}"${t ? ` title="${t}"` : ""}>${n}</button>`).join("")}</div>${collapseBtn}`;
    if (twh._h !== head) { twh.innerHTML = head; twh._h = head; }
    if (grid) {
      twl.classList.remove("tower__list--split");
      return paintGridTower(s, mine, grid);
    }
    paintBattle(pair);
    const indices = timingRows(rows.length, rows.findIndex(c => c.id === S.selected), collapsed);
    twl.style.height = indices.length * rowHeight + "px";
    twl.classList.toggle("tower__list--split", indices[1] > 1);
    battleEl.classList.toggle("bc__battle--inset", insetBattle(timingHeight, indices.length, rowHeight));
    const seen = new Set(), now = performance.now();
    indices.forEach((i, slot) => {
      const c = rows[i];
      seen.add(c.id);
      const [o, n] = driverParts(c);
      const f = flashes.get(c.id), fl = f && now - f.at < 1600 ? f.dir : "";
      const cls = [mine.has(c.id) && "own", c.id === S.selected && "sel", pair && pair.some((p) => p.id === c.id) && "battle", (c.lapsDown >= 1 || c.retired) && "out", bestTime(c) === fastest && (inQ || ph === "race") && "fastest", fl].filter(Boolean).join(" ");
      const html = C.towerRow({ id: c.id, pos: inQ ? i + 1 : c.pos, color: c.color, owner: o, num: multiCar() ? n : "", gapHTML: gapHTML(c, i, rows, inQ),
        pen: inQ ? 0 : c.pen, penHTML: owes(c), tyre: c.tyre, wear: c.wear, drs: c.drsOpen || c.drs > 40 ? "on" : c.drs_available ? "avail" : "", cls });
      let r = rowEls.get(c.id);
      if (!r) { r = document.createElement("div"); r.style.transform = `translateY(${slot * rowHeight}px)`; twl.append(r); rowEls.set(c.id, r); }
      if (r._h !== html) { r.innerHTML = html; r._h = html; }
      const ty = `translateY(${slot * rowHeight}px)`;
      if (r.style.transform !== ty) {
        const was = r._i ?? i;
        r.style.transform = ty;
        r._moveUntil = now + 450; r._up = i < was;
      }
      r._i = i;
      r.className = "tower__slot" + (slot%2 ? " tower__slot--alt" : "") + (r._moveUntil > now ? " is-moving" + (r._up ? " is-up" : "") : "");
    });
    for (const [id, r] of rowEls) if (!seen.has(id)) { r.remove(); rowEls.delete(id); }
    paintGaps(twl);
    // team points (v1 style, live): only when players run several cars
    let foot = "";
    if (!collapsed && multiCar() && rows.length) {
      foot = `<div class="tower__foot"><span>${esc(s.race?.type ? cap(s.race.type) : "Classic")} · ${rows.length} cars</span><span>${s.weather?.snow > 0.05 ? "snow " + pct(s.weather.snow) + "%" : s.weather && s.weather.wetness > 0.05 ? "wet " + pct(s.weather.wetness) + "%" : ""}</span></div>`;
    }
    if (twt._h !== foot) { twt.innerHTML = foot; twt._h = foot; }
  }

  function paintGridTower(s, mine, g) {
    const pole = g[0] && g[0].time, racing = phase(s) === "race" || phase(s) === "results";
    twl.style.height = g.length * rowHeight + "px";
    const seen = new Set(), now = performance.now();
    g.forEach((r, i) => {
      const key = r.car ? r.car.id : "g:" + r.name;
      seen.add(key);
      const html = gridRowHTML(r, pole, racing, mine);
      let el2 = rowEls.get(key);
      if (!el2) { el2 = document.createElement("div"); el2.style.transform = `translateY(${i * rowHeight}px)`; twl.append(el2); rowEls.set(key, el2); }
      if (el2._h !== html) { el2.innerHTML = html; el2._h = html; }
      const ty = `translateY(${i * rowHeight}px)`;
      if (el2.style.transform !== ty) { const was = el2._i ?? i; el2.style.transform = ty; el2._moveUntil = now + 450; el2._up = i < was; }
      el2._i = i;
      el2.className = "tower__slot" + (i%2 ? " tower__slot--alt" : "") + (el2._moveUntil > now ? " is-moving" + (el2._up ? " is-up" : "") : "");
    });
    for (const [id, r] of rowEls) if (!seen.has(id)) { r.remove(); rowEls.delete(id); }
    const foot = gridFoot() || `<div class="tower__foot"><span>Grid from qualifying${racing ? " · ▲▼ places since the start" : ""}</span></div>`;
    if (twt._h !== foot) { twt.innerHTML = foot; twt._h = foot; }
    paintBattle(null);
  }

  // ---------------------------------------------------------------- battle panel
  const battleEl = $("battle");
  let battleSince = new Map();
  function paintBattle(pair) {
    if (!pair || PR || MOBILE.matches || phase() !== "race") { battleEl.hidden = true; return; }
    const [chaser, held] = pair;
    const key = chaser.id + ">" + held.id, gap = liveGap(chaser);
    if (!battleSince.has(key)) battleSince = new Map([[key, { at: performance.now(), g0: gap }]]);
    const b = battleSince.get(key), secs = (performance.now() - b.at) / 1000;
    const trend = secs > 8 && b.g0 != null && gap != null ? b.g0 - gap : 0;
    const side = (c, right) => {
      const [o, n] = driverParts(c);
      const name = `<span class="bt__name">${esc(o)} ${multiCar() ? esc(n) : ""}</span>`;
      const meta = [C.tyre(c.tyre), c.age != null ? `<span>${c.age} ${c.age === 1 ? "lap" : "laps"}</span>` : "", c.wear != null ? `<span class="meter wear tyre--${tyreCode(c.tyre)}" title="Tyres ${pct(c.wear)}% worn"><i style="width:${pct(c.wear)}%"></i></span><span>${pct(c.wear)}%</span>` : "", c.drsOpen || c.drs > 40 ? C.chip("drs") : ""];
      return `<div class="bt__side${right ? " r" : ""}" style="${C.teamStyle(c.color)}"><div class="bt__who">${right ? `<span class="bt__p">P${c.pos}</span>${name}${C.tick(c.color, true)}` : `${C.tick(c.color, true)}${name}<span class="bt__p">P${c.pos}</span>`}</div><div class="bt__meta">${(right ? meta.slice().reverse() : meta).join("")}</div></div>`;
    };
    battleEl.hidden = false;
    battleEl.innerHTML = `<div class="bt__h"><span class="label">Battle for P${held.pos}</span><span class="label faint">${secs > 60 ? Math.round(secs / 60) + " min" : Math.round(secs) + " s"}</span></div>
      <div class="bt__row">${side(chaser, false)}<div class="bt__gap"><b>${gapSlot(chaser, "int", 2)}</b><span class="${trend > 0.02 ? "good" : trend < -0.02 ? "bad" : "faint"}">${trend > 0.02 ? "closing" : trend < -0.02 ? "losing time" : "holding"}</span></div>${side(held, true)}</div>`;
    paintGaps(battleEl);
  }

  // ---------------------------------------------------------------- selected-car card
  const cardEl = $("card");
  // ---------------------------------------------------------------- damage X-ray: the car from above, traced from the 3-D model (js/ui/carplan.js),
  // the bodywork see-through so the power unit, battery, fuel cell, radiators and gearbox show inside it; every part filled
  // green -> amber -> red by its damage. The car points right, its left side up.
  const DMG_NAMES = { front_wing_l: "Front wing L", front_wing_r: "Front wing R", rear_wing: "Rear wing", floor: "Floor", sidepod_l: "Sidepod L", sidepod_r: "Sidepod R", engine: "Engine", gearbox: "Gearbox", ers: "ERS", brakes: "Brakes", steering: "Steering",
    susp_fl: "Susp FL", susp_fr: "Susp FR", susp_rl: "Susp RL", susp_rr: "Susp RR", tyre_fl: "Tyre FL", tyre_fr: "Tyre FR", tyre_rl: "Tyre RL", tyre_rr: "Tyre RR" };
  // hue 145 (green) at 0 -> 40 (amber) by 0.3 -> 0 (red) by 0.7: a third-broken part already costs real pace
  const dcol = (v) => { v = Math.max(0, Math.min(1, v)); const h = v < 0.3 ? 145 - 350 * v : Math.max(0, 40 - 100 * (v - 0.3)); return `hsl(${Math.round(h)} 72% ${v > 0.02 ? 52 : 44}%)`; };
  const CORNERS = ["fl", "fr", "rl", "rr"];
  const HUB = { fl: [467, 22], fr: [467, 178], rl: [107, 22], rr: [107, 178] };   // brake discs (cm, plan coordinates): under the tyres
  function damageSvg(P, c) {
    const g = (k) => +P[k] || 0, gone = (k) => g(k) >= 0.999, off = (q) => ((c.wo | 0) >> CORNERS.indexOf(q)) & 1;
    const state = (k) => { const v = g(k); return v < 0.02 ? "fine" : v < 0.3 ? "scuffed" : v < 0.7 ? "damaged" : v < 0.999 ? "badly damaged" : /wing|sidepod/.test(k) ? "lost" : /^tyre/.test(k) ? "flat" : "broken"; };
    const tip = (k, what) => `<title>${what || DMG_NAMES[k]}: ${pct(g(k))}% (${state(k)})</title>`;
    const paths = (keys) => keys.map((q) => `<path d="${PLAN[q]}"/>`).join("");
    const part = (k, keys, cls = "", what = "", lost = gone(k) && /wing|sidepod/.test(k)) => `<g class="dg__p${cls ? " " + cls : ""}${lost ? " dg__gone" : ""}" fill="${dcol(g(k))}">${tip(k, what)}${paths(keys)}</g>`;
    const wheel = (q) => {
      const t = "tyre_" + q, s = "susp_" + q, o = off(q), [x0, y0, x1, y1] = BOX[t];
      return part(s, [s], "", o ? `Wheel ${q.toUpperCase()} (torn off) · suspension` : "", !!o) + part(t, [t], "dg__tyre", "", !!o)
        + (g(t) >= 0.97 && !o ? `<path d="M${x0 + 8} ${y0 + 5}L${x1 - 8} ${y1 - 5}M${x1 - 8} ${y0 + 5}L${x0 + 8} ${y1 - 5}" class="dg__x"/>` : "");
    };
    const lab = (k, t, dx = 0, dy = 0) => { const b = BOX[k]; return `<text x="${(b[0] + b[2]) / 2 + dx}" y="${(b[1] + b[3]) / 2 + dy}">${t}</text>`; };
    const sil = paths(["floor", "body", "spl", "spr", "fwl", "fwr", "rw", "tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr"]);
    return `<svg class="dg" viewBox="-4 -4 610 208" role="img" aria-label="Car damage X-ray, seen from above">
      <defs><linearGradient id="dgS" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".38"/><stop offset=".42" stop-color="#fff" stop-opacity=".1"/><stop offset=".5" stop-color="#fff" stop-opacity=".2"/><stop offset=".58" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></linearGradient>
        <clipPath id="dgC">${sil}</clipPath></defs>
      ${part("floor", ["floor"], "dg__floor")}
      <path d="${PLAN.body}" class="dg__body"/>
      ${part("sidepod_l", ["spl"], "dg__pod")}${part("sidepod_r", ["spr"], "dg__pod")}
      <g class="dg__p dg__fuel"><title>Fuel cell</title>${paths(["fuel"])}</g>
      ${part("ers", ["ces", "battery", "mguk"], "", "ERS: battery, MGU-K, control electronics")}
      ${part("engine", ["ice", "turbo", "oil", "exhaust"], "", "Engine: V6, turbo, exhaust, oil tank")}
      ${part("gearbox", ["gearbox"])}
      ${part("sidepod_l", ["rad_l"], "", "Radiator L (in sidepod L)", false)}${part("sidepod_r", ["rad_r"], "", "Radiator R (in sidepod R)", false)}
      ${part("steering", ["steering"], "", "Steering: wheel, column, rack")}
      <g class="dg__p dg__ext"><title>Fire extinguisher</title>${paths(["ext"])}</g>
      ${CORNERS.map(wheel).join("")}
      <g class="dg__p dg__disc" fill="${dcol(g("brakes"))}">${tip("brakes", "Brakes (all four)")}${CORNERS.map((q) => off(q) ? "" : `<rect x="${HUB[q][0] - 17}" y="${HUB[q][1] - 3}" width="34" height="6" rx="2"/>`).join("")}</g>
      ${part("front_wing_l", ["fwl"])}${part("front_wing_r", ["fwr"])}${part("rear_wing", ["rw"])}
      <g class="dg__p dg__helmet"><title>Driver</title>${paths(["helmet"])}</g>
      <rect x="-4" y="-4" width="610" height="208" fill="url(#dgS)" clip-path="url(#dgC)" pointer-events="none"/>
      <g class="dg__t" aria-hidden="true">${lab("gearbox", "GBX", 0, 5)}${lab("ice", "ENG", 4, 6)}${lab("battery", "ERS", 0, 6)}${lab("rad_l", "RAD", 0, -14)}${lab("steering", "STR", 34, 6)}</g>
    </svg>`;
  }
  // the four that stop a car, as chips under the picture: how much of each is left (100% new, 0% wrecked)
  const vitals = (P) => [["ENGINE", "engine"], ["GEARBOX", "gearbox"], ["ERS", "ers"], ["BRAKES", "brakes"]].map(([n, k]) =>
    `<span class="dg__v" title="${DMG_NAMES[k]}: ${pct(+P[k] || 0)}% damaged"><i style="background:${dcol(+P[k] || 0)}"></i><span>${n}</span><b>${Math.max(0, 100 - pct(+P[k] || 0))}%</b></span>`).join("");
  function damageBlock(c) {
    const P = c.parts, et = +c.et || 0, hot = et > 130, warm = et > 125;
    if (!P) return c.dmg > 0.02 ? `<div class="kv"><span class="kv__k">DAMAGE</span><span class="meter"><i style="width:${pct(c.dmg)}%;background:var(--alert)"></i></span><span class="kv__v">${pct(c.dmg)}%</span></div>` : "";   // no per-part data (older server / damage off)
    const hurt = Object.entries(P).filter(([, v]) => v > 0.02).sort((a, b) => b[1] - a[1]);
    if (!hurt.length && !warm && !(c.dmg > 0.02)) return "";
    const lost = hurt.filter(([, v]) => v >= 0.999).map(([k]) => DMG_NAMES[k] || k);
    // a broken corner is a broken wheel (the server breaks one outright past 80%): BROKEN, or OFF when it was torn off (c.wo)
    const wheelOf = (k) => /^susp_/.test(k) ? "Wheel " + k.slice(5).toUpperCase() : null;
    const val = (k, v) => v < 0.999 ? pct(v) + "%" : /^tyre/.test(k) ? "FLAT" : /wing|sidepod/.test(k) ? "LOST"
      : wheelOf(k) ? ((c.wo | 0) >> ["susp_fl", "susp_fr", "susp_rl", "susp_rr"].indexOf(k) & 1 ? "OFF" : "BROKEN") : "100%";
    const list = hurt.slice(0, 6).map(([k, v]) => `<li><span>${v >= 0.999 && wheelOf(k) || DMG_NAMES[k] || k}</span><b style="color:${dcol(v)}">${val(k, v)}</b></li>`).join("");
    return `<div class="cc__dmg"><div class="cc__dmgh"><span class="label" title="Press X to X-ray the car in 3-D: every part coloured by its damage">DAMAGE <span class="faint">· X-RAY (X)</span></span><span class="${c.out || hot ? "bad" : warm ? "cc__warm" : "muted"}">${c.out ? `OUT · ${String(c.out).toUpperCase()}` : et ? `ENGINE ${Math.round(et)} °C${hot ? " · OVERHEATING" : ""}` : ""}</span></div>
      <div class="cc__dmgb">${damageSvg(P, c)}<div class="dg__vs">${vitals(P)}</div><ul class="cc__dml">${list || `<li class="muted"><span>No damage</span></li>`}${hurt.length > 6 ? `<li class="muted"><span>+${hurt.length - 6} more</span></li>` : ""}</ul></div></div>`;
  }
  // API v4 physics numbers (gear, rpm, fuel, tyre surface/core, flat spots, locking...). Every key is optional: a server
  // without the new physics sends none of them and the card is unchanged. lock/spin arrive in 1 Hz states, so each
  // wheel's highlight is held for ~1 s after it was last reported instead of blinking for a single repaint.
  const WH = ["FL", "FR", "RL", "RR"], whHeld = new Map();
  const heldMask = (id, kind, mask) => {
    const now = performance.now();
    for (let w = 0; w < 4; w++) { const k = id + kind + w; if (mask & (1 << w)) whHeld.set(k, now); }
    let out = 0;
    for (let w = 0; w < 4; w++) if (now - (whHeld.get(id + kind + w) ?? -1e9) < 1100) out |= 1 << w;
    return out;
  };
  const gearTxt = (g) => (g === 0 ? "N" : g < 0 ? "R" : g);
  function v4Rows(c) {   // fuel + engine mode, only when the server sends them
    if (c.fuel == null) return "";
    const modeChip = c.emode === 2 ? C.chip("PUSH", "alert") : c.emode === 0 ? C.chip("LEAN", "ghost") : "";
    return `<div class="kv"><span class="kv__k">FUEL</span><span class="meter meter--thin"><i style="width:${pct(c.fuel0 > 0 ? c.fuel / c.fuel0 : 0)}%"></i></span><span class="kv__v">${(+c.fuel).toFixed(1)} kg${c.flaps != null ? ` · ${(+c.flaps).toFixed(1)} laps` : ""} ${modeChip}</span></div>`;
  }
  // what the tyre-temperature panel (wheel-temps.js) lacks: lock-ups, wheelspin, flat spots, graining, blistering, aquaplaning
  function v4Chips(c) {
    const lockM = heldMask(c.id, "L", c.lock | 0), spinM = heldMask(c.id, "S", c.spin | 0), nm = (a, i) => (a && a[i] != null ? a[i] : 0), tags = [];
    const tag = (t, kind, ti) => tags.push(`<span title="${ti}">${C.chip(t, kind)}</span>`);
    WH.forEach((n, i) => {
      if (lockM & (1 << i)) tag("LOCK " + n, "alert", "wheel locked under braking");
      if (spinM & (1 << i)) tag("SPIN " + n, "sc", "wheelspin");
      if (nm(c.flat, i) > 0.05) tag("FLAT " + n, "ghost", "flat spot " + pct(c.flat[i]) + "%");
      if (nm(c.grn, i) > 0.15) tag("GRN " + n, "ghost", "graining " + pct(c.grn[i]) + "%");
      if (nm(c.bls, i) > 0.15) tag("BLS " + n, "ghost", "blistering " + pct(c.bls[i]) + "%");
    });
    if (c.aqua > 0.3) tag("AQUAPLANING", "rain", "riding on standing water");
    return tags.length ? `<div class="cc__tags">${tags.join("")}</div>` : "";
  }
  subs.push(stopDecisions, on("auth", invalidateDecisions), on("track", invalidateDecisions), on("session", invalidateDecisions));
  let openRequested = !demo && !S.sample && watchQuery.get("decisions") === "1";
  let requestedCamera = openRequested ? watchQuery.get("camera") || "map" : null;
  let prompted = false;
  function openMyDecisions() {
    if (gone || demo || S.sample) return;
    if (!S.auth.user || !S.auth.token) {
      if (!prompted && !C.modalOpen()) { prompted = true; openLogin(false); }
      return;
    }
    if (!S.latest) return;
    const owned = myCars().filter(car => !out(car));
    const car = owned.find(car => car.id === S.selected) || owned[0];
    if (!car) {
      if (openRequested && !S.latest.cars.length) return;
      openRequested = false;
      C.toast("No active car for " + S.auth.user + " in this feed. Check your division or Practice.", false, 7000);
      return;
    }
    if (hudOff) { hudOff = false; paintHud(); }
    openRequested = false;
    layout.revealCar();
    pick(car.id);
    startDecisions();
    if (requestedCamera && CAMS.some(([key]) => key === requestedCamera)) setCamMode(requestedCamera, true);
    requestedCamera = null;
    if (MOBILE.matches) {
      showSheet(true, "car");
      sheetBody.scrollTop = 0;
    } else {
      paintCard();
      const body = cardEl.querySelector(".cc__bd");
      if (body) body.scrollTop = 0;
    }
  }
  function decisionClick(e) {
    if (e.target.closest('[data-act="decision-login"]')) {
      openRequested = true;
      prompted = false;
      return openMyDecisions();
    }
    if (e.target.closest('[data-act="decision-follow"], [data-act="decisions"][aria-pressed="false"]'))
      return openMyDecisions();
    if (!e.target.closest('[data-act="decisions"]')) return;
    stopDecisions();
    if (MOBILE.matches) paintSheet(); else paintCard();
  }
  cardEl.addEventListener("click", decisionClick);
  const traces = new Map();
  let traceTrack, traceRace;
  const heatHost = el.querySelector(".bc");
  function paintCard(force = false) {
    const c = selectedCar();
    if (c && window.__dmgApply) window.__dmgApply([c]);   // ?dmgtest=1: made-up damage (js/three/damage_gp.js)
    if (!c || (MOBILE.matches && !force)) { cardEl.hidden = true; return; }
    cardEl.hidden = MOBILE.matches;
    if (!force && cardEl.matches(":active")) return;
    const [o, n] = driverParts(c);
    const wakePct = pct(c.wake), ersPct = Number.isFinite(c.ers_limit) ? pct(c.ers_limit) : null;
    const boostLimit = ersPct == null ? "" : ` · max boost ${ersPct}%`;
    const trace = traces.get(c.id) || { pts: [], prev: [], gear: 0, top: c.v || 0 };
    const sectors = demo ? [] : (S.track?.sectors || []);
    const sector = Number.isFinite(c.s) ? sectors.filter(start => c.s >= start).length : 0;
    const source = S.latest?.pitReplay ? "Replay" : "API v"+(c.api || 1);
    const subtitle = [sector && "Sector "+sector, source].filter(Boolean).join(" · ");
    const live = v3?.on && v3.frameCar?.id === c.id ? v3.frameCar :
      inspecting(c) ? interpCars(renderTime()).find(car => car.id === c.id) ?? c : c;
    const transmission = gearbox(live.v, live === c ? trace.gear : v3?.cars?.get(c.id)?.gear ?? trace.gear);
    trace.gear = transmission.gear;
    const gear = c.gear != null ? gearTxt(c.gear) : transmission.gear + 1;
    const rpm = Math.round((c.rpm != null ? c.rpm : transmission.rpm) / 10) * 10;   // c.rpm / c.gear: real values from an API v4 server
    const lit = Math.round(12 * Math.max(0, Math.min(1, (rpm / RPM_MAX - 0.74) / 0.254)));
    const drs = live.drsOpen || live.drs > 40 ? "open" : live.drs_available ? "ready" : "closed";
    const inQ = phase() === "quali" || PR;
    const best = inQ ? qBest(c) : c.best;
    const delta = best > 0 && c.last > 0 ? c.last - best : null;
    cardEl.style.setProperty("--team", c.color || "");
    cardEl.style.setProperty("--team-ink", c.color ? inkFor(c.color) : "");
    const path = (pts) => pts.length > 1 ? "M" + pts.map(([u, v]) => (u * 300).toFixed(1) + " " + (56 - Math.min(1, v / 95) * 50).toFixed(1)).join(" L") : "";
    const top = trace.top;
    let position = c.pos;
    let ahead = c.pos > 1 && liveGap(c) != null ? `${gapSlot(c)} to P${c.pos - 1}` : c.pos === 1 ? "Leading" : "";
    if (inQ) {
      const order = runningOrder(S.latest, true);
      position = order.indexOf(c) + 1 || null;
      const fastest = order.length && qBest(order[0]);
      ahead = !best || !fastest ? "No time" : position === 1 ? "Fastest" : `+${(best - fastest).toFixed(3)} to P1`;
    }
    const ers = c.ers != null && c.bat != null ? `${c.ers > 5 ? "DEPLOY" : c.ers < -5 ? "HARVEST" : "HOLD"}` : "";
    const setup = c.setup && typeof c.setup === "object" ? c.setup : null;
    const SU = [["downforce", "DF"], ["drag", "DRAG"], ["battery", "BATT"], ["tyres", "TYRE"], ["weight", "WGT"]];
    const mine = S.auth.user && c.owner === S.auth.user;
    // the lap it is on (c.laps counts the ones it has finished), out of the race distance when there is one
    const rc = S.latest && S.latest.race, lapTot = !inQ && rc && rc.laps_total > 0 ? rc.laps_total : 0;
    const lapOn = c.laps != null ? Math.max(1, lapTot ? Math.min(lapTot, c.laps + 1) : c.laps + 1) : null;
    const lapTag = lapOn == null ? "" : `<div class="cc__lap" role="img" aria-label="Lap ${lapOn}${lapTot ? " of " + lapTot : ""}"><span class="label">Lap</span><b>${lapOn}${lapTot ? `<small>/${lapTot}</small>` : ""}</b></div>`;
    const scroll = cardEl.querySelector(".cc__bd")?.scrollTop || 0;
    cardEl.innerHTML = `<div class="cc__h"><div class="cc__p">${position ?? "–"}</div>${lapTag}${C.tick(c.color, true)}<div class="cc__nm" title="${esc(c.name || c.owner || o)}"><div><span>${esc(o)}</span>${multiCar() && n ? `<b>${esc(n)}</b>` : ""}</div><small>${esc(subtitle)}</small></div><span class="muted cc__gap">${ahead}</span><button class="btn btn--icon btn--sm cc__lock" data-lock aria-pressed="${S.locked === c.id}" title="${S.locked === c.id ? "Camera locked on this car: click to unlock (L)" : "Lock the camera on this car (L)"}" aria-label="${S.locked === c.id ? "Unlock camera" : "Lock camera on this car"}">${S.locked === c.id ? C.icon.lock : C.icon.unlock}</button></div>
      <div class="cc__bd">
        <div class="cc__spd"><div><div class="cc__v">${speed(live.v)}</div><button class="label cc__unit" data-units title="Show ${isImperial() ? "km/h and °C" : "mph and °F"}">${speedUnit()}</button></div>
          <div class="cc__gear" aria-label="Gear ${gear}">${gear}</div>
          <div class="cc__laps"><span class="muted">Last <b>${lap(c.last)}</b></span><span class="muted">Best <b class="good">${lap(best)}</b></span></div>
          <div class="pedals" aria-label="Throttle ${pct(live.thr)}%, brake ${pct(live.brk)}%" title="Throttle ${pct(live.thr)}% · Brake ${pct(live.brk)}%"><span><i style="height:${pct(live.thr)}%"></i></span><span><i style="height:${pct(live.brk)}%"></i></span></div></div>
        ${MOBILE.matches ? "" : `<div class="cc__engine">
          <span title="${c.rpm != null ? "From the car's engine" : "Estimated from speed and the cockpit gearbox"}">${rpm.toLocaleString("en-US")} <small>RPM</small></span>
          <span class="cc__lights" aria-hidden="true"><i style="clip-path:inset(0 ${100 - lit * 100 / 12}% 0 0)"></i></span>
          <b class="cc__drs cc__drs--${drs}" title="DRS ${drs}" aria-label="DRS ${drs}">DRS</b>
          ${delta == null ? "" : `<span title="Last lap compared with personal best">Δ ${delta >= 0 ? "+" : ""}${delta.toFixed(3)}</span>`}
        </div>`}
        ${decisionPanel(c, live)}
        ${c.bat != null ? `<div class="kv"><span class="kv__k">BATTERY</span><span class="meter meter--team"><i style="width:${pct(c.bat)}%"></i></span><span class="kv__v">${pct(c.bat)}% ${ers ? C.chip(ers, "ghost") : ""}</span></div>
          <div class="kv"><span class="kv__k">ERS</span><span class="meter"><i style="width:${pct(Math.abs(c.ers || 0) / 150)}%;background:var(--text-2)"></i></span><span class="kv__v">${Math.round(c.ers || 0)} kW</span></div>`
          : `<div class="kv"><span class="kv__k">BATTERY</span><span class="meter"></span><span class="kv__v">${C.chip("v1")} no ERS</span></div>`}
        ${v4Rows(c)}
        ${c.wake != null ? `<div class="kv" title="Draft from a car ahead can reduce drag and downforce."><span class="kv__k">DRAFT</span><span class="kv__v">${wakePct ? `In wake · ${wakePct}%` : "Clear air · 0%"}</span></div>` : ""}
        ${c.bat != null && Number.isFinite(c.battery_temp) ? `<div class="kv" title="ERS temperature; heat reduces the power available."><span class="kv__k">ERS TEMP</span><span class="kv__v">${temp(c.battery_temp)} ${tempUnit()}${boostLimit}</span></div>` : ""}
        <div class="kv"><span class="kv__k">TYRE</span><span class="meter"><i style="width:${pct(c.wear)}%;background:var(--tc)" class="tyre--${(c.tyre || "m")[0].toUpperCase()}"></i></span><span class="kv__v">${tyreName(c.tyre)} · ${pct(c.wear)}% worn${c.age != null ? ` · ${c.age} lap${c.age===1?"":"s"}` : ""}</span></div>
        ${penRow(c)}
        ${wheelTemperatures(c, heatHost)}
        ${v4Chips(c)}
        ${damageBlock(c)}
        ${setup ? `<div class="cc__su" aria-label="Setup">${SU.map(([k, l]) => `<div><span class="label">${l} ${setup[k] ?? 0}</span>${C.pips(setup[k] ?? 0)}</div>`).join("")}</div>` : ""}
        <div class="cc__tel"><div class="cc__telh"><span class="cc__legend"><b>This ${demo ? "run" : "lap"}</b>${trace.prev.length ? "<span>Last</span>" : ""}</span><span>Peak <b>${speed(top)} ${speedUnit()}</b></span></div>
          <svg viewBox="0 0 300 58" preserveAspectRatio="none" role="img" aria-label="Speed trace for the current ${demo ? "run" : "lap"}">
            <line x1="0" y1="14" x2="300" y2="14" class="grid"/><line x1="0" y1="34" x2="300" y2="34" class="grid"/>
            ${sectors.slice(1).map(s => `<line class="cc__sector" x1="${s / S.track.length * 300}" x2="${s / S.track.length * 300}" y1="3" y2="56"/>`).join("")}
            <path d="${path(trace.prev)}" class="prev"/><path d="${path(trace.pts)}" class="cur"/>
            ${trace.pts.length ? `<circle cx="${trace.pts.at(-1)[0] * 300}" cy="${56 - Math.min(1,trace.pts.at(-1)[1] / 95) * 50}" r="2.4"/>` : ""}</svg></div>
        ${mine ? `<div class="cc__act"><button class="btn btn--sm" data-act="script">My script</button><span class="muted">${c.err ? '<span class="err">bot error</span>' : c.alive === false ? "bot not running" : c.alive === null ? "bot parked for the break" : c.ms != null ? `drive() ${(+c.ms).toFixed(2)} ms` : ""}</span></div>` : ""}
      </div>`;
    paintGaps(cardEl);
    if (scroll) cardEl.querySelector(".cc__bd").scrollTop = scroll;
  }
  cardEl.addEventListener("click", (e) => { if (e.target.closest('[data-act="script"]')) PR ? openPractice() : openScript(); });
  // the card is redrawn several times a second, so a click can land on a replaced button: act on the press
  cardEl.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("[data-lock]")) { e.preventDefault(); toggleLock(); paintCard(); }
    if (e.target.closest("[data-units]")) { e.preventDefault(); toggleUnits(); paintCard(true); }
  });

  // ---------------------------------------------------------------- time penalties: served in the pit box
  // A car that owes time penalties is held stationary in its box at its next stop, before the crew touches it. When
  // the camera follows that car, the stop clock says so: otherwise a 15 s stop just looks like a botched one.
  const penEl = $("penclock");
  const serve = new Map();   // car id -> { total, doneAt } for the stop in progress
  const racing = () => !PR && phase() === "race";
  function serveInfo(c) {
    let sv = serve.get(c.id);
    const left = c.psv > 0 ? c.psv : 0;
    if (left > 0) {
      if (!sv || sv.doneAt) serve.set(c.id, sv = { total: left, doneAt: 0 });
      sv.total = Math.max(sv.total, left);
    } else if (sv && !sv.doneAt) sv.doneAt = performance.now();
    if (sv && sv.doneAt && (c.st !== "boxed" || performance.now() - sv.doneAt > 4000)) { serve.delete(c.id); sv = null; }
    return { left, total: sv ? sv.total : 0, justDone: !!(sv && sv.doneAt) };
  }
  function penRow(c) {
    if (!racing()) return "";
    const p = serveInfo(c);
    if (p.left > 0) return `<div class="kv kv--pen"><span class="kv__k">PENALTY</span><span class="meter meter--pen">${penBar(c, p.total)}</span><span class="kv__v"><b>Serving</b> · ${penSlot(c)} s left</span></div>`;
    if (c.pen > 0.05) return `<div class="kv kv--pen"><span class="kv__k">PENALTY</span><span class="muted">next stop</span><span class="kv__v">${C.chip("+" + Math.round(c.pen) + " s", "live")} to serve</span></div>`;
    return "";
  }
  function paintPen() {
    const c = selectedCar();
    let html = "";
    if (c && racing() && (c.st === "boxed" || c.st === "pit_in")) {
      const p = serveInfo(c), [o, n] = carParts(c), who = `${C.tick(c.color, true)}<span>${esc(o)}${multiCar() && n ? " " + esc(n) : ""}</span>`;
      if (p.left > 0)
        html = `<div class="pc__h">${C.chip("PENALTY", "live")}${who}</div>
          <div class="pc__row"><b class="pc__t">${penSlot(c)}</b><span>Serving a <b>${Math.round(p.total)} s</b> time penalty.<br><span class="muted">Held in the box: the crew can't touch the car until it's done.</span></span></div>
          <div class="pc__bar">${penBar(c, p.total)}</div>`;
      else if (p.justDone && c.st === "boxed")
        html = `<div class="pc__h">${C.chip("SERVED", "good")}${who}</div><div class="pc__row"><span>${Math.round(p.total)} s penalty served. Crew at work.</span></div>`;
      else if (c.st === "pit_in" && c.pen > 0.05)
        html = `<div class="pc__h">${C.chip("PENALTY", "live")}${who}</div><div class="pc__row"><span>Pitting with a <b>${Math.round(c.pen)} s</b> penalty to serve: a long stop is coming.</span></div>`;
    } else if (c) serveInfo(c);
    penEl.hidden = !html;
    penEl.classList.toggle("bc__pen--on", !!html);
    if (html && penEl._h !== html) { penEl.innerHTML = html; penEl._h = html; }
    paintGaps(penEl);
  }

  // ---------------------------------------------------------------- banners
  const banners = new C.BannerStack($("banner"));
  const carById = (id) => S.latest && S.latest.cars.find((c) => c.id === id);
  const byName = (n) => S.latest && S.latest.cars.find((c) => c.name === n);
  const ready = performance.now() + 2500;   // skip the backlog that arrives on connect
  subs.push(on("events", (evs) => {
    if (performance.now() < ready) return;
    for (const e of evs) {
      const b = !e.old && bannerFor(e);
      if (b) banners.push(b);
      pushRC(e);
    }
  }));
  function bannerFor(e) {
    const k = e.kind || "", t = e.text || "", car = e.car != null ? carById(e.car) : null;
    const color = car ? car.color : null;
    if (k === "sc" || /SAFETY CAR/i.test(t)) return { kind: /IN THIS LAP|ending|in this lap/i.test(t) ? "sc_end" : "sc", text: t.replace(/^SAFETY CAR:?\s*/i, ""), prio: 5 };
    if (k === "rain" || k === "weather") return { kind: "rain", text: t.replace(/^RAIN:?\s*/i, ""), prio: 3 };
    if (k === "fastest" || /fastest lap/i.test(t)) return { kind: "fastest", text: t.replace(/^FASTEST LAP:?\s*/i, ""), prio: 3 };
    if (k === "pit" && /stop|stationary/i.test(t)) return { kind: "pit", text: t.replace(/^PIT( STOP)?:?\s*/i, ""), prio: 2 };
    if (k === "overtake" || k === "pass") {
      const focus=selectedCar(), text=t.replace(/^OVERTAKE:?\s*/i, "");
      // Older event feeds only identify the passing car. Keep the
      // announcement local when we're following the other driver.
      const involved=focus && (e.car===focus.id || e.other===focus.id ||
        text.endsWith(" from "+focus.name));
      const elsewhere=cam!=="map" && focus && car && !involved;
      return { kind:"pass", text:(elsewhere ? "Elsewhere · " : "")+text, color, prio:3 };
    }
    if (k === "deploy" || k === "attack") return { kind: "deploy", text: t, color, prio: 3 };
    if (k === "crash" || k === "contact") return { kind: "contact", text: t, prio: 4 };
    if (k === "retired" || k === "dnf") return { kind: "retired", text: t, prio: 4 };
    if (k === "penalty") return penaltyHeadline(t);
    if (k === "start") return { kind: "start", text: t, prio: 5 };
    if (k === "flag" || /CHEQUERED/i.test(t)) return { kind: "flag", text: t.replace(/^CHEQUERED FLAG:?\s*/i, "").replace(/\s*\(laps already started still count\)/i, " · last laps count"), prio: 5 };
    if (k === "results") return { kind: "results", text: t.replace(/^RESULTS\s+[\d-]+:\s*/i, ""), prio: 4 };
    if (k === "quali" && /QUALI(FYING)? \d|QUALIFYING/.test(t)) return { kind: "quali", text: t, prio: 2 };
    if (k === "track") return { kind: "track", text: t.replace(/^NEXT RACE\s+[\d-]+:\s*/i, ""), prio: 2 };
    return null;
  }
  subs.push(on("director", (d) => {   // the 3D director's own calls: overtakes, moments, battles
    if (!["pass", "slide", "off", "contact", "stop"].includes(d.kind)) return;
    const c = carById(d.id);
    const text = d.text.replace(/^(OVERTAKE|CONTACT) · /, "");
    banners.push({ kind: d.kind === "stop" ? "pit" : d.kind, text, color: c ? c.color : null, prio: d.kind === "contact" ? 4 : 2, hold: 4000 });
  }));

  // race control log (mobile sheet tab)
  const rc = [];
  function pushRC(e) { rc.unshift(e); if (rc.length > 60) rc.length = 60; if (sheetTab === "rc") paintSheet(); }

  // ---------------------------------------------------------------- center: lights, countdowns, quali sheet, break card
  const finish = finale(el.querySelector(".bc"));
  const center = $("center"), pillEl = $("pill");
  const also = document.createElement("div");
  also.className = "tower__also";
  towerEl.append(also);
  let guide, demoFailed = false, joining = false;
  function paintCenter() {
    const s = feedStale() ? null : S.latest, ph = phase(s), now = serverNow();
    let html = "", pill = "", speeds = "";
    const guestEntry = guestMode && s && !S.sample && !S.auth.token;
    if (finish.paint() && !guestEntry) return;
    if (demo) {
      if (demoFailed) html = `<div class="bc__panel glass"><b>Couldn’t load this recording</b><a class="btn" href="/demo" data-external>Try again</a></div>`;
      else if (!s) html = `<div class="bc__panel glass">Loading recorded demo…</div>`;
      else {
        pill = guide(demo, joining, !!S.auth.token);
        speeds = demo.finished ? `${demo.time.toFixed(3)} s · ${speed(demo.peak)} ${speedUnit()} top · ${demo.time < demo.rival ? "1st" : "2nd"}`
          : `${Math.round(s.cars[0].s)} / ${demo.distance} m · ${speed(s.cars[0].v)} ${speedUnit()}`;
      }
    }
    else if (noEndurance(LONG, S.latest, phase())) html = `<div class="bc__panel glass bc__next"><span class="label">24 Hours of Pitwalls · ${division}</span><b>No cars on track</b>
        <span class="muted">The New Year’s special runs from midnight Jan 1 to midnight Jan 2, 2027 Pacific.</span>
        <div class="row"><a class="btn btn--primary btn--sm" href="/schedule">View schedule</a><a class="btn btn--sm" href="/">Watch the normal races</a></div></div>`;
    else if (!s) html = feedStale() ? `<div class="bc__panel glass"><span class="label">${PR ? "Practice server" : RB ? division + " server" : "Race server"}</span><b>Offline right now</b><span class="muted">Trying again in a few seconds.</span></div>` : "";
    else if (PR) {
      const mine = myCars().length > 0;
      const btn = S.auth.user ? `<button class="btn btn--sm btn--primary" data-act="practice">${mine ? "My practice script" : "Run my bot here"}</button>` : `<button class="btn btn--sm btn--primary" data-act="login">Enter a bot</button>`;
      pill = `<div class="bc__pill glass"><span class="chip">PRACTICE</span><b>${esc(s.track_name || "Classic")}</b><span class="muted hide-sm">${s.cars.length} car${s.cars.length === 1 ? "" : "s"} · runs all day · not scored</span>${btn}</div>`;
      if (!s.cars.length) html = `<div class="bc__panel glass bc__next"><span class="label">Practice · ${esc(s.track_name || "Classic")}</span><b>Nobody is practising right now</b><span class="muted">Put your bot on the practice track any time, even during a race. Nothing here counts, and your race script isn't touched.</span><div class="row">${btn}<a class="btn btn--sm" href="/">Watch the race</a></div></div>`;
    }
    else if (ph === "race" && s.race?.flag) {
      pill = `<div class="bc__pill glass"><span class="flag flag--chequered"></span><b>Chequered flag</b><span class="muted">Awaiting results</span></div>`;
    }
    else if (ph === "results") {
      const res = s.race?.results, podium = res?.rows?.filter(c => c.classified).slice(0, 3) || [];
      html = `<section class="bc__panel glass bc__next">
        <span class="label">Chequered flag · ${esc(res?.name || s.track_name || "Race results")}</span>
        ${podium.map((c, i) => `<b class="bc__win">${C.tick(byName(c.car)?.color, true)} P${i + 1} · ${esc(carLabel(c.car))}</b>`).join("") || "No classified finishers"}
        ${res?.race_id ? `<a class="btn btn--sm" href="${C.resultsPath(res, C.feedDivision(S.feed))}">Full results ›</a>` : ""}
      </section>`;
    }
    else if (RB && !LONG && (ph === "break" || ph === "overnight")) {
      const res = s.race && s.race.results;
      const win = res?.rows?.[0]?.classified ? res.rows[0] : null;
      html = `<div class="bc__panel glass bc__next">
        ${win ? `<span class="label">Last ${division} · ${esc(res.name || cap(res.type || ""))}</span><b class="bc__win">${C.tick(byName(win.car)?.color, true)}${esc(carLabel(win.car))} won</b>` : `<span class="label">${division}</span><b>Nothing on track right now</b>`}
        <span class="muted">One classified podium by either car moves your team up to ${F3 ? "F2" : "F1"}. Qualifying sets your starting position within the division.</span>
        <div class="row"><a class="btn btn--primary btn--sm" href="/">Watch the main race</a><a class="btn btn--sm" href="/standings?view=${F3 ? "f3" : "race-b"}">${division} standings</a></div></div>`;
    }
    else if (ph === "grid" || (ph === "race" && S.race.at && S.race.at - now > -2 && S.race.at - now < 3600)) {
      const left = (s.race && s.race.lights_out_at) || S.race.at ? S.race.at - now : 0;
      const lit = left > 0 && left <= 5 ? Math.min(5, 6 - Math.ceil(left)) : 0;
      if (left > -2) html = `<div class="bc__panel glass bc__lights">${C.lights(lit, true)}<div class="countdown">${left > 0 ? countdown(left) : "GO"}<small>${left > 0 ? "to lights out" : ""}</small></div></div>`;
    } else if (ph === "quali") {
      const end = s.race && s.race.quali_ends_at;
      pill = end ? `<div class="bc__pill glass"><span class="chip chip--live">${RB ? division + " " : ""}QUALIFYING</span><b>${end - now > 0 ? countdown(end - now) : "Last laps"}</b><span class="muted hide-sm">${end - now > 0 ? "left" : ""} · each team's #1 car sets the grid</span></div>` : "";
    } else if (ph === "break" || ph === "overnight") {
      const nx = s.race && s.race.next;
      const hold = divisionHold(nx, now);
      const res = s.race && s.race.results;
      const win = res?.rows?.[0]?.classified ? res.rows[0] : null;
      html = `<div class="bc__panel glass bc__next">
        ${win ? `<span class="label">Last race · ${esc(cap(res.type || ""))}</span><b class="bc__win">${C.tick(byName(win.car)?.color, true)}${esc(carLabel(win.car))} won</b>` : ""}
        ${nx ? `<span class="label">Next race · ${nx.name ? esc(nx.name) + " · " + (nx.length_km ? nx.length_km + " km · " : "") : ""}${esc(cap(nx.type))}</span><div class="countdown">${hold || countdown(nx.quali_at - now)}<small>until qualifying</small></div><span class="muted">${hold ? "Waiting for F2/F3 results" : "Qualifying at " + at(nx.quali_at, true)} · uploads and setup are open</span>` : `<span class="label">That's it for today</span><span class="muted">Racing resumes tomorrow morning.</span>`}
        <div class="row"><a class="btn btn--primary btn--sm" href="/schedule">Schedule</a>${S.auth.user ? `<button class="btn btn--sm" data-act="script">My script</button><button class="btn btn--sm" data-act="setup">Car setup</button>` : `<button class="btn btn--sm" data-act="login">Enter a bot</button>`}</div></div>`;
    }
    const rb = s && s.race_b;
    let f2Link = "";
    if (!PR && !RB && !pill && rb && (rb.phase === "grid" || rb.phase === "race") && (rb.lineup || []).length)
      pill = f2Link = `<a class="bc__pill bc__pill--link glass" href="/race-b" data-external><span class="chip chip--live">F2</span><b>${rb.phase === "race" && rb.lap ? "Lap " + rb.lap + "<span class=\"muted\">/" + (rb.laps_total || 50) + "</span>" : "Grid"}</b>${rb.leader ? `<span class="hide-sm">${esc(rb.leader.split("#")[0])} <span class="muted">leads</span></span>` : ""}<span class="muted">Watch ›</span></a>`;
    if (LONG && s && (ph === "grid" || ph === "race") && !pill) {
      const left = (s.race?.flag_by || 0) - now;
      pill = `<div class="bc__pill glass"><span class="chip">${s.race?.hours}H</span>${s.race?.event ? `<span class="hide-sm">${esc(s.race.event)}</span>` : ""}${ph === "race" && left > 0 ? `<b>${countdown(left)}</b><span class="muted">left</span>` : ""}
        ${(s.endurance?.tiers || []).map((t) => `<a class="btn btn--sm${division === "F" + t ? ' btn--primary" aria-current="page' : ""}" href="${LONG_FEEDS[t - 1]}" data-external>F${t}</a>`).join("")}</div>`;
    }
    if (RB && s && (ph === "grid" || ph === "race") && !pill)
      pill = `<a class="bc__pill bc__pill--link glass" href="/" data-external><span class="chip">${division}</span><b>${s.race && s.race.track ? esc(s.race.track) : ""}</b><span class="muted hide-sm">Podium earns promotion</span><span class="muted">Main race ›</span></a>`;
    if (!demo && guestEntry) {
      if (PR && S.guest && myCars().length) {
        const follow = S.selected !== myCars()[0].id ? '<button class="btn btn--sm" data-act="follow">Follow</button>' : "";
        pill = `<div class="bc__pill glass">${follow}<button class="btn btn--sm" data-act="tune">Tune bot</button><button class="btn btn--sm btn--primary" data-act="login">Save &amp; compete</button></div>`;
      } else {
        if (PR) html = "";
        pill = `<div class="bc__pill glass bc__guest"><span>Every car runs someone’s Python code.</span>${C.launchBotLink}</div>`;
      }
    } else if (!demo && guestMode && S.auth.user && !pill) {
      pill = `<a class="bc__pill bc__pill--link glass" href="/team/${encodeURIComponent(S.auth.user)}">My team &amp; results ›</a>`;
    }
    if (center._h !== html) { center.innerHTML = html; center._h = html; }
    // Keep the other division with the timing data. The alert slot stays
    // available for incidents without stacking two banners over the action.
    const withTower = !MOBILE.matches && !towerEl.hidden && !towerEl.classList.contains("hud-disabled") &&
      f2Link && pill === f2Link;
    const secondary = withTower ? pill : "";
    if (withTower) pill = "";
    if (also._h !== secondary) { also.innerHTML = secondary; also._h = secondary; }
    if (pillEl._h !== pill) { pillEl.innerHTML = pill; pillEl._h = pill; }
    // Leave the focused guide controls intact while the live reading changes.
    if (speeds) {
      const reading = pillEl.querySelector("[data-speeds]");
      if (reading && reading.textContent !== speeds) reading.textContent = speeds;
    }
  }
  const onAct = async (e) => {
    const a = e.target.closest("[data-act]");
    if (!a) return;
    switch (a.dataset.act) {
      case "speed": return demo.play("speed", demo.pass);
      case "replay": return demo.play();
      case "join":
        if (joining || !demo?.finished) return;
        if (S.auth.token) return location.assign("/practice");
        joining = true;
        paintCenter();
        try {
          await runGuest(demo.setup, demo.pass);
          if (!gone && !S.auth.user) location.assign("/practice?first");
        } catch (x) { joining = false; paintCenter(); C.toastErr(x); }
        return;
      case "follow":
      case "passing":
      case "tune":
        if (!myCars().length) return;
        pick(myCars()[0].id);
        if (a.dataset.act === "follow") {
          if (MOBILE.matches) showSheet(false, "car");
          return;
        }
        return openFirstDrive(null, { guest: true, passing: a.dataset.act === "passing" });
      case "practice": return openPractice();
      case "script": return openScript();
      case "setup": return openSetup();
      default: return openLogin(true);
    }
  };
  center.addEventListener("click", onAct);
  pillEl.addEventListener("click", onAct);

  // ---------------------------------------------------------------- mobile: top strip + sheet
  const sheet = $("sheet"), sheetBody = $("sheetbody");
  const handle = sheet.querySelector(".sheet__handle");
  let sheetTab = "standings", sheetOpen = false, startY = null, dragged = false;
  const layout = hudLayout(el.querySelector(".bc"), MOBILE, showSheet);
  subs.push(layout.dispose);
  function showSheet(open, tab = sheetTab) {
    if (tab !== sheetTab || !open) sheetBody.scrollTop = 0;
    sheetTab = tab;
    sheetOpen = open;
    sheet.classList.toggle("is-open", open);
    handle.setAttribute("aria-expanded", String(open));
    handle.setAttribute("aria-label", open ? "Collapse live timing" : "Expand live timing");
    paintSheet();
  }
  // Capture the drag even if the finger leaves the grip. A plain tap toggles it too.
  handle.addEventListener("pointerdown", e => {
    if (!e.isPrimary || e.button !== 0) return;
    dragged = false;
    startY = e.clientY;
    handle.setPointerCapture(e.pointerId);
  });
  handle.addEventListener("pointercancel", () => { startY = null; });
  handle.addEventListener("pointerup", e => {
    if (!e.isPrimary || startY == null) return;
    const dy = e.clientY - startY;
    startY = null;
    dragged = Math.abs(dy) > 24;
    if (dragged) showSheet(dy < 0);
  });
  handle.addEventListener("click", e => { if (!dragged || !e.detail) showSheet(!sheetOpen); });
  sheet.addEventListener("click", editDriver);
  sheet.addEventListener("click", watchClick);
  sheet.addEventListener("click", decisionClick);
  sheet.addEventListener("click", e => {
    const t = e.target.closest("[data-tab]");
    if (t) return showSheet(!sheetOpen || t.dataset.tab !== sheetTab, t.dataset.tab);
    if (e.target.closest("[data-lock]")) { toggleLock(); return paintSheet(); }
    if (e.target.closest("[data-units]")) { toggleUnits(); return paintSheet(); }
    if (e.target.closest('[data-act="script"]')) return PR ? openPractice() : openScript();
    const r = e.target.closest(".trow[data-id]");
    if (r && r.dataset.id) { pick(+r.dataset.id); showSheet(true, "car"); }
  });
  function paintSheet() {
    // Keep the tap target alive between a press and the click as timing updates arrive.
    if (!MOBILE.matches || sheetBody.matches(":active")) return;
    const s = S.latest;
    const gridOk = s && hasGrid(s);
    sheet.querySelector('[data-tab="grid"]').hidden = !gridOk;
    if (sheetTab === "grid" && !gridOk) sheetTab = "standings";
    sheetTab = layout.availableTab(sheetTab);
    layout.setTab(sheetTab);
    sheet.querySelectorAll("[data-tab]").forEach(b => {
      const active = b.dataset.tab === sheetTab;
      b.classList.toggle("on", active);
      b.setAttribute("aria-selected", String(active));
    });
    if (!s) { sheetBody.replaceChildren(); sheetBody._h = null; return; }
    let html = "";
    if (sheetTab === "grid") {
      const mine = new Set(myCars().map((c) => c.id)), g = gridRows(s), racing = phase(s) === "race" || phase(s) === "results";
      html = g.map((r) => gridRowHTML(r, g[0] && g[0].time, racing, mine)).join("") + gridFoot();
    } else if (sheetTab === "standings") {
      const mine = new Set(myCars().map((c) => c.id)), inQ = phase(s) === "quali" || PR;
      const rows = runningOrder(s, inQ);
      html = rows.map((c, i) => {
        const [o, n] = driverParts(c);
        return C.towerRow({ id: c.id, pos: inQ ? i + 1 : c.pos, color: c.color, owner: o, num: multiCar() ? n : "", gapHTML: gapHTML(c, i, rows, inQ), pen: inQ ? 0 : c.pen, penHTML: owes(c), tyre: c.tyre, wear: c.wear, drs: c.drsOpen || c.drs > 40 ? "on" : "", cls: [mine.has(c.id) && "own", c.id === S.selected && "sel"].filter(Boolean).join(" ") });
      }).join("");
    } else if (sheetTab === "car") {
      const car = selectedCar();
      if (car) {
        paintCard(true);
        html = `<div class="bc__mcard" style="${C.teamStyle(car.color)}">${cardEl.innerHTML}</div>`;
      } else html = '<div class="empty">Select a car in Standings to follow it.</div>';
    } else if (sheetTab === "radio") {
      html = radioList();
    } else {
      html = rc.length ? `<ul class="rclog">${rc.map((e) => `<li class="k-${esc(e.kind)}">${esc(e.text)}</li>`).join("")}</ul>` : `<div class="empty">Race control messages show up here.</div>`;
    }
    if (!html) html = '<div class="empty">Waiting for cars to join.</div>';
    if (canEdit() && (sheetTab === "standings" || sheetTab === "grid"))
      html = `<div class="driver-row">${watchButtons()}${editors}</div>` + html;
    if (sheetBody._h !== html) { sheetBody.innerHTML = html; sheetBody._h = html; }
    paintGaps(sheetBody);
  }
  const mtop = $("mtop");
  // A clean Director replay is a local preview. Leave the live viewer's
  // HUD preference intact even if the viewer toggles H during the clip.
  const cleanReplay = directorReplay && watchQuery.get("hud") === "0";
  let hudOff = cleanReplay;
  if (!cleanReplay && !demo) {
    try { hudOff = localStorage.getItem("pw.hudOff") === "1"; } catch (_) {}
  }
  const viewBtn = mtop.querySelector("[data-view]"), mobileLock = mtop.querySelector("[data-lock]");
  const status = $("mstatus");
  function closeView() {
    camBar.classList.remove("is-open");
    viewBtn.setAttribute("aria-expanded", "false");
  }
  const dismissView = e => {
    if (!camBar.contains(e.target) && !viewBtn.contains(e.target)) closeView();
  };
  document.addEventListener("pointerdown", dismissView);
  const resetPanels = e => {
    if (!e.isTrusted) return; // The renderer also signals a resize when enabling 3D.
    closeView(); closeSoundPanel(); closeGfxPanel();
    // A paused race may not send another snapshot for half a second.
    // Reflow the timing slots on resize, without animating a false pass.
    twl.classList.add("tower__list--reflow");
    t1 = 0;
    tick();
    cancelAnimationFrame(reflow);
    reflow = requestAnimationFrame(() => {
      reflow = requestAnimationFrame(() => twl.classList.remove("tower__list--reflow"));
    });
  };
  let reflow;
  window.addEventListener("resize", resetPanels);
  subs.push(() => {
    cancelAnimationFrame(reflow);
    document.removeEventListener("pointerdown", dismissView);
    window.removeEventListener("resize", resetPanels);
  });
  topReady = true;
  mtop.addEventListener("click", e => {
    if (e.target.closest("[data-lock]")) { toggleLock(); paintMobileTop(); }
    if (e.target.closest("[data-view]")) {
      closeSoundPanel(); closeGfxPanel();
      viewBtn.setAttribute("aria-expanded", String(camBar.classList.toggle("is-open")));
    }
    const sb = e.target.closest("[data-snd]"); if (sb) { closeGfxPanel(); toggleSoundPanel(sb, el); }
    const gb = e.target.closest("[data-gfx]"); if (gb) { closeSoundPanel(); toggleGfxPanel(gb, el, layout); }
  });
  function paintMobileTop() {
    if (!MOBILE.matches) return;
    const s = feedStale() ? null : S.latest, ph = phase(s);
    viewBtn.classList.toggle("is-loading", loading3d);
    status.hidden = !s;
    if (s) {
      const lapTxt = demo ? "Demo" : PR ? "Practice" : ph === "race" && s.race?.lap
        ? `${RB ? "" : "<span class=lap-label>Lap </span>"}${s.race.lap}<span class="muted">/${s.race.laps_total || 50}</span>` : esc(cap(ph));
      const sc = s.sc?.on, flag = s.race?.flag || ph === "results";
      const fall = falling(s.weather), raining = !!fall;
      const weather = raining ? fall : s.weather?.wetness > 0.05 ? "Drying" : s.weather?.sky === "cloudy" ? "Cloudy" : s.weather?.sky === "sunny" ? "Sunny" : "Dry";
      const weatherIcon = raining ? C.icon.rain : weather === "Drying" || weather === "Cloudy" ? C.icon.cloud : C.icon.sun;
      const html = `<span class="flag${sc ? " flag--sc" : flag ? " flag--chequered" : ""}"></span><b>${RB ? division + " · " : ""}${lapTxt}</b>
        <span class="muted">${sc ? "SC" : `<span class="weather-label">${weather}</span><span class="weather-icon" role="img" aria-label="${weather}">${weatherIcon}</span>`}</span>${behindLive(true)}`;
      if (status._h !== html) { status.innerHTML = html; status._h = html; }
    }
    const lock = S.locked != null ? lockHTML(true) : "";
    mobileLock.hidden = !lock;
    if (mobileLock._h !== lock) { mobileLock.innerHTML = lock; mobileLock._h = lock; }
    paintSoundBtn(mtop.querySelector("[data-snd]"));
    paintGfxBtn(mtop.querySelector("[data-gfx]"));
  }

  // Practice can deliver the first car before or after the session check.
  if (PR && (new URLSearchParams(location.search).has("first") || (S.guest && !S.auth.token))) {
    history.replaceState(null, "", location.pathname);
    const follow = () => {
      const mine = myCars()[0];
      if (!mine || S.sample) return;
      stop();
      pick(mine.id);
      if (v3 || loading3d) setCamMode("chase");
      if (guestMode && MOBILE.matches) showSheet(false, "car");
      act("first_car_seen");
      if (S.auth.user) C.toast("Following your practice car. Your team is entered for qualifying.", false, 5500);
    };
    const offState = on("state", follow), offAuth = on("auth", follow);
    const stop = () => { offState(); offAuth(); clearTimeout(timer); };
    const timer = setTimeout(() => {
      stop();
      act("first_drive_error", { stage: "feed" });
      C.toast("Still waiting for your car. Check Practice in your account menu.", true, 7000);
    }, 30000);
    subs.push(stop);
    follow();
  }

  if (PR && S.guest && !S.auth.token) {
    let previous;
    subs.push(on("state", () => {
      const car = myCars()[0];
      if (car?.last && previous?.id === car.id && previous.laps + 1 === car.laps) {
        const diff = car.last - previous.last;
        const delta = previous.last ? ` · ${Math.abs(diff).toFixed(3)} s ${diff < 0 ? "faster" : "slower"} than last lap` : " · Try a change in Tune bot";
        C.toast(`Lap ${car.laps} · ${lap(car.last)}${delta}`, false, 6000);
      }
      previous = car;
    }));
  }

  // ---------------------------------------------------------------- tick
  let t1 = 0;
  const tick = () => {
    const now = performance.now();
    if (t1 && now - t1 < 120) return; t1 = now;
    if (traceTrack !== S.track || traceRace !== S.latest?.race?.race_id) {
      traces.clear();
      traceTrack = S.track;
      traceRace = S.latest?.race?.race_id;
    }
    recordSpeeds(traces, S.latest?.cars, demo?.distance || S.track?.length, !!demo);
    if (openRequested && S.auth.user && S.latest) openMyDecisions();
    if (MOBILE.matches) paintPreview();
    if (MOBILE.matches || autoWatch) updateWatch();
    paint(); paintCenter(); paintMobileTop(); paintLock(); paintQuality(qBtn); paintPen();
    if (MOBILE.matches) paintSheet(); else paintCard();
  };
  subs.push(on("cut", () => { flashes.clear(); battleSince.clear(); }));
  subs.push(on("cam", (k) => {   // the 3D view left or entered free flight on its own (Esc): keep the camera bar in step
    if (cam !== "map" && (k === "free" || cam === "free")) { cam = k === "free" ? "free" : "auto"; last3d = cam; camBar.querySelectorAll("[data-cam]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cam === cam))); }
  }));
  subs.push(on("snap", tick));
  subs.push(on("select", () => { t1 = 0; tick(); }));
  subs.push(on("conn", () => { t1 = 0; tick(); }));
  const iv = setInterval(() => { t1 = 0; tick(); }, 500);
  const gapIv = setInterval(() => { if (!document.hidden && !hudOff && !cine) paintGaps(el); }, 100);
  // hide the HUD: ranking, speed card, race events and the rest, so nothing blocks the map or the 3D view (H key, or the button)
  const hudBtn = camBar.querySelector("[data-hud]");
  if (cleanReplay) {
    const reveal = document.createElement("button");
    reveal.className = "replay-reveal";
    reveal.type = "button";
    reveal.textContent = "Show race controls (H)";
    reveal.onclick = toggleHud;
    document.body.append(reveal);
    subs.push(() => reveal.remove());
  }
  function paintHud() {
    document.body.classList.toggle("hud-off", hudOff);
    document.body.classList.toggle("clean-replay", cleanReplay && hudOff);
    hudBtn.textContent = hudOff ? "Show HUD" : "Hide HUD"; hudBtn.setAttribute("aria-pressed", String(hudOff)); hudBtn.title = "Hide or show the panels over the track (H)";
    paintMobileTop();
  }
  function toggleHud() {
    hudOff = !hudOff;
    if (!cleanReplay) {
      try { localStorage.setItem("pw.hudOff", hudOff ? "1" : "0"); } catch (_) {}
    }
    paintHud(); act("hud", { off: hudOff });
  }
  paintHud();
  // cinematic (C, or the button): every menu off, the picture alone. Moving the mouse or tapping brings back a small exit chip
  // (and the cursor) for a moment. Not remembered across reloads; ?cine=1 starts in it.
  let cine = false, cineT = 0;
  const cineX = el.querySelector("[data-cinex]");
  cineX.addEventListener("click", () => setCine(false));
  function pokeCine() {
    document.body.classList.remove("cine-idle"); clearTimeout(cineT);
    if (cine) cineT = setTimeout(() => document.body.classList.add("cine-idle"), 2200);
  }
  function setCine(onOff) {
    if (cine === onOff) return;
    cine = onOff; document.body.classList.toggle("cine", cine);
    if (cine) { closeSoundPanel(); closeGfxPanel(); }
    pokeCine(); act("cine", { on: cine });
  }
  const onPoke = () => { if (cine) pokeCine(); };
  for (const ev of ["pointermove", "pointerdown"]) window.addEventListener(ev, onPoke, { passive: true });
  if (new URLSearchParams(location.search).get("cine") === "1") setCine(true);
  // A direct link can arrive before the account check or the first live frame.
  subs.push(on("auth", () => { if (openRequested) openMyDecisions(); }));
  if (openRequested && (S.auth.user || !S.auth.token)) openMyDecisions();
  const onKey = (e) => {
    if (layout.editing()) {
      if (e.key === "Escape") layout.cancel();
      return;
    }
    if (e.target.closest("input, textarea, select") || C.modalOpen()) return;
    if (cine && e.key === "Escape") return setCine(false);
    if (e.key === "c" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.repeat) setCine(!cine);
    if (e.key === "Escape" && camBar.classList.contains("is-open")) { closeView(); viewBtn.focus(); return; }
    const k = { "1": "auto", "2": "chase", "3": "tv", "4": "cockpit", "5": "heli", "6": "free", "9": "hover", "0": "fixed", "m": "map" }[e.key];
    if (k) setCamMode(k, true);
    if (e.key === "h" && !e.ctrlKey && !e.metaKey && !e.altKey) toggleHud();
    if (e.key === "t" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) toggleTower();
    if (e.key === "l") toggleLock();
    if (e.key === "f" && cam === "map" && !e.ctrlKey && !e.metaKey && !e.altKey) toggleFollow();
    if (e.key === "x" && v3) v3.xray = !v3.xray;   // X-ray: the followed car see-through, every part (and the power unit inside) coloured by its damage
    if (e.key === "s" && !e.ctrlKey && !e.metaKey && !e.altKey) { toggleSound(); act("sound", { on: soundState().on, key: true }); }
  };
  window.addEventListener("keydown", onKey);
  subs.push(onSound(() => { paintSoundBtn(sndBtn); paintMobileTop(); }));
  tick(); paintSheet();
  if (demo) {
    const resetJoin = () => { joining = false; paintCenter(); };
    window.addEventListener("pageshow", resetJoin);
    subs.push(() => window.removeEventListener("pageshow", resetJoin));
    import("../demo.js").then(async ({ loadDemo, startDemo, demoGuide }) => {
      const [data] = await Promise.all([loadDemo(), cameraReady]);
      if (gone) return;
      guide = demoGuide;
      subs.push(startDemo(demo, data));
    }).catch(error => {
      console.error("Recorded demo", error);
      demoFailed = true;
      if (!gone) paintCenter();
    });
  }

  return () => {
    gone = true;
    setView("none");   // no cars on screen: the feed drops to the standings
    release(); subs.forEach((f) => f()); clearInterval(iv); clearInterval(gapIv); banners.clear();
    window.removeEventListener("keydown", onKey);
    for (const ev of ["pointermove", "pointerdown"]) window.removeEventListener(ev, onPoke);
    clearTimeout(cineT);
    document.body.classList.remove("hud-off", "cine", "cine-idle");
    radioUi.dispose(); finish.dispose(); detachSound(); closeSoundPanel(); closeGfxPanel();
    if (v3) v3.set3d(false);
    setMap(false);
    document.getElementById("stage").hidden = true;
  };
}
