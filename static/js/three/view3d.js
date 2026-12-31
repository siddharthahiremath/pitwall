// ============================================================ PITWALL 3D (three.js, ES module)
// The main view. Reads app state from ../store.js (S.track, S.latest, S.selected, S.clock, S.race, S.opts) and reports
// what the director sees through emit("director"/"flash"); the overlays themselves live in js/ui/broadcast.js.
// Sim (x, y) -> three (x, 0, -y), y up; sim heading h -> rotation.y = h. Car model forward = +x.
// Car: "F1 NOVA", an original fully rigged car by a friend of the project (wheels, Ackermann steering, DRS, the internals);
// baked into LODs by tools_web/export_nova.py, rigged in js/three/nova.js.
// The standard asphalt map is baked from race telemetry. Broadcast follows the current layout.
import { trafficSurface } from "./traffic.js";
import { altitude, slope, contacts, contour, meadow, embankments } from "./relief.js";
import { pitRibbon } from "./racing-surface.js";
import { solarTime } from "./cycle.js";
import { materialNoise as GLSL_NOISE } from "./surfaces.js";
import { transmission } from "../sound/model.js";
import { plankSparks } from "../road-contact.js";
import { decisionFor, drawDecision, drawDecisionReadout } from "../ui/decisions.js";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";
import { clone as skClone } from "three/addons/utils/SkeletonUtils.js";
import { spectatorBanks } from "./spectators.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SensorPass } from "./sensor.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { S, interpCars, renderTime, select, emit, on, serverNow } from "../store.js";
import { liveryTexture } from "./livery.js";
import { gestures } from "../gestures.js";
import { loadNova, novaReady, novaLodArrived, buildNova, novaLod, carShadows, poseNova, setXray, NOVA, PAINT } from "./nova.js";
import { barrierPlan, boardSpan } from "./barriers.js";
import { carDatum } from "./ride.js";
import { fixedCamera, hoverCamera, drawMarks } from "./fixed-camera.js";
import { shadowGeometry } from "./shadow-geometry.js";
import { prefs as gfx, onGraphics, sceneMode, uhdSize } from "../graphics.js";

const CAMS = [
  ["auto", "Director"], ["chase", "Chase"], ["tv", "TV"], ["heli", "Heli"],
  ["tcam", "T-cam"], ["cockpit", "Onboard"], ["wheel", "Wheel"], ["orbit", "Orbit"],
  ["hover", "Hover"], ["fixed", "Fixed"],
];
const TYRE_HEX = { soft: 0xff2a2a, medium: 0xffd21f, hard: 0xf4f4f4, inter: 0x38c96b, wet: 0x3d8bff };
const TIER=gfx.tier;
const MOBILE = TIER==="low"; // Also used by low-core-count desktops.
const BALANCED = TIER==="medium";
// Circuit geometry, weather and the clock are shared across quality levels.
const PQ = new URLSearchParams(location.search);
const MODE = sceneMode(PQ), PHOTO = MODE !== "standard";
const [PH, hyper, broadcast, finish, nightCircuit, fans, service, visor] = await Promise.all([
  PHOTO ? import("./photoreal.js") : null,
  MODE === "hyper" || MODE === "broadcast" ? import("./hyper.js") : null,
  MODE === "broadcast" ? import("./broadcast.js") : null,
  PHOTO ? import("./race-finish.js") : null,
  MODE === "broadcast" ? import("./night-circuit.js") : null,
  PHOTO ? import("./audience.js") : null,
  MODE === "broadcast" ? import("./pit-crew.js") : null,
  MODE === "broadcast" ? import("./visor.js") : null,
]);
const pnum = (k, d) => { const v = parseFloat(PQ.get(k)); return Number.isFinite(v) ? v : d; };
const v3 = { on: false, cam: "auto", shot: "tv", built: false, cars: new Map(), orbit: { yaw: 0.8, pitch: 0.55, dist: 40 } };
v3.puddles = new Map();
window.v3 = v3;
v3.setCam = (k) => setCam(k); v3.set3d = (on) => set3d(on);
let renderer, composer, scene, camera, sky, sunLight, carProto = null, tvCams = [], gantryLights = [];
let smooth = null, lastT = performance.now();
const TIME = { value: 0 };          // shared shader clock (flags, clouds)
let fx = null;
const stage = document.getElementById("stage");

// ---------------------------------------------------------- DOM: the canvas only (overlays are js/ui/broadcast.js)
let T = S.track;
on("track", (g) => {
  if (g === T) return;
  T = g;
  if (v3.built) {
    resetDirector();
    disposeCircuit();
    buildCircuit();
    applyQuality();
  }
});
const canvas = Object.assign(document.createElement("canvas"), { id: "world3d", hidden: true });
stage.append(canvas);

function set3d(on) {
  v3.on = on;
  canvas.hidden = !on;
  if (decisionCanvas) decisionCanvas.hidden = true;
  if (on && !v3.built && T) build();
  window.dispatchEvent(new Event("resize"));
}
// Dragging takes a manual orbit. Zooming a chase shot keeps following the car.
const still = fixedCamera((x, z) => altitude(x, z));   // stands over the circuit and follows nobody
const hover = hoverCamera((x, z) => altitude(x, z));   // floats along above the selected car
const OVERHEAD = ["fixed", "hover"];
v3.resetView = () => { if (v3.cam === "fixed") still.reset(); else if (v3.cam === "hover") hover.reset(); };
const FIXED = ["chase", "tv", "heli", "cockpit", "tcam", "wheel", ...OVERHEAD];
if (broadcast) FIXED.push("rear");
function setCam(k) {
  k = k === "orbit" || FIXED.includes(k) ? k : "auto";
  if (k === "orbit" && v3.cam !== "orbit") smooth = null;
  if (k === "orbit") director.manual = performance.now() + 12000;
  if (k !== v3.cam) { director.until = 0; smooth = null; }
  if (k !== "orbit") v3.orbit.px = v3.orbit.pz = 0;   // a two-finger slide only lasts while you're orbiting
  if (!OVERHEAD.includes(k) && FIXED.includes(k)) director.shot = k;
  v3.cam = k;
  emit("cam", k);
}

let chaseScale = 1, chaseGoal = 1, pinchingChase = false;
function zoomChase(factor) {
  if (curShot() !== "chase" || S.selected == null) return false;
  if (v3.cam === "auto") setCam("chase");
  chaseGoal = THREE.MathUtils.clamp(chaseGoal * factor, 0.8, 4);
  return true;
}
// Orbit keeps its own distance and two-finger pan independent of Chase.
const zoomOrbit = (k) => { v3.orbit.dist = Math.max(7, Math.min(3000, v3.orbit.dist * k)); };
let turning = false;
gestures(canvas, {
  start(e) { pinchingChase = false; turning = e.shiftKey; },
  drag(dx, dy, moved) {
    // Ignore the trailing finger while lifting out of a pinch.
    if (pinchingChase || moved < 6) return;
    if (v3.cam === "hover") return hover.turn(dx, dy);
    if (v3.cam === "fixed") return turning ? still.turn(dx, dy) : still.slide(dx, dy, canvas.clientHeight);
    setCam("orbit");
    v3.orbit.yaw -= dx * 0.006; v3.orbit.pitch = Math.max(0.04, Math.min(1.5, v3.orbit.pitch + dy * 0.005));
  },
  pinch(k, x, y, dx, dy) {
    if (v3.cam === "hover") return hover.zoom(1 / k);
    if (v3.cam === "fixed") {
      still.slide(dx, dy, canvas.clientHeight);
      return still.zoom(1 / k, x, y, canvas.clientWidth, canvas.clientHeight);
    }
    if (zoomChase(1 / k)) { pinchingChase = true; return; }
    setCam("orbit");
    director.manual = performance.now() + 12000;
    zoomOrbit(1 / k);
    // slide on the ground plane, relative to the way the camera faces; a finger-width moves about a tenth of the view
    const o = v3.orbit, s = Math.max(v3.orbit.dist, 7) * 0.0025, c = Math.cos(o.yaw), n = Math.sin(o.yaw);
    o.px = (o.px || 0) + (-dx * n - dy * c) * s;   // the ground follows the fingers
    o.pz = (o.pz || 0) + (dx * c - dy * n) * s;
    const lim = (v3.center?.span || 2000) * 0.6;
    o.px = Math.max(-lim, Math.min(lim, o.px)); o.pz = Math.max(-lim, Math.min(lim, o.pz));
  },
  tap: (e) => pick(e),
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const factor = Math.exp(e.deltaY * 0.0012);
  if (v3.cam === "hover") return hover.zoom(factor);
  if (v3.cam === "fixed") {
    const r = canvas.getBoundingClientRect();
    return still.zoom(factor, e.clientX - r.left, e.clientY - r.top, r.width, r.height);
  }
  if (zoomChase(factor)) return;
  setCam("orbit");
  zoomOrbit(factor);
}, { passive: false });
canvas.addEventListener("dblclick", () => v3.resetView());

const ray = new THREE.Raycaster();
function pick(e) {   // click a car to follow it
  if (!camera) return;
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, -(e.clientY - r.top) / r.height * 2 + 1), camera);
  let best = null, bd = 1e9;
  for (const [id, m] of v3.cars) {
    const d = ray.ray.distanceToPoint(m.g.position.clone().add(new THREE.Vector3(0,0.6,0)));
    const range = m.g.position.distanceTo(camera.position);
    if (d < Math.max(2.5, range * 0.02) && range < bd) { bd = range; best = id; }
  }
  if (best != null) { select(best, "user"); director.until = 0; v3.orbit.px = v3.orbit.pz = 0; }   // locks the camera on it (see runDirector)
}

// ---------------------------------------------------------- textures (procedural, cached)
function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// Blend the fine grit in one pixel buffer instead of submitting 240,000
// tiny canvas draws and parsing a different CSS colour for every speck.
function scatter(ctx, w, h, draw) {
  const image = ctx.getImageData(0, 0, w, h), d = image.data;
  draw((width, height, r, g, b, alpha) => {
    const x = Math.floor(Math.random() * w), y = Math.floor(Math.random() * h);
    for (let j = y; j < y + height && j < h; j++) {
      for (let i = x; i < x + width && i < w; i++) {
        const k = (j * w + i) * 4;
        d[k] += (r - d[k]) * alpha;
        d[k + 1] += (g - d[k + 1]) * alpha;
        d[k + 2] += (b - d[k + 2]) * alpha;
      }
    }
  });
  ctx.putImageData(image, 0, 0);
}

function gravel(ctx, w, h) {
  ctx.fillStyle = "#9c8c70"; ctx.fillRect(0, 0, w, h);
  scatter(ctx, w, h, dot => {
    for (let i = 0; i < 40000; i++) {
      const v = Math.random() - 0.5, c = v > 0 ? 255 : 0;
      dot(2, 2, c, c, c, Math.abs(v) * 0.45);
    }
  });
}

// ---------------------------------------------------------- geometry helpers
const P = (x, y, h = 0) => new THREE.Vector3(x, h, -y);
function offset(pts, i, d) {   // point i of a closed polyline pushed sideways by d (left = +)
  const n = pts.length, a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
  const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
  return [pts[i][0] - dy / L * d, pts[i][1] + dx / L * d];
}
// strip along the centreline between lateral offsets d0..d1, with uv = (s * su, lat * sv) and optional rubber uv
function strip(cl, sArr, L, d0, d1, h0, h1, { su = 1, sv = 1, rub = false, mask = null, edge0, edge1, divisions=1, bend=false } = {}) {
  if (bend && nightCircuit) {
    [sArr,edge0,edge1,mask]=nightCircuit.bendRibbon(cl,sArr,L,edge0 || cl.map((_,i)=>offset(cl,i,d0)),
      edge1 || cl.map((_,i)=>offset(cl,i,d1)),mask);
  }
  const pos = [], uv = [], uvR = [], idx = [], n = bend && nightCircuit ? sArr.length : cl.length;
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const j = i % n, s = i === n ? L : sArr[j];
    const a = edge0 ? edge0[j] : offset(cl, j, d0), b = edge1 ? edge1[j] : offset(cl, j, d1);
    // Keep the chord error across a banked road below tyre deflection.
    for(let u=0;u<=divisions;u++,k++) {
      const t=u/divisions, lat=d0+(d1-d0)*t;
      pos.push(a[0]+(b[0]-a[0])*t,h0+(h1-h0)*t,-a[1]-(b[1]-a[1])*t);
      uv.push(s*su,lat*sv);
      if(rub) uvR.push(s/L,(lat+10)/20);
      if(u===divisions || i===n || (mask && !mask[j])) continue;
      const next=k+divisions+1;
      if(d0>d1) idx.push(k,k+1,next,k+1,next+1,next);
      else idx.push(k,next,k+1,k+1,next,next+1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.userData.stripWidth=divisions+1;
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  if (rub) g.setAttribute("uvR", new THREE.Float32BufferAttribute(uvR, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function wallGeo(pts, h0, h1, uScale, closed = true, start=0) {   // vertical band along a polyline (closed: a loop), uv u = arc length
  const pos = [], uv = [], idx = [], n = pts.length, last = closed ? n : n - 1;
  let s = 0;
  for (let i = 0; i <= last; i++) {
    const p = pts[i % n];
    if (i) s += Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]);
    pos.push(p[0], h0, -p[1], p[0], h1, -p[1]);
    uv.push(start+s*uScale, 0, start+s*uScale, 1);
    if (i < last) { const a = 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const std = (o) => new THREE.MeshStandardMaterial(o);
// The pit lane leaves and rejoins the track by crossing the barrier line (walls at +-WALL, the lane at -36 m), so the
// barrier needs a gap wherever the lane runs through it. pitNear(T) -> (p) => true for a point on or right beside the lane.
function pitNear(T, clear = 9) {
  const pp = T.pit && T.pit.path;
  if (!pp || pp.length < 2) return () => false;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pp) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  return (p) => {
    if (p[0] < x0 - clear || p[0] > x1 + clear || p[1] < y0 - clear || p[1] > y1 + clear) return false;
    for (let i = 0; i < pp.length - 1; i++) {   // distance to each lane segment
      const a = pp[i], b = pp[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2));
      if (Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < clear) return true;
    }
    return false;
  };
}
// a closed wall polyline split into the open runs that don't cross the pit lane ([[pts, closed]])
function wallRuns(w, near) {
  const n = w.length, cut = w.map(near);
  if (!cut.some(Boolean)) return [[w, true]];
  const runs = [], s0 = cut.indexOf(true);   // start walking at a gap so no run wraps past the seam
  let cur = [];
  for (let k = 1; k <= n; k++) {
    const i = (s0 + k) % n;
    if (cut[i]) { if (cur.length > 1) runs.push([cur, false]); cur = []; } else cur.push(w[i]);
  }
  if (cur.length > 1) runs.push([cur, false]);
  return runs;
}
// give a material a world-space position varying (vWP) and noise functions; frag(src) is spliced after map sampling
function worldShader(mat, frag, { instanced = false } = {}) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWP;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\n" + (instanced
        ? "vWP = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;"
        : "vWP = (modelMatrix * vec4(transformed, 1.0)).xyz;"));
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWP;" + GLSL_NOISE)
      .replace("#include <map_fragment>", "#include <map_fragment>\n" + frag);
  };
  return mat;
}
// Keep paint in front of asphalt at long range. A unit slope bias
// brings a grazing surface a whole pixel forward. Several such units
// let a white line or the road cut through the bottom of a tyre.
function layer(m,k) {
  if (!m.transparent) broadcast.markTrack(m);
  return Object.assign(m, { polygonOffset: true, polygonOffsetFactor: -0.036 * k, polygonOffsetUnits: -k });
}

// ---------------------------------------------------------- build the world
function buildLighting() {
  v3.built = true;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.setPixelRatio(MOBILE ? Math.min(1.25, window.devicePixelRatio || 1) : Math.min(2, Math.max(1, window.devicePixelRatio || 1)));
  const gl = renderer.getContext();
  uhdLimit = Math.min(renderer.capabilities.maxTextureSize, gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),
    ...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = PHOTO && !hyper ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;   // AgX keeps saturated highlights from clipping to cartoon colours
  renderer.toneMappingExposure = hyper ? 0.89 : PHOTO ? 0.72 : 0.66;
  scene = new THREE.Scene();
  // Hyper updates transforms once after all animation, before any camera pass.
  if (hyper) scene.matrixWorldAutoUpdate = false;
  scene.matrixAutoUpdate = false;   // fixed origin: avoid forcing every descendant dirty on every pass
  camera = new THREE.PerspectiveCamera(60, 1, 0.1, 9000);
  v3.camera = camera;   // the sound's listener (js/sound/index.js)

  setLighting();
  shadowGeometry(renderer,scene,camera,v3,secondaryCrew);
}

// A single continuous rig avoids swapping shader programs at sunset.
function setLighting() {
  const root=new THREE.Group();
  root.name="Race sky";
  scene.add(root);
  const rig=v3.rig=broadcast.lighting(renderer,root);
  sky=rig.sky;
  sunLight=rig.key;
  scene.environment=root.environment;
  sunLight.shadow.mapSize.set(gfx.shadowRes,gfx.shadowRes);
  v3.shadows=hyper.shadowRanges(root,sunLight,TIER!=="high",true);
}

let circuit = [];
function disposeCircuit() {
  const assets = new Set();
  v3.mist?.reset();
  v3.grass?.dispose();
  v3.horizon?.dispose();
  v3.horizon=null;
  v3.grass = v3.trees = null;
  for (const root of circuit) {
    scene.remove(root);
    root.traverse(o => {
      if (o.isInstancedMesh) assets.add(o);
      if (o.geometry) assets.add(o.geometry);
      for (const m of [].concat(o.material || [])) {
        if (assets.has(m)) continue;
        assets.add(m);
        for (const t of Object.values(m)) if (t?.isTexture) assets.add(t);
      }
    });
  }
  for (const asset of assets) asset.dispose();
  crews.clear();
  tvCams.length = gantryLights.length = pendingSparks.length = 0;
}

