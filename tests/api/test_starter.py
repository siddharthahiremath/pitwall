"""Run all nine no-code starters from the browser generator against the actual setup budget."""
import json
from pathlib import Path
import shutil
import subprocess

import pytest

from race.setup import validate


def test_first_drive_presets():
    if not shutil.which("node"):
        pytest.skip("node is required to run the browser starter generator")
    source = Path(__file__).parents[2] / "static/js/ui/starter.js"
    script = source.read_text() + """
        for (const setup of ["balanced", "grip", "speed"])
            for (const gap of ["early", "normal", "late"])
                console.log(JSON.stringify([setup, gap, starterCode(setup, gap)]));
    """
    result = subprocess.run(["node", "--input-type=module"], input=script, check=True,
                            capture_output=True, text=True, timeout=15)
    assert len(result.stdout.splitlines()) == 9
    for row in result.stdout.splitlines():
        setup, timing, code = json.loads(row)
        bot = {}
        exec(code, bot)
        assert bot["API"] == 3
        levels, error = validate(bot["setup"]({}))
        assert error is None
        assert levels["downforce"] == {"grip": 7, "balanced": 5, "speed": 3}[setup]
        gap = {"early": 44, "normal": 32, "late": 22}[timing]
        # A rival across a bend can project just ahead of the nose but be far away on track.
        ahead = {"in_pit": False, "rel_x": 10, "track_gap": -500, "lateral_offset": 1}
        state = {"me": {"lateral_offset": 0}, "cars": [ahead]}
        assert bot["drive"](state)["line"] == 0
        ahead["track_gap"] = gap + 1
        assert bot["drive"](state)["line"] == 0
        ahead["track_gap"] = gap - 1
        assert bot["drive"](state)["line"] < 0
        ahead["lateral_offset"] = -1
        assert bot["drive"](state)["line"] > 0
        state["me"]["lateral_offset"] = 3
        ahead.update(track_gap=-2, lateral_offset=1)
        assert bot["drive"](state)["line"] > 0  # no cutting across a car alongside
        ahead["track_gap"] = -8
        assert bot["drive"](state)["line"] == 0


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_recorded_demo(tmp_path):
    static = Path(__file__).resolve().parents[2] / "static"
    (tmp_path / "ui").mkdir()
    (tmp_path / "fixtures").mkdir()
    for module in ("fmt", "pace", "store", "net", "quality", "playout", "ui/starter", "demo"):
        shutil.copy(static / "js" / (module + ".js"), tmp_path / (module + ".js"))
    for fixture in ("track.json", "first-drive.json"):
        shutil.copy(static / "fixtures" / fixture, tmp_path / "fixtures")
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
globalThis.window = globalThis;
globalThis.document = { addEventListener() {} };
globalThis.addEventListener = () => {};
let advance;
globalThis.setInterval = fn => { advance = fn; };
globalThis.clearInterval = () => { advance = null; };
const requests = [];
globalThis.fetch = async url => {
    requests.push(url);
    return { ok: true, json: () => JSON.parse(readFileSync("." + url)) };
};
const { S, myCars } = await import("./store.js");
const { start, socket } = await import("./net.js");
const { loadDemo, startDemo, demoGuide } = await import("./demo.js");
const { wings, passDistance } = await import("./ui/starter.js");
const demo = S.demo = { owner: "You", setup: "balanced", pass: "normal" };
await start();
const data = await loadDemo();
const stop = startDemo(demo, data);
const panel = () => demoGuide(demo, false, false);
function finish() {
    assert.equal(S.latest.t, 0);
    assert.equal(S.locked, myCars()[0].id);
    assert.doesNotMatch(panel(), /data-act="join"/);
    for (let i = 0; i < 200 && advance; i++) advance();
    assert.equal(advance, null);
    assert.ok(S.latest.paused && demo.finished);
    assert.ok(myCars()[0].s >= data.distance);
    assert.match(panel(), /data-act="join"/);
}
document.hidden = true;
advance();
document.hidden = false;
finish();
assert.match(panel(), /data-act="speed"/);
const baseline = demo.time;
demo.play("speed", "normal");
finish();
assert.ok(demo.time < baseline);
assert.match(panel(), /faster than your last run/);
assert.match(panel(), /data-act="passing"/);
demo.play();
finish();
assert.equal(demo.previous, baseline);
for (const [setup, wing] of Object.entries(wings)) {
    for (const pass of Object.keys(passDistance)) {
        demo.play(setup, pass);
        finish();
        assert.equal(myCars()[0].setup.downforce, wing);
        if (pass !== "normal") assert.match(panel(), /data-act="tune"/);
    }
}
stop();
assert.equal(S.guest, undefined);
assert.equal(socket(), null);
assert.deepEqual(requests, ["/fixtures/track.json", "/fixtures/first-drive.json"]);
"""], cwd=tmp_path, check=True, timeout=15)
