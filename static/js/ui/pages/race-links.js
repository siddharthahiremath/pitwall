// Share one URL scheme across the archive and the race report.
import { api } from "../../net.js";
import { esc } from "../../fmt.js";
import { resultsPath } from "../components.js";

/** numbers: {f1, f2, f3}, each division's own number for this race, where it has one. */
export function raceLinks(id, available, current = "", numbers = {}) {
  return ["results", "grid"].map(kind => {
    const label = kind === "grid" ? "Qualifying" : "Results";
    const items = [1, 2, 3].map(n => {
      const key = "f" + n + "-" + kind;
      if (available && !available.has(key)) return "";
      return `<a href="${resultsPath({ race_id: id, number: numbers["f" + n] }, "f" + n, key)}" data-show="${key}" aria-label="F${n} ${label.toLowerCase()} · ${esc(id)}"${key === current ? ' aria-current="true"' : ""}>F${n}</a>`;
    }).join("");
    return items && `<div class="race-links"><span>${label}</span>${items}</div>`;
  }).join("");
}

// Keep this outside the live countdown render. A refresh must not steal focus
// or replace the user's search text while they are finding an old race.
export function archive(host, sample) {
  host.innerHTML = `<div class="archive-head"><h2>Race results</h2>
    <label><span class="sr-only">Find race by date, time or track</span>
      <input type="search" class="input" placeholder="YYYY-MM-DD, time or track" aria-controls="race-matches"></label>
    </div><div class="archive-meta muted" role="status"></div>
    <div id="race-matches"></div><button class="btn btn--sm" data-older hidden>More races</button>`;
  const input = host.querySelector("input"), list = host.querySelector("#race-matches");
  const more = host.querySelector("[data-older]"), status = host.querySelector("[role=status]");
  let recent = [], history = [], details = {}, limit = 3, loaded = sample, loading = false, state = sample ? "Sample schedule" : "Recent races";
  const paint = () => {
    const q = input.value.trim().toLowerCase().replace(/:/g, "");
    // An ID encodes a nominal slot. A continuous queue can run days ahead of it.
    const races = new Map(recent.map(r => [r.race_id, r]));
    const matches = [];
    for (const id of new Set([...races.keys(), ...history])) {
      if (typeof id !== "string" || !/^\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?$/.test(id)) continue;
      const race = races.get(id);
      const name = race?.name || details[id]?.name || race?.type || "";
      const stamp = race?.at ?? details[id]?.at ?? race?.quali_at;
      const date = Number.isFinite(stamp) ? new Date(stamp * 1000) : null;
      const pad = n => String(n).padStart(2, "0");
      const day = date ? [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join("-") : "";
      const time = date ? pad(date.getHours()) + ":" + pad(date.getMinutes()) : "";
      const search = [day, time.replace(":", ""), name].join(" ").toLowerCase();
      if (q && q !== id && !search.includes(q) && (date || !id.includes(q))) continue;
      matches.push({ id, name, day, time, stamp: date ? stamp : 0, numbers: race?.numbers || details[id]?.numbers || {} });
    }
    matches.sort((a, b) => b.stamp - a.stamp || b.id.localeCompare(a.id));
    const rows = matches.slice(0, limit);
    status.textContent = [state, "Local time", matches.length ? rows.length + " of " + matches.length : "No matching races"].filter(Boolean).join(" · ");
    more.hidden = loaded && matches.length <= limit;
    more.disabled = loading;
    more.textContent = loaded ? "More races" : "Browse archive";
    const html = rows.map(({ id, time, day, name, numbers }) => {
      const race = { race_id: id, number: numbers.f1 };
      return `<div class="archive-race"><div class="race-overview"><a class="race-time" href="${resultsPath(race)}"><b>${time || "Race ID"}</b>
        <span>${day || id}</span>${name ? `<strong>${esc(name)}</strong>` : ""}</a>
        <a class="race-incidents" href="${resultsPath(race, "f1", "control")}" aria-label="Race incidents · ${id}">Incidents</a></div>
        ${raceLinks(id, null, "", numbers)}</div>`;
    }).join("");
    if (list._html !== html) { list.innerHTML = html; list._html = html; }
  };
  // Fetch historical IDs only on demand, never on every countdown tick.
  async function loadArchive() {
    if (loaded || loading) return;
    loading = true;
    state = "Loading archive…";
    paint();
    try {
      const data = await api("/api/races?limit=all&details=1");
      if (!Array.isArray(data.races)) throw Error("Archive unavailable");
      history = data.races;
      details = data.details || {};
      loaded = true;
      state = "";
    } catch { state = "Archive unavailable · Recent races only"; }
    loading = false;
    paint();
  }
  input.addEventListener("focus", loadArchive);
  input.addEventListener("input", () => { limit = input.value ? 20 : 3; paint(); });
  more.addEventListener("click", () => { limit += 25; loadArchive(); paint(); });
  return rows => {
    recent = rows.sort((a, b) => b.quali_at - a.quali_at);
    paint();
  };
}
