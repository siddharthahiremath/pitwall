// Victory fireworks: a ~50 s aerial show over the circuit after a race is won.
// Everything is one THREE.Points object. The whole show is scheduled up front on the CPU (when fire() is called) into
// vertex attributes; the vertex shader does all the motion (drag + gravity ballistics, comet trails by re-evaluating the
// same star at lagged ages, fade, flicker/strobe), so a running show costs the CPU nothing per frame except the
// uniform clock, a hemisphere flash and the distant booms. Colours are HDR (>1) so the bloom pass picks the cores up.
import * as THREE from "three";
import { LandMaterial } from "./hills.js";
import { prefs, graph } from "../sound/index.js";
import { SFX } from "../sound/synth.js";

const SHOW_S = 52;            // length of the programme; the last stars burn out a few seconds later
const TAU = Math.PI * 2;
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = (a) => a[(Math.random() * a.length) | 0];

const VERT = `
attribute vec3 v0; attribute vec4 ta; attribute vec3 col; attribute vec3 ex;
uniform float uT, uScale, uGain; varying vec3 vC;
void main(){
  float age = uT - ta.x - ta.w, life = ta.y, kind = ex.z;
  vC = vec3(0.0);
  if (age < 0.0 || age > life) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; return; }
  float s = age / life, k = ta.z;
  vec3 p;
  if (kind > 1.5 && kind < 2.5) {                              // rocket head: eases from the mortar to the burst point
    float e = 1.0 - (1.0 - s) * (1.0 - s); p = position + (v0 - position) * e;
  } else {
    float ek = exp(-k * age);
    p = position + v0 * ((1.0 - ek) / k) + vec3(0.0, -9.8, 0.0) * (age / k - (1.0 - ek) / (k * k));
  }
  float ph = fract(sin(dot(v0.xy + position.xz * 0.01, vec2(12.9898, 78.233)) + v0.z) * 43758.5453);
  float tf = ex.y, size = ex.x, a;
  if (kind > 2.5) { a = pow(1.0 - s, 2.0) * 2.2; size *= 0.4 + 2.4 * s; }              // the burst flash
  else if (kind > 1.5) { a = 1.6; }
  else {
    a = smoothstep(1.0, 0.45, s);
    a *= 1.0 + 1.6 * (1.0 - smoothstep(0.0, 0.12, s));                                   // hot white ignition
    if (kind > 0.5) a *= step(0.5, fract(age * (7.0 + ph * 9.0) + ph)) * 1.4 * step(0.08, s);   // strobe
    else a *= mix(1.0, 0.45 + 0.55 * sin(age * 55.0 + ph * 40.0), smoothstep(0.55, 1.0, s));    // dying flicker
  }
  a *= pow(1.0 - tf, 1.6);                                                                // trail points fade along the tail
  size *= 1.0 - 0.4 * tf;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float px = size * uScale / max(1.0, -mv.z);
  gl_PointSize = clamp(px, 2.0, 56.0);
  a *= min(1.0, px / 2.0);
  gl_Position = projectionMatrix * onLand(mv);
  vec3 c = col;
  if (kind < 0.5 || kind > 2.5) c = mix(vec3(1.0, 0.95, 0.85), c, smoothstep(0.0, 0.3, s + (kind > 2.5 ? 0.3 : 0.0)));
  vC = c * a * uGain;
}`;
const FRAG = `
varying vec3 vC;
void main(){
  vec2 d = gl_PointCoord - 0.5; float r2 = dot(d, d) * 4.0;
  if (r2 > 1.0) discard;
  float glow = exp(-r2 * 3.2) * 0.9, core = exp(-r2 * 20.0);
  // halo keeps the shell's hue; the core goes hot (HDR, above the bloom threshold) with a white-ish tint
  gl_FragColor = vec4(vC * glow + (vC * 0.5 + vec3(0.5) * length(vC)) * core * 3.0, 1.0);
}`;

