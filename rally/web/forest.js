// PITWALL Rally: the trees. Models come from rally/web/models/trees.glb (2 species, Broadleaf + Roundleaf, x 3 sizes,
// two LODs each, built from the free "low poly trees" scene by RallyTreeBuild/build_trees2.py). They are textured from
// rally/web/textures/tree_atlas.png (left half: twig leaf with alpha, right half: bark). Every tree is drawn as one of:
//   LOD0 (~1.8-2.6k tris, casts shadows)  near the camera or the watched car,
//   LOD1 (~360 tris)                out to NEAR_R,
//   an impostor (2 crossed quads)   beyond that: a picture of the LOD1 tree rendered into an atlas at load.
// The stage's own trees (the ones cars hit) are drawn where the sim has them; the empty land between and beyond the
// roads is filled with more trees (no physics: nobody gets there). Every tree is lit by the scene's lights and the
// near ones take shadows, so the far pictures and the near models match.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { fbm, vn } from "./land.js";

const LOD0_R = 70, LOD0_CAR_R = 45, NEAR_R = 190, CELL = 40;

// species by theme: for the sim's kinds (pine, birch, spruce) and for the fill
const B = "Broadleaf", R = "Roundleaf";
const SPECIES = {
  forest:   { pine: [B, R, B], birch: [R, B], spruce: [B, R], fill: [B, R, B, R, B, R] },
  mountain: { pine: [B, R], birch: [R, B], spruce: [R, B], fill: [R, B, R, R] },
  snow:     { pine: [B, R], birch: [R], spruce: [B, R], fill: [B, R, B, B, R] },
  mud:      { pine: [B, R], birch: [R, B], spruce: [B, R], fill: [R, B, R, R, B, R] },
  mixed:    { pine: [B, R], birch: [R, B, R], spruce: [B, R], fill: [B, R, R, B, R, B, R] },
};
const FILL_DENSITY = { forest: 0.021, mountain: 0.007, snow: 0.017, mud: 0.014, mixed: 0.016 };
const KIND = ["pine", "birch", "rock", "spruce"];

// the trees' texture atlas (loaded with the models): left half a twig of leaves with alpha, right half the bark.
// glTF UVs have their origin at the image's top left, so flipY stays off.
let ATLAS = null;
function atlasTexture(url) {
  return new THREE.TextureLoader().loadAsync(url).then((t) => {
    t.colorSpace = THREE.SRGBColorSpace;
    t.flipY = false;
    t.anisotropy = 4;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.needsUpdate = true;
    return (ATLAS = t);
  });
}

function hash(i) { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }

// ---------------------------------------------------------------- the models
let lib = null, loading = null;
function toFloat(geo, matrix) {
  const g = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "color", "uv"]) {
    const a = geo.getAttribute(name);
    if (!a) continue;
    const n = a.count, size = name === "color" ? 3 : name === "uv" ? 2 : 3, out = new Float32Array(n * size);
    for (let i = 0; i < n; i++) { out[i * size] = a.getX(i); out[i * size + 1] = a.getY(i); if (size > 2) out[i * size + 2] = a.getZ(i); }
    g.setAttribute(name, new THREE.BufferAttribute(out, size));
  }
  g.setIndex(geo.index ? Array.from(geo.index.array) : null);
  g.applyMatrix4(matrix);
  return g;
}

