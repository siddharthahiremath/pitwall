// The strip: a night-race street-circuit city around the track (built from venue.js, after the stands and paddock).
// Real-scale casino resorts packed along both sides (a greedy walk takes the biggest frontage that fits: 80-250 m
// podiums, 14-24 m tall, with 1-3 towers of 100-230 m: hotel slabs, Y-wings, crescents, round, stepped and twin
// towers with designed tops), an LED sphere arena at real size, a ~335 m observation tower, a neon pylon sign, the
// diamond welcome sign, LED billboards that cycle their ads, low casinos, open-deck parking garages, lots with parked
// cars, pool decks and palms by the buildings, and a dense street grid out to the desert. Everything is generic: no
// real resort names or logos. Every building stands on the ground (towers rise through their podiums).
//
// Draw calls: the solid structure goes into venue.js's merged mesh (misc) and its aprons into its flat mesh, so the
// city itself adds one facade mesh (procedural windows in the shader: lit / unlit per window, faded to their average
// when a window gets smaller than a pixel), one neon mesh, one LED-sign mesh (one atlas; the billboards step through
// their ads on the shader clock), one parking-lot mesh and the sphere. Palms, shade trees and parked cars are
// instanced. Street lighting and contact shadows use two more meshes. Spectators share the stands' LOD renderer.
//
// Placement uses venue.js's footprint test (fpOK: clear of the circuit, the pit lane and everything already placed).
// Tall parts also keep >= W + 52 m from every part of the centre line, so the heli camera (42 m up, <= ~50 m off the
// line) never ends up inside a tower.
import * as THREE from "three";
import { streets } from "./city-streets.js";
import { datePalm } from "./date-palm.js";
import { architecture } from "./city-architecture.js";
import { facadeMaterial } from "./city-facade.js";
import { outerDistricts } from "./city-skyline.js";
import { rng } from "./photoreal.js";

const HASH = "float cityH(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }";
const NEON = [0xff2bd6, 0x22e8ff, 0xffc53a, 0xff3048, 0x9a4dff, 0x3dff8a, 0xfff3d6, 0xff7a1a];
const BODY = [0xf2efe8, 0xe9e4d8, 0xd9cdb4, 0xc8a46a, 0x8a6a45, 0x3d4652, 0x2c3440, 0xb9c0c8, 0xf4f1ea, 0xe6dcc8];

