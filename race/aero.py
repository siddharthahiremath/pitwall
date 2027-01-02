"""Aerodynamics for the adaptive Grand Prix car (API v3+; legacy sims keep the old flat formulas).

The old model was one fixed downforce number times speed squared. This one is the real thing in small: dynamic
pressure from the AIR speed (car velocity minus the wind), air density, a front/rear split, ride height, and a wake
behind every car. Everything is neutral (x1.0) for a healthy car alone on a 23 C day with no wind at 55 m/s.

  Q       = 0.7 |va|^2 (1 - YAW_LOSS sin^2 beta) + 0.3 |v|^2   va = car velocity - wind, beta = angle of the airflow to the nose
          (the floor, ~30 % of the downforce, sees ground speed; drag sees the full airspeed)
  rho     = p / (287.05 (T + 273.15)), p from altitude       rho_rel = rho / rho(23 C): a 31 C day has ~2.7 % less of everything
  ClA     = 2 m k_down K_down / rho_ref  ~ 3.5 m^2 at setup 5   (setup downforce 0..10 -> 3.3..3.9)
  CdA     = 2 m k_drag K_drag / rho_ref  ~ 1.3 m^2              (setup drag 0..10 -> 1.4..1.2)
  downforce  = m * k_down * rho_rel * (Df + Dr) * Q          Q = |va|^2 (1 - YAW_LOSS sin^2 beta), result in N after * m
  Df = AB * down_f * (1 - wake_f) * ride_f * surface,  Dr = (1 - AB) * down_r * (1 - wake_r) * (1 - DRS_REAR_CUT * drs) * ride_r * surface
  AB      aero balance (front share) = 0.46 (= the static weight split) + 0.02 tanh(-a_long / 25): braking noses the car down
  ride    h = 64 - 28 (D Q / 6400) mm; floor efficiency 1 - 0.00012 (h - 34)^2 (normalised to 1 at 55 m/s), a stall below 22 mm (bottoming)
  axle ratios decide understeer (front weaker than its weight share) / oversteer (rear weaker) at speed
  drag    a = k_drag rho_rel (1 - tow) (1 - DRS_DRAG_CUT drs) (0.9 + 0.1 D) (1 + YAW_DRAG sin^2 beta) dmg  va_l |va_l|
  wake    behind a leader, along the TRACK (gap in metres of track, lateral offset between the cars' lines, shifted by the
          crosswind): front downforce loss 0.34 e^(-gap/45), rear 0.15 e^(-gap/45), width 1.5 + 0.03 gap, both x e^(-(side/w)^2);
          the tow (drag loss) is longer and narrower: 0.28 e^(-gap/75), width 1.0 + 0.008 gap. Several leaders stack: the
          strongest plus 40 % of the rest.
  wind    a seeded wind that drifts slowly and gusts (race/aero.py Wind); rain brings a storm wind on top.
"""
import math
import random

RHO_REF = 1.2          # kg/m^3 reference: air_density(23 C, 0 m) rounded; rho_rel = rho / air_density(23 C)
WF = 0.46              # static front weight share = the neutral aero balance
YAW_LOSS, YAW_DRAG = 1.2, 1.5
FLOOR_GND = 0.3        # share of the downforce that ignores the wind (the floor / diffuser)
DRS_REAR_CUT, DRS_DRAG_CUT = 0.55, 0.20
H_OPT, H_MIN = 34.0, 22.0
WAKE_F, WAKE_R, WAKE_L, TOW, TOW_L = 0.34, 0.15, 45.0, 0.28, 75.0
WAKE_MAX_GAP, TOW_MAX_GAP = 160.0, 250.0
CAL = 1.02             # one global trim so a lone healthy car laps where the flat model did


def air_density(temp_c, altitude_m=0.0):
    p = 101325.0 * (1.0 - 2.25577e-5 * altitude_m) ** 5.25588
    return p / (287.05 * (temp_c + 273.15))


RHO_NEUTRAL = air_density(23.0)


def ride_eff(h):
    """Floor efficiency at ride height h (mm): a broad peak at H_OPT, a stall when the floor touches down."""
    e = 1.0 - 0.00012 * (h - H_OPT) ** 2
    if h < H_MIN:
        e -= 0.03 * (H_MIN - h)
    return e / 0.966 * CAL


