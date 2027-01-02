"""Component damage in the Grand Prix (race/damage.py wired into server.Sim with Sim.parts_damage)."""
import math

import pytest

import server as S
from race import damage as DMG
from tests.sim.race_tools import grid, run_until


@pytest.fixture
def two():
    cars = grid(S, [("template", "a"), ("template", "b")], rules="race")
    S.SIM.parts_damage = True
    yield cars
    S.SIM.__init__()


def _place(c, s, lat, v, h_off=0.0):
    x, y, hd = S.track.point_at(s, lat)
    c.status, c.ghost, c.exit_ghost, c.grid_hold = "track", False, 0.0, False
    c.x, c.y, c.h = x, y, hd + h_off
    c.vx, c.vy = math.cos(hd) * v, math.sin(hd) * v
    c.idx, c.s, c.lat = S.track.global_project(x, y)
    c.update_track_info()


def test_healthy_car_is_neutral(two):
    a, _ = two
    assert a.dfx is DMG.NEUTRAL and a.damage == 0.0 and not a.wrecked
    assert DMG.effects(a) is DMG.NEUTRAL


def test_healthy_lap_is_the_same_with_damage_on_or_off():
    out = []
    for on in (False, True):
        cars = grid(S, [("template", "solo")])
        S.SIM.parts_damage = on
        c = cars[0]
        assert run_until(S, lambda: c.laps >= 2, 200)
        out.append((round(c.best_lap, 6), round(c.x, 4), round(c.y, 4)))
        assert c.damage == 0.0 and c.engine_temp < DMG.ENGINE_HOT
        S.SIM.__init__()
    assert out[0] == out[1]


def test_nose_into_gearbox(two):
    a, b = two
    _place(b, 500.0, 0.0, 40.0)
    _place(a, 500.0 - 5.3, 0.0, 52.0)          # a's nose just inside b's tail, 12 m/s faster
    r = S.sat(a, b)
    assert r is not None
    dv = S.resolve_pair(a, b, *r)
    assert dv > 5
    pa, pb = a.parts, b.parts
    assert max(pa["front_wing_l"], pa["front_wing_r"]) > 0.4          # the wing is what hit
    assert pb["rear_wing"] > 0.1 and pb["gearbox"] > 0.0              # the tail took it
    assert pa["rear_wing"] == 0.0 and pb["front_wing_l"] == pb["front_wing_r"] == 0.0
    assert a.dfx["bal_f"] < 1.0 < a.dfx["bal_r"]                      # no front wing: understeer
    assert b.dfx["drag"] < 1.0 or pb["rear_wing"] < 1.0


def test_lost_wing_lies_on_the_track_and_is_cleared(two):
    a, b = two
    _place(a, 800.0, 0.0, 60.0)
    _place(b, 2000.0, 0.0, 0.0)
    DMG.add(a, "front_wing_l", 1.0)
    assert a.fallen == ["front_wing_l"] and any("front wing" in t for t in a.dmg_events)
    S.SIM.damage_news(a)
    assert len(S.SIM.debris.items) == 1 and S.SIM.debris.items[0]["kind"] == "wing"
    assert any(e["kind"] == "damage" and "front wing" in e["text"] for e in S.EVENTS)
    snap = S.SIM._snapshot(0.0)
    assert snap["debris"][0][4] == "wing" and snap["cars"][0]["parts"] or snap["cars"][1]["parts"]
    for _ in range(S.CTRL_HZ * 10):                                   # slides to a stop on the track
        S.SIM.debris.step([], 1.0 / S.CTRL_HZ, S.SIM.t, S.track, S.HALF_WIDTH + S.KERB, S.WALL)
        S.SIM.t += 1.0 / S.CTRL_HZ
    d = S.SIM.debris.items[0]
    assert d["vx"] == d["vy"] == 0.0 and abs(d["lat"]) < S.WALL
    S.SIM.t += DMG.Debris.CLEAR_ON + 1
    S.SIM.debris.step([], 0.05, S.SIM.t, S.track, S.HALF_WIDTH + S.KERB, S.WALL)
    assert not S.SIM.debris.items                                     # the marshals took it


