// PITWALL Rally: car liveries. Shared by the designer (livery.js) and the race viewer (world.js).
//
// A livery is a list of DECALS (rally/livery.py documents the data) plus one atlas image. Each decal is an oriented box
// projector in the car's own frame (centre, surface normal, roll, width, height, depth). The BODY PAINT material's
// fragment shader maps every fragment's car-frame REST position into each projector, throws the fragment out when it is
// outside the box, faces away from the projector (so nothing prints through to the far side) or is too far off the
// projector's plane, and otherwise samples the decal's rectangle of the atlas. So it does not use the model's UVs at all:
// it wraps over curved panels, wheel arches and seams on any mesh, and only the body paint material has it (not glass,
// tyres, rims, lights, trim, underbody).
//
// REST position: damage.js moves vertices to dent the shell, so the projection must not use `position`. Two extra vertex
// attributes, aRest and aRestN (the undeformed position and normal), are added once to the shared geometry (restAttrs(),
// called from car_model.js before any car exists); damage.js copies them into its loose-panel pieces. The decals stay
// glued to the sheet metal as it crumples.
//
// COST: every body-paint material gets the shader chunk (count 0 = one uniform branch, one 1x1 texture bound), so giving a
// car a livery never recompiles anything and all cars share one program. The livery is 12 decals x 4 vec4 + 3 vec4 of
// uniforms and ONE texture per car that has one. No extra draw calls, no per-frame work (the uniforms are written once).
// The chunk is chained after any existing onBeforeCompile (dirt.js), so mud and dust draw over the decals.
import * as THREE from "three";

export const MAX_DECALS = 12;
export const MAX_ATLAS = 2048;
export const MAX_IMAGE_SIDE = 1024;
export const MAX_BYTES = 1_400_000;                    // the server takes 1.5 MB
const NAME_RE = /^[a-z][a-z0-9_]{2,15}$/;

// ---------------------------------------------------------------- the rest attributes
const _a = new THREE.Vector3();
/** give a geometry the undeformed position/normal attributes (once; shared geometry is only ever pristine here) */
export function ensureRest(geo) {
  if (!geo || geo.attributes.aRest || !geo.attributes.position) return;
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const p = geo.attributes.position, n = geo.attributes.normal, f = new Float32Array(p.count * 3), g = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    f[3 * i] = p.getX(i); f[3 * i + 1] = p.getY(i); f[3 * i + 2] = p.getZ(i);
    g[3 * i] = n.getX(i); g[3 * i + 1] = n.getY(i); g[3 * i + 2] = n.getZ(i);
  }
  geo.setAttribute("aRest", new THREE.BufferAttribute(f, 3));
  geo.setAttribute("aRestN", new THREE.BufferAttribute(g, 3));
}

/** is this one of the car's body-paint materials? (the GLB's "paint", or the fallback hatchback's unnamed one) */
export function isPaint(mat) {
  if (!mat || !mat.isMeshStandardMaterial) return false;
  if (mat.name) return mat.name === "paint";
  return mat.metalness === 0.25 && mat.roughness === 0.45 && mat.emissiveIntensity === 1 && mat.color.getHex() !== 0;
}

/** every mesh under root whose material is body paint -> [mesh] */
export function paintMeshes(root) {
  const out = [];
  root.traverse((o) => {
    if (!o.isMesh) return;
    const ms = Array.isArray(o.material) ? o.material : [o.material];
    if (ms.some(isPaint)) out.push(o);
  });
  return out;
}
/** add the rest attributes to the body-paint geometry under root */
export function restAttrs(root) { for (const o of paintMeshes(root)) ensureRest(o.geometry); }

// ---------------------------------------------------------------- projector maths (also used by the designer)
const _ey = new THREE.Vector3(), _ex = new THREE.Vector3(), _ez = new THREE.Vector3();
/** the decal frame for a surface normal n and roll r: writes ex (picture right), ey (picture up), ez (= n) */
export function decalBasis(n, r, ex = _ex, ey = _ey, ez = _ez) {
  ez.set(n[0], n[1], n[2]).normalize();
  const upish = Math.abs(ez.z) < 0.9;
  _a.set(upish ? 0 : 1, 0, upish ? 1 : 0);                    // picture up = car up on the sides, car forward on the roof/hood
  ey.copy(_a).addScaledVector(ez, -_a.dot(ez)).normalize();
  ex.crossVectors(ey, ez);
  const c = Math.cos(r), s = Math.sin(r), x0 = ex.clone(), y0 = ey.clone();
  ex.copy(x0).multiplyScalar(c).addScaledVector(y0, s);
  ey.copy(y0).multiplyScalar(c).addScaledVector(x0, -s);
  return { ex, ey, ez };
}

