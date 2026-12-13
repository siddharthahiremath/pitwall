"""PITWALL Rally liveries: a player's decals for their rally car, stored as one small JSON file and one atlas image.

Self-contained on purpose (stdlib only, no imports from the servers): the routes call these functions and nothing else.

A livery is
    doc   = {"v": 1, "decals": [decal, ...]}                       (at most MAX_DECALS, drawn in list order, last on top)
    decal = {"p": [x, y, z]      centre of the projector on the car body, car frame (metres: +X forward, +Y left, +Z up)
             "n": [x, y, z]      outward surface normal at the centre (unit length; the projector looks along -n)
             "r": roll           radians, rotation of the picture about n
             "w": width, "h": height     metres on the body
             "d": depth          half-depth of the projector box in metres: how far off the plane a surface still gets paint
             "o": opacity        0..1
             "f": 0|1            flip the picture left-right
             "m": 0|1            also paint the mirror image on the other side of the car (y -> -y, readable from there)
             "a": [u0, v0, u1, v1]    this decal's rectangle in the atlas, 0..1, origin top-left}
and one atlas image (PNG, JPEG or WebP, each side <= MAX_SIDE, <= MAX_IMAGE bytes) that every decal's "a" points into.

Files, under root/<user>.json (the document plus {"rev", "ctype", "sha", "size"}) and root/<user>.atlas (the image bytes).
"rev" is a millisecond timestamp that only ever grows, so a URL that carries it can be cached forever.

Car parts (body kit and rims) live beside it in root/<user>.parts.json: {"v": 1, "rev": ..., "parts": {key: option id, ...}}, validated
against PART_OPTIONS below (the same lists as static/rally/parts.js and rims.js). They have their own revision and no image.
"""
import base64
import hashlib
import json
import math
import os
import re
import struct
import threading
import time
import zlib

MAX_DECALS = 12
MAX_SIDE = 2048                 # atlas width/height limit
MAX_IMAGE = 1_500_000           # atlas bytes
MAX_BODY = 2_300_000            # a whole POST body (base64 of MAX_IMAGE is ~2.0 MB)
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,15}$")       # the accounts' own username rule (server.py NAME_RE)
MIN_GAP = 2.0                   # seconds between two saves by one user
MAX_PER_HOUR = 40
PNG_SIG = b"\x89PNG\r\n\x1a\n"

_LOCK = threading.Lock()
_CACHE = {}                     # (root, user) -> (mtime_ns, size, meta)

# what a player may put on the car: key -> the allowed ids (the first is stock). Keep in step with static/rally/parts.js (CATALOG) and rims.js.
PART_OPTIONS = {
    "bumper_f": ("stock", "splitter", "bullbar", "skid"),
    "bumper_r": ("stock", "diffuser", "guard"),
    "wing": ("stock", "none", "ducktail", "rally", "gt", "biplane"),
    "hood": ("stock", "vented", "scoop", "ram"),
    "skirts": ("none", "sport", "rally"),
    "flares": ("stock", "wide", "riveted"),
    "mirrors": ("stock", "aero", "slim", "none"),
    "roof": ("none", "scoop", "vent", "pod", "rack"),
    "mudflaps": ("none", "flaps", "wide"),
    "exhaust": ("none", "single", "dual", "quad"),
    "headlights": ("stock", "twin", "led", "proj", "taped"),
    "taillights": ("stock", "bar", "round", "blades", "smoked"),
    "rim": ("stock", "multi", "five", "split", "rally", "turbo"),
    "tyre": ("stock", "red", "yellow", "white"),
}
RIMC_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

LIMITS = {"p": (-3.0, 3.0), "r": (-7.0, 7.0), "w": (0.02, 4.0), "h": (0.02, 4.0), "d": (0.02, 1.0), "o": (0.0, 1.0)}


class LiveryError(ValueError):
    """A request that is not a valid livery; str(e) is safe to show to the player."""


def valid_user(name):
    return isinstance(name, str) and NAME_RE.match(name) is not None


