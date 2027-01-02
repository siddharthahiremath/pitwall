// Team radio voice: plays the spoken clip of each radio line for the car being watched (server: race/voice.py, GET /api/radio/<id>.mp3).
// The clips are made on request by a neural voice on the server and run through a team-radio chain there; this file only fetches,
// decodes and plays them: one at a time (a queue), skipping anything older than STALE ms, ducking the rest of the sound while one plays.
// No voice installed on the server (HTTP 501) or any failure: silently nothing; it retries after a while.
import { S } from "../store.js";

// STALE covers the server making the clip (a slow line can take several seconds) plus the queue in front of it.
const STALE = 15000, MAX_Q = 4;

/** deps: { ctx, bus (GainNode for the radio), duck(on) }, prefs: the sound settings. -> { offer(msg), clear() } */
export function createRadioVoice(deps, prefs) {
  const q = [];                // { id, at, p: Promise<AudioBuffer|null> }
  let playing = null, offUntil = 0, seen = new Set();

  async function load(id) {
    try {
      const r = await fetch((S.api || "") + (S.feed || "") + "/api/radio/" + id + ".mp3", { cache: "force-cache" });
      if (r.status === 501) { offUntil = performance.now() + 120000; return null; }
      if (!r.ok) return null;
      const buf = await r.arrayBuffer();
      return await new Promise((ok) => { try { const p = deps.ctx.decodeAudioData(buf, ok, () => ok(null)); if (p && p.catch) p.catch(() => ok(null)); } catch { ok(null); } });
    } catch { return null; }
  }
  // The line belongs to the car that was being watched when it was said. A camera-director cut away from it still lets it play
  // (as on a real broadcast); the viewer picking a different car themselves drops it.
  const wanted = (e) => prefs.on && prefs.voice !== false && prefs.radio > 0 && performance.now() - e.at < STALE
    && (S.selected === e.car || S.selBy !== "user");

  function next() {
    if (playing) return;
    while (q.length) {
      const e = q.shift();
      if (!wanted(e)) continue;
      playing = e;
      e.p.then((b) => {
        if (!b || !wanted(e) || deps.ctx.state !== "running") { playing = null; return next(); }
        const src = deps.ctx.createBufferSource();
        src.buffer = b; src.connect(deps.bus);
        deps.duck(true);
        src.onended = () => { deps.duck(false); playing = null; next(); };
        src.start();
      });
      return;
    }
  }
  return {
    /** A radio message arrived (m: {id, car, ...}). Only the watched car's lines are fetched at all. */
    offer(m) {
      if (performance.now() < offUntil || seen.has(m.id) || S.selected !== m.car || !prefs.on || prefs.voice === false || prefs.radio <= 0) return;
      seen.add(m.id); if (seen.size > 200) seen = new Set([...seen].slice(-100));
      const e = { id: m.id, car: m.car, at: performance.now(), p: null };
      e.p = load(m.id);
      q.push(e);
      while (q.length > MAX_Q) q.shift();
      next();
    },
    clear() { q.length = 0; },
  };
}
