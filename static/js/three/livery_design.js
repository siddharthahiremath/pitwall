// The GP livery designer's engine (used by js/livery_gp.js). A design (see livery_design.py for the JSON) is BAKED into the
// 2048 x 2048 livery sheet (js/three/livery.js LIV: right side, left side and top views at 360 px per metre):
//   1. the body paint and pattern are drawn with canvas 2-D;
//   2. every decal (a picture, shape or text projected onto the 3-D car, exactly as in the rally designer) is rendered into the
//      same sheet by the GPU: the car's bodywork is drawn through the three sheet cameras (the ones the template uses) with a
//      shader that projects each decal onto the surface, so a texel of the sheet gets whatever decal paint sits on the surface
//      that reads it. The designer's preview reads that very render target as the livery map, and Save reads its pixels back as
//      the PNG, so what you see on the car is what the race shows.
// The race renderer never runs any of this: it only loads the PNG.
import * as THREE from "three";
import { HD_SHEET as LIV } from "./livery.js";
import { liveryFit } from "./nova.js";

export const MAX_DECALS = 24, MAX_IMAGES = 8, MAX_TEXT = 24, MAX_IMG_CHARS = 100000, MAX_IMG_TOTAL = 500000, MAX_IMAGE_SIDE = 384, MAX_ATLAS = 2048;
export const SHAPES = [["rect", "Block"], ["round", "Pill"], ["circle", "Circle"], ["ring", "Ring"], ["tri", "Arrow"], ["chevron", "Chevron"], ["diamond", "Diamond"], ["star", "Star"], ["bolt", "Bolt"], ["cross", "Cross"], ["wave", "Wave"]];
export const PATTERNS = [["none", "None"], ["stripe", "Centre stripe"], ["twin", "Twin stripes"], ["band", "Side band"], ["fade", "Fade"], ["nose", "Nose"], ["diag", "Slash"]];
export const FONTS = [["display", "Display"], ["sans", "Sans"], ["condensed", "Condensed"], ["mono", "Mono"], ["serif", "Serif"], ["script", "Script"]];
const FONT_CSS = {
  display: (px) => `italic 900 ${px}px "Titillium Web", system-ui, sans-serif`,
  sans: (px) => `700 ${px}px system-ui, "Segoe UI", Arial, sans-serif`,
  condensed: (px) => `700 ${px}px "Arial Narrow", Impact, "Titillium Web", sans-serif`,
  mono: (px) => `700 ${px}px ui-monospace, Consolas, "Courier New", monospace`,
  serif: (px) => `700 ${px}px Georgia, "Times New Roman", serif`,
  script: (px) => `italic 700 ${px}px "Brush Script MT", "Segoe Script", cursive`,
};

const W = (LIV.x1 - LIV.x0) * LIV.sc, HS = (LIV.y1 - LIV.y0) * LIV.sc, HT = (LIV.z1 - LIV.z0) * LIV.sc;
/** The three painted regions of the sheet, in sheet pixels. */
export const REGION = { R: { x: LIV.ox, y: LIV.right, w: W, h: HS }, L: { x: LIV.ox, y: LIV.left, w: W, h: HS }, T: { x: LIV.ox, y: LIV.top, w: W, h: HT } };

export const defaultDesign = () => ({ v: 2, base: { mode: "team", c: "#c8ccd2" }, pat: { k: "none", c: "#ffffff", c2: "#111111", a: 0.5 }, images: [], decals: [] });