// ---------------------------------------------------------------- the shader chunk
const GL_DECL = `
uniform float uLvN; uniform vec4 uLvM[${4 * MAX_DECALS}]; uniform vec4 uLvP[${MAX_DECALS / 4}]; uniform sampler2D uLvTex;
varying vec3 vLvP; varying vec3 vLvN;`;
const GL_FRAG = `
if (uLvN > 0.5) {
  vec3 lvN0 = normalize(vLvN);
  vec3 lvDx = dFdx(vLvP), lvDy = dFdy(vLvP);
  for (int i = 0; i < ${MAX_DECALS}; i++) {
    if (float(i) >= uLvN) break;
    vec4 r0 = uLvM[4 * i], r1 = uLvM[4 * i + 1], r2 = uLvM[4 * i + 2], rc = uLvM[4 * i + 3];
    float pr = uLvP[i / 4][i - 4 * (i / 4)];
    float mir = step(20.0, pr); pr -= 20.0 * mir;
    float flp = step(10.0, pr); pr -= 10.0 * flp;
    for (int k = 0; k < 2; k++) {
      if (k == 1 && mir < 0.5) break;
      vec3 P = vLvP, N = lvN0, Gx = lvDx, Gy = lvDy;
      if (k == 1) { P.y = -P.y; N.y = -N.y; Gx.y = -Gx.y; Gy.y = -Gy.y; }       // the other side of the car
      vec3 l = vec3(dot(r0.xyz, P) + r0.w, dot(r1.xyz, P) + r1.w, dot(r2.xyz, P) + r2.w);
      if (abs(l.x) > 0.5 || abs(l.y) > 0.5 || abs(l.z) > 1.0) continue;         // outside the box
      float fc = smoothstep(0.38, 0.72, dot(N, normalize(r2.xyz)));               // facing the projector
      if (fc <= 0.0) continue;
      float sx = ((flp > 0.5) != (k == 1)) ? -1.0 : 1.0;
      vec2 uv = vec2(0.5 + sx * l.x, 0.5 - l.y);
      vec2 gx = vec2(sx * dot(r0.xyz, Gx), -dot(r1.xyz, Gx)) * (rc.zw - rc.xy);   // analytic derivatives: no mip seams at the box edge
      vec2 gy = vec2(sx * dot(r0.xyz, Gy), -dot(r1.xyz, Gy)) * (rc.zw - rc.xy);
      vec4 t = textureGrad(uLvTex, mix(rc.xy, rc.zw, uv), gx, gy);              // premultiplied
      float w = pr * fc;
      diffuseColor.rgb = diffuseColor.rgb * (1.0 - t.a * w) + t.rgb * w;
    }
  }
}`;

const DEF_COMPILE = THREE.Material.prototype.onBeforeCompile, DEF_KEY = THREE.Material.prototype.customProgramCacheKey;
const DUMMY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
DUMMY.needsUpdate = true;

