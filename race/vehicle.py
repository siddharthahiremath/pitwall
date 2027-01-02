"""The Grand Prix car as a rigid body on four tyres (Sim.vdyn; the older cars keep the point mass in server.Car.step_track).

The old car was a point with a grip number: its heading followed the steering, the tyres were one friction circle and the
power was a flat P / v. This is the same car (same mass, power, downforce, drag: race/aero.py) made of parts that push
on each other:

  body      three degrees of freedom: forward and sideways velocity and the yaw rate. The heading is no longer set by
            the steering: the tyres turn the car, so it can understeer, oversteer, snap and spin.
  loads     the weight on each wheel = static weight + downforce on that axle (race/aero.py: df, dr) + what moves under
            braking and acceleration (CG height / wheelbase) + what moves to the outside in a corner (CG height / track,
            split between the axles by ROLL_F).
  tyres     sideways force from the slip angle of each axle (a magic-formula curve: it rises steeply, peaks at 7
            degrees on the fronts and 5 on the wider rears, and falls to about 80 % when the tyre just slides),
            forward force from the brakes and the engine, both inside each wheel's own friction circle (mu x load).
            mu falls a little on the heavier-loaded wheel (LOAD_SENS), so load transfer costs grip.
  steering  the command is still the path the driver wants (tan(angle) / wheelbase, as the old car turned). A servo
            turns the road wheels to make the car follow it: it adds the slip the tyres need and winds on opposite
            lock when the tail steps out. An API v4 bot can switch it off and hold the road wheels itself.
  aids      ABS, traction control and stability control are on unless an API v4 bot turns them off: with them a
            pedal is a share of what the tyres can take, and a car that starts to spin has its outside front wheel
            braked. Without them the brake pedal is hydraulic pressure and the throttle is engine torque: more than
            a wheel can hold locks it (a flat spot grows, the wheel stops steering) or spins it up.
  engine    a torque curve and eight gears (flat torque to 10,500 rpm, flat power to 12,000), engine braking on a
            closed throttle, an automatic or a commanded shift. The viewer's engine sound reads the same gears.
  fuel      burned with the power the engine actually makes (100 kg/h flat out), carried as mass: a full car is slower
            everywhere and gets faster as it burns off. Planned stops refuel only in the endurance special.
  tyres 2   each tyre has a surface temperature (flashes up in a slide, cools on the straight) and a core temperature
            (slow). Sliding a cold tyre grains it, cooking the core blisters it, a locked wheel flat-spots it.

A healthy car with the aids on brakes and corners within a few per cent of the old car (MU_CAL, ABS_LIMIT:
tests/sim/test_vehicle.py), so a bot that drove the old car drives this one. Two things are honestly different at the
limit: the power goes through the rear tyres only, so a car that is cornering hard cannot also accelerate hard, and the
grip is four tyres' rather than one number, so one cooked or worn tyre unbalances the car. Units are SI; forces in newtons.
"""
import math

from race import aero as AERO
from race import dynamics as DYN
from race import weather as WX

G = 9.81
WHEELBASE = 3.6
WF = AERO.WF                       # static front weight share (0.46)
A_F = WHEELBASE * (1.0 - WF)       # CG to the front axle, m
B_R = WHEELBASE * WF               # CG to the rear axle, m
TRACK_W = 1.6                      # between the wheel centres of an axle, m
HALF_T = TRACK_W / 2
WHEEL_X, WHEEL_Y = 1.8, 0.8        # wheel centres for the surface under each wheel (server.TL_WHEEL_X / _Y)
H_CG = 0.28                        # centre of gravity above the road, m
IZ = 1250.0                        # yaw inertia, kg m^2
ROLL_F = 0.55                      # front share of the lateral load transfer (more = more understeer)
LOAD_SENS = 0.08                   # mu lost per 100 % of extra load on a wheel (relative to the four-wheel mean)
MU_F, MU_R = 1.0, 1.0              # axle grip trims. Equal: the car already understeers at the limit (drive thrust and
                                   # ROLL_F load the rear), so the front gives up first and it stays stable
DIFF_BIAS = 2.0                    # the differential sends the gripping rear wheel at most this x the other's drive
MU_CAL = 1.10                      # one trim so the cornering limit matches Car.grip(), which assumed four tyres all at
                                   # their peak at once (tests/sim/test_vehicle.py pins it)
PAC_BF, PAC_BR, PAC_C = 17.0, 23.0, 1.4   # magic formula, front / rear: the peak at 7.0 / 5.2 degrees of slip, 81 % of it when
                                   # sliding. The rears are the wider, stiffer tyres: the car understeers at any speed
PEAK_F = math.tan(math.pi / (2 * PAC_C)) / PAC_BF
PEAK_R = math.tan(math.pi / (2 * PAC_C)) / PAC_BR
KINETIC = 0.80                     # a locked or spinning wheel keeps this share of its grip
SPIN_LAT = 0.35                    # ...and a spinning one this share of its cornering force
STEER_RATE = 3.0                   # rad/s at the road wheels (lock to lock in about 0.2 s)
ABS_LIMIT, TC_LIMIT = 0.85, 0.97   # the aids use this share of a wheel's grip (0.85 x MU_CAL = the old car's braking)
BRAKE_MAX_A = 55.0                 # m/s^2 x the base mass: the brake system flat out (server.P max_brake_accel)
BASE_MASS = 800.0
LOCK_RELEASE = 0.75                # a locked wheel turns again once the brake asks for less than this share of its grip
SPIN_RELEASE = 0.80
V_EPS = 0.5
CAP_K = 0.7                        # low speed: an axle never pushes harder than what stops its sideways slip in ~1.4 steps
SLIP_ON, SLIP_OFF = 0.15, 0.10     # rad of rear (or 1.3x front) slip that counts as sliding, with hysteresis
ESC_ON, ESC_RATIO, ESC_GAIN = 0.06, 1.05, 25.0   # stability control: rear slip (rad) where it starts, and more than
                                   # this x the front's; share of the outside front's grip braked per rad beyond
ESC_DEAD, ESC_YAW = 0.05, 12.0     # ...and yaw rate (rad/s) beyond what the steering asks before it acts; 1/s it takes it out at
STEER_OVER = 1.03                  # the steering servo asks at most this x what an axle can hold
SERVO_KP = 2.0                     # ...and adds this x the missing yaw rate (as the wheel angle that would make it)
FRONT_TYRE = 0.88                  # the fronts are the smaller tyres: this x the rears' heat capacity and cooling
KAPPA_PEAK = 0.03                  # slip ratio at a wheel's longitudinal limit (heat only: wheel spin is not a state)

