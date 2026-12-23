"""Contact in a race: the car that caused it gets a time penalty; the car that held its speed and line does not."""
import math
import threading

import pytest

import server as S
from race import blame as B
from tests.sim.race_tools import grid

DT = 1.0 / S.PHYS_HZ
SIZE = (S.P["length"], S.P["width"])


# ---------------------------------------------------------------- race/blame.py on made-up paths
def _drive(a, b):
    """Two cars on a straight track along +x (left = +y). Each is {"x", "y", "u"} plus optional "acc"(t) m/s^2,
    "w"(t) m/s to the left, "floor", "corner", "off". Runs until they touch; returns both histories."""
    ha, hb = [], []
    t = 0.0
    for c in (a, b):
        c.setdefault("acc", lambda t: 0.0)
        c.setdefault("w", lambda t: 0.0)
    while t < 5.0:
        for c, h in ((a, ha), (b, hb)):
            c["u"] += c["acc"](t) * DT
            c["x"] += c["u"] * DT
            c["y"] += c["w"](t) * DT
            h.append((t, c["x"], c["y"], 0.0, 0.0, 1.0, c["u"], c["w"](t), c["x"], c["y"], c.get("off", False),
                      c.get("floor", 1e9), c.get("corner", False)))
        if B._sep(ha[-1][1:4], hb[-1][1:4], SIZE[0] / 2, SIZE[1] / 2) < 0:
            return ha[-62:], hb[-62:]
        t += DT
    raise AssertionError("the cars never touched")


def _judge(a, b, **kw):
    return B.judge(*_drive(a, b), 5000.0, SIZE, **kw)


def test_rear_end_is_on_the_car_behind():
    share, why = _judge({"x": 0, "y": 0, "u": 70}, {"x": 20, "y": 0, "u": 60})
    assert share == 1.0 and why == "ran into the car ahead"


def test_brake_test_is_on_the_car_in_front():
    share, why = _judge({"x": 0, "y": 0, "u": 60},
                        {"x": 8.6, "y": 0, "u": 60, "acc": lambda t: -30.0 if t > 1.0 else 0.0})
    assert share == 0.0 and why.startswith("slowed")


def test_braking_for_the_corner_is_not_a_brake_test():
    lead = {"x": 8.6, "y": 0, "u": 60, "acc": lambda t: -30.0 if t > 1.0 else 0.0, "floor": 20.0}
    assert _judge({"x": 0, "y": 0, "u": 60}, lead)[0] == 1.0


def test_slowing_for_a_car_in_front_is_not_a_brake_test():
    lead = {"x": 8.6, "y": 0, "u": 60, "acc": lambda t: -30.0 if t > 1.0 else 0.0}
    assert _judge({"x": 0, "y": 0, "u": 60}, lead, free_b=True)[0] == 1.0


def test_lifting_a_little_does_not_excuse_a_car_closing_fast():
    """It would have hit the car that didn't lift a moment later anyway."""
    lead = {"x": 60, "y": 0, "u": 50, "acc": lambda t: -3.0}
    assert _judge({"x": 0, "y": 0, "u": 75}, lead)[0] == 1.0


def test_chopping_across_a_faster_car_is_on_the_chopper():
    """The car behind was going past on the right; the car ahead moves over on it inside the reaction window."""
    behind = {"x": 0, "y": 0, "u": 75}
    chop = {"x": 14, "y": 3, "u": 60, "w": lambda t: -8.0 if t > 0.25 else 0.0}
    share, why = _judge(chop, behind)
    assert share == 1.0 and "right" in why


def test_a_steady_move_seen_coming_is_on_the_car_behind():
    """Same contact, but the car ahead has been drifting across for over a second: the car behind saw it."""
    behind = {"x": 0, "y": 0, "u": 70}
    ahead = {"x": 25, "y": 3, "u": 55, "w": lambda t: -1.0}
    assert _judge(ahead, behind)[0] == 0.0


def test_squeezing_a_car_alongside_is_on_the_car_moving_over():
    def stay():
        return {"x": 0, "y": 0, "u": 60}
    assert _judge({"x": 0.5, "y": 2.6, "u": 60, "w": lambda t: -0.8}, stay()) == (1.0, "moved over on the car alongside")
    share, why = _judge({"x": 0.5, "y": 2.6, "u": 60, "w": lambda t: -3.0 if t > 1.0 else 0.0}, stay())
    assert share == 1.0 and "right" in why


def test_the_car_clear_ahead_may_turn_in_to_a_corner():
    """A lunge from behind into a car turning in is on the lunger; the same move on a straight is a chop."""
    for corner, share in ((True, 0.0), (False, 1.0)):
        ahead = {"x": 12, "y": 0, "u": 50, "w": lambda t: -4.0 if t > 0.2 else 0.0, "corner": corner}
        lunge = {"x": 0, "y": -2.6, "u": 62}
        assert _judge(ahead, lunge)[0] == share


def test_rejoining_into_traffic_is_on_the_car_rejoining():
    rejoin = {"x": 25, "y": -3, "u": 55, "w": lambda t: 1.0, "off": True}
    assert _judge(rejoin, {"x": 0, "y": 0, "u": 70}) == (1.0, "rejoined into the other car")


