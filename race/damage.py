"""Component damage for the Grand Prix car (API v4), the rally's damage model carried over to an F1 car.

Every car has a health figure per component, 0 (new) .. 1 (broken / gone):

  aero      front_wing_l, front_wing_r, rear_wing, floor            downforce (and so grip) and drag; at 1 a wing is gone
  bodywork  sidepod_l, sidepod_r                                    cooling (the radiators live in them) and drag
  power     engine, gearbox, ers                                    power, misfires, top speed, ERS kW
  chassis   brakes, steering, susp_fl, susp_fr, susp_rl, susp_rr    braking, steering slack and pull, grip per corner
  tyres     tyre_fl, tyre_fr, tyre_rl, tyre_rr                      PUNCTURES: how far each tyre has deflated (1 = flat)

A hit is spread over the components by where it lands on the car (body frame: x forward, y left, metres from the car's
centre; the car is 5.6 m x 2.0 m, wheels at x +-1.8, y +-0.8) and what it was: another car, the wall, debris, the
grass. F1 cars are fragile at the ends: a light touch takes an endplate off, a tap from behind breaks a front wing, a
wing or an endplate on someone's tyre cuts it. A wing or sidepod at 1.0 comes off and lies on the track as debris, and
so do carbon shards from a big hit; other cars that run over a piece can cut a tyre on it. The marshals clear it.

The car still has one overall `damage` figure (0..1) for v1-v3 bots and old code; it no longer decides the tow. A car is
towed (and rebuilt, +30 s in a race) when it cannot go on: engine, gearbox or steering broken, or ONE BROKEN WHEEL. A
suspension corner bent past WHEEL_BREAK breaks outright (it snaps to 1.0): the wheel hangs off its tether, or on a big
hit is torn off the car altogether (car.woff, and the wheel bounces down the track as debris). Everything else you can
drive back to the pits on: a broken wing, a puncture (slowly: a flat at speed tears up the floor and in the end the
suspension), a cooked engine that is only down on power.

Bodywork breaks like the rally's panels: a light knock only scuffs a wing or a sidepod (it counts for less the lighter it
is), and the slightest touches (debris, a brush) never take one off: they leave it hanging at PANEL_LOOSE, flapping,
until something real hits it. Every hit also leaves a mark where it landed (car.marks: scraped carbon, another car's
tyre rubber, its paint), for the viewers.

The engine has a temperature: heat from the power it makes, cooling from the air through the sidepods (less with a
damaged sidepod, a little less in another car's wake). Over ENGINE_HOT it wears quickly. v4 bots see it and can lift.

At a pit stop the crew can repair (service "repair": True = everything, or a list of components); each component has its
own repair time (REPAIR_S x how damaged it is; a new nose is a flat NOSE_S). New tyres fix punctures.

Healthy cars drive exactly as before: every effect here is 1.0 / 0.0 at zero damage.
"""
import math
import random
import zlib

PARTS = ("front_wing_l", "front_wing_r", "rear_wing", "floor", "sidepod_l", "sidepod_r",
         "engine", "gearbox", "ers", "brakes", "steering",
         "susp_fl", "susp_fr", "susp_rl", "susp_rr",
         "tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr")
WHEELS = ("fl", "fr", "rl", "rr")
TYRE_KEYS = tuple("tyre_" + w for w in WHEELS)
SUSP_KEYS = tuple("susp_" + w for w in WHEELS)
VITAL = ("engine", "gearbox", "steering") + SUSP_KEYS          # any of these at 1.0: the car cannot go on (towed)
WHEEL_BREAK = 0.8                     # a suspension corner bent this far breaks: 1.0, the wheel is hanging off (out of the race)
WHEEL_NAMES = ("front left", "front right", "rear left", "rear right")
# a part at 1.0 that comes off the car: (debris kind, body-frame point it drops from)
DETACH = {"front_wing_l": ("wing", (2.55, 0.55)), "front_wing_r": ("wing", (2.55, -0.55)),
          "rear_wing": ("rear_wing", (-2.6, 0.0)),
          "sidepod_l": ("bodywork", (-0.3, 0.8)), "sidepod_r": ("bodywork", (-0.3, -0.8))}
WHEEL_DROP = {"wheel_" + w: ("wheel", (1.8 if i < 2 else -1.8, 0.8 if i % 2 == 0 else -0.8)) for i, w in enumerate(WHEELS)}
# bodywork breaks like the rally's panels (rally/car.py _panel): a knock below PANEL_FIRM (in hit size) counts for less the
# lighter it is (down to PANEL_LIGHT of itself), and one below PANEL_TAP can't take a part off: it hangs at PANEL_LOOSE
PANEL_FIRM, PANEL_LIGHT, PANEL_TAP, PANEL_LOOSE = 0.12, 0.4, 0.03, 0.94
TEAR_AT, TEAR_SPAN = 0.3, 0.9          # a corner broken by a hit of size a is torn off with chance (a - TEAR_AT) / TEAR_SPAN
MARK_MAX = 16                          # impact marks kept per car (viewers only)
DENT_MAX = 12                          # crush points kept per car (viewers only: the bodywork is pushed in there)
DENT_K, DENT_SIDE = 2.2, 1.5           # a hit of size a crushes a*DENT_K, a side hit (the sidepod and its intake) x DENT_SIDE more
# a high-speed T-bone: one car's nose square into another's side at TBONE_V (m/s, 60 km/h) of closing speed or more. Where it lands on the victim decides it: its nose (the whole front wing goes), its tail (the rear
# wing and the crash structure go), or its middle: the chassis folds (TBONE_BEND rad), the driver gets out, it burns.
TBONE_V, TBONE_SIN = 16.7, 0.55
TBONE_BEND = math.radians(30.0)
# a heavy hit square on the nose crushes the crash structure: it folds in on itself and the nose gets shorter. A hit of
# size a crushes (a - NOSE_A0) * NOSE_K of the way (1 = the whole crushable nose, about 0.75 m); viewers only, a new nose
# (both front wing halves repaired) puts it right
NOSE_A0, NOSE_K, NOSE_HALF = 0.12, 1.5, 0.6
# what a viewer (and a v4 bot looking at another car) can see
VISIBLE = ("front_wing_l", "front_wing_r", "rear_wing", "sidepod_l", "sidepod_r", "floor") + TYRE_KEYS

