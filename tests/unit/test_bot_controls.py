"""Numbers of any size and wrong values in a bot's controls (server.py apply_controls, botapi/controls.py)."""
import json
import os

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

import server as S
from botapi.controls import parse_v2

LARGE = 10 ** 400          # JSON carries it, a float does not


class Host:
    """A bot process that has already answered."""
    alive = True

    def __init__(self, api):
        self.api = api

    def ready(self):
        return False

    def check_hang(self):
        pass


def two_cars(api):
    """(sim, the car under test, another team's car), both on the track with a worker of the real class."""
    sim = S.SIM
    sim.__init__()
    sim.cars = {}
    out = []
    for i, owner in enumerate(("odd", "fine")):
        car = S.Car(i + 1, owner, 1, os.path.join(S.ROOT, "examples", "template.py"), i, "#fff")
        car.status, car.ghost = "track", True
        car.worker.host = Host(api)
        sim.cars[car.name] = car
        out.append(car)
    return (sim, *out)


def drive(sim, odd, fine, controls):
    odd.worker.result({"controls": json.loads(json.dumps(controls))})
    fine.worker.result({"controls": {"throttle": 1.0}})
    for _ in range(S.PHYS_HZ // 5):
        sim.step(1.0 / S.PHYS_HZ)
    json.dumps(sim.snapshot(), allow_nan=False)
    assert fine.vx or fine.vy


def test_a_number_too_large_for_a_float_counts_as_the_limit():
    v, warns = parse_v2({"throttle": LARGE, "steer": -LARGE, "brake": -LARGE, "drs": LARGE, "ers": LARGE})
    assert v == {"throttle": 1.0, "steer": -1.0, "brake": 0.0, "drs": 100.0, "ers": 1.0} and not warns


@pytest.mark.parametrize("api", (1, 2, 3))
@pytest.mark.parametrize("key", ("throttle", "brake", "steer", "drs", "ers", "brake_bias"))
def test_a_car_drives_on_with_numbers_of_any_size(api, key):
    for value in (LARGE, -LARGE):
        cars = two_cars(api)
        drive(*cars, {key: value})
        assert cars[1].worker.error is None


def test_controls_the_server_cannot_use_are_an_error_of_that_car(monkeypatch):
    sim, odd, fine = two_cars(2)
    real = S.Sim.apply_controls_v2

    def apply(self, car, c):
        if car is odd:
            raise RecursionError
        return real(self, car, c)
    monkeypatch.setattr(S.Sim, "apply_controls_v2", apply)
    drive(sim, odd, fine, {"throttle": 1.0})
    assert "can't use these controls (RecursionError)" in odd.worker.error and odd.brake == 0.4
    assert fine.worker.error is None and fine.throttle == 1.0


def test_wrong_controls_are_explained_once_each_and_a_hundred_at_most():
    sim, odd, _ = two_cars(2)
    for i in range(400):
        sim.apply_controls(odd, {"pit": i, "tyre": "x" * 5000 + str(i)})
    assert odd.worker.log[-1].startswith("[controls] ") and len(odd.worker.log) == 12
    assert len(odd.ctrl_warned) == 100 and max(map(len, odd.ctrl_warned)) <= 300


def test_the_explanations_start_anew_with_a_new_process(monkeypatch, tmp_path):
    sim, odd, _ = two_cars(2)
    h = S.BotHost(("odd", odd.path))
    h.workers, h.memory = {odd.id: odd.worker}, {"mem": {}, "team": {}}
    odd.worker.host = h
    h.api = 2
    sim.apply_controls(odd, {"pit": 5})
    said = odd.worker.log[-1]

    def no_process(path):
        raise OSError("not in this test")
    monkeypatch.setattr(S, "popen_bot", no_process)
    h.spawn()                                    # clears the log
    h.api = 2
    sim.apply_controls(odd, {"pit": 5})
    assert odd.worker.log == [said]
