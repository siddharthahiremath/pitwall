import { loadModels, predict } from '../../js/winprob.js';
import { S } from '../../js/store.js';

const models = await loadModels();
const percent = (p) => (100 * p).toFixed(1) + '%';

export function prices(teams, colors) {
  let windowSize = 0,
    history = [],
    highlighted,
    session,
    length = 0;
  function point(snap, lap) {
    const chances = predict(models, 'race', snap, S.track.length);
    const p = Object.fromEntries(teams.map((t) => [t, 0]));
    for (const c of snap.cars) p[c.owner] += chances[c.name] || 0;
    return { lap, p };
  }
  function sample() {
    const snap = S.latest;
    const leader = snap.cars[0];
    const lap = leader.laps + leader.s / S.track.length;
    // The demo starts mid-race. Build its earlier snapshots from a compact
    // starting grid and staggered stops, then append actual simulation points.
    if (session !== leader.id || lap < length) {
      session = leader.id;
      history = [];
      for (let step = 0; step < 88; step++) {
        const progress = step / 88,
          at = lap * progress;
        const cars = snap.cars.map((c, i) => {
          const gap = lap - c.laps - c.s / S.track.length;
          const stop = 12 + (i % 5);
          const drift = 0.04 * Math.sin(at * 0.67 + i) * Math.sin(progress * Math.PI);
          const pos =
            at - gap * progress - 0.003 * i * (1 - progress) + drift - (at >= stop && at < 17 ? 0.24 : 0);
          return {
            ...c,
            laps: Math.floor(pos),
            s: (pos - Math.floor(pos)) * S.track.length,
            stops: at < stop ? 0 : 1,
            age: Math.floor(at < stop ? at : at - stop),
          };
        });
        history.push(point({ ...snap, cars }, at));
      }
    }
    length = lap;
    const last = history.at(-1);
    if (last && history.length > 88 && lap - history.at(-2).lap < 0.12) history.pop();
    history.push(point(snap, lap));
  }
  function quote(t) {
    return +(1 / Math.max(0.001, history.at(-1).p[t])).toFixed(2);
  }
  function path(t, series, y) {
    const start = series[0].lap,
      span = series.at(-1).lap - start || 1;
    return 'M' + series.map((s) => [((100 * (s.lap - start)) / span).toFixed(2), y(s.p[t])]).join('L');
  }
  function render(root) {
    const ordered = teams.slice().sort((a, b) => history.at(-1).p[b] - history.at(-1).p[a]);
    const top = ordered.slice(0, 4);
    const end = history.at(-1);
    const series = windowSize ? history.filter((s) => s.lap >= end.lap - windowSize) : history;
    const start = series[0].lap,
      span = end.lap - start || 1;
    const all = series.flatMap((s) => Object.values(s.p));
    const low = Math.max(0, Math.floor(Math.min(...all) * 20) / 20);
    const high = Math.min(1, Math.ceil((Math.max(...all) + 0.01) * 20) / 20);
    const y = (p) => ((100 * (high - p)) / (high - low)).toFixed(2);
    const axes = [0, 0.25, 0.5, 0.75, 1];
    const steps = Math.round((high - low) * 20);
    const labels = Array.from({ length: steps + 1 }, (_, i) => low + i * 0.05).filter(
      (_, i) => i % Math.ceil(steps / 6) === 0,
    );
    if (!top.includes(highlighted)) highlighted = null;
    root.innerHTML = `<div class="chartTop"><h2>Win probability</h2><small class="readout"></small></div>
      <div class="legend">${top.map((t) => `<button data-line="${t}" style="--team:${colors[t]}" aria-pressed="false"><i></i>${t} <b></b></button>`).join('')}</div>
      <div class="plot" tabindex="0" role="slider" aria-label="Inspect win probabilities by lap" aria-valuemin="0" aria-valuemax="${series.length - 1}">
        ${labels.map((v) => `<span class="axisY" style="top:${y(v)}%">${Math.round(v * 100)}%</span>`).join('')}
        ${axes.map((v) => `<small class="axisX" style="left:${100 * v}%">${1 + Math.floor(start + span * v)}</small>`).join('')}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          ${ordered
            .slice()
            .reverse()
            .map((t) => `<path data-path="${t}" stroke="${colors[t]}" d="${path(t, series, y)}"/>`)
            .join('')}
        </svg>
        <div class="cursor">${top.map((t) => `<i style="background:${colors[t]}"></i>`).join('')}</div>
      </div>
      <div class="range" role="group" aria-label="Chart history">${[0, 10, 5].map((n) => `<button data-range="${n}" aria-pressed="${windowSize === n}">${n ? 'Last ' + n + ' laps' : 'Full race'}</button>`).join('')}</div>`;
    for (const b of root.querySelectorAll('[data-range]'))
      b.onclick = () => {
        windowSize = Number(b.dataset.range);
        render(root);
        root.querySelector('[aria-pressed=true][data-range]').focus({ preventScroll: true });
      };
    const plot = root.querySelector('.plot'),
      cursor = root.querySelector('.cursor');
    const buttons = [...root.querySelectorAll('[data-line]')];
    let index;
    function inspect(i) {
      index = Math.max(0, Math.min(i, series.length - 1));
      const s = series[index];
      cursor.style.left = (100 * (s.lap - start)) / span + '%';
      buttons.forEach((b, j) => {
        b.lastElementChild.textContent = percent(s.p[top[j]]);
        cursor.children[j].style.top = y(s.p[top[j]]) + '%';
      });
      root.querySelector('.readout').textContent = 'Lap ' + (1 + Math.floor(s.lap)) + ' / 50';
      plot.setAttribute('aria-valuenow', index);
      plot.setAttribute(
        'aria-valuetext',
        'Lap ' + (1 + Math.floor(s.lap)) + ', ' + top.map((t) => t + ' ' + percent(s.p[t])).join(', '),
      );
    }
    plot.onpointermove = plot.onpointerdown = (e) => {
      const box = plot.getBoundingClientRect(),
        lap = start + ((e.clientX - box.left) / box.width) * span;
      inspect(series.reduce((a, s, i) => (Math.abs(s.lap - lap) < Math.abs(series[a].lap - lap) ? i : a), 0));
    };
    plot.onpointerleave = () => inspect(series.length - 1);
    plot.onkeydown = (e) => {
      const move = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: series.length - 1 }[e.key];
      if (move != null) {
        e.preventDefault();
        inspect(move);
      }
    };
    function focus(team) {
      for (const p of root.querySelectorAll('[data-path]')) {
        p.style.opacity = team ? (team === p.dataset.path ? 1 : 0.1) : top.includes(p.dataset.path) ? 1 : 0;
      }
      buttons.forEach((b, j) => (cursor.children[j].style.opacity = team && team !== b.dataset.line ? 0 : 1));
      for (const b of buttons) b.setAttribute('aria-pressed', String(highlighted === b.dataset.line));
    }
    for (const b of buttons) {
      b.onclick = () => {
        highlighted = highlighted === b.dataset.line ? null : b.dataset.line;
        focus(highlighted);
      };
      b.onmouseenter = () => focus(b.dataset.line);
      b.onmouseleave = () => focus(highlighted);
    }
    for (const b of document.querySelectorAll('[data-pick]')) {
      const t = b.dataset.pick;
      b.onmouseenter = () => focus(t);
      b.onmouseleave = () => focus(highlighted);
      b.querySelector('b').textContent = quote(t) + '×';
      b.querySelector('small').textContent = percent(end.p[t]);
      const points = series.map((s) => s.p[t]);
      const min = Math.min(...points),
        max = Math.max(...points);
      b.querySelector('path').setAttribute(
        'd',
        path(t, series, (p) => 85 - (70 * (p - min)) / (max - min || 1)),
      );
      b.style.order = ordered.indexOf(t);
    }
    inspect(series.length - 1);
    focus(highlighted);
  }
  return { render, sample, quote };
}
