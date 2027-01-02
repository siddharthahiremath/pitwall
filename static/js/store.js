// App state shared by the network layer, the 3D view and the UI. Replaces the old app.js globals.
// Everything reads S.*; changes go through the functions below, which emit events:
//   "track"    the track geometry changed (S.track)
//   "snap"     a new fast frame (10 Hz): positions + the latest full state
//   "state"    a new full state (about 1 Hz): standings, race, weather, events
//   "events"   new server events [{id, t, kind, text, car?, old?}] (old: history or missed while away, not news)
//   "cut"      playback jumped (back from a background tab, a gap in the feed): nothing moved from there to here
//   "phase"    the session changed on the server: a few seconds before the race view shows it
//   "select"   the selected car changed {id, by}
//   "director" the 3D director noticed something {kind, id, other, text}
//   "auth"     login state changed
//   "lock"     the camera lock changed (car id or null)
//   "conn"     connection status changed (S.conn)
//   "quality"  the live feed quality changed (S.quality: "high" | "low"; js/quality.js)
//   "follow"   the 2D map's Follow toggle changed (S.opts.follow; js/map2d.js)
import { pace } from "./pace.js";
import { lerp, lerpAngle } from "./fmt.js";

export const NET_DELAY = 0.35;  // interpolation buffer in wall seconds for frames made in the browser (demo, fixtures, replays)

export const S = {
  api: "",                       // race server base URL ("" = same origin)
  feed: "",                      // live feed prefix: "" = the race, "/practice" = the practice track
  conn: "connecting",            // connecting | live | polling | offline | fixtures
  sample: false,                 // true when showing fixtures instead of the live server
  track: null, trackId: null,    // geometry from /api/track
  snaps: [],                     // buffer of recent frames for interpolation
  latest: null,                  // newest frame (full state merged with positions)
  selected: null, selBy: null,   // car id, and who picked it ("user" | "director" | "drive")
  locked: null,                  // car id the camera stays on (the viewer picked it); null = the director chooses
  opts: { lidar: true, hitbox: false, labels: false, follow: false },
  clock: { offset: 0, rate: 1, init: false },
  playout: null,                 // the live feed's queue (js/playout.js): it decides which moment is on screen
  race: { at: 0, skew: 0, phase: "race", quali: {}, names: [] },
  auth: { token: null, user: null, admin: false },
  myStatus: null,
  radio: [],                     // team radio so far [{id, t, car, n, k, d: "d"|"p"|"b", x, pr, lap, at}] (js/ui/radio.js)
  sparks: [],                    // new sparks since the last frame (3D effects pick them up)
  quality: "high",               // "high" | "low": what the feed sends and how heavy the 3D view is (js/quality.js)
  qualityPref: "auto",           // the viewer's choice: "auto" | "high" | "low"
  netDelay: NET_DELAY,
};

// ---------------------------------------------------------------- events
const subs = new Map();
export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt).delete(fn);
}
export function emit(evt, data) {
  const set = subs.get(evt);
  if (set) for (const fn of [...set]) { try { fn(data); } catch (e) { console.error(evt, e); } }
}

// ---------------------------------------------------------------- local storage
export const local = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} },
};
S.auth.token = local.get("pw_token");
export const guestMode = !!globalThis.PITWALL_LOCAL_GUESTS;
if (guestMode) {
  try {
    const g = JSON.parse(local.get("pw_guest"));
    if (/^guest_[a-f0-9]{6}$/.test(g?.owner) && /^[a-f0-9]{32}$/.test(g.key)
        && ["grip", "balanced", "speed"].includes(g.setup) && ["early", "normal", "late"].includes(g.pass)) S.guest = g;
  } catch { /* Unreadable local settings. Start fresh on the next click. */ }
}

// ---------------------------------------------------------------- selection
export function select(id, by = "user") {
  if (by === "user" && S.locked !== id) { S.locked = id; emit("lock", id); }   // picking a car locks the camera on it
  if (id === S.selected && by === S.selBy) return;
  const changed = id !== S.selected;
  S.selected = id; S.selBy = by;
  if (changed) emit("select", { id, by });
}
/** Let the director choose the cars again. */
export function unlock() {
  if (S.locked == null) return;
  S.locked = null;
  emit("lock", null);
}
export const selectedCar = () => (S.latest && S.selected != null ? S.latest.cars.find((c) => c.id === S.selected) : null) || null;
export function myCars() {
  const owner = S.demo?.owner || S.auth.user || (S.feed === "/practice" && S.guest?.owner);
  return owner && S.latest ? S.latest.cars.filter((c) => c.owner === owner) : [];
}
export const multiCar = () => ((S.latest && S.latest.cars_per_player) || 1) > 1;