function buildCircuit() {
  const first = scene.children.length;
  seed = T.scenery_seed || 11;
  const cl = T.centerline, n = cl.length, L = T.length, hw = T.half_width, kerb = T.kerb, W = T.wall;
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
  for (const [x, y] of cl) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  const cx = (minx + maxx) / 2, cy = (miny + maxy) / 2, span = Math.max(maxx - minx, maxy - miny);
  v3.center = { cx, cy, span, minx, maxx, miny, maxy };
  // aerial perspective: the far scenery melts into the horizon haze
  scene.fog = new THREE.FogExp2(0xc3d2e0, Math.sqrt(1.1) / (span * 1.9));
  WX.fog0 = scene.fog.density;
  // coarse lookup to keep scenery off the circuit
  const grid = new Map(), GS = 40;
  const addPt = (x, y) => { const k = Math.floor(x / GS) + "," + Math.floor(y / GS); (grid.get(k) || grid.set(k, []).get(k)).push([x, y]); };
  for (let i = 0; i < n; i += 2) addPt(cl[i][0], cl[i][1]);
  if (T.pit && T.pit.path) for (const p of T.pit.path) addPt(p[0], p[1]);
  const clearOf = (x, y, d) => {
    const gx = Math.floor(x / GS), gy = Math.floor(y / GS), r = Math.ceil(d / GS);
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) for (const p of grid.get((gx + a) + "," + (gy + b)) || []) if (Math.hypot(p[0] - x, p[1] - y) < d) return false;
    return true;
  };

  nightCircuit?.lightBoxes(T.pit?.boxes);
  if (broadcast) v3.night = broadcast.circuit(scene, T, offset, clearOf, v3.reflection, v3.motion);

  // ground: one huge grass plane; the shader breaks up tiling (meadow greens and patches of straw)
  const grassTex = PHOTO ? null : canvasTex(512, 512, (x, w, h) => {
    x.fillStyle = "#56813a"; x.fillRect(0, 0, w, h);
    scatter(x, w, h, dot => {
      for (let i = 0; i < 60000; i++) {
        const g = 60 + Math.random() * 90;
        dot(1, Math.round(1 + Math.random() * 3), g * 0.5, g, g * 0.28, 0.18 + Math.random() * 0.2);
      }
    });
  });
  const grassMat = PHOTO ? PH.grassMaterial(!!broadcast,T.scenery_seed) : worldShader(std({ map: grassTex, roughness: 0.97 }), `
    vec2 wp = vWP.xz;
    vec3 g = mix(texture2D(map, wp * 0.11).rgb, texture2D(map, wp * 0.017).rgb, 0.45) / max(sampledDiffuseColor.rgb, vec3(0.001));
    float meadow = fbm(wp * 0.012 + 3.0);
    float clump = fbm(wp * 0.085);
    g *= mix(0.68, 1.18, meadow) * mix(0.82, 1.16, clump);
    g *= mix(vec3(0.84, 1.0, 1.06), vec3(1.65, 1.1, 0.78), smoothstep(0.43, 0.72, meadow + 0.18 * (clump - 0.5)));
    diffuseColor.rgb *= g;`);
  if (hyper) grassMat.userData.tint = broadcast ? 0.59 : 0.68;
  const field = grassMat.userData.tfU;
  const racingLine = nightCircuit?.racingLine(T);
  v3.contact=contacts(T,pitNear(T));
  if (PHOTO) {
    const bed=PH.setTrackField(grassMat,cl,T.heading,hw,{line:racingLine});
    const water=v3.water=trafficSurface(T,v3.contact,bed);
    field.traffic={value:water.texture};
    grassMat.addEventListener("dispose",()=>water.texture.dispose());
  }
  v3.groundMat = broadcast.markTrack(grassMat,true);
  const ground = new THREE.Mesh(meadow(span), grassMat);
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, -0.03, -cy); ground.receiveShadow = true;
  // Cars and road cover most of this mesh on a long lens. Pass
  // their depth tests first to avoid shading the hidden meadow.
  ground.renderOrder=2;
  scene.add(ground);

  // Asphalt and tyre deposits share the track’s distance coordinates.
  // asphalt: soft mottling + fine, low-contrast aggregate (high contrast reads as grain/shimmer at speed)
  const AS = 1024;
  const aspTex = PHOTO ? null : canvasTex(AS, AS, (x, w, h) => {
    x.fillStyle = "#3e4044"; x.fillRect(0, 0, w, h);
    for (let i = 0; i < 1400; i++) {   // large soft patches
      const px = Math.random() * w, py = Math.random() * h, r = 20 + Math.random() * 70, lt = Math.random() < 0.5;
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, lt ? "rgba(255,255,255,0.035)" : "rgba(0,0,0,0.05)"); g.addColorStop(1, "rgba(0,0,0,0)");
      x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
    }
    scatter(x, w, h, dot => {
      for (let i = 0; i < 140000; i++) {
        const v = (Math.random() - 0.5) * 30 + 62;
        dot(1 + (Math.random() < 0.15), 1 + (Math.random() < 0.15), v, v, v + 2, 0.45);
      }
    });
  });
  const aspNrm = PHOTO ? null : (() => {   // gentle bump from blurred noise (no per-texel sparkle)
    const N = 256, hgt = new Float32Array(N * N);
    for (let i = 0; i < N * N; i++) hgt[i] = Math.random();
    for (let pass = 0; pass < 2; pass++) {
      const t = hgt.slice();
      for (let y = 0; y < N; y++) for (let i = 0; i < N; i++) {
        let sum = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += t[((y + dy + N) % N) * N + (i + dx + N) % N];
        hgt[y * N + i] = sum / 9;
      }
    }
    const c = document.createElement("canvas"); c.width = c.height = N;
    const x = c.getContext("2d"), img = x.createImageData(N, N), d = img.data;
    for (let y = 0; y < N; y++) for (let i = 0; i < N; i++) {
      const dx = hgt[y * N + (i + 1) % N] - hgt[y * N + (i + N - 1) % N], dy = hgt[((y + 1) % N) * N + i] - hgt[((y + N - 1) % N) * N + i];
      const nx = -dx * 3, ny = -dy * 3, l = Math.hypot(nx, ny, 1), o = (y * N + i) * 4;
      d[o] = (nx / l * 0.5 + 0.5) * 255; d[o + 1] = (ny / l * 0.5 + 0.5) * 255; d[o + 2] = (1 / l * 0.5 + 0.5) * 255; d[o + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
  })();
  const rubTex = nightCircuit ? nightCircuit.circuitWear(T,MOBILE,racingLine) : new THREE.TextureLoader().load("/assets/rubber.png");
  rubTex.colorSpace = THREE.NoColorSpace; rubTex.anisotropy = MOBILE ? 4 : 8; rubTex.wrapS = THREE.RepeatWrapping;
  // Mixes range from recently laid bitumen to pale, weathered aggregate.
  const tint=broadcast ? broadcast.roadTint(T.scenery_seed) : 1;
  const aspMat = layer(PHOTO ? PH.asphaltMaterial(rubTex, { tint, trackLen: L, reflection: v3.reflection, field }) : std({ map: aspTex, normalMap: aspNrm, normalScale: new THREE.Vector2(0.12, 0.12), roughness: 0.9, metalness: 0 }), 2);
  if (broadcast) aspMat.userData.stone=broadcast.roadStone(T.scenery_seed);
  aspMat.addEventListener("dispose",()=>rubTex.dispose());
  if (!PHOTO) aspMat.onBeforeCompile = (sh) => {
    sh.uniforms.rubber = { value: rubTex };
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec2 uvR; varying vec2 vUvR;")
      .replace("#include <uv_vertex>", "#include <uv_vertex>\nvUvR = uvR;");
    sh.vertexShader = sh.vertexShader.replace("#include <fog_vertex>", "#include <fog_vertex>\nvWPa = (modelMatrix * vec4(transformed, 1.0)).xyz;")
      .replace("#include <common>", "#include <common>\nvarying vec3 vWPa;");
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform sampler2D rubber; varying vec2 vUvR; varying vec3 vWPa;" + GLSL_NOISE)
      .replace("#include <map_fragment>", "#include <map_fragment>\nvec3 rb = texture2D(rubber, vUvR).rgb;\ndiffuseColor.rgb *= 1.0 - 0.38 * rb.r - 0.32 * rb.g;\n" +
        "float pa = fbm(vWPa.xz * 0.02); diffuseColor.rgb *= mix(0.86, 1.1, pa) * mix(0.95, 1.03, fbm(vWPa.xz * 0.25));")
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor *= 1.0 - 0.28 * rb.r;");
  };
  const asphalt = new THREE.Mesh(strip(cl, T.s, L, hw, -hw, 0.02, 0.02,
    { su: 1 / 9, sv: 1 / 9, rub: true, edge0: T.left, edge1: T.right, divisions:6, bend:true }), aspMat);
  if (v3.reflection) v3.roads = [asphalt];
  // Local pore saturation and standing water are applied in the shader.
  WX.mats = [[aspMat, 0.9, 0.76, 0.16, 0.105], [grassMat, 0.97, 0.88, 0.25, 0.0]];   // [material, dry rough, wet rough, darken, extra env]
  asphalt.receiveShadow = true; scene.add(asphalt);
  const white = layer(PHOTO ? worldShader(std({ color: 0xdcdcd6, roughness: 0.74 }), "diffuseColor.rgb *= mix(0.74, 1.04, fbm(vWP.xz * 1.3)) * mix(0.88, 1.0, fbm(vWP.xz * 11.0));") : std({ color: 0xeeeeee, roughness: 0.6 }), 4);
  const edgeMat = nightCircuit ? layer(nightCircuit.edgePaint(hw,rubTex,GLSL_NOISE,WX.roadWet),4) : white;
  // Paint inward from the same boundary used by the server and the 2D map.
  for (const sd of [1, -1]) {
    const edge = sd > 0 ? T.left : T.right;
    const line = new THREE.Mesh(strip(cl, T.s, L, sd * (hw - 0.25), sd * hw, 0.023, 0.023, { edge1: edge, rub: !!nightCircuit, bend:true }), edgeMat);
    line.receiveShadow = !!hyper;
    scene.add(line);
  }
  // start/finish + grid boxes
  {
    const p0 = cl[0], h0 = T.heading[0];
    let line;
    if (nightCircuit) {
      nightCircuit.startingGrid(scene,T,GLSL_NOISE,WX.roadWet,S.latest?.cars?.length || 0);
      line=new THREE.Mesh(new THREE.PlaneGeometry(0.32,hw*2),white);
    } else {
      const chk = canvasTex(64, 512, (x, w, h) => { for (let i = 0; i < 16; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? "#111" : "#f2f2f2"; x.fillRect(j * 32, i * 32, 32, 32); } }, false);
      line = new THREE.Mesh(new THREE.PlaneGeometry(1.0, hw * 2), layer(std({ map: chk, roughness: 0.7 }), 5));
    }
    line.rotation.x = -Math.PI / 2; line.rotation.z = h0; line.position.set(p0[0], 0.03, -p0[1]); line.receiveShadow = true; scene.add(line);
  }

  // Store the exact gravel footprint for the painted turf pass below.
  const gravelBeds=new Map();
  {
    const tarm = !PHOTO && layer(std({ map: aspTex, color: 0xc8c8c8, roughness: 0.95 }), 1);
    const grav = layer(PHOTO ? PH.gravelMaterial(broadcast ? W-0.6 : 0, WX.roadWet,T.scenery_seed,hw+kerb+2.2) : worldShader(std({ map: canvasTex(256, 256, gravel), roughness: 1 }),
      "diffuseColor.rgb *= mix(0.8, 1.08, fbm(vWP.xz * 0.15));"), 1);
    grav.map.repeat.set(1, 1);
    v3.gravel = nightCircuit?.gravelBed();
    v3.prints = grav.userData.prints;
    for (const sd of [1, -1]) {
      if (tarm) scene.add(Object.assign(new THREE.Mesh(strip(cl, T.s, L, sd * (hw + kerb), sd * (hw + kerb + 2.2), 0.012, 0.012, { su: 1 / 9, sv: 1 / 9 }), tarm), { receiveShadow: true }));
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (T.curvature[i] * sd < -0.004) for (let k = -10; k <= 30; k++) mask[(i + k + n) % n] = 1;
      const gg = strip(cl, T.s, L, sd * (hw + kerb + 2.2), sd * (W - 0.6), 0.008, 0.008, { su: 1 / 6, sv: 1 / 6, mask, divisions: broadcast ? 4 : 1 });
      gravelBeds.set(sd,mask);
      v3.gravel?.add(gg);
      scene.add(Object.assign(new THREE.Mesh(gg, grav), { receiveShadow: true }));
    }
  }
  if (nightCircuit) asphalt.geometry.setAttribute("banks",
    nightCircuit.rubberBanks(T,racingLine,asphalt.geometry.attributes.uvR,gravelBeds));
  nightCircuit?.kerbs(scene, T, strip, mergeGeos, GLSL_NOISE, WX.roadWet, pitNear(T), rubTex);
  const gates=nightCircuit?.serviceLanes(scene,T,strip,mergeGeos,pitNear(T),clearOf);
  const nearPit = pitNear(T);
  const { walls, stacks, belts } = barrierPlan(T, nearPit);
  // barriers with PITWALL boards + catch fence
  {
    const banner = nightCircuit?.signs(T.scenery_seed) || new THREE.TextureLoader().load("/assets/banner.png");
    banner.colorSpace = THREE.SRGBColorSpace; banner.wrapS = THREE.RepeatWrapping; banner.anisotropy = 8;
    nightCircuit?.vergeArt(scene,T,strip,mergeGeos,gravelBeds,pitNear(T,19),banner,GLSL_NOISE,WX.roadWet);
    const board = std({ map: banner, roughness: 0.6, side: THREE.DoubleSide });
    if (PHOTO) board.onBeforeCompile = (sh) => {   // seen from behind the wall the sponsor text would read mirrored
      if (nightCircuit) return nightCircuit.barrier(sh, GLSL_NOISE, banner);
      sh.fragmentShader = sh.fragmentShader.replace("#include <map_fragment>", "vec4 sampledDiffuseColor = texture2D(map, gl_FrontFacing ? vMapUv : vec2(-vMapUv.x, vMapUv.y)); diffuseColor *= sampledDiffuseColor;");
    };
    const cap = std({ color: 0xc9ccd2, roughness: 0.5, metalness: 0.4 });
    const fence = nightCircuit ? null : std({
      map: canvasTex(64, 64, (x, w, h) => {   // fine chain-link diamonds
        x.clearRect(0, 0, w, h); x.strokeStyle = "rgba(120,126,134,0.95)"; x.lineWidth = 1.4;
        x.beginPath(); x.moveTo(0, h / 2); x.lineTo(w / 2, 0); x.lineTo(w, h / 2); x.lineTo(w / 2, h); x.closePath(); x.stroke();
      }), transparent: false, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.6,
    });
    fence?.map.repeat.set(1, 1);
    // The chain mesh falls below pixel size at speed. Horizontal tension
    // cables keep the fence silhouette legible beyond that distance.
    const cables = [];
    const posts = [];
    v3.fenceRuns = walls.flatMap((w,i) => wallRuns(w, nearPit).map(([points,closed]) => {
      const side=i ? -1 : 1;
      const span=nightCircuit ? boardSpan(points,closed,side,w.indexOf(points[0])) : null;
      return [points,closed,side,span];
    }));
    for (const [w, closed,,span] of v3.fenceRuns) {
      const b = new THREE.Mesh(wallGeo(w,0,1.05,span?.scale ?? 1/8.4,closed,span?.offset),board);
      b.castShadow = true; b.receiveShadow = true; scene.add(b);
      if (nightCircuit) continue;
      scene.add(new THREE.Mesh(wallGeo(w, 1.05, 1.15, 1, closed), cap));
      const f = new THREE.Mesh(wallGeo(w, 1.15, 4.2, 1 / 0.35, closed), fence);
      f.geometry.attributes.uv.array.forEach((v, i, arr) => { if (i % 4 === 3) arr[i] = 3.05 / 0.35; });
      if (hyper) {
        cables.push(wallGeo(w, 4.14, 4.2, 1, closed), wallGeo(w, 2.62, 2.66, 1, closed));
        f.userData.noAO = true;
      }
      scene.add(f);
      let acc = 0;
      for (let i = 1; i < w.length; i++) { acc += Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]); if (acc > 9) { acc = 0; posts.push(w[i]); } }
    }
    if (cables.length) scene.add(new THREE.Mesh(mergeGeos(cables),
      std({ color: 0x555e68, roughness: 0.6, metalness: 0.42, side: THREE.DoubleSide })));
    if (nightCircuit) nightCircuit.catchFence(scene,v3.fenceRuns,banner);
    else {
      const pg = new THREE.CylinderGeometry(0.06, 0.06, 3.1, 5);
      const pm = new THREE.InstancedMesh(pg, cap, posts.length), mt = new THREE.Matrix4();
      posts.forEach((p, i) => pm.setMatrixAt(i, mt.makeTranslation(p[0], 2.65, -p[1])));
      scene.add(pm);
    }
  }
  const audience = v3.audience = fans?.audience(scene, PH.rng((T.scenery_seed || 11)+143), TIME, WX.cover, MOBILE);
  // pit lane + garages
  v3.paddock=null;
  if (T.pit && T.pit.path) {
    const pp=T.pit.path, m=pp.length;
    const {road:g,length:pitLength}=pitRibbon(pp);
    const pitMat = PHOTO ? PH.asphaltMaterial(null, { tint: 0.95, reflection: v3.reflection, field, pitLength }) : std({ color: 0x55585e, roughness: 0.9 });
    if (PHOTO) WX.mats.push([pitMat, 0.9, 0.76, 0.16, 0.105]);
    const pitRoad = new THREE.Mesh(g, layer(pitMat, 1));
    pitRoad.receiveShadow = true;
    if (v3.reflection) v3.roads.push(pitRoad);
    scene.add(pitRoad);
    const bx = T.pit.boxes;
    if (bx?.length && nightCircuit) {
      v3.paddock=nightCircuit.paddock({scene,pit:T.pit,course:cl,addPt,audience,noise:GLSL_NOISE,wet:WX.roadWet,
        random:PH.rng((T.scenery_seed||11)+79),mobile:MOBILE});
    } else if (bx?.length) {
      // garages: one pit building, every part instanced (a handful of draw calls for all boxes)
      const parts = {
        mark: [new THREE.PlaneGeometry(6.5, 3.2).rotateX(-Math.PI / 2), layer(std({ color: 0x6f747d, roughness: 0.8 }), 3)],
        shell: [new THREE.BoxGeometry(9.8, 6.4, 13).translate(0, 3.2, -0.5), std({ color: 0x2b3038, roughness: 0.6, metalness: 0.2 })],
        roof: [new THREE.BoxGeometry(9.8, 0.4, 3.2).translate(0, 6.2, 7.2), std({ color: 0xd9dde3, roughness: 0.45, metalness: 0.5 })],
        inside: [new THREE.PlaneGeometry(8.2, 4.8).translate(0, 2.4, 6.02), std({ color: 0x0b0c0f, roughness: 0.9 })],
        floor: [new THREE.PlaneGeometry(8.2, 5).rotateX(-Math.PI / 2).translate(0, 0.03, 3.6), std({ color: 0xc9ccd1, roughness: 0.35 })],
        light: [new THREE.BoxGeometry(7.6, 0.12, 0.25).translate(0, 4.55, 5.8), std({ color: 0x222222, emissive: 0xfff3dc, emissiveIntensity: 3.2 })],
        band: [new THREE.BoxGeometry(9.82, 0.9, 0.1).translate(0, 5.35, 6.0), std({ color: 0xffffff, roughness: 0.4 })],
      };
      if (hyper) Object.assign(parts, hyper.garageParts(mergeGeos));
      const im = {};
      for (const [k, [g, mat]] of Object.entries(parts)) {
        im[k] = new THREE.InstancedMesh(g, mat, bx.length);
        im[k].castShadow = k === "shell" || k === "roof" || k === "frame"; im[k].receiveShadow = true;
        if (PHOTO && (k === "shell" || k === "floor")) im[k].userData.cover = true;   // blade grass stays out of the garages
      }
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), col = new THREE.Color();
      const teamCols = ["#ff2d3f", "#00c2ff", "#ffd60a", "#2bd96b", "#a259ff", "#ff8a3d", "#f2f2f2"];
      bx.forEach((b, i) => {
        const k = nearestIdx(pp, b.x, b.y), q1 = pp[Math.min(m - 1, k + 1)], r1 = pp[Math.max(0, k - 1)];
        const hd = Math.atan2(q1[1] - r1[1], q1[0] - r1[0]);
        q.setFromAxisAngle(up, hd);
        im.mark.setMatrixAt(i, m4.compose(ps.set(b.x, 0.025, -b.y), q, one));
        const gp = offset(pp, k, -15.5);
        m4.compose(ps.set(gp[0], 0, -gp[1]), q.setFromAxisAngle(up, hd + Math.PI), one);   // open side faces the lane
        for (const key of Object.keys(im)) if (key !== "mark") im[key].setMatrixAt(i, m4);
        im.band.setColorAt(i, col.set(teamCols[i % teamCols.length]));
      });
      for (const v of Object.values(im)) { v.computeBoundingSphere(); scene.add(v); }
    }
  }
  const crossings=[],obstacles=[];
  // start gantry with five race-start lights
  {
    const p0 = cl[0], h0 = T.heading[0];
    const g = new THREE.Group();
    if (nightCircuit) nightCircuit.gantry(g,hw,gantryLights,mergeGeos);
    else {
      const post = std({ color: 0x1d2027, roughness: 0.4, metalness: 0.6 });
      for (const s of [1, -1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.7, 9, 0.7), post); p.position.set(0, 4.5, s * (hw + 3.5)); p.castShadow = true; g.add(p); }
      const beam = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.6, hw * 2 + 8), post); beam.position.y = 9; beam.castShadow = true; g.add(beam);
      const board = std({ map: new THREE.TextureLoader().load("/assets/banner.png", (t) => { t.colorSpace = THREE.SRGBColorSpace; }), roughness: 0.5 });
      const sign = new THREE.Mesh(new THREE.PlaneGeometry(hw * 2 + 7, (hw * 2 + 7) / 8), board);
      sign.position.set(-0.61, 9, 0); sign.rotation.y = -Math.PI / 2; g.add(sign);
      for (let i = 0; i < 5; i++) {
        const m = std({ color: 0x220405, emissive: 0xff1010, emissiveIntensity: 0, roughness: 0.3 });
        const l = new THREE.Mesh(new THREE.CircleGeometry(0.32, 20), m);
        l.position.set(0.61, 9.25, (i - 2) * 1.05); l.rotation.y = Math.PI / 2; g.add(l);
        gantryLights.push(m);
      }
    }
    g.position.set(p0[0], 0, -p0[1]); g.rotation.y = h0; scene.add(g);
    crossings.push(g);
  }
  const flagSpots = [];
  const venues=nightCircuit.planVenues(T,clearOf,addPt);
  v3.spectatorSections=venues.flatMap(site=>site.bays);
  // Covered pedestrian crossing on a secondary straight. Put the stair towers
  // outside both fences and reserve their footprints before planting trees.
  if (T.id?.startsWith("gen-")) {
    const tower = W + 6;
    for (let i = Math.floor(n * 0.32); i < n * 0.76; i += 4) {
      if (T.curvature.slice(i - 20, i + 21).some(k => Math.abs(k) > 0.0015)) continue;
      const ends = [-tower, tower].map(d => offset(cl, i, d));
      if (!ends.every(([x, y]) => clearOf(x, y, tower - 2))) continue;

      const bridge = new THREE.Group();
      const steel = std({ color: 0x263442, roughness: 0.45, metalness: 0.5 });
      const panel = std({ color: 0xe2e6e8, roughness: 0.6 });
      const glass = std({ color: 0x41647b, roughness: 0.18, metalness: 0.4 });
      const trim = std({ color: 0xf05b30 });
      function part(material, width, height, length, y, z = 0) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, length), material);
        mesh.position.set(0, y, z);
        mesh.castShadow = mesh.receiveShadow = true;
        bridge.add(mesh);
      }
      for (const z of [-tower, tower]) {
        part(panel, 5, 10, 5, 5, z);
        part(steel, 5.4, 0.4, 5.4, 10, z);
      }
      part(steel, 4, 0.8, tower * 2, 6.8);
      part(trim, 4.1, 0.25, tower * 2, 7.3);
      part(glass, 3.6, 2.2, tower * 2, 8.5);
      for (let z = -24; z <= 24; z += 4) part(steel, 3.8, 2.2, 0.18, 8.5, z);
      part(panel, 4.4, 0.35, tower * 2, 9.75);
      bridge.position.set(cl[i][0], 0, -cl[i][1]);
      bridge.rotation.y = T.heading[i];
      scene.add(bridge);
      crossings.push(bridge);
      for (const [x, y] of ends) addPt(x, y);
      break;
    }
  }
  const banks=embankments(scene,grassMat,mergeGeos);
  nightCircuit.surroundings({ scene, track: T, offset, clearOf, addPt, rnd: PH.rng(T.scenery_seed || 11),
    mobile: MOBILE, banks, audience, venues, hyper, merge:mergeGeos, flagSpots, gates });
  const groves = spectatorBanks({ banks, scene, track: T, offset, clearOf, addPt, flagSpots, rnd, mobile: MOBILE, audience, rain: WX.cover });
  banks.build();
  // Follow the outer boundary with loose wooded stretches. Leave gaps
  // for the access roads and adjoining corners. buildTrees runs the same
  // clearance test for all these points and counts them in its budget.
  const margins=PH.rng((T.scenery_seed || 11)+521);
  const fringe=[];
  for (let i=0; i<n; i+=MOBILE?8:4) {
    for (const sign of [-1,1]) {
      if (margins()<0.21) continue;
      fringe.push(offset(cl,i,sign*(W+62+23*margins())));
    }
  }
  groves.unshift(...fringe);
  // Seed tree groups behind the seating within the existing tree budget.
  for (const {bays} of venues) for (const bay of bays) groves.push(nightCircuit.sitePoint(bay,0,-80));
  // photo: blade grass around the action. Everything laid on top of the ground plane (asphalt, runoff, gravel,
  // pit lane, garages) is what keeps it off the road, so those meshes are handed over as the cover mask. Not on phones.
  if (PHOTO && !MOBILE && PQ.get("grass") !== "0") {
    const cover = [];
    scene.updateMatrixWorld(true);
    // Only this circuit's surfaces belong in the mask. Car shadows and skid
    // marks from an earlier session can still be in the scene on a reveal.
    for (const root of scene.children.slice(first)) root.traverse(o => {
      if (o.isMesh && o !== ground && !o.userData.noAO && ([].concat(o.material).some(m => m.polygonOffset) || o.userData.cover)) cover.push(o);
    });
    v3.grass = PH.buildGrass({ scene, renderer, cover, roads:broadcast ? v3.roads : null, time: TIME, density: pnum("grassd", BALANCED ? 0.56 : 1), ground: grassMat,
      clumps: !!broadcast, width: broadcast ? 0.286 : hyper ? 0.58 : 1, height: broadcast ? 0.206 : hyper ? 0.48 : 1 });
    // A car running wide can straddle the verge. Blades between its
    // wheels still belong to the ground, including in the wheel camera.
    for (const mat of new Set(v3.grass.group.children.map(tile=>tile.material))) broadcast.markTrack(mat,true);
    if (hyper) {
      v3.grass.U.uGain.value.set(1.11, 1.22);
      v3.grass.U.uMean.value.multiply(broadcast ? new THREE.Vector3(0.60, 0.60, 0.55) : new THREE.Vector3(0.7, 0.84, 0.88));
    }
  }
  // trees: lumpy instanced canopies (broadleaf + conifer), split into spatial chunks so the camera AND the
  // shadow map only draw the chunks they can see (photo: leaf-card broadleaf and spruce, see photoreal.js)
  if (PHOTO) {
    const picture=broadcast && hyper?.treeModels ? PH.canopyMap() : null;
    const ridge = nightCircuit.terrain(scene,v3.center,T.scenery_seed,picture,MOBILE);
    const elevation = (x,y) => Math.max(banks.ground(x,y),ridge(x,y));
    const crowns=broadcast ? [] : null, treeCover=broadcast ? [] : null;
    v3.trees = PH.buildTrees({ treeCover, crowns, picture, groves, scene, elevation, span, cx, cy, W, clearOf, rnd, count: MOBILE ? 2500 : 8000, time: TIME,
      mobile: MOBILE, density: pnum("trees", BALANCED ? 0.72 : 1), treeModels: hyper?.treeModels });
    if (broadcast) {
      v3.horizon=finish.bakeHorizon(T,v3.fenceRuns,v3.spectatorSections,crowns);
      broadcast.lightCircuit(T,v3.center,v3.spectatorSections,crowns,MOBILE,treeCover);
      for(let j=0;j<crowns.length;j+=4) {
        const x=crowns[j],y=crowns[j+1];
        obstacles.push(x,y,crowns[j+2],altitude(x,-y)+crowns[j+3]);
      }
      for(const section of v3.spectatorSections) {
        const height=section.kind==="main" ? 16 : 13;
        for(let u=-section.half+2;u<section.half;u+=5) {
          const [x,y]=nightCircuit.sitePoint(section,u,-6);
          obstacles.push(x,y,8,altitude(x,-y)+height);
        }
      }
      // A box marks the stopped car. The garage is behind it and
      // the consoles stand across the fast lane. Keep that lane clear.
      for(const b of T.pit?.boxes || []) {
        const c=Math.cos(b.heading||0),s=Math.sin(b.heading||0);
        const ground=altitude(b.x,-b.y);
        obstacles.push(b.x+s*8.6,b.y-c*8.6,9.3,ground+10);
        const desk=(T.pit.lane_offset ?? -36)-(T.pit.box_offset ?? -42)+7.34;
        for(const u of [-3,0,3])obstacles.push(b.x+c*u-s*desk,b.y+s*u+c*desk,2.3,ground+2.8);
      }
    }
  } else {
    const lump = (r, ox, oy, oz) => {
      const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const k = 1 + (Math.sin(p.getX(i) * 7.1 + p.getZ(i) * 3.3) * 0.5 + Math.sin(p.getY(i) * 5.7) * 0.5) * 0.12;
        p.setXYZ(i, p.getX(i) * k + ox, p.getY(i) * k * 0.9 + oy, p.getZ(i) * k + oz);
      }
      g.deleteAttribute("uv"); g.computeVertexNormals(); return g;
    };
    const broad = mergeGeos([lump(0.55, 0, 0.55, 0), lump(0.42, 0.32, 0.4, 0.14), lump(0.4, -0.27, 0.5, -0.2)]);
    const cones = [];
    for (let k = 0; k < 3; k++) { const c = new THREE.ConeGeometry(0.42 - k * 0.1, 0.62, 9); c.translate(0, 0.32 + k * 0.32, 0); c.deleteAttribute("uv"); cones.push(c); }
    const conifer = mergeGeos(cones);
    const leafMat = worldShader(std({ color: 0xffffff, roughness: 0.92 }), `
      float lv = fbm(vWP.xz * 0.9 + vWP.y * 1.3);
      diffuseColor.rgb *= mix(0.55, 1.2, lv) * mix(0.7, 1.12, smoothstep(0.0, 16.0, vWP.y));`, { instanced: true });
    const trunkG = new THREE.CylinderGeometry(0.12, 0.2, 1, 6); trunkG.translate(0, 0.5, 0);
    const trunkMat = std({ color: 0x3e3024, roughness: 1 });
    const N = MOBILE ? 2500 : 8000, pts = [];
    let tries = 0;
    while (pts.length < N && tries++ < N * 10) {   // woods: big clumps, thicker away from the circuit
      const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * span * (rnd() < 0.68 ? 0.72 : 1.45);
      const [x, y] = groves.pop() || [cx + Math.cos(a) * r, cy + Math.sin(a) * r];
      if (!clearOf(x, y, W + 14 + rnd() * 10)) continue;
      pts.push([x, y]);
      const k = rnd() < 0.35 ? 18 + rnd() * 30 : rnd() * 5, rad = 14 + k * 1.6;
      for (let c = 0; c < k && pts.length < N; c++) {
        const qa = rnd() * Math.PI * 2, qr = Math.sqrt(rnd()) * rad, qx = x + Math.cos(qa) * qr, qy = y + Math.sin(qa) * qr;
        if (clearOf(qx, qy, W + 14)) pts.push([qx, qy]);
      }
    }
    const CH = span / 4, chunks = new Map();
    for (const p of pts) { const k = Math.floor(p[0] / CH) + "," + Math.floor(p[1] / CH); (chunks.get(k) || chunks.set(k, []).get(k)).push(p); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
    for (const list of chunks.values()) {
      const kinds = [[], []];
      for (const p of list) kinds[rnd() < 0.3 ? 1 : 0].push(p);
      kinds.forEach((arr, kind) => {
        if (!arr.length) return;
        const can = new THREE.InstancedMesh(kind ? conifer : broad, leafMat, arr.length), tr = new THREE.InstancedMesh(trunkG, trunkMat, arr.length);
        arr.forEach(([x, y], i) => {
          const s = kind ? 7 + rnd() * 8 : 6 + rnd() * 7, trunkH = kind ? s * 0.25 : s * (0.35 + rnd() * 0.2);
          q.setFromAxisAngle(up, rnd() * Math.PI * 2);
          m4.compose(ps.set(x, trunkH * 0.85, -y), q, sc.set(s * (kind ? 0.75 : 1), s * (kind ? 1.6 : 0.9), s * (kind ? 0.75 : 1))); can.setMatrixAt(i, m4);
          m4.compose(ps.set(x, 0, -y), q, sc.set(s * 0.1, trunkH + s * 0.2, s * 0.1)); tr.setMatrixAt(i, m4);
          if (kind) col.setHSL(0.37 + rnd() * 0.05, 0.35 + rnd() * 0.15, 0.08 + rnd() * 0.04);
          else col.setHSL(0.21 + rnd() * 0.08, 0.4 + rnd() * 0.18, 0.11 + rnd() * 0.07);
          can.setColorAt(i, col);
        });
        can.computeBoundingSphere(); tr.computeBoundingSphere();
        can.castShadow = tr.castShadow = true; can.receiveShadow = true;
        can.userData.treeKind = kind;   // 0 broadleaf, 1 conifer: festive.js hangs lights on these
        scene.add(can, tr);
      });
    }
  }
  // horizon: two rings of distant tree-line silhouettes and hills, softened by the haze
  if(!broadcast) {
    const sil = (seedOff, hills) => canvasTex(2048, 256, (x, w, h) => {
      x.clearRect(0, 0, w, h);
      const base = (u) => h * (hills ? 0.55 - 0.28 * (Math.sin(u * 0.004 + seedOff) * 0.5 + Math.sin(u * 0.011 + seedOff * 2) * 0.3 + 0.4) : 0.62);
      x.fillStyle = "#fff";
      x.beginPath(); x.moveTo(0, h);
      for (let u = 0; u <= w; u += 4) x.lineTo(u, base(u)); x.lineTo(w, h); x.fill();
      for (let i = 0; i < 900; i++) {   // tree crowns along the ridge
        const u = Math.random() * w, r = 6 + Math.random() * 16;
        x.beginPath(); x.arc(u, base(u) - r * 0.3 + Math.random() * 6, r, 0, Math.PI * 2); x.fill();
      }
    }, true);
    [[span * 1.55, 46, 0x233a22, 1.3, false], [span * 2.4, 150, 0x37503a, 4.2, true]].forEach(([R, H, color, sd, hills]) => {
      const t = sil(sd, hills); t.repeat.set(10, 1); t.wrapT = THREE.ClampToEdgeWrapping;
      const m = new THREE.MeshBasicMaterial({ color, alphaMap: t, alphaTest: 0.5, side: THREE.DoubleSide, fog: true });
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(R, R, H, 128, 1, true), m);
      ring.position.set(cx, H / 2 - 2, -cy); scene.add(ring);
    });
  }
  // tyre walls on the outside of corners, in front of the barrier
  {
    const tyreTex = canvasTex(128, 128, (x, w, h) => {
      for (let i = 0; i < 4; i++) {
        const g = x.createLinearGradient(0, i * h / 4, 0, (i + 1) * h / 4);
        g.addColorStop(0, "#0d0e0f"); g.addColorStop(0.12, "#373739"); g.addColorStop(0.52, "#333437");
        g.addColorStop(0.85, "#2e2f30"); g.addColorStop(1, "#08090a");
        x.fillStyle = g; x.fillRect(0, i * h / 4, w, h / 4);
      }
      // Twin straps bind the used tyres to one another.
      for (const u of [0.064, 0.434, 0.564, 0.934]) {
        x.fillStyle = "#111215"; x.fillRect(w*u-1, 2, 4, h-4);
        x.fillStyle = "#454649"; x.fillRect(w*u, 2, 2, h-4);
      }
    }, false);
    const stack = nightCircuit?.tyreStack() || new THREE.CylinderGeometry(0.34, 0.34, 1.0, 10, 1, false).translate(0, 0.5, 0);
    // Keep one bend's stacks from pulling the entire circuit into both camera and shadow draws.
    const chunks = new Map();
    for (const pt of stacks) {
      const key = Math.floor(pt[0] / 100) + "," + Math.floor(pt[1] / 100);
      if (!chunks.has(key)) chunks.set(key, []);
      chunks.get(key).push(pt);
    }
    if (nightCircuit && belts.length) scene.add(nightCircuit.tyreFacing(belts,T.scenery_seed));
    const tyreMat = std({ map: tyreTex, roughness: 0.9 });
    for (const pts of chunks.values()) {
      const tw = new THREE.InstancedMesh(stack, tyreMat, pts.length), m4 = new THREE.Matrix4();
      pts.forEach(([x, y, heading], i) => {
        tw.setMatrixAt(i, m4.makeRotationY(heading).setPosition(x, 0, -y));
        const shade = 0.68 + 0.52 * (0.5 + 0.5 * Math.sin(x*8.5+y*1.7));
        tw.setColorAt(i, new THREE.Color(shade, shade * 0.969, shade * 0.938));
      });
      tw.castShadow = tw.receiveShadow = true; tw.computeBoundingSphere(); scene.add(tw);
    }
  }
  // brake marker boards (300 / 200 / 100 m) before the big stops
  {
    const zones = [];
    for (let i = 0; i < n; i++) {
      if (Math.abs(T.curvature[i]) < 0.011 || Math.abs(T.curvature[(i - 1 + n) % n]) >= 0.011) continue;
      let straight = 0;
      for (let k = 20; k <= 90; k++) if (Math.abs(T.curvature[(i - k + n) % n]) < 0.004) straight++;
      if (straight > 55 && !zones.some((z) => Math.abs(z - i) < 60)) zones.push(i);
    }
    const metres = [300, 200, 100], boards = metres.map((mtr) => ({ mtr, at: [] }));
    for (const zi of zones) {
      const sd = T.curvature[zi] > 0 ? -1 : 1;   // outside of the corner
      for (const b of boards) {
        let j = zi, d = 0;
        while (d < b.mtr) { const pj = (j - 1 + n) % n; d += Math.hypot(cl[j][0] - cl[pj][0], cl[j][1] - cl[pj][1]); j = pj; }
        // Leave the low TV cameras a clear view from inside the fence.
        const lateral = broadcast ? W - 0.9 : hw + kerb + 4;
        b.at.push([offset(cl, j, sd * lateral), T.heading[j]]);
      }
    }
    const post = new THREE.BoxGeometry(0.12, 1.6, 0.12); post.translate(0, 0.8, 0);
    const panel = new THREE.PlaneGeometry(1.3, 0.9); panel.rotateY(-Math.PI / 2); panel.translate(-0.07, 1.35, 0);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3();
    const all = boards.flatMap((b) => b.at);
    if (all.length) {
      const posts = new THREE.InstancedMesh(post, std({ color: 0x9aa0a8, metalness: 0.6, roughness: 0.4 }), all.length);
      all.forEach(([p, h], i) => posts.setMatrixAt(i, m4.compose(ps.set(p[0], 0, -p[1]), q.setFromAxisAngle(up, h), one)));
      posts.computeBoundingSphere(); scene.add(posts);
      for (const b of boards) {
        if (!b.at.length) continue;
        const tex = canvasTex(256, 176, (x, w, h) => {
          x.fillStyle = "#f4f4f4"; x.fillRect(0, 0, w, h); x.fillStyle = "#111"; x.fillRect(0, 0, w, 14); x.fillRect(0, h - 14, w, 14);
          x.font = "900 112px 'Titillium Web', Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(String(b.mtr), w / 2, h / 2 + 4);
        }, false);
        const im = new THREE.InstancedMesh(panel, std({ map: tex, roughness: 0.5, side: broadcast ? THREE.FrontSide : THREE.DoubleSide }), b.at.length);
        b.at.forEach(([p, h], i) => im.setMatrixAt(i, m4.compose(ps.set(p[0], 0, -p[1]), q.setFromAxisAngle(up, h), one)));
        im.castShadow = true; im.computeBoundingSphere(); scene.add(im);
      }
    }
  }
  // flags on the grandstand roofs, waving in the shader
  if (flagSpots.length) {
    const poleG = new THREE.CylinderGeometry(0.05, 0.06, 4, 5); poleG.translate(0, 2, 0);
    const flagG = new THREE.PlaneGeometry(2.4, 1.5, 12, 1); flagG.translate(1.2, 3.2, 0);
    const flagMat = std({ color: 0xffffff, roughness: 0.8, side: THREE.DoubleSide });
    flagMat.onBeforeCompile = (sh) => {
      sh.uniforms.time = TIME;
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nuniform float time;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          float ph = instanceMatrix[3].x * 0.31 + instanceMatrix[3].z * 0.17;
          float k = position.x / 2.4;
          transformed.z += sin(position.x * 2.6 - time * 7.0 + ph) * 0.22 * k;
          transformed.y += sin(position.x * 1.7 - time * 5.0 + ph) * 0.06 * k;`);
    };
    const poles = new THREE.InstancedMesh(poleG, std({ color: 0xcfd3d9, metalness: 0.7, roughness: 0.35 }), flagSpots.length);
    const flags = new THREE.InstancedMesh(flagG, flagMat, flagSpots.length), m4 = new THREE.Matrix4(), col = new THREE.Color();
    const fc = ["#ff2d3f", "#00c2ff", "#ffd60a", "#2bd96b", "#a259ff", "#ff8a3d", "#f2f2f2", "#111111"];
    flagSpots.forEach((p, i) => {
      poles.setMatrixAt(i, m4.makeTranslation(p.x, p.y, p.z)); flags.setMatrixAt(i, m4.makeTranslation(p.x, p.y, p.z));
      flags.setColorAt(i, col.set(fc[i % fc.length]));
    });
    // Give the cloth its own waving silhouette. Sharing r160's default
    // depth material with the pit equipment can force a synchronous
    // program change on the first frame entering the garages.
    const flagDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    flagDepth.onBeforeCompile = flagMat.onBeforeCompile;
    flags.customDepthMaterial = flagDepth;
    flagMat.addEventListener("dispose", () => flagDepth.dispose());
    flags.castShadow = true; poles.computeBoundingSphere(); flags.computeBoundingSphere(); flags.frustumCulled = false;
    scene.add(poles, flags);
  }
  contour(scene.children.slice(first));
  if(nightCircuit && !MOBILE && !BALANCED) {
    const debris=nightCircuit.roadDebris(asphalt.geometry,PH.rng(T.scenery_seed^0x6a17b));
    if(debris) {
      broadcast.markTrack(debris.material);
      scene.add(debris);
    }
  }
  fx = v3.fx = buildFx(); buildRain();
  // TV camera positions: every ~250 m outside the wall
  if (broadcast) v3.trackside = broadcast.trackside(T,offset,v3.fenceRuns,clearOf,
    {structures:crossings,banks:v3.night.banks,obstacles,stands:v3.spectatorSections});
  else for (let i = 0; i < n; i += 55) {
    const sd = T.curvature[i] > 0 ? -1 : 1, p = offset(cl, i, sd * (W + 7));
    tvCams.push(new THREE.Vector3(p[0], 6 + (i % 3) * 3, -p[1]));
  }

  circuit = scene.children.slice(first);
  // Scenery stays put until the next reveal. Flags, weather and skids animate via
  // shader uniforms, attributes and instance matrices, not object transforms.
  for (const root of circuit) {
    root.updateMatrixWorld(true);
    root.traverse(o => {
      o.matrixAutoUpdate = false;
      if (hyper) hyper.receiveShadows(o);
    });
  }
}

// WebGL's MAX_SAMPLES is not a guarantee for half-float HDR. Pick a
// shared sample count for both attachments before creating the target.
function geometrySamples(gl) {
  if (!gl.getInternalformatParameter) return 0;
  const counts=format=>gl.getInternalformatParameter(gl.RENDERBUFFER,format,gl.SAMPLES) || [];
  const depth=counts(gl.DEPTH_COMPONENT24);
  const supported=counts(gl.RGBA16F);
  return Math.max(0,...supported.filter(n=>n<=4 && depth.includes(n)));
}

// Only geometry needs multisampling. Resolve once here instead of allocating
// two multisampled HDR targets and resolving again after every full-screen pass.
class RacePass extends RenderPass {
  constructor() {
    super(scene, camera);
    this.samples=geometrySamples(renderer.getContext());
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType, samples: this.samples,
    });
    this.copy = new ShaderPass(CopyShader);
    if (hyper && renderer.capabilities.isWebGL2) this.target.depthTexture = new THREE.DepthTexture(1, 1);
    // Broadcast resolves occlusion and indirect light together from the
    // original HDR scene before temporal antialiasing.
    if (!gfx.ao || (broadcast && this.target.depthTexture)) return;
    const ao = v3.ao = new GTAOPass(scene, camera, 1, 1);
    // Only the geometry pass needs depth. AO and denoising read it as a texture.
    if (hyper) ao.gtaoRenderTarget.depthBuffer = ao.pdRenderTarget.depthBuffer = false;
    ao.updateGtaoMaterial({ radius: 1.4, distanceExponent: 1.5, thickness: 2, distanceFallOff: 0.8, scale: 1.0, samples: 16 });
    ao.updatePdMaterial({ lumaPhi: 8, depthPhi: 2.5, normalPhi: 4, radius: 9, rings: 3, samples: 20 });
    ao.blendIntensity = 0.75;
    if ((!PHOTO || broadcast) && renderer.capabilities.isWebGL2) {
      // Reconstruct normals from the resolved depth rather than rendering every
      // object and shadow a second time for contact shading.
      this.target.depthTexture = new THREE.DepthTexture(1, 1);
      ao.setGBuffer(this.target.depthTexture);
    } else {
      // Photo's grass and leaf cards need a separate, foliage-free normal pass.
      const hidden = [];
      ao.overrideVisibility = () => scene.traverseVisible(o => {
        if (o.isSprite || o.isPoints || o.isLine || o.userData.noAO) {
          hidden.push(o);
          o.visible = false;
        }
      });
      ao.restoreVisibility = () => {
        for (const o of hidden) o.visible = true;
        hidden.length = 0;
      };
    }
  }
  setSize(w, h) {
    if (v3.temporal && drawWidth) {
      w=Math.max(1,Math.floor(drawWidth*drawRatio));
      h=Math.max(1,Math.floor(drawHeight*drawRatio));
    }
    // Derive Low's MSAA allowance from the stable output size, never
    // the current adaptive scale. Four RGBA16F + depth samples per pixel
    // fit below 24 MiB at 960x540. Fixed UHD already supersamples.
    const fits=MOBILE ? gov.reconstruct && w*h<=960*540 : w*h<=2560*1440;
    this.shading=gov.shading;
    if (this.shading>1) {
      this.coverage ??= new hyper.SurfaceResolve();
      // Below full HD, take extra silhouette samples at the same
      // shading rate. Keep the sample count inside the UHD budget.
      const budget=w*h*this.shading*this.shading*this.samples;
      const samples=this.shading===2 && budget<=3840*2160 ? this.samples : 0;
      this.coverage.setSize(w,h,this.shading,samples);
    } else if (this.coverage) {
      this.coverage.dispose();
      this.coverage=null;
    }
    const samples=!this.coverage && !gfx.uhd && fits ? this.samples : 0;
    if (this.target.samples!==samples) {
      this.target.dispose();
      this.target.samples=samples;
    }
    this.target.setSize(w, h);
    const scale = this.target.depthTexture ? 0.5 : 1;
    v3.ao?.setSize(Math.ceil(w * scale), Math.ceil(h * scale));
  }
  render(renderer, write, read) {
    super.render(renderer, write, this.coverage?.source ?? this.target);
    if (this.coverage) this.coverage.render(renderer,this.target,this.coverage.source);
    v3.mist?.render(renderer, camera, this.target.width, this.target.height);
    // RenderPass writes to the composer's read buffer (no swap).
    // Without AO the temporal resolve can sample the scene directly.
    if (v3.temporal?.enabled) {
      v3.temporal.sceneInput = v3.ao?.enabled ? null : this.target;
      if (v3.temporal.sceneInput) return;
    }
    const pass = v3.ao?.enabled ? v3.ao : this.copy;
    pass.render(renderer, read, this.target);
  }
}

function build() {
  if (hyper) {
    PAINT.finish = shader => {
      hyper.lacquer(shader, WX.roadWet, broadcast ? WX.paintCover : WX.cover);
    };
  }
  if (broadcast) v3.motion = broadcast.motion(MOBILE);
  if (finish) {
    PAINT.raceDetail = true;
    PAINT.hub = std({ color:0x424246, metalness:0.8, roughness:0.36 });
    PAINT.shade = finish.shade;
  }
  loadCar();
  buildLighting();
  if(broadcast && !MOBILE && renderer.capabilities.isWebGL2)hyper.streamDaylight();
  if(!MOBILE && renderer.capabilities.maxTextureSize>=4096)finish?.loadPanels();
  if (hyper && renderer.capabilities.isWebGL2) v3.reflection = hyper.roadReflection(MOBILE, TIME, BALANCED ? 832 : 1152);
  buildCircuit();

  composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }));
  const race = v3.racePass = new RacePass();
  composer.addPass(race);
  if (hyper && race.target.depthTexture) {
    // Use the resolved scene depth for both focus and motion, before tone mapping.
    v3.mb = PH.makeMotionBlur(true, v3.motion);
    Object.assign(v3.mb.uniforms, v3.motion?.uniforms);
    v3.mb.uniforms.tDepth.value = race.target.depthTexture;
    v3.mb.shutter = PQ.get("mb") === "0" ? 0 : pnum("mblur", 4) / 1000;
    if (broadcast) {
      v3.mb.uniforms.groundScene={value:race.target.texture};
      v3.mb.uniforms.groundEye={value:camera.position};
      v3.mist = broadcast.sprayVolume(race.target.depthTexture, TIME, WX.daylight);
      v3.mb.uniforms.airborne={value:v3.mist.texture};
      v3.visor = visor.visorFilm();
      v3.jets = broadcast.tyreJets(scene,TIME,MOBILE,PIV);
    }
    if (MOBILE && !broadcast) composer.addPass(v3.mb);
    else composer.addPass(v3.temporal = new hyper.TemporalPass(composer, v3.mb, WX.cover, TIME,
      v3.mist?.texture, v3.motion, !!broadcast && gfx.ao));
  }
  if (gfx.bloom) {
    v3.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1),broadcast ? 0.046 : 0.18,0.35,broadcast ? 2.35 : 1.25);
    hyper.preparePostEffects(v3.bloom);
    composer.addPass(v3.bloom);
  }
  if (broadcast) composer.addPass(v3.sensor=new SensorPass());
  else composer.addPass(new OutputPass());
  if (!broadcast) composer.addPass(v3.grade = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null }, blur: { value: 0 }, sunUv: { value: new THREE.Vector2(-9, -9) }, sunVis: { value: 0 }, aspect: { value: 1.6 },
      // photo: a restrained grade - less saturation, a flatter curve, lighter vignette / split tone / glare
      sat: { value: hyper ? 0.95 : PHOTO ? 0.97 : 1.12 }, curve: { value: hyper ? 0.17 : PHOTO ? 0.2 : 0.35 }, vig: { value: hyper ? 0.22 : PHOTO ? 0.14 : 0.2 }, split: { value: PHOTO ? 0.7 : 1 }, glare: { value: hyper ? 0.38 : PHOTO ? 0.55 : 1 } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `uniform sampler2D tDiffuse; uniform float blur, sunVis, aspect, sat, curve, vig, split, glare; uniform vec2 sunUv; varying vec2 vUv;
      void main(){
        vec2 imageUv = vUv;
        vec4 c = texture2D(tDiffuse, imageUv);
        if (blur > 0.0) {   // radial motion blur toward the edges at speed (onboard/chase)
          vec2 dir = vUv - 0.5; float m = smoothstep(0.12, 0.62, length(dir));
          vec3 acc = c.rgb; for (int i = 1; i < 7; i++) acc += texture2D(tDiffuse, vUv - dir * blur * float(i)).rgb;
          c.rgb = mix(c.rgb, acc / 7.0, m);
        }
        if (sunVis > 0.0) {   // low sun: soft glare + a faint horizontal streak
          vec2 q = (imageUv - sunUv) * vec2(aspect, 1.0); float r = length(q);
          c.rgb += vec3(1.0, 0.78, 0.5) * sunVis * glare * (0.12 * exp(-r * 10.0) + 0.025 * exp(-r * 2.5) + 0.03 * exp(-abs(q.y) * 110.0) * exp(-abs(q.x) * 3.0));
        }
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        c.rgb = mix(vec3(l), c.rgb, sat);                                    // a touch more colour (less, in photo)
        c.rgb = mix(c.rgb * mix(vec3(1.0), vec3(0.96, 1.0, 1.05), split), c.rgb * mix(vec3(1.0), vec3(1.04, 1.0, 0.95), split), smoothstep(0.2, 0.8, l));   // cool shadows, warm highlights
        c.rgb = c.rgb * c.rgb * (3.0 - 2.0 * c.rgb) * curve + c.rgb * (1.0 - curve);   // gentle S-curve
        vec2 d = vUv - 0.5; c.rgb *= 1.0-vig*smoothstep(0.3,0.85,length(d*vec2(1.0,0.8)));
        gl_FragColor = vec4(c.rgb, 1.0); }`,
  }));
  if (PHOTO && !v3.mb && PQ.get("mb") === "1") {   // camera motion blur (?mb=1): reads a depth pre-pass, see renderMotionBlur()
    mbDepthMat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    mbRT = new THREE.WebGLRenderTarget(1, 1);
    v3.mb = PH.makeMotionBlur(); v3.mb.shutter = pnum("mblur", 3) / 1000;   // shutter time; fast-shutter sports TV is ~1/250 s
    composer.addPass(v3.mb);
  }
  if (PHOTO) Object.assign(PAINT, { clearcoatRoughness: 0.38, envMapIntensity: 0.84 });
  v3.gfx = { renderer, scene, camera, composer };   // for debugging from the console
  applyQuality();
  onResize();
}
// photo ?mb=1: an unlit depth-only render into mbRT, then the previous frame's view-projection for the blur pass to
// reproject against. A camera cut (a jump in position or angle) is not motion, so it resets instead of smearing.
let mbRT = null, mbDepthMat = null;
const _vp = new THREE.Matrix4(), _mbP = new THREE.Vector3();
function renderPackedDepth() {
  const prevOverride = scene.overrideMaterial, prevBg = scene.background, prevFog = scene.fog;
  scene.overrideMaterial = mbDepthMat; scene.background = null; scene.fog = null;
  if (v3.grass) v3.grass.group.visible = false;
  renderer.setRenderTarget(mbRT);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  if (v3.grass) v3.grass.group.visible = true;
  scene.overrideMaterial = prevOverride; scene.background = prevBg; scene.fog = prevFog;
}
// The angular blur on the rims, sidewall print and road use the same
// exposure in seconds, independently of the browser presentation rate.
function directDaylight() {
  return WX.daylight.value*(1-0.74*(v3.sun?.cover ?? WX.cover.value));
}
function exposureSeconds(shot=curShot()) {
  const base=v3.mb?.shutter ?? 0.004;
  if (!broadcast || PQ.has("mblur")) return base;
  // Use the same shutter time on the wheels and the rest of the frame.
  const cloud=v3.sun?.cover ?? WX.cover.value;
  const time=(v3.shutterRatio ?? 0.16)*(1+0.41*cloud);
  // A short daytime onboard exposure leaves movement in the near
  // track while keeping the braking boards readable on approach.
  const daylight=WX.daylight.value;
  const opening=shot==="tv" ? time : shot==="tcam" ? 0.62+0.18*cloud : 1;
  const night=shot==="tcam" ? 1.17 : 1;
  return base*(THREE.MathUtils.lerp(night,opening,daylight)+0.43*(v3.sun?.lamps ?? 0));
}
function renderMotionBlur(sel, dt) {
  const mb = v3.mb;
  if (!mb || !mb.enabled) return;
  if (mbRT) renderPackedDepth();
  const u = mb.uniforms;
  camera.updateMatrixWorld();
  _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  const last = v3.mbLast;
  const cut = !last || last.id!==sel?.id || last.shot!==v3.audioShot ||
    last.pos.distanceTo(camera.position) > 25 || last.quat.angleTo(camera.quaternion) > 0.4;
  u.tripod.value = !cut && last.pos.distanceToSquared(camera.position) < 0.0004;
  if (cut && v3.temporal) v3.temporal.uniforms.valid.value = false;
  u.prevVP.value.copy(cut ? _vp : last.vp);
  u.invVP.value.copy(_vp).invert();
  if (!last) v3.mbLast = { pos: camera.position.clone(), quat: camera.quaternion.clone(), vp: _vp.clone() };
  else { last.pos.copy(camera.position); last.quat.copy(camera.quaternion); last.vp.copy(_vp); }
  v3.mbLast.id=sel?.id;
  v3.mbLast.shot=v3.audioShot;
  const shutter = v3.exposure ?? exposureSeconds();
  const opening=v3.motion?.uniforms.openingPan.value;
  opening?.set(0,0);
  u.strength.value = broadcast && cut ? 0 : Math.min(1.5, shutter / Math.max(0.004, dt || 0.0167));
  if (mbRT) u.tDepth.value = mbRT.texture;
  u.cameraNear.value = camera.near; u.cameraFar.value = camera.far; u.jitter.value = TIME.value % 7;
  const focusMesh = sel && v3.cars.get(sel.id), focusPos = focusMesh ? focusMesh.g.position : null;
  v3.motion?.follow(focusMesh?.body?.matrixWorld,cut,focusMesh);
  u.hasCar.value = focusPos ? 1 : 0;
  if (focusPos) {   // keep the followed car sharp: an ellipse around it, in the depth band it occupies
    _mbP.copy(focusPos); _mbP.y += 0.6;
    const view = _mbP.clone().applyMatrix4(camera.matrixWorldInverse), dist = Math.max(1, -view.z), ndc = _mbP.project(camera);
    const r = 0.5 * 3.6 / (dist * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
    u.carUv.value.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5); u.carR.value.set(r / camera.aspect, r); u.carDepth.value = dist;
  }
  if (broadcast && focusPos && v3.audioShot==="tv") {
    // On a cut there is no valid previous projection. A TV head is
    // already following the subject before going on air. Project how far
    // it travels during the shutter interval, including the road grade.
    if(cut && opening && sel.v>0 && shutter>0) {
      const run=shutter*sel.v;
      const x=focusPos.x+Math.cos(sel.h)*run, z=focusPos.z-Math.sin(sel.h)*run;
      _mbP.set(x,focusPos.y+0.6+altitude(x,z)-altitude(focusPos.x,focusPos.z),z).project(camera);
      opening.set(u.carUv.value.x-0.5*(_mbP.x+1),u.carUv.value.y-0.5*(_mbP.y+1));
      u.tripod.value=true;
    }
    // A small damped focus pull. The camera-space depth of the car
    // drives the lens. Never carry focus across an edit or a replay rewind.
    const depth=u.carDepth.value;
    u.carDepth.value=v3.focusPull=broadcast.pullFocus(
      depth,cut ? null : v3.focusPull,dt,sel,camera.matrixWorldInverse);
  } else v3.focusPull=null;
  if (hyper) hyper.focusLens(u,camera,v3.audioShot,!!focusPos,broadcast ? directDaylight() : 0,v3.stop,!!broadcast,v3.gate);
  v3.rainFX?.update(camera, u);
}
function nearestIdx(pts, x, y) { let b = 0, bd = 1e18; for (let i = 0; i < pts.length; i++) { const d = (pts[i][0] - x) ** 2 + (pts[i][1] - y) ** 2; if (d < bd) { bd = d; b = i; } } return b; }
function mergeGeos(geos) {
  const pos = [], nor = [], uv = [], idx = []; let base = 0;
  for (const g of geos) {
    const p = g.attributes.position.array, nn = g.attributes.normal.array, u = g.attributes.uv ? g.attributes.uv.array : new Float32Array(p.length / 3 * 2);
    const ix = g.index ? g.index.array : [...Array(p.length / 3).keys()];
    for (let i = 0; i < p.length; i++) pos.push(p[i]);
    for (let i = 0; i < nn.length; i++) nor.push(nn[i]);
    for (let i = 0; i < u.length; i++) uv.push(u[i]);
    for (const i of ix) idx.push(i + base); base += p.length / 3;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------- race effects: sparks, tyre smoke, skid marks
const pendingSparks = [];
on("snap", (s) => {
  if (v3.on && s.sparks && s.sparks.length) {
    if (pendingSparks.length < 200) pendingSparks.push(...s.sparks);
    if (director.contacts.length < 20) director.contacts.push(...s.sparks);
  }
});
function pointsPool(cap, frag, blending, header = "") {
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("a", new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("sz", new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("seed", new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("kind", new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute("rot", new THREE.BufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage));
  const m = new THREE.ShaderMaterial({
    vertexShader: `attribute float a; attribute float sz; attribute float seed; attribute float kind; attribute float rot; varying float vA; varying float vSeed; varying float vKind; varying float vRot;
      void main(){ vA = a; vSeed = seed; vKind = kind; vRot = rot; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = sz * 700.0 / max(1.0, -mv.z); }`,
    fragmentShader: `varying float vA; varying float vSeed; varying float vKind; varying float vRot; ${header}
      void main(){ vec2 d = gl_PointCoord - 0.5; float cs = cos(vRot), sn = sin(vRot); d = mat2(cs, -sn, sn, cs) * d; float r = length(d); if (r > 0.5) discard; ${frag} }`,
    transparent: true, depthWrite: false, blending, fog: false,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.userData.noAO = true;
  return { pts, cap, list: [] };
}
// ---------------------------------------------------------- weather: rain, wet track, spray, a darker sky
// All driven by the server's weather {rain, wetness}: rain = falling streaks + clouds + light, wetness = the
// track (darker, glossier, reflective) and spray behind cars.
const WX = { rain: 0, wet: 0, roadWet: { value: 0 }, daylight: { value: 0 }, paintCover: { value: 0 }, cover: { value: 0 }, fog0: 0, mats: [], drops: null };
function buildRain() {
  const N = MOBILE ? 2600 : 9000;
  if (hyper) {
    WX.drops = hyper.rainLines(N, { value: 0 });
    v3.reflection?.waves.reset();
    scene.add(WX.drops);
    if (broadcast && v3.reflection) {
      v3.rainFX = broadcast.rainStreaks(scene, WX.drops.material.uniforms.inten, TIME, MOBILE);
      v3.roads.push(v3.rainFX.lines);   // exclude camera-space rain from the planar mirror
    }
    return;
  }
  const pos = new Float32Array(N * 6), p0 = new Float32Array(N * 6), end = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    const a = [Math.random(), Math.random(), Math.random()];
    for (let k = 0; k < 2; k++) { p0.set(a, (i * 2 + k) * 3); end[i * 2 + k] = k; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("p0", new THREE.BufferAttribute(p0, 3));
  g.setAttribute("endv", new THREE.BufferAttribute(end, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { time: TIME, cam: { value: new THREE.Vector3() }, inten: { value: 0 }, box: { value: new THREE.Vector3(70, 34, 70) } },
    vertexShader: `uniform float time; uniform vec3 cam; uniform float inten; uniform vec3 box;
      attribute vec3 p0; attribute float endv; varying float vA;
      void main(){
        vec3 vel = vec3(1.6, -17.0, 0.9);
        vec3 lo = cam - box * 0.5;
        vec3 w = lo + mod(p0 * box * 7.0 + vel * time - lo, box);          // world-anchored, wraps around the camera
        w -= endv * normalize(vel) * 0.85;                                  // a short streak
        float on = step(fract(p0.y * 41.0 + p0.x * 13.0), inten);           // fewer drops in light rain
        vA = on * mix(0.32, 0.05, endv) * smoothstep(0.0, 6.0, distance(w, cam));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: "varying float vA; void main(){ if (vA < 0.005) discard; gl_FragColor = vec4(0.82, 0.86, 0.92, vA); }",
    transparent: true, depthWrite: false, fog: false,
  });
  const lines = new THREE.LineSegments(g, m);
  lines.frustumCulled = false; lines.userData.noAO = true; lines.renderOrder = 5;
  scene.add(lines);
  WX.drops = lines;
}
function updateWeather() {
  // Sample camera links can pin the sun for repeatable daytime views.
  // Precipitation and road conditions always come from the snapshot.
  const w=S.latest?.weather;
  const r=WX.rain=w?.rain ?? 0, wt=WX.wet=w?.wetness ?? 0;
  const gloom=Math.min(1,r*1.2);
  if (WX.drops) {
    WX.drops.visible = r > 0.02;
    WX.drops.material.uniforms.inten.value = r;
    if (!hyper) WX.drops.material.uniforms.cam.value.copy(camera.position);
  }
  WX.cover.value = gloom;
  WX.roadWet.value = wt;
  if (v3.grass) v3.grass.U.uWet.value = wt;
  for (const [m, dry, wetR, dark, env] of WX.mats) {   // wet track: darker with a soft sheen (not a mirror)
    m.roughness = dry + (wetR - dry) * wt;
    m.color.setScalar((m.userData.tint ?? 1) * (1 - dark * wt));
    if (m.userData.stone) m.color.multiply(m.userData.stone);
    m.envMapIntensity = (m.userData.envBase ?? 1) + env * wt;
    if (m.userData.wetU) m.userData.wetU.value = wt;
  }
  const sunTime=S.sample && PQ.get("light")==="day" ? solarTime(14*3600) : solarTime(serverNow(),PQ.get("cycle")==="fast");
  v3.sun=v3.rig.update(sunTime,gloom,wt,scene,WX.fog0,T.scenery_seed);
  const skyCover=v3.sun.cover ?? gloom;
  WX.daylight.value=v3.sun.day;
  WX.paintCover.value=v3.sun.day*skyCover;
  if (broadcast && v3.temporal) {
    const u=v3.temporal.uniforms, { x,y,z,day,dusk,direct }=v3.sun;
    u.airLight.value.copy(scene.fog.color).multiplyScalar(0.47+0.13*day);
    u.sunRay.value.set(x,y,z,direct*(1-skyCover));
    // The distance fog already sets the horizon. On a clear afternoon
    // the low layer should not veil a car just 80 m from the camera.
    // Sky cover alone does not imply poor visibility at ground level.
    // Reserve the dense layer for moisture in the air.
    const dry=0.000054+0.000041*skyCover+0.000116*v3.sun.open;
    u.airDensity.value=THREE.MathUtils.lerp(0.00047,dry,day*(1-gloom))
      +0.00057*dusk+0.00042*gloom+0.00023*day*gloom;
  }
}

