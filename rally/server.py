"""The rally server: runs the rally (rally/sim.py) in real time and serves it to viewers. It is its own app:
its own process and service, its own site (rally/web/), its own data. Players keep their Grand Prix account:
the site logs in against the main server, and this server checks each Bearer token by asking the main server
(PITWALL_MAIN_API, GET /api/me) who it belongs to. Every team is two scripts, a driver and a technician: they go
to DATA_DIR/bots/<user>.driver.py and <user>.tech.py; this process picks the pair up, hosts them (two sandboxed
processes per team, as in the Grand Prix) and fills the field with house cars.

Public API (CORS open):  GET /api/snapshot /api/stage /api/stage/full /api/standings /api/history /api/params
                         /api/replays /api/replay?name= /api/debris?since= /api/template?which=driver|technician;
                         with a token: GET /api/my, POST /api/bot {driver, technician}, POST /api/stop,
                         POST /api/build {levels, locked} (the car build, rally/build.py);
                         admins: GET /api/admin, POST /api/admin/weather.
                         /rally/api/<x> is accepted as an alias of /api/<x>.

Run it:  python -m rally.server   (HOST=127.0.0.1 PORT=18767, data in ./data/rally,
                                    PITWALL_MAIN_API=http://127.0.0.1:8765)
"""
import gzip
import hashlib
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
from rally import livery as RLV                                          # noqa: E402
from rally import build as RBUILD                                        # noqa: E402

DATA_DIR = os.environ.get("PITWALL_DATA") or os.path.join(ROOT, "data", "rally")
MAIN_DATA = os.environ.get("PITWALL_MAIN_DATA") or os.path.dirname(DATA_DIR)
BOTS = os.path.join(DATA_DIR, "bots")
HOUSE_DIR = os.path.join(DATA_DIR, "house")
MEM_DIR = os.path.join(DATA_DIR, "memory")
LIVERIES = os.path.join(DATA_DIR, "liveries")      # rally/livery.py: <user>.json + .atlas (decals), <user>.parts.json (body kit and rims)
LIVERY_LAST, PARTS_LAST = {}, {}                   # save times per user (livery.rate_ok)
PORT = int(os.environ.get("PORT", "18767"))
KEY = os.environ.get("PITWALL_PRACTICE_KEY", "")
DEMO = os.environ.get("PITWALL_DEMO") == "1"
TEST_ADMIN = os.environ.get("PITWALL_RALLY_TEST_ADMIN") == "1"     # local testing: weather controls without a login (loopback only)
CARS = int(os.environ.get("PITWALL_RALLY_CARS", "1"))
FIELD = int(os.environ.get("PITWALL_RALLY_FIELD", "3"))        # house cars (each one costs sim CPU and viewer GPU: up to 16)
SANDBOX = os.path.join(ROOT, "sandbox.sb")
TEMPLATE = os.path.join(ROOT, "examples", "rally_driver.py")
TECH_TEMPLATE = os.path.join(ROOT, "examples", "rally_technician.py")
PAIR_RE = re.compile(r"^([a-z0-9_\-]{1,32})\.(driver|tech)\.py$")
NAME_RE = re.compile(r"^[a-z0-9_\-]{1,32}$")
MAIN_API = (os.environ.get("PITWALL_MAIN_API") or "http://127.0.0.1:8765").rstrip("/")
MAX_CODE = 200_000
DROP_MAX = 4 * 1024 * 1024    # bytes of a body with no use for them that are still read (a livery is 2.3 MB at most)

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


def bot_command(path, role=None):
    cmd = [sys.executable, "-u", os.path.join(ROOT, "rally", "runner.py"), path] + (["--role", role] if role else [])
    if sys.platform == "darwin" and os.path.exists("/usr/bin/sandbox-exec") and os.environ.get("PITWALL_NO_SANDBOX") != "1":
        home = os.path.expanduser("~")
        return ["/usr/bin/sandbox-exec", "-f", SANDBOX, "-D", "HOME=" + home, "-D", "PYHOME=" + sys.base_prefix,
                "-D", "PYHOME2=" + sys.prefix, "-D", "APPDIR=" + ROOT, "-D", "DATADIR=" + MAIN_DATA,
                "-D", "BOTFILE=" + path] + cmd
    return cmd


