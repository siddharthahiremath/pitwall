"""Rally weather: a small state machine the sim steps every control tick.

The state dict (what viewers and bots see as snapshot()["weather"] / state["weather"]):
    kind        "clear" | "overcast" | "light_rain" | "storm" | "downpour" | "fog" | "snow"  (nearest preset; "custom" if edited by hand)
    rain 0..1   rainfall intensity (0.3 light, 0.9 storm)
    fog 0..1    fog density
    snow 0..1   snowfall intensity. The generator never goes above 1; a test admin can force more (a blizzard: the snow
                piles up that many times faster and you see less and less; grip does not fall any further than at 1)
    cloud 0..1  cloud cover (darkens the sky)
    wind [wx, wy] m/s, world axes
    wetness 0..1  how wet the ground is: lags the rain (builds while it rains, dries afterwards)
    snow_depth 0..  snow lying on the ground, with no upper limit: 1.0 is a full blanket (about 10 cm) and every 1.0 more
                  is about another 10 cm. It builds slowly for as long as it snows (heavier snowfall, faster: a quarter
                  of an hour of heavy snow for a full blanket), melts slowly above freezing and faster in rain. It cuts
                  grip on every surface (deeper is worse, up to a full blanket), and from half a blanket up the wheels
                  have to plough through it: rolling resistance grows with every bit of depth (snow_roll(state))
    puddles 0..1  standing water: grows under sustained rain once the ground is soaked through (minutes, not seconds;
                  a downpour is quicker), drains slowly afterwards; costs grip, more at speed (aquaplaning), most on tarmac
    ice 0..1      how frozen that standing water is: when snow sets in on top of puddles they may freeze over (not every
                  time). Ice does not drain, hides under fresh snow, and is the slipperiest thing on the stage at any
                  speed; it thaws when the snow stops and it is mild, or in rain
    visibility m  how far a driver can see (use visibility(state))
    temp C
    grip {surface: factor}  what the weather does to each surface's grip right now (multiplies the tyre grip)
    locked bool  true while a test admin has pinned the weather
    forecast [{"in_s", "kind"}]  the generator's next change, if any
"""
import math
import random

KINDS = ("clear", "overcast", "light_rain", "storm", "downpour", "fog", "snow")

# target values per kind: rain, fog, snow, cloud, wind speed (m/s), temperature offset (C)
PRESETS = {
    "clear":      dict(rain=0.0, fog=0.0, snow=0.0, cloud=0.05, wind=2.0, temp=0.0),
    "overcast":   dict(rain=0.0, fog=0.05, snow=0.0, cloud=0.75, wind=4.0, temp=-3.0),
    "light_rain": dict(rain=0.35, fog=0.10, snow=0.0, cloud=0.85, wind=5.0, temp=-5.0),
    "storm":      dict(rain=0.95, fog=0.25, snow=0.0, cloud=1.0, wind=13.0, temp=-8.0),
    # a cloudburst: rain at the very top of the scale (rain >= 0.96 is "torrential": see HEAVY_*), visibility tens of metres
    "downpour":   dict(rain=1.0, fog=0.60, snow=0.0, cloud=1.0, wind=19.0, temp=-7.0),
    "fog":        dict(rain=0.0, fog=0.80, snow=0.0, cloud=0.55, wind=1.0, temp=-5.0),
    "snow":       dict(rain=0.0, fog=0.25, snow=0.70, cloud=0.90, wind=4.0, temp=-12.0),
}
ALIASES = {"rain": "light_rain", "light rain": "light_rain", "heavy_rain": "storm", "heavy rain": "storm", "cloudburst": "downpour", "torrential": "downpour", "deluge": "downpour",
           "snowfall": "snow", "cloudy": "overcast"}

