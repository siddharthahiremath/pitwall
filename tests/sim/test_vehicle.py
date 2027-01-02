"""The rigid-body car (race/vehicle.py, Sim.vdyn): what it does on a flat plane, against the old car and a real F1 car.

The car is driven open loop straight through vehicle.step, with no track under it, so every number here is the model's
own: no bot, no pit lane, no weather.
"""
import json
import math

import pytest

import server as S
from botapi import v4 as V4
from race import aero as A
from race import dynamics as D
from race import vehicle as V
from tests.sim.race_tools import grid

DT = 1.0 / S.PHYS_HZ


def _calm(env):
    env.winds.base = 0.0
    env.winds._events = {k: (False, 0, 1, 0, 0) for k in range(-2, 4000)}
    env.winds.shimmer = []


@pytest.fixture
def car():
    c = grid(S, [("v4_template", "a")], rules="practice")[0]
    S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    S.SIM.update_conditions([c])
    _calm(S.SIM.conditions)
    c.wvec, c.rho_rel, c.road_grip = (0.0, 0.0), 1.0, 1.0
    c.status = "track"
    c.x = c.y = c.h = c.vx = c.vy = c.omega = c.lat = 0.0
    c.temps, c.tsurf, c.tcore = [94.0] * 4, [94.0] * 4, [94.0] * 4      # mediums in their window
    c.wheel_grip = [1.0] * 4
    V.reset(c)
    V.fill(c, 5.0)
    yield c
    S.SIM.__init__()


def step(c, n=1, throttle=0.0, brake=0.0, steer=0.0):
    c.throttle, c.brake, c.steer = throttle, brake, steer
    for _ in range(n):
        V.step(c, DT, S.P, S.V2, S.SIM, c.h, 1e9, 1.0, 0.0)


def old_grip(v):
    """The old point-mass car's grip at speed v (server.Car.grip on new tyres, dry asphalt), m/s^2."""
    return S.P["mu"] * (9.81 + S.P["k_down"] * v * v)


def steer_for(c, share):
    """The steering input that asks the old car for `share` of its grip at the speed the car has now."""
    v = max(c.speed, 5.0)
    return math.atan(share * old_grip(v) * V.WHEELBASE / (v * v)) / S.P["max_steer"]


# ------------------------------------------------------------------ straight line: engine, gears, brakes
def test_launch_matches_a_formula_one_car(car):
    """0-100 km/h in about 2.6 s, 0-200 in under 5.5, 0-300 in about 9-11, and a top speed past 330 km/h in eighth."""
    marks, t, gears = {}, 0.0, [car.gear]
    while t < 26.0:
        step(car, throttle=1.0)
        t += DT
        if car.gear != gears[-1]:
            gears.append(car.gear)
        for kmh in (100, 200, 300):
            if kmh not in marks and car.speed * 3.6 >= kmh:
                marks[kmh] = t
    assert 2.2 < marks[100] < 3.2, marks
    assert 4.0 < marks[200] < 5.6, marks
    assert 7.5 < marks[300] < 11.0, marks
    assert 92.0 < car.speed < 102.0, car.speed                 # 331-367 km/h
    assert gears == [1, 2, 3, 4, 5, 6, 7, 8], gears            # one upshift at a time, no hunting
    assert V.RPM_FLAT < car.rpm < V.RPM_LIMIT, car.rpm
    assert abs(car.y) < 0.05 and abs(car.h) < 1e-3             # dead straight


def test_gearbox_holds_a_commanded_gear_and_never_downshifts_into_the_limiter(car):
    car.vx = 80.0
    car.gear, car.gear_cmd = 7, 2
    step(car, 30, throttle=0.3)
    top = V.RPM_REF * car.speed / V.GEAR_TOP[car.gear - 1]
    assert car.gear > 2 and top < V.RPM_LIMIT, (car.gear, top)  # second at 80 m/s would be far past the limiter
    car.gear_cmd = 8
    step(car, 30, throttle=1.0)
    assert car.gear == 8
    assert V.gear_for(20.0) == 1 and V.gear_for(100.0) == 8
    assert [V.gear_for(v, V.gear_for(v)) for v in (30, 50, 70, 90)] == [V.gear_for(v) for v in (30, 50, 70, 90)]


