// PITWALL Rally: tyre tracks in lying snow.
//   A track mask in road coordinates: one texel = TS metres along the stage (s) x TL metres across the road (lat, + left).
//   The stage's length is folded into strips of W texels (a 4096-wide texture is ~1 km per strip), the strips stacked.
//   RGBA8: R = how packed the snow is (0 untouched, 1 packed hard by several passes), G = the snow depth when the wheel last
//   went over, in steps of 1/32 (so up to 8, i.e. ~80 cm; the shader compares it with the depth now: fresh snowfall fills a
//   track again, with no CPU work), B = the
//   car that made the last pass (so a car's own overlapping frames do not stack, but the next car's pass does), A unused.
//   world.js:  this.snowTracks = new SnowTracks(renderer, land.fxU())
//              setStage -> reset(v, latMax)     updateCar -> stampCar(m, c, depth, headingOfRoad)     frame -> flush()
//   land.js's road shader samples the texture (uTrk / uTrkP, see trkAt in land.js).
//   Only the texels that changed are sent to the GPU (one texSubImage2D per merged dirty rectangle); a full upload happens
//   once per stage, when the (empty) texture is made.
import * as THREE from "three";

const W = 4096, PAD = 4, TS_MIN = 0.25, TL = 0.125, MAX_H = 4096;
const WHEELS = [[1.25, 0.8], [1.25, -0.8], [-1.28, 0.8], [-1.28, -0.8]];      // car frame: forward, left (as dust.js)

export class SnowTracks {
  /** u: the land's shared uniform objects (land.fxU()) */
  constructor(renderer, u) {
    this.r = renderer; this.u = u;
    this.tex = null; this.data = null; this.dirty = [];
    this.on = false; this.v = null;
    this.blank();
  }

