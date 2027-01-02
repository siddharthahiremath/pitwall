// PITWALL: the Grand Prix Customizer (customizer.html; it was the livery designer), a clone of the rally designer (rally/livery.js): a 3-D preview of the car,
// pictures / shapes / text as decals you place by clicking and dragging on the car, resize, rotate, flip, mirror and layer, with
// on-car handles. Where the rally projects decals live in the car's paint shader, the Grand Prix paints one 1024 x 1024 sheet
// (js/three/livery.js), so Save BAKES the decals and the paint into that sheet (three/livery_design.js: a GPU pass through the
// sheet's own three cameras, which is also what the preview shows), uploads it as the usual livery PNG (POST /api/my/livery) and
// keeps the editable design beside it (/api/my/livery/design, livery_design.py). The race just loads the PNG.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { carModel, buildTemplate } from "./three/livery.js";
import { novaPreviewMats } from "./three/nova.js";
import * as D from "./three/livery_design.js";
import * as C from "/js/ui/components.js";
import { S as race, local } from "./store.js";
import { openLiveryUpload } from "./ui/livery-upload.js";
import { liveryApi as api, uploadPNG } from "./ui/livery-api.js";
import { esc } from "/js/fmt.js";

const $ = (s, el = document) => el.querySelector(s);
const Q = new URLSearchParams(location.search);
const MAX_DECALS = D.MAX_DECALS;

// ---------------------------------------------------------------- network (the same token and helper as the site)
race.api = String(window.PITWALL_API || "").replace(/\/$/, "");

// ---------------------------------------------------------------- state
// images: [{id, e, canvas, w, h, thumb}] (what the decals show; e is the entry saved in the design: a picture, shape or text);
// layers: [{img, p, n, r, w, h, d, o, f, m}] bottom to top (the rally designer's decals, in the NOVA car frame)
const S = { images: [], layers: [], sel: -1, nid: 0, undo: [], redo: [], hasLivery: false, stale: false, saved: "", busy: false, base: { mode: "team", c: "#c8ccd2" }, pat: { k: "none", c: "#ffffff", c2: "#111111", a: 0.5 } };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const editable = (im) => im.e.k !== "img";
const imgOf = (l) => S.images.find((x) => x.id === l.img);
// Removed images can still belong to undo history, but never to a save or import quota.
const activeImages = () => [...new Set(S.layers.map(imgOf))].filter(Boolean);
const snap = () => JSON.stringify({ layers: S.layers, ed: activeImages().filter(editable).map((i) => [i.id, i.e]), base: S.base, pat: S.pat });
S.saved = snap();

