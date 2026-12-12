"""Rally bot process: loads one team's script and calls drive(state) for each of its cars every control tick.

The protocol is the Grand Prix runner's (JSON lines over stdin / stdout):
  in : {"type":"init", "track":stage, "params":..., "tyres":..., "cars":[{car_id, name}], "mem":{}, "team":{},
        "setup_ctx": {...} (only at a service, before a stage)}
  in : {"type":"tick", ...world...}
  out: {"type":"ready", "api": 2}  {"type":"setup", "cars": {...}}  {"tick": n, "r": {...}}  {"type":"mem", ...}
Run as: python -m rally.runner <script path> [--role driver|tech]

A two-script team runs two of these. --role tech loads the technician (init(track, params), call(state) -> calls);
--role driver loads the driver, which never receives the track: init has no track, and each tick message carries the
driver's finished states ({"type":"tick","states":{car_id: state}}). Without --role the script is the legacy single
script (drive(state) with everything), kept for tests and rally.local.
"""
import io
import json
import os
import sys
import time
import traceback

proto = sys.stdout
MEM_EVERY = 40
MEM_CAP = 64 * 1024
_BLOCK = ("socket.", "subprocess.", "os.system", "os.exec", "os.spawn", "os.posix_spawn", "os.fork",
          "os.forkpty", "pty.", "ctypes.", "os.kill", "os.killpg", "signal.", "sys.addaudithook",
          "os.chmod", "os.chown", "os.remove", "os.rename", "os.rmdir", "os.mkdir", "os.symlink", "os.link",
          "os.truncate", "shutil.", "urllib.", "http.", "ftplib.", "smtplib.", "webbrowser.", "winreg.")
_WRITE = os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_APPEND | os.O_TRUNC


def out(obj):
    proto.write(json.dumps(obj) + "\n")
    proto.flush()


def other_proc(real, pid):
    """is `real` (a resolved path) inside another process's /proc entry? Every bot runs as the same user, so without this
    a driver could read its technician's pipes (the map) through /proc/<pid>/fd"""
    if not real.startswith("/proc/"):
        return False
    head = real[6:].split("/", 1)[0]
    return head.isdigit() and int(head) != pid


def install_guard():
    me = os.getpid()
    real = os.path.realpath

    def hook(event, args):
        if event.startswith(_BLOCK):
            raise PermissionError("PITWALL sandbox: %s is not allowed in bot scripts" % event)
        if event in ("open", "os.listdir", "os.scandir") and args and isinstance(args[0], (str, bytes)):
            try:
                bad = other_proc(real(os.fsdecode(args[0])), me)
            except Exception:
                bad = False
            if bad:
                raise PermissionError("PITWALL sandbox: other processes are off limits")
        if event == "open" and len(args) >= 3:
            mode, flags = args[1], args[2]
            if (isinstance(mode, str) and any(ch in mode for ch in "wax+")) or (isinstance(flags, int) and flags & _WRITE):
                if args[0] != "/dev/null":
                    raise PermissionError("PITWALL sandbox: writing files is not allowed")
    sys.addaudithook(hook)


