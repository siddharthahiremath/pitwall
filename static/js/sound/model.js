// Pure sound logic, no Web Audio: the gearbox, Doppler, which cars get an engine voice, how intense the music is.
// Kept apart from the synths so tests can run it in node (tests/unit/test_sound_model.py).

// m/s at the rev limiter in each of the 8 gears. An upshift drops ~1,500-3,500 rpm, as an F1 car's does.
export const GEAR_TOP = [22, 32, 42, 51, 60, 69, 79, 95];
export const RPM_MAX = 12000, RPM_IDLE = 4200;

/** Gear and rpm at speed v (m/s), given the gear held last time (hysteresis: up at the limiter, down 8% below the
 *  gear underneath's limit, so the box never hunts between two gears). */
export function gearbox(v, held = 0) {
  v = Math.max(0, v || 0);
  let g = Math.max(0, Math.min(GEAR_TOP.length - 1, held | 0));
  while (g < GEAR_TOP.length - 1 && v > GEAR_TOP[g] * 0.985) g++;
  while (g > 0 && v < GEAR_TOP[g - 1] * 0.92) g--;
  return { gear: g, rpm: Math.max(RPM_IDLE, Math.min(RPM_MAX, (RPM_MAX * v) / GEAR_TOP[g])) };
}

// The server's own gearbox (API v4 physics): rpm = 12000 * v / SERVER_GEAR_TOP[gear], idle 4500, automatic upshift at
// 11800 rpm, downshift when the gear below would still sit under 10300 rpm. Gears here are 0-based like gearbox();
// the server's `gear` is 1-based (0 neutral, -1 reverse).
export const SERVER_GEAR_TOP = [36, 46, 55.5, 65, 73.6, 82, 90.5, 101];
export const SERVER_RPM_IDLE = 4500, SERVER_UP = 11800, SERVER_DOWN = 10300;

/** Gear (0-based) and rpm at speed v (m/s) with the server's ratios and shift rule, starting from the gear held (0-based). */
export function serverGearbox(v, held = 0) {
  v = Math.max(0, v || 0);
  const n = SERVER_GEAR_TOP.length, rpmIn = (g) => (RPM_MAX * v) / SERVER_GEAR_TOP[g];
  let g = Math.max(0, Math.min(n - 1, held | 0));
  while (g < n - 1 && rpmIn(g) > SERVER_UP) g++;
  while (g > 0 && rpmIn(g - 1) < SERVER_DOWN) g--;
  return { gear: g, rpm: Math.max(SERVER_RPM_IDLE, Math.min(RPM_MAX, rpmIn(g))) };
}

/** The gearbox one car's engine voice should use. m is that voice's memory ({ g } the held gear, 0-based, plus our own
 *  bookkeeping). A car that carries the server's `gear` (1 Hz) follows the server's ratios and shift rule on its live
 *  speed (up to 40 Hz); whenever a new report lands we restart the shift rule from the reported gear, so a stale or
 *  disagreeing report never fights the live speed: it only moves the starting point. Cars without `gear` use gearbox(). */
export function carGearbox(m, c, v) {
  if (typeof c.gear !== "number") { m.rk = null; return gearbox(v, m.g); }
  const key = c.gear + "|" + c.rpm;
  if (key !== m.rk) { m.rk = key; m.g = Math.max(0, Math.min(SERVER_GEAR_TOP.length - 1, c.gear - 1)); }
  return serverGearbox(v, m.g);
}

/** The DRS flap as it is heard; m keeps it between frames (drs heard, drsRaw reported, drsAt when that last moved).
 *  A change after 0.6 s of rest is heard at once. While the report chatters the flap stays put, and where it comes to
 *  rest is taken over without a late click. The live flag wins over the 0..100 value, which can be a second old.
 *  quiet: take it over silently (a car just joined, a camera cut). -> 1 opened, -1 closed, 0 nothing to hear */