// ---------------------------------------------------------------- scene
const canvas = $("#gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: Q.has("test") });
renderer.setClearColor(0x000000, 0);          // the page's own gradient shows behind the car
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
{ const pm = new THREE.PMREMGenerator(renderer); scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; pm.dispose(); }
const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(4, 8, 5); scene.add(sun);
const fill = new THREE.DirectionalLight(0xbfd4ff, 0.5); fill.position.set(-7, 4, -6); scene.add(fill);
const ground = new THREE.Mesh(new THREE.CircleGeometry(15, 64), new THREE.MeshStandardMaterial({ color: 0x232a35, roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.position.set(-0.1, -0.002, 0); scene.add(ground);
const grid = new THREE.GridHelper(30, 30, 0x3a4352, 0x2b323e); grid.position.set(-0.1, 0.002, 0); scene.add(grid);
const blob = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
blob.rotation.x = -Math.PI / 2; blob.scale.set(3.2, 1.4, 1); blob.position.set(-0.1, 0.006, 0); scene.add(blob);

const TARGET = new THREE.Vector3(-0.1, 0.45, 0);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.12;
controls.minDistance = 2.8; controls.maxDistance = 17; controls.maxPolarAngle = Math.PI * 0.52; controls.target.copy(TARGET);
controls.addEventListener("change", () => invalidate());

const VIEWS = { front: [8.2, 2.7, -4.4], left: [-0.1, 1.7, -10.2], right: [-0.1, 1.7, 10.2], rear: [-8.4, 2.7, 4.4], top: [-0.5, 11.6, 0] };
function setView(k) {
  camera.position.set(...VIEWS[k]); camera.up.set(0, 1, 0);
  controls.target.copy(TARGET); camera.lookAt(controls.target); controls.update(); invalidate();
}

let parts = [], carGroup = null, allMeshes = [], bodyMeshes = [], bk = null, teamColor = "#ff2d55";
async function buildCar() {
  parts = await carModel();
  carGroup = new THREE.Group(); scene.add(carGroup);
  bk = new D.Baker(renderer, parts);
  for (const p of parts) {
    const m = new THREE.Mesh(p.g, new THREE.MeshBasicMaterial()); m.userData.p = p; m.userData.paint = p.name === "F1_Livery" || p.name.startsWith("LIVW_"); carGroup.add(m);
  }
  allMeshes = [...carGroup.children]; bodyMeshes = allMeshes.filter((m) => m.userData.paint);
  retint(teamColor);
  bk.setPaint(S); markBake();
}
/** the preview material set for a team colour (the livery map is the baked sheet) */
function retint(c) {
  teamColor = c;
  const matOf = novaPreviewMats(c, bk.texture);
  for (const m of allMeshes) m.material = matOf(m.userData.p);
  invalidate();
}

// ---------------------------------------------------------------- render on demand
let dirty = true, bakeDirty = true;
function invalidate() { dirty = true; }
function markBake() { bakeDirty = true; dirty = true; }
function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h;
  camera.fov = w / h < 0.9 ? 52 : 36; camera.updateProjectionMatrix(); invalidate();
}
addEventListener("resize", resize);
let frames = 0;
function loop() {
  requestAnimationFrame(loop);
  if (controls.update()) dirty = true;
  if (!dirty) return;
  dirty = false;
  if (bakeDirty && bk) { bakeDirty = false; bk.bake(); }
  renderer.render(scene, camera);
  drawOverlay();
  frames++;
}

// ---------------------------------------------------------------- the atlas the bake projects from
let atlas = null;           // {tex, rects: Map(imgId -> [x0,y0,x1,y1])}
function rebuildAtlas() {
  atlas?.tex.dispose(); atlas = null;
  const used = activeImages();
  if (used.length) {
    const pk = D.packAtlas(used.map((i) => i.canvas));
    atlas = { tex: D.atlasTexture(pk.canvas, renderer), rects: new Map(used.map((im, k) => [im.id, pk.rects[k]])) };
  }
  pushDecals();
}
function pushDecals() {
  if (!bk) return;
  if (!atlas || !S.layers.length) bk.setDecals([], null);
  else bk.setDecals(S.layers.map((l) => ({ ...l, a: atlas.rects.get(l.img) })), atlas.tex);
  markBake(); syncButtons();
}
function paintChanged() { bk?.setPaint(S); markBake(); }

// ---------------------------------------------------------------- undo
let lastKey = "", lastAt = 0;
function pushUndo(key = "") {
  const now = performance.now();
  if (key && key === lastKey && now - lastAt < 900) { lastAt = now; return; }
  lastKey = key; lastAt = now;
  S.undo.push({ s: snap(), sel: S.sel }); if (S.undo.length > 60) S.undo.shift();
  S.redo.length = 0; syncButtons();
}
function apply(s) {
  const o = JSON.parse(s);
  S.layers = o.layers; S.base = o.base; S.pat = o.pat;
  for (const [id, e] of o.ed) { const im = S.images.find((i) => i.id === id); if (im) { im.e = e; refreshEntry(im); } }
  syncPaintUI(); paintChanged();
}
function restore(entry) {
  apply(entry.s); S.sel = Math.min(entry.sel, S.layers.length - 1);
  rebuildAtlas(); renderList(); syncProps(); syncButtons();
}
function undo() { if (!S.undo.length) return; S.redo.push({ s: snap(), sel: S.sel }); restore(S.undo.pop()); lastKey = ""; }
function redo() { if (!S.redo.length) return; S.undo.push({ s: snap(), sel: S.sel }); restore(S.redo.pop()); lastKey = ""; }

// ---------------------------------------------------------------- picking on the car
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), _n = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _bc = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Vector3();
function setRay(x, y) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  camera.updateMatrixWorld(); ray.setFromCamera(ndc, camera);
}
/** the first thing the ray hits on the car; null unless it is body paint (glass, tyres, the driver and the rest take no decals) */
function surface() {
  if (!carGroup) return null;
  const hit = ray.intersectObjects(allMeshes, false)[0];
  if (!hit || !hit.object.userData.paint) return null;
  const mesh = hit.object, g = mesh.geometry, nat = g.attributes.normal, f = hit.face, pos = g.attributes.position;
  _q.copy(hit.point); mesh.worldToLocal(_q);
  _a.fromBufferAttribute(pos, f.a); _b.fromBufferAttribute(pos, f.b); _c.fromBufferAttribute(pos, f.c);
  THREE.Triangle.getBarycoord(_q, _a, _b, _c, _bc);
  _n.set(0, 0, 0);
  for (const [i, w] of [[f.a, _bc.x], [f.b, _bc.y], [f.c, _bc.z]]) _n.x += nat.getX(i) * w, _n.y += nat.getY(i) * w, _n.z += nat.getZ(i) * w;
  if (_n.lengthSq() < 1e-6) _n.copy(f.normal);
  _n.applyMatrix3(_m3.getNormalMatrix(mesh.matrixWorld)).normalize();
  if (_n.dot(ray.ray.direction) > 0) _n.negate();
  return { p: hit.point.clone(), n: _n.clone(), mesh };
}
/** which layer (topmost first) has paint at this car-frame point/normal; -1 for none */
function layerAt(p, n) {
  for (let i = S.layers.length - 1; i >= 0; i--) {
    const l = S.layers[i];
    for (let k = 0; k < (l.m ? 2 : 1); k++) {
      const P = k ? [p.x, p.y, -p.z] : [p.x, p.y, p.z], N = k ? [n.x, n.y, -n.z] : [n.x, n.y, n.z];
      const { ex, ey, ez } = D.decalBasis(l.n, l.r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
      const d = [P[0] - l.p[0], P[1] - l.p[1], P[2] - l.p[2]];
      const lx = (d[0] * ex.x + d[1] * ex.y + d[2] * ex.z) / l.w, ly = (d[0] * ey.x + d[1] * ey.y + d[2] * ey.z) / l.h, lz = (d[0] * ez.x + d[1] * ez.y + d[2] * ez.z) / l.d;
      if (Math.abs(lx) <= 0.5 && Math.abs(ly) <= 0.5 && Math.abs(lz) <= 1 && N[0] * ez.x + N[1] * ez.y + N[2] * ez.z > 0.5) return i;
    }
  }
  return -1;
}
function place(l, s) {
  l.p = [+s.p.x.toFixed(4), +s.p.y.toFixed(4), +s.p.z.toFixed(4)];
  l.n = [+s.n.x.toFixed(5), +s.n.y.toFixed(5), +s.n.z.toFixed(5)];
}

// ---------------------------------------------------------------- the selection overlay (outline + handles)
const ov = $("#ov");
ov.innerHTML = `<polygon class="lv__outline" points=""/><line class="lv__stem" x1="0" y1="0" x2="0" y2="0"/><circle class="lv__grip" r="8" data-h="scale"/><circle class="lv__grip lv__grip--rot" r="8" data-h="rot"/>`;
const [oPoly, oStem, hScale, hRot] = ov.children;
const _v = new THREE.Vector3();
function toScreen(x, y, z) {
  _v.set(x, y, z).project(camera);
  const r = canvas.getBoundingClientRect();
  return [r.left + (_v.x * 0.5 + 0.5) * r.width, r.top + (-_v.y * 0.5 + 0.5) * r.height, _v.z];
}
const frameOf = (l) => D.decalBasis(l.n, l.r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
function corner(l, fr, sx, sy, lift = 0.012) {
  return [l.p[0] + fr.ex.x * l.w * 0.5 * sx + fr.ey.x * l.h * 0.5 * sy + fr.ez.x * lift,
    l.p[1] + fr.ex.y * l.w * 0.5 * sx + fr.ey.y * l.h * 0.5 * sy + fr.ez.y * lift,
    l.p[2] + fr.ex.z * l.w * 0.5 * sx + fr.ey.z * l.h * 0.5 * sy + fr.ez.z * lift];
}
function drawOverlay() {
  const l = S.layers[S.sel];
  ov.style.display = l ? "" : "none";
  if (!l) return;
  const fr = frameOf(l);
  const pts = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([sx, sy]) => toScreen(...corner(l, fr, sx, sy)));
  oPoly.setAttribute("points", pts.map((p) => p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" "));
  const ctr = toScreen(l.p[0] + fr.ez.x * 0.012, l.p[1] + fr.ez.y * 0.012, l.p[2] + fr.ez.z * 0.012);
  const top = toScreen(...corner(l, fr, 0, 1)), br = pts[2];
  const dx = top[0] - ctr[0], dy = top[1] - ctr[1], len = Math.hypot(dx, dy) || 1;
  const rx = top[0] + (dx / len) * 34, ry = top[1] + (dy / len) * 34;
  oStem.setAttribute("x1", top[0]); oStem.setAttribute("y1", top[1]); oStem.setAttribute("x2", rx); oStem.setAttribute("y2", ry);
  hScale.setAttribute("cx", br[0]); hScale.setAttribute("cy", br[1]);
  hRot.setAttribute("cx", rx); hRot.setAttribute("cy", ry);
  const toCam = _a.copy(camera.position).sub(_b.set(...l.p)).normalize();
  ov.classList.toggle("lv--away", toCam.dot(fr.ez) < 0.05);
}

// ---------------------------------------------------------------- pointer: move a decal, or orbit
let drag = null;
const MOVE_PX = 5;
canvas.addEventListener("pointerdown", (e) => {
  if (e.button > 0 || !carGroup) return;
  setRay(e.clientX, e.clientY);
  const s = surface();
  const hitLayer = s ? layerAt(s.p, s.n) : -1;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, layer: hitLayer, s, took: false };
  if (hitLayer >= 0) {
    if (S.sel !== hitLayer) select(hitLayer);
    pushUndo(); drag.took = true; controls.enabled = false;
    canvas.setPointerCapture(e.pointerId); canvas.classList.add("lv--drag");
  }
}, true);
canvas.addEventListener("pointermove", (e) => {
  if (!drag) {
    if (carGroup && e.pointerType === "mouse") { setRay(e.clientX, e.clientY); const s = surface(); canvas.classList.toggle("lv--hit", !!s && layerAt(s.p, s.n) >= 0); }
    return;
  }
  if (e.pointerId !== drag.id) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > MOVE_PX) drag.moved = true;
  if (drag.took && drag.moved) {
    setRay(e.clientX, e.clientY);
    const s = surface();
    if (s) { place(S.layers[S.sel], s); pushDecals(); syncProps(); }
  }
});
function endDrag(e) {
  if (!drag || (e && e.pointerId !== drag.id)) return;
  const d = drag; drag = null; controls.enabled = true; canvas.classList.remove("lv--drag");
  if (!d.moved && !d.took && e && e.type === "pointerup") {          // a click: put the selected decal here, or deselect
    if (d.s && S.sel >= 0) { pushUndo(); place(S.layers[S.sel], d.s); pushDecals(); syncProps(); }
    else if (!d.s) select(-1);
  }
  invalidate();
}
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);
canvas.addEventListener("wheel", (e) => {              // the wheel resizes the selected decal while the pointer is over it
  if (S.sel < 0 || !carGroup) return;
  setRay(e.clientX, e.clientY);
  const s = surface();
  if (!s || layerAt(s.p, s.n) !== S.sel) return;
  e.preventDefault(); e.stopImmediatePropagation();
  pushUndo("wheel"); scaleLayer(S.layers[S.sel], Math.exp(-e.deltaY * 0.0015)); pushDecals(); syncProps();
}, { capture: true, passive: false });

