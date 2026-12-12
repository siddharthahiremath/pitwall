// PITWALL Rally: obstacles and debris.
// Obstacles (the stage's static hazards: rocks, boulders, fallen logs, stumps, hay bales, broken barriers) are drawn as
// one InstancedMesh per kind (6 draw calls for any number of them). Debris (pieces off crashed cars: bumper, panel,
// mirror, glass, wing, trim) is live sim state: one InstancedMesh per kind too (6 more), positions interpolated between
// the two snapshots either side of the render time, a piece that shows up pops in, a kicked piece tumbles.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { DebrisView } from "./debris.js";

const KINDS = ["rock", "boulder", "log", "stump", "bale", "barrier"];
const DKINDS = ["bumper", "panel", "mirror", "glass", "wing", "trim", "wheel", "light", "shard"];
const CAM0 = new THREE.Vector3();
const DSCR = { m4: new THREE.Matrix4(), q: new THREE.Quaternion(), q2: new THREE.Quaternion(), p: new THREE.Vector3(), s: new THREE.Vector3(),
  zax: new THREE.Vector3(0, 0, 1), xax: new THREE.Vector3(1, 0, 0), ax: new THREE.Vector3() };

// a vertex-coloured, lumpy icosahedron: a rock (unit radius, base at z = 0)
function lumpy(seed, detail, flat) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position;
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const lump = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = p.getX(i).toFixed(3) + p.getY(i).toFixed(3) + p.getZ(i).toFixed(3);
    if (!lump.has(key)) lump.set(key, 0.78 + 0.34 * rnd());
    const k = lump.get(key);
    p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, Math.max(p.getZ(i) * k * flat, -0.25));
  }
  g.translate(0, 0, 0.25);
  g.computeVertexNormals();
  return g.index ? g.toNonIndexed() : g;
}

function tint(g, r, gr, b, jitter = 0) {
  const n = g.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const j = 1 + (Math.sin(i * 12.9898) * 43758.5453 % 1) * jitter;
    c[3 * i] = r * j; c[3 * i + 1] = gr * j; c[3 * i + 2] = b * j;
  }
  g.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return g;
}
const flatShaded = (g) => (g.index ? g.toNonIndexed() : g);

