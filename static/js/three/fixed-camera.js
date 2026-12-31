// The Fixed camera: it stands still over the circuit instead of following a car, so nothing on screen moves but the race.
// It opens on the whole lap, clear of the timing panels. Scroll or pinch zooms in on a spot, a drag slides to another one
// and Shift+drag turns it; it stays where the viewer leaves it. The cars are a few pixels long from up there, so each one
// gets its race position in a disc of its team colour and, where there is room, its name.
// The Hover camera floats along above one car instead, always from the same side: the car keeps its place on the screen and
// the view never swings round with it.
// Coordinates are Three.js ones: x east, y up, z south. No Three.js in here (tests/unit/test_fixed_camera.py).
const FOV = 35, PITCH = 0.9, NORTH = Math.PI / 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const slope = Math.tan(FOV * Math.PI / 360);

/** Unit vectors of a camera at this angle: right, up and forward. */
function axes(yaw, pitch) {
  const cp = Math.cos(pitch), sp = Math.sin(pitch), cy = Math.cos(yaw), sy = Math.sin(yaw);
  return { r: [sy, 0, -cy], u: [-sp * cy, cp, -sp * sy], f: [-cp * cy, -sp, -cp * sy] };
}
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** The part of the view (w x h) that no panel covers. Each panel is cut off on the side where that costs the least. */
export function clearArea(w, h, panels) {
  let a = { left: 0, top: 0, right: w, bottom: h };
  for (const p of panels) {
    if (p.right <= a.left || p.left >= a.right || p.bottom <= a.top || p.top >= a.bottom) continue;
    const cuts = [{ ...a, left: p.right }, { ...a, right: p.left }, { ...a, top: p.bottom }, { ...a, bottom: p.top }];
    const size = (c) => Math.max(0, c.right - c.left) * Math.max(0, c.bottom - c.top);
    const best = cuts.reduce((x, y) => size(y) > size(x) ? y : x);
    if (size(best) > w * h * 0.15) a = best;   // a small screen full of panels: stay behind them
  }
  return a;
}

/** The closest pose that shows every point [x, y, z] inside `area` of a w x h view: north up unless turning the camera
 *  brings it clearly closer (a tall phone, a long thin circuit). */
export function frameTrack(points, w, h, area) {
  const pad = 0.05 * Math.min(area.right - area.left, area.bottom - area.top), px = 2 * slope / h;
  const L = (area.left + pad - w / 2) * px, R = (area.right - pad - w / 2) * px;
  const B = (h / 2 - area.bottom + pad) * px, T = (h / 2 - area.top - pad) * px;
  let best = null;
  for (let i = -12; i < 12; i++) {
    const yaw = NORTH + i * Math.PI / 12, { r, u, f } = axes(yaw, PITCH);
    let x0 = -Infinity, x1 = Infinity, y0 = -Infinity, y1 = Infinity;
    for (const p of points) {   // each edge of the view is a plane through the camera; every point is on its inside
      const x = dot(p, r), y = dot(p, u), z = dot(p, f);
      x0 = Math.max(x0, x - R * z); x1 = Math.min(x1, x - L * z);
      y0 = Math.max(y0, y - T * z); y1 = Math.min(y1, y - B * z);
    }
    const z = Math.min((x1 - x0) / (R - L), (y1 - y0) / (T - B));   // how far along the view the camera can go
    const x = (x0 + x1 + (R + L) * z) / 2, y = (y0 + y1 + (T + B) * z) / 2;
    const at = [0, 1, 2].map((k) => r[k] * x + u[k] * y + f[k] * z);
    const ground = points.reduce((s, p) => s + p[1], 0) / points.length, dist = (at[1] - ground) / Math.sin(PITCH);
    const cost = dist * (1 + 0.12 * Math.min(1, Math.abs(i) / 6));
    if (!best || cost < best.cost) best = { cost, yaw, pitch: PITCH, dist, x: at[0] + f[0] * dist, y: ground, z: at[2] + f[2] * dist };
  }
  return best;
}

