// Fake race for ?fixtures: moves the fixture cars round the fixture track and replays fixture events.
// ?fixtures&phase=race|sc|rain|quali|grid|break|results previews the other race states.
import { pace } from "./pace.js";
import { serverGearbox } from "./sound/model.js";

export class FixtureRace {
  constructor(track, state, events, phase = "race") {
    this.T = track; this.base = JSON.parse(JSON.stringify(state));
    const shift = Math.round((Date.now() / 1000 - (state.now || Date.now() / 1000)) / 5400) * 5400;   // fixture times are relative to "now"
    if (this.base.race && this.base.race.next) this.base.race.next.quali_at += shift; this.events = events; this.phase = phase;
    this.t = 1200; this.full = 0; this.evAt = 3; this.evI = 0; this.evId = 1;
    const L = track.length;
    this.v = pace(track);
    this.cars = state.cars.map((c, i) => Object.assign({}, c, { s: ((L - i * 38) % L + L) % L, laps: 22 - Math.floor(i / 21), k: 1 - i * 0.0011, lat: ((i % 3) - 1) * 2.2 }));
    if (/[?&]duel\b/.test(location.search) && this.cars.length > 1) {   // ?duel: the first two cars fight wheel to wheel (for looking at the close shots)
      Object.assign(this.cars[0], { lat: 1.9 }); Object.assign(this.cars[1], { s: ((L - 7.5) % L + L) % L, lat: -1.9, k: this.cars[0].k });
    }
  }
  at(s) {
    const T = this.T, n = T.centerline.length, L = T.length, f = ((s % L) + L) % L / L * n, i = Math.floor(f) % n, j = (i + 1) % n, u = f - Math.floor(f);
    const a = T.centerline[i], b = T.centerline[j];
    return { x: a[0] + (b[0] - a[0]) * u, y: a[1] + (b[1] - a[1]) * u, h: T.heading[i], v: this.v[i] + (this.v[j] - this.v[i]) * u, k: T.curvature[i] };
  }
  /** The API v4 physics keys (gear, rpm, fuel, tyre temps, flat spots, locking...) with plausible values, so the new car
   *  card can be seen with ?fixtures. Car 0 has a flat spot and locks under braking, car 1 spins out of corners, car 2
   *  has graining, 3 blistering, 4 is on a push mode and 5 on lean; in ?phase=rain car 6 aquaplanes. */
  v4(c, i, v, straight, braking) {
    const gb = serverGearbox(v, 0), laps = c.laps + c.s / this.T.length, f0 = 105, fuel = Math.max(1, f0 - 1.65 * (laps - 1) % f0);
    const hot = (b) => [b + 3, b + 2, b + 7, b + 6].map((x, k) => Math.round(x + (braking && k < 2 ? 14 : 0) + (straight ? -3 : 4)));
    const tsf = hot(96 + (i % 3) * 3), tco = tsf.map((x) => x - 9 - (i % 2));
    const z = () => [0, 0, 0, 0];
    return {
      gear: v < 1 ? 0 : gb.gear + 1, rpm: v < 1 ? 4500 : Math.round(gb.rpm), fuel: +fuel.toFixed(1), fuel0: f0, flaps: +(fuel / 1.65).toFixed(1),
      emode: i === 4 ? 2 : i === 5 ? 0 : 1, tsf, tco,
      flat: i === 0 ? [0.12, 0, 0, 0] : z(), grn: i === 2 ? [0, 0, 0.3, 0.22] : z(), bls: i === 3 ? [0, 0.2, 0, 0] : z(),
      lock: i === 0 && braking ? 1 : 0, spin: i === 1 && !braking && !straight ? 12 : 0,
      aqua: this.phase === "rain" && i === 6 ? 0.6 : 0, abs: false, tc: true,
    };
  }
  step(dt) {
    this.t += dt;
    const L = this.T.length, sc = this.phase === "sc", moving = !["grid", "break"].includes(this.phase);
    const cars = this.cars.map((c, i) => {
      const p = this.at(c.s);
      const v = moving ? (sc ? Math.min(p.v, 42) : p.v) * c.k : 0;
      const ds = v * dt;
      if (moving) { c.s += ds; if (c.s >= L) { c.s -= L; c.laps++; } }
      const q = this.at(c.s);
      const nx = -Math.sin(q.h), ny = Math.cos(q.h);
      const straight = Math.abs(q.k) < 0.002;
      if (c.bat != null) c.bat = Math.max(0.05, Math.min(1, c.bat + (straight ? -0.012 : 0.009) * dt * 3));
      return Object.assign({}, c, {
        x: q.x + nx * c.lat, y: q.y + ny * c.lat, h: q.h, v,
        thr: straight ? 1 : 0.35, brk: Math.abs(q.k) > 0.01 && v > 50 ? 0.7 : 0, str: Math.max(-1, Math.min(1, q.k * 18)),
        ers: c.bat == null ? 0 : straight ? 120 : -60, deploying: c.bat != null && straight, harvesting: c.bat != null && !straight,
        lt: (this.t % 57.2), s: c.s,
        ...this.v4(c, i, v, straight, Math.abs(q.k) > 0.01 && v > 50),
      });
    });
    const prog = (c) => c.laps * L + c.s;
    const ranked = cars.slice().sort((a, b) => prog(b) - prog(a));
    ranked.forEach((c, i) => {
      c.pos = i + 1;
      if (i === 0) { c.int = null; c.lead = null; c.lapsDown = 0; } else {
        const vv = Math.max(30, c.v || 30), lead = ranked[0];
        c.int = (prog(ranked[i - 1]) - prog(c)) / vv; c.lead = (prog(lead) - prog(c)) / vv; c.lapsDown = Math.floor((prog(lead) - prog(c)) / L);
      }
      c.gap = c.int;
      c.drsOpen = !sc && i > 0 && c.int < 1 && Math.abs(this.at(c.s).k) < 0.002 && c.api === 2;
      c.drs = c.drsOpen ? 100 : 0;
    });
    const lap = ranked[0].laps + 1;
    const out = Object.assign({}, this.base, { t: this.t, now: Date.now() / 1000, cars: ranked, sparks: [], events: [] });
    out.race = Object.assign({}, this.base.race, { lap: Math.min(50, lap) });
    if (this.phase === "sc") out.sc = { on: true, ending: false };
    if (this.phase === "rain") out.weather = { rain: 0.6, wetness: 0.34 };
    if (this.phase === "quali" || this.phase === "grid" || this.phase === "break") {
      out.race.phase = this.phase; out.phase = this.phase === "break" ? "race" : this.phase;
      if (this.phase === "grid") out.race.lights_out_at = Date.now() / 1000 + 25 - (this.t % 30);
      if (this.phase === "quali") out.race.quali_ends_at = Date.now() / 1000 + 600;
      if (this.phase === "break") out.race.next = Object.assign({}, out.race.next, { quali_at: Date.now() / 1000 + 1798 });
    }
    if (this.phase === "results") {
      this.finishedAt ??= out.now;
      out.race.phase = "results";
      out.race.lap = null;
      out.race.results_at = this.finishedAt;
      out.race.results_s = 120;
      out.race.results = { race_id: out.race.race_id, rows: ranked.map(c => ({ car: c.name, owner: c.owner, classified: true })) };
      return out;
    }
    // replay fixture events every few seconds so the banners have something to show
    if (moving && this.t - 1200 > this.evAt && this.events.length) {
      const e = Object.assign({}, this.events[this.evI++ % this.events.length], { id: this.evId++, t: this.t });
      out.events = [e]; this.evAt += 7;
    }
    // team radio: a line from a random car every few seconds (a few at once on the first frame)
    if (moving) {
      this.rdAt ??= this.t - 40; this.rdId ??= 1;
      const out2 = [];
      while (this.t - this.rdAt > 0 && out2.length < 4) {
        const c = ranked[(this.rdId * 7) % ranked.length], [d, k, x, pr] = RADIO_LINES[this.rdId % RADIO_LINES.length];
        out2.push({ id: 100000 + this.rdId++, t: this.t, car: c.id, n: c.name, k, d, x, pr, lap: Math.min(50, lap) });
        this.rdAt += 9;
      }
      if (out2.length) out.radio = out2;
    }
    out._fullTick = Math.floor(this.t) !== this.full; this.full = Math.floor(this.t);
    return out;
  }
}

// [side, kind, text, priority] for the fixture team radio
const RADIO_LINES = [
  ["d", "tyres_gone", "Tyres are gone, box this lap?", 1], ["p", "box", "Box, box, box. Hard tyres ready.", 1],
  ["d", "puncture", "Puncture, puncture! Front left!", 2], ["p", "ack_dmg", "Copy, we'll check the data.", 1],
  ["d", "hold", "He's holding me up!", 0], ["p", "push", "Push now, gap to WILL 2 is 1.2.", 0],
  ["d", "wing_lost", "I've lost the front wing!", 2], ["p", "engine_hot_p", "Engine temps high, lift and coast.", 1],
  ["b", "bot", "Going for the undercut, tyres feel ok", 1], ["p", "yellow", "Yellow flag, sector 2.", 2],
  ["d", "feels_ok", "Car feels fine.", 0], ["p", "drs", "DRS enabled.", 0],
  ["d", "overtook", "Got him! Nice, I'm through.", 0], ["p", "good_stop", "Good stop, 2.4 seconds.", 1],
];
