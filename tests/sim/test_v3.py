import json
import math

import pytest

import server as S
from race import dynamics as D
from race.divisions import allocate
from race.store import Store
from tests.sim.race_tools import grid, run_until
from trackgen.generator import generate


@pytest.fixture
def field():
    cars = grid(S, [("v3_template", "rookie"), ("v2_template", "veteran")])
    S.SIM.adaptive = True
    yield cars
    S.SIM.__init__()


def test_assists_and_manual_overrides(field):
    c, old = field
    c.status = "track"
    c.vx, c.vy = 60, 0
    c.wears[1] = .8
    S.SIM.apply_controls(c, {"throttle": 1})
    assert c.ers_cmd == 1 and c.pit_req and not c.manual_pit
    S.SIM.apply_controls(c, {"ers": 0, "pit": False, "brake_bias": .62, "manual_pit": True, "tyre": "hard"})
    assert c.ers_cmd == 0 and not c.pit_req and c.brake_bias == .62 and c.manual_pit
    assert c.service["compound"] == "hard"
    S.SIM.apply_controls(old, {"brake": 1})
    assert old.ers_cmd == 0 and not old.pit_req
    c.battery_temp = 85
    S.SIM.update_conditions(field)
    assert c.ers_limit < 1


def test_starter_and_service(field):
    c, old = field
    del S.SIM.cars[old.name]
    assert run_until(S, lambda: c.laps >= 2, 190)
    assert c.collisions == 0 and c.worker.error is None
    assert len(set(c.temps)) == len(set(c.wears)) == 4
    assert abs(sum(c.loads) - 1) < .0001
    world = json.loads(S.SIM.world_line([c]))
    st = c.worker.bots.state_for(world, c.id)
    assert st["api"] == 3 and "temp" in st["me"]["ers"]
    assert st["me"]["wheels"]["fr"]["temp"] == c.temps[1]
    assert "rubber" in st["ahead"][-1]["lines"]["left"]
    c.wears = [.74] * 4
    assert run_until(S, lambda: c.pit_stops and c.status == "pit_out", 315)
    assert c.penalty == 0 and c.wears == [0] * 4 and c.temps == [72] * 4


def test_starter_holds_the_road_at_valdoro():
    # The old driver ran wide while braking into the linked turns around 2850 m.
    circuit = generate({"race_id": "2026-12-19-0800", "type": "street"})
    try:
        car, = grid(S, [("v3_template", "rookie")], track=circuit)
        S.SIM.adaptive = True
        while car.laps < 2 and S.SIM.t < 180:
            S.SIM.step(1 / S.PHYS_HZ)
            assert not car.worker.error
            if car.status == "track":
                assert not car.sliding, (car.s, car.speed, car.slip)
                assert car.surface != "grass"
        assert car.laps == 2 and car.collisions == 0
    finally:
        S.set_world()
        S.SIM.__init__()


def test_wake_and_surface(field):
    from race import aero
    a, b = field
    for c, s in ((a, 600.), (b, 614.)):          # the wake follows the track: b is 14 m ahead of a
        x, y, hd = S.track.point_at(s, 0.)
        c.x, c.y, c.h, c.vy, c.vx = x, y, hd, 0., 65 * math.cos(hd)
        c.vy = 65 * math.sin(hd)
        c.status, c.ghost, c.surface = "track", False, "asphalt"
        c.idx, c.s, c.lat = S.track.global_project(x, y)
    S.SIM.update_conditions(field)
    assert a.wake > 0 and b.wake == 0

    def grip(car):
        aero.update(car, 65., 0., S.P["k_down"] * car.k_down_m, S.P["k_drag"] * car.k_drag_m)
        return car.grip()
    g = grip(a)
    x, y, hd = S.track.point_at(614., 6.)
    b.x, b.y = x, y
    b.idx, b.s, b.lat = S.track.global_project(x, y)
    S.SIM.update_conditions(field)
    assert a.wake < .01 and grip(a) > g
    env = S.SIM.conditions
    i = env.index(a.s)
    assert env.sample(i, 1)[2] > 0 and env.sample(i, 0)[3] > 0
    assert D.thermal_grip(94, "medium") > D.thermal_grip(148, "medium")


