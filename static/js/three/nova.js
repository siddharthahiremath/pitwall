// NOVA: the race car, rigged. Built from a friend's Blender model ("F1 NOVA", 7.6 M triangles, every part modelled down to
// the MGU-K) by tools_web/export_nova.py into three Draco LODs plus the internals:
//   car_nova_l0.glb  ~265 k tris  close-ups, onboard, the selected car
//   car_nova_l1.glb   ~58 k tris  mid distance
//   car_nova_l2.glb    ~8 k tris  the rest of the field
//   car_nova_inside.glb ~62 k tris  power unit, gearbox, fuel cell, battery... shown in X-ray mode (key X)
// Each glb holds one node per moving part (L{lod}_{part}), already in the car frame: x forward, y up, z to the car's right,
// metres, mid-wheelbase at x = -0.25 (where the old car had it, so cameras, crews and liveries still line up).
// The rig re-implements the Blender drivers from the model's guide: Ackermann steering about the real kingpin axis, a 2:1
// steering wheel, per-wheel spin, the DRS flap on its pivot, plus body pitch / roll / downforce squat on the sprung mass.
import * as THREE from "three";
import { LandMaterial } from "./hills.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { liveryGLSL } from "./livery.js";
import { rigidParts, fittingMaterial } from "./rig-batches.js";

const X0 = -0.25;   // model x offset (Blender car-local -> game car frame)
// Blender car-local (x fwd, y left, z up) -> game car frame (x fwd, y up, z right)
const b2g = (x, y, z) => new THREE.Vector3(x + X0, z, -y);
// rig pivots straight from the guide's bone table (section 8)
const WHEEL = { FL: b2g(1.8, 0.8, 0.36), FR: b2g(1.8, -0.8, 0.36), RL: b2g(-1.8, 0.78, 0.36), RR: b2g(-1.8, -0.78, 0.36) };
const KING = {   // kingpin: lower ball joint -> upper ball joint
  FL: [b2g(1.8, 0.675, 0.19), b2g(1.8, 0.66, 0.52)],
  FR: [b2g(1.8, -0.675, 0.19), b2g(1.8, -0.66, 0.52)],
};
const DRS_P = b2g(-2.839, 0, 1.018), DRS_MAX = 0.4538;                   // flap pivot, 26 degrees open
const SW_P = b2g(0.66, 0, 0.585), SW_AX = b2g(0.547, 0, 0.626).sub(SW_P).normalize();   // steering column
const STEER_MAX = 0.384, WB = 3.6, HT = 0.8, R_WHEEL = 0.36;
export const PIVOTS = { drs: DRS_P, sw: SW_P };
export const NOVA = { wheel: WHEEL, radius: R_WHEEL };
// the car-frame origin of the drawn parts that hang off their own pivots (js/three/deform_gp.js bends them with the body)
// Player liveries are 1024 px sheets drawn around the first car's outline (js/three/livery.js LIV). The NOVA is longer
// and lower, so each point of it reads the sheet where the same spot of the old car was: its body + wings box is
// stretched onto the old car's (bodywork + wings, both measured from the models). Old liveries keep fitting, and the
// livery template is drawn through the same map, so new ones line up exactly.
const FIT_NEW = [[-3.09, 0.035, -0.989], [2.839, 1.1, 0.989]], FIT_OLD = [[-2.757, 0.097, -1.106], [2.515, 1.108, 1.106]];
const FIT_K = [0, 1, 2].map((i) => (FIT_OLD[1][i] - FIT_OLD[0][i]) / (FIT_NEW[1][i] - FIT_NEW[0][i]));
const FIT_B = [0, 1, 2].map((i) => FIT_OLD[0][i] - FIT_NEW[0][i] * FIT_K[i]);
/** A point of the NOVA (car frame) -> where it reads the livery sheet. */
export const liveryFit = (v) => v.set(v.x * FIT_K[0] + FIT_B[0], v.y * FIT_K[1] + FIT_B[1], v.z * FIT_K[2] + FIT_B[2]);
const f4 = (x) => x.toFixed(5);
const FIT_GLSL = (pos) => `vec3(${pos}.x * ${f4(FIT_K[0])} + ${f4(FIT_B[0])}, ${pos}.y * ${f4(FIT_K[1])} + ${f4(FIT_B[1])}, ${pos}.z * ${f4(FIT_K[2])} + ${f4(FIT_B[2])})`;

const LODS = ["l0", "l1", "l2"];
const PARTS = ["body", "tub", "drs", "swheel", "hubs", "steer_FL", "steer_FR", "spin_FL", "spin_FR", "spin_RL", "spin_RR"];
let proto = null, inside = null, insideLoading = null, maskTex = null;
const loader = () => new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath("/vendor/three/examples/jsm/libs/draco/gltf/"));

function pivotOf(part) {
  if (part.startsWith("spin_")) return WHEEL[part.slice(5)];
  if (part.startsWith("steer_")) return KING[part.slice(6)][0];
  if (part === "drs") return DRS_P;
  if (part === "swheel") return SW_P;
  return null;
}
// glb -> { part: [{ geo, name, src }] } with geometry moved into its part's pivot frame
function collect(gltf, prefix, lod = 0, visibility = null) {   // lod 2: one static mesh set (far cars: no rig worth animating)
  const flat = lod === 2;
  const out = {};
  if (visibility) visibility.apply(gltf.scene, lod);
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    let n = o; while (n && !(n.name || "").startsWith(prefix)) n = n.parent;
    if (!n) return;
    let part = n.name.slice(prefix.length).replace(/\.\d+$/, "").replace(/_\d+$/, "");   // multi-material nodes: L0_body_1, ...
    // The model has "SOFT" printed on every tyre and reuses the rear light
    // on hub fasteners. Make these decisions before flattening the far rig.
    if (PAINT.raceDetail && part.startsWith("spin_") && o.material?.name==="F1_White") return;
    const hub = PAINT.hub && part!=="body" && o.material?.name==="F1_RainLight";
    if (flat || (lod === 1 && part === "swheel")) part = "body"; else if (part.startsWith("hub_")) part = "hubs";   // the four uprights share one transform
    const geo = o.geometry.clone(); geo.applyMatrix4(o.matrixWorld);
    const piv = flat ? null : pivotOf(part); if (piv) geo.translate(-piv.x, -piv.y, -piv.z);
    geo.computeBoundingSphere();
    (out[part] = out[part] || []).push({ geo, name: o.material?.name || "", src: o.material, hub });
  });
  for (const k in out) {
    const parts=mergePlain(out[k], [KEEP, KEEP_MID, KEEP_FAR][lod], k === "body", lod > 0);
    out[k]=flat ? mergeFixed(parts) : parts;
  }
  return out;
}
// Four wheel stripes share one live compound colour once the far rig is
// flattened. Keep the hub fasteners separate from the powered rear light
// even though they have the same name and source material in the file.
function mergeFixed(parts) {
  const fixed=new Map();
  for(const part of parts) {
    const g=part.geo;
    const key=[part.name,!!part.hub,!!g.index,...Object.keys(g.attributes).sort()].join("|");
    if(!fixed.has(key)) fixed.set(key,[]);
    fixed.get(key).push(part);
  }
  return Array.from(fixed.values(),group=>{
    if(group.length===1) return group[0];
    const geo=mergeGeometries(group.map(item=>item.geo),false);
    geo.computeBoundingSphere();
    return {...group[0],geo};
  });
}
// Draw calls are what costs with 22 cars: every plain-coloured material of a part (carbon, titanium, rubber, steel...)
// is baked into vertex colours and merged into one of four shared buckets (metal / not, glossy / not).
// Paint, tyre stripes, discs, lights, glass and the interior stay separate: they change per car or at runtime.
const KEEP = /^(F1_Livery|LIVW_|F1_Paint|F1_Accent|F1_TyreStripe|F1_BrakeDiscMat|F1_RainLight|DRV_Suit|HLM_Livery|F1_Interior|F1_LED|F1_Screen|F1_MirrorGlass|HLM_Visor)/;
const KEEP_MID = /^(F1_Livery|LIVW_|F1_Paint|F1_Accent|F1_TyreStripe|F1_BrakeDiscMat|F1_RainLight|DRV_Suit|HLM_Livery|F1_Interior)/;
const KEEP_FAR = /^(F1_Livery|LIVW_|F1_Paint|F1_Accent|F1_TyreStripe|F1_RainLight|HLM_Livery)/;
const buckets = new Map();
function bucketMat(metal, rough) {
  const key = `${metal}|${rough}`;
  if (!buckets.has(key)) buckets.set(key, new THREE.MeshStandardMaterial({ name: "NOVA_" + key, vertexColors: true, metalness: metal ? 0.85 : 0.15, roughness: rough ? 0.62 : 0.34, envMapIntensity: 1 }));
  return buckets.get(key);
}
function mergePlain(list, keepRe, isBody, coarse) {
  const keep = [], groups = new Map();
  for (const it of list) {
    const m = it.src;
    // The detailed race rigs animate the tread and hands individually.
    if (PAINT.raceDetail && it.name==="DRV_Glove" && !coarse) { keep.push(it); continue; }
    if (PAINT.raceDetail && it.name === "F1_Rubber" && !isBody) { keep.push(it); continue; }
    if ((keepRe.test(it.name) && (isBody || it.name !== "F1_Interior")) || !m || !m.color) { keep.push(it); continue; }
    const metal = (m.metalness ?? 0) > 0.5, rough = coarse ? !metal : (m.roughness ?? 0.5) > 0.48, key = `${metal}|${rough}`;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", it.geo.getAttribute("position")); g.setAttribute("normal", it.geo.getAttribute("normal"));
    if (it.geo.attributes.skyAccess) g.setAttribute("skyAccess", it.geo.attributes.skyAccess);
    if (it.geo.index) g.setIndex(it.geo.index);
    const n = g.getAttribute("position").count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = m.color.r; col[i * 3 + 1] = m.color.g; col[i * 3 + 2] = m.color.b; }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    (groups.get(key) || groups.set(key, { metal, rough, geos: [] }).get(key)).geos.push(g.index ? g : g);
  }
  for (const { metal, rough, geos } of groups.values()) {
    const all = geos.every((g) => g.index) ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g));
    const geo = mergeGeometries(all, false); geo.computeBoundingSphere();
    const mat = bucketMat(metal, rough);
    keep.push({ geo, name: mat.name, src: mat, bucket: true });
  }
  return keep;
}

