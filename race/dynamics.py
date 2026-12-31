"""Shared race conditions. SI units except temperatures (C) and stored wear (0..1)."""
import math
import random

from race import aero as AERO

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
        heat = (.34 + 2.15 * usage**2 + 3 * c.sliding) * effort * min(1., c.speed / 15)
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

    With the rigid-body car (deep = True, Sim.vdyn) the air and the water are modelled too. The wind drifts and gusts, the
    air has a density, cars leave a wake along the track (race/aero.py), and every section and line has a `pool` number, how
    much it holds water (most of the track drains, a few places are low spots), fixed per track and race. The depth there is
        depth_mm = (1 - 0.8 cleared) (wet (1.2 + 3 pool wet) + 1.5 rain pool)
    so a damp track is a film everywhere and a soaked one has puddles of 4 to 6 mm where the pools are; the cars running
    through a line push it down. race/vehicle.py aquaplane() turns depth and speed into grip lost."""
    def __init__(self, length, seed):
        self.length = length
        rng = random.Random(str(seed))
        self.air = rng.uniform(16, 31)
        self.wind = (rng.uniform(-5, 5), rng.uniform(-5, 5))
        n = math.ceil(length / CELL)
        self.base = [rng.uniform(.97, 1.02) for _ in range(n)]
        self.cells = [[[0., 0., 0.] for _ in range(3)] for _ in range(n)]
        self.temp = self.air + 12
        self.wet = 0.
        self.elapsed = 0.
        self.map = []
        self.deep = False
        self.t = self.storm = 0.
        self.winds = AERO.Wind((seed, round(length)))        # seeded per track and race
        self.rho_rel = AERO.air_density(self.air) / AERO.RHO_NEUTRAL
        wrng = random.Random("water:%s:%d" % (seed, n))      # its own stream: the grip map above is unchanged
        self.pool = []
        for _ in range(n):
            low = wrng.random() < .16                        # a low spot across the whole road
            self.pool.append([wrng.uniform(.55, 1.) if low or wrng.random() < .06 else wrng.uniform(0., .22) for _ in range(3)])

    def index(self, s):
        return int((s % self.length) // CELL)

    def sample(self, i, lane):
        rubber, marbles, cleared = self.cells[i][lane]
        water = self.wet * (1 - cleared)
        grip = self.base[i] * (1 + rubber * (.05 - .09 * water) - .065 * marbles)
        return grip, water, rubber, marbles

    def depth(self, i, lane):
        """mm of standing water on this section and line."""
        w = self.wet
        if w <= 0.:
            return 0.
        pool = self.pool[i][lane]
        return (1 - .8 * self.cells[i][lane][2] / .45) * (w * (1.2 + 3. * pool * w) + 1.5 * self.storm * pool)

    def blow(self, weather, dt):
        """The air now: the slow wind bots are told, how hard it rains, how dense it is."""
        if weather and not self.map:    # the first step, maybe in the middle of a session (a restart)
            self.t = weather.t
        self.t += dt
        self.storm = weather.rain(weather.t) if weather else 0.
        self.wind = self.winds.mean(self.t, self.storm)[:2]
        self.rho_rel = AERO.air_density(self.air - 3 * self.wet) / AERO.RHO_NEUTRAL

    def step(self, cars, weather, dt):
        self.wet = weather.w if weather else 0.
        self.temp = self.air + 12 - 15*self.wet
        if self.deep:
            self.blow(weather, dt)
        self.elapsed += dt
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
            if self.deep:
                c.depth = self.depth(i, lane)
                wx, wy, c.gust = self.winds.at(self.t, c.x, c.y, self.storm)
                c.wvec, c.rho_rel = (wx, wy), self.rho_rel
                c.wind = wx * math.cos(c.h) + wy * math.sin(c.h)          # tailwind along the heading, gusts included
                c.wcross = -wx * math.sin(c.h) + wy * math.cos(c.h)       # + = air moving to the car's left
                continue
            c.wake = wake(c, traffic)
            c.wind = self.wind[0]*math.cos(c.h) + self.wind[1]*math.sin(c.h)
        if self.deep:
            AERO.wake_step(traffic, self.length)                          # dirty air and tow from the cars ahead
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
                    row[2] = min(.45, row[2] + .035 * distance * self.wet)
                else:
                    row[1] = min(1., row[1] + .003 * distance * (1 - self.wet))


def assist(car, controls, wet, zone):
    """Only fill omitted v3 commands. Hysteresis avoids repeated stops near crossovers."""
    braking = controls.get("brake", 0.) > .05
    straight = abs(controls.get("steer", 0.)) < .09 and car.status == "track" and not car.sliding
    controls.setdefault("drs", 100 if zone and straight and not braking else 0)
    controls.setdefault("ers", -1 if braking else 1 if straight and car.speed > 35 and car.battery_temp < 60 else 0)
    tyre = car.compound
    wrong = (wet > .28 if tyre not in ("inter", "wet") else
             wet < .17 or wet > .83 if tyre == "inter" else wet < .73)
    controls.setdefault("pit", max(car.wears) >= .73 or car.damage > .45 or wrong)
    service = controls.setdefault("service", {})
    default = "wet" if wet > .78 else "inter" if wet > .22 else "medium"
    controls.setdefault("tyre", car.compound if service.get("tyres") == 2 else default)
    service.setdefault("compound", controls["tyre"])
