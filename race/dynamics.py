"""Shared race conditions. SI units except temperatures (C) and stored wear (0..1)."""
import math
import random

from race import aero as AERO
from race import weather as WX

OPTIMUM = {"soft": 86, "medium": 94, "hard": 101, "inter": 75, "wet": 65}
WHEELS = ("fl", "fr", "rl", "rr")
CELL = 40
WATER_CLEAR = {"soft": 0.4, "medium": 0.4, "hard": 0.4, "inter": 2.2, "wet": 4.5}   # mm of standing water the tread carries away


def reset_tyres(car, count=4):
    if count == 4:
        car.temps = [72.] * 4
        car.wears = [0.] * 4
        car.loads = [0.25] * 4
        car.wheel_grip = [1.] * 4
    elif count == 2:
        for i in sorted(range(4), key=car.wears.__getitem__, reverse=True)[:2]:
            car.temps[i], car.wears[i] = 72., 0.
    car.wear = sum(car.wears) / 4


def thermal_grip(temp, compound):
    delta = temp - OPTIMUM[compound]
    return 1 - min(.27, (max(0., abs(delta) - 8) / (88 if delta < 0 else 67)) ** 2)


def update_wheels(c, dt, usage, wear, road_temp, wet):
    # Positive lateral acceleration is a left turn, loading the right wheels.
    front = .5 - .15 * math.tanh(c.a_long / 18)
    right = .5 + .22 * math.tanh(c.a_lat / 22)
    c.loads = [front*(1-right), front*right, (1-front)*(1-right), (1-front)*right]
    bias = (c.brake_bias - .5) * c.brake
    cooling = .013 + min(110, c.speed) * .00013 + .012 * wet
    for i, load in enumerate(c.loads):
        effort = 4 * load * (1 + (bias if i < 2 else -bias))
        # dirty air: the car slides on a front axle that has lost downforce, so the fronts cook more than the rears
        dirt = 1 + getattr(c, "dirty", 0.) * (.30 if i < 2 else .12)
        heat = (.34 + 2.15 * usage**2 + 3 * c.sliding) * effort * min(1., c.speed / 15) * dirt
        temp = c.temps[i] = min(170., c.temps[i] + dt * (heat - cooling * (c.temps[i] - road_temp)))
        hot = max(0., temp - OPTIMUM[c.compound] - 10)
        c.wears[i] = min(1., c.wears[i] + wear * effort * (1 + .025 * hot))
    c.wear = sum(c.wears) / 4


def wake(car, traffic):
    """Strongest wake, tapered by distance, lateral separation and leader speed."""
    strength = 0.
    for other in traffic:
        if other is car or other.ghost or other.speed < 15:
            continue
        dx, dy = car.x - other.x, car.y - other.y
        if dx*dx + dy*dy > 85**2 or math.cos(car.h - other.h) < .85:
            continue
        fx, fy = math.cos(other.h), math.sin(other.h)
        gap = -(dx * fx + dy * fy)
        if 3 < gap < 80:
            side = abs(dx * fy - dy * fx)
            strength = max(strength, (1 - gap / 80) * (1 - side / (2.5 + gap*.03)) * min(1., other.speed / 55))
    return strength


