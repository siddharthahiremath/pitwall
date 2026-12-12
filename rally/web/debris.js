// PITWALL Rally: the viewer's side of the debris protocol, and how it reaches the GPU.
//
// The server never sends the whole list. Each snapshot carries snap.debris = {e, n, r, w, d}:
//   e  the stage epoch (changes whenever the stage's debris is cleared)    n  how many pieces exist
//   r  the newest revision                                                  w  a client that has every revision <= w can
//   d  rows of the pieces that changed in the last few seconds                 catch up from d alone
//   row = [id, rev, kind, x, y, z, yaw, rest(0 moving | 1 still | 2 swept up), color(hex, no #), from, r]
// This table keeps every piece (ids are dense and never reused during a stage; past a limit the server sweeps the oldest
// up: such a piece stays in the table as a tombstone, shrinks away and gives its instance slot back). It fetches the full list once from
// GET /rally/api/debris?since=<rev> when it loads, when the epoch changes, when it fell behind (its revision < w) or when its
// count disagrees with n. Rows carry a revision; a row that is not newer than the piece's own is ignored.
//
// Drawing: pieces live in chunks (CHUNK m cells) x kind, one InstancedMesh each with a fixed bounding sphere, so three
// frustum-culls whole chunks and a chunk beyond DRAW_R of the camera is simply hidden. A piece's instance is written when a
// row arrives, while it moves (interpolated between its last two rows) or pops in, and once more when it settles; pieces
// that lie still cost nothing per frame. Instance capacity per chunk doubles as needed.
//
// Snow: a piece that has come to rest lies on the snow surface of that moment (land.js raises the ground with the depth),
// and from then on the snow that falls covers it: a per-instance cover (aSnow) whitens its upward faces, and as the snow
// gets deeper the rising ground buries it. A piece that is knocked on again shakes its snow off. snow() is told the
// weather every frame; the pieces themselves are only looked at every SNOW_EVERY seconds.
import * as THREE from "three";

const CHUNK = 320;           // m (a draw call per chunk x kind: 128 m cells cost ~270 calls for 6000 scattered pieces, 320 m ~80)
const DRAW_R = 400;          // m: chunks whose centre is further than this (+ half a chunk) from the camera are not drawn
const START_CAP = 32;
const POP = 0.2;             // s: a new piece scales in
const GONE = 0.6;            // s: a swept-up piece shrinks away
const SNOW_EVERY = 1.5;      // s between looks at the pieces' snow cover
const SNOW_FULL = 0.12;      // this much snowfall (in snow_depth, about 1.2 cm) on a piece at rest and its top is white
const SNOW_RATE = 0.0016;    // snow_depth per second at snowfall 1 (rally/weather.py SNOW_BUILD)