/** chain the livery chunk into a paint material (idempotent per material) */
function patch(mat, U) {
  if (mat.userData.lvPatched) return;
  mat.userData.lvPatched = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== DEF_COMPILE) prev.call(mat, sh, r);
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nattribute vec3 aRest; attribute vec3 aRestN; varying vec3 vLvP; varying vec3 vLvN;`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvLvP = aRest; vLvN = aRestN;`);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\n${GL_DECL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${GL_FRAG}`);
  };
  mat.customProgramCacheKey = () => (prevKey && prevKey !== DEF_KEY ? prevKey.call(mat) : "") + "|livery1";
  mat.needsUpdate = true;
}

/** the livery of one car: attachLivery(m) once when the car is built, then .set(doc, texture) / .clear() */
export function attachLivery(m) { return new CarLivery(m); }

class CarLivery {
  constructor(m) {
    this.U = {
      uLvN: { value: 0 },
      uLvM: { value: Array.from({ length: 4 * MAX_DECALS }, () => new THREE.Vector4()) },
      uLvP: { value: Array.from({ length: MAX_DECALS / 4 }, () => new THREE.Vector4()) },
      uLvTex: { value: DUMMY },
    };
    this.hub = null; this.rev = 0;
    const done = new Set();
    for (const o of paintMeshes(m.group)) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const mat of ms) if (isPaint(mat) && !done.has(mat)) { done.add(mat); patch(mat, this.U); }
      ensureRest(o.geometry);          // (the GLB's shared geometry already has them from car_model.js; the fallback car's is its own)
    }
  }

  /** doc: {decals: [...]} as stored by the server; tex: the atlas texture (see atlasTexture) */
  set(doc, tex) {
    const D = (doc && doc.decals) || [], n = Math.min(D.length, MAX_DECALS), M = this.U.uLvM.value, P = this.U.uLvP.value;
    if (!n || !tex) return this.clear();
    const ex = new THREE.Vector3(), ey = new THREE.Vector3(), ez = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const d = D[i];
      decalBasis(d.n, d.r, ex, ey, ez);
      c.set(d.p[0], d.p[1], d.p[2]);
      M[4 * i].set(ex.x / d.w, ex.y / d.w, ex.z / d.w, -ex.dot(c) / d.w);
      M[4 * i + 1].set(ey.x / d.h, ey.y / d.h, ey.z / d.h, -ey.dot(c) / d.h);
      M[4 * i + 2].set(ez.x / d.d, ez.y / d.d, ez.z / d.d, -ez.dot(c) / d.d);
      M[4 * i + 3].set(d.a[0], d.a[1], d.a[2], d.a[3]);
      P[i >> 2].setComponent(i & 3, Math.max(0.001, d.o) + (d.f ? 10 : 0) + (d.m ? 20 : 0));
    }
    this.U.uLvTex.value = tex;
    this.U.uLvN.value = n;
  }

  clear() { this.U.uLvN.value = 0; this.U.uLvTex.value = DUMMY; }
  dispose() { this.clear(); if (this.hub) this.hub.unbind(this); }
}

// ---------------------------------------------------------------- the atlas texture
/** a Texture for the livery shader from a canvas / ImageBitmap (premultiplied alpha, trilinear, no flip: row 0 = top) */
export function atlasTexture(src, renderer) {
  const t = new THREE.Texture(src);
  t.colorSpace = THREE.SRGBColorSpace;
  t.flipY = false; t.premultiplyAlpha = !(typeof ImageBitmap !== "undefined" && src instanceof ImageBitmap);   // (a bitmap is premultiplied when it is made)
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = renderer ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 4;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- the race viewer: which livery goes on which car
const RALLY = String(window.RALLY_API || "").replace(/\/$/, "");               // the rally server (its own app: it keeps the liveries)
class LiveryHub {
  constructor() { this.users = new Map(); this.revs = {}; this.timer = 0; this.last = 0; this.busy = false; this.etag = null; this.renderer = null; }

  /** the cars of `user` wear that user's livery; cheap: nothing is fetched for a user who has none */
  bind(ctrl, user) {
    if (typeof user !== "string" || !NAME_RE.test(user)) return;
    let e = this.users.get(user);
    if (!e) { e = { rev: 0, doc: null, tex: null, watchers: new Set(), loading: false, parts: null, psig: "", ver: 0, gc: 0 }; this.users.set(user, e); }
    if (e.gc) { clearTimeout(e.gc); e.gc = 0; }
    e.watchers.add(ctrl); ctrl.hub = this; ctrl.user = user;
    if (e.doc) ctrl.set(e.doc, e.tex);
    this.soon();
  }
  unbind(ctrl) {
    const e = this.users.get(ctrl.user);
    ctrl.hub = null;
    if (!e) return;
    e.watchers.delete(ctrl);
    if (!e.watchers.size && !e.gc) {           // (a car that is being rebuilt re-binds at once: keep what was fetched for a moment)
      const user = ctrl.user;
      e.gc = setTimeout(() => { e.gc = 0; if (!e.watchers.size) { e.tex?.dispose(); this.users.delete(user); } }, 4000);
    }
  }
  /** the player's car parts as the server last told us (null = stock / unknown) and a counter that changes whenever they do */
  partsOf(user) { return this.users.get(user)?.parts || null; }
  partsVer(user) { return this.users.get(user)?.ver || 0; }
  soon() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = 0; this.poll(); }, Math.max(60, 4000 - (Date.now() - this.last)));
  }
  async poll() {
    this.last = Date.now();
    if (!this.busy && this.users.size) {
      this.busy = true;
      try {
        const r = await fetch(RALLY + "/api/livery/revs", { cache: "no-cache" });
        let pr = null;
        if (r.ok) { const j = await r.json(); this.revs = j.revs || {}; pr = j.parts || {}; }
        for (const [user, e] of this.users) {
          if (pr) {                                           // car parts ride along in the same poll
            const pd = pr[user] || null, sig = pd ? JSON.stringify(pd) : "";
            if (sig !== e.psig) { e.psig = sig; e.parts = pd; e.ver++; }
          }
          const want = this.revs[user] || 0;
          if (want === e.rev || e.loading) continue;
          if (!want) { e.rev = 0; e.doc = null; for (const w of e.watchers) w.clear(); e.tex?.dispose(); e.tex = null; continue; }
          this.load(user, e, want);
        }
      } catch (err) { /* offline or an old server: no liveries, no noise */ }
      this.busy = false;
    }
    if (this.users.size) this.timer = setTimeout(() => { this.timer = 0; this.poll(); }, document.hidden ? 60000 : 15000);
  }
  async load(user, e, rev) {
    e.loading = true;
    try {
      const doc = await (await fetch(RALLY + "/api/livery?user=" + user, { cache: "no-store" })).json();
      const img = await fetch(RALLY + "/api/livery/atlas?user=" + user + "&rev=" + doc.rev);
      if (!img.ok) throw new Error("atlas " + img.status);
      const bmp = await createImageBitmap(await img.blob(), { premultiplyAlpha: "premultiply", colorSpaceConversion: "none" });
      if (!this.users.has(user)) return bmp.close?.();
      const tex = atlasTexture(bmp, this.renderer);
      tex.onUpdate = () => { bmp.close?.(); tex.onUpdate = null; };       // the pixels are on the GPU: drop the CPU copy
      const old = e.tex;
      e.rev = doc.rev; e.doc = doc; e.tex = tex;
      for (const w of e.watchers) w.set(doc, tex);
      old?.dispose();
    } catch (err) { /* try again at the next poll */ }
    e.loading = false;
  }
}
export const liveryHub = new LiveryHub();

// ---------------------------------------------------------------- the designer: packing the layers into one atlas
/** shelf-pack canvases (each already <= MAX_IMAGE_SIDE) into one canvas of at most MAX_ATLAS per side with a transparent
 *  gutter; shrinks everything evenly when they do not fit. -> {canvas, rects: [[x0,y0,x1,y1] in 0..1], scale} */
export function packAtlas(images, pad = 4, scale = 1) {
  if (!images.length) return null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const items = images.map((im, i) => ({ i, w: Math.max(1, Math.round(im.width * scale)), h: Math.max(1, Math.round(im.height * scale)) }))
      .sort((a, b) => b.h - a.h);
    let x = 0, y = 0, rowH = 0, W = 0, ok = true;
    const pos = new Array(images.length);
    const maxW = MAX_ATLAS;
    for (const it of items) {
      if (it.w + 2 * pad > maxW) { ok = false; break; }
      if (x + it.w + 2 * pad > maxW) { x = 0; y += rowH; rowH = 0; }
      pos[it.i] = [x + pad, y + pad, it.w, it.h];
      x += it.w + 2 * pad; rowH = Math.max(rowH, it.h + 2 * pad); W = Math.max(W, x);
    }
    const H = y + rowH;
    if (ok && H <= MAX_ATLAS) {
      const cw = Math.max(W, 2), ch = Math.max(H, 2);
      const canvas = document.createElement("canvas");
      canvas.width = cw; canvas.height = ch;
      const g = canvas.getContext("2d");
      g.imageSmoothingQuality = "high";
      images.forEach((im, i) => g.drawImage(im, pos[i][0], pos[i][1], pos[i][2], pos[i][3]));
      return { canvas, scale, rects: pos.map(([px, py, w, h]) => [px / cw, py / ch, (px + w) / cw, (py + h) / ch]) };
    }
    scale *= 0.85;
  }
  throw new Error("these images do not fit one atlas");
}

/** encode the atlas canvas: PNG when it fits the size limit, else WebP/JPEG-free fallbacks by shrinking. -> {base64, ctype, canvas, rects} */
export async function encodeAtlas(images) {
  let scale = 1;
  for (let attempt = 0; attempt < 8; attempt++) {
    const pk = packAtlas(images, 4, scale);
    for (const [type, q] of [["image/png"], ["image/webp", 0.92]]) {
      const blob = await new Promise((res) => pk.canvas.toBlob(res, type, q));
      if (!blob || blob.type !== type) continue;
      if (blob.size <= MAX_BYTES) return { blob, ctype: type, rects: pk.rects, canvas: pk.canvas };
    }
    scale = pk.scale * 0.8;
  }
  throw new Error("the images are too detailed to save: use smaller or simpler ones");
}

export function blobToBase64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(",")[1]);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(blob);
  });
}

/** sniff a File's first bytes: "png" | "jpeg" | "webp" | null (SVG, GIF and everything else is refused) */
export async function sniffImage(file) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const s = (o, t) => [...t].every((ch, i) => b[o + i] === ch.charCodeAt(0));
  if (b[0] === 0x89 && s(1, "PNG")) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (s(0, "RIFF") && s(8, "WEBP")) return "webp";
  return null;
}
