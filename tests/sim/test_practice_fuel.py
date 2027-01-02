"""The practice server's crew refuels at every stop (docs: "Outside a race, a pit stop refuels"); in a race it never does."""
import math

import pytest

import server as S
from race import vehicle as V
from tests.sim.race_tools import grid, run_until


def stop(monkeypatch, bot, practice):
    """One pit stop with 1 kg left -> the car once it has left its box."""
    c = grid(S, [(bot, "a")], rules="practice" if practice else "race")[0]
    S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    monkeypatch.setattr(S, "PRACTICE", practice)         # (the practice server has no director and never sets a phase)
    c.status, c.pit_u, c.pit_v, c._rail_key = "pit_in", S.track.box_u(c.slot) - 25.0, 10.0, None
    V.fill(c, 1.0)
    c.next_tyre = "hard"
    assert run_until(S, lambda: c.status == "pit_out", 40.0)
    return c


@pytest.fixture(autouse=True)
def clean():
    yield
    S.SIM.__init__()


@pytest.mark.parametrize("bot", ("template", "v2_template", "v4_template"))
def test_a_stop_in_practice_refuels(monkeypatch, bot):
    c = stop(monkeypatch, bot, True)
    assert c.fuel == pytest.approx(V.session_fuel("practice", S.L), abs=0.2) and c.mass > c.mass_dry + 5.0


@pytest.mark.parametrize("bot", ("template", "v2_template", "v4_template"))
def test_a_stop_in_a_race_does_not(monkeypatch, bot):
    assert stop(monkeypatch, bot, False).fuel <= 1.0


def nearly_empty(bot, phase, laps):
    """A car at speed 300 m before the pit entry, with fuel for the way there and so many hard laps after it."""
    c = grid(S, [(bot, "a")], rules="race")[0]
    S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    S.SIM.phase = phase
    x, y, c.h = S.track.point_at(S.track.pit_entry_s - 300.0, 0.0)
    c.status, c.x, c.y, c.vx, c.vy = "track", x, y, 70.0 * math.cos(c.h), 70.0 * math.sin(c.h)
    c.idx, c.s, c.lat = S.track.global_project(x, y)
    c.update_track_info()
    V.fill(c, V.session_fuel("quali", S.L))
    c.fuel = V.lap_fuel(S.L) * (300.0 / S.L + laps)
    return c


@pytest.mark.parametrize("bot, laps", (("template", 1.0), ("v2_template", 1.0), ("v4_template", 1.0), ("template", 1.15)))
def test_the_crew_calls_a_car_in_before_it_runs_dry_in_qualifying(bot, laps):
    """The six laps of the crew's load are gone after 8 of the 15 minutes, and an older bot can't know: it stopped on the road.
    A little more than the crew wants to see at the entry must do for one more lap at racing speed, to the entry again."""
    c = nearly_empty(bot, "quali", laps)
    assert run_until(S, lambda: c.dry or c.status == "pit_in", 200.0) and not c.dry
    assert (c.dist > S.L) == (laps > 1.1)
    assert run_until(S, lambda: c.fuel > 0.9 * V.session_fuel("quali", S.L), 300.0)


@pytest.mark.parametrize("bot", ("template", "v4_template"))
def test_nobody_is_called_in_for_fuel_in_a_race(bot):
    c = nearly_empty(bot, "race", 0.5)
    assert run_until(S, lambda: c.status != "track" or c.pit_req or 100.0 < c.s - S.track.pit_entry_s, 60.0)
    assert c.status == "track" and not c.pit_req


def test_a_v4_bot_that_decides_about_its_stops_is_not_called_in():
    c = nearly_empty("v4_template", "quali", 0.5)
    S.SIM.apply_controls(c, {"throttle": 1.0, "pit": False})
    assert not c.pit_req
    S.SIM.apply_controls(c, {"throttle": 1.0})
    assert c.pit_req


def test_the_box_button_refuels_in_practice(monkeypatch):
    c = stop(monkeypatch, "template", True)
    V.fill(c, 1.0)
    c.put_in_box(wait=2.0)
    assert c.fuel > 5.0
