// PITWALL Rally: the livery designer. A 3-D preview of the rally car (the race's own model, or the built-in hatchback when the
// GLB is not there), images as decals you place by clicking/dragging on the car, resize, rotate, flip, mirror and layer.
// The decals are projected in the car's body-paint shader (livery_fx.js), so they wrap over any mesh. Saving posts the decal
// list plus ONE atlas image to /api/rally/livery (rally/livery.py validates it); everyone sees it on your car in the race.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { loadRallyCar, makeModelCar } from "./car_model.js";
import { CATALOG, PART_KEYS, DEFAULT_PARTS, cleanParts } from "./parts.js";
import { RIM_STYLES, SIDEWALLS, RIM_SWATCHES, cleanRims } from "./rims.js";
import { attachLivery, atlasTexture, decalBasis, encodeAtlas, blobToBase64, sniffImage, paintMeshes, packAtlas, MAX_DECALS, MAX_IMAGE_SIDE } from "./livery_fx.js";
import * as C from "/js/ui/components.js";
import { esc } from "/js/fmt.js";

THREE.Object3D.DEFAULT_UP.set(0, 0, 1);
const $ = (s, el = document) => el.querySelector(s);
const Q = new URLSearchParams(location.search);
const RIDE = 0.592;

// ---------------------------------------------------------------- network (the same token and helper as the rally page)
const API = String(window.PITWALL_API || "").replace(/\/$/, "");                 // Grand Prix: login, signup, me
const RALLY = String(window.RALLY_API || "").replace(/\/$/, "");                  // the rally server: liveries, parts, the snapshot
const GP = String(window.PITWALL_SITE || "https://pitwalls.live").replace(/\/$/, "");
const url = (path) => path.startsWith("/rally/api/") ? RALLY + path.slice(6)     // /rally/api/x -> rally /api/x
  : path.startsWith("/api/rally/") ? RALLY + "/api/" + path.slice(11)              // /api/rally/x -> rally /api/x (the livery routes)
  : API + path;
const token = () => { try { return localStorage.getItem("pw_token"); } catch { return null; } };
const setToken = (t) => { try { t ? localStorage.setItem("pw_token", t) : localStorage.removeItem("pw_token"); } catch {} };
async function api(path, body) {
  const h = {};
  if (body != null) h["Content-Type"] = "application/json";
  if (token()) h.Authorization = "Bearer " + token();
  const r = await fetch(url(path), { method: body != null ? "POST" : "GET", headers: h, body: body != null ? JSON.stringify(body) : undefined, cache: "no-store" });
  const ct = r.headers.get("Content-Type") || "";
  const j = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw Object.assign(new Error((j && j.error) || r.statusText), { status: r.status });
  return j;
}

// ---------------------------------------------------------------- state
// images: [{id, canvas, w, h, thumb, name}] (what the decals show); layers: [{img, p, n, r, w, h, d, o, f, m}] bottom to top
const freshParts = () => ({ ...DEFAULT_PARTS, rim: "stock", rimc: "", tyre: "stock" });
const S = { images: [], layers: [], sel: -1, nid: 0, undo: [], redo: [], user: null, admin: false, serverRev: 0, saved: "[]", busy: false, parts: freshParts(), partsRev: 0, partsSaved: "" };
const partsSig = () => JSON.stringify(S.parts);
S.partsSaved = partsSig();
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const snap = () => JSON.stringify(S.layers);
const layerSig = () => JSON.stringify(S.layers.map((l) => [l.img, l.p, l.n, l.r, l.w, l.h, l.d, l.o, l.f, l.m]));

// ---------------------------------------------------------------- scene
const canvas = $("#gl");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: Q.has("test") });
renderer.setClearColor(0x000000, 0);          // the page's own gradient shows behind the car
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
scene.add(new THREE.HemisphereLight(0xdfe9f3, 0x3a3326, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(6, -8, 14); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6, near: 1, far: 40 }); sun.shadow.bias = -0.0008;
scene.add(sun, sun.target);
const fill = new THREE.DirectionalLight(0xbfd4ff, 0.9); fill.position.set(-7, 8, 4); scene.add(fill);
const ground = new THREE.Mesh(new THREE.CircleGeometry(14, 64), new THREE.MeshStandardMaterial({ color: 0x232a35, roughness: 0.95 }));
ground.position.z = -RIDE; ground.receiveShadow = true; scene.add(ground);
const grid = new THREE.GridHelper(28, 28, 0x3a4352, 0x2b323e);
grid.rotation.x = Math.PI / 2; grid.position.z = -RIDE + 0.003; scene.add(grid);

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.dampingFactor = 0.12;
controls.minDistance = 2.4; controls.maxDistance = 14; controls.maxPolarAngle = Math.PI * 0.52; controls.target.set(0, 0, 0.05);
controls.addEventListener("change", () => invalidate());

