"""Team radio voices: the radio lines (race/radio.py) spoken by a neural TTS and run through a rough F1 team-radio chain.

Optional, two engines, the best one available is used automatically; with neither the server answers 501 and the client is silent.
  A  Chatterbox (expressive, zero-shot cloning; MIT) in a separate venv (data/tts/venv-cb) as a local subprocess worker
     (race/cb_worker.py, stdin/stdout only, nothing listens on a port). Per person the identity comes from a reference clip:
       - designed: Qwen3-TTS VoiceDesign (Apache-2.0, data/tts/venv-qwen, race/qwen_worker.py) invents a voice from a written
         description (accent, age, timbre; never a real person), a calm and a heated take, made once in the background (Designer).
         These lines skip the vocoder: only pace (talking sped up to radio speed with WSOLA, pauses kept but capped).
       - until then: a clip Kokoro makes for that voice, and the WORLD prosody pass below.
     Urgency -> exaggeration and cfg. Used when the worker is up and its measured time per line is under CB_MAX_SECS; until it
     has loaded (~15-60 s) lines fall back to B.
  B  Kokoro-82M (onnx, CPU) in the server's own venv: a blend of two voices per person, fast delivery, WORLD pitch work.
All get spoken-name/number rewriting and the odd stammer or "uh" (race/speech_text.py) and the radio chain below; the Kokoro-voiced
ones also WORLD prosody (race/prosody.py: wider pitch contour, higher for excited lines, tempo to a real-radio syllable rate,
question rise / statement fall, tremor).

A clip is made only when somebody asks for it (GET /api/radio/<id>.mp3, only for the watched car) on one background thread, so
the race tick is never blocked, and cached on disk by text + voice + urgency. Models live in data/tts/ (never committed).
"""
import collections
import hashlib
import importlib.util
import json
import os
import queue
import re
import subprocess
import sys
import threading
import time

import numpy as np

from race import prosody as PR
from race import speech_text as ST

SR_OUT = 16000
VERSION = "v3"
CB_MAX_SECS = 3.2                 # a Chatterbox line slower than this on average -> Kokoro is used instead


# Kokoro voices. Foreign-language voices read English with an accent (they are the "international" drivers).
DRIVERS_M = ["am_adam", "am_echo", "am_eric", "am_liam", "am_michael", "am_onyx", "am_puck", "am_fenrir",
             "bm_daniel", "bm_fable", "bm_george", "bm_lewis", "em_alex", "im_nicola", "pm_alex"]
DRIVERS_F = ["af_alloy", "af_aoede", "af_bella", "af_heart", "af_jessica", "af_kore", "af_nicole", "af_nova", "af_river", "af_sarah",
             "af_sky", "bf_alice", "bf_emma", "bf_isabella", "bf_lily", "ff_siwis"]
ENGINEERS = ["bm_george", "bm_lewis", "bm_daniel", "bm_fable", "am_michael", "am_adam", "bf_emma", "am_liam", "bm_george"]
LANG = {"b": "en-gb"}      # everything else is read as US English


def _h(*parts):
    return int.from_bytes(hashlib.sha1("|".join(map(str, parts)).encode("utf-8")).digest()[:8], "big")


def team_of(name):
    return str(name or "").split("#")[0]


class Voices:
    """Who sounds like whom. Every driver gets a base voice nobody else has (while the 31 voices last), a second voice mixed in,
    and their own pitch and speed, so even two cars on one base voice differ. Every team gets one engineer, whose voice is none of
    that team's drivers'. Preferences come from a hash of the name, the choice is remembered in voices.json: stable across restarts."""

    def __init__(self, path=None):
        self.path = path
        self.lock = threading.Lock()
        self.drv, self.eng = {}, {}
        try:
            import json
            with open(path, encoding="utf-8") as f:
                d = json.load(f)
            self.drv = {k: tuple(v) for k, v in d.get("drv", {}).items()}
            self.eng = {k: tuple(v) for k, v in d.get("eng", {}).items()}
        except (OSError, ValueError, TypeError):
            pass

    def _save(self):
        if not self.path:
            return
        try:
            import json
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            with open(self.path, "w", encoding="utf-8") as f:
                json.dump({"drv": self.drv, "eng": self.eng}, f)
        except OSError:
            pass

    def _spec(self, h, a, pool, mix_max, pitch_span, speed0, speed_span, n_dupes):
        others = [v for v in pool if v != a]
        b = others[(h >> 8) % len(others)] if others else a
        sign = -1.0 if n_dupes % 2 else 1.0
        pitch = 1.0 + (((h >> 20) % 2001) / 1000.0 - 1.0) * pitch_span + sign * 0.04 * n_dupes
        return (a, b, round(((h >> 12) % 100) / 100.0 * mix_max, 2), round(speed0 + ((h >> 28) % 100) / 100.0 * speed_span, 3),
                round(max(0.8, min(1.22, pitch)), 3), LANG.get(a[0], "en-us"))

    def driver(self, name):
        with self.lock:
            if name in self.drv:
                return self.drv[name]
            h = _h("drv", name)
            team = team_of(name)
            mine = {v[0] for k, v in self.drv.items()}
            eng = self.eng.get(team)
            female = h % 100 < 28
            pool = (DRIVERS_F if female else DRIVERS_M)
            order = [pool[(h >> 4) % len(pool):] + pool[:(h >> 4) % len(pool)]][0]
            pick = next((v for v in order if v not in mine and not (eng and eng[0] == v)), None)
            if pick is None:                                  # this gender's voices are all taken: any free voice, else reuse
                allv = DRIVERS_M + DRIVERS_F
                pick = next((v for v in allv[(h >> 6) % len(allv):] + allv if v not in mine and not (eng and eng[0] == v)), None)
            dupes = 0
            if pick is None:
                pick = order[0]
                dupes = sum(1 for v in self.drv.values() if v[0] == pick)
            pool_b = DRIVERS_F if pick in DRIVERS_F else DRIVERS_M
            spec = self._spec(h, pick, pool_b, 0.30, 0.10, 1.06, 0.12, dupes)
            self.drv[name] = spec
            self._save()
            return spec

    def engineer(self, name):
        team = team_of(name)
        with self.lock:
            if team in self.eng:
                return self.eng[team]
            h = _h("eng", team)
            theirs = {v[0] for k, v in self.drv.items() if team_of(k) == team}
            taken = {v[0] for v in self.eng.values()}
            order = ENGINEERS[h % len(ENGINEERS):] + ENGINEERS[:h % len(ENGINEERS)]
            pick = (next((v for v in order if v not in theirs and v not in taken), None)
                    or next((v for v in order if v not in theirs), None) or order[0])
            spec = self._spec(h, pick, [v for v in dict.fromkeys(ENGINEERS) if v[1] == pick[1]], 0.18, 0.05, 1.0, 0.06, 0)
            self.eng[team] = spec
            self._save()
            return spec

    def get(self, name, role):
        return self.engineer(name) if role == "p" else self.driver(name)


