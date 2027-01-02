"""Seeded circuits assembled from independently varied sectors and checked for racing."""
import datetime
import math
import random
import re

import numpy as np

from race import hills as HILLS
from track import Track, PIT_OFFSET, _resample

TYPES = {
    # sector pool, smoothing distance (m), length (km), minimum radius (m), DRS zones
    "power": (("coast", "dogleg", "hook", "esses"), (75, 110), (4.6, 5.6), 40.0, 2),
    "technical": (("infield", "switchback", "esses", "hook"), (62, 92), (3.8, 4.6), 22.0, 1),
    "flowing": (("esses", "coast", "switchback", "dogleg"), (95, 135), (4.4, 5.4), 45.0, 2),
    "street": (("blocks", "infield", "dogleg", "switchback"), (52, 80), (3.8, 4.4), 18.0, 1),
    "mixed": (("coast", "hook", "infield", "esses", "switchback", "dogleg"), (75, 105), (4.2, 5.2), 30.0, 2),
}
# Venues: invented places, named the way real circuits are (Monza, Suzuka, Interlagos): just the place, no
# "Speedway" / "Ring" / "Street Circuit". By race slot the names go round the whole list (16 races a day: no repeat
# within a day, each name back every 4 days).
VENUES = ("Valdoro", "Kessling", "Port Lazen", "Haruno", "Ashcombe", "Montessa", "Nordvik", "Sierra Calma",
          "Belrieux", "Altenbruck", "Kaimana", "Thornleigh", "Castelmora", "Skarholm", "Teramonte", "Glenmarra",
          "Vallonne", "Takamine", "Brackwater", "San Varo", "Wolfsried", "Fjellby", "Coravel", "Lindmoor",
          "Brenzano", "Mirovsk", "Bayhaven", "Saint-Avel", "Shirasagi", "Albaterra", "Hohenfeld", "Copper Flats",
          "Invercairn", "Sorvano", "Ravnby", "Duvallon", "Karvala", "Kingsmere", "Alcarra", "Ostwalde",
          "Riva Alta", "Pine Hollow", "Marenstein", "Zelvara", "Fairholm", "Le Mesnard", "Belovar", "Harrowfield",
          "Esperanza", "Montaval", "Silverpine", "Costa Arena", "Kaltenbach", "Stonebridge", "Vilanova", "Halvik",
          "Ridgeway", "Puerto Lindo", "Lucanne", "Tarvella", "Greywater", "Aldermoor", "Lochvale", "Saltmarsh")
SETTINGS = ("forest", "city")        # what surrounds the circuit: scenery only, the driving is the same


def setting_for(ttype, choice="auto"):
    """The surroundings of a track of this type. `choice` is a setting, or "auto": street circuits run through a city."""
    if choice in SETTINGS:
        return choice
    return "city" if ttype == "street" else "forest"


_RID = re.compile(r"^(\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})$")


def track_name(race_id=None, seed=0):
    """A race's venue. By race slot (YYYY-MM-DD-HHMM, 10-minute steps) so one day never repeats a name;
    a bare seed picks one at random."""
    m = _RID.match(race_id or "")
    if m:
        y, mo, d, hh, mm = map(int, m.groups())
        k = datetime.date(y, mo, d).toordinal() * 144 + hh * 6 + mm // 10   # 90-min races: 9 apart, coprime with 64
        return VENUES[k % len(VENUES)]
    return VENUES[seed % len(VENUES)]


# Routes from the end of the pit straight to the back straight, in metres.
# Either side can be driven in reverse and reflected to form the return sector.
SECTORS = {
    "esses": [(620, 0), (805, 225), (520, 455), (740, 700), (520, 960)],
    "hook": [(620, 0), (810, 320), (150, 530), (420, 960)],
    "dogleg": [(620, 0), (950, 480), (565, 580), (490, 960)],
    "infield": [(620, 0), (710, 300), (165, 330), (215, 640), (650, 700), (555, 960)],
    "coast": [(620, 0), (890, 260), (840, 610), (520, 960)],
    "switchback": [(620, 0), (780, 240), (405, 430), (570, 650), (285, 960)],
    "blocks": [(620, 0), (620, 320), (270, 320), (270, 620), (645, 620), (645, 960)],
}


