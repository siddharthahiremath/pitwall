"""Markets bookkeeping: trader-set (LMSR) prices opened at the model's odds, trades, transfers, settlement, voids, resets."""
import json
import os

import pytest

from markets import engine as E
from markets import winprob as W


class Clock:
    def __init__(self):
        self.t = 1000.0

    def __call__(self):
        return self.t


CARS = [{"car": "a#1", "owner": "a"}, {"car": "b#1", "owner": "b"}, {"car": "c#1", "owner": "c"}]


@pytest.fixture
def mk(tmp_path):
    m = E.Markets(str(tmp_path / "markets"), clock=Clock())
    m.load(users=["sid", "will"])
    m.open("r1-win", "race", "r1", "Who wins?", CARS, {"a#1": 0.5, "b#1": 0.3, "c#1": 0.2})
    return m


def test_everyone_starts_with_1000_and_the_old_pool_is_archived(tmp_path):
    legacy = tmp_path / "bets.json"
    legacy.write_text(json.dumps({"bal": {"sid": 40}, "races": {}}))
    m = E.Markets(str(tmp_path / "markets"), clock=Clock())
    m.load(users=["sid", "will"], legacy_bets=str(legacy))
    assert m.wallet("sid")["cash"] == 1000 and m.wallet("will")["cash"] == 1000
    assert not legacy.exists() and (tmp_path / "markets" / "bets-v1-archive.json").exists()
    m.wallet("sid")["cash"] = 5
    m.save()
    again = E.Markets(str(tmp_path / "markets"), clock=Clock())
    again.load(users=["sid", "will"], legacy_bets=str(legacy))    # second boot: no second reset
    assert again.wallet("sid")["cash"] == 5


def test_opens_at_the_models_odds(mk):
    p = {c: o["p"] for c, o in mk.markets["r1-win"]["outcomes"].items()}
    assert p == pytest.approx({"a#1": 0.5, "b#1": 0.3, "c#1": 0.2}, abs=1e-6)


def test_buying_pushes_the_price_up_and_a_round_trip_is_free(mk):
    p0 = mk.markets["r1-win"]["outcomes"]["b#1"]["p"]
    rec = mk.trade("sid", "r1-win", "b#1", "buy", coins=100)
    p1 = mk.markets["r1-win"]["outcomes"]["b#1"]["p"]
    assert p1 > p0 and p0 < rec["price"] < p1                       # paid between the old and the new price
    assert mk.markets["r1-win"]["outcomes"]["a#1"]["p"] < 0.5        # the others got cheaper
    assert sum(o["p"] for o in mk.markets["r1-win"]["outcomes"].values()) == pytest.approx(1.0, abs=1e-5)
    mk.trade("sid", "r1-win", "b#1", "sell", shares="all")
    assert mk.wallet("sid")["cash"] == pytest.approx(1000, abs=0.02)   # nothing moved in between: no gain, no loss
    assert mk.markets["r1-win"]["outcomes"]["b#1"]["p"] == pytest.approx(p0, abs=1e-6)
    assert mk.portfolio("sid")["open"] == []


def test_buying_does_not_pump_your_net_worth(mk):
    mk.trade("sid", "r1-win", "c#1", "buy", coins=300)
    assert mk.net_worth("sid") == pytest.approx(1000, abs=0.05)      # valued at what it would sell for


def test_someone_elses_buy_moves_your_price(mk):
    mk.trade("sid", "r1-win", "b#1", "buy", coins=50)
    mk.trade("will", "r1-win", "b#1", "buy", coins=200)               # will piles in after sid
    back = mk.trade("sid", "r1-win", "b#1", "sell", shares="all")
    assert back["coins"] > 50                                       # sid sells into the higher price


def test_limit_price_rejects_a_moved_price(mk):
    with pytest.raises(E.TradeError, match="moved"):
        mk.trade("sid", "r1-win", "a#1", "buy", coins=200, limit=0.52)   # a big buy averages well over 52c
    mk.trade("sid", "r1-win", "a#1", "buy", coins=5, limit=0.52)


def test_validation(mk):
    with pytest.raises(E.TradeError):
        mk.trade("sid", "r1-win", "a#1", "buy", coins=5000)          # more than you have
    with pytest.raises(E.TradeError):
        mk.trade("sid", "r1-win", "zz#1", "buy", coins=10)           # not in the market
    with pytest.raises(E.TradeError):
        mk.trade("sid", "r1-win", "a#1", "sell", shares=3)           # nothing held
    with pytest.raises(E.TradeError):
        mk.trade("sid", "r1-win", "a#1", "buy", coins=0.5)           # too small
    mk.update("r1-win", {"a#1": 0.0, "b#1": 0.6, "c#1": 0.4})        # a retired
    with pytest.raises(E.TradeError, match="can't win"):
        mk.trade("sid", "r1-win", "a#1", "buy", coins=10)


