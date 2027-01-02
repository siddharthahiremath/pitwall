"""test_drive.py, the local solo-lap tool: it must drive the car the live servers race."""
import json
import sys

import pytest

import server as S
import test_drive as T
from tests.sim.race_tools import bot, grid


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    for name in ("ADAPTIVE", "DAMAGE", "VDYN", "BARRIERS"):
        monkeypatch.delenv("PITWALL_" + name, raising=False)
    S.set_world(None)
    yield
    S.SIM.__init__()
    S.SIM.cars = {}


def drive(monkeypatch, out, script="v4_template"):
    monkeypatch.setattr(sys, "argv", ["test_drive.py", bot(script), "--laps", "1", "--out", str(out)])
    T.main()
    return json.loads((out / "classic-best.json").read_text())


def test_drives_the_live_car_and_drops_a_best_from_the_old_one(monkeypatch, tmp_path, capsys):
    best = tmp_path / "classic-best.json"
    best.write_text(json.dumps({"time": 40.0, "trace": [[0, 0, 0, 0, 0, 0]], "name": "old.py"}))   # saved before v4
    saved = drive(monkeypatch, tmp_path)
    assert saved["car"] == "v4" and saved["name"] == "v4_template.py" and 60 < saved["time"] < 100
    assert "different car" in capsys.readouterr().out
    assert S.SIM.vdyn and S.SIM.parts_damage and S.SIM.tyre_barriers
    car, = S.SIM.cars.values()
    assert 0 < car.fuel < car.fuel0          # it was fuelled and burned some
    assert (tmp_path / "comparison.html").exists()


def test_the_switches_reach_the_test_drive(monkeypatch):
    monkeypatch.setenv("PITWALL_VDYN", "0")
    S.live_physics(S.SIM)
    assert T.car_name(S.SIM) == "v3" and not S.SIM.vdyn and S.SIM.parts_damage
    monkeypatch.setenv("PITWALL_ADAPTIVE", "0")
    monkeypatch.delenv("PITWALL_VDYN")
    S.live_physics(S.SIM)
    assert T.car_name(S.SIM) == "legacy" and not S.SIM.vdyn     # the v4 car needs the new physics


@pytest.mark.parametrize("rules, refuels", [("practice", True), ("race", False)])
def test_a_stop_refuels_in_practice_but_not_in_a_race(rules, refuels):
    car, = grid(S, [("v4_template", "a")], rules=rules)
    S.live_physics(S.SIM)
    car.put_in_box(first=True)
    car.fuel = 5.0
    car.put_in_box()
    assert (car.fuel > 10.0) is refuels, car.fuel
