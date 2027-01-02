"""API v4 state: everything v3 gives, plus component damage, engine temperature, punctures and debris.

The server puts the v4 extras in world["x4"] (older bots never look there, so their state is unchanged):
  x4.cars[id]    {parts (sparse), engine_temp, leak [fl, fr, rl, rr], visible (sparse)}
  x4.cars[id].radio  the last 3 pit radio messages [{id, t, kind, text}], newest last (state["me"]["pit_radio"])
  x4.debris      [[s, lateral, size, kind], ...] every piece on the track
  x4.repair_s / x4.nose_s / x4.engine_hot    the repair rules
  x4.cars[id].aero   downforce / drag / dirty air / wind numbers (race/aero.py numbers())
  x4.wind            the track wind: {speed, dir_deg, vx, vy, storm, air_density}
  x4.vdyn            the rigid-body car's numbers (race/vehicle.py RULES); absent when the server runs the old car
  x4.cars[id].vdyn   {fuel, powertrain, wheels, water_mm, aquaplaning} (state["me"]["fuel"], ["powertrain"], ["wheels"])
  x3.map rows        get a fifth number with the rigid-body car: mm of standing water (ahead[i]["lines"][..]["water_mm"])
"""
from race.damage import PARTS

WHEELS = ("fl", "fr", "rl", "rr")
LOOKAHEAD = 300.0          # metres of track debris_ahead covers


def sensors(state, world, length):
    state["api"] = 4
    x4 = world.get("x4") or {}
    cars = x4.get("cars") or {}
    me = state["me"]
    mine = cars.get(str(me.get("id")), {})
    parts = dict.fromkeys(PARTS, 0.0)
    parts.update({k: float(v) for k, v in (mine.get("parts") or {}).items() if k in parts})
    me["damage_parts"] = parts
    me["engine_temp"] = float(mine.get("engine_temp", 90.0))
    me["aero"] = dict(mine.get("aero") or {})
    state["wind"] = dict(x4.get("wind") or {})
    if "stint" in mine:          # the endurance race: a new script waits for this car's next stop
        me["stint"], me["driver_waiting"] = int(mine["stint"]), me.get("id") in (world.get("relief") or ())
    leak = list(mine.get("leak") or ())
    leak += [0.0] * (4 - len(leak))
    me["pit_radio"] = [dict(m) for m in (mine.get("radio") or ())]
    me["punctures"] = {w: {"deflated": parts["tyre_" + w], "leak_per_s": float(leak[i])} for i, w in enumerate(WHEELS)}
    for o in state["cars"]:
        o["visible_damage"] = dict((cars.get(str(o.get("id"))) or {}).get("visible") or {})
    ahead = []
    s0 = me["s"]
    for piece in x4.get("debris") or ():
        s, lateral, size, kind = piece[:4]
        d = (s - s0) % length
        if d <= LOOKAHEAD:
            ahead.append({"d": d, "lateral_offset": lateral, "size": size, "kind": kind})
    ahead.sort(key=lambda p: p["d"])
    state["debris_ahead"] = ahead
    state["damage_rules"] = {"repair_s": dict(x4.get("repair_s") or {}), "nose_s": x4.get("nose_s", 6.0),
                             "engine_hot": x4.get("engine_hot", 130.0)}
    # hills: rise per metre (+ = uphill) and how the road curves (+ = a dip, more grip; - = a crest, less). 0 on flat land
    tr = state.get("track") or {}
    grade, curv, height = tr.get("grade"), tr.get("vertical_curvature"), tr.get("elevation")
    n = len(grade) if grade else 0
    at = lambda s: int((s % length) / length * n)
    me["grade"], me["elevation"] = (grade[at(s0)], height[at(s0)]) if n else (0.0, 0.0)
    for point in state["ahead"]:
        i = at(s0 + point["d"]) if n else 0
        point["grade"], point["vertical_curvature"] = (grade[i], curv[i]) if n else (0.0, 0.0)
    # the rigid-body car (race/vehicle.py): fuel, gearbox, driver aids, each tyre's own state, standing water
    rules = x4.get("vdyn")
    state["vehicle_rules"] = dict(rules) if rules else None
    v = mine.get("vdyn") if rules else None
    me["fuel"] = dict(v["fuel"]) if v else None
    me["powertrain"] = dict(v["powertrain"]) if v else None
    me["water_mm"] = float(v["water_mm"]) if v else 0.0
    me["aquaplaning"] = float(v["aquaplaning"]) if v else 0.0
    if v:
        wheels = me.setdefault("wheels", {})
        for w, more in v["wheels"].items():
            wheels.setdefault(w, {}).update(more)
        env = world.get("x3") or {}
        cells = env.get("map")
        for point in state["ahead"] if cells else ():
            rows = cells[int(((s0 + point["d"]) % length) // env["cell"])]
            for name, row in zip(("right", "center", "left"), rows):
                if name in point.get("lines", ()):
                    point["lines"][name]["water_mm"] = row[4] if len(row) > 4 else 0.0
            point["water_mm"] = point["lines"]["center"].get("water_mm", 0.0) if "lines" in point else 0.0