def _shape(rng, ttype, target):
    pool, rounding, *_ = TYPES[ttype]
    first, last = rng.sample(pool, 2)
    shear = rng.uniform(-0.32, 0.32)

    def sector(name, side):
        height = rng.uniform(0.81, 1.19)
        width = rng.uniform(0.86, 1.16)
        points = []
        for x, y in SECTORS[name]:
            if y not in (0, 960):
                y += rng.uniform(-55, 55)
                x += rng.uniform(-65, 65)
            points.append((side * x * width + shear * y, height * y))
        return points

    east, west = sector(first, 1), sector(last, -1)
    route = east + west[::-1]
    if ttype in ("technical", "street") and rng.random() < 0.7:
        # Break up the back straight with an offset left-right combination.
        a, b = np.array(east[-1]), np.array(west[-1])
        route[len(east):len(east)] = [a + (b - a) * u + (0, dy) for u, dy in
                                      ((0.28, 0), (0.48, -205), (0.72, -205))]

    # Round vertices over a fixed distance along the road. A periodic Gaussian
    # gives progressive turn-in and leaves the middle of long straights flat.
    samples, _ = _resample(route, 5.0)
    sigma = rng.uniform(*rounding) / 5
    radius = math.ceil(4 * sigma)
    kernel = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    x, y = np.array(samples).T
    smooth = np.column_stack([np.convolve(np.pad(axis, radius, mode="wrap"), kernel, "valid")
                              for axis in (x, y)])
    length = np.linalg.norm(smooth - np.roll(smooth, 1, axis=0), axis=1).sum()
    scale = target / length
    line = west[0][0] + 0.57 * (east[0][0] - west[0][0])
    return (smooth * scale).tolist(), (line * scale, 0.0)


def lap_model(t, mu=1.75 * 0.92, kd=0.00265, kdrag=0.00098, power=760e3, mass=800.0):
    """Quick point-mass lap time: corner limits, braking backwards, power-limited acceleration forwards."""
    n = t.n
    k = np.abs(np.array(t.k))
    g = 9.81
    den = k - mu * kd
    vc = np.where(den > 1e-6, np.sqrt(mu * g / np.maximum(den, 1e-6)), 100.0).clip(0, 100.0)
    ds = t.length / n
    v = vc.copy()
    for _ in range(2):
        for i in range(n - 1, -1, -1):
            v[i] = min(v[i], math.sqrt(v[(i + 1) % n] ** 2 + 2 * 0.85 * mu * g * ds))
        for i in range(n):
            vp = v[i - 1]
            acc = min(power / mass / max(vp, 1.0), 13.0) - kdrag * vp * vp
            v[i] = min(v[i], math.sqrt(max(vp * vp + 2 * max(acc, 0.0) * ds, 1.0)))
    return float(np.sum(ds / np.maximum(v, 1.0)))


