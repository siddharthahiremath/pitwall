// 2D strategy map: the whole track from above, with lidar rays and true hitboxes for bot debugging.
// Ported from the v1 app.js canvas view; shown when the camera picker is on "Map".
import { planRunoff, runoffEdge } from "./runoff.js";
import { plankSparks } from "./road-contact.js";
import { S, on, emit, interpCars, renderTime, select, local } from "./store.js";
import { decisionFor, drawDecision, drawDecisionReadout, inspecting } from "./ui/decisions.js";
import { setLidarCar } from "./net.js";
import { clamp } from "./fmt.js";
import { gestures } from "./gestures.js";

const TYRE_COL = { soft: "#ff3b3b", medium: "#ffd43b", hard: "#f1f1f1", inter: "#38c96b", wet: "#3d8bff" };
const HIT_COL = { e: "#3ee6ff", w: "#ffa53e", c: "#ff4fd8", "-": "rgba(255,255,255,0.10)" };
const CAR_L = 5.6, CAR_W = 2.0;
// Map theme: a box item (markets/boxes.py) the markets page saves under pw_map_theme. Missing keys: the standard look.
const STD = { bg: "#0c120e", grass: ["#1f4a26", "#235229"], barrier: "#cfd5de", kerb: ["#e0262f", "#f4f4f4"], asphalt: "#353941", line: "#f3f5f8" };
const theme = () => { try { return { ...STD, ...JSON.parse(local.get("pw_map_theme")) }; } catch { return STD; } };
let pal = theme();
let T = S.track, paths = null, skids = [], sparks = [], active = false;
let frameId = null, backdrop = null;
const view = { cx: 0, cy: 0, z: 1, fitted: false };
const lastRear = new Map();
const canvas = Object.assign(document.createElement("canvas"), { id: "map2d", hidden: true });
const ctx = canvas.getContext("2d");
document.getElementById("stage").append(canvas);
on("track", (g) => { T = g; paths = null; lastRear.clear(); skids = []; sparks = []; view.fitted = false; });
on("snap", (s) => {
  if (!active) return;
  for (const sp of s.sparks || []) for (let i = 0; i < 10 * sp.p + 4; i++) {
    const a = Math.random() * Math.PI * 2, v = 8 + Math.random() * 25, life = 0.25 + Math.random() * 0.45;
    sparks.push({ x: sp.x, y: sp.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life, max: life });
  }
});
on("maptheme", () => { pal = theme(); paths = null; });
on("select", ({ id }) => { if (active) setLidarCar(S.opts.lidar ? id : null); });

export function setMap(onoff) {
  active = onoff; canvas.hidden = !onoff;
  setLidarCar(onoff && S.opts.lidar ? S.selected : null);
  if (onoff) {
    view.fitted = false;
    view.follow = null;
    if (frameId === null) frameId = requestAnimationFrame(frame);
  } else {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = backdrop = null;
  }
}
export const mapOn = () => active;
// Follow: stay zoomed in on the selected car, whoever owns it (the camera bar's Follow button, or F).
export function setFollow(onoff) {
  S.opts.follow = onoff;
  if (onoff) view.follow = null;   // centre on the car again, also after a drag
  emit("follow", onoff);
}

function fitCanvas(c) {
  const dpr = Math.min(window.devicePixelRatio || 1, 4);
  const r = c.getBoundingClientRect();
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return { w: r.width, h: r.height, dpr };
}

