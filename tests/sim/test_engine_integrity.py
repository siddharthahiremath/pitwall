"""Regression cases for timing, session boundaries and car physics on Classic, on the point-mass car and on the
rigid-body car of API v4 (race/vehicle.py)."""
import math

import pytest

import server as S
from race.director import Director, MAX_RACE_S
from race.divisions import allocate
from race.store import Store
from race.weather import Weather
from tests.sim.race_tools import bot

DT = 1 / S.PHYS_HZ


@pytest.fixture(params=["point mass", "rigid body"])
def sim(request, monkeypatch, tmp_path):
    S.set_world()
    sim = S.Sim()
    if request.param == "rigid body":     # as a live server starts it
        sim.adaptive = sim.parts_damage = sim.vdyn = sim.tyre_barriers = True
    monkeypatch.setattr(S, "SIM", sim)
    monkeypatch.setattr(S, "STATS", {})
    monkeypatch.setattr(S, "LIVE", {})
    monkeypatch.setattr(S, "LIVE_FILE", str(tmp_path / "live.json"))
    monkeypatch.setattr(S, "HOSTS", {})
    d = sim.director = Director(S, str(tmp_path), laps_total=10)
    d.slot = dict(race_id="2026-12-01-0800", type="classic", quali_at=0)
    d.phase = sim.phase = sim.rules = "race"
    d.race_t0 = 0
    return sim


def car(sim, slot=0, api=3):
    cid = len(sim.cars) + 1
    c = S.Car(cid, f"driver{cid}", 1, bot("template"), slot, "#fff")
    c.worker.api = api
    if api >= 2:
        c.apply_setup(S.SETUP.NEUTRAL)
    sim.cars[c.name] = c
    sim.director.seen_laps[c.id] = c.laps
    if sim.vdyn:
        sim.update_conditions([c])
        c.put_in_box(first=True)
    return c


def place(c, s, lat=0, speed=0):
    c.status, c.idx = "track", S.track.idx_at(s)
    c.x, c.y, c.h = S.track.point_at(s, lat)
    c.vx, c.vy = speed * math.cos(c.h), speed * math.sin(c.h)
    c.update_track_info()


@pytest.mark.parametrize("slot", [0, 27, 28, 29, 41])
@pytest.mark.parametrize("api", [1, 3])
def test_pit_lap_is_counted_once_after_service(sim, slot, api):
    c = car(sim, slot, api)
    place(c, S.track.pit_entry_s + .2, speed=22)
    c.laps = sim.director.seen_laps[c.id] = 9
    c.cp, c.lap_start = [True] * 3, 0.
    c.release, c.pit_req = "auto", True
    prev = sim.timing.progress(c)
    for _ in range(130 * S.PHYS_HZ):
        sim.step(DT)
        progress = sim.timing.progress(c)
        assert prev - .01 <= progress <= prev + 3
        prev = progress
        if c.status == "boxed":
            assert c.laps == 9 and not sim.director.finish
        if c.status == "track" and c.pit_stops:
            break
    assert c.status == "track" and c.pit_stops == 1
    assert sim.director.finish_laps[c.name] == c.laps == 10
    assert c.laps - c.tyre_laps0 == 1


def test_entry_width_blend_and_telemetry(sim):
    c = car(sim)
    c.pit_req = True
    place(c, S.track.pit_entry_s + 24.9, -20)
    sim.step(DT)
    assert c.status == "track"
    place(c, S.track.pit_entry_s + 24.9, 3.9)
    c.wake, c.drs = .8, 1
    sim.step(DT)
    assert c.status == "pit_in" and c.wake == c.drs == 0
    assert sim.v2_extras([c])["cars"]["1"]["pit"]["timing_u"] == S.track.pit_timing_u
    sim.step(DT)
    assert c.speed < 7


