"""Driver sources for the rally sim. A team is two scripts, a driver and a technician (rally/calls.py): each runs in its
own bot process (as in the Grand Prix), or in-process for the house cars and local testing. The technician gets the
map and returns calls; the server validates, rate-limits and delays them and hands them to the driver, whose state
has no map. (A team with no technician script is the legacy single script, kept for tests and rally.local.)
A driver source has prepare(sim, setup_ctx), push(sim, world), get(cid), error(cid), setup(cid), note(cid, line),
logs(owner) and status(owner)."""
import collections
import json
import os
import queue
import subprocess
import sys
import threading
import time
import traceback

from rally.calls import Radio, label
from rally.car import SETUP_KEYS

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def tyre_table():
    from rally.car import TYRES
    return {k: dict(v) for k, v in TYRES.items()}


def params():
    from rally.car import RP
    return dict(RP)


class Team:
    """one team's cars and the latest from its bot(s). path = the driver script (or the legacy single script),
    tech_path = the technician script (None: legacy)"""
    def __init__(self, owner, path, house=False, tech_path=None):
        self.owner, self.path, self.house, self.tech_path = owner, path, house, tech_path
        self.tech_latest = {}
        self.tech_errors = {}
        self.tech_ms = {}
        self.tech_fatal = None
        self.said = {}
        self.radios = {}
        self.lock = threading.Lock()
        self.cars = []
        self.latest = {}
        self.errors = {}
        self.logs = collections.deque(maxlen=60)
        self.setups = {}
        self.build_path = None       # <user>.build.json: the build saved from the page (rally/build.py)
        self.ms = {}
        self.api = 2
        self.started = None
        self.fatal = None

    def note(self, line):
        with self.lock:
            self.logs.append(line[:500])


MAX_LINE = 4 << 20          # one message from a bot process: longer lines are thrown away unread (the server's memory is not the bot's)
LOAD_S = 15.0               # until a script has loaded; after that a tick is answered within 3 s


def _capped(f, cap=MAX_LINE):
    """the lines of a text stream, never holding more than cap characters of one"""
    if not hasattr(f, "readline"):
        yield from f
        return
    while True:
        line = f.readline(cap + 1)
        if not line:
            return
        if len(line) > cap and not line.endswith("\n"):
            while True:
                more = f.readline(cap)
                if not more or more.endswith("\n"):
                    break
            continue
        yield line


def _consume(host, res):
    """store one process's results for its cars (shared by InProc and Proc)"""
    t, role = host.team, host.role
    tech = role == "tech"
    latest, errors, ms = (t.tech_latest, t.tech_errors, t.tech_ms) if tech else (t.latest, t.errors, t.ms)
    tag = {"tech": "[tech] ", "driver": "[drv] "}.get(role, "")
    if not isinstance(res, dict):                        # a script can print anything: only the shapes we know get in
        return
    with t.lock:
        for cid, r in res.items():
            if not str(cid).isdigit() or not isinstance(r, dict) or int(cid) not in t.cars:
                continue
            cid = int(cid)
            if isinstance(r.get("log"), str) and r["log"]:
                t.logs.extend((tag + "#%d " % cid + ln)[:500] for ln in r["log"][-4000:].rstrip("\n").split("\n")[-40:])
            for w in (r.get("warn") if isinstance(r.get("warn"), list) else [])[:20]:
                t.logs.append(tag + "[warning] " + str(w)[:500])
            if "error" in r:
                err = str(r["error"])[-800:]
                if errors.get(cid) != err:
                    t.logs.append(tag + "[error] " + err)
                errors[cid], latest[cid] = err, None
            else:
                errors.pop(cid, None)
                ctl = r.get("controls")
                if not isinstance(ctl, dict):
                    ctl = {}
                if role == "driver":
                    say = ctl.pop("say", None)
                    if say is not None:
                        t.said[cid] = say
                    if "tyre" in ctl or "tire" in ctl:
                        ctl.pop("tyre", None)
                        ctl.pop("tire", None)
                        if "tyre" not in host.warned:
                            host.warned.add("tyre")
                            t.logs.append(tag + "[warning] the driver can't choose tyres: the technician does (setup / tyre)")
                latest[cid] = ctl
                v = r.get("ms", 0.0)
                ms[cid] = v if isinstance(v, (int, float)) and not isinstance(v, bool) and v == v else 0.0


