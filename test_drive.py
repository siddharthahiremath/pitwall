"""Private accelerated Classic laps on the car the live servers race. Runs YOUR OWN trusted scripts locally, without a sandbox."""
import argparse
import html
import json
from pathlib import Path

import numpy as np

from race import setup
from tests.support.inproc import InProcWorker


def car_name(sim):
    """Which car a saved time was set with. Times from different cars can't be compared."""
    return "v4" if sim.vdyn else "v3" if sim.adaptive else "legacy"


def run(path, laps):
    import server as S
    sim = S.SIM
    sim.__init__()
    S.live_physics(sim)      # before the car is made: the crew fuels it as it goes into its box
    car = S.Car(1, "local", 1, str(path), 0, "#fff")
    car.worker = InProcWorker(str(path), S, car_id=1, name=car.name)
    if car.api >= 2:
        lv = car.worker.run_setup({"track": S.GEOM, "params": S.P})
        car.apply_setup(setup.validate(lv or {})[0] or setup.NEUTRAL)
    sim.cars[car.name] = car
    best, trace = None, []
    start = None
    while sim.t < 220 * (laps + 1) and car.laps < laps + 1:
        lap = car.laps
        sim.step(1 / S.PHYS_HZ)
        if car.worker.error:
            raise RuntimeError(car.worker.error)
        if car.laps != lap:
            if trace and start is not None and (not best or car.last_lap < best["time"]):
                trace.append([S.L, car.last_lap, *trace[-1][2:]])
                best = dict(time=car.last_lap, trace=trace)
            start, trace = sim.t, []
        if car.status != "track" or car.surface == "grass":
            start = None
        if start is not None and (not trace or car.s >= trace[-1][0]+5):
            trace.append([car.s, sim.t-start, car.speed*3.6, car.grip(), max(car.temps), car.battery_temp])
    if not best:
        raise RuntimeError("No complete flying lap on the road. Check bot errors and try more laps.")
    best["name"] = path.name
    best["car"] = car_name(sim)
    return best


def report(runs):
    import server as S
    distance = np.linspace(0, S.L, 600)
    colors = ["#45e0bc", "#ffab66"]
    parts = ['''<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Pitwall · Private testing</title><style>
body{background:#0d141d;color:#eef4ff;max-width:980px;margin:4vw auto;padding:0 4vw;font:16px system-ui}
b{margin-right:2em}svg{display:block;width:100%;background:#151f2d;border-radius:6px}
h2{font-size:16px;margin-top:2em}small{color:#adbdd3}table{width:100%;font-variant-numeric:tabular-nums}
td,th{padding:.6em;text-align:right;border-bottom:1px solid #304056}td:first-child,th:first-child{text-align:left}
</style><small>PITWALL / CLASSIC / PRIVATE TEST</small><h1>Best flying laps</h1>''']
    data = []
    for run, color in zip(runs, colors):
        parts.append(f'<b style="color:{color}">{html.escape(run["name"])} · {run["time"]:.3f} s</b>')
        x, *values = np.array(run["trace"]).T
        data.append([np.interp(distance, x, v) for v in values])
    for i, label in enumerate(["Speed · km/h", "Grip · m/s²", "Hottest tyre · °C", "Battery · °C"], 1):
        lines = [d[i] for d in data]
        lo, hi = min(map(min, lines)), max(map(max, lines))
        parts.append(f'<h2>{label} &nbsp; <small>{lo:.1f} – {hi:.1f}</small></h2><svg viewBox="0 0 900 120">')
        for line, color in zip(lines, colors):
            points = " ".join(f"{j*900/599:.1f},{114-108*(v-lo)/max(hi-lo,.01):.1f}" for j, v in enumerate(line))
            parts.append(f'<polyline points="{points}" stroke="{color}" stroke-width="2" fill="none"/>')
        parts.append(f'</svg><small>Distance from start · 0 – {S.L:.0f} m</small>')
    # Group bends separated by at least 70 m of straight. Time the approach and exit.
    bends = np.array([abs(S.track.curvature_at(float(s))) > .004 for s in distance])
    ids = np.flatnonzero(bends)
    groups = np.split(ids, np.where(np.diff(ids) * distance[1] > 70)[0]+1)
    parts.append('<h2>Corner comparison · seconds</h2><table><tr><th>Section</th><th>Current</th>')
    if len(data) == 2:
        parts.append('<th>Reference</th><th>Gain (+)</th>')
    parts.append('</tr>')
    for n, group in enumerate(groups, 1):
        if not len(group):
            continue
        a, b = max(0, group[0]-4), min(len(distance)-1, group[-1]+4)
        times = [d[0][b]-d[0][a] for d in data]
        parts.append(f'<tr><td>T{n} · {distance[a]:.0f}–{distance[b]:.0f} m</td>')
        parts.extend(f'<td>{t:.3f}</td>' for t in times)
        if len(times) > 1:
            parts.append(f'<td>{times[1]-times[0]:+.3f}</td>')
        parts.append('</tr>')
    return "".join(parts) + "</table>"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bot", type=Path)
    parser.add_argument("reference", nargs="?", type=Path)
    parser.add_argument("--laps", type=int, default=2)
    parser.add_argument("--out", type=Path, default=Path("data/private-test"))
    args = parser.parse_args()
    if args.laps < 1:
        parser.error("Use at least one flying lap")
    args.out.mkdir(exist_ok=True, parents=True)
    pb = args.out / "classic-best.json"
    runs = [run(args.bot, args.laps)]
    old = json.loads(pb.read_text()) if pb.exists() else None
    if old and old.get("car") != runs[0]["car"]:
        print(f'Ignoring the saved best ({old["time"]:.3f} s): it was set with a different car.')
        old = None
    if args.reference:
        runs.append(run(args.reference, args.laps))
    elif old:
        runs.append(old)
    best = min(runs, key=lambda r: r["time"])
    if not old or best["time"] < old["time"]:
        pb.write_text(json.dumps(best))
    file = args.out / "comparison.html"
    file.write_text(report(runs), encoding="utf-8")
    print(f'Best lap {runs[0]["time"]:.3f} s · {file.resolve()}')


if __name__ == "__main__":
    main()