# ---- the car's shape (body frame) ----
WHEEL_X, WHEEL_Y = 1.8, 0.8           # wheel centres
TYRE_HX, TYRE_IN = 0.42, 0.52          # a tyre spans x +-TYRE_HX about its axle and |y| from TYRE_IN outwards...
REAR_TYRE_BACK = 1.0                   # ...but nothing sticks out behind a rear tyre at the side of the car: a hit there is on it
NOSE_X, TAIL_X = 2.12, -2.2            # ahead of this: front wing / nose; behind this: rear wing, crash structure, diffuser

# ---- how big a hit is (the size `amt` that hurt() spreads) ----
CAR_V0, CAR_K = 0.8, 1.0 / 25.0        # car contact: (dv - CAR_V0) * CAR_K   (dv = the impulse's speed change, m/s)
WALL_V0, WALL_K = 1.0, 1.0 / 12.0      # wall: (wall impulse speed change - WALL_V0) * WALL_K (the impulse is ~1/3 of the
                                       # normal speed: the car pivots on the corner that hits)
WING_FRAGILE = 5.0                     # wings, endplates and the nose take this many times what the rest would
# chance (per contact) that a tyre is cut, by what touched it: a wing / endplate / floor edge is sharp carbon
CUT_BY = {"front_wing": 0.55, "rear": 0.4, "sidepod": 0.25, "front_side": 0.3, "rear_side": 0.25, "tyre": 0.06, "body": 0.15}
CUT_WALL = 0.9                         # wall: chance per unit of hit size

# ---- effects ----
AERO_FW, AERO_RW, AERO_FLOOR = 0.16, 0.30, 0.38      # share of the downforce: each front wing half, rear wing, floor
FRONT_SHARE = 2 * AERO_FW + AERO_FLOOR / 2           # 0.51 of the downforce is on the front axle
ENGINE_HOT = 130.0                     # degC: above this the engine wears
ENGINE_COOK = 0.0015                   # engine damage per second per degC over ENGINE_HOT
# the temperature heads for air + ENGINE_BASE + ENGINE_RISE x (power made / cooling) with a time constant ENGINE_TAU:
# a healthy car at full power on a hot day in another car's wake stays under ENGINE_HOT; half the sidepod cooling gone
# and it gets there on long straights; both sidepods gone and it cooks unless the driver lifts
ENGINE_BASE, ENGINE_RISE, ENGINE_TAU = 40.0, 52.0, 8.0
TOP_SPEED = 99.0                       # m/s: a car's power-limited top speed (a hurt gearbox loses its top gears)
FLAT_DRAG = 0.45                       # m/s^2 of rolling drag per flat tyre
REPAIR_S = {"front_wing_l": 0.0, "front_wing_r": 0.0, "rear_wing": 14.0, "floor": 22.0, "sidepod_l": 6.0, "sidepod_r": 6.0,
            "engine": 40.0, "gearbox": 30.0, "ers": 18.0, "brakes": 10.0, "steering": 14.0,
            "susp_fl": 14.0, "susp_fr": 14.0, "susp_rl": 14.0, "susp_rr": 14.0,
            "tyre_fl": 0.0, "tyre_fr": 0.0, "tyre_rl": 0.0, "tyre_rr": 0.0}
NOSE_S = 6.0                           # a new nose (both front wing halves) when either is damaged
REPAIRABLE = tuple(k for k in PARTS if not k.startswith("tyre_"))


def _clamp(v, a, b):
    return a if v < a else b if v > b else v


# ------------------------------------------------------------------ per-car state
def reset(car):
    """Every component new. Keeps the car's random stream (per car, so contacts are reproducible in tests)."""
    car.parts = dict.fromkeys(PARTS, 0.0)
    car.leak = [0.0, 0.0, 0.0, 0.0]          # tyre deflation per second (a puncture), per wheel
    car.engine_temp = getattr(car, "engine_temp", 90.0)
    car.cut_until = 0.0                      # misfire: no power until this sim time
    car.wreck_at = None                      # sim time it was wrecked: it lies there until the recovery truck comes
    car.woff = 0                             # wheels torn off the car (bit i = WHEELS[i])
    car.marks = []                           # [bx, by, sev, kind, ang(, colour)]: where it was hit (see mark())
    car.dents = []                           # [bx, by, sev, px, py]: where the bodywork is crushed, pushed along (px, py)
    car.nose = 0.0                           # how far the nose is crushed in (0..1, see NOSE_K)
    car.bent = None                          # (bx, rad): a T-boned chassis folded about this point (+ = the nose swings left)
    car.fire = False                         # burning (a T-bone in the middle: the fuel cell / battery)
    car.nodrv = False                        # the driver has climbed out
    car.steer_dir = 1.0                      # the side a bent steering arm pulls to (+ = left)
    car.fallen = []                          # parts that came off since the sim last looked (-> debris)
    car.shards = []                          # (world x, y, n) carbon shards to drop since the sim last looked
    car.dmg_events = []                      # ("text") to log since the sim last looked
    car.dfx = NEUTRAL
    if not hasattr(car, "drng"):
        car.drng = random.Random(zlib.crc32(str(getattr(car, "name", car)).encode()))


NEUTRAL = {"down": 1.0, "bal_f": 1.0, "bal_r": 1.0, "mech": 1.0, "drag": 1.0, "power": 1.0, "vmax": 1e9, "brake": 1.0,
           "ers": 1.0, "drs_ok": True, "pull": 0.0, "steer_dz": 0.0, "steer_range": 1.0, "roll": 0.0, "flat": 0.0,
           "down_f": 1.0, "down_r": 1.0, "mech_f": 1.0, "mech_r": 1.0}


