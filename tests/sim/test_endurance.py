"""The endurance special: when it runs, how long it is, what it pays, refuelling, and driver changes at pit stops."""
import datetime as dt
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Barrier

import pytest

import server as S
from race import endurance as END, schedule as SC, standings as ST
from race.director import Director
from race.weather import Weather

DAY = dt.date(2026, 12, 30)


def test_simultaneous_stats_saves_publish_complete_files(tmp_path, monkeypatch):
    path = str(tmp_path / "stats.json")
    writers = Barrier(2)
    replace = os.replace

    def publish(src, dest):
        if dest == path:
            writers.wait(timeout=10)  # both files are written before either writer can rename
        replace(src, dest)

    monkeypatch.setattr(os, "replace", publish)
    snapshots = [{"laps": 17}, {"laps": 18}]
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(lambda stats: S.save_json(path, stats), snapshots))
    assert json.loads(Path(path).read_text()) in snapshots
    assert not list(tmp_path.glob("*.tmp"))


def entries(laps):
    return [{"car": "t%d#1" % i, "owner": "t%d" % i, "laps": n, "time": 100.0 + i, "penalty": 0.0} for i, n in enumerate(laps)]


def slot(start=None, seconds=8 * 3600.0):
    start = time.time() if start is None else start
    return END.slot_for("2026-12-30-2200", DAY, start, start + seconds)


# ---------------- points, weather (when it runs: test_endurance_day.py) ----------------
def test_points_count_twenty_times_and_70_percent_is_a_finish(tmp_path):
    d = Director(S, str(tmp_path))
    rows = d.score(END.event_slot(), entries([100, 90, 75, 60]), fastest="t1#1")
    assert [r["points"] for r in rows] == [500, 380, 300, 0]
    assert [r["classified"] for r in rows] == [True, True, True, False]
    normal = d.score(SC.day(DAY)[0], entries([100, 90, 75, 60]), fastest="t1#1")
    assert [r["points"] for r in normal] == [25, 19, 0, 0]
    table = ST.drivers([{"race_id": "a", "rows": rows}, {"race_id": "b", "rows": normal}])
    assert table[0]["points"] == 525


def test_weather_covers_the_whole_race_and_normal_weather_is_unchanged():
    late = [c for seed in range(40) for c in Weather(seed, length_s=8 * 3600.0, chance=0.6).cells if c[0] > 4 * 3600]
    assert len(late) > 20
    assert all(c[0] < 0.55 * 5460 for seed in range(40) for c in Weather(seed, length_s=5460, chance=1.0).cells)


# ---------------- on track ----------------
OLD = "API = 4\ndef drive(s):\n    s['mem']['by'] = 'old'\n    s['mem']['n'] = s['mem'].get('n', 0) + 1\n    return {'throttle': 0.2, 'debug': {'line': 1}}\n"
NEW = "API = 4\nimport numpy as np\nseen = []\ndef drive(s):\n    s['mem']['new'] = True\n    return {'throttle': 0.6, 'release': False}\n"


@pytest.fixture
def race(monkeypatch, tmp_path):
    """A team of two on track in an endurance race, their bots in real processes."""
    for k, v in (("DATA_DIR", str(tmp_path)), ("BOT_DIR", str(tmp_path / "bots")), ("MEM_DIR", str(tmp_path / "mem")),
                 ("QUEUE_DIR", str(tmp_path / "queued")), ("SLOTS_FILE", str(tmp_path / "slots.json"))):
        monkeypatch.setattr(S, k, v)
    os.makedirs(S.BOT_DIR)
    sim = S.Sim()
    sim.adaptive = sim.vdyn = sim.parts_damage = True
    monkeypatch.setattr(S, "SIM", sim)
    monkeypatch.setattr(S, "RELIEF", S.Relief(S))
    monkeypatch.setattr(S, "HOSTS", {})
    monkeypatch.setattr(S, "CARS_PER_PLAYER", 2)
    monkeypatch.setitem(S.ACCOUNTS, "ann", {"color": "#fff"})
    with open(S.bot_path("ann"), "w") as f:
        f.write(OLD)
    d = Director(S, str(tmp_path), laps_total=436)
    d.phase = "break"
    sim.director = d
    cars = sim.add_team("ann", S.bot_path("ann"))
    d.slot, d.phase, d.race_t0 = slot(), "race", sim.t
    sim.phase, sim.rules = "race", "race"
    for i, c in enumerate(cars):
        c.status, c.s = "track", 200.0 + 60 * i
        c.x, c.y, c.h = S.track.point_at(c.s, 0.0)
        c.idx, c.s, c.lat = S.track.project(c.x, c.y, S.track.idx_at(c.s), 4)
        S.VEH.fill(c, 60.0)
    yield sim, cars
    sim.stop_workers()
    S.RELIEF.finish()


