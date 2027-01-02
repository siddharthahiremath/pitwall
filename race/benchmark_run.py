"""The benchmark's own process: runs one round of sessions as fast as the bots answer, then exits.

The race server starts it (race/benchmark.py) as `server.py` in benchmark mode, so everything that decides a race is the
live game's own code with the live switches: Sim, the race director, the car, weather, damage, pit rules, the sandboxed
bot processes. Two things differ:

  the clock   Lockstep. After each control tick the simulation stops until every bot has answered, so a busy machine makes
              a session slower, never different. Inside server.py `time` is the session's own clock, and an answer arrives
              as late as the processor time the bot spent on it: over 50 ms it misses the next control tick, over 250 ms the
              car brakes, over 3 s the bot is restarted, all by the live rules. A bot that says nothing at all is
              waited for REPLY_WAIT_S of real time, then counts as one that hangs.
  the time    A round is short and everybody's, but a bot may think as long as the live game lets it. What counts against it is
              its own time only: computing and sleeping, not loading, and not waiting for a busy processor (Host.own). Over
              SLOW_S per answer on average it is TOO_SLOW. A session that turns out to cost more than the round has left is
              cut early and tried again when there is time (TooDear). A bot that starts quickly and then slows down until
              the time is up has STALLED: that counts as its result.
  the cars    one per team (the live game may run more), and only the bot's own setup(), not a setup the team locked by hand.

  solo    one car alone: qualifying from the pits up to its first valid lap, then a race of SOLO_LAPS from the grid
  race    a field from given grid slots, RACE_LAPS laps

In: run/job.json. Out: run/out.jsonl, a line when a session starts and one when it ends, also if it ends without a result
("cut"): the race server must know what was tried, or the same session would come first again in every round.
"""
import collections
import json
import math
import os
import queue
import random
import resource
import shutil
import sys
import threading
import time
import traceback

from race.director import Director
from race.support import NoSchedule

SOLO_LAPS, RACE_LAPS = 4, 3
QUALI_TRIES = 2              # timed laps a car gets to set one that counts
REPLY_WAIT_S = 6.0           # real seconds for an answer (the live game restarts a bot after 3; here the machine may be busy)
LOAD_WAIT_S = 40.0           # ...and to load the script and choose a setup
RESTART_S = 1.5              # session time a restarted bot is away, about what a new process takes live
MAX_RESTARTS = 2             # then it is out of this session: a bot that keeps hanging costs only itself
ERROR_OUT_S = 15.0           # nothing but errors for this long: out as well
TOO_SLOW, STALLED = "too slow to test", "slowed down until the time was up"
SLOW_S = 0.06                # its own seconds per answer: a control tick, and a little for unpacking the world
SLOW_FROM_S = 10.0           # ...once it has used this much
CHECK_TICKS = 400            # answers after which we know what a session will cost
LINE_MAX = 300_000           # characters in one line from a bot; an answer has a few hundred, its memory 64 KB per part
QUEUE_MAX = 4                # ...and lines of one bot we hold: with all bots of a race flooding, 60 MB at the very most
LINES_MAX = 50               # lines that answer nothing, while we wait for one answer
STEP_ERRORS = 100            # the live loop survives an error in a simulation step; so many of them end the session
GRID_S = 3.0
EPOCH = 1_700_000_000.0      # the sessions' wall clock starts here: a session must not depend on when it is run


class Overrun(Exception):
    """The round's time is up: the session it is in doesn't count."""


class TooDear(Exception):
    """This session needs more time than the round has left. args: the seconds it would take."""


def pump(stream, box, closed, stamp=lambda: None):
    """Copy a bot's lines, each with the moment it came (stamp), into a queue of limited length: a bot that writes faster than it is asked has to wait, as on a full
    pipe. None: the process ended, or wrote a line nobody would write in good faith."""
    def put(line):
        now = stamp()
        while not closed.is_set():
            try:
                return box.put((line, now), timeout=0.5)
            except queue.Full:
                pass
    try:
        while not closed.is_set():
            line = stream.readline(LINE_MAX)
            if not line.endswith("\n"):
                break
            put(line)
    except (OSError, ValueError):
        pass
    put(None)


