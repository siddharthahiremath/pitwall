// Individual analytics require the player's signup choice, also checked by the server.
// Preserve an earlier browser refusal even if a player signs in on a shared computer.
import { local } from "./store.js";

export function analyticsBlocked() {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === "1" || window.doNotTrack === "1") return true;
  try { return JSON.parse(localStorage.getItem("pw_consent"))?.analytics === false; }
  catch { return true; }
}

export function allowedAnthems() {
  try { return JSON.parse(local.get("pw_consent"))?.media === true; }
  catch { return false; }
}
