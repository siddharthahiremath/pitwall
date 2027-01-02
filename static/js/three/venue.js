// Venue scenery for the 3D viewer: grandstands (tiered concrete decks, seat blocks, cantilever roofs on steel trusses,
// stair aisles, back walls with access stairs, sponsor boards, big screens, instanced crowds), the race control tower,
// hospitality suites, the paddock (team trucks, motorhomes, tents), a hotel and an office block, a footbridge with a banner,
// marshal posts, TV camera towers and floodlight masts. Around all of it, city.js builds the night-race strip (resort
// towers, the sphere arena, neon signs, billboards, lots, palms, city blocks) into the same merged meshes where it can.
//
// Everything is static: one merged vertex-coloured mesh per stand zone (+ one for the loose buildings), one merged
// textured mesh for sponsor boards, one for screens, and one instanced mesh (torso + head in one geometry) per crowd.
//
// Authoring frame: every object is written in a local frame (x along the track, y up, z AWAY from the track, z = 0 on the
// front line) and mapped to the world through Frame.M. A stand bay's frame is the quadrilateral between the lateral normals of
// two centreline samples, so consecutive bays share their edges exactly and a stand follows a corner without gaps.
import * as THREE from "three";
import { palmLeaves } from "./date-palm.js";
import { weatherBuilding } from "./city-facade.js";
import { buildCity } from "./city.js";
import { buildStrip } from "./strip.js";

const CC = new Map();
const rgb = (h) => { if (Array.isArray(h)) return h; let c = CC.get(h); if (!c) { const t = new THREE.Color(h); c = [t.r, t.g, t.b]; CC.set(h, c); } return c; };
const tint = (h, k) => { const c = rgb(h); return [c[0] * k, c[1] * k, c[2] * k]; };

class Frame {
  constructor(Pa, Pb, na, nb, w) { this.ax = Pa[0]; this.az = Pa[1]; this.dx = Pb[0] - Pa[0]; this.dz = Pb[1] - Pa[1]; this.n0x = na[0]; this.n0z = na[1]; this.n1x = nb[0] - na[0]; this.n1z = nb[1] - na[1]; this.w = w; }
  static rigid(cx, cz, ez, w) { const ex = [ez[1], -ez[0]]; return new Frame([cx - ex[0] * w / 2, cz - ex[1] * w / 2], [cx + ex[0] * w / 2, cz + ex[1] * w / 2], ez, ez, w); }
  M(x, y, z) { const t = x / this.w + 0.5; return [this.ax + this.dx * t + (this.n0x + this.n1x * t) * z, y, this.az + this.dz * t + (this.n0z + this.n1z * t) * z]; }
  N(x) { const t = x / this.w + 0.5; return [this.n0x + this.n1x * t, this.n0z + this.n1z * t]; }
}

const FACES = [[0, 4, 6, 2], [1, 3, 7, 5], [0, 1, 5, 4], [2, 6, 7, 3], [0, 2, 3, 1], [4, 5, 7, 6]];   // x-, x+, y-, y+, z-, z+

class Acc {
  constructor(tex = false) { this.p = []; this.nm = []; this.c = []; this.u = tex ? [] : null; this.f = null; }
  frame(f) { this.f = f; return this; }
  push(v, n, k, uv) { this.p.push(v[0], v[1], v[2]); this.nm.push(n[0], n[1], n[2]); this.c.push(k[0], k[1], k[2]); if (this.u) this.u.push(uv ? uv[0] : 0, uv ? uv[1] : 0); }
  quad(a, b, c, d, col, away, uv) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz); if (l < 1e-9) return;
    nx /= l; ny /= l; nz /= l;
    let q = [a, b, c, d], uu = uv;
    if (away) { const mx = (a[0] + c[0]) / 2 - away[0], my = (a[1] + c[1]) / 2 - away[1], mz = (a[2] + c[2]) / 2 - away[2]; if (nx * mx + ny * my + nz * mz < 0) { q = [a, d, c, b]; nx = -nx; ny = -ny; nz = -nz; if (uv) uu = [uv[0], uv[3], uv[2], uv[1]]; } }
    const k = rgb(col), n = [nx, ny, nz];
    for (const i of [0, 1, 2, 0, 2, 3]) this.push(q[i], n, k, uu && uu[i]);
  }
  tri(a, b, c, col, away) {
    let nx = (b[1] - a[1]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[1] - a[1]), ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]), nz = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const l = Math.hypot(nx, ny, nz); if (l < 1e-9) return; nx /= l; ny /= l; nz /= l;
    let q = [a, b, c];
    if (away && nx * (a[0] - away[0]) + ny * (a[1] - away[1]) + nz * (a[2] - away[2]) < 0) { q = [a, c, b]; nx = -nx; ny = -ny; nz = -nz; }
    const k = rgb(col); for (const v of q) this.push(v, [nx, ny, nz], k);
  }
  solid(c, cols, skip) {   // 8 corners (bit0 x, bit1 y, bit2 z); cols = one colour or 6 (x-, x+, y-, y+, z-, z+)
    const mid = [0, 0, 0]; for (const v of c) { mid[0] += v[0] / 8; mid[1] += v[1] / 8; mid[2] += v[2] / 8; }
    const per = Array.isArray(cols) && cols.length === 6;
    for (let f = 0; f < 6; f++) {
      if (skip === f) continue;
      const col = per ? cols[f] : cols; if (col == null) continue;
      const F = FACES[f]; this.quad(c[F[0]], c[F[1]], c[F[2]], c[F[3]], col, mid);
    }
  }
  box(x0, x1, y0, y1, z0, z1, col, noBottom = y0 < 0.05) {   // the underside is only skipped for things standing on the ground
    const c = []; for (let i = 0; i < 8; i++) c.push(this.f.M(i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0));
    this.solid(c, col, noBottom ? 2 : -1);
  }
  beam(p, q, t, col, t2 = t) {
    const P = this.f.M(p[0], p[1], p[2]), Q = this.f.M(q[0], q[1], q[2]);
    const d = [Q[0] - P[0], Q[1] - P[1], Q[2] - P[2]], L = Math.hypot(d[0], d[1], d[2]); if (L < 1e-6) return;
    d[0] /= L; d[1] /= L; d[2] /= L;
    const r = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    let u = [d[1] * r[2] - d[2] * r[1], d[2] * r[0] - d[0] * r[2], d[0] * r[1] - d[1] * r[0]]; const ul = Math.hypot(...u); u = u.map((v) => v / ul);
    const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const c = [];
    for (let i = 0; i < 8; i++) { const B = i & 4 ? Q : P, su = (i & 1 ? 0.5 : -0.5) * t, sv = (i & 2 ? 0.5 : -0.5) * t2; c.push([B[0] + u[0] * su + v[0] * sv, B[1] + u[1] * su + v[1] * sv, B[2] + u[2] * su + v[2] * sv]); }
    this.solid(c, col);
  }
  cyl(x, z, y0, y1, r, seg, col) {
    const C = this.f.M(x, 0, z), ring = [];
    for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2; ring.push([C[0] + Math.cos(a) * r, C[2] + Math.sin(a) * r]); }
    for (let i = 0; i < seg; i++) {
      const a = ring[i], b = ring[(i + 1) % seg];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], col, [C[0], (y0 + y1) / 2, C[2]]);
      this.tri([a[0], y1, a[1]], [b[0], y1, b[1]], [C[0], y1, C[2]], col, [C[0], y1 - 5, C[2]]);
    }
  }
  hq(x0, x1, y, z0, z1, col) { const f = this.f; this.quad(f.M(x0, y, z0), f.M(x1, y, z0), f.M(x1, y, z1), f.M(x0, y, z1), col, f.M((x0 + x1) / 2, y - 10, (z0 + z1) / 2)); }
  vz(x0, x1, y0, y1, z, dir, col) { const f = this.f; this.quad(f.M(x0, y0, z), f.M(x1, y0, z), f.M(x1, y1, z), f.M(x0, y1, z), col, f.M((x0 + x1) / 2, (y0 + y1) / 2, z - dir * 10)); }
  vx(x, y0, y1, z0, z1, dir, col) { const f = this.f; this.quad(f.M(x, y0, z0), f.M(x, y0, z1), f.M(x, y1, z1), f.M(x, y1, z0), col, f.M(x - dir * 10, (y0 + y1) / 2, (z0 + z1) / 2)); }
  gable(x0, x1, y0, y1, z0, z1, cs, cr) {   // gabled roof / tent: ridge along x at the middle of z
    const zm = (z0 + z1) / 2, M = (x, y, z) => this.f.M(x, y, z);
    this.quad(M(x0, y0, z0), M(x1, y0, z0), M(x1, y1, zm), M(x0, y1, zm), cr, M((x0 + x1) / 2, y0 - 5, zm));
    this.quad(M(x0, y0, z1), M(x1, y0, z1), M(x1, y1, zm), M(x0, y1, zm), cr, M((x0 + x1) / 2, y0 - 5, zm));
    for (const [x, s] of [[x0, -1], [x1, 1]]) this.tri(M(x, y0, z0), M(x, y0, z1), M(x, y1, zm), cs, M(x - s * 10, y0, zm));
  }
  mesh(mat) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nm, 3)); g.setAttribute("color", new THREE.Float32BufferAttribute(this.c, 3));
    if (this.u) g.setAttribute("uv", new THREE.Float32BufferAttribute(this.u, 2));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return new THREE.Mesh(g, mat);
  }
}