def drain(stream):
    """What a bot prints to stderr is of no use here. It is thrown away, but not at any speed the bot likes."""
    try:
        while os.read(stream.fileno(), 65536):
            time.sleep(0.01)
    except (OSError, ValueError):
        pass


if sys.platform == "linux":
    def times_of(pid):
        """(processor time of another process with all its threads, how long its main thread has waited for a processor), in s.
        The first is the clock that clock_getcpuclockid(3) would name."""
        cpu = time.clock_gettime((~pid << 3) | 2)
        try:
            with open("/proc/%d/schedstat" % pid) as f:
                return cpu, int(f.read().split()[1]) / 1e9
        except (OSError, ValueError, IndexError):
            return cpu, None
else:
    def times_of(pid):
        return None, None            # (only for development: there the bot's own word has to do)


class Clock:
    """`time` for server.py in this process: time passes with the simulation."""
    def __init__(self, S):
        self.S = S

    def __getattr__(self, name):
        return getattr(time, name)

    def monotonic(self):
        return self.S.SIM.t

    def time(self):
        return EPOCH + self.S.SIM.t


class Lockstep:
    """Hands each control tick to the bots, `cpus` of them thinking at once, and waits for all the answers."""
    def __init__(self, S, cpus, deadline=float("inf")):
        self.S, self.cpus, self.deadline = S, max(1, cpus), deadline      # deadline: on the time.monotonic clock
        self.out = []                    # (host, world line) of this tick
        self.writing = None              # (process, since): a bot that doesn't read would block us (see watchdog)
        self.wall = self.cpu = 1.0       # what the simulation itself took of each: how starved this process is on a busy machine
        self.limit, self.expect, self.stalled = self.deadline, 1, []
        ctl = self

        class Host(S.BotHost):
            def __init__(self, key):
                super().__init__(key)
                self.restarts, self.dropped, self.errors_from = -1, None, None
                self.held = None         # (session time it is due, line): an answer that is still on its way
                self.own, self.asked = 0.0, 0            # its own seconds so far, and for how many answers
                self.before = None       # both, when the session's cost was worked out (pace)
                self.since = None        # stamp() when it was asked
                self.closed = threading.Event()

            def spawn(self):
                if self.dropped:
                    self.dirty = False
                    return
                self.restarts += 1
                if self.restarts > MAX_RESTARTS:
                    return self.drop("kept crashing or hanging")
                self.held, self.up_at = None, S.SIM.t + (RESTART_S if self.restarts else 0.0)
                super().spawn()

            def drop(self, why):
                self.dropped, self.dirty = why, False
                self.kill()
                for w in self.workers.values():
                    w.car.status = "retired"
                    w.car.vx = w.car.vy = w.car.omega = 0.0

            def kill(self):
                self.closed.set()        # its pump may be waiting for room in the queue
                super().kill()

            def _listen(self, out_lines, err_lines, gen):
                self.inbox, self.closed = queue.Queue(maxsize=QUEUE_MAX), threading.Event()
                threading.Thread(target=pump, args=(self.proc.stdout, self.inbox, self.closed, self.stamp), daemon=True).start()
                threading.Thread(target=drain, args=(self.proc.stderr,), daemon=True).start()

            def guard(self, work, *args):
                """Do something with this bot. Whatever goes wrong is its problem alone."""
                try:
                    work(*args)
                except Overrun:
                    raise
                except Exception:
                    traceback.print_exc()
                    self.drop("broke the protocol")

            def send(self, line):        # called inside Sim.step: goes out right after it
                ctl.out.append((self, line))

            def write(self, line):
                self.asked += 1
                self.since = self.stamp()
                ctl.writing = (self.proc, time.monotonic())
                super().send(line)
                ctl.writing = None

            def hand_over(self, line):   # written here and now: the session waits for the answer anyway (see watchdog)
                one = queue.Queue()
                one.put(line)
                one.put(None)
                self._writer(self.proc.stdin, one, self.gen)
                self.unsent = None

            def stamp(self):
                try:
                    return (time.monotonic(), *times_of(self.proc.pid))
                except (OSError, AttributeError):
                    return time.monotonic(), None, None

            def account(self, now, msg=None):
                """An answer came at `now` (or none did). -> the seconds of thinking behind it. The bot reports them, but shares its
                interpreter with the clock it reads: where the system can tell us, we ask it. What a thread of the bot does
                after the answer isn't part of it."""
                (t0, cpu0, queue0), (t1, cpu1, queue1) = self.since, now
                took, known = max(0.0, t1 - t0), cpu0 is not None and cpu1 is not None
                try:
                    said = sum(S.num(r.get("cpu")) for r in msg["r"].values()) / 1000.0
                except (AttributeError, KeyError, TypeError, OverflowError):
                    said = 0.0           # not an answer the live reader accepts either
                busy = min(took, max(0.0, cpu1 - cpu0) if known else said)
                queued = queue1 - queue0 if queue0 is not None and queue1 is not None else 1.0 / S.CTRL_HZ      # (can't tell: the benefit of the doubt)
                self.own += busy + max(0.0, took - busy - queued)       # the rest it slept
                if self.own > SLOW_FROM_S and self.own > SLOW_S * self.asked:
                    self.drop(TOO_SLOW)
                return busy

            def take(self, *lines):
                """Give lines to the live server's own reader. None: the process ended."""
                gen = self.gen

                def feed():
                    for line in lines:
                        if line is None:
                            return       # the reader now does what it does when a bot dies
                        yield line
                    self.gen = None      # nothing more for now, but the process lives
                self._reader(feed(), gen)
                self.gen = gen

            def read(self, wait_s):
                """The next (line, stamp), None for a line at the end of the process; raises queue.Empty when nothing comes in time."""
                left = min(wait_s, ctl.limit - time.monotonic())
                if left <= 0:
                    raise queue.Empty
                return self.inbox.get(timeout=left)

            def load(self):
                """Wait until the script has loaded and chosen its setup; one that can't is out."""
                end, lines = time.monotonic() + LOAD_WAIT_S * ctl.starved(), 0
                try:
                    while self.alive and (self.api is None or self.expect_setup and self.api >= 2):
                        line, _ = self.read(end - time.monotonic())
                        lines += 1
                        if lines > LINES_MAX:
                            return self.drop("flooded its output")
                        self.take(line)
                        if line and '"type": "fatal"' in line[:40]:
                            return self.drop("did not load")
                except queue.Empty:
                    if time.monotonic() >= ctl.deadline:
                        raise Overrun
                    if time.monotonic() >= end:
                        return self.drop("took too long to load")

            def answer(self):
                """Wait for this tick's answer and work out when it is due."""
                end, lines = time.monotonic() + REPLY_WAIT_S * ctl.starved(), 0
                while True:
                    try:
                        line, now = self.read(end - time.monotonic())
                    except queue.Empty:
                        self.account(self.stamp())
                        return           # it hangs: the live rule (check_hang) restarts it
                    lines += 1
                    if lines > LINES_MAX:
                        return self.drop("flooded its output")
                    msg = parse(line)
                    if line is not None and not (isinstance(msg, dict) and msg.get("tick") == self.pending_tick):
                        self.take(line)                      # memory, setup: whatever came before the answer
                        continue
                    if line is None:
                        return self.take(None)
                    cost = self.account(now, msg)
                    if self.dropped:
                        return
                    if cost < 1.0 / S.CTRL_HZ:
                        return self.take(line)
                    self.held = (S.SIM.t + cost, line)
                    return

        S.BotHost = Host

    def load(self, hosts):
        for i in range(0, len(hosts), self.cpus):
            for h in hosts[i:i + self.cpus]:
                h.spawn()
            for h in hosts[i:i + self.cpus]:
                h.guard(h.load)

    def starved(self):
        """How many times longer than its processor time the simulation takes: 1 on a quiet machine."""
        return max(1.0, self.wall / self.cpu)

    def begin(self, expect):
        """The bots of a session have loaded; it takes about `expect` control ticks."""
        self.t0, self.ticks, self.expect, self.need, self.limit = time.monotonic(), 0, expect, None, self.deadline

    def pace(self):
        """After every control tick: is there time for this session, and who is to blame if not?"""
        self.ticks += 1
        now, hosts = time.monotonic(), [h for h in self.S.HOSTS.values() if not h.dropped]
        if self.ticks == CHECK_TICKS:
            self.need, self.t1 = self.expect * (now - self.t0) / self.ticks, now
            if self.t0 + self.need > self.deadline:
                raise TooDear(self.need)
            self.limit = min(self.deadline, self.t0 + 2 * self.need + 30.0)
            for h in hosts:
                h.before = h.own, h.asked
        elif now > self.limit:
            # One bot took most of the time since then, and more per answer than it did before: it isn't just a dear one.
            for h in hosts:
                own, asked = [a - b for a, b in zip((h.own, h.asked), h.before or (h.own, h.asked))]
                if own > 0.5 * (now - self.t1) and own / max(1, asked) > 0.002 + 1.5 * h.before[0] / max(1, h.before[1]):
                    h.drop(STALLED)
                    self.stalled.append(h.owner)
                    self.limit = min(self.deadline, now + self.need)     # the others may finish, if the round lets them
                    return
            if now > self.deadline:
                raise Overrun
            self.limit = self.deadline

    def exchange(self):
        """After a control tick: send the world, collect the answers."""
        S, t = self.S, self.S.SIM.t
        out, self.out = [x for x in self.out if x[0].alive], []
        for h, line in out[:self.cpus]:
            h.guard(h.write, line)
        for i, (h, _) in enumerate(out):
            if h.alive:
                h.guard(h.answer)
            if i + self.cpus < len(out):
                h, line = out[i + self.cpus]
                h.guard(h.write, line)
        for h in list(S.HOSTS.values()):
            if h.dropped:
                continue
            if h.alive and h.api is None and t >= h.up_at:
                h.guard(h.load)                             # it was restarted
            elif h.held and t + 1.0 / S.CTRL_HZ > h.held[0]:
                line, h.held = h.held[1], None
                h.take(line)
            if not any(w.error for w in h.workers.values()):
                h.errors_from = None
            elif h.errors_from is None:
                h.errors_from = t
            elif t - h.errors_from > ERROR_OUT_S:
                h.drop("only errors")


