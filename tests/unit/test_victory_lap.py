"""The broadcast may animate official results, but must never change the live standings."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_finish_and_next_circuit(tmp_path):
    root = Path(__file__).resolve().parents[2] / "static"
    for module in ("store", "pace", "fmt"):
        shutil.copy(root / "js" / (module + ".js"), tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { S, ingest, interpCars, select, setTrack, victoryCar } from "./store.js";
const track = JSON.parse(readFileSync(process.argv[1]));
setTrack(track);
const cars = [{ id: 1, name: "other#1", x: 10, y: 10 }, { id: 2, name: "win#2", x: 20, y: 20 }];
const snap = { t: 12, track_id: "classic", cars, race: { phase: "race", flag: true } };
ingest(snap);
select(1);
assert.equal(victoryCar(), null);
const results = { rows: [{ car: "win#2", classified: true }] };
const race = { phase: "results", results, results_at: Date.now()/1000, results_s: 120 };
ingest({...snap, race});
assert.equal(S.snaps.length, 1);
assert.equal(interpCars(12)[0].id, 2);
const start = victoryCar(race.results_at);
assert.ok(start.x === track.centerline[0][0] && start.y === track.centerline[0][1]);
const mid = victoryCar(race.results_at + 55);
assert.ok(mid.v > 0 && Number.isFinite(mid.h) && mid.x !== start.x);
assert.equal(victoryCar(race.results_at + 120), null);
assert.equal(cars[1].x, 20);
assert.equal(S.locked, 1);
results.rows[0].classified = false;
assert.equal(victoryCar(), null);
results.rows[0].classified = true;
ingest({...snap, race: {phase:"break", results}, t: 0, track_id:"new"});
assert.deepEqual(interpCars(0), []);
setTrack({...track, id:"new"});
for (let i=0;i<200;i++) ingest({...snap, race:{phase:"break"}, t:0, track_id:"new"});
assert.ok(S.snaps.length <= 100);
ingest({...snap, race:{phase:"quali"}, t:1, track_id:"new"});
assert.equal(S.snaps.length, 1);
assert.equal(interpCars(1).length, 2);
assert.equal(S.locked, 1);
""", str(root / "fixtures/track.json")], cwd=tmp_path, check=True)
