"""The optional built-in driver for rally bots (as in the Grand Prix): return {"target_speed": m/s, "line": metres
left of the road centre} instead of throttle / brake / steer and this fills them in, inside your bot process.
Any throttle / brake / steer / handbrake you also return wins. It is careful, not fast."""
import math


def safe_speed(state, margin=0.80):
    best = 45.0
    for a in state["ahead"]:
        mu = a["grip"] * margin * (1 - 0.15 * state["me"].get("damage", 0.0))
        k = abs(a["curvature"])
        vc = math.sqrt(mu * 9.81 / k) if k > 1e-4 else 60.0
        if a["jump"] or a["crest"]:
            vc = min(vc, 30.0)
        best = min(best, math.sqrt(vc * vc + 2 * 0.7 * mu * 9.81 * max(0.0, a["d"] - 6.0)))
    return best


def sight_curvature(pts):
    """1/m at each sight point, from how the road's heading turns over +-10 m (the driver's own estimate)"""
    n = len(pts)
    out = []
    for i in range(n):
        a, b = pts[max(0, i - 2)], pts[min(n - 1, i + 2)]
        dd = b["d"] - a["d"]
        out.append(((b["hd"] - a["hd"] + math.pi) % (2 * math.pi) - math.pi) / dd if dd > 0 else 0.0)
    return out


def safe_speed_sight(state, margin=0.80):
    pts = state["sight"]
    ks = sight_curvature(pts)
    best = 45.0
    dmg = 1 - 0.15 * state["me"].get("damage", 0.0)
    for p, k in zip(pts, ks):
        mu = p["grip"] * margin * dmg
        vc = math.sqrt(mu * 9.81 / abs(k)) if abs(k) > 1e-4 else 60.0
        best = min(best, math.sqrt(vc * vc + 2 * 0.7 * mu * 9.81 * max(0.0, p["d"] - 6.0)))
    if len(pts) and state.get("sight_blocked"):
        best = min(best, 22.0)                      # can't see past a crest
    return best


def _steer_sight(state, line):
    me, pts = state["me"], state["sight"]
    if len(pts) < 2:
        return 0.0
    v = me["speed"]
    look = max(8.0, 0.6 * v)
    p = next((q for q in pts if q["d"] >= look), pts[-1])
    # `line` metres left of the road's centre at that point (the road's left normal in the car frame)
    tx = p["x"] - math.sin(p["hd"]) * line
    ty = p["y"] + math.cos(p["hd"]) * line
    ld2 = max(tx * tx + ty * ty, 4.0)
    delta = math.atan(state["params"]["wheelbase"] * 2 * ty / ld2)
    return max(-1.0, min(1.0, delta / me["max_steer"]))


def apply(state, res):
    if "target_speed" not in res and "line" not in res:
        return res
    if "ahead" not in state and "sight" in state:       # a driver: only what it can see
        v = state["me"]["speed"]
        out = dict(res)
        line = res.get("line", 0.0)
        line = float(line) if isinstance(line, (int, float)) and not isinstance(line, bool) and math.isfinite(line) else 0.0
        if "steer" not in res:
            out["steer"] = _steer_sight(state, line)
        if "throttle" not in res and "brake" not in res:
            ts = res.get("target_speed")
            ts = float(ts) if isinstance(ts, (int, float)) and not isinstance(ts, bool) and math.isfinite(ts) else safe_speed_sight(state)
            err = ts - v
            if err > 0.5:
                out["throttle"], out["brake"] = 1.0, 0.0
            elif err < -1.0:
                out["throttle"], out["brake"] = 0.0, max(0.2, min(1.0, -err / 4.0))
            else:
                out["throttle"], out["brake"] = 0.3, 0.0
        out.pop("target_speed", None)
        out.pop("line", None)
        return out
    me = state["me"]
    v = me["speed"]
    line = res.get("line", 0.0)
    line = float(line) if isinstance(line, (int, float)) and not isinstance(line, bool) and math.isfinite(line) else 0.0
    out = dict(res)
    if "steer" not in res:
        ah = state["ahead"]
        k_ff = sum(a["curvature"] for a in ah[1:3]) / 2
        e = me["lateral_offset"] - line
        he = me["course_error"]
        delta = math.atan(state["params"]["wheelbase"] * k_ff) - 0.9 * he - math.atan(1.2 * e / (v + 2.0))
        out["steer"] = max(-1.0, min(1.0, delta / me["max_steer"]))
    if "throttle" not in res and "brake" not in res:
        ts = res.get("target_speed")
        ts = float(ts) if isinstance(ts, (int, float)) and not isinstance(ts, bool) and math.isfinite(ts) else safe_speed(state)
        err = ts - v
        if err > 0.5:
            out["throttle"], out["brake"] = 1.0, 0.0
        elif err < -1.0:
            out["throttle"], out["brake"] = 0.0, max(0.2, min(1.0, -err / 4.0))
        else:
            out["throttle"], out["brake"] = 0.3, 0.0
    out.pop("target_speed", None)
    out.pop("line", None)
    return out
