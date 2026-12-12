"""PITWALL Rally: a starter DRIVER. Your team is two scripts. This one has the wheel but no map: it sees what is out of
the windscreen (state["sight"]: the road every 5 m out to ~80 m, less in fog or dust, hidden behind crests), the cars it
can see, the lidar and its own dashboard. Everything beyond that comes over the radio from the technician
(examples/rally_technician.py): state["calls"] are the calls heard in the last 15 s ("corner left, severity 3, in 120 m").
Each call carries "at": the odometer reading it refers to, so the distance to it now is call["at"] - me["odometer"].

drive(state) is called 20 times a second per car and returns throttle -1..1, brake 0..1, steer -1..1 (+ = left),
handbrake 0..1, gear "auto" | 1..6, recover True; or {"target_speed": m/s, "line": metres left of centre} and the built-in
driver fills in the pedals and wheel. It may also return "say": "text" (a short message to the technician, e.g. "lost
brakes"). Tyres and setup are the technician's job. init(params) is optional and gets no track.

Where the road is: state["sight"] is a list of {d, x, y, dz, hd, hw, surface, grip} (x forward, y left, hd = the road's
heading relative to the car). Where you are on it: me["lateral_offset"], me["half_width"], me["course_error"].
"""
import math

AGGRESSION = 0.80        # how close to the limit the speed planner drives (higher = faster, and more trees)
GRIP_USE = 0.80          # the share of the surface's grip a car really gets mid-corner
DRIFT = 0.60             # how happily it goes sideways on loose ground: 0 = tidy grip driving, 1 = flick it into every corner
G = 9.81
MAX_LAT = 0.85           # the most sideways grip (in g) it plans corners with: past that the car tips over
R1, R6 = 8.0, 180.0      # corner radius at severity 1 and 6 (the technician uses the same table)
PACE = {1: 14.0, 2: 17.0, 3: 20.0, 4: 23.0, 5: 26.0, 6: 30.0}   # what a call's "pace" means, as a speed
MU = {"tarmac": 1.65, "gravel": 1.41, "dirt": 1.44, "snow": 0.75, "mud": 0.84, "verge": 0.68, "snowbank": 0.57}
T = {"line": 0.0}


def wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


def init(params):
    T.clear()
    T.update(line=0.0, params=params)


# ------------------------------------------------------------------ what the road does, from what I can see
def curvatures(pts):
    n = len(pts)
    ks = []
    for i in range(n):
        a, b = pts[max(0, i - 1)], pts[min(n - 1, i + 1)]
        dd = b["d"] - a["d"]
        ks.append(wrap(b["hd"] - a["hd"]) / dd if dd > 0 else 0.0)
    # a little smoothing
    return [sum(ks[max(0, i - 1):i + 2]) / len(ks[max(0, i - 1):i + 2]) for i in range(n)]


def sight_speed(me, pts, ks, mu_f):
    best = 70.0
    v = me["speed"]
    for p, k in zip(pts, ks):
        mu = min(MAX_LAT, p["grip"] * mu_f * GRIP_USE * AGGRESSION)
        if p["surface"] != "tarmac":
            mu *= 1.0 + 0.05 * DRIFT
        vc = math.sqrt(mu * G / abs(k)) if abs(k) > 1e-4 else 70.0
        d = max(0.0, p["d"] - v * 0.25)
        vb = math.sqrt(vc * vc + 2 * mu * G * 0.8 * d)
        best = min(best, vb)
    return best


