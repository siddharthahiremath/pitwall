// PITWALL Rally: the land around the road. The server sends the ground on a regular grid (stage.ground_grid(): the
// physics' own height at every node, NOHEIGHT under the road ribbon); this builds it into a mesh with procedural
// detail textures, carries it on out to the horizon, and scatters grass and stones. Also answers groundZ(x, y) and
// line-of-sight questions for the cameras.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

const NOHEIGHT = -32768;

// colours (linear): grass, forest floor, bare dirt, rock, the worn verge, snow; snowLine: metres above the road's mean
export const LAND = {
  forest:   { grass: [0.15, 0.21, 0.085], floor: [0.19, 0.145, 0.085], dirt: [0.25, 0.19, 0.12], rock: [0.32, 0.31, 0.29], verge: [0.29, 0.27, 0.17], snow: [0.88, 0.9, 0.94], snowLine: 1e9, tuft: [0.20, 0.28, 0.09], tufts: 1.0 },
  mountain: { grass: [0.25, 0.30, 0.12], floor: [0.22, 0.24, 0.12], dirt: [0.32, 0.28, 0.20], rock: [0.36, 0.35, 0.33], verge: [0.33, 0.31, 0.22], snow: [0.90, 0.92, 0.96], snowLine: 34, tuft: [0.30, 0.34, 0.13], tufts: 0.8 },
  snow:     { grass: [0.84, 0.87, 0.92], floor: [0.74, 0.79, 0.88], dirt: [0.62, 0.64, 0.68], rock: [0.27, 0.27, 0.29], verge: [0.90, 0.92, 0.96], snow: [0.92, 0.94, 0.98], snowLine: -1e9, tuft: [0.42, 0.36, 0.22], tufts: 0.2 },
  mud:      { grass: [0.16, 0.20, 0.075], floor: [0.17, 0.13, 0.075], dirt: [0.21, 0.155, 0.095], rock: [0.27, 0.26, 0.24], verge: [0.24, 0.21, 0.13], snow: [0.88, 0.9, 0.94], snowLine: 1e9, tuft: [0.21, 0.27, 0.08], tufts: 1.2 },
  mixed:    { grass: [0.19, 0.27, 0.095], floor: [0.24, 0.24, 0.11], dirt: [0.29, 0.23, 0.14], rock: [0.34, 0.33, 0.31], verge: [0.31, 0.29, 0.19], snow: [0.88, 0.9, 0.94], snowLine: 1e9, tuft: [0.24, 0.32, 0.10], tufts: 1.0 },
};

// ---------------------------------------------------------------- noise (value noise, deterministic)
function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) & 0xffff) / 32767.5 - 1;
}
/** how far the snow surface stands above the ground (m) for weather.snow_depth (1.0 = a full blanket, about 10 cm; every 1.0
 *  more another 10 cm, with no upper limit). A dusting or a thin patchy cover lifts nothing. The ground and the road rise by
 *  this in their vertex shaders, so cars, rocks and everything else standing on the ground sink into the snow by as much. */
export const snowHeight = (d) => 0.1 * Math.max(0, d - 0.35);

export function vn(x, y, seed = 0) {
  const ix = Math.floor(x), iy = Math.floor(y);
  let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed), b = hash2(ix + 1, iy, seed), c = hash2(ix, iy + 1, seed), d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function fbm(x, y, seed = 0, oct = 4) {
  let s = 0, a = 1, n = 0;
  for (let k = 0; k < oct; k++) { s += a * vn(x, y, seed + k * 17); n += a; x *= 2.03; y *= 2.03; a *= 0.5; }
  return s / n;
}
const sst = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// a tileable noise texture: fn(value in [-1, 1], x, y) -> [r, g, b, a] bytes
function noiseTexture(size, periods, weights, seed, fn) {
  const data = new Uint8Array(size * size * 4);
  const pv = (x, y, P, sd) => {   // periodic value noise
    const ix = Math.floor(x), iy = Math.floor(y);
    let fx = x - ix, fy = y - iy;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const m = (v) => ((v % P) + P) % P;
    const a = hash2(m(ix), m(iy), sd), b = hash2(m(ix + 1), m(iy), sd), c = hash2(m(ix), m(iy + 1), sd), d = hash2(m(ix + 1), m(iy + 1), sd);
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
  };
  let wsum = 0; for (const w of weights) wsum += w;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let v = 0;
    periods.forEach((P, k) => { v += weights[k] * pv(x / size * P, y / size * P, P, seed + k * 31); });
    const px = fn(v / wsum, x, y);
    data.set(px, (y * size + x) * 4);
  }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

let TEX = null;
function textures(renderer) {
  if (TEX) return TEX;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  let rs = 1;
  const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
  // ground detail: soft blotches + speckles (needles, pebbles), near grey around 1.0 (it multiplies the vertex colour)
  const ground = noiseTexture(512, [4, 9, 23, 61], [1, 0.6, 0.45, 0.5], 11, (v) => {
    const s = rnd() < 0.05 ? (rnd() < 0.5 ? -0.22 : 0.16) : 0;
    const l = Math.max(0, Math.min(255, (0.93 + 0.32 * v + s) * 200));
    return [l, l * (0.98 + 0.03 * v), l * (0.95 - 0.04 * v), 255];
  });
  ground.anisotropy = aniso;
  const bump = noiseTexture(256, [8, 19, 47, 97], [1, 0.8, 0.6, 0.5], 23, (v) => { const l = (0.5 + 0.5 * v) * 255; return [l, l, l, 255]; });
  bump.channel = 1;
  // road: gravel stones of a few sizes
  const road = noiseTexture(512, [16, 41, 113], [0.6, 0.5, 0.6], 37, (v) => {
    const s = rnd() < 0.18 ? (rnd() - 0.5) * 0.55 : 0;
    const l = Math.max(0, Math.min(255, (0.94 + 0.28 * v + s) * 205));
    return [l, l, l * 0.98, 255];
  });
  road.anisotropy = aniso;
  const roadBump = noiseTexture(256, [23, 61, 127], [0.6, 0.7, 0.8], 41, (v) => { const l = (0.5 + 0.5 * v) * 255; return [l, l, l, 255]; });
  roadBump.channel = 1;
  // a grass tuft (alpha)
  const c = document.createElement("canvas"); c.width = 128; c.height = 128;
  const g = c.getContext("2d");
  for (let i = 0; i < 46; i++) {
    const x = 20 + rnd() * 88, h = 50 + rnd() * 74, lean = (rnd() - 0.5) * 50, w = 2 + rnd() * 3.5;
    const l = 150 + rnd() * 105;
    g.fillStyle = `rgb(${l * 0.92 | 0},${l | 0},${l * 0.75 | 0})`;
    g.beginPath(); g.moveTo(x - w, 128); g.quadraticCurveTo(x + lean * 0.4, 128 - h * 0.6, x + lean, 128 - h); g.lineTo(x + w, 128); g.fill();
  }
  const tuft = new THREE.CanvasTexture(c);
  tuft.colorSpace = THREE.SRGBColorSpace;
  TEX = { ground, bump, road, roadBump, tuft };
  return TEX;
}

