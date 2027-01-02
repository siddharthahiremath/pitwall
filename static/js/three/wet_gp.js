// Wet-race look for the GP view: what a night race in the rain looks like on TV.
//  - spray: every car on a wet track drags a dome of white mist off its tyres and diffuser (it rises steeply behind the
//    rear wheels, then hangs over the track as a long fog bank), full of droplets: fountains off the rear tyres, fans off
//    the fronts, a V-shaped bow wake along the ground. The rain light lights it red, the floodlights light it white.
//    How much depends on standing water and speed: a drying track throws less, a crawling car almost none.
//  - rain: three layers of streaks (near the lens, mid, far) drawn the way a camera sees them, as the smear each drop
//    leaves during the shutter, so they slant in a tracking shot and fly out of the vanishing point from an onboard.
//  - a wet track reflects: a planar mirror render of the scene, smeared into the long vertical streaks wet tarmac makes
//    of every light, broken up by the rough surface and by rain rings, sharper in puddles. The racing line dries first.
//  - a lens: depth of field focused on the car being followed (hexagonal bokeh on the lights behind it).
// The particles are stateless: each one is a birth record (where, when, how fast) in a ring buffer, and the vertex
// shader works out where it is now, so the CPU only writes the few dozen born each frame. The mist is drawn into a
// half-resolution buffer and laid over the frame after the scene (soft against the depth buffer, no hard cuts).
// Everything is driven by the smoothed weather the view already keeps (WX.rain / WX.wet in view3d.js).
import * as THREE from "three";
import { Pass, FullScreenQuad } from "three/addons/postprocessing/Pass.js";

const PLANE_Y = 0.02;                       // the track surface (strip() lays the asphalt at 0.02)
const R_LIGHT = [-2.78, 0.5];               // rain light, car frame: [ahead, height]  (NOVA: mid-wheelbase at -0.25, rear axle at -2.05)
export const HEAD_LIGHT = [2.57, 0.205, 0.13];   // wet-weather front lights: [ahead, height, half the gap between the two]
const NL = 6;                               // rain lights that light the spray (the cars nearest the camera)
const smooth01 = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const CULL = "{ gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }";

