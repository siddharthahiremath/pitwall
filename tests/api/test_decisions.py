"""Only the owner can inspect the live driver's intent, including via practice."""
import json
import time
import urllib.error
import urllib.request

import pytest

from tests.api.test_http import get, post, server


def test_decisions_private(server):
    base, _ = server

    def signup(name):
        return post(base, "/api/signup", {"agree": True, "user": name, "password": "correct horse 42"})[1]["token"]

    def read(token, feed="/practice"):
        req = urllib.request.Request(base + "/api/my/decisions?user=inspector&feed=" + feed,
                                     headers={"Authorization": "Bearer " + token})
        with urllib.request.urlopen(req, timeout=4) as resp:
            assert resp.headers["Cache-Control"] == "no-store"
            return json.load(resp)["cars"]

    owner, other = signup("inspector"), signup("rivalbot")
    with pytest.raises(urllib.error.HTTPError) as denied:
        read("")
    assert denied.value.code == 401
    code = """API = 3
def drive(state):
    return {"line": -2.5, "target_speed": 45, "ers": .5,
            "debug": {"intent":"private test", "braking_distance":25, "risk":2,
                      "target_car":3, "extra":object()}}
"""
    assert post(base, "/api/practice/bot", {"code": code}, owner)[0] == 200
    for _ in range(80):
        try:
            d = next(iter(read(owner).values()), None)
            if d and d.get("intent"):
                break
        except urllib.error.HTTPError as error:
            if error.code != 503:
                raise
        time.sleep(.2)
    else:
        pytest.fail("No practice decision received")
    assert d["line"] == -2.5 and d["target_speed"] == 45 and d["ers"] == .5
    assert d["braking_distance"] == 25 and d["target_car"] == 3
    assert "risk" not in d and "extra" not in d and "steer" in d
    assert d["frames"][-1] == {k: v for k, v in d.items() if k != "frames"}
    assert all(a["t"] < b["t"] for a, b in zip(d["frames"], d["frames"][1:]))
    assert 0 <= d["brake"] <= 1 and "drs" in d and "pit" in d
    assert read(other) == {} and read(owner, "") == {}
    assert "private test" not in json.dumps(get(base, "/practice/api/snapshot"))
    with pytest.raises(urllib.error.HTTPError) as denied:
        get(base, "/practice/api/internal/decisions?user=inspector")
    assert denied.value.code == 404
