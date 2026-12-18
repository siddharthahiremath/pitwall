"""Time trial: one track per type (power, technical, flowing) for a week, Monday to Monday in Pacific time.
A team's script drives it alone (sandboxed, like any bot) for an out lap and LAPS timed laps; the fastest valid
lap goes on that week's board. A new week brings new tracks and an empty board (old weeks stay readable).

    python3 -m race.timetrial run <week> <type> <owner> <script>   (the race server runs these in a subprocess,
    python3 -m race.timetrial tracks <week>                          with PITWALL_DATA = DATA_DIR/timetrial)
Prints one JSON line: {"time": best lap or None, "laps": [...], "error": ...}.
"""
import datetime as dt
import json
import os
import re
import sys
import time

from race.schedule import TZ, seed_for

TYPES = ("power", "technical", "flowing")
LAPS = 3                  # timed laps after the out lap
LAP_MAX_S = 150.0         # sim seconds a lap may take before the run gives up
WEEK_RE = re.compile(r"^\d{4}-W\d{2}$")


def week_of(t):
    """'2026-W51': the ISO week (Monday start) in Pacific time."""
    y, w, _ = dt.datetime.fromtimestamp(t, TZ).isocalendar()
    return "%d-W%02d" % (y, w)


def resets_at(t):
    """Epoch of the next Monday 00:00 Pacific: the board and tracks change then."""
    d = dt.datetime.fromtimestamp(t, TZ).date()
    nxt = d + dt.timedelta(days=7 - d.weekday())
    return dt.datetime(nxt.year, nxt.month, nxt.day, tzinfo=TZ).timestamp()


def track_path(tt_dir, week, ttype):
    return os.path.join(tt_dir, "tracks", "%s-%s.json" % (week, ttype))


def track_for(tt_dir, week, ttype):
    """The week's track of this type: built once (secret seed, drive-checked like a Grand Prix's), then read from disk."""
    from trackgen import pregen
    from trackgen.drivability import drive
    from trackgen.generator import generate
    p = track_path(tt_dir, week, ttype)
    if os.path.exists(p):
        return pregen.load(p)
    t = generate(seed_for("timetrial-%s-%s" % (week, ttype)), ttype,
                 drive_check=lambda t: drive(t)["ok"] and drive(t, "examples/v2_template.py")["ok"])
    pregen.save(t, p)
    return t


