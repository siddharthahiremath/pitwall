"""Hills: the height of the land under a generated circuit.

One smooth height field for the whole map, so the road, the run-off, the scenery and the physics all agree:

    H(x, y) = M(d) * sum_i a_i cos(kx_i x + ky_i y + phase_i)        metres

M is 0 around the pit straight and 1 far from it (d = distance to that straight), so the grid, the pit lane and the garages
stay flat. The waves are long (800 m and up): sections of the lap climb, crest and drop, nothing is a bump.
The 3D view draws the same formula (static/js/three/hills.js); change both together.

What a slope does to a car (Car.on_hill in server.py): gravity pulls it down the slope, g * grade; and over a crest the
road falls away, in a dip it pushes back, so the tyres carry g + v^2 * curvature. A track without hills is exactly flat.
"""
import math
import random

import numpy as np

# steepest climb or drop along the lap, by track type (0.06 = 6 %)
GRADES = {"power": (.030, .050), "technical": (.045, .070), "flowing": (.045, .075), "street": (.030, .055), "mixed": (.040, .065)}
MAX_CURVATURE = 1 / 1500.0       # sharpest crest or dip, 1/m: at 80 m/s it takes away (or adds) 4.3 m/s^2
FLAT, RAMP = 110.0, 560.0        # flat within FLAT of the pit straight, full height RAMP further out


class Hills:
    def __init__(self, waves, flat):
        self.waves = [tuple(w) for w in waves]      # (kx, ky, phase, amplitude)
        self.flat = tuple(flat)                     # (ax, ay, bx, by): the straight that stays level

    @classmethod
    def load(cls, meta):
        return cls(meta["waves"], meta["flat"]) if meta else None

    def dump(self):
        return {"waves": [[round(v, 9) for v in w] for w in self.waves], "flat": [round(v, 2) for v in self.flat],
                "inner": FLAT, "ramp": RAMP}

    def height(self, x, y):
        """Height in metres; x and y may be arrays."""
        x, y = np.asarray(x, float), np.asarray(y, float)
        ax, ay, bx, by = self.flat
        ex, ey = bx - ax, by - ay
        u = np.clip(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1)
        t = np.clip((np.hypot(x - ax - ex * u, y - ay - ey * u) - FLAT) / RAMP, 0, 1)
        mask = t * t * t * (t * (6 * t - 15) + 10)
        return mask * sum(a * np.cos(kx * x + ky * y + ph) for kx, ky, ph, a in self.waves)

    def profile(self, track):
        """Along the centreline: height, grade (rise per metre), vertical curvature, and the gradient of the land (x, y)."""
        p, L = np.array(track.pts), track.length
        z = self.height(p[:, 0], p[:, 1])
        ds = L / track.n
        # the points are ~4 m apart: differences over +-2 of them smooth out their uneven spacing
        grade = (np.roll(z, -2) - np.roll(z, 2)) / (4 * ds)
        curv = (np.roll(z, -3) - 2 * z + np.roll(z, 3)) / (9 * ds * ds)
        e = 1.0
        gx = (self.height(p[:, 0] + e, p[:, 1]) - self.height(p[:, 0] - e, p[:, 1])) / (2 * e)
        gy = (self.height(p[:, 0], p[:, 1] + e) - self.height(p[:, 0], p[:, 1] - e)) / (2 * e)
        return z, grade, curv, gx, gy


def generate(track, ttype, seed):
    """Hills for a finished layout: its own random stream, so the layout of a seed never depends on them."""
    rng = random.Random("hills-%s" % seed)
    waves = []
    turn = rng.uniform(0, math.pi)
    for i in range(5):
        k = 2 * math.pi / rng.uniform(800, 1700)
        a = turn + i * math.pi / 5 + rng.uniform(-.25, .25)          # spread over all directions
        waves.append((k * math.cos(a), k * math.sin(a), rng.uniform(0, 2 * math.pi), rng.uniform(.6, 1.0) * .01 / k))
    ax, ay, _ = track.point_at(track.length - 420.0)
    bx, by, _ = track.point_at(270.0)
    h = Hills(waves, (ax, ay, bx, by))
    _, grade, curv, _, _ = h.profile(track)
    k = min(rng.uniform(*GRADES[ttype]) / max(1e-9, np.abs(grade).max()), MAX_CURVATURE / max(1e-12, np.abs(curv).max()))
    return Hills([(kx, ky, ph, a * k) for kx, ky, ph, a in waves], h.flat).dump()
