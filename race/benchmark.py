"""The built-in bot benchmark, the race server's side: when to run, what to run next, and what is known so far.

Every PITWALL_BENCHMARK_HOURS (1) it starts one child process (race/benchmark_run.py) at the lowest CPU priority for up to
PITWALL_BENCHMARK_MINUTES (10). The child runs sessions of the real game faster than real time on the benchmark's own
circuits, and this side collects what it writes. PITWALL_BENCHMARK=0 turns it all off.

  versions   A version is a deployed script (by content), numbered per team. A changed script starts with no results and goes
             to the front of the next round; the old version keeps its score. The 24-hour race doesn't hold
             this up: a new script goes live in the normal races right away, so it is no secret.
  circuits   Event 0, 1, 2...: a track, weather and start that are the same for every version, whenever it runs. The seeds
             come from the server's secret and share nothing with the live races' ones.
  the order  Versions that were never tried first, then those with the fewest sessions, then the widest intervals. A session
             that was cut short counts as a try, so nothing keeps coming first. Half the time goes to solo sessions (events in
             order, so all versions meet on the same ones), half to races (grid slots evened out). A bot that thinks for long
             makes its sessions dear. It pays with fewer of them and with smaller races, never with its score.
  the game   When the code or numbers that move a car change, everything is measured again (game_id, race/benchmark_score.py).
  yielding   A round starts only in the middle of a race or in a long break, on a machine that isn't overloaded. It is stopped
             when the live simulation falls behind real time. The 24-hour race's servers and bots are in the load average all
             day, so that limit is high: the low priority is what protects the live race, and its speed is what tells.

DATA_DIR/benchmark/results.json is everything there is to know; scripts/ has each team's current version, tracks/ the
circuits, and run/ belongs to the round that is on.
"""
import ast
import hashlib
import json
import os
import random
import shutil
import signal
import subprocess
import sys
import threading
import time
import traceback

from race import benchmark_score as SCORE
from race import schedule as SCHED

SOLO_MAX, RACE_MAX = 16, 60          # sessions after which a version is measured well enough
FIELD = 10                           # cars in a benchmark race
KEEP_VERSIONS = 4                    # per team: the current one and the ones before
KEEP_RACES = 600
KEEP_CUT = 200                       # sessions that ended without a result: what was tried
GIVE_UP = SCORE.GIVE_UP              # a version that was out in all its sessions so far, at least this many in this game,
RETRY_S = 24 * 3600.0                # ...gets one more try a day: it may not have been its fault
FIRST_ROUND_S = 300.0                # after the very first start
QUIET_S = 120.0                      # this long after lights out the live race has settled
SLOW_LIVE = 0.9                      # the live simulation's speed, of real time, below which the benchmark stops
WEATHER = (("dry", [], 0.0), ("dry", [], 0.0), ("wet", [(-600.0, 7200.0, 0.35)], 0.45), ("dry", [], 0.0),
           ("dry", [], 0.0), ("rain on the way", [(120.0, 3000.0, 0.8)], 0.0), ("dry", [], 0.0), ("storm", [(-600.0, 7200.0, 0.9)], 0.85))
BASE = {"solo": 20.0, "race": 4.0}   # real seconds the simulation takes for a solo session, and for each car of a race, until measured
MS = 3.0                             # a bot's own time per answer, until measured
TICKS = {"solo": 8800, "race": 4600} # answers in a session, until measured on that circuit,
WET = 1.4                            # ...and so many times more when it rains
# All the child gets to see of our environment: what Python needs, and the switches that make it the same game. Folders, keys
# and modes stay here, also those that somebody adds one day.
ENV = ("PATH", "HOME", "LANG", "LC_ALL", "TMPDIR", "TZ", "VIRTUAL_ENV", "PYTHONPATH", "PYTHONHOME", "LD_LIBRARY_PATH", "SYSTEMROOT",
       "PITWALL_ADAPTIVE", "PITWALL_DAMAGE", "PITWALL_VDYN", "PITWALL_BARRIERS", "PITWALL_SAFETY_CAR", "PITWALL_NO_SANDBOX")


