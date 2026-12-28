"""Mid-session deploys: a new script swaps into the running cars without stopping them, and a script that
doesn't load (or crashes on the live race) is turned away while the old one keeps driving."""
import os
import threading
import time

import pytest

from tests.process.test_bothost import drive_ticks

OLD = "def drive(s):\n    return {'throttle': 0.31, 'steer': 0.0}\n"
NEW = "print('hello from v2 of the bot')\n\ndef drive(s):\n    return {'throttle': 0.77, 'steer': 0.0}\n"


@pytest.fixture
def team(tmp_path, monkeypatch):
    import server as S
    monkeypatch.setattr(S, "BOT_DIR", str(tmp_path / "bots"))
    monkeypatch.setattr(S, "SCRIPT_ARCHIVE", str(tmp_path / "scripts"))
    monkeypatch.setattr(S, "QUEUE_DIR", str(tmp_path / "queued"))
    monkeypatch.setattr(S, "MEM_DIR", str(tmp_path / "memory"))
    os.makedirs(S.BOT_DIR)
    fp = S.bot_path("swapper")
    with open(fp, "w") as f:
        f.write(OLD)
    S.SIM.__init__()
    S.SIM.cars = {}
    cars = []
    for num in (1, 2):
        car = S.Car(num, "swapper", num, fp, 0, "#fff")
        S.SIM.cars[car.name] = car
        car.worker.start()
        cars.append(car)
    for _ in range(80):
        drive_ticks(S, 0.1)
        if all(c.worker.latest for c in cars):
            break
    assert all(c.worker.latest and c.worker.latest.get("throttle") == 0.31 for c in cars), "old bot never drove"
    yield S, cars
    for c in cars:
        c.worker.stop()


def throttles(cars):
    return [(c.worker.latest or {}).get("throttle") for c in cars]


@pytest.mark.process
def test_new_script_swaps_in_without_stopping_the_cars(team):
    S, cars = team
    h = cars[0].worker.host
    old_proc = h.proc
    drive_ticks(S, 0.3)
    before = [(c, c.dist) for c in cars]
    assert S.hot_swap("swapper", NEW) is True
    assert h.proc is not old_proc and old_proc.poll() is not None            # the old process is gone
    assert all(S.SIM.cars[c.name] is c for c in cars)                       # same cars, same state objects
    assert all(c.dist >= d for c, d in before)                           # nobody was put back in the box
    assert open(S.bot_path("swapper")).read() == NEW
    assert any("[deploy] new script live" in l for l in cars[0].worker.log)
    assert any("hello from v2" in l for l in cars[0].worker.log)            # what it printed while loading
    for _ in range(40):
        drive_ticks(S, 0.1)
        if throttles(cars) == [0.77, 0.77]:
            break
    assert throttles(cars) == [0.77, 0.77]
    assert h.alive and all(c.worker.error is None for c in cars)


@pytest.mark.process
@pytest.mark.parametrize("bad, why", [
    ("raise ValueError('boom at import')\n\ndef drive(s):\n    return {}\n", "failed to load"),
    ("x = 1\n", "failed to load"),                                             # no drive()
    ("def drive(s):\n    return s['no_such_key']\n", "crashed on the live race"),
    ("import os\nos._exit(3)\n", "exited while loading"),
])
def test_a_broken_script_is_rejected_and_the_old_one_keeps_driving(team, bad, why):
    S, cars = team
    h = cars[0].worker.host
    gen, proc = h.gen, h.proc
    with pytest.raises(S.SwapRejected) as e:
        S.hot_swap("swapper", bad)
    assert why in str(e.value), str(e.value)
    assert h.gen == gen and h.proc is proc and h.alive                     # untouched
    assert open(S.bot_path("swapper")).read() == OLD
    for c in cars:
        c.worker.latest = None
    drive_ticks(S, 0.5)
    assert throttles(cars) == [0.31, 0.31] and all(c.worker.error is None for c in cars)


@pytest.mark.process
@pytest.mark.parametrize("body, cars_around", (("pass", 0), ("pass", 20), ("sys.__stdout__.write('5\\n')", 0)))
def test_a_script_that_hangs_while_loading_times_out(team, monkeypatch, body, cars_around):
    S, cars = team
    h = cars[0].worker.host
    gen = h.gen
    for n in range(10, 10 + cars_around):                                  # with these the live world is more than a pipe holds
        other = S.Car(n, "team" * 500 + str(n), 1, S.bot_path("swapper"), 0, "#fff")
        S.SIM.cars[other.name] = other
    answer = []

    def deploy():
        try:
            answer.append(S.hot_swap("swapper", "import sys\nwhile True:\n    %s\n" % body))
        except S.SwapRejected as e:
            answer.append(str(e))
    with monkeypatch.context() as m:
        m.setattr(S, "SWAP_TRIAL_S", 3.0)
        t = threading.Thread(target=deploy, daemon=True)
        t.start()
        t.join(10.0)
    assert answer and "took over" in answer[0], "no answer yet"
    assert h.gen == gen and h.alive and open(S.bot_path("swapper")).read() == OLD
    S.SIM.cars = {c.name: c for c in cars}
    for c in cars:
        c.worker.latest = None
    drive_ticks(S, 0.5)
    assert throttles(cars) == [0.31, 0.31]                                 # the old one keeps driving
    assert S.hot_swap("swapper", NEW) is True                              # and the next deploy is not kept waiting


@pytest.mark.process
def test_no_running_bot_means_no_swap(team):
    S, _ = team
    assert S.hot_swap("nobody_here", NEW) is False                          # the caller queues it instead


@pytest.mark.process
def test_swap_v1_to_v3_has_trial_sensors(team):
    S, cars = team
    assert S.hot_swap("swapper", """API = 3
def drive(state):
    assert state['api'] == 3 and state['me']['wheels']['fl']['temp'] > 0
    return {'line': 0, 'ers': 0}
""")
    assert all(c.api == 3 for c in cars)