function scaleLayer(l, k) {
  const w = clamp(l.w * k, 0.03, 3), f = w / l.w;
  l.w = +w.toFixed(4); l.h = +clamp(l.h * f, 0.02, 4).toFixed(4);
}

// handles
let hd = null;
ov.addEventListener("pointerdown", (e) => {
  const h = e.target.dataset?.h, l = S.layers[S.sel];
  if (!h || !l) return;
  e.preventDefault(); e.stopPropagation();
  const c = toScreen(...l.p);
  pushUndo();
  hd = { kind: h, id: e.pointerId, cx: c[0], cy: c[1], d0: Math.hypot(e.clientX - c[0], e.clientY - c[1]) || 1, w0: l.w, h0: l.h };
  controls.enabled = false;
  addEventListener("pointermove", onHandleMove); addEventListener("pointerup", endHandle); addEventListener("pointercancel", endHandle);   // (on window: the handle is small and the pointer leaves it)
});
function onHandleMove(e) {
  if (!hd || e.pointerId !== hd.id) return;
  const l = S.layers[S.sel]; if (!l) return;
  if (hd.kind === "scale") {
    const k = Math.hypot(e.clientX - hd.cx, e.clientY - hd.cy) / hd.d0;
    l.w = +clamp(hd.w0 * k, 0.03, 3).toFixed(4); l.h = +clamp(hd.h0 * k, 0.02, 4).toFixed(4);
  } else {
    // turn the picture until its "up" points at the pointer on screen
    const c = toScreen(...l.p);
    const aim = Math.atan2(e.clientY - hd.cy, e.clientX - hd.cx);
    const up = (r) => { const f = D.decalBasis(l.n, r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()), t = toScreen(l.p[0] + f.ey.x * 0.2, l.p[1] + f.ey.y * 0.2, l.p[2] + f.ey.z * 0.2); return Math.atan2(t[1] - c[1], t[0] - c[0]); };
    const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const a0 = up(l.r), sign = Math.sign(norm(up(l.r + 0.05) - a0)) || 1;
    l.r = +(l.r + sign * norm(aim - a0)).toFixed(4);
    l.r = Math.atan2(Math.sin(l.r), Math.cos(l.r));
  }
  pushDecals(); syncProps();
}
function endHandle(e) {
  if (hd && e.pointerId === hd.id) { hd = null; controls.enabled = true; removeEventListener("pointermove", onHandleMove); removeEventListener("pointerup", endHandle); removeEventListener("pointercancel", endHandle); }
}

// ---------------------------------------------------------------- layers
function select(i) { S.sel = i; renderList(); syncProps(); invalidate(); }
const sizeLabel = (l) => Math.round(l.w * 100) + " cm";
function renderList() {
  const list = $("#list");
  list.innerHTML = S.layers.map((l, i) => ({ l, i, im: imgOf(l) })).reverse().map(({ l, i, im }) =>
    `<button class="lv__item" role="option" data-i="${i}" aria-selected="${i === S.sel}"><img alt="" src="${im ? im.thumb : ""}"><span><b>${esc(im ? im.e.name : "Image")}</b><small>${sizeLabel(l)}${l.m ? " · mirrored" : ""}</small></span><span class="tag">${i + 1}</span></button>`).join("");
  $("#count").textContent = S.layers.length + " / " + MAX_DECALS;
  $("#add").disabled = $("#add-text").disabled = S.layers.length >= MAX_DECALS;
  syncButtons();
}
$("#list").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) select(+b.dataset.i); });
const isDirty = () => snap() !== S.saved;
const blank = () => !S.layers.length && S.base.mode === "team" && S.pat.k === "none";
function syncButtons() {
  $("#undo").disabled = !S.undo.length; $("#redo").disabled = !S.redo.length;
  $("#save").disabled = S.busy || (!!race.auth.user && !isDirty() && S.hasLivery && (!S.stale || blank()));
  $("#upng").disabled = S.busy;
  $("#save").textContent = race.auth.user ? "Save" : "Log in to save";
  $("#revert").disabled = !race.auth.user || S.busy; $("#clear").disabled = S.busy || (blank() && !S.hasLivery);
  setStatus();
}
function setStatus(msg, cls = "") {
  const el = $("#status");
  if (msg !== undefined) { el._m = msg; el._c = cls; }
  const m = el._m, dirty = isDirty();
  el.textContent = m || (!race.auth.user ? "Try it: sign in to keep and race it" : dirty ? "Unsaved changes" : S.hasLivery ? (S.stale ? "Uploaded PNG on your car" : "Saved: this is on your car") : "No livery yet");
  el.className = "lv__status " + (m ? el._c : !race.auth.user ? "warn" : dirty ? "warn" : S.hasLivery ? "ok" : "");
}
function syncProps() {
  const l = S.layers[S.sel], p = $("#props");
  p.hidden = !l || $("#tabs").querySelector('[aria-selected="true"]').dataset.t !== "decals";
  if (!l) return;
  const im = imgOf(l);
  $("#pname").textContent = im ? im.e.name : "Decal";
  const set = (id, v, txt) => { $("#" + id).value = v; $("#o-" + id).textContent = txt; };
  set("size", Math.round(l.w * 100), Math.round(l.w * 100) + " cm");
  set("rot", Math.round(l.r * 180 / Math.PI), Math.round(l.r * 180 / Math.PI) + "°");
  set("op", Math.round(l.o * 100), Math.round(l.o * 100) + "%");
  set("dep", Math.round(l.d * 100), Math.round(l.d * 100) + " cm");
  $("#flip").checked = !!l.f; $("#mirror").checked = !!l.m;
  const k = im?.e.k;
  $("#x-color").hidden = !(k === "shape" || k === "text"); $("#x-text").hidden = $("#x-font").hidden = k !== "text";
  if (k === "text") { if (document.activeElement !== $("#text")) $("#text").value = im.e.s; $("#font").value = im.e.fo; }
  if (k === "shape" || k === "text") syncSwatches($("#x-sw"), im.e.c);
  const row = $(`.lv__item[data-i="${S.sel}"] small`); if (row) row.textContent = sizeLabel(l) + (l.m ? " · mirrored" : "");
}
$("#size").addEventListener("input", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo("size"); scaleLayer(l, e.target.value / 100 / l.w); pushDecals(); syncProps(); });
$("#rot").addEventListener("input", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo("rot"); l.r = +(e.target.value * Math.PI / 180).toFixed(4); pushDecals(); syncProps(); });
$("#op").addEventListener("input", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo("op"); l.o = e.target.value / 100; pushDecals(); syncProps(); });
$("#dep").addEventListener("input", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo("dep"); l.d = e.target.value / 100; pushDecals(); syncProps(); });
$("#flip").addEventListener("change", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo(); l.f = e.target.checked ? 1 : 0; pushDecals(); });
$("#mirror").addEventListener("change", (e) => { const l = S.layers[S.sel]; if (!l) return; pushUndo(); l.m = e.target.checked ? 1 : 0; pushDecals(); renderList(); });
function move(delta) {
  const i = S.sel, j = i + delta;
  if (i < 0 || j < 0 || j >= S.layers.length) return;
  pushUndo(); [S.layers[i], S.layers[j]] = [S.layers[j], S.layers[i]]; S.sel = j; renderList(); pushDecals();
}
$("#up").addEventListener("click", () => move(1)); $("#down").addEventListener("click", () => move(-1));
function duplicate() {
  const l = S.layers[S.sel];
  if (!l || S.layers.length >= MAX_DECALS) return;
  pushUndo();
  const c = JSON.parse(JSON.stringify(l)); c.p = [c.p[0] + 0.05, c.p[1] - 0.05, c.p[2]];
  const im = imgOf(l);
  if (im && editable(im)) c.img = addEntry({ ...im.e }, im.canvas).id;      // a shape or text keeps its own settings
  S.layers.splice(S.sel + 1, 0, c); S.sel++; rebuildAtlas(); renderList(); syncProps();
}
function remove() {
  if (S.sel < 0) return;
  pushUndo(); S.layers.splice(S.sel, 1); S.sel = Math.min(S.sel, S.layers.length - 1);
  rebuildAtlas(); renderList(); syncProps();
}
$("#dup").addEventListener("click", duplicate); $("#del").addEventListener("click", remove);
$("#undo").addEventListener("click", undo); $("#redo").addEventListener("click", redo);
addEventListener("keydown", (e) => {
  if (C.modalOpen() || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== "range" && e.target.type !== "checkbox") return;
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); redo(); }
  else if ((e.ctrlKey || e.metaKey) && k === "d") { e.preventDefault(); duplicate(); }
  else if (k === "delete" || k === "backspace") { e.preventDefault(); remove(); }
  else if (k === "]") move(1); else if (k === "[") move(-1);
  else if (k === "escape") select(-1);
});
$("#views").addEventListener("click", (e) => { const b = e.target.closest("[data-v]"); if (b) setView(b.dataset.v); });
$("#paint").addEventListener("input", (e) => { if (bk) { retint(e.target.value); paintAcct(); } });

