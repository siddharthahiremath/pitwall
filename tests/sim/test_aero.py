"""Aerodynamics of the adaptive car (race/aero.py wired into server.Car / race/dynamics.Conditions)."""
import json
import math

import pytest

import server as S
from race import aero as A
from race import dynamics as D
from race import weather as WX
from tests.sim.race_tools import grid


@pytest.fixture
def pair():
    cars = grid(S, [("v4_template", "a"), ("v4_template", "b")], rules="race")
    S.SIM.adaptive = True
    S.SIM.parts_damage = True
    yield cars
    S.SIM.__init__()


def _place(c, s, lat, v, h_off=0.0):
    x, y, hd = S.track.point_at(s, lat)
    c.status, c.ghost, c.exit_ghost, c.grid_hold = "track", False, 0.0, False
    c.x, c.y, c.h = x, y, hd + h_off
    c.vx, c.vy = math.cos(hd + h_off) * v, math.sin(hd + h_off) * v
    c.idx, c.s, c.lat = S.track.global_project(x, y)
    c.update_track_info()


def _calm(env):
    """No wind at all: the car alone in still air."""
    env.winds.base = 0.0
    env.winds._events = {k: (False, 0, 1, 0, 0) for k in range(-2, 400)}
    env.winds.shimmer = []


def _aero(c, v=70.0, wind=(0.0, 0.0)):
    """Run one aero update for a car on the track moving at v along its heading with the given wind vector."""
    c.wvec = wind
    c.vx, c.vy = math.cos(c.h) * v, math.sin(c.h) * v
    return A.update(c, v, 0.0, S.P["k_down"] * c.k_down_m, S.P["k_drag"] * c.k_drag_m)


def test_healthy_car_alone_in_still_air_is_neutral(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 55.0)
    a.a_long = 0.0
    a.rho_rel = 1.0
    down = _aero(a, 55.0)
    assert a.df + a.dr == pytest.approx(A.CAL, abs=0.01)
    assert a.bal_f == pytest.approx(1.0, abs=0.01) and a.bal_r == pytest.approx(1.0, abs=0.01)
    # the old flat model: k_down * v^2
    assert down == pytest.approx(S.P["k_down"] * 55.0 ** 2 * A.CAL, rel=0.02)
    n = A.numbers(a)
    assert 3.0 < n["cla"] < 4.2 and 1.0 < n["cda"] < 1.6


def test_wake_cuts_the_followers_front_downforce_more_than_the_rear(pair):
    a, b = pair
    _place(b, 800.0, 0.0, 70.0)
    _place(a, 780.0, 0.0, 70.0)       # a is 20 m behind b
    S.SIM.update_conditions([a, b])
    assert a.dirty_f > 0.2 and a.dirty_f > 2 * a.dirty_r > 0
    assert b.dirty_f == 0.0 and b.dirty == 0.0           # the leader runs in clean air
    assert a.dirty > 0.5 and a.wake == a.dirty
    for c in (a, b):
        c.a_long = 0.0
    _calm(S.SIM.conditions)
    _aero(a)
    _aero(b)
    assert a.df < 0.8 * b.df and a.dr > 0.8 * b.dr
    assert a.bal_f < b.bal_f - 0.03                      # the nose lets go first: understeer
    assert a.q == pytest.approx(b.q)


def test_wake_fades_with_distance_and_sideways(pair):
    a, b = pair
    _place(b, 900.0, 0.0, 70.0)
    out = {}
    S.SIM.update_conditions([a, b])
    _calm(S.SIM.conditions)
    for name, gap, lat in (("close", 15.0, 0.0), ("far", 100.0, 0.0), ("beside", 15.0, 6.0)):
        _place(a, 900.0 - gap, lat, 70.0)
        S.SIM.update_conditions([a, b])
        out[name] = (a.dirty_f, a.tow)
    assert out["close"][0] > 4 * out["far"][0] and out["far"][0] < 0.06
    assert out["beside"][0] < 0.3 * out["close"][0]
    # the tow reaches further than the dirty air and is relatively stronger there
    assert out["far"][1] / out["close"][1] > out["far"][0] / out["close"][0]