export function loadTrees(url = "/models/trees.glb", atlasUrl = "/textures/tree_atlas.png") {
  if (lib) return Promise.resolve(lib);
  if (!loading) {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loading = Promise.all([loader.loadAsync(url), atlasTexture(atlasUrl)]).then(([gltf]) => {
      gltf.scene.updateMatrixWorld(true);
      const variants = {};
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const m = /^(.+)_lod(\d)$/.exec(o.name) || /^(.+)_lod(\d)$/.exec(o.parent?.name || "");
        if (!m) return;
        const holder = o.name.includes("_lod") ? o : o.parent;
        const name = m[1], lod = +m[2];
        const vr = variants[name] = variants[name] || { name, species: name.replace(/_[A-Z]$/, ""), lod: [] };
        vr.lod[lod] = toFloat(o.geometry, o.matrixWorld);
        const ex = holder.userData || {};
        if (lod === 0) Object.assign(vr, { h: ex.h || 10, r: ex.r || 0.25, cr: ex.cr || 3, cz: ex.cz || 1 });
      });
      lib = { variants, bySpecies: {} };
      for (const vr of Object.values(variants)) (lib.bySpecies[vr.species] = lib.bySpecies[vr.species] || []).push(vr);
      for (const l of Object.values(lib.bySpecies)) l.sort((a, b) => a.name.localeCompare(b.name));
      return lib;
    }).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

