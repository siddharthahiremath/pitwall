"""24 Hours of Pitwalls, a single New Year's race with its own qualifying.

The circuit and grid are prepared on Dec 31 Pacific. The event runs for all of Jan 1, 2027.
Its race ID and deadlines are independent of the accelerated calendar used by the regular race queue.

F1, F2 and F3 each run their own, in a copy of this server at low priority (race/support.py, like the normal F2 and F3 races),
with its own bot processes and bot memory. The regular queue waits for the event to finish.
  grid        each division qualifies on this circuit with its #1 cars. Late entries go to the back
  points      x 20 in the January standings; a car is classified from 70% of the winner’s laps
  fuel        a tank doesn't last: the crew refuels at every stop, which takes time
  scripts     a new script is a new driver: it takes over a car at that car's next pit stop (race/relief.py)
  restarts    the race carries on from where it was after any outage, as after a red flag. If the server was down for more
              than half of the race it counts for nothing (COUNTS_FROM)

The race server's Organiser prepares the event and hands every division its job. A division's results are added to that
division's own races by the server that keeps them (collect), so they count in its standings, once.
A slot of this kind carries {"endurance": True}. PITWALL_ENDURANCE=0 turns the whole thing off.
"""
import datetime as dt
import os
import shutil
import subprocess
import sys
import time

from race import schedule as SCHED
from race.store import Store, _read, _write

ON = os.environ.get("PITWALL_ENDURANCE", "1") != "0"
MODE = os.environ.get("PITWALL_ENDURANCE_MODE") == "1"         # this process races one division of it
DEMO = os.environ.get("PITWALL_DEMO_ENDURANCE") == "1"         # one local rehearsal, in a separate data directory
TITLE = "24 Hours of Pitwalls"
DAY = dt.date(2027, 1, 1)
START_AT = SCHED._local(DAY, (0, 0)).timestamp()
SECONDS = 24 * 3600
FLAG_AT = START_AT + SECONDS
RACE_ID = DAY.isoformat() + "-0000"
POINTS_X = 20                    # fixed: an old host may still set PITWALL_ENDURANCE_POINTS
TIERS = tuple(t for t in (1, 2, 3) if str(t) in os.environ.get("PITWALL_ENDURANCE_DIVISIONS", "1,2,3"))   # which divisions run one
NICE = int(os.environ.get("PITWALL_ENDURANCE_NICE", "10"))     # its servers and bots give way to the normal races
CLASSIFIED = 0.7                 # share of the winner's distance that counts as a finish
COUNTS_FROM = 0.5                # share of the race the server must have been up for the result to count
PAUSE_S = 60 * 60.0
REVEAL_S = 30 * 60.0
QUALI_BEFORE_S = 25 * 60.0
QUALI_S = 15 * 60.0
GRID_S = 45.0 if DEMO else 5 * 60.0      # the line-up is fixed and the cars are on the grid this long before lights out
PREP_S = PAUSE_S               # the track is built (in its own process) this long before
PACE_S_KM = 15.0                 # the winner's seconds per km before any race has been run
TANK_KG = 110.0
KG_PER_M = 0.00034               # 0.34 kg per km of track distance for this event
DRY_PENALTY_S = 30.0
REFUEL_KG_S = 8.0                # the hose
DRIVER_CHANGE_S = 12.0           # a stop with a driver change lasts at least this long


def laps_left(car, length):
    return car.fuel / (length * KG_PER_M)


def refuel_need(car, laps, length):
    """Freeze the target on arrival. Never drain a tank to meet a lower target."""
    if car.finished():
        return 0.0
    need = max(1, laps - car.laps) * length * KG_PER_M
    target = car.fuel_plan if car.fuel_plan is not None else min(TANK_KG, need * 1.03 + 1)
    return max(0.0, target - car.fuel)


def is_one(slot):
    return bool(slot and slot.get("endurance"))


def laps_for(km, pace, seconds=SECONDS):
    """Laps the race's duration gives at `pace` (s per km of race distance): a first estimate, the race corrects it."""
    return max(1, round(seconds / ((pace or PACE_S_KM) * max(km, 0.1))))