// ---------------------------------------------------------------- shader helpers (anti-tiling, macro variation)
// aTile: two samples of the same tiling texture at different scales/rotations, blended by a low-frequency noise, so the
// repeat never shows as a grid. vn2: 2-D value noise for the macro variation in the fragment shaders.
const GL_NOISE = `
uniform float uPud; uniform float uSnowD; uniform float uSnowH; uniform float uSnowX; uniform float uRain; uniform float uTime; uniform float uRun; uniform float uIce;
float dh21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vn2(vec2 x){ vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(dh21(i), dh21(i + vec2(1.0, 0.0)), f.x), mix(dh21(i + vec2(0.0, 1.0)), dh21(i + vec2(1.0, 1.0)), f.x), f.y); }
// rain rings on standing water: one expanding ring per cell, restarting out of step with its neighbours
float ripples(vec2 p){
  vec2 q = p * (2.4 + 1.6 * uRun); vec2 id = floor(q); vec2 f = fract(q) - 0.5;
  float h = dh21(id), t = fract(uTime * 0.85 + h * 7.0);
  vec2 c = (vec2(dh21(id + 1.7), dh21(id + 4.3)) - 0.5) * 0.45;
  float ring = smoothstep(0.045, 0.0, abs(length(f - c) - t * 0.5)) * (1.0 - t);
  return ring * step(h, 0.45 + 0.5 * uRain);
}
// ---- snow on the ground. d = depth lying (0..1; deeper than a full blanket only raises the surface: uSnowH, see snowHeight). First a patchy dusting (the flat, sheltered bits), then a thin cover, then a
// full soft blanket; thick (0..1) is how deep it is where it lies (relief, blue shadow, how much detail it buries).
float snowCover(vec2 p, float d, out float thick){
  float nz = 0.52 * vn2(p * 0.35 + 5.0) + 0.34 * vn2(p * 1.3 + 2.0) + 0.14 * vn2(p * 4.0);
  float c = d * 1.9 + 0.04 - 0.85 * nz;
  thick = smoothstep(0.02, 0.85, c);
  return smoothstep(0.0, 0.16, c);
}
// snow's colour: white that goes blue in the thin, shaded places, a faint grain, and glitter close up (flat quantised cells
// whose twinkle depends on the view direction)
vec3 snowAlbedo(vec2 p, float thick, float dist, vec3 vdir){
  vec3 c = vec3(0.93, 0.95, 0.98) * mix(vec3(0.8, 0.88, 1.0), vec3(1.0), 0.3 + 0.7 * thick) * (0.95 + 0.07 * vn2(p * 3.0)) * (0.97 + 0.06 * vn2(p * 0.8 + 9.0));
  vec2 cell = floor(p * 38.0);
  float h = dh21(cell), tw = fract(h * 31.0 + dot(vdir, vec3(3.1, 5.7, 2.3)) * 0.6);
  c += step(0.985, h) * step(0.62, tw) * (1.0 - smoothstep(3.0, 18.0, dist)) * 0.9;
  return c;
}
// the normal perturbed by a height field h (metres), the true slope (not per pixel)
vec3 snowBump(vec3 sp, vec3 sn, vec2 dh, float fd){
  vec3 sx = dFdx(sp), sy = dFdy(sp), r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1) * fd;
  vec3 g = sign(det) * (dh.x * r1 + dh.y * r2);
  return normalize(abs(det) * sn - g);
}
// frozen standing water: milky blue with a white frosted rim, a few cracks and trapped bubbles. amt: how much water was here (0..1)
vec3 iceAlbedo(vec2 p, float dist, float amt){
  float w = 0.5 * vn2(p * 2.1 + 3.0) + 0.5 * vn2(p * 5.0);
  float cr = 1.0 - smoothstep(0.0, 0.035, abs(vn2(p * 1.5 + 11.0 + 0.6 * vn2(p * 4.0)) - 0.5));
  float cr2 = 1.0 - smoothstep(0.0, 0.03, abs(vn2(p * 2.6 + 41.0 + 0.5 * vn2(p * 7.0)) - 0.5));
  cr = max(cr * smoothstep(0.3, 0.6, vn2(p * 0.55 + 3.0)), cr2 * smoothstep(0.5, 0.75, vn2(p * 0.7 + 8.0)));
  vec2 q = p * 11.0, id = floor(q); vec2 f = fract(q) - 0.5;
  float bub = step(0.8, dh21(id)) * smoothstep(0.17, 0.05, length(f + (vec2(dh21(id + 3.1), dh21(id + 7.7)) - 0.5) * 0.4));
  vec3 c = vec3(0.5, 0.7, 0.88) * (0.88 + 0.24 * w);
  float near = 1.0 - smoothstep(12.0, 45.0, dist);
  c = mix(c, vec3(0.96, 0.98, 1.0), cr * 0.9 * near);
  c = mix(c, vec3(0.38, 0.55, 0.78), bub * 0.5 * near);
  return mix(vec3(0.9, 0.95, 1.0), c, smoothstep(0.05, 0.5, amt));           // thin at the edge: white frost
}
vec4 aTile(sampler2D t, vec2 uv){
  vec4 a = texture2D(t, uv);
  vec4 b = texture2D(t, mat2(0.8, -0.6, 0.6, 0.8) * uv * 0.37 + vec2(0.31, 0.57));
  return mix(a, b, smoothstep(0.3, 0.7, vn2(uv * 0.23 + 4.0)));
}
// the ground's macro variation from world position: damp/dry patches and big blotches (survive the distance fade, so a high
// camera never sees a repeat), fine speckle up close; wet stages get darker with puddle patches (puddle out)
vec3 groundMacro(vec2 gw, float dist, float wet, float snow, out float puddle){
  float m1 = vn2(gw * 0.011), m2 = vn2(gw * 0.047 + 7.0), m3 = vn2(gw * 0.21 + 3.0), m4 = vn2(gw * 1.3 + 1.0), m5 = vn2(gw * 5.5 + 9.0);
  float dryk = smoothstep(0.3, 0.7, m1 * 0.6 + m2 * 0.4);
  vec3 macro = mix(vec3(0.86, 0.9, 0.93), vec3(1.08, 1.0, 0.86), dryk) * (0.8 + 0.4 * (0.5 * m1 + 0.3 * m2 + 0.2 * m3));
  macro = mix(macro, mix(vec3(0.96, 0.98, 1.02), vec3(1.0, 0.99, 0.97), dryk) * (0.93 + 0.1 * m3), snow);
  float gNear = 1.0 - smoothstep(15.0, 70.0, dist);
  macro *= 1.0 + gNear * (0.2 * (m4 - 0.5) + 0.14 * (m5 - 0.5));
  puddle = max(wet, 0.9 * uPud) * mix(0.5, 1.0, uPud) * smoothstep(0.62 - 0.2 * uPud, 0.74 - 0.2 * uPud, m2 * 0.55 + m3 * 0.45) * (1.0 - snow);
  macro *= 1.0 - 0.22 * wet * smoothstep(0.35, 0.7, m2) - 0.3 * puddle;
  return macro;
}
`;

// the track mask (snow.js): s along the road -> strip + column, lat across -> row within the strip; .r packed amount, .g depth at the last pass
const ROAD_TRK = `
vec4 trkAt(float s, float l){
  float st = floor(s * uTrkP.x), u = (s * uTrkP.x - st) * 0.99805 + 0.000977;
  float f = clamp(l * uTrkP.y + 0.5, 0.004, 0.996);
  return texture2D(uTrk, vec2(u, (st + f) * uTrkP.z));
}
vec4 trkAtL(float s, float l){                      // the same, safe inside a loop (no implicit derivatives)
  float st = floor(s * uTrkP.x), u = (s * uTrkP.x - st) * 0.99805 + 0.000977;
  float f = clamp(l * uTrkP.y + 0.5, 0.004, 0.996);
  return textureLod(uTrk, vec2(u, (st + f) * uTrkP.z), 0.0);
}
// the track height field below the snow top (m, + down): the packed groove, minus the ridge thrown up beside it
float trkField(vec2 sl, float d, float gD, float rgH){
  vec4 t = trkAtL(sl.x, sl.y);
  float fill = 1.0 - clamp((d + uSnowX - t.g * 7.96875 - 0.02) / 0.07, 0.0, 1.0);
  return smoothstep(0.0, 0.8, t.r * fill) * gD - t.a * fill * rgH;        // (a gentle wall: the texels are 25 cm long, a steep one shows them)
}
`;