/** One viewer's Fixed camera. `ground(x, z)` is the height of the land there. */
export function fixedCamera(ground) {
  let now = null, goal = null, home = null, box = null, circuit = "", area = null, wait = 0, touched = false;
  const cam = {
    fov: FOV,
    /** Back to the whole circuit. */
    reset() { touched = false; area = null; wait = 0; },
    /** Where the camera stands and looks at this frame. `panels()` lists the rectangles over the view. */
    update(track, w, h, panels, dt) {
      const id = `${track.id}|${track.length}`, cut = id !== circuit;
      if (cut) { circuit = id; cam.reset(); }
      wait -= dt;
      if (!touched && wait <= 0 && w && h) {   // panels open and close: frame it again only when that matters
        wait = 0.5;
        const over = panels(), a = over || !area ? clearArea(w, h, over || []) : area, near = area && area.w === w && area.h === h &&
          ["left", "top", "right", "bottom"].every((k) => Math.abs(a[k] - area[k]) < 0.06 * (k === "left" || k === "right" ? w : h));
        if (!near) {
          area = { ...a, w, h };
          const pts = track.centerline.map(([x, y]) => [x, ground(x, -y), -y]);
          for (const b of track.pit?.boxes || []) pts.push([b.x, ground(b.x, -b.y), -b.y]);
          const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[2]);
          box = [Math.min(...xs) - 150, Math.max(...xs) + 150, Math.min(...zs) - 150, Math.max(...zs) + 150];
          home = frameTrack(pts, w, h, a);
          goal = { ...home };
          if (cut || !now) now = { ...home };
          now.yaw += Math.round((goal.yaw - now.yaw) / (2 * Math.PI)) * 2 * Math.PI;   // turn back the short way
        }
      }
      if (touched) goal.y = ground(goal.x, goal.z);
      const k = -Math.expm1(-dt * 14), left = ["x", "y", "z", "dist", "yaw", "pitch"].reduce((sum, i) => {
        now[i] += (goal[i] - now[i]) * k;
        return sum + Math.abs(goal[i] - now[i]);
      }, 0);
      if (left < 0.01) now = { ...goal };   // quite still again
      const { f } = axes(now.yaw, now.pitch), p = [0, 1, 2].map((k) => [now.x, now.y, now.z][k] - f[k] * now.dist);
      p[1] = Math.max(p[1], ground(p[0], p[2]) + 3);   // not inside a hill
      return { position: p, target: [now.x, now.y, now.z], dist: now.dist };
    },
    /** Zoom by `k` (< 1 = closer), keeping the spot under (px, py) where it is on screen. */
    zoom(k, px, py, w, h) {
      if (!goal) return;
      const dist = clamp(goal.dist * k, 30, home.dist * 1.3), s = 2 * slope / h, { r, u, f } = axes(goal.yaw, goal.pitch);
      k = dist / goal.dist;
      const ray = [0, 1, 2].map((i) => f[i] + r[i] * (px - w / 2) * s + u[i] * (h / 2 - py) * s);
      if (ray[1] < -0.05) {
        const t = Math.sin(goal.pitch) * goal.dist / -ray[1];
        goal.x += (ray[0] * t - f[0] * goal.dist) * (1 - k); goal.z += (ray[2] * t - f[2] * goal.dist) * (1 - k);
      }
      goal.dist = dist; settle();
    },
    /** Slide the ground along with a finger that moved (dx, dy) pixels. */
    slide(dx, dy, h) {
      if (!goal) return;
      const s = 2 * slope / h * goal.dist, { r } = axes(goal.yaw, goal.pitch), up = dy * s / Math.sin(goal.pitch);
      goal.x += -r[0] * dx * s - Math.cos(goal.yaw) * up; goal.z += -r[2] * dx * s - Math.sin(goal.yaw) * up;
      settle();
    },
    turn(dx, dy) {
      if (!goal) return;
      goal.yaw -= dx * 0.006; goal.pitch = clamp(goal.pitch + dy * 0.005, 0.25, 1.5); settle();
    },
  };
  function settle() {
    touched = true;
    goal.x = clamp(goal.x, box[0], box[1]); goal.z = clamp(goal.z, box[2], box[3]);
  }
  return cam;
}

