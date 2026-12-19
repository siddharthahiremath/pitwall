import { local, S } from '../../js/store.js';
import { api } from '../../js/net.js';
import { lap } from '../../js/fmt.js';
import { starterCode } from '../../js/ui/starter.js';
import { sprintKey, localPreview } from './entry.js';
import { icon } from './artwork.js';
import { sprintView } from './sprint-view.js';

const setups = {
  grip: ['Grip', 'More grip in corners, less speed on the straight.'],
  balanced: ['Balanced', 'A mix of corner grip and straight-line speed.'],
  speed: ['Speed', 'Less drag helps you catch the blue car on the straight.'],
};
const passes = {
  early: ['Early', 'Pull out 44 m behind the rival to give yourself space.'],
  normal: ['Standard', 'Move out to pass when the rival is 32 m ahead.'],
  late: ['Late', 'Stay behind the rival until 22 m to reduce drag.'],
};
const python = (id) => starterCode(...id.split('-'));
const seconds = (t) => Math.abs(t).toFixed(3) + ' s';

function keepDriver(owner, id, history) {
  local.set(sprintKey(owner), JSON.stringify(history));
  const garage = 'studio-' + owner + '-garage';
  if (local.get(garage)) return;
  const [downforce, drag] = { grip: [7, 3], balanced: [5, 5], speed: [3, 7] }[id.split('-')[0]];
  local.set(garage, JSON.stringify({ script: python(id), downforce, drag, battery: 5, tyres: 5, weight: 5 }));
}

// A fresh browser has no sprint history. Only recognise exact Pitwall starters.
export async function restoreDriver(user) {
  const { code } = await api('/api/my/bot');
  if (!code) return;
  for (const setup of Object.keys(setups)) {
    for (const pass of Object.keys(passes)) {
      const id = setup + '-' + pass;
      if (python(id) === code) {
        keepDriver(user, id, [id]);
        return;
      }
    }
  }
}

// Send only a built-in starter and only to the same localhost account server.
// A pre-existing race entry or garage draft must never be overwritten by signup.
async function enter(id) {
  if (!localPreview || S.api) throw Error('Sprint entries are available on localhost only.');
  const code = python(id);
  const result = await api('/api/my/bot', { code, create_only: true });
  if (!result.ok) throw Error('The local race server did not confirm entry.');
}

