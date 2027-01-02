// Impact marks on the F1 car: scrapes (carbon showing through, light scratch lines), tyre rubber and paint transfer.
// The server sends c.mk = [[bx, by, sev, kind, ang, col], ...] (body frame, x forward, y left; kind 0 scrape, 1 rubber, 2 paint).
// Each mark is a small DecalGeometry projected onto the LOD 1 body meshes (a one-off cost when the list changes), hung off the
// body group - or off its damage zone group, so it droops / flaps / vanishes with the part. Nothing runs per frame but a
// reference compare and a parent check. When the list changes only what is new is searched and built: surface hits are cached
// per position, decals per level of detail per full entry, so one new mark costs one search and one decal, not sixteen.
import * as THREE from "three";
import { DecalGeometry } from "three/addons/geometries/DecalGeometry.js";
import { zoneAt, ZONE_PIVOT } from "./nova.js";

const hash = (a, b, k) => { let h = Math.imul((Math.round(a * 100) | 0) ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul((Math.round(b * 100) | 0) + k * 977, 0xc2b2ae35); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296; };
const rng = (seed) => () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };

// ---- shared textures: u runs along the slide (heavy end first), v across; 256 x 64
let TEX = null;
function canvasTex(draw) {
  const c = document.createElement("canvas"); c.width = 512; c.height = 128;
  draw(c.getContext("2d"), 512, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
function textures() {
  if (TEX) return TEX;
  // feathered blob along the streak, narrowing to the tail
  const blob = (g, W, H, col, a, tail, jag, R) => {
    for (let i = 0; i < 70; i++) {
      const u = (i + R()) / 70, w = H * (0.46 - 0.3 * Math.pow(u, tail)) * (0.6 + R() * jag), cx = u * W * 0.94 + W * 0.04, rx = W * 0.05 + 4;
      g.save(); g.translate(cx, H / 2 + (R() - 0.5) * H * 0.08); g.scale(rx, Math.max(2, w));
      const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1); gr.addColorStop(0, col); gr.addColorStop(0.7, col); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.globalAlpha = a * (1 - 0.45 * u) * (0.35 + 0.3 * R()); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 6.2832); g.fill(); g.restore();
    }
    g.save(); g.globalCompositeOperation = "destination-out"; g.fillStyle = "#000";   // rough, torn edges
    for (let i = 0; i < 220; i++) { g.globalAlpha = 0.25 + R() * 0.5; const y = R() < 0.5 ? H * 0.5 * R() * 0.7 : H - H * 0.5 * R() * 0.7; g.fillRect(W * R(), y, 2 + R() * 6, 1 + R() * 3); }
    g.restore(); g.globalAlpha = 1;
  };
  const lines = (g, W, H, col, n, R, wmax) => {
    for (let i = 0; i < n; i++) {
      const y = H * (0.2 + R() * 0.6), x0 = W * R() * 0.25, x1 = W * (0.45 + R() * 0.55);
      g.strokeStyle = col; g.globalAlpha = 0.55 + R() * 0.45; g.lineWidth = (1 + R() * wmax) * H / 64; g.lineCap = "round";
      g.beginPath(); g.moveTo(x0, y); const k = 6;
      for (let j = 1; j <= k; j++) g.lineTo(x0 + (x1 - x0) * j / k, y + (R() - 0.5) * H / 18);
      g.stroke();
    }
  };
  const scrape = (seed) => canvasTex((g, W, H) => {
    const R = rng(seed);
    blob(g, W, H, "#0d0d11", 0.5, 1.6, 0.45, R);                    // bare carbon where the paint is gone
    lines(g, W, H, "#eceef0", 16, R, 3.2);                             // bright scratch lines
    lines(g, W, H, "#1a1a20", 3, R, 2.5);
    g.globalAlpha = 0.9; g.fillStyle = "#e6e8ea";                     // paint flecks at the start
    for (let i = 0; i < 26; i++) g.fillRect(W * 0.3 * R(), H * (0.25 + 0.5 * R()), 2 + R() * 5, 2 + R() * 3);
  });
  const rubber = (seed) => canvasTex((g, W, H) => {
    const R = rng(seed);
    blob(g, W, H, "#050505", 0.9, 2.2, 0.35, R);
    for (let i = 0; i < 9; i++) {                                     // grainy, torn-off rubber edge
      const y = H * (0.2 + 0.6 * R()); g.globalAlpha = 0.9; g.strokeStyle = "#000"; g.lineWidth = 4 + R() * 8;
      g.lineCap = "round"; g.beginPath(); g.moveTo(W * R() * 0.15, y); g.lineTo(W * (0.55 + R() * 0.45), y + (R() - 0.5) * 10); g.stroke();
    }
    g.fillStyle = "#101010"; for (let i = 0; i < 40; i++) { g.globalAlpha = 0.8; g.fillRect(W * R(), H * (0.1 + 0.8 * R()), 2 + R() * 6, 2 + R() * 4); }
  });
  const smear = (seed) => canvasTex((g, W, H) => {
    const R = rng(seed);
    blob(g, W, H, "#ffffff", 0.95, 1.4, 0.3, R);                      // the other car's colour (tinted by the material)
    lines(g, W, H, "#9a9a9a", 6, R, 1.6);                             // streaks through it
    g.globalAlpha = 0.9; g.fillStyle = "#fff"; for (let i = 0; i < 30; i++) g.fillRect(W * 0.5 * R(), H * (0.15 + 0.7 * R()), 2 + R() * 6, 2 + R() * 4);
  });
  return (TEX = { scrape: [scrape(11), scrape(23)], rubber: [rubber(5), rubber(41)], smear: [smear(7), smear(31)] });
}