// the shader parts every tree material shares: impostors step aside where the camera's near trees are drawn as models;
// snow settles on the tops of the leaves
const U = { uCamSnap: { value: new THREE.Vector3(1e9, 1e9, 0) }, uNear: { value: NEAR_R }, uSnow: { value: 0 }, uDim: { value: 1 } };
export const TREE_FX = U;      // weather.js dims the trees' own ambient glow (uDim) under cloud, and drives uSnow (snow load 0..1) on top of snowBase
TREE_FX.snowBase = 0;          // the theme's own snow load (the snow theme: 0.45)
// the snow load s (0..1) on a surface that faces up by `top` (0..1): the tops go white first, then the slopes, then most of the crown.
// At s = 0.45 this covers a little more than the old fixed look (snow theme).
// top: how much the surface faces up (0..1); hg: how high in the crown (0..1, metres / 16). Up-facing leaves go white first; the
// upper crown gets clumps and the whole foliage a load-dependent frosting, so a loaded tree is white from the side too.
const TREE_SNOW_FN = `float treeSnow(float top, float hg, float s, float leaf){
  float up = smoothstep(0.7 - 0.7 * s * s, 0.97 - 0.4 * s * s, top);
  float frost = leaf * (s * s * (0.35 + 0.6 * smoothstep(0.15, 0.8, hg)) + 0.3 * s * smoothstep(0.35, 0.9, hg));
  return clamp(clamp(s * 1.3, 0.0, 1.0) * up + frost, 0.0, 0.95);
}`;
const TREE_SNOW_COL = "vec3(0.86, 0.9, 0.96)";
/** snow on the tops of any lit material (rocks, logs, bales...): the same load as the trees carry. mat keeps its own onBeforeCompile. */
export function snowCap(mat) {
  if (mat.userData.snowCap) return;
  mat.userData.snowCap = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== Material_noop) prev.call(mat, sh, r);
    sh.uniforms.uSnow = U.uSnow;
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vSnN;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        vec3 snN = objectNormal;
        #ifdef USE_INSTANCING
          snN = mat3(instanceMatrix) * snN;
        #endif
        vSnN = normalize(mat3(modelMatrix) * snN);`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSnN; uniform float uSnow;\n" + TREE_SNOW_FN)
      .replace("#include <color_fragment>", `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, ${TREE_SNOW_COL}, treeSnow(vSnN.z, 0.3, uSnow, 0.0));`);
  };
  mat.customProgramCacheKey = () => (prevKey && prevKey !== Material_key ? prevKey.call(mat) : prev ? prev.toString() : "") + "|snowcap";
}
const Material_noop = THREE.Material.prototype.onBeforeCompile, Material_key = THREE.Material.prototype.customProgramCacheKey;
function treeShader(mat, impostor, topMap) {
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", `#include <common>
      uniform vec3 uCamSnap; uniform float uNear; varying vec3 vWN; varying float vHm;`).replace("#include <begin_vertex>", `#include <begin_vertex>
      {
        ${impostor ? `vec3 o = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        if (distance(o.xy, uCamSnap.xy) < uNear) transformed = vec3(0.0);` : ""}
        vWN = normalize(mat3(modelMatrix * instanceMatrix) * normal);
        vHm = ${impostor ? "0.0" : "(modelMatrix * instanceMatrix * vec4(transformed, 1.0)).z - (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).z"};
      }`);
    if (impostor) sh.uniforms.uTopMap = { value: topMap };
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nuniform float uDim;").replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
      totalEmissiveRadiance += diffuseColor.rgb * 0.22 * uDim;`);
    // snow: near trees from the leaf normal, the far pictures from the "how much does this texel face up" picture baked beside them
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", `#include <common>
      uniform float uSnow; ${impostor ? "uniform sampler2D uTopMap;" : "varying vec3 vWN; varying float vHm;"}
      ${TREE_SNOW_FN}`).replace("#include <color_fragment>", `#include <color_fragment>
      diffuseColor.rgb = mix(diffuseColor.rgb, ${TREE_SNOW_COL}, ${impostor ? "0.75 * treeSnow(texture2D(uTopMap, vMapUv).r, texture2D(uTopMap, vMapUv).g, uSnow, smoothstep(-0.01, 0.03, diffuseColor.g - diffuseColor.r))" : "treeSnow(vWN.z, vHm / 16.0, uSnow, smoothstep(-0.01, 0.03, diffuseColor.g - diffuseColor.r))"});`);
  };
  mat.customProgramCacheKey = () => (impostor ? "tree-imp" : "tree");
}

// ---------------------------------------------------------------- the forest
export class Forest {
  constructor(renderer, group) {
    this.renderer = renderer;
    this.group = group;
    this.meshes = [];
    this.leafMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.5 });   // the atlas is set in build(), once it has loaded
    treeShader(this.leafMat, false);
  }

  /** v: the stage viewer; land: Land; road: {dist, pose}; sun: the scene's light colour */
  build(v, land, road, lightRig) {
    this.v = v;
    if (this.leafMat.map !== ATLAS) { this.leafMat.map = ATLAS; this.leafMat.needsUpdate = true; }
    const sp = SPECIES[v.theme] || SPECIES.forest;
    U.snowBase = v.theme === "snow" ? 0.45 : 0;
    U.uSnow.value = Math.max(U.uSnow.value, U.snowBase);       // weather.js takes it from there
    // the variants this stage uses
    const used = new Map();
    const variantOf = (species, h, key) => {
      const list = lib.bySpecies[species] || lib.bySpecies.Broadleaf;
      if (!h) return list[Math.floor(hash(key) * list.length) % list.length];
      const by = [...list].sort((a, b) => Math.abs(a.h - h) - Math.abs(b.h - h));
      return by[hash(key) < 0.7 || by.length < 2 ? 0 : 1];
    };
    const T = [];          // x, y, z, rot, sxy, sz, variant
    const add = (x, y, z, vr, h, rTrunk, key, e = 1e9) => {
      const s = Math.min(1.2, Math.max(0.75, h / vr.h));
      let sxy = s * Math.min(1.15, Math.max(0.85, rTrunk / (vr.r * s)));
      // by the road: a narrower crown so it does not hang out over it (never a trunk thinner than the one cars hit)
      // (a crown that starts above the cars, like a Scots pine's, may hang over: nobody drives up there)
      if (vr.cz * s < 5.5) sxy = Math.max(Math.min(sxy, (e - 0.1) / (vr.cr * 0.8)), (rTrunk * 0.75) / vr.r, 0.35 * s);
      if (!used.has(vr.name)) used.set(vr.name, used.size);
      T.push({ x, y, z, rot: hash(key * 3.1) * 6.283, sxy, sz: s, vr, bright: 0.82 + 0.36 * hash(key * 7.7) });
    };
    // the sim's trees (rocks are drawn separately)
    const rocks = [];
    v.trees.forEach((t, i) => {
      const [x, y, z, r, h, kind] = t;
      const k = KIND[kind] || "pine";
      if (k === "rock") { rocks.push(t); return; }
      const e = Math.max(0, road.dist(x, y, 30) - 3.4);
      let list = sp[k] || sp.pine;
      // wide crowns (oak, willow, maple) only where they will not hang over the road
      let vr = null;
      for (let tries = 0; tries < 4 && !vr; tries++) {
        const c = variantOf(list[Math.floor(hash(i * 13 + tries) * list.length) % list.length], h, i * 31 + tries);
        const sc = Math.min(1.2, Math.max(0.75, h / c.h));
        if (c.cz * sc > 5.5 || c.cr * 0.8 * sc < e + 0.6) vr = c;
      }
      vr = vr || [...(Object.values(lib.variants))].sort((a, b) => a.cr - b.cr)[0];
      add(x, y, z - 0.15, vr, h, r, i + 1, e);
    });
    // fill: the land between and beyond the roads, out into the haze
    const dens = FILL_DENSITY[v.theme] || 0.008, step = 1 / Math.sqrt(dens);
    const far = (v.theme === "mountain" ? 1250 : 800);
    const xs = v.x, ys = v.y;
    const bx0 = Math.min(...xs) - far, bx1 = Math.max(...xs) + far, by0 = Math.min(...ys) - far, by1 = Math.max(...ys) + far;
    const sd = (v.seed || 1) & 0xffff, meanZ = land.meanZ, treeline = meanZ + (v.theme === "mountain" ? 34 : 1e9);
    let key = 100000;
    if (land.H) for (let y = by0; y < by1; y += step) for (let x = bx0; x < bx1; x += step) {
      key++;
      const px = x + (hash(key) - 0.5) * step * 0.95, py = y + (hash(key + 0.5) - 0.5) * step * 0.95;
      // clearings and thickets
      const n = fbm(px * 0.006, py * 0.006, sd + 61, 3) + 0.35 * vn(px * 0.03, py * 0.03, sd + 62);
      if (n < -0.3 || hash(key * 1.7) > 0.75 + n) continue;
      const d = road.dist(px, py, 60);
      if (d < 52) continue;           // the stage's own trees are there
      const z = land.groundZ(px, py);
      if (z == null || z > treeline + 18 * vn(px * 0.01, py * 0.01, sd + 63)) continue;
      const list = sp.fill, vr = variantOf(list[Math.floor(hash(key * 2.3) * list.length) % list.length], 0, key);
      const h = vr.h * (0.75 + 0.5 * hash(key * 5.1));
      add(px, py, z - 0.2, vr, h, vr.r * h / vr.h, key);
    }
    this.trees = T;
    // spatial grid
    this.grid = new Map();
    T.forEach((t, i) => { const k = Math.floor(t.x / CELL) + "," + Math.floor(t.y / CELL); let a = this.grid.get(k); if (!a) this.grid.set(k, a = []); a.push(i); });
    // per variant: LOD0 + LOD1 (refilled as the camera moves), impostors (static, all of them)
    const atlas = this.makeAtlas([...used.keys()].map((n) => lib.variants[n]), lightRig);
    this.groups = new Map();
    for (const [name] of used) {
      const vr = lib.variants[name];
      const ids = []; T.forEach((t, i) => { if (t.vr === vr) ids.push(i); });
      const mk = (geo, mat, cap, shadow) => {
        const g = geo.clone();
        const m = new THREE.InstancedMesh(g, mat, cap);
        m.count = 0; m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = false;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.group.add(m); this.meshes.push(m);
        return m;
      };
      const l0 = mk(vr.lod[0], this.leafMat, ids.length, true);
      const l1 = mk(vr.lod[1] || vr.lod[0], this.leafMat, ids.length, false);
      l0.receiveShadow = l1.receiveShadow = true;
      const imp = mk(atlas.geos.get(name), atlas.mat, ids.length, false);
      ids.forEach((id, j) => this.place(imp, j, T[id]));
      imp.count = ids.length;
      imp.instanceMatrix.needsUpdate = true; if (imp.instanceColor) imp.instanceColor.needsUpdate = true;
      this.groups.set(vr, { l0, l1, imp });
    }
    this.buildRocks(rocks);
    this.snap = null;
    U.uCamSnap.value.set(1e9, 1e9, 0);
  }

  place(mesh, j, t) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(t.x, t.y, t.z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), t.rot),
      new THREE.Vector3(t.sxy, t.sxy, t.sz));
    mesh.setMatrixAt(j, m);
    mesh.setColorAt(j, new THREE.Color(t.bright, t.bright, t.bright));
  }

  // render each variant's LOD1 from the side into one texture: the far trees are pictures of the near ones
  makeAtlas(vrs, rig) {
    const TW = 256, TH = 512, cols = Math.min(6, vrs.length) || 1, rows = Math.ceil(vrs.length / cols) || 1;
    const rt = new THREE.WebGLRenderTarget(TW * cols, TH * rows, { samples: 0 });
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    const rtTop = new THREE.WebGLRenderTarget(TW * cols, TH * rows, { samples: 0 });      // beside it: how much each texel faces up (for the snow)
    rtTop.texture.generateMipmaps = true;
    rtTop.texture.minFilter = THREE.LinearMipmapLinearFilter;
    const scene = new THREE.Scene();
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
    const r = this.renderer, prevRT = r.getRenderTarget(), prevClear = r.getClearColor(new THREE.Color()), prevA = r.getClearAlpha();
    const prevScissor = r.getScissorTest();
    r.setRenderTarget(rt);
    r.setClearColor(0x2a3a22, 0);
    r.clear();
    r.setRenderTarget(rtTop); r.setClearColor(0x000000, 0); r.clear(); r.setRenderTarget(rt); r.setClearColor(0x2a3a22, 0);
    r.setScissorTest(true);
    const topMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map: ATLAS, alphaTest: 0.5 });
    topMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vWN; varying float vHm;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvWN = normalize(mat3(modelMatrix) * normal); vHm = position.z;");
      sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vWN; varying float vHm;").replace("#include <opaque_fragment>", "gl_FragColor = vec4(clamp(vWN.z, 0.0, 1.0), clamp(vHm / 16.0, 0.0, 1.0), 0.0, 1.0);");
    };
    topMat.customProgramCacheKey = () => "tree-top-bake";
    const geos = new Map();
    const flat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, map: ATLAS, alphaTest: 0.5 });
    vrs.forEach((vr, k) => {
      const c = k % cols, rr = Math.floor(k / cols);
      const bottom = Math.min(-0.3, vr.cz - 0.3);
      const W = Math.max(vr.cr * 1.06, (vr.h + 0.6 - bottom) / 4);
      const top = bottom + 4 * W;
      cam.left = -W; cam.right = W; cam.bottom = bottom; cam.top = top; cam.updateProjectionMatrix();
      cam.position.set(0, -150, 0); cam.up.set(0, 0, 1); cam.lookAt(0, 0, 0);
      const mesh = new THREE.Mesh(vr.lod[1] || vr.lod[0], flat);
      scene.add(mesh);
      r.setViewport(c * TW, rr * TH, TW, TH);
      r.setScissor(c * TW, rr * TH, TW, TH);
      r.render(scene, cam);
      mesh.material = topMat; r.setRenderTarget(rtTop); r.render(scene, cam); r.setRenderTarget(rt);
      scene.remove(mesh);
      // two crossed quads in the tree's own frame, UVs into its tile
      const u0 = c / cols, u1 = (c + 1) / cols, v0 = rr / rows, v1 = (rr + 1) / rows;
      const P = [], UV = [], N = [];
      for (const a of [0, Math.PI / 2]) {
        const cx = Math.cos(a) * W, cy = Math.sin(a) * W;
        P.push(-cx, -cy, bottom, cx, cy, bottom, cx, cy, top, -cx, -cy, bottom, cx, cy, top, -cx, -cy, top);
        UV.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
        const nx = -Math.sin(a) * 0.55, ny = Math.cos(a) * 0.55, nz = 0.83;
        for (let i = 0; i < 6; i++) N.push(nx, ny, nz);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute("uv", new THREE.Float32BufferAttribute(UV, 2));
      g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
      geos.set(vr.name, g);
    });
    r.setScissorTest(prevScissor);
    r.setRenderTarget(prevRT);
    r.setClearColor(prevClear, prevA);
    r.setViewport(0, 0, r.domElement.width / r.getPixelRatio(), r.domElement.height / r.getPixelRatio());
    // lit like the models: their leaves face out of the crown, so on average a bit less than straight up
    const mat = new THREE.MeshLambertMaterial({ map: rt.texture, alphaTest: 0.4, side: THREE.DoubleSide, color: new THREE.Color(0.78, 0.78, 0.78) });
    treeShader(mat, true, rtTop.texture);
    topMat.dispose();
    if (this.atlasRT) this.atlasRT.dispose();
    if (this.topRT) this.topRT.dispose();
    this.atlasRT = rt; this.topRT = rtTop;
    return { mat, geos };
  }

  buildRocks(rocks) {
    if (!rocks.length) return;
    const geos = [0, 1, 2].map((k) => rockGeometry(k + 1));
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, flatShading: true });
    snowCap(mat);
    const per = [[], [], []];
    rocks.forEach((t, i) => per[i % 3].push(t));
    per.forEach((list, k) => {
      if (!list.length) return;
      const m = new THREE.InstancedMesh(geos[k], mat, list.length);
      const d = new THREE.Object3D();
      list.forEach((t, i) => {
        const [x, y, z, r, h] = t, rnd = hash(i * 13 + x);
        d.position.set(x, y, z - 0.25 * h);
        d.rotation.set(0, 0, rnd * 6.28);
        d.scale.set(r * 1.15, r * (1 + rnd * 0.3), Math.max(0.45, h) * 1.05);
        d.updateMatrix();
        m.setMatrixAt(i, d.matrix);
      });
      m.castShadow = true; m.receiveShadow = true;
      this.group.add(m); this.meshes.push(m);
    });
  }

  /** refill the near LODs when the camera (or the watched car) has moved */
  update(cam, focus) {
    if (!this.trees) return;
    const s = this.snap;
    if (s && s.cam.distanceTo(cam) < 6 && (!focus || !s.focus || s.focus.distanceTo(focus) < 6)) return;
    this.snap = { cam: cam.clone(), focus: focus ? focus.clone() : null };
    U.uCamSnap.value.copy(cam);
    for (const g of this.groups.values()) { g.l0.count = 0; g.l1.count = 0; }
    const c0x = Math.floor((cam.x - NEAR_R) / CELL), c1x = Math.floor((cam.x + NEAR_R) / CELL);
    const c0y = Math.floor((cam.y - NEAR_R) / CELL), c1y = Math.floor((cam.y + NEAR_R) / CELL);
    const seen = new Set();
    const put = (i) => {
      const t = this.trees[i], g = this.groups.get(t.vr);
      const dc = Math.hypot(t.x - cam.x, t.y - cam.y);
      const df = focus ? Math.hypot(t.x - focus.x, t.y - focus.y) : 1e9;
      if (dc >= NEAR_R && df >= LOD0_CAR_R) return;
      const m = dc < LOD0_R || df < LOD0_CAR_R ? g.l0 : g.l1;
      this.place(m, m.count++, t);
    };
    for (let cx = c0x; cx <= c1x; cx++) for (let cy = c0y; cy <= c1y; cy++) {
      const a = this.grid.get(cx + "," + cy);
      if (a) for (const i of a) { seen.add(i); put(i); }
    }
    if (focus) {    // the watched car's surroundings, even when the camera is far off (TV camera)
      const r = LOD0_CAR_R;
      for (let cx = Math.floor((focus.x - r) / CELL); cx <= Math.floor((focus.x + r) / CELL); cx++)
        for (let cy = Math.floor((focus.y - r) / CELL); cy <= Math.floor((focus.y + r) / CELL); cy++) {
          const a = this.grid.get(cx + "," + cy);
          if (a) for (const i of a) if (!seen.has(i)) put(i);
        }
    }
    for (const g of this.groups.values()) for (const m of [g.l0, g.l1]) {
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  // would a tree block the straight line a -> b? (for picking camera spots)
  lineBlocked(a, b) {
    if (!this.trees) return false;
    const x0 = Math.min(a.x, b.x) - 12, x1 = Math.max(a.x, b.x) + 12, y0 = Math.min(a.y, b.y) - 12, y1 = Math.max(a.y, b.y) + 12;
    const abx = b.x - a.x, aby = b.y - a.y, L2 = Math.max(1e-3, abx * abx + aby * aby);
    for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
      const ids = this.grid.get(cx + "," + cy);
      if (!ids) continue;
      for (const i of ids) {
        const t = this.trees[i];
        const tt = Math.min(1, Math.max(0, ((t.x - a.x) * abx + (t.y - a.y) * aby) / L2));
        if (tt <= 0 || tt >= 0.98) continue;
        const d = Math.hypot(a.x + abx * tt - t.x, a.y + aby * tt - t.y);
        const rel = a.z + (b.z - a.z) * tt - t.z, H = t.vr.h * t.sz, cz = t.vr.cz * t.sz, cr = t.vr.cr * t.sxy;
        if (rel < -0.5 || rel > H + 0.5) continue;
        const rad = rel > cz ? cr * 0.8 : t.vr.r * t.sxy + 0.35;
        if (d < rad + 0.4) return true;
      }
    }
    return false;
  }

  // is a point in a trunk or in a crown? (a camera spot must be in the clear)
  nearTrunk(p, r) {
    if (!this.grid) return false;
    for (let cx = Math.floor((p.x - 15) / CELL); cx <= Math.floor((p.x + 15) / CELL); cx++) for (let cy = Math.floor((p.y - 15) / CELL); cy <= Math.floor((p.y + 15) / CELL); cy++) {
      for (const i of this.grid.get(cx + "," + cy) || []) {
        const t = this.trees[i], d = Math.hypot(t.x - p.x, t.y - p.y), rel = p.z - t.z;
        if (d < r + t.vr.r * t.sxy) return true;
        if (rel > t.vr.cz * t.sz - 0.8 && rel < t.vr.h * t.sz && d < t.vr.cr * t.sxy * 0.85 + r) return true;
      }
    }
    return false;
  }

  clear() {
    for (const m of this.meshes) { this.group.remove(m); m.geometry.dispose(); }
    this.meshes = [];
    this.trees = null;
    this.groups = new Map();
  }
}

// a lumpy boulder: a subdivided icosahedron pushed about by noise, mossy on top
function rockGeometry(seed) {
  const g = new THREE.IcosahedronGeometry(0.75, 2);
  const p = g.attributes.position, v = new THREE.Vector3();
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = v.clone().normalize();
    const k = 1 + 0.28 * vn(n.x * 2.2 + seed * 7, n.y * 2.2 + n.z * 1.7, seed) + 0.1 * vn(n.x * 6 + seed, n.z * 6, seed + 3);
    v.multiplyScalar(k);
    v.z = v.z * 0.72 + 0.18;
    p.setXYZ(i, v.x, v.y, v.z);
    const moss = Math.max(0, n.z - 0.35) * 1.2;
    const g0 = 0.30 + 0.06 * vn(v.x * 4, v.y * 4, seed + 9);
    col[3 * i] = g0 * (1 - moss) + 0.14 * moss; col[3 * i + 1] = g0 * 0.98 * (1 - moss) + 0.2 * moss; col[3 * i + 2] = g0 * 0.94 * (1 - moss) + 0.08 * moss;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}