class RallySpaces:
    def __init__(self, src, path, cars, track, params, tyres, mem=None, team=None, role="legacy"):
        from rally.botview import RallyView
        self.track, self.params, self.tyres = track, params, tyres
        self.role = role
        self.spaces = {}
        self.warned = set()
        code = compile(src, path, "exec")
        for c in cars:
            g = {"__name__": "bot", "__file__": path}
            exec(code, g)
            if role == "tech":
                if not callable(g.get("call")):
                    raise RuntimeError("your technician script must define a function call(state) -> {\"calls\": [...]}")
            elif "drive" not in g:
                raise RuntimeError("your script must define a function drive(state) -> dict")
            if callable(g.get("init")):
                g["init"](track, params)
            self.spaces[c["car_id"]] = g
        self.view = RallyView(track, tyres)
        mem = mem or {}
        self.mem = {cid: (mem.get(str(cid)) if isinstance(mem.get(str(cid)), dict) else {}) for cid in self.spaces}
        self.team = team if isinstance(team, dict) else {}
        self._mem_sent = None

    def run_setup(self, ctx):
        res = {}
        real = sys.stdout
        for cid, g in self.spaces.items():
            if not callable(g.get("setup")):
                continue
            sys.stdout = io.StringIO()
            try:
                r = g["setup"](dict(ctx, car_id=cid))
                res[str(cid)] = r if isinstance(r, dict) else {"error": "setup() must return a dict"}
            except BaseException:
                res[str(cid)] = {"error": "setup() failed:\n" + traceback.format_exc(limit=3)}
            finally:
                sys.stdout = real
        return res

    def tick_tech(self, world):
        """the technician: call(state) -> {"calls": [...], "setup": {...}, "tyre": "..."}; no controls"""
        from rally.botview import build_tech_state
        from rally.calls import FORBIDDEN
        res_all = {}
        real = sys.stdout
        radio, odo = world.get("radio") or {}, world.get("odo") or {}
        for cid, g in self.spaces.items():
            try:
                state = build_tech_state(self.view, world, cid, self.mem[cid], self.team,
                                         radio.get(str(cid)) or radio.get(cid), odo.get(str(cid), odo.get(cid, 0.0)))
            except Exception:
                res_all[str(cid)] = {"error": "state build failed:\n" + traceback.format_exc(limit=3)}
                continue
            if state is None:
                continue
            state["track"], state["params"], state["tyres"] = self.track, self.params, self.tyres
            buf = io.StringIO()
            sys.stdout = buf
            t0 = time.perf_counter()
            try:
                r = g["call"](state)
                if r is None:
                    r = {}
                if isinstance(r, list):
                    r = {"calls": r}
                if not isinstance(r, dict):
                    raise TypeError("call() must return a dict like {\"calls\": [...]}, got %r" % type(r).__name__)
                sys.stdout = real
                bad = sorted(k for k in r if k in FORBIDDEN)
                warn = []
                if bad and tuple(bad) not in self.warned:
                    self.warned.add(tuple(bad))
                    warn.append("the technician can't drive: %s ignored (send calls instead)" % ", ".join(bad))
                out = {"calls": r.get("calls") or []}
                for k in ("setup", "tyre"):
                    if r.get(k) is not None:
                        out[k] = r[k]
                res_all[str(cid)] = {"controls": out, "warn": warn, "log": buf.getvalue()[-2000:],
                                     "ms": (time.perf_counter() - t0) * 1000}
            except BaseException:
                sys.stdout = real
                res_all[str(cid)] = {"error": traceback.format_exc(limit=4), "log": buf.getvalue()[-2000:]}
        return res_all

    def tick(self, world):
        if self.role == "tech":
            return self.tick_tech(world)
        from rally.botview import build_state_v2
        from rally import autodrive
        res_all = {}
        real = sys.stdout
        for cid, g in self.spaces.items():
            try:
                state = build_state_v2(self.view, world, cid, self.mem[cid], self.team)
            except Exception:
                res_all[str(cid)] = {"error": "state build failed:\n" + traceback.format_exc(limit=3)}
                continue
            if state is None:
                continue
            state["track"], state["params"], state["tyres"] = self.track, self.params, self.tyres
            buf = io.StringIO()
            sys.stdout = buf
            t0 = time.perf_counter()
            try:
                r = g["drive"](state)
                if r is None:
                    r = {}
                if not isinstance(r, dict):
                    raise TypeError("drive() must return a dict, got %r" % type(r).__name__)
                r = autodrive.apply(state, r)
                sys.stdout = real
                res_all[str(cid)] = {"controls": r, "log": buf.getvalue()[-2000:], "ms": (time.perf_counter() - t0) * 1000}
            except BaseException:
                sys.stdout = real
                res_all[str(cid)] = {"error": traceback.format_exc(limit=4), "log": buf.getvalue()[-2000:]}
        return res_all

    def mem_report(self):
        mem, errs = {}, {}
        for cid, m in self.mem.items():
            try:
                s = json.dumps(m)
            except (TypeError, ValueError):
                errs[str(cid)] = "state['mem'] must be JSON-serialisable"
                continue
            if len(s) > MEM_CAP:
                errs[str(cid)] = "state['mem'] is over 64 KB, so it wasn't saved"
                continue
            mem[str(cid)] = m
        try:
            team = json.loads(json.dumps(self.team))
            if len(json.dumps(team)) > MEM_CAP:
                raise ValueError
        except (TypeError, ValueError):
            team = None
            errs["team"] = "state['team'] must be JSON-serialisable and under 64 KB"
        rep = {"mem": mem, "team": team, "errors": errs}
        key = json.dumps(rep, sort_keys=True)
        if key == self._mem_sent:
            return None
        self._mem_sent = key
        return rep


