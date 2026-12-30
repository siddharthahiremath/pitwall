// Sign in with Google (Google Identity Services): verifies accounts, one Google account per Pitwall account.
// The server says whether it's on (/api/auth/config); the button hands us an ID token ("credential") that the
// server checks with Google. We never see a password, and the server stores the verified email and hashed Google account ID.
import { api } from "../net.js";

let cfg = null, gis = null;

export async function authConfig() {
  if (cfg) return cfg;
  try {
    const config = await api("/api/auth/config");
    if (!("google_client_id" in config)) throw new Error("Invalid sign-in settings");
    cfg = config;
  } catch (error) {
    if (error.status === 404) return { google_client_id: null, google_signup_only: false }; // older server
    throw new Error("Couldn't load sign-in settings. Check your connection and retry.");
  }
  return cfg;
}

function loadGis() {
  if (!gis) gis = new Promise((res, rej) => {
    if (window.google?.accounts?.id) return res(window.google.accounts.id);
    const s = Object.assign(document.createElement("script"), { src: "https://accounts.google.com/gsi/client", async: true });
    const timeout = setTimeout(() => {
      s.remove();
      rej(new Error("Google sign-in timed out. Check your connection and retry."));
    }, 15000);
    s.onload = () => {
      clearTimeout(timeout);
      if (window.google?.accounts?.id) res(window.google.accounts.id);
      else rej(new Error("Google sign-in didn't load"));
    };
    s.onerror = () => { clearTimeout(timeout); rej(new Error("Couldn't load Google sign-in (an ad blocker?)")); };
    document.head.append(s);
  }).catch((error) => { gis = null; throw error; });
  return gis;
}

/** Draw the Google button into el; onCredential(idToken) runs after the player picks their Google account.
 *  Resolves false when Google sign-in is off on this server. */
export async function googleButton(el, onCredential, text = "signin_with") {
  const { google_client_id: id } = await authConfig();
  if (!id) return false;
  // Copies of the production site (e.g. Worker previews) share its API but are
  // not authorized Google origins. Keep any unsaved work open in this tab.
  const site = window.PITWALL_GOOGLE_ORIGIN && new URL(window.PITWALL_GOOGLE_ORIGIN);
  if (site && location.origin !== site.origin) {
    site.pathname = location.pathname;
    const link = document.createElement("a");
    link.className = "btn btn--primary";
    link.href = site.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `Open ${site.host} for Google sign-in`;
    el.replaceChildren(link);
    return true;
  }
  const g = await loadGis();
  g.initialize({ client_id: id, callback: (r) => r && r.credential && onCredential(r.credential), ux_mode: "popup", auto_select: false });
  el.innerHTML = "";
  g.renderButton(el, { theme: "filled_black", size: "large", shape: "pill", text, width: Math.min(320, el.clientWidth || 320) });
  return true;
}
