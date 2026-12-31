"""Private Pitwall ↔ Discord links. Only the role relay has bot credentials."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import secrets
import threading
import time
import urllib.request


APP = "1575696927100502056"
RELAY = "https://pitwalls.live/api/roles"


def identity(token):
    if not isinstance(token, str) or not re.fullmatch(r"[A-Za-z0-9._~-]{10,512}", token):
        raise ValueError()
    req = urllib.request.Request("https://discord.com/api/v10/oauth2/@me",
                                 headers={"Authorization": "Bearer " + token,
                                          "User-Agent": "DiscordBot (https://pitwalls.live, 1.0)"})
    with urllib.request.urlopen(req, timeout=8) as response:
        auth = json.load(response)
    if auth["application"]["id"] != APP or "identify" not in auth["scopes"]:
        raise ValueError()
    uid = auth["user"]["id"]
    if not re.fullmatch(r"[0-9]{17,20}", uid):
        raise ValueError()
    return uid


def push(uid, badges):
    key = hmac.digest(os.environ["PITWALL_EXPORT_TOKEN"].encode(), b"pitwall-discord-roles-v1", "sha256").hex()
    payload = json.dumps(dict(id=uid, badges=badges, at=int(time.time())))
    envelope = dict(payload=payload, signature=hmac.digest(key.encode(), payload.encode(), "sha256").hex())
    req = urllib.request.Request(RELAY, json.dumps(envelope).encode(), {
        "Content-Type": "application/json",
        "User-Agent": "PitwallRaceServer/1.0 (+https://pitwalls.live)",
    })
    with urllib.request.urlopen(req, timeout=20) as response:
        return json.load(response)["member"]


def standings(root, season):
    # Read each cached table once per sweep, regardless of the number of members.
    def read(file):
        return json.loads(file.read_text()) if file.exists() else {}

    teams = read(root / "divisions.json").get("teams", {})
    stats = {}
    for folder in (root, root / "support", root / "f3"):
        for row in read(folder / "history/alltime.json").get("constructors", []):
            entry = stats.setdefault(row["name"], [0, 0])
            entry[0] += row["wins"]
            entry[1] += row["podiums"]
    # Use the season selected by /api/standings and preserve its countback order.
    rows = read(root / "v3" / (season + ".json")).get("constructors", [])
    podium = {row["name"]: role for row, role in zip(rows, ("champion", "second", "third"))}
    return teams, stats, podium


def awards(user, tables, deployed):
    teams, stats, podium = tables
    wins, podiums = stats.get(user, (0, 0))
    roles = ["linked"]
    if deployed:
        roles.append("engineer")
    if teams.get(user) in (1, 2, 3):
        roles.append("f%d" % teams[user])
    if podiums:
        roles.append("podium")
    if wins:
        roles.append("winner")
    if wins >= 10:
        roles.append("ten")
    if user in podium:
        roles.append(podium[user])
    return roles


class Links:
    def __init__(self, data_dir, accounts, deployed, current_season):
        self.root = Path(data_dir)
        self.file = self.root / "discord-links.json"
        self.accounts = accounts
        self.deployed = deployed
        self.current_season = current_season
        self.last_full_sync = None
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.pending = {}
        self.status = {}
        self.refresh_after = {}
        self.dirty = set()
        # None is a durable removal request. Keep retrying across restarts.
        self.links = json.loads(self.file.read_text()) if self.file.exists() else {}

    def persist(self, links):
        tmp = self.file.with_suffix(".tmp")
        with open(os.open(tmp, os.O_CREAT | os.O_TRUNC | os.O_WRONLY, 0o600), "w") as f:
            json.dump(links, f)
        tmp.replace(self.file)
        self.dirty.update(uid for uid in links if uid not in self.links or links[uid] != self.links[uid])
        self.links = links
        if self.dirty:
            self.wake.set()

    def lookup(self, user):
        with self.lock:
            return next((uid for uid, owner in self.links.items() if owner == user), None)

    def unlink(self, user):
        with self.lock:
            self.pending.pop(user, None)
            uid = self.lookup(user)
            if uid:
                self.persist({**self.links, uid: None})
                self.status.pop(uid, None)
                self.refresh_after.pop(uid, None)

    def handle(self, user, session, data):
        action = data.get("action")
        with self.lock:
            uid = self.lookup(user)
            if action == "status":
                return 200, dict(linked=bool(uid), **self.status.get(uid, {"state": "pending"}))
            if action == "refresh":
                if uid and self.refresh_after.get(uid, 0) < time.monotonic():
                    self.refresh_after[uid] = time.monotonic() + 10
                    self.dirty.add(uid)
                    self.status.pop(uid, None)
                    self.wake.set()
                return 200, {"ok": True}
            if action == "unlink":
                self.unlink(user)
                return 200, {"linked": False}
            if user not in self.accounts:
                return 401, {"error": "Sign in again."}
            if uid:
                return 409, {"error": "Unlink your current Discord account first."}
            if action == "start":
                state = secrets.token_urlsafe(32)
                self.pending[user] = (state, hashlib.sha256(session.encode()).digest(), time.monotonic() + 600)
                return 200, {"state": state}
            pending = self.pending.get(user)
            if (action != "finish" or not pending or data.get("state") != pending[0]
                    or pending[1] != hashlib.sha256(session.encode()).digest() or pending[2] < time.monotonic()):
                return 400, {"error": "Expired or invalid link. Start again."}
            del self.pending[user]
        try:
            uid = identity(data.get("token"))
        except (OSError, ValueError, KeyError, TypeError):
            return 400, {"error": "Discord identity could not be verified. Try connecting again."}
        with self.lock:
            if user not in self.accounts or self.lookup(user) or uid in self.links:
                return 409, {"error": "Already linked or still unlinking. Check your account and retry."}
            self.persist({**self.links, uid: user})
        return 200, {"linked": True}

    def sweep(self, full=True):
        with self.lock:
            links = {k: v for k, v in self.links.items() if full or k in self.dirty}
            self.dirty.clear()
        if not links:
            return
        tables = standings(self.root, self.current_season())
        for uid, user in links.items():
            if user and user not in self.accounts:
                self.unlink(user)
                continue
            badges = awards(user, tables, self.deployed(user)) if user else []
            try:
                member = push(uid, badges)
            except (OSError, ValueError, KeyError, TypeError):
                with self.lock:
                    if user and self.links.get(uid) == user:
                        self.status[uid] = {"state": "retry"}
                continue
            with self.lock:
                if self.links.get(uid) != user:
                    continue
                if user is None:
                    self.persist({k: v for k, v in self.links.items() if k != uid})
                else:
                    self.status[uid] = dict(state="ready" if member else "join", badges=badges)
            time.sleep(0.5)

    def revision(self):
        """Track changes to the live season, F1 results and division assignments between full sweeps."""
        season = self.current_season()

        def modified(path):
            try:
                return path.stat().st_mtime_ns
            except FileNotFoundError:
                return None

        folders = (self.root, self.root / "support", self.root / "f3")
        return (season, modified(self.root / "v3" / (season + ".json")), modified(self.root / "divisions.json"),
                *(modified(folder / "history/alltime.json") for folder in folders))

    def summary(self):
        """Operator health check. Never expose the account-to-Discord mapping."""
        season = self.current_season()
        tables = standings(self.root, season)
        with self.lock:
            states, mismatches = {}, 0
            podium = {role: "unlinked" for role in tables[2].values()}
            for uid, user in self.links.items():
                status = self.status.get(uid, {})
                state = status.get("state", "pending") if user else "removing"
                if state == "ready" and status.get("badges") != awards(user, tables, self.deployed(user)):
                    mismatches += 1
                    state = "stale"
                states[state] = states.get(state, 0) + 1
                if user in tables[2]:
                    podium[tables[2][user]] = state
            return dict(season=season, states=states, podium=podium, mismatches=mismatches,
                        last_full_sync=self.last_full_sync)

    def run(self):
        deadline, previous = 0, None
        while True:
            self.wake.clear()
            try:
                revision = self.revision()
                full = revision != previous or time.monotonic() >= deadline
                self.sweep(full)
                if full:
                    previous = revision
                    self.last_full_sync = int(time.time())
                    deadline = time.monotonic() + 300
            except Exception:
                print("Discord role sync failed, will retry", flush=True)
            self.wake.wait(15)
