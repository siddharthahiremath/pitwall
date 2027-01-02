"""race/voice.py: who sounds like whom, the radio chain, and that a missing model means a quiet 501 (no model needed here)."""
import numpy as np

from race import voice as V


def test_spoken_car_names():
    from race import speech_text as ST
    want = {"rookie4#1": "Rookie", "wrecker4#2": "Wrecker", "crashy#1": "Crashy", "v19#2": "Vee nineteen",
            "ohhorizon#3": "Ohhorizon", "pyzerest#1": "Pyzerest"}
    for raw, said in want.items():
        assert ST.short_name(raw)[0] == said, raw
        assert "hash" not in said.lower() and "#" not in said
    names = ST.Names(list(want))
    assert [names.say(n) for n in want] == list(want.values())
    assert ST.short_name("WILL#1")[0] == "Will" and ST.short_name("camelCaseBot#4")[0] == "Camel" and ST.short_name("x7#1")[0] == "Ex seven"
    both = ST.Names(["crashy#1", "crashy#2", "v19#1", "v19#2"])                  # two cars with one short name
    assert both.say("crashy#2") == "Crashy two" and both.say("v19#1") == "Vee nineteen number one"
    t = ST.speakable("Gap to v18#1 is +1.2s, crashy#2 is closing.", ["v18#1", "crashy#1", "crashy#2"], "p", 0.3, "s")
    assert "#" not in t and "plus one point two" in t and "Crashy two" in t and "Vee eighteen" in t


def test_spoken_numbers():
    from race import speech_text as ST
    assert ST.say_numbers("P3, L5, 105°C, 2 laps, 1.8") == "P three, lap five, a hundred and five degrees, two laps, one point eight"
    assert ST.say_numbers("+1.2s") == "plus one point two"
    assert ST.say_numbers("DRS and ERS") == "D R S and E R S"


def test_questions_stay_questions_through_styling():
    from race import speech_text as ST
    for seed in range(60):
        for role in ("d", "p"):
            for u in (0.2, 0.5, 0.9):
                out = ST.speakable("Where's crashy#2? How far back is he?", ["crashy#2"], role, u, str(seed), own_name="a#1")
                assert out.count("?") == 2, out
    assert ST.kind_of_sentence("What's the gap?") == "q_wh" and ST.kind_of_sentence("Are we boxing?") == "q_yn"
    assert ST.kind_of_sentence("Box, box.") == "stmt" and ST.urgency(2, "puncture", "Puncture!") > ST.urgency(0, "ask_gap", "How close?")


def test_world_question_rise_and_statement_fall():
    from race import prosody as PR
    if not PR.available():
        return
    sr = 24000
    t = np.arange(int(sr * 1.2)) / sr
    f = 140 + 10 * np.sin(2 * np.pi * 2 * t)                              # a flat-ish synthetic voice
    x = (np.sin(2 * np.pi * np.cumsum(f) / sr) + 0.5 * np.sin(4 * np.pi * np.cumsum(f) / sr)).astype(np.float32) * 0.3
    q = PR.edit(x, sr, k=1.5, kind="q_yn")
    s = PR.edit(x, sr, k=1.5, kind="stmt")
    assert PR.end_rise(q, sr) >= 3.0 and PR.end_rise(s, sr) <= 0.0


def test_every_car_gets_its_own_voice_and_teammates_differ(tmp_path):
    vs = V.Voices(str(tmp_path / "v.json"))
    names = ["WILL#%d" % i for i in (1, 2, 3)] + ["Apex#1", "Apex#2", "Nova#1", "Nova#2", "Ember#1", "Verdant#1", "Zed#1"]
    specs = {n: vs.driver(n) for n in names}
    assert len({s[0] for s in specs.values()}) == len(names)            # distinct base voices while the pool lasts
    assert len({s[:5] for s in specs.values()}) == len(names)
    assert vs.driver("WILL#1") == specs["WILL#1"]                       # stable
    for team in ("WILL", "Apex", "Nova"):                               # the engineer is none of the team's drivers
        e = vs.engineer(team + "#9")
        assert e[0] not in {s[0] for n, s in specs.items() if n.startswith(team)}
    again = V.Voices(str(tmp_path / "v.json"))                          # remembered across restarts
    assert again.driver("Nova#2") == specs["Nova#2"]
    big = V.Voices()
    many = [big.driver("car%d" % i) for i in range(60)]                 # more cars than voices: reuse, but pitch/speed/mix differ
    assert len({m[:5] for m in many}) == 60


def test_chain_is_band_limited_and_bounded():
    sr = 24000
    t = np.arange(sr * 2) / sr
    x = 0.4 * np.sin(2 * np.pi * 220 * t) * (1 + np.sin(2 * np.pi * 3 * t)) + 0.1 * np.random.default_rng(1).standard_normal(len(t))
    for role in ("d", "p"):
        y = V.chain(x, sr, role, 7)
        assert y.dtype == np.float32 and np.abs(y).max() <= 1.0 and np.abs(y).max() > 0.5
        assert len(y) > 2 * V.SR_OUT
        X = np.abs(np.fft.rfft(y)) ** 2
        f = np.fft.rfftfreq(len(y), 1 / V.SR_OUT)
        assert X[f > 4000].sum() / X.sum() < 0.01 and X[f < 200].sum() / X.sum() < 0.02
        assert np.array_equal(y, V.chain(x, sr, role, 7))               # same seed, same clip