class InProc:
    """runs a team's script inside this process (trusted code only: the house cars, tests, rally.local).
    role: "legacy" (one script does it all), "driver" or "tech" """
    def __init__(self, team, role="legacy"):
        self.team = team
        self.role = role
        self.path = team.tech_path if role == "tech" else team.path
        self.spaces = None
        self.warned = set()

    def start(self, sim, setup_ctx, mem, code=None):
        from rally.runner import DriverSpaces, RallySpaces
        t = self.team
        cars = [{"car_id": cid, "name": sim.entries[cid].name} for cid in t.cars if cid in sim.entries]
        try:
            with open(self.path, encoding="utf-8") as f:
                src = f.read()
            if self.role == "driver":
                self.spaces = DriverSpaces(src, self.path, cars, params())
            else:
                self.spaces = RallySpaces(src, self.path, cars, sim.stage.public(), params(), tyre_table(), mem.get("mem"),
                                          mem.get("team"), role=self.role)
            self._fatal(None)
            if setup_ctx and self.role != "driver":
                for cid, lv in self.spaces.run_setup(setup_ctx).items():
                    t.setups[int(cid)] = lv
        except Exception:
            self.spaces = None
            self._fatal(traceback.format_exc(limit=4))
            t.note("[fatal] " + self.team.tech_fatal if self.role == "tech" else "[fatal] " + t.fatal)

    def _fatal(self, v):
        if self.role == "tech":
            self.team.tech_fatal = v
        else:
            self.team.fatal = v

    def push(self, payload):
        if not self.spaces:
            return
        _consume(self, self.spaces.tick(payload))

    def stop(self):
        self.spaces = None

    def alive(self):
        return self.spaces is not None