// ---- finding the surface
/** Work counters (rays = surface searches, decals = decals built), for tests. */
export const markStats = { rays: 0, decals: 0 };
const RC = new THREE.Raycaster(), _o = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();
function bodyMeshes(m, lod) {
  const arr = m.lodMeshes && m.lodMeshes[lod];
  const b = arr && arr.filter((x) => x.userData.bi != null && !x.userData.driver);
  // stand-in meshes with an identity matrixWorld: everything below happens in the body frame, whatever the car's pose in the world
  return b && b.length ? b.map((x) => { const r = new THREE.Mesh(x.geometry, RAYMAT); r.userData.bi = x.userData.bi; return r; }) : null;
}
const RAYMAT = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
/** Hit on the whole-body meshes (rest pose, car frame): { p, n, dist } closest to the wanted point, or null. */
function surface(list, bx, by, kind) {
  markStats.rays++;
  const px = bx, pz = -by;
  const hs = kind === 1 ? [0.3, 0.42, 0.2, 0.55] : [0.3, 0.45, 0.15, 0.6, 0.08];
  const sideways = Math.abs(by) / 1.0 >= Math.abs(bx) / 2.8;
  let best = null;
  const tryRay = (ox, oy, oz, dx, dy, dz, ty) => {
    RC.set(_o.set(ox, oy, oz), _d.set(dx, dy, dz)); RC.far = 8;
    for (const mesh of list) {
      const h = RC.intersectObject(mesh, false)[0]; if (!h) continue;
      const sc = Math.hypot(h.point.x - px, h.point.z - pz) + Math.abs(h.point.y - ty) * 0.5 + h.distance * 0.0001;
      if (!best || sc < best.sc) { best = { sc, p: h.point.clone(), n: h.face.normal.clone(), bi: mesh.userData.bi }; }
    }
  };
  for (const y of hs) {
    if (sideways) tryRay(px, y, Math.sign(pz || 1) * 3, 0, 0, -Math.sign(pz || 1), y);
    else tryRay(Math.sign(px || 1) * 5, y, pz, -Math.sign(px || 1), 0, 0, y);
    if (best && best.sc < 0.12) break;
  }
  tryRay(px, 2, pz, 0, -1, 0, 0.4);            // from above, for marks on the engine cover / nose top
  if (sideways && best && best.sc > 0.5) { for (const y of hs.slice(0, 2)) tryRay(Math.sign(px || 1) * 5, y, pz, -Math.sign(px || 1), 0, 0, y); }
  return best && best.sc < 1.0 ? best : null;
}

