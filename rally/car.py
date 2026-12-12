"""The rally car: a 3-D rigid body on four suspended wheels.

Body frame: x forward, y left, z up. R is the body-to-world rotation (row-major 3x3; its columns are the body axes
in world coordinates). Each wheel has a spring + damper (+ bump stop and an anti-roll bar per axle) that pushes on
the body where the tyre meets the ground, and a tyre that makes a force in the ground plane from its slip:
  * lateral: a Pacejka-like curve of the slip angle, per surface (gravel keeps most of its grip sideways, so cars
    drift; tarmac grips hard and then lets go),
  * longitudinal: drive (engine through the gearbox, four-wheel drive with a front/rear split) and brakes (ABS),
  * both inside the friction circle; a wheel spinning or locked (handbrake) slides with the surface's kinetic grip.
Weight transfer, pitch and roll come out of the forces themselves. With no wheel on the ground the car is a
ballistic body: it flies, keeps its rotation and lands on the springs (or on its roof). The body itself collides
with the ground (big landings, rollovers), trees and rocks, and other cars.
"""
import math
import random
import zlib

G = 9.81
# component health, each 0 (fine) .. 1 (wrecked). Engine, transmission and steering are the vital three: the car drives
# on while any of them has something left, and is only towed when all three are completely wrecked, or when the engine is
# the first of the three to go (a blown engine on an otherwise sound car: see RallyCar.wrecked). The engine is tough (every
# hit and every bit of heat counts ENGINE_TOUGH of its size); the gearbox and diff sit low on the floor pan and take the
# knocks from underneath (UNDER_TRANS).
PARTS = ("engine", "transmission", "steering", "radiator", "brakes",
         "susp_fl", "susp_fr", "susp_rl", "susp_rr", "wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr",
         "hood", "bumper_f", "bumper_r", "door_l", "door_r", "fender_l", "fender_r", "quarter_l", "quarter_r", "trunk", "roof", "glass",
         "wing")
PANELS = ("hood", "bumper_f", "bumper_r", "door_l", "door_r", "fender_l", "fender_r", "quarter_l", "quarter_r", "trunk", "roof", "glass", "wing")
BODY = PANELS[:-1]
# a body panel at 1.0 has come off the car: (debris kind, body-frame point it drops from). The hood is not in the list: it
# never comes off, it only crumples (1.0 = fully crumpled, still on the car; from HOOD_AJAR it sits ajar and shows the engine
# bay, which is also what leaves the radiator and engine more exposed to a frontal hit). The roof is dropped only by a real blow.
PANEL_DROP = {"bumper_f": ("bumper", (2.0, 0.0, -0.1)), "bumper_r": ("bumper", (-2.0, 0.0, -0.1)),
              "door_l": ("panel", (0.0, 0.9, 0.2)), "door_r": ("panel", (0.0, -0.9, 0.2)), "fender_l": ("panel", (1.4, 0.85, 0.1)),
              "fender_r": ("panel", (1.4, -0.85, 0.1)), "quarter_l": ("panel", (-1.3, 0.85, 0.2)), "quarter_r": ("panel", (-1.3, -0.85, 0.2)),
              "trunk": ("panel", (-1.4, 0.0, 0.5)), "roof": ("panel", (0.0, 0.0, 0.75)), "glass": ("glass", (0.5, 0.0, 0.65)),
              "wing": ("wing", (-1.9, 0.0, 0.7))}
HOOD_AJAR = 0.85                                         # a hood this crumpled sits ajar: the radiator and engine are open to the front
HOOD_TOP, HOOD_NOSE = 0.6, 0.5                            # a hood takes much less than the fenders: a frontal hit (by height on the nose) and a roll onto it
PANEL_SCALE = 1.6                                         # panels are cheap: they come off sooner than the mechanics break
# ... but not at a tap. A knock below PANEL_FIRM (a tree at about 7 m/s on the bumper) only dents: it counts for less the
# lighter it is (down to PANEL_LIGHT of its size), so it takes a moderate blow or two, or a lot of light ones, to get a
# panel off. And the slightest touches (below PANEL_TAP: debris under the wheels, a brush with a bank) never knock one
# off: they leave it hanging at PANEL_LOOSE until something real hits it.
PANEL_FIRM, PANEL_LIGHT, PANEL_TAP, PANEL_LOOSE = 0.12, 0.4, 0.03, 0.94
ENGINE_TOUGH = 0.6           # the engine takes this share of what would hurt it (a block is far tougher than sheet metal)
UNDER_TRANS = 0.35           # a hit on the underside (bz below the floor) sends this share of it to the gearbox and diff
LAND_SCALE, GROUND_SCALE, DEBRIS_SCALE = 3.0, 1.5, 2.0   # how a hit's size counts per kind (landings are many, small hits)
RP = {
    "mass": 1230.0, "g": G,
    "inertia": [480.0, 1750.0, 1950.0],      # roll, pitch, yaw (kg m^2)
    "wheelbase": 2.52, "cg_to_front": 1.20, "track": 1.56,
    "length": 4.1, "width": 1.85, "height": 1.40,
    "wheel_radius": 0.32, "spring_rest": 0.30, "anchor_z": -0.05,   # suspension top, relative to the centre of mass
    "travel": 0.22,                            # spring compression before the bump stop
    "max_steer": 0.52, "steer_rate": 4.5,      # rad, rad/s
    "torque_nm": 1120.0, "power_kw": 800.0, "redline": 7500.0, "idle": 900.0,
    "gears": [3.30, 2.30, 1.75, 1.40, 1.15, 0.97], "final_drive": 4.40, "reverse_ratio": 3.2,
    "shift_time": 0.12, "drivetrain_eff": 0.90, "upshift_rpm": 7150.0, "downshift_rpm": 3600.0,
    "brake_force": 25500.0, "handbrake_force": 10500.0,
    "drag_area": 0.80, "lift_area": 0.30, "air_density": 1.2,
    "reverse_speed": 8.0,
    "recover_penalty_s": 10.0, "body_friction": 0.5,
}
# tyre compound x surface grip
TYRES = {
    "gravel": {"tarmac": 0.90, "gravel": 1.00, "dirt": 1.00, "snow": 0.85, "mud": 1.00, "verge": 1.00, "snowbank": 1.0},
    "tarmac": {"tarmac": 1.08, "gravel": 0.84, "dirt": 0.90, "snow": 0.70, "mud": 0.78, "verge": 0.85, "snowbank": 0.8},
    "snow":   {"tarmac": 0.84, "gravel": 0.92, "dirt": 0.92, "snow": 1.42, "mud": 0.95, "verge": 1.00, "snowbank": 1.25},
}
SUSP_KEYS = ("susp_fl", "susp_fr", "susp_rl", "susp_rr")
WHEEL_KEYS = ("wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr")
CDOT_LP = 1.0 - math.exp(-(1.0 / 240.0) / 0.02)   # damper-speed low-pass per 240 Hz tick
KNEE_B, KNEE_R, DIGR = 1.5, 99.0, 0.40            # damper knee speeds (m/s, bump / rebound) and the slope beyond them
RELAX_INV = 1.0 / 0.15                               # 1 / tyre relaxation length (m)
LOAD_SENS = 0.10          # grip lost per unit of load above 3 kN (relative): load transfer costs grip, so roll stiffness matters
TYRE_WEAR = {"gravel": 1.0, "tarmac": 0.8, "snow": 1.3}
SETUP_KEYS = ("springs", "dampers", "ride_height", "anti_roll", "diff", "brake_bias", "gearing", "steering")
SETUP_DEFAULT = {k: 5 for k in SETUP_KEYS}


