"""Pit garage customisation: garage_design.py (validation) and /api/my/garage, /api/garage/<user>.json of a real server process."""
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

import pytest

import garage_design as GD

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


# ---------------------------------------------------------------- validation
def test_validate_normalises():
    out = GD.validate({"main": "#AABBCC", "accent": None, "floor": "#102030", "variant": 3, "banner": "  Blue\x00 <b>Flame</b> & \"co\"  ", "junk": 1})
    assert out == {"main": "#aabbcc", "floor": "#102030", "variant": 3, "banner": "Blue bFlame/b co"}
    assert GD.validate(out) == out                                   # a clean garage is a fixed point
    assert GD.validate({}) == {} and GD.validate({"banner": "   "}) == {}


@pytest.mark.parametrize("bad", [
    [], "x", None,
    {"main": "red"}, {"accent": "#12345"}, {"floor": 5}, {"main": "#12345g"},
    {"variant": 8}, {"variant": -1}, {"variant": 1.5}, {"variant": "2"}, {"variant": True},
    {"banner": 5}, {"banner": "x" * (GD.MAX_BANNER + 1)}, {"banner": "y" * 500},
])
def test_validate_rejects(bad):
    with pytest.raises(GD.GarageError):
        GD.validate(bad)


def test_banner_never_keeps_markup():
    for s in ("<script>alert(1)</script>", "a&b", "it's \"q\"", "back\\slash `tick`", "tab\tnew\nline"):
        try:
            b = GD.validate({"banner": s}).get("banner", "")
        except GD.GarageError:          # too long once cleaned is also a fine answer
            continue
        assert not any(ch in b for ch in "<>&\"'`\\\t\n"), (s, b)


def test_rate():
    last = {}
    assert GD.rate_ok(last, "a", 100.0) and not GD.rate_ok(last, "a", 101.0) and GD.rate_ok(last, "a", 104.0) and GD.rate_ok(last, "b", 101.0)


def test_variants_match_the_viewer():
    js = open(os.path.join(ROOT, "static", "js", "three", "pitlane.js"), encoding="utf8").read()
    names = js.split("export const PIT_VARIANTS = [", 1)[1].split("]", 1)[0]
    assert names.count('"') // 2 == GD.VARIANTS


# ---------------------------------------------------------------- the routes
def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture(scope="module")
def server():
    tmp = tempfile.mkdtemp()
    port = free_port()
    env = dict(os.environ, PITWALL_DATA=tmp, PORT=str(port), PITWALL_CARS="3", PITWALL_NO_PREGEN="1", PITWALL_SAME_ORIGIN="1",
               PITWALL_PRACTICE="1", PITWALL_PRACTICE_PORT=str(free_port()), PITWALL_SUPPORT_PORT=str(free_port()), PITWALL_F3_PORT=str(free_port()), PITWALL_RALLY_PORT=str(free_port()))
    p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    base = "http://127.0.0.1:%d" % port
    for _ in range(150):
        try:
            urllib.request.urlopen(base + "/api/track", timeout=1)
            break
        except Exception:
            time.sleep(0.1)
    yield base, tmp
    p.terminate()
    try:
        out = p.communicate(timeout=5)[0]
    except Exception:
        p.kill()
        out = ""
    assert "Traceback" not in out, out[-3000:]
    shutil.rmtree(tmp, ignore_errors=True)


def call(base, method, path, body=None, token=None, raw=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(base + path, data=data, method=method,
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    try:
        with urllib.request.urlopen(req, timeout=8) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def test_garage_routes(server):
    base, tmp = server
    G = "/api/my/garage"
    code, r = call(base, "POST", "/api/signup", {"agree": True, "user": "garagist", "password": "correct horse 61"})
    assert code == 200, r
    tok = r["token"]

    assert call(base, "GET", G)[0] == 401 and call(base, "POST", G, {"garage": {}})[0] == 401      # logged out
    assert call(base, "GET", "/api/garage/garagist.json")[0] == 404                                   # nothing saved yet
    code, r = call(base, "GET", G, token=tok)
    assert code == 200 and r["garage"] == {} and r["gv"] is None and r["variants"] == GD.VARIANTS

    for bad in ({"garage": {"main": "red"}}, {"garage": {"variant": 99}}, {"garage": {"banner": "z" * 40}}, {"garage": "x"}, {"garage": None}):
        assert call(base, "POST", G, bad, tok)[0] == 400, bad
    assert call(base, "POST", G, raw=b"{nope", token=tok)[0] == 400

    code, r = call(base, "POST", G, {"garage": {"main": "#112233", "accent": "#FFD60A", "variant": 5, "banner": "<i>Pit</i> & Co"}}, tok)
    assert code == 200 and r["garage"] == {"main": "#112233", "accent": "#ffd60a", "variant": 5, "banner": "iPit/i Co"}, r
    gv = r["gv"]
    assert gv and call(base, "POST", G, {"garage": {"variant": 1}}, tok)[0] == 429                    # one save every few seconds

    code, pub = call(base, "GET", "/api/garage/garagist.json?v=" + gv)                                # public, no login
    assert code == 200 and pub == r["garage"]
    assert call(base, "GET", "/api/garage/nobody_here.json")[0] == 404
    assert call(base, "GET", "/api/garage/..%2fx.json")[0] == 404
    code, mine = call(base, "GET", G, token=tok)
    assert mine["gv"] == gv and mine["garage"] == pub

    time.sleep(3.1)                                                                                   # a clear removes it and the version tag
    code, r = call(base, "POST", G, {"clear": True}, tok)
    assert code == 200 and r["gv"] is None
    assert call(base, "GET", "/api/garage/garagist.json")[0] == 404
    code, r = call(base, "GET", G, token=tok)
    assert r["garage"] == {} and r["gv"] is None


def test_customizer_route_and_alias(server):
    base, _ = server
    for path in ("/customizer", "/customizer.html", "/livery", "/livery.html"):
        with urllib.request.urlopen(base + path, timeout=8) as r:
            body = r.read().decode()
        assert "<title>PITWALL · Customizer</title>" in body and "livery designer" not in body.lower(), path
