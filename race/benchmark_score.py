"""The benchmark's scores, worked out from its sessions (race/benchmark.py keeps those). Pure functions, no state.

A session is {"kind": "solo", "key", "game", "event", "quali", "stint", "laps", "inc", "out"} or
{"kind": "race", "game", "event", "m", "cars": [{"key", "slot", "pos", "laps", "won", "lost", "inc", "out", "best"}]}; a key is
"team:version", slot and pos count from 0. All scores are 0..100:

  quali, pace   100 = the fastest version there is, and every 1% slower costs POINTS_PER_PERCENT. Not every version has
                driven every circuit, so a version's gap comes from a fit of log(time) = version + circuit. A session
                without a time (no valid lap, no finish) counts as 0.
  craft         50 = finishes where a car with its pace and its grid slot normally finishes, and each place better or worse is
                PLACE_POINTS. "Normally" is a straight-line fit over all the benchmark's races, and a car's pace is the best it
                has shown anywhere, laps in those races included: holding back alone on the track doesn't lower the bar.
  clean         100 = no incidents; it halves with every HALF_AT incidents per 10 laps.
  overall       WEIGHTS of those four.

One rule for a changed game: sessions of different games are never mixed. A version keeps the scores of the last game it was
fully tested in, marked "old", until it has FAIR sessions of each kind in the current one; from then on only those count. A new
script gets no times until it has met versions that were already known before the change: else the first few would only be
compared with each other.

What a session says about a bot: a version that was out in all of its first GIVE_UP sessions has failed ("problem"), and gets a
0 for whatever it has no score for. One that was TOO_SLOW every time has no scores at all. One that was only sometimes gets a 0
for those, and so does one that slowed down until the round's time was up: there is nothing to gain from stalling when a session
goes badly. A session the round had no time for ("cut") says nothing, and counts for nothing.

The ± is a 95% interval from how much a version's own sessions differ from each other: s * t / sqrt(n). With few sessions
s leans on what is usual for all versions (as PRIOR extra sessions), so one lucky run doesn't look certain.
"""
import collections
import math

import numpy as np

WEIGHTS = {"quali": 0.20, "pace": 0.40, "craft": 0.25, "clean": 0.15}
POINTS_PER_PERCENT = 5.0
PLACE_POINTS = 10.0
HALF_AT = 5.0
PRIOR = 3
SPREAD = 15.0
SLOW = 0.25          # a time this much (log) over the circuit's median is an accident: it scores, but doesn't steer the fit
FAIR = 3             # solo sessions and races in a new game before its scores replace the old ones
GIVE_UP = 3          # sessions, all of them out, after which a version has failed
CONNECTED = 3        # versions that must have met on the same circuits before anyone's times are scored
TOO_SLOW = "too slow to test"        # (race/benchmark_run.py)
T95 = (12.71, 4.30, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.20, 2.18, 2.16, 2.14, 2.13)


def t95(df):
    return T95[max(1, int(df)) - 1] if df <= len(T95) else 1.96 + 2.5 / df


def fit_times(obs):
    """obs: [(version, circuit, seconds)] -> ({version: v}, {circuit: c}) with log(seconds) ~ v + c, least squares."""
    by = collections.defaultdict(list)
    for _, c, s in obs:
        by[c].append(math.log(s))
    mid = {c: float(np.median(v)) for c, v in by.items()}
    obs = [(v, c, math.log(s) - mid[c]) for v, c, s in obs if math.log(s) - mid[c] < SLOW]
    vs, cs = sorted({o[0] for o in obs}), sorted({o[1] for o in obs})
    if not obs:
        return {}, {}
    iv, ic = {v: i for i, v in enumerate(vs)}, {c: len(vs) + i for i, c in enumerate(cs)}
    n = len(vs) + len(cs)
    A, b = np.zeros((n, n)), np.zeros(n)
    for v, c, y in obs:
        i, j = iv[v], ic[c]
        A[i, i] += 1
        A[j, j] += 1
        A[i, j] += 1
        A[j, i] += 1
        b[i] += y
        b[j] += y
    A[np.arange(n), np.arange(n)] += 1e-3     # versions that share no circuit: compare each with its circuit's median
    x = np.linalg.solve(A, b)
    return {v: float(x[iv[v]]) for v in vs}, {c: float(x[ic[c]]) + mid[c] for c in cs}


