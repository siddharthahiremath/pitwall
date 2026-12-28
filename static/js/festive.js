// Holiday decorations belong to the site pages. The race always uses game weather.
import { local } from "./store.js";

const inSeason = (d = new Date()) => d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
let on = false;
export const festive = () => on;

// ---------------------------------------------------------------- lights under the top bar
const COLORS = ["#ff3b3b", "#ffd23f", "#2bd96b", "#3fa9ff", "#ff7ad9", "#ff9a2e"];
let strand = null;
function paintStrand() {
  const bar = document.getElementById("topbar");
  if (!bar) return;
  if (!on) { strand?.remove(); strand = null; return; }
  const n = Math.max(8, Math.round(innerWidth / 46));
  if (strand && +strand.dataset.n === n) return;
  strand?.remove();
  strand = document.createElement("div");
  strand.className = "xmas-lights";
  strand.dataset.n = n;
  strand.setAttribute("aria-hidden", "true");
  const ys = [];
  for (let i = 0; i < n; i++) {
    const b = document.createElement("i"), y = +(Math.sin((i + 0.5) / n * Math.PI * Math.ceil(n / 6)) ** 2 * 7).toFixed(1);   // swags
    b.style.setProperty("--c", COLORS[i % COLORS.length]);
    b.style.setProperty("--d", (i * 0.37 % 1.6).toFixed(2) + "s");
    b.style.setProperty("--y", y + "px");
    strand.append(b);
    ys.push(y - 2);   // the socket on top of the bulb
  }
  // The wire: one dark line through every socket, sagging a little between bulbs. x is in bulb slots (flex
  // space-around puts bulb i's centre at (i + 0.5) / n of the width), y in px.
  let d = `M0 ${ys[0] - 1} Q0.25 ${ys[0] + 2} 0.5 ${ys[0]}`;
  for (let i = 1; i < n; i++) d += ` Q${i} ${Math.max(ys[i - 1], ys[i]) + 4} ${i + 0.5} ${ys[i]}`;
  d += ` Q${n - 0.25} ${ys[n - 1] + 2} ${n} ${ys[n - 1] - 1}`;
  strand.insertAdjacentHTML("afterbegin", `<svg viewBox="0 0 ${n} 18" preserveAspectRatio="none"><path d="${d}"/></svg>`);
  bar.append(strand);
}

// ---------------------------------------------------------------- snow over the pages
let snow = null;
function startSnow() {
  if (snow || reduceMotion.matches) return;
  const c = document.createElement("canvas");
  c.className = "xmas-snow"; c.setAttribute("aria-hidden", "true");
  document.body.append(c);
  const ctx = c.getContext("2d");
  let w = 0, h = 0, dpr = 1, flakes = [], raf = 0, last = performance.now();
  const size = () => {
    dpr = Math.min(2, devicePixelRatio || 1); w = innerWidth; h = innerHeight;
    c.width = w * dpr; c.height = h * dpr;
    const n = Math.round(Math.min(160, w * h / 9000));
    while (flakes.length < n) flakes.push({ x: Math.random() * w, y: Math.random() * h, r: 0.8 + Math.random() * 2.2, s: 0.3 + Math.random(), p: Math.random() * 6.28 });
    flakes.length = n;
  };
  const frame = (now) => {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const live = document.body.dataset.route === "live";
    c.hidden = live;
    if (live || document.hidden) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.beginPath();
    for (const f of flakes) {
      f.y += (14 + 26 * f.s) * f.r * 0.45 * dt; f.p += dt * (0.6 + f.s);
      f.x += Math.sin(f.p) * 12 * dt;
      if (f.y > h + 4) { f.y = -4; f.x = Math.random() * w; }
      if (f.x < -4) f.x = w + 4; else if (f.x > w + 4) f.x = -4;
      ctx.moveTo(f.x + f.r, f.y); ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
    }
    ctx.fill();
  };
  size();
  addEventListener("resize", size);
  raf = requestAnimationFrame(frame);
  snow = { stop() { cancelAnimationFrame(raf); removeEventListener("resize", size); c.remove(); snow = null; } };
}

function paint() {
  const route = document.body.dataset.route;
  on = !!route && route !== "live" && inSeason() && local.get("pw_festive") !== "off";
  document.documentElement.classList.toggle("festive", on);
  paintStrand();
  if (on) startSnow(); else snow?.stop();
}
addEventListener("resize", () => { if (on) paintStrand(); });
reduceMotion.addEventListener?.("change", () => { snow?.stop(); paint(); });
addEventListener("pw:route", paint);
