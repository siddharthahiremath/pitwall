// Crushed and folded bodywork: the shape of the car follows the server's c.dfm (race/damage.py deform):
//   d:    [[bx, by, sev, px, py], ...]  crush points, body frame (x forward, y LEFT, metres), sev 0..1, pushed along (px, py)
//   bend: [bx, rad]                     a T-boned chassis folded about body x = bx (+ = hit on the left: the ends swing left)
//   n:    0..1                          the nose crushed in by a heavy hit square on it: the crash structure folds in on itself,
//                                       shortening the nose by up to NOSE_L, wrinkled, pinched in and drooping; the wing goes back with it
// The model's geometry is shared by every car, so a car that needs it gets its own copy of the vertex positions and normals
// of the level of detail it is drawn at (built once per change; the zone pieces of nova.js share the same copies, so a
// drooping wing keeps its dent). Normals are tilted by the dent's slope so a dent catches the light, and turned with the fold.
// The wheels go with the fold in nova.js applyDamage (bendAngle); the driver leaves in nova.js too (c.dfm.nodrv).
import * as THREE from "three";
import { bendAngle, bendPivotZ, PIVOTS } from "./nova.js";

const MAX_D = 0.42;          // no vertex moves further than this (m) for the dents
const NOSE_TIP = 2.86, NOSE_X0 = 1.7, NOSE_L = 0.75;   // car frame: the tip of the nose, the bulkhead it crushes back to (m)
const crumple = (x, y, z) => 0.55 * Math.sin(x * 13.1 + y * 7.7 + 1.3) * Math.cos(z * 11.3 - x * 5.9) + 0.45 * Math.sin(y * 19.7 - z * 9.1 + x * 3.3);

// dents in the viewer's car frame (x forward, y up, z right): centre, push direction, size, radii
function dentsOf(list) {
  return (list || []).map(([bx, by, sev, px, py]) => {
    const side = Math.abs(by) > 0.45 && Math.abs(px || 0) < 0.6;
    const intake = side && bx > 0.0 && bx < 0.9;               // the sidepod inlet: its lip folds in and down
    const pl = Math.hypot(px || 0, py || 0) || 1;
    return {
      cx: bx, cy: side ? (intake ? 0.5 : 0.42) : 0.32, cz: -by,
      px: (px || 0) / pl, pz: -(py || 0) / pl,
      a: Math.min(1, sev) * (intake ? 0.36 : 0.3),
      rx: (side ? 0.55 : 0.45) + 0.45 * Math.min(1, sev), ry: side ? 0.42 : 0.5, rz: side ? 0.55 : 0.6,
      intake,
    };
  });
}

