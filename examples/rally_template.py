"""PITWALL Rally: a starter bot. It gets round; making it fast (and brave in traffic) is your job.

A stage is a race: the whole field on a two-wide grid, five lights, then 25 laps of a closed loop of forest road.

Deploy it on /rally (Bot tab), or test it at home: `python -m rally.local examples/rally_template.py`.

drive(state) is called 20 times a second while your car is on a stage and returns your controls:
  throttle -1..1, brake 0..1, steer -1..1 (+ = left), handbrake 0..1, gear "auto" | 1..6,
  tyre "gravel" | "tarmac" | "snow" (for the next stage), recover True (marshals put you back on the road, +10 s)
Or return {"target_speed": m/s, "line": metres left of centre} and the built-in driver fills in the pedals and wheel.

What's in state (the full list is on the rally site's /docs):
  state["me"]        your car: x y z, heading, speed, v_long v_lat vz, yaw_rate pitch roll, airborne air_time,
                     s (metres round the loop from the line, wraps), lateral_offset (+ = left), half_width,
                     course_error, surface, grip_now, wheels[4] (contact, compression, load, slip_angle_deg ...),
                     gear rpm, damage, laps, laps_total, lap_time, last_lap, best_lap, position, gap_ahead,
                     car_ahead, progress (race distance), distance_to_finish, start_in, status ...
  state["ahead"]     the road every 10 m for 400 m: d, curvature, half_width, surface, grip, grade, bank,
                     jump, crest, narrow, tree_gap_left / right (metres from the road edge to the first tree)
  state["pacenotes"] the co-driver's next calls: {"type": "corner", "dir": "left", "severity": 1..6, "dist": m, ...}
  state["lidar"]     36 rays (every 10 deg, angle in radians, 0 = straight ahead): {"angle", "dist", "hit": edge|tree|rock|car|obstacle|debris|none}
  state["debris"]    live pieces off crashed cars within ~350 m of you (nearest 200): {"id", "kind", "x", "y", "z", "r", "yaw", "color", "from"}
                     (state["track"]["obstacles"] is the static list: rocks, logs, hay bales, stumps, barriers,
                     each {"kind", "x", "y", "r", "len", "yaw", "s", "offset" (+ = left) ...})
  state["cars"]      everyone else: rel_x / rel_y (relative to your car), track_gap (metres ahead + / behind -
                     on the road), lateral_offset, speed, status ...
  state["track"]     the whole loop: centerline, z, heading, curvature, half_width, surface, trees, jumps ...
                     (point n-1 joins point 0: index everything modulo n)
  state["stage"], state["session"], state["rules"], state["mem"] (yours to keep between stages)
"""
import math
from bisect import bisect_left

AGGRESSION = 0.80        # how close to the limit the speed planner drives (higher = faster, and more trees)
GRIP_USE = 0.80          # the share of the surface's grip a car really gets mid-corner (load transfer, bumps)
DRIFT = 0.60             # how happily it goes sideways on loose ground: 0 = tidy grip driving, 1 = flick it into
                         # every corner and hold the slide on the throttle
LOOK = 260               # metres of road the speed planner reads
G = 9.81

T = {}                   # the stage, from init()


