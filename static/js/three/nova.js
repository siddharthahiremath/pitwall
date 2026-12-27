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
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { applyRide, alignAxle } from "./ride.js";
import { rearPin } from "./bodywork.js";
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
// The movable blade now finishes at the two bearings in the fixed tips.
const DRS_P = new THREE.Vector3(rearPin.x,rearPin.y,0), DRS_MAX = 0.4538;
const SW_P = b2g(0.66, 0, 0.585), SW_AX = b2g(0.547, 0, 0.626).sub(SW_P).normalize();   // steering column
const R_WHEEL = 0.36;
export const NOVA = { wheel: WHEEL, radius: R_WHEEL };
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
const PARTS = ["body", "tub", "drs", "swheel", "hub_FL", "hub_FR", "hub_RL", "hub_RR", "steer_FL", "steer_FR", "spin_FL", "spin_FR", "spin_RL", "spin_RR"];
let proto = null, inside = null, insideLoading = null, maskTex = null;
const loader = () => new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath("/vendor/three/examples/jsm/libs/draco/gltf/"));

export function pivotOf(part) {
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
    if (flat || (lod === 1 && part === "swheel")) part = "body";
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
    const metal = (m.metalness ?? 0) > 0.5;
    const duct = PAINT.raceDetail && !isBody && it.name==="F1_Carbon";
    const rough = coarse ? !metal : duct || (m.roughness ?? 0.5) > 0.48;
    // Keep the visor rim and balaclava out of the body batches. The
    // onboard camera sits inside them, and the entire helmet turns.
    const helmet=it.name.startsWith("HLM_") || it.name==="DRV_Balaclava";
    const key = `${metal}|${rough}|${helmet}`;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", it.geo.getAttribute("position")); g.setAttribute("normal", it.geo.getAttribute("normal"));
    if (it.geo.attributes.skyAccess) g.setAttribute("skyAccess", it.geo.attributes.skyAccess);
    if (it.geo.index) g.setIndex(it.geo.index);
    const n = g.getAttribute("position").count, col = new Float32Array(n * 3);
    // Fold the exhaust's heat tint and soot into the existing metal
    // batch. BufferAttribute accessors also unpack normalised glTF bytes.
    const tint=it.geo.getAttribute("color");
    for (let i=0; i<n; i++) {
      col[3*i]=m.color.r*(tint ? tint.getX(i) : 1);
      col[3*i+1]=m.color.g*(tint ? tint.getY(i) : 1);
      col[3*i+2]=m.color.b*(tint ? tint.getZ(i) : 1);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    (groups.get(key) || groups.set(key, { metal, rough, helmet, geos: [] }).get(key)).geos.push(g);
  }
  for (const { metal, rough, helmet, geos } of groups.values()) {
    const all = geos.every((g) => g.index) ? geos : geos.map((g) => (g.index ? g.toNonIndexed() : g));
    const geo = mergeGeometries(all, false); geo.computeBoundingSphere();
    const mat = bucketMat(metal, rough);
    keep.push({ geo, name: helmet ? "HLM_"+mat.name : mat.name, src: mat, bucket: true });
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
  function request(i) {
    L.load(`/assets/car_nova_${LODS[i]}.glb`, async (g) => {
      const baked = visibility && await visibility;
      proto.lods[i] = collect(g, `L${i}_`, i, baked);
      if (i>=best) onReady(i);
    },
      undefined, (e) => console.warn("NOVA lod", i, "failed to load", e));
  }
  for (let i=2; i>=best; i--) request(i);
  // On Low, stream the close-up once, only if the viewer needs it.
  // Attach it lazily to the subject instead of building 22 full rigs.
  proto.best=best;
  if (best>0) proto.requestClose=()=>request(0);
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
  const s = new THREE.Color();
  if (lum > 0.35) s.setHSL((hsl.h + 0.55) % 1, 0.25, 0.08);          // light team colour: near-black accents
  else s.setHSL((hsl.h + 0.5) % 1, 0.95, hsl.s < 0.15 ? 0.55 : 0.5);    // dark: a vivid complement (navy -> orange)
  return { primary: p, secondary: s, tertiary: new THREE.Color(0.9, 0.9, 0.9) };
}
// body paint finish; view3d.js deepens the lacquer for ?photo=1 before the first car is built
export const PAINT = { clearcoatRoughness: 0.05, envMapIntensity: 0.9 };
// the body paint: the model's own livery shader (mask R = secondary, G = bare carbon, B = tertiary) + a player's
// uploaded livery projected on top (js/three/livery.js), + an X-ray fade for the cutaway view
function liveryMat(pal, liv) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 0.35, roughness: 0.3, clearcoat: 1, clearcoatRoughness: PAINT.clearcoatRoughness, envMapIntensity: PAINT.envMapIntensity });
  m.userData.xray = { value: 0 };
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { livMask: { value: maskTex }, livMap: liv, cPri: { value: pal.primary }, cSec: { value: pal.secondary }, cTer: { value: pal.tertiary }, xray: m.userData.xray });
    sh.vertexShader = `
      varying vec3 vLivP, vLivN;
      varying vec2 vMaskUv;
      #ifdef PW_GP_PRINT
        attribute vec2 rootPrint;
      #endif
    ` + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vLivP = ${FIT_GLSL("position")};
      vLivN = normal;
      vMaskUv = uv;
      #ifdef PW_GP_PRINT
        vLivP.x=mix(vLivP.x,3.*rootPrint.x,rootPrint.y);
      #endif
    `);
    sh.fragmentShader = `uniform sampler2D livMask; uniform vec3 cPri, cSec, cTer; uniform float xray; varying vec2 vMaskUv;