# ---- engine and gearbox
GEAR_TOP = (36.0, 46.0, 55.5, 65.0, 73.6, 82.0, 90.5, 101.0)   # m/s at 12,000 rpm in gears 1..8
RPM_REF, RPM_FLAT, RPM_IDLE, RPM_LAUNCH = 12000.0, 10500.0, 4500.0, 6500.0
RPM_UP, RPM_DOWN, RPM_LIMIT = 11800.0, 10300.0, 12600.0
SHIFT_UP_S, SHIFT_DOWN_S = 0.02, 0.05      # torque cut per shift (a seamless-shift box)
ENGINE_BRAKE = 0.06                # closed-throttle drag: this share of the flat torque at 12,000 rpm, less at lower revs
ERS_V_FLOOR = 12.0                 # the motor's torque limit: below this speed its force stops rising

# ---- fuel
FUEL_FLOW = 100.0 / 3600.0         # kg/s flat out (the F1 fuel-flow limit)
FUEL_IDLE = 0.06                   # share of that burned on a closed throttle
FUEL_TANK = 110.0                  # kg
FUEL_PER_M = 0.00028               # kg per metre of lap for a car pushing hard: the crew's estimate before it has run
FUEL_MARGIN = 1.03                 # the crew's automatic race load: the estimate x this, plus FUEL_RESERVE
FUEL_RESERVE = 1.0                 # kg
FUEL_MIN = 2.0
FUEL_CALL = 0.12                   # where a stop refuels, the crew calls a car in with less than a lap and this share of one left at the pit entry
QUALI_LAPS, PRACTICE_LAPS = 6.0, 12.0   # laps of fuel the crew puts in outside a race
MODES = ("lean", "normal", "push")
MODE_POWER = (0.965, 1.0, 1.02)
OLD_API_POWER = 0.82              # bots of an API before v4 race with an older engine: 1.5-2 s a lap slower, no less grip
MODE_BURN = (0.86, 1.0, 1.10)
MODE_HEAT = (0.94, 1.0, 1.10)      # engine temperature rise (race/damage.py tick reads car.eheat)

# ---- tyre temperatures (two layers per tyre), flat spots, graining, blisters
C_SURF, C_CORE = 2600.0, 15000.0   # J/K
K_FRIC = 0.35                      # share of the sliding power that heats the tread (the rest goes into the road)
G_SC = 260.0                       # W/K tread <-> core
H_AIR0, H_AIR1 = 4.0, 0.80         # W/K tread -> air: H_AIR0 + H_AIR1 v
H_ROAD0, H_ROAD1 = 7.0, 0.22       # W/K tread -> road: H_ROAD0 + H_ROAD1 v (x more on a wet road)
H_RIM0, H_RIM1 = 5.5, 0.17         # W/K core -> rim and air
K_HYST = 0.0100                    # carcass flexing: this x load x speed heats the core (W)
WET_COOL = 5.0                     # a soaked road cools the tread this many times harder
T_BLANKET = 72.0
T_MAX = 190.0
BLEND_SURF = 0.3                   # the temperature that sets grip = this x surface + the rest x core
FLAT_REF = 220.0                   # m of locked sliding at 3 kN for a full flat spot
FLAT_GRIP, GRAIN_GRIP, BLISTER_GRIP = 0.15, 0.08, 0.10    # grip lost at 1.0
GRAIN_COLD, GRAIN_RANGE = 8.0, 20.0     # the core this far under its optimum starts graining when the tyre slides
GRAIN_RATE = 1.6e-6                # per joule of sliding on a fully cold tyre
GRAIN_HEAL = 1.0 / 9000.0          # per metre run on a tyre in its window
BLISTER_OVER = 28.0                # core degrees over the optimum where blisters start
BLISTER_RATE = 0.0016              # per second per degree beyond that

# ---- standing water
AQUA_GRIP = 0.80                   # grip lost by a fully aquaplaning tyre
AQUA_REAR = 0.6                    # the rears run in the track the fronts cleared
AQUA_DRAG = 0.05                   # m/s^2 per mm of water at 50 m/s

# ---- off the road: grass and gravel hold a car back (server.P["grass_drag"])
CRAWL_V = 9.0                      # m/s: below this the wheels start to climb over the stones instead of ploughing through
CRAWL_DRAG = 0.2                   # what is left of the drag at walking pace: a car that has stopped there can drive out

MEFF_F = lambda m: 1.0 / (1.0 / m + A_F * A_F / IZ)
MEFF_R = lambda m: 1.0 / (1.0 / m + B_R * B_R / IZ)


def reset_driver_controls(car):
    """Default driver choices, without changing the physical car or the fuel already on board."""
    car.abs_on = car.tc_on = car.esc_on = car.sas_on = True
    car.gear_cmd = None
    car.emode, car.emode_auto = 1, True
    car.fuel_plan = None        # kg a v4 bot asked for (None = the crew decides)


def reset(car):
    """Body, gearbox and aid state of a car that has just been put somewhere (the grid, the pit box, a new session)."""
    car.delta = car.dcmd = 0.0      # road-wheel angle now, and the driver's (path) angle it is built on, rad
    car.mzx_f = 0.0                 # filtered yaw moment of the brake and drive forces, N m
    car.fx_f = car.ay_f = 0.0       # filtered tyre drive / brake force (N) and lateral acceleration: the load transfer follows these
    car.gear = 1
    car.gear_cmd = None             # None = automatic
    car.shift_t = 0.0               # s of torque cut left in the current shift
    car.rpm = RPM_IDLE
    car.lockm = car.spinm = 0       # wheels locked / spinning right now (bit i = FL FR RL RR)
    car.slip_f = car.slip_r = 0.0   # axle slip angles, rad
    car.fz = [0.25 * getattr(car, "mass", BASE_MASS) * G] * 4
    car.qheat = [0.0, 0.0, 0.0, 0.0]    # J of sliding per tyre since the last 20 Hz tick
    car.aqua = car.depth = 0.0      # aquaplaning 0..1, mm of water under the car
    car.wet_c = 1.0                 # the compound's grip on this much water / its dry grip (20 Hz)
    car.p_ice = 0.0                 # W the engine is delivering
    car.esc_act = 0.0               # stability control working right now (0..1 of the outside front's grip)
    car.lock_show = car.spin_show = 0   # the last wheels that locked / spun, and until when the viewer shows them
    car.lock_t = car.spin_t = 0.0
    if not hasattr(car, "abs_on"):
        reset_driver_controls(car)
        car.eheat = 1.0
        car.fuel = car.fuel0 = 0.0
        car.fuel_lap = None         # kg burned over the last full lap
        car.fuel_mark = None        # (laps, fuel) at the last line crossing
        car.dry = False             # ran out of fuel
        car.dry_said = False        # ...and the event feed has said so