def _num(v, what):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        raise LiveryError("%s must be a number" % what)
    v = float(v)
    if not math.isfinite(v):
        raise LiveryError("%s must be a finite number" % what)
    return v


def _vec(v, n, what):
    if not isinstance(v, (list, tuple)) or len(v) != n:
        raise LiveryError("%s must be a list of %d numbers" % (what, n))
    return [_num(x, what) for x in v]


def _clamp(v, lo, hi):
    return lo if v < lo else hi if v > hi else v


def _flag(v, what):
    if v in (0, 1, True, False):
        return 1 if v else 0
    raise LiveryError("%s must be 0 or 1" % what)


def validate_decals(decals):
    """-> a clean list of decals (numbers clamped to sane ranges, rounded); raises LiveryError."""
    if not isinstance(decals, list):
        raise LiveryError("decals must be a list")
    if len(decals) > MAX_DECALS:
        raise LiveryError("at most %d decals" % MAX_DECALS)
    out = []
    for i, d in enumerate(decals):
        if not isinstance(d, dict):
            raise LiveryError("decal %d is not an object" % (i + 1))
        p = [round(_clamp(x, *LIMITS["p"]), 4) for x in _vec(d.get("p"), 3, "p")]
        n = _vec(d.get("n"), 3, "n")
        ln = math.sqrt(sum(x * x for x in n))
        if ln < 0.5 or ln > 2.0:
            raise LiveryError("n must be a unit vector")
        n = [round(x / ln, 5) for x in n]
        cl = {k: round(_clamp(_num(d.get(k), k), *LIMITS[k]), 4) for k in ("r", "w", "h", "d", "o")}
        a = _vec(d.get("a"), 4, "a")
        if not all(0.0 <= x <= 1.0 for x in a) or a[2] - a[0] < 1e-4 or a[3] - a[1] < 1e-4:
            raise LiveryError("a must be a rectangle inside the atlas")
        out.append({"p": p, "n": n, "r": cl["r"], "w": cl["w"], "h": cl["h"], "d": cl["d"], "o": cl["o"],
                    "f": _flag(d.get("f", 0), "f"), "m": _flag(d.get("m", 0), "m"), "a": [round(x, 6) for x in a]})
    return out


# ---------------------------------------------------------------- car parts
def validate_parts(parts):
    """-> a clean {key: id, ..., "rimc": "#rrggbb" or ""} with every key present; raises LiveryError for an unknown key or id."""
    if not isinstance(parts, dict):
        raise LiveryError("parts must be an object")
    out = {}
    for k, v in parts.items():
        if k != "rimc" and k not in PART_OPTIONS:
            raise LiveryError("unknown part: %s" % str(k)[:24])
    for k, ids in PART_OPTIONS.items():
        v = parts.get(k, ids[0])
        if v not in ids:
            raise LiveryError("%s: unknown option" % k)
        out[k] = v
    rc = parts.get("rimc", "")
    if rc in (None, ""):
        rc = ""
    elif not isinstance(rc, str) or not RIMC_RE.match(rc):
        raise LiveryError("rimc must be a colour like #c9ced6")
    out["rimc"] = rc.lower()
    return out


def is_stock(parts):
    return all(parts[k] == ids[0] for k, ids in PART_OPTIONS.items()) and not parts["rimc"]


def _parts_path(root, user):
    if not valid_user(user):
        raise LiveryError("bad user name")
    return os.path.join(root, user + ".parts.json")


def save_parts(root, user, parts):
    """Store validated parts (validate_parts); returns the new revision, or 0 when they are all stock (nothing is kept then)."""
    fp = _parts_path(root, user)
    parts = validate_parts(parts)
    os.makedirs(root, exist_ok=True)
    if is_stock(parts):
        clear_parts(root, user)
        return 0
    with _LOCK:
        old = load_parts(root, user)
        rev = max(int(time.time() * 1000), (old["rev"] + 1) if old else 0)
        _write(fp, json.dumps({"v": 1, "rev": rev, "parts": parts}, separators=(",", ":")).encode())
        _CACHE.pop((root, user + ".parts"), None)
    return rev


