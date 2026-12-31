// A race server, a bad network and a browser tab on one fake clock, around the real net.js, store.js and gaps.js.
// tests/unit/test_smooth_feed.py runs the scenarios below:  node live_feed.mjs <static/js folder> <track.json> <scenario>
import assert from "node:assert/strict";
import fs from "node:fs";
import { TransformStream } from "node:stream/web";
import { pathToFileURL } from "node:url";

const [, , JS, TRACK, scenario] = process.argv;
const track = JSON.parse(fs.readFileSync(TRACK)), L = track.length;
const settle = setImmediate, EPOCH = 1.8e9;

// ---------------------------------------------------------------- the clock and the browser around the modules
let now = 1000;   // ms
const timers = new Map(); let timerId = 0;
const add = (fn, ms, every) => { timers.set(++timerId, { fn, at: now + (ms || 0), every }); return timerId; };
const listeners = {};
const stage = { away: false, classList: { toggle(name, on) { if (name === "is-away") stage.away = !!on; } } };
Object.assign(globalThis, {
  window: globalThis, location: { origin: "http://localhost", search: "" },
  addEventListener() {}, WebSocket: class { constructor(url) { this.url = url; this.readyState = 0; this.sent = []; net.open(this); }
    send(m) { this.sent.push(m); net.heard(this, m); } close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); } },
  DecompressionStream: class extends TransformStream { constructor() { super(); } },   // the states are sent uncompressed
  fetch: async () => ({ ok: true, json: async () => track }),
  setTimeout: (fn, ms) => add(fn, ms), setInterval: (fn, ms) => add(fn, ms, ms), clearTimeout: (id) => timers.delete(id), clearInterval: (id) => timers.delete(id),
});
globalThis.document = { hidden: false, body: { classList: { contains: () => false } }, getElementById: (id) => (id === "stage" ? stage : null),
  addEventListener: (type, fn) => (listeners[type] ??= []).push(fn) };
Object.defineProperty(globalThis, "performance", { value: { now: () => now }, configurable: true });
Date.now = () => EPOCH * 1000 + now;

