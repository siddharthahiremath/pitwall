// PITWALL Rally: tiny low-poly geometry kit for the customisable parts (parts.js, rims.js).
// A "soup" is a flat triangle list ({p: positions, n: normals}); every primitive pushes flat-shaded triangles into one, and
// a soup becomes ONE BufferGeometry, so a whole kit is one draw call per material. Convex pieces are wound outwards
// automatically (a reference point inside the piece decides), so the code below never has to think about winding.
import * as THREE from "three";

export const soup = () => ({ p: [], n: [] });

/** one triangle; `o` = a point inside the piece: the triangle is flipped if it faces towards it */
export function tri(S, a, b, c, o) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  if (o) {
    const dx = (a[0] + b[0] + c[0]) / 3 - o[0], dy = (a[1] + b[1] + c[1]) / 3 - o[1], dz = (a[2] + b[2] + c[2]) / 3 - o[2];
    if (nx * dx + ny * dy + nz * dz < 0) { const t = b; b = c; c = t; nx = -nx; ny = -ny; nz = -nz; }
  }
  const l = Math.hypot(nx, ny, nz) || 1;
  S.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let i = 0; i < 3; i++) S.n.push(nx / l, ny / l, nz / l);
}
export function quad(S, a, b, c, d, o) { tri(S, a, b, c, o); tri(S, a, c, d, o); }

const cen = (r) => { const c = [0, 0, 0]; for (const p of r) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; } return c.map((v) => v / r.length); };

/** rings: [[p, p, ...], ...] each a closed convex ring with the same point count; a tube with flat caps (outwards by itself) */
export function loft(S, rings, caps = true) {
  const n = rings[0].length, cs = rings.map(cen);
  for (let i = 0; i + 1 < rings.length; i++) {
    const o = [(cs[i][0] + cs[i + 1][0]) / 2, (cs[i][1] + cs[i + 1][1]) / 2, (cs[i][2] + cs[i + 1][2]) / 2];
    for (let j = 0; j < n; j++) quad(S, rings[i][j], rings[i][(j + 1) % n], rings[i + 1][(j + 1) % n], rings[i + 1][j], o);
  }
  if (caps) {
    const L = rings.length - 1;
    for (let j = 0; j < n; j++) {
      tri(S, cs[0], rings[0][j], rings[0][(j + 1) % n], cs[L]);
      tri(S, cs[L], rings[L][j], rings[L][(j + 1) % n], cs[0]);
    }
  }
}

const _e = new THREE.Euler(), _m = new THREE.Matrix4(), _v = new THREE.Vector3();
/** a box (centre c, size s), optionally rotated about its own centre by Euler angles rot = [rx, ry, rz] */
export function box(S, c, s, rot) {
  if (rot) _m.makeRotationFromEuler(_e.set(rot[0], rot[1], rot[2]));
  const P = (x, y, z) => {
    _v.set(x * s[0] / 2, y * s[1] / 2, z * s[2] / 2);
    if (rot) _v.applyMatrix4(_m);
    return [c[0] + _v.x, c[1] + _v.y, c[2] + _v.z];
  };
  loft(S, [[P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1)], [P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)]]);
}

/** a (tapered) cylinder from p0 to p1 */
export function cyl(S, p0, p1, r0, r1 = r0, seg = 8) {
  const ax = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
  const u = new THREE.Vector3(0, 0, 1);
  if (Math.abs(ax.z) > 0.9) u.set(1, 0, 0);
  const v = new THREE.Vector3().crossVectors(ax, u).normalize(); u.crossVectors(v, ax);
  const ring = (p, r) => Array.from({ length: seg }, (_, j) => {
    const a = (j / seg) * Math.PI * 2, ca = Math.cos(a) * r, sa = Math.sin(a) * r;
    return [p[0] + u.x * ca + v.x * sa, p[1] + u.y * ca + v.y * sa, p[2] + u.z * ca + v.z * sa];
  });
  loft(S, [ring(p0, r0), ring(p1, r1)]);
}

/** a prism: the convex profile pts [[x, z], ...] extruded along Y from y0 to y1 */
export function prismY(S, pts, y0, y1) { loft(S, [pts.map(([x, z]) => [x, y0, z]), pts.map(([x, z]) => [x, y1, z])]); }
/** a prism: the convex profile pts [[y, z], ...] extruded along X from x0 to x1 */
export function prismX(S, pts, x0, x1) { loft(S, [pts.map(([y, z]) => [x0, y, z]), pts.map(([y, z]) => [x1, y, z])]); }

/** a curved band around the axis (cx, cz) (Y axis): the convex cross-section sec = [[dr, y], ...] swept from angle a0 to a1 (radians,
 *  measured in the X-Z plane from +X towards +Z) at base radius R */
export function arc(S, cx, cz, R, a0, a1, steps, sec) {
  const rings = [];
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps, ca = Math.cos(a), sa = Math.sin(a);
    rings.push(sec.map(([dr, y]) => [cx + (R + dr) * ca, y, cz + (R + dr) * sa]));
  }
  loft(S, rings);
}

/** copy the triangles added since index `from` (a soup length in floats) to the other side of the car (y -> -y) */
export function mirror(S, from = 0) {
  const n = S.p.length;
  for (let i = from; i < n; i += 9) {
    const q = S.p, k = S.n;
    S.p.push(q[i], -q[i + 1], q[i + 2], q[i + 6], -q[i + 7], q[i + 8], q[i + 3], -q[i + 4], q[i + 5]);
    S.n.push(k[i], -k[i + 1], k[i + 2], k[i], -k[i + 1], k[i + 2], k[i], -k[i + 1], k[i + 2]);
  }
}

/** soup -> BufferGeometry (non-indexed, flat normals); null when empty */
export function toGeometry(S) {
  if (!S.p.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(S.p), 3));
  g.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(S.n), 3));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