def spin(sim, cond, seconds=30.0):
    """Control ticks only (no physics) until cond(), in real time: the bot processes are real."""
    end = time.time() + seconds
    while time.time() < end:
        with sim.lock:
            sim.tick += 1
            sim.t += 0.05
            S.spawn_dirty_hosts()
            S.RELIEF.tick(list(sim.cars.values()))
            for c in sim.cars.values():
                c.worker.check_hang()
            line, sent = sim.world_line(list(sim.cars.values())), set()
            for c in sim.cars.values():
                h = c.worker.host
                if h not in sent and c.worker.ready():
                    sent.add(h)
                    h.send(line)
        if cond():
            return True
        time.sleep(0.02)
    return False


def throttle(car):
    return (car.worker.latest or {}).get("throttle")


def stop(sim, car, **service):
    """Drive this car into its box and work the stop to its end."""
    car.status, car.pit_u, car.pit_v = "pit_in", S.track.box_u(car.slot), 0.0
    car.service = service
    with sim.lock:
        car.park(0.0)
    return car.service_left


def finish_stop(sim, car):
    def step():
        with sim.lock:
            for _ in range(20):
                if car.status == "boxed":
                    car.step_pit_v2(1 / 120)
        return car.status != "boxed"
    return spin(sim, step)


def test_new_script_waits_for_each_cars_own_stop(race):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == throttle(b) == 0.2)
    first = a.worker.host
    n = S.RELIEF.hand_in("ann", NEW)
    assert n == 2 and S.RELIEF.waiting(a) and S.RELIEF.waiting(b)
    ticks = sim.tick
    spin(sim, lambda: sim.tick > ticks + 20)
    assert throttle(a) == throttle(b) == 0.2 and list(S.HOSTS.values()) == [first], "nothing changes on track"

    a.wear, a.wears, a.parts["floor"] = 0.5, [0.5] * 4, 0.3
    fuel, pid = a.fuel, first.proc.pid
    assert stop(sim, a, tyres=0, repair=False) >= END.DRIVER_CHANGE_S and a.taking and a.pit_svc["drv"] == 1
    assert finish_stop(sim, a)
    assert S.RELIEF.stint(a) == 2 and S.RELIEF.stint(b) == 1
    assert spin(sim, lambda: throttle(a) == 0.6)
    assert first.proc.pid == pid and throttle(b) == 0.2, "the team-mate's driver never noticed"
    assert a.wear == 0.5 and a.parts["floor"] == 0.3 and a.fuel > fuel
    assert a.worker.host is not first and a.worker.host.workers.keys() == {a.id}

    # the second car joins the same process, with its own memory as it is by then
    second = a.worker.host
    pid = second.proc.pid
    spin(sim, lambda: (first.memory["mem"].get(b.name) or {}).get("n", 0) > 30)
    stop(sim, b)
    assert finish_stop(sim, b)
    assert spin(sim, lambda: throttle(b) == 0.6)
    assert b.worker.host is second and second.proc.pid == pid and not first.alive and list(S.HOSTS) == [second.key]
    assert spin(sim, lambda: second.memory["mem"].get(b.name, {}).get("new"))
    assert second.memory["mem"][b.name]["by"] == "old" and second.memory["mem"][b.name]["n"] > 30


def test_a_script_that_fails_leaves_the_old_driver_in(race):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", "API = 4\ndef drive(s):\n    return 1 / 0\n")
    stop(sim, a)
    assert finish_stop(sim, a)
    assert S.RELIEF.stint(a) == 1 and S.RELIEF.waiting(a) is None and a.path.endswith("ann.1.py")
    assert any("driver change" in x for x in a.worker.log)
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)                 # the next one gets its chance
    assert S.RELIEF.waiting(a)["n"] == 3
    told = [e["text"] for e in S.EVENTS if e["kind"] in ("driver", "error")]
    assert not any("ZeroDivision" in x or "garage" in x for x in told), "what waits, and why it failed, is for the team only"