def load_parts(root, user):
    """-> {"v", "rev", "parts"} or None"""
    if not valid_user(user):
        return None
    fp = os.path.join(root, user + ".parts.json")
    try:
        st = os.stat(fp)
    except OSError:
        return None
    key = (root, user + ".parts")
    hit = _CACHE.get(key)
    if hit and hit[0] == st.st_mtime_ns and hit[1] == st.st_size:
        return hit[2]
    try:
        with open(fp, "rb") as f:
            doc = json.loads(f.read())
        doc["parts"] = validate_parts(doc["parts"])          # (a hand-edited file never reaches viewers unvalidated)
        if not isinstance(doc.get("rev"), int):
            return None
    except (OSError, ValueError, KeyError, TypeError, LiveryError):
        return None
    _CACHE[key] = (st.st_mtime_ns, st.st_size, doc)
    return doc


def clear_parts(root, user):
    """Remove a player's parts; True if there were some."""
    fp = _parts_path(root, user)
    with _LOCK:
        try:
            os.remove(fp)
            had = True
        except OSError:
            had = False
        _CACHE.pop((root, user + ".parts"), None)
    return had


def parts_revs(root):
    """-> {user: {"rev": n, ...parts}} for every player with parts: small enough to ride along in the livery revs poll."""
    out = {}
    try:
        names = os.listdir(root)
    except OSError:
        return out
    for fn in names:
        if fn.endswith(".parts.json"):
            d = load_parts(root, fn[:-11])
            if d:
                out[fn[:-11]] = dict(d["parts"], rev=d["rev"])
    return out


# ---------------------------------------------------------------- image checks (magic bytes AND header)
def _png(raw):
    """-> (w, h, clean bytes). Checks every chunk's CRC and keeps only the image chunks (no text/EXIF/profile)."""
    i, keep, hdr, end, idat = 8, [], None, False, 0
    while i + 12 <= len(raw):
        n, typ = struct.unpack(">I4s", raw[i:i + 8])
        if i + 12 + n > len(raw):
            raise LiveryError("truncated PNG")
        body = raw[i + 8:i + 8 + n]
        if zlib.crc32(typ + body) & 0xFFFFFFFF != struct.unpack(">I", raw[i + 8 + n:i + 12 + n])[0]:
            raise LiveryError("corrupt PNG (bad checksum)")
        chunk = raw[i:i + 12 + n]
        i += 12 + n
        if hdr is None and typ != b"IHDR":
            raise LiveryError("corrupt PNG (no header)")
        if typ == b"IHDR":
            if hdr is not None or n != 13:
                raise LiveryError("corrupt PNG header")
            hdr = struct.unpack(">IIBBBBB", body)
        elif typ == b"IDAT":
            idat += 1
        elif typ == b"IEND":
            keep.append(chunk)
            end = True
            break
        elif typ not in (b"PLTE", b"tRNS"):
            if not typ[0] & 0x20:
                raise LiveryError("unsupported PNG")
            continue                                # ancillary: dropped
        keep.append(chunk)
    if not end or not idat or hdr is None:
        raise LiveryError("truncated PNG")
    w, h, depth, ctype, comp, filt, inter = hdr
    if ctype not in (0, 2, 3, 4, 6) or comp or filt or inter > 1 or depth not in (1, 2, 4, 8, 16):
        raise LiveryError("unsupported PNG")
    return w, h, PNG_SIG + b"".join(keep)


