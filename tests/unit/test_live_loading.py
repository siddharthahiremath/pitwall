"""Critical path of a viewer joining a race."""
import gzip
import json
import re
from pathlib import Path
import shutil
import subprocess

import pytest


def test_track_payload_follows_circuit_replacement(monkeypatch):
    import server

    monkeypatch.setattr(server, "_track_cache", None)
    monkeypatch.setattr(server, "GEOM", {"id": "one"})
    raw, zipped, tag = server.track_response()
    assert gzip.decompress(zipped) == raw
    assert json.loads(raw) == server.GEOM
    assert server.track_response()[1] is zipped

    monkeypatch.setattr(server, "GEOM", {"id": "two"})
    new, compressed, new_tag = server.track_response()
    assert new_tag != tag
    assert json.loads(gzip.decompress(compressed)) == json.loads(new) == server.GEOM


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_join_while_state_is_decoding_and_reconnect(tmp_path):
    js = Path(__file__).resolve().parents[2] / "static/js"
    for module in ("store", "pace", "fmt", "net", "quality", "playout"):
        shutil.copy(js / (module + ".js"), tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
import { TransformStream } from "node:stream/web";
globalThis.window = globalThis;
globalThis.location = { origin: "http://localhost", search: "" };
globalThis.document = { addEventListener() {} };
globalThis.addEventListener = globalThis.setTimeout = globalThis.setInterval = () => {};
globalThis.fetch = async () => ({ ok: true, json: async () => ({ id: "classic" }) });
globalThis.WebSocket = class { send() {} };
// Identity transform keeps the async reader/writer ordering of the v4 inflater.
globalThis.DecompressionStream = class extends TransformStream { constructor() { super(); } };
let now = 100;
globalThis.performance = { now: () => now };
const { S } = await import("./store.js");
const { start, socket, setView } = await import("./net.js");
setView("3d");
await start();
const ws = socket();
ws.onopen();
const state = JSON.stringify({ cars: [{ id: 1, name: "team#1" }], track_id: "classic" });
ws.onmessage({ data: new TextEncoder().encode("\\x04" + state + "\\n").buffer });
const pos = new DataView(new ArrayBuffer(38));
pos.setUint8(0, 3);
pos.setUint16(9, 1, true);
pos.setUint32(11, 1, true);
function send(t) {
  pos.setFloat64(1, t, true);
  ws.onmessage({ data: pos.buffer.slice(0) });
}
send(1);
send(2);
assert.equal(S.latest, null);
await new Promise(setImmediate);
assert.equal(S.latest.t, 2);
assert.equal(S.latest.cars[0].id, 1);
assert.equal(S.snaps.length, 1);
// A reconnect sends the most recent events again. Preserve new events and
// allow the same IDs after a race change or a reset of the server counter.
const { on } = await import("./store.js");
const { feedStale } = await import("./net.js");
const ids = [];
on("events", events => ids.push(...events.map(e => e.id)));
async function backlog(race_id, ev, events) {
  const full = { ...JSON.parse(state), race: { race_id, phase: "race" }, ev, events: events.map(id => ({ id })) };
  ws.onmessage({ data: new TextEncoder().encode("\\x04" + JSON.stringify(full) + "\\n").buffer });
  await new Promise(setImmediate);
  // eight seconds of positions: longer than anything waits before it is on screen
  for (let i = 0; i < 40; i++) { now += 200; send(t += 0.2); }
}
let t = 2;
await backlog("one", 42, [42]);
assert.equal(feedStale(), false);
now += 4000;
assert.equal(feedStale(), true);
await backlog("one", 42, [42]);
assert.equal(feedStale(), false);
await backlog("one", 43, [42, 43]);
await backlog("two", 43, [43]);
await backlog("two", 1, [1]);
assert.deepEqual(ids, [42, 43, 43, 1]);
"""], cwd=tmp_path, check=True)


def test_an_error_from_a_feed_is_not_a_state(tmp_path):
    """The endurance feed answers 404 once its race is over: the page keeps what it has and says so itself."""
    js = Path(__file__).resolve().parents[2] / "static/js"
    for module in ("store", "pace", "fmt", "net", "quality", "playout"):
        shutil.copy(js / (module + ".js"), tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", """
import assert from "node:assert/strict";
const wait = setImmediate;
globalThis.window = globalThis;
globalThis.location = { origin: "http://localhost", search: "" };
globalThis.document = { addEventListener() {} };
globalThis.addEventListener = globalThis.setTimeout = globalThis.setInterval = () => {};
let polls = 0;
globalThis.fetch = async (url) => String(url).includes("/api/snapshot")
  ? (polls++, { ok: false, status: 404, text: async () => '{"error":"there is no endurance race on"}' })
  : { ok: true, json: async () => ({ id: "classic" }) };
globalThis.WebSocket = class { constructor() { throw new Error("refused"); } };
const { S, on } = await import("./store.js");
const { start } = await import("./net.js");
S.latest = { cars: [], track_id: "classic", t: 5, race: { phase: "break" } };
let sessions = 0;
on("session", () => sessions++);
start();
for (let i = 0; i < 20; i++) await new Promise((r) => wait(r));
assert.ok(polls > 0);
assert.equal(sessions, 0);
assert.equal(S.latest.t, 5);
"""], cwd=tmp_path, check=True)


def test_cloudflare_serves_live_and_shared_links():
    """Full-page feed switches and shared links must reach the client router."""
    static = Path(__file__).resolve().parents[2] / "static"
    rewrites = set()
    for line in (static / "_redirects").read_text().splitlines():
        fields = line.split("#", 1)[0].split()
        if fields[1:] == ["/", "200"]:
            rewrites.add(fields[0])
    feeds = ["/race-b", "/f3", "/practice", "/demo", "/endurance", "/endurance-f2", "/endurance-f3"]
    pages = ["/schedule", "/race/:id", "/standings", "/team/:name", "/team/:name/telemetry"]
    # Cloudflare matches the path before the query string (including ?decisions=1).
    missing = {path + slash for path in feeds + pages for slash in ("", "/")} - rewrites
    assert not missing, sorted(missing)
    # A page added to the router needs its line here too, or its links only work from inside the site.
    routes = set(re.findall(r'^\s*route\("(/[^"]+)"', (static / "js/main.js").read_text(), re.M))
    covered = lambda p: p in rewrites or any(r.endswith("/*") and p.startswith(r[:-1]) for r in rewrites) or (static / (p[1:] + ".html")).exists()
    assert "/results/:division/:number" in routes and not (lost := sorted(p for p in routes if not covered(p))), lost
