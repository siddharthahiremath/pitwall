"""Rally liveries and car parts: rally/livery.py (validation, storage) and the /api/livery routes of a real standalone rally server process."""
import base64
import hashlib
import json
import os
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zlib

import pytest

from rally import livery as LV

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


# ---------------------------------------------------------------- tiny image makers
def _chunk(typ, body):
    return struct.pack(">I", len(body)) + typ + body + struct.pack(">I", zlib.crc32(typ + body) & 0xFFFFFFFF)


def png(w=8, h=8, extra=b""):
    raw = b"".join(b"\x00" + b"\x20\x80\xf0\xff" * w for _ in range(h))
    return LV.PNG_SIG + _chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)) + extra + _chunk(b"IDAT", zlib.compress(raw)) + _chunk(b"IEND", b"")


def jpeg(w=16, h=12):
    sof = b"\xff\xc0" + struct.pack(">HBHHB", 11, 8, h, w, 1) + b"\x01\x11\x00"
    return b"\xff\xd8" + sof + b"\xff\xda\x00\x08\x01\x01\x00\x00\x3f\x00" + b"\x00" * 8 + b"\xff\xd9"


def webp_lossy(w=20, h=10):
    chunk = b"\x00" * 3 + b"\x9d\x01\x2a" + struct.pack("<HH", w, h) + b"\x00" * 6
    body = b"WEBP" + b"VP8 " + struct.pack("<I", len(chunk)) + chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def webp_lossless(w=33, h=17):
    bits = (w - 1) | ((h - 1) << 14)
    chunk = b"\x2f" + struct.pack("<I", bits) + b"\x00" * 6
    body = b"WEBP" + b"VP8L" + struct.pack("<I", len(chunk)) + chunk
    return b"RIFF" + struct.pack("<I", len(body)) + body


def decal(**kw):
    d = {"p": [0.1, 0.9, 0.1], "n": [0, 1, 0], "r": 0.5, "w": 0.6, "h": 0.4, "d": 0.3, "o": 1, "f": 0, "m": 0, "a": [0, 0, 1, 1]}
    d.update(kw)
    return d


def body(decals=None, image=None):
    return {"decals": [decal()] if decals is None else decals, "atlas": base64.b64encode(image or png()).decode()}


# ---------------------------------------------------------------- module: images
def test_accepts_png_jpeg_webp_and_reports_sizes():
    assert LV.inspect_image(png(8, 6))[:3] == ("image/png", 8, 6)
    assert LV.inspect_image(jpeg(16, 12))[:3] == ("image/jpeg", 16, 12)
    assert LV.inspect_image(webp_lossy(20, 10))[:3] == ("image/webp", 20, 10)
    assert LV.inspect_image(webp_lossless(33, 17))[:3] == ("image/webp", 33, 17)


def test_png_ancillary_chunks_are_stripped():
    out = LV.inspect_image(png(extra=_chunk(b"tEXt", b"Comment\x00secret")))[3]
    assert b"tEXt" not in out and b"secret" not in out


@pytest.mark.parametrize("raw", [
    b"", b"GIF89a" + b"\x00" * 40, b"BM" + b"\x00" * 60,
    b'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>',
    b'<?xml version="1.0"?><svg/>', b"%PDF-1.4 hello", b"MZ\x90\x00" + b"\x00" * 60,
    LV.PNG_SIG + b"junk", png()[:-20],                                    # bad PNG / truncated
    b"\xff\xd8\xff\xe0" + b"\x00" * 30,                                      # JPEG magic, no frame header
    b"RIFF\x04\x00\x00\x00WEBPVP8 ",                                        # truncated WebP
])
def test_rejects_bad_magic_svg_and_corrupt(raw):
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(raw)


def test_png_bad_crc_rejected():
    raw = bytearray(png())
    raw[20] ^= 0xFF
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(bytes(raw))


def test_oversize_dimensions_and_bytes():
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(png(2049, 1))
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(jpeg(4000, 10))
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(webp_lossy(5000, 5000))
    assert LV.inspect_image(png(2048, 1))[1] == 2048
    big = png() + b"\x00" * LV.MAX_IMAGE
    with pytest.raises(LV.LiveryError):
        LV.inspect_image(big)