def test_both_moving_into_each_other_split_it():
    left = {"x": 0, "y": 3.5, "u": 60, "w": lambda t: -3.0 if t > 0.5 else 0.0}
    right = {"x": 0, "y": 0, "u": 60, "w": lambda t: 3.0 if t > 0.5 else 0.0}
    assert math.isclose(_judge(left, right)[0], 0.5, abs_tol=0.05)


# ---------------------------------------------------------------- in the sim
class Hands:
    """Stand-in bot: the test sets the controls."""
    def __init__(self, **controls):
        self.lock, self.latest, self.error = threading.Lock(), controls, None

    def ready(self):
        return False

    def check_hang(self):
        pass

    def stop(self):
        pass


def _on_track(rules="race", n=2):
    cars = grid(S, [("template", "abc"[k]) for k in range(n)], rules=rules)
    S.SIM.phase = "race"
    for c in cars:
        c.worker = Hands(throttle=0.5)
        c.status, c.ghost, c.exit_ghost, c.tl_on_t = "track", False, 0.0, 60.0
    return cars


def _put(car, s, lat, speed):
    x, y, hd = S.track.point_at(s, lat)
    car.x, car.y, car.h = x, y, hd
    car.vx, car.vy = speed * math.cos(hd), speed * math.sin(hd)
    car.idx, car.s, car.lat = S.track.global_project(x, y)
    car.update_track_info()


def _run(secs):
    for _ in range(int(secs * S.PHYS_HZ)):
        S.SIM.step(DT)


def _penalties():
    return [e["text"] for e in S.EVENTS if e.get("kind") == "penalty"]


def test_ramming_the_car_ahead_costs_the_rammer():
    a, b = _on_track()
    _put(a, S.L - 300, 0.0, 72)
    _put(b, S.L - 280, 0.0, 55)
    _run(3.0)
    assert a.collisions and b.penalty == 0.0
    assert 3.0 < a.penalty <= S.V2["collision_penalty_max_s"]
    (text,) = _penalties()
    assert text.startswith("%s: caused a collision with %s" % (a.name, b.name)) and "100% to blame" in text
    (v,) = a.viol_log
    assert v["kind"] == "causing a collision" and v["pen"] == a.penalty and not b.viol_log


def test_light_rubbing_costs_nothing():
    a, b = _on_track()
    _put(a, S.L - 300, 0.0, 58)
    _put(b, S.L - 290, 0.0, 55)
    _run(5.0)
    assert S.SIM.contacts == {} and a.hit is not None and 0 < a.hit["dv"] < S.V2["collision_penalty_min_s"]
    assert a.penalty == b.penalty == 0.0 and not _penalties()


def test_brake_testing_the_car_behind_costs_the_car_in_front():
    a, b = _on_track()
    _put(a, S.L - 300, 0.0, 60)
    _put(b, S.L - 300 + S.P["length"] + 4, 0.0, 60)
    _run(0.6)
    b.worker.latest = {"throttle": 0.0, "brake": 1.0}
    while not a.collisions and S.SIM.t < 5.0:
        S.SIM.step(DT)
    a.worker.latest, b.worker.latest = {"brake": 0.5}, {"throttle": 1.0}    # and they part again
    _run(3.0)
    assert a.collisions and a.penalty == 0.0 and b.penalty > 3.0
    (text,) = _penalties()
    assert text.startswith("%s: caused a collision with %s" % (b.name, a.name)) and "slowed" in text


def test_no_blame_outside_a_race():
    a, b = _on_track(rules="practice")
    _put(a, S.L - 300, 0.0, 72)
    _put(b, S.L - 280, 0.0, 55)
    _run(3.0)
    assert a.collisions and a.penalty == b.penalty == 0.0 and not _penalties() and not a.hist


def test_a_car_punted_into_a_third_car_is_not_the_one_that_pays():
    a, b, c = _on_track(n=3)
    _put(c, 100.0, 0.0, 30)                                # the culprit of the first hit: far away by now
    _put(a, S.L - 300, 0.0, 72)
    _put(b, S.L - 280, 0.0, 55)
    a.hit = {"t": S.SIM.t, "push": 8.0, "payer": c}          # c hit a hard a moment ago and is to blame for it
    _run(1.0)
    a.hit["t"] = S.SIM.t                                   # (keep it fresh: the cars start 20 m apart)
    _run(2.5)
    assert a.collisions and a.penalty == b.penalty == 0.0 and c.penalty > 3.0
    (text,) = _penalties()
    assert text.startswith("%s: caused a collision between %s and %s" % (c.name, a.name, b.name))


@pytest.mark.parametrize("culprit,pens", [("other", 0), ("self", 1), (None, 1)])
def test_pushed_off_the_track_is_no_track_limits_penalty(culprit, pens):
    a, b = _on_track()
    _put(a, S.L - 300, 9.5, 50)
    a.hit = {"t": S.SIM.t, "push": 5.0, "payer": {"other": b, "self": a, None: None}[culprit]}
    S.SIM.track_limits([a], DT)
    assert a.off_track and a.track_limits == pens and a.penalty == 5.0 * pens
    S.SIM.track_limits([a], DT)                            # still off after the window: the same excursion
    S.SIM.t += S.KNOCK_S + 0.1
    S.SIM.track_limits([a], DT)
    assert a.track_limits == pens