// ------------------------------------------------------------------ shell designs
// A star: p0, v0 (m/s), t0, life, drag k, lag (trail point age offset), colour, size (m), trail fraction, kind
class Buf {
  constructor(cap) {
    this.n = 0; this.cap = cap;
    this.pos = new Float32Array(cap * 3); this.v0 = new Float32Array(cap * 3); this.ta = new Float32Array(cap * 4);
    this.col = new Float32Array(cap * 3); this.ex = new Float32Array(cap * 3);
  }
  push(p, v, t0, life, k, lag, c, size, tf, kind) {
    if (this.n >= this.cap) return;
    const i = this.n++;
    this.pos.set(p, i * 3); this.v0.set(v, i * 3); this.ta.set([t0, life, k, lag], i * 4);
    this.col.set(c, i * 3); this.ex.set([size, tf, kind], i * 3);
  }
}
/** A star plus its comet tail (K lagged copies, fading). */
function star(B, p, v, t0, life, k, c, size, K, lagDt, kind = 0) {
  for (let j = 0; j < K; j++) B.push(p, v, t0, life, k, j * lagDt, c, size, K > 1 ? j / K : 0, kind);
}
/** Where a ballistic star is `age` seconds in (same formula as the shader). */
function at(p, v, k, age) {
  const ek = Math.exp(-k * age), a = (1 - ek) / k, g = -9.8 * (age / k - (1 - ek) / (k * k));
  return [p[0] + v[0] * a, p[1] + v[1] * a + g, p[2] + v[2] * a];
}
function fib(n, i) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), th = i * 2.399963; return [Math.cos(th) * r, y, Math.sin(th) * r]; }
const lin = (hex) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
const GOLD = lin(0xffa030), WHITE = lin(0xfff2dc);

const DESIGNS = {
  peony(B, C, t, R, cols, q) {
    const n = Math.round(230 * q), k = 1.7, v = R * k * 1.08, A = cols[0], Bc = cols[1] || cols[0];
    for (let i = 0; i < n; i++) {
      const d = fib(n, i), sp = v * rnd(0.93, 1.03), c = i % 2 && Math.random() < 0.5 ? Bc : A;
      star(B, C, [d[0] * sp, d[1] * sp, d[2] * sp], t, rnd(2.3, 2.9), k, c, 4.6, 8, 0.022);
    }
  },
  chrysanthemum(B, C, t, R, cols, q) {
    const n = Math.round(120 * q), k = 1.5, v = R * k * 1.08;
    for (let i = 0; i < n; i++) {
      const d = fib(n, i), sp = v * rnd(0.95, 1.02);
      star(B, C, [d[0] * sp, d[1] * sp, d[2] * sp], t, rnd(2.8, 3.4), k, cols[i % cols.length], 4.4, Math.round(16 * Math.min(1, q + 0.3)), 0.03);
    }
  },
  willow(B, C, t, R, cols, q) {
    const n = Math.round(110 * q), k = 2.3, v = R * k * 0.95;
    for (let i = 0; i < n; i++) {
      const d = fib(n, i), sp = v * rnd(0.8, 1.0);
      star(B, C, [d[0] * sp, d[1] * sp * 0.85 + 6, d[2] * sp], t, rnd(5.2, 6.6), k, GOLD, 3.6, Math.round(20 * Math.min(1, q + 0.3)), 0.07);
    }
  },
  ring(B, C, t, R, cols, q) {
    const n = Math.round(110 * q), k = 1.6, v = R * k * 1.08;
    const ax = new THREE.Vector3(rnd(-1, 1), rnd(-0.3, 1), rnd(-1, 1)).normalize();
    const u = new THREE.Vector3().crossVectors(ax, Math.abs(ax.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize(), w = new THREE.Vector3().crossVectors(ax, u);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, sp = v * rnd(0.97, 1.02), d = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a));
      star(B, C, [d.x * sp, d.y * sp, d.z * sp], t, rnd(2.4, 2.8), k, cols[0], 4.6, 8, 0.025);
    }
    const m = Math.round(60 * q);   // a small inner peony in the second colour
    for (let i = 0; i < m; i++) { const d = fib(m, i), sp = v * 0.42; star(B, C, [d[0] * sp, d[1] * sp, d[2] * sp], t, rnd(1.9, 2.3), k, cols[1] || WHITE, 2.8, 2, 0.04); }
  },
  crackle(B, C, t, R, cols, q) {
    const n = Math.round(120 * q), k = 1.6, v = R * k * 1.0, life = 1.5;
    for (let i = 0; i < n; i++) {
      const d = fib(n, i), sp = v * rnd(0.9, 1.04), vel = [d[0] * sp, d[1] * sp, d[2] * sp];
      star(B, C, vel, t, life, k, cols[0], 3.0, 3, 0.04);
      const pe = at(C, vel, k, life * 0.82);                 // each star ends in a few crackling pops
      for (let j = 0; j < 4; j++) {
        const dd = fib(9, (Math.random() * 9) | 0);
        B.push(pe, [dd[0] * 22, dd[1] * 22, dd[2] * 22], t + life * 0.82 + rnd(0, 0.5), rnd(0.35, 0.7), 2.5, 0, WHITE, 2.2, 0, 1);
      }
    }
  },
  strobe(B, C, t, R, cols, q) {
    const n = Math.round(150 * q), k = 1.8, v = R * k * 1.05;
    for (let i = 0; i < n; i++) {
      const d = fib(n, i), sp = v * rnd(0.85, 1.02);
      B.push(C, [d[0] * sp, d[1] * sp, d[2] * sp], t, rnd(3.0, 4.2), k, 0, i % 3 ? WHITE : cols[0], 3.6, 0, 1);
    }
  },
  palm(B, C, t, R, cols, q) {
    const arms = 8, per = Math.round(10 * q), k = 0.85, v = R * k * 1.0, a0 = rnd(0, TAU);
    for (let a = 0; a < arms; a++) {
      const az = a0 + (a / arms) * TAU, el = rnd(0.38, 0.62);
      for (let j = 0; j < per; j++) {
        const sp = v * rnd(0.82, 1.0), az2 = az + rnd(-0.07, 0.07), el2 = el + rnd(-0.07, 0.07);
        star(B, C, [Math.cos(az2) * Math.cos(el2) * sp, Math.sin(el2) * sp, Math.sin(az2) * Math.cos(el2) * sp], t, rnd(3.6, 4.4), k, a % 2 ? GOLD : cols[0], 3.8, Math.round(16 * Math.min(1, q + 0.3)), 0.045);
      }
    }
    const m = Math.round(40 * q);
    for (let i = 0; i < m; i++) { const d = fib(m, i), sp = v * 0.3; star(B, C, [d[0] * sp, d[1] * sp, d[2] * sp], t, 2.2, 1.4, WHITE, 2.6, 2, 0.05); }
  },
};
const DESIGN_ORDER = ["peony", "chrysanthemum", "willow", "ring", "crackle", "strobe", "palm"];

