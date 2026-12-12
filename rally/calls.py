"""The technician's radio: the call vocabulary, its validation and the radio link to the driver.

The technician sees the whole map but can't touch the controls; the driver has the wheel but sees only what is out of
the windscreen. The technician's call() returns {"calls": [...]} each control tick; the server validates every call (unknown
fields dropped, numbers clamped, text capped at 40 characters), rate limits them (a token bucket: 4 calls/s, burst 6),
stamps them (id, t = sim time sent, odo = the driver's odometer at that moment) and delivers them to the driver
0.2 s later in state["calls"].
"""
import collections
import math

LATENCY = 0.2           # s from the technician's call to the driver hearing it
RATE = 4.0              # calls per second (token bucket refill)
BURST = 6.0             # bucket size
RECENT_S = 15.0         # the driver's state["calls"]: calls heard in the last 15 s ...
RECENT_N = 20           # ... but never more than the last 20
TEXT_MAX = 40
MAX_PER_TICK = 12       # calls read from one return value (the rest are ignored)

SIDES = ("left", "right", "centre", "both")      # both = one each side: go between
CORNER_MODS = ("tightens", "opens", "long", "dont_cut", "into", "over_crest")
JUMP_MODS = ("keep_straight", "flat", "lift")
JUMP_SIZES = ("small", "big", "huge")
SURFACES = ("tarmac", "gravel", "dirt", "snow", "mud", "verge", "snowbank")

# type -> (required fields, optional fields)
TYPES = {
    "corner": ("dir", "severity", "dist"), "hairpin": ("dir", "dist"), "uturn": ("dir", "dist"),
    "jump": ("dist", "size"), "crest": ("dist",), "narrows": ("dist",), "bumps": ("dist", "length"),
    "surface": ("dist", "to"), "obstacle": ("dist", "side"), "debris": ("dist", "side"),
    "keep": ("side", "dist"), "caution": ("dist", "level"), "flat": ("dist",), "brake": ("dist",),
    "finish": ("dist",), "drop": ("side", "dist"),
}
FORBIDDEN = ("throttle", "brake", "steer", "handbrake", "gear", "target_speed", "line", "recover")   # driving, not calling


def _num(v, lo, hi, nd=1):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    if not math.isfinite(f):
        return None
    return round(min(hi, max(lo, f)), nd)


def _clean_text(s):
    if not isinstance(s, str):
        return ""
    return "".join(ch for ch in s[:4 * TEXT_MAX] if ch.isprintable())[:TEXT_MAX]


def validate_call(raw):
    """-> (call dict or None, reason). Only known fields survive."""
    if not isinstance(raw, dict):
        return None, "a call must be a dict"
    ty = raw.get("type")
    if not isinstance(ty, str) or ty not in TYPES:                  # (an unhashable type would raise on the lookup)
        return None, "unknown call type %r" % (ty[:40] if isinstance(ty, str) else type(ty).__name__)
    c = {"type": ty}
    dist = _num(raw.get("dist"), -100.0, 1500.0)
    if dist is None:
        return None, "%s needs a numeric dist (metres ahead)" % ty
    c["dist"] = dist
    if ty in ("corner", "hairpin", "uturn"):
        if raw.get("dir") not in ("left", "right"):
            return None, "%s needs dir left|right" % ty
        c["dir"] = raw["dir"]
        if ty == "corner":
            sv = _num(raw.get("severity"), 1.0, 6.0, 2)
            if sv is None:
                return None, "corner needs a severity 1..6 (1 = tightest)"
            c["severity"] = sv
            mods = [m for m in (raw.get("mods") or []) if m in CORNER_MODS] if isinstance(raw.get("mods"), (list, tuple)) else []
            if mods:
                c["mods"] = list(dict.fromkeys(mods))[:4]
        ln = _num(raw.get("length"), 0.0, 400.0, 0)
        if ln is not None and ty != "uturn":
            c["length"] = ln
    elif ty == "jump":
        sz = raw.get("size", "small")
        c["size"] = sz if sz in JUMP_SIZES else "small"
        mods = [m for m in (raw.get("mods") or []) if m in JUMP_MODS] if isinstance(raw.get("mods"), (list, tuple)) else []
        if mods:
            c["mods"] = list(dict.fromkeys(mods))[:3]
    elif ty == "bumps":
        c["length"] = _num(raw.get("length"), 0.0, 400.0, 0) or 40.0
    elif ty == "surface":
        if raw.get("to") not in SURFACES:
            return None, "surface needs to: one of %s" % "/".join(SURFACES)
        c["to"] = raw["to"]
    elif ty in ("obstacle", "debris"):
        c["side"] = raw["side"] if raw.get("side") in SIDES else "centre"
        ln = _num(raw.get("length"), 0.0, 200.0, 0)            # a group of them: how far along the road it goes on
        if ln:
            c["length"] = ln
    elif ty == "keep":
        if raw.get("side") not in ("left", "right", "middle"):
            return None, "keep needs side left|right|middle"
        c["side"] = raw["side"]
        ln = _num(raw.get("length"), 0.0, 600.0, 0)
        if ln is not None:
            c["length"] = ln
    elif ty == "drop":
        c["side"] = raw["side"] if raw.get("side") in ("left", "right", "both") else "both"
        ln = _num(raw.get("length"), 0.0, 600.0, 0)
        if ln is not None:
            c["length"] = ln
    elif ty == "caution":
        c["level"] = int(_num(raw.get("level"), 1, 3, 0) or 1)
    elif ty in ("flat", "narrows"):
        ln = _num(raw.get("length"), 0.0, 600.0, 0)
        if ln is not None:
            c["length"] = ln
    if ty in ("jump", "crest", "bumps", "narrows"):     # how hard to take it: 1 (gentle) .. 6 (flat out)
        pc = _num(raw.get("pace"), 1, 6, 0)
        if pc is not None:
            c["pace"] = int(pc)
    if raw.get("text") is not None:
        c["text"] = _clean_text(raw["text"])
    return c, None