# how likely each weather is per stage theme (weights)
THEME_ODDS = {
    "forest":   {"clear": 4, "overcast": 3, "light_rain": 2.5, "storm": 0.7, "downpour": 0.15, "fog": 1.2, "snow": 0.1},
    "mountain": {"clear": 4, "overcast": 3, "light_rain": 1.5, "storm": 0.6, "downpour": 0.1, "fog": 2.5, "snow": 0.5},
    "snow":     {"clear": 1.5, "overcast": 2, "light_rain": 0.0, "storm": 0.0, "downpour": 0.0, "fog": 1.0, "snow": 6},
    "mud":      {"clear": 1, "overcast": 2, "light_rain": 4, "storm": 3, "downpour": 0.9, "fog": 0.8, "snow": 0.0},
    "mixed":    {"clear": 4, "overcast": 3, "light_rain": 2, "storm": 0.8, "downpour": 0.2, "fog": 1, "snow": 0.3},
}
THEME_TEMP = {"forest": 14.0, "mountain": 9.0, "snow": 1.0, "mud": 12.0, "mixed": 15.0}

# where the weather may wander to from where it is (a shower passes over, then it clears)
NEXT = {"clear": ("overcast", "light_rain", "fog"), "overcast": ("clear", "light_rain", "storm", "fog"),
        "light_rain": ("overcast", "storm", "clear"), "storm": ("light_rain", "overcast", "downpour"), "downpour": ("storm",),
        "fog": ("clear", "overcast"), "snow": ("overcast", "snow", "clear")}
# a cold front: how likely the next change after rain or cloud is snow, by how cold the theme is (THEME_TEMP)
SNOW_AFTER = ("overcast", "light_rain", "storm")

# base grip multipliers: (wetness coefficient, snowfall coefficient) per surface; grip = 1 - wet*a - snow*b
GRIP_COEF = {"tarmac": (0.40, 0.25), "gravel": (0.15, 0.10), "dirt": (0.20, 0.10), "mud": (0.24, 0.08),
             "snow": (0.04, 0.16), "verge": (0.22, 0.10), "snowbank": (0.05, 0.12)}

# snow lying on the ground: grip multiplier = 1 - depth * coef (on top of the wetness/snowfall term)
SNOW_DEPTH_COEF = {"tarmac": 0.50, "gravel": 0.42, "dirt": 0.40, "mud": 0.30, "snow": 0.18, "verge": 0.38, "snowbank": 0.10}
# standing water: grip multiplier = 1 - puddles * coef * speed factor (aquaplaning needs speed)
PUDDLE_COEF = {"tarmac": 0.36, "gravel": 0.16, "dirt": 0.22, "mud": 0.10, "snow": 0.0, "verge": 0.12, "snowbank": 0.0}
PUDDLE_REF_SPEED = 30.0        # m/s: the speed the published per-surface grip table assumes
# frozen puddles: grip multiplier = 1 - puddles * ice * coef, at any speed (the aquaplaning term fades out as they freeze)
ICE_COEF = {"tarmac": 0.55, "gravel": 0.45, "dirt": 0.45, "mud": 0.40, "snow": 0.30, "verge": 0.35, "snowbank": 0.20}
GRIP_FLOOR = 0.28

RAIN_FLOOR = 0.05
SNOW_BUILD = 0.0016            # snow_depth per second at snowfall 1.0 (0.7 snowfall: a dusting in a minute, half cover in
                               # about 8, a full blanket in about 20)