def event(i):
    seed = SCHED.seed_for("benchmark-%d" % i)
    name, cells, wet = WEATHER[i % len(WEATHER)]
    return {"i": i, "seed": seed, "type": SCHED.TYPES[i % len(SCHED.TYPES)], "race_id": "2025-%02d-%02d-0800" % (1 + i // 28, 1 + i % 28),
            "weather": {"cells": cells, "wet": wet, "sky": "fair"}}


def switches(sim):
    """What main() turned on in the simulation (its other booleans are state, not rules)."""
    return {k: v for k, v in vars(sim).items() if isinstance(v, bool) and k not in ("paused", "sc_on")}


# Methods of the simulation that have nothing to do with how a car moves. A list of what to leave out, so that a new method
# counts until somebody says otherwise.
NOT_DRIVING = {"snapshot", "_snapshot", "run", "stop_workers", "free_slot", "add_team", "reload_team"}


def code_of(tree):
    """A piece of code without its comments, layout and docstrings."""
    for node in ast.walk(tree):
        body = getattr(node, "body", None)
        if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef)) and body and isinstance(body[0], ast.Expr) \
                and isinstance(body[0].value, ast.Constant) and isinstance(body[0].value.value, str):
            node.body = body[1:]
    return ast.dump(tree).encode()


def code_id(root):
    """The code that decides how a car moves: the car, the simulation, and what stands between a bot's answer and the pedals."""
    def read(name):
        with open(os.path.join(root, name), encoding="utf-8") as f:
            return ast.parse(f.read())
    h, parts = hashlib.sha256(), {"Car", "Sim", "resolve_pair", "wall_collide", "barrier_collide", "tyre_grip"}
    for node in read("server.py").body:
        if getattr(node, "name", None) in parts:
            if node.name == "Sim":
                node.body = [x for x in node.body if getattr(x, "name", None) not in NOT_DRIVING]
            h.update(code_of(node))
    names = ["race/aero.py", "race/barriers.py", "race/damage.py", "race/dynamics.py", "race/hills.py", "race/setup.py", "race/timing.py",
             "race/vehicle.py", "race/weather.py", "race/benchmark_run.py", "track.py", "trackgen/generator.py", "botview.py", "runner_core.py"]
    for name in names + sorted("botapi/" + n for n in os.listdir(os.path.join(root, "botapi")) if n.endswith(".py")):
        h.update(name.encode() + code_of(read(name)))
    return h.hexdigest()


def game_id(S, code=None):
    """Which game this is: the switches and numbers in force right now, plus the code. Times from two different games are never
    compared directly, and sessions of a child that ran another game than this server's are turned away."""
    rules = {"switches": switches(S.SIM), "sc": S.SAFETY_CAR, "P": S.P, "V2": S.V2, "tyres": S.ALL_TYRES,
             "hz": (S.PHYS_HZ, S.CTRL_HZ, S.CONTROL_TIMEOUT)}
    return hashlib.sha256((json.dumps(rules, sort_keys=True) + (code or code_id(S.ROOT))).encode()).hexdigest()[:12]


class Prices:
    """What sessions take in real seconds: the simulation's part, and the bots' own time (measured: data["base"], ["ms"], ["ticks"])."""
    def __init__(self, data, budget_s, cpus=2):
        self.base = dict(BASE, **data.get("base") or {})
        self.ms, self.known, self.budget_s, self.cpus = data.get("ms") or {}, data.get("ticks") or {}, budget_s, cpus

    def ticks(self, kind, i):
        return self.known.get("%s-%d" % (kind, i)) or round(TICKS[kind] * (WET if WEATHER[i % len(WEATHER)][1] else 1.0))

    def bots(self, keys, ticks):
        """The bots of a race think at the same time, as many as we have processors for."""
        ms = [self.ms.get(k, MS) for k in keys]
        return ticks * max(max(ms), sum(ms) / self.cpus) / 1000.0

    def solo(self, k, i):
        return self.base["solo"] + self.bots([k], self.ticks("solo", i))

    def race(self, keys, i):
        return self.base["race"] * len(keys) + self.bots(keys, self.ticks("race", i))

    def learn(self, kind, i, keys, wall):
        """How long a session took says how fast the simulation is here. Within limits: a bad hour must not stop everything."""
        rest = (wall - self.bots(keys, self.ticks(kind, i))) / (len(keys) if kind == "race" else 1)
        most = self.budget_s * (0.25 if kind == "solo" else 0.05)
        return round(0.7 * self.base[kind] + 0.3 * min(most, max(1.0, rest)), 2)

    def too_dear(self, k):
        """Not even alone in a round."""
        return k in self.ms and min(self.solo(k, i) for i in range(SOLO_MAX)) > 0.95 * self.budget_s