def test_running_over_debris_kicks_it_and_can_cut_a_tyre(two, monkeypatch):
    a, b = two
    _place(b, 2000.0, 0.0, 0.0)
    deb = S.SIM.debris
    x, y, _ = S.track.point_at(600.0, 0.8)                             # where a's left tyres pass
    deb.spawn("shard", x, y, 0.0, 0.0, car_id=b.id, t=0.0, track=S.track)
    monkeypatch.setitem(DMG.Debris.CUT, "shard", 10.0)                 # make the cut certain
    _place(a, 595.0, 0.0, 60.0)
    a._deb_prev = (a.x, a.y)
    _place(a, 605.0, 0.0, 60.0)
    evs = deb.step([a, b], 0.05, 1.0, S.track, S.HALF_WIDTH + S.KERB, S.WALL)
    assert evs and evs[0][0] is a
    assert max(a.leak) > 0.0 and a.leak[0] + a.leak[2] > 0.0           # a LEFT tyre
    assert math.hypot(deb.items[0]["vx"], deb.items[0]["vy"]) > 5.0    # kicked away


def test_puncture_deflates_and_a_flat_tears_up_the_floor(two):
    a, _ = two
    _place(a, 300.0, 0.0, 60.0)
    a.drng.seed(1)
    assert DMG.puncture(a, 3)
    g0 = a.grip()
    for _ in range(40 * S.CTRL_HZ):
        DMG.tick(a, 1.0 / S.CTRL_HZ, 0.0)
    assert a.parts["tyre_rr"] == 1.0 and a.parts["floor"] > 0.05
    assert a.grip() < g0 and a.dfx["pull"] < 0                         # a right-side flat pulls right
    assert not a.wrecked


def test_overheating_without_sidepods(two):
    a, _ = two
    _place(a, 300.0, 0.0, 85.0)
    a.throttle = 1.0
    for _ in range(30 * S.CTRL_HZ):
        DMG.tick(a, 1.0 / S.CTRL_HZ, 0.0)
    assert a.engine_temp < DMG.ENGINE_HOT and a.parts["engine"] == 0.0   # healthy at full power: fine
    DMG.add(a, "sidepod_l", 1.0)
    DMG.add(a, "sidepod_r", 1.0)
    a.dfx = DMG.effects(a)
    hot = 0.0
    for _ in range(30 * S.CTRL_HZ):
        DMG.tick(a, 1.0 / S.CTRL_HZ, 0.0)
        hot = max(hot, a.engine_temp)
    assert hot > DMG.ENGINE_HOT + 20 and a.parts["engine"] > 0.1      # it cooks (and a hurt engine makes less heat)


def test_broken_suspension_is_a_tow_and_30s_in_a_race(two):
    """Like rally: the wreck stops where it is, nobody drives it, and the truck takes it WRECK_TOW_S later."""
    a, b = two
    S.SIM.phase = "race"
    _place(a, 1000.0, 0.0, 50.0)
    _place(b, 3000.0, 0.0, 0.0)
    DMG.add(a, "susp_fl", 1.0)
    assert a.wrecked
    S.SIM.step(1.0 / S.PHYS_HZ)
    assert a.status == "track" and a.wreck_at is not None
    assert any("is out of it: broken wheel, front left" in e["text"] for e in S.EVENTS)
    S.SIM.apply_controls(a, {"throttle": 1.0, "steer": 0.5})       # the bot can't drive a wreck
    assert a.throttle == 0.0 and a.brake == 1.0 and a.steer == 0.0
    snap = next(c for c in S.SIM.snapshot()["cars"] if c["id"] == a.id)
    assert snap["out"] == "broken wheel, front left"
    for _ in range(int(S.WRECK_TOW_S * S.PHYS_HZ) + 2):
        S.SIM.step(1.0 / S.PHYS_HZ)
    assert a.status == "boxed" and a.penalty >= S.WRECK_PENALTY_S and a.wreck_at is None   # (+ track limits if it slid off)
    assert any("broken wheel, front left" in e["text"] for e in S.EVENTS)
    assert a.damage == 0.0 and not any(a.parts.values())


