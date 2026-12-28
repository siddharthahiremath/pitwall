// PITWALL Rally: the 3-D stage. World coordinates are the sim's own (metres; x east, y north, z up).
import * as THREE from "three";
import { loadRallyCar, makeModelCar, rallyCarReady } from "./car_model.js";
import { attachDamage } from "./damage.js";
import { attachDirt } from "./dirt.js";
import { attachLivery, liveryHub } from "./livery_fx.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Land, LAND } from "./land.js";
import { Forest, loadTrees, snowCap } from "./forest.js";
import { Dust } from "./dust.js";
import { Obstacles } from "./obstacles.js";
import { buildServiceDetail } from "./service.js";
import { WeatherFx } from "./weather.js";
import { SnowTracks } from "./snow.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

const THEME = {
  forest:   { sky: 0x7fa2c4, fog: 0xa3b4ba, ground: [0.20, 0.27, 0.15], ground2: [0.29, 0.25, 0.17], sun: 0xfff1d6, fogD: [90, 820] },
  mountain: { sky: 0x5f97d8, fog: 0xb2c8de, ground: [0.32, 0.36, 0.24], ground2: [0.45, 0.43, 0.38], sun: 0xffffff, fogD: [160, 1500] },
  snow:     { sky: 0xa9c0d6, fog: 0xd6e0e8, ground: [0.86, 0.89, 0.93], ground2: [0.74, 0.79, 0.86], sun: 0xfff6ea, fogD: [70, 700] },
  mud:      { sky: 0x7f8c8c, fog: 0x8a948e, ground: [0.22, 0.24, 0.13], ground2: [0.30, 0.24, 0.15], sun: 0xf3e9d8, fogD: [60, 620] },
  mixed:    { sky: 0x86a8c6, fog: 0xa6b8c0, ground: [0.24, 0.30, 0.17], ground2: [0.36, 0.33, 0.24], sun: 0xfff3dc, fogD: [110, 950] },
};
const SURF_RGB = {
  tarmac: [0.20, 0.21, 0.23], gravel: [0.55, 0.49, 0.40], dirt: [0.45, 0.35, 0.24], snow: [0.93, 0.95, 0.98],
  mud: [0.31, 0.24, 0.16], verge: [0.33, 0.33, 0.20], snowbank: [0.97, 0.98, 1.0],
};
const DUSTY_SURF = new Set(["gravel", "dirt", "snow", "verge", "snowbank"]);
function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

