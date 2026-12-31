// /team/:name : one player's team: season points, their two cars, recent results, live status.
import { mountProfile } from "./profile.js";
import { S } from "../../store.js";
import { api, getData, want } from "../../net.js";
import * as C from "../components.js";
import { esc, seasonName, carParts, raceTime, lap, tyreName, pct, day, at } from "../../fmt.js";
import { page, sampleNote, teamColor, teamApi, loading, errorBox } from "./common.js";

export async function mount(el, { name }, q = new URLSearchParams()) {
  const main = page(el, "");
  const header = document.createElement("div");
  const intro = document.createElement("div");
  const stats = document.createElement("div");
  header.innerHTML = loading();
  main.append(header, intro, stats);
  // Editing doesn't depend on the standings or a live race being available.
  const cleanup = S.sample ? null : mountProfile(intro, name, {
    editRequested: q.get("edit") === "1", focus: q.get("focus"),
  });
  const view = q.get("view");
  const requested = view === "f3" ? 3 : view === "race-b" ? 2 :
    ["teams", "cars", "alltime", "legacy"].includes(view) ? 1 : null;
  const season = view === "alltime" ? "all" : /^\d{4}-(0[1-9]|1[0-2])$/.test(q.get("season")) ? q.get("season") : "";
  const query = requested || season ? "?season=" + season + (view === "legacy" ? "" : "&era=v3") : "";
  const roster = S.sample ? {} : await api("/api/divisions").catch(() => ({}));
  const tier = Number(roster.teams?.[name]) || 1;
  const feeds = ["", "", "/race-b", "/f3"];
  const table = level => getData("/api" + feeds[level] + "/standings" + query,
    S.sample || level === 1 ? (season === "all" ? "standings-alltime.json" : "standings.json") : null);
  let data, sample, division = requested || tier;
  try {
    ({ data, sample } = await table(division));
    // Newly promoted teams can still have all their starts in the previous division.
    if (!requested && !season && !sample && !data.constructors?.some((r) => r.name === name)) {
      const other = [1, 2, 3].filter((n) => n !== tier);
      const tables = await Promise.all(other.map((n) => table(n).catch(() => null)));
      const i = tables.findIndex((res) => res && !res.sample && res.data.constructors?.some((r) => r.name === name));
      if (i >= 0) { data = tables[i].data; division = other[i]; }
    }
  } catch (e) { header.innerHTML = errorBox(e); return cleanup; }
  const showLive = !requested || division === tier;
  let support = null;
  const refresh = async () => {
    if (showLive && tier > 1 && !sample && !document.hidden)
      support = await api(feeds[tier] + "/api/snapshot").catch(() => null);
    render();
  };
  const t = (data.constructors || []).find((x) => x.name === name);
  const cars = (data.drivers || []).filter((d) => d.name.split("#")[0] === name).sort((a, b) => a.name.localeCompare(b.name));
  const color = teamColor(name);
  const leader = (data.constructors || [])[0];
  intro.style.cssText = C.teamStyle(color);
  const render = () => {
    const state = !showLive ? null : tier > 1 ? support : S.latest;
    const live = state?.cars ? state.cars.filter((c) => c.owner === name).sort((a, b) => (a.num || 0) - (b.num || 0)) : [];
    header.innerHTML = `<div class="teamhead" style="${C.teamStyle(color)}">
        <i class="tick" style="width:6px;height:48px"></i>
        <div><h1>${esc(name)}</h1><div class="muted">${teamApi(name) || "Team"} · F${division} · ${esc(seasonName(data.season || season))}${sampleNote(sample) ? " · " + sampleNote(sample) : ""}</div></div>
        <span class="sp"></span>
        ${t ? `<div class="stat"><b>P${t.pos}</b><small>in the championship</small></div><div class="stat"><b>${t.points}</b><small>${leader && leader.name !== name ? (leader.points - t.points) + " behind " + esc(leader.name) : "points, leading"}</small></div><div class="stat"><b>${t.wins}</b><small>wins</small></div><div class="stat"><b>${t.podiums}</b><small>podiums</small></div>` : ""}
      </div>${C.teamTabs(name, "overview")}`;
    stats.innerHTML = `
      ${!t && !live.length ? `<div class="empty">${esc(name)} has no starts in these standings.</div>` : ""}
      ${t ? `<section class="card card--pad" style="${C.teamStyle(color)}"><div class="row-between"><span class="label">${season === "all" ? "All-time points" : "Points this season"}</span><span class="muted">${(t.history || []).length} races</span></div>${C.sparkline((t.history || []).map((h) => h.total), { w: 1100, h: 120, dot: true, mid: true, label: `${name}: points after each race` }).replace('class="spark"', 'class="spark spark--wide"')}</section>` : ""}
      <div class="cars3">${(cars.length ? cars : live.map((c) => ({ name: c.name }))).map((d) => {
        const lc = live.find((c) => c.name === d.name), [o, n] = carParts(d.name);
        return `<section class="card card--pad" style="${C.teamStyle(color)}"><div class="row-between"><b class="carttl">${C.tick(color, true)}${esc(o)} ${esc(n)}</b>${lc ? (lc.st === "track" ? C.chip("live") : C.chip("pit")) : ""}</div>
          ${d.points != null ? `<div class="row" style="gap:24px"><div class="stat"><b>${d.points}</b><small>points</small></div><div class="stat"><b>P${d.pos}</b><small>of the cars</small></div><div class="stat"><b>${d.wins}</b><small>wins</small></div></div><div>${C.form((d.finishes || []).slice(-8))}</div>` : ""}
          ${lc ? `<div class="kv"><span class="kv__k">NOW</span><span>P${lc.pos ?? "–"} · lap ${lc.laps ?? 0}</span><span class="kv__v">${C.tyre(lc.tyre)} ${pct(lc.wear)}%</span></div>${lc.bat != null ? `<div class="kv"><span class="kv__k">BATTERY</span><span class="meter meter--team"><i style="width:${pct(lc.bat)}%"></i></span><span class="kv__v">${pct(lc.bat)}%</span></div>` : ""}<div class="kv"><span class="kv__k">BEST</span><span>${lap(lc.best)}</span><span></span></div>` : ""}
        </section>`; }).join("")}</div>
      ${t && t.history && t.history.length ? `<section class="card"><h2 class="card__h">Results<small>latest first</small></h2><div class="table-wrap"><table class="tbl tbl--compact"><thead><tr><th class="l">RACE</th><th>POINTS</th><th>TOTAL</th></tr></thead><tbody>
        ${t.history.slice().reverse().map((h) => `<tr><td class="l"><a href="/race/${esc(h.race_id)}${division > 1 ? `?show=f${division}-results` : ""}">${esc(h.at ? day(h.at) + " · " + at(h.at) : h.race_id.slice(0, 10) + " · " + raceTime(h.race_id))}</a> · <a data-quali href="/race/${esc(h.race_id)}?show=f${division}-grid">Qualifying</a></td><td>${h.points}</td><td><b>${h.total}</b></td></tr>`).join("")}</tbody></table></div></section>` : ""}`;
  };
  if (!showLive) { render(); return cleanup; }
  const release = tier === 1 ? want() : null;
  await refresh();
  let loadingLive = false;
  const iv = setInterval(async () => {
    if (loadingLive || document.hidden) return;
    loadingLive = true;
    try { await refresh(); } finally { loadingLive = false; }
  }, 2000);
  return () => { clearInterval(iv); release?.(); cleanup?.(); };
}
