"""The benchmark process itself (race/benchmark_run.py): the real server.py in benchmark mode with real sandboxed bots."""
import json
import os
import signal
import subprocess
import sys
import time
import types

import pytest

from race import benchmark as BM
from race import benchmark_run as RUN

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
GOOD = open(os.path.join(ROOT, "examples", "apex.py")).read()
SPIN = "API = 2\ndef drive(state):\n    if state['t'] > 20:\n        while True: pass\n    return {'line': 0.0, 'target_speed': 40}\n"
DIES = "import os\nAPI = 2\ndef drive(state):\n    if state['t'] > 8:\n        os._exit(1)\n    return {'line': 0.0, 'target_speed': 40}\n"
BROKEN = "def drive(state)\n    return {}\n"
STILL = "API = 3\ndef drive(state):\n    return {'throttle': 0.0, 'brake': 0.0, 'steer': 0.0}\n"
SLEEPS = "import time\nAPI = 3\ndef drive(state):\n    time.sleep(0.2)\n    return {'line': 0.0}\n"
# Everything below goes straight to the protocol pipe, whichever descriptor it is.
FLOOD = """
import os, threading
API = 3
def flood():
    while True:
        for fd in range(3, 12):
            try: os.write(fd, %s)
            except OSError: pass
threading.Thread(target=flood, daemon=True).start()
def drive(state):
    return {'line': 0.0}
"""
FLOODS = {"lines": FLOOD % "b'{\"x\": 1}\\n' * 500", "endless": FLOOD % "b'x' * 60000",
          "stderr": FLOOD.replace("range(3, 12)", "(2,)") % "b'y' * 60000"}
SPEAK = """
import os
API = 3
def drive(state):
    n = int(round(state['t'] * 20))
    for fd in range(3, 12):
        for k in range(n - 3, n + 4):
            try: os.write(fd, (%s + '\\n').encode())
            except OSError: pass
    return {'line': 0.0}
"""
FLOODS.update(deep=SPEAK % "'[' * 100000", list=SPEAK % "'{\"tick\": %d, \"r\": [1]}' % k",
              odd=SPEAK % "'{\"tick\": %d, \"r\": {\"1\": 5, \"2\": {\"cpu\": {}}}}' % k")


def start(tmp, tasks, bots, budget=300, cpus=2, **env):
    """tasks: [(kind, event, owners)] -> (process, run folder)"""
    run = os.path.join(str(tmp), "benchmark", "run")
    os.makedirs(os.path.join(run, "bots"))
    for name, code in bots.items():
        with open(os.path.join(run, "bots", name + ".py"), "w") as f:
            f.write(code)
    job = {"budget_s": budget, "cpus": cpus, "tasks": [
        {"kind": k, "event": BM.event(e), "owners": o, "est": 5, "ticks": BM.TICKS[k]} for k, e, o in tasks]}
    with open(os.path.join(run, "job.json"), "w") as f:
        json.dump(job, f)
    e = {k: v for k, v in os.environ.items() if not k.startswith("PITWALL_") or k == "PITWALL_NO_SANDBOX"}
    e.update(PITWALL_BENCHMARK_MODE="1", PITWALL_DATA=run, PITWALL_CARS="1", PITWALL_SUPPORT="0", PITWALL_PRACTICE="0", PYTHONHASHSEED="1", **env)
    p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=e, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return p, run


def rows(run):
    try:
        with open(os.path.join(run, "out.jsonl")) as f:
            return [json.loads(x) for x in f if x.endswith("\n")]
    except OSError:
        return []


def finish(p, run, timeout=280):
    out = p.communicate(timeout=timeout)[0]
    assert "Traceback" not in out, out[-3000:]
    return [r for r in rows(run) if "n" in r and "wall" in r], out


def bots_running(run):
    return BM.bot_pids(os.path.join(run, "bots"))


def wait_for(cond, seconds=60):
    end = time.time() + seconds
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.1)
    return False


