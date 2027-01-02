// The Strip's street dressing along the circuit (built from venue.js right after buildCity).
// Avenues of real-size palms (Mexican fan palms 15-25 m on slender, shaggy-skirted trunks; date palms 10-14 m on thick
// ringed trunks with big feathery crowns), planted in tree pits on a slightly raised sidewalk just outside the
// barriers and catch fences, behind a low hedge; tall LED street lights, side-street mouths closed with concrete blocks
// (zebra crossings, traffic signals), bus shelters and benches.
//
// Cost: palms are two InstancedMeshes (~430 / ~590 triangles each; sway, frond flutter and a warm up-light on the lower
// trunk happen in the vertex / fragment shader); the sidewalk, hedges, poles, shelters, signals and blocks go into
// venue.js's merged solid mesh (misc) and apron mesh (flat) for free; one additive "glow" mesh carries the lit LED heads,
// light pools on the ground, up-light rings under the palms, signal lenses and bus-shelter ad panels (night only).
// Trackside spectators use the audience renderer. Placement respects venue.js's occupancy (stands, pit lane, paddock,
// camera towers, footbridge, buildings) via fpOK / fpTake.
import { datePalm } from "./date-palm.js";
import * as THREE from "three";

const ID = { M: (x, y, z) => [x, y, z] };   // identity frame: world-coordinate boxes / beams

