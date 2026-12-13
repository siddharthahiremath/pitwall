// PITWALL Rally: head- and tail-light styles for the rally car. A style does NOT add meshes: it swaps the car shell's own "headlight" /
// "brakelight" mesh for a cached copy (shared by every car with that style) made of
//   - the STOCK lamp triangles, which already sit exactly on the body, recoloured through their vertex colours (dark housing, smoked lens, tape), and
//   - extra lens / bezel / strip geometry that is built ON those triangles (rays are cast onto the stock lamp surface, so every lamp stands on
//     the real surface with its base just below it and follows its slope).
// Because it is still the headlight / brakelight mesh, everything that already knows that mesh keeps working: panels.js sorts its triangles
// into the bumper / quarter / trunk that carries it (so a lamp is torn off, hangs loose or dents with that panel), damage.js kills the
// lamp on the side that was hit, the brake path in world.js (material emissive) lights the new lenses, and no draw call is added.
// Vertex colour code (kitfx.js patchLamp reads it): r,g,b all near the same = a lit lens (colour = its tint, emission = the material's
// emissive x colour); green well below red = an unlit part: the diffuse grey is the red channel (dark housing, tape, chrome bezel).
import * as THREE from "three";
import { soup, loft, revolve, finish, frame, toGeometry } from "./partgeo.js";

const LIT = [1, 1, 1], HOUSE = [0.14, 0.04, 0.14], BEZEL = [0.86, 0.26, 0.86], SMOKE = [0.3, 0.2, 0.2], TAPE = [0.05, 0.015, 0.05], HSMOKE = [0.3, 0.28, 0.28], AMBER = [1, 0.62, 0.2];

// ---------------------------------------------------------------- the stock lamp surface
/** the triangles of a geometry whose centre passes test(x, y, z): a Float32Array of 9 numbers each */
function pick(geo, test) {
  const P = geo.attributes.position, ix = geo.index, n = (ix ? ix.count : P.count) / 3, out = [];
  for (let t = 0; t < n; t++) {
    const v = [0, 1, 2].map((k) => (ix ? ix.getX(3 * t + k) : 3 * t + k));
    const c = [0, 0, 0];
    for (const i of v) { c[0] += P.getX(i) / 3; c[1] += P.getY(i) / 3; c[2] += P.getZ(i) / 3; }
    if (test(c[0], c[1], c[2])) for (const i of v) out.push(P.getX(i), P.getY(i), P.getZ(i));
  }
  return new Float32Array(out);
}
const V = (a, b, c) => new THREE.Vector3(a, b, c);
/** nearest hit of the ray (o, d) on the triangle list T -> {p, n (the face normal, towards the ray)} or null */
function hit(T, o, d) {
  let best = null, bt = Infinity;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), h = new THREE.Vector3(), s = new THREE.Vector3(), q = new THREE.Vector3();
  const O = V(...o), D = V(...d).normalize();
  for (let i = 0; i < T.length; i += 9) {
    e1.set(T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]); e2.set(T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]);
    h.crossVectors(D, e2); const a = e1.dot(h);
    if (Math.abs(a) < 1e-9) continue;
    const f = 1 / a; s.set(O.x - T[i], O.y - T[i + 1], O.z - T[i + 2]);
    const u = f * s.dot(h); if (u < 0 || u > 1) continue;
    q.crossVectors(s, e1); const v = f * D.dot(q); if (v < 0 || u + v > 1) continue;
    const t = f * e2.dot(q);
    if (t > 1e-5 && t < bt) { bt = t; best = new THREE.Vector3().crossVectors(e1, e2).normalize(); }
  }
  if (!best) return null;
  if (best.dot(D) > 0) best.negate();
  return { p: O.clone().addScaledVector(D, bt), n: best };
}
/** the patch's own axes: n (mean outward normal), t (long axis), b, and the extents of its vertices along t and b */
function analyse(T) {
  const n = new THREE.Vector3(), c = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  const k = T.length / 3;
  for (let i = 0; i < T.length; i += 9) {
    e1.set(T[i + 3] - T[i], T[i + 4] - T[i + 1], T[i + 5] - T[i + 2]); e2.set(T[i + 6] - T[i], T[i + 7] - T[i + 1], T[i + 8] - T[i + 2]);
    n.add(a.crossVectors(e1, e2));
  }
  n.normalize();
  for (let i = 0; i < T.length; i += 3) c.add(a.set(T[i], T[i + 1], T[i + 2]));
  c.multiplyScalar(1 / k);
  const up = Math.abs(n.z) > 0.9 ? V(1, 0, 0) : V(0, 0, 1);
  let u = new THREE.Vector3().crossVectors(up, n).normalize(), w = new THREE.Vector3().crossVectors(n, u);
  let sxx = 0, sxy = 0, syy = 0;
  for (let i = 0; i < T.length; i += 3) { a.set(T[i] - c.x, T[i + 1] - c.y, T[i + 2] - c.z); const x = a.dot(u), y = a.dot(w); sxx += x * x; sxy += x * y; syy += y * y; }
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), t = u.clone().multiplyScalar(Math.cos(th)).addScaledVector(w, Math.sin(th)).normalize(), bb = new THREE.Vector3().crossVectors(n, t);
  let t0 = 1e9, t1 = -1e9, b0 = 1e9, b1 = -1e9;
  for (let i = 0; i < T.length; i += 3) { a.set(T[i] - c.x, T[i + 1] - c.y, T[i + 2] - c.z); const x = a.dot(t), y = a.dot(bb); t0 = Math.min(t0, x); t1 = Math.max(t1, x); b0 = Math.min(b0, y); b1 = Math.max(b1, y); }
  void b;
  return { n, c, t, b: bb, t0, t1, b0, b1 };
}
/** the surface point at (u, v) in the patch's own frame, found by a ray along -n from above it */
const at = (T, A, u, v) => hit(T, A.c.clone().addScaledVector(A.t, u).addScaledVector(A.b, v).addScaledVector(A.n, 0.5).toArray(), A.n.clone().negate().toArray());