def plan(sessions, teams, game, prices, seed, field=FIELD, table=None, now=0.0):
    """What to run, in order: rather more than fits, the child skips what doesn't. teams: {owner: key of its version}."""
    keys, budget_s = {k: o for o, k in teams.items()}, prices.budget_s
    done, solos, races, slots, outs = ({k: v() for k in keys} for v in (set, int, int, list, list))      # tries, in this game
    had = {"solo": dict.fromkeys(keys, 0.0), "race": dict.fromkeys(keys, 0.0)}       # the same, a dear session counting for several
    tried, n_races, last = set(), 0, dict.fromkeys(keys, now)
    for r in sessions:
        mine = [k for k in SCORE.keys_of(r) if k in keys]
        tried.update(mine)
        if r["game"] != game:
            continue
        solo = "solo" in (r["kind"], r.get("was"))
        n_races += not solo
        for k in mine:
            (solos if solo else races)[k] += 1
            had["solo" if solo else "race"][k] += max(1.0, (r.get("s") or {}).get(k, 0.0) / (60.0 if solo else 20.0))
            last[k] = r.get("at", now)
        if r["kind"] == "solo" and mine:
            done[r["key"]].add(r["event"])
            outs[r["key"]].append(bool(r["out"]))
        elif r["kind"] == "race":
            for c in r["cars"]:
                if c["key"] in keys:
                    slots[c["key"]].append(c["slot"] / max(1, r["m"] - 1))
                    outs[c["key"]].append(bool(c["out"]))
    first = {k: 2 * (k not in tried) for k in keys}      # solo sessions it gets before anyone else
    fresh = {k for k in keys if k not in tried}
    hopeless = {k for k in keys if len(outs[k]) >= GIVE_UP and all(outs[k]) or prices.too_dear(k)}
    retry = {k for k in hopeless if now - last[k] >= RETRY_S}
    fit = [k for k in keys if k not in hopeless]
    rng = random.Random(seed)
    tie = {k: rng.random() for k in sorted(keys)}

    def width(k, name):
        return -((((table or {}).get(k) or {}).get("scores") or {}).get(name) or (0, 100.0))[1]
    tasks, spent, dear = [], {"solo": 0.0, "race": 0.0}, False
    while sum(spent.values()) < 1.5 * budget_s:
        solo = [k for k in fit + sorted(retry) if len(done[k]) < SOLO_MAX and solos[k] < 2 * SOLO_MAX]
        racing = fit if len(fit) > 1 and any(races[k] < RACE_MAX for k in fit) else []
        if solo and (not racing or spent["solo"] <= spent["race"]):
            k = min(solo, key=lambda k: (not first[k], had["solo"][k], width(k, "pace"), tie[k]))
            left = [i for i in range(SOLO_MAX) if i not in done[k]]
            i = next((i for i in left if prices.solo(k, i) < 0.95 * budget_s), left[0])       # (a slow circuit may be too much)
            est = prices.solo(k, i)
            task = {"kind": "solo", "event": event(i), "owners": [keys[k]], "est": round(est, 1), "ticks": prices.ticks("solo", i)}
            done[k].add(i)
            solos[k] += 1
            had["solo"][k] += max(1.0, est / 60.0)
            first[k] = max(0, first[k] - 1)
            retry.discard(k)
            if est <= budget_s / 3.0:
                tasks.append(task)
            elif not dear:                                    # one big session a round, and it needs the whole round ahead of it
                dear = True
                tasks.insert(0, task)
            else:
                continue
            spent["solo"] += est
        elif racing:
            i, grid = n_races % SOLO_MAX, []
            for k in sorted(racing, key=lambda k: (k not in fresh, had["race"][k], width(k, "craft"), tie[k])):
                if len(grid) < 2 or len(grid) < field and prices.race(grid + [k], i) <= 0.5 * budget_s:
                    grid.append(k)
            fresh -= set(grid)
            est = prices.race(grid, i)
            grid.sort(key=lambda k: (-(sum(slots[k]) / len(slots[k]) if slots[k] else 0.5), tie[k]))     # who started at the back gets pole
            for n, k in enumerate(grid):
                races[k] += 1
                had["race"][k] += max(1.0, (prices.base["race"] + prices.bots([k], prices.ticks("race", i))) / 20.0)
                slots[k].append(n / (len(grid) - 1))
            tasks.append({"kind": "race", "event": event(i), "owners": [keys[k] for k in grid], "est": round(est, 1), "ticks": prices.ticks("race", i)})
            n_races += 1
            spent["race"] += est
            tie = {k: rng.random() for k in sorted(keys)}
        else:
            break
    return tasks


