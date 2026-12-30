"""PITWALL Grand Prix livery designs: the editable source of a baked livery PNG.

The livery designer (static/livery.html, static/js/livery_gp.js) works like the rally designer: pictures, shapes and text are
DECALS projected onto the 3-D car. On Save it bakes the car's paint plus every decal into the usual 1024 x 1024 livery PNG
(POST /api/my/livery, see server.py clean_png), which is all the race and every viewer ever load. So that a player can reopen
the designer and keep editing, the design that made the PNG is stored beside it as one small JSON file, validated here
(stdlib only; the routes call nothing else).

    design = {"v": 2,
              "base":   {"mode": "team" | "solid", "c": "#rrggbb"}                      body paint (team = leave the team colours showing)
              "pat":    {"k": PATTERNS, "c": "#rrggbb", "c2": "#rrggbb", "a": 0.1..1}   one big pattern over the paint
              "images": [image, ...]     one entry per decal at most, including up to MAX_IMAGES imported pictures
              "decals": [decal, ...]     at most MAX_DECALS, drawn in list order, last on top}
    image  = {"k": "img",   "d": data URL of a small PNG / WebP / JPEG (<= MAX_IMG_CHARS), "name": label}
           | {"k": "shape", "s": SHAPES key, "c": "#rrggbb", "name": label}
           | {"k": "text",  "s": the text (<= MAX_TEXT chars), "fo": FONTS key, "c": "#rrggbb", "name": label}
    decal  = {"i": index into images
              "p": [x, y, z]   centre of the projector on the car, the NOVA car frame (metres: +X forward, +Y up, +Z to the car's right)
              "n": [x, y, z]   outward surface normal there (the projector looks along -n)
              "r": roll, radians, turning the picture about n;  "w": width, "h": height, metres on the body
              "d": half-depth of the projector box, metres: how far off the plane a surface still gets paint
              "o": opacity 0..1;  "f": 0|1 flip left-right;  "m": 0|1 also paint the mirror image on the other side (z -> -z)}

Stored as <root>/<user>.design.json = the design plus {"rev": ms timestamp that only grows, "liv": version tag of the livery PNG
it was saved with}. If the player later uploads a raw PNG the tags differ and the designer says the design is out of date.
"""
import base64
import json
import math
import os
import re
import time

MAX_DECALS = 24
MAX_IMAGES = 8
MAX_TEXT = 24
MAX_IMG_CHARS = 100_000
MAX_IMG_TOTAL = 500_000
MAX_BODY = 700_000                  # a whole POST body
MIN_GAP = 3.0                       # seconds between two saves by one user
MAX_PER_HOUR = 60

SHAPES = ("rect", "round", "circle", "ring", "tri", "chevron", "diamond", "star", "bolt", "cross", "wave")
PATTERNS = ("none", "stripe", "twin", "band", "fade", "nose", "diag")
FONTS = ("display", "sans", "condensed", "mono", "serif", "script")
COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
IMG_RE = re.compile(r"^data:image/(png|webp|jpeg);base64,([A-Za-z0-9+/]+={0,2})$")
LIMITS = {"w": (0.02, 6.0), "h": (0.02, 6.0), "d": (0.02, 1.5), "o": (0.0, 1.0)}


class DesignError(ValueError):
    """Not a valid design; str(e) is safe to show to the player."""


