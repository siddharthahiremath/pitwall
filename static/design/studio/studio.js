import { bindSliders, watchMode } from './controls.js';
import { account, localPreview, sprintKey } from './entry.js';
import { showroom } from './showroom.js';
import { attachSound, setSoundView, hushSound, setPref, prefs as audio } from '../../js/sound/index.js';
import { prefs as graphics, setPreset } from '../../js/graphics.js';
import { FixtureRace } from '../../js/fixture-race.js';
import { S, local, ingest, setTrack, select, selectedCar, on } from '../../js/store.js';
import { v3ready } from '../../js/three/boot.js';
import { icon } from './artwork.js';
import { circuit } from './circuit.js';
import { trace } from './schedule.js';
import { setupPages } from './pages.js';

const $ = (s) => document.querySelector(s);
const fixture = async (name) => (await fetch('/fixtures/' + name + '.json')).json();
const [track, state, standings, allTime, schedule] = await Promise.all(
  ['track', 'state', 'standings', 'standings-alltime', 'schedule'].map(fixture),
);
const colors = {
  sid: '#ff4057',
  will: '#efad00',
  nathan: '#13b67b',
  logan: '#2993ff',
  riaan: '#ff7025',
  sshd: '#e94bac',
  ohhorizon: '#a7bd13',
  pyzerest: '#9359fc',
};
const teams = Object.keys(colors);
const button = (action, label, symbol) =>
  `<button data-action="${action}" aria-label="${label}" title="${label}">${icon(symbol || action)}</button>`;
const time = (s) =>
  s == null ? '—' : (s >= 60 ? Math.floor(s / 60) + ':' : '') + (s % 60).toFixed(3).padStart(6, '0');
const pct = (v) => Math.round(v * 100) + '%';
const name = (c) => `${c.owner} <small>#${c.num}</small>`;
const tyre = (c) => `<b title="${c.tyre}" class="tyre ${c.tyre}">${c.tyre[0].toUpperCase()}</b>`;
const dialog = $('dialog');
function sheet(title, html) {
  $('#sheet').innerHTML =
    `<div class="sheetTitle"><h2 id="sheet-title">${title}</h2>${button('close', 'Close')}</div>${html}`;
  if (!dialog.open) dialog.showModal();
}
dialog.onclick = (e) => {
  if (e.target === dialog) dialog.close();
};
let noticeTimer;
function notify(message) {
  clearTimeout(noticeTimer);
  $('#notice').textContent = message;
  $('#notice').hidden = false;
  noticeTimer = setTimeout(() => ($('#notice').hidden = true), 2700);
}
$('nav').innerHTML = Object.entries({
  race: 'Race',
  schedule: 'Schedule',
  standings: 'Standings',
  markets: 'Markets',
  ...(localPreview ? { sprint: 'Sprint' } : {}),
})
  .map(([id, label]) => `<a href="#${id}">${label}</a>`)
  .join('');
S.sample = true;
S.conn = 'fixtures';
setTrack(track);
const divisions = ['F1', 'F2', 'F3', 'Practice'];
const cameras = { tcam: 'T-cam', chase: 'Chase', cockpit: 'Onboard', tv: 'TV', heli: 'Heli', map: 'Map' };
let division,
  sim,
  paused = matchMedia('(prefers-reduced-motion: reduce)').matches,
  camera,
  view,
  requested = 'tcam',
  gap = 'lead',
  rail = 'Timing';
const traces = new Map();
const rows = new Map();
const events = [];
const cars = state.cars.filter((c) => c.num !== 3).map((c) => ({ ...c, color: colors[c.owner] }));
let map, detach;
const cameraPicker = document.createElement('label');
cameraPicker.className = 'cameraPicker';
cameraPicker.innerHTML = `<select aria-label="Camera">${Object.entries(cameras)
  .map(([key, label]) => `<option value="${key}">${label}</option>`)
  .join('')}</select>${icon('down')}`;
