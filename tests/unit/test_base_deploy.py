"""Use a temporary installation. Never contact GitHub or the host service manager."""
from unittest.mock import Mock

import pytest

from deploy import base


@pytest.fixture
def installation(monkeypatch, tmp_path):
    def stage(revision, dest):
        dest.mkdir()
        (dest / ".revision").write_text(revision)

    monkeypatch.setattr(base, "ROOT", tmp_path)
    monkeypatch.setattr(base, "service", Mock())
    monkeypatch.setattr(base, "stage", stage)
    monkeypatch.setattr(base, "healthy", Mock())
    monkeypatch.setattr(base, "snapshot", lambda prefix: {"race": {"phase": "race"}, "cars": [{}]})
    stage("old", tmp_path / "app")
    return tmp_path


def test_deploy_once(installation):
    base.deploy("new")
    base.deploy("new")
    assert (installation / "app/.revision").read_text() == "new"
    assert (installation / "app.previous/.revision").read_text() == "old"
    assert [c.args[0] for c in base.service.call_args_list] == ["stop", "start"]


def test_failed_release_is_reverted_and_skipped(installation):
    base.healthy.side_effect = [RuntimeError("bad feed"), None, None]
    with pytest.raises(RuntimeError, match="bad feed"):
        base.deploy("broken")
    assert (installation / "app/.revision").read_text() == "old"
    assert [c.args[0] for c in base.service.call_args_list] == ["stop", "start", "stop", "start"]
    base.deploy("broken")
    assert base.service.call_count == 4
    base.deploy("fixed")
    assert (installation / "app/.revision").read_text() == "fixed"
    assert not (installation / "failed-revision").exists()


@pytest.mark.parametrize("phase", ["grid", "quali"])
def test_support_phase_changes_while_staging(installation, monkeypatch, phase):
    race = {"race": {"phase": "race"}, "cars": [{}]}
    monkeypatch.setattr(base, "snapshot", Mock(side_effect=[race] * 5 + [{"race": {"phase": phase}}]))
    base.deploy("new")
    base.service.assert_not_called()
    assert (installation / "app/.revision").read_text() == "old"


def test_health_requires_all_feeds_and_a_moving_clock(monkeypatch):
    snapshot = Mock(side_effect=[{"cars": [], "phase": "break", "t": t}
                                 for t in (1, 1, 2) for _ in range(4)])
    monkeypatch.setattr(base, "snapshot", snapshot)
    monkeypatch.setattr(base.time, "sleep", lambda seconds: None)
    base.healthy()
    assert [c.args[0] for c in snapshot.call_args_list] == ["", "/race-b", "/f3", "/practice"] * 3