// ------------------------------------------------------------------ textures
function puffAtlas() {   // 2x2 soft, lumpy puffs (density in every channel)
  const N = 256, c = document.createElement("canvas"); c.width = c.height = N * 2;
  const x = c.getContext("2d");
  let seed = 7; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * N, oy = (k >> 1) * N;
    x.save(); x.beginPath(); x.rect(ox, oy, N, N); x.clip();
    for (let i = 0; i < 90; i++) {
      const a = R() * Math.PI * 2, d = Math.pow(R(), 0.7) * N * 0.27, r = N * (i < 18 ? 0.17 + R() * 0.13 : 0.05 + R() * 0.1);
      const px = ox + N / 2 + Math.cos(a) * d, py = oy + N / 2 + Math.sin(a) * d * 0.9;
      const g = x.createRadialGradient(px, py, 0, px, py, r);
      g.addColorStop(0, `rgba(255,255,255,${0.14 + R() * 0.14})`); g.addColorStop(0.55, `rgba(255,255,255,${0.05 + R() * 0.04})`); g.addColorStop(1, "rgba(255,255,255,0)");
      x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
    }
    x.restore();
  }
  // overall round falloff so no puff ever shows its square
  const img = x.getImageData(0, 0, N * 2, N * 2), d = img.data;
  for (let y = 0; y < N * 2; y++) for (let i = 0; i < N * 2; i++) {
    const u = (i % N) / N - 0.5, v = (y % N) / N - 0.5, r = Math.hypot(u, v) * 2, f = Math.max(0, 1 - r) ** 1.3;
    const o = (y * N * 2 + i) * 4, val = Math.min(255, 255 * Math.pow(d[o + 3] / 255, 1.15) * f * 1.7);   // billows of spray, not a smooth fog
    d[o] = d[o + 1] = d[o + 2] = val; d[o + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; return t;
}
const quadGeo = (N, attrs) => {   // an instanced unit quad with the given per-instance attributes {name: itemSize}
  const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1), out = { g };
  g.index = q.index; g.setAttribute("position", q.attributes.position); g.setAttribute("uv", q.attributes.uv);
  for (const [k, n] of Object.entries(attrs)) { const a = new THREE.InstancedBufferAttribute(new Float32Array(N * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); out[k] = a; }
  g.instanceCount = N;
  return out;
};
const FSQ_VERT = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

// ------------------------------------------------------------------ the module
export function createWet({ renderer, camera, mobile = false, night = true }) {
  const U = {   // shared with every patched ground material
    tWetRefl: { value: null }, tWetStreak: { value: null }, wetReflMat: { value: new THREE.Matrix4() }, uWetAmt: { value: 0 }, uWetRain: { value: 0 },
    uWetTime: { value: 0 }, uWetReflOn: { value: 0 }, uWetReflK: { value: night ? 1 : 0.45 },   // (a bright day sky would whitewash the track)
  };
  const CU = {   // what every screen-space particle shader needs to know about the camera and the frame
    uTime: { value: 0 }, uDt: { value: 0.016 }, uPrevVP: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2(1, 1) }, uProj: { value: 900 },
    uDepth: { value: null }, uFocusInv: { value: 0.05 }, uCocK: { value: 0 }, uMaxCoc: { value: 0 }, uCamD: { value: new THREE.Vector3() }, uCamR: { value: new THREE.Matrix3() },
    uLP: { value: new Float32Array(NL * 3) }, uLC: { value: new Float32Array(NL * 3) },
  };
  const W = { U, mats: [], reflScale: mobile ? 0 : 0.5, mistScale: mobile ? 0.34 : 0.5, rateK: mobile ? 0.35 : 1, dofTaps: mobile ? 0 : 40, grain: !mobile,
    focus: { dist: 20, aperture: 0 }, size: new THREE.Vector2(1, 1) };
  const T0 = { v: performance.now() / 1000 };   // particle clock: seconds since here (re-based now and then: a float32 only holds so many)

  // ---------------------------------------------------------------- linear depth, copied out of the frame's depth buffer
  const depthRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false });
  CU.uDepth.value = depthRT.texture;
  class DepthPass extends Pass {
    constructor() {
      super(); this.needsSwap = false;
      this.fsq = new FullScreenQuad(new THREE.ShaderMaterial({
        uniforms: { tDepth: { value: null }, near: { value: 0.1 }, far: { value: 9000 } }, vertexShader: FSQ_VERT,
        fragmentShader: "uniform sampler2D tDepth; uniform float near, far; varying vec2 vUv; void main(){ float d = texture2D(tDepth, vUv).x; gl_FragColor = vec4(min(60000.0, near * far / (far - d * (far - near))), 0.0, 0.0, 1.0); }",
        depthTest: false, depthWrite: false,
      }));
    }
    setSize(w, h) { depthRT.setSize(w, h); }
    render(r, writeBuffer, readBuffer) {
      const u = this.fsq.material.uniforms;
      u.tDepth.value = readBuffer.depthTexture; u.near.value = camera.near; u.far.value = camera.far;
      r.setRenderTarget(depthRT); this.fsq.render(r);
    }
  }
  W.depthPass = new DepthPass();

  // ---------------------------------------------------------------- spray: mist billboards (their own scene, drawn at part resolution)
  const MIST = mobile ? 1400 : 12000;
  const mistScene = new THREE.Scene(), fxScene = new THREE.Scene();
  const mist = (() => {
    const q = quadGeo(MIST, { aP0: 3, aV0: 3, aT: 4, aQ: 4, aK: 4 });
    const m = new THREE.ShaderMaterial({
      defines: { NL },
      uniforms: { uTime: CU.uTime, uMap: { value: puffAtlas() }, uDepth: CU.uDepth, uInvRes: { value: new THREE.Vector2(1, 1) }, uLP: CU.uLP, uLC: CU.uLC,
        uAmb: { value: new THREE.Color(1, 1, 1) }, uFogCol: { value: new THREE.Color() }, uFogD: { value: 0 }, uSoftOn: { value: 1 }, uClear: { value: new THREE.Vector4(0, 0, -10, 1) },
        uDt: CU.uDt, uProj: CU.uProj, uPrevVP: CU.uPrevVP, uRes: CU.uRes, uBlur: { value: 1 / 70 } },
      // aT: born, life, size at birth, size grown   aQ: opacity, turn, spin, which puff (+ 4 x how grainy)   aK: drag along, drag up, drift up m/s, growth rate
      vertexShader: `attribute vec3 aP0; attribute vec3 aV0; attribute vec4 aT; attribute vec4 aQ; attribute vec4 aK;
        uniform float uTime, uDt, uProj, uBlur; uniform vec3 uLP[NL]; uniform vec3 uLC[NL]; uniform vec3 uAmb; uniform vec4 uClear; uniform mat4 uPrevVP; uniform vec2 uRes;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vUp; varying float vA; varying vec3 vBase; varying vec3 vGlow; varying float vZ; varying float vSoft; varying float vDist; varying float vLitK;
        vec3 posAt(float age) {
          float eh = (1.0 - exp(-aK.x * age)) / aK.x, ev = (1.0 - exp(-aK.y * age)) / aK.y;
          return aP0 + vec3(aV0.x * eh, aV0.y * ev + aK.z * age, aV0.z * eh);
        }
        void main(){
          float age = uTime - aT.x;
          if (age < 0.0 || age >= aT.y) ${CULL}
          float k = age / aT.y;
          vec3 c = posAt(age);
          float size = mix(aT.z, aT.w, 1.0 - exp(-aK.w * age));
          c.y = max(c.y, size * 0.2);                                              // it billows along the ground, never through it
          vec4 mv = viewMatrix * vec4(c, 1.0);
          float z = -mv.z;
          float a = aQ.x * pow(aT.z / size, 0.92) * smoothstep(0.0, 0.05, age) * pow(max(0.0, 1.0 - smoothstep(0.08, 1.0, k)), 1.6);   // thins as it spreads, and as it rains out
          a *= smoothstep(size * 0.3, size * 1.05, z);                             // soft at the lens
          if (uClear.w < 1.0) {                                                    // looking along the road (a chase camera, a long lens): a thinner tunnel from the lens to its car, or there is nothing to watch
            vec3 ax = normalize(uClear.xyz); float along = dot(mv.xyz, ax); vec3 od = mv.xyz - ax * along; float off = length(vec2(od.x, od.y > 0.0 ? od.y * 2.2 : od.y));
            a *= mix(uClear.w, 1.0, max(smoothstep(1.2, 4.5, off), smoothstep(-3.0, 1.5, along - length(uClear.xyz))));
          }
          if (!(a >= 0.002)) ${CULL}
          float rot = aQ.y + aQ.z * age, cr = cos(rot), sr = sin(rot);
          vec2 q = mat2(cr, sr, -sr, cr) * position.xy * size;
          // motion blur: fresh spray is moving fast across the picture, so each puff is smeared along the way it went
          vec4 c1 = projectionMatrix * mv;
          if (uBlur > 0.0) {
            vec3 pp = posAt(max(0.0, age - uDt)); pp.y = max(pp.y, size * 0.2);
            vec4 c0 = uPrevVP * vec4(pp, 1.0);
            if (c0.w > 0.05 && c1.w > 0.05) {
              vec2 mpx = (c1.xy / c1.w - c0.xy / c0.w) * 0.5 * uRes * (uBlur / max(uDt, 0.001));
              float len = length(mpx), spx = max(2.0, size * uProj / c1.w);
              if (len > 0.5) { float st = min(1.6, len / spx) * (1.0 - smoothstep(0.15, 0.9, age)); vec2 dir = mpx / len; q += dir * dot(q, dir) * st; a /= 1.0 + 0.5 * st; }
            }
          }
          mv.xy += q;
          gl_Position = projectionMatrix * mv;
          vUv = uv; float pv = mod(aQ.w, 4.0); vCell = vec2(mod(pv, 2.0), floor(pv * 0.5));
          vUp = vec2(sr, cr) * 0.08; vLitK = 1.0 - abs(viewMatrix[1][2]);          // which way is up on screen, in the puff's own turned picture
          // the rain lights: worked out at each corner, so the red falls off across a puff instead of colouring it whole
          vec3 wc = c + (vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]) * q.x + vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]) * q.y) * 0.8;
          vec3 glow = vec3(0.0);
          for (int i = 0; i < NL; i++) { vec3 d = uLP[i] - wc; glow += uLC[i] / (1.0 + dot(d, d) * 2.2); }
          vGlow = glow; vBase = uAmb * (0.7 + 0.3 * smoothstep(0.15, 3.0, c.y));   // the floodlights reach the top of the plume; what hugs the ground is greyer
          vBase *= 1.0 + 0.4 * max(0.0, floor(aQ.w * 0.25 + 0.01) - 1.0);          // (but a sheet of solid water thrown off a tyre is the whitest thing there)
          vA = a; vZ = z; vSoft = max(0.3, size * 0.32); vDist = length(mv.xyz);
        }`,
      fragmentShader: `uniform sampler2D uMap; uniform sampler2D uDepth; uniform vec2 uInvRes; uniform vec3 uFogCol; uniform float uFogD, uSoftOn;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vUp; varying float vA; varying vec3 vBase; varying vec3 vGlow; varying float vZ; varying float vSoft; varying float vDist; varying float vLitK;
        void main(){
          float d0 = texture2D(uMap, (vUv + vCell) * 0.5).r;
          float a = d0 * vA;
          if (uSoftOn > 0.5) a *= clamp((texture2D(uDepth, gl_FragCoord.xy * uInvRes).r - vZ) / vSoft + 0.5, 0.0, 1.0);   // melts into whatever it meets
          if (!(a >= 0.003)) discard;
          float d1 = texture2D(uMap, (clamp(vUv + vUp, 0.01, 0.99) + vCell) * 0.5).r;
          float lit = clamp(0.74 + (d0 - d1) * 2.2 * vLitK, 0.5, 1.25);            // lit from above: the top of every billow catches the floodlights
          vec3 col = vBase * lit + vGlow * (0.55 + 0.45 * d0);
          col = mix(col, uFogCol, (1.0 - exp(-uFogD * uFogD * vDist * vDist)) * 0.85);
          gl_FragColor = vec4(col * a, a);
        }`,
      transparent: true, depthTest: false, depthWrite: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    });
    const mesh = new THREE.Mesh(q.g, m); mesh.frustumCulled = false;
    mistScene.add(mesh);
    return { mesh, m, P0: q.aP0, V0: q.aV0, T: q.aT, Q: q.aQ, K: q.aK, head: 0, n: 0, from: 0, until: -1 };
  })();
  const mistRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });

  // ---------------------------------------------------------------- spray: the grain. Spray is not smoke, it is millions of fine drops, and where it is
  // fresh and thick a camera sees them. So the same puffs are drawn a second time at full resolution, each one as a field of pin-point
  // drops that travels with it (a short dash each, along the way the puff is moving across the picture).
  const grain = (() => {
    const m = new THREE.ShaderMaterial({
      defines: { NL },
      uniforms: { uTime: CU.uTime, uMap: mist.m.uniforms.uMap, uDepth: CU.uDepth, uRes: CU.uRes, uProj: CU.uProj, uDt: CU.uDt, uPrevVP: CU.uPrevVP, uLP: CU.uLP, uLC: CU.uLC,
        uCol: { value: new THREE.Color(1, 1, 1) }, uClear: mist.m.uniforms.uClear, uCell: { value: 7 }, uShutter: { value: 1 / 105 }, uAmt: { value: 0.8 },
        uCocK: CU.uCocK, uFocusInv: CU.uFocusInv, uMaxCoc: CU.uMaxCoc, uLens: { value: 0 } },
      vertexShader: `attribute vec3 aP0; attribute vec3 aV0; attribute vec4 aT; attribute vec4 aQ; attribute vec4 aK;
        uniform float uTime, uDt, uProj, uCell, uShutter, uAmt, uCocK, uFocusInv, uMaxCoc, uLens; uniform vec3 uLP[NL]; uniform vec3 uLC[NL]; uniform vec3 uCol; uniform vec4 uClear; uniform mat4 uPrevVP; uniform vec2 uRes;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vG; varying vec3 vCol; varying float vZ; varying float vDen; varying float vSoft; varying float vSt;
        vec3 posAt(float age) {
          float eh = (1.0 - exp(-aK.x * age)) / aK.x, ev = (1.0 - exp(-aK.y * age)) / aK.y;
          return aP0 + vec3(aV0.x * eh, aV0.y * ev + aK.z * age, aV0.z * eh);
        }
        void main(){
          float gr = floor(aQ.w * 0.25 + 0.01);                                    // 0: plain fog, no drops to see in it
          float age = uTime - aT.x;
          if (gr < 0.5 || age < 0.0 || age >= min(aT.y, 1.3)) ${CULL}
          vec3 c = posAt(age);
          float size = mix(aT.z, aT.w, 1.0 - exp(-aK.w * age));
          c.y = max(c.y, size * 0.2);
          vec4 mv = viewMatrix * vec4(c, 1.0);
          float z = -mv.z;
          if (z < 0.4) ${CULL}
          float den = uAmt * gr * min(1.0, aQ.x * 1.7) * pow(aT.z / size, 0.8) * smoothstep(0.0, 0.03, age) * (1.0 - smoothstep(0.2, 1.3, age));
          den *= smoothstep(size * 0.3, size * 1.05, z);
          float coc = uLens * min(uMaxCoc, uCocK * abs(uFocusInv - 1.0 / z));       // out of focus a pin-point drop is spread over a disc: there is nothing left of it to see
          den *= 1.0 / (1.0 + coc * coc * 0.35);
          if (uClear.w < 1.0) {
            vec3 ax = normalize(uClear.xyz); float along = dot(mv.xyz, ax); vec3 od = mv.xyz - ax * along; float off = length(vec2(od.x, od.y > 0.0 ? od.y * 2.2 : od.y));
            den *= mix(uClear.w, 1.0, max(smoothstep(1.2, 4.5, off), smoothstep(-3.0, 1.5, along - length(uClear.xyz))));
          }
          if (!(den >= 0.012)) ${CULL}
          float rot = aQ.y + aQ.z * age, cr = cos(rot), sr = sin(rot);
          vec2 q = mat2(cr, sr, -sr, cr) * position.xy * size;
          vec4 c1 = projectionMatrix * mv;
          vec2 dir = vec2(0.0, 1.0); float st = 0.0;
          vec3 pp = posAt(max(0.0, age - uDt)); pp.y = max(pp.y, size * 0.2);
          vec4 c0 = uPrevVP * vec4(pp, 1.0);
          if (c0.w > 0.05) {
            vec2 mpx = (c1.xy / c1.w - c0.xy / c0.w) * 0.5 * uRes * (uShutter / max(uDt, 0.001));
            float len = length(mpx);
            if (len > 0.25) { dir = mpx / len; st = min(len, 15.0); }
          }
          mv.xy += q;
          gl_Position = projectionMatrix * mv;
          vec2 px = q * uProj / z;                                                 // this corner, in pixels from the middle of the puff
          vG = vec2(dot(px, dir) / (uCell + st), dot(px, vec2(-dir.y, dir.x)) / uCell) + vec2(fract(aQ.y * 37.7), fract(aQ.y * 91.3)) * 61.0;
          vSt = st; vUv = uv; float pv = mod(aQ.w, 4.0); vCell = vec2(mod(pv, 2.0), floor(pv * 0.5));
          vec3 glow = vec3(0.0);
          for (int i = 0; i < NL; i++) { vec3 d = uLP[i] - c; glow += uLC[i] / (1.0 + dot(d, d) * 2.2); }
          vCol = uCol * (0.75 + 0.25 * smoothstep(0.2, 2.5, c.y)) + glow * 0.5;
          vDen = den; vZ = z; vSoft = max(0.3, size * 0.32);
        }`,
      fragmentShader: `uniform sampler2D uMap; uniform sampler2D uDepth; uniform vec2 uRes; uniform float uCell;
        varying vec2 vUv; varying vec2 vCell; varying vec2 vG; varying vec3 vCol; varying float vZ; varying float vDen; varying float vSoft; varying float vSt;
        float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        void main(){
          vec2 id = floor(vG), f = fract(vG) - 0.5;
          float h = h21(id);
          float p = texture2D(uMap, (vUv + vCell) * 0.5).r * vDen;                 // the chance of a drop in this cell: thick, fresh spray is full of them
          if (h >= p) discard;
          float u = h / p;                                                         // (a fresh random number for the drop that is there)
          float r = 0.45 + 0.4 * fract(u * 7.31);                                  // its radius, px
          vec2 jit = (vec2(h21(id + 17.3), h21(id + 41.7)) - 0.5) * 2.0 * max(0.0, uCell * 0.5 - r - 0.6);
          vec2 l = vec2(f.x * (uCell + vSt), f.y * uCell) - jit;
          float d = length(vec2(max(0.0, abs(l.x) - vSt * 0.5), l.y)) / r;
          float b = exp(-d * d * 1.6);
          if (!(b >= 0.03)) discard;
          b *= clamp((texture2D(uDepth, gl_FragCoord.xy / uRes).r - vZ) / vSoft + 0.5, 0.0, 1.0);
          b *= (0.4 + 0.6 * fract(u * 3.17)) / (1.0 + 0.2 * vSt);
          gl_FragColor = vec4(vCol * b, 1.0);
        }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(mist.mesh.geometry, m); mesh.frustumCulled = false; mesh.renderOrder = 3;
    fxScene.add(mesh);
    return { mesh, m };
  })();

  // ---------------------------------------------------------------- spray: droplets (a streak each: what it travels during the shutter)
  const DROPS = mobile ? 2500 : 64000;
  const STREAK_VERT = (body) => `uniform float uTime, uDt, uShutter, uMaxK, uMaxR, uProj, uCocK, uFocusInv, uMaxCoc; uniform mat4 uPrevVP; uniform vec2 uRes; uniform sampler2D uDepth;
    varying vec2 vL; varying float vHalf; varying float vRad; varying vec3 vColor;
    float gSt = 1.0;   // this one's streak, in shutters (a ribbon of water reads as a line; a drop does not)
    ${body}
    // head: where it is now; tail: where it was a frame ago; r0m: its radius in metres; col: its light; maxLen: longest streak, in metres; lens: how much being out of focus spreads it
    void streak(vec3 head, vec3 tail, float r0m, vec3 col, float maxLen, float lens) {
      vec4 ch = projectionMatrix * viewMatrix * vec4(head, 1.0);
      if (ch.w < 0.15) ${CULL}
      vec2 nh = ch.xy / ch.w;
      if (abs(nh.x) > 1.2 || abs(nh.y) > 1.2) ${CULL}
      vec2 suv = nh * 0.5 + 0.5;
      if (texture2D(uDepth, suv).r < ch.w - 0.15) ${CULL}                           // behind something
      vec4 ct = uPrevVP * vec4(tail, 1.0);
      vec2 nt = ct.w > 0.05 ? ct.xy / ct.w : nh;
      vec2 dpx = (nh - nt) * 0.5 * uRes * (uShutter * gSt / max(uDt, 0.001));           // what it moved on the sensor while the shutter was open
      float len = length(dpx);
      vec2 dir = len > 0.01 ? dpx / len : vec2(0.0, 1.0);
      len = min(len, min(uRes.y * uMaxK * gSt, maxLen * gSt * uProj / ch.w));
      float r0 = r0m * uProj / ch.w;                                               // its real radius on screen, px
      float coc = min(uMaxCoc, uCocK * abs(uFocusInv - 1.0 / ch.w));               // out of focus: a bigger, fainter disc
      float rad = clamp(min(r0, uMaxR) + coc * lens, 0.62, uMaxR * 2.4);
      float a = min(1.0, (r0 * r0 + 0.16) / (rad * rad)) * sqrt(rad / (rad + 0.3 * len)) * smoothstep(0.5, 2.6, ch.w);
      vec2 perp = vec2(dir.y, -dir.x);
      vL = vec2(position.x * 2.0 * rad, position.y * (len + 2.0 * rad));
      vec2 px = suv * uRes - dir * (len * 0.5) + dir * vL.y + perp * vL.x;
      gl_Position = vec4((px / uRes * 2.0 - 1.0) * ch.w, ch.z, ch.w);
      vHalf = len * 0.5; vRad = rad; vColor = col * a;
    }`;
  const STREAK_FRAG = `varying vec2 vL; varying float vHalf; varying float vRad; varying vec3 vColor;
    void main(){ float d = length(vec2(vL.x, max(0.0, abs(vL.y) - vHalf))) / vRad; float a = 1.0 - smoothstep(0.3, 1.0, d); vec3 c = vColor * a; if (!(a >= 0.01) || !(c.r + c.g + c.b >= 0.0)) discard; gl_FragColor = vec4(c, 1.0); }`;
  const streakU = (extra) => Object.assign({ uTime: CU.uTime, uDt: CU.uDt, uShutter: { value: 1 / 500 }, uMaxK: { value: 0.2 }, uMaxR: { value: 2.2 }, uProj: CU.uProj, uCocK: CU.uCocK, uFocusInv: CU.uFocusInv, uMaxCoc: CU.uMaxCoc,
    uPrevVP: CU.uPrevVP, uRes: CU.uRes, uDepth: CU.uDepth }, extra);
  const drops = (() => {
    const q = quadGeo(DROPS, { aP0: 3, aV0: 3, aT: 4, aC: 4 });
    const m = new THREE.ShaderMaterial({
      defines: { NL },
      uniforms: streakU({ uLP: CU.uLP, uLC: CU.uLC, uCol: { value: new THREE.Color(2, 2, 2) } }),
      // aT: born, life, drag, radius m   aC: brightness, gravity, how much the rain light tints it, extra streak length (in shutters)
      vertexShader: STREAK_VERT(`attribute vec3 aP0; attribute vec3 aV0; attribute vec4 aT; attribute vec4 aC; uniform vec3 uLP[NL]; uniform vec3 uLC[NL]; uniform vec3 uCol;
        vec3 posAt(float age) { float e = (1.0 - exp(-aT.z * age)) / aT.z; vec3 p = aP0 + aV0 * e; p.y -= 9.81 * aC.y * (age - e) / aT.z; return p; }`) + `
        void main(){
          float age = uTime - aT.x;
          if (age < 0.0 || age >= aT.y) ${CULL}
          vec3 head = posAt(age);
          if (head.y < 0.0) ${CULL}
          float k = age / aT.y;
          vec3 glow = vec3(0.0);
          for (int i = 0; i < NL; i++) { vec3 d = uLP[i] - head; glow += uLC[i] / (1.0 + dot(d, d) * 2.2); }
          float rib = aC.w * smoothstep(2.0, 12.0, distance(head, cameraPosition));   // (right at the lens a ribbon would be a metre-long spark: there it stays a drop)
          gSt = 1.0 + rib;
          streak(head, posAt(max(0.0, age - uDt)), aT.w, (uCol + glow * aC.z) * aC.x * (1.0 - k * k) * (1.0 + 0.2 * rib), 0.2, 0.5);   // (a longer exposure gathers more of its light)
        }`,
      fragmentShader: STREAK_FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    m.uniforms.uMaxK.value = 0.008; m.uniforms.uMaxR.value = 1.3; m.uniforms.uShutter.value = 1 / 800;   // (a drop, not a spark: a short dash at most)
    const mesh = new THREE.Mesh(q.g, m); mesh.frustumCulled = false; mesh.renderOrder = 5;
    fxScene.add(mesh);
    return { mesh, m, P0: q.aP0, V0: q.aV0, T: q.aT, C: q.aC, head: 0, n: 0, from: 0 };
  })();

  // ---------------------------------------------------------------- rain: three slabs of drops in front of the lens (near, mid, far), each one
  // shaped to the picture so nearly every drop is in it. The drops keep their place in the world as the camera travels and as they
  // fall (the slab wraps around); through a long lens the slabs sit further out, where that lens is looking.
  const rain = (() => {
    const N = mobile ? 2200 : 6000, layers = [];
    const q = quadGeo(N, { aR: 4 });
    for (let i = 0; i < N * 4; i++) q.aR.array[i] = Math.random();
    const vel = new THREE.Vector3(1.6, -17, 0.9);
    // [nearest, furthest] metres from a normal lens, drop radius, brightness
    const spec = mobile ? [[2, 9, 0.0045, 0.5], [9, 42, 0.006, 0.42]] : [[1.6, 6.5, 0.003, 0.3], [6.5, 24, 0.0045, 0.44], [24, 90, 0.007, 0.4]];
    spec.forEach(([zn, zf, size, bright], i) => {
      const m = new THREE.ShaderMaterial({
        uniforms: streakU({ uBox: { value: new THREE.Vector3(1, 1, 1) }, uBoxMin: { value: new THREE.Vector3() }, uAc: { value: new THREE.Vector3() }, uAf: { value: new THREE.Vector3() },
          uCamR: CU.uCamR, uCamD: CU.uCamD, uVel: { value: vel }, uInten: { value: 0 }, uSize: { value: size }, uCol: { value: new THREE.Color(bright, bright, bright) } }),
        vertexShader: STREAK_VERT("attribute vec4 aR; uniform vec3 uBox, uBoxMin, uAc, uAf, uVel, uCol, uCamD; uniform mat3 uCamR; uniform float uInten, uSize;") + `
          void main(){
            if (aR.w > uInten) ${CULL}                                              // fewer drops in light rain
            float h = fract(aR.w * 7.31 + aR.x * 3.7);
            float sp = 0.75 + 0.125 * floor(h * 4.999);                             // big drops fall faster
            vec3 qv = uBoxMin + mod(aR.xyz * uBox + uAc + uAf * sp, uBox);          // where it is in front of the lens (x right, y up, z toward the viewer)
            float zk = (qv.z - uBoxMin.z) / uBox.z;
            float edge = smoothstep(0.0, 0.14, zk) * smoothstep(1.0, 0.86, zk);     // the slabs melt into each other
            vec3 head = cameraPosition + uCamR * qv;
            // (a camera travelling with the cars would turn every drop into a long line out of the vanishing point: only a little of its own speed is let into the streak)
            streak(head, head - uVel * sp * uDt - uCamD * 0.86, uSize * (0.7 + 0.6 * h), uCol * (0.45 + 0.75 * h * h) * edge, 0.3, 0.22);
          }`,
        fragmentShader: STREAK_FRAG, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      m.uniforms.uShutter.value = 1 / 90; m.uniforms.uMaxK.value = 0.07; m.uniforms.uMaxR.value = 0.7;
      const mesh = new THREE.Mesh(q.g, m); mesh.frustumCulled = false; mesh.renderOrder = i === 0 ? 6 : 2;
      fxScene.add(mesh); layers.push({ mesh, m, zn, zf, bright });
    });
    return { layers, vel };
  })();

  // ---------------------------------------------------------------- glows: the rain light's and the front lights' halo in the wet air
  const GLOWS = 96;
  const glows = (() => {
    const q = quadGeo(GLOWS, { iPS: 4, iCol: 3, iDir: 3 });
    const m = new THREE.ShaderMaterial({
      uniforms: { uDepth: CU.uDepth, uRes: CU.uRes, uProj: CU.uProj },
      vertexShader: `attribute vec4 iPS; attribute vec3 iCol; attribute vec3 iDir; uniform sampler2D uDepth; uniform vec2 uRes; uniform float uProj; varying vec2 vUv; varying vec3 vC;
        void main(){
          if (iPS.w <= 0.0) ${CULL}
          float facing = smoothstep(0.03, 0.45, dot(normalize(cameraPosition - iPS.xyz), iDir));   // a lamp shines one way
          if (facing <= 0.0) ${CULL}
          vec4 c = projectionMatrix * viewMatrix * vec4(iPS.xyz, 1.0);
          if (c.w < 0.25) ${CULL}
          vec2 n = c.xy / c.w;
          if (abs(n.x) > 1.4 || abs(n.y) > 1.4) ${CULL}
          float vis = smoothstep(-0.5, -0.12, texture2D(uDepth, clamp(n * 0.5 + 0.5, 0.001, 0.999)).r - c.w);   // not through the bodywork
          if (vis <= 0.0) ${CULL}
          float r0 = iPS.w * uProj / c.w, r = max(r0, 2.5);
          vec2 px = (n * 0.5 + 0.5) * uRes + position.xy * 2.0 * r;
          gl_Position = vec4((px / uRes * 2.0 - 1.0) * c.w, c.z, c.w);
          vUv = position.xy * 2.0; vC = iCol * vis * facing * min(1.0, r0 / r + 0.1);
        }`,
      fragmentShader: `varying vec2 vUv; varying vec3 vC;
        void main(){ float r = length(vUv); float g = exp(-r * r * 22.0) * 1.3 + exp(-r * 3.4) * 0.2 * max(0.0, 1.0 - r); if (!(g >= 0.002)) discard; gl_FragColor = vec4(vC * g, 1.0); }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(q.g, m); mesh.frustumCulled = false; mesh.renderOrder = 4;
    fxScene.add(mesh);
    return { mesh, PS: q.iPS, Col: q.iCol, Dir: q.iDir };
  })();

  // ---------------------------------------------------------------- ...and the line each of those lamps draws on the wet road: rough, wet tarmac
  // does not show a lamp as a dot but as a long broken streak of glints, from under the lamp toward whoever is looking
  const gstreak = (() => {
    const m = new THREE.ShaderMaterial({
      uniforms: { uDepth: CU.uDepth, uRes: CU.uRes, uProj: CU.uProj, uCamR: CU.uCamR, uTan: { value: new THREE.Vector2(1, 1) }, uWet: U.uWetAmt, uK: { value: 0.5 }, tMist: { value: null } },
      vertexShader: `attribute vec4 iPS; attribute vec3 iCol; attribute vec3 iDir; uniform vec2 uRes; uniform float uProj, uWet, uK; varying vec2 vQ; varying vec3 vC; varying float vSm;
        void main(){
          if (iPS.w <= 0.0 || uWet < 0.05 || cameraPosition.y < 0.12) ${CULL}
          float facing = smoothstep(0.0, 0.4, dot(normalize(cameraPosition - iPS.xyz), iDir));
          if (facing <= 0.0) ${CULL}
          float h = max(0.05, iPS.y - ${PLANE_Y});
          vec4 ca = projectionMatrix * viewMatrix * vec4(iPS.x, ${PLANE_Y}, iPS.z, 1.0);       // its foot on the road
          vec4 cm = projectionMatrix * viewMatrix * vec4(iPS.x, ${PLANE_Y} - h, iPS.z, 1.0);   // its mirror image under the road
          if (ca.w < 0.3 || cm.w < 0.3) ${CULL}
          vec2 A = (ca.xy / ca.w * 0.5 + 0.5) * uRes, M = (cm.xy / cm.w * 0.5 + 0.5) * uRes;
          vec2 d = M - A; float len = length(d);
          if (len < 1.2 || len > uRes.y) ${CULL}
          vec2 dir = d / len, perp = vec2(dir.y, -dir.x);
          float k = 3.2;                                                           // how far past the image the streak runs on (in image heights)
          float hw = max(2.4, iPS.w * 0.42 * uProj / ca.w + len * 0.17);
          float s = position.y + 0.5;
          vec2 px = A + dir * len * (-0.2 + s * (1.2 + k)) + perp * position.x * 2.0 * hw;
          gl_Position = vec4(px / uRes * 2.0 - 1.0, 0.0, 1.0);
          vQ = vec2(position.x * 2.0, s); vSm = 1.2 / (1.2 + k);
          vC = iCol * facing * uK * smoothstep(0.05, 0.4, uWet) * min(1.0, len / 6.0);
        }`,
      fragmentShader: `uniform sampler2D uDepth; uniform sampler2D tMist; uniform vec2 uRes; uniform vec2 uTan; uniform mat3 uCamR; varying vec2 vQ; varying vec3 vC; varying float vSm;
        void main(){
          vec2 uv = gl_FragCoord.xy / uRes, ndc = uv * 2.0 - 1.0;
          vec3 dw = uCamR * vec3(ndc.x * uTan.x, ndc.y * uTan.y, -1.0);
          if (dw.y > -0.002) discard;
          float t = (cameraPosition.y - ${PLANE_Y}) / -dw.y;                         // how far away the road is in this pixel...
          if (abs(texture2D(uDepth, uv).r - t) > 0.05 * t + 0.12) discard;          // ...and whether it is the road that is there
          float along = vQ.y - vSm;
          float ex = max(0.0, 1.0 - vQ.x * vQ.x);
          float I = exp(-abs(along) * (along < 0.0 ? 7.0 : 3.4)) * ex * ex * smoothstep(0.0, 0.06, vQ.y) * (1.0 - smoothstep(0.7, 1.0, vQ.y));
          float gl = 0.45 + 0.55 * fract(sin(floor(gl_FragCoord.y * 0.5) * 91.7 + floor(gl_FragCoord.x * 0.14) * 3.1) * 43758.5453);   // broken into glints
          float F = pow(1.0 - clamp(-normalize(dw).y, 0.0, 1.0), 3.0);              // strongest seen from low down
          vec3 c = vC * I * gl * F * (1.0 - 0.9 * texture2D(tMist, uv).a);
          if (!(max(c.r, max(c.g, c.b)) >= 0.004) || !(c.r + c.g + c.b < 1e4)) discard;
          gl_FragColor = vec4(c, 1.0);
        }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(glows.mesh.geometry, m); mesh.frustumCulled = false; mesh.renderOrder = 0;
    fxScene.add(mesh);
    return { mesh, m };
  })();

  // ---------------------------------------------------------------- rain splashes on the ground near the camera
  const SPL = mobile ? 300 : 1600;
  const splash = (() => {
    const g = new THREE.BufferGeometry();
    const pos = new THREE.BufferAttribute(new Float32Array(SPL * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const a = new THREE.BufferAttribute(new Float32Array(SPL), 1).setUsage(THREE.DynamicDrawUsage);
    const sz = new THREE.BufferAttribute(new Float32Array(SPL), 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute("position", pos); g.setAttribute("a", a); g.setAttribute("sz", sz); g.setDrawRange(0, 0);
    const m = new THREE.ShaderMaterial({
      uniforms: { uProj: CU.uProj, uDepth: CU.uDepth },
      vertexShader: `attribute float a; attribute float sz; varying float vA; uniform float uProj; uniform sampler2D uDepth;
        void main(){ vec4 c = projectionMatrix * viewMatrix * vec4(position, 1.0); gl_Position = c;
          vec2 n = c.xy / max(c.w, 0.01) * 0.5 + 0.5;
          vA = c.w > 0.3 && texture2D(uDepth, clamp(n, 0.001, 0.999)).r > c.w - 0.25 ? a : 0.0;
          gl_PointSize = clamp(sz * 2.0 * uProj / max(0.5, c.w), 1.5, 40.0); }`,
      // a crown: a bright ring with a dot in the middle, flattened (seen at a glancing angle it is mostly a streak)
      fragmentShader: `varying float vA; void main(){ vec2 d = (gl_PointCoord - 0.5) * vec2(1.0, 2.6); float r = length(d);
        float rq = (r - 0.34) * 10.0, ring = 0.16 * exp(-rq * rq) + exp(-r * r * 40.0); float al = ring * vA; if (!(al >= 0.003)) discard;
        gl_FragColor = vec4(vec3(0.85, 0.9, 1.0) * al, 1.0); }`,
      transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m); pts.frustumCulled = false; pts.renderOrder = 1;
    fxScene.add(pts);
    return { pts, pos, a, sz, list: [] };
  })();

  // ---------------------------------------------------------------- the frame + mist + streaks, in one pass
  const black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); black.needsUpdate = true;
  const comp = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null }, tMist: { value: black } },
    vertexShader: "varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: "uniform sampler2D tDiffuse, tMist; varying vec2 vUv; void main(){ vec4 s = texture2D(tDiffuse, vUv), m = texture2D(tMist, vUv); " +
      "vec3 c = vec3(s.r >= 0.0 ? s.r : 0.0, s.g >= 0.0 ? s.g : 0.0, s.b >= 0.0 ? s.b : 0.0); " +   // (a NaN from any material in the scene stops here: the bloom would spread it into a black block)
      "if (!(m.a >= 0.0)) m = vec4(0.0); gl_FragColor = vec4(min(c * (1.0 - m.a * 0.97) + m.rgb, vec3(2000.0)), 1.0); }",
    depthTest: false, depthWrite: false,
  }));
  comp.geometry.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  comp.frustumCulled = false; comp.renderOrder = -10;
  fxScene.add(comp);
  const _vp = new THREE.Matrix4(), _lastVP = new THREE.Matrix4(), _lastPos = new THREE.Vector3(), _lastQ = new THREE.Quaternion(), _cc = new THREE.Color();
  let lastFov = 0, haveLast = false;
  class SprayPass extends Pass {
    constructor() { super(); this.needsSwap = true; this.scale = 0; }
    setSize(w, h) { W.size.set(w, h); CU.uRes.value.set(w, h); this.fit(); }
    fit() {
      const w = Math.max(8, Math.round(W.size.x * W.mistScale)), h = Math.max(8, Math.round(W.size.y * W.mistScale));
      if (mistRT.width !== w || mistRT.height !== h) mistRT.setSize(w, h);
      mist.m.uniforms.uInvRes.value.set(1 / w, 1 / h);
    }
    render(r, writeBuffer, readBuffer, dt) {
      this.fit();
      // how the picture moved since the last frame (for the streaks); a cut is not motion
      camera.updateMatrixWorld();
      _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const cut = !haveLast || _lastPos.distanceTo(camera.position) > 9 || _lastQ.angleTo(camera.quaternion) > 0.3 || Math.abs(lastFov - camera.fov) > 0.25 * camera.fov;
      CU.uPrevVP.value.copy(cut ? _vp : _lastVP); CU.uDt.value = Math.max(0.004, Math.min(0.1, dt || 0.016));
      {   // the rain slabs: sized to this lens, and carried along so each drop stays where it was in the world
        const e = camera.matrixWorld.elements, dtc = CU.uDt.value, v = rain.vel;
        const wx = cut ? 0 : camera.position.x - _lastPos.x, wy = cut ? 0 : camera.position.y - _lastPos.y, wz = cut ? 0 : camera.position.z - _lastPos.z;
        CU.uCamD.value.set(wx, wy, wz);
        const tanF = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
        const tq = Math.pow(2, Math.ceil(Math.log2(tanF) * 2) / 2), dq = Math.pow(2, Math.round(Math.log2(Math.max(1, Math.min(16, 0.36 / tanF)))));
        for (const L of rain.layers) {
          const u = L.m.uniforms, ac = u.uAc.value, af = u.uAf.value;
          ac.x -= e[0] * wx + e[1] * wy + e[2] * wz; ac.y -= e[4] * wx + e[5] * wy + e[6] * wz; ac.z -= e[8] * wx + e[9] * wy + e[10] * wz;
          af.x += (e[0] * v.x + e[1] * v.y + e[2] * v.z) * dtc; af.y += (e[4] * v.x + e[5] * v.y + e[6] * v.z) * dtc; af.z += (e[8] * v.x + e[9] * v.y + e[10] * v.z) * dtc;
          for (const a of [ac, af]) for (const k of ["x", "y", "z"]) if (Math.abs(a[k]) > 4096) a[k] -= Math.sign(a[k]) * 4096;
          const zn = L.zn * dq, zf = L.zf * dq, Y = 2 * zf * tq * 1.06, X = Y * Math.max(1, camera.aspect);
          u.uBox.value.set(X, Y, zf - zn); u.uBoxMin.value.set(-X / 2, -Y / 2, -zf);
        }
        CU.uCamR.value.setFromMatrix4(camera.matrixWorld);
        gstreak.m.uniforms.uTan.value.set(tanF * camera.aspect, tanF);
      }
      _lastVP.copy(_vp); _lastPos.copy(camera.position); _lastQ.copy(camera.quaternion); lastFov = camera.fov; haveLast = true;
      CU.uProj.value = 0.5 * W.size.y * camera.projectionMatrix.elements[5];
      CU.uCocK.value = W.cocK(); CU.uMaxCoc.value = W.maxCoc(); CU.uFocusInv.value = 1 / Math.max(0.5, W.focus.dist);
      grain.m.uniforms.uLens.value = W.dofPass.enabled ? 1 : 0;
      const hasMist = mist.until > CU.uTime.value;
      if (hasMist) {
        const a0 = r.getClearAlpha(); r.getClearColor(_cc);
        r.setClearColor(0x000000, 0); r.setRenderTarget(mistRT); r.clear(); r.render(mistScene, camera); r.setClearColor(_cc, a0);
      }
      comp.material.uniforms.tDiffuse.value = readBuffer.texture; comp.material.uniforms.tMist.value = gstreak.m.uniforms.tMist.value = hasMist ? mistRT.texture : black;
      r.setRenderTarget(this.renderToScreen ? null : writeBuffer);
      r.render(fxScene, camera);
    }
  }
  W.sprayPass = new SprayPass(); W.sprayPass.enabled = false; W.depthPass.enabled = false;
  const _cv = new THREE.Vector3();

  // ---------------------------------------------------------------- a lens: depth of field focused on the followed car
  W.cocK = () => W.focus.aperture * 0.5 * W.size.y * camera.projectionMatrix.elements[5];   // px of blur radius per unit of |1/focus - 1/depth|
  W.maxCoc = () => Math.min(W.size.y * 0.03, W.cocK() / Math.max(0.5, W.focus.dist));       // (what the far background gets, capped)
  class DofPass extends Pass {
    constructor() {
      super(); this.needsSwap = true;
      const opt = { type: THREE.HalfFloatType, depthBuffer: false };
      this.a = new THREE.WebGLRenderTarget(1, 1, opt); this.b = new THREE.WebGLRenderTarget(1, 1, opt);
      const lens = { uCocK: { value: 0 }, uFocusInv: { value: 0 }, uMaxCoc: { value: 0 } };
      this.lens = lens;
      // half size: colour + how blurred each pixel should be (+ behind the focus, - in front)
      this.pre = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, tDepth: { value: depthRT.texture }, ...lens }, vertexShader: FSQ_VERT,
        fragmentShader: `uniform sampler2D tDiffuse, tDepth; uniform float uCocK, uFocusInv, uMaxCoc; varying vec2 vUv;
          void main(){ float z = max(texture2D(tDepth, vUv).r, 0.01); vec3 c = texture2D(tDiffuse, vUv).rgb; c = vec3(c.r >= 0.0 ? c.r : 0.0, c.g >= 0.0 ? c.g : 0.0, c.b >= 0.0 ? c.b : 0.0);   // (no NaN into the blur)
            gl_FragColor = vec4(min(c, vec3(48.0)), clamp(uCocK * (uFocusInv - 1.0 / z), -uMaxCoc, uMaxCoc)); }`,
        depthTest: false, depthWrite: false }));
      // gather: every pixel collects the neighbours whose own blur reaches it; a six-sided aperture
      this.gather = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tPre: { value: null }, uPx: { value: new THREE.Vector2() }, uMaxR: { value: 0 }, uTaps: { value: 40 } }, vertexShader: FSQ_VERT,
        fragmentShader: `uniform sampler2D tPre; uniform vec2 uPx; uniform float uMaxR; uniform int uTaps; varying vec2 vUv;
          float hexD(vec2 p){ p = abs(p); return max(p.x * 0.866025 + p.y * 0.5, p.y); }
          void main(){
            vec4 c0 = texture2D(tPre, vUv); float coc0 = c0.a * 0.5;
            float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            vec3 acc = c0.rgb; float ws = 1.0, cs = abs(coc0), inv = 1.0 / float(uTaps);
            for (int i = 1; i < 72; i++) {
              if (i >= uTaps) break;
              float fi = float(i), rr = sqrt((fi - 0.5 * n) * inv) * uMaxR, th = fi * 2.39996323 + n * 6.2831853;
              vec2 o = vec2(cos(th), sin(th)) * rr;
              vec4 s = texture2D(tPre, vUv + o * uPx);
              float sc = s.a * 0.5;
              if (sc > coc0) sc = min(sc, max(coc0, 0.0) * 2.0 + 0.35);             // further away than this pixel: it cannot spill over something sharper in front of it
              float m = smoothstep(-0.75, 0.75, abs(sc) - hexD(o)) * (1.0 + 0.25 * min(8.0, dot(s.rgb, vec3(0.3333))));
              acc += s.rgb * m; ws += m; cs += abs(sc) * m;
            }
            gl_FragColor = vec4(acc / ws, cs / ws * 2.0);
          }`,
        depthTest: false, depthWrite: false }));
      // the gather is a few dozen taps in a turned spiral: this takes the grain off it (blurred pixels only mix with blurred pixels)
      this.post = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tBlur: { value: null }, uPx: { value: new THREE.Vector2() } }, vertexShader: FSQ_VERT,
        fragmentShader: `uniform sampler2D tBlur; uniform vec2 uPx; varying vec2 vUv;
          void main(){
            vec4 c = texture2D(tBlur, vUv); vec4 acc = c; float ws = 1.0, k = smoothstep(0.6, 2.5, c.a), r = 1.0 + min(2.0, c.a * 0.18);
            for (int i = 0; i < 8; i++) {
              float th = float(i) * 0.7853982 + 0.3927; vec2 o = vec2(cos(th), sin(th)) * (mod(float(i), 2.0) < 0.5 ? 1.3 : 2.5) * r;
              vec4 s = texture2D(tBlur, vUv + o * uPx); float w = k * smoothstep(0.6, 2.5, s.a);
              acc += s * w; ws += w;
            }
            gl_FragColor = acc / ws;
          }`,
        depthTest: false, depthWrite: false }));
      this.comp = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { tDiffuse: { value: null }, tBlur: { value: null }, tDepth: { value: depthRT.texture }, uPx: { value: new THREE.Vector2() }, ...lens }, vertexShader: FSQ_VERT,
        fragmentShader: `uniform sampler2D tDiffuse, tBlur, tDepth; uniform vec2 uPx; uniform float uCocK, uFocusInv, uMaxCoc; varying vec2 vUv;
          void main(){
            vec4 s = texture2D(tDiffuse, vUv);
            vec4 b = texture2D(tBlur, vUv) * 0.4 + 0.15 * (texture2D(tBlur, vUv + uPx * vec2(1.0, 1.0)) + texture2D(tBlur, vUv + uPx * vec2(-1.0, 1.0)) + texture2D(tBlur, vUv + uPx * vec2(1.0, -1.0)) + texture2D(tBlur, vUv + uPx * vec2(-1.0, -1.0)));
            float coc = abs(clamp(uCocK * (uFocusInv - 1.0 / texture2D(tDepth, vUv).r), -uMaxCoc, uMaxCoc));
            gl_FragColor = vec4(mix(s.rgb, b.rgb, smoothstep(0.5, 2.0, max(coc, b.a))), s.a);
          }`,
        depthTest: false, depthWrite: false }));
    }
    setSize(w, h) {
      const hw = Math.max(4, Math.round(w / 2)), hh = Math.max(4, Math.round(h / 2));
      this.a.setSize(hw, hh); this.b.setSize(hw, hh);
      this.gather.material.uniforms.uPx.value.set(1 / hw, 1 / hh); this.post.material.uniforms.uPx.value.set(1 / hw, 1 / hh); this.comp.material.uniforms.uPx.value.set(0.75 / hw, 0.75 / hh);
    }
    render(r, writeBuffer, readBuffer) {
      const L = this.lens;
      L.uCocK.value = W.cocK(); L.uFocusInv.value = 1 / Math.max(0.5, W.focus.dist); L.uMaxCoc.value = W.maxCoc();
      this.pre.material.uniforms.tDiffuse.value = readBuffer.texture;
      r.setRenderTarget(this.a); this.pre.render(r);
      const g = this.gather.material.uniforms;
      g.tPre.value = this.a.texture; g.uMaxR.value = L.uMaxCoc.value * 0.5; g.uTaps.value = Math.max(12, Math.min(72, Math.round(W.dofTaps * Math.min(1, 0.35 + L.uMaxCoc.value / 14))));
      r.setRenderTarget(this.b); this.gather.render(r);
      this.post.material.uniforms.tBlur.value = this.b.texture;
      r.setRenderTarget(this.a); this.post.render(r);
      const c = this.comp.material.uniforms;
      c.tDiffuse.value = readBuffer.texture; c.tBlur.value = this.a.texture;
      r.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.comp.render(r);
    }
  }
  W.dofPass = new DofPass(); W.dofPass.enabled = false;
  /** Where the lens is focused (metres) and how wide open it is (aperture diameter in metres; 0 = everything sharp). clear < 1: thin the spray between the lens and `at`. */
  W.setFocus = (dist, aperture, dt = 0.016, clear = 1, at = null, deep = 3) => {
    const f = W.focus;
    if (clear < 1 && at) { camera.updateMatrixWorld(); _cv.copy(at).applyMatrix4(camera.matrixWorldInverse); mist.m.uniforms.uClear.value.set(_cv.x, _cv.y, _cv.z, clear); }
    else mist.m.uniforms.uClear.value.w = 1;
    f.dist = !(f.dist > 0) || Math.abs(Math.log(dist / f.dist)) > 1.2 ? dist : f.dist + (dist - f.dist) * Math.min(1, dt * 30);   // a short focus pull; a cut snaps
    // deep: how far in front of and behind the focus the subject reaches (m). However long the lens, all of it stays sharp
    f.aperture = Math.min(aperture, 0.8 * f.dist * f.dist / (Math.max(0.5, deep) * 0.5 * W.size.y * camera.projectionMatrix.elements[5]));
    W.dofPass.enabled = W.dofTaps > 0 && W.maxCoc() > 0.9;
  };

  // ---------------------------------------------------------------- floodlights: glowing lamp heads, halos and beams in the rain
  const lamps = { halo: null, beams: null };
  W.setLamps = (scene, list) => {   // list: [{ p: [x, y, z] lamp head, aim: [x, y, z] where it points }]
    for (const o of [lamps.halo, lamps.beams]) if (o) { o.parent && o.parent.remove(o); o.geometry.dispose(); o.material.dispose(); }
    lamps.halo = lamps.beams = null;
    if (!list || !list.length) return;
    // halos: one additive billboard per lamp head
    {
      const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1);
      g.index = q.index; g.setAttribute("position", q.attributes.position); g.setAttribute("uv", q.attributes.uv);
      const P = new Float32Array(list.length * 3); list.forEach((l, i) => P.set(l.p, i * 3));
      g.setAttribute("iPos", new THREE.InstancedBufferAttribute(P, 3)); g.instanceCount = list.length;
      const m = new THREE.ShaderMaterial({
        uniforms: { size: { value: 3 }, glow: { value: 1 }, haze: { value: 0 } },
        vertexShader: `attribute vec3 iPos; uniform float size; varying vec2 vUv; varying float vD;
          void main(){ vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), Up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
            vD = distance(iPos, cameraPosition); float s = size * (1.0 + vD * 0.004);
            vec3 w = iPos + (R * position.x + Up * position.y) * s; vUv = uv; gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0); }`,
        fragmentShader: `uniform float glow, haze; varying vec2 vUv; varying float vD;
          void main(){ vec2 d = vUv - 0.5; float r = length(d) * 2.0;
            float core = exp(-r * r * 90.0) * 9.0, wide = exp(-r * 4.5) * (0.15 + 0.85 * haze) * (1.0 - r);
            float a = (core + wide * 1.6) * glow * smoothstep(4.0, 15.0, vD);
            if (!(a >= 0.002)) discard; gl_FragColor = vec4(vec3(1.0, 0.97, 0.9) * a, 1.0); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      lamps.halo = new THREE.Mesh(g, m); lamps.halo.frustumCulled = false; lamps.halo.userData.noAO = true; lamps.halo.renderOrder = 6;
      scene.add(lamps.halo);
    }
    // beams: an open cone from each lamp to the track, only visible when there is rain to light up
    if (!mobile) {
      const pos = [], al = [], nrm = [], SEG = 14;
      const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), tmp = new THREE.Vector3();
      for (const l of list) {
        if (!l.beam) continue;
        a.fromArray(l.p); b.fromArray(l.aim); dir.subVectors(b, a); const len = dir.length(); dir.normalize();
        u.set(0, 1, 0).cross(dir).normalize(); v.crossVectors(dir, u).normalize();
        const r0 = 0.45, r1 = len * 0.36;
        for (let k = 0; k < SEG; k++) {
          const t0 = k / SEG * Math.PI * 2, t1 = (k + 1) / SEG * Math.PI * 2;
          const ring = (t, r, d) => tmp.copy(a).addScaledVector(dir, d).addScaledVector(u, Math.cos(t) * r).addScaledVector(v, Math.sin(t) * r).toArray();
          const n0 = [Math.cos(t0) * u.x + Math.sin(t0) * v.x, Math.cos(t0) * u.y + Math.sin(t0) * v.y, Math.cos(t0) * u.z + Math.sin(t0) * v.z];
          const n1 = [Math.cos(t1) * u.x + Math.sin(t1) * v.x, Math.cos(t1) * u.y + Math.sin(t1) * v.y, Math.cos(t1) * u.z + Math.sin(t1) * v.z];
          const A0 = ring(t0, r0, 0), A1 = ring(t1, r0, 0), B0 = ring(t0, r1, len), B1 = ring(t1, r1, len);
          pos.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1);
          al.push(1, 0, 0, 1, 0, 1);
          nrm.push(...n0, ...n0, ...n1, ...n0, ...n1, ...n1);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute("along", new THREE.Float32BufferAttribute(al, 1));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
      const m = new THREE.ShaderMaterial({
        uniforms: { k: { value: 0 }, time: { value: 0 } },
        vertexShader: `attribute float along; varying float vAl; varying vec3 vN; varying vec3 vW;
          void main(){ vAl = along; vN = normal; vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
        fragmentShader: `uniform float k, time; varying float vAl; varying vec3 vN; varying vec3 vW;
          void main(){ vec3 V = normalize(cameraPosition - vW); float edge = pow(max(0.0, 1.0 - abs(dot(normalize(vN), V))), 1.6);   // (max: a dot product can round to just over 1, and pow() of a negative is NaN, which the bloom then spreads over half the picture)
            float soft = 1.0 - edge;                                  // the cone's silhouette fades out: it reads as a volume
            float streak = 0.75 + 0.25 * sin(vW.y * 3.1 + time * 30.0 + vW.x * 1.7);   // falling rain catching the light
            float a = k * vAl * vAl * soft * streak * smoothstep(3.0, 20.0, distance(cameraPosition, vW));
            if (!(a >= 0.001)) discard; gl_FragColor = vec4(vec3(0.95, 0.96, 1.0) * a, 1.0); }`,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      });
      lamps.beams = new THREE.Mesh(g, m); lamps.beams.frustumCulled = false; lamps.beams.userData.noAO = true; lamps.beams.renderOrder = 6;
      scene.add(lamps.beams);
    }
  };

  // ---------------------------------------------------------------- reflections
  const refl = {
    rt: null, streak: null, cam: new THREE.PerspectiveCamera(), plane: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4(),
    n: new THREE.Vector3(0, 1, 0), mpos: new THREE.Vector3(), cpos: new THREE.Vector3(), rot: new THREE.Matrix4(),
    look: new THREE.Vector3(), tgt: new THREE.Vector3(), view: new THREE.Vector3(), w: 0, h: 0,
  };
  // wet tarmac is rough: every light in the mirror is smeared into a long streak toward the viewer (and a little way back up)
  const streakFsq = new FullScreenQuad(new THREE.ShaderMaterial({
    uniforms: { tRefl: { value: null }, uTexel: { value: 1 / 256 }, uHorizon: { value: 0.5 } }, vertexShader: FSQ_VERT,
    fragmentShader: `uniform sampler2D tRefl; uniform float uTexel, uHorizon; varying vec2 vUv;
      void main(){
        float room = max(0.0, uHorizon - vUv.y);                                   // how far below the horizon this bit of ground is, on screen
        float up = min(0.42, room * 0.96), dn = min(0.16, room * 0.5);
        vec3 acc = vec3(0.0); float ws = 0.0;
        for (int i = 0; i < 20; i++) {
          float t = (float(i) + 0.5) / 20.0, y = t * t * up, w = exp(-t * 2.6);
          float lod = clamp(log2(max(1.0, 2.0 * t * up / 20.0 / uTexel)), 0.0, 3.0);
          acc += texture2D(tRefl, vUv + vec2(0.0, y), lod + 0.5).rgb * w; ws += w;
        }
        for (int i = 0; i < 7; i++) {
          float t = (float(i) + 0.5) / 7.0, y = t * dn, w = exp(-t * 3.0) * 0.55;
          acc += texture2D(tRefl, vUv - vec2(0.0, y), 1.5).rgb * w; ws += w;
        }
        gl_FragColor = vec4(acc / ws, 1.0);
      }`,
    depthTest: false, depthWrite: false,
  }));
  function ensureRT(w, h) {
    if (refl.rt && refl.w === w && refl.h === h) return;
    if (refl.rt) { refl.rt.dispose(); refl.streak.dispose(); }
    refl.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    refl.streak = new THREE.WebGLRenderTarget(Math.max(32, w >> 1), Math.max(32, h >> 1), { type: THREE.HalfFloatType, depthBuffer: false });
    refl.w = w; refl.h = h; U.tWetRefl.value = refl.rt.texture; U.tWetStreak.value = refl.streak.texture;
    streakFsq.material.uniforms.uTexel.value = 1 / h;
  }
  const _hz = new THREE.Vector3();
  /** Render the mirror image of the scene under the track (call just before the frame's main render). hide: objects to leave out. */
  W.renderReflection = (scene, hide = []) => {
    const on = W.reflScale > 0 && U.uWetAmt.value > 0.03 && camera.position.y > PLANE_Y + 0.05;
    U.uWetReflOn.value = on ? 1 : 0;
    if (!on) return;
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    ensureRT(Math.max(64, Math.round(size.x * W.reflScale)), Math.max(64, Math.round(size.y * W.reflScale)));
    const r = refl, vc = r.cam;
    camera.updateMatrixWorld();
    r.cpos.setFromMatrixPosition(camera.matrixWorld);
    r.mpos.set(r.cpos.x, PLANE_Y, r.cpos.z);
    r.view.subVectors(r.mpos, r.cpos).reflect(r.n).negate().add(r.mpos);
    r.rot.extractRotation(camera.matrixWorld);
    r.look.set(0, 0, -1).applyMatrix4(r.rot).add(r.cpos);
    r.tgt.subVectors(r.mpos, r.look).reflect(r.n).negate().add(r.mpos);
    vc.position.copy(r.view);
    vc.up.set(0, 1, 0).applyMatrix4(r.rot).reflect(r.n);
    vc.lookAt(r.tgt);
    vc.far = camera.far; vc.near = camera.near;
    vc.updateMatrixWorld();
    vc.projectionMatrix.copy(camera.projectionMatrix);
    U.wetReflMat.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(vc.projectionMatrix).multiply(vc.matrixWorldInverse);
    // oblique near plane = the water surface: nothing under the track leaks into the mirror
    r.plane.setFromNormalAndCoplanarPoint(r.n, r.mpos).applyMatrix4(vc.matrixWorldInverse);
    r.clip.set(r.plane.normal.x, r.plane.normal.y, r.plane.normal.z, r.plane.constant);
    const pm = vc.projectionMatrix, e = pm.elements;
    r.q.set((Math.sign(r.clip.x) + e[8]) / e[0], (Math.sign(r.clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    r.clip.multiplyScalar(2 / r.clip.dot(r.q));
    e[2] = r.clip.x; e[6] = r.clip.y; e[10] = r.clip.z + 1 - 0.003; e[14] = r.clip.w;
    const was = [];
    for (const o of hide) { if (!o) continue; was.push(o.visible); o.visible = false; }
    for (const m of W.mats) m.visible = false;   // (materials: every mesh drawn with one is skipped)
    const rt0 = renderer.getRenderTarget(), sh0 = renderer.shadowMap.autoUpdate, ac0 = renderer.autoClear;
    const hasMist = mist.until > CU.uTime.value;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(r.rt);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear();
    r.rt.texture.generateMipmaps = !hasMist;
    renderer.render(scene, vc);
    if (hasMist) {   // the spray is in the mirror too: the wet track under a car's plume goes white (and red under its rain light)
      r.rt.texture.generateMipmaps = true;
      const bl = mist.m.uniforms.uBlur.value;
      mist.m.uniforms.uSoftOn.value = 0; mist.m.uniforms.uBlur.value = 0; mist.m.depthTest = true; renderer.autoClear = false;   // (in the mirror: cut by the real depth buffer, no smear)
      renderer.render(mistScene, vc);
      mist.m.uniforms.uSoftOn.value = 1; mist.m.uniforms.uBlur.value = bl; mist.m.depthTest = false; renderer.autoClear = ac0;
    }
    // where the horizon is on screen (the streaks shorten toward it)
    camera.getWorldDirection(_hz); _hz.y = 0;
    if (_hz.lengthSq() < 1e-6) streakFsq.material.uniforms.uHorizon.value = 2;
    else { _hz.normalize().multiplyScalar(1e5).add(camera.position).setY(PLANE_Y).project(camera); streakFsq.material.uniforms.uHorizon.value = _hz.z < 1 ? _hz.y * 0.5 + 0.5 : 2; }
    streakFsq.material.uniforms.tRefl.value = r.rt.texture;
    renderer.setRenderTarget(r.streak); streakFsq.render(renderer);
    renderer.setRenderTarget(rt0);
    renderer.shadowMap.autoUpdate = sh0;
    for (const m of W.mats) m.visible = true;
    let i = 0;
    for (const o of hide) { if (!o) continue; o.visible = was[i++]; }
  };

  /** Make a ground material wet-aware: mirror reflections, rain ripples, puddles, and (rubber) a racing line that dries first. */
  W.patch = (mat, { rubber = false, puddles = true } = {}) => {
    const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
    mat.onBeforeCompile = (sh, r) => {
      if (prev) prev.call(mat, sh, r);
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWetWP;")
        .replace("#include <fog_vertex>", "#include <fog_vertex>\nvWetWP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\n" + WET_DEFS)
        .replace("#include <opaque_fragment>", (rubber ? "#define WET_RUBBER\n" : "") + (puddles ? "#define WET_PUDDLES\n" : "") + WET_MAIN + "\n#include <opaque_fragment>");
    };
    const tag = "|wet2" + (rubber ? "r" : "") + (puddles ? "p" : "");
    mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : prev ? String(prev) : "") + tag;
    mat.needsUpdate = true;
    W.mats.push(mat);   // hidden while the mirror renders: the ground itself is the mirror
    return mat;
  };
  /** A new circuit: its ground materials are new ones, and nothing of the old one is still in the air. */
  W.resetCircuit = () => { W.mats.length = 0; W.clear(); };

  // ---------------------------------------------------------------- per-frame
  const rnd = Math.random;
  const ring = (sys, N, attrs) => {   // upload what was born this frame (the ring may have wrapped)
    if (!sys.n) return;
    for (const [a, n] of attrs) {
      if (sys.n >= N) a.addUpdateRange(0, N * n);
      else { const end = sys.from + sys.n; a.addUpdateRange(sys.from * n, Math.min(sys.n, N - sys.from) * n); if (end > N) a.addUpdateRange(0, (end - N) * n); }
      a.needsUpdate = true;
    }
    sys.n = 0; sys.from = sys.head;
  };
  let splashAcc = 0;
  const carAcc = new Map(), _fx = new THREE.Vector3();
  /**
   * cars: interpolated cars; glow(id): 0..1 how bright that car's rain light is now; head: are the front lights on;
   * wx: { rain, wet } smoothed; cam: the camera; fog: scene.fog; t: seconds
   */
  W.update = ({ cars, glow, head = false, dt, wx, cam, fog, t }) => {
    const wet = wx.wet, rainI = wx.rain;
    if (t - T0.v > 1500) {   // keep the particle clock small: move its zero, and every birth time with it
      T0.v += 1200;
      for (let i = 0; i < MIST; i++) mist.T.array[i * 4] -= 1200;
      for (let i = 0; i < DROPS; i++) drops.T.array[i * 4] -= 1200;
      mist.until -= 1200; mist.T.needsUpdate = drops.T.needsUpdate = true;
    }
    const now = t - T0.v;
    CU.uTime.value = now;
    U.uWetAmt.value = wet; U.uWetRain.value = rainI; U.uWetTime.value = t % 3600;
    const water = smooth01(0.06, 0.55, wet);   // standing water to throw
    const cp = cam.position, tanF = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    // -------- emit, nearest cars first so a full pool starves the far ones
    const P0 = mist.P0.array, V0 = mist.V0.array, MT = mist.T.array, MQ = mist.Q.array, MK = mist.K.array;
    const D0 = drops.P0.array, DV = drops.V0.array, DT = drops.T.array, DC = drops.C.array;
    const puff = (p, vx, vy, vz, born, life, s0, s1, a0, hd, vd, lift, grow, gr = 1) => {
      const i = mist.head; mist.head = (i + 1) % MIST; mist.n++;
      let o = i * 3; P0[o] = p[0]; P0[o + 1] = p[1]; P0[o + 2] = p[2]; V0[o] = vx; V0[o + 1] = vy; V0[o + 2] = vz;
      o = i * 4; MT[o] = born; MT[o + 1] = life; MT[o + 2] = s0; MT[o + 3] = s1;
      MQ[o] = a0; MQ[o + 1] = rnd() * 6.283; MQ[o + 2] = (rnd() - 0.5) * 0.7; MQ[o + 3] = ((rnd() * 4) | 0) + 4 * gr;
      MK[o] = hd; MK[o + 1] = vd; MK[o + 2] = lift; MK[o + 3] = grow;
      if (born + life > mist.until) mist.until = born + life;
    };
    const drop = (p, vx, vy, vz, born, life, drag, size, bright, grav, tint, st = 0) => {
      const i = drops.head; drops.head = (i + 1) % DROPS; drops.n++;
      let o = i * 3; D0[o] = p[0]; D0[o + 1] = p[1]; D0[o + 2] = p[2]; DV[o] = vx; DV[o + 1] = vy; DV[o + 2] = vz;
      o = i * 4; DT[o] = born; DT[o + 1] = life; DT[o + 2] = drag; DT[o + 3] = size;
      DC[o] = bright; DC[o + 1] = grav; DC[o + 2] = tint; DC[o + 3] = st;
    };
    const lights = [];
    if (cars.length) {
      const order = cars.map((c) => [c, Math.hypot(c.x - cp.x, -c.y - cp.z)]).sort((a, b) => a[1] - b[1]);
      // how much mist the cars in view want between them: if it is more than the pool holds, everyone gets a share
      let want = 0;
      const plan = [];
      for (const [c, d] of order) {
        const v = c.v || 0;
        const g = glow ? glow(c.id) : 0;
        if (g > 0.02 && lights.length < 24) { const ch = Math.cos(c.h), sh = Math.sin(c.h); lights.push([c.x + ch * R_LIGHT[0], R_LIGHT[1], -(c.y + sh * R_LIGHT[0]), g, c, d]); }
        if (water < 0.01 || v < 5 || d > 900 || c.st === "pit_in" || c.st === "pit" || c.st === "garage") continue;
        const sp = smooth01(6, 75, v) ** 1.25, I = water * sp;
        if (I < 0.015) continue;
        const m = d * tanF;                                                    // half the height of the picture at the car, in metres: how small it is on screen
        const lod = m < 14 ? 1 : Math.max(0.1, 14 / m);
        if (m > 420) continue;
        const rk = lod * smooth01(3, 28, v) * W.rateK;
        want += 1750 * rk;
        plan.push([c, d, v, sp, I, lod, rk, m]);
      }
      const share = Math.min(1, MIST * 0.92 / Math.max(1, want));
      for (const [c, d, v, sp, I, lod0, rk0, m] of plan) {
        const rk = rk0 * share, lod = lod0 * share;
        const ch = Math.cos(c.h), sh = Math.sin(c.h), vx = ch * v, vz = -sh * v;
        const at = (a, l, h) => [c.x + ch * a - sh * l, h, -(c.y + sh * a + ch * l)];
        const acc = carAcc.get(c.id) || carAcc.set(c.id, { rw: 0, ce: 0, fw: 0, gb: 0, wk: 0, d1: 0, d2: 0, d3: 0, d4: 0, d5: 0, d6: 0 }).get(c.id);
        const run = (key, rate, fn) => { const a = acc[key] + rate * dt, n = Math.min(400, Math.floor(a)); acc[key] = a - Math.floor(a); for (let j = 0; j < n; j++) fn((j + rnd()) / n); };
        const ls = 1 / Math.sqrt(Math.max(0.05, lod)), aI = Math.min(1, 0.3 + 0.8 * I), hi = 0.45 + 0.55 * sp, big = 0.6 + 0.4 * sp;
        // --- mist. u: how far back in this frame it was born (the car was u * dt * v further back then)
        run("rw", 460 * rk, (u) => {   // off the rear tyres: thrown up, out and forward, the air stops it and the car leaves it behind
          const sd = rnd() < 0.5 ? 1 : -1, k = 0.45 + rnd() * 0.27, up = (0.07 + rnd() * 0.2) * v * hi, lat = sd * rnd() * 0.085 * v + (rnd() - 0.5) * 2.5;
          puff(at(-2.35 - rnd() * 0.4 - u * dt * v, sd * (0.72 + (rnd() - 0.5) * 0.3), 0.25 + rnd() * 0.4), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
            1.0 + rnd() * 0.8, (0.34 + rnd() * 0.26) * ls, (2.6 + rnd() * 1.8) * big * ls, (0.5 + rnd() * 0.3) * aI, 1.6 + rnd() * 0.8, 2.6 + rnd() * 1.2, -0.15 + rnd() * 0.35, 2.2 + rnd() * 1.0);
        });
        run("ce", 260 * rk, (u) => {   // the diffuser and the rear wing pull the middle of it up into the tall plume
          const k = 0.5 + rnd() * 0.25, up = (0.11 + rnd() * 0.22) * v * hi, lat = (rnd() - 0.5) * 0.11 * v;
          puff(at(-2.9 - rnd() * 0.5 - u * dt * v, (rnd() - 0.5) * 1.0, 0.35 + rnd() * 0.6), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
            1.2 + rnd() * 0.8, (0.45 + rnd() * 0.3) * ls, (3.2 + rnd() * 1.8) * big * ls, (0.55 + rnd() * 0.3) * aI, 1.5 + rnd() * 0.7, 2.4 + rnd() * 1.0, rnd() * 0.3, 2.0 + rnd() * 0.9);
        });
        run("fw", 140 * rk, (u) => {   // the front tyres: lower, and pushed out sideways round the car
          const sd = rnd() < 0.5 ? 1 : -1, k = 0.5 + rnd() * 0.3, up = (0.02 + rnd() * 0.07) * v, lat = sd * (0.03 + rnd() * 0.07) * v;
          puff(at(1.25 - rnd() * 0.4 - u * dt * v, sd * (0.95 + rnd() * 0.15), 0.12 + rnd() * 0.3), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
            0.7 + rnd() * 0.5, (0.28 + rnd() * 0.18) * ls, (1.4 + rnd() * 1.0) * big * ls, (0.26 + rnd() * 0.18) * aI, 1.8 + rnd() * 0.8, 3.0 + rnd(), 0, 2.2 + rnd() * 0.8);
        });
        run("gb", 80 * rk, (u) => {    // what is left lying over the track behind it: a long, low fog bank
          const k = 0.15 + rnd() * 0.3, lat = (rnd() - 0.5) * 0.1 * v;
          puff(at(-2.6 - rnd() - u * dt * v, (rnd() - 0.5) * 2.2, 0.2 + rnd() * 0.2), vx * k - sh * lat, rnd() * 0.04 * v, vz * k - ch * lat, now - u * dt,
            1.6 + rnd() * 0.8, (0.8 + rnd() * 0.4) * ls, (3.5 + rnd() * 2.0) * big * ls, (0.09 + rnd() * 0.05) * aI, 1.2 + rnd() * 0.5, 2.0 + rnd(), 0.1 + rnd() * 0.25, 1.0 + rnd() * 0.5, 0);
        });
        run("wk", 640 * rk, (u) => {   // the wake: every tyre ploughs a white sheet of water out to its side (the fronts throw it up in a fan that arcs over and falls), and it goes with the car
          const sd = rnd() < 0.5 ? 1 : -1, front = rnd() < 0.55, k = 0.82 + rnd() * 0.16, r1 = rnd(), lat = sd * (1.5 + r1 * (front ? 7 : 4.5)) * hi;
          puff(at((front ? 1.35 : -2.15) - rnd() * 0.5 - u * dt * v, sd * (0.98 + rnd() * 0.12), 0.1 + rnd() * 0.12), vx * k - sh * lat, front ? 0.6 + r1 * 3.4 * hi : 0.3 + rnd() * 1.1, vz * k - ch * lat, now - u * dt,
            0.3 + rnd() * 0.25, (0.42 + rnd() * 0.22) * ls, (1.0 + rnd() * 0.7) * ls, (0.2 + rnd() * 0.14) * aI, 2.4 + rnd(), front ? 1.2 : 3.0 + rnd(), front ? -1.2 : 0, 3.0 + rnd(), 2);
        });
        // --- droplets (cars big enough on screen to see them)
        const dk = (m < 26 ? 1 : Math.max(0, 1 - (m - 26) / 70)) * W.rateK * (0.3 + 0.7 * I) * smooth01(3, 24, v);
        if (dk > 0.01) {
          run("d1", 2600 * dk, (u) => {   // fountains off the rear tyres
            const sd = rnd() < 0.5 ? 1 : -1, k = 0.5 + rnd() * 0.5, r2 = rnd(), up = (0.05 + r2 * r2 * 0.24) * v * hi, lat = sd * rnd() * 0.06 * v + (rnd() - 0.5) * 2;
            drop(at(-2.3 - rnd() * 0.25 - u * dt * v, sd * (0.6 + rnd() * 0.36), 0.12 + rnd() * 0.55), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
              0.3 + rnd() * 0.5, 2.2 + rnd() * 3, 0.0012 + rnd() * 0.0026, 0.5 + rnd() * 0.7, 1, 1, rnd() < 0.3 ? 5 + rnd() * 6 : 0);
          });
          run("d2", 2000 * dk, (u) => {   // fans off the front tyres, out to the side
            const sd = rnd() < 0.5 ? 1 : -1, k = 0.8 + rnd() * 0.2, r2 = rnd(), up = (0.01 + r2 * r2 * 0.12) * v, lat = sd * (0.05 + rnd() * 0.16) * v;
            drop(at(1.55 - rnd() * 0.45 - u * dt * v, sd * (1.0 + rnd() * 0.08), 0.03 + rnd() * 0.3), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
              0.22 + rnd() * 0.3, 2.5 + rnd() * 2.5, 0.0012 + rnd() * 0.0024, 0.45 + rnd() * 0.6, 1, 0.5, rnd() < 0.6 ? 5 + rnd() * 7 : 0);
          });
          run("d3", 4000 * dk, (u) => {   // the bow wake: sheets pushed out along the ground from every contact patch, a V behind the car
            const sd = rnd() < 0.5 ? 1 : -1, front = rnd() < 0.62, k = 0.84 + rnd() * 0.16, lat = sd * (2 + rnd() * 8) * hi;
            drop(at((front ? 1.4 : -2.2) - rnd() * 0.3 - u * dt * v, sd * (0.98 + rnd() * 0.1), 0.02 + rnd() * 0.06), vx * k - sh * lat, 0.3 + rnd() * 1.6, vz * k - ch * lat, now - u * dt,
              0.16 + rnd() * 0.28, 3 + rnd() * 3, 0.0012 + rnd() * 0.0022, 0.6 + rnd() * 0.5, 1, front ? 0.2 : 1, rnd() < 0.4 ? 2 + rnd() * 4 : 0);
          });
          run("d5", 2600 * dk, (u) => {   // the fountain: water flung up and out off the rear tyres and the diffuser. Under a broadcast shutter every drop of it is a line, and head-on they fan out round the car
            const k = 0.55 + rnd() * 0.35, r2 = rnd(), up = (0.05 + r2 * 0.22) * v * hi, lat = (rnd() - 0.5) * 0.3 * v * (0.4 + 0.6 * r2);
            drop(at(-2.4 - rnd() * 0.5 - u * dt * v, (rnd() - 0.5) * 1.7, 0.15 + rnd() * 0.45), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
              0.35 + rnd() * 0.5, 2.0 + rnd() * 2.2, 0.0012 + rnd() * 0.002, 0.45 + rnd() * 0.45, 1, 0.4, 8 + rnd() * 7);
          });
          run("d6", 3200 * dk, (u) => {   // the bow wave: where a front tyre meets the standing water it throws a white sheet out to its side, and that sheet stays with the wheel
            const sd = rnd() < 0.5 ? 1 : -1, k = 0.9 + rnd() * 0.1, r2 = rnd(), up = (0.012 + r2 * 0.05) * v * hi, lat = sd * (0.03 + rnd() * 0.1) * v * hi;
            drop(at(1.55 - rnd() * 0.5 - u * dt * v, sd * (1.02 + rnd() * 0.1), 0.02 + rnd() * 0.12), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
              0.07 + rnd() * 0.11, 0.5 + rnd() * 1.0, 0.002 + rnd() * 0.003, 0.7 + rnd() * 0.6, 1, 0.15, 2 + rnd() * 4);
          });
          run("d4", 1400 * dk, (u) => {   // fine drops carried up in the plume
            const k = 0.4 + rnd() * 0.4, up = (0.08 + rnd() * 0.2) * v * hi, lat = (rnd() - 0.5) * 0.1 * v;
            drop(at(-2.6 - rnd() * 0.8 - u * dt * v, (rnd() - 0.5) * 1.5, 0.3 + rnd() * 0.6), vx * k - sh * lat, up, vz * k - ch * lat, now - u * dt,
              0.4 + rnd() * 0.6, 3 + rnd() * 2.5, 0.001 + rnd() * 0.002, 0.4 + rnd() * 0.5, 0.6, 1, rnd() < 0.25 ? 4 + rnd() * 6 : 0);
          });
        }
      }
    }
    ring(mist, MIST, [[mist.P0, 3], [mist.V0, 3], [mist.T, 4], [mist.Q, 4], [mist.K, 4]]);
    ring(drops, DROPS, [[drops.P0, 3], [drops.V0, 3], [drops.T, 4], [drops.C, 4]]);
    // -------- the rain lights light the spray (the nearest few), and every light has a halo in the wet air
    {
      const LP = CU.uLP.value, LC = CU.uLC.value;
      for (let i = 0; i < NL; i++) {
        const L = lights[i];
        if (L) { LP[i * 3] = L[0]; LP[i * 3 + 1] = L[1]; LP[i * 3 + 2] = L[2]; LC[i * 3] = 3.2 * L[3]; LC[i * 3 + 1] = 0.1 * L[3]; LC[i * 3 + 2] = 0.065 * L[3]; }
        else { LP[i * 3 + 1] = -1e4; LC[i * 3] = LC[i * 3 + 1] = LC[i * 3 + 2] = 0; }
      }
      const PS = glows.PS.array, GC = glows.Col.array, GD = glows.Dir.array, haze = 0.35 + 0.65 * Math.min(1, rainI * 1.3 + wet * 0.3);
      let n = 0;
      for (const L of lights) {
        if (n >= GLOWS - 2) break;
        const c = L[4], ch = Math.cos(c.h), sh = Math.sin(c.h);
        PS[n * 4] = L[0]; PS[n * 4 + 1] = L[1]; PS[n * 4 + 2] = L[2]; PS[n * 4 + 3] = 0.3 + 0.25 * haze;
        GC[n * 3] = 3.2 * L[3] * haze; GC[n * 3 + 1] = 0.11 * L[3] * haze; GC[n * 3 + 2] = 0.07 * L[3] * haze;
        GD[n * 3] = -ch; GD[n * 3 + 1] = 0.1; GD[n * 3 + 2] = sh; n++;
        if (!head || L[5] > 500) continue;
        for (const sd of [-1, 1]) {
          if (n >= GLOWS) break;
          PS[n * 4] = c.x + ch * (HEAD_LIGHT[0] + 0.03) - sh * sd * HEAD_LIGHT[2]; PS[n * 4 + 1] = HEAD_LIGHT[1]; PS[n * 4 + 2] = -(c.y + sh * (HEAD_LIGHT[0] + 0.03) + ch * sd * HEAD_LIGHT[2]); PS[n * 4 + 3] = 0.07 + 0.05 * haze;
          GC[n * 3] = 2.2 * haze; GC[n * 3 + 1] = 2.3 * haze; GC[n * 3 + 2] = 2.5 * haze;
          GD[n * 3] = ch; GD[n * 3 + 1] = 0; GD[n * 3 + 2] = -sh; n++;
        }
      }
      for (let i = n; i < (glows.n || 0); i++) PS[i * 4 + 3] = 0;
      if (n || glows.n) { glows.PS.needsUpdate = glows.Col.needsUpdate = glows.Dir.needsUpdate = true; }
      glows.n = n; glows.mesh.visible = n > 0; gstreak.mesh.visible = n > 0 && W.reflScale > 0;
    }
    // -------- colours
    {
      const g = Math.min(1, rainI * 1.2), lit = night ? 1.15 : 1.5 - 0.35 * g;
      mist.m.uniforms.uAmb.value.setRGB(0.96 * lit, 0.985 * lit, 1.04 * lit);
      if (fog) { mist.m.uniforms.uFogCol.value.copy(fog.color); mist.m.uniforms.uFogD.value = fog.density; }
      drops.m.uniforms.uCol.value.setScalar(night ? 1.25 : 0.8);
      grain.m.uniforms.uCol.value.setScalar(night ? 1.1 : 0.6); grain.mesh.visible = W.grain;
      const rb = night ? 1.5 : 0.9;
      for (const L of rain.layers) { L.mesh.visible = rainI > 0.02; L.m.uniforms.uInten.value = Math.min(1, rainI * 1.25); L.m.uniforms.uCol.value.setRGB(0.9 * rb * L.bright, 0.95 * rb * L.bright, 1.05 * rb * L.bright); }
    }
    // -------- splashes: rain hitting the ground around where the camera looks
    {
      const L = splash.list;
      if (rainI > 0.03 && cp.y < 60) {
        cam.getWorldDirection(_fx);
        const cx = cp.x + _fx.x * 14, cz = cp.z + _fx.z * 14;
        splashAcc += rainI * (mobile ? 260 : 1300) * dt;
        while (splashAcc >= 1 && L.length < SPL) {
          splashAcc -= 1;
          const ang = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 24;
          L.push({ x: cx + Math.cos(ang) * rr, z: cz + Math.sin(ang) * rr, age: 0, life: 0.07 + rnd() * 0.09, s: 0.018 + rnd() * 0.03 });
        }
        if (splashAcc > 10) splashAcc = 10;
      }
      const P = splash.pos.array, A = splash.a.array, S = splash.sz.array;
      let n = 0;
      for (let i = 0; i < L.length; i++) {
        const p = L[i];
        p.age += dt; if (p.age >= p.life) continue;
        const k = p.age / p.life;
        P[n * 3] = p.x; P[n * 3 + 1] = PLANE_Y + 0.04 + k * 0.05; P[n * 3 + 2] = p.z;
        A[n] = (night ? 0.9 : 0.5) * (1 - k); S[n] = p.s * (0.6 + k * 1.6);
        L[n++] = p;
      }
      L.length = n;
      splash.pts.geometry.setDrawRange(0, n); splash.pts.visible = n > 0;
      splash.pos.needsUpdate = splash.a.needsUpdate = splash.sz.needsUpdate = true;
    }
    // -------- floodlights
    if (lamps.halo) { const u = lamps.halo.material.uniforms; u.haze.value = Math.min(1, rainI * 1.3); u.size.value = 2.2 + 5.5 * rainI; u.glow.value = night ? 1 : 0.35; }
    if (lamps.beams) { const u = lamps.beams.material.uniforms; u.k.value = (night ? 0.05 : 0.018) * smooth01(0.05, 0.8, rainI); u.time.value = t % 600; lamps.beams.visible = u.k.value > 0.001; }
    if (carAcc.size > cars.length + 8) for (const id of carAcc.keys()) if (!cars.some((c) => c.id === id)) carAcc.delete(id);
    // nothing in the air, nothing falling: the whole pass is skipped
    W.sprayPass.enabled = rainI > 0.02 || mist.until > now || glows.n > 0 || splash.list.length > 0;
    W.depthPass.enabled = W.sprayPass.enabled || W.dofPass.enabled;
  };
  W.clear = () => {
    mist.T.array.fill(0); drops.T.array.fill(0); mist.T.needsUpdate = drops.T.needsUpdate = true; mist.until = -1;
    mist.n = drops.n = 0; mist.from = mist.head; drops.from = drops.head; splash.list.length = 0; carAcc.clear(); haveLast = false;
  };
  W._dbg = { mist, grain, drops, rain, glows, gstreak, splash, fxScene, mistScene, CU, depthRT, mistRT };
  W.stats = () => ({ mistUntil: mist.until - CU.uTime.value, spray: W.sprayPass.enabled, dof: W.dofPass.enabled, maxCoc: W.maxCoc(), focus: W.focus.dist });
  return W;
}

// ------------------------------------------------------------------ GLSL for the patched ground materials
const WET_DEFS = `
varying vec3 vWetWP;
uniform sampler2D tWetRefl; uniform sampler2D tWetStreak; uniform mat4 wetReflMat; uniform float uWetAmt, uWetRain, uWetTime, uWetReflOn, uWetReflK;
float wetH(vec2 p){ p = fract(p * vec2(233.34, 851.73)); p += dot(p, p + 23.45); return fract(p.x * p.y); }
float wetN(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wetH(i), wetH(i + vec2(1, 0)), f.x), mix(wetH(i + vec2(0, 1)), wetH(i + vec2(1, 1)), f.x), f.y); }
float wetF(vec2 p){ return 0.5 * wetN(p) + 0.25 * wetN(p * 2.07 + 13.1) + 0.125 * wetN(p * 4.11 + 41.7) + 0.0625 * wetN(p * 8.3 + 7.7); }
// one raindrop's ring in each cell: returns the slope it puts on the water
vec2 wetRing(vec2 p, float t) {
  vec2 id = floor(p), f = fract(p) - 0.5;
  float h = wetH(id), ph = fract(t * (0.9 + 0.5 * h) + h * 7.0);
  vec2 c = (vec2(wetH(id + 3.1), wetH(id + 7.7)) - 0.5) * 0.4, d = f - c;
  float r = length(d), rr = ph * 0.42, x = (r - rr) * 26.0;
  float ring = sin(x * 3.0) * exp(-x * x) * (1.0 - ph) * (1.0 - ph);
  return r > 1e-3 ? d / r * ring : vec2(0.0);
}`;
const WET_MAIN = `
{
  vec3 wwp = vWetWP; float wdc = length(wwp - cameraPosition);
  float wl = uWetAmt;
#ifdef WET_RUBBER
  wl *= 1.0 - 0.8 * clamp(rb.r * 1.7, 0.0, 1.0) * smoothstep(0.6, 0.18, uWetAmt);   // a drying track: the racing line goes first
#endif
  float pud = 0.0;
#ifdef WET_PUDDLES
  pud = smoothstep(0.5, 0.68, wetF(wwp.xz * 0.21 + 11.0)) * smoothstep(0.3, 0.75, uWetAmt);   // standing water in the low spots
#endif
  float film = clamp(wl * 1.4, 0.0, 1.0);
  if (film > 0.01 && uWetReflOn > 0.5) {
    vec3 V = normalize(cameraPosition - wwp);
    float cv = clamp(V.y, 0.0, 1.0), F = 0.03 + 0.97 * pow(1.0 - cv, 4.0);
    vec2 rip = vec2(0.0);
    if (uWetRain > 0.01 && wdc < 40.0) {
      rip = (wetRing(wwp.xz * 2.6, uWetTime) + wetRing(wwp.xz * 2.6 * 1.37 + 5.3, uWetTime * 1.13 + 0.4)) * uWetRain * (1.0 - smoothstep(10.0, 40.0, wdc));
    }
    vec4 pc = wetReflMat * vec4(wwp, 1.0);
    vec2 ruv = pc.xy / pc.w;
    // the rough surface: every facet tilts its own way, so a streak is not a clean bar but a column of glints
    vec2 fw = fwidth(wwp.xz);
    float near = clamp(1.0 - max(fw.x, fw.y) * 40.0, 0.0, 1.0);
    float g1 = wetH(floor(wwp.xz * 25.0)) - 0.5;                                   // grit: each stone of the surface tips the light its own way (only where one is bigger than a pixel)
    vec3 rough = texture2D(tWetStreak, ruv + rip * 0.03 + vec2(0.0, g1 * 0.014 * near)).rgb;
    vec3 still = texture2D(tWetRefl, ruv + rip * 0.016, 0.8).rgb;                  // standing water keeps the picture
    vec3 rc = mix(rough, still, pud * 0.8);
    float edge = smoothstep(0.0, 0.04, ruv.x) * smoothstep(1.0, 0.96, ruv.x) * smoothstep(0.0, 0.04, ruv.y) * smoothstep(1.0, 0.96, ruv.y);
    float k = clamp(F * film * mix(0.62, 1.0, pud) * edge * uWetReflK, 0.0, mix(0.8, 0.92, pud));
    outgoingLight = outgoingLight * (1.0 - k * 0.8) + rc * k;
  }
}`;