def _num(v, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise DesignError("%s must be a number" % what)
    return float(v)


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def _vec(v, what):
    if not isinstance(v, (list, tuple)) or len(v) != 3:
        raise DesignError("%s must be a list of 3 numbers" % what)
    return [_num(x, what) for x in v]


def _color(v, what, default=None):
    if v is None and default is not None:
        return default
    if not isinstance(v, str) or not COLOR_RE.match(v):
        raise DesignError("%s must be a colour like #c8102e" % what)
    return v.lower()


def _flag(v):
    return 1 if v in (1, True) else 0


def _label(v, default):
    s = "".join(ch for ch in str(v if v is not None else "") if ch.isprintable()).strip()[:24]
    return s or default


def _image(d):
    m = IMG_RE.match(d) if isinstance(d, str) and len(d) <= MAX_IMG_CHARS else None
    if not m:
        raise DesignError("a picture must be a small PNG, WebP or JPEG (up to %d KB)" % (MAX_IMG_CHARS // 1000))
    try:
        raw = base64.b64decode(m.group(2), validate=True)
    except ValueError:
        raise DesignError("picture is not valid base64")
    kind = m.group(1)
    ok = (raw[:8] == b"\x89PNG\r\n\x1a\n" if kind == "png" else raw[:4] == b"RIFF" and raw[8:12] == b"WEBP" if kind == "webp" else raw[:2] == b"\xff\xd8")
    if not ok:
        raise DesignError("picture does not look like a %s" % kind.upper())
    return d


def _clean_image(i, im):
    if not isinstance(im, dict):
        raise DesignError("image %d is not an object" % (i + 1))
    k = im.get("k")
    if k == "img":
        return {"k": "img", "d": _image(im.get("d")), "name": _label(im.get("name"), "Image")}
    if k == "shape":
        if im.get("s") not in SHAPES:
            raise DesignError("image %d: unknown shape" % (i + 1))
        return {"k": "shape", "s": im["s"], "c": _color(im.get("c"), "shape colour", "#ffffff"), "name": _label(im.get("name"), "Shape")}
    if k == "text":
        s = im.get("s")
        if not isinstance(s, str):
            raise DesignError("image %d: text is missing" % (i + 1))
        s = "".join(ch for ch in s if ch.isprintable())[:MAX_TEXT]
        if not s.strip():
            raise DesignError("image %d: text is empty" % (i + 1))
        fo = im.get("fo", "display")
        if fo not in FONTS:
            raise DesignError("image %d: unknown font" % (i + 1))
        return {"k": "text", "s": s, "fo": fo, "c": _color(im.get("c"), "text colour", "#ffffff"), "name": _label(im.get("name"), s)}
    raise DesignError("image %d: unknown kind" % (i + 1))


def validate(doc):
    """-> a clean design (numbers clamped and rounded, unknown keys dropped); raises DesignError."""
    if not isinstance(doc, dict):
        raise DesignError("a design is a JSON object")
    base = doc.get("base") if isinstance(doc.get("base"), dict) else {}
    mode = base.get("mode", "team")
    if mode not in ("team", "solid"):
        raise DesignError("base.mode must be team or solid")
    out = {"v": 2, "base": {"mode": mode, "c": _color(base.get("c"), "base colour", "#c8ccd2")}}
    pat = doc.get("pat") if isinstance(doc.get("pat"), dict) else {}
    k = pat.get("k", "none")
    if k not in PATTERNS:
        raise DesignError("unknown pattern")
    out["pat"] = {"k": k, "c": _color(pat.get("c"), "pattern colour", "#ffffff"), "c2": _color(pat.get("c2"), "pattern colour", "#111111"),
                  "a": round(_clamp(_num(pat.get("a", 0.5), "pattern size"), 0.1, 1.0), 3)}
    images, decals = doc.get("images", []), doc.get("decals", [])
    if not isinstance(images, list) or not isinstance(decals, list):
        raise DesignError("images and decals must be lists")
    # Shapes and text have editable entries of their own, but carry no picture data.
    if len(images) > MAX_DECALS:
        raise DesignError("at most %d image entries" % MAX_DECALS)
    if sum(isinstance(im, dict) and im.get("k") == "img" for im in images) > MAX_IMAGES:
        raise DesignError("at most %d different pictures" % MAX_IMAGES)
    if len(decals) > MAX_DECALS:
        raise DesignError("at most %d decals" % MAX_DECALS)
    out["images"] = [_clean_image(i, im) for i, im in enumerate(images)]
    if sum(len(im.get("d", "")) for im in out["images"]) > MAX_IMG_TOTAL:
        raise DesignError("the pictures are too big together: use smaller or simpler ones")
    items = []
    for j, d in enumerate(decals):
        if not isinstance(d, dict):
            raise DesignError("decal %d is not an object" % (j + 1))
        i = d.get("i")
        if isinstance(i, bool) or not isinstance(i, int) or not 0 <= i < len(images):
            raise DesignError("decal %d: it must show one of the pictures" % (j + 1))
        p = [round(_clamp(x, -6.0, 6.0), 4) for x in _vec(d.get("p"), "p")]
        n = _vec(d.get("n"), "n")
        ln = math.sqrt(sum(x * x for x in n))
        if ln < 0.5 or ln > 2.0:
            raise DesignError("n must be a unit vector")
        c = {"i": i, "p": p, "n": [round(x / ln, 5) for x in n], "r": round(_clamp(_num(d.get("r", 0.0), "r"), -7.0, 7.0), 4)}
        for key, (lo, hi) in LIMITS.items():
            c[key] = round(_clamp(_num(d.get(key, 1.0 if key == "o" else 0.3), key), lo, hi), 4)
        c["f"], c["m"] = _flag(d.get("f")), _flag(d.get("m"))
        items.append(c)
    out["decals"] = items
    return out


# ---------------------------------------------------------------- storage
def path(root, user):
    return os.path.join(root, user + ".design.json")


def save(root, user, design, liv_ver):
    """Write the (already validated) design; -> its revision."""
    os.makedirs(root, exist_ok=True)
    fp = path(root, user)
    rev = int(time.time() * 1000)
    try:
        with open(fp, "r", encoding="utf-8") as f:
            rev = max(rev, int(json.load(f).get("rev", 0)) + 1)
    except (OSError, ValueError, TypeError):
        pass
    with open(fp + ".tmp", "w", encoding="utf-8") as f:
        json.dump(dict(design, rev=rev, liv=liv_ver), f, separators=(",", ":"))
    os.replace(fp + ".tmp", fp)
    return rev


def load(root, user):
    """-> the stored record (the design plus "rev" and "liv") or None."""
    try:
        with open(path(root, user), "r", encoding="utf-8") as f:
            rec = json.load(f)
        return rec if isinstance(rec, dict) else None
    except (OSError, ValueError):
        return None


def clear(root, user):
    """-> True if there was a design."""
    try:
        os.remove(path(root, user))
        return True
    except OSError:
        return False


def rate_ok(state, user, now=None):
    """state: a dict the caller keeps. True if this user may save now (and records the save)."""
    now = time.time() if now is None else now
    hist = [t for t in state.get(user, []) if now - t < 3600]
    if (hist and now - hist[-1] < MIN_GAP) or len(hist) >= MAX_PER_HOUR:
        state[user] = hist
        return False
    hist.append(now)
    state[user] = hist
    return True
