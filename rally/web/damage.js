// PITWALL Rally: visible car damage. The sim sends c.dents = [[bx, by, bz, severity], ...] (impact points in the car's body
// frame: x forward, y left, z up, metres from the centre of mass; the list is empty again once the car is repaired).
// This module turns that into dents in the shell, scuffed paint, dead lights, a hanging bumper piece, a darkened
// windscreen and (when the car is nearly wrecked) steam/smoke from the engine bay.
//
// world.js only does:   m.dam = attachDamage(m)   when a car is built,   m.dam.update(c, dt)   every frame.
// The shell geometry is shared between cars (car_model.js), so a car clones it the first time it is dented.
// The procedural box car has no detailed shell: it gets the smoke and the hanging bumper piece only.
//
// BODY PANELS: c.parts = { hood, bumper_f, bumper_r, door_l, door_r, fender_l, fender_r, quarter_l, quarter_r, trunk, roof,
// glass, wing, engine, ... : 0..1 } (a missing field = all fine; 1 = a panel has come off). panels.js sorts every triangle of
// the shell into a panel by its position in the car frame. From PART_LOOSE (0.2) a panel is split off into its own pieces
// (same shared vertices, so dents still show) that hang on a hinge and loosen with the value (flapping at speed past 0.6);
// at 1 it tumbles away for a second and its triangles are gone. What is behind a missing panel is car_bay.js (radiator,
// crash bar, wheel-arch liners, boot floor ...) and, under an ajar hood, a low-poly engine bay that blackens
// with soot as the engine part gets worse and that the engine smoke comes out of.
// THE HOOD NEVER COMES OFF: its value is how crumpled it is. Dented (to 0.35), buckled across (to 0.7), then folded up into a
// peak, pushed back and, from HOOD_AJAR (0.85), sitting ajar on its hinge so the engine bay shows through the gap. The crumple
// is a displacement of the shell's vertices (applyHood) weighted so that it stops at the fenders; a dent from a hit on a fender
// never touches hood vertices and the other way round (vertData), so the two panels move and fall independently.
// VARIANTS: nothing is the same on two cars. A car's `seed` (from c.id) and each impact's own hash (seed + where it landed) decide how a
// dent is shaped (elongated along a random axis, deeper or shallower, its own wrinkle phase, scraped-dark patches), how far and which way a
// loose panel hangs (and from which corner a bumper dangles), whether a dead lamp is cracked (milky lens) or smashed (dark), how the
// wreck is crushed and which wheels are torn off. Glass: per pane (windscreen from parts.glass, side windows from the doors, the rear
// from the trunk) a chip, then a spiderweb crack, then a heavy web, as one shared-texture decal quad per pane (at most 4 draw calls,
// none for an uncracked car); at 1 the pane is gone as before. A parts-only change (the same c.parts on two cars) still differs by seed.
// TOTALLED (a car that went over a cliff: c.totalled, c.crush 0..1 rising during the fall, parts all at 1): on top of the panels the
// whole car is crushed and twisted by `crush` (updateWreck): the roof and pillars sink and fold in, the nose and tail are shortened,
// the body bends and twists, one side is pushed in, everything is dented, scorched and scraped (per-vertex offsets from wreckData,
// scaled by crush: one multiply-add per vertex, nothing is allocated per frame), the lamps are dead, wheels splay and some are torn
// off to a bent stub, the number is gone and the engine smokes. The procedural box car gets the same by moving its boxes (wreckBox).
// Test by hand:  car.parts = { hood: 0.7, door_l: 1 }   (record in the preview page);  dam.debugPanels(true) colours the panels.
import * as THREE from "three";
import { PANEL, PID, classify, second as _second } from "./panels.js";
import { buildBay, buildReveals } from "./car_bay.js";
import { patchLamp } from "./kitfx.js";

const SHELL = new Set(["paint", "trim", "glass", "headlight", "brakelight"]);
const MAX_DISP = 0.3;          // a vertex never moves further than this in total
const _v = new THREE.Vector3();
const NP = PANEL.length;
const PART_LOOSE = 0.2, PART_GONE = 0.995, FLIGHT = 1.15, HOOD_AJAR = 0.85;
const HOOD = PID.hood, BF = PID.bumper_f, BR = PID.bumper_r, DL = PID.door_l, DR = PID.door_r, FLD = PID.fender_l, FRD = PID.fender_r,
  QL = PID.quarter_l, QR = PID.quarter_r, TRK = PID.trunk, ROOF = PID.roof, GLS = PID.glass, WING = PID.wing;
const PANE_OWN = [GLS, DL, DR, TRK];          // the panel that carries each pane (windscreen, left / right side windows, rear window)
const STAY_T = new Set([ROOF, QL, QR, DL, DR, FLD, FRD]);       // a totalled car keeps these panels on, crushed (the sim sends them at 0.99), unless they are at 1
const REVEAL = [BF, BR, DL, DR, FLD, FRD, QL, QR, TRK, ROOF];       // panels whose absence shows a group of car_bay.js
// per-triangle panel data of a shell geometry, shared by all cars (the original geometry is shared): { tp, tp2, ts, pc }
const triCache = new WeakMap();
const panelCen = { sum: new Float64Array(NP * 3), n: new Int32Array(NP), c: null };
let bayGeo = null, revGeo = null;                    // shared geometry of car_bay.js, built on first use
const _q = new THREE.Quaternion(), _iq = new THREE.Quaternion(), _dq = new THREE.Quaternion(), _e = new THREE.Euler(), _a = new THREE.Vector3(),
  _h = new THREE.Vector3(), _off = new THREE.Vector3();
let _rx = 0, _ry = 0, _rz = 0;
const _ones = new THREE.Vector3(1, 1, 1), _zup = new THREE.Vector3(0, 0, 1), _by = new THREE.Vector3(), _m4 = new THREE.Matrix4();
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function attachDamage(m) { return new CarDamage(m); }

// cheap smooth-ish 3-D noise in [-1, 1] (crumpling)
function crumple(x, y, z) {
  return 0.55 * Math.sin(x * 13.1 + y * 7.7 + 1.3) * Math.cos(z * 11.3 - x * 5.9) + 0.45 * Math.sin(y * 19.7 - z * 9.1 + x * 3.3);
}


// sort the triangles of one shell geometry into panels (cached per original geometry: every car shares them)
function triData(key, mat, pos, ix) {
  let d = triCache.get(key);
  if (d) return d;
  const nt = ix.length / 3, tp = new Uint8Array(nt), tp2 = new Uint8Array(nt), ts = new Uint8Array(nt), pc = new Int32Array(NP);
  for (let t = 0; t < nt; t++) {
    const a = ix[3 * t] * 3, b = ix[3 * t + 1] * 3, c = ix[3 * t + 2] * 3;
    const cx = (pos[a] + pos[b] + pos[c]) / 3, cy = (pos[a + 1] + pos[b + 1] + pos[c + 1]) / 3, cz = (pos[a + 2] + pos[b + 2] + pos[c + 2]) / 3;
    const p = classify(mat, cx, cy, cz);
    tp[t] = p; tp2[t] = _second; ts[t] = cy > 0 ? 1 : 0; pc[p]++;
    panelCen.sum[3 * p] += cx; panelCen.sum[3 * p + 1] += cy; panelCen.sum[3 * p + 2] += cz; panelCen.n[p]++;
  }
  d = { tp, tp2, ts, pc };
  triCache.set(key, d);
  return d;
}

// per original shell geometry (shared by all cars): which vertices belong to the hood / a front fender (by their triangles, welded
// by position so a seam vertex counts for both), and the hood's crumple weights: 1 in the middle of the hood, 0 at the cowl and
// at every vertex a fender uses, so crumpling the hood cannot drag a fender (and a fender coming off cannot leave a hole in it)
const vertCache = new WeakMap();
function vertData(key, orig, ix, tp) {
  let d = vertCache.get(key);
  if (d) return d;
  const n = orig.length / 3, map = new Map(), gi = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const k = Math.round(orig[3 * i] * 400) + "," + Math.round(orig[3 * i + 1] * 400) + "," + Math.round(orig[3 * i + 2] * 400);
    let id = map.get(k);
    if (id === undefined) { id = map.size; map.set(k, id); }
    gi[i] = id;
  }
  const hoodG = new Uint8Array(map.size), fendG = new Uint8Array(map.size);
  for (let t = 0; t < tp.length; t++) {
    const p = tp[t], a = p === HOOD ? hoodG : p === FLD || p === FRD ? fendG : null;
    if (a) { a[gi[ix[3 * t]]] = 1; a[gi[ix[3 * t + 1]]] = 1; a[gi[ix[3 * t + 2]]] = 1; }
  }
  const vh = new Uint8Array(n), vf = new Uint8Array(n), idx = [], hw = [], hu = [], hs = [], hn = [];
  for (let i = 0; i < n; i++) {
    vh[i] = hoodG[gi[i]]; vf[i] = fendG[gi[i]];
    if (vf[i]) continue;
    const x = orig[3 * i], y = orig[3 * i + 1], z = orig[3 * i + 2], ay = Math.abs(y);
    const zl = 0.28 - 0.2 * (x - 0.95);                               // the hood's lower edge (panels.js)
    const w = smooth(0.95, 1.3, x) * (1 - smooth(0.45, 0.64, ay)) * smooth(zl - 0.14, zl - 0.02, z);
    if (w < 0.004) continue;
    idx.push(i); hw.push(w); hu.push(Math.min(1, Math.max(0, (x - 0.95) / 1.05))); hs.push(y / 0.66); hn.push(crumple(x, y, z));
  }
  d = { vh, vf, idx: Int32Array.from(idx), w: Float32Array.from(hw), u: Float32Array.from(hu), s: Float32Array.from(hs), nz: Float32Array.from(hn) };
  vertCache.set(key, d);
  return d;
}

