"""The tyre card must not hand a network image URL to each new SVG."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_tyre_outline_is_shared_across_redraws(tmp_path):
    js = Path(__file__).resolve().parents[2] / "static/js"
    (tmp_path / "ui").mkdir()
    shutil.copy(js / "ui/wheel-temps.js", tmp_path / "ui")
    shutil.copy(js / "fmt.js", tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
const host = { dataset: {}, classList: { toggle() {} }, style: { setProperty() {} } };
const car = { id: 1, tyre: "medium", temps: [70, 90, 95, 110] };
const requests = [];
let urls = 0;
URL.createObjectURL = () => "blob:car-" + ++urls;
for (const ok of [true, false]) {
  const { wheelTemperatures: paint } = await import("./ui/wheel-temps.js?ok=" + ok);
  requests.length = 0;
  globalThis.fetch = async path => { requests.push(path); return { ok, blob: async () => ({}) }; };
  assert.equal(paint({}, host), "");
  assert.equal(requests.length, 0);
  for (let i = 0; i < 20; i++) assert.doesNotMatch(paint(car, host), /<image/);
  await new Promise(setImmediate);
  for (let i = 0; i < 100; i++) {
    const html = paint({ ...car, id: i }, host);
    assert.match(html, /Front left.*Cold/);
    assert.match(html, /Rear right.*Hot/);
    if (ok) assert.match(html, /<image href="blob:car-1"/);
    else assert.doesNotMatch(html, /<image/);
    assert.doesNotMatch(html, /car_nova_top/);
  }
  assert.deepEqual(requests, ["/assets/car_nova_top.png"]);
}
assert.equal(urls, 1);
"""], cwd=tmp_path, check=True)
