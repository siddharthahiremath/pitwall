"""The Quality slider selects separate rendering modes and saves its settings."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_hyper_quality_slider(tmp_path):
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
const params = new URLSearchParams();
assert.equal(gfx.preset().key, "medium");
assert.deepEqual(gfx.PRESETS.slice(-2).map(p => p.key), ["photo", "hyper"]);
const modes = [];
gfx.onGraphics(() => modes.push(gfx.sceneMode(params)));
gfx.setPreset("photo");
gfx.setPreset("hyper");
assert.equal(gfx.customised(), false);
assert.equal(gfx.prefs.resolution, 1.2);
gfx.setGraphicsPref("bloom", false);
assert.equal(gfx.customised(), true);
const restored = await import("./graphics.js?reload");
assert.equal(restored.sceneMode(params), "hyper");
assert.equal(restored.prefs.bloom, false);
assert.equal(restored.sceneMode(new URLSearchParams("photo=0")), "standard");
assert.equal(restored.sceneMode(new URLSearchParams("photo=1")), "photo");
gfx.setPreset("photo");
gfx.resetGraphics();
assert.deepEqual(modes, ["photo", "hyper", "hyper", "photo", "standard"]);
assert.equal(gfx.preset().key, "medium");
assert.equal(gfx.customised(), false);
"""], cwd=tmp_path, check=True)