def parse(line):
    try:
        return json.loads(line)
    except Exception:                    # (nested too deeply, say)
        return None


class SessionDirector(Director):
    """The live race director, for one session at a time: nothing scheduled, nothing saved."""
    def __init__(self, S, data_dir):
        super().__init__(S, data_dir, schedule=NoSchedule(), grid_s=GRID_S)
        self.victory_lap = False
        self.race_runoff = 60.0
        self.rows = None

    def can_join(self, owner=None):
        return True

    def time_up(self, grace=0.0):
        """A car that crawls, or doesn't move at all, doesn't hold the round up."""
        return self.race_t0 is not None and self.S.SIM.t - self.race_t0 > 60.0 + self.laps_total * self.S.L / 33.0 + grace

    def save(self):
        pass

    def results(self):
        sim = self.S.SIM
        self.rows = self.score(self.slot, [
            {"car": c.name, "owner": c.owner, "laps": self.finish_laps.get(c.name, c.laps), "time": self.finish.get(c.name),
             "penalty": c.penalty, "progress": sim.timing.progress(c) / self.S.L} for c in sim.cars.values()],
            finish_order=self.finish)
        self.phase = "done"


class Session:
    def __init__(self, S, ctl, flags):
        self.S, self.ctl, self.flags = S, ctl, flags
        self.contacts = []
        resolve = S.resolve_pair

        def resolve_pair(a, b, *rest):
            dv = resolve(a, b, *rest)
            if dv > 3.0:                       # as Sim.step counts it. The car behind did it; side by side, both did
                ahead = (b.x - a.x) * math.cos(a.h) + (b.y - a.y) * math.sin(a.h)
                self.contacts.append((S.SIM.t, a, b, 0.5 if abs(ahead) < 2.5 else 1.0 if ahead > 0 else 0.0))
            return dv
        S.resolve_pair = resolve_pair

    def set_up(self, event, owners, laps, ticks):
        """A fresh simulation of this event, with fresh bot processes and no bot memory. Loads the scripts too."""
        S = self.S
        self.close()
        self.ctl.limit, self.ctl.stalled, self.ctl.ticks, self.errors = self.ctl.deadline, [], 0, 0
        shutil.rmtree(S.MEM_DIR, ignore_errors=True)
        S.SIM.__init__()
        for k, v in self.flags.items():
            setattr(S.SIM, k, v)
        sim, wx = S.SIM, event["weather"]
        sim.clock, sim.rng = S.time.time, random.Random(event["seed"])
        for log in (S.EVENTS, S.EV_LOG, S.STATS, S.SLOTS, S.LIVE):
            log.clear()
        self.contacts.clear()
        S.set_world(self.track(event))
        sim.timing = S.Timing(S.L)
        d = sim.director = SessionDirector(S, S.DATA_DIR)
        d.phase = sim.phase = "break"                        # setup() is open
        d.laps_total = laps
        d.weather_cells, d.weather_snow = [tuple(c) for c in wx["cells"]], bool(wx.get("snow"))
        d.slot = {"race_id": event["race_id"], "type": event["type"], "quali_at": 0.0, "reveal_at": 0.0}
        d.quali_s = 120.0 + 3 * S.L / 40.0
        for i, owner in enumerate(owners):
            S.SLOTS["%s#1" % owner] = i
            sim.add_team(owner, S.bot_path(owner))
        hosts = [c.worker.host for c in sim.cars.values()]
        self.ctl.load(hosts)
        d.start_quali()
        sim.weather.w = wx.get("wet", 0.0)
        if wx.get("sky"):
            sim.weather.sky = wx["sky"]
        self.ctl.begin(ticks)

    def track(self, event):
        from trackgen import generate, pregen
        path = os.path.join(self.S.DATA_DIR, "..", "tracks", "%d.json" % event["seed"])
        if not os.path.exists(path):
            pregen.save(generate(event["seed"], event["type"]), path)
        return pregen.load(path)

    def run(self, until, each_tick=None):
        S, sim, d, dt = self.S, self.S.SIM, self.S.SIM.director, 1.0 / self.S.PHYS_HZ
        wall, cpu = time.perf_counter(), time.thread_time()
        while not until():
            tick = sim.tick
            try:
                sim.step(dt)
            except Exception:                  # as Sim.run: the race goes on
                self.errors += 1
                if self.errors == 1:
                    traceback.print_exc()
                if self.errors > STEP_ERRORS:
                    raise
            if sim.tick != tick:
                self.ctl.wall += time.perf_counter() - wall
                self.ctl.cpu += time.thread_time() - cpu
                self.ctl.exchange()
                self.ctl.pace()
                if d.phase != "quali":         # it would form the grid by itself
                    d.update()
                if each_tick:
                    each_tick()
                wall, cpu = time.perf_counter(), time.thread_time()

    def race(self):
        """From the grid to the classification. -> per car: incidents and passes."""
        S, sim, d = self.S, self.S.SIM, self.S.SIM.director
        d.form_grid()
        cars = list(sim.cars.values())
        self.contacts.clear()
        won, lost, wrecks = (collections.Counter() for _ in range(3))
        down, order = set(), {}          # cars wrecked right now; who was ahead of whom a second ago

        def watch():
            for c in cars:
                if c.wreck_at is not None and c not in down:
                    wrecks[c.name] += 1
                    down.add(c)
                elif c.wreck_at is None:
                    down.discard(c)
            if d.race_t0 is None or sim.tick % S.CTRL_HZ:
                return
            on = [c for c in cars if c.status == "track" and c.wreck_at is None and c.name not in d.finish]
            now = {c: sim.timing.progress(c) for c in on}
            for i, a in enumerate(on):
                for b in on[i + 1:]:
                    ahead, before = now[a] > now[b], order.get((a, b))
                    if before is not None and before != ahead:           # a pass on the road, not one in the pits
                        won[(a if ahead else b).name] += 1
                        lost[(b if ahead else a).name] += 1
            gone = set(cars) - set(on)
            for k in [k for k in order if gone & set(k)]:
                del order[k]
            order.update({(a, b): now[a] > now[b] for i, a in enumerate(on) for b in on[i + 1:]})

        self.run(lambda: d.rows is not None or all(c.status == "retired" for c in cars), watch)
        if d.rows is None:
            d.results()
        blame, hits, last = collections.Counter(), collections.Counter(), {}
        for t, a, b, share in self.contacts:
            hits[a.name] += 1
            hits[b.name] += 1
            if t - last.get((a, b), -9.0) >= 2.0:            # one touch is several physics steps
                blame[a.name] += share
                blame[b.name] += 1.0 - share
            last[(a, b)] = t
        return {c.name: {"won": won[c.name], "lost": lost[c.name], "best": c.best_lap and round(c.best_lap, 3),
                         "inc": round(blame[c.name] + max(0, c.collisions - hits[c.name]) + len(c.viol_log) + 2 * wrecks[c.name], 2)}
                for c in cars}

    def solo(self, event, owner, ticks):
        """-> {"quali": s or None, "stint": s or None, "laps", "inc", "out"}"""
        S = self.S
        self.set_up(event, [owner], SOLO_LAPS, ticks)
        sim, d = S.SIM, S.SIM.director
        car, res = sim.cars["%s#1" % owner], {"quali": None, "stint": None, "laps": 0, "inc": 0.0}
        host = car.worker.host
        self.run(lambda: host.dropped or car.name in d.quali or car.laps > QUALI_TRIES or d.quali_over())
        res["quali"] = d.quali.get(car.name)
        if not host.dropped:
            got = self.race()[car.name]
            row = d.rows[0]
            res.update(laps=row["laps"], inc=got["inc"])
            if row["time"] is not None and row["laps"] >= SOLO_LAPS:
                res["stint"] = round(row["time"] + row["penalty"], 3)
        return dict(res, out=host.dropped, t=round(sim.t))

    def field(self, event, owners, ticks):
        """owners: in grid order. -> {"cars": [{"owner", "slot", "pos", "laps", "won", "lost", "inc", "out"}]}"""
        S = self.S
        self.set_up(event, owners, RACE_LAPS, ticks)
        sim, d = S.SIM, S.SIM.director
        hosts = {c.owner: c.worker.host for c in sim.cars.values()}
        for name in [n for n, c in sim.cars.items() if hosts[c.owner].dropped]:
            sim.cars.pop(name)                               # it would stand on the grid for the others to run into
        d.quali = {"%s#1" % o: 60.0 + i for i, o in enumerate(owners)}       # form_grid lines them up by these
        got = {name.split("#")[0]: v for name, v in self.race().items()}
        rows = {r["owner"]: r for r in d.rows}
        away = [o for o in owners if o not in rows]          # never started: last
        return {"cars": [dict({"owner": o, "slot": i, "out": hosts[o].dropped},
                              **(dict(got[o], pos=rows[o]["pos"] - 1, laps=rows[o]["laps"]) if o in rows else
                                 {"pos": len(rows) + away.index(o), "laps": 0, "won": 0, "lost": 0, "inc": 0, "best": None}))
                         for i, o in enumerate(owners)], "t": round(sim.t)}

    def stalled(self):
        return self.ctl.stalled

    def spent(self):
        """What the session took so far: control ticks, and each bot's own time, in all (s) and per answer (ms)."""
        return {"ticks": self.ctl.ticks, "own": {h.owner: round(h.own, 1) for h in self.S.HOSTS.values()}, "ms": {h.owner: round(1000.0 * h.own / h.asked, 2) for h in self.S.HOSTS.values() if h.asked}}

    def close(self):
        """No bot process survives its session."""
        S = self.S
        S.SIM.stop_workers()
        with S.HOSTS_LOCK:
            hosts = list(S.HOSTS.values())
            S.HOSTS.clear()
        for h in hosts:
            h.kill()
        self.ctl.out = []