def test_cars_ahead_stack_but_not_linearly(pair):
    a, b = pair
    c = S.Car(9, "c", 1, b.path, 2, "#fff")
    c.worker = b.worker
    S.SIM.cars[c.name] = c
    _place(a, 700.0, 0.0, 70.0)
    _place(b, 720.0, 0.0, 70.0)
    _place(c, 740.0, 0.0, 70.0)
    S.SIM.update_conditions([a, b, c])
    one = b.dirty_f                                       # b only has c ahead
    assert one > 0.15
    assert one < a.dirty_f < 2 * one                      # a has two cars ahead: more, but partial


def test_the_slipstream_a_bot_reads_is_a_share(pair):
    """Behind several cars more drag is gone than one car can take away: the share stays 1 then, drag_saved goes on."""
    a, b = pair
    c = S.Car(9, "c", 1, b.path, 2, "#fff")
    c.worker = b.worker
    S.SIM.cars[c.name] = c
    for car, s in ((a, 700.0), (b, 708.0), (c, 716.0)):
        _place(car, s, 0.0, 70.0)
    S.SIM.update_conditions([a, b, c])
    n = A.numbers(a)
    assert n["drag_saved"] > A.TOW and n["tow"] == 1.0
    assert 0.8 < A.numbers(b)["tow"] < 1.0


def test_slipstream_cuts_drag(pair):
    a, b = pair
    _place(b, 800.0, 0.0, 80.0)
    _place(a, 770.0, 0.0, 80.0)
    S.SIM.update_conditions([a, b])
    for c in (a, b):
        c.a_long = 0.0
    _calm(S.SIM.conditions)
    _aero(a, 80.0)
    _aero(b, 80.0)
    assert a.tow > 0.1 and b.tow == 0.0
    assert a.kd < 0.9 * b.kd
    # a car in the tow draws less drag force than the same car in clean air
    assert A.numbers(a)["drag_n"] < 0.9 * A.numbers(b)["drag_n"]


def test_headwind_adds_both_tailwind_removes_both(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 70.0)
    a.a_long = 0.0
    a.rho_rel = 1.0
    fx, fy = math.cos(a.h), math.sin(a.h)
    calm = _aero(a)
    d_calm = a.kd * a.al * abs(a.al)
    head = _aero(a, wind=(-10 * fx, -10 * fy))
    d_head = a.kd * a.al * abs(a.al)
    assert A.numbers(a)["headwind"] == pytest.approx(10.0, abs=0.01)
    tail = _aero(a, wind=(10 * fx, 10 * fy))
    d_tail = a.kd * a.al * abs(a.al)
    assert A.numbers(a)["headwind"] == pytest.approx(-10.0, abs=0.01)
    assert head > calm * 1.12 and tail < 0.9 * calm
    assert d_head > 1.2 * d_calm and d_tail < 0.8 * d_calm
    assert a.wind == pytest.approx(10.0)                  # the legacy tailwind field (m/s along the heading)


def test_crosswind_costs_downforce_and_pushes_sideways(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 60.0)
    a.a_long = 0.0
    a.rho_rel = 1.0
    nx, ny = -math.sin(a.h), math.cos(a.h)              # left of the car
    calm = _aero(a)
    assert a.a_side == 0.0
    side = _aero(a, wind=(15 * nx, 15 * ny))
    assert side < calm and a.a_side > 0.2               # air moving left pushes the car left
    assert A.numbers(a)["crosswind"] == pytest.approx(15.0, abs=0.01)
    other = _aero(a, wind=(-15 * nx, -15 * ny))
    assert a.a_side < -0.2 and other == pytest.approx(side, rel=0.001)


def test_hot_air_has_less_of_everything(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 70.0)
    a.a_long = 0.0
    out = []
    for temp in (16.0, 31.0):
        a.rho_rel = A.air_density(temp) / A.RHO_NEUTRAL
        out.append((_aero(a), a.kd))
    assert out[1][0] < out[0][0] and out[1][1] < out[0][1]
    assert 0.02 < 1 - out[1][0] / out[0][0] < 0.08