def test_no_model_means_unavailable(tmp_path):
    rv = V.RadioVoice(str(tmp_path))
    assert rv.available() is False and rv.request("a#1", "d", "Copy.") == (501, None)


def test_radio_endpoint_helper_is_quiet_without_voice(tmp_path, monkeypatch):
    import server as S
    monkeypatch.setattr(S, "VOICE", V.RadioVoice(str(tmp_path)))
    assert S.radio_clip(1) == (501, None)


def test_voice_is_parked_off_by_default(monkeypatch):
    import server as S
    monkeypatch.setattr(S, "VOICE", None)   # what the server builds without PITWALL_VOICE=1
    assert S.radio_clip(1) == (501, None)


# ---------------------------------------------------------------- prewarm queue (a stand-in engine, no model)
class FakeVoice(V.RadioVoice):
    def __init__(self, tmp, delay=0.0):
        super().__init__(str(tmp), chatterbox=False)
        self.delay, self.log, self.hold = delay, [], None
        self.tts = object()                                       # no model load

    def available(self):
        return True

    def render(self, spec, spoken, role, key, urg, engine=None):
        if self.hold is not None:
            self.hold.wait(10.0)
        import time
        time.sleep(self.delay)
        self.log.append((spoken, engine))
        return b"MP3:" + spoken.encode(), engine or "kokoro"


def _wait_for(cond, secs=5.0):
    import time
    end = time.time() + secs
    while time.time() < end:
        if cond():
            return True
        time.sleep(0.02)
    return False


def test_prewarm_makes_the_clip_before_anyone_asks(tmp_path):
    fv = FakeVoice(tmp_path)
    fv.prewarm("a#1", "p", "Box this lap.", pr=2, kind="box")
    assert _wait_for(lambda: fv.stats["made"] == 1)
    code, data = fv.request("a#1", "p", "Box this lap.", pr=2, kind="box", wait=1.0)
    assert code == 200 and data.startswith(b"MP3:")
    assert fv.stats["made"] == 1 and fv.stats["cached"] == 1          # served from the cache, not made twice


def test_request_joins_the_job_already_running(tmp_path):
    import threading
    fv = FakeVoice(tmp_path)
    fv.hold = threading.Event()
    fv.prewarm("a#1", "d", "Copy.", pr=2)
    assert _wait_for(lambda: bool(fv.jobs))
    out = []
    t = threading.Thread(target=lambda: out.append(fv.request("a#1", "d", "Copy.", pr=2, wait=5.0)))
    t.start()
    fv.hold.set()
    t.join(6.0)
    assert out and out[0][0] == 200 and len(fv.log) == 1


def test_queue_is_bounded_and_drops_the_oldest(tmp_path):
    import threading
    fv = FakeVoice(tmp_path)
    fv.hold = threading.Event()                                       # the worker is stuck on the first line
    fv.prewarm("a#1", "p", "Line zero.", pr=2)
    assert _wait_for(lambda: len(fv.jobs) == 1 and not fv.pend)
    for i in range(1, 15):
        fv.prewarm("a#1", "p", "Line number %s here." % "abcdefghijklmnop"[i], pr=2)
    assert len(fv.pend) <= V.RadioVoice.PRE_MAX and fv.stats["dropped"] >= 5
    fv.hold.set()
    assert _wait_for(lambda: not fv.jobs)
    said = [s for s, _ in fv.log]
    assert "Line number o here." in " ".join(said) and "Line number b here." not in " ".join(said)     # newest kept, oldest dropped


def test_backlog_uses_the_fast_engine_and_idle_does_not(tmp_path):
    import threading
    fv = FakeVoice(tmp_path)
    fv.hold = threading.Event()
    fv.prewarm("a#1", "p", "First one.", pr=2)
    assert _wait_for(lambda: len(fv.jobs) == 1)
    for w in ("alpha", "bravo", "charlie", "delta", "echo"):
        fv.prewarm("a#1", "p", "Line %s." % w, pr=2)
    fv.hold.set()
    assert _wait_for(lambda: not fv.jobs and len(fv.log) >= 5)
    assert fv.log[1][1] == "kokoro"                                   # a queue behind it: Kokoro
    assert fv.log[-1][1] is None                                      # the last has nobody behind it: the default engine


def test_unwatched_low_priority_lines_are_skipped_when_busy(tmp_path):
    import threading
    fv = FakeVoice(tmp_path)
    fv.hold = threading.Event()
    fv.prewarm("a#1", "p", "Busy line.", pr=0)                        # idle: made
    assert _wait_for(lambda: len(fv.jobs) == 1)
    fv.prewarm("z#1", "p", "Not watched, calm.", pr=0)
    fv.prewarm("a#1", "p", "Another calm.", pr=0)
    fv.prewarm("a#1", "p", "Another calm two.", pr=0)
    fv.hold.set()
    assert _wait_for(lambda: not fv.jobs)
    assert fv.stats["skipped"] >= 1 or fv.stats["made"] <= 2