def test_power_falls_off_low_in_the_rev_range(car):
    assert V.power_shape(V.RPM_FLAT / 2) == pytest.approx(0.5)
    assert V.power_shape(V.RPM_FLAT) == V.power_shape(V.RPM_REF) == 1.0
    assert V.power_shape(V.RPM_LIMIT) == 0.0


@pytest.mark.parametrize("v0", [88.0, 45.0])
def test_abs_braking_matches_the_old_car_and_stays_straight(car, v0):
    car.vx = v0
    step(car, 24, brake=1.0)                                   # let the load settle on the nose
    ratios = []
    for _ in range(60):
        step(car, brake=1.0)
        v = car.speed
        old = 0.93 * old_grip(v) + S.P["k_drag"] * v * v + S.P["rolling"]
        ratios.append(-car.a_long / old)
    assert 0.93 < min(ratios) and max(ratios) < 1.12, (min(ratios), max(ratios))
    assert car.lockm == 0 and max(car.flat) == 0.0
    assert abs(car.y) < 0.05 and abs(car.h) < 1e-3


def test_braking_from_200_kmh_like_a_formula_one_car(car):
    """A real car stops from 200 km/h in roughly 55-65 m, pulling about 4 g at the start (more from higher speed)."""
    car.vx = 200 / 3.6
    x0, peak = car.x, 0.0
    while car.speed > 0.5:
        step(car, brake=1.0)
        peak = max(peak, -car.a_long / 9.81)
    assert 40.0 < car.x - x0 < 75.0, car.x - x0
    assert 3.0 < peak < 5.5, peak


# ------------------------------------------------------------------ cornering, steering, the aids
@pytest.mark.parametrize("v0", [45.0, 75.0])
def test_cornering_limit_is_the_old_cars(car, v0):
    """Asked for a little more than the old car could hold, it corners at 0.97-1.12 of the old limit without spinning."""
    car.vx = v0
    best = 0.0
    for i in range(170):
        step(car, throttle=0.25, steer=min(1.0, i / 20.0) * steer_for(car, 1.15))
        if i > 60:
            best = max(best, abs(car.a_lat) / old_grip(car.speed))
        assert abs(car.slip_r) < 0.25, (i, car.slip_r)
    assert 0.97 < best < 1.12, best


@pytest.mark.parametrize("v0", [30.0, 50.0, 80.0])
def test_the_car_follows_the_path_the_steering_asks_for(car, v0):
    """Below the limit the yaw rate is the old car's v tan(angle) / wheelbase, at any speed."""
    car.vx = v0
    got = []
    for i in range(140):
        st = min(1.0, i / 20.0) * steer_for(car, 0.6)
        step(car, throttle=0.3, steer=st)
        if i > 80:
            got.append(car.omega / (car.speed * math.tan(st * S.P["max_steer"]) / V.WHEELBASE))
    assert 0.97 < min(got) and max(got) < 1.03, (min(got), max(got))
    assert abs(car.a_lat) / old_grip(car.speed) == pytest.approx(0.6, abs=0.04)


def test_without_the_servo_the_car_understeers(car):
    """Steering the road wheels directly, the same input turns the car less: the fronts need slip to make the force."""
    car.vx = 70.0
    car.sas_on = False
    for i in range(140):
        st = min(1.0, i / 20.0) * steer_for(car, 0.6)
        step(car, throttle=0.3, steer=st)
    kin = car.speed * math.tan(st * S.P["max_steer"]) / V.WHEELBASE
    assert 0.6 < car.omega / kin < 0.95, car.omega / kin
    assert car.delta == pytest.approx(st * S.P["max_steer"], abs=1e-6)


@pytest.mark.parametrize("brake", [0.3, 0.6])
def test_trail_braking_keeps_most_of_the_old_cars_cornering(car, brake):
    car.vx = 70.0
    lat = []
    for i in range(84):
        step(car, brake=brake, steer=min(1.0, i / 18.0) * steer_for(car, 1.0))
        if i > 42:
            lat.append(abs(car.a_lat) / old_grip(car.speed))
        assert abs(car.slip_r) < 0.2
    old = math.sqrt(1 - (0.93 * brake) ** 2)
    assert sum(lat) / len(lat) > 0.9 * old, (sum(lat) / len(lat), old)


