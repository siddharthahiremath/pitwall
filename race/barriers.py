"""Tyre barriers: the stacks of tyres in front of the concrete on the outside of corners, as physics.

Where they are (layout): along T.wall_left / T.wall_right, on every wall segment i (point i -> i+1) whose curvature from
i-4 to i+8, times the side, is below OUTSIDE_K (the outside of a corner), except near the pit lane (PIT_CLEAR m from its
path: the lane crosses the wall line there). The rule reads only the track geometry the viewer gets (/api/track), so
the server and the viewer place the same stacks; the server sends the result to the viewer ("barriers" in /api/track)
and the viewer draws exactly that.

The barrier: ROWS rows of tyre stacks, DEPTH m deep in front of the concrete (the face is at |lateral| = WALL - DEPTH).
Each corner of the car inside the face meets a spring-damper on the compression q (m) of the rows there:

  spring   F = m_ref (A1 q + A3 q^3) going in: soft at first, stiffening as the rows pack against the concrete
  damper   F = m_ref B min(1, p / P_RAMP) x (inward speed): the tyres soak the energy up. It builds over the first
           P_RAMP of compression (the first touch is no hammer blow) and is solved implicitly (stable at any step)
  unload   coming out, the rubber gives back only UNLOAD x the linear part (hysteresis; crushed stacks give nothing),
           and never pushes the car's centre out faster than REBOUND x its speed going in: restitution ~0.05-0.1
  stop     one step's impulse never sends a corner back out faster than E_CORNER x its speed in (the stiff end of the
           spring would otherwise overshoot at 120 Hz)
  friction tangential force up to (MU + PLOUGH x buried share) x the normal force: a car sliding along them scrubs
           its speed off fast and stays in them instead of being deflected
  yaw      the tyres wrap round the car and push on a whole side of it, so only YAW_SHARE of the corner's torque spins
           the car (the concrete's point contact: 0.6): the car is caught, not spun back out

When the compression reaches DEPTH the rows are solid against the concrete, and the concrete wall behind (server.py
wall_collide) takes the rest. A hit leaves the section dented (DENT_FRAC of its deepest compression) until the
marshals straighten it (DENT_HOLD_S + DENT_FADE_S); a dented section is that much thinner for the next car.

Damage: the hit's normal speed change (the measure the concrete uses) times the tyres' peak deceleration / A_HARD,
fed to the concrete's damage model (race/damage.py wall). Typical: 216 km/h at 30 deg is stopped in ~4 m at a peak
of ~80 g and costs ~40% of what the bare concrete does; a 110 km/h brush costs nothing but speed.
"""
import math

# ---- layout (keep in step with static/js/three/view3d.js, which draws what layout() returns) ----
OUTSIDE_K = -0.0085      # curvature x side below this somewhere in i-4..i+8: the outside of a corner
LOOK = (-4, 8)
PIT_CLEAR = 9.0          # m from the pit lane path: no tyres (the lane crosses the wall line)
DEPTH = 1.2              # m from the concrete to the face of the front row
ROWS = 2                 # rows of stacks (back row against the concrete, the front row staggered half a pitch)
STACK_R = 0.34           # tyre radius (a stack is ~1 m tall)
PITCH = 0.68             # stacks along a row, centre to centre

# ---- contact (accelerations for the reference 800 kg car; forces = M_REF x these) ----
M_REF = 800.0
A1 = 260.0               # m/s^2 per m of compression
A3 = 700.0               # m/s^2 per m^3: 1.2 m (solid) = ~1500 m/s^2
B = 26.0                 # 1/s: damping, x inward speed (m/s) = m/s^2
P_RAMP = 0.12            # m: the damper builds up over this much compression
UNLOAD = 0.3             # share of the spring force given back while the car comes out
MU = 1.0                 # friction: tangential force up to MU x normal force...
PLOUGH = 0.8             # ...rising by this much as the car buries itself (it has to push the stacks along)
E_CORNER = 0.05          # a corner that the tyres stop going in leaves no faster than this x its speed
REBOUND = 0.05           # the car's centre never leaves the tyres faster than this x its speed going in
YAW_SHARE = 0.08         # torque into yaw (omega_ext): the tyres wrap round the car and push on a whole side of it, not a
                         # point on its corner (the concrete's point contact: 0.6)

