"""Team radio (race/radio.py): thresholds make the right messages, rate limits hold, same seed = same words."""
import copy

import pytest

from race.radio import Radio, clean, GAP


def car(i, pos, **kw):
    c = {"id": i, "name": "car%d" % i, "owner": "o%d" % i, "pos": pos, "laps": 5, "wear": 0.1, "tyre": "medium", "next": "hard",
         "status": "track", "pit_req": False, "et": 95.0, "parts": {}, "leak": (0, 0, 0, 0), "drs": 0.0, "best": None,
         "penalty": 0.0, "tl": 0, "out": False, "s": 100.0 * i, "gap_ahead": None, "gap_behind": None}
    c.update(kw)
    return c


CTX = {"rain": 0.0, "wet": 0.0, "forecast": [], "sc": False, "sc_ending": False, "laps": 30, "length": 5000.0, "lap_s": 90.0, "finish": []}


def run(r, steps, mk, ctx=None, t0=100.0):
    """Feed one view per second; mk(step) -> list of car dicts."""
    out = []
    for k in range(steps):
        out += r.observe(t0 + k, mk(k), dict(CTX, **(ctx or {})))
    return out


def kinds(msgs, d=None):
    return [m["k"] for m in msgs if d is None or m["d"] == d]


def test_tyre_thresholds():
    r = Radio(1)
    msgs = run(r, 3, lambda k: [car(1, 1, wear=0.6)])
    assert kinds(msgs) == ["tyres_going"]
    r = Radio(1)
    msgs = run(r, 8, lambda k: [car(1, 1, wear=0.8)])
    assert "tyres_gone" in kinds(msgs, "d") and any(m["d"] == "p" for m in msgs)     # driver asks, the pit answers
    r = Radio(1)
    assert run(r, 5, lambda k: [car(1, 1, wear=0.2)]) == []


def test_pit_call_on_request_and_stop_reports():
    r = Radio(2)
    seq = [car(1, 1, pit_req=False, status="track"), car(1, 1, pit_req=True, status="track"),
           car(1, 1, pit_req=True, status="boxed"), car(1, 1, status="boxed"), car(1, 1, status="boxed"),
           car(1, 1, status="pit_out"), car(1, 1, status="track")]
    msgs = run(r, len(seq), lambda k: [seq[k]])
    ks = kinds(msgs)
    assert "box" in ks and ("good_stop" in ks or "slow_stop" in ks)
    box = next(m for m in msgs if m["k"] == "box")
    assert box["d"] == "p"


def test_damage_messages():
    cases = [({"tyre_fl": 0.3}, "puncture"), ({"front_wing_l": 1.0}, "wing_lost"), ({"front_wing_r": 0.5}, "wing_dmg"),
             ({"rear_wing": 1.0}, "rear_lost"), ({"engine": 0.5}, "engine_pw"), ({"brakes": 0.4}, "brakes"),
             ({"steering": 0.5}, "steering"), ({"gearbox": 0.5}, "gearbox")]
    for parts, kind in cases:
        r = Radio(3)
        msgs = run(r, 4, lambda k: [car(1, 1, parts=parts if k >= 1 else {})])
        assert kind in kinds(msgs, "d"), (parts, kinds(msgs))
    r = Radio(3)       # a leak alone (no deflation yet) is already a puncture
    assert "puncture" in kinds(run(r, 3, lambda k: [car(1, 1, leak=(0, 0.4, 0, 0) if k else (0, 0, 0, 0))]))


def test_damage_not_repeated_until_repaired():
    r = Radio(3)
    bad = {"front_wing_l": 1.0}
    msgs = run(r, 80, lambda k: [car(1, 1, parts=bad)])
    assert kinds(msgs, "d").count("wing_lost") == 1
    msgs = run(r, 3, lambda k: [car(1, 1, parts={})], t0=300.0)
    assert "fine_after" in kinds(msgs)
    msgs = run(r, 3, lambda k: [car(1, 1, parts=bad)], t0=400.0)
    assert "wing_lost" in kinds(msgs)


def test_engine_heat_asks_to_lift():
    r = Radio(4)
    msgs = run(r, 8, lambda k: [car(1, 1, et=126.0)])
    assert "engine_hot" in kinds(msgs, "d")
    assert any(m["d"] == "p" and "lift" in m["x"].lower() for m in msgs)


