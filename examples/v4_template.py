"""Pitwall API v4. Everything v3 gives, plus you can see damage, punctures, engine heat and debris.
Damage hits every car whatever its API; v4 just lets you look at it.
Keep your script and model private. Share ideas, not files.
"""
API = 4


def drive(state):
    me = state["me"]
    out = {}

    # Debris ahead: pieces on the track within 300 m. lateral_offset is metres left of centre.
    line = 0.0
    me_lat = me["lateral_offset"]
    for d in state["debris_ahead"]:
        if d["d"] < 80 and abs(d["lateral_offset"] - me_lat) < d["size"] + 1.5:   # it's in our path
            line = -3.5 if d["lateral_offset"] >= 0 else 3.5
            break
    out["line"] = line

    # Engine heat: above engine_hot it wears fast, so lift a little before it gets there.
    if me["engine_temp"] > state["damage_rules"]["engine_hot"] - 2:
        out["target_speed"] = max(30.0, me["speed"] - 15)

    # A flat or half-flat tyre, or a broken wing: come in. New tyres fix the puncture.
    parts = me["damage_parts"]
    flat = max(p["deflated"] for p in me["punctures"].values())
    if flat > 0.15 or parts["front_wing_l"] > 0.5 or parts["front_wing_r"] > 0.5 or parts["rear_wing"] > 0.4:
        out["pit"] = True
        out["service"] = {"tyres": 4, "repair": ["front_wing_l", "front_wing_r", "rear_wing", "floor"]}

    # Team radio: tell the pit what is going on (plain text, 80 characters, one line per 8 s).
    # The pit's own messages to you are in me["pit_radio"]: [{"id", "t", "kind", "text"}], newest last.
    if flat > 0.15:
        out["radio"] = "Puncture, I need to box!"

    # The new car (fuel, gears, tyres). vehicle_rules is None when the server runs the old car, so check it first.
    # The aids (ABS, traction control, stability control) stay on: leave them alone until you know why you want them off.
    if state["vehicle_rules"]:
        # No refuelling in a normal race. If the fuel won't last the laps left, run lean (less power, less fuel).
        # The New Year’s endurance race is the exception: the crew refuels at every stop, so come in before the tank is empty.
        # A stop is also when a new script you deployed takes over (me["driver_waiting"]): it gets in at the next one.
        laps_total = state["session"]["laps_total"]
        if state["session"]["type"] == "race" and laps_total:
            to_go = laps_total - me["laps"] - me["lap_progress"]
            if state["session"].get("endurance"):
                if me["fuel"]["laps_left"] < min(2.0, to_go + 0.05):  # near the flag, only if it wouldn't get there
                    out["pit"] = True
            elif me["fuel"]["laps_left"] < to_go:
                out["engine_mode"] = "lean"
        # Aquaplaning: the tyres are floating on water. Slow down until they bite again.
        if me["aquaplaning"] > 0.3:
            out["target_speed"] = max(30.0, me["speed"] - 20)
    return out
