"""A bot can only drive after declaring its API and returning fresh commands."""
import json
import time

import pytest

import server as S
from runner_core import BotSpaces
from tests.sim.race_tools import bot


@pytest.fixture
def team(monkeypatch, tmp_path):
    sim = S.Sim()
    monkeypatch.setattr(S, "SIM", sim)
    monkeypatch.setattr(S, "HOSTS", {})
    monkeypatch.setattr(S, "BOT_DIR", str(tmp_path))
    monkeypatch.setattr(S, "MEM_DIR", str(tmp_path))
    monkeypatch.setattr(S, "LIVE", {})
    owner = "probe"
    path = S.bot_path(owner)
    host = S.HOSTS[owner, path] = S.BotHost((owner, path))
    for cid in [1, 2]:
        c = S.Car(cid, owner, cid, bot("v3_template"), 0, "#fff")
        sim.cars[c.name] = c
        c.worker.host = host
        host.workers[c.id] = c.worker
    return host, sim.team(owner)


@pytest.mark.parametrize("api", [3, 4])
def test_handshake_and_first_world(team, api):
    host, cars = team
    host.alive, host.memory = True, {}
    sim = S.SIM
    sim.adaptive = True
    assert not host.ready()

    def messages():
        yield json.dumps({"type": "ready", "api": api})
        assert host.ready() and host.api == api
        host.expect_setup = True
        yield json.dumps({"type": "setup", "cars": {"1": S.SETUP.NEUTRAL}})
        assert cars[0].name in host.setups
        yield json.dumps({"type": "mem", "mem": {"1": {"lap": 3}}, "team": {}})
        assert host.memory["mem"][cars[0].name] == {"lap": 3}
        sim.update_conditions(cars)
        world = json.loads(sim.world_line(cars))
        assert world["x3"]["map"] and world["x2"]["cars"]["1"]["wheels"]
        host.pending_tick = 17
        yield json.dumps({"tick": 16, "r": {}})
        assert host.pending_tick == 17
        yield json.dumps({"tick": 17, "r": {"1": {"controls": {"throttle": .2}}}})
        assert cars[0].worker.latest == {"throttle": .2}
        assert cars[1].worker.error
        host.pending_tick = 18
        yield json.dumps({"tick": 18, "r": {"1": {}, "2": {"controls": {}}}})
        assert cars[0].worker.error and cars[0].worker.latest is None
        assert not cars[1].worker.error

    host._reader(messages(), host.gen)


@pytest.mark.parametrize("failure", ["error", "delay"])
def test_stale_controls_fail_safe_then_recover(team, failure):
    host, (c, _) = team
    host.api = 3
    c.status = "track"
    c.x, c.y, c.h = S.track.point_at(100)
    c.idx = S.track.idx_at(100)
    c.update_track_info()
    cmd = {"throttle": 1, "drs": True, "ers": 1, "pit": True, "release": True, "manual_pit": True}
    S.SIM.apply_controls(c, cmd)
    c.gear_cmd = 3
    c.worker.result({"controls": cmd})
    if failure == "error":
        c.worker.result({"error": "bad decision"})
    else:
        c.worker.decision_at = time.monotonic() - S.CONTROL_TIMEOUT - .01
    S.SIM.step(1 / S.CTRL_HZ)
    assert c.throttle == c.drs_cmd == c.ers_cmd == 0 and c.brake == .4
    assert not (c.release or c.pit_req or c.manual_pit) and c.gear_cmd is None
    c.worker.result({"controls": {"throttle": .7}})
    S.SIM.step(1 / S.CTRL_HZ)
    assert c.throttle == .7 and c.brake == 0


def test_garaged_team_does_not_restart_on_swap(team):
    host, _ = team
    S.SIM.cars.clear()
    assert not S.hot_swap(host.owner, "def drive(s): return {}")
    assert not host.alive


@pytest.mark.parametrize("api", [3, 4])
def test_static_and_tick_data_are_isolated_but_team_memory_is_shared(team, api):
    host, cars = team
    host.api = api
    if api == 4:
        S.SIM.adaptive = S.SIM.parts_damage = S.SIM.vdyn = True
    init = host.init_msg()
    bots = BotSpaces("API = %d\ndef drive(s): return {}" % api, "test", init["cars"],
                     init["track"], init["params"], init["tyres"])
    S.SIM.update_conditions(cars)
    world = json.loads(S.SIM.world_line(cars))
    one = bots.state_for(world, 1)
    one["track"]["pit"]["boxes"][0]["x"] = None
    one["params"]["surface"].clear()
    one["tyres"]["hard"].clear()
    one["session"].clear()
    one["weather"]["wind"].clear()
    one["pit_lane"].clear()
    one["rules"].clear()
    one["me"]["hitbox"]["corners"].clear()
    v4 = ("fuel", "powertrain", "wheels", "aero", "damage_parts", "punctures") if api == 4 else ()
    for key in v4:
        assert one["me"][key]
        for value in one["me"][key].values():
            if isinstance(value, dict):
                value.clear()
        one["me"][key].clear()
    if api == 4:
        one["vehicle_rules"].clear()
        one["damage_rules"]["repair_s"].clear()
    one["team"]["shared"] = True
    one["mem"]["private"] = True
    for cid in (2, 1):
        fresh = bots.state_for(world, cid)
        assert fresh["track"]["pit"]["boxes"][0]["x"] is not None
        assert fresh["params"]["surface"] and fresh["tyres"]["hard"]
        assert fresh["session"] and fresh["weather"]["wind"] and fresh["pit_lane"] and fresh["rules"]
        assert all(c["hitbox"]["corners"] for c in [fresh["me"], *fresh["cars"]])
        for key in v4:
            assert fresh["me"][key] and all(v != {} for v in fresh["me"][key].values())
        if api == 4:
            assert fresh["vehicle_rules"] and fresh["damage_rules"]["repair_s"]
        assert fresh["team"]["shared"] and ("private" in fresh["mem"]) == (cid == 1)
