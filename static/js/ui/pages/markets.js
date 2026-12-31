// /markets : prediction markets on fake coins, priced by an LMSR market maker (idea from PR #1). Each market opens
// at the model's odds, then every trade moves the price: buying a car makes it dearer, selling makes it cheaper, so
// prices are whatever the traders make them. A share pays 1 coin if its car wins. The house backs each market with a
// fixed pool (liquidity b), so it can never lose more than b·ln(cars) in one market (markets/engine.py, book.py).
import { S, on, emit, local } from "../../store.js";
import { api, want } from "../../net.js";
import * as C from "../components.js";
import { esc, carParts, at, until } from "../../fmt.js";
import { page } from "./common.js";
import { openLogin } from "../account.js";

const MOBILE = matchMedia("(max-width: 760px)");
const CHART_CARS = 5;
const fmtC = (n) => Math.round(n).toLocaleString();
const cents = (p) => { const c = p * 100; return c < 9.95 && c > 0 ? c.toFixed(1) : String(Math.round(c)); };
const chance = (p) => (p >= 0.995 && p < 1 ? ">99" : p > 0 && p < 0.005 ? "<1" : String(Math.round(p * 100)));
const label = (car) => { const [o, n] = carParts(car); return `<span>${esc(o)}</span>${n ? ` <span class="muted">${esc(n)}</span>` : ""}`; };
const plain = (car) => { const [o, n] = carParts(car); return `${o}${n ? " " + n : ""}`; };
const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago"; };
const r1 = (x) => Math.round(x * 10) / 10;
const pct = (x) => (Math.round(x * 1000) / 10) + "%";
const STD_SW = { grass: ["#1f4a26"], asphalt: "#353941", kerb: ["#e0262f"] };   // the standard map's colours (map2d.js)
const outc = (m, car) => m.outcomes.find((o) => o.car === car) || {};

// LMSR maths for one car at price pi with liquidity b (mirrors markets/book.py). Prices of the other cars scale
// together, so one car's price is all a quote needs.
const lmsr = {
  cost(pi, d, b) { const x = d / b; return x > 0 ? b * (x + Math.log(pi + (1 - pi) * Math.exp(-x))) : b * Math.log(1 - pi + pi * Math.exp(x)); },
  shares(pi, c, b) { if (c <= 0 || pi <= 0) return 0; const y = c / b; return b * (y + Math.log((1 - Math.exp(-y) * (1 - pi)) / pi)); },
  after(pi, d, b) { const e = pi * Math.exp(d / b); return e / (e + 1 - pi); },
};
/** Coins you'd get selling `sh` shares now (closed or pre-LMSR markets: last price). */
const sellValue = (m, pi, sh) => (m.liquidity && m.status === "open" ? -lmsr.cost(pi, -sh, m.liquidity) : sh * pi);