// ------------------------------------------------------------ track paths
function polyPath(pts, closed = true) {
  const p = new Path2D();
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) p.lineTo(pts[i][0], pts[i][1]);
  if (closed) p.closePath();
  return p;
}
function offsetPts(i0, i1, off) {
  const out = [], n = T.centerline.length;
  for (let k = i0; k <= i1; k++) {
    const i = ((k % n) + n) % n, h = T.heading[i];
    out.push([T.centerline[i][0] - Math.sin(h) * off, T.centerline[i][1] + Math.cos(h) * off]);
  }
  return out;
}
function buildPaths() {
  const n = T.centerline.length;
  paths = {};
  paths.center = polyPath(T.centerline);
  paths.road = polyPath(T.left);
  paths.road.addPath(polyPath(T.right));
  // Cache the same tapered boundaries used for wheel contact in 3D.
  const { sides, palette } = planRunoff(T);
  paths.apron = new Path2D();
  paths.gravel = new Path2D();
  paths.paint = new Path2D();
  paths.accent = "#" + palette[0].toString(16).padStart(6,"0");
  for (const side of sides) {
    const seam = runoffEdge(T, side, side.paved);
    const shoulder = side.paved.map((w,i) => Math.min(w,T.kerb+1.66)*side.paint[i]);
    for (const [path,inner,outer] of [[paths.apron,side.edge,seam],
      [paths.gravel,seam,runoffEdge(T,side,side.width)],
      [paths.paint,side.edge,runoffEdge(T,side,shoulder)]]) {
      path.addPath(polyPath(inner));
      path.addPath(polyPath(outer));
    }
  }
  // kerbs: runs where curvature is high, on both edges
  paths.kerbs = new Path2D();
  const thr = 1 / 260;
  let i = 0;
  const hot = T.curvature.map((k) => Math.abs(k) > thr);
  // start scanning from a non-hot index so runs don't wrap
  let start = hot.findIndex((h) => !h); if (start < 0) start = 0;
  for (let c = 0; c < n; c++) {
    const idx = (start + c) % n;
    if (hot[idx] && !hot[(idx - 1 + n) % n]) {
      let len = 0; while (len < n && hot[(idx + len) % n]) len++;
      const a = idx - 3, b = idx + len + 3;
      for (const side of [1, -1]) {
        const pts = offsetPts(a, b, side * (T.half_width + T.kerb / 2));
        paths.kerbs.addPath(polyPath(pts, false));
      }
    }
  }
  // pit lane
  paths.pit = polyPath(T.pit.path, false);
  const L = T.length, P = T.pit;
  const idxAt = (s) => { s = ((s % L) + L) % L; let lo = 0, hi = n - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (T.s[m] <= s) lo = m; else hi = m - 1; } return lo; };
  const b0 = idxAt(P.entry_s + P.boxes[0].u - 12), b1 = idxAt(P.entry_s + P.boxes[P.boxes.length - 1].u + 12);
  const span = ((b1 - b0) % n + n) % n;
  paths.boxLane = polyPath(offsetPts(b0, b0 + span, P.box_offset), false);
  paths.garage = polyPath(offsetPts(b0, b0 + span, P.box_offset - 8.5), false);
  const w0 = idxAt(P.entry_s + 100), w1 = idxAt(P.entry_s + P.length - 100);
  const wspan = ((w1 - w0) % n + n) % n;
  paths.pitWall = polyPath(offsetPts(w0, w0 + wspan, P.lane_offset + 6.2), false);
  paths.pitLine = polyPath(offsetPts(w0, w0 + wspan, P.lane_offset - 3.2), false);
  // grass pattern
  const pc = document.createElement("canvas"); pc.width = pc.height = 64;
  const g = pc.getContext("2d");
  g.fillStyle = pal.grass[0]; g.fillRect(0, 0, 64, 64);
  g.fillStyle = pal.grass[1]; g.fillRect(0, 0, 32, 64);
  paths.grass = ctx.createPattern(pc, "repeat");
  paths.grass.setTransform(new DOMMatrix().rotate(35).scale(0.55));
  // bounds
  let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (const p of T.wall_left.concat(T.wall_right, T.pit.path)) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]); }
  paths.bounds = { minx, miny, maxx, maxy };
}

function fitView() {
  const r = canvas.getBoundingClientRect(), b = paths.bounds;
  const pad = innerWidth <= 1024 ? 22 : 40;
  view.z = Math.min((r.width - pad * 2) / (b.maxx - b.minx), (r.height - pad * 2) / (b.maxy - b.miny));
  view.cx = (b.minx + b.maxx) / 2; view.cy = (b.miny + b.maxy) / 2;
  view.fitted = true; view.user = false;
}