export function drsFlap(m, c, now, quiet) {
  const raw = typeof c.drsOpen === "boolean" ? c.drsOpen : (c.drs || 0) > (m.drsRaw ? 25 : 40);
  const rested = !(now - m.drsAt < 0.6), moved = raw !== m.drsRaw;
  if (moved) { m.drsRaw = raw; m.drsAt = now; }
  if (raw === m.drs || !(rested || quiet)) return 0;
  m.drs = raw;
  return moved && !quiet ? raw ? 1 : -1 : 0;
}

export const SOUND_SPEED = 343;
/** Pitch factor for a source moving away from the listener at vr m/s (negative = closing in). */
export function doppler(vr) {
  return Math.max(0.72, Math.min(1.38, SOUND_SPEED / (SOUND_SPEED + (vr || 0))));
}

const running = (c) => !(c.retired || c.st === "retired");
/** Which cars get one of the n engine voices: the car on screen always, then whoever is loudest where the listener
 *  is (close, and on the throttle). Listener (lx, ly) in sim metres, lh its height. -> car ids, loudest first. */
export function pickVoices(cars, lx, ly, lh, selected, n, maxDist = 700) {
  const scored = [];
  for (const c of cars) {
    if (!running(c)) continue;
    const d = Math.hypot(c.x - lx, c.y - ly, lh || 0);
    if (c.id !== selected && d > maxDist) continue;
    const loud = (0.35 + Math.max(0, Math.min(1, c.thr ?? 0.7))) / Math.max(4, d);
    scored.push([c.id === selected ? 1e9 : loud, c.id]);
  }
  scored.sort((a, b) => b[0] - a[0]);
  return scored.slice(0, n).map((x) => x[1]);
}

/** How dramatic the music should be:
 *  0 calm (break, overnight, results) · 1 qualifying · 2 the build-up (grid, countdown, safety car)
 *  3 racing · 4 the last laps · 5 the flag is out (finale). */
export function musicLevel(s, now) {
  if (!s) return 0;
  const r = s.race || {}, ph = r.phase || s.phase || "race";
  if (ph === "quali") return 1;
  if (ph === "grid") return 2;
  if (ph === "results" && r.results?.rows?.[0]?.classified) return 5;
  if (ph !== "race") return 0;
  if (r.flag) return 5;
  if (r.lights_out_at && now < r.lights_out_at) return 2;
  if (s.sc && s.sc.on) return 2;
  if (r.laps_total && r.lap && r.laps_total - r.lap <= 2) return 4;
  return 3;
}

/** Start lights lit (0-5) with `left` seconds to lights out, matching the broadcast's lights panel. */
export function lightsLit(left) {
  return left > 0 && left <= 5 ? Math.min(5, 6 - Math.ceil(left)) : 0;
}

/** Look up the leader at the last sector, then bring the anthem in for the final 12%.
 * The live order keeps changing after the flag. Follow the first finisher until classification. */
export function anthemCue(s, length) {
  const r = s?.race;
  if (!r) return null;
  const ownerOf = (name) => s.cars.find(c => c.name === name)?.owner || name?.split("#")[0];
  if (r.phase === "results") {
    const win = r.results?.rows?.[0];
    return win?.classified ? { owner: win.owner || ownerOf(win.car), play: true } : null;
  }
  if (r.phase !== "race") return null;
  if (r.flag) return r.flag_car ? { owner: ownerOf(r.flag_car), play: true } : null;
  if (!r.laps_total || r.lap !== r.laps_total || !(length > 0)) return null;
  const leader = s.cars.find(c => c.pos === 1 && running(c));
  if (!leader || leader.laps !== r.laps_total - 1 || !(leader.s >= length * 0.75)) return null;
  // A one-lap grid starts just behind the line, also near 100% of the circuit.
  if (!leader.laps && leader.lt == null) return null;
  return { owner: leader.owner, play: leader.s >= length * 0.88 };
}
