"""GET /api/benchmarks on a real server: empty at first, then what results.json holds, and never more than that."""
import json
import os
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture
def serve(tmp_path):
    procs = []

    def run(**env):
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        e = dict(os.environ, PITWALL_DATA=str(tmp_path), PORT=str(port), PITWALL_PRACTICE="0", PITWALL_SUPPORT="0", PITWALL_NO_PREGEN="1", **env)
        p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=e, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        procs.append(p)
        for _ in range(150):
            try:
                return p, lambda path="/api/benchmarks": json.load(urllib.request.urlopen("http://127.0.0.1:%d%s" % (port, path), timeout=5))
            except OSError:
                time.sleep(0.1)
    yield run
    for p in procs:
        p.kill()


def ready(get):
    for _ in range(150):
        try:
            return get()
        except OSError:
            time.sleep(0.1)
    raise AssertionError("no answer")


@pytest.mark.process
def test_the_endpoint(serve, tmp_path):
    (tmp_path / "bots").mkdir()
    (tmp_path / "accounts.json").write_text(json.dumps({"ann": {"color": "#112233", "salt": "s3cret", "hash": "h4sh"}}))
    p, get = serve()
    got = ready(get)
    assert got["on"] and not got["running"] and got["versions"] == [] and got["h2h"] == {} and got["last"] is None
    p.terminate()
    assert "Traceback" not in p.communicate(timeout=20)[0]

    os.makedirs(tmp_path / "benchmark", exist_ok=True)
    solo = {"kind": "solo", "key": "ann:1", "game": "g", "quali": 60, "stint": 250, "laps": 4, "inc": 0, "out": None, "at": 1}
    (tmp_path / "benchmark" / "results.json").write_text(json.dumps({"round": 3, "teams": {
        "ann": [{"n": 1, "hash": "abcdef0123456789", "at": 5}], "gone": [{"n": 1, "hash": "x", "at": 5}]},
        "sessions": [dict(solo, id="1-%d" % e, event=e) for e in range(3)] + [dict(solo, id="2-1", event=0, key="gone:1")]}))
    p, get = serve(PITWALL_BENCHMARK="0")
    got = ready(get)
    for _ in range(50):                     # (its thread reads the file)
        if got["versions"]:
            break
        time.sleep(0.1)
        got = get()
    assert got["on"] is False
    assert [(v["owner"], v["n"], v["color"], v["solo"]) for v in got["versions"]] == [("ann", 1, "#112233", 3)]
    assert got["versions"][0]["scores"]["quali"][0] == 100
    assert not [x for x in ("s3cret", "h4sh", "abcdef", "gone", "seed") if x in json.dumps(got)]
