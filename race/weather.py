"""Weather for one race: a seeded rain script, track wetness that builds and dries, wet grip per compound.

  rain r(t) in 0..1: up to two rain cells (start, length, peak) with 2-minute ramps, seeded per race.
  wetness w: dw/dt = 0.004 r (1 - w) - 0.0016 (1 - r) w (0.4 + 0.6 traffic) sky     (traffic = cars on track / 33)
             -> about 3 min of full rain to reach w 0.5; about 15 laps to dry from 0.8 to 0.2 under a fair sky.
  rain kind: heavy rain (r >= 0.6) soaks the track faster than light rain, since wetting scales with r.
  sky: seeded per race: cloudy dries the track slower (x0.6), sunny faster (x1.5), fair as before.
  snow: one weekend in twenty is cold (SNOW_CHANCE): what falls then is snow. It covers the track (cover 0..1:
             dc/dt = 0.0045 r (1 - c) - 0.0012 (1 - r) c (0.4 + 0.6 traffic)), melts into some water under the wheels
             (wetness, at 0.6 of rain's rate) and costs grip on top of it (snow_grip), least on wets.
  grip multiplier by compound vs w (piecewise linear), crossovers: slicks -> inters at w~0.22, inters -> wets
  at w~0.78. Inters/wets overheat and wear fast on a dry track.
  qualifying keeps the weather it starts with: the same rain and the same wetness for everybody, all session (hold).
  The script moves on when the race's grid forms, and until then the forecast counts down to that.
  forecast: one entry a minute for 20 minutes, noisier further ahead, the same for every bot.
"""
import os
import random

DEFAULT_RAIN_CHANCE = 0.60
W_PTS = (0.0, 0.2, 0.4, 0.6, 0.8, 1.0)
GRIP = {
    "soft":   (1.06, 0.88, 0.72, 0.60, 0.52, 0.46),
    "medium": (1.00, 0.83, 0.68, 0.57, 0.49, 0.44),
    "hard":   (0.955, 0.79, 0.65, 0.54, 0.47, 0.42),
    "inter":  (0.86, 0.85, 0.82, 0.77, 0.71, 0.64),
    "wet":    (0.76, 0.76, 0.75, 0.74, 0.72, 0.70),
}
WET_TYRES = {"inter": (0.86, 1.6), "wet": (0.76, 1.3)}   # (dry grip, wear rate) like server.TYRES
RAMP = 120.0
SKY = {"cloudy": 0.6, "fair": 1.0, "sunny": 1.5}   # drying-rate multiplier
HEAVY = 0.6
BLOCK = 95 * 60.0        # one normal race weekend's session: up to two rain cells; longer races are made of several


def rain_kind(r):
    return "heavy" if r >= HEAVY else "light" if r > 0.05 else "none"


def grip_at(compound, w):
    """Absolute grip factor (same scale as TYRES grip) for a compound at wetness w."""
    row = GRIP.get(compound, GRIP["medium"])
    w = 0.0 if w < 0 else 1.0 if w > 1 else w
    i = min(len(W_PTS) - 2, int(w / 0.2))
    u = (w - W_PTS[i]) / 0.2
    return row[i] + (row[i + 1] - row[i]) * u


def wet_wear(compound, w):
    """Extra wear multiplier for wet-weather tyres on a drying track."""
    if compound == "inter":
        return 1.0 + 3.0 * max(0.0, 0.2 - w) / 0.2
    if compound == "wet":
        return 1.0 + 4.0 * max(0.0, 0.35 - w) / 0.35
    return 1.0


SNOW_CHANCE = float(os.environ.get("PITWALL_SNOW_CHANCE", "0.05"))
SNOW_LOSS = 0.20                 # grip a full cover takes from every tyre: part of the road's grip (race/dynamics.py sample)
SNOW_TYRE = {"inter": 1.0, "wet": 1.05}     # and what the tread makes of it; slicks find little to bite on
SNOW_SLICK = 0.78


def snow_grip(compound, cover):
    """A compound's own grip factor on snow, on top of the road's (1 - SNOW_LOSS x cover)."""
    return 1.0 + (SNOW_TYRE.get(compound, SNOW_SLICK) - 1.0) * min(1.0, max(0.0, cover))


def surface_wet(surface, base, w):
    if surface == "kerb":
        return base - 0.12 * w
    if surface == "grass":
        return base - 0.15 * w
    return base


