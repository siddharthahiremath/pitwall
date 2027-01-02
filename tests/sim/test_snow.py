"""Snow: a cold race weekend, where what falls covers the track instead of wetting it."""
import json
import random

import pytest

import server as S
from race import dynamics as DYN
from race import weather as WX

POUR = [(0, 4000, 0.8)]


def after(w, seconds, traffic=0.6):
    for _ in range(int(seconds / 0.5)):
        w.step(0.5, traffic)
    return w


def test_about_one_weekend_in_twenty_is_cold_and_always_snows():
    all_ = [WX.Weather(s) for s in range(4000)]
    cold = [w for w in all_ if w.snow]
    assert 0.035 < len(cold) / len(all_) < 0.065
    assert all(w.cells for w in cold)
    assert not WX.Weather(cold[0].seed, cells=POUR).snow, "a rain script given by hand stays rain"


def test_rain_weekends_are_exactly_as_before():
    """The cold draw has its own random stream: nothing about a normal weekend moves."""
    for seed in range(60):
        w = WX.Weather(seed)
        if w.snow:
            continue
        rng, cells = random.Random(seed), []
        if rng.random() < WX.DEFAULT_RAIN_CHANCE:
            for _ in range(1 + (rng.random() < 0.35)):
                cells.append((rng.uniform(0, 0.55 * 95 * 60.0), rng.uniform(6, 25) * 60.0, rng.uniform(0.3, 1.0)))
        assert w.cells == sorted(cells)
        assert set(w.public()) == {"rain", "wetness", "kind", "sky", "grip"} and "snow" not in w.dump()


def test_snow_covers_the_track_and_melts_away():
    w = after(WX.Weather(1, cells=[(0, 600, 1.0)], sky="fair", snow=True), 600)
    assert 0.6 < w.cover < 1.0 and w.public()["snow"] == w.cover
    peak = w.cover
    after(w, 1800)
    assert w.cover < 0.3 * peak and not w.public()["snowing"]


def test_every_tyre_loses_grip_and_wets_cope_best():
    w = after(WX.Weather(1, cells=POUR, sky="fair", snow=True), 900)
    g, dry = w.public()["grip"], WX.Weather(1, cells=[]).public()["grip"]
    assert g["wet"] > g["inter"] * 0.97 and min(g["inter"], g["wet"]) > 1.25 * max(g["soft"], g["medium"], g["hard"])
    assert all(g[k] < dry[k] for k in g)
    assert min(g.values()) > 0.3, "slow, not undriveable"


def test_survives_a_restart_and_reaches_the_other_divisions():
    w = after(WX.Weather(5, cells=POUR, snow=True), 400)
    again = WX.Weather.load(json.loads(json.dumps(w.dump())))
    assert again.public() == w.public() and again.sky == w.sky
    old = WX.Weather.load({"seed": 5, "cells": [[0, 60, 1.0]], "t": 3.0, "w": 0.2})       # saved by an older server
    assert not old.snow and old.w == 0.2


class Car:
    status, grid_hold, surface = "track", False, "asphalt"
    lat, s, x, y, h, speed = 0.0, 0.0, 0.0, 0.0, 0.0, 60.0


def test_cars_sweep_a_line_and_the_air_is_cold(monkeypatch):
    env = DYN.Conditions(400.0, 3)
    env.deep = True
    monkeypatch.setattr(DYN.AERO, "wake_step", lambda *a: None)
    w = after(WX.Weather(3, cells=POUR, snow=True), 900)
    car = Car()
    car.dirty = 0.0
    before = None
    for k in range(4000):
        car.s = (car.s + 3.0) % 400.0
        env.step([car], w, 0.05)
        before = before or car.road_grip
    centre, side = env.sample(4, 1)[0], env.sample(4, 0)[0]
    assert env.snow_at(4, 1) < 0.75 * env.snow_at(4, 0) and centre > side + 0.05
    assert -4 <= env.air <= 4 and env.temp < 10
    assert car.road_grip > before


@pytest.mark.parametrize("vdyn", [False, True])
def test_a_race_in_the_snow_runs(vdyn):
    """Bots of every generation get round: slower than in the dry, none stuck."""
    from tests.sim.race_tools import grid
    laps = {}
    for name, weather in (("dry", None), ("snow", True)):
        cars = grid(S, [("template", "a"), ("v3_template", "b"), ("v4_template", "c")], rules="race")
        S.SIM.adaptive = S.SIM.parts_damage = True
        S.SIM.vdyn = vdyn
        w = None
        if weather:
            w = after(WX.Weather(2, cells=POUR, sky="fair", snow=True), 600)
        S.SIM.weather, S.SIM.phase, S.SIM.rules = w, "race", "race"
        for _ in range(150 * S.PHYS_HZ):
            S.SIM.step(1.0 / S.PHYS_HZ)
        laps[name] = [c.dist for c in cars]
        snap = S.SIM._snapshot(0)
        if weather:
            assert snap["weather"]["snow"] > 0.4 and snap["weather"]["snowing"] is True
            assert json.loads(S.SIM.world_line(cars, trial=True))["x2"]["weather"]["snow"] > 0.4
    print(vdyn, laps)
    for d, s in zip(laps["dry"], laps["snow"]):
        assert 0.4 * d < s < 0.97 * d
    S.SIM.__init__()


def test_radio_says_snow():
    from race.radio import SNOW_LINES, T
    r = S.new_radio(1)
    r.snow = True
    for k, snow in SNOW_LINES.items():
        assert T[snow] and "rain" not in r.pick(k, x=3).lower()


def test_the_tyre_choice_and_drs_see_the_snow():
    """The melt water alone would leave cars on slicks, with DRS open, on a white track."""
    w = WX.Weather(1, cells=[(0, 900, 0.3)], sky="fair", snow=True)
    off = water_only = 0
    for _ in range(2400):
        w.step(1.0, 0.6)
        tyre = w.legacy_tyre("medium")
        g = w.public()["grip"]
        off += g[tyre] < 0.92 * max(g.values())
        water_only += g["wet" if w.w > 0.75 else "inter" if w.w > 0.3 else "medium"] < 0.92 * max(g.values())
        if g["medium"] < 0.72:
            assert w.slippery()
    print(off, water_only)
    assert off < 150 and off < 0.4 * water_only, "seconds on a tyre 8% or more off the best one"
    rain = WX.Weather(1, cells=[(0, 900, 0.8)], sky="fair")
    for _ in range(1500):
        rain.step(1.0, 0.6)
        assert rain.tyre_wet() == rain.w and rain.slippery() == (rain.w >= 0.35)