def test_damage_shifts_the_balance(pair):
    a, b = pair
    for c in (a, b):
        _place(c, 600.0 if c is a else 1500.0, 0.0, 70.0)
        c.a_long = 0.0
        c.rho_rel = 1.0
    _aero(a)
    healthy = (a.df + a.dr, a.bal_f, a.bal_r, a.kd)
    a.parts["front_wing_l"] = a.parts["front_wing_r"] = 0.9
    a.dfx = S.DMG.effects(a)
    _aero(a)
    assert a.bal_f < healthy[1] - 0.04 and a.df < 0.8 * .46    # no front wing: understeer
    b.parts["rear_wing"] = 1.0
    b.dfx = S.DMG.effects(b)
    _aero(b)
    assert b.bal_r < 0.9 and b.dr < 0.6 * .54 and b.kd < healthy[3]   # no rear wing: oversteer, less drag
    # the floor gives up both axles
    a.parts.update(front_wing_l=0.0, front_wing_r=0.0, floor=0.8)
    a.dfx = S.DMG.effects(a)
    _aero(a)
    assert a.df + a.dr < healthy[0] - 0.1


def test_drs_cuts_rear_downforce_and_drag(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 80.0)
    a.a_long = 0.0
    a.rho_rel = 1.0
    a.drs = 0.0
    _aero(a)
    closed = (a.dr, a.kd, a.bal_r)
    a.drs = 1.0
    _aero(a)
    assert a.dr < 0.55 * closed[0] and a.kd < 0.85 * closed[1] and a.bal_r < closed[2]


def test_ride_height_bottoming_and_kerbs():
    assert A.ride_eff(34.0) > A.ride_eff(56.0) > 0.85
    assert A.ride_eff(14.0) < A.ride_eff(34.0) - 0.15       # the floor stalls when it touches down


def test_braking_moves_the_balance_forward(pair):
    a, _ = pair
    _place(a, 600.0, 0.0, 70.0)
    a.rho_rel = 1.0
    a.a_long = 0.0
    _aero(a)
    neutral = a.bal_f
    a.a_long = -40.0
    _aero(a)
    assert a.bal_f > neutral


def test_wind_is_seeded_slow_and_gusty():
    w1, w2, w3 = A.Wind("x"), A.Wind("x"), A.Wind("y")
    ts = [i * 1.7 for i in range(400)]
    s1 = [w1.at(t, 100.0, -50.0) for t in ts]
    assert s1 == [w2.at(t, 100.0, -50.0) for t in ts]                 # same seed, same wind
    assert s1 != [w3.at(t, 100.0, -50.0) for t in ts]
    speeds = [math.hypot(v[0], v[1]) for v in s1]
    assert max(speeds) > min(speeds) + 1.0                            # it gusts
    assert max(abs(a - b) for a, b in zip(speeds, speeds[1:])) < 6.0  # but smoothly, not jumps of a gale per 1.7 s
    assert max(v[2] for v in s1) > 0.5
    # the mean drifts slowly
    m0, m1 = w1.mean(0.0), w1.mean(60.0)
    assert math.hypot(m1[0] - m0[0], m1[1] - m0[1]) < 3.0


def test_storm_blows_harder():
    for seed in range(8):
        w = A.Wind(seed)
        calm = sum(w.at(t, 0, 0)[2] ** 2 + w.mean(t)[2] ** 2 for t in range(0, 600, 5))
        storm = sum(w.at(t, 0, 0, 1.0)[2] ** 2 + w.mean(t, 1.0)[2] ** 2 for t in range(0, 600, 5))
        assert storm > 1.8 * calm
    assert A.Wind(1).mean(0.0, 1.0)[2] > A.Wind(1).mean(0.0)[2] + 4.0


def test_conditions_wind_follows_rain_and_is_reproducible():
    def run(rain):
        w = WX.Weather(7, cells=[(0.0, 1e6, rain)] if rain else [])
        w.t, w.w = 600.0, 0.0
        env = D.Conditions(5000.0, w.seed)
        out = []
        for _ in range(200):
            env.step([], w, 0.05)
            out.append(math.hypot(*env.wind))
        return out, env
    dry, e1 = run(0)
    again, _ = run(0)
    wet, e2 = run(1.0)
    assert dry == again
    assert min(wet) > max(dry) + 3.0
    assert e2.storm == 1.0 and e1.storm == 0.0


def test_the_wind_blows_on_after_a_restart():
    """The wind is a function of the race's seed and its time: the server restarted in the middle of a race (or an F2 server that
    joins the session later) makes new Conditions, and they have the wind of that moment, not that of the start."""
    w = WX.Weather(7, cells=[])
    env = D.Conditions(5000.0, w.seed)
    for _ in range(12000):                                            # ten minutes, as Sim.step and Sim.race_rules step them
        env.step([], w, 0.05)
        w.step(0.05, 0.5)
    back = WX.Weather(w.seed, cells=[])                               # race/director.py restore
    back.t, back.w = w.t, w.w
    again = D.Conditions(5000.0, w.seed)
    again.step([], back, 0.05)
    env.step([], w, 0.05)
    assert again.t == env.t and again.wind == env.wind
    assert again.wind != D.Conditions(5000.0, w.seed).winds.mean(0.05)[:2]


