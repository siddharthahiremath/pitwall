// Race forecasts guide the empty market. After the first fill only trades and retirements
// move the book. The model remains available as a separate comparison.
import { appendQuote, paintChart, points } from "./market-chart.js";
import { S, on, emit, local } from "../../store.js";
import { api, want } from "../../net.js";
import * as C from "../components.js";
import { esc, carParts, carLabel as plain, at, until } from "../../fmt.js";
import { page } from "./common.js";
import { openLogin } from "../account.js";

const MOBILE = matchMedia("(max-width: 760px)");
const fmtC = (n) => Math.round(n).toLocaleString();
const label = (car) => { const [o, n] = carParts(car); return `<span>${esc(o)}</span>${n ? ` <span class="muted">${esc(n)}</span>` : ""}`; };
const ago = (t) => { const s = Math.max(0, Date.now() / 1000 - t); return s < 60 ? "just now" : s < 3600 ? Math.round(s / 60) + " min ago" : Math.round(s / 3600) + " h ago"; };
const STD_SW = { grass: ["#1f4a26"], asphalt: "#353941", kerb: ["#e0262f"] };   // the standard map's colours (map2d.js)
const outc = (m, car) => m.outcomes.find((o) => o.car === car) || {};

// LMSR maths for one car at price pi with liquidity b (mirrors markets/book.py). Prices of the other cars scale
// together, so one car's price is all a quote needs.
const lmsr = {
  cost(pi, d, b) { if (pi === 1 || !d) return d; const x = d / b; return x > 0 ? b * (x + Math.log(pi + (1 - pi) * Math.exp(-x))) : b * Math.log(1 - pi + pi * Math.exp(x)); },
  shares(pi, c, b) { if (c <= 0 || pi <= 0) return 0; const y = c / b; return b * (y + Math.log((1 - Math.exp(-y) * (1 - pi)) / pi)); },
  after(pi, d, b) { return pi === 1 ? 1 : pi / (pi + (1 - pi) * Math.exp(-d / b)); },
};
/** Coins you'd get selling `sh` shares now (closed or pre-LMSR markets: last price). */
const sellValue = (m, pi, sh) => (m.liquidity && m.status === "open" ? -lmsr.cost(pi, -sh, m.liquidity) : sh * pi);