def test_power_goes_through_the_rear_tyres_only(car):
    """Cornering at 90 % of the limit there is little grip left to drive with: the old car kept accelerating hard."""
    car.vx = 45.0
    acc = []
    for i in range(120):
        step(car, throttle=1.0, steer=min(1.0, i / 20.0) * steer_for(car, 0.9))
        if i > 70:
            acc.append(car.a_long)
    straight = S.P["max_drive_accel"]
    assert -1.0 < sum(acc) / len(acc) < 0.6 * straight, sum(acc) / len(acc)
    assert car.spinm == 0                                      # traction control: no wheelspin
    assert abs(car.slip_r) < 0.12


def test_no_abs_locks_wheels_and_flat_spots_them(car):
    car.vx = 80.0
    car.abs_on = False
    step(car, 60, brake=1.0)
    assert car.lockm, "nothing locked"
    locked = [i for i in range(4) if car.lockm >> i & 1]
    assert all(car.flat[i] > 0.01 for i in locked), car.flat
    grip = [V.tyre_state(car, i) for i in range(4)]
    assert min(grip) < 1.0
    V.reset_tyres(car)                                         # a new set
    assert max(car.flat) == 0.0


def test_locked_wheels_stop_the_car_later_than_abs(car):
    def stop(abs_on):
        V.reset(car)
        V.reset_tyres(car)
        car.tsurf, car.tcore = [94.0] * 4, [94.0] * 4
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx = 70.0
        car.abs_on = abs_on
        while car.speed > 1.0:
            step(car, brake=1.0)
        return car.x
    assert stop(False) > 1.05 * stop(True)


def test_locked_fronts_do_not_steer(car):
    car.vx = 70.0
    car.abs_on, car.brake_bias = False, 0.65
    step(car, 70, brake=1.0, steer=0.25)
    assert car.lockm & 3 == 3, car.lockm
    assert abs(car.omega) < 0.12, car.omega                    # ploughs straight on


def test_no_traction_control_spins_the_rears(car):
    car.vx = 14.0
    car.tc_on = False
    v0 = car.speed
    step(car, 60, throttle=1.0)
    assert car.spinm & 12, car.spinm
    spun = car.speed - v0
    hot = sum(car.qheat[2:])
    V.reset(car)
    car.x = car.y = car.h = car.vy = car.omega = 0.0
    car.vx, car.tc_on = 14.0, True
    car.qheat = [0.0] * 4
    step(car, 60, throttle=1.0)
    assert car.spinm == 0
    assert car.speed - 14.0 > 1.1 * spun                       # the gripping car pulls away
    assert hot > 3 * sum(car.qheat[2:])                        # and the spinning one cooks its tyres


def test_stability_control_catches_a_slide(car):
    """A big yaw kick at speed: with the aids the car comes back, without them it goes round."""
    def kick(aids):
        V.reset(car)
        car.x = car.y = car.h = car.vy = 0.0
        car.vx = 60.0
        car.esc_on = car.sas_on = aids
        car.omega = 3.0
        worst = 0.0
        for _ in range(360):
            step(car, throttle=0.2)
            worst = max(worst, abs(car.slip_r))
        return worst, abs(car.omega), abs(car.h)
    slip, yaw, turned = kick(True)
    assert slip < 0.25 and yaw < 0.05 and turned < 0.4, (slip, yaw, turned)
    slip_raw, _, turned_raw = kick(False)
    assert slip_raw > 1.0 and turned_raw > 1.5, (slip_raw, turned_raw)       # backwards


# ------------------------------------------------------------------ fuel
def test_fuel_burns_with_power_and_is_weight(car):
    V.fill(car, 60.0)
    assert car.mass == pytest.approx(car.mass_dry + 60.0)
    car.vx = 85.0
    step(car, 1200, throttle=1.0)                              # 10 s flat out near top speed
    used = 60.0 - car.fuel
    assert 0.22 < used < 0.29, used                            # 100 kg/h = 0.278 kg in 10 s
    f0 = car.fuel
    step(car, 600, throttle=0.0)
    assert 0.0 < f0 - car.fuel < 0.02                          # closed throttle: a trickle
    V.tick(car, 0.05, S.SIM.conditions, S.L)
    assert car.mass == pytest.approx(car.mass_dry + car.fuel)


