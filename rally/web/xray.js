// PITWALL Rally: the car's X-ray, seen from above (nose to the right). Every component is drawn inside the outline and
// filled green -> yellow -> orange -> red by its health (the sim's car.parts: 0 fine .. 1 wrecked; red = done for).
// A car drives on while its engine, gearbox or steering has anything left: it is only towed when all three are red.
// The hood never comes off: red on the hood is "fully crumpled" (a jagged fold is drawn on it), every other panel at 1 is
// "fallen off" (dashed). A totalled car (it went over a cliff) is stamped TOTALLED across the picture.

const STOPS = [[0, [60, 207, 110]], [0.35, [216, 210, 58]], [0.65, [240, 138, 36]], [1, [229, 50, 45]]];
export function healthColor(h) {
  h = Math.max(0, Math.min(1, h || 0));
  for (let i = 1; i < STOPS.length; i++) {
    if (h <= STOPS[i][0]) {
      const [a, ca] = STOPS[i - 1], [b, cb] = STOPS[i], t = (h - a) / (b - a);
      return `rgb(${ca.map((v, k) => Math.round(v + (cb[k] - v) * t)).join(",")})`;
    }
  }
  return "rgb(229,50,45)";
}

export const PART_NAMES = {
  engine: "Engine", transmission: "Gearbox, driveshaft and diff", steering: "Steering rack", radiator: "Radiator", brakes: "Brakes",
  susp_fl: "Front left suspension", susp_fr: "Front right suspension", susp_rl: "Rear left suspension", susp_rr: "Rear right suspension",
  wheel_fl: "Front left wheel", wheel_fr: "Front right wheel", wheel_rl: "Rear left wheel", wheel_rr: "Rear right wheel",
  hood: "Hood", bumper_f: "Front bumper", bumper_r: "Rear bumper", door_l: "Left door", door_r: "Right door", fender_l: "Left front fender",
  fender_r: "Right front fender", quarter_l: "Left rear quarter", quarter_r: "Right rear quarter", trunk: "Trunk", roof: "Roof",
  glass: "Windows and windscreen", wing: "Wing",
};
const PANELS = ["hood", "bumper_f", "bumper_r", "door_l", "door_r", "fender_l", "fender_r", "quarter_l", "quarter_r", "trunk", "roof", "glass", "wing"];
const state = (h, k, tot) => (k === "hood" && h >= 0.97 ? "fully crumpled" : k === "hood" && h >= 0.85 ? "badly crumpled, ajar" : h >= 1 && PANELS.includes(k) ? "fallen off" : tot && h >= 0.95 && PANELS.includes(k) ? "crushed" : h < 0.05 ? "fine" : h < 0.35 ? "scuffed" : h < 0.65 ? "damaged" : h < 0.97 ? "badly damaged" : "wrecked");

// the hood's crumple lines: a dent mark, then a fold across it, then a second fold and a peak (never dashed or hidden: it is still there)
function hoodFolds(h) {
  const l = (d, w) => `<path d="${d}" fill="none" stroke="rgba(0,0,0,.6)" stroke-width="${w}" stroke-linejoin="round"/>`;
  return (h >= 0.3 ? l("M236 48L240 56L234 62", 1.4) : "") + (h >= 0.6 ? l("M244 42L250 54L242 64L252 76L246 90", 1.8) : "") +
    (h >= 0.85 ? l("M226 44L232 56L224 66L234 78L228 90M262 42L256 56L264 68L258 80L264 92", 2.2) : "");
}

