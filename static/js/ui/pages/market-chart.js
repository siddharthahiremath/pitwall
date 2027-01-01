// The same time scale drives the lines, pointer and keyboard cursor. Keep gaps in
// older histories (or late entries) empty instead of inventing a price.
import { at, carLabel, esc } from "../../fmt.js";
import { teamStyle } from "../components.js";

export const points = p => p > 0 && p < .0001 ? "<0.01" : p < 1 && p > .9999 ? ">99.99"
  : (100 * p).toFixed(p < .1 || p > .99 ? 2 : 1);
const percent = p => p == null ? "—" : points(p) + "%";

export function appendQuote(h, market) {
  if (market.status !== "open") return;
  const time = market.quoted_at ?? Date.now() / 1000;
  const n = h.t.length;
  if (n && h.t[n - 1] >= time) return;
  h.t.push(time);
  for (const key of ["p", "forecast"]) {
    const series = h[key] ||= {};
    for (const o of market.outcomes) (series[o.car] ||= Array(n).fill(null)).push(o[key] ?? null);
    if (n >= 900) for (const row of Object.values(series)) row.shift();
  }
  if (n >= 900) h.t.shift();
}

export function paintChart(el, h, rows, view) {
  const focus = rows.find(o => o.car === view.car);
  const cars = focus ? [focus] : rows.slice(0, 4);
  const last = h.t.length - 1;
  if (!cars.length || last < 0) {
    el.innerHTML = '<div class="empty mk-small">Waiting for the first prices</div>';
    return;
  }
  const end = h.t[last], first = view.range ? h.t.findIndex(t => t >= end - view.range) : 0;
  const series = cars.map(o => ({
    name: carLabel(o.car) + (focus ? " price" : ""), car: o.car, color: o.color, values: h.p[o.car] || [], value: o.p,
    dashed: !focus && o.car.endsWith("#2"),
  }));
  if (focus?.forecast != null) series.push({
    name: "Forecast", values: h.forecast?.[focus.car] || [], value: focus.forecast, dashed: true,
  });

  const width = Math.max(220, el.clientWidth), height = width < 500 ? 152 : 210;
  const right = width - 48, bottom = height - 24;
  const values = series.flatMap(s => s.values.slice(first)).filter(v => v != null);
  const min = values.length ? Math.min(...values) : 0, max = values.length ? Math.max(...values) : 1;
  const step = [.005, .01, .02, .025, .05, .1, .2, .25].find(v => (max - min) <= 3 * v) || .25;
  const low = Math.max(0, Math.min(1 - 4 * step, Math.floor(min / step) * step));
  const x = i => first === last ? right : 5 + (h.t[i] - h.t[first]) / (end - h.t[first] || 1) * (right - 5);
  const y = v => bottom - (v - low) / (4 * step) * (bottom - 12);
  const grid = Array.from({length: 5}, (_, i) => {
    const v = low + step * i;
    return `<line class="mk-gl" x1="5" x2="${right}" y1="${y(v)}" y2="${y(v)}"/>
      <text class="mk-ax" x="${width - 1}" y="${y(v) + 4}" text-anchor="end">${+(v * 100).toFixed(1)}%</text>`;
  });
  const ticks = Math.min(last - first, width < 500 ? 2 : 4);
  for (let i = 0; i <= ticks; i++) {
    const ratio = ticks ? i / ticks : 1;
    const time = h.t[first] + ratio * (end - h.t[first]);
    const text = end - h.t[first] < 240 ? (i === ticks ? "Latest" : "−" + Math.round(end - time) + "s") : at(time);
    grid.push(`<text class="mk-ax" x="${5 + ratio * (right - 5)}" y="${height - 4}" text-anchor="${i === ticks ? "end" : i ? "middle" : "start"}">${text}</text>`);
  }
  const lines = series.slice().reverse().map(s => {
    let path = "", move = true;
    for (let i = first; i <= last; i++) {
      const v = s.values[i];
      if (v == null) { move = true; continue; }
      path += (move ? "M" : "L") + x(i).toFixed(1) + " " + y(v).toFixed(1);
      move = false;
    }
    const dot = s.values[last];
    return `<g style="${teamStyle(s.color)}">
      <path class="mk-line" ${s.dashed ? 'stroke-dasharray="5 5"' : ""} d="${path}"/>
      ${dot != null ? `<circle class="mk-dot" cx="${right}" cy="${y(dot)}" r="4.5"/>` : ""}</g>`;
  });
  const legend = series.map(s => {
    const name = `<i class="${s.dashed ? "dashed" : ""}"></i><span>${esc(s.name)}</span><b>${esc(percent(s.value))}</b>`;
    return focus ? `<span style="${teamStyle(s.color)}">${name}</span>`
      : `<button data-plot="${esc(s.car)}" style="${teamStyle(s.color)}" title="Chart ${esc(s.name)}">${name}</button>`;
  });
  if (focus) legend.push('<button class="mk-back" data-plot="">All leaders</button>');
  const selected = document.activeElement;
  const focused = selected.matches(".mk-plot") && el.contains(selected);
  const oldTime = el.querySelector(".mk-cursor:not([hidden])")?.dataset.time;
  const key = el.contains(selected) ? selected.dataset.plot : null;
  el.innerHTML = `<div class="mk-legend">${legend.join("")}</div>
    <div class="mk-plot" tabindex="0" role="slider" aria-label="Price history" aria-orientation="horizontal">
      <svg viewBox="0 0 ${width} ${height}" aria-hidden="true">${grid.join("")}${lines.join("")}</svg>
      <div class="mk-cursor" hidden><time></time></div>
    </div>`;
  const plot = el.querySelector(".mk-plot"), cursor = plot.querySelector(".mk-cursor");
  const labels = el.querySelectorAll(".mk-legend b");
  let index = last;
  function read(i) {
    index = i ?? last;
    cursor.hidden = i == null;
    cursor.dataset.time = h.t[index];
    cursor.style.left = (100 * x(index) / width) + "%";
    const time = new Date(h.t[index] * 1000).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", second:"2-digit"});
    cursor.firstChild.textContent = time;
    cursor.firstChild.style.left = Math.max(48 - x(index), Math.min(0, width - x(index) - 48)) + "px";
    series.forEach((s, j) => { labels[j].textContent = percent(i == null ? s.value : s.values[i]); });
    plot.setAttribute("aria-valuenow", index);
    plot.setAttribute("aria-valuetext", time + ", " + series.map((s, j) => s.name + " " + labels[j].textContent).join(", "));
  }
  plot.setAttribute("aria-valuemin", first);
  plot.setAttribute("aria-valuemax", last);
  if (key != null) el.querySelector(`[data-plot="${CSS.escape(key)}"]`)?.focus({preventScroll:true});
  if (focused) plot.focus({preventScroll:true});
  const previous = oldTime ? h.t.indexOf(+oldTime, first) : -1;
  read(previous < 0 ? null : previous);
  plot.onpointerdown = plot.onpointermove = e => {
    if (e.type === "pointerdown") plot.focus({ preventScroll: true });
    const rect = plot.getBoundingClientRect(), pos = (e.clientX - rect.left) * width / rect.width;
    let nearest = last;
    while (nearest > first && pos < (x(nearest) + x(nearest - 1)) / 2) nearest--;
    read(nearest);
  };
  // Let a phone tap stay on the selected sample until the next tap or blur.
  plot.onpointerleave = e => { if (e.pointerType !== "touch") read(null); };
  plot.onpointercancel = plot.onblur = () => read(null);
  plot.onkeydown = e => {
    if (e.key === "Escape") return read(null);
    const target = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowDown: index - 1, ArrowUp: index + 1, Home: first, End: last }[e.key];
    if (target == null) return;
    e.preventDefault();
    read(Math.max(first, Math.min(last, target)));
  };
}