# ---------------------------------------------------------------- module: decals
def test_decals_are_clamped_and_normalised():
    out = LV.validate_decals([decal(p=[99, -99, 0], w=50, h=0, d=9, o=7, n=[0, 1.5, 0], r=1000)])[0]
    assert out["p"] == [3.0, -3.0, 0.0] and out["w"] == 4.0 and out["h"] == 0.02 and out["d"] == 1.0 and out["o"] == 1.0
    assert out["n"] == [0.0, 1.0, 0.0] and out["r"] == 7.0


def test_too_many_decals():
    LV.validate_decals([decal()] * LV.MAX_DECALS)
    with pytest.raises(LV.LiveryError):
        LV.validate_decals([decal()] * (LV.MAX_DECALS + 1))


@pytest.mark.parametrize("bad", [
    {"w": float("nan")}, {"w": float("inf")}, {"p": [0, float("-inf"), 0]}, {"r": None}, {"w": "0.5"}, {"w": True},
    {"p": [0, 0]}, {"n": [0, 0, 0]}, {"n": "up"}, {"a": [0, 0, 0, 1]}, {"a": [0, 0, 2, 1]}, {"a": [0.5, 0, 0.4, 1]}, {"m": 2}, {"f": "yes"},
])
def test_bad_decal_values(bad):
    with pytest.raises(LV.LiveryError):
        LV.validate_decals([decal(**bad)])


def test_non_finite_json_literals_are_rejected_by_the_parser_path():
    raw = json.dumps(body([decal(w=1.0)])).replace('"w": 1.0', '"w": NaN')    # python's json accepts NaN: validation must catch it
    parsed = json.loads(raw)
    with pytest.raises(LV.LiveryError):
        LV.parse_request(parsed)


def test_parse_request_errors():
    with pytest.raises(LV.LiveryError):
        LV.parse_request(body([]))                       # no decals
    with pytest.raises(LV.LiveryError):
        LV.parse_request({"decals": [decal()]})          # no atlas
    with pytest.raises(LV.LiveryError):
        LV.parse_request({"decals": [decal()], "atlas": "***not base64***"})
    with pytest.raises(LV.LiveryError):
        LV.parse_request(body(image=b"<svg/>"))
    decals, ctype, raw = LV.parse_request(body())
    assert ctype == "image/png" and raw[:8] == LV.PNG_SIG and len(decals) == 1


# ---------------------------------------------------------------- module: storage
def test_storage_roundtrip_revs_and_clear(tmp_path):
    root = str(tmp_path / "lv")
    d, ct, raw = LV.parse_request(body())
    r1 = LV.save(root, "alice", d, ct, raw)
    r2 = LV.save(root, "alice", d, ct, raw)
    assert r2 > r1
    meta = LV.load_meta(root, "alice")
    assert meta["rev"] == r2 and LV.public_doc(meta)["decals"] == d
    assert LV.load_atlas(root, "alice") == ("image/png", raw, r2)
    assert LV.revs(root) == {"alice": r2}
    assert LV.clear(root, "alice") and not LV.clear(root, "alice")
    assert LV.load_meta(root, "alice") is None and LV.revs(root) == {}
    assert not [f for f in os.listdir(root) if f.endswith(".tmp")]


@pytest.mark.parametrize("name", ["../x", "..\\x", "a/b", "ab", "A" * 3, "x" * 17, "1abc", "a b c", "", "con\x00", "alice.json", "a..", None, 5])
def test_path_traversal_and_bad_names(tmp_path, name):
    assert not LV.valid_user(name)
    assert LV.load_meta(str(tmp_path), name) is None and LV.load_atlas(str(tmp_path), name) is None
    if isinstance(name, str):
        with pytest.raises(LV.LiveryError):
            LV.save(str(tmp_path), name, [], "image/png", png())
        with pytest.raises(LV.LiveryError):
            LV.clear(str(tmp_path), name)
    assert os.listdir(str(tmp_path)) == []


def test_rate_limit():
    st = {}
    assert LV.rate_ok(st, "a", 100.0)
    assert not LV.rate_ok(st, "a", 100.5)
    assert LV.rate_ok(st, "b", 100.5)
    assert LV.rate_ok(st, "a", 103.0)
    n = 0
    for i in range(100):
        n += LV.rate_ok(st, "z", 1000.0 + 3 * i)
    assert n == LV.MAX_PER_HOUR


# ---------------------------------------------------------------- the routes, on a real server
def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