/** snow on a debris material's upward faces, as much as the instance's aSnow says. mat keeps its own onBeforeCompile. */
function snowDust(mat) {
  if (!mat || mat.userData.snowDust) return;
  mat.userData.snowDust = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey, noop = THREE.Material.prototype.onBeforeCompile, key0 = THREE.Material.prototype.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== noop) prev.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader.replace("#include <common>", "#include <common>\nattribute float aSnow; varying float vDbSn;")
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        {
          vec3 dbN = normal;
          #ifdef USE_INSTANCING
            dbN = mat3(instanceMatrix) * dbN;
          #endif
          vDbSn = aSnow * (0.25 + 0.75 * smoothstep(0.15, 0.7, normalize(mat3(modelMatrix) * dbN).z));
        }`);
    sh.fragmentShader = sh.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vDbSn;")
      .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.93, 0.97), clamp(vDbSn, 0.0, 0.96));");
  };
  mat.customProgramCacheKey = () => (prevKey && prevKey !== key0 ? prevKey.call(mat) : prev && prev !== noop ? prev.toString() : "") + "|dbsnow";
  mat.needsUpdate = true;
}

export class DebrisView {
  /** parent: Object3D; geos / mats: {kind: BufferGeometry / Material}; init(P): set P.st (per-piece look);
   *  place(P, x, y, z, yaw, moving, sc, m4): write the piece's matrix into m4 */
  constructor({ parent, geos, mats, init, place }) {
    this.parent = parent;
    this.geos = geos; this.mats = mats; this.init = init; this.place = place;
    this.group = new THREE.Group();
    this.group.name = "debris";
    parent.add(this.group);
    this.reset(null);
    this.fetchJson = null;
    this.legacyRev = 0;
    this.col = new THREE.Color();
    this.m4 = new THREE.Matrix4();
    this.stats = { pieces: 0, active: 0, chunks: 0, visible: 0, fetches: 0 };
    this.sOdo = 0; this.sDepth = 0; this.sLift = 0; this.sT = 0;      // snow: all that has fallen (in snow_depth), what lies now, how high its surface stands (m)
  }

  /** free a chunk's mesh. Its geometry is a wrapper that shares the kind's attributes: only its own aSnow goes with it */
  drop(mesh) {
    mesh.dispose();
    const g = mesh.geometry;
    for (const k of Object.keys(g.attributes)) if (k !== "aSnow") g.deleteAttribute(k);
    g.index = null;
    g.dispose();
  }

  /** the weather, every frame: fall = snowfall intensity, depth = snow_depth, lift = the snow surface above the ground (m) */
  snow(dt, fall, depth, lift) {
    if (fall > 0.02) this.sOdo += dt * SNOW_RATE * fall;
    this.sDepth = depth; this.sLift = lift;
    if ((this.sT += dt) < SNOW_EVERY) return;
    this.sT = 0;
    if (!this.count || (depth <= 0 && !this.sAny)) return;
    const lying = Math.min(1, depth / 0.08), now = performance.now() / 1000;
    let any = false;
    for (const c of this.chunks.values()) {
      const a = c.mesh.geometry.attributes.aSnow.array;
      for (let k = 0; k < c.ids.length; k++) {
        const P = this.p[c.ids[k]];
        if (P.snow0 == null || P.gone != null) continue;
        const cov = Math.min(1, (this.sOdo - P.snow0) / SNOW_FULL) * lying;
        if (cov > 0) any = true;
        if (Math.abs(cov - a[k]) > 0.02 || (cov === 0) !== (a[k] === 0)) { a[k] = cov; c.dirtyS = true; }
        const lf = Math.min(P.liftRest, lift);                 // it melts back down with the snow, it never rises with it
        if (Math.abs(lf - P.liftNow) > 0.005) { P.liftNow = lf; if (!this.active.has(P.id)) this.writeInstance(P, P.t1, now); }
      }
    }
    this.sAny = any;
  }

  reset(epoch) {
    if (this.chunks) for (const c of this.chunks.values()) { this.group.remove(c.mesh); this.drop(c.mesh); }
    this.epoch = epoch;
    this.p = [];                 // id -> piece
    this.chunks = new Map();     // "kind|cx|cy" -> chunk
    this.active = new Set();     // piece ids whose instance changes with time
    this.known = 0;              // every change up to this revision is in the table
    this.fetching = false;
    this.count = 0;
    this.fetchAfter = 0;         // no catch-up fetch before this (performance.now() s): a count that never agrees must not refetch 7 times a second
  }

  // ---------------------------------------------------------------- the protocol
  /** one snapshot's debris block (t: the snapshot's sim time) */
  sync(block, t, fetchJson) {
    if (Array.isArray(block)) {                         // a server from before the delta protocol sent the whole list each time
      if (this.epoch !== "whole") this.reset("whole");
      this.apply(block.map((d) => [d.id, ++this.legacyRev, d.kind, d.x, d.y, d.z, d.yaw, 1, String(d.color).replace("#", ""), d.from, d.r]), t);
      this.count = this.p.length;
      return;
    }
    if (!block || block.e == null) return;
    if (fetchJson) this.fetchJson = fetchJson;
    if (block.e !== this.epoch) { this.reset(block.e); this.fetch(0); }
    this.apply(block.d, t);
    if (!this.fetching) {
      if (this.known < block.w) this.fetch(this.known);                 // fell behind the window: catch up
      else if (this.count !== block.n) this.fetch(0);                   // something is missing: the whole list again
      else this.known = Math.max(this.known, block.r);
    }
  }

  fetch(since) {
    const now = performance.now() / 1000;
    if (this.fetching || !this.fetchJson || now < this.fetchAfter) return;
    this.fetching = true; this.fetchAfter = now + 1.5;
    const epoch = this.epoch;
    this.stats.fetches++;
    this.fetchJson("/rally/api/debris?since=" + since).then((b) => {
      if (epoch !== this.epoch) return;                                 // the stage changed meanwhile: the next snapshot refetches
      if (b.e !== epoch) { this.reset(b.e); this.fetch(0); return; }
      this.apply(b.d, this.lastT);
      this.known = Math.max(this.known, b.r);
      this.fetching = false;
    }).catch(() => { this.fetching = false; });
  }

  /** put rows in the table (ids are dense: a new piece is id === p.length). t: when these positions were true */
  apply(rows, t) {
    if (t == null) t = this.lastT ?? 0;
    this.lastT = t;
    const now = performance.now() / 1000;
    for (const r of rows) {
      const id = r[0];
      let P = this.p[id];
      if (P && r[1] <= P.rev) continue;                                 // not news
      if (!P) {
        P = { id, kind: r[2], color: r[8], r: r[10], rev: 0, born: now, x0: r[3], y0: r[4], z0: r[5], yaw0: r[6], t0: t,
          x1: r[3], y1: r[4], z1: r[5], yaw1: r[6], t1: t, rest: 1, mover: false, chunk: null, slot: -1, st: null };
        this.p[id] = P;
        this.count++;
        if (r[7] === 2) { P.rev = r[1]; P.rest = 2; P.gone = now - 9; continue; }     // swept before I ever saw it
        this.init(P);
      } else {
        P.x0 = P.x1; P.y0 = P.y1; P.z0 = P.z1; P.yaw0 = P.yaw1; P.t0 = P.t1;
        P.x1 = r[3]; P.y1 = r[4]; P.z1 = r[5]; P.yaw1 = r[6]; P.t1 = t;
        if (r[2] !== P.kind) { this.detach(P); P.kind = r[2]; P.r = r[10]; }
        if (P.color !== r[8]) { P.color = r[8]; if (P.chunk) { P.chunk.mesh.setColorAt(P.slot, this.col.set("#" + P.color)); P.chunk.dirtyC = true; } }
      }
      P.rev = r[1];
      P.rest = r[7];
      if (r[7] === 2) { if (P.gone == null) { P.gone = now; this.active.add(id); } continue; }
      P.mover = Math.hypot(P.x1 - P.x0, P.y1 - P.y0, P.z1 - P.z0) > 0.05;
      if ((P.mover || !P.rest) && P.snow0 != null) {      // knocked on: the snow comes off, and it settles again on today's surface
        P.snow0 = null;
        if (P.chunk) { P.chunk.mesh.geometry.attributes.aSnow.array[P.slot] = 0; P.chunk.dirtyS = true; }
      }
      this.attach(P);
      this.active.add(id);
    }
  }

  // ---------------------------------------------------------------- chunks
  chunkFor(P) {
    const cx = Math.floor(P.x1 / CHUNK), cy = Math.floor(P.y1 / CHUNK), key = P.kind + "|" + cx + "|" + cy;
    let c = this.chunks.get(key);
    if (!c) {
      if (!this.geos[P.kind]) return null;
      c = { key, kind: P.kind, cx, cy, ids: [], cap: 0, mesh: null, dirtyM: false, dirtyC: false, shown: true };
      c.ctr = new THREE.Vector3((cx + 0.5) * CHUNK, (cy + 0.5) * CHUNK, 0);
      this.growChunk(c, START_CAP);
      this.chunks.set(key, c);
    }
    return c;
  }

  growChunk(c, cap) {
    const old = c.mesh;
    const base = this.geos[c.kind], geo = new THREE.BufferGeometry();      // the kind's geometry (shared buffers) + this chunk's snow cover
    geo.index = base.index;
    for (const k of Object.keys(base.attributes)) geo.setAttribute(k, base.attributes[k]);
    for (const g of base.groups) geo.addGroup(g.start, g.count, g.materialIndex);
    const sn = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1);
    sn.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute("aSnow", sn);
    snowDust(this.mats[c.kind]);
    const mesh = new THREE.InstancedMesh(geo, this.mats[c.kind], cap);
    mesh.count = c.ids.length;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.setColorAt(0, new THREE.Color(1, 1, 1));
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.frustumCulled = true;                          // a fixed sphere round the cell, so three culls the whole chunk
    mesh.boundingSphere = new THREE.Sphere(c.ctr.clone().setZ(60), CHUNK * 0.72 + 80);
    mesh.boundingBox = null;
    c.cap = cap;
    if (old) {
      mesh.instanceMatrix.array.set(old.instanceMatrix.array);
      mesh.instanceColor.array.set(old.instanceColor.array);
      sn.array.set(old.geometry.attributes.aSnow.array);
      this.group.remove(old);
      this.drop(old);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
    c.mesh = mesh;
    this.group.add(mesh);
  }

  attach(P) {
    const c = this.chunkFor(P);
    if (P.chunk === c) return;
    if (P.chunk) this.detach(P);
    if (!c) return;
    if (c.ids.length >= c.cap) this.growChunk(c, c.cap * 2);
    P.chunk = c; P.slot = c.ids.length;
    c.ids.push(P.id);
    c.mesh.count = c.ids.length;
    c.mesh.setColorAt(P.slot, this.col.set("#" + P.color));
    c.mesh.geometry.attributes.aSnow.array[P.slot] = P.snow0 == null ? 0 : Math.min(1, (this.sOdo - P.snow0) / SNOW_FULL) * Math.min(1, this.sDepth / 0.08);
    c.dirtyC = c.dirtyS = true;
    this.writeInstance(P, P.t1, performance.now() / 1000);
  }

  detach(P) {
    const c = P.chunk;
    if (!c) return;
    const last = c.ids.length - 1;
    if (P.slot !== last) {                              // the last piece takes the freed slot
      const m = this.p[c.ids[last]];
      c.ids[P.slot] = m.id;
      c.mesh.getMatrixAt(last, this.m4); c.mesh.setMatrixAt(P.slot, this.m4);
      c.mesh.getColorAt(last, this.col); c.mesh.setColorAt(P.slot, this.col);
      const sa = c.mesh.geometry.attributes.aSnow.array; sa[P.slot] = sa[last];
      m.slot = P.slot;
    }
    c.ids.pop();
    c.mesh.count = c.ids.length;
    c.dirtyM = c.dirtyC = c.dirtyS = true;
    P.chunk = null; P.slot = -1;
  }

  // ---------------------------------------------------------------- per frame
  /** t: the render time (sim seconds); cam: the camera position. Writes only the pieces that are changing. */
  update(t, cam) {
    const now = performance.now() / 1000;
    for (const id of this.active) {
      const P = this.p[id];
      if (P.gone != null) {                             // swept up: shrink away, then free the slot
        if (now - P.gone >= GONE || !P.chunk) { this.detach(P); this.active.delete(id); } else this.writeInstance(P, t, now);
        continue;
      }
      const age = now - P.born;
      const settled = t >= P.t1 && P.rest && age >= POP;
      if (settled && P.snow0 == null) { P.snow0 = this.sOdo; P.liftRest = P.liftNow = this.sLift; }      // it lies on today's snow; what falls from now on covers it
      this.writeInstance(P, t, now);
      if (settled) this.active.delete(id);
    }
    let shown = 0;
    const lim = DRAW_R + CHUNK * 0.75;
    for (const c of this.chunks.values()) {
      if (!c.ids.length) { if (c.shown) { c.mesh.visible = c.shown = false; } continue; }
      const dx = c.ctr.x - cam.x, dy = c.ctr.y - cam.y;
      const vis = dx * dx + dy * dy < lim * lim;
      if (vis !== c.shown) c.mesh.visible = c.shown = vis;
      if (vis) shown++;
      if (c.dirtyM) { c.mesh.instanceMatrix.needsUpdate = true; c.dirtyM = false; }
      if (c.dirtyC) { c.mesh.instanceColor.needsUpdate = true; c.dirtyC = false; }
      if (c.dirtyS) { c.mesh.geometry.attributes.aSnow.needsUpdate = true; c.dirtyS = false; }
    }
    const s = this.stats;
    s.pieces = this.count; s.active = this.active.size; s.chunks = this.chunks.size; s.visible = shown;
  }

  writeInstance(P, t, now) {
    const c = P.chunk;
    if (!c) return;
    const span = P.t1 - P.t0;
    const f = span > 1e-6 ? Math.min(1, Math.max(0, (t - P.t0) / span)) : 1;
    const x = P.x0 + (P.x1 - P.x0) * f, y = P.y0 + (P.y1 - P.y0) * f, z = P.z0 + (P.z1 - P.z0) * f;
    let dy = (P.yaw1 - P.yaw0) % 6.283185307; if (dy > 3.141592654) dy -= 6.283185307; else if (dy < -3.141592654) dy += 6.283185307;     // the short way round
    const yaw = P.yaw0 + dy * f;
    const age = now - P.born;
    const sc = P.gone != null ? Math.max(0.001, 1 - (now - P.gone) / GONE) : Math.min(1, 0.25 + age / POP);
    const moving = !P.rest || (P.mover && t < P.t1);
    this.place(P, x, y, z + (P.snow0 == null ? this.sLift : P.liftNow), yaw, moving, sc, this.m4, age);
    c.mesh.setMatrixAt(P.slot, this.m4);
    c.dirtyM = true;
  }

  dispose() {
    for (const c of this.chunks.values()) this.drop(c.mesh);
    this.parent.remove(this.group);
  }
}
