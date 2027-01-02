"""The live page's sound logic (static/js/sound/model.js), run in node: the gearbox shifts like an 8-speed F1 car
without hunting between gears, Doppler bends pitch the right way, the car on screen always gets an engine voice,
the music follows the session, and the start-light beeps match the lights panel."""
import json
import os
import shutil
import subprocess

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
NODE = shutil.which("node")

JS = r"""
import { gearbox, serverGearbox, carGearbox, SERVER_GEAR_TOP, doppler, pickVoices, musicLevel, lightsLit, GEAR_TOP, RPM_MAX, RPM_IDLE } from "./model.mjs";
const out = {};
// accelerate 0 -> 95 m/s, then brake back down, carrying the held gear like the engine voice does
let g = 0, up = [], down = [], rpms = [];
for (let v = 0; v <= 95; v += 0.5) { const r = gearbox(v, g); if (r.gear !== g) up.push([v, g, r.gear]); g = r.gear; rpms.push(r.rpm); }
for (let v = 95; v >= 0; v -= 0.5) { const r = gearbox(v, g); if (r.gear !== g) down.push([v, g, r.gear]); g = r.gear; rpms.push(r.rpm); }
out.up = up; out.down = down; out.minRpm = Math.min(...rpms); out.maxRpm = Math.max(...rpms);
out.topGear = gearbox(90, 7); out.idle = gearbox(0, 0);
// wobbling around a shift point must not flap the gear every frame
g = 2; let flips = 0;
for (let i = 0; i < 40; i++) { const r = gearbox(42 + (i % 2 ? 0.4 : -0.4), g); if (r.gear !== g) flips++; g = r.gear; }
out.flips = flips;
out.dop = { closing: doppler(-60), still: doppler(0), leaving: doppler(60), wild: doppler(-1000) };
const cars = [
  { id: 1, x: 0, y: 0, thr: 1 }, { id: 2, x: 5, y: 0, thr: 1 }, { id: 3, x: 400, y: 0, thr: 1 },
  { id: 4, x: 3000, y: 0, thr: 1 }, { id: 5, x: 2, y: 2, st: "retired" }, { id: 6, x: 30, y: 0, thr: 0 },
];
out.pick = pickVoices(cars, 0, 0, 10, 4, 3);
out.pickNoSel = pickVoices(cars, 0, 0, 10, null, 6);
const now = 1000;
out.levels = {
  none: musicLevel(null, now),
  brk: musicLevel({ race: { phase: "break" } }, now),
  quali: musicLevel({ race: { phase: "quali" } }, now),
  grid: musicLevel({ race: { phase: "grid" } }, now),
  countdown: musicLevel({ race: { phase: "race", lights_out_at: now + 4 } }, now),
  race: musicLevel({ race: { phase: "race", lights_out_at: now - 60, lap: 10, laps_total: 50 } }, now),
  sc: musicLevel({ race: { phase: "race", lap: 10, laps_total: 50 }, sc: { on: true } }, now),
  last: musicLevel({ race: { phase: "race", lap: 48, laps_total: 50 } }, now),
  flag: musicLevel({ race: { phase: "race", lap: 50, laps_total: 50, flag: true } }, now),
  winner: musicLevel({ race: { phase: "results", results: { rows: [{ classified: true }] } } }, now),
  results: musicLevel({ race: { phase: "results" } }, now),
  v1: musicLevel({ phase: "race", cars: [] }, now),
};
out.lights = [6, 5.01, 5, 4.5, 3.2, 1.01, 0.5, 0, -1].map(lightsLit);
// server gearbox: sweep up and down, no hunting, same table as server.py
{
  let sg = 0; const sup = [], sdown = [], srpm = [];
  for (let v = 0; v <= 101; v += 0.25) { const r = serverGearbox(v, sg); if (r.gear !== sg) sup.push([v, sg, r.gear]); sg = r.gear; srpm.push(r.rpm); }
  for (let v = 101; v >= 0; v -= 0.25) { const r = serverGearbox(v, sg); if (r.gear !== sg) sdown.push([v, sg, r.gear]); sg = r.gear; srpm.push(r.rpm); }
  out.sup = sup; out.sdown = sdown; out.sMin = Math.min(...srpm); out.sMax = Math.max(...srpm);
  sg = 3; let sflips = 0;   // wobble around the 4th->5th shift point
  const vs = 65 * 11800 / 12000;
  for (let i = 0; i < 40; i++) { const r = serverGearbox(vs + (i % 2 ? 0.3 : -0.3), sg); if (r.gear !== sg) sflips++; sg = r.gear; }
  out.sflips = sflips;
  // carGearbox: cars without `gear` are bit-for-bit the old box
  const m0 = { g: 2 }, o = carGearbox(m0, { v: 40 }, 40), q = gearbox(40, 2);
  out.legacySame = o.gear === q.gear && o.rpm === q.rpm;
  // a car with `gear`: follows the server's ratios between 1 Hz reports
  const m1 = { g: 0 }, c1 = { gear: 3, rpm: 9000 };
  const a = carGearbox(m1, c1, 55.5 * 0.75);          // gear 3 at 9000 rpm: stays
  const b = carGearbox(m1, c1, 55.5 * 0.99);          // live speed climbs past 11800 rpm: shifts up by itself
  const c = carGearbox(m1, c1, 55.5 * 0.99);          // same report again: no snap back to gear 3
  const d = carGearbox(m1, { gear: 3, rpm: 11700 }, 55.5 * 0.99);   // new report that disagrees: restarts from 3, shift rule lands on 4 again
  const e = carGearbox(m1, { gear: 6, rpm: 8000 }, 55.5 * 0.99);    // server says 6th: the rule drops to the lowest gear that is not under 10300
  out.car = { a: a.gear, b: b.gear, c: c.gear, d: d.gear, e: e.gear, ar: a.rpm, br: b.rpm };
  out.neutral = carGearbox({ g: 5 }, { gear: 0, rpm: 4500 }, 0).gear;
  // continuity across a slow frame that agrees: rpm does not jump
  const m2 = { g: 0 }; carGearbox(m2, { gear: 5, rpm: 9500 }, 70);
  const x = carGearbox(m2, { gear: 5, rpm: 9500 }, 70.2), y = carGearbox(m2, { gear: 5, rpm: 9600 }, 70.4);
  out.cont = [x.gear, y.gear, Math.abs(y.rpm - x.rpm)];
}
out.SERVER_GEAR_TOP = SERVER_GEAR_TOP;
out.GEAR_TOP = GEAR_TOP; out.RPM_MAX = RPM_MAX; out.RPM_IDLE = RPM_IDLE;
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def res(tmp_path_factory):
    if NODE is None:
        pytest.skip("node is not installed")
    tmp = tmp_path_factory.mktemp("sound")
    shutil.copy(os.path.join(ROOT, "static", "js", "sound", "model.js"), tmp / "model.mjs")
    (tmp / "run.mjs").write_text(JS)
    r = subprocess.run([NODE, str(tmp / "run.mjs")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_the_gearbox_runs_up_and_down_all_eight_gears(res):
    assert [g for _, _, g in res["up"]] == list(range(1, 8))
    assert [g for _, _, g in res["down"]] == list(range(6, -1, -1))
    assert res["topGear"]["gear"] == 7 and 10000 < res["topGear"]["rpm"] < res["RPM_MAX"]
    assert res["idle"] == {"gear": 0, "rpm": res["RPM_IDLE"]}
    assert res["RPM_IDLE"] <= res["minRpm"] and res["maxRpm"] <= res["RPM_MAX"]


def test_each_upshift_lands_in_the_power_band(res):
    tops = res["GEAR_TOP"]
    for v, g0, g1 in res["up"]:
        after = res["RPM_MAX"] * v / tops[g1]
        assert 7500 < after < 11000, (v, g0, g1, after)


def test_the_gearbox_does_not_hunt_around_a_shift_point(res):
    assert res["flips"] <= 1


def test_doppler_raises_an_approaching_car_and_lowers_a_leaving_one(res):
    d = res["dop"]
    assert d["closing"] > d["still"] == 1 > d["leaving"]
    assert d["wild"] <= 1.38   # clamped: a camera cut is never a sonic boom


def test_the_car_on_screen_always_gets_a_voice_then_the_loudest(res):
    assert res["pick"][0] == 4              # on screen, though 3 km away
    assert res["pick"][1:] == [1, 2]       # then the two nearest on the throttle
    assert 5 not in res["pickNoSel"]       # retired cars are silent
    assert 4 not in res["pickNoSel"]       # too far to hear


def test_the_music_follows_the_session(res):
    assert res["levels"] == {"none": 0, "brk": 0, "quali": 1, "grid": 2, "countdown": 2, "race": 3, "sc": 2,
                             "last": 4, "flag": 5, "winner": 5, "results": 0, "v1": 3}


def test_start_light_beeps_match_the_lights_panel(res):
    assert res["lights"] == [0, 0, 1, 1, 2, 4, 5, 0, 0]


def test_server_gearbox_uses_the_server_table_and_shift_rule(res):
    assert res["SERVER_GEAR_TOP"] == [36, 46, 55.5, 65, 73.6, 82, 90.5, 101]
    assert [g for _, _, g in res["sup"]] == list(range(1, 8))
    assert [g for _, _, g in res["sdown"]] == list(range(6, -1, -1))
    for v, g0, g1 in res["sup"]:       # an upshift happens just past 11800 rpm
        assert 11800 <= 12000 * v / res["SERVER_GEAR_TOP"][g0] <= 11800 + 12000 * 0.25 / res["SERVER_GEAR_TOP"][g0] + 1
    for v, g0, g1 in res["sdown"]:     # a downshift when the lower gear is back under 10300 rpm
        assert 12000 * v / res["SERVER_GEAR_TOP"][g1] < 10300
    assert res["sMin"] == 4500 and res["sMax"] <= 12000
    assert res["sflips"] <= 1


def test_cars_without_a_reported_gear_keep_the_old_gearbox(res):
    assert res["legacySame"] is True


def test_cars_with_a_reported_gear_follow_the_server_between_slow_frames(res):
    c = res["car"]
    assert (c["a"], c["b"], c["c"]) == (2, 3, 3)          # 0-based: held 3rd, shifted to 4th on live speed, no snap back
    assert c["d"] == 3                                    # a disagreeing report restarts the rule, which lands on 4th again
    assert c["e"] == 3                                    # a report of 6th at 55 m/s: the rule drops to 4th
    assert 8000 < c["ar"] < 11800 and c["br"] < 11800
    assert res["neutral"] == 0
    assert res["cont"][0] == res["cont"][1] and res["cont"][2] < 400   # a slow frame that agrees does not click
