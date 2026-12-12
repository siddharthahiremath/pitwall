// PITWALL Rally: dust, spray and mud clods.
//
// One shared particle pool drawn as a single THREE.Points (one draw call, sorted back to front a couple of times a second):
//   - dust plumes: soft billowing sprites from a procedural puff atlas (cauliflower density + a baked surface gradient),
//     lit in the shader (sun half-Lambert, sky ambient, self-shadowed thick cores, forward scatter when you look towards the
//     sun), tinted by the surface, drifting in a slowly turning wind, growing and thinning as they age;
//   - clods: small solid lumps of mud (or pebbles) flung off the tyres on a ballistic path.
// Sprites are faded near the camera and just above the ground (the depth fade, done from the known ground height at the
// emitter, so no depth pass is needed), and blended with the scene fog.
//
// world.js:  this.dust = new Dust(scene)   this.dust.emitCar(m, c, dt)  per car per frame   this.dust.update(dt, ...)  once.
import * as THREE from "three";
import { vn, fbm } from "./land.js";

// linear colours. dust: how much dust it throws (0 = none); clod: how much it flings in lumps; stone: pebbles flicked up
const SURF = {
  gravel:   { col: [0.66, 0.58, 0.45], dust: 1.0,  clod: 0,    stone: 1.0, ccol: [0.42, 0.38, 0.31] },
  dirt:     { col: [0.48, 0.35, 0.22], dust: 0.8,  clod: 0.15, stone: 0.2, ccol: [0.22, 0.15, 0.09] },
  mud:      { col: [0.115, 0.080, 0.050], dust: 0.2, clod: 1.0, stone: 0, ccol: [0.16, 0.105, 0.062] },
  verge:    { col: [0.40, 0.33, 0.21], dust: 0.4,  clod: 0.35, stone: 0,   ccol: [0.13, 0.10, 0.06] },
  snow:     { col: [0.86, 0.89, 0.94], dust: 0.9,  clod: 0.0,  stone: 0,   ccol: [0.8, 0.84, 0.9] },
  snowbank: { col: [0.88, 0.91, 0.96], dust: 1.0,  clod: 0.0,  stone: 0,   ccol: [0.8, 0.84, 0.9] },
  tarmac:   { col: [0.45, 0.45, 0.45], dust: 0.0,  clod: 0,    stone: 0,   ccol: [0.3, 0.3, 0.3] },
};
// the road shader's value noise (land.js dh21 / vn2), so a splash happens where the puddle is drawn
const fr = (x) => x - Math.floor(x);
function dh21(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1031), c = a;
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  a += d; b += d; c += d;
  return fr((a + b) * c);
}
function vn2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = dh21(ix, iy), b = dh21(ix + 1, iy), c = dh21(ix, iy + 1), d = dh21(ix + 1, iy + 1);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const R = Math.random;
const WATER = [0.86, 0.91, 0.97];             // spray and foam puffs (linear, bright: they catch the sky)
const MIST = [0.7, 0.74, 0.78];               // the faint mist off a soaked road

// ---------------------------------------------------------------- the puff atlas: 2 x 2 cells; R,G = surface slope (0.5 = flat), A = density
function makeAtlas() {
  const S = 128, W = S * 2, data = new Uint8Array(W * W * 4);
  let rs = 987654;
  const rnd = () => { rs = (rs * 16807) % 2147483647; return rs / 2147483647; };
  const h = new Float32Array(S * S), d = new Float32Array(S * S);
  for (let cell = 0; cell < 4; cell++) {
    const blobs = [{ x: 0.5, y: 0.5, r: 0.2, w: 1 }];
    for (let i = 0; i < 20; i++) { const a = rnd() * 6.283, rr = Math.sqrt(rnd()) * 0.27; blobs.push({ x: 0.5 + Math.cos(a) * rr, y: 0.5 + Math.sin(a) * rr, r: 0.06 + rnd() * 0.12, w: 0.4 + rnd() * 0.6 }); }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const u = x / S, v = y / S;
      let s = 0;
      for (const b of blobs) { const q = ((u - b.x) ** 2 + (v - b.y) ** 2) / (b.r * b.r); if (q < 1) s += b.w * (1 - q) * (1 - q); }
      const n = fbm(u * 9 + cell * 7.3, v * 9 + cell * 3.1, 5 + cell, 4);       // wisps eat into the edges
      const f = s * (0.8 + 0.5 * n) + 0.12 * n;
      const r = Math.hypot(u - 0.5, v - 0.5) * 2;
      h[y * S + x] = f;
      d[y * S + x] = smooth(0.1, 0.85, f) * smooth(0.98, 0.55, r);
    }
    const ox = (cell % 2) * S, oy = (cell >> 1) * S;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x, xm = Math.max(0, x - 1), xp = Math.min(S - 1, x + 1), ym = Math.max(0, y - 1), yp = Math.min(S - 1, y + 1);
      const gx = (h[y * S + xp] - h[y * S + xm]) * 3.2, gy = (h[yp * S + x] - h[ym * S + x]) * 3.2;
      const o = ((oy + y) * W + ox + x) * 4;
      data[o] = Math.max(0, Math.min(255, 128 - gx * 127));
      data[o + 1] = Math.max(0, Math.min(255, 128 - gy * 127));
      data[o + 2] = 128;
      data[o + 3] = Math.max(0, Math.min(255, d[k] * 255));
    }
  }
  const t = new THREE.DataTexture(data, W, W, THREE.RGBAFormat);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