function geometries() {
  const G = {};
  // a rock / boulder: the main stone, two or three smaller ones leaning against it and a scatter of scree round the foot
  {
    const withStones = (main, seed, base, n, rmin, rmax) => {
      const parts = [main];
      for (let k = 0; k < n; k++) {
        const a = hf(seed + k * 3.1) * 6.2832, d = 0.95 + 0.75 * hf(seed + k * 5.7), r = rmin + (rmax - rmin) * hf(seed + k * 7.3);
        const g = tint(lumpy(seed + k * 13, 0, 0.7), base[0] * (0.9 + 0.2 * hf(k + seed)), base[1], base[2], 0.25);
        g.scale(r, r, r * 0.8); g.rotateZ(hf(seed + k) * 6.2832); g.translate(Math.cos(a) * d, Math.sin(a) * d, -0.04 * r);
        parts.push(g);
      }
      return mergeGeometries(parts);
    };
    const big = (seed, detail, flat, col) => {
      const g = tint(lumpy(seed, detail, flat), col[0], col[1], col[2], 0.2);
      return g;
    };
    const stones = (seed, base, side) => {                    // 3 stones touching the main one, 8 pebbles further out
      const parts = [];
      for (let k = 0; k < 3; k++) {
        const a = hf(seed + k * 3.1) * 6.2832, r = 0.2 + 0.2 * hf(seed + k * 5.7), g = tint(lumpy(seed + k * 13, 1, 0.75), base[0], base[1] * 0.99, base[2] * 0.98, 0.28);
        g.scale(r, r, r * 0.85); g.rotateZ(hf(seed + k) * 6.2832); g.translate(Math.cos(a) * (0.95 + 0.1 * k), Math.sin(a) * (0.95 + 0.1 * k), -0.03);
        parts.push(g);
      }
      for (let k = 0; k < 9; k++) {
        const a = hf(seed + 40 + k * 2.3) * 6.2832, d = 1.2 + 0.65 * hf(seed + 50 + k), r = 0.05 + 0.08 * hf(seed + 60 + k), g = tint(lumpy(seed + 70 + k, 0, 0.6), base[0] * 1.05, base[1] * 1.04, base[2] * 1.03, 0.3);
        g.scale(r, r, r * 0.7); g.rotateZ(k); g.translate(Math.cos(a) * d, Math.sin(a) * d, -0.02);
        parts.push(g);
      }
      return parts;
    };
    void withStones; 
    G.rock = mergeGeometries([big(11, 1, 0.8, [0.50, 0.48, 0.45]), ...stones(11, [0.48, 0.46, 0.43])]);
    G.boulder = mergeGeometries([big(37, 2, 0.85, [0.42, 0.41, 0.40]), ...stones(37, [0.40, 0.39, 0.38])]);
  }
  // a fallen tree, lying along x (unit length, x = -0.5 .. 0.5; scaled by (len, r, r) and lifted by r): the root plate stands at the
  // +x end (a disc of soil and torn roots), the trunk tapers toward -x to the crown end (broken off, a few leafless limbs), barked
  // with long furrows, with branch stubs along it
  {
    const T = new Tris(), NS = 12, NU = 8;
    const rad = (u) => 0.5 + 0.5 * Math.pow(u, 0.75) + 0.3 * Math.max(0, (u - 0.9) / 0.1) ** 2;     // u: 0 at the crown end .. 1 at the root end
    const bark = (a, u, k) => { const f = 0.78 + 0.22 * Math.sin(a * 7 + hf(k) * 6) + 0.1 * hf(k * 3 + u * 5); return [0.30 * f, 0.205 * f, 0.125 * f]; };
    for (let i = 0; i < NU; i++) for (let j = 0; j < NS; j++) {
      const u0 = i / NU, u1 = (i + 1) / NU, a0 = (j / NS) * 6.2832, a1 = ((j + 1) / NS) * 6.2832;
      const P = (u, a) => { const r = rad(u) * (1 + 0.06 * Math.sin(a * 3 + u * 9)); return [u - 0.5, r * Math.cos(a), r * Math.sin(a)]; };
      T.quad(P(u0, a0), P(u1, a0), P(u1, a1), P(u0, a1), bark((a0 + a1) / 2, (u0 + u1) / 2, i * 13 + j));
    }
    // the crown end: a ragged break, pale wood
    for (let j = 0; j < NS; j++) {
      const a0 = (j / NS) * 6.2832, a1 = ((j + 1) / NS) * 6.2832, r0 = rad(0) * (0.75 + 0.3 * hf(j + 3)), r1 = rad(0) * (0.75 + 0.3 * hf(j + 4));
      T.tri([-0.5 - 0.02 * hf(j), 0, 0], [-0.5, r0 * Math.cos(a0), r0 * Math.sin(a0)], [-0.5, r1 * Math.cos(a1), r1 * Math.sin(a1)], [0.66, 0.5, 0.32]);
    }
    // the root plate: a ragged disc standing at the +x end, soil-brown with paler torn roots, and a few roots trailing off it
    const X = 0.5, NR = 18, ctr = [X + 0.01, 0, 0.35];
    for (let j = 0; j < NR; j++) {
      const a0 = (j / NR) * 6.2832, a1 = ((j + 1) / NR) * 6.2832, r0 = 1.55 + 0.7 * hf(j * 1.7 + 2), r1 = 1.55 + 0.7 * hf((j + 1) % NR * 1.7 + 2);
      const col = j % 3 === 0 ? [0.40, 0.29, 0.17] : [0.20 + 0.04 * hf(j), 0.14, 0.085];
      T.tri(ctr, [X + 0.012, r0 * Math.cos(a0), 0.35 + r0 * Math.sin(a0)], [X + 0.012, r1 * Math.cos(a1), 0.35 + r1 * Math.sin(a1)], col);
      T.tri(ctr.map((q, k) => (k === 0 ? q - 0.024 : q)), [X - 0.012, r0 * Math.cos(a0), 0.35 + r0 * Math.sin(a0)], [X - 0.012, r1 * Math.cos(a1), 0.35 + r1 * Math.sin(a1)], [0.19, 0.13, 0.08]);
      if (j % 2 === 0) {                                        // a torn root sticking out of the rim, away from the trunk
        const r = Math.max(r0, 1.7), c = Math.cos(a0), sn = Math.sin(a0), L = 0.5 + 0.7 * hf(j + 9);
        const q0 = [X + 0.012, r * 0.9 * c, 0.35 + r * 0.9 * sn], q1 = [X + 0.04 + 0.03 * hf(j), (r + L) * c, 0.35 + (r + L) * sn];
        T.quad([q0[0], q0[1] - 0.08 * sn, q0[2] + 0.08 * c], [q0[0], q0[1] + 0.08 * sn, q0[2] - 0.08 * c], [q1[0], q1[1] + 0.02 * sn, q1[2] - 0.02 * c], [q1[0], q1[1] - 0.02 * sn, q1[2] + 0.02 * c], [0.36, 0.25, 0.14]);
      }
    }
    // clumps of soil where the plate came out of the ground
    for (let k = 0; k < 4; k++) { const a = 3.14 + (k - 1.5) * 0.7; T.box(X + 0.03, 1.5 * Math.cos(a), 0.35 + 1.5 * Math.sin(a) - 0.6, 0.015, 0.28, 0.15, [0.17, 0.115, 0.07], 0, 0.3 * k); }
    // branch stubs along the trunk (broken off short) and two longer limbs near the crown
    const stub = (x, a, r0, L, w, col) => {
      const c = Math.cos(a), sn = Math.sin(a), rr = rad(x + 0.5) * 0.92, dx = (hf(x * 91 + a) - 0.5) * 0.02;
      const b0 = [x, rr * c, rr * sn], b1 = [x + dx, (rr + L) * c, (rr + L) * sn];
      for (const [dxw, dyw] of [[0.0, 1.0], [1.0, 0.0]]) {
        const tw = dyw ? [0, -sn * w, c * w] : [w * 0.008, 0, 0], tw2 = dyw ? [0, -sn * w * 0.45, c * w * 0.45] : [w * 0.004, 0, 0];
        T.quad([b0[0] - tw[0], b0[1] - tw[1], b0[2] - tw[2]], [b0[0] + tw[0], b0[1] + tw[1], b0[2] + tw[2]], [b1[0] + tw2[0], b1[1] + tw2[1], b1[2] + tw2[2]], [b1[0] - tw2[0], b1[1] - tw2[1], b1[2] - tw2[2]], col);
        void dxw;
      }
      T.tri([b1[0] - 0.003, b1[1] - sn * w * 0.45, b1[2] + c * w * 0.45], [b1[0] + 0.003, b1[1] + sn * w * 0.45, b1[2] - c * w * 0.45], [b1[0], b1[1] + c * 0.001, b1[2] + sn * 0.001 + 0.02], [0.6, 0.45, 0.3]);
    };
    for (let k = 0; k < 9; k++) stub(-0.45 + 0.9 * hf(k + 20), 0.5 + 2.4 * hf(k + 40) + (k % 2) * 3.3, 0, 0.18 + 0.4 * hf(k + 60), 0.1, [0.27, 0.185, 0.11]);
    for (let k = 0; k < 3; k++) stub(-0.42 + 0.06 * k, 1.1 + 1.6 * k, 0, 0.9 + 0.5 * hf(k + 80), 0.12, [0.25, 0.17, 0.1]);
    G.log = T.geometry();
  }
  // a stump: unit radius, unit height, the cut top paler, a flare at the foot
  {
    let body = new THREE.CylinderGeometry(0.85, 1.1, 1, 10, 1, true);
    body.rotateX(Math.PI / 2); body.translate(0, 0, 0.5);
    body = tint(flatShaded(body), 0.30, 0.20, 0.12, 0.25);
    const top = new THREE.CircleGeometry(0.85, 10); top.translate(0, 0, 1.0);
    tint(top, 0.66, 0.52, 0.34);
    const R = new Tris();                                       // roots: seven flared buttresses running out over the ground
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * 6.2832 + 0.4 * hf(k + 5), L = 0.55 + 0.45 * hf(k + 9);
      R.box(Math.cos(a) * (0.8 + L * 0.5), Math.sin(a) * (0.8 + L * 0.5), 0.06 + 0.04 * hf(k), L * 0.55, 0.11 + 0.05 * hf(k + 2), 0.07, [0.28, 0.19, 0.115], a, 0.22 + 0.2 * hf(k + 4));
    }
    for (let k = 0; k < 14; k++) {                              // bark flakes: dark furrows up the trunk
      const a = (k / 14) * 6.2832;
      R.box(Math.cos(a) * 0.93, Math.sin(a) * 0.93, 0.5, 0.025, 0.05, 0.46, [0.2, 0.135, 0.08], a);
    }
    G.stump = mergeGeometries([body, flatShaded(top), R.geometry()]);
  }
  // a round hay bale lying on its side: axis along +x, radius 1 (scaled by r), width 1.5 r
  {
    let body = new THREE.CylinderGeometry(1, 1, 1.5, 14, 1, true);
    body.rotateZ(Math.PI / 2); body.translate(0, 0, 1);
    body = tint(flatShaded(body), 0.78, 0.64, 0.24, 0.12);
    const ca = new THREE.CircleGeometry(1, 14); ca.rotateY(Math.PI / 2); ca.translate(0.75, 0, 1);
    const cb = new THREE.CircleGeometry(1, 14); cb.rotateY(-Math.PI / 2); cb.translate(-0.75, 0, 1);
    tint(ca, 0.86, 0.72, 0.30); tint(cb, 0.86, 0.72, 0.30);
    G.bale = mergeGeometries([body, flatShaded(ca), flatShaded(cb)]);
  }
  // a broken barrier: two posts and two slats along +x (unit length, unit height), one slat hanging off
  {
    const parts = [];
    const box = (sx, sy, sz, x, y, z, rot, col) => {
      const b = new THREE.BoxGeometry(sx, sy, sz); if (rot) b.rotateY(rot); b.translate(x, y, z);
      tint(b, col[0], col[1], col[2]); parts.push(b);
    };
    const W = [0.88, 0.88, 0.9], R = [0.78, 0.16, 0.14];
    box(0.08, 0.08, 1.0, -0.45, 0, 0.5, 0.0, W); box(0.08, 0.08, 1.0, 0.45, 0, 0.5, 0.08, W);
    box(1.0, 0.04, 0.14, 0.0, 0, 0.85, 0.0, R); box(0.62, 0.04, 0.14, -0.15, 0, 0.55, -0.35, W);
    G.barrier = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  }
  return G;
}