# ------------------------------------------------------------------ what the technician said
def heard(state):
    """the calls, newest version of each feature, as (distance now to its start, call)"""
    odo = state["me"]["odometer"]
    seen = {}
    for c in state.get("calls", []):
        key = (c["type"], c.get("dir"), c.get("side") if c["type"] in ("keep", "drop", "obstacle", "debris") else None)
        near = 10 if c["type"] in ("obstacle", "debris", "keep") else 30           # the same thing, called again?
        old = seen.setdefault(key, [])
        for k, o in enumerate(old):
            if abs(o["at"] - c["at"]) < near:
                if c["id"] > o["id"]:
                    old[k] = c
                break
        else:
            old.append(c)
    out = []
    for lst in seen.values():
        for c in lst:
            out.append((c["at"] - odo, c))
    out.sort(key=lambda a: a[0])
    return out


def mu_at(me, state, dd, surf_calls, mu_f):
    """my guess at the grip dd metres ahead: what I can see, or what the technician said the surface would be"""
    pts = state["sight"]
    base = me["grip_now"] / max(0.2, MU.get(me["surface"], 1.4)) if me["surface"] in MU else 1.0
    if pts and dd < pts[-1]["d"]:
        p = min(pts, key=lambda q: abs(q["d"] - dd))
        return p["grip"] * mu_f
    surf = None
    for a, c in surf_calls:
        if a <= dd:
            surf = c["to"]
    if surf is None and pts:
        return pts[-1]["grip"] * mu_f
    if surf is None:
        return me["grip_now"]
    return MU.get(surf, 1.0) * base


def plan(me, state, mu_f):
    """-> (target speed, wanted line or None, no_drift)"""
    v = me["speed"]
    pts = state["sight"]
    ks = curvatures(pts) if pts else []
    vt = sight_speed(me, pts, ks, mu_f) if pts else 25.0
    if state.get("sight_blocked"):
        vt = min(vt, 32.0)                                      # a crest hides the road: only what I was told
    cl = heard(state)
    surf_calls = [(a, c) for a, c in cl if c["type"] == "surface"]
    want = None
    wsrc = None
    prev_ob = None
    force = None
    careful = False
    hw = me["half_width"]
    k_react = v * 0.25
    for dd, c in cl:
        ty = c["type"]
        ln = c.get("length") or 0.0
        cap, a0, a1 = None, dd, dd
        if ty in ("corner", "hairpin", "uturn"):
            sev = c.get("severity", 1.0) if ty == "corner" else 1.0
            R = R1 * (R6 / R1) ** ((sev - 1.0) / 5.0)
            mu = min(MAX_LAT, mu_at(me, state, dd + 0.4 * (ln or 40), surf_calls, mu_f) * GRIP_USE * AGGRESSION)
            if "tightens" in c.get("mods", []):
                R *= 0.92
            cap = math.sqrt(mu * G * R)
            if (me["surface"] != "tarmac"):
                cap *= 1.0 + 0.05 * DRIFT
            a0, a1 = dd + 0.15 * (ln or 40), dd + (ln or 40)
            beyond = (state["sight"][-1]["d"] if state["sight"] else 0.0) - 2.0
            if not state.get("sight_blocked") and a0 < beyond:
                a0 = beyond if a1 > beyond else a1 + 1
            if "dont_cut" in c.get("mods", []) or "caution" in c.get("mods", []):
                careful = True
        elif ty == "jump":
            cap = PACE[c.get("pace", 4)]
            a0, a1 = dd - 4, dd + 28
            if dd - 20 < 0 < dd + 28:
                force = 0.0                                      # square up to the ramp: straight on, mid-road
        elif ty in ("crest", "bumps", "narrows"):
            cap = PACE[c["pace"]] if "pace" in c else None
            a0, a1 = dd - 4, dd + (ln or 14) + 4
            if ty == "narrows" and a0 < 30 and a1 > 0 and want is None:
                want = 0.0
        elif ty == "caution":
            if -5 < dd < 80:
                vt *= max(0.55, 1.0 - 0.1 * c.get("level", 1)) if dd < 30 else 1.0
        elif ty == "drop":
            if dd < 80 and dd + (ln or 40) > -5:
                careful = True
                side = c.get("side", "both")
                if want is None:
                    want = 0.4 * hw if side == "right" else -0.4 * hw if side == "left" else 0.0
                    wsrc = "drop"
                if dd < 40:
                    vt *= 0.93
        elif ty in ("obstacle", "debris"):
            side = c.get("side", "centre")
            lat = me["lateral_offset"]
            if 0 < dd < 160 and side in ("left", "right", "both"):
                tgt = -0.55 * hw if side == "left" else 0.55 * hw if side == "right" else 0.0
                start, frm = prev_ob if prev_ob else (0.0, lat)
                avail = max(4.0, dd - start - 4.0)
                delta = abs(tgt - frm)
                if delta > 1.5:                                  # a swing from one side to the other needs room: 3.4 m/s across
                    cap, a0, a1 = max(11.0, min(30.0, 3.4 * avail / delta)), start, dd + 8
                prev_ob = (dd, tgt)
            if -6 - ln < dd < 75:
                if side in ("left", "right", "both") and (want is None or wsrc in ("drop", "keep")):
                    want = -0.55 * hw if side == "left" else 0.55 * hw if side == "right" else 0.0
                    wsrc = "obstacle"
                if side in ("left", "right", "both"):
                    T["obs_call"] = 3                            # the technician has me clear of it: make the move quickly
                if dd > -4 and (want is None or abs(lat - want) > 0.7) and cap is None:
                    cap, a0, a1 = 19.0, dd - 4, dd + ln + 8     # not clear of it yet: be slow when I get there
        elif ty == "keep":
            if dd < 28 and dd + (ln or 60) > 0:
                if want is None:
                    want = {"left": 0.5 * hw, "right": -0.5 * hw}.get(c["side"], 0.0)
                    wsrc = "keep"
        if cap is not None and a1 > -5:
            if a0 <= 0:
                vb = cap                                         # inside it now
            else:
                vb = math.sqrt(cap * cap + 2 * max(0.4, mu_at(me, state, a0, surf_calls, mu_f)) * GRIP_USE * AGGRESSION * G * 0.8 * max(0.0, a0 - k_react))
            vt = min(vt, vb)
    return vt, want, careful, force


