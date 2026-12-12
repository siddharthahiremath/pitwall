// PITWALL Rally weather: what the sim's weather state (rally/weather.py, snapshot.weather) looks like.
//   rain      one LineSegments (one draw call): streaks falling in a box that follows the camera, slanted by the wind
//   snowfall  one Points (one draw call): flakes drifting in the same kind of box
//   fog       scene.fog thickens to the weather's visibility
//   overcast  a flatter, darker sky and sun
//   wet       land.setWeather() (darker, glossy ground and road, puddles), dust.wet (less dust, water mist), wet car paint
//   storm     a flash of lightning now and then
// world.js:  this.wx = new WeatherFx(this)   this.wx.set(weather) on each snapshot   this.wx.update(dt, camera) once a frame.
// Nothing is drawn (both objects hidden) while it is clear.
import * as THREE from "three";
import { TREE_FX } from "./forest.js";
import { snowHeight } from "./land.js";

export const WX_ICON = { clear: "☀️", overcast: "☁️", light_rain: "🌦️", storm: "⛈️", downpour: "🌊", fog: "🌫️", snow: "🌨️", custom: "🌤️" };
export const WX_NAME = { clear: "Clear", overcast: "Overcast", light_rain: "Light rain", storm: "Storm", downpour: "Downpour", fog: "Fog", snow: "Snowfall", custom: "Mixed" };

const RAIN_N = 16000, SNOW_N = 6000;
const BOX = [70, 70, 34];             // the box of weather round the camera: x, y, z metres
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const GREY_STORM = new THREE.Color(0.19, 0.21, 0.24), GREY_FOG = new THREE.Color(0.66, 0.69, 0.72), GREY_SNOW = new THREE.Color(0.7, 0.74, 0.78);

const RAIN_VERT = `
uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform vec3 uVel; uniform float uLen, uDens;
attribute vec4 seed; attribute float tip; varying float vA;
void main(){
  vec3 rel = mod(seed.xyz * uBox + uVel * uTime - uCam, uBox) - 0.5 * uBox;
  vec3 p = uCam + rel;
  vec3 dir = normalize(uVel);
  p -= dir * uLen * tip;
  float d = length(rel.xy);
  vA = (1.0 - smoothstep(18.0, 36.0, d)) * smoothstep(0.0, 1.5, d) * (1.0 - 0.55 * tip) * step(seed.w, uDens);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const RAIN_FRAG = `uniform vec3 uCol; uniform float uAlpha; varying float vA;