// ---------------------------------------------------------------- what the decals show: pictures in, shapes and text made
function thumbOf(cv) {
  const t = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), g = t.getContext("2d"), k = Math.min(64 / cv.width, 64 / cv.height);
  g.drawImage(cv, (64 - cv.width * k) / 2, (64 - cv.height * k) / 2, cv.width * k, cv.height * k);
  return t.toDataURL();
}
function addEntry(e, canvasOf) {
  const cv = canvasOf || (e.k === "img" ? null : D.renderEntry(e));
  const im = { id: ++S.nid, e, canvas: cv, w: cv.width, h: cv.height, thumb: thumbOf(cv) };
  S.images.push(im);
  return im;
}
/** a shape or text entry changed: draw it again (a text keeps its height, its width follows) */
function refreshEntry(im) {
  im.canvas = D.renderEntry(im.e); im.w = im.canvas.width; im.h = im.canvas.height; im.thumb = thumbOf(im.canvas);
  if (im.e.k === "text") im.e.name = (im.e.s || "Text").trim().slice(0, 24) || "Text";
  for (const l of S.layers) if (l.img === im.id) l.w = +clamp(l.h * im.w / im.h, 0.03, 6).toFixed(4);
}
/** a new decal on whatever part of the car the camera is looking at */
function newLayer(im, size = 0.5) {
  const big = Math.max(im.w, im.h), w = size * im.w / big, h = size * im.h / big;
  let s = null;
  if (carGroup) {
    const r = canvas.getBoundingClientRect();
    for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.55], [0.55, 0.5], [0.5, 0.42], [0.4, 0.5], [0.6, 0.6]]) {
      setRay(r.left + r.width * fx, r.top + r.height * fy); s = surface(); if (s) break;
    }
  }
  const l = { img: im.id, p: [0, 0.55, 0.9], n: [0, 0, 1], r: 0, w: +w.toFixed(4), h: +h.toFixed(4), d: 0.3, o: 1, f: 0, m: 0 };
  if (s) place(l, s);
  return l;
}
function addLayer(im, size, mirrored = false) {
  if (S.layers.length >= MAX_DECALS) return C.toast(`That's ${MAX_DECALS} decals, the most a car can carry.`, true);
  pushUndo();
  const layer = newLayer(im, size);
  if (mirrored) layer.m = 1;
  S.layers.push(layer); S.sel = S.layers.length - 1;
  rebuildAtlas(); renderList(); syncProps();
  return true;
}
async function importFiles(files) {
  const session = race.auth;
  for (const file of files) {
    if (S.layers.length >= MAX_DECALS) { C.toast(`That's ${MAX_DECALS} decals, the most a car can carry.`, true); break; }
    try {
      if (file.size > 20_000_000) throw new Error("That file is too big (20 MB max).");
      if (!(await D.sniffImage(file))) throw new Error("Only PNG, JPEG or WebP images work (no SVG or GIF).");
      let r;
      try { r = await D.imageFromFile(file); } catch (x) { throw /too detailed/.test(x.message) ? x : new Error("That image could not be read."); }
      if (session !== race.auth) return;
      const pictures = activeImages().filter((im) => !editable(im));
      if (pictures.length >= D.MAX_IMAGES) throw new Error(`A livery keeps at most ${D.MAX_IMAGES} different pictures.`);
      if (pictures.reduce((sum, im) => sum + im.e.d.length, r.d.length) > D.MAX_IMG_TOTAL) {
        throw new Error("The pictures are too large together. Use smaller or simpler ones.");
      }
      addLayer(addEntry({ k: "img", d: r.d, name: file.name.replace(/\.[a-z0-9]+$/i, "").slice(0, 24) || "Image" }, r.canvas));
    } catch (e) { C.toastErr(e); }
  }
}
$("#add").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", (e) => { importFiles([...e.target.files]); e.target.value = ""; });
let lastColor = "#ffffff";
const shapeSvg = (k) => {
  const f = 'fill="currentColor"', p = (d) => `<path ${f} d="${d}"/>`;
  return { round: `<rect ${f} x="-10" y="-5" width="20" height="10" rx="5"/>`, circle: `<circle ${f} r="9"/>`, ring: `<circle r="7.5" fill="none" stroke="currentColor" stroke-width="4"/>`, tri: p("M10 0-9-8v16z"), chevron: p("M-10-8h8l8 8-8 8h-8l5-8z"),
    diamond: p("M10 0 0-9-10 0 0 9z"), star: p("M0-10 3-3.2l7 .7-5.3 4.6L6.2 9 0 5.2-6.2 9l1.5-6.9-5.3-4.6 7-.7z"), bolt: p("M2-10-8 1h6l-3 9 11-12H0z"), cross: p("M-3.5-10h7v6.5H10v7H3.5V10h-7V3.5H-10v-7h6.5z"),
    wave: `<path d="M-10 0q2.5-7 5 0t5 0 5 0 5 0" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round"/>` }[k] || `<rect ${f} x="-10" y="-6" width="20" height="12"/>`;
};
$("#shapes").innerHTML = D.SHAPES.map(([k, n]) => `<button class="lv__shape" type="button" data-shape="${k}" title="${n}" aria-label="${n}"><svg viewBox="-12 -12 24 24" width="24" height="24" aria-hidden="true">${shapeSvg(k)}</svg></button>`).join("");
for (const b of document.querySelectorAll("[data-pair]")) {
  const icon = shapeSvg(b.dataset.pair);
  b.insertAdjacentHTML("afterbegin", `<svg viewBox="-12 -12 48 24" width="24" height="12" aria-hidden="true">${icon}<g transform="translate(24 0) scale(-1 1)">${icon}</g></svg>`);
}
$("#tab-decals").addEventListener("click", (e) => {
  const b = e.target.closest("[data-shape],[data-pair]");
  if (!b) return;
  const shape = b.dataset.shape || b.dataset.pair;
  const name = D.SHAPES.find(([k]) => k === shape)[1];
  addLayer(addEntry({ k: "shape", s: shape, c: lastColor, name }), 0.3, !!b.dataset.pair);
});
$("#add-text").addEventListener("click", () => {
  if (!addLayer(addEntry({ k: "text", s: "PITWALL", fo: "display", c: lastColor, name: "PITWALL" }), 0.6)) return;
  $("#text").focus();
  $("#text").select();
});
// swatches (a shape's or text's colour)
const SWATCHES = ["#ffffff", "#111111", "#e10600", "#ff8700", "#ffd60a", "#1fbf6a", "#00b7ff", "#1d4ed8", "#8b5cf6", "#ff4fa3"];
function swatchRow(host, onPick) {
  host.innerHTML = SWATCHES.map((c) => `<button type="button" class="lv__sw" data-c="${c}" title="${c}" aria-pressed="false" style="background:${c}"></button>`).join("") + `<input type="color" value="#ffffff" title="Pick any colour">`;
  host.addEventListener("click", (e) => { const b = e.target.closest("[data-c]"); if (b) onPick(b.dataset.c, "sw"); });
  host.querySelector("input").addEventListener("input", (e) => onPick(e.target.value, "col"));
}
function syncSwatches(host, c) { host.querySelector("input").value = /^#[0-9a-f]{6}$/i.test(c) ? c : "#ffffff"; host.querySelectorAll("[data-c]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === c))); }
swatchRow($("#x-sw"), (c, k) => { const im = imgOf(S.layers[S.sel] || {}); if (!im || !editable(im)) return; pushUndo(k === "col" ? "col" : ""); im.e.c = c; lastColor = c; refreshEntry(im); rebuildAtlas(); renderList(); syncProps(); });
// ---------------------------------------------------------------- garage tab: how your pit garage looks in the 3-D pit lane
// (saved apart from the livery: POST /api/my/garage; the race renderer draws it for everyone). null = the default.
const GARAGE_MAIN = "#3b3f46", GARAGE_FLOOR = "#b7bbc1", HEXRE = /^#[0-9a-f]{6}$/i;
const VARIANTS = ["Classic", "Tyre wall", "Workshop", "Engine bay", "Showroom", "Screens wall", "Parts store", "Pit crew"];
const gOpt = (attr, id, label) => `<button type="button" class="lv__opt" ${attr}="${id}" aria-pressed="false">${esc(String(label))}</button>`;
const defaultGarage = () => ({ main: null, accent: null, floor: null, variant: null, banner: "", saved: "{}", has: false, busy: false, failed: false });
const G = defaultGarage();
const gClean = () => { const o = {}; for (const k of ["main", "accent", "floor"]) if (HEXRE.test(G[k] || "")) o[k] = G[k].toLowerCase(); if (G.variant != null) o.variant = G.variant; const b = G.banner.replace(/[<>&"'`\\\x00-\x1f\x7f]/g, "").trim().replace(/\s+/g, " "); if (b) o.banner = b.slice(0, 18); return o; };
const palettes = [
  { name: "Midnight", main: "#1d4ed8", accent: "#ffd60a", floor: "#111111" },
  { name: "Ember", main: "#111111", accent: "#ff8a00", floor: "#45454c" },
  { name: "Frost", main: "#ffffff", accent: "#00bfff", floor: "#17233b" },
];
$("#tab-garage").innerHTML = `<canvas id="g-prev" width="480" height="260" style="width:100%;border-radius:8px" aria-label="Garage preview"></canvas>
  <div class="lv__grp"><b>Colour sets</b><div class="lv__opts" id="g-palettes">
    ${palettes.map(({ name, main, accent, floor }) => `<button type="button" class="lv__opt" data-palette="${name}" aria-pressed="false"><span style="background:linear-gradient(110deg,${main} 42%,${accent} 42% 70%,${floor} 70%)"></span>${name}</button>`).join("")}
  </div></div>
  <div class="lv__grp"><b>Garage colour</b><div class="lv__swatches" id="g-main"></div></div>
  <div class="lv__grp"><b>Accent</b><div class="lv__swatches" id="g-acc"></div><div class="lv__row2"><button class="btn btn--sm" type="button" id="g-acc-team">Use my car colour</button></div></div>
  <div class="lv__grp"><b>Floor</b><div class="lv__swatches" id="g-floor"></div></div>
  <div class="lv__grp"><b>Inside</b><div class="lv__opts" id="g-var">${gOpt("data-gv", "auto", "Automatic")}${VARIANTS.map((n, i) => gOpt("data-gv", i, n)).join("")}</div></div>
  <label class="lv__f lv__f--txt">Banner text<input class="input" id="g-banner" maxlength="18" spellcheck="false" autocomplete="off" placeholder="TEAM NAME"></label>
  <div class="lv__row2 lv__garage-save"><span class="lv__status" role="status" id="g-status"></span><button class="btn btn--sm" type="button" id="g-reset">Defaults</button><button class="btn btn--primary btn--sm" type="button" id="g-save">Save garage</button></div>
  <p class="lv__tip">Everyone sees your garage in the pit lane: the colours, the layout inside and the banner on the back wall.</p>`;
function drawGarage() {
  const c = $("#g-prev"), x = c.getContext("2d"), W = c.width, H = c.height, o = gClean(), car = $("#paint").value;
  const main = o.main || GARAGE_MAIN, acc = o.accent || car, floor = o.floor || GARAGE_FLOOR, v = o.variant, txt = o.banner || "TEAM";
  x.fillStyle = "#3c4452"; x.fillRect(0, 0, W, H);                                      // pit lane
  x.fillStyle = main; x.fillRect(40, 20, W - 80, 170);                                  // building
  x.fillStyle = "rgba(0,0,0,.35)"; x.fillRect(48, 28, W - 96, 26);                      // windows
  x.fillStyle = acc; x.fillRect(32, 62, W - 64, 12);                                    // fascia
  x.fillStyle = "#1a1d22"; x.fillRect(70, 80, W - 140, 110);                            // door opening
  x.fillStyle = floor; x.beginPath(); x.moveTo(70, 190); x.lineTo(W - 70, 190); x.lineTo(W - 100, 150); x.lineTo(100, 150); x.fill();
  x.fillStyle = acc; x.fillRect(W / 2 - 70, 98, 140, 26);                               // banner on the back wall
  const lum = (h) => { const n = parseInt(h.slice(1), 16); return ((n >> 16) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114) / 255; };
  x.fillStyle = lum(acc) > 0.6 ? "#101216" : "#fff"; x.font = "bold 17px Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText(txt, W / 2, 112, 130);
  for (const s of [-1, 1]) { x.fillStyle = acc; x.fillRect(s < 0 ? 58 : W - 70, 80, 12, 110); }   // door posts
  x.fillStyle = "#e8e8e8"; x.font = "14px Arial, sans-serif"; x.fillText("Inside: " + (v == null ? "automatic" : VARIANTS[v]), W / 2, 220);
  x.fillStyle = main; x.fillRect(40, 232, 12, 12); x.fillStyle = acc; x.fillRect(58, 232, 12, 12); x.fillStyle = floor; x.fillRect(76, 232, 12, 12);
}
function syncGarage() {
  $("#g-palettes").querySelectorAll("[data-palette]").forEach((b, i) => {
    const active = ["main", "accent", "floor"].every((k) => G[k] === palettes[i][k]);
    b.setAttribute("aria-pressed", String(active));
  });
  $("#g-var").querySelectorAll("[data-gv]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.gv === (G.variant == null ? "auto" : String(G.variant)))));
  syncSwatches($("#g-main"), G.main || GARAGE_MAIN); syncSwatches($("#g-acc"), G.accent || ""); syncSwatches($("#g-floor"), G.floor || GARAGE_FLOOR);
  $("#g-banner").value = G.banner;
  const dirty = JSON.stringify(gClean()) !== G.saved, st = $("#g-status");
  st.textContent = !race.auth.user ? "Log in to keep your garage" : dirty ? "Unsaved changes" : G.has ? "Saved: on your garage" : "Default garage";
  st.className = "lv__status " + (!race.auth.user || dirty ? "warn" : G.has ? "ok" : "");
  $("#tab-garage").inert = G.busy;
  if (G.failed) st.textContent = "Garage could not load.";
  $("#g-save").textContent = G.failed ? "Retry" : "Save garage";
  $("#g-save").disabled = G.busy || (!G.failed && !!race.auth.user && !dirty);
  $("#g-reset").disabled = G.busy || G.failed || !Object.keys(gClean()).length;
  drawGarage();
}
for (const [id, key] of [["g-main", "main"], ["g-acc", "accent"], ["g-floor", "floor"]]) swatchRow($("#" + id), (c) => { G[key] = c; syncGarage(); });
$("#g-palettes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-palette]");
  if (!b) return;
  const { main, accent, floor } = palettes.find((p) => p.name === b.dataset.palette);
  Object.assign(G, { main, accent, floor });
  syncGarage();
});
$("#g-acc-team").addEventListener("click", () => { G.accent = null; syncGarage(); });
$("#g-var").addEventListener("click", (e) => { const b = e.target.closest("[data-gv]"); if (!b) return; G.variant = b.dataset.gv === "auto" ? null : +b.dataset.gv; syncGarage(); });
$("#g-banner").addEventListener("input", (e) => { G.banner = e.target.value; syncGarage(); });
$("#paint").addEventListener("input", () => { if (!$("#tab-garage").hidden) drawGarage(); });
function applyGarage(garage) {
  Object.assign(G, defaultGarage(), garage);
  G.saved = JSON.stringify(gClean());
  G.has = G.saved !== "{}";
}
async function loadGarage() {
  const session = race.auth;
  G.busy = true; syncGarage();
  try {
    const result = await api("/api/my/garage");
    if (session !== race.auth) return;
    const draft = gClean();
    applyGarage(result.garage);
    // Keep a guest's work when signing into a new account with no saved garage.
    if (!G.has) Object.assign(G, draft);
  } catch (error) {
    if (session !== race.auth) return;
    G.failed = true; C.toastErr(error);
  } finally {
    if (session === race.auth) { G.busy = false; syncGarage(); }
  }
}
async function saveGarage() {
  if (G.busy) return;
  if (G.failed) return loadGarage();
  const clear = !Object.keys(gClean()).length;
  if (!race.auth.user) return openLogin(false);
  const session = race.auth;
  G.busy = true; syncGarage();
  try {
    const result = await api("/api/my/garage", clear ? { clear: true } : { garage: gClean() });
    if (session !== race.auth) return;
    if (!result.ok) throw new Error("The server did not confirm the garage.");
    applyGarage(result.garage || {});
    C.toast(clear ? "Garage back to the default." : "Garage saved.");
  } catch (error) {
    if (session !== race.auth) return;
    C.toastErr(error);
    if (error.status === 401) signedOut();
  } finally {
    if (session === race.auth) { G.busy = false; syncGarage(); }
  }
}
$("#g-save").addEventListener("click", saveGarage);
$("#g-reset").addEventListener("click", () => {
  // Preview the reset just like any other edit. Only Save garage writes it.
  Object.assign(G, { main: null, accent: null, floor: null, variant: null, banner: "" });
  syncGarage();
});
$("#font").innerHTML = D.FONTS.map(([k, n]) => `<option value="${k}">${n}</option>`).join("");
$("#font").addEventListener("change", (e) => { const im = imgOf(S.layers[S.sel] || {}); if (!im || im.e.k !== "text") return; pushUndo(); im.e.fo = e.target.value; refreshEntry(im); rebuildAtlas(); renderList(); syncProps(); });
$("#text").addEventListener("input", (e) => { const im = imgOf(S.layers[S.sel] || {}); if (!im || im.e.k !== "text") return; pushUndo("text"); im.e.s = e.target.value || " "; refreshEntry(im); rebuildAtlas(); renderList(); syncProps(); });
// drag and drop anywhere on the page
let over = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (!C.modalOpen() && hasFiles(e)) { over++; $("#veil").hidden = false; } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --over <= 0) { over = 0; $("#veil").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => { if (!hasFiles(e)) return; e.preventDefault(); over = 0; $("#veil").hidden = true; if (!C.modalOpen()) importFiles([...e.dataTransfer.files]); });

// ---------------------------------------------------------------- tabs: decals / paint
function setTab(t) {
  for (const b of $("#tabs").children) b.setAttribute("aria-selected", String(b.dataset.t === t));
  for (const id of ["decals", "paint", "garage"]) $("#tab-" + id).hidden = id !== t;
  $("#bar").hidden = $("#sheet").hidden = t === "garage";
  if (t !== "decals") $("#props").hidden = true; else syncProps();
  $("#count").hidden = t !== "decals";
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b) setTab(b.dataset.t); });
const optBtn = (attr, id, label) => `<button type="button" class="lv__opt" ${attr}="${id}" aria-pressed="false">${esc(label)}</button>`;
$("#tab-paint").innerHTML = `<div class="lv__grp"><b>Body</b>
    <div class="lv__opts">${optBtn("data-base", "team", "Team colour")}${optBtn("data-base", "solid", "Solid colour")}</div>
    <div class="lv__swatches" id="base-sw"></div></div>
  <div class="lv__grp"><b>Pattern</b><div class="lv__opts" id="pats">${D.PATTERNS.map(([k, n]) => optBtn("data-pat", k, n)).join("")}</div>
    <div id="patcfg"><div class="lv__two"><label>Colour<input type="color" id="pc"></label><label id="pc2w">Second colour<input type="color" id="pc2"></label></div>
      <label class="lv__f">Size <output id="o-pa"></output><input type="range" id="pa" min="10" max="100" step="1"></label></div></div>
  <p class="lv__tip">Sides, engine cover, nose and wings are all painted: what you see on the car is what gets saved. Decals go on top of the paint.</p>`;