def overall(p):
    """One figure, 0..1, for v1-v3 bots and old code (their "should I pit" number): how close the car is to being towed,
    how much aero it has lost, and the rest."""
    vit = max(p[k] for k in VITAL)
    aero = 0.55 * max(p["front_wing_l"], p["front_wing_r"]) + 0.5 * p["rear_wing"] + 0.3 * p["floor"]
    rest = (p["sidepod_l"] + p["sidepod_r"] + p["ers"] + p["brakes"]) / 4 + max(p[k] for k in TYRE_KEYS)
    return min(1.0, 0.55 * vit + aero + 0.25 * rest)     # a lost front wing alone is 0.55: v3's crew calls the car in


def wrecked(car):
    p = car.parts
    return any(p[k] >= 1.0 for k in VITAL) or bool(getattr(car, "bent", None))


def wreck_cause(car):
    p = car.parts
    if getattr(car, "bent", None):
        return "T-boned, chassis broken"
    for i, name in enumerate(WHEEL_NAMES):
        if getattr(car, "woff", 0) >> i & 1:
            return "lost the %s wheel" % name
    if p["engine"] >= 1.0:
        return "engine failure"
    if p["gearbox"] >= 1.0:
        return "gearbox failure"
    for w, name in zip(WHEELS, WHEEL_NAMES):
        if p["susp_" + w] >= 1.0:
            return "broken wheel, %s" % name
    if p["steering"] >= 1.0:
        return "broken steering"
    return "wrecked"


def set_overall(car, v):
    """compatibility for `car.damage = v`: 0 repairs everything, 1 breaks everything, anything else is a generic hit
    for the difference"""
    if v <= 0.0:
        reset(car)
    elif v >= 1.0:
        for k in PARTS:
            car.parts[k] = 1.0
        car.dfx = effects(car)
    elif v > overall(car.parts) + 1e-9:
        base = dict(car.parts)
        lo, hi = 0.0, 1.0                                 # the same amount added to every part, found by bisection
        for _ in range(30):
            x = (lo + hi) / 2
            for k in PARTS:
                if not k.startswith("tyre_"):
                    car.parts[k] = min(0.99, base[k] + x)
            lo, hi = (x, hi) if overall(car.parts) < v else (lo, x)
        car.dfx = effects(car)


def add(car, name, v):
    """Add damage to one component (0..1)."""
    if not v > 0.0 or v == float("inf"):
        return
    p = car.parts
    old = p[name]
    new = old + v
    if new >= WHEEL_BREAK and name in SUSP_KEYS:       # bent this far, the corner breaks: the wheel hangs off
        new = 1.0
    p[name] = 1.0 if new > 1.0 else new
    if p[name] >= 1.0 > old:
        if name in DETACH:
            car.fallen.append(name)
            nice = {"front_wing_l": "its front wing (left)", "front_wing_r": "its front wing (right)",
                    "rear_wing": "its REAR WING", "sidepod_l": "the left sidepod bodywork", "sidepod_r": "the right sidepod bodywork"}
            car.dmg_events.append("lost " + nice[name])


def panel(car, name, v, amt):
    """Bodywork (a part in DETACH) takes v from a hit of size amt: light knocks count for less, and the slightest touches
    leave it hanging at PANEL_LOOSE (the rally's panels, rally/car.py _panel)."""
    if not v > 0.0:
        return
    k = amt / PANEL_FIRM
    v *= PANEL_LIGHT if k < PANEL_LIGHT else k if k < 1.0 else 1.0
    old = car.parts[name]
    if amt < PANEL_TAP and old < 1.0 and old + v > PANEL_LOOSE:
        v = max(0.0, PANEL_LOOSE - old)
    add(car, name, v)


def mark(car, bx, by, sev, kind, ang, col=None):
    """Remember where a hit landed, for the viewers: kind 0 scraped carbon (a wall, carbon on carbon), 1 another car's
    tyre rubber, 2 another car's paint (col); ang = the direction the surfaces slid, in the body frame. A full list merges a
    new mark into the nearest one of its kind (or forgets the oldest)."""
    sev = min(1.0, sev)
    if sev < 0.01:
        return
    m = car.marks
    if len(m) >= MARK_MAX:
        near = min((q for q in m if q[3] == kind), key=lambda q: (q[0] - bx) ** 2 + (q[1] - by) ** 2, default=None)
        if near is not None and (near[0] - bx) ** 2 + (near[1] - by) ** 2 < 0.5 ** 2:
            near[2] = round(min(1.0, near[2] + sev * 0.5), 2)
            return
        m.pop(0)
    a = ang % math.pi                                     # a streak has no direction: keep it in 0..pi
    e = [round(bx, 2), round(by, 2), round(sev, 2), kind, round(a, 2)]
    if kind == 2 and col:
        e.append(col)
    m.append(e)


def dent(car, bx, by, sev, px=None, py=None):
    """Crush the bodywork at body point (bx, by) by sev (0..1, about 0.35 m at 1), pushed along (px, py) (default: towards the
    middle of the car). A full list merges into the nearest dent."""
    if sev < 0.02:
        return
    if px is None:
        l = math.hypot(bx, by) or 1.0
        px, py = -bx / l, -by / l
    d = car.dents
    near = min(d, key=lambda q: (q[0] - bx) ** 2 + (q[1] - by) ** 2, default=None)
    if near is not None and ((near[0] - bx) ** 2 + (near[1] - by) ** 2 < 0.35 ** 2 or len(d) >= DENT_MAX):
        near[2] = round(min(1.0, near[2] + sev * (1.0 if len(d) < DENT_MAX else 0.6)), 2)
        return
    d.append([round(bx, 2), round(by, 2), round(min(1.0, sev), 2), round(px, 2), round(py, 2)])


