"""Race director: runs the day.

    OVERNIGHT -> BREAK (track revealed, setups, uploads open) -> QUALI (15 min, each team's #1 car, every division
    on its own track) -> GRID (teams in qualifying order) -> RACE (laps_total laps, chequered flag)
    -> RESULTS (classification, points, standings) -> BREAK ... -> OVERNIGHT after the last race.

Everything is timed on SIM.clock() (wall time in production, a fake clock in tests), so a whole race day
can be simulated quickly. The director never changes physics; it moves cars between boxes, grid and track,
holds and releases them, and turns race rules on.
"""
import math
import os

from race import endurance as END
from race import schedule as SCHED
from race import standings as ST
from race.store import Store
from race.weather import DEFAULT_RAIN_CHANCE
from trackgen.generator import SETTINGS, setting_for

LIGHTS_S = 5.0               # five red lights, one per second, then a random hold
QUALI_RUNOFF_S = 150.0       # after the flag, laps already started may still finish
RACE_RUNOFF_S = 180.0        # after the leader finishes, the others get this long to cross the line
MAX_RACE_S = 80 * 60         # flag at the end of the leader's lap after this, whatever the lap count
TRACK_LIMIT = 8.9            # |lateral offset| beyond this during a quali lap deletes the lap
BOT_WAKE_S = 90.0            # parked bot processes restart this long before qualifying (setup(ctx) runs then)
QUALI_NOW_S = 60             # race control starting qualifying early: the bots get this long to come back
BOOT_PARK_S = 20.0           # after a (re)start in a break: park the bots the boot loaded, once they've all come up
RACE_TEAMS = int(os.environ.get("PITWALL_RACE_TEAMS", "11"))   # capacity of each of the first two divisions
DIVISION_RACE_WAIT_S = 300.0    # qualifying waits this long for an F2 or F3 race that is still running, then calls it
DIVISION_CALL_S = 20.0          # a called race gets this long to save its result: promotions need all three
DIVISION_QUALI_WAIT_S = 30.0    # the grid waits this much past the run-off for the other divisions' times