def test_settlement_pays_one_coin_per_winning_share(mk):
    b = mk.trade("sid", "r1-win", "b#1", "buy", coins=31)
    mk.trade("will", "r1-win", "a#1", "buy", coins=51)
    mk.close("r1-win")
    with pytest.raises(E.TradeError, match="closed"):
        mk.trade("sid", "r1-win", "a#1", "buy", coins=10)
    pay = mk.settle("r1-win", "b#1")
    assert pay["sid"] == pytest.approx(b["shares"], rel=1e-4) and pay["will"] == 0
    assert mk.wallet("sid")["cash"] == pytest.approx(1000 - 31 + b["shares"], rel=1e-4)
    assert mk.wallet("will")["cash"] == pytest.approx(1000 - 51)
    port = mk.portfolio("sid")
    assert port["settled"][0]["won"] and port["settled"][0]["result"] == pytest.approx(b["shares"] - 31, abs=0.05)
    assert mk.settle("r1-win", "a#1") == {}                         # settles once


def test_partial_sell_keeps_profit_and_cost_straight(mk):
    b = mk.trade("sid", "r1-win", "a#1", "buy", coins=100)
    s = mk.trade("sid", "r1-win", "a#1", "sell", shares=b["shares"] / 2)
    mk.settle("r1-win", "c#1")
    assert mk.markets["r1-win"]["pnl"]["sid"] == pytest.approx(s["coins"] - 100, abs=0.02)
    assert mk.wallet("sid")["cash"] == pytest.approx(1000 - 100 + s["coins"], abs=0.02)


def test_void_refunds_what_is_still_in(mk):
    mk.trade("sid", "r1-win", "a#1", "buy", coins=100)
    mk.trade("will", "r1-win", "c#1", "buy", coins=42)
    mk.void("r1-win", "race abandoned")
    assert mk.wallet("sid")["cash"] == pytest.approx(1000)
    assert mk.wallet("will")["cash"] == pytest.approx(1000)
    assert mk.markets["r1-win"]["status"] == "void"


def test_reset_to_100_only_when_under_100(mk):
    with pytest.raises(E.TradeError):
        mk.reset("sid")
    mk.trade("sid", "r1-win", "c#1", "buy", coins=1000)
    mk.update("r1-win", {"a#1": 0.95, "b#1": 0.05, "c#1": 0.0})   # c retired: worth nothing now
    assert mk.net_worth("sid") < 100
    mk.reset("sid")
    assert mk.wallet("sid")["cash"] == 100 and mk.portfolio("sid")["open"] == []
    mk.settle("r1-win", "c#1")                                     # the given-up position pays nothing
    assert mk.wallet("sid")["cash"] == 100


def test_transfer_moves_coins_between_players(mk):
    rec = mk.transfer("sid", "will", 250, users={"sid", "will"})
    assert rec["coins"] == 250
    assert mk.wallet("sid")["cash"] == pytest.approx(750) and mk.wallet("will")["cash"] == pytest.approx(1250)
    with pytest.raises(E.TradeError):
        mk.transfer("sid", "will", 5000, users={"sid", "will"})    # more than you have
    with pytest.raises(E.TradeError):
        mk.transfer("sid", "nobody", 5, users={"sid", "will"})     # no such player
    with pytest.raises(E.TradeError):
        mk.transfer("sid", "sid", 5, users={"sid", "will"})        # yourself
    with pytest.raises(E.TradeError):
        mk.transfer("sid", "will", 0.5, users={"sid", "will"})     # too small
    assert mk.wallet("sid")["cash"] + mk.wallet("will")["cash"] == pytest.approx(2000)   # coins are conserved


def test_history_and_persistence(mk, tmp_path):
    mk.clock.t += 5
    mk.trade("sid", "r1-win", "a#1", "buy", coins=100)
    mk.clock.t += 11
    mk.update("r1-win", {"a#1": 0.6, "b#1": 0.3, "c#1": 0.1})
    h = mk.markets["r1-win"]["hist"]
    assert len(h["t"]) == 2 and h["p"]["a#1"][0] == pytest.approx(0.5) and h["p"]["a#1"][1] > 0.5   # trading moved it
    again = E.Markets(mk.dir, clock=Clock())
    again.load()
    assert again.markets["r1-win"]["pos"]["sid"]["a#1"]["sh"] > 0
    assert again.markets["r1-win"]["q"] == pytest.approx(mk.markets["r1-win"]["q"])
    assert os.path.exists(os.path.join(mk.dir, "trades.jsonl"))


def test_late_team_is_added_as_an_outcome(mk):
    mk.set_outcomes("r1-win", CARS + [{"car": "d#1", "owner": "d"}])
    assert "d#1" in mk.markets["r1-win"]["outcomes"]
    assert sum(o["p"] for o in mk.markets["r1-win"]["outcomes"].values()) == pytest.approx(1.0, abs=1e-5)