cameraPicker.querySelector('select').onchange = (e) => switchCamera(e.target.value);
const session = $('[data-action=division]');
session.setAttribute('aria-expanded', 'false');
const menu = document.createElement('div');
menu.id = menu.className = 'sessions';
menu.hidden = true;
menu.innerHTML = divisions
  .map((d, i) => `<button data-division="${i}">${i === 3 ? d : d + ' Race'}${icon('check')}</button>`)
  .join('');
session.after(menu);
function toggleSession(show) {
  menu.hidden = !show;
  session.setAttribute('aria-expanded', String(show));
  if (show) menu.querySelector('[aria-pressed=true]').focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => {
  if (!menu.hidden && !menu.contains(e.target) && !session.contains(e.target)) toggleSession(false);
});
menu.addEventListener('focusout', (e) => {
  if (e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== session) toggleSession(false);
});
$('.screen').insertAdjacentHTML(
  'beforeend',
  `<button data-cam="map" class="mini" aria-label="Open circuit map">${trace(schedule.revealed)}</button>`,
);
const mini = $('.mini svg');
mini.insertAdjacentHTML('beforeend', '<circle r="19" stroke="white" stroke-width="7"/>');
const marker = mini.querySelector('circle');
const trail = mini.querySelector('path').cloneNode();
trail.setAttribute('pathLength', '100');
trail.setAttribute('stroke-dasharray', '19 81');
mini.insertBefore(trail, marker);
for (const arrow of document.querySelectorAll('[data-follow]')) arrow.innerHTML = icon('arrow');
const lapPath = mini.querySelector('path');
const lapLength = lapPath.getTotalLength();
function pinpoint(c) {
  trail.setAttribute('stroke-dashoffset', 19 - (100 * c.s) / track.length);
  trail.style.stroke = c.color;
  const pt = lapPath.getPointAtLength((lapLength * c.s) / track.length);
  marker.setAttribute('cx', pt.x);
  marker.setAttribute('cy', pt.y);
  marker.setAttribute('fill', c.color);
}
// Use a common pace profile so a car braking for a corner doesn't make
// the estimated gap to the leader spike or exceed the next car's gap.
const split = [0];
function elapsed(c) {
  const i = (c.s / track.length) * sim.v.length,
    k = Math.floor(i);
  return c.laps * split.at(-1) + split[k] + (split[k + 1] - split[k]) * (i - k);
}
function frame(dt) {
  const s = sim.step(dt);
  let ahead;
  const first = elapsed(s.cars[0]);
  for (const c of s.cars) {
    const t = elapsed(c);
    c.int = ahead == null ? null : ahead - t;
    c.lead = ahead == null ? null : first - t;
    ahead = t;
  }
  s.paused = paused;
  return s;
}
function start(index) {
  division = index;
  [...menu.children].forEach((item, i) => item.setAttribute('aria-pressed', String(index === i)));
  // Spread two cars per team around one lap instead of the fixture's tight grid.
  const grid = cars.slice(index * 3).concat(cars.slice(0, index * 3));
  sim = new FixtureRace(track, { ...state, cars: grid }, []);
  if (split.length === 1) {
    for (const speed of sim.v) split.push(split.at(-1) + track.length / sim.v.length / speed);
  }
  traces.clear();
  events.length = 0;
  sim.cars.forEach((c, i) => {
    c.s = track.length * (0.92 - i * 0.053 - 0.009 * Math.sin(2 * i));
    // Start the onboard view just behind the leader, with both cars on the same pace.
    if (i === 1) c.s = sim.cars[0].s - 17;
    c.k = 1 - Math.max(0, i - 1) * 0.00065;
    c.laps = 22;
    traces.set(
      c.id,
      Array.from({ length: 96 }, (_, j) => sim.at(c.s - (96 - j) * 10).v),
    );
  });
  session.innerHTML = `<i class="pulse"></i>${divisions[index]}${index === 3 ? '' : ' Race'} ${icon('down')}`;
  $('#weather').textContent = 'Dry';
  ingest(frame(0));
  select(grid[1].id);
  const sorted = cars.slice().sort((a, b) => a.best - b.best);
  addEvent('Green flag', index === 3 ? 'Practice started' : 'Race started', 1);
  addEvent('Personal best', sorted[1].name + ' · ' + time(sorted[1].best), 20);
  addEvent('Fastest lap', sorted[0].name + ' · ' + time(sorted[0].best), 22);
  paint();
  $('#field').scrollTop = 0;
}
function addEvent(title, text, lap) {
  events.unshift(
    `<article><div><strong>${title}</strong><p>${text}</p></div><small>L${lap}</small></article>`,
  );
  events.length = Math.min(30, events.length);
  $('#events').innerHTML = events.join('');
}
function tabs() {
  $('#railTabs').innerHTML = ['Timing', 'Telemetry', 'Race control']
    .map((t) => `<button data-rail="${t}" aria-pressed="${t === rail}">${t}</button>`)
    .join('');
  $('#timing').hidden = rail !== 'Timing';
  $('#events').hidden = rail !== 'Race control';
  $('#analysis').hidden = rail !== 'Telemetry';
}
tabs();
function field() {
  const toggle = $('.columns button');
  if (toggle.dataset.mode !== gap) {
    toggle.dataset.mode = gap;
    toggle.innerHTML = { lead: 'Gap', int: 'Interval', best: 'Best' }[gap] + icon('swap');
  }
  for (const c of S.latest.cars) {
    let row = rows.get(c.id);
    if (!row) {
      row = document.createElement('button');
      row.className = 'driver';
      row.style.setProperty('--team', c.color);
      row.innerHTML = `<span></span><strong>${name(c)}</strong><span></span>${tyre(c)}`;
      row.onclick = () => select(c.id);
      $('#field').append(row);
      rows.set(c.id, row);
    }
    if (row.style.order !== String(c.pos)) {
      row.style.order = c.pos;
      row.firstChild.textContent = c.pos;
    }
    const timing = gap === 'best' ? time(c.best) : c.pos === 1 ? 'Leader' : '+' + c[gap].toFixed(3);
    if (row.children[2].textContent !== timing) row.children[2].textContent = timing;
    const pressed = String(S.selected === c.id);
    if (row.getAttribute('aria-pressed') !== pressed) row.setAttribute('aria-pressed', pressed);
  }
}
function dock() {
  $('.screen').classList.toggle('paused', paused);
  if (!$('.cameras')) {
    $('.dock').innerHTML =
      '<div>' +
      button('pause', 'Pause') +
      button('sound', 'Enable sound', 'muted') +
      '</div>' +
      '<div class="cameras">' +
      Object.entries(cameras)
        .map(([id, label]) => `<button data-cam="${id}">${label}</button>`)
        .join('') +
      '</div><div>' +
      button('settings', 'Playback settings') +
      button('expand', 'Full screen') +
      '</div>';
  }
  if (!cameraPicker.isConnected) $('.cameras').after(cameraPicker);
  cameraPicker.querySelector('select').value = camera || requested;
  function control(action, symbol, label) {
    const el = $('.dock [data-action="' + action + '"]');
    if (el.dataset.symbol === symbol) return;
    el.innerHTML = icon(symbol);
    el.dataset.symbol = symbol;
    el.title = label;
    el.setAttribute('aria-label', label);
  }
  control('pause', paused ? 'play' : 'pause', paused ? 'Resume' : 'Pause');
  control('sound', detach ? 'sound' : 'muted', detach ? 'Mute sound' : 'Enable sound');
  const shrink =
    document.body.classList.contains('focus') &&
    (document.fullscreenElement ||
      !document.fullscreenEnabled ||
      document.body.classList.contains('window-only'));
  control('expand', shrink ? 'shrink' : 'expand', shrink ? 'Exit full screen' : 'Full screen');
  for (const el of document.querySelectorAll('.cameras button'))
    el.setAttribute('aria-pressed', String(el.dataset.cam === camera));
  if (detach) hushSound(paused || $('#race').hidden);
  $('.maptools').innerHTML =
    camera === 'map'
      ? '<div>' +
        button('plus', 'Zoom in') +
        button('minus', 'Zoom out') +
        '</div>' +
        button('center', 'Reset view')
      : '';
}
async function switchCamera(id) {
  requested = id;
  if (id !== 'map' && !view) {
    $('.dock').setAttribute('aria-busy', 'true');
    $('.screen').classList.add('loading');
    view = await v3ready();
    setSoundView(view);
    $('.dock').removeAttribute('aria-busy');
    if (requested !== id || $('#race').hidden) {
      $('.screen').classList.remove('loading');
      return;
    }
  }
  $('.screen').classList.remove('loading');
  try {
    if (id !== 'map' && !view) throw Error('No WebGL');
    if (!camera || (camera === 'map') !== (id === 'map')) view?.set3d(id !== 'map');
    if (id !== 'map') view.setCam(id);
  } catch (error) {
    console.warn(error);
    view?.set3d(false);
    id = 'map';
    notify('3D unavailable. Check WebGL and your connection.');
  }
  camera = id;
  $('.screen').classList.toggle('broadcast', id !== 'map');
  $('#map').hidden = id !== 'map';
  if (id === 'map') {
    map ??= circuit($('#map'), track, cars, (id) => select(id));
    map.draw(S.latest.cars, S.selected);
  }
  if (camera !== 'map') pinpoint(selectedCar());
  dock();
}
function compare(c) {
  const root = $('#analysis'),
    field = S.latest.cars;
  const rival = field[c.pos === 1 ? 1 : c.pos - 2];
  if (root.dataset.car !== String(c.id)) {
    root.dataset.car = c.id;
    root.style.setProperty('--team', c.color);
    root.innerHTML = `<div class="workHead"><h2 class="team">${name(c)}</h2>
    <div class="arrows"><button data-move="-1" aria-label="Previous driver">${icon('arrow')}</button><button data-move="1" aria-label="Next driver">${icon('arrow')}</button></div></div>
    <div class="velocity"><b></b> km/h</div>
    <svg viewBox="0 0 190 55" preserveAspectRatio="none" role="img" aria-label="Speed history"><path fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
    <div class="comparison"></div>
    <button class="option" data-action="driver">Driver details ${icon('arrow')}</button>`;
  }
  root.querySelector('.velocity b').textContent = Math.round(c.v * 3.6);
  root.querySelector('.velocity+svg path').setAttribute('d', $('.speed path:last-child').getAttribute('d'));
  const metrics = [
    ['Position', 'P' + c.pos, 'P' + rival.pos],
    ['Speed', Math.round(c.v * 3.6), Math.round(rival.v * 3.6)],
    ['Last lap', time(c.last), time(rival.last)],
    ['Best lap', time(c.best), time(rival.best)],
    ['Tyre', c.tyre, rival.tyre],
    ['Wear', pct(c.wear), pct(rival.wear)],
    ['Battery', pct(c.bat), pct(rival.bat)],
    ['Stops', c.stops, rival.stops],
  ];
  const table = root.querySelector('.comparison');
  if (table.dataset.rival !== String(rival.id)) {
    table.dataset.rival = rival.id;
    table.innerHTML =
      `<div><small>Compare</small><b>${c.name}</b><b>${rival.name}</b></div>` +
      metrics.map(([k]) => `<div><small>${k}</small><span></span><span></span></div>`).join('');
  }
  metrics.forEach((row, i) => {
    for (const j of [1, 2]) {
      const cell = table.children[i + 1].children[j];
      if (cell.textContent !== String(row[j])) cell.textContent = row[j];
    }
  });
}