def crush(car, bx, by, amt, reg):
    """The crush a hit of size amt at (bx, by) leaves (dent()): the sides crumple most (the sidepod and its intake)."""
    side = reg in ("sidepod", "front_side", "rear_side")
    if side:                                             # straight in from that side; and the intake at the front of the pod
        sy = 1.0 if by >= 0 else -1.0
        dent(car, bx, by, amt * DENT_K * DENT_SIDE, 0.0, -sy)
        if -1.4 < bx < 1.0:
            dent(car, 0.45, 0.72 * sy, amt * DENT_K * DENT_SIDE * 0.8 * (1.0 - min(1.0, abs(bx - 0.45) / 1.6)), -0.25, -sy)
    else:
        dent(car, bx, by, amt * DENT_K)
        if reg == "front_wing" and abs(by) < NOSE_HALF:
            nose_crush(car, (amt - NOSE_A0) * NOSE_K * (1.0 - 0.5 * abs(by) / NOSE_HALF))


def nose_crush(car, v):
    """The nose folds in by v more (0..1 of its crushable length)."""
    if v > 0.0:
        car.nose = round(min(1.0, getattr(car, "nose", 0.0) + v), 3)


def tbone(hit, vic, pv):
    """hit's nose has gone square into vic's side at speed, at vic's body point pv. Returns where (front | back | middle)."""
    bx, by = pv
    sy = 1.0 if by >= 0 else -1.0
    for k in ("front_wing_l", "front_wing_r"):           # the nose that did it is gone
        add(hit, k, 1.0)
    dent(hit, 2.6, 0.0, 1.0, -1.0, 0.0)
    nose_crush(hit, 1.0)
    if bx > 0.9:
        where = "front"
        for k in ("front_wing_l", "front_wing_r"):
            add(vic, k, 1.0)
        add(vic, "susp_f" + ("l" if sy > 0 else "r"), 0.6)
        add(vic, "steering", 0.5)
        dent(vic, max(bx, 1.6), 0.6 * sy, 1.0, -0.3, -sy)
    elif bx < -1.35:
        where = "back"
        add(vic, "rear_wing", 1.0)
        add(vic, "gearbox", 0.5)
        add(vic, "floor", 0.4)
        add(vic, "susp_r" + ("l" if sy > 0 else "r"), 0.5)
        dent(vic, min(bx, -1.9), 0.55 * sy, 1.0, 0.3, -sy)
    else:
        where = "middle"
        vic.bent = (round(bx, 2), round(sy * TBONE_BEND, 3))   # hit on the left: the middle goes right, the ends swing left
        vic.fire = True
        vic.nodrv = True
        dent(vic, bx, 0.75 * sy, 1.0, 0.0, -sy)
        for k in ("floor", "sidepod_l" if sy > 0 else "sidepod_r", "ers"):
            add(vic, k, 1.0)
        add(vic, "engine", 0.6)
    vic.dmg_events.append("T-BONED (%s)" % where)
    for c in (hit, vic):
        c.shards.append((*world_point(vic, bx, by), 3))
        c.dfx = effects(c)
    return where


def deform(car):
    """What viewers need to bend the car's shape (None when it is straight)."""
    d, b, n = getattr(car, "dents", None), getattr(car, "bent", None), getattr(car, "nose", 0.0)
    if not d and not b and not n and not getattr(car, "nodrv", False):
        return None
    out = {"d": d} if d else {}
    if n:
        out["n"] = round(n, 2)
    if b:
        out["bend"] = list(b)
    if getattr(car, "fire", False):
        out["fire"] = 1
    if getattr(car, "nodrv", False):
        out["nodrv"] = 1
    return out


def puncture(car, i, severity=1.0):
    """Cut tyre i: it starts deflating (a fast puncture is flat in a few seconds, a slow one in under a minute)."""
    key = TYRE_KEYS[i]
    if car.parts[key] >= 1.0 or car.leak[i] > 0.0:
        return False
    r = car.drng
    fast = r.random() < 0.55 + 0.3 * min(1.0, severity)
    car.leak[i] = r.uniform(0.25, 0.8) if fast else r.uniform(0.012, 0.04)
    car.parts[key] = max(car.parts[key], r.uniform(0.05, 0.3) if fast else 0.02)
    car.dmg_events.append("puncture, %s%s" % (("front left", "front right", "rear left", "rear right")[i],
                                               "" if fast else " (slow)"))
    return True


# ------------------------------------------------------------------ where a hit lands
def body_point(car, wx, wy):
    c, s = math.cos(car.h), math.sin(car.h)
    dx, dy = wx - car.x, wy - car.y
    return dx * c + dy * s, -dx * s + dy * c


def world_point(car, bx, by):
    c, s = math.cos(car.h), math.sin(car.h)
    return car.x + c * bx - s * by, car.y + s * bx + c * by


def region(bx, by):
    """front_wing | rear | tyre_<w> | front_side | sidepod | rear_side | body"""
    ay = abs(by)
    if ay >= TYRE_IN:
        for i, w in enumerate(WHEELS):
            ax = WHEEL_X if i < 2 else -WHEEL_X
            if (by >= 0) == (i % 2 == 0) and ax - (TYRE_HX if i < 2 else REAR_TYRE_BACK) <= bx <= ax + TYRE_HX:
                return "tyre_" + w
    if bx >= NOSE_X:
        return "front_wing"
    if bx <= TAIL_X:
        return "rear"
    if ay < 0.42:
        return "body"
    if bx > 0.8:
        return "front_side"
    if bx > -1.35:
        return "sidepod"
    return "rear_side"