def test_a_full_tank_is_slower(car):
    def to_300(kg):
        V.reset(car)
        car.x = car.y = car.h = car.vx = car.vy = car.omega = 0.0
        V.fill(car, kg)
        t = 0.0
        while car.speed * 3.6 < 300:
            step(car, throttle=1.0)
            t += DT
        return t
    light, heavy = to_300(5.0), to_300(105.0)                  # (off the line both are traction limited)
    assert 1.04 * light < heavy < 1.15 * light, (light, heavy)


def test_the_aero_numbers_are_the_cars_forces_whatever_is_in_the_tank(car):
    """Fuel is weight, not wing: what a bot reads is what presses on the wheels, and ClA / CdA do not grow with the load."""
    seen = []
    for kg in (2.0, 110.0):
        V.reset(car)
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx = 70.0
        V.fill(car, kg)
        step(car, throttle=0.3)
        n = A.numbers(car)
        assert n["downforce_n"] == pytest.approx(sum(car.fz) - car.mass * V.G, abs=2.0), kg
        assert n["drag_n"] == pytest.approx(car.mass_dry * car.kd * car.al ** 2, abs=2.0), kg
        seen.append((n["cla"], n["cda"]))
    assert seen[0] == seen[1], seen


def test_engine_modes_trade_power_for_fuel(car):
    out = {}
    for mode in range(3):
        V.reset(car)
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx, car.emode = 80.0, mode
        V.fill(car, 30.0)
        step(car, 240, throttle=1.0)
        out[mode] = (car.p_ice, 30.0 - car.fuel)
    assert out[0][0] < out[1][0] < out[2][0]
    assert out[0][1] < out[1][1] < out[2][1]
    assert out[0][1] / out[1][1] == pytest.approx(V.MODE_BURN[0], rel=0.03)


def test_an_empty_tank_stops_the_engine(car):
    V.fill(car, 0.004)
    car.vx = 60.0
    step(car, 240, throttle=1.0)
    assert car.dry and car.fuel == 0.0
    assert car.p_ice == 0.0 and car.a_long < 0.0
    assert V.fuel_numbers(car, S.L)["empty"] is True


def test_a_car_in_the_pits_is_not_at_full_speed_in_seventh():
    """The gear, the revs and the power of the last metre of track stayed until the car was back on it."""
    c = grid(S, [("v2_template", "a")], rules="race")[0]
    S.SIM.adaptive = S.SIM.vdyn = True
    S.SIM.update_conditions([c])
    c.status = "track"
    c.vx = c.vy = 0.0
    c.gear, c.rpm, c.p_ice, c.aero, c.al = 7, 11800.0, 760e3, (7000.0, 25.0, 36.0, 0.46), 85.0
    c.status = "boxed"
    S.SIM.update_conditions([c])
    n = V.numbers(c)
    assert (n["gear"], n["rpm"], n["power_kw"]) == (1, V.RPM_IDLE, 0.0) and A.numbers(c)["downforce_n"] == 0
    c.status, c.vx = "pit_out", 22.0
    S.SIM.update_conditions([c])
    assert c.gear == V.gear_for(22.0, 1) and c.rpm == pytest.approx(V.RPM_REF * 22.0 / V.GEAR_TOP[c.gear - 1])


def test_an_empty_tank_does_not_reverse_either(car):
    """A dry car backed around at 8 m/s for as long as its bot liked: never stuck, so never towed in and fuelled."""
    V.fill(car, 0.0)
    car.dry = True
    step(car, 600, throttle=-1.0)
    assert car.speed < 1.0, car.speed
    V.fill(car, 5.0)
    step(car, 600, throttle=-1.0)
    assert car.speed > 7.0, car.speed                          # with fuel it does


