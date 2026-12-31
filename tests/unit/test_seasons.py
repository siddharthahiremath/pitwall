"""A real Pacific month can span several months of back-to-back slot IDs."""
import datetime as dt
from types import SimpleNamespace

import pytest

import server
from race import schedule
from race.director import Director
from race.store import DEC_JAN, Store


def at(year, month, day):
    return dt.datetime(year, month, day, tzinfo=schedule.TZ).timestamp()


JAN = at(2027, 1, 1)
FEB = at(2027, 2, 1)


def result(rid, when, tier="F1", **extra):
    return dict(race_id=rid, division=tier, at=when, **extra,
                rows=[dict(car="blue#1", owner="blue", points=25, pos=1)])


@pytest.mark.parametrize("tier", ["F1", "F2", "F3"])
def test_preserve_both_old_tables_and_start_january_empty(tmp_path, tier, monkeypatch):
    store = Store(tmp_path)
    for rid in ("2026-12-31-0800", "2027-01-01-0800", "2027-01-10-0800"):
        store.save_race(rid, "results", result(rid, JAN - 60, tier))
        store.rebuild(rid[:7])
    before = store.season("2027-01")
    numbers, alltime = store.number_map(), store.alltime()
    store.start_seasons({})
    assert store.season(DEC_JAN) == store.v3_season(DEC_JAN) == dict(before, season=DEC_JAN)
    assert store.load_race(rid, "results")["season"] == DEC_JAN
    assert store.season("2026-12")["races"] == ["2026-12-31-0800"]
    assert store.season("2027-01")["races"] == store.v3_season("2027-01")["drivers"] == []
    assert store.seasons("2027-01") == ["2027-01", DEC_JAN, "2026-12"]
    assert (store.number_map(), store.alltime()) == (numbers, alltime)

    # A race spanning New Year finishes on the old board. The default changes at midnight.
    slot = dict(race_id="2027-01-10-0930", season=store.season_at(JAN - 1))
    director = SimpleNamespace(store=store, slot=slot, phase="race", recent=[slot])
    monkeypatch.setattr(server.SIM, "director", director)
    monkeypatch.setattr(server.SIM, "clock", lambda: JAN - 1)
    assert server.current_season() == DEC_JAN
    monkeypatch.setattr(server.SIM, "clock", lambda: JAN)
    assert server.current_season() == "2027-01"
    Director._save_result(director, slot, result(slot["race_id"], JAN + 90, tier))
    assert len(store.season(DEC_JAN)["races"]) == 3
    assert not store.season("2027-01")["drivers"]


def test_late_deploy_uses_recent_qualifying_then_finish_time(tmp_path):
    store = Store(tmp_path)
    early, late, future = "2027-01-10-0800", "2027-01-10-0930", "2027-02-11-0800"
    for rid, when in [(early, JAN + 60), (late, JAN + 900), (future, JAN + 86400)]:
        store.save_race(rid, "results", result(rid, when))
        store.rebuild(rid[:7])
    store.start_seasons({early: JAN - 60})
    again = Store(tmp_path)
    again.start_seasons({})
    assert again.season(DEC_JAN)["races"] == [early]
    assert [r["race_id"] for r in again.results("2027-01")] == [late, future]
    assert again.season("2027-01")["constructors"][0]["points"] == 50
    assert again.season("2027-02")["races"] == []
    assert again.alltime()["races"] == 3


def test_retry_after_interrupted_reindex(tmp_path, monkeypatch):
    s = Store(tmp_path)
    rid = "2027-01-01-0800"
    s.save_race(rid, "results", result(rid, None))
    s.rebuild("2027-01")

    def interrupted(_):
        raise OSError("interrupted")

    with monkeypatch.context() as m:
        m.setattr(s, "_rebuild", interrupted)
        with pytest.raises(OSError):
            s.start_seasons({})
    assert not (tmp_path / "history/calendar.json").exists()
    s.start_seasons({})
    assert Store(tmp_path).v3_season(DEC_JAN)["races"] == [rid]
    assert s.v3_season("2027-01")["races"] == []


def test_future_ids_never_advance_the_calendar(tmp_path, monkeypatch):
    s = Store(tmp_path)
    s.start_seasons({})
    assert s.season_at(JAN - 1) == "2026-12"  # fresh install, no transition season
    d = SimpleNamespace(store=s, slot={"race_id": "2027-04-01-0800"})
    monkeypatch.setattr(server.SIM, "director", d)
    for rid, start in (("2027-03-01-0800", FEB - 1), ("2027-03-01-0930", FEB)):
        Director._save_result(d, dict(season=s.season_at(start)), result(rid, start + 900))
    assert server.current_season(FEB - 1) == "2027-01"
    assert server.current_season(FEB) == "2027-02"
    assert s.season("2027-01")["races"] == ["2027-03-01-0800"]
    assert s.v3_season("2027-02")["races"] == ["2027-03-01-0930"]
    assert s.seasons("2027-02") == ["2027-02", "2027-01"]
    assert s.alltime()["drivers"][0]["points"] == 50


@pytest.mark.parametrize("year,month", [(2027, 1), (2027, 4), (2027, 12), (2028, 3)])
def test_reset_deadline_includes_dst_and_leap_day(year, month):
    boundary = at(year, month, 1)
    assert schedule.reset_in(boundary - 1) == 1
    assert schedule.reset_in(boundary - 27 * 86400) == 27 * 86400
    assert schedule.month(boundary - 1) != schedule.month(boundary)


def test_dated_events_and_excluded_results_keep_their_rules(tmp_path):
    s = Store(tmp_path)
    early = "2027-01-11-0800"
    s.save_race(early, "results", result(early, JAN - 60))
    s.reset_standings()
    event = "2027-01-01-0000"
    s.save_race(event, "results", result(event, JAN + 86400, event="New Year", points_x=20))
    void = "2027-01-11-0930"
    s.save_race(void, "results", result(void, JAN - 30, void=True))
    s.start_seasons({})
    assert s.season("2027-01")["races"] == [event]
    assert not s.season(DEC_JAN)["races"]
    assert s.alltime()["races"] == 1