${liv ? liveryGLSL : "varying vec3 vLivP;\nvarying vec3 vLivN;\n"}
` + sh.fragmentShader
      .replace("#include <map_fragment>", `#include <map_fragment>
  vec4 mk = texture2D(livMask, vMaskUv);
  vec3 base = mix(mix(cPri, cSec, mk.r), cTer, mk.b);
  ${liv ? "{ vec4 lv = livSample(vLivP, vLivN); base = base * (1.0 - lv.a) + lv.rgb; }" : ""}
  float carbon = mk.g;
  #ifdef PW_GP_PRINT
    // The original cut vinyl leaves isolated bits of carbon on the
    // engine panel and the pod. These sheets wrap both painted faces.
    // Keep the floor, inside of the intake and exposed shoulder intact.
    vec3 pos=vLivP;
    float transverse=abs(pos.z);
    float cheek=smoothstep(.51,.56,transverse)*smoothstep(.27,.33,pos.y)
      *(1.-smoothstep(.49,.535,pos.y))*smoothstep(-1.23,-1.06,pos.x)
      *(1.-smoothstep(-.015,.107,pos.x));
    float back=smoothstep(.555,.61,pos.y)*(1.-smoothstep(.85,.91,pos.y))
      *smoothstep(-1.53,-1.31,pos.x)*(1.-smoothstep(-.546,-.388,pos.x))
      *(1.-smoothstep(.27,.36,transverse));
    carbon*=1.-max(cheek,back)*smoothstep(.42,.79,abs(normalize(vLivN).z));
  #endif
  diffuseColor.rgb = mix(base, vec3(0.018, 0.018, 0.021), carbon);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
  metalnessFactor = mix(0.55 * (1.0 - max(mk.r, mk.b)), 0.25, carbon);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
  roughnessFactor = mix(0.3, 0.42, carbon);`)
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
    sh.uniforms.livMap = liv;
    sh.vertexShader = `varying vec3 vLivP;
      varying vec3 vLivN;
      #ifdef PW_FOIL_PRINT
        attribute float wingPrint;
      #endif
    ` + sh.vertexShader.replace("#include <begin_vertex>", `#include <begin_vertex>
      vLivP = ${FIT_GLSL(`(position + vec3(${f4(pivot.x)}, ${f4(pivot.y)}, ${f4(pivot.z)}))`)};
      vLivN = normal;
      #ifdef PW_FOIL_PRINT
        if(wingPrint>0.)vLivP.x=wingPrint;
      #endif`);
    sh.fragmentShader = liveryGLSL + sh.fragmentShader.replace("#include <map_fragment>",
      "#include <map_fragment>\n  { vec4 lv = livSample(vLivP, vLivN); diffuseColor.rgb = diffuseColor.rgb * (1.0 - lv.a) + lv.rgb; }");
  };
  m.customProgramCacheKey = () => `pw-nova-wing-${base.type}-${pivot.x.toFixed(2)}`;
  return m;
}
const ZERO = new THREE.Vector3();
const flat = (c, o = {}) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.32, metalness: 0.1, clearcoat: 0.8, clearcoatRoughness: 0.08, ...o });

