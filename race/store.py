"""Race data on disk. results.json is the source of truth; season/all-time tables are caches rebuilt from it.

DATA_DIR/races/<race_id>/{meta.json, quali.json, results.json}
DATA_DIR/seasons/<YYYY-MM>.json      drivers + constructors standings for the month
DATA_DIR/history/alltime.json        all seasons together
"""
from functools import lru_cache
import glob
import json
import os
import threading

from race import standings as ST


def _write(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, path)


def _read(path, default=None):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


@lru_cache(maxsize=8192)
def _race_summary(path, modified_ns):
    # Keep just the two public archive fields. Replacing results invalidates the cache key.
    result = _read(path)
    if not isinstance(result, dict):
        return {}
    return {k: result[k] for k in ("at", "name") if result.get(k) is not None}


REBUILD = threading.Lock()     # one table at a time: an endurance result can come in while a race finishes


def season_of(result):
    """The month whose standings a race counts in: the one in its id, unless the result names another (the New Year race)."""
    return result.get("season") or result["race_id"][:7]


class Store:
    def __init__(self, data_dir):
        self.dir = data_dir

    def race_dir(self, rid):
        return os.path.join(self.dir, "races", rid)

    def save_race(self, rid, name, obj):
        _write(os.path.join(self.race_dir(rid), name + ".json"), obj)

    def load_race(self, rid, name):
        return _read(os.path.join(self.race_dir(rid), name + ".json"))

    def results(self, season=None):
        out = []
        for p in sorted(glob.glob(os.path.join(self.dir, "races", "*", "results.json"))):
            r = _read(p)
            if r and r.get("rows") and not r.get("void") and (season is None or season_of(r) == season):
                out.append(r)
        return out

    def reset_standings(self):
        """Exclude completed races from scoring, retaining results and replays."""
        ids = self.race_ids(limit=None)
        _write(os.path.join(self.dir, "history", "standings-reset.json"),
               ids)
        seasons = {season_of(self.load_race(rid, "results") or {"race_id": rid}) for rid in ids}
        seasons.update(os.path.basename(p)[:-5] for p in glob.glob(os.path.join(self.dir, "seasons", "*.json")))
        for season in seasons:
            _write(os.path.join(self.dir, "v3", season + ".json"),
                   {"season": season, "races": [], "drivers": [], "constructors": []})
            _write(os.path.join(self.dir, "seasons", season + ".json"),
                   {"season": season, "races": [], "drivers": [], "constructors": []})
        _write(os.path.join(self.dir, "history", "alltime.json"),
               {"races": 0, "drivers": [], "constructors": []})

    def rebuild(self, season):
        """Recompute a season's tables and the all-time table from results files."""
        with REBUILD:
            return self._rebuild(season)

    def _rebuild(self, season):
        excluded = set(_read(os.path.join(self.dir, "history", "standings-reset.json"), []))
        allr = [r for r in self.results() if r["race_id"] not in excluded]
        res = [r for r in allr if season_of(r) == season]
        tab = {"season": season, "races": [r["race_id"] for r in res],
               "drivers": ST.drivers(res), "constructors": ST.constructors(res)}
        _write(os.path.join(self.dir, "seasons", season + ".json"), tab)
        v3 = [r for r in res if r.get("division")]
        _write(os.path.join(self.dir, "v3", season + ".json"),
               {"season": season, "races": [r["race_id"] for r in v3],
                "drivers": ST.drivers(v3), "constructors": ST.constructors(v3)})
        _write(os.path.join(self.dir, "history", "alltime.json"),
               {"races": len(allr), "drivers": ST.drivers(allr), "constructors": ST.constructors(allr)})
        return tab

    def v3_season(self, season):
        return _read(os.path.join(self.dir, "v3", season + ".json")) or {
            "season": season, "races": [], "drivers": [], "constructors": []}

    def season(self, season):
        return _read(os.path.join(self.dir, "seasons", season + ".json")) or self.rebuild(season)

    def alltime(self):
        return _read(os.path.join(self.dir, "history", "alltime.json"), {"races": 0, "drivers": [], "constructors": []})

    def rename_tracks(self, name_for):
        """Give every generated track its current name (trackgen.track_name) in its race's files and saved track.
        Cheap when there's nothing to do (meta.json is written last, so a crash midway is redone). -> races renamed."""
        n = 0
        for d in sorted(glob.glob(os.path.join(self.dir, "races", "*"))):
            rid = os.path.basename(d)
            meta = self.load_race(rid, "meta")
            if not isinstance(meta, dict) or meta.get("type") == "classic" or meta.get("name") in (None, "Classic"):
                continue
            new = name_for(rid)
            if not new or meta["name"] == new:
                continue
            for f in ("track", "results", "quali"):
                obj = self.load_race(rid, f)
                if isinstance(obj, dict) and isinstance(obj.get("name"), str) and obj["name"] not in (new, "Classic"):
                    obj["name"] = new
                    self.save_race(rid, f, obj)
            p = os.path.join(self.dir, "tracks", rid + ".json")
            saved = _read(p)
            if isinstance(saved, dict) and isinstance(saved.get("meta"), dict) and saved["meta"].get("name") not in (None, "Classic", new):
                saved["meta"]["name"] = new
                _write(p, saved)
            meta["old_name"] = meta.get("old_name") or meta["name"]
            meta["name"] = new
            self.save_race(rid, "meta", meta)
            n += 1
        return n

    def race_summary(self, rid):
        path = os.path.join(self.race_dir(rid), "results.json")
        try:
            return _race_summary(path, os.stat(path).st_mtime_ns)
        except OSError:
            return {}

    def race_ids(self, limit=50):
        ids = sorted(os.path.basename(os.path.dirname(p)) for p in glob.glob(os.path.join(self.dir, "races", "*", "results.json")))
        return ids if limit is None else ids[-limit:]
