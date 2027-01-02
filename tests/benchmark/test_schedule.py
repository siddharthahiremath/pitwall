"""When the benchmark runs, what it runs next, versions, and what survives (race/benchmark.py), with a fake clock and a fake child."""
import json
import os
import subprocess
from types import SimpleNamespace

import pytest

from race import benchmark as BM


def load_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, obj):
    with open(path + ".tmp", "w") as f:
        json.dump(obj, f)
    os.replace(path + ".tmp", path)


class Child:
    """Stands in for the benchmark process."""
    def __init__(self, args, env=None, **kw):
        self.env, self.code, self.signals = env, None, []
        self.run = env["PITWALL_DATA"]
        self.job = load_json(os.path.join(self.run, "job.json"), None)
        self.stubborn, self.game = False, "g1"

    def write(self, *rows):
        with open(os.path.join(self.run, "out.jsonl"), "a") as f:
            f.write("".join(json.dumps(dict({"game": self.game}, **r)) + "\n" for r in rows))

    def do(self, n, wall=20.0, **kw):
        """Finish task n."""
        t = self.job["tasks"][n]
        if t["kind"] == "solo":
            got = dict({"quali": 60.0, "stint": 250.0, "laps": 4, "inc": 0, "out": None}, **kw)
        else:
            got = {"cars": [dict({"owner": o, "slot": i, "pos": i, "laps": 3, "won": 0, "lost": 0, "inc": 0, "out": None, "best": 61.0}, **kw)
                            for i, o in enumerate(t["owners"])]}
        self.write(dict(got, **self.head(n), wall=wall, ticks=8000 if t["kind"] == "solo" else 4000, ms={o: 2.0 for o in t["owners"]}))

    def head(self, n):
        t = self.job["tasks"][n]
        return {"n": n, "kind": t["kind"], "event": t["event"]["i"], "owners": t["owners"]}

    def poll(self):
        return self.code

    def terminate(self):
        self.signals.append("term")
        if not self.stubborn:
            self.code = -15

    def kill(self):
        self.signals.append("kill")
        self.code = -9

    def wait(self, timeout=None):
        if self.code is None:
            raise subprocess.TimeoutExpired("x", timeout)


class World:
    def __init__(self, tmp_path):
        self.now, self.children, self.busy = 1_000_000.0, [], 0.1
        self.dir = str(tmp_path)
        self.director = SimpleNamespace(phase="race", race_t0=0.0, endurance=False, last_endurance=None, idle=lambda: self.director.phase in ("break", "overnight", "results"),
                                        next_event_at=lambda: self.now + 3600)
        self.relief = False
        self.S = SimpleNamespace(
            DATA_DIR=self.dir, ROOT=BM.__file__.rsplit("/", 2)[0], load_json=load_json, save_json=save_json, ACCOUNTS={}, RB_LIVE={}, F3_LIVE={},
            benched=lambda o: o in self.benched, bot_path=lambda o: os.path.join(self.dir, "bots", o + ".py"), RELIEF=SimpleNamespace(on=lambda: self.relief),
            SIM=SimpleNamespace(paused=False, speed=1.0, rate=1.0, t=1000.0, director=self.director, clock=lambda: self.now))
        self.benched = set()
        os.makedirs(os.path.join(self.dir, "bots"))

    def deploy(self, owner, code):
        self.S.ACCOUNTS.setdefault(owner, {"color": "#ff0000"})
        path = self.S.bot_path(owner)
        with open(path, "w") as f:
            f.write(code)
        self.stamp = getattr(self, "stamp", 1_000_000) + 10
        os.utime(path, (self.stamp, self.stamp))

    def bench(self):
        def popen(args, **kw):
            self.children.append(Child(args, **kw))
            return self.children[-1]
        b = BM.Benchmark(self.S, clock=lambda: self.now, popen=popen, load=lambda: self.busy)
        b.recover()
        b.score()
        return b

    def tick(self, b, seconds=5.0):
        self.now += seconds
        b.step()


