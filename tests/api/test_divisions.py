"""Exercise the main server and both live support processes with a one-team grid cap."""
import hashlib
import json
import os
import subprocess
import sys
import time
import urllib.request

import pytest

from tests.api.test_http import ROOT, free_port, get, post, server


def test_three_grids(tmp_path):
    (tmp_path / "bots").mkdir()
    names = ("alpha", "bravo", "charlie")
    (tmp_path / "accounts.json").write_text(json.dumps({k: {"color": "#777777"} for k in names}))
    for name in names:
        (tmp_path / "bots" / (name + ".py")).write_text("API=3\ndef drive(s): return {'line':0}\n")
    port = free_port()
    env = dict(os.environ, PITWALL_DATA=str(tmp_path), PORT=str(port), PITWALL_CARS="2",
               PITWALL_NO_PREGEN="1", PITWALL_PRACTICE="0", PITWALL_RACE_TEAMS="1",
               PITWALL_LAUNCH_AT=str(time.time()+6), PITWALL_BREAKS="1", PITWALL_QUALI_S="2",
               PITWALL_SUPPORT_PORT=str(free_port()), PITWALL_F3_PORT=str(free_port()))
    base = "http://127.0.0.1:%d" % port
    proc = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env)
    try:
        for _ in range(100):
            time.sleep(.2)
            if not (tmp_path / "divisions.json").exists():
                continue
            levels = get(base, "/api/divisions")["teams"]
            assert sorted(levels.values()) == [1, 2, 3]
            grids = [get(base, path + "/api/snapshot") for path in ("", "/race-b", "/f3")]
            if all(g["phase"] == "grid" and len(g["cars"]) == 2 and
                   all(c["api"] == 3 and c["bat"] is not None for c in g["cars"]) for g in grids):
                for i, g in enumerate(grids, 1):
                    assert all(levels[c["owner"]] == i for c in g["cars"])
                assert len({g["race"]["race_id"] for g in grids}) == 1
                return
        raise AssertionError("Not all three grids loaded")
    finally:
        proc.terminate()
        proc.wait(timeout=12)


