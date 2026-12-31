// The playout queue between the network and the page. Frames wait here and are shown a few seconds behind live, like a
// sports broadcast, so late, bursty or missing ones no longer reach the picture: playback just goes on.
//
// Every frame gets a place on the server's own time line (m, wall seconds): moving frames by the race clock t, frames
// of a stopped clock (breaks, a paused race) by the server's wall clock. Playback walks along that line at real speed:
//   behind target     up to 6% slower, so the buffer grows without anyone waiting for it when the page opens
//   ahead of target   up to 4% faster, so it shrinks again after a bad spell
//   empty             the picture holds, refills and goes on from the same place
// It only ever jumps when there is nothing to play in between: the feed was off (a background tab, an idle pause), or
// playback fell so far behind that catching up would take minutes.
export const RACE_DELAY = { min: 6, max: 15 };
export const PRACTICE_DELAY = { min: 1, max: 6 };   // a player watching their own bot wants to see what it does now
export const PAGE_DELAY = { min: 2, max: 6 };       // pages without cars on track (schedule, markets): as live as 1 frame/s allows
export const SLOWEST = 0.94, FASTEST = 1.04;
const BRIDGE = 6;       // s: a longer hole in the data is cut, a shorter one is driven through (store.js interpCars)
const LOST = 5;         // s past the maximum delay: jump back to the target
const EDGE_WINDOW = 30; // s of arrivals that tell where live is
const FORGET = 0.01;    // s per second: how slowly a bad spell is forgotten

const phaseOf = (s) => s.race?.phase || s.phase || "race";
/** Can the cars be driven from frame a to frame b? Not into a garage, a new grid or a different circuit. */
const continues = (a, b) => a.track_id === b.track_id && b.t >= a.t && phaseOf(a) === phaseOf(b) && a.race?.race_id === b.race?.race_id;

export class Playout {
  constructor({ min, max } = RACE_DELAY) {
    this.min = min; this.max = max;
    this.q = [];                 // {f, m, t, seg, run, cut, k}: shown frames of the last seconds, then the ones to come
    this.i = -1;                 // the newest shown one
    this.snaps = [];             // the frames of the session on screen, for interpCars
    this.m0 = this.at0 = this.low = 0;      // playback was at m0 at local time at0 (s)...
    this.rate = 0;               // ...and moves this fast; 0 = holding
    this.edges = [];             // [arrival, m - arrival] of the last EDGE_WINDOW s
    this.edge = 0; this.worst = 0; this.step = 0.2; this.sim = 1; this.dryAt = null; this.k = null; this.strict = 0;
  }

  /** A decoded frame; `at` = when it arrived, `now` = the time now (s, performance clock). */
  push(f, at, now = at) {
    const p = this.q.at(-1), speed = f.speed ?? 1;
    this.settle(now);
    // a server that can't keep up says so (rate < speed): the race really runs slower then
    const run = f.rate > 0 && f.rate < 0.97 * speed ? f.rate : speed;
    this.sim = Math.abs(run - this.sim) > 0.3 * run ? run : this.sim + (run - this.sim) * 0.05;
    const e = { f, t: f.t, at, m: 0, seg: 0, run: (p?.run ?? 0) + (p && f.t < p.t ? 1 : 0), cut: false };
    const fresh = f.now != null && f.now !== this.clock?.now;
    let timed = true;
    if (p) {
      const dt = f.t - p.t, same = continues(p.f, f);
      let dm;
      if (dt > 0 && !f.paused && this.sim > 0) dm = dt / this.sim;
      else if (fresh && this.clock) dm = Math.max(0, this.clock.m + f.now - this.clock.now - p.m);
      else { dm = f.now == null ? Math.max(0, at - p.at) : 0; timed = false; }
      e.m = p.m + dm;
      e.seg = p.seg + (same ? 0 : 1);
      e.cut = dm > BRIDGE;
      if (e.cut) { e.seg = p.seg + 1; this.edges.length = 0; this.step = 0.2; }
      else if (same && dm > 0) this.step += (Math.min(2, dm) - this.step) * 0.2;
    }
    if (fresh) {
      // the wall clock belongs to the state (f.st), which is up to a second older than these positions
      const m = e.m - (f.st != null && !f.paused && f.t >= f.st ? (f.t - f.st) / this.sim : 0);
      this.clock = { now: f.now, m };
      e.k = f.now - m;
    }
    if (timed) {   // where live is: the least delayed arrivals of the last half minute
      this.edges.push([at, e.m - at]);
      while (this.edges[0][0] < at - EDGE_WINDOW) this.edges.shift();
      this.edge = -Infinity;
      for (const x of this.edges) if (x[1] > this.edge) this.edge = x[1];
      this.worst = Math.max(this.worst - FORGET * Math.max(0, at - (this.lastAt ?? at)), this.edge - (e.m - at));
      this.lastAt = at;
    }
    this.q.push(e);
    this.dirty = true;
    if (!p) this.seek(e.m, now);
  }

  /** Playback stops at the end of the queue: what arrives after that is played from there, not skipped. */
  settle(now) {
    if (!this.q.length) return;
    const m = this.media(now);
    if (this.rate && m >= this.q.at(-1).m) { this.dryAt = Math.min(now, this.at0 + (m - this.m0) / this.rate); this.rate = 0; }
    this.m0 = m; this.at0 = Math.max(this.at0, now);
  }

