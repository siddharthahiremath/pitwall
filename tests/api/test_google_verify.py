"""Sign in with Google: sign-up, log-in, verifying an old account, one Google account per Pitwall account, unverified
accounts can't send coins, and trusted players (drdre) are verified for good and can't be kicked."""
from contextlib import contextmanager
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import pytest

from tests.api.test_http import ROOT, free_port, get, post

CLIENT = "test-client.apps.googleusercontent.com"


def tok(sub):
    return "header0000000000.%s.signature000000000" % sub


def pw_account(salt, pw, created):
    return {"admin": False, "color": None, "salt": salt, "created": created,
            "hash": hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()}


class FakeGoogle(BaseHTTPRequestHandler):
    """tokeninfo stand-in: tok(sub) is a valid sign-in by Google account <sub>; tok('bad') is rejected;
    tok('other-<sub>') is a valid token made for some other site."""
    emails = {}

    def do_GET(self):
        tok = parse_qs(urlparse(self.path).query).get("id_token", [""])[0]
        sub = tok.split(".")[1] if tok.count(".") == 2 else "bad"
        if sub == "bad":
            self.send_response(400); self.end_headers(); self.wfile.write(b'{"error":"invalid_token"}'); return
        aud = "someone-else" if sub.startswith("other-") else CLIENT
        body = json.dumps({"aud": aud, "iss": "https://accounts.google.com", "sub": sub, "email_verified": sub != "unverified",
                           "email": None if sub == "missing" else self.emails.get(sub, sub + "@example.com"),
                           "exp": str(int(time.time()) + 600)}).encode()
        self.send_response(200); self.send_header("Content-Type", "application/json"); self.end_headers(); self.wfile.write(body)

    def log_message(self, *a):
        pass


@pytest.fixture(scope="module")
def server():
    yield from _server()


@pytest.fixture(scope="module")
def past_deadline():
    yield from _server(PITWALL_VERIFY_BY="2026-01-01T00:00:00Z")


def _server(seed_count=4, **extra):
    g = ThreadingHTTPServer(("127.0.0.1", 0), FakeGoogle)
    threading.Thread(target=g.serve_forever, daemon=True).start()
    tmp = tempfile.mkdtemp()
    old = time.time() - 30 * 86400   # accounts from before Google sign-in: password only, unverified
    with open(os.path.join(tmp, "accounts.json"), "w") as f:
        legacy = pw_account("ef" * 16, "legacy password", old)
        legacy.update(google=hashlib.sha256(b"pitwall-google:555").hexdigest()[:32], verified_at=old)
        existing = {"seed%d" % i: dict(legacy, google="seed%d" % i) for i in range(4, seed_count)}
        json.dump({**existing, "sshd": pw_account("12" * 16, "sshd password", 1798000000),
                   "legacy": legacy, "oldie": pw_account("ab" * 16, "correct horse 42", old), "drdre": pw_account("cd" * 16, "dre password 1", old)}, f)
    port = free_port()
    env = dict(os.environ, PITWALL_DATA=tmp, PORT=str(port), PITWALL_CARS="3", PITWALL_NO_PREGEN="1", PITWALL_SAME_ORIGIN="1",
               PITWALL_PRACTICE="0", PITWALL_SUPPORT_PORT=str(free_port()), PITWALL_F3_PORT=str(free_port()), PITWALL_GOOGLE_CLIENT_ID=CLIENT, PITWALL_EXPORT_TOKEN="admintok",
               PITWALL_GOOGLE_TOKENINFO="http://127.0.0.1:%d/tokeninfo" % g.server_address[1], **extra)
    p = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    base = "http://127.0.0.1:%d" % port
    for _ in range(100):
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
    g.shutdown()
    assert "Traceback" not in out, out[-3000:]
    shutil.rmtree(tmp, ignore_errors=True)


def admin_post(base, path, body):
    return post(base, path, body, token="admintok")


