"""Time trial: weekly tracks per type, a solo run per team, the fastest valid lap ranked (race/timetrial.py)."""
import datetime as dt
import os

import pytest

import server as S
from race import timetrial as TT
from race.schedule import TZ

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def pacific(*a):
    return dt.datetime(*a, tzinfo=TZ).timestamp()


def test_week_turns_over_at_monday_midnight_pacific():
    sun = pacific(2026, 12, 20, 23, 59)
    mon = pacific(2026, 12, 21, 0, 1)
    assert TT.week_of(sun) == "2026-W51" and TT.week_of(mon) == "2026-W52"
    assert TT.resets_at(sun) == pacific(2026, 12, 21) and TT.resets_at(mon) == pacific(2026, 12, 28)


def test_board_keeps_each_teams_best_lap_fastest_first(tmp_path):
    d = str(tmp_path)
    assert TT.record(d, "2026-W51", "power", "alice", 62.5, at=1)
    assert TT.record(d, "2026-W51", "power", "bob", 61.9, at=2)
    assert not TT.record(d, "2026-W51", "power", "alice", 63.0, at=3)   # slower: the old time stays
    assert not TT.record(d, "2026-W51", "power", "alice", 62.5, at=4)   # matching it isn't an improvement
    rows = TT.ranked(TT.load_board(d, "2026-W51"), "power")
    assert [(r["pos"], r["team"], r["time"], r["gap"]) for r in rows] == [(1, "bob", 61.9, 0.0), (2, "alice", 62.5, 0.6)]
    assert TT.record(d, "2026-W51", "power", "alice", 61.9, at=5)
    assert [r["team"] for r in TT.ranked(TT.load_board(d, "2026-W51"), "power")] == ["bob", "alice"]   # tie: set first wins
    assert TT.ranked(TT.load_board(d, "2026-W52"), "power") == []      # a new week starts empty


def test_one_queued_run_per_team(tmp_path, monkeypatch):
    monkeypatch.setattr(S, "TT_DIR", str(tmp_path))
    monkeypatch.setattr(S, "TT_JOBS", type(S.TT_JOBS)())
    monkeypatch.setattr(S, "TT_STATE", {"running": None})
    monkeypatch.setattr(S, "TT_FEEDS", {})
    monkeypatch.setattr(S, "TT_QUEUE_MAX", 2)
    assert S.tt_submit("alice", "power", "def drive(s):\n    return {}\n") is None
    assert "already" in S.tt_submit("alice", "flowing", "x = 1\n")
    assert S.tt_submit("bob", "flowing", "x = 1\n") is None
    assert "full" in S.tt_submit("carol", "flowing", "x = 1\n")
    v = S.tt_view("bob")
    assert v["queue"] == 2 and v["me"]["queued"] == 2 and [t["type"] for t in v["tracks"]] == list(TT.TYPES)
    with open(os.path.join(str(tmp_path), "bots", "alice.py")) as f:
        assert "def drive" in f.read()


@pytest.mark.process
def test_a_run_drives_the_weeks_track_alone_and_times_valid_laps(tmp_path, monkeypatch):
    monkeypatch.setattr(S, "TT_DIR", str(tmp_path))
    from race.trial_feed import Broadcast
    feed = Broadcast("tester", "flowing")
    TT.record(tmp_path, "2026-W51", "flowing", "other", 90, ghost=[[0, 1, 2, 0, 0, 0, 0], [360, 2, 1, 15000, 0, 3, 80]])
    res = S.tt_child("run", "2026-W51", "flowing", "tester", os.path.join(ROOT, "examples", "template.py"), feed=feed)
    assert res.get("error") is None, res
    assert len(res["laps"]) == TT.LAPS and res["time"] == min(t for t in res["laps"] if t is not None)
    assert 40 < res["time"] < 120
    info = TT.track_info(str(tmp_path), "2026-W51", "flowing")
    assert info["name"] == res["track"] and len(info["outline"]) > 50
    feed.status = "finished"
    part = feed.read(0)
    assert part["header"]["track"]["centerline"] and part["header"]["leader"]["team"] == "other"
    frames = list(part["frames"])
    while not part.get("done"):
        part = feed.read(part["next"])
        frames.extend(part["frames"])
    assert frames[0]["tyre"] == "soft"
    assert frames[0]["lt"] is None and frames[-1]["times"] == res["laps"]
    assert all(a["t"] < b["t"] for a, b in zip(frames, frames[1:]))
    assert sum(f["lt"] == 0 for f in frames) >= TT.LAPS
    assert not {"setup", "code", "log"}.intersection(frames[0])
    ghost = res["ghost"]
    assert ghost[0][0] == 0 and ghost[-1][0] == frames[-1]["t"]
    assert ghost[-1][0] > sum(t for t in res["laps"] if t is not None)
    assert {point[5] for point in ghost} == set(range(TT.LAPS + 1))
    assert [point[:4] for point in ghost] == [[f["t"], f["x"], f["y"], f["dist"]] for f in frames]
    assert len(ghost) > 100 and all(a[0] < b[0] for a, b in zip(ghost, ghost[1:]))


def test_only_record_holder_has_a_ghost(tmp_path, monkeypatch):
    monkeypatch.setattr(S, "TT_DIR", str(tmp_path))
    week = "2026-W01"
    first = [[0, 1, 2], [60, 2, 3]]
    faster = [[0, 2, 3], [59, 1, 2]]
    TT.record(tmp_path, week, "power", "alice", 60, at=1, ghost=first)
    TT.record(tmp_path, week, "power", "bob", 60, at=2, ghost=[[0, 0, 0]])
    assert S.tt_view(None, week)["tracks"][0]["ghost"] == first
    TT.record(tmp_path, week, "power", "bob", 59, at=3, ghost=faster)
    track = S.tt_view(None, week)["tracks"][0]
    assert track["ghost"] == faster and track["board"][0]["team"] == "bob"
    assert "ghost" not in TT.load_board(tmp_path, week)["power"]["alice"]
    assert S.tt_view(None, "2026-W02")["tracks"][0]["ghost"] is None


def test_saved_race_script_prefers_queued_upload(tmp_path, monkeypatch):
    monkeypatch.setattr(S, "QUEUE_DIR", str(tmp_path / "queued"))
    monkeypatch.setattr(S, "BOT_DIR", str(tmp_path / "bots"))
    (tmp_path / "queued").mkdir()
    (tmp_path / "bots").mkdir()
    queued = tmp_path / "queued/alice.py"
    queued.write_text("new")
    assert S.saved_race_script("alice") == ("new", True)
    assert S.saved_race_script("bob") == (None, False)
    (tmp_path / "bots/alice.py").write_text("live")
    assert S.saved_race_script("alice") == ("new", True)
    queued.unlink()
    assert S.saved_race_script("alice") == ("live", False)