// ---------------------------------------------------------------- the race: every car drives the same lap, some seconds apart
const n = track.s.length, speedAt = Array.from({ length: n }, (_, i) => Math.max(18, Math.min(85, Math.sqrt(30 / Math.max(1e-4, Math.abs(track.curvature[i]))))));
for (let k = 0; k < 2 * n; k++) { const i = k % n, j = (i + 1) % n; speedAt[j] = Math.min(speedAt[j], speedAt[i] + 0.7); }        // it can't
for (let k = 2 * n; k > 0; k--) { const i = k % n, j = (k - 1) % n; speedAt[j] = Math.min(speedAt[j], speedAt[i] + 1.6); }        // jump
const lapT = [0];
for (let i = 0; i < n; i++) lapT.push(lapT[i] + (L / n) / ((speedAt[i] + speedAt[(i + 1) % n]) / 2));
const LAP = lapT[n];
const driven = (t) => {   // metres after t seconds of driving, and the speed there
  const lap = Math.floor(t / LAP), r = t - lap * LAP;
  let i = 0, j = n; while (j - i > 1) { const m = (i + j) >> 1; if (lapT[m] > r) j = m; else i = m; }
  const u = (r - lapT[i]) / (lapT[i + 1] - lapT[i]);
  return { p: lap * L + (i + u) * L / n, v: speedAt[i] + (speedAt[(i + 1) % n] - speedAt[i]) * u };
};
const point = (p, lat) => {
  const at = (((p % L) + L) % L) / L * n, i = Math.floor(at) % n, j = (i + 1) % n, f = at - Math.floor(at), h = track.heading[i];
  const c = track.centerline;
  return { x: c[i][0] + (c[j][0] - c[i][0]) * f - Math.sin(h) * lat, y: c[i][1] + (c[j][1] - c[i][1]) * f + Math.cos(h) * lat, h: ((h % 6.283185) + 6.283185) % 6.283185 };
};
const PIT = track.pit, U = 550;
const world = {
  t0: 100, start: 0, speed: 1, stopped: false, race: "one", behind: [0, 0.8, 2.3, 9.4, 14.05, 14.45, LAP + 5], stop: null, events: [], ev: 0, extra: {},
  /** race time at wall time `wall` (s) */
  t(wall) { return this.t0 + (this.stopped ? 0 : (wall - this.start) * this.speed); },
  car(i, t) {
    const drive = t - this.behind[i] + 40, st = this.stop;
    if (st && st.car === i) {   // in the pit lane at 22 m/s, `box` m in it stands for `secs`
      const enter = st.lap * LAP + lapT[Math.floor(PIT.entry_s / L * n)], since = drive - enter, toBox = st.box / 22;
      const whole = PIT.length / 22 + st.secs;
      if (since >= 0 && since < whole) {
        const u = since < toBox ? since * 22 : since < toBox + st.secs ? st.box : (since - st.secs) * 22;
        const owed = Math.max(0, (st.pen || 0) - Math.max(0, since - toBox));   // served first, standing in the box
        const p = st.lap * L + PIT.entry_s + u, state = since < toBox ? "pit_in" : since < toBox + st.secs ? "boxed" : "pit_out";
        return { ...point(p, PIT.lane_offset), v: state === "boxed" ? 0 : 22, laps: st.lap + (u >= U ? 1 : 0), s: p % L, st: state, pen: owed, psv: state === "boxed" ? owed : 0,
          p: st.lap * L + (u < U ? PIT.entry_s + (L - PIT.entry_s) * u / U : L + PIT.exit_s * (u - U) / (PIT.length - U)) };
      }
      if (since >= whole) {
        const back = (st.lap + 1) * LAP + lapT[Math.floor(PIT.exit_s / L * n)], d = driven(back + since - whole);
        return { ...point(d.p, 0), v: d.v, laps: Math.floor(d.p / L), s: d.p % L, st: "track", p: d.p };
      }
    }
    const d = driven(drive), before = st && st.car === i && st.pen && drive < (st.lap + 1) * LAP;
    return { ...point(d.p, (i % 3 - 1) * 1.5), v: d.v, laps: Math.floor(d.p / L), s: d.p % L, st: "track", p: d.p, pen: before ? st.pen : 0 };
  },
  /** seconds since `ahead` was where car i is now */
  gap(i, ahead, t) {
    const p = this.car(i, t).p;
    let a = 0, b = LAP * 1.5;
    while (b - a > 1e-4) { const m = (a + b) / 2; if (this.car(ahead, t - m).p > p) a = m; else b = m; }
    return a;
  },
  order(t) { return this.behind.map((_, i) => ({ i, c: this.car(i, t) })).sort((a, b) => b.c.p - a.c.p); },
  state(wall, lastEv) {
    const t = this.t(wall), order = this.order(t);
    return { t, now: EPOCH + wall, speed: this.speed, rate: this.speed, paused: false, track_id: this.track, race: { race_id: this.race, phase: this.phase || "race" }, ev: this.ev,
      events: this.events.filter((e) => e.id > lastEv).slice(-30), ...this.extra,
      cars: order.map(({ i, c }, k) => ({ id: i + 1, name: `team${i}#1`, pos: k + 1, laps: c.laps, s: c.s, st: c.st, pen: +(c.pen || 0).toFixed(2), psv: +(c.psv || 0).toFixed(2), color: "#fff", liv: "L" + i,
        int: k ? this.gap(i, order[k - 1].i, t) : null, lead: k ? this.gap(i, order[0].i, t) : 0 })) };
  },
  positions(wall) {
    const t = this.t(wall), order = this.order(t), d = new DataView(new ArrayBuffer(11 + 22 * order.length + 5));
    d.setUint8(0, 3); d.setFloat64(1, t, true); d.setUint16(9, order.length, true);
    order.forEach(({ i, c }, k) => {
      const o = 11 + 22 * k;
      d.setUint32(o, i + 1, true); d.setFloat32(o + 4, c.x, true); d.setFloat32(o + 8, c.y, true); d.setUint16(o + 12, Math.floor(c.h / 6.283186 * 65536), true);
      d.setInt16(o + 14, Math.round(c.v * 100), true); d.setUint8(o + 21, (c.st === "track" ? 0 : 8) | (c.pen > 0 ? 32 : 0) | (c.psv > 0 ? 64 : 0));
    });
    return d.buffer;
  },
  say(wall, text) { this.events.push({ id: ++this.ev, t: this.t(wall), kind: "info", text }); },
};
world.track = track.id || "classic";