# ---------------- the real game ----------------
LIVE = """
import json, os, sys
import server
from race import benchmark as BM
class Ready(Exception): pass
def stop(): raise Ready
server.local_guest_starters = stop          # main() calls it right after it set the game up
try: server.main()
except Ready: print(json.dumps([BM.switches(server.SIM), BM.game_id(server)]))
"""


def live_game(tmp, **env):
    e = {k: v for k, v in os.environ.items() if not k.startswith("PITWALL_")}
    e.update(PITWALL_DATA=str(tmp), PITWALL_CARS="2", **env)
    out = subprocess.run([sys.executable, "-c", LIVE], cwd=ROOT, env=e, capture_output=True, text=True, timeout=60)
    return json.loads(out.stdout.strip().splitlines()[-1])


@pytest.mark.process
@pytest.mark.parametrize("env", [{}, {"PITWALL_DAMAGE": "0", "PITWALL_BARRIERS": "0"}])
def test_a_session_runs_the_live_servers_game(tmp_path, env):
    """The id covers every switch, constant and line of code that moves a car. The child takes it after each session, from the
    simulation that ran it; the race server drops results with any other id (test_schedule)."""
    switches, game = live_game(tmp_path / "live", **env)
    assert switches == {"adaptive": True, "vdyn": True, "parts_damage": not env, "tyre_barriers": not env}
    p, run = start(tmp_path, [("solo", 0, ["ann"])], {"ann": BROKEN}, **env)
    got, _ = finish(p, run)
    assert [r["game"] for r in got] == [game]


@pytest.mark.process
def test_a_solo_session_and_that_it_repeats_exactly(tmp_path):
    """Twice, and the second time with four bots allowed to think at once: the same times to the last digit."""
    bots = {"ann": GOOD, "bob": GOOD.replace("API = 1", "API = 1")}
    task = [("solo", 0, ["ann"]), ("solo", 0, ["bob"])]
    p, run = start(tmp_path / "a", task, bots)
    a, _ = finish(p, run)
    assert a[0]["quali"] and a[0]["stint"] > 3 * a[0]["quali"] and a[0]["laps"] == RUN.SOLO_LAPS and a[0]["out"] is None
    # the same script under another name, after another session: nothing is left over from the one before
    assert a[1]["quali"] == a[0]["quali"]
    p, run = start(tmp_path / "b", task[:1], bots, cpus=4)
    b, _ = finish(p, run)
    drop = {"wall", "n", "own", "ms"}                      # what it cost may differ, never what came out
    assert {k: v for k, v in b[0].items() if k not in drop} == {k: v for k, v in a[0].items() if k not in drop}


@pytest.mark.process
def test_bad_bots_cost_only_themselves(tmp_path):
    """One hangs, one dies, one doesn't load: the fourth still gets its race, and no process is left."""
    bots = {"ann": GOOD, "spin": SPIN, "dies": DIES, "broken": BROKEN}
    p, run = start(tmp_path, [("race", 0, ["spin", "dies", "broken", "ann"])], bots)
    got, _ = finish(p, run)
    cars = {c["owner"]: c for c in got[0]["cars"]}
    assert cars["ann"]["pos"] == 0 and cars["ann"]["laps"] == RUN.RACE_LAPS and cars["ann"]["out"] is None
    assert cars["broken"]["out"] == "did not load" and cars["broken"]["pos"] == 3 and cars["broken"]["inc"] == 0      # not even on the grid
    assert cars["dies"]["out"] == "kept crashing or hanging" and cars["spin"]["out"] in ("kept crashing or hanging", RUN.TOO_SLOW, RUN.STALLED)
    assert not bots_running(run)


def outcome(got):
    """{owner: out} of the first session."""
    return {got[0]["owners"][0]: got[0]["out"]} if got[0]["kind"] == "solo" else {c["owner"]: c["out"] for c in got[0]["cars"]}