// ---- debris: the pieces are built as raw triangles (one non-indexed BufferGeometry per kind: position, colour, flat
// normals, so every kind has identical attributes). Vertex colours: paint = white (the instance colour, the car's, multiplies
// it), unpainted plastic = near black, glass/lenses/rim keep their own colour. Each piece rests on z = 0.
class Tris {
  constructor() { this.p = []; this.c = []; }
  tri(a, b, c, col) { for (const q of [a, b, c]) { this.p.push(q[0], q[1], q[2]); this.c.push(col[0], col[1], col[2]); } }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  /** a box (half sizes hx, hy, hz at cx, cy, cz), turned by yaw about z and tilted by tilt about y */
  box(cx, cy, cz, hx, hy, hz, col, yaw = 0, tilt = 0) {
    const cyw = Math.cos(yaw), syw = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const P = (a, b, c) => { const aa = a * ct + c * st, zz = c * ct - a * st; return [cx + aa * cyw - b * syw, cy + aa * syw + b * cyw, cz + zz]; };
    const v = [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]].map((q) => P(q[0], q[1], q[2]));
    for (const f of [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]]) this.quad(v[f[0]], v[f[1]], v[f[2]], v[f[3]], col);
  }
  /** a parametric surface fn(u, v) -> [x, y, z] over nu x nv cells; cf(u, v) -> colour; skip(i, j) drops a cell */
  grid(nu, nv, fn, cf, skip) {
    const P = [];
    for (let i = 0; i <= nu; i++) { P.push([]); for (let j = 0; j <= nv; j++) P[i].push(fn(i / nu, j / nv, i, j)); }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      if (skip && skip(i, j)) continue;
      const col = cf((i + 0.5) / nu, (j + 0.5) / nv, i, j);
      this.quad(P[i][j], P[i + 1][j], P[i + 1][j + 1], P[i][j + 1], col);
    }
  }
  /** a short cylinder along z (base at z0), n sides */
  cyl(cx, cy, z0, r, h, col, n = 10) {
    for (let k = 0; k < n; k++) {
      const a = (k / n) * 6.2832, b = ((k + 1) / n) * 6.2832, A = [cx + Math.cos(a) * r, cy + Math.sin(a) * r], B = [cx + Math.cos(b) * r, cy + Math.sin(b) * r];
      this.quad([A[0], A[1], z0], [B[0], B[1], z0], [B[0], B[1], z0 + h], [A[0], A[1], z0 + h], col);
      this.tri([cx, cy, z0 + h], [A[0], A[1], z0 + h], [B[0], B[1], z0 + h], col);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(this.p.length / 3 * 2), 2));
    g.computeVertexNormals();
    return g;
  }
}
const hf = (n) => { const x = Math.sin(n * 12.9898 + 4.1) * 43758.5453; return x - Math.floor(x); };       // 0..1, deterministic
const sm = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const PAINT = [1, 1, 1], PLASTIC = [0.05, 0.05, 0.055], METAL = [0.38, 0.38, 0.4];
// paint scuffed: darker streaks and a worn edge
const scuff = (u, v, seed, edge = 0) => { const k = 1 - 0.38 * sm(0.55, 0.95, 0.5 + 0.5 * Math.sin(u * 9 + 2 * Math.sin(v * 6 + seed) + seed)) - 0.2 * edge; return [k, k, k]; };

