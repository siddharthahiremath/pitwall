"""Dust: every car on loose ground leaves a hanging trail; a car driving through another's trail is blinded by it.

Each car drops a puff every other control tick. A puff's density grows with the car's speed and sliding, scales with
the surface's dust (gravel 1, dirt .7, snow .6, mud .25, tarmac 0) and drops with rain and wet ground. It expands, drifts
with the wind and fades over about 5 s. in_dust (0..1) for a car is how much of other cars' dust it is in right now.
"""
import math

import numpy as np

LIFE = 5.0            # s
EVERY = 2             # a puff per car every this many ticks
MAX_PUFFS = 1500


class Dust:
    def __init__(self):
        self.clear()

    def clear(self):
        self.p = np.zeros((0, 6))       # x, y, density, age, radius0, owner
        self.n = 0
        self.level = {}

    def step(self, dt, cars, wx):
        """cars: [(id, x, y, speed, sliding, surface_dust)] for the cars on the stage; wx: the weather (or None)"""
        self.n += 1
        wind = wx.get("wind", (0.0, 0.0)) if wx else (0.0, 0.0)
        wet = (wx.get("wetness", 0.0) if wx else 0.0)
        rain = (wx.get("rain", 0.0) if wx else 0.0)
        damp = max(0.0, 1.0 - 0.7 * wet - 0.5 * rain)
        p = self.p
        if len(p):
            p[:, 3] += dt
            p[:, 0] += wind[0] * 0.5 * dt
            p[:, 1] += wind[1] * 0.5 * dt
            p = p[p[:, 3] < LIFE]
        if self.n % EVERY == 0:
            new = []
            for cid, x, y, sp, sl, sd in cars:
                if sd <= 0 or sp < 3.0:
                    continue
                d = sd * damp * min(1.0, sp / 22.0) * (1.0 + 0.6 * min(1.0, sl / 25.0))
                if d > 0.02:
                    new.append((x, y, d, 0.0, 2.2, cid))
            if new:
                p = np.vstack([p, np.array(new)]) if len(p) else np.array(new)
        if len(p) > MAX_PUFFS:
            p = p[-MAX_PUFFS:]
        self.p = p
        self.level = {}
        if len(p):
            rad = p[:, 4] + 0.9 * p[:, 3]
            dens = p[:, 2] * np.exp(-p[:, 3] / 2.2)
            for cid, x, y, sp, sl, sd in cars:
                m = p[:, 5] != cid
                if not m.any():
                    continue
                d2 = (p[m, 0] - x) ** 2 + (p[m, 1] - y) ** 2
                r = rad[m]
                w = np.clip(1.0 - d2 / (r * r), 0.0, 1.0) * dens[m]
                tot = float(w.sum())
                if tot > 0.001:
                    self.level[cid] = 1.0 - math.exp(-0.9 * tot)

    def in_dust(self, cid):
        return self.level.get(cid, 0.0)
