import os
import types

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

from botapi.controls import parse_v2
from race import dynamics as D
from race.damage import PARTS, REPAIR_S
from runner_core import BotSpaces, LoadError

L = 5000.0
CAR = {"id": 1, "_idx": 0, "x": 0., "y": 0., "heading": 0., "s": 4900., "owner": "a", "status": "track",
       "hitbox": {"corners": []}}


def car_json(i, s, owner="b"):
    return dict(CAR, id=i, s=s, x=float(s), owner=owner)




def make_state(api, world):
    """Build the state through the real BotSpaces plumbing with a stub track view."""
    bs = BotSpaces.__new__(BotSpaces)
    bs.api, bs.mem, bs.team, bs.track, bs.params, bs.tyres = api, {1: {}}, {}, {"pit": {"boxes": []}}, {"surface": {}}, {}
    bs.view = types.SimpleNamespace(length=L, ahead=lambda s: [{"d": 10.0}])
    import botview
    import botapi.v2 as v2
    orig = botview.build_state
    def fake(view, w, cid):
        me = dict(next(c for c in w["cars"] if c["id"] == cid))
        me.pop("_idx", None)
        others = [dict(c, rel_x=0., lateral_offset=0.) for c in w["cars"] if c["id"] != cid]
        for o in others:
            o.pop("_idx", None)
        return {"type": "tick", "me": me, "cars": others, "ahead": view.ahead(me["s"])}
    v2.build_state = fake
    import runner_core
    runner_core.build_state = fake
    try:
        return bs.state_for(world, 1)
    finally:
        v2.build_state = orig
        runner_core.build_state = orig


def world(extra=True):
    w = {"tick": 1, "t": 0., "dt": .05, "cars": [dict(CAR), car_json(2, 130.)],
         "x3": {"wind": [1., 2.], "air_temp": 20., "track_temp": 30.}}
    if extra:
        w["x4"] = {"cars": {"1": {"parts": {"rear_wing": .5, "tyre_fr": .3}, "engine_temp": 104.2,
                                  "leak": [0, 1.5, 0, 0], "visible": {"rear_wing": .5}},
                            "2": {"parts": {"floor": .1}, "engine_temp": 90., "leak": [0, 0, 0, 0],
                                  "visible": {"floor": .1, "smoke": True}}},
                   "debris": [[4950., -1., .3, "wing"], [150., 2., .2, "shard"], [120., 0., .5, "bodywork"],
                              [500., 0., .2, "rubber"], [90., 0., .2, "shard"]],
                   "repair_s": dict(REPAIR_S), "nose_s": 6.0, "engine_hot": 130.0}
    return w


def test_v3_state_unchanged_by_x4():
    a, b = make_state(3, world(True)), make_state(3, world(False))
    assert a == b and a["api"] == 3
    assert "debris_ahead" not in a and "damage_parts" not in a["me"]


def test_v4_fields():
    st = make_state(4, world())
    assert st["api"] == 4 and st["weather"]["wind"] == [1., 2.]      # v3 sensors still there
    me = st["me"]
    assert set(me["damage_parts"]) == set(PARTS)
    assert me["damage_parts"]["rear_wing"] == .5 and me["damage_parts"]["engine"] == 0.
    assert me["engine_temp"] == 104.2
    assert me["punctures"]["fr"] == {"deflated": .3, "leak_per_s": 1.5}
    assert me["punctures"]["fl"] == {"deflated": 0., "leak_per_s": 0.}
    assert st["cars"][0]["visible_damage"] == {"floor": .1, "smoke": True}
    assert st["damage_rules"] == {"repair_s": REPAIR_S, "nose_s": 6.0, "engine_hot": 130.0}


def test_debris_ahead_sorted_wrapped_and_limited():
    st = make_state(4, world())
    d = st["debris_ahead"]
    ds = [p["d"] for p in d]
    assert ds == sorted(ds)
    # me at s=4900 on a 5000 m lap: the wing at 4950 is 50 m ahead, s=90 wraps to 190 ahead; s=500 is 600 away
    assert [(p["kind"], round(p["d"])) for p in d] == [("wing", 50), ("shard", 190), ("bodywork", 220), ("shard", 250)]
    assert d[0] == {"d": pytest.approx(50.), "lateral_offset": -1., "size": .3, "kind": "wing"}


def test_api_check(monkeypatch):
    monkeypatch.setattr("runner_core.TrackView", lambda t: types.SimpleNamespace(length=L))
    for api, ok in ((4, True), (5, False), (True, False)):
        with pytest.raises(LoadError) if not ok else _nullcontext():
            BotSpaces("API = %r\ndef drive(s): return {}\n" % api, "x.py", [{"car_id": 1}], {"length": 1000., "pit": {}}, {}, {})


class _nullcontext:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_repair_list_parsing():
    c, w = parse_v2({"service": {"repair": ["engine", "bogus", "tyre_fl", "engine", 3]}}, ("soft", "medium"))
    assert c["service"]["repair"] == ["engine"] and "unknown component" in " ".join(w)
    c, w = parse_v2({"service": {"repair": True}}, ("soft",))
    assert c["service"]["repair"] is True and not w
    c, w = parse_v2({"service": {"repair": 1}}, ("soft",))
    assert "repair" not in c["service"] and w


def fake_car(api, **parts):
    p = dict.fromkeys(PARTS, 0.)
    p.update(parts)
    return types.SimpleNamespace(api=api, parts=p, damage=0., wears=[.1] * 4, compound="medium", status="track",
                                 sliding=False, speed=50., battery_temp=40.)


def assist(car, controls=None):
    c = {} if controls is None else controls
    D.assist(car, c, 0., False)
    return c


@pytest.mark.parametrize("parts,pit", [({}, False), ({"front_wing_l": .5}, True), ({"front_wing_r": .49}, False),
                                       ({"rear_wing": .4}, True), ({"rear_wing": .39}, False),
                                       ({"tyre_rl": .15}, True), ({"tyre_rl": .1}, False), ({"floor": .5}, False)])
def test_assist_v4_pit(parts, pit):
    assert assist(fake_car(4, **parts))["pit"] is pit
    assert assist(fake_car(3, **parts))["pit"] is False          # v3 ignores parts


def test_assist_v4_overall_damage_and_explicit_pit():
    car = fake_car(4)
    car.damage = .5
    assert assist(car)["pit"] is True
    assert assist(fake_car(4, rear_wing=1.), {"pit": False})["pit"] is False


def test_assist_v4_repair_default():
    car = fake_car(4, front_wing_l=.1, sidepod_l=1.0, rear_wing=.4, engine=.1, brakes=.5, tyre_fl=.5)
    rep = assist(car)["service"]["repair"]
    # wing always; rear wing .4*14=5.6 <8 yes; sidepod 6 <8 yes; engine 4 yes; brakes 5 yes; tyre never
    assert set(rep) == {"front_wing_l", "rear_wing", "sidepod_l", "engine", "brakes"}
    assert "tyre_fl" not in rep
    assert "repair" not in assist(fake_car(3, rear_wing=.4))["service"]
    assert assist(car, {"service": {"repair": False}})["service"]["repair"] is False
    slow = assist(fake_car(4, engine=.9))["service"]["repair"]
    assert "engine" not in slow