def _syll_rate(urg, role):
    """Target syllables per second: real F1 radio drivers run ~4.5-6.5, engineers a little slower."""
    return (5.2 + 1.5 * urg) if role != "p" else (4.3 + 0.7 * urg)


# ------------------------------------------------------------------ the radio chain (numpy only)
def _spec_filter(x, sr, f_lo=330.0, f_hi=3300.0, peak=(1900.0, 3.5), order=4):
    """Zero-phase band-pass in the frequency domain: high-pass and low-pass of the given order, a presence bump."""
    n = len(x)
    X = np.fft.rfft(x, n=n)
    f = np.maximum(np.fft.rfftfreq(n, 1.0 / sr), 1.0)
    g = 1.0 / np.sqrt(1.0 + (f_lo / f) ** (2 * order - 2)) / np.sqrt(1.0 + (f / f_hi) ** (2 * order))
    if peak:
        g *= 1.0 + (10 ** (peak[1] / 20.0) - 1.0) * np.exp(-0.5 * (np.log2(f / peak[0]) / 0.7) ** 2)
    return np.fft.irfft(X * g, n=n)


def _env(x, block):
    nb = len(x) // block + 1
    pad = np.pad(x, (0, nb * block - len(x)))
    rms = np.sqrt((pad.reshape(nb, block) ** 2).mean(axis=1) + 1e-10)
    out = np.empty(nb)
    e = rms[0]
    for i in range(nb):
        e += (rms[i] - e) * (0.6 if rms[i] > e else 0.06)
        out[i] = e
    return np.interp(np.arange(len(x)), (np.arange(nb) + 0.5) * block, out)


def _compress(x, block, thresh, ratio, makeup):
    e = _env(x, block)
    return x * np.where(e > thresh, (e / thresh) ** (1.0 / ratio - 1.0), 1.0) * makeup


def _noise(rng, n, sr, lo, hi):
    return _spec_filter(rng.standard_normal(n), sr, lo, hi, None, order=2)