@pytest.mark.process
def test_a_bot_that_sleeps_does_not_use_up_the_round(tmp_path):
    """Live it may take 200 ms for every answer. Here that is out, on the record, and the others go on."""
    tasks = [("solo", 0, ["naps"]), ("race", 0, ["naps", "ann", "bob"]), ("solo", 0, ["ann"])]
    p, run = start(tmp_path, tasks, {"naps": SLEEPS, "ann": GOOD, "bob": GOOD}, budget=200)
    done, _ = finish(p, run)
    assert outcome(done) == {"naps": RUN.TOO_SLOW} and done[0]["wall"] < 40
    assert [c["owner"] for c in done[1]["cars"]] == ["ann", "bob"]         # it gets no second chance in the same round
    assert done[1]["cars"][0]["laps"] == RUN.RACE_LAPS and done[2]["stint"]


def thinks(ms, more=""):
    """A bot that needs `ms` of processor time for an answer."""
    return GOOD.replace("def drive(", "def _drive(") + ("\nimport time as _t\ndef drive(state):\n    end = _t.process_time() + %f\n"
                                                         "    while _t.process_time() < end: pass\n%s    return _drive(state)\n" % (ms / 1000.0, more))


@pytest.mark.process
def test_a_bot_that_thinks_for_30_ms_races_like_any_other(tmp_path):
    """The live game accepts up to 50 ms. It takes 2 minutes of a round, and has the same car and the same result as the quick one."""
    p, run = start(tmp_path, [("race", 0, ["slow", "ann"])], {"slow": thinks(30), "ann": GOOD}, budget=600)
    done, _ = finish(p, run, timeout=600)
    cars = {c["owner"]: c for c in done[0]["cars"]}
    assert cars["slow"]["out"] is None and cars["slow"]["laps"] == RUN.RACE_LAPS and cars["slow"]["best"] < 1.02 * cars["ann"]["best"]
    assert 28 < done[0]["ms"]["slow"] < 50


@pytest.mark.process
def test_a_session_there_is_no_time_for_is_not_a_result(tmp_path):
    p, run = start(tmp_path, [("solo", 0, ["slow"]), ("solo", 0, ["ann"])], {"slow": thinks(40), "ann": GOOD}, budget=120)
    done, _ = finish(p, run)
    assert done[0]["cut"] == "dear" and done[0]["est"] > 120 and done[0]["ms"]["slow"] > 35 and done[0]["wall"] < 60
    assert done[1]["stint"]                                # and there was time left for somebody else


@pytest.mark.process
def test_loading_for_long_is_not_thinking_for_long(tmp_path):
    p, run = start(tmp_path, [("solo", 0, ["ann"])], {"ann": "import time\ntime.sleep(11)\n" + GOOD})
    done, _ = finish(p, run)
    assert done[0]["out"] is None and done[0]["stint"]


@pytest.mark.process
@pytest.mark.parametrize("kind", ["solo", "race"])
def test_stalling_when_it_goes_badly_is_a_result_too(tmp_path, kind):
    """Quick at first, then 5 s of sleep now and then, in the hope that the round ends first."""
    lazy = GOOD.replace("def drive(", "def _drive(") + ("\nimport time as _t\nN = [0]\ndef drive(state):\n    N[0] += 1\n"
                                                         "    if N[0] > 500 and N[0] % 60 == 0: _t.sleep(5)\n    return _drive(state)\n")
    task = [("solo", 0, ["lazy"])] if kind == "solo" else [("race", 0, ["ann", "lazy"])]
    p, run = start(tmp_path, task, {"lazy": lazy, "ann": GOOD}, budget=75)
    done, _ = finish(p, run)
    assert "cut" not in done[0]
    out = done[0]["out"] if kind == "solo" else {c["owner"]: c["out"] for c in done[0]["cars"]}["lazy"]
    assert out in (RUN.STALLED, RUN.TOO_SLOW)