// the totalled car's shape, per original shell geometry (shared by all cars): at crush 1 a vertex has moved by D + sk * T (sk = +-1 is
// the car's random side) and its paint is darkened by K (soot and scrapes)
const wreckCache = new WeakMap();
function wreckData(key, orig) {
  let d = wreckCache.get(key);
  if (d) return d;
  const n = orig.length / 3, Dv = new Float32Array(3 * n), Tv = new Float32Array(3 * n), K = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = orig[3 * i], y = orig[3 * i + 1], z = orig[3 * i + 2], ay = Math.abs(y), sg = y < 0 ? -1 : 1;
    const hz = z - 0.3, cab = smooth(-1.75, -1.15, x) * (1 - smooth(0.95, 1.5, x));       // above the belt line, over the greenhouse
    let dx = 0, dy = 0, dz = 0, tx = 0, ty = 0, tz = 0;
    if (hz > 0) {                                                                         // roof and pillars: crushed down, sides folded in
      dz -= hz * 0.66 * cab;
      dy -= sg * Math.min(ay, 0.9) * 0.2 * Math.min(1, hz / 0.5) * cab;
      dz += 0.045 * crumple(x * 2.1, y * 2.1, z * 2.1) * cab * Math.min(1, hz / 0.12);
    }
    const nose = smooth(0.7, 2.1, x), tail = smooth(1.2, 2.1, -x);                       // shortened: nose pushed back and down, tail shoved in
    dx -= 0.36 * nose; dz -= 0.17 * nose * (0.4 + 0.6 * smooth(-0.3, 0.5, z)); dx += 0.2 * tail; dz -= 0.09 * tail;
    const n1 = crumple(x * 2.3 + 1, y * 2.1, z * 2.5), n2 = crumple(x * 5.1, y * 4.3 + 2, z * 4.9);
    dz += 0.05 * n1 + 0.02 * n2; dx += 0.035 * n1; dy += 0.03 * n2 * sg;
    const bend = (x / 2.05) * (x / 2.05);                                                 // bent sideways and twisted along its length
    ty += 0.22 * bend; tz += 0.2 * (x / 2.05) * (ay > 0.05 ? y / 0.92 : 0); tx += 0.05 * bend;
    const L = -0.24 * smooth(0.15, 0.9, y), R = 0.24 * smooth(0.15, 0.9, -y);            // one side pushed in (which one: sk)
    dy += 0.5 * (L + R); ty += 0.5 * (L - R);
    Dv[3 * i] = dx; Dv[3 * i + 1] = dy; Dv[3 * i + 2] = dz; Tv[3 * i] = tx; Tv[3 * i + 1] = ty; Tv[3 * i + 2] = tz;
    K[i] = Math.min(0.85, Math.max(0.35, 0.5 + 0.28 * n1 + 0.2 * smooth(0.8, 2.0, x) + (z < 0 ? 0.15 : 0)));
  }
  d = { D: Dv, T: Tv, K };
  wreckCache.set(key, d);
  return d;
}
const stubGeo = new THREE.CylinderGeometry(0.045, 0.06, 0.3, 8), stubMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.6, metalness: 0.7 });
const CAMBER = [0.34, -0.2, -0.42, 0.16], TOE = [0.2, 0.3, -0.12, 0.1];

// deterministic random numbers from a car seed and a key (no allocation)
function hrand(seed, k) {
  let x = (seed ^ Math.imul(k + 1, 0x9E3779B1)) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x85EBCA6B); x = Math.imul(x ^ (x >>> 13), 0xC2B2AE35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
function hashId(id) {
  const s = String(id); let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// glass cracks: two shared textures (a chip, a spiderweb) drawn once, and one plane geometry; every cracked pane is a decal quad
let crackMat = null;
const decalGeo = new THREE.PlaneGeometry(1, 1);
function crackMaterials() {
  if (crackMat) return crackMat;
  const mk = (draw) => {
    const cv = document.createElement("canvas"); cv.width = cv.height = 256;
    const x = cv.getContext("2d"); x.lineCap = "round"; x.lineJoin = "round";
    let s = 12345; const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    draw(x, r);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide });
  };
  const web = (x, r, rays, rings, rad, lw) => {
    const ang = [];
    for (let i = 0; i < rays; i++) ang.push((i + 0.2 + 0.6 * r()) / rays * 6.2832);
    x.strokeStyle = "rgba(235,242,248,0.92)";
    for (const a of ang) {                                    // a crack out from the hit, wandering
      x.lineWidth = lw; x.beginPath(); x.moveTo(128, 128);
      let px = 128, py = 128, aa = a;
      const n = 9;
      for (let k = 1; k <= n; k++) { aa += (r() - 0.5) * 0.22; const d = rad * k / n * (0.9 + 0.2 * r()); px = 128 + Math.cos(aa) * d; py = 128 + Math.sin(aa) * d; x.lineTo(px, py); }
      x.stroke();
    }
    x.lineWidth = lw * 0.75;
    for (let g = 1; g <= rings; g++) {                        // the rings of cracks round the hit, joining the rays
      const rr = rad * g / (rings + 0.6);
      x.beginPath();
      for (let i = 0; i <= rays; i++) { const a = ang[i % rays] + (i === rays ? 6.2832 : 0), d = rr * (0.85 + 0.3 * r()); const px = 128 + Math.cos(a) * d, py = 128 + Math.sin(a) * d; if (i) x.lineTo(px, py); else x.moveTo(px, py); }
      x.stroke();
    }
    const gr = x.createRadialGradient(128, 128, 0, 128, 128, rad * 0.25); gr.addColorStop(0, "rgba(250,252,255,0.85)"); gr.addColorStop(1, "rgba(250,252,255,0)");
    x.fillStyle = gr; x.fillRect(0, 0, 256, 256);            // the milky crushed spot at the middle
  };
  crackMat = { chip: mk((x, r) => web(x, r, 6, 1, 40, 3.2)), web: mk((x, r) => web(x, r, 13, 4, 124, 2.6)) };
  return crackMat;
}
// the panes (car frame): centre, outward normal, size across / up the pane
const PANES = [
  { c: [0.61, 0, 0.54], n: [0.449, 0, 0.893], w: 1.3, h: 0.9 },              // windscreen
  { c: [-0.05, 0.66, 0.52], n: [0, 0.95, 0.31], w: 1.9, h: 0.45 },             // left side windows
  { c: [-0.05, -0.66, 0.52], n: [0, -0.95, 0.31], w: 1.9, h: 0.45 },           // right
  { c: [-1.65, 0, 0.51], n: [-0.614, 0, 0.789], w: 1.05, h: 0.48 },           // rear window
];