def track_info(tt_dir, week, ttype):
    """{name, length_km, turns, outline} of a track that was already built, else None (cheap: no generation)."""
    try:
        with open(track_path(tt_dir, week, ttype)) as f:
            j = json.load(f)
        pts, stats = j["pts"], (j.get("meta") or {}).get("stats") or {}
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return {"name": j["meta"].get("name"), "length_km": round((stats.get("length") or 0) / 1000, 2), "turns": stats.get("corners"),
            "outline": [[round(p[0]), round(p[1])] for p in pts[::max(1, len(pts) // 180)]]}


def board_path(tt_dir, week):
    return os.path.join(tt_dir, "boards", week + ".json")


def load_board(tt_dir, week):
    try:
        with open(board_path(tt_dir, week)) as f:
            b = json.load(f)
        return b if isinstance(b, dict) else {}
    except (OSError, ValueError):
        return {}


def record(tt_dir, week, ttype, owner, lap, at=None, ghost=None):
    """Keep `lap` if it is the team's best on this track this week. -> True when it improved."""
    b = load_board(tt_dir, week)
    row = b.setdefault(ttype, {}).get(owner)
    if row and row.get("time") is not None and row["time"] <= lap:
        return False
    b[ttype][owner] = {"time": round(lap, 3), "at": at if at is not None else time.time()}
    # Keep only the winning trace, atomically with the times. Ties go to the first setter.
    leader = ranked(b, ttype)[0]["team"]
    if leader == owner:
        for entry in b[ttype].values():
            entry.pop("ghost", None)
        if ghost:
            b[ttype][owner]["ghost"] = ghost
    p = board_path(tt_dir, week)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + ".tmp", "w") as f:
        json.dump(b, f)
    os.replace(p + ".tmp", p)
    return True


def leaderboard(board, ttype):
    rows = ranked(board, ttype)
    ghost = board[ttype][rows[0]["team"]].get("ghost") if rows else None
    return {"board": rows, "ghost": ghost}


def ranked(board, ttype):
    """[{pos, team, time, gap, at}] fastest first (ties: who set it first)."""
    rows = sorted(((r["time"], r.get("at", 0), team) for team, r in (board.get(ttype) or {}).items()
                   if isinstance(r, dict) and isinstance(r.get("time"), (int, float))))
    best = rows[0][0] if rows else None
    return [{"pos": i + 1, "team": team, "time": lap, "gap": round(lap - best, 3), "at": at}
            for i, (lap, at, team) in enumerate(rows)]


def run(week, ttype, owner, script):
    """Drive `script` alone on the week's `ttype` track. Runs in its own process (it rebinds the server's world).
    The bot answers every control tick before the sim moves on, so the result doesn't depend on the CPU."""
    import server as S
    from race.director import TRACK_LIMIT
    from race.timing import Timing
    S.PRACTICE = True   # bots get a setup(ctx) for this track, as on the practice track
    S.set_world(track_for(S.DATA_DIR, week, ttype))
    S.PRACTICE_ON_TRACK.update(race_id="timetrial-%s-%s" % (week, ttype), id=S.WORLD.id, name=S.WORLD.meta.get("name"))
    sim = S.SIM
    sim.__init__()
    sim.adaptive = os.environ.get("PITWALL_ADAPTIVE", "1") != "0"
    sim.timing = Timing(S.L)
    recorder = None
    directory = os.environ.get("PITWALL_TRIAL_FEED")
    if directory:
        from race.trial_feed import Recorder
        # Freeze the reference lap before this attempt can replace it.
        ref = leaderboard(load_board(S.DATA_DIR, week), ttype)
        # Lap-only recordings have no out lap or cumulative race distance.
        if ref["ghost"] and len(ref["ghost"][0]) < 7:
            ref["ghost"] = None
        recorder = Recorder(directory, S.save_json, {
            "track": S.GEOM, "name": S.WORLD.meta.get("name"), "laps": LAPS,
            "ghost": ref["ghost"], "leader": ref["board"][0] if ref["ghost"] else None,
        })
    car = S.Car(1, owner, 1, script, 0, "#fff")
    car.laps, car.best_lap, car.last_lap, car.dist = 0, None, None, 0.0
    car.compound = "soft"
    sim.cars[car.name] = car
    car.worker.start()
    dt_ = 1.0 / S.PHYS_HZ
    deadline = time.time() + float(os.environ.get("PITWALL_TIMETRIAL_TIMEOUT", "600"))
    laps, bad, next_setup = [], True, 0.0
    trace = []
    sample_steps = max(1, round(S.PHYS_HZ / 5))
    ticks = steps = 0

    def capture():
        # One continuous clock from the box, including the out lap and deleted laps.
        # [time, x, y, distance since launch, heading, timed laps completed, speed]
        trace.append([round(sim.t, 3), round(car.x, 3), round(car.y, 3), round(car.dist, 1),
                      round(car.h, 4), len(laps), round(car.speed, 2)])
        if recorder:
            recorder.add(sim, laps, round(ticks * dt_, 3) if flying else None, bad)

    mark, flying, seen = car.lap_start, False, car.laps
    try:
        capture()
        while sim.t < LAP_MAX_S * (LAPS + 1) and len(laps) < LAPS and time.time() < deadline:
            sim.step(dt_)
            h = car.worker.host
            while h is not None and h.alive:   # one-tick latency, as in a race, however long drive() takes
                busy = h.busy_since              # (read once: the reply thread clears it)
                if busy is None or time.time() - busy > 3.5:
                    break
                time.sleep(0.0005)
            if sim.t >= next_setup and mark is None:   # API v2+: the setup its setup(ctx) chose, before the out lap ends
                next_setup = sim.t + 1.0
                S.practice_setups()
            if car.status != "track" or abs(car.lat) > TRACK_LIMIT:   # quali rules: off track or in the pits
                bad = True
            crossed = car.lap_start != mark
            if crossed:
                if mark is not None and flying:   # a lap that began at speed on track (not the out lap)
                    ok = car.laps > seen and car.last_lap is not None and not bad
                    laps.append(round(car.last_lap, 3) if ok else None)
                ticks = 0
                mark, flying, seen, bad = car.lap_start, car.flying, car.laps, False
            elif flying:
                ticks += 1
            steps += 1
            if crossed or steps % sample_steps == 0:
                capture()
        if trace[-1][0] < round(sim.t, 3):
            capture()
        if recorder:
            recorder.flush()
        valid = [t for t in laps if t is not None]
        err = car.worker.error
        out = {"time": min(valid) if valid else None, "laps": laps, "track": S.WORLD.meta.get("name")}
        if valid:
            out["ghost"] = trace
        else:
            out["error"] = ("bot error: %s" % err.strip().splitlines()[-1][:200]) if err else \
                "no valid lap (every lap went off track or the car never finished one)"
        return out
    finally:
        car.worker.stop()


def main(argv):
    if len(argv) == 5 and argv[0] == "run" and WEEK_RE.match(argv[1]) and argv[2] in TYPES:
        out = run(argv[1], argv[2], argv[3], argv[4])
        sys.stdout.write("\n" + json.dumps(out) + "\n")
        sys.stdout.flush()
        return 0
    if len(argv) == 2 and argv[0] == "tracks" and WEEK_RE.match(argv[1]):
        tt_dir = os.environ.get("PITWALL_DATA") or "data"
        sys.stdout.write("\n" + json.dumps({t: track_for(tt_dir, argv[1], t).meta.get("name") for t in TYPES}) + "\n")
        return 0
    sys.stderr.write(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
