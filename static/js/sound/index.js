// The race broadcast has two microphone feeds: the camera and the field.
// Build on the first gesture and ramp all changes on the audio clock.
import { S, on, local, phase, serverNow, renderTime, interpCars } from "../store.js";
import { stopPlan } from "../pit-service.js";
import { createFleet } from "./fleet.js";
import { makeShared, service, contact, Ambience, gainN } from "./synth.js";
import { BroadcastMusic } from "./music.js";
import { allowedAnthems } from "../consent.js";
import { createRadioVoice } from "./voice.js";

const MOBILE = matchMedia("(max-width: 760px), (pointer: coarse)").matches;
const DEFAULTS = { anthems: allowedAnthems(), on: true, master: 0.8, engines: 0.8, fx: 0.8, music: 0.32, radio: 0.8, voice: true };
export const prefs = (() => {
  try { return Object.assign({}, DEFAULTS, JSON.parse(local.get("pw_sound") || "{}")); } catch { return { ...DEFAULTS }; }
})();

const watchers = new Set();
/** Call fn whenever the sound settings or state change. -> unsubscribe */
export function onSound(fn) { watchers.add(fn); return () => watchers.delete(fn); }
const notify = () => watchers.forEach((f) => { try { f(); } catch (e) { console.error(e); } });

let A = null;      // the audio graph
let live = null;   // the attached live page
let hushed = false;   // the first-drive film is open over the page
/** For debugging in the console: the audio graph (null until the first tap). */
export const graph = () => A;

/** on: the user wants sound; playing: it's actually coming out; waiting: on, but no tap/key press yet. */
export function soundState() {
  const playing = !!(A && live && prefs.on && !hushed && A.ctx.state === "running");
  return { on: prefs.on, playing, waiting: prefs.on && !!live && !hushed && !playing };
}
export function setPref(k, v) {
  if (k === "anthems" && live?.music) { live.music.dispose(); live.music = null; }
  prefs[k] = v;
  local.set("pw_sound", JSON.stringify(prefs));
  if (k === "on" && v) { build(); resume(); }
  mix(); notify();
}
export const toggleSound = () => setPref("on", !prefs.on);
/** Silence everything (music, engines, a team anthem) while the first-drive film and setup are open. */
export function hushSound(on) {
  hushed = on;
  if (on) A?.radioVoice?.clear();
  if (!on) resume();
  mix(); notify();
}

function mix() {
  if (!A) return;
  const t = A.ctx.currentTime, b = A.buses;
  const audible = prefs.on && live && !hushed;
  if (!audible || !prefs.music || !prefs.master) live?.music?.reset();
  A.master.gain.setTargetAtTime(audible ? prefs.master : 0, t, 0.08);
  const dk = A.duck || 1;                                           // the rest of the sound steps back while a radio line plays
  b.engines.gain.setTargetAtTime(prefs.engines * 1.48 * dk, t, 0.05);
  b.fx.gain.setTargetAtTime(prefs.fx * 0.9 * Math.max(dk, 0.6), t, 0.05);
  b.music.gain.setTargetAtTime(prefs.music * 1.25 * dk, t, 0.05);   // ~0.06 RMS racing: under the engines, still heard
  b.radio.gain.setTargetAtTime(prefs.radio * 1.4, t, 0.05);         // ~0.06 RMS racing: under the engines, still heard
  if (!audible) setTimeout(() => { if (A && (!prefs.on || !live || hushed) && A.ctx.state === "running") A.ctx.suspend().then(notify); }, 400);
}
function resume() {
  if (A && live && prefs.on && !hushed && !document.hidden && A.ctx.state !== "running") A.ctx.resume().then(notify).catch(() => {});
}

function build() {
  if (A || !live) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  const ctx = new Ctx({ latencyHint: "interactive" });
  const sh = makeShared(ctx);
  const comp=ctx.createDynamicsCompressor();
  comp.threshold.value=-13; comp.knee.value=8; comp.ratio.value=6;
  comp.attack.value=0.003; comp.release.value=0.17;
  const master=gainN(ctx);
  const hp=ctx.createBiquadFilter();
  hp.type="highpass"; hp.frequency.value=32; hp.Q.value=0.62;
  master.connect(hp); hp.connect(comp); comp.connect(ctx.destination);
  const bus=()=>{ const g=gainN(ctx); g.connect(master); return g; };
  const buses={engines:bus(),fx:bus(),music:bus(),radio:bus()};
  const verb=ctx.createConvolver();
  verb.buffer=sh.reverb;
  // Both the direct signal and its outdoor reflections obey Engines mute.
  const returns=gainN(ctx,0.57);
  verb.connect(returns); returns.connect(buses.engines);
  A={ctx,sh,master,buses,verb,fleet:null};
  createFleet(A,MOBILE ? {full:3,total:10} : {full:8,total:24})
    .then(fleet=>{ A.fleet=fleet; })
    .catch(e=>console.warn("Race audio unavailable",e));
  A.amb = new Ambience(A);
  A.duck = 1;
  A.radioVoice = createRadioVoice({ ctx, bus: buses.radio, duck: (on) => { A.duck = on ? 0.5 : 1; mix(); } }, prefs);
  ctx.onstatechange = notify;
  mix();
}