// deform positions + normals (Float32Array, xyz) in place. off: the car-frame origin of this geometry (pivoted parts)
function deformArrays(P, N, D, bend, off, nose) {
  const ox = off.x, oy = off.y, oz = off.z, n = P.length / 3;
  const pz = bend ? bendPivotZ(bend) : 0;
  for (let i = 0; i < n; i++) {
    const k = i * 3;
    let x = P[k] + ox, y = P[k + 1] + oy, z = P[k + 2] + oz;
    let nx = N ? N[k] : 0, ny = N ? N[k + 1] : 1, nz = N ? N[k + 2] : 0;
    let ux = 0, uy = 0, uz = 0, gx = 0, gy = 0, gz = 0;
    for (const d of D) {
      const dx = (x - d.cx) / d.rx, dy = (y - d.cy) / d.ry, dz = (z - d.cz) / d.rz, r2 = dx * dx + dy * dy + dz * dz;
      if (r2 >= 1) continue;
      const q = 1 - r2, w = q * q, cr = 0.78 + 0.32 * crumple(x, y, z), g = d.a * cr;
      ux += d.px * g * w; uz += d.pz * g * w;
      if (d.intake) uy -= 0.35 * g * w * (y - 0.2);           // the inlet squashes down as it folds in
      // slope of the dent (for the normals): grad(w) = -4 q (dx/rx, dy/ry, dz/rz)
      const s = -4 * q * g;
      gx += s * dx / d.rx; gy += s * dy / d.ry; gz += s * dz / d.rz;
    }
    if (ux || uy || uz) {
      const l = Math.hypot(ux, uy, uz);
      if (l > MAX_D) { const f = MAX_D / l; ux *= f; uy *= f; uz *= f; }
      x += ux; y += uy; z += uz;
      if (N) {   // n' = n - (n . push) (grad - (grad . n) n): the walls of a dent face into it
        const ul = l || 1, pxu = ux / ul, pyu = uy / ul, pzu = uz / ul, np = nx * pxu + ny * pyu + nz * pzu, gn = gx * nx + gy * ny + gz * nz;
        nx -= np * (gx - gn * nx); ny -= np * (gy - gn * ny); nz -= np * (gz - gn * nz);
        const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      }
    }
    if (nose > 0 && x > NOSE_X0) {   // the crushed nose: telescoped back, the most at the tip, folding up as it goes
      const C = nose * NOSE_L, a = Math.max(NOSE_X0, NOSE_TIP - 1.6 * C - 0.12);
      const t = Math.min(1, Math.max(0, (x - a) / (NOSE_TIP - a)));
      const az = Math.abs(z), side = az > 0.45 ? Math.min(1, Math.max(0, (x - 1.95) / 0.2)) : 1;   // the hubs and arms stay put
      if (t > 0 && side > 0) {
        const g = t * t * (2 - t) * side, cone = 1 - Math.min(1, Math.max(0, (az - 0.3) / 0.15)), x0 = x, k = nose * t * side;
        x -= C * g;
        y += (-0.11 * t * t * Math.min(1, Math.max(0, (y - 0.05) / 0.25)) + 0.03 * Math.sin(x0 * 27 + z * 6.1) + 0.012 * crumple(x0, y, z)) * nose * side;   // droops, wrinkles
        z = z * (1 - 0.24 * k * cone) + 0.035 * k * cone * Math.sin(x0 * 16.5 + 1.2);                       // pinched in, buckled sideways
        if (N) {   // the folds catch the light: the normals tip with the wrinkles
          nx += 0.9 * k * Math.cos(x0 * 27 + z * 6.1); ny += 0.35 * k * crumple(z * 3, x0 * 5, y * 4); nz += 0.6 * k * cone * Math.cos(x0 * 16.5 + 1.2);
          const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
        }
      }
    }
    if (bend) {   // the fold: each half of the car turns about the pivot on the struck side, with a short crease between
      const ph = bendAngle(bend, x), c = Math.cos(ph), s = Math.sin(ph), dx = x - bend[0], dz = z - pz;
      x = bend[0] + dx * c + dz * s; z = pz - dx * s + dz * c;
      const nx2 = nx * c + nz * s; nz = -nx * s + nz * c; nx = nx2;
      // the crease itself is crushed in towards the far side
      const ex = (x - bend[0]) / 0.45, e = Math.exp(-ex * ex);
      z += -pz / 0.75 * 0.1 * e * (0.7 + 0.3 * crumple(x, y, z)); y -= 0.06 * e;   // and it sags
    }
    P[k] = x - ox; P[k + 1] = y - oy; P[k + 2] = z - oz;
    if (N) { N[k] = nx; N[k + 1] = ny; N[k + 2] = nz; }
  }
}

const ZERO = new THREE.Vector3();
// the car-frame origin of a mesh's geometry, or null for the parts that move rigidly with a wheel
function originOf(m, mesh) {
  for (let o = mesh.parent; o && o !== m.g; o = o.parent) {
    if (o === m.drs) return PIVOTS.drs;
    if (o === m.sw) return PIVOTS.sw;
    if (m._wheelSet.has(o)) return null;
  }
  return ZERO;
}