const VIEWS = { front: [6.2, 3.4, 1.6], left: [0, 7.4, 1.0], right: [0, -7.4, 1.0], rear: [-6.2, -3.4, 1.6], top: [0.01, 0.0, 8.6] };
function setView(k) {
  const v = VIEWS[k]; camera.position.set(...v); camera.up.set(k === "top" ? 1 : 0, 0, k === "top" ? 0 : 1);
  controls.target.set(0, 0, k === "top" ? 0 : 0.05); camera.lookAt(controls.target); controls.update(); invalidate();
}

let car = null, lv = null, bodyMeshes = [], allMeshes = [], paintMat = null, modelKind = "";
async function buildCar() {
  const color = $("#paint").value;
  let m = null;
  if (!Q.has("nomodel")) {
    try { await loadRallyCar(); m = makeModelCar(color, S.parts); modelKind = "glb"; } catch (e) { console.info("rally_car.glb not available, using the built-in hatchback"); }
  }
  if (!m) {
    const { makeCar } = await import("./world.js");           // the fallback hatchback (only fetched when the GLB is missing)
    m = makeCar({ color, id: 1, num: 1 }); modelKind = "fallback";
  }
  mount(m);
}
function mount(m) {
  car = m;
  car.group.position.set(0, 0, 0);
  const z = -0.06 - (0.30 - 0.1);
  for (const w of car.wheels) w.position.z = z;
  scene.add(car.group);
  car.group.updateMatrixWorld(true);
  bodyMeshes = paintMeshes(car.group);
  allMeshes = [];
  car.group.traverse((o) => { if (o.isMesh && o.visible) allMeshes.push(o); });
  paintMat = bodyMeshes[0] ? (Array.isArray(bodyMeshes[0].material) ? bodyMeshes[0].material.find((x) => x.isMeshStandardMaterial) : bodyMeshes[0].material) : null;
  lv = attachLivery(car);
}
/** the parts changed: build the car again with them (kit geometry is cached, so this is quick) and put the decals back on */
function rebuildCar() {
  if (modelKind !== "glb" || !car) return;
  const old = car;
  scene.remove(old.group); lv?.dispose(); old.disposeMats?.();
  mount(makeModelCar($("#paint").value, S.parts));
  pushDecals(); invalidate();
}

// ---------------------------------------------------------------- render on demand
let dirty = true;
function invalidate() { dirty = true; }
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  camera.fov = w / h < 0.9 ? 52 : 36; camera.updateProjectionMatrix(); invalidate();
}
addEventListener("resize", resize);
let frames = 0;
function loop() {
  requestAnimationFrame(loop);
  if (controls.update()) dirty = true;
  if (!dirty) return;
  dirty = false;
  renderer.render(scene, camera);
  drawOverlay();
  frames++;
}

// ---------------------------------------------------------------- the atlas the preview shows
let atlas = null;           // {tex, rects: Map(imgId -> [x0,y0,x1,y1])}
function rebuildAtlas() {
  atlas?.tex.dispose(); atlas = null;
  const used = [...new Set(S.layers.map((l) => l.img))].map((id) => S.images.find((i) => i.id === id)).filter(Boolean);
  if (!used.length) return pushDecals();
  const pk = packAtlas(used.map((i) => i.canvas));
  atlas = { tex: atlasTexture(pk.canvas, renderer), rects: new Map(used.map((im, k) => [im.id, pk.rects[k]])) };
  pushDecals();
}
function decalOf(l, rect) { return { p: l.p, n: l.n, r: l.r, w: l.w, h: l.h, d: l.d, o: l.o, f: l.f, m: l.m, a: rect }; }
function pushDecals() {
  if (!lv) return;
  if (!atlas || !S.layers.length) lv.clear();
  else lv.set({ decals: S.layers.map((l) => decalOf(l, atlas.rects.get(l.img))) }, atlas.tex);
  invalidate();
}