def popen_bot(path, role=None):
    u = _linux_bot_user()
    extra = {"user": u.pw_uid, "group": u.pw_gid, "extra_groups": [], "preexec_fn": _bot_limits} if u else {}
    env = {"PATH": os.environ.get("PATH", "/usr/bin:/bin") if sys.platform == "win32" else "/usr/bin:/bin",
           "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1", "HOME": "/var/empty",
           "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1", "PITWALL_GUARD": "1" if u else "0"}
    if sys.platform == "win32":
        env["SYSTEMROOT"] = os.environ.get("SYSTEMROOT", r"C:\Windows")
    return subprocess.Popen(bot_command(path, role), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            cwd=ROOT, text=True, bufsize=1, encoding="utf-8", env=env, **extra)


DRIVERS = Drivers(popen=popen_bot, mem_dir=MEM_DIR)
DRIVERS.send_code = bool(_linux_bot_user())     # the bot user can't read the data volume: send the code itself
SIM.drivers = DRIVERS


# ---------------------------------------------------------------- the field
HOUSE_STYLE = {"Apex": 0.86, "Blaze": 0.90, "Comet": 0.80, "Nova": 0.84, "Dune": 0.76, "Frost": 0.82,
               "Volt": 0.88, "Ridge": 0.78, "Ember": 0.85, "Talon": 0.81, "Gale": 0.83,
               "Rogue": 0.87, "Storm": 0.84, "Flint": 0.79, "Viper": 0.86, "Onyx": 0.82}
HOUSE_DRIFT = {"Apex": 0.70, "Blaze": 0.85, "Comet": 0.60, "Nova": 0.75, "Dune": 0.85, "Frost": 0.65,
               "Volt": 0.80, "Ridge": 0.60, "Ember": 0.80, "Talon": 0.75, "Gale": 0.70,
               "Rogue": 0.85, "Storm": 0.70, "Flint": 0.60, "Viper": 0.80, "Onyx": 0.75}   # how happily each goes sideways


def house_script(name):
    """the house cars run the starter pair, each driver a little braver or more careful -> (driver path, technician path)"""
    os.makedirs(HOUSE_DIR, exist_ok=True)
    fp = os.path.join(HOUSE_DIR, name + ".driver.py")
    with open(TEMPLATE, encoding="utf-8") as f:
        src = f.read()
    src = re.sub(r"^AGGRESSION = [0-9.]+", "AGGRESSION = %.2f" % HOUSE_STYLE.get(name, 0.8), src, count=1, flags=re.M)
    src = re.sub(r"^DRIFT = [0-9.]+", "DRIFT = %.2f" % HOUSE_DRIFT.get(name, 0.7), src, count=1, flags=re.M)
    try:
        with open(fp, encoding="utf-8") as f:
            if f.read() == src:
                return fp, TECH_TEMPLATE
    except OSError:
        pass
    with open(fp, "w", encoding="utf-8") as f:
        f.write(src)
    return fp, TECH_TEMPLATE


MTIMES = {}
LEGACY_NOTED = set()