@pytest.mark.parametrize("wreck", [True, False])
@pytest.mark.parametrize("slot", [0, 32])
def test_recovery_serves_debt_and_invalidates_the_interrupted_lap(sim, slot, wreck):
    c = car(sim, slot)
    place(c, .76 * S.L)
    c.penalty, c.wake, c.ers_now = 5, .5, 150000
    c.cp, c.flying, c.lap_start = [True] * 3, True, 0
    c.damage, c.stuck = (1., 0) if wreck else (0., 10.)
    sim.timing.update([c], 0)
    sim.step(DT)
    if wreck and sim.parts_damage:       # the wreck lies there until the recovery truck comes
        assert c.status == "track" and c.wreck_at is not None
        sim.t += 2 * S.WRECK_TOW_S
        sim.step(DT)
    assert c.pen_left == c.penalty == (35 if wreck else 5)
    assert c.status == "boxed" and c.ers_now == c.wake == 0
    assert not any(c.cp) and not c.flying and c.lap_start is None
    assert c.id not in sim.timing.absk
    c.release = True
    for _ in range(90 * S.PHYS_HZ):
        sim.step(DT)
        if c.status == "track":
            break
    assert c.status == "track" and c.laps == 0 and c.penalty == 0
    assert sim.timing.absk[c.id] == sim.timing._k(c)


@pytest.mark.parametrize("slot", [0, 32])
def test_box_reset_does_not_complete_the_lap(sim, slot):
    """POST /api/my/box from three quarters round: the rest of the lap was never driven."""
    c = car(sim, slot)
    place(c, .765 * S.L)
    c.laps = sim.director.seen_laps[c.id] = 4
    c.cp, c.flying, c.lap_start, c.release = [True] * 3, True, 0., "auto"
    sim.timing.update([c], 0)
    before = sim.timing.progress(c)
    sim.reset_to_box(c)
    assert c.status == "boxed" and sim.timing.progress(c) < before
    for _ in range(90 * S.PHYS_HZ):
        sim.step(DT)
        if c.status == "track":
            break
    assert c.status == "track" and c.laps == 4 and c.last_lap is None and c.best_lap is None


def test_box_reset_during_a_stop_keeps_the_lap(sim):
    c = car(sim)
    c.laps = sim.director.seen_laps[c.id] = 4
    c.cp, c.lap_start, c.release = [True] * 3, 0., "auto"      # drove the whole lap, stopped in its box
    sim.reset_to_box(c)
    for _ in range(90 * S.PHYS_HZ):
        sim.step(DT)
        if c.status == "track":
            break
    assert c.status == "track" and c.laps == 5


def test_restart_preserves_one_charge_per_incident(sim):
    a, b = car(sim), car(sim, 1)
    place(a, S.L - 100, 9.)
    sim.track_limits([a], DT)
    b.status, b.pit_u, b.pit_v = "pit_in", 150, 30
    b._pose_from_pit()
    b.check_pit_speed()
    S.save_live()
    S.LIVE.update(S.load_json(S.LIVE_FILE, {})["cars"])
    sim.cars.clear()
    a, b = car(sim), car(sim, 1)
    sim.track_limits([a], DT)
    b.check_pit_speed()
    assert a.penalty == 5 and b.penalty == 40


@pytest.mark.parametrize("distance, lat, penalty", [(.20, 8.495, 5), (.05, 8.475, 0)])
def test_limits_at_the_finish_pose(sim, distance, lat, penalty):
    c = car(sim)
    place(c, S.L - distance, lat, 30)
    c.vy += 4
    c.cp = [True] * 3
    c.laps = sim.director.seen_laps[c.id] = 9
    assert not c.four_wheels_off()
    sim.step(DT)
    assert c.name in sim.director.finish and c.four_wheels_off()
    sim.step(DT)
    assert c.penalty == penalty
    if penalty:
        assert c.viol_log[-1]["lap"] == 10


def test_out_lap_and_next_flying_lap(sim):
    c, d = car(sim), sim.director
    sim.phase = d.phase = "quali"
    c.lap_start, c.flying = 0., False
    for elapsed in (80., 162.):
        sim.t = elapsed
        place(c, S.L - .05, speed=25.)
        c.cp = [True] * 3
        sim.step(DT)
        assert c.flying
        if elapsed == 80:
            assert not d.quali
    assert d.quali[c.name] == 82.


