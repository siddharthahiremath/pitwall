// Keep private data out of S.snaps, replays, local storage and public car records.
import { S, selectedCar } from "../store.js";
import { api } from "../net.js";
import { clamp, esc, speed, speedUnit } from "../fmt.js";

let session = null;
const canInspect = c => !S.demo && !S.sample && !S.latest?.pitReplay && !c?.victory && !c?.retired && c?.st !== "retired" && !!S.auth.token && !!S.auth.user && c?.owner === S.auth.user;
const current = () => session && session.token === S.auth.token && session.feed === S.feed &&
  canInspect(selectedCar()) && !document.hidden && !document.body.classList.contains("hud-off");

export function stopDecisions() {
  clearTimeout(session?.timer);
  session = null;
}

export function invalidateDecisions() {
  // Track geometry may arrive after the first frame. Drop old values without
  // turning off a viewer's choice when the same account stays connected.
  if (!session) return;
  if (session.token !== S.auth.token || session.owner !== S.auth.user || session.feed !== S.feed)
    return stopDecisions();
  session.cars = null;
  session.expires = 0;
  session.revision++;
}

// Overlapping half-second windows cover normal polling jitter. The cars on
// screen are up to 20 s behind live (js/playout.js): keep that much history,
// only in this private session.
function mergeWindows(previous, cars) {
  for (const [id, d] of Object.entries(cars || {})) {
    const old = previous?.[id]?.frames;
    if (!old || !d?.frames?.length || d.t < previous[id].t) continue;
    const first = d.frames[0].t;
    d.frames = old.filter(f => f.t < first && f.t >= d.t - 24).concat(d.frames);
  }
  return cars;
}

export function startDecisions() {
  stopDecisions();
  if (!canInspect(selectedCar())) return;
  const view = session = { revision: 0, owner: S.auth.user, token: S.auth.token, feed: S.feed, status: "Connecting…" };
  async function poll() {
    if (session !== view) return;
    if (view.token !== S.auth.token || view.feed !== S.feed) return stopDecisions();
    if (!current()) view.cars = null;
    else {
      try {
        const revision = view.revision, sent = performance.now();
        const data = await api("/api/my/decisions?feed=" + encodeURIComponent(view.feed));
        if (session !== view) return;
        view.cars = revision === view.revision && current() ? mergeWindows(view.cars, data.cars) : null;
        view.expires = sent + 1000;
        view.status = "Waiting for a live decision";
      } catch (e) {
        if (session !== view) return;
        if (e.status === 401 || e.status === 404) {
          view.cars = null;
          view.status = e.status === 401 ? "Session expired. Sign in again."
            : "Live decisions unavailable. Restart the server with the updated code.";
          return;
        }
        view.cars = null;
        view.status = "Feed unavailable · retrying";
      }
    }
    view.timer = setTimeout(poll, view.cars ? 200 : 1000);
  }
  poll();
}

export function inspecting(c) {
  return !!session && c?.id === S.selected && canInspect(c) && current();
}

export function decisionFor(c) {
  if (!inspecting(c) || !(performance.now() < session.expires)) return null;
  const latest = session.cars?.[c.id];
  if (!latest) return null;
  // The private feed can lead the interpolated car by several control ticks.
  // Never show a future command or carry an old intent across a stalled feed.
  const t = c.motion?.t ?? S.latest?.t;
  let sample = latest;
  if (latest.frames && Number.isFinite(t)) {
    sample = latest.frames.findLast(frame => frame.t <= t + .001);
    if (!sample || t - sample.t > .4) return null;
  }
  const result = { ...sample };
  // Between position frames the public pedals are smoothly blended. Prefer
  // the exact applied tick when available, then fall back to the live feed.
  if (!latest.frames || !Number.isFinite(t) || t - sample.t > .051) {
    if (Number.isFinite(c.thr)) result.throttle = c.thr;
    if (Number.isFinite(c.brk)) result.brake = c.brk;
    if (Number.isFinite(c.str) && !c.noSteering) result.steer = c.str;
  }
  if (result.braking_distance != null && Number.isFinite(t) && Number.isFinite(sample.t))
    result.braking_distance = Math.max(0, result.braking_distance - Math.max(0, t - sample.t) * c.v);
  return result;
}