// size of each kind's bounding box: [height of its resting pose, half extent (for the tilt lift)]
const DSIZE = { bumper: [0.2, 0.7], panel: [0.2, 0.42], mirror: [0.14, 0.13], glass: [0.06, 0.4], wing: [0.27, 0.55], trim: [0.06, 0.4], wheel: [0.2, 0.0], light: [0.14, 0.18], shard: [0.04, 0.2] };
const FLIPS = new Set(["bumper", "panel", "wing", "light", "trim", "mirror"]);          // may lie on their other face

function debrisGeometries() {
  const G = {};
  // bumper: a curved skin 1.5 m long whose ends wrap round the corners, a black lower valance, scuffed paint, a torn end,
  // a number-plate recess (frame + plate), two fog-light holes
  {
    const T = new Tris(), NU = 18, NV = 6;
    const surf = (u, v) => { const a = 2 * u - 1, b = 2 * v - 1; return [a * 0.75 + (u > 0.97 ? (hf(v * 9 + 1) - 0.5) * 0.12 : 0), b * 0.25 + 0.16 * a * a * a * a + 0.05 * a * a, 0.03 + 0.15 * (1 - b * b) * (1 - 0.55 * a * a) + (Math.abs(b) > 0.8 ? -0.012 : 0)]; };
    T.grid(NU, NV, surf, (u, v) => (v > 0.8 || v < 0.1 && u > 0.4 && u < 0.6 ? PLASTIC : scuff(u, v, 3, sm(0.8, 1, Math.abs(2 * u - 1)))), (i, j) => i === NU - 1 && j === 0 && hf(7) > 0.2);
    T.box(0, 0.04, 0.186, 0.215, 0.085, 0.003, PLASTIC);                                // the plate's frame
    T.box(0, 0.04, 0.19, 0.19, 0.065, 0.003, [0.85, 0.85, 0.8]);                         // the plate
    for (const x of [-0.52, 0.52]) T.box(x, 0.0, 0.128, 0.06, 0.04, 0.004, PLASTIC);     // fog-light holes
    T.box(0, 0.19, 0.098, 0.34, 0.03, 0.004, PLASTIC);                                   // intake slot
    G.bumper = T.geometry();
  }
  // panel: a crumpled door or wing panel, 0.9 x 0.7: a bulge, a crease ridge, one corner folded up, one corner torn off, a handle
  {
    const T = new Tris(), NU = 14, NV = 10;
    const surf = (u, v) => {
      const jx = (u < 0.01 || u > 0.99 || v < 0.01 || v > 0.99) ? (hf(u * 31 + v * 17) - 0.5) * 0.04 : 0;
      const rid = Math.max(0, 1 - Math.abs(v - (0.25 + 0.5 * u)) / 0.07);
      const fold = Math.max(0, u + 0.8 * v - 1.35) / 0.45;
      return [(u - 0.5) * 0.9 + jx, (v - 0.5) * 0.7 + jx * 0.6, 0.02 + 0.045 * (1 - (2 * v - 1) ** 2) + 0.06 * rid + 0.022 * Math.sin(u * 17 + v * 9) * sm(0.3, 0.8, u) + 0.16 * fold * fold];
    };
    T.grid(NU, NV, surf, (u, v, i, j) => (v > 0.88 ? PLASTIC : (u > 0.78 && v < 0.3) ? METAL : scuff(u, v, 9, sm(0.85, 1, Math.max(Math.abs(2 * u - 1), Math.abs(2 * v - 1))))),
      (i, j) => i >= NU - 2 && j <= 1 && (i + j > NU - 2 || hf(i * 3 + j) > 0.5));
    T.box(-0.18, 0.04, 0.09, 0.07, 0.016, 0.013, PLASTIC);                                // door handle
    G.panel = T.geometry();
  }
  // mirror: an egg-shaped housing lying on its side, the black glass on its face, the snapped stalk and a wire stub
  {
    const T = new Tris();
    T.grid(12, 8, (u, v) => { const t = u * 6.2832, p = v * Math.PI; return [0.115 * Math.cos(p), 0.078 * Math.sin(p) * Math.cos(t), 0.068 + 0.068 * Math.sin(p) * Math.sin(t)]; },
      (u, v) => (u > 0.5 && u < 1.0 ? [0.12, 0.12, 0.12] : PAINT));
    T.grid(10, 2, (u, v) => { const t = u * 6.2832, r = v * 0.058; return [0.108, r * Math.cos(t) * 1.15, 0.068 + r * Math.sin(t)]; }, () => [0.05, 0.06, 0.07]);
    T.box(-0.19, 0.0, 0.04, 0.09, 0.013, 0.013, PLASTIC, 0.12);                           // the stalk
    T.box(-0.285, 0.012, 0.04, 0.02, 0.022, 0.016, PLASTIC, 0.5);                         // its torn end
    T.box(-0.21, 0.03, 0.012, 0.07, 0.005, 0.005, [0.5, 0.1, 0.08], 0.7);                 // a wire
    G.mirror = T.geometry();
  }
  // glass: a scatter of small cubes, each lying however it fell, plus a few flat slivers
  {
    const T = new Tris();
    for (let k = 0; k < 16; k++) {
      const a = hf(k * 2 + 1) * 6.2832, d = Math.sqrt(hf(k * 2 + 2)) * 0.42, h = 0.014 + 0.026 * hf(k + 40);
      const yaw = hf(k + 70) * 6.2832, tilt = hf(k + 90) * 0.9, ex = [h, h * (0.6 + 0.6 * hf(k + 5)), h * 0.8];
      const lift = ex[0] * Math.sin(tilt) + ex[2] * Math.cos(tilt);
      const tone = 0.8 + 0.2 * hf(k + 11);
      T.box(Math.cos(a) * d, Math.sin(a) * d, lift, ex[0], ex[1], ex[2], [tone, tone, 1], yaw, tilt);
    }
    for (let k = 0; k < 4; k++) { const a = hf(k + 120) * 6.2832, d = 0.1 + 0.3 * hf(k + 130); T.box(Math.cos(a) * d, Math.sin(a) * d, 0.006, 0.05 + 0.03 * hf(k), 0.025, 0.004, [0.95, 0.95, 1], hf(k + 140) * 3); }
    G.glass = T.geometry();
  }
  // wing: a cambered blade 1.15 m wide on its back, painted end plates (one bitten), the mount stubs (one bent off short)
  {
    const T = new Tris(), W = 1.15;
    const prof = (t) => 0.012 + 0.034 * Math.sin(Math.PI * Math.pow(t, 0.8));
    T.grid(2, 10, (u, v) => [(u - 0.5) * W, (v - 0.5) * 0.3, prof(v)], (u, v) => (v < 0.18 ? PAINT : PLASTIC));
    T.grid(2, 10, (u, v) => [(u - 0.5) * W, (v - 0.5) * 0.3, 0.012], () => PLASTIC);
    T.box(0, 0.15, 0.03, W / 2, 0.006, 0.026, PLASTIC);                                   // the gurney flap
    for (const s of [-1, 1]) {
      const x = s * W / 2, z0 = 0.0;
      if (s < 0) T.quad([x, -0.17, z0], [x, 0.17, z0], [x, 0.17, 0.235], [x, -0.17, 0.13], PAINT);
      else T.quad([x, -0.17, z0], [x, 0.17, z0], [x, 0.17, 0.235], [x, 0.0, 0.26], PAINT), T.tri([x, -0.17, z0], [x, 0.0, 0.26], [x, -0.17, 0.12], PAINT);
      T.box(x + s * 0.004, 0.0, 0.1, 0.004, 0.13, 0.09, scuff(0.3, 0.3, 4)); 
    }
    T.box(-0.3, -0.04, 0.12, 0.022, 0.03, 0.1, PLASTIC, 0, 0.15);                         // a mount stub, snapped ragged
    T.box(-0.3, -0.04, 0.23, 0.012, 0.018, 0.012, METAL, 0.4, 0.5);
    T.box(0.3, -0.04, 0.06, 0.022, 0.03, 0.05, PLASTIC, 0, -0.4);                         // the other, bent over
    G.wing = T.geometry();
  }
  // trim: a wheel-arch strip, an arc 0.8 m long with a ribbed floor, a lip on its outer edge, clips, a torn end
  {
    const T = new Tris(), R = 0.45, A0 = -0.8, A1 = 0.85;
    const pt = (u, v, z) => { const a = A0 + (A1 - A0) * u, r = R + (v - 0.5) * 0.07; return [r * Math.cos(a) - R, r * Math.sin(a), z]; };
    T.grid(14, 2, (u, v, i) => pt(u, v, 0.012 + (i >= 14 ? 0.01 : 0)), () => PLASTIC, (i, j) => i === 13 && j === 0);
    T.grid(14, 1, (u, v) => pt(u, 1, v * 0.045), () => [0.07, 0.07, 0.075], (i) => i === 13 && hf(4) > 0.3);
    for (let k = 1; k < 13; k += 2) { const a = A0 + (A1 - A0) * (k / 14), p = pt(k / 14, 0.5, 0.02); T.box(p[0], p[1], p[2], 0.004, 0.03, 0.008, [0.1, 0.1, 0.105], a); }
    for (const k of [3, 9]) { const a = A0 + (A1 - A0) * (k / 14), p = pt(k / 14, 0.2, 0.03); T.box(p[0], p[1], p[2], 0.012, 0.012, 0.012, [0.12, 0.12, 0.13], a); }
    G.trim = T.geometry();
  }
  // wheel: a tyre lying flat (tread blocks, sidewall) and its five-spoke rim
  {
    const T = new Tris(), R = 0.255, r = 0.1;
    T.grid(24, 8, (u, v) => { const a = u * 6.2832, b = v * 6.2832; return [(R + r * Math.cos(b)) * Math.cos(a), (R + r * Math.cos(b)) * Math.sin(a), r + r * Math.sin(b) * 0.95]; },
      (u, v, i, j) => { const tread = j === 2 || j === 5 ? (i % 2 ? 0.06 : 0.028) : 0.04; return [tread, tread, tread * 1.05]; });
    T.cyl(0, 0, 0.04, 0.158, 0.03, [0.04, 0.04, 0.045], 16);                               // the dark barrel inside
    T.grid(18, 1, (u, v) => { const a = u * 6.2832, rr = 0.152 + v * 0.012; return [rr * Math.cos(a), rr * Math.sin(a), 0.12 + 0.01 * v]; }, () => [0.62, 0.62, 0.64]);
    for (let k = 0; k < 5; k++) { const a = (k / 5) * 6.2832 + 0.3; T.box(0.075 * Math.cos(a), 0.075 * Math.sin(a), 0.12, 0.078, 0.017, 0.007, [0.72, 0.72, 0.74], a); }
    T.cyl(0, 0, 0.115, 0.04, 0.018, [0.6, 0.6, 0.62], 10);
    G.wheel = T.geometry();
  }
  // light: a broken light cluster: a black housing, a red lens with a hole punched in it (reflector showing), an amber
  // indicator, loose lens fragments
  {
    const T = new Tris();
    T.box(0, 0, 0.045, 0.17, 0.065, 0.045, PLASTIC);
    T.box(0.05, 0.0, 0.01, 0.12, 0.085, 0.01, PLASTIC);
    T.grid(7, 3, (u, v) => [(u - 0.5) * 0.3 - 0.02, (v - 0.5) * 0.12, 0.088 + 0.032 * Math.sin(Math.PI * v) * (0.6 + 0.4 * Math.sin(Math.PI * u))],
      (u) => (u > 0.74 ? [0.95, 0.5, 0.06] : [0.82, 0.05, 0.05]), (i, j) => (i === 2 || i === 3) && j === 1);
    T.grid(4, 2, (u, v) => [(u - 0.5) * 0.1 - 0.02, (v - 0.5) * 0.04, 0.1 - 0.012 * Math.sin(Math.PI * v)], () => [0.7, 0.7, 0.72]);     // the exposed reflector
    T.box(0.26, 0.06, 0.006, 0.05, 0.03, 0.005, [0.82, 0.05, 0.05], 0.5); T.box(-0.24, -0.1, 0.006, 0.035, 0.022, 0.004, [0.82, 0.05, 0.05], 2.1);
    T.box(0.2, -0.13, 0.005, 0.03, 0.02, 0.004, [0.95, 0.5, 0.06], 1.0);
    G.light = T.geometry();
  }
  // shard: plastic splinters, mostly black, a few painted
  {
    const T = new Tris();
    for (let k = 0; k < 9; k++) {
      const a = hf(k + 200) * 6.2832, d = 0.05 + 0.26 * hf(k + 210), x = Math.cos(a) * d, y = Math.sin(a) * d, ang = hf(k + 220) * 6.2832, L = 0.05 + 0.13 * hf(k + 230), Wd = 0.015 + 0.03 * hf(k + 240);
      const ca = Math.cos(ang), sa = Math.sin(ang), z = 0.004 + 0.016 * hf(k + 250);
      const col = k % 3 === 0 ? PAINT : PLASTIC;
      T.tri([x + ca * L, y + sa * L, z * 0.5], [x - sa * Wd, y + ca * Wd, z], [x + sa * Wd * 0.6, y - ca * Wd * 0.6, z + 0.006], col);
      T.tri([x - ca * L * 0.5, y - sa * L * 0.5, z * 0.4], [x - sa * Wd, y + ca * Wd, z], [x + sa * Wd * 0.6, y - ca * Wd * 0.6, z + 0.006], col);
    }
    G.shard = T.geometry();
  }
  return G;
}