// distance queries against polylines (sim coordinates)
function makeNear(polys) {
  const CELL = 40, g = new Map(), segs = [];
  for (const { pts, closed } of polys) { const m = pts.length; for (let i = 0; i < (closed ? m : m - 1); i++) { const a = pts[i], b = pts[(i + 1) % m]; segs.push([a[0], a[1], b[0], b[1]]); } }
  segs.forEach((s, k) => {
    for (let cx = Math.floor(Math.min(s[0], s[2]) / CELL); cx <= Math.floor(Math.max(s[0], s[2]) / CELL); cx++)
      for (let cy = Math.floor(Math.min(s[1], s[3]) / CELL); cy <= Math.floor(Math.max(s[1], s[3]) / CELL); cy++) { const key = cx + "," + cy; (g.get(key) || g.set(key, []).get(key)).push(k); }
  });
  return (x, y, r) => {
    const r2 = r * r;
    for (let cx = Math.floor((x - r) / CELL); cx <= Math.floor((x + r) / CELL); cx++) for (let cy = Math.floor((y - r) / CELL); cy <= Math.floor((y + r) / CELL); cy++) {
      for (const k of g.get(cx + "," + cy) || []) {
        const s = segs[k], dx = s[2] - s[0], dy = s[3] - s[1], l2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / l2)), ex = s[0] + dx * t - x, ey = s[1] + dy * t - y;
        if (ex * ex + ey * ey < r2) return true;
      }
    }
    return false;
  };
}

function textures() {
  const mk = (w, h, draw) => { const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const brands = [["PITWALL", "#d1202b", "#fff"], ["VELOCE", "#f2f2f2", "#12151a"], ["HALCYON OIL", "#0b4a8f", "#ffd60a"], ["NORDWIND", "#16181d", "#42d3c6"],
    ["AXIOM", "#ffd60a", "#101010"], ["KESTREL", "#2a7a4b", "#f2f2f2"], ["OMNIGRID", "#6a2fa3", "#f2f2f2"], ["ZENITH", "#ff7a1a", "#101010"]];
  const boards = mk(2048, 128, (x, w, h) => {
    brands.forEach(([t, bg, fg], i) => {
      x.fillStyle = bg; x.fillRect(i * 256, 0, 256, h);
      x.fillStyle = fg; x.globalAlpha = 0.18; x.fillRect(i * 256, h - 22, 256, 8); x.globalAlpha = 1;
      x.textAlign = "center"; x.textBaseline = "middle"; x.fillStyle = fg;
      let fs = 54; x.font = `900 ${fs}px Arial, Helvetica, sans-serif`; while (x.measureText(t).width > 232 && fs > 20) { fs -= 3; x.font = `900 ${fs}px Arial, Helvetica, sans-serif`; }
      x.fillText(t, i * 256 + 128, h / 2 - 6);
    });
  });
  boards.wrapS = boards.wrapT = THREE.ClampToEdgeWrapping;
  const screen = mk(512, 288, (x, w, h) => {
    const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, "#0d1a33"); g.addColorStop(1, "#050a14"); x.fillStyle = g; x.fillRect(0, 0, w, h);
    x.fillStyle = "#d1202b"; x.fillRect(0, 0, w, 34); x.fillStyle = "#fff"; x.font = "900 24px Arial"; x.textBaseline = "middle"; x.fillText("PITWALL GP  -  LIVE", 14, 18);
    const cols = ["#ff2d3f", "#00c2ff", "#ffd60a", "#2bd96b", "#a259ff", "#ff8a3d", "#f2f2f2", "#42d3c6"], nm = ["VEL", "HAL", "NOR", "AXI", "KES", "OMN", "ZEN", "PIT"];
    for (let i = 0; i < 8; i++) {
      const y = 46 + i * 29; x.fillStyle = "rgba(255,255,255,0.07)"; x.fillRect(12, y, 300, 25);
      x.fillStyle = cols[i]; x.fillRect(16, y + 3, 6, 19); x.fillStyle = "#fff"; x.font = "bold 18px Arial"; x.fillText(String(i + 1), 32, y + 13); x.fillText(nm[i], 58, y + 13);
      x.fillStyle = "#9fb0c8"; x.fillText(i ? "+" + (i * 1.7 + 0.3).toFixed(3) : "LEADER", 140, y + 13);
    }
    x.fillStyle = "#101a2e"; x.fillRect(328, 46, 172, 228); x.fillStyle = "#42d3c6"; x.font = "bold 20px Arial"; x.fillText("LAP 31 / 52", 340, 68);
    x.strokeStyle = "#42d3c6"; x.lineWidth = 3; x.beginPath(); x.ellipse(414, 170, 62, 44, 0.3, 0, 7); x.stroke(); x.fillStyle = "#ff2d3f"; x.beginPath(); x.arc(450, 144, 7, 0, 7); x.fill();
    x.fillStyle = "#fff"; x.font = "bold 16px Arial"; x.fillText("SECTOR 2   1:28.412", 338, 250);
  });
  const facade = mk(512, 128, (x, w, h) => {
    for (let i = 0; i < 4; i++) {
      const g = x.createLinearGradient(0, 0, 0, h), k = 0.85 + Math.random() * 0.3;
      g.addColorStop(0, `rgb(${(112 * k) | 0},${(150 * k) | 0},${(178 * k) | 0})`); g.addColorStop(1, `rgb(${(30 * k) | 0},${(58 * k) | 0},${(82 * k) | 0})`);
      x.fillStyle = g; x.fillRect(i * 128, 0, 128, h);
      if (Math.random() < 0.35) { x.fillStyle = "rgba(214,206,186,0.88)"; x.fillRect(i * 128 + 6, 6, 116, 18 + Math.random() * 60); }
      x.fillStyle = "rgba(255,255,255,0.10)"; x.beginPath(); x.moveTo(i * 128 + 20, h); x.lineTo(i * 128 + 70, 0); x.lineTo(i * 128 + 100, 0); x.lineTo(i * 128 + 50, h); x.fill();
    }
    x.fillStyle = "#c9ced4"; for (let i = 0; i <= 4; i++) x.fillRect(i * 128 - 3, 0, 6, h); x.fillRect(0, 0, w, 4); x.fillRect(0, h - 5, w, 5);
  });
  facade.wrapS = facade.wrapT = THREE.RepeatWrapping;
  return { boards, screen, facade, brandN: brands.length };
}

