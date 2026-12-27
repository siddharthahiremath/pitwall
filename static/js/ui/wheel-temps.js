import { temp, tempUnit } from "../fmt.js";
// Same operating window as thermal_grip in race/dynamics.py. The simulation
// sends temperatures in front-left, front-right, rear-left, rear-right order.
const optimum = { soft: 86, medium: 94, hard: 101, inter: 75, wet: 65 };
const tolerance = 8;
const wheels = ["Front left", "Front right", "Rear left", "Rear right"];

// Wheel centers in the 240 × 44 viewBox of car_nova_top.png, rendered once
// from car_nova_l1.glb so the detailed diagram also works without WebGL.
const wheelCenters = [[154.02, 5.82], [154.02, 38.18], [81.21, 6.23], [81.21, 37.77]];

// The card and its SVG are rebuilt several times a second, including in
// embedded web views. Give every redraw the same document-local image URL.
// Keep the outline optional while loading or if the request fails.
let outline = "";
let requested = false;
function carOutline() {
  if (!requested) {
    requested = true;
    fetch("/assets/car_nova_top.png")
      .then(response => response.ok ? response.blob() : null)
      .then(blob => {
        if (blob) outline = `<image href="${URL.createObjectURL(blob)}" width="240" height="44" opacity=".55"/>`;
      })
      .catch(() => {}); // Keep the tyres and readings without retrying on every tick.
  }
  return outline;
}

// Degrees from the compound's optimum. Interpolate between stops so even
// small changes within the same temperature band are visible.
const ramp = [
  [-28, [112, 167, 255]], [-tolerance - 1, [104, 210, 255]],
  [-tolerance, [100, 230, 185]], [0, [80, 223, 144]], [tolerance, [130, 227, 127]],
  [tolerance + 1, [255, 181, 99]], [26, [255, 116, 108]],
];
const coldEnd = ramp[0][0], hotEnd = ramp.at(-1)[0];

export function wheelColor(delta) {
  const t = Math.max(coldEnd, Math.min(delta, hotEnd));
  const i = ramp.findIndex(([stop], index) => index > 0 && stop >= t);
  const [low, from] = ramp[i - 1], [high, to] = ramp[i];
  const u = (t - low) / (high - low);
  return `rgb(${from.map((v, j) => Math.round(v + (to[j] - v) * u)).join(", ")})`;
}

export function wheelTemperatures(car, host) {
  if (!Array.isArray(car.temps) || car.temps.length !== 4 || !car.temps.every(Number.isFinite)) return "";
  const target = optimum[car.tyre];
  const low = target - tolerance, high = target + tolerance;
  const temps = car.temps.map(Math.round);
  const states = temps.map(t => !target ? "" : t < low ? "Cold" : t > high ? "Hot" : "Optimal");
  // The card markup is replaced every tick. Animate on its persistent parent
  // so the diagram and readouts stay in sync across desktop and mobile.
  const key = car.id + "/" + car.tyre;
  host.classList.toggle("blend-tyres", host.dataset.tyres === key);
  host.dataset.tyres = key;
  temps.forEach((temp, i) => host.style.setProperty(`--tyre-${i}`, target ? wheelColor(temp - target) : "white"));
  const range = target ? `Target ${temp(low)}–${temp(high)} ${tempUnit()}` : "";
  const description = temps.map((t, i) => `${wheels[i]} ${temp(t)} ${tempUnit()} ${states[i]}`).join(", ");
  const readings = temps.map((t, i) => `
    <div class="cc__reading" style="--heat:var(--tyre-${i})">
      <span>${wheels[i]}${states[i] ? `<small>${states[i]}</small>` : ""}</span>
      <b>${temp(t)}°</b>
    </div>`).join("");
  // Crop the transparent margins and turn the NOVA nose up so left and
  // right match the driver's perspective.
  const tyres = wheelCenters.map(([x, y], i) =>
    `<rect fill="var(--tyre-${i})" x="${x - 8}" y="${y - 4.5}" width="16" height="9" rx="2"/>`).join("");
  return `<div class="cc__wheels" role="img" aria-label="Tyre temperatures. ${range ? range + ". " : ""}${description}">
    <div class="cc__wheel-heading"><span class="label">Tyre temperatures</span><span>${range || tempUnit()}</span></div>
    <svg class="cc__wheel-map" viewBox="0 0 44 120" aria-hidden="true">
      <g transform="translate(0 180) rotate(-90)">
        ${carOutline()}
        ${tyres}
      </g>
    </svg>${readings}
  </div>`;
}