def slot_for(rid, day, start, flag):
    return {"race_id": rid, "day": day.isoformat(), "type": SCHED.TYPES[SCHED.seed_for("endurance-" + rid) % len(SCHED.TYPES)],
            "classic": False, "endurance": True, "quali_at": start, "start_at": start, "flag_at": flag}


def event_slot():
    slot = dict(slot_for(RACE_ID, DAY, START_AT, FLAG_AT), event=TITLE)
    if not DEMO:
        q = START_AT - QUALI_BEFORE_S
        slot.update(pause_at=START_AT - PAUSE_S, quali_at=q, quali_ends_at=q + QUALI_S, grid_at=START_AT - GRID_S)
    return slot


def hours(slot):
    return (slot["flag_at"] - slot["start_at"]) / 3600


def details(slot):
    if not is_one(slot):
        return {}
    out = {"endurance": True, "points_x": POINTS_X}
    if "flag_at" in slot:
        out["hours"] = hours(slot)
    if slot.get("event"):
        out.update(event=slot["event"], start_at=slot["start_at"], flag_at=slot["flag_at"])
        if "grid_at" in slot:
            out["grid_at"] = slot["grid_at"]
    return out


def too_late(slot, now):
    """A grid job can recover from an outage for up to an eighth of the race. Running races resume until the flag."""
    return now > slot["start_at"] + (slot["flag_at"] - slot["start_at"]) / 8


def collect(store, src):
    """Add the races an endurance server has finished (`src`: its data folder) to their division's own races, and count them.
    Called by the only process that writes `store`. Safe to repeat after a crash at any point: a race that is there already
    keeps its result, and standings are always worked out from the results."""
    out = []
    folder = os.path.join(src, "races")
    for rid in sorted(os.listdir(folder)) if os.path.isdir(folder) else ():
        d = os.path.join(folder, rid)
        if not os.path.exists(os.path.join(d, "results.json")):
            continue
        for name in ("meta", "quali", "results"):       # results last: they are what makes it a finished race
            obj = _read(os.path.join(d, name + ".json"))
            if obj is not None and store.load_race(rid, name) is None:
                store.save_race(rid, name, obj)
        result = store.load_race(rid, "results")
        if result:
            store.rebuild(result["season"])
        shutil.rmtree(d, ignore_errors=True)
        out.append(rid)
    return out