export function buildVenue(C) {
  const { scene, T, cl, offset, addPt, std, layer, PHOTO, MOBILE } = C;
  const n = cl.length, W = T.wall;
  let sdv = 977; const rnd = () => (sdv = (sdv * 16807) % 2147483647) / 2147483647;
  const wrap = (i) => ((i % n) + n) % n;
  const stats = { draws: 0, tris: 0, people: 0, stands: 0, bays: 0, buildings: 0 };
  const lamps = [];
  const TX = textures();
  const flagSpots = [];

  const nearCl = makeNear([{ pts: cl, closed: true }]);
  const nearPit = T.pit && T.pit.path ? makeNear([{ pts: T.pit.path, closed: false }]) : () => false;
  const occ = new Map();
  const occHit = (x, y, r) => { for (let a = Math.floor((x - r) / 8); a <= Math.floor((x + r) / 8); a++) for (let b = Math.floor((y - r) / 8); b <= Math.floor((y + r) / 8); b++) for (const p of occ.get(a + "," + b) || []) if (Math.hypot(p[0] - x, p[1] - y) < r) return true; return false; };
  const occAdd = (x, y) => { const k = Math.floor(x / 8) + "," + Math.floor(y / 8); (occ.get(k) || occ.set(k, []).get(k)).push([x, y]); };

  // sample points (three coords) of a footprint: x in [-w/2, w/2], z in [z0, z1] of frame f
  const sampleFP = (f, w, z0, z1, step = 3.5) => {
    const pts = [], nx = Math.max(2, Math.ceil(w / step)), nz = Math.max(2, Math.ceil((z1 - z0) / step));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) { const m = f.M((i / nx - 0.5) * w, 0, z0 + (z1 - z0) * j / nz); pts.push([m[0], m[2]]); }
    return pts;
  };
  // cityOnly: the stands, paddock and masts come from night-circuit.js. Keep off everything it has placed (clearOf), and
  // register the city's own footprints at the end so that blocks can still stand next to each other.
  const cityOnly = !!C.cityOnly, taken = [];
  const fpOK = (pts, rc = W + 2.5, rp = 26, ro = 3.2) => { if (cityOnly && pts.some(([X, Z]) => !C.clearOf(X, -Z, 12))) return false; for (const [X, Z] of pts) if (nearCl(X, -Z, rc) || nearPit(X, -Z, rp) || occHit(X, Z, ro)) return false; return true; };
  const fpTake = (pts) => { for (const [X, Z] of pts) occAdd(X, Z); for (let k = 0; k < pts.length; k += 2) cityOnly ? taken.push(pts[k]) : addPt(pts[k][0], -pts[k][1]); };
  const nrm = (i, sd) => { const q = offset(cl, i, sd), c = cl[i]; return [q[0] - c[0], -(q[1] - c[1])]; };   // outward unit normal, three xz
  const at3 = (i, d) => { const q = offset(cl, i, d); return [q[0], -q[1]]; };
  const rigidAt = (i, sd, dLine, w) => { const p = at3(i, sd * dLine), ez = nrm(i, sd); return Frame.rigid(p[0], p[1], ez, w); };

  const solidMat = std({ vertexColors: true, roughness: 0.78, metalness: 0.05 });
  if (C.city !== false) weatherBuilding(solidMat,MOBILE);
  const boardMat = std({ map: TX.boards, roughness: 0.55 });
  const screenMat = std({ map: TX.screen, emissiveMap: TX.screen, emissive: 0xffffff, emissiveIntensity: PHOTO ? 0.75 : 0.9, roughness: 0.4, color: 0x000000 });
  const glassMat = std({ map: TX.facade, roughness: 0.22, metalness: 0.35, envMapIntensity: 1.2 });
  const flatMat = layer(std({ vertexColors: true, roughness: 0.95 }), 2);
  const objs = [];
  const addMesh = (m, o = {}) => { objs.push(m); m.castShadow = !!o.cast; m.receiveShadow = true; scene.add(m); stats.draws++; stats.tris += m.geometry.attributes.position.count / 3; return m; };

  const glass = new Acc(true), boards = new Acc(true), screens = new Acc(true), flat = new Acc(false), misc = new Acc(false);
  const boardQuad = (A, x0, x1, y0, y1, z, cell) => {   // sponsor board facing -z (towards the track); u runs against x so the text reads left to right from the track
    const u0 = (cell % TX.brandN) / TX.brandN, u1 = u0 + 1 / TX.brandN, f = A.f;
    boards.quad(f.M(x0, y0, z), f.M(x1, y0, z), f.M(x1, y1, z), f.M(x0, y1, z), 0xffffff, f.M((x0 + x1) / 2, (y0 + y1) / 2, z + 10), [[u1, 0.04], [u0, 0.04], [u0, 0.9], [u1, 0.9]]);
  };

  // ------------------------------------------------------------------ crowd figure (torso + head, 16 tris)
  let figGeo = null;
  const figure = () => {
    if (figGeo) return figGeo;
    const P = [], Nn = [], Tn = [];
    const tri = (a, b, c, t) => { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], nx = u[1] * v[2] - u[2] * v[1], ny = u[2] * v[0] - u[0] * v[2], nz = u[0] * v[1] - u[1] * v[0], l = Math.hypot(nx, ny, nz) || 1; for (const p of [a, b, c]) { P.push(...p); Nn.push(nx / l, ny / l, nz / l); Tn.push(t); } };
    const w = 0.21, d = 0.15, h = 0.55;   // torso half width / half depth / height; front = +z
    const c = (x, y, z) => [x * w, y * h, z * d];
    const q = (a, b, cc, dd, t) => { tri(a, b, cc, t); tri(a, cc, dd, t); };
    q(c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), c(-1, 1, -1), 1);                 // top
    q(c(-1, 0, 1), c(1, 0, 1), c(1, 1, 1), c(-1, 1, 1), 1);                   // front
    q(c(1, 0, 1), c(1, 0, -1), c(1, 1, -1), c(1, 1, 1), 1);                   // right
    q(c(-1, 0, -1), c(-1, 0, 1), c(-1, 1, 1), c(-1, 1, -1), 1);               // left
    const hr = 0.13, hy = h + 0.15, hs = [[hr, 0, 0], [-hr, 0, 0], [0, hr * 1.2, 0], [0, -hr * 0.8, 0], [0, 0, hr], [0, 0, -hr]].map((p) => [p[0], p[1] + hy, p[2]]);
    for (const [a, b, cc] of [[0, 2, 4], [4, 2, 1], [1, 2, 5], [5, 2, 0], [0, 4, 3], [4, 1, 3], [1, 5, 3], [5, 0, 3]]) tri(hs[a], hs[b], hs[cc], 0);
    figGeo = new THREE.BufferGeometry();
    figGeo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3)); figGeo.setAttribute("normal", new THREE.Float32BufferAttribute(Nn, 3)); figGeo.setAttribute("tint", new THREE.Float32BufferAttribute(Tn, 1));
    figGeo.setAttribute("color", new THREE.Float32BufferAttribute(new Array(P.length).fill(1), 3));
    figGeo.computeBoundingSphere();
    return figGeo;
  };
  const crowdMat = std({ vertexColors: true, roughness: 0.9 });
  crowdMat.onBeforeCompile = (sh) => {   // torso = the instance's shirt colour, head = a skin tone picked from it
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float tint;")
      .replace("#include <color_vertex>", `
        float hh = fract(sin(dot(instanceColor.rgb, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
        vec3 skin = hh < 0.4 ? vec3(0.50, 0.29, 0.20) : (hh < 0.8 ? vec3(0.26, 0.135, 0.09) : vec3(0.085, 0.045, 0.03));
        vColor = tint > 0.5 ? instanceColor.rgb : skin;`);
  };
  const shirts = (PHOTO
    ? [0xd8d8d4, 0x59616e, 0x8e3b36, 0x2f4d86, 0xb3a58a, 0x1f2227, 0x4c6a55, 0xc9a24a, 0xa5a8ad, 0x7c5a8a, 0xd1202b, 0x36393f]
    : [0xf2f2f2, 0xd1202b, 0x2a62d0, 0xffd60a, 0x1b1d22, 0x2bb35a, 0xff7a1a, 0xe8e8e8, 0x7a3fb0, 0x42d3c6, 0xd1202b, 0x9aa3ad]).map((h) => new THREE.Color(h));

  function flushCrowd(list) {
    const cnt = list.length / 6; if (!cnt) return;
    const im = new THREE.InstancedMesh(figure(), crowdMat, cnt), m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
    for (let i = 0; i < cnt; i++) {
      const k = i * 6; q.setFromAxisAngle(up, list[k + 3]); const s = list[k + 4]; sc.set(s, s * (0.92 + (i % 5) * 0.03), s);
      im.setMatrixAt(i, m4.compose(ps.set(list[k], list[k + 1], list[k + 2]), q, sc));
      col.copy(shirts[list[k + 5]]).multiplyScalar(0.75 + ((i * 7) % 11) * 0.045); im.setColorAt(i, col);
    }
    im.instanceMatrix.needsUpdate = true; im.instanceColor.needsUpdate = true; im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere();
    scene.add(im); objs.push(im); stats.draws++; stats.people += cnt; stats.tris += cnt * 16;
  }

  // ------------------------------------------------------------------ grandstand bay
  const THEMES = [
    { pal: [0xc3232c, 0xeceae4, 0x20232a], acc: 0xc3232c },
    { pal: [0x1f55b0, 0xe6e9ee, 0xf2c230], acc: 0x1f55b0 },
    { pal: [0x2c8a57, 0xe6e9ee, 0x1b1d22], acc: 0x2c8a57 },
    { pal: [0xe6e9ee, 0x3a3f4a, 0xd1202b], acc: 0x3a3f4a },
    { pal: [0xe8741c, 0x20232a, 0xe6e9ee], acc: 0xe8741c },
  ];
  const STEEL = 0xcfd3d8, STEELD = 0x6c727b, CONC = 0xa9abad, CONCD = 0x8d9094;

  function bay(A, o, crowd) {
    const { w, R, th, j, first, last, stairs, cell, fill } = o;
    const TR = 0.82, RS = 0.4, y0 = 1.0, AW = 1.5;
    const yt = (r) => y0 + (r + 1) * RS, D = R * TR, Ytop = yt(R - 1), x0 = -w / 2, x1 = w / 2;
    const pal = th.pal, pat = (o.pat + j) % 3;
    // deck: stepped concrete, risers down to the ground
    for (let r = 0; r < R; r++) {
      const z0 = r * TR, z1 = z0 + TR, y = yt(r), yb = r ? yt(r - 1) : 0, k = 0.96 + ((r * 7 + j) % 5) * 0.012;
      A.hq(x0, x1, y, z0, z1, tint(CONC, k)); A.vz(x0, x1, yb, y, z0, -1, tint(CONCD, k));
      if (first) A.vx(x0, 0, y, z0, z1, -1, CONCD);
      if (last) A.vx(x1, 0, y, z0, z1, 1, CONCD);
    }
    // seats + crowd
    const zl = x0 + 0.25 + (first ? AW : 0), zr = x1 - AW - 0.15, chunks = MOBILE ? 2 : 3, cw = (zr - zl) / chunks, gap = 0.1;
    for (let r = 0; r < R; r++) {
      const y = yt(r), z0 = r * TR;
      for (let k = 0; k < chunks; k++) {
        const cx0 = zl + k * cw + gap / 2, cx1 = zl + (k + 1) * cw - gap / 2;
        const c = pat === 0 ? pal[(j + k) % 3] : pat === 1 ? pal[(((r / 3) | 0) + j) % 3] : pal[(((r + k) >> 1) + j) % 2];
        A.box(cx0, cx1, y + 0.36, y + 0.46, z0 + 0.1, z0 + 0.52, c, true);
        A.box(cx0, cx1, y + 0.46, y + 0.88, z0 + 0.52, z0 + 0.6, tint(c, 0.82), true);
        const slots = Math.floor((cx1 - cx0) / 0.58);
        for (let s = 0; s < slots; s++) {
          if (rnd() > fill * (0.75 + 0.25 * Math.sin(r * 1.7 + j * 2.3 + s * 0.31))) continue;
          const X = cx0 + (s + 0.5) * (cx1 - cx0) / slots + (rnd() - 0.5) * 0.1, p = A.f.M(X, y + 0.42, z0 + 0.3 + (rnd() - 0.5) * 0.06), nn = A.f.N(X);
          crowd.push(p[0], p[1], p[2], Math.atan2(-nn[0], -nn[1]) + (rnd() - 0.5) * 0.7, 0.92 + rnd() * 0.2, rnd() < 0.4 ? th.shirt : (rnd() * shirts.length) | 0);
        }
      }
    }
    // aisle rails
    for (const x of [x1 - AW + 0.06, x1 - 0.06]) A.beam([x, yt(0) + 0.95, 0.3], [x, Ytop + 0.95, D - 0.2], 0.05, STEELD);
    if (first) for (const x of [x0 + 0.06, x0 + AW - 0.06]) A.beam([x, yt(0) + 0.95, 0.3], [x, Ytop + 0.95, D - 0.2], 0.05, STEELD);
    // front wall, sponsor boards, rail
    A.box(x0, x1, 0, 1.25, -0.5, 0, 0xb9bbbe); A.box(x0, x1, 1.25, 1.34, -0.56, 0.06, 0xdcdee1);
    boardQuad(A, x0, 0, 0.14, 1.12, -0.505, cell); boardQuad(A, 0, x1, 0.14, 1.12, -0.505, cell + 3);
    A.beam([x0, 1.3, -0.25], [x0, 2.45, -0.25], 0.07, STEELD); if (last) A.beam([x1, 1.3, -0.25], [x1, 2.45, -0.25], 0.07, STEELD);
    A.beam([x0, 2.42, -0.25], [x1, 2.42, -0.25], 0.07, STEELD); A.beam([x0, 1.9, -0.25], [x1, 1.9, -0.25], 0.04, STEELD);
    // back wall with ribs and an accent plinth; roof columns stand behind it
    A.box(x0, x1, 0, Ytop + 1.7, D, D + 0.5, CONCD); A.box(x0, x1, 0, 1.3, D + 0.5, D + 0.58, th.acc);
    for (const x of first ? [x0, x1] : [x1]) A.box(x - 0.22, x + 0.22, 0, Ytop + 1.7, D + 0.5, D + 0.8, 0x777b82);
    A.box(x0, x1, Ytop + 1.7, Ytop + 1.82, D - 0.05, D + 0.6, 0xd5d7da);
    // access stair: landing + a long stair run + rails
    if (stairs) {
      const Hs = Ytop + 0.1, N = Math.ceil(Hs / 0.18), zs = D + 2.4;
      A.box(-1.5, 1.5, Hs - 0.25, Hs, D + 0.5, zs, 0x9a9da2);
      for (let s = 0; s < N; s++) A.box(-1.15, 1.15, Hs - (s + 1) * 0.18 - 0.06, Hs - (s + 1) * 0.18 + 0.02, zs + s * 0.3, zs + s * 0.3 + 0.3, 0xa2a5a9);
      for (const x of [-1.2, 1.2]) { A.beam([x, Hs - 0.2, zs], [x, 0.05, zs + N * 0.3], 0.2, CONCD); A.beam([x, Hs + 0.9, zs], [x, 0.95, zs + N * 0.3], 0.05, STEELD); }
      A.box(-1.5, 1.5, 0, Hs - 0.25, zs - 0.05, zs + 0.5, CONC);
    }
    // cantilever roof on steel trusses
    if (o.roof) {
      const Hc = Ytop + 6.6 + (R > 14 ? 1.8 : 0), zc = D + 2.3, tipY = Hc - (R > 14 ? 4.3 : 3.4), zt = -2.6;
      const top = (z) => tipY + (Hc - tipY) * (z - zt) / (zc - zt);
      for (const xe of first ? [x0, x1] : [x1]) {
        A.cyl(xe, zc, 0, Hc, 0.36, 6, STEEL);
        A.beam([xe, top(zt) + 0.05, zt], [xe, top(zc) + 0.25, zc], 0.3, STEEL);
        const bz0 = zt + 0.3, bz1 = zc - 0.3, by0 = top(zt) - 1.0, by1 = Hc - 2.5;
        A.beam([xe, by0, bz0], [xe, by1, bz1], 0.22, STEEL);
        for (let k = 0; k <= 4; k++) {
          const zk = zt + (zc - zt) * k / 4, bz = bz0 + (bz1 - bz0) * k / 4, by = by0 + (by1 - by0) * k / 4;
          A.beam([xe, by, bz], [xe, top(zk), zk], 0.13, STEELD);
          if (k < 4) { const zn = zt + (zc - zt) * (k + 1) / 4; A.beam([xe, by, bz], [xe, top(zn), zn], 0.1, STEELD); }
        }
        A.beam([xe, Hc, zc], [xe, 0.4, zc + 10.5], 0.17, STEELD); A.box(xe - 0.8, xe + 0.8, 0, 0.9, zc + 9.7, zc + 11.3, CONC);
      }
      for (let k = 0; k <= 4; k++) { const zk = zt + (zc - zt) * k / 4; A.beam([x0, top(zk) + 0.1, zk], [x1, top(zk) + 0.1, zk], 0.13, STEELD); }
      const th2 = 0.8, za = zt - 0.25, zb = zc + 0.7, ya = top(zt) + 0.3, yb = top(zc) + 0.3;
      const c8 = []; for (let i = 0; i < 8; i++) { const z = i & 4 ? zb : za, y = (i & 4 ? yb : ya) + (i & 2 ? th2 : 0); c8.push(A.f.M(i & 1 ? x1 : x0, y, z)); }
      A.solid(c8, [0xe9ebee, 0xe9ebee, 0xb6bbc2, 0xf1f2f4, th.acc, 0xe9ebee]);
      for (let k = 1; k < 6; k++) { const x = x0 + w * k / 6; A.beam([x, top(zt) + 0.3 + th2 - 0.0 + 0.04, zt - 0.2], [x, top(zc) + 0.3 + th2 + 0.04, zc + 0.6], 0.08, 0xd4d7db, 0.05); }
      boardQuad(A, x0, 0, ya + 0.12, ya + th2 - 0.12, za - 0.01, cell + 1); boardQuad(A, 0, x1, ya + 0.12, ya + th2 - 0.12, za - 0.01, cell + 5);
      if (j % 3 === 0) { const p = A.f.M(0, top(zc) + 1.3, zc - 1.2); flagSpots.push(new THREE.Vector3(p[0], p[1], p[2])); }
    }
  }

  // ------------------------------------------------------------------ zones of stands
  function standZone(z) {
    const A = new Acc(), crowd = [];
    const { sd, i0, i1, R, roof = true, name, step = 3, gaps = [], pat = 0 } = z, th = { ...(z.th || THEMES[(rnd() * THEMES.length) | 0]), shirt: (rnd() * shirts.length) | 0 };
    const dF = W + 7, D = R * 0.82, span = i1 >= i0 ? i1 - i0 : i1 + n - i0;
    const bays = [];
    for (let k = 0; k * step < span; k++) {
      const a = wrap(i0 + k * step), b = wrap(a + step);
      if (gaps.some(([g0, g1]) => ((a - g0) % n + n) % n < ((g1 - g0) % n + n) % n)) { bays.push(null); continue; }
      let Pa = at3(a, sd * dF), Pb = at3(b, sd * dF), na = nrm(a, sd), nb = nrm(b, sd);
      const ex = [na[1], -na[0]]; if ((Pb[0] - Pa[0]) * ex[0] + (Pb[1] - Pa[1]) * ex[1] < 0) { [Pa, Pb] = [Pb, Pa]; [na, nb] = [nb, na]; }
      const w = Math.hypot(Pb[0] - Pa[0], Pb[1] - Pa[1]), f = new Frame(Pa, Pb, na, nb, w);
      const pts = sampleFP(f, w, -2.5, D + 15, 4);
      bays.push(fpOK(pts) ? { f, w, pts, a } : null);
    }
    let placed = 0;
    bays.forEach((b, k) => {
      if (!b) return;
      fpTake(b.pts);
      A.frame(b.f);
      bay(A, { w: b.w, R, th, j: k, first: !bays[k - 1], last: !bays[k + 1], stairs: roof && k % 4 === 2, cell: (z.cell || 0) + k, fill: z.fill ?? (MOBILE ? 0.4 : 0.7), pat, roof }, crowd);
      flat.frame(b.f); flat.hq(-b.w / 2 - 0.02, b.w / 2 + 0.02, 0.02, -1.4, D + 14, 0x8c8e90);
      placed++;
    });
    (stats.zones ||= []).push(name + "@" + i0 + ":" + placed); if (!placed) return null;
    const m = addMesh(A.mesh(solidMat), { cast: true }); m.name = "stand_" + (name || "x");
    flushCrowd(crowd);
    stats.stands++; stats.bays += placed;
    return { bays };
  }

  function bigScreen(f, x, zf, H = 9.5, sw = 9.6, sh = 5.4) {   // freestanding double-sided screen on two columns
    misc.frame(f);
    for (const dx of [-sw / 2 + 0.8, sw / 2 - 0.8]) misc.beam([x + dx, 0, zf], [x + dx, H + sh / 2, zf], 0.5, 0x484d55);
    misc.box(x - sw / 2 - 0.25, x + sw / 2 + 0.25, H - sh / 2 - 0.25, H + sh / 2 + 0.25, zf - 0.35, zf + 0.35, 0x20232a);
    for (const s of [-1, 1]) {   // s>0 faces +z (the stand); both faces read correctly
      const z = zf + s * 0.37, uv = s > 0 ? [[0, 0], [1, 0], [1, 1], [0, 1]] : [[1, 0], [0, 0], [0, 1], [1, 1]];
      screens.quad(f.M(x - sw / 2, H - sh / 2, z), f.M(x + sw / 2, H - sh / 2, z), f.M(x + sw / 2, H + sh / 2, z), f.M(x - sw / 2, H + sh / 2, z), 0xffffff, f.M(x, H, z - s * 10), uv);
    }
  }

  // ------------------------------------------------------------------ buildings
  function block(f, o) {   // curtain-wall block: slabs, glass bands, fins, balconies, roof plant
    const { w, d, floors, fh = 3.6, body = 0xd9dcdf, slab = 0xeceef0, fins = true, balc = false } = o, H = floors * fh, x0 = -w / 2, x1 = w / 2;
    misc.frame(f);
    misc.box(x0, x1, 0, H, 0, d, body);
    for (let k = 0; k < floors; k++) {
      const y = k * fh;
      const ya = y + 0.55, yb = y + fh - 0.5, U = (v) => v / 12.8, ctr = f.M(0, y, d / 2);
      glass.frame(f);
      glass.quad(f.M(x0 + 0.3, ya, -0.14), f.M(x1 - 0.3, ya, -0.14), f.M(x1 - 0.3, yb, -0.14), f.M(x0 + 0.3, yb, -0.14), 0xffffff, ctr, [[U(x0 + 0.3), 0], [U(x1 - 0.3), 0], [U(x1 - 0.3), 1], [U(x0 + 0.3), 1]]);
      glass.quad(f.M(x0 + 0.3, ya, d + 0.14), f.M(x1 - 0.3, ya, d + 0.14), f.M(x1 - 0.3, yb, d + 0.14), f.M(x0 + 0.3, yb, d + 0.14), 0xffffff, ctr, [[U(x0 + 0.3), 0], [U(x1 - 0.3), 0], [U(x1 - 0.3), 1], [U(x0 + 0.3), 1]]);
      for (const xs of [x0 - 0.14, x1 + 0.14]) glass.quad(f.M(xs, ya, 0.3), f.M(xs, ya, d - 0.3), f.M(xs, yb, d - 0.3), f.M(xs, yb, 0.3), 0xffffff, ctr, [[U(0.3), 0], [U(d - 0.3), 0], [U(d - 0.3), 1], [U(0.3), 1]]);
      misc.box(x0 - 0.2, x1 + 0.2, y + fh - 0.45, y + fh - 0.1, -0.55, d + 0.2, slab);
      if (balc && k > 0) { misc.box(x0 + 0.3, x1 - 0.3, y, y + 0.18, -1.7, -0.14, slab); misc.box(x0 + 0.3, x1 - 0.3, y + 0.18, y + 1.15, -1.7, -1.64, 0x8fa5b3); }
    }
    if (fins) for (let x = x0 + 1.6; x < x1 - 1; x += 3.2) misc.box(x - 0.1, x + 0.1, 0, H, -0.45, 0, tint(body, 0.7));
    misc.box(x0 - 0.2, x1 + 0.2, H, H + 0.9, -0.55, d + 0.2, slab);
    const np = 2 + ((w / 14) | 0); for (let k = 0; k < np; k++) { const px = x0 + 3 + (w - 6) * (k + 0.5) / np; misc.box(px - 1.6, px + 1.6, H + 0.9, H + 2.6, d * 0.35, d * 0.35 + 3, 0x9ba1a9); }
    misc.box(-2.6, 2.6, 3.6, 3.9, -3.6, 0.2, slab);   // entrance canopy
    misc.beam([-2.4, 0, -3.3], [-2.4, 3.6, -3.3], 0.18, 0x8a9099); misc.beam([2.4, 0, -3.3], [2.4, 3.6, -3.3], 0.18, 0x8a9099);
    return H;
  }
  function tower(f) {
    const H = block(f, { w: 22, d: 14, floors: 7, fh: 3.7, body: 0xcdd1d6, fins: true });
    misc.frame(f);
    misc.box(-15, 15, H + 0.9, H + 4.9, -3.5, 14.5, 0x2a3540);   // control room glass box
    misc.box(-14.5, 14.5, H + 1.6, H + 4.3, -3.55, -3.3, 0x5a86a3);
    misc.box(-16, 16, H + 4.9, H + 5.4, -4.5, 15.5, 0xeceef0);
    misc.beam([8, H + 5.4, 6], [8, H + 14, 6], 0.35, 0xc8ccd2);   // (mast kept under the heli camera, 42 m up) misc.beam([-6, H + 5.4, 8], [-6, H + 13, 8], 0.22, 0xc8ccd2);
    for (let k = 0; k < 2; k++) misc.beam([8 - 1.6, H + 9 + k * 2.4, 6], [8 + 1.6, H + 9 + k * 2.4, 6], 0.1, 0xc8ccd2);
    misc.box(-4, 4, H + 5.4, H + 7.4, 7, 12, 0x9ba1a9);
    boardQuad(misc, -10, 10, H + 0.1, H + 0.85, -0.56, 0);   // roof-edge sign of the block
  }
  function suite(f, w) {   // 2-storey hospitality suite with a balcony and awnings
    misc.frame(f);
    misc.box(-w / 2, w / 2, 0, 7.4, 0, 9, 0xe8eaec);
    for (let k = 0; k < 2; k++) { const y = k * 3.7; misc.box(-w / 2 + 0.6, w / 2 - 0.6, y + 0.6, y + 3.0, -0.12, 0, 0x2f4d63); misc.box(-w / 2 - 0.1, w / 2 + 0.1, y + 3.35, y + 3.7, -0.2, 9.1, 0xf6f7f8); }
    misc.box(-w / 2, w / 2, 3.6, 3.75, -2.6, -0.1, 0xdcdfe2); misc.box(-w / 2, w / 2, 3.75, 4.85, -2.6, -2.5, 0x93a8b5);
    for (let x = -w / 2 + 0.2; x <= w / 2; x += w / 6) misc.beam([x, 0, -2.4], [x, 3.6, -2.4], 0.14, 0x777d86);
    const awn = [0xd1202b, 0x1f55b0, 0xf2f2f2, 0x2c8a57]; let ai = 0;
    for (let x = -w / 2 + 2.5; x < w / 2 - 1; x += 5) misc.box(x - 1.6, x + 1.6, 3.0, 3.3, -3.8, -0.1, awn[ai++ & 3]);
    misc.box(-w / 2 - 0.2, w / 2 + 0.2, 7.4, 7.8, -0.5, 9.2, 0x3a3f48); misc.box(-w / 2 + 2, -w / 2 + 5, 7.8, 9.0, 3, 6, 0x9ba1a9);
  }
  const hotel = (f) => block(f, { w: 64, d: 17, floors: 10, fh: 3.4, body: 0xe4d9c8, glass: 0x2d4a60, balc: true, fins: false });
  const office = (f) => block(f, { w: 46, d: 22, floors: 6, fh: 3.8, body: 0xb9c1ca, glass: 0x3b6078, fins: true });

  const TEAMS = [0xd1202b, 0x1f55b0, 0xf2c230, 0x2c8a57, 0xe8741c, 0x7a3fb0, 0x42d3c6, 0xe6e9ee, 0x20232a, 0xff2d8a];
  function truck(f, x, z, col) {   // articulated transporter, long axis along x
    misc.frame(f);
    misc.box(x - 8.3, x + 5.6, 0.9, 4.1, z - 1.3, z + 1.3, col); misc.box(x - 8.3, x + 5.6, 0.9, 1.7, z - 1.32, z + 1.32, 0x2a2d33);
    misc.box(x + 5.8, x + 8.2, 0.9, 3.5, z - 1.25, z + 1.25, 0xe9ebee); misc.box(x + 7.4, x + 8.25, 2.0, 3.2, z - 1.15, z + 1.15, 0x23394a);
    for (const wx of [x - 6.5, x - 5.3, x - 4.1, x + 6.9, x + 3.2]) misc.box(wx - 0.55, wx + 0.55, 0, 1.1, z - 1.35, z + 1.35, 0x15171a);
    misc.box(x - 4, x + 3.5, 4.1, 4.25, z - 1.2, z + 1.2, 0xe9ebee);
    misc.box(x - 5.5, x + 1.5, 3.3, 3.45, z - 4.4, z - 1.3, tint(col, 0.9));   // pulled-out awning
    for (const px of [x - 5.3, x + 1.3]) misc.beam([px, 0, z - 4.2], [px, 3.3, z - 4.2], 0.1, 0x9ba1a9);
  }
  function motorhome(f, x, z, col) {
    misc.frame(f);
    misc.box(x - 6.5, x + 6.5, 0.4, 3.6, z - 1.7, z + 1.7, 0xf1f2f3); misc.box(x - 6.5, x + 6.5, 0.4, 1.0, z - 1.72, z + 1.72, col); misc.box(x - 6.5, x + 6.5, 3.6, 3.7, z - 1.75, z + 1.75, 0xcfd3d8);
    misc.box(x - 4.5, x + 4.5, 3.7, 6.3, z - 1.65, z + 1.65, 0xf6f7f8); misc.box(x - 4.5, x + 4.5, 3.7, 4.1, z - 1.67, z + 1.67, col);
    for (let k = -2; k <= 2; k++) { misc.box(x + k * 2.2 - 0.7, x + k * 2.2 + 0.7, 1.6, 2.9, z - 1.76, z - 1.7, 0x2f4d63); misc.box(x + k * 1.7 - 0.6, x + k * 1.7 + 0.6, 4.5, 5.6, z - 1.7, z - 1.66, 0x2f4d63); }
    misc.box(x - 4.55, x + 4.55, 6.3, 6.45, z - 1.7, z + 1.7, 0xcfd3d8);
    for (const wx of [x - 4.2, x + 3.2]) misc.box(wx - 0.5, wx + 0.5, 0, 0.9, z - 1.75, z + 1.75, 0x15171a);
    misc.box(x - 1.2, x + 1.2, 0, 3.7, z - 3.2, z - 1.7, 0x9ba1a9);   // outside stair
  }
  function tent(f, x, z, w, d, col) {
    misc.frame(f);
    misc.box(x - w / 2, x + w / 2, 0, 2.6, z - d / 2, z + d / 2, 0xf4f5f6);
    misc.gable(x - w / 2 - 0.3, x + w / 2 + 0.3, 2.6, 5.0, z - d / 2 - 0.3, z + d / 2 + 0.3, 0xf4f5f6, col);
    misc.box(x - w / 2 + 0.5, x + w / 2 - 0.5, 0.2, 2.2, z - d / 2 - 0.06, z - d / 2, 0x223a4d);
  }
  function marshalPost(f) {
    misc.frame(f);
    misc.box(-1.4, 1.4, 0, 0.25, 0, 2.6, 0x6f7378); misc.box(-1.4, 1.4, 0.25, 2.5, 2.4, 2.6, 0xf2f2f0); misc.box(-1.4, -1.2, 0.25, 2.5, 0, 2.6, 0xf2f2f0); misc.box(1.2, 1.4, 0.25, 2.5, 0, 2.6, 0xf2f2f0);
    misc.box(-1.7, 1.7, 2.5, 2.7, -0.4, 3.0, 0xe8741c); misc.box(-1.4, 1.4, 0.9, 1.4, 2.35, 2.4, 0xe8741c);
    misc.beam([1.6, 0, 0.1], [1.6, 3.6, 0.1], 0.07, 0xcfd3d8);
  }
  function camTower(f, H = 12) {
    misc.frame(f);
    const s = 1.4, P = [[-s, 0], [s, 0], [s, 2 * s], [-s, 2 * s]];
    for (const [x, z] of P) misc.beam([x, 0, z], [x, H, z], 0.14, 0x8f959d);
    for (let L = 0; L < 3; L++) { const y0 = L * H / 3, y1 = y0 + H / 3; for (let k = 0; k < 4; k++) { const a = P[k], b = P[(k + 1) % 4]; misc.beam([a[0], y0, a[1]], [b[0], y1, b[1]], 0.07, 0x8f959d); } misc.box(-s, s, y1 - 0.04, y1 + 0.04, 0, 2 * s, 0x8f959d); }
    misc.box(-1.9, 1.9, H, H + 0.25, -0.5, 3.3, 0x4a4f57);
    misc.box(-1.7, 1.7, H + 0.25, H + 2.4, 0.4, 3.0, 0xf1f2f3); misc.box(-1.5, 1.5, H + 0.9, H + 2.0, 0.35, 0.4, 0x23394a); misc.box(-1.9, 1.9, H + 2.4, H + 2.6, 0.2, 3.2, 0x2a2d33);
    misc.beam([0, H + 0.25, 0], [0, H + 1.6, -0.1], 0.1, 0x2a2d33);
  }
  function lightMast(f, H = 20) {
    misc.frame(f);
    misc.beam([0, 0, 0], [0, H, 0], 0.4, 0x9aa0a8); misc.box(-0.8, 0.8, 0, 0.5, -0.8, 0.8, CONC);
    misc.beam([0, H - 0.6, 0], [0, H - 0.6, -2.6], 0.2, 0x9aa0a8);
    for (const dx of [-1.6, 0, 1.6]) misc.box(dx - 0.7, dx + 0.7, H - 1.0, H - 0.1, -3.4, -2.6, 0x3a3f48);
    // lamp faces (wet_gp.js gives them their glow, halos and rain-lit beams); +z is away from the track, so they aim at -z
    for (const dx of [-1.6, 0, 1.6]) lamps.push({ p: f.M(dx, H - 0.55, -3.45), aim: f.M(dx * 4, 0, -(W + 5) - 2), beam: dx === 0 });
  }

  // ------------------------------------------------------------------ layout (pit side = right = -1)
  let bridgeIdx = -1, posts = 0, tv = 0, lights = 0;
  if (!cityOnly) {
  // 1. footbridge, placed first so the stands leave a gap for its landings (generated tracks have their own crossing)
  if (!T.id?.startsWith("gen-")) {
    for (const i of [86, 100, wrap(-80), 70, wrap(-100)]) {
      let flat0 = true; for (let k = -10; k <= 10; k++) if (Math.abs(T.curvature[wrap(i + k)]) > 0.002) flat0 = false;
      if (!flat0) continue;
      const fL = rigidAt(i, 1, W + 5, 6), fR = rigidAt(i, -1, W + 5, 6), pl = sampleFP(fL, 6, 0, 18, 3), pr = sampleFP(fR, 6, 0, 18, 3);
      if (!fpOK(pl, W + 2.5, 14) || !fpOK(pr, W + 2.5, 14)) continue;
      fpTake(pl); fpTake(pr); bridgeIdx = i;
      const half = W + 5.5, bf = Frame.rigid(cl[i][0], -cl[i][1], nrm(i, 1), 4);   // x across the deck, +z = left of the track
      misc.frame(bf);
      const Hd = 7.2;
      misc.box(-2, 2, Hd, Hd + 0.5, -half, half, 0x6c727b);
      for (const s of [-1, 1]) {
        misc.box(s * 2 - 0.1, s * 2 + 0.1, Hd + 0.5, Hd + 3.4, -half, half, 0x2b3641);
        for (let z = -half + 3; z < half - 2; z += 5) { misc.beam([s * 1.95, Hd + 0.5, z], [s * 1.95, Hd + 3.4, z + 2.5], 0.1, 0xb9bec5); misc.beam([s * 1.95, Hd + 3.4, z + 2.5], [s * 1.95, Hd + 0.5, z + 5], 0.1, 0xb9bec5); }
        misc.beam([s * 1.95, Hd + 3.4, -half], [s * 1.95, Hd + 3.4, half], 0.22, 0xcfd3d8);
        for (const zz of [-half + 0.5, half - 0.5]) misc.beam([s * 1.9, 0, zz], [s * 1.9, Hd, zz], 0.4, 0xcfd3d8);
      }
      misc.box(-2.1, 2.1, Hd + 3.4, Hd + 3.7, -half, half, 0xe9ebee);
      for (const zz of [-1, 1]) {   // landing towers outside the walls with a stair run each
        misc.box(-2.4, 2.4, 0, Hd + 0.5, zz * half - 1.5, zz * half + 1.5, 0xc9ccd0);
        for (let s = 0; s < 18; s++) misc.box(-1.5, 1.5, 0.35 + (17 - s) * 0.4, 0.45 + (17 - s) * 0.4, zz * (half + 1.6 + s * 0.55) - 0.3, zz * (half + 1.6 + s * 0.55) + 0.3, 0xa2a5a9);
        for (const x of [-1.6, 1.6]) { misc.beam([x, Hd + 0.4, zz * (half + 1.5)], [x, 0.1, zz * (half + 1.6 + 17 * 0.55 + 0.4)], 0.22, 0xb9bcc0); misc.beam([x, Hd + 1.4, zz * (half + 1.5)], [x, 1.1, zz * (half + 1.6 + 17 * 0.55 + 0.4)], 0.06, 0x5a6068); }
      }
      const bt = new THREE.TextureLoader().load("/assets/banner.png"); bt.colorSpace = THREE.SRGBColorSpace; bt.anisotropy = 8;
      const B = new Acc(true); B.frame(bf);
      for (const s of [-1, 1]) {
        const z0 = -half + 0.5, z1 = half - 0.5, y0 = Hd + 0.6, y1 = Hd + 3.3, x = s * 2.2;
        B.quad(bf.M(x, y0, z0), bf.M(x, y0, z1), bf.M(x, y1, z1), bf.M(x, y1, z0), 0xffffff, bf.M(x - s * 10, (y0 + y1) / 2, 0), s > 0 ? [[1, 0], [0, 0], [0, 1], [1, 1]] : [[0, 0], [1, 0], [1, 1], [0, 1]]);
      }
      addMesh(B.mesh(std({ map: bt, roughness: 0.6 })), {});
      stats.buildings++;
      break;
    }
  }
  // 2. race control / media tower in a gap of the main stand, across from the pits
  for (const i of [0, 4, wrap(-4), 8]) {
    const f = rigidAt(i, 1, W + 9, 24), pts = sampleFP(f, 24, -4, 18, 4);
    if (!fpOK(pts)) continue; fpTake(pts); tower(f); stats.buildings++; break;
  }
  // 3. stands
  const zones = [];
  const th = (k) => THEMES[k % THEMES.length];
  zones.push({ name: "main", sd: 1, i0: wrap(-62), i1: 74, R: 22, gaps: [[wrap(-9), 10]], th: th(0), cell: 0, fill: MOBILE ? 0.42 : 0.78, pat: 0, screenAt: 1 });
  zones.push({ name: "main2", sd: 1, i0: wrap(-120), i1: wrap(-72), R: 13, th: th(1), cell: 2, pat: 1 });
  zones.push({ name: "pitopp", sd: -1, i0: wrap(-150), i1: wrap(-110), R: 12, th: th(2), cell: 4, pat: 2 });
  const straights = []; { let s = -1; for (let i = 0; i <= n; i++) { const st = i < n && Math.abs(T.curvature[i]) < 0.0035; if (st && s < 0) s = i; if (!st && s >= 0) { if (i - s > 90) straights.push([s, i - 1]); s = -1; } } }
  straights.filter(([a, b]) => !(a < 5 || b > n - 5)).slice(0, 3).forEach(([a, b], k) => {
    const mid = (a + b) >> 1;
    zones.push({ name: "str" + k + "L", sd: 1, i0: mid - 22, i1: mid + 30, R: 15, th: th(k + 3), cell: k * 3 + 1, pat: k, screenAt: 1 });
    zones.push({ name: "str" + k + "R", sd: -1, i0: mid + 8, i1: mid + 56, R: 12, th: th(k + 1), cell: k * 3 + 4, pat: k + 1 });
  });
  const corners = []; { let s = -1; for (let i = 0; i <= n; i++) { const c = i < n && Math.abs(T.curvature[i]) > 0.0085; if (c && s < 0) s = i; if (!c && s >= 0) { if (i - s > 12) { let b = s; for (let k = s; k < i; k++) if (Math.abs(T.curvature[k]) > Math.abs(T.curvature[b])) b = k; corners.push({ apex: b, k: Math.abs(T.curvature[b]), sd: -Math.sign(T.curvature[b]) }); } s = -1; } } }
  corners.sort((a, b) => b.k - a.k).slice(0, MOBILE ? 3 : 7).forEach((c, k) => {
    const big = k === 0 || c.k > 0.016;
    zones.push({ name: "c" + k, sd: c.sd, i0: c.apex - (big ? 20 : 14), i1: c.apex + (big ? 18 : 14), R: big ? 16 : 11, th: th(k + 2), cell: k * 2, pat: k, screenAt: big ? 1 : 0 });
  });
  const built = [];
  for (const z of zones) { const r = standZone(z); if (r) built.push([z, r]); }
  for (const [z, r] of built) {   // big screens beside the end of the larger stands
    if (!z.screenAt) continue;
    const b = r.bays.find((q) => q); if (!b) continue;
    const f = b.f, zf = 1.5;
    for (const sg of [-1, 1]) {   // the stand end (whichever way the bay frame points) with free ground beside it
      const x = sg * (b.w / 2 + 9), probe = [-5, 0, 5].map((dx) => { const m = f.M(x + dx, 0, zf); return [m[0], m[2]]; });
      if (fpOK(probe, W + 2.5, 20, 2)) { bigScreen(f, x, zf); fpTake(probe); stats.screens = (stats.screens || 0) + 1; break; }
    }
  }
  // 4. hospitality suites next to the main stand
  for (const i of [88, wrap(-76), wrap(-140)]) {
    const f = rigidAt(i, 1, W + 9, 34), pts = sampleFP(f, 34, -4, 12, 4);
    if (fpOK(pts)) { fpTake(pts); suite(f, 34); stats.buildings++; flat.frame(f); flat.hq(-17, 17, 0.02, -5, 14, 0x9a9c9e); }
  }
  // 5. paddock behind the pit building, hotel and office block behind it
  let pa = -1, pb = -1;
  if (T.pit && T.pit.path) {
    const pp = T.pit.path, run = []; for (let k = 0; k < pp.length; k++) if (!nearCl(pp[k][0], pp[k][1], 35)) run.push(k);
    if (run.length > 4) {
      const near = (p) => { let b = 0, bd = 1e18; for (let i = 0; i < n; i++) { const d = (cl[i][0] - p[0]) ** 2 + (cl[i][1] - p[1]) ** 2; if (d < bd) { bd = d; b = i; } } return b; };
      pa = near(pp[run[0]]); pb = near(pp[run[run.length - 1]]);
    }
  }
  if (pa >= 0) {
    const span = ((pb - pa) % n + n) % n; stats.pit = [pa, pb]; const teams = Math.min(10, Math.floor(span / 11));
    for (let i = wrap(pa - 4); i !== wrap(pb + 4); i = wrap(i + 1)) {   // paddock tarmac between the garage backs and the compounds
      const j = wrap(i + 1), q0 = at3(i, -59.5), q1 = at3(i, -112), r0 = at3(j, -59.5), r1 = at3(j, -112);
      flat.quad([q0[0], 0.02, q0[1]], [r0[0], 0.02, r0[1]], [r1[0], 0.02, r1[1]], [q1[0], 0.02, q1[1]], 0x6a6c70, [q0[0], -5, q0[1]]);
      if (i % 2 === 0) for (const d of [-61, -75, -95, -111]) { const m = at3(i, d); addPt(m[0], -m[1]); }
    }
    for (let t = 0; t < teams; t++) {
      const ic = wrap(Math.round(pa + (t + 0.5) * span / teams)), col = TEAMS[t % TEAMS.length];
      const f = rigidAt(ic, -1, 62, 46), pts = sampleFP(f, 44, 0, 40, 5);
      if (!fpOK(pts, 40, 18, 2)) { (stats.rejected ||= []).push(t + ":" + ic); continue; }
      fpTake(pts);
      truck(f, -14, 4.2, col); motorhome(f, 8, 4.0, col); tent(f, -10, 15, 9, 8, col); tent(f, 6, 15, 9, 8, tint(col, 0.8));
      misc.frame(f); misc.box(14, 20, 0, 2.5, 12, 14.4, 0x6f7a86); misc.box(-22, -17, 0, 2.5, 12, 14.4, 0x6f7a86);
      truck(f, 10, 25, TEAMS[(t + 3) % TEAMS.length]);
      stats.buildings++;
    }
    const mid = wrap(pa + (span >> 1));
    for (const [off, fn, w, dl, d] of [[0, hotel, 64, 132, 17], [-70, office, 46, 128, 22]]) {
      const f = rigidAt(wrap(mid + off), -1, dl, w), pts = sampleFP(f, w, -2, d + 4, 6);
      if (fpOK(pts, 40, 30, 2)) { fpTake(pts); fn(f); stats.buildings++; }
    }
  }
  for (const i of [wrap(-200), wrap(-170), 150]) {   // an office block on the other side as well
    const f = rigidAt(i, 1, W + 75, 46), pts = sampleFP(f, 46, -2, 26, 6);
    if (fpOK(pts, 40, 30, 2)) { fpTake(pts); office(f); stats.buildings++; break; }
  }
  // 6. marshal posts, TV towers, light masts
  for (let i = 4; i < n && posts < (MOBILE ? 14 : 34); i += 22) {
    const sd = ((i / 22) | 0) % 2 ? 1 : -1, f = rigidAt(i, sd, W + 3.2, 3.4), pts = sampleFP(f, 3.4, 0, 3, 2);
    if (fpOK(pts, W + 2.2, 12, 2.5)) { fpTake(pts); marshalPost(f); posts++; }
  }
  for (let i = 12; i < n && tv < (MOBILE ? 6 : 12); i += 85) {
    const sd = ((i / 85) | 0) % 2 ? 1 : -1, f = rigidAt(i, sd, W + 10, 4), pts = sampleFP(f, 4, 0, 5, 2.5);
    if (fpOK(pts, W + 4, 14, 3)) { fpTake(pts); camTower(f, 10 + (i % 3) * 2); tv++; }
  }
  for (let i = 0; i < n && lights < (MOBILE ? 20 : 48); i += 26) {
    const sd = ((i / 26) | 0) % 2 ? 1 : -1, f = rigidAt(i, sd, W + 5, 2), pts = sampleFP(f, 2, 0, 2, 2);
    if (fpOK(pts, W + 3, 14, 2.5)) { fpTake(pts); lightMast(f, 18 + (i % 3)); lights++; }
  }

  }
  // 7. the strip around it all: resort towers, the sphere arena, neon signs, billboards, lots, palms, city blocks (city.js)
  const leaves = C.city !== false ? palmLeaves() : null;
  if (C.city !== false) stats.city = buildCity({ scene, leaves, parks: C.parks, audience: C.audience, T, cl, W, buildings: C.buildings, rnd, at3, rigidAt, Frame, Acc, fpOK, fpTake, nearCl, clearOf: C.clearOf, misc, flat, addMesh, std, layer, PHOTO, MOBILE, time: C.time, night: C.night, lamps: C.lamps });
  if (C.city !== false && C.strip !== false) stats.strip = buildStrip({ scene, leaves, audience: C.audience, T, cl, W, rnd, at3, rigidAt, fpOK, fpTake, nearCl, clearOf: C.clearOf, misc, flat, addMesh, std, PHOTO, MOBILE, time: C.time, night: C.night, lamps: C.lamps });   // strip.js: avenues of palms, street lights, sidewalks

  // ------------------------------------------------------------------ flush
  if (misc.p.length) addMesh(misc.mesh(solidMat), { cast: true }).name = "venue_buildings";
  if (boards.p.length) addMesh(boards.mesh(boardMat), {}).name = "venue_boards";
  if (glass.p.length) addMesh(glass.mesh(glassMat), {}).name = "venue_glass";
  if (screens.p.length) addMesh(screens.mesh(screenMat), {}).name = "venue_screens";
  if (flat.p.length) { const m = addMesh(flat.mesh(flatMat), {}); m.userData.cover = true; m.name = "venue_aprons"; }
  for (const [X, Z] of taken) addPt(X, -Z);
  Object.assign(stats, { bridge: bridgeIdx, posts, tv, lights });
  Object.defineProperty(stats, "lamps", { value: lamps, enumerable: false });   // floodlight heads for wet_gp.js
  Object.defineProperty(stats, "objs", { value: objs, enumerable: false });   // v3.venue.objs: every mesh made here (for A/B perf checks)
  return { flagSpots, stats };
}
