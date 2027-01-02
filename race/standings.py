"""Classification, points and championship tables (pure functions over results dicts).

Points: 25 18 15 12 10 8 6 4 2 1 for the top ten classified cars, +1 for the fastest lap if that car finished
in the top ten. Constructors score the sum of all a player's cars. Ties: most wins, then podiums, then the
best finishing positions in order (countback). The New Year’s race multiplies its points (race/endurance.py).
"""
POINTS = (25, 18, 15, 12, 10, 8, 6, 4, 2, 1)
CLASSIFIED_FRACTION = 0.9


def classify(entries, fastest=None, finish_order=(), points_x=1, classified=CLASSIFIED_FRACTION):
    """entries: [{car, owner, laps, time (s, None if not finished), penalty, progress}] in any order.
    Finished cars (crossed the line after the flag) rank by laps then time+penalty; the rest by progress.
    points_x: what every point of this race counts (the endurance race: race/endurance.py).
    -> rows with pos, classified, points, fastest_lap."""
    fin = [e for e in entries if e.get("time") is not None]
    dnf = [e for e in entries if e.get("time") is None]
    # Finish times have whole-tick resolution. Use the crossing order for ties,
    # including when rebuilding the results from a saved race.
    order = {name: i for i, name in enumerate(finish_order)}
    fin.sort(key=lambda e: (-e["laps"], e["time"] + e.get("penalty", 0.0), order.get(e["car"], len(order))))
    dnf.sort(key=lambda e: -e.get("progress", 0.0))
    rows = fin + dnf
    win_laps = rows[0]["laps"] if rows else 0
    out = []
    for i, e in enumerate(rows):
        r = dict(e)
        r["pos"] = i + 1
        r["classified"] = r["laps"] >= classified * win_laps and win_laps > 0
        r["points"] = POINTS[i] if i < len(POINTS) and r["classified"] else 0
        r["fastest_lap"] = False
        out.append(r)
    if fastest is not None:
        for r in out:
            if r["car"] == fastest and r["classified"] and r["pos"] <= 10:
                r["points"] += 1
                r["fastest_lap"] = True
    if points_x != 1:
        for r in out:
            r["points"] *= points_x
    return out


def by_finish(results):
    """Races in the order they ended. Ids are start slots: a race that lasts a day ends after races with later ids.
    A result without a time keeps its place after the one before it."""
    last, keyed = 0, []
    for r in results:
        last = r.get("at") or last
        keyed.append((last, r))
    return [r for _, r in sorted(keyed, key=lambda k: k[0])]


def _table(results, key):
    tab = {}
    for res in by_finish(results):
        per = {}
        for r in res["rows"]:
            k = r[key]
            per.setdefault(k, []).append(r)
        for k, rows in per.items():
            t = tab.setdefault(k, {"name": k, "points": 0, "wins": 0, "podiums": 0, "starts": 0, "finishes": [], "history": []})
            pts = sum(r["points"] for r in rows)
            t["points"] += pts
            t["starts"] += 1
            for r in rows:
                t["wins"] += r["pos"] == 1
                t["podiums"] += r["pos"] <= 3
                t["finishes"].append(r["pos"])
            # pos: the best finish of the race, None if no car of theirs finished (the race page's DNF)
            best = min((r["pos"] for r in rows if r.get("time") is not None or r.get("classified", True)), default=None)
            t["history"].append({"race_id": res["race_id"], "points": pts, "total": t["points"], "at": res.get("at"), "pos": best,
                                 "number": res.get("number")})
    rows = list(tab.values())
    rows.sort(key=lambda t: (-t["points"], -t["wins"], -t["podiums"], sorted(t["finishes"]) + [999] * 50))
    for i, t in enumerate(rows):
        t["pos"] = i + 1
    return rows


def drivers(results):
    return _table(results, "car")


def constructors(results):
    return _table(results, "owner")
