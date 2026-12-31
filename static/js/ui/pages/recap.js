import { S, on } from "../../store.js";
import { api } from "../../net.js";
import { openLogin, openScript, openVerify } from "../account.js";
import { at, day, esc, seasonName } from "../../fmt.js";
import { page, loading } from "./common.js";

function racing(r) {
  if (!r) return '<p>Results are temporarily unavailable. Your email settings are still available below.</p>';
  const standings = [null, "teams", "race-b", "f3"][r.tier] || "teams";
  const best = r.best;
  return `<div class="teamhead">
      <div><h1>${esc(S.auth.user)}</h1><div class="muted">${esc(seasonName(r.season))} · Last 7 days</div></div>
      <span class="sp"></span>
      <div class="stat"><b>${r.starts}</b><small>Team starts</small></div>
      <div class="stat"><b>${r.points}</b><small>Points earned</small></div>
    </div>
    <div class="grid2">
      <section class="card card--pad">
        <b class="label">Championship</b>
        ${r.rank ? `<h2>F${r.tier} · P${r.rank.position} with ${r.rank.points} points</h2>
          <p>${esc(r.rank.rival)}</p>${r.trend ? `<p class="muted">${esc(r.trend)}</p>` : ""}` : '<h2>Waiting for your first result on this grid</h2>'}
        <div class="row"><a class="btn" href="/standings?view=${standings}&amp;season=${esc(r.season)}">Standings</a>
          <button class="btn btn--primary" data-action="bot">My bot</button></div>
      </section>
      <section class="card card--pad">
        <b class="label">Race to review</b>
        ${best ? `<h2>F${best.tier} · ${best.points} points</h2>
          <p>Your highest score this week. Compare qualifying with the finish to see where your cars gained or lost places.</p>
          <div><a class="btn btn--primary" href="/race/${esc(best.race)}?show=f${best.tier}-results">Review race</a>
            <a class="btn" href="/race/${esc(best.race)}?show=f${best.tier}-grid">Qualifying</a></div>`
          : '<p>No team starts in the last seven days of this season yet. Check the schedule for the next grid.</p><div><a class="btn" href="/schedule">Schedule</a></div>'}
      </section>
    </div>
    ${best ? `<section class="card"><h2 class="card__h">Recent results <small>All divisions</small></h2>
      <table class="tbl"><thead><tr><th class="l">Race</th><th>Grid</th><th>Points</th></tr></thead>
      <tbody>${r.recent.map(h => `<tr><td class="l"><a href="/race/${esc(h.race)}?show=f${h.tier}-results">${esc(day(h.at))} · ${esc(at(h.at))}</a></td>
        <td>F${h.tier}</td><td><b>${h.points}</b></td></tr>`).join("")}</tbody></table></section>` : ""}`;
}

function emails({ enabled, eligible, sending }) {
  return `<section class="card card--pad">
    <h2>Weekly race email</h2>
    <p>Get your points, championship gap and a race to review at your verified Google address. At most once a week, only when your team raced. Unsubscribe anytime.</p>
    ${!sending ? '<p class="muted">Delivery hasn’t started yet. You can save your preference now.</p>' : ""}
    <div class="row">
      ${eligible || enabled ? `<button class="btn ${enabled ? "" : "btn--primary"}" data-action="${enabled ? "off" : "on"}">${enabled ? "Turn off emails" : "Email me my weekly recap"}</button>`
        : '<button class="btn" data-action="verify">Confirm Google email</button>'}
      <a href="/privacy">Privacy</a>
    </div></section>`;
}

export function mount(el) {
  const main = page(el, loading());
  main.classList.add("race-recap");
  const stop = new URLSearchParams(location.hash.slice(1)).get("stop");
  if (stop) {
    history.replaceState(null, "", location.pathname);
    main.innerHTML = '<h1>Stop weekly race emails?</h1><p>This only changes the subscription linked to this email.</p><div><button class="btn">Unsubscribe</button></div><p role="status"></p>';
    const button = main.querySelector("button");
    button.onclick = async () => {
      button.disabled = true;
      try {
        await api("/api/recap/unsubscribe", { token: stop });
        main.innerHTML = '<h1>Unsubscribe request processed</h1><p>If this link matched an active subscription, it has been turned off.</p><a href="/recap">My race recap</a>';
      } catch { button.disabled = false; main.querySelector("[role=status]").textContent = "Couldn’t save. Please try again."; }
    };
    return;
  }

  let generation = 0;
  async function render(change = {}) {
    const run = ++generation;
    if (!S.auth.user) {
      main.innerHTML = '<h1>Your race recap</h1><p>Log in to check your championship gap, review your best race and choose whether to get weekly emails.</p><div><button class="btn btn--primary" data-action="login">Log in</button></div>';
      return;
    }
    main.innerHTML = loading();
    try {
      const state = await api("/api/my/recap", change);
      if (run !== generation) return;
      const note = "enabled" in change ? `<p role="status">Weekly email preference saved · ${state.enabled ? "On" : "Off"}</p>` : "";
      main.innerHTML = `<div class="label">Race recap</div>${racing(state.report)}${note}${emails(state)}`;
    } catch (error) {
      if (run === generation) main.innerHTML = `<p role="alert">${esc(error.message)}</p><button class="btn" data-action="retry">Reload recap</button>`;
    }
  }
  main.addEventListener("click", e => {
    switch (e.target.closest("button")?.dataset.action) {
      case "login": return openLogin(false);
      case "verify": return openVerify();
      case "bot": return openScript();
      case "on": return render({ enabled: true });
      case "off": return render({ enabled: false });
      case "retry": return render();
    }
  });
  const off = on("auth", () => render());
  render();
  return () => { generation++; off(); };
}
