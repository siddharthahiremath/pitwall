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

// Viewer-only drivetrain. Choose ratios by road speed (wheelspin must not
// hunt gears), but couple engine revs to the driven axle. Reset after seeks.
export function transmission(car, driven, previous, clock) {
  const v=Math.max(0,car.v||0);
  const dt=previous ? clock-previous.clock : Infinity;
  const held=dt>=0 && dt<0.3 && car.st===previous?.state;
  if(held && dt===0) return previous;
  const {gear}=gearbox(v,held ? previous.gear : 0);
  const axle=Number.isFinite(driven) ? Math.max(v*0.78,Math.min(v+18,driven)) : v;
  const clutch=Math.max(0,1-v/12);
  const launch=RPM_IDLE+clutch*(car.thr||0)*4300;
  const target=car.st==="boxed" ? RPM_IDLE : Math.max(launch,Math.min(RPM_MAX,axle*RPM_MAX/GEAR_TOP[gear]));
  const shift=held && gear!==previous.gear;
  const rpm=held ? target+(previous.rpm-target)*Math.exp(-dt/(shift?0.027:0.043)) : target;
  return {gear,rpm,clock,state:car.st};
}