// The live view redraws continuously. The garage only draws on demand, so
// wait for the paint mask there before rendering the parked car.
let maskReady;
function loadMask() {
  if (!maskReady) maskReady = new Promise(resolve => {
    maskTex = new THREE.TextureLoader().load("/assets/car_nova_mask.png", resolve, undefined, () => resolve(null));
    maskTex.flipY = false; maskTex.colorSpace = THREE.NoColorSpace; maskTex.anisotropy = 4;
  });
  return maskReady;
}

/** Loads the far LOD first (the field appears quickly), then the rest; calls onReady each time a level arrives. */
export function loadNova(onReady, best = 0, visibility = null) {
  proto = { lods: [null, null, null] };
  loadMask();
  const L = loader();
  for (let i = 2; i >= best; i--) {
    L.load(`/assets/car_nova_${LODS[i]}.glb`, async (g) => {
      const baked = visibility && await visibility;
      proto.lods[i] = collect(g, `L${i}_`, i, baked);
      onReady(i);
    },
      undefined, (e) => console.warn("NOVA lod", i, "failed to load", e));
  }
}
export const novaReady = () => !!(proto && proto.lods.some(Boolean));

// ---------------------------------------------------------- materials
const shared = new Map();
function sharedMat(src) {   // plain parts (carbon, titanium, rubber...): one material for the whole field
  if (!shared.has(src.uuid)) {
    const m = src.clone();
    const n = src.name;
    if (/F1_Carbon|IN_SurvivalCell/.test(n)) { m.roughness = 0.38; m.metalness = 0.25; }
    if (/F1_Rubber|RubberBoot/.test(n)) { m.roughness = 0.92; }
    if (/LED|Screen/.test(n)) m.emissiveIntensity = 1.2;
    if (/MirrorGlass|HLM_Visor/.test(n)) { m.roughness = 0.05; m.metalness = 1; }
    shared.set(src.uuid, m);
  }
  return shared.get(src.uuid);
}
// team colours: primary = the team colour; secondary = an accent chosen to read against it; tertiary = white
function palette(hex) {
  const p = new THREE.Color(hex), hsl = {}; p.getHSL(hsl);
  const lum = 0.2126 * p.r + 0.7152 * p.g + 0.0722 * p.b;
  // the accessories (wing endplates, nose, mirrors, trim...) are shades of the car's own colour, so the whole car reads as one team
  const s = new THREE.Color();
  if (lum > 0.35) s.setHSL(hsl.h, Math.min(1, hsl.s * 0.9 + 0.1), 0.11);   // light team colour: a near-black shade of it
  else if (hsl.l < 0.3) s.setHSL(hsl.h, Math.min(1, hsl.s + 0.1), Math.min(0.72, hsl.l + 0.38));   // very dark: a lighter shade
  else s.setHSL(hsl.h, Math.min(1, hsl.s + 0.05), hsl.l * 0.42);       // otherwise a deeper shade
  return { primary: p, secondary: s, tertiary: new THREE.Color().setHSL(hsl.h, Math.min(0.55, hsl.s * 0.5), 0.9) };   // (tertiary: a pale tint)
}
// body paint finish; view3d.js deepens the lacquer for ?photo=1 before the first car is built
export const PAINT = { clearcoatRoughness: 0.05, envMapIntensity: 0.9 };
// the body paint: the model's own livery shader (mask R = secondary, G = bare carbon, B = tertiary) + a player's
// uploaded livery projected on top (js/three/livery.js), + an X-ray fade for the cutaway view
function liveryMat(pal, liv) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: PAINT.clearcoatRoughness, envMapIntensity: PAINT.envMapIntensity });
  m.userData.xray = { value: 0 }; m.userData.scuff = { value: new Float32Array(6) };   // scuff: how chipped each damage zone's paint is
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { livMask: { value: maskTex }, livMap: { value: liv }, cPri: { value: pal.primary }, cSec: { value: pal.secondary }, cTer: { value: pal.tertiary }, xray: m.userData.xray, scuff: m.userData.scuff });
    sh.vertexShader = "varying vec3 vLivP;\nvarying vec3 vLivN;\nvarying vec2 vMaskUv;\nvarying vec3 vCarP;\n" + sh.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\n  vLivP = " + FIT_GLSL("position") + ";\n  vLivN = normal;\n  vMaskUv = uv;\n  vCarP = position;");
    sh.fragmentShader = `uniform sampler2D livMask; uniform vec3 cPri, cSec, cTer; uniform float xray; uniform float scuff[6]; varying vec2 vMaskUv; varying vec3 vCarP;
// the damage zone a point of the bodywork belongs to (the same boxes as zoneAt() below) -> how chipped that zone's paint is
float scuffAt(vec3 p) {
  float az = abs(p.z);
  if (p.x > 2.1 && p.y < 0.5 && az > 0.2) return p.z < 0.0 ? scuff[0] : scuff[1];
  if (p.x < -2.66 && p.y > 0.28) return scuff[2];
  if (az > 0.3 && p.x > -1.65 && p.x < 0.5 && p.y > 0.14) return p.z < 0.0 ? scuff[3] : scuff[4];
  if (p.y < 0.13 && p.x > -2.5 && p.x < 2.1) return scuff[5];
  return 0.0;
}
${liv ? liveryGLSL : "varying vec3 vLivP;\nvarying vec3 vLivN;\n"}
float scH(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float scN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(scH(i), scH(i + vec2(1.0, 0.0)), f.x), mix(scH(i + vec2(0.0, 1.0)), scH(i + 1.0), f.x), f.y); }
` + sh.fragmentShader
      .replace("#include <map_fragment>", `#include <map_fragment>
  vec4 mk = texture2D(livMask, vMaskUv);
  vec3 base = mix(mix(cPri, cSec, mk.r), cTer, mk.b);
  ${liv ? "{ vec4 lv = livSample(vLivP, vLivN); base = base * (1.0 - lv.a) + lv.rgb; }" : ""}
  float carbon = mk.g;
  diffuseColor.rgb = mix(base, vec3(0.018, 0.018, 0.021), carbon);
  // a damaged panel: paint chipped off in ragged patches (more of them the worse it is) showing the dark carbon, with a pale
  // raw edge round each chip, and fine scratches along the car; smooth noise, so no blocks at any distance
  float chip = 0.0, scuffK = scuffAt(vCarP);
  if (scuffK > 0.0) {
    vec2 sp = vLivP.xz + vLivP.y * 0.7;
    float n = 0.55 * scN(sp * 7.0) + 0.3 * scN(sp * 19.0) + 0.15 * scN(sp * 53.0);
    float lim = 1.0 - 0.62 * scuffK;
    chip = smoothstep(lim, lim + 0.03, n);
    float edge = smoothstep(lim - 0.05, lim, n) * (1.0 - chip);
    float scr = smoothstep(0.86, 0.97, scN(vec2(vLivP.x * 2.5, vLivP.z * 140.0 + vLivP.y * 60.0))) * smoothstep(0.35, 0.6, scN(sp * 3.0)) * scuffK;
    diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55 + 0.35, max(edge * 0.8, scr * 0.7) * (1.0 - carbon));
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.028, 0.027, 0.03), chip);
  }`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
  metalnessFactor = mix(0.55 * (1.0 - max(mk.r, mk.b)), 0.25, carbon);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
  roughnessFactor = mix(mix(0.3, 0.42, carbon), 0.6, chip);`)
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>
  if (xray > 0.0) { float f = pow(1.0 - abs(dot(normal, normalize(vViewPosition))), 2.0); gl_FragColor.rgb = mix(gl_FragColor.rgb, vec3(0.25, 0.75, 1.0) * (0.3 + 1.6 * f), xray * 0.85); gl_FragColor.a = mix(1.0, 0.08 + 0.55 * f, xray); }`);
    PAINT.finish?.(sh);
  };
  m.customProgramCacheKey = () => "pw-nova-livery-" + (liv ? 1 : 0);
  return m;
}
/** A wing material with the player's livery projected over it (pivot: where the part's geometry origin sits). */
function wingLivery(base, liv, pivot) {
  const m = base.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.livMap = { value: liv };
    sh.vertexShader = "varying vec3 vLivP;\nvarying vec3 vLivN;\n" + sh.vertexShader.replace("#include <begin_vertex>",
      `#include <begin_vertex>\n  vLivP = ${FIT_GLSL(`(position + vec3(${f4(pivot.x)}, ${f4(pivot.y)}, ${f4(pivot.z)}))`)};\n  vLivN = normal;`);
    sh.fragmentShader = liveryGLSL + sh.fragmentShader.replace("#include <map_fragment>",
      "#include <map_fragment>\n  { vec4 lv = livSample(vLivP, vLivN); diffuseColor.rgb = diffuseColor.rgb * (1.0 - lv.a) + lv.rgb; }");
  };
  m.customProgramCacheKey = () => `pw-nova-wing-${base.type}-${pivot.x.toFixed(2)}`;
  return m;
}
const ZERO = new THREE.Vector3();
const flat = (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.32, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.08, ...o });