def test_flag_batch_and_runoff(sim):
    back, winner, pitting = car(sim), car(sim, 1), car(sim, 2)
    d = sim.director
    sim.t = 600
    back.laps, winner.laps = 9, 10
    winner.last_lap = 60.
    d.on_step()
    assert list(d.finish) == [winner.name, back.name]
    winner.laps, winner.last_lap = 11, 50.
    d.on_step()
    assert d.fastest == (winner.name, 60.)
    for pitting.status in ("pit_in", "boxed", "pit_out"):
        d.update()
        assert d.phase == "race"
    pitting.laps = 9
    d.on_step()
    assert d.finish[pitting.name] == sim.t


@pytest.mark.parametrize("restart", [True, False])
def test_same_tick_photo_finish_survives_classification(sim, restart):
    second, first = car(sim), car(sim, 1)
    sim.t = 600
    for c, fraction in [(second, .8), (first, .2)]:
        c.laps, c.crossing_fraction = 10, fraction
    sim.director.on_step()
    if restart:
        sim.director.restore(sim.director.state())
    else:
        sim.director.results()
    assert [r["car"] for r in sim.director.last_results["rows"]] == [first.name, second.name]


def test_time_cap_waits_for_leader(sim):
    back, leader = car(sim), car(sim, 1)
    d = sim.director
    sim.t = MAX_RACE_S + 1
    place(back, .1)
    place(leader, 1000)
    leader.laps = d.seen_laps[leader.id] = back.laps = 7
    d.on_step()
    assert d.flag_t is None
    leader.laps += 1
    d.on_step()
    assert list(d.finish) == [leader.name]


def test_void_only_blocks_affected_division_pair(tmp_path):
    ranked = list("abcdef")
    state = allocate(tmp_path, "one", ranked, 2, {})
    Store(tmp_path).save_race("one", "results", dict(rows=[], void=True))
    for sub, owners in (("support", "cd"), ("f3", "ef")):
        rows = [dict(owner=o, pos=i + 1, classified=True) for i, o in enumerate(owners)]
        Store(tmp_path / sub).save_race("one", "results", dict(rows=rows))
    state = allocate(tmp_path, "two", ranked, 2, state)
    assert state["teams"] == dict(a=1, b=1, c=3, d=3, e=2, f=2)
    assert [j["id"] for j in state["pending"]] == ["two"]


def test_grid_resets_setup_budget_and_pit_state(sim):
    c = car(sim)
    c.deploy_lap, c.penalty, c.service_left, c.drs = 4e6, 5., 3., 1.
    c._plan, c.tl_armed, c.off_track = (4, "hard", True), False, True
    sim.director.form_grid()
    assert c.deploy_lap == c.penalty == c.service_left == c.drs == 0
    assert c.tl_armed and not c.off_track and c._plan is None


@pytest.mark.parametrize("compound", ["wet", "inter"])
def test_wet_service_and_two_tyre_assist(sim, compound):
    c = car(sim, api=2)
    sim.apply_controls(c, {"tyre": compound})
    c.park(0)
    c.finish_service()
    assert c.compound == compound
    c.worker.api = 3
    sim.apply_controls(c, {"service": {"tyres": 2}})
    c.park(0)
    assert c._plan[:2] == (2, compound)


def test_adaptive_start_and_practice_drs(sim):
    c = car(sim)
    sim.rules, sim.adaptive = "practice", True
    place(c, S.track.s[S.DRS_MASK.index(False) + 3])
    for i in range(1, 121):
        sim.apply_controls(c, {"drs": 100})
        sim.step(DT)
        assert sim.tick == i // 6
    assert c.drs == 0
    place(c, S.track.s[S.DRS_MASK.index(True) + 3])
    sim.apply_controls(c, {"drs": 100, "brake": .1})
    sim.step(DT)
    assert c.drs == 0 and not sim.v2_extras([c])["cars"]["1"]["drs_available"]
    sim.apply_controls(c, {"drs": 100})
    sim.step(DT)
    assert c.drs > 0