def test_restart_keeps_the_driver_and_the_end_puts_everyone_back(race):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)
    stop(sim, a)
    assert finish_stop(sim, a)
    again = S.Relief(S)                          # a new server process reads the file
    a2 = type("C", (), {"name": a.name, "owner": "ann", "path": S.bot_path("ann")})()
    again.resume(a2)
    assert a2.path == a.path != S.bot_path("ann") and again.waiting(b)["n"] == 2
    sim.director.phase = "results"
    assert not S.RELIEF.on()
    S.RELIEF.finish()
    assert a.path == b.path == S.bot_path("ann") and list(S.HOSTS) == [("ann", S.bot_path("ann"))]
    assert not os.path.exists(S.RELIEF.file)


def test_refuelling_takes_time_and_only_in_the_endurance_race(race):
    sim, (a, b) = race
    S.VEH.fill(a, 10.0)
    t = stop(sim, a, tyres=0, repair=False)
    assert t == pytest.approx(S.V2["service_reaction_s"] + 100.0 / END.REFUEL_KG_S, abs=0.1)
    a.finish_service()
    assert a.fuel == pytest.approx(S.VEH.FUEL_TANK) and sim.laps_to_go(a) is None, "a full tank isn't meant to reach the end"
    S.VEH.fill(b, 40.0)
    b.fuel_plan = 50.0
    assert sim.refuel_need(b) == pytest.approx(10.0)
    b.laps, b.fuel_plan = 430, None
    assert sim.refuel_need(b) == 0.0, "enough to finish already"
    sim.director.slot = SC.day(DAY)[0]
    S.VEH.fill(b, 5.0)
    assert sim.refuel_need(b) == 0.0 and not S.RELIEF.on()


def test_bots_and_viewers_are_told(race):
    sim, (a, b) = race
    S.RELIEF.hand_in("ann", NEW)
    line = sim.world_line([a, b], trial=True)
    w = json.loads(line)
    assert w["x2"]["session"]["endurance"] is True and 0 < w["x2"]["session"]["time_left"] <= END.SECONDS
    assert w["x4"]["cars"][str(a.id)]["stint"] == 1
    assert "relief" not in line, "the line every bot gets"
    host = a.worker.host
    host.alive, host.proc = True, object()
    host.send(line)
    sent = [json.loads(host.out.get_nowait())]           # what its writer would send to the bot process
    host.alive = host.proc = None
    assert sorted(sent[0]["relief"]) == [a.id, b.id], "only the team's own bot hears of its waiting driver"
    snap = sim._snapshot(time.perf_counter())
    assert snap["race"]["endurance"] and snap["race"]["points_x"] == 10
    assert all(c["stint"] == 1 and "relief" not in c for c in snap["cars"]), "nor do the viewers"
    a.status = "pit_in"
    assert [c.get("relief") for c in sorted(sim._snapshot(time.perf_counter())["cars"], key=lambda c: c["num"])] == [1, None], "until the stop"
    assert S.RELIEF.teams_waiting() == ["ann"]


def test_an_upload_is_found_also_when_the_server_was_down(race):
    sim, (a, b) = race
    path = S.bot_path("ann")
    S.RELIEF.tick([a, b])
    S.RELIEF.check("ann", path)
    assert S.RELIEF.waiting(a) is None, "the script it started with"
    with open(path, "w") as f:
        f.write(NEW)
    os.utime(path, (1, 1))
    again = S.Relief(S)
    again.check("ann", path)
    again.check("ann", path)
    assert again.waiting(a)["n"] == 2
    for i in range(3):
        again.hand_in("ann", NEW + "# %d" % i)
    assert sorted(os.listdir(tmp := os.path.join(S.DATA_DIR, "stints"))) == ["ann.1.py", "ann.5.py"], tmp


LEGACY = "def drive(s):\n    return {'throttle': 0.6}\n"


def test_a_crash_or_restart_never_brings_the_new_script_in(race):
    """F2 and F3 write an upload over the script file. The driver in the car is reloaded from its own copy."""
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    first, pid = a.worker.host, a.worker.host.proc.pid
    assert a.path == b.path != S.bot_path("ann") and first.proc.pid == pid, "copied without restarting anything"
    with open(S.bot_path("ann"), "w") as f:
        f.write(NEW)
    S.RELIEF.hand_in("ann", NEW)
    first.proc.kill()
    assert spin(sim, lambda: first.proc is not None and first.proc.pid != pid and throttle(a) == 0.2)
    assert S.RELIEF.stint(a) == 1


