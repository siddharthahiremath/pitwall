"""What surrounds a circuit (forest or city): scenery only, chosen by track type, the server or race control."""
import types

import pytest

from race.director import Director
from track import Track
from trackgen.generator import candidate, setting_for


def test_street_circuits_run_through_a_city_and_the_rest_through_forest():
    assert [setting_for(t) for t in ("street", "power", "technical", "flowing", "mixed", "classic")] == ["city"] + ["forest"] * 5
    assert setting_for("street", "forest") == "forest" and setting_for("power", "city") == "city"


def test_only_the_scenery_depends_on_it():
    a, b = candidate(11, "power"), candidate(11, "power")
    b.meta["setting"] = "city"
    ga, gb = a.geometry(), b.geometry()
    assert "setting" not in ga and gb.pop("setting") == "city" and ga == gb
    assert "setting" not in Track().geometry()          # the Classic's geometry stays as it was


def director(tmp_path, support=False):
    saved = {}
    d = Director.__new__(Director)
    d.S = types.SimpleNamespace(SUPPORT=support)
    d.setting, d._next, d.announced, d.revealed = "auto", None, None, None
    d.store = types.SimpleNamespace(dir=str(tmp_path), save_race=lambda rid, what, v: saved.__setitem__((rid, what), v))
    d.save = lambda: None
    return d, saved


def test_race_control_changes_the_announced_track_but_not_the_one_on_track(tmp_path):
    d, saved = director(tmp_path)
    t = d.dress(candidate(5, "power"), d.setting)
    assert t.meta["setting"] == "forest"
    d._next, d.announced = ("2026-12-26-1200", t), "2026-12-26-1200"
    assert d.choose_setting("city") and t.meta["setting"] == "city"
    assert saved["2026-12-26-1200", "track"]["setting"] == "city"
    from trackgen import pregen
    assert pregen.load(pregen.path_for(str(tmp_path), "2026-12-26-1200")).meta["setting"] == "city"   # F2 and F3 load this file
    assert d.choose_setting("auto") and t.meta["setting"] == "forest"
    d.revealed = d.announced                                    # it is on now
    assert d.choose_setting("city") and t.meta["setting"] == "forest"
    assert not d.choose_setting("moon") and d.setting == "city"


def test_the_support_races_keep_the_grand_prix_setting(tmp_path):
    d, _ = director(tmp_path, support=True)
    t = candidate(5, "power")
    t.meta["setting"] = "city"
    assert d.dress(t, "auto").meta["setting"] == "city"
    del t.meta["setting"]                                       # a track saved before settings existed
    assert d.dress(t, "auto").meta["setting"] == "forest"


@pytest.mark.parametrize("env, want", [("city", "city"), ("FOREST ", "forest"), ("moon", "auto")])
def test_server_option(monkeypatch, tmp_path, env, want):
    import server as S
    monkeypatch.setenv("PITWALL_SETTING", env)
    d = Director(S, str(tmp_path))
    assert d.setting == want
    d.restore({"setting": "forest"})                            # the option wins over the saved choice
    assert d.setting == want
    monkeypatch.delenv("PITWALL_SETTING")
    d.restore({"setting": "city"})
    assert d.setting == "city"