class DriverSpaces:
    """the driver's script, one namespace per car. It is handed finished states (no track) and returns controls."""
    def __init__(self, src, path, cars, params):
        self.params = params
        self.spaces = {}
        code = compile(src, path, "exec")
        for c in cars:
            g = {"__name__": "bot", "__file__": path}
            exec(code, g)
            if "drive" not in g:
                raise RuntimeError("your driver script must define a function drive(state) -> dict")
            if callable(g.get("init")):
                g["init"](params)
            self.spaces[c["car_id"]] = g

    def tick(self, states):
        from rally import autodrive
        res_all = {}
        real = sys.stdout
        for cid, g in self.spaces.items():
            state = states.get(cid, states.get(str(cid)))
            if state is None:
                continue
            state["params"] = self.params
            buf = io.StringIO()
            sys.stdout = buf
            t0 = time.perf_counter()
            try:
                r = g["drive"](state)
                if r is None:
                    r = {}
                if not isinstance(r, dict):
                    raise TypeError("drive() must return a dict, got %r" % type(r).__name__)
                r = autodrive.apply(state, r)
                sys.stdout = real
                res_all[str(cid)] = {"controls": r, "log": buf.getvalue()[-2000:], "ms": (time.perf_counter() - t0) * 1000}
            except BaseException:
                sys.stdout = real
                res_all[str(cid)] = {"error": traceback.format_exc(limit=4), "log": buf.getvalue()[-2000:]}
        return res_all

    def mem_report(self):
        return None


def main():
    path = sys.argv[1]
    role = sys.argv[sys.argv.index("--role") + 1] if "--role" in sys.argv else "legacy"
    line = sys.stdin.readline()
    if not line:
        return
    init = json.loads(line)
    import numpy  # noqa: F401  (imported before the guard)
    import rally.botview, rally.autodrive  # noqa: F401,E401
    if os.environ.get("PITWALL_GUARD") == "1":
        install_guard()
    cars = init["cars"]
    buf = io.StringIO()
    sys.stdout = buf
    try:
        src = init["code"] if "code" in init else open(path, encoding="utf-8").read()
        if role == "driver":
            bots = DriverSpaces(src, path, cars, init["params"])
        else:
            bots = RallySpaces(src, path, cars, init["track"], init["params"], init.get("tyres"), init.get("mem"), init.get("team"),
                               role=role)
    except BaseException:
        sys.stdout = proto
        out({"type": "fatal", "error": traceback.format_exc(limit=6)})
        err = "script failed to load:\n" + traceback.format_exc(limit=0)
        for _ in sys.stdin:
            out({"r": {str(c["car_id"]): {"error": err} for c in cars}})
        return
    sys.stdout = proto
    out({"type": "ready", "api": 2, "log": buf.getvalue()})
    if init.get("setup_ctx") and role != "driver":
        try:
            out({"type": "setup", "cars": bots.run_setup(init["setup_ctx"])})
        except (TypeError, ValueError):
            out({"type": "setup", "cars": {}})
    n = 0
    for line in sys.stdin:
        try:
            world = json.loads(line)
        except Exception:
            continue
        res = bots.tick(world.get("states") or {} if role == "driver" else world)
        try:
            out({"tick": world.get("tick"), "r": res})
        except (TypeError, ValueError):
            out({"tick": world.get("tick"), "r": {k: ({"error": "drive() returned a value that isn't JSON-serialisable"} if "controls" in v else v)
                                                  for k, v in res.items()}})
        n += 1
        if n % MEM_EVERY == 0:
            rep = bots.mem_report()
            if rep:
                out({"type": "mem", **rep})


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    main()