def restart(sim, monkeypatch, tmp_path):
    """The server goes down and comes back: new Sim, new Relief, the same data folder."""
    d = sim.director
    sim.stop_workers()
    new = S.Sim()
    new.adaptive = new.vdyn = new.parts_damage = True
    monkeypatch.setattr(S, "SIM", new)
    monkeypatch.setattr(S, "RELIEF", S.Relief(S))
    monkeypatch.setattr(S, "HOSTS", {})
    d.rejoin = {"ann"}
    new.director, new.phase, new.rules = d, "race", "race"
    cars = new.add_team("ann", S.bot_path("ann"))
    for c in cars:
        c.status = "track"
    return new, cars


def test_after_a_restart_the_second_car_joins_without_disturbing_the_first(race, monkeypatch, tmp_path):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)
    stop(sim, a)
    assert finish_stop(sim, a)
    S.save_json(S.os.path.join(S.MEM_DIR, "ann.json"), a.worker.host.memory)
    sim, (a, b) = restart(sim, monkeypatch, tmp_path)
    try:
        assert spin(sim, lambda: throttle(a) == 0.6 and throttle(b) == 0.2)
        ha, hb = a.worker.host, b.worker.host
        assert ha.memory is hb.memory and {a.id, b.id} <= ha.loaded
        n0, pid = hb.memory["mem"][b.name]["n"], ha.proc.pid
        spin(sim, lambda: hb.memory["mem"][b.name]["n"] > n0 + 60)
        stop(sim, b)
        assert finish_stop(sim, b)
        assert spin(sim, lambda: throttle(b) == 0.6)
        assert b.worker.host is ha and ha.proc.pid == pid
        assert spin(sim, lambda: ha.memory["mem"][b.name].get("new"))
        assert ha.memory["mem"][b.name]["n"] > n0 + 60
    finally:
        sim.stop_workers()


def test_a_hung_bot_cannot_stop_the_server(race):
    """Memory for a car that joins a running process goes out with a tick, when that process is surely reading."""
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)
    stop(sim, a)
    assert finish_stop(sim, a)
    host = a.worker.host
    host.memory["mem"][b.name] = {"big": "x" * 65000}
    os.kill(host.proc.pid, 19 if os.uname().sysname == "Linux" else 17)       # SIGSTOP: it reads nothing any more
    t0 = time.time()
    with sim.lock:
        host.give_memory(b)
    assert time.time() - t0 < 0.5 and host.mem_due[b.id]["big"]


def test_both_cars_warming_up_leave_no_process_behind(race):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)
    for c in (a, b):
        c.status, c.pit_u, c.pit_v = "pit_in", 1.0, 0.0
    assert spin(sim, lambda: all((S.RELIEF.warm.get(c.name) or {}).get("got") for c in (a, b)))
    procs = [S.RELIEF.warm[c.name]["got"]["proc"] for c in (a, b)]
    for c in (a, b):
        stop(sim, c)
        assert finish_stop(sim, c)
    assert procs[0].poll() is None and procs[1].poll() is not None and a.worker.host is b.worker.host


@pytest.mark.parametrize("old,new", [(LEGACY, NEW), (OLD, LEGACY)])
def test_a_change_between_api_generations_gets_the_service_it_paid_for(race, old, new):
    sim, (a, b) = race
    if old is LEGACY:
        S.RELIEF.data = None
        with open(S.bot_path("ann"), "w") as f:
            f.write(old)
        with open(a.path, "w") as f:
            f.write(old)
        a.worker.host.dirty = True
    want = 0.6 if old is LEGACY else 0.2
    assert spin(sim, lambda: throttle(a) == want and a.api == (1 if old is LEGACY else 4))
    S.RELIEF.hand_in("ann", new)
    a.wear, a.wears, a.parts["floor"] = 0.6, [0.6] * 4, 0.4
    S.VEH.fill(a, 20.0)
    if old is LEGACY:
        a.status, a.pit_u, a.pit_v = "pit_in", S.track.box_u(a.slot), 0.0
        assert spin(sim, lambda: [a.step_pit(1 / 120) for _ in range(5)] and a.status == "boxed", 5)
    else:
        stop(sim, a, tyres=0, repair=False)

    def step():
        with sim.lock:
            for _ in range(30):
                if a.status == "boxed":
                    a.step_pit(1 / 120)
        return a.status != "boxed"
    assert spin(sim, step, 60) and S.RELIEF.stint(a) == 2
    if old is LEGACY:
        assert a.wear == 0.0 and a.damage == 0.0 and a.fuel > 100
    else:
        assert a.wear == 0.6 and a.parts["floor"] == 0.4 and a.fuel > 100