SNOW_SETTLE = 0.35             # deep snow packs down under its own weight: it builds 1 / (1 + SNOW_SETTLE * depth) as fast
SNOW_ROLL = 0.08               # rolling resistance coefficient added per 1.0 of snow_depth above SNOW_ROLL_FROM (ploughing)
SNOW_ROLL_FROM = 0.5
SNOW_MELT = 0.00025            # per second per degree above freezing (plus a base), RAIN_MELT * rain in rain
RAIN_MELT = 0.020
HEAVY_FROM = 0.96              # rain at or above this is a torrential downpour: HEAVY_* effects fade in over 0.04
HEAVY_WET = 6.0                # the ground soaks this many times faster
HEAVY_PUDDLE = 4.0             # puddles form this many times faster (full in about a minute)
# grip lost to water running over the surface in a downpour (on top of wetness and puddles)
RUNOFF_COEF = {"tarmac": 0.22, "gravel": 0.16, "dirt": 0.18, "mud": 0.14, "snow": 0.05, "verge": 0.14, "snowbank": 0.03}
PUDDLE_BUILD = 0.0035          # per second at rain 1.0 (a storm: the first puddles after a minute, full in about 5; a downpour x3)
PUDDLE_DRAIN = 0.0025
PUDDLE_SOAK = 0.85             # puddles only start once the ground is this close to as wet as this rain makes it
FREEZE_CHANCE = 0.6            # snow setting in over standing water: how often the puddles freeze
FREEZE_S = 45.0                # ... and how long they take to
ICE_MELT = 0.0006              # per second per degree above freezing once the snow has stopped; RAIN_MELT * rain in rain


def _clamp(v, lo=0.0, hi=1.0):
    return lo if v < lo else hi if v > hi else v


def heavy(rain):
    """0..1: how torrential the rain is (0 below HEAVY_FROM, 1 at the very top of the scale)"""
    return _clamp((rain - HEAVY_FROM) / (1.0 - HEAVY_FROM))


def snow_roll(state):
    """extra rolling resistance coefficient from ploughing through lying snow (0 up to half a blanket, then
    SNOW_ROLL per 1.0 of depth, without limit: 0.08 is about 0.8 m/s2 of drag); the sim sets car.snow_roll from this"""
    if not state:
        return 0.0
    return SNOW_ROLL * max(0.0, state.get("snow_depth", 0.0) - SNOW_ROLL_FROM)


def grip_scale(state, surface, speed=None):
    """multiplier the weather puts on the grip of `surface` (1.0 = unaffected); the sim sets car.grip_scale from this.
    speed (m/s) only matters for puddles (aquaplaning); None means PUDDLE_REF_SPEED"""
    a, b = GRIP_COEF.get(surface, (0.0, 0.0))
    if not state:
        return 1.0
    g = 1.0 - state.get("wetness", 0.0) * a - min(1.0, state.get("snow", 0.0)) * b
    g *= 1.0 - _clamp(state.get("snow_depth", 0.0)) * SNOW_DEPTH_COEF.get(surface, 0.3)
    g *= 1.0 - heavy(state.get("rain", 0.0)) * RUNOFF_COEF.get(surface, 0.12)
    sp = PUDDLE_REF_SPEED if speed is None else max(0.0, float(speed))
    pd, ice = _clamp(state.get("puddles", 0.0)), _clamp(state.get("ice", 0.0))
    g *= 1.0 - pd * (1.0 - ice) * PUDDLE_COEF.get(surface, 0.0) * (0.3 + 0.7 * min(1.0, sp / PUDDLE_REF_SPEED))
    g *= 1.0 - pd * ice * ICE_COEF.get(surface, 0.4)
    return max(GRIP_FLOOR, g)


def visibility(state):
    """how far a driver can see, in metres: fog, heavy rain and snowfall all shorten it"""
    if not state:
        return 3000.0
    v = 3000.0 * (1.0 - 0.97 * _clamp(state.get("fog", 0.0))) ** 2
    v *= 1.0 - 0.60 * _clamp(state.get("rain", 0.0))
    v *= 1.0 - 0.70 * heavy(state.get("rain", 0.0))          # a downpour hides the road
    sn = state.get("snow", 0.0)
    v *= 1.0 - 0.55 * _clamp(sn)
    if sn > 1.0:
        v /= 1.0 + 1.5 * (sn - 1.0)                           # a forced blizzard: a whiteout
    return round(max(35.0, v), 1)


