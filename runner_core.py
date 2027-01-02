"""Per-tick bot logic, shared by runner.py (the sandboxed bot process) and the in-process test worker,
so the tests run exactly the code that runs in production.

A player's cars all run one script; each car gets its own copy of the script's globals ("space").
The script's module-level `API` picks the bot API: 1 (default, today's state, frozen), 2 or 3.
"""
import copy
import io
import json
import sys
import time
import traceback
from time import process_time      # by name: a script may replace what the time module holds

from botapi.controls import decision_fields
from botview import TrackView, build_state

MEM_CAP = 64 * 1024     # bytes of JSON per car memory (and per team memory)
LINE_MAX = 512 * 1024   # characters in one line to the server, which skips a longer one (six cars' and the team's memory fit)


class LoadError(Exception):
    pass


def bounded(results, what):
    """One result per car, small enough for one line to the server (LINE_MAX): else an error that says so."""
    if len(json.dumps(results)) <= LINE_MAX - 1000:
        return results
    too_much = "%s returned too much (at most %d KB)" % (what, LINE_MAX // 1024)
    return {k: {"error": str(v["error"])[-2000:] if "error" in v else too_much} for k, v in results.items()}


def static_geometry(track):
    """Share large read-only coordinate arrays without cloning a circuit at 20 Hz."""
    return {key: tuple(tuple(p) if isinstance(p, list) else p for p in value)
            if isinstance(value, list) else value for key, value in track.items()}


class BotSpaces:
    def __init__(self, src, path, cars, track, params, tyres, mem=None, team=None, log=None):
        """Compile the script once and exec it once per car. Raises on any load problem (the caller reports it)."""
        self.track = static_geometry(track)
        self.track["pit"] = static_geometry(track["pit"])
        self.params, self.tyres = params, tyres
        self.spaces = {}
        self.api = 1
        code = compile(src, path, "exec")
        for c in cars:
            g = {"__name__": "bot", "__file__": path}
            exec(code, g)
            if "drive" not in g:
                raise LoadError("your script must define a function drive(state) -> dict")
            api = g.get("API", 1)
            if api not in (1, 2, 3, 4) or isinstance(api, bool):
                raise LoadError("API must be 1, 2, 3 or 4 (got %r)" % (api,))
            self.api = api
            if callable(g.get("init")):
                g["init"](copy.deepcopy(track), copy.deepcopy(params))
            self.spaces[c["car_id"]] = g
        self.view = TrackView(track)
        mem = mem or {}
        self.mem = {cid: (mem.get(str(cid)) if isinstance(mem.get(str(cid)), dict) else {}) for cid in self.spaces}
        self.team = team if isinstance(team, dict) else {}
        self._mem_sent = None
        self.warned = set()

    def run_setup(self, ctx):
        """API v2: call each car's setup(ctx) (if the script has one) -> {car_id_str: levels dict | {"error": ...}}."""
        out = {}
        if self.api < 2:
            return out
        real_out = sys.stdout
        for cid, g in self.spaces.items():
            if not callable(g.get("setup")):
                continue
            sys.stdout = io.StringIO()
            try:
                r = g["setup"](copy.deepcopy(dict(ctx, car_id=cid)))
                out[str(cid)] = r if isinstance(r, dict) else {"error": "setup() must return a dict of levels"}
            except BaseException:
                out[str(cid)] = {"error": "setup() failed:\n" + traceback.format_exc(limit=3)}
            finally:
                sys.stdout = real_out
        return out

    def set_memory(self, mem):
        for cid in self.spaces:
            m = (mem or {}).get(str(cid)) if isinstance(mem, dict) else None
            if isinstance(m, dict):
                self.mem[cid].clear()          # in place: the script may hold on to the dict
                self.mem[cid].update(m)

    def state_for(self, world, cid):
        if self.api >= 2:
            from botapi.v2 import build_state_v2
            st = build_state_v2(self.view, world, cid, self.mem[cid], self.team)
        else:
            st = build_state(self.view, world, cid)   # world snapshot -> this car's view of it
        if st is not None:
            pit = self.track["pit"]
            st["track"] = dict(self.track, pit=dict(pit, boxes=[dict(b) for b in pit["boxes"]]))
            if self.api >= 3:
                from botapi.v3 import sensors
                sensors(st, world, self.view.length)
            if self.api == 4:
                from botapi.v4 import sensors as sensors4
                sensors4(st, world, self.view.length)
            st["params"] = dict(self.params, surface=self.params["surface"].copy())
            st["tyres"] = copy.deepcopy(self.tyres)
        return st

    def tick(self, world, active=None):
        """Run drive() for every car (or just `active` ones). Returns {car_id_str: result} for the server."""
        res_all = {}
        real_out = sys.stdout
        for cid, g in self.spaces.items():
            if active is not None and cid not in active:
                continue
            try:
                state = self.state_for(world, cid)
            except Exception:
                res_all[str(cid)] = {"error": "state build failed:\n" + traceback.format_exc(limit=3)}
                continue
            if state is None:
                res_all[str(cid)] = {"controls": {}, "log": "", "ms": 0}
                continue
            buf = io.StringIO()
            sys.stdout = buf
            t0, cpu = time.perf_counter(), process_time()
            try:
                res = g["drive"](state)
                if res is None:
                    res = {}
                if not isinstance(res, dict):
                    raise TypeError("drive() must return a dict, got %r" % type(res).__name__)
                decision = {}
                if "debug" in res:
                    res = dict(res)
                    decision = decision_fields(res.pop("debug"))
                if self.api >= 2:
                    # The assisted driver consumes these targets. Capture before conversion.
                    if "line" in res or "target_speed" in res:
                        decision.update(decision_fields({k: res.get(k) for k in ("line", "target_speed")}))
                    from botapi import autodrive
                    res = autodrive.apply(state, res)
                ms, cpu = (time.perf_counter() - t0) * 1000, (process_time() - cpu) * 1000
                sys.stdout = real_out
                res_all[str(cid)] = {"controls": res, "log": buf.getvalue()[-2000:], "ms": ms, "cpu": cpu}
                if decision:
                    res_all[str(cid)]["decision"] = decision
            except BaseException:   # SystemExit / KeyboardInterrupt from a bot must not kill its teammates' process
                sys.stdout = real_out
                res_all[str(cid)] = {"error": traceback.format_exc(limit=4), "log": buf.getvalue()[-2000:]}
        return res_all

    def mem_report(self):
        """v2 memory to hand back to the server (so it survives a restart), or None if nothing changed.
        Memory that can't be stored (not JSON, or over 64 KB) is reported as an error line instead."""
        if self.api < 2:
            return None
        mem, errs = {}, {}
        for cid, m in self.mem.items():
            try:
                s = json.dumps(m)
            except (TypeError, ValueError):
                errs[str(cid)] = "state['mem'] must be JSON-serialisable (dicts, lists, numbers, strings)"
                continue
            if len(s) > MEM_CAP:
                errs[str(cid)] = "state['mem'] is %d KB; the limit is 64 KB, so it wasn't saved" % (len(s) // 1024)
                continue
            mem[str(cid)] = m
        try:
            team = json.loads(json.dumps(self.team))
            if len(json.dumps(team)) > MEM_CAP:
                raise ValueError
        except (TypeError, ValueError):
            team = None
            errs["team"] = "state['team'] must be JSON-serialisable and under 64 KB"
        rep = {"mem": mem, "team": team, "errors": errs}
        key = json.dumps(rep, sort_keys=True)
        if key == self._mem_sent:
            return None
        self._mem_sent = key
        return rep
