"""The optional built-in driver for API v2 and v3 bots.

Return {"target_speed": m/s, "line": metres left of the centreline} (either or both) instead of
throttle/brake/steer, and this turns it into inputs, inside your own bot process (same latency as your code).
  * line: the lateral offset to follow (number, + = left). Default 0 (the centreline).
  * target_speed: the speed to hold right now. If omitted, a safe speed for the corners ahead is used.
Any of throttle / brake / steer you also return wins over the built-in driver's value.
"""
import math


def safe_speed(state, margin=0.92):
    """A conservative speed for the next 400 m: corner speed from curvature and grip, plus braking distance."""
    p = state["params"]
    me = state["me"]
    if state.get("api", 1) >= 3:
        return _corner_speed(state)
    mu = p["mu"] * me.get("tyre_grip_factor", 1.0) * margin
    g, kd = p["g"], p["k_down"]
    brake = 0.8 * mu * g + 8.0
    best = 1e9
    for a in state["ahead"]:
        k = abs(a["curvature"])
        den = k - mu * kd
        vc = math.sqrt(mu * g / den) if den > 1e-9 else 120.0
        best = min(best, math.sqrt(vc * vc + 2 * brake * max(0.0, a["d"] - 8.0)))
    return min(best, 120.0)


def _corner_speed(state):
    """Plan v3 corner entries backwards from the tightest part of each bend."""
    me, p = state["me"], state["params"]
    if abs(me["heading_error"]) > 1.2:
        return 10.0  # turn back towards the track after a spin
    if not me["on_track"]:
        return 18.0
    # Leave extra room in dirty air, in the wet and near the tyre wear cliff.
    wear = min(1., max(0., (me["tyre_wear"] - .67) * 10))
    margin = .80 - .15 * me["wake"] - .16 * wear - .08 * me["wetness"]
    margin -= .006 * max(0., me.get("tailwind", 0.))   # a tailwind makes the braking zones longer
    mu = p["mu"] * me["tyre_grip_factor"] * margin
    down = p["k_down"] * (1 - .35 * me["damage"]) * (1 - .18 * me["wake"])
    down *= 296.15 / ((state.get("weather") or {}).get("air_temp", 23.0) + 273.15)   # hot thin air has less downforce
    if state.get("api", 1) >= 4:
        aero = me.get("aero")
        if aero:   # v4: dirty air in front
            mu -= p["mu"] * me["tyre_grip_factor"] * .10 * aero.get("dirty_air", 0.)
        if any(me.get("damage_parts", {}).values()):
            # v4: drive to the car you have. A lost wing, a bent corner, a deflating tyre: less downforce, less grip
            from race.damage import effects_of
            e = effects_of(me["damage_parts"])
            down *= e["down"]
            mu *= e["mech"] * min(1.0, e["bal_f"], e["bal_r"])

    # Leave room for the control delay. A tyre already turning the car has
    # less grip left to brake with, especially through consecutive bends.
    lead = 6 + .15 * me["speed"]
    distance = state["ahead"][-1]["d"]
    speed2 = 120.0 ** 2
    tr = state.get("track") or {}
    grades, curvs = tr.get("grade"), tr.get("vertical_curvature")     # hills (only on tracks that have them)
    flat_down = down
    for point in reversed(state["ahead"]):
        k = abs(point["curvature"])
        climb = 0.
        if grades:      # brake earlier downhill, slower over crests where the tyres carry less
            i = int(((me["s"] + point["d"]) % tr["length"]) / tr["length"] * len(grades))
            climb, down = p["g"] * grades[i], flat_down + curvs[i]
        grip = mu * (p["g"] + down * speed2)
        braking = max(1., math.sqrt(max(0., grip ** 2 - (k * speed2) ** 2)) + p["k_drag"] * speed2 + climb)
        segment = max(0., distance - max(lead, point["d"]))
        speed2 = min(120.0 ** 2, speed2 + 2 * braking * segment)
        if k > mu * down:
            speed2 = min(speed2, mu * p["g"] / (k - mu * down))
        distance = point["d"]
    return math.sqrt(speed2)


def _limit_inputs(me, p, out):
    """Keep automatic steering and pedals inside the current grip circle."""
    grip = max(.1, me["grip_now"])
    speed2 = me["speed"] ** 2
    limit = math.atan(.9 * grip * p["wheelbase"] / max(1., speed2)) / p["max_steer"]
    out["steer"] = max(-limit, min(limit, out["steer"]))
    # Steering takes a physics step to change lateral demand. Budget for
    # both the previous and requested turn while getting back on the gas.
    turn = max(abs(me["steer"]), abs(out["steer"]))
    lateral = speed2 * math.tan(turn * p["max_steer"]) / p["wheelbase"]
    spare = math.sqrt(max(0., (.96 * grip) ** 2 - lateral ** 2))
    out["brake"] = min(out["brake"], spare / (grip * p["brake_limit"]))
    out["throttle"] = min(out["throttle"], spare / p["max_drive_accel"])


def apply(state, res):
    """Fill in throttle/brake/steer from target_speed/line if the bot asked for the built-in driver."""
    if "target_speed" not in res and "line" not in res:
        return res
    me, p = state["me"], state["params"]
    v = me["speed"]
    line = res.get("line", 0.0)
    line = float(line) if isinstance(line, (int, float)) and not isinstance(line, bool) and math.isfinite(line) else 0.0
    out = dict(res)
    if "steer" not in res:
        ld = min(45.0, max(10.0, 8.0 + 0.35 * v))
        ah = state["ahead"]
        i = min(len(ah) - 1, max(1, int(round(ld / 10.0))))
        a = ah[i]
        nx, ny = -math.sin(a["heading"]), math.cos(a["heading"])
        tx, ty = a["x"] + nx * line, a["y"] + ny * line
        dx, dy = tx - me["x"], ty - me["y"]
        alpha = math.atan2(dy, dx) - me["heading"]
        alpha = (alpha + math.pi) % (2 * math.pi) - math.pi
        dist = max(1.0, math.hypot(dx, dy))
        kappa = 2.0 * math.sin(alpha) / dist
        steer = math.atan(p["wheelbase"] * kappa) / p["max_steer"]
        out["steer"] = max(-1.0, min(1.0, steer))
    if "throttle" not in res and "brake" not in res:
        ts = res.get("target_speed")
        ts = float(ts) if isinstance(ts, (int, float)) and not isinstance(ts, bool) and math.isfinite(ts) else safe_speed(state)
        err = ts - v
        if err > 0.6:
            out["throttle"], out["brake"] = 1.0, 0.0
        elif err < -1.5:
            out["throttle"], out["brake"] = 0.0, max(0.15, min(1.0, -err / 10.0))
        else:
            out["throttle"], out["brake"] = max(0.0, min(1.0, 0.45 + 0.9 * err)), 0.0
    if state.get("api", 1) >= 3 and not any(k in res for k in ("steer", "throttle", "brake")):
        _limit_inputs(me, p, out)
    out.pop("target_speed", None)
    out.pop("line", None)
    return out