def test_repair_list_times_and_new_tyres(two):
    a, _ = two
    DMG.add(a, "front_wing_r", 0.4)
    DMG.add(a, "floor", 0.5)
    DMG.puncture(a, 1)
    a.service = {"tyres": 4, "repair": ["front_wing_r"]}
    a.park(0.0)
    t_nose = a.service_left
    assert t_nose == pytest.approx(0.3 + 2.4 + DMG.NOSE_S)
    a.finish_service()
    assert a.parts["front_wing_r"] == 0.0 and a.parts["floor"] == 0.5   # only what was asked
    assert a.parts["tyre_fr"] == 0.0 and a.leak == [0.0] * 4            # new tyres: no puncture
    a.service = {"tyres": 0, "repair": True}
    a.park(0.0)
    assert a.service_left == pytest.approx(0.3 + DMG.REPAIR_S["floor"] * 0.5)
    a.finish_service()
    assert not any(a.parts.values())


def test_legacy_figure_and_setter(two):
    a, _ = two
    a.damage = 0.4
    assert a.damage == pytest.approx(0.4, abs=0.1) and not a.wrecked
    a.damage = 1.0
    assert a.wrecked
    a.damage = 0.0
    assert not any(a.parts.values()) and a.dfx is DMG.NEUTRAL


def test_v4_world_line(two):
    a, b = two
    DMG.add(a, "rear_wing", 0.5)
    import json
    w = json.loads(S.SIM.world_line([a, b], trial=True))
    x4 = w["x4"]
    assert x4["cars"][str(a.id)]["parts"] == {"rear_wing": 0.5} and x4["enabled"]
    assert x4["cars"][str(a.id)]["visible"]["rear_wing"] == 0.5


def test_a_bent_corner_past_wheel_break_is_a_broken_wheel(two):
    a, _ = two
    DMG.add(a, "susp_rr", DMG.WHEEL_BREAK - 0.05)
    assert a.parts["susp_rr"] < 1.0 and not a.wrecked
    DMG.add(a, "susp_rr", 0.06)
    assert a.parts["susp_rr"] == 1.0 and a.wrecked
    assert DMG.wreck_cause(a) == "broken wheel, rear right"


def test_a_big_hit_on_a_wheel_can_tear_it_off(two):
    a, _ = two
    torn = 0
    for k in range(40):
        a.drng.seed(k)
        DMG.reset(a)
        DMG.hurt(a, 1.8, 1.0, 0.9, "wall")             # square on the front left tyre, hard
        assert a.parts["susp_fl"] == 1.0
        if a.woff & 1:
            torn += 1
            assert "wheel_fl" in a.fallen and DMG.wreck_cause(a) == "lost the front left wheel"
            assert DMG.visible(a)["wheel_fl"] == "off"
    assert 10 < torn < 40                               # usually off, sometimes hanging on its tether
    DMG.reset(a)
    DMG.add(a, "susp_fl", 0.7)
    DMG.hurt(a, 1.8, 1.0, 0.13, "wall")                 # a small one on a bent corner breaks it: the wheel stays on
    DMG.add(a, "susp_fl", 1.0)
    assert not a.woff


def test_wheels_off_roll_away_as_debris(two):
    a, _ = two
    a.fallen.append("wheel_rl")
    deb = DMG.Debris()
    deb.drop_from(a, 0.0, S.track)
    assert [d["kind"] for d in deb.items] == ["wheel"]