export class World {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    // the resolution follows the frame rate (see pace()): a GPU that cannot hold the frame cap at the screen's full
    // resolution draws fewer pixels instead of fewer frames; ?res=0.5..2 pins the pixel ratio
    const res = +new URLSearchParams(location.search).get("res");
    this.perf = { pr: this.renderer.getPixelRatio(), max: this.renderer.getPixelRatio(), fixed: res >= 0.5 && res <= 2, last: 0, ema: 0, slow: 0, good: 0, wait: 8, tried: 0, trial: null, hold: performance.now() + 8000 };
    if (this.perf.fixed) { this.perf.pr = this.perf.max = res; this.renderer.setPixelRatio(res); }
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.3, 2500);
    this.camera.position.set(0, -30, 30);
    this.hemi = new THREE.HemisphereLight(0xdfe9f3, 0x3a3326, 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xffffff, 2.2);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    const sc = this.sun.shadow.camera;
    sc.left = sc.bottom = -40; sc.right = sc.top = 40; sc.near = 1; sc.far = 300;
    this.sun.shadow.bias = -0.0008;
    this.scene.add(this.sun, this.sun.target);
    this.stageGroup = new THREE.Group();
    this.scene.add(this.stageGroup);
    this.land = new Land(this.renderer, this.stageGroup);
    this.snowTracks = new SnowTracks(this.renderer, this.land.fxU());       // tyre tracks in lying snow (snow.js)
    this.forest = new Forest(this.renderer, this.stageGroup);
    this.treesReady = loadTrees().catch((e) => { console.warn("tree models failed; keeping the simple trees", e); return null; });
    // the sky: a gradient dome from the haze at the horizon to the sky colour overhead
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(2300, 32, 16), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: { top: { value: new THREE.Color() }, bottom: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(-0.45, -0.3, 0.84).normalize() }, sunK: { value: 1 } },
      vertexShader: "varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }",
      fragmentShader: `uniform vec3 top; uniform vec3 bottom; uniform vec3 sunDir; uniform float sunK; varying vec3 vD;
        void main(){ float h = clamp(vD.z, 0.0, 1.0); vec3 c = mix(bottom, top, pow(smoothstep(0.0, 0.55, h), 0.8));
          c += vec3(1.0, 0.93, 0.8) * pow(max(dot(vD, sunDir), 0.0), 60.0) * 0.5 * sunK;
          gl_FragColor = vec4(c, 1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
        }`,
    }));
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    this.scene.add(this.sky);
    this.cars = new Map();
    this.camMode = "chase";
    // drag orbits around the car being watched (any camera; it goes back to that camera ~12 s after the last
    // drag), the wheel zooms, a click on a car picks it (onPick). The "orbit" camera keeps the orbit for good.
    this.orbit = { yaw: 0, pitch: 0.45, dist: 16 };
    this.free = { position: null, yaw: 0, pitch: 0.2, speed: 20 };
    this.freeKeys = new Set();
    addEventListener("keydown", (e) => {
      if (!e.repeat) this.freeKeys.add(e.key.toLowerCase());
    });
    addEventListener("keyup", (e) => this.freeKeys.delete(e.key.toLowerCase()));
    addEventListener("blur", () => this.freeKeys.clear());
    this.manualUntil = 0;
    this.onPick = null;
    this.bindOrbit(canvas);
    // the real car model (rally/web/models/rally_car.glb): cars are the simple box car until it loads
    loadRallyCar().catch((e) => console.warn("rally car model failed; keeping the simple cars", e));
    this.camPos = new THREE.Vector3(); this.camLook = new THREE.Vector3();
    this.tv = null;
    this.dust = new Dust(this.scene);
    this.wx = new WeatherFx(this);          // rain / snow / fog / overcast / wet look (weather.js); fed by setWeather()
    this.clock = new THREE.Clock();
    addEventListener("resize", () => this.resize());
    this.resize();
  }

  /** the weather part of a snapshot (rally/weather.py) */
  setWeather(w) { this.wx.set(w); }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  // ---------------------------------------------------------------- the stage
  setStage(v) {
    this.perf.hold = Math.max(this.perf.hold, performance.now() + 6000);       // a new stage compiles and uploads for a moment: no verdict on the frame rate yet
    this.stage = v;
    this.forest.clear();
    // the old stage goes, with everything it put on the GPU: geometry, instance buffers, and the materials and textures made
    // for it (the land's own ground / road / grass materials are kept: Land reuses them on the next stage)
    this.obst?.dispose(); this.obst = null;
    const keep = new Set([...Object.values(this.land._mats || {}), this.land._road, this.land._grassMat, ...Object.values(this.land.tex || {})]);
    for (const o of [...this.stageGroup.children]) {
      this.stageGroup.remove(o);
      o.traverse?.((m) => {
        m.geometry?.dispose();
        if (m.isInstancedMesh) m.dispose();
        for (const mt of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
          if (keep.has(mt)) continue;
          if (mt.map && !keep.has(mt.map)) mt.map.dispose();
          mt.dispose();
        }
      });
    }
    const th = THEME[v.theme] || THEME.forest;
    this.theme = th;
    this.scene.background = new THREE.Color(th.fog);
    this.scene.fog = new THREE.Fog(th.fog, th.fogD[0], th.fogD[1]);
    this.sky.material.uniforms.top.value.setHex(th.sky);
    this.sky.material.uniforms.bottom.value.setHex(th.fog);
    this.sun.color.setHex(th.sun);
    this.wx.stageChanged(th, v.theme === "snow");
    const n = v.n;
    // headings and the s of each point
    const H = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const a = v.loop ? (i - 1 + n) % n : Math.max(0, i - 1), b = v.loop ? (i + 1) % n : Math.min(n - 1, i + 1);
      H[i] = Math.atan2(v.y[b] - v.y[a], v.x[b] - v.x[a]);
    }
    this.H = H;
    const raw = atob(v.rib_h);
    const buf = new Int16Array(raw.length / 2);
    for (let i = 0; i < buf.length; i++) buf[i] = (raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8)) << 16 >> 16;
    const E = v.rib_e, RR = v.rib_road, rows = v.rib_rows;
    const nE = E.length, cols = 2 * nE + RR.length;
    const lat = (i, c) => {
      const hw = v.hw[i];
      if (c < nE) return -(hw + E[nE - 1 - c]);
      if (c < nE + RR.length) return RR[c - nE] * hw;
      return hw + E[c - nE - RR.length];
    };
    // the road and its shoulders (the ribbon); the land beyond is the ground grid (land.js)
    const road = this.roadIndex(v);
    const R = rows.length, Rr = v.loop ? R + 1 : R, Ls = v.n * v.ds;       // a loop gets its first row again at the end (s = lap length), so the closing quad has the right s
    const pos = new Float32Array(Rr * cols * 3), col = new Float32Array(Rr * cols * 3), uv = new Float32Array(Rr * cols * 2), uv1 = new Float32Array(Rr * cols * 2);
    const rutA = new Float32Array(Rr * cols * 3), KIND = { tarmac: 0, gravel: 1, dirt: 2, mud: 3, snow: 4, verge: 2, snowbank: 4 };    // land.js roadMaterial(): lateral m, half-width, surface class
    const pal = LAND[v.theme] || LAND.forest;
    const ecol = [];
    for (let r = 0; r < Rr; r++) {
      const i = rows[r % R], sOff = r === R ? Ls : 0, h = H[i], sx = -Math.sin(h), sy = Math.cos(h);
      // curvature here: on the inside of a tight bend the far ribs would cross each other (folded triangles),
      // so they stop short of the bend's centre
      const a = v.loop ? (i - 4 + n) % n : Math.max(0, i - 4), b = v.loop ? (i + 4) % n : Math.min(n - 1, i + 4);
      const span = v.loop ? 8 : b - a;
      const dh = Math.atan2(Math.sin(H[b] - H[a]), Math.cos(H[b] - H[a])), kk = dh / (span * v.ds || 1);
      const inner = Math.abs(kk) > 1e-4 ? 0.8 / Math.abs(kk) : Infinity;
      const surf = v.surface_names[v.surface[i]], srgb = SURF_RGB[surf] || SURF_RGB.gravel, loose = surf !== "tarmac";
      for (let c = 0; c < cols; c++) {
        let L = lat(i, c);
        if (L * kk > 0 && Math.abs(L) > inner) L = Math.sign(L) * Math.max(inner, v.hw[i] + 0.5);
        const k = (r * cols + c) * 3, z = buf[(r % R) * cols + c] / 50;
        const x = v.x[i] + sx * L, y = v.y[i] + sy * L;
        pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
        uv[(r * cols + c) * 2] = L / 3.2; uv[(r * cols + c) * 2 + 1] = (i * v.ds + sOff) / 3.2;
        uv1[(r * cols + c) * 2] = L / 1.1; uv1[(r * cols + c) * 2 + 1] = (i * v.ds + sOff) / 1.1;
        rutA[k] = L; rutA[k + 1] = v.hw[i]; rutA[k + 2] = KIND[surf] ?? 1;
        const roadCol = c >= nE && c < nE + RR.length;
        const e = Math.abs(L) - v.hw[i];
        const t = hash(i * 31 + c * 7);
        let rgb;
        if (roadCol) {
          // the driven line is darker and packed; loose stuff gets swept out to the edges
          const f = Math.abs(RR[c - nE]);
          const k2 = loose ? (f > 0.8 ? 1.13 : f < 0.6 ? 0.88 + 0.06 * Math.abs(f - 0.3) : 1.0) : (f > 0.9 ? 0.92 : 1.0);
          const j = (0.92 + 0.16 * t) * k2;
          rgb = [srgb[0] * j, srgb[1] * j, srgb[2] * j];
        } else {
          rgb = null;
          ecol.push([k, x, y, z, e]);
        }
        if (rgb) { col[k] = rgb[0]; col[k + 1] = rgb[1]; col[k + 2] = rgb[2]; }
      }
    }
    const idx = [];
    for (let r = 0; r < Rr - 1; r++) for (let c = 0; c < cols - 1; c++) {
      const r2 = r + 1;
      const a = r * cols + c, b = a + 1, d = r2 * cols + c, e = d + 1;
      idx.push(a, d, b, b, d, e);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
    geo.setAttribute("rut", new THREE.BufferAttribute(rutA, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    if (v.loop) {       // the duplicated first row shades like the real one
      const na = geo.attributes.normal.array;
      for (let c = 0; c < cols; c++) {
        const a = c * 3, b = (R * cols + c) * 3;
        const x = na[a] + na[b], y = na[a + 1] + na[b + 1], z = na[a + 2] + na[b + 2], l = Math.hypot(x, y, z) || 1;
        na[a] = na[b] = x / l; na[a + 1] = na[b + 1] = y / l; na[a + 2] = na[b + 2] = z / l;
      }
    }
    // shoulders: the verge colour by the road, the land's own colour from where the ground grid takes over
    this.land.v = v; this.land.pal = pal; this.land.seed = (v.seed || 1) & 0xffff; this.land.meanZ = v.z.reduce((a, b) => a + b, 0) / n;
    const vrgb = SURF_RGB[v.verge] || pal.verge, nrm = geo.attributes.normal.array;
    for (const [k, x, y, z, e] of ecol) {
      const lc = this.land.color(x, y, z, nrm[k + 2], Math.max(0, e));
      const w = Math.min(1, Math.max(0, (e - 1.6) / 3.2));
      const j = 0.9 + 0.2 * hash(k);
      col[k] = (vrgb[0] * j) * (1 - w) + lc[0] * w; col[k + 1] = (vrgb[1] * j) * (1 - w) + lc[1] * w; col[k + 2] = (vrgb[2] * j) * (1 - w) + lc[2] * w;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.snowTracks.reset(v, Math.min(14, Math.max(...v.hw) + (v.rib_e[v.rib_e.length - 1] || 3) + 0.5));
    const ribbon = new THREE.Mesh(geo, this.land.roadMaterial());
    ribbon.receiveShadow = true;
    this.stageGroup.add(ribbon);
    if (v.ground) this.land.build(v, road);
    else {    // an older server: no ground grid, so a plain floor under everything
      this.land.H = null;
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.MeshLambertMaterial({ color: new THREE.Color(...pal.floor) }));
      fl.position.set(v.x[0], v.y[0], Math.min(...v.z) - 3);
      this.stageGroup.add(fl);
    }
    // gantries: one start/finish line on a loop; start, splits and finish on a point-to-point stage
    if (v.loop) { this.addGantry(0, 0xff2d55, "START / FINISH"); this.addGridBoxes(v); }
    if (v.pit) this.addServicePark(v);
    else {
      this.addGantry(v.start_s, 0xffffff, "START");
      for (const s of v.splits) this.addGantry(s, 0x3d8bff, "SPLIT");
      this.addGantry(v.finish_s, 0xff2d55, "FINISH");
    }
    this.addJumpMarkers(v);
    this.obst = new Obstacles(this.stageGroup, v);       // rocks, logs, bales... and the debris (obstacles.js)
    for (const m of Object.values(this.obst.meshes || {})) if (m.material) snowCap(m.material);       // snow settles on their tops like on the trees
    this.tv = null;
    // trees: the real models once they have loaded (the simple ones if they never do)
    const stage = v;
    this.treesReady.then((lib) => {
      if (this.stage !== stage) return;
      if (lib) {
        const th2 = this.theme;
        this.forest.build(v, this.land, road, { sky: 0xdfe9f3, ground: 0x3a3326, hemi: this.wx.base?.hemi ?? this.hemi.intensity, sun: th2.sun, sunI: this.wx.base?.sun ?? this.sun.intensity });
      } else this.addTrees(v);
    });
  }

  setDebris(snaps, t) { this.obst?.setDebris(snaps, t, this.camera.position); }
  /** a snapshot's debris block -> the debris table (debris.js); fetchJson(path) loads the full list when it is needed */
  debrisSync(snap, fetchJson) { if (snap && snap.debris) this.obst?.debrisSync(snap.debris, snap.t, fetchJson); }

  // nearest-centreline lookups for the land and the trees
  roadIndex(v) {
    const C = 30, grid = new Map();
    for (let i = 0; i < v.n; i++) {
      const k = Math.floor(v.x[i] / C) + "," + Math.floor(v.y[i] / C);
      let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(i);
    }
    return {
      dist: (x, y, maxR = 60) => {
        const r = Math.ceil(maxR / C), cx = Math.floor(x / C), cy = Math.floor(y / C);
        let best = maxR * maxR;
        for (let gx = cx - r; gx <= cx + r; gx++) for (let gy = cy - r; gy <= cy + r; gy++) {
          const a = grid.get(gx + "," + gy);
          if (a) for (const i of a) { const dx = v.x[i] - x, dy = v.y[i] - y, d = dx * dx + dy * dy; if (d < best) best = d; }
        }
        return Math.sqrt(best);
      },
      pose: (s, lat) => this.poseAt(s, lat),
    };
  }

  poseAt(s, latm = 0) {
    const v = this.stage, n = v.n;
    let f, i, j;
    if (v.loop) { f = (((s / v.ds) % n) + n) % n; i = Math.floor(f) % n; j = (i + 1) % n; }
    else { f = Math.min(Math.max(s / v.ds, 0), n - 1.001); i = Math.floor(f); j = i + 1; }
    const u = f - Math.floor(f);
    const x = v.x[i] + (v.x[j] - v.x[i]) * u, y = v.y[i] + (v.y[j] - v.y[i]) * u, z = v.z[i] + (v.z[j] - v.z[i]) * u;
    const h = this.H[i];
    return { x: x - Math.sin(h) * latm, y: y + Math.cos(h) * latm, z, h, hw: v.hw[i] };
  }

  addGantry(s, color, label) {
    const p = this.poseAt(s), g = new THREE.Group();
    const mat = new THREE.MeshLambertMaterial({ color: 0x222831 }), w = p.hw + 1.2;
    for (const sgn of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.25, 0.25, 5.6), mat);
      post.position.set(0, sgn * w, 2.8);
      g.add(post);
    }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.2, 2 * w + 0.25, 0.2), mat);
    bar.position.set(0, 0, 5.5);
    g.add(bar);
    const c = document.createElement("canvas"); c.width = 512; c.height = 64;
    const x = c.getContext("2d");
    x.fillStyle = "#" + color.toString(16).padStart(6, "0"); x.fillRect(0, 0, 512, 64);
    if (label.includes("/")) {   // chequered ends on the start/finish banner
      for (let q = 0; q < 8; q++) for (let r = 0; r < 4; r++) { x.fillStyle = (q + r) % 2 ? "#ffffff" : "#0b0d12"; x.fillRect(q < 4 ? q * 16 : 448 + (q - 4) * 16, r * 16, 16, 16); }
    }
    x.fillStyle = color === 0xffffff ? "#0b0d12" : "#ffffff"; x.font = "900 italic 44px Titillium Web, sans-serif"; x.textAlign = "center"; x.fillText(label, 256, 47);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    for (const sgn of [-1, 1]) {      // a banner facing each way along the road
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(2 * w, 0.9), new THREE.MeshBasicMaterial({ map: tex }));
      const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -sgn, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(-sgn, 0, 0));
      pl.quaternion.setFromRotationMatrix(m);
      pl.position.set(-sgn * 0.12, 0, 4.95);
      g.add(pl);
    }
    g.position.set(p.x, p.y, p.z);
    g.rotation.z = p.h;
    this.stageGroup.add(g);
  }

  // the service park beside the grid: a gravel pad (the server levels the ground there), gazebos, a banner,
  // tyre stacks. Wrecked cars are parked here while they are repaired.
  addServicePark(v) {
    const P = v.pit, side = P.side, g = new THREE.Group();
    const at = (s, e, dz = 0) => {
      const p = this.poseAt(s, side * (this.poseAt(s).hw + e));
      const z = (this.land.H ? this.land.groundZ(p.x, p.y) : null) ?? (p.z - 0.025 * (this.poseAt(s).hw + e));   // null: the ground grid has no data right beside the road ribbon
      return { x: p.x, y: p.y, z: z + dz, h: p.h };
    };
    // the pad: a grid following the levelled ground
    const S = [], E = [];
    for (let s = P.s0 - 3; s <= P.s1 + 3.01; s += 2) S.push(s);
    for (let e = P.e0 - 1.5; e <= P.e1 + 1.01; e += 1.25) E.push(e);
    const pos = new Float32Array(S.length * E.length * 3), uv = new Float32Array(S.length * E.length * 2), col = new Float32Array(S.length * E.length * 3);
    S.forEach((s, a) => E.forEach((e, b) => {
      const k = a * E.length + b, q = at(s, e, 0.05);
      pos.set([q.x, q.y, q.z], 3 * k); uv.set([e / 3.2, s / 3.2], 2 * k);
      const edge = Math.min(1, Math.min(b, E.length - 1 - b, a, S.length - 1 - a) / 1.5), j = 0.85 + 0.25 * hash(k * 1.7);
      col.set([0.58 * j * edge + 0.4 * (1 - edge), 0.55 * j * edge + 0.38 * (1 - edge), 0.5 * j * edge + 0.3 * (1 - edge)], 3 * k);
    }));
    const idx = [];
    for (let a = 0; a < S.length - 1; a++) for (let b = 0; b < E.length - 1; b++) {
      const k = a * E.length + b, k2 = k + E.length;
      if (side > 0) idx.push(k, k2, k + 1, k + 1, k2, k2 + 1); else idx.push(k, k + 1, k2, k + 1, k2 + 1, k2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    const pad = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, map: this.land.tex?.road || null,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 }));
    pad.receiveShadow = true;
    g.add(pad);
    // team awnings, benches, tyres, the entry arch, hut, floodlights, barriers and vans: rally/web/service.js (3 draw calls)
    buildServiceDetail(this, v, g, at);
    this.stageGroup.add(g);
  }

  addGridBoxes(v) {
    // the two-wide grid behind the line: a white bar across the road, then a box per slot
    const mat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 }), L = v.lap_length || v.n * v.ds;
    const line = this.poseAt(0);
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 2 * line.hw), mat);
    bar.position.set(line.x, line.y, line.z + 0.06); bar.rotation.z = line.h;
    this.stageGroup.add(bar);
    const g = v.grid || { row: 8, stagger: 4, slots: 12 };
    const slots = g.slots || 12, boxes = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.25, 2.0), mat.clone(), slots);     // one draw call
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), P = new THREE.Vector3(), ONE = new THREE.Vector3(1, 1, 1);
    for (let k = 0; k < slots; k++) {
      const back = 6 + Math.floor(k / 2) * g.row + (k % 2) * g.stagger;
      const p0 = this.poseAt(L - back + 2.4), side = k % 2 ? -1 : 1;
      const lat = side * Math.min(1.55, p0.hw - 1.25), p = this.poseAt(L - back + 2.4, lat);
      boxes.setMatrixAt(k, M.compose(P.set(p.x, p.y, p.z + 0.06), Q.setFromAxisAngle(Z, p.h), ONE));
    }
    boxes.instanceMatrix.needsUpdate = true; boxes.computeBoundingSphere();
    this.stageGroup.add(boxes);
  }

  addJumpMarkers(v) {
    const jumps = v.jumps || [];
    if (!jumps.length) return;
    const geo = new THREE.ConeGeometry(0.22, 0.9, 8).rotateX(Math.PI / 2).translate(0, 0, 0.45);
    const cones = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffc53d }), jumps.length * 2);      // one draw call for all of them
    const M = new THREE.Matrix4();
    let n = 0;
    for (const j of jumps) {
      const hw = this.poseAt(j.s).hw;
      for (const sgn of [-1, 1]) {
        const p = this.poseAt(j.s - 3, sgn * (hw + 0.7));
        cones.setMatrixAt(n++, M.makeTranslation(p.x, p.y, p.z));
      }
      if (j.mega) this.addMegaJump(j);
    }
    cones.instanceMatrix.needsUpdate = true; cones.computeBoundingSphere();
    this.stageGroup.add(cones);
  }

  // the map's one big jump: a gantry over the run-up, and red and white poles up both sides of the kicker
  addMegaJump(j) {
    this.addGantry(j.s - j.ramp - 14, 0xff5a1f, "BIG AIR");
    const geo = new THREE.CylinderGeometry(0.07, 0.07, 1.6, 6).rotateX(Math.PI / 2).translate(0, 0, 0.8);
    const count = (Math.floor(j.ramp / 4) + 1) * 2;
    const poles = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ color: 0xffffff }), count);
    const M = new THREE.Matrix4(), red = new THREE.Color(0xe0242b), white = new THREE.Color(0xf2f2f2);
    let n = 0;
    for (let q = 0, d = j.ramp; d >= 0 && n < count; q++, d -= 4) {
      const hw = this.poseAt(j.s - d).hw;
      for (const sgn of [-1, 1]) {
        const p = this.poseAt(j.s - d, sgn * (hw + 0.5));
        poles.setMatrixAt(n, M.makeTranslation(p.x, p.y, p.z)); poles.setColorAt(n++, q % 2 ? white : red);
      }
    }
    poles.count = n;
    poles.instanceMatrix.needsUpdate = true; if (poles.instanceColor) poles.instanceColor.needsUpdate = true;
    poles.computeBoundingSphere();
    this.stageGroup.add(poles);
  }

  addTrees(v) {
    const kinds = { pine: [], birch: [], rock: [], spruce: [] }, names = ["pine", "birch", "rock", "spruce"];
    for (const t of v.trees) kinds[names[t[5]] || "pine"].push(t);
    const geoms = treeGeoms();
    const dummy = new THREE.Object3D(), color = new THREE.Color();
    for (const k of names) {
      const list = kinds[k];
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(geoms[k], new THREE.MeshLambertMaterial({ vertexColors: true }), list.length);
      list.forEach((t, i) => {
        const [x, y, z, r, h] = t, rnd = hash(i * 13 + x);
        dummy.position.set(x, y, z - 0.1);
        dummy.rotation.set(0, 0, rnd * 6.28);
        if (k === "rock") dummy.scale.set(r * 1.25, r * (1 + rnd * 0.4), Math.max(0.4, h));
        else dummy.scale.set(h * (0.85 + 0.3 * rnd), h * (0.85 + 0.3 * rnd), h);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        const j = 0.8 + 0.4 * hash(i * 7 + y);
        color.setRGB(j, j, j);
        mesh.setColorAt(i, color);
      });
      mesh.castShadow = k !== "rock" ? false : true;
      mesh.receiveShadow = false;
      this.stageGroup.add(mesh);
    }
  }

  // ---------------------------------------------------------------- cars
  car(c) {
    let m = this.cars.get(c.id);
    if (m && m.procedural && rallyCarReady()) { this.removeCar(m); m = null; }   // the model just loaded
    if (m && !m.procedural && c.owner && m.pv !== liveryHub.partsVer(c.owner)) { this.removeCar(m); m = null; }   // the driver changed their car parts: rebuild (the kit goes in before the damage shell is read)
    if (!m) {
      if (rallyCarReady()) {
        m = makeModelCar(c.color, c.owner ? liveryHub.partsOf(c.owner) : null);     // the driver's body kit and rims (parts.js / rims.js)
        m.pv = c.owner ? liveryHub.partsVer(c.owner) : 0;
        const num = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ map: numberTexture(c.id, c.color), transparent: true, depthWrite: false }));
        num.position.set(-0.45, 0, 0.848); num.rotation.z = -Math.PI / 2;
        m.group.children[0].add(num); m.num = num;
      } else m = Object.assign(makeCar(c), { procedural: true });
      // reversing lights: white, on only in reverse
      m.rev = new THREE.Group();
      for (const y of [-0.45, 0.45]) {
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.16, 0.07), new THREE.MeshBasicMaterial({ color: 0xffffff }));
        l.position.set(-2.06, y, 0.02); m.rev.add(l);
      }
      m.rev.visible = false; m.group.add(m.rev);
      m.dam = attachDamage(m);
      m.dirt = attachDirt(m, c.id);
      m.livery = attachLivery(m);                      // the driver's livery decals (livery_fx.js; nothing is fetched for a driver with none)
      if (c.owner) liveryHub.bind(m.livery, c.owner);
      this.scene.add(m.group); this.cars.set(c.id, m); this.carGen = (this.carGen || 0) + 1;
    }
    return m;
  }

  // how much of another car's dust this one is driving through, 0..1 (the server's c.in_dust wins when it sends one): within ~30 m
  // behind a car that is moving on loose ground, inside its plume (which widens with distance)
  dustFollow(m, c) {
    if (!(c.v > 6) || !DUSTY_SURF.has(c.surf)) return 0;
    const P = m.group.position;
    let best = 0;
    for (const o of this.cars.values()) {
      if (o === m || !o.group.visible || !(o.fv > 8) || !DUSTY_SURF.has(o.fs)) continue;
      const dx = P.x - o.group.position.x, dy = P.y - o.group.position.y;
      if (dx * dx + dy * dy > 1000) continue;
      const q = o.group.quaternion, fx = 1 - 2 * (q.y * q.y + q.z * q.z), fy = 2 * (q.x * q.y + q.w * q.z);
      const back = -(dx * fx + dy * fy), lat = Math.abs(dx * -fy + dy * fx);
      if (back < 2 || back > 30 || lat > 1.6 + 0.12 * back) continue;
      best = Math.max(best, (1 - back / 30) * (1 - lat / (1.6 + 0.12 * back)));
    }
    return Math.min(1, best * 1.6);
  }

  dropMissing(ids) {
    for (const [id, m] of this.cars) if (!ids.has(id)) { this.removeCar(m); this.cars.delete(id); }
  }

  /** a car leaves the scene: free what was made for it on the GPU (the GLB's geometry and textures are shared, they stay) */
  removeCar(m) {
    this.scene.remove(m.group);
    m.dam?.dispose?.();
    m.livery?.dispose?.();
    const all = (o) => { o.geometry?.dispose(); for (const mt of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) { mt.map?.dispose(); mt.dispose(); } };
    if (m.procedural) m.group.traverse(all);
    else { m.disposeMats?.(); if (m.num) all(m.num); m.rev?.traverse(all); }
  }

  updateCar(c, dt) {
    const m = this.car(c);
    m.group.visible = c.x != null;
    if (!m.group.visible) return;
    m.group.position.set(c.x, c.y, c.z);
    m.group.quaternion.set(c.q[1], c.q[2], c.q[3], c.q[0]);
    m.spin = (m.spin + (c.v || 0) * dt / 0.32) % (Math.PI * 2);
    const ride = c.ride || 0.6;
    for (let k = 0; k < 4; k++) {
      const w = m.wheels[k];
      w.position.z = -0.06 - (0.30 - (c.c?.[k] ?? 0.1));
      w.rotation.z = k < 2 ? (c.st || 0) : 0;
      w.children[0].rotation.y = m.spin;
    }
    m.brake.material.emissiveIntensity = (c.brk || 0) > 0.05 ? 2.5 : 0.25;
    m.dam.update(c, dt);
    m.dirt.update(c, dt, SURF_RGB[c.surf], c.in_dust != null ? c.in_dust : this.dustFollow(m, c), this.wx?.w);
    m.fv = c.v || 0; m.fs = c.surf;
    if (m.rev) m.rev.visible = c.g === -1;
    m.group.children[0].material.opacity = c.status === "finished" || c.parked ? 0.55 : 1;
    // dust, mud and spray (dust.js)
    this.dust.emitCar(m, c, dt, this.camera.position);
    // tyre tracks in lying snow (snow.js)
    if (this.snowTracks.on && this.stage) this.snowTracks.stampCar(m, c, this.H[Math.floor(Math.min(Math.max(c.s || 0, 0), this.stage.n * this.stage.ds) / this.stage.ds) % this.stage.n]);
    else m.trkPrev = null;
  }

  // ---------------------------------------------------------------- cameras
  // the TV director: try a dozen spots ahead of the car, keep the one that sees most of its approach past trees and crests
  pickTV(s) {
    let best = null;
    for (let k = 0; k < 24; k++) {
      const ahead = 30 + Math.random() * 45, sgn = Math.random() < 0.5 ? -1 : 1;
      const base = this.poseAt(s + ahead), e = 0.15 + Math.random() * 1.6, hgt = 1.2 + Math.random() * 2.0;
      const p = this.poseAt(s + ahead, sgn * (base.hw + e));
      const g = this.land.groundZ ? this.land.gridZ?.(p.x, p.y) : null;
      const pos = new THREE.Vector3(p.x, p.y, Math.max(g ?? p.z, p.z) + hgt);
      if (this.forest.nearTrunk(pos, 0.8)) continue;
      let vis = 0, tot = 0;
      for (let q = -110; q <= 10; q += 8) {
        const c = this.poseAt(s + ahead + q), tgt = new THREE.Vector3(c.x, c.y, c.z + 0.8);
        tot++;
        if (!this.forest.lineBlocked(pos, tgt) && !this.land.lineUnder?.(pos, tgt)) vis++;
      }
      const score = vis / tot - hgt * 0.012 + Math.random() * 0.06;
      if (!best || score > best.score) best = { score, s: s + ahead, pos };
    }
    if (!best) { const p = this.poseAt(s + 45, this.poseAt(s + 45).hw + 0.2); best = { s: s + 45, pos: new THREE.Vector3(p.x, p.y, p.z + 1.4) }; }
    return best;
  }

  // keep a camera out of the ground (cuttings, banks)
  clearGround(p, gap = 0.9) {
    const g = this.land?.H ? this.land.groundZ(p.x, p.y) : null;
    if (g != null && p.z < g + gap) p.z = g + gap;
    return p;
  }

  bindOrbit(canvas) {
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button > 2) return;
      drag = { x: e.clientX, y: e.clientY, moved: 0 };
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved < 6) return;
      if (this.camMode === "free") {
        this.free.yaw += dx * 0.006;
        this.free.pitch = Math.max(-1.5, Math.min(1.5, this.free.pitch - dy * 0.005));
        return;
      }
      this.takeOrbit();
      this.orbit.yaw += dx * 0.006;
      this.orbit.pitch = Math.max(0.04, Math.min(1.5, this.orbit.pitch - dy * 0.005));
    });
    const up = (e) => { if (drag && drag.moved < 6 && e.type === "pointerup") this.pick(e, canvas); drag = null; };
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      if (this.camMode === "free") {
        const factor = Math.exp(e.deltaY * 0.0012);
        this.free.speed = Math.max(2, Math.min(600, this.free.speed * (factor > 1 ? 1.15 : 1 / 1.15)));
        return;
      }
      this.takeOrbit();
      this.orbit.dist = Math.max(4, Math.min(600, this.orbit.dist * Math.exp(e.deltaY * 0.0012)));
    }, { passive: false });
  }

  // start (or extend) a manual orbit, beginning from wherever the camera is now so nothing jumps
  takeOrbit() {
    const now = performance.now();
    if (!this.orbiting() && this.focus) {
      const d = this.camera.position.clone().sub(this.focus.group.position);
      const r = Math.max(4, Math.min(600, d.length()));
      this.orbit = { yaw: Math.atan2(d.y, d.x), pitch: Math.max(0.04, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, d.z / r))))), dist: r };
      this.camera.fov = 62; this.camera.updateProjectionMatrix();
    }
    this.manualUntil = now + 12000;
  }

  orbiting() { return this.camMode === "orbit" || performance.now() < this.manualUntil; }

  pick(e, canvas) {   // click a car to watch it
    if (!this.onPick) return;
    const r = canvas.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), this.camera);
    let best = null, bd = 1e9;
    for (const [id, m] of this.cars) {
      if (!m.group.visible) continue;
      const d = ray.ray.distanceToPoint(m.group.position);
      const range = m.group.position.distanceTo(this.camera.position);
      if (d < Math.max(2.2, range * 0.02) && range < bd) { bd = range; best = id; }
    }
    if (best != null) this.onPick(best);
  }

  setCam(mode) {
    this.camMode = mode;
    this.manualUntil = 0;
    if (mode === "orbit") this.orbit = { yaw: this.focus ? this.focus.group.rotation.z + Math.PI * 1.25 : 0, pitch: 0.45, dist: 18 };
    if (mode === "free") {
      if (!this.free.position) this.free.position = this.camera.position.clone();
      else this.free.position.copy(this.camera.position);
      const d = this.camera.getWorldDirection(new THREE.Vector3());
      this.free.yaw = Math.atan2(d.y, d.x);
      this.free.pitch = Math.max(-1.5, Math.min(1.5, Math.asin(Math.max(-1, Math.min(1, d.z)))));
    }
    this.tv = null;
    this.camera.fov = 62;
    this.camera.updateProjectionMatrix();
  }

  /** keep the frame rate: when frames take clearly longer than the cap allows for a couple of seconds, draw at a lower
   *  resolution (down to 0.6 of the screen's). If that did not make the frames any quicker the GPU was not what was slow
   *  (a busy CPU, a stalled tab): the resolution goes back and is left alone for a minute (longer each time). When the rate has held for a
   *  while, one step back up is tried, less and less often if the steps up do not hold. The first seconds of a page or
   *  a stage (shaders compiling, models loading) do not count. */
  pace(cap) {
    const P = this.perf, now = performance.now(), gap = now - P.last;
    P.last = now;
    if (P.fixed || gap > 250 || gap <= 0 || now < P.hold) { P.slow = P.good = 0; return; }
    P.ema = P.ema ? P.ema + (gap - P.ema) * 0.08 : gap;
    const want = 1000 / (cap || 60), s = gap / 1000;
    if (P.ema > want * 1.25) { P.slow += s; P.good = 0; } else if (P.ema < want * 1.08) { P.good += s; P.slow = Math.max(0, P.slow - 2 * s); } else P.good = 0;
    let pr = P.pr;
    if (P.trial && now > P.trial.t) {                             // a step down, a moment later: did it help?
      const helped = P.ema < P.trial.ema * 0.9;
      if (!helped) { pr = P.trial.pr; P.back = Math.min(600000, (P.back || 30000) * 2); P.hold = now + P.back; }     // 1, 2, 4 ... 10 minutes
      P.trial = null;
    } else if (!P.trial && P.slow > 2.5 && pr > 0.6 * P.max) {
      P.trial = { pr, ema: P.ema, t: now + 2500 };
      pr = Math.max(0.6 * P.max, pr * Math.max(0.7, Math.min(0.9, want / P.ema)));
      if (now - P.tried < 10000) P.wait = Math.min(240, P.wait * 2);    // the last step up did not hold: ask less often
    } else if (!P.trial && P.good > P.wait && pr < P.max) { pr = Math.min(P.max, pr * 1.12); P.tried = now; }
    if (pr !== P.pr) { P.pr = pr; P.slow = P.good = 0; P.ema = 0; this.renderer.setPixelRatio(pr); this.resize(); }
  }

  frame(dt, focusCar, cap) {
    this.pace(cap);
    const m = focusCar ? this.cars.get(focusCar.id) : null;
    this.focus = m && m.group.visible ? m : null;
    const cam = this.camera;
    if (this.focus) {
      const g = this.focus.group, P = g.position;
      const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(g.quaternion);
      const flat = new THREE.Vector3(fwd.x, fwd.y, 0).normalize();
      const k = 1 - Math.exp(-dt * 6);
      if (this.camMode === "free") {
        if (!this.free.position) this.free.position = cam.position.clone();
        const cp = Math.cos(this.free.pitch);
        const forward = new THREE.Vector3(Math.cos(this.free.yaw) * cp, Math.sin(this.free.yaw) * cp, Math.sin(this.free.pitch));
        const right = new THREE.Vector3(-Math.sin(this.free.yaw), Math.cos(this.free.yaw), 0);
        const move = new THREE.Vector3();
        if (this.freeKeys.has("w") || this.freeKeys.has("arrowup")) move.add(forward);
        if (this.freeKeys.has("s") || this.freeKeys.has("arrowdown")) move.sub(forward);
        if (this.freeKeys.has("d") || this.freeKeys.has("arrowright")) move.add(right);
        if (this.freeKeys.has("a") || this.freeKeys.has("arrowleft")) move.sub(right);
        if (this.freeKeys.has("e") || this.freeKeys.has(" ")) move.z += 1;
        if (this.freeKeys.has("q") || this.freeKeys.has("shift")) move.z -= 1;
        if (move.lengthSq()) move.normalize().multiplyScalar(this.free.speed * dt);
        this.free.position.add(move);
        cam.position.copy(this.free.position);
        cam.up.set(0, 0, 1);
        cam.lookAt(this.free.position.clone().add(forward));
        cam.fov = 62;
        cam.updateProjectionMatrix();
        this.camPos.copy(cam.position);
        this.camLook.copy(this.free.position).add(forward);
      } else if (this.orbiting()) {
        const o = this.orbit, cp = Math.cos(o.pitch);
        const want = new THREE.Vector3(P.x + Math.cos(o.yaw) * cp * o.dist, P.y + Math.sin(o.yaw) * cp * o.dist, P.z + 0.6 + Math.sin(o.pitch) * o.dist);
        cam.position.copy(this.clearGround(want));
        cam.up.set(0, 0, 1);
        cam.lookAt(P.x, P.y, P.z + 0.6);
        if (cam.fov !== 62) { cam.fov = 62; cam.updateProjectionMatrix(); }
        this.camPos.copy(want); this.camLook.copy(P);
      } else if (this.camMode === "chase") {
        const want = P.clone().addScaledVector(flat, -7.5).add(new THREE.Vector3(0, 0, 2.7));
        if (this.camPos.distanceTo(want) > 40) this.camPos.copy(want);
        this.camPos.lerp(want, k);
        this.camLook.lerp(P.clone().addScaledVector(flat, 3).add(new THREE.Vector3(0, 0, 0.9)), 1 - Math.exp(-dt * 10));
        if (this.camLook.distanceTo(P) > 30) this.camLook.copy(P);
        this.clearGround(this.camPos, 0.7);
        // and out of the road itself (on a steep landing slope the road behind the car is metres higher)
        if (focusCar.s != null && this.stage) {
          const rz = this.poseAt(focusCar.s - 7.5).z + 1.6;
          if (this.camPos.z < rz) this.camPos.z = rz;
        }
        // a bank or crest between camera and car: come in closer and higher until it can see the car again
        const eye = new THREE.Vector3(P.x, P.y, P.z + 0.9), close = new THREE.Vector3(P.x, P.y, P.z + 3.2).addScaledVector(flat, -3.5);
        for (let k = 0; k < 6 && this.land.H && this.land.lineUnder(this.camPos, eye); k++) this.camPos.lerp(close, 0.3);
        cam.position.copy(this.camPos);
        cam.up.set(0, 0, 1);
        cam.lookAt(this.camLook);
      } else if (this.camMode === "bonnet") {
        cam.position.copy(new THREE.Vector3(0.05, 0, 0.86).applyQuaternion(g.quaternion).add(P));
        cam.up.copy(new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion));
        cam.lookAt(new THREE.Vector3(20, 0, 0.3).applyQuaternion(g.quaternion).add(P));
      } else if (this.camMode === "heli") {
        const want = P.clone().addScaledVector(flat, -26).add(new THREE.Vector3(14, 0, 30).applyAxisAngle(new THREE.Vector3(0, 0, 1), 0));
        if (this.camPos.distanceTo(want) > 120) this.camPos.copy(want);
        this.camPos.lerp(want, 1 - Math.exp(-dt * 1.5));
        this.clearGround(this.camPos, 4);
        cam.position.copy(this.camPos);
        cam.up.set(0, 0, 1);
        cam.lookAt(P);
      } else if (this.camMode === "trackside" && this.stage) {
        const s = focusCar.s ?? 0, L = this.stage.lap_length || this.stage.n * this.stage.ds;
        const rel = this.tv ? (this.stage.loop ? ((s - this.tv.s) % L + L * 1.5) % L - L / 2 : s - this.tv.s) : 0;
        if (!this.tv || rel > 12 || rel < -120 || P.distanceTo(this.tv.pos) > 160) this.tv = this.pickTV(s);
        // a tree came between the camera and the car for a while: cut to another spot
        const tgt = new THREE.Vector3(P.x, P.y, P.z + 0.7);
        this.tv.blocked = this.forest.lineBlocked(this.tv.pos, tgt) ? (this.tv.blocked || 0) + dt : 0;
        if (this.tv.blocked > 1.2) this.tv = this.pickTV(s);
        cam.position.copy(this.tv.pos);
        cam.up.set(0, 0, 1);
        cam.lookAt(P);
        const d = P.distanceTo(this.tv.pos);
        cam.fov = Math.max(14, Math.min(60, 2 * Math.atan(6 / d) * 57.3));
        cam.updateProjectionMatrix();
      }
      // shadows follow the car
      this.sun.position.copy(P).add(new THREE.Vector3(-60, -40, 110));
      this.sun.target.position.copy(P);
    } else if (this.stage) {
      // nobody on the stage: drift over the start line
      const p = this.poseAt(this.stage.start_s + 20), t = performance.now() / 9000;
      cam.position.set(p.x + Math.cos(t) * 40, p.y + Math.sin(t) * 40, p.z + 22);
      cam.up.set(0, 0, 1);
      cam.lookAt(p.x, p.y, p.z);
      this.sun.position.set(p.x - 60, p.y - 40, p.z + 110);
      this.sun.target.position.set(p.x, p.y, p.z);
    }
    this.sky.position.copy(cam.position);
    const fp = this.focus ? this.focus.group.position : null;
    this.forest.update(cam.position, fp);
    this.land.update?.(cam.position);
    this.wx.update(dt, cam);
    this.dust.update(dt, this.camera, this.sun, this.hemi, this.scene.fog, this.renderer);
    this.snowTracks.flush();
    this.renderer.render(this.scene, cam);
  }
}