// Per car, one deformed copy of each source vertex buffer and one geometry per mesh are kept and rewritten on every change
// (nothing new is allocated after the first time, so wrecks and repairs over a long race don't pile up GPU buffers).
function restore(m) {
  if (!m._dfmGeo) return;
  for (const [mesh, rec] of m._dfmGeo) if (mesh.geometry === rec.g) mesh.geometry = rec.g0;
  m._dfm = null;
}

/** Every frame: keep the car's shape in step with c.dfm. Returns true when it rebuilt something this frame. */
export function applyDeform(m, c) {
  if (!m.lodMeshes || !m.wheels) return false;
  const f = c.dfm && (c.dfm.d || c.dfm.bend || c.dfm.n) ? c.dfm : null;
  if (m._dfmBody && m._dfmBody !== m.body) { m._dfm = null; m._dfmGeo = m._dfmPool = null; m._wheelSet = null; }   // rebuilt car
  if (!f) { if (m._dfm) restore(m); return false; }
  let st = m._dfm;
  if (!st || f !== st.ref) {
    const key = JSON.stringify([f.d, f.bend, f.n]), n = Math.min(1, +f.n || 0);
    // with the nose crushed, the dents on it are part of the crush (they'd only push it in twice)
    if (!st || key !== st.key) st = m._dfm = { ref: f, key, D: dentsOf(n ? (f.d || []).filter((d) => d[0] < 1.9) : f.d), bend: f.bend || null, nose: n, built: {} };
    else st.ref = f;
  }
  const lod = m.lod;
  if (lod < 0) return false;
  const L = m.lodMeshes[lod];
  if (st.built[lod] === L.length) return false;   // done (nova.js adds the zone pieces later: then this runs again)
  m._dfmBody = m.body;
  if (!m._wheelSet) m._wheelSet = new Set(m.wheels.flatMap((w) => [w.steer, w.spin]));
  const pool = m._dfmPool || (m._dfmPool = new Map()), geos = m._dfmGeo || (m._dfmGeo = new Map()), fresh = new Set();
  for (const mesh of L) {
    let rec = geos.get(mesh);
    const g0 = rec ? rec.g0 : mesh.geometry;
    const off = originOf(m, mesh);
    if (!off || !g0 || !g0.attributes.position) continue;
    const pa = g0.attributes.position, na = g0.attributes.normal;
    let dd = pool.get(pa);
    if (!dd) { dd = { p: new THREE.BufferAttribute(new Float32Array(pa.count * 3), 3), n: na ? new THREE.BufferAttribute(new Float32Array(na.count * 3), 3) : null, key: null }; pool.set(pa, dd); }
    if (dd.key !== st.key && !fresh.has(dd)) {   // rewrite this buffer for the current damage
      const P = dd.p.array, N = dd.n && dd.n.array;
      for (let i = 0; i < pa.count; i++) { P[i * 3] = pa.getX(i); P[i * 3 + 1] = pa.getY(i); P[i * 3 + 2] = pa.getZ(i); }
      if (N) for (let i = 0; i < na.count; i++) { N[i * 3] = na.getX(i); N[i * 3 + 1] = na.getY(i); N[i * 3 + 2] = na.getZ(i); }
      deformArrays(P, N, st.D, st.bend, off, st.nose);
      dd.p.needsUpdate = true; if (dd.n) dd.n.needsUpdate = true;
      dd.key = st.key; fresh.add(dd);
    }
    if (!rec) {
      const g = new THREE.BufferGeometry();
      for (const k in g0.attributes) g.setAttribute(k, k === "position" ? dd.p : k === "normal" && dd.n ? dd.n : g0.attributes[k]);
      if (g0.index) g.setIndex(g0.index);
      for (const gr of g0.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
      g.drawRange = g0.drawRange;
      rec = { g, g0 }; geos.set(mesh, rec);
    }
    rec.g.computeBoundingBox(); rec.g.computeBoundingSphere();
    mesh.geometry = rec.g;
  }
  st.built[lod] = L.length;
  return true;
}
