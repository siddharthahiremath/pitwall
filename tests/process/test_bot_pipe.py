"""The pipes to and from a bot process: ticks are written without keeping the race loop waiting, replies are read in bounded pieces."""
import os
import subprocess
import sys
import threading
import time
import tracemalloc

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

import runner_core
import server as S

STAND_IN = """
import json, sys, time
json.loads(sys.stdin.readline())
def out(m):
    sys.stdout.write(json.dumps(m) + "\\n")
    sys.stdout.flush()
out({"type": "ready", "api": 1})
"""


@pytest.fixture
def one_car(tmp_path, monkeypatch):
    """start(script) -> a car whose bot runs `script`; start(process=...) -> one whose bot process is a stand-in that runs this."""
    cars = []

    def start(script="def drive(state):\n    return {}\n", process=None):
        path = tmp_path / "bot.py"
        path.write_text(script)
        if process is not None:
            monkeypatch.setattr(S, "popen_bot", lambda path: subprocess.Popen(
                [sys.executable, "-u", "-c", STAND_IN + process], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, bufsize=1))
        S.SIM.__init__()
        S.EVENTS.clear()
        car = S.Car(1, "proc", 1, str(path), 0, "#fff")
        S.SIM.cars = {car.name: car}
        car.worker.start()
        cars.append(car)
        return car
    yield start
    for car in cars:
        if car.worker.host.proc:
            car.worker.host.proc.kill()      # (first: a step that still waits for the process ends with it)
        car.worker.stop()


def race(seconds):
    """Runs the real loop for `seconds` of wall time in a thread of its own -> False when a step has not come back by then."""
    def go():
        end = time.time() + seconds
        while time.time() < end:
            S.SIM.step(1.0 / S.PHYS_HZ)
            time.sleep(0.002)
    t = threading.Thread(target=go, daemon=True)
    t.start()
    t.join(seconds + 4.0)
    return not t.is_alive()


@pytest.mark.process
def test_the_race_loop_does_not_wait_for_a_process_that_is_slow_to_read(one_car):
    car = one_car(process="time.sleep(60)")
    for n in range(2, 22):                       # long names: one tick is more than a pipe holds
        other = S.Car(n, "team" * 500 + str(n), 1, car.path, n - 1, "#fff")
        S.SIM.cars[other.name] = other
    assert len(S.SIM.world_line(list(S.SIM.cars.values()))) > 70000
    assert race(6.0), "a step still waits for the bot process"
    assert any("bot timed out, restarting" in e["text"] for e in S.EVENTS)


@pytest.mark.process
@pytest.mark.parametrize("body", ("return {'tyre': 'x' * 600000}", "raise ValueError('x' * 600000)"))
def test_a_bot_that_returns_too_much_is_told_so_and_not_restarted(one_car, body):
    car = one_car("def drive(state):\n    %s\n" % body)
    h = car.worker.host
    race(2.0)
    gen = h.gen
    race(3.0)
    assert h.gen == gen and h.alive
    assert ("too much" if "return" in body else "xxx") in car.worker.error and len(car.worker.error) < 5000


@pytest.mark.process
def test_a_bot_that_prints_a_lot_while_it_loads_drives(one_car):
    car = one_car("print('x' * 700000)\ndef drive(state):\n    return {'throttle': 0.25}\n")
    race(3.0)
    assert car.worker.latest == {"throttle": 0.25} and car.worker.error is None


@pytest.mark.process
def test_a_line_of_any_length_takes_little_memory(one_car):
    one_car(process="""
for n in range(30):
    sys.stdout.write("x" * 1000000)
time.sleep(60)
""")
    tracemalloc.start()
    try:
        race(4.0)
        assert tracemalloc.get_traced_memory()[1] < 15e6
    finally:
        tracemalloc.stop()


class Pipe:
    """A process output that goes on for ever; counts what is taken from it."""
    def __init__(self, text):
        self.text, self.at, self.taken = text, 0, 0

    def readline(self, size=-1):
        assert 0 < size <= S.LINE_MAX, "a line of any length would be held in memory"
        end = self.text.find("\n", self.at)
        end = len(self.text) if end < 0 else end + 1
        part = self.text[self.at:min(end, self.at + size)]
        self.at = (self.at + len(part)) % len(self.text)
        self.taken += 1
        return part


def test_a_line_that_is_too_long_is_left_out():
    class Once(Pipe):
        def readline(self, size=-1):
            return super().readline(size) if not self.taken or self.at else ""
    assert list(S._lines(Once("a\n" + "x" * 1400000 + "\nb\n" + "y" * 5))) == ["a\n", "b\n", "yyyyy"]


def test_one_process_is_read_at_a_bounded_rate():
    pipe, h = Pipe('{"r": {}}\n'), S.BotHost(("many", "x"))
    h.gen = 1
    threading.Thread(target=h._reader, args=(S._lines(pipe), 1), daemon=True).start()
    time.sleep(1.5)
    h.gen = 2
    assert 100 < pipe.taken < 6000


def test_results_that_fit_go_through_as_they_are():
    fine = {"1": {"controls": {"throttle": 1.0}}, "2": {"error": "x"}}
    assert runner_core.bounded(fine, "drive()") is fine
    long = {"1": {"soft": "x" * 600000}, "2": {"error": 5}, "3": {"error": "y" * 600000}}
    got = runner_core.bounded(long, "setup()")
    assert got["1"] == {"error": "setup() returned too much (at most 512 KB)"} and got["2"] == {"error": "5"} and len(got["3"]["error"]) == 2000
