// PITWALL Rally: the service park's furniture. Everything solid is merged into ONE vertex-coloured mesh (boxes and
// cylinders written straight into non-indexed arrays), the lamp heads into one emissive mesh and the printed signs into one
// atlas-textured mesh: three draw calls for the whole park, whatever the stage.
import * as THREE from "three";

const TEAMS = [
  { c: 0xe0243c, name: "RED STAR" }, { c: 0x1f6fe0, name: "BLUE ARROW" }, { c: 0xf2c300, name: "GOLD RUSH" },
  { c: 0x22a05c, name: "GREEN TECH" }, { c: 0x9a45d6, name: "VIOLET" }, { c: 0xf07d12, name: "ORANGE OPS" },
];

class Soup {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; }
  tri(a, b, c, col, uv) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const q of [a, b, c]) { this.p.push(q[0], q[1], q[2]); this.n.push(nx, ny, nz); this.c.push(col[0], col[1], col[2]); }
    if (uv) this.u.push(...uv);
  }
  quad(a, b, c, d, col, uv) { this.tri(a, b, c, col, uv && [uv[0], uv[1], uv[2], uv[3], uv[4], uv[5]]); this.tri(a, c, d, col, uv && [uv[0], uv[1], uv[4], uv[5], uv[6], uv[7]]); }
  /** a box centred at (x, y, zc) with half sizes hx (along yaw), hy, hz; roll tips it about the local x axis */
  box(x, y, zc, hx, hy, hz, yaw, col, tilt = 0) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt);
    const P = (a, b, c) => { const zz = c * ct - a * st, aa = c * st + a * ct; return [x + aa * cy - b * sy, y + aa * sy + b * cy, zc + zz]; };   // tilt about local y
    const v = [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz], [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]].map((q) => P(q[0], q[1], q[2]));
    const f = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [2, 3, 7, 6], [1, 2, 6, 5], [3, 0, 4, 7]];
    f.forEach((q) => this.quad(v[q[0]], v[q[1]], v[q[2]], v[q[3]], col));
  }
  /** a vertical (axis = z) cylinder, or one lying along local x when lie is set */
  cyl(x, y, z0, r, h, col, n = 8, lie = 0, yaw = 0) {
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const P = (a, b, c) => lie ? [x + c * cy - b * sy, y + c * sy + b * cy, z0 + a + r] : [x + a, y + b, z0 + c];
    const ring = (c) => { const o = []; for (let k = 0; k < n; k++) { const t = (k / n) * Math.PI * 2; o.push(P(Math.cos(t) * r, Math.sin(t) * r, c)); } return o; };
    const lo = ring(0), hi = ring(h), cl = P(0, 0, 0), ch = P(0, 0, h);
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      this.quad(lo[k], lo[k2], hi[k2], hi[k], col);
      this.tri(ch, hi[k], hi[k2], col); this.tri(cl, lo[k2], lo[k], col);
    }
  }
  geometry(uv = false) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    if (uv) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.u, 2));
    return g;
  }
}