def _jpeg(raw):
    """-> (w, h). Walks the marker segments up to the start-of-frame header."""
    if raw[:3] != b"\xff\xd8\xff" or b"\xff\xd9" not in raw[-64:]:
        raise LiveryError("corrupt JPEG")
    i = 2
    while i + 4 <= len(raw):
        if raw[i] != 0xFF:
            raise LiveryError("corrupt JPEG")
        m = raw[i + 1]
        if m == 0xFF:
            i += 1
            continue
        if m in (0x01, 0xD8) or 0xD0 <= m <= 0xD7:
            i += 2
            continue
        n = struct.unpack(">H", raw[i + 2:i + 4])[0]
        if n < 2 or i + 2 + n > len(raw):
            raise LiveryError("corrupt JPEG")
        if m in (0xC0, 0xC1, 0xC2):                  # baseline / extended / progressive, Huffman
            if n < 8:
                raise LiveryError("corrupt JPEG")
            _p, h, w = struct.unpack(">BHH", raw[i + 4:i + 9])
            return w, h
        if m in (0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
            raise LiveryError("unsupported JPEG")
        if m == 0xDA:
            break
        i += 2 + n
    raise LiveryError("corrupt JPEG (no frame header)")


def _webp(raw):
    """-> (w, h). RIFF container with a VP8 (lossy), VP8L (lossless) or VP8X (extended) first chunk."""
    if len(raw) < 30 or raw[:4] != b"RIFF" or raw[8:12] != b"WEBP":
        raise LiveryError("corrupt WebP")
    if struct.unpack("<I", raw[4:8])[0] + 8 > len(raw) + 1:
        raise LiveryError("truncated WebP")
    kind = raw[12:16]
    if kind == b"VP8 ":
        if raw[23:26] != b"\x9d\x01\x2a":
            raise LiveryError("corrupt WebP")
        w, h = struct.unpack("<HH", raw[26:30])
        return w & 0x3FFF, h & 0x3FFF
    if kind == b"VP8L":
        if raw[20] != 0x2F:
            raise LiveryError("corrupt WebP")
        b = struct.unpack("<I", raw[21:25])[0]
        return (b & 0x3FFF) + 1, ((b >> 14) & 0x3FFF) + 1
    if kind == b"VP8X":
        return int.from_bytes(raw[24:27], "little") + 1, int.from_bytes(raw[27:30], "little") + 1
    raise LiveryError("unsupported WebP")


def inspect_image(raw):
    """-> (content_type, width, height, bytes to store). Raises LiveryError for anything that is not a sane
    PNG / JPEG / WebP of at most MAX_SIDE x MAX_SIDE and MAX_IMAGE bytes (SVG and everything else is refused)."""
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise LiveryError("no image")
    raw = bytes(raw)
    if len(raw) > MAX_IMAGE:
        raise LiveryError("image too large (%.1f MB max)" % (MAX_IMAGE / 1e6))
    if raw[:8] == PNG_SIG:
        ctype = "image/png"
        w, h, raw = _png(raw)
    elif raw[:3] == b"\xff\xd8\xff":
        ctype = "image/jpeg"
        w, h = _jpeg(raw)
    elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        ctype = "image/webp"
        w, h = _webp(raw)
    else:
        raise LiveryError("the image must be a PNG, JPEG or WebP file")
    if not (1 <= w <= MAX_SIDE and 1 <= h <= MAX_SIDE):
        raise LiveryError("the image is %d x %d pixels; the most is %d x %d" % (w, h, MAX_SIDE, MAX_SIDE))
    return ctype, w, h, raw


def parse_request(body):
    """The JSON a player POSTs -> (decals, ctype, image bytes). body = the parsed JSON object:
    {"decals": [...], "atlas": "<base64 image>"}. Raises LiveryError."""
    if not isinstance(body, dict):
        raise LiveryError("send a JSON object")
    decals = validate_decals(body.get("decals"))
    if not decals:
        raise LiveryError("a livery needs at least one decal (send {\"clear\": true} to remove it)")
    b64 = body.get("atlas")
    if not isinstance(b64, str) or len(b64) > MAX_IMAGE * 4 // 3 + 16:
        raise LiveryError("atlas must be a base64 image (%.1f MB max)" % (MAX_IMAGE / 1e6))
    try:
        raw = base64.b64decode(b64.split(",", 1)[-1] if b64.startswith("data:") else b64, validate=True)
    except Exception:
        raise LiveryError("atlas is not valid base64")
    ctype, _w, _h, raw = inspect_image(raw)
    return decals, ctype, raw


# ---------------------------------------------------------------- storage
def _paths(root, user):
    if not valid_user(user):
        raise LiveryError("bad user name")
    return os.path.join(root, user + ".json"), os.path.join(root, user + ".atlas")


def _write(fp, data):
    tmp = "%s.%d.tmp" % (fp, threading.get_ident())
    with open(tmp, "wb") as f:
        f.write(data)
    os.replace(tmp, fp)


def save(root, user, decals, ctype, image):
    """Store a validated livery (see parse_request); returns the new revision."""
    jp, ap = _paths(root, user)
    os.makedirs(root, exist_ok=True)
    with _LOCK:
        old = load_meta(root, user)
        rev = max(int(time.time() * 1000), (old["rev"] + 1) if old else 0)
        meta = {"v": 1, "rev": rev, "ctype": ctype, "sha": hashlib.sha256(image).hexdigest()[:16], "size": len(image),
                "decals": decals}
        _write(ap, image)                       # the image first: a reader that sees the new JSON always finds its image
        _write(jp, json.dumps(meta, separators=(",", ":")).encode())
        _CACHE.pop((root, user), None)
    return rev


def load_meta(root, user):
    """-> the stored document {"v", "rev", "ctype", "sha", "size", "decals"} or None."""
    if not valid_user(user):
        return None
    jp = os.path.join(root, user + ".json")
    try:
        st = os.stat(jp)
    except OSError:
        return None
    key = (root, user)
    hit = _CACHE.get(key)
    if hit and hit[0] == st.st_mtime_ns and hit[1] == st.st_size:
        return hit[2]
    try:
        with open(jp, "rb") as f:
            meta = json.loads(f.read())
    except (OSError, ValueError):
        return None
    if not isinstance(meta, dict) or not isinstance(meta.get("rev"), int):
        return None
    _CACHE[key] = (st.st_mtime_ns, st.st_size, meta)
    return meta


def load_atlas(root, user):
    """-> (content_type, bytes, rev) or None. The type comes from what inspect_image found when it was saved."""
    meta = load_meta(root, user)
    if not meta or meta.get("ctype") not in ("image/png", "image/jpeg", "image/webp"):
        return None
    try:
        with open(os.path.join(root, user + ".atlas"), "rb") as f:
            raw = f.read()
    except OSError:
        return None
    return meta["ctype"], raw, meta["rev"]


def clear(root, user):
    """Remove a livery; True if there was one."""
    jp, ap = _paths(root, user)
    had = False
    with _LOCK:
        for fp in (jp, ap):
            try:
                os.remove(fp)
                had = True
            except OSError:
                pass
        _CACHE.pop((root, user), None)
    return had


def revs(root):
    """-> {user: rev} for every stored livery: the small map viewers poll to learn that a livery changed."""
    out = {}
    try:
        names = os.listdir(root)
    except OSError:
        return out
    for fn in names:
        if fn.endswith(".json") and not fn.endswith(".parts.json"):
            m = load_meta(root, fn[:-5])
            if m:
                out[fn[:-5]] = m["rev"]
    return out


def public_doc(meta):
    """what GET /api/rally/livery?user=NAME returns"""
    return {"v": 1, "rev": meta["rev"], "decals": meta["decals"]}


def rate_ok(state, user, now=None):
    """state: a dict the caller keeps ({} to start). True if this user may save now (and records the save)."""
    now = time.time() if now is None else now
    hist = [t for t in state.get(user, []) if now - t < 3600]
    if hist and now - hist[-1] < MIN_GAP:
        state[user] = hist
        return False
    if len(hist) >= MAX_PER_HOUR:
        state[user] = hist
        return False
    hist.append(now)
    state[user] = hist
    return True