def test_the_fuel_flow_a_bot_reads_is_what_the_tank_loses(car):
    for throttle in (1.0, 0.4, 0.0):
        V.reset(car)
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx = 80.0
        V.fill(car, 50.0)
        step(car, 5, throttle=throttle)
        f0 = car.fuel
        step(car, throttle=throttle)
        told = V.fuel_numbers(car, S.L)["flow_kg_h"]
        assert told == pytest.approx((f0 - car.fuel) / DT * 3600.0, abs=0.06), throttle
    V.fill(car, 0.0)
    car.dry = True
    step(car, throttle=1.0)
    assert V.fuel_numbers(car, S.L)["flow_kg_h"] == 0.0


def test_the_crew_fuels_for_the_session():
    per = V.lap_fuel(S.L)
    race = V.session_fuel("race", S.L, 20)
    assert race == pytest.approx(per * 20 * V.FUEL_MARGIN + V.FUEL_RESERVE)
    assert V.session_fuel("quali", S.L) < V.session_fuel("practice", S.L) < race
    assert V.session_fuel("race", S.L, 500) == V.FUEL_TANK       # never more than the tank
    assert V.session_fuel("race", S.L, 20, plan=33.0) == 33.0     # a v4 bot's own load wins
    assert V.session_fuel("race", S.L, 20, plan=0.1) == V.FUEL_MIN


def test_auto_mode_goes_lean_when_the_fuel_will_not_last(car):
    car.laps, car.s = 3, 100.0
    V.fill(car, V.lap_fuel(S.L) * 2.0)
    car.fuel_mark = (3, car.fuel)
    V.tick(car, 0.05, S.SIM.conditions, S.L, laps_to_go=5)
    assert car.emode == 0
    V.tick(car, 0.05, S.SIM.conditions, S.L, laps_to_go=1)
    assert car.emode == 1
    car.emode_auto, car.emode = False, 2                       # the bot chose: left alone
    V.tick(car, 0.05, S.SIM.conditions, S.L, laps_to_go=5)
    assert car.emode == 2


# ------------------------------------------------------------------ tyre temperatures and scars
def test_sliding_heats_the_surface_first_and_the_core_slowly(car):
    env = S.SIM.conditions
    car.vx = 60.0
    for i in range(360):                                       # 3 s of hard cornering
        step(car, throttle=0.3, steer=min(1.0, i / 20.0) * steer_for(car, 1.1))
        if i % 6 == 5:
            V.tick(car, 0.05, env, S.L)
    out = 1 if car.a_lat > 0 else 0                            # the loaded front
    assert car.tsurf[out] > 94.0 + 6.0, car.tsurf
    assert car.tsurf[out] - 94.0 > 2.5 * (car.tcore[out] - 94.0), (car.tsurf, car.tcore)
    assert car.tsurf[out] > car.tsurf[1 - out]
    assert car.temps[out] == pytest.approx(V.BLEND_SURF * car.tsurf[out] + (1 - V.BLEND_SURF) * car.tcore[out])
    hot = car.tsurf[out]
    for i in range(600):                                       # 5 s in a straight line: the surface comes back
        step(car, throttle=0.3)
        if i % 6 == 5:
            V.tick(car, 0.05, env, S.L)
    assert car.tsurf[out] < hot - 4.0


def test_a_cold_tyre_that_slides_grains_and_heals_in_its_window(car):
    env = S.SIM.conditions
    car.tcore = [60.0] * 4
    car.vx = 50.0
    car.qheat = [40000.0] * 4                                  # a slide's worth of heat this tick
    V.tick(car, 0.05, env, S.L)
    assert min(car.grain) > 0.0
    g = car.grain[0]
    assert V.tyre_state(car, 0) == pytest.approx(1 - V.GRAIN_GRIP * g)
    car.tcore = [94.0] * 4
    for _ in range(200):
        V.tick(car, 0.05, env, S.L)
    assert car.grain[0] < g


def test_a_cooked_core_blisters(car):
    env = S.SIM.conditions
    car.vx = 50.0
    opt = D.OPTIMUM[car.compound]
    car.tcore = [opt + V.BLISTER_OVER - 2.0] * 4
    V.tick(car, 0.05, env, S.L)
    assert max(car.blister) == 0.0
    car.tcore = [opt + V.BLISTER_OVER + 15.0] * 4
    for _ in range(100):
        car.tcore = [opt + V.BLISTER_OVER + 15.0] * 4
        V.tick(car, 0.05, env, S.L)
    assert 0.05 < car.blister[0] < 0.5, car.blister
    assert V.tyre_state(car, 0) == pytest.approx(1 - V.BLISTER_GRIP * car.blister[0])


