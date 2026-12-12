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
// crash bar, wheel-arch liners, boot floor ...) and, under a loose or missing hood, a low-poly engine bay that blackens
// with soot as the engine part gets worse and that the engine smoke comes out of.
// Test by hand:  car.parts = { hood: 0.7, door_l: 1 }   (record in the preview page);  dam.debugPanels(true) colours the panels.
import * as THREE from "three";
import { PANEL, PID, classify, second as _second } from "./panels.js";
import { buildBay, buildReveals } from "./car_bay.js";

const SHELL = new Set(["paint", "trim", "glass", "headlight", "brakelight"]);
const MAX_DISP = 0.3;          // a vertex never moves further than this in total
const _v = new THREE.Vector3();
const NP = PANEL.length;
const PART_LOOSE = 0.2, PART_GONE = 0.995, FLIGHT = 1.15;
const HOOD = PID.hood, BF = PID.bumper_f, BR = PID.bumper_r, DL = PID.door_l, DR = PID.door_r, FLD = PID.fender_l, FRD = PID.fender_r,
  QL = PID.quarter_l, QR = PID.quarter_r, TRK = PID.trunk, ROOF = PID.roof, GLS = PID.glass, WING = PID.wing;
const REVEAL = [BF, BR, DL, DR, FLD, FRD, QL, QR, TRK, ROOF];       // panels whose absence shows a group of car_bay.js
// per-triangle panel data of a shell geometry, shared by all cars (the original geometry is shared): { tp, tp2, ts, pc }
const triCache = new WeakMap();
const panelCen = { sum: new Float64Array(NP * 3), n: new Int32Array(NP), c: null };
let bayGeo = null, revGeo = null;                    // shared geometry of car_bay.js, built on first use
const _q = new THREE.Quaternion(), _iq = new THREE.Quaternion(), _dq = new THREE.Quaternion(), _e = new THREE.Euler(), _a = new THREE.Vector3(),
  _h = new THREE.Vector3(), _off = new THREE.Vector3();
let _rx = 0, _ry = 0, _rz = 0;
const _ones = new THREE.Vector3(1, 1, 1);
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
    this.side = Math.random() < 0.5 ? 1 : -1;
    this.bay = null; this.bayMat = null; this.rev = null; this.revMat = null; this.backMat = null; this.dbg = null;
    this.num = this.body.children.find((o) => o.isMesh && o.geometry?.type === "PlaneGeometry") || null;     // the number on the roof
  }

  update(c, dt) {
    const d = c.dents || null;
    let sig = "";
    if (d) for (let i = 0; i < d.length; i++) sig += d[i][3] + "|";
    sig += d ? d.length : 0;
    if (sig !== this.sig) { this.sig = sig; this.sync(d || []); }
    const P = c.parts || null;
    this.eng = P && P.engine > 0 ? Math.min(1, P.engine) : 0;
    if (this.model && (P || this.anyParts || this.active)) this.updateParts(c, dt);
    else this.primed = true;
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
        tp: td.tp, tp2: td.tp2, ts: td.ts, pc: td.pc, deadSide: [0, 0], deadMat: null, tg: [], tl: [],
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
    const R = Math.max(0.5, Math.min(1.05, 0.5 + 1.4 * sev));
    const depth = Math.min(0.2, 0.04 + 0.55 * sev);
    // inward = towards the middle of the car, using an ellipsoid so a front corner pushes in and sideways
    _v.set(bx / 2.1, by / 0.95, (bz - 0.2) / 0.75);
    if (_v.lengthSq() < 1e-4) _v.set(0, 0, 1);
    _v.normalize();
    const ox = _v.x, oy = _v.y, oz = _v.z;                // outward
    const R2 = R * R, Rs2 = (R * 1.35) ** 2;
    for (const s of this.shell) {
      const pos = s.g.attributes.position, col = s.g.attributes.color, p = pos.array, o = s.orig, no = s.onorm, cl = col.array;
      for (let i = 0, n = o.length / 3; i < n; i++) {
        const x = o[3 * i], y = o[3 * i + 1], z = o[3 * i + 2];
        const dx = x - bx, dy = y - by, dz = z - bz, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= Rs2) continue;
        const face = no[3 * i] * ox + no[3 * i + 1] * oy + no[3 * i + 2] * oz;     // surface facing the hit?
        if (face < -0.15) continue;
        const f = Math.min(1, 0.3 + 0.9 * Math.max(0, face));
        // scuffed, dirty paint around the dent
        const ws = 1 - d2 / Rs2, sc = Math.min(0.7, ws * ws * f * (0.5 + 0.9 * sev * 3));
        cl[3 * i] *= 1 - 0.55 * sc; cl[3 * i + 1] *= 1 - 0.62 * sc; cl[3 * i + 2] *= 1 - 0.72 * sc;
        if (d2 < R2) {
          const w = 1 - d2 / R2;
          let h = depth * w * w * f * (0.68 + 0.4 * crumple(x, y, z));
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
      s.deadMat = new THREE.MeshStandardMaterial({ color: s.name === "headlight" ? 0x3a3f44 : 0x2a1010, roughness: 0.55, metalness: 0.2, vertexColors: true });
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
    const g = new THREE.BoxGeometry(0.12, 0.5, 0.14);
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.7, metalness: 0.1 });
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.userData = { base: new THREE.Vector3(front ? 1.95 : -1.95, side * 0.5, -0.3), side, front };
    mesh.position.copy(mesh.userData.base);
    mesh.rotation.set(side * (front ? 0.4 : -0.4), front ? 0.3 : -0.3, side * 0.12);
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
    if (this.num) this.num.visible = pst[ROOF] === 0;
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
      case HOOD: _h.set(0.97, 0, 0.36); _ry = -(0.05 + 0.5 * u + 0.1 * fl); _rx = 0.05 * u * sd; _off.set(0.03 * u, 0, 0.012 * u); break;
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
    const v = this.val[p], u = Math.min(1, Math.max(0, (v - 0.1) / 0.9));
    const fl = Math.sin(this.t * 13 + p * 1.7) * sp * smooth(0.5, 0.75, v) + Math.sin(this.t * 23 + p) * 0.4 * sp * smooth(0.5, 0.75, v);
    this.loosePose(p, u, fl, this.side);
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
      const v = this.tgt[p], want = v >= PART_GONE ? 2 : v >= PART_LOOSE ? 1 : 0;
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
    if (changed) this.rebuildAll();
    if (this.bayMat) {                                    // soot on the engine bay as the engine part gets worse
      this.soot += (smooth(0.25, 0.9, this.eng) - this.soot) * Math.min(1, dt * 1.5);
      this.bayMat.color.setScalar(1 - 0.82 * this.soot);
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
      s.dsp.fill(0); s.touched.fill(0);
      s.deadSide[0] = s.deadSide[1] = 0;
    }
    for (const h of this.hang) { h.parent?.remove(h); h.geometry.dispose(); h.material.dispose(); }
    this.hang = [];
    if (this.glassMat) this.glassMat.color.copy(this.glassCol);
    this.state = { hl: [false, false], bl: [false, false], hang: [false, false, false, false], glass: false };
    this.applied = [];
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