swatchRow($("#base-sw"), (c, k) => { pushUndo(k === "col" ? "basecol" : ""); S.base.c = c; S.base.mode = "solid"; paintChanged(); syncPaintUI(); syncButtons(); });
$(".lv__layers").addEventListener("click", (e) => {
  const b = e.target.closest("[data-base],[data-pat],[data-stripe]"); if (!b) return;
  pushUndo();
  if (b.dataset.base) S.base.mode = b.dataset.base;
  else S.pat.k = b.dataset.pat || (b.dataset.stripe === S.pat.k ? "none" : b.dataset.stripe);
  paintChanged(); syncPaintUI(); syncButtons();
});
$("#pc").addEventListener("input", (e) => { pushUndo("pc"); S.pat.c = e.target.value; paintChanged(); syncButtons(); });
$("#pc2").addEventListener("input", (e) => { pushUndo("pc2"); S.pat.c2 = e.target.value; paintChanged(); syncButtons(); });
$("#pa").addEventListener("input", (e) => { pushUndo("pa"); S.pat.a = e.target.value / 100; paintChanged(); syncPaintUI(); syncButtons(); });
function syncPaintUI() {
  $("#tab-paint").querySelectorAll("[data-base]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.base === S.base.mode)));
  $(".lv__layers").querySelectorAll("[data-pat],[data-stripe]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.pat || b.dataset.stripe) === S.pat.k)));
  syncSwatches($("#base-sw"), S.base.c);
  $("#patcfg").hidden = S.pat.k === "none"; $("#pc2w").hidden = S.pat.k !== "fade";
  $("#pc").value = S.pat.c; $("#pc2").value = S.pat.c2;
  $("#pa").value = Math.round(S.pat.a * 100); $("#o-pa").textContent = Math.round(S.pat.a * 100) + "%";
}
$("#tpl").addEventListener("click", async () => {
  try { const c = await buildTemplate(); const a = Object.assign(document.createElement("a"), { href: c.toDataURL("image/png"), download: "pitwall-livery-template.png" }); document.body.append(a); a.click(); a.remove(); } catch (x) { C.toastErr(x); }
});
function uploadSheet(chooseNow = false) {
  if (!race.auth.user || !race.auth.token) return openLogin(false, uploadSheet);
  const session = race.auth;
  openLiveryUpload({
    color: teamColor, chooseNow,
    onChange(version) {
      if (session !== race.auth) return;
      S.hasLivery = S.stale = !!version;
      note(); syncButtons();
    },
    onExpired: () => { if (session === race.auth) signedOut(); },
  });
}
$("#upng").addEventListener("click", () => uploadSheet(true));

// ---------------------------------------------------------------- save / revert / clear
function designJSON() {
  const used = activeImages(), idx = new Map(used.map((im, k) => [im.id, k]));
  return { v: 2, base: S.base, pat: S.pat, images: used.map((im) => im.e),
    decals: S.layers.map((l) => ({ i: idx.get(l.img), p: l.p, n: l.n, r: l.r, w: l.w, h: l.h, d: l.d, o: l.o, f: l.f, m: l.m })) };
}
async function save() {
  if (!race.auth.user) return openLogin(false);
  if (blank()) return C.toast("Paint the car or add a decal first, or use Clear to remove your livery.", true);
  if (S.busy) return;
  // Capture the same revision as the synchronous pixel read in toPNG().
  // Edits made during encoding or either request must remain unsaved.
  const session = race.auth, submitted = snap(), design = structuredClone(designJSON());
  if (design.images.some((im) => im.k === "text" && !im.s.trim())) return C.toast("Fill in or remove empty text decals first.", true);
  let uploaded = false;
  S.busy = true; syncButtons(); setStatus("Saving…");
  try {
    if (bakeDirty) { bakeDirty = false; bk.bake(); }
    const { blob: png, size } = await bk.toPNG();
    if (session !== race.auth) return;
    await uploadPNG(png);
    if (session !== race.auth) return;
    uploaded = S.hasLivery = S.stale = true;
    const result = await api("/api/my/livery/design", { design });
    if (session !== race.auth) return;
    if (!result.ok) throw new Error("The server did not confirm the editable design.");
    S.saved = submitted; S.stale = false;
    C.toast(`Saved${size < 1024 ? " (at " + size + " px)" : ""}. It is on your car within a second.`);
  } catch (e) {
    if (session !== race.auth) return;
    if (uploaded) C.toast("The editable design couldn't be stored. " + e.message, true);
    else C.toastErr(e);
    if (e.status === 401) signedOut();
  } finally {
    if (session === race.auth) { S.busy = false; setStatus(""); note(); syncButtons(); }
  }
}
async function loadMine(quiet) {
  if (!race.auth.user || S.busy) return;
  const session = race.auth, initial = snap();
  S.busy = true; syncButtons();
  try {
    const [me, got] = await Promise.all([api("/api/me"), api("/api/my/livery/design").catch((x) => (x.status === 404 ? null : Promise.reject(x)))]);
    if (session !== race.auth) return;
    S.hasLivery = !!me.livery;
    if (!got) {
      S.stale = S.hasLivery;
      if (!quiet && initial === snap()) {
        resetDesign(); S.saved = snap();
        C.toast(S.hasLivery ? "Your livery is an uploaded PNG, so there is no design to open." : "You have no saved livery yet.");
      }
      return;
    }
    const d = D.normalise(got.design);
    const canvases = await Promise.all(d.images.map((e) => e.k === "img" ? D.decodeImage(e.d) : D.renderEntry(e)));
    if (session !== race.auth || initial !== snap()) return;
    S.images = []; S.layers = []; S.sel = -1; S.undo = []; S.redo = [];
    S.base = d.base; S.pat = d.pat;
    const ids = d.images.map((e, i) => addEntry({ ...e }, canvases[i]).id);
    for (const l of d.decals) S.layers.push({ img: ids[l.i], p: l.p, n: l.n, r: l.r, w: l.w, h: l.h, d: l.d, o: l.o, f: l.f, m: l.m });
    S.saved = snap(); S.stale = !!got.stale;
    syncPaintUI(); paintChanged(); rebuildAtlas(); renderList(); syncProps();
    if (!quiet) C.toast("Back to your saved livery.");
  } catch (e) { if (session === race.auth) C.toastErr(e); }
  finally { if (session === race.auth) { S.busy = false; note(); syncButtons(); } }
}
function resetDesign() { S.layers = []; S.sel = -1; S.base = { mode: "team", c: "#c8ccd2" }; S.pat = { k: "none", c: "#ffffff", c2: "#111111", a: 0.5 }; syncPaintUI(); paintChanged(); rebuildAtlas(); renderList(); syncProps(); }
$("#save").addEventListener("click", save);
$("#revert").addEventListener("click", () => loadMine(false));
$("#clear").addEventListener("click", async () => {
  if (blank() && !S.hasLivery) return;
  const m = C.modal(`<div><div class="modal__h"><h2>Clear the livery?</h2></div><p class="muted">${race.auth.user && S.hasLivery ? "This removes every decal and your saved livery. Your cars go back to the plain team colour." : "This removes every decal and the paint from the preview."}</p>
    <div class="modal__actions"><button class="btn btn--ghost" data-close>Cancel</button><button class="btn btn--primary" data-ok>Clear</button></div></div>`, { label: "Clear livery" });
  $("[data-close]", m.el).addEventListener("click", m.close);
  $("[data-ok]", m.el).addEventListener("click", async () => {
    m.close();
    pushUndo(); resetDesign();
    if (race.auth.user && S.hasLivery) {
      const session = race.auth, submitted = snap();
      S.busy = true; syncButtons();
      try {
        await api("/api/my/livery/remove", {});
        if (session !== race.auth) return;
        S.hasLivery = S.stale = false; S.saved = submitted; note(); C.toast("Livery removed.");
      } catch (e) { if (session === race.auth) C.toastErr(e); }
      finally { if (session === race.auth) S.busy = false; }
    }
    syncButtons();
  });
});
$("#admin-go").addEventListener("click", async () => {
  const who = $("#admin-user").value.trim().toLowerCase();
  if (!who) return;
  try { await api("/api/control", { action: "livery_reset", user: who }); C.toast(`Removed ${who}'s livery.`); } catch (e) { C.toastErr(e); }
});
addEventListener("beforeunload", (e) => { if ((isDirty() && !blank()) || JSON.stringify(gClean()) !== G.saved) { e.preventDefault(); e.returnValue = ""; } });

// ---------------------------------------------------------------- top bar: site nav + account (as on the rally page)
const NAV = [["/", "F1"], ["/race-b", "F2"], ["/f3", "F3"], ["/practice", "Practice"], ["/customizer.html", "Customizer"], ["/schedule", "Schedule"], ["/standings", "Standings"], ["/markets", "Markets"], ["/rules", "Rules"], ["/docs/api/v3", "API"]];
$("#nav").innerHTML = NAV.map(([h, n]) => `<a href="${h}" data-external${h === "/customizer.html" ? ' aria-current="page"' : ""}>${n}</a>`).join("");
const acct = $("#acct");
acct.insertAdjacentHTML("beforebegin", C.discordLink);
function note() {
  const n = $("#mode");
  if (!race.auth.user) { n.hidden = false; n.innerHTML = `Try-it mode: nothing is kept. <button type="button" data-a="login">Log in</button> or <button type="button" data-a="signup">sign up</button> to save your livery and race it.`; return; }
  n.hidden = !S.stale;
  n.textContent = "Your car uses an uploaded PNG. Saving a design here replaces it.";
}
function paintAcct() {
  if (!race.auth.user) acct.innerHTML = `<button class="btn btn--ghost btn--sm" data-a="signup">Sign up</button><button class="btn btn--primary btn--sm" data-a="login">Log in</button>`;
  else acct.innerHTML = `<div class="menu"><button class="acct glass" data-a="menu" aria-haspopup="true" aria-expanded="false"><i style="background:${esc($("#paint").value)}"></i><span class="acct__name">${esc(race.auth.user)}</span>${C.icon.chevronD}</button>
    <div class="menu__list glass" hidden role="menu"><a role="menuitem" href="/team/${encodeURIComponent(race.auth.user)}" data-external>My team</a><a role="menuitem" href="/" data-external>Grand Prix live</a><hr><button role="menuitem" data-a="logout">Log out</button></div></div>`;
  note();
  $("#admin").hidden = !race.auth.admin;
  syncButtons();
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-a]");
  if (!b) { const l = $(".menu__list", acct); if (l && !e.target.closest(".menu")) l.hidden = true; return; }
  const list = $(".menu__list", acct);
  switch (b.dataset.a) {
    case "login": return openLogin(false);
    case "signup": return openLogin(true);
    case "menu": list.hidden = !list.hidden; b.setAttribute("aria-expanded", String(!list.hidden)); return;
    case "logout": await api("/api/logout", {}).catch(() => {}); signedOut(); return;
  }
});
function signedOut() {
  race.auth = { user: null, token: null, admin: false };
  local.set("pw_token", null);
  S.hasLivery = S.stale = S.busy = false;
  S.images = []; S.undo = []; S.redo = []; lastKey = "";
  lastColor = "#ffffff"; $("#text").value = ""; $("#admin-user").value = "";
  $("#paint").value = "#ff2d55"; retint($("#paint").value);
  resetDesign(); S.saved = snap(); setStatus("");
  applyGarage({}); syncGarage();
  paintAcct();
}
async function openLogin(signup, afterLogin) {
  try {
    const { openLogin: showAccount } = await import("./ui/account.js");
    showAccount(signup, async (session) => {
      paintAcct();
      C.toast(`Logged in as ${session.user}.`);
      await Promise.all([blank() && loadMine(true), loadGarage()]);
      if (race.auth.token === session.token) afterLogin?.();
    });
  } catch (error) { C.toastErr(error); }
}

