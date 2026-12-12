"""Each rally bot's `state`, built inside the bot's own process from the shared world line (as in the Grand Prix).

The world line has every car's full record; this adds what is relative to you: other cars' positions relative to
your car, the road ahead (`ahead`), the next pace notes, and a lazy 36-ray lidar that sees trees, rocks, other cars
and the road edges.
"""
import math

import numpy as np

from botview import LazyRays

LIDAR_RAYS = 36
LIDAR_RANGE = 150.0
RAY_ANGLES = np.array([-math.pi + i * 2 * math.pi / LIDAR_RAYS for i in range(LIDAR_RAYS)])
_RAY_STEP = 2 * math.pi / LIDAR_RAYS
_KINDS = ("edge", "tree", "rock", "car", "obstacle", "debris")
AHEAD_STEP = 10
AHEAD_N = 41                  # 0 .. 400 m


class _Seen(list):
    """the other cars a lidar sees, plus the debris near this car (the view is shared by every car and the lidar is lazy)"""
    debris = None


def _seen(cars, debris):
    s = _Seen(cars)
    s.debris = debris
    return s


class RallyView:
    def __init__(self, track, tyres):
        self.t = track
        self.tyres = tyres or {}
        self.n = track["n"]
        self.ds = track["ds"]
        self.L = track.get("lap_length") or track["n"] * track["ds"]
        cl = np.array(track["centerline"], dtype=float)
        hd = np.array(track["heading"], dtype=float)
        hw = np.array(track["half_width"], dtype=float)
        nrm = np.stack([-np.sin(hd), np.cos(hd)], axis=1)
        self.left = cl + nrm * hw[:, None]
        self.right = cl - nrm * hw[:, None]
        trees = track.get("trees") or []
        self.tree_xy = np.array([[t[0], t[1]] for t in trees], dtype=float).reshape(-1, 2)
        self.tree_r = np.array([t[3] for t in trees], dtype=float)
        self.tree_kind = np.array([2 if t[5] == "rock" else 1 for t in trees], dtype=int)
        self.cell = 40.0
        grid = {}
        for k, (x, y) in enumerate(self.tree_xy.tolist()):
            grid.setdefault((int(x // self.cell), int(y // self.cell)), []).append(k)
        self.grid = {key: np.array(v, dtype=int) for key, v in grid.items()}
        self._tree_cache = {}
        # obstacles as circles for the lidar: a log or barrier is a row of them along its length
        oc = []
        for o in track.get("obstacles") or []:
            k = max(1, int(round(o.get("len", 0.0) / max(0.2, o["r"]))))
            for q in range(k + 1 if o.get("len", 0.0) > 0 else 1):
                t = (q / k - 0.5) * o.get("len", 0.0) if o.get("len", 0.0) > 0 else 0.0
                oc.append((o["x"] + math.cos(o["yaw"]) * t, o["y"] + math.sin(o["yaw"]) * t, o["r"]))
        self.obs_c = np.array(oc, dtype=float).reshape(-1, 3)
        self.debris = []                    # the live debris, set from the world each tick (see build_state)
        self.notes = track.get("pacenotes") or []
        self.note_s = [nt["s"] for nt in self.notes]
        self.jump_lips = [j["s"] for j in track.get("jumps") or []]
        self.crest_tops = [c["s"] for c in track.get("crests") or []]
        self.narrows = [(nw["s0"], nw["s1"]) for nw in track.get("narrows") or []]

    def _trees_in(self, x, y, reach):
        c = self.cell
        r = int(reach // c) + 1
        cx, cy = int(x // c), int(y // c)
        parts = [self.grid[k] for k in ((gx, gy) for gx in range(cx - r, cx + r + 1) for gy in range(cy - r, cy + r + 1)) if k in self.grid]
        return np.concatenate(parts) if parts else np.zeros(0, dtype=int)

    def _trees_lidar(self, x, y):
        """(xy, r, kind) of the trees the lidar can reach from the grid cell (x, y) is in: the same for every car in that
        cell, tick after tick, so it is kept"""
        c = self.cell
        key = (int(x // c), int(y // c))
        got = self._tree_cache.get(key)
        if got is None:
            if len(self._tree_cache) > 400:
                self._tree_cache.clear()
            ks = self._trees_in(x, y, LIDAR_RANGE)
            got = self._tree_cache[key] = (self.tree_xy[ks], self.tree_r[ks], self.tree_kind[ks])
        return got

    def lidar(self, x, y, h, idx, others):
        """36 horizontal rays: the road edges (white lines), tree trunks, rocks and other cars' hitboxes.
        Only the (ray, thing) pairs that can meet are worked out: a far tree is tried against the one ray that points
        nearest to it, an edge segment against the rays inside the angle it covers. The numbers are the same as trying
        every ray against everything."""
        ang = RAY_ANGLES + h
        dx, dy = np.cos(ang), np.sin(ang)
        best = np.full(LIDAR_RAYS, np.inf)
        kind = np.full(LIDAR_RAYS, -1)
        owner = [None] * LIDAR_RAYS
        # road edges: segments of the left and right edge lines within +-160 m
        w = 80
        ia = np.arange(idx - w, idx + w) % self.n                   # the loop: indices wrap
        ib = (ia + 1) % self.n
        A = np.concatenate([self.left[ia], self.right[ia]])
        B = np.concatenate([self.left[ib], self.right[ib]])
        E = B - A
        QA = A - (x, y)
        QB = B - (x, y)
        qx, qy, ex, ey = QA[:, 0], QA[:, 1], E[:, 0], E[:, 1]
        tha = np.arctan2(qy, qx)
        d = (np.arctan2(QB[:, 1], QB[:, 0]) - tha + math.pi) % (2 * math.pi) - math.pi      # the angle the segment covers, the short way
        f0 = (tha + np.minimum(d, 0.0) - (h - math.pi)) / _RAY_STEP
        span = np.abs(d)
        k0 = np.ceil(f0 - 1e-6).astype(np.int64)
        cnt = np.floor(f0 + span / _RAY_STEP + 1e-6).astype(np.int64) - k0 + 1
        wide = span > 3.0                                           # the car is all but on the line: every ray
        if wide.any():
            k0[wide], cnt[wide] = 0, LIDAR_RAYS
        np.minimum(cnt, LIDAR_RAYS, out=cnt)
        tot = int(cnt.sum())
        if tot > 0:
            seg = np.repeat(np.arange(len(cnt)), cnt)
            start = np.cumsum(cnt) - cnt
            ray = (k0[seg] + np.arange(tot) - start[seg]) % LIDAR_RAYS
            sx, sy, rx, ry, pxs, pys = ex[seg], ey[seg], dx[ray], dy[ray], qx[seg], qy[seg]
            den = rx * sy - ry * sx
            den[np.abs(den) < 1e-9] = np.nan
            with np.errstate(invalid="ignore"):
                t = (pxs * sy - pys * sx) / den
                u = (pxs * ry - pys * rx) / den
                ok = (t > 0) & (t <= LIDAR_RANGE) & (u >= 0) & (u <= 1)
            if ok.any():
                np.minimum.at(best, ray[ok], t[ok])
                kind[np.isfinite(best)] = 0
        # other cars: the four sides of each hitbox in range (few: every ray against each)
        cars_a, cars_b, ids = [], [], []
        for o in others:
            if o["status"] not in ("running", "staged") or (o["x"] - x) ** 2 + (o["y"] - y) ** 2 > (LIDAR_RANGE + 5) ** 2:
                continue
            cs = [tuple(p) for p in o["hitbox"]["corners"]]
            cars_a += cs
            cars_b += cs[1:] + cs[:1]
            ids += [o["id"]] * 4
        if cars_a:
            A, B = np.array(cars_a), np.array(cars_b)
            E = B - A
            Q = A - (x, y)
            ex, ey, qx, qy = E[:, 0], E[:, 1], Q[:, 0], Q[:, 1]
            den = dx[:, None] * ey - dy[:, None] * ex
            den[np.abs(den) < 1e-9] = np.nan
            t = (qx * ey - qy * ex) / den
            u = (qx * dy[:, None] - qy * dx[:, None]) / den
            with np.errstate(invalid="ignore"):
                t[~((t > 0) & (t <= LIDAR_RANGE) & (u >= 0) & (u <= 1))] = np.inf
            j = t.argmin(axis=1)
            tb = t[np.arange(LIDAR_RAYS), j]
            better = tb < best
            if better.any():
                best = np.where(better, tb, best)
                kind = np.where(better, 3, kind)
                jl = j.tolist()
                for r in np.nonzero(better)[0].tolist():
                    owner[r] = ids[jl[r]]
        # trees and rocks, obstacles (static) and debris (live): ray / circle
        # (glass, shards, trim and mirrors lie flat and small: no lidar return, a car just drives over them)
        txy, tr, tk = self._trees_lidar(x, y)
        if len(tr):
            self._circles(txy - (x, y), tr, tk, LIDAR_RANGE + 2, h, dx, dy, best, kind, owner)
        if len(self.obs_c):
            self._circles(self.obs_c[:, :2] - (x, y), self.obs_c[:, 2], 4, LIDAR_RANGE + 3, h, dx, dy, best, kind, owner)
        deb = others.debris if getattr(others, "debris", None) is not None else self.debris
        if deb:
            C = np.array([[d["x"], d["y"], d["r"]] for d in deb if d["r"] >= SMALL_PIECE_R], dtype=float).reshape(-1, 3)
            if len(C):
                self._circles(C[:, :2] - (x, y), C[:, 2], 5, LIDAR_RANGE + 3, h, dx, dy, best, kind, owner)
        hit = np.isfinite(best)
        dist = np.where(hit, best, LIDAR_RANGE).tolist()
        kl = kind.tolist()
        return dist, [_KINDS[k] if h else "none" for k, h in zip(kl, hit.tolist())], owner

    @staticmethod
    def _circles(P, rr, kd, reach, h, dx, dy, best, kind, owner):
        """rays against circles (P: centres relative to the car, rr: radii, kd: one kind or one per circle); best, kind
        and owner are updated in place. A circle further away than about 12 radii can only be met by the ray that
        points nearest to it; the few closer ones are tried against every ray."""
        px, py = P[:, 0], P[:, 1]
        d2 = px * px + py * py
        near = d2 < reach * reach
        if not near.all():
            px, py, rr, d2 = px[near], py[near], rr[near], d2[near]
            if not len(px):
                return
            if not isinstance(kd, int):
                kd = kd[near]
        c = d2 - rr ** 2
        close = d2 < (12.0 * rr) ** 2
        hits = []                                                    # (t, ray, kind)
        far = ~close
        if far.any():
            fx, fy, fc = px[far], py[far], c[far]
            ray = np.rint((np.arctan2(fy, fx) - (h - math.pi)) / _RAY_STEP).astype(np.int64) % LIDAR_RAYS
            b = dx[ray] * fx + dy[ray] * fy
            disc = b * b - fc
            ok = np.nonzero(disc >= 0)[0]                             # few: the square roots only for those
            if len(ok):
                bo = b[ok]
                t = bo - np.sqrt(disc[ok])
                m = (t > 0) & (t <= LIDAR_RANGE)
                if m.any():
                    ok = ok[m]
                    kk = [kd] * len(ok) if isinstance(kd, int) else kd[far][ok].tolist()
                    hits += zip(t[m].tolist(), ray[ok].tolist(), kk)
        if close.any():
            cx_, cy_, cc = px[close], py[close], c[close]
            b = dx[:, None] * cx_ + dy[:, None] * cy_
            disc = b * b - cc[None, :]
            with np.errstate(invalid="ignore"):
                t = b - np.sqrt(disc)
                ok = (disc >= 0) & (t > 0) & (t <= LIDAR_RANGE)
            if ok.any():
                rs, js = np.nonzero(ok)
                kk = [kd] * len(rs) if isinstance(kd, int) else kd[close][js].tolist()
                hits += zip(t[rs, js].tolist(), rs.tolist(), kk)
        for t, r, k in hits:
            if t < best[r]:
                best[r] = t
                kind[r] = k
                owner[r] = None

    def ahead(self, s0, tyre):
        """the road every 10 m for the next 400 m (round the loop and past the line)"""
        t = self.t
        n, ds, L = self.n, self.ds, self.L
        grip_t = self.tyres.get(tyre) or {}
        surfs = t["surfaces"]
        lips, crests, narrows = self.jump_lips, self.crest_tops, self.narrows
        out = []
        for q in range(AHEAD_N):
            d = q * AHEAD_STEP
            s = (s0 + d) % L
            f = (s / ds) % n
            i = int(f) % n
            u = f - int(f)
            j = (i + 1) % n
            sf = t["surface"][i]
            lip = bool(lips) and any(0 <= (js - s) % L < AHEAD_STEP for js in lips)
            out.append({
                "d": d, "s": round(s, 1),
                "x": t["centerline"][i][0] + (t["centerline"][j][0] - t["centerline"][i][0]) * u,
                "y": t["centerline"][i][1] + (t["centerline"][j][1] - t["centerline"][i][1]) * u,
                "z": t["z"][i] + (t["z"][j] - t["z"][i]) * u,
                "heading": t["heading"][i], "curvature": t["curvature"][i],
                "half_width": t["half_width"][i], "width": 2 * t["half_width"][i],
                "surface": sf, "grip": surfs[sf]["mu"] * grip_t.get(sf, 1.0),
                "grade": t["grade"][i], "bank": t["bank"][i],
                "jump": lip, "crest": bool(crests) and any(abs((cs - s + L / 2) % L - L / 2) < AHEAD_STEP / 2 for cs in crests),
                "narrow": bool(narrows) and any(a <= s <= b for a, b in narrows),
                "tree_gap_left": t["tree_gap_left"][i], "tree_gap_right": t["tree_gap_right"][i],
                "line": s0 % L + d >= L,                            # past the start / finish line
            })
        return out

    def next_notes(self, s0, k=10):
        """the next k calls from s0, round the loop (dist < 0: you're in it now)"""
        L = self.L
        s0 = s0 % L
        out = []
        for nt in self.notes:
            d = nt["s"] - s0
            e = nt.get("s_end", nt["s"]) - s0
            if e < 0 and d < 0:                       # behind us this lap: comes up again next lap
                d += L
            o = dict(nt)
            o["dist"] = round(d, 1)
            out.append(o)
        out.sort(key=lambda o: o["dist"])
        return out[:k]


SMALL_PIECE_R = 0.2           # m: debris smaller than this (glass, shards, trim, mirrors) is not seen by the lidar
DEBRIS_R = 350.0              # m: debris further than this from your car is not in state["debris"]
DEBRIS_MAX = 200              # ... and at most the nearest this many


def debris_for(world, my_id, x, y):
    """the debris this car is told about, as dicts {id, kind, x, y, z, r, yaw, color, from}. world["debris"] is either {car id: rows} (what
    the server sends: rows [id, kind, x, y, z, r, yaw, color, from], already the nearest within DEBRIS_R) or a plain list of piece dicts
    (tests, tools), which is filtered here"""
    d = world.get("debris")
    if not d:
        return []
    if isinstance(d, dict):
        rows = d.get(str(my_id))
        if rows is None:
            rows = d.get(my_id)
        return [{"id": r[0], "kind": r[1], "x": r[2], "y": r[3], "z": r[4], "r": r[5], "yaw": r[6], "color": r[7], "from": r[8]} for r in rows or ()]
    r2 = DEBRIS_R * DEBRIS_R
    out = [p for p in d if (p["x"] - x) ** 2 + (p["y"] - y) ** 2 <= r2]
    if len(out) > DEBRIS_MAX:
        out.sort(key=lambda p: (p["x"] - x) ** 2 + (p["y"] - y) ** 2)
        del out[DEBRIS_MAX:]
    return out


def build_state(view, world, my_id):
    me = None
    others = []
    for c in world["cars"]:
        if c["id"] == my_id:
            me = dict(c)
        else:
            others.append(dict(c))
    if me is None:
        return None
    idx = me.pop("_idx", 0)
    x, y, h = me["x"], me["y"], me["heading"]
    view.debris = debris_for(world, my_id, x, y)
    fx, fy = math.cos(h), math.sin(h)
    for o in others:
        o.pop("_idx", None)
        for k in ("wheels", "_priv"):
            o.pop(k, None)
        dx, dy = o["x"] - x, o["y"] - y
        o["rel_x"] = dx * fx + dy * fy
        o["rel_y"] = -dx * fy + dy * fx
        o["distance"] = math.hypot(dx, dy)
        L = view.L
        o["track_gap"] = (o["s"] - me["s"] + L / 2) % L - L / 2      # metres ahead (+) / behind (-) on the loop
        o["race_gap_m"] = o.get("dist", 0.0) - me.get("dist", 0.0)    # race distance (laps count)
        o["teammate"] = o["owner"] == me["owner"]
    seen = [{"status": o["status"], "x": o["x"], "y": o["y"], "id": o["id"], "hitbox": {"corners": o["hitbox"]["corners"]}}
            for o in others]
    return {
        "type": "tick", "tick": world["tick"], "t": world["t"], "dt": world["dt"], "api": 2,
        "me": me, "cars": others, "debris": view.debris,
        "lidar": LazyRays((view, x, y, h, idx, _seen(seen, view.debris))),
        "ahead": view.ahead(me["s"], me.get("tyre", "gravel")),
        "pacenotes": view.next_notes(me["s"]),
    }


def build_state_v2(view, world, my_id, mem, team):
    st = build_state(view, world, my_id)
    if st is None:
        return None
    x2 = world.get("x2") or {}
    st["session"] = x2.get("session", {})
    st["stage"] = x2.get("stage", {})
    st["rules"] = x2.get("rules", {})
    st["pit_lane"] = []
    st["weather"] = x2.get("weather") or {"kind": "clear", "rain": 0.0, "fog": 0.0, "snow": 0.0, "wind": [0.0, 0.0], "wetness": 0.0, "snow_depth": 0.0, "puddles": 0.0, "ice": 0.0,
                                          "visibility": 3000.0, "temp": 12.0, "grip": {}, "forecast": []}
    st["mem"] = mem
    st["team"] = team
    return st


# ---------------------------------------------------------------- two-script teams: the technician's and the driver's states
SIGHT_STEP = 5.0                    # m between the road points the driver sees
SIGHT_MAX = 80.0                    # m: how far a driver sees in clear weather (weather["visibility"] can shorten it)
EYE_HEIGHT = 1.2                    # m above the car's floor: crests hide the road behind them
SIGHT_OCCLUSION = True
DUST_MIN_SIGHT = 12.0               # m: how far a driver sees in the thickest dust
GLASS_CRACK = 0.2                   # components["glass"] from which the windscreen is cracked enough to get in the way
GLASS_SIGHT = 0.65                  # a fully smashed (still fitted) windscreen cuts the sight range by this share
GLASS_MIN_SIGHT = 15.0              # m: what a driver still makes out through the worst of it
DRIVER_ME = ("id name owner car_number color speed v_long v_lat vz yaw_rate pitch roll airborne air_time last_air_time wheels gear "
             "gear_mode rpm redline max_steer steer_angle throttle brake steer handbrake damage components totalled tyre tyre_wear surface grip_now "
             "tyre_grip_factor laps laps_total lap_time last_lap best_lap lap_times position status start_in stage_time "
             "lateral_offset half_width course_error sliding slip_angle_deg accel_long accel_lat collisions recoveries "
             "in_dust last_hit last_hit_speed stuck_time repair_in landing_g upside_down in_pit setup mass").split()


def sight_range(world):
    w = (world.get("x2") or {}).get("weather")
    vis = w.get("visibility") if isinstance(w, dict) else None
    if isinstance(vis, (int, float)) and not isinstance(vis, bool) and vis == vis:
        return max(10.0, min(SIGHT_MAX, float(vis)))
    return SIGHT_MAX


def glass_sight(car, rng):
    """a cracked or shattered windscreen hides the road further ahead: the sight range shrinks with components["glass"]"""
    comp = car.get("components")
    g = comp.get("glass") if isinstance(comp, dict) else None
    if not isinstance(g, (int, float)) or isinstance(g, bool) or not g == g or g <= GLASS_CRACK:
        return rng
    k = min(1.0, (float(g) - GLASS_CRACK) / (0.9 - GLASS_CRACK))
    return min(rng, max(GLASS_MIN_SIGHT, rng * (1.0 - GLASS_SIGHT * k)))


def sight(view, me, rng):
    """what a driver sees of the road ahead: points every 5 m (car frame: x forward, y left) out to `rng`, nearest first,
    stopping where a crest hides the rest. -> (points, blocked)"""
    t = view.t
    n, ds, L = view.n, view.ds, view.L
    cl, zs, hws, hds, surf = t["centerline"], t["z"], t["half_width"], t["heading"], t["surface"]
    mus = t["surfaces"]
    grip_t = view.tyres.get(me.get("tyre", "gravel")) or {}
    h = me["heading"]
    fx, fy = math.cos(h), math.sin(h)
    x0, y0, eye = me["x"], me["y"], me["z"] + EYE_HEIGHT
    s0 = me["s"]
    pts = []
    top = -1e9
    blocked = False
    d = 0.0
    while d <= rng + 1e-6:
        f = ((s0 + d) % L) / ds
        i = int(f) % n
        u = f - int(f)
        j = (i + 1) % n
        px = cl[i][0] + (cl[j][0] - cl[i][0]) * u
        py = cl[i][1] + (cl[j][1] - cl[i][1]) * u
        z = zs[i] + (zs[j] - zs[i]) * u
        dx, dy = px - x0, py - y0
        X, Y = dx * fx + dy * fy, -dx * fy + dy * fx
        if SIGHT_OCCLUSION and d > 0:
            sl = (z - eye) / max(d, 1.0)
            if sl < top - 0.004 and d > 8.0:
                blocked = True
                break
            top = max(top, sl)
        sf = surf[i]
        pts.append({"d": round(d, 1), "x": round(X, 2), "y": round(Y, 2), "dz": round(z - me["z"], 2),
                    "hd": round((hds[i] - h + math.pi) % (2 * math.pi) - math.pi, 4), "hw": hws[i], "surface": sf,
                    "grip": round(mus[sf]["mu"] * grip_t.get(sf, 1.0), 3)})
        d += SIGHT_STEP
    return pts, blocked


def build_driver_state(view, world, my_id, odo, calls, mat_lidar=False):
    """the driver's state: its own car, the road it can see, the cars it can see, the radio. No map, no pace notes, no
    progress round the loop. Built by the server (the driver's process never receives the track)."""
    mine = next((c for c in world["cars"] if c["id"] == my_id), None)
    if mine is None:
        return None
    x2 = world.get("x2") or {}
    view.debris = debris_for(world, my_id, mine["x"], mine["y"])
    rng = sight_range(world)
    dust = float(mine.get("in_dust") or 0.0)
    if dust > 0.02:                                   # driving through another car's dust: blind
        rng = max(DUST_MIN_SIGHT, rng * (1.0 - dust) ** 1.5)
    rng = glass_sight(mine, rng)
    h = mine["heading"]
    x, y = mine["x"], mine["y"]
    fx, fy = math.cos(h), math.sin(h)
    me = {k: mine[k] for k in DRIVER_ME if k in mine}
    me["odometer"] = round(odo, 2)
    pts, blocked = sight(view, mine, rng)
    others, seen = [], []
    for o in world["cars"]:
        if o["id"] == my_id:
            continue
        dx, dy = o["x"] - x, o["y"] - y
        seen.append({"status": o["status"], "x": o["x"], "y": o["y"], "id": o["id"], "hitbox": {"corners": o["hitbox"]["corners"]}})
        dist = math.hypot(dx, dy)
        if dist > rng or o["status"] not in ("running", "staged"):
            continue
        dvx, dvy = o["vx"] - mine["vx"], o["vy"] - mine["vy"]
        others.append({"id": o["id"], "rel_x": dx * fx + dy * fy, "rel_y": -dx * fy + dy * fx, "distance": dist,
                       "rel_vx": dvx * fx + dvy * fy, "rel_vy": -dvx * fy + dvy * fx, "speed": o["speed"],
                       "rel_heading": (o["heading"] - h + math.pi) % (2 * math.pi) - math.pi, "status": o["status"],
                       "width": o["hitbox"]["width"], "length": o["hitbox"]["length"]})
    lid = LazyRays((view, x, y, h, mine.get("_idx", 0), _seen(seen, view.debris)))
    if mat_lidar or dust > 0.02:
        lid = list(lid)
        if dust > 0.02:                               # the lidar can't see through it either
            lim = max(DUST_MIN_SIGHT, LIDAR_RANGE * (1.0 - dust) ** 1.5)
            lid = [dict(r, dist=LIDAR_RANGE, hit="none", car_id=None) if r["dist"] > lim else r for r in lid]
    sess = x2.get("session") or {}
    w = x2.get("weather")
    if isinstance(w, dict):
        w = {k: v for k, v in w.items() if k in ("kind", "rain", "fog", "snow", "wind", "wetness", "snow_depth", "puddles", "ice", "visibility", "temp", "grip")}
    else:
        w = {"kind": "clear", "rain": 0.0, "fog": 0.0, "snow": 0.0, "wind": [0.0, 0.0], "wetness": 0.0, "snow_depth": 0.0, "puddles": 0.0, "ice": 0.0, "visibility": SIGHT_MAX}
    return {"type": "tick", "tick": world["tick"], "t": world["t"], "dt": world["dt"], "api": 3, "role": "driver",
            "me": me, "lidar": lid, "sight": pts, "sight_range": rng, "sight_blocked": blocked, "cars": others, "weather": w,
            "calls": calls,
            "session": {k: sess.get(k) for k in ("type", "series", "time_left", "t", "flag", "lights", "lap", "laps_total", "stage_no")},
            "rules": x2.get("rules", {})}


def build_tech_state(view, world, my_id, mem, team, radio, odo):
    """the technician's state: the full v2 state (it has the map) plus the odometer and its radio, but nothing to drive with"""
    st = build_state_v2(view, world, my_id, mem, team)
    if st is None:
        return None
    st["role"] = "technician"
    st["api"] = 3
    st["me"]["odometer"] = round(odo, 2)
    st["radio"] = radio or {}
    return st