def kill_bots(S):
    for h in list(S.HOSTS.values()):
        p = h.proc
        if p is not None:
            try:
                p.kill()
            except Exception:
                pass


def watchdog(S, ctl, parent):
    """Runs beside the simulation: ends the process when the race server is gone or the time is up."""
    while True:
        time.sleep(0.5)
        w = ctl.writing
        if w is not None and time.monotonic() - w[1] > REPLY_WAIT_S:
            try:
                w[0].kill()              # it stopped reading: the write fails, and the bot counts as crashed
            except Exception:
                pass
        if os.getppid() != parent or time.monotonic() > ctl.deadline + 3.0:
            kill_bots(S)
            os._exit(3)


def run_job(S, job, write, session=None, clock=time.monotonic):
    """The job's tasks in order, each only if it still fits by the race server's estimate, corrected by how the round went so
    far. The first one always runs, or a round could be spent on nothing."""
    end, late, ran, bad, ms = clock() + job["budget_s"], 1.0, 0, set(), {}
    for n, task in enumerate(job["tasks"]):
        kind, owners = task["kind"], [o for o in task["owners"] if o not in bad]       # one that failed gets no more time this round
        if len(owners) < (2 if len(task["owners"]) > 1 else 1):
            continue
        # (the estimate may be from before we met these bots)
        est = max(task["est"], 0.5 * task["est"] + task["ticks"] * max(ms.get(o, 0.0) for o in owners) / 1000.0)
        if ran and end - clock() < max(5.0, late * est):
            continue
        ran += 1
        row = {"n": n, "kind": kind, "event": task["event"]["i"], "owners": owners}
        write(dict(row, start=True))
        t0 = clock()

        def ended(**kw):
            took = session.spent()
            ms.update(took["ms"])
            write(dict(row, wall=round(clock() - t0, 1), **took, **kw))
        try:
            got = session.solo(task["event"], owners[0], task["ticks"]) if kind == "solo" else session.field(task["event"], owners, task["ticks"])
        except TooDear as e:                                 # not tested: no fault of anybody's
            ended(cut="dear", est=round(e.args[0], 1))
            bad.add(max(owners, key=lambda o: ms.get(o, 0.0)))
            continue
        except Overrun:
            who = [o for o in session.stalled() if o in owners]
            if who and kind == "race":                       # the race is lost for the others, but not for the one that did it
                ended(m=len(owners), cars=[{"owner": o, "slot": owners.index(o), "pos": len(owners) - 1, "laps": 0, "won": 0, "lost": 0,
                                            "inc": 0, "out": STALLED, "best": None} for o in who])
            else:
                ended(cut="time")
            break
        except Exception:
            traceback.print_exc()                            # this session is lost, not the round
            ended(cut="failed")
            continue
        late = max(1.0, 0.5 * (late + (clock() - t0) / est))
        bad |= {o for o, out in ([(owners[0], got.get("out"))] if kind == "solo" else [(c["owner"], c["out"]) for c in got["cars"]]) if out}
        ended(**got)


