"""Race data on disk. results.json is the source of truth; season/all-time tables are caches rebuilt from it.

DATA_DIR/races/<race_id>/{meta.json, quali.json, results.json}
DATA_DIR/seasons/<season>.json       drivers + constructors standings for the month
DATA_DIR/history/calendar.json       corrected seasons for old results with accelerated IDs
DATA_DIR/history/alltime.json        all seasons together
"""
from functools import lru_cache
import glob
import json
import os
import re
import threading

from race import standings as ST
from race.schedule import month

# The January-ID championship already under way in December gets its own archive.
DEC_JAN = "2026-12-2027-01"
SEASON = re.compile(r"[0-9]{4}-(?:0[1-9]|1[0-2])|" + DEC_JAN)


@lru_cache(maxsize=256)
def _played(path, modified_ns):
    return bool((_read(path) or {}).get("races"))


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
NUMBERS = threading.Lock()     # race-numbers.json: one race at a time


class Store:
    def __init__(self, data_dir):
        self.dir = data_dir
        self._calendar = os.path.join(data_dir, "history", "calendar.json")
        self._legacy = _read(self._calendar)

    def race_dir(self, rid):
        return os.path.join(self.dir, "races", rid)

    def save_race(self, rid, name, obj):
        _write(os.path.join(self.race_dir(rid), name + ".json"), obj)
        if name == "results":
            self.number_races()

    def load_race(self, rid, name):
        obj = _read(os.path.join(self.race_dir(rid), name + ".json"))
        if name == "results" and isinstance(obj, dict):
            obj["number"] = self.number(rid)
            obj["season"] = self.season_of(dict(obj, race_id=rid))
        return obj

    def season_of(self, result):
        rid = result["race_id"]
        saved = result.get("season")
        if isinstance(saved, str) and SEASON.fullmatch(saved):
            return saved
        return (self._legacy or {}).get(rid, rid[:7])

    def season_at(self, when):
        key = month(when)
        if key == "2026-12" and DEC_JAN in (self._legacy or {}).values():
            return DEC_JAN
        return key

    def start_seasons(self, starts):
        """Split old January IDs at New Year, even if the upgrade runs late.
        Use the director's actual qualifying times where still available, then
        the old result's finish time. Keep earlier championships as published.
        Write the index last so interrupted cache rebuilds are safe to retry.
        """
        if self._legacy is not None:
            return
        with REBUILD:
            legacy = {}
            for r in self._results():
                rid = r["race_id"]
                if rid[:7] < "2027-01" or r.get("season") or r.get("event"):
                    continue
                when = starts.get(rid) or r.get("at")
                # Untimed January records predate the calendar switch too.
                key = month(when) if when else rid[:7]
                if key < "2027-01" or (not when and key == "2027-01"):
                    key = DEC_JAN
                if key != rid[:7]:
                    legacy[rid] = key
            self._legacy = legacy
            try:
                if legacy:
                    self._rebuild(None)
                _write(self._calendar, legacy)
            except Exception:
                self._legacy = None
                raise

    def seasons(self, current):
        keys = {current}
        for path in glob.glob(os.path.join(self.dir, "seasons", "*.json")):
            key = os.path.basename(path)[:-5]
            try:
                if SEASON.fullmatch(key) and _played(path, os.stat(path).st_mtime_ns):
                    keys.add(key)
            except FileNotFoundError:
                continue
        return sorted(keys, reverse=True)

    # Race numbers: 1, 2, 3... in the order this division's races ended, for the site's links (/results/f1/99). The list only
    # ever grows, so a number stays with its race. One process writes it: the one that writes this folder's results.
    numbered = True                  # False: this folder's races are handed on to another one, which numbers them

    def _numbers(self):
        saved = _read(os.path.join(self.dir, "race-numbers.json"))
        if isinstance(saved, list):
            return saved
        return [r["race_id"] for r in ST.by_finish(self._results())]       # a folder from before races had numbers

    def number_races(self):
        """Give every finished race that has no number yet the next one."""
        if not self.numbered:
            return
        with NUMBERS:
            path = os.path.join(self.dir, "race-numbers.json")
            ids = self._numbers()
            known = set(ids)
            new = [rid for rid in self.race_ids(limit=None) if rid not in known]
            if len(new) > 1:         # results put there by hand, or a stop between the two files
                new = [r["race_id"] for r in ST.by_finish(self._results()) if r["race_id"] in set(new)]
            if new or not os.path.exists(path):
                _write(path, ids + new)

    def number(self, rid):
        ids = self._numbers() if self.numbered else ()
        return ids.index(rid) + 1 if rid in ids else None

    def number_map(self):
        return {rid: i + 1 for i, rid in enumerate(self._numbers() if self.numbered else ())}

    def races_numbered(self):
        return len(self._numbers()) if self.numbered else 0

    def race_by_number(self, n):
        """The race with this number ("latest": the last one), or None."""
        ids = self._numbers() if self.numbered else ()
        if n == "latest":
            return ids[-1] if ids else None
        return ids[int(n) - 1] if str(n).isdigit() and 0 < int(n) <= len(ids) else None

    def _results(self):
        out = []
        for p in sorted(glob.glob(os.path.join(self.dir, "races", "*", "results.json"))):
            r = _read(p)
            if isinstance(r, dict) and r.get("race_id") == os.path.basename(os.path.dirname(p)):
                out.append(r)
        return out

    def results(self, season=None):
        out = []
        numbers = self.number_map()
        for p in sorted(glob.glob(os.path.join(self.dir, "races", "*", "results.json"))):
            r = _read(p)
            if isinstance(r, dict):
                r["number"] = numbers.get(r.get("race_id"))
            if r and r.get("rows") and not r.get("void") and (season is None or self.season_of(r) == season):
                out.append(r)
        return out

    def reset_standings(self):
        """Exclude completed races from scoring, retaining results and replays."""
        ids = self.race_ids(limit=None)
        _write(os.path.join(self.dir, "history", "standings-reset.json"),
               ids)
        seasons = {self.season_of(r) for r in self._results()}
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
        # A non-scoring event keeps its podium in the archive. Even a zero-point
        # win in a championship table would affect tie-breaks and race counts.
        allr = [r for r in self.results() if r["race_id"] not in excluded and r.get("points_x") != 0]
        # A one-time reindex also clears stale months which lost every race.
        groups = {season: []} if season else {rid[:7]: [] for rid in self._legacy if SEASON.fullmatch(rid[:7])}
        requested = None
        for r in allr:
            key = self.season_of(r)
            if (season is None or key == season) and SEASON.fullmatch(key):
                groups.setdefault(key, []).append(r)
        for key, races in groups.items():
            for folder, rows in (("seasons", races), ("v3", [r for r in races if r.get("division")])):
                tab = {"season": key, "races": [r["race_id"] for r in rows],
                       "drivers": ST.drivers(rows), "constructors": ST.constructors(rows)}
                _write(os.path.join(self.dir, folder, key + ".json"), tab)
                if folder == "seasons" and key == season:
                    requested = tab
        _write(os.path.join(self.dir, "history", "alltime.json"),
               {"races": len(allr), "drivers": ST.drivers(allr), "constructors": ST.constructors(allr)})
        return requested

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