def reset_tyres(car, wheels=(0, 1, 2, 3)):
    """New tyres out of the blankets on these wheels."""
    if not hasattr(car, "tsurf"):
        car.tsurf = [T_BLANKET] * 4
        car.tcore = [T_BLANKET] * 4
        car.flat = [0.0] * 4
        car.grain = [0.0] * 4
        car.blister = [0.0] * 4
    for i in wheels:
        car.tsurf[i] = car.tcore[i] = T_BLANKET
        car.flat[i] = car.grain[i] = car.blister[i] = 0.0


# ------------------------------------------------------------------ fuel
def lap_fuel(length):
    """The crew's estimate of a hard lap's fuel on a track this long, kg."""
    return FUEL_PER_M * length


def session_fuel(phase, length, laps_total=None, plan=None):
    """kg the crew puts in for this session. `plan` (a v4 bot's fuel_load) wins, inside the tank."""
    if plan is not None:
        return max(FUEL_MIN, min(FUEL_TANK, plan))
    per = lap_fuel(length)
    if phase in ("race", "grid"):
        laps = laps_total if laps_total else PRACTICE_LAPS
        return min(FUEL_TANK, per * laps * FUEL_MARGIN + FUEL_RESERVE)
    return min(FUEL_TANK, per * (QUALI_LAPS if phase == "quali" else PRACTICE_LAPS) + FUEL_RESERVE)


def fill(car, kg):
    car.fuel = car.fuel0 = max(0.0, min(FUEL_TANK, kg))
    car.dry = car.dry_said = False
    car.fuel_mark = None
    car.mass = car.mass_dry + car.fuel


def laps_left(car, length):
    """Laps the fuel on board lasts at the rate of the last full lap (the crew's estimate before there is one)."""
    per = car.fuel_lap if car.fuel_lap and car.fuel_lap > 0.2 * lap_fuel(length) else lap_fuel(length)
    return car.fuel / per if per > 0 else None


def call_in(car, to_entry, length):
    """Where a stop refuels: must the crew call this car in, because the tank does not hold the way to the pit entry (to_entry m) and a lap
    after it? By a hard lap's fuel: the car's own last one, or the crew's estimate if that is more (the last one may have been a slow one).
    Never on the lap out of the pits: a small fuel_load is a v4 bot's own choice, and one flying lap is what it is for."""
    per = max(car.fuel_lap or 0.0, lap_fuel(length))
    return car.fuel0 - car.fuel > per and car.fuel < per * (to_entry / length + 1.0 + FUEL_CALL)


def fuel_numbers(car, length):
    """What a v4 bot and the viewer read."""
    return {"kg": round(car.fuel, 2), "start_kg": round(car.fuel0, 2), "tank_kg": FUEL_TANK,
            "per_lap_kg": round(car.fuel_lap, 3) if car.fuel_lap else None,
            "estimate_per_lap_kg": round(lap_fuel(length), 3),
            "laps_left": round(laps_left(car, length), 2), "mode": MODES[car.emode], "auto_mode": car.emode_auto,
            "flow_kg_h": round(FUEL_FLOW * 3600.0 * MODE_BURN[car.emode] * (FUEL_IDLE + (1.0 - FUEL_IDLE) * car.p_ice / (760e3 * MODE_POWER[car.emode])), 1)
            if car.status == "track" and not car.grid_hold and not car.dry else 0.0,
            "empty": car.dry}


# ------------------------------------------------------------------ engine
def power_shape(rpm):
    """Share of full power at this engine speed: flat torque up to RPM_FLAT, flat power to RPM_REF, the limiter after."""
    if rpm < RPM_FLAT:
        return rpm / RPM_FLAT
    if rpm <= RPM_REF:
        return 1.0
    if rpm >= RPM_LIMIT:
        return 0.0
    return 1.0 - (rpm - RPM_REF) / (RPM_LIMIT - RPM_REF)


def gear_for(v, held=1):
    """The automatic box: the gear for speed v given the gear held (up at RPM_UP, down when the gear below would be
    under RPM_DOWN, so it never hunts)."""
    g = held if 1 <= held <= 8 else 1
    while g < 8 and RPM_REF * v / GEAR_TOP[g - 1] > RPM_UP:
        g += 1
    while g > 1 and RPM_REF * v / GEAR_TOP[g - 2] < RPM_DOWN:
        g -= 1
    return g


def roll(car):
    """The powertrain of a car that is not driving on its tyres (pit lane, box, garage), per control tick: the gear and the revs its
    speed asks for, no power, no downforce."""
    v = car.speed
    g = car.gear_cmd or gear_for(v, car.gear)
    while g < 8 and RPM_REF * v / GEAR_TOP[g - 1] > RPM_LIMIT:
        g += 1
    car.gear, car.shift_t = g, 0.0
    car.rpm = max(RPM_IDLE, RPM_REF * v / GEAR_TOP[g - 1])
    car.p_ice = car.esc_act = car.slip_f = car.slip_r = 0.0
    car.aero, car.al = None, 0.0


def shown_gear(car):
    """1..8, or -1 while reversing."""
    return -1 if car.throttle < 0 and car.vx * math.cos(car.h) + car.vy * math.sin(car.h) < -0.3 else car.gear


def numbers(car):
    """Powertrain + aid numbers for v4 bots."""
    return {"gear": shown_gear(car), "rpm": round(car.rpm), "auto": car.gear_cmd is None,
            "shifting": car.shift_t > 0.0, "abs": car.abs_on, "tc": car.tc_on, "esc": car.esc_on,
            "steer_assist": car.sas_on, "esc_active": car.esc_act > 0.0,
            "power_kw": round(car.p_ice / 1e3, 1), "steer_angle": round(car.delta, 4),
            "slip_front": round(car.slip_f, 4), "slip_rear": round(car.slip_r, 4)}


def wheel_numbers(car):
    out = {}
    for i, w in enumerate(DYN.WHEELS):
        out[w] = {"surface_temp": round(car.tsurf[i], 1), "core_temp": round(car.tcore[i], 1),
                  "flat_spot": round(car.flat[i], 3), "graining": round(car.grain[i], 3), "blister": round(car.blister[i], 3),
                  "load_n": round(car.fz[i]), "locked": bool(car.lockm >> i & 1), "spinning": bool(car.spinm >> i & 1)}
    return out


