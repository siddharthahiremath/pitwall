"""The live view plays a few seconds behind live and stays smooth: the real net.js, store.js and gaps.js against a
simulated race, network and browser tab (tests/support/live_feed.mjs)."""
from pathlib import Path
import math
import shutil
import subprocess
from types import SimpleNamespace as NS

import pytest

from race.timing import Timing

ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
@pytest.mark.parametrize("scenario", [
    "opening", "jitter", "missing", "dry", "reconnect", "session", "practice", "low", "sped", "idle", "polling",
    "hidden5", "hidden60", "hidden600", "frozen", "gaps", "gapsaway", "gapsshort", "gapsrestart", "pit", "penalty"])
def test_live_feed(tmp_path, scenario):
    for module in ("store", "pace", "fmt", "net", "quality", "playout", "gaps"):
        shutil.copy(ROOT / "static/js" / (module + ".js"), tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    r = subprocess.run(["node", ROOT / "tests/support/live_feed.mjs", tmp_path, ROOT / "static/fixtures/track.json", scenario],
                       text=True, capture_output=True)
    assert r.returncode == 0, r.stdout + r.stderr[-1500:]


def test_shown_gap_runs_on_while_a_car_stands_in_its_box():
    """A stopped car crosses no timing point: its gap used to freeze, then jump, and go negative when it was passed."""
    tm = Timing(5000.0)
    car = lambda cid: NS(id=cid, laps=0, s=0.0, cp=[True], status="track", timing_s=0.0)
    a, b = car(1), car(2)
    shown, raw = [], []
    for tick in range(4000):
        t = tick * 0.05
        b.s = 50 * t                                      # drives on at 50 m/s
        a.s = a.timing_s = 100 + 50 * min(t, 60) + 50 * max(0.0, t - 80)
        a.status = "boxed" if 60 < t < 80 else "track"    # 2 s ahead, then stands for 20 s from t = 60
        tm.update([a, b], t)
        if 63 < t < 80:                                   # b went by at t = 62
            assert tm.progress(b) > tm.progress(a)
            shown.append(tm.shown_gap(a, b, t))
            raw.append(tm.race_gap(a, b))
            assert math.isclose(shown[-1], t - 62, abs_tol=0.06)
        elif t > 82 and b.s < 4900:
            assert tm.shown_gap(a, b, t) == tm.race_gap(a, b) == pytest.approx(18, abs=0.11)
    assert max(raw) < 0 and len(set(raw)) == 1            # what the bots' race_gap still says
    assert max(y - x for x, y in zip(shown, shown[1:])) < 0.06


def test_only_viewers_get_the_pit_gap_fix():
    """The gap that runs on in the box is for the screens. Bots get the same race_gap and leader_gap as ever."""
    import server as S
    from tests.sim.race_tools import grid
    a, b = grid(S, [("v2_template", "a"), ("v2_template", "b")])
    tm = S.SIM.timing
    for car, laps, metres in ((a, 1, 2000.0), (b, 1, None)):   # b passed while a stood in its box
        car.laps, car.cp = laps, [True] * 3
        if metres is not None:
            car.status, car.s = "track", metres
    k = tm._k(b)
    tm.hist = {b.id: {k: 100.0}, a.id: {k: 110.0, k + 1: 111.0}}
    tm.absk[b.id] = k
    a.laps = 2                                                  # a leads
    S.SIM.t = 130.0
    shown = next(c for c in S.SIM._snapshot(0)["cars"] if c["id"] == b.id)
    told = S.SIM.v2_extras([a, b])["cars"][str(b.id)]
    assert b.status == "boxed" and 19 <= shown["int"] <= 20 and shown["int"] == shown["lead"]
    assert told["race_gap"] == told["leader_gap"] == tm.race_gap(b, a) == -10.0