def _engine(rng, n, sr):
    """A V6 hybrid in the car: a wobbling fundamental with many harmonics (loud in the radio band), rough combustion, and wind
    buffet: slow random gusts of broadband noise."""
    t = np.arange(n) / sr
    walk = np.cumsum(rng.standard_normal(n // 400 + 2)) * 0.02
    f0 = 185.0 * (1.0 + 0.28 * np.sin(2 * np.pi * 0.4 * t + rng.uniform(0, 6))) * (1 + np.interp(t, np.arange(len(walk)) * 400 / sr, walk) * 0.2)
    ph = 2 * np.pi * np.cumsum(f0) / sr
    out = np.zeros(n)
    for h in range(1, 22):
        out += np.sin(h * ph + rng.uniform(0, 6)) / (h ** 0.6)
    out *= 1.0 + 0.35 * np.sin(2 * np.pi * 7.0 * t)
    out = out / np.abs(out).max()
    gust = np.abs(np.convolve(rng.standard_normal(n), np.ones(int(0.12 * sr)) / int(0.12 * sr), mode="same"))
    gust = gust / (gust.max() + 1e-9)
    buffet = _noise(rng, n, sr, 300.0, 1600.0)
    buffet = buffet / (np.abs(buffet).max() + 1e-9) * gust ** 1.5
    return out + 0.9 * buffet


def chain(speech, sr, role, seed, urg=0.4):
    """speech: float mono at `sr`. -> float32 mono at SR_OUT, peak <= ~0.95. Rough on purpose: narrow band, hard compression, a clipped
    mic for the drivers, a 7-bit codec with the odd lost packet, engine and wind, static, squelch."""
    rng = np.random.default_rng(seed)
    drv = role != "p"
    x = np.asarray(speech, dtype=np.float64)
    x = PR.trim(x, sr, db=-45.0)
    x = x / (np.abs(x).max() + 1e-9)
    lead, tail = int(0.12 * sr), int(0.28 * sr)
    n = len(x) + lead + tail
    voice = np.zeros(n)
    voice[lead:lead + len(x)] = x
    gate = np.zeros(n)
    gate[:lead + len(x) + int(0.05 * sr)] = 1.0
    rms = np.sqrt(np.mean(x ** 2) + 1e-12)
    bed = np.zeros(n)
    if not drv:                                               # a quiet garage: a faint mains/fan hum and room tone, no engine, no wind
        hum = sum(np.sin(2 * np.pi * 120.0 * h * np.arange(n) / sr + rng.uniform(0, 6)) / h for h in range(3, 11))
        bed = (hum / (np.abs(hum).max() + 1e-9) * 0.05 + _noise(rng, n, sr, 200.0, 2500.0) / 40.0) * rms * gate
    if drv:
        bed = _engine(rng, n, sr) * rms * (0.95 + 0.4 * urg) * np.minimum(1.0, np.arange(n) / (0.02 * sr)) * gate
    y = voice + bed
    lo, hi = (400.0, 3000.0) if drv else (380.0, 3150.0)
    y = _spec_filter(y, sr, lo, hi, (1900.0, 4.5 if drv else 3.0))
    y = y / (np.abs(y).max() + 1e-9)
    y = _compress(y, 96, 0.07 if drv else 0.10, 8.0 if drv else 6.0, 1.0)
    if drv:                                                   # shouting into a clipped mic
        g = 3.2 + 3.0 * urg
        y = 0.55 * np.tanh(y * g) + 0.45 * np.clip(y * g, -0.8, 0.8) / 0.8
    else:
        y = np.tanh(y * 1.2) / np.tanh(1.2)                        # no mic clipping
    t = np.arange(n) / sr
    y = y * (1.0 + (0.07 if drv else 0.012) * np.sin(2 * np.pi * rng.uniform(0.7, 1.8) * t + rng.uniform(0, 6)))
    y = y / (np.abs(y).max() + 1e-9) * 0.6
    sm = np.convolve(gate, np.ones(int(0.03 * sr)) / int(0.03 * sr), mode="same")
    hiss = _noise(rng, n, sr, 400.0, 3000.0)
    hiss = hiss / (np.abs(hiss).max() + 1e-9) * (0.04 if drv else 0.018) * sm
    hiss *= 1.0 + 0.5 * np.sin(2 * np.pi * rng.uniform(0.3, 1.1) * t + rng.uniform(0, 6))
    crack = np.zeros(n)
    for _ in range(rng.poisson((8.0 if drv else 2.5) * n / sr)):
        a = int(rng.uniform(0, n - 400))
        ln = int(rng.uniform(0.0008, 0.004) * sr)
        crack[a:a + ln] += rng.standard_normal(ln) * np.exp(-np.arange(ln) / (ln / 3.0)) * rng.uniform(0.05, 0.25) * sm[a]
    y = y + hiss + _spec_filter(crack, sr, 450.0, 3000.0, None)
    m = len(y)
    cl = int(0.030 * sr)
    k = rng.standard_normal(cl) * np.exp(-np.arange(cl) / (0.006 * sr))
    k += 1.3 * np.sin(2 * np.pi * 1250 * np.arange(cl) / sr) * np.exp(-np.arange(cl) / (0.004 * sr))
    y[int(0.02 * sr):int(0.02 * sr) + cl] += _spec_filter(k, sr, 450.0, 3000.0, None) * 0.32
    end = lead + len(x) + int(0.03 * sr)
    tl = min(int(0.20 * sr), m - end)
    if tl > 10:
        tn = _spec_filter(rng.standard_normal(tl) * np.exp(-np.arange(tl) / (0.07 * sr)), sr, 450.0, 3000.0, None)
        y[end:end + tl] += tn / (np.abs(tn).max() + 1e-9) * (0.22 if drv else 0.15)
        y[end:end + int(0.012 * sr)] += np.sin(2 * np.pi * 1100 * np.arange(int(0.012 * sr)) / sr) * 0.12
    # the codec: 8 kHz, 7 bit for the cars (9 for the pit), 20 ms frames, now and then a lost packet (a hole or a repeated frame)
    y = _spec_filter(y, sr, 400.0, 3050.0, None, order=3)
    y8 = y[::int(round(sr / 8000.0))]
    step = 1.0 / 2 ** (6 if drv else 8)
    y8 = np.round((y8 + rng.uniform(-step, step, len(y8)) * 0.5) / step) * step
    fr = 160
    nf = len(y8) // fr
    for _ in range(rng.poisson((0.9 if drv else 0.2) * len(y8) / 8000.0)):
        if nf < 8:
            break
        i = int(rng.integers(3, nf - 2))
        w = int(rng.integers(2, 5))
        if rng.random() < 0.5:                                # stutter: the last good frames again
            src = y8[(i - w) * fr:i * fr]
            y8[i * fr:i * fr + len(src)] = src[:len(y8[i * fr:i * fr + len(src)])]
        else:                                                 # a hole, faded
            seg = y8[i * fr:(i + w) * fr]
            seg *= np.linspace(0.3, 0.0, len(seg)) if len(seg) else 1.0
    tx = np.arange(0, len(y8) * 2) * 0.5
    y16 = np.interp(tx, np.arange(len(y8)), y8)
    y16 = np.tanh(y16 * 1.5) / np.tanh(1.5)
    y16 = _spec_filter(y16, SR_OUT, 400.0, 3100.0, None, order=3)
    y16 = y16 / (np.abs(y16).max() + 1e-9) * (0.95 if drv else 0.84)
    return y16.astype(np.float32)


# ------------------------------------------------------------------ the Chatterbox worker (a subprocess in its own venv)
class CBEngine:
    def __init__(self, folder):
        self.dir = folder
        self.py = os.path.join(folder, "venv-cb", "Scripts" if os.name == "nt" else "bin", "python.exe" if os.name == "nt" else "python")
        self.script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cb_worker.py")
        self.installed = os.path.isfile(self.py) and os.path.isfile(self.script)
        self.state = "idle"                   # idle | starting | ready | failed
        self.proc = None
        self.q = queue.Queue()
        self.lock = threading.Lock()
        self.ema = None
        self.off_until = 0.0
        self.n = 0
        self.retry_at = 0.0                   # too slow on average: Kokoro until then, then Chatterbox is measured again
        self.warm = False                     # the first line after a start is slow (cold GPU kernels): it is made as a warm-up, not a real line
        self.last = None
        self.info = {}
        self._id = 0

    def ensure_started(self):
        if self.state == "failed" and time.time() >= self.off_until:
            self.state = "idle"                                  # a dead worker is tried again after its back-off
        if not self.installed or self.state != "idle" or time.time() < self.off_until:
            return
        self.state = "starting"
        threading.Thread(target=self._start, name="radio-cb-start", daemon=True).start()

    def _start(self):
        try:
            env = dict(os.environ, HF_HOME=os.path.join(self.dir, "hf"), HF_HUB_OFFLINE="1", PYTHONIOENCODING="utf-8", TOKENIZERS_PARALLELISM="false")
            self.proc = subprocess.Popen([self.py, self.script, os.path.join(self.dir, "cbtmp")], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                         stderr=open(os.path.join(self.dir, "cb_worker.log"), "w"), env=env, text=True, encoding="utf-8", bufsize=1)
            threading.Thread(target=self._read, name="radio-cb-read", daemon=True).start()
        except Exception as e:
            print("[radio-voice] chatterbox did not start: %s" % e, flush=True)
            self.state = "failed"

    def _read(self):
        proc = self.proc
        for line in proc.stdout:
            try:
                j = json.loads(line)
            except ValueError:
                continue
            if j.get("ready"):
                self.info = j
                self.state = "ready"
                self._warm_up()
            else:
                self.q.put(j)
        if self.proc is proc and self.state != "idle":
            self.state = "failed"                 # the worker died
            self.off_until = time.time() + 60.0

    def _warm_up(self):
        try:
            refs = os.path.join(self.dir, "refs")
            ref = next((os.path.join(refs, n) for n in sorted(os.listdir(refs)) if n.endswith(".wav")), None) if os.path.isdir(refs) else None
        except OSError:
            ref = None
        if ref is None:
            return
        self.warm = True

        def go():
            try:
                self.generate("Okay, copy that, thanks.", ref, 0.5, 0.4, 1, timeout=45.0)
                self.n = 0
                self.ema = None                                   # the warm-up's time says nothing about a real line
            except Exception as e:
                print("[radio-voice] chatterbox warm-up failed: %s" % e, flush=True)
            self.warm = False
        threading.Thread(target=go, name="radio-cb-warm", daemon=True).start()

    def ready(self):
        return (self.state == "ready" and not self.warm and time.time() >= self.off_until
                and (self.ema is None or self.ema <= CB_MAX_SECS or time.time() >= self.retry_at))

    @staticmethod
    def timeout_for(text):
        """How long a line may take before it counts as a stall: it scales with the speech (about 0.8 s of compute per second said)."""
        return max(5.0, min(12.0, 3.5 + 0.07 * len(text)))

    def generate(self, text, ref, exag, cfg, seed, timeout=None):
        """-> (float32 wav at info['sr'], secs) or raises."""
        import soundfile as sf
        timeout = self.timeout_for(text) if timeout is None else timeout
        with self.lock:
            self._id += 1
            rid = str(self._id)
            while not self.q.empty():
                self.q.get_nowait()
            self.proc.stdin.write(json.dumps({"id": rid, "text": text, "ref": ref, "exag": exag, "cfg": cfg, "seed": seed}) + "\n")
            self.proc.stdin.flush()
            t0 = time.time()
            while True:
                try:
                    j = self.q.get(timeout=timeout)
                except queue.Empty:                              # hung: restart the worker later, use Kokoro meanwhile
                    self.state = "idle"
                    self.stop()
                    self.proc = None
                    self.off_until = time.time() + 20.0
                    raise RuntimeError("chatterbox timed out")
                if j.get("id") == rid:
                    break
            if "err" in j:
                raise RuntimeError(j["err"])
            y, sr = sf.read(j["out"], dtype="float32")
            try:
                os.remove(j["out"])
            except OSError:
                pass
            wall = time.time() - t0
            self.n += 1
            self.last = wall
            norm = wall * 40.0 / max(20.0, float(len(text)))      # seconds for a typical 40-character line, so a long line is not "slow"
            if self.ema is not None and self.ema > CB_MAX_SECS and time.time() >= self.retry_at:
                self.ema = norm                                    # the re-measure after a slow spell replaces the old figure
            else:
                self.ema = norm if self.ema is None else 0.8 * self.ema + 0.2 * norm
            if self.ema > CB_MAX_SECS:
                self.retry_at = time.time() + 45.0
            return y, sr, wall

    def stop(self):
        try:
            self.proc.kill()
        except Exception:
            pass


# ------------------------------------------------------------------ the service
# ------------------------------------------------------------------ designed voices (Qwen3-TTS VoiceDesign in its own venv)
ACCENTS_DRV = ["American", "British", "Australian", "Dutch", "German", "Spanish", "Italian", "French", "Brazilian", "Mexican",
               "Finnish", "Danish", "Canadian", "Japanese", "Thai", "New Zealand", "Argentinian", "Polish"]
ACCENTS_ENG = ["British", "British", "British", "American", "Italian", "Australian", "German", "Irish"]
ACCENT_OF = {"b": "British", "e": "Spanish", "i": "Italian", "p": "Brazilian", "f": "French"}     # follows the Kokoro voice when it has one
TIMBRE = ["slightly raspy", "bright and clear", "deep", "a little nasal", "husky", "gravelly", "light and quick", "warm", "sharp",
          "breathy", "slightly hoarse", "punchy"]
REF_TEXT = {"calm": "Yeah, okay, copy that. The rear's a bit loose in the fast stuff, um, but the tyres feel alright. Let me know the gap.",
            "hot": "No, no, no! The rear's gone, I've got nothing! What's happening? Tell me the gap, quick!"}
REF_TEXT_ENG = {"calm": "Okay, copy. Gap behind is two point one, tyres are looking good, so, uh, just keep it tidy. Box at the end of next lap.",
                "hot": "Box, box! Box this lap! We have a problem, so stay off the kerbs and bring it home. Box now!"}
STYLE = "Talking quickly on a Formula 1 team radio, natural and unscripted, with real pauses at commas and hesitations, not like an audiobook."


def describe(spec, role):
    """A made-up person's voice, in words, from their Kokoro voice spec (stable): gender, accent, age, timbre. -> (calm, hot) instructions."""
    h = _h("design", role, spec)
    base = str(spec[0])
    woman = len(base) > 1 and base[1] == "f"
    drv = role != "p"
    if drv:
        accent = ACCENT_OF.get(base[0]) or ACCENTS_DRV[h % len(ACCENTS_DRV)]
        age = 19 + (h >> 8) % 15
        who = "a racing driver"
    else:
        accent = ACCENT_OF.get(base[0]) if base[0] in "bie" else ACCENTS_ENG[h % len(ACCENTS_ENG)]
        age = 32 + (h >> 8) % 22
        who = "a Formula 1 race engineer"
    timbre = TIMBRE[(h >> 16) % len(TIMBRE)]
    pitch = ["lower", "medium", "higher"][(h >> 24) % 3]
    person = "%s %s %s aged %d, %s, %s voice with %s pitch%s" % (
        "An" if accent[0] in "AEIOU" else "A", accent, "woman" if woman else "man", age, who, timbre, pitch,
        ", talks fast" if drv else ", steady and efficient")
    if drv:
        moods = ("relaxed, focused, conversational", "intense, shouting, out of breath, adrenaline")
    else:
        moods = ("calm, measured, reassuring", "firm and urgent but still controlled")
    return tuple("%s. %s. %s" % (person, m[0].upper() + m[1:], STYLE) for m in moods)


class Designer:
    """Two designed reference clips per person (calm, hot), made once in the background and kept in data/tts/qrefs. Until a
    person's clips exist they are asked for (queued) and the caller uses the Kokoro reference meanwhile. The worker loads only
    while there is work and quits after IDLE_S, so its model does not sit on the GPU."""
    IDLE_S = 60.0
    VERSION = "d1"

    def __init__(self, folder):
        self.dir = folder
        self.out = os.path.join(folder, "qrefs")
        self.py = os.path.join(folder, "venv-qwen", "Scripts" if os.name == "nt" else "bin", "python.exe" if os.name == "nt" else "python")
        self.script = os.path.join(os.path.dirname(os.path.abspath(__file__)), "qwen_worker.py")
        self.installed = os.path.isfile(self.py) and os.path.isfile(self.script)
        self.q = collections.deque()
        self.queued = set()
        self.cv = threading.Condition()
        self.thread = None
        self.failed = 0
        self.stats = {"made": 0, "secs": [], "err": 0}

    def _base(self, spec, role):
        return os.path.join(self.out, hashlib.sha1(("%s|%s|%s" % (self.VERSION, role, spec)).encode()).hexdigest()[:16])

    def paths(self, spec, role):
        b = self._base(spec, role)
        return b + "_calm.wav", b + "_hot.wav"

    def has(self, spec, role):
        return all(os.path.isfile(p) for p in self.paths(spec, role))

    def ref(self, spec, role, hot, make=True):
        """The designed clip for this person and mood, or None (then it is queued to be made)."""
        calm, heat = self.paths(spec, role)
        p = heat if hot else calm
        if os.path.isfile(p):
            return p
        if make:
            self.want(spec, role)
        return None

    def want(self, spec, role):
        if not self.installed or self.failed >= 3 or self.has(spec, role):
            return
        k = (tuple(spec), role)
        with self.cv:
            if k in self.queued:
                return
            self.queued.add(k)
            self.q.append(k)
            if self.thread is None or not self.thread.is_alive():
                self.thread = threading.Thread(target=self._run, name="radio-design", daemon=True)
                self.thread.start()
            self.cv.notify()

    def _run(self):
        RadioVoice._low_priority()
        proc = None
        try:
            while True:
                with self.cv:
                    if not self.q:
                        self.cv.wait(self.IDLE_S)
                    if not self.q:
                        return                                     # idle: the worker goes (its model leaves the GPU)
                    spec, role = self.q.popleft()
                if proc is None:
                    env = dict(os.environ, HF_HOME=os.path.join(self.dir, "hf"), HF_HUB_OFFLINE="1", PYTHONIOENCODING="utf-8",
                               TOKENIZERS_PARALLELISM="false")
                    proc = subprocess.Popen([self.py, self.script], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                            stderr=open(os.path.join(self.dir, "qwen_worker.log"), "w"), env=env, text=True,
                                            encoding="utf-8", bufsize=1)
                    j = json.loads(proc.stdout.readline() or "{}")
                    if not j.get("ready"):
                        raise RuntimeError("voice designer did not start")
                self._design(proc, spec, role)
                with self.cv:
                    self.queued.discard((spec, role))
        except Exception as e:
            self.failed += 1
            print("[radio-voice] voice designer: %s: %s" % (type(e).__name__, e), flush=True)
            with self.cv:
                self.queued.clear()
                self.q.clear()
        finally:
            if proc is not None:
                try:
                    proc.stdin.close()
                    proc.wait(timeout=20)
                except Exception:
                    proc.kill()

    def _design(self, proc, spec, role):
        os.makedirs(self.out, exist_ok=True)
        texts = REF_TEXT if role != "p" else REF_TEXT_ENG
        for (mood, instruct), out in zip(zip(("calm", "hot"), describe(spec, role)), self.paths(spec, role)):
            if os.path.isfile(out):
                continue
            proc.stdin.write(json.dumps({"id": mood, "text": texts[mood], "instruct": instruct, "out": out,
                                         "seed": _h("seed", role, spec) & 0x7FFFFFFF}) + "\n")
            proc.stdin.flush()
            j = json.loads(proc.stdout.readline() or "{}")
            if "err" in j or not j:
                self.stats["err"] += 1
                raise RuntimeError(j.get("err", "the voice designer died"))
            self.stats["made"] += 1
            self.stats["secs"] = (self.stats["secs"] + [j.get("secs")])[-20:]


class RadioVoice:
    """Background TTS worker + disk cache. Thread safe. request() may be called from many handler threads."""
    MAX_QUEUE = 10
    CACHE_FILES = 600
    REF_TEXT = ("Okay, copy that. The tyres are holding up well, but the rear feels a little loose in the fast corners, "
                "so let me know when the gap opens up and I will push. Yeah, the brakes feel good and the balance is nice.")

    def __init__(self, folder, threads=3, chatterbox=True):
        self.dir = os.path.abspath(folder)
        self.cache = os.path.join(self.dir, "cache2")
        self.refs = os.path.join(self.dir, "refs")
        self.model = os.path.join(self.dir, "kokoro-v1.0.int8.onnx")
        self.voices = os.path.join(self.dir, "voices-v1.0.bin")
        self.threads = threads
        self.voices_map = Voices(os.path.join(self.dir, "voices.json"))
        self.cb = CBEngine(self.dir) if chatterbox else None
        self.designer = Designer(self.dir) if chatterbox else None
        if self.cb is not None:
            import atexit
            atexit.register(self.cb.stop)
        self.pend = collections.deque()           # queued jobs: (key, spec, spoken, role, urg), oldest first
        self.watch = {}                           # car name -> last time a client asked for its line
        self.jobs = {}
        self.lock = threading.Lock()
        self.cv = threading.Condition(self.lock)
        self.worker = None
        self.tts = None
        self.styles = None
        self.failed = False
        self._avail_t, self._avail_v = 0.0, False
        self.stats = {"made": 0, "cached": 0, "secs": [], "engine": [], "dropped": 0, "stale": 0, "skipped": 0, "lat": []}

    def available(self):
        if self.failed:
            return False
        return (os.path.isfile(self.model) and os.path.isfile(self.voices) and importlib.util.find_spec("kokoro_onnx") is not None
                and importlib.util.find_spec("soundfile") is not None)

    def engine(self):
        return "chatterbox" if self.cb is not None and self.cb.ready() else "kokoro"

    # ---- planning
    def plan(self, name, role, text, pr=1, kind="", roster=()):
        """-> (key, voice spec, spoken text, urgency)"""
        role = "p" if role == "p" else "d"
        spec = self.voices_map.get(name, role)
        urg = ST.urgency(pr, kind, str(text))
        brit = spec[0].startswith("bm_")
        spoken = ST.speakable(text, roster, role, urg, seed=name, brit=brit, own_name=name)
        designed = self.designer is not None and self.designer.has(spec, role)        # a clip made before the voice was designed is redone
        if self.designer is not None and not designed:
            self.designer.want(spec, role)
        key = hashlib.sha1(("%s|%s|%s|%s|%s|%s" % (VERSION, role, spec, spoken, urg, designed)).encode("utf-8")).hexdigest()[:24]
        return key, spec, spoken, urg

    def _path(self, key):
        return os.path.join(self.cache, key + ".mp3")

    # ---- queue: lines are made ahead of time (prewarm), a request joins the job already queued or running
    WAIT_S = 26.0             # a request waits for: Chatterbox's 12 s timeout + the Kokoro fallback + a short queue
    PRE_MAX = 6               # lines waiting at most (the oldest is dropped when a new one needs the room)
    PRE_STALE_S = 40.0        # a prewarmed line nobody asked for within this is not worth making any more
    BUSY_Q = 2                # more than this waiting behind the current one: Kokoro (fast) instead of Chatterbox

    def _avail(self):
        now = time.time()
        if now - self._avail_t > 20.0:
            self._avail_v, self._avail_t = self.available(), now
        return self._avail_v

    def _enqueue(self, key, spec, spoken, role, urg, pre, kind="", pr=1):
        """-> the job. Caller holds self.lock."""
        job = self.jobs.get(key)
        if job is not None:
            return job
        while len(self.pend) >= self.PRE_MAX:
            drop = next((it for it in self.pend if self.jobs.get(it[0], {}).get("waiters", 0) == 0), None) or self.pend[0]
            self.pend.remove(drop)
            dj = self.jobs.pop(drop[0], None)
            self.stats["dropped"] += 1
            if dj is not None:
                dj["ev"].set()                                    # its waiter (if any) gets a 503 now, not a timeout
        job = self.jobs[key] = {"ev": threading.Event(), "data": None, "t0": time.time(), "waiters": 0, "pre": pre, "kind": kind}
        self.pend.append((key, spec, spoken, role, urg))
        if self.worker is None or not self.worker.is_alive():
            self.worker = threading.Thread(target=self._run, name="radio-voice", daemon=True)
            self.worker.start()
        self.cv.notify()
        return job

    def prewarm(self, name, role, text, pr=1, kind="", roster=()):
        """Start making this line's clip now so it is cached when a client asks. Never blocks (planning is a hash and a few
        regexes, rendering is on the worker) and never raises."""
        try:
            if not self._avail():
                return
            role = "p" if role == "p" else "d"
            now = time.time()
            if not (now - self.watch.get(name, -1e9) < 240.0 or pr >= 2 or not self.pend):
                self.stats["skipped"] += 1
                return                                            # nobody is following this car and the worker is busy
            key, spec, spoken, urg = self.plan(name, role, text, pr, kind, roster)
            if os.path.isfile(self._path(key)):
                return
            with self.lock:
                if key not in self.jobs:
                    self._enqueue(key, spec, spoken, role, urg, True, kind, pr)
        except Exception:
            pass

    def request(self, name, role, text, wait=None, pr=1, kind="", roster=()):
        """The clip for this line: (200, bytes) | (501, None) unavailable | (503, None) dropped or too slow."""
        if not self.available():
            return 501, None
        wait = self.WAIT_S if wait is None else wait
        role = "p" if role == "p" else "d"
        self.watch[name] = time.time()
        key, spec, spoken, urg = self.plan(name, role, text, pr, kind, roster)
        fp = self._path(key)
        if os.path.isfile(fp):
            try:
                with open(fp, "rb") as f:
                    self.stats["cached"] += 1
                    return 200, f.read()
            except OSError:
                pass
        if self.cb is not None:
            self.cb.ensure_started()
        with self.lock:
            job = self._enqueue(key, spec, spoken, role, urg, False, kind, pr)
            job["waiters"] += 1
            job["pre"] = False
            it = next((x for x in self.pend if x[0] == key), None)
            if it is not None and self.pend[0] is not it:
                self.pend.remove(it)                              # somebody is waiting on this one: it goes to the front
                self.pend.appendleft(it)
        try:
            if not job["ev"].wait(wait) or job["data"] is None:
                return 503, None
            return 200, job["data"]
        finally:
            job["waiters"] -= 1

    # ---- worker
    def _load(self):
        import onnxruntime as rt
        from kokoro_onnx import Kokoro
        so = rt.SessionOptions()
        so.intra_op_num_threads = self.threads
        so.inter_op_num_threads = 1
        sess = rt.InferenceSession(self.model, sess_options=so, providers=["CPUExecutionProvider"])
        sess._model_path = self.model
        self.tts = Kokoro.from_session(sess, self.voices)
        self.styles = self.tts.voices

    @staticmethod
    def _low_priority():
        """Below-normal priority for the worker thread, so a burst of lines never competes with the race tick."""
        try:
            if os.name == "nt":
                import ctypes
                k = ctypes.windll.kernel32
                k.SetThreadPriority(k.GetCurrentThread(), -1)
        except Exception:
            pass

    def _next(self):
        with self.cv:
            while True:
                if self.pend:
                    now = time.time()
                    while self.pend:
                        it = self.pend.popleft()
                        j = self.jobs.get(it[0])
                        if j is None:
                            continue                              # dropped meanwhile
                        if j["pre"] and j["waiters"] == 0 and now - j["t0"] > self.PRE_STALE_S:
                            self.jobs.pop(it[0], None)
                            self.stats["stale"] += 1
                            j["ev"].set()
                            continue
                        return it, len(self.pend)
                    continue
                self.cv.wait(5.0)
                return None, 0

    def _run(self):
        self._low_priority()
        while True:
            try:
                if self.cb is not None:
                    self.cb.ensure_started()
                it, behind = self._next()
                if it is None:
                    continue
                key, spec, spoken, role, urg = it
            except Exception:
                return
            data, eng = None, None
            try:
                if self.tts is None:
                    self._load()
                t0 = time.time()
                want = "kokoro" if behind > self.BUSY_Q else None       # a backlog: the fast engine, so the lines still arrive in time
                data, eng = self.render(spec, spoken, role, key, urg, engine=want)
                self.stats["made"] += 1
                self.stats["secs"] = (self.stats["secs"] + [round(time.time() - t0, 2)])[-50:]
                self.stats["engine"] = (self.stats["engine"] + [eng])[-50:]
                self._store(key, data)
            except Exception as e:
                print("[radio-voice] %s: %s" % (type(e).__name__, e), flush=True)
                if self.tts is None:
                    self.failed = True
            with self.lock:
                job = self.jobs.pop(key, None)
            if job is not None:
                lat = round(time.time() - job["t0"], 2)
                self._log_latency(job, key, eng, lat, behind)
                job["data"] = data
                job["ev"].set()

    def _log_latency(self, job, key, eng, lat, behind):
        rec = {"lat": lat, "engine": eng, "pre": bool(job.get("pre")), "kind": job.get("kind", ""), "behind": behind}
        self.stats["lat"] = (self.stats["lat"] + [rec])[-400:]
        path = os.environ.get("PITWALL_VOICE_LAT")
        if path:
            try:
                with open(path, "a", encoding="utf-8") as f:
                    f.write(json.dumps(dict(rec, t=round(time.time(), 2))) + "\n")
            except OSError:
                pass

    # ---- speech
    def kokoro(self, spec, text, speed):
        a, b, mix, _, pitch, lang = spec
        style = self.styles[a] * (1.0 - mix) + self.styles[b] * mix
        pcm, sr = self.tts.create(text, voice=style, speed=speed / pitch, lang=lang)
        pcm = np.asarray(pcm, dtype=np.float32)
        if abs(pitch - 1.0) > 0.005:                          # pitch (and a little formant) by resampling, speed pre-compensated
            pcm = np.interp(np.arange(0, len(pcm) - 1, pitch), np.arange(len(pcm)), pcm).astype(np.float32)
        return pcm, sr

    def ref_for(self, spec):
        """A clean reference clip of this driver's Kokoro voice for Chatterbox to clone (made once, never a real person)."""
        h = hashlib.sha1(("%s|%s" % (VERSION, spec)).encode()).hexdigest()[:16]
        fp = os.path.join(self.refs, h + ".wav")
        if not os.path.isfile(fp):
            import soundfile as sf
            os.makedirs(self.refs, exist_ok=True)
            pcm, sr = self.kokoro(spec, self.REF_TEXT, 1.12)
            sf.write(fp, PR.trim(pcm, sr), sr)
        return fp

    def params(self, role, urg, seed):
        drv = role != "p"
        # drivers: wide, excited, shaky; engineers: a narrow calm contour with a small lift for urgent calls
        return {"k": (1.5 + 0.5 * urg) if drv else (1.1 + 0.2 * urg), "shift": (0.5 + 3.0 * urg) if drv else (0.2 + 1.2 * urg),
                "tremor": (0.010 + 0.022 * urg) if drv else 0.0, "rate": _syll_rate(urg, role), "speed": (1.22 + 0.16 * urg) if drv else (1.06 + 0.06 * urg),
                "gap": (0.16 - 0.08 * urg) if drv else (0.22 - 0.08 * urg),
                "pause": (0.34 - 0.14 * urg) if drv else (0.40 - 0.10 * urg)}      # longest pause kept inside a line

    def speech(self, spec, spoken, role="d", urg=0.4, engine="kokoro", seed=0, edit=True):
        """-> (float32 pcm, sr, engine used). Sentence by sentence; each gets its own pitch work, then they are joined with a short gap."""
        p = self.params(role, urg, seed)
        sents = ST.split_sentences(spoken) or [spoken]
        pieces, used = [], "kokoro"
        if engine == "chatterbox" and self.cb is not None and self.cb.state == "ready" and not self.cb.warm:
            try:
                designed = self.designer.ref(spec, role, urg >= 0.6) if self.designer is not None else None
                ref = designed or self.ref_for(spec)
                exag = (0.35 + 0.65 * urg) if role != "p" else (0.18 + 0.32 * urg)          # an engineer: about half the emotion
                cfg = max(0.15, 0.5 - 0.35 * urg) if role != "p" else 0.5
                y, sr, _ = self.cb.generate(spoken, ref, exag, cfg, seed)
                if designed:
                    # a designed voice already acts the line (questions rise, engineers stay level): no vocoder pass, which is
                    # what made it sound synthetic. Only the pace: the talking sped up to radio speed, the pauses kept.
                    y, _, _ = PR.pace(PR.trim(y, sr, db=-40.0), sr, ST.syllables(spoken), p["rate"], p["pause"])
                    return y, sr, "chatterbox"
                y = PR.trim(y, sr)
                pieces = [(s, seg) for s, seg in zip(sents, PR.split_at_pauses(y, sr, len(sents)))]
                used = "chatterbox"
            except Exception as e:
                print("[radio-voice] chatterbox line failed, using kokoro: %s" % e, flush=True)
                pieces = []
        if not pieces:
            for s in sents:
                pcm, sr = self.kokoro(spec, s, p["speed"])
                pieces.append((s, PR.trim(pcm, sr, db=-36.0)))
        out = []
        gap = np.zeros(int(p["gap"] * sr), dtype=np.float32)
        for i, (s, seg) in enumerate(pieces):
            kind = ST.kind_of_sentence(s)
            seg = PR.squeeze_pauses(PR.trim(seg, sr, db=-36.0), sr, longest=0.10 + 0.12 * (1.0 - urg))
            if edit and PR.available() and len(seg) > sr * 0.15:
                rate = PR.rate_syll(seg, sr, ST.syllables(s))
                tempo = float(np.clip(p["rate"] / max(rate, 0.5), 0.85, 1.6))
                seg = PR.edit(seg, sr, k=p["k"], shift_st=p["shift"], tempo=tempo, kind=kind, tremor=p["tremor"], seed=seed + i)
            out.append(seg)
            if i < len(pieces) - 1:
                out.append(gap)
        return np.concatenate(out), sr, used

    def render(self, spec, spoken, role, key, urg, engine=None):
        eng = engine or self.engine()
        seed = int(key, 16) & 0x7FFFFFFF if isinstance(key, str) else int(key)
        pcm, sr, used = self.speech(spec, spoken, role, urg, eng, seed)
        y = chain(pcm, sr, role, seed, urg)
        return encode(y), used

    def _store(self, key, data):
        try:
            os.makedirs(self.cache, exist_ok=True)
            tmp = self._path(key) + ".tmp"
            with open(tmp, "wb") as f:
                f.write(data)
            os.replace(tmp, self._path(key))
            if self.stats["made"] % 40 == 0:
                files = sorted((os.path.getmtime(os.path.join(self.cache, n)), n) for n in os.listdir(self.cache) if n.endswith(".mp3"))
                for _, n in files[:-self.CACHE_FILES]:
                    os.remove(os.path.join(self.cache, n))
        except OSError:
            pass


def encode(y, sr=SR_OUT):
    """float mono -> MP3 bytes (a 3 s line is about 12 kB); WAV if this libsndfile has no MP3."""
    import io
    import soundfile as sf
    buf = io.BytesIO()
    try:
        sf.write(buf, y, sr, format="MP3", subtype="MPEG_LAYER_III")
    except Exception:
        buf = io.BytesIO()
        sf.write(buf, y, sr, format="WAV", subtype="PCM_16")
    return buf.getvalue()


if __name__ == "__main__":
    # python -m race.voice --design-all : design every voice in data/tts/voices.json now (otherwise each is made when first needed)
    if "--design-all" in sys.argv:
        folder = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "data", "tts")
        vm, d = Voices(os.path.join(folder, "voices.json")), Designer(folder)
        todo = [(s, "d") for s in vm.drv.values()] + [(s, "p") for s in vm.eng.values()]
        todo = [t for t in todo if not d.has(*t)]
        print("designing %d voices" % len(todo), flush=True)
        for t in todo:
            d.want(*t)
        while d.thread is not None and d.thread.is_alive():
            time.sleep(2.0)
            print("  made %d clips, %s" % (d.stats["made"], d.stats["secs"][-1:]), flush=True)
        print("done: %d clips, %d errors" % (d.stats["made"], d.stats["err"]))