def check(t, ttype):
    """-> (ok, reason, stats)."""
    _, _, (lmin, lmax), rmin, ndrs = TYPES[ttype]
    L, n = t.length, t.n
    k = np.array(t.k)
    ds = L / n
    if not (lmin * 1000 <= L <= lmax * 1000):
        return False, "length %.0f" % L, {}
    if np.abs(k).max() > 1.0 / rmin:
        return False, "radius %.0f" % (1 / np.abs(k).max()), {}
    if np.abs(np.diff(k)).max() / ds > 0.0012:
        return False, "curvature change", {}
    P = np.array(t.pts)
    sub = P[::4]
    si = np.arange(0, n, 4) * ds
    d = np.sqrt(((sub[:, None, :] - sub[None, :, :]) ** 2).sum(-1))
    gap = np.abs(si[:, None] - si[None, :])
    gap = np.minimum(gap, L - gap)
    if (d[gap > 250.0] < 90.0).any():
        return False, "too close to itself", {}
    # pit section and grid zone around the line
    def ks(s0, s1):
        idx = [int(((s % L) / ds)) % n for s in np.arange(s0, s1, ds)]
        return np.abs(k[idx]).max()
    if ks(L - 420.0, L + 270.0) > 1 / 400.0:
        return False, "pit section not straight", {}
    if ks(L - 320.0, L) > 1 / 2000.0:
        return False, "grid not straight", {}
    pit = np.array([t.point_at((s) % L, PIT_OFFSET - 6.0)[:2] for s in np.arange(L - 400.0, L + 250.0, 20.0)])
    far = np.array([abs(((i * ds - (L - 75.0)) + L / 2) % L - L / 2) > 420.0 for i in range(0, n, 4)])
    dp = np.sqrt(((pit[:, None, :] - sub[None, far, :]) ** 2).sum(-1))
    if dp.size and dp.min() < 60.0:
        return False, "pit lane too close to the track", {}
    # DRS straights (as the server computes them)
    look = int(round(150.0 / ds))
    straight = np.array([np.abs(k[(i + np.arange(look)) % n]).max() < 1 / 700 for i in range(n)])
    runs, cur = [], 0
    start = int(np.argmin(straight)) if not straight.all() else 0
    for j in range(n + 1):
        if j < n and straight[(start + j) % n]:
            cur += 1
        else:
            if cur:
                runs.append(cur * ds)
            cur = 0
    if sum(r >= 400.0 for r in runs) < ndrs:
        return False, "too few DRS straights", {}
    # Count distinct curvature peaks above 1/260, including a right-hander.
    peaks = [i for i in range(n) if abs(k[i]) > 1 / 260 and abs(k[i]) >= abs(k[i - 1]) and abs(k[i]) > abs(k[(i + 1) % n])]
    if not 5 <= len(peaks) <= 24:
        return False, "%d corners" % len(peaks), {}
    if sum(k[i] < 0 for i in peaks) < 1:
        return False, "no right-handers", {}
    lm = lap_model(t)
    if not 46.0 <= lm <= 72.0:
        return False, "lap model %.1f s" % lm, {}
    return True, "ok", {"length": L, "corners": len(peaks), "right": int(sum(k[i] < 0 for i in peaks)),
                        "drs": len([r for r in runs if r >= 400]), "lap_model": lm, "min_radius": 1 / np.abs(k).max()}


def candidate(seed, ttype):
    rng = random.Random(seed)
    lmin, lmax = TYPES[ttype][2]
    target = rng.uniform(lmin, lmax) * 1000
    dense, start = _shape(rng, ttype, target)
    meta = {"id": "gen-%d" % (seed % 10 ** 12), "type": ttype, "seed": seed % 10 ** 12,
            "name": track_name(seed=seed),
            "scenery_seed": (seed // 7) % 10 ** 9, "setting": setting_for(ttype)}
    return Track(dense, start, meta, dense=True)


def generate(slot_or_seed, ttype=None, tries=300, drive_check=None):
    """A checked track for a schedule slot ({"race_id", "type"}) or (seed, type). Falls back to the Classic."""
    if isinstance(slot_or_seed, dict):
        from race.schedule import seed_for
        seed, ttype = seed_for("track-" + slot_or_seed["race_id"]), slot_or_seed["type"]
    else:
        seed = slot_or_seed
    if ttype not in TYPES:
        return Track()
    for attempt in range(tries):
        s = (seed * 1000003 + attempt * 7919) % (2 ** 61)
        try:
            t = candidate(s, ttype)
        except Exception:
            continue
        ok, why, stats = check(t, ttype)
        if not ok:
            continue
        t.set_hills(HILLS.generate(t, ttype, s))
        if drive_check is None or drive_check(t):
            t.meta["stats"] = stats
            if isinstance(slot_or_seed, dict):
                t.meta["name"] = track_name(slot_or_seed["race_id"])
            return t
    return Track()