// ---------------------------------------------------------------- the network: `late(wall)` = extra seconds for what is sent then
const net = {
  late: () => 0, lost: () => false, up: true, socks: [], bytes: [],
  open(ws) {
    if (!this.up) return add(() => { ws.readyState = 3; ws.onclose?.(); }, 50);
    add(() => { ws.readyState = 1; ws.onopen?.(); this.socks.push(Object.assign(ws, { last: 0, ev: Math.max(0, world.ev - 30), fast: now, slow: now, plan: this.plan(new URL(ws.url).searchParams) })); }, 40);
  },
  plan: (q) => ({ view: q.get("view"), dt: q.get("view") === "none" ? 1 : q.get("q") === "low" ? 0.5 : 0.2, slow: q.get("q") === "low" ? 2 : 1 }),
  heard(ws, m) { const p = JSON.parse(m); if (p.view) { ws.plan = this.plan(new Map(Object.entries(p))); ws.slow = Math.min(ws.slow, now + 500); ws.fast = Math.min(ws.fast, now + ws.plan.dt * 1000); } },
  send(ws, data) {
    if (this.lost(now / 1000)) return;
    ws.last = Math.max(ws.last, now + 40 + this.late(now / 1000) * 1000);   // in order, like TCP
    this.bytes.push([now, data.byteLength]);
    add(() => { if (ws.readyState === 1) ws.onmessage({ data }); }, ws.last - now);
  },
  tick() {
    for (const ws of this.socks) {
      if (ws.readyState !== 1) continue;
      if (now >= ws.slow) {
        const s = world.state(now / 1000, ws.ev); ws.ev = world.ev; ws.slow = now + ws.plan.slow * 1000;
        if (ws.plan.view !== "3d") for (const c of s.cars) delete c.liv;
        this.send(ws, new TextEncoder().encode("\x04" + JSON.stringify(s) + "\n").buffer);
      }
      if (now >= ws.fast) { ws.fast += ws.plan.dt * 1000; this.send(ws, world.positions(now / 1000)); }
    }
  },
};

// ---------------------------------------------------------------- run
const url = (f) => pathToFileURL(JS + "/" + f).href;
const store = await import(url("store.js")), live = await import(url("net.js"));
const gaps = await import(url("gaps.js")).catch(() => null);   // (not there before the change)
const { S, on, interpCars, renderTime } = store;
const seen = { events: [], news: [], cuts: 0, sessions: 0, live: [] };
on("events", (list) => list.forEach((e) => { seen.events.push(e.id); if (!e.old) seen.news.push([e.id, now / 1000]); }));
on("cut", () => seen.cuts++); on("session", () => seen.sessions++);

const drawn = [];   // one entry per picture: {wall, rt, away, cars: [{id, x, y, v}]}
const measure = { gaps: null };
let asleep = false;   // the browser froze the hidden tab: nothing runs, what arrives waits
/** Advance the clock; a visible tab draws 50 pictures/s, a hidden one draws none and runs its timers once a second. */
async function run(secs, each) {
  for (const end = now + secs * 1000; now < end - 1e-6;) {
    now += 10;
    net.tick();
    let fired = false;
    for (const [id, t] of [...timers]) {
      if (asleep || now < t.at || !timers.has(id) || (document.hidden && t.every && now % 1000)) continue;
      if (t.every) t.at = now + t.every; else timers.delete(id);
      t.fn(); fired = true;
    }
    if (fired) await new Promise(settle);
    if (!document.hidden && now % 20 === 0) draw();
    each?.(now / 1000);
  }
}
function draw() {
  // like an animation frame, whose own time is up to a picture old when its code gets to run
  const rt = renderTime(now - (drawn.length % 3) * 0.005 * 1000), cars = interpCars(rt);
  drawn.push({ wall: now / 1000 - (drawn.length % 3) * 0.005, rt, away: stage.away, latest: S.latest?.t, cars: cars.map((c) => ({ id: c.id, x: c.x, y: c.y, v: c.v })) });
}
function hide(on) { document.hidden = on; for (const fn of listeners.visibilitychange || []) fn(); if (!on) draw(); }