def test_conditions_wire_wind_wake_and_density(pair):
    a, b = pair
    S.SIM.weather = WX.Weather(5, cells=[])
    _place(b, 800.0, 0.0, 70.0)
    _place(a, 780.0, 0.0, 70.0)
    S.SIM.update_conditions([a, b])
    env = S.SIM.conditions
    assert a.wvec != (0.0, 0.0) or env.winds.base == 0
    assert a.rho_rel == env.rho_rel and 0.95 < env.rho_rel < 1.05
    assert a.dirty > 0 and a.wcross == pytest.approx(
        -a.wvec[0] * math.sin(a.h) + a.wvec[1] * math.cos(a.h))


def test_dirty_air_heats_the_front_tyres(pair):
    a, b = pair
    for c, dirty in ((a, 1.0), (b, 0.0)):
        c.dirty = dirty
        c.vx, c.vy = 70.0, 0.0
        c.a_long, c.a_lat, c.brake = 0.0, 8.0, 0.0
        c.sliding = False
        D.reset_tyres(c)
    for _ in range(600):
        for c in (a, b):
            D.update_wheels(c, 0.05, 0.8, 0.0, 30.0, 0.0)
    assert a.temps[0] > b.temps[0] + 1.0 and a.temps[2] > b.temps[2]
    assert a.temps[0] - b.temps[0] > a.temps[2] - b.temps[2]     # the fronts more than the rears


def test_same_seed_same_laps():
    out = []
    for _ in range(2):
        cars = grid(S, [("v4_template", "solo")])
        S.SIM.adaptive = True
        S.SIM.weather = WX.Weather(3, cells=[])
        c = cars[0]
        dt = 1.0 / S.PHYS_HZ
        while S.SIM.t < 40:
            S.SIM.step(dt)
        out.append((round(c.x, 6), round(c.y, 6), round(c.speed, 6)))
        S.SIM.__init__()
    assert out[0] == out[1] and out[0][2] > 30


def test_v4_bot_sees_aero_and_wind_older_api_unchanged(pair):
    a, b = pair
    _place(b, 800.0, 0.0, 70.0)
    _place(a, 780.0, 0.0, 70.0)
    S.SIM.update_conditions([a, b])
    assert a.api == 4
    world = json.loads(S.SIM.world_line([a, b]))
    x4 = world["x4"]
    n = x4["cars"][str(a.id)]["aero"]
    for k in ("downforce_n", "drag_n", "cla", "cda", "dirty_air", "tow", "headwind", "crosswind", "gust",
              "balance_front", "ride_height_mm", "air_density"):
        assert k in n
    assert n["dirty_air"] > 0.5 and x4["cars"][str(b.id)]["aero"]["dirty_air"] == 0
    assert {"speed", "dir_deg", "vx", "vy", "storm"} <= set(x4["wind"])
    st = a.worker.bots.state_for(world, a.id)
    assert st["me"]["aero"]["dirty_air"] == n["dirty_air"] and st["wind"]["speed"] == x4["wind"]["speed"]
    # a v3-only field set: the x3 block keeps its shape, the v3 sensors are still there
    assert set(world["x3"]) == {"cell", "map", "wind", "air_temp", "track_temp"} and len(world["x3"]["wind"]) == 2
    assert "wake" in st["me"] and "tailwind" in st["me"]


def test_snapshot_carries_dirty_air_and_wind(pair):
    a, b = pair
    _place(b, 800.0, 0.0, 70.0)
    _place(a, 780.0, 0.0, 70.0)
    S.SIM.update_conditions([a, b])
    snap = S.SIM.snapshot()
    row = {c["id"]: c for c in snap["cars"]}
    assert row[a.id]["dirty"] > 0.5 and row[b.id]["dirty"] == 0 and 0 <= row[a.id]["tow"] <= 1
    assert {"speed", "dir_deg", "vx", "vy"} <= set(snap["wind"])