def hurt(car, bx, by, amt, kind="car", other=None, sev=1.0):
    """Spread a hit of size amt over the components by where it lands (body frame) and what it was (kind: car | wall |
    debris | generic). other: the region of the other car that touched (car contacts): whether a tyre is cut.
    Returns the region it landed in."""
    if not amt > 0.0 or amt == float("inf"):
        return None
    def a0(k, v):
        if k in DETACH and kind != "generic":
            panel(car, k, v, amt)
        else:
            add(car, k, v)
    whole = [car.parts[k] < 1.0 for k in SUSP_KEYS]
    if kind == "generic":
        for k in PARTS:
            if not k.startswith("tyre_"):
                a0(k, amt)
        return "body"
    reg = region(bx, by)
    sx, ox = ("l", "r") if by >= 0 else ("r", "l")
    sd = _clamp(abs(by) / 0.9, 0.0, 1.0)                 # how far off the centreline (0 = square on)
    r = car.drng
    if reg == "front_wing":
        w = amt * WING_FRAGILE
        a0("front_wing_" + sx, w * (0.55 + 0.45 * sd))
        a0("front_wing_" + ox, w * 0.55 * (1.0 - sd))
        if amt > 0.1:                                    # past the wing: the nose, the front suspension, the steering rack
            a0("steering", (amt - 0.1) * 0.6)
            a0("susp_f" + sx, (amt - 0.1) * (0.5 + 0.8 * sd))
            a0("floor", (amt - 0.1) * 0.3)
    elif reg.startswith("tyre_"):
        w = reg[5:]
        i = WHEELS.index(w)
        a0("susp_" + w, amt * 1.25)
        if i < 2:
            a0("steering", amt * 0.45)
            a0("front_wing_" + sx, amt * 0.8 * _clamp((bx - WHEEL_X + 0.1) / 0.4, 0.0, 1.0) * WING_FRAGILE)   # the endplate ahead of it
        a0("brakes", amt * 0.12)
        p_cut = (CUT_BY.get(other, 0.15) * _clamp(amt * 6.0, 0.15, 1.0)) if kind == "car" else \
                (CUT_WALL * amt) if kind == "wall" else 0.0
        if p_cut > 0.0 and r.random() < p_cut:
            puncture(car, i, sev)
    elif reg == "rear":
        a0("rear_wing", amt * 2.0 * (0.6 + 0.4 * (1.0 - sd)))
        a0("gearbox", amt * 0.55)
        a0("floor", amt * 0.35)                           # the diffuser
        a0("susp_r" + sx, amt * (0.25 + 0.35 * sd))
        a0("susp_r" + ox, amt * 0.2)
    elif reg == "sidepod":
        a0("sidepod_" + sx, amt * 1.6)
        a0("floor", amt * 0.45)
        a0("ers", amt * 0.25)
        a0("engine", amt * 0.08)
        a0("susp_%s%s" % ("f" if bx > -0.3 else "r", sx), amt * 0.35)
    elif reg == "front_side":
        a0("floor", amt * 0.7)
        a0("susp_f" + sx, amt * 0.65)
        a0("steering", amt * 0.3)
        a0("front_wing_" + sx, amt * 0.4)
        a0("sidepod_" + sx, amt * 0.3)
    elif reg == "rear_side":
        a0("floor", amt * 0.6)
        a0("susp_r" + sx, amt * 0.65)
        a0("sidepod_" + sx, amt * 0.6)
        a0("gearbox", amt * 0.15)
    else:                                                 # the middle (a car on top of another): a bit of everything
        for k in ("floor", "sidepod_l", "sidepod_r", "ers", "engine"):
            a0(k, amt * 0.3)
    if reg in ("front_wing", "front_side") and amt > 0.02 or reg.startswith("tyre_f") and amt > 0.08:
        car.steer_dir = (1.0 if by >= 0 else -1.0) if abs(by) > 0.15 else (1.0 if r.random() < 0.5 else -1.0)
    if amt > 0.15 and reg != "body":                      # a big one: carbon shards on the track
        wx, wy = world_point(car, bx, by)
        car.shards.append((wx, wy, min(3, 1 + int(amt * 3))))
    for i, k in enumerate(SUSP_KEYS):                     # a corner this hit broke: the wheel hangs off, or comes off
        if whole[i] and car.parts[k] >= 1.0:
            if not car.woff >> i & 1 and r.random() < (amt - TEAR_AT) / TEAR_SPAN:
                car.woff |= 1 << i
                car.fallen.append("wheel_" + WHEELS[i])
                car.dmg_events.append("lost its %s WHEEL" % WHEEL_NAMES[i])
            else:
                car.dmg_events.append("broke its %s wheel" % WHEEL_NAMES[i])
    car.dfx = effects(car)
    return reg


def contact(a, b, cp, dv, closing=0.0, dv_b=None):
    """Car-car contact at world point cp with impulse speed change dv (closing: the speed they met at, along the contact
    normal; dv_b: b's own speed change when the cars weigh differently): both cars hurt where they touched.
    Returns (hitter, victim, where) for a T-bone, else None."""
    amt = max(0.0, dv - CAR_V0) * CAR_K
    amt_b = amt if dv_b is None else max(0.0, dv_b - CAR_V0) * CAR_K
    if amt <= 0.0 and amt_b <= 0.0:
        return
    pa, pb = body_point(a, *cp), body_point(b, *cp)
    ra, rb = region(*pa), region(*pb)
    hurt(a, pa[0], pa[1], amt, "car", other=rb, sev=amt * 4)
    hurt(b, pb[0], pb[1], amt_b, "car", other=ra, sev=amt_b * 4)
    if amt > 0.0:
        crush(a, pa[0], pa[1], amt, ra)
    if amt_b > 0.0:
        crush(b, pb[0], pb[1], amt_b, rb)
    out = None
    if closing >= TBONE_V and abs(math.sin(a.h - b.h)) >= TBONE_SIN:
        nose = ("front_wing", "tyre_fl", "tyre_fr")
        sides = ("sidepod", "front_side", "rear_side", "body", "tyre_fl", "tyre_fr", "tyre_rl", "tyre_rr")
        if ra == "front_wing" and rb in sides and not getattr(b, "bent", None):
            out = (a, b, tbone(a, b, pb))
        elif rb == "front_wing" and ra in sides and not getattr(a, "bent", None):
            out = (b, a, tbone(b, a, pa))
    rvx, rvy = getattr(a, "vx", 0.0) - getattr(b, "vx", 0.0), getattr(a, "vy", 0.0) - getattr(b, "vy", 0.0)
    slide = math.atan2(rvy, rvx) if rvx or rvy else 0.0
    for me, p, other, oreg, k in ((a, pa, b, rb, amt), (b, pb, a, ra, amt_b)):
        kind = 1 if oreg.startswith("tyre_") else 0 if oreg in ("front_wing", "rear") else 2
        mark(me, p[0], p[1], k * 3.0, kind, slide - me.h, getattr(other, "color", None))
    return out


