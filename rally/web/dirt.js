// PITWALL Rally: mud, dust and scratches on the cars.
//
// Each car has a small state: MUD (0..1; only the mud surface adds it; wet and dark, it dries paler), a thin DUST film
// (0..1; gravel, dirt, verge, snow; always dry and pale, only low on the sills and behind the wheels, never reads as mud),
// a "spray" amount for splatter on the roof/bonnet (only after muddy landings) and the scratch list the server sends.
// The paint/trim/tyre/rim/metal materials get a shader layer (onBeforeCompile) with masks in the CAR's own frame:
//   - mud: a line that starts at the sills / wheel arches / lower doors and only climbs after a long time in deep mud,
//     with heavy build-up behind the wheels and on the rear bumper, broken up by noise; darker and glossier when wet;
//   - dust: a thin film low on the sills and behind the wheels;
//   - scratches (paint only): thin bright lines of primer / bare metal along the slide direction, drawn over the paint
//     and dents and under the mud and dust.
// It sits on top of what damage.js does (dents, scuffed vertex colours): it only mixes over the final diffuse colour.
//
// Every car has its own seed (from its id) for the noise offsets, spray fans, drip angles and lengths.
// world.js:  m.dirt = attachDirt(m, id)  when a car is built,   m.dirt.update(c, dt, groundColour)  every frame.
// Cleared (washed off over a few seconds) while the car is in the service park, and at once when damage.js restores the
// car (its dent list went from non-empty to empty = repaired); scratches clear with the server's list.
import * as THREE from "three";

// what each surface puts on a car. mud: only "mud" does. dust: a thin dry film, with a cap well under a coat.
const MUD_TINT = [0.31, 0.24, 0.16];           // the road's mud colour (world.js SURF_RGB.mud); wet mud = 0.25 of it, dried = 0.75
const DEPOSIT = {
  mud:      { mud: 0.014, col: [0.2, 0.15, 0.1], dust: 0.0 },
  verge:    { mud: 0, dust: 0.0075, cap: 0.30, col: [0.30, 0.26, 0.19] },
  dirt:     { mud: 0, dust: 0.0075, cap: 0.34, col: [0.34, 0.27, 0.20] },
  gravel:   { mud: 0, dust: 0.0065, cap: 0.30, col: [0.50, 0.45, 0.36] },
  snow:     { mud: 0, dust: 0.0080, cap: 0.30, col: [0.42, 0.44, 0.47] },
  snowbank: { mud: 0, dust: 0.0120, cap: 0.35, col: [0.50, 0.52, 0.56] },
  tarmac:   { mud: 0, dust: 0, cap: 0, col: [0.4, 0.4, 0.4] },
};
const MAX_SCR = 24;
const SKIP = new Set(["glass", "headlight", "brakelight", "interior"]);
const _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1);