@pytest.fixture
def world(tmp_path, monkeypatch):
    for k in [k for k in os.environ if k.startswith("PITWALL_BENCHMARK")]:
        monkeypatch.delenv(k)
    monkeypatch.setattr(BM, "game_id", lambda S, code=None: "g1")
    monkeypatch.setattr(BM, "sweep", lambda folder: 0)
    w = World(tmp_path)
    for o in ("ann", "bob", "cat"):
        w.deploy(o, "# %s 1" % o)
    return w


def row(b, owner, n=None):
    rows = [r for r in b.public()["versions"] if r["owner"] == owner and (n is None or r["n"] == n)]
    return rows[-1]


def first_round(w, b):
    """Run one round to its end: every version gets a solo session and a race."""
    w.tick(b)
    w.now = b.data["next_at"]
    w.tick(b, 1)
    c = w.children[-1]
    seen = set()
    for n, t in enumerate(c.job["tasks"]):
        if not set(t["owners"]) <= seen or t["kind"] == "race":
            c.do(n)
            seen |= set(t["owners"]) if t["kind"] == "solo" else set()
    c.code = 0
    w.tick(b)
    assert b.proc is None
    return c


# ---------------- when ----------------
def test_rounds_come_every_hour_and_get_ten_minutes(world):
    b = world.bench()
    assert b.every_s == 3600 and b.budget_s == 600
    world.tick(b)
    assert not world.children                              # not the moment the server starts
    world.tick(b, BM.FIRST_ROUND_S)
    assert len(world.children) == 1 and world.children[0].job["budget_s"] == 600
    started = world.now
    world.children[0].code = 0
    world.tick(b)
    world.tick(b, 3600 - 10)
    assert len(world.children) == 1
    world.tick(b, 10)
    assert len(world.children) == 2 and b.data["next_at"] >= started + 2 * 3600


def test_env_sets_the_times_and_turns_it_off(world, monkeypatch):
    monkeypatch.setenv("PITWALL_BENCHMARK_HOURS", "3")
    monkeypatch.setenv("PITWALL_BENCHMARK_MINUTES", "4")
    b = world.bench()
    assert (b.every_s, b.budget_s) == (3 * 3600, 240)
    monkeypatch.setenv("PITWALL_BENCHMARK", "0")
    b = world.bench()
    b.loop()                                               # returns at once
    assert not b.on and not world.children and b.public()["on"] is False


@pytest.mark.parametrize("why", ["grid", "quali", "lights", "break", "load", "slow"])
def test_it_waits_for_a_quiet_moment(world, why):
    b, d, sim = world.bench(), world.director, world.S.SIM
    b.data["next_at"] = world.now
    if why in ("grid", "quali"):
        d.phase = why
    elif why == "lights":
        d.race_t0 = sim.t - 30
    elif why == "break":
        d.phase, d.next_event_at = "break", lambda: world.now + 300
    elif why == "load":
        world.busy = 2.0
    else:
        sim.rate = 0.7
    world.tick(b)
    assert not world.children and b.public()["waiting"]
    d.phase, d.race_t0, world.busy, sim.rate = "race", 0.0, 0.1, 1.0
    world.tick(b)
    assert len(world.children) == 1