# ---- what a hit costs ----
A_HARD = 2600.0          # m/s^2: a concrete impulse at this deceleration (one physics step) = full damage
HIT_CHUNK_S = 0.5        # a long contact is charged in pieces this long
GAP_S = 0.12             # no contact this long: the hit is over
EVENT_VN = 9.0           # m/s into the tyres: worth an event (a brush is not)
INCIDENT_VN = 22.0       # m/s into the tyres: a big one (race incident)

# ---- what the viewer sees ----
DENT_FRAC = 0.35         # a section keeps this share of its deepest compression...
DENT_HOLD_S = 40.0       # ...this long...
DENT_FADE_S = 8.0        # ...then the marshals put it back over this long
RELAX_S = 0.35           # the elastic part springs back with this time constant
JOLT_S = 0.6             # shaking dies away with this time constant
SHAKE_VN = 14.0          # m/s into the tyres for a full shake (a car resting or scrubbing against them barely moves them)


def _pit_near(path, clear=PIT_CLEAR):
    """Same as view3d.js pitNear: (p) -> True for a point within `clear` m of the pit lane path."""
    if not path or len(path) < 2:
        return lambda p: False
    xs, ys = [q[0] for q in path], [q[1] for q in path]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)

    def near(p):
        if p[0] < x0 - clear or p[0] > x1 + clear or p[1] < y0 - clear or p[1] > y1 + clear:
            return False
        for i in range(len(path) - 1):
            a, b = path[i], path[i + 1]
            dx, dy = b[0] - a[0], b[1] - a[1]
            l2 = dx * dx + dy * dy or 1
            t = max(0.0, min(1.0, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2))
            if math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy) < clear:
                return True
        return False
    return near


def masks(geom):
    """(left, right): per wall segment i (point i -> i+1), True where it has tyres. geom = Track.geometry()."""
    k = geom["curvature"]
    n = len(k)
    near = _pit_near((geom.get("pit") or {}).get("path"))
    out = []
    for w, sd in ((geom["wall_left"], 1), (geom["wall_right"], -1)):
        m = [False] * n
        for i in range(n):
            if near(w[i]) or near(w[(i + 1) % n]):
                continue
            m[i] = any(k[(i + j + n) % n] * sd < OUTSIDE_K for j in range(LOOK[0], LOOK[1] + 1))
        out.append(m)
    return out[0], out[1]


def _runs(m):
    """[[first segment, count], ...]; a run may wrap past the last index."""
    n = len(m)
    if all(m):
        return [[0, n]]
    runs, i0 = [], m.index(False)
    cur = None
    for k in range(1, n + 1):
        i = (i0 + k) % n
        if m[i]:
            if cur is None:
                cur = [i, 0]
            cur[1] += 1
        elif cur is not None:
            runs.append(cur)
            cur = None
    if cur is not None:
        runs.append(cur)
    return sorted(runs)


def layout(geom):
    """What the viewer draws (and the physics uses): runs of wall segments with tyres, per side."""
    left, right = masks(geom)
    return {"depth": DEPTH, "rows": ROWS, "radius": STACK_R, "pitch": PITCH, "left": _runs(left), "right": _runs(right)}


def stacks(geom, lay=None):
    """Every stack's centre, as the viewer places them: [(side, segment, row, x, y)] (for tests and tools)."""
    lay = lay or layout(geom)
    n = len(geom["centerline"])
    out = []
    for name, sd in (("left", 1), ("right", -1)):
        w, c = geom["wall_" + name], geom["centerline"]
        for i0, cnt in lay[name]:
            for i in ((i0 + j) % n for j in range(cnt)):
                a, b, c0 = w[i], w[(i + 1) % n], c[i]
                ln = math.hypot(b[0] - a[0], b[1] - a[1]) or 1
                to_c = math.hypot(c0[0] - a[0], c0[1] - a[1]) or 1
                ix, iy = (c0[0] - a[0]) / to_c, (c0[1] - a[1]) / to_c
                for row in range(ROWS):
                    off = row_offset(row)
                    t = (PITCH / 2) * (row % 2)
                    while t < ln:
                        out.append((sd, i, row, a[0] + (b[0] - a[0]) * t / ln + ix * off,
                                    a[1] + (b[1] - a[1]) * t / ln + iy * off))
                        t += PITCH
    return out