class Proc:
    """a sandboxed bot process (the Grand Prix's bot_command / popen_bot rules)"""
    def __init__(self, team, popen, role="legacy"):
        self.team = team
        self.role = role
        self.path = team.tech_path if role == "tech" else team.path
        self.warned = set()
        self.popen = popen
        self.proc = None
        self.gen = 0
        self.busy_since = None
        self.out = queue.Queue()     # lines for _writer: the init line, then a tick at a time
        self.unsent = False          # the process has not taken all of them yet
        self.sent_at = 0.0           # the last tick was handed over
        self.loaded_at = None        # its first message came: the script has loaded
        self.alive_flag = False
        self.restart_at = None
        self.backoff = 0.0
        self.mem = None

    def start(self, sim, setup_ctx, mem, code=None):
        self.stop()
        self.gen += 1
        gen = self.gen
        t = self.team
        cars = [{"car_id": cid, "name": sim.entries[cid].name} for cid in t.cars if cid in sim.entries]
        if not cars:
            return
        self.mem = mem
        init = {"type": "init", "track": sim.stage.public(), "params": params(), "tyres": tyre_table(), "cars": cars,
                "car_id": cars[0]["car_id"], "name": cars[0]["name"],
                "mem": {str(c["car_id"]): (mem.get("mem") or {}).get(c["name"], {}) for c in cars},
                "team": mem.get("team") or {}}
        if self.role == "driver":                            # the driver never gets the map
            init = {"type": "init", "role": "driver", "params": params(), "cars": cars}
        if setup_ctx and self.role != "driver":
            init["setup_ctx"] = setup_ctx
        if code is not None:
            init["code"] = code
        try:
            line = json.dumps(init, separators=(",", ":")) + "\n"
            self.proc = self.popen(self.path) if self.role == "legacy" else self.popen(self.path, self.role)
        except Exception as e:
            t.note("[error] failed to start: %s" % e)
            self.proc = None
            return
        self.out, self.unsent = queue.Queue(), True
        self.out.put(line)
        self.busy_since = self.loaded_at = None
        self.alive_flag = True
        t.started = time.time()
        threading.Thread(target=self._writer, args=(self.proc.stdin, self.out, gen), daemon=True).start()
        threading.Thread(target=self._reader, args=(self.proc.stdout, gen), daemon=True).start()
        threading.Thread(target=self._stderr, args=(self.proc.stderr, gen), daemon=True).start()

    def _writer(self, pipe, lines, gen):
        """Writes what start() and push() hand over: a process that is slow to read keeps this thread waiting, not the rally."""
        while True:
            line = lines.get()
            if line is None:
                return
            try:
                pipe.write(line)
                pipe.flush()
            except Exception as e:
                if gen == self.gen and self.alive_flag:
                    self.alive_flag = False
                    self.restart_at = time.time() + 1
                    self.team.note("[error] pipe broken: %s" % e)
                return
            if gen == self.gen and lines.empty():
                self.unsent = False

    def _reader(self, lines, gen):
        t = self.team
        for line in _capped(lines):
            if gen != self.gen:
                return
            try:
                msg = json.loads(line)
            except Exception:
                continue
            try:
                self._message(msg)
            except Exception as e:                       # whatever a script prints, its reader keeps reading
                t.note("[error] bad message from the bot: %s: %s" % (type(e).__name__, str(e)[:200]))
        if gen == self.gen:
            self.alive_flag = False
            self.backoff = min(30.0, self.backoff * 2 or 1.0)
            self.restart_at = time.time() + self.backoff
            t.note("[error] %sbot process exited (restarting in %.0f s)" % ({"tech": "technician ", "driver": "driver "}.get(self.role, ""), self.backoff))

    def _message(self, msg):
        t = self.team
        if not isinstance(msg, dict):
            return
        if self.loaded_at is None:
            self.loaded_at = time.time()
        ty = msg.get("type")
        if ty == "fatal":
            err = str(msg.get("error", "fatal error"))[-2000:]
            if self.role == "tech":
                t.tech_fatal = err
            else:
                t.fatal = err
            t.note("[fatal] " + err)
            return
        if ty == "ready":
            if isinstance(msg.get("log"), str) and msg["log"]:
                t.note(msg["log"][-500:])
            return
        if ty == "setup":
            cars = msg.get("cars")
            for cid, lv in (cars.items() if isinstance(cars, dict) else ()):
                if str(cid).isdigit() and int(cid) in t.cars and isinstance(lv, dict):
                    t.setups[int(cid)] = lv
            return
        if ty == "mem":
            if self.mem is not None and self.role != "driver":
                names = getattr(t, "names", {})
                for cid, m in (msg.get("mem") or {}).items():
                    nm = names.get(int(cid)) if str(cid).isdigit() else None
                    if nm and isinstance(m, dict):
                        self.mem.setdefault("mem", {})[nm] = m
                if isinstance(msg.get("team"), dict):
                    self.mem["team"] = msg["team"]
                t.mem_dirty = True
            errs = msg.get("errors")
            for k, err in (errs.items() if isinstance(errs, dict) else ()):
                t.note("[memory] " + str(err))
            return
        self.busy_since = None
        self.backoff = 0.0
        _consume(self, msg.get("r") or {})

    def _stderr(self, lines, gen):
        for line in _capped(lines):
            if gen != self.gen:
                return
            self.team.note("[stderr] " + line.rstrip())

    def push(self, line):
        if not self.alive_flag or self.proc is None:
            return
        now = time.time()
        if self.busy_since is not None or (self.unsent and self.loaded_at is not None):
            limit = LOAD_S if self.loaded_at is None else 3.0
            if now - max(self.sent_at, self.loaded_at or 0.0) > limit:
                self.team.note("[error] %s took > %.0f s, restarting the bot" % (
                    "loading the script" if self.loaded_at is None else "call()" if self.role == "tech" else "drive()", limit))
                self.alive_flag = False
                self.restart_at = now
                self.stop()
            return                               # still thinking about the last tick (or not reading it): skip this one
        self.busy_since = self.sent_at = now
        self.unsent = True
        self.out.put(line)

    def stop(self):
        self.gen += 1
        self.alive_flag = False
        self.out.put(None)                       # its writer ends
        p, self.proc = self.proc, None
        if p:
            try:
                p.kill()
                p.wait(timeout=2)
            except Exception:
                pass

    def alive(self):
        return self.alive_flag


