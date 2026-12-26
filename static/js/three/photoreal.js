// Shared circuit materials, foliage, grass and depth-aware shutter.
import { surfaceMaps, weathering } from "./surfaces.js";
import { POOL } from "./waves.js";
import { drainage, puddleField, puddleGLSL } from "./puddles.js";
import { grassShoots, meadowPlants } from "./grass-shoots.js";
import { layeredTrees } from "./canopy.js";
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
    sh.uniforms.time = time; sh.uniforms.trans = { value: trans };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nuniform float time; attribute float aExp; varying float vExp;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vExp = aExp;
        float sw = sin(time * 1.6 + (instanceMatrix[3].x + instanceMatrix[3].z) * 0.045 + position.y * 5.0 + position.x * 7.0);
        transformed.x += sw * 0.012 * (position.y + 0.2); transformed.z += sw * 0.009 * (position.y + 0.2);`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vExp; uniform float trans;")
      // volume shading: the crown's smooth bent normals must not be flipped on back-facing cards
      .replace("#include <normal_fragment_begin>", "float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;")
      // translucency: sunlight leaking through leaves towards a camera that looks into the sun
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
        { vec3 Vv = normalize(vViewPosition); float tr = pow(clamp(-dot(Vv, directionalLights[0].direction), 0.0, 1.0), 2.5);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * tr * trans * smoothstep(0.35, 0.9, vExp) * vec3(1.0, 1.0, 0.45); }
        #endif`);
  };
  return m;
}

