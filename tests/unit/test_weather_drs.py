import pytest

import server as S
from race import weather as WX


def test_wetness_builds_and_dries():
    w = WX.Weather(1, cells=[(0, 300, 1.0)], sky="fair")
    for _ in range(int(300 / 0.05)):             # 2-minute ramp, then 3 minutes of full rain
        w.step(0.05, 0.6)
    assert 0.45 < w.w < 0.65                     # -> about half wet
    t0 = w.t
    while w.w > 0.2:
        w.step(0.05, 0.6)
    assert 10 * 60 < w.t - t0 < 25 * 60        # dries over many laps, not seconds


def test_sky_sets_how_fast_the_track_dries():
    def dry_time(sky):
        w = WX.Weather(1, cells=[], sky=sky)
        w.w = 0.6
        while w.w > 0.2:
            w.step(0.05, 0.6)
        return w.t
    cloudy, fair, sunny = dry_time("cloudy"), dry_time("fair"), dry_time("sunny")
    assert cloudy > 1.4 * fair and sunny < 0.75 * fair


def test_sky_is_seeded_and_survives_a_restore():
    skies = {WX.Weather(s).sky for s in range(60)}
    assert skies == set(WX.SKY)
    assert WX.Weather("wx-r1").sky == WX.Weather("wx-r1", cells=[(0, 60, 0.5)]).sky


def test_heavy_rain_soaks_faster_than_light():
    def wet_after(peak):
        w = WX.Weather(1, cells=[(0, 600, peak)], sky="fair")
        for _ in range(int(300 / 0.05)):
            w.step(0.05, 0.6)
        return w
    heavy, light = wet_after(0.9), wet_after(0.35)
    assert heavy.public()["kind"] == "heavy" and light.public()["kind"] == "light"
    assert heavy.w > 1.5 * light.w
    assert WX.rain_kind(0.0) == "none"


def test_compound_crossovers():
    def best(w):
        return max(WX.GRIP, key=lambda k: WX.grip_at(k, w))
    assert best(0.0) == "soft" and best(0.15) == "soft"
    assert best(0.3) == "inter" and best(0.7) == "inter"
    assert best(0.85) == "wet"


def test_forecast_is_the_same_for_everyone_and_sees_rain_coming():
    a, b = WX.Weather(5, cells=[(600, 900, 0.8)]), WX.Weather(5, cells=[(600, 900, 0.8)])
    assert a.forecast() == b.forecast()
    fc = a.forecast()
    assert fc[0]["rain_p"] < 0.5 and max(f["rain_p"] for f in fc[10:14]) > 0.5


def test_drs_gate():
    S.SIM.__init__()
    S.SIM.cars = {}
    S.SIM.rules, S.SIM.phase = "race", "race"
    from tests.sim.race_tools import bot
    car = S.Car(1, "d", 1, bot("template"), 0, "#fff")
    other = S.Car(2, "e", 1, bot("template"), 1, "#fff")
    car.status = "track"
    car.idx = next(i for i, m in enumerate(S.DRS_MASK) if m)
    car.brake = 0.0
    ok = lambda gap, laps=5: S.SIM.drs_ok(car, {car.id: (other, gap, None, None)}, laps)
    assert ok(0.99) and not ok(1.01)
    assert not ok(0.5, laps=1) and ok(0.5, laps=2)          # from lap 3
    S.SIM.sc_on = True
    assert not ok(0.5)
    S.SIM.sc_on = False
    S.SIM.weather = WX.Weather(1, cells=[])
    S.SIM.weather.w = 0.4
    assert not ok(0.5)
    S.SIM.weather = None
    car.brake = 0.3
    assert not ok(0.5)
    car.brake = 0.0
    car.idx = next(i for i, m in enumerate(S.DRS_MASK) if not m)
    assert not ok(0.5)
    S.SIM.phase = "quali"
    car.idx = next(i for i, m in enumerate(S.DRS_MASK) if m)
    assert ok(5.0)                                           # quali: free on DRS straights


def test_weather_waits_while_its_lead_runs():
    w = WX.Weather(3, cells=[(120, 600, 1.0)], sky="fair")
    w.lead = 300.0                                   # five minutes of qualifying left, then rain two minutes in
    assert all(f["intensity"] < 0.75 for f in w.forecast()[:7])
    assert w.forecast()[9]["intensity"] > 0.25 and w.rain(w.t) == 0.0
    w.lead = 0.0
    assert w.rain(120 + WX.RAMP) == 1.0


def test_forecast_shows_the_rain_that_stays_through_qualifying():
    w = WX.Weather(3, cells=[(-200, 400, 1.0)], sky="fair")
    w.open(0.0)
    w.lead = 900.0                                   # it falls for the 15 minutes left, then stops 200 s into the grid
    f = w.forecast()
    assert all(x["intensity"] > 0.2 for x in f[:15]) and f[19]["intensity"] < 0.8
    assert all(x["rain_p"] > 0.6 for x in f[:15]) and all(x["rain_p"] < 0.4 for x in f[18:])


def test_qualifying_opens_dry_or_in_rain_that_has_been_falling():
    wet = 0
    for seed in range(3000):
        w = WX.Weather("wx-%d" % seed)
        cells = list(w.cells)
        w.open()
        r = w.rain(0.0)
        assert w.t == 0.0
        if r:
            wet += 1
            assert r >= 0.3 and w.w > 0.03 and len(w.cells) == len(cells), "full strength, on a wet track"
            assert abs(w.rain(1.0) - r) < 0.02, "and not a shower that is just starting or stopping"
        else:
            assert w.w == 0.0 and w.cells == cells
    assert 0.12 < wet / 3000 < 0.18                  # a quarter of the 60% of weekends that have rain
    a, b = WX.Weather("wx-7"), WX.Weather("wx-7")
    a.open(1.0), b.open(1.0)
    assert (a.cells, a.w) == (b.cells, b.w)