// ---------------------------------------------------------------- image / model loading (shared, cached)
const BASE = new URL("./", import.meta.url);
let SOIL = null;
function loadSoil(renderer) {
  if (SOIL) return SOIL;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const ld = new THREE.TextureLoader();
  const get = (f, srgb, channel) => new Promise((res, rej) => ld.load(new URL("textures/" + f, BASE).href, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.channel = channel; res(t);
  }, undefined, rej));
  // the albedo tiles on uv (large repeat), the normal map on uv1 (small repeat): the two never line up, so the tiling hides
  SOIL = Promise.all([get("soil_albedo.jpg", true, 0), get("soil_normal.jpg", false, 1)]).then(([albedo, normal]) => ({ albedo, normal })).catch((e) => { console.warn("soil textures failed", e); return null; });
  return SOIL;
}
let GRAVEL = null;
function loadGravel(renderer) {
  if (GRAVEL) return GRAVEL;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const ld = new THREE.TextureLoader();
  const get = (f) => new Promise((res, rej) => ld.load(new URL("textures/" + f, BASE).href, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; res(t);
  }, undefined, rej));
  // albedo stays a plain (non-sRGB) multiplier around 0.8, like the procedural road texture it replaces
  GRAVEL = Promise.all([get("gravel_albedo.jpg"), get("gravel_normal.jpg")]).then(([albedo, normal]) => ({ albedo, normal })).catch((e) => { console.warn("gravel textures failed", e); return null; });
  return GRAVEL;
}
let GRASS = null;
function loadGrass(renderer) {
  if (GRASS) return GRASS;
  const aniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  GRASS = new Promise((res, rej) => {
    new GLTFLoader().load(new URL("models/grass.glb", BASE).href, (g) => {
      const geos = {};
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const key = o.name.includes("Small") ? "small" : "dense";
        const geo = o.geometry.clone();
        // light like the ground: normals mostly up (a clump has no real surface to shade)
        const n = geo.attributes.normal;
        for (let i = 0; i < n.count; i++) {
          const x = n.getX(i) * 0.3, y = n.getY(i) * 0.3, z = n.getZ(i) * 0.3 + 1, l = Math.hypot(x, y, z);
          n.setXYZ(i, x / l, y / l, z / l);
        }
        geo.computeBoundingSphere(); geo.computeBoundingBox();
        geos[key] = geo;
      });
      if (!geos.dense || !geos.small) return rej(new Error("grass.glb lacks Grass_Dense / Grass_Small"));
      new THREE.TextureLoader().load(new URL("textures/grass_clumps.png", BASE).href, (t) => {
        t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = aniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
        res({ geos, map: t });
      }, undefined, rej);
    }, undefined, rej);
  });
  return GRASS;
}

// ---------------------------------------------------------------- the land
export class Land {
  constructor(renderer, group) {
    this.renderer = renderer;
    this.group = group;
    this.tex = textures(renderer);
  }

  /** v: the stage viewer; road: { dist(x, y) -> metres to the centreline } */
  build(v, road) {
    const G = v.ground, theme = LAND[v.theme] || LAND.forest;
    this.v = v; this.road = road; this.pal = theme;
    this.meanZ = v.z.reduce((a, b) => a + b, 0) / v.z.length;
    this.relief = v.relief || 14;
    this.seed = (v.seed || 1) & 0xffff;
    const raw = atob(G.h), nx = G.nx, ny = G.ny;
    const H = new Float32Array(nx * ny), ok = new Uint8Array(nx * ny);
    for (let i = 0; i < nx * ny; i++) {
      const q = (raw.charCodeAt(2 * i) | (raw.charCodeAt(2 * i + 1) << 8)) << 16 >> 16;
      ok[i] = q !== NOHEIGHT ? 1 : 0;
      H[i] = q / 50;
    }
    Object.assign(this, { x0: G.x0, y0: G.y0, cell: G.cell, nx, ny, H, ok });
    this.x1 = G.x0 + G.cell * (nx - 1); this.y1 = G.y0 + G.cell * (ny - 1);
    this.buildGround();
    this.buildHorizon();
    this.buildGrass(v);
    this.buildDropMarkers(v);
  }