const VERT = `
attribute vec3 color; attribute vec4 info; attribute float gz; attribute vec3 vel;
uniform float uScale; uniform vec2 uView;
varying vec3 vStreak;
varying vec3 vCol; varying float vAlpha; varying float vRot; varying float vKind; varying float vCell; varying vec3 vWorld;
void main(){
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float dist = max(0.1, -mv.z);
  float size = info.x;
  float kind = floor(info.w * 0.25);
  float cell = info.w - kind * 4.0;
  float a = info.y;
  // the depth fade: away from the camera's face, and from the ground the sprite would slice through
  a *= smoothstep(0.5, 1.5 + size * 0.5, dist);
  if (kind < 0.5) a *= 0.3 + 0.7 * smoothstep(-0.15, 0.2 + size * 0.28, position.z - gz);
  gl_Position = projectionMatrix * mv;
  vStreak = vec3(1.0, 0.0, 1.0);
  if (kind > 1.5) {
    // water: a drop is far too small and fast to be seen as a ball. It is seen as the streak it draws in 1/40 s, so the sprite is
    // as long as that travel on screen and only as wide as the drop
    vec4 c1 = projectionMatrix * (modelViewMatrix * vec4(position + vel * 0.025, 1.0));
    vec2 d = (c1.xy / max(0.01, c1.w) - gl_Position.xy / gl_Position.w) * 0.5 * uView;
    float L = min(length(d), 160.0);
    float px = size * uScale / dist;
    float wd = max(1.6, px);
    a *= min(1.0, 0.35 + 0.65 * px / 1.6);                                  // smaller than a pixel: fainter, not bigger
    float len = wd + L;
    vStreak = vec3(L > 0.05 ? d / length(d) : vec2(0.0, 1.0), wd / len);
    a *= mix(1.0, wd / len, 0.3);                          // the same water over a longer mark
    gl_PointSize = len;
  } else {
    gl_PointSize = min(1000.0, size * (kind > 0.5 ? 1.5 : 1.0) * uScale / dist);
  }
  if (a < 0.004) gl_PointSize = 0.0;
  vCol = color; vAlpha = a; vRot = info.z; vKind = kind; vCell = cell; vWorld = position;
}`;
const FRAG = `
uniform sampler2D atlas; uniform vec3 uSunDir; uniform vec3 uSun; uniform vec3 uAmb; uniform vec3 uFogCol; uniform vec2 uFog;
varying vec3 vCol; varying float vAlpha; varying float vRot; varying float vKind; varying float vCell; varying vec3 vWorld;
varying vec3 vStreak;
void main(){
  vec2 pc = gl_PointCoord - 0.5; pc.y = -pc.y;
  float r2 = dot(pc, pc) * 4.0;
  if (r2 > 1.0 && vKind < 1.5) discard;
  vec3 Lv = normalize(mat3(viewMatrix) * uSunDir);
  vec3 col; float a;
  vec3 toP = vWorld - cameraPosition;
  float fd = length(toP);
  if (vKind > 1.5) {
    // flying water: a thin streak along its motion, brightest at the head and thinning out behind. A drop is mostly clear: it has no
    // body colour, it shows what it reflects and refracts. A faint body (the sky, a little darker in shade), a Fresnel rim that
    // picks up the sky, and the sun's glint: a round drop always has a facet that mirrors the sun to us, and it is a bright one
    // when the sun is behind the drop (grazing incidence), faint with the sun at our back. Overcast: sun and sky are dim, so it is too.
    float asp = vStreak.z, hw = 0.5 * asp;
    float al = dot(pc, vStreak.xy), ac = dot(pc, vec2(-vStreak.y, vStreak.x));
    float q = max(abs(al) - (0.5 - hw), 0.0);
    float d2 = (q * q + ac * ac) / (hw * hw);
    if (d2 > 1.0) discard;
    float head = al + 0.5;
    vec3 V = -toP / fd;
    float ci = sqrt(max(0.5 * (1.0 + dot(V, uSunDir)), 0.0));
    float F = 0.04 + 0.96 * pow(1.0 - ci, 5.0);
    vec3 sky = uFogCol * 0.8 + uAmb * 0.6;
    col = sky * (0.3 + 0.95 * F) + uAmb * 0.1 + uSun * (F * 2.4 + 0.03);
    a = vAlpha * (0.42 + 0.85 * F) * pow(1.0 - d2, 0.8) * mix(1.0, 0.35 + 0.65 * head, 1.0 - asp);
  } else if (vKind > 0.5) {
    // a lump: an irregular lit blob with a wet highlight
    float rr = sqrt(r2), ang = atan(pc.y, pc.x);
    float edge = 0.7 + 0.14 * sin(3.0 * ang + vRot * 4.0) + 0.1 * sin(5.0 * ang + vRot * 9.0) + 0.06 * sin(8.0 * ang + vRot * 2.0);
    if (rr > edge) discard;
    float q = rr / edge;
    vec3 n = normalize(vec3(pc * 2.0 / edge + vec2(0.25 * sin(ang * 4.0 + vRot)), sqrt(max(0.0, 1.0 - q * q)) + 0.15));
    float diff = max(dot(n, Lv), 0.0);
    col = vCol * (uAmb * 1.2 + uSun * (0.15 + 0.85 * diff)) + uSun * pow(max(dot(reflect(-Lv, n), vec3(0.0, 0.0, 1.0)), 0.0), 14.0) * 0.1 * (1.0 - vCol.r);
    col *= 0.75 + 0.5 * smoothstep(0.0, 1.0, 1.0 - q * 0.8);
    a = vAlpha * smoothstep(1.0, 0.9, q);
  } else {
    float cs = cos(vRot), sn = sin(vRot);
    vec2 p = mat2(cs, -sn, sn, cs) * pc;
    vec2 uv = (p + 0.5) * 0.5 + vec2(mod(floor(vCell + 0.5), 2.0), floor(vCell * 0.5 + 0.25)) * 0.5;
    vec4 t = texture2D(atlas, clamp(uv, 0.002, 0.998));
    float dens = t.a;
    vec2 g = (t.rg - 0.5) * 2.0;
    g = mat2(cs, sn, -sn, cs) * g;                         // back into screen space
    vec3 n = normalize(vec3(pc * 2.0 + g * 0.8, 0.6));
    float diff = dot(n, Lv) * 0.5 + 0.5; diff *= diff;
    float thick = dens;
    col = vCol * (uAmb * (0.95 + 0.25 * n.y) + uSun * diff * (1.15 - 0.45 * thick)) * 1.15;
    float fs = pow(max(dot(toP / fd, uSunDir), 0.0), 5.0);   // looking towards the sun: the cloud glows
    col += vCol * uSun * fs * 0.7 * (1.0 - 0.55 * thick);
    a = vAlpha * dens;
  }
  float ff = smoothstep(uFog.x, uFog.y, fd);
  col = mix(col, uFogCol, ff);
  gl_FragColor = vec4(col, a * (1.0 - 0.5 * ff));
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

export class Dust {
  constructor(scene) {
    const ND = 6144, NC = 8192, N = ND + NC;        // NC: clods and water drops (fine drops are many); ND: dust and mist
    Object.assign(this, { ND, NC, N });
    this.pos = new Float32Array(N * 3); this.vel = new Float32Array(N * 3); this.col = new Float32Array(N * 3);
    this.info = new Float32Array(N * 4); this.gz = new Float32Array(N);
    this.life = new Float32Array(N); this.max = new Float32Array(N);
    this.s0 = new Float32Array(N); this.grow = new Float32Array(N); this.a0 = new Float32Array(N);
    this.wat = new Uint8Array(N); this.rot = new Float32Array(N); this.spin = new Float32Array(N); this.cell = new Uint8Array(N); this.kind = new Uint8Array(N);
    this.iD = 0; this.iC = 0;
    this.index = new Uint32Array(N); this.keys = new Float32Array(N); this.live = [];
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    g.setAttribute("info", new THREE.BufferAttribute(this.info, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("gz", new THREE.BufferAttribute(this.gz, 1));
    g.setAttribute("vel", new THREE.BufferAttribute(this.vel, 3).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.index, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, vertexShader: VERT, fragmentShader: FRAG,
      uniforms: {
        atlas: { value: makeAtlas() }, uScale: { value: 700 }, uView: { value: new THREE.Vector2(1600, 900) }, uSunDir: { value: new THREE.Vector3(0.4, 0.3, 0.85).normalize() },
        uSun: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.3, 0.3, 0.3) },
        uFogCol: { value: new THREE.Color(0.6, 0.65, 0.7) }, uFog: { value: new THREE.Vector2(100, 900) },
      },
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
    scene.add(this.points);
    this.t = 0; this.frame = 0;
    this.wind = new THREE.Vector2(1, 0.3);
    this.wet = 0;                      // 0..1 how wet the ground is (weather.js sets it): dust damps, water mist rises
    this.ice = 0;                      // 0..1 how frozen the puddles are (weather.js): frozen water throws nothing
    this.pud = 0; this.wx = 0; this.snowD = 0; this.heavy = 0; this.windW = [0, 0];     // puddle level, rain-wet level and snow depth (0..1) from weather.js: splashes, powder
    this.cam = new THREE.Vector3(0, 0, 0);
    this.stats = { live: 0 };
    this.born = []; this.inOrd = new Uint8Array(N); this.count = 0; this.sortT = 0; this.waterK = 1;
    this._w = new THREE.Vector3(); this._v = new THREE.Vector3(); this._f = new THREE.Vector3(); this._l = new THREE.Vector3(); this._p = new THREE.Vector3();
  }

  /** one particle. o: {size, grow, life, alpha, kind (0 dust, 1 clod), gz} */
  emit(x, y, z, vx, vy, vz, rgb, o) {
    const clod = o.kind === 1 || o.kind === 2, water = o.kind === 2;
    const i = clod ? this.ND + (this.iC = (this.iC + 1) % this.NC) : (this.iD = (this.iD + 1) % this.ND);
    this.pos[3 * i] = x; this.pos[3 * i + 1] = y; this.pos[3 * i + 2] = z;
    this.vel[3 * i] = vx; this.vel[3 * i + 1] = vy; this.vel[3 * i + 2] = vz;
    const j = water ? 1 : clod ? 0.7 + R() * 0.6 : 0.9 + R() * 0.2;
    this.col[3 * i] = rgb[0] * j; this.col[3 * i + 1] = rgb[1] * j; this.col[3 * i + 2] = rgb[2] * j;
    this.life[i] = this.max[i] = o.life;
    this.s0[i] = o.size; this.grow[i] = o.grow || 0; this.a0[i] = o.alpha;
    this.rot[i] = R() * 6.283; this.spin[i] = (R() - 0.5) * 0.7;
    this.cell[i] = (R() * 4) | 0; this.kind[i] = clod ? 1 : 0; this.wat[i] = water ? 1 : 0;
    this.gz[i] = o.gz;
    this.born.push(i);
    this.info[4 * i] = o.size; this.info[4 * i + 1] = 0; this.info[4 * i + 2] = this.rot[i];
    this.info[4 * i + 3] = (water ? 8 : clod ? 4 : 0) + this.cell[i];
  }

  /** the surface's dust settings in the current weather: rain (this.wet, 0..1) damps the dust to a fraction of itself, darker and heavier */
  surf(name) {
    const S0 = SURF[name] || SURF.verge, w = this.wet, sd = this.snowD, snowy = name === "snow" || name === "snowbank";
    if (snowy || (w < 0.03 && sd < 0.05)) return S0;
    const key = Math.round(w * 20) * 100 + Math.round(sd * 20);
    if (this._wetKey !== key) { this._wetKey = key; this._wetS = {}; }
    return this._wetS[name] || (this._wetS[name] = this._mixSurf(S0, w, sd));
  }

  _mixSurf(S0, w, sd) {
    let S = S0;
    if (w >= 0.03) S = Object.assign({}, S0, { dust: S0.dust * (1 - 0.88 * w), col: S0.col.map((c) => c * (1 - 0.35 * w)), clod: S0.clod * (1 + 0.5 * w) });
    if (sd >= 0.05) {              // snow lying on it: the tyres throw white powder, not dust, and no clods
      const k = Math.min(1, sd * 1.6), SN = SURF.snow, m = (a, b) => a + (b - a) * k;
      S = Object.assign({}, S, { dust: m(S.dust, SN.dust), col: S.col.map((c, i) => m(c, SN.col[i])), ccol: S.ccol.map((c, i) => m(c, SN.ccol[i])), clod: S.clod * (1 - k), stone: S.stone * (1 - k) });
    }
    return S;
  }

  /** how much standing water the shaders draw under a wheel, 0..1: the same noise, thresholds and fades as land.js (the road
   *  ribbon's flat patches, the puddles in the wheel ruts, the water running over it in a downpour, the ground grid beyond; snow
   *  cover and the camera-distance fade included), so water is thrown only where a puddle is drawn. this.pud is the shader's own
   *  uPud (snow already taken off it, mud stages' floor included); this.ice (0..1) is how frozen it is: ice throws nothing.
   *  s, lat = the wheel's place along and across the road (for the ruts); z = its height (camera distance). */
  puddleAt(x, y, surf, s, lat, z) {
    const ice = 1 - this.ice;
    if (ice <= 0.01) return 0;
    const u = this.pud, wx = this.wx, snowD = this.snowD;
    const run = this.heavy * Math.min(1, wx * 1.2);
    if (lat != null && Math.abs(lat) > 12) {                // beyond the ribbon (road + 8.5 m of shoulder), on the ground grid
      const wet = Math.max(wx, 0.9 * u);
      if (wet < 0.02) return 0;
      const m2 = vn2(x * 0.047 + 7, y * 0.047 + 7), m3 = vn2(x * 0.21 + 3, y * 0.21 + 3);
      return smooth(0.62 - 0.2 * u, 0.74 - 0.2 * u, 0.55 * m2 + 0.45 * m3) * wet * (0.5 + 0.5 * u) * (1 - snowD) * ice;
    }
    if (surf === "snow" || surf === "snowbank") return 0;   // the road shader draws no puddles on snow (rKind 4)
    const wxW = Math.max(wx, 0.8 * u), pk = smooth(0.08, 0.4, u);   // pk: with the puddles slider at 0 the shader still darkens and glosses wet ruts and patches, but that is a wet film, not water to throw
    if ((wxW < 0.02 || pk <= 0) && run < 0.02) return 0;
    const cam = this.cam, dx = x - cam.x, dy = y - cam.y, dz = (z == null ? cam.z : z) - cam.z;
    const flat = 1 - smooth(60, 140, Math.sqrt(dx * dx + dy * dy + dz * dz));   // the flat patches fade out with distance in the shader
    let v = flat > 0 ? smooth(0.58 - 0.22 * u, 0.7 - 0.22 * u, vn2(x * 0.33 + 11, y * 0.33 + 11)) * wxW * (0.4 + 0.6 * u) * flat * pk : 0;
    let rut = 0;
    if (s != null && lat != null && surf !== "tarmac") {   // the ruts: where the wheels run, and where the water collects
      const aL = Math.abs(lat), side = lat > 0 ? 3 : 7;
      const lane = aL - 0.95 - (vn2(s * 0.11, side) - 0.5) * 0.4 * (lat > 0 ? 1 : -1);
      rut = Math.exp(-lane * lane / 0.07) * (0.3 + 0.7 * smooth(0.25, 0.6, vn2(s * 0.04, side + 1))) * (surf === "gravel" ? 0.55 : surf === "mud" ? 1 : 0.8);
      if (rut > 0.01 && pk > 0) v = Math.max(v, pk * wxW * rut * smooth(0.52 - 0.25 * u, 0.66 - 0.25 * u, vn2(s * 0.35, aL * 2.5 + 9)));
    }
    v = Math.max(v, 0.5 * run, 0.9 * run * rut);          // a downpour leaves the whole road awash
    if (v > 0 && snowD > 0.03) {                          // snow lying on the road hides the water (the shader's rSn)
      const k = Math.min(1, Math.max(0, snowD * 1.4 + 0.1 - 0.35 * vn2(x * 0.5 + 3, y * 0.5 + 3)));
      v *= 1 - smooth(0.08, 0.55, k);
    }
    return v * ice;
  }

  // ---------------------------------------------------------------- emission from a car
  emitCar(m, c, dt, camPos) {
    const S = this.surf(c.surf), wet = this.wet;
    const q = m.group.quaternion, P = m.group.position;
    const v = c.v || 0, slip = c.slip || 0;
    const wheel = (k, out, dz = 0) => out.set(k < 2 ? 1.25 : -1.28, k % 2 ? -0.8 : 0.8, -0.62 + dz).applyQuaternion(q).add(P);
    const fwd = this._f.set(1, 0, 0).applyQuaternion(q), lat = this._l.set(0, 1, 0).applyQuaternion(q);
    // the car's ground velocity, smoothed
    m.vw = m.vw || new THREE.Vector3();
    if (m.lastP && dt > 0) {
      const jx = c.x - m.lastP.x, jy = c.y - m.lastP.y;
      if (jx * jx + jy * jy > Math.max(25, (3 * dt * Math.max(c.v || 0, 10)) ** 2)) m.vw.set(0, 0, 0);     // moved, not driven (a tow, a new stage, the tab was asleep)
      else { m.vw.x += (jx / dt - m.vw.x) * Math.min(1, dt * 10); m.vw.y += (jy / dt - m.vw.y) * Math.min(1, dt * 10); }
    }
    (m.lastP || (m.lastP = { x: 0, y: 0 })).x = c.x; m.lastP.y = c.y;
    const vw = m.vw;
    // LOD: far cars get a thinner trail of bigger puffs
    const dcam = camPos ? camPos.distanceTo(P) : 50;
    const lod = dcam < 120 ? 1 : dcam < 320 ? 0.55 : dcam < 700 ? 0.3 : 0;
    const big = lod < 1 ? 1.5 : 1;
    const dustA = Math.max(0.5, S.dust);
    const vzNow = m.lastZ != null && dt > 0 ? (c.z - m.lastZ) / dt : 0;
    m.vz = m.vz == null ? vzNow : m.vz + (vzNow - m.vz) * Math.min(1, dt * 12);
    m.lastZ = c.z;
    const p = this._p;
    const sp = smooth(3, 28, v), slipk = Math.min(1, Math.max(0, (slip - 5) / 16)) + (c.sl ? 0.35 : 0);
    const sk = Math.min(1, slipk);
    const sgnSlide = Math.sign(vw.x * lat.x + vw.y * lat.y) || 1;
    // ---- rolling trail behind the wheels
    if (lod > 0 && !c.air && v > 3 && S.dust > 0) {
      m.dAcc = (m.dAcc || 0) + S.dust * Math.pow(sp, 1.2) * (38 + 85 * sk) * lod * dt;
      while (m.dAcc >= 1) {
        m.dAcc -= 1;
        const k = R() < 0.62 ? 2 + (R() < 0.5 ? 0 : 1) : (R() < 0.5 ? 0 : 1);          // all four wheels, the rears most
        wheel(k, p, 0.12);
        p.addScaledVector(fwd, (R() - 0.35) * 0.9);                                  // starts under the car and rolls out from it
        const side = (R() - 0.5) * 0.4;
        const back = -(0.3 + 0.06 * v) * (0.5 + R());
        const lt = (R() - 0.5) * (1.0 + 2.5 * sk) + sgnSlide * sk * (1 + R() * 3);
        this.emit(p.x + lat.x * side, p.y + lat.y * side, p.z,
          vw.x * 0.04 + fwd.x * back + lat.x * lt, vw.y * 0.04 + fwd.y * back + lat.y * lt, 0.25 + R() * (0.3 + 0.8 * sp + 0.5 * sk),
          S.col, { size: (0.6 + R() * 0.4) * big, grow: (3.4 + 2.4 * sp + 2.0 * sk) * big, life: 2.4 + R() * 1.6 + sp * 1.1 + sk * 0.8, alpha: 0.46 + 0.14 * sk, gz: p.z - 0.1 });
      }
      // a dense short-lived core right at the wheels, so the cloud has no gap behind the car
      m.nAcc = (m.nAcc || 0) + S.dust * Math.pow(sp, 0.9) * (22 + 40 * sk) * lod * dt;
      while (m.nAcc >= 1) {
        m.nAcc -= 1;
        wheel(R() < 0.55 ? 2 + (R() < 0.5 ? 0 : 1) : (R() < 0.5 ? 0 : 1), p, 0.15);
        p.addScaledVector(fwd, (R() - 0.3) * 0.7);
        this.emit(p.x + (R() - 0.5) * 0.3, p.y + (R() - 0.5) * 0.3, p.z, vw.x * 0.05 + fwd.x * -(0.4 + 0.04 * v) + (R() - 0.5), vw.y * 0.05 + fwd.y * -(0.4 + 0.04 * v) + (R() - 0.5), 0.4 + R() * 0.8,
          S.col, { size: (0.5 + R() * 0.3) * big, grow: 2.2 * big, life: 0.9 + R() * 0.7, alpha: 0.55, gz: p.z - 0.1 });
      }
    }
    // a soaked road with no puddle under the wheel: at most a faint, fine mist off the tyres at speed (it reads as mist, not as a splash)
    if (this.wx > 0.4 && this.ice < 0.5 && lod > 0 && !c.air && v > 10 && c.surf !== "snow" && c.surf !== "snowbank" && this.snowD < 0.3) {
      m.wAcc = (m.wAcc || 0) + smooth(0.4, 0.95, this.wx) * smooth(10, 36, v) * (7 + 12 * sk) * lod * dt;
      while (m.wAcc >= 1) {
        m.wAcc -= 1;
        wheel(2 + (R() < 0.5 ? 0 : 1), p, 0.1);
        const back = -(0.2 + 0.04 * v) * (0.5 + R()), lt = (R() - 0.5) * (1.2 + 1.5 * sk);
        this.emit(p.x, p.y, p.z, vw.x * 0.04 + fwd.x * back + lat.x * lt, vw.y * 0.04 + fwd.y * back + lat.y * lt, 0.3 + R() * (0.3 + 0.4 * sp),
          MIST, { size: (0.1 + R() * 0.1) * big, grow: (0.7 + 0.6 * sp) * big, life: 0.5 + R() * 0.6, alpha: 0.035 + 0.04 * this.wx, gz: p.z - 0.1 });
      }
    }
    // ---- standing water: only a wheel that is in a puddle the shaders draw throws water (see splash)
    this.splash(m, c, dt, lod, big, fwd, lat, vw);
    // front wheels kick up a thinner veil too, on fast loose ground
    if (lod > 0.3 && !c.air && v > 8 && S.dust > 0.3) {
      m.fAcc = (m.fAcc || 0) + S.dust * sp * 22 * dt;
      while (m.fAcc >= 1) {
        m.fAcc -= 1;
        wheel(R() < 0.5 ? 0 : 1, p, 0.1);
        this.emit(p.x, p.y, p.z, vw.x * 0.05 + (R() - 0.5), vw.y * 0.05 + (R() - 0.5), 0.4 + R() * 0.8, S.col, { size: 0.5, grow: 2.6, life: 1.8 + R(), alpha: 0.32, gz: p.z - 0.1 });
      }
    }
    // ---- flung lumps: mud clods (and pebbles on gravel)
    const lumpRate = (S.clod * (8 + 34 * sp + 30 * sk) + S.stone * sk * 14) * (v > 4 ? Math.pow(sp, 0.8) + 0.1 : 0) * lod;
    if (!c.air && lumpRate > 0) {
      m.cAcc = (m.cAcc || 0) + lumpRate * dt;
      while (m.cAcc >= 1) {
        m.cAcc -= 1;
        const mud = R() * (S.clod + S.stone) < S.clod;
        const k = R() < 0.75 ? 2 + (R() < 0.5 ? 0 : 1) : (R() < 0.5 ? 0 : 1);
        wheel(k, p, 0.1);
        const up = 1.5 + R() * (2.5 + 0.12 * v);
        const back = -(1.0 + R() * (0.15 * v + 2));
        const lt = (R() - 0.5) * (3 + 5 * sk) + sgnSlide * sk * 3 * R();
        this.emit(p.x, p.y, p.z, vw.x * (0.1 + R() * 0.25) + fwd.x * back + lat.x * lt, vw.y * (0.1 + R() * 0.25) + fwd.y * back + lat.y * lt, up,
          mud ? S.ccol : [0.45, 0.42, 0.37], { kind: 1, size: mud ? 0.05 + R() * R() * 0.24 : 0.04 + R() * 0.05, life: 2.4, alpha: 1, gz: p.z - 0.2 });
        // and a puff of damp spray where it left the tyre
        if (mud && R() < 0.5) this.emit(p.x, p.y, p.z + 0.1, vw.x * 0.05 + fwd.x * back * 0.4, vw.y * 0.05 + fwd.y * back * 0.4, 0.5 + R(), S.col, { size: 0.35, grow: 1.4, life: 0.9 + R() * 0.6, alpha: 0.28, gz: p.z - 0.1 });
      }
    }
    // ---- drifting: a wall of dust thrown out to the side the car is sliding to
    if (lod > 0 && S.dust > 0 && slip > 7 && v > 5 && !c.air) {
      const k = Math.min(1, (slip - 7) / 16);
      m.sAcc = (m.sAcc || 0) + S.dust * k * (40 + v * 4) * lod * dt;
      while (m.sAcc >= 1) {
        m.sAcc -= 1;
        wheel((R() * 4) | 0, p, 0.15);                                                // a drift billows from all four wheels
        const l = sgnSlide * (1.5 + R() * 3.5 * k), bk = -(1 + R() * 2.5);
        this.emit(p.x + (R() - 0.5) * 0.5, p.y + (R() - 0.5) * 0.5, p.z, lat.x * l + fwd.x * bk + vw.x * 0.06, lat.y * l + fwd.y * bk + vw.y * 0.06, 0.7 + R() * 1.6,
          S.col, { size: (0.7 + R() * 0.5) * big, grow: (3.8 + k * 2.4) * big, life: 2.0 + R() * 2.0, alpha: 0.42 + 0.16 * k, gz: p.z - 0.1 });
      }
    }
    // ---- jumps: spray off the lip, a burst on landing, puffs over bumps
    if (c.air && !m.wasAir) {
      m.airT = 0;
      if (v > 9 && lod > 0) for (let i = 0, n = 22 * dustA * lod; i < n; i++) {
        wheel(2 + (i & 1), p, 0.1);
        const bx = -2 - R() * 3, by = (R() - 0.5) * 3, bz = 1 + R() * 2;
        this.emit(p.x + (R() - 0.5) * 0.6, p.y + (R() - 0.5) * 0.6, p.z, fwd.x * bx + lat.x * by + vw.x * 0.15, fwd.y * bx + lat.y * by + vw.y * 0.15, bz,
          S.col, { size: 0.7 * big, grow: 3.2 * big, life: 1.6 + R(), alpha: 0.3, gz: p.z - 0.1 });
      }
    }
    if (c.air) m.airT = (m.airT || 0) + dt;
    if (!c.air && m.wasAir) {
      const hit = Math.max(0, -(m.vzAir ?? m.vz)), air = m.airT || 0;
      if ((hit > 1.2 || air > 0.25) && lod > 0) {
        const n = Math.min(200, 30 + hit * 20 + air * 36) * dustA * (lod < 1 ? 0.6 : 1);
        const sc = 1 + Math.min(1.2, hit * 0.1);
        if (hit > 1.2 && c.surf !== "snow" && c.surf !== "snowbank" && this.ice < 0.99 && (this.pud > 0.02 || this.wx > 0.02 || this.heavy > 0.02)) {
          for (let k = 0; k < 4; k++) {                      // landing in a puddle: a crown of fine drops round each wheel that is in one
            const lx = k < 2 ? 1.25 : -1.28, ly = k & 1 ? -0.8 : 0.8;
            this._w.set(lx, ly, -0.58).applyQuaternion(q).add(P);
            const wp = this._w, D = smooth(0.2, 0.7, this.puddleAt(wp.x, wp.y, c.surf, c.s == null ? null : c.s + lx, c.lat == null ? null : c.lat + ly, wp.z));
            if (D < 0.1) continue;
            const nd = Math.min(60, (10 + hit * 6) * D) * lod * this.waterK, x0 = wp.x, y0 = wp.y, z0 = wp.z + 0.03;
            for (let i = 0; i < nd; i++) {
              const a = R() * 6.283, sp2 = 1.2 + R() * (1.8 + hit * 0.45), cx = Math.cos(a), cy = Math.sin(a);
              this.drop(x0 + cx * 0.15, y0 + cy * 0.15, z0, cx * sp2 + vw.x * 0.4, cy * sp2 + vw.y * 0.4, 1.2 + R() * (1.6 + hit * 0.4), z0 - 0.08);
            }
            for (let i = 0, n = Math.min(6, 2 + hit * 0.5) * D * lod; i < n; i++)
              this.emit(x0, y0, z0 + 0.05, (R() - 0.5) * 1.5 + vw.x * 0.2, (R() - 0.5) * 1.5 + vw.y * 0.2, 0.5 + R() * 0.8, WATER, { size: 0.08 + R() * 0.08, grow: 0.9, life: 0.4 + R() * 0.5, alpha: 0.06 + 0.08 * D, gz: z0 - 0.15 });
          }
        }
        for (let i = 0; i < n; i++) {                       // the shock ring: low and fast, then it billows up
          wheel(i % 4, p, 0.1);
          const a = R() * 6.283, s = 2 + R() * (3 + hit * 1.2), z = 0.5 + R() * (1.1 + hit * 0.3);
          this.emit(p.x + (R() - 0.5) * 1.2, p.y + (R() - 0.5) * 1.2, p.z, Math.cos(a) * s + vw.x * 0.2, Math.sin(a) * s + vw.y * 0.2, z,
            S.col, { size: (0.9 + R() * 0.6) * big, grow: (4.2 + hit * 0.5) * big * sc, life: 2.3 + R() * 2.0, alpha: 0.5, gz: p.z - 0.1 });
        }
        const lumps = Math.min(90, (S.clod * (30 + hit * 8) + S.stone * (12 + hit * 3))) * lod;
        for (let i = 0; i < lumps; i++) {
          wheel(i % 4, p, 0.1);
          const a = R() * 6.283, s = 2 + R() * (4 + hit * 0.8);
          const mud = R() * (S.clod + S.stone) < S.clod;
          this.emit(p.x, p.y, p.z, Math.cos(a) * s + vw.x * 0.25, Math.sin(a) * s + vw.y * 0.25, 2 + R() * (3 + hit * 0.6),
            mud ? S.ccol : [0.45, 0.42, 0.37], { kind: 1, size: mud ? 0.05 + R() * R() * 0.26 : 0.04 + R() * 0.05, life: 2.6, alpha: 1, gz: p.z - 0.2 });
        }
      }
    }
    if (c.air) m.vzAir = m.vz;
    m.wasAir = !!c.air;
    if (!c.air && v > 8 && S.dust > 0 && lod > 0.5) {
      const comp = Math.max(...(c.c || [0]));
      if (comp > 0.24 && R() < 0.6) for (let k = 0; k < 4; k++) if ((c.c?.[k] ?? 0) > 0.22) {
        wheel(k, p, 0.1);
        this.emit(p.x, p.y, p.z, vw.x * 0.08 + (R() - 0.5), vw.y * 0.08 + (R() - 0.5), 0.5 + R(), S.col, { size: 0.65, grow: 2.6, life: 1.2 + R(), alpha: 0.3, gz: p.z - 0.1 });
      }
    }
  }

  /** a fine drop: size is its diameter in metres (about 0.6 to 4 cm, mostly small); grow carries its air-drag time constant */
  drop(x, y, z, vx, vy, vz, gz, big) {
    const r = R(), size = (0.006 + 0.034 * r * r * r) * (big || 1);
    this.emit(x, y, z, vx, vy, vz, WATER, { kind: 2, size, grow: 0.14 + 24 * size, life: 1.3, alpha: 0.5 + 0.5 * R(), gz });
  }

  // ---------------------------------------------------------------- water thrown by the wheels
  /** Per wheel, in the world frame, from the wheel's own ground velocity (the car's, plus the yaw turning it about the car's centre,
   *  so a drift, a spin or a reverse throws water the way the tyre is really moving, not along the nose). Only where puddleAt says
   *  a puddle is drawn. What a tyre does in water:
   *   - side sheets: the wedge it ploughs squeezes water out sideways on both flanks and ahead along the way it travels: low, fast,
   *     more of it on the side it slides to (the travel direction is part of the velocity);
   *   - the tread throw: water carried round the tread leaves behind the contact patch with the tread's own velocity (forward at
   *     vr(1 - cos a), up at vr sin a for a tread point a rad round from the contact patch, a fraction of it): up and back relative to
   *     the car, slow and rising in the world frame; it breaks into fine mist that hangs and drifts with the wind;
   *   - a small bow wave pushed ahead of a front tyre in deep water at moderate speed.
   *  Drops are small streaks with air drag (update); foam and mist are the translucent puffs. */
  splash(m, c, dt, lod, big, fwd, lat, vw) {
    if (lod <= 0 || c.air || dt <= 0 || c.surf === "snow" || c.surf === "snowbank" || this.ice >= 0.99) return;
    if (this.pud < 0.02 && this.wx < 0.02 && !(this.heavy > 0.02)) return;
    const q = m.group.quaternion, P = m.group.position, w = this._w;
    // yaw rate (smoothed): the wheels' velocities differ from the car's when it turns
    const yaw = Math.atan2(fwd.y, fwd.x);
    if (m.yaw0 != null) { let dy = yaw - m.yaw0; dy -= 6.28319 * Math.round(dy / 6.28319); m.om = (m.om || 0) + (Math.max(-8, Math.min(8, dy / dt)) - (m.om || 0)) * Math.min(1, dt * 10); }
    m.yaw0 = yaw;
    const om = m.om || 0, fh = Math.hypot(fwd.x, fwd.y) || 1, fx = fwd.x / fh, fy = fwd.y / fh;
    const pw = m.pw || (m.pw = [0, 0, 0, 0]), A = m.wA || (m.wA = new Float32Array(20));
    const wk = this.waterK;                       // fewer drops per wheel when many cars are splashing at once (the pool is shared)
    for (let k = 0; k < 4; k++) {
      if (c.wc && c.wc[k] === false) { pw[k] = 0; continue; }
      const front = k < 2, ly = k & 1 ? -0.8 : 0.8, lx = front ? 1.25 : -1.28;
      w.set(lx, ly, -0.58).applyQuaternion(q).add(P);
      const cx = w.x, cy = w.y, cz = w.z, rx = cx - P.x, ry = cy - P.y;
      const dv = this.puddleAt(cx, cy, c.surf, c.s == null ? null : c.s + lx, c.lat == null ? null : c.lat + ly, cz);
      const D = smooth(0.2, 0.7, dv);              // a film is nothing; a puddle you can see into splashes
      pw[k] = D;
      if (D < 0.04) continue;
      // the wheel's velocity over the ground, and the way the tyre points (steered at the front)
      const vgx = vw.x - om * ry, vgy = vw.y + om * rx, Vs = Math.hypot(vgx, vgy);
      const st = front ? (c.st || 0) : 0, cs = Math.cos(st), sn = Math.sin(st);
      const ex = fx * cs - fy * sn, ey = fx * sn + fy * cs, nx = -ey, ny = ex;
      const vr = vgx * ex + vgy * ey, vs = vgx * nx + vgy * ny;
      const ux = Vs > 0.5 ? vgx / Vs : ex, uy = Vs > 0.5 ? vgy / Vs : ey;
      const spd = Math.sqrt(smooth(1.5, 26, Vs)), Vk = Math.min(Vs, 45), gz = cz - 0.05, pz = cz + 0.03;
      if (Vs < 1.2) continue;
      let tb;
      // ---- side sheets: out of both flanks of the tyre, ahead along the way it travels
      A[k] += (80 + 900 * spd) * Math.pow(D, 1.3) * (front ? 1 : 0.7) * lod * wk * dt;
      while (A[k] >= 1) {
        A[k] -= 1;
        const sd = R() < 0.5 ? 1 : -1, ah = 0.1 + 0.3 * R(), out = (0.9 + Vk * (0.1 + 0.17 * R())) * (0.6 + 0.5 * D), ahead = Vk * ah * (front ? 1 : 0.5);
        const vx = ux * ahead + nx * sd * out, vy = uy * ahead + ny * sd * out;
        tb = R() * dt;
        this.drop(cx + ux * (0.1 + 0.25 * R()) + nx * sd * 0.12 - vgx * tb, cy + uy * (0.1 + 0.25 * R()) + ny * sd * 0.12 - vgy * tb, pz, vx, vy, 0.4 + R() * (0.7 + 0.05 * Vk), gz);
      }
      // ---- the tread throw (the rears most): up and back relative to the car, a fraction of the tread's own velocity
      A[4 + k] += (front ? 0.2 : 1) * (560 * Math.pow(spd, 1.2) + 20) * D * lod * wk * dt;
      while (A[4 + k] >= 1) {
        A[4 + k] -= 1;
        const ang = 0.2 + 0.7 * R(), eff = 0.3 + 0.3 * R(), sg = vr >= 0 ? 1 : -1;
        const ve = vr * (1 - Math.cos(ang)) * eff, vz = Math.abs(vr) * Math.sin(ang) * eff * (0.8 + 0.4 * R()), jl = (R() - 0.5) * (0.8 + 0.05 * Vk), je = (R() - 0.5) * (0.8 + 0.03 * Vk);
        tb = R() * dt;
        this.drop(cx - ex * sg * (0.2 + 0.12 * R()) + nx * (R() - 0.5) * 0.14 - vgx * tb, cy - ey * sg * (0.2 + 0.12 * R()) + ny * (R() - 0.5) * 0.14 - vgy * tb, pz + 0.05,
          ex * (ve + je) + nx * (vs * 0.8 + jl), ey * (ve + je) + ny * (vs * 0.8 + jl), vz + 0.3 * R(), gz);
      }
      // ---- the bow wave: ahead of a front tyre, only in deep water, mostly at moderate speed
      if (front) {
        A[8 + k] += 140 * Math.pow(D, 2.2) * smooth(2.5, 10, Vs) * (1 - 0.55 * spd) * lod * wk * dt;
        while (A[8 + k] >= 1) {
          A[8 + k] -= 1;
          const ah = Vk * (0.3 + 0.4 * R()), sx = (R() - 0.5) * 2.4;
          tb = R() * dt;
          this.drop(cx + ux * (0.35 + 0.15 * R()) + nx * (R() - 0.5) * 0.4 - vgx * tb, cy + uy * (0.35 + 0.15 * R()) + ny * (R() - 0.5) * 0.4 - vgy * tb, pz, ux * ah + nx * sx, uy * ah + ny * sx, 1.2 + R() * (1.2 + 0.05 * Vk) * (0.5 + 0.5 * D), gz);
        }
      }
      // ---- aerated foam at the flanks and the mist left hanging behind the tread: soft, translucent, drifting with the wind
      A[12 + k] += D * (14 + 110 * spd) * lod * wk * dt;
      while (A[12 + k] >= 1) {
        A[12 + k] -= 1;
        const sd = R() < 0.5 ? 1 : -1, j = R();
        tb = R() * dt;
        this.emit(cx + nx * sd * 0.2 - vgx * tb, cy + ny * sd * 0.2 - vgy * tb, pz + 0.04, ux * Vk * 0.12 * j + nx * sd * (0.6 + 0.09 * Vk * j), uy * Vk * 0.12 * j + ny * sd * (0.6 + 0.09 * Vk * j), 0.4 + 0.5 * R(),
          WATER, { size: (0.08 + R() * 0.1) * big, grow: (0.6 + 1.4 * spd) * big, life: 0.3 + R() * 0.35, alpha: 0.14 + 0.18 * D, gz: gz - 0.05 });
      }
      A[16 + k] += D * (14 + 200 * spd) * (front ? 0.5 : 1) * lod * wk * dt;
      while (A[16 + k] >= 1) {
        A[16 + k] -= 1;
        tb = R() * dt;
        this.emit(cx - vgx * tb, cy - vgy * tb, pz + 0.1, vgx * 0.2 + nx * (R() - 0.5) * 1.6, vgy * 0.2 + ny * (R() - 0.5) * 1.6, 0.5 + R() * (0.4 + 0.9 * spd),
          WATER, { size: (0.06 + R() * 0.08) * big, grow: (0.6 + 1.3 * spd) * big, life: 0.6 + R() * 0.8, alpha: 0.1 + 0.14 * D, gz: gz - 0.05 });
      }
    }
  }

  // ---------------------------------------------------------------- per frame
  update(dt, camera, sun, hemi, fog, renderer) {
    this.t += dt; this.frame++;
    const u = this.mat.uniforms;
    if (camera) {
      this.cam.copy(camera.position);
      const h = renderer ? renderer.domElement.height : 900;
      u.uScale.value = h / (2 * Math.tan((camera.fov * Math.PI / 180) / 2));
      u.uView.value.set(renderer ? renderer.domElement.width : 1600, h);
    }
    if (sun) {
      u.uSunDir.value.copy(sun.position).sub(sun.target.position).normalize();
      u.uSun.value.copy(sun.color).multiplyScalar(sun.intensity / Math.PI);
    }
    if (hemi) u.uAmb.value.copy(hemi.color).multiplyScalar(hemi.intensity / Math.PI * 0.8).lerp(hemi.groundColor, 0.0);
    if (fog) { u.uFogCol.value.copy(fog.color); u.uFog.value.set(fog.near, fog.far); }
    // the wind: a slowly turning breeze with gusts
    const ang = 0.6 + 0.7 * Math.sin(this.t * 0.043) + 0.25 * Math.sin(this.t * 0.17), spd = 1.3 + 0.9 * Math.sin(this.t * 0.07 + 1) + 0.5 * Math.sin(this.t * 0.31);
    const wx = Math.cos(ang) * Math.max(0.3, spd) + this.windW[0] * 0.35, wy = Math.sin(ang) * Math.max(0.3, spd) + this.windW[1] * 0.35;
    const ww = this.windW, N = this.N, pos = this.pos, vel = this.vel, life = this.life, info = this.info;
    const relax = 1 - Math.exp(-dt * 1.5), rise = Math.exp(-dt * 1.7);
    const live = this.live; live.length = 0;
    const full = (this.sortT -= dt) <= 0;           // a full depth sort a few times a second; between them the order is kept
    let nw = 0;
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const k = 3 * i, f = Math.max(0, life[i] / this.max[i]);
      if (this.kind[i] === 1) {
        vel[k + 2] -= 9.8 * dt;
        if (this.wat[i]) {
          // a small drop is slowed by the air in a fraction of a second (time constant tau, held in grow; quicker the faster it goes),
          // falls at its terminal speed and is carried sideways by the wind
          const vx = vel[k], vy = vel[k + 1], vz = vel[k + 2];
          const dr = Math.min(0.9, dt * (1 + 0.05 * Math.sqrt(vx * vx + vy * vy + vz * vz)) / this.grow[i]);
          vel[k] += (wx * 0.6 - vx) * dr; vel[k + 1] += (wy * 0.6 - vy) * dr; vel[k + 2] -= vz * dr;
        }
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
        if (pos[k + 2] < this.gz[i] || life[i] <= 0) { life[i] = 0; info[4 * i + 1] = 0; continue; }
        info[4 * i + 1] = this.wat[i] && f < 0.2 ? this.a0[i] * f * 5 : this.a0[i]; nw++;
      } else {
        const h = Math.max(0, pos[k + 2] - this.gz[i]), wk = 0.35 + 0.65 * Math.min(1, h / 3);
        vel[k] += (wx * wk - vel[k]) * relax; vel[k + 1] += (wy * wk - vel[k + 1]) * relax;
        vel[k + 2] = vel[k + 2] * rise + (f > 0.25 ? 0.12 * dt : -0.04 * dt);
        pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
        const age = 1 - f;
        info[4 * i] = this.s0[i] + this.grow[i] * Math.pow(age, 0.62);
        info[4 * i + 1] = this.a0[i] * Math.min(1, age * 14) * Math.pow(f, 0.85);
        this.rot[i] += this.spin[i] * dt; info[4 * i + 2] = this.rot[i];
      }
      if (full && life[i] > 0) live.push(i);
    }
    this.waterK = Math.max(0.12, Math.min(1, 1 - (nw - 0.45 * this.NC) / (0.4 * this.NC)));
    // back to front. Sorting every particle every frame costs more than everything else here, so: a full sort every 0.15 s,
    // and in between the last order with the dead taken out and the newborn drawn last (on top, where new spray mostly is)
    const ix = this.index, inOrd = this.inOrd, born = this.born;
    let n = 0;
    if (full) {
      this.sortT = 0.15;
      const cx = this.cam.x, cy = this.cam.y, cz = this.cam.z, keys = this.keys;
      for (const i of live) { const dx = pos[3 * i] - cx, dy = pos[3 * i + 1] - cy, dz = pos[3 * i + 2] - cz; keys[i] = dx * dx + dy * dy + dz * dz; }
      live.sort((p, q) => keys[q] - keys[p]);
      inOrd.fill(0);
      for (n = 0; n < live.length; n++) { ix[n] = live[n]; inOrd[live[n]] = 1; }
    } else {
      for (let k = 0, c = this.count; k < c; k++) { const i = ix[k]; if (life[i] > 0) ix[n++] = i; else inOrd[i] = 0; }
      for (let k = 0; k < born.length; k++) { const i = born[k]; if (!inOrd[i] && life[i] > 0) { ix[n++] = i; inOrd[i] = 1; } }
    }
    const fresh = born.length > 0;
    born.length = 0;
    this.count = n;
    this.stats.live = n;
    this.geo.setDrawRange(0, n);
    const a = this.geo.attributes;
    a.position.needsUpdate = true; a.vel.needsUpdate = true; a.info.needsUpdate = true; this.geo.index.needsUpdate = true;
    if (fresh) { a.color.needsUpdate = true; a.gz.needsUpdate = true; }        // these two only change when a particle is born
  }
}