def traffic(me, state, vt, want, calm):
    """cars just ahead: go round on the side with room, or sit a safe distance behind. A car that is parked or crawling
    (broken, stuck, waiting for the tow) is not a rival to queue behind: go round it slowly, two wheels on the verge
    if that is what it takes. And nobody takes a jump on another car's bumper: it would land on it."""
    hw = me["half_width"]
    v = me["speed"]
    line = T["line"]
    dust = me.get("in_dust", 0.0)
    jump = min((d for d, c in heard(state) if c["type"] == "jump" and -5 < d < 110), default=None)
    pts = state["sight"]
    far = next((q for q in pts if q["d"] >= 30.0), pts[-1] if pts else None)
    down = max(0.0, -(far["dz"] - pts[0]["dz"]) / max(5.0, far["d"] - pts[0]["d"])) if far else 0.0      # how steeply the road falls away
    decel = max(1.0, 3.5 - 9.81 * down)                          # m/s2 I can count on: downhill on gravel that is not much
    for o in state["cars"]:
        g = o["rel_x"]
        if not 0 < g < 50:
            continue
        dl = o["rel_y"]
        if abs(dl) > 6:
            continue
        rv = o["rel_vx"]
        ospeed = max(0.0, v + rv)
        if jump is not None and g < 34 and ospeed > 4.0:        # a gap before the ramp: about a second and a half
            vt = min(vt, ospeed - 2.0 if g < 26 else ospeed)
        if rv > 1 and g > 8:
            continue
        safe = ospeed + min(max(0.0, g - 7.0) * 0.45, math.sqrt(2.0 * decel * max(0.0, g - 7.0)))
        olat = me["lateral_offset"] + dl
        if ospeed < 4.0 and o.get("speed", ospeed) < 4.0:       # parked or crawling: an obstacle
            edge = hw - 0.2
            room_l, room_r = edge - (olat + 2.5), edge + (olat - 2.5)
            if max(room_l, room_r) >= 0.0:
                if dl < -0.8 and room_l >= 0.0:                  # already going by on its left
                    side = 1
                elif dl > 0.8 and room_r >= 0.0:
                    side = -1
                else:
                    side = 1 if room_l >= room_r else -1
                want = olat + side * 2.5
                T["pass_slow"] = 12
                clear = abs(dl) > 2.1
                if g < 24:
                    vt = min(vt, 11.0 if clear else max(3.0, 1.2 * (g - 5.5)))
                if not clear and g < 5.5:
                    vt = min(vt, 0.0)                            # too close to steer round it: stop (the unstick below backs up)
                continue
        room_l = hw - olat - 1.0
        room_r = hw + olat - 1.0
        if calm and max(room_l, room_r) > 1.9:
            side = 1 if room_l > room_r else -1
            want = max(-(hw - 1.0), min(hw - 1.0, olat + side * 2.3))
            if abs(dl) < 2.1:
                vt = min(vt, safe + 2.0)
        else:
            vt = min(vt, safe)
        if abs(dl) < 2.0 and g < 6 + v * 0.3:
            vt = min(vt, ospeed - 1.5)
        if dust > 0.3 and g < 45:                                # riding its dust: drop back (and slide out of its line)
            vt = min(vt, ospeed - 1.0 - 4.0 * dust)
    return want, vt