def stored_email(server, user):
    with open(os.path.join(server[1], "accounts.json")) as f:
        return json.load(f)[user]["google_email"]


def test_google_login_backfills_legacy_email(server):
    code, result = post(server[0], "/api/login/google", {"credential": tok("555")})
    assert code == 200 and result["user"] == "legacy"
    assert stored_email(server, "legacy") == "555@example.com"
    assert "@example.com" not in json.dumps(result)


def test_google_signup_login_and_one_account_each(server, monkeypatch):
    base, _ = server
    assert get(base, "/api/auth/config") == {"google_client_id": CLIENT, "google_signup_only": True, "verify_by": "2026-12-18T15:42:00Z"}
    code, r = post(base, "/api/signup", {"agree": True, "user": "pwonly", "password": "correct horse 42"})
    assert code == 403 and "Google" in r["error"]                       # password-only sign-ups are closed
    code, r = post(base, "/api/signup/google", {"agree": True, "user": "gina", "credential": tok("111")})
    assert code == 200 and r["user"] == "gina" and r["verified"], r
    assert "@example.com" not in json.dumps(r)
    assert stored_email(server, "gina") == "111@example.com"
    assert post(base, "/api/login/google", {"credential": tok("missing")})[0] == 400
    assert post(base, "/api/signup/google", {"agree": True, "user": "unverified", "credential": tok("unverified")})[0] == 400
    assert "@example.com" not in json.dumps(me(base, r["token"]))
    assert "@example.com" not in json.dumps(get(base, "/api/team/gina"))
    code, r = post(base, "/api/signup/google", {"agree": True, "user": "gina2", "credential": tok("111")})
    assert code == 409                                                  # same Google account: no second Pitwall account
    monkeypatch.setitem(FakeGoogle.emails, "111", "changed@example.com")
    code, r = post(base, "/api/login/google", {"credential": tok("111"), "email": "fake@example.com"})
    assert stored_email(server, "gina") == "changed@example.com"
    assert "@example.com" not in json.dumps(r)
    assert code == 200 and r["user"] == "gina"
    code, r = post(base, "/api/login/google", {"credential": tok("222")})
    assert code == 404 and r.get("need_signup")
    assert post(base, "/api/login/google", {"credential": tok("bad")})[0] == 400
    assert post(base, "/api/login/google", {"credential": tok("other-1")})[0] == 400   # a token for another site
    code, r = post(base, "/api/login", {"user": "gina", "password": ""})
    assert code == 401                                                  # a Google account has no usable password




def login(base, user, pw):
    code, r = post(base, "/api/login", {"user": user, "password": pw})
    assert code == 200, r
    return r


def test_unverified_cant_send_and_verifying_fixes_it(server):
    base, _ = server
    r = login(base, "oldie", "correct horse 42")
    assert r["verified"] is False
    get(base, "/api/markets")                                           # wallets exist
    code, j = post(base, "/api/wallet/transfer", {"to": "drdre", "coins": 5}, token=r["token"])
    assert code == 403 and "verify" in j["error"]
    code, j = post(base, "/api/my/verify/google", {"credential": tok("111")}, token=r["token"])
    assert code == 409                                                  # gina's Google account can't verify oldie too
    code, j = post(base, "/api/my/verify/google", {"credential": tok("333")}, token=r["token"])
    assert code == 200 and j["verified"]
    assert stored_email(server, "oldie") == "333@example.com"
    code, j = post(base, "/api/my/verify/google", {"credential": tok("444")}, token=r["token"])
    assert code == 409                                                  # already verified with a different one
    code, j = post(base, "/api/wallet/transfer", {"to": "drdre", "coins": 5}, token=r["token"])
    assert code != 403 or "verify" not in j.get("error", ""), j         # past the Google gate (other guards may apply)
    assert post(base, "/api/login/google", {"credential": tok("333")})[1]["user"] == "oldie"