def main(S):
    import signal
    from race import benchmark as BM
    parent = os.getppid()
    os.nice(19)                          # its bots inherit it
    flags, code = BM.switches(S.SIM), BM.code_id(S.ROOT)       # as main() set the live game up
    with open(os.path.join(S.DATA_DIR, "job.json")) as f:
        job = json.load(f)
    S.MEM_DIR = os.path.join(S.DATA_DIR, "memory")       # wiped before every session: ours, whatever the environment says
    S.BOT_ENV.update(PYTHONHASHSEED="1", PITWALL_BOT_SEED="1")
    S.time = Clock(S)
    ctl = Lockstep(S, job.get("cpus", 2), time.monotonic() + job["budget_s"])

    def stop(*_):
        kill_bots(S)
        os._exit(0)
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    threading.Thread(target=watchdog, args=(S, ctl, parent), daemon=True).start()
    with open(os.path.join(S.DATA_DIR, "out.jsonl"), "a") as f:
        def write(row):
            f.write(json.dumps(dict(row, game=BM.game_id(S, code))) + "\n")       # of the simulation as it just ran
            f.flush()
        s = Session(S, ctl, flags)
        t0 = time.monotonic()
        try:
            run_job(S, job, write, s)
        finally:
            s.close()
        me, bots = resource.getrusage(resource.RUSAGE_SELF), resource.getrusage(resource.RUSAGE_CHILDREN)
        write({"done": True, "wall": round(time.monotonic() - t0, 1),
               "cpu": round(me.ru_utime + me.ru_stime + bots.ru_utime + bots.ru_stime, 1)})
    sys.stdout.flush()
