// /results/:division/:number : results, qualifying grid, safety-car and weather timeline.
// /race/:id, by start time, waits for a race's results and moves there.
import { addPlayer, getProfile } from "./profile.js";
import { api, getData } from "../../net.js";
import { navigate } from "../../router.js";
import * as C from "../components.js";
import { esc, lap, cap, raceTime, carParts, raceEpoch, day, at } from "../../fmt.js";
import { page, sampleNote, teamColor, loading, errorBox } from "./common.js";

const DIVISIONS = ["f1", "f2", "f3"];
export async function mount(el, { id, division = "f1", number }, query) {
  const main = page(el, loading());
  main.addEventListener("click", (e) => { const tr = e.target.closest("tr[data-href]"); if (tr) { history.pushState(null, "", tr.dataset.href); dispatchEvent(new PopStateEvent("popstate")); } });
  const byId = id != null;
  if (byId) division = query?.get("division") || "f1";
  if (!DIVISIONS.includes(division)) { main.innerHTML = nowhere("The divisions are F1, F2 and F3."); return; }
  if (byId ? !/^\d{4}-\d{2}-\d{2}-\d{4}$/.test(id) : number != null && !/^[1-9]\d{0,6}$/.test(number)) { main.innerHTML = nowhere("That isn't a race."); return; }
  let res, sample;
  try {
    ({ data: res, sample } = byId ? await getData("/api/results?race=" + id, `results/${id}.json`)
      : await getData(`/api/results?division=${division}&number=${number || "latest"}`));
  } catch (e) { main.innerHTML = number ? nowhere(e.message || String(e), division) : errorBox(e); return; }
  const of = { f1: res.results, f2: res.race_b, f3: res.f3 };
  id ??= res.race_id;
  // The address by number is the one to share: /race/<start time> and /results/f1 move there, as soon as the race has one.
  const ready = of[division]?.number;
  if (ready && !number) { navigate(C.resultsPath(of[division], division), { replace: true }); return; }
  let timer = 0;
  if (byId && !sample) {
    const wait = async () => {
      try {
        const now = (await getData("/api/results?race=" + id)).data, at = { f1: now.results, f2: now.race_b, f3: now.f3 };
        if (!main.isConnected) return;
        if (at[division]?.number) { navigate(C.resultsPath(at[division], division), { replace: true }); return; }
      } catch {} // try again
      timer = setTimeout(wait, 10000);
    };
    timer = setTimeout(wait, 10000);
  }
  await show(main, id, division, res, sample);
  return () => clearTimeout(timer);
}
/** A race that isn't there: say so, with a way to one that is. */
const nowhere = (text, division = "f1") => `<div class="empty">${esc(text)}<div class="row" style="justify-content:center;margin-top:12px"><a class="btn" href="/results/${division}">Latest ${division.toUpperCase()} results</a><a class="btn" href="/schedule">Schedule</a></div></div>`;

