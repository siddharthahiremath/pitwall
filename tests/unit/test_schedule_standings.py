import datetime as dt

import pytest

from race import schedule as SC
from race import standings as ST


def test_nine_races_pacific_time_including_dst_days():
    for d in (dt.date(2027, 3, 14), dt.date(2027, 11, 7), dt.date(2028, 2, 29), dt.date(2026, 12, 1)):
        slots = [s for s in SC.day(d) if not s.get("endurance")]       # the endurance race: tests/sim/test_endurance.py
        assert len(slots) == 9
        assert [s["race_id"][-4:] for s in slots] == ["0800", "0930", "1100", "1230", "1400", "1530", "1700", "1830", "2000"]
        for a, b in zip(slots, slots[1:]):
            assert b["quali_at"] - a["quali_at"] == 90 * 60
        assert sum(s["classic"] for s in slots) == 1
        assert all(s["reveal_at"] < s["quali_at"] for s in slots)


def test_overnight_and_next_slot():
    d = dt.date(2026, 12, 1)
    first = SC.day(d)[0]
    assert SC.is_overnight(first["reveal_at"] - 1)
    assert not SC.is_overnight(first["quali_at"])
    late = dt.datetime(2026, 12, 1, 22, 30, tzinfo=SC.TZ).timestamp()
    assert SC.is_overnight(late)
    assert SC.next_slot(late)["race_id"] == "2026-12-02-0800"


def test_seeds_are_secret_and_stable():
    assert SC.seed_for("2026-12-01-0800") == SC.seed_for("2026-12-01-0800") != SC.seed_for("2026-12-01-0930")


def _e(car, owner, laps, time=None, progress=0.0, pen=0.0):
    return {"car": car, "owner": owner, "laps": laps, "time": time, "progress": progress, "penalty": pen}


def test_classification_points_penalties_and_fastest_lap():
    rows = ST.classify([_e("a#1", "a", 50, 3000.0), _e("b#1", "b", 50, 2999.0, pen=5.0), _e("c#1", "c", 49, 3010.0),
                        _e("d#1", "d", 30, None, progress=30.5)], fastest="c#1")
    assert [r["car"] for r in rows] == ["a#1", "b#1", "c#1", "d#1"]   # b's 5 s penalty drops it behind a
    assert [r["points"] for r in rows] == [25, 18, 16, 0]               # c: P3 + fastest lap; d not classified (<90%)
    assert rows[3]["classified"] is False


def test_fastest_lap_point_only_in_top_ten():
    es = [_e("c%d#1" % i, "c%d" % i, 50, 3000.0 + i) for i in range(12)]
    rows = ST.classify(es, fastest="c11#1")
    assert sum(r["points"] for r in rows) == 101 and not any(r["fastest_lap"] for r in rows)


def test_constructors_sum_cars_and_tiebreak_on_wins():
    r1 = {"race_id": "r1", "rows": ST.classify([_e("x#1", "x", 5, 100.0), _e("y#1", "y", 5, 101.0), _e("y#2", "y", 5, 102.0)])}
    r2 = {"race_id": "r2", "rows": ST.classify([_e("y#1", "y", 5, 100.0), _e("x#1", "x", 5, 101.0)])}
    cons = ST.constructors([r1, r2])
    assert cons[0]["name"] == "y" and cons[0]["points"] == 18 + 15 + 25
    drv = ST.drivers([r1, r2])
    x, y = next(t for t in drv if t["name"] == "x#1"), next(t for t in drv if t["name"] == "y#1")
    assert x["points"] == y["points"] == 43 and drv.index(x) < drv.index(y) or x["wins"] == y["wins"]


def _race(rid, at, *cars):
    """cars: (name, laps, finished?) in finishing order; 50 laps win."""
    rows = [{"car": c, "owner": c.split("#")[0], "laps": laps, "time": 3000.0 + i if done else None, "progress": laps}
            for i, (c, laps, done) in enumerate(cars)]
    return {"race_id": rid, "at": at, "rows": ST.classify(rows)}


def test_recent_results_are_one_per_race_with_dnfs():
    races = [_race("2026-12-01-0800", 100, ("a#1", 50, True), ("b#1", 50, True), ("a#2", 50, True)),
             _race("2026-12-01-0930", 200, ("b#1", 50, True), ("a#2", 49, True), ("a#1", 20, False)),
             _race("2026-12-01-1100", 300, ("b#1", 50, True), ("a#1", 30, False), ("a#2", 10, False))]
    pos = lambda table, name: [h["pos"] for h in next(t for t in table if t["name"] == name)["history"]]
    assert pos(ST.constructors(races), "a") == [1, 2, None]        # the team's better car; none of them finished the last one
    assert pos(ST.drivers(races), "a#1") == [1, None, None] and pos(ST.drivers(races), "a#2") == [3, 2, None]
    slow = _race("2026-12-01-1230", 400, ("b#1", 50, True), ("a#1", 30, True))      # far behind, but it took the flag
    assert pos(ST.drivers([slow]), "a#1") == [2]


