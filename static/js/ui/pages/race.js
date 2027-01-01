// /results/:division/:number : results, qualifying grid, safety-car and weather timeline.
// /race/:id, by start time, moves there once that division's results are in.
import { raceLinks } from "./race-links.js";
import { addPlayer, getProfile } from "./profile.js";
import { finishGap, finishTime } from "../race-data.js";
import { api, getData } from "../../net.js";
import { navigate } from "../../router.js";
import * as C from "../components.js";
import { esc, lap, cap, carParts, raceEpoch, day, at } from "../../fmt.js";
import { page, sampleNote, teamColor, loading, errorBox } from "./common.js";

const DIVISIONS = ["f1", "f2", "f3"];
export async function mount(el, { id, division: asked, number }, query) {
  const main = page(el, loading());
  main.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-href]"); if (tr && !e.target.closest("a")) { history.pushState(null, "", tr.dataset.href); dispatchEvent(new PopStateEvent("popstate")); } });
  const lost = (text, d = "f1") => { main.innerHTML = `<div class="empty">${esc(text)} <a href="/results/${d}">Latest ${d.toUpperCase()} results</a> · <a href="/schedule">Schedule</a></div>`; };
  if (id == null && !(asked ??= "f1", DIVISIONS.includes(asked))) return lost("The divisions are F1, F2 and F3.");
  if (id != null ? !/^\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?$/.test(id) : number != null && !/^[1-9]\d{0,6}$/.test(number)) return lost("That isn't a race.");
  let res, sample;
  try {
    ({ data: res, sample } = id != null ? await getData("/api/results?race=" + id, `results/${id}.json`)
      : await getData(`/api/results?division=${asked}&number=${number || "latest"}`));
  } catch (e) { if (id == null) return lost(e.message || String(e), asked); main.innerHTML = errorBox(e); return; }
  id ??= res.race_id;
  const results = [res.results || (res.rows ? res : null), res.race_b, res.f3];
  const numbers = Object.fromEntries(DIVISIONS.map((d, i) => [d, results[i]?.number]));
  // The address by number is the one to share. /race/<start time> and /results/f1 move there as soon as the race has one.
  let want = query?.get("show");
  const home = asked || /^f[123]/.exec(want || "")?.[0] || "f1";
  want ||= home + "-results";
  if (numbers[home] && !number) { navigate(C.resultsPath({ number: numbers[home] }, home, want), { replace: true }); return; }
  let timer = 0;
  if (!number && !sample) {           // still racing, or the results are being counted: open them when they are there
    const wait = async () => {
      try {
        const now = (await getData("/api/results?race=" + id)).data, n = [now.results, now.race_b, now.f3][DIVISIONS.indexOf(home)]?.number;
        if (!main.isConnected) return;
        if (n) { navigate(C.resultsPath({ number: n }, home, new URLSearchParams(location.search).get("show") || undefined), { replace: true }); return; }
      } catch {} // try again
      timer = setTimeout(wait, 10000);
    };
    timer = setTimeout(wait, 10000);
  }
  const grids = [res.quali, res.race_b_quali, res.f3_quali];
  const first = results.find(r => r?.rows);
  const grid = grids.find(q => q?.grid?.length);
  if (!first && !grid) { main.innerHTML = `<div class="empty">The results of this race aren't in yet. This page opens them as soon as they are. <a href="/schedule">Back to schedule</a></div>`; return () => clearTimeout(timer); }

  // Divisions finish independently. A grid remains useful while another
  // division has already posted its classification.
  const long = res.endurance || [...results, ...grids].some(r => r?.endurance);
  const event = first?.event || grid?.event;
  const feeds = long ? ["/endurance", "/endurance-f2", "/endurance-f3"] : ["/", "/race-b", "/f3"];
  const watch = grids.map((q, i) => q?.grid?.length && !results[i]?.rows
    ? `<a class="btn btn--sm" href="${feeds[i]}" data-external>Watch F${i + 1}</a>` : "").join("");
  const when = first?.at ?? grid?.start_at ?? grid?.at ?? raceEpoch(id);
  function sessionSummary(key) {
    if (key === "control") return "Race control";
    const [division, kind] = key.split("-");
    const tier = Number(division.slice(1)) - 1;
    const result = kind === "results" && results[tier];
    const grid = grids[tier];
    const pole = grid?.grid?.[0];
    const detail = result
      ? [result.laps != null && result.laps + " laps",
         result.points_x === 0 ? "No championship points" : result.points_x && result.points_x + "× points",
         long && result.void && "Void after more than 12 hours of downtime",
         result.fastest?.car && `fastest lap ${esc(carParts(result.fastest.car).join(" "))} ${lap(result.fastest.time)}`].filter(Boolean).join(" · ")
      : pole ? `<b>${esc(carParts(pole.car).join(" "))}</b> on pole${grid.times?.[pole.car] != null ? " with " + lap(grid.times[pole.car]) : ""}` : "Grid";
    return division.toUpperCase() + (detail ? " · " + detail : "");
  }
  let evs = res.events || [];
  if (first && !sample && !long) {
    try {
      const data = await api(`/api/replay/${id}/events`);
      evs = Array.isArray(data) ? data : data.events || [];
    } catch {} // Results are still useful without a race-control log.
  }
  function timeOf(row, winner) {
    if (row === winner) return finishTime(row) == null ? "—" : fmtTotal(finishTime(row));
    if (!row.classified && row.time == null) return "DNF";
    const gap = finishGap(winner, row);
    return gap ? "+" + gap : "—";
  }
  const table = (rows, scoring) => rows.map(row => {
    const [owner, number] = carParts(row.car);
    return `<tr style="${C.teamStyle(teamColor(row.owner))}" data-href="/team/${encodeURIComponent(row.owner)}">
      <td class="pos">${row.pos}</td>
      <td class="l"><div class="team"><i class="tick"></i><b>${esc(owner)} <span class="muted">${esc(number)}</span></b>
        ${row.api === 1 ? C.chip("v1") : ""}${row.fastest_lap ? C.chip("fastest") : ""}${row.penalty ? C.chip("+" + Math.round(row.penalty * 1000) / 1000 + "s", "alert") : ""}</div></td>
      <td class="laps">${row.laps}<span> ${row.laps === 1 ? "lap" : "laps"}</span></td>
      <td class="time">${timeOf(row, rows[0])}</td>
      <td class="best"><span>Best </span>${lap(row.best)}</td>
      <td class="stops">${row.stops ?? "–"}<span> ${row.stops === 1 ? "stop" : "stops"}</span></td>
      ${scoring ? `<td class="points"><b>${row.points || "–"}</b></td>` : ""}</tr>`;
  }).join("");
  const marks = evs.filter((e) => /sc|safety|rain|weather|fastest|crash|retired|penalty|flag|start/i.test((e.kind || "") + " " + (e.text || ""))).slice(0, 40);
  const classification = results.map((r, i) => !r?.rows ? "" : `
      <section class="card classification" data-report="f${i + 1}-results">
        <div class="card__h"><h2>F${i + 1} results</h2><small>${r.rows.filter(x => x.classified).length} classified</small>
          <button type="button" data-stats aria-expanded="false" aria-controls="classification-${i}">Lap stats</button></div>
        <div class="table-wrap"><table class="tbl tbl--compact" id="classification-${i}" aria-label="F${i + 1} results">
          <thead><tr><th class="c">POS</th><th class="l">CAR</th><th class="laps">LAPS</th><th class="time">TIME</th><th class="best">BEST</th><th class="stops">STOPS</th>${r.points_x === 0 ? "" : '<th class="points">PTS</th>'}</tr></thead>
          <tbody>${table(r.rows, r.points_x !== 0)}</tbody></table></div>
      </section>`).join("");
  const gridCards = grids.map((q, i) => q?.grid?.length ? gridCard(q, i, long) : "").join("");
  main.innerHTML = `<header class="report-title">
    <a href="/schedule" aria-label="Back to schedule"><span aria-hidden="true">‹</span> Schedule</a>
    <h1>${long ? esc(event || "Endurance race") + " · " : ""}<span data-race></span>${first?.type ? esc(cap(first.type)) + " · " : ""}${esc(at(when))}${first ? "" : " · live"}</h1>
    <p>${day(when)} · <span data-session aria-live="polite"></span> ${sampleNote(sample)}</p>
    <nav class="row" data-turn aria-label="Other races"></nav></header>
    ${watch ? `<div class="row" style="margin-bottom:16px">${watch}</div>` : ""}
    <nav class="report-nav" aria-label="Race sessions"></nav>
    <div class="grid2 report-grid"><div class="stack">${classification || gridCards}</div>
      <div class="stack">
        <div data-anthems hidden></div>
        ${first ? `<section class="card" data-report="control"><h2 class="card__h">Race control<small>safety car, weather, flags</small></h2>${marks.length ? `<ul class="rclog">${marks.map((e) => `<li class="k-${esc(e.kind)}"><span class="faint">${e.lap ? "L" + e.lap : ""}</span>${esc(e.text)}</li>`).join("")}</ul>` : `<div class="empty">Nothing from race control.</div>`}</section>
        ${gridCards}` : '<section class="card card--pad">Results appear here as each division finishes.</section>'}
      </div></div>`;
  // Prioritize the requested table without throwing away the other divisions.
  const tabs = main.querySelector(".report-nav");
  const panels = [...main.querySelectorAll("[data-report]")];
  const options = new Set(panels.map(p => p.dataset.report));
  const [primary, secondary] = main.querySelectorAll(".report-grid > .stack");
  let division = panels.find(p => p.dataset.report !== "control").dataset.report.split("-")[0];
  function show(key) {
    const selected = panels.find(p => p.dataset.report === key) || panels[0];
    if (!selected) return;
    const current = selected.dataset.report;
    main.querySelector("[data-session]").innerHTML = sessionSummary(current);
    const [tier, kind] = current.split("-");
    if (kind) division = tier;
    const n = numbers[division], last = res.last?.[division] || 0, D = division.toUpperCase();
    main.querySelector("[data-race]").textContent = n ? `${D} race ${n} · ` : "";
    main.querySelector("[data-turn]").innerHTML = (n > 1 ? `<a class="btn btn--sm" href="/results/${division}/${n - 1}">‹ ${D} race ${n - 1}</a>` : "") +
      (n && n < last ? `<a class="btn btn--sm" href="/results/${division}/${n + 1}">${D} race ${n + 1} ›</a>` : "");
    // The visible tabs stay in this division. The picker retains every shareable session link.
    const direct = (type, label) => {
      const target = division + "-" + type;
      if (!options.has(target)) return "";
      return `<a data-kind="${type}" data-show="${target}" href="${C.resultsPath({ race_id: id, number: numbers[division] }, division, target)}"${type === kind ? ' aria-current="true"' : ""}>${label}</a>`;
    };
    tabs.innerHTML = `<details>
        <summary aria-label="Choose division and session, ${division.toUpperCase()}">${division.toUpperCase()}</summary>
        <div class="report-picker">${raceLinks(id, options, current, numbers)}</div>
      </details>
      ${direct("results", "Results")}${direct("grid", "Qualifying")}
      ${options.has("control") ? `<a data-show="control" href="${C.resultsPath({ race_id: id, number: numbers[division] }, division, "control")}"${current === "control" ? ' aria-current="true"' : ""}>Race control</a>` : ""}`;
    // The corresponding session for the same division sits alongside it on desktop.
    const rest = panels.filter(p => p !== selected);
    const peer = kind && rest.find(p => p.dataset.report.startsWith(division + "-"));
    primary.prepend(selected);
    const left = rest.filter(p => p !== peer && kind && p.dataset.report.endsWith(kind));
    const right = rest.filter(p => p !== peer && !left.includes(p));
    if (current === "control") left.push(...right.splice(0, Math.floor(right.length / 2)));
    primary.append(...left);
    secondary.prepend(...(peer ? [peer] : []), ...right);
    selected.dataset.active = "true";
    rest.forEach(p => delete p.dataset.active);
    if (key && key !== current) {
      const msg = document.createElement("p");
      msg.className = "muted";
      msg.textContent = "That session is not available for this race. Showing the first available session.";
      tabs.after(msg);
    }
  }
  show(want);
  tabs.addEventListener("click", e => {
    const a = e.target.closest("a[href]");
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const key = a.dataset.show;
    history.replaceState(null, "", a.href);
    if (tabs.nextElementSibling.matches("p")) tabs.nextElementSibling.remove();
    show(key);
    tabs.querySelector(":scope > [aria-current]").focus({ preventScroll: true });
  });
  tabs.addEventListener("keydown", e => {
    const picker = tabs.querySelector("details[open]");
    if (e.key !== "Escape" || !picker) return;
    picker.open = false;
    picker.querySelector("summary").focus();
  });
  const dismiss = e => {
    const picker = tabs.querySelector("details[open]");
    if (picker && !picker.contains(e.target)) picker.open = false;
  };
  document.addEventListener("pointerdown", dismiss);
  document.addEventListener("focusin", dismiss);
  for (const button of main.querySelectorAll("[data-stats]")) {
    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") === "true";
      button.setAttribute("aria-expanded", String(!open));
    });
  }
  for (const row of main.querySelectorAll("tr[data-href]")) {
    const name = row.querySelector(".team b");
    if (!name) continue;
    const link = document.createElement("a");
    const division = row.closest("[data-report]").dataset.report.split("-")[0];
    const view = { f1: "teams", f2: "race-b", f3: "f3" }[division];
    const i = DIVISIONS.indexOf(division);
    const season = results[i]?.season || grids[i]?.season || results.find(r => r?.season)?.season || id.slice(0, 7);
    row.dataset.href += "?" + new URLSearchParams({ view, season });
    link.href = row.dataset.href;
    name.replaceWith(link);
    link.append(name);
  }
  const podium = main.querySelector("[data-anthems]");
  if (!sample) results.forEach((result, i) => {
    const winner = result?.rows?.[0];
    if (!winner?.classified || !winner.owner) return;
    const slot = document.createElement("div");
    podium.append(slot);
    getProfile(winner.owner).then(({ anthem }) => {
      if (!anthem) return;
      addPlayer(slot, anthem, `F${i + 1} winner · ${winner.owner} anthem`);
      podium.hidden = false;
    }).catch(() => {}); // Results remain available without profiles.
  });
  return () => {
    clearTimeout(timer);
    document.removeEventListener("pointerdown", dismiss);
    document.removeEventListener("focusin", dismiss);
  };
}
function gridCard(q, i, long) {
  const title = `F${i + 1} grid · Qualifying`;
  const sub = long ? "Endurance qualifying · #1 cars" : "Set by each team's #1 car";
  const pole = !long && q.grid[0] && q.times ? q.times[q.grid[0].car] : null;
  return `<section class="card" data-report="f${i + 1}-grid"><h2 class="card__h">${esc(title)}<small>${esc(sub)}</small></h2><div class="table-wrap"><table class="tbl tbl--compact" aria-label="${esc(title)}">
    <thead><tr><th class="c">POS</th><th class="l">CAR</th><th>TIME</th><th>GAP</th></tr></thead>
    <tbody>${q.grid.map((g) => { const t = q.times && q.times[g.car]; return `<tr style="${C.teamStyle(teamColor(g.owner))}" data-href="/team/${encodeURIComponent(g.owner)}"><td class="pos">${g.pos}</td><td class="l"><div class="team"><i class="tick"></i><b>${esc(carParts(g.car).join(" "))}</b></div></td><td>${t != null ? lap(t) : '<span class="faint">no time</span>'}</td><td class="muted">${t != null && pole != null && t >= pole && g.pos > 1 ? "+" + (t - pole).toFixed(3) : ""}</td></tr>`; }).join("")}</tbody></table></div>${q.dnq && q.dnq.length && i === 0 ? `<div class="note" style="padding:8px 12px">Other divisions · ${q.dnq.map((o) => esc(String(o).toUpperCase())).join(", ")} (F2 or F3)</div>` : ""}</section>`;
}
function fmtTotal(t) { const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + s.toFixed(3).padStart(6, "0"); }
