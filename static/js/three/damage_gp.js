// Component damage, the viewer's side of it: debris lying on the track, the tumbling piece at the moment a wing comes off,
// and a client-side test hook (?dmgtest=1) so all of it can be looked at without a server that sends `parts`.
//   debris:  state.debris = [[id, x, y, heading, kind, car_id, part, vx, vy], ...]  (world metres, same frame as cars)
//   kinds:   wing | rear_wing | bodywork  -> a copy of that car's own bodywork zone (js/three/nova.js makePiece)
//            shard | rubber               -> instanced slivers
// The state only arrives about once a second, so every piece is extrapolated with the server's friction and the small
// error left when a new state arrives is faded out instead of snapped.
import * as THREE from "three";
import { S, select } from "../store.js";
import { makePiece, makeWheelPiece, ZONE_OF, ZONES } from "./nova.js";

const DECEL = 8;            // m/s^2, the server's sliding friction (7-9)
const CAP = { shard: 400, rubber: 300 };
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; };

export function createDebris(scene, matsOf) {
  const root = new THREE.Group(); root.name = "debris"; scene.add(root);
  const mk = (geo, mat, n) => { const im = new THREE.InstancedMesh(geo, mat, n); im.count = 0; im.frustumCulled = false; im.castShadow = false; im.userData.noAO = true; root.add(im); return im; };
  const carbon = new THREE.MeshStandardMaterial({ color: 0x0b0b0d, roughness: 0.38, metalness: 0.3 });
  const rubberM = new THREE.MeshStandardMaterial({ color: 0x0f0f10, roughness: 0.95, metalness: 0 });
  const sliver = new THREE.BoxGeometry(1, 0.012, 0.35); sliver.translate(0, 0.006, 0);
  const inst = { shard: mk(sliver, carbon, CAP.shard), rubber: mk(new THREE.BoxGeometry(1, 0.018, 0.2).translate(0, 0.009, 0), rubberM, CAP.rubber) };
  const items = new Map();      // id -> piece
  const flying = [];
  let lastList = null;
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), V = new THREE.Vector3(), Sc = new THREE.Vector3(), E = new THREE.Euler(), UP = new THREE.Vector3(0, 1, 0);

  const fallbackBox = () => { const g = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.05, 0.45), carbon); g.position.y = 0.025; const o = new THREE.Group(); o.add(g); return { group: o, size: new THREE.Vector3(0.8, 0.05, 0.45) }; };
  // an outer group that is placed on the track, an inner one that lays the piece down the way a broken piece rests
  function body(kind, part, carId, seed) {
    const zi = kind === "wheel" ? 6 : ZONES.indexOf(ZONE_OF[part] || (kind === "rear_wing" ? "rw" : kind === "bodywork" ? "spl" : "fwl"));
    const pc = zi === 6 ? makeWheelPiece(matsOf(carId)) : makePiece(zi, matsOf(carId));
    const real = !!pc, pce = pc || fallbackBox();
    const inner = new THREE.Group(), outer = new THREE.Group();
    inner.add(pce.group); outer.add(inner);
    const roll = kind === "rear_wing" ? (seed < 0.5 ? 1.5 : -1.5) : kind === "bodywork" ? (seed < 0.5 ? 1.1 : -1.1) : kind === "wheel" ? (seed < 0.7 ? Math.PI / 2 : 0) : (seed - 0.5) * 0.5;   // a wheel: on its side, or still upright
    inner.rotation.set(roll, 0, (seed - 0.5) * 0.3);
    // lift so the lowest corner of the (rotated) piece rests on the asphalt
    const s = pce.size, box = new THREE.Box3(), c = new THREE.Vector3();
    inner.updateMatrix();
    for (const x of [-s.x / 2, s.x / 2]) for (const y of [0, s.y]) for (const z of [-s.z / 2, s.z / 2]) box.expandByPoint(c.set(x, y, z).applyMatrix4(inner.matrix));
    inner.position.y = -box.min.y + 0.004;
    root.add(outer);
    return { outer, real, zi, extent: Math.max(s.x, s.z) };
  }

  const predict = (p, tau) => {   // distance slid after tau seconds, and the speed then (a wheel rolls on: the server's 2.5)
    const dc = p.kind === "wheel" ? 2.5 : DECEL, v0 = p.sp, ts = v0 / dc, t = Math.min(tau, ts);
    return { d: v0 * t - dc * t * t / 2, v: Math.max(0, v0 - dc * tau) };
  };

  function sync(list, nowMs) {
    const seen = new Set();
    for (const e of list) {
      const [id, x, y, h, kind, carId, part, vx, vy] = e;
      seen.add(id);
      let p = items.get(id);
      const sp = Math.hypot(vx || 0, vy || 0);
      if (!p) {
        p = { id, kind, part, carId, x, y, h, dx: sp ? vx / sp : 0, dy: sp ? vy / sp : 0, sp, t0: nowMs, ox: 0, oy: 0, spin: 0, rnd: hash(String(id)), alive: 1, dying: -1 };
        if (kind === "shard" || kind === "rubber") { if (!inst[kind] || [...items.values()].filter((q) => q.kind === kind).length >= CAP[kind]) continue; }
        else Object.assign(p, body(kind, part, carId, p.rnd));
        items.set(id, p);
      } else {
        // where it is drawn now vs where the new state says it is: fade the difference out
        const cur = where(p, nowMs);
        p.ox = cur.x - x; p.oy = cur.y - y;
        p.x = x; p.y = y; p.dx = sp ? vx / sp : p.dx; p.dy = sp ? vy / sp : p.dy; p.sp = sp; p.t0 = nowMs; p.dying = -1;
      }
    }
    for (const p of items.values()) if (!seen.has(p.id) && p.dying < 0) p.dying = nowMs;   // the marshals cleared it
  }
  function where(p, nowMs) {
    const tau = Math.max(0, (nowMs - p.t0) / 1000), r = predict(p, tau);
    return { x: p.x + p.dx * r.d + p.ox, y: p.y + p.dy * r.d + p.oy, v: r.v };
  }

  const counts = { shard: 0, rubber: 0 };
  function update(list, dt, nowMs, cam) {
    if (list && list !== lastList) { lastList = list; sync(list, nowMs); }
    counts.shard = counts.rubber = 0;
    const fade = Math.exp(-6 * dt);
    for (const p of items.values()) {
      p.ox *= fade; p.oy *= fade;
      const w = where(p, nowMs);
      let k = 1;
      if (p.dying >= 0) { k = 1 - (nowMs - p.dying) / 600; if (k <= 0) { if (p.outer) root.remove(p.outer); items.delete(p.id); continue; } }
      p.spin += (p.rnd < 0.5 ? -1 : 1) * (0.5 + p.rnd) * Math.min(1, w.v / 4) * w.v * 0.35 * dt;   // tumbles while it slides, still when it has stopped
      const h = p.h + p.spin;
      if (p.outer) {
        const near = cam.distanceToSquared(V.set(w.x, 0, -w.y)) < 350 * 350;
        p.outer.visible = near;
        p.outer.position.set(w.x, 0, -w.y); p.outer.rotation.y = h; p.outer.scale.setScalar(Math.max(0.001, k));
        if (!p.real && p.kind !== "shard") { const q = p.zi === 6 ? makeWheelPiece(matsOf(p.carId)) : makePiece(p.zi, matsOf(p.carId)); if (q) { root.remove(p.outer); Object.assign(p, body(p.kind, p.part, p.carId, p.rnd)); } }   // the model streamed in
      } else {
        const im = inst[p.kind], n = counts[p.kind]++;
        const len = (p.kind === "shard" ? 0.07 + 0.2 * p.rnd : 0.15 + 0.3 * p.rnd) * k, wd = 0.5 + p.rnd;
        Q.setFromAxisAngle(UP, h + p.rnd * 6.28);
        im.setMatrixAt(n, M.compose(V.set(w.x, 0.002, -w.y), Q, Sc.set(len, 1, wd * k)));
      }
    }
    // A clean track (nearly always) uploads and draws nothing: flagging the matrices sends the whole buffer to the card.
    for (const kd of ["shard", "rubber"]) { const im = inst[kd]; if (counts[kd] || im.count) im.instanceMatrix.needsUpdate = true; im.count = counts[kd]; im.visible = counts[kd] > 0; }
    // pieces that have just come off a car: tumble through the air, bounce, slide, vanish (the server's own piece takes over)
    for (let i = flying.length - 1; i >= 0; i--) {
      const f = flying[i];
      f.t += dt; f.vy -= 9.8 * dt;
      f.o.position.addScaledVector(f.v, dt); f.o.position.y += f.vy * dt;
      if (f.o.position.y < 0.02) { f.o.position.y = 0.02; if (f.vy < -1) f.vy *= -0.28; else f.vy = 0; f.v.multiplyScalar(0.8); f.w.multiplyScalar(0.6); }
      f.o.rotation.x += f.w.x * dt; f.o.rotation.y += f.w.y * dt; f.o.rotation.z += f.w.z * dt;
      const k = f.t > f.life - 0.35 ? Math.max(0.001, (f.life - f.t) / 0.35) : 1;
      f.o.scale.setScalar(k);
      if (f.t >= f.life) { root.remove(f.o); flying.splice(i, 1); }
    }
  }
  /** A zone that has just come off a car: from world position (x, y up, z), velocity v (m/s). */
  function fly(zi, mats, pos, vel) {
    const pc = zi >= 6 ? makeWheelPiece(mats) : makePiece(zi, mats); if (!pc) return;
    const o = new THREE.Group(); o.add(pc.group); o.position.copy(pos);
    o.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
    root.add(o);
    flying.push({ o, v: vel.clone(), vy: 3 + Math.random() * 3, w: new THREE.Vector3((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16, (Math.random() - 0.5) * 16), t: 0, life: 1.6 });
  }
  return { update, fly, items, flying, root };
}