// ---- one mark
function nearGeo(geo, c, r) {   // only the triangles near the decal: DecalGeometry walks every triangle it is given
  const pos = geo.attributes.position, idx = geo.index, n = idx.count / 3, r2 = r * r, out = [];
  const cx = c.x, cy = c.y, cz = c.z, p = pos.array;
  for (let t = 0; t < n; t++) {
    const a = idx.getX(t * 3) * 3, b = idx.getX(t * 3 + 1) * 3, d = idx.getX(t * 3 + 2) * 3;
    const mx = (p[a] + p[b] + p[d]) / 3 - cx, my = (p[a + 1] + p[b + 1] + p[d + 1]) / 3 - cy, mz = (p[a + 2] + p[b + 2] + p[d + 2]) / 3 - cz;
    if (mx * mx + my * my + mz * mz < r2) out.push(idx.getX(t * 3), idx.getX(t * 3 + 1), idx.getX(t * 3 + 2));
  }
  const g = new THREE.BufferGeometry();
  for (const k in geo.attributes) g.setAttribute(k, geo.attributes[k]);
  g.setIndex(out);
  return g;
}
function makeDecal(mesh, hit, mk) {
  const [bx, by, sev, kind, ang, col] = mk;
  const h1 = hash(bx, by, kind), h2 = hash(by, bx, kind + 3);
  const s = Math.max(0, Math.min(1, sev));
  const len = Math.min(2.2, 0.4 + s * 4.5) * (0.85 + 0.3 * h1);
  const wid = kind === 1 ? Math.min(0.34, 0.13 + s * 0.6) : Math.min(0.5, 0.16 + s * 0.9);
  // frame: x along the slide projected onto the surface, z = the surface normal
  const N = hit.n.clone().normalize();
  const dir = new THREE.Vector3(Math.cos(ang), 0, -Math.sin(ang));
  dir.addScaledVector(N, -dir.dot(N));
  if (dir.lengthSq() < 1e-4) dir.set(1, 0, 0).addScaledVector(N, -N.x);
  if (dir.lengthSq() < 1e-4) dir.set(0, 1, 0);
  dir.normalize();
  const Y = new THREE.Vector3().crossVectors(N, dir);
  const rot = new THREE.Matrix4().makeBasis(dir, Y, N);
  const eu = new THREE.Euler().setFromRotationMatrix(rot);
  const centre = hit.p.clone().addScaledVector(dir, len * 0.25);   // the gouge starts at the impact and runs on along the slide
  const ng = nearGeo(mesh.geometry, centre, len * 0.5 + wid * 0.5 + 0.35);
  const geo = new DecalGeometry(new THREE.Mesh(ng), centre, eu, new THREE.Vector3(len, wid, 0.2));
  ng.dispose();
  if (!geo.attributes.position || !geo.attributes.position.count) { geo.dispose(); return null; }
  if (h2 > 0.5) { const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); }   // mirror across
  const T = textures(), variant = h1 > 0.5 ? 1 : 0;
  const map = (kind === 1 ? T.rubber : kind === 2 ? T.smear : T.scrape)[variant];
  const mat = new THREE.MeshStandardMaterial({
    map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    roughness: kind === 1 ? 0.95 : kind === 2 ? 0.35 : 0.6, metalness: 0, opacity: Math.min(1, 0.7 + s * 3), envMapIntensity: 0.5,
  });
  if (kind === 2 && col) mat.color.set(col);
  const dm = new THREE.Mesh(geo, mat);
  dm.renderOrder = 2; dm.castShadow = false; dm.receiveShadow = false; dm.frustumCulled = false;
  markStats.decals++;
  return { mesh: dm, z: zoneAt(hit.p.x, hit.p.y, hit.p.z) };
}

function drop(d) { if (!d) return; d.gone = true; if (d.mesh.parent) d.mesh.parent.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose(); }
function clear(st) {
  if (!st) return;
  for (const c of st.cache) if (c) for (const d of c.values()) drop(d);
  st.cache = []; st.sets = []; st.at = []; st.hits.clear();
}
/** Remove every mark of car model m. */
export function clearMarks(m) { clear(m._mk); m._mk = null; }

/** Call every frame per car after applyDamage: builds the decals when c.mk changes (once per level of detail, when that
 *  level first shows: each level has its own surface), keeps them on their zone group. A changed list only searches and builds
 *  the entries it has not seen: hits are cached by position + kind (all that surface() reads), decals by the whole entry. */