RULES = {"gear_top_ms": list(GEAR_TOP), "rpm_ref": RPM_REF, "rpm_upshift": RPM_UP, "rpm_downshift": RPM_DOWN,
         "rpm_limit": RPM_LIMIT, "rpm_flat_torque_to": RPM_FLAT, "fuel_flow_kg_h": 100.0, "fuel_tank_kg": FUEL_TANK,
         "engine_modes": {m: {"power": MODE_POWER[i], "burn": MODE_BURN[i]} for i, m in enumerate(MODES)},
         "abs_limit": ABS_LIMIT, "tc_limit": TC_LIMIT, "brake_max_n": BRAKE_MAX_A * BASE_MASS,
         "wheelbase": WHEELBASE, "cg_to_front": A_F, "track_width": TRACK_W, "cg_height": H_CG, "yaw_inertia": IZ,
         "peak_slip_front_rad": round(math.tan(math.pi / (2 * PAC_C)) / PAC_BF, 4),
         "peak_slip_rear_rad": round(math.tan(math.pi / (2 * PAC_C)) / PAC_BR, 4), "sliding_grip": KINETIC,
         "flat_spot_grip": FLAT_GRIP, "graining_grip": GRAIN_GRIP, "blister_grip": BLISTER_GRIP,
         "steer_rate": STEER_RATE, "steer_servo_gain": SERVO_KP, "steer_over": STEER_OVER, "diff_bias": DIFF_BIAS}


