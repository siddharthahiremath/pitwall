// The numbers that run between two states: the +X next to each car and the penalty being served, 10x a second.
//
// The +X is worked out from the positions on screen instead of waiting for the server's number once a second.
// A timing gap is the time since the car ahead passed the point this car is at now. Every played or waiting position is
// kept as metres driven along the lap (`project`, the pit lane counted like race/timing.py counts it), so that moment
// can be looked up. The server's own number (car.int / car.lead) only picks the right lap for a lapped car: it is from the
// last timing point the car passed, so it stands still while the car does. Until the car ahead has been watched for long
// enough (the page just opened) it is used as it is, moving evenly from one state to the next.
import { S, on, renderTime, project, pitProgress } from "./store.js";
import { gap } from "./fmt.js";

const KEEP = 130;   // s of history: a bit over a lap
let hist = new Map(), lastT = -Infinity;

export function resetGaps() { hist = new Map(); lastT = -Infinity; }
on("track", resetGaps);
on("session", resetGaps);

/** Take in the frames not seen yet: the ones waiting to be shown too, so a car's place between two frames is known. */
export function learn(snaps = S.snaps, track = S.track) {
  if (!track?.heading || !track.s || (S.latest?.track_id && S.latest.track_id !== S.trackId)) return;
  const L = track.length;
  for (const f of snaps) {
    if (f.t <= lastT) continue;
    lastT = f.t;
    for (const c of f.cars) {
      if (c.retired || c.st === "retired") { hist.delete(c.id); continue; }
      let h = hist.get(c.id);
      const at = project(track, c.x, c.y, h ? h.i : -1);
      const pit = c.inPit ?? (c.st != null && c.st !== "track"), s = pit ? pitProgress(track, at.s) : at.s;
      if (h) {
        const dt = f.t - h.t.at(-1);
        let d = ((s - h.s) % L + L) % L;
        if (d > L / 2) d -= L;
        // not seen for a while (a background tab): it may have done whole laps since, so what came before says nothing now.
        // Further than it can drive: moved to its box or back on the road
        if (dt > 10 * (f.speed || 1) || Math.abs(d) > 60 + 1.6 * Math.max(Math.abs(c.v || 0), 60) * dt) h = null;
        else { h.t.push(f.t); h.p.push(h.p.at(-1) + d); }
      }
      if (!h) hist.set(c.id, h = { t: [f.t], p: [s], i: 0, s: 0 });
      h.i = at.i; h.s = s;
      if (h.t.length > 400 && h.t[100] < f.t - KEEP * (f.speed || 1)) { h.t.splice(0, 100); h.p.splice(0, 100); }
    }
  }
}
on("snap", () => learn());

const mix = (a, b, x) => b > a ? Math.max(0, Math.min(1, (x - a) / (b - a))) : 1;
/** Metres driven at race time t (null = not known). */
function progress(h, t) {
  let i = h.t.length - 1;
  if (!(t >= h.t[0])) return null;
  while (i > 0 && h.t[i] > t) i--;
  return i + 1 < h.t.length ? h.p[i] + (h.p[i + 1] - h.p[i]) * mix(h.t[i], h.t[i + 1], t) : h.p[i];
}
/** When it last passed p, looking back from t (null = before it was watched, or in a hole in the data). */
function passed(h, p, t, hole) {
  for (let i = h.t.length - 1; i > 0; i--) {
    if (h.t[i - 1] >= t || h.p[i - 1] > p || h.p[i] < p) continue;
    if (h.t[i] - h.t[i - 1] > hole) return null;
    return h.t[i - 1] + (h.t[i] - h.t[i - 1]) * mix(h.p[i - 1], h.p[i], p);
  }
  return null;
}

/** Seconds car `id` is behind car `ahead` at race time t. `near` = about how much (it picks the lap), or null. */
export function gapAt(id, ahead, t, near = null, speed = S.latest?.speed || 1) {
  const b = hist.get(id), a = hist.get(ahead), L = S.track?.length;
  if (!a || !b || !L) return null;
  const pb = progress(b, t), pa = progress(a, t);
  if (pb == null || pa == null) return null;
  let best = null;
  const lead = pa - pb;   // plus or minus whole laps: both counts began when the car was first seen
  for (let k = Math.floor(lead / L + 1e-9), tries = 0; tries < 3; k--, tries++) {
    const at = passed(a, pb + k * L, t, 1.6 * speed);
    if (at == null) break;
    const g = Math.max(0, t - at);
    if (best == null || Math.abs(g - near) < Math.abs(best - near)) best = g;
    if (near == null || g > near) break;
  }
  // side by side, the car behind on the list a nose in front on the road: no gap (and not a whole lap)
  if (L - (((lead % L) + L) % L) < 30) {
    if (near == null) return null;
    if (near < 5 && (best == null || best > near + 2)) return 0;
  }
  // the lap it is about is further back than the cars have been watched, or this is not the right one at all
  return best != null && near != null && (best < near - 30 || best > near + 60) ? null : best;
}