// ------------------------------------------------------------ drawing
function drawTrack(ctx, z) {
  const px = 1 / z; // one screen pixel in metres
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  // pit lane apron (under everything so the barrier gap looks clean)
  ctx.strokeStyle = "#2a2e35"; ctx.lineWidth = 12; ctx.stroke(paths.pit);
  ctx.strokeStyle = "#2c3038"; ctx.lineWidth = 9; ctx.stroke(paths.boxLane);
  ctx.strokeStyle = "#1c2027"; ctx.lineWidth = 8; ctx.stroke(paths.garage);
  // barrier then grass
  ctx.strokeStyle = pal.barrier; ctx.lineWidth = 2 * T.wall + Math.max(1.4, 2 * px); ctx.stroke(paths.center);
  ctx.strokeStyle = "#7c2a2a"; ctx.lineWidth = 2 * T.wall + Math.max(0.5, 0.8 * px); ctx.stroke(paths.center);
  ctx.strokeStyle = paths.grass; ctx.lineWidth = 2 * T.wall; ctx.stroke(paths.center);
  ctx.fillStyle = "#55595b"; ctx.fill(paths.apron, "evenodd");
  ctx.fillStyle = "#93826b"; ctx.fill(paths.gravel, "evenodd");
  ctx.fillStyle = paths.accent; ctx.fill(paths.paint, "evenodd");
  // pit lane surface on top of grass
  ctx.strokeStyle = "#30343c"; ctx.lineWidth = 8; ctx.stroke(paths.pit);
  ctx.strokeStyle = "#30343c"; ctx.lineWidth = 7; ctx.stroke(paths.boxLane);
  ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = Math.max(0.25, px); ctx.setLineDash([3, 3]); ctx.stroke(paths.pitLine); ctx.setLineDash([]);
  ctx.strokeStyle = "#d8dde5"; ctx.lineWidth = Math.max(0.8, 1.5 * px); ctx.stroke(paths.pitWall);
  // kerbs
  ctx.lineCap = "butt";
  ctx.strokeStyle = pal.kerb[0]; ctx.lineWidth = T.kerb; ctx.stroke(paths.kerbs);
  ctx.strokeStyle = pal.kerb[1]; ctx.setLineDash([2.2, 2.2]); ctx.stroke(paths.kerbs); ctx.setLineDash([]);
  ctx.lineCap = "round";
  // asphalt
  ctx.fillStyle = pal.asphalt; ctx.fill(paths.road, "evenodd");
  ctx.strokeStyle = "rgba(0,0,0,0.12)"; ctx.lineWidth = 5.5; ctx.stroke(paths.center); // rubbered-in line
  // Keep the outer edge fixed even when the paint widens at low zoom.
  ctx.save(); ctx.clip(paths.road, "evenodd");
  ctx.strokeStyle = pal.line; ctx.lineWidth = 2 * Math.max(0.25, 0.9 * px);
  ctx.stroke(paths.road); ctx.restore();
  // start / finish chequers
  const c0 = T.centerline[0], h0 = T.heading[0];
  ctx.save(); ctx.translate(c0[0], c0[1]); ctx.rotate(h0);
  const sq = 1.0, rows = 2, cols = Math.round((2 * T.half_width) / sq);
  for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
    ctx.fillStyle = (r + k) % 2 ? "#111" : "#f5f5f5";
    ctx.fillRect(-r * sq - sq, -T.half_width + k * sq, sq, sq);
  }
  ctx.restore();
  // sector lines
  for (let s = 1; s < 3; s++) {
    const i = T.s.findIndex((v) => v >= T.sectors[s]);
    const c = T.centerline[i], h = T.heading[i];
    ctx.save(); ctx.translate(c[0], c[1]); ctx.rotate(h);
    ctx.fillStyle = "rgba(255,210,60,0.55)"; ctx.fillRect(-0.3, -T.half_width, 0.6, 2 * T.half_width);
    ctx.restore();
  }
}