// the car, 4.1 m x 1.85 m at ~56 px/m, centre (160, 66); left is up
export function xray(P, totalled) {
  const p = P || {};
  const f = (k) => healthColor(p[k]);
  const t = (k) => `<title>${PART_NAMES[k]}: ${Math.round((p[k] || 0) * 100)}% (${state(p[k] || 0, k, totalled)})</title>`;
  const part = (k, inner, extra = "") => `<g class="xr__p${(p[k] || 0) >= 1 && k !== "hood" && PANELS.includes(k) ? " xr__gone" : ""}" fill="${f(k)}" stroke="${f(k)}"${extra}>${t(k)}${inner}</g>`;
  const wheel = (k, x, y) => part(k, `<rect x="${x - 18}" y="${y - 8}" width="36" height="16" rx="4" class="xr__w"/>`);
  const arms = (k, x, y, s) => part(k, `<path d="M${x - 7} ${66 - s * 18}L${x - 5} ${y + s * 8}M${x + 7} ${66 - s * 18}L${x + 5} ${y + s * 8}" class="xr__arm" fill="none"/>`);
  const ax = [228, 88], ay = [66 - 46, 66 + 46];            // front / rear axle x; left / right wheel centre y
  const wk = ["fl", "fr", "rl", "rr"];
  const wheels = wk.map((q, i) => wheel("wheel_" + q, ax[i < 2 ? 0 : 1], ay[i % 2])).join("");
  const armEl = wk.map((q, i) => arms("susp_" + q, ax[i < 2 ? 0 : 1], ay[i % 2], i % 2 ? -1 : 1)).join("");
  const disc = wk.map((q, i) => `<circle cx="${ax[i < 2 ? 0 : 1]}" cy="${ay[i % 2] + (i % 2 ? -13 : 13)}" r="5.5" class="xr__d"/>`).join("");
  return `<svg class="xr" viewBox="0 0 320 132" role="img" aria-label="Car damage X-ray, seen from above">
    ${part("roof", `<rect x="120" y="42" width="80" height="48" rx="6" class="xr__z xr__r"/>`)}
    ${part("glass", `<path d="M200 42L216 42L216 90L200 90Z M100 42L120 42L120 90L100 90Z" class="xr__z"/>`)}
    ${part("trunk", `<path d="M46 42L100 42L100 90L46 90Z" class="xr__z"/>`)}
    ${part("quarter_l", `<path d="M46 26L120 26L120 42L46 42Z" class="xr__z"/>`)}
    ${part("quarter_r", `<path d="M46 90L120 90L120 106L46 106Z" class="xr__z"/>`)}
    ${part("door_l", `<path d="M120 26L190 26L190 42L120 42Z" class="xr__z"/>`)}
    ${part("door_r", `<path d="M120 90L190 90L190 106L120 106Z" class="xr__z"/>`)}
    ${part("fender_l", `<path d="M190 26L262 28Q272 31 276 38L216 42L190 42Z" class="xr__z"/>`)}
    ${part("fender_r", `<path d="M190 90L216 90L276 94Q272 101 262 104L190 106Z" class="xr__z"/>`)}
    ${part("hood", `<path d="M216 42L276 38Q282 52 282 66Q282 80 276 94L216 90Z" class="xr__z"/>${hoodFolds(p.hood || 0)}`)}
    ${part("bumper_f", `<path d="M278 40Q286 52 286 66Q286 80 278 92" class="xr__bump" fill="none"/>`)}
    ${part("bumper_r", `<path d="M44 38Q36 50 36 66Q36 82 44 94" class="xr__bump" fill="none"/>`)}
    ${wheels}${armEl}
    ${part("wing", `<rect x="22" y="30" width="13" height="72" rx="3" class="xr__z"/>`)}
    ${part("transmission", `<rect x="150" y="56" width="50" height="20" rx="4"/><rect x="104" y="62" width="46" height="8"/><rect x="80" y="52" width="26" height="28" rx="5"/>`)}
    ${part("engine", `<rect x="230" y="46" width="30" height="40" rx="5"/>`)}
    ${part("radiator", `<rect x="265" y="42" width="9" height="48" rx="2"/>`)}
    ${part("steering", `<rect x="206" y="38" width="9" height="56" rx="3"/><path d="M210 38L${ax[0]} ${ay[0] + 8}M210 94L${ax[0]} ${ay[1] - 8}" fill="none" stroke-width="3"/>`)}
    ${part("brakes", disc, ' fill-opacity=".9"')}
    ${totalled ? `<g pointer-events="none"><rect x="0" y="0" width="320" height="132" fill="rgba(229,50,45,.12)"/><g transform="rotate(-12 160 66)"><rect x="80" y="48" width="160" height="36" rx="4" fill="rgba(20,0,0,.72)" stroke="#e5322d" stroke-width="3"/><text x="160" y="75" text-anchor="middle" font-size="24" font-weight="900" letter-spacing="3" fill="#ff5a52" font-family="system-ui, sans-serif">TOTALLED</text></g></g>` : ""}
    <g class="xr__t"><text x="245" y="70">ENG</text><text x="269.5" y="38" class="xr__s">RAD</text><text x="210.5" y="104" class="xr__s">STR</text><text x="175" y="70">GBX</text><text x="93" y="70">DIF</text></g>
  </svg>`;
}

// the three that matter, as a row of chips under the picture: how much of each is left (100% new, 0% wrecked)
export function vitals(P) {
  const p = P || {};
  return [["ENGINE", "engine"], ["GEARBOX", "transmission"], ["STEERING", "steering"]].map(([n, k]) =>
    `<span class="xr__v" title="${PART_NAMES[k]}"><i style="background:${healthColor(p[k])}"></i>${n} <b>${Math.round((1 - Math.min(1, p[k] || 0)) * 100)}%</b></span>`).join("");
}