  /** The events of a state made at race time `t` go with the frame that shows their moment. -> those no waiting frame covers */
  attach(items, key, t) {
    const last = this.q.at(-1);
    if (!last) return items;
    const restarted = t < last.t - 1;   // the race clock started over: the frames of the new session are still to come
    return items.filter((x) => {
      const old = x.t > t + 0.1;        // ...and this event is from before that
      const e = x.t != null && this.q.find((y, j) => j > this.i && y.t >= x.t && y.run === last.run - (old && !restarted ? 1 : 0));
      if (!e || (restarted && !old)) return true;
      (e.f[key] ??= []).push(x);
      return false;
    });
  }

  get target() { return Math.max(this.min, Math.min(this.max, this.worst * 1.25 + 0.75)); }
  /** Seconds behind live. */
  delay(now) { return Math.max(0, now + this.edge - this.media(now)); }
  /** Seconds of playback left in the queue. */
  depth(now) { return this.q.length ? this.q.at(-1).m - this.media(now) : 0; }
  /** The playback position at `now` (s) on the server's time line. */
  media(now) {
    // An animation frame's own time can be a little before the last advance(): that is a moment ago, not the same
    // moment again (which made fast cars hesitate and skip). Never before the point playback last started from.
    const end = this.q.length ? this.q.at(-1).m : this.m0;
    return Math.max(this.low, Math.min(this.m0 + (now - this.at0) * this.rate, Math.max(end, this.m0)));
  }
  /** The race time on screen at `now`. */
  time(now) {
    const q = this.q, m = this.media(now);
    let i = Math.max(0, this.i);
    if (!q.length) return 0;
    while (i + 1 < q.length && q[i + 1].m <= m && q[i + 1].seg === q[i].seg) i++;
    while (i > 0 && q[i].m > m && q[i - 1].seg === q[i].seg) i--;
    const a = q[i], b = q[i + 1];
    if (!b || b.seg !== a.seg || b.m <= a.m) return a.t;
    return a.t + (b.t - a.t) * Math.max(0, Math.min(1, (m - a.m) / (b.m - a.m)));
  }
  /** The server's wall clock at the moment on screen (countdowns, start lights, the lap of honour), or null. */
  serverNow(now) { return this.k == null ? null : this.media(now) + this.k; }

  seek(m, now) { this.m0 = this.low = m; this.at0 = now; this.rate = 0; this.started = false; this.dryAt = null; }

  /** Move playback on to `now` (s). -> {due: the frames to show, cut: playback jumped} */
  advance(now) {
    const q = this.q;
    if (!q.length) return { due: [], cut: false };
    this.settle(now);
    let cut = false, last = q.at(-1), m = this.media(now);
    // Data that was never received (or belongs to a time nobody watched) can't be played: go to where it starts again.
    for (let j = q.length - 1; j > this.i && this.i >= 0; j--) {
      if (q[j].cut && m >= q[j - 1].m) { m = q[j].m; this.seek(m, now); cut = true; break; }
    }
    // Hopelessly behind: wait for the backlog to arrive, then go on from the normal delay.
    const behind = now + this.edge - m;
    if (!cut && behind > (now < this.strict ? this.target + 1.5 : this.max + LOST) && last.m > m) {
      const to = now + this.edge - this.target;
      if (last.m < to && now - (this.lostAt ??= now) < 2) { this.seek(m, now); return { due: [], cut: false, waiting: true }; }
      m = Math.min(to, last.m); this.seek(m, now); cut = true;
    }
    this.lostAt = null;

    const due = [];
    while (this.i + 1 < q.length && (q[this.i + 1].m <= m || this.i < 0)) {
      const e = q[++this.i];
      if (e.k != null) this.k = this.k == null || Math.abs(e.k - this.k) > 1 ? e.k : this.k + (e.k - this.k) * 0.1;
      due.push(e.f);
    }
    while (this.i > 2 && (q[1].m < m - 2 || q[1].seg !== q[this.i].seg)) { q.shift(); this.i--; }

    // speed: hold when empty, otherwise lean towards the target delay
    const depth = last.m - m;
    let rate = this.rate;
    if (depth <= 0) { if (rate || this.dryAt == null) this.dryAt = now; rate = 0; }
    else if (rate || depth >= (this.started ? Math.max(1, 2 * this.step) : 2 * this.step) - 0.01) {
      const err = now + this.edge - m - this.target;
      rate = 1 + Math.max(SLOWEST - 1, Math.min(FASTEST - 1, err * 0.05));
      if (!this.rate) this.low = m;
      this.dryAt = null; this.started = true;
    }
    this.m0 = m; this.at0 = now; this.rate = rate;
    if (due.length || cut || this.dirty) this.collect(m);
    this.dirty = false;
    return { due, cut };
  }

  /** The session on screen, one frame per moment: a stopped clock repeats its t while cars are moved to their boxes. */
  collect(m) {
    const seg = this.q[Math.max(0, this.i)].seg, out = [];
    let t = null;
    for (const e of this.q) {
      if (e.seg !== seg) continue;
      if (e.t !== t) out.push(e.f);
      else if (e.m <= m) out[out.length - 1] = e.f;
      t = e.t;
    }
    this.snaps = out;
  }

  /** The tab is on screen again: nobody saw the time in between, so go straight to the normal delay. -> did it jump? */
  rejoin(now) {
    if (this.i < 0) return false;
    this.settle(now);
    this.strict = now + 3;   // what still has to arrive (a frozen tab) is judged by the same rule
    const last = this.q.at(-1).m, to = Math.min(now + this.edge - this.target, last);
    if (to <= this.media(now) + 1.5) return false;
    this.seek(to, now);
    return true;
  }
  /** How long the picture has been holding for lack of data (s). */
  dry(now) { return this.dryAt == null ? 0 : now - this.dryAt; }
}