def avoid(me, state, vt, want):
    """the lidar: obstacles, debris, rocks in my way: go round on the side with more room, slow down if there isn't any"""
    lid = state["lidar"]
    v = me["speed"]
    hw = me["half_width"]
    mylat = me["lateral_offset"]
    best = None
    pts = state["sight"]
    hits = []
    for r in lid:
        a = r["angle"]
        if r["hit"] not in ("obstacle", "debris", "rock") or abs(a) > 0.7 or r["dist"] > 45:
            continue
        ly = r["dist"] * math.sin(a)
        fwd = r["dist"] * math.cos(a)
        if fwd < 2.5:
            continue
        if pts:
            p = min(pts, key=lambda q: abs(q["x"] - fwd))
            hl = ly - p["y"]                                      # where it is across the road, from the middle (left +)
        else:
            hl = ly + mylat
        if abs(hl) > hw - 0.2:
            continue
        hits.append((fwd, hl))
        off_line = hl - mylat                                     # ... and from where I am heading
        if abs(off_line) > 1.7:
            continue
        if best is None or fwd < best[0]:
            best = (fwd, off_line)
    if best is None:
        return want, vt
    fwd, lat = best
    hlat = mylat + lat                                   # where it is across the road
    if want is not None and T.get("obs_call", 0) > 0 and abs(hlat - want) > 1.3:
        if fwd < 16:
            vt = min(vt, 16.0)
        return want, vt                                   # the technician already put me clear of it: no second opinion
    # a fallen tree or a row of rocks is as wide as everything the lidar sees of it: go round the whole of it
    lo = hi = hlat
    for f2, h2 in sorted(hits):
        if f2 < fwd + 9.0 and lo - 1.9 < h2 < hi + 1.9:
            lo, hi = min(lo, h2), max(hi, h2)
    room_l = hw - hi - 1.3
    room_r = hw + lo - 1.3
    d = 1.0 if room_l >= room_r else -1.0
    goal = max(-(hw - 1.0), min(hw - 1.0, (hi + 3.0) if d > 0 else (lo - 3.0)))
    want = goal
    clear = goal - hi if d > 0 else lo - goal                      # from the middle of my car to the nearest of it
    if fwd < 16:
        vt = min(vt, 16.0 if clear > 1.5 else 11.0 if clear > 1.1 else 6.0)     # little room: a rock or a log is not worth a wreck
    return want, vt