def interval(samples, fitted=0, low=0.0, high=100.0):
    """{key: [sample, ...]} -> {key: [mean, plus or minus]}, the spread shrunk towards the typical one. fitted: how many other
    numbers were worked out from the same samples (the circuits): so much less do they say about the spread."""
    ss = {k: float(np.var(v)) * len(v) for k, v in samples.items() if v}
    free = max(0, sum(len(v) - 1 for v in samples.values() if v) - fitted)
    usual = (sum(ss.values()) + PRIOR * SPREAD ** 2) / (free + PRIOR)       # with nothing to go by yet: SPREAD
    out = {}
    for k in ss:
        n = len(samples[k])
        sd = math.sqrt((ss[k] + PRIOR * usual) / (n - 1 + PRIOR))
        out[k] = [round(min(high, max(low, float(np.mean(samples[k])))), 1),
                  round(min(high - low, t95(n - 1 + PRIOR) * sd / math.sqrt(n)), 1)]
    return out


def connected(obs):
    """The largest group of versions that can be compared: each met another of the group on some circuit."""
    group, seen = set(), set()
    by_v, by_c = collections.defaultdict(set), collections.defaultdict(set)
    for v, c, _ in obs:
        by_v[v].add(c)
        by_c[c].add(v)
    for start in sorted(by_v):
        if start in seen:
            continue
        mine, todo = {start}, [start]
        while todo:
            for c in by_v[todo.pop()]:
                new = by_c[c] - mine
                mine |= new
                todo += new
        seen |= mine
        group = max(group, mine, key=len)
    return group


def timed(solo, field, enough, before=()):
    """One kind of time -> ({key: [score, ±]}, {key: gap to the fastest in %}, {key: log time against the circuits})."""
    obs = [(r["key"], r["event"], r[field]) for r in solo if r.get(field)]
    group = connected(obs)
    if len(group) < enough or len(group & set(before)) < min(CONNECTED, len(before)):
        return {}, {}, {}
    alone = {k for k, _, _ in obs} - group
    v, c = fit_times([o for o in obs if o[0] in group])
    best = min(v.values(), default=0.0)
    samples = collections.defaultdict(list)
    for r in solo:
        if r["event"] not in c or r["key"] in alone:
            continue                       # nobody has a time there: the circuit's fault, not the bots'
        s = r.get(field)
        samples[r["key"]].append(max(0.0, 100.0 - 100.0 * POINTS_PER_PERCENT * (math.log(s) - c[r["event"]] - best)) if s else 0.0)
    return interval(samples, max(0, len(c) - 1)), {k: round(100.0 * (math.exp(v[k] - best) - 1.0), 2) for k in v}, v


def shown_pace(*fits):
    """{key: the smallest gap to the fastest that a version has shown in any of these fits}."""
    out = {}
    for v in fits:
        best = min(v.values(), default=0.0)
        for k in v:
            out[k] = min(out.get(k, math.inf), v[k] - best)
    return out


def places(races, pace):
    """Places each car won or lost against what its grid slot and solo pace predict: {key: [places, ...]}."""
    rows = []
    slowest = max(pace.values(), default=0.0)
    for r in races:
        m = r["m"]
        order = sorted(r["cars"], key=lambda c: (pace.get(c["key"], slowest), c["slot"]))
        if m > 1:
            rows += [(c["key"], m, c["slot"] / (m - 1), order.index(c) / (m - 1), c["pos"] / (m - 1)) for c in order]
    if not rows:
        return {}
    X = np.array([[1.0, slot, fast] for _, _, slot, fast, _ in rows])
    y = np.array([r[4] for r in rows])
    prior = np.array([0.0, 0.5, 0.5])        # until there are enough races: halfway between the two
    w = np.linalg.solve(X.T @ X + 2.0 * np.eye(3), X.T @ y + 2.0 * prior)
    out = collections.defaultdict(list)
    for (key, m, *_), want, got in zip(rows, X @ w, y):
        out[key].append(float(want - got) * (m - 1))
    return out


def head_to_head(races):
    """{"a|b": [races together, how many a won]} by key, a < b."""
    out = {}
    for r in races:
        cars = sorted(r["cars"], key=lambda c: c["key"])
        for i, a in enumerate(cars):
            for b in cars[i + 1:]:
                e = out.setdefault("%s|%s" % (a["key"], b["key"]), [0, 0])
                e[0] += 1
                e[1] += a["pos"] < b["pos"]
    return out