def test_cache_and_snapshot_follow_current_weather(sim):
    c = car(sim)
    place(c, 100.)
    sim.weather = Weather(1, cells=[])
    sim.v2_extras([c])
    sim.weather = Weather(2, cells=[(0, 300, .9)])
    sim.adaptive, sim.weather.w = True, .85
    sim.update_conditions([c])
    assert sim.v2_extras([c])["weather"]["forecast"] == sim.weather.forecast()
    assert sim.snapshot()["cars"][0]["grip"] == round(c.contact_grip(), 3)


@pytest.mark.parametrize("speed, room", [(2., 100000), (20., 1)])
def test_harvest_respects_available_energy_and_capacity(sim, speed, room):
    c = car(sim)
    place(c, S.L - 100, speed=speed)
    c.ers_cmd, c.soc = -1, c.ers_cap - room
    initial = c.soc
    c.step_track(DT)
    harvested = -c.ers_now * DT
    assert 0 < harvested <= c.mass * (speed**2 - c.speed**2) / 2
    assert c.soc - initial == pytest.approx(harvested * S.V2["ers_efficiency"])
    assert c.soc <= c.ers_cap


def test_collision_conserves_momentum_for_unequal_masses(sim):
    a, b = car(sim), car(sim, 1)
    a.mass, b.mass = 788, 830
    a.x, b.x, a.y, b.y, a.vx = -2, 2, 0, 0, 10
    S.resolve_pair(a, b, .1, (1, 0), (0, 0))
    assert a.mass * a.vx + b.mass * b.vx == pytest.approx(7880)
    assert 10 - a.vx > b.vx


def test_the_lighter_car_is_hurt_more(sim):
    """A car late in its fuel load against one on a full tank."""
    a, b = car(sim), car(sim, 1)
    a.mass, b.mass = 800, 880
    a.x, b.x, a.y, b.y, a.h, b.h, a.vx = -2.7, 2.7, 0, 0, 0, math.pi, 40
    S.resolve_pair(a, b, .1, (1, 0), (0, 0))
    assert a.damage > b.damage > 0


def test_running_dry_after_the_flag_costs_nothing(sim):
    if not sim.vdyn:
        pytest.skip("the point-mass car carries no fuel")
    for done, owed in ((False, S.WRECK_PENALTY_S), (True, 0)):
        c = car(sim, len(sim.cars))
        place(c, .5 * S.L)
        c.fuel, c.dry = 0., True
        if done:
            sim.director.finish[c.name] = 1.
        sim.tow(c)
        assert c.penalty == c.pen_left == owed and c.fuel > 0 and not c.dry


def test_a_restart_keeps_the_service_in_progress(sim):
    c = car(sim, api=2)
    c.status, c.service_left, c._plan, c.serviced = "boxed", 3., (4, "hard", True), False
    S.save_live()
    S.LIVE.update(S.load_json(S.LIVE_FILE, {})["cars"])
    sim.cars.clear()
    c = car(sim, api=2)      # (a new Car picks up what was saved)
    assert c.service_left == 3. and list(c._plan) == [4, "hard", True] and not c.serviced


def test_safety_car_rebases_pit_rejoin(sim, monkeypatch):
    monkeypatch.setattr(S, "SAFETY_CAR", True)
    a, b = car(sim), car(sim, 1)
    place(a, 200, speed=40)
    place(b, 100, speed=40)
    sim.incident("test")
    a.status, b.s = "pit_in", 300
    for t in (1, 12, 13, 24):
        if t == 13:
            a.status = "track"
        sim.t = t
        sim.sc_rules([a, b], {}, 0)
    assert b.penalty == 0
    a.s = 350
    for t in (25, 36):
        sim.t = t
        sim.sc_rules([a, b], {}, 0)
    assert a.penalty == 5