def setup_effects(lv):
    """setup levels (0..10 each; 5 = neutral) -> car parameters. No budget: every level is a trade-off."""
    g = lambda k: max(0, min(10, int(lv.get(k, 5))))
    return {
        "k_spring": 24000.0 + 2400.0 * g("springs"),            # stiff: less roll/pitch, more bounce over bumps
        "damp": 0.70 + 0.06 * g("dampers"),                     # x damper rates
        "travel": 0.17 + 0.010 * g("ride_height"),              # high: more travel before the body hits the ground,
        "cg_up": -0.03 + 0.008 * g("ride_height"),              #   but a higher centre of mass (more roll, more weight transfer)
        "k_arb": 4000.0 + 2200.0 * g("anti_roll"),
        "front_drive": 0.26 + 0.04 * g("diff"),                 # share of the drive to the front axle (0.26..0.66)
        "brake_front": 0.56 + 0.025 * g("brake_bias"),               # share of the braking on the front axle (0.56..0.81)
        "final_drive": 3.85 + 0.11 * g("gearing"),              # high: quicker acceleration, lower top speed
        "max_steer": 0.44 + 0.016 * g("steering"),
    }


def validate_setup(lv):
    if not isinstance(lv, dict):
        return None, "setup() must return a dict like {'springs': 5, 'diff': 6, ...}"
    out = {}
    for k in SETUP_KEYS:
        v = lv.get(k, 5)
        if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 10:
            return None, "setup %s must be a number 0..10, got %r" % (k, v)
        out[k] = int(round(v))
    t = lv.get("tyre", lv.get("tire"))
    if t is not None:
        if not isinstance(t, str) or t not in TYRES:
            return None, "setup tyre must be one of %s" % "/".join(TYRES)
        out["tyre"] = t
    return out, None


def _clamp(v, a, b):
    return a if v < a else b if v > b else v


def _torque(rpm):
    """engine torque curve (fraction of peak)"""
    if rpm < 1500:
        return 0.55 + 0.1 * rpm / 1500
    if rpm < 4200:
        return 0.65 + 0.35 * (rpm - 1500) / 2700
    if rpm < 6000:
        return 1.0
    if rpm < RP["redline"]:
        return 1.0 - 0.18 * (rpm - 6000) / (RP["redline"] - 6000)
    return 0.0