def scan():
    os.makedirs(BOTS, exist_ok=True)
    while True:
        try:
            files = {}
            for fn in os.listdir(BOTS):
                m = PAIR_RE.match(fn)
                if m:
                    fp = os.path.join(BOTS, fn)
                    files.setdefault(m.group(1), {})[m.group(2)] = (fp, os.path.getmtime(fp))
                elif fn.endswith(".py") and NAME_RE.match(fn[:-3]) and fn not in LEGACY_NOTED:
                    LEGACY_NOTED.add(fn)
                    print("rally: skipping %s: single-script bots are retired, deploy a driver and a technician" % fn, flush=True)
            users = {u: (f["driver"][0], f["tech"][0], (f["driver"][1], f["tech"][1])) for u, f in files.items()
                     if "driver" in f and "tech" in f}
            with SIM.lock:
                for owner in [o for o, t in SIM.teams.items() if not t["house"] and o not in users]:
                    SIM.remove_team(owner, "script removed")
                    DRIVERS.drop(owner)
                    MTIMES.pop(owner, None)
                for owner, (fd, ft, mt) in users.items():
                    if owner not in SIM.teams:
                        SIM.add_team(owner)
                        DRIVERS.set_team(SIM, owner, fd, tech=ft, build=os.path.join(BOTS, owner + ".build.json"))
                        MTIMES[owner] = mt
                        if SIM.phase in ("service", "tyre_zone"):
                            DRIVERS.restart(SIM, owner)
                    elif MTIMES.get(owner) != mt:
                        MTIMES[owner] = mt
                        DRIVERS.set_team(SIM, owner, fd, tech=ft, build=os.path.join(BOTS, owner + ".build.json"))
                        DRIVERS.restart(SIM, owner)
                        SIM.log("deploy", "%s deployed new scripts" % owner, owner=owner)
                before = {o for o, t in SIM.teams.items() if t["house"]}
                SIM.sync_house(len(users))
                for o, t in SIM.teams.items():
                    if t["house"] and o not in before:
                        fd, ft = house_script(o)
                        DRIVERS.set_team(SIM, o, fd, house=True, tech=ft)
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
                 "vital": {k: round(e.car.parts[k], 3) for k in ("engine", "transmission", "steering")},
                 "reason": e.reason, "late": e.late, "setup": e.car.setup, "build": dict(getattr(e.car, "build", {})), "tyre": e.car.tyre,
                 "next_tyre": e.car.next_tyre}
                for e in SIM.entries.values() if e.owner == user]
    return {"bot": DRIVERS.status(user), "cars": cars, "phase": SIM.phase}


def is_admin(handler):
    """may this request steer the weather? An admin account of the Grand Prix server, or (PITWALL_RALLY_TEST_ADMIN=1,
    for testing at home) any request made on this machine itself. Never set that variable where a proxy, a tunnel or
    Tailscale Funnel publishes this port: their requests arrive from 127.0.0.1 too (the X-Forwarded-For check is a
    second lock, not the first)."""
    if TEST_ADMIN and handler.client_address[0] in ("127.0.0.1", "::1") and not handler.headers.get("X-Forwarded-For"):
        return True
    me = who(handler)
    return bool(me and me.get("admin"))


def my_scripts(user):
    """-> {"driver": src, "technician": src}, or None unless both are deployed"""
    code = {}
    for kind, name in (("driver", "driver"), ("tech", "technician")):
        try:
            with open(os.path.join(BOTS, "%s.%s.py" % (user, kind)), encoding="utf-8") as f:
                code[name] = f.read()
        except OSError:
            return None
    return code


