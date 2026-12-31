// Shared circuit materials, foliage, grass and depth-aware shutter.
import { trapGLSL, trapPrints } from "./trap-prints.js";
import { altitude, reliefGLSL } from "./relief.js";
import { wetRoadSurface } from "./wet-road.js";
import { surfaceMaps, weathering, materialNoise as GLSL_NOISE } from "./surfaces.js";
import { POOL } from "./waves.js";
import { drainage, puddleField, puddleGLSL } from "./puddles.js";
import { crownWind, layeredTrees } from "./canopy.js";
export { canopyMap } from "./canopy.js";
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";

export function rng(seed) {   // mulberry32: deterministic, so every render of a track gets the same trees and textures
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const mk = (w, h = w) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// ---------------------------------------------------------- texture helpers
function repeatTex(t, srgb) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// Distances in metres in the source material scans.
const GRASS_TILE=2.51, ASPHALT_TILE=2.0, GRAVEL_TILE=2.0;

// bark: vertical fissures
export function barkTexture() {
  const R = rng(5), w = 128, h = 256, c = mk(w, h), x = c.getContext("2d", { willReadFrequently: true });
  x.fillStyle = "rgb(118,104,90)"; x.fillRect(0, 0, w, h);
  for (let i = 0; i < 420; i++) {
    const px = R() * w, len = 20 + R() * 90, py = R() * h, lt = R() < 0.35;
    x.strokeStyle = lt ? `rgba(120,106,92,${0.18 + R() * 0.2})` : `rgba(18,14,10,${0.25 + R() * 0.3})`; x.lineWidth = 1 + R() * 2.2;
    x.beginPath(); x.moveTo(px, py); x.bezierCurveTo(px + R() * 6 - 3, py + len * 0.3, px + R() * 6 - 3, py + len * 0.7, px + R() * 8 - 4, py + len); x.stroke();
  }
  return repeatTex(new THREE.CanvasTexture(c), true);
}

// ---------------------------------------------------------- sky environment with ground bounce
// The stylised env map is sky only, so everything facing down (car undersides, leaf undersides, the shaded side of
// walls) lights up black. A real scene is full of sunlit grass bouncing a warm green-grey back up into the shadows.
export function groundBounceMesh(color = [0.13, 0.15, 0.075]) {
  const g = new THREE.SphereGeometry(300, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2);
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(color[0], color[1], color[2]), side: THREE.BackSide, fog: false }));
  m.position.y = -0.5;
  return m;
}

// ---------------------------------------------------------- foliage
// Leaf-cluster card: ~260 leaves painted back-to-front (deep leaves dark, outer ones light) on a transparent ground.
function toDataTexture(canvas, bleed) {
  const N = canvas.width, H = canvas.height, d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, N, H).data.slice();
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 6) { d[i] = bleed[0]; d[i + 1] = bleed[1]; d[i + 2] = bleed[2]; }   // no black fringes in the mip chain
  const t = new THREE.DataTexture(d, N, H, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = 8; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.needsUpdate = true;
  return t;
}
function leafCardTexture(R, scale = 1) {
  const N = 512, c = mk(N * scale), x = c.getContext("2d", { willReadFrequently: true });
  x.scale(scale, scale);
  x.lineCap = "round";
  x.strokeStyle = "rgba(54,40,26,0.9)"; x.lineWidth = 4;   // a twig or two, mostly hidden
  for (let i = 0; i < 3; i++) { x.beginPath(); x.moveTo(N / 2 + (R() - 0.5) * 80, N * 0.94); x.quadraticCurveTo(N / 2 + (R() - 0.5) * 160, N / 2, N / 2 + (R() - 0.5) * 300, N * (0.2 + R() * 0.3)); x.stroke(); }
  const L = 300;
  for (let i = 0; i < L; i++) {
    const t = i / L, a = R() * Math.PI * 2, r = Math.pow(R(), 0.62) * 0.455 * N, px = N / 2 + Math.cos(a) * r, py = N / 2 + Math.sin(a) * r;
    const ang = R() * Math.PI * 2, len = 18 + R() * 16, wid = len * (0.4 + R() * 0.14);
    const hue = 82 + R() * 26, sat = 36 + R() * 20, lit = 12 + t * 26 + R() * 7;
    x.save(); x.translate(px, py); x.rotate(ang);
    x.fillStyle = `hsl(${hue},${sat}%,${lit}%)`;
    x.beginPath(); x.moveTo(0, 0); x.quadraticCurveTo(len * 0.5, -wid, len, 0); x.quadraticCurveTo(len * 0.5, wid, 0, 0); x.fill();
    x.strokeStyle = `hsla(${hue + 8},${sat - 8}%,${Math.min(70, lit + 14)}%,0.5)`; x.lineWidth = 1;
    x.beginPath(); x.moveTo(0, 0); x.lineTo(len * 0.92, 0); x.stroke();
    x.restore();
  }
  return toDataTexture(c, [56, 84, 30]);
}
// Spruce / fir bough: a stem, closely spaced branchlets, and herringbone needles swept towards each branchlet's tip.
// Root at the bottom of the canvas, tip at the top.
function frondTexture(R, open = false) {
  const W = 256, H = 512;
  const c = mk(W, H), x = c.getContext("2d", { willReadFrequently: true });
  x.lineCap = "round";
  const mid = W / 2;
  x.strokeStyle = "rgb(60,46,32)"; x.lineWidth = 3.4; x.beginPath(); x.moveTo(mid, H); x.lineTo(mid, 4); x.stroke();
  for (let y = H - 14; y > 10; y -= open ? 12 + R() * 12 : 6) {
    const t = 1 - y / H, prof = Math.pow(Math.sin(Math.min(1, t * 1.05 + 0.04) * Math.PI), 0.6), bl = W * 0.47 * prof * (0.88 + R() * 0.24);
    for (const sd of [-1, 1]) {
      // Leave sky between sprays of needles, even when many boughs overlap.
      const ex = mid + sd * bl * (open ? 0.58 + R() * 0.42 : 1);
      const ey = y - bl * (open ? 0.23 + R() * 0.57 : 0.5);
      const dx = ex - mid, dy = ey - y, L = Math.hypot(dx, dy), ux = dx / L, uy = dy / L;
      x.strokeStyle = "rgb(46,52,30)"; x.lineWidth = 1.7; x.beginPath(); x.moveTo(mid, y); x.lineTo(ex, ey); x.stroke();
      const m = Math.max(5, (L / 2.4) | 0);
      for (let k = 0; k < m; k++) {
        const f = (k + R() * 0.8) / m, bx = mid + dx * f, by = y + dy * f;
        for (const sg of [-1, 1]) {
          const ang = sg * (0.8 + R() * 0.55), ca = Math.cos(ang), sa = Math.sin(ang), nl = (8 + R() * 6) * (1 - f * 0.45);
          x.strokeStyle = `hsl(${104 + R() * 30},${28 + R() * 16}%,${11 + R() * 16 + (1 - f) * 4}%)`; x.lineWidth = 1.25;
          x.beginPath(); x.moveTo(bx, by); x.lineTo(bx + (ux * ca - uy * sa) * nl, by + (ux * sa + uy * ca) * nl); x.stroke();
        }
      }
    }
  }
  return toDataTexture(c, [30, 44, 24]);
}