class Weather:
    def __init__(self, seed, length_s=95 * 60.0, chance=DEFAULT_RAIN_CHANCE, cells=None, sky=None, snow=None):
        """cells: explicit [(start_s, duration_s, peak)] (tests); otherwise seeded: rain with `chance`.
        sky: one of SKY (tests); otherwise seeded from `seed` alone, so a restored session keeps it.
        snow: is this a cold weekend? Seeded from `seed` too, but explicit cells are rain unless told otherwise."""
        rng = random.Random(seed)
        cold = random.Random("snow-%s" % (seed,)).random() < SNOW_CHANCE
        self.snow = bool(snow) if snow is not None else cells is None and cold
        if self.snow and cells is None and snow is None:
            chance = 1.0                       # a cold weekend always brings snow
        self.cover = 0.0                       # snow lying on the track, 0..1
        if cells is None:
            cells = []
            if rng.random() < chance:
                for _ in range(1 + (rng.random() < 0.35)):
                    cells.append((rng.uniform(0, 0.55 * min(length_s, BLOCK)), rng.uniform(6, 25) * 60.0, rng.uniform(0.3, 1.0)))
            for i in range(1, int(length_s // BLOCK)):      # an endurance race: each further block has its own chance of rain
                if rng.random() < chance:
                    cells.append((BLOCK * (i + rng.uniform(0, 0.7)), rng.uniform(6, 25) * 60.0, rng.uniform(0.3, 1.0)))
        self.cells = sorted(cells)
        self.seed = seed
        self.sky = sky or random.Random("sky-%s" % (seed,)).choices(list(SKY), (0.3, 0.4, 0.3))[0]
        self.t = 0.0
        self.w = 0.0
        self.hold = False   # standing still: qualifying (Sim.race_rules)
        self.lead = 0.0     # s until it moves on

    EARLY = 0.25            # chance that a weekend's first rain is already falling when qualifying starts

    def open(self, early=EARLY):
        """The weather as qualifying starts: dry, or (with the chance `early`, when this weekend has rain) its first rain
        at full strength, on a track as wet as the rain so far has made it."""
        rng = random.Random("open-%s" % (self.seed,))
        if self.cells and rng.random() < early:
            _, dur, peak = self.cells[0]
            self.cells = [(-rng.uniform(RAMP, dur - RAMP), dur, peak)] + self.cells[1:]
        if self.cells and self.cells[0][0] < 0:
            self.t = self.cells[0][0]
            while self.t < 0:
                self.step(min(1.0, -self.t), 0.0)
            self.t = 0.0

    def rain(self, t):
        r = 0.0
        for start, dur, peak in self.cells:
            if start <= t <= start + dur:
                up = min(1.0, (t - start) / RAMP)
                down = min(1.0, (start + dur - t) / RAMP)
                r = max(r, peak * min(up, down))
        return r

    def step(self, dt, traffic):
        r = self.rain(self.t)
        if self.snow:
            self.cover += (0.0045 * r * (1 - self.cover) - 0.0012 * (1 - r) * self.cover * (0.4 + 0.6 * traffic)) * dt
            self.cover = 0.0 if self.cover < 1e-6 else min(1.0, self.cover)
        self.w += ((0.0024 if self.snow else 0.004) * r * (1 - self.w) - 0.0016 * (1 - r) * self.w * (0.4 + 0.6 * traffic) * SKY[self.sky]) * dt
        self.w = 0.0 if self.w < 1e-6 else 1.0 if self.w > 1 else self.w
        self.t += dt

    def forecast(self):
        out = []
        for m in range(1, 21):
            t = self.t + 60.0 * m - self.lead
            truth = self.rain(max(self.t, t))
            rng = random.Random(hash((self.seed, int(t // 60))) & 0xFFFFFFFF)
            sigma = 0.05 + 0.25 * (m / 20.0)
            est = min(1.0, max(0.0, truth + rng.gauss(0, sigma)))
            p = min(1.0, max(0.0, (1.0 if truth > 0.05 else 0.0) * (1 - sigma) + sigma * rng.random()))
            out.append({"in_s": 60 * m, "rain_p": round(p, 2), "intensity": round(est, 2)})
        return out

    def dump(self):
        """What another process (F2, F3) or the server after a restart needs to carry this weather on."""
        return {"seed": self.seed, "cells": self.cells, "t": self.t, "w": self.w, **({"snow": True, "cover": self.cover} if self.snow else {})}

    @classmethod
    def load(cls, d):
        wx = cls(d["seed"], cells=[tuple(c) for c in d["cells"]], snow=d.get("snow", False))
        wx.t, wx.w, wx.cover = d["t"], d["w"], d.get("cover", 0.0)
        return wx

    def public(self):
        """In a cold weekend "rain" is how hard it snows, and "snow" (cover) and "snowing" say so; otherwise those are absent."""
        r = self.rain(self.t)
        out = {"rain": r, "wetness": self.w, "kind": rain_kind(r), "sky": self.sky,
               "grip": {k: grip_at(k, self.w) for k in GRIP}}
        if self.snow:
            out.update(snow=self.cover, snowing=r > 0.05,
                       grip={k: g * (1 - SNOW_LOSS * self.cover) * snow_grip(k, self.cover) for k, g in out["grip"].items()})
        return out

    def tyre_wet(self):
        """Wetness for choosing a tyre: snow on the road counts towards it too."""
        return self.w + 0.28 * self.cover

    def slippery(self):
        """Too wet, or too much snow lying, for DRS: a medium has lost about 28% of its grip."""
        return self.w + 0.5 * self.cover >= 0.35

    def legacy_tyre(self, wanted):
        """v1 bots can't choose wet tyres: the legacy crew fits what the track needs."""
        if self.tyre_wet() > 0.75:
            return "wet"
        if self.tyre_wet() > 0.3:
            return "inter"
        return wanted