@pytest.fixture(scope="module")
def server():
    """a standalone rally server (python -m rally.server) whose accounts are asked of a stand-in main server"""
    import threading
    from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
    people = {"tok-boss": {"user": "boss", "admin": True}, "tok-ann": {"user": "ann", "admin": False},
              "tok-bob": {"user": "bob", "admin": False}, "tok-cat": {"user": "cat", "admin": False}, "tok-dan": {"user": "dan", "admin": False}}

    class Main(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_GET(self):
            tok = self.headers.get("Authorization", "")[7:]
            body = json.dumps(people.get(tok, {"user": None, "admin": False}) if self.path == "/api/me" else {}).encode()
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
    main = ThreadingHTTPServer(("127.0.0.1", 0), Main)
    threading.Thread(target=main.serve_forever, daemon=True).start()
    tmp = tempfile.mkdtemp()
    port = free_port()
    env = dict(os.environ, PITWALL_DATA=tmp, PORT=str(port), HOST="127.0.0.1", PITWALL_PRACTICE_KEY="", PITWALL_DEMO="1",
               PITWALL_RALLY_FIELD="0", PITWALL_RALLY_TEST_ADMIN="", PITWALL_MAIN_API="http://127.0.0.1:%d" % main.server_address[1])
    p = subprocess.Popen([sys.executable, "-m", "rally.server"], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    base = "http://127.0.0.1:%d" % port
    for _ in range(200):
        try:
            urllib.request.urlopen(base + "/api/health", timeout=1).read()
            break
        except Exception:
            time.sleep(0.2)
    yield base, tmp
    p.terminate()
    try:
        p.wait(10)
    except Exception:
        p.kill()
    main.shutdown()
    shutil.rmtree(tmp, ignore_errors=True)


def call(base, path, body=None, token=None, raw=None, headers=None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(base + path, data=data, method="POST" if data is not None else "GET",
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {}), **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read(), r.headers
    except urllib.error.HTTPError as e:
        return e.code, e.read(), e.headers


def jcall(*a, **k):
    code, raw, hdr = call(*a, **k)
    return code, (json.loads(raw) if raw and "json" in hdr.get("Content-Type", "") else raw)


def test_routes(server):
    base, tmp = server
    boss = "tok-boss"
    ann, bob = "tok-ann", "tok-bob"
    good = body([decal(), decal(m=1, a=[0, 0, 0.5, 0.5])])

    assert jcall(base, "/api/livery", good)[0] == 401                                      # not logged in
    assert jcall(base, "/api/livery", good, token="nope")[0] == 401
    assert jcall(base, "/api/livery?user=ann")[0] == 404                                    # none yet
    assert jcall(base, "/api/livery/revs")[1] == {"revs": {}, "parts": {}}

    code, j = jcall(base, "/api/livery", good, token=ann)
    assert code == 200 and j["ok"] and isinstance(j["rev"], int)
    rev = j["rev"]
    assert jcall(base, "/api/livery", good, token=ann)[0] == 429                            # saves are rate limited

    code, doc = jcall(base, "/api/livery?user=ann")                                         # public read
    assert code == 200 and doc["rev"] == rev and len(doc["decals"]) == 2 and doc["decals"][1]["m"] == 1
    assert jcall(base, "/api/livery/revs")[1] == {"revs": {"ann": rev}, "parts": {}}

    code, raw, hdr = call(base, "/api/livery/atlas?user=ann&rev=%d" % rev)
    assert code == 200 and hdr["Content-Type"] == "image/png" and hdr["X-Content-Type-Options"] == "nosniff"
    assert raw[:8] == LV.PNG_SIG and "immutable" in hdr["Cache-Control"] and hdr["Content-Length"] == str(len(raw))
    assert call(base, "/api/livery/atlas?user=ann&rev=%d" % (rev - 1))[0] == 404          # a stale rev never gets newer bytes
    assert call(base, "/api/livery/atlas?user=ann")[2]["Cache-Control"] == "no-cache"
    code, _, hdr = call(base, "/api/livery/revs")
    assert call(base, "/api/livery/revs", headers={"If-None-Match": hdr["ETag"]})[0] == 304

    # path traversal and junk names never reach the filesystem
    for u in ("../accounts", "..%2Faccounts", "ann/../ann", "a", "", "ANN", "x" * 40, "ann.json"):
        assert call(base, "/api/livery?user=" + u)[0] in (400, 404), u
        assert call(base, "/api/livery/atlas?user=" + u)[0] in (400, 404), u

    # bad uploads
    time.sleep(2.1)
    assert jcall(base, "/api/livery", body(image=b'<svg xmlns="http://www.w3.org/2000/svg"/>'), token=bob)[0] == 400
    assert jcall(base, "/api/livery", body(image=b"GIF89a" + b"\x00" * 30), token=bob)[0] == 400
    assert jcall(base, "/api/livery", body(image=png(3000, 2)), token=bob)[0] == 400
    assert jcall(base, "/api/livery", body([decal()] * 13), token=bob)[0] == 400
    assert jcall(base, "/api/livery", {"decals": [decal(w=1e999)], "atlas": body()["atlas"]}, token=bob)[0] == 400
    assert jcall(base, "/api/livery", raw=b'{"decals":[{"p":[0,0,0],"n":[0,1,0],"r":0,"w":NaN,"h":1,"d":1,"o":1,"a":[0,0,1,1]}],"atlas":"%s"}' % body()["atlas"].encode(), token=bob)[0] == 400
    assert jcall(base, "/api/livery", raw=b"not json", token=bob)[0] == 400
    assert jcall(base, "/api/livery", raw=b"[1,2]", token=bob)[0] == 400
    try:                                                  # the server answers 413 and hangs up; the client may see the reset first
        assert jcall(base, "/api/livery", raw=json.dumps({"atlas": "A" * (LV.MAX_BODY + 10)}).encode(), token=bob)[0] == 413
    except (urllib.error.URLError, ConnectionError, OSError):
        pass
    assert jcall(base, "/api/livery?user=bob")[0] == 404                                    # nothing of it was stored

    # your own livery only; admins may only clear
    assert jcall(base, "/api/livery", dict(good, user="ann"), token=bob)[0] == 403
    assert jcall(base, "/api/livery", {"clear": True, "user": "ann"}, token=bob)[0] == 403
    assert jcall(base, "/api/livery?user=ann")[0] == 200
    assert jcall(base, "/api/livery", dict(good, user="ann"), token=boss)[0] == 403         # not even an admin writes for someone else
    code, j = jcall(base, "/api/livery", {"clear": True, "user": "ann"}, token=boss)
    assert code == 200 and j["cleared"] is True
    assert jcall(base, "/api/livery?user=ann")[0] == 404
    assert call(base, "/api/livery/atlas?user=ann")[0] == 404
    assert not os.path.exists(os.path.join(tmp, "liveries", "ann.atlas"))

    # clearing your own
    assert jcall(base, "/api/livery", good, token=bob)[0] == 200
    assert jcall(base, "/api/livery", {"clear": True}, token=bob)[1]["cleared"] is True
    assert jcall(base, "/api/livery/revs")[1] == {"revs": {}, "parts": {}}
    assert not [f for f in os.listdir(os.path.join(tmp, "liveries")) if f.endswith(".tmp")]


# ---------------------------------------------------------------- car parts (body kit and rims)
def test_parts_validation():
    ok = LV.validate_parts({"wing": "gt", "rim": "turbo", "rimc": "#C9CED6", "tyre": "red"})
    assert ok["wing"] == "gt" and ok["rim"] == "turbo" and ok["rimc"] == "#c9ced6" and ok["bumper_f"] == "stock" and ok["skirts"] == "none"
    assert set(ok) == set(LV.PART_OPTIONS) | {"rimc"}
    assert LV.is_stock(LV.validate_parts({})) and not LV.is_stock(ok)
    for bad in ({"wing": "rocket"}, {"wing": 3}, {"rim": None}, {"nope": "x"}, {"rimc": "red"}, {"rimc": "#12345"}, {"rimc": 5}, [], "x", None):
        with pytest.raises(LV.LiveryError):
            LV.validate_parts(bad)


def test_parts_storage_revs_and_clear(tmp_path):
    root = str(tmp_path)
    assert LV.parts_revs(root) == {} and LV.load_parts(root, "ann") is None
    r1 = LV.save_parts(root, "ann", {"wing": "ducktail", "mirrors": "none"})
    r2 = LV.save_parts(root, "ann", {"wing": "gt"})
    assert r2 > r1 > 0
    assert LV.load_parts(root, "ann")["parts"]["wing"] == "gt"
    pr = LV.parts_revs(root)
    assert pr["ann"]["rev"] == r2 and pr["ann"]["wing"] == "gt" and pr["ann"]["hood"] == "stock"
    assert LV.revs(root) == {}                                        # parts are not liveries: the livery revs ignore them
    LV.save(root, "ann", [], "image/png", png())                      # ... and a livery does not disturb the parts
    assert set(LV.revs(root)) == {"ann"} and LV.load_parts(root, "ann")["rev"] == r2
    assert LV.clear(root, "ann") and LV.load_parts(root, "ann")["rev"] == r2
    assert LV.save_parts(root, "ann", {}) == 0 and LV.parts_revs(root) == {}      # all stock = nothing stored
    assert LV.clear_parts(root, "ann") is False
    with open(os.path.join(root, "bob.parts.json"), "w") as f:                       # a hand-edited file never reaches viewers
        json.dump({"v": 1, "rev": 5, "parts": {"wing": "<script>"}}, f)
    assert LV.load_parts(root, "bob") is None and LV.parts_revs(root) == {}
    for bad in ("../x", "A", "a b", ""):
        with pytest.raises(LV.LiveryError):
            LV.save_parts(root, bad, {})


def test_part_ids_match_the_viewer():
    """static/rally/parts.js and rims.js hold the same option lists as rally/livery.py (a part the server accepts but the viewer does not know would be ignored)"""
    import re
    src = open(os.path.join(ROOT, "rally", "web", "parts.js"), encoding="utf-8").read()
    cat = src[src.index("export const CATALOG"):src.index("export const PART_KEYS")]
    js = {m.group(1): re.findall(r'\["([a-z_]+)", "[^"]+"\]', m.group(2)) for m in re.finditer(r"^  (\w+): \[\"[^\"]+\", (\[.*\])\],?$", cat, re.M)}
    rims = open(os.path.join(ROOT, "rally", "web", "rims.js"), encoding="utf-8").read()
    for name, key in (("RIM_STYLES", "rim"), ("SIDEWALLS", "tyre")):
        m = re.search(r"export const %s = \[(.*?)\];" % name, rims, re.S)
        js[key] = re.findall(r'\["([a-z]+)", "', m.group(1))
    assert {k: tuple(v) for k, v in js.items()} == LV.PART_OPTIONS


def test_parts_routes(server):
    base, tmp = server
    boss = "tok-boss"
    cat, dan = "tok-cat", "tok-dan"
    P = "/api/livery/parts"
    assert jcall(base, P, {"parts": {"wing": "gt"}})[0] == 401
    assert jcall(base, P, {"parts": {"wing": "bogus"}}, token=cat)[0] == 400
    assert jcall(base, P, {"parts": "gt"}, token=cat)[0] == 400
    assert jcall(base, P, {"parts": {"rimc": "#zzzzzz"}}, token=cat)[0] == 400
    assert jcall(base, P, raw=b"{not json", token=cat)[0] == 400
    assert jcall(base, P, raw=b"{" + b" " * 5000 + b"}", token=cat)[0] == 413
    code, j = jcall(base, P, {"parts": {"wing": "rally", "rim": "five", "rimc": "#d9b44a", "exhaust": "dual"}}, token=cat)
    assert code == 200 and j["ok"] and j["rev"] > 0
    revs = jcall(base, "/api/livery/revs")[1]
    assert revs["revs"] == {} and revs["parts"]["cat"] == dict(LV.validate_parts({"wing": "rally", "rim": "five", "rimc": "#d9b44a", "exhaust": "dual"}), rev=j["rev"])
    assert jcall(base, P, {"parts": {"wing": "gt"}}, token=cat)[0] == 429                       # one save every few seconds
    assert jcall(base, P, {"parts": {"wing": "gt"}, "user": "cat"}, token=dan)[0] == 403         # not for someone else
    assert jcall(base, P, {"clear": True, "user": "cat"}, token=dan)[0] == 403
    assert jcall(base, P, {"parts": {"wing": "gt"}, "user": "cat"}, token=boss)[0] == 403         # not even an admin writes for someone else
    code, j = jcall(base, P, {"clear": True, "user": "cat"}, token=boss)
    assert code == 200 and j["cleared"] is True
    assert "cat" not in jcall(base, "/api/livery/revs")[1]["parts"]
    assert jcall(base, P, {"clear": True}, token=dan)[1]["cleared"] is False
    assert jcall(base, P, {"parts": {}}, token=dan)[1]["rev"] == 0                                  # all stock stores nothing
    assert not [f for f in os.listdir(os.path.join(tmp, "liveries")) if f.endswith(".tmp")]