// ---------------------------------------------------------------- undo
let lastKey = "", lastAt = 0;
function pushUndo(key = "") {
  const now = performance.now();
  if (key && key === lastKey && now - lastAt < 900) { lastAt = now; return; }
  lastKey = key; lastAt = now;
  S.undo.push({ layers: snap(), sel: S.sel }); if (S.undo.length > 60) S.undo.shift();
  S.redo.length = 0; syncButtons();
}
function restore(entry) {
  S.layers = JSON.parse(entry.layers); S.sel = Math.min(entry.sel, S.layers.length - 1);
  rebuildAtlas(); renderList(); syncProps(); syncButtons();
}
function undo() { if (!S.undo.length) return; S.redo.push({ layers: snap(), sel: S.sel }); restore(S.undo.pop()); lastKey = ""; }
function redo() { if (!S.redo.length) return; S.undo.push({ layers: snap(), sel: S.sel }); restore(S.redo.pop()); lastKey = ""; }

// ---------------------------------------------------------------- picking on the car
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(), _n = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _bc = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Vector3();
function setRay(x, y) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  camera.updateMatrixWorld(); ray.setFromCamera(ndc, camera);
}
/** the first thing the ray hits on the car; null unless it is body paint (glass, tyres, lights and the rest take no decals) */
function surface() {
  if (!car) return null;
  const hit = ray.intersectObjects(allMeshes, false)[0];
  if (!hit || !bodyMeshes.includes(hit.object)) return null;
  const mesh = hit.object, g = mesh.geometry, nat = g.attributes.aRestN || g.attributes.normal, f = hit.face;
  const pos = g.attributes.position;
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
      const P = k ? [p.x, -p.y, p.z] : [p.x, p.y, p.z], N = k ? [n.x, -n.y, n.z] : [n.x, n.y, n.z];
      const { ex, ey, ez } = decalBasis(l.n, l.r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3());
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
const ov = $("#ov"), NS = "http://www.w3.org/2000/svg";
ov.innerHTML = `<polygon class="lv__outline" points=""/><line class="lv__stem" x1="0" y1="0" x2="0" y2="0"/><circle class="lv__grip" r="8" data-h="scale"/><circle class="lv__grip lv__grip--rot" r="8" data-h="rot"/>`;
const [oPoly, oStem, hScale, hRot] = ov.children;
const _v = new THREE.Vector3();
function toScreen(x, y, z) {
  _v.set(x, y, z).project(camera);
  const r = canvas.getBoundingClientRect();
  return [r.left + (_v.x * 0.5 + 0.5) * r.width, r.top + (-_v.y * 0.5 + 0.5) * r.height, _v.z];
}
function frameOf(l) { return decalBasis(l.n, l.r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()); }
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
  let dx = top[0] - ctr[0], dy = top[1] - ctr[1]; const len = Math.hypot(dx, dy) || 1;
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
  if (e.button > 0 || !car) return;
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
    if (car && e.pointerType === "mouse") { setRay(e.clientX, e.clientY); const s = surface(); canvas.classList.toggle("lv--hit", !!s && layerAt(s.p, s.n) >= 0); }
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
  if (S.sel < 0 || !car) return;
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
    const fr = frameOf(l), c = toScreen(...l.p);
    const aim = Math.atan2(e.clientY - hd.cy, e.clientX - hd.cx);
    const up = (r) => { const f = decalBasis(l.n, r, new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()), t = toScreen(l.p[0] + f.ey.x * 0.2, l.p[1] + f.ey.y * 0.2, l.p[2] + f.ey.z * 0.2); return Math.atan2(t[1] - c[1], t[0] - c[0]); };
    const norm = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const a0 = up(l.r), sign = Math.sign(norm(up(l.r + 0.05) - a0)) || 1;
    l.r = +(l.r + sign * norm(aim - a0)).toFixed(4);
    l.r = Math.atan2(Math.sin(l.r), Math.cos(l.r));
    void fr;
  }
  pushDecals(); syncProps();
}
function endHandle(e) {
  if (hd && e.pointerId === hd.id) { hd = null; controls.enabled = true; removeEventListener("pointermove", onHandleMove); removeEventListener("pointerup", endHandle); removeEventListener("pointercancel", endHandle); }
}

