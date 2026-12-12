"""Rally stages: procedural closed loops of forest road (raced for many laps), with the terrain around them.

Coordinates: x, y on the ground plane (metres), z up. `s` is distance along the loop from the start / finish line
(s = 0), 0 <= s < length; it wraps back to 0 at the line. The grid sits just behind the line, on a straight.
Lateral offset `lat` is + to the LEFT of the direction of travel (as in the Grand Prix).
Point i and point (i + 1) % n are neighbours: the road closes on itself.

Everything is deterministic from (seed, theme, length), so the server, the bots and the viewer agree.
"""
import base64
import math
import random
import array

import numpy as np

DS = 2.0                 # centreline spacing (m)
# the one big jump per map (see Stage.mega_profile): kicker slope, landing slope, run-up and its grade, the climb
# back's grade, how hard the kicker and the run-out may bend (m/s^2 of extra load), how much faster than the
# landing speed a car may come and still land on the slope, the speed the landing hill's top follows (x vl)
MJ_KICK, MJ_SLOPE, MJ_RUN, MJ_RISE_GRADE, MJ_CLIMB, MJ_KICK_FLAT = 0.24, 0.45, 60.0, 0.05, 0.10, 8.0
MJ_KICK_G, MJ_RUNOUT_G, MJ_OVER, MJ_HILL = 5.0, 8.0, 1.06, 0.92
G = 9.81
# (landing speed, how bent the road may be under the flight, and in the steep half of the run-out): the biggest
# jump that fits the map
MJ_TRIES = [(30.0, 1 / 500.0, 1 / 250.0), (30.0, 1 / 300.0, 1 / 250.0), (27.0, 1 / 300.0, 1 / 250.0),
            (24.0, 1 / 300.0, 1 / 250.0), (21.0, 1 / 300.0, 1 / 250.0), (18.0, 1 / 300.0, 1 / 250.0),
            (15.0, 1 / 300.0, 1 / 250.0), (18.0, 1 / 150.0, 1 / 120.0), (15.0, 1 / 100.0, 1 / 80.0),
            (15.0, 1 / 60.0, 1 / 40.0), (15.0, 1 / 30.0, 1 / 20.0)]
START_S = 0.0            # the start / finish line
CROWN = 0.025            # road crown: the edges sit this much lower per metre from the middle
DITCH_W = 1.4            # metres of ditch beside the road
TREE_KINDS = ("pine", "birch", "rock", "spruce")
# the land around the road: one height field G(x, y) everywhere (smoothed road height + hills that grow away from the
# road); beside the road the ground runs from the ditch into G over BLEND metres (a cutting where G is higher, an
# embankment where it is lower). G's slow parts live on a TC-metre grid; the viewer gets the whole ground on a VC grid.
BLEND = 16.0
TC, TMARGIN = 8.0, 260.0
VC, VMARGIN = 3.0, 150.0
NOHEIGHT = -32768        # viewer grid: no ground here (under the road ribbon)
# the service park: a flat pad beside the road just before the start line. A car wrecked on the stage is towed
# here, repaired, and rejoins at the line. PIT_E0..PIT_E1: metres beyond the road edge; slots: where cars park
PIT_LEN, PIT_E0, PIT_E1 = 62.0, 2.0, 21.0
PIT_ROWS = (9.2, 14.2)                      # the two rows of bays (metres beyond the road edge); the aisle between them
PIT_AISLE, PIT_LANE, PIT_LANE_W = 11.7, 4.6, 3.4   # the aisle between the rows, the pit lane along the road side, its width
PIT_TAPER0, PIT_TAPER_LEN, PIT_MERGE_E = 8.0, 40.0, -1.6   # the exit: stays in the lane until PIT_TAPER0 m before the line, then
# tapers over PIT_TAPER_LEN m to PIT_MERGE_E (negative = inside the road edge), i.e. it joins the road past the line
PIT_SLOTS = [(s, e) for e in PIT_ROWS for s in (6.0, 15.0, 24.0, 33.0, 42.0, 51.0)]   # (from s0, beyond the edge)

# surface: mu (peak grip), B / C (tyre curve: B sets the slip angle of the peak, C how much grip a slide keeps),
# roll (rolling resistance x load), kin (grip kept while the wheels spin or lock), rough (bump height, m),
# dust (how much dust it throws, for the viewer)
# (mu below = tyre grip, x1.5 over the original table: the single place the traction boost lives)
SURFACES = {
    "tarmac": {"mu": 1.65, "B": 13.0, "C": 1.45, "roll": 0.014, "kin": 0.78, "rough": 0.004, "dust": 0.0},
    "gravel": {"mu": 1.41, "B": 11.0, "C": 1.32, "roll": 0.034, "kin": 0.93, "rough": 0.030, "dust": 1.0},
    "dirt":   {"mu": 1.44, "B": 11.0, "C": 1.38, "roll": 0.026, "kin": 0.88, "rough": 0.022, "dust": 0.7},
    "snow":   {"mu": 0.75, "B": 10.0, "C": 1.22, "roll": 0.030, "kin": 0.95, "rough": 0.015, "dust": 0.6},
    "mud":    {"mu": 0.84, "B": 9.0, "C": 1.20, "roll": 0.065, "kin": 0.95, "rough": 0.035, "dust": 0.25},
    "verge":  {"mu": 0.68, "B": 7.0, "C": 1.18, "roll": 0.110, "kin": 0.85, "rough": 0.050, "dust": 0.4},
    "snowbank": {"mu": 0.57, "B": 7.0, "C": 1.20, "roll": 0.140, "kin": 0.95, "rough": 0.030, "dust": 0.9},
}
ROAD_SURFACES = ("tarmac", "gravel", "dirt", "snow", "mud")
SURF_INDEX = {k: i for i, k in enumerate(SURFACES)}
SURF_NAMES = list(SURFACES)

THEMES = {
    #           road      patches (surface, share)        half-width  trees/m2 (near, mid, far)
    #           jumps, kickers (series of 2-3 small jumps), bumps (rough whoops sections), crests: (min, max) per lap
    #           hills: elevation amplitude (m), cross: side slope, grade: steepest road gradient
    "forest":   {"road": "gravel", "patch": [("dirt", 0.25)], "hw": 4.0, "trees": (0.050, 0.030, 0.012), "kinds": (0, 0, 3, 1),
                 "jumps": (5, 7), "kickers": (1, 2), "bumps": (1, 3), "crests": (2, 4), "hills": 12.0, "cross": 0.4, "verge": "verge", "ditch": 0.35, "grade": 0.10, "relief": 14.0},
    "mountain": {"road": "tarmac", "patch": [("gravel", 0.12)], "hw": 4.3, "trees": (0.012, 0.012, 0.008), "kinds": (2, 0, 3, 2),
                 "jumps": (1, 3), "kickers": (0, 1), "bumps": (0, 1), "crests": (3, 5), "hills": 38.0, "cross": 0.8, "verge": "verge", "ditch": 0.25, "grade": 0.14, "relief": 48.0},
    "snow":     {"road": "snow", "patch": [("gravel", 0.10)], "hw": 4.15, "trees": (0.040, 0.030, 0.014), "kinds": (3, 3, 0, 1),
                 "jumps": (3, 5), "kickers": (1, 2), "bumps": (1, 2), "crests": (2, 4), "hills": 10.0, "cross": 0.35, "verge": "snowbank", "ditch": -0.45, "grade": 0.09, "relief": 12.0},
    "mud":      {"road": "gravel", "patch": [("mud", 0.30)], "hw": 3.85, "trees": (0.055, 0.035, 0.014), "kinds": (1, 1, 0, 3),
                 "jumps": (3, 5), "kickers": (1, 2), "bumps": (2, 3), "crests": (2, 3), "hills": 9.0, "cross": 0.35, "verge": "verge", "ditch": 0.40, "grade": 0.09, "relief": 8.0},
    "mixed":    {"road": "tarmac", "patch": [], "hw": 4.2, "trees": (0.030, 0.022, 0.010), "kinds": (0, 1, 2, 3),
                 "jumps": (3, 5), "kickers": (1, 2), "bumps": (1, 2), "crests": (2, 4), "hills": 16.0, "cross": 0.55, "verge": "verge", "ditch": 0.30, "grade": 0.10, "relief": 18.0},
}

# pace-note corner scale (as co-drivers call it): 1 = hairpin ... 6 = nearly flat
SEVERITY_R = ((1, 0.0, 15.0), (2, 15.0, 25.0), (3, 25.0, 40.0), (4, 40.0, 65.0), (5, 65.0, 100.0), (6, 100.0, 180.0))

_A = ("Black", "Raven", "Silver", "Hollow", "Elk", "Frost", "Cedar", "Wolf", "Ember", "Moss", "Granite", "Juniper",
      "Storm", "Larch", "Fern", "Copper", "Owl", "Thunder", "Bracken", "Lynx", "Heron", "Ash", "Birch", "Iron")
_B = ("Ridge", "Forest", "Pass", "Run", "Woods", "Hollow", "Descent", "Climb", "Crossing", "Valley", "Gorge", "Trail",
      "Fell", "Moor", "Clearing", "Bends")
_R1 = ("Nord", "Ash", "Kest", "Vel", "Tor", "Mar", "Hal", "Sil", "Dra", "Bram", "Lun", "Oster", "Cal", "Vint")
_R2 = ("wald", "vale", "rel", "mark", "heim", "moor", "dal", "fjell", "wood", "stad", "berg", "holm")


def event_name(seed):
    r = random.Random(seed * 7919 + 3)
    return "Rally " + r.choice(_R1) + r.choice(_R2)


def stage_name(rng):
    return rng.choice(_A) + " " + rng.choice(_B)


def _hash01(ix, iy, seed):
    h = (ix * 374761393 + iy * 668265263 + seed * 1274126177) & 0xFFFFFFFF
    h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((h ^ (h >> 16)) & 0xFFFF) / 32767.5 - 1.0


_VCELL = {}          # (ix, iy, seed) -> (a, b - a, c - a, a - b - c + d): a car asks about the same few cells thousands of times


def vnoise(x, y, seed):
    """Smooth value noise in [-1, 1]."""
    ix, iy = math.floor(x), math.floor(y)
    fx, fy = x - ix, y - iy
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)
    q = _VCELL.get((ix, iy, seed))
    if q is None:
        if len(_VCELL) > 200000:
            _VCELL.clear()
        a = _hash01(ix, iy, seed)
        b = _hash01(ix + 1, iy, seed)
        c = _hash01(ix, iy + 1, seed)
        d = _hash01(ix + 1, iy + 1, seed)
        q = _VCELL[(ix, iy, seed)] = (a, b - a, c - a, a - b - c + d)
    return q[0] + q[1] * fx + q[2] * fy + q[3] * fx * fy


def _vnoise_np(x, y, seed):
    """vnoise over numpy arrays: the very same numbers"""
    fx0, fy0 = np.floor(x), np.floor(y)
    ix, iy = fx0.astype(np.int64), fy0.astype(np.int64)
    fx, fy = x - fx0, y - fy0
    fx = fx * fx * (3 - 2 * fx)
    fy = fy * fy * (3 - 2 * fy)

    def h(ax, ay):
        v = (ax * 374761393 + ay * 668265263 + seed * 1274126177) & 0xFFFFFFFF
        v = ((v ^ (v >> 13)) * 1274126177) & 0xFFFFFFFF
        return ((v ^ (v >> 16)) & 0xFFFF) / 32767.5 - 1.0
    a, b, c, d = h(ix, iy), h(ix + 1, iy), h(ix, iy + 1), h(ix + 1, iy + 1)
    return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy


def _smooth(vals, passes):
    n = len(vals)
    for _ in range(passes):
        vals = [vals[0]] + [(vals[i - 1] + 2 * vals[i] + vals[i + 1]) * 0.25 for i in range(1, n - 1)] + [vals[-1]]
    return vals


def _csmooth(vals, passes):
    """smoothing around a closed loop"""
    n = len(vals)
    for _ in range(passes):
        vals = [(vals[i - 1] + 2 * vals[i] + vals[(i + 1) % n]) * 0.25 for i in range(n)]
    return vals