const GLSL_NOISE = `
float dh31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float dvn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(dh31(i), dh31(i + vec3(1,0,0)), f.x), mix(dh31(i + vec3(0,1,0)), dh31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(dh31(i + vec3(0,0,1)), dh31(i + vec3(1,0,1)), f.x), mix(dh31(i + vec3(0,1,1)), dh31(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;

const GLSL_FUNCS = `
vec3 dPerturb(vec3 sp, vec3 sn, vec2 dH){
  vec3 sx = dFdx(sp), sy = dFdy(sp);
  vec3 r1 = cross(sy, sn), r2 = cross(sn, sx);
  float det = dot(sx, r1);
  vec3 grad = sign(det) * (dH.x * r1 + dH.y * r2);
  return normalize(abs(det) * sn - grad);
}
`;

function patch(mat, U, wheel, scr) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>
        uniform mat4 uCarInv; varying vec3 vDP; varying vec3 vDN;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        ${wheel ? "vDP = transformed; vDN = normal;" : "vDP = (uCarInv * (modelMatrix * vec4(transformed, 1.0))).xyz; vDN = normalize(mat3(uCarInv) * mat3(modelMatrix) * normal);"}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        uniform float uMud; uniform vec3 uMudL; uniform vec3 uWetL; uniform vec3 uSeedL[3]; uniform vec4 uStyle;
        uniform float uRain; uniform float uSlush; uniform float uSnowTop; uniform float uDust; uniform float uFDust; uniform vec3 uFDustCol; uniform float uSpray; uniform vec3 uMudCol; uniform vec3 uMudDry; uniform vec3 uDustCol; uniform vec3 uSeed;
        ${scr ? `uniform vec4 uScA[${MAX_SCR}]; uniform vec4 uScB[${MAX_SCR}]; uniform float uScN;` : ""}
        varying vec3 vDP; varying vec3 vDN;
        ${GLSL_NOISE}${GLSL_FUNCS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float scrM = 0.0, dirtCover = 0.0, mudH = 0.0, mudWet = 0.0;
        ${scr ? `
        if (uScN > 0.5) {
          for (int i = 0; i < ${MAX_SCR}; i++) {
            if (float(i) >= uScN) break;
            vec4 A = uScA[i], B = uScB[i];                      // A: position, length   B: direction, severity
            vec3 p = vDP - A.xyz;
            if (dot(p, p) > A.w * A.w * 0.7 + 0.01) continue;
            if (abs(dot(p, vDN)) > 0.07) continue;
            vec3 dir = B.xyz;
            vec3 bi = normalize(cross(dir, vDN) + vec3(1e-4));
            float al = dot(p, dir), pe = dot(p, bi);
            for (int k = 0; k < 4; k++) {
              if (float(k) > 1.0 + B.w * 3.0) break;
              float h1 = dh31(vec3(float(i) * 1.7, float(k) * 3.1, 2.3)), h2 = dh31(vec3(float(i) * 0.9, float(k) * 1.3, 7.1));
              float off = (float(k) - 1.0) * 0.032 + (h1 - 0.5) * 0.03;
              float len = A.w * (0.45 + 0.55 * h2), st = (h1 - 0.5) * A.w * 0.5;
              float t = (al - st) / len + 0.5;
              if (t < 0.0 || t > 1.0) continue;
              float wob = 0.004 * sin(al * 47.0 + h2 * 9.0) + 0.003 * (dvn(vec3(al * 25.0, pe * 8.0, h1 * 9.0)) - 0.5);
              float d = abs(pe - off + wob);
              float w = 0.0045 + 0.004 * h2;
              float taper = smoothstep(0.0, 0.18, t) * smoothstep(1.0, 0.55, t);
              float broken = smoothstep(0.25, 0.5, dvn(vec3(al * 38.0, h1 * 20.0, pe * 30.0)) + 0.35 * taper);
              float line = smoothstep(w * taper + 1e-4, w * 0.25, d) * broken * (0.55 + 0.45 * B.w);
              float halo = smoothstep(w * 4.0, w, d) * taper * 0.55;
              scrM = max(scrM, line);
              diffuseColor.rgb *= 1.0 - 0.3 * halo * (1.0 - line);          // chipped paint around the bare line
            }
          }
          vec3 bare = mix(vec3(0.42, 0.43, 0.45), vec3(0.78, 0.79, 0.8), step(0.5, dvn(vDP * 90.0)));
          diffuseColor.rgb = mix(diffuseColor.rgb, bare, clamp(scrM, 0.0, 1.0));
        }` : ""}
        if (uMud > 0.004 || uDust > 0.004 || uSpray > 0.004 || uFDust > 0.004 || uSnowTop > 0.004) {
          vec3 q = vDP + uSeed;
          float n1 = dvn(q * 2.3), n2 = dvn(q * 7.0 + 3.1), n3 = dvn(q * 29.0), n4 = dvn(q * 71.0);
          float cd = 0.0;
          ${wheel ? `
          float cmw = 0.0;
          for (int i = 0; i < 3; i++) {
            if (uMudL[i] < 0.004) continue;
            vec3 ql = vDP + uSeedL[i];
            float c = smoothstep(0.45, 0.62, min(1.0, uMudL[i] * 1.8) * 1.3 * (0.55 + 0.9 * dvn(ql * 2.3) + 0.35 * dvn(ql * 7.0)));
            vec3 lc = mix(uMudCol, uMudDry, (1.0 - uWetL[i]) * 0.8) * mix(0.8, 1.2, dvn(ql * 7.0));
            diffuseColor.rgb = mix(diffuseColor.rgb, lc, c * 0.96);
            dirtCover = max(dirtCover, c); mudWet = mix(mudWet, uWetL[i], c);
          }
          cd = smoothstep(0.4, 0.7, uDust * 1.6 * (0.55 + 0.9 * n1 + 0.35 * n2)) * 0.6;
          ` : `
          float h = clamp((vDP.z + 0.42) / 1.25, 0.0, 1.0);                // 0 at the sills, 1 at the roof
          float yy = abs(abs(vDP.y) - 0.9);
          float arch = exp(-yy * yy * 2.2);
          float bR = smoothstep(-0.7, -2.0, vDP.x);                        // behind the rear wheels: bumper, boot, rear quarters
          float bF = smoothstep(1.55, 0.2, vDP.x) * (1.0 - smoothstep(-0.2, -1.3, vDP.x));
          float nose = smoothstep(1.2, 2.1, vDP.x);
          float sideF = smoothstep(0.45, 0.8, abs(vDN.y));                 // door / fender faces
          // mud: stays at the sills, arches and lower doors; the line only climbs with a lot of it
          float top = 0.12 + 0.5 * pow(uMud, 1.5);
          float zone = 1.0 - smoothstep(top * 0.55, top, h);
          // spray fans thrown up and back from each wheel: densest at the arch, feathering into rays
          float side = vDP.y >= 0.0 ? 1.0 : -1.0, fan = 0.0, ring = 0.0;
          float fanTop = 0.22 + 0.5 * pow(uMud, 1.2);
          for (int k = 0; k < 2; k++) {
            float xw = k == 0 ? 1.25 : -1.28;
            float dx = xw - vDP.x, dz = vDP.z + 0.3;
            float r = length(vec2(dx, dz));
            float a = atan(dz, max(dx, 0.02));
            float ray = dvn(vec3(a * (7.0 + 5.0 * uStyle.z) + uSeed.x, side * 3.0 + float(k) * 5.0, uSeed.y));
            float dens = exp(-r * 0.85 / (0.5 + uMud)) * smoothstep(-0.05, 0.3, dx) * (0.3 + 0.7 * ray) * smoothstep(1.4, 0.35, a);
            fan = max(fan, dens * uStyle.z * (1.0 - smoothstep(fanTop * 0.6, fanTop, h)));
            ring = max(ring, exp(-pow((r - 0.47) / 0.06, 2.0)));          // the arch lip, kept clean by the flexing tyre
          }
          // rain slowly washes the top surfaces: streaks running back with the airflow
          float rainW = uRain * smoothstep(0.3, 0.85, vDN.z) * smoothstep(0.3, 0.7, dvn(vec3(vDP.x * 2.5, vDP.y * 28.0, vDP.z * 1.5 + uSeed.z)));
          float mm = (0.7 * zone + bR * zone * 0.9 + bF * arch * zone * 0.5 + nose * zone * 0.3 + fan * sideF * 0.9 + fan * bR * 0.5) * (0.75 + 0.5 * n1);
          // clean patches where the body flexes and sheds it
          float shed = smoothstep(0.62, 0.74, dvn(vDP * vec3(1.3, 1.3, 2.6) + uSeed.zxy));
          mm *= 1.0 - 0.8 * shed - 0.7 * ring * sideF;
          vec3 sx0 = vec3(0.0);
          for (int i = 0; i < 3; i++) {                                  // oldest layer first; newer mud lands on top of it
            float am = uMudL[i];
            if (am < 0.004) continue;
            vec3 ql = vDP + uSeedL[i];
            float nA = dvn(ql * 2.3), nB = dvn(ql * 7.0 + 3.1), nC = dvn(ql * 29.0);
            float a2 = min(1.0, am * 1.8), dry = 1.0 - uWetL[i];
            // runs: streaks that go back with the airflow and down with gravity, from the top of the layer's edge
            float streak = dvn(vec3((vDP.x + vDP.z * uStyle.x) * 24.0 + ql.y * 3.0, vDP.y * 24.0, vDP.z * 2.5 + ql.x));
            float run = smoothstep(0.62, 0.72, streak) * (1.0 - dry) * uStyle.y * (0.4 + nB);
            float t = mm * (0.25 + 1.1 * a2) * (0.75 + 0.5 * nA) + (nB - 0.5) * 0.4 * (0.4 + a2) - 0.3 + 0.2 * run * smoothstep(0.0, 0.3, mm);
            float c = smoothstep(0.0, 0.2, t);
            c = max(c, smoothstep(0.66, 0.74, nC * 0.7 + nB * 0.35) * smoothstep(0.1, 0.5, mm * a2 * 1.8));
            c *= 1.0 - 0.85 * rainW;
            // colour: wet and dark; older / drier mud goes pale at the edges and cracks
            float edge = 1.0 - smoothstep(0.15, 0.65, c);
            vec3 lc = mix(uMudCol, uMudDry, dry * 0.85) * mix(0.8, 1.2, nB) * (1.0 + 0.2 * (n4 - 0.5));
            lc = mix(lc, uMudDry * 1.1, edge * (0.25 + 0.6 * dry));
            float crack = smoothstep(0.05, 0.0, abs(dvn(ql * 34.0) - 0.5)) * smoothstep(0.3, 0.8, dry);
            lc *= 1.0 - 0.4 * crack;
            diffuseColor.rgb = mix(diffuseColor.rgb, lc, c * 0.96);
            // thick clumps of wet mud stand up from the surface
            mudH += (smoothstep(0.52, 0.74, dvn(ql * 6.0 + 9.0)) * 0.014 * (1.0 - 0.6 * dry) + 0.004) * c;
            dirtCover = max(dirtCover, c * (1.0 - 0.5 * crack));
            mudWet = mix(mudWet, uWetL[i], c);
          }
          // splatter on top surfaces only after many muddy landings
          float sp = smoothstep(0.3, 0.75, uSpray) * smoothstep(0.35, 0.8, vDN.z) * smoothstep(0.34, 0.72, n1 * 0.7 + n2 * 0.3) * smoothstep(0.52, 0.66, n4 * 0.55 + n3 * 0.5) * 0.85;
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(uMudCol, uMudDry, 0.3) * mix(0.8, 1.2, n2), sp);
          dirtCover = max(dirtCover, sp); mudH += sp * 0.006; mudWet = mix(mudWet, 0.5, sp);
          // dry dust: a thin film on the sills and behind the wheels
          float dz = 1.0 - smoothstep(0.1, 0.34, h);
          // dry dust collects at the FRONT (bumper, grille, bonnet, lamps, leading edges, mirrors, windscreen base), thins along the doors, only a trace at the back
          float fw = smoothstep(-1.6, 1.9, vDP.x); fw *= fw;
          float lead = clamp(vDN.x * 0.6 + vDN.z * 0.3, 0.0, 1.0);
          float roofCut = 1.0 - smoothstep(0.55, 0.9, h) * (1.0 - fw);
          float dm = (fw * (0.6 + 0.5 * lead) * roofCut + 0.35 * dz * (0.2 + 0.8 * fw) + 0.06 * bR * dz) * (0.7 + 0.6 * n1);
          cd = smoothstep(0.15, 0.55, dm * (0.35 + 1.5 * uDust) + (n2 - 0.5) * 0.3 - 0.25) * (0.55 + 0.35 * uSlush) * (1.0 - 0.85 * rainW);
          `}
          diffuseColor.rgb = mix(diffuseColor.rgb, uDustCol * mix(0.9, 1.1, n2), cd * (1.0 - dirtCover));
          ${wheel ? "" : `diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.88, 0.9, 0.94), uSnowTop * smoothstep(0.7, 0.95, vDN.z) * smoothstep(0.25, 0.55, n1 * 0.7 + n2 * 0.4));`}
          ${wheel ? "" : `
          // riding another car's dust: a fine film on the nose, bonnet and the faces that look forward
          float fm = smoothstep(0.3, 1.5, vDP.x) * smoothstep(-0.2, 0.5, vDN.x * 0.7 + vDN.z * 0.7);
          float cf = smoothstep(0.15, 0.65, fm * (0.4 + 1.5 * uFDust) + (n2 - 0.5) * 0.35 - 0.2) * 0.55;
          diffuseColor.rgb = mix(diffuseColor.rgb, uFDustCol * mix(0.9, 1.1, n3), cf * (1.0 - dirtCover));`}
        }`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.4, scrM);
        roughnessFactor = mix(roughnessFactor, mix(0.95, 0.42, mudWet * (0.5 + 0.5 * smoothstep(0.0, 0.012, mudH))), dirtCover);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, 0.75, scrM) * (1.0 - dirtCover);`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        normal = dPerturb(-vViewPosition, normal, vec2(dFdx(mudH), dFdy(mudH)));`);
  };
  mat.customProgramCacheKey = () => "cardirt" + (wheel ? "W" : "B") + (scr ? "S" : "");
  mat.needsUpdate = true;
}

