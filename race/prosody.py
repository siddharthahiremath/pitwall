"""Speech prosody tools on the WORLD vocoder (pyworld): a wider pitch contour, a higher pitch for excited lines, tempo without a pitch
change, G-force tremor, a rise at the end of a question and a fall at the end of a statement. numpy in, numpy out. Needs pyworld.
Also measurements (F0 in semitones, speaking rate) used to judge the result.
"""
import numpy as np

FP = 5.0                       # ms per WORLD frame


def _pw():
    import pyworld
    return pyworld


def available():
    try:
        _pw()
        return True
    except Exception:
        return False


def trim(x, sr, db=-42.0, pad=0.02):
    """Cut leading/trailing silence."""
    if len(x) == 0:
        return x
    hop = int(0.01 * sr)
    n = len(x) // hop
    if n < 2:
        return x
    e = np.sqrt((x[:n * hop].reshape(n, hop) ** 2).mean(axis=1) + 1e-12)
    ok = np.where(20 * np.log10(e / (e.max() + 1e-9) + 1e-9) > db)[0]
    if not len(ok):
        return x
    a, b = max(0, (ok[0]) * hop - int(pad * sr)), min(len(x), (ok[-1] + 1) * hop + int(pad * sr))
    return x[a:b]


def squeeze_pauses(x, sr, longest=0.11, db=-38.0):
    """Shorten every silence inside the speech to at most `longest` seconds (real radio has no thinking gaps)."""
    hop = int(0.01 * sr)
    n = len(x) // hop
    if n < 4:
        return x
    e = np.sqrt((x[:n * hop].reshape(n, hop) ** 2).mean(axis=1) + 1e-12)
    quiet = 20 * np.log10(e / (e.max() + 1e-9) + 1e-9) < db
    out, i, keep = [], 0, max(1, int(longest / 0.01))
    while i < n:
        if quiet[i]:
            j = i
            while j < n and quiet[j]:
                j += 1
            run = j - i
            take = min(run, keep)
            seg = x[i * hop:(i + take) * hop].copy()
            if run > keep and take > 4:                    # fade the cut so it does not click
                f = min(len(seg) // 2, int(0.01 * sr))
                seg[-f:] *= np.linspace(1, 0, f)
            out.append(seg)
            i = j
        else:
            out.append(x[i * hop:(i + 1) * hop])
            i += 1
    out.append(x[n * hop:])
    return np.concatenate(out)


def analyse(x, sr):
    pw = _pw()
    x64 = np.ascontiguousarray(x, dtype=np.float64)
    f0, t = pw.dio(x64, sr, f0_floor=65.0, f0_ceil=600.0, frame_period=FP)
    f0 = pw.stonemask(x64, f0, t, sr)
    # frames far below the speech level (breath, creak at the end of a word) are not pitch: leave them unvoiced
    hop, win = int(FP * sr / 1000.0), int(0.02 * sr)
    e = np.array([np.sqrt(np.mean(x64[max(0, int(ti * sr) - win // 2):int(ti * sr) + win // 2] ** 2) + 1e-12) for ti in t])
    f0 = np.where(20 * np.log10(e / (e.max() + 1e-9) + 1e-9) > -28.0, f0, 0.0)
    return x64, f0, t


def edit(x, sr, k=1.0, shift_st=0.0, tempo=1.0, kind="stmt", tail_st=None, tremor=0.0, seed=0):
    """Re-synthesise `x` with the F0 contour widened by k around its median, moved by shift_st semitones and the tempo changed
    (tempo > 1 = faster, pitch kept). kind 'q_yn'/'q_wh' bends the last voiced stretch up to `tail_st` semitones above the
    sentence median; 'stmt' lets it fall; 'excl' leaves it. -> float32."""
    pw = _pw()
    x64, f0, t = analyse(x, sr)
    sp = pw.cheaptrick(x64, f0, t, sr)
    ap = pw.d4c(x64, f0, t, sr)
    n = len(f0)
    if abs(tempo - 1.0) > 0.01:
        m = max(8, int(n / tempo))
        idx = np.linspace(0, n - 1, m)
        near = np.rint(idx).astype(int)
        lo, hi = np.floor(idx).astype(int), np.minimum(np.floor(idx).astype(int) + 1, n - 1)
        w = (idx - lo)[:, None]
        sp = sp[lo] * (1 - w) + sp[hi] * w
        ap = ap[lo] * (1 - w) + ap[hi] * w
        f0 = f0[near]
        n = m
    v = f0 > 0
    if v.sum() > 8:
        lf = np.log(f0[v])
        mu = np.median(lf)
        lf2 = mu + k * (lf - mu) + shift_st * np.log(2) / 12.0
        out = f0.copy()
        out[v] = np.exp(lf2)
        med = float(np.exp(np.median(np.log(out[v]))))
        out = _tail(out, med, kind, tail_st)
        if tremor > 0:
            tt = np.arange(n) * FP / 1000.0
            rng = np.random.default_rng(seed)
            tr = 1.0 + tremor * (np.sin(2 * np.pi * rng.uniform(8.0, 12.0) * tt + rng.uniform(0, 6)) + 0.6 * rng.standard_normal(n) * 0.3)
            out = np.where(out > 0, out * tr, 0.0)
        f0 = out
    y = pw.synthesize(np.ascontiguousarray(f0), np.ascontiguousarray(sp), np.ascontiguousarray(ap), sr, FP)
    return y.astype(np.float32)


def last_run(f0, min_len=10, gap=6):
    """(first, last) frame of the last solid voiced stretch (gaps up to `gap` frames bridged, runs under `min_len` frames ignored)."""
    v = np.where(f0 > 0)[0]
    if not len(v):
        return None
    runs, a, b = [], v[0], v[0]
    for i in v[1:]:
        if i - b > gap:
            runs.append((a, b))
            a = i
        b = i
    runs.append((a, b))
    solid = [r for r in runs if (f0[r[0]:r[1] + 1] > 0).sum() >= min_len]
    return solid[-1] if solid else runs[-1]


def _tail(f0, med, kind, tail_st):
    """Bend the last ~350 ms of voiced speech: up for a question, down for a statement."""
    v = np.where(f0 > 0)[0]
    if not len(v) or kind == "excl":
        return f0
    if kind in ("q_yn", "q_wh"):
        r = tail_st if tail_st is not None else (9.0 if kind == "q_yn" else 9.0)
        full = 1.0
    else:
        r = tail_st if tail_st is not None else -3.5
        full = 1.0
    ii = v[-int(320 / FP):]                              # the last ~320 ms of voiced speech
    start = ii[0]
    u = np.arange(len(ii)) / max(1.0, len(ii) - 1.0)
    w = np.clip(u / 0.3, 0, 1)
    w = w * w * (3 - 2 * w) * full                       # smoothstep, the full bend 30 % into the tail
    rest = f0[v[v < start]]
    if len(rest) >= 5:
        med = float(np.median(rest))                         # relative to the speech before the tail, not the tail itself
    target = med * 2.0 ** (r / 12.0)
    if r > 0:
        target = max(med * 1.1, min(target, 460.0))          # keep the rise inside what the tracker and the radio band can carry
    out = f0.copy()
    out[ii] = np.exp((1 - w) * np.log(f0[ii]) + w * np.log(target))
    return out


def split_at_pauses(x, sr, n, min_pause=0.07, db=-34.0):
    """Cut `x` into n pieces at its n-1 longest silences (to find sentence ends in a whole-line recording)."""
    if n <= 1:
        return [x]
    hop = int(0.01 * sr)
    m = len(x) // hop
    e = np.sqrt((x[:m * hop].reshape(m, hop) ** 2).mean(axis=1) + 1e-12)
    quiet = 20 * np.log10(e / (e.max() + 1e-9) + 1e-9) < db
    runs, i = [], 0
    while i < m:
        if quiet[i]:
            j = i
            while j < m and quiet[j]:
                j += 1
            if j - i >= min_pause / 0.01 and i > 2 and j < m - 2:
                runs.append((j - i, (i + j) // 2))
            i = j
        else:
            i += 1
    cuts = sorted(c for _, c in sorted(runs, reverse=True)[:n - 1])
    edges = [0] + [c * hop for c in cuts] + [len(x)]
    return [x[a:b] for a, b in zip(edges[:-1], edges[1:])]


# ------------------------------------------------------------------ pace: faster talking, pauses kept (no vocoder, numpy only)
def wsola(x, rate, sr, frame=0.032, tol=0.010):
    """Time-scale x by 1/rate (rate > 1 = shorter) with pitch and timbre untouched: WSOLA, each frame placed where it best continues
    the last one. Clean on speech up to ~1.3x."""
    x = np.asarray(x, dtype=np.float64)
    N = int(frame * sr) // 2 * 2
    if abs(rate - 1.0) < 0.01 or len(x) < N * 3:
        return x.astype(np.float32)
    Hs = N // 2
    Ha = Hs * rate
    tl = int(tol * sr)
    win = np.hanning(N + 1)[:N]
    xp = np.pad(x, (tl + N, tl + 2 * N))
    off = tl + N
    out = np.zeros(int(len(x) / rate) + 3 * N)
    norm = np.zeros_like(out)
    prev, k = 0, 0
    while True:
        a = int(round(k * Ha))
        if a >= len(x):
            break
        if k == 0:
            pos = a
        else:
            nat = xp[off + prev + Hs:off + prev + Hs + N]            # what would naturally follow the last frame
            lo = off + a - tl
            pos = a - tl + int(np.argmax(np.correlate(xp[lo:lo + N + 2 * tl], nat, mode="valid")))
        s = k * Hs
        out[s:s + N] += xp[off + pos:off + pos + N] * win
        norm[s:s + N] += win
        prev = pos
        k += 1
    n = int(len(x) / rate)
    return (out[:n] / np.maximum(norm[:n], 1e-3)).astype(np.float32)


def segments(x, sr, db=-40.0, min_pause=0.07):
    """-> [(is_pause, a, b)] sample ranges: the talking and the inner silences of at least min_pause."""
    hop = int(0.01 * sr)
    m = len(x) // hop
    if m < 3:
        return [(False, 0, len(x))]
    e = 20 * np.log10(np.sqrt((x[:m * hop].reshape(m, hop) ** 2).mean(axis=1) + 1e-12) / (np.abs(x).max() + 1e-9) + 1e-9)
    q = e < db
    out, i = [], 0
    while i < m:
        j = i
        while j < m and q[j] == q[i]:
            j += 1
        pause = bool(q[i]) and (j - i) * 0.01 >= min_pause and i > 0 and j < m
        if out and out[-1][0] == pause:
            out[-1] = (pause, out[-1][1], j * hop)
        else:
            out.append((pause, i * hop, j * hop))
        i = j
    out[-1] = (out[-1][0], out[-1][1], len(x))
    return out


def pace(x, sr, syll, target, max_pause, min_pause=0.06, max_tempo=1.3):
    """Speed the talking up towards `target` syllables/s (never slows it down, at most max_tempo) and keep every pause, only
    clamped to [min_pause, max_pause] s: fast like real radio, but it still breathes at the commas and the 'uh's.
    -> (y, tempo used, syllables/s before)"""
    x = np.asarray(x, dtype=np.float32)
    segs = segments(x, sr)
    talk = sum(b - a for p, a, b in segs if not p) / sr
    rate = syll / max(talk, 0.2)
    tempo = float(np.clip(target / rate, 1.0, max_tempo))
    parts = []
    for p, a, b in segs:
        s = x[a:b]
        if p:
            L = int(np.clip(len(s) / sr, min_pause, max_pause) * sr)
            if L < len(s):
                h = L // 2
                s = np.concatenate([s[:h], s[len(s) - (L - h):]])
            parts.append(s)
        else:
            parts.append(wsola(s, tempo, sr))
    return np.concatenate(parts) if parts else x, tempo, rate


# ------------------------------------------------------------------ measurements
def f0_track(x, sr):
    """F0 track for measuring (Harvest: slower but far fewer octave errors than DIO), weak frames unvoiced."""
    pw = _pw()
    x = trim(x, sr, db=-36.0)
    x64 = np.ascontiguousarray(x, dtype=np.float64)
    f0, t = pw.harvest(x64, sr, f0_floor=65.0, f0_ceil=600.0, frame_period=FP)
    win = int(0.02 * sr)
    e = np.array([np.sqrt(np.mean(x64[max(0, int(ti * sr) - win // 2):int(ti * sr) + win // 2] ** 2) + 1e-12) for ti in t])
    return np.where(20 * np.log10(e / (e.max() + 1e-9) + 1e-9) > -28.0, f0, 0.0)


def semitones(a, b):
    return 12.0 * np.log2(a / b)


def end_rise(x, sr, tail_ms=300):
    """Median F0 of the last `tail_ms` of voiced speech minus the utterance median F0, in semitones."""
    f0 = f0_track(x, sr)
    vi = np.where(f0 > 0)[0]
    if len(vi) < 10:
        return float("nan")
    k = int(tail_ms / FP)
    last = f0[vi[-k:]]
    if len(last) < 4:
        return float("nan")
    return float(semitones(np.median(last), np.median(f0[vi])))


def f0_range_st(x, sr):
    """5th-95th percentile F0 range in semitones, and the median F0 in Hz."""
    f0 = f0_track(x, sr)
    v = f0[f0 > 0]
    if len(v) < 10:
        return 0.0, 0.0
    return float(semitones(np.percentile(v, 95), np.percentile(v, 5))), float(np.median(v))


def rate_syll(x, sr, syll):
    """Syllables per second over the speech (silence at both ends removed)."""
    d = len(trim(x, sr)) / sr
    return syll / max(d, 1e-3)
