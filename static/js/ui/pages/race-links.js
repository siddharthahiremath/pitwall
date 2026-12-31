// Share one URL scheme across the archive and the race report.
import { api } from "../../net.js";
import { esc } from "../../fmt.js";

export function raceLinks(id, available, current = "") {
  const href = "/race/" + encodeURIComponent(id);
  return ["results", "grid"].map(kind => {
    const label = kind === "grid" ? "Qualifying" : "Results";
    const items = [1, 2, 3].map(n => {
      const key = "f" + n + "-" + kind;
      if (available && !available.has(key)) return "";
      return `<a href="${href}?show=${key}" data-show="${key}" aria-label="F${n} ${label.toLowerCase()} · ${esc(id)}"${key === current ? ' aria-current="true"' : ""}>F${n}</a>`;
    }).join("");
    return items && `<div class="race-links"><span>${label}</span>${items}</div>`;
  }).join("");
}

// Keep this outside the live countdown render. A refresh must not steal focus
// or replace the user's search text while they are finding an old race.
export function archive(host, sample) {
  host.innerHTML = `<div class="archive-head"><h2>Race results</h2>
    <label><span class="sr-only">Find race by date, time or recent track</span>
      <input type="search" class="input" placeholder="YYYY-MM-DD, time or track" aria-controls="race-matches"></label>
    </div><div class="archive-meta muted" role="status"></div>
    <div id="race-matches"></div><button class="btn btn--sm" data-older hidden>More races</button>`;
  const input = host.querySelector("input"), list = host.querySelector("#race-matches");
  const more = host.querySelector("[data-older]"), status = host.querySelector("[role=status]");
  let recent = [], history = [], limit = 3, loaded = sample, loading = false, state = sample ? "Sample schedule" : "Recent races";
  const paint = () => {
    const q = input.value.trim().toLowerCase().replace(/:/g, "");
    const names = new Map(recent.map(r => [r.race_id, r.name || r.type || ""]));
    const ids = [...new Set([...names.keys(), ...history])].filter(id => {
      if (typeof id !== "string" || !/^\d{4}-\d{2}-\d{2}-\d{4}$/.test(id)) return false;
      const search = id.slice(0, 10) + " " + id.slice(11) + " " + (names.get(id) || "");
      return !q || id.includes(q) || search.toLowerCase().includes(q);
    });
    const rows = ids.slice(0, limit);
    status.textContent = [state, "Pacific time", ids.length ? rows.length + " of " + ids.length : "No matching races"].filter(Boolean).join(" · ");
    more.hidden = loaded && ids.length <= limit;
    more.disabled = loading;
    more.textContent = loaded ? "More races" : "Browse archive";
    const html = rows.map(id => {
      const time = id.slice(11, 13) + ":" + id.slice(13, 15);
      const name = names.get(id);
      return `<div class="archive-race"><div class="race-overview"><a class="race-time" href="/race/${id}"><b>${time}</b>
        <span>${id.slice(0,10)}</span>${name ? `<strong>${esc(name)}</strong>` : ""}</a>
        <a class="race-incidents" href="/race/${id}?show=control" aria-label="Race incidents · ${id}">Incidents</a></div>
        ${raceLinks(id)}</div>`;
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
      const data = await api("/api/races?limit=all");
      if (!Array.isArray(data.races)) throw Error("Archive unavailable");
      history = data.races;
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
