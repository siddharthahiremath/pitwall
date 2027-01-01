// /standings : constructors (teams) and drivers (cars) for a monthly season, or all-time.
import { S } from "../../store.js";
import { api, getData } from "../../net.js";
import * as C from "../components.js";
import { esc, SEASON, seasonName, carParts } from "../../fmt.js";
import { page, sampleNote, teamColor, teamApi, loading, errorBox } from "./common.js";

export async function mount(el, _p, q) {
  let tab = q.get("view") || "teams";
  let selected = SEASON.test(q.get("season")) ? q.get("season") : "";
  const main = page(el, loading());
  const href = view => "/standings?" + new URLSearchParams({
    view, ...(view !== "alltime" && selected ? { season: selected } : {}),
  });
  let timer, disposed = false;
  async function load() {
    clearTimeout(timer);
    main.innerHTML = loading();
    const roster = S.sample ? {} : await api("/api/divisions").catch(() => ({}));
    const sid = tab === "alltime" ? "all" : selected;
    const RB = tab === "race-b" || tab === "f3";
    let data, sample;
    try { ({ data, sample } = await getData((RB ? "/api/" + tab + "/standings?season=" : "/api/standings?season=") + sid + (tab === "legacy" ? "" : "&era=v3"), sid === "all" ? "standings-alltime.json" : "standings.json")); }
    catch (e) { main.innerHTML = errorBox(e); return; }
    if (disposed) return;
    const season = data.season || sid;
    const months = [...new Set([...(data.seasons || []), season])].filter(s => SEASON.test(s));
    const archived = data.current && data.current !== season;
    // Keep explicitly opened archive links pinned. The default view follows the server at midnight.
    if (!selected && data.reset_in > 0)
      timer = setTimeout(load, Math.min(2147483647, data.reset_in * 1000 + 500));
    const nRaces = sid === "all" ? data.races : (data.races || []).length;
    const me = S.auth.user;
    const cons = data.constructors || [], drv = data.drivers || [];
    const lead = (rows) => (rows[0] ? rows[0].points : 0);
    const spark = (t) => C.sparkline((t.history || []).map((h) => h.total), { w: 120, h: 28, label: `${t.name} points over the season` });
    const last5 = (t) => C.form(C.recent(t, 5));
    const teamUrl = name => "/team/" + encodeURIComponent(name) + "?" + new URLSearchParams({
      view: tab === "cars" ? "teams" : tab, season: sid === "all" ? "all" : season,
    });
    const teamsTable = (rows) => `<section class="card"><h2 class="card__h">Teams<small>points from both cars</small></h2><div class="table-wrap"><table class="tbl">
      <thead><tr><th class="c">POS</th><th class="l">TEAM</th><th>POINTS</th><th>GAP</th><th>WINS</th><th>PODIUMS</th><th class="l" title="Newest race first">LAST 5 (BEST CAR)</th><th class="l">SEASON</th></tr></thead><tbody>
      ${rows.map((t) => `<tr class="${t.name === me ? "own" : ""}" data-href="${esc(teamUrl(t.name))}" style="${C.teamStyle(teamColor(t.name))}">
        <td class="pos">${t.pos}</td><td class="l"><div class="team"><i class="tick"></i><div><a href="${esc(teamUrl(t.name))}"><b>${esc(t.name)}</b></a><small>${teamApi(t.name)}${tab === "teams" ? ` <a data-telemetry href="/team/${encodeURIComponent(t.name)}/telemetry" aria-label="Live laps for ${esc(t.name)}">Laps</a>` : ""}</small></div></div></td>
        <td class="big">${t.points}</td><td class="muted">${t.pos === 1 ? "" : "−" + (lead(rows) - t.points)}</td><td>${t.wins}</td><td>${t.podiums}</td>
        <td class="l">${last5(t)}</td><td class="l">${spark(t)}</td></tr>`).join("") || `<tr><td colspan="8" class="c muted">No races finished yet.</td></tr>`}
      </tbody></table></div><div class="card__foot"><span>Points 25-18-15-12-10-8-6-4-2-1, +1 fastest lap (top 10). Ties: wins, then podiums, then countback</span><span>Click a team for its cars</span></div></section>`;
    const carsTable = (rows, limit) => `<section class="card"><h2 class="card__h">Cars<small>${limit ? "top " + limit : rows.length + " cars"}</small></h2><div class="table-wrap"><table class="tbl tbl--compact">
      <thead><tr><th class="c">POS</th><th class="l">CAR</th><th>PTS</th><th>WINS</th>${limit ? "" : "<th>PODIUMS</th><th>STARTS</th><th class=\"l\">LAST 5</th>"}</tr></thead><tbody>
      ${rows.slice(0, limit || 999).map((d) => { const [o, n] = carParts(d.name); const own = d.name.split("#")[0];
        return `<tr class="${own === me ? "own" : ""}" data-href="${esc(teamUrl(own))}" style="${C.teamStyle(teamColor(own))}"><td class="pos">${d.pos}</td><td class="l"><div class="team"><i class="tick"></i><a href="${esc(teamUrl(own))}"><b>${esc(o)} <span class="muted">${esc(n)}</span></b></a></div></td><td><b>${d.points}</b></td><td>${d.wins}</td>${limit ? "" : `<td>${d.podiums}</td><td>${d.starts}</td><td class="l">${last5(d)}</td>`}</tr>`; }).join("") || `<tr><td colspan="7" class="c muted">No races finished yet.</td></tr>`}
      </tbody></table></div></section>`;
    main.innerHTML = `<div class="title"><h1>${tab === "alltime" ? "All-time" : RB ? (tab === "f3" ? "F3 · " : "F2 · ") + esc(seasonName(season)) : (tab === "legacy" ? "Full season · " : "F1 · ") + esc(seasonName(season))}</h1>
        <span class="muted">${RB ? "A classified podium by either car promotes the team one division. " : ""}${nRaces || 0} races</span>${sampleNote(sample)}
        <span class="sp"></span><a href="/recap" class="btn btn--sm">My race recap</a>${tab !== "alltime" ? `<label class="season-pick"><select class="input" data-season aria-label="Season">
          ${months.map(key => `<option value="${esc(key)}"${season === key ? " selected" : ""}${key === data.current ? " data-current" : ""}>${esc(seasonName(key))}</option>`).join("")}
        </select></label>` : ""}</div>
      <nav class="tabs" aria-label="Standings views">${[["teams", "F1 teams"], ["cars", "F1 cars"], ["race-b", "F2"], ["f3", "F3"], ["legacy", "Full season"], ["alltime", "All-time"]].map(([k, n]) => `<a href="${esc(href(k))}" data-tab="${k}" class="${tab === k ? "on" : ""}">${n}</a>`).join("")}</nav>
      ${roster.teams && !archived && !["alltime", "legacy"].includes(tab) ? `<section class="card gridstrip"><b class="label">Current grid</b><div>${Object.entries(roster.teams).filter(([,tier]) => tier === (tab === "f3" ? 3 : RB ? 2 : 1)).map(([name]) => `<a href="${esc(teamUrl(name))}">${esc(name)}${roster.changes?.[name] ? " (moved)" : ""}</a>`).join("") || "No teams yet"}</div></section>` : ""}
      ${tab === "cars" ? carsTable(drv) : `<div class="grid2">${teamsTable(cons)}${carsTable(drv, 12)}</div>`}`;
  }
  main.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]");
    if (t) { e.preventDefault(); tab = t.dataset.tab; history.replaceState(null, "", t.getAttribute("href")); load(); return; }
    const tr = e.target.closest("tr[data-href]");
    if (tr && !e.target.closest("a")) { history.pushState(null, "", tr.dataset.href); dispatchEvent(new PopStateEvent("popstate")); }
  });
  main.addEventListener("change", (e) => {
    if (!e.target.matches("[data-season]")) return;
    selected = e.target.selectedOptions[0].hasAttribute("data-current") ? "" : e.target.value;
    history.replaceState(null, "", href(tab));
    load();
  });
  await load();
  return () => { disposed = true; clearTimeout(timer); };
}