// ---------------------------------------------------------------- test hook: ?dmgtest=1 [&dmgsel=N] [&dmgfreeze=1] [&dmgcam=yaw,pitch,dist]
// Gives the fixture cars made-up damage (by position in the sorted car ids), pieces on the track and, with dmgsel, selects
// scenario N's car and holds it at a fixed spot so it can be looked at (and photographed) in detail.
const Q0 = new URLSearchParams(location.search);
export const DMG_TEST = Q0.has("dmgtest");
const SCEN = [
  { parts: { front_wing_l: 1, front_wing_r: 0.65, engine: 0.2 }, et: 112 },                                         // 0 lost left front wing half, drooping right one
  { parts: { tyre_rl: 1, floor: 0.35, susp_rl: 0.4 }, et: 104 },                                                    // 1 flat rear left
  { parts: { engine: 0.97, gearbox: 0.3 }, et: 148 },                                                               // 2 engine dying: heavy smoke + fire
  { parts: { floor: 0.8, rear_wing: 0.6, sidepod_r: 0.55, sidepod_l: 0.3 }, et: 118,
    mk: [[0.4, -0.85, 0.35, 0, 0.0, null], [-1.0, 0.8, 0.15, 1, 0.1, null], [1.5, 0.3, 0.06, 2, -0.3, "#2f6bff"], [0.2, 0.0, 0.1, 0, 0.0, null]] },                              // 3 sparks, tilted wing, flapping sidepods
  { parts: { rear_wing: 1, sidepod_l: 1, susp_fl: 0.5, brakes: 0.5 }, et: 126, mk: [[1.2, 0.75, 0.12, 1, 0.0, null], [-0.3, -0.7, 0.3, 0, 0.1, null], [2.7, 0.1, 0.08, 2, 1.2, "#2f6bff"], [-2.6, 0.5, 0.2, 0, 2.5, null]] },                                    // 4 wing + sidepod gone
  { parts: { tyre_fr: 0.6, front_wing_l: 0.5, engine: 0.55 }, et: 136 },                                            // 5 half-flat, light smoke
  { parts: { front_wing_l: 0.4, front_wing_r: 0.8, rear_wing: 0.3, floor: 0.5, sidepod_l: 0.5, sidepod_r: 0.2, engine: 0.6, gearbox: 0.4, ers: 0.7, brakes: 0.45, steering: 0.3,
    susp_fl: 0.2, susp_fr: 0.6, susp_rl: 0.1, susp_rr: 0.9, tyre_fl: 0.2, tyre_fr: 0, tyre_rl: 0.5, tyre_rr: 1 }, et: 133,
    mk: [[0.8, 0.9, 0.05, 1, 0.0, null], [-1.2, -0.9, 0.04, 1, 0.0, null], [2.4, -0.2, 0.25, 0, 0.8, null], [-2.4, 0.2, 0.1, 2, 3.0, "#e10600"], [0.0, 0.45, 0.02, 0, 1.5, null]] },                // 6 a bit of everything (card)
  { parts: {}, et: 127 },                                                                                           // 7 undamaged but hot (card shows the temperature)
  { parts: { front_wing_r: 1, front_wing_l: 1, rear_wing: 1, sidepod_l: 1, sidepod_r: 1, floor: 1 }, et: 100 },    // 8 everything off
  { parts: { susp_fr: 1, front_wing_r: 0.94, steering: 0.4, floor: 0.3 }, et: 104 },                                 // 9 broken front right: the wheel hangs
  { parts: { susp_rl: 1, sidepod_l: 0.5, floor: 0.6 }, wo: 4, et: 101 },                                               // 10 rear left wheel torn off
  { parts: { susp_fl: 1, susp_rr: 1, front_wing_l: 1 }, et: 99 },                                                       // 11 two broken corners
  { parts: { floor: 1, sidepod_l: 1, ers: 1, engine: 0.6, susp_fl: 0.3 }, et: 140,                                     // 12 T-boned in the middle: folded, driver out, burning
    dfm: { d: [[0.0, 0.75, 1, 0, -1], [0.45, 0.72, 0.7, -0.25, -1]], bend: [0.0, 0.524], fire: 1, nodrv: 1 } },
  { parts: { sidepod_r: 0.5, floor: 0.2 }, et: 110, dfm: { d: [[0.2, -0.85, 0.6, 0, 1], [0.45, -0.72, 0.55, -0.25, 1]] } },   // 13 side hit: crushed sidepod + intake
  { parts: { front_wing_l: 1, front_wing_r: 1, susp_fl: 0.6, steering: 0.5 }, et: 100, dfm: { d: [[1.7, 0.6, 1, -0.3, -1]] } },   // 14 T-boned on the nose
  { parts: { rear_wing: 1, gearbox: 0.5, floor: 0.4 }, et: 104, dfm: { d: [[-1.9, -0.55, 1, 0.3, 1]] } },               // 15 T-boned on the tail
  { parts: { floor: 1, sidepod_l: 1 }, et: 90, dfm: { d: [[0.0, 0.75, 1, 0, -1], [0.45, 0.72, 0.7, -0.25, -1]], bend: [0.0, 0.524], nodrv: 1 } },   // 16 the fold alone (no fire: to look at the shape)
  { parts: { front_wing_l: 0.9, front_wing_r: 0.85, steering: 0.3, susp_fl: 0.2 }, et: 104, dfm: { d: [[2.6, 0.1, 0.6, -1, 0]], n: 0.45 } },   // 17 nose half crushed in (heavy hit square on)
  { parts: { front_wing_l: 1, front_wing_r: 1, steering: 0.6, susp_fl: 0.5, susp_fr: 0.4 }, et: 100, dfm: { d: [[2.6, 0.0, 1, -1, 0]], n: 1 } },   // 18 nose fully crushed
];
let ids = null;
const scenOf = (c) => {
  const all = (S.latest && S.latest.cars) || [];
  if (!ids || ids.n !== all.length) ids = { n: all.length, list: all.map((x) => x.id).sort() };
  const i = ids.list.indexOf(c.id);
  return i >= 0 && i < SCEN.length ? SCEN[i] : null;
};
let frozen = null;
/** Mutates the cars it is given. Call on the interpolated cars (3D) and on the card's car. */
export function dmgTestApply(cars, v3) {
  const sel = Q0.has("dmgsel") ? +Q0.get("dmgsel") : -1;
  const T = S.track;
  for (const c of cars) {
    const sc = scenOf(c);
    if (!sc) continue;
    c.parts = sc.parts; c.et = sc.et; c.mk = sc.mk || null; c.wo = sc.wo || 0; c.dfm = sc.dfm || null;
    const mx = Math.max(0, ...Object.values(sc.parts));
    c.dmg = Math.max(c.dmg || 0, mx * 0.6);
    const i = ids.list.indexOf(c.id);
    if (i === sel && T && T.centerline) {
      const k = 150, p = T.centerline[k];
      if (Q0.get("dmgfreeze") !== "0") { c.x = p[0]; c.y = p[1]; c.h = T.heading[k]; c.v = +(Q0.get("dmgv") || 62); c.st = "track"; }
      frozen = { x: p[0], y: p[1], h: T.heading[k], id: c.id };
      if (S.selected !== c.id) select(c.id, "user");
      if (v3) {
        const now = performance.now();
        if (v3.cam !== "orbit" || now - (v3._dt || 0) > 4000) { v3._dt = now; v3.setCam("orbit"); }
        if (!v3._dcam) { v3._dcam = 1; const a = (Q0.get("dmgcam") || "2.3,0.35,9").split(",").map(Number); Object.assign(v3.orbit, { yaw: a[0], pitch: a[1], dist: a[2] }); }
      }
    }
  }
}
/** Made-up debris near the frozen car; a "server" snapshot about every second, one piece is thrown again every 6 s. */
let dbgLast = 0, dbgT0 = 0;
export function dmgTestDebris(nowMs) {
  if (!frozen || !S.latest || nowMs - dbgLast < 900) return;
  dbgLast = nowMs;
  if (!dbgT0 || nowMs - dbgT0 > 6000) dbgT0 = nowMs;
  const { x, y, h, id } = frozen, c = Math.cos(h), s = Math.sin(h);
  const at = (a, l) => [x + c * a - s * l, y + s * a + c * l];
  const L = [];
  const add = (a, l, hd, kind, part, vx = 0, vy = 0) => { const [px, py] = at(a, l); L.push([L.length + 1, px, py, hd, kind, id, part, vx, vy]); };
  add(6, -2.5, h + 0.4, "wing", "front_wing_l"); add(9, 1.5, h - 0.7, "wing", "front_wing_r"); add(12, -1, h + 2.1, "rear_wing", "rear_wing");
  add(15, 2.2, h + 1.2, "bodywork", "sidepod_l"); add(18, -2, h - 1.4, "bodywork", "sidepod_r");
  for (let i = 0; i < 40; i++) add(3 + i * 0.7, Math.sin(i * 2.3) * 3, i * 1.7, "shard", null);
  for (let i = 0; i < 20; i++) add(5 + i * 0.9, Math.cos(i * 1.9) * 2.5, i * 2.9, "rubber", null);
  const tau = (nowMs - dbgT0) / 1000, v0 = 22, ts = v0 / DECEL, tt = Math.min(tau, ts), dist = v0 * tt - DECEL * tt * tt / 2, vv = Math.max(0, v0 - DECEL * tau);
  const [px, py] = at(-10 + dist, 4.5);
  L.push([99, px, py, h + 0.3, "wing", id, "front_wing_r", c * vv, s * vv]);
  S.latest.debris = L;
}
