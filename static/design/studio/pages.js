import { bindSliders } from './controls.js';
import { sideView } from './showroom.js';
import { S } from '../../js/store.js';
import { esc } from '../../js/fmt.js';
import { timetable, trace } from './schedule.js';
import { prices } from './prices.js';
import { icon } from './artwork.js';

// All edits in this design preview stay in the browser.
export function setupPages({ fixture, standings, allTime, schedule, colors, teams, sheet, notify, time }) {
  const page = document.querySelector('#page');
  const store = S.auth.user ? 'studio-' + S.auth.user + '-' : 'studio-';
  function read(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(store + key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  const save = (key, value) => localStorage.setItem(store + key, JSON.stringify(value));
  const tabs = (options, current, key) =>
    `<div class="tabs">${options.map((label) => `<button data-${key}="${label}" aria-pressed="${label === current}">${label}</button>`).join('')}</div>`;
  const heading = (title, controls) => `<div class="pageTitle"><h1>${title}</h1>${controls}</div>`;
  const team = (name) => `<strong class="team" style="--team:${colors[name.split('#')[0]]}">${name}</strong>`;
  let period = 'Season',
    group = 'Teams',
    market = 'Current race';
  const calendar = timetable(schedule, fixture, team);
  page.addEventListener('click', (e) => {
    if (e.target.closest('[data-next]')) calendar.upcoming();
    const link = e.target.closest('[data-odds]');
    if (link) market = link.dataset.odds;
  });
  const graph = prices(teams, colors);
  const nextMarket = () => market === 'Next race';
  const odds = (t) => (nextMarket() ? +(2.6 + teams.indexOf(t) * 0.8).toFixed(1) : graph.quote(t));
  const saved = read('wallet', {});
  const wallet = {
    coins: Number.isInteger(saved.coins) ? saved.coins : 1000,
    bets: Array.isArray(saved.bets)
      ? saved.bets.filter((b) => teams.includes(b?.team) && Number.isInteger(b.coins))
      : [],
  };
  let sort = 'points',
    descending = true;
  const records = () => (period === 'Season' ? standings : allTime);
  function rankings() {
    const table = records();
    const list = [...(group === 'Teams' ? table.constructors : table.drivers)];
    const maximum = Math.max(...list.map((r) => r.points), 1);
    list.sort((a, b) => (descending ? b[sort] - a[sort] : a[sort] - b[sort]) || a.pos - b.pos);
    const column = (key) =>
      `<button data-sort="${key}" aria-label="Sort by ${key}${sort === key ? (descending ? ', descending' : ', ascending') : ''}">${key}${sort === key ? icon('down') : ''}</button>`;
    page.innerHTML =
      heading('Standings', tabs(['Season', 'All time'], period, 'period')) +
      `<div class="marketBar standingsBar">${tabs(['Teams', 'Drivers'], group, 'group')}<span>${list.length} ${group.toLowerCase()} · ${Math.max(...list.map((r) => r.starts))} races</span></div>
      <div class="ranking heading" data-direction="${descending ? 'down' : 'up'}"><span>Pos</span><span>${group}</span><span>Points by round</span>${['starts', 'wins', 'podiums', 'points'].map(column).join('')}</div>
      ${list
        .map(
          (
            r,
          ) => `<button class="ranking" data-profile="${r.name}" style="--team:${colors[r.name.split('#')[0]]}">
      <span>${r.pos}</span>${team(r.name)}
      <span class="totals">${r.history.map((item, i) => `<i title="Round ${i + 1} · ${item.points} points" style="width:${(100 * item.points) / maximum}%"></i>`).join('')}</span>
      <span>${r.starts}</span><span>${r.wins}</span><span>${r.podiums}</span><b>${r.points}</b></button>`,
        )
        .join('')}`;
  }
  function profile(name) {
    const table = records();
    const r = [...table.constructors, ...table.drivers].find((v) => v.name === name);
    sheet(
      name,
      `<div class="facts">${[
        ['Position', 'P' + r.pos],
        ['Points', r.points],
        ['Starts', r.starts],
        ['Wins', r.wins],
        ['Podiums', r.podiums],
        ['Best finish', 'P' + Math.min(...r.finishes)],
      ]
        .map(([k, v]) => `<label>${k}<b>${v}</b></label>`)
        .join('')}</div>
      <h3>Points by round</h3>${r.history.map((item) => `<button class="option record" data-results="${item.race_id}" data-return="${name}">${trace(item.race_id)}${calendar.venue(item.race_id)}<b>+${item.points} pts</b>${icon('arrow')}</button>`).join('')}`,
    );
  }
  function clock(id) {
    return id.slice(-4, -2) + ':' + id.slice(-2);
  }
  async function results(id, back) {
    const { results } = await calendar.get(id);
    sheet(
      calendar.venue(id) + ' results',
      `${back ? `<button class="back" data-profile="${back}">${icon('arrow')} ${back}</button>` : ''}${trace(id)}<p>${clock(id)} PST · ${results.laps} laps · ${results.type} circuit</p>
      <div class="result heading"><span>Pos</span><span>Driver</span><span>Best lap</span><span>Points</span></div>` +
        results.rows
          .map(
            (r) =>
              `<div class="result"><span>${r.pos}</span>${team(r.car)}<span>${time(r.best)}</span><b>${r.points}</b></div>`,
          )
          .join(''),
    );
  }
  function markets() {
    if (!nextMarket()) graph.sample();
    page.innerHTML =
      heading('Markets', `<div class="balance">${wallet.coins} demo coins</div>`) +
      `<div class="marketBar">${tabs(['Current race', 'Next race'], market, 'market')}<span>${nextMarket() ? 'Skarholm · Round 6' : 'Classic · Round 5'}</span></div>
      <div class="marketBody">
        ${
          nextMarket()
            ? `<div><div class="chartTop"><h2>Skarholm</h2><small>Next race</small></div>
         <a class="trackArt" href="#schedule" data-next="true" aria-label="Preview Skarholm">${trace(schedule.races[5].race_id, true)}</a>
         <p>Mixed circuit · Qualifying at 15:30 PST</p></div>`
            : '<div class="chart"></div>'
        }
        <div><div class="chartTop"><h2>Race winner</h2><small>Demo odds</small></div>
        <div class="odds">${teams
          .map(
            (t) => `<button data-pick="${t}">${team(t)}
        ${nextMarket() ? '' : `<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path stroke="${colors[t]}"/></svg><small></small>`}
        <b>${odds(t)}×</b><span>Predict ${icon('arrow')}</span></button>`,
          )
          .join('')}</div></div>
      </div>
      <h3>My predictions</h3>${
        wallet.bets.length
          ? wallet.bets
              .map(
                (b) =>
                  `<div class="option prediction">${team(b.team)} <small>Round ${b.round === 5 ? 5 : 6} · ${Number(b.price) || (2.6 + teams.indexOf(b.team) * 0.8).toFixed(1)}×</small> ${b.coins} coins <b>${Math.round(b.coins * (Number(b.price) || 2.6 + teams.indexOf(b.team) * 0.8))} if correct</b></div>`,
              )
              .join('') + '<button class="quiet" data-action="reset">Reset demo balance</button>'
          : '<p>Choose a team to place a prediction.</p>'
      }`;
    if (!nextMarket()) graph.render(page.querySelector('.chart'));
  }
  function bet(t) {
    const price = odds(t);
    if (!wallet.coins) return notify('Reset your demo balance to try another prediction.');
    sheet(
      t + ' to win',
      `<div class="facts"><label>Round<b>${nextMarket() ? 6 : 5}</b></label><label>Odds<b>${price.toFixed(2)}×</b></label><label>Balance<b>${wallet.coins}</b></label></div>
      <form><label>Coins<input type="number" min="1" max="${wallet.coins}" value="${Math.min(wallet.coins, 50)}" required></label>
      <div class="stakes">${[10, 50, 100, wallet.coins].map((v, i) => `<button type="button" data-stake="${v}" ${v > wallet.coins ? 'disabled' : ''}>${i === 3 ? 'Max' : v}</button>`).join('')}</div>
      <p id="return" aria-live="polite"></p><button class="primary">Place prediction</button></form><p>Predictions use demo coins and stay in this browser.</p>`,
    );
    const form = document.querySelector('dialog form'),
      amount = form.querySelector('input');
    form.querySelectorAll('[data-stake]').forEach(
      (b) =>
        (b.onclick = () => {
          amount.value = b.dataset.stake;
          form.oninput();
        }),
    );
    form.oninput = () => {
      document.querySelector('#return').textContent = amount.validity.valid
        ? 'Potential return · ' + Math.round(price * amount.value) + ' coins'
        : 'Enter 1 to ' + wallet.coins + ' coins';
    };
    form.oninput();
    form.onsubmit = (e) => {
      e.preventDefault();
      wallet.coins -= Number(amount.value);
      wallet.bets.unshift({ team: t, coins: Number(amount.value), round: nextMarket() ? 6 : 5, price });
      save('wallet', wallet);
      document.querySelector('dialog').close();
      markets();
      notify('Prediction saved locally');
    };
  }

  const draft = {
    script: 'API = 3\n\ndef drive(state):\n    return {"line": 1.0}\n',
    downforce: 4,
    drag: 6,
    battery: 2,
    tyres: 6,
    weight: 3,
  };
  const stored = read('garage', {});
  for (const key of Object.keys(draft)) {
    if (typeof stored[key] === typeof draft[key]) draft[key] = stored[key];
  }
  let edited = false;
  function garage(tab = 'My script') {
    const file = esc(S.auth.user || 'driver') + '.py';
    sheet(
      'My garage',
      `<div class="workshop" data-tab="${tab}">
      ${tabs(['My script', 'Car setup'], tab, 'garage')}
      <div class="editor">
        <div class="workHead"><h3>${file}</h3><button data-export>Download .py ${icon('down')}</button></div>
        <div class="source"><pre aria-hidden="true"></pre><textarea wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Python script" aria-description="Press Escape then Tab to leave the editor."></textarea></div>
        <div class="workHead"><small>Python · API v3</small><small class="position"></small></div>
      </div>
      <div class="tuning">
        <div class="workHead"><h3>Car setup</h3><small>Both cars</small></div>
        <div class="sideView"><canvas aria-label="Side view of the NOVA car" role="img"></canvas></div>
        ${Object.keys(draft)
          .slice(1)
          .map(
            (k) =>
              `<label class="slider">${k}<input type="range" min="0" max="10" data-key="${k}" value="${draft[k]}"><b aria-hidden="true">${draft[k]}</b></label>`,
          )
          .join('')}
      </div>
      <div class="workFoot"><div><b class="draftState" role="status"></b><p>Save draft to keep changes in this browser. The simulation stays unchanged.</p></div><button class="primary" data-action="save">Save draft ${icon('check')}</button></div>
    </div>`,
    );
    const root = document.querySelector('.workshop'),
      area = root.querySelector('textarea'),
      gutter = root.querySelector('pre');
    sideView(root.querySelector('canvas')).catch(() => (root.querySelector('.sideView').hidden = true));
    const status = () =>
      (root.querySelector('.draftState').textContent = edited ? 'Unsaved changes' : 'Local draft');
    status();
    const change = () => {
      edited = true;
      status();
    };
    root.querySelector('[data-export]').onclick = () => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([draft.script], { type: 'text/x-python' }));
      a.download = root.querySelector('h3').textContent;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    function position() {
      const lines = area.value.slice(0, area.selectionStart).split('\n');
      root.querySelector('.position').textContent = `Ln ${lines.length}, Col ${lines.at(-1).length + 1}`;
    }
    function sync() {
      gutter.textContent = area.value
        .split('\n')
        .map((_, i) => i + 1)
        .join('\n');
      gutter.scrollTop = area.scrollTop;
      position();
    }
    area.value = draft.script;
    sync();
    // Tab indents in the editor. Escape then Tab lets keyboard users leave it.
    let escapeTab = false;
    area.onkeydown = (e) => {
      if (e.key === 'Tab' && !e.shiftKey && !escapeTab) {
        e.preventDefault();
        area.setRangeText('    ', area.selectionStart, area.selectionEnd, 'end');
        area.oninput();
      }
      if (e.key === 'Escape' && !escapeTab) e.preventDefault();
      escapeTab = e.key === 'Escape';
    };
    area.oninput = () => {
      draft.script = area.value;
      sync();
      change();
    };
    area.onscroll = () => (gutter.scrollTop = area.scrollTop);
    area.onkeyup = area.onclick = area.onselect = position;
    root.onkeydown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        root.querySelector('[data-action=save]').click();
      }
    };
    bindSliders(root, (input, value) => {
      draft[input.dataset.key] = value;
      change();
    });
  }
  return {
    update() {
      if (location.hash === '#schedule') calendar.update();
      if (location.hash === '#markets' && !nextMarket()) {
        const chart = page.querySelector('.chart');
        if (
          !chart ||
          chart.matches(':hover,:focus-within') ||
          document.querySelector('dialog[open],.odds:hover,.odds:focus-within')
        )
          return;
        graph.sample();
        graph.render(chart);
      }
    },
    show(key) {
      ({ standings: rankings, schedule: () => calendar.show(), markets })[key]();
    },
    handle(b) {
      const d = b.dataset;
      if (d.sort) {
        descending = sort === d.sort ? !descending : true;
        sort = d.sort;
        rankings();
        page.querySelector('[data-sort="' + sort + '"]').focus({ preventScroll: true });
      }
      if (d.period) {
        period = d.period;
        rankings();
      }
      if (d.group) {
        group = d.group;
        rankings();
      }
      if (d.market) {
        market = d.market;
        markets();
      }
      calendar.handle(d);
      if (d.profile) profile(d.profile);
      if (d.garage && b.closest('.workshop')) {
        const root = b.closest('.workshop');
        root.dataset.tab = d.garage;
        root
          .querySelectorAll('[data-garage]')
          .forEach((el) => el.setAttribute('aria-pressed', String(el === b)));
      } else if (d.garage || d.action === 'garage') garage(d.garage);
      if (d.results) results(d.results, d.return).catch(() => notify('Results unavailable'));
      if (d.pick) bet(d.pick);
      if (d.action === 'reset') {
        wallet.coins = 1000;
        wallet.bets = [];
        save('wallet', wallet);
        markets();
      }
      if (d.action === 'save') {
        save('garage', draft);
        edited = false;
        notify('Draft saved locally');
        document.querySelector('dialog').close();
      }
    },
  };
}