// a card (quad) pushed into shared attribute arrays. centre p, normal n, roll about n, half-size s, uv rect, shading k (0 deep .. 1 outer)
const _t = new THREE.Vector3(), _b = new THREE.Vector3(), _u = new THREE.Vector3();
export function pushCard(g, p, nrm, roll, sx, sy, shade, vnor, uvr = [0, 0, 1, 1]) {
  _u.set(Math.abs(nrm.y) > 0.9 ? 1 : 0, Math.abs(nrm.y) > 0.9 ? 0 : 1, 0);
  _t.crossVectors(_u, nrm).normalize(); _b.crossVectors(nrm, _t);
  const c = Math.cos(roll), s = Math.sin(roll);
  const tx = _t.x * c + _b.x * s, ty = _t.y * c + _b.y * s, tz = _t.z * c + _b.z * s;
  const bx = -_t.x * s + _b.x * c, by = -_t.y * s + _b.y * c, bz = -_t.z * s + _b.z * c;
  const base = g.pos.length / 3;
  for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    g.pos.push(p.x + (tx * u * sx + bx * v * sy), p.y + (ty * u * sx + by * v * sy), p.z + (tz * u * sx + bz * v * sy));
    g.nor.push(vnor.x, vnor.y, vnor.z);
    g.uv.push(uvr[0] + (u * 0.5 + 0.5) * (uvr[2] - uvr[0]), uvr[1] + (v * 0.5 + 0.5) * (uvr[3] - uvr[1]));
    g.col.push(shade, shade, shade); g.exp.push(shade);
  }
  g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
}
export const newGeo = () => ({ pos: [], nor: [], uv: [], col: [], exp: [], idx: [] });
export function finishGeo(g) {
  const bg = new THREE.BufferGeometry();
  bg.setAttribute("position", new THREE.Float32BufferAttribute(g.pos, 3));
  bg.setAttribute("normal", new THREE.Float32BufferAttribute(g.nor, 3));
  bg.setAttribute("uv", new THREE.Float32BufferAttribute(g.uv, 2));
  bg.setAttribute("color", new THREE.Float32BufferAttribute(g.col, 3));
  bg.setAttribute("aExp", new THREE.Float32BufferAttribute(g.exp, 1));
  bg.setIndex(g.idx);
  bg.computeBoundingSphere();
  return bg;
}
// round-crowned broadleaf in unit size: cards scattered through an ellipsoid shell, normals bent outward so the whole
// crown shades as one lit volume instead of a pile of flat cards
function broadleafGeo(R, n, size) {
  const g = newGeo(), C = new THREE.Vector3(0, 0.62, 0), rad = [0.64, 0.5, 0.64];
  const dir = new THREE.Vector3(), p = new THREE.Vector3(), nrm = new THREE.Vector3(), vn = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const u = R() * 2 - 1, th = R() * Math.PI * 2, s = Math.sqrt(1 - u * u);
    dir.set(s * Math.cos(th), u * 0.85 + 0.12, s * Math.sin(th)).normalize();
    const rr = 0.3 + 0.7 * Math.pow(R(), 0.5);
    p.set(dir.x * rad[0] * rr, dir.y * rad[1] * rr, dir.z * rad[2] * rr).add(C);
    nrm.copy(dir).add(_u.set(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(1.1)).normalize();
    vn.copy(dir).multiplyScalar(0.8).addScaledVector(nrm, 0.2).normalize();
    const sz = size * (0.8 + R() * 0.5), shade = 0.32 + 0.68 * Math.pow(rr, 1.3) * (0.82 + 0.18 * Math.max(0, dir.y + 0.3));
    pushCard(g, p, nrm, R() * Math.PI * 2, sz, sz, shade, vn);
  }
  return finishGeo(g);
}
// layered fir: tiers of drooping fronds around a central trunk, widest at the bottom
function coniferGeo(R, perTier, scale) {
  const g = newGeo(), T = 11, up = new THREE.Vector3(0, 1, 0);
  const root = new THREE.Vector3(), tip = new THREE.Vector3(), mid = new THREE.Vector3(), nrm = new THREE.Vector3(), vn = new THREE.Vector3(), dir = new THREE.Vector3();
  for (let t = 0; t < T; t++) {
    const k = t / (T - 1), y0 = 0.12 + k * 0.84, len0 = (0.44 * Math.pow(1 - k, 0.8) + 0.05) * scale, n = Math.max(3, Math.round(perTier * (1 - k * 0.55)));
    const droop = 0.7 - k * 0.5 + (R() - 0.5) * 0.15, ph = R() * 6.28;
    for (let i = 0; i < n; i++) {
      const a = ph + (i + (R() - 0.5) * 0.5) / n * Math.PI * 2;
      dir.set(Math.cos(a), 0, Math.sin(a));
      const y = y0 + (R() - 0.5) * 0.05, len = len0 * (0.72 + R() * 0.55), dp = droop + (R() - 0.5) * 0.35;
      root.set(dir.x * 0.02, y, dir.z * 0.02);
      tip.set(dir.x * len * Math.cos(dp), y - len * Math.sin(dp), dir.z * len * Math.cos(dp));
      mid.copy(root).add(tip).multiplyScalar(0.5);
      // frond plane: spanned by the frond axis and the horizontal perpendicular; its normal points up-and-out
      const axis = _b.copy(tip).sub(root).normalize(), side = _t.crossVectors(up, dir).normalize();
      nrm.crossVectors(axis, side).normalize(); if (nrm.y < 0) nrm.negate();
      vn.copy(dir).multiplyScalar(0.55).addScaledVector(up, 0.65).add(_u.set(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(0.5)).normalize();
      // local card: x along `side`, y along `axis` - build corners directly so the root sits at the trunk
      const hw = len * 0.5, base = g.pos.length / 3, sh = 0.3 + 0.7 * (0.5 + 0.5 * k) * (0.55 + 0.45 * R());
      const ax = axis.clone(), sd = side.clone();
      for (const [u, vv] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
        g.pos.push(root.x + sd.x * u * hw * 0.62 + ax.x * vv * len, root.y + sd.y * u * hw * 0.62 + ax.y * vv * len, root.z + sd.z * u * hw * 0.62 + ax.z * vv * len);
        g.nor.push(vn.x, vn.y, vn.z); g.uv.push(u * 0.5 + 0.5, 1 - vv); g.col.push(sh, sh, sh); g.exp.push(sh);
      }
      g.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return finishGeo(g);
}
// trunk (unit height) with a few forks reaching into the crown; non-uniform instance scale (thin, tall) is applied per tree
function trunkGeo(R) {
  const parts = [];
  const cyl = (r0, r1, h, seg) => new THREE.CylinderGeometry(r1, r0, h, seg, 3, true);
  parts.push(cyl(1.0, 0.45, 1, 7).translate(0, 0.5, 0));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + R(), len = 2.2 + R() * 2.2, tilt = 0.8 + R() * 0.5;
    const b = cyl(0.55, 0.12, 1, 5).translate(0, 0.5, 0);
    b.scale(1, len * 0.22, 1); b.rotateZ(tilt); b.rotateY(a); b.translate(0, 0.62 + R() * 0.25, 0);
    parts.push(b);
  }
  let nv = 0; for (const p of parts) nv += p.attributes.position.count;
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = [];
  let o = 0, base = 0;
  for (const p of parts) {
    pos.set(p.attributes.position.array, o * 3); nor.set(p.attributes.normal.array, o * 3); uv.set(p.attributes.uv.array, o * 2);
    for (const i of p.index.array) idx.push(i + base);
    o += p.attributes.position.count; base += p.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.BufferAttribute(nor, 3)); g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function foliageMaterial(map, time, { tint = 1, trans = 0.35 } = {}) {
  const m = new THREE.MeshStandardMaterial({
    map, vertexColors: true, roughness: 0.78, metalness: 0, side: THREE.DoubleSide,
    alphaTest: 0.42, alphaToCoverage: true, envMapIntensity: 0.85 * tint,
  });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.groveTime = time; sh.uniforms.trans = { value: trans };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float groveTime; attribute float aExp; varying float vExp;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vExp = aExp;
        ${crownWind}`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vExp; uniform float trans;")
      // volume shading: the crown's smooth bent normals must not be flipped on back-facing cards
      .replace("#include <normal_fragment_begin>", "float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;")
      // translucency: sunlight leaking through leaves towards a camera that looks into the sun
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        reflectedLight.indirectDiffuse*=mix(vec3(.54,.61,.70),vec3(1.),vExp);
        reflectedLight.indirectSpecular*=.34;
        reflectedLight.directSpecular*=.42;
        #if NUM_DIR_LIGHTS > 0
        { vec3 Vv = normalize(vViewPosition); float tr = pow(clamp(-dot(Vv, directionalLights[0].direction), 0.0, 1.0), 2.5);
          #ifdef PITWALL_WORK_LINE
            tr*=sunTransmission(receiverPoint);
          #endif
          reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * tr * trans * smoothstep(0.35, 0.9, vExp) * vec3(1.0, 1.0, 0.45); }
        #endif`);
  };
  return m;
}

// Builds every tree on the track's surroundings. Returns { update(camPos) }: near chunks use the dense crowns, far
// chunks the sparse ones (a handful of big cards that look the same at that distance).
export function buildTrees({ treeCover, crowns, picture, groves = [], scene, elevation, span, cx, cy, W, clearOf, rnd, count, time, mobile, density = 1, treeModels }) {
  const R = rng(99), leaf = leafCardTexture(R, treeModels && !mobile ? 2 : 1), frond = frondTexture(R, !!treeModels);
  const models = treeModels?.(mobile);
  const geos = !models && {
    broad: [broadleafGeo(R, mobile ? 26 : 70, 0.34), broadleafGeo(R, 40, 0.42)],
    conif: [coniferGeo(R, mobile ? 8 : 13, 1.0), coniferGeo(R, 6, 1.12)],
  };
  const matBroad = foliageMaterial(leaf, time, { trans: 0.32 }), matConif = foliageMaterial(frond, time, { trans: 0.06 });
  // Mip filtering averages the gaps into the finer foliage at a distance.
  if (models) matBroad.alphaTest = matConif.alphaTest = 0.32;
  const barkMat = new THREE.MeshStandardMaterial({ map: barkTexture(), roughness: 0.95, side: THREE.DoubleSide, color: 0xdad2c8 });
  barkMat.map.repeat.set(2, 1.4);
  const trunkG = !models && trunkGeo(R);

  // placement: identical woodland layout to the stylised viewer (same seeded stream), so A/B comparisons line up
  const N = Math.round(count * density), pts = [];
  let tries = 0;
  while (pts.length < N && tries++ < N * 10) {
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
  // Keep a camera skimming the edge of the forest from submitting
  // hundreds of detailed trees behind it or beyond the far shadow map.
  const CH = Math.min(290,span / 4), chunks = new Map();
  for (const p of pts) { const k = Math.floor(p[0] / CH) + "," + Math.floor(p[1] / CH); (chunks.get(k) || chunks.set(k, []).get(k)).push(p); }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color(), up = new THREE.Vector3(0, 1, 0);
  const near = [], variant = rng(567), undergrowth = rng(781);
  const specimens=picture && models ? layeredTrees(time,picture) : null, species=rng(211);
  for (const list of chunks.values()) {
    const kinds = [[], []];
    for (const p of list) kinds[R() < 0.3 ? 1 : 0].push(p);
    kinds.forEach((arr, kind) => {
      if (!arr.length) return;
      const model = models && models[kind][Math.floor(variant() * models[kind].length)];
      const [hiG, loG] = model ? [model.near, model.far] : kind ? geos.conif : geos.broad;
      const mat = kind ? matConif : matBroad;
      const hi = new THREE.InstancedMesh(hiG, mat, arr.length), lo = new THREE.InstancedMesh(loG, mat, arr.length);
      const tr = new THREE.InstancedMesh(model ? model.wood : trunkG, barkMat, arr.length);
      const stem = model?.stem && new THREE.InstancedMesh(model.stem,barkMat,arr.length);
      if(stem) stem.instanceMatrix=tr.instanceMatrix;
      arr.forEach(([x, y], i) => {
        const s = kind ? 7 + R() * 9 : 6 + R() * 8, trunkH = kind ? s * 0.2 : s * (0.24 + R() * 0.16), rot = R() * Math.PI * 2;
        q.setFromAxisAngle(up, rot);
        const sy = kind ? s * 1.55 : s * 0.92, sxz = kind ? s * 0.78 : s * (0.9 + R() * 0.25);
        if (model) {
          const height = sy * (kind ? 1 : 1.18), width = sxz * (0.76 + variant() * 0.49);
          m4.compose(ps.set(x, elevation?.(x,y) || 0, -y), q, sc.set(width, height, width * (0.78 + variant() * 0.42)));
          const radius=Math.max(2.6,width*(kind ? 0.28 : 0.47));
          crowns?.push(x,y,radius,height+ps.y);
          treeCover?.push(x,-y,radius,height);
          // Lean the trunk and both crown levels together. Groups exposed
          // to the same wind lean in a similar direction, to varying degrees.
          const lean=kind ? 0.039 : 0.096;
          m4.elements[4]+=lean*height*(0.36+0.74*Math.sin(x*0.13-y*0.18));
          m4.elements[6]+=lean*height*Math.cos(y*0.21+x*0.09);
        } else m4.compose(ps.set(x, trunkH * (kind ? 0.5 : 0.75), -y), q, sc.set(sxz, sy, sxz));
        hi.setMatrixAt(i, m4); lo.setMatrixAt(i, m4);
        if (!model) m4.compose(ps.set(x, 0, -y), q, sc.set(s * (kind ? 0.026 : 0.03), trunkH + s * (kind ? 0.5 : 0.3), s * (kind ? 0.026 : 0.03)));
        tr.setMatrixAt(i, m4);
        // colour: the texture carries the real green; this only shifts hue/brightness tree to tree (and tints a few autumn-dry)
        const dry = R() < 0.14+0.085*Math.cos(x*0.022-y*0.043);
        if (kind) col.setRGB(0.79 + R() * 0.3, 0.75 + R() * 0.25, 0.85 + R() * 0.25);
        else if (dry) col.setRGB(1.63 + R() * 0.3, 0.95 + R() * 0.2, 0.59);
        else col.setRGB(0.91 + R() * 0.45, 0.79 + R() * 0.3, 0.75 + R() * 0.3);
        // Soil and exposure change across a stand, not independently
        // on each trunk. Preserve the placement and species random streams.
        const patch=.5+.5*Math.sin(.049*x+.035*y+1.23*Math.sin(.086*y));
        col.r*=.72+.31*patch;
        col.g*=.82+.16*patch;
        col.b*=1.08-.22*patch;
        hi.setColorAt(i, col); lo.setColorAt(i, col);
      });
      for (const im of [hi, lo, tr]) im.computeBoundingSphere();
      hi.castShadow = lo.castShadow = tr.castShadow = true; hi.receiveShadow = lo.receiveShadow = true; tr.receiveShadow = true;
      hi.userData.noAO = lo.userData.noAO = true;   // the AO pre-pass draws cards as solid quads; leave foliage out of it
      // Shorter, broader trees occupy the light gaps at the edge of
      // each grove. Batch them with sparse crowns to keep the cost low.
      let shrubs;
      if (models && !kind && arr.length>=3) {
        const count=Math.ceil(arr.length*(mobile?0.39:0.77));
        shrubs=new THREE.InstancedMesh(loG,mat,count);
        for(let i=0;i<count;i++) {
          const [x,y]=arr[Math.floor(i*arr.length/count)];
          const h=2.7+undergrowth()*4.4, spread=5.2+undergrowth()*6;
          q.setFromAxisAngle(up,undergrowth()*6.28);
          const sx=x+undergrowth()*7-3.5, sz=-y+undergrowth()*7-3.5;
          const ground=elevation?.(sx,-sz) || 0;
          m4.compose(ps.set(sx,ground-h*0.24,sz),q,sc.set(spread,h,spread*0.78));
          treeCover?.push(sx,sz,spread*.39,h*.76);
          shrubs.setMatrixAt(i,m4);
          shrubs.setColorAt(i,col.setRGB(0.49+undergrowth()*0.63,0.54+undergrowth()*0.47,0.37+undergrowth()*0.38));
        }
        shrubs.receiveShadow=true;
        shrubs.computeBoundingSphere();
        shrubs.userData.noAO=true;
        scene.add(shrubs);
      }
      hi.userData.treeKind = kind;   // 0 broadleaf, 1 conifer: festive.js hangs lights on these
      scene.add(hi, lo, tr);
      if(stem) {
        stem.boundingSphere=tr.boundingSphere;
        stem.castShadow=stem.receiveShadow=true;
        scene.add(stem);
      }
      // Keep a mix of fully modelled branches and layered groves. The
      // original meshes also provide a complete fallback during download.
      const layers=specimens && species()<(kind?0.82:0.71) ? specimens(hi,kind) : null;
      if(layers)scene.add(layers);
      near.push({ hi, lo, tr, stem, shrubs, model, layers, c: hi.boundingSphere.center, r: hi.boundingSphere.radius });
    });
  }
  const secondary = active=>{
    const horizon=active && scene.fog?.isFogExp2 ? 2.2/scene.fog.density : Infinity;
    for(const t of near) {
      const high=t.close && !active;
      const visible=!active || t.distance<horizon;
      const layered=!!t.layers?.material.map.image && visible;
      if(t.layers) {
        t.layers.visible=layered;
        t.layers.secondary(active);
      }
      t.hi.visible=high && !layered;
      t.lo.visible=!high && visible && !layered;
      t.tr.visible=(t.stem?high:visible) && !layered;
      if(t.stem) t.stem.visible=t.lo.visible;
      const proxy=t.model?.reflected;
      if(proxy) {
        t.lo.geometry=active ? proxy.crown : t.model.far;
        (t.stem || t.tr).geometry=active ? proxy.trunk : t.model.stem || t.model.wood;
        if(t.shrubs) {
          t.shrubs.geometry=t.lo.geometry;
          t.shrubs.visible=visible;
        }
      }
    }
  };
  const update = (camPos, focal=1200) => {
    // A telephoto lens resolves more detail at the same distance.
    const reach=THREE.MathUtils.clamp(focal/7.8,104,270);
    for(const t of near) {
      t.distance=t.c.distanceTo(camPos)-t.r;
      t.close=t.distance < reach*(t.close?1.1:1);
    }
    secondary(false);
  };
  return { update, secondary, count: pts.length };
}

// ---------------------------------------------------------- ground materials (world-space sampled: no visible tiling)
const f1 = (v) => v.toFixed(3);
function hashStr(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function groundShader(mat, { tex, normal, tile, bumpNear, bumpFar, albedo, bed=false, rubber = null, rough = "", uniforms = null, defs = "", bumpScale = "1.0", post = "", tile2 = 3.7 }) {
  // The generated normal is a shader uniform, so the circuit's material
  // texture sweep cannot see it. Each ground surface owns its own normal.
  mat.addEventListener("dispose",()=>normal.dispose());
  // three reuses one compiled program for every material whose onBeforeCompile *text* is the same, and the text of this
  // arrow function never changes (only the values it interpolates do). Without a key of its own, grass, asphalt and gravel
  // all ran whichever of them was compiled first. Materials with identical code still share, because the key is the code.
  const key = "ground:" + hashStr([tile, tile2, bumpNear, bumpFar, bumpScale, bed, !!rubber, albedo, rough, post, defs].join("\u0001"));
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.nrmTex = { value: normal };
    if (uniforms) Object.assign(sh.uniforms, uniforms);
    if (rubber) sh.uniforms.rubber = { value: rubber };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP;" + (rubber ? "\nattribute vec2 uvR; varying vec2 vUvR;" : "")
        + (rubber?.isDataTexture ? "\nattribute vec4 banks; varying vec4 vBanks;" : ""))
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;" + (rubber ? "\nvUvR = uvR;" : "")
        + (rubber?.isDataTexture ? "\nvBanks=banks;" : ""));
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP; uniform sampler2D nrmTex;" + (rubber ? "\nuniform sampler2D rubber; varying vec2 vUvR;" : "") + GLSL_NOISE + defs)
      .replace("#include <map_fragment>", `
        vec2 wp = vWP.xz; float dcam = length(vWP - cameraPosition);
        const float fineTile = ${f1(tile)}, coarseTile = ${f1(tile * tile2)};
        vec2 p1 = wp / fineTile;
        // anti-tiling: warp the lookup, add a rotated coarser layer, and let noise (not a constant) decide the blend, so no lattice ever lines up
        vec2 warp = 0.18 * vec2(vn(wp * 0.37), vn(wp * 0.31 + 4.0)) - 0.09;
        const mat2 grainRotation = mat2(0.80, -0.60, 0.60, 0.80);
        vec2 q = grainRotation * wp;
        vec2 fineUv = p1 + warp, coarseUv = q / coarseTile + vec2(0.37, 0.71);
        vec3 ga = texture2D(map, fineUv).rgb, gb = texture2D(map, coarseUv).rgb;
        float blendStone = 0.3 + 0.4 * vn(wp * 0.06);
        vec3 g = mix(ga, gb, blendStone);
        ${bed ? `
        // At a shallow angle a pixel covers a long, narrow patch of soil.
        // The texture sampler integrates along it. Fade the procedural
        // clumps as they get smaller than the projected sampling area.
        vec2 dxSoil=dFdx(wp),dySoil=dFdy(wp);
        float footprintArea=abs(dxSoil.x*dySoil.y-dxSoil.y*dySoil.x);
        float soilFoot=sqrt(max(footprintArea,.077*max(dot(dxSoil,dxSoil),dot(dySoil,dySoil))));` : ""}
        vec3 measured=texture2D(nrmTex,fineUv).rgb;
        float microRoughness=(measured.b-0.50196)*0.24;
        vec4 rb = ${rubber ? "texture2D(rubber, vUvR)" : "vec4(0.0)"};
        ${albedo}
        diffuseColor.rgb *= g;`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor+=microRoughness;\n" + rough)
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n" + post)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        { // The height and colour maps must sample exactly the same stones.
          // The scan uses OpenGL tangent space. Rotate the second gradient
          // back into world XZ before blending the two sets of slopes.
          vec2 nm = (measured.rg*2.0-1.0);
          ${bed || rubber?.isDataTexture ? `
          vec2 grainB = (texture2D(nrmTex,coarseUv).xy*2.0-1.0);
          nm=mix(nm,grainB*grainRotation,blendStone);` : ""}
          // Long lenses resolve individual stones even a hundred metres
          // away. Filter the road normal with its actual pixel footprint.
          float kb = mix(${f1(bumpNear)}, ${f1(bumpFar)}, ${rubber?.isDataTexture ? "smoothstep(0.014,0.116,foot)" : bed ? "smoothstep(0.023,0.19,soilFoot)" : "smoothstep(5.0,40.0,dcam)"}) * ${bumpScale};
          vec2 slopeXZ=nm*kb;
          ${uniforms?.furrows ? "slopeXZ+=rutSlope;" : ""}
          vec3 grainSlope = mat3(viewMatrix)*vec3(slopeXZ.x, 0.0, slopeXZ.y);
          normal = normalize(normal+grainSlope); }`);
  };
  return mat;
}
// the ground's colour variation as one function of world position, so the blades (vertex shader) and the ground
// texture under and beyond them (fragment shader) are always the same colour
const GRASS_MACRO = `
uniform sampler2D uTF; uniform vec4 uTFbox; uniform float uTFedge;
// Half coverage is the paved edge. Keep full-height blades until the
// last few centimetres of grass so the raised road doesn't hide them.
float vergeHeight(float cover) { return 1.0 - smoothstep(0.34, 0.53, cover); }
// The ground near a real circuit is not one lawn. Cars running wide wear the first couple of metres past the run-off
// to dry, thin grass, and the verges are mowed in passes alongside the track, the mower going one way on one stripe
// and back on the next. Each stripe's grass is bent along the pass, so it shows its sheen looking one way along the
// track and its shaded side looking the other: a stripe swaps between light and dark as the camera turns around.
// uTF (trackField) holds the distance to the centre line and the track's direction, both in world xz.
uniform float drySeason,thatch;
vec3 grassTrack(vec2 wp) {
  vec2 tuv = (wp - uTFbox.xy) / uTFbox.zw;
  vec4 tf = (tuv.x < 0.0 || tuv.x > 1.0 || tuv.y < 0.0 || tuv.y > 1.0) ? vec4(999.0, 1.0, 0.0, 0.0) : textureLod(uTF, tuv, 0.0);
  vec2 v = normalize(wp - cameraPosition.xz + vec2(1e-4));
  // Mow just the verge. The field beyond the barriers grows unevenly.
  float nearT = 1.0 - smoothstep(16.0, 26.0, tf.x);
  float band = fract(tf.x / 5.5 + 0.08 * (vn(wp * 0.05) - 0.5));
  float look = dot(v, tf.yz) * (smoothstep(0.42, 0.58, band) * 2.0 - 1.0) * nearT;
  float wear = 0.0;
  if (tf.x < 900.0) {
    float de = tf.x - uTFedge;                                                     // metres past the white line
    float reach = 0.4 + 3.6 * smoothstep(0.3, 0.75, vn(wp * 0.07 + 3.0));          // how far cars ran wide here: some places hardly, some a lot
    wear = (1.0 - smoothstep(0.0, reach, de + 0.6 * (vn(wp * 1.3) - 0.5))) * smoothstep(0.38, 0.62, fbm(wp * 0.45 + 2.0));
  }
  return vec3(look, wear, nearT);
}
vec3 grassWorn(vec3 g, float wear, vec2 wp) {
  g = mix(g, g * vec3(1.5, 1.12, 0.95), wear * 0.75);                             // dry, thin, flattened
  return mix(g, g * vec3(1.45, 0.86, 1.35), smoothstep(0.55, 0.9, wear * vn(wp * 2.3 + 5.0) * 1.6) * 0.8);   // bare soil where it's worn through
}
vec3 grassField(vec3 g, vec3 tk, vec2 wp) {
  float meadow = smoothstep(0.38, 0.71, vn(wp * 0.014) + 0.18 * (vn(wp * 0.091) - 0.5));
  g *= mix(vec3(1.0), mix(vec3(0.72, 0.87, 0.92), vec3(1.38, 1.06, 0.78), meadow), 1.0 - tk.z);
  #ifdef GRASS_CLUMPS
    // Connected patches of damp and sun-bleached grass continue under
    // the blades, across the mowing passes and into the distant field.
    float roots=vn(wp*0.23);
    float sod=vn(wp*0.058+0.48*roots)+0.22*(vn(wp*0.49)-0.5);
    // The mown strip contains both living blades and last season's
    // thatch. Straw and exposed soil reflect a broader spectrum than
    // tips with live chlorophyll. Keep the boundary in world space,
    // shared by the cut blades and the field under them.
    // Mown grass exposes short, dry stalks along the mowing pass.
    // Keep the uncut leaves darker and greener in the hollows.
    float swath=vn(wp*.74+vec2(roots,sod));
    float dry=smoothstep(.18,.86,.48+.76*(sod-.5)+.095*(1.-tk.z)+.64*(drySeason-.5)
      +.32*(swath-.5)+.085*tk.y);
    float stems=smoothstep(.07,.95,.64*drySeason+.36*dry);
    // The maintained strip recovers first. Keep dry stalks on the
    // banks and in worn patches without bleaching the whole infield.
    float living=tk.z*(1.-tk.y)*(.94-.38*drySeason);
    dry*=1.-.72*living;
    g*=mix(vec3(.92,1.30,.68),vec3(2.06,1.19,.44),dry);
    g.r*=1.+.17*stems;
    g*=.683+.154*roots+.056*tk.x+.117*(swath-.5);
    // Different soils drain at different rates. Keep green islands
    // even in the drier months, especially beside the white line.
    float exposed=smoothstep(.27,.84,roots+.12*dry+.23*(thatch-.5));
    float straw=(.11*thatch+.11*stems+.085*dry+.076+.23*exposed)*(1.-.75*living);
    vec3 hay=mix(vec3(1.14,1.10,.37),vec3(1.37,1.08,.46),dry);
    g=mix(g,hay*dot(g,vec3(.21,.72,.07)),straw*(.84+.16*tk.z));
    return mix(g,vec3(1.14,.69,.87)*g,tk.y);
  #else
    return grassWorn(g, tk.y, wp);
  #endif
}
float tussocks(vec2 wp, float dcam, float foot) {
  #ifdef GRASS_CLUMPS
    float tips=1.0-smoothstep(.034,.136,foot);
    float clods=1.0-smoothstep(.108,.412,foot);
    return 1.0+tips*(vn(wp*8.0+3.0)-.5)*.17+clods*(vn(wp*2.6+7.0)-.5)*.125;
  #else
    float nd=1.0-smoothstep(25.0,140.0,dcam);
    return 1.0+nd*((vn(wp*26.0)-0.5)*0.46+(vn(wp*8.0+3.0)-0.5)*0.5+(vn(wp*2.6+7.0)-0.5)*0.4);
  #endif
}
vec3 grassMacro(vec3 g, vec2 wp, float dcam, float foot) {
  float m1 = fbm(wp * 0.006), m2 = fbm(wp * 0.04 + 5.0), m3 = fbm(wp * 0.45 + 9.0);
  g *= mix(0.78, 1.2, m1) * mix(0.88, 1.12, m2) * mix(0.93, 1.07, m3);
  // tufts and clumps at 4 / 12 / 35 cm: what the eye reads as "grass" between 5 and 60 m, where the blade texture itself has mipped away
  g *= tussocks(wp,dcam,foot);
  #ifdef GRASS_CLUMPS
    g *= mix(vec3(1.095,1.016,.883),vec3(1.28,1.086,.79),smoothstep(.28,.71,fbm(wp*.007+3.)+.32*(m2-.5)));
  #else
    g *= mix(vec3(1.0),vec3(1.64,1.12,0.64),smoothstep(0.28,0.71,fbm(wp*0.007+3.0)+0.32*(m2-0.5)));
  #endif
  vec3 tk = grassTrack(wp);
  g *= 1.0 + 0.045 * tk.x * (1.0 - smoothstep(350.0, 900.0, dcam));   // mowing stripes
  return grassField(g, tk, wp);
}
float fbm2(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 2; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s * 1.25; }
vec3 grassMacroLite(vec3 g, vec2 wp, float dcam) {
  g *= mix(0.78, 1.2, fbm2(wp * 0.006)) * mix(0.88, 1.12, fbm2(wp * 0.04 + 5.0));
  g *= tussocks(wp,dcam,0.0);
  g = mix(g, g * vec3(1.25, 1.1, 0.6), 0.5 * smoothstep(0.5, 0.78, fbm2(wp * 0.0027 + 3.0)));
  vec3 tk = grassTrack(wp);
  g *= 1.0 + 0.045 * tk.x;
  return grassField(g, tk, wp);
}`;
// Distance to the track's centre line and the track's direction there, for every ~1.2 m of ground within 70 m of the
// track, as a half-float texture over the circuit's bounding box (grassTrack() above reads it). Built once on the CPU
// by stamping each centre-line point's neighbourhood, about 50 ms for a 5 km lap.
const NO_FIELD = (() => { const t = new THREE.DataTexture(new Uint16Array([THREE.DataUtils.toHalfFloat(999), 0, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType); t.needsUpdate = true; return t; })();
export function setTrackField(grassMat, cl, heading, edge, { R = 70, N = 1024, line } = {}) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, y] of cl) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, -y); z1 = Math.max(z1, -y); }
  x0 -= R; z0 -= R; const size = Math.max(x1 - x0, z1 - z0) + R, px = size / N;
  const dist = new Float32Array(N * N).fill(R * 4), dirx = new Float32Array(N * N), dirz = new Float32Array(N * N).fill(1);
  // The fourth channel is free. Store the slowly varying drainage here so
  // runoff, pit and racing surfaces agree even across their mesh seams.
  const data = new Uint16Array(N * N * 4), H = THREE.DataUtils.toHalfFloat;
  const rp = Math.ceil(R / px);
  for (let i = 0; i < cl.length; i++) {
    const wx = cl[i][0], wz = -cl[i][1], tx = Math.cos(heading[i]), tz = -Math.sin(heading[i]);   // sim (x, y) -> world (x, -y)
    // Approximate the racing line between stations, including across the lap seam.
    const next = (i + 1) % cl.length, prev = (i + cl.length - 1) % cl.length;
    const span = Math.hypot(cl[next][0] - cl[prev][0], cl[next][1] - cl[prev][1]);
    const slope = line && span > 0 ? (line[next] - line[prev]) / span : 0;
    const ci = Math.round((wx - x0) / px), cj = Math.round((wz - z0) / px);
    for (let j = Math.max(0, cj - rp); j <= Math.min(N - 1, cj + rp); j++) {
      const dz = z0 + (j + 0.5) * px - wz;
      for (let k = Math.max(0, ci - rp); k <= Math.min(N - 1, ci + rp); k++) {
        const dx = x0 + (k + 0.5) * px - wx, d = Math.hypot(dx, dz), o = j * N + k;
        if (d < dist[o]) {
          dist[o] = d; dirx[o] = tx; dirz[o] = tz;
          if (d < edge + 6) {
            const lane = (line?.[i] ?? 0) + slope * (dx*tx + dz*tz);
            data[o*4+3] = H(drainage(dx*tz - dz*tx, edge, lane));
          }
        }
      }
    }
  }
  // Reuse the distance buffer for the CPU copy after packing the texture.
  for (let o = 0; o < N * N; o++) {
    data[o*4] = H(dist[o] >= R*4 ? 999 : dist[o]);
    data[o*4+1] = H(dirx[o]); data[o*4+2] = H(dirz[o]);
    dist[o] = data[o*4+3] ? THREE.DataUtils.fromHalfFloat(data[o*4+3]) : 0;
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);   // row j = world z0 + j px: matches the shader's (wp - box.xy) / box.zw
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.needsUpdate = true;
  const u = grassMat.userData.tfU;
  u.uTF.value = tex; u.uTFbox.value.set(x0, z0, size, size); u.uTFedge.value = edge;
  return puddleField(dist, N, x0, z0, px);
}
function trackUniforms() {
  return { uTF: { value: NO_FIELD }, uTFbox: { value: new THREE.Vector4(0, 0, 1, 1) }, uTFedge: { value: 12 } };
}
export function grassMaterial(night = false, seed = 0) {
  const { map, normal, mean } = surfaceMaps("sod");
  const tfU = trackUniforms();
  tfU.drySeason={value:((seed>>>20)&255)/255};
  tfU.thatch={value:((seed>>>4)&255)/255};
  const m = groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.94, metalness: 0, envMapIntensity: 0.9 }), {
    normal, bed:night, tile: GRASS_TILE, tile2: night ? 2.36 : 3.7, bumpNear: night ? 0.63 : 1.1, bumpFar: 0.0,
    uniforms: tfU, defs: GRASS_MACRO,
    // Continue the response of the individual blades beyond the
    // distance at which they merge into the sod. A smooth dielectric
    // sheet otherwise produces a white band across the whole infield.
    post: night ? `
      reflectedLight.directSpecular*=.20;
      reflectedLight.indirectSpecular*=.60;
    ` : "",
    albedo: `
      g = grassMacro(g, wp, dcam, ${night ? 'soilFoot' : '0.0'});
      // Self-shadowing belongs to the turf, never a dark disc moving
      // with the subject. Track the same clumps as the blade shader.
      vec2 viewDir = (wp-cameraPosition.xz) / max(0.01,dcam);
      float tufts = vn(wp*1.27)*0.64+vn(wp*5.67)*0.36;
      float wisps = vn((wp+viewDir*(tufts-0.5)*0.22)*9.6);
      float detail = 1.0-smoothstep(0.045,0.34,length(fwidth(wp)));
      #ifdef GRASS_CLUMPS
        // The green parts of a clump retain more chlorophyll. Let that
        // contrast travel with the blade tips rather than the soil.
        g.g*=1.+.147*(tufts-.5)+.107*detail*(wisps-.5);
        g *= 0.91 + (tufts-0.5)*0.134 + detail*(wisps-0.5)*0.14;
        // Clover and cut stems in patches of longer growth. Integrate
        // the seed heads across the pixel footprint and let the blades
        // in front occlude them at grazing angles.
        vec2 cell=wp*3.8;
        vec3 h=fract(floor(cell).xyx*vec3(.123,.157,.097));
        h+=dot(h,h.yzx+19.19);
        h=fract((h.xxy+h.yzz)*h.zyx);
        float clusterRate=smoothstep(.45,.73,tufts)*(.32-.24*drySeason);
        vec2 offset=(fract(cell)-.5-.72*(h.xy-.5))/3.8;
        float r=mix(.009,.018,h.x);
        float footprint=r*r+.20*soilFoot*soilFoot;
        float seed=max(0.,1.-.58*dot(offset,offset)/footprint)*r*r/footprint;
        seed*=step(h.z,clusterRate)*(1.-smoothstep(.019,.064,soilFoot));
        g=mix(g,vec3(.53,.44,.26),seed);
      #else
        g *= 0.91 + (tufts-0.5)*0.35 + detail*(wisps-0.5)*0.37;
      #endif`,
  });
  if (night) m.defines.GRASS_CLUMPS = 1;
  m.userData.mean = mean; m.userData.tfU = tfU;
  return m;
}
// What a real circuit surface has that a tiling texture cannot: it was laid in passes (a joint between lanes, staggered
// cold joints across them, a slightly different tone per pass), has been patched, cracks, collects dust at its edges and
// rubber crumbs ("marbles") off the racing line, and holds water in its low spots. All of it is a function of world
// position (or, on the track proper, of distance along it and across it), so nothing repeats.
const ASPHALT_DEFS = `
uniform float uWetA; uniform float uTrackLen; uniform sampler2D surfaceAge;
// sparse meandering cracks: each cs-metre cell may hold one; thin ones fade out instead of aliasing
float crackAt(vec2 p, float cs, float freq) {
  vec2 id = floor(p / cs), f = fract(p / cs) - 0.5;
  float h = h21(id + 3.7), ang = h * 25.13;
  vec2 n = vec2(cos(ang), sin(ang)), t = vec2(-n.y, n.x);
  float along = dot(f, t) * cs, across = dot(f, n) * cs + (vn(p * 1.7 + h * 40.0) - 0.5) * 0.45 + (vn(p * 7.0) - 0.5) * 0.07;
  float len = 0.5 * cs * mix(0.45, 0.92, fract(h * 7.31));
  float env = 1.0 - smoothstep(len * 0.6, len, abs(along));
  float w = max(0.006, fwidth(across) * 0.9);
  return step(freq, h) * env * (1.0 - smoothstep(0.0, w, abs(across))) * (0.006 / w);
}`;
// A stationary, irregular flake in each occupied patch of road. Enlarge
// each principal axis by the pixel footprint and preserve projected area.
// A long-lens pan can then resolve chips without flickering on a distant
// straight. This runs only on the track proper.
const looseRubber = `
varying vec4 vBanks;
float flake(vec2 r) {
  return 1.0-smoothstep(.51,1.51,dot(r,r));
}
vec3 looseChips(vec3 bed, vec2 p, float offLine, float patchiness, vec3 light, out float marb) {
  marb=0.;
  vec2 dx=dFdx(p),dy=dFdy(p);
  float footprint=dot(dx,dx)+dot(dy,dy);
  // The tyre-swept corridor stays bare. Along the outside of a turn,
  // narrow loose rows break up into groups, then thin out on the exit.
  float drift=vn(p*.73);
  float across=abs(vBanks.x)+.43*(drift-.5);
  float loading=vBanks.x<0.0 ? vBanks.y : vBanks.z;
  float bank=smoothstep(1.15,2.62,across)*(1.-.68*smoothstep(3.6,7.4,across));
  float density=bank*(.13+1.32*loading)*sqrt(offLine)*
    smoothstep(.30,.89,.67*drift+.33*patchiness);
  if(footprint>.021)return bed;
  // A wheel returning through the loose edge scatters a handful of
  // pale stones among the dark rubber flakes. Both sit on the pavement
  // and share the same projected footprint and sun direction.
  float gravel=vBanks.w*offLine*smoothstep(.28,1.05,across);
  if(gravel>0.) {
    float group=vn(.21*p+drift*.32);
    gravel*=.68*smoothstep(.42,.85,.58*group+.42*patchiness);
  }
  if(density+gravel<.004)return bed;
  vec2 tile=p*8.0;
  vec2 cell=floor(tile);
  float chance=h21(cell);
  float amount=smoothstep(chance-.017,chance+.017,density+gravel)*(1.-smoothstep(.004,.021,footprint));
  if(amount<.001)return bed;
  vec2 centre=.235+.53*vec2(h21(cell+.25),h21(cell+.5));
  float r=h21(cell+.75);
  float angle=6.2831853*h21(cell+vec2(.25,.5));
  vec2 axis=vec2(cos(angle),sin(angle));
  mat2 turn=mat2(axis.x,-axis.y,axis.y,axis.x);
  float mineral=step(chance,gravel)*step(.001,gravel);
  float split=h21(cell+vec2(.5,.25));
  vec2 size=mix(vec2(.007+.024*r,.004+.010*split),vec2(.006+.009*r,.004+.008*split),mineral);
  vec2 a=turn*dx,b=turn*dy;
  vec2 radius=sqrt(size*size+.31*(a*a+b*b));
  amount*=size.x*size.y/(radius.x*radius.y);
  vec2 q=turn*((fract(tile)-centre)*.125);
  vec2 norm=q/radius;
  // A raised lip catches the sky. The short shadow travels with the sun.
  vec2 sun=turn*light.xz;
  float cover=flake(norm);
  vec2 lean=sun*min(.015,size.y*.61/max(.20,light.y));
  float shade=flake((q+lean)/(radius*1.13));
  float edge=clamp(.48*dot(norm,sun)+.18*norm.x,0.,.48);
  vec3 chip=vec3(.014,.013,.015)+vec3(.067)*edge;
  vec3 grit=mix(vec3(.144,.105,.079),vec3(.63,.57,.473),split);
  chip=mix(chip,grit*(.82+.94*edge+.26*clamp(dot(norm,sun),-1.,1.)),mineral);
  marb=amount*cover;
  return mix(bed*(1.-.43*amount*shade),chip,marb);
}
`;