def test_the_grip_number_bots_read_is_the_weaker_axle(car):
    car.wheel_grip = [1.0, 0.8, 1.0, 1.0]                      # a cooked right front
    assert V.axle_grip(car) == pytest.approx(0.2 * 1.0 + 0.8 * 0.8)
    car.wheel_grip = [0.9] * 4
    assert V.axle_grip(car) == pytest.approx(0.9)


# ------------------------------------------------------------------ standing water
def test_aquaplaning_rises_with_depth_and_speed_and_the_tread_fights_it():
    assert V.aquaplane(0.3, 90.0, "soft") == 0.0               # a damp track: slicks still touch
    assert 0.0 < V.aquaplane(1.0, 60.0, "medium") < V.aquaplane(1.0, 90.0, "medium")
    assert V.aquaplane(2.0, 70.0, "medium") > V.aquaplane(1.0, 70.0, "medium")
    assert V.aquaplane(2.0, 70.0, "inter") == 0.0 < V.aquaplane(3.5, 70.0, "inter")
    assert V.aquaplane(4.0, 70.0, "wet") == 0.0 < V.aquaplane(6.0, 70.0, "wet")
    assert V.aquaplane(3.0, 70.0, "inter", wear=0.9) > V.aquaplane(3.0, 70.0, "inter", wear=0.0)
    assert V.aquaplane(30.0, 100.0, "soft") == 1.0


def test_an_aquaplaning_car_loses_grip_and_is_dragged(car):
    def corner(aqua, depth):
        V.reset(car)
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx, car.aqua, car.depth = 60.0, aqua, depth
        best = 0.0
        for i in range(150):
            step(car, throttle=0.3, steer=min(1.0, i / 20.0) * steer_for(car, 1.15))
            if i > 60:
                best = max(best, abs(car.a_lat))
        return best
    dry, half, full = corner(0.0, 0.0), corner(0.5, 2.0), corner(1.0, 4.0)
    assert full < half < dry
    assert full < (1 - 0.9 * V.AQUA_GRIP) * dry, (full, dry)    # the fronts are floating: it barely turns

    def coast(depth):
        V.reset(car)
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx, car.depth = 60.0, depth
        step(car, 240)
        return car.speed
    assert coast(4.0) < coast(0.0) - 0.3                        # and the water drags it


@pytest.mark.parametrize("compound,wet", [("soft", 0.0), ("medium", 0.5), ("hard", 1.0), ("inter", 1.0), ("wet", 1.0)])
def test_a_car_that_stopped_in_the_gravel_can_drive_out(car, compound, wet):
    """At rest with all four wheels off the road, even on slicks in the rain and with a puncture: it gets going, forwards and backwards.
    Loose ground still stops a car that arrives at speed."""
    from race import weather as WX

    def on_gravel(n, throttle, v0=0.0):
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx, car.lat, car.compound, car.local_wet = v0, 14.0, compound, wet
        car.wet_c = WX.grip_at(compound, wet) / WX.GRIP[compound][0]
        car.wheel_grip = [0.9] * 4
        V.reset(car)
        car.throttle, car.brake, car.steer = throttle, 0.0, 0.0
        for _ in range(n):
            V.step(car, DT, S.P, S.V2, S.SIM, car.h, 6.0, 1.0, 0.0)
        return car.x

    assert on_gravel(round(6.0 / DT), 1.0) > 7.0, "forwards"
    assert on_gravel(round(6.0 / DT), -1.0) < -5.0, "backwards"
    on_gravel(round(10.0 / DT), 0.0, v0=40.0)
    assert car.speed < 9.0, "and it is braked as before"
    car.dfx = dict(car.dfx, roll=0.6)
    assert on_gravel(round(8.0 / DT), 1.0) > 4.0, "with a flat tyre"


def test_water_stands_where_the_track_holds_it():
    env = D.Conditions(S.L, "puddles")
    assert max(env.depth(i, lane) for i in range(len(env.pool)) for lane in range(3)) == 0.0   # dry
    env.wet, env.storm = 0.9, 0.0
    depths = [env.depth(i, lane) for i in range(len(env.pool)) for lane in range(3)]
    assert min(depths) > 0.5 and max(depths) > 1.5 * min(depths), (min(depths), max(depths))