function telemetry() {
  const c = selectedCar();
  if (!c) return;
  if (camera && camera !== 'map') pinpoint(c);
  const panel = $('#telemetry');
  if (panel.dataset.id !== String(c.id)) {
    panel.dataset.id = c.id;
    panel.style.setProperty('--team', c.color);
    panel.innerHTML = `
      <button class="identity" data-action="driver" aria-label="Driver details">
        <div><label>Following</label><h2>${name(c)}${icon('down')}</h2></div>
      </button>
      <div class="speed"><div><label>Speed</label><strong><b></b> <small>km/h</small></strong></div>
        <svg viewBox="0 0 190 55" preserveAspectRatio="none" aria-label="Recent speed">
          <defs><linearGradient id="fade" x2="0" y2="1"><stop stop-color="currentColor" stop-opacity=".22"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs>
          <path fill="url(#fade)"/><path fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
        </svg>
      </div>
      <div class="inputs"><label>Throttle <span></span></label><meter min="0" max="1"></meter>
        <label>Brake <span></span></label><meter min="0" max="1"></meter></div>
      <div class="battery"><label>Battery</label><strong><b></b></strong></div>
      <div class="best"><label>Best lap</label><strong>${time(c.best)}</strong></div>`;
  }
  const speed = Math.round(c.v * 3.6);
  $('.speed b').textContent = speed;
  if (document.body.classList.contains('focus')) {
    const hud = $('.onAir');
    if (hud.dataset.car !== String(c.id)) {
      hud.dataset.car = c.id;
      hud.style.setProperty('--team', c.color);
      $('.pilot span').innerHTML = name(c);
    }
    $('.pilot strong').textContent = 'P' + c.pos;
    $('.gauge strong').textContent = speed;
    $('.needle').style.strokeDashoffset = 100 - Math.min(100, speed / 3.6);
  }
  const line = traces
    .get(c.id)
    .map((v, i) => [i * 2, Math.round(54 - v * 0.56)])
    .join('L');
  $('.speed path').setAttribute('d', 'M' + line + 'V55H0Z');
  $('.speed path:last-child').setAttribute('d', 'M' + line);
  if (rail === 'Telemetry') compare(c);
  $('.battery b').textContent = c.bat == null ? '—' : pct(c.bat);
  panel.querySelectorAll('meter').forEach((m, i) => {
    m.value = i ? c.brk : c.thr;
    m.previousElementSibling.firstElementChild.textContent = pct(m.value);
  });
}
function paintLap() {
  const lap = division === 3 ? 'Practice' : `Lap ${S.latest.race.lap} / 50`;
  if ($('#lap').textContent !== lap) $('#lap').textContent = lap;
  const caption = division === 3 ? 'Practice' : `${divisions[division]} · Lap ${S.latest.race.lap}`;
  if ($('#ticker').textContent !== caption) $('#ticker').textContent = caption;
}
function paint() {
  paintLap();
  if (camera === 'map') map.draw(S.latest.cars, S.selected);
  field();
  telemetry();
}
on('select', () => {
  field();
  telemetry();
  if (paused && camera === 'map') map.draw(S.latest.cars, S.selected);
  const row = rows.get(S.selected),
    fieldEl = $('#field');
  if (fieldEl.scrollHeight > fieldEl.clientHeight) {
    const top = row.getBoundingClientRect().top - fieldEl.getBoundingClientRect().top;
    if (top < 0 || top + row.offsetHeight > fieldEl.clientHeight)
      fieldEl.scrollTop += top - fieldEl.clientHeight / 2;
  }
});
start(0);
dock();
let previous = performance.now(),
  lastStats = 0,
  lastPage = 0;