# ------------------------------------------------------------------ the physics step (PHYS_HZ)
def step(car, dt, P, V2, sim, hd, half_w, kerb_w, wear_rate):
    """One physics step of a car on track. P / V2 = server.P / server.V2, hd = the track heading under the car, half_w / kerb_w = where the asphalt and
    the kerb end (m from the centreline), wear_rate = wear per metre at moderate load for its tyres and setup."""
    sin, cos, atan, atan2, sqrt = math.sin, math.cos, math.atan, math.atan2, math.sqrt
    h = car.h
    ch, sh = cos(h), sin(h)
    vx, vy = car.vx, car.vy
    vl = vx * ch + vy * sh
    vt = -vx * sh + vy * ch
    om = car.omega
    if car.omega_ext:                    # a hit: the yaw kick goes straight into the body
        om += car.omega_ext
        car.omega_ext = 0.0
    dfx = car.dfx
    m, md = car.mass, car.mass_dry
    avl = abs(vl)

    # DRS flap moves at most 250 %/s (a broken rear wing has no working flap)
    d = (car.drs_cmd if dfx["drs_ok"] else 0.0) - car.drs
    lim = 2.5 * dt
    car.drs += lim if d > lim else -lim if d < -lim else d

    AERO.update(car, vl, vt, P["k_down"] * car.k_down_m, P["k_drag"] * car.k_drag_m)
    if sim.hilly:
        car.on_hill(vl)                  # gravity along and across the car, and the load over crests and in dips
    kq = P["k_down"] * car.k_down_m * car.rho_rel * car.q * md
    fz_af, fz_ar = kq * car.df, kq * car.dr

    # ---- steering: the command is the angle of the path the driver wants (what it always was: the old car turned
    # along tan(angle) / wheelbase), moving at a finite rate. The road wheels get that plus the slip the tyres need
    # to make the turn (below, once the loads are known).
    st = car.steer
    dz = dfx["steer_dz"]
    if dz:                               # a hurt steering: slack in the middle, less lock
        st = 0.0 if -dz < st < dz else (st - math.copysign(dz, st)) / (1 - dz)
    d = st * P["max_steer"] * dfx["steer_range"] + dfx["pull"] - car.dcmd
    lim = STEER_RATE * dt
    dk = car.dcmd = car.dcmd + (lim if d > lim else -lim if d < -lim else d)

    # ---- wheel loads
    kf = dt / 0.05
    if kf > 1.0:
        kf = 1.0
    ay_f = car.ay_f = car.ay_f + (car.a_lat - car.ay_f) * kf
    w = m * car.g_load
    dl = car.fx_f * H_CG / WHEELBASE     # only what the tyres push with pitches the car (drag acts near the CG height)
    f_f = w * WF + fz_af - dl
    f_r = w * (1.0 - WF) + fz_ar + dl
    if f_f < 0.0:
        f_r += f_f
        f_f = 0.0
    elif f_r < 0.0:
        f_f += f_r
        f_r = 0.0
    dlat = m * ay_f * H_CG / TRACK_W
    half = 0.5 * f_f
    d = ROLL_F * dlat
    d = half if d > half else -half if d < -half else d
    z0, z1 = half - d, half + d
    half = 0.5 * f_r
    d = (1.0 - ROLL_F) * dlat
    d = half if d > half else -half if d < -half else d
    z2, z3 = half - d, half + d
    fz = car.fz
    fz[0], fz[1], fz[2], fz[3] = z0, z1, z2, z3
    ztot = z0 + z1 + z2 + z3
    zm = 0.25 * ztot

    # ---- grip of each wheel: compound x wear x temperature (car.wheel_grip, 20 Hz), the road, water, what it stands on
    wg = car.wheel_grip
    wet = car.local_wet
    base = P["mu"] * MU_CAL * car.road_grip * car.wet_c
    bf = base * MU_F * dfx["mech_f"] * (1.0 - AQUA_GRIP * car.aqua)
    br = base * MU_R * dfx["mech_r"] * (1.0 - AQUA_GRIP * AQUA_REAR * car.aqua)
    lat = car.lat
    grass = 0
    if abs(lat) + 2.3 < half_w:          # all four on the asphalt (nearly always)
        s0 = s1 = s2 = s3 = 1.0
    else:
        dh = h - hd
        sd, cd = sin(dh), cos(dh)
        a1, a2, yc = lat + WHEEL_X * sd, lat - WHEEL_X * sd, WHEEL_Y * cd
        kerb_end = half_w + kerb_w
        surf = []
        for wl in (a1 + yc, a1 - yc, a2 + yc, a2 - yc):
            wl = abs(wl)
            if wl <= half_w:
                surf.append(1.0)
            elif wl <= kerb_end:
                surf.append(0.92 - 0.12 * wet)
            else:
                surf.append(0.50 - 0.15 * wet)
                grass += 1
        s0, s1, s2, s3 = surf
    if zm > 1.0:
        k = LOAD_SENS / zm
        c0 = bf * wg[0] * s0 * (1.0 + LOAD_SENS - k * z0) * z0
        c1 = bf * wg[1] * s1 * (1.0 + LOAD_SENS - k * z1) * z1
        c2 = br * wg[2] * s2 * (1.0 + LOAD_SENS - k * z2) * z2
        c3 = br * wg[3] * s3 * (1.0 + LOAD_SENS - k * z3) * z3
    else:
        c0 = c1 = c2 = c3 = 0.0
    # c_i = mu_i x load_i: the most force wheel i can make (N)

    # ---- the road-wheel angle. The command is a path, and a path at speed needs sideways force from both axles; a
    # tyre only pushes sideways when it slips, the fronts by more than the rears. The steering servo (on unless an
    # API v4 bot turns it off) works the road wheels like a driver's hands: the path angle, plus the slip the tyres
    # need for it, plus whatever closes the gap between the yaw rate asked for and the one the car has. It never
    # asks for more than the tyres can hold and never turns the fronts past their peak slip, so it winds on opposite
    # lock by itself when the tail steps out. Below the limit the car goes where the command points at any speed,
    # load and tyre state: a bot written for the old car steers this one.
    delta = dk
    t = math.tan(dk)
    wref = vl * t / WHEELBASE
    if car.sas_on and vl > 3.0 and c0 + c1 > 1.0 and c2 + c3 > 1.0:
        k = m * vl * vl * t / WHEELBASE              # N of cornering force the command asks for
        mzx = car.mzx_f / WHEELBASE                  # the brakes and the drive turn the car too (outside wheels
        uf = (k * WF - mzx) / (c0 + c1)              # brake harder: the nose has to work more, the tail less)
        ur = (k * (1.0 - WF) + mzx) / (c2 + c3)
        a_f, a_r = abs(uf), abs(ur)
        top = a_f if a_f > a_r else a_r
        if top > STEER_OVER:
            k = STEER_OVER / top
            t *= k
            a_f *= k
            a_r *= k
            delta = atan(t)
            wref = vl * t / WHEELBASE
        a_f = math.tan(math.asin(a_f if a_f < 1.0 else 1.0) / PAC_C) / PAC_BF if uf * t > 0.0 else 0.0
        a_r = math.tan(math.asin(a_r if a_r < 1.0 else 1.0) / PAC_C) / PAC_BR if ur * t > 0.0 else 0.0
        if a_f > a_r:
            delta += a_f - a_r if t > 0 else a_r - a_f
        k = (vl - 3.0) / 7.0
        delta += (k if k < 1.0 else 1.0) * SERVO_KP * (wref - om) * WHEELBASE / vl
        k = (vt + A_F * om) / vl                     # where the front axle is heading, rad from the car's nose
        if delta > k + PEAK_F:
            delta = k + PEAK_F
        elif delta < k - PEAK_F:
            delta = k - PEAK_F
        k = P["max_steer"] * 1.25
        if delta > k:
            delta = k
        elif delta < -k:
            delta = -k
    car.delta = delta
    cdl, sdl = cos(delta), sin(delta)

    # ---- slip angles (per axle), sideways force each wheel would make with no brake or drive on it
    vyf = vt + A_F * om
    vpar_f = vl * cdl + vyf * sdl
    vperp_f = -vl * sdl + vyf * cdl
    vperp_r = vt - B_R * om
    apar_f = abs(vpar_f)
    al_f = atan2(vperp_f, apar_f if apar_f > V_EPS else V_EPS)
    al_r = atan2(vperp_r, avl if avl > V_EPS else V_EPS)
    car.slip_f, car.slip_r = al_f, al_r
    sf = -sin(PAC_C * atan(PAC_BF * al_f))
    sr = -sin(PAC_C * atan(PAC_BR * al_r))
    y0, y1, y2, y3 = sf * c0, sf * c1, sr * c2, sr * c3

    # ---- engine, gearbox, fuel
    thr = car.throttle
    if car.dry or (thr > 0 and sim.t < car.cut_until):     # an empty tank, a damaged engine misfiring
        thr = 0.0
    g = car.gear
    if car.shift_t > 0.0:
        car.shift_t -= dt
    else:
        want = car.gear_cmd
        if want is None:
            if g < 8 and RPM_REF * avl / GEAR_TOP[g - 1] > RPM_UP:
                want = g + 1
            elif g > 1 and RPM_REF * avl / GEAR_TOP[g - 2] < RPM_DOWN:
                want = g - 1
            else:
                want = g
        if want > g:
            g = car.gear = g + 1
            car.shift_t = SHIFT_UP_S
        elif want < g and RPM_REF * avl / GEAR_TOP[g - 2] < RPM_LIMIT:    # no downshift into the limiter
            g = car.gear = g - 1
            car.shift_t = SHIFT_DOWN_S
    gtop = GEAR_TOP[g - 1]
    rpm = RPM_REF * avl / gtop
    f_flat = P["power"] * RPM_REF / (RPM_FLAT * gtop)        # N at the wheels on the flat part of the torque curve
    pw = (1 - 0.25 * car._dmg) * dfx["power"] * MODE_POWER[car.emode] * (1.0 if car.api >= 4 else OLD_API_POWER)
    f_drive = 0.0          # N at the rear axle, + = forward
    p_ice = 0.0
    p_dep = 0.0
    if thr > 0.0:
        if vl < -0.5:      # throttle while rolling backwards acts as a brake
            f_drive = thr * P["max_drive_accel"] * md
        elif car.shift_t <= 0.0 and vl <= dfx["vmax"]:       # a hurt gearbox has lost its top gears
            rp = rpm if rpm > RPM_LAUNCH else RPM_LAUNCH     # the clutch slips below this
            f_drive = thr * f_flat * pw * (power_shape(rp) * RPM_FLAT / rp)
            p_ice = f_drive * avl
            if car.ers_cap > 0.0 and car.ers_cmd > 0.0 and not sim.sc_on:      # ERS deploy
                want_j = V2["ers_deploy_kw"] * 1e3 * car.ers_cmd * thr * dt * car.ers_limit * dfx["ers"]
                used = min(want_j, car.soc, V2["ers_deploy_per_lap_mj"] * 1e6 - car.deploy_lap)
                if used > 0.0:
                    p_dep = used / dt
                    car.soc -= used
                    car.deploy_lap += used
                    f_drive += p_dep / (avl if avl > ERS_V_FLOOR else ERS_V_FLOOR)
    elif thr < 0.0:        # reverse
        if vl > -P["reverse_speed"]:
            f_drive = thr * 6.0 * md
    if thr < 1.0 and vl > 1.0 and car.shift_t <= 0.0:        # engine braking through the rear wheels
        f_drive -= (1.0 - (thr if thr > 0 else 0.0)) * ENGINE_BRAKE * (rpm / RPM_REF) * f_flat
    car.ers_now = p_dep
    brake = car.brake
    if car.ers_cap > 0.0 and car.ers_cmd < 0.0 and car.soc < car.ers_cap and avl > 1.0:   # ERS harvest
        p_h = V2["ers_harvest_kw"] * 1e3 * -car.ers_cmd * car.ers_limit * dfx["ers"]
        p_h = min(p_h, (car.ers_cap - car.soc) / (V2["ers_efficiency"] * dt))      # no more than the battery has room for
        if brake > 0:      # recovered from braking you were doing anyway: no handling change
            p_h = min(p_h, brake * 0.5 * (c2 + c3) * avl) if vl > 0 else 0.0
        else:              # off the brakes the motor-generator drags the rear axle
            f = p_h / (avl if avl > 5.0 else 5.0)
            k = 2.0 * min(c2, c3) + (f_drive if vl > 0 else -f_drive)      # what the rear tyres can still hold
            if f > k:
                f = k if k > 0.0 else 0.0
            f_drive -= math.copysign(f, vl)
            k = avl - 0.5 * f / m * dt                   # the car's mean speed over the step: exactly the energy it gives up
            p_h = min(p_h, f * k) if k > 0.0 else 0.0
        car.soc = min(car.ers_cap, car.soc + V2["ers_efficiency"] * p_h * dt)
        car.ers_now = -p_h

    # ---- longitudinal force each wheel is asked for
    lockm, spinm = car.lockm, car.spinm
    dir_f = 1.0 if vpar_f >= 0 else -1.0
    dir_r = 1.0 if vl >= 0 else -1.0
    moving = avl > 0.05 or abs(vt) > 0.05
    b0 = b1 = b2 = b3 = 0.0
    if brake > 0.0 and moving:
        if car.abs_on:                   # a share of what each wheel can take: ideal distribution, never locks
            k = brake * ABS_LIMIT
            b0, b1, b2, b3 = k * c0, k * c1, k * c2, k * c3
            # the rear brakes never take what the rear tyres need sideways (the fronts do: too much brake in a corner
            # pushes the nose wide, it doesn't swap ends)
            lim = ABS_LIMIT * c2
            lim = lim * lim - y2 * y2
            lim = sqrt(lim) if lim > 0.0 else 0.0
            if b2 > lim:
                b2 = lim
            lim = ABS_LIMIT * c3
            lim = lim * lim - y3 * y3
            lim = sqrt(lim) if lim > 0.0 else 0.0
            if b3 > lim:
                b3 = lim
            lim = k * (c2 + c3) - b2 - b3            # ...and what the rears gave up goes to the fronts, up to their limit
            if lim > 0.0 and k < ABS_LIMIT:
                e = 1.0 + lim / (k * (c0 + c1))
                if e * k > ABS_LIMIT:
                    e = ABS_LIMIT / k
                b0 *= e
                b1 *= e
            tot = b0 + b1 + b2 + b3
            cap = brake * BRAKE_MAX_A * BASE_MASS * dfx["brake"]
            if tot > cap:
                k = cap / tot
                b0 *= k
                b1 *= k
                b2 *= k
                b3 *= k
            lockm = 0
        else:                            # hydraulic pressure split by the brake bias: a wheel asked for too much locks
            tot = brake * BRAKE_MAX_A * BASE_MASS * dfx["brake"]
            b0 = b1 = 0.5 * tot * car.brake_bias
            b2 = b3 = 0.5 * tot * (1.0 - car.brake_bias)
            fast = avl > 2.0
            nl = 0
            for i, (b, c) in enumerate(((b0, c0), (b1, c1), (b2, c2), (b3, c3))):
                if fast and (b > c or (lockm >> i & 1 and b > LOCK_RELEASE * c)):
                    nl |= 1 << i
            lockm = nl
    else:
        lockm = 0
    esc = esc_m = 0.0
    if car.esc_on and avl > 8.0:
        # Stability control. The yaw rate the steering asks for (never more than the tyres could turn the car) against
        # the yaw rate it has: turning more than asked, or the rear sliding more than the front, brakes the outside
        # front wheel (that turns the car back and takes cornering force off the nose) and eases the throttle.
        wmax = (c0 + c1 + c2 + c3) / (m * avl)
        if wref > wmax:
            wref = wmax
        elif wref < -wmax:
            wref = -wmax
        err = om - wref
        k = 0.0
        if err * om > 0.0:
            e = abs(err) - ESC_DEAD - 0.5 * abs(wref)
            if e > 0.0:
                k = ESC_YAW * e * IZ / HALF_T
        over = abs(al_r) - ESC_ON
        if over > 0.0 and abs(al_r) > abs(al_f) * ESC_RATIO and al_r * vl * om < 0.0:
            e = ESC_GAIN * over * (c1 if om > 0.0 else c0)
            if e > k:
                k = e
        if k > 0.0:
            if om > 0.0:                 # turning left: the right front is the outside wheel
                if k > c1:
                    k = c1
                if b1 < k:
                    esc_m = -HALF_T * (k - b1) * dir_f
                    b1 = k
                esc = k / c1 if c1 > 1.0 else 1.0
            else:
                if k > c0:
                    k = c0
                if b0 < k:
                    esc_m = HALF_T * (k - b0) * dir_f
                    b0 = k
                esc = k / c0 if c0 > 1.0 else 1.0
            if f_drive > 0.0:
                f_drive *= 1.0 - (esc if esc < 1.0 else 1.0)
                p_ice *= 1.0 - (esc if esc < 1.0 else 1.0)
    car.esc_act = esc
    d2 = d3 = 0.5 * f_drive              # the differential: the same torque to both rear wheels...
    if f_drive > 0.0:
        if car.tc_on:                    # keeps what the rear tyres need sideways, then at most 97 % of the rest
            k = TC_LIMIT * c2
            k = k * k - y2 * y2
            l2 = sqrt(k) if k > 0.0 else 0.0
            k = TC_LIMIT * c3
            k = k * k - y3 * y3
            l3 = sqrt(k) if k > 0.0 else 0.0
            if l2 > DIFF_BIAS * l3:      # ...and the loaded wheel takes at most DIFF_BIAS x what the light one holds
                l2 = DIFF_BIAS * l3
            elif l3 > DIFF_BIAS * l2:
                l3 = DIFF_BIAS * l2
            if d2 > l2:
                d2 = l2
            if d3 > l3:
                d3 = l3
            spinm = 0
        else:
            ns = 0
            if d2 > c2 or (spinm & 4 and d2 > SPIN_RELEASE * c2):
                ns |= 4
            if d3 > c3 or (spinm & 8 and d3 > SPIN_RELEASE * c3):
                ns |= 8
            spinm = ns
        if d2 + d3 < f_drive and p_ice > 0.0:                # traction-limited: the engine makes less, burns less
            p_ice *= (d2 + d3) / f_drive
    else:
        spinm = 0
    car.lockm, car.spinm = lockm, spinm
    if lockm:
        car.lock_show, car.lock_t = lockm, sim.t + 0.6
    if spinm:
        car.spin_show, car.spin_t = spinm, sim.t + 0.6
    car.p_ice = p_ice
    x0, x1 = -dir_f * b0, -dir_f * b1
    x2, x3 = d2 - dir_r * b2, d3 - dir_r * b3

    # ---- each wheel inside its friction circle: the longitudinal force first, sideways what is left
    q = car.qheat
    aperp_f, aperp_r = abs(vperp_f), abs(vperp_r)
    vwf = sqrt(vpar_f * vpar_f + vperp_f * vperp_f)
    vwr = sqrt(vl * vl + vperp_r * vperp_r)
    out = []
    for i, x, y, c, vpar, vperp, aperp, vw in ((0, x0, y0, c0, vpar_f, vperp_f, aperp_f, vwf), (1, x1, y1, c1, vpar_f, vperp_f, aperp_f, vwf),
                                               (2, x2, y2, c2, vl, vperp_r, aperp_r, vwr), (3, x3, y3, c3, vl, vperp_r, aperp_r, vwr)):
        bit = 1 << i
        if lockm & bit:                  # locked: it just slides, pushing straight back against the way it moves
            k = KINETIC * c / (vw if vw > 0.1 else 0.1)
            x, y = -k * vpar, -k * vperp
            heat = KINETIC * c * vw
            car.flat[i] = min(1.0, car.flat[i] + vw * dt * fz[i] / (3000.0 * FLAT_REF))
        elif spinm & bit:                # spinning up: less drive, little cornering force left
            x = KINETIC * c
            y *= SPIN_LAT
            heat = x * (0.3 * avl + 4.0) + abs(y) * aperp
        else:
            if x > c:
                x = c
            elif x < -c:
                x = -c
            k = c * c - x * x
            k = sqrt(k) if k > 0.0 else 0.0
            if y > k:
                y = k
            elif y < -k:
                y = -k
            heat = abs(y) * aperp + (KAPPA_PEAK * x * x / c * abs(vpar) if c > 1.0 else 0.0)
        q[i] += heat * dt
        out.append((x, y, c))
    (x0, y0, c0), (x1, y1, c1), (x2, y2, c2), (x3, y3, c3) = out

    # low speed: an axle only pushes as hard as it takes to stop its own sideways slip (wheels that roll, not springs)
    yf, yr = y0 + y1, y2 + y3
    cap = CAP_K * MEFF_F(m) * aperp_f / dt
    if abs(yf) > cap and not lockm & 3:
        k = cap / abs(yf)
        y0 *= k
        y1 *= k
        yf *= k
    cap = CAP_K * MEFF_R(m) * aperp_r / dt
    if abs(yr) > cap and not lockm & 12:
        k = cap / abs(yr)
        y2 *= k
        y3 *= k
        yr *= k

    # ---- forces on the body
    xf = x0 + x1
    car.fx_f += (xf + x2 + x3 - car.fx_f) * kf
    fxb = xf * cdl - yf * sdl + x2 + x3
    fyf = xf * sdl + yf * cdl
    fyb = fyf + yr
    k = HALF_T * ((x1 - x0) * cdl + x3 - x2)
    mz = A_F * fyf - B_R * yr + k + HALF_T * (y0 - y1) * sdl
    car.mzx_f += (k - esc_m - car.mzx_f) * kf        # what the brakes and the drive turn the car with (not the ESC's part)
    al = car.al
    res = md * car.kd * al * abs(al)                                   # drag, on the forward airspeed
    if avl > 0.1:
        r = (P["rolling"] + dfx["roll"]) * m
        if grass:
            k = avl / CRAWL_V if avl < CRAWL_V else 1.0
            r += (P["grass_drag"] * (CRAWL_DRAG + (1.0 - CRAWL_DRAG) * k) + 0.04 * avl) * m * grass * 0.25
        if car.depth > 0.0:
            r += AQUA_DRAG * car.depth * (avl / 50.0) ** 2 * m
        res += r if vl > 0 else -r
    fxb += car.hill_l * m - res
    fyb += (car.a_side + car.hill_t) * m                               # the crosswind on the body, the slope across it
    ax, ay = fxb / m, fyb / m

    # ---- integrate
    if brake > 0 and avl <= 0.3 and abs(vt) <= 0.3 and thr <= 0.05:    # held on the brakes
        vl_n = vt_n = om = 0.0
    else:
        # ax, ay are the force / mass along the axes of the heading the step started with, and the velocity goes back
        # to world axes on those same axes: turning the car is the heading update below, no centripetal term needed
        vl_n = vl + ax * dt
        vt_n = vt + ay * dt
        if (vl > 0 and vl_n < 0 and thr >= 0) or (vl < 0 and vl_n > 0 and thr <= 0 and brake > 0):
            vl_n = 0.0                                                 # brakes stop a car, they don't reverse it
        om += mz / IZ * dt
    if sim.sc_on:                                                      # safety car: the field is governed to its pace
        cap = sim.sc_cap(car)
        if vl_n > cap:
            vl_n = max(cap, vl - 12.0 * dt)
    car.vx = ch * vl_n - sh * vt_n
    car.vy = sh * vl_n + ch * vt_n
    car.x += car.vx * dt
    car.y += car.vy * dt
    car.omega = om
    h += om * dt
    car.h = (h + math.pi) % (2 * math.pi) - math.pi
    car.a_long = (vl_n - vl) / dt
    car.a_lat = ay
    car.rpm = rpm if rpm > RPM_IDLE else RPM_IDLE

    # ---- what the old model called sliding (viewer smoke and sound, the spin rule, the radio)
    speed = sqrt(vl_n * vl_n + vt_n * vt_n)
    car.slip = math.degrees(atan2(abs(vt_n), avl if avl > 1.0 else 1.0))
    a_r, a_f = abs(al_r), abs(al_f) / 1.3
    worst = a_r if a_r > a_f else a_f
    if speed < 3.0:
        car.sliding = False
    elif lockm or spinm or worst > SLIP_ON:
        car.sliding = True
    elif worst < SLIP_OFF:
        car.sliding = False

    # ---- fuel and tyre wear
    if car.fuel > 0.0:
        car.fuel -= FUEL_FLOW * MODE_BURN[car.emode] * dt * (FUEL_IDLE + (1.0 - FUEL_IDLE) * p_ice / (P["power"] * MODE_POWER[car.emode]))
        if car.fuel <= 0.0:
            car.fuel = 0.0
            car.dry = True
    if speed > 0.5 and ztot > 1.0:
        wr = wear_rate * speed * dt * (m / md) * 4.0 / ztot
        opt = DYN.OPTIMUM[car.compound] + 10.0
        wears, tcore = car.wears, car.tcore
        for i, (x, y, c) in enumerate(out):
            use = (x * x + y * y) / (c * c) if c > 1.0 else 1.0
            if use > 2.25:
                use = 2.25
            wv = wr * fz[i] * (0.25 + 0.75 * use)
            hot = tcore[i] - opt
            if hot > 0.0:
                wv *= 1.0 + 0.025 * hot
            if (lockm | spinm) >> i & 1:
                wv += wear_rate * 10.0 * speed * dt
            if grass:
                wv += 0.00002 * speed * dt
            wi = wears[i] + wv
            wears[i] = wi if wi < 1.0 else 1.0
        car.loads = [z0 / ztot, z1 / ztot, z2 / ztot, z3 / ztot]