export function asphaltMaterial(rubberTex, { tint = 1.0, trackLen = 0, pitLength = 0, reflection, field = trackUniforms() } = {}) {
  const { map, normal } = surfaceMaps(trackLen ? "circuit" : "lane");
  const wetU = { value: 0 }, lanes = !!rubberTex && trackLen > 0;   // the track proper knows where it is along and across itself; the runoff strips do not
  const paving=lanes && rubberTex.isDataTexture;
  const wet=wetRoadSurface({paving,normalGain:paving ? 1.24 : 1.08});
  const m = groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0, envMapIntensity: 0.75, color: new THREE.Color(tint, tint, tint) }), {
    normal, tile: ASPHALT_TILE, bumpNear: paving ? 0.81 : 0.49, bumpFar: 0.16, rubber: rubberTex,
    bumpScale: wet.bumpScale, tile2: paving ? 1.72 : 1.37,
   
    post: (paving ? `
      // A dry, burnished line picks up the sky at low viewing angles.
      // Use the unperturbed road plane for the grazing term. Individual
      // chips still affect the rough reflection, without sparkling.
      vec3 eyeDir=normalize(cameraPosition-vWP);
      vec3 roadNormal=normalize(cross(dFdx(vWP),dFdy(vWP)));
      float elevation=clamp(abs(dot(eyeDir,roadNormal)),0.,1.);
      float grazing=pow(1.-elevation,3.5);
      float glaze=grazing*(1.0-smoothstep(0.0,0.54,localWet))*
        clamp(0.26+0.83*polish+0.28*(lay-.5)-0.11*age,0.10,1.0);
      // At a low viewing angle more of the light arrives through
      // reflection. Pits and fractured faces interrupt that same sky
      // highlight until they fill with water.
      float scatterStone=(1.-smoothstep(0.,.51,localWet))*min(1.,.13+grazing*1.32);
      float crest=clamp(1.+scatterStone*(0.65*fragments+0.409*speckle),.18,2.26);
      reflectedLight.indirectSpecular*=(mix(.45,1.,puddle)+glaze*0.7)*crest;
      // At road level a ray to an exposed chip crosses the aggregate
      // in front of it. Smooth rubber and a film of water close the
      // gaps, so the long reflection survives down a wet racing line.
      float occlusion=(1.-smoothstep(.028,.47,elevation))*(1.-smoothstep(0.,.43,localWet));
      float facet=mix(1.,.275+.37*polish+.074*(1.-age),occlusion);
      reflectedLight.directSpecular*=facet*crest*(1.-.2*(1.-localWet)*(1.-.69*polish));
    ` : "reflectedLight.indirectSpecular *= mix(0.45, 1.0, puddle);") + (reflection?.post || ""),
    uniforms: { traffic:field.traffic, uTF: field.uTF, uTFbox: field.uTFbox, surfaceAge:weathering(), uWetA: wetU, uTrackLen: { value: trackLen || pitLength }, ...reflection?.uniforms },
    defs: (lanes && field.traffic ? "uniform sampler2D traffic;\n" : "") + ASPHALT_DEFS + (paving ? looseRubber : "") + puddleGLSL + wet.defs + (reflection?.defs || ""),
    albedo: `
      // Mottling between individual crushed stones and whole paving passes
      // remains legible under a short shutter at racing speed.
      float foot = length(fwidth(wp));
      float mixGrade = vn(wp*2.75+vn(wp*0.81));
      // Register larger stains and weathered areas to world coordinates,
      // independent of camera, stream time, and longitudinal track UVs.
      float patina=texture2D(surfaceAge,wp/30.0+warp).r;
      float other=texture2D(surfaceAge,q/47.3+warp*0.73).r;
      float binder=mix(patina,other,smoothstep(0.29,0.76,vn(wp*0.058)))-0.5;
      // Dry mineral aggregate reflects considerably more sky than fresh
      // binder. The wash darkens as the pores take on water.
      g*=mix(vec3(1.0),vec3(2.055,1.923,1.79),1.0-smoothstep(0.0,0.72,uWetA));
      g*=1.0+0.196*binder;
      // Subtle anti-aliased crushed-stone aggregate grain (mineral chips
      // catching light vs dark bitumen pores) that stays crisp up close
      // and fades smoothly before Nyquist to avoid shimmer in motion.
      float stoneVis = 1.0 - smoothstep(0.014, 0.068, foot);
      float coarseChip = vn(wp * 24.0 + 0.35 * warp);
      float fineChip = vn(q * 62.0 + vec2(3.1, 7.4));
      float stoneGlint = smoothstep(0.66, 0.94, fineChip * 0.65 + coarseChip * 0.35) * stoneVis;
      float aggregateBump = 1.0;
      ${paving ? `
      // Rubber and binder fill the smallest pores first. Compress the
      // normal relief with the stone contrast, leaving the coarser
      // paving variation and rubber streaks intact.
      float age=rb.a;
      float polish=clamp(1.05*rb.r+0.72*rb.g,0.0,1.0);
      // Smooth, tar-rich asphalt has fewer open pores. Keep the grain
      // of the base scan in weathered sections and on the outer line.
      float exposed=smoothstep(.06,.93,age-.43*polish+.15*(patina-other));
      float grit=mix(.42,.96,exposed);
      float aggregate=clamp(.558+.305*exposed-.147*polish+.078*(mixGrade-.5),.37,.89);
      aggregateBump=clamp(.433+.292*exposed-.18*polish+.089*(mixGrade-.5),.28,.8);
      vec3 asphaltMean=textureLod(map,vec2(0.5),11.0).rgb;
      g=mix(asphaltMean*mix(1.31,1.0,uWetA),g,aggregate);
      // Exposed chip faces range from dark basalt to pale quartz. Use
      // the scanned aggregate itself so highlights follow the stones.
      vec3 chipsRGB=0.52*ga+0.48*gb-asphaltMean;
      float stone=dot(chipsRGB,vec3(0.21,0.72,0.07));
      // The scan carries the warm and cool faces of individual chips.
      // Lift their colour from the binder without raising the mean.
      g=max(vec3(.002),g+(chipsRGB-stone)*.75*(1.-uWetA));
      g*=clamp(1.0+8.68*stone*aggregate*(1.0-polish*0.38),0.34,1.92);
      ` : ""}
      g *= mix(0.77, 1.21, fbm(wp * 0.02)) * mix(0.84, 1.16, fbm(wp * 0.3));
      g *= 1.0+(mixGrade-0.5)*0.064*(1.0-smoothstep(0.07,0.46,foot));
      // Gravel flecks and tar pores have opposite tails. Keep the fine
      // layer below Nyquist while the coarser grit survives a pan.
      float pore=1.0-smoothstep(0.14,0.39,coarseChip);
      float gritFade=1.0-smoothstep(0.027,0.115,foot);
      // Stone colour is independent of the angle of the sun. Sample
      // the finer mineral inclusions with the anisotropic footprint
      // of the pixel so that grazing views can still resolve the grit.
      // Aggregate fragments are visible along the narrow axis of a
      // grazing pixel when its footprint already spans several stones
      // in depth. Split light mineral edges from their lower-frequency
      // binder to avoid doubling the blotches in the albedo map.
      vec2 chips=wp/7.21+warp*0.08;
      vec3 broken=texture2D(surfaceAge,chips).rgb;
      vec3 local=texture2D(surfaceAge,chips,1.63).rgb;
      vec3 ridge=broken-local;
      // Dark pits and the broken faces of paler stones form a second,
      // coarser band of aggregate. Both follow the paving in perspective.
      // Use the filtered scan for the local mean so the surface does
      // not pick up a repeating pattern at the scale of the whole tile.
      float speckle=(broken.g-0.5)*0.051+ridge.g*2.11+ridge.r*1.36;
      ${paving ? `
      vec2 mineralUv=q/9.72+warp*.112;
      vec3 fracture=texture2D(surfaceAge,mineralUv).rgb
        -texture2D(surfaceAge,mineralUv,1.82).rgb;
      float clast=dot(fracture,vec3(1.06,-.69,1.49));
      // Light and dark inclusions in the aggregate. Let the sampler
      // integrate a footprint along the road, including at grazing angles.
      // Broader veins are already present in the base colour layer.
      vec2 gritUv=wp/2.15+warp*.128;
      // Keep the colour of each exposed stone in the paving scan.
      // Its luminance determines whether the face catches light. The
      // colour falls away into the surrounding tar on polished lines.
      vec3 chip=texture2D(map,gritUv).rgb-texture2D(map,gritUv,1.54).rgb;
      float face=dot(chip,vec3(.2126,.7152,.0722));
      float fragments=clamp(66.*face,-.66,.98)*grit;
      g=max(vec3(.002),g+(chip-face)*1.08*grit*(1.-uWetA));
      speckle=(speckle+clast*(.83-.32*polish+.25*age))*(.62*grit);
      speckle+=fragments*(1.33-.49*polish+.18*age)*(1.-.58*uWetA);
      speckle*=.73;
      ` : ""}
      float mineral=clamp(0.91+0.74*(mixGrade-0.5)+0.60*binder,0.62,1.24);
      g *= max(0.16, 1.0 + gritFade*((coarseChip-0.5)*0.152-0.110*pore+0.016)
               + mineral*(stoneVis*(fineChip-0.5)*0.49+speckle));
      // Warm stone chips sit in cooler binder. Keep the two colours
      // registered with the grain and larger changes in local paving.
      // The weak iron and olive tints vary independently of lightness.
      float veins=vn(q*5.81+warp)-0.5;
      float shale=vn(wp*1.61+warp)-0.5;
      float wornStone=(mixGrade-0.5)+0.73*binder+0.58*(broken.b-0.5);
      float iron=veins+0.71*(patina-other)+0.56*(local.r-0.5)+0.68*shale;
      vec3 mineralColour=vec3(0.077,-0.007,-0.089)*wornStone
        +vec3(0.054,-0.025,0.044)*iron+vec3(0.015,0.007,-0.012)*ridge.b;
      g *= 1.0+mineralColour*(1.0-0.58*uWetA)*${paving ? "0.38" : "0.28"};
      g *= 1.0 + 0.27*stoneGlint;
      float lat = 0.0, sTr = 0.0, rpatch = 0.0, seam = 0.0, edgeZ = 0.0;
      ${lanes ? `
      lat = vUvR.y * 20.0 - 10.0; sTr = vUvR.x * uTrackLen;
      float wander=vn(vec2(sTr*0.14,2.5))-0.5;
      float lf = (lat + 7.5 + 0.075*wander) / 3.75, ln = floor(lf), lh = h21(vec2(ln, 5.3));
      g *= 1.0 + (lh - 0.5) * 0.19;
      float jd = min(fract(lf), 1.0 - fract(lf)) * 3.75;                                          // metres to the nearest lengthways joint
      float seamWear = mix(0.32, 1.0, vn(vec2(sTr * 0.16, ln * 4.3)));
      float jointWidth=max(0.050,1.18*fwidth(lat));
      seam = (1.0-smoothstep(0.0,jointWidth,jd))*seamWear*(0.050/jointWidth);
      ${paving ? `
      seam *= 1.0 - 0.45 * polish;
      float lay=vn(vec2(sTr*0.012,lat*1.64+0.19*wander));
      float streak=vn(vec2(sTr*0.075,lat*6.41+0.32*wander));
      // Warm stone in a worn pass and cool polished binder in a wheel
      // path reflect different parts of the sky. Keep these patches
      // aligned with the paver, even around a hairpin.
      float fines=clamp(0.5+1.3*binder+0.66*(lay-0.5)+0.31*(age-polish),0.0,1.0);
      g*=mix(vec3(0.957,0.979,1.032),vec3(1.042,1.017,0.971),fines);
      g*=1.0+0.131*(lay-0.5)+0.082*(streak-0.5)*(1.0-smoothstep(0.04,0.26,fwidth(lat)));
      ` : `
      float sl = sTr / 43.0 + lh * 5.0, sn = floor(sl), sdj = min(fract(sl), 1.0 - fract(sl)) * 43.0;
      g *= 1.0 + (h21(vec2(sn, ln + 1.7)) - 0.5) * 0.05;
      seam = max(seam, (1.0 - smoothstep(0.0, max(0.02, fwidth(sTr) * 1.2), sdj)) * 0.55);`}
      float sec = floor(sTr / 70.0);                                                              // a repair patch in about one 70 m section in five
      if (h21(vec2(sec, 9.1)) > 0.8) {
        float pc = mix(-5.5, 5.5, h21(vec2(sec, 2.2))), pa = mix(0.7, 2.2, h21(vec2(sec, 4.4)));
        float ps = (sec + mix(0.25, 0.75, h21(vec2(sec, 6.6)))) * 70.0, pb = mix(2.0, 8.0, h21(vec2(sec, 8.8)));
        float pd = max(abs(lat - pc) - pa, abs(sTr - ps) - pb) + (vn(wp * 0.9) - 0.5) * 0.25;
        rpatch = 1.0 - smoothstep(-0.05, 0.05, pd);
        seam = max(seam, (1.0 - smoothstep(0.0, 0.07, abs(pd))) * 0.65);                           // sealed edge
      }
      g *= 1.0 - (0.27-0.11*binder)*rpatch;
      edgeZ = smoothstep(4.8, 7.2, abs(lat));                                                     // dust blown to the edges
      ${paving ? `
      float renewed=clamp(1.0-age+0.15*binder,0.0,1.0);
      g*=mix(0.56,1.52,age)*mix(vec3(.955,.987,1.025),vec3(1.045,1.016,.971),age);
      g*=1.0-0.042*renewed*polish;
      ` : `
      float rsl = (sTr + 6.0 * (vn(vec2(lat * 0.35, 3.0)) - 0.5)) / 160.0 + 0.37, rsn = floor(rsl), age = h21(vec2(rsn, 12.7));
      g *= mix(0.91, 1.09, age) * mix(vec3(0.97, 0.985, 1.02), vec3(1.03, 1.005, 0.97), age);
      seam = max(seam, (1.0 - smoothstep(0.0, max(0.03, fwidth(sTr) * 1.2), min(fract(rsl), 1.0 - fract(rsl)) * 160.0)) * 0.65);`}
      ` : `
      g *= mix(0.86, 1.09, fbm(wp * 0.07 + 21.0));                                                  // run-off: blotchy, rarely driven, never relaid
      g = mix(g, g * vec3(1.09, 1.04, 0.94), 0.45 * smoothstep(0.55, 0.75, fbm(wp * 0.18 + 5.0)));  // dried mud and dust from the verge`}
      g *= 1.0 - 0.41 * seam * (1.0 - smoothstep(0.062,0.36,foot));
      // Natural rubbered groove: multi-scale longitudinal tyre filaments
      // and soft feathering so the racing line never reads as a painted strip.
      float rr = rb.r * mix(0.84, 1.14, vn(wp * 2.4));
      ${lanes ? "rr *= mix(0.74, 1.20, vn(vec2(sTr * 0.045, lat * 2.4))) * mix(0.87, 1.13, vn(vec2(sTr * 0.38, lat * 7.5)));" : ""}
      // Resolve individual streaks only while a pixel is narrower than
      // a tyre. Use the recorded brake marks as the centre of each wash.
      float treadFade=1.0-smoothstep(0.027,0.24,fwidth(lat));
      float drag=vn(vec2(lat*17.0+mixGrade,sTr*0.74));
      float scuff=rb.g*(0.976+0.72*treadFade*(drag-0.5));
      float stain=rb.b*smoothstep(0.10,0.68,mixGrade+0.28*drag);
      g *= mix(vec3(1.0),vec3(0.62,0.59,0.56),stain*0.72);
      float bleed=1.0-smoothstep(0.0,0.21,abs(seam-0.52));
      g *= 1.0+0.032*bleed;
      // Distinguish the broad rubber wash from sharp lockups. Denser
      // deposits leave less aggregate visible at the centre of a track.
      ${paving ? `
      // Thin ropes of rubber run along a laid pass, especially on the
      // loaded line. Integrate the edges over the visible road footprint.
      float drift=vn(vec2(sTr*.053,lat*.27));
      vec2 laneUv=vec2(sTr*.135,lat*5.3+1.34*drift+.22*wander);
      float dragBand=vn(laneUv);
      float stripLight=vn(laneUv*vec2(.44,.52)+8.3);
      float patches=vn(vec2(sTr*.84,lat*2.64)+vec2(.36,.59)*mixGrade);
      float transfer=smoothstep(.49,.91,dragBand*.74+stripLight*.26);
      float streakEdge=smoothstep(.24,.97,rr+scuff+.21*transfer);
      float streakVis=.84*(1.-smoothstep(.045,.285,fwidth(lat)));
      rr*=1.+(.22+.16*streakEdge)*streakVis*(dragBand-.5);
      g*=1.+streakVis*((patches-.5)*.132+(stripLight-.5)*.126
        -(.073+.25*streakEdge)*transfer*(.91+.37*patches));
      g*=mix(vec3(1.),vec3(.969,.964,.992),smoothstep(.08,.9,rr+.41*streakEdge));
      ` : ""}
      float rubberDark = clamp(0.61*rr + (1.29-.55*rr)*scuff, 0.0, 0.84);
      g *= (1.0 - rubberDark) * mix(vec3(1.0), vec3(0.991, 0.980, 0.993), clamp(rubberDark * 2.1, 0.0, 1.0));
      float offLine = 1.0 - clamp(rb.r * 1.9 + rb.g * 1.1, 0.0, 1.0);
      float dustNoise = mix(0.45, 1.0, fbm(wp * 0.38 + 7.0));
      g = mix(g, g * vec3(1.12, 1.085, 1.03), (edgeZ * 0.85 + 0.11) * offLine * dustNoise);        // subtle off-line dust and grit
      ${paving ? `
      vec3 incidentSun=vec3(0.);
      #if NUM_DIR_LIGHTS > 0
        incidentSun=directionalLights[0].direction*mat3(viewMatrix);
      #endif
      float marb;
      g=looseChips(g,wp,offLine,dustNoise,incidentSun,marb);` : `
      float marb = smoothstep(0.82, 0.94, vn(wp * 36.0)) * smoothstep(0.42, 0.82, fbm(wp * 0.8)) * offLine * (0.22 + 0.78 * edgeZ);   // rubber crumbs
      g *= 1.0 - 0.76 * marb * (1.0 - smoothstep(0.018,0.072,foot));`}
      float ck = clamp(crackAt(wp, 7.0, 0.80) + 0.55 * crackAt(wp * 1.37 + 40.0, 3.1, 0.88), 0.0, 1.0) * (1.0 - smoothstep(0.014,0.06,foot));
      g *= 1.0 - 0.46 * ck;
      ${pitLength ? `
      // The pit path runs down the fast lane. Leave the garage side
      // clear for the box markings. Paint below the water and lighting
      // passes so the merge stays legible in wet reflections.
      float along=vMapUv.x, across=vMapUv.y;
      float endDist=min(along,uTrackLen-along);
      float lineFoot=clamp(0.5*fwidth(across),0.003,0.18);
      float hatch=abs(fract((endDist-across*1.25)/4.6)-0.5);
      float slopeAA=clamp(fwidth(hatch),0.006,0.1);
      float shoulder=smoothstep(2.48-lineFoot,2.48+lineFoot,across)
        *(1.0-smoothstep(5.66-lineFoot,5.66+lineFoot,across));
      float stripe=(1.0-smoothstep(0.058-slopeAA,0.058+slopeAA,hatch))*shoulder;
      float divider=abs(abs(across)-2.48);
      float paint=1.0-smoothstep(0.079-lineFoot,0.079+lineFoot,min(divider,abs(across-5.66)));
      float merge=smoothstep(12.0,25.0,endDist);
      float strip=1.0-smoothstep(0.13-lineFoot,0.13+lineFoot,abs(across+2.82));
      float chip=vn(vMapUv*vec2(9.0,23.0));
      float scoured=abs(abs(across+0.14*sin(0.081*along))-0.79);
      float pathWear=1.0-smoothstep(0.09,0.44,scoured);
      g*=1.0-0.26*pathWear*(0.48+0.88*chip)-0.13*shoulder;
      float ink=merge*(0.67+0.29*chip);
      g=mix(g,vec3(0.018,0.235,0.41),strip*ink);
      g=mix(g,vec3(0.7,0.69,0.64),ink*max(stripe,paint));
      ` : ""}
      // The physical waterline stays fixed in world space. Only the pixel
      // coverage broadens as the camera recedes or looks along the surface.
      ${lanes && field.traffic ? `
      float cells=ceil(uTrackLen/40.0), lastStart=(cells-1.0)*40.0;
      float cell=sTr<lastStart ? sTr/40.0 : cells-1.0+(sTr-lastStart)/(uTrackLen-lastStart);
      vec2 passage=texture2D(traffic,vec2(cell/cells,0.5+lat/15.0)).rg;
      g *= 1.0-0.20*passage.g;
      float localWet=uWetA*(1.0-passage.r);` : "float localWet=uWetA;"}
      float basin = localWet > ${POOL.start} ? roadBasin(wp) : 0.0;
      float head = basin - (${POOL.sill} - ${POOL.rise} * localWet);
      float aa = min(0.16, max(0.65 * fwidth(head), 0.08 * foot));
      float fill = smoothstep(${POOL.start}, ${POOL.full}, localWet);
      float puddle = fill * smoothstep(-aa, ${POOL.shore} + aa, head);
      float damp = fill * smoothstep(-0.095 - aa, 0.05 + aa, head);
      // Refraction takes derivatives of depth. Keep it independent of
      // screen-space filtering so the bed slope has no nested derivatives.
      float poolDepth = 0.035 * fill * smoothstep(0.0, ${POOL.deep}, head)
        * smoothstep(0.0, ${POOL.shore}, head);
      ${wet.albedo}`,
    rough: wet.rough+(paving ? `
      roughnessFactor-=.092*polish*(1.-poreWet)*(1.-localWet);
      roughnessFactor=clamp(roughnessFactor,.065,.98);
    ` : ""),
  });
  m.userData.tint = tint; m.userData.wetU = wetU; m.userData.envBase = 0.75;   // the weather code scales these each frame
  return m;
}
export function gravelMaterial(outer = 0, wet, seed=0, inner=0) {
  const { map, normal } = surfaceMaps("trap");
  const prints=outer ? trapPrints() : null;
  const material=groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.97, metalness: 0, envMapIntensity: 0.8 }), {
    normal, bed:!!outer, tile: outer ? 4.07 : GRAVEL_TILE*1.26, tile2: outer ? 1.225 : 1.63, bumpNear: outer ? 1.54 : 1.34, bumpFar: 0.0,
    ...(outer ? {
      defs: "uniform float gravelWet, quartz;"+trapGLSL,
      uniforms: { furrows:{value:prints.map}, gravelWet: wet, quartz:{value:rng(seed)()} },
      // The UVs are in six metre units along and across the run-off.
      // Drag marks follow the bend. Fade fine ridges before they alias.
      albedo: `
        float width = abs(vMapUv.y)*6.0;
        float verge = ${f1(outer)}-width;
        float rake = verge+.28*vn(wp*.15)+.048*vn(wp*1.24);
        float ridge = cos(rake*65.)*(1.-smoothstep(.017,.063,fwidth(rake)));
        float rut = abs(abs(fract(rake/3.3)-0.5)-0.27);
        float tracks = 1.0-smoothstep(0.023,0.065,rut);
        float patches = .24+.60*vn(wp*.21)+.22*vn(wp*1.23)+.1*vn(wp*5.1);
        float soaked = gravelWet*smoothstep(0.39,1.1,patches+0.23*tracks);
        // Quartz, sandstone and basalt have different reflected
        // colours. Keep the rock blend consistent across the circuit.
        // The underlying scan is already sand coloured. Neutralise its
        // red cast on siliceous, light grey beds without losing flecks.
        float silica=smoothstep(.035,.66,quartz);
        vec3 dryStone=mix(vec3(1.027,.667,.398),vec3(1.098,1.13,1.244),silica);
        dryStone*=mix(1.,.638,smoothstep(.61,1.,quartz));
        // Recover variance lost by combining two decorrelated sets of
        // stones. Centre on the mean albedo of the linearised scan.
        vec3 mineral=vec3(.299,.255,.189);
        float area=smoothstep(.002,.015,soilFoot);
        float hue=clamp((ga.g-gb.g)*1.8,-.52,.52);
        vec3 variation=(g-mineral)*mix(1.59,3.09,area);
        g=max(vec3(.006),mineral+variation/(1.+max(-variation-.106,vec3(0.))*3.8));
        g*=1.+hue*vec3(.47,.04,-.403);
        g*=dryStone*mix(1.,.47,soaked);
        float run=abs(rake-5.65-0.25*vn(vec2(vMapUv.x*0.21,4.2)));
        float rutDepth=1.0-smoothstep(0.072,0.27,abs(run-0.87));
        float disturbed=rutDepth*smoothstep(0.53,0.68,vn(vec2(vMapUv.x*0.32,6.2)));
        // A displaced stone exposes a different face. The shoulder
        // casts a short shadow into the tyre groove, with breaks where
        // stones have rolled back in.
        float stones=hue+clamp((ga.g+gb.g-.51)*1.04,-.37,.37);
        vec2 rutSlope;
        float furrow=compaction(wp,soilFoot,rutSlope);
        float mound=smoothstep(.0,.13,furrow)*(1.-smoothstep(.17,.5,furrow));
        float loosened=vn(wp*3.42+2.16);
        rutSlope*=1.92+stones;
        g*=1.-(.55-.36*stones-.25*loosened)*furrow+(.45+.56*stones)*mound;
        // Narrow worn strip of soil and aggregate at the mown edge.
        // Use the actual scanned stones to break the line at close range.
        float boundary=width-${f1(inner)};
        float fringe=boundary+.093*(vn(wp*1.84)-.64)+.071*stones+.044*(loosened-.5);
        float grit=(1.-smoothstep(.013,.080,soilFoot))*clamp((ga.g-gb.g)*.16,-.049,.048);
        float feather=min(.13,.6*fwidth(boundary))+.011;
        float cover=smoothstep(.058-feather,.107+feather,fringe);
        vec3 earth=vec3(.155,.113,.057)*(.91+.54*stones+.3*loosened);
        g=mix(earth*mix(1.,.43,gravelWet),g,cover);
        g*=.82+.18*smoothstep(.014,.32,fringe);
        g *= (.955+.038*ridge-.077*tracks-.24*disturbed)*(.66+.34*smoothstep(0.,1.4,verge));
        g *= (.68+.48*patches)*.78;
      `,
      rough: "roughnessFactor -= 0.41 * soaked;",
      post: `
        // All texture gradients must be evaluated before clipping
        // individual stones against the grass beneath them.
        if(fringe+grit<.043)discard;
        reflectedLight.directSpecular*=mix(.34,1.,soaked);
      `,
      bumpFar: 0.55,
    } : {
      albedo: "g *= mix(0.82, 1.1, fbm(wp * 0.15)) * mix(0.92, 1.06, fbm(wp * 1.7));",
    }),
  });
  if(prints) {
    material.userData.prints=prints;
    material.addEventListener("dispose",()=>prints.map.dispose());
  }
  return material;
}

// ---------------------------------------------------------- blade grass
// Real blades near the action, in the manner of cortiz2894/stylized-components' GrassField (MIT): every blade is a
// 3-segment tapered strip drawn as one opaque instanced batch with the wind done in the vertex shader (height-squared
// mask, so roots stay put), lit with a nearly-upward normal so a field of randomly rotated strips does not shimmer,
// shaded base-dark to tip-light, with sunlight transmitted through the tips when the camera looks into the sun and
// the shadow sampled once per blade. That demo covers one small meadow with a fixed 53k blades; a circuit is
// kilometres of ground, so here the blades live in rings following the action:
//   - blades have no CPU-side position: each keeps a fixed spot in a periodic lattice, and the vertex shader wraps it
//     to the lattice cell nearest the subject, keeping the blades anchored in world space
//   - a dense near ring and a coarse far ring crossfade by random thinning; blade size grows with distance so the
//     coverage the eye sees stays constant, and the ground texture (same colour function) takes over past ~45 m
//   - blades must stay off the road: the meshes that cover the grass (asphalt, runoff, gravel, pit lane) are
//     rendered top-down around the subject into a small mask that is blurred, and each blade shrinks towards it
const BLADE_VS_DEFS = `
attribute vec4 aInst;
uniform vec3 uCenter; uniform vec2 uCarDir; uniform float uTimeG;
uniform float uRingS; uniform vec2 uFadeIn; uniform vec2 uFadeOut; uniform vec2 uSize;
uniform sampler2D uMask; uniform vec3 uMaskC;
uniform vec2 uWindDir; uniform float uWind; uniform vec3 uMean; uniform vec2 uGain;
varying float vBH; varying vec3 vGcol; varying vec3 vBladeN; varying float vRnd;
#ifdef GRASS_TUFTS
  varying vec2 vTuft;
#endif
float hash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
`;
const BLADE_VERTEX = `
vec3 transformed = vec3(0.0, -500.0, 0.0);   // culled unless the checks below pass
vec3 bladeMid = vec3(0.0, -500.0, 0.0);
vBH = 0.0; vGcol = vec3(0.0); vBladeN = vec3(0.0, 1.0, 0.0); vRnd = 0.0;
#ifdef GRASS_TUFTS
  vTuft=vec2(0.0);
#endif
{
  float hE = hash11(aInst.z * 311.0 + aInst.w * 517.0);
  vec2 rel = aInst.xy - uCenter.xz; rel -= uRingS * floor(rel / uRingS + 0.5);
  float hd = length(rel);
  // Stagger the transition in world space and smoothly retract each tip.
  // A hard random threshold makes the lattice edge boil in tracking shots.
  float phase = 0.43*hE + 0.29*hash11(floor(aInst.x)*57.0+floor(aInst.y));
  float entering = (hd-uFadeIn.x)/(uFadeIn.y-uFadeIn.x);
  float leaving = (uFadeOut.y-hd)/(uFadeOut.y-uFadeOut.x);
  float keep = smoothstep(phase,phase+0.28,min(entering,leaving));
  vec2 bxz = uCenter.xz + rel;
  // When the lens is far away, the ring centre and camera are different.
  // Cull in camera space, with room for the tips to bend into the frame.
  // Test the same slope used by the tile bounds and the roots. A
  // telephoto shot up a bank may never include the zero-height plane.
  float grade = altitude(bxz);
  vec4 clip = projectionMatrix * viewMatrix * vec4(bxz.x, grade+0.2, bxz.y, 1.0);
  bool vis = keep > 0.001 && all(lessThan(abs(clip.xy), vec2(clip.w) + 0.7 * vec2(projectionMatrix[0][0], projectionMatrix[1][1])));
  if (vis) {
    vec2 muv = vec2((bxz.x - uMaskC.x) / uMaskC.z + 0.5, 0.5 - (bxz.y - uMaskC.y) / uMaskC.z);
    float cov = (muv.x < 0.0 || muv.x > 1.0 || muv.y < 0.0 || muv.y > 1.0) ? 1.0 : textureLod(uMask, muv, 0.0).r;
    float shrink = vergeHeight(cov);
    if (shrink > 0.04) {
      float hA = hash11(aInst.z * 971.0), hB = hash11(aInst.z * 971.0 + 17.3), hC = hash11(aInst.w * 733.0 + 3.7), hD = hash11(aInst.w * 733.0 + 41.1);
      float bw = mix(0.036, 0.062, hB) * uSize.x * keep, bh = mix(0.14, 0.34, hA) * uSize.y * shrink * (0.27+0.73*keep);
      #ifdef GRASS_CLUMPS
        float patchHeight = vn(bxz*1.27)*0.64+vn(bxz*5.67)*0.36;
        // Mown verges have short blades, scattered clumps and the
        // occasional uncut stalk. Taper the strip closest to the paint.
        float uncut=smoothstep(0.70,0.94,patchHeight)*smoothstep(0.43,0.94,hA);
        float mown=smoothstep(0.29,0.73,patchHeight+0.23*(hC-0.5));
        bh *= (0.49+0.67*mown+0.39*uncut)*(1.0-0.37*smoothstep(0.045,0.36,cov));
        bw *= 0.61+0.47*hD;
        #ifndef GRASS_TUFTS
          // A single ryegrass blade is considerably narrower than
          // the mixed clump used beyond the close ring.
          bw*=.74;
        #endif
      #endif
      float t = position.y, curve = mix(0.1, 0.5, hD), lean = (hC - 0.5) * 0.3, ang = hC * 43.7;
      #ifdef GRASS_CLUMPS
        // Short upright, bent and flattened growth coexist in each patch.
        lean += 0.72*(hE-0.5)+0.22*(1.0-mown);
        ang += 2.0*mown;
      #endif
      #ifdef GRASS_TUFTS
        // Small patches of Bermuda grass grow through coarser stalks.
        // Select one of eight clumps in world space, keeping enough of
        // the ground colour to merge into the mown surface at speed.
        vec2 cell=vec2(floor(4.0*hE),step(0.57,hB+0.32*(patchHeight-0.5)));
        vTuft=(cell+mix(vec2(0.025),vec2(0.975),position.xy+vec2(0.5,0.0)))*vec2(0.25,0.5);
        // The last ring has fewer instances. Limit each clump to
        // about 12 cm so it never reads as a single broad leaf.
        bw*=(2.02+.68*cell.y)*min(1.,.72/max(.001,uSize.x));
        bh*=.79+.173*cell.y;
      #endif
      float fwdOff = (curve * t * t + lean * t) * bh;   // blades arch over in the direction they face
      float ca = cos(ang), sa = sin(ang);
      vec3 lp = vec3(position.x * bw * (1.0 - 0.1 * t), t * bh * (1.0 - 0.3 * curve * t), fwdOff);
      vec3 off = vec3(ca * lp.x + sa * lp.z, lp.y, -sa * lp.x + ca * lp.z);
      // wind: travelling waves across the field, slow gusts modulating them, the tip moving most
      float ph = dot(bxz, uWindDir);
      float gust = 0.5 + 0.5 * sin(ph * 0.09 - uTimeG * 0.8);
      float wv = sin(ph * 0.8 + uTimeG * 2.2 + hA * 1.5) * 0.5 + sin(ph * 2.1 + uTimeG * 3.5) * 0.22;
      off.xz += uWindDir * (wv * (0.4 + 0.6 * gust) + 0.3 * gust) * uWind * bh * t * t;
      // Press tips below the followed car's floor between the axles.
      // Test the wind-bent position so nearby grass can still touch the tyres.
      if (hd < 2.4 && dot(uCarDir, uCarDir) > 0.5) {
        vec2 local = vec2(dot(rel + off.xz, uCarDir), dot(rel + off.xz, vec2(-uCarDir.y, uCarDir.x)));
        float outside = max(abs(local.x + 0.25) - 1.48, abs(local.y) - 0.95);
        off.y = mix(min(off.y, 0.06), off.y, smoothstep(0.0, 0.1, outside));
      }
      transformed = vec3(bxz.x, grade-0.03, bxz.y) + off;   // roots at the ground plane, visible from wheel height
      bladeMid = vec3(bxz.x, grade-0.03+0.5 * bh, bxz.y);
      vBH = t; vRnd = hA;
      vBladeN = normalize(vec3(sa, -(2.0 * curve * t + lean), ca));
      vGcol = grassMacroLite(uMean, bxz, distance(cameraPosition.xz,bxz)) * mix(uGain.x, uGain.y, smoothstep(6.0, 68.0, hd));
    }
  }
}
`;
const BLADE_FRAG_DEFS = `
varying float vBH; varying vec3 vGcol; varying vec3 vBladeN; varying float vRnd; uniform float uWet;
#ifdef GRASS_TUFTS
  varying vec2 vTuft;
  uniform sampler2D verge;
#endif
`;
function bladeShape(seg) {
  if(seg===0)return {
    pos:new THREE.Float32BufferAttribute([-0.5,0,0,0.5,0,0,-0.5,1,0,0.5,1,0],3),
    index:new THREE.Uint16BufferAttribute([0,1,2,2,1,3],1),
  };
  const pos = new Float32Array((seg * 2 + 1) * 3);
  for (let i = 0; i < seg; i++) { const t = i / seg, w = 0.5 * Math.pow(1 - t, 1.2); pos.set([-w, t, 0], i * 6); pos.set([w, t, 0], i * 6 + 3); }
  pos.set([0, 1, 0], seg * 6);
  const idx = [];
  for (let i = 0; i < seg - 1; i++) { const l = i * 2; idx.push(l, l + 2, l + 1, l + 1, l + 2, l + 3); }
  idx.push((seg - 1) * 2, seg * 2, (seg - 1) * 2 + 1);
  return { pos: new THREE.BufferAttribute(pos, 3), index: new THREE.BufferAttribute(new Uint16Array(idx), 1) };
}
// The vertex shader has to run for every vertex of every submitted instance just to find out it is off-screen, so the
// lattice is cut into TILES x TILES draws and update() submits only the tiles that can be seen.
function bladeTiles(shape, S, rho, density, seed, TILES) {
  const R = rng(seed), n = Math.ceil(Math.sqrt(rho * density) * S / TILES) * TILES, cell = S / n, per = n / TILES, out = [];
  for (let ty = 0; ty < TILES; ty++) for (let tx = 0; tx < TILES; tx++) {
    // Jitter beyond the cell edges so clumps straddle adjacent rows.
    // This remains deterministic as the lattice wraps past the camera.
    const a = new Float32Array(per * per * 4);
    for (let j = 0; j < per; j++) for (let i = 0; i < per; i++) {
      const k = (j * per + i) * 4;
      a[k] = (tx * per + i + 1.56*R() - 0.28) * cell;
      a[k + 1] = (ty * per + j + 1.56*R() - 0.28) * cell;
      a[k + 2] = R(); a[k + 3] = R();
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", shape.pos); g.setIndex(shape.index);
    g.setAttribute("aInst", new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = per * per;
    out.push({ g, cx: (tx + 0.5) * S / TILES, cz: (ty + 0.5) * S / TILES });
  }
  return out;
}
const GRASS_RINGS = [   // S: lattice period (>= 2 x outer radius). rho: blades/m2. w/h: blade size multipliers (coverage stays constant as the blades thin out)
  // Fine shoots between the larger blades in the foreground of onboard shots.
  { S: 12, rho: 420, seg: 2, w: 0.52, h: 0.78, fadeIn: [-2, -1], fadeOut: [3.5, 5.8], seed: 303 },
  { S: 40, rho: 132, seg: 3, w: 1.0, h: 1.0, fadeIn: [-2, -1], fadeOut: [7, 19.5], seed: 101 },
  { S: 96, rho: 22, seg: 2, w: 2.35, h: 1.25, fadeIn: [6, 18], fadeOut: [19, 47], seed: 202, tuft: true },
  // Single-triangle tufts carry the silhouette beyond the detailed blades.
  { S: 160, rho: 5, seg: 1, w: 4.3, h: 1.38, fadeIn: [15, 44], fadeOut: [36, 78], seed: 404, tuft: true },
];
const MASK_N = 1024, MASK_SIZE = 176;
// A cheap conservative test before submitting tens of thousands of blades.
// Rasterise just the asphalt strips once. A summed area table answers
// "is this ENTIRE tile paved?" with four reads. Edge pixels and mixed tiles
// still use the exact per-blade GPU cover mask.
function pavedArea(roads) {
  if (!roads?.length) return null;
  const bounds=new THREE.Box3();
  for (const road of roads) bounds.expandByObject(road);
  const {min,max}=bounds;
  const scale=Math.min(1,2048/Math.max(1,max.x-min.x,max.z-min.z));
  const w=Math.ceil((max.x-min.x)*scale), h=Math.ceil((max.z-min.z)*scale);
  if(!w || !h) return null;
  const canvas=document.createElement("canvas");
  canvas.width=w; canvas.height=h;
  const ctx=canvas.getContext("2d");
  ctx.setTransform(scale,0,0,scale,-min.x*scale,-min.z*scale);
  for(const road of roads) {
    // Walk the outside edges, skipping the intermediate camber samples.
    const p=road.geometry.attributes.position, step=road.geometry.userData.stripWidth || 2;
    ctx.beginPath();
    for(let i=0;i<p.count;i+=step) ctx.lineTo(p.getX(i),p.getZ(i));
    for(let i=p.count-1;i>=0;i-=step) ctx.lineTo(p.getX(i),p.getZ(i));
    ctx.closePath();
    ctx.fill("evenodd");
  }
  const data=ctx.getImageData(0,0,w,h).data, stride=w+1;
  const sum=new Uint32Array(stride*(h+1));
  for(let y=1;y<=h;y++) {
    let row=0;
    for(let x=1;x<=w;x++) {
      if(data[((y-1)*w+x)*4-1]!==255) row++;
      sum[y*stride+x]=sum[(y-1)*stride+x]+row;
    }
  }
  return (lo,hi)=>{
    const x0=Math.floor((lo.x-min.x)*scale), z0=Math.floor((lo.z-min.z)*scale);
    const x1=Math.ceil((hi.x-min.x)*scale), z1=Math.ceil((hi.z-min.z)*scale);
    return x0>=0 && z0>=0 && x1<=w && z1<=h &&
      sum[z1*stride+x1]-sum[z0*stride+x1]===sum[z1*stride+x0]-sum[z0*stride+x0];
  };
}

export function buildGrass({ scene, renderer, cover, roads, time, density = 1, ground, width = 1, height = 1, clumps = false }) {
  const U = {
    uCenter: { value:new THREE.Vector3() }, uCarDir: { value: new THREE.Vector2() }, uTimeG: time,
    uMask: {value:null}, uMaskC: {value:new THREE.Vector3()}, ...ground.userData.tfU,
    uWindDir: { value: new THREE.Vector2(0.8, 0.6) }, uWind: { value: 0.55 },
    uMean: { value: new THREE.Vector3(...ground.userData.mean) }, uGain: { value: new THREE.Vector2(1.46, 1.9) }, uWet: { value: 0 },
  };
  // --- cover mask: top-down render of everything that hides the grass, blurred so blades taper away from it
  const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false };
  const rtA = new THREE.WebGLRenderTarget(MASK_N, MASK_N, rtOpts), rtB = new THREE.WebGLRenderTarget(MASK_N, MASK_N, rtOpts);
  U.uMask.value = rtA.texture; U.uMaskC.value.set(1e9, 1e9, MASK_SIZE);
  const maskMat = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const maskScene = new THREE.Scene();
  for (const o of cover) {
    o.updateWorldMatrix(true, false);
    let m;
    if (o.isInstancedMesh) { m = new THREE.InstancedMesh(o.geometry, maskMat, o.count); m.instanceMatrix = o.instanceMatrix; }
    else m = new THREE.Mesh(o.geometry, maskMat);
    m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.matrixWorld.copy(o.matrixWorld); m.frustumCulled = false;
    maskScene.add(m);
  }
  const maskCam = new THREE.OrthographicCamera(-MASK_SIZE / 2, MASK_SIZE / 2, MASK_SIZE / 2, -MASK_SIZE / 2, 0.1, 60);
  maskCam.up.set(0, 0, -1);
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: null }, dir: { value: new THREE.Vector2() } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `uniform sampler2D tIn; uniform vec2 dir; varying vec2 vUv;
      void main() { float s = 0.0, w = 0.0; for (int i = -2; i <= 2; i++) { float k = 3.0 - abs(float(i)); s += k * texture2D(tIn, vUv + dir * float(i)).r; w += k; } gl_FragColor = vec4(vec3(s / w), 1.0); }`,
    depthTest: false, depthWrite: false,
  });
  const quad = new FullScreenQuad(blurMat), texel = MASK_SIZE / MASK_N, _cc = new THREE.Color();
  function renderMask(cx, cz) {
    const prev = { rt: renderer.getRenderTarget(), ac: renderer.autoClear, a: renderer.getClearAlpha() }; renderer.getClearColor(_cc);
    const c0 = _cc.clone();
    maskCam.position.set(cx, 30, cz); maskCam.lookAt(cx, 0, cz); maskCam.updateMatrixWorld();
    renderer.autoClear = true; renderer.setClearColor(0x000000, 1);
    renderer.setRenderTarget(rtA); renderer.render(maskScene, maskCam);
    blurMat.uniforms.tIn.value = rtA.texture; blurMat.uniforms.dir.value.set(1 / MASK_N, 0); renderer.setRenderTarget(rtB); quad.render(renderer);
    blurMat.uniforms.tIn.value = rtB.texture; blurMat.uniforms.dir.value.set(0, 1 / MASK_N); renderer.setRenderTarget(rtA); quad.render(renderer);
    renderer.setRenderTarget(prev.rt); renderer.autoClear = prev.ac; renderer.setClearColor(c0, prev.a);
    U.uMaskC.value.set(cx, cz, MASK_SIZE);
  }
  // --- the blades
  const group = new THREE.Group(); group.name = "grass"; group.userData.noAO = true;
  const paved=pavedArea(roads);
  const TILES=roads ? 8 : 4;
  if(clumps) {
    const texture=new THREE.TextureLoader().load(new URL("../../assets/surfaces/verges.webp",import.meta.url).href);
    texture.anisotropy=4;
    U.verge={value:texture};
  }
  let count = 0; const tiles = [];
  for (const r of GRASS_RINGS) {
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.82, metalness: 0, envMapIntensity: 0.9 });
    if (clumps) mat.defines.GRASS_CLUMPS = 1;
    const tuft=clumps && r.tuft;
    if(tuft)mat.defines.GRASS_TUFTS=1;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, { uRingS: { value: r.S }, uFadeIn: { value: new THREE.Vector2(...r.fadeIn) }, uFadeOut: { value: new THREE.Vector2(...r.fadeOut) }, uSize: { value: new THREE.Vector2(r.w * width, r.h * height) } });
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\n" + reliefGLSL + BLADE_VS_DEFS + GLSL_NOISE + GRASS_MACRO)
        .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3(0.0, 1.0, 0.0);")
        .replace("#include <begin_vertex>", BLADE_VERTEX)
        .replace("#include <worldpos_vertex>", `#include <worldpos_vertex>
          #if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
            worldPosition = vec4(bladeMid, 1.0);   // one shadow lookup per blade: it is in the shadow or it is not, so blades never straddle a shadow edge
          #endif`);
      sh.fragmentShader = sh.fragmentShader
        .replace("#include <common>", "#include <common>\n" + BLADE_FRAG_DEFS)
        .replace("#include <color_fragment>", `#include <color_fragment>
          { float tt = smoothstep(0.0, 1.0, vBH);
            #ifdef GRASS_CLUMPS
              vec3 c=vGcol*mix(vec3(.918,.921,.844),vec3(1.123,1.116,1.02),tt)*(0.882+0.27*vRnd);
            #else
              vec3 c=vGcol*mix(vec3(0.6,0.66,0.52),vec3(1.06,1.08,0.9),tt)*(0.86+0.28*vRnd);
            #endif
            #ifdef GRASS_TUFTS
              vec4 leaf=texture2D(verge,vTuft);
              if(leaf.a<0.34)discard;
              // Coverage mips carry dark, transparent neighbours. Let them
              // affect the silhouette without turning the whole clump black.
              float relief=smoothstep(0.24,0.73,leaf.a);
              vec3 tip=clamp(leaf.rgb*vec3(3.16,2.89,4.21),0.62,1.53);
              c*=mix(vec3(1.055,1.054,0.925),tip,0.18*relief);
            #endif
            diffuseColor.rgb = c * (1.0 - 0.25 * uWet); }`)
        // an almost-upward normal for every blade: lighting depends on where a blade stands, not how it happens to be turned
        .replace("#include <normal_fragment_begin>", `float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 normal = normalize((viewMatrix * vec4(normalize(vec3(0.0, 1.0, 0.0) + ${clumps?"0.26":"0.35"} * vBladeN * faceDirection), 0.0)).xyz); vec3 nonPerturbedNormal = normal;`)
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
          reflectedLight.directSpecular *= 0.2; reflectedLight.indirectSpecular *= 0.6;   // thin rough blades have no mirror sheen, which otherwise glares when looking into the sun
          reflectedLight.indirectDiffuse *= mix(${clumps?"0.773":"0.45"}, 1.0, smoothstep(0.0, 0.7, vBH));
          #if NUM_DIR_LIGHTS > 0
          { vec3 Vv = normalize(vViewPosition); float tr = pow(clamp(-dot(Vv, directionalLights[0].direction), 0.0, 1.0), 3.0);
            float sh = 1.0;
            #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
              sh = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
            #endif
            #ifdef PITWALL_WORK_LINE
              tr*=sunTransmission(receiverPoint);
            #endif
            reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * tr * 0.2 * smoothstep(0.2, 1.0, vBH) * sh * vec3(0.78, 1.0, 0.42); }
          #endif`);
    };
    const rho=tuft ? Math.min(18,r.rho) : r.rho;
    for (const t of bladeTiles(bladeShape(tuft ? 0 : r.seg), r.S, rho, density, r.seed, TILES)) {
      const mesh = new THREE.Mesh(t.g, mat);
      mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.userData.noAO = true;
      mesh.userData.tile = { ring: r, cx: t.cx, cz: t.cz, half: r.S / TILES / 2 };
      tiles.push(mesh); group.add(mesh); count += t.g.instanceCount;
    }
  }
  scene.add(group);
  const mc = { x: 1e9, z: 1e9 }, _pv = new THREE.Matrix4(), _fr = new THREE.Frustum(), _box = new THREE.Box3(), _lo = new THREE.Vector3(), _hi = new THREE.Vector3();
  let shown = 0;
  function update(camera, focus, heading) {
    const cp = focus || camera.position;
    if (heading == null) U.uCarDir.value.set(0, 0);
    else U.uCarDir.value.set(Math.cos(heading), -Math.sin(heading));
    if (Math.hypot(cp.x - mc.x, cp.z - mc.z) > 8) { mc.x = Math.round(cp.x / texel) * texel; mc.z = Math.round(cp.z / texel) * texel; renderMask(mc.x, mc.z); }
    U.uCenter.value.copy(cp);
    // submit only the tiles that can be seen: inside the ring's distance range and the view frustum. A tile can sit across the
    // lattice seam (its blades then wrap to both sides of the ring), so both copies are tried.
    camera.updateMatrixWorld(); _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _fr.setFromProjectionMatrix(_pv);
    shown = 0;
    for (const m of tiles) {
      const { ring: r, cx, cz, half } = m.userData.tile, S = r.S;
      let rx = cx - cp.x; rx -= S * Math.floor(rx / S + 0.5);
      let rz = cz - cp.z; rz -= S * Math.floor(rz / S + 0.5);
      const xs = Math.abs(rx) > S / 2 - half - 1 ? [rx, rx - Math.sign(rx) * S] : [rx], zs = Math.abs(rz) > S / 2 - half - 1 ? [rz, rz - Math.sign(rz) * S] : [rz];
      let vis = false;
      for (const x of xs) { for (const z of zs) {
        const dx = Math.max(Math.abs(x) - half, 0), dz = Math.max(Math.abs(z) - half, 0);
        if (Math.hypot(dx, dz) > r.fadeOut[1] || Math.hypot(Math.abs(x) + half, Math.abs(z) + half) < r.fadeIn[0]) continue;
        // Altitude varies by at most .030 along X and .063 along Z
        // per metre. Bound the tile at its own grade in each wrap.
        // Include uncut stalks reaching 1.55 times the base height.
        const tx=cp.x+x, tz=cp.z+z, pad=half+.5;
        const y=altitude(tx,tz), rise=.094*pad;
        _lo.set(tx-pad,y-rise-.15,tz-pad);
        _hi.set(tx+pad,y+rise+.34*r.h*height*1.56+.1,tz+pad);
        if (_fr.intersectsBox(_box.set(_lo, _hi)) && !paved?.(_lo,_hi)) { vis = true; break; }
      } if (vis) break; }
      m.visible = vis; if (vis) shown += m.geometry.instanceCount;
    }
  }
  function dispose() {
    U.verge?.value.dispose();
    rtA.dispose(); rtB.dispose(); blurMat.dispose(); maskMat.dispose(); quad.dispose();
    for (const mesh of maskScene.children) if (mesh.isInstancedMesh) mesh.dispose();
    ground.userData.tfU.uTF.value?.dispose();
  }
  return { group, update, dispose, count, get shown() { return shown; }, U, rings: GRASS_RINGS, renderMask, readMask: () => { const b = new Uint8Array(MASK_N * MASK_N * 4); renderer.readRenderTargetPixels(rtA, 0, 0, MASK_N, MASK_N, b); return b; } };
}