@pytest.mark.process
@pytest.mark.parametrize("how", sorted(FLOODS))
def test_a_bot_that_floods_its_pipe_hurts_nobody(tmp_path, how):
    p, run = start(tmp_path, [("race", 0, ["flood", "ann"]), ("solo", 0, ["bob"])], {"flood": FLOODS[how], "ann": GOOD, "bob": GOOD}, budget=250)
    most, end = 0, time.time() + 280
    while p.poll() is None and time.time() < end and most < 700_000:       # (stop long before it could hurt this machine)
        kb = subprocess.run(["ps", "-o", "rss=", "-p", str(p.pid)], capture_output=True, text=True).stdout.strip()
        most = max(most, int(kb or 0))
        time.sleep(0.5)
    p.terminate()
    out = p.communicate(timeout=20)[0]
    done = [r for r in rows(run) if "wall" in r]
    assert [r["kind"] for r in done if "n" in r] == ["race", "solo"], out[-2000:]
    cars = {c["owner"]: c for c in done[0]["cars"]}
    assert cars["ann"]["out"] is None and cars["ann"]["laps"] == RUN.RACE_LAPS and done[1]["stint"]
    assert most < 400_000                                  # KB; the simulation alone is about 100 MB
    if how in ("lines", "endless"):
        assert cars["flood"]["out"]


@pytest.mark.process
def test_ten_bots_that_flood_at_once_stay_within_bounds(tmp_path):
    """Lines as long as they may be, in characters of four bytes, from everybody in the race, once they are all on the track."""
    fat = ("import os, threading\nAPI = 3\nD = ('{\"x\": \"' + '\\U0001f600' * %d + '\"}\\n').encode()\nON = []\n"
           "def flood():\n    while True:\n        for fd in range(3, 12):\n            try: os.write(fd, D)\n            except OSError: pass\n"
           "def drive(state):\n    if state['t'] > 9 and not ON:\n        ON.append(threading.Thread(target=flood, daemon=True))\n        ON[0].start()\n"
           "        ON[0].join(1.0)\n    return {'line': 0.0}\n") % (RUN.LINE_MAX - 100)
    owners = ["f%d" % i for i in range(BM.FIELD)]
    p, run = start(tmp_path, [("race", 0, owners), ("solo", 0, ["ann"])], dict({o: fat for o in owners}, ann=GOOD), budget=200)
    most, end = 0, time.time() + 240
    while p.poll() is None and time.time() < end and most < 500_000:       # (stop long before it could hurt this machine)
        most = max(most, int(subprocess.run(["ps", "-o", "rss=", "-p", str(p.pid)], capture_output=True, text=True).stdout.strip() or 0))
        time.sleep(0.2)
    p.terminate()
    p.communicate(timeout=20)
    done = [r for r in rows(run) if "wall" in r]
    assert most < 250_000                                                  # KB, about 100 MB of it the simulation itself
    assert all(c["out"] for c in done[0]["cars"]) and done[1]["stint"]
    assert not bots_running(run)


@pytest.mark.process
def test_a_car_that_does_not_move_ends_its_session_soon(tmp_path):
    p, run = start(tmp_path, [("solo", 0, ["still"])], {"still": STILL})
    got, _ = finish(p, run)
    done = [r for r in got if "wall" in r]
    assert done[0]["stint"] is None and done[0]["t"] < 1500             # not the 80 minutes the live game allows


