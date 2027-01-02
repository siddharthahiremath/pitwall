"""One leaderboard for each version: v2 (December), v3 (until 24 Hours of Pitwalls) and v4 (every race after it)."""
import json

from race import schedule as SCHED
from race.store import Store

RACES = {"2026-12-31-2230": "v2", "2027-01-01-0800": "v3", "2027-01-11-0930": "v3", "2027-01-01-0000": "v3",   # the last one: the 24 hours
         "2027-01-11-1100": "v4", "2027-02-01-0800": "v4"}


def save(store, rid, at=0):
    row = {"car": "ann#1", "owner": "ann", "pos": 1, "points": 25, "classified": True}
    store.save_race(rid, "results", {"race_id": rid, "at": at, "division": "F1", "rows": [row]})


def test_every_race_counts_for_one_version(tmp_path):
    store = Store(str(tmp_path))
    for at, rid in enumerate(RACES):
        save(store, rid, at + 1)
    store.start_boards()
    for season in SCHED.BOARDS:
        want = [rid for rid, s in RACES.items() if s == season]           # in the order they ended
        assert store.season(season)["races"] == store.v3_season(season)["races"] == want
    assert store.alltime()["races"] == len(RACES)
    assert [h["race_id"] for h in store.season("v3")["drivers"][0]["history"]][-1] == "2027-01-01-0000"
    assert {rid: store.load_race(rid, "results")["season"] for rid in RACES} == RACES


def test_the_switch_from_months_happens_once(tmp_path, monkeypatch):
    store = Store(str(tmp_path))
    save(store, "2027-01-11-1100")
    store.start_boards()
    monkeypatch.setattr(store, "rebuild", lambda season: 1 / 0)
    store.start_boards()


def test_the_site_opens_on_v3_for_two_days():
    at = SCHED.V4_SHOWN_AT
    assert SCHED.dt.datetime.fromtimestamp(at, SCHED.TZ).strftime("%Y-%m-%d %H:%M") == "2027-01-04 04:20"
    assert SCHED.season_shown("2027-01-11-1530", at - 1) == "v3"
    assert SCHED.season_shown("2027-01-11-1530", at) == "v4"
    assert SCHED.season_shown("2026-12-31-2230", at) == "v2"


def test_links_to_months_still_open():
    assert [SCHED.season_id(m) for m in ("2026-12", "2027-01", "2027-02")] == ["v2", "v3", "v4"]
