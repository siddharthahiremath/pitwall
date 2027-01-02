"""The 24-hour race next to the normal ones: when it runs, who starts where, a single event, restarts, scripts, the off switch."""
import datetime as dt
import json
import os
import subprocess
import sys
import time
from types import SimpleNamespace as NS

import pytest

import server as S
from race import endurance as END, schedule as SC, support as RB
from race.director import Director
from race.store import Store

DAY = dt.date(2026, 12, 31)
BOT = "API = 4\ndef drive(s):\n    return {'throttle': 0.2}\n"


def at(day, h, m=0):
    return SC._local(day, (h, m)).timestamp()


# ---------------- the calendar ----------------
def test_the_normal_schedule_does_not_know_about_it():
    assert len(SC.day(DAY)) == SC.RACES_PER_DAY and not any(s.get("endurance") for s in SC.day(DAY))
    d = NS(quali_s=900.0, grid_s=60.0, results_s=120.0, laps_total=50, pace_s_km=15.0, slot=None, hold_until=None, phase="break",
           t_phase=0.0, last_nominal=None, store=None)
    b, now, ends = SC.BackToBack(SC, d), at(DAY, 6), []
    while now < at(DAY, 6) + 3 * 86400:
        s = b.next_slot(now)
        assert not END.is_one(s) and (not ends or s["quali_at"] - ends[-1] <= 61), "back to back, right through 22:00"
        d.last_nominal, now = s["nominal"], s["end_at"]
        ends.append(now)
    assert len(ends) > 50


def test_midnight_to_midnight_pacific_even_with_old_lap_and_duration_settings(tmp_path):
    code = "import json, race.endurance as e; print(json.dumps(dict(e.event_slot(), **e.details(e.event_slot()))))"
    env = dict(os.environ, PITWALL_DATA=str(tmp_path), PITWALL_ENDURANCE_HOURS="1", PITWALL_ENDURANCE_LAPS="5", PITWALL_ENDURANCE_POINTS="10")
    slot = json.loads(subprocess.check_output([sys.executable, "-c", code], cwd=S.ROOT, env=env))
    assert slot["start_at"] == dt.datetime(2027, 1, 1, 8, tzinfo=dt.timezone.utc).timestamp()
    assert slot["flag_at"] == dt.datetime(2027, 1, 2, 8, tzinfo=dt.timezone.utc).timestamp()
    assert slot["flag_at"] - slot["start_at"] == 86400 and slot["points_x"] == 20, "an old host's setting changes nothing"
    assert slot["race_id"] == "2027-01-01-0000" and slot["event"] == "24 Hours of Pitwalls"
    assert slot["race_id"] not in {s["race_id"] for s in SC.day(END.DAY)}


# ---------------- the race server's part ----------------
class Clock:
    t = 0.0

    def __call__(self):
        return self.t


@pytest.fixture
def org(monkeypatch, tmp_path):
    """The race server with six teams in three divisions, a fake clock, and divisions' servers that nobody starts."""
    for k, v in (("DATA_DIR", ""), ("BOT_DIR", "bots"), ("QUEUE_DIR", "queued"), ("SCRIPT_ARCHIVE", "scripts")):
        monkeypatch.setattr(S, k, str(tmp_path / v) if v else str(tmp_path))
    os.makedirs(S.BOT_DIR)
    monkeypatch.setattr(S, "benched", lambda u, now=None: False)
    monkeypatch.setattr(S, "ACCOUNTS", {n: {"created": i} for i, n in enumerate(("ann", "bob", "cat", "dan", "eve", "fay"))})
    for n in S.ACCOUNTS:
        S.write_script(S.BOT_DIR, n, BOT)
    sim = S.Sim()
    sim.clock = Clock()
    sim.clock.t = at(DAY, 12)
    monkeypatch.setattr(S, "SIM", sim)
    d = sim.director = Director(S, str(tmp_path))
    monkeypatch.setattr(d, "make_track", lambda slot: S.track)
    monkeypatch.setattr(END.Organiser, "build_track", lambda self, slot: None)
    S.save_json(str(tmp_path / "divisions.json"), {"teams": dict(ann=1, bob=1, cat=2, dan=2, eve=3, fay=3)})
    kids = {t: S.Child("F%d" % t, t, "/e%d" % t, str(tmp_path / "endurance" / ("f%d" % t)), 1) for t in (1, 2, 3)}
    monkeypatch.setattr(S, "ENDURANCE", kids)
    o = END.Organiser(S, kids)
    monkeypatch.setattr(S, "ORGANISER", o)
    return o


def quali(o, rid, **times):
    o.S.SIM.director.store.save_race(rid, "quali", {"race_id": rid, "times": {k + "#1": v for k, v in times.items()}, "divisions": {}})


def go(o, t):
    o.S.SIM.clock.t = t
    o.tick(t)


def job(o, tier):
    return S.load_json(os.path.join(o.children[tier].dir, RB.JOB), None)


