"""Driver changes in the endurance race (race/endurance.py): a new script is a new driver. This runs in the endurance race's
own servers; the race server only puts a new script in their bots folder.

Once the race is on, a script a team hands in waits in the garage. Each car keeps the driver it has until its next pit
stop; there the new one gets in, and the car drives on with everything it had (tyres, fuel, damage, penalties, battery,
bot memory). The team's two cars change separately, each at its own stop. That a script is waiting is told to its team only.

    check      has the team uploaded a new script?
    hand_in    a script is handed in (the latest one wins)
    tick       a car turned into the pits: its new driver warms up in a process of his own, on the live race
    arrive     the car stopped in its box: the change is part of this stop, which lasts at least DRIVER_CHANGE_S
    hold       the crew is done: hand the car over between two control ticks (or, if the script failed, keep the old one)
    finish     the race is over: every car is back on its team's script file

Both cars' copies of the script are loaded when the first car changes, so the second one joins the same process at its own
stop without disturbing its team-mate. What a team has waiting survives a server restart (stints.json, stints/).
"""
import json
import os
import threading

from race.endurance import DRIVER_CHANGE_S


class Relief:
    def __init__(self, S):
        self.S = S
        self.lock = threading.Lock()     # self.warm (the warm-up runs in its own thread)
        self.warm = {}                   # car name -> {"n", "done", "got": process or None, "error"}
        self.failed = set()              # (car name, n): drivers that could not take over
        self.data = None                 # {"race_id", "scripts": {owner: {"n", "path"}}, "cars": {car name: {"n", "path"}}}

    # ---------------- state ----------------
    @property
    def file(self):
        return os.path.join(self.S.DATA_DIR, "stints.json")

    def on(self):
        """A script handed in now waits for the pits: the endurance race has formed its grid and isn't over."""
        d = self.S.SIM.director
        return d is not None and d.endurance and d.phase in ("grid", "race")

    def state(self):
        d = self.S.SIM.director
        rid = d.slot["race_id"] if d is not None and d.slot else None
        if self.data is None:
            self.data = self.S.load_json(self.file, {}) or {}
        if self.data.get("race_id") != rid:
            self.data = {"race_id": rid, "scripts": {}, "cars": {}}
        return self.data

    def save(self):
        self.S.save_json(self.file, self.data)

    def waiting(self, car):
        """The driver waiting in the garage for this car: {"n", "path"}, or None."""
        if not self.on():
            return None
        st = self.state()
        new = st["scripts"].get(car.owner)
        return new if new and new["n"] > self.stint(car) and (car.name, new["n"]) not in self.failed else None

    def stint(self, car):
        """Which driver is in the car: 1 is the one that started the race."""
        return (self.state()["cars"].get(car.name) or {}).get("n", 1)

    def teams_waiting(self):
        """For the race server, which tells each team about its own script."""
        if not self.on():
            return []
        with self.S.SIM.lock:
            return sorted({c.owner for c in self.S.SIM.cars.values() if self.waiting(c)})

    # ---------------- handing a script in ----------------
    def check(self, owner, path):
        """`path`: where the race server puts the team's uploads. Its time is kept with the script it was read from, so one that
        came in while this server was down is found too."""
        with self.S.SIM.lock:
            last = self.state()["scripts"].get(owner)
        at = os.path.getmtime(path)
        if last is not None and last.get("at") != at:
            with open(path) as f:
                self.hand_in(owner, f.read(), at)

    def hand_in(self, owner, code, at=None):
        with self.S.SIM.lock:
            st = self.state()
            n = (st["scripts"].get(owner) or {}).get("n", 1) + 1
            folder = os.path.join(self.S.DATA_DIR, "stints")
            os.makedirs(folder, exist_ok=True)
            path = os.path.join(folder, "%s.%d.py" % (owner, n))
            with open(path + ".tmp", "w") as f:
                f.write(code)
            os.replace(path + ".tmp", path)
            st["scripts"][owner] = {"n": n, "path": path, "at": at}
            self.save()
            used = {path} | {c["path"] for c in st["cars"].values()} | {w["path"] for w in list(self.warm.values())}
            for fn in os.listdir(folder):                # drivers that never got a car: a day of uploads adds up
                if fn[:-3].rpartition(".")[0] == owner and os.path.join(folder, fn) not in used:
                    os.remove(os.path.join(folder, fn))
        return n

    def resume(self, car):
        """After a server restart: the car carries on with the driver that was in it."""
        got = self.state()["cars"].get(car.name) if self.on() else None
        if got and os.path.exists(got["path"]):
            car.path = got["path"]

    # ---------------- the stop ----------------
    def tick(self, cars):
        """Every control tick, under SIM.lock."""
        self.freeze(cars)
        for car in cars:
            if car.status in ("pit_in", "boxed"):
                self.start_warmup(car)

    def freeze(self, cars):
        """The script a car starts the race with is copied to a file of its own, so that a bot process that dies, or the
        server restarting, brings the same driver back: a new upload (F2 and F3 write it over the old file) isn't it."""
        S, st = self.S, self.state()
        new = [c for c in cars if c.name not in st["cars"] and getattr(c.worker, "host", None) is not None]
        if not new:
            return
        for owner in {c.owner for c in new}:
            first = os.path.join(S.DATA_DIR, "stints", "%s.1.py" % owner)
            mine = [c for c in new if c.owner == owner]
            if not os.path.exists(mine[0].path):
                continue
            os.makedirs(os.path.dirname(first), exist_ok=True)
            at = os.path.getmtime(mine[0].path)
            with open(mine[0].path) as f, open(first + ".tmp", "w") as g:
                g.write(f.read())
            os.replace(first + ".tmp", first)
            st["scripts"].setdefault(owner, {"n": 1, "path": first, "at": at})
            host = mine[0].worker.host
            with S.HOSTS_LOCK:                           # the running process stays: only where it reloads from changes
                S.HOSTS.pop(host.key, None)
                host.key, host.path = (owner, first), first
                S.HOSTS[host.key] = host
                host.crew = S.SIM.team(owner)
            for c in mine:
                c.path = first
                st["cars"][c.name] = {"n": 1, "path": first}
        self.save()

    def start_warmup(self, car):
        new = self.waiting(car)
        if new is None or car.finished() or getattr(car.worker, "host", None) is None:
            return
        with self.lock:
            w = self.warm.get(car.name)
            if w is not None and (w["n"] >= new["n"] or car.taking):
                return                               # warming up, ready, or turned down already
            if w is not None and w.get("got"):
                self.S.end_process(w["got"]["proc"])
            w = self.warm[car.name] = {"n": new["n"], "path": new["path"], "done": False, "got": None, "error": None}
        with self.S.HOSTS_LOCK:
            host = self.S.HOSTS.get((car.owner, new["path"]))
        if host is not None and host.workers and car.id in host.loaded:       # the team-mate already has this driver: no second process
            w["done"] = True
            return
        S, sim = self.S, self.S.SIM
        mates = sim.team(car.owner)
        with open(new["path"]) as f:
            code = f.read()
        init = car.worker.host.init_msg(mates)
        init.pop("setup_ctx", None)
        line, tick, ids = sim.world_line(list(sim.cars.values()), trial=True), sim.tick, {c.id for c in mates}

        def run():
            got = error = None
            try:
                got = S.try_script(new["path"], code, init, line, ids, tick)
                got["ids"] = ids
            except Exception as e:
                error = str(e) or type(e).__name__
            with self.lock:
                if self.warm.get(car.name) is w and self.on():
                    w.update(got=got, error=error, done=True)
                    got = None
            if got:                                  # the race ended or a newer script came: nobody is waiting for this one
                S.end_process(got["proc"])
        threading.Thread(target=run, daemon=True).start()

    def arrive(self, car):
        """Stopped in the box. Is there a driver change at this stop? -> the least time the stop takes, s."""
        car.taking = False
        self.start_warmup(car)
        w = self.warm.get(car.name)
        if self.waiting(car) is None or w is None:
            return 0.0
        if w["error"]:
            self.turn_down(car, w)
            return 0.0
        car.taking = True
        return DRIVER_CHANGE_S

    def hold(self, car):
        """The crew is done with this car. True: it can't leave yet, its new driver is still getting ready."""
        if not car.taking:
            return False
        w = self.warm.get(car.name)
        if w is None or not self.on():
            car.taking = False
            return False
        if not w["done"]:
            return True
        car.taking = False
        if w["error"]:
            self.turn_down(car, w)
            return False
        with self.lock:
            self.warm.pop(car.name, None)
        self.take_over(car, w)
        return True                                  # one more tick: the first decision is the new driver's

    def turn_down(self, car, w):
        """The new script didn't load or drive: the old driver stays, and this script isn't tried again on this car. Why is for the
        team only (its car's log)."""
        self.failed.add((car.name, w["n"]))
        lines = w["error"].strip().splitlines() or ["no reason given"]
        self.S.event("error", "%s: the new driver could not take over, the old one stays in" % car.name, car=car.id)
        with car.worker.lock:
            car.worker.log = (car.worker.log + ["[driver change] " + x for x in lines])[-12:]

    def take_over(self, car, w):
        """Under SIM.lock, between two ticks: late replies of the old driver no longer reach this car."""
        S, worker, key = self.S, car.worker, (car.owner, w["path"])
        old = worker.host
        with S.HOSTS_LOCK:
            old.workers.pop(car.id, None)
            if not old.workers:
                S.HOSTS.pop(old.key, None)
            host = S.HOSTS.get(key)
            fresh = host is None
            if fresh:
                host = S.HOSTS[key] = S.BotHost(key)
                host.memory = old.memory             # one memory per team, whichever process a car is in
            host.workers[car.id] = worker
            worker.host = host
            host.crew = S.SIM.team(car.owner)
        car.path = w["path"]
        worker.applied.clear()
        with worker.lock:
            worker.latest = worker.error = None
        if fresh and w["got"]:
            g = w["got"]
            host.loaded = g["ids"]
            host.adopt(g["proc"], g["out"], g["err"], g["api"], ["[driver change] driver %d is in the car" % w["n"]] + g["log"])
        else:
            if w["got"]:                             # warmed up for nothing: the team-mate's process got there first
                S.end_process(w["got"]["proc"])
            if fresh or car.id not in host.loaded:
                host.dirty = True
        host.give_memory(car)
        if not old.workers:
            old.kill()
        # nothing the old driver asked for is still pending
        car.pit_req = car.release = car.manual_pit = False
        car.service = {}
        car.box_idle = 0.0
        if host.api is not None and host.api < 4:   # the team-mate's driver may have declared its API already
            S.VEH.reset_driver_controls(car)
        else:
            car.fuel_plan = None
        st = self.state()
        st["cars"][car.name] = {"n": w["n"], "path": w["path"]}
        self.save()
        S.event("driver", "%s: driver change, driver %d is in the car" % (car.name, w["n"]), car=car.id)

    # ---------------- after the race ----------------
    def finish(self):
        """Every car back on its team's script file; whatever is still warming up goes."""
        S = self.S
        with self.lock:
            left, self.warm = list(self.warm.values()), {}
            self.failed.clear()
        for w in left:
            if w.get("got"):
                S.end_process(w["got"]["proc"])
        with S.SIM.lock:
            for car in list(S.SIM.cars.values()):
                car.taking = False
                path = S.bot_path(car.owner)
                if car.path != path and os.path.exists(path):
                    car.path = path
                    car.mtime = os.path.getmtime(path)
                    car.worker.start()
        self.data = {}
        try:
            for fn in os.listdir(os.path.join(S.DATA_DIR, "stints")):
                os.remove(os.path.join(S.DATA_DIR, "stints", fn))
            os.remove(self.file)
        except OSError:
            pass


def memory_line(car_id, mem):
    """The line that tells a running bot process what a car's memory is now (runner.py)."""
    return json.dumps({"type": "mem", "mem": {str(car_id): mem}}) + "\n"
