"""The 3D view draws the land the physics uses: static/js/three/hills.js against race/hills.py."""
import json
import os
import shutil
import subprocess

import numpy as np
import pytest

from trackgen import generate

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.mark.skipif(not shutil.which("node"), reason="needs node")
def test_the_view_and_the_physics_share_one_land(tmp_path):
    t = generate(77, "flowing")
    rng = np.random.default_rng(1)
    xy = np.concatenate([np.array(t.pts)[::40], rng.uniform(-1500, 1500, (60, 2))])
    three = os.path.join(ROOT, "static", "vendor", "three", "build", "three.module.min.js")
    with open(os.path.join(ROOT, "static", "js", "three", "hills.js"), encoding="utf-8") as f:
        code = f.read().replace('from "three"', "from " + json.dumps("file://" + three))
    (tmp_path / "hills.mjs").write_text(code, encoding="utf-8")
    (tmp_path / "run.mjs").write_text("""
import * as H from "./hills.mjs";
import * as THREE from %s;
const [hills, points] = %s;
const flat = H.height(points[0][0], -points[0][1]);
H.setLand({ hills });
const z = points.map(([x, y]) => H.height(x, -y));
// culling: something on the hilltop is in view only where the land puts it
const cam = new THREE.PerspectiveCamera(20, 1, 1, 5000);
cam.position.set(points[0][0], 2, -points[0][1]);
const p = new THREE.Vector3(points[9][0], 1, -points[9][1]);
cam.lookAt(H.lifted(p.clone(), cam.position)); cam.updateMatrixWorld();
const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
const eye = f.landEye - H.height(cam.position.x, cam.position.z), seen = f.intersectsSphere(new THREE.Sphere(p, 0.5));
H.setLand({});
console.log(JSON.stringify({ flat, z, eye, seen, off: H.height(points[5][0], -points[5][1]),
  patched: THREE.ShaderChunk.project_vertex.includes("onLand( mvPosition )") && THREE.ShaderLib.sprite.vertexShader.includes("onLand") }));
""" % (json.dumps("file://" + three), json.dumps([t.meta["hills"], xy.tolist()])), encoding="utf-8")
    r = subprocess.run(["node", str(tmp_path / "run.mjs")], capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr[-2000:]
    out = json.loads(r.stdout)
    assert np.allclose(out["z"], t.hills.height(xy[:, 0], xy[:, 1]), atol=1e-6) and np.ptp(out["z"]) > 10
    assert out["flat"] == 0 and out["off"] == 0         # no hills before a hilly track, none after it
    assert abs(out["eye"]) < 1e-3 and out["seen"]
    assert out["patched"]