/** Per-car materials. Paint follows the team colour; tyre stripe, brake discs and rain light are live per car. */
function carMaterials(color, liv) {
  const pal = palette(color);
  const suit = pal.primary.clone().multiplyScalar(0.55);
  return {
    pal, liv, wings: new Map(),
    livery: liveryMat(pal, liv),
    paint: flat(pal.primary, { metalness: 0.4 }),
    accent: flat(pal.secondary),
    white: flat(pal.tertiary, { metalness: 0 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0xff2a2a, roughness: 0.6, emissive: 0xffffff, emissiveIntensity: 0.06 }),
    disc: new THREE.MeshStandardMaterial({ color: 0x1a1a1a, emissive: 0xff4a10, emissiveIntensity: 0, roughness: 0.55, metalness: 0.4 }),
    rain: new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff0a0a, emissiveIntensity: 0.6 }),
    suit: new THREE.MeshStandardMaterial({ color: suit, roughness: 0.8 }),
    helmet: flat(pal.primary.clone().lerp(new THREE.Color(1, 1, 1), 0.25), { metalness: 0.2 }),
    tint: new Map(),   // the model's fixed dark parts (rims, hubs, gloves, boots, helmet trim) recoloured as shades of the team colour
  };
}
const shade = (pal, l, sat = 0.6) => { const h = {}; pal.primary.getHSL(h); return new THREE.Color().setHSL(h.h, Math.min(1, h.s * sat + 0.1), l); };
const TINTED = { F1_Rim: (pal) => shade(pal, 0.11), F1_HubOrganic: (pal) => shade(pal, 0.08), DRV_Glove: (pal) => shade(pal, 0.1), DRV_Boot: (pal) => shade(pal, 0.08),
  HLM_Trim: (pal) => pal.secondary, HLM_VisorStrip: (pal) => pal.secondary };
function tintedMat(M, name, src) {
  if (!M.tint.has(name)) { const m = sharedMat(src).clone(); m.color.copy(TINTED[name](M.pal)); M.tint.set(name, m); }
  return M.tint.get(name);
}
function matFor(name, src, M, part = "body") {
  if (name.startsWith("LIVW_")) {   // wing elements: their usual paint, with the player's livery over it
    const orig = name.slice(5), base = matFor(orig, src, M);
    if (!M.liv) return base;
    const key = orig + "|" + part;
    if (!M.wings.has(key)) {
      const mat = wingLivery(base, M.liv, pivotOf(part) || ZERO);
      M.detailWing?.(mat);
      M.wings.set(key, mat);
    }
    return M.wings.get(key);
  }
  if (name === "F1_Livery") return M.livery;
  if (name === "F1_Paint") return M.paint;
  if (name === "F1_Accent") return M.accent;
  if (name === "F1_White") return M.white;
  if (name === "F1_TyreStripe") return M.stripe;
  if (name === "F1_BrakeDiscMat") return M.disc;
  if (name === "F1_RainLight") return M.rain;
  if (name === "F1_Screen" && M.screen) return M.screen;
  if (name === "F1_MirrorGlass" && M.mirrors) return M.mirrors;
  if (name.startsWith("F1_LED_") && M.leds) return M.leds;
  if (name === "DRV_Glove" && M.gloves) return M.gloves;
  if (name === "DRV_Suit") return M.suit;
  if (name === "HLM_Livery") return M.helmet;
  if (TINTED[name] && src) return tintedMat(M, name, src);
  return src && src.name && src.name.startsWith("NOVA_") ? src : sharedMat(src);
}

// ---------------------------------------------------------- one car
/**
 * Builds the rigged car into m.g (keeps m.label / m.shadow). Sets the fields view3d.js drives:
 * m.hi (rig root), m.body (sprung), m.wheels [{steer, spin, ring, front}] FL FR RL RR, m.brake, m.discMat.
 */
