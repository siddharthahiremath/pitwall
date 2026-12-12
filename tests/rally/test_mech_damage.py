"""The vital components: a tough engine that wrecks the car when it goes first, a gearbox/diff that takes the knocks from
underneath, and a cracked windscreen that hides the road from the driver."""
from rally.botview import GLASS_MIN_SIGHT, glass_sight
from rally.car import ENGINE_TOUGH, RallyCar


def _hurt(bx, by, bz, amt, kind="impact"):
    c = RallyCar(1, "t", 1)
    c.hurt(bx, by, bz, amt, kind)
    return c.parts


def test_the_engine_takes_a_reduced_share_of_a_hit():
    c = RallyCar(1, "t", 1)
    c._add("engine", 0.5)
    assert abs(c.parts["engine"] - 0.5 * ENGINE_TOUGH) < 1e-9 and ENGINE_TOUGH < 1.0
    c._add("transmission", 0.5)
    assert c.parts["transmission"] == 0.5                     # only the engine is tougher


def test_an_engine_that_blows_first_wrecks_the_car():
    c = RallyCar(1, "t", 1)
    c.parts["transmission"] = 0.3
    while c.parts["engine"] < 1.0:
        c._add("engine", 0.2)
    assert c.engine_first and c.wrecked
    c.repair()
    assert not c.engine_first and not c.wrecked


def test_an_engine_that_goes_after_the_gearbox_does_not_wreck_on_its_own():
    c = RallyCar(1, "t", 1)
    c._add("transmission", 1.0)
    while c.parts["engine"] < 1.0:
        c._add("engine", 0.2)
    assert not c.engine_first and not c.wrecked              # steering still works: the old rule (all three) applies
    c._add("steering", 1.0)
    assert c.wrecked


def test_hits_from_underneath_reach_the_gearbox_and_diff():
    low = _hurt(1.2, 0.0, -0.3, 0.2)
    high = _hurt(1.2, 0.0, 0.3, 0.2)
    assert low["transmission"] > 0.0 and high["transmission"] == 0.0
    small = _hurt(0.0, 0.0, -0.3, 0.02, "land")              # even a small landing bottoms the floor pan out a bit
    assert small["transmission"] > 0.0
    roll = _hurt(0.0, 0.5, -0.3, 0.2, "ground")
    assert roll["transmission"] > 0.0


def test_a_cracked_windscreen_shortens_the_drivers_sight():
    car = {"components": {"glass": 0.0}}
    assert glass_sight(car, 80.0) == 80.0
    car["components"]["glass"] = 0.1                         # a chip: no effect
    assert glass_sight(car, 80.0) == 80.0
    car["components"]["glass"] = 0.5
    mid = glass_sight(car, 80.0)
    car["components"]["glass"] = 0.95
    worst = glass_sight(car, 80.0)
    assert 80.0 > mid > worst >= GLASS_MIN_SIGHT
    assert glass_sight(car, 12.0) == 12.0                    # never longer than the weather/dust already allows
    assert glass_sight({"components": {"glass": float("nan")}}, 80.0) == 80.0
    assert glass_sight({}, 80.0) == 80.0


def test_the_sim_tows_a_car_whose_engine_blew_first():
    from rally.sim import RallySim
    from rally.stage import Stage
    sim = RallySim(None, demo=True, seed=5, field=0, save=False)
    sim.add_team("t")
    sim.new_event()
    sim.begin_service()
    sim.stage = Stage(3, theme="forest", length=1500)
    e = next(iter(sim.entries.values()))
    e.status = "running"
    c = e.car
    c.place(sim.stage, 300.0, 0.0, 20.0)
    while c.parts["engine"] < 1.0:
        c._add("engine", 0.25)
    sim.rules_after(e, sim.clock)
    assert e.wreck_t is not None and "engine blown" in e.wreck_why
