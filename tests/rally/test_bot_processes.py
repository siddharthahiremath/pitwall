"""The rally's bot processes: the rally never waits for one of their pipes, and what they print is read in bounded pieces."""
import io
import os
import subprocess
import sys
import threading
import time
import tracemalloc

import pytest

import rally.bots as B
from rally.sim import RallySim

TEMPLATE = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "examples", "rally_template.py")
READY = """
import json, sys, time
sys.stdin.readline()
print(json.dumps({"type": "ready", "api": 2, "log": "loaded"}), flush=True)
"""


@pytest.fixture
def rally():
    """rally(process) -> (sim, drivers, the host of team "slow", whose bot process is a stand-in that runs this Python code)"""
    all_drivers = []

    def start(process):
        sim = RallySim(None, demo=True, seed=5, field=0, save=False)
        sim.rules.update(stages_per_event=1, laps=1, countdown_s=0.2, service_s=0.1, tyre_zone_s=0.1)
        drv = sim.drivers = B.Drivers(popen=lambda path, role=None: subprocess.Popen(
            [sys.executable, "-u", "-c", process], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, bufsize=1, encoding="utf-8"))
        all_drivers.append(drv)
        for owner, house in (("slow", False), ("other", True)):
            sim.add_team(owner)
            drv.set_team(sim, owner, TEMPLATE, house=house)
        assert in_time(sim.new_event), "the start of the event waits for a bot process"
        return sim, drv, drv.hosts["slow"]
    yield start
    for drv in all_drivers:
        for h in list(drv.hosts.values()):
            if getattr(h, "proc", None):
                h.proc.kill()                    # (first: a tick that still waits for the process ends with it)
        drv.drop("slow")


def in_time(work, seconds=30.0):
    """Runs work() in a thread of its own -> False when it has not come back by then."""
    t = threading.Thread(target=work, daemon=True)
    t.start()
    t.join(seconds)
    return not t.is_alive()


def ticks(sim, seconds):
    def go():
        end = time.time() + seconds
        while time.time() < end:
            sim.tick()
            time.sleep(0.01)
    return go


@pytest.mark.process
def test_the_rally_does_not_wait_for_a_process_that_reads_nothing(rally, monkeypatch):
    monkeypatch.setattr(B, "LOAD_S", 1.0, raising=False)
    sim, drv, h = rally("import time; time.sleep(60)")          # not even its init line, which is more than a pipe holds
    gen = h.gen
    assert in_time(ticks(sim, 4.0)), "a tick still waits for the bot process"
    t = drv.teams["slow"]
    assert any("loading the script took > 1 s, restarting" in ln for ln in t.logs) and h.gen > gen
    other = drv.teams["other"]
    assert other.latest[other.cars[0]], "the other team got no ticks"


@pytest.mark.process
def test_a_process_that_stops_reading_is_restarted(rally):
    sim, drv, h = rally(READY + "time.sleep(60)")
    logs, end = drv.teams["slow"].logs, time.time() + 20
    while "loaded" not in logs and time.time() < end:
        time.sleep(0.01)
    line = "x" * 300000 + "\n"
    assert in_time(lambda: h.push(line), 2.0), "it waits for the bot process"
    h._message({"r": {}})                                       # an answer to a tick it has not read: still one at a time
    for _ in range(50):
        h.push(line)
    assert h.out.qsize() <= 1 and h.alive()
    time.sleep(3.1)
    h.push(line)
    assert not h.alive() and any("drive() took > 3 s, restarting" in ln for ln in logs)


@pytest.mark.process
def test_a_script_that_takes_longer_than_a_tick_to_load_is_waited_for(rally):
    sim, drv, h = rally("import time; time.sleep(4)" + READY + """
for line in sys.stdin:
    print(json.dumps({"r": {str(c["id"]): {"controls": {"throttle": 0.5}} for c in json.loads(line)["cars"]}}), flush=True)
""")
    gen, t = h.gen, drv.teams["slow"]
    assert in_time(ticks(sim, 6.0))
    assert h.gen == gen and h.alive() and t.latest[t.cars[0]] == {"throttle": 0.5}


@pytest.mark.process
@pytest.mark.parametrize("stream", ("stderr", "stdout"))
def test_a_line_without_an_end_takes_little_memory(rally, stream):
    sim, drv, h = rally(READY + "while True:\n    sys.%s.write('x' * 65536)\n" % stream)
    tracemalloc.start()
    try:
        assert in_time(ticks(sim, 3.0))
        assert tracemalloc.get_traced_memory()[1] < 40e6
    finally:
        tracemalloc.stop()


def test_what_comes_after_a_line_that_is_too_long_is_noted():
    team = B.Team("slow", "bot.py")
    h = B.Proc(team, None)
    h._stderr(io.StringIO("first\n" + "x" * (B.MAX_LINE + 5) + "\nlast\n"), h.gen)
    assert list(team.logs) == ["[stderr] first", "[stderr] last"]