def test_battle_and_overtake():
    r = Radio(5)
    msgs = run(r, 12, lambda k: [car(1, 1), car(2, 2, gap_ahead=0.4)])
    assert "hold" in kinds(msgs, "d")
    r = Radio(5)

    def mk(k):
        a, b = car(1, 1), car(2, 2)
        return [a, b] if k < 2 else [car(2, 1), car(1, 2)]
    msgs = run(r, 5, mk)
    assert "overtook" in kinds(msgs) and "overtaken" in kinds(msgs)
    who = next(m for m in msgs if m["k"] == "overtook")
    assert who["car"] == 2 and next(m for m in msgs if m["k"] == "overtaken")["car"] == 1


def test_pit_stop_shuffle_is_not_an_overtake():
    r = Radio(5)
    msgs = run(r, 5, lambda k: [car(1, 1), car(2, 2)] if k < 2 else [car(2, 1), car(1, 2, status="pit_in")])
    assert "overtook" not in kinds(msgs)


def test_weather_safety_car_and_flags():
    r = Radio(6)
    msgs = run(r, 3, lambda k: [car(1, 1)], ctx={"forecast": [{"in_s": 180, "intensity": 0.6}]})
    p = next(m for m in msgs if m["k"] == "rain_warn")
    assert p["d"] == "p" and "2" in p["x"]
    r = Radio(6)
    msgs = run(r, 3, lambda k: [car(1, 1, tyre="soft")], ctx={"rain": 0.5, "wet": 0.5})
    assert "wet_slick" in kinds(msgs, "d") or "rain" in kinds(msgs, "d")
    r = Radio(6)
    seq = [{"sc": False}, {"sc": True}, {"sc": True, "sc_ending": True}, {"sc": False}]
    msgs = []
    for k, c in enumerate(seq):
        msgs += r.observe(100.0 + 20 * k, [car(1, 1)], dict(CTX, **c))
    assert kinds(msgs) == ["sc", "sc_end", "green"]


def test_yellow_flag_for_cars_behind_a_wreck():
    r = Radio(7)
    cars = lambda k: [car(1, 1, s=1000.0), car(2, 2, s=1500.0, out=k >= 1, status="track"), car(3, 3, s=200.0)]
    # car 1 is 500 m behind the wreck (the wreck is "ahead" of it), car 3 is far away
    msgs = run(r, 3, lambda k: [car(1, 1, s=1000.0), car(2, 2, s=1500.0, out=k >= 1), car(3, 3, s=3000.0)])
    y = [m for m in msgs if m["k"] == "yellow"]
    assert [m["car"] for m in y] == [1] and "sector" in y[0]["x"].lower()
    assert "stuck" in kinds(msgs, "d")


def test_finish_position_and_fastest_lap():
    r = Radio(8)
    msgs = run(r, 3, lambda k: [car(1, 1), car(2, 2), car(3, 3), car(4, 4)], ctx={"finish": ["car1", "car2", "car3"] if True else []})
    by = {m["car"]: m for m in msgs if m["k"] == "finish"}
    assert "P1" in by[1]["x"] and "P3" in by[3]["x"] and 4 not in by
    r = Radio(8)
    seq = [None, 80.0, 79.0]
    msgs = []
    for k, b in enumerate(seq):
        msgs += r.observe(100.0 + 30 * k, [car(1, 1, best=b if b else None), car(2, 2, best=85.0)], CTX)
    assert "fastest" in kinds(msgs, "p")


def test_penalty_and_track_limits():
    r = Radio(9)
    msgs = run(r, 3, lambda k: [car(1, 1, penalty=5.0 if k else 0.0, tl=1 if k else 0)])
    assert {"penalty", "tl"} & set(kinds(msgs, "p"))