// Builds every tree on the track's surroundings. Returns { update(camPos) }: near chunks use the dense crowns, far
// chunks the sparse ones (a handful of big cards that look the same at that distance).
export function buildTrees({ crowns, groves = [], scene, elevation, span, cx, cy, W, clearOf, rnd, count, time, mobile, density = 1, treeModels }) {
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
  const specimens=crowns && models ? layeredTrees(time) : null, species=rng(211);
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
          crowns?.push(x,y,Math.max(2.6,width*(kind ? 0.28 : 0.47)),height+ps.y);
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
        const dry = R() < 0.07;
        if (kind) col.setRGB(0.8 + R() * 0.3, 0.9 + R() * 0.25, 0.85 + R() * 0.25);
        else if (dry) col.setRGB(1.5 + R() * 0.3, 1.1 + R() * 0.2, 0.55);
        else col.setRGB(0.85 + R() * 0.45, 0.95 + R() * 0.3, 0.7 + R() * 0.3);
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
          const ground=elevation?.(x,y) || 0;
          m4.compose(ps.set(x+undergrowth()*7-3.5,ground-h*0.24,-y+undergrowth()*7-3.5),q,sc.set(spread,h,spread*0.78));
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
const GLSL_NOISE = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }`;
const f1 = (v) => v.toFixed(3);
function hashStr(str) { let h = 5381; for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
function groundShader(mat, { tex, normal, tile, bumpNear, bumpFar, albedo, rubber = null, rough = "", uniforms = null, defs = "", bumpScale = "1.0", post = "", tile2 = 3.7 }) {
  // The generated normal is a shader uniform, so the circuit's material
  // texture sweep cannot see it. Each ground surface owns its own normal.
  mat.addEventListener("dispose",()=>normal.dispose());
  // three reuses one compiled program for every material whose onBeforeCompile *text* is the same, and the text of this
  // arrow function never changes (only the values it interpolates do). Without a key of its own, grass, asphalt and gravel
  // all ran whichever of them was compiled first. Materials with identical code still share, because the key is the code.
  const key = "ground:" + hashStr([tile, tile2, bumpNear, bumpFar, bumpScale, !!rubber, albedo, rough, post, defs].join("\u0001"));
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.nrmTex = { value: normal };
    if (uniforms) Object.assign(sh.uniforms, uniforms);
    if (rubber) sh.uniforms.rubber = { value: rubber };
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vWP;" + (rubber ? "\nattribute vec2 uvR; varying vec2 vUvR;" : ""))
      .replace("#include <fog_vertex>", "#include <fog_vertex>\nvWP = (modelMatrix * vec4(transformed, 1.0)).xyz;" + (rubber ? "\nvUvR = uvR;" : ""));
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
        vec3 measured=texture2D(nrmTex,fineUv).rgb;
        float microRoughness=(measured.b-0.50196)*0.24;
        vec4 rb = ${rubber ? "texture2D(rubber, vUvR)" : "vec4(0.0)"};
        ${albedo}
        diffuseColor.rgb *= g;`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor+=microRoughness;\n" + rough)
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n" + post)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        { // The height and colour maps must sample exactly the same stones.
          vec2 nm = (measured.rg*2.0-1.0);
          float kb = mix(${f1(bumpNear)}, ${f1(bumpFar)}, smoothstep(5.0, 40.0, dcam)) * ${bumpScale};
          vec3 nW = normalize(vec3(nm.x * kb, 1.0, nm.y * kb));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz); }`);
  };
  return mat;
}
// the ground's colour variation as one function of world position, so the blades (vertex shader) and the ground
// texture under and beyond them (fragment shader) are always the same colour
const GRASS_MACRO = `
uniform sampler2D uTF; uniform vec4 uTFbox; uniform float uTFedge;
uniform vec2 uMeadow;
// Half coverage is the paved edge. Keep full-height blades until the
// last few centimetres of grass so the raised road doesn't hide them.
float vergeHeight(float cover) { return 1.0 - smoothstep(0.34, 0.53, cover); }
// The ground near a real circuit is not one lawn. Cars running wide wear the first couple of metres past the run-off
// to dry, thin grass, and the verges are mowed in passes alongside the track, the mower going one way on one stripe
// and back on the next. Each stripe's grass is bent along the pass, so it shows its sheen looking one way along the
// track and its shaded side looking the other: a stripe swaps between light and dark as the camera turns around.
// uTF (trackField) holds the distance to the centre line and the track's direction, both in world xz.
vec3 grassTrack(vec2 wp) {
  vec2 tuv = (wp - uTFbox.xy) / uTFbox.zw;
  vec4 tf = (tuv.x < 0.0 || tuv.x > 1.0 || tuv.y < 0.0 || tuv.y > 1.0) ? vec4(999.0, 1.0, 0.0, 0.0) : textureLod(uTF, tuv, 0.0);
  vec2 v = normalize(wp - cameraPosition.xz + vec2(1e-4));
  // Mow just the verge. The field beyond the barriers grows unevenly.
  float nearT = 1.0 - smoothstep(uTFedge+1.8, uTFedge+16.0, tf.x);
  float band = sin(tf.x*1.04+0.24*vn(wp*0.085));
  float look = dot(v, tf.yz) * smoothstep(0.0,0.48,abs(band))*sign(band)*nearT;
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
// Sample the same stand of grass for ground colour, blade growth and
// seed heads. Long moisture bands break into smaller, irregular tussocks.
vec3 growthAt(vec2 wp, float wear) {
  vec2 p = wp + uMeadow;
  float roots = vn(p*0.23);
  float clump = vn(p*1.27+roots)*0.56 + vn(p*5.67)*0.44;
  float sod = vn(p*0.052+0.31*roots)+0.19*(roots-0.5)+0.09*(0.5-clump);
  float dry = smoothstep(0.36,0.97,sod);
  float soil = smoothstep(0.78,1.03,0.62*sod+0.35*(1.0-clump)+0.39*wear);
  return vec3(clump,dry,soil);
}
vec3 grassField(vec3 g, vec3 tk, vec2 wp, vec3 growth) {
  float meadow = smoothstep(0.38, 0.71, vn(wp * 0.014) + 0.18 * (vn(wp * 0.091) - 0.5));
  g *= mix(vec3(1.0), mix(vec3(0.72, 0.87, 0.92), vec3(1.38, 1.06, 0.78), meadow), 1.0 - tk.z);
  #ifdef GRASS_CLUMPS
    // Alternating tractor passes continue away from the clipped verge.
    // Break the cut up at the margins of less maintained patches.
    vec2 acre = mat2(0.8,0.6,-0.6,0.8)*(wp+uMeadow);
    float swath = sin(0.74*acre.x + 0.64*vn(acre*0.08));
    float stripe = smoothstep(0.0,0.51,abs(swath))*sign(swath);
    float mowing = mix(stripe*(1.0-growth.y),tk.x,tk.z);
    g*=mix(vec3(0.67,0.85,0.84),vec3(1.32,1.02,0.77),growth.y);
    g*=0.83+0.33*growth.x+0.09*mowing;
    g*=mix(vec3(1.0),vec3(1.29,0.81,0.72),tk.y);
    return mix(g,vec3(1.02,0.57,0.96)*g,growth.z);
  #else
    return grassWorn(g, tk.y, wp);
  #endif
}
float tussocks(vec2 wp, float dcam) {
  #ifdef GRASS_CLUMPS
    float nd=1.0-smoothstep(11.0,86.0,dcam);
    return 1.0+nd*((vn(wp*8.0+3.0)-0.5)*0.231+(vn(wp*2.6+7.0)-0.5)*0.25);
  #else
    float nd=1.0-smoothstep(25.0,140.0,dcam);
    return 1.0+nd*((vn(wp*26.0)-0.5)*0.46+(vn(wp*8.0+3.0)-0.5)*0.5+(vn(wp*2.6+7.0)-0.5)*0.4);
  #endif
}
vec3 grassMacro(vec2 wp, float dcam, out vec3 growth) {
  vec3 g = vec3(1.0);
  float m1 = fbm(wp * 0.006), m2 = fbm(wp * 0.04 + 5.0), m3 = fbm(wp * 0.45 + 9.0);
  g *= mix(0.78, 1.2, m1) * mix(0.88, 1.12, m2) * mix(0.93, 1.07, m3);
  // tufts and clumps at 4 / 12 / 35 cm: what the eye reads as "grass" between 5 and 60 m, where the blade texture itself has mipped away
  g *= tussocks(wp,dcam);
  g = mix(g, g * vec3(1.25, 1.1, 0.6), 0.5 * smoothstep(0.5, 0.78, fbm(wp * 0.0027 + 3.0)));          // sun-dried patches
  vec3 tk = grassTrack(wp);
  g *= 1.0 + 0.045 * tk.x * (1.0 - smoothstep(350.0, 900.0, dcam));   // mowing stripes
  growth = growthAt(wp,tk.y);
  return grassField(g, tk, wp, growth);
}
float fbm2(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 2; i++) { s += a * vn(p); p = p * 2.03 + 17.1; a *= 0.5; } return s * 1.25; }
vec3 grassMacroLite(vec2 wp, float dcam, vec3 tk, vec3 growth) {
  vec3 g = vec3(1.0);
  g *= mix(0.78, 1.2, fbm2(wp * 0.006)) * mix(0.88, 1.12, fbm2(wp * 0.04 + 5.0));
  g *= tussocks(wp,dcam);
  g = mix(g, g * vec3(1.25, 1.1, 0.6), 0.5 * smoothstep(0.5, 0.78, fbm2(wp * 0.0027 + 3.0)));
  g *= 1.0 + 0.045 * tk.x;
  return grassField(g, tk, wp, growth);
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
export function grassMaterial(night = false, seed = 11) {
  const { map, normal, mean } = surfaceMaps("sod");
  const tfU = trackUniforms(), random = rng(seed);
  tfU.uMeadow = { value:new THREE.Vector2(random()*1200,random()*1200) };
  const m = groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.94, metalness: 0, envMapIntensity: 0.9 }), {
    normal, tile: GRASS_TILE, tile2: night ? 1.78 : 3.7, bumpNear: night ? 0.77 : 1.1, bumpFar: 0.0,
    uniforms: tfU, defs: GRASS_MACRO,
    albedo: `
      vec3 growth;
      g *= grassMacro(wp, dcam, growth);
      // Self-shadowing belongs to the turf, never a dark disc moving
      // with the subject. Track the same clumps as the blade shader.
      vec2 viewDir = (wp-cameraPosition.xz) / max(0.01,dcam);
      float tufts = growth.x;
      float wisps = vn((wp+viewDir*(tufts-0.5)*0.22)*9.6);
      float detail = 1.0-smoothstep(0.045,0.34,length(fwidth(wp)));
      #ifdef GRASS_CLUMPS
        // Grazing rays see the shaded thatch between stems. Resolve the
        // sloping tips as a broken highlight once individual leaves recede.
        float grazing=1.0-abs(vWP.y-cameraPosition.y)/max(dcam,0.01);
        float shade=vn((wp+viewDir*0.046)*9.6);
        float stubble=vn(wp*vec2(31.0,24.0)+3.1*wisps);
        float hollows=smoothstep(0.06,0.88,0.42*tufts+0.58*wisps);
        g *= 0.98 + detail*(0.32*(hollows-0.5)+0.27*(wisps-shade)
                            +0.32*(stubble-0.5)-0.08*grazing);
        g *= mix(0.78,1.0,smoothstep(0.002,0.018,length(fwidth(wp))));
        measured.rg += detail*0.17*vec2(wisps-shade,stubble-0.5);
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
export function asphaltMaterial(rubberTex, { tint = 1.0, trackLen = 0, reflection, field = trackUniforms() } = {}) {
  const { map, normal } = surfaceMaps(trackLen ? "circuit" : "lane");
  const wetU = { value: 0 }, lanes = !!rubberTex && trackLen > 0;   // the track proper knows where it is along and across itself; the runoff strips do not
  const paving=lanes && rubberTex.isDataTexture;
  const m = groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.9, metalness: 0, envMapIntensity: 0.75, color: new THREE.Color(tint, tint, tint) }), {
    normal, tile: ASPHALT_TILE, bumpNear: 0.9, bumpFar: 0.0, rubber: rubberTex,
    bumpScale: "(1.0-0.78*puddle)*aggregate", tile2: 1.37,
   
    post: "reflectedLight.indirectSpecular *= mix(0.45, 1.0, puddle);" + (reflection?.post || ""),
    uniforms: { uTF: field.uTF, uTFbox: field.uTFbox, surfaceAge:weathering(), uWetA: wetU, uTrackLen: { value: trackLen }, ...reflection?.uniforms },
    defs: ASPHALT_DEFS + puddleGLSL + (reflection?.defs || ""),
    albedo: `
      // Mottling between the size of individual stones and whole paving
      // passes remains readable under a short shutter at racing speed.
      float mixGrade = vn(wp*2.75+vn(wp*0.81));
      // Register larger stains and polished areas to world coordinates,
      // independent of camera, stream time, and longitudinal track UVs.
      float patina=texture2D(surfaceAge,wp/30.0+warp).r;
      float other=texture2D(surfaceAge,q/47.3+warp*0.73).r;
      float binder=mix(patina,other,smoothstep(0.29,0.76,vn(wp*0.058)))-0.5;
      ${paving ? `
      // Fresh binder hides the chips. Traffic polishes the wheel tracks
      // while the edges retain more pale aggregate and an open texture.
      float age=rb.a;
      float polish=clamp(1.18*rb.r+0.81*rb.g,0.0,1.0);
      float aggregate=clamp(0.71+0.47*age-0.46*polish+0.21*(mixGrade-0.5),0.25,1.13);
      ` : "float aggregate = 0.92;"}
      // Keep the scan's millimetre chips. A second, lower frequency band
      // represents clusters of exposed stone in the binder. These are
      // still visible when a grazing pixel spans dozens of tiny facets.
      vec3 baseStone = textureLod(map,vec2(0.5),11.0).rgb;
      // The pit lane scan has half the resolution of the main road.
      vec2 patchUv = wp/${trackLen ? "9.8" : "4.9"} + warp*0.31;
      float meanGreen = max(0.001,baseStone.g);
      float pockets = clamp(texture2D(map,patchUv).g/meanGreen-1.0,-0.52,0.68);
      float resolved = 1.0-smoothstep(0.004,0.046,length(fwidth(wp)));
      float grit = aggregate*(1.0-0.65*uWetA);
      float chip = clamp(g.g/meanGreen-1.0,-0.5,0.8);
      g = mix(baseStone,g,aggregate);
      g *= 1.0+grit*(0.37*chip+(0.54-0.40*resolved)*pockets);
      g *= 1.0+0.48*binder;

      // Both orientations contribute the same stones to colour, slope
      // and gloss. A broader relief breaks up the skylight on rolled
      // sections. Water fills the low spots and softens the relief.
      vec3 facets = texture2D(nrmTex,coarseUv).rgb;
      vec2 slope = mix(measured.rg-0.5,(facets.rg-0.5)*grainRotation,blendStone);
      vec2 bed = texture2D(nrmTex,patchUv).rg-0.5;
      measured.rg = 0.5 + slope*(1.0+1.13*grit) + bed*0.68*grit;
      float roughDelta = mix(measured.b,facets.b,blendStone)-0.50196;
      microRoughness = grit*clamp(1.85*roughDelta-0.12*chip-0.09*pockets,-0.095,0.095);
      g *= mix(0.84, 1.12, fbm(wp * 0.02)) * mix(0.92, 1.08, fbm(wp * 0.3));
      g *= 1.0+(mixGrade-0.5)*0.26*(1.0-smoothstep(0.08,0.48,length(fwidth(wp))));
      float lat = 0.0, sTr = 0.0, rpatch = 0.0, seam = 0.0, edgeZ = 0.0;
      ${lanes ? `
      lat = vUvR.y * 20.0 - 10.0; sTr = vUvR.x * uTrackLen;
      float wander=vn(vec2(sTr*0.14,2.5))-0.5;
      float lf = (lat + 7.5 + 0.055*wander) / 3.75, ln = floor(lf), lh = h21(vec2(ln, 5.3));
      g *= 1.0 + (lh - 0.5) * 0.07;
      float jd = min(fract(lf), 1.0 - fract(lf)) * 3.75;                                          // metres to the nearest lengthways joint
      seam = 1.0 - smoothstep(0.0, max(0.02, fwidth(lat) * 1.2), jd);
      ${paving ? `
      float lay=vn(vec2(sTr*0.012,lat*1.64+0.19*wander));
      float streak=vn(vec2(sTr*0.075,lat*6.41+0.32*wander));
      g*=1.0+0.105*(lay-0.5)+0.071*(streak-0.5)*(1.0-smoothstep(0.04,0.26,fwidth(lat)));
      ` : `
      float sl = sTr / 43.0 + lh * 5.0, sn = floor(sl), sdj = min(fract(sl), 1.0 - fract(sl)) * 43.0;
      g *= 1.0 + (h21(vec2(sn, ln + 1.7)) - 0.5) * 0.08;
      seam = max(seam, (1.0 - smoothstep(0.0, max(0.02, fwidth(sTr) * 1.2), sdj)) * 0.7);`}
      float sec = floor(sTr / 70.0);                                                              // a repair patch in about one 70 m section in five
      if (h21(vec2(sec, 9.1)) > 0.8) {
        float pc = mix(-5.5, 5.5, h21(vec2(sec, 2.2))), pa = mix(0.7, 2.2, h21(vec2(sec, 4.4)));
        float ps = (sec + mix(0.25, 0.75, h21(vec2(sec, 6.6)))) * 70.0, pb = mix(2.0, 8.0, h21(vec2(sec, 8.8)));
        float pd = max(abs(lat - pc) - pa, abs(sTr - ps) - pb) + (vn(wp * 0.9) - 0.5) * 0.25;
        rpatch = 1.0 - smoothstep(-0.05, 0.05, pd);
        seam = max(seam, (1.0 - smoothstep(0.0, 0.07, abs(pd))) * 0.85);                           // sealed edge
      }
      g *= 1.0 - (0.31-0.12*binder)*rpatch;
      edgeZ = smoothstep(5.2, 7.2, abs(lat));                                                     // dust blown to the edges
      ${paving ? `
      float renewed=clamp(1.0-age+0.18*binder,0.0,1.0);
      g*=mix(0.72,1.23,age)*mix(vec3(0.928,0.961,1.06),vec3(1.078,1.009,0.937),age);
      g*=1.0-0.093*renewed*polish;
      ` : `
      float rsl = (sTr + 6.0 * (vn(vec2(lat * 0.35, 3.0)) - 0.5)) / 160.0 + 0.37, rsn = floor(rsl), age = h21(vec2(rsn, 12.7));
      g *= mix(0.86, 1.13, age) * mix(vec3(0.96, 0.98, 1.04), vec3(1.04, 1.0, 0.94), age);
      seam = max(seam, (1.0 - smoothstep(0.0, max(0.03, fwidth(sTr) * 1.2), min(fract(rsl), 1.0 - fract(rsl)) * 160.0)) * 0.9);`}
      ` : `
      g *= mix(0.84, 1.1, fbm(wp * 0.07 + 21.0));                                                  // run-off: blotchy, rarely driven, never relaid
      g = mix(g, g * vec3(1.1, 1.04, 0.92), 0.5 * smoothstep(0.55, 0.75, fbm(wp * 0.18 + 5.0)));  // dried mud and dust from the verge`}
      g *= 1.0 - 0.31 * seam * (1.0 - smoothstep(0.032,0.21,length(fwidth(wp))));
      float rr = rb.r * mix(0.82, 1.12, vn(wp * 2.6));                                            // the telemetry racing line, never a clean stripe
      ${lanes ? "rr *= mix(0.62, 1.3, vn(vec2(sTr * 0.06, lat * 3.2))) * mix(0.85, 1.15, vn(vec2(sTr * 0.5, lat * 9.0)));   // laid down by tyres: streaks along the direction of travel" : ""}
      // Resolve individual streaks only while a pixel is narrower than
      // a tyre. Use the recorded brake marks as the centre of each wash.
      float treadFade=1.0-smoothstep(0.027,0.24,fwidth(lat));
      float drag=vn(vec2(lat*17.0+mixGrade,sTr*0.74));
      float scuff=rb.g*(0.62+0.55*treadFade*(drag-0.5));
      float stain=rb.b*smoothstep(0.08,0.63,mixGrade+0.3*drag);
      g *= mix(vec3(1.0),vec3(0.37,0.34,0.32),stain);
      float bleed=1.0-smoothstep(0.0,0.21,abs(seam-0.52));
      g *= 1.0+0.06*bleed-0.081*scuff;
      g *= max(0.16,1.0-0.62*rr-scuff);
      float offLine = 1.0 - clamp(rb.r * 2.0 + rb.g, 0.0, 1.0);
      g = mix(g, g * vec3(1.2, 1.14, 1.05), edgeZ * offLine * mix(0.5, 1.0, fbm(wp * 0.4 + 7.0)));   // dust and grit, warmer than the stone
      float marb = smoothstep(0.80, 0.93, vn(wp * 38.0)) * smoothstep(0.4, 0.8, fbm(wp * 0.8)) * offLine * (0.25 + 0.75 * edgeZ);   // rubber crumbs
      g *= 1.0 - 0.67 * marb * (1.0 - smoothstep(8.0, 23.0, dcam));
      float ck = clamp(crackAt(wp, 7.0, 0.78) + 0.6 * crackAt(wp * 1.37 + 40.0, 3.1, 0.86), 0.0, 1.0) * (1.0 - smoothstep(10.0, 30.0, dcam));
      g *= 1.0 - 0.6 * ck;
      // The physical waterline stays fixed in world space. Only the pixel
      // coverage broadens as the camera recedes or looks along the surface.
      float basin = uWetA > ${POOL.start} ? roadBasin(wp) : 0.0;
      float head = basin - (${POOL.sill} - ${POOL.rise} * uWetA);
      float aa = min(0.16, max(0.65 * fwidth(head), 0.08 * length(fwidth(wp))));
      float fill = smoothstep(${POOL.start}, ${POOL.full}, uWetA);
      float puddle = fill * smoothstep(-aa, ${POOL.shore} + aa, head);
      float damp = fill * smoothstep(-0.095 - aa, 0.05 + aa, head);
      // Refraction takes derivatives of depth. Keep it independent of
      // screen-space filtering so the bed slope has no nested derivatives.
      float poolDepth = 0.035 * fill * smoothstep(0.0, ${POOL.deep}, head)
        * smoothstep(0.0, ${POOL.shore}, head);
      g *= 1.0 - 0.20 * damp + 0.055 * puddle;`,
    rough: `roughnessFactor+=0.21*binder;
      roughnessFactor *= (1.0 - 0.29 * rb.r - 0.16 * scuff - 0.31 * stain) * mix(0.9, 1.08, fbm(wp * 0.6));
      roughnessFactor *= (1.0 - 0.16 * rpatch + 0.1 * marb) * mix(1.0, 0.78, damp) * mix(1.0, 0.36, puddle);
      ${paving ? "roughnessFactor*=mix(0.742,1.075,age)*(1.0-0.152*polish-0.159*seam+0.11*(lay-0.5));" : ""}`,
  });
  m.userData.tint = tint; m.userData.wetU = wetU; m.userData.envBase = 0.75;   // the weather code scales these each frame
  return m;
}
export function gravelMaterial(outer = 0, wet) {
  const { map, normal } = surfaceMaps("trap");
  return groundShader(new THREE.MeshStandardMaterial({ map, roughness: 0.97, metalness: 0, envMapIntensity: 0.8 }), {
    normal, tile: GRAVEL_TILE*1.26, tile2: 1.63, bumpNear: 1.34, bumpFar: 0.0,
    ...(outer ? {
      defs: "uniform float gravelWet;", uniforms: { gravelWet: wet },
      // The UVs are in six metre units along and across the run-off.
      // Drag marks follow the bend. Fade fine ridges before they alias.
      albedo: `
        float width = abs(vMapUv.y)*6.0;
        float verge = ${f1(outer)}-width;
        float rake = verge+0.21*vn(wp*0.17)+0.025*vn(wp*1.5);
        float ridge = cos(rake*47.0)*(1.0-smoothstep(0.018,0.1,fwidth(rake)));
        float rut = abs(abs(fract(rake/3.3)-0.5)-0.27);
        float tracks = 1.0-smoothstep(0.023,0.065,rut);
        float patches = vn(wp*0.21)+0.19*vn(wp*1.23)+0.21*vn(wp*6.0);
        float soaked = gravelWet*smoothstep(0.39,1.1,patches+0.23*tracks);
        g *= mix(vec3(0.87,0.84,0.83),vec3(0.39,0.34,0.32),soaked);
        float run=abs(rake-5.65-0.25*vn(vec2(vMapUv.x*0.21,4.2)));
        float rutDepth=1.0-smoothstep(0.072,0.27,abs(run-0.87));
        float disturbed=rutDepth*smoothstep(0.53,0.68,vn(vec2(vMapUv.x*0.32,6.2)));
        float stones=vn(wp*19.0+vec2(rake,0.0))-0.5;
        g *= (0.91+0.071*ridge-0.15*tracks-0.28*disturbed)*(0.51+0.49*smoothstep(0.0,1.8,verge));
        g *= 1.0+stones*0.47*(1.0-smoothstep(0.026,0.16,length(fwidth(wp))));
        g *= 0.78+0.29*patches;
      `,
      rough: "roughnessFactor -= 0.41 * soaked;",
      bumpFar: 0.55,
    } : {
      albedo: "g *= mix(0.82, 1.1, fbm(wp * 0.15)) * mix(0.92, 1.06, fbm(wp * 1.7));",
    }),
  });
}

// ---------------------------------------------------------- blade grass
// Curved leaves and meadow plants near the lens, then tapered strips and
// tufts around the subject, in the manner of cortiz2894/stylized-components'
// GrassField (MIT). The wind runs in the vertex shader (height-squared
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
#ifdef GRASS_SHOOTS
  attribute vec3 leaf;
  varying float vFold;
#endif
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
#ifdef GRASS_SHOOTS
  vFold = 0.0;
#endif
vBH = 0.0; vGcol = vec3(0.0); vBladeN = vec3(0.0, 1.0, 0.0); vRnd = 0.0;
#ifdef GRASS_TUFTS
  vTuft=vec2(0.0);
#endif
{
  float hE = hash11(aInst.z * 311.0 + aInst.w * 517.0);
  vec2 anchor = uCenter.xz;
  #ifdef GRASS_SHOOTS
    anchor = cameraPosition.xz;
  #endif
  vec2 rel = aInst.xy - anchor; rel -= uRingS * floor(rel / uRingS + 0.5);
  float hd = length(rel);
  #ifdef GRASS_SHOOTS
    hd = length(vec3(rel,cameraPosition.y));
  #endif
  // Stagger the transition in world space and smoothly retract each tip.
  // A hard random threshold makes the lattice edge boil in tracking shots.
  float phase = 0.43*hE + 0.29*hash11(floor(aInst.x)*57.0+floor(aInst.y));
  float entering = (hd-uFadeIn.x)/(uFadeIn.y-uFadeIn.x);
  float leaving = (uFadeOut.y-hd)/(uFadeOut.y-uFadeOut.x);
  float keep = smoothstep(phase,phase+0.28,min(entering,leaving));
  vec2 bxz = anchor + rel;
  // When the lens is far away, the ring centre and camera are different.
  // Cull in camera space, with room for the tips to bend into the frame.
  vec4 clip = projectionMatrix * viewMatrix * vec4(bxz.x, 0.2, bxz.y, 1.0);
  bool vis = keep > 0.001 && all(lessThan(abs(clip.xy), vec2(clip.w) + 0.7 * vec2(projectionMatrix[0][0], projectionMatrix[1][1])));
  if (vis) {
    vec2 muv = vec2((bxz.x - uMaskC.x) / uMaskC.z + 0.5, 0.5 - (bxz.y - uMaskC.y) / uMaskC.z);
    vec2 cover = textureLod(uMask, muv, 0.0).rg;
    float cov = max(cover.r,step(0.5,max(abs(muv.x-0.5),abs(muv.y-0.5))));
    float pressed = smoothstep(0.06,0.57,cover.g);
    float shrink = vergeHeight(cov);
    if (shrink > 0.04) {
      float hA = hash11(aInst.z * 971.0), hB = hash11(aInst.z * 971.0 + 17.3), hC = hash11(aInst.w * 733.0 + 3.7), hD = hash11(aInst.w * 733.0 + 41.1);
      vec3 tk = grassTrack(bxz);
      vec3 growth = growthAt(bxz,tk.y);
      float bw = mix(0.036, 0.062, hB) * uSize.x * keep, bh = mix(0.14, 0.34, hA) * uSize.y * shrink * (0.27+0.73*keep);
      #ifdef GRASS_CLUMPS
        float patchHeight = growth.x;
        float lush = smoothstep(0.26,0.78,patchHeight+0.18*(hC-0.5));
        float wild = (1.0-tk.z)*(1.0-smoothstep(0.01,0.26,cov));
        float stalk = smoothstep(0.93,0.998,hA)*wild*lush;
        // Short at the paint, knee-high in the occasional uncut clump.
        bh *= (0.78+0.66*lush+wild*(1.28+2.48*lush)+1.76*stalk)
            * (1.0-0.94*growth.z)*(1.0-0.42*tk.y)*(1.0-0.41*smoothstep(0.045,0.36,cov));
        bw *= (0.68+0.6*hD+0.29*wild)*(1.0-0.78*growth.z);
      #endif
      float t = position.y, curve = mix(0.1, 0.5, hD), lean = (hC - 0.5) * 0.3, ang = hC * 43.7;
      #ifdef GRASS_CLUMPS
        // Upright seed stems rise above arched and splayed leaves.
        curve *= 1.0+0.52*wild-0.92*stalk;
        lean += 0.72*(hE-0.5)+0.22*(1.0-lush);
        ang += 2.0*lush;
        #ifndef GRASS_TUFTS
          bw *= 1.0+stalk*(5.0*smoothstep(0.48,0.70,t)-0.55);
        #endif
      #endif
      #ifdef GRASS_TUFTS
        // Small patches of Bermuda grass grow through coarser stalks.
        // The fine tufts occupy the bottom row of the atlas. The other
        // row has opaque leaf cards that read as solid wedges up close.
        vec2 cell=vec2(floor(4.0*hE),0.0);
        vTuft=(cell+mix(vec2(0.025),vec2(0.975),position.xy+vec2(0.5,0.0)))*vec2(0.25,0.5);
        bw*=5.1+0.94*hB;
        bh*=0.96+0.21*hE;
      #endif
      bh *= 1.0-0.9*pressed;
      #ifdef GRASS_SHOOTS
        t = leaf.x;
        // Orient a whole plant, keeping its leaves rooted as it bends.
        float yaw = 6.283185*hC;
        mat2 spin = mat2(cos(yaw),sin(yaw),-sin(yaw),cos(yaw));
        // Fine, blue-green fescue grows upright in clumps among the
        // wider, arching blades. Use world position for colony boundaries.
        float colony = vn((bxz+uMeadow)*0.79);
        float fine = smoothstep(0.49,0.77,colony+0.19*(hD-0.5));
        float rise = (bh+0.033*shrink*keep*(1.0-pressed)*(1.0-growth.z))*5.85;
        float spread = (0.89+0.48*hD)*(0.87+0.13*wild)*shrink*keep;
        float part = leaf.z;
        if(part<1.0) {
          spread *= 1.0-0.47*fine;
          rise *= 1.0+0.21*fine;
        } else {
          // Shared gates within each plant keep stems and petals connected.
          float habitat = 0.55*colony+0.45*growth.x;
          float sprout = part<2.0 ? smoothstep(0.32,0.55,habitat-0.24*growth.y+0.18*hC)
                       : part<4.0 ? smoothstep(0.4,0.72,1.0-colony+0.25*hB)
                       : smoothstep(0.63,0.72,habitat+0.26*(hE-0.5));
          sprout *= smoothstep(0.04,0.58,wild)*keep*shrink*(1.0-pressed)*(1.0-growth.z);
          spread = (0.82+0.34*hD)*sprout;
          rise = (0.54+0.61*wild)*(0.83+0.32*hA)*sprout;
          bh = rise*0.19;
        }
        vec2 base = spin*position.xz*spread;
        vec3 off = vec3(base.x,position.y*rise,base.y);
        off.xz += uWindDir*(hE-0.38)*off.y*0.37;
        vFold = leaf.y;
        vec2 face = spin*normal.xz;
        vBladeN = normalize(vec3(face.x*rise,normal.y*spread+0.00001,face.y*rise));
      #else
        float fwdOff = (curve * t * t + lean * t) * bh;
        float ca = cos(ang), sa = sin(ang);
        vec3 lp = vec3(position.x * bw * (1.0 - 0.1 * t), t * bh * (1.0 - 0.3 * curve * t), fwdOff);
        vec3 off = vec3(ca * lp.x + sa * lp.z, lp.y, -sa * lp.x + ca * lp.z);
        vBladeN = normalize(vec3(sa, -(2.0 * curve * t + lean), ca));
        // Hand off the ground immediately under the lens to curved leaves.
        #ifdef GRASS_CLUMPS
          off *= mix(0.47,1.0,smoothstep(1.2,3.9,distance(cameraPosition,vec3(bxz.x,0.0,bxz.y))));
        #endif
      #endif
      // wind: travelling waves across the field, slow gusts modulating them, the tip moving most
      float ph = dot(bxz, uWindDir);
      float gust = smoothstep(-0.7,0.9,sin(ph*0.31-uTimeG*1.53+2.5*growth.y));
      float wv = sin(ph * 0.8 - uTimeG * 2.2 + hA * 0.54) * 0.5 + sin(ph * 2.1 - uTimeG * 3.5) * 0.22;
      float flex = bh*t*t;
      #ifdef GRASS_SHOOTS
        // A stem has straight sides. Apply a single shear to it and its
        // florets to keep every husk attached through a gust.
        if (part>=1.0) flex = 0.56*off.y;
      #endif
      off.xz += uWindDir * (wv * (0.4 + 0.6 * gust) + 0.3 * gust) * uWind * flex;
      // Press tips below the followed car's floor between the axles.
      // Test the wind-bent position so nearby grass can still touch the tyres.
      rel = bxz - uCenter.xz;
      if (dot(rel,rel) < 5.76 && dot(uCarDir, uCarDir) > 0.5) {
        vec2 local = vec2(dot(rel + off.xz, uCarDir), dot(rel + off.xz, vec2(-uCarDir.y, uCarDir.x)));
        float outside = max(abs(local.x + 0.25) - 1.48, abs(local.y) - 0.95);
        off.y = mix(min(off.y, 0.06), off.y, smoothstep(0.0, 0.1, outside));
      }
      transformed = vec3(bxz.x, -0.03, bxz.y) + off;   // roots at the ground plane, visible from wheel height
      bladeMid = vec3(bxz.x, 0.5 * bh, bxz.y);
      vBH = t; vRnd = hA;
      #ifdef GRASS_SHOOTS
        // Individual leaves already supply the high frequencies.
        vec3 turf = grassField(vec3(1.0),tk,bxz,growth);
      #else
        vec3 turf = grassMacroLite(bxz,distance(cameraPosition.xz,bxz),tk,growth);
      #endif
      vGcol = (1.0-0.38*pressed)*uMean*turf*mix(uGain.x,uGain.y,smoothstep(6.0,68.0,hd));
      #ifdef GRASS_CLUMPS
        vGcol *= mix(vec3(1.0),vec3(1.68,1.18,0.87),growth.y*hD);
        #ifdef GRASS_SHOOTS
          float age = fract(leaf.z+hB);
          float straw = smoothstep(0.94,1.02,age+0.105*growth.y);
          vGcol *= mix(vec3(0.82,0.94,0.87),vec3(1.27,1.18,0.86),age);
          vGcol = mix(vGcol,vec3(0.26,0.198,0.069)*(0.55+0.37*hD),straw);
          vRnd=age;
          if(part<1.0) vGcol*=mix(vec3(1.0),vec3(0.71,0.92,1.5),fine);
          else if(part<2.0) vGcol=vec3(0.049,0.136,0.027)*(0.8+0.43*hB);
          else if(part==3.0) vGcol=mix(vec3(0.125,0.146,0.035),vec3(0.32,0.21,0.075),hC);
          else if(part==5.0) vGcol=colony>0.77 ? vec3(0.75,0.42,0.025) : vec3(0.67,0.64,0.52);
          else if(part==6.0) vGcol=vec3(0.53,0.23,0.007);
        #elif !defined(GRASS_TUFTS)
          vGcol = mix(vGcol,vec3(0.31,0.24,0.071),stalk*smoothstep(0.56,0.83,t));
        #endif
      #endif
    }
  }
}
`;
const BLADE_FRAG_DEFS = `
#ifdef GRASS_SHOOTS
  varying float vFold;
#endif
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
    if(shape.leaf) {
      g.setAttribute("leaf",shape.leaf);
      g.setAttribute("normal",shape.normal);
    }
    g.setAttribute("aInst", new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = per * per;
    out.push({ g, cx: (tx + 0.5) * S / TILES, cz: (ty + 0.5) * S / TILES });
  }
  return out;
}
const GRASS_RINGS = [   // S: lattice period (>= 2 x outer radius). rho: blades/m2. w/h: blade size multipliers (coverage stays constant as the blades thin out)
  { S: 8, rho: 154, w: 1, h: 1, fadeIn: [-2, -1], fadeOut: [2.35, 3.95], seed: 519, shoots: grassShoots },
  { S: 19, rho: 3.3, w: 1, h: 1, fadeIn: [-2, -1], fadeOut: [5.5, 9.4], seed: 855, shoots: meadowPlants },
  // Dense fine-leaf clusters beneath the individually bending stalks.
  { S: 24, rho: 131, seg: 2, w: 2.42, h: 1.15, fadeIn: [-2, -1], fadeOut: [7.5, 11.9], seed: 303, tuft: true },
  { S: 40, rho: 132, seg: 3, w: 1.0, h: 1.0, fadeIn: [-2, -1], fadeOut: [7, 19.5], seed: 101 },
  { S: 96, rho: 16, seg: 2, w: 2.35, h: 1.25, fadeIn: [6, 18], fadeOut: [19, 47], seed: 202, tuft: true },
  // Single-triangle tufts carry the silhouette beyond the detailed blades.
  { S: 160, rho: 5, seg: 1, w: 4.3, h: 1.38, fadeIn: [15, 44], fadeOut: [36, 78], seed: 404 },
];
const MASK_N = 1024, MASK_SIZE = 176;
// A cheap conservative test before submitting tens of thousands of blades.
// Rasterise just the asphalt strips once. A summed area table answers
// "is this ENTIRE tile paved?" with four reads. Edge pixels and mixed tiles
// still use the exact per-blade GPU cover mask.
function pavedArea(roads,runoffEdges) {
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
    // strip() and the pit road both store consecutive left/right pairs.
    const p=road.geometry.attributes.position;
    ctx.beginPath();
    for(let i=0;i<p.count;i+=2) ctx.lineTo(p.getX(i),p.getZ(i));
    for(let i=p.count-1;i>=0;i-=2) ctx.lineTo(p.getX(i),p.getZ(i));
    ctx.closePath();
    ctx.fill("evenodd");
  }
  // Both runoff bands also suppress grass. Fill their combined outline
  // so a tile spanning an asphalt/gravel seam can be skipped as a whole.
  if(runoffEdges) {
    ctx.beginPath();
    for(const edge of runoffEdges) {
      ctx.moveTo(edge[0][0],-edge[0][1]);
      for(const [x,y] of edge) ctx.lineTo(x,-y);
      ctx.closePath();
    }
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

export function buildGrass({ scene, renderer, cover, roads, runoffEdges, time, density = 1, ground, width = 1, height = 1, clumps = false, seed = 11 }) {
  const U = {
    uCenter: { value:new THREE.Vector3() }, uCarDir: { value: new THREE.Vector2() }, uTimeG: time,
    uMask: {value:null}, uMaskC: {value:new THREE.Vector3()}, ...ground.userData.tfU,
    uWindDir: { value: new THREE.Vector2(0.8, 0.6) }, uWind: { value: 0.55 },
    uMean: { value: new THREE.Vector3(...ground.userData.mean) }, uGain: { value: new THREE.Vector2(1.46, 1.9) }, uWet: { value: 0 },
  };
  U.uWindDir.value.rotateAround(new THREE.Vector2(),rng(seed+607)()*Math.PI*2);
  // --- cover mask: top-down render of everything that hides the grass, blurred so blades taper away from it
  const rtOpts = { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false };
  const rtA = new THREE.WebGLRenderTarget(MASK_N, MASK_N, rtOpts), rtB = new THREE.WebGLRenderTarget(MASK_N, MASK_N, rtOpts);
  U.uMask.value = rtA.texture; U.uMaskC.value.set(1e9, 1e9, MASK_SIZE);
  const maskMat = new THREE.MeshBasicMaterial({ color: 0xff0000, side: THREE.DoubleSide, fog: false, toneMapped: false });
  const maskScene = new THREE.Scene();
  for (const o of cover) {
    o.updateWorldMatrix(true, false);
    let m;
    if (o.isInstancedMesh) { m = new THREE.InstancedMesh(o.geometry, maskMat, o.count); m.instanceMatrix = o.instanceMatrix; }
    else m = new THREE.Mesh(o.geometry, maskMat);
    m.matrixAutoUpdate = false; m.matrix.copy(o.matrixWorld); m.matrixWorld.copy(o.matrixWorld); m.frustumCulled = false;
    maskScene.add(m);
  }
  // Reuse the mask's green channel for a bounded history of rear tyre
  // paths. Additive stamps never erase red cover, even over a paved apron.
  const tracks = new THREE.InstancedMesh(new THREE.PlaneGeometry(1,0.38).rotateX(-Math.PI/2),
    new THREE.MeshBasicMaterial({ color:0x00ff00, transparent:true, blending:THREE.AdditiveBlending,
      depthTest:false, depthWrite:false, toneMapped:false }),512);
  tracks.frustumCulled = false;
  tracks.count = 0;
  maskScene.add(tracks);
  const mc = { x: 1e9, z: 1e9 }, stamp = new THREE.Matrix4(), size = new THREE.Vector3();
  let cursor = 0, dirty = false, lastMask = 0;
  function flatten(x,y,angle,length) {
    stamp.makeRotationY(angle).scale(size.set(length+0.05,1,1)).setPosition(x,0,-y);
    if (Math.hypot(x-mc.x,y+mc.z)<MASK_SIZE/2) dirty = true;
    tracks.setMatrixAt(cursor,stamp);
    cursor = (cursor+1)%tracks.instanceMatrix.count;
    tracks.count = Math.min(tracks.count+1,tracks.instanceMatrix.count);
    tracks.instanceMatrix.needsUpdate = true;
  }
  const maskCam = new THREE.OrthographicCamera(-MASK_SIZE / 2, MASK_SIZE / 2, MASK_SIZE / 2, -MASK_SIZE / 2, 0.1, 60);
  maskCam.up.set(0, 0, -1);
  const blurMat = new THREE.ShaderMaterial({
    uniforms: { tIn: { value: null }, dir: { value: new THREE.Vector2() } },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: `uniform sampler2D tIn; uniform vec2 dir; varying vec2 vUv;
      void main() { vec2 s = vec2(0.0);
        for (int i = -2; i <= 2; i++) s += (3.0-abs(float(i)))*texture2D(tIn,vUv+dir*float(i)).rg;
        gl_FragColor = vec4(s/9.0,0.0,1.0); }`,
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
  const paved=pavedArea(roads,runoffEdges);
  const TILES=roads ? 8 : 4;
  if(clumps) {
    const texture=new THREE.TextureLoader().load(new URL("../../assets/surfaces/verges.webp",import.meta.url).href);
    texture.anisotropy=4;
    U.verge={value:texture};
  }
  let count = 0; const tiles = [];
  for (const r of GRASS_RINGS) {
    if(r.shoots && !clumps) continue;
    const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, roughness: 0.82, metalness: 0, envMapIntensity: 0.9 });
    if (clumps) mat.defines.GRASS_CLUMPS = 1;
    const tuft=clumps && r.tuft;
    if(tuft)mat.defines.GRASS_TUFTS=1;
    if(r.shoots)mat.defines.GRASS_SHOOTS=1;
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, U, { uRingS: { value: r.S }, uFadeIn: { value: new THREE.Vector2(...r.fadeIn) }, uFadeOut: { value: new THREE.Vector2(...r.fadeOut) }, uSize: { value: new THREE.Vector2(r.w * width, r.h * height) } });
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\n" + BLADE_VS_DEFS + GLSL_NOISE + GRASS_MACRO)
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
              vec3 c=vGcol*mix(vec3(0.58,0.65,0.5),vec3(1.21,1.24,0.98),tt)*(0.92+0.165*vRnd);
            #else
              vec3 c=vGcol*mix(vec3(0.6,0.66,0.52),vec3(1.06,1.08,0.9),tt)*(0.86+0.28*vRnd);
            #endif
            #ifdef GRASS_TUFTS
              vec4 leaf=texture2D(verge,vTuft);
              if(leaf.a<0.19)discard;
              // Coverage mips carry dark, transparent neighbours. Let them
              // affect the silhouette without turning the whole clump black.
              float relief=smoothstep(0.24,0.73,leaf.a);
              vec3 tip=clamp(leaf.rgb*vec3(3.16,2.89,4.21),0.62,1.53);
              c*=mix(vec3(1.055,1.054,0.925),tip,0.24*relief);
            #endif
            #ifdef GRASS_SHOOTS
              // The ribs catch the sky while the lower leaves sit in the
              // shade of neighbouring plants. Fade veins below a pixel.
              float resolved=1.0-smoothstep(0.24,1.2,fwidth(vFold));
              float spine=1.0-smoothstep(0.02,0.14,abs(vFold));
              c*=(0.65+0.56*smoothstep(0.06,0.91,vBH))*
                 (1.0+resolved*(0.19*spine+0.13*vFold+0.075*cos(19.0*vFold)));
            #endif
            diffuseColor.rgb = c * (1.0 - 0.25 * uWet); }`)
        // an almost-upward normal for every blade: lighting depends on where a blade stands, not how it happens to be turned
        .replace("#include <normal_fragment_begin>", `float faceDirection = gl_FrontFacing ? 1.0 : -1.0;
          vec3 bladeNormal = vBladeN*faceDirection;
          #ifdef GRASS_SHOOTS
            // Average the folded leaf normal as it falls below pixel size.
            float resolvedLeaf=1.0-smoothstep(0.23,1.37,fwidth(vFold));
            bladeNormal = normalize((0.23+0.62*resolvedLeaf)*bladeNormal+vec3(0.0,1.0,0.0));
          #else
            bladeNormal = normalize(vec3(0.0,1.0,0.0)+${clumps?"0.26":"0.35"}*bladeNormal);
          #endif
          vec3 normal = mat3(viewMatrix)*bladeNormal;
          vec3 nonPerturbedNormal = normal;`)
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
          reflectedLight.directSpecular *= 0.2; reflectedLight.indirectSpecular *= 0.6;   // thin rough blades have no mirror sheen, which otherwise glares when looking into the sun
          reflectedLight.indirectDiffuse *= mix(${clumps?"0.721":"0.45"}, 1.0, smoothstep(0.0, 0.7, vBH));
          #if NUM_DIR_LIGHTS > 0
          { vec3 Vv = normalize(vViewPosition); float tr = pow(clamp(-dot(Vv, directionalLights[0].direction), 0.0, 1.0), 3.0);
            float sh = 1.0;
            #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
              sh = getShadow(directionalShadowMap[0], directionalLightShadows[0].shadowMapSize, directionalLightShadows[0].shadowBias, directionalLightShadows[0].shadowRadius, vDirectionalShadowCoord[0]);
            #endif
            #ifdef GRASS_SHOOTS
              float back = max(0.0,-dot(normal,directionalLights[0].direction));
              float sheen = pow(max(0.0,dot(normal,normalize(Vv+directionalLights[0].direction))),22.0);
              reflectedLight.directSpecular += sh*directionalLights[0].color*sheen*(0.012+0.028*uWet)*vBH*resolvedLeaf;
              tr = tr*0.8+0.33*back*resolvedLeaf;
            #endif
            reflectedLight.indirectDiffuse += diffuseColor.rgb * directionalLights[0].color * tr * (0.39-0.16*uWet) * smoothstep(0.28, 1.0, vBH) * sh * vec3(0.78, 1.0, 0.42); }
          #endif`);
    };
    const shape = r.shoots ? r.shoots(rng(seed+r.seed)) : bladeShape(tuft ? 0 : r.seg);
    for (const t of bladeTiles(shape, r.S, r.rho, density, r.seed+seed, TILES)) {
      const mesh = new THREE.Mesh(t.g, mat);
      mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.castShadow = false; mesh.userData.noAO = true;
      mesh.userData.tile = { ring: r, cx: t.cx, cz: t.cz, half: r.S / TILES / 2 };
      tiles.push(mesh); group.add(mesh); count += t.g.instanceCount;
    }
  }
  scene.add(group);
  const _pv = new THREE.Matrix4(), _fr = new THREE.Frustum(), _box = new THREE.Box3(), _lo = new THREE.Vector3(), _hi = new THREE.Vector3();
  let shown = 0;
  function update(camera, focus, heading) {
    const centre = focus || camera.position;
    if (heading == null) U.uCarDir.value.set(0, 0);
    else U.uCarDir.value.set(Math.cos(heading), -Math.sin(heading));
    if (Math.hypot(centre.x - mc.x, centre.z - mc.z) > 8 || (dirty && time.value-lastMask>0.18)) {
      mc.x = Math.round(centre.x / texel) * texel;
      mc.z = Math.round(centre.z / texel) * texel;
      renderMask(mc.x, mc.z);
      lastMask = time.value;
      dirty = false;
    }
    U.uCenter.value.copy(centre);
    // submit only the tiles that can be seen: inside the ring's distance range and the view frustum. A tile can sit across the
    // lattice seam (its blades then wrap to both sides of the ring), so both copies are tried.
    camera.updateMatrixWorld(); _pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); _fr.setFromProjectionMatrix(_pv);
    shown = 0;
    for (const m of tiles) {
      const { ring: r, cx, cz, half } = m.userData.tile, S = r.S;
      const cp = r.shoots ? camera.position : centre;
      if (r.shoots && cp.y>=r.fadeOut[1]) { m.visible=false; continue; }
      let rx = cx - cp.x; rx -= S * Math.floor(rx / S + 0.5);
      let rz = cz - cp.z; rz -= S * Math.floor(rz / S + 0.5);
      const xs = Math.abs(rx) > S / 2 - half - 1 ? [rx, rx - Math.sign(rx) * S] : [rx], zs = Math.abs(rz) > S / 2 - half - 1 ? [rz, rz - Math.sign(rz) * S] : [rz];
      let vis = false;
      for (const x of xs) { for (const z of zs) {
        const dx = Math.max(Math.abs(x) - half, 0), dz = Math.max(Math.abs(z) - half, 0);
        if (Math.hypot(dx, dz, r.shoots ? cp.y : 0) > r.fadeOut[1] || Math.hypot(Math.abs(x) + half, Math.abs(z) + half) < r.fadeIn[0]) continue;
        _lo.set(cp.x + x - half - 0.5, -0.2, cp.z + z - half - 0.5); _hi.set(cp.x + x + half + 0.5, 0.8, cp.z + z + half + 0.5);
        if (_fr.intersectsBox(_box.set(_lo, _hi)) && !paved?.(_lo,_hi)) { vis = true; break; }
      } if (vis) break; }
      m.visible = vis; if (vis) shown += m.geometry.instanceCount;
    }
  }
  function dispose() {
    tracks.geometry.dispose(); tracks.material.dispose();
    U.verge?.value.dispose();
    rtA.dispose(); rtB.dispose(); blurMat.dispose(); maskMat.dispose(); quad.dispose();
    for (const mesh of maskScene.children) if (mesh.isInstancedMesh) mesh.dispose();
    ground.userData.tfU.uTF.value?.dispose();
  }
  return { group, update, flatten, dispose, count, get shown() { return shown; }, U, rings: GRASS_RINGS, renderMask, readMask: () => { const b = new Uint8Array(MASK_N * MASK_N * 4); renderer.readRenderTargetPixels(rtA, 0, 0, MASK_N, MASK_N, b); return b; } };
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
      uniform bool tripod;
      ${motion?.shutter || ""}
      float unpackDepth(vec4 v){ const vec4 bitSh = vec4(1.0/16777216.0, 1.0/65536.0, 1.0/256.0, 1.0); return dot(v, bitSh); }
      float linearDepth(float z){ float ndc = z * 2.0 - 1.0; return (2.0 * cameraNear * cameraFar) / (cameraFar + cameraNear - ndc * (cameraFar - cameraNear)); }
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + jitter) * 43758.5453); }
      void main(){
        vec4 c = texture2D(tDiffuse, vUv);
        ${motion ? "bool car = c.a < 0.0; c.a = 1.0;" : ""}
        #ifdef LENS
          float z = texture2D(tDepth, vUv).r;
          float depth = linearDepth(z);
          // Allow the whole 5.6 m car to stay sharp through a corner.
          float error = max(0.0, abs(depth - carDepth) - 2.8) / max(depth, 0.1);
          vec2 disk = aperture * min(error, 0.012 / max(0.00001, aperture.y));
        #else
          float z = min(unpackDepth(texture2D(tDepth, vUv)), 0.99999);
        #endif
        vec4 world = invVP * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0); world /= world.w;
        vec4 pc = prevVP * ${motion ? "priorSurface(world, car)" : "world"}; vec2 prevUv = (pc.xy / pc.w) * 0.5 + 0.5;
        vec2 v = (vUv - prevUv) * strength;
        ${motion ? "" : `if (hasCar > 0.5) {   // the followed car (and the wheels' arches around it) stays sharp
          float inside = 1.0 - smoothstep(0.85, 1.3, length((vUv - carUv) / carR));
          float zm = 1.0 - smoothstep(3.0, 9.0, abs(linearDepth(z) - carDepth));
          v *= 1.0 - inside * zm;
        }`}
        float len = length(v);
        #ifdef MAX_EXPOSURE_TAPS
          vec2 origin = refractTrack(depth, world.xyz);
          if (any(notEqual(origin, vUv))) c.rgb = texture2D(tDiffuse, origin).rgb;
        #endif
        #ifdef LENS
          if (len < 0.0003 && disk.y < 0.00045) { gl_FragColor = c; return; }
        #else
          if (len < 0.0003) { gl_FragColor = c; return; }
        #endif
        if (len > maxLen) v *= maxLen / len;
        #ifdef MAX_EXPOSURE_TAPS
        gl_FragColor = vec4(expose(origin, c.rgb, car, depth, v, disk), 1.0);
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