// ---------------------------------------------------------------- pieces built on a hit
/** run fn() in a frame standing on the hit (z = the surface normal, x along `along`), sunk 3 mm into the surface so no gap shows */
function stand(S, h, along, fn) {
  const z = h.n, x = along.clone().addScaledVector(z, -along.dot(z)).normalize(), y = new THREE.Vector3().crossVectors(z, x);
  const m = new THREE.Matrix4().makeBasis(x, y, z).setPosition(h.p.clone().addScaledVector(z, -0.003));
  frame(S, m, fn);
}
/** a round lamp: a chrome bezel ring, a recessed lit lens and a dark reflector behind it. r = lens radius, col = the lens tint */
function round(S, h, along, r, col = LIT, lift = 0.016) {
  stand(S, h, along, () => {
    finish(S, BEZEL, () => revolve(S, [[0.0, r * 1.02], [lift + 0.003, r * 1.02], [lift + 0.003, r * 1.2], [0.0, r * 1.2]], [0, 0, 0], [0, 0, 1], 14));
    finish(S, HOUSE, () => revolve(S, [[0.004, 0], [0.004, r * 1.0]], [0, 0, 0], [0, 0, 1], 14));
    finish(S, col, () => revolve(S, [[lift + 0.004, 0], [lift - 0.001, r * 0.6], [0.008, r * 1.0]], [0, 0, 0], [0, 0, 1], 14));
  });
}
/** a ribbon of width w standing h proud of the surface along the points [[u, v], ...] (or direct hits), colour col */
function ribbon(S, hits, w, h, col) {
  const H = hits.filter(Boolean);
  if (H.length < 2) return;
  const rings = H.map((q, i) => {
    const a = H[Math.max(0, i - 1)].p, b = H[Math.min(H.length - 1, i + 1)].p;
    const tg = new THREE.Vector3().subVectors(b, a).normalize(), bb = new THREE.Vector3().crossVectors(q.n, tg).normalize();
    return [[-1, -0.004], [1, -0.004], [1, h], [-1, h]].map(([s, z]) => q.p.clone().addScaledVector(bb, s * w / 2).addScaledVector(q.n, z).toArray());
  });
  finish(S, col, () => loft(S, rings));
}

// ---------------------------------------------------------------- headlights
function headlights(S, geo, style) {
  for (const sd of [1, -1]) {
    const T = pick(geo, (x, y) => y * sd > 0.3);
    if (!T.length) continue;
    const A = analyse(T), Lt = A.t1 - A.t0, Lb = A.b1 - A.b0, mt = (A.t0 + A.t1) / 2, mb = (A.b0 + A.b1) / 2;
    const P = (u, v) => at(T, A, mt + u * Lt, mb + v * Lb);
    if (style === "twin") {
      for (const u of [-0.22, 0.24]) { const h = P(u, 0.0); if (h) round(S, h, A.t, Math.min(0.062, Lb * 0.3)); }
    } else if (style === "proj") {
      for (const u of [-0.2, 0.22]) {
        const h = P(u, 0.0); if (!h) continue;
        const r = Math.min(0.048, Lb * 0.24);
        round(S, h, A.t, r);
        stand(S, h, A.t, () => finish(S, LIT, () => revolve(S, [[0.0, r * 1.34], [0.012, r * 1.34], [0.012, r * 1.5], [0.0, r * 1.5]], [0, 0, 0], [0, 0, 1], 18)));   // the DRL ring
      }
    } else if (style === "led") {
      const N = 10, pts = (v) => Array.from({ length: N }, (_, i) => P(-0.4 + 0.8 * (i / (N - 1)), v));
      ribbon(S, pts(0.02), 0.034, 0.014, LIT);
      ribbon(S, pts(-0.12), 0.012, 0.01, BEZEL);
      ribbon(S, pts(0.16), 0.012, 0.01, BEZEL);
    } else if (style === "taped") {
      const N = 8, line = (a, b) => Array.from({ length: N }, (_, i) => P(a[0] + (b[0] - a[0]) * (i / (N - 1)), a[1] + (b[1] - a[1]) * (i / (N - 1))));
      ribbon(S, line([-0.42, -0.4], [0.42, 0.4]), 0.03, 0.004, TAPE);
      ribbon(S, line([-0.42, 0.4], [0.42, -0.4]), 0.03, 0.004, TAPE);
    }
  }
}