  // low marker posts along the edge of a drop (the road's cliffs: v.drop_l / v.drop_r = metres of fall past the left / right
  // edge): a white post with a red cap every 14 m, not a barrier. Instanced: one draw call.
  buildDropMarkers(v) {
    const dl = v.drop_l, dr = v.drop_r;
    if (!dl || !dr || !(v.drops || []).length) return;
    const n = v.n, ds = v.ds, spots = [];
    let acc = 0;
    for (let i = 0; i < n; i++) {
      acc += ds;
      if (acc < 14) continue;
      const j = (i + 1) % n, tx = v.x[j] - v.x[i], ty = v.y[j] - v.y[i], tl = Math.hypot(tx, ty) || 1;
      let placed = false;
      for (const side of [1, -1]) {
        const d = side > 0 ? dl[i] : dr[i];
        if (d < 8) continue;
        const o = v.hw[i] + 0.9;
        spots.push([v.x[i] - (ty / tl) * side * o, v.y[i] + (tx / tl) * side * o, v.z[i] - 0.025 * v.hw[i] - 0.1, Math.atan2(ty, tx)]);
        placed = true;
      }
      if (placed) acc = 0;
    }
    if (!spots.length) return;
    const post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.14, 0.95), new THREE.MeshStandardMaterial({ color: 0xe9e6dc, roughness: 0.8 }), spots.length);
    const cap = new THREE.InstancedMesh(new THREE.BoxGeometry(0.15, 0.15, 0.18), new THREE.MeshStandardMaterial({ color: 0xc0201a, roughness: 0.6, emissive: 0x300505 }), spots.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 0, 1), pz = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
    spots.forEach((p, k) => {
      q.setFromAxisAngle(up, p[3]);
      m.compose(pz.set(p[0], p[1], p[2] + 0.45), q, one); post.setMatrixAt(k, m);
      m.compose(pz.set(p[0], p[1], p[2] + 0.82), q, one); cap.setMatrixAt(k, m);
    });
    post.castShadow = cap.castShadow = true;
    this.group.add(post, cap);
  }

  // ground height at a point: the grid (bilinear) inside it, the horizon land outside; null on the road itself
  groundZ(x, y) {
    if (x >= this.x0 && x <= this.x1 && y >= this.y0 && y <= this.y1) return this.gridZ(x, y);
    return this.farZ(x, y);
  }
  gridZ(x, y) {
    const fx = Math.min(this.nx - 1.0001, Math.max(0, (x - this.x0) / this.cell)), fy = Math.min(this.ny - 1.0001, Math.max(0, (y - this.y0) / this.cell));
    const ix = fx | 0, iy = fy | 0, u = fx - ix, w = fy - iy, k = iy * this.nx + ix, n = this.nx;
    const ks = [k, k + 1, k + n, k + n + 1], ws = [(1 - u) * (1 - w), u * (1 - w), (1 - u) * w, u * w];
    let s = 0, sw = 0;
    for (let j = 0; j < 4; j++) if (this.ok[ks[j]]) { s += this.H[ks[j]] * ws[j]; sw += ws[j]; }
    return sw > 0.05 ? s / sw : null;
  }
  // beyond the grid: the grid's edge carried on, with hills (and on mountain stages, peaks) rising with the distance
  farZ(x, y) {
    const cx = Math.min(this.x1, Math.max(this.x0, x)), cy = Math.min(this.y1, Math.max(this.y0, y));
    const out = Math.hypot(x - cx, y - cy);
    const base = this.gridZ(cx, cy) ?? this.meanZ;
    const R = this.relief, sd = this.seed;
    let z = base + sst(0, 450, out) * (R * 1.1 * fbm(x * 0.0021, y * 0.0021, sd + 5, 5) + R * 0.9);
    if (this.v.theme === "mountain") { const r = 1 - Math.abs(vn(x * 0.0016 + 4.1, y * 0.0016 - 2.3, sd + 9)); z += sst(100, 900, out) * R * 4.5 * r * r; }
    return z;
  }

  color(x, y, z, nz, e) {
    const p = this.pal, sd = this.seed;
    const n1 = fbm(x * 0.018, y * 0.018, sd + 1, 3), n2 = vn(x * 0.11, y * 0.11, sd + 2), n3 = vn(x * 0.004, y * 0.004, sd + 3);
    const gr = p.snowLine < -1e8 ? p.grass : mix3(p.grass, p.verge, 0.4);     // dry, olive-ish rather than lush
    let c = mix3(gr, p.floor, sst(-0.35, 0.35, n1 + 0.25 * n3));
    if (p.snowLine > -1e8) c = mix3(c, p.dirt, 0.2);
    c = mix3(c, p.dirt, sst(0.45, 0.85, n2) * 0.45);
    if (e < 9) c = mix3(c, p.verge, (1 - e / 9) * 0.55);
    c = mix3(c, p.rock, sst(0.80, 0.62, nz + 0.05 * n2));      // steep: bare rock
    if (p.snowLine < 1e8) c = mix3(c, p.snow, sst(0.6, 0.8, nz) * sst(this.meanZ + p.snowLine - 8, this.meanZ + p.snowLine + 12, z + 10 * n1));
    const j = 0.92 + 0.16 * n2;
    return [c[0] * j, c[1] * j, c[2] * j];
  }

  fxU() { return (this._fx = this._fx || { uWet: { value: 0.1 }, uWx: { value: 0 }, uSkyC: { value: new THREE.Color(0.55, 0.62, 0.7) }, uSnow: { value: 0 }, uPud: { value: 0 }, uSnowD: { value: 0 }, uSnowH: { value: 0 }, uSnowX: { value: 0 }, uIce: { value: 0 }, uTrk: { value: null }, uTrkP: { value: new THREE.Vector4(1, 1, 1, 1) }, uTrkOn: { value: 0 }, uRain: { value: 0 }, uRun: { value: 0 }, uTime: { value: 0 }, uSoil: { value: this.tex.ground }, uSoilMix: { value: 0 } }); }

  // the ground material: per theme. It starts on the procedural detail textures and swaps to the soil photos once they load
  // (the soil albedo is normalised to a mean of ~0.5 linear, so the vertex colours keep their average look; snow takes the
  // normal map only, a dark wet-soil albedo under snow just looks dirty). A shader patch hides the tiling (two scales of
  // the soil, a rotated second normal sample), adds macro variation from world position (damp/dry patches, big blotches
  // that survive the distance fade, so a high camera never sees a repeat) and, on mud stages, wet dark patches with puddle gloss.
  material(far = false) {
    // far: the horizon mesh's own copy (it takes no shadows; sharing one material between a mesh that does and one that
    // does not makes three.js look the program up again on every switch, every frame)
    const th = this.v?.theme === "snow" ? "snow" : "land", key = th + (far ? "-far" : "");
    this._mats = this._mats || {};
    const fx = this.fxU();
    this._baseWet = this.v?.theme === "mud" ? 1 : this.v?.theme === "forest" ? 0.25 : 0.1;
    fx.uWet.value = Math.max(this._baseWet, fx.uWx.value);
    fx.uSnow.value = this.v?.theme === "snow" ? 1 : 0;
    fx.uSoilMix.value = this._soilOK && fx.uSnow.value < 0.5 ? 1 : 0;
    if (!this._mats[key]) {
      const snow = th === "snow";
      const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97, metalness: 0, map: this.tex.ground, bumpMap: this.tex.bump, bumpScale: 1.6 });
      this._mats[key] = m;
      m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, this.fxU()); sh.uniforms.uSnow = { value: snow ? 1 : 0 };
        sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWP; varying float vUp; uniform float uSnowH;")
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nvWP = position; vUp = normal.z; transformed.z += uSnowH;");
        sh.fragmentShader = sh.fragmentShader
          .replace("#include <common>", "#include <common>\nvarying vec3 vWP; varying float vUp; uniform float uWet; uniform float uWx; uniform vec3 uSkyC; uniform float uSnow;\n" + GL_NOISE)
          .replace("#include <map_fragment>", `
            float gDist = length(vViewPosition);
            float gFar = smoothstep(35.0, 150.0, gDist);
            #ifdef USE_MAP
              ${snow ? "diffuseColor *= texture2D(map, vMapUv);" : `vec4 t1 = texture2D(map, vMapUv);
              vec4 t2 = texture2D(map, vMapUv * 0.237 + vec2(0.31, 0.67));
              vec4 t3 = texture2D(map, mat2(0.8, -0.6, 0.6, 0.8) * vMapUv * 0.091 + vec2(0.77, 0.12));
              vec4 sampledDiffuseColor = mix(mix(t1, t2, 0.45), t3, 0.25);
              sampledDiffuseColor = mix(sampledDiffuseColor, vec4(0.5, 0.5, 0.5, 1.0), gFar * 0.85);
              diffuseColor *= sampledDiffuseColor;`}
            #endif
            float puddle;
            vec3 macro = groundMacro(vWP.xy, gDist, uWet, uSnow, puddle);
            diffuseColor.rgb *= macro * (1.0 - 0.3 * uWx * (1.0 - uSnow));
            float wetSheen = (uWx * 0.25 + 0.75 * puddle) * (1.0 - uSnow);`)
          .replace("#include <color_fragment>", `#include <color_fragment>
          float gD = ${snow ? "0.55 + 0.45 * uSnowD" : "uSnowD"};
          float gTh; float gSn = snowCover(vWP.xy, gD, gTh) * smoothstep(0.5, 0.85, vUp);
          vec3 gVd = normalize(vViewPosition);
          float gIce = puddle * uIce;                                    // standing water that has frozen
          puddle *= 1.0 - uIce; wetSheen = max(0.0, wetSheen - 0.75 * gIce);
          diffuseColor.rgb = mix(diffuseColor.rgb, iceAlbedo(vWP.xy, gDist, gIce / max(uIce, 0.01)), gIce * 0.95);
          float gIceV = gIce * (1.0 - gSn);
          diffuseColor.rgb = mix(diffuseColor.rgb, snowAlbedo(vWP.xy, gTh, gDist, gVd), gSn * 0.95);
          puddle *= 1.0 - gSn; wetSheen *= 1.0 - gSn;
          float gH = (gSn * (0.025 + 0.16 * gD) + gSn * gD * ((vn2(vWP.xy * 0.45 + 1.0) - 0.5) * 0.14 + (vn2(vWP.xy * 1.7 + 4.0) - 0.5) * 0.04)) * (1.0 - smoothstep(25.0, 80.0, gDist));      // the snow's own relief: soft rims where the cover ends
          float gRip = ripples(vWP.xy) * uRain * max(puddle, 0.6 * uRun * smoothstep(0.5, 0.85, vUp)); diffuseColor.rgb += 0.1 * gRip;`)
          .replace("texture2D( normalMap, vNormalMapUv )", "aTile(normalMap, vNormalMapUv)")
          // (the include is expanded by hand: a replace on the text inside a chunk finds nothing before three resolves the include)
          .replace("#include <normal_fragment_maps>", "if (max(gSn * smoothstep(0.0, 0.45, gD), gIceV) < 0.5) {\n" + THREE.ShaderChunk.normal_fragment_maps.split("mapN.xy *= normalScale;").join("mapN.xy *= normalScale * (1.0 - 0.85 * gIceV);") + "\n}\nnormal = snowBump(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)), faceDirection);")
          .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.2, puddle * 0.85); roughnessFactor *= 1.0 - 0.4 * wetSheen; roughnessFactor = mix(roughnessFactor, 0.36, gIceV); roughnessFactor = mix(roughnessFactor, 0.9, gSn); roughnessFactor = clamp(roughnessFactor + 0.5 * gRip, 0.06, 1.0);")
          .replace("#include <opaque_fragment>", "outgoingLight += uSkyC * (wetSheen * 0.18 + puddle * 0.22 * uPud + gIceV * 0.2) * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);\n#include <opaque_fragment>");
      };
      m.customProgramCacheKey = () => "ground-" + th;
      loadSoil(this.renderer).then((s) => {
        if (!s) return;
        m.map = snow ? null : s.albedo;
        if (!snow) { this._soilOK = true; this.fxU().uSoil.value = s.albedo; this.fxU().uSoilMix.value = this.v?.theme === "snow" ? 0 : 1; }
        m.color.setScalar(snow ? 1 : 2.0);
        m.bumpMap = null;
        m.normalMap = s.normal;
        m.normalScale.set(snow ? 0.4 : 0.35, snow ? 0.4 : 0.35);
        m.needsUpdate = true;
      });
    }
    return this._mats[key];
  }

  // the road ribbon's material (world.js builds the geometry with a `rut` attribute: lateral metres, half-width, surface class
  // 0 tarmac / 1 gravel / 2 dirt / 3 mud / 4 snow). Gravel photo-ish albedo + normal, anti-tiled; two wheel ruts that come and
  // go along the road (darker, packed, with a ridge between and berms outside; wet and glossy on mud, slush-grey in snow),
  // loose gravel piled at the edges, detail fading into the verge and out with distance.
  roadMaterial() {
    if (this._road) return this._road;
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.93, metalness: 0, map: this.tex.road, bumpMap: this.tex.roadBump, bumpScale: 1.2,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute vec3 rut; varying vec3 vRut; varying vec3 vWP; uniform float uSnowH;")
        .replace("#include <begin_vertex>", "#include <begin_vertex>\nvRut = rut; vWP = position; transformed.z += uSnowH;");
      Object.assign(sh.uniforms, this.fxU());
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\nvarying vec3 vRut; varying vec3 vWP; uniform float uWet; uniform float uWx; uniform vec3 uSkyC; uniform float uSnow; uniform sampler2D uSoil; uniform float uSoilMix; uniform sampler2D uTrk; uniform vec4 uTrkP; uniform float uTrkOn;\n" + GL_NOISE + ROAD_TRK)
        .replace("#include <map_fragment>", `
          float rKind = floor(vRut.z + 0.5), rL = vRut.x, rHW = max(vRut.y, 0.5);
          float rE = abs(rL) - rHW, rS = vMapUv.y * 3.2;
          float rDist = length(vViewPosition);
          float rScale = rKind < 0.5 ? 6.0 : 1.7;
          float rDet = rKind > 3.5 ? 0.16 : 1.0;                 // snow: compact and smooth, not stony
          float rFade = (1.0 - smoothstep(0.3, 3.5, rE) * 0.85) * (1.0 - smoothstep(40.0, 170.0, rDist));
          float rutM = 0.0, rutH = 0.0, pud = 0.0;
          #ifdef USE_MAP
            vec4 tx = aTile(map, vMapUv * rScale);
            float rNeutral = mix(0.78, 1.0, smoothstep(0.0, 3.5, rE));      // the shoulders meet the soil, whose mean is brighter
            vec3 tcol = mix(vec3(rNeutral), tx.rgb, (rKind < 0.5 ? 0.3 : 1.0) * rFade * rDet);
            if (rKind > 0.5) {
              float edgeW = smoothstep(-1.4, -0.3, rE) * (1.0 - smoothstep(0.1, 1.4, rE));      // loose gravel swept to the edges
              vec3 big = aTile(map, vMapUv * 0.8).rgb;
              tcol = mix(tcol, big * 1.12, edgeW * 0.55 * rFade * rDet);
              if (rE < 0.0) {
                float aL = abs(rL), side = rL > 0.0 ? 3.0 : 7.0;
                float wob = (vn2(vec2(rS * 0.11, side)) - 0.5) * 0.4 * (rL > 0.0 ? 1.0 : -1.0);
                float brk = 0.3 + 0.7 * smoothstep(0.25, 0.6, vn2(vec2(rS * 0.04, side + 1.0)));       // ruts come and go
                float lane = aL - 0.95 - wob;
                float rut = exp(-lane * lane / 0.07) * brk;
                float ridge = exp(-aL * aL / 0.12) * 0.5 + exp(-pow((aL - 1.6) / 0.28, 2.0)) * 0.45;   // centre ridge, outer berm
                float k = rKind < 1.5 ? 0.55 : rKind < 2.5 ? 0.8 : 1.0;
                rutM = rut * k;
                float deep = rKind > 2.5 && rKind < 3.5 ? 0.07 : 0.04;
                rutH = (-rut * deep * k + ridge * 0.02) * (1.0 - smoothstep(30.0, 90.0, rDist));
                if (rKind > 2.5 && rKind < 3.5) pud = smoothstep(0.52, 0.66, vn2(vec2(rS * 0.35, aL * 2.5 + 4.0))) * rut;
                vec3 rutCol = rKind > 3.5 ? vec3(0.74, 0.72, 0.7) : rKind > 2.5 ? vec3(0.5, 0.47, 0.44) : vec3(0.62, 0.6, 0.57);
                tcol = mix(tcol, tcol * rutCol, rutM);
                tcol *= 1.0 + 0.07 * ridge;
                tcol *= 1.0 - 0.35 * pud;
              }
            }
            float rMac = 0.88 + 0.24 * vn2(vec2(rS * 0.06, rL * 0.5 + 2.0));
            float rPud; vec3 rMacro = groundMacro(vWP.xy, rDist, uWet, uSnow, rPud);
            float rW = smoothstep(0.4, 4.0, rE);
            vec2 sUv = vWP.xy / 5.0;
            vec4 sl = mix(mix(texture2D(uSoil, sUv), texture2D(uSoil, sUv * 0.237 + vec2(0.31, 0.67)), 0.45), texture2D(uSoil, mat2(0.8, -0.6, 0.6, 0.8) * sUv * 0.091 + vec2(0.77, 0.12)), 0.25);
            sl = mix(sl, vec4(0.5), smoothstep(35.0, 150.0, rDist) * 0.85);
            tcol = mix(tcol, sl.rgb * 2.0, rW * uSoilMix * 0.9);
            tcol *= mix(vec3(1.0), rMacro, rW);
            diffuseColor *= vec4(tcol * rMac, 1.0);
          #endif
          // weather: a wet road is darker (tarmac most), with puddles in the ruts and in flat patches
          float wxK = rKind < 0.5 ? 0.5 : 0.32;
          diffuseColor.rgb *= 1.0 - wxK * uWx * (rKind > 3.5 ? 0.3 : 1.0);
          float wxW = max(uWx, 0.8 * uPud);
          float wxPud = wxW * mix(0.4, 1.0, uPud) * (1.0 - step(3.5, rKind)) * smoothstep(0.58 - 0.22 * uPud, 0.7 - 0.22 * uPud, vn2(vWP.xy * 0.33 + 11.0)) * (1.0 - smoothstep(60.0, 140.0, rDist));
          wxPud = max(wxPud, wxW * rutM * smoothstep(0.52 - 0.25 * uPud, 0.66 - 0.25 * uPud, vn2(vec2(rS * 0.35, abs(rL) * 2.5 + 9.0))) * (1.0 - step(3.5, rKind)));
          float wetSheen = (uWx * 0.35 + 0.65 * wxPud) * (1.0 - 0.7 * step(3.5, rKind));
          diffuseColor.rgb *= 1.0 - 0.25 * wxPud;`)
        .replace("#include <color_fragment>", `#include <color_fragment>
          float trk = exp(-pow(abs(rL) - 0.95, 2.0) / 0.08) * (0.3 + 0.7 * smoothstep(0.25, 0.6, vn2(vec2(rS * 0.04, rL > 0.0 ? 3.0 : 7.0)))) * (1.0 - smoothstep(-0.2, 0.2, rE));
          float rSnowK = step(3.5, rKind);                                // the snow stages' own road surface
          float trkM = max(rutM, trk) * (1.0 - rSnowK);
          float rD = rSnowK > 0.5 ? 0.55 + 0.45 * uSnowD : uSnowD;
          float rTh; float rSn = max(snowCover(vWP.xy, rD, rTh), rSnowK);
          if (rSnowK > 0.5) rTh = max(rTh, 0.5 + 0.5 * uSnowD);
          // the road's worn wheel lines hold a little less snow in the very first dusting, no more than that: snow settles
          // everywhere, and it is the cars' own tracks (below) that wear it away
          rSn *= 1.0 - 0.3 * trkM * (1.0 - smoothstep(0.1, 0.4, rD)) * (1.0 - rSnowK);
          // tyre tracks (snow.js): packed groove + ridges either side; fresh snowfall since the wheel passed fills them
          float tkV = 0.0, tkRg = 0.0, tkHit = 0.0, tkGD = 0.0;
          // genuine depth: the view ray is marched down through the track height field (parallax occlusion), so a groove is a
          // real trench in the snow: its near wall hides part of its floor, the far wall shows, and it holds still as the camera
          // moves. pM maps a world xy offset to road (s, lat), from the screen-space derivatives (no tangent attribute needed).
          vec2 pdx = dFdx(vWP.xy), pdy = dFdy(vWP.xy);
          float pdet = pdx.x * pdy.y - pdx.y * pdy.x;
          mat2 pM = mat2(vec2(dFdx(rS), dFdx(rL)), vec2(dFdy(rS), dFdy(rL))) * mat2(pdy.y, -pdx.y, -pdy.x, pdx.x) / (abs(pdet) > 1e-12 ? pdet : 1e-12);
          vec2 tkSL = vec2(rS, rL);
          if (uTrkOn > 0.5) {
            tkGD = rSn * (0.07 * min(rD, 1.0) + uSnowH) * (1.0 - smoothstep(22.0, 40.0, rDist)) * (1.0 - rSnowK * 0.5);    // how deep a packed groove goes (m)
            float rgH = rSn * (0.02 * rD + 0.3 * min(uSnowH, 0.3)) * smoothstep(0.3, 0.8, rD);                                   // how high its ridge stands
            if (tkGD > 0.005 && abs(pdet) > 1e-12) {
              vec3 pV = normalize(cameraPosition - vec3(vWP.xy, vWP.z + uSnowH));
              vec2 pStep = pM * (-pV.xy / max(pV.z, 0.18));       // (s, lat) per metre down the ray
              // fewer, longer steps looking straight down; more at a low angle (where a trench hides most of itself)
              float nSt = floor(mix(18.0, 6.0, clamp(pV.z * 1.4, 0.0, 1.0)));
              float span = tkGD + rgH, dz = span / nSt, z = -rgH, zPrev = z;
              bool hit = false;
              for (int i = 0; i < 18; i++) {                      // step down until the ray is under the field
                if (float(i) >= nSt) break;
                zPrev = z; z += dz;
                if (trkField(tkSL + pStep * z, rD, tkGD, rgH) <= z) { hit = true; break; }
              }
              if (hit) {
                for (int i = 0; i < 5; i++) {                     // then home in on the crossing (no terracing between the steps)
                  float zm = 0.5 * (zPrev + z);
                  if (trkField(tkSL + pStep * zm, rD, tkGD, rgH) <= zm) z = zm; else zPrev = zm;
                }
              }
              z = min(z, tkGD);
              tkSL += pStep * z;
              tkHit = max(z, 0.0);
            }
            vec4 tk0 = trkAt(tkSL.x, tkSL.y);
            float tkFill = 1.0 - clamp((rD + uSnowX - tk0.g * 7.96875 - 0.02) / 0.07, 0.0, 1.0);        // fresh snow settles in the tracks too: under 1 cm of it and a track is gone
            tkV = tk0.r * tkFill * (1.0 - smoothstep(60.0, 130.0, rDist));
            tkRg = tk0.a * tkFill * smoothstep(0.3, 0.8, rD) * (1.0 - smoothstep(30.0, 80.0, rDist));
          }
          float tkS = smoothstep(0.04, 0.5, tkV), tkDeep = tkS * smoothstep(0.05, 0.5, rD);
          rSn *= 1.0 - tkV * (1.0 - smoothstep(0.3, 0.9, rD)) * (1.0 - rSnowK);
          float rIce = wxPud * uIce * (1.0 - rSnowK);                    // standing water that has frozen
          wxPud *= 1.0 - uIce; wetSheen *= 1.0 - 0.8 * uIce;
          diffuseColor.rgb = mix(diffuseColor.rgb, iceAlbedo(vWP.xy, rDist, rIce / max(uIce, 0.01)), rIce * 0.95);
          float rIceV = rIce * (1.0 - rSn);
          vec3 rSnC = snowAlbedo(vWP.xy, rTh, rDist, normalize(vViewPosition));
          rSnC = mix(rSnC, vec3(0.62, 0.71, 0.86) * (0.9 + 0.1 * vn2(vec2(tkSL.x * 2.0, tkSL.y * 8.0))), tkDeep * 0.75);          // packed snow: darker, bluer
          rSnC *= 1.0 - 0.28 * smoothstep(0.0, 1.0, tkHit / max(tkGD, 1e-4)) * smoothstep(0.02, 0.12, tkGD);        // the bottom of a deep trench gets less sky
          diffuseColor.rgb = mix(diffuseColor.rgb, rSnC, rSn * 0.95);
          diffuseColor.rgb *= 1.0 - 0.25 * tkV * (1.0 - rSn);                      // thin snow: the groove shows the dark ground
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.7, 0.72, 0.76), trkM * rSn * 0.4 * rSnowK);
          wxPud *= 1.0 - rSn; wetSheen *= 1.0 - 0.6 * rSn;
          float rDeep = min(uSnowH, 0.6);                              // deep snow: the grooves cut deeper, the ridges stand higher
          float rSnH = (rSn * (0.025 + 0.15 * rD) - tkS * rSn * (0.02 + 0.14 * rD + 0.8 * rDeep) + tkRg * (0.09 * rD + 0.3 * rDeep)) * (1.0 - smoothstep(30.0, 90.0, rDist));
          rSnH += rSn * rD * ((vn2(vWP.xy * 0.45 + 1.0) - 0.5) * 0.14 + (vn2(vWP.xy * 1.7 + 4.0) - 0.5) * 0.04) * (1.0 - smoothstep(30.0, 90.0, rDist));     // soft drifts
          rutH = rutH * (1.0 - 0.9 * rSn * smoothstep(0.1, 0.6, rD));       // a blanket buries the old ruts
          wxPud = max(wxPud, 0.5 * uRun * (1.0 - rSnowK) * (1.0 - rSn)); wxPud = max(wxPud, uRun * rutM * 0.9 * (1.0 - rSn));
          float rRip = ripples(vWP.xy) * uRain * max(wxPud, 0.6 * uRun) + uRun * wxPud * smoothstep(0.5, 0.8, vn2(vec2(rL * 4.0, rS * 0.5 - uTime * 2.4 + 5.0))) * 0.6; diffuseColor.rgb += 0.1 * rRip;`)
        .replace("texture2D( normalMap, vNormalMapUv )", "aTile(normalMap, vNormalMapUv * rScale)")
        .replace("#include <normal_fragment_maps>", "if (max(rSn * smoothstep(0.0, 0.45, rD), rIceV) < 0.5) {\n" + THREE.ShaderChunk.normal_fragment_maps.split("mapN.xy *= normalScale;").join("mapN.xy *= normalScale * (1.0 - 0.85 * rIceV);") + `
}
          // (a snow blanket buries the gravel's normal map and bump: not sampled at all there)
          normal = perturbNormalArb(-vViewPosition, normal, vec2(dFdx(rutH), dFdy(rutH)), faceDirection);
          normal = snowBump(-vViewPosition, normal, clamp(vec2(dFdx(rSnH), dFdy(rSnH)), -0.04, 0.04), faceDirection);     // (clamped: a trench's rim is a step from one pixel to the next)`)
        .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor - 0.3 * rutM * step(2.5, rKind) * step(rKind, 3.5) - 0.7 * pud, 0.12, 1.0); roughnessFactor = clamp(roughnessFactor * (1.0 - 0.45 * wetSheen) - 0.5 * wxPud + 0.5 * rRip, 0.06, 1.0); roughnessFactor = mix(roughnessFactor, 0.36, rIceV); roughnessFactor = mix(roughnessFactor, 0.85, rSn * (1.0 - 0.5 * trkM) * (1.0 - 0.35 * tkDeep));")
        .replace("#include <opaque_fragment>", "outgoingLight += uSkyC * (wetSheen * 0.3 + wxPud * 0.16 * uPud + rIceV * 0.2) * pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 3.0);\n#include <opaque_fragment>");
    };
    m.customProgramCacheKey = () => "road-ruts";
    this._road = m;
    loadGravel(this.renderer).then((g) => {
      if (!g) return;
      m.map = g.albedo; m.normalMap = g.normal; m.normalScale.set(0.5, 0.5);
      m.bumpScale = 0.25;
      m.needsUpdate = true;
    });
    return m;
  }

  /** weather (rally/weather.py): wetness 0..1 darkens and glosses the ground and road; sky colour is what puddles reflect */
  setWeather(w, skyCol) {
    const fx = this.fxU();
    fx.uWx.value = w.wetness || 0;
    fx.uRain.value = w.rain || 0;
    fx.uRun.value = Math.max(0, Math.min(1, ((w.rain || 0) - 0.9) / 0.1)) * Math.min(1, (w.wetness || 0) * 1.2);     // water running over the ground in a downpour
    const sd = Math.max(0, w.snow_depth || 0);
    fx.uSnowD.value = Math.min(1, sd);                 // how covered the ground is: a full blanket at 1
    fx.uSnowX.value = Math.max(0, sd - 1);             // ... and the depth on top of that, which has no limit
    fx.uSnowH.value = snowHeight(sd);                  // how far the snow surface stands above the ground (m)
    fx.uIce.value = Math.max(0, Math.min(1, w.ice || 0));
    fx.uPud.value = Math.max(w.puddles || 0, this.v?.theme === "mud" ? 0.35 : 0) * (1 - fx.uSnowD.value);
    fx.uWet.value = Math.max(this._baseWet ?? 0.1, fx.uWx.value);
    if (skyCol) fx.uSkyC.value.copy(skyCol);
  }

  buildGround() {
    const { nx, ny, H, ok, x0, y0, cell } = this;
    const N = nx * ny;
    const pos = new Float32Array(N * 3), uv = new Float32Array(N * 2), uv1 = new Float32Array(N * 2);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const k = iy * nx + ix, x = x0 + ix * cell, y = y0 + iy * cell;
      pos[3 * k] = x; pos[3 * k + 1] = y; pos[3 * k + 2] = ok[k] ? H[k] : (this.gridZ(x, y) ?? this.meanZ) - 0.5;
      uv[2 * k] = x / 5; uv[2 * k + 1] = y / 5; uv1[2 * k] = x / 2.7; uv1[2 * k + 1] = y / 2.7;
    }
    const idx = [];
    for (let iy = 0; iy < ny - 1; iy++) for (let ix = 0; ix < nx - 1; ix++) {
      const a = iy * nx + ix, b = a + 1, c = a + nx, d = c + 1;
      if (ok[a] && ok[b] && ok[d]) idx.push(a, b, d);
      if (ok[a] && ok[d] && ok[c]) idx.push(a, d, c);
    }
    // a skirt round the edge, so the horizon land never shows a crack against it
    const edge = [];
    for (let ix = 0; ix < nx; ix++) edge.push(ix);
    for (let iy = 1; iy < ny; iy++) edge.push(iy * nx + nx - 1);
    for (let ix = nx - 2; ix >= 0; ix--) edge.push((ny - 1) * nx + ix);
    for (let iy = ny - 2; iy >= 0; iy--) edge.push(iy * nx);
    const sk = new Float32Array(edge.length * 3), base = N;
    edge.forEach((k, j) => { sk[3 * j] = pos[3 * k]; sk[3 * j + 1] = pos[3 * k + 1]; sk[3 * j + 2] = pos[3 * k + 2] - 8; });
    for (let j = 0; j < edge.length; j++) {
      const a = edge[j], b = edge[(j + 1) % edge.length], c = base + j, d = base + (j + 1) % edge.length;
      idx.push(a, c, b, b, c, d);
    }
    const all = new Float32Array((N + edge.length) * 3); all.set(pos); all.set(sk, N * 3);
    const uvA = new Float32Array((N + edge.length) * 2); uvA.set(uv);
    const uvB = new Float32Array((N + edge.length) * 2); uvB.set(uv1);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(all, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uvA, 2));
    geo.setAttribute("uv1", new THREE.BufferAttribute(uvB, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array, col = new Float32Array((N + edge.length) * 3);
    for (let k = 0; k < N + edge.length; k++) {
      const x = all[3 * k], y = all[3 * k + 1], z = all[3 * k + 2];
      const e = k < N && ok[k] ? Math.max(0, this.road.dist(x, y, 60) - 3.5) : 60;
      const c = this.color(x, y, z, nrm[3 * k + 2], e);
      const nzk = nrm[3 * k + 2];
      if (nzk < 0.62) {
        // a cliff or a steep rock face: the flat (x, y) texture coordinates would smear down it, so use distance along the
        // contour and height instead, and band the rock in strata
        const st = sst(0.62, 0.38, nzk);
        const along = Math.abs(nrm[3 * k]) > Math.abs(nrm[3 * k + 1]) ? y : x;      // the horizontal axis the face runs along (no per-vertex flips)
        for (const [arr, sc] of [[uvA, 5], [uvB, 2.7]]) {
          arr[2 * k] += (along / sc - arr[2 * k]) * st; arr[2 * k + 1] += (z / sc - arr[2 * k + 1]) * st;
        }
        const band = 0.86 + 0.14 * Math.sin(z * 2.1 + 3 * vn(x * 0.05, y * 0.05, this.seed + 7)) + 0.06 * vn(x * 0.4, z * 0.7, this.seed + 8);
        const rk = this.pal.rock, dk = 0.82 - 0.2 * st;
        for (let a = 0; a < 3; a++) c[a] += (rk[a] * band * dk - c[a]) * st;
      }
      col[3 * k] = c[0]; col[3 * k + 1] = c[1]; col[3 * k + 2] = c[2];
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, this.material());
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.ground = mesh;
  }

  buildHorizon() {
    const C = 45, R = 1900;
    const X0 = this.x0 - R, Y0 = this.y0 - R, nx = Math.ceil((this.x1 - this.x0 + 2 * R) / C) + 1, ny = Math.ceil((this.y1 - this.y0 + 2 * R) / C) + 1;
    const pos = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2), uv1 = new Float32Array(nx * ny * 2);
    const inside = new Uint8Array(nx * ny);
    for (let iy = 0; iy < ny; iy++) for (let ix = 0; ix < nx; ix++) {
      const k = iy * nx + ix, x = X0 + ix * C, y = Y0 + iy * C;
      const inn = x > this.x0 + 1 && x < this.x1 - 1 && y > this.y0 + 1 && y < this.y1 - 1;
      inside[k] = inn ? 1 : 0;
      pos[3 * k] = x; pos[3 * k + 1] = y;
      pos[3 * k + 2] = inn ? (this.gridZ(x, y) ?? this.meanZ) - 4 : this.farZ(x, y);
      uv[2 * k] = x / 5; uv[2 * k + 1] = y / 5; uv1[2 * k] = x / 2.7; uv1[2 * k + 1] = y / 2.7;
    }
    const idx = [];
    for (let iy = 0; iy < ny - 1; iy++) for (let ix = 0; ix < nx - 1; ix++) {
      const a = iy * nx + ix, b = a + 1, c = a + nx, d = c + 1;
      if (inside[a] && inside[b] && inside[c] && inside[d]) continue;      // the ground grid covers it
      idx.push(a, b, d, a, d, c);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("uv1", new THREE.BufferAttribute(uv1, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const nrm = geo.attributes.normal.array, col = new Float32Array(nx * ny * 3);
    for (let k = 0; k < nx * ny; k++) {
      const c = this.color(pos[3 * k], pos[3 * k + 1], pos[3 * k + 2], nrm[3 * k + 2], 60);
      col[3 * k] = c[0]; col[3 * k + 1] = c[1]; col[3 * k + 2] = c[2];
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mesh = new THREE.Mesh(geo, this.material(true));
    mesh.receiveShadow = false;
    this.group.add(mesh);
    this.horizon = { X0, Y0, nx, ny, C, R };
  }

  // grass clumps (grass.glb, the two meshes mixed), in spatial cells shown within ~150 m of the camera; the old crossed-quad
  // tufts are the fallback if the model or its texture fail to load
  buildGrass(v) {
    this.cells = [];
    this._lastCam = null;
    loadGrass(this.renderer).then(({ geos, map }) => {
      if (this.v !== v) return;       // the stage was replaced while loading
      this.addGrass(v, geos, map);
    }).catch((e) => { console.warn("grass failed, using tufts", e); if (this.v === v) this.buildTufts(); });
  }

  addGrass(v, geos, map) {
    const p = this.pal, L = v.n * v.ds, pit = v.pit;
    let rs = (v.seed || 7) * 9301 + 49297;
    const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
    const th = v.theme;
    // tint: the clump texture's own green (0.19, 0.23, 0.06 linear) scaled toward the theme's ground grass
    const dry = mix3(mix3(p.grass, p.verge, 0.55), p.dirt, 0.15), lum = dry[0] * 0.3 + dry[1] * 0.55 + dry[2] * 0.15;
    const tg = mix3(dry, [lum, lum, lum * 0.8], 0.5);       // muted khaki-olive
    const tint = th === "snow" ? [2.1, 1.15, 2.4] : [tg[0] / 0.19 * 0.8, tg[1] / 0.23 * 0.78, tg[2] / 0.06 * 0.5];
    if (!this._grassMat) {
      const m = new THREE.MeshLambertMaterial({ map, alphaTest: 0.45, side: THREE.DoubleSide });
      m.onBeforeCompile = (sh) => {
        sh.uniforms.uSnowD = this.fxU().uSnowD;
        // lying snow buries the clumps: they whiten from the tips down as it deepens (a snow stage's own are already pale)
        sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uSnowD;")
          .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97), smoothstep(0.08, 0.75, uSnowD) * 0.9);");
        sh.vertexShader = sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
          { vec3 wo = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
            float dc = distance(wo, cameraPosition);
            transformed *= 1.0 - smoothstep(110.0, 150.0, dc); }`);
        // both faces of a clump light the same way (up), not flipped dark on the back
        sh.fragmentShader = sh.fragmentShader.replace("#include <normal_fragment_begin>", THREE.ShaderChunk.normal_fragment_begin.replace("float faceDirection = gl_FrontFacing ? 1.0 : - 1.0;", "float faceDirection = 1.0;"));
      };
      this._grassMat = m;
    }
    const mat = this._grassMat;
    const density = 20 * p.tufts;     // clumps per metre of road, per side
    const total = Math.round(L * density * 2);
    const CS = 90, cells = new Map();
    const dummy = new THREE.Object3D(), color = new THREE.Color();
    for (let i = 0; i < total; i++) {
      const s = rnd() * L, side = rnd() < 0.5 ? -1 : 1, r = rnd();
      const i0 = Math.floor(s / v.ds) % v.n, hw = v.hw[i0];
      const e = 3.5 + 41.5 * Math.pow(r, 1.8);
      if (pit && side === pit.side && s > pit.s0 - 3 && s < pit.s1 + 3 && e > pit.e0 - 2 - 1 && e < pit.e1 + 3 + 1) continue;
      const q = this.road.pose(s, side * (hw + e));
      const z = this.gridZ(q.x, q.y);
      if (z == null) continue;
      if (p.snowLine < 1e8 && z > this.meanZ + p.snowLine) continue;
      const sx = (this.gridZ(q.x + 1.5, q.y) ?? z) - (this.gridZ(q.x - 1.5, q.y) ?? z), sy = (this.gridZ(q.x, q.y + 1.5) ?? z) - (this.gridZ(q.x, q.y - 1.5) ?? z);
      if (Math.hypot(sx, sy) / 3 > 0.8) continue;                // bare rock
      const small = rnd() < 0.4;
      const sc = small ? 2.2 + rnd() * 1.8 : 1.3 + rnd() * 1.1;
      const key = Math.floor(q.x / CS) + "," + Math.floor(q.y / CS) + (small ? "s" : "d");
      let c = cells.get(key);
      if (!c) { c = { small, list: [], cx: Math.floor(q.x / CS), cy: Math.floor(q.y / CS) }; cells.set(key, c); }
      dummy.position.set(q.x, q.y, z - 0.03);
      dummy.rotation.set((rnd() - 0.5) * 0.12, (rnd() - 0.5) * 0.12, rnd() * 6.283);
      dummy.scale.set(sc * (0.85 + rnd() * 0.3), sc * (0.85 + rnd() * 0.3), sc * (0.7 + rnd() * 0.6));
      dummy.updateMatrix();
      const j = 0.75 + rnd() * 0.5, k = rnd();
      c.list.push(dummy.matrix.toArray(), [tint[0] * j * (0.92 + 0.16 * k), tint[1] * j, tint[2] * j * (1.15 - 0.3 * k)]);
    }
    for (const c of cells.values()) {
      const n = c.list.length / 2;
      const mesh = new THREE.InstancedMesh(c.small ? geos.small : geos.dense, mat, n);
      for (let i = 0; i < n; i++) {
        mesh.instanceMatrix.array.set(c.list[2 * i], 16 * i);
        const t = c.list[2 * i + 1];
        mesh.setColorAt(i, color.setRGB(t[0], t[1], t[2]));
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.frustumCulled = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.group.add(mesh);
      this.cells.push({ mesh, sphere: mesh.boundingSphere });
    }
    this._lastCam = null;
    if (this._camPos) this.update(this._camPos);
  }

  /** show the grass cells within ~150 m of the camera (cheap; only re-checks after the camera moved > 10 m) */
  update(camPos) {
    if (this._fx) this._fx.uTime.value = performance.now() / 1000 % 3600;
    this._camPos = camPos;
    if (!this.cells?.length) return;
    if (this._lastCam && this._lastCam.distanceToSquared(camPos) < 100) return;
    (this._lastCam = this._lastCam || new THREE.Vector3()).copy(camPos);
    for (const c of this.cells) c.mesh.visible = c.sphere.center.distanceTo(camPos) - c.sphere.radius < 150;
  }

  // the old crossed-quad grass tufts (fallback)
  buildTufts() {
    const v = this.v, p = this.pal, L = v.n * v.ds;
    let rs = (v.seed || 7) * 9301 + 49297;
    const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
    const count = Math.round(L * 7 * p.tufts);
    const geo = new THREE.BufferGeometry();
    // two crossed quads, 1 m wide and 0.7 m tall at unit scale; normals up so they light like the ground
    const P = [], U = [], N = [];
    for (const a of [0, Math.PI / 2]) {
      const cx = Math.cos(a) * 0.5, cy = Math.sin(a) * 0.5;
      P.push(-cx, -cy, 0, cx, cy, 0, cx, cy, 0.7, -cx, -cy, 0, cx, cy, 0.7, -cx, -cy, 0.7);
      U.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);
      for (let i = 0; i < 6; i++) N.push(0, 0, 1);
    }
    geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    const mat = new THREE.MeshLambertMaterial({ map: this.tex.tuft, alphaTest: 0.45, side: THREE.DoubleSide, color: new THREE.Color(...p.tuft).multiplyScalar(1.25) });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
        { vec3 wo = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
          float dc = distance(wo, cameraPosition);
          transformed *= 1.0 - smoothstep(110.0, 150.0, dc); }`);
    };
    const mesh = new THREE.InstancedMesh(geo, mat, count);
    const dummy = new THREE.Object3D(), color = new THREE.Color();
    let n = 0;
    for (let i = 0; i < count; i++) {
      const s = rnd() * L, side = rnd() < 0.5 ? -1 : 1, r = rnd();
      const i0 = Math.floor(s / v.ds) % v.n, hw = v.hw[i0];
      const e = 4.8 + 26 * r * r;
      const q = this.road.pose(s, side * (hw + e));
      const z = this.gridZ(q.x, q.y);
      if (z == null) continue;
      const sc = 0.55 + rnd() * 0.9;
      dummy.position.set(q.x, q.y, z - 0.05);
      dummy.rotation.set(0, 0, rnd() * 6.28);
      dummy.scale.set(sc * (0.8 + rnd() * 0.5), sc, sc * (0.7 + rnd() * 0.6));
      dummy.updateMatrix();
      mesh.setMatrixAt(n, dummy.matrix);
      const j = 0.7 + rnd() * 0.5;
      mesh.setColorAt(n, color.setRGB(j, j * (0.9 + rnd() * 0.2), j));
      n++;
    }
    mesh.count = n;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  // is the straight line a -> b under the ground anywhere (crests and banks between a camera and a car)?
  lineUnder(a, b) {
    for (let k = 1; k < 14; k++) {
      const t = k / 14, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t, z = a.z + (b.z - a.z) * t;
      const g = this.groundZ(x, y);
      if (g != null && g > z - 0.2) return true;
    }
    return false;
  }
}
