import { anthemCue, musicLevel } from "./model.js";
import { gainN } from "./synth.js";
import { playAnthem } from "./anthem.js";

// Abstraction, CC0. See static/assets/music/README.md. Start at a different place each visit.
const ROTATION = [
  "never-miss", "ludum-dare-30-04", "sketchbook-2025-12-11", "sketchbook-2024-10-14",
  "schmoovin", "crushing-it", "cloak-of-darkness", "sketchbook-2024-12-21",
  "sketchbook-2024-02-07", "alley-cat", "sketchbook-2024-08-01", "heart-shaped", "freefall",
];
const VICTORY = "vgma-challenge-06";
const LEVELS = [0.32, 0.44, 0.52, 0.6, 0.72, 0.85];

export class BroadcastMusic {
  constructor({ ctx, buses }, host, getProfile) {
    this.ctx = ctx;
    this.host = host;
    this.getProfile = getProfile;
    this.out = gainN(ctx, 0);
    this.out.connect(buses.music);
    this.index = Math.floor(Math.random() * ROTATION.length);
    this.next = 0;
  }

  // Loop on the audio clock until the next track has decoded, even on a slow connection.
  async load(track) {
    const request = this.pending = new AbortController();
    const { ctx } = this;
    try {
      const response = await fetch("/assets/music/" + track + ".mp3", { signal: request.signal });
      if (!response.ok) throw new Error(response.status);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (request.signal.aborted) return;
      if (this.local) this.fadeOut(2);
      const t = ctx.currentTime, source = ctx.createBufferSource(), gain = gainN(ctx, 0);
      source.buffer = buffer;
      source.loop = true;
      source.connect(gain);
      gain.connect(this.out);
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(1, t + 2);
      source.start(t);
      this.local = { source, gain };
      this.next = track === VICTORY ? Infinity : t + buffer.duration * Math.ceil(55 / buffer.duration) - 2;
    } catch {
      if (!request.signal.aborted) this.next = ctx.currentTime + 5;
    } finally {
      if (this.pending === request) this.pending = null;
    }
  }

  fadeOut(seconds) {
    // If a mute or the flag interrupts a crossfade, stop its outgoing source too.
    this.fading?.stop();
    this.fading = null;
    if (!this.local) return;
    const { source, gain } = this.local, t = this.ctx.currentTime;
    const value = gain.gain.value;
    gain.gain.cancelScheduledValues(t);
    gain.gain.setValueAtTime(value, t);
    gain.gain.linearRampToValueAtTime(0, t + seconds);
    this.fading = source;
    source.onended = () => { if (this.fading === source) this.fading = null; };
    source.stop(t + seconds);
    this.local = null;
  }

  reset(seconds = 0) {
    this.pending?.abort();
    this.pending = null;
    this.fadeOut(seconds);
    this.team?.dispose();
    this.team = this.candidate = null;
    this.next = 0;
    this.finish = false;
  }

  update(s, now, length, volume, onboard = false) {
    const cue = anthemCue(s, length);
    const key = cue && s.race.race_id + "/" + cue.owner;
    if (this.finish && (!cue?.play || key !== this.candidate.key)) this.reset(0.15);
    if (!cue) this.candidate = null;
    else if (key !== this.candidate?.key) {
      // A late profile response can only update its own candidate, never a new leader.
      const candidate = this.candidate = { key };
      this.getProfile(cue.owner).then(({ anthem }) => {
        const url = new URL(anthem);
        candidate.src = url.protocol === "https:" && !url.username && !url.password ? url.href : null;
      }).catch(() => { candidate.src = null; });
    }

    // Ease out over the end of the results window before the next session takes over.
    const r = s?.race;
    const remaining = r?.phase === "results" ? r.results_at + r.results_s - now : Infinity;
    const fade = remaining < 3 ? Math.max(0, remaining / 3) : 1;
    const level = cue?.play ? 5 : musicLevel(s, now);
    // Give the onboard engine and rain more room. Keep the podium and
    // winner's anthem at the user's chosen level, even after a camera cut.
    const rain = Math.round((s?.weather?.rain || 0) * 10) / 10;
    const room = level === 5 ? 1 : (onboard ? 0.68 : 1) * (1 - 0.22 * rain);
    const gain = LEVELS[level] * fade * room;
    if (gain !== this.gain) {
      this.gain = gain;
      this.out.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.4);
    }
    if (cue?.play) {
      if (!this.finish) {
        this.pending?.abort();
        this.pending = null;
        this.fadeOut(3);
        this.finish = true;
        this.next = 0;
      }
      if (s.race.flag || s.race.phase === "results") {
        this.fading?.stop();
        this.fading = null;
      }
      const c = this.candidate;
      if (c.src === undefined) return; // waiting for the profile, keep the regular rotation out
      if (c.src) {
        this.team ??= playAnthem(c.src, this.host, () => {
          c.src = null;
          this.team.dispose();
          this.team = null;
        });
        this.team.mix(volume * fade);
        return;
      }
    }
    // Let the current loop finish the sector instead of fetching a song for just a few seconds.
    if (cue && this.local) return;
    if (!this.pending && this.ctx.currentTime >= this.next) {
      this.load(this.finish ? VICTORY : ROTATION[this.index++ % ROTATION.length]);
    }
  }

  dispose() {
    this.reset();
    this.out.disconnect();
  }
}
