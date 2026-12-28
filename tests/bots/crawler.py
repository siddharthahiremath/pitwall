"""Test bot: drives like the template until 40% into the second flying lap, then crawls at walking pace (never towed, never finishes)."""
import os as _os

_g = {"__name__": "template", "__file__": "template.py"}
exec(compile(open(_os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "..", "examples", "template.py")).read(),
             "template.py", "exec"), _g)
init = _g["init"]


def drive(state):
    me = state["me"]
    out = _g["drive"](state)
    if me["laps"] >= 2 and me["lap_progress"] > 0.4 and me["status"] == "track":
        slow = me["speed"] < 1.0
        out.update(throttle=0.3 if slow else 0, brake=0 if slow else 1)
    return out