class BodyCount:
    """A connection's input that counts what is read with read(): the bodies (request lines and headers come with readline)."""
    def __init__(self, f):
        self.f, self.count = f, 0

    def read(self, *a):
        data = self.f.read(*a)
        self.count += len(data)
        return data

    def __getattr__(self, k):
        return getattr(self.f, k)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    body_len = 0       # what this request's Content-Length says (None = its end can't be told)

    def log_message(self, *a):
        pass

    def setup(self):
        super().setup()
        self.rfile = BodyCount(self.rfile)

    def parse_request(self):
        """As in the Grand Prix's server.py: a body has one Content-Length."""
        self.body_len = 0
        if not super().parse_request():
            return False
        lengths = {v.strip() for v in self.headers.get_all("Content-Length") or ()} - {""}
        if self.headers.get("Transfer-Encoding") or len(lengths) > 1 or any(not re.fullmatch("[0-9]{1,18}", v) for v in lengths):
            self.body_len, self.close_connection = None, True
            if self.command == "POST":
                self._send(400, {"error": "send the body with one Content-Length"})
                return False
        else:
            self.body_len = int(lengths.pop()) if lengths else 0
        return True

    def handle_one_request(self):
        """The rest of a body that the reply didn't wait for (not logged in, too large...) is read and dropped, so that the next
        request starts where it should, and a connection that closes now doesn't take the reply along."""
        self.rfile.count = self.body_len = 0
        super().handle_one_request()
        left = DROP_MAX if self.body_len is None else self.body_len - self.rfile.count
        if left <= 0:
            return
        self.connection.settimeout(0.2 if self.body_len is None else 10)
        drop = min(left, DROP_MAX)
        try:
            while drop > 0:
                got = len(self.rfile.read(min(drop, 65536)))
                if not got:
                    break
                drop -= got
        except OSError:          # too slow, or gone
            self.close_connection = True
        self.connection.settimeout(self.timeout)
        if left > DROP_MAX:
            self.close_connection = True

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
        if n > 2 * MAX_CODE + 10_000:                    # (a deploy is two scripts)
            raise ValueError("too large")
        raw = self.rfile.read(n).decode("utf-8", "replace") if n else ""
        return json.loads(raw or "{}")

    def _livery_get(self, path, qs):
        """/api/livery/revs {revs: {user: rev}, parts: {user: {rev, ...}}} (what viewers poll), /api/livery?user=, /api/livery/atlas?user=&rev="""
        if path == "/api/livery/revs":
            body = json.dumps({"revs": RLV.revs(LIVERIES), "parts": RLV.parts_revs(LIVERIES)}, sort_keys=True, separators=(",", ":")).encode()
            etag = '"%s"' % hashlib.sha1(body).hexdigest()[:16]
            same = self.headers.get("If-None-Match") == etag
            self.send_response(304 if same else 200)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "0" if same else str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            if not same:
                self.wfile.write(body)
            return
        user = (qs.get("user") or [""])[0]
        if not RLV.valid_user(user):
            return self._send(400, {"error": "bad user name"})
        if path == "/api/livery":
            meta = RLV.load_meta(LIVERIES, user)
            return self._send(200, RLV.public_doc(meta)) if meta else self._send(404, {"error": "no livery"})
        got = RLV.load_atlas(LIVERIES, user)                                   # /api/livery/atlas
        rev = (qs.get("rev") or [""])[0]
        if not got or (rev and rev != str(got[2])):                             # a stale ?rev= is never answered with newer bytes (it is cached forever)
            return self._send(404, {"error": "no livery"})
        self.send_response(200)
        self.send_header("Content-Type", got[0])
        self.send_header("Content-Length", str(len(got[1])))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'none'")
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if rev else "no-cache")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(got[1])

    def _livery_post(self, path):
        """POST /api/livery {decals, atlas: base64} saves your livery, {clear: true} removes it; POST /api/livery/parts {parts} saves the body kit and
        rims, {clear: true} resets them. Own car only; an admin (is_admin) may add user: NAME with clear: true to reset anyone's."""
        me = who(self)
        if not me:
            return self._send(401, {"error": "log in first"})
        user = me["user"]
        parts = path == "/api/livery/parts"
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > (4096 if parts else RLV.MAX_BODY):
            self.close_connection = True
            return self._send(413, {"error": "too large"})
        try:
            body = json.loads(self.rfile.read(n) if n > 0 else b"{}")
        except ValueError:
            return self._send(400, {"error": "bad JSON"})
        if not isinstance(body, dict):
            return self._send(400, {"error": "send a JSON object"})
        target = user
        if body.get("user") is not None and str(body["user"]).strip().lower() != user:
            if not is_admin(self):
                return self._send(403, {"error": "you can only change your own car"})
            target = str(body["user"]).strip().lower()
            if body.get("clear") is not True or not RLV.valid_user(target):
                return self._send(403, {"error": "admins can only clear another player's livery or parts"})
        if body.get("clear") is True:
            return self._send(200, {"ok": True, "cleared": (RLV.clear_parts if parts else RLV.clear)(LIVERIES, target)})
        try:
            if parts:
                clean = RLV.validate_parts(body.get("parts"))
            else:
                decals, ctype, image = RLV.parse_request(body)
        except RLV.LiveryError as e:
            return self._send(400, {"error": str(e)})
        if not RLV.valid_user(user):
            return self._send(400, {"error": "this account name can not have a livery"})
        if not RLV.rate_ok(PARTS_LAST if parts else LIVERY_LAST, user):
            return self._send(429, {"error": "slow down: one save every few seconds"})
        rev = RLV.save_parts(LIVERIES, user, clean) if parts else RLV.save(LIVERIES, user, decals, ctype, image)
        return self._send(200, {"ok": True, "rev": rev})

    def do_POST(self):
        path = urlparse(self.path).path
        if path.startswith("/rally/api/"):
            path = path[len("/rally"):]
        if path in ("/api/livery", "/api/livery/parts"):
            return self._livery_post(path)
        if path not in ("/api/bot", "/api/stop", "/api/build", "/api/admin/weather", "/api/internal/weather"):
            return self._send(404, {"error": "not found"})
        try:
            data = self._body()
        except Exception:
            return self._send(400, {"error": "bad request"})
        if path in ("/api/admin/weather", "/api/internal/weather"):     # force / lock / release the weather (rally/weather.py)
            ok = (KEY and self.headers.get("X-Practice-Key") == KEY) if path == "/api/internal/weather" else False
            if not (ok or is_admin(self)):
                return self._send(403, {"error": "admin only"})
            try:
                if not isinstance(data, dict):
                    raise ValueError("send a JSON object")
                with SIM.lock:
                    apply_weather(SIM.weather, data)
                    state = SIM.weather.public()
            except (ValueError, TypeError) as e:
                return self._send(400, {"error": str(e)})
            return self._send(200, {"ok": True, "weather": state})
        me = who(self)
        if not me:
            return self._send(401, {"error": "log in first"})
        user = me["user"]
        if path == "/api/build":   # the car build under a cost cap (rally/build.py); applied at the next service
            lv, err = RBUILD.validate(data.get("levels") if isinstance(data, dict) else None)
            if err:
                return self._send(400, {"error": err})
            locked = data.get("locked", True)
            if not isinstance(locked, bool):
                return self._send(400, {"error": "locked must be true or false"})
            try:
                RBUILD.save_file(os.path.join(BOTS, user + ".build.json"), lv, locked)
            except OSError:
                return self._send(500, {"error": "could not save the build"})
            return self._send(200, {"ok": True, "levels": lv, "locked": locked, "cost": RBUILD.cost(lv), "cap": RBUILD.CAP,
                                    "applies": "at your next service, before the next stage"})
        fps = {"driver": os.path.join(BOTS, user + ".driver.py"), "tech": os.path.join(BOTS, user + ".tech.py")}
        if path == "/api/stop":
            for fp in list(fps.values()) + [os.path.join(BOTS, user + ".py")]:
                try:
                    os.remove(fp)
                except OSError:
                    pass
            return self._send(200, {"ok": True})
        if me.get("benched"):
            return self._send(403, {"error": "verify your account with Google first (account menu: Verify with Google)"})
        if not isinstance(data, dict):
            return self._send(400, {"error": "bad request"})
        if "code" in data and "driver" not in data:
            return self._send(400, {"error": "every car is two scripts now: send {driver, technician}"})
        srcs = {"driver": data.get("driver"), "tech": data.get("technician")}
        need = {"driver": "def drive", "tech": "def call"}
        for kind, code in srcs.items():
            nm = "technician" if kind == "tech" else "driver"
            if not isinstance(code, str) or not code.strip():
                return self._send(400, {"error": "the %s script is empty (a team is a driver and a technician)" % nm})
            if len(code) > MAX_CODE:
                return self._send(400, {"error": "%s script too large (200 KB max)" % nm})
            try:
                compile(code, "%s.%s.py" % (user, kind), "exec")
            except SyntaxError as e:
                return self._send(400, {"error": "%s: SyntaxError line %s: %s" % (nm, e.lineno, e.msg)})
            except ValueError:
                return self._send(400, {"error": "%s: the script has characters Python can't read" % nm})
            if need[kind] not in code:
                return self._send(400, {"error": "your %s script needs a function %s(state)" % (nm, need[kind][4:])})
        os.makedirs(BOTS, exist_ok=True)
        for kind, fp in fps.items():
            with open(fp + ".tmp", "w", encoding="utf-8") as f:
                f.write(srcs[kind])
        for fp in fps.values():
            os.replace(fp + ".tmp", fp)
        try:
            os.remove(os.path.join(BOTS, user + ".py"))                  # a retired single-script deploy
        except OSError:
            pass
        return self._send(200, {"ok": True})

    def do_GET(self):
        u = urlparse(self.path)
        path, qs = u.path, parse_qs(u.query)
        if path.startswith("/rally/api/"):
            path = path[len("/rally"):]
        if path in ("/", "/api", "/api/health"):
            return self._send(200, {"ok": True, "rally": True, "phase": SIM.phase})
        if path in ("/api/livery", "/api/livery/revs", "/api/livery/atlas"):
            return self._livery_get(path, qs)
        if path == "/api/template":              # ?which=driver|technician
            which = (qs.get("which") or ["driver"])[0]
            if which not in ("driver", "technician"):
                return self._send(400, {"error": "which must be driver or technician"})
            with open(TEMPLATE if which == "driver" else TECH_TEMPLATE, encoding="utf-8") as f:
                return self._send(200, f.read().encode(), "text/x-python; charset=utf-8")
        if path == "/api/admin":                 # does this visitor get the weather test panel?
            return self._send(200, {"admin": is_admin(self)})
        if path == "/api/my":
            me = who(self)
            if not me:
                return self._send(401, {"error": "log in first"})
            code = my_scripts(me["user"])
            bl, bk, be = RBUILD.load_file(os.path.join(BOTS, me["user"] + ".build.json"))
            build = dict(RBUILD.describe(), levels=bl or dict(RBUILD.NEUTRAL), locked=bk if bl else False, saved=bl is not None, error=be)
            build["points"] = RBUILD.cost(build["levels"])      # (build["cost"] is the formula text)
            return self._send(200, {"user": me["user"], "driver": code and code["driver"], "technician": code and code["technician"],
                                    "code": code and code["driver"], "status": my_status(me["user"]) if code is not None else None,
                                    "build": build})
        if path == "/api/snapshot":
            return self._send(200, SIM.snapshot())
        if path == "/api/debris":              # ?since=<rev>: the debris pieces changed after that revision (0 = all of them)
            try:
                since = max(0, int((qs.get("since") or ["0"])[0]))
            except ValueError:
                return self._send(400, {"error": "since must be a revision number"})
            with SIM.lock:
                return self._send(200, SIM.debris.since(since))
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