def test_a_day_long_race_counts_as_recent_when_it_ends():
    a = ("a#1", 50, True)
    races = [_race("2026-12-01-2200", 900, ("b#1", 50, True), a), _race("2026-12-02-0800", 200, a), _race("2026-12-02-0930", None, a),
             _race("2026-12-02-1100", 400, a)]
    t = ST.drivers(races)[0]
    assert [h["race_id"][5:] for h in t["history"]] == ["12-02-0800", "12-02-0930", "12-02-1100", "12-01-2200"]
    assert [h["total"] for h in t["history"]] == sorted(h["total"] for h in t["history"]) and t["history"][-1]["total"] == t["points"]


def test_the_page_shows_the_last_races_not_the_last_cars():
    import json
    import subprocess
    from pathlib import Path
    root = Path(__file__).resolve().parents[2]
    js = """const C = await import(process.argv[1]);
const h = (...p) => p.map((pos) => ({ pos }));
console.log(JSON.stringify([
  C.recent({ history: h(4, 1, 1, 2, null, 7), finishes: [9, 4, 1, 5, 1, 6, 2, 4, 20, 21, 7, 8] }, 5),
  C.recent({ history: [{}, {}, {}], starts: 3, finishes: [5, 1, 1, 6, 2, 4] }, 2),   // saved by an older version
  C.recent({ history: [{}, {}], starts: 2, finishes: [5, 1, 1] }, 5),                // ...with a car missing somewhere
  C.recent({}, 5), (C.form([1, null]).match(/DNF/g) || []).length]));"""
    r = subprocess.run(["node", "--input-type=module", "-e", js, (root / "static/js/ui/components.js").as_uri()], capture_output=True, text=True)
    assert r.returncode == 0, r.stderr[-600:]
    assert json.loads(r.stdout) == [[7, None, 2, 1, 1], [2, 1], [], [], 1]


def test_race_numbers_grow_in_finishing_order_and_never_change(tmp_path):
    from race.store import Store
    s = Store(str(tmp_path))
    save = lambda rid, at: s.save_race(rid, "results", _race(rid, at, ("a#1", 50, True)))
    save("2026-12-01-0800", 100)
    assert s.number("2026-12-01-0800") == 1 and s.load_race("2026-12-01-0800", "results")["number"] == 1
    save("2026-12-01-0930", 200)
    save("2026-11-30-2200", 300)                       # started before both, ended after them
    save("2026-12-01-0800", 100)                       # results repaired: the same race
    assert [s.race_by_number(n) for n in ("1", "2", "3", "latest")] == ["2026-12-01-0800", "2026-12-01-0930", "2026-11-30-2200", "2026-11-30-2200"]
    assert [s.race_by_number(n) for n in ("0", "4", "-1", "x", "")] == [None] * 5 and s.number("2026-12-01-1100") is None
    s.rebuild("v2")
    assert [h["number"] for h in s.season("v2")["drivers"][0]["history"]] == [1, 2, 3]
    s.reset_standings()
    assert s.number("2026-12-01-0930") == 2


def test_races_from_before_numbers_get_them_in_order(tmp_path):
    from race.store import Store
    s = Store(str(tmp_path))
    s.numbered = False                                 # as written by the older version
    for rid, at in (("2026-12-01-0800", 100), ("2026-11-30-2200", 300), ("2026-12-01-0930", 200)):
        s.save_race(rid, "results", _race(rid, at, ("a#1", 50, True)))
    assert s.number("2026-12-01-0800") is None and not (tmp_path / "race-numbers.json").exists()
    other = Store(str(tmp_path))                       # a process that only reads sees the same numbers before they are saved
    before = [other.number(r) for r in ("2026-12-01-0800", "2026-12-01-0930", "2026-11-30-2200")]
    other.number_races()
    assert before == [1, 2, 3] == [other.number(r) for r in ("2026-12-01-0800", "2026-12-01-0930", "2026-11-30-2200")]


def test_links_to_results():
    import json
    import subprocess
    from pathlib import Path
    root = Path(__file__).resolve().parents[2]
    js = """const C = await import(process.argv[1]);
const r = { race_id: "2026-12-01-0800", number: 99 }, soon = { race_id: "2026-12-01-0800", number: null };
console.log(JSON.stringify([C.resultsPath(r), C.resultsPath(r, "f3"), C.resultsPath(soon), C.resultsPath(soon, "f2"), C.resultsPath(r, "f2", "f2-grid"), C.resultsPath(soon, "f1", "control"),
  ["", "/race-b", "/f3", "/endurance", "/endurance-f2", "/endurance-f3"].map(C.feedDivision).join()]));"""
    p = subprocess.run(["node", "--input-type=module", "-e", js, (root / "static/js/ui/components.js").as_uri()], capture_output=True, text=True)
    assert p.returncode == 0, p.stderr[-600:]
    assert json.loads(p.stdout) == ["/results/f1/99", "/results/f3/99", "/race/2026-12-01-0800", "/race/2026-12-01-0800?show=f2-results",
                                    "/results/f2/99?show=f2-grid", "/race/2026-12-01-0800?show=control",
                                    "f1,f2,f3,f1,f2,f3"]
    links = [f for f in (root / "static/js").rglob("*.js") if "vendor" not in f.parts and ('"/race/' in f.read_text() or "`/race/" in f.read_text())]
    assert {f.name for f in links} <= {"components.js", "main.js", "recap.js"}, "every link goes through resultsPath (the recap only knows start times, which move on)"