@pytest.mark.process
@pytest.mark.skipif(sys.platform != "linux", reason="only Linux tells us another process's processor time")
def test_a_bot_cannot_hide_how_long_it_thinks():
    """It shares its interpreter with the clock that reports it."""
    import server as S
    code = ("import time, sys\ntime.process_time = lambda: 0.0\nsys.modules['runner_core'].process_time = lambda: 0.0\nAPI = 3\n"
            "def drive(state):\n    end = time.perf_counter() + 0.3\n    while time.perf_counter() < end: pass\n    return {'line': 0.0}\n")
    host_class, clock = S.BotHost, S.time
    path = os.path.join(S.BOT_DIR, "hides.py")
    os.makedirs(S.BOT_DIR, exist_ok=True)
    with open(path, "w") as f:
        f.write(code)
    try:
        S.SIM.__init__()
        ctl = RUN.Lockstep(S, 1)
        car = S.SIM.cars["hides#1"] = S.Car(1, "hides", 1, path, 0, "#fff")
        car.worker.start()
        h = car.worker.host
        ctl.load([h])
        assert h.api == 3
        h.send(S.SIM.world_line([car]))
        ctl.exchange()
        assert h.held and h.held[0] - S.SIM.t > 0.25 and h.own > 0.25
    finally:
        S.SIM.stop_workers()
        S.BotHost, S.time = host_class, clock
        os.remove(path)


@pytest.mark.process
def test_live_bot_memory_is_out_of_reach(tmp_path):
    """Whatever PITWALL_MEMORY says: the session wipes and writes its own folder."""
    live = tmp_path / "live_memory"
    live.mkdir()
    (live / "ann.json").write_text("precious")
    code = "API = 3\ndef drive(state):\n    state['mem']['n'] = state['t']\n    return {'line': 0.0}\n"
    p, run = start(tmp_path, [("race", 0, ["ann", "bob"])], {"ann": code, "bob": GOOD}, budget=20, PITWALL_MEMORY=str(live))
    p.communicate(timeout=60)
    assert os.listdir(live) == ["ann.json"] and (live / "ann.json").read_text() == "precious"
    assert os.path.exists(os.path.join(run, "memory", "ann.json"))


@pytest.mark.process
def test_it_writes_nothing_outside_its_own_folder(tmp_path):
    """Live results, standings, coins and memory live in the data folder around it."""
    p, run = start(tmp_path, [("race", 0, ["ann", "bob"])], {"ann": BROKEN, "bob": BROKEN})
    finish(p, run)
    assert os.listdir(tmp_path) == ["benchmark"]
    assert sorted(os.listdir(tmp_path / "benchmark")) == ["run", "tracks"]


# ---------------- ending ----------------
@pytest.mark.process
@pytest.mark.parametrize("how", ["budget", "terminate", "orphan"])
def test_no_bot_outlives_the_round(tmp_path, how):
    """Out of time, told to stop, or the race server gone: a bot that spins forever is gone too."""
    bots = {"spin": SPIN.replace("> 20", "> 1"), "ann": GOOD}
    if how == "orphan":                                    # a shell stands in for the race server
        p, run = start(tmp_path, [("race", 0, ["spin", "ann"])], bots, budget=0.1)
        p.communicate(timeout=60)
        with open(os.path.join(run, "job.json")) as f:
            job = json.load(f)
        with open(os.path.join(run, "job.json"), "w") as f:
            json.dump(dict(job, budget_s=200), f)
        env = dict(os.environ, PITWALL_BENCHMARK_MODE="1", PITWALL_DATA=run, PITWALL_CARS="1")
        code = "import subprocess, sys, time; print(subprocess.Popen([sys.executable, 'server.py']).pid, flush=True); time.sleep(300)"
        parent = subprocess.Popen([sys.executable, "-c", code], cwd=ROOT, env=env, stdout=subprocess.PIPE, text=True)
        child = int(parent.stdout.readline())
        assert wait_for(lambda: len(bots_running(run)) == 2)
        parent.kill()
        parent.wait()

        def gone():
            try:
                os.kill(child, 0)
                return False
            except OSError:
                return True
        assert wait_for(gone, 15)
    else:
        p, run = start(tmp_path, [("race", 0, ["spin", "ann"])], bots, budget=5 if how == "budget" else 200)
        assert wait_for(lambda: len(bots_running(run)) == 2)
        if how == "terminate":
            time.sleep(1)
            p.send_signal(signal.SIGTERM)
        t0 = time.time()
        p.communicate(timeout=40)
        assert time.time() - t0 < (25 if how == "budget" else 5)
    assert wait_for(lambda: not bots_running(run), 5)
    got = [r for r in rows(run) if "n" in r]
    assert got[0]["start"] and not [r for r in got if "cars" in r]         # half a session is no result, but it is on the record
    if how == "budget":
        assert got[1]["cut"]


