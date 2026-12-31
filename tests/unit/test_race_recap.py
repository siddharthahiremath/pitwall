import json
import threading

import race_recap as recap


NOW = 1798674608
RID = "2027-01-08-1230"


def team(name, points, at=NOW):
    return dict(name=name, points=points, history=[dict(at=at, race_id=RID, points=points)])


def test_real_time_not_schedule_and_division_change(tmp_path):
    (tmp_path / "divisions.json").write_text(json.dumps({"teams": {"me": 1}}))
    for folder, rows in [(tmp_path, [team("first", 23), team("me", 22)]),
                         (tmp_path / "support", [team("me", 32, NOW - 100)]),
                         (tmp_path / "f3", [team("me", 40, NOW - recap.WEEK)])]:
        (folder / "v3").mkdir(parents=True)
        (folder / "v3/2027-01.json").write_text(json.dumps({"constructors": rows}))
    tables = recap.load_tables(tmp_path, "2027-01")
    r = recap.report("me", tables, NOW)
    assert r["starts"] == 2 and r["points"] == 54 and r["best"]["tier"] == 2
    assert r["rank"] == {"position": 2, "points": 22, "rival": "1 point behind first in P1."}
    assert r["recent"][0]["tier"] == 1
    assert not recap.report("rookie", tables, NOW)["starts"]


def test_only_opted_in_and_only_once(monkeypatch):
    rows = [team("a", 25), team("b", 25), team("c", 10, NOW - recap.WEEK)]
    tables = "2027-01", {"a": 1, "b": 1}, [rows]
    users = {u: dict(google=u, google_email=u+"@example.com") for u in "abc"}
    recap.preference(users["a"], True)
    recap.preference(users["c"], True)
    stop = users["a"]["recap_stop"]
    messages = []
    saves = []
    monkeypatch.setattr(recap, "deliver", messages.append)
    monkeypatch.setenv("PITWALL_RECAP_SEND", "0")
    for key in ["FROM", "USER", "PASSWORD", "HOST"]:
        monkeypatch.setenv("PITWALL_SMTP_" + key, "test@example.com")

    def sweep():
        recap.sweep(users, threading.Lock(), lambda: saves.append(True), tables, NOW)

    sweep()
    assert not saves and not messages
    monkeypatch.setenv("PITWALL_RECAP_SEND", "1")
    sweep()
    sweep()
    assert len(saves) == len(messages) == 1
    msg, = messages
    assert msg["To"] == "a@example.com" and not msg["Cc"] and not msg["Bcc"]
    body = msg.get_content()
    assert "Tied with b" in body and "/race/" + RID in body and "#stop=" + stop in body
    assert not recap.unsubscribe(users, "")
    assert recap.unsubscribe(users, stop)
    recap.preference(users["a"], True)
    assert not recap.unsubscribe(users, stop)
    sweep()
    assert len(messages) == 1


def test_recent_form_and_smtp_handoff(monkeypatch):
    row = team("a", 95)
    row["history"] = [dict(at=NOW - i, race_id=RID, points=i) for i in reversed(range(10))]
    result = recap.report("a", ("2027-01", {"a": 1}, [[row]]), NOW)
    assert result["trend"] == "Your last five starts earned 10 points, compared with 35 in the five before."
    assert len(result["recent"]) == 5
    msg = recap.message("a", result, "a@example.com", "token", "bot@example.com")
    assert result["trend"] in msg.get_content()

    from unittest.mock import MagicMock
    smtp = MagicMock()
    monkeypatch.setattr(recap.smtplib, "SMTP_SSL", smtp)
    for key in ("HOST", "USER", "PASSWORD"):
        monkeypatch.setenv("PITWALL_SMTP_" + key, key)
    recap.deliver(msg)
    client = smtp.return_value.__enter__.return_value
    client.login.assert_called_once_with("USER", "PASSWORD")
    client.send_message.assert_called_once_with(msg)