def label(c):
    """a short readable form of a call, for the viewer"""
    if c.get("text"):
        return c["text"]
    ty = c["type"]
    if ty == "corner":
        s = "%d %s" % (int(round(c["severity"])), c["dir"])
        return s + "".join(" " + m.replace("_", " ") for m in c.get("mods", []))
    if ty in ("hairpin", "uturn"):
        return "%s %s" % (ty, c["dir"])
    if ty == "jump":
        return "%s jump" % c["size"] + "".join(" " + m.replace("_", " ") for m in c.get("mods", []))
    if ty in ("obstacle", "debris"):
        return "%s %s" % (ty, c["side"])
    if ty == "keep":
        return "keep " + c["side"]
    if ty == "drop":
        return "drop " + c["side"]
    if ty == "surface":
        return "onto " + c["to"]
    if ty == "caution":
        return "caution" + " !" * c["level"]
    if ty == "bumps":
        return "bumps"
    return ty


class Radio:
    """one car's link: technician -> driver (calls) and driver -> technician (say)"""
    def __init__(self):
        self.tokens = BURST
        self.last_t = None
        self.pending = collections.deque()          # (deliver_at, call)
        self.heard = collections.deque(maxlen=60)   # delivered calls, oldest first (each with "rx": sim time heard)
        self.seq = 0
        self.dropped = 0                            # calls lost to the rate limit (total)
        self.dropped_last = 0                       # ... in the technician's most recent turn
        self.rejected = 0
        self.said = collections.deque(maxlen=4)     # what the driver told the technician: (t, text)
        self.warned = set()

    def refill(self, t):
        if self.last_t is not None and t > self.last_t:
            self.tokens = min(BURST, self.tokens + (t - self.last_t) * RATE)
        self.last_t = t if self.last_t is None else max(self.last_t, t)

    def send(self, calls, t, odo):
        """a technician turn at sim time t; the driver's odometer reads odo. Returns (accepted, [warnings])"""
        self.refill(t)
        warns = []
        self.dropped_last = 0
        if not isinstance(calls, (list, tuple)):
            return 0, ["calls must be a list"]
        n = 0
        for raw in calls[:MAX_PER_TICK]:
            c, why = validate_call(raw)
            if c is None:
                self.rejected += 1
                if why not in self.warned and len(self.warned) < 20:
                    self.warned.add(why)
                    warns.append(why)
                continue
            if self.tokens < 1.0:
                self.dropped += 1
                self.dropped_last += 1
                continue
            self.tokens -= 1.0
            self.seq += 1
            c.update(id=self.seq, t=round(t, 2), odo=round(odo, 1))
            self.pending.append((t + LATENCY, c))
            n += 1
        return n, warns

    def deliver(self, t):
        while self.pending and self.pending[0][0] <= t + 1e-9:
            _, c = self.pending.popleft()
            c = dict(c, rx=round(t, 2))
            self.heard.append(c)

    def recent(self, t):
        """the calls the driver has heard in the last 15 s, at most 20 (each with "at": the odometer reading it refers to)"""
        out = [dict(c, at=round(c["odo"] + c["dist"], 1)) for c in self.heard if t - c["rx"] <= RECENT_S]
        return out[-RECENT_N:]

    def say(self, text, t):
        if isinstance(text, str) and text.strip():
            self.said.append((round(t, 2), _clean_text(text)))

    def info(self, t):
        """the technician's view of its own radio"""
        return {"tokens": round(self.tokens, 2), "rate": RATE, "burst": BURST, "latency": LATENCY,
                "dropped": self.dropped_last, "dropped_total": self.dropped, "rejected_total": self.rejected,
                "sent_total": self.seq, "driver_said": self.said[-1][1] if self.said else None,
                "driver_said_t": self.said[-1][0] if self.said else None,
                "driver_said_recent": [{"t": a, "text": b} for a, b in self.said],
                "last_calls": [{k: c[k] for k in ("id", "t", "type", "dist") if k in c} for c in list(self.heard)[-5:]]}