def finish(o, tier, rows, **kw):
    """What a division's server leaves behind."""
    rid = o.st["race"]["race_id"]
    Store(o.children[tier].dir).save_race(rid, "results", dict({"race_id": rid, "rows": rows, "division": "F%d" % tier, "endurance": True, "points_x": END.POINTS_X}, **kw))
    o.children[tier].live.update(over=o.job(tier), phase="break")


def row(owner, pts):
    return {"car": owner + "#1", "owner": owner, "pos": 1, "points": pts, "laps": 900, "classified": True}


def test_viewers_only_get_live_links_between_grid_lock_and_the_flag(org):
    def feed():
        return org.S.SIM._snapshot(time.perf_counter()).get("endurance")

    assert feed() == {"start_at": END.START_AT, "tiers": []}
    go(org, END.START_AT - END.GRID_S)
    assert feed()["tiers"] == [1, 2, 3]
    org.children[1].live.update(over=org.job(1))
    assert feed()["tiers"] == [2, 3]
    go(org, END.FLAG_AT)
    assert feed() is None


def test_one_event_while_the_normal_races_go_on(org, monkeypatch):
    org.S.SIM.director.last_nominal = at(dt.date(2027, 1, 31), 20)
    built = []
    monkeypatch.setattr(org, "build_track", lambda slot: built.append(slot["race_id"]))
    for when in (at(DAY, 12), at(DAY, 21, 55), at(DAY, 22), at(DAY, 23, 14)):
        go(org, when)
        assert not built and job(org, 1) is None
        card, = org.public(when)
        assert card["state"] == "next" and card["hours"] == 24 and "name" not in card
        assert card["event"] == END.TITLE and card["refuel_kg_s"] == 8 and card["points_x"] == 20
    go(org, at(DAY, 23, 15))
    assert built == [END.RACE_ID]
    assert "name" not in org.public(at(DAY, 23, 44))[0]
    go(org, at(DAY, 23, 45))
    assert org.public(at(DAY, 23, 45))[0]["name"] and job(org, 1) is None
    again = END.Organiser(S, org.children)
    go(again, at(DAY, 23, 55))
    assert job(again, 1)["lineup"] == ["ann", "bob"]
    assert job(again, 2)["lineup"] == ["cat", "dan"] and job(again, 3)["lineup"] == ["eve", "fay"]
    for t in again.children:
        j = job(again, t)
        assert j["slot"]["race_id"] == END.RACE_ID and j["weather"]["cells"] is not None
        assert j["start_at"] == END.START_AT and j["slot"]["flag_at"] == END.FLAG_AT
        assert j["slot"]["tiers"] == [1, 2, 3] and j["meta"]["event"] == END.TITLE
    before = job(again, 1)
    for t in [END.START_AT, at(END.DAY, 21, 55), END.FLAG_AT - 1]:
        go(again, t)
        assert job(again, 1) == before
        assert [r["state"] for r in again.public(t)] == ["live"]
    go(again, END.FLAG_AT)
    final, = again.public(END.FLAG_AT)
    assert final["state"] == "finalizing" and "divisions" not in final and again.racing("ann") is None
    for tier in again.children:
        finish(again, tier, [row("ann", 0)])
    again.children[1].live.clear()   # results available before the child reports shutdown
    assert again.public(END.FLAG_AT + 1)[0]["state"] == "done"
    go(again, END.FLAG_AT + 120)
    assert [r["state"] for r in again.public(END.FLAG_AT + 120)] == ["done"]
    for c in again.children.values():
        c.live.clear()
    after = END.Organiser(S, again.children)
    assert not any(after.wanted(t) for t in after.children)
    for when in (END.FLAG_AT + 3 * 86400, at(dt.date(2027, 12, 30), 23, 55)):
        go(after, when)
        assert after.public(when) == [] and job(after, 1) == before
    assert S.SIM.director.phase == "overnight" and S.SIM.director.slot is None


def test_old_new_year_start_cannot_lock_a_grid(org):
    old_start = at(DAY, 0)
    org.st = {"event_id": "2026-12-31-0000", "race": None, "next": {"start_at": old_start}}
    org.save()
    again = END.Organiser(S, org.children)
    for t in (old_start - 300, old_start, old_start + 1):
        go(again, t)
        card, = again.public(t)
        assert card["grid_at"] == at(DAY, 23, 55) and card["state"] == "next"
        assert job(again, 1) is None


def test_old_recurring_state_cannot_launch_a_division_or_displace_the_event(org):
    old = END.slot_for("2026-12-30-2200", DAY, at(DAY, 22), at(END.DAY, 21, 45))
    org.st = {"day": DAY.isoformat(), "race": dict(old, jobs={"1": "old"}), "next": old}
    org.save()
    again = END.Organiser(S, org.children)
    go(again, at(DAY, 22))
    assert not again.wanted(1) and again.public(at(DAY, 22))[0]["race_id"] == END.RACE_ID
    go(again, at(DAY, 23, 55))
    assert job(again, 1)["slot"]["race_id"] == END.RACE_ID