def test_request_waits_long_enough_for_a_slow_line(tmp_path):
    fv = FakeVoice(tmp_path, delay=1.2)
    assert V.RadioVoice.WAIT_S >= 20.0
    code, data = fv.request("a#1", "d", "Slow one.", pr=1)
    assert code == 200 and data


def test_latency_is_recorded(tmp_path):
    fv = FakeVoice(tmp_path, delay=0.1)
    fv.prewarm("a#1", "p", "Timed line.", pr=2, kind="box")
    assert _wait_for(lambda: fv.stats["lat"])
    rec = fv.stats["lat"][0]
    assert rec["pre"] is True and rec["kind"] == "box" and rec["lat"] >= 0.1


def test_a_waiting_request_jumps_the_queue(tmp_path):
    import threading
    fv = FakeVoice(tmp_path)
    fv.hold = threading.Event()
    fv.prewarm("a#1", "p", "Holding the worker.", pr=2)
    assert _wait_for(lambda: len(fv.jobs) == 1 and not fv.pend)
    for w in ("one", "two", "three"):
        fv.prewarm("a#1", "p", "Queued line %s." % w, pr=2)
    out = []
    t = threading.Thread(target=lambda: out.append(fv.request("a#1", "p", "Queued line three.", pr=2, wait=6.0)))
    t.start()
    assert _wait_for(lambda: fv.pend and fv.pend[0][2].startswith("Queued line three"))
    fv.hold.set()
    t.join(8.0)
    assert out and out[0][0] == 200
    assert [s for s, _ in fv.log][1].startswith("Queued line three")


def test_chatterbox_is_measured_again_after_a_slow_spell(tmp_path):
    import time
    cb = V.CBEngine(str(tmp_path))
    cb.state, cb.ema = "ready", V.CB_MAX_SECS + 2.0
    cb.retry_at = time.time() + 30.0
    assert cb.ready() is False                                        # too slow: Kokoro for now
    cb.retry_at = time.time() - 1.0
    assert cb.ready() is True                                         # but it is tried again, not shut out for good
    cb.warm = True
    assert cb.ready() is False                                        # never while it is warming up
    assert V.CBEngine.timeout_for("Box.") >= 5.0 and V.CBEngine.timeout_for("x" * 500) <= 12.0


def test_pace_speeds_up_the_talking_but_keeps_the_pauses():
    import numpy as np
    from race import prosody as PR
    sr = 16000
    t = np.arange(int(0.8 * sr)) / sr
    talk = (0.5 * np.sin(2 * np.pi * 180 * t) * (1 + 0.3 * np.sin(2 * np.pi * 4 * t))).astype(np.float32)
    gap, long_gap = np.zeros(int(0.25 * sr), np.float32), np.zeros(int(1.2 * sr), np.float32)
    x = np.concatenate([talk, gap, talk, long_gap, talk])
    y, tempo, rate = PR.pace(x, sr, syll=12, target=7.0, max_pause=0.3)
    assert 1.2 < tempo <= 1.3 and abs(rate - 5.0) < 0.3
    pauses = [(b - a) / sr for p, a, b in PR.segments(y, sr) if p]
    assert len(pauses) == 2 and abs(pauses[0] - 0.25) < 0.03 and abs(pauses[1] - 0.3) < 0.03      # kept, the long one capped
    talk_after = sum(b - a for p, a, b in PR.segments(y, sr) if not p) / sr
    assert abs(talk_after - 2.4 / tempo) < 0.1


def test_disfluencies_are_occasional_stable_and_keep_questions():
    from race import speech_text as ST
    lines = ["I'm coming in. Box, box.", "Is he catching me?", "The rear is gone, I can't hold it.", "What's the gap behind?"]
    n = hes = 0
    for t in lines:
        for seed in range(40):
            for role, u in (("d", 0.3), ("d", 0.7), ("p", 0.3)):
                a = ST.speakable(t, [], role, u, str(seed))
                assert a == ST.speakable(t, [], role, u, str(seed)) and a.count("?") == t.count("?")
                n += 1
                hes += a != ST.style(t, role, u, str(seed))
    assert 0.08 < hes / n < 0.5


def test_designed_voices_are_described_not_copied(tmp_path):
    from race import voice as V
    a = V.describe(("am_adam", "am_onyx", 0.1, 1.1, 1.0, "en-us"), "d")
    b = V.describe(("bf_emma", "bf_emma", 0.1, 1.0, 1.0, "en-gb"), "p")
    assert a == V.describe(("am_adam", "am_onyx", 0.1, 1.1, 1.0, "en-us"), "d") and a[0] != a[1]
    assert " man " in a[0] and "racing driver" in a[0] and "British woman" in b[0] and "race engineer" in b[0]
    d = V.Designer(str(tmp_path))                     # no venv-qwen here: nothing is queued, callers keep the Kokoro reference
    assert not d.installed and d.ref(("am_adam",), "d", True) is None and not d.q
