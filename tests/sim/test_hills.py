"""Hills (race/hills.py): the land under a generated track, what it does to the cars, and what bots see of it."""
import math

import numpy as np
import pytest

import server as S
from race import hills as H
from race import vehicle as V
from tests.sim.race_tools import grid
from track import Track
from trackgen import generate, pregen
from trackgen.generator import TYPES

DT = 1.0 / S.PHYS_HZ


@pytest.fixture(autouse=True)
def flat_again():
    yield
    S.SIM.__init__()
    S.SIM.cars = {}
    S.set_world(None)


def ramp(grade, curv=0.0):
    """The Classic layout on a plain slope: rises `grade` per metre along +x (a test track, no real one tilts the pits)."""
    t = Track()
    t.slope = [(grade, 0.0, curv)] * t.n
    return t


def rolling(t, x4=True, speed=50.0, heading=0.0):
    """One car placed on the centreline at speed, pointing along `heading` whatever the road does."""
    c, = grid(S, [("template", "a")], track=t)
    S.SIM.adaptive = True
    S.SIM.vdyn = S.SIM.parts_damage = x4
    if x4:
        V.reset(c)
        V.fill(c, 20.0)
    S.SIM.update_conditions([c])
    c.x, c.y, _ = t.point_at(100.0)
    c.h, c.vx, c.vy, c.omega = heading, speed * math.cos(heading), speed * math.sin(heading), 0.0
    c.idx, c.status, c.throttle, c.brake, c.steer = t.idx_at(100.0), "track", 0.0, 0.0, 0.0
    return c


@pytest.mark.parametrize("ttype", sorted(TYPES))
def test_generated_tracks_have_hills_and_level_pits(ttype):
    for seed in (1, 2, 3):
        t = generate(seed, ttype)
        z, grade, curv = map(np.array, (t.elevation, t.grade, t.vcurv))
        assert .015 < np.abs(grade).max() <= H.GRADES[ttype][1] * 1.001
        assert np.abs(curv).max() <= H.MAX_CURVATURE * 1.001
        assert np.ptp(z) > 4.0
        s = np.array(t.s)
        assert np.abs(z[(s < 270) | (s > t.length - 420)]).max() == 0.0          # grid, pit lane and garages
        assert abs(grade.sum()) * t.length / t.n < 0.5                           # a lap ends where it began


def test_hills_do_not_change_the_layout_and_survive_saving(tmp_path):
    t = generate(4, "flowing")
    pts, geo = list(t.pts), t.geometry()
    p = str(tmp_path / "t.json")
    pregen.save(t, p)
    back = pregen.load(p)
    assert back.meta["hills"] == t.meta["hills"]
    assert np.allclose(back.elevation, t.elevation, atol=.05)
    t.set_hills(None)
    assert t.pts == pts and t.slope is None
    flat = t.geometry()
    assert set(geo) - set(flat) == {"elevation", "grade", "vertical_curvature", "hills"}
    assert all(geo[k] == flat[k] for k in flat)


def test_the_classic_is_flat():
    t = Track()
    assert t.slope is None and not {"hills", "grade", "elevation"} & set(t.geometry())


@pytest.mark.parametrize("x4", [True, False], ids=["rigid body", "point mass"])
def test_gravity_pulls_along_the_slope(x4):
    dv = {}
    for grade in (-.06, 0.0, .06):
        c = rolling(ramp(grade), x4)
        for _ in range(12):
            c.throttle = c.brake = c.steer = 0.0
            c.step_track(DT)
        dv[grade] = (c.vx - 50.0) / (12 * DT)
    assert dv[.06] - dv[0.0] == pytest.approx(-9.81 * .06, abs=.03)
    assert dv[-.06] - dv[0.0] == pytest.approx(9.81 * .06, abs=.03)


@pytest.mark.parametrize("x4", [True, False], ids=["rigid body", "point mass"])
def test_the_crosswind_a_bot_reads_is_not_the_slope(x4):
    """me.aero.side_accel is the push of the crosswind (docs): a slope across the car is not in it, but the car feels it."""
    side, felt = {}, {}
    for grade in (0.0, .06):
        c = rolling(ramp(grade), x4, heading=math.pi / 2)       # the land rises to its right
        for _ in range(60):
            c.throttle = c.brake = c.steer = 0.0
            c.step_track(DT)
        side[grade], felt[grade] = S.AERO.numbers(c)["side_accel"], abs(c.a_lat) + abs(c.vx) / .5     # its tyres hold it, or it drifts
    assert side[.06] == pytest.approx(side[0.0], abs=.02)
    assert felt[.06] - felt[0.0] > .15


@pytest.mark.parametrize("x4", [True, False], ids=["rigid body", "point mass"])
def test_a_crest_takes_grip_away_and_a_dip_adds_it(x4):
    grip, load = {}, {}
    for curv in (-1 / 1500, 0.0, 1 / 1500):
        c = rolling(ramp(0.0, curv), x4, speed=60.0)
        c.step_track(DT)
        grip[curv], load[curv] = c.grip(), sum(c.fz) if x4 else 0
        assert c.g_load == pytest.approx(9.81 + 3600 * curv, rel=.01)
    a, b, d = sorted(grip)
    assert grip[a] < grip[b] < grip[d]
    if x4:
        assert load[b] - load[a] == pytest.approx(c.mass * 3600 / 1500, rel=.03)


@pytest.mark.parametrize("x4", [True, False], ids=["rigid body", "point mass"])
def test_a_stopped_car_stays_where_it_is(x4):
    c = rolling(ramp(.07), x4, speed=0.0)
    x = c.x
    for _ in range(240):
        c.throttle = c.brake = c.steer = 0.0
        c.step_track(DT)
    assert abs(c.x - x) < .01 and abs(c.vx) < .01


def test_bots_see_the_hills_and_drive_them_cleanly():
    t = generate(77, "flowing")
    seen = []
    c, = grid(S, [("v4_template", "a")], track=t)
    S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    c.put_in_box(first=True)
    state_for = c.worker.bots.state_for

    def spy(world, cid):
        st = state_for(world, cid)
        if st and st["me"]["status"] == "track":
            seen.append((st["me"]["s"], st["me"]["grade"], st["me"]["elevation"], st["ahead"][5]["grade"], st["ahead"][5]["vertical_curvature"]))
        return st
    c.worker.bots.state_for = spy
    while c.laps < 2 and S.SIM.t < 260:
        S.SIM.step(DT)
        assert not c.worker.error, c.worker.error
    assert c.laps == 2 and c.collisions == 0
    assert max(g for _, g, *_ in seen) > .02 and min(g for _, g, *_ in seen) < -.02
    s, g, z, g50, k50 = seen[len(seen) // 2]
    d = S.GEOM["elevation"]
    i = int(s / t.length * t.n)
    assert g == S.GEOM["grade"][i] and z == d[i]


def test_bots_on_a_flat_track_see_zero():
    c, = grid(S, [("v4_template", "a")])
    S.SIM.adaptive = S.SIM.vdyn = True
    for _ in range(30):
        S.SIM.step(DT)
    import json
    st = c.worker.bots.state_for(json.loads(S.SIM.world_line([c], trial=True)), c.id)
    assert st["me"]["grade"] == 0.0 and st["ahead"][0]["grade"] == 0.0 and st["ahead"][0]["vertical_curvature"] == 0.0