def wall(car, pos, hit):
    """The car hit the wall with corner `pos` (world) at normal speed `hit` (m/s)."""
    amt = max(0.0, hit - WALL_V0) * WALL_K
    if amt > 0.0 and pos is not None:
        bx, by = body_point(car, *pos)
        bx, by = _clamp(bx, -2.8, 2.8), _clamp(by, -1.0, 1.0)
        reg = hurt(car, bx, by, amt, "wall", sev=amt * 3)
        crush(car, bx, by, amt, reg)
        v = getattr(car, "vx", 0.0), getattr(car, "vy", 0.0)
        mark(car, bx, by, amt * 3.0, 0, (math.atan2(v[1], v[0]) if v[0] or v[1] else car.h) - car.h)


# ------------------------------------------------------------------ what the damage does
def wing_loss(d):
    """share of a wing's downforce gone at damage d: a chipped endplate costs little, a hanging wing a lot, a lost one all"""
    return 1.0 if d >= 1.0 else 0.55 * d * d


def effects(car):
    """components -> the multipliers the physics uses (see Car.grip / Car.step_track). All neutral when healthy."""
    p = car.parts
    if not any(p.values()):
        return NEUTRAL
    fl, fr = wing_loss(p["front_wing_l"]), wing_loss(p["front_wing_r"])
    rw = 1.0 if p["rear_wing"] >= 1.0 else 0.7 * p["rear_wing"] ** 2
    flo = 0.5 * p["floor"] ** 1.5
    front = AERO_FW * (2.0 - fl - fr) + AERO_FLOOR / 2 * (1.0 - flo)
    rear = AERO_RW * (1.0 - rw) + AERO_FLOOR / 2 * (1.0 - flo)
    down = front + rear                                   # x the healthy downforce
    flat = [p[k] for k in TYRE_KEYS]
    # mechanical grip per corner: a bent corner, a deflating tyre (a flat one has little left)
    corner = [1.0 - 0.25 * p["susp_" + w] - 0.65 * flat[i] ** 1.5 for i, w in enumerate(WHEELS)]
    mf, mr = (corner[0] + corner[1]) / 2, (corner[2] + corner[3]) / 2
    mech = (mf + mr) / 2
    # axle balance at racing speed (the downforce is ~2/3 of the grip at 80 m/s): < 1 = that axle gives up first
    af, ar = front / FRONT_SHARE, rear / (1.0 - FRONT_SHARE)
    gf, gr = (0.45 + 0.55 * af) * mf, (0.45 + 0.55 * ar) * mr
    avg = (gf + gr) / 2 or 1.0
    bal_f, bal_r = gf / avg, gr / avg
    sp = (p["sidepod_l"] + p["sidepod_r"]) / 2
    drag = 1.0 + 0.12 * sp + 0.08 * p["floor"] + 0.05 * (p["front_wing_l"] + p["front_wing_r"]) / 2 - 0.22 * rw \
        + 0.03 * sum(f for f in flat)
    eng, gbx = p["engine"], p["gearbox"]
    power = (1.0 - 0.45 * eng - 0.35 * eng ** 4) * (1.0 - 0.2 * gbx - 0.4 * gbx ** 4)
    vmax = TOP_SPEED * (1.0 - 0.3 * gbx * gbx) if gbx > 0.05 else 1e9
    # a pull to one side: a bent steering arm, an uneven front (wing half, corner), a dragging flat tyre
    left = 0.5 * fl + 0.6 * p["susp_fl"] + 0.3 * p["susp_rl"] + flat[0] + 0.6 * flat[2]
    right = 0.5 * fr + 0.6 * p["susp_fr"] + 0.3 * p["susp_rr"] + flat[1] + 0.6 * flat[3]
    pull = 0.006 * p["steering"] * car.steer_dir + 0.0035 * (left - right)
    return {"down": down, "bal_f": bal_f, "bal_r": bal_r, "mech": mech, "drag": drag, "power": max(0.05, power),
            "vmax": vmax, "brake": 1.0 - 0.45 * p["brakes"], "ers": 1.0 - p["ers"], "drs_ok": p["rear_wing"] < 0.4,
            "pull": pull, "steer_dz": 0.06 * p["steering"], "steer_range": 1.0 - 0.35 * p["steering"],
            "roll": FLAT_DRAG * sum(f ** 2 for f in flat), "flat": max(flat),
            # per axle (the adaptive aero model, race/aero.py, builds its own balance from these instead of bal_f / bal_r)
            "down_f": front / FRONT_SHARE, "down_r": rear / (1.0 - FRONT_SHARE), "mech_f": mf, "mech_r": mr}


class _Parts:
    def __init__(self, parts):
        self.parts = dict(dict.fromkeys(PARTS, 0.0), **{k: v for k, v in (parts or {}).items() if k in PARTS})
        self.steer_dir = 1.0


def effects_of(parts):
    """effects() for a parts dict alone (a bot's me["damage_parts"]): what its own damage does to the car."""
    return effects(_Parts(parts))


