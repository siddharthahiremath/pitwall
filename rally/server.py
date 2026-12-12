"""The rally server: runs the rally (rally/sim.py) in real time and serves it to viewers. It is its own app:
its own process and service, its own site (rally/web/), its own data. Players keep their Grand Prix account:
the site logs in against the main server, and this server checks each Bearer token by asking the main server
(PITWALL_MAIN_API, GET /api/me) who it belongs to. Scripts go to DATA_DIR/bots/<user>.py; this process picks
them up, hosts them (one sandboxed process per team, as in the Grand Prix) and fills the field with house cars.

Public API (CORS open):  GET /api/snapshot /api/stage /api/stage/full /api/standings /api/history /api/params
                         /api/replays /api/replay?name= /api/template;  with a token: GET /api/my, POST /api/bot
                         {code}, POST /api/stop.  /rally/api/<x> is accepted as an alias of /api/<x>.

Run it:  python -m rally.server   (HOST=127.0.0.1 PORT=18767, data in ./data/rally,
                                    PITWALL_MAIN_API=http://127.0.0.1:8765)
"""
import gzip
import json
import os
import re
import subprocess
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

from rally.bots import Drivers                                           # noqa: E402
from rally.car import RP, SETUP_KEYS, TYRES, TYRE_WEAR, setup_effects    # noqa: E402
from rally.sim import CTRL_HZ, HOUSE, RallySim                           # noqa: E402
from rally.stage import SURFACES, THEMES                                 # noqa: E402
from rally import telemetry                                              # noqa: E402

DATA_DIR = os.environ.get("PITWALL_DATA") or os.path.join(ROOT, "data", "rally")
MAIN_DATA = os.environ.get("PITWALL_MAIN_DATA") or os.path.dirname(DATA_DIR)
BOTS = os.path.join(DATA_DIR, "bots")
HOUSE_DIR = os.path.join(DATA_DIR, "house")
MEM_DIR = os.path.join(DATA_DIR, "memory")
PORT = int(os.environ.get("PORT", "18767"))
KEY = os.environ.get("PITWALL_PRACTICE_KEY", "")
DEMO = os.environ.get("PITWALL_DEMO") == "1"
CARS = int(os.environ.get("PITWALL_RALLY_CARS", "1"))
FIELD = int(os.environ.get("PITWALL_RALLY_FIELD", "6"))
SANDBOX = os.path.join(ROOT, "sandbox.sb")
TEMPLATE = os.path.join(ROOT, "examples", "rally_template.py")
NAME_RE = re.compile(r"^[a-z0-9_\-]{1,32}$")
MAIN_API = (os.environ.get("PITWALL_MAIN_API") or "http://127.0.0.1:8765").rstrip("/")
MAX_CODE = 200_000

SIM = RallySim(DATA_DIR, demo=DEMO, cars_per_team=CARS, field=FIELD)
REPLAYS = os.path.join(DATA_DIR, "replays")       # telemetry: one replay file per stage (rally/telemetry.py)
SIM.recorder = telemetry.Recorder(REPLAYS, hz=float(os.environ.get("RALLY_TELEMETRY_HZ", "10")), ctrl_hz=CTRL_HZ)


# ---------------------------------------------------------------- bot processes (the Grand Prix's sandbox rules)
def _linux_bot_user():
    if sys.platform != "linux" or os.environ.get("PITWALL_NO_SANDBOX") == "1" or os.geteuid() != 0:
        return None
    try:
        import pwd
        return pwd.getpwnam("bot")
    except (ImportError, KeyError):
        return None


def _bot_limits():
    import resource
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_AS, (1536 << 20, 1536 << 20))
    os.setsid()


def bot_command(path):
    cmd = [sys.executable, "-u", os.path.join(ROOT, "rally", "runner.py"), path]
    if sys.platform == "darwin" and os.path.exists("/usr/bin/sandbox-exec") and os.environ.get("PITWALL_NO_SANDBOX") != "1":
        home = os.path.expanduser("~")
        return ["/usr/bin/sandbox-exec", "-f", SANDBOX, "-D", "HOME=" + home, "-D", "PYHOME=" + sys.base_prefix,
                "-D", "PYHOME2=" + sys.prefix, "-D", "APPDIR=" + ROOT, "-D", "DATADIR=" + MAIN_DATA,
                "-D", "BOTFILE=" + path] + cmd
    return cmd