/** The server's number at race time t, moving evenly to the next state's (null = it has none for these two cars). */
function official(c, key, ahead, t) {
  // it was about the cars in the order of its state (net.js onFull); the order on screen is newer
  const about = (x) => (x && x[key] != null && (x[key + "To"] ?? ahead.id) === ahead.id ? x[key] : null);
  const g = about(c), next = S.snaps.find((f) => f.t > t && f._full !== S.latest._full);
  const to = next?.st > S.latest.st ? about(next.cars.find((x) => x.id === c.id)) : null;
  return g != null && to != null ? g + (to - g) * mix(S.latest.st, next.st, t) : g ?? to;
}

/** What to show for car c: key "int" = seconds to the car ahead, "lead" = to the leader. null = nothing to show. */
export function liveGap(c, key = "int", t = renderTime()) {
  const s = S.latest, ahead = c && s?.cars.find((x) => x.pos === (key === "lead" ? 1 : c.pos - 1));
  if (!ahead || ahead.id === c.id) return null;
  const said = official(c, key, ahead, t);
  // just passed: the last state still has these two the other way round, so they are close
  const near = said ?? (ahead[key + "To"] === c.id ? 0 : null);
  const g = gapAt(c.id, ahead.id, t, near, s.speed || 1);
  if (g == null) return said == null ? null : Math.max(0, said);
  return near != null || g < 60 ? g : null;
}

/** Seconds of its penalty car c still has to stand in its box for (0 = not serving one), at race time t. It runs down
 *  with the race clock. A waiting frame that already has the server's own number (net.js psvExact) sets it, so nothing
 *  jumps when that one is shown. */
export function penaltyLeft(c, t = renderTime()) {
  if (!c || !(c.psv > 0)) return 0;
  let at = S.latest.t, left = c.psv;
  if (!c.psvExact) {
    for (const f of S.snaps) {
      if (f.t <= at) continue;
      const x = f.cars.find((y) => y.id === c.id);
      if (!(x?.psv > 0)) break;
      if (x.psvExact) { left = x.psv; at = f.t; break; }
    }
  }
  return Math.max(0, left - (t - at));
}
/** The same for everything it owes: what is left of this one and any other. */
export const penaltyOwed = (c, t = renderTime()) => (c.psv > 0 ? c.pen - c.psv + penaltyLeft(c, t) : c.pen || 0);

// ---------------------------------------------------------------- on the page
// These numbers change 10x a second. They have their own slots in the page, so only their text is touched and the rows
// around them stay as they are.
export const gapSlot = (c, key = "int", digits = "") => `<span data-gap="${c.id}" data-key="${key}" data-digits="${digits}"></span>`;
/** Bring every slot under `root` up to date. */
export function paintGaps(root) {
  const t = renderTime(), cars = new Map(), said = new Map();
  for (const slot of root.querySelectorAll("[data-gap]")) {
    const { gap: id, key, digits } = slot.dataset;
    if (!cars.size) for (const c of S.latest?.cars || []) cars.set(String(c.id), c);
    if (!said.has(id + key)) said.set(id + key, liveGap(cars.get(id), key, t));
    const g = said.get(id + key), text = !digits ? gap(g) : g == null ? "–" : g.toFixed(digits);
    if (slot._t !== text) slot.textContent = slot._t = text;
  }
  // penalties being served: the seconds left ("left"), all it owes ("owed"), or a bar of the whole ("bar")
  for (const slot of root.querySelectorAll("[data-pen]")) {
    const { pen: id, show, total } = slot.dataset, c = S.latest?.cars.find((x) => String(x.id) === id);
    const s = c ? Math.max(0, show === "owed" ? penaltyOwed(c, t) : penaltyLeft(c, t)) : 0;
    const text = show === "bar" ? Math.min(100, 100 * s / Math.max(total, 0.1)).toFixed(1) + "%" : s.toFixed(1);
    if (slot._t === text) continue;
    slot._t = text;
    if (show === "bar") slot.style.width = text; else slot.textContent = text;
  }
}
export const penSlot = (c, show = "left") => `<span data-pen="${c.id}" data-show="${show}"></span>`;
export const penBar = (c, total) => `<i data-pen="${c.id}" data-show="bar" data-total="${total}"></i>`;
export const owes = (c) => c.psv > 0 ? penSlot(c, "owed") : null;   // counts down in the box