/** How the pictures from `a` to `b` (wall s) moved: playback speed, steps backwards, the longest step against what the car drives. */
function motion(a = 0, b = Infinity) {
  const out = { slowest: Infinity, fastest: 0, back: 0, far: 0, frozen: 0, blank: 0, off: 0, pictures: 0 };
  let hold = 0;
  for (let i = 1; i < drawn.length; i++) {
    const p = drawn[i - 1], q = drawn[i], dt = q.wall - p.wall;
    if (q.wall < a || q.wall > b || p.wall < a || !p.cars.length) continue;
    out.pictures++;
    if (!q.cars.length) { out.blank++; continue; }
    const rate = (q.rt - p.rt) / dt;
    if (rate < 0.01) hold += dt; else { hold = 0; out.slowest = Math.min(out.slowest, rate); }
    out.fastest = Math.max(out.fastest, rate); out.frozen = Math.max(out.frozen, hold);
    for (const c of q.cars) {
      const o = p.cars.find((x) => x.id === c.id); if (!o) continue;
      const truth = world.car(c.id - 1, q.rt), step = Math.hypot(c.x - o.x, c.y - o.y), dir = Math.cos(truth.h) * (c.x - o.x) + Math.sin(truth.h) * (c.y - o.y);
      if (dir < -0.02) out.back = Math.max(out.back, -dir);
      if (step > 0.05) out.far = Math.max(out.far, step / (Math.max(truth.v, 15) * dt));
      out.off = Math.max(out.off, Math.hypot(c.x - truth.x, c.y - truth.y));
    }
  }
  return out;
}
const rnd = ((s) => () => ((s = (s * 16807) % 2147483647) / 2147483647))(7);
const behind = () => (world.t(now / 1000) - renderTime(now));
const smooth = (m, what) => {
  assert.ok(m.pictures > 100, what);
  assert.equal(m.blank, 0, what + ": empty track");
  assert.ok(m.back < 0.05, `${what}: a car went ${m.back} m backwards`);
  assert.ok(m.slowest > 0.9 && m.fastest < 1.06, `${what}: playback speed ${m.slowest}..${m.fastest}`);
  assert.ok(m.far < 1.35, `${what}: a step ${m.far} times what the car drives`);
  assert.ok(m.frozen < 0.03, `${what}: the picture stood still for ${m.frozen} s`);
};
world.start = now / 1000;
live.want(); live.setView("3d");
await live.start();
await new Promise(settle);