def test_reset_to_the_box_is_no_shortcut(race):
    sim, (a, b) = race
    assert spin(sim, lambda: throttle(a) == 0.2)
    S.RELIEF.hand_in("ann", NEW)
    a.wear, a.wears = 0.5, [0.5] * 4
    with sim.lock:
        sim.reset_to_box(a)
    assert a.taking and a.service_left >= END.DRIVER_CHANGE_S and a.serviced
    assert finish_stop(sim, a) and S.RELIEF.stint(a) == 2 and a.wear == 0.5


def test_fuel_is_what_the_stop_was_timed_for(race):
    sim, (a, b) = race
    S.VEH.fill(a, 12.0)
    a.fuel_plan = 2.0
    stop(sim, a, tyres=0, repair=False)
    a.fuel_plan = 110.0                              # changed its mind while the car stands in the box
    a.finish_service()
    assert a.fuel == pytest.approx(12.0)
    a.fuel_plan = 50.0
    stop(sim, a, tyres=0, repair=False)
    a.finish_service()
    a.fuel_plan = None                               # what a driver change does
    assert a.fuel == pytest.approx(50.0) and sim.laps_to_go(a) is None, "no saving fuel for a tank that isn't meant to last"


def test_the_starter_bot_only_stops_when_it_has_to(race):
    from runner_core import BotSpaces
    sim, (a, b) = race
    with open(os.path.join(S.ROOT, "examples", "v4_template.py")) as f:
        init = a.worker.host.init_msg()
        bots = BotSpaces(f.read(), "v4", init["cars"], init["track"], init["params"], init["tyres"])
    per = S.VEH.lap_fuel(S.L)
    for tank, laps, at, want in ((1.4, 435, 0.9, False), (0.8, 435, 0.9, False), (1.6, 100, 0.9, True), (1.5, 432, 0.5, True), (30, 100, 0.5, False)):
        a.laps, a.fuel_lap = laps, None
        a.s = at * S.L
        a.x, a.y, a.h = S.track.point_at(a.s, 0.0)
        a.idx = S.track.idx_at(a.s)
        S.VEH.fill(a, tank * per)
        out = bots.tick(json.loads(sim.world_line([a, b], trial=True)), {a.id})[str(a.id)]
        assert "error" not in out, out
        assert bool(out["controls"].get("pit")) is want, (tank, laps, at)


def test_builtin_driver_boxes_for_fuel_but_explicit_pit_calls_win(race):
    sim, (a, b) = race
    S.VEH.fill(a, S.VEH.lap_fuel(S.L))
    for api in (3, 4):
        a.worker.host.api = api
        sim.apply_controls_v2(a, {})
        assert a.pit_req
        sim.apply_controls_v2(a, {"pit": False})
        assert not a.pit_req
        sim.apply_controls_v2(a, {"manual_pit": True})
        assert not a.pit_req
    sim.director.slot = SC.day(DAY)[0]
    sim.apply_controls_v2(a, {})
    assert not a.pit_req


def test_last_crossing_decides_the_special_without_a_runoff(race, monkeypatch, tmp_path):
    sim, (a, b) = race
    d = sim.director
    d.slot, d.t_phase = END.event_slot(), END.START_AT
    sim.clock = lambda: END.FLAG_AT - 1
    sim.t = d.race_t0 + 86399
    a.laps = b.laps = 900
    a.crossing_fraction, b.crossing_fraction = 0.75, 0.25
    d.lap_done(a)
    d.lap_done(b)
    assert b.last_crossing < a.last_crossing
    monkeypatch.setattr(END, "MODE", True)
    monkeypatch.setattr(S, "LIVE_FILE", str(tmp_path / "event-live.json"))
    S.save_live()
    saved = S.load_json(S.LIVE_FILE, {})["cars"][b.name]
    monkeypatch.setattr(S, "LIVE", {b.name: saved})
    b.last_crossing = None
    b.laps = 0
    assert S.restore_live(b) and b.last_crossing == saved["last_crossing"] and b.laps == 900
    sim.clock = lambda: END.FLAG_AT
    before = sim.t
    sim.step(1 / S.PHYS_HZ)
    assert sim.t == before
    d.update()
    assert d.phase == "results" and d.last_results["laps"] == 900
    assert [r["car"] for r in d.last_results["rows"]] == [b.name, a.name]