// The circuit only changes on a reveal, pan, zoom or resize. Keep the
// current viewport at native resolution and draw changing pit colours on top.
function drawBackdrop({ w, h, dpr }) {
  const { cx, cy, z } = view;
  // A margin lets the map scroll with the bot without repainting the
  // entire circuit every frame. Keep the normal overview at its old size.
  const pad = view.follow != null ? 112 : 0;
  const b = backdrop;
  if (!b || b.paths !== paths || b.w !== w || b.h !== h || b.dpr !== dpr ||
      b.pad !== pad || b.z !== z || Math.abs(cx-b.cx)*z > pad || Math.abs(cy-b.cy)*z > pad) {
    const layer = b?.layer || document.createElement("canvas");
    const extra = Math.ceil(pad * dpr * 2);
    if (layer.width !== canvas.width + extra) layer.width = canvas.width + extra;
    if (layer.height !== canvas.height + extra) layer.height = canvas.height + extra;
    const g = layer.getContext("2d", { alpha: false });
    g.resetTransform();
    g.fillStyle = pal.bg; g.fillRect(0, 0, layer.width, layer.height);
    setWorldTransform(g, dpr, w + pad*2, h + pad*2, cx, cy, z);
    drawTrack(g, z);
    backdrop = { layer, paths, w, h, dpr, cx, cy, z, pad };
  }
  ctx.resetTransform();
  ctx.drawImage(backdrop.layer, ((backdrop.cx-cx)*z-pad)*dpr, ((cy-backdrop.cy)*z-pad)*dpr);
  setWorldTransform(ctx, dpr, w, h, cx, cy, z);
  ctx.lineJoin = "round"; ctx.lineCap = "round";
  const px = 1 / z;
  // pit boxes
  for (const b of T.pit.boxes) {
    ctx.save(); ctx.translate(b.x, b.y); ctx.rotate(b.heading);
    const car = S.latest && S.latest.cars.find((c) => c.slot === b.slot);
    ctx.fillStyle = car ? car.color + "55" : "rgba(255,255,255,0.05)";
    ctx.fillRect(-4, -2.2, 8, 4.4);
    ctx.strokeStyle = car ? car.color : "rgba(255,255,255,0.35)"; ctx.lineWidth = Math.max(0.18, px);
    ctx.strokeRect(-4, -2.2, 8, 4.4);
    ctx.restore();
  }
}

function drawSkids(ctx, z, now) {
  ctx.lineCap = "round";
  ctx.lineWidth = 0.45;
  for (const s of skids) {
    const age = (now - s.t) / 1000;
    const a = clamp(0.55 * (1 - age / 40), 0, 0.55);
    if (a <= 0) continue;
    ctx.strokeStyle = `rgba(12,12,14,${a})`;
    ctx.beginPath(); ctx.moveTo(s.x1, s.y1); ctx.lineTo(s.x2, s.y2); ctx.stroke();
  }
}

function carPath(ctx) {
  // body silhouette, car frame: +x forward, +y left, metres
  ctx.beginPath();
  ctx.moveTo(2.45, 0.13);
  ctx.lineTo(1.0, 0.3); ctx.lineTo(0.35, 0.42); ctx.lineTo(0.1, 0.8); ctx.lineTo(-1.15, 0.78);
  ctx.lineTo(-1.75, 0.42); ctx.lineTo(-2.35, 0.28); ctx.lineTo(-2.35, -0.28); ctx.lineTo(-1.75, -0.42);
  ctx.lineTo(-1.15, -0.78); ctx.lineTo(0.1, -0.8); ctx.lineTo(0.35, -0.42); ctx.lineTo(1.0, -0.3); ctx.lineTo(2.45, -0.13);
  ctx.closePath();
}