def test_divisions(tmp_path):
    directory = str(tmp_path)
    ranked = list("abcdefghi")
    state = allocate(directory, "one", ranked, 3, {})
    for sub, order in zip(("", "support", "f3"), ("abc", "def", "ghi")):
        rows = [dict(owner=o, pos=i+1, classified=i != 2) for i, o in enumerate(order[0]+order)]
        Store(str(tmp_path / sub)).save_race("one", "results", {"rows": rows})
    new = allocate(directory, "two", ranked[::-1]+["j"], 3, state)
    assert new["changes"] == dict(d=1, g=2, c=2, f=3)
    assert new["teams"]["j"] == 3 and new["teams"]["b"] == 1
    assert allocate(directory, "two", ranked, 3, new) == new


def test_no_promotion_for_a_podium_too_far_behind(tmp_path):
    """F2 finishes with F3's winner still on lap 8 of 10: F3's podium stays down, and nobody in F2 drops to make room."""
    directory = str(tmp_path)
    state = allocate(directory, "one", list("abcdef"), 2, {})
    for sub, order, lap_s in (("", "ab", 10.0), ("support", "cd", 10.5), ("f3", "ef", 13.0)):
        rows = [dict(owner=o, pos=i+1, classified=True, laps=10, time=10 * lap_s + i) for i, o in enumerate(order)]
        Store(str(tmp_path / sub)).save_race("one", "results", {"rows": rows})
    new = allocate(directory, "two", list("abcdef"), 2, state)
    assert new["changes"] == dict(c=1, d=1, a=2, b=2)            # F2 ran within 10% of F1's distance: they swap
    assert new["teams"]["e"] == new["teams"]["f"] == 3


def test_late_f3_cannot_reopen_a_rejected_f2_promotion(tmp_path):
    def finish(sub, owner, seconds):
        row = dict(owner=owner, pos=1, classified=True, laps=10, time=seconds)
        Store(tmp_path / sub).save_race("one", "results", {"rows": [row]})

    ranked = list("abc")
    state = allocate(tmp_path, "one", ranked, 1, {})
    finish("", "a", 100)
    finish("support", "b", 130)
    state = allocate(tmp_path, "two", ranked, 1, state)
    assert state["teams"] == dict(a=1, b=2, c=3)
    assert state["pending"][0]["done"] == [1, 2]

    # F2's result now sets the pace for F3. It cannot earn another shot at F1.
    finish("f3", "c", 131)
    state = allocate(tmp_path, "three", ranked, 1, state)
    assert state["teams"] == dict(a=1, b=3, c=2)
    assert [job["id"] for job in state["pending"]] == ["two", "three"]


def test_late_f3_does_not_hold_up_f2(tmp_path):
    directory = str(tmp_path)
    ranked = list("abcdef")
    state = allocate(directory, "one", ranked, 2, {})
    for sub, order in zip(("", "support"), ("ab", "cd")):
        rows = [dict(owner=o, pos=i+1, classified=i != 2) for i, o in enumerate(order[0]+order)]
        Store(str(tmp_path / sub)).save_race("one", "results", {"rows": rows})
    state = allocate(directory, "two", ranked, 2, state)    # F3 is still racing "one"
    assert state["changes"] == dict(c=1, b=2)
    rows = [dict(owner=o, pos=i+1, classified=i != 2) for i, o in enumerate("eef")]
    Store(str(tmp_path / "f3")).save_race("one", "results", {"rows": rows})
    state = allocate(directory, "three", ranked, 2, state)
    assert state["changes"] == dict(e=2, d=3)
    assert [job["id"] for job in state["pending"]] == ["two", "three"]


def test_division_points_keep_old_results(tmp_path):
    store = Store(str(tmp_path))
    for i in (1, 2):
        rid = "2026-12-13-0%d00" % i
        res = dict(race_id=rid, rows=[dict(car="hero#1", owner="hero", pos=1, points=25)])
        if i == 2:
            res["division"] = "F1"
        store.save_race(rid, "results", res)
    assert store.rebuild("v2")["drivers"][0]["points"] == 50
    assert store.v3_season("v2")["drivers"][0]["points"] == 25
    assert store.alltime()["races"] == 2