class Organiser:
    """One transition from a scheduled slot to a fixed grid. No successor, even after a restart."""
    def __init__(self, S, children):
        self.S = S
        self.children = {t: c for t, c in children.items() if t in TIERS}
        self.dir = os.path.join(S.DATA_DIR, "endurance")
        # Never resume the old recurring calendar or a local rehearsal as the special.
        key = "rehearsal" if DEMO else RACE_ID
        self.st = _read(self.file) or {}
        if self.st.get("event_id") != key:
            self.st = {"event_id": key, "race": None, "next": None}
        # A completed division needn't boot again just to tell us that it finished.
        for tier, child in self.children.items():
            if self.st["race"] and self.job(tier) and self.has_result(tier):
                child.live["over"] = self.job(tier)

    def has_result(self, tier):
        rid = self.st["race"]["race_id"]
        store = self.S.SIM.director.store if tier == 1 else self.S.support_store(self.S.F2 if tier == 2 else self.S.F3)
        return any(s.load_race(rid, "results") is not None for s in (store, Store(self.children[tier].dir)))

    @property
    def file(self):
        return os.path.join(self.dir, "state.json")

    def save(self):
        _write(self.file, self.st)

    # ---------------- the race that is on ----------------
    def job(self, tier):
        return ((self.st["race"] or self.st.get("qualifying") or {}).get("jobs") or {}).get(str(tier))

    def wanted(self, tier):
        """Does this division's server have a race to run? (It is stopped in between: memory is the hosting bill.)"""
        job = self.job(tier)
        return ON and bool(job) and self.children[tier].live.get("over") != job

    def ready(self, tier):
        """send_job is optimistic. Wait for the child's first report with cars before sending viewers."""
        live = self.children[tier].live
        return (self.wanted(tier) and live.get("job") == self.job(tier)
                and live.get("phase") in ("quali", "grid", "race") and bool(live.get("cars")))

    def racing(self, user):
        """The division whose endurance race this team is in right now, or None."""
        if self.st["race"] and self.S.SIM.clock() >= self.st["race"]["flag_at"]:
            return None
        for tier, owners in ((self.st["race"] or {}).get("lineups") or {}).items():
            tier = int(tier)
            if user in owners and tier in self.children and self.wanted(tier):
                live = self.children[tier].live         # just restarted, nothing heard yet: the race is on
                return tier if live.get("job") != self.job(tier) or live.get("phase") in ("grid", "race") else None
        return None

    def hand_in(self, user, code):
        """A script the team uploaded: it waits in the endurance race's garage too. -> is the team in that race?"""
        tier = self.racing(user)
        if tier is not None:
            self.S.write_script(self.children[tier].bots, user, code)
        elif self.st.get("qualifying"):
            for group, owners in self.st["qualifying"]["lineups"].items():
                if user in owners:
                    self.S.write_script(self.children[int(group)].bots, user, code)
        return tier is not None

    def waiting(self, user):
        """Is a script of this team waiting for one of its cars to stop? Only ever told to the team itself."""
        tier = self.racing(user)
        if tier is None:
            return False
        live = self.children[tier].live
        if user in (live.get("waiting") or ()):
            return True
        try:                                            # handed in since that server was last asked
            return os.path.getmtime(os.path.join(self.children[tier].bots, user + ".py")) > live.get("at", 0) - 1.5 \
                and live.get("job") == self.job(tier)
        except OSError:
            return False

    # ---------------- preparing the event ----------------
    def tick(self, now):
        if not ON:
            return
        if 1 in self.children:
            for rid in collect(self.S.SIM.director.store, self.children[1].dir):       # F2's and F3's servers fetch their own
                rows = (self.S.SIM.director.store.load_race(rid, "results") or {}).get("rows")
                self.S.event("info", "ENDURANCE RACE %s: %s" % (rid, "%s wins F1" % rows[0]["car"] if rows else "it doesn't count"))
        if self.st["race"] is not None:
            return
        nxt = self.st["next"]
        if nxt is None:
            if not DEMO and not START_AT - PREP_S <= now < START_AT:
                return
            nxt = event_slot()
            if DEMO:
                nxt["race_id"] = dt.datetime.fromtimestamp(now, SCHED.TZ).strftime("%Y-%m-%d-%H%M%S")
            self.build_track(nxt)
            now = self.S.SIM.clock()
            if DEMO:
                start = now + GRID_S
                duration = max(0.05, float(os.environ.get("PITWALL_ENDURANCE_HOURS", "0.2"))) * 3600
                nxt.update(day=SCHED.local_date(start).isoformat(), quali_at=start, start_at=start, flag_at=start + duration)
            self.st["next"] = nxt
            self.save()
        if not DEMO and "quali_ends_at" not in nxt:  # prepared by the previous server version
            nxt.update(event_slot())
        if now >= nxt["start_at"]:       # never open a fresh grid after lights out
            if self.st.pop("qualifying", None):
                self.save()
            return
        if not nxt.get("name") and now >= nxt["start_at"] - REVEAL_S:
            self.reveal(nxt)
            now = self.S.SIM.clock()     # a fallback track build can take time
        if nxt["start_at"] - GRID_S <= now < nxt["start_at"]:
            self.start(nxt)
        elif not DEMO and not self.st.get("qualifying") and nxt["quali_at"] <= now < nxt["quali_ends_at"]:
            self.start(nxt, qualifying=True)

    def build_track(self, slot):
        """In its own process: working out a circuit would hold up the race this server is running."""
        try:
            subprocess.run(["nice", "-n", "15", sys.executable, "-m", "trackgen.pregen", slot["race_id"], slot["type"]],
                           cwd=self.S.ROOT, env=dict(os.environ, PITWALL_DATA=self.S.DATA_DIR), stdout=subprocess.DEVNULL, timeout=1200)
        except Exception:
            self.S.traceback.print_exc()        # reveal() builds it here, without the test drives

    def reveal(self, slot):
        from trackgen import pregen
        d = self.S.SIM.director
        trk = d.make_track(slot)
        if trk.id != "classic":
            pregen.save(trk, pregen.path_for(self.S.DATA_DIR, slot["race_id"]))     # with its surroundings: what the divisions race on
        pace = d.pace_s_km or (d.schedule.pace() if hasattr(d.schedule, "pace") else None)
        meta = d.publish(slot, trk, laps_for(trk.length / 1000, pace, slot["flag_at"] - slot["start_at"]))
        slot.update(name=meta["name"], laps=meta["laps"], boxes=trk.max_boxes)
        self.save()
        self.S.event("track", "%s at %s, %.2f km. Lights out at %s Pacific, %g hours, points x%d" % (
            slot["event"], meta["name"], meta["length_km"],
            dt.datetime.fromtimestamp(slot["start_at"], SCHED.TZ).strftime("%H:%M"), hours(slot), POINTS_X))

    def entrants(self):
        """Every team with a script that may race: {team: its newest script, also when that still waits for the next break}."""
        S, out = self.S, {}
        for folder in (S.BOT_DIR, S.QUEUE_DIR):
            for fn in sorted(os.listdir(folder)) if os.path.isdir(folder) else ():
                if fn.endswith(".py") and fn[:-3] in S.ACCOUNTS and not S.benched(fn[:-3]):
                    out[fn[:-3]] = os.path.join(folder, fn)
        return out

    def grid_order(self, session, tier, eligible):
        """Use only this division's saved flying laps. Insertion order breaks ties."""
        group = str(tier)
        entered = [o for o in session["lineups"].get(group, []) if o in eligible]
        saved = _read(os.path.join(self.children[tier].dir, "director.json")) or {}
        times = {}
        if saved.get("job_id") and saved["job_id"] == session["jobs"].get(group):
            times = {k: t for k, t in (saved.get("quali") or {}).items()
                     if k.endswith("#1") and k[:-2] in entered and 0 < t < float("inf")}
        timed = [k[:-2] for k in sorted(times, key=times.get)]
        return timed + [o for o in entered if o not in timed] + [o for o in eligible if o not in entered], times

    def start(self, slot, qualifying=False):
        """Issue distinct qualifying and grid jobs. A restart never repeats a completed stage."""
        from race.director import RACE_TEAMS
        from race.weather import Weather
        S, d = self.S, self.S.SIM.director
        scripts = self.entrants()
        # A stable order for untimed entries, independent of regular results.
        order = sorted(scripts, key=lambda o: ((S.ACCOUNTS.get(o) or {}).get("created") or 0, o))
        levels = (S.load_json(os.path.join(S.DATA_DIR, "divisions.json"), {}).get("teams") or {}) if S.SUPPORT_ON else {}
        if not levels:                                  # no divisions (yet): the same split as the first qualifying makes
            levels = {o: min(3, 1 + i // RACE_TEAMS) for i, o in enumerate(order)}
        session = self.st.get("qualifying")
        if session:
            levels.update({o: int(group) for group, owners in session["lineups"].items() for o in owners})
        wx = Weather(SCHED.seed_for("wx-" + slot["race_id"]), length_s=slot["flag_at"] - slot["start_at"],
                     chance=d.rain_chance, cells=d.weather_cells)
        meta = {k: v for k, v in (d.store.load_race(slot["race_id"], "meta") or {}).items() if k != "outline"}
        jobs, lineups, times = {}, {}, {}
        for tier in self.children:
            owners = [o for o in order if levels.get(o, 3) == tier]
            if session:
                owners, times[tier] = self.grid_order(session, tier, owners)
            owners = owners[:slot.get("boxes") or None]
            if owners:
                lineups[str(tier)] = owners
        slot["tiers"] = sorted(map(int, lineups))
        for tier in slot["tiers"]:
            owners = lineups[str(tier)]
            manual = {o: S.load_json(os.path.join(S.DATA_DIR, "setups", o + ".json"), {}) for o in owners}
            jobs[str(tier)] = S.send_job(self.children[tier], {o: scripts[o] for o in owners}, {
                "id": "%s-F%d" % (slot["race_id"], tier) + ("-quali" if qualifying else ""),
                "stage": "quali" if qualifying else "grid", "slot": slot, "laps": slot.get("laps"),
                "t_phase": slot["quali_at"], "quali_s": QUALI_S,
                "start_at": slot["start_at"], "meta": meta, "quali": times.get(tier, {}),
                "setups": {"%s#%d" % (o, n + 1): m["levels"] for o, m in manual.items() if m.get("locked") and m.get("levels")
                           for n in range(S.CARS_PER_PLAYER)},      # the others' bots choose theirs on the grid
                "weather": wx.dump()})
        if qualifying:
            self.st["qualifying"] = dict(slot, jobs=jobs, lineups=lineups)
            self.save()
            return
        # An empty grid is final too. A late upload can't change the entry list.
        self.st.update(race=dict(slot, jobs=jobs, lineups=lineups), next=None)
        self.st.pop("qualifying", None)
        self.save()
        S.event("info", "%s: grid locked. The flag falls at %s Pacific." % (
            TITLE, dt.datetime.fromtimestamp(slot["flag_at"], SCHED.TZ).strftime("%b %d %H:%M")) if jobs else
            "%s: no eligible teams at grid lock." % TITLE)

    def run(self):
        while True:
            try:
                if not self.S.FROZEN.is_set():
                    self.tick(self.S.SIM.clock())
            except Exception:
                self.S.traceback.print_exc()
            time.sleep(2)

    # ---------------- for the site ----------------
    def upcoming(self, now):
        if not ON or self.st["race"] or not self.children:
            return None
        start = (self.st["next"] or {}).get("start_at", None if DEMO else START_AT)
        return start if start and now < start else None

    def public(self, now):
        """At most one card. Never advertise a missed start or an empty grid."""
        if not ON:
            return []
        r = self.st["race"]
        live = [t for t in self.children if self.wanted(t)]
        if r is None and live and self.st.get("qualifying"):
            r = self.st["qualifying"]
            state = "live"
        elif r is None:
            if not self.upcoming(now):
                return []
            r = self.st["next"] or event_slot()
            state = "next"
        elif now >= r["flag_at"] + 2 * 86400:
            return []
        elif live and now >= r["flag_at"]:
            # The divisions can stay online to show results before shutting down.
            state = "done" if all(self.has_result(t) for t in live) else "finalizing"
            live = []
        elif live:
            state = "live"
        elif any(self.has_result(t) for t in self.children if self.job(t)):
            state = "done"
        else:
            return []
        row = {k: r[k] for k in ("event", "race_id", "start_at", "flag_at")}
        row.update(state=state, hours=hours(r), points_x=POINTS_X, reveal_at=r["start_at"] - REVEAL_S,
                   grid_at=r["start_at"] - GRID_S, refuel_kg_s=REFUEL_KG_S)
        if "pause_at" in r:
            row.update({k: r[k] for k in ("pause_at", "quali_at", "quali_ends_at")})
        if r.get("name"):
            meta = self.S.SIM.director.store.load_race(r["race_id"], "meta") or {}
            row.update({k: meta[k] for k in ("name", "type", "length_km", "turns", "laps", "outline") if k in meta})
        if live:
            row["teams"] = {o: t for t in live for o in r["lineups"][str(t)]}
            row["divisions"] = [dict({"name": c.name, "url": c.url, "ready": self.ready(t)},
                                     **{k: c.live.get(k) for k in ("phase", "lap", "laps_total", "leader", "flag")})
                                for t, c in self.children.items() if t in live]
        return [row]