const rgb = (hex, k = 1) => [((hex >> 16) & 255) / 255 * k, ((hex >> 8) & 255) / 255 * k, (hex & 255) / 255 * k].map((q) => Math.pow(Math.min(1, q), 2.2));
const hashf = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** world: the World; v: the stage viewer; pad: the group to add to; at(s, e, dz): the ground at s along, e beyond the road edge */
export function buildServiceDetail(world, v, pad, at) {
  const P = v.pit, side = P.side, S = new Soup(), L = new Soup(), G = new Soup();
  const rubber = rgb(0x17181b), steel = rgb(0x9aa0a8), white = rgb(0xe8eaee), dark = rgb(0x2a2d33), red = rgb(0xc4231c), orange = rgb(0xff6a10), yel = rgb(0xf2c300);
  // a local frame: s along the road, e outward; returns the world position and the road heading
  const A = (s, e, dz = 0) => at(s, e, dz);
  const box = (s, e, z, sx, sy, sz, col, yawAdd = 0, tilt = 0) => { const q = A(s, e); S.box(q.x, q.y, q.z + z, sx / 2, sy / 2, sz / 2, q.h + yawAdd, col, tilt); };
  const cyl = (s, e, z, r, h, col, n = 8) => { const q = A(s, e); S.cyl(q.x, q.y, q.z + z, r, h, col, n); };
  const signs = []; // {s, e, z, w, h, tile, yawAdd} : printed boards, faces toward the road (-e) unless flip
  const sign = (s, e, z, w, h, tile, flip = 0) => signs.push({ s, e, z, w, h, tile, flip });
  const road = (s, e) => A(s, e).h;

  const ef = P.rows[0], eb = P.rows[1], ea = eb + 4.1;
  for (let t = 0; t < 6; t++) {
    const sc = P.s0 + 6 + t * 9, tc = TEAMS[t].c, col = rgb(tc), pale = rgb(tc, 0.55), light = rgb(tc, 1.15);
    const hw = 3.7, hd = 1.75;                      // the awning footprint: half width along s, half depth in e
    // -- the awning: poles, roof (sloping to the back), a front valance in the team colour, white side walls and a back wall
    for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) cyl(sc + a * hw, ea + b * hd, -0.1, 0.045, 2.9, steel, 6);
    box(sc, ea, 2.75, hw * 2 + 0.5, hd * 2 + 0.5, 0.08, col, 0, 0);
    box(sc, ea - hd - 0.22, 2.6, hw * 2 + 0.5, 0.06, 0.32, light);
    box(sc, ea - hd - 0.22, 2.42, hw * 2 + 0.5, 0.05, 0.05, white);
    box(sc, ea + hd + 0.2, 2.5, hw * 2 + 0.3, 0.08, 0.9, col);
    box(sc, ea + hd + 0.05, 1.3, hw * 2, 0.06, 2.4, white);       // back wall
    box(sc, ea + hd, 0.75, hw * 2 - 0.1, 0.05, 0.1, pale);
    for (const a of [-1, 1]) {
      box(sc + a * (hw + 0.05), ea + 0.6, 1.35, 0.06, hd * 1.4, 2.5, white);   // half side walls
      box(sc + a * (hw + 0.05), ea + 0.6, 0.12, 0.08, hd * 1.4, 0.24, pale);
    }
    sign(sc, ea + hd - 0.02, 2.0, 3.2, 0.78, t, 0);                // team name board on the back wall
    sign(sc, ea - hd - 0.26, 2.66, 3.4, 0.5, 6 + (t % 2), 0);     // sponsor strip on the front valance
    // -- under it: a workbench with a vice, a roller tool chest, a tyre rack, fuel cans, a first-aid box
    box(sc - 2.2, ea + 0.9, 0.46, 1.9, 0.62, 0.07, rgb(0x6b4a2b));
    for (const a of [-1, 1]) for (const b of [-1, 1]) box(sc - 2.2 + a * 0.85, ea + 0.9 + b * 0.26, 0.22, 0.05, 0.05, 0.44, steel);
    box(sc - 2.2, ea + 0.9, 0.12, 1.7, 0.5, 0.05, dark);
    box(sc - 2.9, ea + 0.9, 0.55, 0.12, 0.16, 0.16, rgb(0x2b4f7a));
    box(sc - 1.6, ea + 0.95, 0.52, 0.22, 0.14, 0.12, red);   // a toolbox on the bench
    box(sc + 0.2, ea + 1.15, 0.52, 0.72, 0.46, 1.04, red);                          // roller cab
    for (let k = 0; k < 4; k++) box(sc + 0.2, ea + 1.15 - 0.235, 0.18 + k * 0.23, 0.62, 0.012, 0.07, rgb(0xd8dade));
    box(sc + 0.2, ea + 1.15, 1.1, 0.78, 0.5, 0.05, dark);
    for (let k = 0; k < 5; k++) cyl(sc + 1.35, ea + 0.2, k * 0.205, 0.34, 0.2, rubber, 10);         // tyres, stacked
    for (let k = 0; k < 4; k++) cyl(sc + 1.35, ea + 0.2, k * 0.205 + 0.2, 0.2, 0.012, rgb(0x6c6f75), 8);
    for (let k = 0; k < 4; k++) cyl(sc + 2.15, ea + 0.45, k * 0.205, 0.34, 0.2, rubber, 10);
    for (let k = 0; k < 3; k++) { const x = sc + 2.7 + 0.01 * k; box(x + 0.34 * (k - 1), ea + 1.3, 0.2, 0.16, 0.11, 0.4, k === 1 ? yel : red); box(x + 0.34 * (k - 1) + 0.04, ea + 1.3, 0.45, 0.04, 0.04, 0.12, dark); }
    box(sc + 2.8, ea - 0.4, 0.14, 0.2, 0.14, 0.14, white); box(sc + 2.8, ea - 0.4, 0.15, 0.05, 0.145, 0.06, red); box(sc + 2.8, ea - 0.4, 0.15, 0.2, 0.145, 0.02, red);
    // -- on the bay side of the awning: a floor jack and two axle stands, a spare wheel upright
    box(sc - 1.3, eb + 1.5, 0.1, 0.55, 0.2, 0.1, red, 0.15); box(sc - 1.78, eb + 1.45, 0.2, 0.3, 0.04, 0.04, dark, 0.15);
    for (const a of [-0.4, 0.5]) { cyl(sc + a - 0.6, eb + 1.45, 0, 0.13, 0.04, steel, 6); cyl(sc + a - 0.6, eb + 1.45, 0.04, 0.04, 0.34, red, 6); box(sc + a - 0.6, eb + 1.45, 0.4, 0.13, 0.04, 0.02, steel); }
    // -- team board with the car number: a stand-up sign between the bays (at the front of the pad)
    box(sc - 3.2, 7.0, 0.62, 0.05, 0.05, 1.24, steel); box(sc - 3.2, 7.0, 1.14, 0.9, 0.04, 0.62, col);
    sign(sc - 3.2, 6.95, 1.14, 1.0, 0.6, t, 0);
    // -- each bay: a rubber mat with a coloured edge, cones at its corners, hazard tape on the front pair
    for (const [e, tag] of [[ef, "f"], [eb, "b"]]) {
      const w = 2.6;
      box(sc, e, 0.025, 4.9, w, 0.06, rubber);
      box(sc, e - w / 2 + 0.07, 0.065, 4.9, 0.1, 0.025, col); box(sc, e + w / 2 - 0.07, 0.065, 4.9, 0.1, 0.025, col);
      for (const a of [-1, 1]) for (const b of [-1, 1]) {
        const ce = e + b * (w / 2 + 0.25), cs = sc + a * 2.85;
        box(cs, ce, 0.02, 0.19, 0.19, 0.04, dark);
        cyl(cs, ce, 0.04, 0.12, 0.46, orange, 8); cyl(cs, ce, 0.2, 0.095, 0.07, white, 8);
      }
      if (tag === "f") for (let k = 0; k < 5; k++) box(sc - 2.0 + k * 1.0, ef - w / 2 - 0.25, 0.4, 0.5, 0.012, 0.05, k % 2 ? yel : rubber);
    }
  }

  // -- the painted bays: a white bar across each side of every slot (merged with the rest)
  for (const [s, e] of P.slots) for (const d of [-4.2, 4.2]) box(s + d, e, 0.045, 0.06, 2.1, 0.012, white);

  // -- the pit lane: the exit path as dark tarmac boxes with white edge lines, ending where the taper reaches the road edge;
  // a PIT EXIT board at the start of the taper
  {
    const X = P.exit, w = P.lane_w;
    for (let k = 0; k + 1 < X.length; k++) {
      const [s1, e1] = X[k], [s2, e2] = X[k + 1];
      if (e2 < 1.2) break;
      const a = A(s1, e1), b = A(s2, e2), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = Math.max(a.z, b.z) + 0.03, ang = Math.atan2(b.y - a.y, b.x - a.x), len = Math.hypot(b.x - a.x, b.y - a.y) / 2 + 0.03;
      S.box(x, y, z, len, w / 2, 0.02, ang, rgb(0x2b2e33));
      for (const sd of [-1, 1]) S.box(x - Math.sin(ang) * sd * (w / 2 - 0.12), y + Math.cos(ang) * sd * (w / 2 - 0.12), z + 0.025, len, 0.06, 0.012, ang, white);
    }
    const sx = P.taper_s - 8.0, ex = P.lane_e + P.lane_w / 2 + 0.9;
    box(sx, ex, 1.0, 0.05, 0.05, 2.0, steel); box(sx, ex, 2.0, 0.06, 0.75, 0.45, rgb(0xc4231c));
    sign(sx, ex - 0.07, 2.0, 1.5, 0.9, 11, 0);
  }

  // -- the entry: a "SERVICE IN" arch over the pad's near end, and a time-control table with its board
  {
    const sa = P.s0 + 1.2, e1 = P.lane_e - P.lane_w / 2 - 0.5, e2 = P.lane_e + P.lane_w / 2 + 0.5;
    for (const e of [e1, e2]) { box(sa, e, 2.1, 0.18, 0.18, 4.4, dark); box(sa, e, 0.06, 0.3, 0.3, 0.12, steel); }
    const mid = (e1 + e2) / 2;
    box(sa, mid, 4.3, 0.28, e2 - e1 + 0.5, 0.46, dark);
    box(sa, mid, 3.95, 0.12, e2 - e1 + 0.5, 0.08, rgb(0xffd60a));
    sign(sa - 0.15, mid, 4.3, e2 - e1 + 0.2, 0.64, 8, 0);
    sign(sa + 0.15, mid, 4.3, e2 - e1 + 0.2, 0.64, 8, 1);
    for (let k = 0; k < 3; k++) { const e = e1 + 0.9 + k * 1.2; box(sa, e, 4.62, 0.15, 0.7, 0.1, k % 2 ? white : red); }
    const st = P.s1 - 3.0;
    box(st, 7.7, 0.72, 0.45, 0.9, 0.06, rgb(0x6b4a2b)); for (const a of [-1, 1]) for (const b of [-1, 1]) box(st + a * 0.4, 7.7 + b * 0.8, 0.35, 0.04, 0.04, 0.7, steel);
    box(st, 7.7, 0.85, 0.2, 0.3, 0.1, rgb(0x20242c));
    box(st + 0.1, 6.75, 1.45, 0.05, 0.05, 1.9, steel); box(st + 0.1, 6.75, 2.28, 0.9, 0.05, 0.56, dark);
    sign(st + 0.1, 6.72, 2.28, 1.7, 0.5, 9, 0);
    for (const e of [2.4]) for (const k of [-2, 2]) { box(st + k, e, 0.02, 0.19, 0.19, 0.04, dark); cyl(st + k, e, 0.04, 0.12, 0.46, orange, 8); }
  }

  // -- the marshal hut at the exit end, with a door, a window and an overhanging roof
  {
    const sh = P.s1 - 3.2, eh = 17.4, h = A(sh, eh).h;
    box(sh, eh, 1.2, 1.5, 1.4, 2.4, rgb(0xd8dcd9)); box(sh, eh, 2.45, 1.7, 1.6, 0.1, rgb(0x2f3338));
    box(sh - 0.5, eh - 1.4 - 0.01, 1.05, 0.38, 0.02, 2.1, rgb(0x32547a)); box(sh + 0.7, eh - 1.41, 1.45, 0.5, 0.02, 0.5, rgb(0x6aa0c8));
    box(sh, eh - 1.4 - 0.02, 2.3, 1.5, 0.02, 0.12, rgb(0xffd60a));
    box(sh + 1.0, eh - 2.0, 0.07, 1.2, 0.5, 0.14, dark);
    sign(sh + 0.7, eh - 1.43, 1.9, 1.4, 0.3, 10, 0);
    cyl(sh + 1.3, eh + 0.4, 2.5, 0.025, 1.2, steel, 5);
  }

  // -- floodlight towers behind the pad: a lattice-ish mast and a bank of lamps
  for (const s of [P.s0 + 1.5, P.s0 + 21, P.s0 + 42, P.s1 - 1.5]) {
    const e = ea + 2.6, q = A(s, e);
    cyl(s, e, -0.2, 0.09, 8.2, steel, 6); box(s, e, 0.1, 0.5, 0.5, 0.2, dark);
    box(s, e, 8.1, 0.1, 1.5, 0.12, dark);
    for (let k = 0; k < 6; k++) { const b = (k - 2.5) * 0.52; box(s - 0.12, e - 0.02 + b, 8.45, 0.1, 0.22, 0.34, dark, 0, -0.35); L.box(...[A(s - 0.22, e + b).x, A(s - 0.22, e + b).y, q.z + 8.45, 0.03, 0.2, 0.3, q.h, rgb(0xfff3c8, 2.6), -0.35]); }
  }

  // -- spectator barriers along the front of the pad (open at both ends): tube rails, feet, and some printed banners
  {
    const e = P.lane_e - P.lane_w / 2 - 0.45;
    for (let s = P.s0 + 4; s < P.s1 - 14; s += 2.5) {
      box(s, e, 0.52, 0.03, 0.03, 1.04, steel); box(s + 0.2, e, 0.05, 0.03, 0.4, 0.04, steel);
      box(s + 1.25, e, 0.9, 1.25, 0.025, 0.025, steel); box(s + 1.25, e, 0.45, 1.25, 0.025, 0.025, steel);
      if (hashf(s) < 0.45) box(s + 1.25, e - 0.03, 0.7, 1.2, 0.01, 0.38, rgb(TEAMS[Math.floor(hashf(s * 3) * 6)].c, 0.8));
    }
    // flags on tall poles at the corners and between teams
    for (let t = 0; t <= 5; t++) {
      const s = P.s0 + 1.5 + t * 9.4, e = P.lane_e - P.lane_w / 2 - 0.8;
      cyl(s, e, 0, 0.03, 3.6, steel, 5);
      box(s + 0.01, e, 3.1, 0.01, 0.34, 0.55, rgb(TEAMS[t % 6].c, 1.0), 0);
    }
  }

  // -- support vehicles beyond the awnings: two vans and a long trailer, standing on whatever the ground does there
  const vehicle = (s, e, len, wid, hgt, col, lie, kind) => {
    const q = A(s, e), zs = [A(s - len / 2, e - wid / 2).z, A(s - len / 2, e + wid / 2).z, A(s + len / 2, e - wid / 2).z, A(s + len / 2, e + wid / 2).z];
    const z0 = Math.max(...zs) - q.z;
    box(s, e, z0 + 0.15 - 0.2, len, wid, 0.8, dark);                                  // skirt down to the ground
    box(s, e, z0 + 0.55 + hgt / 2, len, wid, hgt, col);
    if (kind === "van") {
      box(s + len / 2 - 0.9, e, z0 + 0.55 + hgt + 0.05, 1.8, wid - 0.1, 0.2, col);
      box(s + len / 2 + 0.01, e, z0 + 1.55, 0.03, wid - 0.25, 0.7, rgb(0x6aa0c8));      // windscreen
      box(s - 0.6, e - wid / 2 - 0.01, z0 + 1.9, 1.7, 0.02, 0.6, white);                // livery stripe
    } else {
      box(s, e, z0 + 0.55 + hgt + 0.04, len, wid, 0.08, rgb(0xf4f5f7));
    }
    for (const a of [-0.32, 0.3]) for (const b of [-1, 1]) {
      const q2 = A(s + a * len, e + b * (wid / 2 - 0.02)); S.cyl(q2.x, q2.y, q2.z + z0 + 0.5 - 0.06, 0.38, 0.28, rubber, 10, 1, q2.h + Math.PI / 2);
    }
    box(s, e + wid / 2 + 0.02, z0 + 1.2, len * 0.9, 0.02, 0.12, rgb(0xffd60a));
  };
  vehicle(P.s0 + 9, ea + 4.2, 3.4, 1.1, 1.75, rgb(0xeceef2), 0, "van");
  vehicle(P.s0 + 28, ea + 4.0, 4.2, 1.15, 2.0, rgb(0xd4d8de), 0, "van");
  vehicle(P.s0 + 49, ea + 4.0, 4.0, 1.4, 1.1, rgb(0x20232a), 0, "trail");

  const main = new THREE.Mesh(S.geometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6 }));
  main.castShadow = true; main.receiveShadow = true; main.frustumCulled = false;
  pad.add(main);
  if (L.p.length) {
    const lamps = new THREE.Mesh(L.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    pad.add(lamps);
  }

  // -- printed boards: one atlas (4 x 3 tiles), one mesh
  const tiles = TEAMS.map((t, i) => ({ text: t.name, bg: "#" + t.c.toString(16).padStart(6, "0"), fg: i === 2 ? "#14161a" : "#ffffff", num: String(i * 7 + 3) }))
    .concat([{ text: "PIRELLI  MOTUL", bg: "#14161a", fg: "#ffd60a" }, { text: "REDLINE  OIL", bg: "#e8e8ec", fg: "#c4231c" }, { text: "SERVICE IN   |   SERVICE PARK", bg: "#0b0d12", fg: "#ffd60a", band: 1 },
      { text: "TIME CONTROL", bg: "#ffd60a", fg: "#14161a" }, { text: "MARSHAL", bg: "#e8e8ec", fg: "#14161a" }, { text: "PIT EXIT 40", bg: "#c4231c", fg: "#ffffff" }]);
  const c = document.createElement("canvas"); c.width = 1024; c.height = 768;
  const x = c.getContext("2d"), TW = 256, TH = 256;
  tiles.forEach((tl, k) => {
    const gx = (k % 4) * TW, gy = Math.floor(k / 4) * TH;
    x.fillStyle = tl.bg; x.fillRect(gx, gy, TW, TH);
    if (tl.band) { x.fillStyle = "#ffd60a"; x.fillRect(gx, gy, TW, 22); x.fillRect(gx, gy + TH - 22, TW, 22); }
    x.fillStyle = tl.fg; x.textAlign = "center"; x.textBaseline = "middle";
    const fs = tl.text.length > 20 ? 30 : tl.text.length > 11 ? 44 : 58;
    x.font = `900 italic ${fs}px Titillium Web, Arial Black, sans-serif`;
    if (tl.num) {
      x.fillText(tl.text, gx + TW / 2, gy + 70);
      x.font = "900 italic 120px Titillium Web, Arial Black, sans-serif"; x.fillText(tl.num, gx + TW / 2, gy + 175);
    } else x.fillText(tl.text, gx + TW / 2, gy + TH / 2);
    x.strokeStyle = "rgba(255,255,255,0.35)"; x.lineWidth = 6; x.strokeRect(gx + 4, gy + 4, TW - 8, TH - 8);
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  for (const sg of signs) {
    const q = A(sg.s, sg.e), dir = sg.flip ? 1 : -1;              // the face looks toward -e (the road) unless flipped
    const ca = Math.cos(q.h), sa = Math.sin(q.h), nx = -sa * side * dir, ny = ca * side * dir;     // outward normal of the board
    const ax = ca, ay = sa;                                          // along the road
    const k = sg.tile, u0 = (k % 4) * 0.25, v0 = 1 - (Math.floor(k / 4) + 1) / 3, du = 0.25, dv = 1 / 3;
    const hx = sg.w / 2 * (dir * side > 0 ? -1 : 1), hz = sg.h / 2, z = q.z + sg.z;
    // the face normal is (nx, ny); the board's right (reading direction) is normal x up
    const rx = -ny, ry = nx;
    const p = (a, b) => [q.x + rx * a * sg.w / 2 + 0.0, q.y + ry * a * sg.w / 2, z + b * hz];
    G.quad(p(-1, -1), p(1, -1), p(1, 1), p(-1, 1), [1, 1, 1], [u0, v0, u0 + du, v0, u0 + du, v0 + dv, u0, v0 + dv]);
    void ax; void ay; void hx;
  }
  const board = new THREE.Mesh(G.geometry(true), new THREE.MeshBasicMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  board.frustumCulled = false;
  pad.add(board);
}
