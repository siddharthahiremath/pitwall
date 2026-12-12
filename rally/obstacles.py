"""Hazards in the road, as the sim sees them: cars against the stage's static obstacles (stage._obstacles) and the
debris a crash leaves behind (live sim state, `sim.debris`).

Obstacles: rocks, boulders, logs, stumps, hay bales, broken barriers. The car is three discs along its length (as for
trees); a log or barrier is a capsule. An impact gives an impulse and damage scaled by the impact speed and the
kind's hardness (rocks hurt, bales are soft) and a dent for the viewers.

Debris: when a car takes a hit (any jump in its damage above DEBRIS_MIN: car-to-car, tree, rock, obstacle, a hard
landing) a few pieces fly off at the impact point with the car's velocity plus scatter, bounce and come to rest on the
ground. Cars that drive into a piece take a small hit and a jolt and kick it along. Nothing is ever removed during
a stage (thousands of pieces by the end of a long race); all of it is cleared when the stage ends.

It scales because a piece that has come to rest is asleep: it costs nothing per tick until a car hits it (then it wakes,
flies, and sleeps again). DebrisField (sim.debris) keeps every piece in a spatial hash (8 m cells for car hits, 64 m cells
for "what is near this car"), a revision counter (bumped when a piece spawns or moves) and a log of the recent changes, so
the snapshot carries only a delta (see public_delta).
"""
import heapq
import math
import random
import time
from collections import deque

from rally.car import RP

HARD = {"rock": 1.0, "boulder": 1.2, "log": 0.7, "bale": 0.2, "stump": 0.8, "barrier": 0.35}
BOUNCE = {"rock": 0.45, "boulder": 0.35, "log": 0.25, "bale": 0.05, "stump": 0.3, "barrier": 0.2}
ABSORB = {"bale": 0.65, "barrier": 0.8}            # fraction of the closing speed the thing takes out of the car
HIT_V = 2.5                                        # below this closing speed (m/s) a touch costs nothing
DISC_R = 0.95
DISC_X = (1.35, 0.0, -1.35)

DEBRIS_MIN = 0.025                                 # a jump in damage this big drops debris
PIECE_R = {"bumper": 0.45, "panel": 0.35, "mirror": 0.12, "glass": 0.10, "wing": 0.40, "trim": 0.15,
           "wheel": 0.33, "light": 0.20, "shard": 0.12}
GLASS = "#bfe6f2"
TRIM = "#ffffff"                                   # unpainted black plastic: the geometry carries the colour
RAW = "#ffffff"                                    # kinds that keep their own colours (wheel, light cluster, shards)
DEBRIS_HIT_DMG = 0.002                             # per piece; kept below DEBRIS_MIN so debris never makes debris


def new_stats():
    return {"obstacle_hits": 0, "debris_spawned": 0, "debris_hits": 0}


# ------------------------------------------------------------------ static obstacles
def _closest(o, cx, cy):
    """the point of the obstacle nearest (cx, cy): its centre, or the nearest point of a log's / barrier's axis"""
    ln = o["len"]
    if ln <= 0:
        return o["x"], o["y"]
    hl = ln / 2.0
    ux, uy = math.cos(o["yaw"]), math.sin(o["yaw"])
    t = (cx - o["x"]) * ux + (cy - o["y"]) * uy
    t = -hl if t < -hl else (hl if t > hl else t)
    return o["x"] + ux * t, o["y"] + uy * t