export function buildNova(m, color, liv, detailRig) {
  m.g.remove(...m.g.children.filter((c) => c !== m.label && c !== m.shadow));
  const M = m.mats = carMaterials(color, liv);
  const rig = new THREE.Group(); m.g.add(rig); m.hi = rig;
  m.caster=null;
  const body = new THREE.Group(); rig.add(body); m.body = body;
  const groups = { body, tub: body, hubs: rig };
  const drs = new THREE.Group(); drs.position.copy(DRS_P); body.add(drs); groups.drs = drs;
  const sw = new THREE.Group(); sw.position.copy(SW_P); body.add(sw); groups.swheel = sw;
  m.wheels = []; m.kp = {};
  for (const k of ["FL", "FR", "RL", "RR"]) {
    const front = k[0] === "F";
    let steer;
    if (front) {
      steer = new THREE.Group(); steer.position.copy(KING[k][0]); rig.add(steer); groups["steer_" + k] = steer;
      m.kp[k] = KING[k][1].clone().sub(KING[k][0]).normalize();
    } else { steer = new THREE.Group(); steer.position.set(WHEEL[k].x, 0, WHEEL[k].z); rig.add(steer); }   // pivot on the ground under the hub: a flat tyre squashes from its footprint
    const spin = new THREE.Group(); spin.position.copy(WHEEL[k]).sub(steer.position); steer.add(spin); groups["spin_" + k] = spin;
    m.wheels.push({ steer, spin, ring: { material: M.stripe }, front, k });
  }
  m.parts = groups; m.drs = drs; m.sw = sw; m.inside = null; m.tub = [];
  m.lodMeshes = [[], [], []]; m.lod = -1;
  m.zg = m.zdone = null; m.splitOn = false; m.dmgWheels = 0;   // damage zones are rebuilt on demand
  m.discMat = M.disc; m.brake = { material: M.rain };
  detailRig?.(m); // apply material hooks before the visibility wrapper, including for already loaded levels
  for (let i = 0; i < 3; i++) addLod(m, i);
  m.dirty = false;
}
function addLod(m, i) {
  const P = proto && proto.lods[i]; if (!P || m.lodMeshes[i].length) return;
  const batch=i>0 && !!m.fittings;
  const fittings=()=>{
    if(i===2)return m.mats.fixedFinish??=fittingMaterial(m.mats,liveryGLSL,FIT_GLSL("position"));
    return m.mats.rigFinish??=fittingMaterial(m.mats);
  };
  let bi = 0;
  for (const part of PARTS) {
    if(!P[part])continue;
    const pieces=batch ? rigidParts(P[part],i===2,PAINT.hub) : P[part];
    for (const { geo, name, src, hub, packed } of pieces) {
      // On the detailed rigs the compound ink travels with the rubber.
      if (m.casing && name === "F1_TyreStripe" && part.startsWith("spin_")) continue;
      const slick = name === "F1_Rubber" && part.startsWith("spin_") && m.mats.slick;
      const material = packed ? fittings() : hub ? PAINT.hub : slick || matFor(name, src, m.mats, part);
      const shape = slick && m.casing ? m.casing(part.slice(5),i) :
        m.shape && (part === "body" || part === "tub") ? m.shape(geo,name,i) : geo;
      const mesh = new THREE.Mesh(shape, shape.attributes.skyAccess ? PAINT.shade(material) : material);
      mesh.castShadow = i < 2; mesh.receiveShadow = i === 0; mesh.visible = false;
      // Keep the hands on the wheel in the driver's view.
      if (name.startsWith("HLM_")) mesh.userData.helmet = true;
      if (/^(DRV_|HLM_)/.test(name)) mesh.userData.driver = true;   // climbs out of a wreck (damage)
      if (part === "tub" || name === "F1_Interior") { mesh.userData.solid = mesh.material; m.tub.push(mesh); }   // goes glassy in X-ray
      mesh.matrixAutoUpdate = false;   // the part's pivot drives the whole mesh
      mesh.userData.part = i === 0 && mesh.userData.helmet && m.parts.head ? "head" : part;
      if (part === "body") { mesh.userData.bi = bi++; mesh.userData.nm = name; mesh.userData.src = src; }   // damage: the body pieces are cut into zones, marks find their surface
      m.lodMeshes[i].push(mesh);
    }
  }
  // novaLod checks streamed levels every frame, including a newly available better match.
}
/** A newly arrived LOD level: give it to every built car. */
export function novaLodArrived(cars, i) { for (const m of cars) if (m.lodMeshes) addLod(m, i); }

/** Choose the level of detail from k = metres of world per half screen height at the car (best: 1 on phones). */
export function novaLod(m, k, forceHi, hideHelmet = false, best = 0) {
  let want = Math.max(best, forceHi ? 0 : k < (m.lod === 0 ? 7.5 : 6) ? 0 : k < (m.lod === 1 ? 46 : 40) ? 1 : 2);
  // fall back to whatever has streamed in
  const have = (i) => m.lodMeshes[i].length > 0;
  if (!have(want)) want = [0, 1, 2].sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).find(have) ?? -1;
  if (want === m.lod && hideHelmet === m.hideHelmet) return;
  // Three still visits invisible meshes for transforms. Keep only the active
  // level attached to the animated pivots, swapping on LOD transitions.
  if (want !== m.lod) {
    for (const mesh of m.lodMeshes[m.lod] || []) mesh.removeFromParent();
    for (const mesh of m.lodMeshes[want] || []) homeOf(m, mesh).add(mesh);
  }
  m.lod = want; m.hideHelmet = hideHelmet;
  refreshVis(m);
}
// where a mesh hangs: its part's pivot, or (a piece of damaged bodywork) its damage zone's group
const homeOf = (m, mesh) => { const z = mesh.userData.zone; return z != null && z < 6 && m.zg ? m.zg[z] : m.parts[mesh.userData.part]; };
// which meshes of the level in use show: not the helmet in the driver's own view, not the driver once he has climbed out of a
// wreck, and (for a car with damage) the cut body pieces instead of the whole-body meshes they were cut from
function refreshVis(m) {
  for (const x of m.lodMeshes[m.lod] || []) {
    const u = x.userData;
    x.visible = !(m.hideHelmet && u.helmet) && !(m.noDriver && u.driver) && (u.split ? !m.splitOn : u.zone != null ? !!m.splitOn : true);
  }
}

// A 15 cm texel in the outer shadow map cannot resolve the cockpit
// instruments, separate wheel rims or suspension joints. Use the actual
// flattened far silhouette in ONE depth draw, including team body shape.
// Keep the articulated rig for close cars and pit work in the inner map.
const casters=new WeakMap();
const shadowOnly=new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false});
function silhouette(parts) {
  const key=parts.reduce((a,b)=>a.attributes.position.count>b.attributes.position.count?a:b);
  if(!casters.has(key)) {
    const faces=[],points=[];
    for(const g of parts) {
      const p=g.attributes.position,base=points.length/3;
      for(let i=0;i<p.count;i++) points.push(p.getX(i),p.getY(i),p.getZ(i));
      if(g.index) for(const j of g.index.array) faces.push(base+j);
      else for(let i=0;i<p.count;i++) faces.push(base+i);
    }
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
    g.setIndex(faces);
    g.computeBoundingSphere();
    casters.set(key,g);
  }
  return casters.get(key);
}

export function carShadows(m,k,selected,separation) {
  const far=m.lodMeshes[2];
  m.smallShadow=m.lod===2 || (!selected && (separation>23 || (m.lod===1 && k>(m.smallShadow ? 5.4 : 7.2))));
  if(far.length && !m.caster) {
    m.caster=new THREE.Mesh(silhouette(far.filter(part=>part.userData.zone==null).map(part=>part.geometry)),shadowOnly);
    m.caster.name="NOVA silhouette";
    m.caster.matrixAutoUpdate=false;
    m.caster.castShadow=true;
    m.caster.visible=false;
    m.g.add(m.caster);
  }
}