export function decisionPanel(c, displayed = c) {
  if (!c || S.demo || S.sample || S.latest?.pitReplay || c.victory) return "";
  if (!S.auth.user) return `<button class="decision-toggle" data-act="decision-login">
    <span>Live decisions</span><small>Sign in to view your bot</small></button>`;
  if (c.retired || c.st === "retired") return "";
  if (!canInspect(c)) {
    const mine = S.latest?.cars.find(car => canInspect(car) && !car.retired && car.st !== "retired");
    if (mine) return `<button class="decision-toggle" data-act="decision-follow">
      <span>Live decisions</span><small>Follow my bot ›</small></button>`;
    return `<div class="decision-toggle"><span>Live decisions</span><small>Only ${esc(c.owner)} can view this car</small></div>`;
  }
  const d = decisionFor(displayed);
  const header = `<button class="decision-toggle" data-act="decisions" aria-pressed="${!!session}">
    <span>Live decisions</span><small>Private · ${session ? "On" : "Off"}</small></button>`;
  if (!session) return header;
  if (!d) return header + `<div class="muted">${session.status}</div>`;
  const percent = v => Math.round(100 * v) + "%";
  const rows = [
    ["Steer", percent(d.steer ?? 0)], [d.throttle < 0 ? "Reverse" : "Throttle", percent(Math.abs(d.throttle ?? 0))], ["Brake", percent(d.brake ?? 0)],
    ["Line", d.line != null && d.line.toFixed(1) + " m", "#55edaa"],
    ["Speed goal", d.target_speed != null && speed(d.target_speed) + " " + speedUnit()],
    ["Brake in", d.braking_distance != null && Math.round(d.braking_distance) + " m", "#ff786f"],
    ["Target ID", d.target_car, "#ffd769"], ["Risk", d.risk != null && percent(d.risk), "#ffad65"],
    ["ERS request", d.ers != null && (d.ers < 0 ? "Harvest " : d.ers > 0 ? "Deploy " : "") + percent(Math.abs(d.ers))], ["DRS request", d.drs != null && d.drs + "%"], ["Pit", d.pit && "Requested"],
  ];
  return header + `<div class="decision-data">
    ${d.intent ? `<strong>${esc(d.intent)}</strong>` : ""}
    ${rows.filter(([,v]) => v !== false && v != null).map(([label,value,color]) =>
      `<span>${label}<b style="color:${color || "inherit"}">${value}</b></span>`).join("")}
    <small>┄ Estimated path · 0.5 s</small></div>`;
}

// Extrapolate measured travel direction, yaw and acceleration, including
// grip-limited turns, slides and reversing. Stop at zero rather than bouncing.
export function predictedPath(c, d) {
  const motion = c.motion;
  const dt = .025, path = [];
  let x = c.x, y = c.y, v = Math.max(0, c.v), distance = 0;
  let h = motion?.direction ?? (c.h);
  const yaw = motion?.yaw ?? v * Math.tan(clamp(d.steer ?? 0, -1, 1) * .32) / 3.6;
  const acceleration = motion?.acceleration ?? 0;
  for (let i = 0; i < 20 && v > 0; i++) {
    const stepTime = acceleration < 0 ? Math.min(dt, -v / acceleration) : dt;
    const step = (v + .5 * acceleration * stepTime) * stepTime;
    x += step * Math.cos(h + yaw * stepTime / 2);
    y += step * Math.sin(h + yaw * stepTime / 2);
    h += yaw * stepTime;
    v += acceleration * stepTime;
    distance += step;
    if (distance >= 2) path.push([x, y]);
  }
  return path;
}