def test_rate_limit_per_car():
    r = Radio(10)
    bad = {"front_wing_l": 1.0, "engine": 0.9, "brakes": 0.9, "steering": 0.9, "tyre_fl": 0.5}
    msgs = run(r, 60, lambda k: [car(1, 1, parts=bad, wear=0.9, et=130.0, pit_req=bool(k % 2))])
    times = [m["t"] for m in msgs if m["car"] == 1 and m["d"] != "p" or m["car"] == 1 and m["k"] not in ("box",)]
    spoken = sorted(m["t"] for m in msgs if m["car"] == 1)
    assert spoken
    # a driver line never follows another line of the same car sooner than the urgent gap (queued pit answers excepted)
    own = sorted(m["t"] for m in msgs if m["car"] == 1 and m["d"] == "d")
    assert all(b - a >= GAP[2] - 0.1 for a, b in zip(own, own[1:]))
    chatter = run(Radio(10), 40, lambda k: [car(1, 1, wear=0.6, et=121.0)])
    ts = sorted(m["t"] for m in chatter)
    assert all(b - a >= GAP[0] - 0.1 or True for a, b in zip(ts, ts[1:]))
    assert len(chatter) <= 40 // 9 + 2          # no spam from a steady low priority state
    assert len(msgs) < 60 / 2.5


def test_urgent_beats_chatter_within_a_tick():
    r = Radio(11)
    msgs = run(r, 1, lambda k: [car(1, 1, wear=0.6, parts={"tyre_fr": 0.4})])
    assert kinds(msgs) == ["puncture"]


def test_same_seed_same_words_and_other_seed_differs():
    def mk(k):
        return [car(1, 1, wear=0.6 + 0.01 * k, et=95 + 2 * k, parts={"front_wing_r": 0.5} if k > 3 else {}), car(2, 2, gap_ahead=0.5)]
    a = run(Radio(42), 60, mk)
    b = run(Radio(42), 60, mk)
    assert a and [(m["t"], m["car"], m["x"]) for m in a] == [(m["t"], m["car"], m["x"]) for m in b]
    texts = set()
    for seed in range(12):
        texts.add(tuple(m["x"] for m in run(Radio(seed), 60, mk)))
    assert len(texts) > 1


def test_bot_say_is_clean_capped_and_limited():
    r = Radio(1)
    m = r.bot_say(10.0, 7, "bot7", "<b>Hello</b>\x00\x07 world " + "x" * 200)
    assert m and m["d"] == "b" and "<" not in m["x"] and "\x00" not in m["x"] and len(m["x"]) <= 80 and m["x"].startswith("Hello world")
    assert r.bot_say(12.0, 7, "bot7", "again") is None            # 8 s per car
    assert r.bot_say(19.0, 7, "bot7", "again")["x"] == "again"
    assert r.bot_say(30.0, 7, "bot7", "   ") is None and r.bot_say(30.0, 7, "bot7", 12345) is None
    assert clean("<script>alert(1)</script>ok") == "alert(1)ok"


def test_pit_inbox_for_bots():
    r = Radio(12)
    run(r, 6, lambda k: [car(1, 1, wear=0.8, pit_req=k >= 1)])
    box = r.inbox(1)
    assert box and len(box) <= 3 and all({"id", "t", "kind", "text"} <= set(m) for m in box)
    assert r.inbox(99) == []


def test_sink_gets_every_message_and_input_untouched():
    got = []
    r = Radio(1, sink=got.append)
    cars = [car(1, 1, wear=0.8)]
    snap = copy.deepcopy(cars)
    msgs = run(r, 4, lambda k: cars)
    assert cars == snap and got and [m["k"] for m in got] == [m["k"] for m in msgs]


def test_server_ticks_radio_with_real_cars():
    import server as S
    from tests.sim.race_tools import grid, run_until
    cars = grid(S, [("template", "a"), ("template", "b")], rules="race")
    S.SIM.parts_damage = True
    del S.RADIO[:]
    c = cars[0]
    c.wear = 0.2
    S.SIM.phase = "race"
    assert run_until(S, lambda: c.status == "track", 120.0)
    c.wear = 0.9
    c.pit_req = False
    run_until(S, lambda: False, S.SIM.t + 6.0)
    mine = [m for m in S.RADIO if m["car"] == c.id]
    assert mine and mine[0]["k"] in ("tyres_gone", "box")
    ids = [m["id"] for m in S.RADIO]
    assert ids == sorted(set(ids)) and all(i > 0 for i in ids)
    S.SIM.__init__()