const q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1);
/** Pose the rig from the car's telemetry: c.v (m/s), c.str (-1..1, + = left), c.drs (0..100), c.thr / c.brk (0..1). */
export function poseNova(m, c, dt) {
  const v = c.v || 0;
  // steering: input -> road wheels by the model's Ackermann linkage, about the real kingpin axes
  // At racing speed a bot steers a few percent of lock; a gentle curve keeps that readable without changing full lock.
  const sIn = Math.max(-1, Math.min(1, c.str || 0)), sVis = Math.sign(sIn) * Math.abs(sIn) ** 0.7;
  m.steerS = (m.steerS || 0) + ((sVis * STEER_MAX) - (m.steerS || 0)) * Math.min(1, dt * 14);
  const d = m.steerS, s = Math.sin(d), co = Math.cos(d);
  const aL = Math.atan2(WB * s, WB * co - HT * s), aR = Math.atan2(WB * s, WB * co + HT * s);
  // wheel spin, rolling without slip; locks up when the car is sliding under hard braking
  const lock = (c.brk || 0) > 0.85 && c.slide && v > 15;
  // At 300 km/h a wheel turns ~220 degrees per frame, which the eye reads as standing still or going backwards
  // (the wagon-wheel effect). Cap the step per frame so it always reads as spinning forwards, faster with speed.
  m.angularSpeed = lock ? 0 : v/R_WHEEL;
  const rotation = m.angularSpeed*dt;
  if (!lock) m.spin = ((m.spin || 0) + (m.mats.slick ? rotation : Math.min(rotation,0.28))) % (Math.PI*2000);
  for (const w of m.wheels) {
    w.spin.rotation.z = -m.spin;
    if (w.front) w.steer.quaternion.setFromAxisAngle(m.kp[w.k], w.k === "FL" ? aL : aR);
  }
  m.sw.quaternion.setFromAxisAngle(SW_AX, 2 * d);
  // DRS: the flap swings open about its pivot in ~0.2 s
  const drsT = (c.drs || 0) > 40 || c.drsOpen ? 1 : 0;
  m.drsS = (m.drsS || 0) + Math.max(-dt * 5, Math.min(dt * 5, drsT - (m.drsS || 0)));
  m.drs.quaternion.setFromAxisAngle(Z, DRS_MAX * m.drsS);
  // sprung mass: squat with downforce (body heave limits -15 mm .. +50 mm in the model), pitch and roll
  const heave = -0.013 * Math.min(1, (v / 85) ** 2);
  m.heave = (m.heave || 0) + (heave - (m.heave || 0)) * Math.min(1, dt * 4);
  m.body.position.y = m.heave;
}

// ---------------------------------------------------------- damage X-ray (X)
// The followed car turns into a see-through cutaway, every part lit green -> amber -> red by its damage (the same scale as the
// car card's diagram): the bodywork a glassy shell (wings, sidepods, floor in their own colours, the chassis a faint blue),
// the power unit, battery, radiators, gearbox and steering inside it (car_nova_inside.glb) and the wheels, brakes and
// suspension solid. Which part a body vertex belongs to comes from where it sits on the car, as zoneAt() splits the body.
const XZ = ["front_wing_l", "front_wing_r", "rear_wing", "sidepod_l", "sidepod_r", "floor", "", "tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr",
  "susp_fl", "susp_fr", "susp_rl", "susp_rr", "brakes", "engine", "ers", "gearbox", "steering"];