  blank() {      // a 1x1 stand-in until a stage exists
    const t = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat);
    t.needsUpdate = true;
    this.u.uTrk.value = t; this.u.uTrkOn.value = 0;
    this.tex = t; this.data = null;
  }

  /** a new stage: an empty mask (the old tracks are gone). latMax: half the width the ribbon covers, metres. */
  reset(v, latMax) {
    const L = (v.lap_length || v.n * v.ds) + 8;
    this.latN = 2 * Math.ceil(latMax / TL); this.latMax = this.latN * TL / 2;
    const ts = Math.max(TS_MIN, L / ((W - 2 * PAD) * Math.floor(MAX_H / this.latN)));
    this.ts = ts; this.stripLen = (W - 2 * PAD) * ts; this.strips = Math.max(1, Math.ceil(L / this.stripLen));
    this.L = L; this.loop = !!v.loop; this.v = v;
    const H = this.strips * this.latN;
    const old = this.tex;
    this.data = new Uint8Array(W * H * 4);
    const t = new THREE.DataTexture(this.data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.generateMipmaps = false; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    t.needsUpdate = true;
    this.r.initTexture(t);                   // the one full upload (zeros), so later sub-uploads have a texture to go into
    this.tex = t; this.H = H; this.dirty.length = 0;
    this.u.uTrk.value = t;
    this.u.uTrkP.value.set(1 / this.stripLen, 1 / (this.latN * TL), 1 / this.strips, this.latN * TL);
    old?.dispose();
  }

  /** is there snow lying at all (d: depth, 1 = a full blanket, no upper limit): the shader only reads the mask then.
   *  lift: how far the snow surface stands above the road (m, land.js snowHeight) */
  setDepth(d, lift = 0) { this.depth = d; this.lift = lift; this.on = !!this.data && d > 0.03; this.u.uTrkOn.value = this.data ? 1 : 0; }

  /** stamp a car's four wheels. m: the car's mesh record (keeps each wheel's last spot), c: its state (s, lat, q, air, v, slip, sl).
   *  roadH: the road's heading at s (radians) */
  stampCar(m, c, roadH) {
    if (!this.on || c.s == null || c.lat == null) { m.trkPrev = null; return; }
    if (c.air || !(c.v > 0.7)) { m.trkPrev = null; return; }
    const q = c.q, fx = 1 - 2 * (q[2] * q[2] + q[3] * q[3]), fy = 2 * (q[1] * q[2] + q[0] * q[3]);
    const da = Math.atan2(fy, fx) - roadH, ca = Math.cos(da), sa = Math.sin(da);
    const slipk = Math.min(1, Math.max(0, ((c.slip || 0) - 5) / 16) + (c.sl ? 0.35 : 0));
    const rad = 0.26 + 0.12 * slipk, tag = 1 + ((c.id * 37) % 250 + 250) % 250;
    const had = !!m.trkPrev, pv = m.trkPrev || (m.trkPrev = new Float32Array(10));
    const d255 = Math.min(255, Math.ceil(this.depth * 32));
    for (let k = 0; k < 4; k++) {
      const lx = WHEELS[k][0], ly = WHEELS[k][1];
      const s = c.s + lx * ca - ly * sa, l = c.lat + lx * sa + ly * ca;
      if (had) {
        const s0 = pv[2 * k], l0 = pv[2 * k + 1];
        let ds = s - s0;
        if (this.loop) ds -= Math.round(ds / this.L) * this.L;
        const n = Math.min(40, Math.ceil(Math.hypot(ds, l - l0) / (this.ts * 0.6)));
        if (Math.abs(ds) < 8) { for (let i = 1; i <= n; i++) { const t = i / n; this.dab(s0 + ds * t, l0 + (l - l0) * t, rad, tag, d255); } }
        else this.dab(s, l, rad, tag, d255);
      } else this.dab(s, l, rad, tag, d255);
      pv[2 * k] = s; pv[2 * k + 1] = l;
    }
    // snow deeper than the car's belly: the floor ploughs a trough the width of the car between the wheel tracks
    const plow = Math.min(1, ((this.lift || 0) - 0.13) / 0.1);
    if (plow > 0) {
      const s = c.s, l = c.lat, rb = 0.55 + 0.35 * plow;
      if (had && pv[8] === pv[8]) {
        let ds = s - pv[8];
        if (this.loop) ds -= Math.round(ds / this.L) * this.L;
        const n = Math.min(24, Math.ceil(Math.hypot(ds, l - pv[9]) / 0.3));
        if (Math.abs(ds) < 8) { for (let i = 1; i <= n; i++) { const t = i / n; this.dab(pv[8] + ds * t, pv[9] + (l - pv[9]) * t, rb, tag, d255, 30 + 30 * plow); } }
        else this.dab(s, l, rb, tag, d255, 30 + 30 * plow);
      } else this.dab(s, l, rb, tag, d255, 30 + 30 * plow);
      pv[8] = s; pv[9] = l;
    } else pv[8] = NaN;
  }

  // one dab of a tyre: the groove (R, soft shoulder) and the ridge ring beside it (A). Strips overlap by PAD texels each side, so a
  // dab near a strip's end also goes into the neighbour and the seam is invisible.
  dab(s, lat, rad, tag, d255, soft = 0) {      // soft > 0: a shallow scrape of at most that much (the car's belly), no ridges
    if (this.loop) s = ((s % this.L) + this.L) % this.L; else if (s < 0 || s >= this.L) return;
    if (Math.abs(lat) > this.latMax - 0.8) return;
    const strip = Math.floor(s / this.stripLen), cx = (s - strip * this.stripLen) / this.ts + PAD, cy = (lat + this.latMax) / TL;
    this.dabIn(strip, cx, cy, rad, tag, d255, soft);
    if (cx < 2 * PAD + 3 && strip > 0) this.dabIn(strip - 1, cx + this.stripLen / this.ts, cy, rad, tag, d255, soft);
    else if (cx > W - 2 * PAD - 3 && strip < this.strips - 1) this.dabIn(strip + 1, cx - this.stripLen / this.ts, cy, rad, tag, d255, soft);
  }

  dabIn(strip, cx, cy, rad, tag, d255, soft) {
    const R = soft ? rad + 0.25 : rad + 0.34, rx = R / this.ts, ry = R / TL;
    const x0 = Math.max(0, Math.floor(cx - rx)), x1 = Math.min(W - 1, Math.ceil(cx + rx));
    const y0 = Math.max(0, Math.floor(cy - ry)), y1 = Math.min(this.latN - 1, Math.ceil(cy + ry));
    if (x1 < x0) return;
    const D = this.data, base = strip * this.latN, ts = this.ts;
    for (let y = y0; y <= y1; y++) {
      const dyM = (y + 0.5 - cy) * TL;
      for (let x = x0; x <= x1; x++) {
        const dxM = (x + 0.5 - cx) * ts, d = Math.sqrt(dxM * dxM + dyM * dyM);
        const i = ((base + y) * W + x) * 4;
        const g = 1 - (d / rad) * (d / rad);
        // the depth stamp (G) goes on the whole footprint, ridge ring and a margin included, not only under the tyre: the
        // shader filters the texture, and a groove texel next to an unstamped one (G = 0, "long filled in") would flicker at
        // its edge, and the ridges would never show. Not over an old groove (R), whose own fill it would undo.
        if (d < R && D[i + 1] < d255 && (g > 0 || D[i] < 16)) D[i + 1] = d255;
        if (soft) {
          if (g > 0) { const v = soft * Math.min(1, 3 * g); if (v > D[i]) D[i] = v; if (D[i + 1] < d255) D[i + 1] = d255; }
          continue;
        }
        if (g > 0) {
          const p = g * (2 - g);       // flat-ish core, soft shoulder
          if (D[i + 2] !== tag) { D[i] = Math.min(255, D[i] + 150 * p); D[i + 2] = tag; }
          else { const v = 175 * p; if (v > D[i]) D[i] = v; }
          D[i + 1] = d255;
        }
        const e = (d - rad * 1.45) / (rad * 0.5);
        const rg = Math.exp(-e * e) * 200 * (g > 0 ? 0.4 : 1);
        if (rg > D[i + 3]) D[i + 3] = rg;
      }
    }
    this.mark(x0, base + y0, x1, base + y1);
  }

  mark(x0, y0, x1, y1) {
    const a = this.dirty;
    for (let i = a.length - 1; i >= 0 && i >= a.length - 4; i--) {
      const d = a[i];
      if (x0 <= d[2] + 2 && x1 >= d[0] - 2 && y0 <= d[3] + 2 && y1 >= d[1] - 2) {
        if (x0 < d[0]) d[0] = x0; if (y0 < d[1]) d[1] = y0; if (x1 > d[2]) d[2] = x1; if (y1 > d[3]) d[3] = y1;
        return;
      }
    }
    a.push([x0, y0, x1, y1]);
  }

  /** send what changed since the last frame to the GPU (once a frame, before rendering) */
  flush() {
    if (!this.dirty.length || !this.data) return;
    const r = this.r, gl = r.getContext(), props = r.properties.get(this.tex);
    if (!props.__webglTexture) { this.dirty.length = 0; return; }
    r.state.bindTexture(gl.TEXTURE_2D, props.__webglTexture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4); gl.pixelStorei(gl.UNPACK_ROW_LENGTH, W);
    for (const d of this.dirty) {
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, d[0]); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, d[1]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, d[0], d[1], d[2] - d[0] + 1, d[3] - d[1] + 1, gl.RGBA, gl.UNSIGNED_BYTE, this.data);
    }
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0); gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0); gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    this.stats = { rects: this.dirty.length };
    this.dirty.length = 0;
  }
}