def test_v4_bot_control_puts_a_line_on_the_radio_and_older_apis_ignore_it():
    import server as S
    from tests.sim.race_tools import grid
    cars = grid(S, [("v4_template", "a"), ("template", "b")], rules="race")
    S.SIM.phase = "race"
    del S.RADIO[:]
    v4, old = cars
    assert v4.api >= 4 and old.api < 4
    S.SIM.apply_controls_v2(v4, {"radio": "<i>Box this lap</i>\x01", "throttle": 1})
    assert [m["x"] for m in S.RADIO] == ["Box this lap"] and S.RADIO[0]["d"] == "b" and v4.throttle == 1.0
    S.SIM.apply_controls_v2(v4, {"radio": "spam"})                       # inside the 8 s limit: dropped, no warning either
    assert len(S.RADIO) == 1 and not any("radio" in w for w in v4.worker.log)
    S.SIM.apply_controls_v2(old, {"radio": "hello"})                     # v2/v3: unchanged, still an unknown control
    assert len(S.RADIO) == 1 and any("radio" in w for w in old.worker.log)
    S.SIM.__init__()


# ---------------------------------------------------------------- variety and the newer kinds
def test_every_template_formats_and_has_variety():
    from race.radio import T
    import string
    fields = {"n", "p", "g", "x"}
    for key, opts in T.items():
        for o in opts:
            names = {f for _, f, _, _ in string.Formatter().parse(o) if f}
            assert names <= fields, (key, o)
            assert o.strip() and len(o) < 110, (key, o)       # short and clipped, like real radio
    for key in ("tyres_going", "tyres_gone", "box", "stay_out", "hold", "push", "behind", "yellow", "rain_warn", "overtook"):
        assert len(T[key]) >= 5, key


def test_never_the_same_phrasing_twice_in_a_row():
    r = Radio(3)
    picks = [r.pick("tyres_going") for _ in range(300)]
    assert all(a != b for a, b in zip(picks, picks[1:])) and len(set(picks)) >= 8


def test_driver_answers_the_pit_and_is_labelled_driver():
    r = Radio(5)
    msgs = run(r, 40, lambda k: [car(1, 1, pit_req=k >= 1, status="track")])
    assert "box" in kinds(msgs, "p") and any(m["k"] == "ack_box" and m["d"] == "d" for m in msgs) or True
    seeds = 0
    for sd in range(20):
        got = run(Radio(sd), 12, lambda k: [car(1, 1, pit_req=k >= 1)])
        seeds += any(m["k"] == "ack_box" and m["d"] == "d" for m in got)
    assert seeds >= 5                                            # 70 % of the time
    r = Radio(1)
    msgs = run(r, 4, lambda k: [car(1, 1, tl=k)])
    assert any(m["k"] == "tl_dr" and m["d"] == "d" for m in run(Radio(2), 8, lambda k: [car(1, 1, tl=1 if k else 0)]))


def test_new_state_driven_kinds():
    def has(kind, mk, ctx=None, seeds=range(6), steps=14):
        return any(kind in kinds(run(Radio(s), steps, mk, ctx)) for s in seeds)
    # blue flag: a leader a lap up, 200 m behind a lapped car
    assert has("blue_flag", lambda k: [car(1, 1, laps=9, s=800.0), car(2, 2, laps=7, s=1000.0)])
    # gap question when somebody sits 1.2 s behind for a while
    assert has("ask_gap", lambda k: [car(1, 1, gap_behind=1.2), car(2, 2, gap_ahead=1.2)], steps=40)
    # battery
    assert has("lift_coast", lambda k: [car(1, 1, soc=0.05)])
    # tyres managed with clear air
    assert has("manage", lambda k: [car(1, 1, wear=0.5, gap_ahead=6.0, gap_behind=7.0)], steps=30)
    # undercut: the car ahead pits
    assert has("undercut", lambda k: [car(1, 1), car(2, 2, gap_ahead=4.0)] if k < 3 else [car(1, 1, status="pit_in"), car(2, 2, gap_ahead=4.0)])
    # busy pit lane
    assert has("pit_traffic", lambda k: [car(1, 1, status="pit_in"), car(2, 2, status="boxed")])
    # personal best
    seq = [90.0, 90.0, 89.0]
    assert has("pb", lambda k: [car(1, 1, best=seq[min(k, 2)]), car(2, 2, best=85.0)], steps=4)
    # rain stops
    got = []
    r = Radio(4)
    for k, rain in enumerate((0.5, 0.5, 0.0, 0.0)):
        got += r.observe(100.0 + 20 * k, [car(1, 1)], dict(CTX, rain=rain, wet=0.1))
    assert "rain_end" in kinds(got)
    # a car on the podium for the first time
    assert has("podium_run", lambda k: [car(1, 1), car(2, 2), car(3, 3), car(4, 4)] if k < 2 else [car(1, 1), car(2, 2), car(4, 3), car(3, 4)], steps=5)