void main(){ if (vA < 0.01) discard; gl_FragColor = vec4(uCol, vA * uAlpha); }`;

const SNOW_VERT = `
uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform float uFall, uSize, uScale, uDens; uniform vec2 uWind;
attribute vec4 seed; varying float vA;
void main(){
  float ph = seed.w * 40.0;
  vec3 drift = vec3(uWind * 0.8 + vec2(sin(uTime * 0.9 + ph), cos(uTime * 0.7 + ph * 1.3)) * 0.6, -uFall * (0.7 + 0.6 * fract(seed.w * 91.7)));
  vec3 rel = mod(seed.xyz * uBox + drift * uTime - uCam, uBox) - 0.5 * uBox;
  vec4 mv = viewMatrix * vec4(uCam + rel, 1.0);
  float d = length(rel.xy);
  vA = (1.0 - smoothstep(16.0, 34.0, d)) * smoothstep(0.0, 1.2, d) * step(fract(seed.w * 13.37), uDens);
  gl_PointSize = vA < 0.01 ? 0.0 : clamp(uSize * uScale / max(0.5, -mv.z), 1.0, 14.0);      // a flake that isn't there costs nothing
  gl_Position = projectionMatrix * mv;
}`;
const SNOW_FRAG = `uniform float uAlpha; varying float vA;
void main(){ vec2 q = gl_PointCoord - 0.5; float r = length(q) * 2.0; if (vA < 0.01 || r > 1.0) discard;
  gl_FragColor = vec4(1.0, 1.0, 1.0, vA * uAlpha * (1.0 - r * r)); }`;

function seeds(n, withTip) {
  const k = withTip ? 2 : 1, a = new Float32Array(n * k * 4), t = new Float32Array(n * k);
  for (let i = 0; i < n; i++) {
    const x = Math.random(), y = Math.random(), z = Math.random(), w = Math.random();
    for (let j = 0; j < k; j++) { a.set([x, y, z, w], (i * k + j) * 4); t[i * k + j] = j; }
  }
  return { a, t };
}

export class WeatherFx {
  constructor(world) {
    this.world = world;
    this.w = { kind: "clear", rain: 0, fog: 0, snow: 0, cloud: 0, wind: [0, 0], wetness: 0, snow_depth: 0, puddles: 0, ice: 0, visibility: 3000, temp: 12 };   // blended, what is shown (ice: how frozen the puddles are)
    this.treeSn = 0;           // how much snow the trees carry, 0..1: builds while it snows, melts slowly when it is mild or raining
    this.tgt = null; this.t = 0; this.flash = 0; this.nextFlash = 6; this.carsT = 0; this.carWet = -1;
    const r = seeds(RAIN_N, true);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(RAIN_N * 2 * 3), 3));
    rg.setAttribute("seed", new THREE.BufferAttribute(r.a, 4));
    rg.setAttribute("tip", new THREE.BufferAttribute(r.t, 1));
    this.rainMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, vertexShader: RAIN_VERT, fragmentShader: RAIN_FRAG,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...BOX) }, uVel: { value: new THREE.Vector3(0, 0, -16) },
        uLen: { value: 0.9 }, uDens: { value: 0 }, uCol: { value: new THREE.Color(0.75, 0.8, 0.88) }, uAlpha: { value: 0.35 } },
    });
    this.rain = new THREE.LineSegments(rg, this.rainMat);
    this.rain.frustumCulled = false; this.rain.renderOrder = 6; this.rain.visible = false;
    const s = seeds(SNOW_N, false);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(SNOW_N * 3), 3));
    sg.setAttribute("seed", new THREE.BufferAttribute(s.a, 4));
    this.snowMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG,
      uniforms: { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: new THREE.Vector3(...BOX) }, uFall: { value: 1.4 }, uSize: { value: 0.09 },
        uScale: { value: 700 }, uDens: { value: 0 }, uWind: { value: new THREE.Vector2() }, uAlpha: { value: 0.85 } },
    });
    this.snow = new THREE.Points(sg, this.snowMat);
    this.snow.frustumCulled = false; this.snow.renderOrder = 6; this.snow.visible = false;
    world.scene.add(this.rain, this.snow);
    this.base = null;
    this._c = new THREE.Color(); this._c2 = new THREE.Color(); this._grey = new THREE.Color();
  }

  /** the newest weather state from the snapshot */
  set(w) {
    if (!w) return;
    if (!Array.isArray(w.wind)) w.wind = [0, 0];
    this.tgt = w;
    if (!this.snapped) { this.snapped = true; Object.assign(this.w, w, { wind: [...w.wind], ice: w.ice || 0 }); this.treeSn = clamp((w.snow_depth || 0) * 1.1); }
  }

  /** a stage was (re)built: remember the theme's own light and sky, and weather on top of that */
  stageChanged(th, snowy) {
    const wd = this.world;
    this.base = { sky: new THREE.Color(th.sky), fog: new THREE.Color(th.fog), fogD: th.fogD, sun: 2.2, hemi: 1.1, snowy: !!snowy };
  }

  update(dt, camera) {
    const wd = this.world, w = this.w, g = this.tgt;
    this.t += dt;
    if (g) {                      // the server already eases its numbers; this only smooths the 7 Hz steps
      const k = 1 - Math.exp(-dt * 3);
      for (const f of ["rain", "fog", "snow", "cloud", "wetness", "snow_depth", "puddles", "visibility", "temp"]) w[f] = lerp(w[f], g[f] ?? w[f], k);
      w.ice = lerp(w.ice, g.ice || 0, k);                  // (an older server sends none: 0)
      w.wind[0] = lerp(w.wind[0], g.wind[0], k); w.wind[1] = lerp(w.wind[1], g.wind[1], k);
      w.kind = g.kind;
    }
    const U = this.rainMat.uniforms, V = this.snowMat.uniforms, cam = camera.position;
    // ---- rain
    const rain = clamp(w.rain), snow = clamp(w.snow), bliz = Math.min(4, Math.max(0, w.snow - 1));     // bliz: snowfall forced above 1
    this.rain.visible = rain > 0.02;
    if (this.rain.visible) {
      U.uTime.value = this.t; U.uCam.value.copy(cam);
      const hv = clamp((rain - 0.88) / 0.12);           // a downpour: denser, longer, faster streaks
      const fall = 13 + 8 * rain + 8 * hv;
      U.uVel.value.set(w.wind[0] * 1.1, w.wind[1] * 1.1, -fall);
      U.uLen.value = 0.8 + 1.2 * rain + 1.3 * hv + 0.04 * Math.hypot(w.wind[0], w.wind[1]);
      U.uDens.value = clamp(0.08 + 0.95 * rain);
      U.uAlpha.value = 0.3 + 0.4 * rain + 0.22 * hv;
      U.uCol.value.setRGB(0.62, 0.68, 0.76).multiplyScalar(0.6 + 0.4 * (1 - w.cloud * 0.5));
    }
    // ---- snow
    this.snow.visible = snow > 0.02;
    if (this.snow.visible) {
      V.uTime.value = this.t; V.uCam.value.copy(cam); V.uDens.value = clamp(0.1 + 0.95 * snow);
      V.uWind.value.set(w.wind[0], w.wind[1]); V.uFall.value = 1.1 + 0.9 * snow + 0.7 * bliz;
      V.uScale.value = (1 + 0.2 * bliz) * this.world.renderer.domElement.height / (2 * Math.tan(camera.fov * Math.PI / 360));
    }
    // ---- sky, fog, light
    const b = this.base;
    if (b) {
      this.flash *= Math.exp(-dt * 7);
      if (rain > 0.7 && (this.nextFlash -= dt) < 0) { this.flash = 1; this.nextFlash = (7 + Math.random() * 18) * (1 - 0.85 * clamp((rain - 0.88) / 0.12)); if (Math.random() < 0.4) this.nextFlash = 0.25 + Math.random() * 0.3; }
      const cloud = clamp(w.cloud), dark = clamp(0.8 * cloud + 0.3 * rain + 0.25 * clamp((rain - 0.88) / 0.12)) * (b.snowy ? 0.55 : 1);
      const grey = this._grey.copy(GREY_STORM).lerp(GREY_FOG, 1 - clamp(rain * 1.2 + (1 - cloud) * 0.3));
      if (snow > 0.05 || b.snowy) grey.lerp(GREY_SNOW, 0.5 + 0.1 * bliz);
      const f = clamp(w.fog);
      const hazeCol = this._c.copy(b.fog).lerp(grey, dark * 0.9).lerp(GREY_FOG, f * 0.7);
      const sc = wd.scene;
      if (sc.fog) {
        const far = Math.min(b.fogD[1], Math.max(60, w.visibility * 0.95));
        const near = Math.min(b.fogD[0], far * 0.1);
        sc.fog.near = near; sc.fog.far = far; sc.fog.color.copy(hazeCol);
        if (sc.background?.isColor) sc.background.copy(hazeCol);
      }
      const su = wd.sky.material.uniforms;
      su.top.value.copy(b.sky).lerp(grey, clamp(dark * 1.05)).lerp(hazeCol, f * 0.8);
      su.bottom.value.copy(hazeCol);
      if (su.sunK) su.sunK.value = (1 - clamp(cloud * 1.3)) * (1 - f);
      const fl = this.flash;
      wd.sun.intensity = b.sun * (1 - 0.78 * clamp(cloud * 0.95 + f * 0.3));
      wd.hemi.intensity = b.hemi * (1 - 0.12 * cloud) + 1.4 * fl;
      wd.renderer.toneMappingExposure = 1.05 + 0.15 * cloud + 0.8 * fl;
      su.top.value.addScalar(0.6 * fl); su.bottom.value.addScalar(0.35 * fl);
      wd.land.setWeather?.(w, this._c2.copy(su.top.value).lerp(hazeCol, 0.4));       // (hazeCol is this._c)
    }
    TREE_FX.uDim.value = 1 - 0.6 * clamp(w.cloud * 0.9 + w.rain * 0.3);
    // ---- the snow on the trees: full load after ~2.5 min of heavy snowfall (light snow takes much longer), never a jump; when it
    // is mild or raining it melts off over ~15 min; it also follows the depth lying on the ground upwards, slowly
    {
      const d = Math.min(dt, 0.25), temp = w.temp ?? 0;
      let r = 0;
      if (snow > 0.04 && temp < 3) r = Math.pow(snow + bliz, 1.3) / 150;
      else if (snow < 0.04) { const mild = temp > 0 ? 0.35 + Math.min(1, temp / 8) : 0; r = -(mild + 1.5 * rain) / 900; }
      this.treeSn = clamp(this.treeSn + r * d);
      const dep = clamp(w.snow_depth * 1.1);
      if (dep > this.treeSn) this.treeSn = Math.min(dep, this.treeSn + d / 240);
      const base = TREE_FX.snowBase || 0;
      TREE_FX.uSnow.value = base + (1 - base) * this.treeSn;
      const sdx = Math.max(0, w.snow_depth - 1);             // lying snow has no upper limit: what is above a full blanket
      wd.snowTracks?.setDepth((b?.snowy ? 0.55 + 0.45 * clamp(w.snow_depth) : clamp(w.snow_depth)) + sdx, snowHeight(Math.max(0, w.snow_depth)));
    }
    wd.dust.wet = clamp(w.wetness) * (snow > 0.1 ? 0.3 : 1);
    const fx = wd.land._fx;
    wd.dust.heavy = clamp((rain - 0.9) / 0.1); wd.dust.windW[0] = w.wind[0]; wd.dust.windW[1] = w.wind[1];
    wd.dust.snowD = clamp(w.snow_depth); wd.dust.wx = clamp(w.wetness);
    wd.obst?.deb?.snow(dt, Math.max(0, w.snow), Math.max(0, w.snow_depth), snowHeight(Math.max(0, w.snow_depth)));      // snow settles on the debris too
    wd.dust.pud = fx ? fx.uPud.value : clamp(w.puddles);
    wd.dust.ice = clamp(w.ice);              // (dust.js stops the splashes on frozen puddles)
    // ---- wet paint (cheap: only when the wetness moved, twice a second at most)
    if ((this.carsT -= dt) < 0) { this.carsT = 0.5; this.wetCars(clamp(w.wetness)); }
  }

  wetCars(wet) {
    if (Math.abs(wet - this.carWet) < 0.03 && this.carGen === this.world.carGen) return;
    this.carWet = wet; this.carGen = this.world.carGen;        // (carGen: a car was made or replaced, its paint is new)
    for (const m of this.world.cars.values()) {
      m.group.traverse((o) => {
        const mat = o.material;
        if (!mat || !mat.isMeshStandardMaterial || mat.transparent) return;
        const d = mat.userData;
        if (d.r0 == null) { d.r0 = mat.roughness; d.m0 = mat.metalness; }
        if (d.r0 > 0.8) return;                         // tyres, trim: stay matt
        mat.roughness = d.r0 * (1 - 0.55 * wet);
        mat.metalness = Math.min(1, d.m0 + 0.12 * wet);
      });
    }
  }
}