def test_three_qualifyings(tmp_path):
    """Once divisions exist, each one qualifies in its own server at the same time, then all three grids form together."""
    (tmp_path / "bots").mkdir()
    levels = dict(alpha=1, bravo=2, charlie=3)
    (tmp_path / "sessions.json").write_text(json.dumps({hashlib.sha256(k.encode()).hexdigest(): k for k in levels}))
    updated = "API=2\ndef drive(s): return {'throttle': 0.5}\n"
    (tmp_path / "accounts.json").write_text(json.dumps({k: {"color": "#777777"} for k in levels}))
    (tmp_path / "divisions.json").write_text(json.dumps(dict(race_id="before", teams=levels, pending=[], changes={})))
    setup = dict(downforce=6, drag=4, battery=4, tyres=5, weight=5)
    for name in levels:
        (tmp_path / "bots" / (name + ".py")).write_text(
            "API=3\ndef setup(ctx): return %r\ndef drive(s): return {'line':0}\n" % setup)
    port = free_port()
    env = dict(os.environ, PITWALL_DATA=str(tmp_path), PORT=str(port), PITWALL_CARS="2",
               PITWALL_NO_PREGEN="1", PITWALL_PRACTICE="0", PITWALL_RACE_TEAMS="1",
               PITWALL_LAUNCH_AT=str(time.time()+6), PITWALL_BREAKS="1", PITWALL_QUALI_S="15",
               PITWALL_SUPPORT_PORT=str(free_port()), PITWALL_F3_PORT=str(free_port()))
    base = "http://127.0.0.1:%d" % port
    proc = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env)
    try:
        qualified = None
        deployed = False
        for _ in range(240):
            time.sleep(.25)
            try:
                feeds = [get(base, path + "/api/snapshot") for path in ("", "/race-b", "/f3")]
            except OSError:
                continue                       # still starting
            phases = {f["phase"] for f in feeds}
            if phases == {"quali"} and all(f["cars"] for f in feeds):
                assert [[c["name"] for c in f["cars"]] for f in feeds] == [["alpha#1"], ["bravo#1"], ["charlie#1"]]
                assert len({f["race"]["race_id"] for f in feeds}) == 1
                ends = [f["race"]["quali_ends_at"] for f in feeds]
                assert max(ends) - min(ends) < .01
                qualified = [f["cars"][0]["id"] for f in feeds]
                if not deployed and all(f["cars"][0]["api"] == 3 and f["cars"][0]["alive"] for f in feeds):
                    if any(get(base, "/api/" + feed + "/live").get("phase") != "quali" for feed in ("race-b", "f3")):
                        continue
                    for owner in levels:
                        req = urllib.request.Request(base + "/api/my/status", headers={"Authorization": "Bearer " + owner})
                        with urllib.request.urlopen(req, timeout=5) as response:
                            status = json.load(response)
                        assert status["running"] and list(status["cars"]) == [owner + "#1"]
                    broken = "API=3\ndef drive(s): raise ValueError('bad update')\n"
                    code, reply = post(base, "/api/my/bot", {"code": broken}, "bravo")
                    assert code == 400 and reply["kept_old"]
                    code, reply = post(base, "/api/my/bot", {"code": updated}, "charlie")
                    assert code == 200 and reply["swapped"] and reply["f3"]
                    assert (tmp_path / "bots/charlie.py").read_text() == updated
                    deployed = True
            if phases == {"grid"} and all(len(f["cars"]) == 2 for f in feeds):
                assert qualified, "the grids formed without three separate qualifyings"
                for f, owner in zip(feeds, levels):
                    assert {c["owner"] for c in f["cars"]} == {owner}
                    assert all(c["setup"] == setup for c in f["cars"])
                    telemetry = get(base, "/api/telemetry/" + owner)
                    assert telemetry["race_id"] == f["race"]["race_id"]
                    assert {c["name"] for c in telemetry["cars"]} == {c["name"] for c in f["cars"]}
                # the cars that qualified are the ones on the grid: their bots were never restarted
                assert [next(c["id"] for c in f["cars"] if c["num"] == 1) for f in feeds] == qualified
                lights = [f["race"]["lights_out_at"] for f in feeds]
                assert max(lights) - min(lights) < .01
                assert deployed and all(c["api"] == 2 for c in feeds[2]["cars"])
                assert all(c["alive"] and not c["err"] for c in feeds[1]["cars"])
                assert post(base, "/api/my/delete", {"confirm": "charlie"}, "charlie")[0] == 200
                for _ in range(30):
                    if not get(base, "/f3/api/snapshot")["cars"]:
                        break
                    time.sleep(.1)
                else:
                    pytest.fail("deleted team's cars are still on the grid")
                return
        raise AssertionError("not all three divisions qualified and lined up")
    finally:
        proc.terminate()
        proc.wait(timeout=12)


def test_v3_history_private(server):
    base, _ = server
    src = get(base, "/api/template?api=3")["code"]
    assert "API = 3" in src and "API = 4" in get(base, "/api/template")["code"]
    def signup(name):
        return post(base, "/api/signup", {"agree": True, "user": name, "password": "correct horse 42"})[1]["token"]
    token = signup("historyowner")
    other = signup("otherperson")
    assert post(base, "/api/my/bot", {"code": src}, token)[0] == 200
    def history(token, suffix=""):
        req = urllib.request.Request(base + "/api/my/versions" + suffix, headers={"Authorization": "Bearer " + token})
        with urllib.request.urlopen(req) as resp:
            return json.load(resp)
    version = history(token)["versions"][0]
    assert history(token, "?id=" + version)["code"] == src
    assert not history(other)["versions"]
    with pytest.raises(urllib.error.HTTPError) as exc:
        history(other, "?id=" + version)
    assert exc.value.code == 404