// ---------------------------------------------------------------- the projector frame (the rally designer's, in the NOVA frame: x forward, y up, z right)
const _a = new THREE.Vector3(), _ex = new THREE.Vector3(), _ey = new THREE.Vector3(), _ez = new THREE.Vector3();
/** the decal frame for a surface normal n and roll r: writes ex (picture right), ey (picture up), ez (= n) */
export function decalBasis(n, r, ex = _ex, ey = _ey, ez = _ez) {
  ez.set(n[0], n[1], n[2]).normalize();
  const upish = Math.abs(ez.y) < 0.9;
  _a.set(upish ? 0 : 1, upish ? 1 : 0, 0);                    // picture up = car up on the sides, car forward on the roof / engine cover
  ey.copy(_a).addScaledVector(ez, -_a.dot(ez)).normalize();
  ex.crossVectors(ey, ez);
  const c = Math.cos(r), s = Math.sin(r), x0 = ex.clone(), y0 = ey.clone();
  ex.copy(x0).multiplyScalar(c).addScaledVector(y0, s);
  ey.copy(y0).multiplyScalar(c).addScaledVector(x0, -s);
  return { ex, ey, ez };
}

// ---------------------------------------------------------------- what a decal shows: a picture, a shape or some text, as a canvas
export const SHAPE_ASPECT = { rect: 2, round: 2.4, circle: 1, ring: 1, tri: 1, chevron: 1.6, diamond: 1, star: 1, bolt: 0.9, cross: 1, wave: 2.4 };
function shapePath(c, k, hw, hh) {
  const m = Math.min(hw, hh);
  c.beginPath();
  switch (k) {
    case "round": c.roundRect(-hw, -hh, hw * 2, hh * 2, m); break;
    case "circle": c.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2); break;
    case "ring": c.ellipse(0, 0, hw, hh, 0, 0, Math.PI * 2); c.ellipse(0, 0, Math.max(0.5, hw - m * 0.42), Math.max(0.5, hh - m * 0.42), 0, 0, Math.PI * 2, true); break;
    case "tri": c.moveTo(hw, 0); c.lineTo(-hw, -hh); c.lineTo(-hw, hh); c.closePath(); break;
    case "chevron": c.moveTo(-hw, -hh); c.lineTo(hw * 0.35, -hh); c.lineTo(hw, 0); c.lineTo(hw * 0.35, hh); c.lineTo(-hw, hh); c.lineTo(-hw * 0.35, 0); c.closePath(); break;
    case "diamond": c.moveTo(hw, 0); c.lineTo(0, -hh); c.lineTo(-hw, 0); c.lineTo(0, hh); c.closePath(); break;
    case "star": for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? 0.42 : 1; c[i ? "lineTo" : "moveTo"](Math.cos(a) * hw * r, Math.sin(a) * hh * r); } c.closePath(); break;
    case "bolt": c.moveTo(hw * 0.2, -hh); c.lineTo(-hw * 0.75, hh * 0.1); c.lineTo(-hw * 0.05, hh * 0.1); c.lineTo(-hw * 0.3, hh); c.lineTo(hw * 0.75, -hh * 0.15); c.lineTo(hw * 0.05, -hh * 0.15); c.closePath(); break;
    case "cross": { const t = 0.34; c.rect(-hw, -hh * t, hw * 2, hh * t * 2); c.rect(-hw * t, -hh, hw * t * 2, hh * 2); break; }
    case "wave": { const n = 24, th = hh * 0.55; for (let i = 0; i <= n; i++) { const x = -hw + (i / n) * hw * 2; c[i ? "lineTo" : "moveTo"](x, Math.sin(i / n * Math.PI * 4) * (hh - th / 2) - th / 2); } for (let i = n; i >= 0; i--) { const x = -hw + (i / n) * hw * 2; c.lineTo(x, Math.sin(i / n * Math.PI * 4) * (hh - th / 2) + th / 2); } c.closePath(); break; }
    default: c.rect(-hw, -hh, hw * 2, hh * 2);
  }
}
const mk = (w, h) => Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
/** a shape or text entry as a canvas (pictures are decoded elsewhere). */
export function renderEntry(e) {
  if (e.k === "shape") {
    const a = SHAPE_ASPECT[e.s] || 1, h = 256, w = Math.round(h * a), pad = 4, cv = mk(w + pad * 2, h + pad * 2), g = cv.getContext("2d");
    g.translate(cv.width / 2, cv.height / 2); g.fillStyle = e.c; shapePath(g, e.s, w / 2, h / 2); g.fill(e.s === "ring" ? "evenodd" : "nonzero");
    return cv;
  }
  const px = 200, s = e.s || " ", css = (FONT_CSS[e.fo] || FONT_CSS.display)(px), m = mk(8, 8).getContext("2d");
  m.font = css; const w = Math.min(2000, Math.ceil(m.measureText(s).width)) + 24, cv = mk(w, px * 1.3), g = cv.getContext("2d");
  g.font = css; g.fillStyle = e.c; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(s, cv.width / 2, cv.height / 2 + px * 0.04);
  return cv;
}
/** a data URL (or blob) -> a canvas */
export async function decodeImage(d) {
  const blob = await (await fetch(d)).blob();
  const bmp = await createImageBitmap(blob), cv = mk(bmp.width, bmp.height);
  cv.getContext("2d").drawImage(bmp, 0, 0); bmp.close?.();
  return cv;
}