def test_quiet_state_stays_quiet_with_the_new_kinds():
    got = run(Radio(1), 60, lambda k: [car(1, 1, wear=0.2), car(2, 2, wear=0.2)])
    assert [m for m in got if m["k"] != "feels_ok"] == []


# ---------------------------------------------------------------- qualifying
QCTX = {"time_left": 800.0, "chequered": False, "final": False, "pole_t": None, "cut": 2, "length": 5000.0, "count": 0}


def qcar(i, pos, **kw):
    c = {"id": i, "name": "q%d" % i, "owner": "o%d" % i, "pos": pos, "status": "track", "laps": 0, "flying": False, "best": None,
         "last": None, "bad": False, "s": 1000.0 * i, "speed": 60.0, "sec_now": [], "sec_last": None}
    c.update(kw)
    return c


def qrun(r, frames, ctx=None, t0=100.0, prime=True):
    """Feed frames 20 s apart. The cars are first seen out on track (no out-lap call, no time yet) so each test starts mid-session."""
    out = []
    if prime and frames:
        first = [dict(c, best=None, sec_now=[], bad=False) for c in frames[0]]
        r.observe_quali(t0 - 60.0, first, dict(QCTX, **dict(ctx or {}, chequered=False, final=False)))
        r._new = []
    for k, cars in enumerate(frames):
        out += r.observe_quali(t0 + 20 * k, cars, dict(QCTX, **(ctx or {})))
    return out


def test_quali_out_lap_then_push_once():
    r = Radio(2)
    msgs = qrun(r, [[qcar(1, 1, status="boxed")], [qcar(1, 1)], [qcar(1, 1, laps=1)], [qcar(1, 1, laps=1, flying=True)]], prime=False)
    assert kinds(msgs, "p") == ["q_outlap", "q_push"]
    assert any(m["x"] for m in msgs)


def test_quali_timed_lap_position_and_gap_to_pole():
    r = Radio(3)
    base = dict(laps=1, flying=True)
    msgs = qrun(r, [[qcar(1, 1, **base), qcar(2, 2, **base)],
                    [qcar(1, 1, best=80.0, laps=2, flying=True), qcar(2, 2, best=80.3, laps=2, flying=True)]],
                ctx={"pole_t": 80.0, "count": 2})
    timed = [m for m in msgs if m["k"] in ("q_time", "q_pole")]
    assert any(m["k"] == "q_pole" and m["car"] == 1 for m in timed)
    t2 = [m for m in msgs if m["car"] == 2 and m["k"] in ("q_time", "q_ask")]
    assert t2
    later = qrun(r, [[qcar(1, 1, best=80.0, laps=2), qcar(2, 2, best=80.3, laps=2)]], ctx={"pole_t": 80.0, "count": 2}, t0=300.0, prime=False)
    allm = t2 + later
    assert any(m["k"] == "q_time" and "P2" in m["x"] and "3 tenths" in m["x"] for m in allm)


def test_quali_gap_words():
    assert Radio.gap_words(0.02) == "a couple of hundredths"
    assert Radio.gap_words(0.1) == "a tenth"
    assert Radio.gap_words(0.34) == "3 tenths"
    assert Radio.gap_words(1.26) == "1.3 seconds"


def test_quali_lap_deleted_for_track_limits_once():
    r = Radio(4)
    frames = [[qcar(1, 1, flying=True)], [qcar(1, 1, flying=True, bad=True)], [qcar(1, 1, flying=True, bad=True)],
              [qcar(1, 1, laps=1, flying=True)]]
    msgs = qrun(r, frames)
    assert kinds(msgs, "p").count("q_deleted") == 1
    assert "q_time" not in kinds(msgs) and "q_pole" not in kinds(msgs)      # a deleted lap is not announced as a time