def init(track, params):
    T.clear()
    T.update(track=track, params=params, n=track["n"], ds=track["ds"],
             k=track["curvature"], hw=track["half_width"], surf=track["surface"])
    # smooth the curvature over +-6 m: what the car actually has to follow (round the loop)
    k = track["curvature"]
    n = len(k)
    T["ks"] = [sum(k[(i + d) % n] for d in range(-3, 4)) / 7 for i in range(n)]
    T["z"] = track["z"]
    # speed limits for the road's features, per road point: jumps (land on the downslope, not flat past it),
    # crests (don't take off) and bumpy sections (keep the wheels on the ground)
    cap = {}
    ds = track["ds"]

    def limit(s0, s1, v):
        for q in range(int(s0 / ds), int(s1 / ds) + 1):
            cap[q % n] = min(cap.get(q % n, 99.0), v)
    for j in track.get("jumps", []):
        limit(j["s"] - j["ramp"] - 4, j["s"] + 2, j["air_speed"] if j.get("mega") else jump_speed(j))
    for c in track.get("crests", []):
        limit(c["s"] - 8, c["s"] + 6, max(14.0, min(30.0, 1.1 * math.sqrt(G * c["radius"]))))
    for b in track.get("bumps", []):
        limit(b["s0"] - 5, b["s1"], max(13.0, 24.0 - (b["amplitude"] - 0.10) * 85))
    T["cap"] = cap
    T["line"] = 0.0
    T["rough"] = track.get("rough") or [0.0] * n                  # 0..1 per point: bumps, whoops, washboard, rutted
    T["dl"] = track.get("drop_left") or [0.0] * n                  # metres of fall past the left / right edge
    T["dr"] = track.get("drop_right") or [0.0] * n
    # static obstacles: where along the loop and how far across the road each one reaches (a log lies at an angle)
    obs = []
    hd = track["heading"]
    for o in track.get("obstacles", []):
        i = int(o["s"] / ds) % n
        ext = o["r"] + 0.5 * o.get("len", 0.0) * abs(math.sin(o["yaw"] - hd[i]))
        obs.append((o["s"], o["offset"], ext, o["kind"]))
    obs.sort()
    T["obs"], T["obs_s"], T["L"] = obs, [o[0] for o in obs], track.get("lap_length") or n * ds


def jump_speed(j, hard=-3.0):
    """the fastest take-off that still lands on the downslope gently: fly a point from the lip (ramp angle at
    the top) and find where it meets the landing; the speed into the ground across the slope must stay above `hard`"""
    H, D, Lr, Ll = j["height"], j["drop"], j["ramp"], j["land"]
    th = math.atan(1.6 * H / Lr)
    def ground(x):
        u = max(0.0, min(1.0, x / Ll))
        return H - (H + D) * u * u * (3 - 2 * u), (H + D) * 6 * u * (1 - u) / Ll if x < Ll else 0.0
    for v10 in range(300, 79, -5):
        v = v10 / 10.0
        vx, vz = v * math.cos(th), v * math.sin(th)
        t = 0.0
        while t < 4.0:
            t += 0.01
            x, z = vx * t, H + vz * t - 0.5 * G * t * t
            g, slope = ground(x)
            if z <= g:
                vn = ((vz - G * t) + slope * vx) / math.sqrt(1 + slope * slope)
                if vn > hard:
                    return v
                break
    return 8.0


def setup(ctx):
    """called at each service before a stage; ctx says what's coming (surfaces, jumps, length)"""
    s = ctx["surfaces"]
    tyre = "tarmac" if s.get("tarmac", 0) > 0.6 else "snow" if s.get("snow", 0) > 0.4 else "gravel"
    soft = ctx["jumps"] >= 3
    return {"tyre": tyre, "springs": 4 if soft else 6, "dampers": 5, "ride_height": 6 if soft else 4,
            "anti_roll": 5, "diff": max(1, round(5 - 3 * DRIFT)), "brake_bias": 4, "gearing": 5, "steering": 6}


LINE = 0.0               # metres left of the road centre to drive on


def point(s, lat):
    """the point `lat` metres left of the centreline at distance s"""
    ds, n = T["ds"], T["n"]
    f = (s / ds) % n
    i = int(f) % n
    u = f - int(f)
    j = (i + 1) % n
    cl, hd = T["track"]["centerline"], T["track"]["heading"]
    x = cl[i][0] + (cl[j][0] - cl[i][0]) * u
    y = cl[i][1] + (cl[j][1] - cl[i][1]) * u
    h = hd[i]
    return x - math.sin(h) * lat, y + math.cos(h) * lat