def row_offset(row):
    """Distance of a row's stack centres from the concrete: the back row touches it, the front row's face is DEPTH."""
    if ROWS == 1:
        return DEPTH - STACK_R
    return STACK_R + (DEPTH - 2 * STACK_R) * row / (ROWS - 1)


def spring(q):
    """Spring force per kg of the reference car at compression q (m)."""
    return A1 * q + A3 * q * q * q


class Barriers:
    """The tyre barriers of one track: their contact physics and their state (dents, shaking)."""

    def __init__(self, geom, track):
        self.track = track
        self.n = len(geom["centerline"])
        self.layout = layout(geom)
        self.mask = {1: [False] * self.n, -1: [False] * self.n}
        for name, sd in (("left", 1), ("right", -1)):
            for i0, cnt in self.layout[name]:
                for j in range(cnt):
                    self.mask[sd][(i0 + j) % self.n] = True
        self.face = track_wall(geom) - DEPTH
        self.sec = {}            # (side, segment) -> {"push", "peak", "dent", "jolt", "t"}
        self.hits = {}           # car id -> the hit in progress
        self.t = 0.0

    def clear(self):
        self.sec.clear()
        self.hits.clear()

    def dent(self, side, i):
        s = self.sec.get((side, i))
        return s["dent"] if s else 0.0

    def collide(self, car, dt, mass, inertia, cross):
        """One physics step of the car against the tyres. Changes its velocity; returns the finished hit (or None):
        {"hit": equivalent concrete impulse speed for DMG.wall, "pos": (x, y), "vn": normal speed going in (m/s),
        "v": car speed going in, "first": True for the first piece of a hit}."""
        tr = self.track
        h = self.hits.get(car.id)
        if h is not None:
            if self.t - h["seen"] > 0.5:              # it left the track (pits, a tow) in the middle of a hit: forget it
                del self.hits[car.id]
                h = None
            else:
                h["seen"] = self.t
        if abs(car.lat) + 3.2 < self.face:
            return self._end(car, h, dt)
        touched = False
        step_j, best = 0.0, (0.0, None)
        for (px, py) in car.corners():
            i, s, lat = tr.project(px, py, car.idx, 6)
            side = 1 if lat > 0 else -1
            if not self.mask[side][i]:
                continue
            q = abs(lat) - self.face                  # total compression of the rows at this corner
            d = self.dent(side, i)
            p = q - d                                 # how far into what is left of them
            if p <= 0.0:
                continue
            q = min(q, DEPTH)
            nx, ny = -tr.nx[i] * side, -tr.ny[i] * side   # back toward the track
            rx, ry = px - car.x, py - car.y
            vx = car.vx - car.omega * ry
            vy = car.vy + car.omega * rx
            vn = vx * nx + vy * ny                    # < 0: going in
            if h is None:
                h = self.hits[car.id] = {"dv": 0.0, "apk": 0.0, "pos": (px, py), "vn": max(0.0, -vn),
                                         "v": math.hypot(car.vx, car.vy), "since": 0.0, "gap": 0.0,
                                         "first": True, "seen": self.t}
            touched = True
            rn = cross(rx, ry, nx, ny)
            inv_n = 1.0 / mass + rn * rn / inertia * YAW_SHARE
            if vn > 0.0:                              # coming out: rubber gives back little, crushed stacks nothing
                fs = M_REF * UNLOAD * A1 * (q - d)
            else:
                fs = M_REF * (spring(q) - spring(min(d, DEPTH)))
            c = M_REF * B * min(1.0, p / P_RAMP)
            j = dt * (fs - c * vn) / (1.0 + c * dt * inv_n)
            j = min(j, (1.0 + E_CORNER) * -vn / inv_n if vn < 0.0 else j)   # stiff at the bottom: stop the corner, don't fling it
            if vn >= 0.0:                             # pushing a car out: never faster than REBOUND x its speed going in
                j = min(j, mass * (REBOUND * h["vn"] + 0.5 - (car.vx * nx + car.vy * ny)))
            if j <= 0.0:
                continue
            tx, ty = -ny, nx
            vt = vx * tx + vy * ty
            rt = cross(rx, ry, tx, ty)
            lim = j * (MU + PLOUGH * min(1.0, p / DEPTH))
            jt = max(-lim, min(lim, -vt / (1.0 / mass + rt * rt / inertia * YAW_SHARE)))
            ix, iy = nx * j + tx * jt, ny * j + ty * jt
            car.vx += ix / mass
            car.vy += iy / mass
            car.omega_ext += cross(rx, ry, ix, iy) / inertia * YAW_SHARE
            h["dv"] += j / mass
            step_j += j
            if j > best[0]:
                best = (j, (px, py))
            if -vn > h["vn"] and h["since"] < 0.05:
                h["vn"] = -vn
            self._push(side, i, s, q, -vn)
        if not touched:
            return self._end(car, h, dt)
        a = step_j / mass / dt                            # this step's deceleration from the tyres
        if a > h["apk"]:
            h["apk"], h["pos"] = a, best[1]
        h["gap"] = 0.0
        h["since"] += dt
        if h["since"] >= HIT_CHUNK_S:
            return self._charge(h)
        return None

    def _end(self, car, h, dt):
        if h is None:
            return None
        h["gap"] += dt
        if h["gap"] < GAP_S:
            return None
        del self.hits[car.id]
        return self._charge(h) if (h["dv"] > 0.0 or h["first"]) else None

    def _charge(self, h):
        """The hit (or a piece of a long one) so far -> the concrete-equivalent impulse speed; resets the tally."""
        out = {"hit": h["dv"] * min(1.0, h["apk"] / A_HARD), "pos": h["pos"], "vn": h["vn"], "v": h["v"],
               "first": h["first"], "dv": h["dv"], "apk": h["apk"]}
        h["dv"] = h["apk"] = h["since"] = 0.0
        h["first"] = False
        return out

    def _push(self, side, i, s, q, vin):
        """The stacks where a corner of the car is give way (for the viewer, and the dent left behind). Only the
        segment that corner is in; the viewer places it within the segment (lo..hi) and fades it out ~1.5 m either
        side, so a hit moves about a car's length of tyres, not the whole wall. Shaking comes from the speed a corner
        goes in with, so a car resting or scrubbing in the tyres doesn't keep them shaking."""
        tr = self.track
        f = min(1.0, max(0.0, ((s - tr.s[i]) % tr.length) / max(tr.ds[i], 1e-6)))
        sec = self.sec.get((side, i))
        if sec is None:
            sec = self.sec[(side, i)] = {"push": 0.0, "peak": 0.0, "dent": 0.0, "jolt": 0.0, "t": self.t, "on": False,
                                         "lo": f, "hi": f}
        sec["lo"], sec["hi"] = min(sec["lo"], f), max(sec["hi"], f)
        sec["push"] = max(sec["push"], q)
        sec["peak"] = max(sec["peak"], q)
        sec["jolt"] = max(sec["jolt"], min(1.0, max(0.0, vin) / SHAKE_VN))
        sec["t"] = self.t
        sec["on"] = True

    def step(self, dt):
        """Once per physics step after every car's contact: the stacks relax, shaking dies away, dents fade."""
        self.t += dt
        if not self.sec:
            return
        relax, calm = 1.0 - math.exp(-dt / RELAX_S), math.exp(-dt / JOLT_S)
        gone = []
        for key, sec in self.sec.items():
            sec["jolt"] *= calm                       # dies away even while a car is still in the tyres
            if sec["on"]:
                sec["on"] = False
                continue
            if sec["peak"] > 0.0:                     # released: what is left is the dent
                sec["dent"] = max(sec["dent"], DENT_FRAC * sec["peak"])
                sec["peak"] = 0.0
            age = self.t - sec["t"]
            if age > DENT_HOLD_S:
                sec["dent"] *= max(0.0, 1.0 - (age - DENT_HOLD_S) / DENT_FADE_S)
            sec["push"] += (sec["dent"] - sec["push"]) * relax
            if age > DENT_HOLD_S + DENT_FADE_S or (sec["push"] < 0.005 and sec["jolt"] < 0.01 and sec["dent"] < 0.005):
                gone.append(key)
        for key in gone:
            del self.sec[key]

    def public(self):
        """The disturbed sections for viewers: [[side (1 left, -1 right), segment, push cm, shake %, from %, to %], ...]
        (from/to: where along the segment the car was in it)."""
        out = []
        for (side, i), sec in self.sec.items():
            p, j = round(sec["push"] * 100), round(sec["jolt"] * 100)
            if p >= 1 or j >= 2:
                out.append([side, i, p, j, round(sec["lo"] * 100), round(sec["hi"] * 100)])
        return out or None


def track_wall(geom):
    return float(geom.get("wall", 22.0))