def collide_obstacles(sim, car, e=None):
    """one physics step: push the car out of whatever it's touching and take the hit. -> the hardest hit (v, kind) or None"""
    st = sim.stage
    if not st.obstacles:
        return None
    R = car.R
    fx, fy = R[0], R[3]
    fn = math.hypot(fx, fy)
    if fn < 0.3:
        fx, fy = 1.0, 0.0
    else:
        fx, fy = fx / fn, fy / fn
    bottom = car.pz - 0.4
    Iz = RP["inertia"][2]
    m = RP["mass"]
    worst = None
    for bx in DISC_X:
        cx, cy = car.px + fx * bx, car.py + fy * bx
        for o in st.obstacles_near(cx, cy):
            if bottom > o["z"] + o["h"]:
                continue                                        # flying over it
            ox, oy = _closest(o, cx, cy)
            dx, dy = cx - ox, cy - oy
            d2 = dx * dx + dy * dy
            rr = o["r"] + DISC_R
            if d2 >= rr * rr:
                continue
            kind = o["kind"]
            d = math.sqrt(d2) + 1e-6
            nx, ny = dx / d, dy / d
            # astride it (a log between the bumper and the middle of the car): every part of the car is pushed the
            # way its middle is, or the two ends would pin it there for good
            qx, qy = _closest(o, car.px, car.py)
            ex, ey = car.px - qx, car.py - qy
            if nx * ex + ny * ey < 0:
                en = math.hypot(ex, ey)
                nx, ny = (ex / en, ey / en) if en > 0.05 else (-fx, -fy)
            pen = rr - d
            soft = ABSORB.get(kind, 1.0)
            car.px += nx * pen * (0.5 if soft < 1.0 else 1.0)
            car.py += ny * pen * (0.5 if soft < 1.0 else 1.0)
            rx, ry = cx - nx * DISC_R - car.px, cy - ny * DISC_R - car.py
            wz = R[6] * car.w[0] + R[7] * car.w[1] + R[8] * car.w[2]
            cvx, cvy = car.vx - wz * ry, car.vy + wz * rx
            vn = cvx * nx + cvy * ny
            if vn >= 0:
                continue
            rn = rx * ny - ry * nx
            J = -(1.0 + BOUNCE[kind]) * vn * (soft if soft < 1.0 else 1.0) / (1.0 / m + rn * rn / Iz)
            tvx, tvy = cvx - vn * nx, cvy - vn * ny
            tv = math.hypot(tvx, tvy) + 1e-6
            Jt = min(0.4 * J, tv / (1.0 / m) * 0.5)
            jx, jy = J * nx - Jt * tvx / tv, J * ny - Jt * tvy / tv
            car.vx += jx / m
            car.vy += jy / m
            dwz = (rx * jy - ry * jx) / Iz
            car.w[0] += R[6] * dwz
            car.w[1] += R[7] * dwz
            car.w[2] += R[8] * dwz
            if -vn > HIT_V and (worst is None or -vn > worst[0]):
                worst = (-vn, kind, cx - nx * DISC_R, cy - ny * DISC_R)
    if worst is None:
        return None
    v, kind, hx, hy = worst
    dmg = 0.011 * HARD[kind] * (v - HIT_V) ** 1.5
    car.hurt_world(hx, hy, car.pz + 0.05, dmg)
    if HARD[kind] >= 0.6:
        car.add_dent(hx, hy, car.pz + 0.05, dmg)
    else:
        rx, ry, rz = hx - car.px, hy - car.py, 0.0
        car.add_dent_body(max(-2.05, min(2.05, R[0] * rx + R[3] * ry)), max(-0.92, min(0.92, R[1] * rx + R[4] * ry)), 0.0, dmg)
    car.hits += 1
    car.last_hit = kind
    car.last_hit_v = v
    sim.obs_stats["obstacle_hits"] += 1
    if e is not None and v > 8.0:
        sim.log("contact", "%s hit a %s (%.0f km/h)" % (e.name, kind, v * 3.6), cars=[e.id])
    return worst


# ------------------------------------------------------------------ debris
def _pick_kind(rng, bx, by, bz):
    if bx > 1.0:
        w = {"bumper": 5, "panel": 2, "trim": 1, "glass": 1, "light": 2, "shard": 2}
    elif bx < -1.0:
        w = {"bumper": 3, "wing": 4, "panel": 2, "glass": 1, "light": 2, "shard": 2}
    elif by * by > 0.4:
        w = {"mirror": 3, "panel": 4, "trim": 3, "glass": 1, "wheel": 1, "shard": 2}
    elif bz > 0.4:
        w = {"glass": 4, "panel": 2, "mirror": 1, "shard": 2}
    else:
        w = {"panel": 4, "trim": 2, "bumper": 1, "shard": 1}
    ks = list(w)
    return rng.choices(ks, [w[k] for k in ks])[0]