// ---------------------------------------------------------------- attach to the live page
const cooled = new Map();
function cool(key, secs) {   // true at most once every `secs` per key
  const now = performance.now();
  if (now - (cooled.get(key) || -1e9) < secs * 1000) return false;
  cooled.set(key, now); return true;
}

/** Start sound for the live page; v3 = the 3D view (its camera is the listener) or null. -> detach */
export function attachSound(v3, host, getProfile) {
  live = { v3, host, getProfile, t0: performance.now(), last: 0, L: null, prev: new Map(), stops: new Map(), raf: 0 };
  const gesture = () => { if (prefs.on && live) { build(); resume(); mix(); notify(); } };
  const vis = () => { if (!A) return; if (document.hidden) { live.music?.reset(); A.ctx.suspend().then(notify); } else resume(); };
  for (const ev of ["pointerdown", "keydown", "touchend"]) window.addEventListener(ev, gesture, true);
  document.addEventListener("visibilitychange", vis);
  const subs = [on("cut", () => { live.prev.clear(); live.stops.clear(); live.L = null; }), on("events", onEvents), on("snap", onSnap), on("radio", onRadio)];
  live.raf = requestAnimationFrame(frame);
  resume(); mix(); notify();
  return () => {
    cancelAnimationFrame(live.raf);
    subs.forEach((f) => f());
    for (const ev of ["pointerdown", "keydown", "touchend"]) window.removeEventListener(ev, gesture, true);
    document.removeEventListener("visibilitychange", vis);
    live.music?.dispose();
    live = null;
    if (A) { A.radioVoice?.clear(); A.fleet?.silence(); mix(); }
    notify();
  };
}

/** The 3D view loaded after the sound attached (it loads late on a bad connection): its camera is the listener now. */
export function setSoundView(v3) { if (live) live.v3 = v3; }

// ---------------------------------------------------------------- every frame (~30 Hz): listener, engines, cues
function frame(now) {
  if (!live) return;
  live.raf = requestAnimationFrame(frame);
  if (!A || A.ctx.state !== "running" || now - live.last < 30) return;
  const dt = live.last ? Math.min(0.1, (now - live.last) / 1000) : 0.033;
  live.last = now;
  const t = A.ctx.currentTime;
  const s = S.latest, ph = phase(s);
  // Music follows the feed even if the victory camera hasn't loaded or there are no cars on screen.
  if (prefs.on && prefs.music && prefs.master && !hushed && !document.hidden) {
    // Team anthems load from YouTube or the team's own host: only with the visitor's OK (consent.js).
    // No profile = no anthem, so the house victory track plays instead.
    live.music ??= new BroadcastMusic(A, live.host, (owner) => (prefs.anthems ? live.getProfile(owner) : Promise.resolve({})));
    live.music.update(s, serverNow(), S.track?.length, prefs.master * prefs.music, !!live.L?.mount);
  }
  const time=renderTime(now);
  if (time<live.time-0.5) { live.prev.clear(); live.stops.clear(); live.L=null; }
  live.time=time;
  const cars = interpCars(time);
  const L = listener(cars);
  if (!L) { A.fleet?.silence(); A.amb.set(0,0,0,0); return; }
  placeListener(L, t);

  // engines: the car on screen plus the loudest others; off in the garage between sessions
  const session = ph === "quali" || ph === "grid" || ph === "race";
  const running = cars.filter((c) => session || (ph === "results" && (c.v || 0) > 1));
  A.fleet?.update(running,L,dt,now/1000,S.selected);
  let stands=0;
  for(const bay of live.v3?.spectatorSections || []) {
    const d=Math.hypot(bay.x-L.x,bay.y+L.z,L.y);
    stands=Math.max(stands,Math.exp(-d/85));
  }
  const selected=cars.find(c=>c.id===S.selected);
  A.amb.set(session ? stands : 0,s?.weather?.snow != null ? 0 : s?.weather?.rain || 0,L.mount,selected?.v || 0);
  for(const c of running) {
    if(c.st==="boxed" && live.prev.has(c.id) && live.prev.get(c.id)!=="boxed") {
      const stop=live.stops.get(c.id);
      const distance=Math.hypot(c.x-L.x,c.y+L.z,L.y);
      if(distance<95 && prefs.on && !hushed) {
        const plan=stop && Math.abs(stop.t-time)<1 ? stop : {seconds:2.6,tyres:4};
        service(A,t+distance/343,c,plan);
      }
      live.stops.delete(c.id);
    }
    live.prev.set(c.id,c.st);
  }
}