const XRAY_VS = `uniform vec3 uOff; varying vec3 vP; varying vec3 vN; varying vec3 vV;
void main() { vec4 mv = modelViewMatrix * vec4(position, 1.0); vP = position + uOff; vN = normalize(normalMatrix * normal); vV = -mv.xyz; gl_Position = projectionMatrix * onLand(mv); }`;
const XRAY_FS = `uniform float uD[20]; uniform float uK, uIn, uZ, uSolid; varying vec3 vP; varying vec3 vN; varying vec3 vV;
int zoneOf(vec3 p) {
  float az = abs(p.z);
  if (uIn > 0.5) {   // internals
    if (az > 0.33 && p.x > -0.55 && p.x < -0.1) return p.z < 0.0 ? 3 : 4;   // radiators: the sidepods' damage
    if (p.x < -1.6) return 18;                                               // gearbox
    if (p.x < -0.9) return 16;                                               // engine, turbo, MGU-H/K
    if (p.x < -0.3) return p.y < 0.18 ? 17 : 6;                              // battery under the fuel cell
    if (p.x > 1.25 && p.x < 1.85 && p.y > 0.2) return 19;                    // steering rack
    return 6;
  }
  if (p.x > 2.1 && p.y < 0.5 && az > 0.2) return p.z < 0.0 ? 0 : 1;
  if (p.x < -2.66 && p.y > 0.28) return 2;
  if (az > 0.3 && p.x > -1.65 && p.x < 0.5 && p.y > 0.14) return p.z < 0.0 ? 3 : 4;
  if (p.y < 0.13 && p.x > -2.5 && p.x < 2.1) return 5;
  if (az > 0.3 && (abs(p.x - 1.55) < 0.45 || abs(p.x + 2.05) < 0.45) && p.y > 0.13) return 11 + (p.x > 0.0 ? 0 : 2) + (p.z < 0.0 ? 0 : 1);
  return 6;
}
vec3 dcol(float v) {   // hue 145 -> 40 by 0.3 -> 0 by 0.7, s 0.78, l 0.52 (sRGB), returned linear
  v = clamp(v, 0.0, 1.0); float h = (v < 0.3 ? 145.0 - 350.0 * v : max(0.0, 40.0 - 100.0 * (v - 0.3))) / 360.0;
  vec3 k = clamp(abs(mod(h * 6.0 + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return pow(0.52 + 0.78 * (1.0 - abs(2.0 * 0.52 - 1.0)) * (k - 0.5), vec3(2.2));
}
void main() {
  int z = uZ >= 0.0 ? int(uZ + 0.5) : zoneOf(vP);
  vec3 n = normalize(vN), e = normalize(vV);
  float ndv = abs(dot(n, e)), f = pow(1.0 - ndv, 2.0), d = z == 6 ? 0.0 : uD[z], hurt = smoothstep(0.02, 0.5, d);
  vec3 c = z == 6 ? vec3(0.06, 0.25, 0.75) : dcol(d);
  if (uSolid > 0.5) gl_FragColor = vec4(c * (0.3 + 0.7 * ndv) * (z == 6 ? 0.3 : 1.0) + c * 0.35 * hurt, uK);
  else gl_FragColor = vec4(c * (0.45 + 1.4 * f) * (1.0 + 0.6 * hurt), (z == 6 ? 0.04 + 0.4 * f : (0.16 + 0.62 * f) * (0.6 + 0.8 * hurt)) * uK);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
function xrayMat(m, mesh) {
  const u = mesh.userData, part = u.part || "body", X = m.xm;
  let solid = 1, z = -1, off = null, inn = 0;
  if (part === "inside") inn = 1;
  else if (part.startsWith("spin_")) { const q = part.slice(5); z = u.xo === m.discMat ? 15 : 7 + ["FL", "FR", "RL", "RR"].indexOf(q); off = WHEEL[q]; }
  else if (part.startsWith("steer_")) { const q = part.slice(6); z = q === "FL" ? 11 : 12; off = KING[q][0]; }
  else if (part === "swheel") { z = 19; off = SW_P; }
  else if (part === "drs") { solid = 0; z = 2; off = DRS_P; }
  else if (part !== "hubs") solid = 0;   // body, tub, zone pieces: the shell
  const key = `${part}|${solid}|${z}`;
  if (!X.mats.has(key)) {
    X.mats.set(key, new LandMaterial({
      uniforms: { uD: X.uD, uK: X.uK, uOff: { value: off ? off.clone() : new THREE.Vector3() }, uIn: { value: inn }, uZ: { value: z }, uSolid: { value: solid } },
      vertexShader: XRAY_VS, fragmentShader: XRAY_FS, transparent: true, depthWrite: !!solid, side: solid ? THREE.FrontSide : THREE.DoubleSide,
    }));
  }
  return X.mats.get(key);
}
/** X-ray cutaway (k: 0..1 fade): bodywork see-through, the internals shown, every part coloured by its damage P (car.parts). */
export function setXray(m, k, P) {
  if (!m || !m.lodMeshes) return;
  if (k > 0 && !m.inside) {
    if (inside) {
      m.inside = new THREE.Group();
      for (const { geo, src } of inside) { const mesh = new THREE.Mesh(geo, sharedMat(src)); mesh.userData.part = "inside"; m.inside.add(mesh); }
      m.body.add(m.inside);
    } else if (!insideLoading) {
      insideLoading = new Promise((res) => loader().load("/assets/car_nova_inside.glb", (g) => { inside = collect(g, "IN_").inside || []; res(); }, undefined, (e) => { console.warn("NOVA internals failed to load", e); res(); }));
    }
  }
  if (m.inside) m.inside.visible = k > 0.02;
  const all = (fn) => { for (const arr of m.lodMeshes) for (const x of arr) fn(x); if (m.inside) for (const x of m.inside.children) fn(x); };
  if (k <= 0) {
    if (m.xon) { m.xon = false; all((x) => { if (x.userData.xo) { x.material = x.userData.xo; x.userData.xo = null; } }); }
    return;
  }
  const X = m.xm || (m.xm = { uD: { value: new Float32Array(20) }, uK: { value: 0 }, mats: new Map() });
  X.uK.value = k;
  for (let i = 0; i < XZ.length; i++) X.uD.value[i] = P && XZ[i] ? Math.max(0, Math.min(1, +P[XZ[i]] || 0)) : 0;
  m.xon = true;
  all((x) => { if (!x.userData.xo) { x.userData.xo = x.material; x.material = xrayMat(m, x); } });
}

// ---------------------------------------------------------- the livery window (template + turntable preview)
const staticModels = new Map();
/** NOVA at rest, baked into the car frame. The editor uses the mid-detail model. */
export function novaStatic(lod = 1) {
  if (!staticModels.has(lod)) {
    const gltf = loader();
    gltf.dracoLoader.setWorkerLimit(1);
    const geometry = gltf.loadAsync(`/assets/car_nova_${LODS[lod]}.glb`).finally(() => gltf.dracoLoader.dispose());
    const model = Promise.all([geometry, loadMask()]).then(([g]) => {
      const out = [];
      g.scene.updateMatrixWorld(true);
      g.scene.traverse(o => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
        out.push({ g: geo, name: o.material.name, src: o.material });
      });
      return out;
    });
    staticModels.set(lod, model);
    model.catch(() => staticModels.delete(lod));
  }
  return staticModels.get(lod);
}
/** Materials for a preview car: returns (part) => material. */
export function novaPreviewMats(color, liv) { const M = carMaterials(color, liv); return (p) => matFor(p.name, p.src, M); }


// ---------------------------------------------------------- damage
// The body is one merged mesh set, so a broken wing can't just be hidden. Once per LOD, every body mesh is cut by triangle
// centroid into damage zones (indexed geometry shares its vertex buffers, so the cut costs almost no memory). A car with
// damage swaps its whole-body meshes for the zone meshes (a few extra draw calls, only on that car) and each zone hangs off
// its own pivot group, so it can droop, flap or vanish. A healthy car never touches any of this.
export const ZONES = ["fwl", "fwr", "rw", "spl", "spr", "floor"];
export const ZONE_OF = { front_wing_l: "fwl", front_wing_r: "fwr", rear_wing: "rw", sidepod_l: "spl", sidepod_r: "spr", floor: "floor" };
const ZPART = ["front_wing_l", "front_wing_r", "rear_wing", "sidepod_l", "sidepod_r", "floor"];
const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
const ZP = [v3(2.18, 0.16, -0.22), v3(2.18, 0.16, 0.22), v3(-2.95, 0.55, 0), v3(-0.45, 0.58, -0.33), v3(-0.45, 0.58, 0.33), v3(0, 0.06, 0)];   // pivots (car frame)
export const ZONE_PIVOT = ZP;
const DEBUG = /[?&]dmgdbg=1/.test(location.search);
const ZCOL = [0xff2020, 0xff9020, 0x3060ff, 0x20d040, 0x20d0d0, 0xffe020, 0x808080];
/** Zone of a point of the car (car frame, metres), -1 = the car itself. */
export function zoneAt(x, y, z) {
  if (x > 2.1 && y < 0.5 && Math.abs(z) > 0.2) return z < 0 ? 0 : 1;               // front wing halves (the centre section stays on the nose)
  if (x < -2.66 && y > 0.28) return 2;                                                // rear wing + endplates (+ the DRS flap, its own group)
  if (Math.abs(z) > 0.3 && x > -1.65 && x < 0.5 && y > 0.14) return z < 0 ? 3 : 4;   // sidepod panels
  if (y < 0.13 && x > -2.5 && x < 2.1) return 5;                                      // floor / plank
  return -1;
}
const splits = [null, null, null];
function splitGeo(geo) {
  const pos = geo.attributes.position, idx = geo.index, n = ((idx ? idx.count : pos.count) / 3) | 0;
  const lists = [[], [], [], [], [], [], []], vid = (k) => (idx ? idx.getX(k) : k);
  let any = false;
  for (let t = 0; t < n; t++) {
    const a = vid(t * 3), b = vid(t * 3 + 1), c = vid(t * 3 + 2);
    const z = zoneAt((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3);
    if (z >= 0) any = true;
    lists[z < 0 ? 6 : z].push(a, b, c);
  }
  if (!any) return null;
  const mk = (list) => {
    if (!list.length) return null;
    const g = new THREE.BufferGeometry(), bb = new THREE.Box3();
    if (idx) {   // share the vertex buffers, own index
      for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
      g.setIndex(new THREE.BufferAttribute(Uint32Array.from(list), 1));
    } else {
      for (const k in geo.attributes) {
        const at = geo.attributes[k], sz = at.itemSize, arr = new at.array.constructor(list.length * sz);
        for (let j = 0; j < list.length; j++) for (let q = 0; q < sz; q++) arr[j * sz + q] = at.array[list[j] * sz + q];
        g.setAttribute(k, new THREE.BufferAttribute(arr, sz, at.normalized));
      }
    }
    const t = new THREE.Vector3();
    for (let j = 0; j < list.length; j++) bb.expandByPoint(t.set(pos.getX(list[j]), pos.getY(list[j]), pos.getZ(list[j])));
    g.boundingBox = bb; g.boundingSphere = bb.getBoundingSphere(new THREE.Sphere());
    return g;
  };
  return { zones: lists.slice(0, 6).map(mk), base: mk(lists[6]) };
}
function splitLod(i) {
  if (splits[i]) return splits[i];
  const P = proto && proto.lods[i]; if (!P) return null;
  return (splits[i] = (P.body || []).map((e) => splitGeo(e.geo)));
}
function ensureZoneGroups(m) {
  if (m.zg) return;
  m.zg = ZONES.map((_, z) => { const g = new THREE.Group(); g.position.copy(ZP[z]); m.parts.body.add(g); return g; });
  m.zg[2].add(m.drs); m.drs.position.copy(DRS_P).sub(ZP[2]);   // the DRS flap rides on the rear wing
  m.gone = [false, false, false, false, false, false]; m.zval = [0, 0, 0, 0, 0, 0];
}
// A cut piece keeps the material of the mesh it came from, so it is lit, weathered and shadowed exactly like the rest of the
// car (the viewer dresses each car's materials). The chipped paint of a damaged zone is drawn by the paint shader itself (scuff).
const dbgMats = [];
const dbgMat = (z) => dbgMats[z] || (dbgMats[z] = new THREE.MeshBasicMaterial({ color: ZCOL[z] }));
const cuts = new WeakMap();   // body geometry -> its zone cut, shared by every car that draws that geometry
function cutOf(geo) { if (!cuts.has(geo)) cuts.set(geo, splitGeo(geo)); return cuts.get(geo); }
function ensureSplit(m, i) {
  if ((m.zdone && m.zdone[i]) || !m.lodMeshes[i].length) return;
  (m.zdone = m.zdone || [])[i] = true;
  ensureZoneGroups(m);
  const live = i === m.lod;
  for (const src of m.lodMeshes[i].filter((x) => x.userData.bi != null)) {
    const u = src.userData, rec = m._dfmGeo && m._dfmGeo.get(src);   // deform_gp.js may have swapped in a crushed copy: cut the original
    const s = cutOf(rec && src.geometry === rec.g ? rec.g0 : src.geometry);
    if (!s) continue;
    u.split = true;
    const add = (g, z) => {
      const me = new THREE.Mesh(g, DEBUG ? dbgMat(z) : src.material);
      if (z < 6) me.position.copy(ZP[z]).negate();
      me.updateMatrix(); me.matrixAutoUpdate = false;
      me.castShadow = src.castShadow; me.receiveShadow = src.receiveShadow; me.visible = false;
      Object.assign(me.userData, { zone: z, part: "body", driver: u.driver, helmet: u.helmet });
      if (live) homeOf(m, me).add(me);
      m.lodMeshes[i].push(me);
    };
    s.zones.forEach((g, z) => { if (g) add(g, z); });
    if (s.base) add(s.base, 6);
  }
}
const AX = v3(1, 0, 0), _Y = v3(0, 1, 0), _qc = new THREE.Quaternion(), NO_GONE = [], _wb = new THREE.Vector3(), _e2 = new THREE.Euler();
// a T-bone fold (server c.dfm.bend = [body x of the fold, angle; + = hit on the left]): the yaw of the car at car-frame x
// (half the angle each way, a short crease at the fold) and the fold's pivot, on the struck side (left is -z)
export const bendAngle = (b, x) => b[1] / 2 * Math.tanh((x - b[0]) / 0.3);
export const bendPivotZ = (b) => -Math.sign(b[1]) * 0.75;
// a stable 0..1 per car and key (how a broken wheel hangs differs from car to car)
function hrand(id, k) { let h = 2166136261 ^ k * 374761393; const s = String(id); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } h ^= h >>> 13; h = Math.imul(h, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; }
const KW = ["FL", "FR", "RL", "RR"], KT = ["tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr"], KS = ["susp_fl", "susp_fr", "susp_rl", "susp_rr"];
/**
 * Poses the damage of car data c (c.parts, see server) on the rig; call after poseNova and the body pitch/roll.
 * Returns the zone indexes that came off this call (for the tumbling piece). m.splitOn tells whether the zones are in use.
 */
export function applyDamage(m, c, t) {
  if (!m.lodMeshes || !m.wheels) return NO_GONE;
  const p = c.parts, wo = c.wo | 0;
  const val = ZPART.map((k) => (p && p[k]) || 0);
  const anyZone = DEBUG || val.some((v) => v > 0.004);
  let tyre = 0, drop = null;
  // a corner's drop: a flat tyre, a bent corner a little; a BROKEN one (1.0) sits on its hanging wheel, one torn off on the floor
  for (let k = 0; k < 4; k++) {
    const a = (p && p[KT[k]]) || 0, b = (p && p[KS[k]]) || 0, off = wo >> k & 1;
    if (a || b || off) { tyre = 1; (drop = drop || [0, 0, 0, 0])[k] = off ? 0.2 : b >= 1 ? 0.13 + 0.04 * hrand(c.id, k) : a * 0.1 + b * 0.04; }
  }
  const disc = p && p.brakes > 0.05 ? p.brakes : 0;
  const bend = c.dfm && c.dfm.bend, nod = !!(c.dfm && c.dfm.nodrv) || !!m.seatEmpty;
  if (nod !== !!m.noDriver) { m.noDriver = nod; refreshVis(m); }   // the driver has climbed out of the wreck
  if (!anyZone && !m.splitOn && !tyre && !m.dmgWheels && !disc && !bend) return NO_GONE;
  const gone = [];
  // zones
  if (anyZone) {
    if (m.lod >= 0 && !(m.zdone && m.zdone[m.lod])) ensureSplit(m, m.lod);
    if (m.zg) {
      const spd = Math.min(1, (c.v || 0) / 70), f = (fr, ph) => Math.sin(t * fr + ph);
      for (let z = 0; z < 6; z++) {
        const d = DEBUG && !p ? 0 : val[z], G = m.zg[z];
        const was = m.gone[z], off = d >= 0.999;
        if (off && !was) gone.push(z);
        m.gone[z] = off; m.zval[z] = d; G.visible = !off;
        if (z < 2) { const sg = z ? 1 : -1; G.rotation.set(sg * 0.21 * d + f(31 + z * 5, z) * 0.014 * spd * d, sg * 0.08 * d * d, -0.12 * d + f(27, z) * 0.01 * spd * d); }
        else if (z === 2) G.rotation.set(0.5 * d + f(29, 1) * 0.012 * spd * d, -0.1 * d, 0.32 * d + f(23, 2) * 0.012 * spd * d);
        else if (z < 5) { const sg = z === 3 ? 1 : -1; G.rotation.set(sg * (0.75 * d + f(33 + z, z) * 0.1 * spd * d), 0, 0); }
        else G.rotation.set(0, 0, 0);
      }
      {
        const sc = m.mats.livery.userData.scuff.value;   // chipped paint on the broken panels
        for (let z = 0; z < 6; z++) sc[z] = Math.min(1, m.zval[z] * 1.6) * 0.9;
      }
    }
  }
  if (anyZone !== !!m.splitOn) {
    m.splitOn = anyZone; refreshVis(m);
    if (!anyZone) m.mats.livery.userData.scuff.value.fill(0);   // repaired
  }
  // wheels: a punctured tyre squashes (the car sits lower on that corner); a bent corner leans its wheel a little; a broken
  // one (the server breaks a corner outright past 0.8) collapses: the wheel hangs off its tether, splayed, tucked under or
  // leaning out (per car and corner), steering no more; a wheel torn off (c.wo) is gone and that corner sits on the floor
  if (tyre || m.dmgWheels || bend) {
    let df = 0, dr = 0, dl = 0, dRt = 0;
    const wasOff = m.wo | 0;
    for (let k = 0; k < 4; k++) {
      const w = m.wheels[k], d = drop ? drop[k] : 0, tv = (p && p[KT[k]]) || 0, sv = (p && p[KS[k]]) || 0, off = wo >> k & 1;
      const s = 1 - 0.28 * tv, side = k % 2 ? -1 : 1;   // side: +1 left (-z), -1 right
      w.steer.visible = !off;
      if (off && !(wasOff >> k & 1)) gone.push(6 + k);   // just torn off: view3d throws it down the road
      w.steer.scale.y = s;
      const base = w.front ? KING[w.k][0] : _wb.set(WHEEL[w.k].x, 0, WHEEL[w.k].z);
      w.steer.position.copy(base);
      if (w.front) w.steer.position.y = base.y * s;
      if (sv >= 1 && !off) {   // broken: hanging
        const h1 = hrand(c.id, 10 + k), h2 = hrand(c.id, 20 + k), out = h1 < 0.55 ? 1 : -1;   // leans out (top away from the car) or tucks in
        const cam = side * (out > 0 ? -1 : 1) * (0.42 + 0.3 * h2), toe = side * (w.front ? 1 : -1) * (0.25 + 0.35 * h1) * (h2 < 0.5 ? 1 : -1);
        _e2.set(cam, toe, (h2 - 0.5) * 0.3, "YXZ"); w.steer.quaternion.setFromEuler(_e2);
        w.steer.position.x += (w.front ? -0.1 : 0.08) * (0.5 + h2);
        w.steer.position.z += -side * 0.05 * out;
        w.steer.position.y -= 0.05;
        w.cam = 1;
      } else {
        const cam = side * 0.07 * sv;                       // bent: a few degrees
        if (cam || w.cam) {
          _qc.setFromAxisAngle(AX, cam);
          if (w.front) w.steer.quaternion.premultiply(_qc); else w.steer.quaternion.copy(_qc);
          w.cam = cam;
        }
      }
      if (bend) {   // a T-boned chassis folded about (bend[0], the struck side): each wheel goes with its half of the car
        const ph = bendAngle(bend, w.steer.position.x), pz = bendPivotZ(bend), cph = Math.cos(ph), sph = Math.sin(ph);
        const dx = w.steer.position.x - bend[0], dz = w.steer.position.z - pz;
        w.steer.position.x = bend[0] + dx * cph + dz * sph; w.steer.position.z = pz - dx * sph + dz * cph;
        _qc.setFromAxisAngle(_Y, ph); w.steer.quaternion.premultiply(_qc); w.cam = 1;
      }
      if (k < 2) df += d / 2; else dr += d / 2;
      if (k % 2) dRt += d / 2; else dl += d / 2;
    }
    m.body.position.y -= (df + dr) / 2;
    m.body.rotation.z += -(df - dr) / 3.6;
    m.body.rotation.x += (dRt - dl) / 1.6;
    m.dmgWheels = tyre || bend ? 1 : 0;
    m.wo = wo;
  }
  if (disc && m.discMat) m.discMat.emissiveIntensity += 16 * disc;
  return gone.length ? gone : NO_GONE;
}

/** A torn-off wheel as a loose piece (tyre + rim + brake bits of the FL corner), centred, upright: { group, size } or null. */
export function makeWheelPiece(mats) {
  for (const lod of [1, 2, 0]) {
    const P = proto && proto.lods[lod];
    const list = P && P.spin_FL;
    if (!list || !list.length) continue;
    if (!mats) mats = genericMats || (genericMats = carMaterials("#6a6f78", null));
    const group = new THREE.Group(), bb = new THREE.Box3();
    for (const { geo } of list) { if (!geo.boundingBox) geo.computeBoundingBox(); bb.union(geo.boundingBox); }
    const c = bb.getCenter(new THREE.Vector3());
    for (const { geo, name, src } of list) {
      const me = new THREE.Mesh(geo, matFor(name, src, mats, "spin_FL"));
      me.position.set(-c.x, -bb.min.y, -c.z); me.castShadow = lod < 2; group.add(me);
    }
    return { group, size: bb.getSize(new THREE.Vector3()) };
  }
  return null;
}

let genericMats = null;
/** A detached piece, in its own frame (lying on its lowest point, centred): { group, size } or null while the model streams in. */
export function makePiece(zi, mats) {
  for (const lod of [1, 2, 0]) {
    const sp = splitLod(lod), P = proto && proto.lods[lod];
    if (!sp) continue;
    const parts = [], bb = new THREE.Box3();
    sp.forEach((s, k) => { if (s && s.zones[zi]) { parts.push([s.zones[zi], P.body[k]]); bb.union(s.zones[zi].boundingBox); } });
    if (!parts.length) continue;
    if (!mats) mats = genericMats || (genericMats = carMaterials("#6a6f78", null));
    const group = new THREE.Group(), c = bb.getCenter(new THREE.Vector3());
    for (const [g, e] of parts) {
      const me = new THREE.Mesh(g, matFor(e.name, e.src, mats, "body"));
      me.position.set(-c.x, -bb.min.y, -c.z); me.castShadow = lod < 2; group.add(me);
    }
    return { group, size: bb.getSize(new THREE.Vector3()) };
  }
  return null;
}

// ---------------------------------------------------------- the car's own parts as pit props
// The pit crews carry (view3d.js) and the garages store (pitlane.js) real pieces of the NOVA: a wheel, a new nose with its
// front wing, a rear wing, a sidepod panel. Each is one indexed geometry (position, normal, colour; no uv) for instancing:
// the painted surfaces are white so the instance colour (the team's) paints them, everything else keeps its own colour,
// baked into the vertex colours. `paint` (hex) bakes a colour into the white instead (the compound stripe of a spare tyre).
// Origins: wheel = its hub (axle along z, the outer face to -z); nose = (2.85, 0.18, 0); rwing = (-2.85, 0.97, 0);
// podL / podR = (-0.5, 0.5, -+0.84); fwing = (2.45, 0.18, 0); cone = (2.4, 0.3, 0), all car frame. lod: 1 (the crews, close up) or 2 (the garages, dozens of them).
const PROP_WHITE = /^(F1_Livery|LIVW_F1_Paint|F1_Paint|F1_White|F1_TyreStripe|LIVW_F1_Accent|F1_Accent)/;
const PROP_SPEC = {
  wheel: { parts: ["spin_FL"], at: () => WHEEL.FL.toArray(), keep: null, flat: (x, y, z) => Math.abs(x - WHEEL.FL.x) < 0.45 && y < 0.76 && z < -0.55 && z > -1.02, flatAt: () => WHEEL.FL.toArray() },
  nose: { parts: ["body"], at: () => [2.85, 0.18, 0], keep: (x, y, z) => x > 1.95 && y < 0.62 && (Math.abs(z) < 0.3 || x > 2.08) },
  rwing: { parts: ["body", "drs"], at: () => [-2.85, 0.97, 0], keep: (x, y) => x < -2.66 && y > 0.28 },
  podL: { parts: ["body"], at: () => [-0.5, 0.5, -0.84], keep: (x, y, z) => z < -0.3 && x > -1.65 && x < 0.5 && y > 0.14 },
  podR: { parts: ["body"], at: () => [-0.5, 0.5, 0.84], keep: (x, y, z) => z > 0.3 && x > -1.65 && x < 0.5 && y > 0.14 },
  fwing: { parts: ["body"], at: () => [2.45, 0.18, 0], keep: (x, y) => x > 2.1 && y < 0.5 },                                // the front wing alone
  cone: { parts: ["body"], at: () => [2.4, 0.3, 0], keep: (x, y, z) => x > 1.95 && Math.abs(z) < 0.3 && y > 0.12 },       // the nose cone alone
};
const propCache = new Map();
/** A real part of the car as a prop geometry, or null while the model streams in. */
export function novaProp(kind, lod = 1, paint = null) {
  const key = kind + "|" + lod + "|" + paint;
  if (propCache.has(key)) return propCache.get(key);
  const P = proto && proto.lods[lod], spec = PROP_SPEC[kind];
  if (!P || !spec) return null;
  const flatLod = !P.spin_FL, keep = flatLod && spec.flat ? spec.flat : spec.keep;
  const parts = flatLod ? ["body"] : spec.parts, at = flatLod && spec.flatAt ? spec.flatAt() : spec.at();
  const white = new THREE.Color(paint == null ? 0xffffff : paint), pos = [], nor = [], col = [];
  const v = new THREE.Vector3();
  for (const part of parts) {
    const piv = flatLod ? null : pivotOf(part), off = piv ? piv.toArray() : [0, 0, 0];
    for (const it of P[part] || []) {
      const g = it.geo, pa = g.attributes.position, na = g.attributes.normal, ca = g.attributes.color, idx = g.index;
      if (!pa || !na) continue;
      const tw = PROP_WHITE.test(it.name), base = it.src && it.src.color ? it.src.color : white;
      const n = idx ? idx.count : pa.count;
      for (let t = 0; t + 2 < n; t += 3) {
        const a = idx ? idx.getX(t) : t, b = idx ? idx.getX(t + 1) : t + 1, c = idx ? idx.getX(t + 2) : t + 2;
        if (keep) {
          const cx = (pa.getX(a) + pa.getX(b) + pa.getX(c)) / 3 + off[0], cy = (pa.getY(a) + pa.getY(b) + pa.getY(c)) / 3 + off[1], cz = (pa.getZ(a) + pa.getZ(b) + pa.getZ(c)) / 3 + off[2];
          if (!keep(cx, cy, cz)) continue;
        }
        for (const k of [a, b, c]) {
          v.fromBufferAttribute(pa, k); pos.push(v.x + off[0] - at[0], v.y + off[1] - at[1], v.z + off[2] - at[2]);
          nor.push(na.getX(k), na.getY(k), na.getZ(k));
          if (tw) col.push(white.r, white.g, white.b);
          else if (ca) col.push(ca.getX(k), ca.getY(k), ca.getZ(k));
          else col.push(base.r, base.g, base.b);
        }
      }
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex([...Array(pos.length / 3).keys()]);
  geo.computeBoundingSphere();
  propCache.set(key, geo);
  return geo;
}
export const novaPropsReady = (lod = 1) => !!(proto && proto.lods[lod]);