// ---------------------------------------------------------------- derived race facts
/** The session phase, from the v2 race block if present, else the v1 phase. */
export function phase(s = S.latest) {
  if (!s) return "connecting";
  return (s.race && s.race.phase) || s.phase || "race";
}
/** Server time now (epoch s), corrected for clock skew: for deadlines on pages that don't show the race. */
export const liveNow = () => Date.now() / 1000 + (S.race.skew || 0);
/** Server time at the moment on screen: the live feed plays a few seconds behind live (js/playout.js). */
export const serverNow = (now = performance.now()) => S.playout?.serverNow(now / 1000) ?? liveNow();
/** A fresh server clock reading, when it arrives. */
export function noteClock(serverTime) {
  const R = S.race;
  if (serverTime == null || serverTime === R.lastNow) return;   // the ~1 Hz state, not the copy on position frames
  R.lastNow = serverTime;
  const est = serverTime - Date.now() / 1000;   // the real offset minus this message's network delay
  // keep the least-delayed reading, drifting down slowly: the clock (and every countdown) never steps backwards
  R.skew = R.skewInit && Math.abs(est - R.skew) < 2 ? Math.max(est, R.skew - 0.01) : est;
  R.skewInit = true;
}

// ---------------------------------------------------------------- frames
/** Show one frame (full state + positions). The live feed's frames come out of its queue (`queued`: net.js); the demo,
 *  the fixtures and the replays hand theirs over as they make them, and S.snaps and S.clock buffer those. */
export function ingest(s, queued = false) {
  const prev = S.latest;
  // Never interpolate a lap into a garage, a new grid or a different circuit.
  if (prev && (s.track_id !== prev.track_id || s.t < prev.t || phase(prev) !== phase(s) ||
      s.race?.race_id !== prev.race?.race_id)) {
    S.sparks.length = 0;
    if (!queued) { S.snaps.length = 0; S.clock.init = false; }
    if (S.radio.length) { S.radio.length = 0; emit("radio", []); }
    emit("session", phase(s));
  }
  normalize(s, prev);
  S.latest = s;
  const now = performance.now();
  S.lastFrameAt = now;
  if (!queued) {
    const rate = s.paused ? 0 : (s.speed ?? 1);
    const target = s.t - now / 1000 * rate;
    const c = S.clock;
    if (!c.init || rate !== c.rate || Math.abs(target - c.offset) > 0.4) { c.offset = target; c.rate = rate; c.init = true; }
    else c.offset += (target - c.offset) * 0.08;
    S.snaps.push(s);
    while (S.snaps.length > 2 && (S.snaps[1].t < s.t - 2 || S.snaps.length > 100)) S.snaps.shift();
    noteClock(s.now);
  }
  if (s.sparks && s.sparks.length) S.sparks.push(...s.sparks);
  if (S.sparks.length > 400) S.sparks.splice(0, S.sparks.length - 400);

  // race clock facts (v1 fields; v2 adds s.race.*)
  const R = S.race;
  const r2 = s.race || {};
  R.at = r2.lights_out_at ?? (r2.phase === "quali" ? r2.quali_ends_at : null) ?? s.start_at ?? 0;
  R.phase = phase(s); R.quali = s.quali || {}; R.names = s.cars.map((x) => x.name);

  if (S.selected != null && !s.cars.some((x) => x.id === S.selected)) S.selected = null;
  if (S.selected == null && s.cars.length) select(s.cars[0].id, "director");
  emit("snap", s);
  if (!prev || s._full !== prev._full) emit("state", s);
  if (s.events && s.events.length) emit("events", s.events);
  if (s.radio && s.radio.length) { S.radio.push(...s.radio.map((m) => Object.assign({ at: performance.now() }, m))); if (S.radio.length > 80) S.radio.splice(0, S.radio.length - 80); emit("radio", s.radio); }
}