function tick(now) {
  requestAnimationFrame(tick);
  const offscreen = $('#race').hidden;
  if (offscreen && now - previous < 100) return;
  if (!offscreen && camera !== 'map' && now - previous < 32) return;
  const dt = Math.min(0.18, (now - previous) / 1000);
  previous = now;
  if (document.hidden || paused || dt < 0.001) return;
  const next = frame(dt);
  if (next.cars[0].laps >= 50) {
    start(division);
    return;
  }
  const stats = now - lastStats >= 125;
  if (stats) {
    for (const c of next.cars) {
      const line = traces.get(c.id);
      line.shift();
      line.push(c.v);
    }
    lastStats = now;
  }

  if (next.race.lap !== S.latest.race.lap)
    addEvent('New lap', next.cars[0].name + ' leads the field', next.race.lap);
  ingest(next);
  if (offscreen) {
    if (now - lastPage > 4000) {
      lastPage = now;
      paintLap();
      pages.update();
    }
    return;
  }
  if (camera === 'map') map.draw(next.cars, S.selected);
  if (stats) {
    telemetry();
    field();
    paintLap();
  }
}
const signup = await account(sheet, notify);
if (localPreview) {
  document.body.classList.add('local-studio');
  $('.copy h1').innerHTML = 'Can your bot<br>win the race<span>?</span>';
  $('.copy p').textContent =
    'Every car is driven by someone’s Python code. Start with a working bot and tune it to beat the blue car. No signup needed.';
  $('#join').firstChild.textContent = 'Race your own bot ';
  if (S.auth.user && (!location.hash || location.hash === '#sprint')) {
    const key = sprintKey(S.auth.user);
    if (!local.get(key)) {
      try {
        const { restoreDriver } = await import('./sprint.js');
        await restoreDriver(S.auth.user);
      } catch {
        notify('Local driver unavailable. Open Sprint to retry.');
      }
    }
    if (!location.hash && local.get(key)) history.replaceState(null, '', '#sprint');
  }
}
requestAnimationFrame(tick);
const watch = watchMode($('.screen'), () => {
  dock();
  if (!$('#race').hidden) telemetry();
});
const pages = setupPages({ fixture, standings, allTime, schedule, colors, teams, sheet, notify, time });
let showroomReady = false;
$('#guide').onclick = () =>
  sheet(
    'How it works',
    `
  <div class="guide">${
    localPreview
      ? `
  <h3>Race a Python bot</h3><p>Your red car starts 44 metres behind the blue car. Try a different setup or passing distance and race again. Each sprint replays a run from the Python simulator.</p>
  <h3>Keep your driver</h3><p>Save your bot to a local account to run it on the local track. Return to Sprint to check its laps. The other Studio races use sample data.</p>
  <a class="primary" href="#sprint">Race your own bot</a>`
      : `<h3>01 &nbsp; Build your bot</h3>
  <p>One Python function controls both cars. Use the built-in driver for speed and braking, or take over the controls yourself.</p>
  <pre>API = 3

def drive(state):
    return {"line": 1.0}</pre>
  <h3>02 &nbsp; Watch a race</h3><p>Select a driver in Timing, switch cameras or open the circuit map. Follow lap times and tyre wear to see how a strategy plays out.</p>
  <h3>03 &nbsp; Try a setup</h3><p>This preview simulates races. The garage saves your script and setup in this browser without deploying them.</p>
  <button class="primary" data-action="garage">Open garage</button>`
  }</div>`,
  );