const HOVER = { yaw: NORTH, pitch: 0.95, dist: 170 };
/** One viewer's Hover camera: over car `id` at (x, z), in the middle of what the panels leave free. */
export function hoverCamera(ground) {
  let now = { ...HOVER }, goal = { ...HOVER }, id = null, last = null, lag = [0, 0], y = 0, mid = null, middle = [0, 0], wait = 0;
  return {
    fov: FOV,
    reset() { goal = { ...HOVER }; now.yaw -= Math.round((now.yaw - goal.yaw) / (2 * Math.PI)) * 2 * Math.PI; },
    update(car, x, z, w, h, panels, dt) {
      wait -= dt;
      if (wait <= 0 && w && h) {
        wait = 0.5;
        const over = panels(), a = over && clearArea(w, h, over);
        if (a) middle = [(a.left + a.right - w) / 2, (a.top + a.bottom - h) / 2];
      }
      const k = -Math.expm1(-dt * 10), slow = -Math.expm1(-dt * 2.5), land = ground(x, z);
      if (car !== id) {   // another car: glide over to one nearby, cut to one far away
        const from = last && [last[0] - x, last[1] - z];
        lag = from && Math.hypot(...from) < 250 ? from : [0, 0];
        if (!from || Math.hypot(...from) >= 250) y = land;
        id = car;
      }
      const fade = Math.exp(-dt * 6);
      lag = lag.map((v) => Math.abs(v) < 0.02 ? 0 : v * fade);
      last = [x + lag[0], z + lag[1]];
      y += (land - y) * slow;   // crests and dips pass under the camera instead of rocking it
      mid = mid ? mid.map((v, i) => v + (middle[i] - v) * slow) : middle.slice();
      for (const i in now) now[i] = Math.abs(goal[i] - now[i]) < 1e-4 ? goal[i] : now[i] + (goal[i] - now[i]) * k;
      // aim beside the car, so that it sits in the middle of the free part of the screen
      const s = 2 * slope / h * now.dist, { r, f } = axes(now.yaw, now.pitch), up = mid[1] * s / Math.sin(now.pitch);
      const at = [last[0] - r[0] * mid[0] * s - Math.cos(now.yaw) * up, y, last[1] - r[2] * mid[0] * s - Math.sin(now.yaw) * up];
      const p = at.map((v, i) => v - f[i] * now.dist);
      p[1] = Math.max(p[1], ground(p[0], p[2]) + 3);
      return { position: p, target: at, dist: now.dist };
    },
    zoom(k) { goal.dist = clamp(goal.dist * k, 35, 1200); },
    turn(dx, dy) { goal.yaw -= dx * 0.006; goal.pitch = clamp(goal.pitch + dy * 0.005, 0.25, 1.5); },
  };
}

const ink = (color) => {   // black or white, whichever reads on this team colour
  const m = /^#?([0-9a-f]{6})$/i.exec(color || ""), n = m ? parseInt(m[1], 16) : 0x888888;
  return 0.3 * (n >> 16) + 0.59 * (n >> 8 & 255) + 0.11 * (n & 255) > 140 ? "#0b0c14" : "#fff";
};

/** Position discs and name tags. `marks` = [{id, x, y, size, pos, name, color, sel, dim}] in CSS px, `size` = how long the
 *  car is on screen. `tags` (a Map the caller keeps) remembers which names are up and on which side, so that they stay put. */