// ---------------------------------------------------------------- layers
function select(i) { S.sel = i; renderList(); syncProps(); invalidate(); }
function sizeLabel(l) { return Math.round(l.w * 100) + " cm"; }
function renderList() {
  const list = $("#list");
  list.innerHTML = S.layers.map((l, i) => { const im = S.images.find((x) => x.id === l.img); return { l, i, im }; }).reverse().map(({ l, i, im }) =>
    `<button class="lv__item" role="option" data-i="${i}" aria-selected="${i === S.sel}"><img alt="" src="${im ? im.thumb : ""}"><span><b>${esc(im ? im.name : "Image")}</b><small>${sizeLabel(l)}${l.m ? " · mirrored" : ""}</small></span><span class="tag">${i + 1}</span></button>`).join("");
  $("#count").textContent = S.layers.length + " / " + MAX_DECALS;
  $("#add").disabled = S.layers.length >= MAX_DECALS;
  syncButtons();
}
$("#list").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) select(+b.dataset.i); });
function syncButtons() {
  $("#undo").disabled = !S.undo.length; $("#redo").disabled = !S.redo.length;
  const dirtyNow = snap() !== S.saved || partsSig() !== S.partsSaved;
  $("#save").disabled = S.busy || (!!S.user && !dirtyNow && (!!S.layers.length || !!S.partsRev));
  $("#save").textContent = S.user ? "Save" : "Log in to save";
  $("#revert").disabled = !S.user || S.busy; $("#clear").disabled = S.busy || (!S.layers.length && !S.serverRev);
  setStatus();
}
function setStatus(msg, cls = "") {
  const el = $("#status");
  if (msg !== undefined) { el._m = msg; el._c = cls; }
  const m = el._m;
  const dirty = snap() !== S.saved || partsSig() !== S.partsSaved;
  el.textContent = m || (!S.user ? "Try it: sign in to keep and race it" : dirty ? "Unsaved changes" : S.serverRev || S.partsRev ? "Saved: this is on your car" : "No livery yet");
  el.className = "lv__status " + (m ? el._c : !S.user ? "warn" : dirty ? "warn" : S.serverRev || S.partsRev ? "ok" : "");
}
function syncProps() {
  const l = S.layers[S.sel], p = $("#props");
  p.hidden = !l;
  if (!l) return;
  const im = S.images.find((x) => x.id === l.img);
  $("#pname").textContent = im ? im.name : "Decal";
  const set = (id, v, txt) => { const el = $("#" + id); if (document.activeElement !== el || true) el.value = v; $("#o-" + { size: "size", rot: "rot", op: "op", dep: "dep" }[id]).textContent = txt; };
  set("size", Math.round(l.w * 100), Math.round(l.w * 100) + " cm");
  set("rot", Math.round(l.r * 180 / Math.PI), Math.round(l.r * 180 / Math.PI) + "°");
  set("op", Math.round(l.o * 100), Math.round(l.o * 100) + "%");
  set("dep", Math.round(l.d * 100), Math.round(l.d * 100) + " cm");
  $("#flip").checked = !!l.f; $("#mirror").checked = !!l.m;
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
  const c = JSON.parse(JSON.stringify(l)); c.p = [c.p[0] + 0.05, c.p[1], c.p[2] - 0.05];
  S.layers.splice(S.sel + 1, 0, c); S.sel++; renderList(); syncProps(); pushDecals();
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
$("#paint").addEventListener("input", (e) => { if (paintMat) { paintMat.color.set(e.target.value); invalidate(); } });

// ---------------------------------------------------------------- images in
/** downscale (in halving steps, so it stays sharp) to at most MAX_IMAGE_SIDE */
function scaled(src, w, h) {
  const k = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
  let cw = w, ch = h, cur = src;
  const tw = Math.max(1, Math.round(w * k)), th = Math.max(1, Math.round(h * k));
  while (cw > tw * 2 || ch > th * 2) {
    const nw = Math.max(tw, Math.floor(cw / 2)), nh = Math.max(th, Math.floor(ch / 2));
    const c = Object.assign(document.createElement("canvas"), { width: nw, height: nh }), g = c.getContext("2d");
    g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, nw, nh); cur = c; cw = nw; ch = nh;
  }
  const out = Object.assign(document.createElement("canvas"), { width: tw, height: th }), g = out.getContext("2d");
  g.imageSmoothingQuality = "high"; g.drawImage(cur, 0, 0, tw, th);
  return out;
}
function thumbOf(cv) {
  const t = Object.assign(document.createElement("canvas"), { width: 64, height: 64 }), g = t.getContext("2d"), k = Math.min(64 / cv.width, 64 / cv.height);
  g.drawImage(cv, (64 - cv.width * k) / 2, (64 - cv.height * k) / 2, cv.width * k, cv.height * k);
  return t.toDataURL();
}
function addImageEntry(cv, name) {
  const im = { id: ++S.nid, canvas: cv, w: cv.width, h: cv.height, thumb: thumbOf(cv), name: String(name || "Image").slice(0, 24) };
  S.images.push(im);
  return im;
}
/** a new decal on whatever part of the car the camera is looking at */
function newLayer(im) {
  const big = Math.max(im.w, im.h), size = 0.5, w = size * im.w / big, h = size * im.h / big;
  let s = null;
  if (car) {
    const r = canvas.getBoundingClientRect();
    for (const [fx, fy] of [[0.5, 0.5], [0.45, 0.55], [0.55, 0.5], [0.5, 0.42], [0.4, 0.5], [0.6, 0.6]]) {
      setRay(r.left + r.width * fx, r.top + r.height * fy); s = surface(); if (s) break;
    }
  }
  const l = { img: im.id, p: [0, 0.9, 0.1], n: [0, 1, 0], r: 0, w: +w.toFixed(4), h: +h.toFixed(4), d: 0.3, o: 1, f: 0, m: 0 };
  if (s) place(l, s);
  return l;
}
async function importFiles(files) {
  for (const file of files) {
    if (S.layers.length >= MAX_DECALS) { C.toast(`That's ${MAX_DECALS} decals, the most a car can carry.`, true); break; }
    try {
      if (file.size > 20_000_000) throw new Error("That file is too big (20 MB max).");
      if (!(await sniffImage(file))) throw new Error("Only PNG, JPEG or WebP images work (no SVG or GIF).");
      let bmp;
      try { bmp = await createImageBitmap(file); } catch { throw new Error("That image could not be read."); }
      const cv = scaled(bmp, bmp.width, bmp.height); bmp.close?.();
      const im = addImageEntry(cv, file.name.replace(/\.[a-z0-9]+$/i, ""));
      pushUndo();
      S.layers.push(newLayer(im)); S.sel = S.layers.length - 1;
      rebuildAtlas(); renderList(); syncProps();
    } catch (e) { C.toastErr(e); }
  }
}
$("#add").addEventListener("click", () => $("#file").click());
$("#file").addEventListener("change", (e) => { importFiles([...e.target.files]); e.target.value = ""; });
// drag and drop anywhere on the page
let over = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes("Files");
addEventListener("dragenter", (e) => { if (hasFiles(e)) { over++; $("#veil").hidden = false; } });
addEventListener("dragleave", (e) => { if (hasFiles(e) && --over <= 0) { over = 0; $("#veil").hidden = true; } });
addEventListener("dragover", (e) => { if (hasFiles(e)) e.preventDefault(); });
addEventListener("drop", (e) => { if (!hasFiles(e)) return; e.preventDefault(); over = 0; $("#veil").hidden = true; importFiles([...e.dataTransfer.files]); });