const scenarios = {
  /** 0-0.35 s of jitter all the time and stalls of 1-4 s with everything arriving at once after them */
  async jitter() {
    await run(1);
    assert.ok(S.latest && drawn.at(-1).cars.length === 7, "the cars are there within a second");
    await run(100);
    const stalls = [[110, 2], [125, 4], [140, 1], [141.5, 3], [160, 4]];
    net.late = (w) => rnd() * 0.35 + Math.max(0, ...stalls.map(([a, len]) => (w >= a && w < a + len ? a + len - w : 0)));
    await run(70);
    const m = motion(6, now / 1000);
    console.log(JSON.stringify(m), "behind", behind().toFixed(2));
    smooth(m, "jitter and stalls");
    assert.ok(m.off < 1.5, `a car was drawn ${m.off} m from its place at that moment`);
    assert.ok(behind() > 5 && behind() < 15);
  },
  /** frames lost on the way: the cars drive through the hole along the road */
  async missing() {
    await run(100);
    net.lost = (w) => (w > 105 && w < 107.4) || (w > 112 && w < 113.2) || rnd() < 0.1 && w > 104 && w < 104.8;
    await run(30);
    const m = motion(6, now / 1000);
    console.log(JSON.stringify(m));
    smooth(m, "missing frames");
    assert.ok(m.off < 25, "still on the road");
  },
  /** a stall longer than the buffer: hold, refill, go on from there; then the next one that long is covered */
  async dry() {
    await run(110);
    net.late = (w) => (w >= 112 && w < 122 ? 122 - w : 0);
    const from = renderTime(now); let last = from, worst = 0;
    await run(30, () => { const t = renderTime(now); worst = Math.max(worst, t - last); assert.ok(t >= last - 1e-9); last = t; });
    assert.ok(worst < 0.012, "nothing skipped after the hold: " + worst);
    let m = motion(111, now / 1000);
    console.log(JSON.stringify(m), "behind", behind().toFixed(2));
    assert.ok(m.frozen > 3 && m.frozen < 6.5, "held " + m.frozen);
    assert.ok(m.fastest < 1.06 && m.back < 0.05 && m.far < 1.35);
    assert.ok(behind() > 8 && behind() <= 15.5);
    net.late = (w) => (w >= 150 && w < 159 ? 159 - w : 0);
    await run(35);
    m = motion(142, now / 1000);
    smooth(m, "the second stall");
    net.late = () => 0;
    const then = behind();
    await run(300);
    assert.ok(behind() < then - 1.5, "shrinks again, slowly: " + then + " -> " + behind());
    smooth(motion(now / 1000 - 300, now / 1000), "while shrinking");
  },
  /** the connection drops for 3 s (a deploy): the buffer covers it, no event is announced twice */
  async reconnect() {
    await run(100);
    world.say(now / 1000, "before"); await run(3);
    for (const ws of net.socks) ws.close();
    net.up = false; await run(1); net.up = true;
    world.say(now / 1000, "during");
    await run(2);
    assert.equal(live.feedStale(), false, "the picture still plays");
    await run(20);
    smooth(motion(90, now / 1000), "reconnect");
    assert.deepEqual(seen.events, [1, 2]);
    assert.equal(seen.cuts, 0);
    net.up = false; for (const ws of net.socks) ws.close();
    await run(7); assert.equal(live.feedStale(), false);
    await run(6); assert.equal(live.feedStale(), true, "nothing left to play");
  },
  /** a new race: the old one plays to its end, the clock on screen follows, and nothing drives from one to the other */
  async session() {
    await run(100);
    world.say(now / 1000, "chequered flag");
    await run(0.5);
    const before = world.t(now / 1000), flipped = now / 1000;
    Object.assign(world, { t0: 0, start: now / 1000, race: "two" });
    let at = 0, last = 0;
    await run(20, () => { if (!at) { if (S.latest.race.race_id === "two") at = now / 1000; else last = S.latest.t; } });
    console.log("old race played to", last, "of", before, "the new one shown", at - flipped, "s later");
    assert.ok(before - last < 0.5, "the end of the old race is shown");
    assert.ok(at - flipped > 4.5 && at - flipped < 8, "...and then the new one, " + (at - flipped));
    assert.equal(seen.sessions, 1);
    assert.ok(Math.abs((store.serverNow() - EPOCH) - (now / 1000 - behind())) < 0.4, "the clock belongs to the picture");
    assert.ok(seen.news[0][1] > flipped + 4, "the flag waits for its moment");
    const i = drawn.findIndex((d) => d.latest < 50), a = drawn[i - 1], b = drawn[i + 1];
    assert.ok(a.rt > 190 && b.rt < 1, "one clean cut between them");
  },
  /** practice stays close to live */
  async practice() {
    S.feed = "/practice"; S.playout = null;
    await run(90);
    console.log("behind", behind());
    assert.ok(behind() > 0.5 && behind() < 1.4, "behind " + behind());
    smooth(motion(4, now / 1000), "practice");
  },
};
Object.assign(scenarios, {
  /** a phone froze the tab in the background and hands over two minutes of messages at once */
  async frozen() {
    await run(110);
    hide(true); await run(10); asleep = true; await run(120); asleep = false;
    const back = now / 1000;
    hide(false);
    await run(20);
    const shown = drawn.filter((d) => d.wall >= back && !d.away);
    console.log("covered for", (shown[0].wall - back).toFixed(2), "s, then", (world.t(shown[0].wall) - shown[0].rt).toFixed(2), "s behind");
    assert.ok(shown[0].wall - back < 0.6 && shown.every((d) => world.t(d.wall) - d.rt < 9));
    smooth(motion(shown[0].wall + 0.01, now / 1000), "after a frozen tab");
  },
  /** the first seconds of a visit: the cars drive at once, a little slower than live */
  async opening() {
    await run(40);
    const m = motion(1.1 + drawn[0].wall, now / 1000);
    console.log(JSON.stringify(m), "behind after 40 s", behind().toFixed(2));
    smooth(m, "the first seconds");
    assert.ok(behind() > 2);
  },
  async low() {
    store.S.quality = "low";
    await run(100);
    net.late = () => rnd() * 1.5;
    await run(60);
    const m = motion(8, now / 1000);
    console.log(JSON.stringify(m), "behind", behind().toFixed(2));
    smooth(m, "Low quality");
  },
  /** a server running the race 15 times faster than real time */
  async sped() {
    world.speed = 15;
    await run(120);
    const m = motion(8, now / 1000);
    console.log(JSON.stringify(m), "behind", (behind() / 15).toFixed(2));
    assert.ok(m.slowest > 0.9 * 15 && m.fastest < 1.06 * 15 && m.back < 0.05 && m.blank === 0);
  },
  /** a break: the race clock stands still, the wall clock and the state go on */
  async idle() {
    world.stopped = true; world.phase = "break";
    await run(60);
    let last = store.serverNow(), slow = 9, fast = 0, w = now;
    await run(20, () => { if (now - w < 500) return; const v = (store.serverNow() - last) / 0.5; slow = Math.min(slow, v); fast = Math.max(fast, v); last = store.serverNow(); w = now; });
    console.log("clock speed", slow.toFixed(3), fast.toFixed(3), "behind", (EPOCH + now / 1000 - store.serverNow()).toFixed(2));
    assert.ok(slow > 0.9 && fast < 1.1);
    world.extra.note = "new"; const at = now;
    let heard = 0;
    await run(12, () => { if (!heard && S.latest.note === "new") heard = now - at; });
    assert.ok(heard > 1500 && heard < 8500, "shown after " + heard + " ms");
    assert.equal(live.feedStale(), false);
  },
  /** no sockets: whole states, polled */
  async polling() {
    await run(0.2);
    net.up = false;
    globalThis.fetch = async () => ({ ok: true, text: async () => { const w = now / 1000, s = world.state(w, 0), t = world.t(w); for (const c of s.cars) Object.assign(c, world.car(c.id - 1, t)); return JSON.stringify(s); }, json: async () => track });
    for (const ws of net.socks) ws.close();
    globalThis.WebSocket = class { constructor() { throw new Error("refused"); } };
    await run(100);
    const m = motion(10, now / 1000);
    console.log(S.conn, JSON.stringify(m), "behind", behind().toFixed(2));
    assert.equal(S.conn, "polling");
    smooth(m, "polling");
  },
});
for (const secs of [5, 60, 600]) {
  /** the tab goes to the background and comes back */
  scenarios["hidden" + secs] = async () => {
    await run(110);
    world.say(now / 1000, "seen"); await run(12);
    const heard = seen.news.length, left = now / 1000;
    hide(true);
    await run(secs / 2); world.say(now / 1000, "missed"); world.say(now / 1000, "missed too"); await run(secs / 2);
    const cuts = seen.cuts, sent = net.bytes.filter(([w]) => w / 1000 > left).reduce((a, [, b]) => a + b, 0);
    const back = now / 1000;
    hide(false);
    const first = drawn.at(-1);
    await run(15);
    console.log("away", secs, "s; first picture", first.away ? "covered" : (world.t(first.wall) - first.rt).toFixed(2) + " s behind", "; bytes/s while away", Math.round(sent / secs));
    // every picture not covered shows the cars where they were a few seconds ago, not where they were left
    for (const d of drawn) if (d.wall >= back && !d.away) {
      assert.ok(world.t(d.wall) - d.rt < 9, `${(world.t(d.wall) - d.rt).toFixed(1)} s behind, ${(d.wall - back).toFixed(2)} s after coming back`);
      for (const c of d.cars) { const at = world.car(c.id - 1, d.rt); assert.ok(Math.hypot(c.x - at.x, c.y - at.y) < 12, "off the track"); }
      assert.equal(d.cars.length, 7);
    }
    const shown = drawn.findIndex((d) => d.wall >= back && !d.away);
    assert.ok(drawn[shown].wall - back < 0.6, "covered for " + (drawn[shown].wall - back));
    const m = motion(drawn[shown].wall + 0.01, now / 1000);
    console.log(JSON.stringify(m));
    assert.ok(m.fastest < 1.06 && m.back < 0.05 && m.far < 1.35, "no fast-forward: " + JSON.stringify(m));
    if (secs > 5) assert.equal(seen.news.length, heard, "nothing that was missed is announced");
    assert.ok(!document.hidden && (seen.cuts > cuts), "cameras are told");
    assert.equal(S.latest.cars[0].liv != null, true, "the livery is there");
    if (secs === 600) assert.ok(net.socks.length === 2 && net.bytes.every(([w]) => w / 1000 < left + 330 || w / 1000 >= back), "the feed is closed after 5 minutes");
  };
}
/** the +X, against the race's real gaps */
async function gapsAgainst(secs, check, before = 110) {
  await run(before);
  const rows = [], seenText = new Map();
  let next = now;
  await run(secs, () => {
    if (now < next) return; next += 100;
    const t = renderTime(now), order = world.order(t);
    for (const c of S.latest.cars) {
      if (c.pos === 1) continue;
      const k = order.findIndex((x) => x.i === c.id - 1);
      for (const key of ["int", "lead"]) {
        const shown = gaps ? gaps.liveGap(c, key) : c[key];
        const a = S.latest.cars.find((x) => x.pos === (key === "lead" ? 1 : c.pos - 1));
        rows.push({ wall: now / 1000, key, id: c.id, ahead: a.id, shown, real: world.gap(c.id - 1, a.id - 1, t), st: c.st, inPit: c.inPit, aheadPit: a.inPit, down: c.lapsDown, same: order[k].i === c.id - 1 });
      }
    }
  });
  check(rows);
}
const worst = (rows) => rows.reduce((m, r) => Math.max(m, r.shown == null ? 99 : Math.abs(r.shown - r.real)), 0);
scenarios.gaps = () => {
  world.behind = [0, 0.8, 2.3, 9.4, 14.05, 14.45, LAP + 5];
  // two cars close up and drop back, 0.1 s a second: a number that comes once a second is always behind
  world.car = ((car) => function (i, t) { const g = this.behind[i]; if (i === 2) this.behind[2] = 2.3 + Math.sin(t / 5) * 0.6; const c = car.call(this, i, t); this.behind[i] = g; return c; })(world.car);
  return gapsAgainst(60, (rows) => {
    const moving = rows.filter((r) => r.id === 3 && r.key === "int");
    let changes = 0; for (let i = 1; i < moving.length; i++) if (moving[i].shown !== moving[i - 1].shown) changes++;
    console.log("worst error", worst(rows).toFixed(3), "s; changes", changes, "in", moving.length, "readings");
    assert.ok(changes > 0.9 * moving.length, `a new number every 0.1 s: ${changes} of ${moving.length}`);
    assert.ok(worst(rows) < 0.06, "off by " + worst(rows));
    assert.ok(rows.every((r) => (r.id === 7) === (r.down === 1)), "one car is a lap down");
  });
};
/** the tab was away for most of the race (its feed closed), or the server restarted (the race clock starts again) */
for (const [name, gone] of [["gapsaway", async () => { hide(true); await run(1560); hide(false); }], ["gapsshort", async () => { hide(true); await run(290); hide(false); }],
  ["gapsrestart", async () => { world.t0 = 16; world.start = now / 1000; await run(1); }]]) {
  scenarios[name] = async () => {
    await run(110); await gone(); await run(name === "gapsrestart" ? 12 : 3);
    await gapsAgainst(60, (rows) => {
      const wrong = rows.filter((r) => r.shown != null && Math.abs(r.shown - r.real) > 1.2), none = rows.filter((r) => r.shown == null && !r.down);
      console.log("worst error", Math.max(...rows.map((r) => r.shown == null ? 0 : Math.abs(r.shown - r.real))).toFixed(2), "s; wrong", wrong.length, "; empty", none.length, "of", rows.length);
      assert.ok(!wrong.length, JSON.stringify(wrong[0]));
      assert.ok(none.length < 0.05 * rows.length);
    }, 0);
  };
}
scenarios.pit = () => {
  const lap = Math.ceil((world.t0 + 115 + 40) / LAP);
  world.stop = { car: 2, lap, box: 430, secs: 6 };   // a box past the finish line: the lap only counts after it
  return gapsAgainst((lap + 1) * LAP - world.t0 - 40 - 110 + 60, (rows) => {
    const mine = rows.filter((r) => r.id === 3), pit = mine.filter((r) => r.inPit), after = mine.filter((r) => r.wall > pit.at(-1).wall);
    assert.ok(pit.some((r) => r.st === "boxed") && pit.some((r) => r.st === "pit_in") && after.length > 40);
    const step = (key) => { let d = 0; for (let i = 1; i < pit.length; i++) if (pit[i].key === key) { const p = pit.slice(0, i).findLast((r) => r.key === key); if (p && p.ahead === pit[i].ahead) d = Math.max(d, Math.abs(pit[i].shown - p.shown)); } return d; };
    console.log("in the pits: worst error", worst(pit).toFixed(3), "largest step", step("lead").toFixed(3), "; after", worst(after).toFixed(3), "; others", worst(rows.filter((r) => r.id !== 3)).toFixed(3));
    assert.ok(pit.every((r) => !r.down) && after.every((r) => !r.down), "not a lap down for stopping past the line");
    assert.ok(worst(pit) < 0.15 && step("lead") < 0.3, "it grows evenly while it stands");
    assert.ok(worst(after) < 0.1);
    assert.ok(rows.every((r) => r.shown >= 0));
    // when a car drives past the place where the one ahead stood, the time since "it was here" really drops by the stop
    assert.ok(worst(rows.filter((r) => r.id !== 3 && !r.aheadPit)) < 0.1);
  });
};
/** a 10 s penalty served in the box: the seconds left, read every 0.1 s */
scenarios.penalty = async () => {
  await run(110);
  const lap = Math.ceil((world.t(now / 1000) + 5 + 40) / LAP), rows = [];
  world.stop = { car: 2, lap, box: 200, secs: 14, pen: 10 };
  net.late = () => rnd() * 0.3;
  let next = now;
  await run(world.t0 + (lap + 1) * LAP - world.t(now / 1000), () => {
    if (now < next) return; next += 100;
    const t = renderTime(now), c = S.latest.cars.find((x) => x.id === 3), real = world.car(2, t);
    rows.push({ real: real.psv || 0, owedReal: real.pen || 0, left: gaps ? gaps.penaltyLeft(c) : c.psv, owed: gaps ? gaps.penaltyOwed(c) : c.pen, serving: c.serving });
  });
  const on = rows.filter((r) => r.serving && r.real > 0.25);
  let same = 0, step = 0, up = 0;
  for (let i = 1; i < on.length; i++) { const d = on[i - 1].left - on[i].left; if (on[i].left.toFixed(1) === on[i - 1].left.toFixed(1)) same++; step = Math.max(step, d); up = Math.max(up, -d); }
  const off = Math.max(...on.map((r) => Math.abs(r.left - r.real))), owed = Math.max(...on.map((r) => Math.abs(r.owed - r.owedReal)));
  console.log(on.length, "readings; off by", off.toFixed(3), "owed", owed.toFixed(3), "; repeated", same, "; largest step", step.toFixed(3), "; upwards", up.toFixed(3));
  assert.ok(on.length > 90 && off < 0.02 && owed < 0.02, "the clock is the race's own");
  assert.ok(same <= 5 && step < 0.13 && up === 0, "one tick every 0.1 s, never back");
  assert.ok(rows.at(-1).left === 0 && rows.at(-1).owed === 0 && rows.some((r) => !r.serving && r.owed === 10 && r.left === 0), "owed before, gone after");
};
await scenarios[scenario]();
process.exit(0);