# ------------------------------------------------------------------ the server around it
def test_the_old_car_is_untouched_when_the_switch_is_off():
    c = grid(S, [("v4_template", "a")], rules="practice")[0]
    S.SIM.adaptive = True
    assert S.SIM.vdyn is False
    c.fuel = 3.0
    S.SIM.update_conditions([c])
    for _ in range(600):
        S.SIM.step(DT)
    assert c.fuel == 3.0 and c.mass == c.mass_dry              # nothing burned, nothing carried
    world = json.loads(S.SIM.world_line([c], trial=True))
    assert "vdyn" not in world["x4"] and "vdyn" not in world["x4"]["cars"][str(c.id)]
    assert len(S.SIM.conditions.map[0][0]) == 4
    S.SIM.__init__()


def test_running_dry_is_announced_once_and_the_car_is_towed_and_refuelled():
    c = grid(S, [("template", "a")], rules="race")[0]       # (in practice the crew fills it before it leaves)
    S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    V.fill(c, 0.35)
    went_dry = False
    while not (went_dry and c.fuel > 1.0) and S.SIM.t < 400:  # runs dry, coasts to a stop, the truck brings it home
        S.SIM.step(DT)
        went_dry = went_dry or c.dry
    said = [e for e in S.EVENTS if e["kind"] == "fuel"]
    assert len(said) == 1 and "out of fuel" in said[0]["text"], [e["text"] for e in S.EVENTS]
    assert went_dry and not c.dry and c.status != "track"     # back in its box with fuel in it
    assert c.fuel0 == pytest.approx(V.session_fuel(S.SIM.phase, S.L)) and c.mass == pytest.approx(c.mass_dry + c.fuel)
    S.SIM.__init__()


def test_v4_controls_and_their_mistakes(car):
    sim = S.SIM
    c = {"abs": False, "tc": False, "esc": False, "steer_assist": False, "gear": 3, "engine_mode": "push", "fuel_load": 42}
    sim.apply_controls_v4(car, c)
    assert c == {}                                             # all taken before the strict v2 parse
    assert (car.abs_on, car.tc_on, car.esc_on, car.sas_on) == (False, False, False, False)
    assert car.gear_cmd == 3 and car.emode == 2 and car.emode_auto is False and car.fuel_plan == 42.0
    sim.apply_controls_v4(car, {})                             # the aids and the fuel plan stay; gear and mode go back to automatic
    assert car.abs_on is False and car.fuel_plan == 42.0
    assert car.gear_cmd is None and car.emode_auto is True
    sim.apply_controls_v4(car, {"abs": True, "tc": True, "esc": True, "steer_assist": True, "fuel_load": "auto"})
    assert car.abs_on and car.tc_on and car.esc_on and car.sas_on and car.fuel_plan is None
    sim.apply_controls_v4(car, {"abs": 1, "gear": 9, "engine_mode": "turbo", "fuel_load": "lots"})
    assert car.abs_on is True and car.gear_cmd is None and car.fuel_plan is None
    log = " ".join(car.worker.log)
    for word in ("abs", "gear", "engine_mode", "fuel_load"):
        assert word in log, log
    sim.apply_controls_v4(car, {"fuel_load": 5000})
    assert car.fuel_plan == V.FUEL_TANK


@pytest.mark.parametrize("api", [1, 2, 3])
def test_older_bot_takes_over_with_default_controls(car, api):
    from types import SimpleNamespace
    host = S.BotHost((car.owner, car.path))
    host.workers[car.id] = SimpleNamespace(car=car)
    S.SIM.apply_controls_v4(car, {"abs": False, "tc": False, "esc": False, "steer_assist": False,
                                 "gear": 3, "engine_mode": "push", "fuel_load": 2})
    before = car.fuel
    host.declare_api(api)
    assert car.abs_on and car.tc_on and car.esc_on and car.sas_on
    assert car.emode == 1 and car.emode_auto and car.gear_cmd is None
    assert car.fuel_plan is None and car.fuel == before