def tick(car, dt, t, air=22.0, grass=False):
    """Once per control tick for a car on track: tyres deflate, a flat at speed tears up the car, the engine heats and
    cools (and cooks over ENGINE_HOT), a hurt engine misfires. Refreshes car.dfx."""
    p = car.parts
    v = car.speed
    changed = False
    for i, key in enumerate(TYRE_KEYS):
        if car.leak[i] > 0.0 and p[key] < 1.0:
            p[key] = min(1.0, p[key] + car.leak[i] * dt * (0.4 + min(1.5, v / 50.0)))
            changed = True
        if p[key] >= 0.97 and v > 25.0:                  # running on the rim: the rubber flails and the floor goes
            k = dt * (v / 50.0) ** 2
            add(car, "floor", 0.02 * k)
            add(car, "susp_" + WHEELS[i], 0.006 * k)
            add(car, "sidepod_" + ("l" if i % 2 == 0 else "r"), 0.008 * k * (i >= 2))
            changed = True
    if grass and v > 30.0:                               # the grass and the drainage kerbs under it: the floor's plank
        add(car, "floor", 0.0015 * dt * (v / 50.0))
        changed = True
    # engine temperature
    cool = 1.0 - 0.55 * (p["sidepod_l"] + p["sidepod_r"]) / 2 - 0.08 * getattr(car, "wake", 0.0)
    thr = max(0.0, car.throttle) if t >= car.cut_until else 0.0
    made = thr * min(1.0, v / 45.0) * car.dfx["power"]          # power made (traction-limited at low speed)
    target = air + ENGINE_BASE + ENGINE_RISE * made / cool * getattr(car, "eheat", 1.0)   # eheat: the engine mode (race/vehicle.py)
    car.engine_temp += (target - car.engine_temp) * min(1.0, dt / ENGINE_TAU)
    if car.engine_temp > ENGINE_HOT:
        add(car, "engine", ENGINE_COOK * (car.engine_temp - ENGINE_HOT) * dt)
        changed = True
    # misfires (the throttle is cut for a moment)
    eng = p["engine"]
    if eng > 0.35 and t >= car.cut_until and thr > 0.1 and car.drng.random() < dt * 3.0 * (eng - 0.35):
        car.cut_until = t + 0.1 + 0.2 * car.drng.random()
    if changed:
        car.dfx = effects(car)


def repair_time(car, parts):
    """Crew time to repair these components (a list of names)."""
    p = car.parts
    t = 0.0
    if any(k in parts for k in ("front_wing_l", "front_wing_r")) and max(p["front_wing_l"], p["front_wing_r"]) > 0.02:
        t += NOSE_S
    for k in parts:
        t += REPAIR_S.get(k, 0.0) * p.get(k, 0.0)
    return t


def repair(car, parts):
    for k in parts:
        if k in car.parts:
            car.parts[k] = 0.0
            if k in TYRE_KEYS:
                car.leak[TYRE_KEYS.index(k)] = 0.0
    if not any(car.parts.get(k, 0.0) for k in ("steering",)):
        car.steer_dir = 1.0
    for i, k in enumerate(SUSP_KEYS):
        if car.parts[k] < 1.0:
            car.woff &= ~(1 << i)
    if "front_wing_l" in parts and "front_wing_r" in parts or not car.parts["front_wing_l"] and not car.parts["front_wing_r"]:
        car.nose = 0.0                                    # a new nose
    if not any(car.parts[k] for k in REPAIRABLE):         # rebuilt: fresh bodywork, no marks, no dents
        car.marks = []
        car.dents = []
    car.dfx = effects(car)


def new_tyres(car, wheels):
    """New tyres on these wheel indexes: their punctures are gone."""
    for i in wheels:
        car.parts[TYRE_KEYS[i]] = 0.0
        car.leak[i] = 0.0
    car.dfx = effects(car)


def to_repair(car, want):
    """service.repair -> the components to repair: True = everything repairable that is damaged, a list = those."""
    if want is True:
        return [k for k in REPAIRABLE if car.parts[k] > 0.0]
    if isinstance(want, (list, tuple)):
        return [k for k in want if k in REPAIRABLE and car.parts[k] > 0.0]
    return []


def visible(car):
    """What anyone can see of a car's damage (a v4 bot about other cars; viewers)."""
    p = car.parts
    out = {k: round(p[k], 2) for k in VISIBLE if p[k] >= 0.01}
    for i, w in enumerate(WHEELS):
        if p["susp_" + w] >= 1.0:
            out["wheel_" + w] = "off" if getattr(car, "woff", 0) >> i & 1 else "broken"
    if p["engine"] > 0.5 or car.engine_temp > ENGINE_HOT:
        out["smoke"] = True
    return out


def sparse(car):
    p = car.parts
    return {k: round(v, 2) for k, v in p.items() if v >= 0.01}