// ---------------------------------------------------------------- body paint and patterns (canvas 2-D)
const MARGIN = 4;   // paint a few pixels past each region so filtering at its edge never shows the transparent gap
function eachRegion(c, fn) {
  for (const k of ["R", "L", "T"]) {
    const r = REGION[k]; c.save(); c.beginPath(); c.rect(r.x - MARGIN, r.y - MARGIN, r.w + MARGIN * 2, r.h + MARGIN * 2); c.clip();
    c.translate(r.x, r.y); fn(k, r.w, r.h); c.restore();
  }
}
const sx = (view, s, w) => (view === "L" ? (1 - s) * w : s * w);   // s = 0 tail .. 1 nose along the car, in each view's own pixels
function paintPattern(c, p) {
  const a = p.a;
  eachRegion(c, (view, w, h) => {
    c.fillStyle = p.c;
    const side = view !== "T";
    if (p.k === "stripe") {
      if (!side) { const hw = (0.04 + a * 0.2) * LIV.sc; c.fillRect(-MARGIN, h / 2 - hw, w + MARGIN * 2, hw * 2); }
    } else if (p.k === "twin") {
      if (!side) { const hw = (0.012 + a * 0.05) * LIV.sc, off = (0.07 + a * 0.06) * LIV.sc; for (const sg of [-1, 1]) c.fillRect(-MARGIN, h / 2 + sg * off - hw, w + MARGIN * 2, hw * 2); }
    } else if (p.k === "band") {
      if (side) { const hh = (0.02 + a * 0.12) * LIV.sc, cy = h * 0.52; c.fillRect(-MARGIN, cy - hh, w + MARGIN * 2, hh * 2); }
    } else if (p.k === "fade") {
      const g = c.createLinearGradient(sx(view, 1, w), 0, sx(view, 0, w), 0), t = 1 - 0.1 - a * 0.9;
      g.addColorStop(0, p.c); g.addColorStop(Math.max(0.001, Math.min(0.999, 1 - t)), p.c2); g.addColorStop(1, p.c2);
      c.fillStyle = g; c.fillRect(-MARGIN, -MARGIN, w + MARGIN * 2, h + MARGIN * 2);
    } else if (p.k === "nose") {
      const len = (0.15 + a * 0.45) * w, x0 = view === "L" ? -MARGIN : w - len;
      c.fillRect(x0, -MARGIN, len + MARGIN, h + MARGIN * 2);
    } else if (p.k === "diag") {
      const bw = (0.05 + a * 0.3) * w, cx = w * 0.5, sl = h * 0.5, dir = view === "L" ? -1 : 1;
      c.beginPath(); c.moveTo(cx - bw / 2 - dir * sl, h + MARGIN); c.lineTo(cx + bw / 2 - dir * sl, h + MARGIN); c.lineTo(cx + bw / 2 + dir * sl, -MARGIN); c.lineTo(cx - bw / 2 + dir * sl, -MARGIN); c.closePath(); c.fill();
    }
  });
}
/** the paint layer (everything under the decals) on the full-resolution canvas */
export function paintBase(ctx, design) {
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, LIV.size, LIV.size);
  if (design.base.mode === "solid") { ctx.fillStyle = design.base.c; eachRegion(ctx, (v, w, h) => ctx.fillRect(-MARGIN, -MARGIN, w + MARGIN * 2, h + MARGIN * 2)); }
  if (design.pat.k !== "none") paintPattern(ctx, design.pat);
}