function route() {
  const link = [...document.querySelectorAll('nav a')].find((a) => a.hash === location.hash) || $('nav a');
  const home = !S.auth.user && !location.hash;
  const race = !home && link.hash === '#race';
  document.querySelectorAll('nav a').forEach((a) => {
    if (!home && a === link) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  document.body.dataset.route = home ? 'home' : link.hash.slice(1);
  $('#home').hidden = !home;
  if (home && !showroomReady) {
    showroomReady = true;
    showroom().catch(() => {
      showroomReady = false;
      notify('Car view could not load. Refresh to try again.');
    });
  }
  watch.set(race);
  toggleSession(false);
  dialog.close();
  $('#race').hidden = !race;
  if (detach) hushSound(!race || paused);
  $('#page').hidden = race || home;
  document.title = 'Pitwall — ' + link.textContent;
  if (race && !camera) switchCamera(requested);
  else if (camera && camera !== 'map') view?.set3d(race);
  $('#page > .sprint')?.remove();
  if (home) document.title = 'Pitwall — Race your code';
  else if (race) paint();
  else if (link.hash === '#sprint') {
    const root = document.createElement('div');
    root.className = 'sprint';
    $('#page').replaceChildren(root);
    import('./sprint.js')
      .then(({ sprint }) => sprint(root, track, signup, notify))
      .catch(() => {
        root.textContent = 'Sprint could not load. Refresh to try again.';
      });
  } else {
    pages.show(link.hash.slice(1));
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
      $('#page').animate(
        [
          { opacity: 0.5, transform: 'translateY(5px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 150, easing: 'ease-out' },
      );
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
route();
document.addEventListener('keydown', (e) => {
  if (dialog.open || $('#race').hidden || e.altKey || e.ctrlKey || e.metaKey || e.target.tagName === 'SELECT')
    return;
  if (!menu.hidden) {
    if (e.key === 'Escape') {
      toggleSession(false);
      session.focus({ preventScroll: true });
    }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const i = [...menu.children].indexOf(document.activeElement);
      menu.children[(i + (e.key === 'ArrowDown' ? 1 : -1) + divisions.length) % divisions.length].focus();
    }
    return;
  }
  watch.wake();
  if (e.key === 'Escape' && watch.active()) watch.exit();
  if (e.key === ' ' && e.target === document.body) {
    e.preventDefault();
    $('.dock [data-action=pause]').click();
  }
  if (e.key === 'f' && !e.repeat) watch.toggle();
  if (e.key === 'm') $('.dock [data-action=sound]').click();
  if (/^[1-6]$/.test(e.key)) switchCamera(Object.keys(cameras)[Number(e.key) - 1]);
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (d.quality) {
    setPreset(d.quality);
    dialog.close();
    notify(b.textContent.trim() + ' graphics selected');
    return;
  }
  if (d.cam) return switchCamera(d.cam);
  if (d.follow || d.move) {
    const field = S.latest.cars;
    select(field[(selectedCar().pos - 1 + Number(d.follow || d.move) + field.length) % field.length].id);
    if (d.move) $('[data-move="' + d.move + '"]').focus({ preventScroll: true });
    return;
  }
  if (d.rail) {
    rail = d.rail;
    tabs();
    telemetry();
    $('[data-rail="' + rail + '"]').focus({ preventScroll: true });
    return;
  }
  if (d.division) {
    toggleSession(false);
    session.focus({ preventScroll: true });
    if (Number(d.division) !== division) start(Number(d.division));
    return;
  }
  switch (d.action) {
    case 'close':
      return dialog.close();
    case 'plus':
      return map.magnify(1.32);
    case 'minus':
      return map.magnify(1 / 1.32);
    case 'center':
      return map.magnify(0);
    case 'leave':
      return watch.exit();
    case 'expand':
      return watch.toggle();
    case 'sound':
      if (detach) {
        detach();
        detach = null;
      } else {
        detach = attachSound(view, $('.screen'), async () => ({}));
        setPref('on', true);
      }
      dock();
      break;
    case 'settings':
      sheet(
        'Playback',
        `<h3>Graphics quality</h3>
        ${Object.entries({
          potato: 'Minimum',
          low: 'Performance',
          medium: 'Balanced',
          high: 'High',
          ultra: 'Ultra',
        })
          .map(
            ([key, label]) =>
              `<button class="option" data-quality="${key}">${label}${graphics.preset === key ? icon('check') : ''}</button>`,
          )
          .join('')}
        <h3>Audio</h3>
        ${Object.entries({ master: 'Volume', engines: 'Engines', fx: 'Effects', music: 'Music' })
          .map(
            ([k, label]) =>
              `<label class="slider">${label}<input type="range" min="0" max="100" data-volume="${k}" value="${Math.round(audio[k] * 100)}"><b aria-hidden="true">${Math.round(audio[k] * 100)}</b></label>`,
          )
          .join('')}
        <p>Use the speaker control to turn race audio on or off.</p>`,
      );
      bindSliders(dialog, (input, value) => setPref(input.dataset.volume, value / 100));
      break;
    case 'pause':
      paused = !paused;
      ingest(frame(0));
      dock();
      break;
    case 'gap':
      gap = { lead: 'int', int: 'best', best: 'lead' }[gap];
      field();
      break;
    case 'division':
      toggleSession(menu.hidden);
      break;
    case 'driver': {
      const c = selectedCar();
      sheet(
        c.name,
        `<div class="facts"><label>Position<b>P${c.pos}</b></label><label>Last lap<b>${time(c.last)}</b></label><label>Best lap<b>${time(c.best)}</b></label><label>Tyres<b>${c.tyre}</b></label><label>Wear<b>${pct(c.wear)}</b></label><label>Pit stops<b>${c.stops}</b></label></div>`,
      );
      break;
    }
    default:
      pages.handle(b);
  }
});
