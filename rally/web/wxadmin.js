// PITWALL Rally: the "Weather (test)" panel, admins only (and anyone on this machine when the server runs with
// PITWALL_RALLY_TEST_ADMIN=1). It drops down from the weather chip in the top bar when that is clicked, so it takes no
// room on the broadcast until it is wanted. It posts to the rally server's /api/admin/weather (rally/weather.py).
import { WX_ICON, WX_NAME } from "./weather.js";

const KINDS = ["clear", "overcast", "light_rain", "storm", "downpour", "fog", "snow"];
const SLIDERS = [["rain", "Rain", 0, 1, 0.01], ["fog", "Fog", 0, 1, 0.01], ["snow", "Snow (over 1 = blizzard)", 0, 5, 0.01],
  ["wind", "Wind m/s", 0, 25, 0.5], ["dir", "Wind dir °", 0, 359, 1], ["wetness", "Wetness", 0, 1, 0.01],
  ["snow_depth", "Snow depth (1 = 10 cm)", 0, 10, 0.05], ["puddles", "Puddles", 0, 1, 0.01], ["ice", "Ice (frozen puddles)", 0, 1, 0.01]];

export function initWeatherAdmin(api, toast) {
  const host = document.querySelector("#view .bc") || document.body;
  const el = document.createElement("div");
  el.className = "wxa glass"; el.hidden = true;
  el.innerHTML = `<button class="wxa__h" data-h type="button" title="Close"><span data-ico></span> Weather (test)<span class="muted" data-st></span><span class="wxa__x" aria-hidden="true">×</span></button>
    <div class="wxa__b">
      <div class="wxa__kinds pills">${KINDS.map((k) => `<button type="button" data-kind="${k}" title="${WX_NAME[k]}">${WX_ICON[k]} ${WX_NAME[k]}</button>`).join("")}</div>
      ${SLIDERS.map(([k, l, a, b, st]) => `<label class="wxa__row"><span>${l}</span><input type="range" data-k="${k}" min="${a}" max="${b}" step="${st}" value="0"><output data-o="${k}">0</output></label>`).join("")}
      <label class="wxa__row"><span>Blend s</span><input type="number" class="input" data-k="tr" min="0" max="600" step="1" value="8"></label>
      <label class="wxa__row wxa__lock"><input type="checkbox" data-k="lock" checked><span>Lock (generator off)</span></label>
      <div class="wxa__act"><button type="button" class="btn btn--sm btn--primary" data-apply>Apply sliders</button><button type="button" class="btn btn--sm btn--ghost" data-auto>Auto</button></div>
      <p class="muted wxa__msg" data-msg></p>
    </div>`;
  host.appendChild(el);
  const $ = (s) => el.querySelector(s);
  const val = (k) => el.querySelector(`[data-k="${k}"]`);
  let open = false, dirty = false, last = null, isAdmin = false;
  const out = (k) => { const o = el.querySelector(`[data-o="${k}"]`); if (o) o.textContent = (+val(k).value).toFixed(k === "wind" || k === "dir" ? 0 : 2); };
  const send = async (body) => {
    try {
      const r = await api("/api/rally/admin/weather", body);
      dirty = false; $("[data-msg]").textContent = ""; last = null;
      if (r.weather) fill(r.weather, true);
    } catch (e) { $("[data-msg]").textContent = e.message; toast?.(e.message); }
  };
  const fill = (w, force) => {
    if (dirty && !force) return;
    const ang = Math.atan2(w.wind[1], w.wind[0]) * 180 / Math.PI;
    const set = { rain: w.rain, fog: w.fog, snow: w.snow, wind: Math.hypot(w.wind[0], w.wind[1]), dir: (ang + 360) % 360, wetness: w.wetness, snow_depth: w.snow_depth || 0, puddles: w.puddles || 0, ice: w.ice || 0 };
    for (const k in set) { val(k).value = set[k]; out(k); }
    if (force) val("lock").checked = !!w.locked;
  };
  const show = (on) => { open = !!on && isAdmin; el.hidden = !open; last = null; };
  document.addEventListener("pointerdown", (e) => { if (isAdmin && e.target.closest?.(".wx")) show(!open); });      // not "click": the chip is redrawn whenever the bar changes
  document.addEventListener("keydown", (e) => { if (open && e.key === "Escape") show(false); });
  el.addEventListener("input", (e) => { const k = e.target.dataset.k; if (k) { if (k !== "lock" && k !== "tr") { dirty = true; out(k); } } });
  el.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.h !== undefined) return show(false);
    const tr = +val("tr").value || 0, lock = val("lock").checked;
    if (b.dataset.kind) return send({ kind: b.dataset.kind, transition_s: tr, lock });
    if (b.dataset.auto !== undefined) return send({ auto: true });
    if (b.dataset.apply !== undefined) {
      const sp = +val("wind").value, a = +val("dir").value * Math.PI / 180;
      send({ rain: +val("rain").value, fog: +val("fog").value, snow: +val("snow").value, wetness: +val("wetness").value, snow_depth: +val("snow_depth").value, puddles: +val("puddles").value, ice: +val("ice").value,
        wind: [+(sp * Math.cos(a)).toFixed(2), +(sp * Math.sin(a)).toFixed(2)], transition_s: tr, lock });
    }
  });
  return {
    setAdmin(on) { isAdmin = !!on; document.body.classList.toggle("wx-admin", isAdmin); if (!isAdmin) show(false); },
    update(w) {
      if (!isAdmin || !w) return;
      $("[data-ico]").textContent = WX_ICON[w.kind] || "";
      $("[data-st]").textContent = " · " + (WX_NAME[w.kind] || w.kind) + (w.locked ? " · locked" : " · auto");
      if (open && !last) fill(w, false);
      el.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === w.kind)));
    },
  };
}
