"""PITWALL pit garage customisation: how a team's garage looks in the 3-D pit lane (static/js/three/pitlane.js setGarage).

    garage = {"main":    "#rrggbb"   building / wall colour (default dark grey)
              "accent":  "#rrggbb"   team accent: fascia, door posts, box outline, flags, trolley tops (default: the slot's colour)
              "floor":   "#rrggbb"   floor colour
              "variant": 0..VARIANTS-1   interior layout (absent / null = the garage's own, picked by box number)
              "banner":  str, <= MAX_BANNER chars   text on the back-wall banner and the facade board}
Every field is optional.  Stored in the account record (accounts.json: "garage" plus "gv", a short version tag the live feed carries
as the car's `gar` key); served publicly as /api/garage/<user>.json.  stdlib only.
"""
import re

VARIANTS = 8                        # keep in step with PIT_VARIANTS in static/js/three/pitlane.js
MAX_BANNER = 18
MIN_GAP = 3.0                       # seconds between two saves by one user
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
COLOR_KEYS = ("main", "accent", "floor")
_STRIP = re.compile(r"[\x00-\x1f\x7f<>&\"'`\\]")   # control characters and markup / quoting characters never survive in the banner


class GarageError(ValueError):
    """Not a valid garage; str(e) is safe to show to the player."""


def clean_banner(s):
    return " ".join(_STRIP.sub("", s).split())


def validate(g):
    """The normalised garage (only the fields that were set, colours lower-case) or GarageError."""
    if not isinstance(g, dict):
        raise GarageError("send the garage as a JSON object")
    out = {}
    for k in COLOR_KEYS:
        v = g.get(k)
        if v is None:
            continue
        if not isinstance(v, str) or not COLOR_RE.match(v):
            raise GarageError("%s must be a colour like #1a2b3c" % k)
        out[k] = v.lower()
    v = g.get("variant")
    if v is not None:
        if isinstance(v, bool) or not isinstance(v, int) or not 0 <= v < VARIANTS:
            raise GarageError("variant must be a whole number from 0 to %d" % (VARIANTS - 1))
        out["variant"] = v
    b = g.get("banner")
    if b is not None:
        if not isinstance(b, str):
            raise GarageError("banner must be text")
        if len(b) > 200:
            raise GarageError("banner text is too long (%d characters at most)" % MAX_BANNER)
        b = clean_banner(b)
        if len(b) > MAX_BANNER:
            raise GarageError("banner text is too long (%d characters at most)" % MAX_BANNER)
        if b:
            out["banner"] = b
    return out


def rate_ok(last, user, now):
    """True (and note the time) when `user` may save; `last` is the caller's {user: time} dict."""
    if now - last.get(user, 0) < MIN_GAP:
        return False
    last[user] = now
    return True