export function buildCity(C) {
  const { scene, T, cl, W, rnd, rigidAt, Frame, Acc, fpOK, fpTake, nearCl, misc, flat, addMesh, std, layer, PHOTO, MOBILE, time } = C;
  const n = cl.length, TT = time || { value: 0 };
  const night = C.lamps || { value: C.night ? 1 : 0 };
  const st = { resorts: 0, towers: 0, garages: 0, obs: 0, fill: 0, lowrise: 0, lots: 0, palms: 0, boards: 0, cars: 0, sphere: 0, pylon: 0, welcome: 0, at: {} };   // at: landmark positions (three x, z), for test shots
  const pick = (a) => a[(rnd() * a.length) | 0];
  const rr = (a, b) => a + (b - a) * rnd();
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const [x, y] of cl) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  const CX = (x0 + x1) / 2, CZ = -(y0 + y1) / 2, span = Math.max(x1 - x0, y1 - y0);
  const curvW = (i, k) => { let s = 0; for (let j = -k; j <= k; j++) s += Math.abs(T.curvature[((i + j) % n + n) % n]); return s; };

  // ------------------------------------------------------------------ accumulators
  class FAcc extends Acc {   // facade: + per-vertex window style (pitch x, floor height, lit fraction, kind)
    constructor() { super(true); this.s = []; this.cur = [1.8, 3.4, 0.5, 0]; }
    push(v, nn, k, uv) { super.push(v, nn, k, uv); this.s.push(this.cur[0], this.cur[1], this.cur[2], this.cur[3]); }
    mesh(mat) {
      const m = super.mesh(mat), g = m.geometry;
      g.setAttribute("fuv", g.getAttribute("uv")); g.deleteAttribute("uv");
      g.setAttribute("sty", new THREE.Float32BufferAttribute(this.s, 4));
      return m;
    }
  }
  const fac = new FAcc(), neon = new Acc(false), signs = new Acc(true), lots = new Acc(true);
  const palms = [], cars = [];
  const street = streets(C, neon, cars, night);
  const model = architecture({ misc, neon, Frame, nearCl, MOBILE });

  // ------------------------------------------------------------------ geometry helpers (local frame polygons, [x, z])
  const world = (f, poly) => poly.map(([x, z]) => { const m = f.M(x, 0, z); return [m[0], m[2]]; });
  const area = (P) => { let a = 0; for (let k = 0; k < P.length; k++) { const p = P[k], q = P[(k + 1) % P.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  function edges(P, fn) {   // fn(a, b, outward normal, length) per edge of a world polygon
    const s = area(P) >= 0 ? 1 : -1;
    for (let k = 0; k < P.length; k++) {
      const a = P[k], b = P[(k + 1) % P.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 1e-4) continue;
      fn(a, b, [s * (b[1] - a[1]) / L, -s * (b[0] - a[0]) / L], L);
    }
  }
  function walls(P, ya, yb, sty, col, u = rnd() * 400, origin = 0) {   // windowed walls around a world polygon
    C.buildings?.push([P, yb]);
    glazing(P, ya, yb, sty, col, u, origin);
  }
  function glazing(P, ya, yb, sty, col, u, origin = 0) {
    fac.cur = sty;
    edges(P, (a, b, o, L) => {
      const mx = (a[0] + b[0]) / 2 - o[0] * 5, mz = (a[1] + b[1]) / 2 - o[1] * 5;
      fac.quad([a[0], ya, a[1]], [b[0], ya, b[1]], [b[0], yb, b[1]], [a[0], yb, a[1]], col, [mx, (ya + yb) / 2, mz], [[u, ya - origin], [u + L, ya - origin], [u + L, yb - origin], [u, yb - origin]]);
      u += L;
    });
  }
  function solidWalls(A, P, ya, yb, col, out = 0) {   // plain walls (parapets, podiums, neon bands when out > 0)
    edges(P, (a, b, o) => {
      const ax = a[0] + o[0] * out, az = a[1] + o[1] * out, bx = b[0] + o[0] * out, bz = b[1] + o[1] * out;
      A.quad([ax, ya, az], [bx, ya, bz], [bx, yb, bz], [ax, yb, az], col, [(ax + bx) / 2 - o[0] * 5, (ya + yb) / 2, (az + bz) / 2 - o[1] * 5]);
    });
  }
  function roof(P, y, col) {   // convex polygon cap
    let cx = 0, cz = 0; for (const p of P) { cx += p[0] / P.length; cz += p[1] / P.length; }
    for (let k = 0; k < P.length; k++) { const a = P[k], b = P[(k + 1) % P.length]; misc.tri([cx, y, cz], [a[0], y, a[1]], [b[0], y, b[1]], col, [cx, y - 10, cz]); }
  }
  const rect = (xa, xb, za, zb) => [[xa, za], [xb, za], [xb, zb], [xa, zb]];
  const circ = (x, z, r, seg) => { const p = []; for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2; p.push([x + Math.cos(a) * r, z + Math.sin(a) * r]); } return p; };
  const rot = (poly, cx, cz, a) => poly.map(([x, z]) => [cx + x * Math.cos(a) - z * Math.sin(a), cz + x * Math.sin(a) + z * Math.cos(a)]);
  const rectPts = (f, xa, xb, za, zb, step = 4) => {
    const pts = [], nx = Math.max(1, Math.ceil((xb - xa) / step)), nz = Math.max(1, Math.ceil((zb - za) / step));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) { const m = f.M(xa + (xb - xa) * i / nx, 0, za + (zb - za) * j / nz); pts.push([m[0], m[2]]); }
    return pts;
  };
  const farFrom = (pts, r) => pts.every(([X, Z]) => !nearCl(X, -Z, r));
  const TALL = W + 52;
  // generated tracks get view3d.js's covered footbridge after this runs: find the straight it will pick (same test) and
  // keep the city off its stair towers, so the bridge still finds its spot
  const keep = [];
  if (T.id?.startsWith("gen-") && C.clearOf && C.at3) {
    const tw = W + 6;
    for (let i = Math.floor(n * 0.32); i < n * 0.76; i += 4) {
      if (T.curvature.slice(i - 20, i + 21).some((k) => Math.abs(k) > 0.0015)) continue;
      const ends = [-tw, tw].map((d) => C.at3(i, d));
      if (!ends.every(([X, Z]) => C.clearOf(X, -Z, tw - 2))) continue;
      for (const [X, Z] of ends) keep.push([X, Z, tw + 8]);
      break;
    }
  }
  const ok = (pts, rc, rp, ro) => fpOK(pts, rc, rp, ro) && !pts.some(([X, Z]) => keep.some((k) => Math.hypot(X - k[0], Z - k[1]) < k[2]));

  // ------------------------------------------------------------------ footprint tests for big parts
  // big footprints are sampled every FS = 8 m and tested with an occupancy radius RO = 6 m: a sample inside any taken
  // footprint is then always within ~5.7 m of one of its samples (big or small), so the coarse test still catches overlaps
  const RO = 6, FS = 8, ds = T.length / n;
  const quick = (f, xa, xb, za, zb) => [[xa, za], [xb, za], [xa, zb], [xb, zb], [(xa + xb) / 2, (za + zb) / 2]].map(([x, z]) => { const m = f.M(x, 0, z); return [m[0], m[2]]; });
  function tryFP(f, xa, xb, za, zb, rc, rp = 30) {   // footprint samples if the rect is free (corners first: most misses fail there), else null
    if (!ok(quick(f, xa, xb, za, zb), rc, rp, RO)) return null;
    const pts = rectPts(f, xa, xb, za, zb, FS);
    return ok(pts, rc, rp, RO) ? pts : null;
  }
  const ctr = (P) => { let cx = 0, cz = 0; for (const p of P) { cx += p[0] / P.length; cz += p[1] / P.length; } return [cx, cz]; };
  const scaleP = (P, kx, kz = kx) => { const [cx, cz] = ctr(P); return P.map(([x, z]) => [cx + (x - cx) * kx, cz + (z - cz) * kz]); };
  const bbox = (Ps) => { let a = 1e9, b = -1e9, c = 1e9, d = -1e9; for (const P of Ps) for (const [x, z] of P) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, z); d = Math.max(d, z); } return [a, b, c, d]; };
  const chamf = (xa, xb, za, zb, c) => [[xa + c, za], [xb - c, za], [xb, za + c], [xb, zb - c], [xb - c, zb], [xa + c, zb], [xa, zb - c], [xa, za + c]];
  const rounded = (xa, xb, za, zb, r, k = 3) => { const P = []; for (const [cx, cz, a0] of [[xb - r, za + r, -Math.PI / 2], [xb - r, zb - r, 0], [xa + r, zb - r, Math.PI / 2], [xa + r, za + r, Math.PI]]) for (let j = 0; j <= k; j++) { const a = a0 + j / k * Math.PI / 2; P.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]); } return P; };
  const plan = (xa, xb, za, zb, q = rnd()) => { const m = Math.min(xb - xa, zb - za); return q < 0.4 ? rect(xa, xb, za, zb) : q < 0.72 ? chamf(xa, xb, za, zb, m * rr(0.1, 0.22)) : rounded(xa, xb, za, zb, m * rr(0.18, 0.45)); };   // square, chamfered or rounded corners
  const shuffle = (a) => { for (let k = a.length - 1; k > 0; k--) { const j = (rnd() * (k + 1)) | 0; [a[k], a[j]] = [a[j], a[k]]; } return a; };

  // a building body (any convex prism) with a parapet, a neon crown band, roof plant
  function prism(P, ya, yb, sty, body, { crown = null, parapet = 2.2, plant = true } = {}) {
    const glazing = model.tower(P, ya, yb, sty, body, crown);
    walls(glazing, ya, yb, sty, body);
    solidWalls(misc, P, yb, yb + parapet, body);
    roof(P, yb + 0.2, 0x56585d);
    if (crown != null) { solidWalls(neon, P, yb - 2.4, yb - 1.2, crown, 0.35); solidWalls(neon, P, yb + parapet - 0.5, yb + parapet, crown, 0.12); }
    if (plant && P.length >= 4 && yb - ya > 30) {
      const [cx, cz] = ctr(P);
      model.plant(Frame.rigid(cx, cz, [0, 1], 10), -3, -2.5, yb, 6, 5, 3.4, 0x8d939b);
    }
  }
  // a designed top over a flat roof at H (local polygon Pl): 0 plant screen, 1 helipad, 2 open fin crown, 3 lit glass lantern
  function crownTop(f, Pl, H, crown, t) {
    const [cx, cz] = ctr(Pl), [xa, xb, za, zb] = bbox([Pl]), r = Math.min(11, Math.min(xb - xa, zb - za) / 2 - 2);
    if (t === 1 && r < 7) t = 0;
    if (t === 0) {
      const Q = world(f, scaleP(Pl, 0.6, 0.55));
      solidWalls(misc, Q, H, H + 8, 0x454c54);
      roof(Q, H + 8, 0x4a4e55);
      for (const y of [3, 4.4, 5.8]) solidWalls(misc, Q, H + y, H + y + 0.48, 0xa2a4a1, 0.24);
      solidWalls(neon, Q, H + 7.2, H + 8, crown, 0.12);
      model.plant(f, cx - 4, cz - 2, H + 8, 8, 4, 2.3, 0x777a80);
      misc.beam([cx + 4, H + 8, cz], [cx + 4, H + 21, cz], 0.48, 0x868c90);
      neon.frame(f).beam([cx + 4, H + 21, cz], [cx + 4, H + 22, cz], 0.68, 0xff3932);
    } else if (t === 1) {
      misc.frame(f);
      for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) misc.box(cx + dx * r * 0.5 - 0.4, cx + dx * r * 0.5 + 0.4, H + 0.2, H + 3.4, cz + dz * r * 0.5 - 0.4, cz + dz * r * 0.5 + 0.4, 0x7a7f86);
      misc.cyl(cx, cz, H + 3.4, H + 3.9, r, 20, 0x34373c); misc.cyl(cx, cz, H + 3.9, H + 3.97, r - 1.2, 20, 0xe8e6dc); misc.cyl(cx, cz, H + 3.97, H + 4.04, r - 1.9, 20, 0x3a3d42);
      const s = r * 0.32;
      for (const x of [cx - s, cx + s - 0.8]) misc.box(x, x + 0.8, H + 4.04, H + 4.1, cz - s * 1.2, cz + s * 1.2, 0xe8e6dc);
      misc.box(cx - s, cx + s, H + 4.04, H + 4.1, cz - 0.4, cz + 0.4, 0xe8e6dc);
      neon.frame(f); neon.cyl(cx, cz, H + 3.4, H + 3.8, r + 0.15, 20, 0x3dff8a);
    } else if (t === 2) {
      model.crest(f, Pl, H, cx, xb - xa, crown);
      const Q = world(f, scaleP(Pl, 0.75));
      walls(Q, H, H + 10, [1.8, 5, 0.52, 4], 0x555862, 0, H);
      roof(Q, H + 10, 0x414349);
    } else {
      prism(world(f, scaleP(Pl, 0.72, 0.7)), H, H + 12, style(6), 0x9aa0a8, { crown, parapet: 1, plant: false });
    }
  }
  const topKind = () => pick([0, 0, 0, 1, 2, 2, 3, 3]);
  function neonLogo(f, x, y, z, s, col, shape) {   // generic crown emblem on a facade: diamond, star or ring of neon tube
    neon.frame(f);
    const pts = shape === 0 ? [[0, 1], [0.75, 0], [0, -1], [-0.75, 0]] : shape === 1 ? Array.from({ length: 10 }, (_, k) => { const a = k / 10 * Math.PI * 2, r = k % 2 ? 0.42 : 1; return [Math.sin(a) * r, Math.cos(a) * r]; }) : Array.from({ length: 14 }, (_, k) => { const a = k / 14 * Math.PI * 2; return [Math.sin(a), Math.cos(a)]; });
    for (let k = 0; k < pts.length; k++) { const a = pts[k], b = pts[(k + 1) % pts.length]; neon.beam([x + a[0] * s, y + a[1] * s, z], [x + b[0] * s, y + b[1] * s, z], 0.6, col); }
  }
  // LED sign quad facing -z (towards the track) or +z, uv rect [u0, v0, u1, v1] in the atlas
  function sign(f, xa, xb, ya, yb, z, dir, r) {
    const [u0, v0, u1, v1] = r, uv = dir < 0 ? [[u1, v0], [u0, v0], [u0, v1], [u1, v1]] : [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    signs.quad(f.M(xa, ya, z), f.M(xb, ya, z), f.M(xb, yb, z), f.M(xa, yb, z), 0xffffff, f.M((xa + xb) / 2, (ya + yb) / 2, z - dir * 10), uv);
  }
  const PX = 1 / 2048, ins = 3 * PX;
  const AD_L = (k) => [0.5 + ins, 1 - (k % 8 + 1) / 8 + ins, 1 - ins, 1 - (k % 8) / 8 - ins];          // landscape ads (4:1), right half
  const AD_P = (k) => [(k % 4) / 8 + ins, ins, (k % 4 + 1) / 8 - ins, 0.5 - ins];                       // portrait ads (1:4), bottom left
  const R_PYLON = [ins, 0.5 + ins, 0.25 - ins, 1 - ins], R_WELCOME = [0.25 + ins, 0.75 + ins, 0.5 - ins, 1 - ins], R_SQUARE = [0.25 + ins, 0.59375 + ins, 0.5 - ins, 0.75 - ins];
  function shopSign(f, x, y, z, k) {
    const u = 0.25 + (k % 2) / 8, v = 0.5 + Math.floor(k / 2) / 32;
    sign(f, x - 3.6, x + 3.6, y - 0.79, y + 0.79, z, -1, [u + ins, v + ins, u + 0.125 - ins, v + 0.03125 - ins]);
  }

  function palm(X, Z, s, Y = 0) { palms.push(X, Z, s, rnd() * Math.PI * 2, Y); }
  function palmRow(f, xa, xb, z, gap = 9, canopy = null) {
    for (let x = xa; x <= xb + 0.01; x += gap) {
      const u = x + rr(-0.8, 0.8), v = z + rr(-0.6, 0.6);
      // Bring the row forward at a drop-off so trunks clear the roof.
      const treeZ = canopy && Math.abs(u - canopy.cx) < canopy.half + 1 ? canopy.front : v;
      const m = f.M(u, 0, treeZ);
      if (!nearCl(m[0], -m[2], W + 5)) palm(m[0], m[2], rr(9.5, 15));
    }
  }
  function lot(f, xa, xb, za, zb, withCars, y = 0.03) {   // striped parking lot (bays 2.7 m x 5.5 m, back to back, 7 m aisles: an 18 m repeat)
    const U = (x) => x / 21.6, V = (z) => z / 18;
    lots.quad(f.M(xa, y, za), f.M(xb, y, za), f.M(xb, y, zb), f.M(xa, y, zb), 0xffffff, f.M((xa + xb) / 2, y - 10, (za + zb) / 2), [[U(xa), V(za)], [U(xb), V(za)], [U(xb), V(zb)], [U(xa), V(zb)]]);
    st.lots++;
    if (!withCars) return;
    const ez = f.N(0), yaw = Math.atan2(ez[0], ez[1]);
    for (let z = Math.ceil(za / 18) * 18; z + 18 <= zb + 0.01; z += 18) for (const zr of [2.75, 15.25]) {
      for (let x = Math.ceil(xa / 2.7) * 2.7 + 1.35; x < xb - 1.3; x += 2.7) {
        if (rnd() > 0.62) continue;
        const m = f.M(x, 0, z + zr); cars.push(m[0], m[2], yaw + (rnd() < 0.5 ? 0 : Math.PI) + rr(-0.05, 0.05), (rnd() * 9) | 0, y);
      }
    }
  }
  function cone(f, cx, cz, y0, r0, y1, seg, col) {   // the underside of a pod: a cone from a ring (y0, r0) down to a point on the axis at y1
    const c = f.M(cx, 0, cz);
    for (let k = 0; k < seg; k++) {
      const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2;
      misc.tri([c[0] + Math.cos(a0) * r0, y0, c[2] + Math.sin(a0) * r0], [c[0] + Math.cos(a1) * r0, y0, c[2] + Math.sin(a1) * r0], [c[0], y1, c[2]], col, [c[0], y0 + 5, c[2]]);
    }
  }

  // ------------------------------------------------------------------ facades
  // window styles [pitch x, floor height, lit fraction, kind]: 0 office curtain wall (mullions, spandrels, fins), 1 hotel
  // (4 m room bays, 3.05 m floors), 2 punched windows, 3 open parking decks, 4 bronze curtain wall, 5 ribbon windows,
  // 6 shopfront / casino glazing (big panes, always lit at night)
  const style = (kind) => kind === 1 ? [rr(3.8, 4.2), rr(3.0, 3.12), rr(0.28, 0.55), 1] : kind === 2 ? [3.2, 3.3, rr(0.3, 0.55), 2] : kind === 3 ? [7.5, 3.1, 1, 3]
    : kind === 5 ? [rr(3, 5), rr(3.4, 3.8), rr(0.25, 0.5), 5] : kind === 6 ? [3.0, 5.5, 1, 6] : [rr(1.5, 1.8), rr(3.8, 4.1), rr(0.22, 0.5), kind];

  // ------------------------------------------------------------------ towers (every one stands on the ground: it rises through its podium)
  function slab(f, xc, zc, L, d, H) {   // double-loaded hotel slab (rooms both sides of a corridor), maybe a set-back top
    const kind = pick([1, 1, 1, 0, 4, 5]), body = pick(BODY), crown = pick(NEON), sty = style(kind), q = rnd();
    const Pl = plan(xc - L / 2, xc + L / 2, zc - d / 2, zc + d / 2, q), set = rnd() < 0.4, Hs = set ? H * rr(0.78, 0.9) : H;
    prism(world(f, Pl), 0, Hs, sty, body, { crown: set ? null : crown, plant: false });
    let Pt = Pl;
    if (set) { Pt = scaleP(Pl, rr(0.55, 0.75), 0.86); prism(world(f, Pt), Hs, H, sty, body, { crown, plant: false }); }
    crownTop(f, Pt, H, crown, topKind());
    const sw = rr(9, 13), sx = xc + (rnd() < 0.5 ? -1 : 1) * (L / 2 - 16 - sw / 2), yt = Hs - 5;   // vertical name sign near the top of the street face
    misc.frame(f).box(sx - sw / 2 - 0.6, sx + sw / 2 + 0.6, yt - sw * 4 - 0.6, yt + 0.6, zc - d / 2 - 0.6, zc - d / 2 + 0.2, 0x15171b);
    sign(f, sx - sw / 2, sx + sw / 2, yt - sw * 4, yt, zc - d / 2 - 0.65, -1, AD_P((rnd() * 4) | 0));
    if (q < 0.4) { neon.frame(f); for (const x of [xc - L / 2, xc + L / 2]) neon.box(x - 0.35, x + 0.35, 0, Hs, zc - d / 2 - 0.4, zc - d / 2 + 0.3, crown); }
    else neonLogo(f, xc, H - 10, zc - d * (set ? 0.43 : 0.5) - 0.6, 7, crown, (rnd() * 3) | 0);
  }
  const wingPolys = (L, t, flip) => (flip ? [-Math.PI / 2, Math.PI / 6, 5 * Math.PI / 6] : [Math.PI / 2, -Math.PI / 6, 7 * Math.PI / 6]).map((a) => [a, rot(rect(0, L, -t / 2, t / 2), 0, 0, a)]);
  function wing(f, ox, oz, L, t, H, flip) {   // Y plan: three wings round a core, each stepping down towards its tip
    const kind = pick([1, 1, 5, 0]), body = pick(BODY), crown = pick(NEON), sty = style(kind);
    const tr = (P) => world(f, P.map(([x, z]) => [x + ox, z + oz]));
    wingPolys(L, t, flip).forEach(([a], k) => {
      const Hk = H - k * rr(6, 16), cut = L * rr(0.5, 0.68);
      prism(tr(rot(rect(t * 0.3, cut, -t / 2, t / 2), 0, 0, a)), 0, Hk, sty, body, { crown, plant: false });
      const lower = Hk - rr(12, 30);
      prism(tr(rot(rect(cut, L, -t / 2, t / 2), 0, 0, a)), 0, lower, sty, body, { crown, plant: false });
      // The two recessed window lines meet at a solid service core.
      const joint = tr(rot(rect(cut - 2.3, cut + 2.3, -t / 2 + 0.5, t / 2 - 0.5), 0, 0, a));
      solidWalls(misc, joint, 0, lower, 0x525c68);
      roof(joint, lower, 0x525c68);
    });
    const core = circ(ox, oz, t * 0.62, 8);
    prism(world(f, core), 0, H + 6, sty, body, { crown, plant: false });
    crownTop(f, core, H + 6, crown, pick([0, 3]));
  }
  function curve(f, xc, zb, R, half, th, H) {   // a crescent, its hollow towards the track (zb: its back)
    const seg = 18, cz = zb - R, kind = pick([1, 4, 5, 0]), body = pick(BODY), crown = pick(NEON);
    const arc = (r) => Array.from({ length: seg + 1 }, (_, k) => { const a = Math.PI / 2 - half + 2 * half * k / seg; return [xc + Math.cos(a) * r, cz + Math.sin(a) * r]; });
    const Po = world(f, arc(R)), Pi = world(f, arc(R - th));
    const outline = Po.concat([...Pi].reverse());
    C.buildings?.push([outline, H]);
    fac.cur = style(kind); let u = rnd() * 400;
    const glass = model.tower(outline, 0, H, fac.cur, body, crown);
    const outer = glass.slice(0, seg + 1), inner = glass.slice(seg + 1).reverse();
    const quadW = (a, b, out) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]); fac.quad([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [a[0], H, a[1]], body, [(a[0] + b[0]) / 2 - out[0] * 5, H / 2, (a[1] + b[1]) / 2 - out[1] * 5], [[u, 0], [u + L, 0], [u + L, H], [u, H]]); u += L; };
    const c0 = f.M(xc, 0, cz); const outOf = (p, s) => { const dx = p[0] - c0[0], dz = p[1] - c0[2], l = Math.hypot(dx, dz) || 1; return [s * dx / l, s * dz / l]; };
    for (let k = 0; k < seg; k++) {
      quadW(outer[k], outer[k + 1], outOf(Po[k], 1)); quadW(inner[k], inner[k + 1], outOf(Pi[k], -1));
      misc.quad([Po[k][0], H + 0.2, Po[k][1]], [Po[k + 1][0], H + 0.2, Po[k + 1][1]], [Pi[k + 1][0], H + 0.2, Pi[k + 1][1]], [Pi[k][0], H + 0.2, Pi[k][1]], 0x4a4e55, [Po[k][0], H - 10, Po[k][1]]);
      for (const [P, s, y0, y1] of [[Po, 1, H, H + 2.2], [Pi, -1, H, H + 2.2]]) { const oi = outOf(P[k], s), oj = outOf(P[k + 1], s); misc.quad([P[k][0], y0, P[k][1]], [P[k + 1][0], y0, P[k + 1][1]], [P[k + 1][0], y1, P[k + 1][1]], [P[k][0], y1, P[k][1]], body, [(P[k][0] + P[k + 1][0]) / 2 - (oi[0] + oj[0]) * 5, y0, (P[k][1] + P[k + 1][1]) / 2 - (oi[1] + oj[1]) * 5]); }
      const oi = outOf(Pi[k], -1), oj = outOf(Pi[k + 1], -1);
      neon.quad([Pi[k][0] + oi[0] * 0.4, H - 2.2, Pi[k][1] + oi[1] * 0.4], [Pi[k + 1][0] + oj[0] * 0.4, H - 2.2, Pi[k + 1][1] + oj[1] * 0.4], [Pi[k + 1][0] + oj[0] * 0.4, H - 1.0, Pi[k + 1][1] + oj[1] * 0.4], [Pi[k][0] + oi[0] * 0.4, H - 1.0, Pi[k][1] + oi[1] * 0.4], crown, [c0[0], H, c0[2]]);
    }
    for (const k of [0, seg]) { const a = outer[k], b = inner[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]); const o = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], c = f.M(xc, 0, zb - th / 2), s = (m[0] - c[0]) * o[0] + (m[1] - c[2]) * o[1] > 0 ? 1 : -1; quadW(a, b, [o[0] * s, o[1] * s]); }
    neonLogo(f, xc, H - 12, zb - th - 0.6, 8, crown, (rnd() * 3) | 0);
  }
  function round(f, xc, zc, r, H) {   // a round tower with a lit band, a drum and a spire
    const P = world(f, circ(xc, zc, r, 24)), crown = pick(NEON);
    prism(P, 0, H, style(pick([1, 0, 4])), pick(BODY), { crown, plant: false });
    solidWalls(neon, P, H * 0.5, H * 0.5 + 0.9, crown, 0.3);
    const lounge = world(f, circ(xc, zc, r * 0.7, 18));
    walls(lounge, H, H + 10, [2, 5, 0.76, 0], 0x93989d, 0, H);
    misc.frame(f); misc.cyl(xc, zc, H + 10, H + 10.9, r * 0.84, 18, 0x92979d);
    const ribs = H > 155 ? 8 : 0;
    for (let i = 0; i < ribs; i++) {
      const a = i * Math.PI / 4;
      misc.beam([xc + r * 0.68 * Math.cos(a), H + 10.9, zc + r * 0.68 * Math.sin(a)],
        [xc, H + 23, zc], 0.55, 0x979da4);
    }
    if (ribs) {
      misc.beam([xc, H + 10, zc], [xc, H + 40, zc], 0.9, 0xcfd3d8);
      neon.frame(f).beam([xc, H + 35, zc], [xc, H + 41, zc], 1.3, crown);
    } else {
      misc.cyl(xc, zc, H + 10.9, H + 14, r * 0.46, 16, 0x555d63);
      neon.frame(f).cyl(xc, zc, H + 14, H + 14.52, r * 0.47, 16, crown);
    }
  }
  function stepped(f, xc, zc, w, d, H) {   // a wedding-cake tower: three set-back tiers
    const kind = pick([5, 2, 0, 1]), body = pick(BODY), crown = pick(NEON), q = rnd(); let yb = 0, P = null;
    for (const k of [0.5, 0.78, 1]) {
      P = plan(xc - w / 2, xc + w / 2, zc - d / 2, zc + d / 2, q); const yt = H * k;
      prism(world(f, P), yb, yt, style(kind), body, { crown, parapet: 1.4, plant: false }); yb = yt; w *= 0.74; d *= 0.8;
    }
    crownTop(f, P, H, crown, topKind());
    neonLogo(f, xc, H - 8, zc - d / 0.8 / 2 - 0.6, 5.5, crown, 2);
  }
  function twin(f, xc, zc, tw, gap, d, H) {   // twin towers joined by a sky bridge carrying a sign
    const kind = pick([0, 4, 1]), body = pick(BODY), crown = pick(NEON), H2 = H * rr(0.84, 0.96), q = rnd(), t = topKind();
    for (const [s, h] of [[-1, H], [1, H2]]) { const x = xc + s * (gap + tw) / 2, P = plan(x - tw / 2, x + tw / 2, zc - d / 2, zc + d / 2, q); prism(world(f, P), 0, h, style(kind), body, { crown, plant: false }); crownTop(f, P, h, crown, t); }
    const yb = H2 * 0.62, sw = Math.min(12, gap - 3, (H2 - yb - 12) / 4);
    model.skybridge(f, xc, zc, gap, yb, crown, sw, sw * 4);
    sign(f, xc - sw / 2, xc + sw / 2, yb + 9.3, yb + 9.3 + sw * 4, zc - 4.76, -1, AD_P((rnd() * 4) | 0));
  }
  // tower plans: fit a tower into a slot bw wide; returns its local footprint size and a builder (front edge at za)
  const PLANS = {
    slab(bw) { const L = Math.min(rr(110, 190), bw); if (L < 100) return null; const d = rr(22, 26); return { w: L, d, go: (f, xc, za, H) => slab(f, xc, za + d / 2, L, d, H) }; },
    wing(bw) {
      const t = rr(20, 24), flip = rnd() < 0.35; let L = rr(55, 85), B;
      for (;;) { B = bbox(wingPolys(L, t, flip).map((p) => p[1])); if (B[1] - B[0] <= bw || L < 50) break; L *= 0.94; }
      if (L < 50) return null;
      return { w: B[1] - B[0], d: B[3] - B[2], go: (f, xc, za, H) => wing(f, xc - (B[0] + B[1]) / 2, za - B[2], L, t, H, flip) };
    },
    curve(bw) {
      const th = rr(22, 26), half = rr(0.38, 0.55); let R = rr(150, 230) / (2 * half);
      if (2 * R * Math.sin(half) > bw) R = bw / (2 * Math.sin(half));
      if (2 * R * half < 130) return null;
      const d = R - (R - th) * Math.cos(half);
      return { w: 2 * R * Math.sin(half), d, go: (f, xc, za, H) => curve(f, xc, za + d, R, half, th, H) };
    },
    round(bw) { const r = rr(20, 25); if (2 * r > bw) return null; return { w: 2 * r, d: 2 * r, go: (f, xc, za, H) => round(f, xc, za + r, r, H) }; },
    stepped(bw) { const w = Math.min(rr(62, 85), bw), d = rr(34, 44); if (w < 55) return null; return { w, d, go: (f, xc, za, H) => stepped(f, xc, za + d / 2, w, d, H) }; },
    twin(bw) { const gap = rr(16, 26), d = rr(26, 32); let tw = rr(45, 60); if (2 * tw + gap > bw) tw = (bw - gap) / 2; if (tw < 38) return null; return { w: 2 * tw + gap, d, go: (f, xc, za, H) => twin(f, xc, za + d / 2, tw, gap, d, H) }; },
  };
  const TKEYS = ["slab", "slab", "wing", "curve", "round", "stepped", "twin", "slab", "wing", "curve"];
  const towerH = () => rnd() < 0.08 ? rr(200, 232) : pick([rr(100, 150), rr(120, 180), rr(140, 200)]);

  // casino podium: glazed frontage, signage bands, a porte-cochere, a big LED board, maybe a pool deck on the roof
  function podium(f, xa, xb, za, zb, ph, deck = null) {
    const body = pick([0xcdbf9f, 0xb89c74, 0xd8cdb8, 0x8a7458, 0x6b5a4a, 0x9a8f86, 0xc4b49a]), nc = pick(NEON), nc2 = pick(NEON), w = xb - xa;
    const outline = world(f, rect(xa, xb, za, zb));
    model.arcade(outline, ph, body, nc, walls);
    model.rooftop(f, xa, xb, za, ph + 1.2, deck);
    misc.frame(f);
    misc.box(xa - 0.4, xb + 0.4, ph, ph + 1.2, za - 0.4, zb + 0.4, [0x3a3f48, 0x3a3f48, null, 0x7a766f, 0x3a3f48, 0x3a3f48]);   // coping, a concrete roof
    for (let k = 0, m = Math.round(w * (zb - za) / 2500); k < m; k++) {
      const x = rr(xa + 6, xb - 10), z = rr(za + 18, zb - 8);
      const width = rr(3, 7), height = rr(1.4, 2.8), depth = rr(3, 6);
      const colour = pick([0x8d939b, 0xb5b8bc, 0x6e737a]);
      if (deck && x + width >= deck[0] && x <= deck[1] && z <= deck[3]) continue;
      model.plant(f, x, z, ph + 1.2, width, depth, height, colour);
    }
    solidWalls(neon, outline, ph - 0.62, ph - 0.26, nc, 0.08);
    solidWalls(neon, outline, 7.36, 7.65, nc2, 0.08);
    const cw = Math.min(46, w * 0.32), cx = (xa + xb) / 2 + rr(-0.2, 0.2) * w;   // porte-cochere: a deep canopy on posts over the drop-off
    model.entrance(f, cx, cw, za, nc2);
    const bhh = Math.min(w * 0.3 / 4, ph - 10.5), bw = bhh * 4, bx = cx > (xa + xb) / 2 ? xa + 3 + bw / 2 : xb - 3 - bw / 2;
    if (bw > 10) { misc.frame(f).box(bx - bw / 2 - 0.5, bx + bw / 2 + 0.5, 8.6, 9.6 + bhh, za - 0.5, za - 0.05, 0x15171b); sign(f, bx - bw / 2, bx + bw / 2, 9.1, 9.1 + bhh, za - 0.55, -1, AD_L((rnd() * 8) | 0)); st.boards++; }
    street.frontage(f, xa, xb, za, zb, cx, cw, ph + 1.2, shopSign, nc);
    if (deck) {   // pool deck on the podium roof, between the street front and the towers
      const [px0, px1, pz0, pz1] = deck, y = ph + 1.2;
      misc.frame(f); misc.box(px0, px1, y, y + 0.25, pz0, pz1, 0xd9d0bd);
      const pw = (px1 - px0) * rr(0.45, 0.7), pdd = (pz1 - pz0) * rr(0.35, 0.55), pcx = (px0 + px1) / 2 + rr(-0.12, 0.12) * (px1 - px0), pcz = (pz0 + pz1) / 2;
      misc.box(pcx - pw / 2, pcx + pw / 2, y + 0.25, y + 0.34, pcz - pdd / 2, pcz + pdd / 2, 0x2fb3d6);
      for (let x = px0 + 4; x < px1 - 2; x += rr(9, 13)) for (const z of [pz0 + 2.5, pz1 - 2.5]) { const m = f.M(x, 0, z); palm(m[0], m[2], rr(5.5, 8), y + 0.25); }
    }
    return { cx, half: cw / 2, front: za - 16.95 };
  }
  function garage(f, xa, xb, za, zb, decks) {   // open-deck parking garage: deck bands, a ramp helix or ramps behind one end, a stair core, cars on the roof
    const H = decks * 3.1, body = pick([0xd9d4c7, 0xcfc8b8, 0xbfc3c8, 0xe6e0d2, 0xc9b9a0]), helix = xb - xa > 75 && rnd() < 0.5, x0 = helix ? xa + 30 : xa;
    const P = world(f, rect(x0, xb, za, zb));
    const aisles = model.parking(P, decks, body);
    walls(aisles, 0, aisles === P ? H + 1.1 : H, style(3), body); roof(P, H, 0x5a5c60);
    if (helix) { const hz = (za + zb) / 2, Q = world(f, circ(xa + 14.5, hz, 14, 18)); walls(Q, 0, H + 1.1, style(3), body); roof(Q, H + 1.1, 0x5a5c60); misc.frame(f).box(xa + 13, x0 + 0.5, H - 2, H, hz - 4, hz + 4, 0x8a8c90); }
    else {
      const ex = rnd() < 0.5 ? xa - 0.5 : xb + 0.5, s = ex < xa ? -1 : 1, z0 = za + 3, z1 = zb - 3;
      for (let k = 0; k < decks; k++) { const y = k * 3.1 + 0.4, a = k % 2 ? z0 : z1, b = k % 2 ? z1 : z0; misc.quad(f.M(ex, y, a), f.M(ex, y + 3.1, b), f.M(ex, y + 4.0, b), f.M(ex, y + 0.9, a), 0x9a9890, f.M(ex - s * 10, y, (a + b) / 2)); }
    }
    misc.frame(f).box(xb - 7, xb - 1, 0, H + 4.5, za + 1, za + 7, 0x8a8f96);
    neon.frame(f).box(xb - 7.2, xb - 0.8, H + 3.3, H + 3.9, za + 0.8, za + 7.2, pick([0x22e8ff, 0xffc53a, 0xff2bd6]));
    lot(f, x0 + 1, xb - 8, za + 1, zb - 1, true, H + 0.3);
    st.garages++;
  }

  // ------------------------------------------------------------------ 1. landmarks
  const order = [...Array(Math.floor(n / 8)).keys()].map((k) => k * 8).sort((a, b) => curvW(a, 25) - curvW(b, 25));
  let sphereAt = null;
  {   // LED sphere arena at real scale (157 m across, 111.6 m tall: cut by the ground) on its plaza, well back from the line
    const R = 78.5, cy = 111.6 - R, rg = Math.sqrt(R * R - cy * cy), pl = R + 14, dl = TALL + R + 4;
    for (const i of order) {
      let done = false;
      for (const sd of [1, -1]) {
        const f = rigidAt(i, sd, dl, 2 * pl);
        if (!farFrom(world(f, circ(0, 0, R + 1, 32)), TALL)) continue;
        const pts = tryFP(f, -pl, pl, -pl, pl, W + 30, 40);
        if (!pts) continue;
        fpTake(pts); done = true; sphereAt = f.M(0, 0, 0); st.sphere = 1; st.at.sphere = [Math.round(sphereAt[0]), Math.round(sphereAt[2])]; { const q = C.at3 ? C.at3(i, 0) : null; if (q) st.at.sphereLine = [Math.round(q[0]), Math.round(q[1])]; }
        C.buildings?.push([world(f, circ(0, 0, rg, 24)), cy + R]);
        const geo = new THREE.SphereGeometry(R, MOBILE ? 64 : 112, MOBILE ? 40 : 72, 0, Math.PI * 2, 0, Math.acos(-cy / R));
        const m = addMesh(new THREE.Mesh(geo, sphereMaterial()), { cast: true }); m.name = "city_sphere";
        const ez = f.N(0); m.position.set(sphereAt[0], cy, sphereAt[2]); m.rotation.y = Math.atan2(-ez[0], -ez[1]);
        misc.frame(f); misc.cyl(0, 0, 0, 2.4, rg + 1.4, 56, 0x2b2f36); neon.frame(f); neon.cyl(0, 0, 2.4, 3.0, rg + 1.5, 56, 0x22e8ff);
        flat.frame(f); flat.hq(-pl, pl, 0.022, -pl, pl, 0x8f8a82);
        const pv = rect(-30, 30, -rg - 16, -rg + 6);   // entry pavilion on the track side
        prism(world(f, pv), 0, 9, style(6), 0xd9d6cf, { crown: 0x22e8ff, parapet: 1.2, plant: false });
        for (let k = 0; k < 40; k++) { const a = k / 40 * Math.PI * 2, p = f.M(Math.cos(a) * (rg + 9), 0, Math.sin(a) * (rg + 9)); if (Math.sin(a) < -0.9) continue; if (!nearCl(p[0], -p[2], W + 6)) palm(p[0], p[2], rr(10, 14)); }
        break;
      }
      if (done) break;
    }
  }
  {   // giant neon pylon sign (two masts, a double-sided face, a starburst on top), set back so the heli camera clears it
    for (const i of order.slice(8)) {
      let done = false;
      for (const sd of [-1, 1]) {
        const f = rigidAt(i, sd, TALL + 3, 26), pts = rectPts(f, -10, 10, -2, 8, 3);
        const p = f.M(0, 0, 3); if (sphereAt && Math.hypot(p[0] - sphereAt[0], p[2] - sphereAt[2]) < 300) continue;
        if (!farFrom(pts, TALL) || !ok(pts, TALL - 4, 30, 3.2)) continue;
        fpTake(pts); done = true; st.pylon = 1; st.at.pylon = [Math.round(p[0]), Math.round(p[2])];
        const Hb = 14, Hs = 50, w = 19;
        misc.frame(f);
        for (const x of [-6, 6]) misc.box(x - 1.2, x + 1.2, 0, Hb + 2, 1.8, 4.2, 0xc9ccd2);
        misc.box(-w / 2 - 1, w / 2 + 1, Hb - 1, Hs + 1, 2.2, 3.8, 0x1a1d22);
        sign(f, -w / 2, w / 2, Hb, Hs, 1.75, -1, R_PYLON); sign(f, -w / 2, w / 2, Hb, Hs, 4.25, 1, R_PYLON);
        neon.frame(f); for (const z of [1.7, 4.3]) { neon.box(-w / 2 - 1, w / 2 + 1, Hs + 0.8, Hs + 1.5, z - 0.15, z + 0.15, 0xffc53a); neon.box(-w / 2 - 1, w / 2 + 1, Hb - 1.5, Hb - 0.8, z - 0.15, z + 0.15, 0xffc53a); }
        for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI; neon.beam([Math.cos(a) * 5.5, Hs + 8 + Math.sin(a) * 5.5, 3], [-Math.cos(a) * 5.5, Hs + 8 - Math.sin(a) * 5.5, 3], 0.6, 0xffc53a); }
        misc.beam([0, Hs + 1, 3], [0, Hs + 8, 3], 0.8, 0x9aa0a8);
        flat.frame(f); flat.hq(-12, 12, 0.022, -2, 8, 0x8f8a82);
        palmRow(f, -10, 10, -1, 10);
        break;
      }
      if (done) break;
    }
  }
  {   // the diamond welcome sign (real size: ~7.6 m tall, a ~6.5 m face on two posts), just after the start line
    for (const i of [24, 36, 48, 60, 72, n - 30, n - 50, 90, 110]) {
      let done = false;
      for (const sd of [1, -1]) {
        const f = rigidAt(((i % n) + n) % n, sd, W + 6, 10), pts = rectPts(f, -4, 4, 0, 3, 2);
        if (!ok(pts, W + 5, 16, 3)) continue;
        fpTake(pts); done = true; st.welcome = 1; { const q = f.M(0, 0, 1.6); st.at.welcome = [Math.round(q[0]), Math.round(q[2])]; }
        misc.frame(f); for (const x of [-1.1, 1.1]) misc.box(x - 0.2, x + 0.2, 0, 3.2, 1.45, 1.75, 0xdedad0);
        sign(f, -3.4, 3.4, 2.6, 7.6, 1.42, -1, R_WELCOME); sign(f, -3.4, 3.4, 2.6, 7.6, 1.78, 1, R_WELCOME);
        flat.frame(f); flat.hq(-4, 4, 0.022, -0.5, 3.5, 0x8f8a82);
        palmRow(f, -3.5, 3.5, 3, 7);
        break;
      }
      if (done) break;
    }
  }

  // ------------------------------------------------------------------ 2. resorts: walk each side greedily, the biggest frontage that fits
  // (rigid frames are straight, so a curve only takes the smaller frontages). Podium 80-140 m deep and 14-24 m tall; 1-3
  // towers (100-230 m) stand behind its street front, >= TALL from the whole centre line; the podium always encloses them.
  const SIZES = MOBILE ? [230, 160, 110] : [250, 210, 170, 130, 100, 80];
  function resortAt(i, sd, wC, back = 0) {   // back: set the whole resort further back behind a forecourt (curves)
    const dl = W + 14 + back, f = rigidAt(i, sd, dl, wC), z0 = Math.max(TALL - dl + 6, 34);
    const nT = wC >= 220 && rnd() < 0.35 ? 3 : wC >= 165 && rnd() < 0.6 ? 2 : 1, bw = wC - 16, slot = (bw - (nT - 1) * 14) / nT;
    const tw = [];
    for (let k = 0; k < nT; k++) for (const key of shuffle([...TKEYS])) { const p = PLANS[key](slot); if (p && p.d < 130) { tw.push(p); break; } }
    if (!tw.length) return 0;
    const used = tw.reduce((s, p) => s + p.w, 0), gap = tw.length > 1 ? Math.min(30, (bw - used) / (tw.length - 1)) : 0;
    let x = -(used + gap * (tw.length - 1)) / 2; for (const p of tw) { p.xc = x + p.w / 2; x += p.w + gap; p.za = z0 + rr(0, 12); }
    const Dmin = Math.max(...tw.map((p) => p.za + p.d + rr(8, 14))), Dfull = Math.max(12 + rr(80, 140), Dmin);
    let D = Dfull, pts = tryFP(f, -wC / 2, wC / 2, -5, D, W + 8);
    if (!pts && Dmin < Dfull - 12) { D = Dmin; pts = tryFP(f, -wC / 2, wC / 2, -5, D, W + 8); }   // a shallower podium (a curve or the track behind)
    if (!pts) return 0;
    for (const p of tw) {   // heli rule: a tower that is too close on a curve steps back (or is dropped)
      let k = 0; while (k < 3 && !farFrom(rectPts(f, p.xc - p.w / 2, p.xc + p.w / 2, p.za, p.za + p.d, FS), TALL)) { p.za += 10; k++; }
      p.okH = k < 3 && p.za + p.d < D - 4;
    }
    const keepT = tw.filter((p) => p.okH);
    if (!keepT.length) return 0;
    fpTake(pts);
    const ph = rr(14, 24), fz = Math.min(...keepT.map((p) => p.za));
    const canopy = podium(f, -wC / 2, wC / 2, 12, D, ph, fz - 12 > 24 && rnd() < 0.7 ? [-wC / 2 + 8 + rr(0, wC * 0.2), wC / 2 - 8 - rr(0, wC * 0.2), 18, fz - 4] : null);
    for (const p of keepT) { p.go(f, p.xc, p.za, towerH()); st.towers++; }
    palmRow(f, -wC / 2 + 5, wC / 2 - 5, -2.5, rr(11, 14), canopy);
    st.resorts++;
    return wC;
  }
  for (const sd of [1, -1]) {
    for (let i = sd > 0 ? 0 : 9, e = i + n; i < e;) {
      let adv = 0;
      for (const wC of SIZES) {
        const c = (i + Math.round(wC / 2 / ds)) % n;
        if (resortAt(c, sd, wC) || resortAt(c, sd, wC, 24) || (wC < 200 && resortAt(c, sd, wC, 48))) { adv = Math.round((wC + rr(10, 20)) / ds); break; }
      }
      i += adv || 3;
    }
  }

  {   // a generic observation tower (~335 m to the tip, the pod at ~250-280 m), well back from the track
    const c = order.filter((_, k) => k % 2 === 0);
    let done = false;
    for (const dist of [280, 340, 230, 400]) {
      for (const i of c) {
        for (const sd of [1, -1]) {
          const f = rigidAt(i, sd, dist, 60), q = f.M(0, 0, 0);
          if (sphereAt && Math.hypot(q[0] - sphereAt[0], q[2] - sphereAt[2]) < 350) continue;
          if (!farFrom(world(f, circ(0, 0, 32, 16)), TALL + 30)) continue;
          const pts = tryFP(f, -30, 30, -30, 30, TALL, 60);
          if (!pts) continue;
          fpTake(pts); done = true; st.obs = 1; st.at.obs = [Math.round(q[0]), Math.round(q[2])];
          const col = 0xd8d6cf;
          prism(world(f, circ(0, 0, 27, 20)), 0, 12, style(6), 0xe0dccf, { crown: 0x22e8ff, parapet: 1.2, plant: false });
          misc.frame(f); misc.cyl(0, 0, 0, 130, 9.5, 16, col); misc.cyl(0, 0, 130, 240, 7.8, 16, col);
          for (let k = 0; k < 3; k++) { const a = k / 3 * Math.PI * 2 + 0.5; misc.beam([Math.cos(a) * 24, 0, Math.sin(a) * 24], [Math.cos(a) * 7, 118, Math.sin(a) * 7], 4.2, col); }
          cone(f, 0, 0, 246, 19, 222, 24, 0xc8c6bf); misc.cyl(0, 0, 246, 250, 19, 24, 0xc8c6bf);
          prism(world(f, circ(0, 0, 21, 24)), 250, 262, [1.6, 4, 0.8, 0], 0x9aa0a8, { crown: null, parapet: 0.5, plant: false });
          misc.frame(f); misc.cyl(0, 0, 262.5, 266, 22.5, 24, 0xc8c6bf);
          prism(world(f, circ(0, 0, 18.5, 24)), 266, 274, [1.6, 4, 0.7, 0], 0x9aa0a8, { crown: null, parapet: 0.5, plant: false });
          misc.frame(f); misc.cyl(0, 0, 274.5, 279, 14, 20, 0xc8c6bf); misc.cyl(0, 0, 279, 285, 6, 12, 0xb9bcc0); misc.beam([0, 285, 0], [0, 334, 0], 1.6, 0xcfd3d8);
          neon.frame(f); neon.cyl(0, 0, 261.6, 262.4, 22.6, 24, 0x22e8ff); neon.cyl(0, 0, 249.2, 249.9, 19.15, 24, 0xff2bd6); neon.beam([0, 333, 0], [0, 336, 0], 1.6, 0xff3048);
          flat.frame(f); flat.hq(-30, 30, 0.022, -30, 30, 0x8f8a82);
          break;
        }
        if (done) break;
      }
      if (done) break;
    }
  }

  // ------------------------------------------------------------------ 3. the near ring: fill the gaps with garages, low casinos and lots, then billboards
  function fillAt(i, sd) {
    for (const k of shuffle([0, 1, 1, 1, 2])) for (const w of k === 2 ? [84, 62, 44] : k === 0 ? [118, 92, 64] : [116, 88, 62]) {
      const c = (i + Math.round(w / 2 / ds)) % n;
      if (k === 0) {   // parking garage (6-10 decks of 3.1 m; lower when it is inside the heli camera's reach)
        const d = rr(42, 70), z0 = rr(6, 14), f = rigidAt(c, sd, W + 12, w), pts = tryFP(f, -w / 2, w / 2, z0 - 2, z0 + d, W + 10);
        if (!pts) continue;
        fpTake(pts); garage(f, -w / 2, w / 2, z0, z0 + d, W + 12 + z0 < TALL ? 6 + ((rnd() * 3) | 0) : 6 + ((rnd() * 5) | 0));
        flat.frame(f); flat.hq(-w / 2, w / 2, 0.022, -2, z0, 0x9a948a);
        return w + rr(8, 16);
      }
      if (k === 1) {   // low-rise casino (60-120 m frontage, 10-15 m)
        const d = rr(30, 66), f = rigidAt(c, sd, W + 14, w), pts = tryFP(f, -w / 2, w / 2, -5, 12 + d, W + 8);
        if (!pts) continue;
        fpTake(pts); const canopy = podium(f, -w / 2, w / 2, 12, 12 + d, rr(10, 15));
        if (rnd() < 0.45) { const x = (rnd() < 0.5 ? -1 : 1) * (w / 2 - 14), r = rr(8, 11); misc.frame(f).cyl(x, 12 + r + 2, 0, rr(16, 22), r, 16, pick([0xe9e4d8, 0xc8a46a, 0xd9cdb4])); neonLogo(f, x, 13, 11.2, 3.5, pick(NEON), (rnd() * 3) | 0); }
        palmRow(f, -w / 2 + 3, w / 2 - 3, -2.5, 12, canopy); st.lowrise++;
        return w + rr(8, 16);
      }
      const d = pick([36, 54, 72]), f = rigidAt(c, sd, W + 12, w), pts = tryFP(f, -w / 2, w / 2, 0, d, W + 9);
      if (!pts) continue;
      fpTake(pts); lot(f, -w / 2, w / 2, 0, d, true);
      if (rnd() < 0.5) palmRow(f, -w / 2 + 2, w / 2 - 2, -1.5, 14);
      return w + rr(6, 12);
    }
    return 0;
  }
  for (const sd of [1, -1]) for (let i = sd > 0 ? 3 : 11, e = i + n; i < e;) { const w = fillAt(i % n, sd); i += w ? Math.round(w / ds) : 2; }
  for (let i0 = 5; i0 < n; i0 += MOBILE ? 22 : 11) for (const sd of [1, -1]) {   // freestanding double-sided LED billboards in what is left
    const i = (i0 + (sd > 0 ? 0 : 5)) % n, sq = rnd() < 0.22, w = sq ? 10 : 14.6, h = sq ? 10 : 4.3, Hb = rr(8, 10), f = rigidAt(i, sd, W + 12, w + 2), pts = rectPts(f, -w / 2, w / 2, -1, 3, 2.5);
    if (!ok(pts, W + 10, 20, RO)) continue;
    fpTake(pts); misc.frame(f);
    if (sq) for (const x of [-w / 4, w / 4]) misc.box(x - 0.45, x + 0.45, 0, Hb, 0.8, 1.7, 0x4a4f57);
    else { misc.box(-0.7, 0.7, 0, Hb, 0.55, 1.95, 0x4a4f57); misc.box(-w / 2, w / 2, Hb - 0.9, Hb - 0.6, -0.4, 0.75, 0x3a3f48); }   // bulletin: one pole and a catwalk
    misc.box(-w / 2 - 0.4, w / 2 + 0.4, Hb - 0.4, Hb + h + 0.4, 0.75, 1.75, 0x15171b);
    const k = (rnd() * 8) | 0;
    sign(f, -w / 2, w / 2, Hb, Hb + h, 0.7, -1, sq ? R_SQUARE : AD_L(k)); sign(f, -w / 2, w / 2, Hb, Hb + h, 1.8, 1, sq ? R_SQUARE : AD_L(k + 3));   // square ones: the race-night screen
    neon.frame(f); neon.box(-w / 2 - 0.4, w / 2 + 0.4, Hb + h + 0.4, Hb + h + 0.7, 0.7, 1.8, pick(NEON));
    st.boards++;
  }

  // ------------------------------------------------------------------ 4. city blocks on a street grid out to the desert
  {
    const h = T.heading[0], u = [Math.cos(h), -Math.sin(h)], ez = [-u[1], u[0]];
    const gridRadius = span * 0.9, blockSize = 74;
    const cs = MOBILE ? 96 : blockSize, RG = MOBILE ? span * 0.72 : gridRadius;
    for (let a = -RG; a <= RG; a += cs) for (let b = -RG; b <= RG; b += cs) {
      const X = CX + u[0] * a + ez[0] * b, Z = CZ + u[1] * a + ez[1] * b, dc = Math.hypot(a, b);
      if (dc > RG) continue;
      if (nearCl(X, -Z, W + 40)) continue;
      const near = nearCl(X, -Z, 420), mid = near || nearCl(X, -Z, 800);
      if (rnd() > (near ? 0.97 : mid ? 0.88 : 0.6) * (MOBILE ? 0.6 : 1)) continue;
      const w = rr(0.66, 0.9) * cs, d = rr(0.62, 0.88) * cs, jx = rr(-1, 1) * (cs - w) * 0.4, jz = rr(-1, 1) * (cs - d) * 0.4;
      const xa = jx - w / 2, xb = jx + w / 2, za = jz - d / 2, zb = jz + d / 2;
      const f = Frame.rigid(X, Z, ez, w), pts = tryFP(f, xa, xb, za, zb, W + 30);
      if (!pts) continue;
      const q = rnd();
      fpTake(pts); st.fill++;
      if (q < (near ? 0.1 : 0.14)) { lot(f, xa, xb, za, zb, near || mid); continue; }
      if (q < (near ? 0.22 : mid ? 0.2 : 0.17)) { garage(f, xa, xb, za, zb, 5 + ((rnd() * 5) | 0)); continue; }
      const far = farFrom(pts, TALL);
      if (q < (near ? 0.42 : mid ? 0.26 : 0.18) && far) {   // a tower on a low base
        const H = rr(80, near ? 180 : 140), tw = Math.min(w - 8, rr(36, 60)), td = Math.min(d - 8, rr(26, 44)), tx = jx + rr(-0.5, 0.5) * (w - 8 - tw), tz = jz + rr(-0.5, 0.5) * (d - 8 - td);
        const kind = pick([0, 1, 4, 5, 0]), body = pick(BODY), crown = rnd() < 0.7 ? pick(NEON) : null;
        prism(world(f, rect(xa, xb, za, zb)), 0, rr(8, 12), style(pick([6, 2])), pick(BODY), { parapet: 1.2, plant: false });
        const P = plan(tx - tw / 2, tx + tw / 2, tz - td / 2, tz + td / 2);
        prism(world(f, P), 0, H, style(kind), body, { crown, plant: false }); crownTop(f, P, H, crown ?? 0xfff3d6, topKind());
        st.towers++; continue;
      }
      const midH = q < (near ? 0.75 : mid ? 0.6 : 0.4);
      let H = midH ? rr(20, 60) : rr(6, 16);
      if (H > 38 && !far) H = rr(18, 36);
      const kind = midH ? pick([5, 2, 0, 1, 4]) : pick([2, 2, 5, 3]), neonC = () => rnd() < (near ? 0.35 : 0.12) ? pick(NEON) : null;
      const split = w > 48 && rnd() < 0.45;
      if (split) {   // two buildings on the block, an alley between them
        const xm = jx + rr(-0.15, 0.15) * w, H2 = midH ? rr(14, Math.min(H, 40)) : rr(5, 14), k2 = pick([2, 5, 6, 2]);
        prism(world(f, plan(xa, xm - 3, za, zb)), 0, H, style(kind), pick(BODY), { crown: neonC(), parapet: kind === 3 ? 1.2 : 1.8 });
        prism(world(f, rect(xm + 3, xb, za, zb)), 0, H2, style(k2), pick(BODY), { crown: neonC(), parapet: 1.4 });
      } else prism(world(f, plan(xa, xb, za, zb)), 0, H, style(kind), pick(BODY), { crown: neonC(), parapet: kind === 3 ? 1.2 : 1.8 });
      if (!split && near && rnd() < 0.3) { const k = (rnd() * 8) | 0, sw = Math.min(w * 0.7, 30); sign(f, jx - sw / 2, jx + sw / 2, H - 2 - sw / 4, H - 2, za - 0.3, -1, AD_L(k)); sign(f, jx - sw / 2, jx + sw / 2, H - 2 - sw / 4, H - 2, zb + 0.3, 1, AD_L(k + 5)); st.boards++; }
    }

    // Beyond the light map use the same glass, roof and lamp batches,
    // without adding distant roofs to the local occlusion bake.
    const radius = Math.max(gridRadius + blockSize, Math.hypot(x1 - x0, y1 - y0) / 2 + 340);
    const blocks = outerDistricts(radius, MOBILE, rng((T.scenery_seed || 11) ^ 0x75a31));
    st.outskirts = blocks.length;
    for (const b of blocks) {
      const X = CX + u[0]*b.x + ez[0]*b.z, Z = CZ + u[1]*b.x + ez[1]*b.z;
      const f = Frame.rigid(X, Z, ez, b.w), w = b.w/2, d = b.depth/2;
      const pitch = [2.2,3.8,3.2,4.4,2.7][b.style];
      const sty = [pitch+0.3*b.colour, 3.6, 0.21+0.46*b.lights, [0,1,2,5,4][b.style]];
      const col = BODY[Math.floor(b.colour*BODY.length)], H = b.height;
      const P = world(f, b.chamfer ? chamf(-w,w,-d,d,2*b.chamfer*Math.min(w,d)) : rect(-w,w,-d,d));
      const shoulder = b.setback * H;
      glazing(P,0,shoulder,sty,col,b.u);
      roof(P,shoulder,0x66676b);
      if (shoulder === H) continue;
      const top = scaleP(P,0.62,0.78).map(([x,z])=>[x+u[0]*b.offset*w*0.51,z+u[1]*b.offset*w*0.51]);
      glazing(top,shoulder,H,sty,col,b.u+18);
      roof(top,H,0x505461);
      const core = scaleP(top,0.54,0.67), cap = H+4+8*b.colour;
      solidWalls(misc,core,H,cap,0x71757c);
      roof(core,cap,0x484955);
      if (b.lights>0.53) solidWalls(neon,top,H-2,H-0.6,b.style===0 ? 0x8acfff : 0xffce92,0.24);
      if (b.spire) {
        const [x,z] = ctr(core), mast = Frame.rigid(x,z,ez,2);
        misc.frame(mast).box(-0.79,0.79,cap,cap+b.spire,-0.79,0.79,0x4e5361);
        neon.frame(mast).box(-1.1,1.1,cap+b.spire,cap+b.spire+1.6,-1.1,1.1,0xff3b19);
      }
    }
  }

  // Reuse the building placement test so the access road and its parking
  // stay clear of the cars, pit lane, buildings and reserved camera sites.
  st.service=0;
  for (const sd of [1,-1]) for (let i=0;i<n;i+=Math.max(1,Math.round(9/ds))) {
    for (const offset of [24,42,61]) {
      const w=MOBILE ? 31 : 25;
      const f=rigidAt(i,sd,W+offset,w);
      const space=tryFP(f,-w/2,w/2,-5,5,W+15);
      if (!space) continue;
      fpTake(space);
      street.service(f,w);
      st.service++;
      break;
    }
  }

  // ------------------------------------------------------------------ flush
  Object.assign(st, street.finish());
  const facMat = facadeMaterial(std, night, MOBILE);
  if (fac.p.length) { const m = addMesh(fac.mesh(facMat), { cast: true }); m.name = "city_facades"; }
  if (neon.p.length) { const m = addMesh(neon.mesh(neonMaterial()), {}); m.name = "city_neon"; m.userData.noAO = true; }
  if (signs.p.length) { const m = addMesh(signs.mesh(signMaterial()), {}); m.name = "city_signs"; m.userData.noAO = true; }
  if (lots.p.length) { const m = addMesh(lots.mesh(layer(std({ map: lotTexture(), roughness: 0.88 }), 2)), {}); m.name = "city_lots"; m.userData.cover = true; }
  if (palms.length) {
    const cnt = palms.length / 5, im = new THREE.InstancedMesh(datePalm(1, MOBILE), std({ map: C.leaves, alphaTest: 0.31, vertexColors: true, roughness: 0.82, side: THREE.DoubleSide }), cnt), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    for (let k = 0; k < cnt; k++) {
      const s = palms[k * 5 + 2]; q.setFromAxisAngle(up, palms[k * 5 + 3]);
      im.setMatrixAt(k, m4.compose(ps.set(palms[k * 5], palms[k * 5 + 4], palms[k * 5 + 1]), q, sc.set(s, s, s)));
      im.setColorAt(k, col.setRGB(0.85 + rnd() * 0.3, 0.9 + rnd() * 0.25, 0.8 + rnd() * 0.3));
    }
    im.computeBoundingSphere(); im.castShadow = true; im.userData.noAO = true; im.name = "city_palms";
    addMesh(im, { cast: true }); st.palms = cnt;
  }
  if (cars.length) {
    const cnt = cars.length / 5, im = new THREE.InstancedMesh(carGeo(), std({ vertexColors: true, roughness: 0.39, metalness: 0.43 }), cnt), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), sc = new THREE.Vector3(1, 1, 1), col = new THREE.Color();
    const paint = [0xf2f2f2, 0x15171a, 0x8c9198, 0xb8bcc2, 0x7a1418, 0x1d3f7a, 0x2b2f36, 0xd9d4c7, 0x4a5a3a];
    for (let k = 0; k < cnt; k++) { q.setFromAxisAngle(up, cars[k * 5 + 2]); im.setMatrixAt(k, m4.compose(ps.set(cars[k * 5], cars[k * 5 + 4], cars[k * 5 + 1]), q, sc)); im.setColorAt(k, col.set(paint[cars[k * 5 + 3]])); }
    im.computeBoundingSphere(); im.name = "city_cars";
    addMesh(im, {}); st.cars = cnt;
  }
  return st;

  // ------------------------------------------------------------------ materials / textures / geometry
  function neonMaterial() {
    const m = std({ vertexColors: true, color: 0x1c1c1c, roughness: 0.35, metalness: 0.1 });
    m.customProgramCacheKey = () => "city-neon";
    m.onBeforeCompile = (sh) => {
      sh.uniforms.time = TT; sh.uniforms.uNight = night;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vNW;").replace("#include <fog_vertex>", "#include <fog_vertex>\nvNW = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vNW; uniform float time; uniform float uNight;")
        .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += vColor.rgb * mix(0.22, 3.6, uNight) * (0.96 + 0.04 * sin(time + vNW.y * 0.25 + (vNW.x + vNW.z) * 0.02));");
    };
    return m;
  }
  function signMaterial() {
    const tex = signAtlas();
    const m = std({ map: tex, color: 0x000000, emissive: 0xffffff, emissiveIntensity: PHOTO ? 1.25 : 1.6, roughness: 0.35, alphaTest: 0.5 });
    m.customProgramCacheKey = () => "city-signs";
    m.onBeforeCompile = (sh) => {
      sh.uniforms.time = TT;
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
        uniform float time;
        vec2 adUv(vec2 uv) {   // the boards step to their next ad every 7 s (8 landscape ads in the right half, 4 portrait ones bottom left)
          float k = floor(time / 7.0);
          if (uv.x > 0.5) uv.y = fract(uv.y + 0.125 * k);
          else if (uv.y < 0.5) uv.x = mod(uv.x + 0.125 * k, 0.5);
          return uv;
        }`)
        .replace("#include <map_fragment>", "vec2 aUv = adUv(vMapUv); vec4 sampledDiffuseColor = texture2D(map, aUv); diffuseColor *= sampledDiffuseColor;")
        .replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= sampledDiffuseColor.rgb;");
    };
    return m;
  }
  function sphereMaterial() {
    const m = std({ color: 0x050608, roughness: 0.3, metalness: 0.3 });
    const k = { value: PHOTO ? 1.5 : 2.1 };
    m.customProgramCacheKey = () => "city-sphere";
    m.onBeforeCompile = (sh) => {
      sh.uniforms.time = TT; sh.uniforms.uSph = k;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vOP;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvOP = position;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
        varying vec3 vOP; uniform float time; uniform float uSph;
        ${HASH}
        float sn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(cityH(i), cityH(i + vec2(1, 0)), f.x), mix(cityH(i + vec2(0, 1)), cityH(i + vec2(1, 1)), f.x), f.y); }
        float sf(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * sn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        vec3 hsv(float h, float s, float v){ vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0); return v * mix(vec3(1.0), k, s); }
        vec3 spat(float m, vec3 d, vec2 sp, float t) {
          if (m < 0.5) return hsv(fract(sp.y * 1.4 - t * 0.06 + 0.12 * sin(sp.x * 12.566 + t * 0.4)), 0.85, 1.0);                     // drifting rainbow bands
          if (m < 1.5) { vec2 q = vec2(sp.x * 18.0, sp.y * 9.0 + sin(sp.x * 25.13 - t * 2.2) * 0.7);                                // a waving chequered flag
            float c = mod(floor(q.x) + floor(q.y), 2.0); return mix(vec3(0.03), vec3(1.0), c) * (0.72 + 0.28 * sin(sp.x * 25.13 - t * 2.2)); }
          if (m < 2.5) { float a = t * 0.05; vec3 r = vec3(d.x * cos(a) - d.z * sin(a), d.y, d.x * sin(a) + d.z * cos(a));            // a slowly turning planet
            float l = sf(vec2(r.x * 2.2 + r.y * 1.3, r.z * 2.2 - r.y * 1.7) + 3.0), cl = sf(vec2(r.x * 3.0 - r.y, r.z * 3.0 + r.y * 2.0) + t * 0.03);
            vec3 c = mix(vec3(0.03, 0.16, 0.55), mix(vec3(0.12, 0.42, 0.12), vec3(0.55, 0.45, 0.25), smoothstep(0.55, 0.7, l)), smoothstep(0.5, 0.53, l));
            c = mix(c, vec3(1.0), smoothstep(0.55, 0.75, cl) * 0.8); return mix(c, vec3(1.0), smoothstep(0.82, 0.88, abs(r.y))); }
          float r = acos(clamp(d.z, -1.0, 1.0));                                                                                     // rings rolling out from the face towards the track
          return hsv(fract(r * 0.25 - t * 0.08), 0.8, 1.0) * (0.35 + 0.65 * smoothstep(0.2, 0.8, sin(r * 9.0 - t * 3.0) * 0.5 + 0.5));
        }`)
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          vec3 s_d = normalize(vOP);
          vec2 s_sp = vec2(atan(s_d.z, s_d.x) / 6.2832 + 0.5, asin(clamp(s_d.y, -1.0, 1.0)) / 3.1416 + 0.5);
          float s_c = time / 15.0, s_i = floor(s_c), s_x = smoothstep(0.86, 1.0, fract(s_c));
          vec3 s_col = mix(spat(mod(s_i, 4.0), s_d, s_sp, time), spat(mod(s_i + 1.0, 4.0), s_d, s_sp, time), s_x);
          vec2 s_g = vec2(s_sp.x * 2400.0, s_sp.y * 1200.0), s_f = fract(s_g) - 0.5; float s_fw = max(fwidth(s_g.x), fwidth(s_g.y));
          float s_led = mix((1.0 - smoothstep(0.3, 0.45, length(s_f))) * 1.7, 0.85, smoothstep(0.25, 0.7, s_fw));
          totalEmissiveRadiance += s_col * s_led * uSph;`);
    };
    return m;
  }
  function lotTexture() {
    const c = document.createElement("canvas"); c.width = 432; c.height = 360; const x = c.getContext("2d");
    x.fillStyle = "#34363a"; x.fillRect(0, 0, 432, 360);
    for (let i = 0; i < 9000; i++) { const v = 40 + Math.random() * 30 | 0; x.fillStyle = `rgba(${v},${v},${v + 3},0.5)`; x.fillRect(Math.random() * 432, Math.random() * 360, 2, 2); }
    for (let i = 0; i < 40; i++) { x.fillStyle = "rgba(0,0,0,0.08)"; x.beginPath(); x.ellipse(Math.random() * 432, Math.random() * 360, 10 + Math.random() * 30, 6 + Math.random() * 20, Math.random() * 3, 0, 7); x.fill(); }
    x.fillStyle = "#d9d9d2";
    for (let k = 0; k <= 8; k++) { x.fillRect(k * 54 - 2, 0, 4, 110); x.fillRect(k * 54 - 2, 250, 4, 110); }
    x.fillRect(0, 0, 432, 3); x.fillRect(0, 357, 432, 3);
    x.fillStyle = "#e0c341"; x.fillRect(0, 178, 432, 4);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
  }
  function signAtlas() {
    const S = 2048, c = document.createElement("canvas"); c.width = c.height = S; const x = c.getContext("2d");
    x.fillStyle = "#05060a"; x.fillRect(0, 0, S, S);
    const F = (wt, px) => `${wt} ${px}px Impact, "Arial Black", Arial, sans-serif`;
    const glow = (txt, cx, cy, px, col, core = "#fff", wt = 900, maxW = 1e9) => {
      x.save(); x.font = F(wt, px); let s = px; while (x.measureText(txt).width > maxW && s > 8) { s -= 2; x.font = F(wt, s); }
      x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = col; x.shadowBlur = s * 0.35;
      x.strokeStyle = col; x.lineWidth = Math.max(2, s * 0.09); x.strokeText(txt, cx, cy); x.fillStyle = core; x.fillText(txt, cx, cy); x.restore();
    };
    const bulbs = (path, step, col = "#ffe7a0") => { x.save(); x.fillStyle = col; x.shadowColor = "#ffcc55"; x.shadowBlur = 10; for (const [px, py] of path(step)) { x.beginPath(); x.arc(px, py, step * 0.28, 0, 7); x.fill(); } x.restore(); };
    const rectPath = (x0, y0, x1, y1) => (stp) => { const p = []; for (let u = x0; u <= x1; u += stp) p.push([u, y0], [u, y1]); for (let v = y0 + stp; v < y1; v += stp) p.push([x0, v], [x1, v]); return p; };
    const grad = (x0, y0, x1, y1, a, b) => { const g = x.createLinearGradient(x0, y0, x0, y1); g.addColorStop(0, a); g.addColorStop(1, b); x.fillStyle = g; x.fillRect(x0, y0, x1 - x0, y1 - y0); };

    // pylon face: canvas (0,0)-(512,1024)
    grad(0, 0, 512, 1024, "#1a0b3d", "#06040f");
    x.fillStyle = "#c2142c"; x.fillRect(30, 420, 452, 190);
    bulbs(rectPath(16, 16, 496, 1008), 24);
    glow("PIT", 256, 150, 220, "#ff2bd6", "#ffd9f6", 900, 420);
    glow("WALL", 256, 330, 190, "#22e8ff", "#dcfbff", 900, 440);
    glow("GRAND", 256, 470, 92, "#ffc53a", "#fff6d8", 900, 420);
    glow("PRIX", 256, 565, 92, "#ffc53a", "#fff6d8", 900, 420);
    x.fillStyle = "#0b0b12"; x.fillRect(46, 650, 420, 300); bulbs(rectPath(46, 650, 466, 950), 20, "#fff1c4");
    glow("NIGHT", 256, 735, 96, "#ff3048", "#ffe0e4", 900, 360);
    glow("RACE", 256, 855, 110, "#3dff8a", "#e4ffef", 900, 360);
    // welcome diamond: canvas (512,0)-(1024,512), transparent around it
    x.clearRect(512, 0, 512, 512);
    x.save(); x.translate(768, 256);
    x.beginPath(); x.moveTo(0, -232); x.quadraticCurveTo(140, -150, 244, -40); x.lineTo(244, 40); x.quadraticCurveTo(140, 150, 0, 232); x.quadraticCurveTo(-140, 150, -244, 40); x.lineTo(-244, -40); x.quadraticCurveTo(-140, -150, 0, -232); x.closePath();
    x.fillStyle = "#f4f1e8"; x.fill(); x.lineWidth = 10; x.strokeStyle = "#c2142c"; x.stroke();
    x.fillStyle = "#ffd75e"; for (let k = 0; k < 44; k++) { const a = k / 44 * Math.PI * 2, rx = Math.cos(a) * 222, ry = Math.sin(a) * 205; x.beginPath(); x.arc(rx, ry * 0.98, 6, 0, 7); x.fill(); }
    x.restore();
    x.fillStyle = "#c2142c"; ["W", "E", "L", "C", "O", "M", "E"].forEach((ch, k) => { const cx = 768 - 150 + k * 50; x.beginPath(); x.arc(cx, 150, 21, 0, 7); x.fillStyle = "#fff"; x.fill(); x.lineWidth = 3; x.strokeStyle = "#c2142c"; x.stroke(); x.fillStyle = "#c2142c"; x.font = F(900, 28); x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(ch, cx, 152); });
    x.fillStyle = "#1f55b0"; x.font = F(900, 30); x.textAlign = "center"; x.fillText("TO THE", 768, 205);
    x.fillStyle = "#c2142c"; x.font = F(900, 92); x.fillText("PITWALL", 768, 272);
    x.fillStyle = "#1f55b0"; x.font = F(900, 46); x.fillText("GRAND PRIX", 768, 338);
    x.fillStyle = "#c2142c"; x.font = F(900, 26); x.fillText("STREET CIRCUIT", 768, 384);
    // Reserve the bottom three rows under the square screen for shop signs.
    x.save(); x.translate(0, 192); x.scale(1, 0.625);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 16; j++) { x.fillStyle = (i + j) % 2 ? "#0b0b0b" : "#2a2a2a"; x.fillRect(512 + i * 32, 512 + j * 32, 32, 32); }
    grad(512, 512, 1024, 1024, "rgba(120,0,90,0.55)", "rgba(0,20,80,0.7)");
    glow("RACE", 768, 680, 150, "#ff2bd6", "#ffe3f8", 900, 460); glow("NIGHT", 768, 830, 150, "#22e8ff", "#e0fcff", 900, 460);
    x.fillStyle = "#ff3048"; x.beginPath(); x.arc(600, 560, 14, 0, 7); x.fill(); x.fillStyle = "#fff"; x.font = F(900, 30); x.textAlign = "left"; x.textBaseline = "middle"; x.fillText("LIVE", 624, 562);
    x.restore();
    ["ARCADE", "GALLERY", "DINING", "LOUNGE", "CAFE", "MARKET"].forEach((name, k) => {
      const u=512+(k%2)*256, v=960-Math.floor(k/2)*64;
      x.fillStyle="#141619"; x.fillRect(u,v,256,64);
      x.fillStyle=k%2 ? "#fff4da" : "#ffcc86";
      x.font="500 37px Georgia, serif"; x.textBaseline="middle"; x.textAlign="center";
      x.fillText(name.split("").join(" "),u+128,v+33,228);
    });
    // portrait ads: (k*256, 1024)-(k*256+256, 2048)
    const PORT = [["JACKPOT", "777", "#7a0b16", "#ffc53a"], ["MAGIC", "SHOW", "#1b0b3a", "#c48bff"], ["VELOCE", "DRIVE", "#e9e9e9", "#c2142c"], ["BUFFET", "24/7", "#0d3b2a", "#7dffb5"]];
    PORT.forEach(([a, b, bg, fg], k) => {
      const ox = k * 256, oy = 1024; grad(ox, oy, ox + 256, oy + 1024, bg, "#050508");
      x.save(); x.translate(ox + 128, oy + 430); x.rotate(-Math.PI / 2); x.font = F(900, 170); let s = 170; while (x.measureText(a).width > 760) { s -= 6; x.font = F(900, s); }
      x.textAlign = "center"; x.textBaseline = "middle"; x.shadowColor = fg; x.shadowBlur = 30; x.fillStyle = fg; x.fillText(a, 0, 0); x.restore();
      glow(b, ox + 128, oy + 900, 100, fg, "#fff", 900, 220);
      x.strokeStyle = fg; x.lineWidth = 6; x.strokeRect(ox + 12, oy + 12, 232, 1000);
    });
    // landscape ads: (1024, k*256)-(2048, k*256+256)
    const LAND = [["HALCYON OIL", "FUEL THE NIGHT", "#0b4a8f", "#ffd60a"], ["THE NEON ROOM", "LIVE TONIGHT", "#2a0838", "#ff2bd6"], ["NORDWIND", "ENERGY", "#101317", "#42d3c6"], ["AXIOM", "PRECISION TIMING", "#1a1a1a", "#ffd60a"],
      ["KESTREL AIR", "FLY TO THE RACES", "#2a7a4b", "#f2f2f2"], ["ROYAL FLUSH CLUB", "OPEN ALL NIGHT", "#3a0710", "#ffc53a"], ["OMNIGRID", "POWERING THE STRIP", "#6a2fa3", "#f2f2f2"], ["ZENITH", "SPEED IS A FEELING", "#ff7a1a", "#101010"]];
    LAND.forEach(([a, b, bg, fg], k) => {
      const ox = 1024, oy = k * 256; grad(ox, oy, ox + 1024, oy + 256, bg, "#050508");
      x.fillStyle = fg; x.globalAlpha = 0.85; x.fillRect(ox, oy + 222, 1024, 10); x.globalAlpha = 1;
      glow(a, ox + 512, oy + 100, 118, fg, "#fff", 900, 960);
      x.save(); x.font = F(700, 46); x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = fg; x.fillText(b, ox + 512, oy + 190); x.restore();
    });
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  }
  function carGeo() {
    // Parked sedans are only a few pixels wide at racing speed. Taper
    // the windows and recess the tyres, sharing geometry across all bays.
    const g = new Acc();
    g.frame(Frame.rigid(0, 0, [0, 1], 2));
    const paint = 0xffffff, window = 0x394859, rubber = 0x29282a;
    g.box(-0.89, 0.89, 0.26, 0.94, -2.18, 2.18, paint, true);
    const cabin = [];
    for (let i=0; i<8; i++) {
      const top = i & 2;
      cabin.push([(i&1 ? 1 : -1)*(top ? 0.67 : 0.875),top ? 1.47 : 0.94,
        (i&4 ? 1 : -1)*(top ? 0.83 : 1.64)-0.20]);
    }
    g.solid(cabin,[window,window,null,paint,window,window]);
    for (const side of [-1,1]) for(const z of [-1.36,1.36]) {
      g.vx(side*0.91,0,0.59,z-0.33,z+0.33,side,rubber);
    }
    return g.mesh(null).geometry;
  }
}