def test_starter_saves_fuel_for_the_race_only():
    from examples.v4_template import drive
    me = {"lateral_offset": 0, "engine_temp": 80, "punctures": {"fl": {"deflated": 0}},
          "damage_parts": {"front_wing_l": 0, "front_wing_r": 0, "rear_wing": 0}, "aquaplaning": 0,
          "laps": 0, "lap_progress": .5, "fuel": {"laps_left": 6}}
    for phase in ("practice", "quali", "grid", "race"):
        out = drive({"me": me, "debris_ahead": [], "damage_rules": {"engine_hot": 120},
                     "vehicle_rules": {"fuel_tank_kg": 100}, "session": {"type": phase, "laps_total": 50}})
        assert (out.get("engine_mode") == "lean") == (phase == "race")


def test_v4_bots_see_the_car(car):
    car.status = "track"
    world = json.loads(S.SIM.world_line([car], trial=True))
    mine = world["x4"]["cars"][str(car.id)]["vdyn"]
    assert set(mine) == {"fuel", "powertrain", "wheels", "water_mm", "aquaplaning"}
    assert world["x4"]["vdyn"]["gear_top_ms"] == list(V.GEAR_TOP)
    assert len(S.SIM.conditions.map[0][0]) == 5                # grip, wetness, rubber, marbles, mm of water
    state = {"me": {"id": car.id, "s": 0.0, "wheels": {w: {"temp": 90.0} for w in D.WHEELS}}, "cars": [],
             "ahead": [{"d": 40.0, "lines": {k: {} for k in ("right", "center", "left")}}]}
    V4.sensors(state, world, S.L)
    me = state["me"]
    assert me["fuel"]["kg"] == pytest.approx(car.fuel, abs=0.01) and me["fuel"]["mode"] == "normal"
    assert me["powertrain"]["abs"] is True and me["powertrain"]["gear"] == car.gear
    assert me["wheels"]["fl"]["temp"] == 90.0 and me["wheels"]["fl"]["core_temp"] == round(car.tcore[0], 1)
    assert me["wheels"]["rr"]["locked"] is False
    assert state["vehicle_rules"]["fuel_tank_kg"] == V.FUEL_TANK
    assert state["ahead"][0]["water_mm"] == 0.0 and state["ahead"][0]["lines"]["left"]["water_mm"] == 0.0
    # the old car: the same bot gets None, not a crash
    S.SIM.vdyn = False
    world = json.loads(S.SIM.world_line([car], trial=True))
    state = {"me": {"id": car.id, "s": 0.0}, "cars": [], "ahead": []}
    V4.sensors(state, world, S.L)
    assert state["vehicle_rules"] is None and state["me"]["fuel"] is None and state["me"]["powertrain"] is None


def test_a_lap_on_the_new_car_is_the_old_cars_lap():
    """The template bot, alone, flying lap: within 2.5 % of the old car, and it stays on the road."""
    best = {}
    for vdyn in (False, True):
        c = grid(S, [("template", "a")], rules="practice")[0]
        S.SIM.adaptive = S.SIM.parts_damage = True
        S.SIM.vdyn = vdyn
        if vdyn:
            S.SIM.fuel_car(c)
        while c.laps < 3 and S.SIM.t < 400:
            S.SIM.step(DT)
        assert c.laps == 3 and c.collisions == 0, (vdyn, c.laps, c.collisions)
        best[vdyn] = c.best_lap
        if vdyn:
            assert 0.5 < c.fuel0 - c.fuel and c.fuel > 0.0
            assert all(60.0 < t < 125.0 for t in c.tcore), c.tcore
    S.SIM.__init__()
    assert abs(best[True] - best[False]) < 0.025 * best[False], best


def test_bots_of_an_older_api_have_a_weaker_engine_and_the_same_grip(car):
    """They still race, slower on the straights: API = 4 is what gets the new engine."""
    def top(api):
        V.reset(car)
        V.fill(car, 5.0)
        car.worker.bots.api = api
        assert car.api == api
        car.x = car.y = car.h = car.vy = car.omega = 0.0
        car.vx = 50.0
        for _ in range(int(6.0 / DT)):
            step(car, throttle=1.0)
        return car.speed
    new = top(4)
    assert top(3) == top(2) < new - 1.5