let lastBuild = -1e9;
export function updateMarks(m, c) {
  if (!m.parts || !m.parts.body) return;
  let st = m._mk;
  const mk = c.mk && c.mk.length ? c.mk : null;
  if (st && st.body !== m.parts.body) { clear(st); st = m._mk = null; }   // car rebuilt: the old decals sat on the old body, free them
  if (!st && !mk) return;
  if (!st) st = m._mk = { ref: null, key: "", body: m.parts.body, ver: 0, ents: [], hits: new Map(), cache: [], sets: [], at: [] };
  if (mk !== st.ref) {
    st.ref = mk;
    const key = mk ? JSON.stringify(mk) : "";
    if (key !== st.key) {
      st.key = key; st.ver++;
      const ents = st.ents = [], seen = new Map(), live = new Set();
      if (mk) for (const e of mk.slice(0, 16)) {
        let k = JSON.stringify(e); const n = seen.get(k) || 0; seen.set(k, n + 1); if (n) k += "#" + n;   // a repeated entry is still its own decal
        const ok = e && e.length >= 5, pk = ok ? +e[0] + "," + +e[1] + "," + (e[3] | 0) : "";
        ents.push({ e, k, pk, ok }); live.add(k);
      }
      for (const [pk] of st.hits) if (!ents.some((x) => x.pk === pk)) st.hits.delete(pk);   // marks that are gone take their search with them
      for (let l = 0; l < st.cache.length; l++) {
        const cc = st.cache[l]; if (!cc) continue;
        for (const [k, d] of cc) if (!live.has(k)) { drop(d); cc.delete(k); }
      }
      for (let l = 0; l < st.sets.length; l++) if (st.sets[l]) st.sets[l] = st.sets[l].filter((d) => !d.gone);   // the per-frame loop must not re-hang disposed decals
    }
  }
  const lod = m.lod;
  // one car's marks built at a time (a lap-1 pile-up marks many cars in the same tick: spread the raycasts over frames)
  if (mk && lod >= 0 && st.at[lod] !== st.ver && m.lodMeshes[lod].length && performance.now() - lastBuild > 40) {
    lastBuild = performance.now();
    const ents = st.ents;
    if (ents.some((x) => x.ok && !st.hits.has(x.pk))) {   // where new marks sit: found once, on the first level of detail that has loaded (LOD 1 preferred, it is cheap and smooth)
      const rl = [1, 0, 2].find((l) => m.lodMeshes[l] && m.lodMeshes[l].some((x) => x.userData.bi != null));
      const rays = rl != null && bodyMeshes(m, rl);
      if (rays) for (const x of ents) if (x.ok && !st.hits.has(x.pk)) st.hits.set(x.pk, surface(rays, +x.e[0], +x.e[1], x.e[3] | 0));   // misses are cached too
    }
    const list = ents.every((x) => !x.ok || st.hits.has(x.pk)) && bodyMeshes(m, lod);
    if (list) {
      const cc = st.cache[lod] || (st.cache[lod] = new Map()), set = [];
      for (const x of ents) {
        let d = cc.get(x.k);
        if (d === undefined) {
          const hit = x.ok ? st.hits.get(x.pk) : null;
          d = null;
          if (hit) {
            const own = list.find((b) => b.userData.bi === hit.bi);   // the body mesh that carries the surface there
            d = own && makeDecal(own, hit, x.e);
            if (!d) for (const bm of list) if (bm !== own && (d = makeDecal(bm, hit, x.e))) break;   // coarse levels: any mesh that has surface there
          }
          cc.set(x.k, d);
        }
        if (d) set.push(d);
      }
      st.sets[lod] = set; st.at[lod] = st.ver;
    }
  }
  for (let k = 0; k < st.sets.length; k++) {
    const set = st.sets[k]; if (!set) continue;
    for (let i = 0; i < set.length; i++) {
      const d = set[i];
      d.mesh.visible = k === lod;
      const g = m.zg && d.z >= 0 ? m.zg[d.z] : m.parts.body;   // hang each off its damage zone group once that exists (the group's frame)
      if (d.mesh.parent !== g) {
        if (d.mesh.parent) d.mesh.parent.remove(d.mesh);
        if (g === m.parts.body) d.mesh.position.set(0, 0, 0); else d.mesh.position.copy(ZONE_PIVOT[d.z]).negate();
        g.add(d.mesh);
      }
    }
  }
}