function rng(seed) {                    // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

class CarDirt {
  constructor(m, id = 0) {
    this.m = m;
    this.rnd = rng(Math.imul((id | 0) + 1, 2654435761) ^ 0x9E3779B9);
    const r = this.rnd;
    this.mud = 0; this.dust = 0; this.spray = 0;
    this.L = [0, 1, 2].map(() => ({ amt: 0, wet: 0, born: 0, seed: new THREE.Vector3(r() * 60, r() * 60, r() * 60) }));
    this.cur = 0; this.clock = 0; this.wasMudSurf = false;
    this.src = new THREE.Vector3().fromArray(MUD_TINT);
    this.dustCol = new THREE.Vector3(0.4, 0.35, 0.28);
    this.snowTop = 0; this.slush = 0; this.rain = 0;
    this.fdust = 0; this.fCol = new THREE.Vector3(0.5, 0.45, 0.36);
    this.mudCol = new THREE.Vector3(); this.mudDry = new THREE.Vector3();
    this.scSig = "";
    this.U = {
      uMud: { value: 0 }, uMudL: { value: new THREE.Vector3() }, uWetL: { value: new THREE.Vector3() },
      uSeedL: { value: [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] },
      uStyle: { value: new THREE.Vector4(0.3 + r() * 0.9, 0.6 + r() * 1.2, 0.7 + r() * 0.7, 0) },
      uRain: { value: 0 }, uSlush: { value: 0 }, uSnowTop: { value: 0 }, uDust: { value: 0 }, uFDust: { value: 0 }, uFDustCol: { value: this.fCol }, uSpray: { value: 0 }, uDustCol: { value: this.dustCol }, uMudCol: { value: this.mudCol }, uMudDry: { value: this.mudDry },
      uSeed: { value: new THREE.Vector3(r() * 40, r() * 40, r() * 40) },
      uCarInv: { value: new THREE.Matrix4() },
      uScA: { value: Array.from({ length: MAX_SCR }, () => new THREE.Vector4()) },
      uScB: { value: Array.from({ length: MAX_SCR }, () => new THREE.Vector4()) },
      uScN: { value: 0 },
    };
    this.lastZ = null; this.vz = 0; this.wasAir = false; this.airT = 0; this.vzAir = 0; this.hadDents = false;
    const done = new Set(), wheelMeshes = new Set();
    for (const w of m.wheels || []) w.traverse((o) => { if (o.isMesh) wheelMeshes.add(o); });
    m.group.traverse((o) => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of ms) {
        if (done.has(mat) || !mat.isMeshStandardMaterial || SKIP.has(mat.name)) continue;
        if (mat.emissiveIntensity > 0.9 && mat.emissive.getHex() !== 0) continue;
        if (mat.roughness < 0.25 && mat.metalness > 0.4 && !mat.name) continue;      // the procedural glass
        done.add(mat);
        const paint = mat.name === "paint" || (!mat.name && mat.metalness === 0.25);
        patch(mat, this.U, wheelMeshes.has(o) && !this.bodyUses(m, mat, wheelMeshes), paint);
      }
    });
    this.push();
  }

  get amt() { return Math.max(this.mud, this.dust); }

  bodyUses(m, mat, wheelMeshes) {
    let used = false;
    m.group.traverse((o) => { if (o.isMesh && !wheelMeshes.has(o) && (o.material === mat || (Array.isArray(o.material) && o.material.includes(mat)))) used = true; });
    return used;
  }

  /** for tests: lay down `mud` over `layers` layers, all wet except the oldest ones */
  set(o) {
    if (o.mud != null) {
      const n = o.layers || 3;
      for (let i = 0; i < 3; i++) { const L = this.L[i]; L.amt = i < n ? o.mud / n : 0; L.wet = o.wet != null ? o.wet * (0.25 + 0.75 * (i + 1) / 3) : 0.8; L.born = i; }
      this.cur = 2;
    }
    for (const k of ["dust", "spray"]) if (o[k] != null) this[k] = o[k];
    if (o.src) this.src.set(o.src[0], o.src[1], o.src[2]);
    if (o.dustCol) this.dustCol.set(o.dustCol[0], o.dustCol[1], o.dustCol[2]);
    this.mud = this.L[0].amt + this.L[1].amt + this.L[2].amt;
    this.push();
  }

  clear() { for (const L of this.L) { L.amt = 0; L.wet = 0; } this.mud = this.dust = this.spray = this.fdust = 0; this.push(); }

  total() { return this.L[0].amt + this.L[1].amt + this.L[2].amt; }

  scaleMud(k) { for (const L of this.L) L.amt *= k; this.mud = this.total(); }

  push() {
    const U = this.U;
    U.uMud.value = this.mud; U.uDust.value = this.dust; U.uFDust.value = this.fdust; U.uRain.value = this.rain; U.uSlush.value = this.slush; U.uSnowTop.value = this.snowTop; U.uSpray.value = this.spray;
    // layers oldest -> newest, so newer splatter is drawn over older
    const ord = [0, 1, 2].sort((a, b) => this.L[a].born - this.L[b].born);
    ord.forEach((li, k) => {
      const L = this.L[li];
      U.uMudL.value.setComponent(k, L.amt); U.uWetL.value.setComponent(k, L.wet); U.uSeedL.value[k].copy(L.seed);
    });
    this.mudCol.copy(this.src).multiplyScalar(0.25);
    this.mudDry.copy(this.src).multiplyScalar(0.75);
  }

  addDust(d, a, tint, capK = 1) {
    const room = Math.max(0, d.cap * capK - this.dust);
    a = Math.min(a, room);
    if (a <= 0) return;
    const k = a / (this.dust + a);
    for (let i = 0; i < 3; i++) {
      const target = tint ? d.col[i] * 0.5 + Math.min(0.8, tint[i] * 1.6) * 0.5 : d.col[i];
      this.dustCol.setComponent(i, this.dustCol.getComponent(i) + (target - this.dustCol.getComponent(i)) * k);
    }
    this.dust += a;
  }

  nextLayer() {
    this.clock++;
    this.cur = (this.cur + 1) % 3;
    const L = this.L[this.cur];
    if (L.amt < 0.02) { L.amt = 0; L.wet = 0; L.born = this.clock; L.seed.set(this.rnd() * 60, this.rnd() * 60, this.rnd() * 60); }
  }

  addMud(a, cap = 0.9) {
    a = Math.min(a, Math.max(0, cap - this.mud));
    if (a <= 0) return;
    const L = this.L[this.cur];
    L.wet += (1 - L.wet) * Math.min(1, a / (L.amt + a));
    L.amt += a; this.mud += a;
    if (L.amt > 0.26) this.nextLayer();
  }

  tintMud(tint, dt) { for (let i = 0; i < 3; i++) this.src.setComponent(i, this.src.getComponent(i) + (tint[i] - this.src.getComponent(i)) * Math.min(1, dt * 0.8)); }

  syncScratches(c) {
    const sc = c.scratches || [];
    const last = sc.length ? sc[sc.length - 1].join(",") : "";
    const sig = sc.length + "|" + last;
    if (sig === this.scSig) return;
    this.scSig = sig;
    const n = Math.min(MAX_SCR, sc.length), U = this.U;
    for (let i = 0; i < n; i++) {
      const s = sc[i];            // [bx, by, bz, dx, dy, dz, length, severity]
      U.uScA.value[i].set(s[0], s[1], s[2], s[6]);
      U.uScB.value[i].set(s[3], s[4], s[5], s[7]);
    }
    U.uScN.value = n;
  }

  update(c, dt, tint, inDust = 0, wx = null) {
    const wet = Math.min(1, Math.max(0, wx ? wx.wetness || 0 : 0)), rain = wx ? Math.min(1, wx.rain || 0) : 0, snowW = wx ? Math.min(1, wx.snow || 0) : 0;
    const g = this.m.group;
    _m.compose(g.position, g.quaternion, _one);
    this.U.uCarInv.value.copy(_m).invert();
    this.syncScratches(c);
    if (!(dt > 0)) return;
    const dam = this.m.dam;
    // repaired / serviced: the dent list went from some to none, or the car is in the service park
    const dents = dam && dam.applied ? dam.applied.length : 0;
    const wash = c.status === "repair" || c.status === "service";
    if ((this.hadDents && dents === 0) || wash) {
      if (this.hadDents && dents === 0 && !wash) { this.clear(); }
      else { this.scaleMud(Math.max(0, 1 - dt / 4 / Math.max(0.05, this.mud))); this.dust = Math.max(0, this.dust - dt / 4); this.fdust = Math.max(0, this.fdust - dt / 4); this.spray = Math.max(0, this.spray - dt / 2); }
    }
    this.hadDents = dents > 0;
    const vzNow = this.lastZ != null ? (c.z - this.lastZ) / dt : 0;
    this.vz += (vzNow - this.vz) * Math.min(1, dt * 12);
    this.lastZ = c.z;
    const sdp = wx ? Math.min(1, wx.snow_depth || 0) : 0, snowGround = sdp > 0.3 && c.surf !== "snowbank";      // snow lying over the road counts as snow
    const d = snowGround ? DEPOSIT.snow : (DEPOSIT[c.surf] || DEPOSIT.verge);
    const isMud = d.mud > 0;
    const v = c.v || 0;
    if (isMud && !this.wasMudSurf) this.nextLayer();             // a new stretch of mud is a new layer
    this.wasMudSurf = isMud;
    if (c.air) { this.airT += dt; this.vzAir = this.vz; }
    if (!c.air && this.wasAir) {
      const hit = Math.max(0, -this.vzAir), air = this.airT;
      if (hit > 1.2 || air > 0.25) {
        if (isMud) {                      // a muddy landing: a little more mud (a fresh layer), and the splatter that only builds with many
          this.nextLayer();
          this.addMud(Math.min(0.06, hit * 0.005 + air * 0.01));
          this.spray = Math.min(1, this.spray + Math.min(0.12, hit * 0.01 + air * 0.02));
        } else if (d.dust > 0) this.addDust(d, Math.min(0.05, hit * 0.004 + air * 0.008), tint);
      }
      this.airT = 0;
    }
    if (!c.air && !this.wasAir) this.airT = 0;
    this.wasAir = !!c.air;
    if (!c.air && v > 2) {
      const slide = 1 + 1.2 * Math.min(1, (c.slip || 0) / 14) + (c.sl ? 0.5 : 0), sp = Math.min(1, v / 18);
      const snowy = c.surf === "snow" || c.surf === "snowbank" || snowGround;
      if (isMud) { this.addMud(d.mud * (1 + 1.6 * wet) * sp * slide * dt, 0.97); if (tint) this.tintMud(tint, dt); }
      else if (d.dust > 0 && !snowy && wet > 0.25) {          // wet gravel / dirt: real wet grime and spray, dark and glossy
        this.addMud(0.02 * wet * sp * slide * dt, 0.62);
        if (tint) this.tintMud(tint, dt);
      } else {
        if (d.dust > 0) this.addDust(d, d.dust * (snowy ? 2.2 : 1) * sp * slide * dt, tint, snowy ? 2.2 : 1);
        // off the mud the mud flakes off and dries; tarmac scrubs dust off too
        const k = Math.min(1, v / 20) * dt;
        if (this.mud > 0 && wet < 0.25) this.scaleMud(Math.max(0, 1 - 0.04 * k / Math.max(0.05, this.mud)));
        this.spray = Math.max(0, this.spray - 0.004 * k);
        if (!d.dust) this.dust = Math.max(0, this.dust - 0.004 * k);
      }
    }
    // behind another car on loose ground: a fine dry film on the front, in the colour of the road; it blows off in clean air
    if (inDust > 0 && d.dust > 0 && v > 6) {
      const col = tint || d.col;
      for (let i = 0; i < 3; i++) this.fCol.setComponent(i, this.fCol.getComponent(i) + (Math.min(0.85, col[i] * 1.25) - this.fCol.getComponent(i)) * Math.min(1, dt * 0.5));
      this.fdust = Math.min(0.5, this.fdust + 0.03 * inDust * Math.min(1, v / 20) * dt);
    } else this.fdust = Math.max(0, this.fdust - dt * 0.004 * Math.min(1, v / 20 + 0.2));
    // weather: snowfall settles on the flat top surfaces (and blows off at speed), rain washes the tops
    this.rain += (rain - this.rain) * Math.min(1, dt);
    const slushT = (c.surf === "snow" || c.surf === "snowbank" || snowW > 0.1 || sdp > 0.3) ? 1 : 0;
    this.slush += (slushT - this.slush) * Math.min(1, dt * 0.5);
    if (snowW > 0.1) this.snowTop = Math.min(0.55, this.snowTop + 0.01 * snowW * dt);
    this.snowTop = Math.max(0, this.snowTop - dt * (0.012 * Math.min(1, v / 20) + 0.003 * rain + (snowW > 0.1 ? 0 : 0.002)));
    this.spray = Math.max(0, this.spray - dt * (0.003 + 0.02 * rain));
    if (rain > 0.1) this.dust = Math.max(0, this.dust - dt * 0.004 * rain);
    for (const L of this.L) L.wet *= Math.exp(-dt / (isMud ? 150 : 60));          // mud dries out, quicker off the mud
    this.push();
  }
}

export function attachDirt(m, id) { return new CarDirt(m, id); }