// ---------------------------------------------------------------- the atlas (as the rally designer's)
export function packAtlas(images, pad = 4, scale = 1) {
  if (!images.length) return null;
  for (let attempt = 0; attempt < 12; attempt++) {
    const items = images.map((im, i) => ({ i, w: Math.max(1, Math.round(im.width * scale)), h: Math.max(1, Math.round(im.height * scale)) })).sort((a, b) => b.h - a.h);
    let x = 0, y = 0, rowH = 0, Wd = 0, ok = true;
    const pos = new Array(images.length);
    for (const it of items) {
      if (it.w + 2 * pad > MAX_ATLAS) { ok = false; break; }
      if (x + it.w + 2 * pad > MAX_ATLAS) { x = 0; y += rowH; rowH = 0; }
      pos[it.i] = [x + pad, y + pad, it.w, it.h];
      x += it.w + 2 * pad; rowH = Math.max(rowH, it.h + 2 * pad); Wd = Math.max(Wd, x);
    }
    const H = y + rowH;
    if (ok && H <= MAX_ATLAS) {
      const cw = Math.max(Wd, 2), ch = Math.max(H, 2), canvas = mk(cw, ch), g = canvas.getContext("2d");
      g.imageSmoothingQuality = "high";
      images.forEach((im, i) => g.drawImage(im, pos[i][0], pos[i][1], pos[i][2], pos[i][3]));
      return { canvas, scale, rects: pos.map(([px, py, w, h]) => [px / cw, py / ch, (px + w) / cw, (py + h) / ch]) };
    }
    scale *= 0.85;
  }
  throw new Error("these pictures do not fit one atlas");
}
/** a Texture for the projector shader from a canvas (premultiplied alpha, trilinear, no flip: row 0 = top) */
export function atlasTexture(src, renderer) {
  const t = new THREE.Texture(src);
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.premultiplyAlpha = true;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.anisotropy = renderer ? Math.min(4, renderer.capabilities.getMaxAnisotropy()) : 4; t.needsUpdate = true;
  return t;
}
export const blobToBase64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
/** sniff a File's first bytes: "png" | "jpeg" | "webp" | null (SVG, GIF and everything else is refused) */
export async function sniffImage(file) {
  const b = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const s = (o, t) => [...t].every((ch, i) => b[o + i] === ch.charCodeAt(0));
  if (b[0] === 0x89 && s(1, "PNG")) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (s(0, "RIFF") && s(8, "WEBP")) return "webp";
  return null;
}
/** a picture file as a small data URL for the design JSON: <= MAX_IMAGE_SIDE px, <= MAX_IMG_CHARS characters. -> { d, canvas } */
export async function imageFromFile(file) {
  const bmp = await createImageBitmap(file);
  const alpha = file.type !== "image/jpeg";
  for (const side of [MAX_IMAGE_SIDE, 256, 192, 128, 96, 64]) {
    const k = Math.min(1, side / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
    let cur = bmp, cw = bmp.width, ch = bmp.height;
    while (cw > w * 2 || ch > h * 2) {                                    // halving steps keep it sharp
      const nw = Math.max(w, Math.floor(cw / 2)), nh = Math.max(h, Math.floor(ch / 2)), c = mk(nw, nh), g = c.getContext("2d");
      g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, nw, nh); cur = c; cw = nw; ch = nh;
    }
    const cv = mk(w, h), g = cv.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, w, h);
    const tries = alpha ? [cv.toDataURL("image/webp", 0.88), cv.toDataURL("image/png")] : [cv.toDataURL("image/jpeg", 0.88), cv.toDataURL("image/webp", 0.85)];
    const d = tries.find((u) => /^data:image\/(png|webp|jpeg);base64,/.test(u) && u.length <= MAX_IMG_CHARS);
    if (d) { bmp.close?.(); return { d, canvas: cv }; }
  }
  bmp.close?.();
  throw new Error("That picture is too detailed to keep (a livery stores its pictures in about 100 KB each). Try a simpler one.");
}