def sstep(u):
    u = 0.0 if u < 0 else 1.0 if u > 1 else u
    return u * u * (3 - 2 * u)


class Stage:
    def __init__(self, seed, theme=None, length=None, name=None):
        rng = random.Random(seed)
        self.seed = seed
        self.theme = theme if theme in THEMES else rng.choice(sorted(THEMES))
        self.T = T = THEMES[self.theme]
        self.name = name or stage_name(rng)
        target = float(length or rng.uniform(1700, 2600))
        self.loop = True
        self._build_loop(rng, target)
        n = self.n
        self.length = n * DS                       # one lap
        self.start_s = START_S
        self.finish_s = self.length                # the same line, a lap later
        self.stage_length = self.length
        self.splits = [self.length / 3.0, 2 * self.length / 3.0]     # sector boundaries
        self._build_width(rng)
        self._build_surface(rng)
        self._build_elevation(rng)
        self._build_drops(rng)
        self.noise_seed = seed & 0xFFFF
        self._build_grid()
        self._build_terrain()
        self._build_pit()
        self._build_trees(rng)
        self._tree_gaps()
        self._obstacles()
        self.pacenotes = self._pacenotes()
        self._public = None
        self._viewer = None

    def wrap_s(self, s):
        return s % self.length

    # ------------------------------------------------------------ the road: a closed loop
    def _build_loop(self, rng, target):
        """A star-shaped polygon (so it never crosses itself) whose corners are rounded off with arcs of chosen
        radii: straights between real corners, hairpins where a corner turns far enough. Smoothed so curvature
        ramps in and out, scaled to the target length, then sampled every DS metres around the loop."""
        best = None
        for attempt in range(160):
            pts = self._loop_points(rng, target)
            if pts is None:
                continue
            xs, ys = pts
            score = self._loop_check(xs, ys)
            if score is not None and (best is None or score > best[0]):
                best = (score, xs, ys)
                if score > 0:
                    break
        if best is None:                                         # (never seen) a plain rounded square
            r = target / (2 * math.pi)
            m = int(target / DS)
            best = (0, [r * math.cos(2 * math.pi * i / m) for i in range(m)], [r * math.sin(2 * math.pi * i / m) for i in range(m)])
        _, xs, ys = best
        n = len(xs)
        # start / finish: on the longest straight, with most of it behind the line for the grid
        k = self._curv(xs, ys)
        straight = [abs(v) < 1 / 260.0 for v in k]
        runs, i = [], 0
        while i < 2 * n:                                        # runs of straight road (wrapping)
            if straight[i % n]:
                j = i
                while j < i + n and straight[j % n]:
                    j += 1
                if i < n:
                    runs.append((j - i, i))
                i = j + 1
            else:
                i += 1
        runs.sort(reverse=True)
        # the grid goes on the second-longest straight when it is long enough: the longest is kept for the big jump
        pick = runs[1] if len(runs) > 1 and runs[1][0] * DS >= 150.0 else runs[0] if runs else (0, 0)
        bl, bi = pick
        seam = (bi + int(bl * 0.72)) % n
        xs = xs[seam:] + xs[:seam]
        ys = ys[seam:] + ys[:seam]
        self.n = n
        self.X, self.Y = xs, ys
        self.S = [i * DS for i in range(n)]
        self.TX, self.TY = [], []
        for i in range(n):
            j = (i + 1) % n
            dx, dy = xs[j] - xs[i], ys[j] - ys[i]
            dl = math.hypot(dx, dy) or 1.0
            self.TX.append(dx / dl)
            self.TY.append(dy / dl)
        self.H = [math.atan2(ty, tx) for tx, ty in zip(self.TX, self.TY)]
        self.K = self._curv(xs, ys)

    @staticmethod
    def _curv(xs, ys):
        n = len(xs)
        h = [math.atan2(ys[(i + 1) % n] - ys[i], xs[(i + 1) % n] - xs[i]) for i in range(n)]
        k = [((h[i] - h[i - 1] + math.pi) % (2 * math.pi) - math.pi) / DS for i in range(n)]
        return _csmooth(k, 2)

    def _loop_points(self, rng, target):
        N = rng.randint(14, 20)
        R0 = target / (2 * math.pi)
        # angular gaps between the corner points; one gap is wide, so there is one long straight for the big jump
        gaps = [rng.uniform(0.72, 1.28) for _ in range(N)]
        g_long = rng.randrange(N)
        gaps[g_long] = 5.0
        g_grid = (g_long + rng.randrange(4, N - 3)) % N
        gaps[g_grid] = 2.5
        tot = sum(gaps)
        ang, a = [], rng.uniform(0, 6.28)
        for g in gaps:
            ang.append(a)
            a += 2 * math.pi * g / tot
        rad = [R0 * rng.uniform(0.55, 1.25) for _ in range(N)]
        rad[g_long] = R0 * rng.uniform(0.95, 1.2)
        rad[(g_long + 1) % N] = R0 * rng.uniform(0.95, 1.2)
        rad[g_grid] = R0 * rng.uniform(0.9, 1.2)
        rad[(g_grid + 1) % N] = R0 * rng.uniform(0.9, 1.2)
        for _ in range(rng.randint(2, 4)):                     # a pocket: the road dives in and back out
            q = rng.randrange(N)
            if q not in (g_long, (g_long + 1) % N, g_grid, (g_grid + 1) % N):
                rad[q] *= rng.uniform(0.38, 0.6)
        P0 = [(r * math.cos(t), r * math.sin(t)) for r, t in zip(rad, ang)]
        # then dress the corners and edges: compound corners (tightening / opening) and chicanes / esses on long edges
        P, hints = [], []
        for k in range(N):
            a_, b_, c_ = P0[k - 1], P0[k], P0[(k + 1) % N]
            h1 = math.atan2(b_[1] - a_[1], b_[0] - a_[0])
            h2 = math.atan2(c_[1] - b_[1], c_[0] - b_[0])
            deg = abs(math.degrees((h2 - h1 + math.pi) % (2 * math.pi) - math.pi))
            if 55 < deg < 150 and k not in (g_long, (g_long + 1) % N, g_grid, (g_grid + 1) % N) and rng.random() < 0.55:
                d = rng.uniform(28, 40)
                P.append((b_[0] - math.cos(h1) * d, b_[1] - math.sin(h1) * d))
                P.append((b_[0] + math.cos(h2) * d, b_[1] + math.sin(h2) * d))
                rb, rs = rng.uniform(58, 100), rng.uniform(13, 22)
                hints += [rb, rs] if rng.random() < 0.65 else [rs, rb]
            else:
                P.append(b_)
                hints.append(None)
            ln = math.hypot(c_[0] - b_[0], c_[1] - b_[1])
            if self.theme == "mountain" and k not in (g_long, g_grid) and ln > 230 and rng.random() < 0.55:
                # switchbacks: the road zigzags up the hillside, two hairpins in a row
                ux, uy = (c_[0] - b_[0]) / ln, (c_[1] - b_[1]) / ln
                W = rng.uniform(52, 68) * rng.choice((-1, 1))
                st_ = rng.uniform(42, 52)
                for q, v_ in ((-1, 1), (0, -1), (1, 1)):
                    P.append((b_[0] + ux * (ln / 2 + q * st_) - uy * W * v_, b_[1] + uy * (ln / 2 + q * st_) + ux * W * v_))
                    hints.append(rng.uniform(12.0, 16.0))
            elif k not in (g_long, g_grid) and ln > 170 and rng.random() < 0.6:
                kind = rng.choice(("chicane", "esses", "esses"))
                m = 2 if kind == "chicane" else 3
                w = rng.uniform(9, 17) if kind == "chicane" else rng.uniform(14, 26)
                ux, uy = (c_[0] - b_[0]) / ln, (c_[1] - b_[1]) / ln
                sg = rng.choice((-1, 1))
                for q in range(m):
                    t = (q + 1) / (m + 1)
                    off = w * sg * (-1) ** q
                    P.append((b_[0] + (c_[0] - b_[0]) * t - uy * off, b_[1] + (c_[1] - b_[1]) * t + ux * off))
                    hints.append(rng.uniform(26, 48) if kind == "chicane" else rng.uniform(32, 60))
        N = len(P)
        for _pass in range(3):                                 # rounding shortens the loop: scale and redo
            path = self._fillet(P, rng, hints)
            if path is None:
                return None
            ln = sum(math.hypot(path[(i + 1) % len(path)][0] - path[i][0], path[(i + 1) % len(path)][1] - path[i][1])
                     for i in range(len(path)))
            f = target / ln
            if abs(f - 1) < 0.01:
                break
            P = [(x * f, y * f) for x, y in P]
        # smooth the polyline (curvature ramps in and out), then resample at exactly DS
        m = len(path)
        for _ in range(6):
            path = [((path[i - 1][0] + 2 * path[i][0] + path[(i + 1) % m][0]) / 4,
                     (path[i - 1][1] + 2 * path[i][1] + path[(i + 1) % m][1]) / 4) for i in range(m)]
        cum = [0.0]
        for i in range(m):
            a, b = path[i], path[(i + 1) % m]
            cum.append(cum[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
        total = cum[-1]
        n = max(200, int(round(total / DS)))
        f = n * DS / total                                       # scale so the spacing is exactly DS
        xs, ys = [], []
        j = 0
        for q in range(n):
            d = q * total / n
            while cum[j + 1] < d:
                j += 1
            a, b = path[j], path[(j + 1) % m]
            u = (d - cum[j]) / max(1e-9, cum[j + 1] - cum[j])
            xs.append((a[0] + (b[0] - a[0]) * u) * f)
            ys.append((a[1] + (b[1] - a[1]) * u) * f)
        return xs, ys

    def _fillet(self, P, rng, hints=None):
        """round each corner of the closed polygon P with an arc; returns a dense polyline (~0.5 m steps)"""
        N = len(P)
        turn, rads, tl = [], [], []
        for k in range(N):
            a, b, c = P[k - 1], P[k], P[(k + 1) % N]
            h1 = math.atan2(b[1] - a[1], b[0] - a[0])
            h2 = math.atan2(c[1] - b[1], c[0] - b[0])
            phi = (h2 - h1 + math.pi) % (2 * math.pi) - math.pi
            turn.append(phi)
            deg = abs(math.degrees(phi))
            if hints and hints[k] is not None:
                R = hints[k]
            elif deg > 140:
                R = rng.uniform(10.5, 14.0)
            elif deg > 75:
                R = rng.choice((rng.uniform(14, 24), rng.uniform(22, 45)))
            else:
                R = rng.uniform(25, 110)
            rads.append(R)
        for _ in range(30):                                       # fit: the arcs mustn't eat more than an edge
            tl = [R * math.tan(abs(phi) / 2) for R, phi in zip(rads, turn)]
            bad = False
            for k in range(N):
                ln = math.hypot(P[(k + 1) % N][0] - P[k][0], P[(k + 1) % N][1] - P[k][1])
                if tl[k] + tl[(k + 1) % N] > ln - 12:
                    bad = True
                    for q in (k, (k + 1) % N):
                        rads[q] = max(10.0, rads[q] * 0.85)
            if not bad:
                break
        else:
            return None
        out = []
        for k in range(N):
            b, c = P[k], P[(k + 1) % N]
            hin = math.atan2(b[1] - P[k - 1][1], b[0] - P[k - 1][0])
            hout = math.atan2(c[1] - b[1], c[0] - b[0])
            # arc at corner k: from b - tl*dir_in to b + tl*dir_out
            sx, sy = b[0] - math.cos(hin) * tl[k], b[1] - math.sin(hin) * tl[k]
            R, phi = rads[k], turn[k]
            sg = 1.0 if phi > 0 else -1.0
            cx, cy = sx - math.sin(hin) * R * sg, sy + math.cos(hin) * R * sg
            steps = max(2, int(R * abs(phi) / 0.5))
            a0 = math.atan2(sy - cy, sx - cx)
            for q in range(steps):
                a = a0 + sg * abs(phi) * q / steps
                out.append((cx + R * math.cos(a), cy + R * math.sin(a)))
            # straight to the next corner's arc
            ex, ey = b[0] + math.cos(hout) * tl[k], b[1] + math.sin(hout) * tl[k]
            nx, ny = c[0] - math.cos(hout) * tl[(k + 1) % N], c[1] - math.sin(hout) * tl[(k + 1) % N]
            ln = math.hypot(nx - ex, ny - ey)
            steps = max(1, int(ln / 0.5))
            for q in range(steps):
                out.append((ex + (nx - ex) * q / steps, ey + (ny - ey) * q / steps))
        return out

    def _loop_check(self, xs, ys):
        """None if unusable; else a score (> 0 = good): far-apart parts of the loop stay apart, no corner too tight"""
        n = len(xs)
        k = self._curv(xs, ys)
        if max(abs(v) for v in k) > 1 / 9.5:
            return None
        cell = 25.0
        grid = {}
        for i in range(0, n, 2):
            grid.setdefault((int(xs[i] // cell), int(ys[i] // cell)), []).append(i)
        gap = int(140 / DS)
        worst = 1e9
        for i in range(0, n, 3):
            cx, cy = int(xs[i] // cell), int(ys[i] // cell)
            for gx in (cx - 2, cx - 1, cx, cx + 1, cx + 2):
                for gy in (cy - 2, cy - 1, cy, cy + 1, cy + 2):
                    for j in grid.get((gx, gy), ()):
                        d = abs(i - j)
                        if min(d, n - d) < gap:
                            continue
                        worst = min(worst, math.hypot(xs[i] - xs[j], ys[i] - ys[j]))
        if worst < 34.0:
            return None
        run, runs = 0, []                                        # two real straights: the big jump's, and the grid's
        for i in range(2 * n):
            if abs(k[i % n]) < 1 / 600.0:
                run += 1
            else:
                if run and i - run < n:
                    runs.append(run)
                run = 0
        runs.sort(reverse=True)
        L = n * DS                                               # (a short loop has shorter straights to give)
        if len(runs) < 2 or runs[0] * DS < min(320.0, 0.17 * L) or runs[1] * DS < min(160.0, 0.085 * L):
            return min(worst, 60.0) - 145.0                      # usable if nothing better turns up, never a plain circle
        return min(worst, 60.0) - 45.0 + 1e-3

    def _build_width(self, rng):
        n, T = self.n, self.T
        base = T["hw"]
        ph = rng.uniform(0, 6.28)
        cyc = max(1, round(self.length / 880.0))                # whole waves around the loop: no step at the line
        hw = [base + 0.3 * math.sin(2 * math.pi * cyc * self.S[i] / self.length + ph) for i in range(n)]
        for i in range(n):                                       # a little wider in tight corners (cars cut them)
            hw[i] += min(0.6, 6.0 * abs(self.K[i]))
        self.narrows = []
        tries = 0
        want = rng.randint(2, 4)
        run, big = 0, (0, 0)                                     # the longest straight is the big jump's: no narrows on it
        for i in range(2 * n):
            if abs(self.K[i % n]) < 1 / 300.0:
                run += 1
                if run > big[0]:
                    big = (run, i)
            else:
                run = 0
        j1 = big[1] % n * DS
        j0 = j1 - min(big[0], n) * DS
        while len(self.narrows) < want and tries < 60:
            tries += 1
            ln = rng.uniform(40, 90)
            s0 = rng.uniform(150, self.length - 150 - ln)
            i0, i1 = int(s0 / DS), int((s0 + ln) / DS)
            if max(abs(k) for k in self.K[i0:i1 + 1]) > 1 / 60.0:
                continue
            if any(not (s0 + ln + 60 < a or s0 > b + 60) for a, b, _ in self.narrows):
                continue
            if any(s0 + ln + 30 > j0 + o and s0 - 30 < j1 + o for o in (-self.length, 0.0, self.length)):
                continue
            w = rng.uniform(2.95, 3.35)
            self.narrows.append((s0, s0 + ln, w))
        self.narrows.sort()
        for s0, s1, w in self.narrows:
            for i in range(n):
                s = self.S[i]
                f = min(sstep((s - (s0 - 15)) / 15.0), sstep((s1 + 15 - s) / 15.0))
                if f > 0:
                    hw[i] = hw[i] + (w - hw[i]) * f
        self.HW = hw

    def _build_surface(self, rng):
        n, T = self.n, self.T
        surf = [SURF_INDEX[T["road"]]] * n
        if self.theme == "mixed":                                # tarmac, then gravel from somewhere in the middle
            cut = rng.uniform(0.35, 0.65) * self.length
            for i in range(n):
                if self.S[i] > cut:
                    surf[i] = SURF_INDEX["gravel"]
        for name, share in T["patch"]:
            need = share * self.stage_length
            got = 0.0
            tries = 0
            while got < need and tries < 80:
                tries += 1
                s0 = rng.uniform(0, self.length)
                ln = rng.uniform(60, 260)
                for i in range(int(s0 / DS), int((s0 + ln) / DS)):
                    surf[i % n] = SURF_INDEX[name]
                got += ln
        self.SURF = surf

    def _build_elevation(self, rng):
        n, T = self.n, self.T
        A = T["hills"]
        L = self.length
        # whole numbers of waves around the loop, so the road meets itself at the line
        cyc = lambda lam: max(1, round(L / lam))
        waves = [(cyc(rng.uniform(1100, 1700)), A, rng.uniform(0, 6.28)), (cyc(rng.uniform(500, 800)), A * 0.45, rng.uniform(0, 6.28)),
                 (cyc(rng.uniform(220, 360)), A * 0.18, rng.uniform(0, 6.28)), (cyc(rng.uniform(110, 160)), A * 0.06, rng.uniform(0, 6.28))]
        z = [sum(a * math.sin(2 * math.pi * k * s / L + ph) for k, a, ph in waves) for s in self.S]
        gmax = max(abs(z[(i + 1) % n] - z[i]) / DS for i in range(n))
        if gmax > T["grade"]:
            z = [v * T["grade"] / gmax for v in z]
        # a level grid: flat from 90 m behind the line to 30 m past it, blending in over 70 m either side
        z0 = z[0]
        for i in range(n):
            d = (self.S[i] + L / 2) % L - L / 2                  # signed distance from the line
            out = max(0.0, -90.0 - d, d - 30.0)
            w = 1.0 - sstep(out / 70.0)
            z[i] = z[i] + (z0 - z[i]) * w
        self.jumps, self.crests, self.bumps = [], [], []
        feats = []                                               # (start, end) of every feature placed so far

        def calm(a, b, kmax, pad):
            i0, i1 = int(a / DS), int(b / DS)
            return max(abs(self.K[i % n]) for i in range(i0, i1 + 1)) < kmax \
                and not any(a - pad < fb and b + pad > fa for fa, fb in feats) \
                and not any(na - 30 < b and a < nb + 40 for na, nb, _ in self.narrows)

        def place(count, before, after, kmax, reach, pad=45.0):
            """before/after: the stretch that must be calm around s0; reach: how far past s0 the road changes
            (it must end before the level grid area)"""
            out = []
            for _ in range(count):
                for _t in range(120):
                    s0 = rng.uniform(200, L - 100 - reach)
                    if calm(s0 - before, s0 + after, kmax, pad):
                        feats.append((s0 - before, s0 + after))
                        out.append(s0)
                        break
            return out

        def jump(s0, H, D, Lr, Ll, back):
            """a ramp of Lr up to a lip H high, a landing Ll long down to D below the road, then back up over `back` m"""
            self.jumps.append({"s": round(s0, 1), "height": round(H, 2), "drop": round(D, 2), "ramp": round(Lr, 1), "land": round(Ll, 1)})
            for i in range(n):
                s = self.S[i]
                if s < s0 - Lr or s > s0 + Ll + back:
                    continue
                if s <= s0:
                    z[i] += H * ((s - (s0 - Lr)) / Lr) ** 1.6
                elif s <= s0 + Ll:
                    z[i] += H - (H + D) * sstep((s - s0) / Ll)
                elif D > 0:                                      # and the road climbs back (it's a loop)
                    z[i] -= D * (1.0 - sstep((s - s0 - Ll) / back))

        # the big one: one ski-jump per map, on the straightest stretch there is (placed before anything else)
        self._mega_jump(z, feats)
        # big jumps first (they need the straightest road), then kicker series, crests, and bumpy sections
        for s0 in place(rng.randint(*T["jumps"]), 50, 50, 1 / 70.0, 160):
            H = rng.uniform(0.9, 2.1)                            # a kicker of ~9-12 degrees at the lip: big air at speed
            jump(s0, H, rng.uniform(0.7, 2.0), rng.uniform(max(13.0, 12.0 * H), 14.0 * H + 6.0), rng.uniform(30, 45), 110.0)
        for _ in range(rng.randint(*T.get("kickers", (0, 0)))):
            k = rng.randint(2, 3)
            gap = rng.uniform(30, 38)
            for s0 in place(1, 30, gap * (k - 1) + 30, 1 / 55.0, gap * (k - 1) + 40):
                for q in range(k):
                    jump(s0 + q * gap, rng.uniform(0.5, 0.9), 0.0, rng.uniform(9, 13), rng.uniform(16, 22), 0.0)
        for s0 in place(rng.randint(*T["crests"]), 30, 30, 1 / 35.0, 115, pad=20.0):    # blind crests may come in a bend
            H = rng.uniform(1.6, 3.4)
            sg = rng.uniform(15, 26)
            self.crests.append({"s": round(s0, 1), "height": round(H, 2), "radius": round(sg * sg / H, 1)})
            for i in range(n):
                d = (self.S[i] - s0) / sg
                if abs(d) < 4:
                    z[i] += H * math.exp(-0.5 * d * d)
        jumps_at = [(j["s"] - j["ramp"] - 15, j["s"] + j["land"] + 15) for j in self.jumps]
        bumps_at = []
        for _ in range(rng.randint(*T.get("bumps", (0, 0)))):     # bumps go anywhere but onto a jump (crests, bends, narrows: fine)
            ln = rng.uniform(60, 120)
            for _t in range(120):
                s0 = rng.uniform(200, L - 110 - ln)
                if not any(a < s0 + ln and s0 < b for a, b in jumps_at + bumps_at):
                    break
            else:
                continue
            bumps_at.append((s0 - 30, s0 + ln + 30))
            amp = rng.uniform(0.10, 0.22)
            wl = rng.uniform(8.0, 12.0)
            self.bumps.append({"s0": round(s0, 1), "s1": round(s0 + ln, 1), "amplitude": round(amp, 3), "wavelength": round(wl, 1)})
            for i in range(n):
                d = self.S[i] - s0
                if 0 <= d <= ln:
                    z[i] += amp * math.sin(2 * math.pi * d / wl) * min(sstep(d / 10.0), sstep((ln - d) / 10.0))
        # rough road, added to z but also kept apart (zr) so the per-point `rough` number only counts the bumps:
        # washboard (fast small ripples), whoops (long soft waves), dips (a hollow), and a fine broken-up texture
        zr = [0.0] * n
        zr_only = [0.0] * n                                      # the older bumps are already in z
        for b in self.bumps:
            for i in range(n):
                d = self.S[i] - b["s0"]
                if 0 <= d <= b["s1"] - b["s0"]:
                    zr_only[i] += b["amplitude"] * math.sin(2 * math.pi * d / b["wavelength"]) * min(sstep(d / 10.0), sstep((b["s1"] - b["s0"] - d) / 10.0))
        lo, hi = {"forest": (4, 7), "mud": (4, 7), "mountain": (2, 4)}.get(self.theme, (3, 5))
        for _ in range(rng.randint(lo, hi)):
            kind = rng.choice(("washboard", "whoops", "whoops", "dip"))
            ln = rng.uniform(40, 90) if kind == "washboard" else rng.uniform(60, 110) if kind == "whoops" else rng.uniform(14, 24)
            for _t in range(120):
                s0 = rng.uniform(200, L - 110 - ln)
                if not any(a < s0 + ln and s0 < b for a, b in jumps_at + bumps_at):
                    break
            else:
                continue
            bumps_at.append((s0 - 25, s0 + ln + 25))
            if kind == "washboard":
                amp, wl = rng.uniform(0.045, 0.085), rng.uniform(5.5, 8.0)
            elif kind == "whoops":
                amp, wl = rng.uniform(0.15, 0.27), rng.uniform(17.0, 26.0)
            else:
                amp, wl = rng.uniform(0.25, 0.5), ln / 2
            self.bumps.append({"s0": round(s0, 1), "s1": round(s0 + ln, 1), "amplitude": round(amp, 3), "wavelength": round(wl, 1), "kind": kind})
            for i in range(n):
                d = self.S[i] - s0
                if 0 <= d <= ln:
                    if kind == "dip":
                        v = -amp * math.exp(-0.5 * ((d - ln / 2) / (ln / 6)) ** 2)
                    else:
                        v = amp * math.sin(2 * math.pi * d / wl) * min(sstep(d / 10.0), sstep((ln - d) / 10.0))
                    zr[i] += v
        tex = [rng.uniform(-1, 1) for _ in range(n)]
        tex = _csmooth(tex, 3)
        tmax = max(abs(v) for v in tex) or 1.0
        for i in range(n):
            zr[i] += tex[i] / tmax * 0.05 * (SURFACES[SURF_NAMES[self.SURF[i]]]["rough"] / 0.03)
            z[i] += zr[i]
        # the per-point roughness the bots get, 0..1: the bump height around here (rms over +-12 m) and the surface
        rr = []
        for i in range(n):
            w = [zr[(i + d) % n] + zr_only[(i + d) % n] for d in range(-6, 7)]
            m = sum(w) / len(w)
            rms = math.sqrt(sum((v - m) ** 2 for v in w) / len(w))
            rr.append(min(1.0, rms / 0.2 + 0.15 * SURFACES[SURF_NAMES[self.SURF[i]]]["rough"] / 0.035))
        self.ROUGHP = _csmooth(rr, 1)
        self.jumps.sort(key=lambda j: j["s"])
        self.crests.sort(key=lambda c: c["s"])
        self.bumps.sort(key=lambda b: b["s0"])
        self.Z = z
        # superelevation (inside of a corner a little lower) and the terrain's cross slope either side
        self.SB = [max(-0.05, min(0.05, 3.0 * k)) for k in _csmooth(self.K, 6)]
        c1, c2 = rng.uniform(0, 6.28), rng.uniform(0, 6.28)
        cr = T["cross"]
        cross = [cr * (0.65 * math.sin(2 * math.pi * cyc(900.0) * s / L + c1) + 0.35 * math.sin(2 * math.pi * cyc(300.0) * s / L + c2)) for s in self.S]
        self.SL = [0.10 + c for c in cross]
        self.SR = [0.10 - c for c in cross]
        self.ROUGH = [SURFACES[SURF_NAMES[i]]["rough"] for i in self.SURF]
        self.ditch = T["ditch"]
        self.verge = SURF_INDEX[T["verge"]]

    def _build_drops(self, rng):
        """sections where the ground falls away past the road edge: DL / DR = the metres it falls (0 = none). Mountain
        stages only: cliffs 20-45 m high, mostly on the outside of a corner, some ridges with a drop each side"""
        n, L = self.n, self.length
        self.DL, self.DR = [0.0] * n, [0.0] * n
        self.drops = []
        if self.theme != "mountain":
            return
        busy = [(j["s"] - j["ramp"] - (130 if j.get("mega") else 40), j["s"] + j["land"] + (160 if j.get("mega") else 60)) for j in self.jumps]
        for _ in range(rng.randint(3, 5)):
            ln = rng.uniform(100, 260)
            for _t in range(120):
                s0 = rng.uniform(230, L - 170 - ln)
                if not any(a < s0 + ln + 40 and s0 - 40 < b for a, b in busy):
                    break
            else:
                continue
            busy.append((s0, s0 + ln))
            i0, i1 = int(s0 / DS), int((s0 + ln) / DS)
            mk = sum(self.K[i] for i in range(i0, i1 + 1))
            r = rng.random()
            if r < 0.25:
                sides = ("left", "right")
            elif (r < 0.7) == (mk > 0):                          # the outside of the corner (a left bend: right side)
                sides = ("right",)
            else:
                sides = ("left",)
            depth = rng.uniform(22, 46)
            for sd in sides:
                arr = self.DL if sd == "left" else self.DR
                for i in range(i0 - 25, i1 + 26):
                    d = i * DS - s0
                    f = min(sstep((d + 50.0) / 50.0), sstep((ln + 50.0 - d) / 50.0))
                    if f > 0:
                        arr[i % n] = max(arr[i % n], depth * f)
            self.drops.append({"s0": round(s0, 1), "s1": round(s0 + ln, 1), "left": "left" in sides, "right": "right" in sides,
                               "depth": round(depth, 1)})
        self.drops.sort(key=lambda d: d["s0"])

    def drop_at(self, i, u, lat):
        """metres of fall past the edge on the side `lat` is on, at road index i (+ fraction u)"""
        a = self.DL if lat > 0 else self.DR
        return a[i] + (a[(i + 1) % self.n] - a[i]) * u

    @staticmethod
    def mega_profile(vl):
        """the big jump's height profile for a landing speed vl, on a 1 m grid from the start of the run-up:
        (heights, index of the lip, index where the landing slope ends, index where the run-out ends, kicker length).
        Built from slopes: a run-up that climbs gently, a kicker that bends up no harder than MJ_KICK_G at vl (and
        ends straight, so there's no pitch kick at the lip), then the landing hill: the flight path of a car leaving
        the lip at MJ_HILL * vl until it steepens to MJ_SLOPE, a straight slope long enough to catch a car MJ_OVER
        faster than vl, a run-out that bends back up no harder than MJ_RUNOUT_G, and a climb back to the road's own
        height."""
        t, al, gr, gu = MJ_KICK, MJ_SLOPE, MJ_RISE_GRADE, MJ_CLIMB
        a = (t - gr) / (MJ_KICK_G / vl ** 2)                     # kicker bend
        vh = vl * MJ_HILL                                        # landing hill: the flight path a little slower
        k = G * (1 + t * t) / (2 * vh * vh)                      # than vl (so a car a bit short of vl still flies),
        x1 = (t + al) / (2 * k)                                  # until it steepens to -al
        vo = vl * MJ_OVER                                        # the straight slope runs out past where vo lands
        th = math.atan(t)
        vx, vz = vo * math.cos(th), vo * math.sin(th)
        x = 0.0
        while True:
            x += 0.5
            T_ = x / vx
            zc = vz * T_ - 0.5 * G * T_ * T_
            zg = t * x - k * x * x if x <= x1 else t * x1 - k * x1 * x1 - al * (x - x1)
            if zc <= zg:
                break
        x2 = max(x1, x) + 12.0
        vb = math.sqrt(vl * vl + 2 * G * 25.0)                   # roughly how fast it is going at the bottom
        Lo = (al + gu) / (MJ_RUNOUT_G / vb ** 2)
        slopes = [gr * min(1.0, q / 30.0) for q in range(int(MJ_RUN))]          # run-up
        slopes += [gr + (t - gr) * q / a for q in range(int(a))]                 # kicker bend
        slopes += [t] * int(MJ_KICK_FLAT)                                         # straight end
        lip = len(slopes)
        slopes += [t - 2 * k * (q + 0.5) for q in range(int(x1))]                # flight path at vl
        slopes += [-al] * int(x2 - int(x1))                                       # landing slope
        land = len(slopes)
        slopes += [-al + (al + gu) * q / Lo for q in range(int(Lo))]             # run-out
        out = len(slopes)
        zz = [0.0]
        for sl in slopes:
            zz.append(zz[-1] + sl)
        Lb = gu / (MJ_RUNOUT_G / vl ** 2)                        # the top of the climb rounds off like the run-out
        climb = max(0.0, (-zz[-1] - gu * Lb / 2) / gu)
        for sl in [gu] * int(climb) + [gu * (1 - q / Lb) for q in range(int(Lb))]:
            zz.append(zz[-1] + sl)
        end = zz[-1]                                             # spread the rounding error over the climb back
        m = len(zz) - land
        zz = zz[:land] + [v - end * (q + 1) / m for q, v in enumerate(zz[land:])]
        return zz, lip, land, out, int(a) + int(MJ_KICK_FLAT)

    def _mega_jump(self, z, feats):
        """one huge jump per map (see mega_profile). It goes where the road is dead straight from the start of the
        kicker to the end of the landing slope (the car can't steer in the air) and has no real corner in the
        run-out (it's fast and steep down there), on the longest straight run-up there is; the tighter the map,
        the smaller the jump. No random numbers are drawn: the rest of the map
        stays as it was."""
        n, L = self.n, self.length
        straight = [abs(v) for v in self.K]
        for vl, kmax, rk in MJ_TRIES:
            zz, lip, land, out, kick = self.mega_profile(vl)
            before, after = lip, len(zz) - 1 - lip
            best = None
            for s0 in np.arange(110.0 + before, L - 170.0 - after, DS):
                i0, i1 = int((s0 - kick) / DS), int((s0 + land - lip + 4) / DS)
                if max(straight[i % n] for i in range(i0, i1 + 1)) > kmax:
                    continue
                if max(straight[i % n] for i in range(i1, int((s0 + out - lip + 40.0) / DS) + 1)) > rk:   # straight on after it
                    continue
                if any(na - 30 < s0 + land - lip + 30 and s0 - before < nb + 30 for na, nb, _ in self.narrows):
                    continue
                q = i0                                           # prefer a long straight run-up
                while q > i0 - int(before / DS) and straight[q % n] < 1 / 150.0:
                    q -= 1
                run = (i0 - q) * DS
                if best is None or run > best[0]:
                    best = (run, float(s0))
            if best is not None:
                break
        else:                                                    # a very tight loop: the straightest stretch it has
            vl = MJ_TRIES[-1][0]
            zz, lip, land, out, kick = self.mega_profile(vl)
            before, after = lip, len(zz) - 1 - lip
            best = None
            for s0 in np.arange(110.0 + before, L - 170.0 - after, DS):
                worst = max(straight[i % n] for i in range(int((s0 - kick) / DS), int((s0 + out - lip + 20.0) / DS) + 1))
                if best is None or worst < best[0]:
                    best = (worst, float(s0))
            if best is None or best[0] > 1 / 22.0:
                return
        s0 = best[1]
        feats.append((s0 - before, s0 + after))
        # the land it's built on: level from the run-up to the end of the run-out (a hill under it would bend
        # the flight and the landing out of shape), the difference made up on the climb back, blended in at the ends
        ia, ib = int((s0 - lip) / DS), int((s0 - lip + len(zz) - 1) / DS)
        za, zb = z[ia % n], z[ib % n]
        for i in range(ia, ib + 1):
            x = (i - ia) * DS
            if x >= len(zz) - 1:
                continue
            q = int(x)
            zo = z[i % n]
            base = za + (zb - za) * sstep((x - out) / max(1.0, len(zz) - 1 - out))
            w = min(sstep(x / 30.0), sstep((len(zz) - 1 - x) / 30.0))
            z[i % n] = zo + (base - zo) * w + zz[q] + (zz[q + 1] - zz[q]) * (x - q)
        self.jumps.append({"s": round(s0, 1), "height": round(zz[lip] - zz[lip - kick], 2), "drop": round(zz[lip] - min(zz), 2),
                           "ramp": float(kick), "land": float(land - lip), "mega": True, "air_speed": vl})

    # ------------------------------------------------------------ the land
    def _build_terrain(self):
        """the slow parts of G on a TC grid: R = the road's height smoothed out over the land, D = distance to the road"""
        X, Y, Z = np.array(self.X), np.array(self.Y), np.array(self.Z)
        self.tx0, self.ty0 = float(X.min() - TMARGIN), float(Y.min() - TMARGIN)
        self.tnx = int((X.max() - X.min() + 2 * TMARGIN) / TC) + 2
        self.tny = int((Y.max() - Y.min() + 2 * TMARGIN) / TC) + 2
        gx = self.tx0 + TC * np.arange(self.tnx)
        gy = self.ty0 + TC * np.arange(self.tny)
        PX, PY = np.meshgrid(gx, gy)
        px, py = PX.ravel(), PY.ravel()
        R = np.empty(px.size)
        D = np.empty(px.size)
        sig2 = 2 * 40.0 ** 2
        for a in range(0, px.size, 4096):
            dx = px[a:a + 4096, None] - X[None, :]
            dy = py[a:a + 4096, None] - Y[None, :]
            d2 = dx * dx + dy * dy
            m = d2.min(axis=1)
            w = np.exp(-(d2 - m[:, None]) / sig2)
            R[a:a + 4096] = (w * Z[None, :]).sum(axis=1) / w.sum(axis=1)
            D[a:a + 4096] = np.sqrt(m)
        self.TR = R.tolist()
        self.TD = D.tolist()
        self.relief = self.T["relief"]
        self.rugged = {"mountain": 1.4, "forest": 1.0, "mixed": 1.0, "mud": 0.8, "snow": 0.65}.get(self.theme, 1.0)
        self.ridges = self.theme == "mountain"

    def _build_pit(self):
        """pick the side of the road for the service park: one where the pad stays clear of the rest of the loop,
        and (of those) the one where the land is closest to road level"""
        L = self.length
        s1 = L - 8.0
        s0 = s1 - PIT_LEN
        best = None
        for side in (-1.0, 1.0):
            ok, cost = True, 0.0
            for s in np.arange(s0 - 10.0, s1 + 10.0 + PIT_TAPER0 + PIT_TAPER_LEN, 4.0):
                i = int(s / DS) % self.n
                for e in ((PIT_E0, 0.5 * (PIT_E0 + PIT_E1), PIT_E1 + 6.0) if s < s1 + 10.0 else (PIT_LANE, 1.0)):
                    x, y, _ = self.pose_at(s, side * (self.HW[i] + e))
                    _, _, sj, _ = self.project(x, y, None)
                    if abs((sj - s + L / 2) % L - L / 2) > 20.0:
                        ok = False
                    cost += abs(self.land(x, y) - self.Z[i])
            if ok and (best is None or cost < best[1]):
                best = (side, cost)
        self.pit = {"s0": s0, "s1": s1, "side": best[0], "e0": PIT_E0, "e1": PIT_E1,
                    "slots": [[s0 + a, e] for a, e in PIT_SLOTS], "rows": list(PIT_ROWS), "aisle_e": PIT_AISLE,
                    "lane_e": PIT_LANE, "lane_w": PIT_LANE_W, "taper_s": L - PIT_TAPER0, "taper_len": PIT_TAPER_LEN,
                    "merge_e": PIT_MERGE_E, "end_s": L - PIT_TAPER0 + PIT_TAPER_LEN} if best else None
        if self.pit:                                  # the pit lane's centre line (s, e beyond the road edge), 2 m apart, to the merge
            p = self.pit
            p["exit"] = [[round(s0 - 4.0 + 2.0 * k, 2), round(self.pit_lane_e(s0 - 4.0 + 2.0 * k), 3)]
                         for k in range(int((p["end_s"] + 6.0 - (s0 - 4.0)) / 2.0) + 1)]

    def pit_lane_e(self, s):
        """the pit lane's centre line: PIT_LANE beyond the road edge, then tapering onto the road past the line"""
        u = (s - (self.length - PIT_TAPER0)) / PIT_TAPER_LEN
        return PIT_LANE + (PIT_MERGE_E - PIT_LANE) * sstep(u)

    def pit_w(self, s, e):
        """how much of the service pad (or pit lane) is at (s, e beyond the road edge) on the pit side: 0..1"""
        p = self.pit
        ws = sstep((s - p["s0"] + 6.0) / 6.0) * (1.0 - sstep((s - p["s1"]) / 6.0))
        we = sstep((e - 1.0) / 2.0) * (1.0 - sstep((e - PIT_E1) / 7.0))
        if s < 0.5 * self.length:
            s += self.length                                   # the exit runs on past the line
        c = self.pit_lane_e(s)
        wl = sstep((s - p["s0"] + 6.0) / 6.0) * (1.0 - sstep((s - p["end_s"] - 4.0) / 6.0)) \
            * sstep((e - c + 2.6) / 2.0) * (1.0 - sstep((e - c - 2.6) / 2.0))
        return max(ws * we, wl)

    def pit_w_np(self, s, e):
        p = self.pit
        st_ = lambda q: (lambda c_: c_ * c_ * (3 - 2 * c_))(np.clip(q, 0.0, 1.0))
        ws = st_((s - p["s0"] + 6.0) / 6.0) * (1.0 - st_((s - p["s1"]) / 6.0))
        we = st_((e - 1.0) / 2.0) * (1.0 - st_((e - PIT_E1) / 7.0))
        s2 = np.where(s < 0.5 * self.length, s + self.length, s)
        c = PIT_LANE + (PIT_MERGE_E - PIT_LANE) * st_((s2 - (self.length - PIT_TAPER0)) / PIT_TAPER_LEN)
        wl = st_((s2 - p["s0"] + 6.0) / 6.0) * (1.0 - st_((s2 - p["end_s"] - 4.0) / 6.0)) * st_((e - c + 2.6) / 2.0) * (1.0 - st_((e - c - 2.6) / 2.0))
        return np.maximum(ws * we, wl)

    def _bil(self, grid, x, y):
        nx = self.tnx
        fx = (x - self.tx0) / TC
        fy = (y - self.ty0) / TC
        fx = 0.0 if fx < 0 else (nx - 1.000001) if fx > nx - 1.000001 else fx
        fy = 0.0 if fy < 0 else (self.tny - 1.000001) if fy > self.tny - 1.000001 else fy
        ix, iy = int(fx), int(fy)
        u, v = fx - ix, fy - iy
        k = iy * nx + ix
        a, b, c, d = grid[k], grid[k + 1], grid[k + nx], grid[k + nx + 1]
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v

    def _bil_np(self, grid, x, y):
        nx = self.tnx
        g = np.asarray(grid)
        fx = np.clip((x - self.tx0) / TC, 0.0, nx - 1.000001)
        fy = np.clip((y - self.ty0) / TC, 0.0, self.tny - 1.000001)
        ix, iy = fx.astype(np.int64), fy.astype(np.int64)
        u, v = fx - ix, fy - iy
        k = iy * nx + ix
        a, b, c, d = g[k], g[k + 1], g[k + nx], g[k + nx + 1]
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v

    def land(self, x, y):
        """G: the natural ground at a world point, ignoring the road"""
        ns = self.noise_seed
        d = self._bil(self.TD, x, y)
        n = (vnoise(x * 0.0052 + 17.3, y * 0.0052 - 9.1, ns + 31) + 0.5 * vnoise(x * 0.0118 + 34.6, y * 0.0118 - 18.2, ns + 32)
             + 0.25 * vnoise(x * 0.026 + 51.9, y * 0.026 - 27.3, ns + 33) + 0.12 * vnoise(x * 0.059 + 69.2, y * 0.059 - 36.4, ns + 34)) * 0.535
        rel = self.relief
        z = self._bil(self.TR, x, y) + rel * (0.04 + 0.96 * sstep((d - 28.0) / 170.0)) * n + rel * 0.45 * sstep((d - 40.0) / 260.0)
        if self.ridges:
            r = 1.0 - abs(vnoise(x * 0.0033 + 3.1, y * 0.0033 + 7.7, ns + 35))
            z += rel * 1.2 * sstep((d - 80.0) / 320.0) * r * r
        rg = self.rugged
        g = 1.0 - abs(vnoise(x * 0.017 + 5.3, y * 0.017 - 2.9, ns + 41))             # gullies: ridged valley lines
        z -= rg * rel * 0.30 * g ** 7 * sstep((d - 14.0) / 40.0)
        o = vnoise(x * 0.043 - 8.1, y * 0.043 + 4.4, ns + 43)                        # rocky outcrops: blocky terraces
        z += rg * rel * 0.20 * sstep((o - 0.28) / 0.14) * (0.6 + 0.4 * vnoise(x * 0.16, y * 0.16, ns + 44)) * sstep((d - 24.0) / 30.0)
        z += rg * (0.55 * vnoise(x * 0.085, y * 0.085, ns + 45) + 0.3 * vnoise(x * 0.17, y * 0.17, ns + 46)) * sstep((d - 6.0) / 20.0)
        return z

    def land_np(self, x, y):
        ns = self.noise_seed
        d = self._bil_np(self.TD, x, y)
        n = (_vnoise_np(x * 0.0052 + 17.3, y * 0.0052 - 9.1, ns + 31) + 0.5 * _vnoise_np(x * 0.0118 + 34.6, y * 0.0118 - 18.2, ns + 32)
             + 0.25 * _vnoise_np(x * 0.026 + 51.9, y * 0.026 - 27.3, ns + 33) + 0.12 * _vnoise_np(x * 0.059 + 69.2, y * 0.059 - 36.4, ns + 34)) * 0.535
        rel = self.relief
        st = lambda u: (lambda c: c * c * (3 - 2 * c))(np.clip(u, 0.0, 1.0))
        z = self._bil_np(self.TR, x, y) + rel * (0.04 + 0.96 * st((d - 28.0) / 170.0)) * n + rel * 0.45 * st((d - 40.0) / 260.0)
        if self.ridges:
            r = 1.0 - np.abs(_vnoise_np(x * 0.0033 + 3.1, y * 0.0033 + 7.7, ns + 35))
            z = z + rel * 1.2 * st((d - 80.0) / 320.0) * r * r
        rg = self.rugged
        g = 1.0 - np.abs(_vnoise_np(x * 0.017 + 5.3, y * 0.017 - 2.9, ns + 41))
        z = z - rg * rel * 0.30 * g ** 7 * st((d - 14.0) / 40.0)
        o = _vnoise_np(x * 0.043 - 8.1, y * 0.043 + 4.4, ns + 43)
        z = z + rg * rel * 0.20 * st((o - 0.28) / 0.14) * (0.6 + 0.4 * _vnoise_np(x * 0.16, y * 0.16, ns + 44)) * st((d - 24.0) / 30.0)
        z = z + rg * (0.55 * _vnoise_np(x * 0.085, y * 0.085, ns + 45) + 0.3 * _vnoise_np(x * 0.17, y * 0.17, ns + 46)) * st((d - 6.0) / 20.0)
        return z

    def _build_grid(self):
        self.cell = 20.0
        g = {}
        for i in range(self.n):
            g.setdefault((int(self.X[i] // self.cell), int(self.Y[i] // self.cell)), []).append(i)
        self.rgrid = g

    def road_near(self, x, y, reach=1):
        """indices of road points in the grid cells around (x, y)"""
        cx, cy = int(x // self.cell), int(y // self.cell)
        out = []
        for gx in range(cx - reach, cx + reach + 1):
            for gy in range(cy - reach, cy + reach + 1):
                out.extend(self.rgrid.get((gx, gy), ()))
        return out

    # ------------------------------------------------------------ queries
    def project(self, x, y, hint=None, win=6):
        """nearest road -> (index, fraction, s, lat). hint: the index the car had last step."""
        n, X, Y = self.n, self.X, self.Y
        if hint is None:
            cand = self.road_near(x, y, 2) or range(n)
            bi = min(cand, key=lambda i: (X[i] - x) ** 2 + (Y[i] - y) ** 2)
        else:
            bi, best = hint, 1e18
            for q in range(hint - win, hint + win + 1):
                i = q % n
                d = (X[i] - x) ** 2 + (Y[i] - y) ** 2
                if d < best:
                    best, bi = d, i
            if best > 900.0:                       # far from where it was: search wider
                return self.project(x, y, None)
        a = bi
        b = (a + 1) % n
        tx, ty = X[b] - X[a], Y[b] - Y[a]
        L2 = tx * tx + ty * ty
        u = ((x - X[a]) * tx + (y - Y[a]) * ty) / L2
        if u < 0:
            a = (a - 1) % n
            b = (a + 1) % n
            tx, ty = X[b] - X[a], Y[b] - Y[a]
            L2 = tx * tx + ty * ty
            u = ((x - X[a]) * tx + (y - Y[a]) * ty) / L2
        u = 0.0 if u < 0 else 1.0 if u > 1 else u
        lat = (tx * (y - Y[a]) - ty * (x - X[a])) / math.sqrt(L2)
        return a, u, ((a + u) * DS) % self.length, lat

    def height(self, i, u, lat, x, y):
        """terrain height at road index i (+fraction u), lateral offset lat, world (x, y) -> (z, surface index)"""
        Z, HW = self.Z, self.HW
        j = (i + 1) % self.n
        zr = Z[i] + (Z[j] - Z[i]) * u
        hw = HW[i] + (HW[j] - HW[i]) * u
        sb = self.SB[i]
        a = lat if lat >= 0 else -lat
        ns = self.noise_seed
        if a <= hw:
            r = self.ROUGH[i]
            z = zr - CROWN * a - sb * lat
            if r > 0.005:
                z += r * vnoise(x * 0.42, y * 0.42, ns)
                if r > 0.01:                                     # ruts: long ridges and grooves along the road
                    z += (0.02 + 0.05 * self.ROUGHP[i]) * vnoise((i + u) * DS * 0.09, lat * 0.85, ns + 3)
            return z, self.SURF[i]
        e = a - hw
        z = zr - CROWN * hw - sb * (hw if lat > 0 else -hw)
        D = self.ditch
        if e < DITCH_W:
            q = math.sin(e / DITCH_W * 1.5707963)
            p = self.pit
            if p is not None and (lat > 0) == (p["side"] > 0):         # the pit exit crosses the ditch onto the road
                q *= 1.0 - self.pit_w((i + u) * DS, e)
            return z - D * q * q, self.verge
        base = z - D
        g = self.land(x, y)
        z = base + (g - base) * sstep((e - DITCH_W) / BLEND)
        dd = self.drop_at(i, u, lat)
        if dd > 0.3:                                             # a cliff: the ground falls away past the ditch
            e0 = DITCH_W + 2.5
            wf = max(2.0, 0.3 * dd)
            zb = base - dd * sstep((e - e0) / wf)
            zc = zb + (g - zb) * sstep((e - e0 - wf) / 70.0)
            z += (zc - z) * sstep(dd / 5.0)
        w = (e - DITCH_W) / 6.0
        w = 1.0 if w > 1 else w
        z += w * (1.3 * vnoise(x * 0.11, y * 0.11, ns + 7) + 0.4 * vnoise(x * 0.23, y * 0.23, ns + 11))
        p = self.pit
        if p is not None and (lat > 0) == (p["side"] > 0):
            wp = self.pit_w((i + u) * DS, e)
            if wp > 0.0:
                z += (base + D - 0.05 - z) * wp                  # the pad: level with the road edge
        return z, self.verge

    def ground_grid(self):
        """the viewer's ground: heights on a VC grid around the loop (int16, 2 cm), NOHEIGHT on and right beside
        the road (the road ribbon covers that). Exactly height() at every node."""
        X, Y = np.array(self.X), np.array(self.Y)
        x0, y0 = float(np.floor((X.min() - VMARGIN) / VC) * VC), float(np.floor((Y.min() - VMARGIN) / VC) * VC)
        nx = int((X.max() + VMARGIN - x0) / VC) + 2
        ny = int((Y.max() + VMARGIN - y0) / VC) + 2
        PX, PY = np.meshgrid(x0 + VC * np.arange(nx), y0 + VC * np.arange(ny))
        px, py = PX.ravel(), PY.ravel()
        ns = self.noise_seed
        z = self.land_np(px, py)
        e = np.full(px.size, 1e9)
        wpad = np.zeros(px.size)
        zpad = np.zeros(px.size)
        near = np.nonzero(self._bil_np(self.TD, px, py) < 40.0)[0]
        n = self.n
        HW, Zr, SB = np.array(self.HW), np.array(self.Z), np.array(self.SB)
        DLa, DRa = np.array(self.DL), np.array(self.DR)
        for a in range(0, near.size, 4096):
            idx = near[a:a + 4096]
            qx, qy = px[idx], py[idx]
            d2 = (qx[:, None] - X[None, :]) ** 2 + (qy[:, None] - Y[None, :]) ** 2
            bi = d2.argmin(axis=1)
            # the same segment choice as project()
            ia = bi.copy()
            ib = (ia + 1) % n
            tx, ty = X[ib] - X[ia], Y[ib] - Y[ia]
            L2 = tx * tx + ty * ty
            u = ((qx - X[ia]) * tx + (qy - Y[ia]) * ty) / L2
            back = u < 0
            ia = np.where(back, (ia - 1) % n, ia)
            ib = (ia + 1) % n
            tx, ty = X[ib] - X[ia], Y[ib] - Y[ia]
            L2 = tx * tx + ty * ty
            u = np.clip(((qx - X[ia]) * tx + (qy - Y[ia]) * ty) / L2, 0.0, 1.0)
            lat = (tx * (qy - Y[ia]) - ty * (qx - X[ia])) / np.sqrt(L2)
            zr = Zr[ia] + (Zr[ib] - Zr[ia]) * u
            hw = HW[ia] + (HW[ib] - HW[ia]) * u
            ee = np.abs(lat) - hw
            zedge = zr - CROWN * hw - SB[ia] * np.where(lat > 0, hw, -hw)
            base = zedge - self.ditch
            c = np.clip((ee - DITCH_W) / BLEND, 0.0, 1.0)
            g0 = z[idx]
            z[idx] = base + (g0 - base) * (c * c * (3 - 2 * c))
            dd = np.where(lat > 0, DLa[ia] + (DLa[ib] - DLa[ia]) * u, DRa[ia] + (DRa[ib] - DRa[ia]) * u)
            if (dd > 0.3).any():
                st3 = lambda q: (lambda c_: c_ * c_ * (3 - 2 * c_))(np.clip(q, 0.0, 1.0))
                e0 = DITCH_W + 2.5
                wf = np.maximum(2.0, 0.3 * dd)
                zb = base - dd * st3((ee - e0) / wf)
                zc = zb + (g0 - zb) * st3((ee - e0 - wf) / 70.0)
                z[idx] = z[idx] + (zc - z[idx]) * st3(dd / 5.0) * (dd > 0.3)
            e[idx] = ee
            p = self.pit
            if p is not None:
                st_ = lambda q: (lambda c_: c_ * c_ * (3 - 2 * c_))(np.clip(q, 0.0, 1.0))
                sp = (ia + u) * DS
                wp = self.pit_w_np(sp, ee)
                wp = np.where((ee > DITCH_W) & ((lat > 0) == (p["side"] > 0)), wp, 0.0)
                wpad[idx] = wp
                zpad[idx] = zedge - 0.05
        w = np.clip((e - DITCH_W) / 6.0, 0.0, 1.0)
        z = z + w * (1.3 * _vnoise_np(px * 0.11, py * 0.11, ns + 7) + 0.4 * _vnoise_np(px * 0.23, py * 0.23, ns + 11))
        z = z + (zpad - z) * wpad
        h = np.clip(np.round(z * 50), -32000, 32000).astype(np.int16)
        h[e < DITCH_W + 3.0] = NOHEIGHT
        return {"x0": x0, "y0": y0, "cell": VC, "nx": nx, "ny": ny, "h": base64.b64encode(h.astype("<i2").tobytes()).decode()}

    def ground_at(self, x, y, hint=None):
        """(z, surface name, index) at a world point, with a full projection (slower; tools and placement)"""
        i, u, s, lat = self.project(x, y, hint)
        z, sf = self.height(i, u, lat, x, y)
        return z, SURF_NAMES[sf], i

    def local(self, x, y, s0, lat0, cx, cy, tx, ty):
        """terrain near a reference point whose projection (s0, lat0) is known, using the road frame (tx, ty) there:
        -> (z, surface index, dz/ds, dz/dlat). Accurate within a few metres of the reference."""
        dx, dy = x - cx, y - cy
        s = s0 + dx * tx + dy * ty
        lat = lat0 - dx * ty + dy * tx
        f = (s / DS) % self.n
        i = int(f)
        u = f - i
        if i >= self.n:
            i, u = 0, 0.0
        z, sf = self.height(i, u, lat, x, y)
        z2, _ = self.height(i, u, lat + 0.25, x - ty * 0.25, y + tx * 0.25)
        dzds = (self.Z[(i + 1) % self.n] - self.Z[i]) / DS
        return z, sf, dzds, (z2 - z) / 0.25

    def pose_at(self, s, lat=0.0):
        """x, y, heading of the road at distance s (lat metres left of the centre); s wraps around the loop"""
        f = (s / DS) % self.n
        i = int(f) % self.n
        u = f - int(f)
        j = (i + 1) % self.n
        x = self.X[i] + (self.X[j] - self.X[i]) * u
        y = self.Y[i] + (self.Y[j] - self.Y[i]) * u
        tx, ty = self.TX[i], self.TY[i]
        return x - ty * lat, y + tx * lat, math.atan2(ty, tx)

    def trees_near(self, x, y):
        return self.tgrid.get((int(x // 6.0), int(y // 6.0)), ())

    # ------------------------------------------------------------ trees and rocks
    def _build_trees(self, rng):
        T = self.T
        n = self.n
        self.trees = []                       # (x, y, z, r, h, kind)
        tg = {}
        occ = {}

        def free(x, y, rad):
            cx, cy = int(x // 3), int(y // 3)
            for gx in (cx - 1, cx, cx + 1):
                for gy in (cy - 1, cy, cy + 1):
                    for (ox, oy, orr) in occ.get((gx, gy), ()):
                        if (ox - x) ** 2 + (oy - y) ** 2 < (orr + rad + 0.6) ** 2:
                            return False
            return True

        def road_clear(x, y, need):
            for i in self.road_near(x, y, 2):
                if (self.X[i] - x) ** 2 + (self.Y[i] - y) ** 2 < (self.HW[i] + need) ** 2:
                    return False
            return True

        dens = T["trees"]
        kinds = T["kinds"]
        bands = ((0.0, 7.0, dens[0]), (7.0, 20.0, dens[1]), (20.0, 46.0, dens[2]))
        narrow_at = [(a, b) for a, b, _ in self.narrows]
        for side in (1.0, -1.0):
            for e0, e1, d in bands:
                count = int(self.length * (e1 - e0) * d)
                for _ in range(count):
                    s = rng.uniform(0.0, self.length)
                    i = int(s / DS) % n
                    hw = self.HW[i]
                    tight = any(a - 5 < s < b + 5 for a, b in narrow_at)
                    clear = 0.35 if tight else (DITCH_W + 0.4)
                    lo = clear if e0 == 0.0 else e0
                    if tight and e0 == 0.0:
                        lo = clear
                    e = rng.uniform(lo, e1) if e0 > 0 or not tight else rng.uniform(lo, lo + 2.5)
                    lat = side * (hw + e)
                    x, y, _ = self.pose_at(s, lat)
                    kind = rng.choice(kinds)
                    pad = self.pit is not None and side == self.pit["side"] and \
                        (self.pit["s0"] - 10 < s < self.pit["s1"] + 8 and e < PIT_E1 + 9 or s < 42.0 and e < 12.0)
                    if kind == 2:
                        r, h = rng.uniform(0.5, 1.2), rng.uniform(0.5, 1.4)
                    elif kind == 1:
                        r, h = rng.uniform(0.14, 0.24), rng.uniform(9, 17)
                    else:
                        r, h = rng.uniform(0.2, 0.42), rng.uniform(10, 24)
                    if pad or not road_clear(x, y, max(0.3, clear - 0.1) + r):
                        continue
                    if not free(x, y, r if kind != 2 else r):
                        continue
                    occ.setdefault((int(x // 3), int(y // 3)), []).append((x, y, r))
                    z, _, _ = self.ground_at(x, y, i)
                    self.trees.append((x, y, z, r, h, kind))
        # tight gaps: posts of trees right at the road edge through the narrows, both sides
        for a, b, _ in self.narrows:
            s = a
            while s < b:
                for side in (1.0, -1.0):
                    i = int(s / DS) % n
                    lat = side * (self.HW[i] + rng.uniform(0.3, 0.9))
                    x, y, _ = self.pose_at(s, lat)
                    if free(x, y, 0.3) and road_clear(x, y, 0.45):
                        occ.setdefault((int(x // 3), int(y // 3)), []).append((x, y, 0.3))
                        z, _, _ = self.ground_at(x, y, i)
                        self.trees.append((x, y, z, rng.uniform(0.25, 0.38), rng.uniform(12, 22), 0 if self.theme != "mountain" else 2))
                s += rng.uniform(4.0, 9.0)
        for t in self.trees:
            x, y, r = t[0], t[1], t[3]
            for gx in range(int((x - r - 3) // 6.0), int((x + r + 3) // 6.0) + 1):
                for gy in range(int((y - r - 3) // 6.0), int((y + r + 3) // 6.0) + 1):
                    tg.setdefault((gx, gy), []).append(t)
        self.tgrid = tg

    def _tree_gaps(self):
        """per road point: metres from each road edge to the nearest tree / rock trunk (capped at 12)"""
        gl, gr = [12.0] * self.n, [12.0] * self.n
        for q in range(self.n):
            x, y = self.X[q], self.Y[q]
            tx, ty, hw = self.TX[q], self.TY[q], self.HW[q]
            cx, cy = int(x // 6.0), int(y // 6.0)
            near = [t for gx in range(cx - 2, cx + 3) for gy in range(cy - 2, cy + 3) for t in self.tgrid.get((gx, gy), ())]
            for t in near:
                dx, dy = t[0] - x, t[1] - y
                if abs(dx * tx + dy * ty) > 2.5:
                    continue
                lat = dy * tx - dx * ty
                gap = abs(lat) - hw - t[3]
                if lat > 0:
                    gl[q] = min(gl[q], max(gap, 0.0))
                else:
                    gr[q] = min(gr[q], max(gap, 0.0))
        self.GAP_L, self.GAP_R = gl, gr

    # ------------------------------------------------------------ obstacles: rocks, logs, bales, stumps, barriers
    # kind -> (hardness 0..1: how much it hurts and how little it gives, height, round?)
    OBST_KINDS = {"rock": 1.0, "boulder": 1.2, "log": 0.7, "bale": 0.2, "stump": 0.8, "barrier": 0.35}
    OBST_CLEAR = 3.8            # a car (1.9 m) plus margin: this much road must stay open past any obstacle

    def _obstacles(self):
        """static hazards, from their own random stream (the rest of the map is untouched). Each is a circle (x, y, r)
        or, for logs and barriers, a capsule: radius r around the segment of length `len` through (x, y) along `yaw`.
        Rules: at least OBST_CLEAR m of road stays open beside each one, two that reach into the road are never
        within 22 m of each other (so there's always a clean line), none in the start grid / service park, none on a
        jump (kicker, flight, landing) or in the 15 m round a crest, none on a tree."""
        rng = random.Random(self.seed * 7919 + 4242)
        n, L = self.n, self.length
        out = []
        taken = []                                            # (s, reaches into the road)
        bad = [(L - 115.0, L + 1.0), (-1.0, 48.0)]
        for j in self.jumps:
            if j.get("mega"):
                bad.append((j["s"] - j["ramp"] - 45.0, j["s"] + j["land"] + 130.0))
            else:
                bad.append((j["s"] - j["ramp"] - 25.0, j["s"] + j["land"] + 60.0))
        for c in self.crests:
            bad.append((c["s"] - 15.0, c["s"] + 15.0))

        def bad_s(s):
            return any(a <= s <= b for a, b in bad)

        def try_add(kind, s, off, r, h, yaw_rel, ln):
            s = s % L
            if bad_s(s) or bad_s(s + ln / 2) or bad_s(s - ln / 2):
                return False
            i = int(s / DS) % n
            x, y, th = self.pose_at(s, off)
            yaw = th + yaw_rel
            hl = ln / 2.0
            ends = [(x, y)] if ln <= 0 else [(x - math.cos(yaw) * hl, y - math.sin(yaw) * hl), (x, y), (x + math.cos(yaw) * hl, y + math.sin(yaw) * hl)]
            lats = []
            for ex, ey in ends:
                i2, _, _, lat = self.project(ex, ey, i)
                lats.append(lat)
            ia = int((s - 5.0) / DS)
            hw = min(self.HW[(ia + q) % n] for q in range(int(10.0 / DS) + 2))
            side = 1.0 if off > 0 else -1.0
            inner = (min(lats) - r) if side > 0 else (max(lats) + r)
            gap = hw + inner if side > 0 else hw - inner
            if gap < self.OBST_CLEAR:
                return False
            reach = self.HW[i] - abs(inner) > 0.4        # more than a hand's breadth into the road
            if self.pit is not None and side == self.pit["side"] and (self.pit["s0"] - 12 < s < self.pit["s1"] + 12 or s < 42.0):
                return False
            if reach and any(ri and abs((ts - s + L / 2) % L - L / 2) < 22.0 for ts, ri in taken):
                return False
            for ex, ey in ends:
                for t in self.trees_near(ex, ey):
                    if (t[0] - ex) ** 2 + (t[1] - ey) ** 2 < (t[3] + r + 0.4) ** 2:
                        return False
                for o in out:
                    if (o["x"] - ex) ** 2 + (o["y"] - ey) ** 2 < (o["r"] + r + o["len"] / 2 + 0.3) ** 2:
                        return False
            z, _, _ = self.ground_at(x, y, i)
            out.append({"id": len(out), "kind": kind, "x": round(x, 2), "y": round(y, 2), "z": round(z, 2), "r": round(r, 2),
                        "h": round(h, 2), "yaw": round(yaw, 3), "s": round(s, 1), "offset": round(off, 2), "len": round(ln, 2)})
            taken.append((s, reach))
            return True

        def edge_off(side, hw, lo, hi):
            return side * (hw + rng.uniform(lo, hi))

        # Natural things lie where nature would leave them (nobody carried a log to the middle of the road):
        # rockfall under a steep bank, field stones on the verge, a fallen tree with its roots still at the treeline
        # and only its top across the edge of the road, stumps among the trees.
        def rise(s, side):
            """metres the ground climbs from the road edge to 9 m out on this side (+ = a bank above the road)"""
            q = int(s / DS) % n
            hw = self.HW[q]
            x0, y0, _ = self.pose_at(s, side * (hw + 1.5))
            x1, y1, _ = self.pose_at(s, side * (hw + 10.5))
            return self.ground_at(x1, y1, q)[0] - self.ground_at(x0, y0, q)[0]

        def trees_by(x, y):
            cx, cy = int(x // 6.0), int(y // 6.0)
            seen = {}
            for gx in (cx - 1, cx, cx + 1):
                for gy in (cy - 1, cy, cy + 1):
                    for t in self.tgrid.get((gx, gy), ()):
                        seen[(t[0], t[1])] = t
            return list(seen.values())

        # rockfall: a boulder at the foot of the bank, smaller stones rolled further, the smallest onto the road's edge
        banks = []
        for _ in range(int(L / 20.0)):
            s = rng.uniform(0.0, L)
            for side in (-1.0, 1.0):
                up = rise(s, side)
                if up > 1.8 and not (self.drop_at(int(s / DS) % n, 0.0, side * (self.HW[int(s / DS) % n] + 4.0)) > 2.0):
                    banks.append((up, s, side))
        banks.sort(reverse=True)
        falls = []
        for up, s, side in banks:
            if len(falls) >= max(2, int(L / 240.0)):
                break
            if any(abs((s - fs + L / 2) % L - L / 2) < 70.0 for fs in falls):
                continue
            hw = self.HW[int(s / DS) % n]
            falls.append(s)
            try_add("boulder", s, side * (hw + rng.uniform(1.6, 3.2)), rng.uniform(1.1, 1.6), rng.uniform(0.9, 1.5), rng.uniform(0, 6.28), 0.0)
            for b in range(rng.randint(3, 5)):                   # the scatter: smaller the further it rolled
                far = rng.uniform(0.0, 1.0)
                r = 0.75 - 0.4 * far + rng.uniform(-0.08, 0.08)
                off = side * (hw + 1.6 - far * rng.uniform(1.4, 1.6 + 0.3 * hw))
                try_add("rock", s + rng.uniform(-7.0, 9.0), off, r, r * rng.uniform(0.7, 1.0), rng.uniform(0, 6.28), 0.0)
        # field stones: on the verge, now and then with a shoulder on the road
        for _ in range(int(L / 150.0)):
            for _t in range(8):
                s = rng.uniform(0.0, L)
                hw = self.HW[int(s / DS) % n]
                side = rng.choice((-1.0, 1.0))
                if rng.random() < 0.2:
                    r, h, kind = rng.uniform(1.1, 1.5), rng.uniform(0.9, 1.4), "boulder"
                    off = edge_off(side, hw, 0.9, 2.6)
                else:
                    r, h, kind = rng.uniform(0.35, 0.7), rng.uniform(0.3, 0.6), "rock"
                    off = edge_off(side, hw, -0.5, 1.8)
                if try_add(kind, s, off, r, h, rng.uniform(0, 6.28), 0.0):
                    break
        # fallen trees: the root end stays by a standing tree at the treeline, the trunk lies toward the road and its
        # top reaches over the edge (never past the middle third). `root` = the +x end of the capsule is the root end
        for _ in range(max(2, int(L / 240.0))):
            for _t in range(16):
                s = rng.uniform(0.0, L)
                q = int(s / DS) % n
                hw = self.HW[q]
                side = rng.choice((-1.0, 1.0))
                px, py, _ = self.pose_at(s, side * (hw + 5.0))
                near = []
                for t in trees_by(px, py):
                    lat = self.project(t[0], t[1], q)[3]
                    if lat * side > hw + 1.8 and lat * side < hw + 9.0 and (t[0] - px) ** 2 + (t[1] - py) ** 2 < 36.0:
                        near.append(abs(lat))
                if not near:
                    continue
                lat_root = rng.choice(near)
                th = rng.uniform(0.95, 1.5)                      # angle to the road: it fell more or less straight at it
                fwd = rng.choice((-1.0, 1.0))
                inner = rng.uniform(max(self.OBST_CLEAR - hw + 0.3, 0.55 * hw), hw - 0.4)    # only its top lies in the road: the outer 45% of one side at most
                ln = (lat_root - inner) / math.sin(th)
                if not 4.5 <= ln <= 13.0:
                    continue
                r = rng.uniform(0.22, 0.34)
                sc = s + 1.6 + fwd * 0.5 * ln * math.cos(th)
                off = side * (lat_root - 0.5 * ln * math.sin(th))
                if try_add("log", sc, off, r, r * 2.0, math.atan2(side * math.sin(th), -fwd * math.cos(th)), ln):
                    out[-1]["root"] = 1
                    break
        # stumps: where trees were felled, back from the edge
        for _ in range(max(2, int(L / 240.0))):
            for _t in range(10):
                s = rng.uniform(0.0, L)
                q = int(s / DS) % n
                hw = self.HW[q]
                side = rng.choice((-1.0, 1.0))
                px, py, _ = self.pose_at(s, side * (hw + 4.0))
                if not any((t[0] - px) ** 2 + (t[1] - py) ** 2 < 100.0 for t in trees_by(px, py)):
                    continue
                if try_add("stump", s, edge_off(side, hw, 0.5, 3.0), rng.uniform(0.3, 0.45), rng.uniform(0.35, 0.7), 0.0, 0.0):
                    break
        # broken spectator barriers at the edge
        for _ in range(max(1, int(L / 700.0))):
            for _t in range(8):
                s = rng.uniform(0.0, L)
                hw = self.HW[int(s / DS) % n]
                side = rng.choice((-1.0, 1.0))
                if try_add("barrier", s, edge_off(side, hw, 0.1, 1.0), 0.22, 1.0, rng.uniform(-0.9, 0.9), rng.uniform(2.4, 3.4)):
                    break
        # hay bales on the outside of the corners: a short row of them along the edge
        K = _csmooth(self.K, 3)
        q = 25
        while q < n - 60:
            k = K[q]
            if abs(k) > 1.0 / 70.0 and rng.random() < 0.75:
                s0 = q * DS
                outside = -1.0 if k > 0 else 1.0              # + curvature = a left turn: the outside is on the right
                for b in range(rng.randint(2, 4)):
                    hw = self.HW[int((s0 + b * 1.7) / DS) % n]
                    try_add("bale", s0 + b * 1.7, outside * (hw + rng.uniform(0.15, 0.7)), 0.72, 0.9, rng.uniform(0, 6.28), 0.0)
                q += 45
            else:
                q += 3
        out.sort(key=lambda o: o["s"])
        for k, o in enumerate(out):
            o["id"] = k
        self.obstacles = out
        og = {}
        for o in out:
            ext = o["r"] + o["len"] / 2.0 + 2.0
            for gx in range(int((o["x"] - ext) // 6.0), int((o["x"] + ext) // 6.0) + 1):
                for gy in range(int((o["y"] - ext) // 6.0), int((o["y"] + ext) // 6.0) + 1):
                    og.setdefault((gx, gy), []).append(o)
        self.ogrid = og
        return out

    def obstacles_near(self, x, y):
        return self.ogrid.get((int(x // 6.0), int(y // 6.0)), ())

    # ------------------------------------------------------------ pace notes
    def _pacenotes(self):
        n = self.n
        k = _csmooth(self.K, 3)
        notes = []
        i = int(self.start_s / DS)
        end = int(self.finish_s / DS)
        thr = 1.0 / 190.0
        while i < end:
            if abs(k[i]) < thr:
                i += 1
                continue
            sgn = 1 if k[i] > 0 else -1
            j = i
            while j < end and k[j] * sgn > thr * 0.6:
                j += 1
            seg = k[i:j]
            kmax = max(abs(v) for v in seg)
            R = 1.0 / kmax
            ang = abs(sum(seg) * DS)
            if math.degrees(ang) < 12:
                i = j
                continue
            sev = next((sv for sv, lo, hi in SEVERITY_R if R < hi), 6)
            mods = []
            ln = len(seg) * DS
            third = max(1, len(seg) // 3)
            r_in = 1.0 / max(1e-6, max(abs(v) for v in seg[:third]))
            r_out = 1.0 / max(1e-6, max(abs(v) for v in seg[-third:]))
            deg = math.degrees(ang)
            if sev == 1 and deg > 120:
                mods.append("hairpin")
            elif 75 < deg < 105 and R < 24:
                mods.append("square")
            elif deg > 100:
                mods.append("long")
            if r_out < 0.72 * r_in:
                mods.append("tightens")
            elif r_in < 0.72 * r_out:
                mods.append("opens")
            outs, ins = 99.0, 99.0
            for q in range(i, j, 2):
                x, y = self.X[q], self.Y[q]
                for t in self.trees_near(x, y):
                    if t[5] == 2 and t[4] < 0.6:
                        continue
                    lat = (t[1] - y) * self.TX[q] - (t[0] - x) * self.TY[q]
                    if abs(lat) > 12:
                        continue
                    gap = abs(lat) - self.HW[q] - t[3]
                    if lat * sgn < 0:
                        outs = min(outs, gap)
                    else:
                        ins = min(ins, gap)
            if outs < 1.6:
                mods.append("caution")
            if ins < 1.2:
                mods.append("don't cut")
            notes.append({"s": round(i * DS, 1), "s_end": round(j * DS, 1), "type": "corner",
                          "dir": "left" if sgn > 0 else "right", "severity": sev, "radius": round(R, 1),
                          "angle": round(deg), "length": round(ln), "mods": mods})
            i = j
        for jp in self.jumps:
            notes.append({"s": round(jp["s"] - jp["ramp"], 1), "s_end": round(jp["s"] + jp["land"], 1), "type": "jump",
                          "lip_s": jp["s"], "height": jp["height"], "drop": jp["drop"],
                          "mods": ["big", "huge"] if jp.get("mega") else ["big"] if jp["height"] + jp["drop"] > 2.2 else []})
        for c in self.crests:
            notes.append({"s": round(c["s"] - 20, 1), "s_end": round(c["s"] + 20, 1), "type": "crest", "top_s": c["s"],
                          "height": c["height"], "radius": c["radius"], "mods": []})
        for a, b, w in self.narrows:
            notes.append({"s": round(a, 1), "s_end": round(b, 1), "type": "narrows", "half_width": round(w, 2), "mods": []})
        for b in self.bumps:
            notes.append({"s": b["s0"], "s_end": b["s1"], "type": "bumps", "amplitude": b["amplitude"],
                          "wavelength": b["wavelength"], "kind": b.get("kind", "bumps"),
                          "mods": ["big"] if b["amplitude"] > 0.17 and b.get("kind") != "washboard" else []})
        for d in self.drops:
            side = "both" if d["left"] and d["right"] else "left" if d["left"] else "right"
            notes.append({"s": round(d["s0"] - 20, 1), "s_end": d["s1"], "type": "drop", "side": side, "depth": d["depth"],
                          "mods": ["caution"] if d["depth"] > 32 else []})
        prev = None
        last_s = -1e9
        for i in range(int(self.start_s / DS), int(self.finish_s / DS)):
            sf = SURF_NAMES[self.SURF[i]]
            if prev is not None and sf != prev:
                # only grip changes worth a call (gravel <-> dirt is not), and not more than one per 150 m
                if abs(SURFACES[sf]["mu"] - SURFACES[prev]["mu"]) > 0.15 and i * DS - last_s > 150:
                    notes.append({"s": round(i * DS, 1), "s_end": round(i * DS, 1), "type": "surface", "surface": sf, "mods": []})
                    last_s = i * DS
            prev = sf
        notes.sort(key=lambda nt: nt["s"])
        L = self.length
        for k, a in enumerate(notes):                            # around the loop: the last call links to the first
            b = notes[(k + 1) % len(notes)]
            gap = max(0.0, b["s"] + (L if k == len(notes) - 1 else 0.0) - a["s_end"]) if len(notes) > 1 else L   # long calls overlap the next
            a["link"] = "into" if gap < 25 else "and" if gap < 55 else int(round(gap / 10.0) * 10)
        for nt in notes:
            nt["text"] = note_text(nt)
        return notes

    # ------------------------------------------------------------ public data
    def public(self):
        """the stage as bots get it in init / state["track"] (also the Grand Prix keys a v2 bot reads)"""
        if self._public is None:
            r3 = lambda v: round(v, 3)
            self._public = {
                "id": "rally-%d" % self.seed, "name": self.name, "theme": self.theme, "seed": self.seed, "kind": "rally",
                "loop": True, "lap_length": self.length,
                "length": self.length, "start_s": self.start_s, "finish_s": self.finish_s, "stage_length": self.stage_length,
                "splits": self.splits, "ds": DS, "n": self.n,
                "s": self.S, "centerline": [[r3(x), r3(y)] for x, y in zip(self.X, self.Y)],
                "z": [r3(v) for v in self.Z], "heading": [round(math.atan2(ty, tx), 5) for tx, ty in zip(self.TX, self.TY)],
                "curvature": [round(v, 6) for v in self.K], "half_width": [r3(v) for v in self.HW],
                "width": [r3(2 * v) for v in self.HW],
                "surface": [SURF_NAMES[v] for v in self.SURF], "bank": [round(v, 4) for v in self.SB],
                "rough": [round(v, 3) for v in self.ROUGHP],
                "drop_left": [round(v, 1) for v in self.DL], "drop_right": [round(v, 1) for v in self.DR], "drops": self.drops,
                "grade": [round((self.Z[(i + 1) % self.n] - self.Z[i - 1]) / (2 * DS), 4) for i in range(self.n)],
                "crown": CROWN, "ditch_width": DITCH_W, "ditch_depth": self.ditch, "verge": SURF_NAMES[self.verge],
                "trees": [[r3(t[0]), r3(t[1]), r3(t[2]), r3(t[3]), round(t[4], 1), TREE_KINDS[t[5]]] for t in self.trees],
                "obstacles": self.obstacles, "jumps": self.jumps, "crests": self.crests, "bumps": self.bumps,
                "narrows": [{"s0": round(a, 1), "s1": round(b, 1), "half_width": round(w, 2)} for a, b, w in self.narrows],
                "pacenotes": self.pacenotes,
                "half_width_min": min(self.HW),
                "tree_gap_left": [round(v, 2) for v in self.GAP_L], "tree_gap_right": [round(v, 2) for v in self.GAP_R],
                "surfaces": SURFACES, "service_park": self.pit,
            }
        return self._public

    # cross-section offsets beyond the road edge for the viewer's terrain mesh
    RIB_E = (0.5, 1.0, 1.4, 2.2, 3.2, 4.4, 5.8, 7.1, 8.5)      # the rest of the land: ground_grid()

    def viewer(self):
        """what the 3-D viewer needs: road, surfaces, the terrain either side (sampled from the physics' own
        ground function), trees. Heights are int16 in 2 cm units, base64."""
        if self._viewer is None:
            rows = list(range(self.n))
            lats_road = (-1.0, -0.86, -0.68, -0.45, -0.2, 0.0, 0.2, 0.45, 0.68, 0.86, 1.0)
            hs = array.array("h")
            for i in rows:
                hw = self.HW[i]
                cols = [-(hw + e) for e in reversed(self.RIB_E)] + [f * hw for f in lats_road] + [hw + e for e in self.RIB_E]
                for lat in cols:
                    x, y, _ = self.pose_at(i * DS, lat)
                    z, _ = self.height(i, 0.0, lat, x, y)
                    hs.append(max(-32000, min(32000, int(round(z * 50)))))
            pub = self.public()
            self._viewer = {
                "id": pub["id"], "name": self.name, "theme": self.theme, "seed": self.seed, "loop": True,
                "length": self.length, "start_s": self.start_s, "finish_s": self.finish_s, "splits": self.splits,
                "ds": DS, "n": self.n, "x": [round(v, 2) for v in self.X], "y": [round(v, 2) for v in self.Y],
                "z": [round(v, 2) for v in self.Z], "hw": [round(v, 2) for v in self.HW],
                "surface": self.SURF, "surface_names": SURF_NAMES,
                "rib_rows": rows, "rib_e": list(self.RIB_E), "rib_road": list(lats_road),
                "rib_h": base64.b64encode(hs.tobytes()).decode(),
                "trees": [[round(t[0], 2), round(t[1], 2), round(t[2], 2), round(t[3], 2), round(t[4], 1), t[5]] for t in self.trees],
                "obstacles": self.obstacles, "jumps": self.jumps, "crests": self.crests, "bumps": self.bumps, "pacenotes": self.pacenotes,
                "drops": self.drops, "drop_l": [round(v, 1) for v in self.DL], "drop_r": [round(v, 1) for v in self.DR],
                "verge": SURF_NAMES[self.verge], "ditch": self.ditch,
                "ground": self.ground_grid(), "relief": self.relief, "pit": self.pit,
            }
        return self._viewer


def note_text(nt):
    t = nt["type"]
    if t == "corner":
        parts = [str(nt["severity"]) if "hairpin" not in nt["mods"] else "hairpin", nt["dir"]]
        parts += [m for m in nt["mods"] if m != "hairpin"]
        txt = " ".join(parts)
    elif t == "jump":
        txt = "huge jump" if "huge" in nt["mods"] else "big jump" if nt["mods"] else "jump"
    elif t == "crest":
        txt = "over crest"
    elif t == "narrows":
        txt = "narrows"
    elif t == "bumps":
        kd = nt.get("kind", "bumps")
        txt = {"washboard": "washboard", "dip": "big dip" if nt["mods"] else "dip", "whoops": "whoops"}.get(kd) or ("big bumps" if nt["mods"] else "bumps")
    elif t == "drop":
        txt = "caution, drop " + ("both sides" if nt["side"] == "both" else nt["side"])
    elif t == "surface":
        txt = "onto " + nt["surface"]
    else:
        txt = "flying finish"
    link = nt.get("link")
    if link in ("into", "and"):
        txt += " " + link
    elif isinstance(link, int) and link >= 60:
        txt += ", " + str(link)
    return txt
