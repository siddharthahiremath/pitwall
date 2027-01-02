// /benchmarks : the game's own test sessions (race/benchmark.py): a ranking per score, a card per version, head to head.
import { S } from "../../store.js";
import { api } from "../../net.js";
import * as C from "../components.js";
import { esc, at, until } from "../../fmt.js";
import { page, loading, errorBox } from "./common.js";

const SCORES = [["overall", "Overall"], ["quali", "Qualifying"], ["pace", "Race pace"], ["craft", "Racecraft"], ["clean", "Clean racing"]];
const ABOUT = {
  overall: "20% qualifying, 40% race pace, 25% racecraft, 15% clean racing.",
  quali: "First valid lap, alone on the track. The fastest bot scores 100, every 1% slower costs 5 points.",
  pace: "Four race laps from a standing start, alone on the track. The fastest bot scores 100, every 1% slower costs 5 points.",
  craft: "Where it finishes in traffic against what its grid slot and the best pace it has shown predict. 50 is as expected, every place is 10 points.",
  clean: "Contacts it caused, walls, track limits, wrecks and pit lane offences. No incidents is 100; it halves with every 5 per 10 laps.",
};
const PROBLEM = {
  slow: "Too slow to test: it needs more than 60 ms of its own time for an answer, computing or sleeping.",
  dear: "Not tested: it thinks for so long that not even one of its sessions fits into a round.",
  failed: "Failed all its tests so far",
};
const wrong = (v) => esc(PROBLEM[v.problem]) + (v.problem === "failed" && v.why ? `: ${esc(v.why)}.` : "") + " It is still tried now and then, or upload a changed script.";
const plus = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(d);
const gap = (g) => (g == null ? "—" : g > 0 ? `+${g.toFixed(2)}%` : "the best");
const num = (v, d = 1) => (v == null ? "—" : v.toFixed(d));

