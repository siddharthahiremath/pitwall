// Shared bits for the site pages: team colours, page frame, sample-data note.
import { S } from "../../store.js";
import { esc } from "../../fmt.js";

const FALLBACK = ["#ff2d55", "#ffb800", "#2bd96b", "#00c2ff", "#ff6b1a", "#f425af", "#a259ff", "#d1f425", "#5ee7df", "#ff8fab"];
const known = {};
/** A team's colour: from the live cars when we have them, else a stable pick from the palette. */
export function teamColor(owner) {
  const c = S.latest && S.latest.cars.find((x) => x.owner === owner);
  if (c) known[owner] = c.color;
  if (known[owner]) return known[owner];
  if (S.teamColors && S.teamColors[owner]) return S.teamColors[owner];
  let h = 0; for (const ch of String(owner)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FALLBACK[h % FALLBACK.length];
}
export const teamApi = (owner) => { const c = S.latest && S.latest.cars.find((x) => x.owner === owner); return c ? `API v${c.api || 1}` : ""; };

export function page(el, inner) {
  el.innerHTML = `<div class="page"><main class="wrap">${inner}</main><footer class="foot"><div class="wrap">PITWALL · write a bot, race it · <a href="/discord">Discord &amp; badges</a> · <a href="/rules">Rules</a> · <a href="/docs/api/v3">API v3 docs</a>
    <span class="foot__legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/cookies">Cookies</a> · <a href="/credits">Credits</a> · <a href="/accessibility">Accessibility</a> · <a href="/privacy" data-privacy-choices>Privacy choices</a></span>
    <small class="foot__note">An independent fan project, not affiliated with Formula 1, the FIA or any team, driver or brand.</small></div></footer></div>`;
  return el.querySelector("main");
}
export const sampleNote = (on) => (on ? `<span class="sample" title="The race server doesn't serve this yet, so this page shows the fixture data from /fixtures/">Sample data</span>` : "");
export const loading = () => `<div class="empty"><div class="skeleton" style="height:16px;width:200px;margin:0 auto"></div></div>`;
export const errorBox = (e) => `<div class="empty">Couldn't load this: ${esc(e.message || e)}</div>`;
