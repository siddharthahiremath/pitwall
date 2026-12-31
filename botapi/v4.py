"""API v4 state: everything v3 gives, plus the rigid-body car (race/vehicle.py) and the air around it (race/aero.py).

The server puts it all in world["x4"] (older bots never look there, so their state is unchanged). It is empty when the server
races the older car: then state["vehicle_rules"], me["fuel"] and me["powertrain"] are None, so check before you use them.
  x4.rules        state["vehicle_rules"]: gear speeds, shift points, tank, engine modes, slip angles...
  x4.wind         state["wind"]: {speed, dir_deg, vx, vy, air_density}, the slow wind (the way the air moves)
  x4.cars[id]     {fuel, powertrain, wheels, aero, water_mm, aquaplaning} -> state["me"]
  x3.map rows     get a fifth number: mm of standing water (state["ahead"][i]["lines"][..]["water_mm"])
"""


def sensors(state, world, length):
    state["api"] = 4
    x4 = world.get("x4") or {}
    me = state["me"]
    mine = (x4.get("cars") or {}).get(str(me.get("id")))
    state["vehicle_rules"] = dict(x4["rules"]) if mine else None
    state["wind"] = dict(x4.get("wind") or {})
    me["powertrain"] = dict(mine["powertrain"]) if mine else None
    me["aero"] = dict(mine["aero"]) if mine else {}
    me["water_mm"] = float(mine["water_mm"]) if mine else 0.0
    me["aquaplaning"] = float(mine["aquaplaning"]) if mine else 0.0
    if not mine:
        me.setdefault("fuel", None)         # (the 24-hour race has a fuel sensor of its own)
        return
    me["fuel"] = dict(mine["fuel"])
    wheels = me.setdefault("wheels", {})
    for w, more in mine["wheels"].items():
        wheels.setdefault(w, {}).update(more)
    env = world.get("x3") or {}
    cells = env.get("map")
    for point in state["ahead"] if cells else ():
        rows = cells[int(((me["s"] + point["d"]) % length) // env["cell"])]
        for name, row in zip(("right", "center", "left"), rows):
            if name in point.get("lines", ()):
                point["lines"][name]["water_mm"] = row[4] if len(row) > 4 else 0.0
        point["water_mm"] = point["lines"]["center"].get("water_mm", 0.0) if "lines" in point else 0.0