async function show(main, id, division, res, sample) {
  const r = res.results || (res.quali ? null : res), q = res.quali || null, rb = res.race_b && res.race_b.rows && res.race_b.rows.length ? res.race_b : null;
  const qc = res.f3_quali, rc = res.f3;
  const qb = res.race_b_quali && res.race_b_quali.grid && res.race_b_quali.grid.length ? res.race_b_quali : null;
  const own = { f1: r?.rows ? r : null, f2: rb, f3: rc?.rows?.length ? rc : null }, main1 = own[division] || own.f1 || own.f2 || own.f3;
  if (!main1 || (division === "f1" && !own.f1)) {   // qualifying is done but the race isn't: the grids, and a way to the live race
    if (!q || !q.grid) { main.innerHTML = `<div class="empty">The results of this race aren't in yet. This page opens them as soon as they are.</div>`; return; }
    const pole = q.grid[0];
    main.innerHTML = `<div class="title"><h1>${esc(q.at ? at(q.at) : raceTime(id))} · live</h1><span class="muted">${day(q.at || raceEpoch(id))} · qualifying is done${pole ? ` · <b>${esc(carParts(pole.car).join(" "))}</b> on pole${q.times && q.times[pole.car] != null ? " with " + lap(q.times[pole.car]) : ""}` : ""}</span>${sampleNote(sample)}</div>
      <div class="row" style="margin-bottom:16px"><a class="btn btn--primary" href="/">Watch the race</a>${qb ? `<a class="btn" href="/race-b" data-external>Watch F2</a>` : ""}</div>
      <div class="grid2"><div class="stack">${gridCard(q, "Grid", `set by each team's #1 car${q.dnq && q.dnq.length ? " · " + q.dnq.length + " in F2 or F3" : ""}`)}</div>
      <div class="stack">${qc ? gridCard(qc, "F3 grid", "third division") : ""}${qb ? gridCard(qb, "F2 grid", "second division") : ""}
      <section class="card card--pad"><span class="muted">The results open here when the chequered flag falls. During the race, the GRID tab on the timing tower shows this grid and places gained.</span></section></div></div>`;
    return;
  }
  let evs = res.events || [];
  if (!sample) {
    try {
      const data = await api(`/api/replay/${id}/events`);
      evs = Array.isArray(data) ? data : data.events || [];
    } catch {} // Results are still useful without a race-control log.
  }
  const timeOfIn = (r, win) => (row) => row.time == null ? (row.classified ? `+${r.laps - row.laps} lap${r.laps - row.laps > 1 ? "s" : ""}` : "DNF")
    : row === win ? fmtTotal(row.time + (row.penalty || 0)) : "+" + (row.time + (row.penalty || 0) - win.time - (win.penalty || 0)).toFixed(3);
  const table = (rows, tOf) => rows.map((row) => { const [o, n] = carParts(row.car); return `<tr style="${C.teamStyle(teamColor(row.owner))}" data-href="/team/${encodeURIComponent(row.owner)}"><td class="pos">${row.pos}</td>
          <td class="l"><div class="team"><i class="tick"></i><b>${esc(o)} <span class="muted">${esc(n)}</span></b>${row.api === 1 ? C.chip("v1") : ""}${row.fastest_lap ? C.chip("fastest") : ""}${row.penalty ? C.chip("+" + row.penalty + "s", "alert") : ""}</div></td>
          <td>${row.laps}</td><td>${tOf(row)}</td><td>${lap(row.best)}</td><td>${row.stops ?? "–"}</td><td><b>${row.points || ""}</b></td></tr>`; }).join("");
  const marks = evs.filter((e) => /sc|safety|rain|weather|fastest|crash|retired|penalty|flag|start/i.test((e.kind || "") + " " + (e.text || ""))).slice(0, 40);
  // The chosen division first, then the others of the same weekend.
  const m = main1, shown = [division, ...DIVISIONS.filter((d) => d !== division)].filter((d) => own[d]);
  const LABEL = { f1: "first division", f2: "second division", f3: "third division" }, grids = { f1: q?.grid ? q : null, f2: rb || !r ? qb : null, f3: qc };
  const card = (d) => `<section class="card"><h2 class="card__h">${d.toUpperCase()}<small>${LABEL[d]} · ${own[d].rows.filter((x) => x.classified).length} classified</small></h2><div class="table-wrap"><table class="tbl tbl--compact">
        <thead><tr><th class="c">POS</th><th class="l">CAR</th><th>LAPS</th><th>TIME</th><th>BEST</th><th>STOPS</th><th>PTS</th></tr></thead><tbody>
        ${table(own[d].rows, timeOfIn(own[d], own[d].rows[0]))}
        </tbody></table></div></section>`;
  const D = division.toUpperCase(), n = own[division]?.number, last = res.last?.[division] || 0;
  const tabs = DIVISIONS.filter((d) => own[d]?.number).map((d) => `<a href="${C.resultsPath(own[d], d)}" class="${d === division ? "on" : ""}">${d.toUpperCase()} race ${own[d].number}</a>`);
  main.innerHTML = `<div class="title"><h1>${n ? `${D} race ${n}` : esc(cap(m.type || ""))}</h1><span class="muted">${m.name ? esc(m.name) + " · " : ""}${n ? esc(cap(m.type || "")) + " · " : ""}${day(m.at || raceEpoch(id))}, ${esc(m.at ? at(m.at) : raceTime(id))} · ${m.laps} laps${m.fastest && m.fastest.car ? ` · fastest lap ${esc(carParts(m.fastest.car).join(" "))} ${lap(m.fastest.time)}` : ""}</span>${sampleNote(sample)}
      <span class="sp"></span>${n > 1 ? `<a class="btn btn--sm" href="/results/${division}/${n - 1}">‹ Race ${n - 1}</a>` : ""}${n && n < last ? `<a class="btn btn--sm" href="/results/${division}/${n + 1}">Race ${n + 1} ›</a>` : ""}</div>
    ${tabs.length > 1 ? `<nav class="tabs" aria-label="Divisions">${tabs.join("")}</nav>` : ""}
    <div class="grid2"><div class="stack">
      ${shown.map(card).join("")}</div>
      <div class="stack">
        <div data-anthems hidden></div>
        <section class="card"><h2 class="card__h">Race control<small>${division === "f1" ? "" : "F1 · "}safety car, weather, flags</small></h2>${marks.length ? `<ul class="rclog">${marks.map((e) => `<li class="k-${esc(e.kind)}"><span class="faint">${e.lap ? "L" + e.lap : ""}</span>${esc(e.text)}</li>`).join("")}</ul>` : `<div class="empty">Nothing from race control.</div>`}</section>
        ${shown.filter((d) => grids[d]).map((d) => gridCard(grids[d], d === "f1" ? "Grid" : d.toUpperCase() + " grid", d === "f1" ? "set by each team's #1 car" : LABEL[d])).join("")}
      </div></div>`;
  const podium = main.querySelector("[data-anthems]");
  if (!sample) [r, rb, rc].forEach((result, i) => {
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
function gridCard(q, title, sub) {
  const pole = q.grid[0] && q.times ? q.times[q.grid[0].car] : null;
  return `<section class="card"><h2 class="card__h">${esc(title)}<small>${esc(sub)}</small></h2><div class="table-wrap"><table class="tbl tbl--compact"><tbody>${q.grid.map((g) => { const t = q.times && q.times[g.car]; return `<tr style="${C.teamStyle(teamColor(g.owner))}" data-href="/team/${encodeURIComponent(g.owner)}"><td class="pos">${g.pos}</td><td class="l"><div class="team"><i class="tick"></i><b>${esc(carParts(g.car).join(" "))}</b></div></td><td>${t != null ? lap(t) : '<span class="faint">no time</span>'}</td><td class="muted">${t != null && pole != null && g.pos > 1 ? "+" + (t - pole).toFixed(3) : ""}</td></tr>`; }).join("")}</tbody></table></div>${q.dnq && q.dnq.length && title === "Grid" ? `<div class="note" style="padding:8px 12px">Other divisions · ${q.dnq.map((o) => esc(String(o).toUpperCase())).join(", ")} (F2 or F3)</div>` : ""}</section>`;
}
function fmtTotal(t) { const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + s.toFixed(3).padStart(6, "0"); }
