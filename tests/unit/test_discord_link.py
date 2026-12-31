import io
import json
import pytest

import discord_link as dc


@pytest.fixture
def links(tmp_path, monkeypatch):
    monkeypatch.setattr(dc, "identity", lambda token: "123456789123456789")
    monkeypatch.setattr(dc.time, "sleep", lambda s: None)
    return dc.Links(tmp_path, {"sid": {}, "other": {}}, lambda user: True, lambda: "2026-12")


def start(links, user="sid"):
    code, body = links.handle(user, "session", {"action": "start"})
    assert code == 200
    return {"action": "finish", "state": body["state"], "token": "test-token"}


def test_bound_single_use_and_unique(links):
    request = start(links)
    assert links.handle("sid", "wrong", request)[0] == 400
    assert links.handle("other", "session", request)[0] == 400
    assert links.handle("sid", "session", request)[0] == 200
    assert links.handle("other", "session", start(links, "other"))[0] == 409
    assert "test-token" not in links.file.read_text()
    links.unlink("sid")
    assert links.handle("sid", "session", request)[0] == 400


def test_expired_state(links, monkeypatch):
    request = start(links)
    monkeypatch.setattr(dc.time, "monotonic", lambda: float("inf"))
    assert links.handle("sid", "session", request)[0] == 400


def test_wrong_discord_application(monkeypatch):
    def response(*a, **kw):
        return io.BytesIO(b'{"application":{"id":"other"},"scopes":["identify"],"user":{"id":"123456789123456789"}}')
    monkeypatch.setattr(dc.urllib.request, "urlopen", response)
    with pytest.raises(ValueError):
        dc.identity("abcde1234567")


def test_sync_retries_and_removes_after_restart(links, monkeypatch):
    links.handle("sid", "session", start(links))
    sent = []

    def push(uid, badges):
        sent.append(badges)
        if len(sent) == 1:
            raise OSError()
        return len(sent) > 2

    monkeypatch.setattr(dc, "push", push)
    for expected in ["retry", "join", "ready"]:
        links.sweep()
        assert links.handle("sid", "session", {"action": "status"})[1]["state"] == expected
    assert sent[-1] == ["linked", "engineer"]
    links.unlink("sid")
    restored = dc.Links(links.root, links.accounts, links.deployed, links.current_season)
    restored.sweep()
    assert sent[-1] == [] and not restored.links


def test_badges(tmp_path):
    def table(path, wins):
        file = tmp_path / path
        file.parent.mkdir(parents=True, exist_ok=True)
        row = dict(name="sid", starts=30, wins=wins, podiums=10)
        file.write_text(json.dumps({"constructors": [row]}))

    table("history/alltime.json", 2)
    table("support/history/alltime.json", 3)
    table("f3/history/alltime.json", 5)
    table("v3/2026-12.json", 1)
    (tmp_path / "divisions.json").write_text('{"teams":{"sid":2}}')
    tables = dc.standings(tmp_path, "2026-12")
    assert dc.awards("sid", tables, True) == ["linked", "engineer", "f2", "podium", "winner", "ten", "champion"]
    assert dc.awards("other", tables, False) == ["linked"]


def test_live_podium_moves_and_expires(tmp_path):
    current = "2026-12.json"
    (tmp_path / "v3").mkdir()
    (tmp_path / "seasons").mkdir()
    for path in ["seasons/2020-02.json", "v3/2020-02.json", "seasons/" + current]:
        (tmp_path / path).write_text('{"constructors":[{"name":"old","starts":2}]}')

    def ranking(names):
        rows = [{"name": name, "points": 25} for name in names]
        (tmp_path / "v3" / current).write_text(json.dumps({"constructors": rows}))
        tables = dc.standings(tmp_path, "2026-12")
        return {u: dc.awards(u, tables, False)[1:] for u in ["a", "b", "c", "old"]}

    assert ranking(["a", "b", "c", "old"]) == {"a": ["champion"], "b": ["second"], "c": ["third"], "old": []}
    assert ranking(["b", "c", "old", "a"]) == {"a": [], "b": ["champion"], "c": ["second"], "old": ["third"]}
    assert not any(ranking([]).values())


def test_race_server_identifies_itself_to_role_relay(monkeypatch):
    def relay(req, timeout):
        assert req.full_url == "https://pitwalls.live/api/roles"
        assert req.get_header("User-agent").startswith("PitwallRaceServer/")
        return io.BytesIO(b'{"member":false}')

    monkeypatch.setenv("PITWALL_EXPORT_TOKEN", "test-only")
    monkeypatch.setattr(dc.urllib.request, "urlopen", relay)
    assert dc.push("123456789123456789", []) is False


def test_sync_tracks_racing_month_and_rechecks_podium_between_sweeps(links, monkeypatch):
    folder = links.root / "v3"
    folder.mkdir()
    (folder / "2026-12.json").write_text('{"constructors":[{"name":"sid"}]}')
    (folder / "2027-01.json").write_text('{"constructors":[{"name":"other"},{"name":"sid"}]}')
    uid = "123456789123456789"
    links.persist({uid: "sid"})
    sent = []
    monkeypatch.setattr(dc, "push", lambda user, badges: sent.append(badges) or True)
    links.sweep()
    assert sent[-1][-1] == "champion"
    old = links.revision()
    links.current_season = lambda: "2027-01"
    assert links.revision() != old and links.summary()["mismatches"] == 1
    links.sweep()
    assert sent[-1] == ["linked", "engineer", "second"]
    summary = links.summary()
    assert summary["podium"] == {"champion": "unlinked", "second": "ready"}
    assert uid not in json.dumps(summary)
    (folder / "2027-01.json").unlink()
    links.sweep()
    assert sent[-1] == ["linked", "engineer"]
