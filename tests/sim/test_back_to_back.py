"""No breaks (the default on the live server): results, then the next qualifying about a minute later,
on the next slot's track, long before that slot's base time."""
import datetime as dt
import tempfile

import server as S
from race import schedule as SC
from race.director import Director
from tests.sim.test_race_weekend import FakeClock, build_teams


def test_next_quali_follows_the_results():
    S.set_world()
    S.SIM.__init__()
    S.EVENTS.clear()
    S.EV_LOG.clear()
    clock = FakeClock(dt.datetime(2026, 12, 1, 7, 50, tzinfo=SC.TZ).timestamp())
    S.SIM.clock = clock
    S.SIM.rng.seed(7)
    d = Director(S, tempfile.mkdtemp(), laps_total=2, quali_s=120.0, grid_s=10.0, results_s=30.0)
    d.schedule = SC.BackToBack(SC, d)
    S.SIM.director = d
    build_teams([("v2_template", "a"), ("template", "b")])
    seen, ids, results_at = [], [], None
    flag_car = None
    dt_ = 1.0 / S.PHYS_HZ
    for _ in range(int(2 * 3600 * S.PHYS_HZ)):
        d.update()
        if d.phase == "race" and d.flag_t is not None and not flag_car:
            flag_car = d.snapshot()["flag_car"]
            assert flag_car in d.finish
        if not seen or seen[-1] != d.phase:
            seen.append(d.phase)
            if d.phase == "results":
                results_at = clock.t
                race = d.snapshot()
                assert race["results_at"] == results_at and race["results_s"] == 30
                assert race["results"]["rows"][0]["classified"]
            if d.phase == "quali":
                ids.append((d.slot["race_id"], clock.t))
                if len(ids) == 2:
                    break
        if d.idle():
            clock.t = max(clock.t + 0.05, d.next_event_at())
            continue
        S.SIM.step(dt_)
        clock.t += dt_
    assert [r for r, _ in ids] == ["2026-12-01-0800", "2026-12-01-0930"], (ids, seen)
    assert flag_car and "flag_car" not in d.snapshot()
    assert "results_at" not in d.snapshot()
    gap = ids[1][1] - results_at
    assert gap < d.results_s + 90, gap                     # no 90-minute wait for the base time
    assert ids[1][1] < SC.day(dt.date(2026, 12, 1))[1]["quali_at"] - 600
    assert "overnight" not in seen[2:]