# ------------------------------------------------------------------ 20 Hz: tyre temperatures, graining, blisters, modes
def tick(car, dt, env, length, laps_to_go=None):
    """Control-rate update for a car on track: the heat the tyres made since the last tick, graining and blisters,
    the blended temperature older code and bots read (car.temps), the fuel mass and the automatic lean mode."""
    v = car.speed
    air, road, wet = env.air, env.temp, car.local_wet
    h_air = H_AIR0 + H_AIR1 * v
    h_road = (H_ROAD0 + H_ROAD1 * v) * (1.0 + WET_COOL * wet)
    h_rim = H_RIM0 + H_RIM1 * v
    opt = DYN.OPTIMUM[car.compound]
    ts, tc, q, fz = car.tsurf, car.tcore, car.qheat, car.fz
    for i in range(4):
        p = K_FRIC * q[i] / dt
        q[i] = 0.0
        s, c = ts[i], tc[i]
        size = FRONT_TYRE if i < 2 else 1.0
        flow = G_SC * size * (s - c)
        s += dt * (p - size * (h_air * (s - air) + h_road * (s - road)) - flow) / (C_SURF * size)
        c += dt * (flow + K_HYST * fz[i] * v - size * h_rim * (c - air)) / (C_CORE * size)
        ts[i] = s if s < T_MAX else T_MAX
        tc[i] = c if c < T_MAX else T_MAX
        cold = (opt - GRAIN_COLD - c) / GRAIN_RANGE
        if cold > 0.0 and p > 4000.0:   # sliding a cold tyre tears the surface
            car.grain[i] = min(1.0, car.grain[i] + GRAIN_RATE * (cold if cold < 1.0 else 1.0) * (p - 4000.0) * dt)
        elif car.grain[i] > 0.0 and cold <= 0.0:
            car.grain[i] = max(0.0, car.grain[i] - GRAIN_HEAL * v * dt)
        over = c - opt - BLISTER_OVER
        if over > 0.0:
            car.blister[i] = min(1.0, car.blister[i] + BLISTER_RATE * over * dt)
        car.temps[i] = BLEND_SURF * ts[i] + (1.0 - BLEND_SURF) * tc[i]
    car.wear = sum(car.wears) / 4
    car.mass = car.mass_dry + car.fuel
    car.wet_c = WX.grip_at(car.compound, wet) / WX.GRIP.get(car.compound, WX.GRIP["medium"])[0]
    if car.local_snow > 0.0:
        car.wet_c *= WX.snow_grip(car.compound, car.local_snow)
    car.aqua = aquaplane(car.depth, v, car.compound, car.wear) if car.depth > 0.0 else 0.0
    car.eheat = MODE_HEAT[car.emode]
    # fuel used per lap, and the automatic lean mode for cars whose bot doesn't choose one
    mark = car.fuel_mark
    if mark is None or mark[0] > car.laps:
        car.fuel_mark = (car.laps, car.fuel)
    elif car.laps > mark[0]:
        if car.laps == mark[0] + 1 and mark[1] > car.fuel:
            car.fuel_lap = mark[1] - car.fuel
        car.fuel_mark = (car.laps, car.fuel)
    if car.emode_auto:
        car.emode = 1
        if laps_to_go is not None and laps_to_go > 0:
            have = laps_left(car, length)
            frac = max(0.0, 1.0 - car.s / length) if car.fuel_mark and car.fuel_mark[0] == car.laps else 1.0
            if have is not None and have < laps_to_go - 1 + frac + 0.15:
                car.emode = 0