/** Complete laps car c is behind car `ahead`. */
export function lapsBehind(c, ahead) {
  const at = (x) => x.st === "track" ? x.s || 0 : pitProgress(S.track, x.s || 0);
  return Math.max(0, (ahead.laps || 0) - (c.laps || 0) - (at(ahead) < at(c) ? 1 : 0));
}
/** Fill v2 fields the UI reads when a v1 server doesn't send them (gaps, battery). */
export function normalize(s, prev) {
  const L = (S.track && S.track.length) || 4734;
  const cars = s.cars;
  for (const c of cars) {
    if (!c.owner) c.owner = String(c.name).split("#")[0];
    if (c.num == null) c.num = +String(c.name).split("#")[1] || 1;
    if (c.bat === undefined) c.bat = null;            // null = no battery (v1 bot or v1 server)
    if (!c.lidar && prev) { const p = prev.cars.find((x) => x.id === c.id); if (p && p.lidar) { c.lidar = p.lidar; c.lhit = p.lhit; } }
  }
  const ranked = cars.filter((c) => c.pos != null).sort((a, b) => a.pos - b.pos);
  if (ranked.length && ranked[0].int === undefined) {   // v1: estimate intervals from track progress and speed
    const prog = (c) => (c.laps || 0) * L + (c.s || 0);
    const lead = ranked[0];
    ranked.forEach((c, i) => {
      if (i === 0) { c.int = null; c.lead = null; return; }
      const d = prog(ranked[i - 1]) - prog(c), dl = prog(lead) - prog(c), v = Math.max(25, c.v || 25);
      c.int = d / v; c.lead = dl / v;
      c.lapsDown = Math.floor(dl / L);
    });
  } else {
    // Current feeds have timed gaps but no lap deficit. Count only complete
    // circuits, including when a car has just crossed the line ahead of us.
    const lead = ranked[0];
    for (const c of ranked) c.lapsDown ??= lapsBehind(c, lead);
  }
}

// ---------------------------------------------------------------- along the track
const PIT_TIMING_U = 550;   // m into the pit lane: the lap counts here, past all boxes (track.py pit_timing_u), not at the line
/** Metres into the lap of a car in the pit lane, the way the race counts them (track.py pit_timing_s). */
export function pitProgress(track, s) {
  const pit = track?.pit;
  if (!(pit?.length > PIT_TIMING_U)) return s;
  const L = track.length, u = ((s - pit.entry_s) % L + L) % L;
  if (u > pit.length + 60) return s;   // not in the lane (or a hair before its entry)
  return u < PIT_TIMING_U ? pit.entry_s + (L - pit.entry_s) * u / PIT_TIMING_U
    : pit.exit_s * (Math.min(u, pit.length) - PIT_TIMING_U) / (pit.length - PIT_TIMING_U);
}
/** A point on the lap: {i: nearest centreline sample, s, lat: metres to the left of it}. `hint` = a sample nearby. */
export function project(track, x, y, hint = -1) {
  const P = track.centerline, n = P.length;
  const d2 = (i) => (P[i][0] - x) ** 2 + (P[i][1] - y) ** 2;
  let best = -1, bd = Infinity;
  if (hint >= 0) {
    for (let k = -40; k <= 40; k++) { const i = ((hint + k) % n + n) % n, d = d2(i); if (d < bd) { bd = d; best = i; } }
  }
  if (bd > 1600) for (let i = 0; i < n; i++) { const d = d2(i); if (d < bd) { bd = d; best = i; } }
  const h = track.heading[best], dx = x - P[best][0], dy = y - P[best][1];
  const lat = dy * Math.cos(h) - dx * Math.sin(h), L = track.length;
  const along = (dx * Math.cos(h) + dy * Math.sin(h)) / Math.max(0.3, 1 - lat * track.curvature[best]);
  return { i: best, s: ((track.s[best] + along) % L + L) % L, lat };
}
const mapped = (track) => track?.centerline?.length > 2 && track.heading && track.curvature && track.s;
const projected = new WeakMap();   // frame -> Map(id -> project()): once per frame
/** From ca to cb along the road, for a hole in the data (a dropped connection, a background tab): a straight line would
 *  cut the corner. null = it can't have driven that. */
function drive(a, b, ca, cb, u, dt) {
  const track = S.track;
  if (!mapped(track) || !(dt > 0)) return null;
  const where = (snap, c) => {
    let m = projected.get(snap); if (!m) projected.set(snap, m = new Map());
    let p = m.get(c.id); if (!p) m.set(c.id, p = project(track, c.x, c.y));
    return p;
  };
  const pa = where(a, ca), pb = where(b, cb), L = track.length, n = track.centerline.length;
  let d = ((pb.s - pa.s) % L + L) % L;
  if (d > L / 2) d -= L;
  const vmax = Math.max(Math.abs(ca.v || 0), Math.abs(cb.v || 0));
  if (d < -20 || d > 1.5 * vmax * dt + 40) return null;
  // its speeds at both ends, limited so that it never rolls back in between
  const lim = (v) => Math.max(0, Math.min(Math.abs(v || 0) * dt, 3 * Math.max(0, d)));
  const u2 = u * u, u3 = u2 * u;
  const s = pa.s + (u3 - 2 * u2 + u) * lim(ca.v) + (3 * u2 - 2 * u3) * d + (u3 - u2) * lim(cb.v);
  const at = (((s / L * n) % n) + n) % n, i = Math.floor(at) % n, j = (i + 1) % n, f = at - Math.floor(at);
  const h = lerpAngle(track.heading[i], track.heading[j], f), lat = lerp(pa.lat, pb.lat, u);
  const off = (c, p) => c.h - track.heading[p.i];
  return { x: lerp(track.centerline[i][0], track.centerline[j][0], f) - Math.sin(h) * lat,
    y: lerp(track.centerline[i][1], track.centerline[j][1], f) + Math.cos(h) * lat, h: h + lerpAngle(off(ca, pa), off(cb, pb), u) };
}

