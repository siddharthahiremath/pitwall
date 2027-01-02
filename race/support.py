"""F2 and F3 each run a separate grid with their own results. F2 keeps the Race B paths.
The endurance special runs the same way, one such server for each division (race/endurance.py): last paragraph.

It runs in its own process (server.py in support mode, started and watched by the race server, like practice),
on the same track, with the same weather, at the same time as the Grand Prix: lights out on the same second.

    race server, start_quali: writes DATA_DIR/support/job.json with stage "quali" (the division's teams, their
        setups, when the session started, weather) and copies each team's script to DATA_DIR/support/bots/<team>.py
    support server: sees the new job, loads the track and runs the division's own qualifying. The flag falls with
        the Grand Prix's. The race server reads the times when both are done (server.py division_times).
    race server, form_grid: writes the next job (the line-up in qualifying order, lights-out time)
    support server: puts the same cars on the grid, races, classifies, then empties the track and waits.

The first weekend has no divisions yet: one shared qualifying seeds them, and the first job is the grid.

Results and standings go to DATA_DIR/support/{races,seasons,history}, the same files as the Grand Prix's, so the
race server serves them with a plain Store. A quick restart of either server mid-race carries on (live.json +
director.json, as for the Grand Prix).

An endurance server (END.MODE) gets a single job, straight for the grid: its bots choose their setups there. It has its own
track, weather and times, carries on after any outage and is stopped when its race is over (`over`: that job's id).
"""
import os

from race import endurance as END
from race.director import DIVISION_QUALI_WAIT_S, LIGHTS_S, QUALI_RUNOFF_S, Director

NAME = os.environ.get("PITWALL_TIER", "F2")
SERIES = {"F1": "grand_prix", "F3": "f3"}.get(NAME, "race_b")
JOB = "job.json"
CALL = "call.json"      # {"job": id}: the race server wants that race classified now
QUALI_JOB_MAX_S = QUALI_RUNOFF_S + DIVISION_QUALI_WAIT_S + 60.0   # after the flag: give up waiting for the grid


class NoSchedule:
    """Race B has no schedule of its own: the race server hands it each race."""
    def next_slot(self, now):
        return None

    def is_overnight(self, now):
        return False

    def day(self, date=None):
        return []


