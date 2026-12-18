// /timetrial : one track per type (power, technical, flowing) for the week. A team's script drives it alone and
// its fastest valid lap is ranked; tracks and boards change every Monday 00:00 Pacific (race/timetrial.py).
import { S, on } from "../../store.js";
import { api } from "../../net.js";
import * as C from "../components.js";
import { esc, lap, cap, until } from "../../fmt.js";
import { page, teamColor, loading, errorBox } from "./common.js";
import { openLogin } from "../account.js";

// Project the circuit and the complete record run into the same coordinate system.
// SVG's default paced motion would give the car a constant speed.
function recordMap(t) {
  const leader = t.board[0];
  if (!leader || !t.ghost?.length) return C.trackMap(t.outline, t.name) +
    (leader ? '<small class="muted">Ghost available when a new record is set.</small>' : "");
  const xs = t.outline.map(p => p[0]), ys = t.outline.map(p => p[1]);
  const left = Math.min(...xs), top = Math.max(...ys);
  const width = Math.max(...xs) - left, height = top - Math.min(...ys);
  const scale = Math.min(320 / width, 160 / height);
  const point = (x, y) => [180 + (x - left - width / 2) * scale, 100 + (top - y - height / 2) * scale];
  const line = t.outline.map(([x,y]) => point(x,y).join(",")).join(" ");
  const points = t.ghost.map(([,x,y]) => point(x,y));
  const duration = t.ghost.at(-1)[0];
  const times = t.ghost.map(([time]) => time / duration);
  return `<div class="tt-ghost">
    <svg viewBox="0 0 360 200" role="img" aria-label="${esc(leader.team)} record run on ${esc(t.name)}"
         data-record="${esc(t.type + "-" + leader.at + "-" + leader.team)}">
      <polygon points="${line}" fill="none" stroke="var(--line-3)" stroke-width="9" stroke-linejoin="round"/>
      <polyline points="${points.join(" ")}" stroke="#76e9fa" stroke-opacity=".55" stroke-width="1.5" fill="none"/>
      <g fill="#8bf2ff" stroke="#06161f" stroke-width="1" opacity=".92">
        <circle r="12" fill="#72eeff" fill-opacity=".16" stroke="none"/>
        <path d="M-9 -5H-6V-3H2L8 -1V-4H10V4H8V1L2 3H-6V5H-9Z"/>
        <path d="M-6 -5h4v2h-4z M-6 3h4v2h-4z M3 -5h3v2H3z M3 3h3v2H3z" fill="white"/>
        <ellipse rx="2.5" ry="1.4" fill="#102533"/>
        <animateMotion values="${points.join(";")}" keyTimes="${times.join(";")}" calcMode="linear"
          rotate="auto" dur="${duration}s" repeatCount="indefinite"/>
      </g>
    </svg>
    <div class="card__foot"><span>Ghost · <b>${esc(leader.team)}</b> · Best ${lap(leader.time)}</span>
      <button class="btn btn--sm" data-ghost>Pause</button></div>
  </div>`;
}