def test_old_markets_load_at_their_last_price(tmp_path):
    d = tmp_path / "markets"
    d.mkdir()
    (d / "markets.json").write_text(json.dumps({"markets": {"x": {
        "id": "x", "kind": "race", "race_id": "r", "title": "t", "status": "open", "opened_at": 0, "closed_at": None,
        "settled_at": None, "winner": None, "hist": {"t": [], "p": {}}, "pos": {}, "volume": 0, "trades": 0, "info": {},
        "outcomes": {"a#1": {"car": "a#1", "p": 0.7}, "b#1": {"car": "b#1", "p": 0.3}}}}}))
    m = E.Markets(str(d), clock=Clock())
    m.load()
    m.update("x")
    assert m.markets["x"]["outcomes"]["a#1"]["p"] == pytest.approx(0.7, abs=1e-6)



# ---------------------------------------------------------------- the model's features
def _snap(**kw):
    cars = [
        {"name": "a#1", "owner": "a", "num": 1, "laps": 10, "s": 500.0, "st": "track", "tyre": "medium", "wear": 0.2,
         "dmg": 0.0, "last": 60.0, "best": 59.0, "stops": 1, "pitreq": False, "bat": 0.5, "pen": 0.0, "age": 4},
        {"name": "b#1", "owner": "b", "num": 1, "laps": 10, "s": 300.0, "st": "track", "tyre": "soft", "wear": 0.1,
         "dmg": 0.1, "last": 60.5, "best": 59.5, "stops": 1, "pitreq": False, "bat": None, "pen": 5.0, "age": 2},
        {"name": "c#1", "owner": "c", "num": 1, "laps": 7, "s": 100.0, "st": "retired", "tyre": "hard", "wear": 0.6,
         "dmg": 1.0, "last": None, "best": 61.0, "stops": 0, "pitreq": False, "bat": None, "pen": 0.0, "age": 7},
    ]
    s = {"cars": cars, "quali": {"a#1": 58.0, "b#1": 58.5}, "weather": {"rain": 0.0, "wetness": 0.0},
         "now": 100.0, "race": {"laps_total": 50, "type": "street", "quali_ends_at": None}, "ratings": {"a": 0.8}}
    s.update(kw)
    return s


def test_features_leave_out_retired_cars_and_probabilities_sum_to_one():
    names, rows = W.race_features(_snap(), 4000.0)
    assert names == ["a#1", "b#1"] and len(rows[0]) == len(W.RACE_FEATURES)
    model = {"mu": [0.0] * len(W.RACE_FEATURES), "sd": [1.0] * len(W.RACE_FEATURES),
             "layers": [[[[0.1] * len(W.RACE_FEATURES)] * 3, [0.0] * 3], [[[1.0, -1.0, 0.5]], [0.0]]]}
    p = W.predict({"race": model}, "race", _snap(), 4000.0)
    assert set(p) == {"a#1", "b#1"} and sum(p.values()) == pytest.approx(1.0)
    assert W.predict({}, "race", _snap(), 4000.0) == {"a#1": 0.5, "b#1": 0.5}


def test_pre_race_grid_follows_quali_then_form():
    entries = [{"name": n, "owner": n[0], "api": 2} for n in ("c#1", "b#2", "a#1", "b#1")]
    snap = W.pre_race_snap(entries, {"quali": {"b#1": 50.0, "a#1": 51.0}, "ratings": {"c": 0.9}}, 4000.0)
    assert [c["name"] for c in snap["cars"]] == ["b#1", "b#2", "a#1", "c#1"]
    names, _ = W.race_features(snap, 4000.0)
    assert len(names) == 4


def test_a_pit_lane_starter_does_not_lead_at_lights_out():
    """Grid cars sit just behind the line (s < 0); a car left in its box sits just past it. It starts last."""
    entries = [{"name": n, "owner": n[0], "api": 1} for n in ("a#1", "b#1", "c#1")]
    snap = W.pre_race_snap(entries, {"quali": {"a#1": 50.0, "b#1": 51.0}}, 4000.0)
    snap["cars"][2].update(st="boxed", s=60.0)
    names, rows = W.race_features(snap, 4000.0)
    f = dict(zip(names, rows))
    lead, rank = W.RACE_FEATURES.index("is_leader"), W.RACE_FEATURES.index("rank_frac")
    assert f["a#1"][lead] == 1 and f["c#1"][lead] == 0 and f["c#1"][rank] == 1.0
    snap["cars"][2].update(laps=3)      # a normal stop later in the race keeps its real place
    names, rows = W.race_features(snap, 4000.0)
    assert dict(zip(names, rows))["c#1"][lead] == 1


def test_team_form():
    res = [{"rows": [{"owner": "a", "pos": 1}, {"owner": "b", "pos": 2}, {"owner": "a", "pos": 3}]},
           {"abandoned": True, "rows": [{"owner": "b", "pos": 1}, {"owner": "a", "pos": 2}]}]
    f = W.team_form(res, prior=2.0)
    assert f["a"] == pytest.approx(2 / 3, abs=1e-4) and f["b"] == pytest.approx(1 / 3, abs=1e-4)