export class Obstacles {
  constructor(parent, stage) {
    this.parent = parent;
    this.group = new THREE.Group();
    this.group.name = "obstacles";
    parent.add(this.group);
    this.meshes = {};
    this.buildStatic(stage.obstacles || []);
    this.buildDebris();
  }

  buildStatic(list) {
    const G = geometries();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    const by = {};
    for (const k of KINDS) by[k] = [];
    for (const o of list) (by[o.kind] || by.rock).push(o);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const up = new THREE.Vector3(0, 0, 1);
    for (const k of KINDS) {
      const os = by[k];
      if (!os.length) continue;
      const mesh = new THREE.InstancedMesh(G[k], mat, os.length);
      os.forEach((o, i) => {
        // a log's root plate is at +x when o.root is set; with no key, either end (by id) may be the root end
        const flip = k === "log" && (o.root === undefined ? (o.id & 1) === 1 : !o.root);
        q.setFromAxisAngle(up, o.yaw + (k === "rock" || k === "boulder" ? o.id * 1.7 : 0) + (flip ? Math.PI : 0));
        p.set(o.x, o.y, o.z);
        if (k === "rock" || k === "boulder") s.set(o.r, o.r, Math.max(0.2, o.h / 1.1));       // base at the ground, sunk a touch
        else if (k === "log") { s.set(o.len, o.r, o.r); p.z += o.r * 0.95; }
        else if (k === "stump") s.set(o.r, o.r, o.h);
        else if (k === "bale") s.set(1, o.r, o.r);
        else s.set(o.len, 1, o.h);
        if (k === "rock" || k === "boulder") p.z -= 0.15 * o.r;
        m4.compose(p, q, s);
        mesh.setMatrixAt(i, m4);
      });
      mesh.instanceMatrix.needsUpdate = true;
      mesh.castShadow = k === "boulder" || k === "log" || k === "barrier";   // the small ones don't pay for a shadow draw
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.meshes[k] = mesh;
    }
  }

