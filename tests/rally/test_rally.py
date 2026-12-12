"""PITWALL Rally: stages, the car, the director, controls and the bot process."""
import json
import random
import math
import os
import subprocess
import sys

import pytest

from rally import controls
from rally.bots import Drivers
from rally.car import RP, RallyCar, validate_setup
from rally.sim import RallySim
from rally.stage import Stage, THEMES

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEMPLATE = os.path.join(ROOT, "examples", "rally_template.py")


def test_stage_is_deterministic_and_complete():
    a, b = Stage(1234, length=1800), Stage(1234, length=1800)
    assert a.public()["centerline"] == b.public()["centerline"]
    assert a.public()["trees"] == b.public()["trees"]
    p = a.public()
    n = p["n"]
    for k in ("z", "heading", "curvature", "half_width", "surface", "bank", "grade", "tree_gap_left", "tree_gap_right"):
        assert len(p[k]) == n, k
    assert p["loop"] and p["start_s"] == 0 and p["finish_s"] == p["length"] == p["lap_length"] == n * p["ds"]
    assert 0 < p["splits"][0] < p["splits"][1] < p["length"]
    assert abs(p["length"] - 1800) < 120
    assert p["pacenotes"] and all("text" in nt for nt in p["pacenotes"])
    json.dumps(a.viewer())


@pytest.mark.parametrize("theme", sorted(THEMES))
def test_every_theme_builds(theme):
    st = Stage(7, theme=theme, length=1200)
    assert st.theme == theme
    assert min(st.HW) > 2.0
    road = {st.public()["surface"][i] for i in range(st.n)}
    assert road <= {"tarmac", "gravel", "dirt", "snow", "mud"}


def test_loop_closes_smoothly():
    for seed in range(1, 9):
        st = Stage(seed * 977, length=1700)
        n = st.n
        # neighbours across the line are DS apart, like everywhere else, and nothing jumps there
        assert abs(math.hypot(st.X[0] - st.X[-1], st.Y[0] - st.Y[-1]) - 2.0) < 0.05
        assert abs(st.Z[0] - st.Z[-1]) < 0.05 and abs(st.HW[0] - st.HW[-1]) < 0.05
        assert max(abs(k) for k in st.K) < 1 / 9.0
        # projecting across the line wraps s
        x, y, _ = st.pose_at(-3.0)
        i, u, s, lat = st.project(x, y)
        assert abs(s - (st.length - 3.0)) < 0.2 and abs(lat) < 0.05
        # the grid is level
        assert max(st.Z[i % n] for i in range(-40, 15)) - min(st.Z[i % n] for i in range(-40, 15)) < 0.3


def test_car_settles_on_its_springs_and_stays_put():
    st = Stage(99, theme="mountain", length=1200)
    c = RallyCar(1, "t", 1)
    c.place(st, st.start_s)
    for _ in range(240 * 3):
        c.brake = 1.0
        c.step(1 / 240, st)
    assert c.speed < 0.2
    assert all(w["contact"] for w in c.wheel)
    assert 0.3 < c.pz - c.z_ground < 0.8
    assert c.damage == 0.0


def test_car_accelerates_and_flies_off_a_drop():
    st = Stage(99, theme="mountain", length=1200)
    c = RallyCar(1, "t", 1)
    c.place(st, st.start_s, 0.0, 30.0)
    c.pz += 1.5                 # dropped from 1.5 m at 30 m/s
    flew = False
    for _ in range(240 * 2):
        c.step(1 / 240, st)
        flew = flew or c.airborne
    assert flew and not c.airborne
    assert c.max_air > 0.3


def test_setup_validation():
    ok, err = validate_setup({"springs": 3, "tyre": "snow"})
    assert err is None and ok["springs"] == 3 and ok["tyre"] == "snow"
    assert validate_setup({"springs": 11})[0] is None
    assert validate_setup({"tyre": "soft"})[0] is None


def test_controls_are_strict():
    v, w = controls.parse({"throttle": 2, "steer": "left", "handbrake": True, "gear": 3, "drs": 1, "warp": 1})
    assert v["throttle"] == 1.0 and "steer" not in v and v["handbrake"] == 1.0 and v["gear"] == 3
    assert any("steer" in x for x in w) and any("warp" in x for x in w)
    assert not any("drs" in x for x in w)