def test_trusted_player_is_verified_and_cant_be_kicked(server):
    base, tmp = server
    r = login(base, "drdre", "dre password 1")
    assert r["verified"] is True and r["google_email_status"] == "unlinked"
    code, j = post(base, "/api/wallet/transfer", {"to": "oldie", "coins": 5}, token=r["token"])
    assert code == 200, j                                               # no Google, age, reset or cap guards for drdre
    code, j = admin_post(base, "/api/admin/kick", {"user": "drdre"})
    assert code == 403 and "trusted" in j["error"]
    assert login(base, "drdre", "dre password 1")["user"] == "drdre"


def me(base, token):
    req = urllib.request.Request(base + "/api/me", headers={"Authorization": "Bearer " + token})
    return json.loads(urllib.request.urlopen(req, timeout=5).read())


def test_sshd_verified_without_google(past_deadline):
    base, _ = past_deadline
    r = login(base, "sshd", "sshd password")
    assert r["verified"] is True and r["google_email_status"] == "unlinked"
    assert me(base, r["token"])["benched"] is False


def test_unverified_are_benched_after_the_deadline(past_deadline):
    base, _ = past_deadline
    r = login(base, "oldie", "correct horse 42")
    assert me(base, r["token"])["benched"] is True
    code, j = post(base, "/api/my/bot", {"code": "def drive(s):\n    return {}\n"}, token=r["token"])
    assert code == 403 and "benched" in j["error"]
    code, j = post(base, "/api/markets/trade", {"market": "x", "car": "y", "side": "buy", "coins": 1}, token=r["token"])
    assert code == 403 and "verify" in j["error"]
    dre = login(base, "drdre", "dre password 1")
    assert me(base, dre["token"])["benched"] is False                    # trusted: never benched
    assert post(base, "/api/my/verify/google", {"credential": tok("777")}, token=r["token"])[0] == 200
    assert me(base, r["token"])["benched"] is False                      # verifying lifts it
    code, j = post(base, "/api/my/bot", {"code": "def drive(s):\n    return {}\n"}, token=r["token"])
    assert code == 200, j


def test_existing_session_can_confirm_only_its_linked_account(past_deadline):
    base, tmp = past_deadline
    session = login(base, "legacy", "legacy password")
    token = session["token"]
    assert session["google_email_status"] == "pending"
    assert me(base, token)["google_email_status"] == "pending"
    assert get(base, "/api/me")["google_email_status"] is None

    def account():
        with open(os.path.join(tmp, "accounts.json")) as f:
            return json.load(f)["legacy"]

    before = account()
    assert post(base, "/api/my/verify/google", {"credential": tok("another")}, token)[0] == 409
    assert account() == before
    code, result = post(base, "/api/my/verify/google", {"credential": tok("555")}, token)
    assert code == 200 and result == {"ok": True, "verified": True}
    assert account() == dict(before, google_email="555@example.com")
    state = me(base, token)
    assert state["user"] == "legacy" and state["verified"] and state["google_email_status"] == "saved"
    assert "@example.com" not in json.dumps(state)


def test_email_listing_is_explicit_and_read_only(tmp_path):
    accounts = tmp_path / "accounts.json"
    accounts.write_text(json.dumps({"linked": {"google": "id1", "google_email": "player@example.com"},
                                    "legacy": {"google": "id2"}, "password": {"admin": True}}))
    before = accounts.stat()
    env = dict(os.environ, PITWALL_DATA=str(tmp_path), PITWALL_ACCOUNTS_FILE=str(accounts))

    def listing(*args):
        return subprocess.check_output([sys.executable, "manage.py", "list", *args], cwd=ROOT, env=env, text=True)

    assert "@" not in listing()
    assert listing("--emails").splitlines() == [
        "legacy\tpending", "linked\tplayer@example.com", "password\tunlinked"]
    assert accounts.stat().st_ino == before.st_ino
    assert accounts.stat().st_mtime_ns == before.st_mtime_ns


