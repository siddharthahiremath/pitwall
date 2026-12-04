// /markets : the trader-priced markets (markets/engine.py: an LMSR market maker, so every buy pushes a car's price up
// and every sell pushes it down; plus player-to-player coin transfers), shown in an embedded page.
// The embed lives at window.PITWALL_MARKET_URL (default below). It gets the player's login over postMessage, only
// ever sent to that page's origin, so it trades with the same account and the same coins as the rest of the site.
import { S, on } from "../../store.js";
import { resolveApi } from "../../net.js";
import { page } from "./common.js";
import { openLogin } from "../account.js";

const DEFAULT_MARKET_URL = "https://rapid-juniper-g5p649w-acme-4399.vercel.app/market/";

export async function mount(el) {
  const base = String(window.PITWALL_MARKET_URL || DEFAULT_MARKET_URL);
  let api = "";
  try { api = await resolveApi(); } catch {}
  const src = new URL(base, location.href);
  src.searchParams.set("api", api || location.origin);   // the race server (same origin when it serves the site)
  const origin = src.origin;
  const main = page(el, `
    <div class="mk-frame">
      <iframe src="${src.href}" title="PITWALL Markets" loading="eager" allow="clipboard-write"></iframe>
      <p class="muted mk-frame__note">Coins are fake and never real money. <a href="${src.href}" target="_blank" rel="noopener">Open the markets in their own tab ↗</a></p>
    </div>`);
  const frame = main.querySelector("iframe");
  const sendAuth = () => { try { frame.contentWindow.postMessage({ type: "pitwall-auth", token: S.auth.token || null }, origin); } catch {} };
  const onMsg = (e) => {
    if (e.origin !== origin || e.source !== frame.contentWindow) return;
    if (e.data && e.data.type === "pitwall-market-ready") sendAuth();
    if (e.data && e.data.type === "pitwall-login") openLogin(false);
  };
  window.addEventListener("message", onMsg);
  frame.addEventListener("load", sendAuth);
  const off = on("auth", sendAuth);
  return () => { window.removeEventListener("message", onMsg); off(); };
}