/** Per-car materials. Paint follows the team colour; tyre stripe, brake discs and rain light are live per car. */
function carMaterials(color, sheet) {
  // Wings, fairings and body share a sampler. Changing the painted
  // sheet on a close-up must not rebuild the car or recompile shaders.
  const liv=sheet ? {value:sheet} : null;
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
  };
}
function matFor(name, src, M, part = "body") {
  if (name.startsWith("LIVW_")) {   // wing elements: their usual paint, with the player's livery over it
    const orig = name.slice(5), base = matFor(orig, src, M);
    if (!M.liv) return base;
    const key = orig + "|" + part;
    if (!M.wings.has(key)) {
      const mat = wingLivery(base, M.liv, pivotOf(part) || ZERO);
      M.detailWing?.(mat,part,orig);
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
  if (name === "HLM_Visor" && M.shield) return M.shield;
  if (name === "HLM_VisorStrip" && M.brow) return M.brow;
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
  const groups = { body, tub: body };
  const drs = new THREE.Group(); drs.position.copy(DRS_P); body.add(drs); groups.drs = drs;
  const sw = new THREE.Group(); sw.position.copy(SW_P); body.add(sw); groups.swheel = sw;
  m.wheels = []; m.kp = {};
  for (const k of ["FL", "FR", "RL", "RR"]) {
    const front = k[0] === "F";
    let steer;
    if (front) {
      steer = new THREE.Group(); steer.position.copy(KING[k][0]); rig.add(steer); groups["steer_" + k] = steer;
      m.kp[k] = KING[k][1].clone().sub(KING[k][0]).normalize();
    } else { steer = new THREE.Group(); rig.add(steer); }
    const spin = new THREE.Group(); spin.position.copy(WHEEL[k]).sub(steer.position); steer.add(spin); groups["spin_" + k] = spin;
    const hub = groups["hub_" + k] = new THREE.Group();
    rig.add(hub);
    m.wheels.push({ at: WHEEL[k], restY: steer.position.y, hub, steer, spin, ring: { material: M.stripe }, front, k });
  }
  m.parts = groups; m.drs = drs; m.sw = sw; m.inside = null; m.tub = [];
  m.lodMeshes = [[], [], []]; m.lod = -1;
  m.assembling=null;
  m.discMat = M.disc; m.brake = { material: M.rain };
  detailRig?.(m); // apply material hooks before the visibility wrapper, including for already loaded levels
  for (let i = proto.best; i < 3; i++) addLod(m, i);
  m.dirty = false;
}
function* assemble(m, i, P) {
  const batch=i>0 && !!m.fittings;
  const fittings=()=>{
    if(i===2)return m.mats.fixedFinish??=fittingMaterial(m.mats,liveryGLSL,FIT_GLSL("position"));
    return m.mats.rigFinish??=fittingMaterial(m.mats);
  };
  for (const part of PARTS) {
    if(!P[part])continue;
    const pieces=batch ? rigidParts(P[part],i===2,PAINT.hub) : P[part];
    for (const { geo, name, src, hub, packed } of pieces) {
      // On the detailed rigs the compound ink travels with the rubber.
      if (m.casing && name === "F1_TyreStripe" && part.startsWith("spin_")) continue;
      const slick = name === "F1_Rubber" && part.startsWith("spin_") && m.mats.slick;
      const material = packed ? fittings() : hub ? PAINT.hub : slick || matFor(name, src, m.mats, part);
      const shape = slick && m.casing ? m.casing(part.slice(5),i) :
        m.shape && (part === "body" || part === "tub" || part==="drs")
          ? (yield* m.shape(geo,name,i,part==="drs" ? DRS_P : null)) : geo;
      const mesh = new THREE.Mesh(shape, shape.attributes.skyAccess ? PAINT.shade(material) : material);
      mesh.castShadow = i < 2; mesh.receiveShadow = i === 0; mesh.visible = false;
      // Keep the hands on the wheel in the driver's view.
      if (name.startsWith("HLM_")) mesh.userData.helmet = true;
      if (part === "tub" || name === "F1_Interior") mesh.userData.solid = mesh.material;   // goes glassy in X-ray
      mesh.matrixAutoUpdate = false;   // the part's pivot drives the whole mesh
      // Keep the closed pose and the livery in the original mesh frame
      // when the chosen wing shape lowers both ends of the hinge.
      if(part==="drs")mesh.matrix.makeTranslation(0,DRS_P.y-m.drs.position.y,0);
      mesh.userData.part = mesh.userData.helmet && m.parts.head ? "head" : part;
      yield mesh;
    }
  }
}
function addLod(m,i,stage) {
  const source=proto?.lods[i];
  if (!source || m.lodMeshes[i].length) return;
  // A close car can arrive in the middle of a pan on Low. Fit one
  // chassis over several ticks while the complete middle rig stays on
  // screen. Publish its parts together so there is never half a car.
  const task=(stage && m.assembling) || {parts:[],stream:assemble(m,i,source)};
  const deadline=stage ? performance.now()+1.9 : Infinity;
  for (;;) {
    const {value,done}=task.stream.next();
    if (done) break;
    if (value) task.parts.push(value);
    if (stage && performance.now()>deadline) {
      m.assembling=task;
      return;
    }
  }
  if (stage) {
    task.ready ??= stage(task.parts);
    if (!task.ready()) {m.assembling=task;return;}
    m.assembling=null;
  }
  for(const mesh of task.parts) if(mesh.userData.solid)m.tub.push(mesh);
  m.lodMeshes[i]=task.parts;
}
/** A newly arrived LOD level: give it to every built car. */
export function novaLodArrived(cars, i) { for (const m of cars) if (m.lodMeshes) addLod(m, i); }

/** Choose the level of detail from k = metres of world per half screen height at the car. */
export function novaLod(m, k, forceHi, hideHelmet = false, best = 0, stage = null) {
  let want = Math.max(best, forceHi ? 0 : k < (m.lod === 0 ? 7.5 : 6) ? 0 : k < (m.lod === 1 ? 46 : 40) ? 1 : 2);
  if (want===0 && !m.lodMeshes[0].length) {
    proto.requestClose?.();
    proto.requestClose=null;
    addLod(m,0,stage);
  }
  // fall back to whatever has streamed in
  const have = (i) => m.lodMeshes[i].length > 0;
  if (!have(want)) want = [0, 1, 2].sort((a, b) => Math.abs(a - want) - Math.abs(b - want)).find(have) ?? -1;
  if (want === m.lod && hideHelmet === m.hideHelmet) return;
  // Three still visits invisible meshes for transforms. Keep only the active
  // level attached to the animated pivots, swapping on LOD transitions.
  if (want !== m.lod) {
    for (const mesh of m.lodMeshes[m.lod] || []) mesh.removeFromParent();
    for (const mesh of m.lodMeshes[want] || []) m.parts[mesh.userData.part].add(mesh);
  }
  for (const mesh of m.lodMeshes[want] || []) mesh.visible = !(hideHelmet && mesh.userData.helmet);
  m.lod = want; m.hideHelmet = hideHelmet;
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
    m.caster=new THREE.Mesh(silhouette(far.map(part=>part.geometry)),shadowOnly);
    m.caster.name="NOVA silhouette";
    m.caster.matrixAutoUpdate=false;
    m.caster.castShadow=true;
    m.caster.visible=false;
    m.g.add(m.caster);
  }
}

const Z = new THREE.Vector3(0, 0, 1);
/** Pose the rig from the car's telemetry: c.v (m/s), c.str (-1..1, + = left), c.drs (0..100), c.thr / c.brk (0..1). */
export function poseNova(m, c, dt, sampleWheel, clock) {
  applyRide(m,c,dt,sampleWheel,clock);
  for (const w of m.wheels) {
    w.spin.rotation.z = -w.phase;
    if(m.casing)alignAxle(w,m.kp[w.k]);
    else {
      w.hub.position.y = w.lift;
      w.steer.position.y = w.restY + w.lift;
      if (w.front) w.steer.quaternion.setFromAxisAngle(m.kp[w.k], w.angle);
    }
  }
  m.sw.quaternion.setFromAxisAngle(SW_AX, 2 * m.steerS);
  // DRS: the flap swings open about its pivot in ~0.2 s
  const drsT = (c.drs || 0) > 40 || c.drsOpen ? 1 : 0;
  m.drsS = (m.drsS || 0) + Math.max(-dt * 5, Math.min(dt * 5, drsT - (m.drsS || 0)));
  m.drs.quaternion.setFromAxisAngle(Z, DRS_MAX * m.drsS);
}

let ghost = null;
const ghostMat = () => ghost || (ghost = new THREE.MeshBasicMaterial({ color: 0x3fa9ff, transparent: true, opacity: 0.07, depthWrite: false, blending: THREE.AdditiveBlending }));
/** X-ray cutaway: fade the bodywork of this car and show the power unit, gearbox, tanks and wiring inside. */
export function setXray(m, k) {
  if (!m || !m.mats) return;
  const L = m.mats.livery;
  if (k > 0 && !L.transparent) { L.transparent = true; L.depthWrite = false; L.needsUpdate = true; }
  if (k <= 0 && L.transparent) { L.transparent = false; L.depthWrite = true; L.needsUpdate = true; }
  L.userData.xray.value = k;
  for (const t of m.tub) t.material = k > 0 ? ghostMat() : t.userData.solid;   // the carbon tub goes glassy too
  if (k > 0 && !m.inside) {
    if (inside) {
      m.inside = new THREE.Group();
      for (const { geo, src } of inside) { const mesh = new THREE.Mesh(geo, sharedMat(src)); m.inside.add(mesh); }
      m.body.add(m.inside);
    } else if (!insideLoading) {
      insideLoading = new Promise((res) => loader().load("/assets/car_nova_inside.glb", (g) => { inside = collect(g, "IN_").inside || []; res(); }, undefined, (e) => { console.warn("NOVA internals failed to load", e); res(); }));
    }
  }
  if (m.inside) m.inside.visible = k > 0.02;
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
