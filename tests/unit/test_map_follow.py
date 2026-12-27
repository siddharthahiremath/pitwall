"""Drive the 2D map's Follow toggle on a synthetic circuit with a stub canvas and no network."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_map_follow(tmp_path):
    js = Path(__file__).resolve().parents[2] / "static/js"
    (tmp_path / "ui").mkdir()
    shutil.copy(js / "ui/decisions.js", tmp_path / "ui")
    for name in ("map2d.js", "runoff.js", "store.js", "pace.js", "fmt.js", "road-contact.js"):
        shutil.copy(js / name, tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    (tmp_path / "net.js").write_text("export const api = async () => ({}); export const setLidarCar = () => {};")
    (tmp_path / "gestures.js").write_text("export function gestures(el, handlers) { globalThis.hands = handlers; }")
    subprocess.run(["node", "--input-type=module"], cwd=tmp_path, text=True, check=True, input="""
import assert from "node:assert/strict";
// Each canvas records its own transforms: per frame the map sets translate(w/2, h/2), scale(z), translate(-cx, -cy).
const listeners = {};
function fakeCanvas() {
  const moves = [], zooms = [];
  const ctx = new Proxy({}, { get: (_, key) => key === "translate" ? (x, y) => moves.push([x, y])
    : key === "scale" ? (x) => zooms.push(x)
    : key === "createPattern" ? () => ({ setTransform() {} })
    : key === "getTransform" ? () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 })
    : () => {} });
  return { moves, zooms, width: 0, height: 0, clientWidth: 800, clientHeight: 600, getContext: () => ctx, append() {},
    getBoundingClientRect: () => ({ width: 800, height: 600, left: 0, top: 0 }),
    addEventListener: (type, fn) => { listeners[type] = fn; } };
}
let main, raf;
globalThis.document = { createElement: () => { const c = fakeCanvas(); main ??= c; return c; }, getElementById: () => ({ append() {} }),
  hidden: false, body: { classList: { contains: () => false } } };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.innerWidth = 800;
globalThis.requestAnimationFrame = (fn) => { raf = fn; return 1; };
globalThis.cancelAnimationFrame = () => {};
globalThis.Path2D = class { moveTo() {} lineTo() {} closePath() {} addPath() {} };
globalThis.DOMMatrix = class { rotate() { return this; } scale() { return this; } };

const { S, on, select, setTrack } = await import("./store.js");
const { setMap, setFollow } = await import("./map2d.js");

// A 200 m circle about the origin, 40 points.
const n = 40, R = 200, ring = (r) => Array.from({ length: n }, (_, i) => [r * Math.cos(2 * Math.PI * i / n), r * Math.sin(2 * Math.PI * i / n)]);
const length = 2 * Math.PI * R;
setTrack({ centerline: ring(R), left: ring(R - 7), right: ring(R + 7), wall_left: ring(R - 20), wall_right: ring(R + 20),
  heading: Array.from({ length: n }, (_, i) => 2 * Math.PI * i / n + Math.PI / 2), curvature: Array(n).fill(1 / R),
  s: Array.from({ length: n }, (_, i) => i * length / n), length, sectors: [0, length / 3, 2 * length / 3],
  half_width: 7, kerb: 1.5, wall: 20,
  pit: { path: [[R - 15, 0], [R - 15, 40]], boxes: [{ u: 20, x: R - 15, y: 20, heading: Math.PI / 2, slot: 0 }],
    entry_s: 0, length: 300, box_offset: 15, lane_offset: 10 } });
const cars = [{ id: 1, owner: "a", name: "a#1", x: 200, y: 0, h: Math.PI / 2, v: 0, st: "track", color: "#f00" },
  { id: 2, owner: "b", name: "b#1", x: -200, y: 0, h: -Math.PI / 2, v: 0, st: "track", color: "#0f0" }];
S.latest = { t: 0, cars };
S.snaps = [S.latest];
S.selected = 1;

const view = () => {   // draw one frame, return the map's centre and zoom
  main.moves.length = main.zooms.length = 0;
  raf(performance.now());
  return { cx: -main.moves[1][0], cy: -main.moves[1][1], z: main.zooms[0] };
};
const near = (v, cx, cy) => assert.ok(Math.hypot(v.cx - cx, v.cy - cy) < 1e-6, JSON.stringify(v));
const events = [];
on("follow", (v) => events.push(v));

setMap(true);
const overview = view();
near(overview, 0, 0);
assert.ok(overview.z < 2);

// Follow needs no login or Live decisions, and works for any car.
setFollow(true);
const following = view();
near(following, 200, 0);
assert.ok(following.z >= 3);
select(2, "user");
near(view(), -200, 0);
cars[1].x = -190;
near(view(), -190, 0);

// A tap that wobbles a few pixels stays on the car. A real drag hands the map back from where it was.
hands.drag(1, 1, 2);
assert.equal(S.opts.follow, true);
near(view(), -190, 0);
hands.drag(48, 0, 48);
assert.equal(S.opts.follow, false);
const panned = view();
near(panned, -190 - 48 / following.z, 0);
assert.equal(panned.z, following.z);

// Turning Follow back on recentres, and a double-click returns to the whole circuit.
setFollow(true);
near(view(), -190, 0);
listeners.dblclick();
assert.equal(S.opts.follow, false);
near(view(), 0, 0);
assert.deepEqual(events, [true, false, true, false]);

// Switching Follow off with the button also returns to the whole circuit.
setFollow(true);
near(view(), -190, 0);
setFollow(false);
const back = view();
near(back, 0, 0);
assert.equal(back.z, overview.z);
setMap(false);
""")
