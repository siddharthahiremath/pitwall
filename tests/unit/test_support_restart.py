"""The support sim can tick before the script scanner restores the cars."""
import json
import os
from pathlib import Path
import subprocess
import sys
from types import SimpleNamespace
from unittest.mock import Mock

from race.support import SupportDirector


def restored_race(tmp_path):
    sim = SimpleNamespace(t=0, clock=lambda: 3100, cars={})
    server = SimpleNamespace(SIM=sim, set_world=Mock(), Timing=Mock(), L=4000, event=Mock())
    director = SupportDirector(server, str(tmp_path), str(tmp_path))
    director.make_track = Mock()
    director.results = Mock()
    director.checkpoint = Mock()
    director.restore({
        "job_id": "job", "phase": "race", "slot": {"race_id": "2026-12-16-2100", "quali_at": 50},
        "t_phase": 100, "race_elapsed": 2998, "saved_at": 3098,
        "order": [{"owner": "alpha"}, {"owner": "bravo"}],
    }, {"id": "job", "lineup": ["alpha", "bravo"]})
    return director


def test_rejoin_preserves_checkpoint_until_teams_return(tmp_path):
    d = restored_race(tmp_path)
    d.update()
    d.results.assert_not_called()
    d.checkpoint.assert_not_called()
    d.S.SIM.cars["alpha#1"] = SimpleNamespace(owner="alpha", ers_cap=1)
    d.update()
    d.checkpoint.assert_not_called()
    d.S.SIM.cars["bravo#1"] = SimpleNamespace(owner="bravo", ers_cap=1)
    d.update()
    d.checkpoint.assert_called_once()
    d.results.assert_not_called()
    assert d.t_phase == 100


def test_missing_scripts_still_end_empty_race(tmp_path):
    d = restored_race(tmp_path)
    d.S.SIM.clock = lambda: 3161
    d.update()
    d.results.assert_called_once()


def test_only_a_call_for_this_race_ends_it(tmp_path):
    d = restored_race(tmp_path)
    d.check_call(None)
    d.check_call({"job": "older"})
    d.results.assert_not_called()
    d.check_call({"job": "job"})
    d.results.assert_called_once()


def test_second_termination_cannot_interrupt_division_checkpoint(tmp_path):
    """The service manager and the parent can both stop the same division."""

    code = """
import os, signal
import server as S

def stop(server):
    os.kill(os.getpid(), signal.SIGTERM)

def save():
    os.kill(os.getpid(), signal.SIGTERM)
    original()

original = S.save_stats
S.save_stats = save
S.ThreadingHTTPServer.serve_forever = stop
S.main()
"""
    env = dict(os.environ, PORT="0", PITWALL_SUPPORT_MODE="1", PITWALL_ENDURANCE_MODE="1",
               PITWALL_DATA=str(tmp_path), PITWALL_MAIN_DATA=str(tmp_path))
    subprocess.run([sys.executable, "-c", code], env=env, cwd=Path(__file__).resolve().parents[2], check=True, timeout=15)
    for name in ("stats.json", "live.json", "director.json"):
        assert isinstance(json.loads((tmp_path / name).read_text()), dict)