// ---------------------------------------------------------------- taillights
const rearTris = (geo, sd) => pick(geo, (x, y, z) => x < -1.3 && z < 0.5 && (sd === 0 || y * sd > 0));
/** the z range of the rear patch around y0 and a ray onto it from behind */
function rearAt(T, y0, dz = 0) {
  let z0 = 1e9, z1 = -1e9;
  for (let i = 0; i < T.length; i += 3) if (Math.abs(T[i + 1] - y0) < 0.05) { z0 = Math.min(z0, T[i + 2]); z1 = Math.max(z1, T[i + 2]); }
  if (z1 < z0) return null;
  const zc = (z0 + z1) / 2 + dz * (z1 - z0), h = hit(T, [-3.2, y0, zc], [1, 0, 0]);
  return h ? { h, zr: z1 - z0, zc } : null;
}
function taillights(S, geo, style) {
  if (style === "bar") {
    const T = rearTris(geo, 0), N = 25, hs = [];
    for (let i = 0; i < N; i++) { const r = rearAt(T, -0.74 + 1.48 * (i / (N - 1))); if (r) hs.push(r.h); }
    ribbon(S, hs, 0.04, 0.014, LIT);
    return;
  }
  for (const sd of [1, -1]) {
    const T = rearTris(geo, sd);
    if (!T.length) continue;
    let yb = 0.6, zb = 0;                                    // where the crescent is tallest: the big lamps go there
    for (let y = 0.3; y < 0.8; y += 0.02) { const r = rearAt(T, sd * y); if (r && r.zr > zb) { zb = r.zr; yb = y; } }
    if (style === "round") {
      for (const [y, k, col] of [[yb, 1, LIT], [yb - 0.17, 0.72, AMBER]]) { const r = rearAt(T, sd * y); if (r) round(S, r.h, V(0, 1, 0), Math.max(0.026, Math.min(0.058, r.zr * 0.36)) * k, col, 0.02); }
    } else if (style === "blades") {
      for (const y of [yb - 0.24, yb - 0.12, yb]) {
        const hs = [-0.4, -0.2, 0, 0.2, 0.4].map((dz) => { const r = rearAt(T, sd * y, dz); return r && r.h; });
        ribbon(S, hs, 0.024, 0.014, LIT);
      }
    }
  }
}

// ---------------------------------------------------------------- the cached lamp geometry
const cache = new WeakMap();      // stock lamp geometry -> Map(style -> geometry)
/** a copy of the stock lamp geometry in the given style (kind: "headlight" | "brakelight"); the stock one for "stock" */
export function lampGeo(geo, kind, style) {
  if (!style || style === "stock") return geo;
  let m = cache.get(geo);
  if (!m) cache.set(geo, (m = new Map()));
  let g = m.get(style);
  if (g) return g;
  const S = soup();
  (kind === "headlight" ? headlights : taillights)(S, geo, style);
  const P = geo.attributes.position, N = geo.attributes.normal, ix = geo.index, nv = P.count, nb = S.p.length / 3;
  const pos = new Float32Array((nv + nb) * 3), nor = new Float32Array((nv + nb) * 3), col = new Float32Array((nv + nb) * 3);
  const base = kind === "headlight" ? (style === "taped" ? HSMOKE : HOUSE) : (style === "smoked" ? SMOKE : HOUSE);
  for (let i = 0; i < nv; i++) {
    pos[3 * i] = P.getX(i); pos[3 * i + 1] = P.getY(i); pos[3 * i + 2] = P.getZ(i);
    nor[3 * i] = N.getX(i); nor[3 * i + 1] = N.getY(i); nor[3 * i + 2] = N.getZ(i);
    const c = kind === "brakelight" && P.getZ(i) > 0.5 ? LIT : base;       // the third brake light on the roof edge stays as it is
    col[3 * i] = c[0]; col[3 * i + 1] = c[1]; col[3 * i + 2] = c[2];
  }
  pos.set(S.p, nv * 3); nor.set(S.n, nv * 3); col.set(S.c, nv * 3);
  const ni = ix ? ix.count : nv, idx = new Uint32Array(ni + nb);
  for (let i = 0; i < ni; i++) idx[i] = ix ? ix.getX(i) : i;
  for (let i = 0; i < nb; i++) idx[ni + i] = nv + i;
  g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  m.set(style, g);
  return g;
}
export { toGeometry };
