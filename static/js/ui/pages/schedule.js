// /schedule : today's races, the live one, the next countdown and the season so far.
import { S, on, phase, liveNow } from "../../store.js";
import { finishGap, provisionalGrid } from "../race-data.js";
import { gapSlot, paintGaps } from "../../gaps.js";
import { archive } from "./race-links.js";
import { getData, want } from "../../net.js";
import * as C from "../components.js";
import { at, at as clockAt, until, esc, countdown, divisionHold, cap, seasonName, carLabel } from "../../fmt.js";
import { page, sampleNote, teamColor, loading, errorBox } from "./common.js";

const TYPE_META = { classic: "4.73 km · the original track", power: "Long straights, big stops", technical: "Tight and twisty", flowing: "Fast sweepers",
  street: "Walls close, 25 m corners", mixed: "A bit of everything" };

const trackLine = (r) => [cap(r.type), r.length_km ? r.length_km + " km" : "", r.turns ? r.turns + " corners" : ""].filter(Boolean).join(" · ");

export async function mount(el) {
  const frame = page(el, loading());
  const main = document.createElement("div");
  const release = want();
  let sched, sample = false, season = null, results = {};
  try { const r = await getData("/api/schedule", "schedule.json"); sched = r.data; sample = r.sample; } catch (e) { frame.innerHTML = errorBox(e); return release; }
  const races = sched.races || [];
  const queue = !!sched.live_estimates;   // back to back: the last races, the live one, the next few, times are live estimates
  const ap = (r, t, zone) => (queue && r.est ? "~" : "") + at(t, zone);
  const label = (r) => queue ? (r.name || cap(r.type) + " track") : "race " + (races.indexOf(r) + 1);
  if (sample && sched.now) { const d = Math.round((Date.now() / 1000 - sched.now) / 5400) * 5400; /* keep fixture times on the 90-minute grid */ for (const r of races) { r.quali_at += d; r.reveal_at += d; } sched.now += d; }
  const now0 = sched.now || Date.now() / 1000;
  const resultsB = {}, resultsF3 = {}, poles = {};
  // A division can still be racing after another one has posted results.
  const complete = id => results[id] && resultsB[id] && resultsF3[id];
  const loadResults = (rs) => Promise.all(rs.filter(r => !complete(r.race_id)).map(async ({ race_id: id }) => {
    try {
      const { data, sample: fixture } = await getData("/api/results?race=" + id, `results/${id}.json`);
      if (fixture && !sample) return;
      if (data.quali?.grid?.length) poles[id] = data.quali.grid[0].car;
      const result = data.results || data;
      if (result.rows) results[id] = result;
      if (data.f3) resultsF3[id] = data.f3;
      if (data.race_b) resultsB[id] = data.race_b;
    } catch {} // Leave the card unlinked until results are available.
  }));
  const refresh = async (rows, now, endurance) => {
    const finished = rows.filter(r => queue ? r.state === "done" || r.phase === "results" : r.quali_at + 75 * 60 < now);
    const active = rows.find(r => r.state === "live" && ["grid", "race"].includes(r.phase));
    if (active && !poles[active.race_id]) finished.push(active);
    finished.push(...(endurance || []).filter(r => r.state === "done"));
    await Promise.all([loadResults(finished), getData("/api/standings", "standings.json").then(r => {
      if (!r.sample || sample) season = r.data;
    }).catch(() => {})]);
  };
  await refresh(races, now0, sched.endurance);

  // Keep the controls in place while the race clock ticks.
  const event = document.createElement("div");
  const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
  const when = (t, zone = true) => date.format(new Date(t * 1000)) + ", " + at(t, zone);
  const winner = (res, name) => {
    const w = res?.rows?.[0];
    if (res?.void) return `<span>${name} void</span>`;
    return w?.classified ? `<span>${C.tick(teamColor(w.owner))} ${name} · ${esc(carLabel(w.car))}</span>` : "";
  };
  const watch = d => {
    if (d.ready === false) return `<span class="muted">Opening ${esc(d.name)}…</span>`;
    const lap = d.phase === "race" && d.lap ? `<span class="muted">Lap ${d.lap}</span>` : "";
    const lead = d.leader ? ` title="${esc(carLabel(d.leader))} leads"` : "";
    return `<a class="btn btn--sm" href="${esc(d.url)}"${lead}>Watch ${esc(d.name)}${lap}</a>`;
  };
  let lastEvent = "";
  const renderEvent = now => {
    const r = sched.endurance?.[0];
    if (!r) {
      if (lastEvent) event.replaceChildren();
      lastEvent = "";
      return;
    }
    const done = r.state === "done", ended = done || r.state === "finalizing" || now >= r.flag_at;
    const grid = now < r.start_at, locked = now >= r.grid_at;
    const actions = done ? `<a class="btn btn--primary" href="${C.resultsPath(results[r.race_id] || r)}">Full results</a>`
      : ended ? "Finalizing results"
      : locked ? (r.divisions || []).map(watch).join("") || "Forming grid"
      : `${(r.divisions || []).map(watch).join("")}<button class="btn btn--primary" data-event-script>${S.auth.user ? "My script" : "Enter a bot"}</button>`;
    const html = `<section class="special card" aria-labelledby="special-title">
      <div class="special__head">
        <div>
          <h2 id="special-title"><i class="flag flag--chequered" aria-hidden="true"></i>${esc(r.event)}</h2>
          <div class="special__dates">${when(r.start_at, false)} → ${when(r.flag_at)}</div>
          ${locked || ended ? "" : `<div class="special__invite">${S.auth.user ? `<b>${esc(S.auth.user)}, you’re invited.</b> ` : ""}Eligible bots enter automatically.</div>`}
        </div>
        ${r.outline ? `<div class="special__track">${C.trackMap(r.outline, r.name)}<div><b>${esc(r.name)}</b><div class="muted">${r.length_km} km</div></div></div>` : ""}
        <div class="special__clock">
          ${ended ? "<b>Chequered flag</b>" : `<span class="label">${grid ? "Lights out in" : "Time remaining"}</span><div class="countdown" role="timer"></div>`}
        </div>
      </div>
      <div class="special__bar">
        <div class="special__details${ended ? " special__results" : ""}">
          ${done ? winner(results[r.race_id], "F1") + winner(resultsB[r.race_id], "F2") + winner(resultsF3[r.race_id], "F3")
            : ended ? "" : locked ? "<span>New scripts take over at the next pit stop</span>"
            : `${r.quali_at ? `<span>Qualifying <b>${at(r.quali_at)}–${at(r.quali_ends_at)}</b></span><span>Late entries start at the back</span>` : ""}<span>Deploy by <b>${when(r.grid_at)}</b></span>${r.name ? "" : `<span>Track reveal ${at(r.reveal_at)}</span>`}`}
          ${ended ? "" : `<span>Refueling at ${r.refuel_kg_s} kg/s</span><span>${r.points_x ? r.points_x + "× points" : "No championship points"}</span>`}
        </div>
        <div class="special__actions"><a href="/rules#endurance" data-external>Event rules</a>${actions}</div>
      </div>
    </section>`;
    if (lastEvent !== html) {
      event.innerHTML = html;
      lastEvent = html;
    }
    if (!ended) event.querySelector(".countdown").textContent = countdown((grid ? r.start_at : r.flag_at) - now);
  };
  const history = document.createElement("section");
  history.className = "race-archive";
  frame.replaceChildren(event, history, main);
  const updateArchive = archive(history, sample);
  let previous = null;
  const render = () => {
    const finished = [...races, ...(sched.endurance || [])].filter(r => results[r.race_id] || r.state === "done");
    const signature = finished.map(r => [r.race_id, r.name, results[r.race_id]?.at, r.quali_at, results[r.race_id]?.number, resultsB[r.race_id]?.number, resultsF3[r.race_id]?.number]).join();
    if (signature !== previous) {
      updateArchive(finished.map(r => ({ ...r, at: results[r.race_id]?.at,
        numbers: { f1: results[r.race_id]?.number, f2: resultsB[r.race_id]?.number, f3: resultsF3[r.race_id]?.number } })));
      previous = signature;
    }
    renderEvent(liveNow());
    const special = sched.endurance?.[0];
    if (special?.pause_at <= liveNow() && liveNow() < special.flag_at) {
      main.innerHTML = `<p class="muted">Regular races resume after the 24-hour flag on ${when(special.flag_at)}.</p>`;
      return;
    }
    if (main.contains(document.activeElement)) return;
    const s = S.latest, now = liveNow(), ph = phase(s);
    const liveId = s && s.race && s.race.race_id && ["quali", "grid", "race"].includes(ph) ? s.race.race_id
      : queue && !s?.race && (races.find((r) => r.state === "live" && r.phase !== "results") || {}).race_id || null;
    // The feed changes phase immediately. The schedule can be 15 seconds behind.
    const feedNext = queue && !sample && !S.feed && s?.race?.next;
    const listed = queue ? races.find((r) => r.state === "next") || races.find((r) => r.state === "later") : races.find((r) => r.quali_at > now);
    const next = feedNext ? { ...races.find((r) => r.race_id === feedNext.race_id), ...feedNext,
      hold_until: feedNext.hold_until, est: ["quali", "grid", "race"].includes(ph) } : listed;
    const hold = divisionHold(next, now);
    const top3 = s ? s.cars.filter((c) => c.pos).sort((a, b) => a.pos - b.pos).slice(0, 3) : [];
    const liveRace = races.find((r) => r.race_id === liveId);
    const hero = liveRace || (s && ph === "race" && !s.race) ? `<a class="live" href="/" aria-label="Watch the race live">
        <div class="live__map">${S.track ? `<svg viewBox="0 0 160 100" aria-hidden="true"><path d="${C.trackPath(S.track.centerline)}"/></svg>` : ""}</div>
        <div class="live__tl">${C.chip("live")}<span class="chip chip--lg" style="background:var(--glass)">${ph === "race" && s.race ? `LAP ${s.race.lap} / ${s.race.laps_total}` : esc(ph.toUpperCase())}</span>${s && s.sc && s.sc.on ? C.chip("sc") : ""}</div>
        <div class="live__bl"><div><h1>${queue ? esc(liveRace ? label(liveRace) : "Live") : `Race ${liveRace ? races.indexOf(liveRace) + 1 + " · " + esc(cap(liveRace.type)) : "· Classic"}`}</h1><div class="muted">${S.track ? (S.track.length / 1000).toFixed(2) + " km · " : ""}${s ? s.cars.length + " cars" : ""}${queue && liveRace && liveRace.end_at ? " · done ~" + at(liveRace.end_at) + " (" + until(liveRace.end_at - now) + ")" : ""}</div></div>
        <div class="live__mini">${top3.map((c) => `<div class="mr" style="${C.teamStyle(c.color)}"><span class="p">${c.pos}</span><i class="tick"></i><span class="n">${C.carName(c)}</span><span class="g">${c.pos === 1 ? "Leader" : gapSlot(c, "lead")}</span></div>`).join("")}</div></div></a>`
      : `<div class="live live--idle"><div class="live__bl"><div><h1>No race on track</h1><div class="muted">${hold ? "Qualifying is waiting for F2/F3 results" : next ? "Qualifying for " + esc(label(next)) + " starts at " + ap(next, next.quali_at, true) + " · " + (queue && next.est ? "in ~" : "") + until(next.quali_at - now) : "Racing resumes tomorrow morning"}</div></div></div></div>`;
    const nextCard = next ? `<aside class="card card--pad nextrace">
        <div class="row-between"><span class="label">Next race</span>${C.chip(next.type.toUpperCase())}</div>
        <div><div class="countdown">${queue && next.est ? "~" : ""}${hold || countdown(next.quali_at - now)}<small>to qualifying</small></div><div class="muted" style="margin-top:6px">${hold ? "Waiting for F2/F3 results" : queue ? esc(label(next)) + " · qualifying " + ap(next, next.quali_at, true) + (next.est ? " · live estimate, moves with the race on track" : "") : "Race " + (races.indexOf(next) + 1) + " · qualifying at " + at(next.quali_at, true)}</div></div>
        ${next.name ? `<div class="nextrace__trk">${C.trackMap(next.outline, next.name)}<div><b>${esc(next.name)}</b><div class="muted">${esc(trackLine(next))}</div></div></div>` : `<div class="muted">Track revealed at ${at(next.reveal_at, true)}</div>`}
        <div class="timeline" ${hold ? "hidden" : ""}>
          ${(queue ? [[next.name ? "Track revealed" : "Track reveal", next.reveal_at, !!next.name], ["Qualifying · #1 cars, 15 min", next.quali_at], ["Lights out · 50 laps (all three divisions)", next.start_at || next.quali_at + 960], ["Results", next.end_at]].filter((x) => x[1])
              : [[next.name ? "Track revealed" : "Track reveal", next.reveal_at, !!next.name], ["Qualifying · #1 cars, 15 min", next.quali_at], ["Grid forms", next.quali_at + 900], ["Lights out · 50 laps (all three divisions)", next.quali_at + 960]])
            .map(([t, at, on = at <= now]) => `<span class="dot${on ? " dot--on" : ""}"></span><span class="${on ? "past" : ""}">${t}</span><span class="t">${on || !queue || !next.est ? "" : "~"}${clockAt(at)}</span>`).join("")}
        </div>
        ${S.auth.user ? `<button class="btn btn--primary" data-setup>Edit setup for ${esc(label(next))}</button>` : `<a class="btn btn--primary" href="/?signup" data-external>Enter a bot</a>`}
        <div class="note">Setup changes open between races. Scripts can be deployed any time, mid-race too: the new one takes over your cars on the next tick.</div></aside>`
      : `<aside class="card card--pad nextrace"><span class="label">Next race</span><b style="font-size:20px">Tomorrow morning</b><span class="muted">The day's schedule is published at midnight.</span></aside>`;
    const cards = races.map((r, i) => {
      const res = results[r.race_id], live = r.race_id === liveId, isNext = next && r.race_id === next.race_id;
      const status = live ? `<span class="st st--live">LIVE${ph === "race" && s.race ? `<span class="st__lap">LAP ${s.race.lap}</span>` : ""}</span>` : res ? `<span class="st">FINISHED</span>` : isNext ? `<span class="st st--next">NEXT</span>` : (queue ? r.state === "done" : r.quali_at < now) ? `<span class="st">DONE</span>` : queue && r.state === "live" ? `<span class="st">RESULTS</span>` : `<span class="st">${queue && r.quali_at > now ? "IN ~" + esc(until(r.quali_at - now).toUpperCase()) : "LATER"}</span>`;
      const map = r.outline ? C.trackMap(r.outline, r.name || `${cap(r.type)} track`)
        : live && S.track ? C.trackMap(S.track.centerline, `${cap(r.type)} track`)
        : !res ? `<div class="trackmap trackmap--hidden">${r.reveal_at > now ? (queue ? "Revealed when the race before starts" : "Revealed at " + at(r.reveal_at)) : "Revealing…"}</div>` : "";
      const win = res && res.rows && res.rows[0];
      const lead = live && s ? s.cars.find((c) => c.pos === 1) : null;
      const runner = res && res.rows && res.rows[1];
      const margin = win && runner ? finishGap(win, runner, true) : "";
      const hasGrid = live && ["grid", "race"].includes(ph);
      // The main feed includes qualifying times from all three divisions.
      const pole = hasGrid && (poles[r.race_id] || (s && provisionalGrid(s.cars, s.quali || {})[0]));
      const href = res || hasGrid ? C.resultsPath(res || r) : live ? "/" : null;
      const tag = href ? "a" : "div";
      return `<${tag} class="rc card${live ? " card--on" : ""}"${href ? ` href="${href}"` : ""}>
        <div class="row-between"><span class="rc__tm">${live && queue && r.end_at ? "ends ~" + at(r.end_at) : ap(r, r.quali_at)}</span>${status}</div>${map}
        <div><div class="rc__ty">${esc(r.name || cap(r.type))}</div><div class="muted rc__meta">${esc(r.name ? trackLine(r) : r.type === "classic" ? TYPE_META.classic : res && res.length_km ? res.length_km + " km" : TYPE_META[r.type] || "")}</div></div>
        ${win ? `<div class="rc__win" style="${C.teamStyle(teamColor(win.owner))}"><i class="tick"></i><b>${esc(carLabel(win.car))}</b> won${margin ? ` by ${margin}` : ""}</div>` : ""}
        ${resultsB[r.race_id] && resultsB[r.race_id].rows && resultsB[r.race_id].rows[0] ? `<div class="rc__win muted" style="${C.teamStyle(teamColor(resultsB[r.race_id].rows[0].owner))}"><i class="tick"></i>F2: <b>${esc(carLabel(resultsB[r.race_id].rows[0].car))}</b></div>` : ""}
        ${resultsF3[r.race_id] && resultsF3[r.race_id].rows && resultsF3[r.race_id].rows[0] ? `<div class="rc__win muted" style="${C.teamStyle(teamColor(resultsF3[r.race_id].rows[0].owner))}"><i class="tick"></i>F3: <b>${esc(carLabel(resultsF3[r.race_id].rows[0].car))}</b></div>` : ""}
        ${lead ? `<div class="rc__win" style="${C.teamStyle(lead.color)}"><i class="tick"></i><b>${esc(carLabel(lead))}</b> leads</div>` : ""}
        ${pole ? `<div class="rc__win muted" style="${C.teamStyle(teamColor(pole.split("#")[0]))}"><i class="tick"></i><b>${esc(carLabel(pole))}</b> on pole · see the grid</div>` : ""}
      </${tag}>`;
    }).join("");
    const cons = season && season.constructors ? season.constructors.slice(0, 3) : [];
    main.innerHTML = `<section class="hero">${hero}${nextCard}</section>
      <section class="sec"><div class="sech">${queue ? `<h2>Race queue</h2><span class="muted">Races run back to back, so start times are live estimates: they come from the race on track (the leader's pace, laps left, the time limit) and recent race pace, and tighten as it runs. Each track is revealed when the race before it starts.</span>`
        : `<h2>Today</h2><span class="muted">${races.length} races, ${races.length ? at(races[0].quali_at) + " to " + at(races[races.length - 1].quali_at, true) : ""} · races run back to back, so times are estimates; each track is revealed when the race before it starts</span>`}${sampleNote(sample)}</div>
        <div class="sched">${cards || '<div class="empty">No races scheduled today.</div>'}</div></section>
      ${cons.length ? `<section class="sec"><div class="sech"><h2>${esc(seasonName(season.season))}</h2><span class="muted">after ${(season.races || []).length} races</span><span class="sp"></span><a href="/standings">Full standings</a></div>
        <div class="season">${cons.map((t) => `<a class="sc2 card" href="/team/${encodeURIComponent(t.name)}" style="${C.teamStyle(teamColor(t.name))}"><span class="sc2__pos">${t.pos}</span><i class="tick tick--lg"></i><span class="sc2__nm">${esc(t.name)}</span><span class="sc2__pts">${t.points}<small>pts</small></span></a>`).join("")}</div></section>` : ""}`;
    paintGaps(regular);
  };
  render();
  frame.addEventListener("click", (e) => {
    if (e.target.closest("[data-event-script]")) import("../account.js").then((m) => S.auth.user ? m.openScript({ editor: true }) : m.openLogin(true));
    if (e.target.closest("[data-setup]")) import("../account.js").then((m) => m.openSetup());
  });
  const iv = setInterval(render, 1000);
  const gapIv = setInterval(() => { if (!document.hidden) paintGaps(regular); }, 100);
  let refreshing = false;
  const iv2 = setInterval(async () => {
    if (sample || document.hidden || refreshing) return;
    refreshing = true;
    try {
      const response = await getData("/api/schedule", "schedule.json");
      if (response.sample) return;
      const fresh = response.data;
      await refresh(fresh.races || [], fresh.now || liveNow(), fresh.endurance);
      sched.endurance = fresh.endurance;
      races.splice(0, races.length, ...(fresh.races || []));
      render();
    } catch {} finally { refreshing = false; }
  }, queue ? 15000 : 30000);
  const off = on("track", render);
  return () => { clearInterval(iv); clearInterval(gapIv); clearInterval(iv2); off(); release(); };
}
