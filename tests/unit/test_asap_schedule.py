"""Fast local testing (PITWALL_DEMO + PITWALL_FAST): the next race is right there once a break starts."""
from types import SimpleNamespace

from race import schedule as SCHED


def test_next_race_only_in_a_break_and_stable_until_it_starts():
    d = SimpleNamespace(phase="race")
    s = SCHED.AsapSchedule(lambda: d, lead=10.0)
    assert s.next_slot(1000.0) is None                      # mid-race: nothing to announce
    d.phase = "break"
    a = s.next_slot(1000.0)
    assert a["reveal_at"] == 1000.0 and a["quali_at"] == 1010.0
    assert s.next_slot(1005.0) is a                         # the same race until its qualifying starts
    d.phase = "quali"
    assert s.next_slot(1011.0) is None
    d.phase = "break"
    b = s.next_slot(2000.0)
    assert b["race_id"] != a["race_id"] and b["type"] != a["type"]
    assert not s.is_overnight(2000.0) and s.day() == [b]