def table(sessions, game=None, current=None):
    """{key: {"scores": {name: [score, ±]}, "solo", "races", "quali_gap", "pace_gap", "places", "won", "lost", "inc10", "out",
    "era", "old", "problem", "why"}}, each version by the rule for a changed game above. game: the current one (None: the last
    one seen). current: the versions that are still tested (None: all)."""
    eras = list(dict.fromkeys(r["game"] for r in reversed(sessions) if r["kind"] in ("solo", "race")))      # newest first
    game = game or (eras[0] if eras else None)
    eras.sort(key=lambda g: g != game)
    found = collections.defaultdict(list)                # key -> its rows, newest game first
    past = {}
    for g in reversed(eras):
        before = {k for k, has in past.items() if has and (current is None or k in current)}
        for key, row in one_game([r for r in sessions if r["game"] == g], before).items():
            found[key].insert(0, dict(row, era=g, old=g != game))
            past[key] = past.get(key) or "overall" in row["scores"] and not row["problem"]
    out = {}
    for key, rows in found.items():
        full = [r for r in rows if (r["solo"] + r["races"] >= GIVE_UP if r["problem"] else "overall" in r["scores"])]
        fair = [r for r in full if r["problem"] or min(r["solo"], r["races"]) >= FAIR]
        out[key] = (fair or full or rows)[0]
    return out


def keys_of(r):
    return [r["key"]] if r["kind"] == "solo" else r["keys"] if r["kind"] == "cut" else [c["key"] for c in r["cars"]]


def one_game(sessions, before=()):
    """The scores of one game. before: versions that had scores in the game before it."""
    solo, races = [r for r in sessions if r["kind"] == "solo"], [r for r in sessions if r["kind"] == "race"]
    teams, tries, timely = set(), collections.Counter(), set()
    for r in sessions:
        teams |= {k.split(":")[0] for k in keys_of(r)}
    for r in solo:
        tries[r["key"].split(":")[0]] += 1
        if r["quali"] or r["stint"]:
            timely.add(r["key"].split(":")[0])
    enough = min(CONNECTED, len([t for t in teams if t in timely or tries[t] < GIVE_UP]))        # (some never set a time)
    before = [k for k in before if k.split(":")[0] in timely or tries[k.split(":")[0]] < GIVE_UP]
    q, q_gap, fast = timed(solo, "quali", enough, before)
    p, p_gap, pace = timed(solo, "stint", enough, before)
    laps = fit_times([(c["key"], r["event"], c["best"]) for r in races for c in r["cars"] if c.get("best")])[0]
    gained = places(races, shown_pace(fast, pace, laps))
    count, clean, why = collections.defaultdict(collections.Counter), collections.defaultdict(list), {}
    for r, c in [(r, r) for r in solo] + [(r, c) for r in races for c in r["cars"]]:
        k = count[c["key"]]
        k["solo" if r["kind"] == "solo" else "races"] += 1
        k["out"] += bool(c.get("out"))
        k["slow"] += c.get("out") == TOO_SLOW
        if c.get("out"):
            why[c["key"]] = c["out"]
        for f in ("laps", "won", "lost", "inc"):
            k[f] += c.get(f) or 0
        clean[c["key"]].append(100.0 * 0.5 ** (10.0 * c["inc"] / c["laps"] / HALF_AT) if c["laps"] else 0.0)
    got = {"quali": q, "pace": p, "clean": interval(clean),
           "craft": interval({k: [50.0 + PLACE_POINTS * x for x in v] for k, v in gained.items()})}
    out = {}
    for key, k in count.items():
        n = k["solo"] + k["races"]
        slow, failed = k["slow"] == n, n >= GIVE_UP and k["out"] == n
        s = {} if slow else {name: got[name][key] for name in WEIGHTS if key in got[name]}
        if failed and not slow:
            s = {name: s.get(name, [0.0, 0.0]) for name in WEIGHTS}
        if len(s) == len(WEIGHTS):
            s["overall"] = [round(sum(w * s[n][0] for n, w in WEIGHTS.items()), 1),
                            round(math.sqrt(sum((w * s[n][1]) ** 2 for n, w in WEIGHTS.items())), 1)]
        out[key] = {"scores": s, "solo": k["solo"], "races": k["races"], "quali_gap": q_gap.get(key), "pace_gap": p_gap.get(key),
                    "places": round(float(np.mean(gained[key])), 2) if gained.get(key) and not slow else None, "won": k["won"], "lost": k["lost"],
                    "inc10": round(10.0 * k["inc"] / k["laps"], 1) if k["laps"] else None, "out": k["out"],
                    "problem": "slow" if slow else "failed" if failed else None, "why": why.get(key) if slow or failed else None}
    return out


def ranks(rows):
    """rows: [[score, ±]] -> [[best rank, worst rank]]: those it can't be told apart from may be on either side."""
    return [[1 + sum(b - e > a + d for b, e in rows), sum(b + e >= a - d for b, e in rows)] for a, d in rows]