class Wind:
    """A reproducible wind field: a function of time (and a little of place) only, no state. Speed and heading drift
    over minutes, gusts arrive as seeded raised-cosine bumps (a gust front passes the track at ~12 m/s), plus a fast
    shimmer. `storm` (0..1, the rain) adds a strong, gustier wind."""
    BUCKET = 25.0

    def __init__(self, seed):
        rng = random.Random("wind:%s" % (seed,))
        windy = rng.random() < 0.2
        self.base = rng.uniform(4.0, 7.5) if windy else rng.uniform(0.8, 4.0)   # m/s at car height
        self.theta = rng.uniform(0, 2 * math.pi)
        self.wave = [(rng.uniform(700, 1500), rng.uniform(0, 6.28), 0.5),
                     (rng.uniform(200, 400), rng.uniform(0, 6.28), 0.25)]
        self.surge = (rng.uniform(250, 600), rng.uniform(0, 6.28))
        self.shimmer = [(rng.uniform(1.4, 2.0), rng.uniform(0, 6.28)), (rng.uniform(2.6, 3.6), rng.uniform(0, 6.28)),
                        (rng.uniform(4.5, 6.5), rng.uniform(0, 6.28))]
        self.seed = seed
        self._events = {}

    def _event(self, k):
        e = self._events.get(k)
        if e is None:
            rng = random.Random("gust:%s:%d" % (self.seed, k))
            e = (rng.random() < 0.85, rng.uniform(0, self.BUCKET), rng.uniform(3.0, 9.0), rng.uniform(0.3, 0.9),
                 rng.uniform(-0.7, 0.7))
            if len(self._events) > 400:
                self._events.clear()
            self._events[k] = e
        return e

    def mean(self, t, storm=0.0):
        """(vx, vy, speed): the slow part of the wind: the direction the air moves toward."""
        th = self.theta + sum(a * math.sin(6.2832 * t / p + ph) for p, ph, a in self.wave)
        sp = self.base * (1 + 0.3 * math.sin(6.2832 * t / self.surge[0] + self.surge[1])) + 5.0 * storm
        return sp * math.cos(th), sp * math.sin(th), sp

    def at(self, t, x=0.0, y=0.0, storm=0.0):
        """(vx, vy, gust): wind vector at time t and position (x, y) in m/s; gust = the part above the mean (m/s)."""
        mx, my, sp = self.mean(t, storm)
        if sp < 1e-6:
            return 0.0, 0.0, 0.0
        ux, uy = mx / sp, my / sp
        te = t - (x * ux + y * uy) / (10.0 + sp)           # gust fronts travel with the wind
        k = int(te // self.BUCKET)
        g, dirn = 0.0, 0.0
        for kk in (k - 1, k):
            on, start, dur, amp, turn = self._event(kk)
            if on:
                u = (te - (kk * self.BUCKET + start)) / dur
                if 0.0 <= u <= 1.0:
                    w = 0.5 - 0.5 * math.cos(6.2832 * u)
                    g += w * amp * max(sp, 4.0) * (1.0 + 0.6 * storm)
                    dirn += w * turn
        sh = sum(math.sin(6.2832 * te / p + ph) for p, ph in self.shimmer) * (0.10 + 0.08 * storm) * sp / 3.0
        speed = sp + g + sh
        c, s = math.cos(dirn), math.sin(dirn)
        return (ux * c - uy * s) * speed, (ux * s + uy * c) * speed, g + sh


def wake_step(traffic, length):
    """Set dirty_f / dirty_r (front / rear downforce lost, 0..~0.6), tow (drag lost) and dirty (0..1, for tyres and bots) on
    every car in `traffic` from the cars ahead of it along the track. Needs c.s, c.lat, c.speed, c.wcross (crosswind, + = toward the left)."""
    for c in traffic:
        c.dirty_f = c.dirty_r = c.tow = c.dirty = 0.
    n = len(traffic)
    if n < 2:
        return
    exp = math.exp
    for c in traffic:
        cs, cl = c.s, c.lat
        wf = wr = wsum_f = wsum_r = tw = tsum = 0.
        for o in traffic:
            if o is c or o.ghost or o.speed < 15.:
                continue
            gap = (o.s - cs) % length
            if gap < 4. or gap > TOW_MAX_GAP:
                continue
            speed = min(1., o.speed / 55.)
            # the wake is carried sideways by the crosswind while it travels from the leader to the follower
            drift = .5 * o.wcross * gap / max(o.speed, 30.)
            side = cl - (o.lat + drift)
            if gap <= WAKE_MAX_GAP:
                k = exp(-gap / WAKE_L) * exp(-(side / (1.5 + .03 * gap)) ** 2) * speed
                f, r = WAKE_F * k, WAKE_R * k
                wsum_f += f
                wsum_r += r
                if f > wf:
                    wf, wr = f, r
            k = TOW * exp(-gap / TOW_L) * exp(-(side / (1. + .008 * gap)) ** 2) * speed
            tsum += k
            if k > tw:
                tw = k
        c.dirty_f = min(.6, wf + .4 * (wsum_f - wf))
        c.dirty_r = min(.3, wr + .4 * (wsum_r - wr))
        c.tow = min(.4, tw + .4 * (tsum - tw))
        c.dirty = min(1., c.dirty_f / WAKE_F)


def update(car, vl, vt, k_down, k_drag):
    """The aero state of a car on track for this physics step (called from Car.step_track when the sim is adaptive).
    k_down / k_drag are the car's own (setup- and mass-scaled) accel coefficients per airspeed^2 at the reference density.
    Sets: car.q (effective airspeed^2), car.df, car.dr (downforce factors, healthy alone = 0.46 / 0.54 at ride optimum),
    car.bal_f, car.bal_r (axle grip ratios), car.kd (drag accel per airspeed^2), car.a_side (crosswind push), and the
    numbers bots see in car.aero. Also car.wind = tailwind along the heading (gusts included)."""
    h = car.h
    fx, fy = math.cos(h), math.sin(h)
    wx, wy = car.wvec if car.wvec else (0., 0.)
    wl = wx * fx + wy * fy                      # + = tailwind
    wt = -wx * fy + wy * fx                     # + = air moving to the car's left
    car.wind = wl
    al, at = vl - wl, vt - wt                   # airflow relative to the car: al = forward airspeed, at = airflow toward the left
    a2 = al * al + at * at
    s2 = at * at / a2 if a2 > 1. else 0.
    q = a2 * max(0., 1. - YAW_LOSS * s2)
    q = (1. - FLOOR_GND) * q + FLOOR_GND * (vl * vl + vt * vt)    # the floor works on the air under the car: it sees ground speed
    rho_rel = car.rho_rel
    dfx = car.dfx
    drs = car.drs
    # aero balance moves forward when braking (nose down), back when accelerating (squat)
    ab = WF + .02 * math.tanh(-car.a_long / 25.)
    surf = 1. if car.surface == "asphalt" else .93 if car.surface == "kerb" else .8   # light over the kerbs, no floor on grass
    dmg = 1 - .35 * car._dmg
    k = k_down * rho_rel
    # ride height from the downforce load itself (pushes the car down onto its springs)
    d_nom = (ab * dfx["down_f"] * (1 - car.dirty_f) + (1 - ab) * dfx["down_r"] * (1 - car.dirty_r))
    h_mm = 64. - 28. * min(1.6, d_nom * q / 6400.)
    if car.surface == "kerb":
        h_mm += 8.
    re = ride_eff(h_mm) * surf * dmg
    df = ab * dfx["down_f"] * (1 - car.dirty_f) * re
    dr = (1 - ab) * dfx["down_r"] * (1 - car.dirty_r) * (1 - DRS_REAR_CUT * drs) * re
    car.q, car.df, car.dr = q, df, dr
    # axle grip ratios: weight (g) + downforce on each axle against its static share
    g = 9.81
    down = k * (df + dr) * q
    tot = g + down
    gf, gr = g * WF + k * df * q, g * (1 - WF) + k * dr * q
    mech_f, mech_r = dfx["mech_f"], dfx["mech_r"]
    mech = dfx["mech"] or 1.
    car.bal_f = max(.6, min(1.15, gf / (WF * tot) * mech_f / mech))
    car.bal_r = max(.6, min(1., gr / ((1 - WF) * tot) * mech_r / mech))
    # drag
    sin2 = s2
    d_rel = df + dr
    car.kd = (k_drag * rho_rel * (1 - car.tow) * (1 - DRS_DRAG_CUT * drs) * (.9 + .1 * min(1.3, d_rel)) / .97
              * (1 + YAW_DRAG * sin2) * (1 + .25 * car._dmg) * dfx["drag"])
    car.al = al
    # side force from the crosswind (accel, m/s^2, + = to the left): ~2.5 m^2 of side area equivalent
    car.a_side = -.5 * RHO_NEUTRAL * rho_rel * 2.5 * at * abs(at) / car.mass
    car.aero = (q, down, h_mm, ab)
    return down


def numbers(car):
    """What a bot (and the viewer) may read: dict of floats rounded for the wire."""
    q, down, h_mm, ab = car.aero if getattr(car, "aero", None) else (0., 0., 0., WF)
    m = car.mass_dry                # k_down and k_drag are per kg of the car without its fuel (race/vehicle.py step)
    rho = RHO_NEUTRAL * car.rho_rel
    downforce_n = m * down
    drag_n = m * car.kd * car.al * abs(car.al) if getattr(car, "al", None) is not None else 0.
    qp = .5 * rho * max(q, 1e-9)
    cl = downforce_n / (.5 * rho * q) if q > 100 else 0.
    cd = drag_n / (.5 * rho * car.al * car.al) if car.al * car.al > 100 else 0.
    wx, wy = car.wvec if car.wvec else (0., 0.)
    fx, fy = math.cos(car.h), math.sin(car.h)
    tail = wx * fx + wy * fy
    cross = -wx * fy + wy * fx
    return {"downforce_n": round(downforce_n), "drag_n": round(drag_n), "cla": round(cl, 2), "cda": round(cd, 2),
            "q_pa": round(qp), "balance_front": round(ab, 3), "ride_height_mm": round(h_mm, 1),
            "dirty_air": round(car.dirty, 2), "front_loss": round(car.dirty_f, 2), "rear_loss": round(car.dirty_r, 2),
            "tow": round(min(1., car.tow / TOW), 2), "drag_saved": round(car.tow, 3),
            "headwind": round(-tail, 2), "crosswind": round(cross, 2), "gust": round(car.gust, 2),
            "air_density": round(rho, 3), "side_accel": round(car.a_side, 3)}