export function drawMarks(ctx, marks, tags, w, h, dt) {
  const order = marks.slice().sort((a, b) => b.sel - a.sel || a.dim - b.dim || (a.pos ?? 99) - (b.pos ?? 99)), taken = [];
  const hits = (m, b, gap) => taken.some((o) => o.id !== m.id && b[0] < o[2] + gap && b[2] > o[0] - gap && b[1] < o[3] + gap / 4 && b[3] > o[1] - gap / 4);
  const take = (m, b) => taken.push(Object.assign(b, { id: m.id }));
  ctx.textBaseline = "middle";
  for (const m of order) {
    m.r = (m.sel ? 11 : m.dim ? 6 : 9) - (w < 700 ? 2 : 0);
    m.top = m.y - Math.max(0, m.size - 14) * 0.7;   // close up: above the car, not on it
    take(m, [m.x - m.r, m.top - m.r, m.x + m.r, m.top + m.r]);
  }
  for (const m of order) {
    ctx.font = "700 13px 'Titillium Web', -apple-system, sans-serif";
    const tw = ctx.measureText(m.name).width + 12, up = m.top - m.r - 14, tag = tags.get(m.id) || { side: 0, alpha: 0 };
    const places = [[m.x - tw / 2, up - 9, m.x + tw / 2, up + 9], [m.x + m.r + 5, m.top - 9, m.x + m.r + 5 + tw, m.top + 9],
      [m.x - m.r - 5 - tw, m.top - 9, m.x - m.r - 5, m.top + 9]];
    // a name keeps its side while there is room, and only moves to another one once it has faded out
    const free = (i) => places[i][0] > 2 && places[i][2] < w - 2 && !hits(m, places[i], tag.alpha > 0.5 ? 0 : 4);
    if (tag.alpha === 0 && !free(tag.side)) tag.side = Math.max(0, [0, 1, 2].findIndex(free));
    const room = !m.dim && free(tag.side);
    m.box = places[tag.side];
    if (room || m.sel) take(m, m.box);
    tag.alpha = clamp(tag.alpha + (room ? dt : -dt) * 6, 0, 1);
    m.alpha = m.sel ? 1 : tag.alpha;
    tags.set(m.id, tag);
  }
  for (const m of order.reverse()) {   // the selected car and the leaders end up on top
    if (m.x < -60 || m.x > w + 60 || m.top < -20 || m.y > h + 20) continue;
    ctx.globalAlpha = m.dim ? 0.65 : 1;
    if (m.y - m.top > m.r) {
      ctx.strokeStyle = "rgba(255,255,255,.75)"; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(m.x, m.top + m.r); ctx.lineTo(m.x, m.y); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(m.x, m.top, m.r, 0, Math.PI * 2);
    ctx.fillStyle = m.color || "#888"; ctx.fill();
    ctx.strokeStyle = m.sel ? "#fff" : "rgba(8,9,16,.85)"; ctx.lineWidth = m.sel ? 3 : 1.5; ctx.stroke();
    if (!m.dim && m.pos != null) {
      ctx.font = `700 ${m.r + (m.sel || m.r > 8 ? 2 : 3)}px 'Titillium Web', -apple-system, sans-serif`;
      ctx.textAlign = "center"; ctx.fillStyle = ink(m.color); ctx.fillText(String(m.pos), m.x, m.top + 0.5);
    }
    if (m.alpha > 0.02) {
      const [x0, y0, x1, y1] = m.box;
      ctx.globalAlpha = m.alpha;
      ctx.fillStyle = m.sel ? "#fff" : "rgba(11,12,20,.86)";
      ctx.beginPath(); ctx.roundRect(x0, y0, x1 - x0, y1 - y0, 4); ctx.fill();
      ctx.font = "700 13px 'Titillium Web', -apple-system, sans-serif";
      ctx.textAlign = "center"; ctx.fillStyle = m.sel ? "#0b0c14" : "#fff"; ctx.fillText(m.name, (x0 + x1) / 2, (y0 + y1) / 2 + 0.5);
    }
  }
  ctx.globalAlpha = 1;
}