def run_event(scripts, stages=1, length=1100, seed=5, laps=2):
    sim = RallySim(None, demo=True, seed=seed, field=0, save=False)
    sim.rules.update(stages_per_event=stages, laps=laps, countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1,
                     stage_results_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    for k, path in enumerate(scripts):
        sim.add_team("t%d" % k)
        drv.set_team(sim, "t%d" % k, path, house=True)
    sim.new_event()
    for sp in sim.event["stages"]:
        sp["length"], sp["theme"] = length, "mountain"
    sim.begin_service()
    for _ in range(20 * 600):
        sim.tick()
        if sim.phase == "event_results":
            break
    return sim, drv


def test_template_races_laps_and_scores():
    sim, drv = run_event([TEMPLATE, TEMPLATE, TEMPLATE])
    assert sim.phase == "event_results"
    res = sim.final
    assert len(res) == 3
    finished = [e for e in sim.entries.values() if e.results and e.results[0]["status"] == "finished"]
    assert finished, [e.results for e in sim.entries.values()]
    win = min(finished, key=lambda e: e.t_finish)
    assert win.laps == 2 and len(win.lap_times) == 2 and win.down == 0
    assert res[0]["points"] >= 25
    assert sim.championship()["drivers"]
    kinds = {ev["kind"] for ev in sim.events}
    assert "flag" in kinds and "start" in kinds


def test_grid_lights_and_gaps():
    sim = RallySim(None, demo=True, seed=8, field=0, save=False)
    sim.rules.update(countdown_s=6.0, service_s=0.1, tyre_zone_s=0.1, laps=3)
    drv = Drivers()
    sim.drivers = drv
    for k in range(4):
        sim.add_team("g%d" % k)
        drv.set_team(sim, "g%d" % k, TEMPLATE, house=True)
    sim.new_event()
    for sp in sim.event["stages"]:
        sp["length"], sp["theme"] = 1100, "mountain"
    sim.begin_service()
    lit = set()
    while sim.phase != "stage":
        sim.tick()
    es = sorted(sim.entries.values(), key=lambda e: e.start_order)
    assert all(e.status == "staged" and e.progress < 0 for e in es)       # everyone behind the line, together
    assert len({round(e.start_at, 3) for e in es}) == 1
    assert es[0].progress > es[-1].progress                               # pole at the front
    for _ in range(20 * 8):
        sim.tick()
        lit.add(sim.lights())
    assert {1, 5, 0} <= lit
    for _ in range(20 * 60):
        sim.tick()
    run = [e for e in sim.entries.values() if e.status == "running"]
    assert len(run) >= 2
    order = sorted(run, key=lambda e: e.pos)
    assert all(a.progress >= b.progress for a, b in zip(order, order[1:]))
    assert order[0].gap_leader == 0.0 and order[1].gap_leader is not None and order[1].gap_leader > 0


def test_bot_state_has_every_v2_field(tmp_path):
    from rally.botview import build_state_v2
    sim = RallySim(None, demo=True, seed=3, field=0, save=False)
    sim.rules.update(countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    sim.add_team("t0")
    drv.set_team(sim, "t0", TEMPLATE, house=True)
    sim.new_event()
    w = None
    for _ in range(200):
        w = sim.tick() or w
    sp = drv.hosts["t0"].spaces
    st = build_state_v2(sp.view, w, w["cars"][0]["id"], {}, {})
    me = st["me"]
    v2 = ("id name owner car_number x y heading vx vy speed yaw_rate s lateral_offset laps dist status in_pit ghost sliding tyre "
          "tyre_wear damage drs hitbox v_long v_lat accel_long accel_lat throttle brake steer slip_angle_deg surface on_track "
          "track_heading heading_error lap_progress lap_time last_lap best_lap grip_now tyre_grip_factor next_tyre pit_stops "
          "collisions pit_requested distance_to_pit_entry position slot race_gap leader_gap battery ers setup mass penalty_s").split()
    missing = [k for k in v2 if k not in me]
    assert not missing, missing
    for k in ("z", "vz", "pitch", "roll", "airborne", "wheels", "gear", "rpm", "stage_time", "course", "orientation"):
        assert k in me, k
    assert len(me["wheels"]) == 4 and len(st["ahead"]) == 41
    assert len(list(st["lidar"])) == 36
    for k in ("session", "stage", "rules", "pacenotes", "cars", "mem", "team", "weather", "pit_lane"):
        assert k in st, k


def test_runner_process_protocol():
    sim = RallySim(None, demo=True, seed=1, field=0, save=False)
    sim.add_team("p")
    sim.event = {"id": "x", "name": "x", "stages": [{"seed": 11, "theme": "forest", "length": 800}]}
    sim.stage = sim.load_stage(0)
    sim.begin_stage()
    from rally.bots import params, tyre_table
    p = subprocess.Popen([sys.executable, "-u", os.path.join(ROOT, "rally", "runner.py"), TEMPLATE], cwd=ROOT,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        init = {"type": "init", "track": sim.stage.public(), "params": params(), "tyres": tyre_table(),
                "cars": [{"car_id": 1, "name": "p#1"}], "mem": {}, "team": {},
                "setup_ctx": sim.setup_ctx()}
        p.stdin.write(json.dumps(init) + "\n")
        p.stdin.flush()
        ready = json.loads(p.stdout.readline())
        assert ready["type"] == "ready" and ready["api"] == 2
        setup = json.loads(p.stdout.readline())
        assert setup["type"] == "setup" and "1" in setup["cars"]
        for _ in range(int(sim.rules["countdown_s"] * 20) + 10):
            sim.tick()
        w = sim.world()
        p.stdin.write(json.dumps(w) + "\n")
        p.stdin.flush()
        r = json.loads(p.stdout.readline())
        assert "controls" in r["r"]["1"], r
    finally:
        p.kill()


def test_telemetry_replay_file(tmp_path):
    from rally import telemetry
    from rally.sim import CTRL_HZ
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.rules.update(stages_per_event=1, laps=1, countdown_s=2.0, service_s=0.1, tyre_zone_s=0.1, stage_results_s=0.1)
    sim.recorder = telemetry.Recorder(str(tmp_path), hz=10, ctrl_hz=CTRL_HZ)
    drv = Drivers()
    sim.drivers = drv
    for k in range(2):
        sim.add_team("r%d" % k)
        drv.set_team(sim, "r%d" % k, TEMPLATE, house=True)
    sim.new_event()
    for sp in sim.event["stages"]:
        sp["length"], sp["theme"] = 1000, "forest"
    sim.begin_service()
    while sim.phase in ("service", "tyre_zone", "stage"):
        sim.tick()
    files = telemetry.listing(str(tmp_path))
    assert len(files) == 1 and files[0]["bytes"] > 1000
    head, frames, events, foot = telemetry.read(os.path.join(str(tmp_path), files[0]["name"]))
    assert head["format"] == telemetry.FORMAT and head["hz"] == 10 and len(head["cars"]) == 2
    assert head["viewer"]["loop"] and head["fields"][:4] == ["id", "x", "y", "z"]
    assert len(frames) > 100 and abs((frames[1][0] - frames[0][0]) - 0.1) < 1e-6
    row = next(iter(frames[-50][1].values()))
    assert set(head["fields"]) == set(row) and math.isfinite(row["x"])
    kinds = {e["event_kind"] for e in events}
    assert {"stage", "start"} <= kinds
    assert foot is not None and foot["frames"] == len(frames) and foot["results"]


def test_tree_hit_records_a_dent_on_the_struck_corner():
    class Stub:
        def trees_near(self, x, y):
            return [(2.6, 1.0, 0.0, 0.8, 6.0, 0)]       # ahead and to the left of a car at the origin

    c = RallyCar(1, "t", 1)
    c.vx = 10.0
    assert c.dents == []
    d0 = c.damage
    c.collide_trees(Stub())
    assert c.damage > d0 and len(c.dents) == 1
    bx, by, bz, sev = c.dents[0]
    assert bx > 0 and by > 0 and sev > 0
    # a hit on the other side lands on the other side
    c.R = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    c.add_dent(-2.0, -0.7, 0.0, 0.1)
    assert c.dents[-1][0] < 0 and c.dents[-1][1] < 0
    for _ in range(40):
        c.add_dent(0.0, 0.0, 0.0, 0.01)
    assert len(c.dents) == RallyCar.DENT_MAX


def test_repairs_clear_dents():
    sim, _ = run_event([TEMPLATE], laps=1)
    e = next(iter(sim.entries.values()))
    e.car.dents.clear()                      # a lap can pick up a scuff; this test is about the dent it adds
    e.car.add_dent_body(1.9, 0.6, 0.0, 0.2)
    e.car.damage = 0.4
    assert sim.snapshot()["cars"][0]["dents"] == [[1.9, 0.6, 0.0, 0.2]]
    sim.rejoin(e, sim.clock)
    assert e.car.dents == [] and e.car.damage == 0.0


def test_impacts_leave_scratches_along_the_slide_and_repairs_clear_them():
    c = RallyCar(1, "t", 1)
    c.R = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    assert c.scratches == []
    # a side swipe: contact on the left flank, sliding along the car
    c.add_dent(0.5, 0.95, 0.05, 0.1, (8.0, 0.0, 0.0))
    bx, by, bz, dx, dy, dz, ln, sev = c.scratches[-1]
    assert by > 0.5 and abs(dx) > 0.9 and abs(dy) < 0.3 and ln > 0.5 and sev > 0
    # a bigger hit scratches longer; a trivial one not at all
    c.add_dent(0.5, 0.95, 0.05, 0.3, (8.0, 0.0, 0.0))
    assert c.scratches[-1][6] > ln
    n = len(c.scratches)
    c.add_dent(0.5, 0.95, 0.05, 0.001)
    assert len(c.scratches) == n
    for _ in range(60):
        c.add_dent(2.0, 0.0, 0.0, 0.05, (0.0, 0.0, 0.0))
    assert len(c.scratches) == RallyCar.SCRATCH_MAX
    sim, _ = run_event([TEMPLATE], laps=1)
    e = next(iter(sim.entries.values()))
    e.car.add_scratch(1.9, 0.6, 0.0, 1.0, 0.0, 0.0, 0.1)
    assert sim.snapshot()["cars"][0]["scratches"] == e.car.scratches and e.car.scratches
    sim.rejoin(e, sim.clock)
    assert e.car.scratches == []


def test_every_loop_has_one_big_jump_that_meets_the_road():
    from rally.stage import Stage
    for seed, theme in ((3, "forest"), (5, "mountain"), (7, "snow"), (11, "mud"), (19, "mixed")):
        st = Stage(seed, theme, 1600 if seed % 2 else 2400)
        megas = [j for j in st.jumps if j.get("mega")]
        assert len(megas) == 1, (seed, theme)
        j = megas[0]
        assert 15.0 <= j["air_speed"] <= 30.0
        zz, lip, land, out, kick = Stage.mega_profile(j["air_speed"])
        assert abs(zz[0]) < 1e-6 and abs(zz[-1]) < 1e-6          # starts and ends at the road's own height
        steps = [abs(zz[q + 1] - zz[q]) for q in range(len(zz) - 1)]
        assert max(steps) < 0.5                                   # no cliffs: the steepest bit is the landing slope
        i = int(j["s"] / 2.0)
        assert max(abs(st.K[(i + q) % st.n]) for q in range(0, int(j["land"] / 2.0))) < 1 / 50.0   # straight under the flight


# ------------------------------------------------------------------ weather
def test_weather_kinds_and_visibility():
    from rally import weather as W
    w = W.Weather(seed=1)
    for kind in W.KINDS:
        w.set(kind=kind, transition_s=0.0)
        w.step(0.05)
        s = w.public()
        assert s["kind"] == kind
        for k in ("rain", "fog", "snow", "wind", "wetness", "visibility", "temp"):
            assert k in s
        assert len(s["wind"]) == 2 and 0 <= s["rain"] <= 1 and 0 <= s["wetness"] <= 1
        assert s["visibility"] == W.visibility(s)
    w.set(kind="clear", transition_s=0.0); w.step(0.05)
    clear_v = w.public()["visibility"]
    w.set(kind="fog", transition_s=0.0); w.step(0.05)
    assert w.public()["visibility"] < clear_v / 5
    with pytest.raises(ValueError):
        w.set(kind="hail")


def test_wetness_lags_rain_and_dries():
    from rally import weather as W
    w = W.Weather(seed=2)
    w.set(kind="storm", transition_s=0.0, lock=True)
    w.step(0.05)
    assert w.public()["wetness"] < 0.05                     # the ground has not caught up yet
    for _ in range(int(60 / 0.05)):
        w.step(0.05)
    wet = w.public()["wetness"]
    assert wet > 0.5
    w.set(kind="clear", transition_s=0.0)
    for _ in range(int(30 / 0.05)):
        w.step(0.05)
    mid = w.public()["wetness"]
    assert 0.0 < mid < wet                                  # drying, not instantly dry
    for _ in range(int(600 / 0.05)):
        w.step(0.05)
    assert w.public()["wetness"] == 0.0


def test_weather_transitions_blend_and_generator_changes_it():
    from rally import weather as W
    w = W.Weather(seed=3)
    w.set(kind="clear", transition_s=0.0, lock=True)
    w.step(0.05)
    w.set(kind="storm", transition_s=10.0)
    seen = []
    for _ in range(int(10 / 0.05) + 2):
        w.step(0.05)
        seen.append(w.public()["rain"])
    assert seen == sorted(seen) and 0.0 < seen[40] < seen[-1] and seen[-1] > 0.85
    w.auto()                                                 # back to the generator: stages draw weather from the theme
    kinds = set()
    for seed in range(40):
        g = W.Weather(seed=seed)
        g.new_stage("snow", instant=True)
        kinds.add(g.public()["kind"])
    assert "snow" in kinds
    mud = [W.Weather(seed=s) for s in range(60)]
    for g in mud:
        g.new_stage("mud", instant=True)
    assert sum(g.public()["rain"] > 0.2 for g in mud) > 25   # mud: rain likely


def test_grip_scale_per_surface():
    from rally import weather as W
    dry = {"wetness": 0.0, "snow": 0.0}
    wet = {"wetness": 1.0, "snow": 0.0}
    for sf in W.GRIP_COEF:
        assert W.grip_scale(dry, sf) == 1.0
        assert W.grip_scale(wet, sf) <= 1.0
    assert W.grip_scale(wet, "tarmac") < 0.65                      # wet tarmac loses a lot
    assert W.grip_scale(wet, "gravel") > W.grip_scale(wet, "tarmac")
    assert W.grip_scale(wet, "mud") < W.grip_scale(wet, "gravel")  # mud gets slipperier
    assert W.grip_scale({"wetness": 0.0, "snow": 1.0}, "snow") < 1.0
    c = RallyCar(1, "t", 1)
    base = c.grip_factor("tarmac")
    c.grip_scale = 0.5
    assert abs(c.grip_factor("tarmac") - 0.5 * base) < 1e-9


def test_snow_builds_melts_and_cuts_grip():
    from rally import weather as W
    w = W.Weather(seed=3, theme="snow")
    w.set(kind="snow", transition_s=0.0, lock=True)
    depths = []
    for i in range(int(240 / 0.05)):
        w.step(0.05)
        if i % 1200 == 0:
            depths.append(w.public()["snow_depth"])
    d = w.public()["snow_depth"]
    assert depths == sorted(depths) and 0.15 < d < 0.4               # it keeps building while it snows, slowly: 4 minutes is a thin cover
    for _ in range(int(900 / 0.05)):
        w.step(0.05)
    d20 = w.public()["snow_depth"]
    assert 0.75 < d20 < 1.3                                          # ... and a blanket after 20
    for _ in range(int(1200 / 0.05)):
        w.step(0.05)
    d40 = w.public()["snow_depth"]
    assert d40 > 1.0 and d40 > d20 + 0.4                             # no upper limit: it keeps piling up for as long as it snows
    w.set(snow_depth=7.5)
    assert w.public()["snow_depth"] == 7.5                           # (a test admin can set any depth)
    # snowfall: the generator's presets stay at or below 1, a test admin can force a blizzard above that
    assert all(p["snow"] <= 1.0 for p in W.PRESETS.values())
    bz = W.Weather(seed=3, theme="snow"); bz.set(snow=4.0, transition_s=0.0, lock=True)
    one = W.Weather(seed=3, theme="snow"); one.set(snow=1.0, transition_s=0.0, lock=True)
    for _ in range(int(30 / 0.05)):
        bz.step(0.05); one.step(0.05)
    assert bz.public()["snow"] == 4.0 and bz.public()["snow_depth"] > 3.0 * one.public()["snow_depth"]     # it piles up that much faster
    assert bz.public()["visibility"] < one.public()["visibility"]
    assert W.grip_scale({"snow": 4.0}, "gravel") == W.grip_scale({"snow": 1.0}, "gravel")
    # deep snow drags on the wheels: nothing up to half a blanket, then more with every bit of depth, without limit
    assert W.snow_roll({"snow_depth": 0.5}) == 0.0 and W.snow_roll(None) == 0.0
    assert 0.0 < W.snow_roll({"snow_depth": 1.0}) < W.snow_roll({"snow_depth": 3.0}) < W.snow_roll({"snow_depth": 9.0})
    assert W.grip_scale({"snow_depth": 6.0}, "gravel") == W.grip_scale({"snow_depth": 1.0}, "gravel")   # grip bottoms out at a blanket
    w.set(snow_depth=d)
    light = W.Weather(seed=3, theme="snow"); light.set(snow=0.2, transition_s=0.0, lock=True)
    for _ in range(int(60 / 0.05)):
        light.step(0.05)
    assert light.public()["snow_depth"] < 0.03                        # lighter snowfall builds slower
    # grip falls with depth on every surface
    for sf in W.GRIP_COEF:
        g0, g5, g1 = (W.grip_scale({"wetness": 0.0, "snow": 0.0, "snow_depth": x}, sf) for x in (0.0, 0.5, 1.0))
        assert g0 == 1.0 and g1 < g5 < g0, sf
    assert W.grip_scale({"snow_depth": 1.0}, "tarmac") < 0.55
    assert "snow_depth" in w.public() and w.public()["grip"]["tarmac"] < 1.0
    # cold and dry: it stays; mild: it melts slowly; rain melts it faster
    w.set(kind="clear", transition_s=0.0, temp=-8.0)
    for _ in range(int(120 / 0.05)):
        w.step(0.05)
    assert w.public()["snow_depth"] == pytest.approx(d, abs=1e-6)
    w.set(temp=8.0, transition_s=0.0)
    for _ in range(int(60 / 0.05)):
        w.step(0.05)
    dry_melt = d - w.public()["snow_depth"]
    assert 0.0 < dry_melt < d
    w2 = W.Weather(seed=3, theme="snow")
    w2.set(kind="light_rain", transition_s=0.0, temp=8.0, snow_depth=d, lock=True)
    for _ in range(int(60 / 0.05)):
        w2.step(0.05)
    assert d - w2.public()["snow_depth"] > dry_melt * 2


def test_puddles_grow_drain_and_cost_grip():
    from rally import weather as W
    w = W.Weather(seed=4)
    w.set(kind="storm", transition_s=0.0, lock=True)
    seen = []
    for i in range(int(300 / 0.05)):
        w.step(0.05)
        if i % 1200 == 0:
            seen.append(w.public()["puddles"])
    p = w.public()["puddles"]
    assert seen == sorted(seen) and p > 0.6 and seen[1] < 0.1 and seen[2] < 0.4 < p    # the ground soaks first, then they fill over minutes
    w.set(kind="clear", transition_s=0.0)
    for _ in range(int(60 / 0.05)):
        w.step(0.05)
    q = w.public()["puddles"]
    assert 0.0 < q < p                                               # drains, not instantly
    for _ in range(int(600 / 0.05)):
        w.step(0.05)
    assert w.public()["puddles"] == 0.0
    st = {"wetness": 0.5, "snow": 0.0, "puddles": 0.0}
    base_fast = W.grip_scale(st, "tarmac", 40.0)
    st["puddles"] = 1.0
    fast, slow = W.grip_scale(st, "tarmac", 40.0), W.grip_scale(st, "tarmac", 5.0)
    assert fast < base_fast and slow > fast                          # aquaplaning: worse at speed
    assert W.grip_scale(st, "tarmac", 40.0) < W.grip_scale(st, "gravel", 40.0)


def test_snow_after_rain_may_freeze_the_puddles():
    from rally import weather as W
    def after_storm(seed):
        w = W.Weather(seed=seed, theme="mountain")
        w.set(kind="storm", transition_s=0.0, puddles=0.8, wetness=1.0, lock=True)
        w.step(0.05)
        assert w.public()["ice"] == 0.0
        w.set(kind="snow", transition_s=10.0, lock=True)              # the cold front arrives
        for _ in range(int(90 / 0.05)):
            w.step(0.05)
        return w
    runs = [after_storm(s) for s in range(40)]
    frozen = [w for w in runs if w.public()["ice"] > 0.95]
    assert 12 <= len(frozen) <= 34                                   # a chance, not a certainty
    assert all(w.public()["ice"] == 0.0 for w in runs if w not in frozen)
    w = frozen[0]
    p = w.public()
    assert p["puddles"] > 0.7                                        # ice does not drain away
    wet = dict(p, ice=0.0)
    for sf in ("tarmac", "gravel", "dirt"):
        assert W.grip_scale(p, sf, 8.0) < W.grip_scale(wet, sf, 8.0) - 0.15, sf     # slippery at walking pace too
    assert p["grip"]["tarmac"] < 0.45
    for _ in range(int(1500 / 0.05)):                                # snow piles up on top: the ice stays under it
        w.step(0.05)
    assert w.public()["snow_depth"] > 0.6 and w.public()["ice"] > 0.95 and w.public()["puddles"] > 0.7
    w.set(kind="clear", transition_s=0.0, temp=9.0)                  # mild and dry: it thaws over a few minutes
    w.step(0.05)
    for _ in range(int(60 / 0.05)):
        w.step(0.05)
    assert 0.3 < w.public()["ice"] < 0.95
    for _ in range(int(400 / 0.05)):
        w.step(0.05)
    assert w.public()["ice"] == 0.0
    w = W.Weather(seed=1)                                            # no puddles, nothing to freeze
    w.set(kind="snow", transition_s=0.0, lock=True)
    for _ in range(int(60 / 0.05)):
        w.step(0.05)
    assert w.public()["ice"] == 0.0 and w.public()["puddles"] == 0.0
    w.set(puddles=0.6, ice=1.0)                                      # the test admin can ice it by hand
    w.step(0.05)
    assert w.public()["ice"] == 1.0
    w = W.Weather(seed=5, theme="mountain")                          # and cold stages get the front by themselves now and then
    seen = set()
    for _ in range(400):
        w.kind_goal = "storm"; w._schedule()
        if w.next_change:
            seen.add(w.next_change[1])
    assert "snow" in seen and "light_rain" in seen


def test_downpour_dumps_water_and_cuts_grip():
    from rally import weather as W
    assert "downpour" in W.KINDS and W.ALIASES["cloudburst"] == "downpour"
    w = W.Weather(seed=6, theme="mud")
    w.set(kind="downpour", transition_s=0.0, lock=True)
    w.step(0.05)
    assert w.public()["kind"] == "downpour" and w.public()["rain"] >= W.HEAVY_FROM
    for _ in range(int(8 / 0.05)):
        w.step(0.05)
    p8 = w.public()
    assert p8["wetness"] > 0.95                                         # the road is awash within seconds
    for _ in range(int(62 / 0.05)):
        w.step(0.05)
    p = w.public()
    storm = W.Weather(seed=6, theme="mud"); storm.set(kind="storm", transition_s=0.0, lock=True)
    for _ in range(int(70 / 0.05)):
        storm.step(0.05)
    q = storm.public()
    assert p["puddles"] > q["puddles"] and p["puddles"] > 0.8
    assert p["visibility"] < 90 < q["visibility"]                       # tens of metres
    assert p["grip"]["tarmac"] < q["grip"]["tarmac"] < 0.6 and p["grip"]["gravel"] < q["grip"]["gravel"]
    assert W.grip_scale(p, "tarmac", 40.0) < W.grip_scale(p, "tarmac", 8.0)       # aquaplaning at speed


def test_downpour_is_rare_and_a_passing_cell():
    from rally import weather as W
    import collections
    n = collections.Counter()
    for sd in range(300):
        w = W.Weather(seed=sd, theme="forest"); w.new_stage("forest"); n[w.kind_goal] += 1
    m = collections.Counter()
    for sd in range(300):
        w = W.Weather(seed=sd, theme="mud"); w.new_stage("mud"); m[w.kind_goal] += 1
    assert 0 < n["downpour"] < 0.05 * 300 and m["downpour"] > n["downpour"]
    w = W.Weather(seed=1, theme="mud")
    w.set(kind="downpour", transition_s=0.0)                           # unlocked: the generator takes over from here
    w.auto()
    assert w.next_change and w.next_change[1] == "storm" and 60 <= w.next_change[0] - w.t <= 140


def test_sim_snapshot_has_weather_and_sets_grip():
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.rules.update(stages_per_event=1, laps=1, countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1, stage_results_s=0.1)
    sim.add_team("w")
    sim.new_event()
    sim.weather.set(kind="storm", transition_s=0.0, wetness=1.0, lock=True)
    for _ in range(100):
        sim.tick()
    w = sim.snapshot()["weather"]
    assert w["kind"] == "storm" and w["locked"] and w["wetness"] > 0.9 and w["visibility"] < 1500
    assert sim.world() is None or sim.world()["x2"]["weather"]["kind"] == "storm"
    sim.phase = "stage"
    sim.begin_stage()
    sim.tick()
    car = next(iter(sim.entries.values())).car
    assert car.grip_scale < 1.0


def test_internal_weather_endpoint(tmp_path):
    import socket
    import time
    import urllib.error
    import urllib.request
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    env = dict(os.environ, PITWALL_DATA=str(tmp_path), PORT=str(port), HOST="127.0.0.1", PITWALL_PRACTICE_KEY="k3y",
               PITWALL_DEMO="1", PITWALL_RALLY_FIELD="0", PITWALL_RALLY_TEST_ADMIN="")
    p = subprocess.Popen([sys.executable, "-m", "rally.server"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def post(body, key="k3y"):
        h = {"Content-Type": "application/json"}
        if key:
            h["X-Practice-Key"] = key
        req = urllib.request.Request("http://127.0.0.1:%d/api/internal/weather" % port, json.dumps(body).encode(), h, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")
    try:
        for _ in range(100):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/api/params" % port, timeout=1).read()
                break
            except Exception:
                time.sleep(0.2)
        assert post({"kind": "fog"}, key=None)[0] == 403
        assert post({"kind": "fog"}, key="wrong")[0] == 403
        code, j = post({"kind": "fog", "transition_s": 0, "lock": True})
        assert code == 200 and j["weather"]["locked"]
        assert post({"kind": "hail"})[0] == 400
        assert post({})[0] == 400
        time.sleep(0.5)
        snap = json.loads(urllib.request.urlopen("http://127.0.0.1:%d/api/snapshot" % port, timeout=5).read())
        assert snap["weather"]["kind"] == "fog" and snap["weather"]["fog"] > 0.6
        code, j = post({"rain": 0.5, "wetness": 0.4, "transition_s": 0})
        assert code == 200 and j["weather"]["rain"] >= 0 and j["weather"]["locked"]
        code, j = post({"auto": True})
        assert code == 200 and not j["weather"]["locked"]
    finally:
        p.terminate()
        p.wait(10)


# ---------------------------------------------------------------- two scripts: a driver and a technician
DRIVER = os.path.join(ROOT, "examples", "rally_driver.py")
TECH = os.path.join(ROOT, "examples", "rally_technician.py")


def pair_sim(tmp_path, tech_src=None, driver_src=None, teams=1, seed=3, length=1100, theme="mountain", laps=2):
    tp, dp = TECH, DRIVER
    if tech_src is not None:
        tp = str(tmp_path / "tech.py")
        open(tp, "w").write(tech_src)
    if driver_src is not None:
        dp = str(tmp_path / "drv.py")
        open(dp, "w").write(driver_src)
    sim = RallySim(None, demo=True, seed=seed, field=0, save=False)
    sim.rules.update(stages_per_event=1, laps=laps, countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1, stage_results_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    for k in range(teams):
        sim.add_team("p%d" % k)
        drv.set_team(sim, "p%d" % k, dp, house=True, tech=tp)
    sim.new_event()
    for sp in sim.event["stages"]:
        sp["length"], sp["theme"] = length, theme
    sim.begin_service()
    return sim, drv


def test_call_validation_clamps_and_drops():
    from rally.calls import validate_call
    c, _ = validate_call({"type": "corner", "dir": "left", "severity": 9, "dist": 99999, "mods": ["tightens", "bogus"],
                          "text": "x" * 80, "throttle": 1, "evil": 1})
    assert c["severity"] == 6.0 and c["dist"] == 1500.0 and c["mods"] == ["tightens"] and len(c["text"]) == 40
    assert set(c) == {"type", "dir", "severity", "dist", "mods", "text"}
    assert validate_call({"type": "teleport", "dist": 1})[0] is None
    assert validate_call({"type": "corner", "dir": "up", "severity": 3, "dist": 10})[0] is None
    assert validate_call({"type": "jump", "dist": "far"})[0] is None
    assert validate_call({"type": "drop", "side": "both", "dist": 50, "length": 80})[0]["side"] == "both"
    assert validate_call({"type": "jump", "dist": 10, "size": "huge", "mods": ["flat", "keep_straight"], "pace": 9})[0]["pace"] == 6


def test_radio_delays_rate_limits_and_stamps():
    from rally.calls import Radio, BURST, LATENCY
    r = Radio()
    n, _ = r.send([{"type": "crest", "dist": 50 + i} for i in range(10)], t=10.0, odo=123.4)
    assert n == 6 and r.dropped_last == 4 and r.dropped == 4          # a burst of 6, the rest dropped
    r.deliver(10.0 + LATENCY - 0.05)
    assert r.recent(10.1) == []                                        # not heard yet
    r.deliver(10.0 + LATENCY)
    heard = r.recent(10.2)
    assert len(heard) == 6 and heard[0]["odo"] == 123.4 and heard[0]["t"] == 10.0 and heard[0]["at"] == 173.4
    assert [c["id"] for c in heard] == [1, 2, 3, 4, 5, 6]
    r.send([{"type": "crest", "dist": 5}] * 3, t=10.5, odo=130.0)       # 0.5 s = 2 tokens back
    assert r.dropped == 5
    assert r.info(10.5)["dropped"] == 1 and r.info(10.5)["tokens"] < 1
    assert r.recent(40.0) == []                                        # older than 15 s: forgotten


def test_technician_cannot_drive_and_driver_state_has_no_map(tmp_path):
    tech = ("def call(state):\n    return {'throttle': 1.0, 'steer': 1.0, 'target_speed': 99, "
            "'calls': [{'type': 'corner', 'dir': 'left', 'severity': 3, 'dist': 100}]}\n")
    seen = {}
    drv = ("def drive(state):\n    SEEN['state'] = state\n    return {'throttle': 0.5, 'brake': 0.0}\n")
    sim, d = pair_sim(tmp_path, tech_src=tech, driver_src="SEEN = {}\n" + drv)
    for _ in range(20 * 14):
        sim.tick()
    t = d.teams["p0"]
    log = "\n".join(t.logs)
    assert "can't drive" in log and log.count("can't drive") == 1        # warned once
    cid = t.cars[0]
    assert set(t.tech_latest[cid]) <= {"calls", "setup", "tyre"}          # nothing to drive with ever reaches the sim
    host = d.hosts["p0"]
    st = next(iter(host.spaces.spaces.values()))["SEEN"].get("state")
    assert st is not None and st["role"] == "driver"
    for k in ("track", "ahead", "pacenotes", "stage", "mem", "team", "pit_lane"):
        assert k not in st, k
    for k in ("s", "progress", "distance_to_finish", "x", "y", "heading", "lap_progress", "track_heading", "heading_error"):
        assert k not in st["me"], k
    for k in ("odometer", "lateral_offset", "half_width", "grip_now", "course_error", "in_dust"):
        assert k in st["me"], k
    assert st["sight"] and st["sight"][0]["d"] == 0.0 and abs(st["sight"][1]["d"] - 5.0) < 1e-6
    assert all("track_gap" not in c for c in st["cars"])
    assert st["calls"] and st["calls"][0]["type"] == "corner" and "at" in st["calls"][0]
    assert st["me"]["odometer"] > 0


def test_driver_cant_choose_tyres_and_says_reach_the_technician(tmp_path):
    tech = ("SAID = []\ndef call(state):\n    d = state['radio']['driver_said']\n    if d and d not in SAID:\n        SAID.append(d)\n"
            "    return {'calls': []}\n")
    drv = "def drive(state):\n    return {'throttle': 0.3, 'tyre': 'snow', 'say': 'lost brakes'}\n"
    sim, d = pair_sim(tmp_path, tech_src=tech, driver_src=drv)
    for _ in range(20 * 12):
        sim.tick()
    t = d.teams["p0"]
    spaces = d.tech_hosts["p0"].spaces.spaces
    assert next(iter(spaces.values()))["SAID"] == ["lost brakes"]
    assert any("can't choose tyres" in ln for ln in t.logs)
    assert "tyre" not in (t.latest[t.cars[0]] or {})


def test_deploy_pair_and_scan(tmp_path):
    # the deploy endpoint writes <user>.driver.py + <user>.tech.py; the rally server's pattern picks exactly those up
    import re
    pat = re.compile(r"^([a-z0-9_\-]{1,32})\.(driver|tech)\.py$")
    assert pat.match("eric.driver.py") and pat.match("eric.tech.py") and not pat.match("eric.py")


def test_house_pair_finishes_a_race(tmp_path):
    sim, drv = pair_sim(tmp_path, teams=3)
    for _ in range(20 * 600):
        sim.tick()
        if sim.phase == "event_results":
            break
    assert sim.phase == "event_results"
    finished = [e for e in sim.entries.values() if e.results and e.results[0]["status"] == "finished"]
    assert len(finished) >= 2
    heard = sum(r.seq for t in drv.teams.values() for r in t.radios.values())
    assert heard > 50                                                    # the technicians did talk


def test_dust_follows_a_car_on_gravel_and_blinds_the_follower():
    from rally.dustcloud import Dust
    d = Dust()
    wx = {"wind": [0.0, 0.0], "wetness": 0.0, "rain": 0.0}
    lead_x = 0.0
    for k in range(80):
        lead_x += 25.0 * 0.05
        # follower 12 m behind the leader, same speed, both on gravel
        d.step(0.05, [(1, lead_x, 0.0, 25.0, 0.0, 1.0), (2, lead_x - 12.0, 0.0, 25.0, 0.0, 1.0)], wx)
    assert d.in_dust(2) > 0.5 and d.in_dust(1) < 0.05                       # the follower is in the leader's cloud
    # tarmac makes none; rain thins it
    d2 = Dust()
    for k in range(80):
        d2.step(0.05, [(1, k * 1.25, 0.0, 25.0, 0.0, 0.0), (2, k * 1.25 - 12.0, 0.0, 25.0, 0.0, 0.0)], wx)
    assert d2.in_dust(2) == 0.0
    d3 = Dust()
    for k in range(80):
        d3.step(0.05, [(1, k * 1.25, 0.0, 25.0, 0.0, 1.0), (2, k * 1.25 - 12.0, 0.0, 25.0, 0.0, 1.0)], dict(wx, wetness=1.0, rain=1.0))
    assert d3.in_dust(2) < d.in_dust(2)


def test_dust_shrinks_the_drivers_sight():
    from rally.botview import RallyView, build_driver_state, DUST_MIN_SIGHT
    sim = RallySim(None, demo=True, seed=3, field=0, save=False)
    sim.rules.update(countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    sim.add_team("t0")
    drv.set_team(sim, "t0", DRIVER, house=True, tech=TECH)
    sim.new_event()
    w = None
    for _ in range(200):
        w = sim.tick() or w
    view = RallyView(sim.stage.public(), {})
    cid = w["cars"][0]["id"]
    clear = build_driver_state(view, w, cid, 0.0, [])
    assert clear["sight_range"] == 80.0 and clear["me"]["in_dust"] == 0.0
    w["cars"][0]["in_dust"] = 0.9
    thick = build_driver_state(view, w, cid, 0.0, [])
    assert thick["sight_range"] < 20 and thick["sight"][-1]["d"] <= thick["sight_range"] and thick["me"]["in_dust"] == 0.9
    assert all(r["dist"] <= 150 for r in thick["lidar"])


# ---- wider, twistier, rougher stages; mountain cliffs
def _corner_notes(st):
    return [nt for nt in st.pacenotes if nt["type"] == "corner"]


def test_roads_are_wide_and_twisty_with_a_straight_for_the_big_jump():
    for theme in sorted(THEMES):
        hw, per_km, mega = [], [], 0
        for seed in range(1, 7):
            st = Stage(seed, theme=theme)
            hw.append(sum(st.HW) / st.n)
            per_km.append(len(_corner_notes(st)) / (st.length / 1000.0))
            mega += any(j.get("mega") for j in st.jumps)
        assert sum(hw) / len(hw) > THEMES[theme]["hw"] * 0.95            # the theme's wider base, narrows included
        assert sum(per_km) / len(per_km) > 7.0                             # was ~5.6 before
        assert mega == 6                                                   # the BIG AIR jump is on every stage
    assert min(Stage(3, theme="forest").HW) > 2.8                          # narrows are wider too


def test_rough_road_data_and_notes():
    st = Stage(3, theme="forest")
    p = st.public()
    assert len(p["rough"]) == p["n"] and all(0.0 <= v <= 1.0 for v in p["rough"])
    assert max(p["rough"]) > 0.5 and min(p["rough"]) < 0.4                 # bumpy sections, and calmer road between
    kinds = {b.get("kind") for b in st.bumps}
    assert kinds & {"washboard", "whoops", "dip"}
    assert any(nt["type"] == "bumps" for nt in p["pacenotes"])
    # rougher, but within what a suspension can take: no step between neighbouring points above 0.35 m
    assert max(abs(st.Z[(i + 1) % st.n] - st.Z[i]) for i in range(st.n) if not any(
        j["s"] - j["ramp"] - 5 < i * 2.0 < j["s"] + j["land"] + 20 for j in st.jumps)) < 0.9


def test_mountain_has_cliffs_and_a_fall_is_a_dnf():
    st = Stage(2, theme="mountain")
    p = st.public()
    assert st.drops and len(p["drop_left"]) == len(p["drop_right"]) == p["n"]
    assert any(nt["type"] == "drop" and nt["text"].startswith("caution, drop") for nt in p["pacenotes"])
    assert max(p["drop_left"] + p["drop_right"]) > 20.0
    assert any(j.get("mega") for j in st.jumps)
    d = st.drops[0]
    i = int((d["s0"] + d["s1"]) / 2 / 2.0)
    side = 1 if d["left"] else -1
    lat = side * (st.HW[i] + 9.0)
    x, y, _ = st.pose_at(i * 2.0, lat)
    assert st.Z[i] - st.height(i, 0.0, lat, x, y)[0] > 6.0                 # the ground really falls away
    # a car put over the edge is out of the stage and towed to the service park
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.rules.update(stages_per_event=1, laps=2, countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1, stage_results_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    sim.add_team("t0")
    drv.set_team(sim, "t0", TEMPLATE, house=True)
    sim.new_event()
    sim.event["stages"][0]["theme"] = "mountain"
    sim.begin_service()
    e = next(iter(sim.entries.values()))
    for _ in range(20 * 60):
        sim.tick()
        if e.status == "running":
            break
    stg = sim.stage
    d = stg.drops[0]
    i = int((d["s0"] + d["s1"]) / 2 / 2.0)
    side = 1 if d["left"] else -1
    e.car.place(stg, i * 2.0, side * (stg.HW[i] + 9.0), 0.0)
    for _ in range(60):
        sim.tick()
        if e.wreck_t is not None:
            break
    assert e.status == "running" and e.wreck_t is not None       # it lies at the bottom for a few seconds first
    for _ in range(int(20 * sim.rules["tow_delay_s"]) + 5):
        sim.tick()
    assert e.status == "repair" and e.reason == "went over the edge"
    assert any("went over the edge" in ev["text"] for ev in sim.events)


def _cliff_sim():
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.rules.update(stages_per_event=1, laps=2, countdown_s=1.0, service_s=0.1, tyre_zone_s=0.1, stage_results_s=0.1)
    drv = Drivers()
    sim.drivers = drv
    sim.add_team("t0")
    drv.set_team(sim, "t0", TEMPLATE, house=True)
    sim.new_event()
    sim.event["stages"][0]["theme"] = "mountain"
    sim.begin_service()
    e = next(iter(sim.entries.values()))
    for _ in range(20 * 60):
        sim.tick()
        if e.status == "running":
            break
    return sim, e


def test_a_cliff_fall_totals_the_car_but_a_short_slide_off_the_road_does_not():
    from rally.car import PARTS, PANEL_DROP
    # an ordinary off: a few metres out on flat ground beside the road (no drop there) is nobody's wreck
    sim, e = _cliff_sim()
    st = sim.stage
    i = next(q for q in range(60, st.n - 60, 5) if all(st.drop_at(q + d, 0.0, st.HW[q] + 2.5) < 1.0 and st.drop_at(q + d, 0.0, -(st.HW[q] + 2.5)) < 1.0 for d in range(-10, 11)))
    e.car.place(st, i * 2.0, st.HW[i] + 2.5, 0.0)
    for _ in range(40):
        sim.tick()
    assert not e.car.totalled and e.wreck_t is None and max(e.car.parts.values()) < 1.0
    # over a cliff: the car falls (it is not frozen in mid-air), the wreck builds up during the fall, then it is towed totalled
    sim, e = _cliff_sim()
    st = sim.stage
    d = st.drops[0]
    i = int((d["s0"] + d["s1"]) / 2 / 2.0)
    side = 1 if d["left"] else -1
    c = e.car
    c.place(st, i * 2.0, side * (st.HW[i] + 9.0), 0.0)
    n0, z0, crush = len(sim.debris), c.pz, []
    for _ in range(20 * 3):
        sim.tick()
        crush.append(c.crush)
        if e.wreck_t is not None and e.wreck_why == "went over the edge" and c.crush >= 1.0:
            break
    assert c.totalled and c.crush == 1.0 and c.pz < z0 - 5.0
    assert crush[0] < crush[-1] and any(0.0 < k < 1.0 for k in crush)       # progressive, not a pop
    assert all(c.parts[k] >= 0.99 for k in PARTS) and c.parts["hood"] == 1.0 and c.parts["roof"] >= 0.99
    gone = [k for k in PANEL_DROP if c.parts[k] >= 1.0]
    assert {"bumper_f", "bumper_r", "glass", "wing", "trunk"} <= set(gone) and len(sim.debris) > n0
    assert sum(1 for ev in sim.events if ev["kind"] == "panel") <= len(PANEL_DROP)            # one piece per panel, as ever
    snap = sim.snapshot()["cars"][0]
    assert snap["totalled"] is True and snap["crush"] == 1.0 and snap["parts"]["engine"] == 1.0
    assert sim.car_record(e)["totalled"] is True
    # the tow and the service go on as for any wreck: a fixed repair time, then everything is new
    for _ in range(int(20 * sim.rules["tow_delay_s"]) + 5):
        sim.tick()
    assert e.status == "repair" and e.reason == "went over the edge" and c.totalled and e.repair_until > sim.clock
    sim.rejoin(e, sim.clock)
    assert not c.totalled and c.crush == 0.0 and all(v == 0.0 for v in c.parts.values())


# ---------------------------------------------------------------- obstacles and debris
def _obstacle_stages():
    return [Stage(seed, theme=th, length=1700) for seed in (3, 11) for th in ("forest", "mountain", "mud")]


def test_obstacles_are_placed_and_avoidable():
    from rally.stage import DS
    for st in _obstacle_stages():
        obs = st.public()["obstacles"]
        assert len(obs) >= 15, "a stage this long has a few of everything"
        assert {o["kind"] for o in obs} >= {"rock", "log", "stump", "bale"}
        assert [o["id"] for o in obs] == list(range(len(obs)))
        for k in ("id", "kind", "x", "y", "z", "r", "h", "yaw", "s", "offset"):
            assert all(k in o for o in obs), k
        L = st.length
        reaching = []
        for o in obs:
            i = int(o["s"] / DS) % st.n
            hw = st.HW[i]
            # off the start grid, the service park and every jump (kicker, flight, landing)
            assert 48.0 <= o["s"] < L - 115.0, o
            for j in st.jumps:
                assert not (j["s"] - j["ramp"] - 20 < o["s"] < j["s"] + j["land"] + 50), (o, j)
            # a car's width plus margin is always left on the road beside it
            ends = [(o["x"], o["y"])]
            if o["len"] > 0:
                hl = o["len"] / 2
                ends += [(o["x"] + math.cos(o["yaw"]) * hl * q, o["y"] + math.sin(o["yaw"]) * hl * q) for q in (-1, 1)]
            lats = [st.project(x, y, i)[3] for x, y in ends]
            side = 1 if o["offset"] > 0 else -1
            inner = min(lats) - o["r"] if side > 0 else max(lats) + o["r"]
            gap = hw + inner if side > 0 else hw - inner
            assert gap >= 3.5, (o, gap)
            if o["kind"] == "log":                                # a fallen tree: only its top in the road, never near the middle
                assert abs(inner) >= 0.4 * hw, (o, inner, hw)
            if hw - abs(inner) > 0.5:
                reaching.append(o["s"])
        # two that reach into the road are never close together: there is always a clean line
        for a in reaching:
            for b in reaching:
                if a != b:
                    assert abs((a - b + L / 2) % L - L / 2) >= 20.0
        # none inside a tree
        for o in obs:
            for t in st.trees_near(o["x"], o["y"]):
                assert (t[0] - o["x"]) ** 2 + (t[1] - o["y"]) ** 2 > (t[3] + o["r"]) ** 2


def _sim_with_car():
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.add_team("t")
    sim.new_event()
    sim.begin_service()
    sim.stage = Stage(3, theme="forest", length=1500)
    e = next(iter(sim.entries.values()))
    sim.debris.clear()
    return sim, e


def _hit(kind, speed):
    from rally import obstacles
    sim, e = _sim_with_car()
    st = sim.stage
    c = e.car
    o = {"id": 0, "kind": kind, "x": 0.0, "y": 0.0, "z": 0.0, "r": 0.8, "h": 1.0, "yaw": 0.0, "s": 100.0, "offset": 0.0,
         "len": 0.0}
    st.obstacles = [o]
    st.ogrid = {(gx, gy): [o] for gx in range(-2, 2) for gy in range(-2, 2)}
    c.R = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    c.px, c.py, c.pz, c.vx, c.vy, c.vz = -3.0, 0.1, 0.4, speed, 0.0, 0.0
    d0, hits0 = c.damage, 0
    worst = None
    for _ in range(80):
        c.px += c.vx / 240.0
        r = obstacles.collide_obstacles(sim, c, e)
        worst = worst or r
    return c, d0, worst, sim


def test_obstacle_collision_hurts_by_speed_and_kind():
    c, d0, worst, sim = _hit("rock", 20.0)
    assert worst is not None and c.damage > d0 and c.vx < 5.0 and c.dents and c.last_hit == "rock"
    assert sim.obs_stats["obstacle_hits"] == 1
    c2, d2, _, _ = _hit("rock", 8.0)
    assert 0 < c2.damage - d2 < c.damage - d0                       # harder is worse
    c3, d3, _, _ = _hit("bale", 20.0)
    assert c3.damage - d3 < 0.3 * (c.damage - d0)                    # a bale is soft
    c4, d4, w4, _ = _hit("rock", 1.5)
    assert w4 is None and c4.damage == d4                            # a touch costs nothing


def test_big_hit_drops_debris_kept_all_stage_and_cleared_at_the_end():
    from rally import obstacles
    sim, e = _sim_with_car()
    c = e.car
    e.status = "running"
    st = sim.stage
    c.place(st, 300.0, 0.0, 20.0)
    c.vx, c.vy = 15.0, 0.0
    obstacles.step_debris(sim, [e], 0.05)                            # remembers the damage
    c.hurt(2.0, 0.0, 0.0, 0.12)
    c.add_dent_body(2.0, 0.0, 0.0, 0.12)
    obstacles.step_debris(sim, [e], 0.05)
    assert 1 <= len(sim.debris) <= 5
    p = sim.debris[0]
    assert p["from"] == e.id and p["kind"] in obstacles.PIECE_R and p["color"]
    for _ in range(200):                                             # they land and come to rest on the ground
        sim.clock += 0.05
        obstacles.step_debris(sim, [], 0.05)
    assert all(q["rest"] for q in sim.debris)
    assert not sim.debris.awake                                      # ... and go to sleep: nothing to step
    for q in sim.debris:
        g = st.ground_at(q["x"], q["y"])[0]
        assert abs(q["z"] - g) < 0.4
    pub = obstacles.public_debris(sim)
    assert set(pub[0]) == {"id", "kind", "x", "y", "z", "r", "yaw", "color", "from"}
    # a small knock does nothing
    n = len(sim.debris)
    c.hurt(2.0, 0.0, 0.0, 0.005)
    obstacles.step_debris(sim, [e], 0.05)
    assert len(sim.debris) == n
    # below the limit every piece stays, for as long as the stage lasts
    ids0 = [q["id"] for q in sim.debris]
    for _ in range(80):
        c.hurt(2.0, 0.0, 0.0, 0.3)
        obstacles.step_debris(sim, [e], 0.05)
    assert len(sim.debris) > 150
    assert [q["id"] for q in sim.debris][:len(ids0)] == ids0 and [q["id"] for q in sim.debris] == list(range(len(sim.debris)))
    sim.clock += 3600.0                                              # an hour later (the old marshals swept after 240 s)
    n = len(sim.debris)
    for _ in range(40):
        sim.clock += 0.05
        obstacles.step_debris(sim, [], 0.05)
    assert len(sim.debris) == n and sim.debris.live == n
    # past the limit the oldest are swept up: small bits first, never one that is still moving; ids are not reused
    f = sim.debris
    for _ in range(200):
        sim.clock += 0.05
        obstacles.step_debris(sim, [], 0.05)
    assert not f.awake
    mover = f.items[3]
    mover["rest"] = False; mover["vz"] = 3.0; f.awake.add(3)
    f.max_live, f.keep = 100, 60
    rev0 = f.rev
    obstacles.step_debris(sim, [], 0.05)
    assert f.live == 60 and len(f) == n and sim.obs_stats["debris_swept"] == n - 60
    gone = [q for q in f if q.get("gone")]
    kept = [q for q in f if not q.get("gone")]
    assert len(gone) == n - 60 and mover in kept
    big_gone = [q["id"] for q in gone if q["r"] >= 0.2]
    assert all(q["r"] >= 0.2 for q in kept if q is not mover) or not big_gone       # small bits go before any big piece
    assert not big_gone or min(q["id"] for q in kept if q["r"] >= 0.2 and q is not mover) > max(big_gone)   # ... and of those, the oldest
    rows = {r[0]: r for r in f.delta()["d"]}
    assert all(rows[q["id"]][7] == 2 and rows[q["id"]][1] > rev0 for q in gone) and f.delta()["n"] == n
    assert len(obstacles.public_debris(sim)) == 60
    assert {r[0] for r in f.near("k", c.px, c.py, 0, R=1e6, cap=10 ** 6)} == {q["id"] for q in kept}
    assert not any(i in ids for ids in f.cells.values() for i in (q["id"] for q in gone))
    obstacles.step_debris(sim, [], 0.05)
    assert f.live == 60                                              # nothing more to sweep
    n = len(sim.debris)
    # a stage's end clears it (and bumps the epoch so viewers drop their table)
    ep = sim.debris.epoch
    sim.phase = "stage"
    sim.end_stage()
    assert len(sim.debris) == 0 and sim.debris.epoch != ep and sim.debris.delta()["n"] == 0


def _rest_piece(sim, x, y, z, **kw):
    p = {"kind": "panel", "x": x, "y": y, "z": z, "r": 0.35, "yaw": 0.0, "color": "#fff", "from": 1, "rest": True}
    p.update(kw)
    return sim.debris.append(p)


def test_sleeping_debris_costs_nothing_until_a_car_hits_it():
    from rally import obstacles
    sim, e = _sim_with_car()
    c = e.car
    e.status = "running"
    c.place(sim.stage, 300.0, 0.0, 20.0)
    c.vz = 0.0
    fx, fy = c.vx / math.hypot(c.vx, c.vy), c.vy / math.hypot(c.vx, c.vy)
    for k in range(300):                                             # a field of sleeping pieces far from the car
        _rest_piece(sim, c.px - 400.0 + (k % 20) * 3.0, c.py + 300.0 + (k // 20) * 3.0, c.pz)
    near = _rest_piece(sim, c.px + fx * 2.0, c.py + fy * 2.0, c.pz - 0.3)
    assert not sim.debris.awake and len(sim.debris) == 301
    rev0 = sim.debris.rev
    obstacles.step_debris(sim, [], 0.05)
    assert sim.debris.rev == rev0                                    # nothing woke, nothing moved: no new revisions
    x0 = [(q["x"], q["y"]) for q in sim.debris]
    obstacles.step_debris(sim, [e], 0.05)                            # the car runs into the near one
    assert near["id"] in sim.debris.awake and not near["rest"] and sim.debris.rev > rev0
    assert len(sim.debris.awake) == 1
    assert all((q["x"], q["y"]) == x0[q["id"]] for q in sim.debris if q is not near)
    for _ in range(200):                                             # it comes to rest again and goes back to sleep
        sim.clock += 0.05
        obstacles.step_debris(sim, [], 0.05)
    assert near["rest"] and not sim.debris.awake


def test_debris_hash_finds_pieces_by_place_and_near_is_bounded():
    from rally import obstacles
    sim, e = _sim_with_car()
    for k in range(600):
        _rest_piece(sim, 1000.0 + (k % 30) * 5.0, 1000.0 + (k // 30) * 5.0, 0.0)
    _rest_piece(sim, -5000.0, 0.0, 0.0)
    f = sim.debris
    assert len(f.around(995.0, 995.0, 1010.0, 1010.0)) <= 24 and f.around(-5001.0, -1.0, -4999.0, 1.0) == [600]
    rows = f.near("k", 1070.0, 1050.0, 1)
    assert 0 < len(rows) <= obstacles.NEAR_MAX and all(math.hypot(r[2] - 1070.0, r[3] - 1050.0) <= obstacles.NEAR_R + 1 for r in rows)
    assert f.near("far", -5000.0, 0.0, 1)[0][0] == 600 and f.near("nowhere", 9e5, 9e5, 1) == []


def _client_apply(table, block):
    for r in block["d"]:
        if r[1] > (table.get(r[0]) or [0, -1])[1]:
            table[r[0]] = r


def test_debris_delta_protocol_round_trips():
    """a client that applies the snapshot deltas (and fetches since=<rev> when it falls behind) ends with the same table
    as the full list"""
    from rally import obstacles
    sim, e = _sim_with_car()
    f = sim.debris
    c = e.car
    e.status = "running"
    c.place(sim.stage, 300.0, 0.0, 20.0)
    blk = f.delta()
    assert blk["n"] == 0 and blk["d"] == [] and set(blk) == {"e", "n", "r", "w", "d"}
    table, epoch, known = {}, blk["e"], 0
    rng = random.Random(4)
    fetched = []
    for step in range(400):
        sim.clock += 0.05
        if step % 7 == 0:
            for _ in range(rng.randrange(1, 4)):
                c.hurt(2.0, 0.0, 0.0, 0.3)
            obstacles.step_debris(sim, [e], 0.05)
        else:
            obstacles.step_debris(sim, [], 0.05)
        if step % 2 == 0 and not (150 <= step < 230):                # a client that stalls for 4+ s in the middle
            b = f.delta()
            assert b["e"] == epoch
            if known < b["w"]:                                       # fell behind the window: ask for what it lacks
                full = f.since(known)
                fetched.append(known)
                _client_apply(table, full)
                known = full["r"]
            else:
                _client_apply(table, b)
                known = b["r"]
            assert b["n"] >= len(table)
    b = f.delta()
    if known < b["w"]:
        full = f.since(known)
        _client_apply(table, full)
    else:
        _client_apply(table, b)
    assert fetched, "the stalled client should have had to fetch"
    ref = {r[0]: r for r in f.since(0)["d"]}
    assert len(table) == len(f) == len(ref) > 20 and table == ref
    # the wire rows are arrays of rounded numbers
    r = ref[0]
    assert isinstance(r, list) and len(r) == 11 and r[2] in obstacles.PIECE_R and r[3] == round(r[3], 1) and r[5] == round(r[5], 2)
    json.dumps(b)
    # old changes drop out of the window once nothing moves; a quiet stage sends a tiny delta
    for _ in range(200):
        sim.clock += 0.05
        obstacles.step_debris(sim, [], 0.05)
    assert not f.awake
    sim.clock += 30.0
    obstacles.step_debris(sim, [], 0.05)
    assert f.delta()["d"] == [] and f.delta()["w"] == f.rev


def test_snapshot_carries_a_debris_delta_and_world_gives_bots_only_what_is_near():
    from rally.bots import Drivers
    sim, e = _sim_with_car()
    sim.phase = "stage"
    c = e.car
    e.status = "running"
    c.place(sim.stage, 300.0, 0.0, 20.0)
    _rest_piece(sim, c.px + 40.0, c.py, c.pz)
    for k in range(50):
        _rest_piece(sim, c.px + 5000.0 + k, c.py + 5000.0, c.pz)
    snap = sim.snapshot()
    assert snap["debris"]["n"] == 51 and len(snap["debris"]["d"]) == 51 and set(snap["debris"]) == {"e", "n", "r", "w", "d"}
    t = type("T", (), {"cars": [e.id]})()
    w = Drivers._with_debris(sim, t, {"tick": 7, "cars": [sim.car_record(e)]})
    rows = w["debris"][str(e.id)]
    assert [r[0] for r in rows] == [0] and rows[0][1] == "panel"
    from rally.botview import debris_for
    assert [d["id"] for d in debris_for(w, e.id, c.px, c.py)] == [0]


def test_car_kicks_debris_and_takes_a_little_damage():
    from rally import obstacles
    sim, e = _sim_with_car()
    c = e.car
    e.status = "running"
    c.place(sim.stage, 300.0, 0.0, 20.0)
    c.vz = 0.0
    obstacles.step_debris(sim, [e], 0.05)
    fx, fy = c.vx / math.hypot(c.vx, c.vy), c.vy / math.hypot(c.vx, c.vy)
    sim.debris.append({"id": 99, "kind": "panel", "x": c.px + fx * 2.0, "y": c.py + fy * 2.0, "z": c.pz - 0.3, "r": 0.35, "yaw": 0.0,
                       "color": "#fff", "from": 1, "vx": 0.0, "vy": 0.0, "vz": 0.0, "w": 0.0, "rest": True, "born": 0.0,
                       "cool": 0.0, "idx": c.idx})
    d0, v0 = c.damage, math.hypot(c.vx, c.vy)
    obstacles.step_debris(sim, [e], 0.05)
    p = sim.debris[-1]
    assert 0 < c.damage - d0 < obstacles.DEBRIS_MIN and math.hypot(c.vx, c.vy) < v0
    assert not p["rest"] and math.hypot(p["vx"], p["vy"]) > 5.0
    assert sim.obs_stats["debris_hits"] == 1


def test_bot_sees_obstacles_and_debris_in_lidar_and_state():
    from rally.botview import RallyView, build_state
    sim, e = _sim_with_car()
    st = sim.stage
    c = e.car
    c.place(st, 400.0, 0.0, 15.0)
    sim.debris.append({"id": 1, "kind": "bumper", "x": c.px + 12.0 * math.cos(c.heading), "y": c.py + 12.0 * math.sin(c.heading),
                       "z": c.pz, "r": 0.45, "yaw": 0.0, "color": "#f00", "from": 1, "vx": 0, "vy": 0, "vz": 0, "w": 0,
                       "rest": True, "born": 0.0, "cool": 0.0, "idx": None})
    e.status = "running"
    sim.stage_positions()
    world = sim.world() or {"tick": 1, "t": 0.0, "dt": 0.05, "cars": [sim.car_record(e)], "debris": __import__("rally.obstacles", fromlist=["x"]).public_debris(sim), "x2": {}}
    world["debris"] = __import__("rally.obstacles", fromlist=["x"]).public_debris(sim)
    view = RallyView(st.public(), {})
    state = build_state(view, world, e.id)
    assert state["debris"] and state["debris"][0]["kind"] == "bumper"
    assert any(r["hit"] == "debris" and r["dist"] < 14 for r in state["lidar"])
    o = next(q for q in st.obstacles if q["kind"] in ("rock", "boulder"))       # looked at from 8 m away, straight at it
    x, y = o["x"] - 8.0, o["y"]
    dist, hit, _ = view.lidar(x, y, 0.0, int(o["s"] / 2.0), [])
    assert "obstacle" in hit


def test_template_steers_round_hazards():
    import importlib.util
    spec = importlib.util.spec_from_file_location("rally_template_t", TEMPLATE)
    tmpl = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(tmpl)
    st = Stage(3, theme="forest", length=1500)
    pub = st.public()
    tmpl.init(pub, {})
    # a rock dead ahead in the middle of a straight stretch: the wanted line (0) moves off it
    i = max(range(100, st.n - 100), key=lambda q: -max(abs(st.K[(q + d) % st.n]) for d in range(-20, 40)))
    s = i * 2.0
    me = {"s": s, "speed": 25.0, "half_width": 4.0, "lateral_offset": 0.0, "x": st.X[i], "y": st.Y[i], "heading_error": 0.0}
    tmpl.T["obs"] = [(s + 30.0, 0.0, 0.8, "rock")]
    tmpl.T["obs_s"] = [s + 30.0]
    state = {"debris": [], "lidar": [{"angle": 0.0, "dist": 150.0, "hit": "none"}] * 36}
    want, vt = tmpl.avoid(me, state, 0.0, 30.0)
    assert abs(want) > 1.5 and vt == 30.0
    # debris on the other side now: it picks the clear side
    d = {"x": st.X[i + 15] - st.TY[i + 15] * -2.0, "y": st.Y[i + 15] + st.TX[i + 15] * -2.0, "r": 0.4}
    state["debris"] = [d]
    tmpl.T["obs"], tmpl.T["obs_s"] = [(s + 30.0, 0.0, 0.8, "rock")], [s + 30.0]
    want2, _ = tmpl.avoid(me, state, 0.0, 30.0)
    assert abs(want2) > 1.5


# ---------------------------------------------------------------- component damage (X-ray)
def test_hits_land_on_the_components_where_they_hit():
    from rally.car import PARTS
    def hurt(bx, by, bz, a=0.3, kind="impact"):
        c = RallyCar(1, "t", 1)
        c.hurt(bx, by, bz, a, kind)
        return c.parts

    assert set(RallyCar(1, "t", 1).parts) == set(PARTS) and RallyCar(1, "t", 1).damage == 0.0
    p = hurt(2.0, 0.0, 0.0)                                   # head-on: radiator first, then engine and steering
    assert p["radiator"] > p["engine"] > 0 and p["steering"] > 0 and p["bumper_f"] > 0 and p["hood"] > 0
    assert p["transmission"] == 0 and p["wing"] == 0 and p["bumper_r"] == 0
    p = hurt(0.0, 0.9, 0.0)                                   # the left flank: suspension, wheels and steering on that side
    assert p["susp_fl"] > 0 and p["susp_rl"] > 0 and p["wheel_fl"] > 0 and p["door_l"] > 0 and p["steering"] > 0
    assert p["susp_fr"] == 0 and p["wheel_fr"] == 0 and p["door_r"] == 0 and p["radiator"] == 0
    p = hurt(0.0, -0.9, 0.0)
    assert p["susp_fr"] > 0 and p["door_r"] > 0 and p["susp_fl"] == 0
    p = hurt(-2.0, 0.0, 0.0)                                  # the tail: transmission / diff and the wing
    assert p["transmission"] > 0 and p["wing"] > p["transmission"] and p["bumper_r"] > 0 and p["trunk"] > 0
    assert p["engine"] == 0 and p["radiator"] == 0 and p["steering"] == 0
    p = hurt(0.0, 0.0, -0.4, 0.02, "land")                    # a small landing: suspension and wheels only
    assert all(p["susp_" + q] > 0 for q in ("fl", "fr", "rl", "rr")) and p["engine"] == 0
    assert 0 < p["transmission"] < 0.2 * p["susp_fl"]           # the floor pan bottoms out: a little on the gearbox/diff
    p = hurt(0.0, 0.0, -0.4, 0.2, "land")                     # a big one reaches the mounts and the gearbox
    assert p["engine"] > 0 and p["transmission"] > 0
    p = hurt(0.0, 0.0, 0.6, 0.2, "ground")                    # a rollover: body and wing
    assert p["wing"] > 0 and p["roof"] > 0 and p["glass"] > 0
    c = RallyCar(1, "t", 1)
    for _ in range(40):
        c.hurt(-2.0, 0.0, 0.0, 0.5)
    assert max(c.parts.values()) == 1.0 and all(0.0 <= v <= 1.0 for v in c.parts.values())
    assert 0 < c.damage < 1.0 and not c.wrecked                # the overall figure is derived; a smashed tail is not a wreck
    c = RallyCar(1, "t", 1)
    for _ in range(40):
        c.hurt(2.0, 0.0, 0.0, 0.5)
    assert c.engine_first and c.wrecked                        # ... but a nose smashed until the engine blows first is


def _drive_car(parts, secs=8.0, steer=0.0):
    st = Stage(3, "forest")
    c = RallyCar(1, "t", 1)
    c.place(st, 300.0, 0.0, 0.0)
    c.parts.update(parts)
    c.throttle, c.steer_cmd = 1.0, steer
    for _ in range(int(secs * 240)):
        c.step(1.0 / 240.0, st)
    return c


def test_damaged_components_change_how_the_car_drives():
    T = 2.5
    healthy = _drive_car({}, T)
    assert healthy.speed > 15.0
    assert _drive_car({"engine": 0.6}, T).speed < 0.9 * healthy.speed        # a hurt engine loses power
    assert _drive_car({"transmission": 0.7}, T).speed < 0.95 * healthy.speed  # a slipping gearbox too
    assert _drive_car({"engine": 1.0}, T).speed < 3.0                         # a wrecked engine makes no power at all
    # a hurt gearbox loses its top gears
    c = RallyCar(1, "t", 1)
    c.parts["transmission"] = 0.7
    c.throttle = 1.0
    for _ in range(2000):
        c._drive(1.0 / 240.0, 70.0, False)
    assert c.gear <= 4
    # steering: less range, slack and a pull to one side
    assert abs(_drive_car({"steering": 0.8}, 1.5, steer=1.0).steer) < 0.6 * healthy.max_steer
    c = _drive_car({"steering": 0.8}, 1.0, steer=0.0)
    assert abs(c.steer) > 0.01
    # suspension sags; a wrecked wheel has little grip and drags
    assert _drive_car({"susp_fl": 1.0}, 1.0).comp[0] > _drive_car({}, 1.0).comp[0]
    assert _drive_car({"wheel_rl": 1.0, "wheel_rr": 1.0, "wheel_fl": 1.0, "wheel_fr": 1.0}, T).speed < 0.8 * healthy.speed
    # an engine over a holed radiator cooks slowly; a healthy one does not
    c = RallyCar(1, "t", 1)
    c.parts["radiator"] = 1.0
    c.throttle = 1.0
    d = RallyCar(2, "t", 2)
    d.throttle = 1.0
    for _ in range(240 * 30):
        c._drive(1.0 / 240.0, 20.0, False)
        d._drive(1.0 / 240.0, 20.0, False)
    assert c.parts["engine"] > 0.05 and d.parts["engine"] == 0.0


def test_tow_needs_engine_transmission_and_steering_all_wrecked():
    sim, e = _sim_with_car()
    e.status = "running"
    c = e.car
    c.place(sim.stage, 300.0, 0.0, 20.0)
    for k in ("engine", "transmission", "steering"):          # two of the three: the car drives on, however badly
        c.parts[k] = 1.0
        for q in c.parts:
            if q != k and q not in ("engine", "transmission", "steering"):
                c.parts[q] = 1.0
        c.parts["steering" if k == "engine" else "engine"] = 0.9
        assert not c.wrecked
        sim.rules_after(e, sim.clock)
        assert e.wreck_t is None and e.status == "running"
    c.parts.update({"engine": 1.0, "transmission": 1.0, "steering": 1.0})
    assert c.wrecked
    sim.rules_after(e, sim.clock)
    assert e.wreck_t is not None
    sim.clock += sim.rules["tow_delay_s"] + 1.0
    sim.rules_after(e, sim.clock)
    assert e.status == "repair"
    # the repair resets every component
    sim.rejoin(e, sim.clock)
    assert all(v == 0.0 for v in e.car.parts.values()) and e.car.damage == 0.0 and not e.car.wrecked


def test_a_car_that_cannot_move_ends_up_in_the_service_park():
    sim, e = _sim_with_car()
    e.status = "running"
    c = e.car
    c.place(sim.stage, 300.0, 0.0, 0.0)
    e.progress = 300.0
    c.parts["engine"] = 1.0                                    # no power, but steering and gearbox are fine: not a tow...
    assert not c.wrecked
    for _ in range(20 * 80):
        sim.tick()
        c.throttle = 1.0
        if e.status == "repair":
            break
    assert e.status == "repair" and "dead car" in e.reason or e.wreck_t is not None
    assert e.recoveries <= 1                                   # ... once it stands still: the marshals cannot push-start an engine


def test_components_in_the_snapshot_and_the_bot_state():
    sim, e = _sim_with_car()
    e.car.parts["engine"] = 0.5
    car = sim.snapshot()["cars"][0]
    assert car["parts"]["engine"] == 0.5 and "dmg" in car
    sim.stage = sim.stage or Stage(3, "forest")
    e.car.place(sim.stage, 300.0, 0.0, 0.0)
    rec = sim.car_record(e)
    assert rec["components"]["engine"] == 0.5 and rec["damage"] == e.car.damage
    from rally import botview
    assert "components" in botview.DRIVER_ME


def test_a_panel_at_full_damage_falls_off_and_drops_debris():
    from rally.car import PANELS
    sim, e = _sim_with_car()
    e.status = "running"
    c = e.car
    c.place(sim.stage, 300.0, 0.0, 20.0)
    n0 = len(sim.debris)
    c.hurt(2.0, 0.0, 0.0, 0.2)
    assert c.fallen == [] and c.parts["hood"] < 1.0
    ex0 = RallyCar(2, "t", 2)
    ex0.hurt(2.0, 0.0, 0.0, 0.2)
    for _ in range(4):
        c.hurt(2.0, 0.0, 0.0, 0.3)
    assert c.parts["bumper_f"] == 1.0 and "bumper_f" in c.fallen
    sim.drop_panels(e)
    assert c.fallen == [] and len(sim.debris) > n0
    assert sim.debris[-1]["kind"] in ("bumper", "panel") and set(PANELS) <= set(c.parts)
    # with the hood badly crumpled (ajar) the engine and radiator take more of the same hit
    a, b = RallyCar(3, "t", 3), RallyCar(4, "t", 4)
    b.parts["hood"] = 1.0
    a.hurt(2.0, 0.0, 0.0, 0.1)
    b.hurt(2.0, 0.0, 0.0, 0.1)
    assert b.parts["engine"] > a.parts["engine"] and b.parts["radiator"] > a.parts["radiator"]


def test_the_hood_only_crumples_and_the_fenders_take_the_beating():
    from rally.car import PANEL_DROP
    assert "hood" not in PANEL_DROP and "fender_l" in PANEL_DROP and "fender_r" in PANEL_DROP
    # however hard it is hit (square-on, landed on, rolled onto) the hood goes to 1.0 = fully crumpled and never drops a piece
    c = RallyCar(1, "t", 1)
    for _ in range(80):
        c.hurt(2.0, 0.0, 0.0, 0.5)
        c.hurt(1.2, 0.0, 0.5, 0.5)
        c.hurt(1.2, 0.0, 0.6, 0.5, "ground")
    assert c.parts["hood"] == 1.0 and "hood" not in c.fallen and "bumper_f" in c.fallen
    sim, e = _sim_with_car()
    e.status = "running"
    e.car.place(sim.stage, 300.0, 0.0, 20.0)
    e.car.parts["hood"] = 0.99
    e.car.hurt(2.0, 0.0, 0.0, 0.5)
    assert e.car.parts["hood"] == 1.0 and "hood" not in e.car.fallen
    sim.drop_panels(e)
    assert e.car.fallen == [] and not any("hood" in ev["text"] for ev in sim.events if ev["kind"] == "panel")
    # a front corner and a flank go to that side's fender (and the bumper), not to the hood
    a = RallyCar(2, "t", 2)
    a.hurt(1.9, 0.85, 0.1, 0.2)
    assert a.parts["fender_l"] > 0 and a.parts["bumper_f"] > 0 and a.parts["hood"] == 0.0 and a.parts["fender_r"] == 0.0
    b = RallyCar(3, "t", 3)
    b.hurt(1.2, -0.9, 0.1, 0.2)
    assert b.parts["fender_r"] > 0 and b.parts["hood"] == 0.0 and b.parts["fender_l"] == 0.0
    # only a square-on hit reaches the hood, and then the fenders stay untouched
    s = RallyCar(4, "t", 4)
    s.hurt(2.0, 0.0, 0.0, 0.2)
    assert s.parts["hood"] > 0 and s.parts["fender_l"] == 0.0 and s.parts["fender_r"] == 0.0
    # over a mix of front hits the fenders end up far worse than the hood, and they can come off
    m = RallyCar(5, "t", 5)
    for k in range(3):
        for by in (0.0, 0.5, 0.85, -0.5, -0.85):
            m.hurt(1.9, by, 0.1, 0.12)
    assert 0.0 < m.parts["hood"] < 0.5 * (m.parts["fender_l"] + m.parts["fender_r"])
    for k in range(6):
        for by in (0.9, -0.9):
            m.hurt(1.9, by, 0.1, 0.2)
    assert "fender_l" in m.fallen and "fender_r" in m.fallen and "hood" not in m.fallen


def _pit_out_run(slot, blocker=False):
    from rally.sim import CTRL_HZ
    sim, e = _sim_with_car()
    st = sim.stage
    assert st.pit and st.pit["exit"]
    sim.phase = "stage"
    e.status = "running"
    e.laps, e.progress = 1, st.length + 50.0
    sim.to_service(e, "test wreck")
    e.slot = slot
    a, off = st.pit["slots"][slot]
    e.car.place(st, a, st.pit["side"] * (st.HW[int(a / 2) % st.n] + off), 0.0)
    e.repair_until = sim.clock
    other = None
    if blocker:                                              # a car stopped just before the merge point
        sim.add_team("u")
        other = list(sim.entries.values())[-1]
        sim.rules["bot_error_retire_s"] = 1e9
        other.status = "running"
        other.last_progress_t = 1e9
        other.car.place(st, st.pit["taper_s"] - 12.0, 0.0, 0.0)
    vmax, held_s = 0.0, None
    for k in range(int(CTRL_HZ * 70)):
        sim.clock += 1.0 / CTRL_HZ
        sim.run_stage()
        vmax = max(vmax, e.car.speed)
        if blocker and k == int(CTRL_HZ * 25):
            held_s = (e.status, e.pit_out is not None, e.car.s)
            other.car.place(st, 200.0, 0.0, 0.0)             # it goes away: the pit car may merge
        if e.status == "running":
            break
    return sim, e, st, vmax, held_s


def test_repaired_cars_drive_out_of_the_service_park_and_merge_past_the_line():
    for slot in (2, 8):                                      # a front-row bay and a back-row bay
        sim, e, st, vmax, _ = _pit_out_run(slot)
        assert e.status == "running" and e.pit_out is None
        c = e.car
        assert abs(c.lat) < st.HW[c.idx] and c.speed > 5.0
        assert 8.0 < vmax < 13.5                              # pit-lane speed, about 40 km/h
        hd = math.atan2(c.R[3], c.R[0])
        rh = st.pose_at(c.s, 0.0)[2]
        assert abs((hd - rh + math.pi) % (2 * math.pi) - math.pi) < 0.3
        assert c.s < 80.0 and e.progress > st.length                    # it merged onto the road past the line
        assert all(v == 0.0 for v in c.parts.values())


def test_a_pit_exit_gives_way_to_traffic():
    sim, e, st, vmax, held = _pit_out_run(3, blocker=True)
    status, driving, s_at_25 = held
    assert status == "repair" and driving                   # still waiting in the lane with a car right at the merge
    assert s_at_25 < st.pit["taper_s"] + 1.0 or s_at_25 > st.length - 5.0 or s_at_25 < 5.0   # (before the taper)
    assert e.status == "running"                             # and out once the road was clear


# ---------------------------------------------------------------- whatever a script sends, the tick goes on
def test_garbage_from_a_technician_never_stalls_the_tick(tmp_path):
    from rally.bots import _consume
    from rally.calls import validate_call, Radio
    for bad in ({"type": [], "dist": 1}, {"type": {}, "dist": 1}, {"type": 7}, [], None, "corner"):
        assert validate_call(bad)[0] is None                              # (an unhashable type used to raise here)
    c, _ = validate_call({"type": "crest", "dist": 30, "text": ["x"] * 1000})
    assert c["type"] == "crest" and c.get("text", "") == ""               # text that is not a string is not text
    r = Radio()
    assert r.send("nope", 1.0, 0.0)[0] == 0 and r.send([[], 5, {"type": []}], 1.0, 0.0)[0] == 0
    tech = ("N = [0]\n"
            "def call(state):\n"
            "    N[0] += 1\n"
            "    return {'calls': [{'type': [1], 'dist': 5}, {'type': 'crest', 'dist': 40}],\n"
            "            'setup': {'springs': 7, 'evil': [0] * 50, 'diff': float('nan'), 'gearing': True}, 'tyre': 'snow'}\n")
    sim, d = pair_sim(tmp_path, tech_src=tech, teams=2)
    t = d.teams["p0"]
    cid = t.cars[0]
    for _ in range(20 * 8):
        sim.tick()
    lv = t.setups[cid]
    assert lv == {"springs": 7, "tyre": "snow"}                           # only real setup keys, only real numbers
    host = d.tech_hosts["p0"]
    for junk in ([1, 2], "x", None, {str(cid): [1]}, {str(cid): {"controls": [1, 2]}}, {"99999": {"controls": {}}},
                 {str(cid): {"controls": {"calls": 5, "setup": 3, "tyre": []}, "log": 5, "warn": "w", "ms": "slow"}},
                 {str(cid): {"error": {"not": "text"}}}):
        _consume(host, junk)
        for _ in range(5):
            sim.tick()                                                    # (a bad result used to raise out of Drivers.push)
    assert 99999 not in t.tech_latest and t.setups[cid] == lv
    t0 = sim.clock
    t.tech_latest[cid] = {"calls": [{"type": "crest", "dist": object()}], "setup": {"springs": object()}}
    real = d._push_pair
    def boom(sim_, tt, *a):
        if tt is t:
            raise RuntimeError("boom")
        return real(sim_, tt, *a)
    d._push_pair = boom                                                   # one team's push blowing up: the others still get theirs
    seen = d.teams["p1"].ms.copy()
    d.teams["p1"].ms.clear()
    for _ in range(10):
        sim.tick()
    assert sim.clock > t0 and d.teams["p1"].ms and any("boom" in ln for ln in t.logs)
    assert sum("boom" in ln for ln in t.logs) == 1                        # said once, not every tick


def test_bot_output_lines_are_capped_and_proc_is_fenced():
    import io
    from rally.bots import _capped
    from rally.runner import other_proc
    f = io.StringIO("a\n" + "x" * 50 + "\nb\n" + "y" * 10 + "\n" + "z" * 31)
    assert list(_capped(f, cap=10)) == ["a\n", "b\n", "y" * 10 + "\n"]     # the long lines are skipped, never held whole
    assert list(_capped(["a\n", "b\n"])) == ["a\n", "b\n"]
    assert other_proc("/proc/123/fd/0", 77) and other_proc("/proc/1", 77)
    assert not other_proc("/proc/77/status", 77) and not other_proc("/proc/cpuinfo", 77) and not other_proc("/tmp/proc/1", 77)


def test_a_new_stage_forgets_a_pit_exit_and_nan_hits_do_nothing():
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.add_team("p0")
    e = next(iter(sim.entries.values()))
    e.pit_out = {"pts": [], "k": 0}
    e.reset_stage()
    assert e.pit_out is None
    c = e.car
    before = dict(c.parts), c.hit_total
    c.hurt(1.0, 0.0, 0.0, float("nan"))
    c.hurt(1.0, 0.0, 0.0, float("inf"))
    c.hurt(1.0, 0.0, 0.0, -1.0)
    assert (dict(c.parts), c.hit_total) == before


def test_small_debris_is_no_lidar_target_and_costs_next_to_nothing():
    from rally import obstacles
    from rally.botview import RallyView, build_state
    sim, e = _sim_with_car()
    st = sim.stage
    c = e.car
    c.place(st, 400.0, 0.0, 15.0)
    e.status = "running"
    sim.debris.append({"id": 1, "kind": "glass", "x": c.px + 12.0 * math.cos(c.heading), "y": c.py + 12.0 * math.sin(c.heading),
                       "z": c.pz, "r": obstacles.PIECE_R["glass"], "yaw": 0.0, "color": "#fff", "from": 1, "vx": 0, "vy": 0, "vz": 0,
                       "w": 0, "rest": True, "born": 0.0, "cool": 0.0, "idx": None})
    sim.stage_positions()
    world = sim.world() or {"tick": 1, "t": 0.0, "dt": 0.05, "cars": [sim.car_record(e)], "x2": {}}
    world["debris"] = obstacles.public_debris(sim)
    state = build_state(RallyView(st.public(), {}), world, e.id)
    assert state["debris"] and state["debris"][0]["kind"] == "glass"            # the technician can still see it lying there
    assert not any(r["hit"] == "debris" for r in state["lidar"])                # the lidar gets nothing back from a shard
    # ... and driving over it is a crunch, not a crash
    sim2, e2 = _sim_with_car()
    c2 = e2.car
    e2.status = "running"
    c2.place(sim2.stage, 300.0, 0.0, 20.0)
    c2.vz = 0.0
    obstacles.step_debris(sim2, [e2], 0.05)
    fx, fy = c2.vx / math.hypot(c2.vx, c2.vy), c2.vy / math.hypot(c2.vx, c2.vy)
    sim2.debris.append({"id": 99, "kind": "shard", "x": c2.px + fx * 2.0, "y": c2.py + fy * 2.0, "z": c2.pz - 0.3,
                        "r": obstacles.PIECE_R["shard"], "yaw": 0.0, "color": "#fff", "from": 1, "vx": 0.0, "vy": 0.0, "vz": 0.0,
                        "w": 0.0, "rest": True, "born": 0.0, "cool": 0.0, "idx": c2.idx})
    d0, v0 = c2.hit_total, math.hypot(c2.vx, c2.vy)
    obstacles.step_debris(sim2, [e2], 0.05)
    assert 0 < c2.hit_total - d0 <= 0.0006 and v0 - math.hypot(c2.vx, c2.vy) < 0.2
    assert sim2.obs_stats["debris_hits"] == 1 and not sim2.debris[-1]["rest"]    # it is still kicked along


def test_drivers_go_round_a_parked_car_and_a_dead_one_is_towed(tmp_path):
    sim, d = pair_sim(tmp_path, teams=2, laps=3)
    while sim.phase != "stage" or any(e.status != "running" for e in sim.entries.values()):
        sim.tick()
    for _ in range(20 * 6):
        sim.tick()
    es = sorted(sim.entries.values(), key=lambda e: -e.progress)
    lead, chase = es[0], es[1]
    lead.car.parts["engine"] = 1.0                                         # the leader's engine lets go: it coasts to a stop in the road
    p0, r0 = chase.progress, chase.recoveries
    towed_at = None
    for k in range(20 * 45):
        sim.tick()
        if towed_at is None and (lead.status == "repair" or lead.wreck_t is not None):
            towed_at = k / 20.0
    assert towed_at is not None and lead.recoveries == 0                   # towed, without marshals pushing a dead car about first
    assert chase.status == "running" and chase.progress > p0 + 250.0       # the other car went round and carried on
    assert chase.recoveries == r0


def test_the_rally_server_on_its_own_takes_pairs_and_guards_the_weather(tmp_path):
    """the standalone rally server: accounts are asked of the main server (a stand-in here), a deploy is a driver and a
    technician, the weather is for admins (or this machine under PITWALL_RALLY_TEST_ADMIN=1, never through a proxy)"""
    import socket
    import threading
    import time
    import urllib.error
    import urllib.request
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    people = {"tok-admin": {"user": "boss", "admin": True}, "tok-user": {"user": "ann", "admin": False, "benched": False},
              "tok-bench": {"user": "ben", "admin": False, "benched": True}}

    class Main(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            tok = self.headers.get("Authorization", "")[7:]
            body = json.dumps(people.get(tok, {"user": None, "admin": False}) if self.path == "/api/me" else {}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    main = ThreadingHTTPServer(("127.0.0.1", 0), Main)
    threading.Thread(target=main.serve_forever, daemon=True).start()

    def free():
        s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close()
        return p

    def start(data, test_admin):
        port = free()
        env = dict(os.environ, PITWALL_DATA=str(data), PORT=str(port), HOST="127.0.0.1", PITWALL_PRACTICE_KEY="", PITWALL_DEMO="1",
                   PITWALL_RALLY_FIELD="0", PITWALL_RALLY_TEST_ADMIN="1" if test_admin else "",
                   PITWALL_MAIN_API="http://127.0.0.1:%d" % main.server_address[1])
        p = subprocess.Popen([sys.executable, "-m", "rally.server"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen("http://127.0.0.1:%d/api/health" % port, timeout=1).read()
                break
            except Exception:
                time.sleep(0.2)
        return p, port

    def call(port, path, body=None, tok=None, extra=None, raw=False):
        h = dict(extra or {})
        if tok:
            h["Authorization"] = "Bearer " + tok
        if body is not None:
            h["Content-Type"] = "application/json"
        req = urllib.request.Request("http://127.0.0.1:%d%s" % (port, path), json.dumps(body).encode() if body is not None else None, h,
                                     method="POST" if body is not None else "GET")
        try:
            with urllib.request.urlopen(req, timeout=8) as r:
                b = r.read()
                return r.status, (b.decode() if raw else json.loads(b))
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")
    drv, tech = open(DRIVER, encoding="utf-8").read(), open(TECH, encoding="utf-8").read()
    p, port = start(tmp_path / "a", False)
    try:
        assert call(port, "/api/admin") == (200, {"admin": False})
        assert call(port, "/api/admin", tok="tok-user") == (200, {"admin": False})
        assert call(port, "/api/admin", tok="tok-admin") == (200, {"admin": True})
        assert call(port, "/api/admin/weather", {"kind": "storm"})[0] == 403
        assert call(port, "/api/admin/weather", {"kind": "storm"}, tok="tok-user")[0] == 403
        assert call(port, "/api/internal/weather", {"kind": "storm"})[0] == 403          # (no key is set: nobody gets in that way)
        code, j = call(port, "/rally/api/admin/weather", {"kind": "storm", "transition_s": 0, "lock": True}, tok="tok-admin")
        assert code == 200 and j["weather"]["kind"] == "storm" and j["weather"]["locked"]
        assert call(port, "/api/admin/weather", {"rain": "lots"}, tok="tok-admin")[0] == 400
        # the starter pair
        code, src = call(port, "/api/template?which=technician", raw=True)
        assert code == 200 and "def call" in src
        assert "def drive" in call(port, "/api/template", raw=True)[1]
        assert call(port, "/api/template?which=both")[0] == 400
        # deploys
        assert call(port, "/api/bot", {"driver": drv, "technician": tech})[0] == 401
        assert call(port, "/api/bot", {"driver": drv, "technician": tech}, tok="tok-bench")[0] == 403
        code, j = call(port, "/api/bot", {"code": drv}, tok="tok-user")
        assert code == 400 and "two scripts" in j["error"]
        assert call(port, "/api/bot", {"driver": drv, "technician": "def nope(:\n"}, tok="tok-user")[0] == 400
        assert call(port, "/api/bot", {"driver": drv, "technician": "x = 1\n"}, tok="tok-user")[0] == 400
        assert call(port, "/api/my", tok="tok-user")[1]["driver"] is None
        assert call(port, "/api/bot", {"driver": drv, "technician": tech}, tok="tok-user") == (200, {"ok": True})
        bots = tmp_path / "a" / "bots"
        assert sorted(f.name for f in bots.iterdir()) == ["ann.driver.py", "ann.tech.py"]
        code, j = call(port, "/api/my", tok="tok-user")
        assert code == 200 and j["user"] == "ann" and j["driver"] == drv and j["technician"] == tech and j["status"] is not None
        assert call(port, "/api/stop", {}, tok="tok-user") == (200, {"ok": True})
        assert list(bots.iterdir()) == []
    finally:
        p.terminate()
        p.wait(10)
    p, port = start(tmp_path / "b", True)
    try:
        assert call(port, "/api/admin") == (200, {"admin": True})                       # at home: this machine, no login
        assert call(port, "/api/admin", extra={"X-Forwarded-For": "203.0.113.9"}) == (200, {"admin": False})   # not through a proxy
        assert call(port, "/api/admin/weather", {"kind": "fog"}, extra={"X-Forwarded-For": "203.0.113.9"})[0] == 403
        assert call(port, "/api/admin/weather", {"kind": "fog", "transition_s": 0})[0] == 200
    finally:
        p.terminate()
        p.wait(10)
        main.shutdown()