// ---------------------------------------------------------------- tabs: decals / body parts / wheels
function setTab(t) {
  for (const b of $("#tabs").children) b.setAttribute("aria-selected", String(b.dataset.t === t));
  for (const id of ["decals", "parts", "wheels"]) $("#tab-" + id).hidden = id !== t;
  if (t !== "decals") $("#props").hidden = true; else syncProps();
  $("#count").hidden = t !== "decals";
}
$("#tabs").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (b) setTab(b.dataset.t); });
const optBtn = (k, id, label) => `<button type="button" class="lv__opt" data-k="${k}" data-v="${id}" aria-pressed="${S.parts[k] === id}">${esc(label)}</button>`;
function renderParts() {
  const noModel = modelKind !== "glb";
  const msg = `<p class="lv__nomodel">The 3-D rally car model is not available here, so parts and wheels can not be previewed or saved.</p>`;
  $("#tab-parts").innerHTML = noModel ? msg : PART_KEYS.filter((k) => k !== "rim" && k !== "tyre").map((k) => `<div class="lv__grp"><b>${esc(CATALOG[k][0])}</b><div class="lv__opts">${CATALOG[k][1].map(([id, l]) => optBtn(k, id, l)).join("")}</div></div>`).join("")
    + `<div class="lv__row2"><button class="btn btn--sm" type="button" data-reset="parts">Back to stock</button></div>`;
  const sw = (c, title) => `<button type="button" class="lv__sw" data-k="rimc" data-v="${c}" title="${title}" aria-pressed="${S.parts.rimc === c}" style="background:${c || "conic-gradient(#c9ced6,#7c7d7e,#c9ced6)"}"></button>`;
  $("#tab-wheels").innerHTML = noModel ? msg : `<div class="lv__grp"><b>Rim style</b><div class="lv__opts">${RIM_STYLES.map(([id, l]) => optBtn("rim", id, l)).join("")}</div></div>
    <div class="lv__grp"><b>Rim colour</b><div class="lv__swatches">${sw("", "Style default")}${RIM_SWATCHES.map((c) => sw(c, c)).join("")}<input type="color" id="rimc" value="${S.parts.rimc || "#c9ced6"}" title="Pick any colour"></div></div>
    <div class="lv__grp"><b>Tyre sidewall</b><div class="lv__opts">${SIDEWALLS.map(([id, l]) => optBtn("tyre", id, l)).join("")}</div></div>
    <div class="lv__row2"><button class="btn btn--sm" type="button" data-reset="wheels">Back to stock</button></div>`;
}
function setPart(k, v) {
  if (S.parts[k] === v) return;
  S.parts[k] = v;
  rebuildCar(); renderParts(); syncButtons();
}
function setParts(o) { S.parts = { ...S.parts, ...cleanParts({ ...S.parts, ...o }), ...cleanRims({ ...S.parts, ...o }) }; rebuildCar(); renderParts(); syncButtons(); }
for (const id of ["#tab-parts", "#tab-wheels"]) $(id).addEventListener("click", (e) => {
  const r = e.target.closest("[data-reset]");
  if (r) { const f = freshParts(); setParts(r.dataset.reset === "parts" ? Object.fromEntries(Object.keys(f).filter((k) => !["rim", "rimc", "tyre"].includes(k)).map((k) => [k, f[k]])) : { rim: "stock", rimc: "", tyre: "stock" }); return; }
  const b = e.target.closest("[data-k]");
  if (b) setPart(b.dataset.k, b.dataset.v);
});
$("#tab-wheels").addEventListener("input", (e) => { if (e.target.id === "rimc") { S.parts.rimc = e.target.value; rebuildCar(); syncButtons(); } });
$("#tab-wheels").addEventListener("change", (e) => { if (e.target.id === "rimc") renderParts(); });