def test_one_local_rehearsal(org, monkeypatch):
    monkeypatch.setattr(END, "DEMO", True)
    monkeypatch.setenv("PITWALL_ENDURANCE_HOURS", "0.2")
    demo = END.Organiser(S, org.children)
    go(demo, at(DAY, 12))
    j = job(demo, 1)
    assert j["slot"]["flag_at"] - j["start_at"] == 720
    assert demo.public(at(DAY, 12))[0]["hours"] == 0.2
    for tier in demo.children:
        finish(demo, tier, [row("ann", 0)])
    go(END.Organiser(S, org.children), at(DAY, 14))
    assert job(demo, 1) == j


def test_the_grid_comes_from_each_teams_latest_qualifying(org):
    quali(org, "2026-12-30-0800", ann=80.0, bob=50.0, cat=70.0, dan=60.0)
    quali(org, "2026-12-30-0930", ann=99.0, dan=98.0, eve=97.5)
    org.S.SIM.director.store.save_race("2026-12-30-2200", "quali", {"times": {"fay#1": 1.0}})       # an endurance grid is no qualifying
    order, times = org.ranked(list(S.ACCOUNTS))
    assert order == ["eve", "dan", "ann", "bob", "cat", "fay"], "the newest session first, then the one before, then nobody's time"
    assert times == {"eve#1": 97.5, "dan#1": 98.0, "ann#1": 99.0, "bob#1": 50.0, "cat#1": 70.0}
    go(org, at(DAY, 23, 55))
    assert job(org, 2)["lineup"] == ["dan", "cat"] and job(org, 2)["quali"] == {"dan#1": 98.0, "cat#1": 70.0}


def test_line_up_newest_script_and_locked_setup_at_the_start(org):
    S.write_script(S.QUEUE_DIR, "ann", BOT + "# newer\n")
    S.save_json(os.path.join(S.DATA_DIR, "setups", "bob.json"), {"levels": {"x": 1}, "locked": True}) if os.makedirs(os.path.join(S.DATA_DIR, "setups")) is None else 0
    go(org, at(DAY, 23, 55))
    with open(os.path.join(org.children[1].bots, "ann.py")) as f:
        assert f.read().endswith("# newer\n")
    assert set(job(org, 1)["setups"]) == {"bob#%d" % (n + 1) for n in range(S.CARS_PER_PLAYER)}
    S.ACCOUNTS["gus"] = {"created": 9}
    S.write_script(S.BOT_DIR, "gus", BOT)
    go(org, END.START_AT + 60)
    assert org.racing("gus") is None and "gus" not in job(org, 3)["lineup"]
    go(org, at(END.DAY, 21, 56))
    assert "gus" not in job(org, 3)["lineup"]


@pytest.mark.parametrize("support,expected", [(True, 2), (False, 6)])
def test_fewer_divisions_and_no_divisions(org, monkeypatch, support, expected):
    del org.children[2], org.children[3]
    monkeypatch.setattr(S, "SUPPORT_ON", support)
    go(org, at(DAY, 23, 55))
    assert set(org.st["race"]["jobs"]) == {"1"} and org.racing("ann") == 1
    assert len(job(org, 1)["lineup"]) == expected


def test_no_fresh_grid_after_the_start_or_the_following_year(org):
    go(org, at(DAY, 23, 45))
    for when in (END.START_AT, END.START_AT + 1800, END.FLAG_AT, at(dt.date(2027, 12, 30), 23, 55)):
        go(org, when)
        assert org.public(when) == [] and job(org, 1) is None


def test_a_late_track_cannot_push_lights_out_past_midnight(org, monkeypatch):
    monkeypatch.setattr(org, "reveal", lambda slot: setattr(org.S.SIM.clock, "t", END.START_AT))
    go(org, END.START_AT - 1)
    assert job(org, 1) is None and org.public(END.START_AT) == []


def test_empty_grid_is_final(org, monkeypatch):
    monkeypatch.setattr(S, "ACCOUNTS", {})
    go(org, at(DAY, 23, 55))
    S.ACCOUNTS["ann"] = {}
    go(org, at(DAY, 23, 56))
    assert org.public(END.START_AT) == [] and job(org, 1) is None


# ---------------- results ----------------
def test_points_count_once_in_january_in_the_division_they_were_raced_in(org, tmp_path):
    d = org.S.SIM.director
    d.last_nominal = at(dt.date(2026, 12, 31), 20)
    go(org, at(DAY, 23, 55))
    rid = org.st["race"]["race_id"]
    assert rid == "2027-01-01-0000"
    # A regular race and a change of division during the event still count normally.
    S.save_json(str(tmp_path / "divisions.json"), {"teams": dict(ann=1, bob=2, cat=1, dan=2, eve=3, fay=3)})
    d.store.save_race("2027-01-01-0800", "results", {"race_id": "2027-01-01-0800", "rows": [row("ann", 25)]})
    d.store.rebuild("v3")
    finish(org, 1, [row("bob", 500)])
    finish(org, 2, [row("cat", 500)])
    f2 = Store(str(tmp_path / "support"))
    for _ in range(3):
        go(org, END.FLAG_AT + 60)
        END.collect(f2, org.children[2].dir)
    pts = lambda tab: [(x["name"], x["points"]) for x in tab["constructors"]]
    assert pts(d.store.season("v3")) == pts(d.store.alltime()) == [("bob", 500), ("ann", 25)] and rid in d.store.season("v3")["races"]
    assert pts(f2.season("v3")) == pts(f2.v3_season("v3")) == [("cat", 500)] and f2.alltime()["races"] == 1
    assert d.store.load_race(rid, "results")["rows"][0]["owner"] == "bob"
    assert f2.load_race(rid, "results")["rows"][0]["owner"] == "cat"
    assert f2.race_ids() == [rid] and not os.path.exists(os.path.join(org.children[2].dir, "races", rid))