class SupportDirector(Director):
    def __init__(self, S, data_dir, main_dir, **kw):
        super().__init__(S, data_dir, schedule=NoSchedule(), **kw)
        self.division = NAME
        self.main_dir = main_dir           # the race server's data: pregenerated tracks, manual setups
        self.phase = "break"
        self.rejoin_until = 0.0
        self.absent = []                   # after a restart: the last saved order, until every team is back
        self.job = None                    # the race we are running (or ran last)
        self.over = None                   # the job whose session has ended: nothing more to run for it
        self.lineup = []                   # teams in qualifying order
        self.quali_done = False            # no lap that counts is running any more
        self.no_setup = set()              # cars the race server had no setup for: their bot's setup() answers here

    # tracks and setups are the race server's
    def track_dir(self):
        return self.main_dir

    def can_join(self, owner=None):
        return owner is not None and (owner in self.lineup or owner in getattr(self, "rejoin", ())) \
            and self.phase in ("quali", "grid", "race")

    def apply_setup(self, c):
        """The setup the race server sent (setups are locked from qualifying on). A team whose bot wasn't up there yet,
        e.g. a new one, has none: use its locked manual setup or what its bot's setup() answers here."""
        from race import setup as SETUP
        if c.api < 2:
            return
        want = ((self.job or {}).get("setups") or {}).get(c.name)
        if want is None:
            return super().apply_setup(c)
        lv, err = SETUP.validate(want)
        c.apply_setup(lv or SETUP.NEUTRAL)

    def setup_open(self, owner):
        return self.phase in ("quali", "grid") and any(name.split("#")[0] == owner for name in self.no_setup)

    def late_setups(self):
        """Apply each missing setup once, when that bot's answer arrives."""
        for name in list(self.no_setup):
            c = self.S.SIM.cars.get(name) or self.garage.get(name)
            if c is not None and c.api >= 2 and (getattr(getattr(c.worker, "host", None), "setups", None) or {}).get(name):
                self.apply_setup(c)
                self.no_setup.discard(name)

    def wake_bots(self):
        pass

    # ---------------- a new job ----------------
    def load_job(self, job, phase):
        """Take the race server's job: its line-up, track and weather. Cars that just qualified here stay, with
        their bots running, as they do in the Grand Prix; anything else on track goes."""
        S, sim = self.S, self.S.SIM
        self.rejoin_until = 0.0
        slot = dict(job["slot"])
        stay = self.phase == "quali" and phase == "grid" and self.slot and self.slot["race_id"] == slot["race_id"]
        if not stay:
            S.RELIEF.finish()         # straight from an endurance race into the next session
        self.job = job
        self.lineup = list(job["lineup"])
        self.slot = slot
        self.revealed = self.announced = slot["race_id"]
        self.laps_total = int(job.get("laps") or self.laps_total)
        self.meta = dict(job.get("meta") or {})
        self.store.save_race(slot["race_id"], "meta", self.meta)
        trk = None if stay else self.make_track(slot)
        with sim.lock:
            sim.cars.update(self.garage)
            self.garage = {}
            for c in list(sim.cars.values()):
                if stay and c.owner in self.lineup:
                    continue
                sim.cars.pop(c.name, None)
                try:
                    c.worker.stop()
                except Exception:
                    pass
            if trk is not None:
                S.set_world(trk)
                sim.timing = S.Timing(S.L)
            sim.rules = "race"
            # before sim.phase: the sim turns the lights out as soon as it sees a grid whose start time has passed
            sim.start_at = 0.0 if phase == "quali" else self.lights_out(job)
            sim.phase = phase
            wx = job.get("weather")
            sim.weather = None
            if wx:
                from race.weather import Weather
                sim.weather = Weather.load(wx)
            sim.sc_on, sim.sc, sim.spins, sim.sc_last_end_lap, sim.drs_from_lap = False, {}, [], -99, 0
            self.quali = dict(job.get("quali") or {})
            self.lap_bad, self.quali_end, self.quali_done = {}, None, False
            self.no_setup = {"%s#%d" % (owner, n + 1) for owner in self.lineup for n in range(S.CARS_PER_PLAYER)} \
                - set(job.get("setups") or {}) if phase == "quali" or END.MODE else set()
            self.phase = phase
            self.t_phase = sim.clock()
            self.finish, self.finish_laps, self.flag_t, self.race_t0 = {}, {}, None, None
            self.fastest = (None, 1e9)
            self.down = 0.0
        for owner in self.lineup:
            path = os.path.join(S.BOT_DIR, owner + ".py")
            if os.path.exists(path):
                sim.add_team(owner, path)

    def lights_out(self, job):
        """With the Grand Prix; a late start, e.g. after a restart, still gets a proper grid."""
        if job["slot"].get("event"):
            return job["slot"]["start_at"]
        return max(float(job.get("start_at") or 0), self.S.SIM.clock() + 20.0 + LIGHTS_S)

    def start_quali_job(self, job):
        """This division's own qualifying, over the same 15 minutes as the Grand Prix's."""
        S, sim = self.S, self.S.SIM
        self.load_job(job, "quali")
        with sim.lock:
            self.t_phase = float(job["t_phase"])       # the flag falls at the same moment in every division
            self.quali_s = float(job["quali_s"])
            self.line_up_quali()
        S.event("quali", "%s QUALIFYING %s: %d teams, each team's #1 car sets its team's grid slot" % (
            NAME, self.slot["race_id"], len(self.lineup)))
        self.save()

    def start_job(self, job):
        """The race server formed its grid: race this division's teams, now, on the same track."""
        if job.get("stage") == "quali":
            return self.start_quali_job(job)
        S, sim = self.S, self.S.SIM
        self.load_job(job, "grid")
        slot = self.slot
        with sim.lock:
            order = []
            for owner in self.lineup:
                order += sim.team(owner)
            for c in order:
                if not c.setup:                # the cars that qualified here keep theirs
                    self.apply_setup(c)
            sim.form_grid(order, order=order, times=self.quali)
            sim.start_at = self.lights_out(job)
            for c in order:
                c.soc = c.ers_cap
            self.seen_laps = {c.id: c.laps for c in sim.cars.values()}
        self.store.save_race(slot["race_id"], "quali", {
            "race_id": slot["race_id"], "times": self.quali, "endurance": bool(END.MODE), **END.details(slot),
            "grid": [{"pos": i + 1, "car": c.name, "owner": c.owner} for i, c in enumerate(order)]})
        S.event("grid", "%s %s: %d teams race alongside the Grand Prix" % (NAME.upper(), slot["race_id"], len(self.lineup)) if not END.MODE else
                "%s ENDURANCE RACE %s: %d teams, %g hours. A new script takes over a car at its next pit stop" % (
                    NAME, slot.get("event", slot["race_id"]), len(self.lineup), END.hours(slot)))
        self.save()

    def call_race(self):
        """The next session is due: classify the race as it stands."""
        self.S.event("flag", "CHEQUERED FLAG: %s is called, the next session is starting" % NAME)
        self.results()

    def check_call(self, call):
        """Has the race server called this race? (An old call names another job.)"""
        if self.phase == "race" and self.job and (call or {}).get("job") == self.job.get("id"):
            self.call_race()

    def late_join(self, owner, path):
        """A team whose script showed up after the grid formed (or a restart): onto the back of the grid or the track."""
        sim = self.S.SIM
        cars = sim.add_team(owner, path)
        if not cars:
            return
        for c in cars:
            self.apply_setup(c)
        if self.phase == "quali":
            with sim.lock:
                for c in cars:
                    if c.num != 1:
                        self.garage[c.name] = sim.cars.pop(c.name)
        if self.phase == "grid":
            with sim.lock:
                order = sorted(sim.cars.values(), key=lambda c: (self.lineup.index(c.owner) if c.owner in self.lineup else 99, c.num))
                start = sim.start_at
                sim.form_grid(order, order=order, times=self.quali)
                sim.start_at = start
                for c in order:
                    c.soc = c.ers_cap
                self.seen_laps = {c.id: c.laps for c in sim.cars.values()}

    # ---------------- the clock ----------------
    def update(self):
        S, sim = self.S, self.S.SIM
        now = sim.clock()
        if self.phase in ("quali", "grid", "race"):
            for c in list(sim.cars.values()):
                if c.ers_cap <= 0.0 and c.api >= 2:
                    self.apply_setup(c)
        if self.phase == "quali":
            self.late_setups()
            self.quali_done = self.quali_over()       # the race server collects the times, then sends the grid
            if not self.quali_done:
                return
            if now - self.t_phase > self.quali_s + QUALI_JOB_MAX_S:
                self.to_break()                       # no grid came: the race server restarted or called it off
        elif self.phase == "grid":
            if sim.phase != "race":
                self.late_setups()                    # endurance: the bots' setup() answers come in on the grid
            else:
                self.phase = "race"
                self.race_t0 = sim.t
                self.t_phase = now
                self.save()
        elif self.phase == "race":
            if self.close_event(now):
                return
            # The simulator starts before the script scanner. Do not replace a valid checkpoint
            # or classify an empty field while the restored teams are still joining.
            if now < self.rejoin_until and self.rejoin - {c.owner for c in sim.cars.values()}:
                return
            self.rejoin_until, self.absent = 0.0, []
            from race.director import RACE_RUNOFF_S
            if self.flag_t is None and self.time_up(RACE_RUNOFF_S):
                self.flag_t = sim.t - RACE_RUNOFF_S - 1
                S.event("flag", "CHEQUERED FLAG: the race is over (time limit)")
            self.checkpoint()
            if self.flag_t is not None:
                live = [c for c in sim.cars.values() if c.name not in self.finish and c.status != "retired"]
                if (sim.cars and not live) or sim.t - self.flag_t > RACE_RUNOFF_S:
                    self.results()
            elif not self.timed_event and not sim.cars and now - self.t_phase > 60:
                self.results()                   # nobody's left (every script gone)
        elif self.phase == "results":
            if now >= self.t_phase + self.results_s:
                self.to_break()

    def kind(self, slot):
        return dict(super().kind(slot), series=SERIES)

    def to_break(self):
        """Empty the track: the teams go back to the Grand Prix at the next qualifying."""
        S, sim = self.S, self.S.SIM
        with sim.lock:
            cars = list(sim.cars.values())
            sim.cars.clear()
        for c in cars:
            try:
                c.worker.stop()
            except Exception:
                pass
        with S.HOSTS_LOCK:
            hosts = list(S.HOSTS.items())
            S.HOSTS.clear()
        for _, h in hosts:
            try:
                h.kill()
            except Exception:
                pass
        S.RELIEF.finish()
        for owner in self.lineup:
            try:
                os.remove(os.path.join(S.BOT_DIR, owner + ".py"))
            except OSError:
                pass
        self.phase = "break"
        self.over = (self.job or {}).get("id")
        self.t_phase = sim.clock()
        sim.phase = "break"
        sim.weather = None
        self.lineup = []
        self.rejoin = set()
        self.save()

    # ---------------- persistence + clients ----------------
    def state(self):
        st = super().state()
        st["job_id"] = (self.job or {}).get("id")
        if self.phase == "race":           # stopped again while teams were still coming back: the race still has them
            st["order"] += [o for o in self.absent if o["car"] not in self.S.SIM.cars]
        return st

    def stale(self, job, now):
        """A job this server didn't get to in time: its race isn't started any more."""
        if END.is_one(job["slot"]):        # without a flag time: a race of the version before the 24-hour one
            return "flag_at" not in job["slot"] or END.too_late(job["slot"], now)
        return now - job.get("created", 0) >= 1800

    def restore(self, st, job):
        """After a restart: the job we were on, if it is still this one."""
        if END.MODE and st and job and st.get("phase") == "race" and st.get("job_id") != job.get("id"):
            if job["slot"].get("event"):
                return  # an obsolete daily checkpoint must not replace this event's grid
            # Down across the flag, and the race server has handed out the next race already: classify the last one first.
            return super().restore(st)
        if not st or not job or st.get("job_id") != job.get("id"):
            return
        self.job = job
        self.lineup = list(job.get("lineup") or [])
        self.meta = dict(job.get("meta") or {})
        if st.get("phase") in ("quali", "grid") and not (END.is_one(job["slot"]) and self.stale(job, self.S.SIM.clock())):
            self.start_job(job)             # the same session again, flag or lights out with the Grand Prix if it still can
            if st["phase"] == "quali":
                self.quali = dict(st.get("quali") or {})
            return
        super().restore(st)
        if self.phase == "race":
            self.rejoin_until = self.S.SIM.clock() + 60.0
            self.absent = list(st["order"])
        if self.phase != "race":            # abandoned or classified: nothing more to run for this job
            self.over = job.get("id")
            self.lineup = []
            self.phase = "break"
            self.S.SIM.phase = "break"

    def snapshot(self):
        out = super().snapshot()
        out["series"] = SERIES
        out["name"] = NAME
        out["next"] = None
        out["track"] = (self.meta or {}).get("name") if getattr(self, "meta", None) else None
        out["teams"] = list(self.lineup)
        return out
