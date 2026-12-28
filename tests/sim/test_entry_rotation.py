"""Account count, qualifying places and active cars are independent."""
import server as S
from race.director import Director
from race.divisions import select_entries
from tests.sim.race_tools import bot


def test_thousand_teams_take_turns_and_restart_does_not_skip():
    owners = ["team%d" % i for i in range(1000)]
    tiers = {u: min(i // 11 + 1, 3) for i, u in enumerate(owners)}
    seen = set()
    state = {}
    for n in range(49):
        state = select_entries(state, str(n), owners, tiers, 42)
        assert len(set(state["selected"])) == 42
        assert set(owners[:22]) <= set(state["selected"])
        assert select_entries(state, str(n), reversed(owners), tiers, 42) == state
        seen.update(state["selected"])
    assert seen == set(owners)


def test_promoted_team_keeps_its_place_and_removed_team_leaves_queue():
    state = dict(selected=["f1", "f2", "promoted"], waiting=["gone", "next", "later"])
    entrants = ["f1", "f2", "promoted", "next", "later", "new"]
    out = select_entries(state, "r2", entrants, {"f1": 1, "promoted": 2}, 3)
    assert out["selected"] == ["f1", "promoted", "next"]
    assert out["waiting"] == ["later", "new", "f2"]


def test_full_grid_waits_then_rotates_without_stealing_a_box(tmp_path, monkeypatch):
    S.set_world()
    monkeypatch.setattr(S, "SIM", S.Sim())
    monkeypatch.setattr(S, "HOSTS", {})
    monkeypatch.setattr(S, "SLOTS", {})
    monkeypatch.setattr(S, "LIVE", {})
    monkeypatch.setattr(S, "SLOTS_FILE", str(tmp_path / "slots.json"))
    monkeypatch.setattr(S, "CARS_PER_PLAYER", 2)
    owners = ["team%d" % i for i in range(43)]
    monkeypatch.setattr(S, "ACCOUNTS", {name: {"admin": True, "color": "#aa00bb"} for name in owners})
    path = bot("template")
    sim = S.SIM
    d = sim.director = Director(S, str(tmp_path))
    for name in owners:
        sim.add_team(name, path)
    assert len(sim.cars) == 84
    assert list(d.pending) == [owners[-1]]
    assert len(S.HOSTS) == 42
    d.slot = {"race_id": "one"}
    d.prepare_entries(False)
    assert d.waiting == {owners[-1]}
    d.slot = {"race_id": "two"}
    d.prepare_entries(False)
    assert len(sim.team(owners[-1])) == 2
    assert len(d.waiting) == 1 and owners[-1] not in d.waiting
    assert {key[0] for key in S.HOSTS} == set(owners) - d.waiting
    assert {c.slot for c in sim.cars.values()} == set(range(42))
    for name in set(owners) - d.waiting:
        assert len({c.slot for c in sim.team(name)}) == 1
    waiting = d.waiting.copy()
    d.prepare_entries(False)
    assert d.waiting == waiting
    sim.stop_workers()


def test_full_grid_respects_promotion_and_sends_waiting_team_to_f3(tmp_path, monkeypatch):
    from tests.sim.test_division_quali import results

    S.set_world()
    sim = S.Sim()
    for key, val in dict(SIM=sim, SLOTS={}, LIVE={}, HOSTS={}, SLOTS_FILE=str(tmp_path / "slots.json"),
                         CARS_PER_PLAYER=2).items():
        monkeypatch.setattr(S, key, val)
    owners = ["team%02d" % i for i in range(43)]
    monkeypatch.setattr(S, "ACCOUNTS", {name: {"color": "#aa00bb"} for name in owners})
    d = sim.director = Director(S, str(tmp_path))
    d.phase, d.divisions, d.slot = "break", True, {"race_id": "r1", "quali_at": sim.clock(), "type": "classic", "classic": True, "reveal_at": sim.clock()}
    sent = []
    d.on_quali = lambda names, cars: sent.extend(names)
    for owner in owners:
        sim.add_team(owner, bot("template"))
    assert d.waiting == {owners[-1]}
    S.save_json(str(tmp_path / "entries.json"), dict(race_id="r0", selected=owners[:42], waiting=owners[42:]))
    levels = {name: min(3, 1 + i // 11) for i, name in enumerate(owners)}
    S.save_json(str(tmp_path / "divisions.json"), dict(race_id="r0", teams=levels,
                                                       pending=[dict(id="r0", tiers=[1, 2, 3])]))
    for tier in (1, 2, 3):
        results(str(tmp_path), tier, [n for n in owners[:42] if levels[n] == tier])
    d.start_quali()
    assert len(sim.cars) == 11 and len(sent) == 31
    assert d.levels[owners[41]] == 3 and d.waiting == {owners[41]}
    assert d.levels[owners[22]] == 2 and owners[22] in sent
    assert owners[42] in sent and d.levels[owners[42]] == 3
    for car in list(d.garage.values()) + list(sim.cars.values()):
        car.worker.stop()
