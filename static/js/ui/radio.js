// Team radio: what each car reports to its pit and what the pit answers (server: race/radio.py).
// The live broadcast mounts one panel (desktop, right side) and, on phones, the "Radio" tab of the bottom sheet.
// Only the car being watched (S.selected: picked by the viewer or by the camera director) is heard; switch cars and its channel comes up.
// Messages arrive as S.radio entries {id, t, car, n, k, d: "d" driver | "p" pit | "b" a bot's own line, x, pr, lap, at}.
import { S, on, select, multiCar, local } from "../store.js";
import { esc, carParts } from "../fmt.js";
import * as C from "./components.js";
import { teamColor } from "./pages/common.js";

const SHOW = 7;          // rows in the panel
const TAG = { d: "DRIVER", p: "PIT", b: "BOT" };

const carOf = (m) => (S.latest && S.latest.cars.find((c) => c.id === m.car)) || null;
const nameOf = (m) => { const c = carOf(m), [o, n] = carParts(c || m.n || ""); return esc(o) + (multiCar() && n ? ` <span class="muted">${esc(n)}</span>` : ""); };
const age = (m, now) => { const s = Math.max(0, (now - m.at) / 1000); return s < 4 ? "now" : s < 90 ? Math.round(s) + "s" : Math.round(s / 60) + "m"; };

/** The messages to show: the watched car's channel only, newest on top. */
export function pick(msgs, selected, n = SHOW) {
  if (selected == null) return [];
  return msgs.filter((m) => m.car === selected).slice(-n).reverse();
}

export function rowHTML(m, now, selected) {
  const c = carOf(m), color = c ? c.color : teamColor(String(m.n || "").split("#")[0]);
  const fresh = now - m.at < 2600 ? " is-new" : "";
  return `<li class="rd rd--${m.d}${m.pr >= 2 ? " rd--u" : ""}${m.car === selected ? " is-sel" : ""}${fresh}" style="${C.teamStyle(color)}" data-id="${m.id}" data-car="${m.car}">`
    + `<i class="tick"></i><div class="rd__b"><div class="rd__m"><b>${nameOf(m)}</b><span class="rd__tag">${TAG[m.d] || ""}</span>`
    + `<span class="rd__t">${m.lap ? "L" + m.lap + " · " : ""}${age(m, now)}</span></div><p class="rd__x">${esc(m.x)}</p></div></li>`;
}

/** The list for the phone sheet (and anywhere else that wants plain rows). */
export function listHTML() {
  const now = performance.now();
  const rows = pick(S.radio, S.selected, 12);
  return rows.length ? `<ul class="rdlist">${rows.map((m) => rowHTML(m, now, S.selected)).join("")}</ul>` : `<div class="empty">${S.selected == null ? "Pick a car to hear its team radio." : "Team radio for the car you're watching shows up here during the race."}</div>`;
}

const WAVE = Array.from({ length: 9 }, (_, i) => `<i style="--i:${i}"></i>`).join("");

/** Mount the panel into `host` (a .bc__radio glass element). Returns {paint, dispose}. */
export function mountRadio(host) {
  let min = local.get("pw_radio") === "min", lastId = 0, talkUntil = 0, html = "";
  host.innerHTML = `<div class="rdp__h"><span class="rdp__w" aria-hidden="true">${WAVE}</span><span class="label">Team radio</span><span class="rdp__n"></span><button class="btn btn--icon rdp__c" aria-label="Collapse team radio" aria-expanded="true"></button></div><ul class="rdp__l" aria-live="off"></ul>`;
  const list = host.querySelector(".rdp__l"), btn = host.querySelector(".rdp__c"), cnt = host.querySelector(".rdp__n");
  const chev = () => { if (!btn._i) { btn.innerHTML = C.icon.chevronD; btn._i = 1; } btn.setAttribute("aria-expanded", String(!min)); btn.setAttribute("aria-label", min ? "Expand team radio" : "Collapse team radio"); };
  btn.addEventListener("click", () => { min = !min; local.set("pw_radio", min ? "min" : null); paint(true); });
  host.querySelector(".rdp__h").addEventListener("dblclick", () => btn.click());
  list.addEventListener("click", (e) => { const r = e.target.closest("[data-car]"); if (r) select(+r.dataset.car, "user"); });

  function paint(force) {
    const now = performance.now(), hud = !!S.latest;
    const msgs = S.selected == null ? [] : S.radio.filter((m) => m.car === S.selected), top = msgs[msgs.length - 1];
    host.hidden = !hud || !msgs.length;
    if (host.hidden) return;
    if (top && top.id !== lastId) { lastId = top.id; if (now - top.at < 2600) { talkUntil = now + 2600; host.classList.remove("is-talk"); void host.offsetWidth; } }   // (switching cars shows its old lines without the "talking" pulse)
    host.classList.toggle("is-talk", now < talkUntil);
    host.classList.toggle("is-min", min);
    cnt.textContent = min && top ? `${top.n || ""}: ${top.x}` : "";
    chev();
    const rows = min ? [] : pick(msgs, S.selected);
    const next = rows.map((m) => rowHTML(m, now, S.selected)).join("");
    if (next !== html) { list.innerHTML = next; html = next; }
    fit();
  }
  // never overlap the selected-car card (bottom right): keep only the rows that fit between the panel and the card
  function fit() {
    if (min || host.hidden) { host.style.visibility = ""; return; }
    const card = host.parentElement && host.parentElement.querySelector(".bc__card");
    const cardTop = card && !card.hidden && card.offsetParent ? card.getBoundingClientRect().top : innerHeight - 28;
    const room = cardTop - 12 - host.getBoundingClientRect().top - host.querySelector(".rdp__h").offsetHeight;
    const rows = [...list.children];
    rows.forEach((r) => { r.hidden = false; });
    let used = 0;
    for (const r of rows) { used += r.offsetHeight; if (used > room) r.hidden = true; }
    host.style.visibility = room < 50 ? "hidden" : "";   // not even one row fits: stay out of the way
  }
  const off = on("radio", () => paint());
  const off2 = on("select", () => paint());
  const iv = setInterval(paint, 1000);
  paint();
  return { paint, dispose() { off(); off2(); clearInterval(iv); } };
}