function drawCar(ctx, c, k, isSel) {
  ctx.save();
  ctx.translate(c.x, c.y); ctx.rotate(c.h); ctx.scale(k, k);
  if (c.ghost) ctx.globalAlpha = 0.5;
  // shadow
  ctx.fillStyle = "rgba(0,0,0,0.35)";
  ctx.fillRect(-2.7, -1.05, 5.5, 2.15);
  // selection halo
  if (isSel) {
    ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = 0.22;
    ctx.beginPath(); ctx.ellipse(0, 0, 3.9, 2.0, 0, 0, Math.PI * 2); ctx.stroke();
  }
  // tyres
  const tc = TYRE_COL[c.tyre] || "#999";
  for (const x of [1.8, -1.8]) {
    const len = x > 0 ? 0.7 : 0.8;
    ctx.fillStyle = "#121214";
    ctx.fillRect(x - len / 2, 0.6, len, 0.4); ctx.fillRect(x - len / 2, -1, len, 0.4);
    ctx.fillStyle = tc;
    ctx.fillRect(x - 0.08, 0.6, 0.16, 0.4); ctx.fillRect(x - 0.08, -1, 0.16, 0.4);
  }
  // suspension arms
  ctx.strokeStyle = "#2a2a2e"; ctx.lineWidth = 0.07;
  ctx.beginPath(); ctx.moveTo(1.8, 0.6); ctx.lineTo(1.0, 0.25); ctx.moveTo(1.8, -0.6); ctx.lineTo(1.0, -0.25);
  ctx.moveTo(-1.8, 0.6); ctx.lineTo(-1.2, 0.4); ctx.moveTo(-1.8, -0.6); ctx.lineTo(-1.2, -0.4); ctx.stroke();
  // body
  carPath(ctx);
  ctx.fillStyle = c.color; ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.55)"; ctx.lineWidth = 0.06; ctx.stroke();
  // engine cover spine
  ctx.fillStyle = "rgba(0,0,0,0.22)"; ctx.fillRect(-2.2, -0.1, 2.0, 0.2);
  // front wing
  ctx.fillStyle = "#1b1d22"; ctx.fillRect(2.3, -0.98, 0.42, 1.96);
  ctx.fillStyle = c.color; ctx.fillRect(2.5, -0.98, 0.18, 1.96);
  // rear wing (lighter when DRS open)
  const drsOpen = c.drs > 40;
  ctx.fillStyle = "#1b1d22"; ctx.fillRect(-2.78, -0.56, 0.42, 1.12);
  ctx.fillStyle = drsOpen ? "#6fe3ff" : c.color; ctx.fillRect(-2.74, -0.52, drsOpen ? 0.12 : 0.24, 1.04);
  // cockpit + halo + helmet
  ctx.fillStyle = "#0d0e11"; ctx.beginPath(); ctx.ellipse(0.15, 0, 0.5, 0.24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#f4f4f4"; ctx.beginPath(); ctx.arc(0.02, 0, 0.15, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#2b2d33"; ctx.lineWidth = 0.09;
  ctx.beginPath(); ctx.moveTo(0.6, 0); ctx.lineTo(0.15, 0.24); ctx.lineTo(-0.3, 0.2); ctx.moveTo(0.15, -0.24); ctx.lineTo(-0.3, -0.2); ctx.moveTo(0.15, 0.24); ctx.lineTo(0.15, -0.24); ctx.stroke();
  // brake light
  if (c.brk > 0.08) { ctx.fillStyle = "#ff2020"; ctx.fillRect(-2.86, -0.1, 0.1, 0.2); }
  ctx.restore();
}