// ---------------------------------------------------------------- save / revert / clear
async function save() {
  if (!S.user) return openLogin(false);
  const partsDirty = partsSig() !== S.partsSaved;
  if (!S.layers.length && !partsDirty) return C.toast("Add an image first, or use Clear to remove your livery.", true);
  S.busy = true; syncButtons(); setStatus("Saving…");
  try {
    if (S.layers.length) {
      const used = [...new Set(S.layers.map((l) => l.img))].map((id) => S.images.find((i) => i.id === id));
      const enc = await encodeAtlas(used.map((i) => i.canvas));
      const rect = new Map(used.map((im, k) => [im.id, enc.rects[k].map((v) => +v.toFixed(6))]));
      const decals = S.layers.map((l) => decalOf(l, rect.get(l.img)));
      const j = await api("/api/rally/livery", { decals, atlas: await blobToBase64(enc.blob) });
      S.serverRev = j.rev; S.saved = snap();
    }
    if (partsDirty) { const j = await api("/api/rally/livery/parts", { parts: S.parts }); S.partsRev = j.rev; S.partsSaved = partsSig(); }
    C.toast(S.layers.length ? "Saved. It is on your car in the next stage." : "Car parts saved. They are on your car in the next stage.");
    setStatus(undefined);
  } catch (e) { setStatus(undefined); C.toastErr(e); if (e.status === 401) { setToken(null); S.user = null; paintAcct(); } }
  S.busy = false; syncButtons();
}
function loadPartsFrom(pd) {
  const next = pd ? { ...freshParts(), ...cleanParts(pd), ...cleanRims(pd) } : freshParts();
  const changed = JSON.stringify(next) !== partsSig();
  S.parts = next; S.partsRev = pd ? pd.rev || 0 : 0; S.partsSaved = partsSig();
  if (changed) rebuildCar();
  renderParts();
}
async function loadMine(quiet) {
  if (!S.user) return;
  try {
    const rv = await api("/api/rally/livery/revs").catch(() => ({ revs: {} }));      // (so a player with no livery does not log a 404)
    loadPartsFrom(rv.parts && rv.parts[S.user]);
    if (!rv.revs[S.user]) throw Object.assign(new Error("no livery"), { status: 404 });
    const doc = await api("/api/rally/livery?user=" + encodeURIComponent(S.user));
    const img = await fetch(url("/api/rally/livery/atlas?user=" + encodeURIComponent(S.user) + "&rev=" + doc.rev), { cache: "force-cache" });
    if (!img.ok) throw new Error("atlas " + img.status);
    const bmp = await createImageBitmap(await img.blob(), { premultiplyAlpha: "none" });
    S.images = []; S.layers = []; S.sel = -1; S.undo = []; S.redo = [];
    const byRect = new Map();
    for (const d of doc.decals) {
      const key = d.a.join(",");
      let im = byRect.get(key);
      if (!im) {
        const x = Math.round(d.a[0] * bmp.width), y = Math.round(d.a[1] * bmp.height), w = Math.max(1, Math.round((d.a[2] - d.a[0]) * bmp.width)), h = Math.max(1, Math.round((d.a[3] - d.a[1]) * bmp.height));
        const cv = Object.assign(document.createElement("canvas"), { width: w, height: h });
        cv.getContext("2d").drawImage(bmp, x, y, w, h, 0, 0, w, h);
        im = addImageEntry(cv, "Image " + (byRect.size + 1)); byRect.set(key, im);
      }
      S.layers.push({ img: im.id, p: d.p, n: d.n, r: d.r, w: d.w, h: d.h, d: d.d, o: d.o, f: d.f, m: d.m });
    }
    bmp.close?.();
    S.serverRev = doc.rev; S.saved = snap();
    rebuildAtlas(); renderList(); syncProps();
    if (!quiet) C.toast("Back to your saved livery.");
  } catch (e) {
    if (e.status === 404) { S.serverRev = 0; S.saved = "[]"; if (!quiet) { S.images = []; S.layers = []; S.sel = -1; rebuildAtlas(); renderList(); syncProps(); C.toast("You have no saved livery yet."); } }
    else if (!quiet) C.toastErr(e);
  }
  syncButtons();
}
$("#save").addEventListener("click", save);
$("#revert").addEventListener("click", () => loadMine(false));
$("#clear").addEventListener("click", async () => {
  if (!(S.layers.length || S.serverRev)) return;
  const m = C.modal(`<div><div class="modal__h"><h2>Clear the livery?</h2></div><p class="muted">${S.user && S.serverRev ? "This removes every decal and your saved livery. Other drivers stop seeing it on your car." : "This removes every decal from the preview."}</p>
    <div class="modal__actions"><button class="btn btn--ghost" data-close>Cancel</button><button class="btn btn--primary" data-ok>Clear</button></div></div>`, { label: "Clear livery" });
  $("[data-close]", m.el).addEventListener("click", m.close);
  $("[data-ok]", m.el).addEventListener("click", async () => {
    m.close();
    pushUndo(); S.layers = []; S.sel = -1; rebuildAtlas(); renderList(); syncProps();
    if (S.user && S.serverRev) { try { await api("/api/rally/livery", { clear: true }); S.serverRev = 0; S.saved = "[]"; C.toast("Livery removed."); } catch (e) { C.toastErr(e); } }
    syncButtons();
  });
});
$("#admin-go").addEventListener("click", async () => {
  const who = $("#admin-user").value.trim().toLowerCase();
  if (!who) return;
  try { const j = await api("/api/rally/livery", { clear: true, user: who }); C.toast(j.cleared ? `Removed ${who}'s livery.` : `${who} has no livery.`); } catch (e) { C.toastErr(e); }
});
addEventListener("beforeunload", (e) => { if (snap() !== S.saved && S.layers.length) { e.preventDefault(); e.returnValue = ""; } });

