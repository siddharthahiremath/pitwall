// /race/:id : results, qualifying grid, safety-car and weather timeline.
import { raceLinks } from "./race-links.js";
import { addPlayer, getProfile } from "./profile.js";
import { finishGap, finishTime } from "../race-data.js";
import { api, getData } from "../../net.js";
import * as C from "../components.js";
import { esc, lap, cap, carParts, raceEpoch, day, at } from "../../fmt.js";
import { page, sampleNote, teamColor, loading, errorBox } from "./common.js";

export async function mount(el, { id }, query) {
  const main = page(el, loading());
  main.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-href]"); if (tr && !e.target.closest("a")) { history.pushState(null, "", tr.dataset.href); dispatchEvent(new PopStateEvent("popstate")); } });
  if (!/^\d{4}-\d{2}-\d{2}-\d{4}$/.test(id)) { main.innerHTML = errorBox("race ids look like 2026-12-01-1530"); return; }
  let res, sample;
  try { ({ data: res, sample } = await getData("/api/results?race=" + id, `results/${id}.json`)); } catch (e) { main.innerHTML = errorBox(e); return; }
  const results = [res.results || (res.rows ? res : null), res.race_b, res.f3];
  const grids = [res.quali, res.race_b_quali, res.f3_quali];
  const first = results.find(r => r?.rows);
  const grid = grids.find(q => q?.grid);
  if (!first && !grid) { main.innerHTML = `<div class="empty">No results for race ${esc(id)} yet.</div>`; return; }

  // Divisions finish independently. A grid remains useful while another
  // division has already posted its classification.
  const feeds = ["/", "/race-b", "/f3"];
  const watch = grids.map((q, i) => q?.grid?.length && !results[i]?.rows
    ? `<a class="btn btn--sm" href="${feeds[i]}" data-external>Watch F${i + 1}</a>` : "").join("");
  const when = first?.at ?? grid?.at ?? raceEpoch(id);
  function sessionSummary(key) {
    if (key === "control") return "Race control";
    const [division, kind] = key.split("-");
    const tier = Number(division.slice(1)) - 1;
    const result = kind === "results" && results[tier];
    const grid = grids[tier];
    const pole = grid?.grid?.[0];
    const detail = result
      ? [result.laps != null && result.laps + " laps",
         result.fastest?.car && `fastest lap ${esc(carParts(result.fastest.car).join(" "))} ${lap(result.fastest.time)}`].filter(Boolean).join(" · ")
      : pole ? `<b>${esc(carParts(pole.car).join(" "))}</b> on pole${grid.times?.[pole.car] != null ? " with " + lap(grid.times[pole.car]) : ""}` : "Grid";
    return division.toUpperCase() + (detail ? " · " + detail : "");
  }
  let evs = res.events || [];
  if (first && !sample) {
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
  const table = rows => rows.map((row) => { const [o, n] = carParts(row.car); return `<tr style="${C.teamStyle(teamColor(row.owner))}" data-href="/team/${encodeURIComponent(row.owner)}"><td class="pos">${row.pos}</td>
          <td class="l"><div class="team"><i class="tick"></i><b>${esc(o)} <span class="muted">${esc(n)}</span></b>${row.api === 1 ? C.chip("v1") : ""}${row.fastest_lap ? C.chip("fastest") : ""}${row.penalty ? C.chip("+" + row.penalty + "s", "alert") : ""}</div></td>
          <td data-unit="${row.laps === 1 ? "lap" : "laps"}">${row.laps}</td><td>${timeOf(row, rows[0])}</td><td>${lap(row.best)}</td><td data-unit="${row.stops === 1 ? "stop" : "stops"}">${row.stops ?? "–"}</td><td><b>${row.points || ""}</b></td></tr>`; }).join("");
  const marks = evs.filter((e) => /sc|safety|rain|weather|fastest|crash|retired|penalty|flag|start/i.test((e.kind || "") + " " + (e.text || ""))).slice(0, 40);
  const classification = results.map((r, i) => !r?.rows ? "" : `
      <section class="card" data-report="f${i + 1}-results"><h2 class="card__h">F${i + 1} results<small>${r.rows.filter(x => x.classified).length} classified</small></h2><div class="table-wrap"><table class="tbl tbl--compact">
        <thead><tr><th class="c">POS</th><th class="l">CAR</th><th>LAPS</th><th>TIME</th><th>BEST</th><th>STOPS</th><th>PTS</th></tr></thead><tbody>
        ${table(r.rows)}
        </tbody></table></div></section>`).join("");
  const gridCards = grids.map((q, i) => q?.grid?.length ? gridCard(q, i) : "").join("");
  main.innerHTML = `<div class="title"><h1>${first?.type ? esc(cap(first.type)) + " · " : ""}${esc(at(when))}${first ? "" : " · live"}</h1>
    <span class="muted">${day(when)} · <span data-session></span></span>${sampleNote(sample)}</div>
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
  function show(key) {
    const selected = panels.find(p => p.dataset.report === key) || panels[0];
    if (!selected) return;
    const current = selected.dataset.report;
    main.querySelector("[data-session]").innerHTML = sessionSummary(current);
    tabs.innerHTML = raceLinks(id, options, current)
      + (options.has("control") ? `<a data-show="control" href="?show=control"${current === "control" ? ' aria-current="true"' : ""}>Race control</a>` : "");
    // The corresponding session for the same division sits alongside it on desktop.
    const [division, kind] = current.split("-");
    const rest = panels.filter(p => p !== selected);
    const peer = rest.find(p => p.dataset.report.startsWith(division + "-"));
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
  show(query?.get("show"));
  tabs.addEventListener("click", e => {
    const a = e.target.closest("[data-show]");
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    const key = a.dataset.show;
    history.replaceState(null, "", a.href);
    if (tabs.nextElementSibling.matches("p")) tabs.nextElementSibling.remove();
    show(key);
    tabs.querySelector("[aria-current]").focus({ preventScroll: true });
  });
  for (const row of main.querySelectorAll("tr[data-href]")) {
    const name = row.querySelector(".team b");
    if (!name) continue;
    const link = document.createElement("a");
    const division = row.closest("[data-report]").dataset.report.split("-")[0];
    const view = { f1: "teams", f2: "race-b", f3: "f3" }[division];
    row.dataset.href += "?" + new URLSearchParams({ view, season: id.slice(0, 7) });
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
}
function gridCard(q, i) {
  const title = `F${i + 1} grid · Qualifying`;
  const sub = "Set by each team's #1 car";
  const pole = q.grid[0] && q.times ? q.times[q.grid[0].car] : null;
  return `<section class="card" data-report="f${i + 1}-grid"><h2 class="card__h">${esc(title)}<small>${esc(sub)}</small></h2><div class="table-wrap"><table class="tbl tbl--compact"><tbody>${q.grid.map((g) => { const t = q.times && q.times[g.car]; return `<tr style="${C.teamStyle(teamColor(g.owner))}" data-href="/team/${encodeURIComponent(g.owner)}"><td class="pos">${g.pos}</td><td class="l"><div class="team"><i class="tick"></i><b>${esc(carParts(g.car).join(" "))}</b></div></td><td>${t != null ? lap(t) : '<span class="faint">no time</span>'}</td><td class="muted">${t != null && pole != null && t >= pole && g.pos > 1 ? "+" + (t - pole).toFixed(3) : ""}</td></tr>`; }).join("")}</tbody></table></div>${q.dnq && q.dnq.length && i === 0 ? `<div class="note" style="padding:8px 12px">Other divisions · ${q.dnq.map((o) => esc(String(o).toUpperCase())).join(", ")} (F2 or F3)</div>` : ""}</section>`;
}
function fmtTotal(t) { const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + s.toFixed(3).padStart(6, "0"); }