function drawLidar(ctx, c, z) {
  if (!c.lidar) return;
  const n = c.lidar.length;
  ctx.lineWidth = Math.max(0.15, 1 / z);
  for (let i = 0; i < n; i++) {
    const a = c.h - Math.PI + (i * 2 * Math.PI) / n;
    const d = c.lidar[i], kind = c.lhit[i] || "-";
    const ex = c.x + Math.cos(a) * d, ey = c.y + Math.sin(a) * d;
    ctx.strokeStyle = kind === "-" ? HIT_COL["-"] : HIT_COL[kind] + "88";
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(ex, ey); ctx.stroke();
    if (kind !== "-") {
      ctx.fillStyle = HIT_COL[kind];
      const r = Math.max(0.35, 2.2 / z);
      ctx.beginPath(); ctx.arc(ex, ey, r, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawHitbox(ctx, c, z) {
  ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(c.h);
  ctx.strokeStyle = c.ghost ? "rgba(182,168,255,0.9)" : "rgba(80,255,180,0.95)";
  ctx.lineWidth = Math.max(0.08, 1.2 / z);
  ctx.setLineDash(c.ghost ? [0.5, 0.4] : []);
  ctx.strokeRect(-CAR_L / 2, -CAR_W / 2, CAR_L, CAR_W);
  ctx.setLineDash([]);
  ctx.restore();
}

function drawSparks(ctx, dt) {
  ctx.save(); ctx.globalCompositeOperation = "lighter";
  for (const p of sparks) {
    p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.94; p.vy *= 0.94;
    if (p.life <= 0) continue;
    const a = p.life / p.max;
    ctx.strokeStyle = `rgba(255,${180 + 60 * a | 0},80,${a})`; ctx.lineWidth = 0.18;
    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke();
  }
  ctx.restore();
  sparks = sparks.filter((p) => p.life > 0);
}

function setWorldTransform(ctx, dpr, w, h, cx, cy, z, rot = 0, oy = 0.5) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.translate(w / 2, h * oy);
  ctx.scale(z, z);
  if (rot) ctx.rotate(rot);
  ctx.scale(1, -1);
  ctx.translate(-cx, -cy);
}

function drawMapReadout(ctx, sel, d) {
  const m = ctx.getTransform(), scale = canvas.width / canvas.clientWidth;
  const x = (m.a*sel.x + m.e)/scale, y = (m.d*sel.y + m.f)/scale;
  drawDecisionReadout(ctx, d, x, y + (Math.sin(sel.h) < 0 ? -86 : 38), scale);
}

function renderScene(ctx, z, cars, now, dt, focus, real) {
  drawSkids(ctx, z, now);
  const k = real ? 1 : Math.max(1, 15 / (CAR_L * z));
  const sel = cars.find((c) => c.id === S.selected);
  if (S.opts.lidar && sel && S.quality !== "low") drawLidar(ctx, sel, z);   // Low quality: the server sends no lidar
  const decision = decisionFor(sel);
  if (decision) {
    const m = ctx.getTransform(), dpr = canvas.width / canvas.clientWidth;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawDecision(ctx, sel, cars, decision, (x, y) =>
      [(m.a*x + m.c*y + m.e)/dpr, (m.b*x + m.d*y + m.f)/dpr]);
    ctx.restore();
  }
  // draw boxed/pit cars first, then track cars, S.selected on top
  const order = cars.slice().sort((a, b) => (a.id === S.selected) - (b.id === S.selected) || (a.st === "track") - (b.st === "track"));
  for (const c of order) drawCar(ctx, c, k, c.id === S.selected);
  for (const c of cars) {
    if (sparks.length >= 400) break;
    plankSparks(c, dt, (x, y, vx, vy, life) => sparks.push({ x, y, vx, vy, life, max: life }));
  }
  drawSparks(ctx, dt);
  if (S.opts.hitbox) for (const c of cars) drawHitbox(ctx, c, z);
  if (decision) drawMapReadout(ctx, sel, decision);
}
let lastFrame = performance.now();
function frame(now) {
  if (!active) return;
  frameId = requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - lastFrame) / 1000); lastFrame = now;
  if (!T) return;
  if (!paths) buildPaths();
  const cars = interpCars(renderTime(now));
  for (const c of cars) {   // skid marks from sliding cars (rear axle)
    const rx = c.x - Math.cos(c.h) * 1.8, ry = c.y - Math.sin(c.h) * 1.8, prev = lastRear.get(c.id);
    const d = prev ? Math.hypot(rx - prev.x, ry - prev.y) : 0;
    if (c.slide && prev && d < 8 && d > 0.3) {
      const nx = -Math.sin(c.h) * 0.8, ny = Math.cos(c.h) * 0.8;
      skids.push({ x1: prev.x + nx, y1: prev.y + ny, x2: rx + nx, y2: ry + ny, t: now }, { x1: prev.x - nx, y1: prev.y - ny, x2: rx - nx, y2: ry - ny, t: now });
    }
    if (!prev || d > 0.3) lastRear.set(c.id, { x: rx, y: ry });
  }
  while (skids.length && now - skids[0].t > 40000) skids.shift();
  if (skids.length > 6000) skids = skids.slice(-5000);
  const W = fitCanvas(canvas);
  // The phone HUD also changes the usable canvas height without a window resize.
  if (!view.fitted || (!view.user && backdrop && backdrop.h !== W.h)) fitView();
  const selected = cars.find(c => c.id === S.selected);
  if (selected && (S.opts.follow || inspecting(selected))) {
    if (view.follow !== selected.id) {
      view.follow = selected.id;
      view.detached = false;
      view.user = false;
    }
    if (!view.detached) {
      const room = W.w > 1024 ? W.w - 720 : W.w;
      if (!view.user) view.z = clamp(Math.min(room, W.h) / 125, 3, 8);
      const lead = Math.min(22, selected.v * .27);
      view.cx = selected.x + lead*Math.cos(selected.h) + (W.w > 1024 ? 54/view.z : 0);
      view.cy = selected.y + lead*Math.sin(selected.h);
    }
  } else if (view.follow != null) {
    view.follow = null;
    if (!view.detached) fitView();
  }
  drawBackdrop(W);
  renderScene(ctx, view.z, cars, now, dt, null, false);
}

// input: drag pans, wheel or pinch zooms (two fingers also pan), tap selects, double-click/tap refits;
// a pan or a refit also ends Follow
function zoomAt(k, mx, my) {   // (mx, my): screen point relative to the canvas centre that stays put
  const wx = view.cx + mx / view.z, wy = view.cy - my / view.z;
  view.z = clamp(view.z * k, 0.08, 30);
  view.cx = wx - mx / view.z; view.cy = wy + my / view.z;
  view.user = true;
}
gestures(canvas, {
  drag(dx, dy, moved) {
    if (S.opts.follow) { if (moved < 6) return; setFollow(false); }   // a wobbly tap on a car is not a pan
    view.detached = true; view.cx -= dx / view.z; view.cy += dy / view.z; view.user = true;
  },
  pinch(k, x, y, dx, dy) {
    const r = canvas.getBoundingClientRect();
    view.cx -= dx / view.z; view.cy += dy / view.z;
    zoomAt(k, x - r.width / 2, y - r.height / 2);
  },
  tap(e) {
    if (!S.latest) return;
    const r = canvas.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = e.pointerType === "touch" ? 34 : 22;   // fingers are fatter than cursors
    for (const c of interpCars(renderTime())) {
      const d = Math.hypot((c.x - view.cx) * view.z + r.width / 2 - mx, -(c.y - view.cy) * view.z + r.height / 2 - my);
      if (d < bd) { bd = d; best = c; }
    }
    if (best) select(best.id, "user");
  },
});
canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = canvas.getBoundingClientRect();
  zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2);
}, { passive: false });
canvas.addEventListener("dblclick", () => { if (paths) { if (S.opts.follow) setFollow(false); view.detached = true; fitView(); } });
// refit on resize, but a phone's browser bars sliding in and out must not throw away the user's zoom
let lastW = innerWidth;
window.addEventListener("resize", () => { if (paths && (!view.user || innerWidth !== lastW)) view.fitted = false; lastW = innerWidth; });