export function buildStrip(C) {
  const { scene, T, cl, W, rnd, at3, rigidAt, fpOK, fpTake, nearCl, misc, flat, addMesh, std, MOBILE, PHOTO, time, lamps } = C, night = C.night || !!lamps;   // lamps: a shared 0 (day) to 1 (night) uniform the lights follow
  const n = cl.length, ds = T.length / n, TT = time || { value: 0 };
  const st = { palms: 0, fan: 0, date: 0, lights: 0, stubs: 0, shelters: 0, benches: 0, sidewalk: 0, hedge: 0, tris: 0, draws: 0 };
  const rr = (a, b) => a + (b - a) * rnd();
  const wrap = (i) => ((i % n) + n) % n;
  const mf = MOBILE ? 1.7 : 1;                // spacing multiplier on mobile
  const t0 = misc.p.length + flat.p.length;

  // generated tracks get view3d.js's covered footbridge after this runs: keep clear of its stair towers (same test as city.js)
  const keep = [];
  if (T.id?.startsWith("gen-") && C.clearOf) {
    const tw = W + 6;
    for (let i = Math.floor(n * 0.32); i < n * 0.76; i += 4) {
      if (T.curvature.slice(i - 20, i + 21).some((k) => Math.abs(k) > 0.0015)) continue;
      const ends = [-tw, tw].map((d) => at3(i, d));
      if (!ends.every(([X, Z]) => C.clearOf(X, -Z, tw - 2))) continue;
      for (const [X, Z] of ends) keep.push([X, Z, tw + 9]);
      break;
    }
  }
  const free = (pts, rc, rp, ro) => fpOK(pts, rc, rp, ro) && !pts.some(([X, Z]) => keep.some((k) => Math.hypot(X - k[0], Z - k[1]) < k[2]));
  // city.js's own sparse palms: read their positions back so ours don't stand in them
  const cityPalms = [];
  { const im = scene.getObjectByName("city_palms"); if (im?.isInstancedMesh) for (let k = 0; k < im.count; k++) { const e = im.instanceMatrix.array; cityPalms.push([e[k * 16 + 12], e[k * 16 + 14]]); } }
  const nearCityPalm = (X, Z) => cityPalms.some((p) => Math.hypot(p[0] - X, p[1] - Z) < 4);

  const glow = { p: [], c: [] };              // additive glow mesh (night): positions + colours
  const gq = (a, b, c, d, col) => { for (const v of [a, b, c, a, c, d]) { glow.p.push(v[0], v[1], v[2]); glow.c.push(col[0], col[1], col[2]); } };
  const gdisc = (cx, y, cz, rx, rz, ax, az, col, seg = 10) => {   // radial gradient fan: bright centre, black rim (additive = soft pool)
    for (let k = 0; k < seg; k++) {
      const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2;
      const e = (a) => [cx + Math.cos(a) * rx * ax[0] + Math.sin(a) * rz * az[0], y, cz + Math.cos(a) * rx * ax[1] + Math.sin(a) * rz * az[1]];
      for (const [v, c] of [[[cx, y, cz], col], [e(a0), [0, 0, 0]], [e(a1), [0, 0, 0]]]) { glow.p.push(v[0], v[1], v[2]); glow.c.push(c[0], c[1], c[2]); }
    }
  };
  // a head-on lamp: lit in the glow mesh at night, a plain pale box by day
  const SW = 0.12;                            // sidewalk height
  const tang = (i) => { const a = at3(i, 0), b = at3(wrap(i + 2), 0), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };
  const outN = (i, sd) => { const a = at3(i, sd * 10), b = at3(i, sd * 11), l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; };

  // ------------------------------------------------------------------ 1. side-street mouths (closed for the race)
  {
    const want = MOBILE ? 3 : 8, stepI = Math.max(6, Math.floor(n / (want * 7)));
    let got = 0, side = 1;
    for (let i = Math.floor(rnd() * stepI * 0.5) + 6; i < n && got < want; i += stepI) {
      side = -side;
      let straight = true; for (let d = -14; d <= 14; d += 4) if (Math.abs(T.curvature[wrap(i + d)]) > 0.001) straight = false;
      if (!straight) continue;
      for (const sd of [side, -side]) {
        const f = rigidAt(i, sd, W + 4.5, 12), pts = [];
        for (let x = -6; x <= 6; x += 3) for (let z = 0; z <= 27; z += 3) { const m = f.M(x, 0, z); pts.push([m[0], m[2]]); }
        if (!free(pts, W + 3.2, 22, 1.0)) continue;
        fpTake(pts); st.stubs++; got++;
        const Y = 0.03, Q = (x, z, y = Y) => f.M(x, y, z), hint = (x, z) => { const m = f.M(x, 0, z); return [m[0], -5, m[2]]; };
        const rect = (x0, x1, z0, z1, y, col) => flat.quad(Q(x0, z0, y), Q(x1, z0, y), Q(x1, z1, y), Q(x0, z1, y), col, hint((x0 + x1) / 2, (z0 + z1) / 2));
        rect(-6, 6, 0, 28, Y, 0x2d3034);
        for (let x = -5.25; x < 6; x += 1.0) rect(x, x + 0.5, 2.2, 5.6, 0.06, 0xd9d9d1);   // zebra
        rect(-6, 0, 6.6, 7.1, 0.06, 0xd9d9d1);                                             // stop line
        rect(-6, -5.8, 7.6, 28, 0.06, 0xcfcfc8); rect(5.8, 6, 7.6, 28, 0.06, 0xcfcfc8);    // edge lines
        for (let z = 14; z < 25; z += 6) rect(-0.1, 0.1, z, z + 3, 0.06, 0xd8b030);        // centre dashes
        misc.frame(f);
        for (let x = -6, k = 0; x < 5.5; x += 2.45, k++) { misc.box(x, x + 2.3, 0, 0.82, 0.25, 1.15, 0x9a9a95); misc.box(x + 0.3, x + 2.0, 0.82, 0.88, 0.45, 0.95, 0xb4b4ae); if (k % 2) misc.box(x + 0.4, x + 1.9, 0.5, 0.64, 1.14, 1.17, 0xd9541a); }   // blocks, every other one with an orange reflective band
        // mast-arm signals on the corner poles
        for (const cx of [-6.9, 6.9]) {
          const dir = cx < 0 ? 1 : -1, ex = cx + dir * 6.6;
          misc.frame(ID);
          const pb = f.M(cx, 0, 9), pt = f.M(cx, 6.4, 9), ab = f.M(cx, 5.8, 9), ae = f.M(ex, 5.7, 9);
          misc.beam(pb, pt, 0.26, 0x3a3d42); misc.beam(ab, ae, 0.16, 0x3a3d42);
          for (const hx of [cx + dir * 3.2, cx + dir * 6.2]) {
            const c0 = f.M(hx, 4.2, 9), c1 = f.M(hx, 5.7, 9); misc.beam(c0, c1, 0.42, 0x15171a, 0.36);
            const on = rnd() < 0.66 ? 0 : 2, cols = [[1.0, 0.1, 0.08], [1.0, 0.65, 0.05], [0.1, 1.0, 0.35]];
            for (let L = 0; L < 3; L++) {
              const y = 5.3 - L * 0.46, q = (dx, dy) => f.M(hx + dx, y + dy, 9.2), lit = night && L === on;
              const A = q(-0.15, -0.15), B = q(0.15, -0.15), Cc = q(0.15, 0.15), D = q(-0.15, 0.15);
              if (lit) { const g = cols[L]; gq(A, B, Cc, D, [g[0] * 2.6, g[1] * 2.6, g[2] * 2.6]); const gc = f.M(hx, y, 9.3); gdisc(gc[0], gc[1], gc[2], 0.9, 0.9, [1, 0], [0, 1], g.map((v) => v * 0.25), 8); }
              else misc.quad(A, B, Cc, D, L === on ? [cols[L][0] * 0.55, cols[L][1] * 0.55, cols[L][2] * 0.55] : [0.12, 0.12, 0.13], f.M(hx, y, 5));
            }
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------ 2. sidewalk + hedge strip (visual only: checks, does not occupy)
  const SW0 = W + 4.5, SW1 = W + 9.5, HG1 = W + 10.3;
  {
    const k = Math.max(1, Math.round(6 / ds));
    const band = (i0, i1, sd, d0, d1, y0, y1, top, side) => {   // prism strip between offsets d0..d1: top + inner face + outer face
      const a0 = at3(i0, sd * d0), b0 = at3(i0, sd * d1), a1 = at3(i1, sd * d0), b1 = at3(i1, sd * d1);
      const P = (p, y) => [p[0], y, p[1]], mid = [(a0[0] + b1[0]) / 2, (y0 + y1) / 2, (a0[1] + b1[1]) / 2];
      misc.quad(P(a0, y1), P(b0, y1), P(b1, y1), P(a1, y1), top, [mid[0], -8, mid[2]]);
      misc.quad(P(a0, y0), P(a0, y1), P(a1, y1), P(a1, y0), side, mid);
      misc.quad(P(b0, y0), P(b0, y1), P(b1, y1), P(b1, y0), side, mid);
    };
    for (const sd of [-1, 1]) for (let i = 0; i < n; i += k) {
      const j = wrap(i + k), mm = wrap(i + (k >> 1));
      const pts = [[SW0, i], [SW1, i], [HG1, i], [SW0, mm], [HG1, mm], [SW0, j], [HG1, j]].map(([d, q]) => at3(q, sd * d));
      if (!free(pts, W + 3.3, 24, 1.3)) continue;
      band(i, j, sd, SW0, SW1, 0, SW, 0x8f8d86, 0xa6a49c); st.sidewalk++;
      if (!MOBILE && rnd() > 0.1) { const g = rr(0.8, 1.15); band(i, j, sd, SW1 + 0.15, HG1, SW, rr(0.7, 0.95), [0.1 * g, 0.24 * g, 0.075 * g], [0.075 * g, 0.19 * g, 0.06 * g]); st.hedge++; }
    }
  }

  // ------------------------------------------------------------------ 3. bus shelters and benches
  {
    const want = MOBILE ? 3 : 9, stepI = Math.max(10, Math.floor(n / (want * 1.4)));
    let got = 0, side = 1;
    for (let i = Math.floor(rnd() * stepI) + 10; i < n && got < want; i += stepI) {
      side = -side;
      const f = rigidAt(i, side, W + 6.6, 5), pts = [];
      for (let x = -2.6; x <= 2.6; x += 1.3) for (let z = -1.4; z <= 1.8; z += 1.6) { const m = f.M(x, 0, z); pts.push([m[0], m[2]]); }
      if (!free(pts, W + 4, 26, 1.6)) continue;
      fpTake(pts); got++; st.shelters++;
      misc.frame(f);
      misc.box(-2.15, 2.15, 2.42, 2.58, -0.9, 1.35, 0xc3c6cb);                     // roof
      misc.box(-2.1, -2.0, 0, 2.42, -0.8, -0.7, 0x44484e); misc.box(2.0, 2.1, 0, 2.42, -0.8, -0.7, 0x44484e);   // front posts
      misc.box(-2.1, 2.1, 0.35, 2.4, 1.05, 1.12, 0x20323b);                         // back glass
      misc.box(-2.1, -2.03, 0.35, 2.4, -0.7, 1.05, 0x20323b); misc.box(2.03, 2.1, 0.35, 2.4, -0.7, 1.05, 0x20323b);   // end glass
      misc.box(-1.5, 1.5, 0.44, 0.52, 0.45, 0.95, 0x6b4a2c);                        // bench
      misc.box(-1.45, -1.3, 0, 0.44, 0.5, 0.9, 0x2a2a2d); misc.box(1.3, 1.45, 0, 0.44, 0.5, 0.9, 0x2a2a2d);
      const ad = [[1, 0.2, 0.85], [0.2, 0.9, 1], [1, 0.75, 0.25], [0.9, 0.95, 1]][i % 4];
      const A = f.M(-1.55, 0.55, 1.0), B = f.M(1.55, 0.55, 1.0), Cc = f.M(1.55, 2.2, 1.0), D = f.M(-1.55, 2.2, 1.0);   // lit ad panel facing the road
      if (night) { gq(A, B, Cc, D, ad.map((v) => v * 1.5)); const gc = f.M(0, 0, -1.8); gdisc(gc[0], SW + 0.02, gc[2], 3.2, 2.2, tang(i), outN(i, side), ad.map((v) => v * 0.16), 10); }
      else misc.quad(A, B, Cc, D, ad.map((v) => v * 0.75), f.M(0, 1.4, 4));
    }
    const benchStep = Math.max(6, Math.round(110 / ds / mf));
    for (let i = Math.floor(rnd() * benchStep) + 5, k = 0; i < n; i += benchStep, k++) {
      const sd = k % 2 ? 1 : -1, f = rigidAt(i, sd, W + 8.4, 2), m = f.M(0, 0, 0), m2 = f.M(0, 0, 0.5);
      if (!free([[m[0], m[2]], [m2[0], m2[2]]], W + 4, 26, 2.2)) continue;
      fpTake([[m[0], m[2]]]); st.benches++;
      misc.frame(f);
      misc.box(-0.9, 0.9, 0.42, 0.5, -0.25, 0.25, 0x6b4a2c); misc.box(-0.9, 0.9, 0.55, 0.9, 0.22, 0.28, 0x6b4a2c);
      misc.box(-0.8, -0.7, 0, 0.42, -0.2, 0.2, 0x2a2a2d); misc.box(0.7, 0.8, 0, 0.42, -0.2, 0.2, 0x2a2a2d);
    }
  }

  // ------------------------------------------------------------------ 4. street lights (both sides, ~30 m, LED heads on arms over the verge)
  {
    const gap = 30 * mf;
    for (const sd of [-1, 1]) {
      let s = rr(0, gap);
      for (let i = Math.round(s / ds); i < n; i += Math.max(1, Math.round((gap + rr(-2, 2)) / ds))) {
        const P = at3(i, sd * (W + 5.4)), o = outN(i, sd), tg = [-o[1], o[0]];
        if (!free([P, [P[0] - o[0] * 2.5, P[1] - o[1] * 2.5]], W + 2.5, 26, 2.0) || keep.some((k) => Math.hypot(P[0] - k[0], P[1] - k[1]) < k[2])) continue;
        fpTake([P]); st.lights++;
        const H = 10.5, ax = -o[0], az = -o[1];                                    // arm direction: toward the track
        misc.frame(ID);
        misc.box(P[0] - 0.3, P[0] + 0.3, SW, SW + 0.35, P[1] - 0.3, P[1] + 0.3, 0x55585d);          // base
        misc.beam([P[0], SW, P[1]], [P[0], 4.2, P[1]], 0.3, 0x4c5056); misc.beam([P[0], 4.2, P[1]], [P[0], H, P[1]], 0.2, 0x4c5056);
        misc.beam([P[0], H - 0.5, P[1]], [P[0] + ax * 2.9, H + 0.35, P[1] + az * 2.9], 0.11, 0x4c5056);
        const h0 = [P[0] + ax * 1.6, H + 0.2, P[1] + az * 1.6], h1 = [P[0] + ax * 3.3, H + 0.4, P[1] + az * 3.3];
        misc.beam(h0, h1, 0.42, 0x2b2e33, 0.16);
        const y = H + 0.1, q = (u, v) => [h0[0] + (h1[0] - h0[0]) * u + tg[0] * v, y, h0[2] + (h1[2] - h0[2]) * u + tg[1] * v];
        const A = q(0.08, -0.17), B = q(0.92, -0.17), Cc = q(0.92, 0.17), D = q(0.08, 0.17);
        if (night) {
          gq(A, B, Cc, D, [2.6, 2.3, 1.7]);
          const e = [h1[0] + ax * 0.2, y + 0.4, h1[2] + az * 0.2]; gq([e[0] - 0.3, e[1], e[2] - 0.3], [e[0] + 0.3, e[1], e[2] - 0.3], [e[0] + 0.3, e[1], e[2] + 0.3], [e[0] - 0.3, e[1], e[2] + 0.3], [0.5, 0.45, 0.33]);
          gdisc(P[0] + ax * 2.5, SW + 0.02, P[1] + az * 2.5, 9.5, 6.5, [tg[0], tg[1]], [o[0], o[1]], [0.19, 0.155, 0.1], 10);
        } else misc.quad(A, B, Cc, D, 0xd9dadc, [A[0], 30, A[2]]);
      }
    }
  }

  // ------------------------------------------------------------------ 5. palms
  const gH = (k) => { let x = Math.sin(k * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
  const fanG = fanPalm(), dateG = datePalm(12, MOBILE);
  const inst = { fan: [], date: [] };
  {
    // the number of palms is capped so a long circuit stays within the budget
    const cap = MOBILE ? 260 : 950, base = 9.5 * mf;
    const gapScale = Math.max(1, (T.length * 2 / base) / cap);
    for (const sd of [-1, 1]) {
      let i = Math.round(rr(0, 8) / ds), run = -1, type = 0;
      for (; i < n; ) {
        const along = i * ds, r = Math.floor(along / 260);
        if (r !== run) { run = r; type = gH(r * 3.17 + 1.3) > 0.42 ? 0 : 1; }   // fan avenue vs date avenue, same on both sides
        const gap = (type ? 12 : 9) * mf * gapScale * rr(0.9, 1.15), d = W + 7.6 + rr(-0.25, 0.25);
        const P = at3(i, sd * d);
        i += Math.max(1, Math.round(gap / ds));
        if (!free([P], W + 4.5, 26, 2.4) || nearCityPalm(P[0], P[1])) continue;
        fpTake([P]);
        inst[type ? "date" : "fan"].push(P[0], P[1], type ? rr(0.88, 1.15) : rr(0.76, 1.2), rr(0, Math.PI * 2));
        // tree pit + shrubs
        misc.frame(ID); const x = P[0], z = P[1];
        misc.box(x - 1.15, x + 1.15, 0, SW + 0.1, z - 1.15, z + 1.15, [0.2, 0.15, 0.1]);
        if (!MOBILE) for (let b = 0; b < 3; b++) { const a = rr(0, 6.28) , rad = rr(0.55, 1.0), bx = x + Math.cos(a) * rad, bz = z + Math.sin(a) * rad, s = rr(0.28, 0.45), g = rr(0.8, 1.2); blob(bx, SW + 0.05, bz, s, [0.1 * g, 0.26 * g, 0.08 * g]); }
        if (night) { const g = type ? 0.55 : 0.5; gdisc(x, SW + 0.14, z, 2.4, 2.4, [1, 0], [0, 1], [g * 1.0, g * 0.58, g * 0.2], 10); }
      }
    }
  }
  function blob(x, y, z, s, col) {   // low shrub: flattened octahedron
    const t = [x, y + s * 1.05, z], b = [x, y - 0.02, z], r = [[x + s, y + s * 0.3, z], [x, y + s * 0.3, z + s], [x - s, y + s * 0.3, z], [x, y + s * 0.3, z - s]];
    for (let k = 0; k < 4; k++) { misc.tri(t, r[k], r[(k + 1) % 4], col, b); misc.tri(b, r[(k + 1) % 4], r[k], [col[0] * 0.6, col[1] * 0.6, col[2] * 0.6], t); }
  }
  for (const [key, g, H, upH] of [["fan", fanG, 20, 9], ["date", dateG, 12, 5.5]]) {
    const arr = inst[key], cnt = arr.length / 4; if (!cnt) continue;
    const mat = std({ map: key === "date" ? C.leaves : null, alphaTest: key === "date" ? 0.31 : 0, vertexColors: true, roughness: 0.86, side: THREE.DoubleSide });
    mat.customProgramCacheKey = () => "strip-palm-" + key;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uT = TT; sh.uniforms.uUp = lamps || { value: night ? 1 : 0 }; sh.uniforms.uUpH = { value: upH }; sh.uniforms.uSway = { value: key === "fan" ? 0.0006 : 0.0011 };
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float fl; uniform float uT; uniform float uSway; varying float vH;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vH = position.y;
          float swP = uT * 0.75 + instanceMatrix[3].x * 0.071 + instanceMatrix[3].z * 0.093;
          float swK = position.y * position.y * uSway;
          transformed.x += (sin(swP) + 0.45 * sin(swP * 2.7 + 1.3)) * swK;
          transformed.z += cos(swP * 0.83 + 0.7) * swK * 0.7;
          transformed.y += fl * sin(uT * 2.2 + swP * 4.0 + position.x * 1.7 + position.z * 1.3) * 0.12;
          transformed.xz += fl * vec2(sin(uT * 1.7 + position.z * 2.3), cos(uT * 1.9 + position.x * 2.1)) * 0.05;`);
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vH; uniform float uUp; uniform float uUpH;")
        .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
          totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.62, 0.3) * uUp * 1.2 * smoothstep(uUpH, 0.0, vH);`);
    };
    const im = new THREE.InstancedMesh(g, mat, cnt), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    for (let k = 0; k < cnt; k++) {
      const s = arr[k * 4 + 2]; q.setFromAxisAngle(up, arr[k * 4 + 3]);
      im.setMatrixAt(k, m4.compose(ps.set(arr[k * 4], SW, arr[k * 4 + 1]), q, sc.set(s, s * rr(0.97, 1.04), s)));
      im.setColorAt(k, col.setRGB(rr(0.85, 1.12), rr(0.9, 1.12), rr(0.85, 1.1)));
    }
    im.computeBoundingSphere(); im.userData.noAO = true; im.name = "strip_palms_" + key;
    addMesh(im, { cast: !MOBILE }); st[key] = cnt; st.palms += cnt; st.draws++; st.tris += g.attributes.position.count / 3 * cnt;
  }

  // People gather at the railing only after the street furniture has
  // claimed its sites. Batch neighbouring groups together for culling.
  st.spectators=0;
  if (C.audience) {
    const increment=Math.max(1,Math.ceil((MOBILE ? 76 : 39)/ds));
    for(const sd of [-1,1]) for(let start=0;start<n;start+=increment*5) {
      const crowd=C.audience.batch(new THREE.Matrix4(),true);
      for(let i=start;i<Math.min(n,start+5*increment);i+=increment) {
        if (rnd()<0.32 || Math.abs(T.curvature[i])>0.004) continue;
        const f=rigidAt(i,sd,W+2.65,16);
        const samples=[];
        for(let x=-8;x<=8;x+=2) for(const z of [-0.85,1]) {
          const p=f.M(x,0,z);
          samples.push([p[0],p[2]]);
        }
        if(!free(samples,W+1.4,22,1.6)) continue;
        misc.frame(f);
        misc.box(-8,8,0,0.21,-0.84,1,0x888681);
        misc.box(-8,8,1.25,1.33,-0.85,-0.77,0x757c80);
        for(let x=-8;x<=8;x+=4) misc.box(x-0.045,x+0.045,0.2,1.26,-0.85,-0.77,0x45484b);
        const yaw=Math.atan2(f.n0x,f.n0z)+Math.PI;
        for(let x=-7.6;x<=7.6;x+=0.73) {
          if(rnd()<0.16) continue;
          crowd.add(...f.M(x,0.21,rr(-0.43,-0.08)),0.96,true,yaw);
          st.spectators++;
        }
      }
      crowd.build();
    }
  }

  // ------------------------------------------------------------------ glow mesh (night)
  if (glow.p.length) {
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(glow.p, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(glow.c, 3));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
    m.userData.noAO = true; m.name = "strip_glow"; m.frustumCulled = false;
    if (lamps) m.onBeforeRender = () => { m.material.opacity = lamps.value; };
    addMesh(m, {}); st.draws++; st.tris += glow.p.length / 9;
  }
  st.tris += Math.round((misc.p.length + flat.p.length - t0) / 9);   // the merged part
  return st;

  // ------------------------------------------------------------------ palm geometry (real size, metres)
  function fanPalm() {
    const P = [], Cc = [], N = [], F = [], H = 20;
    const vtx = (p, c, nn, f) => { P.push(p[0], p[1], p[2]); Cc.push(c[0], c[1], c[2]); N.push(nn[0], nn[1], nn[2]); F.push(f); };
    const tri = (a, b, c, ca, cb, cc, fa = 0, fb = 0, fc = 0) => {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
      vtx(a, ca, [nx, ny, nz], fa); vtx(b, cb, [nx, ny, nz], fb); vtx(c, cc, [nx, ny, nz], fc);
    };
    const lean = (t) => 0.9 * t * t;
    const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
    // trunk
    const R = 10, seg = 8;
    const rad = (t) => 0.17 + 0.14 * Math.exp(-t * 14) + 0.03 * (1 - t);
    const tp = (t, a) => [lean(t) + Math.cos(a) * rad(t), t * H, Math.sin(a) * rad(t)];
    for (let r = 0; r < R; r++) {
      const t0 = r / R, t1 = (r + 1) / R;
      for (let s = 0; s < seg; s++) {
        const a0 = s / seg * Math.PI * 2, a1 = (s + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
        const k = r % 2 ? 0.86 : 1.04;
        const col = mix([0.47, 0.41, 0.34], [0.4, 0.35, 0.25], Math.max(0, (t0 - 0.78) / 0.22)).map((v) => v * k * (0.94 + 0.12 * ((s * 7 + r * 3) % 5) / 4));
        const n0 = [Math.cos(a0), 0.12, Math.sin(a0)], n1 = [Math.cos(a1), 0.12, Math.sin(a1)];
        const A = tp(t0, a0), B = tp(t0, a1), Cq = tp(t1, a1), D = tp(t1, a0);
        vtx(A, col, n0, 0); vtx(B, col, n1, 0); vtx(Cq, col, n1, 0); vtx(A, col, n0, 0); vtx(Cq, col, n1, 0); vtx(D, col, n0, 0);
      }
    }
    const top = [lean(1), H, 0];
    {   // the shaggy skirt of dead fronds under the crown
      const sk = [0.33, 0.25, 0.16], NS = 8;
      for (let s = 0; s < NS; s++) {
        const a0 = s / NS * Math.PI * 2, a1 = (s + 1) / NS * Math.PI * 2;
        const T0 = [top[0] + Math.cos(a0) * 0.34, H - 0.3, Math.sin(a0) * 0.34], T1 = [top[0] + Math.cos(a1) * 0.34, H - 0.3, Math.sin(a1) * 0.34];
        const B0 = [top[0] + Math.cos(a0) * 0.85, H - (s % 2 ? 2.2 : 3.4), Math.sin(a0) * 0.85], B1 = [top[0] + Math.cos(a1) * 0.85, H - (s % 2 ? 3.4 : 2.2), Math.sin(a1) * 0.85];
        tri(T0, T1, B1, sk, sk, mix(sk, [0.2, 0.15, 0.1], 0.6)); tri(T0, B1, B0, sk, mix(sk, [0.2, 0.15, 0.1], 0.6), mix(sk, [0.2, 0.15, 0.1], 0.6));
      }
      // fan fronds: a short petiole, then a ring-fan of narrow, drooping leaflets
      const NF = 14, NL = 9, ELS = [62, 40, 20, 4, -14, -30, 50, 28, 8, -8, -24, 14, -40, 34];
      for (let k = 0; k < NF; k++) {
        const az = k * 2.39996 + 0.3, e = ELS[k] * Math.PI / 180, ce = Math.cos(e), se = Math.sin(e);
        const v = [ce * Math.cos(az), se, ce * Math.sin(az)], Lp = 1.5 + 0.25 * (k % 3), E = [top[0] + v[0] * Lp, top[1] + v[1] * Lp, top[2] + v[2] * Lp];
        const lat = [-Math.sin(az), 0, Math.cos(az)];
        let fw = [v[0], v[1] - 0.5, v[2]]; { const l = Math.hypot(...fw); fw = fw.map((q) => q / l); }
        const lc = mix([0.1, 0.23, 0.065], [0.14, 0.28, 0.08], (k % 4) / 4), tc = mix(lc, [0.26, 0.36, 0.11], 1);
        const pe = [0.28, 0.25, 0.12];
        tri([top[0] + lat[0] * 0.05, top[1], top[2] + lat[2] * 0.05], [top[0] - lat[0] * 0.05, top[1], top[2] - lat[2] * 0.05], E, pe, pe, pe);
        const Rb = 1.55 + 0.2 * ((k + 1) % 3);
        for (let j = 0; j < NL; j++) {
          const ph = (j / (NL - 1) - 0.5) * 2.5, c1 = Math.cos(ph), s1 = Math.sin(ph);
          const dj = [fw[0] * c1 + lat[0] * s1, fw[1] * c1, fw[2] * c1 + lat[2] * s1], pj = [-fw[0] * s1 + lat[0] * c1, -fw[1] * s1, -fw[2] * s1 + lat[2] * c1];
          const droop = 0.35 + 0.55 * Math.abs(ph);
          const tip = [E[0] + dj[0] * Rb, E[1] + dj[1] * Rb - droop, E[2] + dj[2] * Rb], mid = [E[0] + dj[0] * Rb * 0.55, E[1] + dj[1] * Rb * 0.55 - droop * 0.18, E[2] + dj[2] * Rb * 0.55], w = 0.2;
          tri(E, [mid[0] + pj[0] * w, mid[1], mid[2] + pj[2] * w], tip, lc, lc, tc, 0.1, 0.5, 1);
          tri(E, tip, [mid[0] - pj[0] * w, mid[1], mid[2] - pj[2] * w], lc, tc, lc, 0.1, 1, 0.5);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(Cc, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3)); g.setAttribute("fl", new THREE.Float32BufferAttribute(F, 1));
    g.computeBoundingSphere(); return g;
  }
}
