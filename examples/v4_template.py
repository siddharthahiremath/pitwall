"""Pitwall API v4. Everything v3 gives, plus the rigid-body car: fuel, gears, each tyre's own state, wind and standing water.
Keep your script and model private. Share ideas, not files.
"""
API = 4


def drive(state):
    me = state["me"]
    out = {}

    # A car close by: stay on our side of it until we are clear. lateral_offset is metres left of centre.
    line = 0.0
    for car in state["cars"]:
        if not car["in_pit"] and -7 < car["track_gap"] < 32 and abs(car["lateral_offset"]) < 5:
            line = -3.5 if car["lateral_offset"] >= me["lateral_offset"] else 3.5
            break
    out["line"] = line

    # vehicle_rules is None when the server runs the older car, so check it first.
    # The aids (abs, tc, esc, steer_assist) are on: leave them alone until you know why you want them off.
    if state["vehicle_rules"]:
        # No refuelling in a race. If the fuel won't last the laps left, run lean (less power, less fuel).
        laps_total = state["session"]["laps_total"]
        if laps_total and me["fuel"]["laps_left"] < laps_total - me["laps"]:
            out["engine_mode"] = "lean"
        # Aquaplaning: the tyres are floating on water. Slow down until they bite again.
        if me["aquaplaning"] > 0.3:
            out["target_speed"] = max(30.0, me["speed"] - 20)
    return out
