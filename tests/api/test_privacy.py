"""Privacy endpoints: sign-up consent, a player's data export, account deletion, GPC on analytics, security headers."""
import json
import os
import urllib.request

from tests.api.test_http import ROOT, get, post, server


def authed_get(base, path, token):
    req = urllib.request.Request(base + path, headers={"Authorization": "Bearer " + token})
    with urllib.request.urlopen(req, timeout=5) as r:
        return r.status, json.loads(r.read()), r.headers


def test_signup_needs_consent_and_records_it(server):
    base, tmp = server
    code, r = post(base, "/api/signup", {"user": "noconsent", "password": "correct horse 42"})
    assert code == 400 and "13" in r["error"]
    code, r = post(base, "/api/signup", {"agree": "yes", "user": "noconsent", "password": "correct horse 42"})
    assert code == 400
    code, r = post(base, "/api/signup", {"agree": True, "user": "consenter", "password": "correct horse 42"})
    assert code == 200, r
    with open(os.path.join(tmp, "accounts.json")) as f:
        acc = json.load(f)["consenter"]
    assert acc["terms"] and isinstance(acc["terms_at"], int)


def test_export_then_delete(server):
    base, tmp = server
    assert post(base, "/api/my/delete", {"confirm": "x"})[0] == 401
    code, r = post(base, "/api/signup", {"agree": True, "user": "leaver", "password": "correct horse 42"})
    assert code == 200, r
    tok = r["token"]
    assert authed_get(base, "/api/my/setup", tok)[1] == {"levels": None, "locked": False}
    code, info, _ = authed_get(base, "/api/my/setup?availability=1", tok)
    assert code == 200 and isinstance(info["available"], bool)
    assert info["locked"] is False and info["levels"] is None
    # Seed the previous break's choice even when the fixture starts in a live session.
    setup = {"levels": {"downforce": 6, "drag": 4, "battery": 5, "weight": 5, "tyres": 5}, "locked": True}
    setup_file = os.path.join(tmp, "setups", "leaver.json")
    os.makedirs(os.path.dirname(setup_file), exist_ok=True)
    with open(setup_file, "w") as f:
        json.dump(setup, f)
    assert authed_get(base, "/api/my/setup", tok)[1] == setup
    src = open(os.path.join(ROOT, "examples", "v2_template.py")).read()
    assert post(base, "/api/my/bot", {"code": src, "create_only": True}, tok)[0] == 200
    assert post(base, "/api/my/profile", {"headline": "bye soon"}, tok)[0] == 200

    code, data, headers = authed_get(base, "/api/my/data", tok)
    assert code == 200 and data["user"] == "leaver"
    assert json.loads(data["files"]["setups/leaver.json"]) == setup
    assert data["account"]["profile"] == {"headline": "bye soon"}
    for secret in ("salt", "hash", "ip", "google"):
        assert secret not in data["account"]
    assert src in list(data["files"].values()) + list(data["script_versions"].values())
    assert headers["X-Content-Type-Options"] == "nosniff"
    assert headers["Referrer-Policy"] == "strict-origin-when-cross-origin"

    assert post(base, "/api/my/delete", {"confirm": "someone"}, tok)[0] == 400
    code, r = post(base, "/api/my/delete", {"confirm": "Leaver "}, tok)
    assert code == 200 and r["deleted"] == "leaver"
    with open(os.path.join(tmp, "accounts.json")) as f:
        assert "leaver" not in json.load(f)
    assert not os.path.exists(setup_file)
    assert not os.path.exists(os.path.join(tmp, "bots", "leaver.py"))
    assert not os.path.exists(os.path.join(tmp, "queued", "leaver.py"))
    assert not os.path.exists(os.path.join(tmp, "scripts", "leaver"))
    assert post(base, "/api/my/profile", {"headline": "still here?"}, tok)[0] == 401   # the session is gone
    assert get(base, "/api/me")["user"] is None
    code, r = post(base, "/api/signup", {"agree": True, "user": "leaver", "password": "correct horse 42"})
    assert code == 403   # the name stays retired with its race history


def test_analytics_honours_gpc(server):
    base, _ = server
    _, session = post(base, "/api/signup", {"user": "consentgpc", "agree": True, "analytics": True, "password": "test password"})
    body = json.dumps({"tok": session["token"], "sid": "abcdefgh", "vid": "abcdefgh", "ev": [{"k": "start", "t": 1}]}).encode()
    for gpc, kept in (("1", 0), (None, 1)):
        headers = {"Content-Type": "text/plain", **({"Sec-GPC": gpc} if gpc else {})}
        req = urllib.request.Request(base + "/api/t", data=body, method="POST", headers=headers)
        with urllib.request.urlopen(req, timeout=5) as r:
            assert json.loads(r.read())["ok"] == kept


def test_activity_requires_explicit_signup_choice_and_can_be_withdrawn(server):
    base, _ = server
    batch = {"sid": "abcdefgh", "vid": "abcdefgh", "ev": [{"k": "start", "t": 1}]}
    assert post(base, "/api/t", batch)[1]["ok"] == 0
    for choice in (False, True):
        _, account = post(base, "/api/signup", {"user": "trackyes" if choice else "trackno", "agree": True,
                                               "password": "test password", "analytics": choice})
        assert account["analytics"] is choice
        batch["tok"] = account["token"]
        assert post(base, "/api/t", batch)[1]["ok"] == int(choice)
        assert post(base, "/api/my/analytics/withdraw", {}, account["token"])[0] == 200
        assert post(base, "/api/t", batch)[1]["ok"] == 0