export async function sprint(root, track, signup, notify) {
  root.innerHTML = '<p role="status">Loading your first sprint…</p>';
  let runs;
  try {
    const response = await fetch(new URL('./sprint.json', import.meta.url));
    if (!response.ok) throw Error('Sprint runs unavailable');
    runs = await response.json();
  } catch {
    root.innerHTML =
      '<p>Couldn’t load the sprint. Check your connection and try again.</p><button class="primary">Try again</button>';
    root.querySelector('button').onclick = () => sprint(root, track, signup, notify);
    return;
  }
  if (!root.isConnected) return;
  const user = S.auth.user;
  let history = [];
  try {
    history = JSON.parse(local.get(sprintKey(user)) || '[]')
      .filter((id) => typeof id === 'string' && Object.hasOwn(runs, id))
      .slice(-50);
  } catch {
    /* Ignore unreadable local history. */
  }
  let current = history.at(-1) || 'balanced-normal';
  const $ = (selector) => root.querySelector(selector);
  const choices = (name, label, options) => `
    <fieldset aria-describedby="${name}-hint"><legend>${label}</legend>
      <div>${Object.entries(options)
        .map(
          ([value, [text]]) =>
            `<label><input type="radio" name="${name}" value="${value}"><span>${text}</span></label>`,
        )
        .join('')}</div>
      <p id="${name}-hint"></p>
    </fieldset>`;
  root.innerHTML = `
    <div data-local hidden>
      <b>Your local driver</b><span></span>
      <a href="/" target="_blank" rel="noopener">Watch local race ${icon('arrow')}</a>
    </div>
    <div class="sprint-head"><h1>Beat the blue car<span>.</span></h1>
      <span>Classic Circuit · 600 m sprint</span></div>
    <div class="sprint-grid">
      <section aria-label="Sprint replay">
        <canvas aria-label="Overhead race replay. Your bot drives the red car." role="img"></canvas>
        <div class="sprint-live">
          <button data-play></button>
          <span data-distance></span><span data-speed></span><b data-clock></b>
        </div>
        <div class="sprint-result" role="status"><h2></h2><p></p></div>
      </section>
      <section aria-label="Tune your bot">
        <h2>${user ? 'Your sprint bot' : 'Your guest bot'}</h2>
        <form>
          ${choices('setup', 'Car setup', setups)}
          ${choices('pass', 'When to pass', passes)}
          <button class="primary" data-run></button>
          <p data-error role="alert" hidden></p>
          <button type="button" data-save hidden></button>
          <p data-message role="status"></p>
        </form>
        <details><summary>See the Python</summary>
          <p>Each combination replays a run of this Python bot in Pitwall’s simulator.</p>
          <pre></pre>
        </details>
      </section>
    </div>`;
  const form = $('form'),
    save = $('[data-save]'),
    message = $('[data-message]');
  const draw = sprintView($('canvas'), track);
  const play = $('[data-play]');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let elapsed = 0,
    playing = false,
    finished = false,
    replay = false,
    frame,
    last;
  let savedCode,
    busy = false;
  const errorKey = 'studio-entry-error:' + user;
  function error(text) {
    $('[data-error]').hidden = !text;
    $('[data-error]').textContent = text;
  }
  if (user && local.get(errorKey)) {
    error('Account created. Try entering again. ' + local.get(errorKey));
    local.set(errorKey, null);
  }
  const suggestSpeed = () => finished && current === 'balanced-normal' && history.length === 1;

  const selection = () => form.elements.setup.value + '-' + form.elements.pass.value;
  function tune() {
    const id = selection();
    $('#setup-hint').textContent = setups[form.elements.setup.value][1];
    $('#pass-hint').textContent = passes[form.elements.pass.value][1];
    $('pre').textContent = python(id);
    $('[data-run]').textContent =
      current !== id ? 'Race with changes' : suggestSpeed() ? 'Try Speed' : 'Race again';
    $('[data-run]').hidden = current === id && !finished;
    save.hidden = !finished || id !== current || !!savedCode || (user && savedCode === undefined);
    save.textContent = user ? 'Enter local race' : 'Save driver & compete';
    save.disabled = busy;
    if (busy) return;
    message.textContent = !save.hidden
      ? user
        ? 'Start this bot on the local server.'
        : 'Create a local account to keep this bot racing.'
      : savedCode && savedCode !== python(id)
        ? 'Sprint changes leave your local race driver unchanged.'
        : '';
  }
  form.onchange = tune;
  [form.elements.setup.value, form.elements.pass.value] = current.split('-');

  function score() {
    const [you, rival] = runs[current].times;
    const previous = history.at(-2);
    const delta = previous && you - runs[previous].times[0];
    $('.sprint-result h2').textContent =
      (you < rival ? 'You won by ' : 'You lost by ') + seconds(you - rival);
    const best = Math.min(...history.map((id) => runs[id].times[0]));
    const comparison = delta ? seconds(delta) + (delta < 0 ? ' faster' : ' slower') + ' than last run. ' : '';
    const hint = !current.startsWith('speed-')
      ? 'Try Speed to close the gap on the straight.'
      : current !== 'speed-late'
        ? 'Can a different passing distance save more time?'
        : 'You found the fastest combination.';
    $('.sprint-result p').textContent = comparison + 'Best ' + seconds(best) + '. ' + hint;
  }
  function paint() {
    const run = runs[current];
    const you = draw(run.frames, elapsed);
    if (!you) return;
    $('[data-speed]').textContent = Math.round(you[4]) + ' km/h';
    $('[data-distance]').textContent = Math.min(600, Math.round(you[3])) + ' / 600 m';
    $('[data-clock]').textContent = seconds(Math.min(elapsed, run.times[0]));
  }
  function controls() {
    play.innerHTML = playing ? icon('pause') + ' Pause' : icon('play') + (finished ? ' Replay' : ' Resume');
  }
  function finish(record) {
    playing = false;
    finished = true;
    elapsed = Math.max(...runs[current].times);
    if (record) {
      // Preserve the personal best even when the list of recent results rolls over.
      const best = history.reduce((a, b) => (runs[a].times[0] < runs[b].times[0] ? a : b), current);
      history = [...history, current];
      if (history.length > 50) history = [best, ...history.slice(-49)];
      local.set(sprintKey(user), JSON.stringify(history));
    }
    paint();
    controls();
    score();
    tune();
  }
  function tick(now) {
    if (!root.isConnected || !playing) return;
    // A frame's timestamp can precede the event that started playback.
    elapsed += Math.max(0, Math.min((now - last) / 1000, 0.1));
    last = now;
    if (elapsed >= Math.max(...runs[current].times)) return finish(!replay);
    paint();
    frame = requestAnimationFrame(tick);
  }
  function start(isReplay = false) {
    cancelAnimationFrame(frame);
    replay = isReplay;
    if (!replay) current = selection();
    elapsed = 0;
    finished = false;
    if (!replay && reduced.matches) return finish(true);
    $('.sprint-result h2').textContent = 'Your bot is racing';
    const [setup, pass] = current.split('-');
    $('.sprint-result p').textContent =
      setups[setup][0] + ' setup · ' + passes[pass][0] + ' pass. You’re in red.';
    playing = true;
    controls();
    tune();
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (selection() === current && suggestSpeed()) form.elements.setup.value = 'speed';
    start();
    if ($('canvas').getBoundingClientRect().top < 0) $('canvas').scrollIntoView({ block: 'start' });
  };
  play.onclick = () => {
    if (finished) return start(true);
    playing = !playing;
    controls();
    last = performance.now();
    if (playing) frame = requestAnimationFrame(tick);
    else cancelAnimationFrame(frame);
  };
  const resize = new ResizeObserver(paint);
  resize.observe($('canvas'));
  // A route change removes the complete sprint, including pending replay work.
  window.addEventListener(
    'hashchange',
    () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    },
    { once: true },
  );
  if (history.length) finish(false);
  else start();

  async function report() {
    if (!root.isConnected || !savedCode) return;
    $('[data-local]').hidden = false;
    const p = $('[data-local] span');
    try {
      const snapshot = await api('/api/snapshot');
      const cars = snapshot.cars.filter((c) => c.owner === user);
      p.textContent = cars.length
        ? cars
            .map(
              (c) =>
                `Car ${c.num} · P${c.pos} · ${c.laps} ${c.laps === 1 ? 'lap' : 'laps'} · best ${lap(c.best)}`,
            )
            .join(' / ')
        : 'Driver saved. Waiting for your car to join the track.';
    } catch {
      p.textContent = 'Driver saved. Local timing is unavailable.';
    }
    if (root.isConnected) setTimeout(report, 10000);
  }
  async function checkEntry() {
    try {
      const mine = await api('/api/my/bot');
      if (mine.code === undefined) throw Error('Missing script status');
      savedCode = mine.code;
      tune();
      if (savedCode) report();
    } catch {
      error('Couldn’t check your local driver. Reload to retry.');
    }
  }
  if (user) checkEntry();
  save.onclick = async () => {
    const id = current;
    if (!user) {
      signup(true, async (owner, created) => {
        if (!created && local.get(sprintKey(owner))) return;
        if (!created) {
          await restoreDriver(owner);
          if (local.get(sprintKey(owner))) return;
        }
        keepDriver(owner, id, history);
        if (created) {
          local.set(sprintKey(null), null);
          await enter(id);
        }
      });
      return;
    }
    error('');
    busy = true;
    tune();
    try {
      await enter(id);
      savedCode = python(id);
      notify('Driver saved to the local race.');
      report();
    } catch (e) {
      error(e.message);
      if (e.status === 409) await checkEntry();
    } finally {
      busy = false;
      tune();
    }
  };
}