  buildDebris() {
    this.dgeo = debrisGeometries();
    this.dmat = {};
    for (const k of DKINDS) {
      this.dmat[k] = k === "glass"
        ? new THREE.MeshPhongMaterial({ color: 0xffffff, vertexColors: true, specular: 0xffffff, shininess: 220, transparent: true, opacity: 0.8, side: THREE.DoubleSide })
        : new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: k === "light" ? 0.35 : 0.55, metalness: 0.05, side: THREE.DoubleSide });
    }
    // the table of pieces, its sync with the server's deltas and the chunked instanced meshes live in debris.js; this file
    // owns how a piece looks (geometry) and where it lies (init / placeDebris)
    this.deb = new DebrisView({ parent: this.group, geos: this.dgeo, mats: this.dmat, init: (P) => this.initDebris(P), place: (...a) => this.placeDebris(...a) });
  }

  /** per-piece look, fixed by its id: a wobble, whether it lies on its other face, which way it is skewed and by how much */
  initDebris(P) {
    const id = P.id, big = DSIZE[P.kind] || DSIZE.panel;
    P.st = { wob: (id * 2.399) % 6.28, flip: FLIPS.has(P.kind) && (id * 7) % 3 === 0, ph: (id * 1.618) % 6.2832, tm: big[1] === 0 ? 0 : 0.04 + 0.08 * ((id * 0.381) % 1) };
  }

  /** write a piece's matrix: sc = the pop-in scale, age = seconds since it appeared. A piece at rest lies on one face (some
   *  kinds on their other face) a little skewed; in flight it tumbles. x y z yaw are already interpolated. */
  placeDebris(P, x, y, z, yaw, moving, sc, m4, age) {
    const { q, q2, p, s, zax, xax, ax } = DSCR;
    const st = P.st, dz = DSIZE[P.kind] || DSIZE.panel;
    q.setFromAxisAngle(zax, yaw);
    let lift;
    if (moving) {
      q2.setFromAxisAngle(xax, (age * 9 + st.wob) % 6.28); q.multiply(q2);
      lift = dz[0] * 0.5 * sc;
    } else {
      ax.set(Math.cos(st.ph), Math.sin(st.ph), 0);
      q2.setFromAxisAngle(ax, st.tm); q.multiply(q2);
      lift = dz[1] * Math.sin(st.tm) * sc;
      if (st.flip) { q2.setFromAxisAngle(xax, Math.PI); q.multiply(q2); lift += dz[0] * sc; }
    }
    // sim z is slightly above the ground (r * 0.25); the meshes are built on z = 0 and rest on it
    p.set(x, y, z - P.r * 0.25 + lift);
    s.set(sc, sc, sc);
    m4.compose(p, q, s);
  }

  /** each snapshot's debris block ({e, n, r, w, d}: see debris.js); t = the snapshot's sim time; fetchJson(path) -> Promise */
  debrisSync(block, t, fetchJson) { this.deb.sync(block, t, fetchJson); }

  /** every frame: t = the render time (sim s), cam = the camera position. Only pieces that change are rewritten. */
  setDebris(snaps, t, cam) { this.deb.update(t, cam || CAM0); }

  dispose() {
    this.parent.remove(this.group);
    this.group.traverse((m) => { m.geometry?.dispose(); m.material?.dispose?.(); });
  }
}