const mounts={tcam:1,cockpit:2,wheel:3,rear:4};
/** The camera in 3D; in the 2D map and for the cameras far overhead (Fixed, Hover), a spot just above the selected car. Three.js coords: (x, up, -y). */
function listener(cars) {
  const cam = live.v3 && live.v3.on && !["fixed", "hover"].includes(live.v3.cam) && live.v3.camera;
  let L;
  if (cam) {
    const m = cam.matrixWorld.elements;
    L = { x: m[12], y: m[13], z: m[14], fx: -m[8], fy: -m[9], fz: -m[10], ux: m[4], uy: m[5], uz: m[6] };
  } else {
    const c = cars.find((x) => x.id === S.selected) || cars[0];
    if (!c) return null;
    L = { x: c.x, y: 22, z: -c.y, fx: Math.cos(c.h), fy: 0, fz: -Math.sin(c.h), ux: 0, uy: 1, uz: 0 };
  }
  const p = live.L;
  L.mount=cam ? mounts[live.v3.audioShot] || 0 : 0;
  L.puddles=cam ? live.v3.puddles : null;
  L.wet=S.latest?.weather?.wetness || 0;
  L.pitSpeed=S.track?.pit?.speed_limit;
  L.halfWidth=S.track?.half_width;
  L.kerb=S.track?.kerb;
  L.cut = !p || p.mount!==L.mount || Math.hypot(L.x - p.x, L.y - p.y, L.z - p.z) > 25;   // a camera cut, not movement: no Doppler sweep
  live.L = L;
  return L;
}
function placeListener(L, t) {
  const l = A.ctx.listener;
  if (l.positionX) {
    const set = (p, v) => (L.cut ? p.setValueAtTime(v, t) : p.setTargetAtTime(v, t, 0.015));
    set(l.positionX, L.x); set(l.positionY, L.y); set(l.positionZ, L.z);
    set(l.forwardX, L.fx); set(l.forwardY, L.fy); set(l.forwardZ, L.fz);
    set(l.upX, L.ux); set(l.upY, L.uy); set(l.upZ, L.uz);
  } else { l.setPosition(L.x, L.y, L.z); l.setOrientation(L.fx, L.fy, L.fz, L.ux, L.uy, L.uz); }
}

/** Team radio lines: the watched car's are spoken (js/sound/voice.js), not the backlog that arrives with the page. */
function onRadio(msgs) {
  if (!A || !live || hushed || A.ctx.state !== "running" || !A.radioVoice || performance.now() - live.t0 < 4000) return;
  for (const m of msgs) if (!m.old) A.radioVoice.offer(m);
}
// Distant contact is heard at the microphone after propagation. Do not
// play a global crash for another sector, or a second one for the ticker.
function onSnap(s) {
  if (!A || A.ctx.state!=="running" || !live?.L || !s.sparks || hushed) return;
  const L=live.L;
  for (const sp of s.sparks) {
    const d=Math.hypot(sp.x-L.x,sp.y+L.z,L.y);
    if(sp.p<0.12 || d>160 || !cool("spark",0.19)) continue;
    contact(A,A.ctx.currentTime+d/343,sp.x,sp.y,sp.p*1.4);
  }
}

function onEvents(events) {
  for(const event of events) {
    if(event.kind==="pit") {
      const plan=stopPlan(event);
      if(plan) live.stops.set(event.car,plan);
    }
    if(!A || !live.L || event.old || performance.now()-live.t0<2000) continue;
    if(event.kind==="flag") A.amb.cheer=0.24;
    if((event.kind==="overtake" || event.kind==="pass") && event.car===S.selected)
      A.amb.cheer=Math.max(A.amb.cheer,0.12);
  }
}