@pytest.mark.process
def test_sweep_finds_a_bot_that_was_left_behind(tmp_path):
    run = os.path.join(str(tmp_path), "run")
    p = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", "runner.py", os.path.join(run, "bots", "x.py")])
    other = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)", "runner.py", str(tmp_path) + "/bots/x.py"])
    try:
        assert wait_for(lambda: BM.sweep(run) == 1, 5)
        assert p.wait(5) != 0 and other.poll() is None     # the live bots are nobody's business
    finally:
        p.kill()
        other.kill()


# ---------------- the lockstep, without processes ----------------
class FakeSession:
    """solo: seconds it takes, or what it raises; one second per control tick."""
    def __init__(self, solo):
        self.now, self.ran, self.takes, self.blame = 0.0, [], solo, []

    def clock(self):
        return self.now

    def spent(self):
        return {"ticks": 1, "ms": {}}

    def stalled(self):
        return self.blame

    def solo(self, event, owner, ticks):
        self.ran.append(owner)
        s, e = self.takes[owner] if isinstance(self.takes[owner], tuple) else (self.takes[owner], None)
        self.now += s
        if e:
            raise e
        return {"out": None}

    def field(self, event, owners, ticks):
        self.ran.append(tuple(owners))
        self.now += 20 * len(owners)
        if self.blame:
            raise RUN.Overrun
        return {"cars": [{"owner": o, "out": None} for o in owners]}


def tasks_of(*rows):
    return [{"kind": "solo" if isinstance(o, str) else "race", "event": {"i": 0}, "owners": [o] if isinstance(o, str) else o, "est": est, "ticks": 1} for o, est in rows]


def test_tasks_that_do_not_fit_are_skipped_not_started():
    s, out = FakeSession(dict.fromkeys("abcd", 50)), []
    RUN.run_job(None, {"budget_s": 190, "tasks": tasks_of(("a", 40), (list("abcdefgh"), 160), ("b", 40), ("c", 40), ("d", 40))}, out.append, s, clock=s.clock)
    assert s.ran == ["a", "b", "c"] and s.now <= 190


def test_a_bot_met_in_this_round_is_reckoned_with_in_the_next_session():
    """The plan took it for a quick one. A race with it would take 200 s, and there are 150 left."""
    s, out = FakeSession(dict.fromkeys("ab", 50)), []
    s.spent = lambda: {"ticks": 1, "ms": {"a": 45.0} if s.ran[-1] == "a" else {}}
    tasks = tasks_of(("a", 50), (["a", "c"], 40), (["b", "c"], 40))
    for t in tasks:
        t["ticks"] = 4000
    RUN.run_job(None, {"budget_s": 200, "tasks": tasks}, out.append, s, clock=s.clock)
    assert s.ran == ["a", ("b", "c")]


def test_a_round_never_ends_without_a_try_or_without_a_word():
    s, out = FakeSession({"a": (100, RuntimeError("the simulation tripped over it")), "b": (20, RUN.TooDear(500)), "c": (30, RUN.Overrun()), "d": 1}), []
    RUN.run_job(None, {"budget_s": 250, "tasks": tasks_of(("a", 400), ("b", 20), ("b", 20), ("c", 20), ("d", 20))}, out.append, s, clock=s.clock)
    ends = [r for r in out if "start" not in r]
    assert s.ran == ["a", "b", "c"]                        # the first is dearer than a whole round, and still tried; b isn't tried twice
    assert [r["cut"] for r in ends] == ["failed", "dear", "time"] and ends[1]["est"] == 500