// ---------------------------------------------------------------- top bar: site nav + account (as on the rally page)
const NAV = [["/", "Rally"], ["/livery.html", "Livery"], ["/docs", "Rally API"], [GP + "/", "Grand Prix ↗"]];
$("#nav").innerHTML = NAV.map(([h, n]) => `<a href="${h}"${h === "/livery.html" ? ' aria-current="page"' : ""}>${n}</a>`).join("");
const acct = $("#acct");
function paintAcct() {
  if (!S.user) acct.innerHTML = `<button class="btn btn--ghost btn--sm" data-a="signup">Sign up</button><button class="btn btn--primary btn--sm" data-a="login">Log in</button>`;
  else acct.innerHTML = `<div class="menu"><button class="acct glass" data-a="menu" aria-haspopup="true" aria-expanded="false"><i style="background:${esc($("#paint").value)}"></i>${esc(S.user)}${C.icon.chevronD}</button>
    <div class="menu__list glass" hidden role="menu"><a role="menuitem" href="/">Rally live</a><a role="menuitem" href="/docs">Rally API</a><hr><button role="menuitem" data-a="logout">Log out</button></div></div>`;
  const note = $("#mode");
  note.hidden = !!S.user;
  note.innerHTML = `Try-it mode: nothing is kept. <button type="button" data-a="login">Log in</button> or <button type="button" data-a="signup">sign up</button> to save your livery and race it.`;
  $("#admin").hidden = !S.admin;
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
    case "logout": await api("/api/logout", {}).catch(() => {}); setToken(null); S.user = null; S.admin = false; S.serverRev = 0; S.saved = "[]"; paintAcct(); return;
  }
});
function openLogin(signup) {
  const m = C.modal(`<form class="acct" novalidate>
    <div class="modal__h"><h2></h2></div>
    <label class="field">Username<input class="input" name="user" autocomplete="username" spellcheck="false" autocapitalize="off" maxlength="16" required></label>
    <label class="field">Password<input class="input" name="pass" type="password" required></label>
    <label class="field" data-su>Confirm password<input class="input" name="pass2" type="password" autocomplete="new-password"></label>
    <p class="muted" data-su style="margin:0;font-size:13px">The same account as the Grand Prix. 3-16 letters, numbers or _ · password 8+ characters.</p>
    <label class="check" data-su><input type="checkbox" name="agree"><span>I’m 13 or older and agree to the <a href="${GP}/terms" target="_blank" rel="noopener">Terms of Use</a> and <a href="${GP}/privacy" target="_blank" rel="noopener">Privacy Policy</a>.</span></label>
    <p class="err" hidden></p>
    <div class="modal__actions"><button type="button" class="btn btn--ghost" data-close>Cancel</button><button type="submit" class="btn btn--primary"></button></div>
    <p class="muted" style="margin:0;font-size:13px"><span data-sw></span> <a href="#" data-toggle></a></p></form>`, { label: "Log in" });
  const f = $("form", m.el);
  const set = (on) => {
    signup = on; $("h2", f).textContent = on ? "Create an account" : "Log in";
    f.querySelectorAll("[data-su]").forEach((x) => { x.hidden = !on; });
    $('[type="submit"]', f).textContent = on ? "Sign up" : "Log in";
    f.pass.autocomplete = on ? "new-password" : "current-password";
    $("[data-sw]", f).textContent = on ? "Have an account?" : "New here?"; $("[data-toggle]", f).textContent = on ? "Log in" : "Sign up";
  };
  set(signup); f.user.focus();
  $("[data-close]", f).addEventListener("click", m.close);
  $("[data-toggle]", f).addEventListener("click", (e) => { e.preventDefault(); set(!signup); });
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $(".err", f);
    try {
      if (signup && f.pass.value !== f.pass2.value) throw new Error("Passwords don't match");
      if (signup && !f.agree.checked) throw new Error("Please confirm you’re 13 or older and agree to the Terms and Privacy Policy");
      const j = await api(signup ? "/api/signup" : "/api/login", { user: f.user.value, password: f.pass.value, ...(signup ? { agree: true } : {}) });
      setToken(j.token); S.user = j.user; S.admin = !!j.admin;
      m.close(); paintAcct(); C.toast(`Logged in as ${j.user}.`);
      if (!S.layers.length) loadMine(true);
    } catch (x) { err.hidden = false; err.textContent = x.message; }
  });
}