# ------------------------------------------------------------------ debris on the track
class Debris:
    """Pieces of cars lying on the track: wings, bodywork, carbon shards, rubber. They slide to a stop, get kicked by
    cars that run over them (which may cut a tyre: CUT[kind] at 60 m/s) and are cleared by the marshals: off the
    racing surface CLEAR_OFF s after they stop, on it CLEAR_ON s."""
    MAX = 90
    CLEAR_OFF, CLEAR_ON = 20.0, 50.0
    CUT = {"shard": 0.035, "wing": 0.025, "rear_wing": 0.025, "bodywork": 0.02, "rubber": 0.005, "wheel": 0.02}
    OWN_S = 2.0                     # a car can't run over its own pieces this soon after they came off (they fly clear)
    SIZE = {"shard": 0.25, "wing": 0.6, "rear_wing": 0.55, "bodywork": 0.7, "rubber": 0.3, "wheel": 0.4}
    FRICTION = {"shard": 9.0, "wing": 7.0, "rear_wing": 7.0, "bodywork": 8.0, "rubber": 6.0, "wheel": 2.5}   # a wheel rolls on

    def __init__(self, seed=0):
        self.items = []
        self.seq = 0
        self.rng = random.Random(seed)

    def clear(self):
        self.items = []

    def spawn(self, kind, x, y, vx, vy, car_id=None, part=None, t=0.0, track=None):
        self.seq += 1
        r = self.rng
        d = {"id": self.seq, "kind": kind, "x": x, "y": y, "vx": vx, "vy": vy, "h": r.uniform(-math.pi, math.pi),
             "w": r.uniform(-6.0, 6.0), "r": self.SIZE[kind] * r.uniform(0.8, 1.2), "car": car_id, "part": part,
             "t0": t, "still": None, "s": 0.0, "lat": 0.0, "idx": 0}
        if track is not None:
            d["idx"], d["s"], d["lat"] = track.global_project(x, y)
        self.items.append(d)
        if len(self.items) > self.MAX:
            self.items.pop(0)
        return d

    def drop_from(self, car, t, track):
        """The car's fallen parts and shards -> pieces on the track (moving with the car, scattered)."""
        r = self.rng
        for name in car.fallen:
            kind, (bx, by) = DETACH.get(name) or WHEEL_DROP[name]
            x, y = world_point(car, bx, by)
            s = r.uniform(0.55, 0.85) if kind != "wheel" else r.uniform(0.75, 0.95)   # a wheel keeps rolling
            hx, hy = -math.sin(car.h), math.cos(car.h)
            side = (1 if by > 0 else -1 if by < 0 else r.choice((-1, 1))) * r.uniform(2.0, 7.0)
            self.spawn(kind, x, y, car.vx * s + hx * side, car.vy * s + hy * side, car.id, name, t, track)
        car.fallen = []
        for (x, y, n) in car.shards:
            for _ in range(min(n, 4)):
                s = r.uniform(0.3, 0.9)
                self.spawn("shard", x + r.uniform(-0.5, 0.5), y + r.uniform(-0.5, 0.5),
                           car.vx * s + r.uniform(-8, 8), car.vy * s + r.uniform(-8, 8), car.id, None, t, track)
        car.shards = []

    def step(self, cars, dt, t, track, half_width, wall_at):
        """Move the pieces, let cars run over them, clear the old ones. Returns [(car, text)] events."""
        out = []
        r = self.rng
        keep = []
        for d in self.items:
            v = math.hypot(d["vx"], d["vy"])
            if v > 0.05:
                f = self.FRICTION[d["kind"]] * dt
                k = max(0.0, v - f) / v
                d["vx"] *= k
                d["vy"] *= k
                d["x"] += d["vx"] * dt
                d["y"] += d["vy"] * dt
                d["h"] += d["w"] * dt
                d["w"] *= max(0.0, 1.0 - 1.5 * dt)
                d["idx"], d["s"], d["lat"] = track.project(d["x"], d["y"], d["idx"], 8)
                if abs(d["lat"]) > wall_at - 0.3:                     # against the wall: it stops there
                    i = d["idx"]
                    sign = 1 if d["lat"] > 0 else -1
                    lat = sign * (wall_at - 0.3)
                    px, py = track.pts[i]
                    d["x"], d["y"] = px + track.nx[i] * lat, py + track.ny[i] * lat
                    d["lat"] = lat
                    d["vx"] = d["vy"] = 0.0
                d["still"] = None
            elif d["still"] is None:
                d["vx"] = d["vy"] = 0.0
                d["still"] = t
            if d["still"] is not None and t - d["still"] > (self.CLEAR_OFF if abs(d["lat"]) > half_width + 0.5 else self.CLEAR_ON):
                continue                                              # the marshals took it away
            keep.append(d)
        self.items = keep
        if not self.items:
            return out
        for c in cars:
            if c.status != "track" or c.ghost or c.speed < 8.0:
                continue
            px, py = getattr(c, "_deb_prev", (c.x, c.y))
            c._deb_prev = (c.x, c.y)
            sx, sy = c.x - px, c.y - py
            seg = sx * sx + sy * sy
            for d in self.items:
                if (d["x"] - c.x) ** 2 + (d["y"] - c.y) ** 2 > 400.0:
                    continue
                last = d.get("hit_by")
                if last and last[0] == c.id and t - last[1] < 0.6 or d["car"] == c.id and t - d["t0"] < self.OWN_S:
                    continue
                # nearest point of the car's path this tick to the piece, then where it is under the car
                k = _clamp(((d["x"] - px) * sx + (d["y"] - py) * sy) / seg, 0.0, 1.0) if seg > 1e-6 else 1.0
                qx, qy = px + sx * k, py + sy * k
                ca, sa = math.cos(c.h), math.sin(c.h)
                dx, dy = d["x"] - qx, d["y"] - qy
                bx, by = dx * ca + dy * sa, -dx * sa + dy * ca
                if abs(by) > 1.0 + d["r"] or abs(bx) > 2.8 + d["r"]:
                    continue
                d["hit_by"] = (c.id, t)
                v = c.speed
                # kicked: forward with the car and out to the side it was on
                side = (1 if by >= 0 else -1) * r.uniform(3.0, 10.0) * min(1.0, v / 50.0)
                hx, hy = -sa, ca
                fwd = r.uniform(0.3, 0.75)
                d["vx"], d["vy"] = c.vx * fwd + hx * side, c.vy * fwd + hy * side
                d["w"] = r.uniform(-12.0, 12.0)
                d["still"] = None
                # what it does to the car: the front wing meets it first, then the tyres on that side, or the floor
                speedk = _clamp(v / 60.0, 0.2, 1.3)
                if d["kind"] == "wheel" and v > 15.0:            # a whole wheel: a real hit, wherever it lands
                    hurt(c, 2.4 if bx > 0 else bx, by, 0.07 * speedk, "debris")
                    d["vx"] *= 1.3
                    d["vy"] *= 1.3
                elif d["kind"] != "rubber" and v > 25.0:   # a tap: it can leave the wing hanging, not take it off
                    panel(c, "front_wing_" + ("l" if by >= 0 else "r"), c.drng.uniform(0.0, 0.06) * speedk * d["r"] / 0.5, 0.0)
                if abs(by) >= TYRE_IN - 0.15:
                    for i in ((0, 2) if by >= 0 else (1, 3)):
                        if c.drng.random() < self.CUT[d["kind"]] * speedk:
                            if puncture(c, i, 0.5):
                                out.append((c, "ran over debris"))
                            break
                else:
                    add(c, "floor", 0.02 * speedk * d["r"])
                c.dfx = effects(c)
        return out

    def public(self):
        """For viewers: [id, x, y, heading, kind, car id, part, vx, vy]."""
        return [[d["id"], round(d["x"], 2), round(d["y"], 2), round(d["h"], 2), d["kind"], d["car"], d["part"],
                 round(d["vx"], 1), round(d["vy"], 1)] for d in self.items]

    def for_bots(self):
        """For v4 bots: [s, lateral, size, kind] of every piece (botapi/v4.py picks the ones ahead of each car)."""
        return [[round(d["s"], 1), round(d["lat"], 2), round(d["r"], 2), d["kind"]] for d in self.items]
