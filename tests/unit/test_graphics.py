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
def test_broadcast(tmp_path):
    static = Path(__file__).resolve().parents[2] / "static"
    rendering = tmp_path / "three"
    rendering.mkdir()
    (tmp_path / "sound").mkdir()
    shutil.copy(static / "js/sound/model.js", tmp_path / "sound")
    for module in ("pit-replay", "pit-service", "store", "pace", "fmt"):
        shutil.copy(static / "js" / (module + ".js"), tmp_path)
    shutil.copy(static / "fixtures/pit-replay.json", tmp_path)
    shutil.copy(static / "fixtures/director-replay.json", tmp_path)
    shutil.copy(static / "assets/car_nova_fittings.bin", rendering)
    for module in ("broadcast", "grid-paint", "gp-prints", "hyper", "woodland", "atmosphere", "frame-budget", "cycle", "circuit-light", "local-light", "aero", "fairings", "venues", "concourses", "pit-crew", "visor", "volume", "audience", "grandstand",
                   "wear", "paddock", "starting-grid", "ride", "rollhoop", "helmet", "cockpit", "bodywork", "racing-surface", "catch-fence", "barriers", "gravel", "trap-prints", "terrain", "night-circuit",
                   "traffic", "relief", "shadow-geometry", "irradiance", "surfaces", "canopy", "rig-batches", "photoreal", "puddles", "waves", "wet-road", "temporal", "sensor", "contact-light"):
        shutil.copy(static / "js/three" / (module + ".js"), rendering)
    # Use the same module as the browser's import map, without npm.
    shutil.copy(static / "vendor/three/build/three.module.min.js", tmp_path)
    shutil.copy(static / "vendor/three/examples/jsm/utils/BufferGeometryUtils.js", tmp_path)
    for module in ("ShaderPass.js", "Pass.js"):
        shutil.copy(static / "vendor/three/examples/jsm/postprocessing" / module, tmp_path)
    for asset in ("shaders/CopyShader", "objects/Reflector", "loaders/RGBELoader"):
        shutil.copy(static / ("vendor/three/examples/jsm/" + asset + ".js"), tmp_path)
    (tmp_path / "package.json").write_text(json.dumps({
        "type": "module", "name": "three",
        "exports": {".": "./three.module.min.js", "./addons/utils/*": "./*", "./addons/postprocessing/*": "./*", "./addons/shaders/*": "./*",
                    "./addons/loaders/*": "./*", "./addons/objects/*": "./*"},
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
    width, height = struct.unpack_from("<II", data, cursor)
    ground = data[cursor + 8:]
    assert (width, height) == (256, 116)
    assert len(ground) == width * height

    def blocked(x, z):
        row = int((z + 1.45) * 40)
        col = int((x + 3.45) * 40)
        return ground[row * width + col]

    # Samples align with the rig's offset spine and the contact quad.
    assert blocked(-0.4, 0) > 245
    for side in (-1, 1):
        assert blocked(1.55, 0.80 * side) > 247
        assert blocked(-2.05, 0.78 * side) > 247
        assert blocked(2.55, 0.55 * side) > blocked(1.55, 0.55 * side) + 20
        assert blocked(-0.4, 1.12 * side) < 75
    assert max(ground[:width] + ground[-width:]) < 5


def test_front_endplate_profile_survives_each_export():
    assets = Path(__file__).resolve().parents[2] / "static/assets"
    for level in range(3):
        glb = (assets / f"car_nova_l{level}.glb").read_bytes()
        size, = struct.unpack_from("<I", glb, 12)
        model = json.loads(glb[20:20 + size])
        body, = [m for m in model["meshes"] if m["name"] == f"L{level}_body"]
        plate, = [p for p in body["primitives"] if model["materials"][p["material"]]["name"] == "LIVW_F1_Paint"]
        bounds = model["accessors"][plate["attributes"]["POSITION"]]
        # Both wing tips have to meet the foot and wrap over the upper flap.
        assert bounds["min"] == pytest.approx((2.120, .035, -.981), abs=.0001)
        assert bounds["max"] == pytest.approx((2.837, .381, .981), abs=.0011)


def test_movable_flap_ends_before_the_fixed_returns():
    assets = Path(__file__).resolve().parents[2] / "static/assets"
    for level in range(3):
        glb = (assets / f"car_nova_l{level}.glb").read_bytes()
        size, = struct.unpack_from("<I", glb, 12)
        model = json.loads(glb[20:20 + size])
        drs, = [m for m in model["meshes"] if m["name"] == f"L{level}_drs"]
        for part in drs["primitives"]:
            bounds = model["accessors"][part["attributes"]["POSITION"]]
            assert bounds["min"][1] > .90
            assert max(abs(bounds["min"][2]), abs(bounds["max"][2])) < .470
            assert bounds["max"][2] > .45


def test_rear_lens_and_exhaust_survive_export():
    assets = Path(__file__).resolve().parents[2] / "static/assets"
    for level in (0, 1):
        glb = (assets / f"car_nova_l{level}.glb").read_bytes()
        size, = struct.unpack_from("<I", glb, 12)
        model = json.loads(glb[20:20 + size])
        body, = [m for m in model["meshes"] if m["name"] == f"L{level}_body"]
        parts = {model["materials"][p["material"]]["name"]: p for p in body["primitives"]}
        # The lower edge of the 3 x 5 lamp is well below the two wing strips.
        lens = model["accessors"][parts["F1_RainLight"]["attributes"]["POSITION"]]
        assert 0.28 < lens["min"][1] < 0.29
        assert -2.96 < lens["max"][0] < -2.94
        assert lens["max"][1] > 0.90
        pipe = parts["F1_InconelHeat"]["attributes"]
        alloy = model["accessors"][pipe["COLOR_0"]]
        assert alloy["count"] == model["accessors"][pipe["POSITION"]]["count"]
        assert alloy["normalized"] and alloy["componentType"] == 5121