def test_overrun_is_killed_and_what_it_finished_counts(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    c = world.children[0]
    c.stubborn = True
    c.do(0)
    world.tick(b, 600)
    assert not c.signals
    world.tick(b, 20)
    assert c.signals == ["term", "kill"] and b.proc is None
    assert len(b.data["sessions"]) == 1 and not os.path.exists(b.run)


def test_it_yields_when_the_live_race_falls_behind(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    world.S.SIM.rate = 0.8
    world.tick(b)
    world.S.SIM.rate = 1.0                                 # a single hiccup is no reason
    world.tick(b)
    world.S.SIM.rate = 0.8
    world.tick(b), world.tick(b)
    assert b.proc is not None
    world.tick(b)
    assert b.proc is None and world.children[0].signals == ["term"]


def test_shutdown_stops_the_child(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    b.on = False
    b.stop()
    assert world.children[0].signals == ["term"] and not os.path.exists(b.run)


def test_the_child_gets_no_secrets_and_no_live_folders(world, monkeypatch):
    for k in ("PITWALL_TRACK_SECRET", "PITWALL_EXPORT_TOKEN", "PITWALL_PRACTICE_KEY", "SOME_WEBHOOK_URL", "PITWALL_ACCOUNTS_FILE", "PITWALL_MAIN_DATA",
              "PITWALL_MEMORY", "PITWALL_TTS", "PITWALL_PRACTICE_SETUPS", "PITWALL_SUPPORT_MODE", "PITWALL_ENDURANCE_MODE", "PITWALL_SOMETHING_NEW_DIR"):
        monkeypatch.setenv(k, "x")
    monkeypatch.setenv("PITWALL_DAMAGE", "0")              # the game's own switches do reach it
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    env = world.children[0].env
    assert "x" not in env.values() and env["PITWALL_DAMAGE"] == "0"
    assert env["PITWALL_DATA"].startswith(os.path.join(world.dir, "benchmark")) and env["PITWALL_SUPPORT"] == "0"


# ---------------- versions ----------------
def test_an_upload_never_starts_a_round(world):
    b = world.bench()
    first_round(world, b)
    due = b.data["next_at"]
    world.deploy("ann", "# ann 2")
    for _ in range(20):
        world.tick(b)
    assert len(world.children) == 1 and b.data["next_at"] == due


def test_a_changed_script_waits_with_no_results_and_the_old_one_keeps_its_score(world):
    b = world.bench()
    first_round(world, b)
    old = row(b, "ann")
    assert old["n"] == 1 and old["scores"]["overall"]
    world.deploy("ann", "# ann 2")
    world.tick(b)
    new = row(b, "ann")
    assert new["n"] == 2 and new["new"] and new["current"] and new["scores"] == {} and new["solo"] == new["races"] == 0
    assert row(b, "ann", 1)["scores"] == old["scores"] and row(b, "ann", 1)["current"] is False and row(b, "ann", 1)["rank"]
    assert not row(b, "bob").get("new")


def test_the_changed_script_is_first_in_the_next_round(world):
    b = world.bench()
    first_round(world, b)
    world.deploy("cat", "# cat 2")
    world.tick(b)
    world.now = b.data["next_at"]
    world.tick(b)
    c = world.children[-1]
    assert c.job["teams"]["cat"] == "cat:2" and c.job["tasks"][0]["owners"] == ["cat"]
    with open(os.path.join(c.run, "bots", "cat.py")) as f:
        assert f.read() == "# cat 2"
    c.do(0)
    c.code = 0
    world.tick(b)
    assert row(b, "cat")["solo"] == 1 and "new" not in row(b, "cat")
    assert row(b, "cat", 1)["solo"] >= 1                   # not mixed up with the old one's


def test_only_the_latest_of_several_uploads_is_tested(world):
    b = world.bench()
    first_round(world, b)
    for i in (2, 3, 4):
        world.deploy("ann", "# ann %d" % i)
        world.tick(b)
        assert row(b, "ann")["n"] == 2                     # the waiting one is replaced
    world.now = b.data["next_at"]
    world.tick(b)
    with open(os.path.join(world.children[-1].run, "bots", "ann.py")) as f:
        assert f.read() == "# ann 4"
    assert [v["n"] for v in b.data["teams"]["ann"]] == [1, 2]


def test_an_upload_during_a_round_does_not_touch_the_version_being_tested(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    c = world.children[0]
    world.deploy("ann", "# ann 2")
    world.tick(b)
    n = next(n for n, t in enumerate(c.job["tasks"]) if t["owners"] == ["ann"])
    c.do(n)
    c.code = 0
    world.tick(b)
    assert row(b, "ann", 1)["solo"] == 1 and row(b, "ann", 2)["new"]


def test_going_back_to_an_earlier_script_is_that_version_again(world):
    b = world.bench()
    first_round(world, b)
    world.deploy("ann", "# ann 2")
    world.tick(b)
    world.deploy("ann", "# ann 1")
    world.tick(b)
    assert row(b, "ann")["n"] == 1 and row(b, "ann")["current"] and row(b, "ann")["solo"] >= 1
    assert len([r for r in b.public()["versions"] if r["owner"] == "ann"]) == 1      # the untested v2 is gone


def test_a_new_script_is_tested_while_the_24_hour_race_runs(world):
    """That race is on nearly all day. The script is public knowledge at once: it goes live in the normal races right away."""
    b = world.bench()
    first_round(world, b)
    world.relief = True
    world.deploy("ann", "# ann 2")
    world.tick(b)
    assert row(b, "ann")["n"] == 2 and row(b, "ann")["new"]
    world.now = b.data["next_at"]
    world.tick(b)
    with open(os.path.join(world.children[-1].run, "bots", "ann.py")) as f:
        assert f.read() == "# ann 2"


def test_the_public_view_has_no_code_circuits_or_hashes(world):
    b = world.bench()
    first_round(world, b)
    text = json.dumps(b.public())
    secrets = ["# ann", b.data["teams"]["ann"][0]["hash"], str(BM.event(0)["seed"]), "seed", "event", "hash", BM.event(0)["race_id"]]
    assert not [s for s in secrets if s in text]


# ---------------- what to run ----------------
def prices(budget_s=600, solo=30, race=10, **data):
    """Bots that think for no time at all, unless told otherwise: a solo session takes `solo` seconds, a race `race` a car."""
    return BM.Prices(dict({"base": {"solo": solo, "race": race}, "ms": dict({k: 0.0 for k in teams(30).values()}, **data.pop("ms", {}))}, **data), budget_s)


def teams(n):
    return {"t%02d" % i: "t%02d:1" % i for i in range(n)}


def test_solo_events_go_in_order_so_versions_meet_on_the_same_ones():
    tasks = BM.plan([], teams(3), "g", prices(400, 10, 5), seed=1)
    for o in teams(3):
        mine = [t["event"]["i"] for t in tasks if t["kind"] == "solo" and t["owners"] == [o]]
        assert mine and mine == list(range(len(mine)))


def test_time_is_split_between_solo_sessions_and_races():
    tasks = BM.plan([], teams(20), "g", prices(600, 30, 10), seed=1)
    solo = sum(30 for t in tasks if t["kind"] == "solo")
    race = sum(10 * len(t["owners"]) for t in tasks if t["kind"] == "race")
    assert solo + race >= 600 and abs(solo - race) <= 100


def test_grid_slots_even_out():
    slots, sessions = {k: [] for k in teams(8)}, []
    for r in range(12):
        for t in BM.plan(sessions, teams(8), "g", prices(300, 30, 10), seed=r):
            if t["kind"] == "race":
                sessions.append({"kind": "race", "game": "g", "event": 0, "m": 8, "cars": [
                    {"key": o + ":1", "slot": i, "pos": i, "out": None} for i, o in enumerate(t["owners"])]})
                for i, o in enumerate(t["owners"]):
                    slots[o].append(i)
    mean = [sum(v) / len(v) for v in slots.values()]
    assert min(len(v) for v in slots.values()) >= 10 and max(mean) - min(mean) < 1.0


def test_fewest_sessions_then_widest_interval_come_first():
    def done(k, n):
        return [{"kind": "solo", "key": k, "game": "g", "event": e, "out": None} for e in range(n)]
    s = done("t00:1", 4) + done("t01:1", 2) + done("t02:1", 4) + done("t03:1", 4)
    wide = {"t%02d:1" % i: {"scores": {"pace": [50, w]}} for i, w in enumerate((3, 1, 9, 5))}
    order = [t["owners"][0] for t in BM.plan(s, teams(4), "g", prices(60, 10, 2.5), 1, table=wide) if t["kind"] == "solo"]
    assert order[:3] == ["t01", "t01", "t02"]


def test_a_script_that_never_loads_is_given_up_on():
    dead = [{"kind": "solo", "key": "t00:1", "game": "g", "event": e, "out": "did not load"} for e in range(BM.GIVE_UP)]
    assert not [t for t in BM.plan(dead, teams(4), "g", prices(), 1) if "t00" in t["owners"]]


def test_a_new_game_means_measuring_again():
    s = [{"kind": "solo", "key": "t00:1", "game": "old", "event": e, "out": None} for e in range(16)]
    assert BM.plan(s, teams(1), "g", prices(60), 1)[0]["event"]["i"] == 0
    assert BM.plan([dict(r, game="g") for r in s], teams(1), "g", prices(60), 1) == []       # measured well enough: nothing to do


def test_the_circuits_are_not_the_live_races_and_need_the_secret(monkeypatch):
    from race import schedule as SCHED
    mine = {BM.event(i)["seed"] for i in range(BM.SOLO_MAX)}
    assert len(mine) == BM.SOLO_MAX and not mine & {SCHED.seed_for(BM.event(i)["race_id"]) for i in range(BM.SOLO_MAX)}
    monkeypatch.setattr(SCHED, "SECRET", b"another")
    assert not mine & {BM.event(i)["seed"] for i in range(BM.SOLO_MAX)}


# ---------------- what survives ----------------
def test_results_survive_a_restart_and_accumulate(world):
    b = world.bench()
    first_round(world, b)
    before = b.public()["versions"]
    b2 = world.bench()
    assert b2.public()["versions"] == before and b2.data["next_at"] == b.data["next_at"]
    n = row(b2, "ann")["solo"]
    world.now = b2.data["next_at"]
    world.tick(b2)
    c = world.children[-1]
    c.do(next(i for i, t in enumerate(c.job["tasks"]) if t["owners"] == ["ann"]))
    c.code = 0
    world.tick(b2)
    assert row(b2, "ann")["solo"] == n + 1


def test_a_server_that_died_during_a_round_keeps_what_was_done(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    c = world.children[0]
    c.do(0)
    world.tick(b)
    c.do(1)
    with open(os.path.join(c.run, "out.jsonl"), "a") as f:
        f.write('{"n": 2, "kind": "so')                    # killed in the middle of a line
    b2 = world.bench()                                     # b is gone without a word
    assert len(b2.data["sessions"]) == 2 and b2.data["last"]["sessions"] == 2 and not os.path.exists(b2.run)


def test_a_child_that_ran_another_game_is_turned_away(world):
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    world.children[0].write({"n": 0, "kind": "solo", "event": 0, "owners": ["ann"], "wall": 9, "game": "other", "quali": 1, "stint": 1, "laps": 4, "inc": 0, "out": None})
    world.tick(b)
    assert b.data["sessions"] == []


def test_growth_is_bounded(world, monkeypatch):
    monkeypatch.setattr(BM, "KEEP_RACES", 5)
    b = world.bench()
    for v in range(2, 9):
        first_round(world, b)
        world.deploy("ann", "# ann %d" % v)
        world.tick(b)
    b.prune()
    assert len(b.data["teams"]["ann"]) <= BM.KEEP_VERSIONS and [v["n"] for v in b.data["teams"]["ann"]][-1] == 8
    assert sum(r["kind"] == "race" for r in b.data["sessions"]) <= 5
    assert not [r for r in b.data["sessions"] if r.get("key") == "ann:1"]


def test_a_deleted_account_leaves_nothing_behind(world):
    b = world.bench()
    first_round(world, b)
    del world.S.ACCOUNTS["bob"]
    assert "bob" not in json.dumps(b.public())             # at once
    b.prune()
    b.save()
    with open(b.file) as f:
        assert "bob" not in f.read()
    assert not os.path.exists(b.script("bob"))


def test_benched_teams_are_not_run(world):
    world.benched.add("cat")
    b = world.bench()
    b.data["next_at"] = world.now
    world.tick(b)
    assert not [t for t in world.children[0].job["tasks"] if "cat" in t["owners"]]


# ---------------- nobody holds the round up ----------------
def solo_first(w, b):
    w.now = b.data["next_at"]
    w.tick(b)
    return w.children[-1]


@pytest.mark.parametrize("how", ["cut", "died", "killed"])
def test_a_session_without_a_result_is_remembered(world, how):
    """The time ran out, the child died, or this side had to stop it. The version isn't first again and the others get their turn."""
    b = world.bench()
    first_round(world, b)
    world.deploy("ann", "# ann 2")
    world.tick(b)
    c = solo_first(world, b)
    assert c.job["tasks"][0]["owners"] == ["ann"]
    c.write(dict(c.head(0), start=True))
    if how == "cut":
        c.write(dict(c.head(0), cut="the round was over", wall=580))
    world.tick(b)
    if how == "killed":
        b.stop("test")
    else:
        c.code = -9
        world.tick(b)
    assert [r["keys"] for r in b.data["sessions"] if r["kind"] == "cut"] == [["ann:2"]]
    assert row(b, "ann")["n"] == 2 and row(b, "ann")["new"]                # still nothing to show for it
    c = solo_first(world, b)
    tasks = [t for t in c.job["tasks"] if t["kind"] == "solo"]
    assert tasks[0]["owners"] != ["ann"] or len(tasks) > 1 and tasks[1]["owners"] != ["ann"]
    seen = []
    for t in tasks:
        seen += t["owners"]
    assert {"bob", "cat"} <= set(seen)


def test_a_version_that_never_finishes_costs_the_others_little():
    """Twelve teams, one of which never gets through a session (however that may happen): everybody else gets measured."""
    sessions, turns = [], {o: 0 for o in teams(12)}
    for r in range(20):
        left = 600
        for n, t in enumerate(BM.plan(sessions, teams(12), "g", prices(600, 40, 10), seed=r)):
            need = 700 if "t05" in t["owners"] else 40 if t["kind"] == "solo" else 10 * len(t["owners"])
            keys = [o + ":1" for o in t["owners"]]
            if need > left:
                if need == 700:
                    sessions.append({"kind": "cut", "was": t["kind"], "game": "g", "event": 0, "keys": keys})
                    break
                continue
            left -= need
            if t["kind"] == "solo":
                sessions.append({"kind": "solo", "key": keys[0], "game": "g", "event": t["event"]["i"], "out": None})
                turns[t["owners"][0]] += 1
            else:
                sessions.append({"kind": "race", "game": "g", "event": 0, "m": len(keys), "cars": [{"key": k, "slot": i, "pos": i, "out": None} for i, k in enumerate(keys)]})
    others = [n for o, n in turns.items() if o != "t05"]
    print(turns)
    assert min(others) >= 2


def test_a_bad_hour_makes_races_smaller_not_impossible(world):
    b = world.bench()
    first_round(world, b)
    for _ in range(12):
        c = solo_first(world, b)
        c.write(dict(c.head(0), cut="dear", wall=20, est=5000, ticks=400, ms={}))
        c.code = 0
        world.tick(b)
    c = solo_first(world, b)
    assert {t["kind"] for t in c.job["tasks"]} == {"solo", "race"} and all(t["est"] < 600 for t in c.job["tasks"])


def test_a_session_that_ran_out_of_time_is_reckoned_longer_next_time(world):
    b = world.bench()
    first_round(world, b)
    c = solo_first(world, b)
    n = next(i for i, t in enumerate(c.job["tasks"]) if t["kind"] == "race")
    i, before = c.job["tasks"][n]["event"]["i"], c.job["tasks"][n]["ticks"]
    c.write(dict(c.head(n), cut="time", wall=300, ticks=before, ms={}))
    c.code = 0
    world.tick(b)
    assert b.prices().ticks("race", i) > 1.2 * before
    assert BM.Prices({}, 600).ticks("solo", 2) > 1.3 * BM.Prices({}, 600).ticks("solo", 0)       # circuit 2 is wet


def test_a_newer_script_does_not_inherit_a_failed_try(world):
    b = world.bench()
    first_round(world, b)
    world.deploy("ann", "# ann 2")
    world.tick(b)
    c = solo_first(world, b)
    c.write(dict(c.head(0), cut="the round was over", wall=580))
    c.code = 0
    world.tick(b)
    world.deploy("ann", "# ann 3")
    world.tick(b)
    assert row(b, "ann")["n"] == 2
    assert solo_first(world, b).job["tasks"][0]["owners"] == ["ann"]


def test_a_busy_but_healthy_host_gets_its_rounds(world):
    """The 24-hour race's six servers and all their bots are in the load average all day. The live race keeps its speed: go."""
    b = world.bench()
    world.busy, b.data["next_at"] = 1.2, world.now
    world.S.SIM.rate = 0.97
    world.tick(b)
    c = world.children[0]
    for _ in range(100):
        world.tick(b)
    assert b.proc is c and not c.signals


# ---------------- a changed game ----------------
def test_scripts_that_failed_in_an_older_game_get_a_fresh_try():
    dead = [{"kind": "solo", "key": "t00:1", "game": "old", "event": e, "out": "did not load"} for e in range(BM.GIVE_UP)]
    assert not [t for t in BM.plan(dead, teams(4), "old", prices(), 1) if "t00" in t["owners"]]
    assert [t for t in BM.plan(dead, teams(4), "new", prices(), 1) if t["owners"] == ["t00"]]


def test_the_game_id_covers_what_stands_between_a_bot_and_its_pedals(tmp_path):
    import shutil
    import server
    for name in ("server.py", "race", "botapi", "trackgen", "track.py", "botview.py", "runner_core.py"):
        src = os.path.join(server.ROOT, name)
        (shutil.copytree if os.path.isdir(src) else shutil.copy)(src, tmp_path / name)
    ids = {BM.code_id(tmp_path)}
    changed = ["botapi/autodrive.py", "botapi/controls.py", "botapi/v4.py", "botview.py", "runner_core.py", "race/timing.py", "race/vehicle.py"]
    for name in changed:
        with open(tmp_path / name, "a") as f:
            f.write("X = 1\n")
        ids.add(BM.code_id(tmp_path))
    assert len(ids) == len(changed) + 1

    def edit(a, b):
        with open(tmp_path / "server.py") as f:
            text = f.read()
        assert text.count(a) == 1
        with open(tmp_path / "server.py", "w") as f:
            f.write(text.replace(a, b))
        return BM.code_id(tmp_path)
    now = BM.code_id(tmp_path)
    # what doesn't drive a car: comments, docstrings, layout, the site's view, who gets which pit box
    assert edit("    def add_team(self, owner, path):\n", "    def add_team(self, owner, path):\n        print(owner)\n") == now
    assert edit("    def _snapshot(self, now):\n", "    # a comment\n\n    def _snapshot(self, now):\n        now += 1\n") == now
    assert edit('        \"\"\"All four wheels past the white line during a race: +5 s, once per excursion.\"\"\"\n', '        \"\"\"Changed.\"\"\"   # so\n') == now
    # what might: a new method counts until somebody lists it, and so does a number
    assert edit("    def add_team(self, owner, path):\n", "    def new_method(self):\n        return 1\n\n    def add_team(self, owner, path):\n") != now


def test_sessions_of_an_older_game_go_when_nobody_needs_them(world):
    b = world.bench()
    first_round(world, b)
    old = row(b, "ann")
    b.game = "g2"                                          # (a restart with other code)
    c = solo_first(world, b)
    c.code = 0
    world.tick(b)
    assert row(b, "ann")["scores"] == old["scores"] and row(b, "ann")["old"]         # not tested again yet: the old ones stay
    for left in (True, True, False):                        # one or two sessions are no fair replacement
        c = solo_first(world, b)
        c.game = "g2"
        for n in range(len(c.job["tasks"])):
            c.do(n)
        c.code = 0
        world.tick(b)
        if row(b, "ann")["solo"] < 3:
            assert row(b, "ann")["old"]
    assert row(b, "ann")["scores"]["overall"] and not row(b, "ann")["old"]
    b.prune()
    assert {r["game"] for r in b.data["sessions"]} == {"g2"}


# ---------------- bots that think for long ----------------
def test_a_dear_bot_gets_fewer_sessions_and_smaller_races():
    """45 ms an answer, as the live game allows: its solo session takes most of a round and comes first in it, but not in every one."""
    sessions, p, small = [], prices(race=20, ms={"t03:1": 45.0}), 0
    for r in range(14):
        tasks = BM.plan(sessions, teams(12), "g", p, seed=r)
        firsts = [t["owners"] for t in tasks if t["kind"] == "solo" and t["est"] > 200]
        assert firsts in ([], [["t03"]]) and (not firsts or tasks[0]["owners"] == ["t03"])
        left = 600.0
        for t in tasks:
            if t["est"] > left:
                continue
            left -= t["est"]
            keys = [o + ":1" for o in t["owners"]]
            if t["kind"] == "solo":
                sessions.append({"kind": "solo", "key": keys[0], "game": "g", "event": t["event"]["i"], "out": None, "s": {keys[0]: t["est"]}})
            else:
                assert t["est"] <= 300
                if "t03" in t["owners"]:
                    small += 1
                    assert 2 <= len(keys) < 10
                sessions.append({"kind": "race", "game": "g", "event": 0, "m": len(keys), "cars": [{"key": k, "slot": i, "pos": i, "out": None} for i, k in enumerate(keys)],
                                 "s": {k: 200.0 if k == "t03:1" else 10.0 for k in keys}})
    n = {k: sum(r["kind"] == "solo" and r["key"] == k for r in sessions) for k in teams(12).values()}
    big = n.pop("t03:1")
    assert 1 <= big < min(n.values()) and small >= 1


def test_a_circuit_that_is_too_long_for_a_dear_bot_is_left_out():
    p = prices(ms={"t00:1": 50.0}, ticks={"solo-0": 13000})
    assert [t["event"]["i"] for t in BM.plan([], teams(1), "g", p, 1) if t["est"] <= 570][0] == 1
    assert not p.too_dear("t00:1") and prices(ms={"t00:1": 90.0}).too_dear("t00:1")


def test_a_version_that_always_failed_gets_one_try_a_day():
    day = 24 * 3600
    dead = [{"kind": "solo", "key": "t00:1", "game": "g", "event": e, "out": "took too long to load", "at": 1000 + e} for e in range(3)]
    assert not [t for t in BM.plan(dead, teams(4), "g", prices(), 1, now=5000) if "t00" in t["owners"]]
    again = [t for t in BM.plan(dead, teams(4), "g", prices(), 1, now=1000 + 2 * day) if "t00" in t["owners"]]
    assert len(again) == 1 and again[0]["kind"] == "solo"
    alive = dead + [{"kind": "solo", "key": "t00:1", "game": "g", "event": 3, "out": None, "at": 1000 + 2 * day}]
    assert [t for t in BM.plan(alive, teams(4), "g", prices(), 1, now=1000 + 2 * day) if t["kind"] == "race" and "t00" in t["owners"]]


@pytest.mark.parametrize("out,problem", [("only errors", "failed"), ("too slow to test", "slow")])
def test_an_old_rank_does_not_hide_a_script_that_cannot_be_scored(world, out, problem):
    b = world.bench()
    first_round(world, b)
    assert row(b, "ann")["rank"]
    world.deploy("ann", "# ann 2")
    world.tick(b)
    assert row(b, "ann", 1)["rank"]                         # still waiting: the old one stands
    for _ in range(3):
        c = solo_first(world, b)
        c.do(next(i for i, t in enumerate(c.job["tasks"]) if t["owners"] == ["ann"]), out=out, quali=None, stint=None, laps=0)
        c.code = 0
        world.tick(b)
    new = row(b, "ann", 2)
    assert new["problem"] == problem and new["why"] == out and "rank" not in row(b, "ann", 1)
    assert (new["scores"]["overall"][0] < 15 and new["rank"]) if problem == "failed" else new["scores"] == {}
    assert row(b, "bob")["rank"]


# ---------------- the page and the endpoint ----------------
def test_a_benched_team_is_not_told_to_wait(world):
    world.benched.add("cat")
    b = world.bench()
    world.tick(b)
    assert row(b, "cat")["benched"] and "benched" not in row(b, "ann")
    with open(os.path.join(BM.__file__.rsplit("/", 2)[0], "static", "js", "ui", "pages", "benchmarks.js")) as f:
        js = f.read()
    assert "data.on ? data.versions.filter((v) => v.new && !v.benched)" in js and "Not tested until the account is verified" in js
    assert "First valid lap" in js and "Best lap" not in js


def test_the_page_is_wired_up_and_escapes_names():
    root = os.path.join(BM.__file__.rsplit("/", 2)[0], "static", "js")
    with open(os.path.join(root, "main.js")) as f:
        main = f.read()
    assert 'route("/benchmarks"' in main and '["/benchmarks", "Benchmarks"]' in main
    with open(os.path.join(root, "ui", "pages", "benchmarks.js")) as f:
        js = f.read()
    raw = [x for x in ("${v.owner}", "${w.owner}", "${team}", "${o}", "${data.waiting}") if x in js]
    assert not raw
