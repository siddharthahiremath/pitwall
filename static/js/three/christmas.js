// The holiday circuit (js/festive.js turns it on): snow falling around the camera, strings of coloured bulbs along
// the top of the catch fences, and fairy lights wound round the trees (a spiral up every conifer, a scatter over each
// broadleaf crown). Everything is GPU points: one draw call for all the bulbs, one for the snow. Bulbs are HDR, so the
// bloom pass gives them their glow, and they twinkle on the shared shader clock.
// view3d.js tags the tree meshes (userData.treeKind) and hands over the fence runs; this file only reads them.
import * as THREE from "three";
import { LandMaterial } from "./hills.js";
import { festive } from "../festive.js";
import { buildSnow, snowify } from "./snow.js";

const PALETTE = [[1, 0.06, 0.03], [0.06, 1, 0.12], [0.12, 0.3, 1], [1, 0.55, 0.1], [1, 0.12, 0.6]];
const WARM = [1, 0.72, 0.4];

function rng(seed) {   // small seeded generator: the same lights on every visit
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const BULB_VS = `
  attribute vec3 color; attribute float phase;
  uniform float time; uniform float scale; uniform float size; uniform float fogD; uniform float on;
  varying vec3 vC;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float d = max(0.1, -mv.z);
    // Most bulbs breathe slowly; about one in five blinks, like a real string with a flasher bulb.
    float rate = 0.8 + fract(phase * 7.31) * 1.6;
    float tw = fract(phase * 3.7) < 0.2 ? step(0.45, fract(time * 0.5 + phase)) : 0.6 + 0.4 * sin(time * rate + phase * 6.2832);
    float px = size * scale / d;
    float shrink = sqrt(min(1.0, px / 2.0));                 // far away: a 2 px spark, dimmed instead of shrunk
    float fog = exp(-fogD * fogD * d * d);
    vC = color * (5.0 + 12.0 * tw) * shrink * fog * on;
    gl_PointSize = max(2.0, px);
    gl_Position = projectionMatrix * onLand(mv);
  }`;
const BULB_FS = `
  varying vec3 vC;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    gl_FragColor = vec4(vC * (exp(-r2 * 7.0) + 0.28 * exp(-r2 * 2.2)), 1.0);
  }`;

function bulbMaterial(time, size) {
  return new LandMaterial({
    uniforms: { time, scale: { value: 800 }, size: { value: size }, fogD: { value: 0 }, on: { value: 0 } },
    vertexShader: BULB_VS, fragmentShader: BULB_FS,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false,
  });
}

function points(list, mat) {
  const n = list.length / 7, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), ph = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i * 7;
    pos[i * 3] = list[j]; pos[i * 3 + 1] = list[j + 1]; pos[i * 3 + 2] = list[j + 2];
    col[i * 3] = list[j + 3]; col[i * 3 + 1] = list[j + 4]; col[i * 3 + 2] = list[j + 5];
    ph[i] = list[j + 6];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.setAttribute("phase", new THREE.BufferAttribute(ph, 1));
  g.computeBoundingSphere();
  const p = new THREE.Points(g, mat);
  p.userData.noAO = true; p.renderOrder = 6;
  return p;
}

// ---------------------------------------------------------------- lights on the trees
function treeLights(scene, mobile, R) {
  const out = [], m = new THREE.Matrix4(), v = new THREE.Vector3();
  scene.traverse((o) => {
    if (!o.isInstancedMesh || o.userData.treeKind == null) return;
    const conifer = o.userData.treeKind === 1;
    o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox, h = bb.max.y - bb.min.y;
    const cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
    const hx = (bb.max.x - bb.min.x) / 2, hz = (bb.max.z - bb.min.z) / 2;
    const per = conifer ? (mobile ? 16 : 40) : (mobile ? 12 : 34);
    for (let i = 0; i < o.count; i++) {
      o.getMatrixAt(i, m);
      const style = R();   // the whole tree: multicolour, warm white or one colour
      const one = PALETTE[Math.floor(R() * PALETTE.length)];
      const turns = 3 + R() * 2, a0 = R() * 6.28;
      for (let k = 0; k < per; k++) {
        const t = (k + R() * 0.6) / per;
        if (conifer) {   // a spiral from the lowest boughs to just under the tip
          const y = bb.min.y + h * (0.14 + 0.82 * t), r = (1 - (y - bb.min.y) / h) * 1.08;
          const a = a0 + t * turns * 6.2832;
          v.set(cx + Math.cos(a) * hx * r, y, cz + Math.sin(a) * hz * r);
        } else {         // over the crown, mostly the outside and the top
          const a = R() * 6.2832, up = -0.35 + R() * 1.35, c = Math.sqrt(Math.max(0, 1 - up * up));
          v.set(cx + Math.cos(a) * c * hx * 1.02, bb.min.y + h * 0.62 + up * h * 0.38, cz + Math.sin(a) * c * hz * 1.02);
        }
        v.applyMatrix4(m);
        const c = style < 0.55 ? PALETTE[(k + Math.floor(a0 * 3)) % PALETTE.length] : style < 0.82 ? WARM : one;
        out.push(v.x, v.y, v.z, c[0], c[1], c[2], R());
      }
    }
  });
  return out;
}