// ---------------------------------------------------------------- models
function colored(geo, rgb) {
  const n = geo.attributes.position.count, c = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { c[3 * i] = rgb[0]; c[3 * i + 1] = rgb[1]; c[3 * i + 2] = rgb[2]; }
  geo.setAttribute("color", new THREE.BufferAttribute(c, 3));
  return geo.index ? geo.toNonIndexed() : geo;
}

function taper(geo, sx, sy, dx) {
  // shrink the top face of a box (a cabin with sloped glass)
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getZ(i) > 0) { p.setX(i, p.getX(i) * sx + dx); p.setY(i, p.getY(i) * sy); }
  geo.computeVertexNormals();
  return geo;
}

function treeGeoms() {
  // unit height (scaled by the tree's height), canopy radius ~0.2
  const trunk = (r, h, rgb) => colored(new THREE.CylinderGeometry(r * 0.7, r, h, 6).rotateX(Math.PI / 2).translate(0, 0, h / 2), rgb);
  const cone = (r, h, z, rgb) => colored(new THREE.ConeGeometry(r, h, 7).rotateX(Math.PI / 2).translate(0, 0, z + h / 2), rgb);
  const pine = mergeGeometries([trunk(0.018, 0.5, [0.30, 0.20, 0.12]), cone(0.13, 0.42, 0.32, [0.09, 0.22, 0.11]),
    cone(0.10, 0.36, 0.52, [0.11, 0.26, 0.13]), cone(0.065, 0.26, 0.74, [0.13, 0.30, 0.15])]);
  const spruce = mergeGeometries([trunk(0.015, 0.3, [0.28, 0.19, 0.12]), cone(0.11, 0.5, 0.16, [0.06, 0.17, 0.10]),
    cone(0.085, 0.42, 0.42, [0.07, 0.20, 0.11]), cone(0.055, 0.32, 0.68, [0.08, 0.23, 0.12])]);
  const leaf = colored(new THREE.IcosahedronGeometry(0.13, 1).scale(1, 1, 1.4).translate(0, 0, 0.7), [0.38, 0.50, 0.20]);
  const leaf2 = colored(new THREE.IcosahedronGeometry(0.09, 1).translate(0.06, 0.04, 0.85), [0.44, 0.56, 0.24]);
  const birch = mergeGeometries([trunk(0.018, 0.75, [0.86, 0.85, 0.80]), leaf, leaf2]);
  const rock = colored(new THREE.DodecahedronGeometry(0.75, 0).scale(1, 0.85, 0.75).translate(0, 0, 0.3), [0.45, 0.44, 0.42]);
  return { pine, spruce, birch, rock };
}