class RallyCar:
    WHEELS = ("FL", "FR", "RL", "RR")

    def __init__(self, cid, owner, num, color="#ffffff"):
        self.id, self.owner, self.num, self.color = cid, owner, num, color
        self.name = "%s#%d" % (owner, num)
        self.setup = dict(SETUP_DEFAULT)
        self.tyre = "gravel"
        self.next_tyre = "gravel"
        self.apply_setup(self.setup)
        self.reset_state()

    def apply_setup(self, lv):
        self.setup = {k: lv.get(k, 5) for k in SETUP_KEYS}
        e = setup_effects(self.setup)
        self.fx = e
        m = RP["mass"]
        a = RP["cg_to_front"]
        b = RP["wheelbase"] - a
        hw = RP["track"] / 2
        az = RP["anchor_z"] - e["cg_up"]
        self.anchors = ((a, hw, az), (a, -hw, az), (-b, hw, az), (-b, -hw, az))
        self.c_static = (m * G * b / (a + b) / 2 / e["k_spring"], m * G * b / (a + b) / 2 / e["k_spring"],
                         m * G * a / (a + b) / 2 / e["k_spring"], m * G * a / (a + b) / 2 / e["k_spring"])
        self.ride = RP["wheel_radius"] + RP["spring_rest"] - self.c_static[0] - az   # centre of mass above flat ground
        bot = -(self.ride - 0.08 - (e["travel"] - 0.17))    # body underside (ground clearance grows with ride height)
        L, W = RP["length"] / 2, RP["width"] / 2 - 0.02
        top = bot + RP["height"] - 0.12
        self.body_pts = [(x, y, z) for x in (L - 0.15, -L + 0.1) for y in (W, -W) for z in (bot, top)] + \
                        [(0.0, W, bot), (0.0, -W, bot), (L, 0.0, bot + 0.18), (-L, 0.0, bot + 0.2)]
        self.max_steer = e["max_steer"]

    def reset_state(self):
        self.px = self.py = self.pz = 0.0
        self.vx = self.vy = self.vz = 0.0
        self.R = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
        self.w = [0.0, 0.0, 0.0]
        self.idx = None
        self.s = self.lat = 0.0
        self.steer = self.steer_cmd = 0.0
        self.throttle = self.brake = self.handbrake = 0.0
        self.gear, self.gear_cmd, self.shift_t, self.shift_hold = 1, None, 0.0, 0.0
        self.rpm = RP["idle"]
        self.comp = [0.0, 0.0, 0.0, 0.0]
        self.arel = [0.0, 0.0, 0.0, 0.0]         # relaxed slip angle per wheel (tyre relaxation)
        self.cdf = [0.0, 0.0, 0.0, 0.0]          # filtered compression speed per wheel (damper input)
        self.wheel = [{"contact": False, "compression": 0.0, "load": 0.0, "surface": "gravel", "slip_angle": 0.0,
                       "spin": False, "locked": False, "slip_speed": 0.0} for _ in range(4)]
        self.airborne = False
        self.air_t = 0.0
        self.last_air = 0.0
        self.max_air = 0.0
        if not hasattr(self, "parts"):                 # component health survives a reset (recover, tow); repair() clears it
            self.repair()
        self.wear = 0.0
        self.sliding = False
        self.slip = 0.0
        self.surface = "gravel"
        self.a_long = self.a_lat = 0.0
        self.v_long = self.v_lat = 0.0
        self.hits = 0
        self.hit_cool = 0.0
        self.last_hit = None
        self.z_ground = 0.0
        self.normal = (0.0, 0.0, 1.0)
        self.landing = 0.0           # g of the last landing (telemetry)
        self.tree_hit = None
        self.last_hit_v = 0.0
        self.dents = []              # visible damage: [bx, by, bz, severity] in the body frame (see add_dent)
        self.scratches = []          # paint scratches: [bx, by, bz, dx, dy, dz, length, severity], body frame (see add_dent)

    # ------------------------------------------------------------ component health (0 fine .. 1 wrecked)
    def repair(self):
        """service: every component back to new"""
        self.parts = {k: 0.0 for k in PARTS}
        self.hit_total = 0.0         # raw size of every hit so far (the debris code watches it jump)
        self.totalled, self.crush, self._keep = False, 0.0, ()
        self.steer_dir = 1.0         # the side a hurt steering pulls to (+1 left)
        self._mis = 0.0              # misfire timer
        self.fallen = []             # panels that came off since the sim last looked
        self.engine_first = False    # the engine blew while the gearbox and steering still had something left: wrecked
        self.totalled = False        # went over a cliff: every part is wrecked (total_step builds it up over the fall)
        self.crush = 0.0             # 0..1: how far the wreck has built up (the viewer crushes the shell by it)
        if not hasattr(self, "_rng"):
            self._rng = random.Random(zlib.crc32(str(self.id).encode()))

    @property
    def damage(self):
        """one overall figure for old code and bots (0..1); it no longer decides the tow"""
        p = self.parts
        vit = (p["engine"] + p["transmission"] + p["steering"]) / 3.0
        mech = (p["radiator"] + p["brakes"] + sum(p[k] for k in PARTS if k.startswith(("susp_", "wheel_")))) / 10.0
        body = sum(p[k] for k in PANELS) / float(len(PANELS))
        return min(1.0, 0.5 * vit + 0.3 * mech + 0.2 * body)

    @damage.setter
    def damage(self, v):
        """compatibility: 0 repairs everything; a higher number is a generic hit for the difference"""
        if v <= 0.0:
            self.repair()
        elif v >= 1.0:
            for k in PARTS:
                self.parts[k] = 1.0
        elif v > self.damage + 1e-9:
            self.hurt(0.0, 0.0, 0.0, v - self.damage, "generic")

    @property
    def wrecked(self):
        """engine, transmission and steering all completely wrecked, or the engine blown before either of the other two:
        the only damage that gets a car towed"""
        p = self.parts
        return p["engine"] >= 1.0 and (getattr(self, "engine_first", False) or p["transmission"] >= 1.0 and p["steering"] >= 1.0)

    def _add(self, name, v):
        p = self.parts
        old = p[name]
        if name == "engine" and not self.totalled:
            v *= ENGINE_TOUGH
        n = old + v
        p[name] = 1.0 if n > 1.0 else n
        if name == "engine" and p[name] >= 1.0 and old < 1.0 and not self.totalled and p["transmission"] < 1.0 and p["steering"] < 1.0:
            self.engine_first = True
        if p[name] >= 1.0 and old < 1.0 and name in PANEL_DROP:
            self.fallen.append(name)                 # the sim drops a piece of debris for it (RallySim.drop_panels)

    TOTAL_RAMP = 2.2                                          # s the wreck of a cliff fall builds up in (about the fall)
    TOTAL_STAY = ("hood", "roof", "quarter_l", "quarter_r")   # these stay on, crushed (the hood at 1.0, the others at 0.99: attached);
    TOTAL_KEEP = 0.99                                         # ... one door and one front fender stay too (total() picks which side)

    def total(self):
        """a fall off a cliff: the car is totalled. total_step() builds the wreck up over the next TOTAL_RAMP seconds (so the
        viewer sees it happen during the tumble) and then every component is at 1.0"""
        if not self.totalled:
            self.totalled = True
            sd = self._rng.random() < 0.5                      # the side whose door stays (the other side's fender stays)
            self._keep = ("door_l" if sd else "door_r", "fender_r" if sd else "fender_l")

    def total_step(self, dt):
        """advance a totalled car's wreck: every component rises with `crush`, the panels loosen and fall off one by one (each
        leaves a piece of debris as usual); the hood, roof, quarters and one door and fender are crushed but stay on"""
        if not self.totalled or self.crush >= 1.0:
            return
        k = self.crush = min(1.0, self.crush + dt / self.TOTAL_RAMP)
        p = self.parts
        stay = self.TOTAL_STAY + self._keep
        drop = [n for n in PANELS if n in PANEL_DROP and n not in stay]
        for name in PARTS:
            if name in stay:
                p[name] = max(p[name], k if name == "hood" else min(self.TOTAL_KEEP, k * self.TOTAL_KEEP))   # crushed, still attached
            elif name in PANEL_DROP:
                i = drop.index(name)
                if k >= 1.0 or k >= 0.3 + 0.7 * (i + 1) / len(drop) - 0.05:
                    self._add(name, 1.0)                           # it comes off (if it is not off yet)
                else:
                    p[name] = max(p[name], min(0.9, k))            # hanging loose until then
            elif k >= 1.0:
                p[name] = 1.0
            else:
                p[name] = max(p[name], k)

    def _panel(self, name, v):
        """a body panel takes a knock of size v: light knocks dent it, a moderate blow (or enough light ones) takes it off"""
        if v <= 0.0:
            return
        k = v / PANEL_FIRM
        add = v * PANEL_SCALE * (PANEL_LIGHT if k < PANEL_LIGHT else k if k < 1.0 else 1.0)
        old = self.parts[name]
        if v < PANEL_TAP and old < 1.0 and old + add > PANEL_LOOSE:
            add = max(0.0, PANEL_LOOSE - old)
        self._add(name, add)

    def hurt(self, bx, by, bz, amt, kind="impact"):
        """spread a hit of size amt (the old damage number) over the components by where it lands (body frame: x forward,
        y left, z up) and what it was: impact (a tree, car, obstacle), land (hard landing), ground (the body hitting the
        ground: rollovers), debris, generic (everywhere a bit). A badly crumpled hood or a missing front bumper exposes the radiator and engine."""
        if not amt > 0.0 or amt == float("inf"):         # (also turns away a NaN)
            return
        self.hit_total += amt
        a0 = self._add
        pp = self.parts
        pa = self._panel
        if kind == "generic":
            for k in PARTS:
                a0(k, amt)
            return
        f = max(-1.0, min(1.0, bx / 1.7))
        fr, rr = max(f, 0.0), max(-f, 0.0)
        sd = min(1.0, abs(by) / 0.8)
        sx = "l" if by >= 0 else "r"
        ox = "r" if by >= 0 else "l"
        fsh = max(0.0, min(1.0, 0.5 + 0.7 * f))          # how much of a side hit is at the front axle
        if kind == "land":
            amt *= LAND_SCALE
            for q in ("fl", "fr", "rl", "rr"):
                a0("susp_" + q, amt * 1.1)
                a0("wheel_" + q, amt * 0.3)
            a0("brakes", amt * 0.1)
            a0("transmission", amt * 0.08)                # the floor pan bottoms out: the gearbox and diff feel every one
            if amt > 0.08:                                # a big one: the mounts and the gearbox take it
                a0("transmission", amt * 0.5)
                a0("engine", amt * 0.3)
            return
        if kind == "ground":
            amt *= GROUND_SCALE
            if bz > 0.15:                                 # the roof: a rollover
                pa("roof", amt * 1.0)
                pa("glass", amt * 1.2)
                pa("hood", amt * 0.3 * fr)                    # (a roll onto the nose)
                pa("trunk", amt * 0.3 * rr)
                pa("wing", amt * 0.9)
                pa("door_" + sx, amt * 0.3 * sd)
            else:                                         # the underside or the flanks
                pa("bumper_f", amt * 1.1 * fr)
                pa("bumper_r", amt * 1.1 * rr)
                self._side(pa, sx, bx, amt * 1.1 * sd)
                if bz < 0.0:                              # the floor pan: the gearbox and diff hang lowest
                    a0("transmission", amt * 0.3 * (0.5 + rr))
                    a0("radiator", amt * 0.15 * fr)
                a0("susp_%s%s" % ("f" if f >= 0 else "r", sx), amt * 0.25 * sd)
                pa("wing", amt * 0.8 * rr)
            return
        if kind == "debris":
            amt *= DEBRIS_SCALE
        if bz < -0.1:                                     # from underneath (a rock, a stump, debris under the car)
            a0("transmission", amt * UNDER_TRANS * (1.0 - 0.5 * fr))
        if fr + rr + sd < 0.15:                           # the middle of the car, no particular side
            for z in ("trunk", "door_l", "door_r", "roof"):
                pa(z, amt * 0.3)
            pa("hood", amt * 0.1)
            return
        ex = 1.0 + 0.5 * (pp["hood"] >= HOOD_AJAR) + 0.3 * (pp["bumper_f"] >= 1.0)    # a badly crumpled hood or a missing bumper leaves the front open
        pa("bumper_f", amt * 1.2 * fr)
        pa("bumper_r", amt * 1.2 * rr)
        self._side(pa, sx, bx, amt * 1.1 * sd)
        if fr > 0.0:                                      # the nose: radiator first, then engine and steering
            # the hood only takes a square-on hit (a corner goes to that side's fender and the bumper, see _side), and then
            # far less than the fenders get; a hit high on the nose (something landing on it) counts for more than the grille
            top = max(0.0, min(1.0, (bz - 0.15) / 0.3))
            pa("hood", amt * fr * (1.0 - sd) ** 2 * (HOOD_TOP * top + HOOD_NOSE * (1.0 - top)))
            pa("glass", amt * 0.2 * fr)
            a0("radiator", amt * 1.0 * fr * ex)
            a0("engine", amt * 0.5 * fr * ex)
            a0("steering", amt * 0.45 * fr)
            a0("susp_f" + sx, amt * 0.5 * fr * (0.35 + 0.65 * sd))
            a0("susp_f" + ox, amt * 0.5 * fr * 0.35)
            a0("wheel_f" + sx, amt * 0.3 * fr * (0.35 + 0.65 * sd))
            a0("brakes", amt * 0.1 * fr)
        if sd > 0.0:                                      # a flank: suspension, wheels and steering on that side
            for ax_, sh in (("f", fsh), ("r", 1.0 - fsh)):
                a0("susp_%s%s" % (ax_, sx), amt * 0.8 * sd * sh)
                a0("wheel_%s%s" % (ax_, sx), amt * 0.6 * sd * sh)
            a0("steering", amt * 0.5 * sd * fsh)
            a0("brakes", amt * 0.15 * sd)
        if rr > 0.0:                                      # the tail: gearbox and diff, the wing, the rear axle
            pa("trunk", amt * 0.7 * rr)
            pa("glass", amt * 0.2 * rr)
            a0("transmission", amt * 0.75 * rr)
            pa("wing", amt * 1.0 * rr)
            a0("susp_rl", amt * 0.4 * rr)
            a0("susp_rr", amt * 0.4 * rr)
            a0("brakes", amt * 0.2 * rr)
        if (fr > 0.0 or sd > 0.3) and amt > 0.01:
            self.steer_dir = 1.0 if (by >= 0.0 if abs(by) > 0.15 else self._rng.random() < 0.5) else -1.0

    @staticmethod
    def _side(pa, sx, bx, v):
        """a flank hit goes to the fender (front), door (middle) or quarter panel (rear) on that side"""
        ff = max(0.0, min(1.0, (bx - 0.5) / 1.2))
        qq = max(0.0, min(1.0, (-bx - 0.4) / 1.2))
        pa("fender_" + sx, v * ff)
        pa("quarter_" + sx, v * qq)
        pa("door_" + sx, v * max(0.0, 1.0 - ff - qq))

    def hurt_world(self, wx, wy, wz, amt, kind="impact"):
        """hurt() for a point in the world"""
        R = self.R
        rx, ry, rz = wx - self.px, wy - self.py, wz - self.pz
        self.hurt(max(-2.05, min(2.05, R[0] * rx + R[3] * ry + R[6] * rz)), max(-0.92, min(0.92, R[1] * rx + R[4] * ry + R[7] * rz)),
                  max(-0.45, min(0.85, R[2] * rx + R[5] * ry + R[8] * rz)), amt, kind)

    DENT_MAX = 16

    def add_dent(self, wx, wy, wz, sev, dirw=None):
        """record an impact for the viewers only (no physics): world point -> body frame (x fwd, y left, z up, m from the
        centre of mass), clamped onto the car's box. When the list is full the impact joins the nearest dent."""
        R = self.R
        rx, ry, rz = wx - self.px, wy - self.py, wz - self.pz
        bx = R[0] * rx + R[3] * ry + R[6] * rz
        by = R[1] * rx + R[4] * ry + R[7] * rz
        bz = R[2] * rx + R[5] * ry + R[8] * rz
        bx = max(-2.05, min(2.05, bx))
        by = max(-0.92, min(0.92, by))
        bz = max(-0.45, min(0.85, bz))
        self.add_dent_body(bx, by, bz, sev)
        # a scratch along the way the body slides past what it hit (default: its own direction of travel)
        vx, vy, vz = (dirw if dirw else (self.vx, self.vy, self.vz))
        self.add_scratch(bx, by, bz, R[0] * vx + R[3] * vy + R[6] * vz, R[1] * vx + R[4] * vy + R[7] * vz,
                         R[2] * vx + R[5] * vy + R[8] * vz, sev)

    SCRATCH_MAX = 24

    def add_scratch(self, bx, by, bz, dx, dy, dz, sev):
        """a streak of scraped paint at a body-frame point, along (dx, dy, dz) (made tangent to the body there);
        longer and more of them with a bigger impact. When full the oldest goes."""
        if sev < 0.004:
            return
        nx, ny, nz = bx / 2.1, by / 0.95, (bz - 0.2) / 0.75              # outward, as the viewers' dents see it
        nl = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
        nx, ny, nz = nx / nl, ny / nl, nz / nl
        k = dx * nx + dy * ny + dz * nz
        dx, dy, dz = dx - k * nx, dy - k * ny, dz - k * nz
        dl = math.sqrt(dx * dx + dy * dy + dz * dz)
        if dl < 0.2:                                                    # head-on: no slide, scrape across the face
            dx, dy, dz = ny, -nx, 0.0
            dl = math.sqrt(dx * dx + dy * dy) or 1.0
        s = self.scratches
        if len(s) >= self.SCRATCH_MAX:
            s.pop(0)
        s.append([round(bx, 2), round(by, 2), round(bz, 2), round(dx / dl, 2), round(dy / dl, 2), round(dz / dl, 2),
                  round(min(1.6, 0.25 + 4.0 * sev), 2), round(min(1.0, sev * 3.0), 2)])

    def add_dent_body(self, bx, by, bz, sev):
        sev = round(sev, 3)
        if sev <= 0.0:
            return
        d = self.dents
        if len(d) >= self.DENT_MAX:
            k = min(range(len(d)), key=lambda i: (d[i][0] - bx) ** 2 + (d[i][1] - by) ** 2 + (d[i][2] - bz) ** 2)
            d[k][3] = round(d[k][3] + sev, 3)
        else:
            d.append([round(bx, 2), round(by, 2), round(bz, 2), sev])

    # ------------------------------------------------------------ placement
    def place(self, st, s, lat=0.0, v=0.0):
        s = s % st.length                                   # the loop: s may be "behind the line" (negative)
        x, y, h = st.pose_at(s, lat)
        i = int(s / 2.0) % st.n
        grade = (st.Z[(i + 1) % st.n] - st.Z[i]) / 2.0
        p = math.atan(grade)
        cp, sp, ch, sh = math.cos(p), math.sin(p), math.cos(h), math.sin(h)
        f = (ch * cp, sh * cp, sp)
        l = (-sh, ch, 0.0)
        u = (f[1] * l[2] - f[2] * l[1], f[2] * l[0] - f[0] * l[2], f[0] * l[1] - f[1] * l[0])
        self.R = [f[0], l[0], u[0], f[1], l[1], u[1], f[2], l[2], u[2]]
        z, _, _ = st.ground_at(x, y, i)
        self.px, self.py, self.pz = x, y, z + self.ride
        self.vx, self.vy, self.vz = f[0] * v, f[1] * v, f[2] * v
        self.w = [0.0, 0.0, 0.0]
        self.comp = list(self.c_static)
        self.idx = None
        self.idx, _, self.s, self.lat = st.project(x, y, None)
        self.steer = 0.0
        self.airborne = False
        self.air_t = 0.0

    # ------------------------------------------------------------ helpers
    @property
    def speed(self):
        return math.sqrt(self.vx * self.vx + self.vy * self.vy + self.vz * self.vz)

    @property
    def heading(self):
        return math.atan2(self.R[3], self.R[0])

    def euler(self):
        """(yaw, pitch, roll) in radians; pitch + = nose up, roll + = left side up"""
        R = self.R
        yaw = math.atan2(R[3], R[0])
        pitch = math.asin(_clamp(R[6], -1.0, 1.0))
        roll = math.atan2(R[7], R[8])
        return yaw, pitch, roll

    def quat(self):
        """body-to-world rotation as a quaternion (w, x, y, z)"""
        m00, m01, m02, m10, m11, m12, m20, m21, m22 = self.R
        tr = m00 + m11 + m22
        if tr > 0:
            S = math.sqrt(tr + 1.0) * 2
            return (0.25 * S, (m21 - m12) / S, (m02 - m20) / S, (m10 - m01) / S)
        if m00 > m11 and m00 > m22:
            S = math.sqrt(1.0 + m00 - m11 - m22) * 2
            return ((m21 - m12) / S, 0.25 * S, (m01 + m10) / S, (m02 + m20) / S)
        if m11 > m22:
            S = math.sqrt(1.0 + m11 - m00 - m22) * 2
            return ((m02 - m20) / S, (m01 + m10) / S, 0.25 * S, (m12 + m21) / S)
        S = math.sqrt(1.0 + m22 - m00 - m11) * 2
        return ((m10 - m01) / S, (m02 + m20) / S, (m12 + m21) / S, 0.25 * S)

    def grip_factor(self, surface):
        return TYRES.get(self.tyre, TYRES["gravel"]).get(surface, 1.0) * (1.0 - 0.12 * self.wear) * getattr(self, "grip_scale", 1.0)

    # ------------------------------------------------------------ the gearbox
    def _drive(self, dt, v_long, wheel_spin):
        thr = self.throttle
        r = RP["wheel_radius"]
        fd = self.fx["final_drive"]
        P = self.parts
        eng, trn = P["engine"], P["transmission"]
        # a hurt engine loses power and misfires; a hurt gearbox slips, shifts slowly and loses its top gears
        emul = 1.0 - 0.7 * eng - 0.3 * eng ** 4
        tmul = 1.0 - 0.4 * trn - 0.6 * trn ** 4
        if eng > 0.25:
            self._mis -= dt
            if self._mis <= 0.0 and thr > 0.05 and self._rng.random() < dt * 4.0 * (eng - 0.25):
                self._mis = 0.08 + 0.12 * self._rng.random()
            if self._mis > 0.0 and thr > 0:
                thr = 0.0
        if thr > 0.5 and self.rpm > RP["redline"]:   # over-revving cooks the engine
            self._add("engine", dt * 0.004)
        if thr > 0.3 and P["radiator"] > 0.25:                                        # a holed radiator cooks it too
            self._add("engine", dt * thr * 0.012 * (P["radiator"] - 0.25) / 0.75)
        if self.shift_t > 0:
            self.shift_t -= dt
        self.shift_hold = max(0.0, self.shift_hold - dt)
        if thr < 0 and v_long < 1.5:                              # reverse
            self.gear = -1
            self.rpm = max(RP["idle"], abs(v_long) / r * RP["reverse_ratio"] * fd * 9.549)
            if v_long < -RP["reverse_speed"]:
                return 0.0
            return thr * 6300.0 * emul * tmul
        if self.gear == -1:
            self.gear = 1
        gears = RP["gears"]
        gmax = max(1, int(round(len(gears) * (1.0 - 0.55 * trn))))
        st_ = RP["shift_time"] * (1.0 + 3.0 * trn)
        if self.gear_cmd is not None:                              # manual
            g = int(_clamp(self.gear_cmd, 1, gmax))
            if g != self.gear:
                self.gear, self.shift_t = g, st_
        rpm = abs(v_long) / r * gears[self.gear - 1] * fd * 9.549
        if self.gear_cmd is None and self.shift_hold <= 0 and not self.airborne:
            if rpm > RP["upshift_rpm"] and self.gear < gmax:
                self.gear += 1
                self.shift_t, self.shift_hold = st_, 0.5 + 1.5 * trn
            elif self.gear > 1 and (rpm < RP["downshift_rpm"] or self.gear > gmax or (self.brake > 0.3 and rpm < 4600)):
                self.gear -= 1
                self.shift_t, self.shift_hold = st_ * 0.7, 0.35
            rpm = abs(v_long) / r * gears[self.gear - 1] * fd * 9.549
        target = max(RP["idle"], rpm)
        if wheel_spin or self.airborne:
            target = max(target, min(RP["redline"] + 200, RP["idle"] + thr * 6800))
        self.rpm += (target - self.rpm) * min(1.0, dt * 12.0)
        if thr <= 0 or self.shift_t > 0:
            return -min(600.0, 0.08 * rpm) * (1 if v_long > 0.5 else 0)   # engine braking
        if rpm >= RP["redline"]:
            return 0.0
        T = RP["torque_nm"] * _torque(max(rpm, 1000.0)) * thr
        F = T * gears[self.gear - 1] * fd * RP["drivetrain_eff"] / r
        Pcap = RP["power_kw"] * 1000.0 * thr / max(abs(v_long), 1.0)
        return min(F, Pcap) * emul * tmul

    # ------------------------------------------------------------ physics
    def step(self, dt, st):
        m = RP["mass"]
        Ix, Iy, Iz = RP["inertia"]
        R = self.R
        px, py, pz = self.px, self.py, self.pz
        vx, vy, vz = self.vx, self.vy, self.vz
        fwx, fwy, fwz = R[0], R[3], R[6]
        lfx, lfy, lfz = R[1], R[4], R[7]
        ux, uy, uz = R[2], R[5], R[8]
        wbx, wby, wbz = self.w
        wx = R[0] * wbx + R[1] * wby + R[2] * wbz
        wy = R[3] * wbx + R[4] * wby + R[5] * wbz
        wz = R[6] * wbx + R[7] * wby + R[8] * wbz

        i, u, s, lat = st.project(px, py, self.idx)
        self.idx, self.s, self.lat = i, s, lat
        tx, ty = st.TX[i], st.TY[i]
        loc = st.local
        zc, _sfc, _a, _b = loc(px, py, s, lat, px, py, tx, ty)
        if pz < zc - 1.5:
            # deep under the ground: far off the road where two parts of the loop pass close, the nearest road
            # (and the ground it implies) can change in one step. Lift the car onto it instead of a spring blow-up.
            pz = zc + self.ride
            vz = max(vz, 0.0)
            self.w = [0.0, 0.0, 0.0]
            wbx = wby = wbz = wx = wy = wz = 0.0
        self.z_ground = zc
        _nx, _ny = -_a * tx + _b * ty, -_a * ty - _b * tx
        _ni = 1.0 / math.sqrt(_nx * _nx + _ny * _ny + 1.0)
        self.normal = (_nx * _ni, _ny * _ni, _ni)

        # steering (rate limited)
        P = self.parts
        sth = P["steering"]
        cmd = self.steer_cmd
        if sth > 0.0:                                  # hurt steering: slack in the middle, less range, slower, a pull to one side
            dz = 0.12 * sth
            cmd = 0.0 if -dz < cmd < dz else (cmd - dz if cmd > 0 else cmd + dz) / (1.0 - dz)
        pull = 0.04 * sth * self.steer_dir + 0.03 * ((P["susp_fl"] + P["wheel_fl"] + P["wheel_rl"]) - (P["susp_fr"] + P["wheel_fr"] + P["wheel_rr"]))
        tgt = _clamp(cmd * self.max_steer * (1.0 - 0.6 * sth) + pull, -self.max_steer, self.max_steer)
        ds = tgt - self.steer
        mx = RP["steer_rate"] * (1.0 - 0.4 * sth) * dt
        self.steer += ds if -mx < ds < mx else (mx if ds > 0 else -mx)
        cd, sd = math.cos(self.steer), math.sin(self.steer)

        Fx = Fy = 0.0
        Fz = -m * G
        Tx = Ty = Tz = 0.0
        v2 = vx * vx + vy * vy + vz * vz
        v = math.sqrt(v2)
        rho = RP["air_density"]
        if v > 0.1:
            kd = 0.5 * rho * RP["drag_area"] * v * (1 + 0.25 * sum(P[k] for k in BODY) / float(len(BODY)))
            Fx -= kd * vx
            Fy -= kd * vy
            Fz -= kd * vz
        v_long = vx * fwx + vy * fwy + vz * fwz
        dfc = 0.5 * rho * RP["lift_area"] * v_long * v_long * (1.0 - 0.8 * P["wing"])   # a lost wing: less downforce
        Fx -= ux * dfc
        Fy -= uy * dfc
        Fz -= uz * dfc

        # ---- wheels: geometry first (the anti-roll bars need both sides of an axle)
        e = self.fx
        L0r = RP["spring_rest"] + RP["wheel_radius"]
        geo = [None] * 4
        if uz > 0.25:
            for k in range(4):
                ax, ay, az = self.anchors[k]
                Ax = px + R[0] * ax + R[1] * ay + R[2] * az
                Ay = py + R[3] * ax + R[4] * ay + R[5] * az
                Az = pz + R[6] * ax + R[7] * ay + R[8] * az
                zg, sf, dzds, dzdl = loc(Ax, Ay, s, lat, px, py, tx, ty)
                gnx = -dzds * tx + dzdl * ty
                gny = -dzds * ty - dzdl * tx
                inv = 1.0 / math.sqrt(gnx * gnx + gny * gny + 1.0)
                gnx, gny, gnz = gnx * inv, gny * inv, inv
                cosang = ux * gnx + uy * gny + uz * gnz
                if cosang < 0.25:
                    continue
                t_hit = (Az - zg) * gnz / cosang
                c = L0r - t_hit
                if c <= 0:
                    continue
                # compression speed straight from the kinematics: c' = -(v_anchor . n) / cos(angle). (Differencing c
                # between ticks gave a fake velocity spike every time a wheel touched down or the ground kinked.)
                rax, ray, raz = Ax - px, Ay - py, Az - pz
                vax = vx + wy * raz - wz * ray
                vay = vy + wz * rax - wx * raz
                vaz = vz + wx * ray - wy * rax
                cdot_ = -(vax * gnx + vay * gny + vaz * gnz) / cosang
                geo[k] = (c, Ax - ux * t_hit, Ay - uy * t_hit, Az - uz * t_hit, gnx, gny, gnz, sf, cdot_)
        n_contact = 0
        drive_share = [e["front_drive"] / 2] * 2 + [(1 - e["front_drive"]) / 2] * 2
        for a_, b_ in ((0, 1), (2, 3)):            # a limited-slip diff: a wheel in the air hands its drive to the other
            if geo[a_] is None and geo[b_] is not None:
                drive_share[b_] += drive_share[a_]
                drive_share[a_] = 0.0
            elif geo[b_] is None and geo[a_] is not None:
                drive_share[a_] += drive_share[b_]
                drive_share[b_] = 0.0
        spinning = any(w["spin"] for w in self.wheel)
        F_drive = self._drive(dt, v_long, spinning)
        brk = self.brake * RP["brake_force"] * (1.0 - 0.7 * P["brakes"])               # brake fade
        bf = e["brake_front"]
        k_s, damp = e["k_spring"], e["damp"]
        travel = e["travel"]
        m_eff = m * 0.25
        new_spin = [False] * 4
        sl_max = 0.0
        surf_votes = {}
        arb = [0.0] * 4
        if geo[0] is not None and geo[1] is not None:
            d_ = (geo[0][0] - geo[1][0]) * e["k_arb"] * 0.7
            arb[0], arb[1] = d_, -d_
        if geo[2] is not None and geo[3] is not None:
            d_ = (geo[2][0] - geo[3][0]) * e["k_arb"]
            arb[2], arb[3] = d_, -d_
        hard_land = 0.0
        for k in range(4):
            wk = self.wheel[k]
            g_ = geo[k]
            if g_ is None:
                self.comp[k] = 0.0
                wk["contact"], wk["compression"], wk["load"], wk["spin"], wk["locked"] = False, 0.0, 0.0, False, False
                continue
            c, Px, Py, Pz, gnx, gny, gnz, sf, cdot = g_
            n_contact += 1
            # The road profile is piecewise linear, so its slope steps at every node: at 20 m/s that is a velocity
            # step of several tenths of a m/s that a massless wheel would pass straight into the damper. A real
            # wheel has mass and a tyre that envelops the ground, so low-pass the compression speed (~20 ms).
            cdot_raw = cdot
            if wk["contact"]:
                cdot = self.cdf[k] + (cdot - self.cdf[k]) * CDOT_LP
            self.cdf[k] = cdot
            self.comp[k] = c
            # digressive damper (blow-off valve): linear to a knee, then a much softer slope, so a hard landing or a
            # sharp edge does not become a 30-60 kN spike through the body (that kicked the pitch around)
            if cdot > 0:
                fd_ = 3400.0 * damp * (cdot if cdot < KNEE_B else KNEE_B + DIGR * (cdot - KNEE_B))
            else:
                fd_ = 4400.0 * damp * (cdot if cdot > -KNEE_R else -KNEE_R + DIGR * (cdot + KNEE_R))
            fd_ = _clamp(fd_, -12000.0, 30000.0)
            sdm = P[SUSP_KEYS[k]]
            Fs = k_s * (1.0 - 0.4 * sdm) * c + fd_ * (1.0 - 0.85 * sdm) + arb[k]      # a hurt corner sags and loses damping
            if c > travel:                                 # bump stop
                Fs += 160000.0 * (c - travel) + 4000.0 * max(cdot_raw, 0.0)
                if cdot_raw > 2.5:
                    hard_land = max(hard_land, cdot_raw)
            if Fs < 0:
                Fs = 0.0
            N = Fs * (ux * gnx + uy * gny + uz * gnz)
            sname = st_surf_name(sf)
            surf = SURF_PARAMS[sname]
            surf_votes[sname] = surf_votes.get(sname, 0) + 1
            wdm = P[WHEEL_KEYS[k]]
            mu = surf["mu"] * self.grip_factor(sname) * (1.0 - 0.8 * wdm)             # a wrecked wheel/tyre: little grip
            ls = 1.0 - LOAD_SENS * (N - 3000.0) / 3000.0          # tyres grip a little less per kg the more they carry
            Fmax = mu * N * (ls if ls > 0.6 else 0.6)
            # wheel direction in the ground plane
            if k < 2:
                hx = fwx * cd + lfx * sd
                hy = fwy * cd + lfy * sd
                hz = fwz * cd + lfz * sd
            else:
                hx, hy, hz = fwx, fwy, fwz
            dn = hx * gnx + hy * gny + hz * gnz
            hx -= dn * gnx
            hy -= dn * gny
            hz -= dn * gnz
            inv = 1.0 / (math.sqrt(hx * hx + hy * hy + hz * hz) + 1e-9)
            hx *= inv
            hy *= inv
            hz *= inv
            qx = gny * hz - gnz * hy                       # lateral = n x forward (points left)
            qy = gnz * hx - gnx * hz
            qz = gnx * hy - gny * hx
            rx, ry, rz = Px - px, Py - py, Pz - pz
            cvx = vx + wy * rz - wz * ry
            cvy = vy + wz * rx - wx * rz
            cvz = vz + wx * ry - wy * rx
            vl = cvx * hx + cvy * hy + cvz * hz
            vt = cvx * qx + cvy * qy + cvz * qz
            avl = vl if vl >= 0 else -vl
            sgn = 1.0 if vl >= 0 else -1.0
            locked = k >= 2 and self.handbrake > 0.6 and avl > 0.3
            hb_f = self.handbrake * RP["handbrake_force"] if k >= 2 else 0.0
            if k >= 2 and hb_f > 0.97 * Fmax and avl > 0.3:
                locked = True
            if locked:
                sp = math.sqrt(vl * vl + vt * vt) + 1e-6
                fk = Fmax * surf["kin"]
                if sp < 2.0:
                    fk = min(fk, m_eff * sp / dt * 0.5)
                Fl, Ft = -fk * vl / sp, -fk * vt / sp
                self.arel[k] = math.atan2(vt, avl if avl > 1.0 else 1.0)
                spin = False
            else:
                b_req = brk * (bf if k < 2 else 1 - bf) * 0.5 + hb_f
                b_req = min(b_req, 0.90 * Fmax)            # ABS: leaves some grip to steer with
                opp = b_req + (surf["roll"] * (1.0 + 6.0 * wdm) + getattr(self, "snow_roll", 0.0)) * N    # ...and it drags (deep snow: more)
                cap_o = m_eff * avl / dt * 0.5
                if avl < 0.6 and self.throttle < 0.02 and self.speed < 0.8:     # at a crawl with no drive: the car stays put (auto-hold),
                    opp = max(opp, 0.9 * Fmax)             # instead of creeping or buzzing on a slope
                    cap_o = m_eff * avl / dt * 0.9
                if opp > cap_o:
                    opp = cap_o
                Fx_req = F_drive * drive_share[k] - sgn * opp
                spin = Fx_req > Fmax or Fx_req < -Fmax
                Fl = _clamp(Fx_req, -Fmax, Fmax)
                alpha = math.atan2(vt, avl if avl > 1.0 else 1.0)
                # tyre relaxation: the slip that builds the lateral force follows the real slip over the tyre's
                # relaxation length (carcass + contact patch must roll through), so the force is smooth and a
                # kicked wheel does not flip its force in one tick. Speed floor keeps it quick at a crawl.
                if wk["contact"] and not wk["locked"]:
                    ar = self.arel[k]
                    alpha = ar + (alpha - ar) * (1.0 - math.exp(-(avl if avl > 2.5 else 2.5) * dt * RELAX_INV))
                self.arel[k] = alpha
                Ft = -Fmax * math.sin(surf["C"] * math.atan(surf["B"] * alpha))
                if spin:
                    Fl *= surf["kin"]
                    Ft *= surf["kin"]
                cap = math.sqrt(max(Fmax * Fmax - Fl * Fl, 0.0))
                Ft = _clamp(Ft, -cap, cap)
                cap_t = m_eff * (vt if vt >= 0 else -vt) / dt * 0.5
                Ft = _clamp(Ft, -cap_t, cap_t)
            new_spin[k] = spin
            slipv = vt if vt >= 0 else -vt
            if slipv > sl_max:
                sl_max = slipv
            # the ground pushes along its normal (the suspension's links carry the sideways load), the tyre in its plane
            fxw = gnx * N + hx * Fl + qx * Ft
            fyw = gny * N + hy * Fl + qy * Ft
            fzw = gnz * N + hz * Fl + qz * Ft
            Fx += fxw
            Fy += fyw
            Fz += fzw
            Tx += ry * fzw - rz * fyw
            Ty += rz * fxw - rx * fzw
            Tz += rx * fyw - ry * fxw
            wk["contact"], wk["compression"], wk["load"], wk["surface"] = True, c, N, sname
            wk["slip_angle"] = math.atan2(vt, max(avl, 0.5))
            wk["spin"], wk["locked"], wk["slip_speed"] = spin, locked, slipv
            # wear: hard work and slides
            use = math.sqrt(Fl * Fl + Ft * Ft) / (Fmax + 1.0)
            self.wear += dt * TYRE_WEAR.get(self.tyre, 1.0) * (2.2e-5 * avl * use * use + 6e-5 * slipv * (1.6 if self.tyre == "tarmac" and sname != "tarmac" else 1.0))
        if self.wear > 1.0:
            self.wear = 1.0
        if hard_land > 4.5 and self.hit_cool <= 0:
            self.hurt(0.0, 0.0, -0.42, 0.004 * (hard_land - 4.5) ** 1.5, "land")
            self.add_dent_body(0.0, 0.0, -0.42, 0.004 * (hard_land - 4.5) ** 1.5)
            self.hit_cool = 0.3
        self.landing = hard_land

        # ---- the body against the ground (heavy landings, rollovers)
        if uz < 0.8 or pz - zc < self.ride - 0.10 or n_contact < 2:
            Kb, Cb = 140000.0, 9000.0
            mu_b = RP["body_friction"]
            for (bx, by, bz) in self.body_pts:
                Cx = px + R[0] * bx + R[1] * by + R[2] * bz
                Cy = py + R[3] * bx + R[4] * by + R[5] * bz
                Cz = pz + R[6] * bx + R[7] * by + R[8] * bz
                zg, sf, dzds, dzdl = loc(Cx, Cy, s, lat, px, py, tx, ty)
                pen = zg - Cz
                if pen <= 0:
                    continue
                gnx = -dzds * tx + dzdl * ty
                gny = -dzds * ty - dzdl * tx
                inv = 1.0 / math.sqrt(gnx * gnx + gny * gny + 1.0)
                gnx, gny, gnz = gnx * inv, gny * inv, inv
                pen *= gnz
                rx, ry, rz = Cx - px, Cy - py, Cz - pz
                cvx = vx + wy * rz - wz * ry
                cvy = vy + wz * rx - wx * rz
                cvz = vz + wx * ry - wy * rx
                vn = cvx * gnx + cvy * gny + cvz * gnz
                Fn = Kb * min(pen, 0.25) - Cb * vn
                if Fn <= 0:
                    continue
                if vn < -4.0 and self.hit_cool <= 0:
                    self.hurt(bx, by, bz, 0.012 * (-vn - 4.0) ** 1.5, "ground")
                    self.add_dent_body(bx, by, bz, 0.012 * (-vn - 4.0) ** 1.5)
                    self.hit_cool = 0.4
                    self.hits += 1
                    self.last_hit = "ground"
                tvx, tvy, tvz = cvx - vn * gnx, cvy - vn * gny, cvz - vn * gnz
                tv = math.sqrt(tvx * tvx + tvy * tvy + tvz * tvz) + 1e-6
                ff = min(mu_b * Fn, m * 0.15 * tv / dt)
                fxw = gnx * Fn - ff * tvx / tv
                fyw = gny * Fn - ff * tvy / tv
                fzw = gnz * Fn - ff * tvz / tv
                Fx += fxw
                Fy += fyw
                Fz += fzw
                Tx += ry * fzw - rz * fyw
                Ty += rz * fxw - rx * fzw
                Tz += rx * fyw - ry * fxw

        # ---- integrate (semi-implicit Euler)
        ax_, ay_, az_ = Fx / m, Fy / m, Fz / m
        vx += ax_ * dt
        vy += ay_ * dt
        vz += az_ * dt
        px += vx * dt
        py += vy * dt
        pz += vz * dt
        tbx = R[0] * Tx + R[3] * Ty + R[6] * Tz                     # torque in the body frame
        tby = R[1] * Tx + R[4] * Ty + R[7] * Tz
        tbz = R[2] * Tx + R[5] * Ty + R[8] * Tz
        wbx += (tbx - (wby * Iz * wbz - wbz * Iy * wby)) / Ix * dt
        wby += (tby - (wbz * Ix * wbx - wbx * Iz * wbz)) / Iy * dt
        wbz += (tbz - (wbx * Iy * wby - wby * Ix * wbx)) / Iz * dt
        if n_contact == 0:                                           # a little air damping in flight
            wbx *= 1 - 0.15 * dt
            wby *= 1 - 0.15 * dt
            wbz *= 1 - 0.15 * dt
        wm = math.sqrt(wbx * wbx + wby * wby + wbz * wbz)
        if wm > 40.0:                                                # nothing real spins this fast
            k_ = 40.0 / wm
            wbx, wby, wbz = wbx * k_, wby * k_, wbz * k_
        self.w = [wbx, wby, wbz]
        th = math.sqrt(wbx * wbx + wby * wby + wbz * wbz) * dt
        if th > 1e-9:
            kx, ky, kz = wbx * dt / th, wby * dt / th, wbz * dt / th
            c_, s_ = math.cos(th), math.sin(th)
            t_ = 1 - c_
            r00, r01, r02 = c_ + kx * kx * t_, kx * ky * t_ - kz * s_, kx * kz * t_ + ky * s_
            r10, r11, r12 = ky * kx * t_ + kz * s_, c_ + ky * ky * t_, ky * kz * t_ - kx * s_
            r20, r21, r22 = kz * kx * t_ - ky * s_, kz * ky * t_ + kx * s_, c_ + kz * kz * t_
            a0, a1, a2, b0, b1, b2, c0, c1, c2 = R
            R = [a0 * r00 + a1 * r10 + a2 * r20, a0 * r01 + a1 * r11 + a2 * r21, a0 * r02 + a1 * r12 + a2 * r22,
                 b0 * r00 + b1 * r10 + b2 * r20, b0 * r01 + b1 * r11 + b2 * r21, b0 * r02 + b1 * r12 + b2 * r22,
                 c0 * r00 + c1 * r10 + c2 * r20, c0 * r01 + c1 * r11 + c2 * r21, c0 * r02 + c1 * r12 + c2 * r22]
            # re-orthonormalise (Gram-Schmidt on the columns)
            f0, f1, f2 = R[0], R[3], R[6]
            n_ = 1.0 / math.sqrt(f0 * f0 + f1 * f1 + f2 * f2)
            f0, f1, f2 = f0 * n_, f1 * n_, f2 * n_
            l0, l1, l2 = R[1], R[4], R[7]
            d_ = l0 * f0 + l1 * f1 + l2 * f2
            l0, l1, l2 = l0 - d_ * f0, l1 - d_ * f1, l2 - d_ * f2
            n_ = 1.0 / math.sqrt(l0 * l0 + l1 * l1 + l2 * l2)
            l0, l1, l2 = l0 * n_, l1 * n_, l2 * n_
            u0, u1, u2 = f1 * l2 - f2 * l1, f2 * l0 - f0 * l2, f0 * l1 - f1 * l0
            R = [f0, l0, u0, f1, l1, u1, f2, l2, u2]
        self.R = R
        self.px, self.py, self.pz = px, py, pz
        self.vx, self.vy, self.vz = vx, vy, vz
        self.collide_trees(st)

        # ---- telemetry
        self.hit_cool -= dt
        was_air = self.airborne
        self.airborne = n_contact == 0
        if self.airborne:
            self.air_t += dt
        elif was_air:
            self.last_air = self.air_t
            self.max_air = max(self.max_air, self.air_t)
            self.air_t = 0.0
        hfx, hfy = R[0], R[3]
        hn = math.hypot(hfx, hfy) or 1.0
        hfx, hfy = hfx / hn, hfy / hn
        vlh = vx * hfx + vy * hfy
        vth = -vx * hfy + vy * hfx
        self.v_long, self.v_lat = vlh, vth
        self.a_long = ax_ * hfx + ay_ * hfy
        self.a_lat = -ax_ * hfy + ay_ * hfx
        self.slip = math.degrees(math.atan2(abs(vth), max(abs(vlh), 1.0)))
        rear_slide = any(self.wheel[q]["contact"] and abs(self.wheel[q]["slip_angle"]) > 0.22 for q in (2, 3))
        self.sliding = n_contact > 0 and (self.slip > 6.0 and abs(vth) > 1.5 or rear_slide or any(new_spin) or
                                          any(self.wheel[q]["locked"] for q in (2, 3)))
        if surf_votes:
            self.surface = max(surf_votes, key=surf_votes.get)
        else:
            self.surface = "air"


    # ------------------------------------------------------------ trees and rocks
    TREE_R = 0.95                       # the body as three discs along its length (plan view)
    TREE_X = (1.35, 0.0, -1.35)

    def collide_trees(self, st):
        R = self.R
        fx, fy = R[0], R[3]
        fn = math.hypot(fx, fy)
        if fn < 0.3:
            fx, fy = 1.0, 0.0
        else:
            fx, fy = fx / fn, fy / fn
        bottom = self.pz - 0.4
        Iz = RP["inertia"][2]
        m = RP["mass"]
        hit_v = 0.0
        hit_pt = None
        for bx in self.TREE_X:
            cx, cy = self.px + fx * bx, self.py + fy * bx
            for t in st.trees_near(cx, cy):
                tx, ty, tz, tr, th, kind = t
                if bottom > tz + th:
                    continue                                    # over a low rock
                dx, dy = cx - tx, cy - ty
                d2 = dx * dx + dy * dy
                rr = tr + self.TREE_R
                if d2 >= rr * rr:
                    continue
                d = math.sqrt(d2) + 1e-6
                nx, ny = dx / d, dy / d
                pen = rr - d
                self.px += nx * pen
                self.py += ny * pen
                rx, ry = cx - nx * self.TREE_R - self.px, cy - ny * self.TREE_R - self.py
                wz = R[6] * self.w[0] + R[7] * self.w[1] + R[8] * self.w[2]
                cvx, cvy = self.vx - wz * ry, self.vy + wz * rx
                vn = cvx * nx + cvy * ny
                if vn >= 0:
                    continue
                rn = rx * ny - ry * nx
                J = -(1.25) * vn / (1.0 / m + rn * rn / Iz)
                tvx, tvy = cvx - vn * nx, cvy - vn * ny
                tv = math.hypot(tvx, tvy) + 1e-6
                Jt = min(0.4 * J, tv / (1.0 / m) * 0.5)
                jx, jy = J * nx - Jt * tvx / tv, J * ny - Jt * tvy / tv
                self.vx += jx / m
                self.vy += jy / m
                dwz = (rx * jy - ry * jx) / Iz
                self.w[0] += R[6] * dwz
                self.w[1] += R[7] * dwz
                self.w[2] += R[8] * dwz
                if -vn > hit_v:
                    hit_v = -vn
                    self.tree_hit = TREE_NAMES[kind]
                    hit_pt = (cx - nx * self.TREE_R, cy - ny * self.TREE_R)
        if hit_v > 2.5:
            tdm = 0.010 * (hit_v - 2.5) ** 1.5 * (0.75 if self.tree_hit == "rock" else 1.0)
            if hit_pt is None:
                self.hurt(1.0, 0.0, 0.0, tdm)
            else:
                self.hurt_world(hit_pt[0], hit_pt[1], self.pz + 0.05, tdm)
            if hit_pt is not None:
                self.add_dent(hit_pt[0], hit_pt[1], self.pz + 0.05, 0.010 * (hit_v - 2.5) ** 1.5 * (0.75 if self.tree_hit == "rock" else 1.0))
            self.hits += 1
            self.last_hit = self.tree_hit
            self.last_hit_v = hit_v


def st_surf_name(i):
    return _SURF_NAMES[i]


from rally.stage import SURFACES as SURF_PARAMS, SURF_NAMES as _SURF_NAMES, TREE_KINDS as TREE_NAMES  # noqa: E402