export async function mount(el) {
  const release = want();               // the live state (the race moves on; prices come from the server)
  const main = page(el, `<div class="empty"><div class="skeleton" style="height:16px;width:200px;margin:0 auto"></div></div>`);
  let d = null, book = null, slip = null, won = null, howOpen = local.get("pw_mk_how") !== "seen";
  const hist = new Map();               // market id -> {t: [], p: {car: []}} (server history + live points)
  const subs = [];

  // ---------------------------------------------------------------- data
  let revision = 0, owner = S.auth.token, sending = false;
  async function load() {
    const request = ++revision;
    try {
      const result = await Promise.all([api("/api/markets"), api("/api/book").catch(() => book)]);
      if (request !== revision) return;
      [d, book] = result;
    }
    catch (e) { if (request === revision && !d) main.innerHTML = `<div class="empty">Couldn't load the markets: ${esc(e.message)}</div>`; return; }
    await Promise.all(d.markets.filter((m) => !hist.has(m.id)).map(async (m) => {
      try { const full = await api("/api/markets/" + encodeURIComponent(m.id)); hist.set(m.id, full.hist || { t: [], p: {} }); }
      catch { hist.set(m.id, { t: [], p: {} }); }
    }));
    if (request !== revision) return;
    syncTheme();
    render();
  }

  /** Each car's price, as traders last left it (cars that are out of the race: 0). */
  const probs = (m) => Object.fromEntries(m.outcomes.map((o) => [o.car, o.out ? 0 : o.p]));

  /** The cars a market lists: the ones still in the race (a car that is out can't win, so it can't be bet on). */
  const listed = (m) => m.outcomes.filter((o) => !o.out || m.winner === o.car);

  // ---------------------------------------------------------------- render (whole page; live() repaints the moving parts)
  function render() {
    if (!d) return;
    const me = S.auth.user, w = d.wallet;
    const rank = me ? d.leaderboard.findIndex((r) => r.user === me) + 1 : 0;
    // The box controls also use .mk-send. Preserve only the transfer draft on a price refresh.
    const draft = main.querySelector("[data-transfer]");
    const scroll = new Map([...main.querySelectorAll("[data-m]")].map(card => [card.dataset.m, card.querySelector("[data-rows]").scrollTop]));
    const focused = draft?.contains(document.activeElement) ? document.activeElement : null;
    main.innerHTML = `
      <div class="title mk-title"><h1>Markets</h1><span class="sp"></span><button class="btn btn--ghost btn--sm" data-a="how" aria-expanded="${howOpen}">${howOpen ? "Hide rules" : "How it works"}</button></div>
      ${howOpen ? how() : ""}
      <div class="mk-wallet" data-wallet>${wallet(w, rank)}${me && w ? send() : ""}</div>
      <div class="mk-grid">
        <div class="stack" data-markets>${d.markets.length ? d.markets.map(card).join("") : empty()}</div>
        <aside class="stack mk-side">
          ${me ? `<section class="card"><h2 class="card__h">Your bets<small>${w && w.open.length ? w.open.length + " open" : ""}</small></h2><div data-mine>${mine()}</div></section>` : ""}
          <section class="card"><h2 class="card__h">Leaderboard<small>net worth</small></h2>${board()}</section>
          ${me && w && d.boxes ? `<section class="card"><h2 class="card__h">Boxes<small>map themes</small></h2>${boxes(w)}</section>` : ""}
          ${book && book.hall && book.hall.length ? `<section class="card"><h2 class="card__h">Hall of fame<small>season ${book.hall[0].season}</small></h2>${hall()}</section>` : ""}
          <section class="card"><h2 class="card__h">Latest trades</h2>${trades()}</section>
          ${d.settled.length ? `<section class="card"><h2 class="card__h">Results</h2>${results()}</section>` : ""}
        </aside>
      </div>`;
    if (draft) {
      main.querySelector("[data-transfer]")?.replaceWith(draft);
      if (draft.isConnected) {
        previewTransfer(draft);
        focused?.focus({ preventScroll: true });
      }
    }
    live();
    for (const card of main.querySelectorAll("[data-m]")) {
      card.querySelector("[data-rows]").scrollTop = scroll.get(card.dataset.m) || 0;
    }
    if (slip) paintSlip(!!host.querySelector("[data-sum]"));
  }

  const how = () => `<section class="card mk-how">
    <b>Back a car with play coins.</b> A price of 34¢ means a 34% chance of winning.
    Each winning share pays 1 coin. Other shares pay nothing.
    Buying raises the price and selling lowers it. You can sell until trading closes.
    <p class="muted">Start with ${fmtC(d.start)} coins. If your net worth falls below ${fmtC(d.reset_to)}, you can reset to ${fmtC(d.reset_to)}.</p>
  </section>`;

  function wallet(w, rank) {
    if (!S.auth.user) return `<div class="card mk-cta"><div><b>Everyone starts with ${fmtC(d.start)} coins.</b><span class="muted">Log in or enter a bot to trade.</span></div>
      <div class="row"><button class="btn btn--sm" data-a="login">Log in</button><button class="btn btn--primary btn--sm" data-a="signup">Sign up</button></div></div>`;
    if (!w) return "";
    const inBets = w.worth - w.cash;
    return `<div class="mk-stats">
      <div class="stat"><small>Cash</small><b>${fmtC(w.cash)}</b></div>
      <div class="stat"><small>In bets</small><b data-inbets>${fmtC(inBets)}</b></div>
      <div class="stat"><small>Net worth</small><b data-worth>${fmtC(w.worth)}</b></div>
      ${rank ? `<div class="stat"><small>Rank</small><b>#${rank}</b></div>` : ""}
      ${w.can_reset ? `<button class="btn btn--primary btn--sm mk-reset" data-a="reset">Reset to ${fmtC(w.reset_to)} coins</button>` : ""}</div>`;
  }

  function empty() {
    const nx = d.next, now = d.now;
    const opens = nx && nx.reveal_at && nx.reveal_at > now ? nx.reveal_at : null;
    return `<section class="card mk-empty"><div class="mk-empty__ic">%</div><b>No markets open right now</b>
      <span class="muted">${nx ? `${nx.name ? esc(nx.name) : "The next race"}'s markets open ${opens ? `at ${at(opens)} (${until(opens - now)})` : "when its track is revealed"}, ahead of qualifying at ${at(nx.quali_at)}.` : "Racing's done for today. Markets open with tomorrow's first track."}</span></section>`;
  }

  function status(m) {
    if (m.status === "open") return `<span class="chip chip--live">LIVE</span>`;
    if (m.status === "closed") return `<span class="chip chip--ghost">CLOSED</span>`;
    if (m.status === "void") return `<span class="chip chip--ghost">VOID</span>`;
    return `<span class="chip chip--good">SETTLED</span>`;
  }

  function card(m) {
    const kind = m.kind === "race_b" ? `F2 · ${m.info.laps || 50} laps · second division` : m.kind === "race" ? `Race · ${m.info.laps || 50} laps${m.info.type ? " · " + esc(m.info.type) : ""}` : "Qualifying · each team's #1 car";
    const note = m.status === "closed" ? (m.kind !== "pole" ? "Trading's closed. Waiting for the result." : "Trading's closed. The grid decides it.")
      : "";
    return `<section class="card mk-card" data-m="${esc(m.id)}">
      <header class="mk-card__h">${status(m)}<h2>${esc(m.title)}</h2><span class="sp"></span><span class="muted mk-vol">${fmtC(m.volume)} coins traded</span></header>
      <div class="mk-card__meta muted">${kind}${note ? ` · <b>${note}</b>` : ""}</div>
      <div class="mk-chart" data-chart></div>
      <div class="mk-rows" role="region" aria-label="${esc(m.title)} · all cars" data-rows tabindex="0"></div>
    </section>`;
  }

  // ---------------------------------------------------------------- live parts (every state, ~1 Hz)
  function live() {
    if (!d) return;
    const now = Date.now() / 1000;
    for (const m of d.markets) {
      const box = main.querySelector(`[data-m="${CSS.escape(m.id)}"]`);
      if (!box) continue;
      const p = probs(m);
      m._p = p;
      const h = hist.get(m.id);
      if (h && m.status === "open" && (!h.t.length || now - h.t[h.t.length - 1] >= 5)) {   // extend the chart with live points
        const n = h.t.length;
        h.t.push(now);
        for (const o of m.outcomes) (h.p[o.car] ||= Array(n).fill(null)).push(p[o.car] ?? null);
        if (h.t.length > 600) { h.t.shift(); for (const k in h.p) h.p[k].shift(); }
      }
      paintRows(box.querySelector("[data-rows]"), m, p);
      paintChart(box.querySelector("[data-chart]"), m, p);
    }
    const w = d.wallet;
    if (w) {   // net worth at live prices
      let val = 0;
      for (const o of w.open) {
        const m = d.markets.find((x) => x.id === o.market);
        const p = m && m._p ? m._p[o.car] ?? o.p : o.p;
        o._value = m && outc(m, o.car).out ? 0 : m && m.status === "open" ? sellValue(m, p, o.shares) : o.value;
        o._p = p;
        val += o._value;
      }
      const ib = main.querySelector("[data-inbets]"), nw = main.querySelector("[data-worth]");
      if (ib) ib.textContent = fmtC(val);
      if (nw) nw.textContent = fmtC(w.cash + val);
      const mineEl = main.querySelector("[data-mine]");
      if (mineEl) { const html = mine(); if (mineEl._h !== html) { mineEl.innerHTML = html; mineEl._h = html; } }
    }
    if (slip) paintSlip(true);
  }

  function paintRows(el, m, p) {
    const rows = listed(m).sort((a, b) => (p[b.car] || 0) - (p[a.car] || 0));
    const h = hist.get(m.id);
    const open = m.status === "open";
    const html = rows.map((o) => {
      const pp = p[o.car] || 0, mine = m.mine && m.mine[o.car];
      const delta = o.p0 != null ? Math.round((pp - o.p0) * 100) : 0;
      const won = m.winner === o.car;
      const series = h && h.p[o.car] ? h.p[o.car].filter((v) => v != null).slice(-80) : [];
      return `<div class="mk-row${won ? " mk-row--won" : ""}" style="${C.teamStyle(o.color)}">
        <i class="tick"></i>
        <div class="mk-row__n"><b>${label(o.car)}</b>${mine ? `<small>You: ${mine.sh.toFixed(1)} shares</small>` : ""}</div>
        <div class="mk-row__spark">${C.sparkline(series, { w: 72, h: 22, min: 0, area: false })}</div>
        <div class="mk-row__p"><b>${won ? "Won" : m.status === "settled" ? "—" : chance(pp) + "%"}</b>${delta && m.status !== "settled" ? `<small class="${delta > 0 ? "good" : "bad"}">${delta > 0 ? "▲" : "▼"}${Math.abs(delta)}</small>` : ""}</div>
        ${open ? `<button class="btn btn--sm mk-buy" data-buy="${esc(o.car)}" data-mid="${esc(m.id)}">Buy ${cents(pp)}¢</button>`
          : `<span class="mk-row__end">${won ? `<span class="chip chip--good">WINNER</span>` : ""}</span>`}
      </div>`;
    }).join("");
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
  }

  function paintChart(el, m, p) {
    const h = hist.get(m.id);
    if (!h || h.t.length < 2) { if (el._h !== "") { el.innerHTML = ""; el._h = ""; } return; }
    const W = 640, H = MOBILE.matches ? 150 : 190, padL = 4, padR = 44, padT = 10, padB = 18;
    const t0 = h.t[0], t1 = h.t[h.t.length - 1], span = t1 - t0 || 1;
    const top = listed(m).sort((a, b) => (p[b.car] || 0) - (p[a.car] || 0)).slice(0, CHART_CARS);
    const hi = Math.max(0.1, ...top.map((o) => Math.max(...(h.p[o.car] || [0]).filter((v) => v != null)))) * 1.08;
    const ymax = Math.min(1, Math.ceil(hi * 10) / 10);
    const X = (t) => padL + ((t - t0) / span) * (W - padL - padR), Y = (v) => padT + (1 - v / ymax) * (H - padT - padB);
    const step = ymax <= 0.2 ? 0.05 : ymax <= 0.5 ? 0.1 : 0.25;
    const ticks = []; for (let v = step; v <= ymax + 1e-9; v += step) ticks.push(v);
    const grid = ticks.map((v) => `<line class="mk-gl" x1="${padL}" x2="${W - padR}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}"/><text class="mk-ax" x="${W - padR + 6}" y="${(Y(v) + 4).toFixed(1)}">${Math.round(v * 100)}%</text>`).join("");
    const lines = top.map((o) => {
      const vs = h.p[o.car] || [];
      let dpath = "";
      vs.forEach((v, i) => { if (v == null) return; dpath += (dpath ? "L" : "M") + X(h.t[i]).toFixed(1) + " " + Y(v).toFixed(1); });
      const num = +(carParts(o.car)[1] || "1").replace(/\D/g, "") || 1;
      return `<path class="mk-line" style="${C.teamStyle(o.color)}" stroke-dasharray="${num === 2 ? "6 4" : num === 3 ? "2 3" : ""}" d="${dpath}"/>`;
    }).join("");
    const legend = top.map((o) => `<span style="${C.teamStyle(o.color)}"><i class="tick"></i>${esc(plain(o.car))} <b>${chance(p[o.car] || 0)}%</b></span>`).join("");
    const html = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Chance of winning over time, top ${top.length} cars">${grid}${lines}</svg>
      <div class="mk-legend">${legend}<span class="muted">since ${at(t0)}</span></div>`;
    if (el._h !== html) { el.innerHTML = html; el._h = html; }
  }

  function mine() {
    const w = d.wallet;
    if (!w) return "";
    const open = w.open.map((o) => {
      const m = d.markets.find((x) => x.id === o.market);
      const val = o._value ?? o.value, pl = val - o.cost;
      return `<div class="mk-pos" style="${C.teamStyle(o.color)}"><i class="tick"></i>
        <div class="mk-pos__n"><b>${label(o.car)}</b><small>${esc(o.title)}</small><small>${o.shares.toFixed(1)} shares · pays ${fmtC(o.if_wins)} if it ${o.kind === "pole" ? "takes pole" : "wins"}</small></div>
        <div class="mk-pos__v"><b>${fmtC(val)}</b><small class="${pl >= 0 ? "good" : "bad"}">${pl >= 0 ? "+" : "−"}${fmtC(Math.abs(pl))}</small></div>
        ${m && outc(m, o.car).out ? `<span class="muted mk-pos__wait">out of the race</span>`
          : m && m.status === "open" ? `<button class="btn btn--sm" data-sell="${esc(o.car)}" data-mid="${esc(o.market)}">Sell</button>` : `<span class="muted mk-pos__wait">waiting</span>`}</div>`;
    }).join("");
    const done = w.settled.slice(0, 6).map((o) => `<div class="mk-pos mk-pos--done" style="${C.teamStyle(o.color)}"><i class="tick"></i>
      <div class="mk-pos__n"><b>${label(o.car)}</b><small>${esc(o.title)}</small></div>
      <div class="mk-pos__v"><small class="${o.result > 0 ? "good" : o.result < 0 ? "bad" : "muted"}">${o.status === "void" ? "refunded" : (o.result >= 0 ? "+" : "−") + fmtC(Math.abs(o.result))}</small></div></div>`).join("");
    if (!open && !done) return `<div class="empty mk-small">No bets yet. Tap <b>Buy</b> on a car to place one.</div>`;
    return open + (done ? `<div class="mk-sub">Settled</div>${done}` : "");
  }

  const board = () => `<ol class="mk-board">${d.leaderboard.slice(0, 10).map((r, i) => `<li class="${r.user === S.auth.user ? "own" : ""}"><span class="mk-board__r">${i + 1}</span><span>${esc(r.user)}</span><b>${fmtC(r.worth)}</b></li>`).join("")}</ol>`;
  const trades = () => d.recent.length
    ? `<ul class="mk-feed">${d.recent.slice(0, 8).map((t) => `<li><b>${esc(t.user)}</b> ${t.side === "buy" ? "bought" : "sold"} ${t.shares >= 10 ? Math.round(t.shares) : t.shares.toFixed(1)} of ${esc(plain(t.car))} at ${cents(t.price)}¢<small>${ago(t.t)}</small></li>`).join("")}</ul>`
    : `<div class="empty mk-small">No trades yet. Be the first.</div>`;
  const results = () => `<ul class="mk-feed">${d.settled.map((m) => `<li>${esc(m.title)}<small>${m.status === "void" ? "void: everyone refunded" : `${esc(plain(m.winner || ""))} ${m.kind === "pole" ? "took pole" : "won"}`}${m.my_pnl != null ? ` · you ${m.my_pnl >= 0 ? "+" : "−"}${fmtC(Math.abs(m.my_pnl))}` : ""}</small></li>`).join("")}</ul>`;

  const hall = () => {
    const seasons = [...new Set(book.hall.map((h) => h.season))].sort((a, b) => b - a);
    return seasons.map((sn) => {
      const rows = book.hall.filter((h) => h.season === sn).sort((a, b) => a.rank - b.rank);
      return `<p class="muted mk-note">Season ${sn} ended ${esc(rows[0].ended)}, before prices moved with the bets. Everyone restarted on ${fmtC(d.start)}.</p>
        <ol class="mk-board">${rows.slice(0, 8).map((h) => `<li class="${h.user === S.auth.user ? "own" : ""}"><span class="mk-board__r">${h.rank === 1 ? "🏆" : h.rank}</span><span>${esc(h.user)}</span><b>${fmtC(h.worth)}</b></li>`).join("")}</ol>`;
    }).join("");
  };

  // ---------------------------------------------------------------- send coins
  const send = () => `<section class="card mk-transfer" data-transfer>
    <label for="transfer">Send coins <small>Player and amount, e.g. sid 25</small></label>
    <div><input class="input" id="transfer" placeholder="Player and amount" autocomplete="off" spellcheck="false" autocapitalize="none" aria-describedby="transfer-note" data-send>
      <button class="btn btn--sm" data-a="send" disabled>Send</button></div>
    <small id="transfer-note">Up to 2,000 a day. Requires Google verification, a 3-day-old account and no reset this season.</small>
  </section>`;

  // Keep the amount and recipient visible together on the action that sends the coins.
  function transfer(form) {
    const match = /^@?([a-z][a-z0-9_]{2,15})\s+(\d+(?:\.\d{1,2})?)$/i.exec(form.querySelector("[data-send]").value.trim());
    if (!match || !Number.isFinite(Number(match[2]))) return null;
    return { to: match[1].toLowerCase(), coins: Number(match[2]) };
  }
  function previewTransfer(form) {
    const value = transfer(form);
    const button = form.querySelector("[data-a=send]");
    const unavailable = !value ? "Send" : value.coins < 1 ? "Minimum 1 coin"
      : value.coins > d.wallet.cash ? "Not enough cash" : value.to === S.auth.user ? "Choose another player" : "";
    button.disabled = sending || !!unavailable;
    button.textContent = unavailable || `Send ${value.coins} to ${value.to}`;
  }
  main.addEventListener("input", e => {
    if (e.target.matches("[data-send]")) previewTransfer(e.target.closest("[data-transfer]"));
  });

  async function sendCoins() {
    if (sending) return;
    const account = owner, form = main.querySelector("[data-transfer]");
    const payment = transfer(form);
    if (!payment) return;
    const { to, coins } = payment;
    try {
      sending = true;
      form.querySelectorAll("button,input").forEach((el) => { el.disabled = true; });
      await api("/api/wallet/transfer", { to, coins });
      if (account !== owner) return;
      form.querySelectorAll("input").forEach((el) => { el.value = ""; });
      C.toast(`Sent ${coins} coins to ${to}`);
      await load();
    } catch (x) { if (account === owner) C.toastErr(x); }
    finally {
      if (account === owner) sending = false;
      form.querySelector("[data-send]").disabled = false;
      if (form.isConnected) previewTransfer(form);
    }
  }

  // ---------------------------------------------------------------- boxes (markets/boxes.py): cosmetic map themes
  const theme = (id) => d.boxes.themes.find((t) => t.id === id);
  const swatch = (t) => `<span class="mk-box__sw" style="background:linear-gradient(135deg,${t.grass[0]} 0 40%,${t.asphalt} 40% 70%,${t.kerb[0]} 70%)"></span>`;
  function boxes(w) {
    const odds = (k) => Object.entries(d.boxes.odds[k]).map(([r, p]) => `${p}% ${r}`).join(" · ");
    const got = won && theme(won.item);
    const owned = w.items.map(theme).filter(Boolean);
    return `<div class="mk-maker mk-send">
      <div class="row"><button class="btn btn--sm" data-box="daily" ${w.daily_box ? "" : "disabled"}>${w.daily_box ? "Open daily box" : "Daily box opened"}</button>
        <button class="btn btn--primary btn--sm" data-box="premium" ${w.cash >= d.boxes.price ? "" : "disabled"}>Buy a box · ${fmtC(d.boxes.price)} coins</button></div>
      <p class="muted mk-note">Daily: ${odds("daily")}<br>Bought: ${odds("premium")}</p>
      ${got ? `<p class="mk-box__won">${swatch(got)}<span>${won.duplicate ? "Already yours" : "New"}: <b>${esc(got.name)}</b> <span class="muted">${esc(got.rarity)}</span></span></p>` : ""}
      ${owned.length ? `<ul class="mk-board">${[{ id: "", name: "Standard", rarity: "", ...STD_SW }, ...owned].map((t) => `<li class="${(w.theme || "") === t.id ? "own" : ""}">${swatch(t)}
        <span>${esc(t.name)} <span class="muted">${esc(t.rarity)}</span></span>
        ${(w.theme || "") === t.id ? `<small class="muted">on</small>` : `<button class="btn btn--ghost btn--sm" data-equip="${esc(t.id)}">Use</button>`}</li>`).join("")}</ul>` : ""}
      <p class="muted" style="font-size:12px;margin:0">Themes recolour your Map view. Cosmetic only.</p></div>`;
  }

  /** Keep this browser's map theme (map2d.js) in step with the one equipped on the account. */
  function syncTheme() {
    if (!d.boxes) return;
    const t = d.wallet && theme(d.wallet.theme), v = t ? JSON.stringify(t) : null;
    if (local.get("pw_map_theme") !== v) { local.set("pw_map_theme", v); emit("maptheme"); }
  }

  async function openBox(kind) {
    try {
      const account = owner;
      const r = await api("/api/boxes/open", { kind });
      if (account !== owner || !d) return;
      won = r.box; d.wallet = r.wallet;
      const t = theme(won.item);
      C.toast(`${won.duplicate ? "Already had" : "Unboxed"} ${t ? t.name : won.item}`);
      await load();
    } catch (x) { C.toastErr(x); }
  }

  async function equip(item) {
    try { await api("/api/boxes/equip", { item: item || null }); await load(); } catch (x) { C.toastErr(x); }
  }

  // ---------------------------------------------------------------- bet slip
  const host = document.createElement("div");
  host.className = "mk-slip glass";
  host.hidden = true;
  document.body.append(host);

  function openSlip(mid, car, side) {
    if (!S.auth.user) { C.toast(`Log in to trade. You start with ${fmtC(d.start)} coins.`); return openLogin(false); }
    const m = d.markets.find((x) => x.id === mid);
    if (!m || !d.wallet || m.status !== "open") return;
    const held = m.mine && m.mine[car] ? m.mine[car].sh : 0;
    slip = { mid, car, side: side || "buy", amount: side === "sell" ? r1(held) : Math.min(100, Math.floor(d.wallet.cash)), err: "" };
    host.hidden = false;
    paintSlip();
    const inp = host.querySelector("input");
    if (inp && !MOBILE.matches) inp.focus();
  }
  function closeSlip() { slip = null; host.hidden = true; host.innerHTML = ""; }

  function paintSlip(liveOnly = false) {
    const m = d && slip && d.markets.find((x) => x.id === slip.mid);
    if (!m || !d.wallet || !S.auth.user) return closeSlip();
    const o = m.outcomes.find((x) => x.car === slip.car);
    if (!o || o.out) { C.toast(`${plain(slip.car)} is out of the race`); return closeSlip(); }   // it retired while the slip was open
    const p = (m._p || {})[slip.car] ?? o.p;
    const held = m.mine && m.mine[slip.car] ? m.mine[slip.car].sh : 0, cost = m.mine && m.mine[slip.car] ? m.mine[slip.car].cost : 0;
    const cash = d.wallet.cash, a = Number(slip.amount) || 0;
    const who = plain(slip.car), what = m.kind === "pole" ? "takes pole" : "wins";
    let sum, cta, ok;
    if (slip.side === "buy") {
      const b = m.liquidity, sh = b ? lmsr.shares(p, a, b) : 0, pr = sh > 0 ? a / sh : p, nxt = b && sh > 0 ? lmsr.after(p, sh, b) : p;
      ok = a >= 1 && a <= cash + 1e-9 && p > 0 && m.status === "open" && !!b;
      sum = `<div class="mk-sum__line"><span>Average price</span><b>${cents(pr)}¢ a share</b></div>
        <div class="mk-sum__line"><span>You get</span><b>${sh.toFixed(1)} shares</b></div>
        <div class="mk-sum__big">If ${esc(who)} ${what}: <b class="good">${fmtC(sh)} coins</b>${a > 0 ? ` <span class="good">(+${fmtC(sh - a)})</span>` : ""}</div>
        <div class="mk-sum__line muted"><span>If not</span><span>you lose ${fmtC(a)}</span></div>
        <div class="mk-sum__line muted"><span>Price after</span><span>${chance(nxt)}% (${a > 0 ? "your bet moves it" : "—"})</span></div>`;
      cta = a > 0 ? `Buy ${esc(who)} for ${fmtC(a)} coin${a === 1 ? "" : "s"}` : "Enter an amount";
    } else {
      const sh = a >= held - 0.05 ? held : Math.min(a, held), get = sellValue(m, p, sh), pr = sh > 0 ? get / sh : p, basis = held ? cost * sh / held : 0;
      ok = sh > 0 && m.status === "open";
      sum = `<div class="mk-sum__line"><span>Average price</span><b>${cents(pr)}¢ a share</b></div>
        <div class="mk-sum__big">You get <b>${fmtC(get)} coins</b> now <span class="${get - basis >= 0 ? "good" : "bad"}">(${get - basis >= 0 ? "+" : "−"}${fmtC(Math.abs(get - basis))} on what you paid)</span></div>`;
      cta = sh > 0 ? `Sell ${sh.toFixed(1)} shares for ${fmtC(get)}` : "Enter shares";
    }
    const sumEl = host.querySelector("[data-sum]");
    if (liveOnly && sumEl) {   // keep the input (and its focus) as the price moves
      sumEl.innerHTML = sum;
      host.querySelector("[data-chance]").textContent = chance(p) + "%";
      const b = host.querySelector("[data-go]"); b.disabled = !ok || slip.busy; b.textContent = slip.busy ? "…" : cta.replace(/&amp;/g, "&");
      return;
    }
    const chips = slip.side === "buy"
      ? [10, 50, 100, 250].filter((v) => v <= cash).map((v) => `<button class="chip-btn" data-amt="${v}">${v}</button>`).join("") + `<button class="chip-btn" data-amt="${Math.floor(cash * 100) / 100}">Max</button>`
      : [[0.25, "25%"], [0.5, "50%"], [1, "All"]].map(([f, n]) => `<button class="chip-btn" data-amt="${r1(held * f)}">${n}</button>`).join("");
    host.innerHTML = `<div class="mk-slip__h" style="${C.teamStyle(o.color)}"><i class="tick tick--lg"></i><div><b>${label(slip.car)}</b><small>${esc(m.title)}</small></div>
        <span class="sp"></span><div class="mk-slip__p"><b data-chance>${chance(p)}%</b><small>chance</small></div><button class="btn btn--icon" data-a="close" aria-label="Close">${C.icon.close}</button></div>
      <div class="seg mk-slip__side" role="tablist"><button data-side="buy" class="${slip.side === "buy" ? "on" : ""}">Buy</button><button data-side="sell" class="${slip.side === "sell" ? "on" : ""}" ${held > 0 ? "" : "disabled title=\"You don't hold this car\""}>Sell${held > 0 ? ` (${held.toFixed(1)})` : ""}</button></div>
      <label class="mk-amt"><span>${slip.side === "buy" ? `Coins <small class="muted">· ${fmtC(cash)} available</small>` : "Shares"}</span>
        <input class="input" type="number" inputmode="decimal" min="0" step="${slip.side === "buy" ? 1 : 0.1}" value="${slip.amount || ""}" data-input></label>
      <div class="mk-chips">${chips}</div>
      <div class="mk-sum" data-sum>${sum}</div>
      ${slip.err ? `<p class="err">${esc(slip.err)}</p>` : ""}
      <button class="btn btn--primary btn--block mk-go" data-go ${ok && !slip.busy ? "" : "disabled"}>${slip.busy ? "…" : cta}</button>
      <p class="mk-slip__foot muted">Your bet moves the price, so big bets average higher. If someone trades first, the fill can differ a little.</p>`;
  }

  async function submit() {
    const m = d.markets.find((x) => x.id === slip.mid);
    const body = { market: slip.mid, car: slip.car, side: slip.side };
    if (slip.side === "buy") Object.assign(body, { coins: Number(slip.amount) });
    else {
      const held = m.mine && m.mine[slip.car] ? m.mine[slip.car].sh : 0;
      Object.assign(body, { shares: Number(slip.amount) >= held - 0.05 ? "all" : Number(slip.amount) });
    }
    const submitted = slip;
    slip.busy = true; slip.err = ""; paintSlip(true);
    try {
      const r = await api("/api/markets/trade", body);
      if (slip !== submitted) return;
      const t = r.trade;
      C.toast(t.side === "buy" ? `Bought ${t.shares.toFixed(1)} shares of ${plain(t.car)} at ${cents(t.price)}¢` : `Sold ${t.shares.toFixed(1)} shares for ${fmtC(t.coins)} coins`);
      closeSlip();
      await load();
    } catch (e) {
      if (slip === submitted) { slip.busy = false; slip.err = e.message; paintSlip(); }
    }
  }

  host.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a=close]"); if (a) return closeSlip();
    const s = e.target.closest("[data-side]");
    if (s && !s.disabled) {
      const m = d.markets.find((x) => x.id === slip.mid);
      const held = m.mine && m.mine[slip.car] ? m.mine[slip.car].sh : 0;
      slip.side = s.dataset.side; slip.amount = slip.side === "sell" ? r1(held) : Math.min(100, Math.floor(d.wallet.cash)); slip.err = "";
      return paintSlip();
    }
    const c = e.target.closest("[data-amt]"); if (c) { slip.amount = Number(c.dataset.amt); slip.err = ""; return paintSlip(); }
    if (e.target.closest("[data-go]")) submit();
  });
  host.addEventListener("input", (e) => { if (e.target.matches("[data-input]")) { slip.amount = e.target.value; paintSlip(true); } });
  host.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-input]")) { e.preventDefault(); const b = host.querySelector("[data-go]"); if (b && !b.disabled) submit(); } if (e.key === "Escape") closeSlip(); });

  main.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-buy]"); if (b) return openSlip(b.dataset.mid, b.dataset.buy, "buy");
    const s = e.target.closest("[data-sell]"); if (s) return openSlip(s.dataset.mid, s.dataset.sell, "sell");
    const bx = e.target.closest("[data-box]"); if (bx) return openBox(bx.dataset.box);
    const eq = e.target.closest("[data-equip]"); if (eq) return equip(eq.dataset.equip);
    const a = e.target.closest("[data-a]"); if (!a) return;
    if (a.dataset.a === "how") { howOpen = !howOpen; local.set("pw_mk_how", "seen"); return render(); }
    if (a.dataset.a === "send") return sendCoins();
    if (a.dataset.a === "login") return openLogin(false);
    if (a.dataset.a === "signup") return openLogin(true);
    if (a.dataset.a === "reset") {
      try { await api("/api/wallet/reset", {}); C.toast(`Fresh start: ${fmtC(d.reset_to)} coins`); await load(); } catch (x) { C.toastErr(x); }
    }
  });

  let t1 = 0;
  subs.push(on("state", () => { const n = performance.now(); if (n - t1 > 900) { t1 = n; live(); } }));
  subs.push(on("auth", () => {
    if (owner !== S.auth.token) {
      owner = S.auth.token;
      closeSlip();
      d = won = null;
      sending = false;
      main.replaceChildren();
    }
    load();
  }));
  let lastLoad = 0;
  const iv = setInterval(() => {     // prices come from the server: every 3 s while a market is open
    const typing = document.activeElement && main.contains(document.activeElement) && document.activeElement.matches("input, textarea");
    const every = d && d.markets.some((m) => m.status === "open") ? 3000 : 15000;
    if (document.hidden || (slip && slip.busy) || typing || performance.now() - lastLoad < every) return;
    lastLoad = performance.now();
    load();
  }, 1000);
  await load();
  return () => { ++revision; release(); subs.forEach((f) => f()); clearInterval(iv); host.remove(); };
}