export function drawDecision(ctx, c, cars, d, project) {
  const t = S.track;
  if (!t?.centerline?.length || !Number.isFinite(c.s)) return;
  const n = t.centerline.length;
  // The fast feed updates x/y between slow lap-distance snapshots.
  // Project the displayed car onto the nearest centreline segment.
  let start = c.s, best = Infinity;
  for (let i = 0; i < n; i++) {
    const a = t.centerline[i], b = t.centerline[(i+1)%n];
    const dx = b[0]-a[0], dy = b[1]-a[1], x = c.x-a[0], y = c.y-a[1];
    const f = Math.max(0, Math.min(1, (x*dx + y*dy) / (dx*dx + dy*dy || 1)));
    const dist = (x-f*dx)**2 + (y-f*dy)**2;
    if (dist >= best) continue;
    best = dist;
    start = t.s[i] + f * ((t.s[i+1] ?? t.length) - t.s[i]);
  }
  const point = (ahead, offset) => {
    const s = (start + ahead) % t.length;
    let i = 0, end = n;
    while (end-i > 1) {
      const mid = (i+end) >> 1;
      if (t.s[mid] <= s) i = mid; else end = mid;
    }
    const j = (i+1)%n, a = t.centerline[i], b = t.centerline[j];
    const f = (s-t.s[i]) / ((t.s[end] ?? t.length)-t.s[i] || 1);
    const angle = t.heading[j]-t.heading[i];
    const h = t.heading[i] + f*Math.atan2(Math.sin(angle), Math.cos(angle));
    return project(a[0] + (b[0]-a[0])*f - Math.sin(h)*offset,
      a[1] + (b[1]-a[1])*f + Math.cos(h)*offset);
  };
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  function stroke(points, color, dashed = false) {
    ctx.beginPath();
    let pen = false;
    for (const p of points) {
      if (!p) { pen = false; continue; }
      if (pen) ctx.lineTo(...p); else ctx.moveTo(...p);
      pen = true;
    }
    ctx.setLineDash(dashed ? [5,5] : []);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "rgba(9,14,23,.65)";
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  if (!c.inPit && d.line != null) stroke(Array.from({length: 41}, (_,i) => point(3 + i*2, d.line)), "#55edaa");
  stroke(predictedPath(c, d).map(([x,y]) => project(x,y)), "#c8a3ff", true);
  if (!c.inPit && d.braking_distance != null) {
    const line = d.line ?? 0;
    stroke([point(d.braking_distance, line-2), point(d.braking_distance, line+2)], "#ff635d");
  }
  const target = cars.find(other => other.id === d.target_car);
  if (target) {
    const p = project(target.x, target.y, .8);
    if (p) {
      ctx.setLineDash([]);
      if (d.risk > 0) {
        ctx.fillStyle = "rgba(255,130,40," + (.1 + .3*d.risk) + ")";
        ctx.beginPath();
        ctx.arc(...p, 14 + 14*d.risk, 0, 2*Math.PI);
        ctx.fill();
      }
      ctx.strokeStyle = "#ffd769";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(...p, 14, 0, 2*Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Coordinates are CSS pixels in either the strategy map or the 3D guide.
export function drawDecisionReadout(ctx, d, x, y, scale = 1) {
  const canvas = ctx.canvas;
  const pct = v => Math.round((v ?? 0)*100) + "%";
  const steer = Math.round(Math.abs(d.steer || 0)*100) === 0 ? "Straight" : d.steer > 0 ? "Left" : "Right";
  const title = d.intent || (d.pit ? "Pit requested" : "Live decisions");
  const inputs = steer + (steer !== "Straight" ? " " + pct(Math.abs(d.steer)) : "") +
    (d.throttle < 0 ? "   Reverse " : "   Gas ") + pct(Math.abs(d.throttle ?? 0)) + "   Brake " + pct(d.brake);
  const width = Math.min(226, canvas.clientWidth-12);
  const left = clamp(x-width/2, 6, canvas.clientWidth-width-6);
  const top = clamp(y, 6, canvas.clientHeight-54);
  ctx.save();
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "rgba(9,14,23,.92)";
  roundRect(ctx, left, top, width, 48, 8);
  ctx.fill();
  ctx.fillStyle = "#55edaa";
  ctx.font = "bold 13px system-ui";
  ctx.fillText(title, left+10, top+18, width-20);
  ctx.fillStyle = "#fff";
  ctx.font = "12px system-ui";
  ctx.fillText(inputs, left+10, top+36, width-20);
  ctx.restore();
}