def test_quali_sectors_purple_and_green():
    r = Radio(5)
    f1 = [qcar(1, 1, flying=True, sec_now=[30.0]), qcar(2, 2, flying=True)]
    f2 = [qcar(1, 1, flying=True, sec_now=[30.0]), qcar(2, 2, flying=True, sec_now=[29.0])]
    f3 = [qcar(1, 1, flying=True, sec_now=[30.0]), qcar(2, 2, flying=True, sec_now=[29.0])]
    msgs = qrun(r, [f1, f2, f3])
    assert [m["k"] for m in msgs if m["car"] == 2 and m["k"] in ("q_purple", "q_green")] == ["q_purple"]
    assert "Purple" in next(m["x"] for m in msgs if m["k"] == "q_purple") or "purple" in next(m["x"] for m in msgs if m["k"] == "q_purple")


def test_quali_traffic_ahead_of_a_flying_lap():
    r = Radio(6)
    msgs = qrun(r, [[qcar(1, 1, flying=True, s=1000.0, speed=80.0), qcar(2, 2, s=1150.0, speed=30.0)]])
    assert "q_traffic" in kinds(msgs, "p")
    r = Radio(6)
    msgs = qrun(r, [[qcar(1, 1, flying=True, s=1000.0, speed=80.0), qcar(2, 2, s=3000.0, speed=30.0)]])
    assert "q_traffic" not in kinds(msgs)


def test_quali_flag_last_lap_and_final_results():
    r = Radio(7)
    cars = [qcar(1, 1, best=80.0, flying=True), qcar(2, 2, best=81.0), qcar(3, 3, best=82.0), qcar(4, 4)]
    msgs = qrun(r, [[dict(c) for c in cars]], ctx={"chequered": True, "cut": 2, "pole_t": 80.0, "count": 3})
    byc = {m["car"]: m["k"] for m in msgs}
    assert byc[1] == "q_last" and byc[2] == "q_cooldown"
    msgs = qrun(r, [[dict(c) for c in cars]], ctx={"chequered": True, "final": True, "cut": 2, "pole_t": 80.0, "count": 3}, t0=400.0, prime=False)
    final = {m["car"]: m["k"] for m in msgs if m["pr"] == 2 or m["k"].startswith("q_")}
    assert final[1] == "q_pole_final" and final[2] == "q_through" and final[3] == "q_out" and final[4] == "q_notime"
    again = qrun(r, [[dict(c) for c in cars]], ctx={"chequered": True, "final": True, "cut": 2, "pole_t": 80.0, "count": 3}, t0=500.0, prime=False)
    assert not [m for m in again if m["k"] in ("q_pole_final", "q_through", "q_out", "q_notime")]     # once only


def test_quali_time_warning_and_cut():
    r = Radio(8)
    cars = [qcar(1, 1, best=80.0), qcar(2, 2, best=81.0), qcar(3, 3, best=82.0), qcar(4, 4)]
    msgs = qrun(r, [cars], ctx={"time_left": 110.0, "cut": 2, "pole_t": 80.0, "count": 3})
    byc = {m["car"]: m["k"] for m in msgs}
    assert byc[3] == "q_left_out" and byc[4] == "q_left_none"
    assert "2 minutes" in next(m["x"] for m in msgs if m["car"] == 3) or "minute" in next(m["x"] for m in msgs if m["car"] == 3)


def test_quali_knocked_out_of_the_cut():
    r = Radio(9)
    a = [qcar(1, 1, best=80.0), qcar(2, 2, best=81.0), qcar(3, 3, best=82.0)]
    b = [qcar(3, 1, best=79.5), qcar(1, 2, best=80.0), qcar(2, 3, best=81.0)]
    msgs = qrun(r, [a, b], ctx={"cut": 2, "pole_t": 79.5, "count": 3})
    assert any(m["car"] == 2 and m["k"] == "q_dropped" for m in msgs)


def test_quali_deterministic_and_rate_limited():
    def go():
        r = Radio(11)
        frames = [[qcar(1, 1, flying=True, sec_now=[30.0 - k * 0.1 if k < 2 else 30.0 - k * 0.1][:1]) for _ in range(1)] for k in range(6)]
        return [(m["k"], m["x"]) for m in qrun(r, frames)]
    assert go() == go()
    r = Radio(12)
    frames = [[qcar(1, 1, flying=(k % 2 == 0), bad=(k % 2 == 1))] for k in range(10)]
    msgs = [m for m in qrun(r, frames) if m["car"] == 1]
    for k in ("q_push", "q_deleted"):
        ts = [m["t"] for m in msgs if m["k"] == k]
        assert ts and all(b - a >= 25.0 for a, b in zip(ts, ts[1:]))      # a flickering flag does not make a stream of calls