def apply_weather(w, data):
    """{"auto": true} hands the weather back to the generator; otherwise {"kind"| rain, fog, snow, wind, wetness, cloud,
    temp, "transition_s", "lock"} forces it (see rally/weather.py)"""
    if data.get("auto"):
        w.auto()
        return
    keys = ("kind", "rain", "fog", "snow", "wind", "wetness", "cloud", "temp", "transition_s", "lock", "snow_depth", "puddles", "ice")
    args = {k: data[k] for k in keys if data.get(k) is not None}
    if not args:
        raise ValueError("nothing to set: give a kind or fields, or {\"auto\": true}")

    def num(v, name, lo, hi):                 # everything is checked before anything is set (json lets NaN and Infinity through)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or v != v or abs(v) == float("inf"):
            raise ValueError("%s must be a number" % name)
        return min(hi, max(lo, float(v)))
    for k in ("rain", "fog", "cloud", "wetness", "puddles", "ice"):
        if k in args:
            args[k] = num(args[k], k, 0.0, 1.0)
    for k in ("snow", "snow_depth"):          # no upper limit by hand: lying snow (1.0 = a full blanket, about 10 cm) and
        if k in args:                         # snowfall (the generator itself never goes above 1)
            args[k] = num(args[k], k, 0.0, float("inf"))
    if "temp" in args:
        args["temp"] = num(args["temp"], "temp", -40.0, 50.0)
    if "transition_s" in args:
        args["transition_s"] = num(args["transition_s"], "transition_s", 0.0, 600.0)
    if "wind" in args:
        v = args["wind"]
        if isinstance(v, (list, tuple)):
            if len(v) != 2:
                raise ValueError("wind must be a speed or [x, y]")
            args["wind"] = [num(v[0], "wind", -40.0, 40.0), num(v[1], "wind", -40.0, 40.0)]
        else:
            args["wind"] = num(v, "wind", 0.0, 40.0)
    if "kind" in args and not isinstance(args["kind"], str):
        raise ValueError("kind must be a name")
    if "lock" in args:
        args["lock"] = bool(args["lock"])
    w.set(**args)
    w.step(0.0)                  # a transition_s of 0 shows in the answer already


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