def popen_bot(path):
    u = _linux_bot_user()
    extra = {"user": u.pw_uid, "group": u.pw_gid, "extra_groups": [], "preexec_fn": _bot_limits} if u else {}
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin") if sys.platform == "win32" else "/usr/bin:/bin",
           "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1", "HOME": "/var/empty",
           "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "PITWALL_GUARD": "1" if u else "0"}
    if sys.platform == "win32":
        env["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
    return subprocess.Popen(bot_command(path), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            cwd=ROOT, text=True, bufsize=1, encoding="utf-8", env=env, **extra)


DRIVERS = Drivers(popen=popen_bot, mem_dir=MEM_DIR)
DRIVERS.send_code = bool(_linux_bot_user())     # the bot user can't read the data volume: send the code itself
SIM.drivers = DRIVERS


# ---------------------------------------------------------------- the field
HOUSE_STYLE = {"Apex": 0.86, "Blaze": 0.90, "Comet": 0.80, "Nova": 0.84, "Dune": 0.76, "Frost": 0.82}


def house_script(name):
    """the house cars run the template, each a little braver or more careful"""
    os.makedirs(HOUSE_DIR, exist_ok=True)
    fp = os.path.join(HOUSE_DIR, name + ".py")
    with open(TEMPLATE, encoding="utf-8") as f:
        src = f.read()
    src = re.sub(r"^AGGRESSION = [0-9.]+", "AGGRESSION = %.2f" % HOUSE_STYLE.get(name, 0.8), src, count=1, flags=re.M)
    try:
        with open(fp, encoding="utf-8") as f:
            if f.read() == src:
                return fp
    except OSError:
        pass
    with open(fp, "w", encoding="utf-8") as f:
        f.write(src)
    return fp


MTIMES = {}


def scan():
    os.makedirs(BOTS, exist_ok=True)
    while True:
        try:
            users = {}
            for fn in os.listdir(BOTS):
                if fn.endswith(".py") and NAME_RE.match(fn[:-3]):
                    fp = os.path.join(BOTS, fn)
                    users[fn[:-3]] = (fp, os.path.getmtime(fp))
            with SIM.lock:
                for owner in [o for o, t in SIM.teams.items() if not t["house"] and o not in users]:
                    SIM.remove_team(owner, "script removed")
                    DRIVERS.drop(owner)
                    MTIMES.pop(owner, None)
                for owner, (fp, mt) in users.items():
                    if owner not in SIM.teams:
                        SIM.add_team(owner)
                        DRIVERS.set_team(SIM, owner, fp)
                        MTIMES[owner] = mt
                        if SIM.phase in ("service", "tyre_zone"):
                            DRIVERS.restart(SIM, owner)
                    elif MTIMES.get(owner) != mt:
                        MTIMES[owner] = mt
                        DRIVERS.set_team(SIM, owner, fp)
                        DRIVERS.restart(SIM, owner)
                        SIM.log("deploy", "%s deployed a new script" % owner, owner=owner)
                before = {o for o, t in SIM.teams.items() if t["house"]}
                SIM.sync_house(len(users))
                for o, t in SIM.teams.items():
                    if t["house"] and o not in before:
                        DRIVERS.set_team(SIM, o, house_script(o), house=True)
                        if SIM.phase in ("service", "tyre_zone"):
                            DRIVERS.restart(SIM, o)
                for o in before - set(SIM.teams):
                    DRIVERS.drop(o)
        except Exception:
            traceback.print_exc()
        time.sleep(1.0)


def run():
    period = 1.0 / CTRL_HZ
    nxt = time.perf_counter()
    while True:
        try:
            SIM.tick()
        except Exception:
            traceback.print_exc()
            time.sleep(1)
        nxt += period
        lag = nxt - time.perf_counter()
        if lag > 0:
            time.sleep(lag)
        elif lag < -1.0:
            nxt = time.perf_counter()          # fell behind (slow machine): don't try to catch up


# ---------------------------------------------------------------- HTTP
_STAGE = {"key": None, "viewer": None, "public": None}


def stage_bytes(kind):
    st = SIM.stage
    if st is None:
        return None
    key = st.seed
    if _STAGE["key"] != key:
        _STAGE.update(key=key, viewer=gzip.compress(json.dumps(st.viewer(), separators=(",", ":")).encode(), 6),
                      public=gzip.compress(json.dumps(st.public(), separators=(",", ":")).encode(), 6))
    return _STAGE[kind]


def params():
    return {"car": RP, "tyres": TYRES, "tyre_wear": TYRE_WEAR, "surfaces": SURFACES, "themes": sorted(THEMES),
            "setup_keys": list(SETUP_KEYS), "setup_neutral": setup_effects({}), "rules": SIM.rules,
            "ctrl_hz": CTRL_HZ, "house": [h for h, _ in HOUSE], "cars_per_team": CARS}


_WHO = {}            # token -> (checked at, /api/me answer)
_WHO_LOCK = threading.Lock()


def who(handler):
    """The Grand Prix account a Bearer token belongs to ({user, benched, ...}), asked of the main server and
    remembered for a minute. None if there is no token, it is not valid, or the main server can't be reached."""
    auth = handler.headers.get("Authorization", "")
    tok = auth[7:].strip() if auth.startswith("Bearer ") else ""
    if not tok or len(tok) > 512:
        return None
    now = time.time()
    with _WHO_LOCK:
        hit = _WHO.get(tok)
        if hit and now - hit[0] < 60:
            return hit[1]
    try:
        req = urllib.request.Request(MAIN_API + "/api/me", headers={"Authorization": "Bearer " + tok})
        with urllib.request.urlopen(req, timeout=5) as r:
            me = json.loads(r.read())
    except Exception:
        return None
    me = me if isinstance(me, dict) and me.get("user") and NAME_RE.match(str(me["user"])) else None
    with _WHO_LOCK:
        if len(_WHO) > 5000:
            _WHO.clear()
        _WHO[tok] = (now, me)
    return me


def my_status(user):
    with SIM.lock:
        cars = [{"id": e.id, "name": e.name, "status": e.status, "results": e.results, "damage": e.car.damage,
                 "reason": e.reason, "late": e.late, "setup": e.car.setup, "tyre": e.car.tyre,
                 "next_tyre": e.car.next_tyre}
                for e in SIM.entries.values() if e.owner == user]
    return {"bot": DRIVERS.status(user), "cars": cars, "phase": SIM.phase}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json", gz=False):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, separators=(",", ":")).encode()
        if not gz and len(body) > 1200 and "gzip" in self.headers.get("Accept-Encoding", ""):
            body, gz = gzip.compress(body, 5), True
        elif gz and "gzip" not in self.headers.get("Accept-Encoding", ""):
            body, gz = gzip.decompress(body), False
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        if gz:
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "600")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_CODE + 10_000:
            raise ValueError("too large")
        raw = self.rfile.read(n).decode("utf-8", "replace") if n else ""
        return json.loads(raw or "{}")

    def do_POST(self):
        path = urlparse(self.path).path
        if path.startswith("/rally/api/"):
            path = path[len("/rally"):]
        if path not in ("/api/bot", "/api/stop"):
            return self._send(404, {"error": "not found"})
        try:
            data = self._body()
        except Exception:
            return self._send(400, {"error": "bad request"})
        me = who(self)
        if not me:
            return self._send(401, {"error": "log in first"})
        user = me["user"]
        fp = os.path.join(BOTS, user + ".py")
        if path == "/api/stop":
            try:
                os.remove(fp)
            except OSError:
                pass
            return self._send(200, {"ok": True})
        if me.get("benched"):
            return self._send(403, {"error": "verify your account with Google on the Grand Prix site first"})
        code = data.get("code") if isinstance(data, dict) else None
        if not isinstance(code, str) or not code.strip():
            return self._send(400, {"error": "empty script"})
        if len(code) > MAX_CODE:
            return self._send(400, {"error": "script too large (200 KB max)"})
        try:
            compile(code, user + ".py", "exec")
        except SyntaxError as e:
            return self._send(400, {"error": "SyntaxError line %s: %s" % (e.lineno, e.msg)})
        if "def drive" not in code:
            return self._send(400, {"error": "your script needs a function drive(state)"})
        os.makedirs(BOTS, exist_ok=True)
        with open(fp + ".tmp", "w", encoding="utf-8") as f:
            f.write(code)
        os.replace(fp + ".tmp", fp)
        return self._send(200, {"ok": True})

    def do_GET(self):
        u = urlparse(self.path)
        path, qs = u.path, parse_qs(u.query)
        if path.startswith("/rally/api/"):
            path = path[len("/rally"):]
        if path in ("/", "/api", "/api/health"):
            return self._send(200, {"ok": True, "rally": True, "phase": SIM.phase})
        if path == "/api/template":
            with open(TEMPLATE, encoding="utf-8") as f:
                return self._send(200, f.read().encode(), "text/x-python; charset=utf-8")
        if path == "/api/my":
            me = who(self)
            if not me:
                return self._send(401, {"error": "log in first"})
            try:
                with open(os.path.join(BOTS, me["user"] + ".py"), encoding="utf-8") as f:
                    code = f.read()
            except OSError:
                code = None
            return self._send(200, {"user": me["user"], "code": code, "status": my_status(me["user"]) if code is not None else None})
        if path == "/api/snapshot":
            return self._send(200, SIM.snapshot())
        if path == "/api/stage":
            b = stage_bytes("viewer")
            return self._send(200, b, gz=True) if b else self._send(503, {"error": "no stage yet"})
        if path == "/api/stage/full":
            b = stage_bytes("public")
            return self._send(200, b, gz=True) if b else self._send(503, {"error": "no stage yet"})
        if path == "/api/standings":
            return self._send(200, SIM.standings())
        if path == "/api/history":
            with SIM.lock:
                return self._send(200, {"events": SIM.history.get("events", [])[-30:][::-1], "championship": SIM.championship()})
        if path == "/api/params":
            return self._send(200, params())
        if path == "/api/replays":
            live = SIM.recorder.path if SIM.recorder and SIM.recorder.f is not None else None
            return self._send(200, {"format": telemetry.FORMAT, "version": telemetry.VERSION, "fields": list(telemetry.FIELDS),
                                    "replays": [dict(r, recording=os.path.join(REPLAYS, r["name"]) == live) for r in telemetry.listing(REPLAYS)]})
        if path == "/api/replay":
            name = (qs.get("name") or [""])[0]
            if not re.fullmatch(r"[A-Za-z0-9_-]+_ss\d+\.jsonl\.gz", name):
                return self._send(400, {"error": "bad replay name"})
            if SIM.recorder and SIM.recorder.f is not None and SIM.recorder.path == os.path.join(REPLAYS, name):
                return self._send(409, {"error": "still recording: this stage's replay is ready when the stage ends"})
            try:
                with open(os.path.join(REPLAYS, name), "rb") as f:
                    body = f.read()
            except OSError:
                return self._send(404, {"error": "no such replay"})
            return self._send(200, body, "application/x-ndjson", gz=True)
        if path == "/api/internal/status":
            if not KEY or self.headers.get("X-Practice-Key") != KEY:
                return self._send(403, {"error": "forbidden"})
            return self._send(200, my_status((qs.get("user") or [""])[0]))
        return self._send(404, {"error": "not found"})


def _alive(pid):
    if sys.platform == "win32":
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x00100000, False, pid)          # SYNCHRONIZE
        if not h:
            return False
        try:
            return k.WaitForSingleObject(h, 0) != 0          # WAIT_OBJECT_0: it has exited
        finally:
            k.CloseHandle(h)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def _parent_watch(pid):
    """started by server.py: when the race server goes (even killed), so do we"""
    while _alive(pid):
        time.sleep(2)
    os._exit(0)


def main():
    if os.environ.get("PITWALL_PARENT_PID", "").isdigit():
        threading.Thread(target=_parent_watch, args=(int(os.environ["PITWALL_PARENT_PID"]),), daemon=True).start()
    os.makedirs(BOTS, exist_ok=True)
    threading.Thread(target=scan, daemon=True).start()
    time.sleep(0.3)
    threading.Thread(target=run, daemon=True).start()
    srv = ThreadingHTTPServer((os.environ.get("HOST", "127.0.0.1"), PORT), Handler)
    srv.daemon_threads = True
    print("rally server on http://127.0.0.1:%d (%s)" % (PORT, "demo" if DEMO else "full"), flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