let puffTex = null;
function smokeMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `attribute float size; attribute float alpha; attribute float dark; varying float vA; varying float vD;
      void main(){ vA = alpha; vD = dark; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = size * 520.0 / max(1.0, -mv.z); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `varying float vA; varying float vD;
      void main(){ vec2 q = gl_PointCoord - 0.5; float r = dot(q, q) * 4.0; if (r > 1.0) discard;
        float a = vA * (1.0 - r) * (1.0 - r); vec3 col = mix(vec3(0.82, 0.84, 0.86), vec3(0.09, 0.09, 0.1), vD);
        gl_FragColor = vec4(col, a); }`,
  });
}

class CarDamage {
  constructor(m) {
    this.m = m;
    this.shell = [];          // [{mesh, name, orig, onorm, dsp, touched, index, wid, ng, acc, dead: []}] once cloned
    this.cloned = false;
    this.applied = [];        // dents already stamped into the geometry
    this.sig = "";
    this.hang = [];           // hanging bumper pieces
    this.zone = { fl: 0, fr: 0, rl: 0, rr: 0, glass: 0 };
    this.state = { hl: [false, false], bl: [false, false], hang: [false, false, false, false], glass: false };
    this.smoke = null;
    this.t = Math.random() * 10;
    this.body = m.group.children[0];
    this.model = false;
    this.body.traverse((o) => { if (o.isMesh && SHELL.has(o.material?.name) && o.geometry?.attributes?.position) this.model = true; });
    this.glassMat = null; this.glassCol = null;
    // body panels
    this.pst = new Uint8Array(NP);          // per panel: 0 intact, 1 loose, 2 gone, 3 tumbling away (still drawn)
    this.tgt = new Float32Array(NP);        // the server's value per panel
    this.val = new Float32Array(NP);        // eased value that drives the loose pose
    this.piv = new Array(NP).fill(null);    // pivot groups (created when a panel first comes loose)
    this.fl = new Array(NP).fill(null);     // flight state of a panel that is coming off
    this.primed = false;                    // false until the first parts evaluation: panels already gone just vanish, no animation
    this.anyParts = false; this.active = false; this.hoodOpen = false; this.eng = 0; this.soot = 0;
    this.tot = false; this.crT = 0; this.cr = 0; this.crApplied = 0; this.rnT = 0; this.lightsOut = false; this.wheelsDirty = false; this.fb = null;     // totalled
    this.hv = 0; this.hvApplied = 0;        // the hood's eased crumple value and the one the vertices are at
    this.seed = 0; this.seeded = false; this.side = 1;      // set from the car's id on the first update (setSeed)
    this.pamp = new Float32Array(NP).fill(1); this.psd = new Float32Array(NP).fill(1);       // per panel: how far it hangs, which way
    this.torn = [false, false, false, false]; this.amp = [1, 1, 1]; this.cracked = false;
    this.decal = [null, null, null, null]; this.dstage = [0, 0, 0, 0];
    this.bay = null; this.bayMat = null; this.rev = null; this.revMat = null; this.backMat = null; this.dbg = null;
    this.num = this.body.children.find((o) => o.isMesh && o.geometry?.type === "PlaneGeometry") || null;     // the number on the roof
  }

  /** everything that makes this car different from the next: its side, how its panels hang, which wheels tear off, how it is crushed */
  setSeed(id) {
    const s = this.seed = hashId(id);
    this.seeded = true;
    this.side = hrand(s, 0) < 0.5 ? 1 : -1;
    for (let p = 1; p < NP; p++) { this.pamp[p] = 0.7 + 0.6 * hrand(s, 10 + p); this.psd[p] = hrand(s, 40 + p) < 0.5 ? 1 : -1; }
    const k = 1 + Math.floor(hrand(s, 70) * 3), first = Math.floor(hrand(s, 71) * 4);        // 1-3 wheels torn off in a wreck
    for (let i = 0; i < 4; i++) this.torn[(first + i * (hrand(s, 72) < 0.5 ? 1 : 3)) % 4] = i < k;
    this.amp = [0.8 + 0.4 * hrand(s, 73), 0.8 + 0.4 * hrand(s, 74), 0.8 + 0.4 * hrand(s, 75)];
    this.milky = hrand(s, 76) < 0.5;                        // dead lamps: cracked (milky lens) or smashed (dark)
  }

  update(c, dt) {
    if (!this.seeded) this.setSeed(c.id != null ? c.id : 0);
    const d = c.dents || null;
    let sig = "";
    if (d) for (let i = 0; i < d.length; i++) sig += d[i][3] + "|";
    sig += d ? d.length : 0;
    if (sig !== this.sig) { this.sig = sig; this.sync(d || []); }
    const P = c.parts || null;
    this.eng = P && P.engine > 0 ? Math.min(1, P.engine) : 0;
    this.tot = !!c.totalled;
    if (this.model && P) this.updateGlass(P, c);
    if (this.model && (P || this.anyParts || this.active)) this.updateParts(c, dt);
    else this.primed = true;
    if (this.tot || this.cr > 0) this.updateWreck(c, dt);
    if (this.hang.length) { this.t += dt; this.sway(c); }
    this.tickSmoke(c, dt);
  }

  // ------------------------------------------------------------ geometry
  clone() {
    this.cloned = true;
    this.body.traverse((o) => {
      if (!o.isMesh || !SHELL.has(o.material?.name) || !o.geometry?.attributes?.position) return;
      const og = o.geometry, g = o.geometry = og.clone();
      if (!g.attributes.normal) g.computeVertexNormals();
      for (const k of ["position", "normal"]) {          // plain float arrays (the GLB may be interleaved / quantised)
        const a = g.attributes[k], f = new Float32Array(a.count * 3);
        for (let i = 0; i < a.count; i++) { f[3 * i] = a.getX(i); f[3 * i + 1] = a.getY(i); f[3 * i + 2] = a.getZ(i); }
        g.setAttribute(k, new THREE.BufferAttribute(f, 3));
      }
      const pos = g.attributes.position;
      if (!g.index) { const n = pos.count, ix = new Uint32Array(n); for (let i = 0; i < n; i++) ix[i] = i; g.setIndex(new THREE.BufferAttribute(ix, 1)); }
      let col = g.attributes.color;
      if (!col || col.itemSize !== 3) { col = new THREE.BufferAttribute(new Float32Array(pos.count * 3).fill(1), 3); g.setAttribute("color", col); }
      pos.setUsage(THREE.DynamicDrawUsage); g.attributes.normal.setUsage(THREE.DynamicDrawUsage);
      o.material.vertexColors = true; o.material.needsUpdate = true;
      const name = o.material.name;
      const orig = pos.array.slice(), index = g.index.array.slice(), td = triData(og, name, orig, index);
      this.shell.push({
        mesh: o, name, g, orig, onorm: g.attributes.normal.array.slice(), ocol: col.array.slice(),
        dsp: new Float32Array(pos.count), touched: new Uint8Array(pos.count), index, wid: null,
        tp: td.tp, tp2: td.tp2, ts: td.ts, pc: td.pc, deadSide: [0, 0], deadMat: null, tg: [], tl: [], og,
        hd: vertData(og, orig, index, td.tp), cr: null,
      });
      if (name === "glass") { this.glassMat = o.material; this.glassCol = o.material.color.clone(); }
    });
  }

  weld(s) {
    const pos = s.orig, n = pos.length / 3, map = new Map();
    s.wid = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const k = Math.round(pos[3 * i] * 400) + "," + Math.round(pos[3 * i + 1] * 400) + "," + Math.round(pos[3 * i + 2] * 400);
      let id = map.get(k);
      if (id === undefined) { id = map.size; map.set(k, id); }
      s.wid[i] = id;
    }
    s.ng = map.size;
    s.acc = new Float32Array(s.ng * 3);
  }

  // smooth normals for every vertex that has ever moved (welded across seams so the dent shows no cracks)
  renormal(s) {
    if (!s.wid) this.weld(s);
    const g = s.g, pos = g.attributes.position.array, nor = g.attributes.normal.array, acc = s.acc, wid = s.wid;
    const ix = s.index;
    acc.fill(0);
    for (let t = 0; t < ix.length; t += 3) {
      const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      let w = wid[ix[t]] * 3; acc[w] += nx; acc[w + 1] += ny; acc[w + 2] += nz;
      w = wid[ix[t + 1]] * 3; acc[w] += nx; acc[w + 1] += ny; acc[w + 2] += nz;
      w = wid[ix[t + 2]] * 3; acc[w] += nx; acc[w + 1] += ny; acc[w + 2] += nz;
    }
    for (let i = 0; i < s.touched.length; i++) {
      if (!s.touched[i]) continue;
      const w = wid[i] * 3, x = acc[w], y = acc[w + 1], z = acc[w + 2], l = Math.hypot(x, y, z);
      if (l < 1e-12) continue;
      nor[3 * i] = x / l; nor[3 * i + 1] = y / l; nor[3 * i + 2] = z / l;
    }
    g.attributes.normal.needsUpdate = true;
  }

  stamp(bx, by, bz, sev) {
    if (!this.model) return;
    if (!this.cloned) this.clone();
    // this impact's own shape: seeded by the car and by where it landed
    const hs = (this.seed ^ Math.imul(Math.round(bx * 50) + 1000, 73856093) ^ Math.imul(Math.round(by * 50) + 1000, 19349663) ^ Math.imul(Math.round(bz * 50) + 1000, 83492791)) >>> 0;
    const elong = 1 + 0.9 * hrand(hs, 1), phi = 6.2832 * hrand(hs, 2), axx = Math.cos(phi), axy = Math.sin(phi), axz = 0.6 * (hrand(hs, 3) - 0.5);
    const al = Math.hypot(axx, axy, axz), ax = axx / al, ay = axy / al, az = axz / al, ek = 1 - 1 / (elong * elong), ph = 10 * hrand(hs, 6), scrape = hrand(hs, 7) < 0.6;
    const R = Math.max(0.5, Math.min(1.05, (0.5 + 1.4 * sev) * (0.85 + 0.35 * hrand(hs, 4))));
    const depth = Math.min(0.2, (0.04 + 0.55 * sev) * (0.8 + 0.5 * hrand(hs, 5)));
    // inward = towards the middle of the car, using an ellipsoid so a front corner pushes in and sideways
    _v.set(bx / 2.1, by / 0.95, (bz - 0.2) / 0.75);
    if (_v.lengthSq() < 1e-4) _v.set(0, 0, 1);
    _v.normalize();
    const ox = _v.x, oy = _v.y, oz = _v.z;                // outward
    const R2 = R * R, Rs2 = (R * 1.35) ** 2;
    const hp = classify("paint", bx, by, bz), onFend = hp === FLD || hp === FRD, onHood = hp === HOOD;     // a dent stays on its own panel
    for (const s of this.shell) {
      const vh = onFend ? s.hd.vh : null, vf = onHood ? s.hd.vf : null;
      const pos = s.g.attributes.position, col = s.g.attributes.color, p = pos.array, o = s.orig, no = s.onorm, cl = col.array;
      for (let i = 0, n = o.length / 3; i < n; i++) {
        const x = o[3 * i], y = o[3 * i + 1], z = o[3 * i + 2];
        const dx = x - bx, dy = y - by, dz = z - bz, pr = dx * ax + dy * ay + dz * az, d2 = dx * dx + dy * dy + dz * dz - ek * pr * pr;
        if (d2 >= Rs2) continue;
        if (vh && vh[i] || vf && vf[i]) continue;
        const face = no[3 * i] * ox + no[3 * i + 1] * oy + no[3 * i + 2] * oz;     // surface facing the hit?
        if (face < -0.15) continue;
        const f = Math.min(1, 0.3 + 0.9 * Math.max(0, face));
        // scuffed, dirty paint around the dent
        const ws = 1 - d2 / Rs2, sc = Math.min(0.7, ws * ws * f * (0.5 + 0.9 * sev * 3));
        cl[3 * i] *= 1 - 0.55 * sc; cl[3 * i + 1] *= 1 - 0.62 * sc; cl[3 * i + 2] *= 1 - 0.72 * sc;
        if (scrape && ws > 0.3 && crumple(x * 4 + ph, y * 4, z * 4) > 0.15) { const m = Math.min(0.8, (ws - 0.3) * 1.4 * (0.5 + sev * 2)); cl[3 * i] += (0.2 - cl[3 * i]) * m; cl[3 * i + 1] += (0.19 - cl[3 * i + 1]) * m; cl[3 * i + 2] += (0.19 - cl[3 * i + 2]) * m; }     // paint scraped off
        if (d2 < R2) {
          const w = 1 - d2 / R2;
          let h = depth * w * w * f * (0.68 + 0.4 * crumple(x + ph, y, z - ph));
          if (s.dsp[i] + h > MAX_DISP) h = Math.max(0, MAX_DISP - s.dsp[i]);
          if (h > 0) {
            s.dsp[i] += h;
            p[3 * i] -= ox * h; p[3 * i + 1] -= oy * h; p[3 * i + 2] -= oz * h;
            s.touched[i] = 1;
          }
        }
        s.touched[i] = 1;
      }
      pos.needsUpdate = true; col.needsUpdate = true;
    }
  }

  // ------------------------------------------------------------ broken parts
  zones(list) {
    const z = this.zone;
    z.fl = z.fr = z.rl = z.rr = z.glass = 0;
    for (const [bx, by, bz, sev] of list) {
      const l = by > -0.15 ? (by < 0.15 ? 0.5 : 1) : 0, r = by < 0.15 ? (by > -0.15 ? 0.5 : 1) : 0;
      if (bx > 0.8) { z.fl += sev * l; z.fr += sev * r; }
      else if (bx < -0.8) { z.rl += sev * l; z.rr += sev * r; }
      if (bz > 0.25) z.glass += sev;
    }
  }

  // a dead light: that side of the lamp mesh is drawn with a dark material instead (rebuild() moves the triangles over)
  killLight(s, side) {         // side +1 = left (y > 0), -1 = right
    if (!s.deadMat) {
      s.deadMat = new THREE.MeshStandardMaterial({ color: this.milky ? (s.name === "headlight" ? 0x9aa2a8 : 0x6a2a2a) : (s.name === "headlight" ? 0x3a3f44 : 0x2a1010), roughness: this.milky ? 0.9 : 0.55, metalness: 0.2, vertexColors: true });
      patchLamp(s.deadMat);               // a styled lamp's housing / bezel vertex colours must decode on the dead lens too (kitfx.js)
      if (this.m.fadeAdd) this.m.fadeAdd(s.deadMat);
    }
    s.deadSide[side > 0 ? 1 : 0] = 1;
    this.lampDirty = true;              // evaluate() rebuilds once for all of them
  }

  evaluate(c) {
    const z = this.zone, st = this.state;
    const front = this.shell.find((s) => s.name === "headlight"), rear = this.shell.find((s) => s.name === "brakelight");
    if (front) {
      if (z.fl > 0.08 && !st.hl[0]) { st.hl[0] = true; this.killLight(front, 1); }
      if (z.fr > 0.08 && !st.hl[1]) { st.hl[1] = true; this.killLight(front, -1); }
    }
    if (rear) {
      if (z.rl > 0.08 && !st.bl[0]) { st.bl[0] = true; this.killLight(rear, 1); }
      if (z.rr > 0.08 && !st.bl[1]) { st.bl[1] = true; this.killLight(rear, -1); }
    }
    if (this.lampDirty) { this.lampDirty = false; this.rebuildAll(); }
    const names = ["fl", "fr", "rl", "rr"];
    for (let k = 0; k < 4; k++) {
      if (z[names[k]] > 0.3 && !st.hang[k]) { st.hang[k] = true; this.addHang(k); }
    }
    const glassHit = z.glass > 0.12 || this.applied.reduce((a, d) => a + d[3], 0) > 0.55;
    if (this.glassMat && glassHit !== st.glass) {
      st.glass = glassHit;
      this.glassMat.color.copy(this.glassCol); if (glassHit) this.glassMat.color.multiplyScalar(0.28);
    }
  }

  addHang(k) {
    const front = k < 2, side = k % 2 === 0 ? 1 : -1;
    const rs = this.seed, g = new THREE.BoxGeometry(0.1 + 0.08 * hrand(rs, 80 + k), 0.35 + 0.35 * hrand(rs, 84 + k), 0.12 + 0.06 * hrand(rs, 88 + k));
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.7, metalness: 0.1 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.userData = { base: new THREE.Vector3(front ? 1.95 : -1.95, side * 0.5, -0.3), side, front };
    mesh.position.copy(mesh.userData.base);
    const v0 = hrand(rs, 92 + k);
    mesh.rotation.set(side * (front ? 0.4 : -0.4) * (0.5 + v0 * 1.5), (front ? 0.3 : -0.3) * (0.4 + 1.4 * hrand(rs, 96 + k)), side * (0.05 + 0.5 * hrand(rs, 100 + k)));    // dangling from one corner, or dragging
    mesh.visible = this.pst[front ? BF : BR] === 0;
    this.body.add(mesh);
    this.hang.push(mesh);
  }

  sway(c) {
    const sp = Math.min(1, (c.v || 0) / 25);
    for (const mesh of this.hang) {
      const u = mesh.userData;
      mesh.rotation.y = (u.front ? 0.3 : -0.3) + Math.sin(this.t * 9 + u.side) * 0.05 * sp;
      mesh.position.z = u.base.z - 0.02 - Math.abs(Math.sin(this.t * 11 + u.side)) * 0.025 * sp;
    }
  }

  // ------------------------------------------------------------ body panels
  /** centre of a panel in the car frame (the tumble pivot), from the classified triangles */
  C(p) {
    if (!panelCen.c) panelCen.c = Array.from({ length: NP }, (_, k) => {
      const n = panelCen.n[k] || 1;
      return new THREE.Vector3(panelCen.sum[3 * k] / n, panelCen.sum[3 * k + 1] / n, panelCen.sum[3 * k + 2] / n);
    });
    return panelCen.c[p];
  }

  pivot(p) {
    let g = this.piv[p];
    if (!g) { g = this.piv[p] = new THREE.Group(); g.name = "panel_" + PANEL[p]; g.position.copy(this.C(p)); this.body.add(g); }
    return g;
  }

  /** a loose panel's paint is drawn double-sided (its underside shows when it lifts), with the car's own paint material otherwise */
  pieceMaterial(s) {
    if (!s.pmat) {
      const src = s.mesh.material, m = src.clone();
      m.onBeforeCompile = src.onBeforeCompile; m.customProgramCacheKey = src.customProgramCacheKey;      // (clone() copies neither)
      m.color = src.color; m.side = THREE.DoubleSide;
      if (this.m.fadeAdd) this.m.fadeAdd(m, src);
      s.pmat = m;
    }
    return s.pmat;
  }

  /** the mesh (sharing the shell's vertices, so dents follow) that draws one owner's triangles of one shell mesh:
   *  owner 0 = the car body itself (s.mesh), owner p > 0 = the loose panel p; dead = the dark lens of a killed light */
  target(s, own, dead) {
    const key = own * 2 + (dead ? 1 : 0);
    let tg = s.tg[key];
    if (tg) return tg;
    if (own === 0 && !dead) {
      const a = s.g.index;
      tg = { mesh: s.mesh, back: null, g: s.g, ix: a.array, attr: a, n: 0 };
    } else {
      const ix = new s.index.constructor(own === 0 ? s.index.length : s.pc[own] * 3), attr = new THREE.BufferAttribute(ix, 1);
      attr.setUsage(THREE.DynamicDrawUsage);
      const g = new THREE.BufferGeometry();
      for (const k of ["position", "normal", "color"]) g.setAttribute(k, s.g.attributes[k]);
      for (const k of ["aRest", "aRestN"]) if (s.g.attributes[k]) g.setAttribute(k, s.g.attributes[k]);      // livery_fx.js: decals follow loose panels
      g.setIndex(attr);
      const mesh = new THREE.Mesh(g, dead ? s.deadMat : (s.name === "paint" || s.name === "trim") && own > 0 ? this.pieceMaterial(s) : s.mesh.material);
      mesh.castShadow = !dead && s.name === "paint"; mesh.receiveShadow = false; mesh.frustumCulled = own === 0;
      const back = null;
      if (own === 0) s.mesh.parent.add(mesh);
      else {
        const pv = this.pivot(own);
        mesh.position.copy(this.C(own)).negate(); pv.add(mesh);
      }
      tg = { mesh, back, g, ix, attr, n: 0 };
    }
    s.tg[key] = tg; s.tl.push(tg);
    return tg;
  }

  /** deal every triangle of one shell mesh out to the body mesh, a loose panel's piece, or nothing (the panel is gone) */
  rebuild(s) {
    const pst = this.pst, tp = s.tp, tp2 = s.tp2, ts = s.ts, full = s.index, ds = s.deadSide;
    const lamp = s.name === "headlight" || s.name === "brakelight";
    this.target(s, 0, false);
    for (const tg of s.tl) tg.n = 0;
    for (let t = 0, nt = tp.length; t < nt; t++) {
      const p1 = tp[t], p2 = tp2[t], a = pst[p1];
      if (a === 2 || (p2 && pst[p2] === 2)) continue;
      const tg = this.target(s, a === 1 || a === 3 ? p1 : 0, lamp && ds[ts[t]] === 1);
      const k = tg.n, i = 3 * t;
      tg.ix[k] = full[i]; tg.ix[k + 1] = full[i + 1]; tg.ix[k + 2] = full[i + 2]; tg.n = k + 3;
    }
    for (const tg of s.tl) {
      tg.attr.needsUpdate = true; tg.g.setDrawRange(0, tg.n);
      const vis = tg.n > 0; tg.mesh.visible = vis; if (tg.back) tg.back.visible = vis;
    }
  }

  rebuildAll() {
    for (const s of this.shell) this.rebuild(s);
    const pst = this.pst;
    this.active = false;
    for (let p = 1; p < NP; p++) {
      if (pst[p] === 0 && this.piv[p]) this.piv[p].visible = false; else if (this.piv[p]) this.piv[p].visible = true;
      if (pst[p] !== 0) this.active = true;
    }
    this.hoodOpen = pst[HOOD] !== 0;
    this.syncReveals();
    for (const h of this.hang) h.visible = pst[h.userData.front ? BF : BR] === 0;
    if (this.num) this.num.visible = pst[ROOF] === 0 && this.cr < 0.05;
  }

  /** the engine bay (hood loose / gone) and the groups of car_bay.js behind the panels that are loose / gone */
  syncReveals() {
    const pst = this.pst;
    let any = this.hoodOpen || pst[BF] !== 0;
    for (const p of REVEAL) if (pst[p] !== 0) any = true;
    if (this.hoodOpen && !this.bay) {
      if (!bayGeo) { const b = buildBay(); bayGeo = new THREE.BufferGeometry(); bayGeo.setAttribute("position", new THREE.BufferAttribute(b.pos, 3)); bayGeo.setAttribute("normal", new THREE.BufferAttribute(b.nor, 3)); bayGeo.setAttribute("color", new THREE.BufferAttribute(b.col, 3)); bayGeo.setIndex(new THREE.BufferAttribute(b.idx, 1)); }
      this.bayMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.4, side: THREE.DoubleSide, emissive: 0x1e2024 });
      if (this.m.fadeAdd) this.m.fadeAdd(this.bayMat);
      this.bay = new THREE.Mesh(bayGeo, this.bayMat); this.bay.castShadow = false; this.bay.receiveShadow = false;
      this.body.add(this.bay);
    }
    if (this.bay) this.bay.visible = this.hoodOpen;
    if (any && !this.rev) {
      if (!revGeo) { const b = buildReveals(); revGeo = { pos: new THREE.BufferAttribute(b.pos, 3), nor: new THREE.BufferAttribute(b.nor, 3), col: new THREE.BufferAttribute(b.col, 3), idx: b.idx, groups: b.groups }; }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", revGeo.pos); g.setAttribute("normal", revGeo.nor); g.setAttribute("color", revGeo.col);
      const attr = new THREE.BufferAttribute(new Uint16Array(revGeo.idx.length), 1);
      g.setIndex(attr);
      this.revMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.45, side: THREE.DoubleSide, emissive: 0x1e2024 });
      if (this.m.fadeAdd) this.m.fadeAdd(this.revMat);
      const mesh = new THREE.Mesh(g, this.revMat); mesh.castShadow = false; mesh.receiveShadow = false;
      this.body.add(mesh);
      this.rev = { mesh, g, attr };
    }
    if (!this.rev) return;
    const R = this.rev, G = revGeo.groups, dst = R.attr.array;
    let n = 0;
    const add = (name) => { const [a, c] = G[name]; dst.set(revGeo.idx.subarray(a, a + c), n); n += c; };
    if (this.hoodOpen || pst[BF] !== 0) add("radiator");
    for (const p of REVEAL) if (pst[p] !== 0) add(PANEL[p]);
    R.attr.needsUpdate = true; R.g.setDrawRange(0, n); R.mesh.visible = n > 0;
  }

  /** the loose pose of panel p, u = looseness 0..1, fl = flap -1..1 (already scaled by speed), sd = this car's random side.
   *  Leaves the hinge in _h, Euler angles in _rx/_ry/_rz and a translation in _off. */
  loosePose(p, u, fl, sd) {
    _off.set(0, 0, 0); _rx = _ry = _rz = 0;
    switch (p) {
      case HOOD: { const a = smooth(0.8, 1, 0.1 + 0.9 * u); _h.set(0.97, 0, 0.36); _ry = -(0.17 * a + 0.012 * fl * a); _rx = 0.03 * a * sd; _off.set(0, 0, 0); break; }    // ajar, not open: the gap shows the bay
      case BF: _h.set(1.8, sd * 0.75, -0.1); _rz = sd * 0.3 * u; _rx = sd * (0.04 + 0.3 * u) + 0.04 * fl; _off.set(0.03 * u, 0, 0); break;
      case BR: _h.set(-1.85, sd * 0.75, -0.1); _rz = -sd * 0.3 * u; _rx = sd * (0.04 + 0.3 * u) + 0.04 * fl; _off.set(-0.03 * u, 0, 0); break;
      case DL: case DR: { const s = p === DL ? 1 : -1; _h.set(0.8, s * 0.98, 0.1); _rz = -s * (0.05 + 0.45 * u + 0.06 * fl); _rx = s * 0.02 * u; break; }
      case FLD: case FRD: { const s = p === FLD ? 1 : -1; _h.set(0.9, s * 0.95, 0.0); _rz = s * (0.03 + 0.28 * u); _rx = -s * 0.16 * u; _ry = 0.05 * fl; break; }
      case QL: case QR: { const s = p === QL ? 1 : -1; _h.set(-0.98, s * 0.95, 0.0); _rz = -s * (0.03 + 0.28 * u); _rx = -s * 0.14 * u; _ry = 0.05 * fl; break; }
      case TRK: _h.set(-1.5, 0, 0.45); _ry = 0.04 + 0.65 * u + 0.1 * fl; break;
      case ROOF: _h.set(-1.4, 0, 0.7); _ry = -(0.05 + 0.35 * u + 0.06 * fl); _rx = 0.12 * u * sd; break;
      case GLS: _h.set(0.35, 0, 0.75); _ry = -(0.02 + 0.12 * u) - 0.03 * fl; _off.z = -0.02 * u; break;
      case WING: _h.set(-1.75, 0, 0.45); _rx = sd * (0.06 + 0.35 * u) + 0.06 * fl; _rz = sd * 0.25 * u; break;
    }
  }

  applyLoose(p, sp) {
    const v = this.val[p], u = Math.min(1, Math.max(0, ((v - 0.1) / 0.9) * this.pamp[p]));
    const fl = Math.sin(this.t * 13 + p * 1.7) * sp * smooth(0.5, 0.75, v) + Math.sin(this.t * 23 + p) * 0.4 * sp * smooth(0.5, 0.75, v);
    this.loosePose(p, u, fl, this.psd[p]);
    const pv = this.pivot(p);
    _q.setFromEuler(_e.set(_rx, _ry, _rz, "ZYX"));
    pv.position.copy(this.C(p)).sub(_h).applyQuaternion(_q).add(_h).add(_off);
    pv.quaternion.copy(_q);
  }

  /** the panel tears off: remember its pose, give it a velocity (the car's speed, a kick sideways and up) and a spin */
  startFlight(p, c) {
    const F = this.fl[p] || (this.fl[p] = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), t: 0, gz: 0 });
    const g = this.m.group, pv = this.pivot(p);
    F.pos.copy(pv.position).applyQuaternion(g.quaternion).add(g.position);
    F.q.copy(g.quaternion).multiply(pv.quaternion);
    const sgn = p === DL || p === FLD || p === QL ? 1 : p === DR || p === FRD || p === QR ? -1 : this.side;
    F.vel.set(1, 0, 0).applyQuaternion(g.quaternion).multiplyScalar((c.v || 0) * 0.85);
    _a.set(0, sgn * (2.5 + Math.random() * 2.5), 2.2 + Math.random() * 2.5).applyQuaternion(g.quaternion);
    F.vel.add(_a);
    F.w.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, sgn * (3 + Math.random() * 5));
    F.t = 0; F.gz = g.position.z - 0.55;
    pv.scale.setScalar(1);
  }

  endFlight(p) { const pv = this.piv[p]; if (pv) { pv.scale.setScalar(1); pv.position.copy(this.C(p)); pv.quaternion.set(0, 0, 0, 1); } if (this.fl[p]) this.fl[p].t = 0; }

  stepFlight(p, dt) {
    const F = this.fl[p], g = this.m.group, pv = this.piv[p];
    F.t += dt;
    // (the flight is in world coordinates: if the car is moved somewhere else meanwhile, a tow or a new stage, it is over)
    if (F.t >= FLIGHT || this.jumped) { this.pst[p] = 2; pv.scale.setScalar(1); return true; }
    F.vel.z -= 9.8 * dt;
    const k = Math.exp(-0.9 * dt); F.vel.x *= k; F.vel.y *= k;
    F.pos.addScaledVector(F.vel, dt);
    if (F.pos.z < F.gz + 0.05) { F.pos.z = F.gz + 0.05; F.vel.z = -F.vel.z * 0.25; F.vel.x *= 0.7; F.vel.y *= 0.7; F.w.multiplyScalar(0.8); }
    _dq.set(F.w.x * dt * 0.5, F.w.y * dt * 0.5, F.w.z * dt * 0.5, 0).multiply(F.q);
    F.q.set(F.q.x + _dq.x, F.q.y + _dq.y, F.q.z + _dq.z, F.q.w + _dq.w).normalize();
    _iq.copy(g.quaternion).invert();
    pv.position.copy(F.pos).sub(g.position).applyQuaternion(_iq);
    pv.quaternion.copy(_iq).multiply(F.q);
    const sc = Math.min(1, (FLIGHT - F.t) / 0.25);
    pv.scale.setScalar(Math.max(0.01, sc));
    return false;
  }

  /** each frame while c.parts says anything (or panels are off): move panel states, poses, flights, the bay's soot */
  updateParts(c, dt) {
    const P = c.parts || null;
    let any = this.eng > 0, changed = false;
    for (let p = 1; p < NP; p++) {
      let v = P ? P[PANEL[p]] : 0;
      if (!(v > 0)) v = 0; else if (v > 1) v = 1;
      this.tgt[p] = v; if (v > 0) any = true;
    }
    this.anyParts = any;
    const gp = this.m.group.position, lp = this.lastPos || (this.lastPos = gp.clone());
    this.jumped = lp.distanceToSquared(gp) > 36;
    lp.copy(gp);
    if (!any && !this.active) { this.primed = true; this.soot = 0; return; }
    if (!this.cloned) this.clone();
    this.t += dt;
    const sp = Math.min(1, (c.v || 0) / 25), ease = Math.min(1, dt * 5);
    for (let p = 1; p < NP; p++) {
      const v = this.tgt[p], want = p === HOOD ? (v >= HOOD_AJAR ? 1 : 0) : this.tot && v < PART_GONE && STAY_T.has(p) ? 0 : v >= PART_GONE ? 2 : v >= PART_LOOSE ? 1 : 0;     // the hood never goes: ajar at most
      let st = this.pst[p];
      if (want === 2) {
        if (st === 0 || st === 1) {
          if (this.primed) { this.startFlight(p, c); st = 3; } else st = 2;     // a page loaded mid-race: just the missing panel
          this.pst[p] = st; changed = true;
        }
      } else if (st !== want) {
        if (st >= 2) this.endFlight(p);
        this.pst[p] = st = want; changed = true;
        if (want === 0) { this.val[p] = 0; this.endFlight(p); }
      }
      if (st === 1) { this.val[p] += (v - this.val[p]) * ease; this.applyLoose(p, sp); }
      else if (st === 3) { if (this.stepFlight(p, dt)) changed = true; }
    }
    this.primed = true;
    this.crumpleHood(dt);
    if (changed) this.rebuildAll();
    if (this.bayMat) {                                    // soot on the engine bay as the engine part gets worse
      this.soot += (smooth(0.25, 0.9, this.eng) - this.soot) * Math.min(1, dt * 1.5);
      this.bayMat.color.setScalar(1 - 0.82 * this.soot);
    }
  }

  /** the hood's crumple: dented, buckled, folded up and pushed back as its value rises (see the header). The offsets are added to
   *  whatever the dents already did to the same vertices, and only this hood's vertices (vertData) are touched. */
  crumpleHood(dt) {
    const tg = this.tgt[HOOD];
    this.hv = this.primed ? this.hv + (tg - this.hv) * Math.min(1, dt * 4) : tg;
    if (Math.abs(this.hv - tg) < 0.004) this.hv = tg;
    if (!this.cloned || Math.abs(this.hv - this.hvApplied) < 0.002 && !(this.hv === 0 && this.hvApplied !== 0)) return;
    const h = this.hv, a = smooth(0, 0.35, h), b = smooth(0.3, 0.7, h), c = smooth(0.65, 1, h), sk = this.side;
    for (const s of this.shell) {
      const d = s.hd, n = d.idx.length;
      if (!n) continue;
      if (!s.cr) s.cr = new Float32Array(n * 3);
      const p = s.g.attributes.position.array, cr = s.cr;
      for (let k = 0; k < n; k++) {
        const w = d.w[k], u = d.u[k], sv = d.s[k], nz = d.nz[k];
        const g1 = Math.exp(-(((u - 0.45) / 0.2) ** 2)), g2 = Math.exp(-(((u - 0.8) / 0.15) ** 2)), g3 = Math.exp(-(((u - 0.72) / 0.12) ** 2));
        const t = Math.max(0, 1 - Math.abs(u - 0.38) / 0.38);
        const dz = (-0.035 * a * (0.5 + 0.5 * nz) + 0.09 * b * g1 - 0.04 * b * g2
          + c * (0.2 * Math.pow(t, 1.3) * (1 + 0.25 * sv * sk) - 0.07 * g3 + 0.09 * u * u + 0.04 * nz)) * w;
        const dx = -(0.06 * b * u + 0.28 * c * smooth(0.1, 1, u)) * w;
        const dy = -0.05 * c * sv * w;
        const i = d.idx[k], j = 3 * k;
        p[3 * i] += dx - cr[j]; p[3 * i + 1] += dy - cr[j + 1]; p[3 * i + 2] += dz - cr[j + 2];
        cr[j] = dx; cr[j + 1] = dy; cr[j + 2] = dz;
        s.touched[i] = 1;
      }
      s.g.attributes.position.needsUpdate = true;
      this.renormal(s);
    }
    this.hvApplied = h;
  }

  paneGone(k) {
    const ps = this.pst;
    return ps[PANE_OWN[k]] === 2;          // (3 = tumbling away: still drawn, and its cracks go with it)
  }

  /** glass: chip -> spiderweb -> heavy web per pane as a decal quad (shared textures and geometry); what shows where: the windscreen from
   *  parts.glass, a side window from its door (or the glass), the rear window from the trunk. A pane that is gone (its panel fell) has none. */
  updateGlass(P, c) {
    const g = P.glass || 0, vals = this.gv || (this.gv = [0, 0, 0, 0]);
    vals[0] = g; vals[1] = Math.max(P.door_l || 0, 0.6 * g); vals[2] = Math.max(P.door_r || 0, 0.6 * g); vals[3] = Math.max(P.trunk || 0, 0.6 * g);
    for (let k = 0; k < 4; k++) {
      let st = vals[k] >= 0.55 ? 3 : vals[k] >= 0.3 ? 2 : vals[k] >= 0.12 ? 1 : 0;
      if (this.paneGone(k) || this.cr > 0.05) st = 0;
      if (st === this.dstage[k]) continue;
      this.dstage[k] = st;
      let m = this.decal[k];
      if (st === 0) { if (m) m.visible = false; continue; }
      const mats = crackMaterials();
      if (!m) { m = this.decal[k] = new THREE.Mesh(decalGeo, mats.web); m.renderOrder = 3; m.frustumCulled = false; this.body.add(m); }
      const pn = PANES[k], s = this.seed, big = st === 3;
      // the hit: the nearest recorded dent to the pane if there is one, otherwise a seeded spot
      let ox = (hrand(s, 110 + k) - 0.5) * 0.5 * pn.w, oy = (hrand(s, 114 + k) - 0.5) * 0.4 * pn.h;
      const dl = c.dents;
      if (dl && dl.length) { let best = 1e9; for (let i = 0; i < dl.length; i++) { const d = dl[i], dd = (d[0] - pn.c[0]) ** 2 + (d[1] - pn.c[1]) ** 2 + (d[2] - pn.c[2]) ** 2; if (dd < best) { best = dd; ox = Math.max(-0.25 * pn.w, Math.min(0.25 * pn.w, k === 0 ? d[1] : d[0] - pn.c[0])); } } }
      _a.set(pn.n[0], pn.n[1], pn.n[2]).normalize();
      // the pane's own axes: across it (x along the car for the side windows, y for the windscreen and the rear), up it, and the normal
      _h.set(k === 0 || k === 3 ? 0 : 1, k === 0 || k === 3 ? 1 : 0, 0); _h.addScaledVector(_a, -_h.dot(_a)).normalize();
      _by.crossVectors(_a, _h);
      _q.setFromRotationMatrix(_m4.makeBasis(_h, _by, _a));
      const sz = big ? 0.7 + 0.2 * hrand(s, 122 + k) : 0.3 + 0.1 * hrand(s, 122 + k);
      m.material = st === 1 ? mats.chip : mats.web;
      m.scale.set(pn.w * sz * (k === 1 || k === 2 ? 0.55 : 0.85) * (hrand(s, 126 + k) < 0.5 ? 1 : -1), pn.h * sz * 1.05 * (hrand(s, 130 + k) < 0.5 ? 1 : -1), 1);
      m.position.set(pn.c[0] + pn.n[0] * 0.015, pn.c[1] + pn.n[1] * 0.015, pn.c[2] + pn.n[2] * 0.015);
      m.position.addScaledVector(_h, ox).addScaledVector(_by, oy);
      m.quaternion.copy(_q); m.visible = true;
      (m.userData.bp || (m.userData.bp = new THREE.Vector3())).copy(m.position);     // its place in the car frame
      m.userData.on = null;                                                             // (re-placed below)
    }
    // a crack rides on its pane: while the panel that carries the pane (the glass, a door, the hatch) hangs loose, swings or tumbles
    // away, the decal is a child of that panel's pivot group (whose rest is the panel centre, unrotated), so it moves with the glass
    for (let k = 0; k < 4; k++) {
      const m = this.decal[k];
      if (!m || !m.visible) continue;
      const o = PANE_OWN[k], pv = this.pst[o] !== 0 ? this.piv[o] : null, want = pv || this.body;
      if (m.userData.on === want) continue;
      want.add(m);
      m.position.copy(m.userData.bp);
      if (pv) m.position.sub(this.C(o));
      m.userData.on = want;
    }
  }

  /** a totalled car (c.totalled, c.crush): ease towards the server's crush, then crush the shell / the boxes, splay the wheels, put the
   *  lights out. Costs nothing for a car that is not totalled (update() does not call it). */
  updateWreck(c, dt) {
    const tg = this.tot ? (c.crush != null ? Math.min(1, Math.max(0, c.crush)) : 1) : 0;
    this.cr = this.wprimed ? this.cr + (tg - this.cr) * Math.min(1, dt * 5) : tg;
    this.wprimed = true;
    if (Math.abs(this.cr - tg) < 0.004) this.cr = tg;
    const cr = this.cr;
    if (this.model) {
      if (!this.cloned) this.clone();
      this.applyWreck(cr, dt);
      if (cr > 0.25 && !this.lightsOut) {
        this.lightsOut = true;
        const f = this.shell.find((s) => s.name === "headlight"), r = this.shell.find((s) => s.name === "brakelight");
        for (const sd of [1, -1]) { if (f) this.killLight(f, sd); if (r) this.killLight(r, sd); }
        this.rebuildAll();
      }
      const sc = 1 - 0.2 * cr;
      for (const o of [this.bay, this.rev && this.rev.mesh]) if (o) o.scale.set(1 - 0.08 * cr, 1, sc);
    } else this.wreckBox(cr);
    this.wheelsWreck(cr);
    if (this.num) this.num.visible = this.pst[ROOF] === 0 && cr < 0.05;
  }

  /** the GLB shell: vertex = original + dents + crumple + cr * (D + sk * T), the paint darkened by cr * K */
  applyWreck(cr, dt) {
    const dc = cr - this.crApplied;
    if (Math.abs(dc) < 0.002 && !(cr === 0 && this.crApplied !== 0)) return;
    const sk = this.side, last = Math.abs(cr - this.crApplied) < 0.01, A0 = this.amp[0], A1 = this.amp[1], A2 = this.amp[2];
    this.rnT += dt;
    for (const s of this.shell) {
      const w = wreckData(s.og, s.orig), p = s.g.attributes.position.array, cl = s.g.attributes.color.array, D = w.D, T = w.T, K = w.K, t = s.touched;
      for (let i = 0, n = K.length; i < n; i++) {
        const j = 3 * i;
        p[j] += dc * (D[j] * A0 + sk * T[j]); p[j + 1] += dc * (D[j + 1] * A1 + sk * T[j + 1]); p[j + 2] += dc * (D[j + 2] * A2 + sk * T[j + 2]);
        const a = K[i], f = (1 - 0.9 * a * cr) / (1 - 0.9 * a * this.crApplied), g = (1 - 0.94 * a * cr) / (1 - 0.94 * a * this.crApplied), b = (1 - 0.97 * a * cr) / (1 - 0.97 * a * this.crApplied);
        cl[j] *= f; cl[j + 1] *= g; cl[j + 2] *= b;
        t[i] = 1;
      }
      s.g.attributes.position.needsUpdate = true; s.g.attributes.color.needsUpdate = true;
      if (this.rnT > 0.1 || last) this.renormal(s);
    }
    if (this.rnT > 0.1 || last) this.rnT = 0;
    this.crApplied = cr;
  }

  /** the box car: its boxes are tipped, shortened, shoved down and darkened by cr */
  wreckBox(cr) {
    const g = this.m.group;
    if (!this.fb) {
      const ch = g.children.filter((o) => o.isMesh && !this.m.wheels.includes(o));
      if (ch.length < 14) { this.fb = []; return; }
      this.fb = ch.slice(0, 14).map((o) => ({ o, p: o.position.clone(), r: o.rotation.clone(), s: o.scale.clone() }));
      this.fbCol = [ch[0].material.color.clone(), ch[1].material.color.clone()];
    }
    const F = this.fb, sk = this.side;
    if (F.length < 14 || Math.abs(cr - this.crApplied) < 0.002 && !(cr === 0 && this.crApplied !== 0)) return;
    this.crApplied = cr;
    const set = (k, px, py, pz, rx, ry, rz, sx, sy, sz) => {
      const f = F[k], o = f.o;
      o.position.set(f.p.x + px, f.p.y + py, f.p.z + pz); o.rotation.set(f.r.x + rx, f.r.y + ry, f.r.z + rz); o.scale.set(f.s.x * (1 - sx), f.s.y * (1 - sy), f.s.z * (1 - sz));
    };
    const c = cr;
    set(0, -0.05 * c, 0, -0.06 * c, sk * 0.12 * c, 0.05 * c, sk * 0.06 * c, 0.1 * c, 0, 0.18 * c);              // body
    set(1, 0, 0, -0.2 * c, sk * 0.1 * c, 0.12 * c, 0, 0.15 * c, 0, 0.55 * c);                                  // cabin
    set(2, 0, 0, -0.36 * c, sk * 0.3 * c, 0.14 * c, 0, 0.1 * c, 0, 0);                                         // roof
    set(3, -0.3 * c, 0, 0.06 * c, sk * 0.08 * c, -0.38 * c, 0, 0.25 * c, 0, 0);                                // bonnet
    set(5, 0, 0, -0.15 * c, sk * 0.7 * c, 0, sk * 0.4 * c, 0, 0, 0);                                           // wing
    for (const k of [6, 7]) set(k, 0, 0, -0.1 * c, sk * 0.5 * c, 0, 0, 0, 0, 0);
    set(8, -0.28 * c, sk * 0.15 * c, 0, 0, 0.2 * c, sk * 0.45 * c, 0, 0, 0);                                   // bumper
    F[4].o.visible = cr < 0.2;
    for (const k of [9, 10, 11, 12, 13]) F[k].o.visible = cr < 0.4;                                             // lamps smashed
    for (let k = 0; k < 2; k++) F[k].o.material.color.copy(this.fbCol[k]).multiplyScalar(1 - 0.85 * c);       // scorched
  }

  /** wheels (after the world has posed them this frame): cambered and toed out as the axles bend; two of them torn off to a bent stub */
  wheelsWreck(cr) {
    const W = this.m.wheels, sk = this.side;
    if (!W) return;
    if (cr === 0 && !this.wheelsDirty) return;
    this.wheelsDirty = cr > 0;
    for (let k = 0; k < W.length && k < 4; k++) {
      const w = W[k], torn = cr > 0.55 && this.torn[k], spin = w.children[0];
      if (!w.userData.stub) {
        const st = new THREE.Mesh(stubGeo, stubMat);
        st.position.y = Math.sign(w.position.y) * 0.1; st.rotation.z = Math.sign(w.position.y) * 0.45; st.visible = false; w.add(st); w.userData.stub = st;
      }
      w.rotation.x = CAMBER[k] * sk * cr;
      w.rotation.z += TOE[k] * sk * cr;
      w.position.z -= 0.04 * cr;
      if (spin) spin.visible = !torn;
      if (w.userData.cal) w.userData.cal.visible = !torn;
      w.userData.stub.visible = torn;
    }
  }

  /** debug view: every panel in its own flat colour (shell hidden); dam.debugPanels(false) puts the car back */
  debugPanels(on) {
    if (!this.model) return;
    if (!this.cloned) this.clone();
    if (on && !this.dbg) {
      const COL = [0x787878, 0xff5050, 0x50ff50, 0x3c78ff, 0xffff3c, 0xffa01e, 0x00ffff, 0xff00ff, 0xa0ffa0, 0xff96c8, 0x9664ff, 0xffffff, 0x3c3cc8, 0xc87840];
      this.dbg = new THREE.Group();
      for (const s of this.shell) for (let p = 0; p < NP; p++) {
        const list = [];
        for (let t = 0; t < s.tp.length; t++) if (s.tp[t] === p) list.push(s.index[3 * t], s.index[3 * t + 1], s.index[3 * t + 2]);
        if (!list.length) continue;
        const g = new THREE.BufferGeometry();
        for (const k of ["position", "normal", "color"]) g.setAttribute(k, s.g.attributes[k]);
        g.setIndex(new THREE.BufferAttribute(new s.index.constructor(list), 1));
        const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: COL[p], roughness: 0.6, metalness: 0, side: THREE.DoubleSide, flatShading: true }));
        mesh.frustumCulled = false; this.dbg.add(mesh);
      }
      this.body.add(this.dbg);
    }
    if (this.dbg) this.dbg.visible = on;
    for (const s of this.shell) for (const tg of s.tl) if (tg.n > 0 || !on) tg.mesh.visible = !on && tg.n > 0;
    for (const s of this.shell) if (!s.tl.length) s.mesh.visible = !on;
    for (const pv of this.piv) if (pv) pv.visible = !on;
  }

  // ------------------------------------------------------------ sync with the list
  sync(list) {
    if (!list.length) { if (this.applied.length) this.restore(); return; }
    let ok = list.length >= this.applied.length;
    for (let i = 0; ok && i < this.applied.length; i++) {
      const a = this.applied[i], b = list[i];
      if (Math.abs(a[0] - b[0]) > 0.011 || Math.abs(a[1] - b[1]) > 0.011 || Math.abs(a[2] - b[2]) > 0.011 || b[3] < a[3] - 1e-6) ok = false;
    }
    if (!ok) this.restore();
    for (let i = 0; i < list.length; i++) {
      const b = list[i], a = this.applied[i];
      if (!a) this.stamp(b[0], b[1], b[2], b[3]);
      else if (b[3] > a[3] + 1e-6) this.stamp(b[0], b[1], b[2], b[3] - a[3]);
    }
    this.applied = list.map((d) => d.slice());
    for (const s of this.shell) this.renormal(s);
    this.zones(list);
    this.evaluate();
  }

  restore() {
    for (const s of this.shell) {
      s.g.attributes.position.array.set(s.orig); s.g.attributes.position.needsUpdate = true;
      s.g.attributes.normal.array.set(s.onorm); s.g.attributes.normal.needsUpdate = true;
      s.g.attributes.color.array.set(s.ocol); s.g.attributes.color.needsUpdate = true;
      s.dsp.fill(0); s.touched.fill(0); if (s.cr) s.cr.fill(0);
      s.deadSide[0] = s.deadSide[1] = 0;
    }
    for (const h of this.hang) { h.parent?.remove(h); h.geometry.dispose(); h.material.dispose(); }
    this.hang = [];
    if (this.glassMat) this.glassMat.color.copy(this.glassCol);
    this.state = { hl: [false, false], bl: [false, false], hang: [false, false, false, false], glass: false };
    this.applied = [];
    this.crApplied = 0; this.lightsOut = false;     // (the wreck too: updateWreck puts it back)
    this.hvApplied = 0;                    // (the hood's crumple went with the positions: updateParts puts it back)
    this.zone = { fl: 0, fr: 0, rl: 0, rr: 0, glass: 0 };
    // repaired: the panels come back too (unless the server still reports parts as broken: then c.parts is the truth)
    if (!this.anyParts) { this.pst.fill(0); this.val.fill(0); for (let p = 1; p < NP; p++) this.endFlight(p); }
    if (this.cloned) this.rebuildAll();
  }

  /** the car is leaving the scene: free what was made for it here (not the model's shared geometry, the bay or the reveals) */
  dispose() {
    for (const s of this.shell) {
      for (const tg of s.tl) if (tg.g !== s.g) tg.g.dispose();
      s.g.dispose();                       // this car's own copy of the shell (clone())
      s.pmat?.dispose(); s.deadMat?.dispose();
    }
    this.bayMat?.dispose(); this.revMat?.dispose(); this.rev?.g.dispose();
    for (const h of this.hang) { h.geometry.dispose(); h.material.dispose(); }
    if (this.smoke) { this.smoke.geometry.dispose(); this.smoke.material.dispose(); }
    if (this.dbg) this.dbg.traverse((o) => { o.geometry?.dispose(); o.material?.dispose?.(); });
  }

  // ------------------------------------------------------------ steam / smoke from the engine bay
  tickSmoke(c, dt) {
    const dmg = c.dmg || 0;
    let rate = dmg > 0.7 ? 10 + 40 * Math.min(1, (dmg - 0.7) / 0.4) : 0;
    const eng = this.eng;                                  // c.parts.engine: smoke from a hurt engine even when the car's total damage is low
    if (eng > 0.4) rate = Math.max(rate, 8 + 50 * Math.min(1, (eng - 0.4) / 0.5));
    if (this.cr > 0.2) rate = Math.max(rate, 30 + 25 * this.cr);                  // a totalled car smoulders
    if (!this.smoke) {
      if (rate <= 0) return;
      const N = 36, geo = new THREE.BufferGeometry();
      this.sm = { N, pos: new Float32Array(N * 3), size: new Float32Array(N), alpha: new Float32Array(N), dark: new Float32Array(N),
        life: new Float32Array(N), max: new Float32Array(N), vel: new Float32Array(N * 3), acc: 0, next: 0 };
      geo.setAttribute("position", new THREE.BufferAttribute(this.sm.pos, 3));
      geo.setAttribute("size", new THREE.BufferAttribute(this.sm.size, 1));
      geo.setAttribute("alpha", new THREE.BufferAttribute(this.sm.alpha, 1));
      geo.setAttribute("dark", new THREE.BufferAttribute(this.sm.dark, 1));
      const pts = new THREE.Points(geo, smokeMaterial());
      pts.frustumCulled = false;
      pts.matrixAutoUpdate = false; pts.matrixWorldAutoUpdate = false;      // positions are world coordinates
      pts.renderOrder = 5;
      this.m.group.add(pts);
      this.smoke = pts;
    }
    const s = this.sm;
    const q = this.m.group.quaternion, P = this.m.group.position;
    if (s.last && (s.last.x - P.x) ** 2 + (s.last.y - P.y) ** 2 > 36) s.life.fill(0);      // the car was moved (a tow, a new stage): its smoke stays behind
    (s.last || (s.last = new THREE.Vector3())).copy(P);
    // the particles are in world coordinates, but the points object is a child of the car: cancel the car's transform
    // (matrixWorld = parent * matrix = identity) so they are not moved a second time
    _iq.copy(q).invert(); _a.copy(P).negate().applyQuaternion(_iq);
    this.smoke.matrix.compose(_a, _iq, _ones); this.smoke.matrixWorldNeedsUpdate = true;
    s.acc += rate * dt;
    while (s.acc >= 1) {
      s.acc -= 1;
      const i = s.next; s.next = (s.next + 1) % s.N;
      if (this.hoodOpen) _v.set(1.15 + Math.random() * 0.3, (Math.random() - 0.5) * 0.5, 0.16);       // out of the bare engine
      else _v.set(1.25 + Math.random() * 0.3, (Math.random() - 0.5) * 0.6, 0.38);
      _v.applyQuaternion(q).add(P);
      s.pos[3 * i] = _v.x; s.pos[3 * i + 1] = _v.y; s.pos[3 * i + 2] = _v.z;
      s.vel[3 * i] = (Math.random() - 0.5) * 0.6; s.vel[3 * i + 1] = (Math.random() - 0.5) * 0.6; s.vel[3 * i + 2] = 1.1 + Math.random() * 0.9;
      s.max[i] = s.life[i] = 1.4 + Math.random() * 1.1;
      s.dark[i] = Math.max(dmg >= 1 ? 0.9 : Math.min(0.7, (dmg - 0.7) * 2), eng > 0.4 ? Math.min(0.9, 0.3 + 0.6 * eng) : 0);
    }
    let live = 0;
    for (let i = 0; i < s.N; i++) {
      if (s.life[i] <= 0) { s.alpha[i] = 0; continue; }
      s.life[i] -= dt; live++;
      const k = 1 - Math.max(0, s.life[i]) / s.max[i];
      s.pos[3 * i] += s.vel[3 * i] * dt; s.pos[3 * i + 1] += s.vel[3 * i + 1] * dt; s.pos[3 * i + 2] += s.vel[3 * i + 2] * dt;
      s.size[i] = 0.35 + k * 1.3;
      s.alpha[i] = 0.5 * (1 - k) * Math.min(1, k * 8);
    }
    const g = this.smoke.geometry;
    g.attributes.position.needsUpdate = g.attributes.size.needsUpdate = g.attributes.alpha.needsUpdate = g.attributes.dark.needsUpdate = true;
    this.smoke.visible = live > 0 || rate > 0;
  }
}