function numberTexture(num, color) {
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const x = c.getContext("2d");
  x.fillStyle = "#ffffff"; x.beginPath(); x.arc(64, 64, 58, 0, 7); x.fill();
  x.fillStyle = "#0b0d12"; x.font = "900 72px Titillium Web, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle";
  x.fillText(String(num), 64, 70);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function makeCar(c) {
  const group = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.45, metalness: 0.25, transparent: true });
  const dark = new THREE.MeshStandardMaterial({ color: 0x15181d, roughness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0c1118, roughness: 0.15, metalness: 0.6 });
  // body: a hatchback in two boxes, low and wide, with a wing
  const body = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.78, 0.62), paint);
  body.position.set(0, 0, -0.14);
  body.castShadow = true;
  group.add(body);
  const cab = new THREE.Mesh(taper(new THREE.BoxGeometry(2.2, 1.6, 0.56), 0.72, 0.84, -0.12), glass);
  cab.position.set(-0.35, 0, 0.43); cab.castShadow = true;
  group.add(cab);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1.32, 0.08), paint);
  roof.position.set(-0.47, 0, 0.73); group.add(roof);
  const bonnet = new THREE.Mesh(taper(new THREE.BoxGeometry(1.2, 1.7, 0.16), 0.8, 0.95, -0.1), paint);
  bonnet.position.set(1.35, 0, 0.21); bonnet.castShadow = true; group.add(bonnet);
  const num = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9), new THREE.MeshBasicMaterial({ map: numberTexture(c.num === 1 ? c.id : c.id, c.color), transparent: true }));
  num.position.set(-0.45, 0, 0.78); num.rotation.z = -Math.PI / 2; group.add(num);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.6, 0.06), dark);
  wing.position.set(-1.95, 0, 0.62); group.add(wing);
  for (const s of [-0.6, 0.6]) { const st = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.06, 0.3), dark); st.position.set(-1.9, s, 0.48); group.add(st); }
  const bump = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.8, 0.3), dark); bump.position.set(2.0, 0, -0.32); group.add(bump);
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff6d8, emissiveIntensity: 1.5 });
  for (const s of [-0.55, 0.55]) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.34, 0.14), lamp); l.position.set(2.0, s, 0.0); group.add(l); }
  for (const s of [-0.25, 0.25]) { const l = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.06, 12), lamp); l.rotation.z = Math.PI / 2; l.position.set(2.1, s, -0.12); group.add(l); }
  const brake = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.5, 0.1), new THREE.MeshStandardMaterial({ color: 0x400000, emissive: 0xff2020, emissiveIntensity: 0.25 }));
  brake.position.set(-2.01, 0, 0.12); group.add(brake);
  const tyre = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
  const rim = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.4, metalness: 0.7 });
  const wheels = [];
  for (const [x, y] of [[1.2, 0.78], [1.2, -0.78], [-1.32, 0.78], [-1.32, -0.78]]) {
    const w = new THREE.Group();
    const spin = new THREE.Group();
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.24, 18), tyre);
    const r = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.25, 6), rim);
    t.castShadow = true;
    spin.add(t, r);
    w.add(spin);
    w.position.set(x, y, -0.3);
    group.add(w);
    wheels.push(w);
  }
  return { group, wheels, spin: 0, brake };
}
