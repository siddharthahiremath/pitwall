// Formatting helpers shared by every page. Times are seconds; the race day runs on Pacific time.
export const TZ = "America/Los_Angeles";

export function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** Lap time: 56.083 under a minute, 1:02.345 above; an em dash when there is none. */
export function lap(t) {
  if (t == null || !isFinite(t)) return "—";
  if (t < 60) return t.toFixed(3);
  const m = Math.floor(t / 60);
  return m + ":" + (t - m * 60).toFixed(3).padStart(6, "0");
}

/** Interval in seconds: +0.42, or +1 LAP when a lap or more behind. Two decimals, so a gap that opens or closes is seen to. */
export function gap(s, laps = 0) {
  if (laps >= 1) return `+${laps} LAP${laps > 1 ? "S" : ""}`;
  if (s == null || !isFinite(s)) return "";
  s = Math.max(0, s);   // a car alongside can read a hair negative: show +0.00, not +-0.00
  return "+" + s.toFixed(s < 99.995 ? 2 : 1);
}

/** Race clock: 12:03.4 */
export function clock(t) {
  const m = Math.floor(t / 60);
  return m + ":" + (t - 60 * m).toFixed(1).padStart(4, "0");
}

/** Countdown: 49:58, or 1:02:03 with hours. Never negative. */
export function countdown(sec) {
  const t = Math.max(0, Math.ceil(sec));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60;
  return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
}

// Qualifying may start as soon as both division results arrive.
export function divisionHold(next, now) {
  if (!next?.hold_until) return "";
  return next.hold_until > now ? "Up to " + countdown(next.hold_until - now) : "Starting soon";
}

const hm = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false });
const dayFmt = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" });

const localHM = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const ZONE = (() => { try { return new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName").value; } catch { return ""; } })();
/** Epoch seconds -> the viewer's own clock time ("5:47 PM" / "17:47"), optionally with their zone ("5:47 PM PST"). */
export function at(epoch, zone = false) { return epoch == null ? "—" : localHM.format(new Date(epoch * 1000)) + (zone && ZONE ? " " + ZONE : ""); }
/** Seconds from now in words: "now", "40 s", "14 min", "1 h 12 min". */
export function until(sec) {
  const t = Math.max(0, Math.round(sec));
  if (t < 5) return "now";
  if (t < 60) return t + " s";
  const m = Math.round(t / 60);
  if (m < 60) return m + " min";
  const h = Math.floor(m / 60), r = m % 60;
  return h + " h" + (r ? " " + r + " min" : "");
}

/** Epoch seconds -> "15:30" in Pacific time (race ids are Pacific; use at() for anything a viewer reads). */
export function hhmm(epoch) { return epoch == null ? "—" : hm.format(new Date(epoch * 1000)); }
export function day(epoch) { return dayFmt.format(new Date(epoch * 1000)); }
/** "v3" -> "v3 leaderboard" */
export function seasonName(id) { return !id || id === "all" ? "All-time" : id + " leaderboard"; }
/** "2026-12-01-1530" -> "15:30" */
export function raceTime(rid) { const m = /-(\d{2})(\d{2})(\d{2})?$/.exec(rid || ""); return m ? m.slice(1).filter(Boolean).join(":") : rid; }
/** "2026-12-01-1530" -> epoch seconds of 2026-12-01 15:30 Pacific (DST-aware). */
export function raceEpoch(rid) {
  const m = /^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})(\d{2})?$/.exec(rid || "");
  if (!m) return null;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], Number(m[6] || 0)) / 1000;
  for (const off of [8, 7]) {   // PST, then PDT
    const t = guess + off * 3600;
    if (hhmm(t) === m[4] + ":" + m[5]) return t;
  }
  return guess + 8 * 3600;
}

export const kmh = (v) => Math.round((v || 0) * 3.6);
// Display units for speeds and temperatures: metric unless the viewer switches to imperial (mph, °F). Saved per browser.
let imperial = false;
try { imperial = localStorage.getItem("pw.units") === "imperial"; } catch {}
export const isImperial = () => imperial;
export function toggleUnits() { imperial = !imperial; try { localStorage.setItem("pw.units", imperial ? "imperial" : "metric"); } catch {} }
/** m/s -> whole km/h or mph, and its unit label. */
export const speed = (v) => Math.round((v || 0) * (imperial ? 2.236936 : 3.6));
export const speedUnit = () => (imperial ? "mph" : "km/h");
/** °C -> whole °C or °F, and its unit label. */
export const temp = (c) => Math.round(imperial ? c * 9 / 5 + 32 : c);
export const tempUnit = () => (imperial ? "°F" : "°C");
export const pct = (f) => Math.round(Math.max(0, Math.min(1, f || 0)) * 100);
export const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");

/** Compound -> one-letter code used by the tyre glyph. */
export function tyreCode(compound) {
  return { soft: "S", medium: "M", hard: "H", inter: "I", intermediate: "I", wet: "W" }[compound] || "M";
}
export function tyreName(compound) {
  return { S: "Soft", M: "Medium", H: "Hard", I: "Inter", W: "Wet" }[tyreCode(compound)];
}

/** "sid#3" / {owner:"sid", num:3} -> ["SID", "3"] */
export function carParts(c) {
  if (typeof c === "string") { const [o, n] = c.split("#"); return [o.toUpperCase(), n || ""]; }
  const owner = (c.owner || String(c.name || "").split("#")[0] || "").toUpperCase();
  return [owner, String(c.num ?? String(c.name || "").split("#")[1] ?? "")];
}
export function carLabel(c) { const [o, n] = carParts(c); return n ? `${o} ${n}` : o; }

/** Text colour that reads on top of a team colour. */
export function inkFor(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || "");
  if (!m) return "#0b0d12";
  const n = parseInt(m[1], 16), lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const L = 0.2126 * lin(n >> 16) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
  return L > 0.18 ? "#0b0d12" : "#ffffff";
}

/** Privacy-enhanced embed URL for a YouTube watch/share link, or null for any other media link. */
export function youtubeEmbed(src, loop = false) {
  let url;
  try { url = new URL(src); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  const host = url.hostname.replace(/^(www|m|music)\./, "");
  const path = url.pathname.split("/");
  const id = host === "youtu.be" ? path[1]
    : host === "youtube.com" || host === "youtube-nocookie.com"
      ? (path[1] === "watch" ? url.searchParams.get("v") : ["shorts", "embed", "live"].includes(path[1]) ? path[2] : null)
      : null;
  if (!/^[\w-]{11}$/.test(id || "")) return null;
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1` + (loop ? `&loop=1&playlist=${id}` : "");
}

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, u) => a + (b - a) * u;
export function lerpAngle(a, b, u) { const d = ((b - a + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI; return a + d * u; }

/** What falls on the track right now, or lies on it: "Heavy rain", "Light snow", "Snow on track", or "" when neither. */
export function falling(w) {
  if (!w) return "";
  if (w.rain > 0.1) return `${w.kind === "heavy" ? "Heavy" : "Light"} ${w.snow != null ? "snow" : "rain"}`;
  return w.snow > 0.05 ? "Snow on track" : "";
}