// ------------------------------------------------------------------ the show
export function createFireworks({ scene, camera, renderer, MOBILE }) {
  const q = MOBILE ? 0.45 : 1;
  const mat = new LandMaterial({
    uniforms: { uT: { value: 0 }, uScale: { value: 800 }, uGain: { value: 1.7 } },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
  let pts = null, show = null;
  const api = { active: false, particles: 0, bursts: 0, tShow: 0 };

  function palette(team) {
    const t = lin(team), tl = lin(new THREE.Color(team).lerp(new THREE.Color(0xffffff), 0.45));
    return [t, tl, lin(0xff2a1a), lin(0x2f6bff), lin(0x2dff7a), lin(0xff2fcf), lin(0x30e8ff), GOLD, WHITE];
  }

  /** sites: [[x,z,y0]] mortars. anchor: [x,z] where the show is centred. */
  function build(sites, anchor, team) {
    const cap = MOBILE ? 45000 : 190000, B = new Buf(cap), pal = palette(team), teamC = pal[0], teamL = pal[1];
    const bursts = [], plan = [];
    const add = (t, design, big, cols) => plan.push({ t, design, big, cols });
    const rest = () => { const a = pick(pal.slice(2)), b = pick(pal.slice(2)); return [a, a === b ? WHITE : b]; };
    // programme: opener, mixed middle, willows and palms, finale barrage
    let t = 1.2;
    for (let i = 0; i < 6; i++, t += rnd(1.4, 1.9)) add(t, i === 5 ? "chrysanthemum" : "peony", true, i % 2 ? [teamC, teamL] : [teamL, teamC]);
    for (; t < 30; t += rnd(0.55, 1.1)) {
      const d = pick(DESIGN_ORDER.filter((x) => x !== "palm" || t > 14));
      const win = Math.random() < 0.4;
      add(t, d, Math.random() < 0.7, win ? [teamC, teamL] : rest());
      if (Math.random() < 0.35) add(t + rnd(0.1, 0.3), pick(["peony", "ring", "crackle"]), false, rest());
    }
    for (; t < 42; t += rnd(1.0, 1.6)) { add(t, pick(["willow", "willow", "palm", "chrysanthemum"]), true, Math.random() < 0.5 ? [teamC, teamL] : rest()); add(t + 0.2, pick(["peony", "ring"]), false, rest()); }
    for (let r = 0; t < SHOW_S - 3; r++) {   // finale barrage: volleys, ever denser
      const gap = Math.max(0.28, 1.1 - r * 0.09);
      for (let j = 0; j < 3; j++) add(t + j * 0.07, pick(["peony", "chrysanthemum", "crackle", "strobe", "ring", "willow"]), j === 0, Math.random() < 0.45 ? [teamC, teamL] : rest());
      t += gap;
    }
    add(SHOW_S - 2.4, "willow", true, [teamC]); add(SHOW_S - 2.2, "ring", true, [teamC, teamL]); add(SHOW_S - 1.6, "chrysanthemum", true, [teamC, WHITE]);

    const hh = Math.hypot;
    for (const e of plan) {
      const site = sites[(Math.random() * sites.length) | 0];
      const big = e.big && !(MOBILE && Math.random() < 0.3);
      const R = big ? rnd(80, 120) : rnd(55, 80);
      const alt = big ? rnd(150, 250) : rnd(110, 170);
      // burst centre: spread over the anchor area, favouring the area above and around its mortar
      const ang = rnd(0, TAU), rad = Math.abs(rnd(-1, 1)) * 190;
      const cx = (anchor[0] * 0.5 + site[0] * 0.5) + Math.cos(ang) * rad, cz = (anchor[1] * 0.5 + site[1] * 0.5) + Math.sin(ang) * rad;
      const C = [cx, alt, cz], rise = Math.min(3.0, 1.4 + alt / 140), tb = e.t + rise;
      // rocket: a bright head with a comet tail and a scatter of sparks
      const P0 = [site[0], site[2], site[1]];
      star(B, P0, C, e.t, rise, 1, [1.0, 0.7, 0.35], 2.6, 9, 0.05, 2);
      for (let j = 0; j < 14; j++) {
        const s = rnd(0.05, 0.98), ee = 1 - (1 - s) * (1 - s);
        B.push([P0[0] + (C[0] - P0[0]) * ee, P0[1] + (C[1] - P0[1]) * ee, P0[2] + (C[2] - P0[2]) * ee], [rnd(-3, 3), rnd(-6, -1), rnd(-3, 3)], e.t + s * rise, rnd(0.5, 1.0), 1.6, 0, [1.0, 0.6, 0.25], 1.4, 0, 0);
      }
      B.push(C, [0, 0, 0], tb, 0.32, 1, 0, e.cols[0].map((x) => x * 0.35 + 0.65), R * 0.55, 0, 3);   // burst flash
      DESIGNS[e.design](B, C, tb, R, e.cols, q);
      bursts.push({ t: tb, p: C, w: big ? 1 : 0.55, c: e.cols[0], done: false });
    }
    bursts.sort((a, b) => a.t - b.t);

    if (pts) { scene.remove(pts); pts.geometry.dispose(); }
    const g = new THREE.BufferGeometry(), n = B.n;
    g.setAttribute("position", new THREE.BufferAttribute(B.pos.subarray(0, n * 3), 3));
    g.setAttribute("v0", new THREE.BufferAttribute(B.v0.subarray(0, n * 3), 3));
    g.setAttribute("ta", new THREE.BufferAttribute(B.ta.subarray(0, n * 4), 4));
    g.setAttribute("col", new THREE.BufferAttribute(B.col.subarray(0, n * 3), 3));
    g.setAttribute("ex", new THREE.BufferAttribute(B.ex.subarray(0, n * 3), 3));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(anchor[0], 100, anchor[1]), 1e6);
    pts = new THREE.Points(g, mat);
    pts.frustumCulled = false; pts.renderOrder = 8; pts.userData.noAO = true; pts.matrixAutoUpdate = false;
    scene.add(pts);
    api.particles = n; api.bursts = bursts.length;
    return bursts;
  }

  /** Start a show. key: dedupes (race id). sites: mortar positions in world [x,z,y]; anchor [x,z]; team: css colour. */
  api.fire = (key, { sites, anchor, team = "#ffb020" }) => {
    if (key != null && api.lastKey === key) return false;
    api.lastKey = key;
    const bursts = build(sites, anchor, team);
    show = { bursts, t: 0, end: SHOW_S + 8, team: new THREE.Color(team) };
    mat.uniforms.uT.value = 0; api.tShow = 0; api.active = true; pts.visible = true;
    return true;
  };
  /** Jump the show clock (test hook: slow software GL can't keep real time). */
  api.seek = (t) => { if (show) { show.t = t; for (const b of show.bursts) if (b.t < t - 0.5) b.done = true; } };
  api.stop = () => { api.active = false; show = null; if (pts) pts.visible = false; };
  api.dispose = () => { api.stop(); if (pts) { scene.remove(pts); pts.geometry.dispose(); pts = null; } mat.dispose(); };

  const tint = new THREE.Color(), tmp = new THREE.Vector3();
  /** Per frame. hemi: the scene's hemisphere light, flashed (call after anything else that sets its intensity). */
  api.update = (dt, hemi) => {
    if (!show) return;
    show.t += Math.min(dt, 0.1); api.tShow = show.t;
    mat.uniforms.uT.value = show.t;
    mat.uniforms.uScale.value = renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    let flash = 0; tint.setRGB(0, 0, 0);
    const snd = graph(), live = snd && snd.ctx.state === "running" && prefs.on;
    for (const b of show.bursts) {
      if (b.t > show.t) break;
      const age = show.t - b.t;
      if (!b.done) {   // the bang arrives late: distance / speed of sound
        b.done = true;
        if (live && age < 0.5) {
          const d = tmp.set(b.p[0], b.p[1], b.p[2]).distanceTo(camera.position);
          try { SFX.boom(snd, snd.ctx.currentTime + d / 343, Math.min(0.22, 0.1 * b.w + 12 / Math.max(40, d))); } catch { /* sound is optional */ }
        }
      }
      if (age > 1.6) continue;
      const d = tmp.set(b.p[0], b.p[1], b.p[2]).distanceTo(camera.position);
      const f = b.w * Math.exp(-age / 0.28) * (1 - Math.exp(-age / 0.03)) / (1 + (d / 260) ** 2);
      flash += f; tint.r += b.c[0] * f; tint.g += b.c[1] * f; tint.b += b.c[2] * f;
    }
    if (hemi && flash > 0.001) {
      hemi.intensity += Math.min(1.1, flash * 0.9);
      const m = Math.max(tint.r, tint.g, tint.b, 1e-4), k = Math.min(1, flash * 1.5);
      hemi.color.lerp(tint.multiplyScalar(1 / m), k * 0.6);
    }
    if (show.t > show.end) api.stop();
  };
  return api;
}

/** Mortar positions for a circuit: along the track around the anchor, outside the walls (world x = x, z = -y), plus any landmark roofs. */
export function pickSites(T, anchorIdx, landmarks, MOBILE) {
  const cl = T.centerline, n = cl.length, spacing = T.length / n, hw = T.half_width || 8, wall = (T.wall || 4) + hw;
  const sites = [], span = Math.round(750 / spacing);
  const cnt = MOBILE ? 8 : 16;
  for (let i = 0; i < cnt; i++) {
    const k = (anchorIdx + Math.round(rnd(-span, span)) + n * 4) % n, a = cl[k], b = cl[(k + 1) % n];
    const tx = b[0] - a[0], ty = b[1] - a[1], l = Math.hypot(tx, ty) || 1, side = Math.random() < 0.5 ? -1 : 1, off = wall + rnd(20, 70);
    sites.push([a[0] + (-ty / l) * off * side, -(a[1] + (tx / l) * off * side), 0]);   // world z = -y
  }
  for (const p of landmarks || []) if (Array.isArray(p) && p.length >= 2) sites.push([p[0], p[1], 45], [p[0], p[1], 45]);
  return sites;
}