@pytest.mark.parametrize("count", [42, 999])
def test_signup_independent_of_pit_boxes(count):
    with contextmanager(_server)(seed_count=count, PITWALL_GOOGLE_SIGNUP_ONLY="0") as (base, _):
        endpoint = base + "/api/admin/analytics?summary=accounts"
        def summary():
            req = urllib.request.Request(endpoint, headers={"Authorization": "Bearer admintok"})
            with urllib.request.urlopen(req, timeout=5) as response:
                return json.load(response)

        with pytest.raises(urllib.error.HTTPError) as err:
            get(base, "/api/admin/analytics?summary=accounts")
        assert err.value.code == 404
        assert summary() == {"accounts": count, "pit_boxes": 42}
        google = {"agree": True, "user": "rookie", "credential": tok("rookie")}
        status, account = post(base, "/api/signup/google", google)
        assert status == 200 and account["verified"]
        assert post(base, "/api/signup/google", dict(google, user="duplicate"))[0] == 409
        assert post(base, "/api/signup", {"agree": True, "user": "another", "password": "correct horse 42"})[0] == 200
        assert summary() == {"accounts": count + 2, "pit_boxes": 42}
        endpoint = base + "/api/admin/analytics?summary=google"
        with pytest.raises(urllib.error.HTTPError) as denied:
            get(base, "/api/admin/analytics?summary=google")
        assert denied.value.code == 404
        # Three original password accounts plus the new password account are unlinked.
        assert summary() == {"linked": count - 2, "with_email": 1}
        assert post(base, "/api/my/bot", {"code": "def drive(s): return {}"}, account["token"])[0] == 200
        assert me(base, account["token"])["user"] == "rookie"


def test_discord_sync_summary_uses_default_standings_season(server):
    base, _ = server
    path = "/api/admin/analytics?summary=discord"
    with pytest.raises(urllib.error.HTTPError) as err:
        get(base, path)
    assert err.value.code == 404
    req = urllib.request.Request(base + path, headers={"Authorization": "Bearer admintok"})
    with urllib.request.urlopen(req, timeout=5) as response:
        health = json.load(response)
    assert health["season"] == get(base, "/api/standings?season=&era=v3")["season"]
    assert health["states"] == {} and health["mismatches"] == 0


def test_recap_private_and_optional(server, monkeypatch):
    base, folder = server
    endpoint = "/api/my/recap"
    assert post(base, endpoint, {})[0] == 401
    code, signup = post(base, "/api/signup/google", {"agree": True, "user": "weekly", "credential": tok("765")})
    assert code == 200
    token = signup["token"]
    assert post(base, endpoint, {}, token)[1]["enabled"] is False
    assert post(base, endpoint, {"enabled": "false"}, token)[0] == 400
    code, result = post(base, endpoint, {"enabled": True}, token)
    assert code == 200 and result["eligible"] and result["enabled"]
    req = urllib.request.Request(base + "/api/admin/analytics?summary=recap",
                                 headers={"Authorization": "Bearer admintok"})
    with urllib.request.urlopen(req, timeout=5) as response:
        assert json.load(response) == {"subscribers": 1, "sending": False}
    assert result["report"]["starts"] == 0
    with open(os.path.join(folder, "accounts.json")) as f:
        stop = json.load(f)["weekly"]["recap_stop"]
    assert stop not in json.dumps(result) and "@example.com" not in json.dumps(result)
    assert post(base, "/api/recap/unsubscribe", {"token": stop})[0] == 200
    assert not post(base, endpoint, {}, token)[1]["enabled"]
    assert post(base, endpoint, {"enabled": True}, token)[1]["enabled"]
    monkeypatch.setitem(FakeGoogle.emails, "765", "different@example.com")
    assert post(base, "/api/login/google", {"credential": tok("765")})[0] == 200
    assert not post(base, endpoint, {}, token)[1]["enabled"]