class Conditions:
    """Three lines per section, ordered right to left. Traffic clears water and loose rubber.

    Standing water (deep = True, the Sim.vdyn car): every section and line has a `pool` number, how much it holds water
    (most of the track drains, a few places are low spots), fixed per track and race. The depth there is
        depth_mm = (1 - 0.8 cleared) (wet (1.2 + 3 pool wet) + 1.5 rain pool)
    so a damp track is a film everywhere and a soaked one has puddles of 4 to 6 mm where the pools are; the cars
    running through a line push it down. race/vehicle.py aquaplane() turns depth and speed into grip lost."""
    def __init__(self, length, seed):
        self.length = length
        rng = random.Random(str(seed))
        self.air = rng.uniform(16, 31)
        self.altitude = 0.
        self.winds = AERO.Wind((seed, round(length)))   # per-track, per-race: seeded, drifts and gusts (race/aero.py)
        self.wind = (0., 0.)                            # the slow (mean) wind vector now, m/s toward which the air moves
        self.storm = 0.
        self.t = 0.
        self.rho_rel = AERO.air_density(self.air, self.altitude) / AERO.RHO_NEUTRAL
        n = math.ceil(length / CELL)
        self.base = [rng.uniform(.97, 1.02) for _ in range(n)]
        self.cells = [[[0., 0., 0.] for _ in range(3)] for _ in range(n)]
        self.temp = self.air + 12
        wrng = random.Random("water:%s:%d" % (seed, n))     # its own stream: the grip map above is unchanged
        self.pool = []
        for _ in range(n):
            low = wrng.random() < .16                        # a low spot across the whole road
            self.pool.append([min(1., (wrng.uniform(.55, 1.) if low or wrng.random() < .06 else wrng.uniform(0., .22)))
                              for _ in range(3)])
        self.deep = False
        self.wet = 0.
        self.cold = False       # a snow weekend (race/weather.py): cold air, and `snow` = how much of the track is covered
        self.snow = 0.
        self.elapsed = 0.
        self.map = []

    def index(self, s):
        return int((s % self.length) // CELL)

    def sample(self, i, lane):
        rubber, marbles, cleared = self.cells[i][lane]
        water = self.wet * (1 - cleared)
        grip = self.base[i] * (1 + rubber * (.05 - .09 * water) - .065 * marbles)
        if self.snow:
            grip *= 1 - WX.SNOW_LOSS * self.snow_at(i, lane)
        return grip, water, rubber, marbles

    def snow_at(self, i, lane):
        """Snow cover (0..1) on this section and line: the cars sweep a line clear, the rest stays white."""
        return self.snow * (1 - .75 * self.cells[i][lane][2] / .45)

    def depth(self, i, lane):
        """mm of standing water on this section and line."""
        w = self.wet
        if w <= 0.:
            return 0.
        pool = self.pool[i][lane]
        mm = (1 - .8 * self.cells[i][lane][2] / .45) * (w * (1.2 + 3. * pool * w) + 1.5 * self.storm * pool)
        return .3 * mm if self.cold else mm         # slush, not standing water

    def step(self, cars, weather, dt):
        self.wet = weather.w if weather else 0.
        if weather is not None and weather.snow and not self.cold:
            self.cold = True
            self.air = 3. - (self.air - 16.) / 3.           # +3 down to -2 C
        self.snow = weather.cover if self.cold and weather else 0.
        self.temp = self.air + 4 - 3*self.wet if self.cold else self.air + 12 - 15*self.wet
        self.elapsed += dt
        if weather and not self.map:    # the first step, maybe in the middle of a session (a restart): the wind of now
            self.t = weather.t
        self.t += dt
        self.storm = weather.rain(weather.t) if weather else 0.
        mx, my, _ = self.winds.mean(self.t, self.storm)
        self.wind = (mx, my)
        self.rho_rel = AERO.air_density(self.air - 3 * self.wet, self.altitude) / AERO.RHO_NEUTRAL
        if self.elapsed >= .5 or not self.map:
            for section in self.cells:
                for row in section:
                    row[0] *= 1 - self.elapsed * self.wet * .004
                    row[1] *= 1 - self.elapsed * (.001 + self.wet * .006)
                    row[2] *= 1 - self.elapsed * .025
            # Compact snapshot shared by all runners, refreshed twice a second.
            self.map = [[[round(v, 3) for v in self.sample(i, lane)] for lane in range(3)]
                        for i in range(len(self.cells))]
            if self.deep:                 # a fifth number per line: mm of standing water (botapi/v4.py names it)
                for i, rows in enumerate(self.map):
                    for lane, row in enumerate(rows):
                        row.append(round(self.depth(i, lane), 2))
            self.elapsed = 0.
        traffic = [c for c in cars if c.status == "track" and not c.grid_hold]
        for c in traffic:
            i = self.index(c.s)
            lane = 0 if c.lat < -2.5 else 2 if c.lat > 2.5 else 1
            c.road_grip, c.local_wet, _, _ = self.sample(i, lane)
            c.local_snow = self.snow_at(i, lane) if self.snow else 0.
            if self.deep:
                c.depth = self.depth(i, lane)
            wx, wy, c.gust = self.winds.at(self.t, c.x, c.y, self.storm)
            c.wvec = (wx, wy)
            c.wind = wx * math.cos(c.h) + wy * math.sin(c.h)          # tailwind along the heading, gusts included
            c.wcross = -wx * math.sin(c.h) + wy * math.cos(c.h)       # + = air moving to the car's left
            c.rho_rel = self.rho_rel
        AERO.wake_step(traffic, self.length)                          # dirty air + tow from the cars ahead
        for c in traffic:
            c.wake = c.dirty
        for c in traffic:
            if c.surface != "asphalt":
                continue
            section = self.cells[self.index(c.s)]
            line = 0 if c.lat < -2.5 else 2 if c.lat > 2.5 else 1
            distance = c.speed * dt / CELL
            for lane, row in enumerate(section):
                if lane == line:
                    row[0] = min(1., row[0] + .006 * distance * (1 - self.wet))
                    row[1] *= max(0., 1 - .04 * distance)
                    row[2] = min(.45, row[2] + .035 * distance * max(self.wet, self.snow))
                else:
                    row[1] = min(1., row[1] + .003 * distance * (1 - self.wet))
            if weather is not None and weather.hold:      # qualifying: nobody gets a drier line than the car before
                section[line][2] = 0.


def assist(car, controls, wet, zone):
    """Only fill omitted v3 commands. Hysteresis avoids repeated stops near crossovers."""
    braking = controls.get("brake", 0.) > .05
    straight = abs(controls.get("steer", 0.)) < .09 and car.status == "track" and not car.sliding
    controls.setdefault("drs", 100 if zone and straight and not braking else 0)
    controls.setdefault("ers", -1 if braking else 1 if straight and car.speed > 35 and car.battery_temp < 60 else 0)
    tyre = car.compound
    wrong = (wet > .28 if tyre not in ("inter", "wet") else
             wet < .17 or wet > .83 if tyre == "inter" else wet < .73)
    hurt = car.damage > .45
    if car.api >= 4:
        parts = car.parts
        hurt = (hurt or parts["front_wing_l"] >= .5 or parts["front_wing_r"] >= .5 or parts["rear_wing"] >= .4
                or max(parts["tyre_" + w] for w in ("fl", "fr", "rl", "rr")) >= .15)
    controls.setdefault("pit", max(car.wears) >= .73 or hurt or wrong)
    service = controls.setdefault("service", {})
    default = "wet" if wet > .78 else "inter" if wet > .22 else "medium"
    controls.setdefault("tyre", car.compound if service.get("tyres") == 2 else default)
    service.setdefault("compound", controls["tyre"])
    if car.api >= 4 and "repair" not in service:
        from race.damage import REPAIRABLE, REPAIR_S
        parts = car.parts
        service["repair"] = [k for k in REPAIRABLE if parts.get(k, 0.) > 0 and
                             (k.startswith("front_wing") or REPAIR_S[k] * parts[k] < 8.)]