class Director:
    def __init__(self, S, data_dir, laps_total=50, quali_s=900.0, grid_s=180.0, results_s=120.0, schedule=None,
                 weather_cells=None, rain_chance=DEFAULT_RAIN_CHANCE, weather_snow=None):
        self.S = S
        self.store = Store(data_dir)
        self.store.numbered = not END.MODE        # the division's own store numbers this server's races (END.collect)
        self.store.number_races()
        self.laps_total = laps_total
        self.quali_s, self.grid_s, self.results_s = quali_s, grid_s, results_s
        self.quali_runoff, self.race_runoff = QUALI_RUNOFF_S, RACE_RUNOFF_S
        self.victory_lap = True     # the winner's lap of honour on the results screen (off in fast local testing)
        self.keep_bots = False      # fast local testing: the bots stay up between races (no park / wake)
        self.schedule = schedule or SCHED       # tests pass their own schedule (same interface)
        self.phase = "overnight"
        self.slot = None            # the race this break/session belongs to
        self.revealed = None        # race_id whose track is loaded
        self.announced = None       # race_id whose track is published (at reveal_at, even mid-race)
        self.next_meta = None       # that track's meta (name, km, corners, outline)
        self._next = None           # (race_id, Track) generated at announce, loaded at the break
        pick = os.environ.get("PITWALL_SETTING", "auto").strip().lower()
        self.setting = pick if pick in SETTINGS else "auto"     # surroundings of the coming tracks: auto, forest or city
        self.t_phase = 0.0          # clock time the phase started
        self.quali_end = None
        self.quali = {}             # car name -> best valid lap
        self.lap_bad = {}           # car id -> this lap went outside track limits
        self.seen_laps = {}         # car id -> laps already processed
        self.garage = {}            # car name -> Car parked in the garage (the #2 cars during quali)
        self.release_at = {}        # car id -> clock time a v1 car is released in quali
        self.race_t0 = None         # sim time of lights out
        self.flag_t = None          # sim time of the chequered flag
        self.finish = {}            # car name -> race time when it took the flag
        self.finish_laps = {}       # car name -> laps when it took the flag
        self.fastest = (None, 1e9)  # (car name, lap time)
        self.last_results = None
        self.down = 0.0             # endurance race: seconds the server was down during it
        self.pending = {}           # owner -> script path, awaiting a qualifying place
        self.waiting = set()        # overflow teams sitting out the current session
        self.levels = {}            # owner -> division (1, 2, 3) this weekend
        self.hold_until = None      # latest qualifying start while waiting for division results
        self.called = None          # race_id whose qualifying called the F2 and F3 races still running
        self.split_quali = False    # this qualifying runs per division (False: one session that seeds them)
        self.weather_cells = weather_cells   # tests: force a rain script [(start_s, dur_s, peak)]
        self.rain_chance = rain_chance
        self.weather_snow = weather_snow     # tests, local preview: True = it snows, False = it doesn't, None = the weekend's own
        self.parked = False         # bot processes stopped for the break (nothing runs on track)
        self.boot_park_at = None    # when to park the bots a (re)start loaded, if it's a break (see update)
        self.recent = []            # the last races run: [{race_id, type, nominal, quali_at, start_at, end_at}] (schedule page)
        self.pace_s_km = None       # learned race pace: the winner's seconds per km of race distance (schedule estimates)

    # ---------------- queries used by the server ----------------
    @property
    def endurance(self):
        """This process races one division's endurance race (race/endurance.py)."""
        return END.is_one(self.slot)

    @property
    def timed_event(self):
        """The one-off has a hard deadline. Older endurance checkpoints used a final lap."""
        return self.endurance and bool(self.slot.get("event"))

    def close_event(self, now):
        if not self.timed_event or now < self.slot["flag_at"]:
            return False
        self.flag_t = self.S.SIM.t
        self.S.event("flag", "CHEQUERED FLAG: %s is over" % self.slot["event"])
        self.results()
        return True

    def time_up(self, grace=0.0):
        """From now on the leader's next crossing ends the race, whatever the lap count. The endurance race ends at a time of
        day, so an outage doesn't push it into the next one."""
        if self.race_t0 is None:
            return False
        if self.endurance:
            return self.S.SIM.clock() >= self.slot["flag_at"] + grace
        return self.S.SIM.t - self.race_t0 > MAX_RACE_S + grace

    def estimate_laps(self, c):
        """Endurance: the clock ends it, so its laps are an estimate for the bots, the crew's fuel and the viewers, corrected each
        time the leader completes a lap. At the pace of its fastest recent laps: rather a lap too many than an empty tank."""
        recent = sorted(x["time"] for x in c.lap_log[-10:] if x["time"])
        pace = recent[len(recent) // 4] if len(recent) >= 4 else c.best_lap       # the first laps, or just restarted
        if pace:
            self.laps_total = c.laps + max(1, int((self.slot["flag_at"] - self.S.SIM.clock()) / pace) + 1)

    def score(self, slot, entries, **kw):
        """Classify a race of this slot: the New Year’s race has its own points and its own finishing distance."""
        if END.is_one(slot):
            kw.update(points_x=END.points_x(slot), classified=END.CLASSIFIED)
        return ST.classify(entries, **kw)

    def idle(self):
        """Physics paused (nothing on track): overnight, breaks, results screens."""
        return self.phase in ("overnight", "break", "results")

    def uploads_open(self):
        return self.phase in ("overnight", "break")

    def can_join(self, owner=None):
        """New teams join in breaks; after a restart mid-race, the teams that were racing come straight back."""
        return self.phase in ("overnight", "break") or (owner is not None and owner in getattr(self, "rejoin", ()))

    def held(self, car):
        if self.phase in ("overnight", "break", "results"):
            return True
        if self.phase == "quali":
            t = self.release_at.get(car.id)       # only v1 cars wait; one whose bot turns out to be v2+ goes at once
            return t is not None and car.api < 2 and self.S.SIM.clock() < t
        return False

    def setup_open(self, owner):
        """May this team's bot still choose a setup? (Its setup(ctx) runs when its process starts.)"""
        return self.phase in ("break", "overnight")

    def setup_ctx(self):
        if not self.slot:
            return None
        return {"race_id": self.slot["race_id"], "type": self.slot["type"], "laps": self.laps_total,
                "track": self.S.GEOM, "budget": 60, **({"endurance": True} if self.endurance else {})}

    def next_event_at(self):
        """When the next scheduled transition happens (tests jump the fake clock here while idle)."""
        now = self.S.SIM.clock()
        if self.phase == "results":
            return self.t_phase + self.results_s
        nxt = self.slot if self.slot and self.slot["quali_at"] > now else self.schedule.next_slot(now)
        if nxt is None:
            return now + 3600
        if self.revealed != nxt["race_id"] and nxt["reveal_at"] > now:
            return nxt["reveal_at"]
        return nxt["quali_at"]

    # ---------------- the clock ----------------
    def update(self):
        S, sim = self.S, self.S.SIM
        now = sim.clock()
        if self.boot_park_at is None:          # a restart (deploys happen in breaks) loads every team's bot again;
            self.boot_park_at = now + BOOT_PARK_S   # only the end of a race parks them, so do it here too
        elif self.boot_park_at and now >= self.boot_park_at:
            self.boot_park_at = 0.0
            if self.phase in ("overnight", "break") and not self.parked and not (
                    self.slot and now >= self.slot["quali_at"] - BOT_WAKE_S):
                self.park_bots()
        if self.idle() and self.phase != "results":   # nothing runs: every car sits in its box (e.g. after a restart)
            out = [c for c in sim.cars.values() if c.status != "boxed"]
            if out:
                with sim.lock:
                    for c in out:
                        c.put_in_box(first=True, wait=0.0)
                        c.grid_hold = False
        nxt = self.schedule.next_slot(now)
        if nxt and now >= nxt["reveal_at"] and self.announced != nxt["race_id"]:
            self.announce(nxt)              # published on time, even while the race before it is running
        if self.phase in ("quali", "grid", "race"):   # a v2 car with no battery: its bot loaded late (after a restart,
            for c in list(sim.cars.values()):          # or a quick quali start): give it its setup and a full battery
                if c.ers_cap <= 0.0 and c.api >= 2:
                    self.apply_setup(c)
        if self.phase in ("overnight", "break"):
            if getattr(self, "quali_now", False):   # race control (POST /api/admin/quali): this slot's quali, now
                self.quali_now = False
                tgt = self.slot if self.slot and self.revealed == self.slot["race_id"] and self.slot["quali_at"] > now else nxt
                if tgt:
                    if self.revealed != tgt["race_id"]:
                        self.reveal(tgt)
                    self.slot = dict(self.slot, quali_at=min(self.slot["quali_at"], now + QUALI_NOW_S),
                                     reveal_at=min(self.slot["reveal_at"], now))
                    S.event("info", "Race control: qualifying starts in %d seconds" % QUALI_NOW_S)
                    self.save()
            if nxt and now >= nxt["reveal_at"] and self.revealed != nxt["race_id"]:
                self.reveal(nxt)
            elif self.phase == "break" and self.schedule.is_overnight(now) and not self.slot:
                self.go_overnight()
            if (self.parked and self.slot and self.revealed == self.slot["race_id"]
                    and now >= self.slot["quali_at"] - BOT_WAKE_S):
                self.wake_bots()
            if self.slot and self.revealed == self.slot["race_id"]:
                due = self.slot["quali_at"]
                if now >= due:
                    self.hold_until = self.division_deadline(now, due)
                    if self.hold_until is None:
                        self.start_quali()
        elif self.phase == "quali":
            if self.quali_over():
                times = self.division_times()     # None: F2 or F3 are still on their last laps
                if times is not None or sim.t - self.quali_end > self.quali_runoff + DIVISION_QUALI_WAIT_S:
                    self.quali.update(times or {})
                    self.form_grid()
        elif self.phase == "grid":
            if sim.phase == "race":           # Sim.step turned the lights out at start_at
                self.phase = "race"
                self.race_t0 = sim.t
                self.t_phase = now
                self._note(start_at=now)
                self.save()
        elif self.phase == "race":
            if self.close_event(now):
                return
            if self.flag_t is None and self.time_up(self.race_runoff):
                self.flag_t = sim.t - self.race_runoff - 1      # nobody crossed the line in time: end it now
                S.event("flag", "CHEQUERED FLAG: the race is over (time limit)")
            self.checkpoint()
            if self.flag_t is not None:
                live = [c for c in sim.cars.values() if c.name not in self.finish and c.status != "retired"]
                if (sim.cars and not live) or sim.t - self.flag_t > self.race_runoff:
                    self.results()
        elif self.phase == "results":
            if now >= self.t_phase + self.results_s:
                self.to_break()

    def quali_over(self):
        """The flag is out and no lap is running that can still count and still improve a time."""
        S, sim = self.S, self.S.SIM
        if self.quali_end is None:
            if sim.clock() < self.t_phase + self.quali_s:
                return False
            self.quali_end = sim.t
            S.event("quali", "CHEQUERED FLAG: qualifying is over (laps already started still count)")
        running = [c for c in sim.cars.values() if c.status == "track" and c.lap_start is not None
                   and c.lap_start < self.quali_end and c.flying and not self.lap_bad.get(c.id)
                   and sim.t - c.lap_start < self.quali.get(c.name, self.quali_runoff)]
        return not running or sim.t - self.quali_end > self.quali_runoff

    # ---------------- the other divisions (server.py connects these to the F2 and F3 servers) ----------------
    def divisions_racing(self):
        """F2 or F3 are still racing the last round: their teams can't qualify yet, and their result moves teams."""
        hook = getattr(self, "on_divisions_racing", None)
        return bool(getattr(self, "divisions", False) and hook is not None and hook())

    def division_deadline(self, now, due):
        """Latest possible start, or None when qualifying can begin. Allow called races
        time to save their results so all three divisions can promote together."""
        if not self.divisions_racing():
            return None
        hook = getattr(self, "on_call_divisions", None)
        call_at = due + DIVISION_RACE_WAIT_S
        deadline = call_at + (DIVISION_CALL_S if hook is not None else 0)
        if now < call_at:
            return deadline
        if hook is None:
            return None
        if self.called != self.slot["race_id"]:
            self.called = self.slot["race_id"]
            try:
                hook()
            except Exception:
                self.S.traceback.print_exc()
        return deadline if now < deadline else None

    def division_times(self):
        """F2's and F3's qualifying times, {} if only this session ran, None while one of them is still running."""
        hook = getattr(self, "on_division_times", None)
        return hook() if self.split_quali and hook is not None else {}

    def allot(self, teams):
        """Promote and relegate on the last results. The first time, `teams` in order fill F1, F2 and F3."""
        from race.divisions import allocate
        rid = self.slot["race_id"]
        previous = self.S.load_json(os.path.join(self.store.dir, "divisions.json"), {})
        state = allocate(self.store.dir, rid, teams, RACE_TEAMS, previous)
        self.levels = state["teams"]
        if previous.get("race_id") != rid:
            for owner, level in state["changes"].items():
                self.S.event("info", "%s moves to F%d" % (owner, level))

    def line_up_quali(self):
        """Every car ready for qualifying: the #1 cars in their boxes, the rest in the garage. sim.lock is held."""
        sim = self.S.SIM
        for c in list(sim.cars.values()):
            sim._reset_car(c)
            self.apply_setup(c)
            if c.num != 1:                     # only each team's #1 car qualifies
                self.garage[c.name] = sim.cars.pop(c.name)
                continue
            c.put_in_box(first=True, wait=0.0)
            c.damage = 0.0
            c.soc = c.ers_cap
        now = sim.clock()
        v1 = sorted((c for c in sim.cars.values() if c.api < 2), key=lambda c: c.slot)
        self.release_at = {c.id: now + 5.0 + 3.0 * i for i, c in enumerate(v1)}
        self.seen_laps = {c.id: c.laps for c in sim.cars.values()}

    def on_step(self):
        """After every physics step: track limits in quali, laps, the flag, finishers."""
        sim = self.S.SIM
        if self.phase == "quali":
            for c in sim.cars.values():
                if c.status == "track" and abs(c.lat) > TRACK_LIMIT:
                    self.lap_bad[c.id] = True
        crossed = []
        for c in sim.cars.values():
            if c.laps > self.seen_laps.get(c.id, c.laps) and (self.phase != "race" or c.name not in self.finish):
                crossed.append(c)
            self.seen_laps[c.id] = c.laps
        # Resolve the flag before recording lapped cars from the same physics tick.
        if self.phase == "race" and crossed:
            crossed.sort(key=lambda c: (-c.laps, c.crossing_fraction, c.id))
        for c in crossed:
            self.lap_done(c, crossed)
        return {c.name for c in crossed if c.name in self.finish} if crossed else ()

    def lap_done(self, c, crossed=()):
        S, sim = self.S, self.S.SIM
        lt = c.last_lap
        if self.phase == "quali":
            started = (c.lap_start if c.lap_start is not None else sim.t) - (lt or 0)   # lap_start: this crossing
            flying = c.last_lap_flying if c.last_lap_flying is not None else c.flying
            ok = lt is not None and flying and not self.lap_bad.get(c.id) and (self.quali_end is None or started < self.quali_end)
            if ok:
                lt = round(lt, 3)              # laps are whole ticks: drop the float noise so equal laps tie exactly
            if ok and lt < self.quali.get(c.name, 1e9):
                self.quali.pop(c.name, None)   # re-insert: self.quali stays in the order the times were set (tie-break)
                self.quali[c.name] = lt
                S.event("quali", "QUALI %s: %s" % (c.name, S.fmt_time(lt)), car=c.id)
            elif lt is not None and self.lap_bad.get(c.id):
                S.event("quali", "%s: lap deleted (track limits)" % c.name, car=c.id)
            self.lap_bad[c.id] = False
        elif self.phase == "race":
            if c.name in self.finish:
                return
            if self.timed_event:
                # Time at the last completed lap breaks ties at midnight, even after a tow or restart.
                c.last_crossing = sim.t - self.race_t0 - (1 - c.crossing_fraction) / S.PHYS_HZ
            if lt is not None and lt < self.fastest[1]:
                self.fastest = (c.name, lt)
            if self.flag_t is None:
                over = not self.timed_event and self.time_up()
                by_clock = self.endurance
                # At the time cap a lapped car can draw level on lap count while
                # the leader is still well ahead on the road.
                if over and (by_clock or c.laps < self.laps_total):
                    over = all(other.status == "retired" or sim.timing.progress(other) <= sim.timing.progress(c)
                               or (other.laps == c.laps and other in crossed)
                               for other in sim.cars.values())
                if over or (c.laps >= self.laps_total and not by_clock):
                    self.flag_t = sim.t
                    if by_clock:
                        self.laps_total = c.laps
                    S.event("flag", "CHEQUERED FLAG: %s crosses first. Classification pending." % c.name, car=c.id)
                    self.finish[c.name] = sim.t - self.race_t0
                    self.finish_laps[c.name] = c.laps
                elif by_clock and all(x.laps < c.laps for x in sim.cars.values() if x is not c):
                    self.estimate_laps(c)
            elif c.name not in self.finish:
                self.finish[c.name] = sim.t - self.race_t0
                self.finish_laps[c.name] = c.laps   # laps after the flag don't count

    # ---------------- transitions ----------------
    def go_overnight(self):
        S = self.S
        self.pregen(SCHED.local_date(S.SIM.clock() + 6 * 3600))   # build tomorrow's tracks while nothing runs
        self.phase = "overnight"
        self.t_phase = S.SIM.clock()
        self.park_bots()                    # no bot processes overnight (memory is the hosting bill)
        S.event("info", "Race control: that's it for today. Uploads stay open overnight.")
        self.save()

    def park_bots(self):
        """Breaks and overnight: nothing runs on track, so no bot processes either. They restart BOT_WAKE_S before
        qualifying with the new track (and setup(ctx)); an upload or a new team in the break starts its own."""
        S = self.S
        with S.HOSTS_LOCK:
            hosts = list(S.HOSTS.values())
        for h in hosts:
            h.kill()
            h.dirty = False
        self.parked = True

    def park_hosts(self, owners):
        """Stop these teams' bot processes (they didn't qualify); wake_bots brings them back before the next quali."""
        with self.S.HOSTS_LOCK:
            hosts = [h for h in self.S.HOSTS.values() if h.owner in owners]
        for h in hosts:
            h.kill()
            h.dirty = False

    def wake_bots(self):
        self.parked = False
        with self.S.HOSTS_LOCK:
            for h in self.S.HOSTS.values():
                if h.workers and not h.alive:
                    h.dirty = True          # the loop spawns them (spawn_dirty_hosts)

    def announce(self, slot):
        """reveal_at: generate the track and publish it (name, outline, length, corners) for the site and the
        schedule. While a race is still running it goes live on track at the break that follows (reveal)."""
        rid = slot["race_id"]
        self.announced = rid
        trk = self.make_track(slot)
        self._next = (rid, trk)
        self.next_meta = self.publish(slot, trk, self.laps_total)
        self.S.event("track", "NEXT RACE %s: %s revealed, %.2f km, %d corners (%s)" % (
            rid, self.next_meta["name"], self.next_meta["length_km"], self.next_meta["turns"], slot["type"]))
        self.save()

    def publish(self, slot, trk, laps):
        """Save a track's public files: from now on everybody can see it. -> its meta"""
        rid = slot["race_id"]
        geom = trk.geometry()
        self.store.save_race(rid, "track", geom)                         # for the site, replays and the race page
        k = trk.k
        turns = sum(1 for i in range(trk.n) if abs(k[i]) > 1 / 260 and abs(k[i]) >= abs(k[i - 1]) and abs(k[i]) > abs(k[(i + 1) % trk.n]))
        cl = geom.get("centerline") or []
        step = max(1, len(cl) // 180)
        meta = {"race_id": rid, "type": slot["type"], "track_id": getattr(trk, "id", "classic"),
                "name": trk.meta.get("name", "Classic"), "laps": laps,
                **END.details(slot),
                "length_km": round(trk.length / 1000, 2), "turns": turns,
                "outline": [[round(p[0]), round(p[1])] for p in cl[::step]], "revealed_at": self.S.SIM.clock()}
        self.store.save_race(rid, "meta", meta)
        return meta

    def reveal(self, slot):
        """The break before `slot`: its track is loaded, cars go to their boxes on it, bots respawn with it."""
        S, sim = self.S, self.S.SIM
        rid = slot["race_id"]
        if self.announced != rid:
            self.announce(slot)
        if not self._next or self._next[0] != rid:             # announced before a restart: rebuild it (pregen file)
            self._next = (rid, self.make_track(slot))
        self.slot = slot
        self.revealed = slot["race_id"]
        self.phase = "break"
        self.t_phase = sim.clock()
        trk = self._next[1]
        with sim.lock:
            S.set_world(trk)
            sim.timing = S.Timing(S.L)
            sim.rules = "practice"
            sim.phase = "break"
            for c in list(sim.cars.values()) + list(self.garage.values()):
                sim.cars[c.name] = c
                c.reset_session()
                c.put_in_box(first=True, wait=0.0)
                c.damage = 0.0          # repaired between races
            self.garage = {}
        self.respawn_bots()
        self.meta = {k2: v for k2, v in (self.next_meta or {}).items() if k2 != "outline"}
        S.event("info", "Race control: cars are out on %s for the break; uploads and setup are open" % self.meta.get("name", "the next track"))
        self.save()

    def pregen(self, date):
        """Generate + drive-check a day's tracks in a separate low-priority process (never blocks the race)."""
        import subprocess
        import sys
        if os.environ.get("PITWALL_NO_PREGEN") == "1":
            return
        try:
            subprocess.Popen(["nice", "-n", "15", sys.executable, "-m", "trackgen.pregen", date.isoformat()],
                             cwd=os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                             env=dict(os.environ, PITWALL_DATA=self.store.dir),
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass

    def choose_setting(self, choice):
        """Race control: what the coming tracks run through ("auto", "forest" or "city"). A track that is already
        announced but not on yet changes too; the one being raced does not."""
        if choice not in SETTINGS + ("auto",):
            return False
        self.setting = choice
        if self._next and self._next[0] == self.announced and self.revealed != self.announced:
            rid, trk = self._next
            self.dress(trk, choice)
            if trk.id != "classic":
                from trackgen import pregen
                pregen.save(trk, pregen.path_for(self.track_dir(), rid))
            self.store.save_race(rid, "track", trk.geometry())
        self.save()
        return True

    def dress(self, trk, choice):
        if not (getattr(self.S, "SUPPORT", False) and trk.meta.get("setting")):    # F2 and F3 race the Grand Prix's track as it is
            trk.meta["setting"] = setting_for(trk.meta.get("type"), choice)
        return trk

    def make_track(self, slot):
        return self.dress(self._make_track(slot), self.setting)

    def _make_track(self, slot):
        from track import Track
        if slot.get("classic") or slot.get("type") == "classic":
            return Track()
        from trackgen import pregen
        p = pregen.path_for(self.track_dir(), slot["race_id"])
        try:
            from trackgen import generate, track_name
            if os.path.exists(p):
                t = pregen.load(p)              # generated + drive-checked overnight
            else:
                t = generate(slot)              # not pre-generated: geometry checks only (fast)
                pregen.save(t, p)
            if t.meta.get("name") not in (None, "Classic"):
                t.meta["name"] = track_name(slot["race_id"])   # the current name, also for tracks saved before
            return t
        except Exception:
            self.S.traceback.print_exc()
            return Track()

    def track_dir(self):
        """Where pregenerated tracks and locked setups live (F2 and F3 read the race server's)."""
        return self.store.dir

    def respawn_bots(self):
        """New track: every bot process restarts with it (and gets setup(ctx) during the break)."""
        with self.S.HOSTS_LOCK:
            hosts = [h for h in self.S.HOSTS.values() if h.workers]
        for h in hosts:
            h.setups = {}
            if self.parked:     # stays stopped (wake_bots starts it on the new track before qualifying)
                h.kill()
                h.dirty = False
            else:
                h.dirty = True
        ctx = self.setup_ctx()
        for c in list(self.S.SIM.cars.values()):
            w = c.worker
            if getattr(w, "host", None) is None and hasattr(w, "run_setup"):   # in-process test workers
                w.run_setup(ctx)

    def prepare_entries(self, split):
        """Called under the simulation lock before qualifying. Never displace a live race car."""
        from race.divisions import select_entries
        S, sim = self.S, self.S.SIM
        if not self.pending:
            return
        active = {c.owner: c.path for c in sim.cars.values()}
        pending = {owner: path for owner, path in self.pending.items()
                   if owner not in active and os.path.isfile(path) and not S.benched(owner)}
        self.pending.clear()
        self.waiting.clear()
        entrants = {**active, **pending}
        limit = S.track.max_boxes
        if len(entrants) <= limit:
            for owner, path in pending.items():
                sim.add_team(owner, path)
            return

        # Resolve promotions before rotating F3. allocate() is idempotent per race ID.
        if split:
            self.allot(sorted(entrants))
        path = os.path.join(self.store.dir, "entries.json")
        rotation = select_entries(S.load_json(path, {}), self.slot["race_id"], entrants,
                                  self.levels if split else {}, limit)
        S.save_json(path, rotation)
        self.waiting = set(rotation["waiting"])
        self.pending.update((name, entrants[name]) for name in rotation["waiting"])
        for car in list(sim.cars.values()):
            if car.owner in self.waiting:
                sim.cars.pop(car.name)
                car.worker.stop()
        for owner in rotation["selected"]:
            if owner not in active:
                sim.add_team(owner, entrants[owner])
        S.event("info", "%d teams entered qualifying, %d waiting for a pit box" %
                (len(rotation["selected"]), len(self.waiting)))

    def start_quali(self):
        S, sim = self.S, self.S.SIM
        if self.parked:
            self.wake_bots()
        bench = getattr(S, "bench_sweep", None)   # accounts not verified by the deadline sit this one out (server.py)
        if bench is not None:
            try:
                bench()
            except Exception:
                S.traceback.print_exc()
        out, away = [], []
        with sim.lock:
            # Divisions exist: each one qualifies alone, here only F1. Without them this session seeds all three.
            known = S.load_json(os.path.join(self.store.dir, "divisions.json"), {}).get("teams") \
                if getattr(self, "divisions", False) else None
            self.split_quali = bool(known) and getattr(self, "on_quali", None) is not None
            self.prepare_entries(self.split_quali)
            self.phase = "quali"
            self.t_phase = sim.clock()
            self.quali, self.lap_bad, self.quali_end = {}, {}, None
            self.last_nominal = self.slot.get("nominal", self.slot["quali_at"])   # back-to-back: the next slot is the one after this
            self.recent = [h for h in self.recent if h["race_id"] != self.slot["race_id"]][-11:] + [{
                "race_id": self.slot["race_id"], "type": self.slot["type"], "nominal": self.last_nominal,
                "quali_at": self.t_phase}]
            sim.rules = "race"
            sim.phase = "quali"
            try:
                sim.quali_begin()
            except Exception:
                S.traceback.print_exc()
            from race.weather import Weather   # one weather script for the session: quali + race
            sim.weather = Weather(SCHED.seed_for("wx-" + self.slot["race_id"]),
                                  length_s=self.quali_s + self.grid_s + 75 * 60, chance=self.rain_chance,
                                  cells=self.weather_cells, snow=self.weather_snow)
            sim.sc_on, sim.sc, sim.spins = False, {}, []
            sim.start_at = 0.0
            sim.weather.open(Weather.EARLY if self.weather_cells is None else 0.0)
            self.garage = {}
            self.line_up_quali()
            if self.split_quali:
                teams = sorted({c.owner for c in sim.cars.values()} | {c.owner for c in self.garage.values()})
                self.allot(teams)
                out = [name for name in teams if self.levels.get(name, 3) != 1]
                for c in list(sim.cars.values()):
                    if c.owner in out:
                        self.garage[c.name] = sim.cars.pop(c.name)
                away = [c for c in self.garage.values() if c.owner in out]
        if self.split_quali:
            S.event("quali", "QUALIFYING %s: 15 minutes, each team's #1 car sets its team's grid slot; F1, F2 and F3 qualify separately" % (
                self.slot["race_id"]))
        else:
            S.event("quali", "QUALIFYING %s: 15 minutes, each team's #1 car sets its team's grid slot; up to %d teams race in F1" % (
                self.slot["race_id"], RACE_TEAMS))
        if out:
            try:
                self.on_quali(out, away)
            except Exception:
                S.traceback.print_exc()
            self.park_hosts(set(out))      # their bots drive in their own division's server now
        self.save()

    def apply_setup(self, c):
        """API v2 cars: the locked manual setup, else what the bot's setup() returned, else neutral."""
        from race import setup as SETUP
        if c.api < 2:
            return
        manual = self.S.load_json(os.path.join(self.track_dir(), "setups", "%s.json" % c.owner), {})
        want = manual.get("levels") if manual.get("locked") else None
        if want is None:
            h = getattr(c.worker, "host", None)
            want = (getattr(h, "setups", None) or {}).get(c.name) or getattr(c.worker, "setup_reply", None)
        lv, err = SETUP.validate(want) if want is not None else (None, "none")
        c.apply_setup(lv or SETUP.NEUTRAL)

    def form_grid(self):
        """Team blocks in the order of each team's #1 car; teams with no time at the back, in box order."""
        sim = self.S.SIM
        try:
            sim.quali_tick(final=True)        # the result lines, while only the qualifying cars are in the session
        except Exception:
            self.S.traceback.print_exc()
        with sim.lock:
            for name, c in self.garage.items():
                sim.cars[name] = c
            self.garage = {}
            teams = {}
            for c in sim.cars.values():
                teams.setdefault(c.owner, []).append(c)
            first = {name: i for i, name in enumerate(self.quali)}   # equal times: whoever set it first
            def key(owner):
                lead = min(teams[owner], key=lambda c: c.num)
                return (self.quali.get(lead.name, 1e9), first.get(lead.name, 0), lead.slot)
            ranked = sorted(teams, key=key)
            if getattr(self, "divisions", False):
                if not self.split_quali:
                    self.allot(ranked)
                top = [name for name in ranked if self.levels.get(name, 3) == 1]
                out = [name for name in ranked if self.levels.get(name, 3) != 1]
            else:
                top, out = ranked[:RACE_TEAMS], ranked[RACE_TEAMS:]
            for owner in out:
                for c in teams[owner]:
                    self.garage[c.name] = sim.cars.pop(c.name)
            order = []
            for owner in top:
                order += sorted(teams[owner], key=lambda c: c.num)
            sim.form_grid(order, order=order, times=self.quali)
            sim.start_at = sim.clock() + self.grid_s + LIGHTS_S + sim.rng.uniform(0.2, 3.0)
            for c in order:
                c.soc = c.ers_cap                 # full battery at lights out
            self.finish, self.flag_t, self.race_t0 = {}, None, None
            self.finish_laps = {}
            sim.sc_on, sim.sc, sim.spins, sim.sc_last_end_lap, sim.drs_from_lap = False, {}, [], -99, 0
            self.fastest = (None, 1e9)
            self.seen_laps = {c.id: c.laps for c in sim.cars.values()}
            self.phase = "grid"
            self.t_phase = sim.clock()
            self.store.save_race(self.slot["race_id"], "quali", {
                "race_id": self.slot["race_id"], "times": self.quali,
                "grid": [{"pos": i + 1, "car": c.name, "owner": c.owner} for i, c in enumerate(order)],
                "dnq": out, "divisions": getattr(self, "levels", {}), "at": round(self.t_phase)})
        if out:
            if getattr(self, "divisions", False):
                self.S.event("quali", "F1, F2 and F3 grids set by qualifying within each division")
            else:
                self.S.event("quali", "Only the top %d teams race: %s did not qualify" % (RACE_TEAMS, ", ".join(out)))
            hook = getattr(self, "on_dnq", None)
            if hook is not None:           # Race B: they race each other instead (race/support.py)
                try:
                    hook(out, [c for c in self.garage.values() if c.owner in out])
                except Exception:
                    self.S.traceback.print_exc()
            self.park_hosts(set(out))      # their bots have nothing to drive in the Grand Prix until the next qualifying
        self.save()

    def results(self, saved_order=None):
        S, sim = self.S, self.S.SIM
        rid = self.slot["race_id"]
        if self.timed_event:
            # At the deadline no partial laps count. Use the same order and timing
            # whether the field is on track, rejoining, or offline at midnight.
            order = self.state()["order"] if saved_order is None else saved_order
            entries = []
            for car in order:
                entry = dict(car)
                if entry.pop("status", None) == "retired":
                    entry["time"] = None
                entries.append(entry)
            self.laps_total = max((e["laps"] for e in entries), default=0)
        else:
            entries = []
            for c in sim.cars.values():
                entries.append({"car": c.name, "owner": c.owner, "laps": self.finish_laps.get(c.name, c.laps),
                                "time": self.finish.get(c.name), "penalty": c.penalty,
                                "progress": sim.timing.progress(c) / S.L, "best": c.best_lap, "stops": c.pit_stops,
                                "api": c.api})
        counts = self.counts()
        rows = self.score(self.slot, entries, fastest=self.fastest[0], finish_order=self.finish) if counts else []
        self.rejoin = set()
        meta = getattr(self, "meta", None) or self.store.load_race(rid, "meta") or {}
        res = {"race_id": rid, "type": self.slot["type"], "laps": self.laps_total, "rows": rows,
               "name": meta.get("name"), "length_km": meta.get("length_km"), "turns": meta.get("turns"),
               "fastest": {"car": self.fastest[0], "time": self.fastest[1] if self.fastest[0] else None},
               "at": round(sim.clock())}   # when it really ran: back to back, races run ahead of their id's slot time
        res.update(self.kind(self.slot))
        if self.timed_event:
            res["at"] = round(self.slot["flag_at"])
            if saved_order is not None:
                res["after_restart"] = True
        if not counts:
            res["void"] = True
        if getattr(self, "division", None):
            res["division"] = self.division
        self.store.save_race(rid, "results", res)
        self.store.rebuild(SCHED.season_id(rid))
        self.last_results = dict(res, number=self.store.number(rid))     # saved by now: a link to its page works
        self._note(end_at=sim.clock() + self.results_s)
        self.learn_pace(rows, meta.get("length_km"))
        win = rows[0]["car"] if rows else "nobody"
        if counts:
            outcome = "no championship points" if res.get("points_x") == 0 else "points awarded"
            S.event("results", "RESULTS %s: %s wins · %s" % (rid, win, outcome))
        else:
            S.event("results", "RESULTS %s: the server was down for more than half of the race, so it doesn't count" % rid)
        with sim.lock:
            self.phase = "results"
            self.t_phase = sim.clock()
            sim.phase = "results"
            sim.rules = "practice"
            sim.weather = None
            sim.sc_on, sim.sc = False, {}
            for c in sim.cars.values():
                c.put_in_box(first=True, wait=0.0)
        self.save()

    def counts(self, slot=None, since=None):
        """Endurance: was the server up for enough of the race (lights out at `since`)? Every car stands still for as long as it is
        down. The result is valid when enough of the race ran."""
        slot = slot or self.slot
        return not END.is_one(slot) or "flag_at" not in slot or self.down <= (1 - END.COUNTS_FROM) * (slot["flag_at"] - (since or self.t_phase))

    def kind(self, slot):
        """What a results file says about the kind of race it was (nothing for a normal one)."""
        return END.details(slot)

    def _note(self, **kw):
        """Record when this slot's race started / ended, for the schedule page."""
        if self.slot and self.recent and self.recent[-1]["race_id"] == self.slot["race_id"]:
            self.recent[-1].update(kw)

    def learn_pace(self, rows, km):
        """A finished race teaches the schedule how long the next ones take (weather, traffic, the field's pace)."""
        if not rows or not km:
            return
        w = rows[0]
        if not w.get("time") or not w.get("laps"):
            return
        p = w["time"] / (w["laps"] * km)
        if not 3.0 < p < 60.0:               # nonsense (a test track, a 1-lap race): ignore it
            return
        self.pace_s_km = p if not self.pace_s_km else 0.6 * self.pace_s_km + 0.4 * p

    def to_break(self):
        sim = self.S.SIM
        if not self.keep_bots:
            self.park_bots()
        self.phase = "break"
        self.t_phase = sim.clock()
        sim.phase = "break"
        self.slot = None
        self.save()

    # ---------------- persistence + clients ----------------
    def state(self):
        sim = self.S.SIM
        st = {"phase": self.phase, "slot": self.slot, "revealed": self.revealed, "announced": self.announced, "t_phase": self.t_phase,
              "quali": self.quali, "laps_total": self.laps_total, "last_nominal": getattr(self, "last_nominal", None),
              "recent": self.recent[-12:], "pace_s_km": self.pace_s_km, "setting": self.setting}
        if self.phase == "race":
            st.update(race_elapsed=sim.t - (self.race_t0 or 0.0), down=self.down, finish=self.finish, finish_laps=self.finish_laps,
                      fastest=list(self.fastest),
                      flag_elapsed=(self.flag_t - self.race_t0) if self.flag_t is not None else None,
                      order=[{"car": c.name, "owner": c.owner, "laps": c.laps, "progress": sim.timing.progress(c) / self.S.L,
                              "penalty": c.penalty, "best": c.best_lap, "stops": c.pit_stops, "api": c.api, "status": c.status,
                              **({"time": c.last_crossing} if self.timed_event else {})}
                             for c in sim.cars.values()])
            if sim.conditions:
                st["surface"] = sim.conditions.cells
            if sim.weather is not None:
                st["weather"] = sim.weather.dump()
        return st

    def restore(self, st):
        """After a server restart. Quick restart (< 10 min) mid-race: carry on (cars come back from live.json).
        Longer, or mid-quali/grid: the race is abandoned; classified on the last saved order if >= 75% was run.
        The endurance race carries on after any outage, until its flag; after that the last saved order is its result."""
        sim = self.S.SIM
        now = sim.clock()
        if not st:
            return
        down = now - st.get("saved_at", 0)
        self.recent = list(st.get("recent") or [])
        self.pace_s_km = st.get("pace_s_km") or None
        if "PITWALL_SETTING" not in os.environ and st.get("setting") in SETTINGS + ("auto",):
            self.setting = st["setting"]
        sl0 = st.get("slot") or {}
        self.last_nominal = st.get("last_nominal")
        if sl0 and st.get("phase") in ("quali", "grid", "race"):     # this slot has started: the next one is after it
            self.last_nominal = sl0.get("nominal", sl0.get("quali_at"))
        elif sl0 and st.get("phase") in ("break", "overnight"):      # revealed but not started: it is still the next one
            self.last_nominal = min(self.last_nominal or 1e18, sl0.get("nominal", sl0.get("quali_at")) - 1)
        slot = st.get("slot")
        ann = st.get("announced")
        if ann:   # already published: don't announce it twice (the Track itself is rebuilt from its pregen file)
            meta = self.store.load_race(ann, "meta")
            if meta and meta.get("outline"):
                self.announced, self.next_meta = ann, meta
        total = st.get("laps_total", self.laps_total)
        self.laps_total = st.get("normal_laps") or total     # normal_laps: written by the version that raced it in the normal schedule
        if END.is_one(slot) and "flag_at" not in slot:       # and so is this slot: that race ends here, by the rules for a long outage
            down = float("inf")
            self.S.RELIEF.finish()                           # the scripts of its driver changes
        long_race = st.get("phase") == "race" and END.is_one(slot) and "flag_at" in slot
        if long_race:
            self.down = st.get("down", 0.0) + max(0.0, min(now, slot["flag_at"]) - st.get("saved_at", 0))
            if slot.get("event") and now >= slot["flag_at"]:
                self.slot, self.t_phase = slot, st["t_phase"]
                self.fastest = tuple(st.get("fastest") or (None, 1e9))
                self.results(saved_order=st.get("order", []))
                return
        flagged = st.get("flag_elapsed") is not None
        if st.get("phase") == "race" and slot and st.get("order") and (flagged or long_race and now >= slot["flag_at"]):
            # restarted after the chequered flag: the cars aren't back yet, so classify from the last checkpoint.
            # Cars still on their last lap are credited with it, arriving in road order.
            fin, fl, el = st.get("finish") or {}, st.get("finish_laps") or {}, st.get("race_elapsed", 0.0)
            ents = []
            lap_s = lambda o: 1.05 * (o.get("best") or 60.0)
            if not flagged:           # endurance, down when the flag was due: it falls when the leader completes the lap it was on
                lead = max((o for o in st["order"] if o.get("status") != "retired"), key=lambda o: o["progress"], default=None)
                to_flag = (int(lead["progress"]) + 1 - lead["progress"]) * lap_s(lead) if lead else 0.0
                total = int(lead["progress"]) + 1 if lead else total
            for o in st["order"]:
                e = dict(o)
                e.pop("status", None)
                if o["car"] in fin:
                    e.update(time=fin[o["car"]], laps=fl.get(o["car"], o["laps"]))
                elif not flagged and o.get("status") != "retired":       # its first crossing once the flag is out
                    laps = max(o["laps"] + 1, math.ceil(round(o["progress"] + to_flag / lap_s(o), 6)))
                    e.update(time=el + (laps - o["progress"]) * lap_s(o), laps=laps)
                elif o.get("status", "track") == "track":
                    left = max(0.0, 1.0 - (o["progress"] - int(o["progress"])))
                    e.update(time=el + left * 1.05 * (o.get("best") or 60.0), laps=o["laps"] + 1)
                else:
                    e.update(time=None)
                ents.append(e)
            rid = slot["race_id"]
            rows = self.score(slot, ents, fastest=(st.get("fastest") or [None])[0], finish_order=fin)
            meta = self.store.load_race(rid, "meta") or {}
            fst = st.get("fastest") or [None, None]
            res = {"race_id": rid, "type": slot["type"], "laps": total, "rows": rows, "name": meta.get("name"),
                   "length_km": meta.get("length_km"), "turns": meta.get("turns"),
                   "fastest": {"car": fst[0], "time": fst[1] if fst[0] else None}, "after_restart": True, "at": round(now), **self.kind(slot)}
            if not self.counts(slot, st.get("t_phase")):
                res.update(rows=[], void=True)
            if getattr(self, "division", None):
                res["division"] = self.division
            self.store.save_race(rid, "results", res)
            self.store.rebuild(SCHED.season_id(rid))
            self.last_results = dict(res, number=self.store.number(rid))
            self.S.event("results", "RESULTS %s: %s wins; points awarded" % (rid, rows[0]["car"] if rows else "nobody"))
            self.phase = "overnight" if self.schedule.is_overnight(now) else "break"
            self.slot, self.revealed = None, None
            sim.phase = self.phase
            return
        if st.get("phase") == "race" and slot and (now < slot["flag_at"] if long_race else down < 600) and st.get("order"):
            self.rejoin = {o["owner"] for o in st["order"]}
            self.slot = slot
            self.revealed = slot["race_id"]
            self.S.set_world(self.make_track(slot))
            sim.timing = self.S.Timing(self.S.L)
            self.quali = st.get("quali", {})
            self.phase, sim.phase, sim.rules = "race", "race", "race"
            self.race_t0 = sim.t - st.get("race_elapsed", 0.0)
            # when lights went out (wall clock): the back-to-back schedule estimates the next qualifying from it
            self.t_phase = st.get("t_phase") or (now - st.get("race_elapsed", 0.0))
            self.finish = st.get("finish", {})
            self.finish_laps = st.get("finish_laps", {})
            self.fastest = tuple(st.get("fastest") or (None, 1e9))
            fe = st.get("flag_elapsed")
            self.flag_t = self.race_t0 + fe if fe is not None else None
            wx = st.get("weather")
            if wx:
                from race.weather import Weather
                sim.weather = Weather.load(wx)
                if sim.adaptive and st.get("surface"):
                    sim.conditions = self.S.DYN.Conditions(self.S.L, wx["seed"])
                    sim.condition_key = self.S.track, wx["seed"]
                    if len(st["surface"]) == len(sim.conditions.cells):
                        sim.conditions.cells = st["surface"]
            self.S.event("info", "Race control: server restarted, the race continues" + (
                " from where it was %d minutes ago" % (down / 60) if long_race and down > 120 else ""))
            return
        if st.get("phase") in ("quali", "grid", "break") and slot and down < 600 and hasattr(self.schedule, "shifted"):
            moved = self.schedule.shifted(slot)  # race control delay: this slot's qualifying runs again, later
            if moved["quali_at"] > now:
                self.reveal(moved)
                self.S.event("info", "Race control: qualifying is delayed to %s" % SCHED.dt.datetime.fromtimestamp(
                    moved["quali_at"], SCHED.TZ).strftime("%H:%M"))
                return
        if st.get("phase") in ("quali", "grid") and slot and down < 600:
            # Use the same deadline for the restart and every client countdown.
            self.reveal(dict(slot, nominal=slot.get("nominal", slot["quali_at"]), quali_at=now + 15.0))
            self.S.event("info", "Race control: server restarted, qualifying restarts in 15 seconds")
            return
        if st.get("phase") in ("quali", "grid", "race") and slot:
            rid = slot["race_id"]
            order = st.get("order") or []
            lead = max((o["laps"] for o in order), default=0)
            if st.get("phase") == "race" and order and lead >= 0.75 * total:
                rows = self.score(slot, [dict(o, time=None) for o in order], fastest=(st.get("fastest") or [None])[0])
                res = {"race_id": rid, "type": slot["type"], "laps": total, "rows": rows, "abandoned": True, "at": round(now), **self.kind(slot)}
            else:
                res = {"race_id": rid, "type": slot["type"], "rows": [], "void": True, "at": round(now), **self.kind(slot)}
            if getattr(self, "division", None):
                res["division"] = self.division
            self.store.save_race(rid, "results", res)
            self.store.rebuild(SCHED.season_id(rid))
            self.S.event("info", "Race control: %s abandoned after a server restart" % rid)
        self.phase = "overnight" if self.schedule.is_overnight(now) else "break"
        self.slot, self.revealed = None, None
        sim.phase = self.phase

    def checkpoint(self):
        """Save the race state now and then, so a quick restart can carry on."""
        now = self.S.SIM.clock()
        if self.phase == "race" and now - getattr(self, "_ck", 0) > 15.0:
            self._ck = now
            self.save()

    def save(self):
        os.makedirs(self.store.dir, exist_ok=True)
        self.S.save_json(os.path.join(self.store.dir, "director.json"), dict(self.state(), saved_at=self.S.SIM.clock()))

    def snapshot(self):
        sim = self.S.SIM
        now = sim.clock()
        lead = max((c.laps for c in sim.cars.values()), default=0)
        nxt = self.slot if self.phase in ("break", "overnight") and self.slot else self.schedule.next_slot(now)
        return {"phase": self.phase, "race_id": self.slot["race_id"] if self.slot else None,
                "type": self.slot["type"] if self.slot else None, "laps_total": self.laps_total,
                "lap": min(lead + 1, self.laps_total) if self.phase == "race" else None,
                **END.details(self.slot),
                **({"flag_by": self.slot["flag_at"]} if self.endurance else {}),
                "quali_ends_at": self.t_phase + self.quali_s if self.phase == "quali" else None,
                "lights_out_at": sim.start_at if self.phase == "grid" else None,
                **({"results_at": self.t_phase, "results_s": self.results_s, "victory": self.victory_lap} if self.phase == "results" else {}),
                "flag": self.flag_t is not None if self.phase == "race" else False,
                **({"flag_car": next(iter(self.finish))} if self.phase == "race" and self.flag_t is not None and self.finish else {}),
                "next": dict({"race_id": nxt["race_id"], "quali_at": nxt["quali_at"], "type": nxt["type"]},
                             **({"hold_until": self.hold_until} if self.hold_until is not None else {}),
                             **({k: self.next_meta[k] for k in ("name", "length_km", "turns")}
                                if self.next_meta and self.next_meta.get("race_id") == nxt["race_id"] else {})) if nxt else None,
                "results": self.last_results if self.phase in ("results", "break") else None}
