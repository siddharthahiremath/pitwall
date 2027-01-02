from race.reset_standings import reset
from race.schedule import season_id
from race.store import Store


def test_reset_all_divisions_preserves_history_and_scores_next_race(tmp_path):
    stores = [Store(tmp_path), Store(tmp_path / "support"), Store(tmp_path / "f3")]
    rows = [{"owner": "a", "car": "a#1", "points": 25, "pos": 1}]
    for division, store in zip(("F1", "F2", "F3"), stores):
        for rid in ("2026-12-01-1200", "2027-01-05-0800"):
            store.save_race(rid, "results", {"race_id": rid, "rows": rows, "division": division})
            store.rebuild(season_id(rid))
        assert store.v3_season("v2")["drivers"]
    reset(tmp_path)
    for division, store in zip(("F1", "F2", "F3"), stores):
        assert len(store.results()) == 2
        assert store.alltime()["drivers"] == []
        assert store.season("v3")["constructors"] == []
        assert store.season("v2")["drivers"] == []
        assert store.v3_season("v2")["drivers"] == []
        rid = "2026-12-02-1200"
        store.save_race(rid, "results", {"race_id": rid, "rows": rows, "division": division})
        assert store.rebuild("v2")["races"] == [rid]
        assert store.v3_season("v2")["races"] == [rid]
        assert store.alltime()["constructors"][0]["points"] == 25