def wrap(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


def grip(i, me, state):
    sf = T["surf"][i]
    mu = state["track"]["surfaces"][sf]["mu"] * state["tyres"].get(me["tyre"], {}).get(sf, 1.0)
    w = state.get("weather") or {}
    wx = w.get("grip", {}).get(sf, 1.0) * (1.0 - 0.10 * w.get("wetness", 0.0)) * (1.0 - 0.12 * w.get("puddles", 0.0))   # rain/snow: slower in the wet (and a margin for what it hides)
    return mu * (1 - 0.15 * me["damage"]) * wx


def target_speed(me, state):
    ds, n = T["ds"], T["n"]
    i0 = int(me["s"] / ds)
    best = 70.0
    for q in range(0, int(LOOK / ds)):
        i = (i0 + q) % n
        mu = grip(i, me, state) * GRIP_USE * AGGRESSION
        if T["surf"][i] != "tarmac":
            mu *= 1.0 + 0.05 * DRIFT                # a brave driver carries more speed in and lets it slide
        k = abs(T["ks"][i])
        vc = math.sqrt(mu * G / k) if k > 1e-4 else 70.0
        if i in T["cap"]:
            vc = min(vc, T["cap"][i])               # jumps, crests, bumps
        r_ = T["rough"][i]
        if r_ > 0.25:
            vc = min(vc, 30.0 - 15.0 * r_)          # rough road: keep the wheels on it
        if T["dl"][i] > 6.0 or T["dr"][i] > 6.0:
            vc = min(vc, 0.9 * math.sqrt(mu * 0.85 * G / k) if k > 1e-4 else 34.0)   # a drop beside the road: leave margin
        d = max(0.0, q * ds - me["speed"] * 0.25)   # a quarter of a second to react
        # braking distance, with the hill: what's lost going down (or gained going up) comes off the brakes
        v = math.sqrt(max(vc * vc, vc * vc + 2 * mu * G * 0.8 * d - 2 * G * (T["z"][i0 % n] - T["z"][i])))
        if v < best:
            best = v
    return best


def traffic(me, state, vt):
    """cars just ahead on the road: go round on the side with room, or sit a safe distance behind"""
    want = LINE
    hw = me["half_width"]
    v = me["speed"]
    i0 = int(me["s"] / T["ds"])
    calm = all((i0 + q) % T["n"] not in T["cap"] for q in range(0, int(50 / T["ds"])))   # no jump/crest/bumps close
    for o in state["cars"]:
        if o["status"] != "running":
            continue
        g = o["track_gap"]
        if not 0 < g < 50:
            continue
        dl = o["lateral_offset"] - me["lateral_offset"]
        if v - o["speed"] < -1 and g > 8:
            continue                                     # pulling away from us
        safe = o["speed"] + max(0.0, g - 7.0) * 0.45     # stops us ~7 m behind it if it brakes as hard as we can
        room_l = hw - o["lateral_offset"] - 1.0
        room_r = hw + o["lateral_offset"] - 1.0
        if calm and max(room_l, room_r) > 1.9:           # space beside it, on a calm bit of road: go round
            side = 1 if room_l > room_r else -1
            want = max(-(hw - 1.0), min(hw - 1.0, o["lateral_offset"] + side * 2.3))
            if abs(dl) < 2.1:
                vt = min(vt, safe + 2.0)                 # still behind it while pulling out
        else:                                            # no room, or a jump coming: follow
            vt = min(vt, safe)
        if abs(dl) < 2.0 and g < 6 + v * 0.3:
            vt = min(vt, o["speed"] - 1.5)               # about to hit it
    return want, vt


def hazards(me, state, look):
    """obstacles and debris ahead within `look` metres: [(gap_m, lateral_centre, half_extent)]. The map gives the
    static ones, state["debris"] the live pieces (placed on the road by a short search round our road index), and
    the lidar picks up anything the lists miss (a piece kicked since, a hay bale pushed over)"""
    L, n, ds = T["L"], T["n"], T["ds"]
    s = me["s"]
    out = []
    obs, keys = T["obs"], T["obs_s"]
    for off in (0.0, L):
        a = bisect_left(keys, s - 4.0 + off)
        while a < len(obs) and obs[a][0] - off < s + look:
            o = obs[a]
            out.append((o[0] - off - s, o[1], o[2]))
            a += 1
    if state.get("debris"):
        cl, hd = T["track"]["centerline"], T["track"]["heading"]
        i0 = int(s / ds)
        for d in state["debris"]:
            if (d["x"] - me["x"]) ** 2 + (d["y"] - me["y"]) ** 2 > (look + 10.0) ** 2:
                continue
            best, bi = 1e18, i0
            for q in range(-3, int(look / ds) + 6):
                i = (i0 + q) % n
                dd = (cl[i][0] - d["x"]) ** 2 + (cl[i][1] - d["y"]) ** 2
                if dd < best:
                    best, bi = dd, i
            h = hd[bi]
            lat = (d["y"] - cl[bi][1]) * math.cos(h) - (d["x"] - cl[bi][0]) * math.sin(h)
            gap = (bi * ds - s + L / 2) % L - L / 2
            if -4.0 < gap < look:
                out.append((gap, lat, d["r"]))
    lid = state["lidar"]
    for r in range(13, 24):                                  # +-50 degrees of the nose
        ray = lid[r]
        if ray["hit"] in ("obstacle", "debris") and ray["dist"] < look:
            ang = ray["angle"] + me["heading_error"]        # radians, + = left; relative to the road, not the nose
            out.append((ray["dist"] * math.cos(ang), me["lateral_offset"] + ray["dist"] * math.sin(ang), 0.3))
    return out


def avoid(me, state, want, vt):
    """steer the line round obstacles and debris ahead: the nearest line to `want` with a car's width (+ margin)
    clear of everything in the way; slow down if there isn't one"""
    v = me["speed"]
    look = 16.0 + 1.9 * v
    hz = hazards(me, state, look)
    if not hz:
        return want, vt
    hw = me["half_width"]
    m = hw - 1.0
    clear = 1.0 + 0.55                                       # half a car (1 m) plus margin
    best, bc = want, 1e18
    for k in range(-int(2 * m), int(2 * m) + 1):
        c = max(-m, min(m, k * 0.5))
        cost = 0.4 * abs(c - want) + 0.15 * abs(c - T["line"])
        for g, lc, ext in hz:
            gap = abs(c - lc) - ext - clear
            if gap < 0:
                cost += 60.0 + 25.0 * -gap + 400.0 / (3.0 + max(0.0, g))
        if cost < bc:
            best, bc = c, cost
    if bc > 55.0:                                            # no clear line: get it slow enough to pick a way through
        vt = min(vt, 10.0)
    return best, vt


def drive(state):
    me = state["me"]
    if me["status"] != "running":
        return {"throttle": 0.0, "brake": 1.0}
    v = me["speed"]
    ds, n = T["ds"], T["n"]
    i0 = int(me["s"] / ds) % n
    L = state["params"]["wheelbase"]
    vt = target_speed(me, state)
    want, vt = traffic(me, state, vt)
    want, vt = avoid(me, state, want, vt)
    for q in range(-2, int((12.0 + 0.9 * v) / ds)):            # keep away from the drop side: well inside the edge
        j = (i0 + q) % n
        if T["dl"][j] > 6.0:
            want = min(want, me["half_width"] - 3.3)
        if T["dr"][j] > 6.0:
            want = max(want, -(me["half_width"] - 3.3))
    T["line"] += max(-0.12, min(0.12, want - T["line"]))   # ease across (2.4 m/s)

    # ---- steering: aim the car's velocity (not its nose) at a point on the road ahead (pure pursuit),
    # and countersteer automatically when the car slides more than the corner explains
    a_cg = state["params"]["cg_to_front"]
    b_cg = L - a_cg
    look = max(9.0, 0.75 * v)
    tx, ty = point(me["s"] + look, T["line"])
    aim = math.atan2(ty - me["y"], tx - me["x"])
    err = wrap(aim - me["course"])
    dist = math.hypot(tx - me["x"], ty - me["y"])
    kappa = 2 * math.sin(err) / max(dist, 1.0)                 # the curvature that reaches the aim point
    beta = wrap(me["course"] - me["heading"])                  # body slip: + = sliding to the left
    # The front tyres make the sideways force. Point them along the way the front axle is actually moving
    # (that's the countersteer when the car slides), then add just the slip angle that makes the force this
    # curvature needs: the inverse of the tyre curve sin(C * atan(B * slip)). Past the peak they only push wide,
    # so never ask for more than ~90 % of it.
    sname = me["surface"] if me["surface"] in state["track"]["surfaces"] else T["surf"][i0]
    sf = state["track"]["surfaces"][sname]
    mu = grip(i0, me, state)
    need = max(-0.97, min(0.97, v * v * kappa / (mu * GRIP_USE * G)))
    slip = math.tan(math.asin(need) / sf["C"]) / sf["B"]
    if v > 4:
        delta = beta + a_cg * me["yaw_rate"] / v + slip + 0.2 * (v * kappa - me["yaw_rate"])
    else:
        delta = math.atan(L * kappa)                           # parking speed: just geometry
    steer = delta / me["max_steer"]

    # ---- pedals
    thr = max(0.0, min(1.0, 0.3 + 0.6 * (vt - v)))
    brk = max(0.0, min(1.0, (v - vt - 0.4) / 3.0))
    # traction: full power on loose ground swings the tail out, and the countersteer above catches it.
    bdeg = abs(math.degrees(beta))
    loose = sname != "tarmac"
    kh = T["ks"][i0]
    edge = me["half_width"] - abs(me["lateral_offset"])
    if DRIFT > 0 and loose and abs(kh) > 1 / 110 and v > 9.0 and edge > 1.4 and (beta * kh < 0 or bdeg < 2.0):
        # drifting: the tail is out to the outside of the bend. The throttle sets the angle (more power, more
        # angle), the wheel (above) keeps the car on its line; a brave driver holds ~18 degrees
        want_b = 6.0 + 16.0 * DRIFT
        err_b = want_b - bdeg
        T["hbd"] = max(0.0, min(0.55, 0.2 + 0.035 * err_b)) if abs(kh) > 1 / 80 and err_b > -3 else 0.0
        thr_d = max(0.15, min(0.95, 0.5 + 0.05 * err_b))
        thr = min(thr_d, thr + 0.25) if v > vt + 1.0 else thr_d
    else:
        T["hbd"] = 0.0
        # gripping (or sliding the wrong way): ease off as soon as it slides, feed the power back in gently
        thr = min(thr, max(0.1, 1.0 - max(0.0, bdeg - 3.0) / 5.0))
    thr = min(thr, T.get("thr", 0.0) + 0.08 + 0.05 * DRIFT)    # feed the power in, quicker for a brave driver
    T["thr"] = thr

    # ---- hairpins: a touch of handbrake on the way in turns the car
    hb = T.get("hbd", 0.0)                                     # drifting: a little handbrake keeps the rears loose
    if abs(T["ks"][(i0 + 3) % n]) > 1 / 14 and 8 < v < 18 and abs(me["course_error"]) < 0.5:
        hb = 0.7
    # ---- drifting: on loose ground, flick the tail out with a stab of handbrake just before a proper corner
    # (not with a car right beside us, and not into a jump or a crest)
    T["cool"] = T.get("cool", 0) - 1
    if T.get("flick", 0) > 0:
        T["flick"] -= 1
        hb, thr = max(hb, 0.8), min(thr, 0.3)
    elif DRIFT > 0 and loose and (state.get("weather") or {}).get("wetness", 0.0) < 0.3 and T["cool"] <= 0 and bdeg < 5.0 and not me["airborne"] and abs(me["course_error"]) < 0.4:
        kin = max(abs(T["ks"][(i0 + q) % n]) for q in range(3, 12))      # the corner 6-24 m ahead
        busy = any(o["status"] == "running" and abs(o["track_gap"]) < 14 for o in state["cars"])
        calm = all((i0 + q) % n not in T["cap"] for q in range(0, 15))
        kq = next((q for q in range(3, 12) if abs(T["ks"][(i0 + q) % n]) == kin), 6)
        side = "tree_gap_right" if T["ks"][(i0 + kq) % n] > 0 else "tree_gap_left"    # the outside of the bend
        room = min((a[side] for a in state["ahead"][:5]), default=0.0)
        if kin > 1 / (35.0 + 45.0 * DRIFT) and 11.0 < v < 22.0 + 12.0 * DRIFT and calm and not busy and room > 4.0:
            T["flick"] = int(2 + 4 * DRIFT)                    # 0.1-0.3 s of handbrake
            T["cool"] = 25
            hb, thr = max(hb, 0.8), min(thr, 0.3)

    # ---- stuck in a ditch, nosed into a tree or facing the wrong way: back out (throttle < 0 when stopped is
    # reverse) and drive on. Only if that keeps failing, call the marshals (+10 s)
    U = T.setdefault("unstick", {"rev": 0, "slow": 0.0, "tries": 0, "good": 0.0})
    off = abs(me["lateral_offset"]) - me["half_width"]
    he = me["heading_error"]
    lid = state["lidar"]
    def blocked(rays, d):
        return any(lid[r]["hit"] in ("tree", "rock", "obstacle") and lid[r]["dist"] < d for r in rays)
    if v > 6.0:
        U["good"] += 0.05
        if U["good"] > 4.0:
            U["tries"] = 0                                  # going again: forget the earlier attempts
    else:
        U["good"] = 0.0
    if U["rev"] == 0 and not me["airborne"]:
        U["slow"] = U["slow"] + 0.05 if v < 1.0 else 0.0
        stuck = U["slow"] > 1.0                             # pushing, going nowhere
        nosed = v < 3.0 and blocked((17, 18, 19), 3.4)      # a tree or rock right in front
        wrong = v < 3.0 and abs(he) > 1.9                   # facing back down the road
        if stuck or nosed or wrong:
            U["tries"] += 1
            U["rev"] = 50                                   # up to 2.5 s of reverse
            U["slow"] = 0.0
    if U["tries"] > 4 or me["stuck_time"] > 8:
        U["tries"], U["rev"] = 0, 0
        return {"recover": True, "throttle": 0.0, "brake": 1.0}
    if U["rev"] > 0:
        U["rev"] -= 1
        # point the nose back along the road (and towards it, if we're off): going backwards, the wheel works
        # the other way round
        aim = 0.0 if off < 0 else (-0.5 if me["lateral_offset"] > 0 else 0.5)
        rsteer = max(-1.0, min(1.0, 2.0 * (wrap(he) - aim)))
        done = U["rev"] < 34 and abs(wrap(he) - aim) < 0.35 and not blocked((16, 17, 18, 19, 20), 4.5)
        if done or blocked((0, 1, 35), 2.6) or U["rev"] == 0:
            U["rev"] = 0                                    # far enough (or about to back into something)
        else:
            return {"throttle": -0.8 if me["v_long"] > -5.0 else 0.0, "brake": 0.0, "steer": rsteer, "handbrake": 0.0,
                    "gear": "auto"}
    if off > 0.5:
        thr = min(thr, 0.55)                                # off the road: steady back onto it
        if v > 12.0:
            thr, brk = 0.0, max(brk, 0.4)
    if me["airborne"]:
        thr, brk, steer = 0.4, 0.0, 0.0              # keep the wheels turning, land straight

    return {"throttle": thr, "brake": brk, "steer": max(-1.0, min(1.0, steer)), "handbrake": hb}
