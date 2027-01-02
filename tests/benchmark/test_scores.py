"""The benchmark's scores on results whose right answer is known (race/benchmark_score.py)."""
import math
import random

import pytest

from race import benchmark_score as SC


def solo(key, event, quali, stint, laps=4, inc=0, out=None, game="g"):
    return {"kind": "solo", "id": "x", "key": key, "game": game, "event": event, "quali": quali, "stint": stint, "laps": laps, "inc": inc, "out": out}


def race(event, order, slots=None, game="g", **car):
    """order: keys as they finished; slots: keys as they started."""
    slots = slots or order
    return {"kind": "race", "id": "r", "game": game, "event": event, "m": len(order), "cars": [
        dict({"key": k, "slot": slots.index(k), "pos": i, "laps": 3, "won": 0, "lost": 0, "inc": 0, "out": None}, **car) for i, k in enumerate(order)]}


def test_every_percent_slower_costs_five_points():
    t = SC.table([solo(k, e, 60.0 * (1 + e / 10) * f, 260.0 * (1 + e / 10) * f) for e in range(4) for k, f in (("a:1", 1.0), ("b:1", 1.02), ("c:1", 1.30))])
    assert t["a:1"]["scores"]["quali"][0] == pytest.approx(100, abs=0.2)
    assert t["b:1"]["scores"]["pace"][0] == pytest.approx(100 - 500 * math.log(1.02), abs=0.3)
    assert t["b:1"]["pace_gap"] == pytest.approx(2.0, abs=0.05)
    assert t["c:1"]["scores"]["quali"][0] == 0


def test_versions_that_drove_different_circuits_are_still_comparable():
    """b only ran the slow circuits, c only the fast ones, a all of them: raw times would say c is best and b worst."""
    length = [60, 62, 95, 97]
    true = {"a:1": 1.0, "b:1": 1.01, "c:1": 1.03}
    runs = [("a:1", e) for e in range(4)] + [("b:1", 2), ("b:1", 3), ("c:1", 0), ("c:1", 1)]
    t = SC.table([solo(k, e, length[e] * true[k], 4 * length[e] * true[k]) for k, e in runs])
    q = {k: t[k]["scores"]["quali"][0] for k in true}
    assert q["a:1"] > q["b:1"] > q["c:1"]
    assert t["c:1"]["quali_gap"] == pytest.approx(3.0, abs=0.1)


def test_a_new_game_version_is_not_compared_directly():
    """After a change of the physics everyone is 10% quicker: the version that ran only then gains nothing by it."""
    runs = [solo("a:1", e, 60, 260, game="old") for e in range(3)] + [solo("a:1", e, 54, 234, game="new") for e in range(3)] \
        + [solo("b:1", e, 54.54, 236.34, game="new") for e in range(3)]
    t = SC.table(runs)
    assert t["a:1"]["quali_gap"] == 0 and t["b:1"]["quali_gap"] == pytest.approx(1.0, abs=0.05)


def test_a_session_without_a_time_scores_nothing_and_does_not_help():
    good = [solo("a:1", e, 60, 260) for e in range(4)] + [solo("b:1", e, 60, 260) for e in range(3)]
    t = SC.table(good + [solo("b:1", 3, None, None, laps=1, out="kept crashing or hanging")])
    assert t["b:1"]["scores"]["quali"][0] == pytest.approx(75, abs=1)
    assert t["b:1"]["scores"]["quali"][1] > t["a:1"]["scores"]["quali"][1]
    assert t["b:1"]["out"] == 1


def test_a_circuit_nobody_could_drive_counts_for_nobody():
    base = [solo("a:1", e, 60, 260) for e in range(3)]
    assert SC.table(base + [solo("a:1", 9, None, None, laps=0)])["a:1"]["scores"]["quali"][0] == pytest.approx(100, abs=0.1)


def test_racecraft_is_net_of_pace_and_grid_slot():
    """x and y have the same pace and start equally often from every slot, but x always comes out of traffic one place better."""
    rng, keys = random.Random(3), ["f%d:1" % i for i in range(4)] + ["x:1", "y:1"]
    pace = {k: 260 * (1 + 0.004 * i) for i, k in enumerate(keys)}
    pace["y:1"] = pace["x:1"]
    runs = [solo(k, e, pace[k] / 4, pace[k]) for k in keys for e in range(4)]
    for n in range(60):
        grid = keys[:]
        rng.shuffle(grid)
        merit = {k: grid.index(k) + 0.8 * keys.index(k) + (-1.5 if k == "x:1" else 1.5 if k == "y:1" else 0) for k in keys}
        runs.append(race(n % 8, sorted(keys, key=merit.get), grid))
    t = SC.table(runs)
    x, y = t["x:1"]["scores"]["craft"], t["y:1"]["scores"]["craft"]
    assert x[0] - x[1] > y[0] + y[1]                       # and it is sure about it
    # the fastest car isn't called a good racer just for finishing first, nor the slowest a bad one
    assert all(abs(t["f%d:1" % i]["scores"]["craft"][0] - 50) < 12 for i in range(4))