// ---------------------------------------------------------------- the baker: decals + paint -> the sheet, on the GPU
const GL_VERT = `varying vec3 vP; varying vec3 vN;
void main() { vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const GL_FRAG = `
uniform float uN; uniform vec4 uM[${4 * MAX_DECALS}]; uniform vec4 uP[${MAX_DECALS / 4}]; uniform sampler2D uTex;
varying vec3 vP; varying vec3 vN;
void main() {
  vec4 acc = vec4(0.0);
  vec3 N0 = normalize(vN), Dx = dFdx(vP), Dy = dFdy(vP);
  for (int i = 0; i < ${MAX_DECALS}; i++) {
    if (float(i) >= uN) break;
    vec4 r0 = uM[4 * i], r1 = uM[4 * i + 1], r2 = uM[4 * i + 2], rc = uM[4 * i + 3];
    float pr = uP[i / 4][i - 4 * (i / 4)];
    float mir = step(20.0, pr); pr -= 20.0 * mir;
    float flp = step(10.0, pr); pr -= 10.0 * flp;
    for (int k = 0; k < 2; k++) {
      if (k == 1 && mir < 0.5) break;
      vec3 P = vP, N = N0, Gx = Dx, Gy = Dy;
      if (k == 1) { P.z = -P.z; N.z = -N.z; Gx.z = -Gx.z; Gy.z = -Gy.z; }       // the other side of the car
      vec3 l = vec3(dot(r0.xyz, P) + r0.w, dot(r1.xyz, P) + r1.w, dot(r2.xyz, P) + r2.w);
      if (abs(l.x) > 0.5 || abs(l.y) > 0.5 || abs(l.z) > 1.0) continue;         // outside the box
      float fc = smoothstep(0.38, 0.72, dot(N, normalize(r2.xyz)));               // facing the projector
      if (fc <= 0.0) continue;
      float sgx = ((flp > 0.5) != (k == 1)) ? -1.0 : 1.0;
      vec2 uv = vec2(0.5 + sgx * l.x, 0.5 - l.y);
      vec2 gx = vec2(sgx * dot(r0.xyz, Gx), -dot(r1.xyz, Gx)) * (rc.zw - rc.xy);
      vec2 gy = vec2(sgx * dot(r0.xyz, Gy), -dot(r1.xyz, Gy)) * (rc.zw - rc.xy);
      vec4 t = textureGrad(uTex, mix(rc.xy, rc.zw, uv), gx, gy);                // premultiplied
      float w = pr * fc;
      acc = vec4(acc.rgb * (1.0 - t.a * w) + t.rgb * w, acc.a * (1.0 - t.a * w) + t.a * w);
    }
  }
  gl_FragColor = acc;
}`;
const DUMMY = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1); DUMMY.needsUpdate = true;
const B = liveryFit(new THREE.Vector3(0, 0, 0)), K = liveryFit(new THREE.Vector3(1, 1, 1)).sub(B);

export class Baker {
  /** renderer: the page's WebGLRenderer; parts: the car's { g, name } (the paintable ones are used) */
  constructor(renderer, parts) {
    this.R = renderer;
    this.rt = new THREE.WebGLRenderTarget(LIV.size, LIV.size, { depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
    this.rt.texture.colorSpace = THREE.SRGBColorSpace; this.rt.texture.anisotropy = 8;
    this.U = { uN: { value: 0 }, uM: { value: Array.from({ length: 4 * MAX_DECALS }, () => new THREE.Vector4()) }, uP: { value: Array.from({ length: MAX_DECALS / 4 }, () => new THREE.Vector4()) }, uTex: { value: DUMMY } };
    const mat = new THREE.ShaderMaterial({ uniforms: this.U, vertexShader: GL_VERT, fragmentShader: GL_FRAG, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor });
    this.scene = new THREE.Scene();
    for (const p of parts) {
      if (!(p.name === "F1_Livery" || p.name.startsWith("LIVW_"))) continue;
      const m = new THREE.Mesh(p.g, mat); m.position.copy(B); m.scale.copy(K); m.frustumCulled = false; m.matrixAutoUpdate = true; this.scene.add(m);
    }
    this.baseTex = new THREE.CanvasTexture(mk(LIV.size, LIV.size));
    this.baseTex.colorSpace = THREE.SRGBColorSpace; this.baseTex.flipY = false; this.baseTex.premultiplyAlpha = true; this.baseTex.generateMipmaps = false; this.baseTex.minFilter = THREE.LinearFilter;
    this.quad = new THREE.Scene();
    this.quad.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({ uniforms: { map: { value: this.baseTex } }, depthTest: false, depthWrite: false,
      vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", fragmentShader: "uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = texture2D(map, vUv); }" })));
    this.qcam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    // the three sheet cameras of the template (livery.js buildTemplate), with top and bottom swapped: the target's first row is the sheet's first row
    const cams = [
      { v: "R", box: [LIV.x0, LIV.x1, LIV.y0, LIV.y1], pos: [0, 0, 10], up: [0, 1, 0], y: LIV.right, h: HS },
      { v: "L", box: [-LIV.x1, -LIV.x0, LIV.y0, LIV.y1], pos: [0, 0, -10], up: [0, 1, 0], y: LIV.left, h: HS },
      { v: "T", box: [LIV.x0, LIV.x1, -LIV.z1, -LIV.z0], pos: [0, 10, 0], up: [0, 0, -1], y: LIV.top, h: HT },
    ];
    this.views = cams.map((c) => { const cam = new THREE.OrthographicCamera(...c.box, 0.1, 30); cam.position.set(...c.pos); cam.up.set(...c.up); cam.lookAt(0, 0, 0); cam.updateMatrixWorld(); return { cam, y: c.y, h: Math.round(c.h) }; });
    this.dirtyBase = true;
  }
  get texture() { return this.rt.texture; }
  /** layers: [{p, n, r, w, h, d, o, f, m, a:[u0,v0,u1,v1]}], tex: the atlas texture */
  setDecals(layers, tex) {
    const n = Math.min(layers.length, MAX_DECALS), M = this.U.uM.value, P = this.U.uP.value;
    if (!n || !tex) { this.U.uN.value = 0; this.U.uTex.value = DUMMY; return; }
    const ex = new THREE.Vector3(), ey = new THREE.Vector3(), ez = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const d = layers[i];
      decalBasis(d.n, d.r, ex, ey, ez); c.set(d.p[0], d.p[1], d.p[2]);
      M[4 * i].set(ex.x / d.w, ex.y / d.w, ex.z / d.w, -ex.dot(c) / d.w);
      M[4 * i + 1].set(ey.x / d.h, ey.y / d.h, ey.z / d.h, -ey.dot(c) / d.h);
      M[4 * i + 2].set(ez.x / d.d, ez.y / d.d, ez.z / d.d, -ez.dot(c) / d.d);
      M[4 * i + 3].set(d.a[0], d.a[1], d.a[2], d.a[3]);
      P[i >> 2].setComponent(i & 3, Math.max(0.001, d.o) + (d.f ? 10 : 0) + (d.m ? 20 : 0));
    }
    this.U.uTex.value = tex; this.U.uN.value = n;
  }
  /** redraw the paint + pattern layer from the design (the canvas texture re-uploads on the next bake) */
  setPaint(design) { paintBase(this.baseTex.image.getContext("2d"), design); this.baseTex.needsUpdate = true; }
  /** render the sheet into the target */
  bake() {
    const R = this.R, rt = this.rt, prevRT = R.getRenderTarget(), prevAuto = R.autoClear, prevClear = R.getClearColor(new THREE.Color()), prevAlpha = R.getClearAlpha();
    R.autoClear = false; R.setClearColor(0x000000, 0);
    rt.scissorTest = false; rt.viewport.set(0, 0, LIV.size, LIV.size); R.setRenderTarget(rt); R.clear(true, true, false);
    R.render(this.quad, this.qcam);                                                                  // the paint
    if (this.U.uN.value > 0) {
      rt.scissorTest = true;
      for (const v of this.views) {
        const w = Math.round((LIV.x1 - LIV.x0) * LIV.sc);
        rt.viewport.set(LIV.ox, v.y, w, v.h); rt.scissor.set(LIV.ox, v.y, w, v.h); R.setRenderTarget(rt);
        R.clear(false, true, false); R.render(this.scene, v.cam);                                    // the decals, drawn over it
      }
      rt.scissorTest = false;
    }
    R.setRenderTarget(prevRT); R.autoClear = prevAuto; R.setClearColor(prevClear, prevAlpha);
  }
  /** the baked sheet as a canvas of straight (non-premultiplied) pixels, ready for PNG */
  toCanvas() {
    const S = LIV.size, buf = new Uint8Array(S * S * 4);
    this.R.readRenderTargetPixels(this.rt, 0, 0, S, S, buf);
    const cv = mk(S, S), g = cv.getContext("2d"), img = g.createImageData(S, S), d = img.data;
    for (let i = 0; i < buf.length; i += 4) {
      const a = buf[i + 3];
      if (!a) continue;
      if (a === 255) { d[i] = buf[i]; d[i + 1] = buf[i + 1]; d[i + 2] = buf[i + 2]; d[i + 3] = 255; continue; }
      const k = 255 / a; d[i] = Math.min(255, Math.round(buf[i] * k)); d[i + 1] = Math.min(255, Math.round(buf[i + 1] * k)); d[i + 2] = Math.min(255, Math.round(buf[i + 2] * k)); d[i + 3] = a;
    }
    g.putImageData(img, 0, 0);
    return cv;
  }
  /** the PNG to upload: try the full sheet, then progressively halve it to respect the upload limit. -> { blob, size } */
  async toPNG(limit = 256 * 1024) {
    let cv = this.toCanvas();
    for (const size of [LIV.size, 1024, 512]) {
      if (size !== LIV.size) { const s = mk(size, size); s.getContext("2d").drawImage(cv, 0, 0, size, size); cv = s; }
      const blob = await new Promise((res) => cv.toBlob(res, "image/png"));
      if (blob && blob.size <= limit) return { blob, size };
      if (size === 512) throw new Error(`This design is too detailed to fit in 256 KB as a PNG (${Math.round((blob?.size || 0) / 1024)} KB at 512 x 512). Use fewer or simpler pictures.`);
    }
  }
  dispose() { this.rt.dispose(); this.baseTex.dispose(); }
}

/** Make a design from stored JSON safe to edit (fills defaults; the server already validated it). */
export function normalise(doc) {
  const d = defaultDesign();
  if (doc && typeof doc === "object") {
    Object.assign(d.base, doc.base || {}); Object.assign(d.pat, doc.pat || {});
    if (doc.v === 2) {     // a first-version (v1) design kept its decals in another form: only its paint carries over
      d.images = (Array.isArray(doc.images) ? doc.images : []).slice(0, MAX_IMAGES);
      d.decals = (Array.isArray(doc.decals) ? doc.decals : []).slice(0, MAX_DECALS);
    }
  }
  return d;
}
