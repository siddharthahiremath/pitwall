import { icon } from './artwork.js';
import { S } from '../../js/store.js';

// The outlines are sampled from trackgen using fixed demo seeds 3012 + slot.
// Turn counts use the same curvature peaks as race.director. Classic is the live fixture.
const tracks = await (await fetch(new URL('./tracks.json', import.meta.url))).json();
const localTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Los_Angeles',
  hour: '2-digit',
  minute: '2-digit',
});
const clock = (seconds) => localTime.format(new Date(seconds * 1000));
const pad = (x) => String(x).padStart(2, '0');

function outline(points) {
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1]);
  const mx = (Math.min(...xs) + Math.max(...xs)) / 2,
    my = (Math.min(...ys) + Math.max(...ys)) / 2;
  const scale = Math.min(196 / (Math.max(...xs) - mx), 107 / (Math.max(...ys) - my));
  return (
    'M' +
    points
      .map(([x, y]) => [(220 + (x - mx) * scale).toFixed(1), (130 - (y - my) * scale).toFixed(1)])
      .join('L') +
    'Z'
  );
}
export function trace(id, big = false) {
  const venue = tracks[id];
  const d = (venue.path ??= outline(venue.outline));
  return `<svg class="trace" viewBox="0 0 440 260" aria-hidden="true">
    ${big ? `<path class="roadbed" d="${d}"/>` : ''}
    <path class="line" d="${d}"/>
    ${big ? `<path class="middle" pathLength="100" d="${d}"/><path class="closing" pathLength="100" d="${d}"/>` : ''}
    ${big ? `<path class="run" pathLength="100" d="${d}"/><path class="finish" pathLength="100" d="${d}"/>` : ''}
  </svg>`;
}

export function timetable(schedule, fixture, team) {
  const races = schedule.races.map((r, i) => ({ ...r, ...tracks[r.race_id], i }));
  const current = races.findIndex((r) => r.race_id === schedule.revealed);
  const winners = new Map();
  const results = new Map();
  const get = (id) => {
    if (!results.has(id)) results.set(id, fixture('results/' + id));
    return results.get(id);
  };
  for (const r of races.slice(0, current))
    get(r.race_id)
      .then(({ results }) => {
        winners.set(r.i, results.rows[0]);
        const el = document.querySelector('[data-win="' + r.i + '"]');
        if (el) el.textContent = results.rows[0].car + ' won';
      })
      .catch(() => results.delete(r.race_id));
  let filter = 'All races',
    index = current;
  const page = document.querySelector('#page');
  const visible = () =>
    races.filter((r) => filter === 'All races' || (filter === 'Upcoming' ? r.i > current : r.i < current));
  const where = (i) =>
    i === current ? 'On track' : i < current ? 'Finished' : i === current + 1 ? 'Up next' : 'Scheduled';
  function show(next = filter) {
    filter = next;
    const list = visible();
    if (!list.some((r) => r.i === index)) index = list[0].i;
    page.innerHTML = `<div class="pageTitle"><h1>Schedule</h1><span>Dec 1 · PST</span></div>
      <div class="switch">${['All races', 'Upcoming', 'Results'].map((f) => `<button data-filter="${f}" aria-pressed="${filter === f}">${f}</button>`).join('')}</div>
      <div class="calendar"><div class="lineup">${list
        .map(
          (r) => `
        <button class="slot" data-slot="${r.i}" aria-pressed="${r.i === index}">
          <time>${clock(r.quali_at)}</time>${trace(r.race_id)}
          <div><strong>${r.name}</strong><small>Round ${pad(r.i + 1)} · ${r.type === 'classic' ? 'original' : r.type}</small></div>
          <div class="slotState">${r.i === current ? '<i class="pulse"></i>' : ''}${where(r.i)}
            <small data-win="${r.i}">${winners.has(r.i) ? winners.get(r.i).car + ' won' : r.length_km.toFixed(2) + ' km'}</small>
          </div>
        </button>`,
        )
        .join('')}</div>
        <section class="preview" aria-label="Circuit preview"></section></div>`;
    selectSlot(index);
  }
  function selectSlot(i) {
    index = i;
    const r = races[i],
      live = i === current,
      past = i < current;
    page
      .querySelectorAll('[data-slot]')
      .forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.slot === i)));
    const target = page.querySelector('.preview');
    target.innerHTML = `<div class="trackTitle"><div><h2>${r.name}</h2><small>Round ${pad(i + 1)} / ${pad(races.length)} · ${where(i)}</small></div>
      <div class="arrows"><button data-step="-1" aria-label="Previous circuit">${icon('arrow')}</button><button data-step="1" aria-label="Next circuit">${icon('arrow')}</button></div>
      </div><div class="trackArt">${trace(r.race_id, true)}</div>
      <div class="distance"><span><b>${r.length_km.toFixed(2)}</b> km</span><span><b>${r.turns}</b> turns</span><span><b>50</b> laps</span></div>
      <div class="splitDetails"></div><div class="raceLinks">
      ${
        live
          ? `<a class="primary" href="#race">Watch race ${icon('arrow')}</a>`
          : past
            ? `<button class="primary" data-results="${r.race_id}">Full results ${icon('arrow')}</button>`
            : `<button class="primary" data-garage="Car setup">Car setup ${icon('arrow')}</button>`
      }${live || i === current + 1 ? `<a href="#markets" data-odds="${live ? 'Current race' : 'Next race'}">View odds ${icon('arrow')}</a>` : ''}</div>`;
    const detail = target.querySelector('.splitDetails');
    if (live) update();
    else if (past)
      get(r.race_id)
        .then(({ results }) => {
          detail.innerHTML = results.rows
            .slice(0, 3)
            .map((c) => `<div>P${c.pos} ${team(c.car)}<b>${c.points} pts</b></div>`)
            .join('');
        })
        .catch(() => (detail.textContent = 'Results unavailable'));
    else
      detail.innerHTML = [
        ['Track reveal', r.reveal_at],
        ['Qualifying', r.quali_at],
        ['Lights out', r.quali_at + 960],
      ]
        .map(([title, t]) => `<div>${title}<b>${clock(t)} PST</b></div>`)
        .join('');
  }
  function update() {
    const detail = page.querySelector('.splitDetails');
    if (index !== current || !detail) return;
    detail.innerHTML = S.latest.cars
      .slice(0, 3)
      .map(
        (c) =>
          `<div>P${c.pos} ${team(c.name)}<b>${c.pos === 1 ? 'Lap ' + S.latest.race.lap : '+' + c.lead.toFixed(3)}</b></div>`,
      )
      .join('');
  }
  function handle(d) {
    if (d.filter) show(d.filter);
    if (d.slot) {
      selectSlot(+d.slot);
      if (matchMedia('(max-width:790px)').matches)
        page.querySelector('.preview').scrollIntoView({ block: 'nearest' });
    }
    if (d.step) {
      const list = visible();
      selectSlot(list[(list.findIndex((r) => r.i === index) + Number(d.step) + list.length) % list.length].i);
      page.querySelector('[data-step="' + d.step + '"]').focus({ preventScroll: true });
    }
  }
  return {
    show,
    handle,
    update,
    get,
    venue: (id) => tracks[id].name,
    upcoming() {
      index = current + 1;
      filter = 'Upcoming';
    },
  };
}
