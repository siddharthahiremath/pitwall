"""Replay in-session deployments on three disposable localhost race servers.

Run from the repo root with python3 -m tools_web.audit_division_deploys.
Only the supplied sample bots run. No existing accounts or data are used.
"""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request


ROOT = Path(__file__).resolve().parents[1]
TEAMS = {"alpha": 1, "bravo": 2, "charlie": 3}
FEEDS = {"alpha": "", "bravo": "/race-b", "charlie": "/f3"}
ORIGINAL = "API = 3\ndef drive(state):\n    print('original')\n    return {'line': 0}\n"
# Different API versions make it possible to identify the active bot from a live snapshot.
UPDATE = "API = 2\ndef drive(state):\n    print('updated')\n    return {'throttle': 0.5}\n"
BROKEN = "API = 3\ndef drive(state):\n    raise ValueError('test driver failed')\n"


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return str(sock.getsockname()[1])


def wait_for(description, ready, seconds=35):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        try:
            if ready():
                return
        except OSError:
            pass  # The parent can answer while a division is still starting.
        time.sleep(0.2)
    raise RuntimeError(f"Timed out waiting for {description}")


def exercise(base, data):
    tokens = {}
    failures = []

    def check(ok, description):
        print("PASS" if ok else "FAIL", description, flush=True)
        if not ok:
            failures.append(description)

    def request(path, user=None, body=None):
        req = urllib.request.Request(base + path)
        if user:
            req.add_header("Authorization", "Bearer " + tokens[user])
        if body is not None:
            req.add_header("Content-Type", "application/json")
            req.data = json.dumps(body).encode()
        with urllib.request.urlopen(req, timeout=10) as response:
            return json.load(response)

    def snapshot(user):
        return request(FEEDS[user] + "/api/snapshot")

    def qualifying(user):
        snap = snapshot(user)
        return (snap["phase"] == "quali" and len(snap["cars"]) == 1
                and snap["cars"][0]["owner"] == user and snap["cars"][0]["api"] == 3
                and snap["cars"][0]["alive"])

    def in_lineup(user):
        live = request("/api" + FEEDS[user] + "/live")
        return live.get("phase") == "quali" and user in live.get("lineup", [])

    wait_for("local server", lambda: request("/api/track"))
    for name in TEAMS:
        tokens[name] = request("/api/signup", body={
            "user": name, "password": "local sample only", "agree": True,
        })["token"]
        request("/api/my/bot", name, {"code": ORIGINAL})

    wait_for("three qualifying sessions", lambda: all(qualifying(name) for name in TEAMS))
    # Uploads are routed by the main server, which polls each division every two seconds.
    wait_for("lineup sync", lambda: in_lineup("bravo") and in_lineup("charlie"))
    for name, tier in TEAMS.items():
        status = request("/api/my/status", name)
        check(status["running"] and name + "#1" in status["cars"],
              f"F{tier} status lists the running car. Returned {list(status['cars'])}")

    for name in ("alpha", "bravo"):
        try:
            reply = request("/api/my/bot", name, {"code": BROKEN})
            code = 200
        except urllib.error.HTTPError as error:
            code, reply = error.code, json.load(error)
        check(code == 400 and reply.get("kept_old"),
              f"F{TEAMS[name]} rejects a first-tick exception. HTTP {code}, kept_old={reply.get('kept_old')}")

    reply = request("/api/my/bot", "charlie", {"code": UPDATE})
    if not reply.get("swapped"):
        raise RuntimeError(f"F3 update was not swapped during qualifying: {reply}")
    wait_for("F3 update", lambda: any(c["api"] == 2 for c in snapshot("charlie")["cars"]))
    print("F3 update running in qualifying", flush=True)
    # Each server notices its own file changes independently. Give the F2
    # worker several scan cycles to attempt its first drive call.
    time.sleep(2)
    car = snapshot("bravo")["cars"][0]
    check(car["alive"] and not car.get("err"), f"F2 bot still running without errors. err={car.get('err')}")

    wait_for("F3 grid", lambda: snapshot("charlie")["phase"] == "grid", seconds=60)
    time.sleep(2)  # Allow the support process to notice the grid's script files.
    grid = snapshot("charlie")
    versions = [c["api"] for c in grid["cars"] if c["owner"] == "charlie"]
    saved = request("/api/my/bot", "charlie")["code"] == UPDATE
    active = (data / "f3/bots/charlie.py").read_text() == UPDATE
    check(saved and active and versions == [2, 2],
          f"F3 update survived grid formation. Editor={saved}, division file={active}, car APIs={versions}")
    print(f"{len(failures)} checks failed")
    return int(bool(failures))


def main():
    with tempfile.TemporaryDirectory(prefix="pitwall-deploy-audit-") as directory:
        data = Path(directory)
        (data / "divisions.json").write_text(json.dumps({
            "race_id": "before", "teams": TEAMS, "pending": [], "changes": {},
        }))
        env = dict(PATH=os.environ["PATH"], HOME=str(Path.home()), HOST="127.0.0.1",
                   PORT=port(), PITWALL_DATA=directory, PITWALL_NO_PREGEN="1",
                   PITWALL_PRACTICE="0", PITWALL_CARS="2", PITWALL_RACE_TEAMS="1",
                   PITWALL_SUPPORT_PORT=port(), PITWALL_F3_PORT=port(),
                   PITWALL_LAUNCH_AT=str(time.time() + 8), PITWALL_BREAKS="1", PITWALL_QUALI_S="15")
        server = subprocess.Popen([sys.executable, "server.py"], cwd=ROOT, env=env,
                                  stdout=subprocess.DEVNULL)
        try:
            return exercise("http://127.0.0.1:" + env["PORT"], data)
        finally:
            server.terminate()
            server.wait(timeout=15)


if __name__ == "__main__":
    sys.exit(main())