// ---------------------------------------------------------------- interpolation
export function simNow(now = performance.now()) { return now / 1000 * S.clock.rate + S.clock.offset; }
/** The race time on screen. */
export function renderTime(now = performance.now()) {
  return S.playout ? S.playout.time(now / 1000) : simNow(now) - S.netDelay * Math.max(S.clock.rate, 0.0001);
}

/** Cars at sim time rt, interpolated between buffered frames (cubic Hermite, its tangents the car's velocity as measured
 *  from where the car actually was in the frames either side, not from where it is pointing: a car that is spinning or
 *  sliding after a collision travels one way while facing another, and pointing the curve along the nose made every
 *  frame interval bulge sideways, which the skid marks then drew as a zigzag). */
const running = (c) => !(c.retired || c.st === "retired");   // retired cars leave the track (still listed as OUT)
/** Metres between two frames dt apart beyond which a car teleported instead of driving (40 m at High's 0.2 s). */
export const teleportDist = (ca, cb, dt) => Math.max(40, 1.5 * Math.max(Math.abs(ca.v || 0), Math.abs(cb.v || 0)) * Math.max(0, dt) + 10);
const carMaps = new WeakMap();   // frame -> Map(id -> car): built once per frame, not every render
const carsById = (snap) => { let m = carMaps.get(snap); if (!m) carMaps.set(snap, m = new Map(snap.cars.map((c) => [c.id, c]))); return m; };
export function interpCars(rt) {
  if (S.latest?.track_id && S.latest.track_id !== S.trackId) return [];
  const lap = victoryCar();
  if (lap) return [lap];
  const snaps = S.snaps;
  if (!snaps.length) return [];
  let a = snaps[0], b = snaps[snaps.length - 1];
  if (rt <= a.t) return a.cars.filter(running);
  if (rt >= b.t) return b.cars.filter(running);
  let bi = snaps.length - 1;
  for (let i = snaps.length - 1; i > 0; i--) { if (snaps[i - 1].t <= rt) { a = snaps[i - 1]; b = snaps[i]; bi = i; break; } }
  const u = b.t > a.t ? (rt - a.t) / (b.t - a.t) : 1;
  const before = snaps[bi - 2], after = snaps[bi + 1];   // the frames either side of this pair, where the car was just before and after
  const prev = carsById(a);
  return b.cars.filter(running).map((cb) => {
    const ca = prev.get(cb.id);
    const dt = b.t - a.t;
    // a jump further than the car could drive in the gap is a teleport (pit box, respawn): show it where it is now.
    // The bound grows with the gap: on Low (frames 0.5 s apart) a car at 100 m/s covers 50 m between frames.
    if (!ca || Math.hypot(cb.x - ca.x, cb.y - ca.y) > teleportDist(ca, cb, dt)) return cb;
    // Presentation-only motion for the selected car. Never modify buffered snapshots.
    let motion;
    if (cb.id === S.selected && dt > 0 && dt < .75) {
      const dx = cb.x - ca.x, dy = cb.y - ca.y;
      const distance = Math.hypot(dx, dy);
      const heading = Math.atan2(dy, dx);
      // A spinning car can travel straight. Measure the change in travel
      // direction across adjacent chords rather than rotating with its nose.
      const cp = before && carsById(before).get(cb.id);
      const prevDt = before && a.t - before.t;
      const prevDist = cp && Math.hypot(ca.x - cp.x, ca.y - cp.y);
      let yaw = 0;
      if (distance > .25 && prevDt > 0 && prevDt < .75 && prevDist > .25 &&
          prevDist <= teleportDist(cp, ca, prevDt)) {
        const dh = heading - Math.atan2(ca.y - cp.y, ca.x - cp.x);
        yaw = Math.atan2(Math.sin(dh), Math.cos(dh)) / ((dt + prevDt) / 2);
      } else if (!ca.slide && !cb.slide) {
        yaw = Math.atan2(Math.sin(cb.h - ca.h), Math.cos(cb.h - ca.h)) / dt;
      }
      motion = { t: rt, yaw, acceleration: (cb.v - ca.v) / dt,
        direction: distance > .05 ? heading + (u - .5) * dt * yaw : lerpAngle(ca.h, cb.h, u) };
    }
    if (dt > 0 && dt < 0.75) {   // Hermite along the velocity: good up to Low quality's 2 frames/s
      const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
      // velocity at each end of the pair: the chord from the frame before to the next (centred), or just the pair's own
      // chord where there is no neighbour (the newest or oldest frame) or the neighbour is a teleport away
      const along = (from, to, tf, tt) => from && Math.hypot(to.x - from.x, to.y - from.y) <= teleportDist(from, to, tt - tf) ? [(to.x - from.x) / (tt - tf), (to.y - from.y) / (tt - tf)] : null;
      const cp = before && carsById(before).get(cb.id), cn = after && carsById(after).get(cb.id);
      const own = [(cb.x - ca.x) / dt, (cb.y - ca.y) / dt];
      const va = (cp && along(cp, cb, before.t, b.t)) || own, vb = (cn && along(ca, cn, a.t, after.t)) || own;
      return Object.assign({}, cb, {
        motion, x: h00 * ca.x + h10 * va[0] * dt + h01 * cb.x + h11 * vb[0] * dt,
        y: h00 * ca.y + h10 * va[1] * dt + h01 * cb.y + h11 * vb[1] * dt,
        h: lerpAngle(ca.h, cb.h, u), v: lerp(ca.v, cb.v, u),
        thr: lerp(ca.thr || 0, cb.thr || 0, u), brk: lerp(ca.brk || 0, cb.brk || 0, u), str: lerp(ca.str || 0, cb.str || 0, u) });
    }
    return Object.assign({}, cb, { x: lerp(ca.x, cb.x, u), y: lerp(ca.y, cb.y, u), h: lerpAngle(ca.h, cb.h, u), v: lerp(ca.v, cb.v, u) },
      drive(a, b, ca, cb, u, dt));
  });
}