export async function mount(el, _p, q) {
  const main = page(el, loading());
  let d = null, week = q.get("week") || "";
  async function load() {
    try { d = await api("/api/timetrial" + (week ? "?week=" + encodeURIComponent(week) : "")); }
    catch (e) { if (!d) main.innerHTML = errorBox(e); return; }   // a failed refresh keeps the board on screen
    render();
  }
  function render() {
    const playback = new Map();
    for (const svg of main.querySelectorAll("[data-record]")) {
      playback.set(svg.dataset.record, { time: svg.getCurrentTime(), paused: svg.animationsPaused() });
    }
    const me = S.auth.user, mine = d.me || {}, cur = d.week === d.current, last = mine.last;
    const busy = mine.running || mine.queued;
    const status = !me ? "" : mine.running ? `Your car is on track (${esc(cap(d.running.type))})…`
      : mine.queued ? `Your run is waiting: ${mine.queued} in the queue`
      : last ? (last.time != null ? `Last run (${esc(cap(last.type))}): ${lap(last.time)}${last.pb ? ", a new personal best" : ""} · laps ${last.laps.map((t) => t == null ? "deleted" : lap(t)).join(", ")}`
        : `Last run (${esc(cap(last.type))}): ${esc(last.error || "no valid lap")}`) : "";
    const watch = (id, text) => `<a class="btn btn--sm" href="/timetrial/watch?id=${encodeURIComponent(id)}">${esc(text)}</a>`;
    const streams = [];
    if (d.running?.watch) streams.push(watch(d.running.watch, `Watch live · ${d.running.team} · ${cap(d.running.type)}`));
    if (mine.watch && !mine.running) streams.push(watch(mine.watch, mine.queued ? "Watch my queued run" : "Replay my run"));
    for (const r of d.recent || []) {
      if (r.watch !== mine.watch) streams.push(watch(r.watch, `Replay · ${r.team} · ${cap(r.type)}`));
    }
    const card = (t) => `<section class="card"><h2 class="card__h">${esc(cap(t.type))}<small>${t.name ? esc(t.name) + " · " + t.length_km + " km · " + (t.turns || "?") + " corners" : "Track built with the week's first run"}</small></h2>
      ${t.outline ? `<div style="padding:0 var(--s-4)">${recordMap(t)}</div>` : ""}
      <div class="table-wrap"><table class="tbl tbl--compact"><thead><tr><th class="c">POS</th><th class="l">TEAM</th><th>LAP</th><th>GAP</th></tr></thead><tbody>
      ${t.board.map((r) => `<tr class="${r.team === me ? "own" : ""}" style="${C.teamStyle(teamColor(r.team))}"><td class="pos">${r.pos}</td><td class="l"><div class="team"><i class="tick"></i><b>${esc(r.team)}</b></div></td><td><b>${lap(r.time)}</b></td><td class="muted">${r.pos === 1 ? "" : "+" + r.gap.toFixed(3)}</td></tr>`).join("")
        || `<tr><td colspan="4" class="c muted">No times yet this week.</td></tr>`}
      </tbody></table></div>
      ${cur ? `<div class="card__foot">${me ? `<button class="btn btn--primary btn--sm" data-run="${t.type}" ${busy ? "disabled" : ""}>Run &amp; watch</button>` : `<button class="btn btn--sm" data-a="login">Log in to set a time</button>`}</div>` : ""}</section>`;
    main.innerHTML = `<div class="title"><h1>Time trial · ${esc(d.week)}</h1>
        <span class="muted">${cur ? `One out lap and ${d.laps} timed laps against the record ghost. Anyone can watch your run. Leaving the track deletes the lap. New tracks and a fresh board in ${until(d.resets_at - Date.now() / 1000)}.` : `A past week. <a href="/timetrial">This week</a>`}</span></div>
      ${cur && streams.length ? `<section class="card card--pad"><div class="row tt-streams">${streams.join("")}</div></section>` : ""}
      ${status ? `<section class="card card--pad" aria-live="polite">${status}</section>` : ""}
      <div class="cars3">${d.tracks.map(card).join("")}</div>`;
    for (const svg of main.querySelectorAll("[data-record]")) {
      const prior = playback.get(svg.dataset.record);
      svg.setCurrentTime(prior?.time ?? 0);
      if (prior?.paused ?? matchMedia("(prefers-reduced-motion: reduce)").matches) {
        svg.pauseAnimations();
        svg.parentElement.querySelector("[data-ghost]").textContent = "Play";
      }
    }
  }
  main.addEventListener("click", async (e) => {
    const toggle = e.target.closest("[data-ghost]");
    if (toggle) {
      const svg = toggle.closest(".tt-ghost").querySelector("svg");
      if (svg.animationsPaused()) svg.unpauseAnimations();
      else svg.pauseAnimations();
      toggle.textContent = svg.animationsPaused() ? "Play" : "Pause";
      return;
    }
    const a = e.target.closest("[data-a=login]"); if (a) return openLogin(false);
    const b = e.target.closest("[data-run]"); if (!b) return;
    b.disabled = true;
    try {
      d = await api("/api/timetrial/run", { type: b.dataset.run });
      if (d.me?.watch && main.isConnected) location.assign("/timetrial/watch?id=" + encodeURIComponent(d.me.watch));
      else render();
    }
    catch (x) { C.toastErr(x); b.disabled = false; }
  });
  const off = on("auth", () => load());
  let lastLoad = performance.now();
  const iv = setInterval(() => {   // while my run is queued or on track: check every 3 s, else every 8 s
    const every = d && d.me && (d.me.running || d.me.queued) ? 3000 : 8000;
    if (document.hidden || performance.now() - lastLoad < every) return;
    lastLoad = performance.now();
    load();
  }, 1000);
  await load();
  return () => { off(); clearInterval(iv); };
}