def blocked(lid, rays, d):
    return any(lid[r]["hit"] in ("tree", "rock") and lid[r]["dist"] < d for r in rays)


def drive(state):
    me = state["me"]
    if me["status"] != "running":
        return {"throttle": 0.0, "brake": 1.0}
    v = me["speed"]
    pts = state["sight"]
    P = state["params"]
    L = P["wheelbase"]
    lid = state["lidar"]
    dust = me.get("in_dust", 0.0)
    mu_f = 1.0
    if pts and me["surface"] in MU:
        mu_f = max(0.3, me["grip_now"] / max(0.05, pts[0]["grip"])) if pts[0]["grip"] > 0.05 else 1.0
        mu_f = min(mu_f, 1.5)
    vt, want, careful, force = plan(me, state, mu_f)
    # a hurt car still drives: slow down for hurt steering, suspension and wheels, and stop sliding it around
    C = me.get("components") or {}
    sth = C.get("steering", 0.0)
    susp = max(C.get(k, 0.0) for k in ("susp_fl", "susp_fr", "susp_rl", "susp_rr"))
    whl = max(C.get(k, 0.0) for k in ("wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"))
    hurt = 0.6 * sth + 0.35 * susp + 0.4 * whl + 0.25 * C.get("brakes", 0.0) + 0.3 * C.get("wing", 0.0)
    if hurt > 0.0:
        vt *= max(0.35, 1.0 - 0.7 * hurt)
        careful = careful or hurt > 0.2
    if want is None and sth < 0.5 and max(susp, whl) < 0.9 and (hurt > 0.45 or max(C.get("engine", 0.0), C.get("transmission", 0.0)) > 0.6):
        want = -0.4 * me["half_width"]                          # limping (but still steering straight): keep right, let the others by
    calm = not careful and all(not (c["type"] in ("jump", "crest", "bumps", "drop") and -10 < d < 60) for d, c in heard(state))
    if force is not None:
        want, calm = force, False
    want, vt = traffic(me, state, vt, want, calm)
    want0 = want
    if force is None:
        want, vt = avoid(me, state, vt, want)
    if force is not None:
        T["dodge"] = None
    elif want is not want0:                                    # dodging: hold the move for a moment, and make it quickly
        T["dodge"] = (want, 20)
    elif T.get("dodge") and T["dodge"][1] > 0:
        T["dodge"] = (T["dodge"][0], T["dodge"][1] - 1)
        want = T["dodge"][0]
    dodging = T.get("dodge") is not None and T["dodge"][1] > 0 and want == T["dodge"][0]
    if dust > 0.3:
        vt = min(vt, max(12.0, vt * (1.0 - 0.3 * dust)))      # blinded: back off a little and lean on the calls
    if want is None:
        want = 0.0
    T["obs_call"] = T.get("obs_call", 0) - 1
    T["pass_slow"] = T.get("pass_slow", 0) - 1
    rate = 0.16 if (dodging or T["obs_call"] > 0 or T["pass_slow"] > 0) else 0.06   # m per tick across the road: 3.2 m/s to dodge, 1.2 m/s otherwise
    T["line"] += max(-rate, min(rate, want - T["line"]))

    # ---- steering: pure pursuit on the sight points; countersteer when the car slides more than the corner explains
    a_cg = P["cg_to_front"]
    ks = curvatures(pts) if pts else []
    beta = math.atan2(me["v_lat"], max(me["v_long"], 0.1)) if me["v_long"] > 0.1 else 0.0       # + = sliding left
    look = max(9.0, 0.75 * v)
    if len(pts) >= 2:
        k = next((i for i, p in enumerate(pts) if p["d"] >= look), len(pts) - 1)
        p = pts[k]
        if p["d"] < look:                                    # the road ends in sight (a crest): carry on along its last heading
            ex = look - p["d"]
            px, py = p["x"] + ex * math.cos(p["hd"]), p["y"] + ex * math.sin(p["hd"])
            ph = p["hd"]
        else:
            px, py, ph = p["x"], p["y"], p["hd"]
        tx, ty = px - math.sin(ph) * T["line"], py + math.cos(ph) * T["line"]
    else:
        tx, ty = look, 0.0
    aim = math.atan2(ty, tx)
    err = wrap(aim - beta)
    dist = math.hypot(tx, ty)
    kappa = 2 * math.sin(err) / max(dist, 1.0)
    sname = me["surface"] if me["surface"] in MU else (pts[0]["surface"] if pts else "gravel")
    # tyre curve constants by surface (as the physics has them)
    CB = {"tarmac": (13.0, 1.45), "gravel": (11.0, 1.32), "dirt": (11.0, 1.38), "snow": (10.0, 1.22), "mud": (9.0, 1.20),
          "verge": (7.0, 1.18), "snowbank": (7.0, 1.20)}
    Bc, Cc = CB.get(sname, (11.0, 1.32))
    mu = me["grip_now"] if me["grip_now"] > 0.1 else 1.0
    need = max(-0.97, min(0.97, v * v * kappa / (mu * GRIP_USE * G)))
    slip = math.tan(math.asin(need) / Cc) / Bc
    if v > 4:
        delta = beta + a_cg * me["yaw_rate"] / v + slip + 0.2 * (v * kappa - me["yaw_rate"])
    else:
        delta = math.atan(L * kappa)
    steer = delta / (me["max_steer"] * (1.0 - 0.6 * sth))                # hurt steering has less range: ask for it in its terms

    # ---- pedals
    thr = max(0.0, min(1.0, 0.3 + 0.6 * (vt - v)))
    brk = max(0.0, min(1.0, (v - vt - 0.4) / 3.0))
    bdeg = abs(math.degrees(beta))
    loose = sname != "tarmac"
    # the bend I am IN (not the next one): the road's turning right here, smoothed over a few metres of driving
    k_now = ks[0] if ks else 0.0
    T["kh"] = T.get("kh", k_now) + (k_now - T.get("kh", k_now)) * min(1.0, max(v, 3.0) * 0.05 / 4.0)
    kh = T["kh"]
    edge = me["half_width"] - abs(me["lateral_offset"])
    if DRIFT > 0 and loose and not careful and abs(kh) > 1 / 110 and v > 9.0 and edge > 1.4 and (beta * kh < 0 or bdeg < 2.0):
        want_b = 6.0 + 16.0 * DRIFT
        err_b = want_b - bdeg
        T["hbd"] = max(0.0, min(0.55, 0.2 + 0.035 * err_b)) if abs(kh) > 1 / 80 and err_b > -3 else 0.0
        thr_d = max(0.15, min(0.95, 0.5 + 0.05 * err_b))
        thr = min(thr_d, thr + 0.25) if v > vt + 1.0 else thr_d
    else:
        T["hbd"] = 0.0
        thr = min(thr, max(0.1, 1.0 - max(0.0, bdeg - 3.0) / 5.0))
    thr = min(thr, T.get("thr", 0.0) + 0.08 + 0.05 * DRIFT)
    T["thr"] = thr

    hb = T.get("hbd", 0.0)
    kin3 = abs(ks[2]) if len(ks) > 2 else 0.0
    if kin3 > 1 / 14 and 8 < v < 18 and abs(me["course_error"]) < 0.5:
        hb = 0.7
    T["cool"] = T.get("cool", 0) - 1
    if T.get("flick", 0) > 0:
        T["flick"] -= 1
        hb, thr = max(hb, 0.8), min(thr, 0.3)
    elif DRIFT > 0 and loose and not careful and T["cool"] <= 0 and bdeg < 5.0 and not me["airborne"] and abs(me["course_error"]) < 0.4 and dust < 0.2:
        seg = ks[2:6]
        kin = max((abs(x) for x in seg), default=0.0)
        busy = any(o["status"] == "running" and abs(o["rel_x"]) < 14 and abs(o["rel_y"]) < 8 for o in state["cars"])
        kq = next((i for i, x in enumerate(ks[2:6]) if abs(x) == kin), 0)
        outside = (-1 if (ks[2 + kq] if len(ks) > 2 + kq else 0) > 0 else 1)          # the outside of the bend: + = left
        side_ray = 27 if outside > 0 else 9                                          # lidar ray at +-90 deg
        room = lid[side_ray]["dist"] if lid[side_ray]["hit"] in ("tree", "rock", "obstacle") else 99.0
        room = room - (me["half_width"] + outside * me["lateral_offset"])
        calm2 = calm and all(not (c["type"] in ("jump", "crest", "bumps") and -10 < d < 40) for d, c in heard(state))
        if kin > 1 / (35.0 + 45.0 * DRIFT) and 11.0 < v < 22.0 + 12.0 * DRIFT and calm2 and not busy and room > 4.0 \
                and not state.get("sight_blocked"):
            T["flick"] = int(2 + 4 * DRIFT)
            T["cool"] = 25
            hb, thr = max(hb, 0.8), min(thr, 0.3)

    # ---- stuck in a ditch, nosed into a tree or facing the wrong way: back out and drive on
    U = T.setdefault("unstick", {"rev": 0, "slow": 0.0, "tries": 0, "good": 0.0})
    off = abs(me["lateral_offset"]) - me["half_width"]
    he = -pts[0]["hd"] if pts else 0.0                          # the car's heading relative to the road's
    if v > 6.0:
        U["good"] += 0.05
        if U["good"] > 4.0:
            U["tries"] = 0
    else:
        U["good"] = 0.0
    if U["rev"] == 0 and not me["airborne"]:
        U["slow"] = U["slow"] + 0.05 if v < 1.0 else 0.0
        stuck = U["slow"] > 1.0
        nosed = v < 3.0 and blocked(lid, (17, 18, 19), 3.4)
        wrong = v < 3.0 and abs(he) > 1.9
        if stuck or nosed or wrong:
            U["tries"] += 1
            U["rev"] = 50
            U["slow"] = 0.0
    if U["tries"] > 4 or me["stuck_time"] > 8:
        U["tries"], U["rev"] = 0, 0
        return {"recover": True, "throttle": 0.0, "brake": 1.0, "say": "stuck, calling the marshals"}
    if U["rev"] > 0:
        U["rev"] -= 1
        aim_h = 0.0 if off < 0 else (-0.5 if me["lateral_offset"] > 0 else 0.5)
        rsteer = max(-1.0, min(1.0, 2.0 * (wrap(he) - aim_h)))
        done = U["rev"] < 34 and abs(wrap(he) - aim_h) < 0.35 and not blocked(lid, (16, 17, 18, 19, 20), 4.5)
        if done or blocked(lid, (0, 1, 35), 2.6) or U["rev"] == 0:
            U["rev"] = 0
        else:
            return {"throttle": -0.8 if me["v_long"] > -5.0 else 0.0, "brake": 0.0, "steer": rsteer, "handbrake": 0.0,
                    "gear": "auto"}
    if off > 0.5:
        thr = min(thr, 0.55)
        if v > 12.0:
            thr, brk = 0.0, max(brk, 0.4)
    if me["airborne"]:
        thr, brk, steer = 0.4, 0.0, 0.0
    out = {"throttle": thr, "brake": brk, "steer": max(-1.0, min(1.0, steer)), "handbrake": hb}
    if hurt > 0.4 and not T.get("said_dmg"):
        T["said_dmg"] = True
        out["say"] = "car is badly hurt (%s)" % max(C, key=C.get) if C else "car is badly damaged"
    return out