def test_a_tap_leaves_a_wing_hanging_not_gone(two):
    a, _ = two
    for _ in range(30):
        DMG.hurt(a, 2.6, 0.5, 0.025, "car")              # many brushes on the nose
    assert DMG.PANEL_LOOSE - 1e-9 <= a.parts["front_wing_l"] < 1.0 and not a.fallen
    DMG.hurt(a, 2.6, 0.5, 0.2, "car")                    # then a real one
    assert a.parts["front_wing_l"] == 1.0 and "front_wing_l" in a.fallen


def test_a_light_knock_counts_for_less(two):
    a, b = two
    DMG.hurt(a, 2.6, 0.5, 0.02, "car")
    DMG.hurt(b, 2.6, 0.5, 0.2, "car")
    assert a.parts["front_wing_l"] < 0.02 * DMG.WING_FRAGILE * 0.5
    assert b.parts["front_wing_l"] > 0.6


def test_hits_leave_marks_and_a_rebuild_clears_them(two):
    a, b = two
    _place(b, 500.0, 0.0, 40.0)
    _place(a, 500.0 - 5.3, 0.0, 52.0)
    r = S.sat(a, b)
    S.resolve_pair(a, b, *r)
    assert a.marks and b.marks
    assert all(len(m) in (5, 6) and 0 <= m[4] <= math.pi for m in a.marks + b.marks)
    for k in range(40):
        DMG.mark(a, 0.1 * k, 0.0, 0.2, 0, 0.0)
    assert len(a.marks) <= DMG.MARK_MAX
    snap = S.SIM.snapshot()
    me = next(c for c in snap["cars"] if c["id"] == a.id)
    assert me["mk"] == a.marks
    DMG.repair(a, list(DMG.REPAIRABLE))
    assert a.marks == [] and a.woff == 0


def _tbone(two, at, v=28.0):
    """a's nose square into b's left side at body x = at, a doing v m/s across"""
    a, b = two
    _place(b, 800.0, 0.0, 0.0)
    hx, hy = math.cos(b.h), math.sin(b.h)
    lx, ly = -hy, hx                                       # b's left
    a.x, a.y = b.x + hx * at + lx * (1.0 + 2.8 - 0.15), b.y + hy * at + ly * (1.0 + 2.8 - 0.15)
    a.h = math.atan2(-ly, -lx)                              # pointing at b
    a.vx, a.vy = -lx * v, -ly * v
    a.idx, a.s, a.lat = S.track.global_project(a.x, a.y)
    r = S.sat(a, b)
    assert r is not None
    S.resolve_pair(a, b, *r)
    return a, b


def test_tbone_in_the_middle_folds_the_car_and_it_burns(two):
    a, b = _tbone(two, 0.0)
    assert b.bent and abs(abs(b.bent[1]) - DMG.TBONE_BEND) < 1e-3 and b.bent[1] > 0   # hit on the left: + (nose swings left)
    assert b.fire and b.nodrv and b.wrecked and DMG.wreck_cause(b) == "T-boned, chassis broken"
    assert a.parts["front_wing_l"] == a.parts["front_wing_r"] == 1.0                 # the nose that did it is gone
    d = DMG.deform(b)
    assert d["bend"] and d["fire"] and d["nodrv"] and d["d"]
    DMG.reset(b)
    assert DMG.deform(b) is None and not b.wrecked


def test_tbone_on_the_nose_takes_the_whole_front_wing(two):
    a, b = _tbone(two, 2.0)
    assert b.parts["front_wing_l"] == b.parts["front_wing_r"] == 1.0
    assert not b.bent and not b.fire


def test_tbone_on_the_tail_takes_the_rear_wing(two):
    a, b = _tbone(two, -2.0)
    assert b.parts["rear_wing"] == 1.0 and not b.bent