function buildFx() {
  const spark = pointsPool(700, "gl_FragColor = vec4(vec3(6.0, 3.4, 1.2) * vA, vA * (1.0 - r * 2.0));", THREE.AdditiveBlending);
  const smoke = pointsPool(900, `
    if (vKind > 1.5) {
      vec3 stone = mix(vec3(0.07,0.052,0.034),vec3(0.44,0.36,0.28),vSeed);
      // Give each thrown stone a chipped face with a lit and a shaded
      // side. Preserve coverage as the edge becomes subpixel.
      vec2 chip=gl_PointCoord-0.5;
      float angle=6.283185*vSeed;
      chip=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*chip;
      float outline=max(abs(chip.x)*0.98+abs(chip.y)*0.45,abs(chip.y)*1.31-0.18*chip.x);
      float edge=max(0.025,fwidth(outline)*0.53);
      float opacity=1.0-smoothstep(0.43-edge,0.43+edge,outline);
      float facet=0.56+0.71*smoothstep(-0.05,0.16,chip.x-0.37*chip.y);
      gl_FragColor = vec4(stone * (0.31+0.72*sunlight)*facet, vA*opacity);
      return;
    }
    vec2 p = (gl_PointCoord - 0.5) * 2.0;
    vec2 flow = p * 2.1 + vec2(vSeed * 19.0, -vSeed * 13.0) + vec2(time * 0.08, -time * 0.06);
    float fine = vn(flow * 6.0 + 2.4), broad = vn(flow * 2.7);
    float warp = vn(flow * 1.6 + 8.3);
    float edge = 0.76 + (fine - 0.5) * 0.24 + (warp - 0.5) * 0.16;
    float radius = length(p) * (0.94 + (broad - 0.5) * 0.2);
    float body = 1.0 - smoothstep(edge - 0.17, edge + 0.12, radius);
    float core = exp(-radius * radius * 2.4);
    float density = clamp(body * (0.45 + 0.55 * fine) + core * 0.16, 0.0, 1.0);
    float light = clamp(0.82 + fine * 0.22 - radius * 0.1, 0.0, 1.0);
    vec3 tint = mix(vec3(0.39, 0.41, 0.44), vec3(0.78, 0.8, 0.82), light);
    if (vKind > 0.5) {
      tint = vec3(0.71,0.542,0.371) * (0.26+0.76*sunlight) * (0.58+0.44*light);
      density *= (0.34 + 0.97*broad)*(1.0-smoothstep(0.69,1.0,length(p)));
      tint*=0.79+0.24*warp+0.13*fine;
    }
    gl_FragColor = vec4(tint, density * vA);`,
    THREE.NormalBlending, `uniform float time; uniform float sunlight; ${GLSL_NOISE}`);
  smoke.pts.material.uniforms.time = TIME;
  smoke.pts.material.uniforms.sunlight = WX.daylight;
  const sprayCap = MOBILE ? 900 : BALANCED ? 2200 : 4800;
  const spray = {
    pts: hyper ? hyper.sprayMist(sprayCap, GLSL_NOISE) : new THREE.InstancedMesh(
      new THREE.SphereGeometry(1, 10, 8),
      new THREE.MeshPhysicalMaterial({
        color: 0xd8e7ed, roughness: 0.055, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.025,
        ior: 1.333, envMapIntensity: 1.35, transparent: true, opacity: 0.78, depthWrite: false,
      }),
      sprayCap,
    ),
    cap: sprayCap,
    list: [],
  };
  spray.pts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  spray.pts.count = 0; spray.pts.frustumCulled = false; spray.pts.userData.noAO = true; spray.pts.renderOrder = 7;
  const sheetMaterial = new THREE.MeshPhysicalMaterial({
    color: 0xc8dce5, roughness: 0.08, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.035,
    ior: 1.333, envMapIntensity: 1.45, transparent: true, opacity: 0.72,
    depthWrite: false, side: THREE.DoubleSide,
  });
  const sheetCap = MOBILE ? 24 : BALANCED ? 48 : 96;
  const sheetState = hyper
    ? { sheets: hyper.splashMesh(sheetCap, sheetMaterial, GLSL_NOISE) }
    : buildLegacySheets(sheetCap, sheetMaterial);
  const { sheets } = sheetState;
  scene.add(spark.pts, smoke.pts, spray.pts, sheets);
  const SK = 4000, skidG = new THREE.PlaneGeometry(1, 0.26); skidG.rotateX(-Math.PI / 2);
  const skid = new THREE.InstancedMesh(skidG, layer(new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.42, depthWrite: false }), 5), SK);
  const rubber = new THREE.Color(0x0a0a0a), rut = new THREE.Color(0x897359);
  skid.setColorAt(0,rubber);
  skid.count = 0; skid.frustumCulled = false; skid.userData.noAO = true; scene.add(skid);
  return {
    spark, smoke, spray, ...sheetState,
    skid, rubber, rut, skidN: 0, SK, lastSnap: null, marks: new Map(), gravelEmit: new Map(), smokeEmit: new Map(), sprayEmit: new Map(), puddleEmit: new Map(),
  };
}
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _waterPosition = new THREE.Vector3(), _waterScale = new THREE.Vector3(), _waterDirection = new THREE.Vector3();
const _waterQuaternion = new THREE.Quaternion(), _waterMatrix = new THREE.Matrix4();
function buildLegacySheets(sheetCap, sheetMaterial) {
  const sheetRows = 8, sheetCols = 12;
  const sheetPos = [], sheetUv = [], sheetAlpha = [], sheetIndex = [];
  for (let r = 0; r <= sheetRows; r++) {
    const t = r / sheetRows;
    for (let c = 0; c <= sheetCols; c++) {
      const u = c / sheetCols * 2 - 1, edge = Math.abs(u);
      const ripple = Math.sin(c * 2.4 + r * 1.7) * 0.025 * t;
      sheetPos.push(
        -1.35 * t + u * 0.1 * t,
        0.045 + Math.sin(Math.PI * t) * (0.68 + 0.15 * (1 - u * u)) + ripple,
        0.08 + 0.62 * t + u * (0.04 + 0.22 * t) + ripple,
      );
      sheetUv.push(c / sheetCols, t);
      sheetAlpha.push((0.82 - 0.22 * t) * (1 - 0.72 * edge * edge));
      if (r < sheetRows && c < sheetCols) {
        const a = r * (sheetCols + 1) + c, b = a + sheetCols + 1;
        sheetIndex.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
  }
  const sheetGeometry = new THREE.BufferGeometry();
  sheetGeometry.setAttribute("position", new THREE.Float32BufferAttribute(sheetPos, 3));
  sheetGeometry.setAttribute("uv", new THREE.Float32BufferAttribute(sheetUv, 2));
  sheetGeometry.setAttribute("sprayAlpha", new THREE.Float32BufferAttribute(sheetAlpha, 1));
  sheetGeometry.setIndex(sheetIndex); sheetGeometry.computeVertexNormals();
  const sheetAlphaAttribute = new THREE.InstancedBufferAttribute(new Float32Array(sheetCap), 1);
  sheetGeometry.setAttribute("instanceAlpha", sheetAlphaAttribute);
  sheetMaterial.onBeforeCompile = (shader) => {
    shader.uniforms.sprayTime = TIME;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float sprayAlpha; attribute float instanceAlpha; varying float vSprayAlpha; varying float vInstanceAlpha; varying vec2 vSprayUv;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSprayAlpha = sprayAlpha; vInstanceAlpha = instanceAlpha; vSprayUv = uv;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float sprayTime; varying float vSprayAlpha; varying float vInstanceAlpha; varying vec2 vSprayUv;\n${GLSL_NOISE}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float film = vn(vSprayUv * vec2(18.0, 7.0) + vec2(sprayTime * 0.3, 0.0));
        float threads = smoothstep(0.12, 0.38, film);
        diffuseColor.a *= vSprayAlpha * vInstanceAlpha * (0.25 + 0.75 * film) * threads;
        diffuseColor.rgb *= mix(0.78, 1.16, film);`);
  };
  sheetMaterial.customProgramCacheKey = () => "puddle-water-sheet-v1";
  const sheets = new THREE.InstancedMesh(sheetGeometry, sheetMaterial, sheetCap);
  sheets.count = sheetCap; sheets.frustumCulled = false; sheets.userData.noAO = true; sheets.renderOrder = 6;
  const hidden = new THREE.Matrix4().compose(new THREE.Vector3(0, -100, 0), new THREE.Quaternion(), new THREE.Vector3(0.001, 0.001, 0.001));
  for (let i = 0; i < sheetCap; i++) sheets.setMatrixAt(i, hidden);
  sheets.instanceMatrix.needsUpdate = true;
  return { sheets, sheetAlpha: sheetAlphaAttribute.array, sheetAlphaAttribute, sheetBursts: [], sheetBusy: new Uint8Array(sheetCap), sheetNext: 0, sheetCap };
}

function updateLegacySheets(dt) {
  const liveSheets = [];
  for (const burst of fx.sheetBursts) {
    burst.age += dt;
    if (burst.age >= burst.life) { fx.sheetBusy[burst.slot] = 0; continue; }
    const age = burst.age, fade = 1 - age / burst.life;
    const ch = Math.cos(burst.h), sh = Math.sin(burst.h);
    const back = burst.speed * 0.24 * age;
    const outward = (3.5 + burst.speed * 0.04) * age * burst.side;
    const x = burst.x - ch * back + sh * outward;
    const z = burst.z + sh * back + ch * outward;
    const y = Math.max(0.04, burst.y + burst.lift * age - 4.9 * age * age);
    const growth = 0.72 + 0.5 * Math.min(1, age / 0.08);
    const speed = Math.min(1, burst.speed / 60);
    _q.setFromAxisAngle(_up, burst.h);
    fx.sheets.setMatrixAt(burst.slot, _m4.compose(
      _v.set(x, y+altitude(x,z), z), _q,
      _s.set(1.2 + speed * 0.7, 0.6 + speed * 0.5, burst.side * (0.8 + speed * 0.6) * growth),
    ));
    fx.sheetAlpha[burst.slot] = burst.strength * fade * 0.85;
    liveSheets.push(burst);
  }
  fx.sheetBursts = liveSheets;
  fx.sheets.visible = liveSheets.length > 0;
  if (fx.sheets.visible) {
    fx.sheets.instanceMatrix.needsUpdate = true;
    fx.sheetAlphaAttribute.needsUpdate = true;
  }
}

// Replay rewinds also emit session. Discard tyre and particle history
// before presenting the new grid, including when the track is reused.
on("session",()=>{
  v3.water?.reset();
  v3.mist?.reset();
  v3.prints?.reset();
  v3.puddles.clear();
  if(v3.reflection) {
    v3.reflection.waves.reset();
    v3.reflection.trail.paths.length=0;
  }
  for(const m of v3.cars.values()) {
    m.lastSpeed=null;
    m.transmission=null;
  }
  pendingSparks.length=0;
  if(!fx) return;
  for(const pool of [fx.smoke,fx.spray,fx.spark]) pool.list.length=0;
  for(const history of [fx.marks,fx.smokeEmit,fx.sprayEmit,fx.puddleEmit,fx.gravelEmit]) history.clear();
  fx.skidN=fx.skid.count=0;
  fx.sheets.reset?.();
  if(fx.sheetBursts) fx.sheetBursts.length=0;
});

function updateFx(cars, dt) {
  if (!fx) return;
  const activeEmitters = new Set();
  if (!hyper) fx.sheetAlpha.fill(0);
  const waves = WX.wet > 0.06 && v3.reflection?.waves;
  const focus = waves && cars.find(c => c.id === S.selected);
  const wakeTime = performance.now() / 1000;
  // Only run the individual spray and splash simulation where droplets
  // resolve. A telephoto lens can still see them from farther away. Keep
  // recording tyre trails around the focus and leave plume history intact.
  const dropRange = broadcast ? Math.max(64,Math.min(210,52*camera.projectionMatrix.elements[5])) : Infinity;
  const windX = 1.6 + 0.85 * Math.sin(0.81 * wakeTime);
  const windZ = 0.9 + 0.65 * Math.cos(0.54 * wakeTime);
  if (waves) {
    if (focus && curShot() !== "orbit") waves.center(focus.x, -focus.y);
    else waves.center(camera.position.x, camera.position.z);
    waves.setWater(v3.water.basinAt, WX.wet, v3.water);
  } else if (fx.wavesActive) {
    v3.reflection.waves.reset();
    v3.reflection.trail.paths.length = 0;
  }
  fx.wavesActive = !!waves;
  if (hyper) WX.drops.updateRain(camera, dt, windX, windZ, waves);
  v3.puddles.clear();
  // collision sparks queued from every snapshot (none are missed if frames drop)
  {
    const queued = pendingSparks.splice(0);
    for (const sp of queued) for (let i = 0; i < 10 + 22 * sp.p && fx.spark.list.length < fx.spark.cap; i++) {
      const a = Math.random() * Math.PI * 2, v = 6 + Math.random() * 22, life = 0.25 + Math.random() * 0.5;
      fx.spark.list.push({ x: sp.x, y: 0.35, z: -sp.y, vx: Math.cos(a) * v, vy: 1.5 + Math.random() * 6, vz: Math.sin(a) * v, life, max: life, s: 0.05 + Math.random() * 0.05 });
    }
  }
  for (const c of cars) {
    const v = c.v || 0, ch = Math.cos(c.h), sh = Math.sin(c.h), brake = c.brk || 0;
    activeEmitters.add(c.id);
    const sliding = c.slide && v > 6;
    const gravel = v3.gravel?.wheels(c,PIV,ch,sh) || 0;
    const nearbyDrops = !broadcast || c.id===S.selected ||
      (c.x-camera.position.x)**2 + (c.y+camera.position.z)**2 < dropRange*dropRange;
    // Keep space in the pool for collision bursts. Plank sparks never
    // enter the incident queue or cut the director to a false collision.
    if (nearbyDrops && !gravel && fx.spark.list.length < fx.spark.cap - 100) {
      plankSparks(c, dt, (x, y, vx, vy, life) => {
        fx.spark.list.push({ x, y: 0.06, z: -y, vx, vy: 0.55 + Math.random() * 2.35,
          vz: -vy, life, max: life, s: 0.045 + Math.random() * 0.052 });
      });
    }
    if (gravel && nearbyDrops) nightCircuit.disturbGravel(fx,c,gravel,PIV,ch,sh,dt,WX.wet);
    const hubs=v3.cars.get(c.id)?.wheels;
    if (sliding && hubs?.length) {
      const emit = fx.smokeEmit.get(c.id) || [0, 0, 0, 0];
      fx.smokeEmit.set(c.id, emit);
      for(let index=0;index<4;index++) {
        const wheel=hubs[index], axle=wheel.front ? PIV.F : PIV.R;
        if (gravel & (1<<index) || wheel.grass) continue;
        const slip=Math.abs(wheel.slip);
        const drift=brake<0.65 && !wheel.front ? 0.5 : 0;
        const smokePower=Math.min(1,Math.max(slip,drift)*v/32)*(1-WX.wet)*(1-wheel.water);
        emit[index] += dt * 13 * smokePower;
        if (fx.smoke.list.length >= fx.smoke.cap) {
          emit[index] = Math.min(emit[index], 1);
          continue;
        }
        while (emit[index] >= 1 && fx.smoke.list.length < fx.smoke.cap) {
          emit[index] -= 1;
          const side = index % 2 ? 1 : -1;
          const localZ = Math.abs(axle[2]) * side;
          const wx = c.x + ch * axle[0] + sh * localZ;
          const wy = c.y + sh * axle[0] - ch * localZ;
          const life = 1.5 + Math.random() * 1.2;
          const wake = Math.min(18, v * (0.08 + Math.random() * 0.05));
          fx.smoke.list.push({
            x: wx, y: 0.08 + Math.random() * 0.12, z: -wy,
            vx: -ch * wake + (Math.random() - 0.5) * 1.4,
            vy: 0.35 + Math.random() * 0.65,
            vz: sh * wake + (Math.random() - 0.5) * 1.4,
            life, max: life, s: 0.26 + Math.random() * 0.24,
            grow: 0.8 + Math.random() * 0.65,
            intensity: smokePower * (0.7 + Math.random() * 0.3),
            seed: Math.random(),
          });
        }
      }
    }
    // Wet tyres throw an outward splash fan and a trail of smaller airborne drops.
    const sprayPower = WX.wet * Math.min(1, v / 60);
    const nearTrail = focus && (c.x-focus.x)**2+(c.y-focus.y)**2 < 110*110;
    if (sprayPower > 0.12 && v > 12 && (nearbyDrops || nearTrail)) {
      const emit = fx.sprayEmit.get(c.id) || [0, 0, 0, 0];
      const puddleEmit = fx.puddleEmit.get(c.id) || { phase: [0, 0, 0, 0], inside: [false, false, false, false] };
      fx.sprayEmit.set(c.id, emit);
      fx.puddleEmit.set(c.id, puddleEmit);
      // Reserve particle density for cars close enough to resolve individual droplets.
      const closeSpray = hyper && (c.id === S.selected ||
        (camera.position.x - c.x) ** 2 + (camera.position.z + c.y) ** 2 < 35 ** 2);
      for (const [axle, index] of [[PIV.F, 0], [PIV.F, 1], [PIV.R, 2], [PIV.R, 3]]) {
        const rate = closeSpray ? 22 + 34 * sprayPower : 3 + 3 * sprayPower;
        emit[index] += dt * rate;
        const side = index % 2 ? 1 : -1;
        const localZ = Math.abs(axle[2]) * side;
        const wx = c.x + ch * axle[0] + sh * localZ;
        const wy = c.y + sh * axle[0] - ch * localZ;
        if (waves) {
          // Sweep the contact patch between snapshots. Never bridge a teleport.
          const tracks = puddleEmit.tracks ??= [];
          const last = tracks[index] ??= { x: wx, z: -wy };
          const dx = wx - last.x, dz = -wy - last.z;
          const travel = Math.hypot(dx, dz);
          if (index >= 2 && focus && Math.hypot(wx - focus.x, wy - focus.y) < 105) {
            v3.reflection.trail.record(last.x, last.z, wx, -wy, sprayPower, wakeTime, v);
          }
          const steps = travel > 12 ? 1 : Math.max(1, Math.ceil(travel / waves.spacing));
          if (Math.abs(wx / waves.spacing - waves.x - waves.n / 2) < waves.n &&
              Math.abs(-wy / waves.spacing - waves.z - waves.n / 2) < waves.n) {
            for (let k = 1; k <= steps; k++) {
              const x = last.x + dx * k / steps, z = last.z + dz * k / steps;
              waves.impact(x, z, sprayPower * Math.min(1, travel / waves.spacing));
            }
          }
          last.x = wx; last.z = -wy;
        }
        if (!nearbyDrops) {
          emit[index] = puddleEmit.phase[index] = 0;
          puddleEmit.inside[index] = false;
          continue;
        }
        const puddleStrength = v3.water?.puddleAt(wx, -wy, WX.wet) ?? 0;
        if (puddleStrength > 0.22) {
          v3.puddles.set(c.id, Math.max(v3.puddles.get(c.id) || 0, puddleStrength));
          if (!puddleEmit.inside[index]) puddleEmit.phase[index] = 1;
          puddleEmit.inside[index] = true;
          puddleEmit.phase[index] += dt * (3 + 3 * puddleStrength);
          while (puddleEmit.phase[index] >= 1 && fx.spray.list.length < fx.spray.cap) {
            puddleEmit.phase[index] -= 1;
            const count = hyper ? (closeSpray ? 52 : 10) : 32;
            for (let i = 0; i < count && fx.spray.list.length < fx.spray.cap; i++) {
              const fan = i / (count - 1) * 2 - 1;
              const arc = Math.sqrt(Math.max(0, 1 - fan * fan));
              const wake = hyper ? -v * (0.18 + Math.random() * 0.45)
                : v * (0.18 + (fan + 1) * 0.07) + Math.random() * 2;
              const outward = hyper ? side * (1.2 + arc * 7 * sprayPower) * (0.65 + Math.random() * 0.7)
                : side * (3 + arc * 8) + fan * 2 + (Math.random() - 0.5) * 2;
              const vx = -ch * wake + sh * outward + (Math.random() - 0.5) * 1.2;
              const vz = sh * wake + ch * outward + (Math.random() - 0.5) * 1.2;
              const life = 0.5 + Math.random() * 0.42;
              fx.spray.list.push({
                x: wx + (Math.random() - 0.5) * 0.08, y: 0.12 + Math.random() * 0.1, z: -wy + (Math.random() - 0.5) * 0.08,
                vx, vy: hyper ? 0.55 + arc * (0.8 + 3.6 * sprayPower) * Math.random()
                  : 1.5 + arc * (2.5 + sprayPower * 1.8) + Math.random() * 1.6, vz,
                drop: hyper && i % 2 !== 0,
                life, max: life, s: i % 7 === 0 ? 0.045 + arc * 0.025 : 0.014 + Math.random() * 0.027,
                kind: 1, bounced: false,
              });
            }
            if (hyper) {
              fx.sheets.launch(wx, -wy, c.h, side, v, puddleStrength);
              continue;
            }
            let slot = fx.sheetNext, probes = 0;
            while (fx.sheetBusy[slot] && probes < fx.sheetCap) {
              slot = (slot + 1) % fx.sheetCap; probes++;
            }
            if (probes === fx.sheetCap) {
              const oldest = fx.sheetBursts.shift();
              slot = oldest.slot; fx.sheetBusy[slot] = 0;
            }
            fx.sheetBusy[slot] = 1; fx.sheetNext = (slot + 1) % fx.sheetCap;
            fx.sheetBursts.push({
              x: wx, y: 0.12, z: -wy, h: c.h, side, speed: v,
              lift: 2.4 + v * 0.035, strength: puddleStrength, age: 0,
              life: 0.28 + Math.random() * 0.12, slot,
            });
          }
        } else {
          puddleEmit.phase[index] = 0;
          puddleEmit.inside[index] = false;
        }
        if (fx.spray.list.length >= fx.spray.cap) {
          emit[index] = Math.min(emit[index], 1);
          puddleEmit.phase[index] = Math.min(puddleEmit.phase[index], 1);
          continue;
        }
        while (emit[index] >= 1 && fx.spray.list.length < fx.spray.cap) {
          emit[index] -= 1;
          const count = 2 + Math.round(2 * sprayPower);
          for (let i = 0; i < count && fx.spray.list.length < fx.spray.cap; i++) {
              const micro = i > 0 && Math.random() < 0.55;
              const life = 0.5 + Math.random() * 0.5;
              const wake = (hyper ? -1 : 1) * v * (0.14 + Math.random() * 0.2);
              const outward = side * (hyper ? -0.8 + Math.random() * (3.5 + 3 * sprayPower) : 3 + Math.random() * 5);
            const vx = -ch * wake + sh * outward + (Math.random() - 0.5) * 1.5;
            const vz = sh * wake + ch * outward + (Math.random() - 0.5) * 1.5;
            const lag = closeSpray ? v * Math.min(dt, (emit[index] + Math.random()) / rate) : 0;
            fx.spray.list.push({
                x: wx - ch * lag, y: 0.1 + Math.random() * 0.18, z: -wy + sh * lag,
                firstStep: closeSpray ? lag / v : undefined,
                vx, vy: 0.8 + Math.random() * (hyper ? 2.2 + 2.8 * sprayPower : 2.2), vz,
                life, max: life, s: micro ? 0.012 + Math.random() * 0.015 : 0.025 + Math.random() * 0.027,
                kind: 1, bounced: false,
            });
          }
        }
        }
      } else {
        const puddleEmit = fx.puddleEmit.get(c.id);
        if (puddleEmit) {
          puddleEmit.tracks = null; puddleEmit.phase.fill(0); puddleEmit.inside.fill(false);
        }
      }
    // Each mark follows the wheel that actually generated smoke or
    // displaced gravel. Break the stroke on a reset or a discontinuity.
    if ((!sliding && !gravel) || !hubs?.length) { fx.marks.delete(c.id); continue; }
    let last=fx.marks.get(c.id);
    if(!last) fx.marks.set(c.id,last=[]);
    for(let i=0;i<4;i++) {
      const w=hubs[i], loose=gravel & (1<<i);
      if(!loose && (w.grass || w.water>0.25 || (Math.abs(w.slip)<0.24 && (w.front || brake>=0.65)))) {
        last[i]=null; continue;
      }
      const x=c.x+ch*w.at.x+sh*w.at.z, y=c.y+sh*w.at.x-ch*w.at.z;
      const prev=last[i];
      if(!prev || prev.loose!==loose) { last[i]={x,y,loose}; continue; }
      const d=Math.hypot(x-prev.x,y-prev.y);
      if(d<(loose ? .098 : .25)) continue;
      if(loose && v3.prints) {
        v3.prints.stroke(prev.x,-prev.y,x,-y,w.front ? .303 : .388);
        prev.x=x; prev.y=y;
        continue;
      }
      const mx=(x+prev.x)/2, my=(y+prev.y)/2, angle=Math.atan2(y-prev.y,x-prev.x);
      prev.x=x; prev.y=y;
      if(d>6) continue;
      const {bank,rise}=slope(mx,-my,angle);
      _q.setFromEuler(new THREE.Euler(-Math.atan(bank),angle,Math.atan(rise),"YZX"));
      fx.skid.setColorAt(fx.skidN % fx.SK, loose ? fx.rut : fx.rubber);
      fx.skid.setMatrixAt(fx.skidN % fx.SK, _m4.compose(_v.set(mx,altitude(mx,-my)+0.03,-my),_q,_s.set(d+0.05,1,loose ? 1.28 : 1)));
      fx.skidN++;
      fx.skid.count=Math.min(fx.SK,fx.skidN);
      fx.skid.instanceMatrix.needsUpdate=fx.skid.instanceColor.needsUpdate=true;
    }
  }
  for (const id of fx.marks.keys()) if (!activeEmitters.has(id)) fx.marks.delete(id);
  if (hyper) fx.sheets.advance(dt, windX, windZ, waves, fx.spray);
  else updateLegacySheets(dt);
  for (const id of fx.smokeEmit.keys()) if (!activeEmitters.has(id)) fx.smokeEmit.delete(id);
  for (const id of fx.gravelEmit.keys()) if (!activeEmitters.has(id)) fx.gravelEmit.delete(id);
  for (const id of fx.sprayEmit.keys()) if (!activeEmitters.has(id)) fx.sprayEmit.delete(id);
  for (const id of fx.puddleEmit.keys()) if (!activeEmitters.has(id)) fx.puddleEmit.delete(id);
  const lensScale = canvas.height*camera.projectionMatrix.elements[5]/1400;
  const step = (pool, grav, drag, grow, fade) => {
    if (pool === fx.smoke || pool === fx.spray) {
      const cp = camera.position;
      // Keep the same back-to-front ordering with one distance per particle.
      for (const p of pool.list) {
        p.distanceSq = (p.x - cp.x) ** 2 + (p.y + altitude(p.x,p.z) - cp.y) ** 2 + (p.z - cp.z) ** 2;
      }
      pool.list.sort((a, b) => b.distanceSq - a.distanceSq);
    }
    if (pool === fx.spray) {
      let n = 0;
      for (const p of pool.list) {
        const stepTime = p.firstStep ?? dt;
        p.firstStep = undefined;
        p.life -= stepTime; if (p.life <= 0) continue;
        if (hyper) {
          // Small droplets entrain in the wind sooner than heavy spray.
          if (p.drag === undefined) {
            const size = Math.min(1, p.s / 0.07);
            p.drag = (p.drop ? 3.5 : 6.4) / (0.8 + size);
            p.mass = (p.drop ? 2.4 : 0.45) * size * size;
          }
          if (!hyper.flyDrop(p, stepTime, windX, windZ, waves)) continue;
          // Match sprayMist's packed matrix directly, without composing a
          // quaternion or copying a temporary matrix for each droplet.
          const data = pool.pts.instanceMatrix.array, i = n * 16;
          data[i] = broadcast && !p.drop ? p.s*0.54 : p.s;
          data[i + 1] = p.vx;
          data[i + 2] = p.vy;
          data[i + 4] = p.vz;
          data[i + 5] = p.life / p.max;
          data[i + 10] = p.drop ? -1 : 1;
          data[i + 12] = p.x;
          data[i + 13] = p.y+altitude(p.x,p.z);
          data[i + 14] = p.z;
          data[i + 15] = 1;
        } else {
          p.vy -= grav * stepTime;
          const damping = Math.pow(drag, stepTime * 60);
          p.vx *= damping; p.vy *= damping; p.vz *= damping;
          p.x += p.vx * stepTime;
          const nextY = p.y + p.vy * stepTime;
          if (p.vy < 0 && nextY < 0.04) {
            p.y = 0.04;
            if (!p.bounced) {
              p.vy = Math.abs(p.vy) * 0.18; p.vx *= 0.4; p.vz *= 0.4; p.bounced = true;
            } else {
              p.vy = 0; p.life = Math.min(p.life, 0.1);
            }
          } else p.y = nextY;
          p.z += p.vz * stepTime;
          _waterDirection.set(p.vx, p.vy, p.vz);
          if (_waterDirection.lengthSq() > 0.0001) _waterQuaternion.setFromUnitVectors(_up, _waterDirection.normalize());
          else _waterQuaternion.identity();
          _waterScale.set(p.s * 0.72, p.s * 1.35, p.s * 0.72);
          _waterPosition.set(p.x, p.y+altitude(p.x,p.z), p.z);
          pool.pts.setMatrixAt(n, _waterMatrix.compose(_waterPosition, _waterQuaternion, _waterScale));
        }
        pool.list[n++] = p;
      }
      pool.list.length = n; pool.pts.count = n; pool.pts.visible = n > 0;
      if (n) {
        // Survivors are packed into the first n slots. The unused capacity
        // doesn't need to cross the CPU/GPU boundary every frame.
        const matrix = pool.pts.instanceMatrix;
        matrix.clearUpdateRanges();
        matrix.addUpdateRange(0, n * 16);
        matrix.needsUpdate = true;
      }
      return;
    }
    pool.pts.visible = pool.list.length > 0;
    if (!pool.pts.visible) return;
    const P = pool.pts.geometry.attributes.position.array, A = pool.pts.geometry.attributes.a.array, S = pool.pts.geometry.attributes.sz.array;
    const Seed = pool.pts.geometry.attributes.seed.array, Kind = pool.pts.geometry.attributes.kind.array, Rot = pool.pts.geometry.attributes.rot.array;
    let n = 0, active = 0;
    for (const p of pool.list) {
      p.life -= dt; if (p.life <= 0) continue;
      const stone = p.kind === 2, dust = p.kind === 1;
      p.vy -= (stone ? 9.81 : dust ? -0.16 : grav) * dt;
      const damping = Math.pow(stone ? 0.997 : dust ? 0.973 : drag, dt * 60);
      p.vx *= damping; p.vy *= damping; p.vz *= damping;
      if (pool === fx.smoke && !stone) {
        const age = p.max - p.life, phase = p.seed * Math.PI * 2;
        p.vx += Math.sin(age * 2.7 + phase) * 0.32 * dt;
        p.vz += Math.cos(age * 2.1 + phase) * 0.27 * dt;
        if (dust) { p.vx += windX*dt; p.vz += windZ*dt; }
      }
      p.x += p.vx * dt;
      const nextY = p.y + p.vy * dt;
      if (stone && nextY < 0.05) {
        if (p.vy > -1.35) continue;
        p.vy *= -0.31; p.vx *= 0.55; p.vz *= 0.55;
      }
      p.y = Math.max(0.05, nextY);
      p.z += p.vz * dt; p.s += (p.grow ?? grow) * dt;
      pool.list[active++] = p;
      // The depth-aware volume pass owns the airborne fraction. Keep
      // the individual stones and fallback sprites in the point batch.
      if (dust && v3.mist) continue;
      const k = p.life / p.max;
      P[n * 3] = p.x; P[n * 3 + 1] = p.y+altitude(p.x,p.z); P[n * 3 + 2] = p.z;
      // A dust puff entrains air as it rises. Holding its opacity
      // constant while it spreads would create mass proportional to
      // projected area, eventually obscuring the entire corner.
      const dilution=dust && pool===fx.smoke ? 1/(1+0.78*(p.s*p.s-p.initialArea)) : 1;
      A[n] = stone ? 0.88 : fade(k) * (p.intensity ?? 1) * dilution;
      S[n] = p.s * (p.kind ? lensScale : 1);
      Seed[n] = p.seed ?? 0; Kind[n] = p.kind ?? 0; Rot[n] = p.rot ?? 0; n++;
    }
    pool.list.length = active;
    pool.pts.geometry.setDrawRange(0, n);
    for (const k of ["position", "a", "sz", "seed", "kind", "rot"]) pool.pts.geometry.attributes[k].needsUpdate = true;
  };
  step(fx.spark, 14, 0.985, 0, (k) => k);
  step(fx.smoke, -0.65, 0.992, 0, (k) => 0.28 * Math.min(1, (1 - k) * 8) * Math.min(1, k * 3));
  step(fx.spray, 9.8, 0.994, 3.4, (k) => 0.72 * k * Math.min(1, (1 - k) * 8));
  if (waves) v3.reflection.updateWaves(dt, focus, wakeTime);
}

// ---------------------------------------------------------- the car
// wheel centres of the NOVA model (game car frame: x forward, y up, z right), used by the pit crews
const PIV = { F: [NOVA.wheel.FR.x, NOVA.radius, NOVA.wheel.FR.z], R: [NOVA.wheel.RR.x, NOVA.radius, NOVA.wheel.RR.z] };
// The simulation reports the midpoint between axles. NOVA's origin is 25 cm
// ahead of it. Keep the rig, onboard cameras and pit crews in the same frame
// without moving the shared snapshots used by the map.
const modelOffset = -(PIV.F[0] + PIV.R[0]) / 2;
function modelPose(c) {
  const x=c.x+modelOffset*Math.cos(c.h), y=c.y+modelOffset*Math.sin(c.h);
  return {...c,x,y,altitude:altitude(x,-y)};
}
function loadCar() {
  const visibility=finish?.loadVisibility();
  if(broadcast)finish?.loadFittingLight();
  if(broadcast) visibility?.then(v=>{
    if(!v?.ground)return;
    // The distant field can already be on screen with the fallback
    // quad. Fill that same texture once for the whole grid.
    const map=contactMap(), ctx=map.image.getContext("2d");
    const data=ctx.createImageData(256,116);
    for(let i=0;i<v.ground.length;i++) {
      const skyLoss=v.ground[i]/255;
      // The narrow gap at the contact patch admits almost no sky.
      // Leave more direct light at the outer edge of the penumbra.
      data.data[4*i+3]=Math.round(255*skyLoss*Math.sqrt(skyLoss));
    }
    ctx.putImageData(data,0,0);
    map.needsUpdate=true;
  });
  loadNova((lod) => {
    carProto = true;
    for (const [, m] of v3.cars) { if (!m.lodMeshes) m.dirty = true; }
    novaLodArrived([...v3.cars.values()], lod);
  }, MOBILE ? 1 : 0, visibility);
}
// Each model owns its paint, trim and instrument materials. The streamed
// LOD geometry, wheel covers, pit lights and uploaded textures are shared.
function discardCarParts(m) {
  m.reflected = null;
  if (m.mats) {
    for (const mat of Object.values(m.mats)) if (mat?.isMaterial) mat.dispose();
    for (const wing of m.mats.wings.values()) wing.dispose();
  } else if (m.body?.isMesh) {
    m.body.geometry.dispose();
    m.body.material.dispose();
  }
  m.closeTrim?.dispose();
  m.closeTrim=null;
  m.trim?.dispose();
  m.printDetail?.(false);
  m.printDetail=null;
  m.print?.dispose();
}
// Distant cars subtend only a few pixels in the mirror atlas and the
// rough road reflection. Reuse the streamed far model and the exact same
// livery materials. No rig reparenting, GPU uploads or new paint textures.
function secondaryCars(active,onboard) {
  const near=5.4/Math.tan(THREE.MathUtils.degToRad(camera.fov)*0.5);
  for (const m of v3.cars.values()) {
    if (!active) {
      if (m.reflected?.visible) {
        m.reflected.visible = false;
        m.hi.visible = true;
      }
      continue;
    }
    if (!m.hi?.visible || m.lod===2 || !m.lodMeshes[2].length ||
        (m!==onboard && (m===v3.cars.get(S.selected) || camera.position.distanceToSquared(m.g.position)<near*near))) continue;
    if (!m.reflected) {
      m.reflected = new THREE.Group();
      for (const part of m.lodMeshes[2]) {
        const mesh = new THREE.Mesh(part.geometry,part.material);
        mesh.matrixAutoUpdate = false;
        m.reflected.add(mesh);
      }
      m.g.add(m.reflected);
    }
    m.reflected.visible = true;
    m.hi.visible = false;
  }
}
function buildCarMeshes(m, c) {
  discardCarParts(m);
  if (finish) {
    // Use a quarter of the template's pixels on Low. Custom artwork
    // always takes precedence, including on a rebuild after streaming.
    m.trim = m.livTex ? null : finish.raceTrim(c, MOBILE ? 0.5 : 1.5);
  }
  buildNova(m, m.color, m.livTex || m.trim, finish &&
    (rig => finish.detailRig(rig, c, WX.roadWet, GLSL_NOISE, broadcast?.panelLights, hyper, broadcast && TIME, MOBILE ? 1 : 2)));
  if (hyper) m.rainHalo = hyper.rearLamp(m.body, WX.cover);
}
let blobTex = null;
function contactMap() {
  return blobTex ??= canvasTex(broadcast ? 256 : 128, broadcast ? 116 : 64, (x, w, h) => {
    if (hyper) return hyper.contactPatch(x, w, h, NOVA.wheel);
    const g = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, "rgba(0,0,0,0.9)"); g.addColorStop(0.55, "rgba(0,0,0,0.55)"); g.addColorStop(1, "rgba(0,0,0,0)");
    x.setTransform(1, 0, 0, 0.5, 0, h / 4); x.fillStyle = g; x.fillRect(0, 0, w, w);
  }, false);
}
function contactShadow(m) {
  const s = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 2.9), layer(new THREE.MeshBasicMaterial({ map: contactMap(), transparent: true, depthWrite: false, opacity: broadcast ? 0.972 : 0.75 }), 6));
  s.rotation.x = -Math.PI / 2; s.position.set(-0.25, 0.035-carDatum, 0); s.renderOrder = 1; m.g.add(s); m.shadow = s;
}
function simpleCar(m, color) {   // placeholder until the model streams in
  const g = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.7, 1.9), std({ color, roughness: 0.5 }));
  g.position.y = 0.4; g.castShadow = true; m.g.add(g);
  m.wheels = []; m.body = g; m.brake = null; if (!m.shadow) contactShadow(m);
}
function newCar(c) {
  const g = new THREE.Group();
  const lc = document.createElement("canvas"); lc.width = 320; lc.height = 72;
  const tex = new THREE.CanvasTexture(lc); tex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true, sizeAttenuation: false }));
  label.scale.set(0.11, 0.0248, 1); label.position.set(0, 2.4, 0); label.renderOrder = 10; label.center.set(0.5, 0);
  g.add(label);
  const m = { g, label, lc, spin: 0, tag: "", color: c.color || "#888", dirty: true };
  if (hyper) contactShadow(m);
  scene.add(g);
  return m;
}
function sampleWheel(car,forward,right,out) {
  const a=Math.cos(car.h), b=Math.sin(car.h);
  const x=car.x+a*forward+b*right, y=car.y+b*forward-a*right;
  const pit=car.inPit || (car.st && car.st !== "track");
  if(pit) { out.grass=false; out.height=0; }
  else {
    v3.contact(x,y,out);
    if(out.grass) out.height=v3.gravel?.contains(x,-y) ? -.029 : -.012;
  }
  out.water=v3.water?.puddleAt(x,-y,WX.wet) ?? 0;
}
// The first appearance of a glass mirror or a steering display should
// not synchronously link a shader halfway through a pan. Compile the
// streamed rig against the real lights and HDR format, off the scene.
function stageCloseUp(parts) {
  const group=new THREE.Group(), saved=renderer.getRenderTarget();
  group.add(...parts);
  try {
    for(const part of parts)hyper?.receiveShadows(part);
    renderer.setRenderTarget(v3.racePass.target);
    const materials=renderer.compile(group,camera,scene);
    const programs=new Set();
    for(const mat of materials) {
      const variants=renderer.properties.get(mat).programs;
      if (variants)for (const program of variants.values()) programs.add(program);
    }
    return () => {
      for(const p of programs) if (p.program && !p.isReady()) return false;
      return true;
    };
  } finally {
    renderer.setRenderTarget(saved);
    group.clear();
  }
}
function syncCars(cars, dt, clock, view) {
  const seen = new Set(), exposure = v3.exposure = exposureSeconds(view.shot);
  const focus=cars.find(c=>c.id===S.selected);
  const {position,fov}=view.anchor ?? camera;
  const halfView=Math.tan(THREE.MathUtils.degToRad(fov)*0.5);
  for (const c of cars) {
    seen.add(c.id);
    let m = v3.cars.get(c.id);
    if (!m) { m = newCar(c); v3.cars.set(c.id, m); }
    if (c.color && c.color !== m.color) { m.color = c.color; m.dirty = true; m.tag = ""; }   // recoloured live
    const liv = c.liv || null;
    if (liv !== m.liv || c.owner !== m.owner) {
      if (c.owner !== m.owner) { m.owner=c.owner; m.livTex=null; m.dirty=true; }
      m.liv = liv;
      if (!liv) { m.livTex = null; m.dirty = true; }
      else liveryTexture(`${S.api || ""}/api/livery/${encodeURIComponent(c.owner)}.png?v=${liv}`).then((t) => {
        if (m.liv === liv && m.owner === c.owner) { m.livTex = t; m.dirty = true; }
      });
    }
    if (m.dirty) { if (carProto && novaReady()) buildCarMeshes(m, c); else if (!m.body) simpleCar(m, m.color); }
    m.g.visible = true;
    const {rise,bank}=slope(c.x,-c.y,c.h);
    m.g.position.set(c.x,carDatum+c.altitude,-c.y);
    m.g.rotation.set(-Math.atan(bank),c.h,Math.atan(rise),"YZX");
    const isSel = c.victory || c.id === S.selected;
    if (m.lodMeshes) {   // level of detail by how big the car is on screen; the followed car is always full detail up close
      const k = position.distanceTo(m.g.position)*halfView;
      // On a telephoto shot, metres from the focus plane matter as well as
      // projected size. Reserve the full rig for cars in the actual battle.
      const separation=focus ? Math.hypot(c.x-focus.x,c.y-focus.y) : 0;
      // On Low keep one full rig in the picture. A long-lens close-up
      // needs the same wing profiles and lettering as an onboard shot.
      m.nearAero = k < (m.nearAero ? 10.4 : 8.7);
      const previousLod = m.lod;
      const onboard=isSel && (view.shot==="cockpit" || view.shot==="tcam");
      const closeUp=isSel && k<(m.lod===0 ? 4.1 : 3.35);
      const mid=MOBILE ? !(onboard || closeUp) : !isSel && (BALANCED || k>4 || separation>(m.lod===0 ? 23 : 18));
      novaLod(m,k,isSel && k<20,isSel && view.shot==="cockpit",mid ? 1 : 0,MOBILE ? stageCloseUp : null);
      if (m.printDetail && (onboard || (!isSel && m.closePrint))) m.printDetail(onboard);
      if (m.trim && (MOBILE || TIER==="high")) {
        // k is half the height of the picture in metres at the car.
        // Above 160 display pixels/metre, the 270 texels/metre field
        // sheet starts limiting lettering on the supersampled rig.
        // Keep one finer sheet across zooms, release it on a cut away.
        const fine=MOBILE ? closeUp : isSel && (onboard || k*320<renderer.domElement.height);
        if (!isSel && m.closeTrim) {
          m.mats.liv.value=m.trim;
          m.closeTrim.dispose();
          m.closeTrim=null;
        } else if (fine && !m.closeTrim) {
          m.closeTrim=finish.raceTrim(c,MOBILE ? 1 : 2.5);
          m.mats.liv.value=m.closeTrim;
        }
      }
      if (hyper && m.lod !== previousLod) {
        for (const mesh of m.lodMeshes[m.lod]) {
          mesh.castShadow = mesh.receiveShadow = true;
          hyper.receiveShadows(mesh);
        }
      }
      if(gfx.shadows) carShadows(m,k,isSel,separation);
      poseNova(m, c, dt, sampleWheel, clock);
      // Share the same kerb strike with skid blocks and the onboard mic.
      // Only nearby rigs sample the four individual contact patches.
      m.onKerb=m.lod===2 ? undefined : m.wheels.some(w=>w.kerb);
      c.onKerb=m.onKerb;
      m.xrayK = Math.max(0, Math.min(1, (m.xrayK || 0) + (isSel && v3.xray ? dt : -dt) * 2.5));
      if (m.xrayK > 0 || m.inside) setXray(m, m.xrayK);
      const hex = TYRE_HEX[c.tyre] || 0xffffff;
      if (m.mats.stripe.userData.hex !== hex) { m.mats.stripe.userData.hex = hex; m.mats.stripe.color.setHex(hex); }
    }
    const v = c.v || 0;
    m.transmission=transmission(c,m.driveSpeed,m.transmission,clock);
    c.transmission=m.transmission;
    if (m.probe) finish.locateProbe(m.probe,T,v3.horizon,c,cars,m.lod<2,m.nearAero);
    if (m.lodMeshes) finish?.suspension(m, c, dt, exposure);
    // c is this frame's local modelPose copy. Share the lamp state
    // with the wet-road pass without modifying the telemetry buffer.
    if (broadcast) c.warning=broadcast.rearWarning(c,WX.wet,clock,m.stint?.value.w);
    if (m.rainHalo) m.rainHalo.visible=WX.cover.value>.02 && (!broadcast || (WX.wet>.1 && c.warning));
    // The dry energy-recovery pulse uses the lower output. The rain
    // setting has to remain visible through a dense wake.
    const warningIntensity=8+82*THREE.MathUtils.smoothstep(WX.wet,.1,.35);
    if (m.brake) m.brake.material.emissiveIntensity = broadcast ? (c.warning ? warningIntensity : 0)
      : (c.brk || 0) > 0.1 ? 9 : m.mats ? 0.5 : 0;
    if (m.discMat) {   // brake discs heat up under hard braking at speed and cool on the straights
      m.heat = Math.max(0, Math.min(1, (m.heat || 0) + ((c.brk || 0) * Math.min(1, v / 60) * 1.6 - (m.heat || 0) * 0.45) * dt));
      // A rotor only glows at the hot end of its temperature range.
      m.discMat.emissiveIntensity = finish ? 3.1*Math.pow(m.heat,5) : m.heat*m.heat*24;
    }
    m.label.visible = !c.victory && S.opts.labels && !OVERHEAD.includes(curShot()) && !(isSel && ["cockpit", "tcam", "rear", "wheel"].includes(curShot()));
    if (m.label.visible) {
      const tag = `${c.pos ?? ""}|${c.name}|${isSel}`;
      if (tag !== m.tag) { m.tag = tag; drawTag(m, c, isSel); }
    }
  }
  for (const [id, m] of v3.cars) if (!seen.has(id)) {
    // The rest of the field is still present on the server. Reuse its painted models after the lap.
    if (cars[0]?.victory) m.g.visible = false;
    else {
      discardCarParts(m);
      m.shadow?.geometry.dispose();
      m.shadow?.material.dispose();
      m.label.material.map.dispose();
      m.label.material.dispose();
      scene.remove(m.g);
      v3.cars.delete(id);
    }
  }
}
function drawTag(m, c, isSel) {
  const x = m.lc.getContext("2d"), w = m.lc.width, h = m.lc.height;
  x.clearRect(0, 0, w, h);
  x.font = "700 34px 'Titillium Web', -apple-system, sans-serif";
  const name = (multi() ? c.name : (c.owner || c.name) || "").toUpperCase(), pos = String(c.pos ?? "–");
  const tw = x.measureText(name).width, bw = Math.min(w - 4, tw + 92);
  const x0 = (w - bw) / 2;
  x.fillStyle = isSel ? "rgba(255,255,255,0.95)" : "rgba(12,14,19,0.82)";
  x.beginPath(); x.roundRect(x0, 6, bw, 56, 8); x.fill();
  x.fillStyle = c.color || "#888"; x.fillRect(x0 + 50, 14, 5, 40);
  x.textBaseline = "middle"; x.textAlign = "center";
  x.fillStyle = isSel ? "#111" : "#fff"; x.fillText(pos, x0 + 26, 36);
  x.textAlign = "left"; x.fillText(name, x0 + 66, 36);
  m.label.material.map.needsUpdate = true;
}

// ---------------------------------------------------------- pit crews: mechanics with wheel guns change all four tyres in the box
// Box position, service and release come from separate game messages. Estimate
// the work only until the event arrives (or when joining halfway through).
const CREW_MAX = MOBILE ? 1 : BALANCED ? 2 : 4;                 // crews drawn at once (the ones nearest the camera): 17 skinned people each
const crews = new Map();                         // car id -> crew state
const stopPlans = new Map();
on("events", events => {
  for (const e of events) {
    if (e.kind !== "pit" || e.car == null) continue;
    const plan = service?.stopPlan(e);
    if (plan) stopPlans.set(e.car, plan);
  }
});
on("session", () => {
  for (const id of crews.keys()) {
    for (const w of v3.cars.get(id)?.wheels || []) w.spin.visible = true;
  }
  crews.clear();
  stopPlans.clear();
});
let crewGfx = null;
let fullKit = true;
const HUB_Y = PIV.F[1]+carDatum, LIFT = 0.085;
// FL FR RL RR, same order as m.wheels: [x, side (+1 = garage side), +1 front / -1 rear, hub z]
const WHEELS = [[PIV.F[0], -1, 1, PIV.F[2]], [PIV.F[0], 1, 1, PIV.F[2]], [PIV.R[0], -1, -1, PIV.R[2]], [PIV.R[0], 1, -1, PIV.R[2]]];
const ROLES = [["gun", 0], ["gun", 1], ["gun", 2], ["gun", 3], ["off", 0], ["off", 1], ["off", 2], ["off", 3],
  ["on", 0], ["on", 1], ["on", 2], ["on", 3], ["fjack"], ["rjack"], ["lolli"], ["hold", -1], ["hold", 1]];
const WALK_T = 1.7;
// stop timeline (seconds stationary)
const TL = { gunA: 0.12, offA: 0.42, offB: 0.82, onA: 0.8, onB: 1.28, gunB: 1.3, gunC: 1.72 };

function buildCrewGfx() {
  const N = CREW_MAX * ROLES.length;
  const equipment=new THREE.Group();
  equipment.name="Pit service";
  scene.add(equipment);
  const mk = (geo, mat, n, cast = true) => {
    const im = new THREE.InstancedMesh(geo, mat, n);
    im.castShadow = cast; im.count = 0; im.visible=false;
    if (service) { im.receiveShadow=true; hyper.receiveShadows(im); }
    im.setColorAt(0, new THREE.Color(1, 1, 1));   // create the colour buffer before the first compile
    equipment.add(im); return im;
  };
  const cyl = (r1, r2, h, s) => new THREE.CylinderGeometry(r1, r2, h, s);
  const suit = std({ color: 0xffffff, roughness: 0.72 });
  const gunG = mergeGeos([cyl(0.055, 0.055, 0.3, 10).rotateZ(-Math.PI / 2).translate(0.15, 0, 0), cyl(0.042, 0.042, 0.12, 8).rotateZ(-Math.PI / 2).translate(0.36, 0, 0),
    new THREE.BoxGeometry(0.06, 0.16, 0.05).translate(0.06, -0.1, 0), new THREE.BoxGeometry(0.05, 0.05, 0.22).translate(0.2, 0.02, 0)]);
  const jackG = mergeGeos([cyl(0.035, 0.035, 1.6, 8).rotateZ(-Math.PI / 2).translate(0.8, 0, 0), cyl(0.03, 0.03, 0.5, 8).rotateX(Math.PI / 2).translate(1.6, 0, 0),
    new THREE.BoxGeometry(0.2, 0.08, 0.55).translate(0, 0.02, 0), cyl(0.07, 0.07, 0.05, 10).rotateX(Math.PI / 2).translate(0.25, -0.06, 0.2),
    cyl(0.07, 0.07, 0.05, 10).rotateX(Math.PI / 2).translate(0.25, -0.06, -0.2)]);
  const tyreG = mergeGeos([cyl(0.37, 0.37, 0.34, 22).rotateX(Math.PI / 2), cyl(0.33, 0.33, 0.36, 22).rotateX(Math.PI / 2)]);
  const ringG = mergeGeos([new THREE.RingGeometry(0.27, 0.31, 26).translate(0, 0, 0.182), new THREE.RingGeometry(0.27, 0.31, 26).rotateY(Math.PI).translate(0, 0, -0.182)]);
  crewGfx = {
    limb: mk(cyl(1, 1, 1, 7).translate(0, 0.5, 0), suit, N * 8 + CREW_MAX * 10),
    gun: mk(gunG, std({ color: 0xffffff, roughness: 0.35, metalness: 0.55 }), CREW_MAX * 4),
    jack: mk(jackG, std({ color: 0xffffff, roughness: 0.4, metalness: 0.45 }), CREW_MAX * 2),
    disc: mk(cyl(0.3, 0.3, 0.03, 22).rotateZ(Math.PI / 2), std({ color: 0xffffff, roughness: 0.4, emissive: 0xffffff, emissiveIntensity: 0.25 }), CREW_MAX),
    tyre: mk(tyreG, std({ color: 0x151515, roughness: 0.88 }), CREW_MAX * 8),
    ring: mk(ringG, std({ color: 0xffffff, roughness: 0.5, emissive: 0xffffff, emissiveIntensity: 0.15 }), CREW_MAX * 8, false),
  };
  if (service) Object.assign(crewGfx,service.equipment(mk,CREW_MAX,N));
  crewGfx.list = Object.values(crewGfx);
  if (service) {
    crewGfx.heroHelmet=crewGfx.helmet.geometry;
    crewGfx.heroWheel=crewGfx.wheel.geometry;
  }
  return equipment;
}

function secondaryCrew(active) {
  if (!service || !crewGfx?.active) return;
  crewGfx.helmet.geometry=active ? crewGfx.helmetWide.geometry : crewGfx.heroHelmet;
  crewGfx.wheel.geometry=active ? crewGfx.wheelWide.geometry : crewGfx.heroWheel;
}

// ---- tiny rig: everything is computed in the box's frame (x = car forward, z = garage side), then mapped to the world
const _F = new THREE.Matrix4(), _M = new THREE.Matrix4(), _Q = new THREE.Quaternion(), _S = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);
const _c = new THREE.Color(), _dark = new THREE.Color(), gloves = new THREE.Color(0x15161a);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const ease = (k) => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };
const seg = (t, a, b) => ease((t - a) / (b - a));
function put(im, m, col) {   // add one instance (local matrix m) to an instanced mesh
  const i = im.count++;
  im.setMatrixAt(i, _M.multiplyMatrices(_F, m));
  if (col) im.setColorAt(i, col);
}
function limb(p0, p1, r, col) {
  _S.subVectors(p1, p0); const len = _S.length(); if (len < 1e-4) return;
  _Q.setFromUnitVectors(_UP, _S.divideScalar(len));
  put(crewGfx.limb, new THREE.Matrix4().compose(p0, _Q, new THREE.Vector3(r, len, r)), col);
}
function at(p, yaw, im, col, tilt = 0, roll = 0) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(roll, yaw, tilt, "YZX"));
  put(im, new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)), col);
}
const patchPose=new THREE.Matrix4(), patchSize=new THREE.Vector3(), patchTone=new THREE.Color();
function crewContact(x,z,yaw,length,width,strength) {
  const y=z>3.4 ? 0.068 : 0.029;
  patchPose.makeRotationY(yaw).scale(patchSize.set(length,1,width)).setPosition(x,y,z);
  put(crewGfx.footprint,patchPose,patchTone.setRGB(strength,0,0));
}
function twoBone(a, b, L1, L2, pole) {   // returns [joint, end] for a two-segment limb reaching from a toward b, bending toward pole
  const dir = b.clone().sub(a); let d = dir.length();
  if(d>1e-6)dir.divideScalar(d); else dir.set(0,-1,0);
  d = THREE.MathUtils.clamp(d,Math.abs(L1-L2)+1e-3,L1+L2-1e-3);
  const x = (L1 * L1 - L2 * L2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, L1 * L1 - x * x));
  const perp = pole.clone().addScaledVector(dir, -pole.dot(dir));
  if(perp.lengthSq()<1e-8)perp.set(1,0,0).cross(dir);
  if(perp.lengthSq()<1e-8)perp.set(0,0,1);
  perp.normalize();
  return [a.clone().addScaledVector(dir, x).addScaledVector(perp, h), a.clone().addScaledVector(dir, d)];
}
const yawTo = (fx, fz) => Math.atan2(-fz, fx);   // facing vector (box frame) -> rotation about y
// ---- the mechanics: Microsoft Rocketbox "Construction_Male_05" (MIT licence), hard hat and textures stripped.
// One skinned mesh per person, bones aimed by the same two-bone IK using the model's own bone lengths. Faceless and
// single-colour on purpose: the team colour, shaded only by the workwear's folds/pockets (normal + soft shade map);
// the head keeps its shape but no face texture.
let manProto = null;
const men = [], manMats = [];
const _qBox = new THREE.Quaternion(), _Finv = new THREE.Matrix4(), _pq = new THREE.Quaternion(), _yq = new THREE.Quaternion();
const BN = { hips: "Bip01 Pelvis", neck: "Bip01 Neck", head: "Bip01 Head" };
for (const x of ["L", "R"]) Object.assign(BN, { ["thigh" + x]: `Bip01 ${x} Thigh`, ["shin" + x]: `Bip01 ${x} Calf`, ["foot" + x]: `Bip01 ${x} Foot`,
  ["toe" + x]: `Bip01 ${x} Toe0`, ["upper" + x]: `Bip01 ${x} UpperArm`, ["fore" + x]: `Bip01 ${x} Forearm`, ["hand" + x]: `Bip01 ${x} Hand` });
const bk = (n) => n.replace(/[.\s_]/g, "");   // GLTFLoader rewrites node names ("Bip01 L Thigh" -> "Bip01_L_Thigh")
let manTex = null, crewDepth=null;
let loadingCrew = false;
function loadCrew() {
  if (loadingCrew) return;
  loadingCrew = true;
  new GLTFLoader().load("/assets/mechanic.glb", (g) => {
    manProto = prepMan(g.scene);
    if(service && !crewGfx) warmService();
  }, undefined, (e) => console.warn("crew model failed to load", e));
}

// A pit request leads the stop by several seconds. Link the skinned suit,
// tools and footprint while the car is still approaching. The first view
// of the team can be a puddle or mirror, so compile for the HDR target
// and the circuit's actual lights. Do not render a dummy frame.
function warmService() {
  const equipment=buildCrewGfx();
  crewDepth=new THREE.MeshDepthMaterial({
    depthPacking:THREE.RGBADepthPacking,side:THREE.BackSide,map:manTex.shade
  });
  ensureMen(1);
  const rig=men[0].o, saved=renderer.getRenderTarget(), fog=scene.fog;
  // ShadowMap uses an independent skinned program. Compile that variant
  // against the same geometry without overwriting the live suit material.
  const shadow=new THREE.SkinnedMesh(men[0].b.__meshes[0].geometry,crewDepth);
  equipment.add(rig);
  try {
    renderer.setRenderTarget(composer.readBuffer);
    const kit=[...crewGfx.list,...men[0].b.__meshes,shadow];
    const colour=renderer.compileAsync(equipment,camera,scene);
    // The shadow pass inherits the suit's UV map but runs without fog.
    // compileAsync reads its scene synchronously before polling the GPU.
    scene.fog=null;
    const depth=renderer.compileAsync(shadow,camera,scene);
    Promise.all([colour,depth]).then(()=>{
      // Vendored Three r160 still defers shader validation and uniform
      // reflection until the first use of an already linked program.
      // Resolve those once while loading, including the instanced kit.
      for(const m of kit)renderer.properties.get(m.material).currentProgram?.getUniforms?.();
    }).catch(e=>console.warn("Pit shader warmup",e));
  } finally {
    scene.fog=fog;
    renderer.setRenderTarget(saved);
    equipment.remove(rig);
  }
}
function findBones(o) {
  const b = { __meshes: [] };
  o.traverse((x) => { if (x.isBone) b[bk(x.name)] = x; if (x.isSkinnedMesh) b.__meshes.push(x); });
  for (const k in BN) b[k] = b[bk(BN[k])];
  return b;
}
function prepMan(root) {
  const b = findBones(root);
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  root.scale.multiplyScalar(1.78 / (box.max.y - box.min.y)); root.updateMatrixWorld(true);
  box.setFromObject(root);
  const W = (n) => b[n].getWorldPosition(new THREE.Vector3()), WQ = (n) => b[n].getWorldQuaternion(new THREE.Quaternion());
  const f0 = W("toeL").sub(W("footL")).setY(0);
  const corr = new THREE.Quaternion().setFromAxisAngle(_UP, -Math.atan2(-f0.z, f0.x));   // rotate so the model faces +x
  const rest = {};
  for (const [n, c] of [["hips", "neck"], ["thighL", "shinL"], ["shinL", "footL"], ["thighR", "shinR"], ["shinR", "footR"],
    ["upperL", "foreL"], ["foreL", "handL"], ["upperR", "foreR"], ["foreR", "handR"], ["footL"], ["footR"], ["head"]]) {
    rest[n] = { q: corr.clone().multiply(WQ(n)), d: c ? W(c).sub(W(n)).applyQuaternion(corr).normalize() : null };
  }
  const len = (a, c) => W(a).distanceTo(W(c)), floor = box.min.y;
  const tl = new THREE.TextureLoader();
  const tex = (u, srgb) => {
    const t=tl.load(u,texture=>{if(service) renderer.initTexture(texture);});
    t.flipY=false;
    if(srgb)t.colorSpace=THREE.SRGBColorSpace;
    t.anisotropy=4;
    return t;
  };
  manTex = { shade: tex("/assets/mech_shade.jpg", true), normal: tex("/assets/mech_normal.jpg", false) };
  return { root, rest, leftSign: Math.sign(W("thighL").sub(W("hips")).applyQuaternion(corr).z) || -1,
    skull: box.max.y - W("head").y - 0.139,
    hipH: W("hips").y - floor, ankle: W("footL").y - floor,
    thigh: len("thighL", "shinL"), shin: len("shinL", "footL"), upper: len("upperL", "foreL"), fore: len("foreL", "handL") + 0.07 };
}
function ensureMen(count) {
  for (let j = manMats.length; j < count; j++) {
    manMats.push({
      body: new THREE.MeshStandardMaterial({ color: 0xffffff, map: manTex.shade, normalMap: manTex.normal, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.78 }),
      head: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 }),
      set(c) { this.body.color.set(c); this.head.color.set(c); },
    });
    service?.raceSuit(manMats[j].body);
  }
  for (let i = men.length; i < count * ROLES.length; i++) {
    const o = skClone(manProto.root), b = findBones(o), mm = manMats[Math.floor(i / ROLES.length)];
    for (const m of b.__meshes) {
      m.material = /head/i.test(m.material.name) ? mm.head : mm.body;
      if (service && m.material === mm.head) m.visible = false;
      m.castShadow = true;
      if (service) { m.receiveShadow=true; m.customDepthMaterial=crewDepth; hyper.receiveShadows(m); }
      // A skinned mesh's bind-pose bounds are invalid once the hips have
      // moved to the pit box. Track a conservative sphere around the suit.
      m.boundingSphere=new THREE.Sphere();
    }
    o.visible = false; o.updateMatrixWorld(true);
    men.push({ o, b });
  }
}
function setBone(bone, qB, posB) {   // orientation (and optionally position) given in the box frame
  const par = bone.parent;
  if (posB) bone.position.copy(par.worldToLocal(posB.clone().applyMatrix4(_F)));
  par.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_qBox.clone().multiply(qB)));
  // getWorldPosition/Quaternion refresh just the ancestor chain during
  // IK. The main scene traversal updates the full rig once before drawing.
}
function aim(man, n, dirB, posB) {   // point bone n along dirB, twisting as little as possible from its rest pose
  const r = manProto.rest[n];
  const q = new THREE.Quaternion().setFromUnitVectors(r.d.clone().applyQuaternion(_yq), dirB.clone().normalize()).multiply(_yq.clone().multiply(r.q));
  setBone(man.b[n], q, posB);
}
const boneB = (man, n) => man.b[n].getWorldPosition(new THREE.Vector3()).applyMatrix4(_Finv);
// one mechanic. f: {x, z, yaw, crouch, lean, hands:[L,R] (Vector3 or null), walk (phase, or null)}. Returns the hand positions.
function poseMan(man, f, suit) {
  const M = manProto;
  _yq.setFromAxisAngle(_UP, f.yaw);
  const fwd = V(Math.cos(f.yaw), 0, -Math.sin(f.yaw)), lat = V(Math.sin(f.yaw), 0, Math.cos(f.yaw));
  const root = V(f.x, 0, f.z), walking = f.walk != null;
  const stride = walking ? Math.sin(f.walk)*0.26 : f.stagger || 0;
  const bob = walking ? Math.abs(Math.cos(f.walk))*0.03 : 0;
  const floor=service ? 0.022+0.035*seg(f.z,3.27,3.59) : 0;
  const crouch = f.crouch || 0, hipH = M.hipH * (1 - crouch * 0.44) + bob + floor;
  const lean = f.lean || 0, tdir = _UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(fwd, Math.sin(lean));
  man.o.visible = true;
  for(const m of man.b.__meshes) {
    if(!m.visible) continue;
    const bounds=m.boundingSphere;
    bounds.center.set(f.x,0.91-crouch*0.24,f.z).applyMatrix4(_F);
    bounds.radius=1.55;
    bounds.applyMatrix4(_m4.copy(m.matrixWorld).invert());
  }
  aim(man, "hips", tdir, root.clone().setY(hipH).addScaledVector(fwd, -crouch * 0.06));
  if (service) {
    const center=boneB(man,"head").addScaledVector(tdir,M.skull).addScaledVector(fwd,0.022);
    at(center,f.yaw+f.glance,fullKit?crewGfx.helmet:crewGfx.helmetWide,suit,
      -0.08-0.62*lean-0.29*crouch+f.chin);
    // Broad occlusion under the torso, biased away from the nearest boom.
    const dx=f.x-(f.x< -0.5?-2.3:1.3), dz=f.z-THREE.MathUtils.clamp(f.z,-1.32,1.32);
    crewContact(f.x+0.062*dx,f.z+0.092*dz,Math.atan2(-dz,dx),1.73,1.24,0.44+0.11*crouch);
  }
  for (const sd of [-1, 1]) {
    const n = sd === M.leftSign ? "L" : "R";
    const hip = boneB(man, "thigh" + n);
    const foot = root.clone().addScaledVector(lat, sd*(0.12+0.079*crouch))
      .addScaledVector(fwd,sd*stride+crouch*0.16);
    const swing=walking ? Math.max(0,sd*Math.cos(f.walk)) :
      f.step!=null ? service.carrierStep(f,sd,foot) : 0;
    foot.y=M.ankle+floor+swing*0.092;
    const [knee, end] = twoBone(hip, foot, M.thigh, M.shin, fwd.clone().addScaledVector(lat, sd * 0.15));
    aim(man, "thigh" + n, knee.clone().sub(hip));
    aim(man, "shin" + n, end.clone().sub(knee));
    setBone(man.b["foot" + n], _yq.clone().multiply(M.rest["foot" + n].q));
    if(service) crewContact(end.x+0.067*fwd.x,end.z+0.067*fwd.z,f.yaw,0.57,0.303,0.82-0.5*swing);
  }
  const hands = [];
  [-1, 1].forEach((sd, i) => {
    const n = sd === M.leftSign ? "L" : "R";
    const sh = boneB(man, "upper" + n);
    const tgt = (f.hands && f.hands[i]) || sh.clone().add(V(0, -0.58, 0)).addScaledVector(fwd, 0.08 - (walking ? sd * stride * 0.7 : 0)).addScaledVector(lat, sd * 0.1);
    const [elb, hand] = twoBone(sh, tgt, M.upper, M.fore, V(0, -0.6, 0).addScaledVector(lat, sd * 0.55).addScaledVector(fwd, -0.35));
    aim(man, "upper" + n, elb.clone().sub(sh));
    aim(man, "fore" + n, hand.clone().sub(elb));
    hands.push(hand);
  });
  return hands;
}

// where each mechanic stands, what they hold, at time s into the stop (s < 0: waiting for the car; rel >= 0: car released)
function crewPose(role, k, s, D, rel, lift, swing) {
  const R = { tyres: [] };
  const relK = rel >= 0 ? ease(rel / 0.45) : 0;
  if(service && (role==="gun" || role==="on" || role==="off"))
    return service.wheelWork(role,k,WHEELS[k],HUB_Y+lift,s,rel,TL);
  if (role === "gun") {
    const [wx, sd, , hz] = WHEELS[k];
    const engaged = (s >= TL.gunA && s < TL.offA + 0.05) || (s >= TL.gunB && s < TL.gunC);
    const out = engaged ? 0 : s >= TL.gunC ? 0.32 : 0.16;
    const nutZ = sd * (hz + 0.2 + out), hubY = HUB_Y + lift;
    const z = sd * (1.85 + relK * 0.45);
    const done = s >= TL.gunC + 0.08;
    R.fig = { x: wx, z, yaw: yawTo(0, -sd), crouch: 0.95 * (1 - relK), lean: 0.45 * (1 - relK) };
    const grip = V(wx, hubY + 0.06, nutZ + sd * 0.36);
    R.fig.hands = [grip.clone().add(V(0, 0.02, 0)), done && rel < 0 ? V(wx + 0.1, 1.55, z - sd * 0.15) : grip.clone().add(V(0, -0.08, 0))];
    if (rel >= 0) R.fig.hands = [V(wx, 0.62, z - sd * 0.32), null];
    R.gun = { p: rel >= 0 ? R.fig.hands[0].clone() : V(wx, hubY, nutZ + sd * 0.42), dir: -sd, spin: engaged };
  } else if (role === "off") {
    const [wx, sd, e, hz] = WHEELS[k];
    const u = seg(s, TL.offA, TL.offB);
    const hub = V(wx, HUB_Y + lift, sd * hz);
    const tp = hub.clone().add(V(e * 0.78 * seg(u,0.28,1), 0.12 * u, sd * 1.15 * u));
    const x = wx + e * (0.72 + 0.55 * u + relK * 0.3), z = sd * (1.5 + 0.85 * u + relK * 0.3);
    R.fig = { x, z, yaw: yawTo(tp.x - x, tp.z - z), crouch: 0.45 - 0.2 * u, lean: 0.3 };
    if (s >= TL.offA) {
      R.tyres.push({ p: tp, old: true });
      R.fig.hands = [tp.clone().add(V(-0.2, 0.18, sd * 0.1)), tp.clone().add(V(0.2, 0.18, sd * 0.1))];
    } else R.fig.hands = [hub.clone().add(V(e * 0.32, 0.22, sd * 0.32)), hub.clone().add(V(e * 0.05, 0.36, sd * 0.32))];
  } else if (role === "on") {
    const [wx, sd, e, hz] = WHEELS[k];
    const u = seg(s, TL.onA, TL.onB), back = Math.max(seg(s, TL.onB + 0.1, TL.onB + 0.45), relK);
    const hub = V(wx, HUB_Y + lift, sd * hz), ready = V(wx - e * 0.65, HUB_Y + 0.14, sd * 1.8);
    const tp = ready.clone().lerp(hub, u);
    tp.x = ready.x + (hub.x-ready.x)*seg(u,0,0.69);
    const x = wx - e * (1.0 - 0.4 * u + 0.35 * back), z = sd * (2.05 - 0.45 * u + 0.5 * back);
    R.fig = { x, z, yaw: yawTo(tp.x - x, tp.z - z), crouch: (0.35 + 0.15 * u) * (1 - back), lean: 0.3 * (1 - back) };
    if (s < TL.onB) {
      R.tyres.push({ p: tp, old: false });
      R.fig.hands = [tp.clone().add(V(-0.2, 0.2, sd * 0.12)), tp.clone().add(V(0.2, 0.2, sd * 0.12))];
    }
  } else if (role === "fjack") {
    const inK = seg(s, 0, 0.12), up = lift / LIFT;
    const cradle = V(3.25 - 0.6 * inK, 0.1 + lift * 1.1, 0);
    const a = 0.55 - 0.3 * up, dir = V(Math.cos(a), Math.sin(a), 0);
    const aside = Math.max(relK, seg(s,D-0.28,D+0.18));
    const handle = cradle.clone().addScaledVector(dir, 1.6);
    const off = V(0.3 * aside, 0, 2.6 * aside);
    R.jack = { p: cradle.clone().add(off), dir };
    R.fig = { x: handle.x + 0.55 + off.x, z: off.z, yaw: Math.PI, crouch: 0.15 + 0.45 * up, lean: 0.25 + 0.35 * up,
      hands: [handle.clone().add(V(0, 0, -0.2)).add(off), handle.clone().add(V(0, 0, 0.2)).add(off)] };
    if(service) { R.fig.crouch+=0.14; R.fig.lean+=0.062; }
  } else if (role === "rjack") {
    const inK = seg(s, 0, 0.3), up = lift / LIFT, back = relK;
    const co=Math.cos(swing), si=Math.sin(swing);
    const cradle=V(-2.95,0.12+lift*1.1,0), a=0.55-0.3*up;
    const dir=V(-co*Math.cos(a),Math.sin(a),si*Math.cos(a));
    const handle = cradle.clone().addScaledVector(dir, 1.6);
    const wait = V(-4.6, 0, 2.6);
    const grip=service?0.502:0.55;
    const home=V(handle.x-grip*co-back*0.6,0,handle.z+(grip+back*0.75)*si);
    const p = wait.clone().lerp(home, inK);
    R.fig = { x: p.x, z: p.z, yaw: swing, crouch: 0.15 + 0.45 * up, lean: 0.25 + 0.35 * up, walk: inK > 0 && inK < 1 ? s * 18 : null };
    if (inK >= 1) {
      R.jack={p:cradle,dir};
      R.fig.hands=[-0.2,0.2].map(d=>handle.clone().add(V(si*d,0,co*d)));
    }
  } else if (role === "lolli") {
    const go = rel >= 0;
    const tilt = go ? 0 : 1.05, aside = relK;
    const x = 6.3 + aside * 0.4, z = -0.3 + aside * 2.6;
    const hand = V(x - 0.38, 1.12, z);
    const pdir = V(-Math.sin(tilt), Math.cos(tilt), 0);
    R.pole = { a: hand.clone().addScaledVector(pdir, -0.25), b: hand.clone().addScaledVector(pdir, 1.55), green: go };
    R.fig = { x, z, yaw: Math.PI, crouch: 0, lean: 0.08, hands: [hand.clone().add(V(0, -0.05, -0.06)), hand.clone().addScaledVector(pdir, 0.3).add(V(0, 0, 0.06))] };
    if (service) R.fig = { x:3.35, z:2.26, yaw:yawTo(-3.35,-2.26), lean:0.09 };
  } else if (role === "hold") {
    const sd = k, back = relK;
    R.fig = { x: -0.35, z: sd * (1.45 + 0.45 * back), yaw: yawTo(0, -sd), crouch: 0.3 * (1 - back), lean: 0.42 * (1 - back) };
    if (rel < 0) R.fig.hands = [V(-0.55, 0.74 + lift, sd * 0.72), V(-0.1, 0.74 + lift, sd * 0.72)];
    if(service) {
      R.fig.z=sd*(1.218+0.58*back);
      R.fig.crouch=0.875*(1-back);
      R.fig.lean=0.71*(1-back);
      if(rel<0)R.fig.hands=[V(-0.481,0.535+lift,sd*0.574),V(-0.105,0.574+lift,sd*0.603)];
    }
  }
  if(service) service.handOrder(R.fig);
  return R;
}

const _tc = new THREE.Color();
// The game reports a count, not individual wheel IDs. A two-wheel
// service is staged at the rear. Never remove a wheel during a penalty.
function changeWheel(cr,k) {
  return cr.changes == null || cr.changes === 4 || (cr.changes === 2 && k >= 2);
}
function workTime(cr,k) {
  if (cr.relT >= 0) return Math.max(cr.stopT,cr.dur);
  if (!service || k == null || k < 0) return cr.stopT;
  return Math.max(0,cr.stopT-[0.05,0.11,0.08,0.025][k])*(cr.changes===2 ? 1.25 : 1);
}
function airLine(grip,k,now) {
  const [x,sd] = WHEELS[k];
  const end=V(x-modelOffset,3.49,sd*1.94);
  const control=V(x+0.46*Math.sign(x),0.89,sd*(3.38+0.08*Math.sin(now*0.003+k)));
  let last=grip;
  for(let j=1;j<=9;j++) {
    const u=j/9;
    const p=grip.clone().multiplyScalar((1-u)**2).addScaledVector(control,2*u*(1-u)).addScaledVector(end,u*u);
    limb(last,p,0.016,_tc.set(j===2 || j===8 ? 0xf0c246 : 0x191c20));
    last=p;
  }
}
function drawCrew(cr, now, slot) {
  const b = cr.frame;
  _F.makeRotationY(b.h).setPosition(b.x, 0, -b.y); _Finv.copy(_F).invert(); _qBox.setFromAxisAngle(_UP, b.h);
  if (manMats[slot]) manMats[slot].set(cr.color);
  const suit = _c.set(cr.color), legs = _dark.copy(suit).multiplyScalar(0.035).add(_tc.setRGB(0.012, 0.013, 0.016));
  const s = cr.stopT, D = cr.dur, rel = cr.relT;
  const lift = cr.lift;
  ROLES.forEach(([role, k], i) => {
    const corner = role==="gun" || role==="off" || role==="on";
    if (corner && !changeWheel(cr,k)) return;
    const P0 = crewPose(role, k, corner ? workTime(cr,k) : s, D, rel, lift,cr.jackSwing||0);
    let f = P0.fig, dx = 0, dz = 0;
    // walking out of the garage before the car arrives, and back in afterwards
    const spawn = V(f.x * 0.55 + (i % 3 - 1) * 0.6, 0, 4.6 + (i % 2) * 0.8);
    const outK = Math.min(1, Math.max(0, (cr.outT - i * 0.045) / WALK_T)), backK = cr.backT >= 0 ? Math.min(1, Math.max(0, (cr.backT - (i % 5) * 0.08) / WALK_T)) : 0;
    let w = 1;
    if (outK < 1) w = ease(outK); else if (backK > 0) w = 1 - ease(backK);
    if (w < 1) {
      if (cr.backT >= 0 && backK >= 1) return;   // back inside
      const nx = spawn.x + (f.x - spawn.x) * w, nz = spawn.z + (f.z - spawn.z) * w;
      dx = nx - f.x; dz = nz - f.z;
      const mx = (f.x - spawn.x) * (cr.backT >= 0 ? -1 : 1), mz = (f.z - spawn.z) * (cr.backT >= 0 ? -1 : 1);
      f = Object.assign({}, f, { x: nx, z: nz, yaw: yawTo(mx, mz), crouch: 0, lean: 0.05, walk: (cr.outT + cr.backT + i) * 9 });
      if (role !== "on" && role !== "off") f.hands = null;
    }
    const sh = V(dx, 0, dz);
    if (f.hands) f.hands = f.hands.map((h) => h && h.clone().add(sh));
    if (cr.serving) {
      f.z+=Math.sign(f.z)*0.38;
      f.lean=0.08;
      f.hands=null;
    }
    if(service) {
      // A wheel operator braces one boot ahead and turns to see the car
      // coming into the box. Keep both hands on the tool through the turn.
      const offset=(cr.id||0)*0.73+i*3.81, breath=Math.sin(offset+now*0.0027);
      const waiting=cr.relT<0 && s<=0 && !cr.serving && w===1;
      f.stagger=Math.sin(offset)*0.087;
      f.lean=(f.lean||0)+0.029*Math.sin(offset)+0.016*breath;
      f.glance=waiting && corner ? Math.sign(f.z)*(0.25+0.091*breath) : 0.045*breath;
      f.chin=0.028*Math.sin(offset*1.39)+0.015*breath+(waiting&&corner ? 0.105 : 0);
    }
    const man = men[slot * ROLES.length + i];
    const hands = poseMan(man, f, suit);
    const mid = hands[0].clone().add(hands[1]).multiplyScalar(0.5);
    if (P0.gun) {
      const g = P0.gun, p = w < 1 || cr.serving ? hands[0].clone() : g.p.clone();
      const jit = g.spin ? Math.sin(now * 0.09 + i) * 0.006 : 0;
      at(p.add(V(jit, jit, 0)), w < 1 ? f.yaw : (g.dir > 0 ? -Math.PI / 2 : Math.PI / 2), crewGfx.wrench || crewGfx.gun, suit, 0, jit*4);
      if (service) { airLine(p,k,now); return; }
      // air line down to the floor and away to the garage
      const back = p.clone().add(V(0, -0.02, g.dir < 0 ? 0.05 : -0.05)), fl = V(p.x, 0.03, p.z + 0.35);
      limb(back, fl, 0.022, _tc.set(0x111111)); limb(fl, V(p.x + 0.4, 0.03, 4.2), 0.022, _tc.set(0x111111));
    }
    if (P0.jack && w >= 1 && !cr.serving) {
      const j=P0.jack, q=_Q.setFromEuler(new THREE.Euler(0,Math.atan2(-j.dir.z,j.dir.x),Math.asin(j.dir.y),"YZX"));
      put(crewGfx.jack, new THREE.Matrix4().compose(j.p, q, new THREE.Vector3(1, 1, 1)), suit);
    }
    if (P0.pole && service) {
      const panel=V(2.51-modelOffset,2.63,0);
      limb(V(panel.x,3.87,0.26),panel,0.031,_tc.set(0x343438));
      at(panel,0,crewGfx.panel);
      for (const z of [-0.212,0,0.212]) at(V(panel.x,2.63,z),0,crewGfx.light,_tc.set(P0.pole.green ? 0x00ff62 : 0xff2415));
    } else if (P0.pole) {
      const pl = P0.pole;
      if (w < 1) { pl.a = pl.a.clone().add(sh); pl.b = pl.b.clone().add(sh); }
      limb(pl.a, pl.b, 0.022, _tc.set(0x1a1a1a));
      at(pl.b, Math.PI, crewGfx.disc, _tc.set(pl.green ? 0x22dd55 : 0xff2a2a));
    }
    for (const t of P0.tyres) {
      const p = w < 1 || cr.serving ? mid.clone().add(V(0, -0.12, 0)) : t.p;
      const comp = t.old ? cr.oldTyre : cr.newTyre;
      if (service) {
        const transform=new THREE.Matrix4().makeScale(1,1,k<2 ? 0.86 : 1.13).setPosition(p);
        put(fullKit?crewGfx.wheel:crewGfx.wheelWide,transform,_tc.setHex(TYRE_HEX[comp] || 0xffd21f));
        const clearance=THREE.MathUtils.clamp((p.y-0.36)*2.9,0,1);
        crewContact(p.x,p.z,0,0.68+clearance,0.62+0.45*clearance,0.79-0.47*clearance);
        continue;
      }
      at(p, 0, crewGfx.tyre);
      at(p, 0, crewGfx.ring, _tc.setHex(TYRE_HEX[comp] || 0xffd21f));
    }
  });
}

function updateCrews(cars, dt, now, clock) {
  if (!T || !T.pit || !T.pit.boxes) return;
  const srvNow = serverNow();
  // only the grid waits for lights out. In quali S.race.at is when the session ENDS, so it's always ahead: holding on it
  // froze every crew for the whole session (cars parked, nobody moved)
  const gridHold = S.race.phase !== "quali" && S.race.at && S.race.at > srvNow;
  const seen = new Set();
  // Team-mates share one crew. Give the box to the stopped car, then
  // to the nearest arrival. A queued car must not spawn another 17 people.
  const serving = new Map();
  for (const c of cars) {
    const box = T.pit.boxes[c.slot];
    if (!box || !["pit_in","boxed"].includes(c.st)) continue;
    const d = c.st === "boxed" ? 0 : Math.hypot(c.x-box.x,c.y-box.y);
    if (d < (serving.get(c.slot)?.d ?? 160)) serving.set(c.slot,{id:c.id,d});
  }
  for (const c of cars) {
    const cr = crews.get(c.id);
    if (cr?.stopT && cr.relT < 0.55 && c.st === "pit_out" && serving.get(c.slot)?.d > 0) {
      serving.set(c.slot,{id:c.id,d:0});
    }
  }
  for (const c of cars) {
    const b = c.slot != null && T.pit.boxes[c.slot];
    if (!b) continue;
    const d = Math.hypot(c.x - b.x, c.y - b.y), v = c.v || 0;
    let cr = crews.get(c.id);
    const inPit = c.st === "pit_in" || c.st === "boxed";
    if (inPit || c.pitreq) loadCrew();
    if (serving.has(c.slot) && serving.get(c.slot).id !== c.id) continue;
    if (!cr) {
      if (!(c.st === "boxed" || (c.st === "pit_in" && d < 160))) continue;
      cr = { id: c.id, frame: { x: b.x, y: b.y, h: b.heading }, outT: d < 45 ? 99 : 0, stopT: 0, relT: -1, backT: -1,
        dur: 2.4, color: c.color || "#888", oldTyre: c.tyre, newTyre: c.next, cued: false, lift: 0 };
      crews.set(c.id, cr);
    }
    seen.add(c.id);
    cr.color = c.color || cr.color;
    // A skipped interval in a replay (or a restored background tab) can
    // carry a car all the way from the pit entry to the jacks. Never start
    // a wheel change with the operators still walking through the vehicle.
    cr.outT += Math.max(dt,clock-(cr.lastTime??clock));
    cr.lastTime=clock;
    const held = gridHold;
    const stopped = inPit && v < 0.4 && d < 2.5;
    if (cr.relT < 0 && cr.backT < 0) {
      if (!S.latest?.pitReplay && !cr.cued && c.st === "pit_in" && d < 45 && v > 0.4 && !held) {   // the car's arriving: tell the director
        cr.cued = true;
        director.events.push({ kind: "stop", id: c.id, at: now, prio: 4, text: `${dname(c)} · PIT STOP${c.pen > 0.05 && S.race.phase === "race" ? ` · ${Math.round(c.pen)}s PENALTY TO SERVE` : ""}` });
      }
      if (stopped) {
        cr.outT=Math.max(cr.outT,WALK_T+ROLES.length*0.045);
        if(service) cr.jackSwing=Math.max(cr.jackSwing||0,service.jackSwing(c,cars));
        cr.frame.x = c.x; cr.frame.y = c.y; cr.frame.h = c.h;   // lock exactly onto where the car stopped
        if (cr.stopT === 0) { cr.oldTyre = c.tyre; cr.newTyre = TYRE_HEX[c.next] ? c.next : "medium"; cr.dur = 2.4 + 6 * (c.dmg || 0); }
        const plan = stopPlans.get(c.id);
        if (plan && Math.abs(clock-plan.t) < 30) {
          cr.dur = plan.seconds;
          cr.changes = plan.tyres;
          cr.newTyre = plan.tyres===4 ? plan.compound : cr.oldTyre;
          cr.parkedAt = plan.t;
        }
        // serving a time penalty: the crew stands back until it's done (the stop clock on screen says why)
        if (c.psv > 0) { cr.penT = (cr.penT || 0) + dt; cr.stopT = Math.max(cr.stopT, 1e-6); cr.serving = true;
          if (S.selected === c.id && director.shot.startsWith("pit") && c.psv < 20) director.until = Math.max(director.until, now + 1500); }
        else if (!held) {
          cr.serving = false;
          cr.started ??= clock;
          const from = cr.parkedAt != null && !cr.penT ? cr.parkedAt : cr.started;
          cr.stopT = Math.max(1e-6, clock - from);
        }
      } else if (cr.stopT > 0 && (v > 0.4 || c.st === "pit_out" || c.st === "track")) {
        cr.relT = 0;
        if (S.selected === c.id && director.shot.startsWith("pit")) director.until = Math.min(director.until, now + 1600);
        if (S.selected === c.id && director.shot.startsWith("pit")) showCaption(`${dname(c)} · ${Math.max(cr.stopT + (cr.penT || 0), 2).toFixed(1)}s STOP${cr.penT > 0.5 ? ` (${Math.round(cr.penT)}s PENALTY)` : ""}`, "stop");
      } else if (cr.stopT === 0 && !inPit) cr.backT = 0;   // never stopped (left the lane): stand down
    } else if (cr.relT >= 0) {
      cr.relT += dt;
      if (cr.relT > 2.2 && cr.backT < 0) cr.backT = 0;
    }
    if (cr.backT >= 0) { cr.backT += dt; if (cr.backT > WALK_T + 1.6) { crews.delete(c.id); continue; } }
    // A viewer can join mid-stop. Keep time, but leave the wheels on until the crew loads.
    if (!manProto) continue;
    // the car itself: up on the jacks, wheels off while the tyres are swapped
    const { stopT: s, dur: D, relT: rel } = cr;
    cr.lift = LIFT * (cr.changes !== 0 && s > 0 ? seg(s, 0.1, 0.28) * (1 - seg(s, D - 0.32, D - 0.08)) : 0) * (rel >= 0 ? 1 - seg(rel, 0, 0.1) : 1);
    const m = v3.cars.get(c.id);
    if (m && cr.stopT > 0 && cr.relT < 0) {
      m.g.position.y += cr.lift;
      m.wheels.forEach((w, i) => {
        const work = workTime(cr,i);
        w.spin.visible = !changeWheel(cr,i) || work < TL.offA || work >= TL.onB;
        if (changeWheel(cr,i) && work >= TL.onB) {
          w.ring.material.color.setHex(TYRE_HEX[cr.newTyre] || 0xffffff);
          if(m.tread) m.tread.value = cr.newTyre==="wet" ? 1 : cr.newTyre==="inter" ? 0.58 : 0;
        }
      });
    } else if (m && cr.relT >= 0) {
      m.g.position.y += cr.lift;
      for (const w of m.wheels) { w.spin.visible = true; if (c.st !== "track") w.ring.material.color.setHex(TYRE_HEX[cr.newTyre] || 0xffffff); }
    }
  }
  for (const [id, cr] of crews) if (!seen.has(id)) { const m = v3.cars.get(id); if (m) for (const w of m.wheels) w.spin.visible = true; crews.delete(id); }
}

// The same ordered list can reuse its skeletons, hose and tool buffers
// between updates. Always solve the close-up action at the full frame rate.
let posedAt = -Infinity, posedCrews = [];
const crewFrustum = new THREE.Frustum(), crewBounds = new THREE.Sphere(new THREE.Vector3(), 7.5);
function renderCrews(now) {
  if (!manProto || (!crews.size && !crewGfx?.active)) return;
  // Keep stop timing running off camera, but pose only crews the current shot
  // can see. Leave room for the walk from the garage, tools and cast shadows.
  camera.updateMatrixWorld();
  crewFrustum.setFromProjectionMatrix(_m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const cam = camera.position, list = [...crews.values()].map((cr) => [cr, Math.hypot(cam.x - cr.frame.x, cam.z + cr.frame.y)])
    .filter(([cr, dd]) => {
      crewBounds.center.set(cr.frame.x, 1, -cr.frame.y);
      return dd < 420 && crewFrustum.intersectsSphere(crewBounds);
    }).sort((a,b) => (b[0].id===S.selected)-(a[0].id===S.selected) || a[1]-b[1])
    .slice(0, CREW_MAX);
  if (!list.length && !crewGfx?.active) return;
  if (service && list.length && posedCrews.length === list.length && list.every(([cr,dd],i) => {
    if (cr !== posedCrews[i]) return false;
    const waiting = cr.outT>WALK_T+0.8 && cr.stopT===0 && cr.backT<0;
    return now-posedAt < (waiting ? 100 : dd>42 ? 65 : dd>22 ? 32 : 0);
  })) return;
  posedAt=now;
  posedCrews=list.map(([cr])=>cr);
  if (!crewGfx) buildCrewGfx();
  crewGfx.active = list.length > 0;
  for (const im of crewGfx.list) im.count = 0;
  ensureMen(list.length);
  for (const m of men) m.o.visible = false;
  const halfAngle=Math.tan(THREE.MathUtils.degToRad(camera.fov)*0.5);
  list.forEach(([cr,dd], j) => {
    fullKit=cr.fullKit=dd*halfAngle<(cr.fullKit?12:10);
    drawCrew(cr, now, j);
  });
  // Detached skeletons stay reusable without updating thousands of idle bones.
  for (const { o } of men) {
    if (o.visible && !o.parent) scene.add(o);
    if (!o.visible && o.parent) scene.remove(o);
  }
  for (const im of crewGfx.list) {
    im.visible = im.count > 0;
    if (im.visible) {
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere();
    }
  }
}
v3.crews = crews;

// ---------------------------------------------------------- director: watches the race and cuts to the action
// Events (overtakes, contact, slides, off-tracks, pit stops) outrank the idle rotation (battles, leader).
const multi = () => ((S.latest && S.latest.cars_per_player) || 1) > 1;
const director = { until: 0, minUntil: 0, prio: 0, shot: "tv", recent: [], manual: 0, pan: null,
  prev: new Map(), events: [], pairs: new Map(), contacts: [] };
v3.director = director;
function resetDirector() {
  smooth = v3.mbLast = null;
  director.prev.clear();
  director.pairs.clear();
  director.events.length = director.contacts.length = director.recent.length = 0;
  Object.assign(director, { until: 0, minUntil: 0, prio: 0, pan: null, shot: "tv" });
}
on("session", resetDirector);
on("cut", () => { resetDirector(); pendingSparks.length = 0; });
on("lock", () => { director.until = 0; });   // locked: cut to the car now; unlocked: the director picks the action now
function curShot() {
  if (v3.cam !== "auto") return v3.cam;
  if (S.latest?.pitReplay && director.shot === "tcam" && PQ.get("camera")==="cockpit") return "cockpit";
  return broadcast ? broadcast.directorShot(director.shot) : director.shot;
}
const dname = (c) => (multi() ? c.name : c.owner || c.name || "").toUpperCase();
function detectEvents(cars, now) {
  const byPos = new Map(cars.map((c) => [c.pos, c]));
  for (const c of cars) {
    const p = director.prev.get(c.id) || {};
    const onTrack = c.st === "track", v = c.v || 0;
    // overtake: this car moved up one place and the car now behind it was the one ahead
    if (p.pos != null && c.pos != null && c.pos < p.pos && onTrack) {
      const victim = byPos.get(c.pos + 1), vp = victim && director.prev.get(victim.id);
      if (victim && vp && vp.pos === c.pos && victim.st === "track" && Math.hypot(victim.x - c.x, victim.y - c.y) < 80) {
        const key = c.id + ">" + victim.id, back = victim.id + ">" + c.id;
        if (now - (director.pairs.get(key) || 0) > 8000 && now - (director.pairs.get(back) || 0) > 3000) {
          director.pairs.set(key, now);
          director.events.push({ kind: "pass", id: c.id, other: victim.id, at: now, prio: 5 + (c.pos <= 3 ? 2 : 0),
            text: `OVERTAKE · ${dname(c)} takes P${c.pos} from ${dname(victim)}` });
          emit("flash", { id: c.id, dir: "up" }); emit("flash", { id: victim.id, dir: "down" });
        }
      }
    }
    if (c.slide && !p.slide && v > 12 && onTrack) director.events.push({ kind: "slide", id: c.id, at: now, prio: 6, text: `${dname(c)} · LOSES THE REAR` });
    if (c.surf === "grass" && p.surf !== "grass" && v > 18 && onTrack) director.events.push({ kind: "off", id: c.id, at: now, prio: 5, text: `${dname(c)} · OFF THE TRACK` });
    if (c.st === "pit_in" && p.st === "track") director.events.push({ kind: "pit", id: c.id, at: now, prio: 2, text: `${dname(c)} · INTO THE PITS` });
    director.prev.set(c.id, { pos: c.pos, slide: c.slide, surf: c.surf, st: c.st });
  }
  for (const sp of director.contacts.splice(0)) {   // sparks = contact: find who
    let best = null, bd = 18;
    for (const c of cars) { const d = Math.hypot(c.x - sp.x, c.y - sp.y); if (d < bd) { bd = d; best = c; } }
    if (best && sp.p > 0.15) director.events.push({ kind: "contact", id: best.id, at: now, prio: 8 + sp.p * 2, text: `CONTACT · ${dname(best)}` });
  }
  director.events = director.events.filter((e) => now - e.at < 2500).slice(-20);
}
const SHOTS = {
  contact: { shots: ["tv", "heli", "tv"], hold: 6000 }, slide: { shots: ["tv", "heli", "chase"], hold: 5500 },
  off: { shots: ["tv", "heli"], hold: 5000 }, pass: { shots: ["chase", "tv", "heli", "wheel", "tv"], hold: 6500 },
  pit: { shots: ["tv", "heli"], hold: 5000 }, stop: { shots: ["pitcam", "pitwide", "pitfront", "pitcam"], hold: 6500 }, battle: { shots: ["chase", "tv", "wheel", "tcam", "heli", "tv"], hold: 8500 },
  leader: { shots: ["tv", "tcam", "cockpit", "heli", "chase", "tv"], hold: 9000 }, quali: { shots: ["tv", "chase", "tcam", "tv", "heli"], hold: 7000 },
  grid: { shots: ["heli", "tv"], hold: 7000 }, solo: { shots: ["tv", "chase", "heli", "tcam"], hold: 8000 },
};
function pickShot(kind) {
  const choices = broadcast ? SHOTS[kind].shots.map(broadcast.directorShot) : SHOTS[kind].shots;
  const opts2 = choices.filter((s) => s !== director.shot && !director.recent.slice(-1).includes(s));
  const list = opts2.length ? opts2 : choices;
  return list[Math.floor(Math.random() * list.length)];
}
function cutTo(car, kind, now, prio, text, cars) {
  const shot = pickShot(kind), prevSel = cars.find((c) => c.id === S.selected);
  // nearby action: pan the camera there instead of a hard cut
  const pan = !broadcast && camera && prevSel && car.id !== prevSel.id && Math.hypot(car.x - prevSel.x, car.y - prevSel.y) < 220 && (kind === "slide" || kind === "contact" || kind === "off" || kind === "pass");
  if (pan) director.pan = { p: camera.position.clone(), t: smooth ? smooth.t.clone() : P(prevSel.x, prevSel.y), start: now, dur: 850 };
  else director.pan = null;
  select(car.id, "director"); director.shot = shot; director.recent = director.recent.concat(shot).slice(-3);
  director.prio = prio; director.minUntil = now + (prio >= 5 ? 2500 : 3800);
  director.until = now + SHOTS[kind].hold * (0.85 + Math.random() * 0.3);
  smooth = null;
  showCaption(text, kind);
}
function runDirector(cars, now) {
  if (!cars.length) return;
  // Pit-box teleports and the parade are not overtakes. Keep the user's lock for the next grid.
  if (v3.cam === "orbit" && now > director.manual) setCam("auto");
  const cue = S.latest?.pitReplay;
  if (cue && v3.cam === "auto" && S.locked == null) {
    if (cue.id !== S.selected) select(cue.id, "director");
    director.shot = cue.shot;
    return;
  }
  if (["results", "break", "overnight"].includes(S.race.phase)) return;
  // Stay with the first car home during runoff. Penalties can still change the official winner.
  const first = S.latest?.race?.flag_car;
  if (first && v3.cam === "auto" && S.locked == null) {
    const car = cars.find(c => c.name === first && c.st === "track");
    if (car) {
      const finishShot = broadcast ? "tv" : "chase";
      if (S.selected !== car.id || director.shot !== finishShot) resetDirector();
      select(car.id, "director");
      director.shot = finishShot;
      return;
    }
  }
  detectEvents(cars, now);
  if (v3.cam !== "auto") { if (S.selBy !== "user" && FIXED.includes(v3.cam)) { /* keep the car */ } return; }
  const byId = new Map(cars.map((c) => [c.id, c]));
  const locked = S.locked != null ? byId.get(S.locked) : null;
  if (locked) {   // the viewer locked onto a car: stay on it whatever happens elsewhere, just vary the shot
    if (S.selected !== locked.id || now > director.until) cutTo(locked, "solo", now, 1, "", cars);
    return;
  }               // (a locked car that isn't out, e.g. a #2 car in the garage during qualifying: the director covers
                  // the session and cuts back to it when it's out again)
  const phase = S.race.phase;
  // the most important fresh event wins if it outranks what we're on (or the current shot has run its minimum)
  let ev = null;
  for (const e of director.events) if (!e.used && byId.get(e.id) && (!ev || e.prio > ev.prio || (e.prio === ev.prio && e.at > ev.at))) ev = e;
  if (ev && (ev.prio > director.prio + 0.5 || now > director.minUntil)) {
    ev.used = true;
    return cutTo(byId.get(ev.id), ev.kind, now, ev.prio, ev.text, cars);
  }
  if (now < director.until) return;
  // nothing happening: the closest fight on track, else the leader, sometimes someone else
  const ranked = cars.filter((c) => c.pos != null && c.st === "track").sort((a, b) => a.pos - b.pos);
  if (phase === "grid") { const pole = ranked[0] || cars[0]; return cutTo(pole, "grid", now, 0, "", cars); }
  let best = null, bestScore = 0;
  for (let i = 1; i < ranked.length; i++) {
    const a = ranked[i - 1], b = ranked[i], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d > 45) continue;
    const score = (45 - d) + (b.pos <= 3 ? 25 : b.pos <= 6 ? 10 : 0) + (b.id === S.selected ? -12 : 0);
    if (score > bestScore) { bestScore = score; best = [b, a]; }
  }
  if (best && Math.random() < 0.85) return cutTo(best[0], "battle", now, 1, `BATTLE FOR P${best[1].pos} · ${dname(best[0])} on ${dname(best[1])}`, cars);
  const pick = Math.random() < 0.6 || !ranked.length ? (ranked[0] || cars[0]) : ranked[Math.floor(Math.random() * ranked.length)];
  cutTo(pick, "leader", now, 0, pick.pos === 1 ? `LEADER · ${dname(pick)}` : "", cars);
}
function showCaption(text, kind) {
  if (text) emit("director", { kind, text, id: S.selected });
}

// ---------------------------------------------------------- cameras
const tmp = new THREE.Vector3();
// Read layout after an edit or a cut, never force a layout on every pan.
const opening={width:1,shift:0,next:0,goal:{width:1,shift:0}};
function composeTV(frame,car,dt) {
  const now=performance.now();
  if (now>opening.next || frame.cut) {
    const panels=[];
    for (const id of ["tower","card","battle"]) {
      const node=document.getElementById(id);
      if (!node || !node.getClientRects().length) continue;
      const style=getComputedStyle(node);
      if(style.visibility==="visible" && Number(style.opacity)>0.1) panels.push(node.getBoundingClientRect());
    }
    opening.goal=broadcast.tvOpening(canvas.getBoundingClientRect(),panels);
    opening.next=now+250;
  }
  const k=frame.cut ? 1 : -Math.expm1(-dt*6);
  opening.width+=(opening.goal.width-opening.width)*k;
  opening.shift+=(opening.goal.shift-opening.shift)*k;
  return broadcast.tvFraming(frame,car,camera.aspect,opening);
}
/** The panels that stay over the 3D view, for a camera that has to frame something beside them (null = not now). */
function panelsOver() {
  const at = canvas.getBoundingClientRect(), out = [];
  for (const id of ["tower", "card", "cam", "mtop", "preview-cars", "sheet"]) {
    const node = document.getElementById(id);
    if (node?.classList.contains("is-open")) return null;   // a phone's camera menu or timing sheet: only open for a moment
    if (!node?.getClientRects().length || getComputedStyle(node).visibility !== "visible") continue;
    const r = node.getBoundingClientRect();
    // the battle panel comes and goes above the camera bar: keep its place free, so that the view need not move for it
    const above = id === "cam" && at.width > 1024 ? 100 : 0;
    out.push({ left: r.left - at.left, right: r.right - at.left, top: r.top - at.top - above, bottom: r.bottom - at.top });
  }
  const nav = document.querySelector("header")?.getBoundingClientRect();
  if (nav?.height) out.push({ left: nav.left - at.left, right: nav.right - at.left, top: nav.top - at.top, bottom: nav.bottom - at.top });
  return out;
}
function planView(c, dt, cars) {
  const pos = c ? P(c.x, c.y, c.altitude) : null;
  let shot = c?.victory && v3.cam === "auto" ? (broadcast ? "tv" : "parade") : c || v3.cam === "fixed" ? curShot() : "orbit";
  let frame;
  if (shot === "tv" && v3.trackside) {
    frame = v3.trackside(c,cars,pos,camera.aspect,dt,v3.audioShot!=="tv",v3.cam==="auto");
    if (!frame) shot = "tcam";
  }
  v3.tvSite=frame?.base ?? frame?.station;
  broadcast?.setTVShutter(v3,frame,c?.v ?? 0);
  // These cameras need the sprung body or the crew's jack height.
  // Estimate projected size at the mount until that pose is available.
  let anchor;
  if (["tcam","rear","cockpit","wheel"].includes(shot)) {
    anchor={position:pos,fov:shot==="cockpit" ? 82 : shot==="wheel" ? 70 : shot==="rear" ? 56 : 48};
  } else if (shot.startsWith("pit")) {
    const box=crews.get(c.id)?.frame ?? T.pit?.boxes?.[c.slot];
    anchor={position:box ? P(box.x,box.y) : pos,fov:shot==="pitfront" ? 27 : 34};
  }
  return {shot,frame,pos,anchor};
}
function place(c, dt, {shot,frame,pos}) {
  camera.up.set(0,1,0);
  const fwd = c ? new THREE.Vector3(Math.cos(c.h), 0, -Math.sin(c.h)) : null, side = c ? new THREE.Vector3(Math.sin(c.h), 0, Math.cos(c.h)) : null;
  let fov = 60, want, target, lerpK = 1;
  // The temporary loading box is centred above the ground and has no sprung frame.
  const mount = broadcast && c && v3.cars.get(c.id);
  const body = mount?.lodMeshes && mount.body;
  v3.audioShot=shot;
  switch (shot) {
    case "parade": {
      const angle = 0.52 * Math.sin(performance.now() / 5400);
      want = pos.clone().addScaledVector(fwd, -10 * Math.cos(angle)).addScaledVector(side, 10 * Math.sin(angle));
      want.y = pos.y + 2.2 + 1.4 * (1 - Math.cos(performance.now() / 4100));
      target = pos.clone().addScaledVector(fwd, 2.8); target.y = pos.y + 0.85;
      fov = 46; lerpK = 1 - Math.exp(-dt * 10);
      break;
    }
    case "chase": {
      chaseScale += (chaseGoal - chaseScale) * (1 - Math.exp(-dt * 12));
      const scale = v3.cam === "chase" ? chaseScale : 1;
      const back = (hyper ? 7.6 : 10.5) * scale;
      const height = (hyper ? 1.65 : 3) + (scale - 1) * (hyper ? 2.2 : 3);
      want = pos.clone().addScaledVector(fwd, -back).setY(pos.y+height);
      target = pos.clone().addScaledVector(fwd, hyper ? 2.5 : 7).setY(pos.y+(hyper ? 0.8 : 1.1));
      fov = hyper ? 39 + Math.min(6, (c.v || 0) / 15) : 56 + Math.min(10, (c.v || 0) / 9);
      // Manual Chase smooths distance only. World-space lag adds speed-dependent zoom.
      if (!hyper && v3.cam === "auto") lerpK = 1 - Math.exp(-dt * 7);
      break;
    }
    case "cockpit": case "wheel": {
      const wheel = shot === "wheel";
      // Mount just inside the visor, off the centre pillar. A fixed
      // focal length keeps the wheel and mirrors still under braking.
      const eye = wheel ? new THREE.Vector3(-0.9,0.42,1.05) : new THREE.Vector3(-0.058,0.758,-0.03);
      const sight = new THREE.Vector3(20,wheel ? 0.1 : -0.46,0);
      fov = wheel ? 70 : 82;
      if (body) {
        ({want, target} = finish.mountedView(body, mount.g.quaternion, mount.g.position, camera.up, eye, sight, fov));
      } else {
        want = pos.clone().addScaledVector(fwd, eye.x).addScaledVector(side, eye.z).setY(pos.y+eye.y);
        target = want.clone().addScaledVector(fwd, sight.x).setY(want.y + sight.y);
      }
      break;
    }
    case "rear": case "tcam": {
      const reverse = shot === "rear";
      if (body) {
        ({want,target,fov}=finish.onCar(body,mount.g.quaternion,reverse,mount.g.position,camera.up,camera.aspect,mount.design));
        break;
      }
      want = pos.clone().addScaledVector(fwd, -1.05).setY(pos.y+1.32);
      const reach = reverse ? -20 : 20;
      target = want.clone().addScaledVector(fwd, reach).add(tmp.set(0, -(reverse ? 1.9 : 1.1), 0));
      fov = reverse ? 57 : 64;
      break;
    }
    case "pitcam": case "pitwide": case "pitfront": {   // fixed cameras on the pit box: the car drives into frame
      const cr = crews.get(c.id), bx = T.pit && T.pit.boxes && T.pit.boxes[c.slot];
      const b = cr ? cr.frame : bx ? { x: bx.x, y: bx.y, h: bx.heading } : { x: c.x, y: c.y, h: c.h };
      const o = P(b.x, b.y), bf = new THREE.Vector3(Math.cos(b.h), 0, -Math.sin(b.h)), bs = new THREE.Vector3(Math.sin(b.h), 0, Math.cos(b.h));
      if (shot === "pitcam") { want = o.clone().addScaledVector(bf, 7.2).addScaledVector(bs, broadcast ? -8.3 : -6.2).add(tmp.set(0, broadcast ? 2.85 : 1.8, 0)); target = o.clone().addScaledVector(bf, -0.4).addScaledVector(bs, 0.6).add(tmp.set(0, 0.5, 0)); fov = broadcast ? 34 : 44; }
      else if (shot === "pitwide") { want = o.clone().addScaledVector(bf, -6.2).addScaledVector(bs, -9.5).add(tmp.set(0, 4.7, 0)); target = o.clone().addScaledVector(bf, 0.6).addScaledVector(bs, 0.6).add(tmp.set(0, 0.3, 0)); fov = broadcast ? 32 : 46; }
      else { want = o.clone().addScaledVector(bf, 13).addScaledVector(bs, -4.4).add(tmp.set(0, 1.05, 0)); target = o.clone().addScaledVector(bs, 0.3).add(tmp.set(0, 0.55, 0)); fov = 27; }
      break;
    }
    case "heli": {
      if (broadcast) {
        // A stabilized long lens. Drift on a fixed course between cuts,
        // independent of changes in speed and heading on the ground.
        if (!smooth || !v3.aerial || v3.aerial.p.distanceTo(pos) > 182) {
          v3.aerial = { p: pos.clone().addScaledVector(side,58).addScaledVector(fwd,72).setY(pos.y+88),
            lead: fwd.clone().multiplyScalar(6),
            velocity: fwd.clone().multiplyScalar(18) };
          v3.mbLast = null;
        }
        want = v3.aerial.p.addScaledVector(v3.aerial.velocity,dt);
        // Follow the action directly, damping only the look-ahead so
        // a steering correction doesn't jerk the stabilized sightline.
        v3.aerial.lead.lerp(tmp.copy(fwd).multiplyScalar(6),-Math.expm1(-dt*4));
        target = pos.clone().add(v3.aerial.lead);
        fov = 15; break;
      }
      want = pos.clone().addScaledVector(fwd, -45).addScaledVector(side, 18).add(tmp.set(0, 42, 0)); target = pos.clone().addScaledVector(fwd, 12); fov = 42; lerpK = 1 - Math.exp(-dt * 2.2); break;
    }
    case "tv": {
      if (frame) {
        if (frame.cut) v3.mbLast = null;
        want = frame.station; ({target,fov}=composeTV(frame,c,dt));
        break;
      }
      let best = tvCams[0], bd = 1e9;
      for (const p of tvCams) { const d = p.distanceTo(pos); if (d < bd) { bd = d; best = p; } }
      want = best.clone(); target = pos.clone().add(tmp.set(0, 0.7, 0));
      fov = hyper ? hyper.tvFov(bd, camera.aspect) : Math.max(4, Math.min(50, 2 * Math.atan(7.5 / Math.max(1, bd)) * 180 / Math.PI));
      break;
    }
    case "fixed": {
      const view = still.update(T, canvas.clientWidth, canvas.clientHeight, panelsOver, dt);
      want = new THREE.Vector3(...view.position); target = new THREE.Vector3(...view.target); fov = still.fov;
      break;
    }
    case "hover": {
      const view = hover.update(c.id, pos.x, pos.z, canvas.clientWidth, canvas.clientHeight, panelsOver, dt);
      want = new THREE.Vector3(...view.position); target = new THREE.Vector3(...view.target); fov = hover.fov;
      break;
    }
    default: {
      const o = v3.orbit, ctr = (pos ? pos.clone() : new THREE.Vector3(v3.center.cx, 0, -v3.center.cy)).add(tmp.set(o.px || 0, 0, o.pz || 0)), d = pos ? o.dist : Math.max(o.dist, v3.center.span * 0.8);
      want = new THREE.Vector3(ctr.x + d * Math.cos(o.pitch) * Math.cos(o.yaw), ctr.y + d * Math.sin(o.pitch), ctr.z + d * Math.cos(o.pitch) * Math.sin(o.yaw));
      target = ctr.clone().add(tmp.set(0, 0.6, 0)); fov = 50;
    }
  }
  if (shot==="chase" || shot==="parade") {
    want.y+=altitude(want.x,want.z)-pos.y;
    target.y+=altitude(target.x,target.z)-pos.y;
  }
  if (!smooth || lerpK >= 1) smooth = { p: want.clone(), t: target.clone() };
  else { smooth.p.lerp(want, lerpK); smooth.t.lerp(target, Math.min(1, lerpK * 1.6)); }
  camera.position.copy(smooth.p); camera.lookAt(smooth.t);
  const pn = director.pan;
  if (pn && v3.cam === "auto") {   // whip-pan from the old view to the new action
    const k = Math.min(1, (performance.now() - pn.start) / pn.dur), e = k * k * (3 - 2 * k);
    if (k >= 1) director.pan = null;
    else {
      const tp = pn.t.clone().lerp(smooth.t, e);
      camera.position.copy(pn.p).lerp(smooth.p, Math.min(1, e * 1.15)); camera.lookAt(tp);
    }
  }
  // Broadcast mounts already inherit the suspension and steering load.
  if (!broadcast && c && (shot === "cockpit" || shot === "tcam" || shot === "rear" || shot === "wheel")) {
    const k = Math.min(1, (c.v || 0) / 90) * 0.0018, t = performance.now() / 1000;
    camera.rotateX(Math.sin(t * 37) * k);
    camera.rotateZ(Math.sin(t * 23 + 1) * k);
  }
  // depth precision: near plane scales with how far away we're looking (onboard shots keep it tight)
  if (broadcast) {
    const far = Math.max(430+1890*WX.daylight.value, 2.5 * camera.position.distanceTo(smooth.t) + 120);
    if (Math.abs(camera.far - far) > 40) { camera.far = far; camera.updateProjectionMatrix(); }
  }
  const near = ["cockpit", "tcam", "rear", "wheel"].includes(shot) ? 0.1 : Math.min(25, Math.max(0.1, camera.position.distanceTo(smooth.t) * 0.03));
  if (Math.abs(camera.near - near) / near > 0.15) { camera.near = near; camera.updateProjectionMatrix(); }
  const zoom = !hyper && (shot === "tv" || shot === "chase" || shot === "cockpit");
  // A hundredth of a degree is several pixels on the longest lenses.
  const tolerance=broadcast && shot==="tv" ? 0.00003*camera.fov : 0.01;
  if (Math.abs(camera.fov - fov) > tolerance) { camera.fov = zoom ? camera.fov + (fov - camera.fov) * Math.min(1, dt * 4) : fov; camera.updateProjectionMatrix(); }
  sky.position.copy(camera.position);
  if (v3.shadows) {
    v3.shadows.update(broadcast && pos && shot !== "fixed" ? pos : smooth.t);
    return;
  }
  // shadow box follows what we're looking at
  const f = smooth.t, sd = sunLight.userData.dir, dist = camera.position.distanceTo(f);
  const ext = Math.min(160, Math.max(35, dist * 0.6));
  const sc = sunLight.shadow.camera;
  if (Math.abs(sc.right - ext) > 1) { sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext; sc.updateProjectionMatrix(); }
  sunLight.target.position.copy(f); sunLight.position.copy(f).addScaledVector(sd, 400);
}

// ---------------------------------------------------------- race-start lights on the gantry
function updateGantry() {
  if (!gantryLights.length) return;
  const left = S.race.at - serverNow();
  const lit = S.race.phase !== "quali" && left > 0 && left <= 5 ? Math.min(5, 6 - Math.ceil(left)) : 0;
  gantryLights.forEach((m, i) => { m.emissiveIntensity = i < lit ? 16 : 0; });
}

// ---------------------------------------------------------- loop
let drawWidth, drawHeight, drawRatio, uhdLimit;
function onResize() { resizeView(drawRatio ?? renderer?.getPixelRatio()); }
function resizeView(adaptiveRatio) {
  if (!renderer || !v3.on) return;
  const r = stage.getBoundingClientRect();
  if (!r.width || !r.height) return;
  // In fixed mode the target dimensions are physical pixels already. The
  // canvas still fills the CSS stage, so overlays and pointer picking stay put.
  const [width, height] = gfx.uhd ? uhdSize(r.width, r.height, uhdLimit) : [r.width, r.height];
  if (broadcast && !gfx.uhd) {
    const scale = Math.max(0.5, Math.min(1.5, gfx.resolution));
    const budget = broadcast.limits(width, height, Math.min(MOBILE ? 1.5 : 2,window.devicePixelRatio || 1),
      scale, MOBILE || BALANCED, MOBILE, uhdLimit);
    // Start at the ceiling on resize or an explicit preference change.
    if (adaptiveRatio == null || width !== drawWidth || height !== drawHeight || gov.max !== budget.max) {
      adaptiveRatio = budget.max;
      Object.assign(gov, budget);
      if (!v3.temporal || v3.ao) gov.shading=1;
      gov.peak=gov.shading;
      gov.tried=1;
      if(gov.shading>1) gov.at=performance.now();
    }
  } else {
    gov.shading=1;
  }
  const ratio = gfx.uhd ? 1 : adaptiveRatio;
  camera.aspect = r.width / r.height;
  camera.updateProjectionMatrix();
  const output = broadcast && !gfx.uhd ? gov.max : ratio;
  const resized = drawWidth !== width || drawHeight !== height;
  const outputChanged = resized || renderer.getPixelRatio() !== output;
  const ratioChanged = drawRatio !== ratio;
  if (!outputChanged && !ratioChanged && v3.racePass.shading===gov.shading) return;
  drawWidth = width; drawHeight = height; drawRatio = ratio;
  // Assigning canvas.width/height clears the drawing buffer even when
  // the dimensions haven't changed. Keep presentation stable while the
  // governor resizes just the render targets.
  if (outputChanged) renderer.setDrawingBufferSize(width, height, output);
  // Spend the adaptive budget on the scene, MSAA and indirect light.
  // The HDR history and lens can then stay on the same display grid.
  // Cap storage on low-memory devices and above 1440p supersampling.
  const reconstruct=broadcast && v3.temporal && !gfx.uhd && gov.reconstruct;
  const post=reconstruct ? output : ratio;
  if (gfx.uhd) composer.setPixelRatio(post);
  if (resized) composer.setSize(width, height);
  if (!gfx.uhd && (outputChanged || !reconstruct || resized)) composer.setPixelRatio(post);
  if (v3.temporal) {
    v3.racePass.setSize(width*ratio,height*ratio);
    const target=v3.racePass.target;
    v3.temporal.setSourceSize(target.width,target.height,target.samples,v3.racePass.coverage?.source);
  }
  if (mbRT) mbRT.setSize(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)));
}
window.addEventListener("resize", onResize);
if (window.ResizeObserver) new ResizeObserver(onResize).observe(stage);

// quality governor: scale render resolution with measured frame time (ignores throttled/background frames)
const gov = v3.gov = {ema:16,at:0,shading:1};
function govern(dt, now) {
  if (gfx.uhd || document.hidden) return;
  const next = broadcast.adapt(gov,dt,now,drawRatio);
  if (next !== drawRatio || gov.shading!==v3.racePass.shading) resizeView(next);
}
function applyQuality() {
  if (!renderer) return;
  v3.shadows.setEnabled(gfx.shadows);
  resizeView();
}
// Changing the effective level changes streamed geometry and GPU targets.
// Only a switch that changes the rig needs to rebuild the scene.
onGraphics(() => {
  if (gfx.tier !== TIER) location.reload();
  else applyQuality();
});
// Avoid running the full broadcast behind the film or a second WebGL renderer.
const signingIn = document.getElementsByClassName("auth-form");
const settingUp = document.getElementsByClassName("first-drive");
// Draw after postprocessing so the private guide never appears in reflections.
let decisionCanvas;
const marker = new THREE.Vector3();
function renderDecision(sel, cars) {
  const d = decisionFor(sel);
  if (!d) {
    if (decisionCanvas) decisionCanvas.hidden = true;
    return;
  }
  if (!decisionCanvas) {
    decisionCanvas = document.createElement("canvas");
    decisionCanvas.id = "decision-guide";
    decisionCanvas.style.pointerEvents = "none";
    canvas.after(decisionCanvas);
  }
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (decisionCanvas.width !== w) decisionCanvas.width = w;
  if (decisionCanvas.height !== h) decisionCanvas.height = h;
  decisionCanvas.hidden = false;
  const ctx = decisionCanvas.getContext("2d");
  ctx.clearRect(0, 0, w, h);
  const project = (x, y, height = .08) => {
    marker.set(x, height+altitude(x,-y), -y).project(camera);
    if (marker.z < -1 || marker.z > 1) return null;
    return [(1 + marker.x) * w/2, (1 - marker.y) * h/2];
  };
  drawDecision(ctx, sel, cars, d, project);
  // In-car cameras cannot see the car centre. Keep the controls below
  // the horizon there, and above the timing sheet on narrow screens.
  const onboard = ["cockpit", "tcam", "rear", "wheel"].includes(curShot());
  const anchor = onboard ? null : project(sel.x, sel.y);
  const x = w <= 1024 ? w/2 : Math.max(416, Math.min(w-516, anchor?.[0] ?? w/2));
  const y = w <= 1024 ? Math.min(130, h*.28)
    : Math.max(110, Math.min(h-158, anchor ? anchor[1]+44 : h*.72));
  drawDecisionReadout(ctx, d, x, y);
}

// The Fixed and Hover cameras' position discs and names, drawn over the finished picture so that they stay sharp.
let marksCanvas;
const tagsShown = new Map();
function renderMarks(cars, dt) {
  const on = OVERHEAD.includes(v3.cam) && !cars[0]?.victory;
  if (marksCanvas) marksCanvas.hidden = !on;
  if (!on) return;
  if (!marksCanvas) {
    marksCanvas = Object.assign(document.createElement("canvas"), { id: "car-marks" });
    marksCanvas.style.pointerEvents = "none";
    canvas.after(marksCanvas);
  }
  const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(2, window.devicePixelRatio || 1);
  if (marksCanvas.width !== Math.round(w * ratio)) marksCanvas.width = Math.round(w * ratio);
  if (marksCanvas.height !== Math.round(h * ratio)) marksCanvas.height = Math.round(h * ratio);
  const ctx = marksCanvas.getContext("2d");
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const zoom = h / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)), marks = [];
  for (const c of cars) {
    marker.set(c.x, c.altitude + 0.6, -c.y);
    const size = 5.6 * zoom / Math.max(1, marker.distanceTo(camera.position));
    marker.project(camera);
    if (marker.z < -1 || marker.z > 1) continue;
    marks.push({ id: c.id, x: (1 + marker.x) * w / 2, y: (1 - marker.y) * h / 2, size, pos: c.pos, color: c.color,
      name: dname(c).replace("#", " "), sel: c.id === S.selected, dim: c.st !== "track" && c.id !== S.selected });
  }
  drawMarks(ctx, marks, tagsShown, w, h, dt);
}

function loop(now) {
  requestAnimationFrame(loop);
  const rawDt = (now - lastT) / 1000, dt = Math.min(0.1, rawDt); lastT = now;
  if (!v3.on || signingIn.length || settingUp.length) return;
  if (S.latest?.track_id && S.latest.track_id !== S.trackId) return;
  if (v3.built) govern(rawDt, now);
  if (!v3.built) { if (T) build(); else return; }

  const clock = renderTime(now);
  const cars = interpCars(clock).map(modelPose);
  if (v3.parade !== !!cars[0]?.victory) {
    v3.parade = !!cars[0]?.victory;
    resetDirector();
  }
  runDirector(cars, now);
  updateWeather();
  v3.water?.update(cars,clock,WX.wet);
  // Frame the circuit between sessions instead of following a parked car through the pit wall.
  const idle = !v3.parade && ["results", "break", "overnight"].includes(S.race.phase);
  const sel = idle ? null : v3.parade ? cars[0] : cars.find((c) => c.id === S.selected);
  // The feed runs ahead of the interpolation buffer. Expose the camera
  // car at presentation time for the instantaneous dashboard readings.
  v3.frameCar = sel;
  // Pick detail with the incoming lens. At a cut the previous camera
  // can be kilometres away from a car now filling the frame.
  const view=planView(sel,dt,cars);
  if (!view.anchor) place(sel,dt,view);
  syncCars(cars,dt,clock,view);
  updateCrews(cars,dt,now,clock);
  if (view.anchor) place(sel,dt,view);
  if (!hyper) updateFx(cars,dt);
  v3.paddock?.(cars,now/1000,camera,canvas.height);
  v3.audience?.update(camera,canvas.height,sel);
  const nearby = v3.night?.update(camera, smooth.t, cars, WX.wet, scene.fog, v3.sun.lamps, sel);
  if (broadcast && OVERHEAD.includes(v3.cam)) {   // the haze that suits a trackside lens hides a circuit seen from 2 km away
    const far = Math.max(1, camera.position.distanceTo(smooth.t));
    scene.fog.density = Math.min(scene.fog.density, 0.5 / far);
    if (v3.temporal) v3.temporal.uniforms.airDensity.value = Math.min(v3.temporal.uniforms.airDensity.value, 0.15 / far);
  }
  v3.jets?.(nearby, WX.wet, v3.water.puddleAt);
  if (hyper) updateFx(cars, dt);
  v3.mist?.update(cars, camera, WX.wet, v3.night.lights, sel?.id, curShot() === "chase",
    v3.water.puddleAt, fx.smoke.list);
  renderCrews(now);
  TIME.value = now / 1000;
  if (v3.trees) v3.trees.update(camera.position,canvas.height*camera.projectionMatrix.elements[5]/2);
  if (v3.grass) {
    const subject = sel && !["orbit", "fixed"].includes(curShot()) && v3.cars.get(sel.id);
    // A stationary long lens resolves the verge beside the car and
    // slightly in front of it. Bias the blade rings toward that focus
    // plane so they also reach the far kerb during a side-on pass.
    const station = broadcast && curShot() === "tv" && subject;
    const focus = subject ? subject.g.position : smooth.t;
    v3.grass.update(camera, station ? tmp.copy(focus).lerp(camera.position,0.18) : focus,
      subject && !station ? sel.h : null);
  }
  if (v3.grade) {
    const u = v3.grade.uniforms, shot = sel ? curShot() : "orbit";
    u.blur.value = !hyper && ["chase", "cockpit", "tcam", "wheel"].includes(shot) && sel ? Math.max(0, Math.min(1, ((sel.v || 0) - 45) / 45)) * (shot === "chase" ? 0.006 : 0.01) : 0;
    const sp = _v.copy(camera.position).addScaledVector(sky.material.uniforms.solar.value, 3000).project(camera);
    const on = sp.z < 1 && Math.abs(sp.x) < 1.6 && Math.abs(sp.y) < 1.6;
    u.sunUv.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5); u.sunVis.value = on && v3.sun.direct ? v3.sun.direct * Math.max(0, 1 - Math.max(Math.abs(sp.x), Math.abs(sp.y)) / 1.6) * (hyper ? 1 - WX.cover.value : 1) : 0;
    u.aspect.value = camera.aspect;
  } else if (v3.sensor) {
    const u=v3.sensor.uniforms;
    const shot=sel ? curShot() : "orbit";
    const heat=shot==="tv" ? v3.sun.direct*(1-v3.sun.cover)*(1-WX.wet) : 0;
    v3.motion.uniforms.heat.value.set(heat,TIME.value);
    if (v3.visor) {
      u.aspect.value=camera.aspect;
      u.visor.value=v3.visor.texture;
      u.glassWet.value=v3.visor.update(sel,cars,shot,dt,WX.rain,WX.wet,camera.aspect);
    }
  }
  updateGantry();
  const onboard = broadcast && sel && ["cockpit","tcam"].includes(curShot()) && v3.cars.get(sel.id);
  const secondary = broadcast && (WX.wet>0.08 || onboard?.lod===0);
  if (secondary) {
    secondaryCars(true,onboard);
    secondaryCrew(true);
    v3.trees?.secondary(true);
    v3.audience?.secondary(true);
    v3.paddock?.secondary(true);
  }
  if (hyper) scene.updateMatrixWorld();
  try {
    if (onboard?.lod===0) v3.mirrors ??= finish.mirrors(BALANCED,MOBILE);
    v3.mirrors?.(renderer,scene,onboard?.lod===0 ? onboard : null,TIME.value,v3.grass?.group,v3.reflection);
    // Only the inside edge of each mirror sees our own rear wheel. Put
    // the articulated rig back before rendering the wet surface below it.
    if(onboard?.reflected?.visible) {
      onboard.reflected.visible=false;
      onboard.hi.visible=true;
    }
    if (v3.reflection) {
      camera.updateMatrixWorld();
      v3.reflection.render(renderer, scene, camera, WX.wet, v3.roads, v3.grass?.group, v3.cars, WX.drops, sel);
    }
  } finally {
    if (secondary) {
      secondaryCars(false);
      secondaryCrew(false);
      v3.trees?.secondary(false);
      v3.audience?.secondary(false);
      v3.paddock?.secondary(false);
    }
  }
  v3.temporal?.jitter(camera);
  renderMotionBlur(sel, dt);
  const trace=broadcast && TIER==="high" && v3.temporal?.enabled;
  if(trace)finish.reflectionFrame(v3.temporal);
  // Only the main lens projects contact shadows after the shutter.
  // Reflections, mirrors and distant cars keep their original quads.
  const project=v3.motion && v3.temporal?.enabled && v3.mb.enabled;
  try {
    if(project)v3.motion.projectFootprints(v3.cars,sunLight.userData.dir);
    composer.render();
  } finally {
    if(project)v3.motion.restoreFootprints();
    if(trace)finish.reflectionFrame(null);
  }
  if (v3.temporal) camera.updateProjectionMatrix();
  renderDecision(sel, cars);
  renderMarks(cars, dt);
}
requestAnimationFrame(loop);

setCam("auto");