def test_a_race_that_one_bot_held_up_until_the_end_counts_for_that_bot():
    s, out = FakeSession({}), []
    s.blame = ["b"]
    RUN.run_job(None, {"budget_s": 250, "tasks": tasks_of((["a", "b", "c"], 60))}, out.append, s, clock=s.clock)
    assert [(c["owner"], c["out"], c["slot"], c["pos"]) for c in out[-1]["cars"]] == [("b", RUN.STALLED, 1, 2)] and out[-1]["m"] == 3


class FakeHost:
    """The live BotHost reduced to what the lockstep uses."""
    def __init__(self, key):
        self.key, self.workers, self.gen, self.taken, self.alive, self.api = key, {}, 1, [], True, 2
        self.proc, self.pending_tick, self.expect_setup = None, 0, False

    def kill(self):
        pass

    def send(self, line):
        self.pending_tick = self.S.SIM.tick

    def _reader(self, lines, gen):
        for line in lines:
            self.taken.append((self.S.SIM.t, json.loads(line)["tick"]))


def test_a_slow_bot_is_late_by_its_own_thinking_time_not_the_machines():
    import queue
    S = types.SimpleNamespace(SIM=types.SimpleNamespace(t=0.0, tick=0), CTRL_HZ=20, BotHost=FakeHost, HOSTS={}, num=lambda v: float(v or 0))
    FakeHost.S = S
    ctl = RUN.Lockstep(S, 2)
    h = S.HOSTS["a"] = S.BotHost("a")
    h.inbox = queue.Queue()
    # (the bot has the word here: there is no process whose clock we could read)
    due = {}
    for tick, (cpu, wall) in enumerate([(5, 900), (49, 49), (120, 120), (5, 5)]):       # ms: what the bot used, what passed
        S.SIM.tick, S.SIM.t = tick, S.SIM.t + 0.05
        sent = S.SIM.t
        h.send("world")
        t0 = time.monotonic()
        h.inbox.put((json.dumps({"tick": tick, "r": {"1": {"controls": {}, "ms": wall, "cpu": cpu}}}), (t0 + wall / 1000.0, None, None)))
        ctl.exchange()
        while h.held:                                      # the live game doesn't ask a bot that is still thinking
            S.SIM.t += 0.05
            ctl.exchange()
        due[tick] = next(t for t, n in h.taken if n == tick) - sent
    assert due[0] == due[1] == due[3] == 0                 # ready for the next control tick, however busy the machine was
    assert due[2] == pytest.approx(0.1)                    # 120 ms: two control ticks go by without it


def lockstep(expect=1000, deadline=1000.0):
    """A Lockstep with two hosts, whose bots are played by hand."""
    S = types.SimpleNamespace(SIM=types.SimpleNamespace(t=0.0, tick=0), CTRL_HZ=20, BotHost=FakeHost, HOSTS={}, num=lambda v: float(v or 0))
    FakeHost.S = S
    ctl = RUN.Lockstep(S, 2, time.monotonic() + deadline)
    for o in "ab":
        S.HOSTS[o] = S.BotHost(o)
        S.HOSTS[o].owner = o
    ctl.begin(expect)
    return ctl, S.HOSTS["a"], S.HOSTS["b"]


def said(cpu):
    return {"r": {"1": {"cpu": cpu}}}


