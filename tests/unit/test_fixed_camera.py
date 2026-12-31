"""The Fixed camera (static/js/three/fixed-camera.js) shows the whole circuit beside the panels, and stands still."""
from pathlib import Path
import shutil
import subprocess

import pytest

ROOT = Path(__file__).resolve().parents[2]

SETUP = """
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fixedCamera, clearArea, drawMarks } from "./fixed-camera.js";
const track = JSON.parse(readFileSync(process.argv[2]));
const hill = (x, z) => 25 * Math.sin(x / 300) * Math.cos(z / 260);
const slope = Math.tan(35 * Math.PI / 360);
// where a world point is on a w x h screen, worked out from the pose alone
function screen(view, p, w, h) {
  const f = view.target.map((v, i) => v - view.position[i]), n = Math.hypot(...f), F = f.map(v => v / n);
  const r = [-F[2], 0, F[0]], m = Math.hypot(...r), R = r.map(v => v / m);
  const U = [R[1]*F[2]-R[2]*F[1], R[2]*F[0]-R[0]*F[2], R[0]*F[1]-R[1]*F[0]];
  const d = p.map((v, i) => v - view.position[i]), dot = a => a[0]*d[0]+a[1]*d[1]+a[2]*d[2], z = dot(F);
  assert.ok(z > 0, "in front of the camera");
  return [w/2 + dot(R)/z/slope*h/2, h/2 - dot(U)/z/slope*h/2];
}
const run = (cam, w, h, panels, seconds=2) => { let v; for (let i=0;i<seconds*30;i++) v = cam.update(track,w,h,()=>panels,1/30); return v; };
"""

CASES = {
    "frames_the_lap_beside_the_panels": """
for (const [w, h, panels] of [
  [1440, 860, [{left:0,right:1440,top:0,bottom:47},{left:24,right:262,top:72,bottom:740},{left:1092,right:1416,top:530,bottom:832},{left:24,right:784,top:798,bottom:832}]],
  [1440, 860, []], [390, 844, [{left:0,right:390,top:560,bottom:844}]], [844, 390, []]]) {
  for (const ground of [() => 0, hill]) {
    const cam = fixedCamera(ground), view = run(cam, w, h, panels), a = clearArea(w, h, panels);
    let x0=1e9, x1=-1e9, y0=1e9, y1=-1e9;
    for (const [x, y] of track.centerline) {
      const [sx, sy] = screen(view, [x, ground(x, -y), -y], w, h);
      x0=Math.min(x0,sx); x1=Math.max(x1,sx); y0=Math.min(y0,sy); y1=Math.max(y1,sy);
    }
    assert.ok(x0 >= a.left && x1 <= a.right && y0 >= a.top && y1 <= a.bottom, JSON.stringify({w,h,a,x0,x1,y0,y1}));
    // and fills one direction of it
    assert.ok(Math.max((x1-x0)/(a.right-a.left), (y1-y0)/(a.bottom-a.top)) > 0.8);
  }
}
""",
    "stands_still_and_keeps_its_place": """
const cam = fixedCamera(hill), first = JSON.stringify(run(cam, 1440, 860, []));
assert.equal(JSON.stringify(run(cam, 1440, 860, [], 20)), first);
// zooming keeps the spot under the pointer there, and the view then stays put, also when a panel opens or the window changes
const flat = fixedCamera(() => 0); run(flat, 1440, 860, []);
const [x, y] = track.centerline[400], spot = [x, 0, -y], [px, py] = screen(run(flat, 1440, 860, []), spot, 1440, 860);
flat.zoom(0.25, px, py, 1440, 860);
const [qx, qy] = screen(run(flat, 1440, 860, []), spot, 1440, 860);
assert.ok(Math.hypot(qx - px, qy - py) < 1.5, JSON.stringify([px, py, qx, qy]));
const near = JSON.stringify(run(flat, 1440, 860, []));
assert.equal(JSON.stringify(run(flat, 1440, 860, [{left:0,right:500,top:0,bottom:860}], 5)), near);
assert.equal(JSON.stringify(run(flat, 1000, 700, [], 5)), near);
// a slide moves the ground with the finger
flat.slide(40, 0, 860);
const [sx, sy] = screen(run(flat, 1440, 860, []), spot, 1440, 860);
assert.ok(Math.abs(sx - qx - 40) < 6 && Math.abs(sy - qy) < 6, JSON.stringify([qx, qy, sx, sy]));
// far slides and zooms stay over the circuit
for (let i=0;i<200;i++) { flat.slide(500, 300, 860); flat.zoom(0.5, 10, 10, 1440, 860); flat.turn(90, 400); }
const far = run(flat, 1440, 860, []);
assert.ok(far.position.every(Number.isFinite) && far.dist >= 29 && far.position[1] > 0);
flat.reset();
assert.ok(Math.abs(run(flat, 1440, 860, [], 4).dist - JSON.parse(first).dist) < 60);
""",
    "a_new_circuit_is_framed_at_once": """
const cam = fixedCamera(() => 0); run(cam, 1440, 860, []); cam.zoom(0.2, 700, 400, 1440, 860); run(cam, 1440, 860, []);
const next = { id: "next", length: 900, centerline: [[5000,5000],[5300,5000],[5300,5150],[5000,5150]] };
const view = cam.update(next, 1440, 860, () => [], 1/60);
for (const [x, y] of next.centerline) { const [sx, sy] = screen(view, [x, 0, -y], 1440, 860); assert.ok(sx > 0 && sx < 1440 && sy > 0 && sy < 860); }
""",
    "names_do_not_cover_each_other": """
const text = []; let discs = 0;
const ctx = new Proxy({ measureText: s => ({ width: s.length * 8 }), fillText: (s, x, y) => text.push([s, x, y]), arc: () => discs++ },
  { get: (t, k) => k in t ? t[k] : () => {}, set: () => true });
const pack = Array.from({length: 22}, (_, i) => ({ id: i, x: 400, y: 100 + i * 20, size: 5, pos: i + 1, name: "TEAM " + i, color: "#ff8800", sel: i === 7, dim: i > 19 }));
const tags = new Map(); for (let i=0;i<60;i++) { text.length = 0; discs = 0; drawMarks(ctx, pack, tags, 1280, 720, 1/30); }
assert.equal(discs, 22);
const names = text.filter(t => t[0].startsWith("TEAM"));
assert.ok(names.some(t => t[0] === "TEAM 7") && names.length > 5);
for (const a of names) for (const b of names) if (a !== b && a[0] !== "TEAM 7" && b[0] !== "TEAM 7") assert.ok(Math.abs(a[2]-b[2]) >= 18 || Math.abs(a[1]-b[1]) >= (a[0].length + b[0].length) * 4 + 12, a + " / " + b);
const sides = JSON.stringify([...tags]); drawMarks(ctx, pack, tags, 1280, 720, 1/30); assert.equal(JSON.stringify([...tags]), sides);
""",
}


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
@pytest.mark.parametrize("case", CASES)
def test_fixed_camera(tmp_path, case):
    shutil.copy(ROOT / "static/js/three/fixed-camera.js", tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    (tmp_path / "case.js").write_text(SETUP + CASES[case])
    r = subprocess.run(["node", "case.js", ROOT / "static/fixtures/track.json"], cwd=tmp_path, text=True, capture_output=True)
    assert r.returncode == 0, r.stdout + r.stderr[-1500:]