// ---------------------------------------------------------------- start
async function main() {
  resize();
  try { await Promise.all([buildCar(), document.fonts?.load('italic 900 20px "Titillium Web"').catch(() => {})]); } catch (e) { $("#bootmsg").textContent = "Could not start the 3-D preview: " + e.message; console.error(e); return; }
  setView("front");
  try {
    const me = await api("/api/me");
    if (race.auth.token && me.user) { race.auth.user = me.user; race.auth.admin = !!me.admin; } else if (race.auth.token) signedOut();
  } catch {}
  syncPaintUI(); paintAcct(); renderList(); syncProps(); setTab(Q.get("tab") === "garage" ? "garage" : "decals");
  if (race.auth.user) {
    // preview in your own car's colour when you are racing, then load your saved livery
    try { const sn = await api("/api/snapshot"); const mine = sn.cars.find((c) => c.owner === race.auth.user); if (mine?.color) { $("#paint").value = mine.color; retint(mine.color); paintAcct(); } } catch {}
    await Promise.all([loadMine(true), loadGarage()]);
  } else syncGarage();
  $("#boot").classList.add("gone");
  invalidate(); loop();
  document.title = "PITWALL · Customizer";
  window.__lv = {
    S, THREE, D, camera, controls, renderer, scene, setView, setTab, importFiles, select, remove, duplicate, undo, redo, save, loadMine, invalidate,
    get bk() { return bk; }, get car() { return carGroup; }, get frames() { return frames; },
    addCanvas(cv, name) { const im = addEntry({ k: "img", d: "", name: name || "Image" }, cv); addLayer(im); return S.sel; },
    addShape(s, c) { addLayer(addEntry({ k: "shape", s, c: c || "#ffffff", name: s }), 0.3); return S.sel; },
    addText(s, c) { addLayer(addEntry({ k: "text", s, fo: "display", c: c || "#ffffff", name: s }), 0.6); return S.sel; },
    placeAt(i, x, y, z, nx, ny, nz) { const l = S.layers[i]; l.p = [x, y, z]; l.n = [nx, ny, nz]; pushDecals(); syncProps(); },
    pushDecals, rebuildAtlas, renderList, syncProps, surface, setRay, layerAt, place, toScreen, bakeNow() { bakeDirty = false; bk.bake(); invalidate(); },
  };
  document.body.dataset.ready = "1";
}
main();
