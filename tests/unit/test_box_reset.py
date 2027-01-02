"""POST /api/my/box puts a player's cars back in their box: between sessions only, like the setup."""
import hashlib
import json
import os
import threading
import types
import urllib.error
import urllib.request

os.environ.setdefault("PITWALL_NO_SANDBOX", "1")

import pytest

import server as S


@pytest.fixture
def ann(monkeypatch):
    """(post, ann's car on the track, the director's stand-in)"""
    S.SIM.__init__()
    car = S.Car(1, "ann", 1, os.path.join(S.ROOT, "examples", "template.py"), 0, "#fff")
    car.status = "track"
    day = types.SimpleNamespace(phase="race", endurance=False)
    day.uploads_open = lambda: day.phase in ("overnight", "break")
    monkeypatch.setattr(S.SIM, "cars", {car.name: car})
    monkeypatch.setattr(S.SIM, "director", day)
    monkeypatch.setitem(S.ACCOUNTS, "ann", {"hash": "x", "salt": "x"})
    monkeypatch.setitem(S.SESSIONS, hashlib.sha256(b"key").hexdigest(), "ann")
    srv = S.ThreadingHTTPServer(("127.0.0.1", 0), S.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()

    def post(path):
        q = urllib.request.Request("http://127.0.0.1:%d%s" % (srv.server_address[1], path), data=b"{}", headers={"Authorization": "Bearer key"})
        try:
            with urllib.request.urlopen(q, timeout=10) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())
    yield post, car, day
    srv.shutdown()
    srv.server_close()
    S.SIM.__init__()


@pytest.mark.parametrize("phase", ("quali", "grid", "race", "results"))
def test_a_car_stays_where_it_is_during_a_session(ann, phase):
    post, car, day = ann
    day.phase = phase
    code, said = post("/api/my/box")
    assert (code, car.status) == (409, "track") and "session" in said["error"]


def test_between_sessions_it_goes_to_its_box(ann):
    post, car, day = ann
    day.phase = "break"
    assert post("/api/my/box")[0] == 200 and car.status == "boxed"