export function setTrack(geom, want) {
  const id = want || (geom && (geom.id || geom.track_id)) || "classic";
  S.track = geom; S.trackId = id;
  emit("track", geom);
}

// A presentation lap only. Timing, bots, locks and standings keep the official server state.
let route;
export function victoryCar(now = serverNow()) {
  const r = S.latest?.race, track = S.track;
  if (S.latest?.track_id && S.latest.track_id !== S.trackId) return null;
  if (r?.phase !== "results" || !track?.centerline?.length || !r.results_s || r.victory === false) return null;   // no lap of honour (fast local testing)
  const win = r.results?.rows?.[0];
  const car = win?.classified && S.latest.cars.find(c => c.name === win.car);
  if (!car) return null;
  if (route?.track !== track) {
    const speeds = pace(track), times = [0], ds = track.length / speeds.length;
    for (let i = 0; i < speeds.length; i++) {
      times.push(times[i] + 2 * ds / (speeds[i] + speeds[(i + 1) % speeds.length]));
    }
    route = { track, speeds, times };
  }
  const { speeds, times } = route;
  const normal = times.at(-1), duration = Math.max(normal, r.results_s - 5);
  const elapsed = now - r.results_at;
  if (!(elapsed >= 0 && elapsed < duration && elapsed < r.results_s)) return null;
  const t = elapsed * normal / duration;
  let i = 0, end = speeds.length;
  while (end - i > 1) {
    const mid = (i + end) >> 1;
    if (times[mid] > t) end = mid; else i = mid;
  }
  const j = end % speeds.length, u = (t - times[i]) / (times[end] - times[i]);
  const [x, y] = track.centerline[i], [nx, ny] = track.centerline[j];
  const k = lerp(track.curvature[i], track.curvature[j], u);
  return { ...car, x: lerp(x, nx, u), y: lerp(y, ny, u), h: lerpAngle(track.heading[i], track.heading[j], u),
    v: lerp(speeds[i], speeds[j], u) * normal / duration, str: Math.max(-1, Math.min(1, k * 18)),
    thr: 0.36, brk: 0, st: "track", retired: false, inPit: false, slide: false, drsOpen: false,
    pos: 1, lidar: null, victory: true };
}