def test_a_slow_side_touch_is_only_a_dent(two):
    a, b = _tbone(two, 0.0, v=6.0)
    assert not b.bent and b.dents
    assert any(abs(d[0] - 0.45) < 1e-6 for d in b.dents)            # the sidepod intake crumples


def test_the_snapshot_tells_the_viewer_what_the_crew_is_doing(two):
    """A quick stop: tyres + a new nose at the box. A long rebuild: pushed back into the garage and out again."""
    a, _ = two
    DMG.add(a, "front_wing_l", 0.5)
    DMG.puncture(a, 3)
    a.service = {"tyres": 2, "repair": ["front_wing_l"]}
    a.park(0.0)
    snap = next(c for c in S.SIM.snapshot()["cars"] if c["id"] == a.id)
    pit = snap["pit"]
    assert pit["T"] == pytest.approx(a.service_left) and pit["left"] == pytest.approx(a.service_left)
    assert pit["ty"] == 2 and pit["wm"] & 8 and bin(pit["wm"]).count("1") == 2      # the punctured rear right is one
    assert pit["nose"] == 1 and pit["g"] == 0 and pit["rep"] == ["front_wing_l"]
    a.finish_service()
    S.SIM._snap = None                                                                # (one shared snapshot per frame)
    assert next(c for c in S.SIM.snapshot()["cars"] if c["id"] == a.id)["pit"] is None
    DMG.add(a, "gearbox", 0.9)
    a.service = {"tyres": 4, "repair": True}
    a.park(0.0)
    assert a.pit_svc["g"] == 1 and a.pit_svc["pi"] == S.GARAGE_PUSH_S
    assert a.service_left == pytest.approx(0.3 + 2.4 + 0.9 * DMG.REPAIR_S["gearbox"] + 2 * S.GARAGE_PUSH_S)
    assert any("pushed back into the garage" in e["text"] for e in S.EVENTS)


def test_a_garage_repair_is_finished_before_the_car_is_pushed_out(two):
    """The viewer shows the push back out to the box: the car must already be fixed for it (no healing on the way)."""
    a, _ = two
    DMG.add(a, "gearbox", 0.9)
    DMG.add(a, "front_wing_l", 1.0)
    a.service = {"tyres": 4, "repair": True}
    a.park(0.0)
    a.release = False
    po = a.pit_svc["po"]
    while a.service_left > po + 0.05:
        a.step_pit_v2(0.05)
    assert a.parts["gearbox"] > 0 and not a.serviced
    a.step_pit_v2(0.1)
    assert a.serviced and a.parts["gearbox"] == 0.0 and a.parts["front_wing_l"] == 0.0 and a.service_left > 0
    assert a.status == "boxed"
    while a.service_left > 0:
        a.step_pit_v2(0.05)
    assert a.status == "boxed" and a.service_left == 0.0


def test_a_heavy_hit_square_on_crushes_the_nose_in_and_a_new_nose_puts_it_right(two):
    a, b = two
    _place(b, 500.0, 0.0, 30.0)
    _place(a, 500.0 - 5.3, 0.0, 58.0)                      # a runs into the back of b at 28 m/s
    S.resolve_pair(a, b, *S.sat(a, b))
    assert 0.0 < a.nose <= 1.0 and b.nose == 0.0           # the nose that did it folds in; the gearbox it hit doesn't
    assert DMG.deform(a)["n"] == round(a.nose, 2)
    DMG.repair(a, ["front_wing_l", "front_wing_r"])        # a new nose
    assert a.nose == 0.0


def test_a_tap_does_not_crush_the_nose(two):
    a, b = two
    _place(b, 500.0, 0.0, 40.0)
    _place(a, 500.0 - 5.3, 0.0, 43.0)
    S.resolve_pair(a, b, *S.sat(a, b))
    assert a.nose == 0.0


def test_the_car_that_tbones_another_crushes_its_nose(two):
    a, b = _tbone(two, 0.0)
    assert a.nose == 1.0 and DMG.deform(a)["n"] == 1.0