def axle_grip(car):
    """The one grip number older code and bots read (Car.rubber_grip): the weaker axle in a hard corner either way,
    when the outside tyre carries most of its axle. A cooked or flat-spotted front shows here as the understeer it is."""
    g = car.wheel_grip
    fl, fr, rl, rr = g[0], g[1], g[2], g[3]
    return min(0.2 * fl + 0.8 * fr, 0.8 * fl + 0.2 * fr, 0.3 * rl + 0.7 * rr, 0.7 * rl + 0.3 * rr)


def tyre_state(car, i):
    """Grip multiplier from the tyre's own condition beyond wear and temperature: flat spot, graining, blisters."""
    return (1.0 - FLAT_GRIP * car.flat[i]) * (1.0 - GRAIN_GRIP * car.grain[i]) * (1.0 - BLISTER_GRIP * car.blister[i])


def aquaplane(depth_mm, v, compound, wear=0.0):
    """How much of the tyre rides on the water (0..1) at speed v through depth_mm of standing water. The tread carries a
    depth of water away (slick 0.4 mm, inter 2.2, wet 4.5, less as it wears); what is left lifts the tyre with speed^2."""
    cap = DYN.WATER_CLEAR.get(compound, 0.4) * (1.0 - 0.6 * wear)
    d = depth_mm - cap
    if d <= 0.0:
        return 0.0
    a = 0.6 * d * (v / 55.0) ** 2
    return a if a < 1.0 else 1.0