export async function mount(el, _p, q) {
  let score = SCORES.some(([key]) => key === q.get("score")) ? q.get("score") : "overall", team = q.get("team"), ver = Number(q.get("version")) || null, data = null, dead = false;
  const main = page(el, loading());

  const versions = (o) => data.versions.filter((v) => v.owner === o);           // oldest first
  // The ranking has each team's newest version with this score: an old one stays until the new one has been tested.
  function ranking() {
    const by = new Map();
    const lost = new Set(data.versions.filter((v) => v.current && v.problem).map((v) => v.owner));     // nothing older stands in for those
    for (const v of data.versions) {
      if (!v.scores[score] || (!v.current && lost.has(v.owner))) continue;
      const prior = by.get(v.owner);
      // Scores from a previous game era can't be compared directly.
      const previous = prior && prior.era === v.era ? { n: prior.n, score: prior.scores[score][0] } : null;
      by.set(v.owner, { ...v, previous });
    }
    return [...by.values()].sort((a, b) => b.scores[score][0] - a.scores[score][0] || a.owner.localeCompare(b.owner));
  }

  function status() {
    if (!data.on) return "The benchmark is switched off on this server.";
    const last = data.last && data.last.sessions ? `Last round ${at(data.last.at)}: ${data.last.sessions} session${data.last.sessions === 1 ? "" : "s"}.` : "";
    if (data.running) return `<span class="dot dot--good"></span> A round is in progress${data.session ? `, now ${data.session.kind === "race" ? "a race" : "a solo run"}` : ""}. ${last}`;
    if (data.waiting) return `The next round is due: ${esc(data.waiting)}. ${last}`;
    return `${last} ${data.next_at ? `Next round ${data.next_at > data.now ? "in about " + until(data.next_at - data.now) : "any moment now"}.` : ""}`;
  }

  function bars() {
    const rows = ranking(), waiting = data.on ? data.versions.filter((v) => v.new && !v.benched) : [];
    const late = data.versions.filter((v) => v.current && !v.new && !v.problem && !v.scores[score]);
    const bad = data.versions.filter((v) => v.current && v.problem), benched = data.versions.filter((v) => v.new && v.benched);
    const note = (title, list) => (list.length ? `<p class="bench__note"><b>${title}:</b> ${list.map((v) => `${esc(v.owner)} v${v.n}`).join(", ")}</p>` : "");
    return `<section class="card"><h2 class="card__h">${SCORES.find((x) => x[0] === score)[1]}<small>Higher is better · 0–100</small></h2>
      <div class="bench__columns" aria-hidden="true"><span>Team</span><span>Score</span><span>Previous</span></div>
      <ol class="bench">${rows.map((v, i) => {
        const [s, e] = v.scores[score], lo = Math.max(0, s - e), hi = Math.min(100, s + e);
        const next = waiting.find((w) => w.owner === v.owner);
        const prev = v.previous;
        return `<li><button type="button" data-team="${esc(v.owner)}" data-ver="${v.n}" class="bench__row${v.owner === S.auth.user ? " own" : ""}" aria-pressed="${v.owner === team}" style="${C.teamStyle(v.color)}"
            title="${esc(v.owner)} v${v.n}: ${s.toFixed(1)}, 95% interval ${lo.toFixed(1)} to ${hi.toFixed(1)}">
          <span class="bench__pos">${i + 1}</span><span class="bench__name"><b>${esc(v.owner)}</b><small>v${v.n}${v.old ? " · old" : ""}${next ? ` · v${next.n} waiting` : ""}</small></span>
          <span class="bench__bar"><i style="width:${s}%"></i><u style="left:${lo}%;width:${hi - lo}%"></u></span>
          <span class="bench__val"><b>${s.toFixed(1)}</b><small>± ${e.toFixed(1)}</small></span>
          <span class="bench__prev"><span class="sr-only">Previous score </span>${prev ? `<b>${prev.score.toFixed(1)}</b><small>v${prev.n}</small>` : "—"}</span></button>
          <a class="bench__laps" href="/team/${encodeURIComponent(v.owner)}/telemetry" aria-label="Current race laps for ${esc(v.owner)}">Laps</a></li>`; }).join("")}</ol>
      ${rows.length ? "" : `<div class="empty">${data.on ? "No results yet. Scores appear here after the first round. Racecraft and the overall score need at least two teams." : "No results."}</div>`}
      ${note("Waiting for their first benchmark", waiting)}${note("Not enough sessions for this score yet", late)}
      ${bad.map((v) => `<p class="bench__note"><b>${esc(v.owner)} v${v.n}:</b> ${wrong(v)}</p>`).join("")}${note("Not tested until the account is verified", benched)}
      <div class="card__foot"><span>${ABOUT[score]}</span><span>The line shows the 95% interval. Overlapping lines mean the results are too close to call.</span></div></section>`;
  }

  function card() {
    const all = versions(team);
    if (!all.length) return `<section class="card"><h2 class="card__h">Scorecard</h2><div class="empty">Pick a team to see its scores.</div></section>`;
    // On arrival after deployment, show the pending run and leave the ranked version selectable.
    const pending = team === S.auth.user && all.find((x) => x.current && (x.new || x.problem));
    const v = all.find((x) => x.n === ver) || pending || [...all].reverse().find((x) => x.scores[score]) || all[all.length - 1];
    const old = all.slice(0, all.indexOf(v)).reverse().find((x) => x.solo || x.races);
    const change = (k) => {
      const a = v.scores[k], b = old && old.scores[k];
      if (!a || !b || v.era !== old.era) return `<td class="muted">—</td>`;
      const d = a[0] - b[0], sure = Math.abs(d) > Math.hypot(a[1], b[1]);
      return `<td class="${sure ? (d > 0 ? "bench__up" : "bench__down") : "muted"}" title="${sure ? "A clear change" : "Within the margin of error"}">${plus(d)}</td>`;
    };
    const facts = [["Sessions", `${v.solo} solo, ${v.races} race${v.races === 1 ? "" : "s"}`], ["Rank", v.rank ? (v.rank[0] === v.rank[1] ? `P${v.rank[0]}` : `between P${v.rank[0]} and P${v.rank[1]}`) : "—"],
      ["Lap time to the best", gap(v.quali_gap)], ["Race pace to the best", gap(v.pace_gap)],
      ["Places won against expectation", v.places == null ? "—" : `${plus(v.places)} per race`], ["Passes made / lost", v.races ? `${v.won} / ${v.lost}` : "—"],
      ["Incidents per 10 laps", num(v.inc10)], ["Sessions it dropped out of", v.out || 0]];
    return `<section class="card bench__card" style="${C.teamStyle(v.color)}"><h2 class="card__h"><span><i class="tick"></i> <a href="/team/${encodeURIComponent(team)}">${esc(team)}</a> v${v.n}</span><small>${v.old ? "scores from before the last change to the game" : v.current ? "racing now" : "earlier version"}, since ${at(v.since)}</small></h2>
      ${all.length > 1 ? `<nav class="bench__vers" aria-label="Versions">${all.map((x) => `<button type="button" class="btn btn--sm" data-ver="${x.n}" aria-pressed="${x === v}">v${x.n}</button>`).join("")}</nav>` : ""}
      ${v.problem ? `<p class="bench__note">${wrong(v)}</p>` : ""}
      ${v.new || !Object.keys(v.scores).length ? (v.problem ? "" : `<div class="empty">${v.benched ? "Not tested until the account is verified." : !v.new ? "Not enough sessions yet."
        : data.on ? "Waiting for its first benchmark. New scripts go to the front of the next round." : "Never tested."}</div>`) : `<table class="tbl tbl--compact"><thead><tr><th class="l">SCORE</th><th></th><th>±</th><th>${old ? "VS v" + old.n : "CHANGE"}</th></tr></thead><tbody>
        ${SCORES.map(([k, n]) => `<tr><td class="l">${n}</td><td><b>${v.scores[k] ? v.scores[k][0].toFixed(1) : "—"}</b></td><td class="muted">${v.scores[k] ? v.scores[k][1].toFixed(1) : ""}</td>${change(k)}</tr>`).join("")}</tbody></table>
      <dl class="bench__facts">${facts.map(([k, x]) => `<div><dt>${k}</dt><dd>${x}</dd></div>`).join("")}</dl>`}</section>`;
  }

  function duels() {
    const rows = [];
    for (const [pair, [n, won]] of Object.entries(data.h2h)) {
      const [a, b] = pair.split("|");
      if (a === team) rows.push([b, n, won]); else if (b === team) rows.push([a, n, n - won]);
    }
    if (!team || !rows.length) return "";
    rows.sort((x, y) => y[2] / y[1] - x[2] / x[1] || y[1] - x[1] || x[0].localeCompare(y[0]));
    return `<section class="card"><h2 class="card__h">Head to head<small>${esc(team)}</small></h2><div class="table-wrap bench__duels"><table class="tbl tbl--compact">
      <thead><tr><th class="l">AGAINST</th><th>RACES</th><th>AHEAD</th><th>SHARE</th></tr></thead><tbody>${rows.map(([o, n, w]) => `<tr><td class="l"><b>${esc(o)}</b></td><td>${n}</td><td>${w}</td><td>${Math.round(100 * w / n)}%</td></tr>`).join("")}</tbody></table></div>
      <div class="card__foot"><span>Benchmark races it finished ahead in, with all the versions listed here.</span></div></section>`;
  }

  function paint() {
    if (!team || !versions(team).length) team = (versions(S.auth.user || "").length ? S.auth.user : (ranking()[0] || data.versions[0] || {}).owner) || null;
    const focus = main.contains(document.activeElement) ? document.activeElement : null;
    main.innerHTML = `<div class="title"><h1>Benchmarks</h1><span class="muted">${status()}</span></div>
      <nav class="tabs" aria-label="Scores">${SCORES.map(([k, n]) => `<a href="/benchmarks?score=${k}" data-score="${k}" class="${k === score ? "on" : ""}"${k === score ? ' aria-current="page"' : ""}>${n}</a>`).join("")}</nav>
      <details class="bench__guide"${main.querySelector(".bench__guide")?.open ? " open" : ""}>
        <summary>How scoring works</summary>
        <dl>${SCORES.map(([k, n]) => `<div><dt>${n}</dt><dd>${ABOUT[k]}</dd></div>`).join("")}</dl>
      </details>
      <div class="grid2 bench__grid"><div class="stack">${bars()}</div><div class="stack">${card()}${duels()}</div></div>
      <p class="muted">The game runs these sessions itself, with every team's current script: real races, sped up, on circuits, weather and grid slots that are the same for everyone. When a change to the game affects the driving, a script keeps its old scores, marked "old", until it has been tested enough again (3 sessions of each kind); after that only the new ones count. Nothing here counts for the championship. <a href="/rules">Full race rules</a></p>`;
    if (focus) {
      const { score, team, ver } = focus.dataset;
      const next = focus.matches("summary") ? main.querySelector("summary")
        : focus.href ? [...main.querySelectorAll("a")].find(a => a.href === focus.href)
        : [...main.querySelectorAll("button")].find(b => b.dataset.score === score && b.dataset.team === team && b.dataset.ver === ver);
      next?.focus({ preventScroll: true });
    }
  }
  async function load() {
    try { data = await api("/api/benchmarks"); if (!dead) paint(); } catch (e) { if (!data && !dead) main.innerHTML = errorBox(e); }
  }
  main.addEventListener("click", (e) => {
    const t = e.target.closest("[data-score],[data-team],[data-ver]");
    if (!t || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopPropagation();
    if (t.dataset.score) { score = t.dataset.score; ver = null; }
    else { if (t.dataset.team) team = t.dataset.team; ver = +t.dataset.ver; }
    history.replaceState(null, "", `/benchmarks?score=${score}${team ? "&team=" + encodeURIComponent(team) : ""}${ver ? "&version=" + ver : ""}`);
    paint();
    if (t.dataset.team && innerWidth <= 960) main.querySelector(".bench__card")?.scrollIntoView({ block: "start" });   // it is below the ranking there
  });
  await load();
  const timer = setInterval(() => { if (!document.hidden) load(); }, 30000);
  return () => { dead = true; clearInterval(timer); };
}
