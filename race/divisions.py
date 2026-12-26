"""Persistent team divisions. Only the main director writes this file, once per grid."""
import os

from race.standings import CLASSIFIED_FRACTION
from race.store import Store, _write


def pace(row):
    """Seconds per lap over the race, None if the car didn't take the flag."""
    t, laps = row.get("time"), row.get("laps")
    return t / laps if t and laps else None


def fast_enough(row, above):
    """Would this car have been classified in the division above? It must have covered CLASSIFIED_FRACTION of the
    distance by the time that race's winner took the flag (same track, same laps). No times: nothing holds it back."""
    mine, best = pace(row), pace(above[0]) if above else None
    return mine is None or best is None or best / mine >= CLASSIFIED_FRACTION


def advance(teams, results, capacity, promote=(2, 3)):
    """Only promote the requested tiers. The tier above supplies pace and relegation order."""
    updated = teams.copy()
    finish = {}
    for tier, result in results.items():
        rows = result.get("rows", [])
        finish[tier] = list(dict.fromkeys(row["owner"] for row in rows))
        if tier > 1 and tier in promote:
            upper = results.get(tier - 1) or {}
            above = upper.get("rows") or []
            if result.get("void") or upper.get("void") or not above:
                continue
            # Only ranked incumbents can be relegated, even with partial results.
            ranked = {row["owner"] for row in above}
            protected = sum(level == tier - 1 and owner not in ranked for owner, level in updated.items())
            places = max(0, capacity - protected)
            for row in rows:
                owner = row["owner"]
                if (places and row["classified"] and row["pos"] <= 3
                        and updated.get(owner) == tier and fast_enough(row, above)):
                    places -= 1
                    updated[owner] = tier - 1
    for tier in (1, 2):
        excess = sum(level == tier for level in updated.values()) - capacity
        for owner in reversed(finish.get(tier, [])):
            if excess <= 0:
                break
            if teams.get(owner) == updated.get(owner) == tier:
                updated[owner] += 1
                excess -= 1
    return updated


def allocate(directory, rid, ranked, capacity, previous):
    """Seed once. Late results stay pending until available, never processed twice."""
    if previous.get("race_id") == rid:
        return previous
    teams = previous.get("teams", {})
    pending = []
    stores = [Store(os.path.join(directory, sub)) for sub in ("", "support", "f3")]
    for job in previous.get("pending", []):
        results = {tier: stores[tier-1].load_race(job["id"], "results") for tier in job["tiers"]}
        done = list(job.get("done", []))
        # A division moves once its own result and the one above it are in: a long F3 race doesn't hold up F2
        for tier in job["tiers"]:
            if tier not in done and results[tier] and results.get(tier - 1, True):
                pair = {t: results[t] for t in (tier - 1, tier) if t in results}
                teams = advance(teams, pair, capacity, promote=(tier,))
                done.append(tier)
        if len(done) < len(job["tiers"]):
            pending.append(dict(job, done=done))
    before = previous.get("teams", {})
    if not teams:
        teams = {name: min(3, 1 + i // capacity) for i, name in enumerate(ranked)}
    else:
        teams = {name: teams.get(name, 3) for name in ranked}
    changes = {name: tier for name, tier in teams.items() if name in before and before[name] != tier}
    if teams:
        pending.append({"id": rid, "tiers": sorted(set(teams.values()))})
    state = dict(race_id=rid, teams=teams, pending=pending[-12:], changes=changes)
    _write(os.path.join(directory, "divisions.json"), state)
    return state


def select_entries(previous, race_id, owners, levels, boxes):
    """Keep promoted divisions on track and rotate the remaining boxes in queue order.

    Remember both groups so reloading the same qualifying session cannot advance
    the queue. New entrants join behind teams that already missed a session.
    """
    selected = previous.get("selected", [])
    waiting = previous.get("waiting", [])
    eligible = dict.fromkeys(owners)
    if previous.get("race_id") == race_id:
        order = dict.fromkeys([*selected, *waiting, *eligible])
    else:
        protected = [name for name in eligible if levels.get(name) in (1, 2)]
        returning = set(selected)
        newcomers = [name for name in eligible if name not in returning]
        order = dict.fromkeys([*protected, *waiting, *newcomers, *selected])
    order = [name for name in order if name in eligible]
    return {"race_id": race_id, "selected": order[:boxes], "waiting": order[boxes:]}