CELL = 8.0                     # m: the hash cars are checked against
BIG = 64.0                     # m: the coarse hash "what's near this car" is read from
WINDOW_S = 4.0                 # a snapshot carries the pieces that changed in the last this-many seconds
NEAR_R = 350.0                 # m: how far round a car a bot sees debris
NEAR_MAX = 200                 # ... and at most this many pieces (the nearest)
DEBRIS_MAX = 600               # pieces lying on the stage at once: past this the marshals sweep up ...
DEBRIS_KEEP = 450              # ... down to this many: the small bits first, then the oldest, never one that is still moving
_ROW_KEYS = ("id", "kind", "x", "y", "z", "r", "yaw", "color", "from")


class DebrisField:
    """every piece of debris on the stage. A piece's id is its index (ids are dense and never reused until clear()).
    Awake pieces (flying, sliding) are stepped each tick; asleep ones are not touched at all. Past max_live pieces the
    oldest are swept up (sweep()): a swept piece keeps its id as a tombstone ("gone": out of the hashes, rest = 2 on
    the wire) so every client hears about it."""

    def __init__(self):
        self.epoch = 0
        self.clear()

    def clear(self):
        self.items = []
        self.cells = {}                 # (cx, cy) at CELL -> [ids]
        self.big = {}                   # (cx, cy) at BIG -> [ids]
        self.awake = set()
        self.rev = 0
        self.recent = {}                # id -> the time of its last change (inside the window)
        self.log = deque()              # (time, id) in time order
        self.dropped = 0                # every change with a rev above this is still in `recent`
        self.near_cache = {}
        self.live = 0                   # pieces still lying there (not swept up)
        self.max_live, self.keep = DEBRIS_MAX, DEBRIS_KEEP
        self.epoch = max(self.epoch + 1, int(time.time() * 10) % 2000000000)

    # ---- list-ish access (tests, small tools)
    def __len__(self):
        return len(self.items)

    def __iter__(self):
        return iter(self.items)

    def __getitem__(self, i):
        return self.items[i]

    def __bool__(self):
        return bool(self.items)

    def append(self, p):
        """add a piece (a dict as spawn_debris builds it; missing fields get defaults)"""
        p.setdefault("vx", 0.0); p.setdefault("vy", 0.0); p.setdefault("vz", 0.0); p.setdefault("w", 0.0)
        p.setdefault("rest", False); p.setdefault("cool_until", 0.0); p.setdefault("idx", None)
        p.setdefault("yaw", 0.0); p.setdefault("color", "#ffffff"); p.setdefault("from", 0)
        p["id"] = len(self.items)
        p["row"] = None
        self.items.append(p)
        p["cell"] = (int(p["x"] // CELL), int(p["y"] // CELL))
        p["bcell"] = (int(p["x"] // BIG), int(p["y"] // BIG))
        self.cells.setdefault(p["cell"], []).append(p["id"])
        self.big.setdefault(p["bcell"], []).append(p["id"])
        if not p["rest"]:
            self.awake.add(p["id"])
        self.live += 1
        self.touch(p, self.now)
        return p

    def sweep(self, now):
        """too many pieces lying about: take the small bits away first (oldest first), then the oldest of the rest, until
        `keep` are left. Pieces still moving stay. -> how many went"""
        if self.live <= self.max_live:
            return 0
        cand = [p for p in self.items if p["rest"] and not p.get("gone")]
        cand.sort(key=lambda p: (p["r"] >= 0.2, p["id"]))
        n = 0
        for p in cand[:self.live - self.keep]:
            self.cells[p["cell"]].remove(p["id"])
            self.big[p["bcell"]].remove(p["id"])
            p["gone"] = True
            self.live -= 1
            self.touch(p, now)
            n += 1
        return n

    now = 0.0

    # ---- revisions
    def touch(self, p, now):
        """the piece spawned or moved: new revision, and it goes in the recent log"""
        self.rev += 1
        p["rev"] = self.rev
        p["row"] = None
        i = p["id"]
        self.recent[i] = now
        self.log.append((now, i))

    def prune(self, now):
        lg, rc, items = self.log, self.recent, self.items
        lim = now - WINDOW_S
        while lg and lg[0][0] < lim:
            t, i = lg.popleft()
            if rc.get(i) == t:
                del rc[i]
                r = items[i]["rev"]
                if r > self.dropped:
                    self.dropped = r

    def move_cell(self, p):
        c = (int(p["x"] // CELL), int(p["y"] // CELL))
        if c != p["cell"]:
            self.cells[p["cell"]].remove(p["id"])
            p["cell"] = c
            self.cells.setdefault(c, []).append(p["id"])
        b = (int(p["x"] // BIG), int(p["y"] // BIG))
        if b != p["bcell"]:
            self.big[p["bcell"]].remove(p["id"])
            p["bcell"] = b
            self.big.setdefault(b, []).append(p["id"])

    # ---- queries
    def around(self, x0, y0, x1, y1):
        """ids of the pieces in the CELL cells covering the box"""
        cs = self.cells
        out = []
        for cx in range(int(x0 // CELL), int(x1 // CELL) + 1):
            for cy in range(int(y0 // CELL), int(y1 // CELL) + 1):
                v = cs.get((cx, cy))
                if v:
                    out += v
        return out

    def near(self, key, x, y, now_n, R=NEAR_R, cap=NEAR_MAX):
        """compact rows [id, kind, x, y, z, r, yaw, color, from] of the (at most cap) pieces nearest (x, y) within R. The choice is
        remembered per `key` (a car) for a few ticks; the rows themselves are always current."""
        n = len(self.items)
        if not n:
            return []
        ent = self.near_cache.get(key)
        if ent is None or now_n - ent[0] >= 10 or (ent[2] != n and now_n - ent[0] >= 2):
            ids = []
            bs = self.big
            r2 = R * R
            for cx in range(int((x - R) // BIG), int((x + R) // BIG) + 1):
                for cy in range(int((y - R) // BIG), int((y + R) // BIG) + 1):
                    v = bs.get((cx, cy))
                    if v:
                        ids += v
            its = self.items
            ids = [i for i in ids if (its[i]["x"] - x) ** 2 + (its[i]["y"] - y) ** 2 <= r2]
            if len(ids) > cap:
                ids = heapq.nsmallest(cap, ids, key=lambda i: (its[i]["x"] - x) ** 2 + (its[i]["y"] - y) ** 2)
            ent = self.near_cache[key] = (now_n, ids, n)
        its = self.items
        return [self.row_near(its[i]) for i in ent[1] if not its[i].get("gone")]

    @staticmethod
    def row_near(p):
        r = p.get("nrow")
        if r is None or p.get("nrow_rev") != p["rev"]:
            r = p["nrow"] = [p["id"], p["kind"], round(p["x"], 1), round(p["y"], 1), round(p["z"], 1), p["r"], round(p["yaw"], 2), p["color"], p["from"]]
            p["nrow_rev"] = p["rev"]
        return r

    # ---- the wire
    @staticmethod
    def row(p):
        """[id, rev, kind, x, y, z, yaw, rest (0 moving, 1 lying still, 2 swept up: gone), color, from, r]"""
        r = p["row"]
        if r is None:
            r = p["row"] = [p["id"], p["rev"], p["kind"], round(p["x"], 1), round(p["y"], 1), round(p["z"], 2), round(p["yaw"], 2),
                            2 if p.get("gone") else 1 if p["rest"] else 0, p["color"].lstrip("#"), p["from"], p["r"]]
        return r

    def delta(self):
        """what the snapshot carries: {"e": stage epoch, "n": pieces in all (swept ones included), "r": newest revision, "w": a client that has
        every revision up to w can catch up from `d` alone, "d": rows of the pieces changed in the last WINDOW_S}"""
        its = self.items
        return {"e": self.epoch, "n": len(its), "r": self.rev, "w": self.dropped,
                "d": [self.row(its[i]) for i in self.recent]}

    def since(self, rev=0):
        """the full wire form for GET /api/debris?since=<rev>: every piece with a revision above rev"""
        its = self.items
        return {"e": self.epoch, "n": len(its), "r": self.rev, "w": self.dropped,
                "d": [self.row(p) for p in its if p["rev"] > rev]}


def spawn_debris(sim, e, delta, bx=0.0, by=0.0, bz=0.0, kind=None):
    """drop a few pieces off car e at the body-frame point (bx, by, bz); delta = the size of the hit (damage). `kind`
    forces the kind of piece (a body panel that fell off)"""
    c = e.car
    rng = sim.drng
    R = c.R
    field = sim.debris
    field.now = sim.clock
    n = max(1, min(5, 1 + int(delta / 0.04)))
    wx = c.px + R[0] * bx + R[1] * by + R[2] * bz
    wy = c.py + R[3] * bx + R[4] * by + R[5] * bz
    wz = c.pz + R[6] * bx + R[7] * by + R[8] * bz
    hint = c.idx if c.idx is not None else None
    for _ in range(n):
        k = kind or _pick_kind(rng, bx, by, bz)
        a = rng.uniform(0, 6.2832)
        sc = rng.uniform(0.5, 3.0) + min(4.0, delta * 25.0)
        out = (bx, by)
        ox = R[0] * out[0] + R[1] * out[1]
        oy = R[3] * out[0] + R[4] * out[1]
        on = math.hypot(ox, oy) or 1.0
        p = {"kind": k, "x": wx + math.cos(a) * 0.3, "y": wy + math.sin(a) * 0.3, "z": max(wz, c.pz - 0.2),
             "r": PIECE_R[k], "yaw": rng.uniform(0, 6.2832),
             "color": GLASS if k == "glass" else (TRIM if k == "trim" else e.color), "from": e.id,
             "vx": c.vx * 0.55 + math.cos(a) * sc + ox / on * 1.5, "vy": c.vy * 0.55 + math.sin(a) * sc + oy / on * 1.5,
             "vz": rng.uniform(1.5, 4.5), "w": rng.uniform(-9, 9), "rest": False, "cool_until": 0.0, "idx": hint}
        field.append(p)
        sim.obs_stats["debris_spawned"] += 1


def _dent_point(c, prev):
    """body-frame point of the dent that grew most since `prev` (a copy of c.dents), or the car's middle"""
    best, pt = 0.0, (0.0, 0.0, 0.0)
    for k, d in enumerate(c.dents):
        old = prev[k][3] if k < len(prev) and prev[k][:3] == d[:3] else 0.0
        if d[3] - old > best:
            best, pt = d[3] - old, (d[0], d[1], d[2])
    return pt


def step_debris(sim, moving, dt):
    """once per control tick: spawn after hits, move what's awake, let cars hit pieces (waking them)"""
    st = sim.stage
    now = sim.clock
    fld = sim.debris
    fld.now = now
    # ---- spawn on any hit
    for e in moving:
        c = e.car
        key = e.id
        pd = sim._dmg_prev.get(key)
        sim._dmg_prev[key] = (c.hit_total, [list(d) for d in c.dents])
        if pd is None:
            continue
        delta = c.hit_total - pd[0]
        if delta >= DEBRIS_MIN and e.status == "running":
            bx, by, bz = _dent_point(c, pd[1])
            spawn_debris(sim, e, delta, bx, by, bz)
    items = fld.items
    # ---- motion: only the awake pieces
    if fld.awake:
        sleep = []
        for i in fld.awake:
            p = items[i]
            for _ in range(2):
                h = dt / 2.0
                p["vz"] -= 9.81 * h
                p["x"] += p["vx"] * h
                p["y"] += p["vy"] * h
                p["z"] += p["vz"] * h
                p["yaw"] += p["w"] * h
                g, _, ix = st.ground_at(p["x"], p["y"], p["idx"])
                p["idx"] = ix
                low = g + p["r"] * 0.25
                if p["z"] <= low:
                    p["z"] = low
                    if p["vz"] < -1.0:
                        p["vz"] = -p["vz"] * 0.3
                        p["vx"] *= 0.8
                        p["vy"] *= 0.8
                        p["w"] *= 0.6
                    else:
                        p["vz"] = 0.0
                    sp = math.hypot(p["vx"], p["vy"])
                    dec = 9.0 * h
                    if sp <= dec:
                        p["vx"] = p["vy"] = 0.0
                        p["w"] = 0.0
                        if p["vz"] == 0.0:
                            p["rest"] = True
                    else:
                        k = (sp - dec) / sp
                        p["vx"] *= k
                        p["vy"] *= k
                        p["w"] *= 0.9
            fld.move_cell(p)
            fld.touch(p, now)
            if p["rest"]:
                sleep.append(i)
        for i in sleep:
            fld.awake.discard(i)
    # ---- cars hit pieces (swept along the car's path since the last tick); only the cells the car passes through
    if items:
        for e in moving:
            c = e.car
            if e.status != "running":
                continue
            sp = math.hypot(c.vx, c.vy)
            if sp < 1.5:
                continue
            fx, fy = c.vx / sp, c.vy / sp
            ax, ay = c.px - c.vx * dt - fx * 1.35, c.py - c.vy * dt - fy * 1.35
            bx_, by_ = c.px + fx * 1.35, c.py + fy * 1.35
            ids = fld.around(min(ax, bx_) - 1.5, min(ay, by_) - 1.5, max(ax, bx_) + 1.5, max(ay, by_) + 1.5)
            if not ids:
                continue
            sx, sy = bx_ - ax, by_ - ay
            sl2 = sx * sx + sy * sy or 1.0
            dd = 0.0
            for i in ids:
                p = items[i]
                if p["cool_until"] > now or abs(p["z"] - c.pz) > 1.0:
                    continue
                t = ((p["x"] - ax) * sx + (p["y"] - ay) * sy) / sl2
                t = 0.0 if t < 0 else (1.0 if t > 1 else t)
                qx, qy = ax + sx * t, ay + sy * t
                dx, dy = p["x"] - qx, p["y"] - qy
                rr = DISC_R + p["r"]
                if dx * dx + dy * dy >= rr * rr:
                    continue
                # a hit: a jolt, a little damage, and the piece is kicked along the road (it wakes up)
                small = p["r"] < 0.2                             # glass, shards, trim, a mirror: crunched under the wheels
                hd = 0.0005 if small else min(0.02, DEBRIS_HIT_DMG + 0.0004 * sp)
                c.hurt_world(p["x"], p["y"], c.pz + 0.05, hd, "debris")
                dd += hd
                jolt = 0.2 if small else 1.0
                c.vx -= fx * min(0.8, 0.02 * sp) * jolt
                c.vy -= fy * min(0.8, 0.02 * sp) * jolt
                c.vz += min(0.6, 0.03 * sp) * jolt
                c.hits += 1
                c.last_hit = "debris"
                c.last_hit_v = sp
                if sp > 10.0:
                    c.add_dent(p["x"], p["y"], c.pz + 0.05, 0.006)
                dn = math.hypot(dx, dy) or 1.0
                kk = 1.1 + 0.15 * p["r"]
                p["vx"] = c.vx * kk + dx / dn * 2.0
                p["vy"] = c.vy * kk + dy / dn * 2.0
                p["vz"] = 1.0 + 0.04 * sp
                p["w"] = sim.drng.uniform(-12, 12)
                p["rest"] = False
                p["cool_until"] = now + 0.4
                fld.awake.add(i)
                fld.touch(p, now)
                sim.obs_stats["debris_hits"] += 1
            if dd and e.id in sim._dmg_prev:                 # what pieces cost is not a new crash: no debris from debris
                pv = sim._dmg_prev[e.id]
                sim._dmg_prev[e.id] = (pv[0] + dd, pv[1])
    if fld.live > fld.max_live:
        sim.obs_stats["debris_swept"] = sim.obs_stats.get("debris_swept", 0) + fld.sweep(now)
    fld.prune(now)


def public_debris(sim):
    """every piece as a dict (tools and tests; the wire forms are DebrisField.delta / since / near)"""
    return [{"id": p["id"], "kind": p["kind"], "x": round(p["x"], 2), "y": round(p["y"], 2), "z": round(p["z"], 2),
             "r": p["r"], "yaw": round(p["yaw"], 2), "color": p["color"], "from": p["from"]} for p in sim.debris if not p.get("gone")]