def test_a_crash_while_collecting_loses_and_doubles_nothing(tmp_path, monkeypatch):
    src, store = Store(str(tmp_path / "src")), Store(str(tmp_path / "dst"))
    res = {"race_id": "2026-12-30-2200", "rows": [row("ann", 250)]}
    src.save_race(res["race_id"], "results", res)
    with monkeypatch.context() as m:
        m.setattr(Store, "rebuild", lambda *a: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            END.collect(store, src.dir)
    assert END.collect(store, src.dir) == [res["race_id"]] and END.collect(store, src.dir) == []
    src.save_race(res["race_id"], "results", dict(res, rows=[row("bob", 250)]))      # that server classified it again
    END.collect(store, src.dir)
    assert [(x["name"], x["points"]) for x in store.season("v2")["constructors"]] == [("ann", 250)]


# ---------------- restarts ----------------
def test_the_race_server_restarts_and_the_race_goes_on(org):
    go(org, at(DAY, 23, 55))
    before = job(org, 1)["id"]
    again = END.Organiser(S, org.children)
    for h in (22, 23):
        go(again, at(END.DAY, h))
    assert job(org, 1)["id"] == before and all(again.wanted(t) for t in (1, 2, 3)) and again.racing("ann") == 1
    again.children[1].live["over"] = before
    assert not again.wanted(1) and again.wanted(2) and again.racing("ann") is None


@pytest.fixture
def child(monkeypatch, tmp_path):
    """An endurance server's director, two hours into a race when its checkpoint was written."""
    monkeypatch.setattr(END, "MODE", True)
    monkeypatch.setattr(S, "DATA_DIR", str(tmp_path))
    sim = S.Sim()
    sim.clock = Clock()
    monkeypatch.setattr(S, "SIM", sim)
    monkeypatch.setattr(S, "RELIEF", S.Relief(S))
    monkeypatch.setattr(RB.SupportDirector, "make_track", lambda self, slot: S.track)
    start, flag = at(DAY, 22), at(END.DAY, 21, 45)  # legacy checkpoint with a final lap
    slot = END.slot_for("2026-12-30-2200", DAY, start, flag)
    jb = {"id": "j", "stage": "grid", "slot": slot, "lineup": ["ann", "bob"], "created": start - 300}
    order = [{"car": o + "#1", "owner": o, "laps": 80 - i, "progress": 80.5 - i, "penalty": 0.0, "best": 80.0, "stops": 1, "api": 4,
              "status": "track"} for i, o in enumerate(("ann", "bob"))]
    st = {"phase": "race", "slot": slot, "job_id": "j", "t_phase": start, "saved_at": start + 7200, "race_elapsed": 7190.0, "order": order,
          "laps_total": 900, "fastest": ["ann#1", 80.0], "weather": {"seed": 3, "cells": [[100, 900, 0.5]], "t": 7000.0, "w": 0.25}}

    def restore(now, job=jb, **kw):
        d = sim.director = RB.SupportDirector(S, str(tmp_path), str(tmp_path))
        sim.clock.t = now
        d.restore(dict(st, **kw), job)
        return d
    return NS(start=start, flag=flag, restore=restore, sim=sim, slot=slot, job=jb)


def test_after_any_outage_it_carries_on_until_the_same_flag(child):
    d = child.restore(child.start + 7200 + 9 * 3600)
    assert d.phase == "race" and d.over is None and d.rejoin == {"ann", "bob"}
    assert child.sim.t - d.race_t0 == 7190.0 and child.sim.weather.w == 0.25 and child.sim.weather.t == 7000.0
    assert d.down == 9 * 3600 and d.counts() and not d.time_up()
    child.sim.clock.t = child.flag + 1
    assert d.time_up()


def test_stopped_again_before_the_cars_are_back(child, monkeypatch, tmp_path):
    """A deploy that is rolled back restarts the server twice within seconds."""
    monkeypatch.setattr(S, "LIVE_FILE", str(tmp_path / "live.json"))
    monkeypatch.setattr(S, "LIVE", {"ann#1": {"s": 5.0}, "bob#1": {"s": 6.0}})
    child.restore(child.start + 7260).save()
    S.save_live()
    st = S.load_json(str(tmp_path / "director.json"), {})
    assert [o["car"] for o in st["order"]] == ["ann#1", "bob#1"] and set(S.load_json(S.LIVE_FILE, {})["cars"]) == {"ann#1", "bob#1"}
    again = child.restore(child.start + 7320, **{k: st[k] for k in ("order", "down", "saved_at", "race_elapsed")})
    assert again.phase == "race" and again.down == 120


def test_too_long_down_and_it_does_not_count(child):
    d = child.restore(child.start + 7200 + 13 * 3600)
    assert d.phase == "race" and not d.counts(), "it is still driven to the end"
    d.results()
    assert d.last_results["void"] and d.last_results["rows"] == [] and d.store.season("v2")["races"] == []


@pytest.mark.parametrize("lost,counts", [(6 * 3600, True), (13 * 3600, False)])
def test_back_after_the_flag(child, lost, counts):
    d = child.restore(child.flag + 5 * 3600, saved_at=child.flag - lost)
    res = d.store.load_race("2026-12-30-2200", "results")
    assert d.phase == "break" and d.over == "j", "nothing left to run: the race server stops it"
    assert [(r["owner"], r["points"]) for r in res["rows"]] == ([("ann", 260), ("bob", 180)] if counts else [])
    assert bool(res.get("void")) is not counts and res["series"] == RB.SERIES


def test_back_when_the_next_race_is_handed_out_already(child):
    """Down from 21:40 to 21:56: the job file has the new race before this server reads its last state."""
    day = DAY + dt.timedelta(days=1)
    new = dict(child.job, id="j2", slot=END.slot_for("2026-12-31-2200", day, at(day, 22), at(day + dt.timedelta(days=1), 21, 45)))
    d = child.restore(child.flag + 11 * 60, job=new, saved_at=child.flag - 300)
    res = d.store.load_race("2026-12-30-2200", "results")
    assert [(r["owner"], r["points"]) for r in res["rows"]] == [("ann", 260), ("bob", 180)]
    assert d.phase == "break" and d.job is None and d.over is None and not d.stale(new, child.flag + 11 * 60), "the new one is started next"


def test_penalties_count_when_the_server_was_down_at_the_flag(child):
    car = lambda o, p, pen=0.0, **kw: dict({"car": o + "#1", "owner": o, "laps": int(p), "progress": p, "penalty": pen, "best": 80.0, "stops": 9, "api": 4, "status": "track"}, **kw)
    order = [car("ann", 1000.55, 10.0), car("bob", 1000.5), car("cat", 999.9), car("dan", 990.2, status="boxed"), car("eve", 1000.52, status="retired")]
    d = child.restore(child.flag + 20, saved_at=child.flag + 15, order=order, race_elapsed=85515.0)
    res = d.store.load_race("2026-12-30-2200", "results")
    got = {r["owner"]: r for r in res["rows"]}
    assert [r["owner"] for r in res["rows"]] == ["bob", "ann", "cat", "dan", "eve"], "4 s ahead, but it owes 10"
    assert {o: r["laps"] for o, r in got.items()} == {"bob": 1001, "ann": 1001, "cat": 1001, "dan": 991, "eve": 1000}
    assert got["ann"]["time"] < got["bob"]["time"] < got["cat"]["time"] and got["eve"]["time"] is None
    assert res["laps"] == 1001 and not res.get("abandoned") and "length_km" in res


@pytest.mark.parametrize("restarted_after_flag", [False, True])
def test_midnight_uses_completed_laps_and_penalties_even_during_a_restart(child, restarted_after_flag):
    slot = END.event_slot()
    job = dict(child.job, slot=slot, start_at=END.START_AT)
    order = [dict(car=name + "#1", owner=name, laps=laps, progress=laps + 0.9, best=78, penalty=pen,
                  time=cross, status=status, stops=12, api=4)
             for name, laps, cross, pen, status in (("ann", 1010, 86360, 10, "track"), ("bob", 1010, 86362, 0, "boxed"),
                                                    ("cat", 1009, 86350, 0, "track"), ("dan", 890, 80500, 0, "retired"))]
    d = child.restore(END.FLAG_AT + (1 if restarted_after_flag else -1), job=job, slot=slot, t_phase=END.START_AT,
                      saved_at=END.FLAG_AT - 3, race_elapsed=86397, order=order)
    if not restarted_after_flag:
        assert d.phase == "race" and d.snapshot()["event"] == END.TITLE
        child.sim.clock.t = END.FLAG_AT
        d.update()  # the field is still reconnecting
    res = d.store.load_race(END.RACE_ID, "results")
    assert res["points_x"] == 20 and res["rows"][0]["points"] in (500, 520) and all(r["points"] % 20 == 0 for r in res["rows"])
    assert res["at"] == END.FLAG_AT and res["laps"] == 1010 and res["event"] == END.TITLE
    assert [r["owner"] for r in res["rows"]] == ["bob", "ann", "cat", "dan"]
    assert [r["laps"] for r in res["rows"]] == [1010, 1010, 1009, 890]
    assert res["rows"][3]["time"] is None and bool(res.get("after_restart")) == restarted_after_flag


def test_event_grid_uses_the_fixed_start_and_ignores_a_leftover_daily_job(child):
    job = dict(child.job, slot=END.event_slot(), id="special", start_at=END.START_AT)
    d = child.restore(END.START_AT - 5, job=job)
    assert d.lights_out(job) == END.START_AT and d.job is None and d.phase == "break"
    assert d.store.load_race(child.slot["race_id"], "results") is None


# ---------------- the version before: 8 hours, as a slot of the normal schedule ----------------
def old_state(phase, **kw):
    """director.json as that version wrote it, in its endurance race."""
    t = at(DAY, 22)
    slot = {"race_id": "2027-01-04-2200", "index": 9, "quali_at": t, "reveal_at": t - 1500, "type": "mixed", "classic": False, "endurance": True,
            "day": "2026-12-30", "nominal": at(dt.date(2027, 1, 4), 20) + 2, "start_at": t + 1040, "end_at": t + 30000, "est": True}
    st = {"phase": phase, "slot": slot, "revealed": slot["race_id"], "announced": slot["race_id"], "t_phase": t + 1040, "quali": {"ann#1": 70.0},
          "laps_total": 330, "last_nominal": slot["nominal"], "recent": [{"race_id": slot["race_id"], "type": "mixed", "nominal": slot["nominal"],
          "quali_at": t, "endurance": True}], "pace_s_km": 15.0, "setting": "auto", "normal_laps": 50, "last_endurance": slot["race_id"],
          "endurance_day": "2026-12-30", "saved_at": t + 20000}
    if phase == "race":
        st.update(race_elapsed=18000.0, finish={}, finish_laps={}, fastest=["ann#1", 80.0], flag_elapsed=None,
                  order=[{"car": "ann#1", "owner": "ann", "laps": 260, "progress": 260.5, "penalty": 0.0, "best": 80.0, "stops": 3, "api": 4, "status": "track"}],
                  weather={"seed": 3, "cells": [], "t": 18000.0, "w": 0.0})
    return dict(st, **kw)


@pytest.mark.parametrize("phase,kw,points", [("race", {}, 260), ("race", {"laps_total": 600}, None), ("race", {"flag_elapsed": 17990.0}, 260),
                                             ("grid", {}, None), ("quali", {}, None), ("break", {}, None), ("results", {"slot": None}, None)])
def test_the_first_start_after_the_8_hour_version(org, monkeypatch, phase, kw, points, tmp_path):
    """Its race ends there, by the rules for a long outage, and the normal races go on at their own length."""
    monkeypatch.setattr(S, "RELIEF", S.Relief(S))
    S.write_script(os.path.join(S.DATA_DIR, "stints"), "ann.2", BOT)
    S.save_json(os.path.join(S.DATA_DIR, "director.json"), old_state(phase, **kw))
    d = org.S.SIM.director = Director(S, str(tmp_path), laps_total=50)
    d.schedule = SC.BackToBack(SC, d)
    d.division = "F1"
    now = org.S.SIM.clock.t = at(DAY, 22) + 20030
    d.restore(S.load_json(os.path.join(S.DATA_DIR, "director.json"), {}))
    assert d.phase in ("break", "overnight") and d.slot is None and d.laps_total == 50 and not d.endurance
    d.snapshot()
    nxt = d.schedule.next_slot(now)
    assert not END.is_one(nxt) and nxt["race_id"] == "2027-01-05-0800", "on with the race after it"
    d.save()
    assert S.load_json(os.path.join(S.DATA_DIR, "director.json"), {})["laps_total"] == 50
    res = d.store.load_race("2027-01-04-2200", "results")
    assert (res["rows"][0]["points"] if res and res["rows"] else None) == points
    if kw.get("slot", 1):
        assert not os.path.exists(os.path.join(S.DATA_DIR, "stints", "ann.2.py"))


@pytest.mark.parametrize("phase", ["race", "grid", "quali"])
def test_f2_and_f3_after_the_8_hour_version(child, monkeypatch, phase, tmp_path):
    monkeypatch.setattr(END, "MODE", False)
    started = []
    monkeypatch.setattr(RB.SupportDirector, "start_job", lambda self, j: started.append(j["id"]))
    st = old_state(phase, job_id="old", normal_laps=None)
    job = {"id": "old", "stage": "grid", "slot": st["slot"], "lineup": ["ann"], "laps": 330, "created": st["saved_at"] - 60}
    d = RB.SupportDirector(S, str(tmp_path), str(tmp_path))
    child.sim.clock.t = st["saved_at"] + 30
    d.restore(st, job)
    assert d.phase == "break" and not started and d.stale(job, child.sim.clock.t)
    d.snapshot()


def test_a_restart_on_the_grid_and_one_that_comes_too_late(child, monkeypatch):
    started = []
    monkeypatch.setattr(RB.SupportDirector, "start_job", lambda self, j: started.append(j["id"]))
    assert child.restore(child.start - 60, phase="grid").over is None and started == ["j"]
    d = child.restore(child.start + 4 * 3600, phase="grid")
    assert d.over == "j" and started == ["j"]
    assert not d.stale(child.job, child.start + 10000) and d.stale(child.job, child.start + 11000)
    normal = {"slot": SC.day(DAY)[0], "created": 1000.0}
    assert not d.stale(normal, 2700.0) and d.stale(normal, 2900.0)


# ---------------- the flag ----------------
def test_the_clock_ends_it_and_the_laps_are_an_estimate(child):
    d = child.restore(child.start + 7200)
    a, b = (NS(name=n, laps=80, status="track", last_lap=80.0, lap_log=[{"time": 80.0}] * 5, id=i, p=80.0) for i, n in enumerate(("ann#1", "bob#1")))
    child.sim.cars = {"ann#1": a, "bob#1": b}
    child.sim.timing = NS(progress=lambda c: c.p)
    a.laps = a.p = 81
    d.lap_done(a, [a])
    left = child.flag - child.sim.clock.t
    assert d.laps_total == 81 + int(left / 80) + 1 and d.flag_t is None
    d.laps_total = 81
    b.laps = b.p = 81
    d.lap_done(b, [b])
    assert d.flag_t is None, "laps never end it"
    child.sim.clock.t = child.flag + 1
    b.laps, b.p, a.p = 82, 82, 82.5
    d.lap_done(b, [b])
    assert d.flag_t is None, "not the leader on the road"
    a.laps = a.p = 83
    d.lap_done(a, [a])
    assert d.flag_t is not None and d.laps_total == 83 and list(d.finish) == ["ann#1"]


# ---------------- scripts ----------------
def upload(user, code=BOT + "# new\n"):
    got = []
    h = NS(_send=lambda status, body, *a, **k: got.append((status, body)))
    S.Handler._save_script(h, "/api/my/bot", user, {"code": code})
    return got[0]


@pytest.mark.parametrize("where", ["f1", "f2", "queued"])
def test_an_upload_goes_to_both_races(org, monkeypatch, where):
    go(org, at(DAY, 23, 55))
    org.children[1].live.update(job=org.job(1), phase="race", at=time.time() - 5, waiting=[])
    org.children[2].live.update(job=org.job(2), phase="race", at=time.time() - 5, waiting=[])
    d = org.S.SIM.director
    d.phase = "race"
    monkeypatch.setattr(S, "RB_LIVE", {"phase": "race", "lineup": ["cat"]} if where == "f2" else {})
    swapped = []

    def division_swap(path, timeout, ch, data):
        assert path == "/api/internal/swap" and ch is S.F2 and data["user"] == "cat"
        swapped.append(data["user"])
        return 200, "application/json", b'{"swapped": true}'

    monkeypatch.setattr(S, "support_get", division_swap)
    monkeypatch.setattr(S, "hot_swap", lambda u, c: where == "f1" and not swapped.append(u))
    monkeypatch.setattr(S, "copied_from", lambda u, c: None)
    user, tier = ("cat", 2) if where == "f2" else ("ann", 1)
    for u in (user, "bob"):
        os.utime(os.path.join(org.children[tier if u == user else 1].bots, u + ".py"), (1, 1))
    assert not org.waiting(user)
    status, body = upload(user)
    assert status == 200 and body["ok"] and body["relief"] is True and bool(body.get("swapped")) is (where != "queued")
    with open(os.path.join(org.children[tier].bots, user + ".py")) as f:
        assert f.read().endswith("# new\n"), "that race's server finds it and keeps it for the next stop"
    if where == "f2":
        assert swapped == ["cat"]
        with open(S.bot_path("cat")) as f:
            assert f.read().endswith("# new\n"), "the next grid and benchmark use the accepted script"
    assert org.waiting(user) and not org.waiting("bob")
    org.children[tier].live.update(phase="results")
    assert "relief" not in upload(user)[1], "that race is over"


def test_a_rejected_script_reaches_neither(org, monkeypatch):
    go(org, at(DAY, 23, 55))
    org.S.SIM.director.phase = "race"

    def no(u, c):
        raise S.SwapRejected("crashed")
    monkeypatch.setattr(S, "hot_swap", no)
    assert upload("ann")[0] == 400
    with open(os.path.join(org.children[1].bots, "ann.py")) as f:
        assert f.read() == BOT


# ---------------- the site ----------------
def get(path):
    got = []
    h = NS(path=path, headers={}, _send=lambda status, body, *a, **k: got.append((status, body)))
    S.Handler.do_GET(h)
    return got[0]


def test_the_grid_is_there_while_the_race_is_on(org, monkeypatch, tmp_path):
    monkeypatch.setattr(S, "F2", S.Child("F2", 2, "/race-b", str(tmp_path / "support"), 1))
    monkeypatch.setattr(S, "F3", S.Child("F3", 3, "/f3", str(tmp_path / "f3"), 1))
    go(org, at(DAY, 23, 55))
    rid = org.st["race"]["race_id"]
    for t, c in org.children.items():
        Store(c.dir).save_race(rid, "quali", {"race_id": rid, "times": {}, "grid": [{"pos": 1, "car": "t%d#1" % t}]})
    _, body = get("/api/results?race=" + rid)
    assert all(body[k]["endurance"] for k in ("quali", "race_b_quali", "f3_quali"))
    assert [body[k]["grid"][0]["car"] for k in ("quali", "race_b_quali", "f3_quali")] == ["t1#1", "t2#1", "t3#1"] and body["results"] is None


def test_finished_support_divisions_leave_the_feed_and_keep_results(org, monkeypatch, tmp_path):
    monkeypatch.setattr(S, "F2", S.Child("F2", 2, "/race-b", str(tmp_path / "support"), 1))
    monkeypatch.setattr(S, "F3", S.Child("F3", 3, "/f3", str(tmp_path / "f3"), 1))
    del org.children[1]
    go(org, at(DAY, 23, 55))
    rid = org.st["race"]["race_id"]
    finish(org, 2, [row("cat", 25)])
    live = org.public(END.START_AT + 60)[0]
    assert [d["name"] for d in live["divisions"]] == ["F3"]
    assert "cat" not in live["teams"]
    finish(org, 3, [row("eve", 25)])
    for collected in (False, True):
        if collected:
            for tier, child in ((2, S.F2), (3, S.F3)):
                END.collect(Store(child.dir), org.children[tier].dir)
        assert org.public(END.START_AT + 60)[0]["state"] == "done"
        _, result = get("/api/results?race=" + rid)
        assert result["results"] is None
        assert result["race_b"]["rows"][0]["owner"] == "cat"
        assert result["f3"]["rows"][0]["owner"] == "eve"


def test_the_line_ups_stay_when_a_team_is_promoted(org, tmp_path):
    go(org, at(DAY, 23, 55))
    S.save_json(str(tmp_path / "divisions.json"), {"teams": dict(ann=1, bob=2, cat=1, dan=2, eve=3, fay=3)})
    live = org.public(END.START_AT + 60)[0]
    assert live["state"] == "live" and live["teams"] == dict(ann=1, bob=1, cat=2, dan=2, eve=3, fay=3)


# ---------------- disk, the off switch ----------------
def test_its_replay_goes_after_2_days_in_one_piece(monkeypatch, tmp_path):
    monkeypatch.setattr(S, "DATA_DIR", str(tmp_path))
    monkeypatch.setattr(S, "REPLAY_DIR", str(tmp_path / "replay"))
    st, end = Store(str(tmp_path)), time.time()
    rids = "2026-12-30-2000", "2026-12-30-2200"
    for rid, meta in zip(rids, ({}, {"endurance": True})):
        st.save_race(rid, "meta", meta)
        os.makedirs(os.path.join(st.race_dir(rid), "replay"))
        S.save_json(os.path.join(st.race_dir(rid), "replay", "index.json"), {"chunks": [{"i": i} for i in range(24)]})
        for i in range(24):
            p = os.path.join(st.race_dir(rid), "replay", "%d.jsonl.gz" % i)
            open(p, "w").close()
            os.utime(p, (end - (23 - i) * 3600,) * 2)

    def left(rid):
        return len([f for f in os.listdir(os.path.join(st.race_dir(rid), "replay")) if f.endswith(".gz")])
    S.prune_replays(end + (END.REPLAY_DAYS - 0.5) * 86400)
    assert left(rids[1]) == 24, "all of it, until the end of the race is 2 days ago"
    S.prune_replays(end + (END.REPLAY_DAYS + 0.1) * 86400)
    assert left(rids[1]) == 0 and S.load_json(os.path.join(st.race_dir(rids[1]), "replay", "index.json"), {})["expired"]
    assert left(rids[0]) == 24, "a normal race's: 7 days"
    monkeypatch.setattr(S, "SIM", NS(director=NS(store=st)))
    status, body = get("/api/replay/%s/0" % rids[1])
    assert status == 410 and "%g days" % END.REPLAY_DAYS in body["error"]


@pytest.mark.parametrize("env,want", [({"PITWALL_ENDURANCE": "0"}, []), ({"PITWALL_ENDURANCE_DIVISIONS": "1,3"}, ["/endurance", "/endurance-f3"]),
                                      ({}, ["/endurance", "/endurance-f2", "/endurance-f3"])])
def test_the_switches(env, want, tmp_path):
    code = "import json, server as S; print(json.dumps([u for u in S.CHILDREN if 'endurance' in u]))"
    out = subprocess.run([sys.executable, "-c", code], cwd=S.ROOT, env=dict(os.environ, PITWALL_DATA=str(tmp_path), **env), capture_output=True, text=True)
    assert json.loads(out.stdout.splitlines()[-1]) == want, out.stderr[-500:]


def test_its_races_are_numbered_by_the_division_they_count_in(tmp_path, monkeypatch):
    """Its own server hands the results on, so a number from there would be another race's: the link waits for the real one."""
    from race.director import Director
    from race.store import Store
    monkeypatch.setattr(END, "MODE", True)
    own = Director(S, str(tmp_path / "own")).store
    res = {"race_id": "2026-12-01-2200", "type": "power", "laps": 9, "at": 500, "rows": []}
    own.save_race(res["race_id"], "results", res)
    assert own.number(res["race_id"]) is None and own.load_race(res["race_id"], "results")["number"] is None
    f1 = Store(str(tmp_path / "f1"))
    for i, rid in enumerate(("2026-12-02-0800", "2026-12-02-0930")):
        f1.save_race(rid, "results", dict(res, race_id=rid, at=100 + i))
    END.collect(f1, str(tmp_path / "own"))
    assert [f1.number(r) for r in ("2026-12-02-0800", "2026-12-02-0930", "2026-12-01-2200")] == [1, 2, 3]