def test_starting_from_pole_earns_no_racecraft():
    keys = ["k%d:1" % i for i in range(6)]
    runs = [solo(k, e, 60, 260) for k in keys for e in range(3)] + [race(n, keys, keys) for n in range(20)]
    t = SC.table(runs)
    assert abs(t["k0:1"]["scores"]["craft"][0] - t["k5:1"]["scores"]["craft"][0]) < 6


def test_incidents_halve_the_clean_score():
    t = SC.table([solo("a:1", e, 60, 260, inc=0) for e in range(3)] + [solo("b:1", e, 60, 260, inc=2) for e in range(3)])
    assert t["a:1"]["scores"]["clean"][0] == 100
    assert t["b:1"]["scores"]["clean"][0] == pytest.approx(50, abs=0.1) and t["b:1"]["inc10"] == 5.0


def test_the_interval_shrinks_with_sessions_and_grows_with_spread():
    got = SC.interval({"few": [50, 60], "many": [50, 60] * 10, "wild": [10, 100] * 10, "one": [55]})
    assert got["one"][1] > got["few"][1] > got["many"][1]
    assert got["wild"][1] > 2 * got["many"][1]


def test_the_interval_holds_the_truth_about_as_often_as_it_says():
    rng, hit = random.Random(1), 0
    for _ in range(300):
        data = {k: [rng.gauss(50, 8) for _ in range(6)] for k in "abcd"}
        m, e = SC.interval(data)["a"]
        hit += abs(m - 50) <= e
    assert 0.90 <= hit / 300 <= 0.995


def test_overall_needs_all_four_and_uses_the_weights():
    keys = ["a:1", "b:1"]
    solos = [solo(k, e, 60, 260) for k in keys for e in range(3)]
    assert "overall" not in SC.table(solos)["a:1"]["scores"]
    s = SC.table(solos + [race(e, keys) for e in range(3)])["a:1"]["scores"]
    assert s["overall"][0] == pytest.approx(sum(w * s[k][0] for k, w in SC.WEIGHTS.items()), abs=0.1)
    assert sum(SC.WEIGHTS.values()) == pytest.approx(1)


def test_head_to_head_and_rank_range():
    h = SC.head_to_head([race(0, ["b", "a", "c"]), race(1, ["a", "b"])])
    assert h == {"a|b": [2, 1], "a|c": [1, 1], "b|c": [1, 1]}
    assert SC.ranks([[90, 2], [80, 5], [76, 5], [40, 1]]) == [[1, 1], [2, 3], [2, 3], [4, 4]]


def test_no_sessions_no_scores():
    assert SC.table([]) == {} and SC.ranks([]) == [] and SC.head_to_head([]) == {}


def test_one_session_each_is_never_certain():
    """Every version has driven one circuit: the fit is perfect, which says nothing about how much a time can vary."""
    t = SC.table([solo("k%d:1" % i, 0, 60 + i / 5, 260 + i) for i in range(8)] + [solo("k0:1", 1, 70, 300)])
    assert min(v["scores"][s][1] for v in t.values() for s in ("quali", "pace")) > 10


def test_the_fastest_is_the_yardstick_however_new_it_is():
    t = SC.table([solo("old:1", e, 61, 265) for e in range(6)] + [solo("new:1", 0, 60, 260)])
    assert t["new:1"]["quali_gap"] == 0 and t["old:1"]["quali_gap"] > 0
    assert t["old:1"]["scores"]["quali"][0] == pytest.approx(100 - 500 * math.log(61 / 60), abs=0.3)


# ---------------- no cheap way to gain ----------------
def season(hold_back=0.0, spacing=0.0015, seed=0, m=10):
    """Ten close teams, 16 solo sessions each and 60 races. The second fastest drives slower by `hold_back` whenever it is alone."""
    rng, keys = random.Random(seed), ["k%d:1" % i for i in range(m)]
    true = {k: math.log(60) + i * spacing for i, k in enumerate(keys)}
    lazy = {k: hold_back * (k == "k1:1") for k in keys}
    runs = [solo(k, e, math.exp(true[k] + lazy[k] + rng.gauss(0, 0.0005)), 4 * math.exp(true[k] + lazy[k] + rng.gauss(0, 0.0005))) for k in keys for e in range(16)]
    for n in range(60):
        grid = keys[:]
        rng.shuffle(grid)
        merit = {k: 0.4 * grid.index(k) + 0.6 * keys.index(k) + rng.gauss(0, 1) for k in keys}
        r = race(n % 16, sorted(keys, key=merit.get), grid)
        for c in r["cars"]:
            c["best"] = math.exp(true[c["key"]] + abs(rng.gauss(0, 0.004)))        # a lap in traffic is never quicker than it can go
        runs.append(r)
    return SC.table(runs)["k1:1"]["scores"]["overall"][0]