class Drivers:
    """every team's bot(s), for one RallySim"""
    def __init__(self, popen=None, mem_dir=None):
        self.popen = popen
        self.mem_dir = mem_dir
        self.teams = {}          # owner -> Team
        self.hosts = {}          # owner -> InProc | Proc: the driver (or the legacy single script)
        self.tech_hosts = {}     # owner -> InProc | Proc: the technician
        self.mem = {}
        self.by_car = {}
        self.odo = {}            # car id -> odometer (m, by wheel speed: a trip meter)
        self.ctx = None
        self.view = None
        self.view_key = None
        self.lock = threading.RLock()

    # -- the team list (the server calls these)
    def set_team(self, sim, owner, path, house=False, tech=None, build=None):
        with self.lock:
            t = self.teams.get(owner)
            if t is None:
                t = self.teams[owner] = Team(owner, path, house, tech)
            t.path, t.tech_path, t.build_path = path, tech, build
            t.cars = list(sim.teams.get(owner, {}).get("cars", []))
            t.names = {cid: sim.entries[cid].name for cid in t.cars if cid in sim.entries}
            for cid in t.cars:
                self.by_car[cid] = t

    def restart(self, sim, owner):
        """a new script: start it now (mid-stage too: the car coasts for a moment)"""
        with self.lock:
            t = self.teams.get(owner)
            if not t or sim.stage is None:
                return
            self._start(sim, t, self.ctx if sim.phase in ("service", "tyre_zone") else None)

    def drop(self, owner):
        with self.lock:
            t = self.teams.pop(owner, None)
            for hs in (self.hosts, self.tech_hosts):
                h = hs.pop(owner, None)
                if h:
                    h.stop()
            if t:
                for cid in t.cars:
                    self.by_car.pop(cid, None)
                self._save_mem(owner)

    def _mem(self, owner):
        if owner not in self.mem:
            m = {"mem": {}, "team": {}}
            if self.mem_dir:
                try:
                    with open(os.path.join(self.mem_dir, owner + ".json"), encoding="utf-8") as f:
                        m = json.load(f)
                except Exception:
                    pass
            self.mem[owner] = m
        return self.mem[owner]

    def _save_mem(self, owner):
        t = self.teams.get(owner)
        if not self.mem_dir or owner not in self.mem:
            return
        try:
            os.makedirs(self.mem_dir, exist_ok=True)
            p = os.path.join(self.mem_dir, owner + ".json")
            with open(p + ".tmp", "w", encoding="utf-8") as f:
                json.dump(self.mem[owner], f)
            os.replace(p + ".tmp", p)
        except OSError:
            pass

    def _host(self, store, t, role):
        h = store.get(t.owner)
        if h is None or h.role != role:
            if h is not None:
                h.stop()
            h = store[t.owner] = InProc(t, role) if (t.house or self.popen is None) else Proc(t, self.popen, role)
        return h

    def _start(self, sim, t, ctx):
        two = bool(t.tech_path)
        h = self._host(self.hosts, t, "driver" if two else "legacy")
        if not two and t.owner in self.tech_hosts:
            self.tech_hosts.pop(t.owner).stop()
        t.setups = {}
        t.latest, t.errors = {}, {}
        t.tech_latest, t.tech_errors = {}, {}
        t.fatal = t.tech_fatal = None
        t.said = {}
        mem = self._mem(t.owner)
        for hh, path in ((h, t.path),) + (((self._host(self.tech_hosts, t, "tech"), t.tech_path),) if two else ()):
            if isinstance(hh, Proc):
                code = None
                if getattr(self, "send_code", False):
                    try:
                        with open(path, encoding="utf-8") as f:
                            code = f.read()
                    except OSError as e:
                        code = "raise RuntimeError(%r)" % ("could not read script: %s" % e)
                hh.start(sim, ctx, mem, code)
            else:
                hh.start(sim, ctx, mem)

    # -- the sim calls these
    def prepare(self, sim, ctx):
        with self.lock:
            self.ctx = ctx
            self.odo = {}
            for owner, t in list(self.teams.items()):
                t.cars = list(sim.teams.get(owner, {}).get("cars", []))
                t.names = {cid: sim.entries[cid].name for cid in t.cars if cid in sim.entries}
                for cid in t.cars:
                    self.by_car[cid] = t
                    t.radios[cid] = Radio()
                self._start(sim, t, ctx)
                if getattr(t, "mem_dirty", False):
                    t.mem_dirty = False
                    self._save_mem(owner)

    def _view(self, sim):
        from rally.botview import RallyView
        st = sim.stage
        if st is not None and self.view_key is not st:
            self.view, self.view_key = RallyView(st.public(), tyre_table()), st
        return self.view

    def radio(self, t, cid):
        r = t.radios.get(cid)
        if r is None:
            r = t.radios[cid] = Radio()
        return r

    def _hear(self, t, cid, now):
        """take the technician's newest result for a car and put its calls on the radio"""
        r = t.tech_latest.get(cid)
        rad = self.radio(t, cid)
        if not isinstance(r, dict) or not r or r is getattr(rad, "seen", None):
            return
        rad.seen = r
        n, warns = rad.send(r.get("calls"), now, self.odo.get(cid, 0.0))
        for w in warns:
            t.note("[tech] [warning] " + w)
        cur = t.setups.get(cid)                           # tyre and setup are the technician's too (for the next stage):
        cur = dict(cur) if isinstance(cur, dict) else {}  # only the keys a setup has are kept, whatever it sends
        v = r.get("tyre")
        if isinstance(v, str):
            cur["tyre"] = v[:24]
        v = r.get("setup")
        b = r.get("build", v.get("build") if isinstance(v, dict) else None)   # the car build, for the next service
        if isinstance(b, dict):
            cur["build"] = dict(list(b.items())[:12])
        if isinstance(v, dict):
            for k in SETUP_KEYS:
                x = v.get(k)
                if isinstance(x, (int, float)) and not isinstance(x, bool) and x == x:
                    cur[k] = x
            if isinstance(v.get("tyre"), str):
                cur["tyre"] = v["tyre"][:24]
        if cur:
            t.setups[cid] = cur

    def push(self, sim, world):
        now = world["t"]
        dt = world.get("dt", 0.05)
        for c in world["cars"]:
            if c.get("status") == "running" or c["id"] in self.odo:
                self.odo[c["id"]] = self.odo.get(c["id"], 0.0) + abs(c.get("v_long", 0.0)) * dt
        with self.lock:
            hosts = list(self.hosts.items())
        for owner, h in hosts:
            t = self.teams.get(owner)
            if not t or not any(c["id"] in t.cars for c in world["cars"]):
                continue
            try:
                self._push_team(sim, t, h, world, now)
            except Exception as e:                           # one team's bad output must never stop the tick for the rest
                key = "%s: %s" % (type(e).__name__, e)
                if getattr(t, "push_err", None) != key:
                    t.push_err = key
                    t.note("[error] this tick was skipped for your cars: " + key[:300])

    def _push_team(self, sim, t, h, world, now):
        wd = self._with_debris(sim, t, world)                # + the debris near this team's cars (never the whole list)
        ht = self.tech_hosts.get(t.owner) if t.tech_path else None
        if ht is not None:
            return self._push_pair(sim, t, h, ht, wd, now)
        if isinstance(h, InProc):
            h.push(wd)
        else:
            if not h.alive() and h.restart_at is not None and time.time() >= h.restart_at:
                h.restart_at = None
                self._start(sim, t, None)
            h.push(json.dumps(wd, separators=(",", ":")) + "\n")

    @staticmethod
    def _with_debris(sim, t, world):
        """world + "debris": {car id: [[id, kind, x, y, z, r], ...]}, the pieces within 350 m of each of the team's running
        cars (nearest 200), from the sim's spatial index: bots never get, or scan, the whole list"""
        fld = getattr(sim, "debris", None)
        if not fld:
            return world
        near = {}
        for c in world["cars"]:
            if c["id"] in t.cars and c.get("status") in ("running", "staged") and c.get("x") is not None:
                near[str(c["id"])] = fld.near(c["id"], c["x"], c["y"], world["tick"])
        return dict(world, debris=near) if near else world

    def _push_pair(self, sim, t, h, ht, world, now):
        mine = [c["id"] for c in world["cars"] if c["id"] in t.cars]
        for hh in (h, ht):
            if isinstance(hh, Proc) and not hh.alive() and hh.restart_at is not None and time.time() >= hh.restart_at:
                hh.restart_at = None
                self._start(sim, t, None)
                break
        # 1. the technician's last words go on the radio, the radio delivers what is due
        for cid in mine:
            self._hear(t, cid, now)
            rad = self.radio(t, cid)
            if cid in t.said:
                rad.say(t.said.pop(cid), now)
            rad.refill(now)
            rad.deliver(now)
        # 2. the technician plans (it sees the map and the radio, nothing to drive with)
        w2 = dict(world)
        w2["radio"] = {str(cid): self.radio(t, cid).info(now) for cid in mine}
        w2["odo"] = {str(cid): self.odo.get(cid, 0.0) for cid in mine}
        if isinstance(ht, InProc):
            ht.push(w2)
            for cid in mine:                                      # synchronous: stamp the calls with this instant
                self._hear(t, cid, now)
        else:
            ht.push(json.dumps(w2, separators=(",", ":")) + "\n")
        # 3. the driver gets what it can see and hear
        from rally.botview import build_driver_state
        view = self._view(sim)
        states = {}
        for cid in mine:
            st = build_driver_state(view, world, cid, self.odo.get(cid, 0.0), self.radio(t, cid).recent(now),
                                    mat_lidar=isinstance(h, Proc))
            if st is not None:
                states[cid] = st
        if isinstance(h, InProc):
            h.push(states)
        else:
            h.push(json.dumps({"type": "tick", "tick": world["tick"], "states": {str(k): v for k, v in states.items()}},
                              separators=(",", ":")) + "\n")

    def get(self, cid):
        t = self.by_car.get(cid)
        if not t:
            return None
        with t.lock:
            return t.latest.get(cid)

    def error(self, cid):
        t = self.by_car.get(cid)
        if not t:
            return "no bot"
        return t.errors.get(cid) or t.fatal or (None if t.latest.get(cid) is not None else "waiting for the bot")

    def setup(self, cid):
        t = self.by_car.get(cid)
        lv = t.setups.get(cid) if t else None
        if isinstance(lv, dict) and "error" in lv:
            t.note("[setup] " + str(lv["error"])[-400:])
            return None
        return lv

    def note(self, cid, line):
        t = self.by_car.get(cid)
        if t:
            t.note(line)

    def calls_for(self, cid, now, k=4):
        """the last few calls the driver heard, for the viewer: [{id, t, type, text, d (m still to go)}]"""
        t = self.by_car.get(cid)
        rad = t.radios.get(cid) if t else None
        if not rad:
            return []
        odo = self.odo.get(cid, 0.0)
        out = {}                                   # a call repeated as the car closes on it is shown once, as last heard
        for c in list(rad.heard)[-16:]:
            d = round(c["odo"] + c["dist"] - odo)
            if d < -40:                            # well behind the car by now
                continue
            txt = label(c)
            out.pop((c["type"], txt), None)
            out[(c["type"], txt)] = {"id": c["id"], "t": c["rx"], "type": c["type"], "text": txt, "d": d}
        return list(out.values())[-k:]

    def status(self, owner):
        t = self.teams.get(owner)
        if not t:
            return None
        h = self.hosts.get(owner)
        ht = self.tech_hosts.get(owner)
        out = {"running": bool(h and h.alive() and (ht is None or ht.alive())), "fatal": t.fatal,
               "errors": {str(k): v[-800:] for k, v in t.errors.items()},
               "log": list(t.logs)[-60:], "ms": {str(k): round(v, 2) for k, v in t.ms.items()}, "cars": t.cars}
        if t.tech_path:
            out["technician"] = {"running": bool(ht and ht.alive()), "fatal": t.tech_fatal,
                                 "errors": {str(k): v[-800:] for k, v in t.tech_errors.items()},
                                 "ms": {str(k): round(v, 2) for k, v in t.tech_ms.items()}}
            out["radio"] = {str(cid): {k: v for k, v in r.info(0.0).items() if k in ("dropped_total", "rejected_total", "sent_total")}
                            for cid, r in list(t.radios.items())}
        return out
