"""Tyre barriers (race/barriers.py wired into server.Sim with Sim.tyre_barriers): they catch a car, the concrete
bounces it."""
import json
import math
import os

import pytest

import server as S
from race import barriers as BR
from tests.sim.race_tools import ROOT, grid, run_until

DT = 1.0 / S.PHYS_HZ


@pytest.fixture
def car():
    cars = grid(S, [("template", "a")], rules="race")
    S.SIM.parts_damage = True
    S.SIM.tyre_barriers = True
    yield cars[0]
    S.SIM.__init__()


def _spot(side=-1):
    """The middle of the longest tyre run on that side: (segment, s)."""
    i0, cnt = max(S.BARRIERS.layout["left" if side > 0 else "right"], key=lambda r: r[1])
    i = (i0 + cnt // 2) % S.track.n
    return i, S.track.s[i]


def _aim(c, v, ang_deg, side=-1, lead=0.15):
    """The car `lead` s from the tyres' face at speed v, `ang_deg` off the track's direction toward them."""
    _, s = _spot(side)
    a = math.radians(ang_deg)
    face = S.WALL - BR.DEPTH
    x, y, hd = S.track.point_at(s - math.cos(a) * v * lead, side * (face - 1.0 - math.sin(a) * v * lead))
    h = hd + side * a
    c.status, c.ghost, c.exit_ghost, c.grid_hold = "track", False, 0.0, False
    c.x, c.y, c.h = x, y, h
    c.vx, c.vy = math.cos(h) * v, math.sin(h) * v
    c.omega = c.omega_ext = 0.0
    c.idx, c.s, c.lat = S.track.global_project(x, y)
    c.update_track_info()


def _crash(c, side=-1, T=4.0, steer_away=0.0, throttle=0.0):
    """Physics only (no bot), the driver's hands off: what the car does after it reaches the tyres / the wall."""
    out = {"rebound": 0.0, "dist": 0.0, "stop": None, "max_lat": 0.0, "max_corner": 0.0, "hit": False}
    t = 0.0
    while t < T:
        c.throttle, c.brake, c.steer = throttle, 0.0, (-side * steer_away if out["hit"] else 0.0)
        px, py = c.x, c.y
        c.step_track(DT)
        c.update_track_info()
        if S.SIM.tyre_barriers:
            S.barrier_collide(c)
        S.wall_collide(c)
        if S.SIM.tyre_barriers:
            S.BARRIERS.step(DT)
        corner = max(abs(S.track.project(qx, qy, c.idx, 6)[2]) for qx, qy in c.corners())
        out["max_corner"] = max(out["max_corner"], corner)
        out["max_lat"] = max(out["max_lat"], abs(c.lat))
        if not out["hit"] and corner > S.WALL - BR.DEPTH:
            out["hit"] = True
        if out["hit"]:
            n = (-S.track.nx[c.idx] * side, -S.track.ny[c.idx] * side)     # back toward the track
            out["rebound"] = max(out["rebound"], c.vx * n[0] + c.vy * n[1])
            out["dist"] += math.hypot(c.x - px, c.y - py)
            if out["stop"] is None and c.speed < 2.0:
                out["stop"] = out["dist"]
        t += DT
    out["v"] = c.speed
    out["lat"] = abs(c.lat)
    out["dmg"] = sum(c.parts.values())
    return out


def test_layout_is_what_the_viewer_gets():
    S.set_world()
    assert "barriers" not in S.GEOM                                   # bots (and the v1 golden hash) don't see it
    assert S.TRACK_VIEW["barriers"] == S.BARRIERS.layout == BR.layout(S.GEOM)
    lay = S.BARRIERS.layout
    assert lay["left"] and lay["right"] and lay["depth"] == BR.DEPTH
    fx = json.load(open(os.path.join(ROOT, "static", "fixtures", "track.json")))
    assert fx["barriers"] == BR.layout(fx)                            # the fixture track is in step with the rule
    # only the outsides of corners, and never across the pit lane
    k, n = S.GEOM["curvature"], S.track.n
    near = BR._pit_near(S.GEOM["pit"]["path"])
    for name, sd in (("left", 1), ("right", -1)):
        for i0, cnt in lay[name]:
            for i in ((i0 + j) % n for j in range(cnt)):
                assert min(k[(i + d) % n] * sd for d in range(-4, 9)) < BR.OUTSIDE_K
                assert not near(S.GEOM["wall_" + name][i])
    # the stacks sit between the concrete and the face
    for sd, i, row, x, y in BR.stacks(S.GEOM)[::37]:
        _, _, lat = S.track.project(x, y, i, 3)
        assert S.WALL - BR.DEPTH + BR.STACK_R - 0.12 < abs(lat) < S.WALL - BR.STACK_R + 0.12 and lat * sd > 0   # (chords of a curve)


def test_caught_at_216_kmh_and_30_degrees(car):
    _aim(car, 60.0, 30.0)
    r = _crash(car)
    assert r["hit"]
    assert r["rebound"] < 0.15 * 60.0 * math.sin(math.radians(30))  # restitution well under 0.15
    assert r["stop"] is not None and r["stop"] < 8.0                  # stopped within a few metres
    assert r["v"] < 0.5
    assert r["lat"] > S.WALL - BR.DEPTH - 4.0                        # still nested in / against the tyres
    assert r["max_corner"] <= S.WALL + 0.3                           # the concrete behind held


def test_concrete_bounces_more_and_hurts_more(car):
    _aim(car, 60.0, 30.0)
    tyres = _crash(car)
    car.damage = 0.0                                                  # repaired
    S.SIM.tyre_barriers = False
    _aim(car, 60.0, 30.0)
    wall = _crash(car)
    assert wall["rebound"] > 1.8 * tyres["rebound"]
    assert wall["v"] > 5.0 and tyres["v"] < 0.5                       # the concrete deflects it, the tyres hold it
    assert tyres["dmg"] < 0.8 * wall["dmg"]
    # a medium hit: the tyres save the car, the concrete doesn't
    car.damage = 0.0
    S.SIM.tyre_barriers = True
    _aim(car, 40.0, 15.0)
    tyres = _crash(car)
    car.damage = 0.0
    S.SIM.tyre_barriers = False
    _aim(car, 40.0, 15.0)
    wall = _crash(car)
    assert tyres["dmg"] < 0.1 < wall["dmg"] and tyres["dmg"] < 0.25 * wall["dmg"]


@pytest.mark.parametrize("v,ang", [(90.0, 60.0), (85.0, 90.0), (95.0, 20.0)])
def test_no_tunnelling(car, v, ang):
    _aim(car, v, ang, lead=0.05)
    r = _crash(car, T=2.0)
    assert r["hit"] and r["max_corner"] <= S.WALL + 0.6 and r["max_lat"] < S.WALL
    assert car.speed < v * 0.5


def test_a_brush_only_slows_the_car(car):
    _aim(car, 30.0, 4.0)
    r = _crash(car, T=2.0, steer_away=0.3, throttle=0.4)
    assert r["hit"] and r["v"] > 15.0 and r["dmg"] == 0.0


def test_a_caught_car_rests_quietly(car):
    _aim(car, 50.0, 25.0)
    _crash(car, T=3.0)
    x, y = car.x, car.y
    r = _crash(car, T=3.0)
    assert r["v"] < 0.2 and math.hypot(car.x - x, car.y - y) < 0.3   # no jitter, no creeping out
    assert all(sec["jolt"] < 0.05 for sec in S.BARRIERS.sec.values())   # and the tyres it rests in don't keep shaking


def test_through_the_sim_event_dent_and_snapshot(car):
    S.SIM.phase = "race"
    _aim(car, 60.0, 30.0, lead=0.1)
    v0 = car.speed
    for _ in range(int(0.6 * S.PHYS_HZ)):
        S.SIM.step(DT)
    assert any("into the tyre barrier" in e["text"] for e in S.EVENTS)
    assert car.speed < 0.3 * v0
    tw = S.SIM._snapshot(0.0)["tw"]
    assert tw and all(sd == -1 and p >= 0 and 0 <= lo <= hi <= 100 for sd, i, p, j, lo, hi in tw) and max(t[2] for t in tw) > 20
    assert len(tw) <= 3                                   # about a car's length of tyres moves, not the whole wall
    assert not any(sp for sp in S.SIM.sparks if abs(math.hypot(sp["x"] - car.x, sp["y"] - car.y)) < 6)   # no sparks off rubber
    # the dent stays a while, then the marshals put the stacks back
    car.status = "boxed"
    for _ in range(int((BR.DENT_HOLD_S + BR.DENT_FADE_S + 1) * 20)):
        S.BARRIERS.step(0.05)
    assert S.BARRIERS.public() is None and not S.BARRIERS.sec


def test_healthy_laps_are_the_same_with_barriers_on_or_off():
    out = []
    for on in (False, True):
        cars = grid(S, [("template", "solo")])
        S.SIM.tyre_barriers = on
        c = cars[0]
        assert run_until(S, lambda: c.laps >= 2, 200)
        out.append((round(c.best_lap, 6), round(c.x, 4), round(c.y, 4)))
        S.SIM.__init__()
    assert out[0] == out[1]