@pytest.mark.parametrize("spacing", [0.0015, 0.004])
def test_holding_back_when_alone_never_pays(spacing):
    mean = [sum(season(h, spacing, s) for s in range(4)) / 4 for h in (0.0, 0.005, 0.01, 0.02)]
    assert mean[0] > mean[1] > mean[2] > mean[3]


def test_too_slow_every_time_is_no_score_but_only_sometimes_is_a_zero():
    base = [solo("a:1", e, 60, 260) for e in range(4)]
    always = SC.table(base + [solo("b:1", e, None, None, laps=0, out=SC.TOO_SLOW) for e in range(4)])["b:1"]
    assert always["problem"] == "slow" and always["scores"] == {}
    some = SC.table(base + [solo("b:1", e, 60, 260) for e in range(3)] + [solo("b:1", 3, None, None, laps=0, out=SC.TOO_SLOW)])["b:1"]
    assert not some["problem"] and some["scores"]["pace"][0] == pytest.approx(75, abs=1)


# ---------------- a changed game ----------------
def test_only_sessions_of_the_current_game_count_once_there_are_some():
    keys = ["a:1", "b:1", "c:1"]

    def era(game, slow):
        return [solo(k, e, 60 * (slow if k == "a:1" else 1.02), 260 * (slow if k == "a:1" else 1.02), game=game) for k in keys for e in range(8)] \
            + [race(e, keys, game=game) for e in range(8)]
    t = SC.table(era("old", 1.0) + era("new", 1.122), "new")
    assert t["a:1"]["pace_gap"] == pytest.approx(10, abs=0.1) and not t["a:1"]["old"]
    assert t["a:1"]["scores"]["pace"][0] == pytest.approx(52, abs=1) and t["a:1"]["solo"] == 8


def test_a_script_keeps_its_old_scores_until_it_is_fully_tested_again():
    keys = ["a:1", "b:1", "c:1"]
    old = [solo(k, e, 60 + i, 260 + i, game="old") for i, k in enumerate(keys) for e in range(4)] + [race(e, keys, game="old") for e in range(4)]
    before = SC.table(old, "old")["b:1"]
    part = old + [solo(k, 0, 70, 300, game="new") for k in keys]
    t = SC.table(part, "new")["b:1"]
    assert t["old"] and t["scores"] == before["scores"]
    t = SC.table(part + [race(0, keys, game="new")], "new")["b:1"]
    assert t["old"]                                        # one session of each kind is no fair replacement
    t = SC.table(old + [solo(k, e, 70, 300, game="new") for k in keys for e in range(3)] + [race(e, keys, game="new") for e in range(3)], "new")["b:1"]
    assert not t["old"] and t["races"] == t["solo"] == 3


def test_new_scripts_in_a_new_game_are_not_only_compared_with_each_other():
    """Four slow teams upload right after the change and are tested first: the best of them is not the best there is."""
    keys = ["k%d:1" % i for i in range(6)]
    old = [solo(k, e, 60, 260, game="old") for k in keys for e in range(4)] + [race(e, keys, game="old") for e in range(4)]
    new = ["x%d:2" % i for i in range(4)]
    first = [solo(k, e, 72, 312, game="new") for k in new for e in range(2)] + [race(0, new + keys, game="new")]
    t = SC.table(old + first, "new", set(keys + new))
    assert all("pace" not in t[k]["scores"] and "overall" not in t[k]["scores"] for k in new)
    met = first + [solo(k, 0, 60, 260, game="new") for k in keys[:3]]
    assert SC.table(old + met, "new", set(keys + new))["x1:2"]["scores"]["pace"][0] < 20
    # if every team uploaded a new script there is nobody left to wait for
    assert SC.table(old + first, "new", set(new))["x1:2"]["scores"]["pace"][0] > 90


def test_two_working_bots_and_a_broken_one_get_their_scores():
    good = [solo(k, e, t, 4 * t) for k, t in (("a:1", 60), ("b:1", 61)) for e in range(4)]
    bad = [solo("c:1", e, None, None, laps=0) for e in range(4)]                   # never out, just never a time
    t = SC.table(good + bad + [race(e, ["a:1", "b:1", "c:1"]) for e in range(4)])
    assert t["a:1"]["scores"]["overall"] and t["b:1"]["scores"]["quali"][0] > 85 and t["c:1"]["scores"]["quali"][0] == 0
    assert "quali" not in SC.table(good + bad[:1])["a:1"]["scores"]                # it may still set one


def test_a_script_that_only_fails_alone_is_scored_as_failed():
    base = [solo(k, e, 60, 260) for k in ("a:1", "b:1", "c:1") for e in range(4)] + [race(e, ["a:1", "b:1", "c:1"]) for e in range(4)]
    t = SC.table(base + [solo("c:2", e, None, None, laps=0, out="only errors") for e in range(3)])["c:2"]
    assert t["problem"] == "failed" and t["why"] == "only errors" and t["scores"]["overall"][0] == 0


def test_a_small_server_gets_scores_too():
    assert SC.table([solo("a:1", 0, 60, 260)])["a:1"]["scores"]["quali"][0] == 100