// ---------------------------------------------------------- camera motion blur
// Reprojects every pixel's world position through the previous frame's view-projection and blurs along the screen-space
// difference, so a tracking shot streaks the verge and the barrier. The camera's own pan would also smear the car it is
// following (which is sharp in a real panned photograph), so a screen-space ellipse around the followed car is exempt.
// Hyper combines lens focus with the shutter samples and reads the scene depth directly.
export function makeMotionBlur(lens = false, motion) {
  return new ShaderPass({
    defines: motion ? { LENS: 1, MAX_EXPOSURE_TAPS: motion.maxTaps } : lens ? { LENS: 1 } : {},
    uniforms: {
      aperture: { value: new THREE.Vector2() },
      offsets:{value:new THREE.Vector4()},
      tripod: { value: false },
      tDiffuse: { value: null }, tDepth: { value: null },
      invVP: { value: new THREE.Matrix4() }, prevVP: { value: new THREE.Matrix4() },
      cameraNear: { value: 0.1 }, cameraFar: { value: 9000 }, strength: { value: 0.7 }, maxLen: { value: 0.045 }, jitter: { value: 0 },
      carUv: { value: new THREE.Vector2(0.5, 0.5) }, carR: { value: new THREE.Vector2(0.1, 0.1) }, carDepth: { value: 40 }, hasCar: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `
      ${motion?.glsl || ""}
      uniform sampler2D tDiffuse, tDepth; uniform mat4 invVP, prevVP; uniform float cameraNear, cameraFar, strength, maxLen, jitter, carDepth, hasCar;
      uniform vec2 carUv, carR, aperture; varying vec2 vUv;
      uniform vec4 offsets;
      uniform bool tripod;
      ${motion?.shutter || ""}
      float unpackDepth(vec4 v){ const vec4 bitSh = vec4(1.0/16777216.0, 1.0/65536.0, 1.0/256.0, 1.0); return dot(v, bitSh); }
      float linearDepth(float z){ float ndc = z * 2.0 - 1.0; return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - ndc * (cameraFar - cameraNear)); }
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + jitter) * 43758.5453); }
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        ${motion ? "bool car = c.a < 0.0; c.a = 1.0;" : ""}
        #ifdef LENS
          float z = texture2D(tDepth, vUv-offsets.xy).r;
          float depth = linearDepth(z);
          // Use the physical focus plane across the car, too. On a long
          // lens the far end of a three-quarter view can drift out of focus.
          float error = abs(depth - carDepth) / max(depth, 0.1);
          vec2 disk = aperture * min(error, 0.012 / max(0.00001, aperture.y));
        #else
          float z = min(unpackDepth(texture2D(tDepth, vUv)), 0.99999);
        #endif
        vec4 world = invVP * vec4((vUv-offsets.xy) * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); world /= world.w;
        vec4 pc = prevVP * ${motion ? "priorSurface(world, car)" : "world"}; vec2 prevUv = (pc.xy / pc.w) * 0.5 + 0.5;
        vec2 v = (vUv - prevUv - offsets.zw) * strength;
        #ifdef MAX_EXPOSURE_TAPS
          if (!car) v += openingPan;
        #endif
        ${motion ? "" : `if (hasCar > 0.5) {   // the followed car (and the wheels' arches around it) stays sharp
          float inside = 1.0 - smoothstep(0.85, 1.3, length((vUv - carUv) / carR));
          float zm = 1.0 - smoothstep(3.0, 9.0, abs(linearDepth(z) - carDepth));
          v *= 1.0 - inside * zm;
        }`}
        float len = length(v);
        #ifdef MAX_EXPOSURE_TAPS
          vec2 origin = refractTrack(depth, world.xyz);
          if (any(notEqual(origin, vUv))) {
            // Never refract unshadowed scenery over a floor or tyre.
            float coverage;
            vec4 ray=lensTap(origin,car,!car,depth,coverage);
            if(coverage>=.02)c.rgb=ray.rgb;
          }
          float shade=groundTransmission(world.xyz,car);
          if(len<0.0003 && disk.y<0.00045){gl_FragColor=vec4(shadowSurface(c.rgb,shade),1.0);return;}
        #endif
        #ifdef LENS
          if (len < 0.0003 && disk.y < 0.00045) { gl_FragColor = c; return; }
        #else
          if (len < 0.0003) { gl_FragColor = c; return; }
        #endif
        if (len > maxLen) v *= maxLen / len;
        #ifdef MAX_EXPOSURE_TAPS
        gl_FragColor = vec4(shadowSurface(expose(origin, c.rgb, car, depth, v, disk),shade),1.0);
        #else
        vec3 acc = c.rgb; float wsum = 1.0;
        float j = h(vUv * 1731.0) - 0.5;
        for (int i = 1; i <= 10; i++) {
          float t = (float(i) + j) / 10.0 - 0.5;
          vec2 uv = vUv + v * t;
          #ifdef LENS
            // Golden-angle disk samples. Reject nearer objects across a depth
            // edge to keep the car's silhouette from bleeding into the background.
            float angle = float(i) * 2.39996;
            uv += disk * sqrt(float(i) * 0.1) * vec2(cos(angle), sin(angle));
          #endif
          vec4 tap = texture2D(tDiffuse,uv);
          #ifdef LENS
            float sampleZ = linearDepth(texture2D(tDepth, uv).r);
            if (sampleZ < depth * 0.92 - 0.5) continue;
          #endif
          acc += tap.rgb; wsum += 1.0;
        }
        gl_FragColor = vec4(acc / wsum, c.a);
        #endif
      }`,
  });
}