def bot_pids(folder):
    """The bot processes that run a script from `folder`."""
    if sys.platform == "linux":
        procs = []
        for pid in filter(str.isdigit, os.listdir("/proc")):
            try:
                with open("/proc/%s/cmdline" % pid, "rb") as f:
                    procs.append((pid, f.read().replace(b"\0", b" ").decode("utf-8", "replace")))
            except OSError:
                pass
    else:
        out = subprocess.run(["ps", "-axwwo", "pid=,command="], capture_output=True, text=True).stdout
        procs = [line.split(None, 1) for line in out.splitlines() if " " in line.strip()]
    return [int(pid) for pid, cmd in procs if folder + os.sep in cmd and "runner.py" in cmd and int(pid) != os.getpid()]


def sweep(folder):
    """Kill whatever bot process still runs a script from `folder` (one that ignores its closed pipe)."""
    pids = bot_pids(folder)
    for pid in pids:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    return len(pids)


class Benchmark:
    def __init__(self, S, clock=time.time, popen=subprocess.Popen, load=lambda: os.getloadavg()[0] / (os.cpu_count() or 1)):
        self.S, self.clock, self.popen, self.load = S, clock, popen, load
        env = os.environ.get
        self.on = env("PITWALL_BENCHMARK", "1") != "0"
        self.every_s = max(10.0, 3600.0 * float(env("PITWALL_BENCHMARK_HOURS", "1")))
        self.budget_s = min(self.every_s, 60.0 * float(env("PITWALL_BENCHMARK_MINUTES", "10")))
        self.cpus = int(env("PITWALL_BENCHMARK_CPUS", "2"))              # bots that think at the same time
        self.max_load = float(env("PITWALL_BENCHMARK_MAX_LOAD", "1.5"))  # load average per processor above which it waits
        self.dir = os.path.join(S.DATA_DIR, "benchmark")
        self.file, self.run = os.path.join(self.dir, "results.json"), os.path.join(self.dir, "run")
        self.proc = self.job = None
        self.started = self.slow = 0
        self.read = 0                    # bytes of out.jsonl taken in
        self.now = None                  # the session that is on: its first line
        self.game = None                 # which game this server runs (game_id)
        self.why = None                  # why a round that is due hasn't started
        self.lock = threading.Lock()     # the published view
        self.turn = threading.RLock()    # one thing at a time: the loop, and the shutdown
        self.view = {"versions": [], "h2h": {}}
        self.table = {}                  # scores by version (race/benchmark_score.py)
        self.seen = {}                   # team -> when the script we last looked at was written
        self.data = {"v": 1, "round": 0, "teams": {}, "sessions": [], "base": {}, "ms": {}, "ticks": {}, "next_at": None, "last": None}
        self.data.update(S.load_json(self.file, None) or {})

    # ---------------- versions ----------------
    def script(self, owner):
        return os.path.join(self.dir, "scripts", owner + ".py")

    def watch(self):
        """Notice newly deployed scripts. A new version waits for the next round (an upload never starts one); if the team
        deploys again before that, the newer script takes the waiting one's place. -> did anything change?"""
        S, changed = self.S, False
        for owner in list(S.ACCOUNTS):
            path = S.bot_path(owner)
            try:
                mtime = os.path.getmtime(path)
            except OSError:
                continue
            if mtime == self.seen.get(owner) or time.time() - mtime < 2.0:         # (it may still be being written)
                continue
            with open(path, "rb") as f:
                code = f.read()
            self.seen[owner] = mtime
            h, known = hashlib.sha256(code).hexdigest()[:16], self.data["teams"].setdefault(owner, [])
            if known and known[-1]["hash"] == h and self.hash_of(self.script(owner)) == h:
                continue
            if known and known[-1]["hash"] != h and self.untested("%s:%d" % (owner, known[-1]["n"])):
                gone = "%s:%d" % (owner, known.pop()["n"])                          # the next one gets its number, not its past
                self.data["sessions"] = [r for r in self.data["sessions"] if gone not in SCORE.keys_of(r)]
                self.data["ms"].pop(gone, None)
            old = next((v for v in known if v["hash"] == h), None)                 # back to an earlier script: that version again
            if old:
                known.remove(old)
            known.append(old or {"n": max((v["n"] for v in known), default=0) + 1, "hash": h, "at": round(self.clock())})
            del known[:-KEEP_VERSIONS]
            os.makedirs(os.path.dirname(self.script(owner)), exist_ok=True)
            with open(self.script(owner) + ".tmp", "wb") as f:
                f.write(code)
            os.replace(self.script(owner) + ".tmp", self.script(owner))
            changed = True
        return changed

    def untested(self, key):
        """No results yet, and not in the round that is on either."""
        return key not in self.table and not (self.job and key in self.job["teams"].values())

    def versions(self):
        """{owner: key of the version to benchmark}: each team's latest script."""
        out = {}
        for owner, known in self.data["teams"].items():
            if owner in self.S.ACCOUNTS and not self.S.benched(owner) and known and self.hash_of(self.script(owner)) == known[-1]["hash"]:
                out[owner] = "%s:%d" % (owner, known[-1]["n"])
        return out

    @staticmethod
    def hash_of(path):
        try:
            with open(path, "rb") as f:
                return hashlib.sha256(f.read()).hexdigest()[:16]
        except OSError:
            return None

    def prune(self):
        """Deleted accounts go, and so do the sessions of versions that are no longer kept."""
        teams = self.data["teams"]
        for owner in [o for o in teams if o not in self.S.ACCOUNTS]:
            del teams[owner]
            try:
                os.remove(self.script(owner))
            except OSError:
                pass
        tested = {k for r in self.data["sessions"] for k in SCORE.keys_of(r)}
        for owner, vs in teams.items():      # an old version no session ever ran for
            vs[:] = [v for v in vs if v is vs[-1] or "%s:%d" % (owner, v["n"]) in tested]
        keep = {"%s:%d" % (o, v["n"]) for o, vs in teams.items() for v in vs}
        games = {self.game} | {r["era"] for k, r in self.table.items() if k in keep}       # older games nobody's scores need go
        out, n = [], {"race": 0, "cut": 0}
        for r in reversed(self.data["sessions"]):
            keys = [k for k in SCORE.keys_of(r) if k in keep]
            if not keys or r["game"] not in games:
                continue
            if r["kind"] == "race":
                r = dict(r, cars=[c for c in r["cars"] if c["key"] in keep])
            elif r["kind"] == "cut":
                r = dict(r, keys=keys)
            if "s" in r:
                r = dict(r, s={k: v for k, v in r["s"].items() if k in keep})
            if r["kind"] in n:
                n[r["kind"]] += 1
                if n[r["kind"]] > {"race": KEEP_RACES, "cut": KEEP_CUT}[r["kind"]]:
                    continue
            out.append(r)
        self.data["sessions"] = out[::-1]
        self.data["ms"] = {k: v for k, v in self.data["ms"].items() if k in keep}

    def save(self):
        os.makedirs(self.dir, exist_ok=True)
        self.S.save_json(self.file, self.data)

    # ---------------- a round ----------------
    def busy(self):
        """Why a round can't start now, or None."""
        S, d = self.S, self.S.SIM.director
        now = S.SIM.clock()
        if d is not None:
            if d.idle():
                nxt = d.next_event_at() if d.phase != "results" else now
                if nxt - now < self.budget_s + 120.0:
                    return "waiting for the next race to settle"
            elif d.phase != "race" or d.race_t0 is None or S.SIM.t - d.race_t0 < QUIET_S:
                return "waiting for the race to settle"
        if self.live_is_slow() or self.load() > self.max_load:
            return "waiting for a quieter machine"
        return None

    def live_is_slow(self):
        sim, d = self.S.SIM, self.S.SIM.director
        return not (sim.paused or d is not None and d.idle()) and sim.rate < SLOW_LIVE * sim.speed

    def prices(self):
        return Prices(self.data, self.budget_s, self.cpus)

    def start(self):
        S, data = self.S, self.data
        self.game = self.game or game_id(S)
        self.prune()
        self.watch()
        teams = self.versions()
        data["round"] += 1
        data["next_at"] = self.clock() + self.every_s
        tasks = plan(data["sessions"], teams, self.game, self.prices(), data["round"], table=self.table, now=self.clock())
        if tasks:
            data["last"] = {"at": round(self.clock()), "sessions": 0, "wall": 0}
        self.publish()
        self.save()
        if not tasks:
            return
        shutil.rmtree(self.run, ignore_errors=True)
        os.makedirs(os.path.join(self.run, "bots"))
        for owner in {o for t in tasks for o in t["owners"]}:
            shutil.copyfile(self.script(owner), os.path.join(self.run, "bots", owner + ".py"))
        self.job = {"round": data["round"], "game": self.game, "budget_s": self.budget_s, "cpus": self.cpus,
                    "tasks": tasks, "teams": teams}
        S.save_json(os.path.join(self.run, "job.json"), self.job)
        self.read, self.now, self.slow, self.started = 0, None, 0, self.clock()
        env = {k: os.environ[k] for k in ENV if k in os.environ}
        env.update(PITWALL_BENCHMARK_MODE="1", PITWALL_DATA=self.run, PITWALL_CARS="1", PITWALL_PRACTICE="0", PITWALL_SUPPORT="0",
                   PITWALL_ENDURANCE="0", PYTHONHASHSEED="1")
        self.proc = self.popen([sys.executable, os.path.join(S.ROOT, "server.py")], cwd=S.ROOT, env=env, stdin=subprocess.DEVNULL)

    def stop(self, why=None):
        """End the round now, and make sure nothing of it keeps running. What it finished counts."""
        with self.turn:
            self._stop(why)

    def _stop(self, why):
        p, self.proc = self.proc, None
        if p is None:
            return
        if why:
            print("benchmark: round stopped, %s" % why, flush=True)
        try:
            p.terminate()
            p.wait(3)
        except Exception:
            try:
                p.kill()
                p.wait(3)
            except Exception:
                pass
        self.finish()

    def finish(self):
        self.collect()
        if self.now is not None:         # it went down with the process
            self.keep(dict(self.now, cut="the process ended", wall=0))
        sweep(self.run)
        shutil.rmtree(self.run, ignore_errors=True)
        self.job = self.now = None
        self.score()                     # once a round: this is the live race's process, and out.jsonl is safe on disk until now
        self.save()

    def collect(self):
        """Take in the sessions the child has finished since last time."""
        try:
            with open(os.path.join(self.run, "out.jsonl"), "rb") as f:
                f.seek(self.read)
                new = f.read()
        except OSError:
            return
        new = new[:new.rfind(b"\n") + 1]
        self.read += len(new)
        data = self.data
        for line in new.splitlines():
            r = json.loads(line)
            if r["game"] != self.job["game"]:
                print("benchmark: the child runs a different game than this server: result dropped", flush=True)
                continue
            if r.get("start"):
                self.now = r
            elif r.get("done"):
                data["last"].update(cpu=r["cpu"])
            elif "n" in r:
                self.now = None
                self.keep(r)

    def keep(self, r):
        """One session, as the child wrote it down, into the results."""
        data, kind, wall, key = self.data, r["kind"], r["wall"], self.job["teams"]
        sid = "%d-%d" % (self.job["round"], r["n"])
        if any(s["id"] == sid for s in data["sessions"][-200:]):
            return
        row = {"id": sid, "at": round(self.clock()), **{k: r[k] for k in ("kind", "game", "event")}}
        keys, i, prices = [key[o] for o in r["owners"]], r["event"], self.prices()
        ms = {key[o]: v for o, v in (r.get("ms") or {}).items() if o in key}
        data["ms"].update({k: v for k, v in ms.items() if kind == "solo" or k not in data["ms"]})
        if "cut" in r:
            row.update(kind="cut", was=kind, keys=keys, why=r["cut"])
            if "est" in r:
                data["base"][kind] = prices.learn(kind, i, keys, r["est"])
            elif r["cut"] == "time":                         # longer than we thought
                data["ticks"]["%s-%d" % (kind, i)] = max(prices.ticks(kind, i), round(1.3 * r["ticks"]))
        else:
            if kind == "solo":
                row.update({k: r[k] for k in ("quali", "stint", "laps", "inc", "out")}, key=keys[0])
            else:
                row.update(m=r.get("m") or len(r["cars"]), cars=[dict({k: c[k] for k in ("slot", "pos", "laps", "won", "lost", "inc", "out", "best")},
                                                                      key=key[c["owner"]]) for c in r["cars"]])
            if not (r["out"] if kind == "solo" else any(c["out"] for c in r["cars"])):      # a complete one: that is what it takes
                data["ticks"]["%s-%d" % (kind, i)] = r["ticks"]
                data["base"][kind] = prices.learn(kind, i, keys, wall)
            data["last"].update(sessions=data["last"]["sessions"] + 1)
        own = {key[o]: (r.get("own") or {}).get(o, 0.0) for o in r["owners"]}
        rest = max(0.0, wall - sum(own.values())) / len(keys)
        row["s"] = {k: round(v + rest, 1) for k, v in own.items()}                          # what each of them cost the round
        data["last"].update(wall=round(data["last"]["wall"] + wall, 1))
        data["sessions"].append(row)

    def step(self):
        """Every few seconds, from the race server's thread."""
        now = self.clock()
        if self.watch():
            self.publish()
            self.save()
        if self.proc is not None:
            self.collect()
            self.slow = self.slow + 1 if self.live_is_slow() else 0
            if self.proc.poll() is not None:
                self.proc = None
                self.finish()
            elif now - self.started > self.budget_s + 15.0:
                self.stop("it overran its time")
            elif self.slow >= 3:
                self.stop("the live race needs the machine")
            return
        if self.data["next_at"] is None:
            self.data["next_at"] = now + min(FIRST_ROUND_S, self.every_s)
        if now < self.data["next_at"]:
            self.why = None
            return
        self.why = self.busy()
        if self.why is None:
            self.start()

    def recover(self):
        """The server was restarted during a round: keep what it had finished, and clear up after it."""
        self.job = self.S.load_json(os.path.join(self.run, "job.json"), None)
        if self.job and self.data["last"]:
            self.collect()
        if os.path.isdir(self.run):
            self.finish()
        self.job = None

    def loop(self):
        try:
            self.game = game_id(self.S)
            self.recover()
            self.score()
            self.prune()
        except Exception:
            traceback.print_exc()
        while self.on:
            try:
                with self.turn:
                    if self.on:
                        self.step()
            except Exception:
                traceback.print_exc()
            time.sleep(5)

    # ---------------- what everyone may see ----------------
    def score(self):
        self.table = SCORE.table(self.data["sessions"], self.game, set(self.versions().values()))
        self.publish()

    def publish(self):
        """Scores only: no circuits, no seeds, no script hashes. A team's latest version is listed before it has any."""
        prices = self.prices()
        rows, eras = [], list(dict.fromkeys(r["game"] for r in self.data["sessions"]))
        for owner, known in sorted(self.data["teams"].items()):
            for v in known:
                got = self.table.get("%s:%d" % (owner, v["n"]))
                if got or v is known[-1]:
                    got = got or {"scores": {}, "solo": 0, "races": 0, "new": True}
                    rows.append(dict(got, era=eras.index(got["era"]) if "era" in got else None, owner=owner, n=v["n"], since=v["at"], current=v is known[-1]))
                    if got.get("new") and prices.too_dear("%s:%d" % (owner, v["n"])):
                        rows[-1].update(new=False, problem="dear")
        lost = {r["owner"] for r in rows if r["current"] and r.get("problem")}      # its script can't be scored, and an older one isn't racing
        shown = {r["owner"]: r for r in rows if "overall" in r["scores"] and (r["current"] or r["owner"] not in lost)}      # the newest with a score
        for r, rank in zip(shown.values(), SCORE.ranks([r["scores"]["overall"] for r in shown.values()])):
            r["rank"] = rank
        races = [dict(r, cars=[dict(c, key=c["key"].rsplit(":", 1)[0]) for c in r["cars"]]) for r in self.data["sessions"] if r["kind"] == "race"]
        with self.lock:
            self.view = {"versions": rows, "h2h": SCORE.head_to_head(races)}

    def public(self):
        with self.lock:
            view = self.view
        acc = self.S.ACCOUNTS
        running = self.proc is not None
        return {"on": self.on, "running": running, "waiting": None if running else self.why, "next_at": self.data["next_at"],
                "every_s": self.every_s, "budget_s": self.budget_s, "last": self.data["last"], "now": self.clock(),
                "session": {"kind": self.now["kind"]} if running and self.now else None,
                "h2h": {k: v for k, v in view["h2h"].items() if all(o in acc for o in k.split("|"))},
                "versions": [dict(r, color=(acc.get(r["owner"]) or {}).get("color"), **({"benched": True} if self.S.benched(r["owner"]) else {}))
                             for r in view["versions"] if r["owner"] in acc]}