def nearest_kind(rain, fog, snow, cloud):
    best, bd = "clear", 9.0
    for k, p in PRESETS.items():
        d = abs(p["rain"] - rain) + abs(p["fog"] - fog) + abs(p["snow"] - snow) + 0.4 * abs(p["cloud"] - cloud)
        if d < bd:
            best, bd = k, d
    return best if bd < 0.5 else "custom"


class Weather:
    def __init__(self, seed=None, theme="forest"):
        self.rng = random.Random(seed)
        self.theme = theme
        self.base_temp = THEME_TEMP.get(theme, 12.0)
        self.locked = False
        self.t = 0.0
        self.cur = dict(PRESETS["clear"], wetness=0.0, snow_depth=0.0, puddles=0.0, ice=0.0)       # the values now
        self.freezing = None            # this snowfall's roll: do the puddles freeze? (None = not rolled yet)
        self.cur["wind_dir"] = self.rng.uniform(0, 2 * math.pi)
        self.tgt = dict(self.cur)
        self.rate = 1.0                 # fraction of the way to the target per second at current transition
        self.trans_s = 20.0
        self.next_change = None         # (time, kind)
        self.kind_goal = "clear"
        self._cache = None
        self._begin(0.0)

    # ------------------------------------------------------------------ choosing
    def pick(self, theme):
        odds = THEME_ODDS.get(theme, THEME_ODDS["mixed"])
        ks = list(KINDS)
        return self.rng.choices(ks, weights=[odds.get(k, 1.0) + 1e-6 for k in ks])[0]

    def _aim(self, kind, transition_s, jitter=True):
        p = dict(PRESETS[kind])
        if jitter:                                     # no two storms alike
            j = lambda: self.rng.uniform(0.85, 1.12)
            for k in ("rain", "fog", "snow"):
                if p[k] > 0 and not (k == "rain" and kind == "downpour"):
                    p[k] = _clamp(p[k] * j())
            p["wind"] *= j()
            if kind != "downpour":
                p["rain"] = min(p["rain"], HEAVY_FROM - 0.01)   # only a downpour reaches the torrential top of the scale
        self.tgt.update(rain=p["rain"], fog=p["fog"], snow=p["snow"], cloud=p["cloud"], wind=p["wind"], temp=p["temp"])
        self.kind_goal = kind
        self._begin(transition_s)

    def _begin(self, transition_s):
        self.trans_s = max(0.0, float(transition_s))
        self._from = {k: self.cur[k] for k in ("rain", "fog", "snow", "cloud", "wind", "temp")}
        self._t0 = self.t

    def new_stage(self, theme, instant=False):
        """a stage starts: draw its weather from the theme (does nothing while a test admin has the weather locked)"""
        self.theme = theme
        self.base_temp = THEME_TEMP.get(theme, 12.0)
        if self.locked:
            return
        self.cur["snow_depth"] = 0.0
        self.cur["puddles"] = 0.0
        self.cur["ice"] = 0.0
        self.freezing = None
        kind = self.pick(theme)
        self._aim(kind, 0.0 if instant else 25.0)
        if instant:
            self.cur.update({k: self.tgt[k] for k in ("rain", "fog", "snow", "cloud", "wind", "temp")})
            self.cur["wetness"] = 0.55 * _clamp(self.cur["rain"] * 1.4) if self.cur["rain"] > 0.2 else 0.0
            self.cur["snow_depth"] = 0.25 if self.cur["snow"] > 0.2 else 0.0
            self.cur["puddles"] = 0.25 * _clamp(self.cur["rain"] * 1.4) if self.cur["rain"] > 0.6 else 0.0
        self._schedule()

    def _schedule(self):
        """maybe plan a change: a shower arriving, or the sky clearing"""
        kind = self.kind_goal
        if kind == "downpour":                          # a cell: it dumps for a minute or two, then eases off to a storm
            self.next_change = (self.t + self.rng.uniform(70.0, 130.0), "storm")
        elif self.rng.random() < 0.65:
            nxt = self.rng.choice(NEXT.get(kind, ("clear",)))
            if kind in SNOW_AFTER and self.rng.random() < (0.35 if self.base_temp <= 10.0 else 0.10):
                nxt = "snow"                            # a cold front: the rain turns to snow (and the puddles may freeze)
            self.next_change = (self.t + self.rng.uniform(50.0, 150.0), nxt)
        else:
            self.next_change = None

    # ------------------------------------------------------------------ admin
    def set(self, kind=None, rain=None, fog=None, snow=None, wind=None, wetness=None, cloud=None, temp=None,
            transition_s=None, lock=None, snow_depth=None, puddles=None, ice=None):
        """force the weather: a preset kind and/or explicit fields, blended in over transition_s seconds"""
        tr = 8.0 if transition_s is None else float(transition_s)
        if kind is not None:
            kind = ALIASES.get(str(kind).lower(), str(kind).lower())
            if kind not in PRESETS:
                raise ValueError("unknown kind %r (one of %s)" % (kind, ", ".join(KINDS)))
            self._aim(kind, tr, jitter=False)
        else:
            self._begin(tr)
        for name, v in (("rain", rain), ("fog", fog), ("snow", snow), ("cloud", cloud)):
            if v is not None:
                self.tgt[name] = max(0.0, float(v)) if name == "snow" else _clamp(float(v))     # forced snowfall may go above 1 (a blizzard)
        if wind is not None:
            if isinstance(wind, (list, tuple)):
                wx, wy = float(wind[0]), float(wind[1])
                self.tgt["wind"] = min(40.0, math.hypot(wx, wy))
                if self.tgt["wind"] > 1e-6:
                    self.cur["wind_dir"] = math.atan2(wy, wx)
            else:
                self.tgt["wind"] = _clamp(float(wind), 0.0, 40.0)
        if temp is not None:
            self.tgt["temp"] = float(temp) - self.base_temp
        if wetness is not None:
            self.cur["wetness"] = _clamp(float(wetness))
        if snow_depth is not None:
            self.cur["snow_depth"] = max(0.0, float(snow_depth))               # no upper limit
        if puddles is not None:
            self.cur["puddles"] = _clamp(float(puddles))
        if ice is not None:                            # by hand: it stays as set (no roll for this snowfall)
            self.cur["ice"] = _clamp(float(ice))
            self.freezing = self.cur["ice"] > 0.0
        if lock is not None:
            self.locked = bool(lock)
        self.next_change = None
        self._cache = None

    def auto(self):
        """hand the weather back to the generator"""
        self.locked = False
        self._schedule()
        self._cache = None

    # ------------------------------------------------------------------ time
    def step(self, dt):
        self.t += dt
        c, g = self.cur, self.tgt
        if not self.locked and self.next_change and self.t >= self.next_change[0]:
            kind = self.next_change[1]
            self._aim(kind, self.rng.uniform(14.0, 26.0) if kind == "downpour" else self.rng.uniform(20.0, 45.0))     # it builds fast
            self._schedule()
        if self.trans_s <= 0.0:
            f = 1.0
        else:
            f = _clamp((self.t - self._t0) / self.trans_s)
            f = f * f * (3 - 2 * f)
        for k in ("rain", "fog", "snow", "cloud", "wind", "temp"):
            c[k] = self._from[k] + (g[k] - self._from[k]) * f
        # the ground: wets while it rains (heavier rain, faster and wetter), dries slowly afterwards
        r = c["rain"]
        hv = heavy(r)
        if r > RAIN_FLOOR:
            goal = _clamp(0.30 + 0.80 * r)
            if c["wetness"] < goal:
                c["wetness"] = min(goal, c["wetness"] + dt * (0.003 + 0.018 * r) * (1.0 + (HEAVY_WET - 1.0) * hv))
            else:
                c["wetness"] = max(goal, c["wetness"] - dt * 0.004)
        else:
            c["wetness"] = max(0.0, c["wetness"] - dt * (0.0045 + (0.002 if c["cloud"] < 0.3 else 0.0)))
        # snow lies: builds while it snows, melts when it is mild (rain melts it fast)
        sd = c["snow_depth"]
        if c["snow"] > 0.05:
            sd += dt * SNOW_BUILD * c["snow"] / (1.0 + SNOW_SETTLE * sd)   # for as long as it snows (it settles a little as it gets deep)
        temp = self.base_temp + c["temp"]
        melt = RAIN_MELT * c["rain"] if c["rain"] > RAIN_FLOOR else 0.0
        if temp > 0.0 and c["snow"] <= 0.05:
            melt += SNOW_MELT * (0.5 + temp)
        c["snow_depth"] = max(0.0, sd - dt * melt)
        # ice: snow setting in over standing water may freeze it (one roll per snowfall); it thaws when the snow has
        # stopped and it is mild, and in rain
        pd, ice = c["puddles"], c["ice"]
        if c["snow"] > 0.1:
            if self.freezing is None and pd > 0.05:
                self.freezing = self.rng.random() < FREEZE_CHANCE
            if self.freezing and pd > 0.0:
                ice = min(1.0, ice + dt / FREEZE_S)
        else:
            if c["snow"] <= 0.05:
                self.freezing = None
            thaw = RAIN_MELT * r if r > RAIN_FLOOR else 0.0
            if temp > 0.0:
                thaw += ICE_MELT * (0.5 + temp)
            ice = max(0.0, ice - dt * thaw)
        # puddles: collect under sustained rain once the ground is soaked through, drain away slowly (ice does not drain);
        # deep snow soaks up what is not frozen
        cap = _clamp(1.1 * r - 0.05) if c["wetness"] >= PUDDLE_SOAK * min(1.0, 0.3 + 0.8 * r) else 0.0
        if r > RAIN_FLOOR and pd < cap:
            pd = min(cap, pd + dt * PUDDLE_BUILD * r * (1.0 + (HEAVY_PUDDLE - 1.0) * hv))
        elif not (r > RAIN_FLOOR and pd <= cap + 1e-9 and cap > 0.0):
            pd = max(0.0, pd - dt * PUDDLE_DRAIN * (1.0 - ice) * (1.0 + (1.0 if c["cloud"] < 0.3 else 0.0)))
        if c["snow_depth"] > 0.5 and ice < 0.5:
            pd = 0.0
        if pd <= 0.0:
            ice = 0.0
        c["puddles"], c["ice"] = pd, ice
        # a gust or two
        c["wind_dir"] += dt * 0.01 * math.sin(self.t * 0.07)
        self._cache = None

    # ------------------------------------------------------------------ what everyone sees
    def public(self):
        if self._cache is not None:
            return self._cache
        c = self.cur
        w = c["wind"] * (1.0 + 0.25 * math.sin(self.t * 0.9) * math.sin(self.t * 0.23))
        s = {"kind": nearest_kind(c["rain"], c["fog"], c["snow"], c["cloud"]),
             "rain": round(c["rain"], 3), "fog": round(c["fog"], 3), "snow": round(c["snow"], 3),
             "cloud": round(c["cloud"], 3),
             "wind": [round(w * math.cos(c["wind_dir"]), 2), round(w * math.sin(c["wind_dir"]), 2)],
             "wetness": round(c["wetness"], 3), "snow_depth": round(c["snow_depth"], 3),
             "puddles": round(c["puddles"], 3), "ice": round(c["ice"], 3), "temp": round(self.base_temp + c["temp"], 1)}
        s["visibility"] = visibility(s)
        s["grip"] = {k: round(grip_scale(s, k), 3) for k in GRIP_COEF}
        s["locked"] = self.locked
        s["forecast"] = [{"in_s": round(self.next_change[0] - self.t), "kind": self.next_change[1]}] \
            if self.next_change and not self.locked else []
        self._cache = s
        return s
