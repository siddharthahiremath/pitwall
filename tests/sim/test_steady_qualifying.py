"""Qualifying keeps the weather it starts with, dry or wet, and the race carries on from there."""
import pytest

import server as S
from tests.sim.test_race_weekend import run_day

DRY = [(1.0, 6000.0, 1.0)]           # pours from the first second the weather's clock runs
WET = [(-900.0, 6000.0, 0.7)]        # has been raining for 15 minutes


@pytest.mark.parametrize("cells", [DRY, WET], ids=["dry", "wet"])
def test_same_rain_and_same_track_for_every_lap(cells, monkeypatch):
    sky, road, waits = set(), set(), []
    rules = S.Sim.race_rules

    def watch(sim, cars):
        sim.adaptive = True          # as on the live server: every section and line of the road has its own water
        rules(sim, cars)
        if sim.phase == "quali":
            w = sim.weather
            sky.add((w.t, w.w, w.rain(w.t)))
            waits.append(w.lead)
            if sim.conditions and len(waits) % 20 == 0:
                env = sim.conditions
                road.update(env.sample(i, lane)[1] for i in range(len(env.cells)) for lane in range(3))
    monkeypatch.setattr(S.Sim, "race_rules", watch)
    d, seen, _ = run_day([("template", "a"), ("v3_template", "b")], laps=2, quali_s=150.0, until=("race",), weather_cells=cells)
    assert seen[-1] == "race" and len(waits) > 500 and d.quali
    assert len(sky) == 1, "the weather stands still"
    t, w, rain = sky.pop()
    assert t == 0.0 and ((w, rain) == (0.0, 0.0) if cells is DRY else rain == 0.7 and w > 0.6)
    assert road == {w}, "nobody dries the road for the next car"
    assert waits[0] > 140 and waits == sorted(waits, reverse=True) and waits[-1] < 0.1
    now = S.SIM.weather
    assert not now.hold and now.lead == 0.0 and now.t > 5 and now.w > w, "and it moves on with the grid"