// ---------------------------------------------------------------- start
async function main() {
  resize();
  try { await buildCar(); } catch (e) { $("#bootmsg").textContent = "Could not start the 3-D preview: " + e.message; console.error(e); return; }
  setView("front");
  try {
    const me = await api("/api/me");
    if (token() && me.user) { S.user = me.user; S.admin = !!me.admin; } else if (token()) setToken(null);
  } catch {}
  paintAcct(); renderList(); syncProps(); renderParts();
  if (S.user) {
    // preview in your own car's colour when you are in the rally, then load your saved livery
    try { const sn = await api("/rally/api/snapshot"); const mine = sn.cars.find((c) => c.owner === S.user); if (mine?.color) { $("#paint").value = mine.color; paintMat?.color.set(mine.color); paintAcct(); } } catch {}
    await loadMine(true);
  }
  $("#boot").classList.add("gone");
  invalidate(); loop();
  document.title = "PITWALL Rally · livery designer";
  window.__lv = {
    S, THREE, camera, controls, renderer, scene, setView, modelKind, setParts, rebuildCar, setTab, importFiles, select, remove, duplicate, undo, redo, save, loadMine, invalidate,
    get lv() { return lv; }, get car() { return car; }, get frames() { return frames; },
    addCanvas(cv, name) { const im = addImageEntry(cv, name); pushUndo(); S.layers.push(newLayer(im)); S.sel = S.layers.length - 1; rebuildAtlas(); renderList(); syncProps(); return S.sel; },
    placeAt(i, x, y, z, nx, ny, nz) { const l = S.layers[i]; l.p = [x, y, z]; l.n = [nx, ny, nz]; pushDecals(); syncProps(); },
    pushDecals, rebuildAtlas, renderList, syncProps, surface, setRay, layerAt, place, toScreen,
  };
  if (document.title.startsWith("PITWALL")) document.body.dataset.ready = "1";
}
main();