// ---------------------------------------------------------------- strings along the catch fences
function fenceLights(runs, R) {
  const bulbs = [], wire = [];
  const TOP = 4.12, SAG = 0.42, POST = 9, GAP = 0.55;
  for (const [w, closed] of runs || []) {
    const pts = closed ? [...w, w[0]] : w;
    let acc = 0, next = 0, k = 0;
    const span = (s) => { const t = (s % POST) / POST; return TOP - SAG * 4 * t * (1 - t); };   // a swag between posts
    let prev = null;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], seg = Math.hypot(x1 - x0, y1 - y0);
      while (next <= acc + seg) {
        const u = (next - acc) / seg, x = x0 + (x1 - x0) * u, z = -(y0 + (y1 - y0) * u), y = span(next);
        const c = PALETTE[k++ % 4];
        bulbs.push(x, y - 0.06, z, c[0], c[1], c[2], R());
        if (prev) wire.push(...prev, x, y, z);
        prev = [x, y, z];
        next += GAP;
      }
      acc += seg;
    }
  }
  return { bulbs, wire };
}

/** Build the decorations into the scene. -> { update(camera, renderer, fog, rain), overcast() } */
export function buildFestive({ scene, fenceRuns, mobile, time, ground, banks, grass }) {
  const bladeMean = grass?.U.uMean.value.clone();   // photo: the blade grass frosts over too
  const R = rng(1225);
  const cover = { value: festive() ? 1 : 0 };
  snowify(ground, cover, false);
  snowify(banks, cover, false);
  scene.traverse((o) => { if (o.isInstancedMesh && o.userData.treeKind != null) snowify(o.material, cover, true); });
  const treeMat = bulbMaterial(time, 0.42), fenceMat = bulbMaterial(time, 0.32);
  const trees = points(treeLights(scene, mobile, R), treeMat);
  const { bulbs, wire } = fenceLights(fenceRuns, R);
  const fence = points(bulbs, fenceMat);
  const wg = new THREE.BufferGeometry();
  wg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(wire), 3));
  const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x1b2a1b }));
  wires.userData.noAO = true;
  const snow = buildSnow(time, mobile);
  const group = new THREE.Group();
  group.add(trees, fence, wires, snow);
  scene.add(group);

  let level = festive() ? 1 : 0;   // eases the lights, the snow and the grey sky in and out
  let last = performance.now();
  const buf = new THREE.Vector2();
  return {
    group,
    overcast: () => level,
    update(camera, renderer, fog, rain = 0) {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
      level += ((festive() ? 1 : 0) - level) * Math.min(1, dt * 1.5);
      cover.value = level;
      if (bladeMean) grass.U.uMean.value.copy(bladeMean).lerp(new THREE.Vector3(0.62, 0.66, 0.72), 0.85 * level);
      group.visible = level > 0.01;
      if (!group.visible) return;
      const scale = renderer.getDrawingBufferSize(buf).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      for (const m of [treeMat, fenceMat]) {
        m.uniforms.scale.value = scale; m.uniforms.on.value = level;
        m.uniforms.fogD.value = fog?.density || 0;
      }
      const u = snow.material.uniforms;
      u.cam.value.copy(camera.position); u.scale.value = scale;
      u.inten.value = level * (0.75 - 0.6 * Math.min(1, rain));   // rain washes most of the snow out
      wires.visible = level > 0.5;
    },
  };
}