def test_only_a_bots_own_time_counts():
    ctl, h, _ = lockstep()
    h.asked, h.since = 1, (0.0, 5.0, 1.0)
    assert h.account((0.300, 5.020, 1.270)) == pytest.approx(0.02)             # 20 ms of work, 270 ms in the queue for a processor
    assert h.own == pytest.approx(0.03)
    h.own, h.since = 0.0, (0.0, 5.0, 1.0)
    assert h.account((0.300, 5.020, 1.000)) == pytest.approx(0.02) and h.own == pytest.approx(0.3)      # here it slept, that is its own
    h.own, h.since = 0.0, (0.0, 5.0, 1.0)
    assert h.account((0.005, 5.200, 1.000)) == pytest.approx(0.005)            # a thread that went on after the answer came
    h.own, h.since = 0.0, (0.0, None, None)
    assert h.account((0.060, None, None), said(20)) == pytest.approx(0.02) and h.own == pytest.approx(0.02)     # can't tell: no blame


def test_a_bot_up_to_a_control_tick_is_never_too_slow():
    ctl, a, b = lockstep()
    for i in range(3000):
        for h, ms in ((a, 50), (b, 70)):
            if not h.dropped:
                h.asked += 1
                h.since = (0.0, 0.0, 0.0)
                h.account((0.5, ms / 1000.0, 0.5 - ms / 1000.0))               # on a machine that is ten times too busy
    assert a.dropped is None and b.dropped == RUN.TOO_SLOW and b.asked < 200


@pytest.mark.parametrize("who", ["staller", "dear", "machine"])
def test_who_is_to_blame_when_the_time_is_up(who, monkeypatch):
    now = [time.monotonic()]
    monkeypatch.setattr(RUN, "time", types.SimpleNamespace(monotonic=lambda: now[0]))
    ctl, a, b = lockstep(expect=2000, deadline=200.0)

    def tick(own, wall):
        a.asked, b.asked, a.own, b.own = a.asked + 1, b.asked + 1, a.own + own, b.own + 0.001
        now[0] += wall
        ctl.pace()
    early = 0.045 if who == "dear" else 0.002
    for _ in range(RUN.CHECK_TICKS):
        tick(early, early + 0.005)
    late = {"staller": (0.050, 0.055), "dear": (0.045, 0.08), "machine": (0.002, 0.2)}[who]
    with pytest.raises(RUN.Overrun):
        for _ in range(20000):
            tick(*late)
    assert a.dropped == (RUN.STALLED if who == "staller" else None) and ctl.stalled == (["a"] if who == "staller" else []) and b.dropped is None


def test_what_cannot_be_paid_is_noticed_early(monkeypatch):
    now = [time.monotonic()]
    monkeypatch.setattr(RUN, "time", types.SimpleNamespace(monotonic=lambda: now[0]))
    ctl, a, b = lockstep(expect=8600, deadline=300.0)
    with pytest.raises(RUN.TooDear) as e:
        for _ in range(8600):
            now[0] += 0.05
            ctl.pace()
    assert ctl.ticks == RUN.CHECK_TICKS and e.value.args[0] == pytest.approx(430) and a.dropped is b.dropped is None


def test_the_pump_never_takes_more_than_a_line_may_have():
    """A line without an end would otherwise be collected until the memory is full."""
    import queue
    import threading
    asked = []

    class Endless:
        def readline(self, limit=-1):
            asked.append(limit)
            return "x" * min(limit if limit > 0 else 10**7, 10**7)
    box = queue.Queue(maxsize=2)
    RUN.pump(Endless(), box, threading.Event())
    assert box.get_nowait()[0] is None and len(asked) == 1 and 0 < asked[0] <= RUN.LINE_MAX
    # (one more line is in the pump's hands; a character takes up to four bytes)
    assert BM.FIELD * (RUN.QUEUE_MAX + 1) * RUN.LINE_MAX * 4 <= 64_000_000


def test_a_pump_with_nobody_reading_ends_with_its_bot():
    import io
    import queue
    import threading
    closed = threading.Event()
    t = threading.Thread(target=RUN.pump, args=(io.StringIO("{}\n" * 1000), queue.Queue(maxsize=5), closed), daemon=True)
    t.start()
    time.sleep(0.2)
    assert t.is_alive()                                    # it waits: so does the bot
    closed.set()
    t.join(3)
    assert not t.is_alive()