export async function mount(el) {
  const release = want();               // the live state (the race moves on; prices come from the server)
  const main = page(el, `<div class="empty"><div class="skeleton" style="height:16px;width:200px;margin:0 auto"></div></div>`);
  let d = null, book = null, slip = null, won = null, howOpen = !S.auth.user && local.get("pw_mk_how") !== "seen";
  const views = new Map();
  const hist = new Map();               // market id -> timestamped prices and forecasts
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
    for (const id of hist.keys()) {
      if (!d.markets.some(m => m.id === id)) { hist.delete(id); views.delete(id); }
    }
    for (const m of d.markets) appendQuote(hist.get(m.id), m);
    syncTheme();
    render();
  }

  function viewFor(m) {
    if (!views.has(m.id)) views.set(m.id, { range: 0, car: "", query: "" });
    return views.get(m.id);
  }
  function replaceContent(el, html) {
    if (el._html === html) return;
    el.innerHTML = html;
    el._html = html;
  }

  function render() {
    if (!d) return;
    const me = S.auth.user, w = d.wallet;
    const rank = me ? d.leaderboard.findIndex(r => r.user === me) + 1 : 0;
    if (!main.querySelector("[data-markets]")) {
      main.innerHTML = `
        <div class="title mk-title"><h1>Markets</h1><div data-jump></div>
          <button class="btn btn--ghost btn--sm" data-a="how">How it works</button></div>
        <div data-how></div>
        <div class="mk-grid">
          <div class="mk-wallet" data-wallet></div>
          <div class="stack" data-markets></div>
          <aside class="stack mk-side">
            <div data-positions></div>
            ${me ? send() : ""}
            <div class="stack" data-community></div>
          </aside>
        </div>`;
    }
    const howBtn = main.querySelector("[data-a=how]");
    howBtn.setAttribute("aria-expanded", howOpen);
    howBtn.textContent = howOpen ? "Hide rules" : "How it works";
    replaceContent(main.querySelector("[data-how]"), howOpen ? how() : "");
    replaceContent(main.querySelector("[data-wallet]"), wallet(w, rank));
    replaceContent(main.querySelector("[data-jump]"), d.markets.length > 1 ? d.markets.map(m =>
      `<button data-jump-to="${esc(m.id)}">${marketName(m)}</button>`).join("") : "");
    const list = main.querySelector("[data-markets]");
    if (!d.markets.length) replaceContent(list, empty());
    else {
      // Preserve search, scroll and keyboard focus while prices update.
      replaceContent(list, d.markets.map(card).join(""));
      for (const [i, m] of d.markets.entries()) {
        const box = list.children[i], view = viewFor(m);
        const search = box.querySelector("[data-search]");
        if (search.value !== view.query) search.value = view.query;
        box.querySelector("[data-volume]").textContent = `${fmtC(m.volume)} coins traded`;
        draw(box, m);
      }
    }
    const draft = main.querySelector("[data-transfer]");
    if (draft && w) previewTransfer(draft);
    replaceContent(main.querySelector("[data-positions]"), me ? `<section class="card"><h2 class="card__h">Your bets<small>${w?.open.length ? w.open.length + " open" : ""}</small></h2><div data-mine>${mine()}</div></section>` : "");
    replaceContent(main.querySelector("[data-community]"), `
      <section class="card"><h2 class="card__h">Leaderboard<small>net worth</small></h2>${board()}</section>
      ${me && w && d.boxes ? `<section class="card"><h2 class="card__h">Boxes<small>map themes</small></h2>${boxes(w)}</section>` : ""}
      ${book?.hall?.length ? `<section class="card"><h2 class="card__h">Hall of fame<small>season ${book.hall[0].season}</small></h2>${hall()}</section>` : ""}
      <section class="card"><h2 class="card__h">Latest trades</h2>${trades()}</section>
      ${d.settled.length ? `<section class="card"><h2 class="card__h">Results</h2>${results()}</section>` : ""}`);
    if (slip) paintSlip();
  }

  const how = () => `<section class="mk-how">
    <b>Trade with play coins.</b> A 34¢ price implies a 34% chance. A winning share pays 1 coin, other shares pay 0.
    Prices follow the race forecast until the first trade. Then buys raise the price and sells lower it. Retired cars drop out.
    <p>Sell any time before trading closes. Start with ${fmtC(d.start)} coins. Below ${fmtC(d.reset_to)} net worth, you can reset to ${fmtC(d.reset_to)}.</p>
  </section>`;

  function wallet(w, rank) {
    if (!S.auth.user) return `<div class="mk-cta"><div><b>Everyone starts with ${fmtC(d.start)} coins.</b><span class="muted">Log in to trade.</span></div>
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

  const marketName = m => m.kind === "race_b" ? "F2 race" : m.kind === "pole" ? "Qualifying" : "F1 race";

  function card(m) {
    const kind = m.kind === "pole" ? "Qualifying · #1 cars" : `${marketName(m)} · ${m.info.laps || 50} laps`;
    return `<section class="card mk-card" data-m="${esc(m.id)}">
      <header class="mk-card__h">
        <div><h2 tabindex="-1">${esc(m.title)}</h2>
          <div class="mk-card__meta muted">${status(m)} ${kind}<span data-volume></span></div></div>
        <div class="mk-range" role="group" aria-label="Chart period">
          ${[[60,"1m"],[300,"5m"],[0,"All"]].map(([n,t])=>`<button data-range="${n}">${t}</button>`).join("")}
        </div>
      </header>
      ${m.status === "closed" ? '<p class="mk-note">Trading closed. Waiting for the result.</p>' : ""}
      <div class="mk-chart" data-chart></div>
      <div class="mk-columns">
        <label>${searchIcon}<input type="search" data-search aria-label="Find a car in ${esc(m.title)}" placeholder="Find a car" autocomplete="off" autocapitalize="none"></label>
        <span>Since open</span><span>Forecast</span><span>${m.status === "open" ? "Buy price" : "Last price"}</span>
      </div>
      <div class="mk-rows" role="region" aria-label="${esc(m.title)} · all cars" data-rows tabindex="0"></div>
    </section>`;
  }

  const searchIcon = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/></svg>';
  const carIcon = `<svg class="mk-car" viewBox="0 0 80 28" aria-hidden="true">
    <path fill="currentColor" d="M1 5h11v3l13 2 7-7h6l2 7h8l4 3 18 3 2 3h7v4H8v-6L5 13H1z"/>
    <path d="M40 9q3-10 10 0z" fill="var(--text)"/>
    <path d="M21 19l12-6h11l-6 6zm9-14h5v3h-7" fill="#080b11" opacity=".7"/>
    <g fill="#11151c" stroke="#87909e" stroke-width="1.5"><circle cx="15" cy="18" r="8.5"/><circle cx="60" cy="19" r="7.5"/></g>
    <g fill="#535d70"><circle cx="15" cy="18" r="4"/><circle cx="60" cy="19" r="3.5"/></g></svg>`;

  function draw(box, m) {
    const view = viewFor(m), h = hist.get(m.id);
    const rows = m.outcomes.filter(o => !o.out || m.winner === o.car).sort((a, b) => b.p - a.p);
    if (!rows.some(o => o.car === view.car)) view.car = "";
    for (const button of box.querySelectorAll("[data-range]")) {
      button.setAttribute("aria-pressed", +button.dataset.range === view.range);
    }
    paintChart(box.querySelector("[data-chart]"), h, rows, view);
    const query = view.query.toLowerCase().replace(/[ #]/g, "");
    const open = m.status === "open";
    const html = rows.filter(o => o.car.toLowerCase().replace("#", "").includes(query)).map(o => {
      const mine = m.mine?.[o.car];
      const delta = o.p0 == null ? null : Math.round((o.p - o.p0) * 10000) / 100;
      const change = delta == null ? "—" : `${delta > 0 ? "+" : ""}${delta.toFixed(2)}¢`;
      const movement = `<small class="mk-change ${delta > 0 ? "good" : delta < 0 ? "bad" : "muted"}" title="Price change since opening">${change}</small>`;
      return `<div class="mk-row" style="${C.teamStyle(o.color)}">
        <button class="mk-select" data-plot="${esc(o.car)}" aria-pressed="${o.car === view.car}" aria-label="Chart ${esc(plain(o.car))}">
          ${carIcon}<span class="mk-row__n"><b>${label(o.car)}</b>${delta ? movement : ""}${mine ? `<small>${mine.sh.toFixed(1)} shares</small>` : ""}</span>
        </button>
        ${movement}
        <span class="mk-forecast">${o.forecast == null ? "—" : esc(points(o.forecast)) + "%"}</span>
        ${open ? `<button class="btn btn--sm mk-buy" data-buy="${esc(o.car)}" data-mid="${esc(m.id)}" aria-label="Buy ${esc(plain(o.car))} at ${esc(points(o.p))} cents">Buy ${esc(points(o.p))}¢</button>`
          : `<span class="mk-row__end">${esc(points(o.p))}¢</span>`}
      </div>`;
    }).join("");
    const el = box.querySelector("[data-rows]");
    const active = el.contains(document.activeElement) ? document.activeElement.dataset : null;
    replaceContent(el, html || `<div class="empty mk-small">${query ? "No matching cars" : "No cars still running"}</div>`);
    if (active?.plot || active?.buy) {
      el.querySelector(active.plot ? `[data-plot="${CSS.escape(active.plot)}"]` : `[data-buy="${CSS.escape(active.buy)}"]`)?.focus({preventScroll:true});
    }
  }

  function marketFor(box) {
    return d.markets.find(m => m.id === box.dataset.m);
  }
  main.addEventListener("input", e => {
    if (!e.target.matches("[data-search]")) return;
    const box = e.target.closest("[data-m]"), m = marketFor(box);
    viewFor(m).query = e.target.value;
    box.querySelector("[data-rows]").scrollTop = 0;
    draw(box, m);
  });
  function jumpTo(box) {
    box.querySelector("h2").focus({preventScroll:true});
    box.scrollIntoView({block:"start"});
  }
  main.addEventListener("click", e => {
    const jump = e.target.closest("[data-jump-to]");
    if (jump) return jumpTo(main.querySelector(`[data-m="${CSS.escape(jump.dataset.jumpTo)}"]`));
    const btn = e.target.closest("[data-range],[data-plot]");
    if (!btn) return;
    const box = btn.closest("[data-m]"), m = marketFor(box), view = viewFor(m);
    if (btn.hasAttribute("data-range")) view.range = +btn.dataset.range;
    else view.car = view.car === btn.dataset.plot ? "" : btn.dataset.plot;
    draw(box, m);
    if (btn.hasAttribute("data-plot")) {
      if (box.getBoundingClientRect().top < 64) jumpTo(box);
      box.querySelector(".mk-plot")?.focus({preventScroll:true});
    }
  });

  function mine() {
    const w = d.wallet;
    if (!w) return "";
    const open = w.open.map((o) => {
      const m = d.markets.find((x) => x.id === o.market);
      const val = o.value, pl = val - o.cost;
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
    ? `<ul class="mk-feed">${d.recent.slice(0, 8).map((t) => `<li><b>${esc(t.user)}</b> ${t.side === "buy" ? "bought" : "sold"} ${t.shares >= 10 ? Math.round(t.shares) : t.shares.toFixed(1)} of ${esc(plain(t.car))} at ${esc(points(t.price))}¢<small>${ago(t.t)}</small></li>`).join("")}</ul>`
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
  host.className = "mk-slip";
  host.setAttribute("role", "dialog");
  host.setAttribute("aria-label", "Trade shares");
  host.hidden = true;
  document.body.append(host);

  const coins = n => n.toLocaleString(undefined, {maximumFractionDigits: 2});
  const price = n => esc(points(n)) + "¢";
  const maxDrift = .02; // reject a worse average execution beyond 2% of the preview
  const heldIn = (m, car) => m.mine?.[car]?.sh || 0;

  function openSlip(mid, car, side) {
    if (!S.auth.user) { C.toast(`Log in to trade. You start with ${fmtC(d.start)} coins.`); return openLogin(false); }
    const m = d.markets.find(x => x.id === mid);
    if (!m || !d.wallet || m.status !== "open" || slip?.busy) return;
    slip = { mid, car, side, amount: side === "sell" ? heldIn(m, car) : Math.min(100, d.wallet.cash), err: "" };
    host.hidden = false;
    paintSlip();
    if (!MOBILE.matches) host.querySelector("[data-input]")?.select();
    else host.querySelector("[data-a=close]")?.focus({preventScroll:true});
  }
  function closeSlip() {
    if (slip && host.contains(document.activeElement)) {
      const mid = CSS.escape(slip.mid), car = CSS.escape(slip.car);
      main.querySelector(`[data-mid="${mid}"][data-${slip.side}="${car}"]`)?.focus({ preventScroll: true });
    }
    slip = null;
    host.hidden = true;
    host.innerHTML = "";
  }

  function paintSlip() {
    const m = d && slip && d.markets.find(x => x.id === slip.mid);
    if (!m || !d.wallet || !S.auth.user) return closeSlip();
    const o = outc(m, slip.car);
    if (!o.car || o.out || m.status !== "open") {
      C.toast(o.out ? `${plain(slip.car)} is out of the race` : "Trading closed");
      return closeSlip();
    }
    const buy = slip.side === "buy", held = heldIn(m, slip.car);
    const max = buy ? d.wallet.cash : held, unit = buy ? "Coins" : "Shares";
    if (!host.querySelector("[data-sum]") || max !== slip.max || held !== slip.held) {
      slip.max = max;
      slip.held = held;
      const presets = buy ? [10, 50, 100, 250].filter(n => n < max).map(n => [n, n])
        : [.25, .5, .75].map(f => [+(f * held).toFixed(4), 100 * f + "%"]);
      presets.push([max, buy ? "Max" : "All"]);
      host.style.setProperty("--team", o.color || "var(--text)");
      host.innerHTML = `<div class="mk-slip__h">${carIcon}<div><b>${label(slip.car)}</b><small>${esc(m.title)}</small></div>
          <span class="sp"></span><button class="btn btn--icon" data-a="close" aria-label="Close order">${C.icon.close}</button></div>
        <div class="seg mk-slip__side"><button data-side="buy" aria-pressed="${buy}" class="${buy ? "on" : ""}">Buy</button>
          <button data-side="sell" aria-pressed="${!buy}" class="${buy ? "" : "on"}" ${held > 0 ? "" : "disabled"}>Sell${held ? " (" + held.toFixed(1) + ")" : ""}</button></div>
        <label class="mk-amt"><span>${unit}<small class="muted">${coins(max)} available</small></span>
          <input class="input" type="number" inputmode="decimal" min="0" max="${max}" step="${buy ? .01 : .0001}" value="${Number(slip.amount) || ""}" data-input></label>
        <input type="range" min="0" max="1000" step="1" data-size aria-label="${unit} to ${buy ? "spend" : "sell"}">
        <div class="mk-chips">${presets.map(([v, name]) => `<button class="chip-btn" data-amt="${v}">${name}</button>`).join("")}</div>
        <div class="mk-sum" data-sum></div>
        <p role="alert" class="err" hidden></p>
        <button class="btn btn--primary btn--block mk-go" data-go></button>
        <p class="mk-slip__foot muted">If the average price gets more than ${maxDrift * 100}% worse, the order cancels.</p>`;
    }
    const a = Number(slip.amount), p = o.p, b = m.liquidity;
    const invalid = !Number.isFinite(a) || a <= 0 ? "Enter " + unit.toLowerCase()
      : a > max ? (buy ? "Not enough coins" : "Not enough shares")
      : buy && a < 1 ? "Minimum 1 coin"
      : host.querySelector("[data-input]").validity.stepMismatch ? (buy ? "Use up to 2 decimals" : "Use up to 4 decimals")
      : !b || p <= 0 ? "Price unavailable" : "";
    const amount = invalid ? 0 : a;
    const sh = buy ? lmsr.shares(p, amount, b) : amount;
    const value = buy ? amount : Math.round(sellValue(m, p, sh) * 100) / 100;
    const avg = sh ? value / sh : p, next = sh ? lmsr.after(p, buy ? sh : -sh, b) : p;
    const net = buy ? sh - value : value - (held ? m.mine[slip.car].cost * sh / held : 0);
    slip.limit = avg * (buy ? 1 + maxDrift : 1 - maxDrift);
    const slider = host.querySelector("[data-size]");
    // A cubic scale gives small stakes room even with a five-figure wallet.
    const fraction = max ? Math.min(1, Math.max(0, a / max)) : 0;
    if (slip.track == null) slider.value = Math.round(1000 * (buy ? Math.cbrt(fraction) : fraction));
    else slider.value = slip.track;
    slider.setAttribute("aria-valuetext", `${amount} ${unit.toLowerCase()}`);
    slider.style.setProperty("--fill", slider.value / 10 + "%");
    for (const btn of host.querySelectorAll("[data-amt]")) btn.setAttribute("aria-pressed", +btn.dataset.amt === a);
    const low = Math.min(p, next), high = Math.max(p, next);
    const result = buy ? (m.kind === "pole" ? "Payout for pole" : "Payout if it wins") : "Receive now";
    host.querySelector("[data-sum]").innerHTML = `
      <div class="mk-impact">
        <span>Market now<b>${price(p)}</b></span><span>Average price<b>${price(avg)}</b></span><span>After order<b>${price(next)}</b></span>
      </div>
      <div class="mk-depth" aria-hidden="true" style="--low:${low*100}%;--high:${high*100}%;--avg:${avg*100}%"></div>
      <div class="mk-sum__line"><span>${buy ? "You get" : "You sell"}</span><b>${sh.toFixed(1)} shares</b></div>
      <div class="mk-sum__line mk-payout"><span>${result}</span><b>${coins(buy ? sh : value)} coins</b></div>
      <div class="mk-sum__line"><span>${buy ? "Profit if correct" : "Realized return"}</span><b class="${net >= 0 ? "good" : "bad"}">${net > 0 ? "+" : ""}${coins(net)} coins</b></div>
      ${buy ? `<div class="mk-sum__line muted"><span>Loss if wrong</span><span>${coins(value)} coins</span></div>` : ""}`;
    const err = host.querySelector(".err");
    err.hidden = !slip.err;
    err.textContent = slip.err;
    for (const el of host.querySelectorAll("input, [data-amt], [data-side]")) {
      el.disabled = !!slip.busy || (el.dataset.side === "sell" && !held) || (el === slider && !max);
    }
    const go = host.querySelector("[data-go]");
    go.disabled = !!(invalid || slip.busy || !value);
    go.textContent = slip.busy ? "Sending…" : invalid || (!value ? "Sale rounds to zero" : buy
      ? `Buy ${plain(slip.car)} for ${coins(a)} coin${a === 1 ? "" : "s"}`
      : `Sell ${sh.toFixed(1)} shares for ${coins(value)} coins`);
  }

  function sizeOrder(amount, track) {
    slip.track = track;
    slip.amount = amount;
    slip.err = "";
    host.querySelector("[data-input]").value = amount || "";
    paintSlip();
  }

  async function submit() {
    const m = d.markets.find((x) => x.id === slip.mid);
    if (slip.busy || host.querySelector("[data-go]").disabled) return;
    const body = { market: slip.mid, car: slip.car, side: slip.side, limit: slip.limit };
    if (slip.side === "buy") Object.assign(body, { coins: Number(slip.amount) });
    else {
      const held = heldIn(m, slip.car);
      Object.assign(body, { shares: Number(slip.amount) === held ? "all" : Number(slip.amount) });
    }
    const submitted = slip;
    slip.busy = true; slip.err = ""; paintSlip();
    try {
      const r = await api("/api/markets/trade", body);
      if (slip !== submitted) return;
      const t = r.trade;
      C.toast(t.side === "buy" ? `Bought ${t.shares.toFixed(1)} shares of ${plain(t.car)} at ${points(t.price)}¢` : `Sold ${t.shares.toFixed(1)} shares for ${fmtC(t.coins)} coins`);
      closeSlip();
      await load();
    } catch (e) {
      if (slip === submitted) { slip.busy = false; slip.err = e.message; paintSlip(); }
    }
  }

  host.addEventListener("click", (e) => {
    const a = e.target.closest("[data-a=close]"); if (a) return closeSlip();
    const s = e.target.closest("[data-side]");
    if (s && !s.disabled && slip.side !== s.dataset.side) return openSlip(slip.mid, slip.car, s.dataset.side);
    const c = e.target.closest("[data-amt]");
    if (c) return sizeOrder(Number(c.dataset.amt));
    if (e.target.closest("[data-go]")) submit();
  });
  host.addEventListener("input", e => {
    if (e.target.matches("[data-size]")) {
      const f = e.target.valueAsNumber / 1000;
      const amount = slip.side === "buy" ? Math.max(1, +(f ** 3 * slip.max).toFixed(2)) : +(f * slip.max).toFixed(4);
      return sizeOrder(f === 0 ? 0 : f === 1 ? slip.max : Math.min(amount, slip.max), e.target.value);
    }
    if (e.target.matches("[data-input]")) { slip.track = null; slip.amount = e.target.value; slip.err = ""; paintSlip(); }
  });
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

  subs.push(on("auth", () => {
    if (owner !== S.auth.token) {
      owner = S.auth.token;
      closeSlip();
      d = won = null;
      views.clear(); hist.clear();
      sending = false;
      main.replaceChildren();
    }
    load();
  }));
  // Redraw the axes on rotation, even for markets that have stopped trading.
  const resize = new ResizeObserver(() => {
    if (d) main.querySelectorAll("[data-m]").forEach(box => {
      const m = marketFor(box);
      if (m && hist.has(m.id)) draw(box, m);
    });
  });
  resize.observe(main);
  let lastLoad = 0;
  const iv = setInterval(() => {     // prices come from the server: every 3 s while a market is open
    const every = d && d.markets.some((m) => m.status === "open") ? 3000 : 15000;
    if (document.hidden || (slip && slip.busy) || performance.now() - lastLoad < every) return;
    lastLoad = performance.now();
    load();
  }, 1000);
  await load();
  return () => { ++revision; resize.disconnect(); release(); subs.forEach((f) => f()); clearInterval(iv); host.remove(); };
}
