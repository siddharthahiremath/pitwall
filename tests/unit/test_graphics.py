"""Local rendering quality and shared broadcast conditions."""
import json
from pathlib import Path
import shutil
import struct
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_automatic_graphics(tmp_path):
    js = Path(__file__).resolve().parents[2] / "static/js"
    for module in ("graphics", "store", "pace", "fmt"):
        shutil.copy(js / (module + ".js"), tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
const data = new Map();
globalThis.localStorage = {
  getItem: k => data.get(k), setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k)
};
const gfx = await import("./graphics.js");
assert.equal(gfx.hardwareLevel(2,8,false),"low");
assert.equal(gfx.hardwareLevel(8,8,false),"medium");
assert.equal(gfx.hardwareLevel(16,4,false),"low");
assert.equal(gfx.hardwareLevel(16,8,true),"low");
assert.equal(gfx.hardwareLevel(16,8,false),"high");
assert.equal(gfx.hardwareLevel(undefined,undefined,false),"medium");
assert.equal(gfx.prefs.level,"auto");
assert.equal(gfx.prefs.tier,gfx.detected);
assert.equal(gfx.sceneMode(new URLSearchParams("photo=0&wx=1")),"broadcast");
const levels=[];
const unsubscribe=gfx.onGraphics(()=>levels.push(gfx.prefs.tier));
gfx.setLevel("low",true);
assert.equal(gfx.prefs.uhd,false);
assert.equal(gfx.prefs.ao,false);
assert.equal(gfx.prefs.shadows,false);
assert.equal(gfx.prefs.bloom,false);
assert.equal((await import("./graphics.js?reload")).prefs.level,"low");
gfx.setLevel("medium");
assert.equal(gfx.prefs.shadows,true);
assert.equal(gfx.prefs.ao,false);
gfx.setLevel("high",true);
assert.equal(gfx.prefs.ao,true);
assert.equal((await import("./graphics.js?uhd")).prefs.uhd,true);
assert.deepEqual(gfx.uhdSize(1280, 720), [3840, 2160]);
assert.deepEqual(gfx.uhdSize(720, 1280), [2160, 3840]);
assert.deepEqual(gfx.uhdSize(1200, 900), [2880, 2160]);
assert.deepEqual(gfx.uhdSize(1920, 1080, 2048), [2048, 1152]);
gfx.setLevel("invalid");
assert.deepEqual(levels,["low","medium","high"]);
unsubscribe();
gfx.setLevel("auto");
assert.equal(gfx.prefs.tier,gfx.detected);
assert.deepEqual(JSON.parse(data.get("pw_gfx")),{level:"auto",uhd:false});
for (const preset of ["medium","potato","broadcast","photo","hyper"]) {
  data.set("pw_gfx", JSON.stringify({ preset, broadcastWeather:"rain", broadcastDay:true, uhd:true }));
  globalThis.location = new URL("https://example.test/?broadcast=day&lighting=day&wx=1&photo=1");
  const old=await import("./graphics.js?legacy="+preset);
  assert.equal(old.sceneMode(location.searchParams),"broadcast");
  assert.equal(old.prefs.uhd,false);
  assert.equal(old.prefs.level,preset==="potato" ? "low" : "auto");
  assert.equal("broadcastDay" in old.prefs,false);
  assert.equal("broadcastWeather" in old.prefs,false);
}
"""], cwd=tmp_path, check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_frame_pace(tmp_path):
    """A fast display must not make the processor prepare every one of its frames."""
    js = Path(__file__).resolve().parents[2] / "static/js"
    for module in ("graphics", "store", "pace", "fmt"):
        shutil.copy(js / (module + ".js"), tmp_path)
    shutil.copy(js / "three/frame-pace.js", tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
import { stride, createPacer } from "./frame-pace.js";
const table = { balanced: [[60,1],[75,1],[90,1],[100,1],[120,2],[144,2],[165,2],[240,3],[360,4]],
  saver: [[60,1],[75,1],[90,2],[120,2],[144,2],[165,3],[240,4]], smooth: [[60,1],[240,1]] };
for (const pace in table) for (const [hz, every] of table[pace]) assert.equal(stride(hz, pace), every, pace + " at " + hz);
assert.equal(stride(0, "saver"), 1);
assert.equal(stride(240, "unknown"), 3);

// A display calls back on its refresh grid. A drawn frame that costs `cost` ms delays the next callback to the grid after it.
function run(pacer, pace, hz, seconds, clock, cost = 0) {
  const period = 1000 / hz, end = clock.t + seconds * 1000;
  let drawn = 0;
  while (clock.t < end) {
    const draw = pacer.due(clock.t, pace);
    if (draw) drawn++;
    clock.t = (Math.floor((clock.t + (draw ? cost : 0)) / period + 1e-6) + 1) * period;
  }
  return drawn / seconds;
}
const near = (value, want, slack, what) => assert.ok(Math.abs(value - want) <= slack, what + ": " + value + " is not " + want);
for (const [pace, hz, want] of [["balanced",240,80],["saver",240,60],["smooth",240,240],["balanced",165,82.5],["saver",165,55],
    ["balanced",144,72],["balanced",60,60],["saver",60,60],["saver",75,75]]) {
  const pacer = createPacer(), clock = { t: 1000 };
  run(pacer, pace, hz, 1, clock);
  near(run(pacer, pace, hz, 4, clock), want, 1, pace + " on " + hz + " Hz");
  near(pacer.hz, hz, hz * 0.01, "learned rate");
}
// The real loop sleeps through skipped refreshes: a timer, late by `late` ms and never before the frame's own work is
// done, then one callback. Fewer callbacks, the same frames, and the display's rate is still known.
function loop(pacer, pace, hz, seconds, clock, cost = 0, late = 0.4) {
  const period = 1000 / hz, end = clock.t + seconds * 1000;
  let drawn = 0, callbacks = 0;
  while (clock.t < end) {
    callbacks++;
    const draw = pacer.due(clock.t, pace), rest = pacer.rest(clock.t), busy = draw ? cost : 0;
    if (draw) drawn++;
    const asked = rest ? Math.max(clock.t + rest + late, clock.t + busy) : clock.t + busy;
    clock.t = (Math.floor(asked / period + 1e-6) + 1) * period;
  }
  return { fps: drawn / seconds, callbacks: callbacks / seconds };
}
for (const [pace, hz, cost, late, fps, most] of [["saver",240,0,0.4,60,135],["saver",240,6,0.4,60,135],["balanced",240,6,0.4,80,175],
    ["balanced",240,6,4,80,110],["saver",240,3,4,60,100],["balanced",165,4,1,82.5,100],["smooth",240,0,0.4,240,241],["balanced",60,0,0.4,60,61]]) {
  const pacer = createPacer(), clock = { t: 500 };
  loop(pacer, pace, hz, 2, clock, cost, late);
  const got = loop(pacer, pace, hz, 9, clock, cost, late), what = `${pace} on ${hz} Hz, ${cost} ms frames, timer ${late} ms late`;
  near(got.fps, fps, 1, what);
  assert.ok(got.callbacks <= most, what + ": " + got.callbacks + " callbacks a second");
  near(pacer.hz, hz, hz * 0.02, what + ", learned rate");
}
{
  // Frames longer than a refresh at a pace that draws them all: only every other refresh is ever seen, so the
  // rate reads as half. Nothing is lost by it, the scene is already drawing all it can.
  const pacer = createPacer(), clock = { t: 0 };
  near(loop(pacer, "balanced", 144, 4, clock, 9, 3).fps, 72, 1, "9 ms frames on 144 Hz");
  near(pacer.hz, 72, 1, "rate seen through long frames");
}
{
  // A timer too late for the frame costs that one frame a refresh, no more.
  const pacer = createPacer(), clock = { t: 0 };
  loop(pacer, "balanced", 240, 2, clock);
  const got = loop(pacer, "balanced", 240, 6, clock, 0, 9);
  assert.ok(got.fps > 59 && got.fps <= 80, "very late timers: " + got.fps);
  // The window moves to a 60 Hz monitor while the loop is sleeping between frames.
  near(loop(pacer, "balanced", 60, 4, clock).fps, 60, 1, "slower monitor while sleeping");
  loop(pacer, "balanced", 60, 40, clock);
  near(pacer.hz, 60, 1.5, "slower monitor learned while sleeping");
}
// Frames that take longer than a refresh don't hide the display's rate, and the pace holds.
let pacer = createPacer(), clock = { t: 0 };
run(pacer, "balanced", 240, 1, clock, 6);
near(run(pacer, "balanced", 240, 4, clock, 6), 80, 1, "6 ms frames");
near(pacer.hz, 240, 3, "rate under load");
// A scene too heavy for the pace draws on every callback it gets, and a short spell of that changes nothing learned.
near(run(pacer, "balanced", 240, 1.5, clock, 14), 60, 1, "14 ms frames");
near(pacer.hz, 240, 3, "rate after a busy spell");
near(run(pacer, "balanced", 240, 2, clock), 80, 1, "back to the pace");
// A stall or a hidden tab is no evidence either.
clock.t += 5000;
near(run(pacer, "balanced", 240, 2, clock), 80, 1.5, "after a stall");
// The window moves to a 60 Hz monitor: every frame of it is drawn at once, and the rate follows.
near(run(pacer, "balanced", 60, 6, clock), 60, 1, "slower monitor");
near(pacer.hz, 60, 1, "slower monitor learned");
// And back: a faster display is believed immediately.
run(pacer, "balanced", 240, 1, clock);
near(run(pacer, "balanced", 240, 2, clock), 80, 1, "faster monitor");

const data = new Map();
globalThis.localStorage = { getItem: k => data.get(k), setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k) };
const gfx = await import("./graphics.js");
assert.equal(gfx.prefs.pace, "balanced");
let told = 0;
gfx.onGraphics(() => told++);
gfx.setPace("saver");
gfx.setPace("saver");
gfx.setPace("ludicrous");
assert.equal(told, 1);
assert.deepEqual(JSON.parse(data.get("pw_gfx")), { level: "auto", uhd: false, pace: "saver" });
assert.equal((await import("./graphics.js?again")).prefs.pace, "saver");
gfx.setLevel("low");
assert.equal(gfx.prefs.pace, "saver");
assert.equal(JSON.parse(data.get("pw_gfx")).pace, "saver");
gfx.setPace("balanced");
assert.deepEqual(JSON.parse(data.get("pw_gfx")), { level: "low", uhd: false });
"""], cwd=tmp_path, check=True)


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_broadcast(tmp_path):
    static = Path(__file__).resolve().parents[2] / "static"
    rendering = tmp_path / "three"
    rendering.mkdir()
    (tmp_path / "sound").mkdir()
    shutil.copy(static / "js/sound/model.js", tmp_path / "sound")
    for module in ("pit-replay", "pit-service", "store", "pace", "fmt"):
        shutil.copy(static / "js" / (module + ".js"), tmp_path)
    shutil.copy(static / "fixtures/pit-replay.json", tmp_path)
    for module in ("broadcast", "frame-budget", "cycle", "circuit-light", "local-light", "aero", "venues", "concourses", "pit-crew", "visor", "volume", "audience", "grandstand",
                   "wear", "paddock", "pitlane", "starting-grid", "ride", "rollhoop", "cockpit", "bodywork", "racing-surface", "catch-fence", "barriers", "gravel", "terrain",
                   "shadow-geometry", "irradiance", "city-architecture", "city-skyline", "date-palm", "surfaces", "canopy", "rig-batches", "photoreal", "puddles", "waves", "hills"):
        shutil.copy(static / "js/three" / (module + ".js"), rendering)
    # Use the same module as the browser's import map, without npm.
    shutil.copy(static / "vendor/three/build/three.module.min.js", tmp_path)
    shutil.copy(static / "vendor/three/examples/jsm/utils/BufferGeometryUtils.js", tmp_path)
    for module in ("ShaderPass.js", "Pass.js"):
        shutil.copy(static / "vendor/three/examples/jsm/postprocessing" / module, tmp_path)
    (tmp_path / "package.json").write_text(json.dumps({
        "type": "module", "name": "three",
        "exports": {".": "./three.module.min.js", "./addons/utils/*": "./*", "./addons/postprocessing/*": "./*"},
    }))
    shutil.copy(static.parent / "tests/broadcast.mjs", rendering)
    subprocess.run(["node", "broadcast.mjs"], cwd=rendering, check=True)


def test_car_visibility_matches_render_meshes():
    """Re-exporting a mesh can invalidate the baked per-vertex attributes."""
    assets = Path(__file__).resolve().parents[2] / "static/assets"
    data = (assets / "car_nova_visibility.bin").read_bytes()
    cursor = 0
    for level in range(3):
        glb = (assets / f"car_nova_l{level}.glb").read_bytes()
        size, = struct.unpack_from("<I", glb, 12)
        model = json.loads(glb[20:20 + size])

        def vertices(index):
            node = model["nodes"][index]
            if "mesh" in node:
                for part in model["meshes"][node["mesh"]]["primitives"]:
                    yield model["accessors"][part["attributes"]["POSITION"]]["count"]
            for child in node.get("children", []):
                yield from vertices(child)

        roots = model["scenes"][model.get("scene", 0)]["nodes"]
        counts = [n for root in roots for n in vertices(root)]
        header = struct.Struct(f"<{1 + len(counts)}I")
        assert header.unpack_from(data, cursor) == (len(counts), *counts)
        cursor += header.size
        sky = data[cursor:cursor + sum(counts)]
        assert min(sky) < 16 and max(sky) > 200
        cursor += sum(counts)
    assert cursor == len(data)
