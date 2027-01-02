#!/usr/bin/env python3
"""PITWALL — a bot racing sim. Each account gets one car, driven by the Python script they upload.

Run:  python3 manage.py init      (creates accounts, once)
      python3 server.py           then open http://localhost:8765
"""
import base64
import collections
import functools
import gzip
import hashlib
import hmac
import json
import math
import secrets
import os
import shutil
import queue
import random
import re
import select
import socket
import signal
import struct
import subprocess
import sys
import threading
import time
import traceback
import zlib
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
ThreadingHTTPServer.request_queue_size = 128   # the default backlog of 5 refuses connections when a page loads its ~40 modules at once
from urllib.parse import urlparse, unquote, parse_qs
import urllib.request

for _k in ("OPENBLAS_NUM_THREADS", "OMP_NUM_THREADS", "MKL_NUM_THREADS"):   # the container reports 48 cores:
    os.environ.setdefault(_k, "1")                                    # no BLAS thread pool in the server

import numpy as np

from track import Track, BOX_QUEUE_M, HALF_WIDTH, KERB, WALL, PIT_SPEED
from race.timing import Timing
from race import setup as SETUP
from race import endurance as END
from race.relief import Relief, memory_line
from race import weather as WX
from botapi.controls import decision_fields, parse_v2
from race import dynamics as DYN
from race import aero as AERO
from race import damage as DMG
from race import vehicle as VEH
from race import barriers as BR
from race.radio import Radio
from race.voice import RadioVoice
from runner_core import LINE_MAX

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.environ.get("PITWALL_DATA") or os.path.join(ROOT, "data")   # never committed: accounts, sessions, scripts, stats
BOT_DIR = os.path.join(DATA_DIR, "bots")
ACCOUNTS_FILE = os.environ.get("PITWALL_ACCOUNTS_FILE") or os.path.join(DATA_DIR, "accounts.json")   # practice reads the race server's
SESSIONS_FILE = os.path.join(DATA_DIR, "sessions.json")
STATS_FILE = os.path.join(DATA_DIR, "stats.json")
TEMPLATE_FILE = os.path.join(ROOT, "examples", "v4_template.py")
SANDBOX = os.path.join(ROOT, "sandbox.sb")
STATIC = os.path.join(ROOT, "static")
MAX_CODE = 200_000
CARS_PER_PLAYER = int(os.environ.get("PITWALL_CARS", "1"))   # cars per player, all running their one script
NAME_RE = re.compile(r"^[a-z][a-z0-9_]{2,15}$")
RESERVED_NAMES = {"admin", "root", "pitwall", "system", "bot", "bots", "api", "null", "none", "undefined"}
MIN_SPEED, MAX_SPEED = 0.1, 50.0   # admin sim-speed range
SLOTS_FILE = os.path.join(DATA_DIR, "slots.json")   # each car's permanent (random) pit box
BANNED_FILE = os.path.join(DATA_DIR, "banned.json")   # names removed by race control (alts): can't be signed up again
TRUSTED_FILE = os.path.join(DATA_DIR, "trusted.json")  # names race control vouches for: verified for good, see trusted()
ALWAYS_TRUSTED = {"drdre"}   # Siddhartha's call (Dec 11 2026): a real player, verified permanently whatever the checks say
# Sign in with Google (Dec 2026): one Google account verifies one Pitwall account, which stops alts. The OAuth "Web
# client" ID from Google Cloud Console; empty = Google sign-in off and everything works as before.
GOOGLE_CLIENT_ID = os.environ.get("PITWALL_GOOGLE_CLIENT_ID", "").strip()
# With Google on, new accounts must sign up with Google (no more free password-only alts). 0 keeps password sign-ups.
GOOGLE_SIGNUP_ONLY = os.environ.get("PITWALL_GOOGLE_SIGNUP_ONLY", "1") != "0"
# Everyone must verify by this time (UTC ISO); the site shows unverified players a banner with it. Empty: no banner.
VERIFY_BY = os.environ.get("PITWALL_VERIFY_BY", "2026-12-18T15:42:00Z")   # Siddhartha, Dec 11: "before next week same time"
GOOGLE_TOKENINFO = os.environ.get("PITWALL_GOOGLE_TOKENINFO", "https://oauth2.googleapis.com/tokeninfo")   # tests point it at a fake
REPLAY_DIR = os.path.join(DATA_DIR, "replay")      # full race recording: telemetry frames, events, cars, track
SCRIPT_ARCHIVE = os.path.join(DATA_DIR, "scripts")  # every version of every uploaded bot script
LIVE_FILE = os.path.join(DATA_DIR, "live.json")   # car positions, so a restart resumes mid-race
QUEUE_DIR = os.path.join(DATA_DIR, "queued")         # new teams that upload during a session: they join in the break
MEM_DIR = os.environ.get("PITWALL_MEMORY") or os.path.join(os.environ.get("PITWALL_MAIN_DATA") or DATA_DIR, "memory")   # API v2 bots' state["mem"] / state["team"], per
                                                  # player (Race B server shares the race server's)
PORT = int(os.environ.get("PORT", "8765"))
# Practice: a second copy of this server, started by the race server as its own process (so it can never touch
# the race), runs the Classic track all day for anyone who switches it on. Viewers reach it through the race
# server (/practice/api/...); scripts go to DATA_DIR/practice/bots/<user>.py, one car each.
PRACTICE = os.environ.get("PITWALL_PRACTICE_MODE") == "1"     # this process is the practice server
PRACTICE_ON = os.environ.get("PITWALL_PRACTICE", "1") == "1"   # on (PITWALL_PRACTICE=0 turns it off: no process, no endpoints)
PRACTICE_PORT = int(os.environ.get("PITWALL_PRACTICE_PORT", "18765"))
PRACTICE_DIR = os.path.join(DATA_DIR, "practice")
PRACTICE_BOTS = os.path.join(PRACTICE_DIR, "bots")
PRACTICE_MAX = int(os.environ.get("PITWALL_PRACTICE_MAX", "30"))       # cars on the practice track at once (full: the
                                                                       # car saved longest ago makes room for a new one)
PRACTICE_TTL = float(os.environ.get("PITWALL_PRACTICE_HOURS", "24")) * 3600   # a car stops this long after its last upload
PRACTICE_KEY = os.environ.get("PITWALL_PRACTICE_KEY") or secrets.token_hex(16)   # race server <-> practice server
PRACTICE_PROC = [None]
PRACTICE_TRACK = "track.json"   # the race server writes the next Grand Prix's track here; the practice server drives it
PRACTICE_SETUPS = os.environ.get("PITWALL_PRACTICE_SETUPS")   # practice server: the race server's manual setups (read only)
PRACTICE_VIEWERS = [0]
# Race B (race/support.py): F2 and F3 teams qualify and race among themselves, on the same track at the
# same time as the Grand Prix, each in its own copy of this server (like practice). Viewers reach it
# through the race server (/race-b/api/...); its results and standings are files under DATA_DIR/support.
SUPPORT = os.environ.get("PITWALL_SUPPORT_MODE") == "1"     # this process is Race B server
SUPPORT_ON = os.environ.get("PITWALL_SUPPORT", "1") == "1"   # PITWALL_SUPPORT=0: the non-qualifiers sit out
SUPPORT_PORT = int(os.environ.get("PITWALL_SUPPORT_PORT", "18766"))
SUPPORT_DIR = os.path.join(DATA_DIR, "support")
SUPPORT_BOTS = os.path.join(SUPPORT_DIR, "bots")
F3_DIR = os.path.join(DATA_DIR, "f3")
F3_PORT = int(os.environ.get("PITWALL_F3_PORT", "18768"))
F3_BOTS = os.path.join(F3_DIR, "bots")
F3_PROC, F3_VIEWERS, F3_LIVE = [None], [0], {}
BENCHMARK_MODE = os.environ.get("PITWALL_BENCHMARK_MODE") == "1"     # this process runs one benchmark round (race/benchmark.py)
BENCHMARK = None        # race server: the benchmark's schedule and results
SUPPORT_PROC = [None]
SUPPORT_VIEWERS = [0]
RB_LIVE = {}            # race server: Race B's latest state (polled from its server; rb_poll)
QUALI_JOBS = {}         # race server: tier -> id of the qualifying job it is running


class Child:
    """A copy of this server that races one division (race/support.py), as the race server sees it."""
    def __init__(self, name, tier, url, directory, port, live=None, proc=None, viewers=None, wanted=lambda: True, **env):
        self.name, self.tier, self.url, self.dir, self.port, self.env = name, tier, url, directory, port, env
        self.bots = os.path.join(directory, "bots")
        self.live = {} if live is None else live                    # its latest state (rb_poll)
        self.proc, self.viewers = proc or [None], viewers or [0]
        self.wanted = wanted                                        # is there anything to race? (it is stopped when not)


F2 = Child("F2", 2, "/race-b", SUPPORT_DIR, SUPPORT_PORT, RB_LIVE, SUPPORT_PROC, SUPPORT_VIEWERS)
F3 = Child("F3", 3, "/f3", F3_DIR, F3_PORT, F3_LIVE, F3_PROC, F3_VIEWERS)
# The endurance special: one server for each division, only while it is on (race/endurance.py).
ENDURANCE_DIR = os.path.join(DATA_DIR, "endurance")
ENDURANCE_PORT = int(os.environ.get("PITWALL_ENDURANCE_PORT", "18770"))     # and the two after it
ENDURANCE = {t: Child("F%d" % t, t, "/endurance" + ("" if t == 1 else "-f%d" % t), os.path.join(ENDURANCE_DIR, "f%d" % t),
                      ENDURANCE_PORT + t - 1, wanted=lambda t=t: ORGANISER is not None and ORGANISER.wanted(t),
                      PITWALL_ENDURANCE_MODE="1", PITWALL_MEMORY=os.path.join(ENDURANCE_DIR, "memory"))
             for t in (END.TIERS if END.ON else ())}
ORGANISER = None        # race server: END.Organiser
STOPPING = threading.Event()    # the race server is shutting down: its other servers aren't restarted any more
CHILDREN = {c.url: c for c in (F2, F3, *ENDURANCE.values())}
RECORDS = not PRACTICE and (not SUPPORT or (END.MODE and os.environ.get("PITWALL_TIER") == "F1" and END.REPLAY_HZ > 0))
RECORD_DT = 1.0 / END.REPLAY_HZ if SUPPORT and RECORDS else 0.1      # s between the replay's frames

PHYS_HZ = 120
CTRL_HZ = 20
CONTROL_TIMEOUT = 0.25    # five missed replies at real time: brake until a fresh decision arrives
NET_HZ = 30
TAU = 2 * math.pi
FAST_HZ = 10        # live stream (v2/v3 sockets): compact binary positions this often
FAST_HZ_V4 = 5      # v4 sockets: half the position frames, smoothed by the client's velocity-aware interpolation
SLOW_DT = 1.0       # ...and the full compressed state once a second
FAST_HZ_LOW = 2     # opted-in viewers on a bad connection (q=low): positions 2x/s, the state every SLOW_DT_LOW
SLOW_DT_LOW = 2.0
FAST_HZ_IDLE = 1    # opted-in pages that show no cars moving (view=none): standings, schedule, markets
PROFILE_GAP = 0.5   # s: a v4 socket that switches views gets the new view's state this soon, never more often

# ---------------- car physics parameters (also handed to bots) ----------------
P = {
    "mass": 800.0,
    "power": 760e3,            # W
    "g": 9.81,
    "mu": 1.75,                # tyre friction coefficient (new medium, on asphalt)
    "k_down": 0.00265,         # downforce accel per (m/s)^2  -> extra grip = mu*k_down*v^2
    "k_drag": 0.00098,         # drag decel per (m/s)^2
    "rolling": 0.15,           # m/s^2
    "drs_drag_cut": 0.20,      # at 100% DRS drag is reduced 20%
    "drs_down_cut": 0.45,      # ...and downforce is reduced 45% (corners get slower)
    "max_drive_accel": 13.0,   # traction-limited launch
    "max_brake_accel": 55.0,
    "wheelbase": 3.6,
    "max_steer": 0.32,         # rad at full steer input
    "length": 5.6,
    "width": 2.0,
    "traction_limit": 0.97,    # throttle can use at most 97% of grip (no wheelspin unless cornering too)
    "brake_limit": 0.93,       # full brake uses 93% of grip -> ~37% left for steering
    "kinetic_grip": 0.80,      # grip multiplier while sliding
    "steer_overreach": 1.15,   # how far past the grip limit steering can push yaw (=> slides)
    "reverse_speed": 8.0,
    "surface": {"asphalt": 1.0, "kerb": 0.92, "grass": 0.50},
    "grass_drag": 2.5,         # extra decel on grass, m/s^2 (+ proportional to speed)
    "pit_speed_limit": PIT_SPEED,
    "pit_stop_time": 2.4,      # seconds stationary for a tyre change
    "repair_time_per_damage": 6.0,
}
TYRES = {
    #          grip   wear rate
    "soft":   (1.06, 1.75),
    "medium": (1.00, 1.00),
    "hard":   (0.955, 0.62),
}
WEAR_BASE = 4.0e-5   # per metre at moderate load (medium)
SAFETY_CAR = os.environ.get("PITWALL_SAFETY_CAR") == "1"   # removed from the game; the code stays behind this switch
# ---- v2 rules (not in P, so v1 bots' params are unchanged; v2 bots get them in state["rules"]) ----
V2 = {
    "ers_deploy_kw": 150.0,      # extra power at ers=1 (x throttle)
    "ers_harvest_kw": 250.0,     # harvest power at ers=-1: free under braking, extra drag otherwise
    "ers_efficiency": 0.85,      # stored / harvested
    "ers_deploy_per_lap_mj": 4.0,
    "pit_throttle_accel": 8.0,   # v2 pit lane: your throttle/brake drive the car along the lane
    "pit_brake_accel": 25.0,
    "pit_queue_gap": 6.0,
    "lane_stall_s": 3.0,         # stopped in the lane this long without a car in the way: the marshals push you
    "park_free_m": 0.5, "park_per_m_s": 0.6, "park_far_s": 2.5, "park_pushback_s": 6.0, "park_window_m": 4.0,
    "service_reaction_s": 0.3, "service_4_tyres_s": 2.4, "service_2_tyres_s": 1.7, "repair_per_damage_s": 6.0,
    "two_tyre_wear_keep": 0.55,
    "unsafe_release_penalty_s": 10.0, "auto_release_gap_s": 3.5,
    "box_hold_mate_s": 1.0,      # service done and the teammate is queued for the (shared) box: the crew sends you out
    "box_hold_max_s": 8.0,       # service done, still not released after this: the crew sends you out anyway
    # adults are adults: no limiter for v2 drivers. Over 80 km/h between the speed-limit lines = +15 s, and +25 s
    # more if over by > 10 km/h (once per tier per visit). Brutal on purpose.
    "pit_limit_from_u": 90.0, "pit_limit_to_end_m": 40.0, "pit_speed_tolerance": 0.3,
    "pit_speeding_penalty_s": 15.0, "pit_speeding_bad_kmh": 10.0, "pit_speeding_bad_penalty_s": 25.0, "pit_max_speed": 60.0,
    "track_limits_penalty_s": 5.0,   # all four wheels past the white line in a race (every car, v1 too)
    "legacy_pit_speed": 12.0, "legacy_stop_s": 9.0, "legacy_repair_per_damage_s": 8.0, "legacy_clear_s": 4.0,
}
PIT_ENTRY_M = 25.0       # a car that wants to pit is taken into the lane up to this far past the entry
PIT_EXIT_GHOST_S = 2.0   # cars rejoining from the pit lane can't be hit (or hit anyone) for this long
INERTIA = 1400.0
LIDAR_RAYS = 36
LIDAR_RANGE = 150.0

COLORS = ["#ff2d55", "#00c2ff", "#ffb800", "#2bd96b", "#b76dff", "#ff7a1a", "#f5f5f5",
          "#00e0c6", "#ff5fd2", "#9adf2a", "#4f7dff", "#ffd84d", "#c0c0c0", "#ff4040",
          "#33ffaa", "#a8865f", "#7fd1ff", "#e0a3ff", "#88ff66", "#ff9e9e"]



def _lab(hexc):
    """sRGB hex -> CIE Lab, for judging how different two team colours look."""
    rgb = [int(hexc[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    x = (lin[0] * 0.4124 + lin[1] * 0.3576 + lin[2] * 0.1805) / 0.95047
    y = lin[0] * 0.2126 + lin[1] * 0.7152 + lin[2] * 0.0722
    z = (lin[0] * 0.0193 + lin[1] * 0.1192 + lin[2] * 0.9505) / 1.08883
    f = lambda t: t ** (1 / 3) if t > 0.008856 else 7.787 * t + 16 / 116
    fx, fy, fz = f(x), f(y), f(z)
    return 116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)


def _hsl_hex(h, s, l):
    import colorsys
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


COLOR_CANDIDATES = [c for c in COLORS if c not in ("#a8865f", "#c0c0c0", "#f5f5f5")] + [_hsl_hex(h / 72, s, l) for h in range(72) for s, l in ((0.9, 0.55), (0.85, 0.68), (0.8, 0.42))]


def fresh_color(used):
    """The candidate colour that looks most different from every colour already taken."""
    taken = [_lab(c) for c in used if isinstance(c, str) and re.match(r"^#[0-9a-fA-F]{6}$", c)]
    if not taken:
        return COLORS[0]
    def gap(c):
        L1, a1, b1 = _lab(c)
        return min(((L1 - L2) * 0.6) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2 for L2, a2, b2 in taken)
    return max(COLOR_CANDIDATES, key=gap)


# The track being raced. One race runs at a time, so the module-level names below are the current race's;
# set_world() swaps them (and the lidar arrays) between races. tools/ and tests import these names.
WORLD = track = GEOM = L = None


def clamp(v, a, b):
    return a if v < a else b if v > b else v


def num(v, default=0.0):
    try:
        f = float(v)
        if math.isnan(f) or math.isinf(f):
            return default
        return f
    except Exception:
        return default


def wrap_angle(a):
    return (a + math.pi) % (2 * math.pi) - math.pi


ALL_TYRES = dict(TYRES, **WX.WET_TYRES)     # + inter, wet (TYRES itself stays the 3 slicks v1 bots know)


def tyre_grip(comp, wear):
    base = ALL_TYRES.get(comp, TYRES["medium"])[0]
    if wear <= 0.75:
        f = 1 - 0.16 * wear
    else:
        f = 1 - 0.12 - (wear - 0.75) * 1.7
    return base * max(0.42, f)


# ---------------- event log ----------------
EVENTS = []
EV_LOG = []   # every event, waiting for the recorder to append it to disk
EV_LOCK = threading.Lock()
EV_ID = [0]


def event(kind, text, **extra):
    with EV_LOCK:
        EV_ID[0] += 1
        lap = None
        if "SIM" in globals() and SIM.director is not None and SIM.director.phase == "race":
            lap = min(max((c.laps for c in SIM.cars.values()), default=0) + 1, SIM.director.laps_total)
        EVENTS.append({"id": EV_ID[0], "kind": kind, "text": text, "t": round(SIM.t, 2) if "SIM" in globals() else 0,
                       **({"lap": lap} if lap else {}), **extra})
        del EVENTS[:-200]
        # practice, F2 and F3 record nothing (the recorder drains this); of a whole day only what tells the race's story
        if RECORDS and not (SUPPORT and kind in ("lap", "damage", "penalty", "crash", "join")):
            EV_LOG.append(dict(EVENTS[-1], w=round(time.time(), 2)))


# ---------------- team radio (race/radio.py) ----------------
RADIO = []   # the last messages, newest last; they share the event id counter so one cursor (last_ev) feeds both


def _radio_sink(m):
    """Every radio message: kept for viewers (RADIO) and, like events, written to the race recording. It takes its id here,
    under the same lock as an event's, so a cursor that has passed an event id has seen every radio message below it too."""
    with EV_LOCK:
        EV_ID[0] += 1
        m["id"] = EV_ID[0]
        RADIO.append(m)
        del RADIO[:-120]
        if RECORDS and not SUPPORT:
            EV_LOG.append(dict(m, kind="radio", text=m["x"], w=round(time.time(), 2)))
    if VOICE is None:
        return
    try:   # make the clip now (on the voice worker, queued and bounded) so it is usually cached by the time a client asks
        VOICE.prewarm(m["n"], "p" if m["d"] == "p" else "d", m["x"], pr=m.get("pr", 1), kind=m.get("k", ""),
                      roster=[c.name for c in list(SIM.cars.values())])
    except Exception:
        pass


# Spoken radio is parked for API v5 (local branch apiv5-voice): off unless PITWALL_VOICE=1, so /api/radio/<id>.mp3 answers 501 and
# the page stays silent. The text radio is unchanged.
VOICE = RadioVoice(os.environ.get("PITWALL_TTS") or os.path.join(DATA_DIR, "tts")) if os.environ.get("PITWALL_VOICE") == "1" else None


def radio_clip(mid):
    """GET /api/radio/<id>.mp3 -> (status, bytes). The line is looked up by id (no text from the client), made on the voice worker."""
    if VOICE is None or not VOICE.available():
        return 501, None
    with EV_LOCK:
        m = next((x for x in RADIO if x["id"] == mid), None)
    if m is None:
        return 404, None
    roster = [c.name for c in list(SIM.cars.values())]
    return VOICE.request(m["n"], "p" if m["d"] == "p" else "d", m["x"], pr=m.get("pr", 1), kind=m.get("k", ""), roster=roster)


def new_radio(seed=0):
    return Radio(seed=seed, sink=_radio_sink, next_id=lambda: 0)


# ---------------- bot processes (one sandboxed subprocess per player) ----------------
# A player's cars all run the same script, so one process hosts all of them: each car gets its own
# namespace (globals) inside it. One JSON parse of the world per tick per player instead of per car,
# and a third of the processes (memory is most of the hosting bill).
HOSTS = {}                       # (owner, script path) -> BotHost
HOSTS_LOCK = threading.Lock()
BOT_ENV = {}                     # the benchmark process seeds its bots' dice here; empty everywhere else
BOT_READ_MAX = 4000000           # characters a second read from one bot process (a team's replies, logs and memory: about 0.2 M)


def popen_bot(path):
    """Start a sandboxed bot process for the script at `path` (it waits for its init line)."""
    return subprocess.Popen(
        bot_command(path),
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        cwd=ROOT, text=True, errors="replace", bufsize=1,
        env={"PATH": "/usr/bin:/bin", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUNBUFFERED": "1",
             "HOME": "/var/empty", "OPENBLAS_NUM_THREADS": "1", "OMP_NUM_THREADS": "1",
             "PITWALL_GUARD": "1" if _linux_bot_user() else "0", **BOT_ENV},
        **bot_popen_extra())


def _lines(stream):
    """The lines of a bot process, read in bounded pieces: one longer than LINE_MAX is left out, and one process is
    read at BOT_READ_MAX characters a second at most (a line counts 2000 more for the work it makes)."""
    whole, took, since = True, 0, time.monotonic()
    while True:
        try:
            part = stream.readline(LINE_MAX)
        except (OSError, ValueError):
            return
        if not part:
            return
        end = part.endswith("\n")
        if whole and (end or len(part) < LINE_MAX):
            yield part
        whole = end
        took += len(part) + 2000
        if took > BOT_READ_MAX:
            time.sleep(max(0.0, since + 1.0 - time.monotonic()))
            took, since = 0, time.monotonic()


def _pump(stream, q):
    """Copy a pipe into a queue (None at EOF), so a hot-swap trial and then the live host can read it in turn."""
    for line in _lines(stream):
        q.put(line)
    q.put(None)


def _drain(q):
    while True:
        line = q.get()
        if line is None:
            return
        yield line


def valid_bot_reply(reply):
    return isinstance(reply, dict) and (isinstance(reply.get("controls"), dict)
                                        or isinstance(reply.get("error"), str) and bool(reply["error"]))


class BotHost:
    def __init__(self, key):
        self.key = key
        self.owner, self.path = key
        self.workers = {}        # car id -> Worker
        self.proc = None
        self.gen = 0
        self.busy_since = None
        self.unsent = None       # since when the last tick waits to be read by the process (None = it is through)
        self.out = queue.Queue() # ticks for _writer
        self.written = threading.Event()
        self.dirty = False
        self.alive = False
        self.backoff = 0.0       # seconds before restarting a process that died on its own (doubles, max 30)
        self.retry_at = None
        self.api = None          # no ticks before the new process has declared its API
        self.pending_tick = None
        self.expect_setup = False
        self.setups = {}         # car name -> levels its setup(ctx) returned this break
        self.memory = None       # API v2: {"mem": {car name: dict}, "team": dict}, persisted in MEM_DIR
        self.mem_saved_at = 0.0
        self.crew = []           # endurance race: every car of the team, loaded even while a team-mate drives another script
        self.mem_due = {}        # car id -> memory to hand over with the next tick
        self.loaded = set()      # car ids the running process has a copy of the script for

    def spawn(self):
        """(Re)start the process with the current set of cars. Called from the sim loop (under SIM.lock)."""
        self.kill()
        self.dirty = False
        self.mem_due = {}
        self.gen += 1
        gen = self.gen
        self.api = self.pending_tick = None
        self.busy_since = self.retry_at = None
        ws = list(self.workers.values())
        if not ws:
            return
        for w in ws:
            w.car.ctrl_warned = set()      # the log starts anew, and so do the explanations in it
            with w.lock:
                w.latest, w.error, w.log = None, None, []
        try:
            self.proc = popen_bot(self.path)
        except Exception as e:
            for w in ws:
                w.result({"error": "failed to start: %s" % e})
            return
        init = self.init_msg()
        if _linux_bot_user():   # the bot user can't read the data volume, so send the code itself
            try:
                with open(self.path) as f:
                    init["code"] = f.read()
            except Exception as e:
                init["code"] = "raise RuntimeError(%r)" % ("could not read script: %s" % e)
        try:
            self.proc.stdin.write(json.dumps(init) + "\n")
            self.proc.stdin.flush()
        except Exception as e:
            for w in ws:
                w.result({"error": "init failed: %s" % e})
            self.kill()
            return
        self.loaded = {c["car_id"] for c in init["cars"]}
        self.expect_setup = bool(init.get("setup_ctx"))
        if self.expect_setup:
            self.setups.clear()
        self.busy_since = time.monotonic()
        self.alive = True
        self._listen(_lines(self.proc.stdout), _lines(self.proc.stderr), gen)

    def give_memory(self, car):
        """This car joins a process that loaded its script earlier: hand it the car's memory as it is now."""
        if self.api in (2, 3, 4) and self.alive and self.memory is not None:
            self.mem_due[car.id] = self.memory.get("mem", {}).get(car.name, {})     # goes out with the next tick: only then
                                                                                    # is the process surely reading (send)

    def init_msg(self, crew=None):
        """The init line a fresh bot process gets: track, params, this team's cars and their saved memory."""
        ws = list(self.workers.values())
        cars = [w.car for w in ws]
        cars += [c for c in (self.crew if crew is None else crew) if c.id not in {x.id for x in cars}]
        if self.memory is None:      # one memory per team, whichever process a car is in (race/relief.py)
            self.memory = next((h.memory for h in list(HOSTS.values())
                                if h is not self and h.owner == self.owner and h.memory is not None), None)
        if self.memory is None:
            self.memory = load_json(os.path.join(MEM_DIR, "%s.json" % self.owner), {"mem": {}, "team": {}})
        init = {"type": "init", "track": GEOM, "params": P, "tyres": {k: {"grip": v[0], "wear_rate": v[1]} for k, v in TYRES.items()},
                "cars": [{"car_id": c.id, "name": c.name} for c in cars],
                "car_id": cars[0].id, "name": cars[0].name,
                "mem": {str(c.id): self.memory.get("mem", {}).get(c.name, {}) for c in cars},
                "team": self.memory.get("team", {})}
        d = SIM.director
        if d is not None and d.setup_open(self.owner) and d.setup_ctx():
            init["setup_ctx"] = d.setup_ctx()
        elif PRACTICE:   # practice: API v2 bots choose a setup for the practice track, like in a race weekend's break
            init["setup_ctx"] = practice_ctx()
        return init

    def _listen(self, out_lines, err_lines, gen):
        self.out, self.unsent = queue.Queue(), None
        threading.Thread(target=self._writer, args=(self.proc.stdin, self.out, gen), daemon=True).start()
        threading.Thread(target=self._reader, args=(out_lines, gen), daemon=True).start()
        threading.Thread(target=self._stderr, args=(err_lines, gen), daemon=True).start()

    def declare_api(self, api):
        # Older scripts have no way to undo a v4 driver's persistent controls or fuel request.
        if api < 4:
            for w in list(self.workers.values()):
                VEH.reset_driver_controls(w.car)
        self.api = api

    def adopt(self, proc, out_q, err_q, api, log):
        """Hot swap: a process that already loaded the team's new script (and drove one trial tick) takes over
        from the running one between two control ticks. Called under SIM.lock. The cars keep every bit of state."""
        self.kill()                 # the old script stops here; its late replies are dropped (gen changes)
        self.gen += 1
        self.mem_due = {}
        self.proc = proc
        self.declare_api(api)
        self.pending_tick, self.expect_setup = None, False
        self.dirty, self.alive = False, True
        self.busy_since = self.retry_at = None
        self.backoff = 0.0
        for w in list(self.workers.values()):
            w.car.ctrl_warned = set()
            with w.lock:
                w.latest, w.error, w.log = None, None, list(log)[-12:]
        self._listen(_drain(out_q), _drain(err_q), self.gen)

    def _reader(self, lines, gen):
        for line in lines:
            if gen != self.gen:
                return
            try:
                msg = json.loads(line)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue
            if msg.get("type") == "fatal":
                self.busy_since = None
                for w in list(self.workers.values()):
                    with w.lock:
                        w.error, w.latest = str(msg.get("error") or "fatal error"), None
                continue
            if msg.get("type") == "ready":
                if self.api is None and type(msg.get("api")) is int and msg["api"] in (1, 2, 3, 4):
                    self.declare_api(msg["api"])
                    self.busy_since = None
                continue
            if msg.get("type") == "mem":
                if self.api in (2, 3, 4) and all(isinstance(msg.get(k, {}), dict) for k in ("mem", "errors")):
                    self._memory(msg)
                continue
            if msg.get("type") == "setup":
                if not self.expect_setup or self.api not in (2, 3, 4) or not isinstance(msg.get("cars"), dict):
                    continue
                self.expect_setup = False
                for w in list(self.workers.values()):
                    lv = msg["cars"].get(str(w.car.id))
                    if not isinstance(lv, dict):
                        continue
                    ok, err = SETUP.validate(lv) if "error" not in lv else (None, str(lv["error"]))
                    if ok:
                        self.setups[w.car.name] = ok
                    with w.lock:
                        w.log = (w.log + ["[setup] " + (("using %s" % ok) if ok else err)])[-12:]
                continue
            replies = msg.get("r")
            if (self.pending_tick is None or msg.get("tick") != self.pending_tick
                    or not isinstance(replies, dict)):
                continue
            for w in list(self.workers.values()):
                reply = replies.get(str(w.car.id))
                if not valid_bot_reply(reply):
                    reply = {"error": "invalid or missing bot reply"}
                w.result(reply)
            self.expect_setup = False
            self.pending_tick = self.busy_since = None
            self.backoff = 0.0
        if gen == self.gen:
            self.alive = False
            self.backoff = min(30.0, self.backoff * 2 or 1.0)
            self.retry_at = time.time() + self.backoff   # check_hang() restarts it then
            for w in list(self.workers.values()):
                with w.lock:
                    w.latest = None
                    if not w.error:
                        w.error = "bot process exited (restarting in %.0f s)" % self.backoff

    def _memory(self, msg):
        """API v2 memory from the bot process: keep it (by car name, ids change across restarts) and save it."""
        by_id = {str(w.car.id): w.car.name for w in list(self.workers.values())}
        mem = self.memory.setdefault("mem", {})
        for cid, m in (msg.get("mem") or {}).items():
            if cid in by_id and isinstance(m, dict):
                mem[by_id[cid]] = m
        if isinstance(msg.get("team"), dict):
            self.memory["team"] = msg["team"]
        for cid, err in (msg.get("errors") or {}).items():
            for w in list(self.workers.values()):
                if cid == "team" or str(w.car.id) == cid:
                    with w.lock:
                        w.log = (w.log + ["[memory] " + str(err)])[-12:]
        if time.time() - self.mem_saved_at > 10:
            self.mem_saved_at = time.time()
            try:
                os.makedirs(MEM_DIR, exist_ok=True)
                save_json(os.path.join(MEM_DIR, "%s.json" % self.owner), self.memory)
            except Exception:
                pass

    def _stderr(self, lines, gen):
        for line in lines:
            if gen != self.gen:
                return
            for w in list(self.workers.values()):
                with w.lock:
                    w.log = (w.log + ["[stderr] " + line.rstrip()])[-12:]

    def _writer(self, pipe, ticks, gen):
        """Writes what send() hands over: a process that is slow to read keeps this thread waiting, not the race loop."""
        while True:
            line = ticks.get()
            if line is None:
                return
            try:
                pipe.write(line)
                pipe.flush()
            except Exception as e:
                if gen == self.gen and self.alive:
                    self.alive = False
                    self.retry_at = time.time() + 1.0
                    for w in list(self.workers.values()):
                        w.result({"error": "pipe broken: %s" % e})
                return
            if gen == self.gen and ticks.empty():
                self.unsent = None
                self.written.set()

    def ready(self):
        return (self.alive and self.api is not None and not self.dirty
                and self.busy_since is None and self.unsent is None)

    def send(self, line):
        if not self.alive:
            return
        self.pending_tick = SIM.tick
        self.busy_since = self.unsent = time.monotonic()
        self.written.clear()
        if self.crew and self.loaded - set(self.workers):     # a team-mate drives another script: its copy here stays idle
            line = line.rstrip()[:-1] + ',"active":%s}\n' % json.dumps(sorted(self.workers))
        if RELIEF.on():                      # only in this team's own line: a waiting script is nobody else's business
            line = line.rstrip()[:-1] + ',"relief":%s}\n' % json.dumps([i for i, w in self.workers.items() if RELIEF.waiting(w.car)])
        if self.mem_due:
            line = "".join(memory_line(i, m) for i, m in self.mem_due.items()) + line
            self.mem_due = {}
        self.hand_over(line)

    def hand_over(self, line):
        self.out.put(line)
        self.written.wait(0.02)      # as a rule it is through at once (and the bot thinks while the physics goes on)

    def check_hang(self):
        now = time.time()
        timeout = 15.0 if self.api is None else 3.0
        since = self.busy_since if self.unsent is None else self.unsent
        if self.alive and since is not None and time.monotonic() - since > timeout:
            event("error", "%s: bot timed out, restarting" % self.owner)
            self.spawn()
            for w in list(self.workers.values()):
                w.result({"error": "bot timed out after %.0f s — restarting" % timeout})
        elif not self.alive and not self.dirty and self.retry_at is not None and now >= self.retry_at and self.workers:
            self.retry_at = None   # died on its own (os._exit, crash, OOM): bring it back, with backoff
            event("error", "%s: bot process died, restarting" % self.owner)
            self.spawn()

    def kill(self):
        self.gen += 1
        self.alive = False
        self.out.put(None)           # its writer ends
        if self.proc:
            try:
                self.proc.kill()
                self.proc.wait(timeout=2)
            except Exception:
                pass
            self.proc = None


def spawn_dirty_hosts():
    with HOSTS_LOCK:
        hosts = [h for h in HOSTS.values() if h.dirty]
    for h in hosts:
        h.spawn()


class Worker:
    """One car's handle on its player's BotHost: latest controls, error, log, timing."""
    def __init__(self, car):
        self.car = car
        self.host = None
        self.lock = threading.Lock()
        self.latest = None      # latest controls dict
        self.decision = None
        self.decision_at = 0.
        self.inspect_until = 0.
        self.applied = collections.deque(maxlen=CTRL_HZ // 2 + 1)
        self.error = None
        self.log = []
        self.ms = 0.0
        self.busy_since = None

    @property
    def alive(self):
        return bool(self.host and self.host.alive)

    def start(self):
        """(Re)start this car's bot. The player's process restarts on the next control tick, with all their cars."""
        self.applied.clear()
        key = (self.car.owner, self.car.path)
        with HOSTS_LOCK:
            if self.host and self.host.key != key:
                self._leave()
            h = HOSTS.get(key)
            if h is None:
                h = HOSTS[key] = BotHost(key)
            h.workers[self.car.id] = self
            if RELIEF.on():
                h.crew = SIM.team(self.car.owner)
            h.dirty = True
            self.host = h

    def _leave(self):
        h, self.host = self.host, None
        if h:
            h.workers.pop(self.car.id, None)
            if h.workers:
                h.dirty = True
            else:
                HOSTS.pop(h.key, None)
                h.kill()

    def stop(self):
        with HOSTS_LOCK:
            self._leave()

    def record_applied(self, t, intent, received):
        """Called under SIM.lock after parsing and assists, before the next physics step."""
        car = self.car
        if not received:
            return
        if self.applied and (t <= self.applied[-1][0]["t"] or t - self.applied[-1][0]["t"] > .15):
            self.applied.clear()
        sample = decision_fields(intent)
        sample.update(t=round(t, 4), steer=car.steer, throttle=car.throttle, brake=car.brake,
                      pit=car.pit_req, drs=round(car.drs_cmd * 100, 2))
        if car.api >= 2:
            sample["ers"] = car.ers_cmd
        self.applied.append((sample, received))

    def inspect_decision(self):
        # Only retain short private histories while an owner is inspecting.
        now = time.monotonic()
        with self.lock:
            if now > self.inspect_until:
                self.applied.clear()
            self.inspect_until = now + 2
            if (not self.alive or self.error or self.latest is None
                    or not self.applied or now - self.applied[-1][1] > 1):
                return None
            frames = [sample for sample, received in self.applied if now - received <= 1]
            return dict(frames[-1], frames=frames)

    def result(self, msg):
        with self.lock:
            self.decision = msg.get("decision")
            self.decision_at = time.monotonic()
            self.ms = num(msg.get("ms"))
            if isinstance(msg.get("log"), str) and msg["log"]:
                self.log = (self.log + msg["log"].rstrip("\n").split("\n"))[-12:]
            if msg.get("error"):
                self.error = str(msg["error"])
                self.latest = None
            else:
                self.error = None
                self.latest = msg.get("controls") or {}

    def ready(self):
        return bool(self.host and self.host.ready())

    def send(self, line):
        if self.host:
            self.host.send(line)

    def check_hang(self):
        if self.host:
            self.host.check_hang()


def bot_command(path, runner="runner.py"):
    """macOS: bots run under sandbox-exec (no network, no file writes, can't read your home folder
    or other people's scripts). Linux (Railway): see bot_popen_extra()."""
    cmd = [sys.executable, "-u", os.path.join(ROOT, runner), path]
    if sys.platform == "darwin" and os.path.exists("/usr/bin/sandbox-exec") and os.environ.get("PITWALL_NO_SANDBOX") != "1":
        home = os.path.expanduser("~")
        return ["/usr/bin/sandbox-exec", "-f", SANDBOX, "-D", "HOME=" + home, "-D", "PYHOME=" + sys.base_prefix,
                "-D", "PYHOME2=" + sys.prefix, "-D", "APPDIR=" + ROOT, "-D", "DATADIR=" + DATA_DIR,
                "-D", "BOTFILE=" + path] + cmd
    return cmd


def _linux_bot_user():
    if sys.platform != "linux" or os.environ.get("PITWALL_NO_SANDBOX") == "1" or os.geteuid() != 0:
        return None
    try:
        import pwd
        return pwd.getpwnam("bot")
    except (ImportError, KeyError):
        return None


def _bot_limits():
    import resource
    resource.setrlimit(resource.RLIMIT_FSIZE, (0, 0))              # can't write files
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    resource.setrlimit(resource.RLIMIT_AS, (1536 << 20, 1536 << 20))  # 1.5 GB of address space
    os.setsid()


def bot_popen_extra():
    """Linux: bots run as an unprivileged 'bot' user that can't read the data volume (accounts,
    other people's scripts), with no file writes, and runner.py's audit hook blocks sockets,
    subprocesses and ctypes. The script itself is handed over in the init message."""
    u = _linux_bot_user()
    if not u:
        return {}
    return {"user": u.pw_uid, "group": u.pw_gid, "extra_groups": [], "preexec_fn": _bot_limits}


# ---------------- car ----------------
class Car:
    def __init__(self, cid, owner, num, path, slot, color):
        name = "%s#%d" % (owner, num)
        self.id = cid
        self.owner = owner
        self.num = num
        self.name = name
        self.path = path
        self.slot = slot
        self.color = color
        self.mtime = os.path.getmtime(path)
        self.x = self.y = self.h = 0.0
        self.vx = self.vy = 0.0
        self.omega = 0.0        # yaw rate (actual)
        self.omega_ext = 0.0    # yaw from impacts, decays
        self.throttle = self.brake = self.steer = 0.0
        self.drs = 0.0
        self.drs_cmd = 0.0
        self.pit_req = False
        self.next_tyre = "medium"
        self.compound = "medium"
        self.reset_dynamics()
        self._dmg = 0.0          # the old single damage figure (Sim.parts_damage off)
        DMG.reset(self)          # component damage (race/damage.py)
        self.sliding = False
        self.slip = 0.0
        self.surface = "asphalt"
        self.idx = 0
        self.s = 0.0
        self.lat = 0.0
        self.dist = 0.0
        self.laps = 0
        self.lap_start = None
        self.last_lap = None
        self.best_lap = None
        self.cp = [False, False, False]
        self.sec_now, self.sec_last = [], None   # splits (s from the line) at 1/3 and 2/3 of this lap; the last finished lap's sector times
        self.status = "boxed"   # track | pit_in | boxed | pit_out
        self.grid_hold = False  # parked on the starting grid, waiting for lights out
        self.crossing_fraction = 0.0
        self.last_lap_flying = None
        self.flying = False     # current lap began on track at speed (counts for qualifying)
        self.pit_u = 0.0
        self.pit_v = 0.0
        self.pit_blend = self.capture_u = 0.0
        self.speeding_tier = 0
        self.box_timer = 0.0
        self.ghost = True
        self.exit_ghost = 0.0   # seconds a car just out of the pits stays a ghost, whatever is around it
        self.stuck = 0.0
        self._rail_key = None   # (pit_u, blend, slot, track) the pit-lane pose was last computed for
        self.lane_still = 0.0   # seconds stopped in the pit lane with nothing in the way
        self.lane_push = False  # the marshals are pushing this car along the lane
        self.a_long = 0.0
        self.a_lat = 0.0
        self.collisions = 0
        self.pit_stops = 0
        self.tyre_laps0 = 0      # lap count when the current tyres went on (tyre age = laps - this)
        self.mass = P["mass"]    # setup: v1 cars stay at exactly these neutral values
        self.mass_dry = P["mass"]   # without fuel (Sim.vdyn: mass = mass_dry + fuel on board)
        self.k_down_m = 1.0
        self.k_drag_m = 1.0
        self.g_load, self.hill_l, self.hill_t = P["g"], 0.0, 0.0     # on_hill(); flat land: always these
        self.wear_m = 1.0
        self.setup = None        # validated setup levels (API v2 only)
        self.ers_cap = 0.0       # J; 0 = no battery (every v1 car)
        self.soc = 0.0           # J stored
        self.deploy_lap = 0.0    # J deployed since the line
        self.ers_now = 0.0       # W, + deploying / - harvesting (telemetry)
        self.penalty = 0.0       # s of time penalties owed: served stationary at the next pit stop in a race, and
                                 # whatever is still owed at the flag is added to race time
        self.pen_left = 0.0      # s still to serve in the box right now (the crew can't touch the car until 0)
        self.pen_served = 0.0    # s of penalties served in the pits this race
        self.track_limits = 0    # track limits penalties this race (all four wheels off)
        self.lap_log = []        # this race's laps: {"lap", "time"} (telemetry page; time None when the lap had no timed start)
        self.viol_log = []       # this race's penalties with a place on the map (telemetry page), newest last
        self.off_track = False   # all four wheels past the white line right now
        self.tl_armed = True     # the next four-wheels-off counts
        self.tl_on_t = 0.0       # s with a wheel back on track since the last penalty
        self._plan = None
        self.last_crossing = None  # race time of the most recent completed lap in the timed special
        self.fuel_kg = None      # endurance race: what the crew decided to put in when the car stopped
        self.fuel_to_end = False # and whether that is meant to last to the flag
        self.taking = False      # endurance race: a new driver gets in at this stop (race/relief.py)
        self.service_left = 0.0  # v2 pit stop: crew still working
        self.serviced = False
        self.pit_svc = None      # what the crew is doing at this stop (snapshot "pit": the viewer's pit crew plays it)
        self.ers_cmd = 0.0       # API v2 inputs (used as the features land)
        self.service = {}
        self.release = False
        self.ctrl_warned = set()
        self.lidar = [LIDAR_RANGE] * LIDAR_RAYS
        self.lidar_hit = ["none"] * LIDAR_RAYS
        self.lidar_car = [None] * LIDAR_RAYS
        st = STATS.get(name, {})
        self.laps = st.get("laps", 0)
        self.best_lap = st.get("best")
        self.last_lap = st.get("last")
        self.pit_stops = st.get("stops", 0)
        self.collisions = st.get("collisions", 0)
        self.dist = st.get("dist", 0.0)
        self.worker = Worker(self)
        self.put_in_box(first=True)
        restore_live(self)

    @property
    def speed(self):
        return math.hypot(self.vx, self.vy)

    @property
    def damage(self):
        """One overall figure 0..1 (what v1-v3 bots see). With component damage on it is derived from the parts."""
        return DMG.overall(self.parts) if SIM.parts_damage else self._dmg

    @damage.setter
    def damage(self, v):
        if v <= 0.0:
            self._dmg = 0.0
            DMG.reset(self)
        elif SIM.parts_damage:
            DMG.set_overall(self, v)
        else:
            self._dmg = min(1.0, v)

    @property
    def wrecked(self):
        """Can't go on: towed to the box and rebuilt."""
        return DMG.wrecked(self) if SIM.parts_damage else self._dmg >= 1.0

    def apply_setup(self, levels):
        """API v2: a validated setup (race/setup.py) -> this car's physics. Fills the battery."""
        e = SETUP.effects(levels)
        self.setup = dict(levels)
        self.mass_dry = e["mass"]
        self.mass = e["mass"] + (self.fuel if SIM.vdyn else 0.0)
        self.k_down_m = e["k_down"] * (SETUP.BASE_MASS / self.mass_dry)   # mass scales downforce and drag accel
        self.k_drag_m = e["k_drag"] * (SETUP.BASE_MASS / self.mass_dry)
        self.wear_m = e["wear"]
        self.ers_cap = e["ers_capacity"]
        self.soc = self.ers_cap
        self.deploy_lap = 0.0

    def reset_dynamics(self):
        DYN.reset_tyres(self)
        self.brake_bias = .5
        self.manual_pit = False
        self.battery_temp = 30.
        self.ers_limit = self.road_grip = self.rubber_grip = 1.
        self.wind = self.wake = self.local_wet = self.local_snow = 0.
        # adaptive aero state (race/aero.py): wind, wake, downforce
        self.wvec, self.wcross, self.gust, self.rho_rel = (0., 0.), 0., 0., 1.
        self.dirty_f = self.dirty_r = self.tow = self.dirty = 0.
        self.q, self.df, self.dr, self.bal_f, self.bal_r, self.kd, self.a_side, self.al = 0., .46, .54, 1., 1., P["k_drag"], 0., 0.
        self.aero = None
        VEH.reset(self)          # rigid-body car (race/vehicle.py): steering angle, gearbox, locked wheels
        VEH.reset_tyres(self)

    def wet_factor(self, w):
        """Grip multiplier for wetness w: the compound's wet grip vs its dry grip, and slippery kerbs/grass."""
        dry = ALL_TYRES.get(self.compound, TYRES["medium"])[0]
        surf = P["surface"][self.surface]
        f = (WX.grip_at(self.compound, w) / dry) * (WX.surface_wet(self.surface, surf, w) / surf)
        if SIM.weather is not None and SIM.weather.cover > 0.0:
            if SIM.adaptive:
                f *= WX.snow_grip(self.compound, self.local_snow)            # the road's share is in road_grip
            else:
                f *= WX.snow_grip(self.compound, SIM.weather.cover) * (1.0 - WX.SNOW_LOSS * SIM.weather.cover)
        return f

    @property
    def api(self):
        """Bot API version: what the car's bot process declared (1 until it has loaded)."""
        w = self.worker
        h = getattr(w, "host", None)
        return getattr(h, "api", None) or getattr(w, "api", 1)

    @property
    def timing_s(self):
        return track.pit_timing_s(self.pit_u)

    def clear_track_effects(self):
        self.drs = self.drs_cmd = self.ers_now = self.wake = self.wind = 0.0

    def reset_session(self):
        self.clear_track_effects()
        self.ers_cmd = self.deploy_lap = 0.0
        self.penalty = self.pen_left = self.pen_served = 0.0
        self.track_limits = self.speeding_tier = 0
        self.off_track, self.tl_armed, self.tl_on_t = False, True, 0.0
        self.service_left = self.box_idle = self.stuck = self.exit_ghost = 0.0
        self.serviced = self.release = self.pit_req = self.box_waited = False
        self.service = {}
        self.lane_still, self.lane_push = 0.0, False
        self.throttle = self.brake = self.steer = 0.0
        self.pit_u = self.pit_v = self.pit_blend = self.capture_u = self.box_timer = 0.0
        self._rail_key = None
        self._plan = None
        self.crossing_fraction = 0.0
        self.last_lap_flying = None

    def put_in_box(self, first=False, wait=1.5):
        self.clear_track_effects()
        self._rail_key = None
        self.box_idle = 0.0
        self.status = "boxed"
        self.pit_u = track.box_u(self.slot)
        self.pit_v = 0.0
        self.lane_still, self.lane_push = 0.0, False
        self.pit_blend = self.capture_u = 0.0
        self.speeding_tier = 0
        self.box_timer = wait
        self.fuel_kg = None
        if self.api < 2:
            self.serviced = False
        self.pit_svc = None
        self.vx = self.vy = 0.0
        self.omega = self.omega_ext = 0.0
        self.ghost = True
        self.sliding = False
        self._pose_from_pit()
        if first:
            self.reset_dynamics()
            self.compound = "medium"
            self.tyre_laps0 = self.laps
        if SIM.vdyn:
            VEH.reset(self)
            if SIM.refuels() or first:          # no refuelling in a race: the grid's fuel has to last (Sim.form_grid)
                SIM.fuel_car(self)

    def _pose_from_pit(self):
        bu = track.box_u(self.slot)
        x, y, _ = track.pit_pose(self.pit_u, bu, self.pit_blend, self.capture_u)
        x2, y2, _ = track.pit_pose(self.pit_u + 0.5, bu, self.pit_blend, self.capture_u)
        self.x, self.y = x, y
        self.h = math.atan2(y2 - y, x2 - x)
        self.s = track.pit_s(self.pit_u)
        self.idx = track.idx_at(self.s)
        _, _, self.lat = track.project(x, y, self.idx, 3)

    def corners(self):
        c, s = math.cos(self.h), math.sin(self.h)
        hl, hw = P["length"] / 2, P["width"] / 2
        out = []
        for lx, ly in ((hl, hw), (hl, -hw), (-hl, -hw), (-hl, hw)):
            out.append((self.x + c * lx - s * ly, self.y + s * lx + c * ly))
        return out

    def wheel_centres(self, c, s, origin=None):
        """World positions in FL, FR, RL, RR order for cos/sin of the car heading."""
        ox, oy = origin if origin is not None else (self.x, self.y)
        for axle in (TL_WHEEL_X, -TL_WHEEL_X):
            x, y = ox + axle * c, oy + axle * s
            yield x - TL_WHEEL_Y * s, y + TL_WHEEL_Y * c
            yield x + TL_WHEEL_Y * s, y - TL_WHEEL_Y * c

    def wheels_lat(self):
        """Project each wheel independently, positive to the left of the centreline."""
        return [track.project(x, y, self.idx, 3)[2]
                for x, y in self.wheel_centres(math.cos(self.h), math.sin(self.h))]

    def four_wheels_off(self, pose=None):
        """All four tyres completely past the white line (kerbs and grass both count as off)."""
        # Test the full tread across each axle at the current pose. The cached
        # centre offset alone misses bends and can predate collision resolution.
        x, y, h = pose if pose is not None else (self.x, self.y, self.h)
        c, s = math.cos(h), math.sin(h)
        dx, dy = -s * TL_TYRE_HALF, c * TL_TYRE_HALF
        for x, y in self.wheel_centres(c, s, (x, y)):
            if track.touches_road(x - dx, y - dy, x + dx, y + dy, self.idx):
                return False
        return True

    def contact_grip(self):
        if SIM.adaptive:
            return self.rubber_grip * self.road_grip * self.wet_factor(self.local_wet)
        return tyre_grip(self.compound, self.wear) * (self.wet_factor(SIM.weather.w) if SIM.weather else 1.)

    def grip(self):
        surf = P["surface"][self.surface]
        if SIM.adaptive:   # race/aero.py: downforce from the air speed, density, both axles, ride height and the wake
            down, v = P["k_down"] * self.k_down_m * self.rho_rel * (self.df + self.dr), self.q ** .5
        else:
            down = P["k_down"] * self.k_down_m * (1 - P["drs_down_cut"] * self.drs) * (1 - 0.35 * self._dmg) * self.dfx["down"]
            v = self.speed
        g = P["mu"] * surf * self.contact_grip() * (self.g_load + down * v * v) * self.dfx["mech"]
        if self.sliding:
            g *= P["kinetic_grip"]
        return g

    # ---- physics on track ----
    def on_hill(self, vl):
        """What the land does to the car now (race/hills.py): gravity down the slope, along (hill_l) and across (hill_t)
        the car, and the load on its tyres over crests and through dips (g_load, m/s^2)."""
        gx, gy, curv = track.slope[self.idx]
        c, s = math.cos(self.h), math.sin(self.h)
        self.g_load = max(3.0, P["g"] + curv * (self.vx * self.vx + self.vy * self.vy))
        if abs(vl) < 0.5 and self.throttle <= 0.05:     # stopped: it is held there, it doesn't roll away
            self.hill_l = self.hill_t = 0.0
        else:
            self.hill_l, self.hill_t = -P["g"] * (gx * c + gy * s), -P["g"] * (gy * c - gx * s)

    def step_track(self, dt):
        if self.brake > 0.05 or not DRS_MASK[self.idx]:
            self.drs_cmd = 0.0
        if SIM.vdyn:           # the rigid-body car on four tyres (race/vehicle.py)
            rate = ALL_TYRES.get(self.compound, TYRES["medium"])[1] * self.wear_m * WEAR_BASE
            if SIM.weather is not None:
                rate *= WX.wet_wear(self.compound, self.local_wet)
            return VEH.step(self, dt, P, V2, SIM, track.hd[self.idx], HALF_WIDTH, KERB, rate)
        h = self.h
        fx, fy = math.cos(h), math.sin(h)
        rx, ry = -fy, fx
        vl = self.vx * fx + self.vy * fy
        vt = self.vx * rx + self.vy * ry
        v = math.hypot(vl, vt)

        dfx = self.dfx                 # component damage effects (race/damage.py; all neutral on a healthy car)
        # DRS flap moves at most 250%/s (a broken rear wing has no working flap)
        self.drs += clamp((self.drs_cmd if dfx["drs_ok"] else 0.0) - self.drs, -2.5 * dt, 2.5 * dt)

        adaptive = SIM.adaptive
        if adaptive:
            AERO.update(self, vl, vt, P["k_down"] * self.k_down_m, P["k_drag"] * self.k_drag_m)
            if track.slope is not None:
                self.on_hill(vl)
        side = self.a_side + self.hill_t if adaptive else 0.0       # crosswind and slope: the tyres must hold the car against both
        grip = self.grip()
        # steering -> yaw (kinematic), but limited by what the front tyres can hold
        st = self.steer
        if dfx["steer_dz"]:            # a hurt steering: slack in the middle, less lock
            dz = dfx["steer_dz"]
            st = 0.0 if -dz < st < dz else (st - math.copysign(dz, st)) / (1 - dz)
        delta = st * P["max_steer"] * dfx["steer_range"] + dfx["pull"]
        w_cmd = vl * math.tan(delta) / P["wheelbase"]
        w_cap = grip * (self.bal_f if adaptive else dfx["bal_f"]) * P["steer_overreach"] / max(abs(vl), 3.0)   # a weak front axle: understeer
        w = clamp(w_cmd, -w_cap, w_cap)
        self.omega = w + self.omega_ext
        self.h = wrap_angle(self.h + self.omega * dt)
        self.omega_ext *= math.exp(-2.5 * dt)

        # longitudinal tyre force demand
        thr = self.throttle
        if thr > 0 and SIM.t < self.cut_until:     # a damaged engine misfiring
            thr = 0.0
        a_tyre = 0.0
        p_dep = 0.0
        if self.ers_cap > 0.0 and self.ers_cmd > 0.0 and thr > 0.0 and not SIM.sc_on:   # ERS deploy (v2)
            want = V2["ers_deploy_kw"] * 1e3 * self.ers_cmd * thr * dt * self.ers_limit * dfx["ers"]
            used = min(want, self.soc, V2["ers_deploy_per_lap_mj"] * 1e6 - self.deploy_lap)
            if used > 0.0:
                p_dep = used / dt
                self.soc -= used
                self.deploy_lap += used
        if thr >= 0:
            power = (P["power"] + p_dep) * (1 - 0.25 * self._dmg) * dfx["power"]
            a_drive = thr * min(power / self.mass / max(abs(vl), 1.0), P["max_drive_accel"])
            if vl > dfx["vmax"]:   # a hurt gearbox has lost its top gears
                a_drive = 0.0
            if vl < -0.5:  # throttle while rolling backwards acts as a brake
                a_drive = thr * P["max_drive_accel"]
            a_tyre += min(a_drive, P["traction_limit"] * grip)   # built-in traction control
        else:
            a_tyre += thr * 6.0 if vl > -P["reverse_speed"] else 0.0
        if self.brake > 0 and abs(vl) > 0.05:
            a_b = self.brake * min(P["brake_limit"] * grip, P["max_brake_accel"] * dfx["brake"])   # ABS-ish: keeps a little steering
            a_tyre -= math.copysign(a_b, vl)
        # friction circle: longitudinal first (wheelspin / lockup = slide)
        long_slip = abs(a_tyre) > grip
        a_tyre = clamp(a_tyre, -grip, grip)
        g_lat = grip * (self.bal_r if adaptive else min(1.0, dfx["bal_r"]))          # a weak rear axle lets go first: oversteer
        lat_avail = math.sqrt(max(g_lat * g_lat - a_tyre * a_tyre, 0.0))
        a_lat_need = -vt / dt - side
        a_lat = clamp(a_lat_need, -lat_avail, lat_avail)

        # resistances
        if adaptive:
            kd, airspeed = self.kd, self.al
        else:
            kd = P["k_drag"] * self.k_drag_m * (1 - P["drs_drag_cut"] * self.drs) * (1 + 0.25 * self._dmg) * dfx["drag"]
            airspeed = vl
        a_res = kd * airspeed * abs(airspeed) + math.copysign(P["rolling"] + dfx["roll"], vl) * (abs(vl) > 0.1) - self.hill_l
        self.ers_now = p_dep
        if self.ers_cap > 0.0 and self.ers_cmd < 0.0 and self.soc < self.ers_cap and abs(vl) > 1.0:   # ERS harvest (v2)
            p_h = V2["ers_harvest_kw"] * 1e3 * -self.ers_cmd * self.ers_limit * dfx["ers"]
            efficiency = V2["ers_efficiency"]
            p_h = min(p_h, (self.ers_cap - self.soc) / (efficiency * dt))
            if self.brake > 0:   # recovered from braking you were doing anyway: no handling change
                decel = min(max(0., -a_tyre * math.copysign(1, vl)), abs(vl) / dt)
                p_h = min(p_h, self.mass * decel * (abs(vl) - .5 * decel * dt))
            else:                # off the brakes the motor-generator drags the car
                # Remove exactly the recovered kinetic energy. At walking pace a
                # single step can otherwise harvest more energy than the car has.
                speed = max(0., abs(vl) - math.copysign(1., vl) * a_res * dt)
                p_h = min(p_h, .5 * self.mass * speed**2 / dt)
                remaining = math.sqrt(max(0., speed**2 - 2 * p_h * dt / self.mass))
                a_res += math.copysign((speed - remaining) / dt, vl)
            self.soc = min(self.ers_cap, self.soc + efficiency * p_h * dt)
            self.ers_now = -p_h
        if self.surface == "grass":
            a_res += math.copysign(P["grass_drag"] + 0.04 * abs(vl), vl) * (abs(vl) > 0.1)
        if self.brake > 0 and abs(vl) <= 0.3 and thr <= 0.05:
            vl_new = 0.0
        else:
            vl_new = vl + (a_tyre - a_res) * dt
            if (vl > 0 and vl_new < 0 and thr >= 0) or (vl < 0 and vl_new > 0 and thr <= 0 and self.brake > 0):
                vl_new = 0.0
        vt_new = vt + (a_lat + side) * dt
        if SIM.sc_on:                                   # safety car: the field is governed to its pace
            cap = SIM.sc_cap(self)
            if vl_new > cap:
                vl_new = max(cap, vl - 12.0 * dt)
        # sliding scrubs speed a bit
        if abs(vt_new) > 0.3:
            vl_new -= math.copysign(min(abs(vl_new), 0.15 * grip * dt * min(1.0, abs(vt_new) / 4)), vl_new)

        # write back in the pre-rotation frame: next step the heading/velocity mismatch is the
        # centripetal demand the tyres must supply (that's what makes grip limits & slides real)
        self.vx = fx * vl_new + rx * vt_new
        self.vy = fy * vl_new + ry * vt_new
        self.x += self.vx * dt
        self.y += self.vy * dt
        self.a_long = (vl_new - vl) / dt
        self.a_lat = a_lat

        # slide state with hysteresis
        speed = math.hypot(vl_new, vt_new)
        self.slip = math.degrees(math.atan2(abs(vt_new), max(abs(vl_new), 1.0)))
        if not self.sliding and ((self.slip > 5.0 and abs(vt_new) > 1.5) or abs(vt_new) > 4.0 or (long_slip and speed > 5)):
            self.sliding = True
        elif self.sliding and self.slip < 2.5 and abs(vt_new) < 1.5 and not long_slip:
            self.sliding = False

        # tyre wear
        usage = min(1.5, math.hypot(a_tyre, a_lat) / max(grip, 1e-3))
        rate = ALL_TYRES.get(self.compound, TYRES["medium"])[1] * self.wear_m
        if SIM.weather is not None:
            rate *= WX.wet_wear(self.compound, self.local_wet if SIM.adaptive else SIM.weather.w)
        wear = (0. if SIM.adaptive else self.wear) + rate * WEAR_BASE * speed * dt * (0.25 + 0.75 * usage * usage)
        if self.sliding:
            wear += rate * 0.0010 * abs(vt_new) * dt + (0.0004 * speed * dt if long_slip else 0)
        if self.surface == "grass":
            wear += 0.00002 * speed * dt
        if SIM.adaptive:
            DYN.update_wheels(self, dt, usage, wear, SIM.conditions.temp, self.local_wet)
        else:
            self.wear = min(wear, 1.0)

    # ---- pit-lane autopilot ----
    def held(self):
        return SIM.car_held(self)

    def finished(self):
        return (SIM.phase == "race" and SIM.director is not None and self.name in SIM.director.finish)

    def begin_serve(self):
        """Stopped in the box during a race: serve every time penalty owed, stationary, before the crew starts work."""
        if self.penalty > 0.05 and self.pen_left <= 0 and SIM.rules == "race" and SIM.phase == "race" and not self.finished():
            self.pen_left = self.penalty
            event("penalty", "%s serving a %.0f s penalty in the pit box" % (self.name, self.penalty), car=self.id)

    def serve_tick(self, dt):
        """Count down a penalty being served. True while the car must stay put."""
        if self.pen_left <= 0:
            return False
        d = min(dt, self.pen_left)
        self.pen_left -= d
        self.penalty = max(0.0, self.penalty - d)
        self.pen_served += d
        if self.pen_left <= 1e-6:
            self.pen_left = 0.0
            self.penalty = 0.0 if self.penalty < 1e-3 else round(self.penalty, 3)
            self.pen_served = round(self.pen_served, 3)
            event("pit", "%s has served the penalty: the crew goes to work" % self.name, car=self.id)
        return True

    def log_violation(self, kind, pen):
        """Remember where on the map a penalty was given (race only, last 100 per car)."""
        if SIM.rules != "race" or SIM.phase != "race":
            return
        t0 = SIM.director.race_t0 if SIM.director is not None else None
        lap = self.laps if self.finished() else self.laps + 1
        self.viol_log.append({"kind": kind, "pen": pen, "lap": lap, "t": round(SIM.t - (t0 or 0.0), 1),
                              "s": round(self.s), "x": round(self.x, 1), "y": round(self.y, 1)})
        del self.viol_log[:-100]

    def owed_note(self):
        """Tail for a penalty event: where it will be paid."""
        if self.finished():
            return ", added to race time"
        return ", to serve at the next stop" if SIM.rules == "race" else ""

    def box_wait(self, bu):
        """One pit box per team: is a teammate in it? (then this car waits short of it). Announced once a stop."""
        mate = SIM.box_mate(self)
        if mate is None:
            self.box_waited = False
            return False
        if not getattr(self, "box_waited", False) and self.pit_u > bu - 60.0:
            self.box_waited = True
            event("pit", "%s waits: %s is in the team's box" % (self.name, mate.name), car=self.id)
        return True

    def step_pit(self, dt):
        host = getattr(self.worker, "host", None)
        if isinstance(host, BotHost) and host.api is None and host.busy_since is not None:
            return  # don't run the v1 crew while a restored v2/v3 bot is loading
        if self.api >= 2:
            return self.step_pit_v2(dt)
        legacy = SIM.rules == "race"   # v1 bots in a real race: the old crew, deliberately slow
        bu = track.box_u(self.slot)
        lim = V2["legacy_pit_speed"] if legacy else PIT_SPEED
        if self.status == "pit_in":
            # stop at the box (or short of it while the teammate is in it: one box per team)
            taken = self.box_wait(bu)
            stop_u = bu - BOX_QUEUE_M if taken else bu
            ahead = SIM.lane_ahead(self)
            blocked = ahead is not None and ahead - V2["pit_queue_gap"] < stop_u
            if blocked:
                stop_u = ahead - V2["pit_queue_gap"]
            dist = stop_u - self.pit_u
            v_stop = math.sqrt(max(0.0, 2 * 9.0 * max(dist, 0)))
            target = min(lim, v_stop)
            if self.pit_v > target:
                self.pit_v = max(target, self.pit_v - 30.0 * dt)
            else:
                self.pit_v = min(target, self.pit_v + 10.0 * dt)
            if taken or blocked:
                # Braking alone can overshoot when a queue forms mid-approach.
                self.pit_v = min(self.pit_v, max(0.0, dist / dt))
            elif dist <= 0.05:
                self.pit_u = bu
                self.pit_v = 0.0
                self.status = "boxed"
                if legacy:
                    t = V2["legacy_stop_s"] + V2["legacy_repair_per_damage_s"] * self.damage
                else:
                    t = P["pit_stop_time"] + P["repair_time_per_damage"] * self.damage
                self.fuel_kg = SIM.refuel_need(self)
                t = max(t + self.fuel_kg / END.REFUEL_KG_S, RELIEF.arrive(self))
                self.serviced = False
                self.box_timer = t
                self.pit_stops += 1
                self.begin_serve()
                old = self.compound
                new = self.next_tyre if self.next_tyre in TYRES else "medium"
                if legacy and SIM.weather is not None:
                    new = SIM.weather.legacy_tyre(new)
                event("pit", "%s pit stop: %s → %s (%.1fs)" % (self.name, old, new, t), car=self.id)
        elif self.status == "boxed":
            self.pit_v = 0.0
            held = SIM.car_held(self)
            # grid start: everyone waits in their box; single-car quali: only the car on its run may leave
            if not held and not self.serve_tick(dt):
                self.box_timer -= dt
            if self.box_timer <= 0 and not held and legacy and SIM.lane_busy(self, V2["legacy_clear_s"]):
                held = True   # the legacy crew waits for a big gap before releasing
            if self.box_timer <= 0 and not held and not self.serviced:     # the crew's work, once: before a driver change
                self.serviced = True                                       # that may put a bot of another API in the car
                if SIM.endurance:
                    SIM.refuel(self)
                self.compound = self.next_tyre if self.next_tyre in TYRES else "medium"
                if legacy and SIM.weather is not None:
                    self.compound = SIM.weather.legacy_tyre(self.compound)
                DYN.reset_tyres(self)
                if SIM.vdyn:
                    VEH.reset_tyres(self)
                    if SIM.refuels():
                        SIM.fuel_car(self)
                self.tyre_laps0 = self.laps
                self.damage = 0.0
            if self.box_timer <= 0 and not held and not RELIEF.hold(self):
                self.status = "pit_out"
        elif self.status == "pit_out":
            target = lim
            ahead = SIM.lane_ahead(self)
            if ahead is not None:
                room = max(0.0, ahead - V2["pit_queue_gap"] - self.pit_u)
                target = min(lim, math.sqrt(max(0.0, 2 * 9.0 * room)), room / max(dt, 1e-3))
            if self.pit_v > target:
                self.pit_v = max(target, self.pit_v - 30.0 * dt)
            else:
                self.pit_v = min(target, self.pit_v + 9.0 * dt)
            if ahead is not None:
                self.pit_v = min(self.pit_v, room / dt)
            if self.pit_u >= track.pit_len - 0.5:
                # release onto the track
                self.status = "track"
                x, y, hd = track.point_at(track.pit_s(track.pit_len), 0.0)
                self.x, self.y, self.h = x, y, hd
                self.vx, self.vy = math.cos(hd) * self.pit_v, math.sin(hd) * self.pit_v
                self.idx, self.s, self.lat = track.project(x, y, track.idx_at(track.pit_s(track.pit_len)), 4)
                self.ghost = True
                self.exit_ghost = PIT_EXIT_GHOST_S
                return
        self._move_on_rails(dt)

    def step_pit_v2(self, dt):
        """API v2 pit stop: you drive the car down the lane (throttle/brake on rails, limiter automatic), stop on
        your box mark (graded), the crew does what `service` asked, then you choose when to `release`."""
        bu = track.box_u(self.slot)
        if self.status == "pit_in":
            self.pit_v = v = self.lane_speed(dt, bu)
            err = self.pit_u - bu
            if err > 12.0:                                                 # drove straight past the box: no service
                self.status = "pit_out"
                event("pit", "%s drove past their pit box" % self.name, car=self.id)
            elif (v < 0.1 and abs(err) <= V2["park_window_m"] or (v < 0.1 and err > V2["park_window_m"])) \
                    and not self.box_wait(bu):
                self.park(err)
                return
        elif self.status == "boxed":
            self.pit_v = 0.0
            if self.held():
                return
            if self.serve_tick(dt):              # serving a time penalty: nobody touches the car
                return
            if self.service_left > 0:
                self.service_left -= dt
                sv = self.pit_svc
                if not self.serviced and sv and sv.get("g") and self.service_left <= sv.get("po", 0.0):
                    self.finish_service(keep=True)   # the work's done in the garage: it's pushed out already fixed
                if self.service_left <= 0:
                    if not self.serviced:
                        self.finish_service()
                    self.service_left = 0.0
                return
            if RELIEF.hold(self):
                return
            rel = self.release
            self.box_idle = getattr(self, "box_idle", 0.0) + dt
            limit = V2["box_hold_mate_s"] if SIM.mate_queued(self) else V2["box_hold_max_s"]
            forced = rel is not True and self.box_idle >= limit   # a car can't sit in the box and block the lane
            if forced:
                event("pit", "%s: the crew sends it out of the box" % self.name, car=self.id)
            if forced or rel is True or (rel == "auto" and not SIM.lane_busy(self, V2["auto_release_gap_s"])):
                self.box_idle = 0.0
                if rel is True and not self.finished() and SIM.lane_busy(self, 1.5, behind=30.0):
                    self.penalty += V2["unsafe_release_penalty_s"]
                    self.log_violation("unsafe release", V2["unsafe_release_penalty_s"])
                    event("penalty", "%s: unsafe release, +%.0f s%s" % (self.name, V2["unsafe_release_penalty_s"], self.owed_note()), car=self.id)
                self.status = "pit_out"
            return
        elif self.status == "pit_out":
            self.pit_v = self.lane_speed(dt, None)
            if self.pit_u >= track.pit_len - 0.5:
                self.status = "track"
                self.lane_still, self.lane_push = 0.0, False
                x, y, hd = track.point_at(track.pit_s(track.pit_len), 0.0)
                self.x, self.y, self.h = x, y, hd
                self.vx, self.vy = math.cos(hd) * self.pit_v, math.sin(hd) * self.pit_v
                self.idx, self.s, self.lat = track.project(x, y, track.idx_at(track.pit_s(track.pit_len)), 4)
                self.ghost = True
                self.exit_ghost = PIT_EXIT_GHOST_S
                return
        self.check_pit_speed()
        self._move_on_rails(dt)

    def lane_speed(self, dt, box):
        """Speed along the pit lane: your throttle/brake (no limiter: your speed, your problem), single file
        in the fast lane. Sitting still for lane_stall_s with nothing in the way gets you pushed by the
        marshals (to your box on the way in, to the exit on the way out), so one car can never block the lane."""
        a = V2["pit_throttle_accel"] * max(0.0, self.throttle) - V2["pit_brake_accel"] * self.brake
        v = min(max(0.0, self.pit_v + a * dt), V2["pit_max_speed"])
        if self.api >= 3 and not self.manual_pit:
            remaining = max(0., box - self.pit_u) if box is not None else math.inf
            target = min(PIT_SPEED, math.sqrt(16 * remaining), remaining / dt)
            v = min(V2["pit_max_speed"], clamp(target, max(0., self.pit_v - V2["pit_brake_accel"] * dt),
                      self.pit_v + V2["pit_throttle_accel"] * dt))
        if self.lane_push:
            if box is None:
                v = 0.9 * PIT_SPEED
            else:
                rem = max(0.0, box - self.pit_u)
                v = min(0.9 * PIT_SPEED, math.sqrt(8.0 * rem), rem / max(dt, 1e-3))
        ahead = SIM.lane_ahead(self)
        room = None if ahead is None else ahead - self.pit_u - V2["pit_queue_gap"]
        if box is not None and self.box_wait(box):         # one box per team: queue behind the teammate in it
            wait = box - BOX_QUEUE_M - self.pit_u
            room = wait if room is None else min(room, wait)
        if room is not None:
            v = min(v, max(0.0, room / max(dt, 1e-3)))
        if v < 0.1 and (room is None or room > 1.0) and (box is None or self.pit_u < box - V2["park_window_m"]):
            self.lane_still += dt
            if self.lane_still >= V2["lane_stall_s"] and not self.lane_push:
                self.lane_push = True
                event("pit", "%s stopped in the pit lane: the marshals push it %s" % (
                    self.name, "to the pit exit" if box is None else "to its box"), car=self.id)
        else:
            self.lane_still = 0.0
        return v

    def check_pit_speed(self):
        """Over the limit between the speed-limit lines = time penalty: +15 s, and +25 s more if > 10 km/h over."""
        if not (V2["pit_limit_from_u"] <= self.pit_u <= track.pit_len - V2["pit_limit_to_end_m"]):
            return
        over = self.pit_v - PIT_SPEED
        if over <= V2["pit_speed_tolerance"]:
            return
        tier = 2 if over * 3.6 > V2["pit_speeding_bad_kmh"] else 1
        done = getattr(self, "speeding_tier", 0)
        if tier > done and not self.finished():
            pen = V2["pit_speeding_penalty_s"] if done == 0 else 0.0
            if tier == 2:
                pen += V2["pit_speeding_bad_penalty_s"]
            self.speeding_tier = tier
            self.penalty += pen
            self.log_violation("pit lane speeding", pen)
            event("penalty", "%s: speeding in the pit lane (%.0f km/h), +%.0f s%s" % (self.name, self.pit_v * 3.6, pen,
                  ", to serve at this stop" if self.status == "pit_in" and SIM.rules == "race" else self.owed_note()), car=self.id)

    def park(self, err):
        """Stopped near the box: grade the stop, start the service the bot asked for."""
        bu = track.box_u(self.slot)
        e = abs(err)
        if err > V2["park_window_m"]:
            extra = V2["park_pushback_s"]                      # overshot: the crew pushes the car back
        elif e <= V2["park_free_m"]:
            extra = 0.0
        elif e <= 2.0:
            extra = V2["park_per_m_s"] * (e - V2["park_free_m"])
        else:
            extra = V2["park_far_s"]
        sv = self.service or {}
        tyres = sv.get("tyres", 4)
        comp = sv.get("compound", self.next_tyre if self.next_tyre in ALL_TYRES else self.compound)
        if tyres == 2 and comp != self.compound:
            tyres = 4                                          # two-tyre stops keep the same compound
        if SIM.parts_damage:   # component damage: the crew repairs what it is asked to (True = everything), each part its own time
            repair = DMG.to_repair(self, sv.get("repair", True))
            rep_t = DMG.repair_time(self, repair)
        else:
            repair = sv.get("repair", True) and self.damage > 0
            rep_t = V2["repair_per_damage_s"] * self.damage if repair else 0.0
        t = V2["service_reaction_s"] + extra
        t += {0: 0.0, 2: V2["service_2_tyres_s"], 4: V2["service_4_tyres_s"]}[tyres]
        t += rep_t
        change = RELIEF.arrive(self)
        self.fuel_kg = SIM.refuel_need(self)
        fuel_s = self.fuel_kg / END.REFUEL_KG_S
        t = max(t + fuel_s, change)
        garage = SIM.parts_damage and rep_t > GARAGE_REPAIR_S   # a long rebuild: pushed back into the garage and out again
        if garage:
            t += 2 * GARAGE_PUSH_S
        fix = [k for k in (repair if isinstance(repair, (list, tuple)) else DMG.REPAIRABLE if repair else ())
               if self.parts.get(k, 0.0) > 0.02] if SIM.parts_damage else []
        self.pit_svc = {"T": round(t, 2), "ty": tyres, "wm": sum(1 << i for i in self.tyre_pick(tyres)),
                        "nose": int(any(k.startswith("front_wing") for k in fix)), "rep": fix or None,
                        "g": int(bool(garage)), "pi": GARAGE_PUSH_S if garage else 0.0, "po": GARAGE_PUSH_S if garage else 0.0,
                        "park": round(extra, 2), **({"fuel": round(fuel_s, 1)} if fuel_s > 0 else {}), **({"drv": 1} if self.taking else {})}
        self.pit_u, self.pit_v = bu, 0.0
        self._pose_from_pit()
        self.vx = self.vy = self.omega = 0.0
        self.status = "boxed"
        self.lane_still, self.lane_push = 0.0, False
        self.box_idle = 0.0
        self.service_left = t
        self.serviced = False
        self._plan = (tyres, comp, repair)
        self.pit_stops += 1
        self.park_err = err
        self.begin_serve()
        what = [k for k, on in (("repair", repair), ("driver change", self.taking), ("refuelling", fuel_s > 0),
                                ("+%.1fs parking" % extra, extra)) if on]
        event("pit", "%s pit stop: %s, parked %+.2f m, %s(%.1fs)" % (       # static/js/pit-service.js reads this line
            self.name, "%d tyres %s" % (tyres, comp) if tyres else "no tyres", err, "".join(x + " " for x in what), t), car=self.id)
        if garage:
            event("pit", "%s is pushed back into the garage for repairs" % self.name, car=self.id)

    def tyre_pick(self, tyres):
        """Which wheels (0..3 = FL FR RL RR) get new tyres: all four, or the punctured ones first, then the most worn."""
        if tyres >= 4:
            return [0, 1, 2, 3]
        if tyres <= 0:
            return []
        punct = [i for i, k in enumerate(DMG.TYRE_KEYS) if self.parts[k] > 0.0 or self.leak[i] > 0.0]
        return sorted(range(4), key=lambda i: (i not in punct, -self.wears[i]))[:2]

    def finish_service(self, keep=False):
        tyres, comp, repair = self._plan or (4, self.next_tyre, True)
        if tyres == 4:
            self.compound, self.wear, self.tyre_laps0 = comp, 0.0, self.laps
        elif tyres == 2:
            self.wear *= V2["two_tyre_wear_keep"]
        punct = [i for i, k in enumerate(DMG.TYRE_KEYS) if self.parts[k] > 0.0 or self.leak[i] > 0.0]
        if SIM.vdyn and tyres:                      # the new tyres come out of the blankets, without flat spots or blisters
            VEH.reset_tyres(self, self.tyre_pick(tyres))
        if SIM.vdyn and SIM.refuels():
            SIM.fuel_car(self)
        if tyres == 2 and punct and SIM.adaptive:   # two new tyres: the punctured ones first, then the most worn
            pick = self.tyre_pick(2)
            for i in pick:
                self.temps[i], self.wears[i] = 72., 0.
            self.wear = sum(self.wears) / 4
            DMG.new_tyres(self, pick)
        else:
            if SIM.adaptive:
                DYN.reset_tyres(self, tyres)
            if tyres == 4:
                DMG.new_tyres(self, range(4))
            elif tyres == 2:
                DMG.new_tyres(self, punct[:2])
        if repair is True or (repair and not SIM.parts_damage):
            self.damage = 0.0
        elif repair:
            DMG.repair(self, repair)
        if SIM.endurance:
            SIM.refuel(self)
        if not keep:
            self.service_left = 0.0
        self.serviced = True

    def _move_on_rails(self, dt):
        prev_s = self.s
        prev_u = self.pit_u
        self.pit_u = min(self.pit_u + self.pit_v * dt, track.pit_len)
        key = (self.pit_u, self.pit_blend, self.slot, id(track))
        if key == self._rail_key:            # standing still in the lane or the box: same pose as last tick
            self.vx = self.vy = self.omega = 0.0
        else:
            old = (self.x, self.y, self.h)
            self._pose_from_pit()
            if self.pit_v < 0.1:
                self.h = old[2]
            self.vx = (self.x - old[0]) / dt
            self.vy = (self.y - old[1]) / dt
            self.omega = wrap_angle(self.h - old[2]) / dt
            self._rail_key = key
        self.drs = 0.0
        self.sliding = False
        self.surface = "asphalt"
        self.after_move(prev_s, prev_u)

    def after_move(self, prev_s, prev_u=None):
        ds = self.s - prev_s
        if ds < -L / 2:
            ds += L
        elif ds > L / 2:
            ds -= L
        self.dist += ds
        # sector splits at a third and two thirds of the lap (team radio: purple / green sectors in qualifying)
        if self.lap_start is not None and len(self.sec_now) < 2:
            third = (len(self.sec_now) + 1) / 3.0 * L
            if prev_s < third <= self.s:
                self.sec_now.append(SIM.t - self.lap_start)
        # checkpoints and lap counting
        for i, frac in enumerate((0.25, 0.5, 0.75)):
            if abs(self.s - frac * L) < 40:
                self.cp[i] = True
        crossed = (prev_u < track.pit_timing_u <= self.pit_u if prev_u is not None
                   else prev_s > 0.8 * L and self.s < 0.2 * L)
        if crossed:
            self.crossing_fraction = ((track.pit_timing_u - prev_u) / (self.pit_u - prev_u)
                                      if prev_u is not None else (L - prev_s) / (L - prev_s + self.s))
            self.last_lap_flying = self.flying and self.status == "track"
            now = SIM.t
            if all(self.cp) and self.lap_start is not None:
                self.laps += 1
                lt = now - self.lap_start
                self.last_lap = lt
                best = self.best_lap is None or lt < self.best_lap
                if best:
                    self.best_lap = lt
                event("lap", "%s lap %d — %s%s" % (self.name, self.laps, fmt_time(lt), " (PB)" if best else ""), car=self.id)
                if SIM.rules == "race" and SIM.phase == "race":
                    self.lap_log.append({"lap": self.laps, "time": round(lt, 3)})
                    del self.lap_log[:-200]          # an endurance race has well over a thousand
            elif all(self.cp):
                self.laps += 1
                if SIM.rules == "race" and SIM.phase == "race":
                    self.lap_log.append({"lap": self.laps, "time": None})
                event("lap", "%s lap %d" % (self.name, self.laps), car=self.id)
            if len(self.sec_now) == 2 and self.last_lap and self.flying:
                self.sec_last = [self.sec_now[0], self.sec_now[1] - self.sec_now[0], self.last_lap - self.sec_now[1]]
            else:
                self.sec_last = None
            self.sec_now = []
            self.lap_start = now
            self.deploy_lap = 0.0                  # ERS: a fresh 4 MJ allowance every lap
            self.flying = self.status == "track"   # lap started at speed on track (not from the pit lane)
            self.cp = [False, False, False]
        elif prev_u is None and prev_s < 0.2 * L and self.s > 0.8 * L:
            self.cp = [False, False, False]  # went backwards over the line

    def update_track_info(self):
        # cars move < 1 m per step and points are 4 m apart, so a small search window is plenty;
        # fall back to a wide search if the car somehow ended up far from its last index
        i, s, lat = track.project(self.x, self.y, self.idx, 4)
        px, py = track.pts[i]
        if (self.x - px) ** 2 + (self.y - py) ** 2 > 40.0 ** 2:
            i, s, lat = track.project(self.x, self.y, self.idx, 25)
        self.idx, self.s, self.lat = i, s, lat
        a = abs(self.lat)
        self.surface = "asphalt" if a <= HALF_WIDTH else "kerb" if a <= HALF_WIDTH + KERB else "grass"

    def public(self):
        return {
            "id": self.id, "name": self.name, "owner": self.owner, "car_number": self.num, "x": self.x, "y": self.y, "heading": self.h,
            "vx": self.vx, "vy": self.vy, "speed": self.speed, "yaw_rate": self.omega,
            "s": self.s, "lateral_offset": self.lat, "laps": self.laps, "dist": self.dist,
            "status": self.status, "in_pit": self.status != "track", "ghost": self.ghost,
            "sliding": self.sliding, "tyre": self.compound, "tyre_wear": self.wear, "damage": self.damage,
            "drs": self.drs * 100, "hitbox": {"length": P["length"], "width": P["width"],
                                                "corners": [list(p) for p in self.corners()]},
        }


def car_full(car, sim):
    d = car.public()
    fx, fy = math.cos(car.h), math.sin(car.h)
    hd = track.hd[car.idx]
    d.update({
        "v_long": car.vx * fx + car.vy * fy, "v_lat": -car.vx * fy + car.vy * fx,
        "accel_long": car.a_long, "accel_lat": car.a_lat,
        "throttle": car.throttle, "brake": car.brake, "steer": car.steer,
        "slip_angle_deg": car.slip, "surface": car.surface, "on_track": car.surface != "grass",
        "track_heading": hd, "heading_error": wrap_angle(car.h - hd),
        "lap_progress": car.s / L, "lap_time": (sim.t - car.lap_start) if car.lap_start is not None else None,
        "last_lap": car.last_lap, "best_lap": car.best_lap, "grip_now": car.grip(),
        "tyre_grip_factor": car.contact_grip(),
        "next_tyre": car.next_tyre,
        "pit_stops": car.pit_stops, "collisions": car.collisions, "pit_requested": car.pit_req,
        "distance_to_pit_entry": (track.pit_entry_s - car.s) % L,
        "position": getattr(car, "position", None),
        "_idx": car.idx,
    })
    return d


def fmt_time(t):
    if t is None:
        return "—"
    m = int(t // 60)
    return "%d:%06.3f" % (m, t - 60 * m)


# ---------------- collisions ----------------
def obb_axes(car):
    c, s = math.cos(car.h), math.sin(car.h)
    return [(c, s), (-s, c)]


def sat(a, b):
    ca, cb = a.corners(), b.corners()
    best = None
    for ax in obb_axes(a) + obb_axes(b):
        pa = [p[0] * ax[0] + p[1] * ax[1] for p in ca]
        pb = [p[0] * ax[0] + p[1] * ax[1] for p in cb]
        o = min(max(pa), max(pb)) - max(min(pa), min(pb))
        if o <= 0:
            return None
        if best is None or o < best[0]:
            best = (o, ax)
    depth, n = best
    dx, dy = b.x - a.x, b.y - a.y
    if dx * n[0] + dy * n[1] < 0:
        n = (-n[0], -n[1])
    # contact point: corners of one inside the other
    pts = [p for p in cb if inside(a, p)] + [p for p in ca if inside(b, p)]
    if pts:
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
    else:
        cx, cy = (a.x + b.x) / 2, (a.y + b.y) / 2
    return depth, n, (cx, cy)


def inside(car, p):
    c, s = math.cos(car.h), math.sin(car.h)
    dx, dy = p[0] - car.x, p[1] - car.y
    lx = dx * c + dy * s
    ly = -dx * s + dy * c
    return abs(lx) <= P["length"] / 2 and abs(ly) <= P["width"] / 2


def cross(ax, ay, bx, by):
    return ax * by - ay * bx


def resolve_pair(a, b, depth, n, cp):
    ma, mb = a.mass, b.mass
    ia, ib = INERTIA * ma / P["mass"], INERTIA * mb / P["mass"]
    inv_mass = 1 / ma + 1 / mb
    a.x -= n[0] * depth * mb / (ma + mb)
    a.y -= n[1] * depth * mb / (ma + mb)
    b.x += n[0] * depth * ma / (ma + mb)
    b.y += n[1] * depth * ma / (ma + mb)
    rax, ray = cp[0] - a.x, cp[1] - a.y
    rbx, rby = cp[0] - b.x, cp[1] - b.y
    va = (a.vx - a.omega * ray, a.vy + a.omega * rax)
    vb = (b.vx - b.omega * rby, b.vy + b.omega * rbx)
    rvx, rvy = vb[0] - va[0], vb[1] - va[1]
    vn = rvx * n[0] + rvy * n[1]
    if vn >= 0:
        return 0.0
    ran = cross(rax, ray, n[0], n[1])
    rbn = cross(rbx, rby, n[0], n[1])
    e = 0.25
    j = -(1 + e) * vn / (inv_mass + ran * ran / ia + rbn * rbn / ib)
    # friction
    tx, ty = -n[1], n[0]
    vt = rvx * tx + rvy * ty
    rat = cross(rax, ray, tx, ty)
    rbt = cross(rbx, rby, tx, ty)
    jt = -vt / (inv_mass + rat * rat / ia + rbt * rbt / ib)
    jt = clamp(jt, -0.3 * j, 0.3 * j)
    ix, iy = n[0] * j + tx * jt, n[1] * j + ty * jt
    a.vx -= ix / ma
    a.vy -= iy / ma
    b.vx += ix / mb
    b.vy += iy / mb
    a.omega_ext -= cross(rax, ray, ix, iy) / ia * 0.6
    b.omega_ext += cross(rbx, rby, ix, iy) / ib * 0.6
    dva, dvb = j / ma, j / mb          # the lighter car is thrown (and hurt) more
    if SIM.parts_damage:
        tb = DMG.contact(a, b, cp, dva, -vn, dvb)
        if tb:
            hit, vic, where = tb
            event("crash", "T-BONE: %s into the %s of %s" % (hit.name, {"front": "nose", "back": "tail", "middle": "side"}[where], vic.name), car=vic.id)
    else:
        a.damage = min(1.0, a.damage + max(0, dva - 2.0) / 70)
        b.damage = min(1.0, b.damage + max(0, dvb - 2.0) / 70)
    return max(dva, dvb)


def barrier_collide(car):
    """The car against the tyre walls (race/barriers.py): a spring-damper with high friction that soaks up the hit.
    Returns the finished hit (or None); its damage is the concrete's model fed a softer hit (the tyres' deceleration)."""
    r = BARRIERS.collide(car, 1.0 / PHYS_HZ, car.mass, INERTIA * car.mass / P["mass"], cross)
    if r is None:
        return None
    hit = r["hit"]
    if SIM.parts_damage:
        if hit > DMG.WALL_V0:
            DMG.wall(car, r["pos"], hit)
    elif hit > 2.0:
        car.damage = min(1.0, car.damage + (hit - 2.0) / 60)
    return r


def wall_collide(car):
    if abs(car.lat) + 3.2 < WALL:   # no corner can reach a wall (half-diagonal of the car is ~3 m)
        return 0.0, None
    m = car.mass
    inertia = INERTIA * m / P["mass"]
    hit = 0.0
    pos = hit_pos = None
    for _ in range(2):
        worst = None
        for (px, py) in car.corners():
            i, s, lat = track.project(px, py, car.idx, 6)
            pen = abs(lat) - WALL
            if pen > 0 and (worst is None or pen > worst[0]):
                sign = 1 if lat > 0 else -1
                n = (-track.nx[i] * sign, -track.ny[i] * sign)  # points back toward the track
                worst = (pen, n, (px, py))
        if worst is None:
            break
        pen, n, (px, py) = worst
        car.x += n[0] * pen
        car.y += n[1] * pen
        rx, ry = px - car.x, py - car.y
        vx = car.vx - car.omega * ry
        vy = car.vy + car.omega * rx
        vn = vx * n[0] + vy * n[1]
        if vn < 0:
            rn = cross(rx, ry, n[0], n[1])
            j = -(1 + 0.3) * vn / (1 / m + rn * rn / inertia)
            tx, ty = -n[1], n[0]
            vt = vx * tx + vy * ty
            rt = cross(rx, ry, tx, ty)
            jt = clamp(-vt / (1 / m + rt * rt / inertia), -0.35 * j, 0.35 * j)
            ix, iy = n[0] * j + tx * jt, n[1] * j + ty * jt
            car.vx += ix / m
            car.vy += iy / m
            car.omega_ext += cross(rx, ry, ix, iy) / inertia * 0.6
            if j / m > hit:
                hit_pos = (px, py)
            hit = max(hit, j / m)
            pos = (px, py)
    if SIM.parts_damage:
        if hit > DMG.WALL_V0:
            DMG.wall(car, hit_pos, hit)
    elif hit > 2.0:
        car.damage = min(1.0, car.damage + (hit - 2.0) / 60)
    return hit, pos


# ---------------- lidar (numpy raycast) ----------------
# static boundary segments: [left edge, right edge, left wall, right wall], flattened per track by set_world()
_N = _SA = _SB = _POLY_OFF = None
_KIND_NAMES = ("edge", "wall", "car")
_HIT_CHARS = "ewc"
RAY_ANGLES = np.array([-math.pi + i * 2 * math.pi / LIDAR_RAYS for i in range(LIDAR_RAYS)])
_LIDAR_W = 40                                     # +-40 points (+-160 m) covers the 150 m range
_WIN = np.arange(-_LIDAR_W, _LIDAR_W)
_STATIC_KINDS = np.repeat(np.array([0, 0, 1, 1]), len(_WIN))


def set_world(new_track=None):
    """Race on `new_track` (a track.Track; None = the Classic). Rebinds track/GEOM/L and the lidar segment
    arrays that the whole module reads. Bots must be respawned afterwards so they get the new geometry."""
    global WORLD, track, GEOM, L, _N, _SA, _SB, _POLY_OFF, BARRIERS, TRACK_VIEW
    t = new_track if new_track is not None else Track()
    g = t.geometry()
    WORLD, track, GEOM, L = t, t, g, t.length
    BARRIERS = BR.Barriers(g, t)                # tyre walls on the outside of corners (race/barriers.py)
    TRACK_VIEW = dict(g, barriers=BARRIERS.layout)   # /api/track: GEOM (what bots get, unchanged) + where the tyres are
    _N = t.n
    _SA = np.concatenate([np.array(g[k], dtype=float) for k in ("left", "right", "wall_left", "wall_right")])
    _SB = np.concatenate([np.roll(np.array(g[k], dtype=float), -1, axis=0) for k in ("left", "right", "wall_left", "wall_right")])
    _POLY_OFF = (np.arange(4) * _N)[:, None]
    _track_profiles(t)
    if "SIM" in globals():
        SIM.debris.clear()      # a new track: no pieces of the last race on it
        for c in SIM.cars.values():
            c.g_load, c.hill_l, c.hill_t = P["g"], 0.0, 0.0
    return t


VREF = DRS_MASK = None


def _track_profiles(t):
    """Reference speed (safety car pace) and DRS straights for the current track."""
    global VREF, DRS_MASK
    n, k = t.n, np.abs(np.array(t.k, dtype=float))
    mu, g, kd = P["mu"] * 0.9, P["g"], P["k_down"]
    den = k - mu * kd
    vc = np.where(den > 1e-6, np.sqrt(mu * g / np.maximum(den, 1e-6)), 90.0).clip(0, 90.0)
    v = vc.copy()
    ds = t.length / n
    for _ in range(2):                       # braking pass backwards around the loop (twice: wraps)
        for i in range(n - 1, -1, -1):
            v[i] = min(v[i], math.sqrt(v[(i + 1) % n] ** 2 + 2 * 30.0 * ds))
    VREF = v.tolist()
    look = max(1, int(round(150.0 / ds)))
    straight = np.array([k[(i + np.arange(look)) % n].max() < 1 / 700 for i in range(n)])
    mask = np.zeros(n, bool)
    need = int(round(250.0 / ds))
    i = 0
    if straight.all():
        mask[:] = True
    else:
        start = int(np.argmin(straight))     # begin scanning at a non-straight point
        run = []
        for j in range(n + 1):
            ii = (start + j) % n
            if j < n and straight[ii]:
                run.append(ii)
            else:
                if len(run) >= need:
                    mask[run] = True
                run = []
    DRS_MASK = mask.tolist()


set_world()


def lidar_scan(car, cars):
    sel = (_POLY_OFF + (car.idx + _WIN) % _N).ravel()
    A, B, kinds = _SA[sel], _SB[sel], _STATIC_KINDS
    owners = None
    extra_a, extra_b, ids = [], [], []
    r2 = (LIDAR_RANGE + 5) ** 2
    for o in cars:
        if o is car or o.status == "boxed" or (o.x - car.x) ** 2 + (o.y - car.y) ** 2 > r2:
            continue
        cs = o.corners()
        extra_a += cs
        extra_b += cs[1:] + cs[:1]
        ids += [o.id] * 4
    if extra_a:
        A = np.concatenate([A, extra_a])
        B = np.concatenate([B, extra_b])
        kinds = np.concatenate([kinds, np.full(len(extra_a), 2)])
        owners = [None] * len(sel) + ids
    ang = RAY_ANGLES + car.h
    dx, dy = np.cos(ang)[:, None], np.sin(ang)[:, None]
    E = B - A
    Q = A - (car.x, car.y)
    ex, ey, qx, qy = E[:, 0], E[:, 1], Q[:, 0], Q[:, 1]
    den = dx * ey - dy * ex
    den[np.abs(den) < 1e-9] = np.nan
    inv = 1.0 / den
    t = (qx * ey - qy * ex) * inv
    u = (qx * dy - qy * dx) * inv
    t[~((t > 0) & (t <= LIDAR_RANGE) & (u >= 0) & (u <= 1))] = np.inf
    j = t.argmin(axis=1)
    best = t[np.arange(LIDAR_RAYS), j]
    hm = np.isfinite(best)
    car.lidar = np.where(hm, best, LIDAR_RANGE).tolist()
    kj = np.where(hm, kinds[j], -1).tolist()
    car.lidar_hit = [_KIND_NAMES[k] if k >= 0 else "none" for k in kj]
    if owners is None:
        car.lidar_car = [None] * LIDAR_RAYS
    else:
        jl = j.tolist()
        car.lidar_car = [owners[jl[r]] if kj[r] == 2 else None for r in range(LIDAR_RAYS)]


WRECK_PENALTY_S = 30.0   # 100% damage: towed back to the box and rebuilt, plus this much on race time
GARAGE_REPAIR_S = 15.0   # a repair longer than this is done in the garage: the crew pushes the car back in, and out after
GARAGE_PUSH_S = 5.0      # s each way
WRECK_TOW_S = 5.0        # component damage (like rally): a wreck lies where it stopped this long before the tow
# Track limits: a wheel is off when its full tread clears the outer edge of the white line. All four off
# in a race = +5 s. One penalty per excursion: the car must have a wheel back on track for TL_REARM_S first.
TL_TYRE_HALF = 0.2       # half a tyre's width
TL_WHEEL_X = P["wheelbase"] / 2
TL_WHEEL_Y = P["width"] / 2 - TL_TYRE_HALF
TL_REARM_S = 1.0

# ---------------- simulation ----------------
class Sim:
    def __init__(self):
        self.adaptive = False  # legacy harnesses opt in explicitly, live servers enable at startup
        self.parts_damage = False   # component damage (race/damage.py); same: opt in, live servers enable at startup
        self.tyre_barriers = False  # tyre walls are physical (race/barriers.py); same: opt in, live servers enable at startup
        self.vdyn = False      # the rigid-body car: yaw, four tyres, gears, fuel (race/vehicle.py); needs adaptive; same opt in
        if "BARRIERS" in globals():
            BARRIERS.clear()
        self.debris = DMG.Debris()  # pieces of cars on the track (component damage only)
        self.conditions = self.condition_key = None
        self.t = 0.0
        self.cars = {}
        self.lock = threading.RLock()
        self.paused = False
        self.speed = 1.0
        self.next_id = 1
        self.ctrl_acc = 0.0
        self._fc = self._snap = None
        self.tick = 0
        self.sparks = []
        self.rate = 1.0
        self.start_at = 0.0     # wall-clock time of the next start (boxed / gridded cars wait until then)
        self.phase = "race"     # race | quali | grid
        self.quali = {}         # car name -> qualifying lap time (no director: practice / tools)
        self.timing = Timing(L)    # 50 m timing points: real time gaps between cars
        self.rules = "practice"     # "race" turns on race rules (legacy v1 pit crew, DRS gating, SC, ...)
        self.director = None        # race/director.py runs the race day (None = old endless race / tools)
        self._radio_tick = -1
        self.sc_on = False          # safety car deployed
        self.radio = new_radio()    # team radio: what the cars report to their pit and the pit answers
        self.weather = None         # race/weather.Weather during quali + race (None = dry, practice)
        self.sc = {}                # safety car state (see sc_* methods)
        self.sc_last_end_lap = -99
        self.drs_from_lap = 0       # no DRS before this leader lap (start, after a safety car)
        self.spins = []             # (t, s) recent spins for the safety car rule
        self.clock = time.time      # wall clock for starts/holds; tests swap in a fake one
        self.rng = random.Random()  # box shuffles, quali order: seedable for reproducible tests

    def free_slot(self, name=None):
        """A car's permanent pit box: the one in SLOTS if it's free, otherwise a random free box
        (not one reserved for another car), which then becomes its permanent box."""
        used = {c.slot for c in self.cars.values()}
        if self.director is not None:
            used |= {c.slot for c in self.director.garage.values()}
        if name and SLOTS.get(name) is not None and SLOTS[name] not in used and 0 <= SLOTS[name] < track.max_boxes:
            return SLOTS[name]
        reserved = {v for k, v in SLOTS.items() if k != name and k.endswith("#1")}   # a team's box is its #1 car's
        free = [i for i in range(track.max_boxes) if i not in used and i not in reserved] or \
               [i for i in range(track.max_boxes) if i not in used]
        if not free:
            return None
        slot = self.rng.choice(free)
        if name:
            SLOTS[name] = slot
            save_json(SLOTS_FILE, SLOTS)
        return slot

    def _reset_car(self, c):
        if isinstance(c.worker, Worker):
            with c.worker.lock:
                c.worker.applied.clear()
                c.worker.latest = None
        c.reset_session()
        self.timing.forget(c.id)   # laps restart at 0: the old crossings would block its timing (no gaps, no DRS)
        c.laps = 0
        c.tyre_laps0 = 0
        c.last_lap = c.best_lap = c.last_crossing = None
        c.lap_log, c.viol_log = [], []
        c.lap_start = None
        c.pit_stops = 0
        c.collisions = 0
        c.dist = 0.0
        c.cp = [False, False, False]
        c.pit_req = False
        c.next_tyre = "medium"
        c.grid_hold = False
        c.flying = False
        c.sec_now, c.sec_last = [], None

    def form_grid(self, cars, order=None, times=None):
        """Line everyone up behind the start line (2 wide, staggered) and hold them. Qualifying order
        (`times`: car name -> lap) unless an explicit order is given."""
        times = self.quali if times is None else times
        if order is None:
            order = sorted(cars, key=lambda c: (times.get(c.name, 1e9), c.owner, c.num))
        STATS.clear()
        self.debris.clear()
        for i, c in enumerate(order):
            s0 = (L - 14.0 - 9.0 * i) % L
            lat = 3.2 if i % 2 == 0 else -3.2
            x, y, hd = track.point_at(s0, lat)
            self._reset_car(c)
            c.status = "track"
            c.x, c.y, c.h = x, y, hd
            c.vx = c.vy = c.omega = c.omega_ext = 0.0
            c.throttle = c.brake = c.steer = 0.0
            c.sliding = False
            c.reset_dynamics()
            c.compound = "medium"
            c.damage = 0.0
            if self.vdyn:
                self.fuel_car(c, "race")
            c.idx, c.s, c.lat = track.global_project(x, y)
            c.update_track_info()
            c.ghost = True
            c.grid_hold = True
            c.dist = -(L - s0) if s0 > L / 2 else s0   # distance from the start line, so standings start in grid order
        self.phase = "grid"
        self.start_at = math.ceil((self.clock() + 45.0) / 300.0) * 300.0   # lights out on the next 5-minute mark
        event("grid", "GRID: " + ", ".join("P%d %s %s" % (i + 1, c.name, fmt_time(times[c.name]) if c.name in times else "no time")
                                           for i, c in enumerate(order)))

    def refuels(self):
        """Practice and qualifying: every stop refuels the car. Never in a race. (The practice server has no sessions:
        its phase stays "race", so the rules decide.)"""
        return self.phase != "race" or self.rules != "race"

    def fuel_car(self, c, phase=None):
        """The crew fuels a car for the session it is in: the whole race distance on the grid (what is left of it after
        a tow), a few laps in practice and qualifying, or what its v4 bot asked for (fuel_load)."""
        phase = phase or ("practice" if PRACTICE else self.phase)
        d = self.director
        laps = None
        if phase in ("race", "grid") and d is not None:
            laps = max(1, d.laps_total - (c.laps if phase == "race" else 0))
        VEH.fill(c, VEH.session_fuel(phase, L, laps, c.fuel_plan))
        self.fuel_goal(c)

    @property
    def endurance(self):
        """The endurance special is on (race/endurance.py): the crew refuels, and drivers change at pit stops."""
        d = self.director
        return self.phase == "race" and d is not None and d.endurance

    def refuel_need(self, c):
        """kg the crew puts in at a stop of the endurance race: up to what its v4 bot asked for, else to the end or a full tank."""
        if not self.vdyn or not self.endurance or c.finished():
            return 0.0
        laps = max(1, self.director.laps_total - c.laps)
        return max(0.0, VEH.session_fuel("race", L, laps, c.fuel_plan) - c.fuel)

    def refuel(self, c):
        kg, c.fuel_kg = (c.fuel_kg if c.fuel_kg is not None else self.refuel_need(c)), None    # what the stop was timed for
        if kg > 0:
            VEH.fill(c, c.fuel + kg)
        self.fuel_goal(c)

    def fuel_goal(self, c):
        """Is what is on board meant to last to the flag? Only then does the engine save fuel by itself (laps_to_go)."""
        d = self.director
        laps = max(1, d.laps_total - c.laps) if d is not None else 1
        c.fuel_to_end = c.fuel_plan is None and VEH.session_fuel("race", L, laps) < VEH.FUEL_TANK - 0.5

    @property
    def hilly(self):
        return track.slope is not None

    def low_fuel(self, c):
        """Does the crew call this car in to refuel? Only where a stop refuels: never in a race."""
        return self.vdyn and self.refuels() and c.status == "track" and VEH.call_in(c, (track.pit_entry_s + PIT_ENTRY_M - c.s) % L, L)

    def laps_to_go(self, c):
        """Laps this car still has to finish, the one it is on included (None outside a race with a set distance)."""
        d = self.director
        if d is None or self.phase != "race" or not self.rules == "race":
            return None
        if d.endurance and not c.fuel_to_end:
            return None          # this tank isn't meant to last to the end: nothing to save fuel for
        return max(0, d.laps_total - c.laps)

    def team(self, owner):
        return sorted((c for c in self.cars.values() if c.owner == owner), key=lambda c: c.num)

    def add_team(self, owner, path):
        """Give a player their cars (all running the same script). Only adds the ones they don't have yet,
        each in a free pit box, so existing cars keep racing untouched."""
        added = []
        with self.lock:
            have = {c.num for c in self.team(owner)}
            if self.director is not None:   # the #2/#3 cars parked in the garage during qualifying still exist
                have |= {c.num for c in self.director.garage.values() if c.owner == owner}
            if self.director is not None and not have:
                used = {c.slot for c in self.cars.values()} | {c.slot for c in self.director.garage.values()}
                full = len(used) >= track.max_boxes
                if full or not self.director.can_join(owner):
                    self.director.pending[owner] = path
                    if full:
                        self.director.waiting.add(owner)
                    return added
                self.director.pending.pop(owner, None)
                self.director.waiting.discard(owner)
            color = ACCOUNTS.get(owner, {}).get("color")
            if not color:   # a new team: the colour most unlike every team's, kept on the account for good
                used = {c.color for c in self.cars.values() if c.owner != owner}
                used |= {a.get("color") for u, a in ACCOUNTS.items() if u != owner and a.get("color")}
                color = fresh_color(used)
                if owner in ACCOUNTS and not PRACTICE and not SUPPORT:
                    with ACC_LOCK:
                        ACCOUNTS[owner]["color"] = color
                        save_json(ACCOUNTS_FILE, ACCOUNTS)
            mates = self.team(owner) + ([c for c in self.director.garage.values() if c.owner == owner]
                                        if self.director is not None else [])
            team_box = mates[0].slot if mates else None     # one pit box per team: every car of the team uses it
            for num in range(1, CARS_PER_PLAYER + 1):
                if num in have:
                    continue
                name = "%s#%d" % (owner, num)
                if team_box is not None:
                    slot = team_box
                else:
                    live = LIVE.get(name)
                    slot = SLOTS.get(name, live.get("slot") if live else None)
                    if (slot is None or not 0 <= slot < track.max_boxes or slot in {c.slot for c in self.cars.values()}
                            or (self.director is not None and any(c.slot == slot for c in self.director.garage.values()))):
                        slot = self.free_slot(name)
                    elif name not in SLOTS:
                        SLOTS[name] = slot
                        save_json(SLOTS_FILE, SLOTS)
                    if slot is None:
                        break
                    team_box = slot
                car = Car(self.next_id, owner, num, path, slot, color)
                self.next_id += 1
                if car.status == "boxed" and name not in LIVE:
                    car.box_timer = 1.0 + 1.5 * len(added)
                self.cars[name] = car
                added.append(car)
        for car in added:
            RELIEF.resume(car)
            car.worker.start()
            event("join", "%s joined (pit box %d)" % (car.name, car.slot + 1), car=car.id)
        return added

    def reload_team(self, owner):
        for car in self.team(owner):
            car.mtime = os.path.getmtime(car.path)
            car.worker.start()
        event("reload", "%s: new script loaded" % owner if PRACTICE else "%s: new script deployed to all %d cars" % (owner, len(self.team(owner))))

    # --- control: build state for each bot that is ready ---
    def world_line(self, cars, trial=False):
        """One JSON line describing every car, shared by all bots this tick (botview.py builds each bot's state)."""
        world = {"type": "tick", "tick": self.tick, "t": self.t, "dt": 1.0 / CTRL_HZ,
                 "cars": [car_full(c, self) for c in cars]}
        if trial or any(c.api >= 2 for c in cars):   # v1 bots never read "x2", so their state is unchanged
            world["x2"] = self.v2_extras(cars, trial)
        if self.conditions and (trial or any(c.api >= 3 for c in cars)):
            env = self.conditions
            world["x3"] = {"cell": DYN.CELL, "map": env.map, "wind": env.wind,
                           "air_temp": env.air, "track_temp": env.temp}
        if trial or any(c.api >= 4 for c in cars):   # API v4: component damage, punctures, engine temperature, debris
            world["x4"] = {"cars": {str(c.id): {"parts": DMG.sparse(c), "engine_temp": round(c.engine_temp, 1),
                                                 "leak": [round(x, 3) for x in c.leak], "visible": DMG.visible(c), "aero": AERO.numbers(c),
                                                 "radio": self.radio.inbox(c.id)} for c in cars},
                           "debris": self.debris.for_bots(), "repair_s": DMG.REPAIR_S, "nose_s": DMG.NOSE_S,
                           "engine_hot": DMG.ENGINE_HOT, "enabled": self.parts_damage, "wind": self.wind_state()}
            if RELIEF.on():              # the endurance race: which driver is in the car (is a new one waiting? BotHost.send)
                for c in cars:
                    world["x4"]["cars"][str(c.id)].update(stint=RELIEF.stint(c))
            if self.vdyn:                # the rigid-body car: fuel, gearbox, each tyre's own state (race/vehicle.py)
                for c in cars:
                    world["x4"]["cars"][str(c.id)]["vdyn"] = {
                        "fuel": VEH.fuel_numbers(c, L), "powertrain": VEH.numbers(c), "wheels": VEH.wheel_numbers(c),
                        "water_mm": round(c.depth, 2), "aquaplaning": round(c.aqua, 3)}
                world["x4"]["vdyn"] = VEH.RULES
        return json.dumps(world, separators=(",", ":")) + "\n"

    def wind_state(self):
        """The track's wind for v4 bots and the viewer: mean vector (m/s, the way the air moves, world x/y), speed, heading (deg)."""
        env = self.conditions
        if env is None:
            return {"speed": 0.0, "dir_deg": 0.0, "vx": 0.0, "vy": 0.0, "storm": 0.0, "air_density": round(AERO.RHO_NEUTRAL, 4)}
        vx, vy = env.wind
        return {"speed": round(math.hypot(vx, vy), 2), "dir_deg": round(math.degrees(math.atan2(vy, vx)) % 360, 1),
                "vx": round(vx, 2), "vy": round(vy, 2), "storm": round(env.storm, 2),
                "air_density": round(AERO.RHO_NEUTRAL * env.rho_rel, 4)}

    def v2_extras(self, cars, trial=False):
        """API v2 sensors, computed once per tick for everyone (botapi/v2.py merges them into each state)."""
        nb = self.timing.neighbours(cars)
        ranked = sorted(cars, key=lambda c: -self.timing.progress(c))
        lead_laps = max((c.laps for c in cars), default=0)
        ext = {}
        for i, c in enumerate(ranked):
            a, ga, b, gb = nb.get(c.id, (None, None, None, None))
            bu = track.box_u(c.slot)
            e = {"slot": c.slot, "box_u": bu, "tyre_age_laps": c.laps - c.tyre_laps0,
                 "car_ahead": a.id if a else None, "gap_ahead": ga, "car_behind": b.id if b else None, "gap_behind": gb,
                 "race_gap": self.timing.race_gap(c, ranked[i - 1]) if i > 0 else None,
                 "leader_gap": self.timing.race_gap(c, ranked[0]) if i > 0 else 0.0,
                 "battery": c.soc / c.ers_cap if c.ers_cap else 0.0,
                 "ers": {"soc": c.soc / c.ers_cap if c.ers_cap else 0.0, "capacity_mj": c.ers_cap / 1e6,
                         "deployed_lap_mj": c.deploy_lap / 1e6,
                         "deploy_left_mj": max(0.0, V2["ers_deploy_per_lap_mj"] - c.deploy_lap / 1e6) if c.ers_cap else 0.0,
                         "power_kw": c.ers_now / 1e3},
                 "setup": c.setup, "mass": c.mass, "penalty_s": c.penalty, "penalty_served_s": c.pen_served,
                 "track_limits": c.track_limits, "off_track": c.off_track,
                 "drs_zone": bool(DRS_MASK[c.idx]) if c.status == "track" else False,
                 "drs_available": (self.drs_ok(c, nb, lead_laps) if self.rules == "race" else bool(DRS_MASK[c.idx]) and c.brake <= 0.05)
                                  if c.status == "track" else False}
            if c.status != "track":
                e["pit"] = {"state": c.status, "u": c.pit_u, "box_u": bu, "error_m": c.pit_u - bu, "speed": c.pit_v,
                            "speed_limit": PIT_SPEED, "timing_u": track.pit_timing_u, "limit_from_u": V2["pit_limit_from_u"],
                            "limit_to_u": track.pit_len - V2["pit_limit_to_end_m"], "lane_length": track.pit_len,
                            "service_left_s": (c.service_left if c.api >= 2 else c.box_timer) if c.status == "boxed" else None,
                            "serviced": c.serviced,
                            "penalty_left_s": c.pen_left if c.status == "boxed" else 0.0,
                            "box_busy": c.status == "pit_in" and self.box_mate(c) is not None}   # teammate in your box: wait
            if trial or c.api >= 3:
                e.update(wake=c.wake, tailwind=c.wind, road_grip=c.road_grip, wetness=c.local_wet,
                         brake_bias=c.brake_bias, optimum_temp=DYN.OPTIMUM[c.compound],
                         wheels={key: dict(temp=c.temps[j], wear=c.wears[j], load=c.loads[j], grip=c.wheel_grip[j])
                                 for j, key in enumerate(DYN.WHEELS)})
                e["ers"].update(temp=c.battery_temp, limit=c.ers_limit)
            ext[str(c.id)] = e
        d = self.director
        time_left = None
        if d is not None and d.phase == "quali":
            time_left = max(0.0, d.t_phase + d.quali_s - self.clock())
        elif self.endurance and d.race_t0 is not None:
            time_left = max(0.0, d.slot["flag_at"] - self.clock())
        session = {"type": "practice" if PRACTICE else self.phase, "race_id": d.slot["race_id"] if d is not None and d.slot else None,
                   "lap": ranked[0].laps if ranked else 0, "laps_total": d.laps_total if d is not None else None,
                   "time_left": time_left, "flag": "chequered" if d is not None and d.flag_t is not None else "green",
                   "lights": 0, "t": self.t, "series": {"F1": "grand_prix", "F3": "f3"}.get(os.environ.get("PITWALL_TIER"), "race_b") if SUPPORT else "practice" if PRACTICE else "grand_prix"}
        if d is not None and d.endurance:
            session.update(endurance=True, points_x=END.points_x(d.slot))
        pit_lane = [{"id": c.id, "status": c.status, "u": c.pit_u, "speed": c.speed}
                    for c in cars if c.status in ("pit_in", "boxed", "pit_out")]
        out = {"session": session, "cars": ext, "pit_lane": pit_lane, "rules": V2}
        if self.weather is not None:
            fc = getattr(self, "_fc", None)
            if fc is None or fc[2] is not self.weather or self.t - fc[0] >= 1.0:
                self._fc = fc = (self.t, self.weather.forecast(), self.weather)
            out["weather"] = dict(self.weather.public(), forecast=fc[1])
        else:
            out["weather"] = {"rain": 0.0, "wetness": 0.0, "kind": "none", "sky": "fair", "grip": {k: WX.grip_at(k, 0.0) for k in WX.GRIP}, "forecast": []}
        session["sc"] = {"on": self.sc_on, "ending": bool(self.sc.get("ending")) if self.sc_on else False}
        session["drs_from_lap"] = self.drs_from_lap
        return out

    def apply_controls(self, car, c):
        if getattr(car, "wreck_at", None) is not None:   # wrecked, waiting for the truck: nobody is driving it
            car.throttle, car.brake, car.steer, car.drs_cmd, car.pit_req = 0.0, 1.0, 0.0, 0.0, False
            car.ers_cmd = 0.0
            return
        if c is None:
            # Brake until a fresh decision arrives.
            car.throttle, car.brake, car.steer = 0.0, 0.4, 0.0
            car.drs_cmd = car.ers_cmd = 0.0
            car.pit_req = car.release = car.manual_pit = False
            car.brake_bias, car.service = .5, {}
            car.gear_cmd = None      # automatic shifts (race/vehicle.py)
            return
        if car.api >= 2:
            return self.apply_controls_v2(car, c)
        car.throttle = clamp(num(c.get("throttle", 0)), -1, 1)
        car.brake = clamp(num(c.get("brake", 0)), 0, 1)
        car.steer = clamp(num(c.get("steer", 0)), -1, 1)
        car.drs_cmd = clamp(num(c.get("drs", 0)), 0, 100) / 100.0
        car.pit_req = bool(c.get("pit", False)) or self.low_fuel(car)
        tyre = c.get("tyre", c.get("tire"))
        if isinstance(tyre, str) and tyre.lower() in TYRES:
            car.next_tyre = tyre.lower()

    def race_rules(self, cars):
        """20 Hz under race rules: weather, DRS gating, safety car."""
        dt = 1.0 / CTRL_HZ
        if self.weather is not None:
            on = sum(1 for c in cars if c.status == "track")
            self.weather.hold = self.phase == "quali"
            if self.weather.hold:          # the same weather for every lap: its clock runs from when the grid forms
                d = self.director
                self.weather.lead = max(0.0, d.t_phase + d.quali_s - self.clock()) if d is not None else 0.0
            else:
                self.weather.lead = 0.0
                self.weather.step(dt, on / 33.0)
        nb = self.timing.neighbours(cars)
        self._nb = nb
        leader_laps = max((c.laps for c in cars), default=0)
        for c in cars:
            if c.drs_cmd > 0 and not self.drs_ok(c, nb, leader_laps):
                c.drs_cmd = 0.0
        if self.phase == "race":
            self.sc_rules(cars, nb, leader_laps)

    def drs_ok(self, c, nb, leader_laps):
        if c.status != "track" or c.brake > 0.05 or not DRS_MASK[c.idx]:
            return False
        if self.phase == "quali":
            return True
        if self.phase != "race" or self.sc_on or leader_laps + 1 < 3 or leader_laps < self.drs_from_lap:
            return False
        if self.weather is not None and self.weather.slippery():
            return False
        a, gap, _, _ = nb.get(c.id, (None, None, None, None))
        return a is not None and gap is not None and gap <= 1.0

    # ---- safety car ----
    def sc_cap(self, car):
        base = min(0.62 * VREF[car.idx], 50.0)
        nb = getattr(self, "_nb", {})
        a, gap, _, _ = nb.get(car.id, (None, None, None, None))
        return base * 1.2 if gap is not None and gap > 2.5 else base

    def drop_lap(self, car):
        """The lap this car is on doesn't count: it is about to be moved without driving the rest of it."""
        car.cp = [False] * 3
        car.lap_start = None
        car.flying = False
        self.timing.forget(car.id)

    def reset_to_box(self, car, wait=2.0):
        """Put a car straight in its pit box because its owner or race control asked. One that is already standing
        there drove its lap and keeps it."""
        if car.status != "boxed":
            self.drop_lap(car)
        change = RELIEF.arrive(car)
        car.put_in_box(wait=max(wait, change))
        if change and car.api >= 2:      # these cars wait on service_left, not on the box timer
            if car.service_left <= 0:
                car.serviced = True      # no free tyres or repairs
            car.service_left = max(car.service_left, change)

    def tow(self, car):
        """Recovery truck: the car goes straight to its garage; the crew fits fresh tyres, repairs it and pushes it
        out to the box."""
        ran_dry = self.vdyn and car.dry
        self.drop_lap(car)
        change = RELIEF.arrive(car)
        car.put_in_box(wait=max(8.0, change))
        if ran_dry and self.phase == "race":   # out of fuel in a race: towed in, fuelled for what is left, and it costs
            self.fuel_car(car)
            if self.rules == "race" and not car.finished():
                car.penalty += WRECK_PENALTY_S
                event("penalty", "%s ran out of fuel: towed to the pits and refuelled, +%.0f s" % (car.name, WRECK_PENALTY_S), car=car.id)
        if self.vdyn:
            VEH.reset_tyres(car)
        car.begin_serve()
        if car.api >= 2:   # v2 cars: the crew services a towed car (fresh tyres + repair)
            comp = car.next_tyre if car.next_tyre in ALL_TYRES else car.compound
            t = max(8.0 + GARAGE_PUSH_S, change)
            fix = [k for k in DMG.REPAIRABLE if car.parts.get(k, 0.0) > 0.02] if self.parts_damage else []
            car.service_left, car._plan, car.serviced = t, (4, comp, True), False
            car.pit_svc = {"T": t, "ty": 4, "wm": 15, "nose": int(any(k.startswith("front_wing") for k in fix)),
                           "rep": fix or None, "g": 1, "pi": 0.0, "po": GARAGE_PUSH_S, "park": 0.0, "tow": 1, **({"drv": 1} if car.taking else {})}

    def incident(self, why):
        if not SAFETY_CAR or self.rules != "race" or self.phase != "race" or self.sc_on:   # safety car is off in v2
            return
        leader = max((c.laps for c in self.cars.values()), default=0)
        if leader - self.sc_last_end_lap < 3:
            return
        self.sc_on = True
        order = sorted((c for c in self.cars.values() if c.status == "track"), key=lambda c: -self.timing.progress(c))
        self.sc = {"since": self.t, "lap": leader, "why": why, "ending": False, "order": [c.id for c in order], "pass": {}}
        event("sc", "SAFETY CAR: %s" % why)

    def sc_rules(self, cars, nb, leader_laps):
        if not self.sc_on:
            for c in cars:   # a stopped car on the racing surface
                if c.status == "track" and c.speed < 2.0 and abs(c.lat) < 9.5 and c.stuck > 4.0 and not c.grid_hold:
                    self.incident("%s stopped on track" % c.name)
                    return
            return
        sc = self.sc
        # no overtaking: anyone who passes a car that was ahead at deployment has 10 s to give it back
        if int(self.t * 2) != int((self.t - 1.0 / CTRL_HZ) * 2):
            order = [c for c in sorted(cars, key=lambda c: -self.timing.progress(c)) if c.status == "track"]
            rank = {c.id: i for i, c in enumerate(order)}
            # Pit stops break the no-passing comparison. Rejoin at the current
            # position without forgiving passes between cars that stayed out.
            sc["order"] = [cid for cid in sc["order"] if cid in rank]
            sc["pass"] = {cid: t for cid, t in sc["pass"].items() if cid in rank}
            for i, c in enumerate(order):
                if c.id not in sc["order"]:
                    sc["order"].insert(i, c.id)
            frozen = {cid: i for i, cid in enumerate(sc["order"])}
            byid = {c.id: c for c in cars}
            for c in order:
                passed = any(rank.get(o, -1) > rank[c.id] and frozen.get(o, 1e9) < frozen.get(c.id, -1)
                             and byid[o].speed > 0.5 * min(0.62 * VREF[byid[o].idx], 50.0)
                             for o in frozen if o in byid and o != c.id)
                if passed and not c.finished():
                    since = sc["pass"].setdefault(c.id, self.t)
                    if self.t - since > 10.0:
                        c.penalty += 5.0
                        c.log_violation("overtaking under the safety car", 5.0)
                        event("penalty", "%s: overtook under the safety car, +5 s%s" % (c.name, c.owed_note()), car=c.id)
                        sc["order"] = [x.id for x in order]
                        sc["pass"] = {}
                        break
                else:
                    sc["pass"].pop(c.id, None)
        stopped = any(c.status == "track" and c.speed < 2.0 and c.stuck > 0 for c in cars)
        if not sc["ending"] and leader_laps - sc["lap"] >= 2 and not stopped:
            sc["ending"] = True
            sc["end_lap"] = leader_laps + 1
            event("sc", "SAFETY CAR IN THIS LAP")
        if sc["ending"] and leader_laps >= sc["end_lap"]:
            self.sc_on = False
            self.sc_last_end_lap = leader_laps
            self.drs_from_lap = leader_laps + 2
            event("sc", "GREEN FLAG: racing resumes")

    def car_held(self, car):
        """Must this boxed car stay put? (the director decides when one is running)"""
        if self.director is not None:
            return self.director.held(car) or self.clock() < self.start_at
        return self.clock() < self.start_at

    def in_service_lane(self, car):
        return (car.status == "pit_in"
                and track.box_u(car.slot) - BOX_QUEUE_M <= car.pit_u <= track.box_u(car.slot))

    def lane_ahead(self, car):
        """Nearest obstruction in the fast lane or at the car's own service position."""
        servicing = self.in_service_lane(car)
        best = None
        for o in self.cars.values():
            if o.status not in ("pit_in", "pit_out") or o.pit_u <= car.pit_u:
                continue
            # A car pulled into its box approach only queues cars using that box.
            if (servicing or self.in_service_lane(o)) and o.slot != car.slot:
                continue
            if best is None or o.pit_u < best:
                best = o.pit_u
        return best

    def box_mate(self, car):
        """The teammate sitting in `car`'s pit box (teams share one box), or None."""
        for o in self.cars.values():
            if o is not car and o.status == "boxed" and o.slot == car.slot and o.owner == car.owner:
                return o
        return None

    def mate_queued(self, car):
        """Is a teammate in the lane waiting for `car`'s box (teams share one)?"""
        return any(o is not car and o.status == "pit_in" and o.owner == car.owner and o.slot == car.slot
                   for o in self.cars.values())

    def lane_busy(self, car, secs, behind=60.0):
        """Would leaving the box now put `car` in front of a car arriving within `secs`? (unsafe / not clear)"""
        bu = track.box_u(car.slot)
        for o in self.cars.values():
            if o is car or o.status not in ("pit_in", "pit_out"):
                continue
            if self.in_service_lane(o):
                continue
            if o.status == "pit_in" and o.owner == car.owner and o.slot == car.slot and o.pit_u < bu:
                continue        # the teammate queued for this box: it waits for us, it can't be hit
            if o.pit_u < bu and o.pit_v < 0.1:
                continue        # stopped behind us in the queue: it waits for us to pull out, it can't be hit
            gap = bu - o.pit_u
            if -6.0 <= gap <= behind and (gap <= 6.0 or gap / max(o.pit_v, 0.1) < secs):
                return True
        return False

    def apply_controls_v2(self, car, c):
        """API v2: strict parsing; anything malformed is ignored and explained once in the bot's log."""
        if car.api >= 3:
            c = dict(c)
            car.manual_pit = c.pop("manual_pit", False) is True
            car.brake_bias = clamp(num(c.pop("brake_bias", .5), .5), .35, .65)
            if car.api >= 4:      # a bot's own radio line to its pit (race/radio.py clean + rate limit)
                say = c.pop("radio", None)
                if say is not None and self.phase == "race":
                    self.radio.bot_say(self.t, car.id, car.name, say, min(car.laps + 1, self.director.laps_total) if self.director is not None else car.laps + 1)
                self.apply_controls_v4(car, c)
        else:
            car.brake_bias = .5
        v, warns = parse_v2(c, tuple(ALL_TYRES))
        crew = car.api < 4 or "pit" not in v        # older bots know nothing of fuel, a v4 bot may leave its stops to the crew
        if car.api >= 3:
            if self.endurance and self.vdyn and "pit" not in v and not car.manual_pit and car.status == "track":
                # The built-in driver can box for fuel too. Explicit pit calls always win.
                remaining = self.director.laps_total - car.laps - car.s / L
                if VEH.laps_left(car, L) < min(2.0, remaining + 0.05) and self.refuel_need(car) > 0:
                    v["pit"] = True
            DYN.assist(car, v, self.weather.tyre_wet() if self.weather else 0., bool(DRS_MASK[car.idx]))
        car.throttle = v.get("throttle", 0.0)
        car.brake = v.get("brake", 0.0)
        car.steer = v.get("steer", 0.0)
        car.drs_cmd = v.get("drs", 0.0) / 100.0
        car.ers_cmd = v.get("ers", 0.0)
        car.pit_req = v.get("pit", False) or crew and self.low_fuel(car)
        if "tyre" in v:
            car.next_tyre = v["tyre"]
        car.service = v.get("service", {})
        car.release = v.get("release", "auto")   # bots that don't choose get the cautious automatic release
        # each thing once, and a hundred at most: a wrong value can be another one every tick
        new = [m for m in (w[:300] for w in warns) if m not in car.ctrl_warned][:max(0, 100 - len(car.ctrl_warned))]
        if new:
            car.ctrl_warned.update(new)
            w = car.worker
            with w.lock:
                w.log = (w.log + ["[controls] " + m for m in new])[-12:]

    def apply_controls_v4(self, car, c):
        """API v4 driver controls for the rigid-body car (race/vehicle.py), taken out of `c` before the strict v2 parse:
          abs, tc, esc  True / False: anti-lock brakes, traction control, stability control (default on)
          steer_assist  True / False: the steering servo that holds the path the steering asks for (default on)
          gear          "auto" or 1..8
          engine_mode   "lean" | "normal" | "push", or "auto" (normal, lean when the fuel would not last)
          fuel_load     target kg at the next fill (grid, practice, qualifying or endurance stop), or "auto"
        A wrong value is ignored and explained once in the bot's log."""
        bad = []
        for key, attr in (("abs", "abs_on"), ("tc", "tc_on"), ("esc", "esc_on"), ("steer_assist", "sas_on")):
            v = c.pop(key, None)
            if isinstance(v, bool):
                setattr(car, attr, v)
            elif v is not None:
                bad.append("%s must be True/False, got %r" % (key, v))
        g = c.pop("gear", None)
        if g is None or g == "auto":
            car.gear_cmd = None
        elif isinstance(g, int) and not isinstance(g, bool) and 1 <= g <= 8:
            car.gear_cmd = g
        else:
            bad.append("gear must be 'auto' or 1..8, got %r" % (g,))
        mode = c.pop("engine_mode", None)
        if mode is None or mode == "auto":
            car.emode_auto = True
        elif mode in VEH.MODES:
            car.emode, car.emode_auto = VEH.MODES.index(mode), False
        else:
            bad.append("engine_mode must be one of %s or 'auto', got %r" % ("/".join(VEH.MODES), mode))
        fuel = c.pop("fuel_load", None)
        if fuel == "auto":
            car.fuel_plan = None
        elif isinstance(fuel, (int, float)) and not isinstance(fuel, bool) and math.isfinite(fuel):
            car.fuel_plan = clamp(float(fuel), VEH.FUEL_MIN, VEH.FUEL_TANK)
        elif fuel is not None:
            bad.append("fuel_load must be kg (%.0f..%.0f) or 'auto', got %r" % (VEH.FUEL_MIN, VEH.FUEL_TANK, fuel))
        new = [w for w in bad if w not in car.ctrl_warned]
        if new:
            car.ctrl_warned.update(new)
            w = car.worker
            with w.lock:
                w.log = (w.log + ["[controls] " + m for m in new])[-12:]

    def damage_tick(self, cars):
        """20 Hz, component damage on: punctures deflate, engines heat and cool, debris slides and gets run over."""
        dt = 1.0 / CTRL_HZ
        air = self.conditions.air if self.conditions is not None else 22.0
        for c in cars:
            if c.status == "track" and not c.grid_hold:
                DMG.tick(c, dt, self.t, air, grass=c.surface == "grass")
            elif c.status != "retired":   # in the pits: the engine cools
                c.engine_temp += (air + DMG.ENGINE_BASE - c.engine_temp) * dt / DMG.ENGINE_TAU
        for c, why in self.debris.step(cars, dt, self.t, track, HALF_WIDTH + KERB, WALL):
            c.dmg_events.append(why)
        for c in cars:
            if c.fallen or c.shards or c.dmg_events:
                self.damage_news(c)

    def damage_news(self, c):
        """What came off a car goes onto the track as debris; what happened to it goes in the event feed."""
        if c.fallen or c.shards:
            self.debris.drop_from(c, self.t, track)
        for text in c.dmg_events:
            event("damage", "%s %s" % (c.name, text), car=c.id)
        c.dmg_events = []

    def ensure_conditions(self):
        seed = getattr(self.weather, "seed", getattr(track, "id", "classic"))
        if self.conditions is None or self.condition_key != (track, seed):
            self.condition_key = track, seed
            self.conditions = DYN.Conditions(L, seed)
        return self.conditions

    def update_conditions(self, cars):
        env = self.ensure_conditions()
        dt = 1 / CTRL_HZ
        env.deep = self.vdyn
        env.step(cars, self.weather, dt)
        for c in cars:
            if c.grid_hold or c.status == "retired":
                continue
            heat = abs(c.ers_now) / 1e5 if c.status == "track" else 0.
            c.battery_temp += dt * (heat - (.012 + .00013 * c.speed) * (c.battery_temp - env.air))
            c.ers_limit = clamp(1 - .035 * (c.battery_temp - 56), .35, 1.)
            if self.vdyn:
                if c.status == "track":
                    VEH.tick(c, dt, env, L, self.laps_to_go(c))
                    if c.dry and not c.dry_said:      # (the tank empties in the physics step, between two of these)
                        c.dry_said = True
                        event("fuel", "%s is out of fuel" % c.name, car=c.id)
                else:
                    VEH.roll(c)
                c.wheel_grip = [tyre_grip(c.compound, w) * DYN.thermal_grip(t, c.compound) * VEH.tyre_state(c, i)
                                for i, (w, t) in enumerate(zip(c.wears, c.temps))]
                c.rubber_grip = VEH.axle_grip(c)
                continue
            c.wheel_grip = [tyre_grip(c.compound, w) * DYN.thermal_grip(t, c.compound)
                            for w, t in zip(c.wears, c.temps)]
            c.rubber_grip = sum(g * load for g, load in zip(c.wheel_grip, c.loads))

    def step(self, dt):
        with self.lock:
            # A slow frame may run multiple steps between director updates. Don't
            # simulate another crossing once the event clock has hit zero.
            if END.MODE and self.phase == "race" and self.director.timed_event and self.clock() >= self.director.slot["flag_at"]:
                return
            cars = list(self.cars.values())
            if self.adaptive:
                self.ensure_conditions()
            self.ctrl_acc += dt
            if self.ctrl_acc + 1e-12 >= 1.0 / CTRL_HZ:
                self.ctrl_acc = max(0.0, self.ctrl_acc - 1.0 / CTRL_HZ)
                self.tick += 1
                if self.adaptive:
                    self.update_conditions(cars)
                if self.parts_damage:
                    self.damage_tick(cars)
                spawn_dirty_hosts()
                if RELIEF.on():
                    RELIEF.tick(cars)
                ready = []
                for car in cars:
                    w = car.worker
                    w.check_hang()
                    with w.lock:
                        c = w.latest
                        err = w.error
                        if isinstance(w, Worker) and w.host is not None:
                            if c is None or time.monotonic() - w.decision_at > CONTROL_TIMEOUT:
                                err = True
                        inspecting = isinstance(w, Worker) and w.inspect_until > 0
                        if inspecting:
                            intent, received = w.decision, w.decision_at
                    if c is not None or err:
                        try:
                            self.apply_controls(car, c if not err else None)
                        except Exception as e:      # this car brakes until its next decision; the others go on
                            err = w.error = "the server can't use these controls (%s)" % type(e).__name__
                            self.apply_controls(car, None)
                        if inspecting:
                            if err or time.monotonic() > w.inspect_until:
                                w.applied.clear()
                                w.inspect_until = 0.
                            else:
                                w.record_applied(self.t, intent, received)
                    if w.ready():
                        ready.append(w)
                if ready:
                    line = self.world_line(cars)
                    sent = set()
                    for w in ready:   # one line per player process, not per car
                        h = getattr(w, "host", None)
                        if h is None:   # stand-in workers (tools/harness.py) take the line directly
                            w.send(line)
                            continue
                        if h in sent:
                            continue
                        sent.add(h)
                        h.send(line)

                if self.rules == "race":
                    self.race_rules(cars)

            if self.phase == "race" and self.tick % CTRL_HZ == 0 and self._radio_tick != self.tick:
                self._radio_tick = self.tick
                try:
                    self.radio_tick(cars)
                except Exception:
                    traceback.print_exc()
            elif self.phase == "quali" and self.tick % CTRL_HZ == 0 and self._radio_tick != self.tick:
                self._radio_tick = self.tick
                try:
                    self.quali_tick()
                except Exception:
                    traceback.print_exc()
            now = self.clock()
            if self.phase == "grid" and now >= self.start_at:
                self.phase = "race"
                event("start", "LIGHTS OUT — race on!")
                rid = (self.director.slot or {}).get("race_id") if self.director is not None else None
                with EV_LOCK:
                    del RADIO[:]
                self.radio = new_radio(zlib.crc32(str(rid).encode()))
            at_line = {}
            for car in cars:
                if car.grid_hold:
                    if now < self.start_at:
                        car.vx = car.vy = car.omega = car.omega_ext = 0.0
                        continue
                    car.grid_hold = False
                if car.status == "retired":
                    continue
                if car.status == "track":
                    prev_s = car.s
                    if prev_s > L - 5 and all(car.cp):
                        start_pose = car.x, car.y, car.h
                    else:
                        start_pose = None
                    car.step_track(dt)
                    car.update_track_info()
                    car.after_move(prev_s)
                    if start_pose is not None and car.s < L * .2:
                        x, y, h = start_pose
                        f = car.crossing_fraction
                        at_line[car.name] = (x + f * (car.x - x), y + f * (car.y - y),
                                             h + f * wrap_angle(car.h - h))
                    # pit capture: request + near the entry
                    if car.pit_req and car.status == "track":
                        u = (car.s - track.pit_entry_s) % L
                        if u < PIT_ENTRY_M and -HALF_WIDTH - KERB <= car.lat < 4.0 and abs(wrap_angle(car.h - track.hd[car.idx])) < 1.0:
                            car.status = "pit_in"
                            car._rail_key = None
                            car.speeding_tier = 0
                            car.pit_u = u
                            car.capture_u = u
                            car.pit_blend = car.lat - track.pit_offset(u)
                            car.clear_track_effects()
                            car.flying = False
                            car.pit_v = max(car.speed, 5.0)
                            car.ghost = True
                            event("pit", "%s enters the pit lane" % car.name, car=car.id)
                    # stuck detection -> tow to the box
                    if car.speed < 1.0 and car.status == "track":
                        car.stuck += dt
                        if car.stuck > 10:
                            car.stuck = 0
                            event("tow", "%s stuck — towed to the pits" % car.name, car=car.id)
                            self.tow(car)
                    else:
                        car.stuck = 0
                else:
                    if car.status == "pit_in" and car.pit_v > PIT_SPEED and car.api < 2:   # v1: crew limiter
                        car.pit_v = max(PIT_SPEED, car.pit_v - 28 * dt)  # brake for limiter
                    car.step_pit(dt)

            # car-car collisions
            solid = [c for c in cars if c.status == "track"]
            for i in range(len(solid)):
                a = solid[i]
                for j in range(i + 1, len(solid)):
                    b = solid[j]
                    if (a.x - b.x) ** 2 + (a.y - b.y) ** 2 > 36:
                        continue
                    r = sat(a, b)
                    if r is None:
                        continue
                    if a.ghost or b.ghost:
                        continue
                    dv = resolve_pair(a, b, *r)
                    if dv >= 15.0 and self.rules == "race":
                        self.incident("heavy contact, %s and %s" % (a.name, b.name))
                    if dv > 3.0:
                        a.collisions += 1
                        b.collisions += 1
                        self.sparks.append({"x": r[2][0], "y": r[2][1], "p": min(1, dv / 20)})
                        if dv > 6:
                            event("crash", "Contact: %s × %s (%.0f km/h)" % (a.name, b.name, dv * 3.6), a=a.id, b=b.id)
            # ghosts become solid once clear of everyone
            for c in solid:
                if c.exit_ghost > 0:
                    c.exit_ghost -= dt
                elif c.ghost:
                    clear = all(((o is c) or (o.x - c.x) ** 2 + (o.y - c.y) ** 2 > 64 or sat(c, o) is None)
                                for o in solid)
                    if clear:
                        c.ghost = False
            for c in solid:
                if self.tyre_barriers:                  # the tyres first: what gets through them meets the concrete
                    tw = barrier_collide(c)
                    if tw is not None and tw["first"] and tw["vn"] >= BR.EVENT_VN:   # no sparks off rubber
                        c.collisions += 1
                        event("crash", "%s into the tyre barrier (%.0f km/h)" % (c.name, tw["v"] * 3.6), car=c.id)
                        if tw["vn"] >= BR.INCIDENT_VN and self.rules == "race":
                            self.incident("%s in the tyre barrier" % c.name)
                hit, pos = wall_collide(c)
                if hit >= 20.0 and self.rules == "race":
                    self.incident("%s in the wall" % c.name)
                if hit > 3.0:
                    c.collisions += 1
                    self.sparks.append({"x": pos[0], "y": pos[1], "p": min(1, hit / 20)})
                    if hit > 10:
                        event("crash", "%s hit the wall (%.0f km/h)" % (c.name, hit * 3.6), car=c.id)
            if self.tyre_barriers:
                BARRIERS.step(dt)
            if self.parts_damage:
                for c in cars:
                    if c.fallen or c.shards or c.dmg_events:
                        self.damage_news(c)
            for c in cars:
                if c.status == "track" and c.wrecked:   # wrecked: towed to its box and rebuilt, +30 s in a race
                    if self.parts_damage:               # the wreck stays where it stopped for a few seconds first
                        if c.wreck_at is None:
                            c.wreck_at, c.wreck_why = self.t, DMG.wreck_cause(c)
                            event("crash", "%s is out of it: %s" % (c.name, c.wreck_why), car=c.id)
                            if self.rules == "race":
                                self.incident("%s %s" % (c.name, c.wreck_why))
                        if self.t - c.wreck_at < WRECK_TOW_S * (2.0 if c.bent else 1.0):   # a burning wreck: the marshals put it out first
                            continue
                    why = c.wreck_why if self.parts_damage else "wrecked"
                    c.wreck_at = None
                    if self.rules == "race" and not c.finished():
                        c.penalty += WRECK_PENALTY_S
                        event("penalty", "%s %s — towed to the pits, +%.0f s" % (c.name, why, WRECK_PENALTY_S), car=c.id)
                        self.incident("%s %s" % (c.name, why))
                    else:
                        event("tow", "%s %s — towed to the pits" % (c.name, why), car=c.id)
                    self.tow(c)            # serves what it owes there, before the crew rebuilds it
                    c.damage = 0.0         # (after the tow: the crew's job list is read from the broken parts)
            if self.rules == "race":
                for c in cars:
                    if c.status == "track" and c.sliding and abs(wrap_angle(c.h - track.hd[c.idx])) > 1.6:
                        if not self.spins or self.spins[-1][2] != c.id or self.t - self.spins[-1][0] > 5:
                            self.spins.append((self.t, c.s, c.id))
                            self.spins = [x for x in self.spins if self.t - x[0] < 60.0]
                            near = [x for x in self.spins if abs(((x[1] - c.s + L / 2) % L) - L / 2) < 250.0]
                            if len(near) >= 3:
                                self.incident("spins at %d m" % c.s)
                                self.spins = []
            self.t += dt
            self.timing.update(cars, self.t)
            finishers = self.director.on_step() if self.director is not None else ()
            finishing = {name: at_line[name] for name in finishers if name in at_line} if finishers else None
            self.track_limits(cars, dt, finishing)

    def radio_tick(self, cars):
        """Once a second: the radio generator sees every car (a plain view of its state) and the weather."""
        ranked = self.rank()
        views = []
        for i, c in enumerate(ranked):
            ahead = ranked[i - 1] if i else None
            behind = ranked[i + 1] if i + 1 < len(ranked) else None
            views.append({"id": c.id, "name": c.name, "owner": c.owner, "pos": c.position, "laps": c.laps, "wear": c.wear,
                          "tyre": c.compound, "next": c.next_tyre, "status": c.status, "pit_req": c.pit_req, "stops": c.pit_stops,
                          "et": c.engine_temp if self.parts_damage else None, "parts": c.parts if self.parts_damage else {},
                          "leak": c.leak if self.parts_damage else (), "drs": c.drs, "best": c.best_lap, "penalty": c.penalty,
                          "tl": c.track_limits, "out": c.wreck_at is not None, "s": c.s,
                          "soc": (c.soc / c.ers_cap) if getattr(c, "ers_cap", 0) else None,
                          "gap_ahead": self.timing.race_gap(c, ahead) if ahead is not None and c.status == "track" and ahead.status == "track" else None,
                          "gap_behind": self.timing.race_gap(behind, c) if behind is not None and c.status == "track" and behind.status == "track" else None})
        d = self.director
        done = d.finish if d is not None else {}
        lapt = [c.last_lap for c in cars if c.last_lap]
        ctx = {"rain": self.weather.rain(self.weather.t) if self.weather else 0.0, "wet": self.weather.w if self.weather else 0.0,
               "forecast": self.weather.forecast() if self.weather else [], "snow": bool(self.weather and self.weather.snow), "sc": self.sc_on, "sc_ending": bool(self.sc.get("ending")),
               "laps": d.laps_total if d is not None else None, "length": L,
               "lap_s": sorted(lapt)[len(lapt) // 2] if lapt else 90.0,
               "finish": [n for n, _ in sorted(done.items(), key=lambda kv: kv[1])]}
        self.radio.observe(self.t, views, ctx)

    def quali_begin(self):
        """A qualifying session starts: a fresh radio (and a fresh list of lines) for it."""
        d = self.director
        rid = (d.slot or {}).get("race_id") if d is not None else None
        with EV_LOCK:
            del RADIO[:]
        self.radio = new_radio(zlib.crc32(("q" + str(rid)).encode()))

    def quali_tick(self, final=False):
        """Once a second in qualifying: the radio sees each car on the clock (only each team's #1 car is out) and the order."""
        d = self.director
        if d is None:
            return
        times = dict(d.quali)
        cars = list(self.cars.values())
        order = sorted(cars, key=lambda c: (times.get(c.name, 1e9), c.slot if hasattr(c, "slot") else 0))
        views = []
        for i, c in enumerate(order):
            views.append({"id": c.id, "name": c.name, "owner": c.owner, "pos": i + 1, "status": c.status, "laps": c.laps,
                          "flying": bool(c.flying), "best": times.get(c.name), "last": c.last_lap, "bad": bool(d.lap_bad.get(c.id)),
                          "s": c.s, "speed": c.speed, "sec_now": list(c.sec_now), "sec_last": c.sec_last, "tyre": c.compound,
                          "wear": c.wear})
        from race.director import RACE_TEAMS
        timed = sorted(times.values())
        ctx = {"time_left": d.t_phase + d.quali_s - self.clock(), "chequered": d.quali_end is not None, "final": final,
               "pole_t": timed[0] if timed else None, "cut": RACE_TEAMS if len(order) > RACE_TEAMS else 0, "length": L,
               "count": len(timed)}
        self.radio.observe_quali(self.t, views, ctx)

    def track_limits(self, cars, dt, finishing=None):
        """All four wheels past the white line during a race: +5 s, once per excursion."""
        done = self.director.finish if self.director is not None else {}
        for c in cars:
            if c.status != "track":
                c.off_track, c.tl_armed, c.tl_on_t = False, True, 0.0
                continue
            pose = finishing.get(c.name) if finishing else None
            c.off_track = c.four_wheels_off(pose)
            if not c.off_track:
                c.tl_on_t += dt
                if c.tl_on_t >= TL_REARM_S:
                    c.tl_armed = True
                continue
            c.tl_on_t = 0.0
            if c.tl_armed and self.rules == "race" and self.phase == "race" and (c.name not in done or pose is not None):
                c.tl_armed = False
                c.track_limits += 1
                pen = V2["track_limits_penalty_s"]
                c.penalty += pen
                c.log_violation("track limits", pen)
                event("penalty", "%s: track limits, all four wheels off at %d m, +%.0f s%s" % (c.name, c.s, pen, c.owed_note()), car=c.id)

    def rank(self):
        cars = sorted(self.cars.values(), key=self.timing.progress, reverse=True)
        for i, c in enumerate(cars):
            c.position = i + 1
        return cars

    def snapshot(self):
        now = time.perf_counter()
        cached = getattr(self, "_snap", None)
        if cached and now - cached[0] < 1.0 / 45:      # every viewer shares one snapshot per frame
            return dict(cached[1])
        snap = self._snapshot(now)
        self._snap = (now, snap)
        return dict(snap)

    def _snapshot(self, now):
        parked = getattr(self.director, "parked", False)
        with self.lock:
            cars = self.rank()
            nb = self.timing.neighbours(cars)
            # The 24h link opens the schedule until a division has a grid to watch.
            tiers, special = [], None
            if END.MODE and self.director and self.director.timed_event and self.phase in ("grid", "race"):
                tiers = [t for t in self.director.slot.get("tiers", []) if t in ENDURANCE]
            elif ORGANISER is not None:
                race = ORGANISER.st["race"]
                if race and self.clock() < race["flag_at"]:
                    tiers = [t for t in ORGANISER.children if ORGANISER.wanted(t)]
                elif start := ORGANISER.upcoming(self.clock()):
                    special = {"start_at": start, "tiers": []}
            if tiers:
                special = {k: ENDURANCE[tiers[0]].live.get(k) for k in ("phase", "lap", "leader", "flag_at")}
                special["tiers"] = tiers
            out = []
            for c in cars:
                w = c.worker
                with w.lock:
                    err, ms, alive = w.error, w.ms, w.alive
                if parked and not alive:
                    alive = None            # bot processes are parked for the break (the site says so)
                out.append({
                    "id": c.id, "name": c.name, "owner": c.owner, "num": c.num, "color": c.color, "slot": c.slot, "pos": c.position,
                    "x": round(c.x, 3), "y": round(c.y, 3), "h": round(c.h, 4), "v": round(c.speed, 2),
                    "thr": round(c.throttle, 2), "brk": round(c.brake, 2), "str": round(c.steer, 3),
                    "drs": round(c.drs * 100), "laps": c.laps, "s": round(c.s, 1), "dist": round(c.dist, 1),
                    "lt": round(self.t - c.lap_start, 2) if c.lap_start is not None else None,
                    "last": c.last_lap, "best": c.best_lap, "tyre": c.compound, "next": c.next_tyre,
                    "wear": round(c.wear, 4), "grip": round(c.contact_grip(), 3),
                    "dmg": round(c.damage, 3), "st": c.status, "slide": c.sliding, "slip": round(c.slip, 1),
                    "parts": DMG.sparse(c) if self.parts_damage else None, "et": round(c.engine_temp) if self.parts_damage else None,
                    "out": c.wreck_why if c.wreck_at is not None else None,
                    "wo": c.woff or None, "mk": c.marks or None,   # wheels torn off (bits FL FR RL RR), impact marks (race/damage.py mark)
                    "dfm": DMG.deform(c) if self.parts_damage else None,
                    "pit": dict(c.pit_svc, left=round(c.service_left, 2), pen=round(c.pen_left, 1))
                    if c.pit_svc and c.status == "boxed" and (c.service_left > 0 or c.pen_left > 0) else None,   # the stop being worked (crew theatre)   # crushed / bent bodywork, fire, driver out (race/damage.py deform)
                    "ghost": c.ghost, "surf": c.surface, "pitreq": c.pit_req, "stops": c.pit_stops,
                    **({"stint": RELIEF.stint(c), **({"relief": 1} if c.status in ("pit_in", "boxed") and RELIEF.waiting(c) else {}), **({"chg": 1} if c.taking else {})} if RELIEF.on() else {}),
                    "glat": round(c.a_lat / 9.81, 2), "glong": round(c.a_long / 9.81, 2),
                    "err": bool(err), "ms": round(ms, 2), "alive": alive,
                    "temps": [round(t) for t in c.temps] if self.adaptive else None,
                    "battery_temp": round(c.battery_temp), "ers_limit": round(c.ers_limit, 3), "wake": round(c.wake, 2), "dirty": round(c.dirty, 2), "tow": round(c.tow / AERO.TOW, 2),
                    "api": c.api, "bat": round(c.soc / c.ers_cap, 3) if c.ers_cap else None, "ers": round(c.ers_now / 1e3, 1),
                    "age": c.laps - c.tyre_laps0, "pen": round(c.penalty, 2), "psv": round(c.pen_left, 2), "psd": round(c.pen_served, 1), "tl": c.track_limits, "liv": (ACCOUNTS.get(c.owner) or {}).get("livery"), "gar": (ACCOUNTS.get(c.owner) or {}).get("gv"), "setup": c.setup, "mass": round(c.mass, 1),
                    "gap": (lambda g: round(g, 3) if g is not None else None)(nb.get(c.id, (None, None))[1]),
                    "int": (lambda g: round(g, 3) if g is not None else None)(self.timing.shown_gap(c, cars[len(out) - 1], self.t) if out else None),
                    "lead": (lambda g: round(g, 3) if g is not None else None)(self.timing.shown_gap(c, cars[0], self.t) if out else 0.0),
                })
                if self.vdyn:      # the rigid-body car (race/vehicle.py): gearbox, fuel, each tyre's two temperatures and scars
                    fl = VEH.laps_left(c, L)
                    out[-1].update(gear=VEH.shown_gear(c), rpm=round(c.rpm), fuel=round(c.fuel, 1), fuel0=round(c.fuel0, 1),
                                   flaps=round(fl, 1) if fl is not None else None, emode=c.emode,
                                   tsf=[round(t) for t in c.tsurf], tco=[round(t) for t in c.tcore],
                                   flat=[round(v, 2) for v in c.flat], grn=[round(v, 2) for v in c.grain],
                                   bls=[round(v, 2) for v in c.blister],
                                   lock=c.lock_show if self.t < c.lock_t else 0, spin=c.spin_show if self.t < c.spin_t else 0,
                                   aqua=round(c.aqua, 2), abs=c.abs_on, tc=c.tc_on, esc=c.esc_on, sas=c.sas_on)
            return {"t": round(self.t, 3), "paused": self.paused, "speed": self.speed, "rate": round(self.rate, 2), "start_at": self.start_at, "now": self.clock(), "phase": self.phase, "cars_per_player": CARS_PER_PLAYER, "wind": self.wind_state(),
                    "quali": self.director.quali if self.director is not None else self.quali, "cars": out, "sparks": [],
                    "race": self.director.snapshot() if self.director is not None else None,
                    "weather": {"rain": round(self.weather.rain(self.weather.t), 2), "wetness": round(self.weather.w, 3),
                                "kind": WX.rain_kind(self.weather.rain(self.weather.t)), "sky": self.weather.sky,
                                **({"snow": round(self.weather.cover, 2), "snowing": self.weather.rain(self.weather.t) > 0.05} if self.weather.snow else {})}
                    if self.weather else None,
                    "sc": {"on": self.sc_on, "ending": bool(self.sc.get("ending"))} if self.sc_on else None,
                    "track_id": getattr(track, "id", "classic"),
                    "track_name": track.meta.get("name") or "Classic",
                    "debris": self.debris.public() if self.parts_damage else None,
                    "tw": BARRIERS.public() if self.tyre_barriers else None,   # tyre wall sections pushed in / shaking
                    "race_b": {k: RB_LIVE.get(k) for k in ("race_id", "phase", "lineup", "lap", "laps_total", "flag", "leader")}
                    if RB_LIVE.get("phase") in ("quali", "grid", "race", "results") else None,
                    **({"endurance": special} if special else {})}

    def stop_workers(self):
        # Removing one car marks its team for a restart. Keep the sim from
        # respawning that host halfway through removing the rest of the team.
        with self.lock:
            for car in list(self.cars.values()):
                car.worker.stop()

    def run(self):
        """Fixed-step physics at PHYS_HZ, run self.speed times faster than real time when the CPU allows.
        self.rate is the speed actually achieved (shown in the UI when it falls short)."""
        dt = 1.0 / PHYS_HZ
        last = time.perf_counter()
        acc = 0.0
        win_real, win_sim = 0.0, 0.0
        while True:
            now = time.perf_counter()
            frame = min(now - last, 0.1)
            last = now
            t_before = self.t
            if PRACTICE and not self.cars:            # nobody practising: nothing to simulate
                time.sleep(0.2)
                last = time.perf_counter()
                continue
            d = self.director
            if d is not None:
                try:
                    d.update()
                except Exception:
                    traceback.print_exc()
                if d.idle():
                    with self.lock:
                        spawn_dirty_hosts()
                    last = time.perf_counter()
                    time.sleep(0.05)
                    continue
            if not self.paused:
                acc += frame * self.speed
                budget_end = now + 0.025               # never hog the loop for more than 25 ms
                while acc >= dt and time.perf_counter() < budget_end:
                    try:
                        self.step(dt)
                    except Exception:
                        traceback.print_exc()
                    acc -= dt
                acc = min(acc, 0.25 * self.speed)     # can't keep up: drop the backlog instead of spiralling
            win_real += frame
            win_sim += self.t - t_before
            if win_real >= 1.0:
                self.rate = 0.0 if self.paused else win_sim / win_real
                win_real = win_sim = 0.0
            # sleep until the next physics step is due (was a flat 1 ms: 1000 wakeups/s for 120 steps/s)
            due = (dt - acc) / max(self.speed, 1e-6) if not self.paused else 0.05
            time.sleep(min(0.05, max(0.001, due)))


STATS = {}
SIM = Sim()


# ---------------- persistence ----------------
def load_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, obj):
    body = json.dumps(obj, separators=(",", ":"))   # dumps (not dump) uses the C encoder: ~10x less CPU
    # The background saver, a shutdown and other divisions can publish
    # simultaneously. A rename must only consume this writer's own file.
    tmp = f"{path}.{os.getpid()}.{threading.get_ident()}.tmp"
    try:
        with open(tmp, "w") as f:
            f.write(body)
        os.replace(tmp, path)
    except OSError:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
        raise


LIVE_FIELDS = ("x", "y", "h", "vx", "vy", "status", "pit_u", "pit_v", "pit_blend", "capture_u", "box_timer", "s", "idx", "lat",
               "temps", "wears", "battery_temp", "wear", "tyre_laps0", "compound", "next_tyre", "damage", "ghost", "slot", "cp", "drs", "dist",
               "setup", "mass", "k_down_m", "k_drag_m", "wear_m", "ers_cap", "soc", "deploy_lap",   # v2 setup + battery
               "penalty", "pen_left", "pen_served", "track_limits", "speeding_tier", "tl_armed", "tl_on_t",   # penalties owed / being served
               "service_left", "serviced", "box_idle", "_plan",
               "parts", "leak", "engine_temp", "woff", "marks", "dents", "bent", "fire", "nodrv",                        # component damage (race/damage.py)
               "mass_dry", "fuel", "fuel0", "fuel_plan", "fuel_lap", "dry", "emode", "emode_auto", "abs_on", "tc_on", "esc_on", "sas_on", "gear", "omega",
               "tsurf", "tcore", "flat", "grain", "blister", "fuel_kg", "fuel_to_end")                           # the rigid-body car (race/vehicle.py)


FROZEN = threading.Event()   # set while an import replaces the data files; nothing may overwrite them


def save_live():
    if FROZEN.is_set():
        return
    with SIM.lock:
        cars = dict(LIVE) if END.MODE else {}      # stopped again before every car was back: those keep their place too
        for c in SIM.cars.values():
            d = {k: getattr(c, k) for k in LIVE_FIELDS}
            if END.MODE:
                d.update(laps=c.laps, last_crossing=c.last_crossing)
            d["lap_age"] = (SIM.t - c.lap_start) if c.lap_start is not None else None
            cars[c.name] = d
    save_json(LIVE_FILE, {"saved_at": time.time(), "cars": cars, "speed": SIM.speed, "paused": SIM.paused,
                          "start_at": SIM.start_at, "phase": SIM.phase})


def restore_live(car):
    """Put a car back exactly where it was before the last restart (if that was recent)."""
    d = LIVE.pop(car.name, None)   # use once
    if not d:
        return False
    for k in LIVE_FIELDS:
        if k in d and k != "slot":
            setattr(car, k, d[k])
    if END.MODE and "last_crossing" in d:
        car.laps, car.last_crossing = d["laps"], d["last_crossing"]
    if "wears" not in d:
        car.wears = [car.wear] * 4
    if "mass_dry" not in d:        # saved before the rigid-body car: the saved mass is the dry mass
        car.mass_dry = car.mass
        car.mass = car.mass_dry + car.fuel
    car.parts = dict(dict.fromkeys(DMG.PARTS, 0.0), **{k: v for k, v in (car.parts or {}).items() if k in DMG.PARTS})
    car.dfx = DMG.effects(car)
    car.lap_start = (SIM.t - d["lap_age"]) if d.get("lap_age") is not None else None
    if car.status == "track":
        car.idx, car.s, car.lat = track.global_project(car.x, car.y)   # re-find where on the lap it is
        car.update_track_info()
    if "cp" not in d:   # checkpoints already passed this lap
        car.cp = [car.s > f * L + 40 for f in (0.25, 0.5, 0.75)]
    car.ghost = True   # becomes solid again as soon as it's clear of other cars
    if car.status != "track":
        car.status = "boxed" if car.status == "boxed" else car.status
    return True


def save_stats():
    if FROZEN.is_set():
        return
    with SIM.lock:
        for c in SIM.cars.values():
            STATS[c.name] = {"laps": c.laps, "best": c.best_lap, "last": c.last_lap, "stops": c.pit_stops,
                             "collisions": c.collisions, "dist": round(c.dist, 1)}
    save_json(STATS_FILE, STATS)


def stats_saver():
    while True:
        time.sleep(5)
        try:
            with SIM.lock:
                del SIM.sparks[:-200]       # nobody watching: don't let unsent sparks pile up
            save_stats()
            save_live()
        except Exception:
            traceback.print_exc()


# ---------------- accounts ----------------
def hash_pw(pw, salt):
    return hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()


def check_pw(user, pw):
    acc = ACCOUNTS.get(user)
    if not acc:
        hash_pw(pw, "00" * 16)  # same work either way
        return False
    return hmac.compare_digest(hash_pw(pw, acc["salt"]), acc["hash"])


SESS_LOCK = threading.Lock()
ACC_LOCK = threading.Lock()
FAILS = {}
SIGNUPS = {}   # ip -> recent sign-up times


def trusted(user):
    """Players race control vouches for: always verified, never kicked or banned by name, and none of the anti-alt
    guards (transfer limits, the copied-script check) apply to them. ALWAYS_TRUSTED plus DATA_DIR/trusted.json."""
    return bool(user) and (user in ALWAYS_TRUSTED or user in set(load_json(TRUSTED_FILE, [])))


def verified(user):
    """A verified account: linked to a Google account (one per Pitwall account), trusted, an admin, or manually verified."""
    acc = ACCOUNTS.get(user) or {}
    # Only the existing sshd account, even if the name is later reused.
    manual = user == "sshd" and acc.get("created", 0) < 1798002707
    return bool(acc) and (manual or bool(acc.get("google")) or bool(acc.get("admin")) or trusted(user))


def verify_deadline():
    """VERIFY_BY as a unix time (None: no deadline)."""
    try:
        import calendar
        return calendar.timegm(time.strptime(VERIFY_BY, "%Y-%m-%dT%H:%M:%SZ")) if VERIFY_BY else None
    except ValueError:
        return None


def benched(user, now=None):
    """Past the verify-by deadline, an unverified account is benched (Siddhartha's call, Dec 11): its cars sit out
    every session from the next qualifying and it can't deploy, trade or send coins. Nothing is deleted:
    verifying with Google lifts it, and the team rejoins at the next qualifying."""
    dl = verify_deadline()
    return bool(GOOGLE_CLIENT_ID and dl and (now or time.time()) >= dl and user in ACCOUNTS and not verified(user))


def bench_sweep():
    """Start of qualifying: take benched teams' cars out of the weekend (accounts, scripts and wallets stay)."""
    d = SIM.director
    gone = []
    with SIM.lock:
        owners = {c.owner for c in SIM.cars.values()} | ({c.owner for c in d.garage.values()} if d is not None else set())
        for user in sorted(o for o in owners if benched(o)):
            team = SIM.team(user)
            if d is not None:
                team += [d.garage.pop(n) for n in [n for n, c in d.garage.items() if c.owner == user]]
                d.pending.pop(user, None)
                d.waiting.discard(user)
            for c in team:
                SIM.cars.pop(c.name, None)
                SLOTS.pop(c.name, None)
            gone.append((user, team))
    for user, team in gone:
        for c in team:
            try:
                c.worker.stop()
            except Exception:
                pass
    if gone:
        save_json(SLOTS_FILE, SLOTS)
        event("info", "Benched until they verify with Google: %s" % ", ".join(u for u, _ in gone))
    return [u for u, _ in gone]


def google_gid(sub):
    """Stable account lookup key, independent of email changes."""
    return hashlib.sha256(("pitwall-google:" + sub).encode()).hexdigest()[:32]


def google_identity(credential):
    """A Google Identity Services ID token (the 'credential' the Sign in with Google button hands the page) -> its
    hashed ID and verified email. Google's tokeninfo endpoint checks the signature and expiry; we check it was made for our client ID, by
    Google, for a verified email. Raises ValueError with a message for the player."""
    if not GOOGLE_CLIENT_ID:
        raise ValueError("Google sign-in isn't switched on yet")
    cred = str(credential or "")
    if not 20 < len(cred) < 4096 or not re.match(r"^[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+$", cred):
        raise ValueError("bad Google credential")
    from urllib.parse import urlencode
    try:
        with urllib.request.urlopen(GOOGLE_TOKENINFO + "?" + urlencode({"id_token": cred}), timeout=10) as r:
            info = json.load(r)
    except urllib.error.HTTPError:
        raise ValueError("Google didn't accept that sign-in, try again")
    except Exception:
        raise ValueError("couldn't reach Google, try again in a minute")
    if info.get("aud") != GOOGLE_CLIENT_ID or info.get("iss") not in ("accounts.google.com", "https://accounts.google.com"):
        raise ValueError("that Google sign-in wasn't for Pitwall")
    if str(info.get("email_verified")).lower() != "true" or not info.get("sub"):
        raise ValueError("that Google account has no verified email")
    try:
        if int(info.get("exp", 0)) < time.time():
            raise ValueError("that Google sign-in expired, try again")
    except (TypeError, ValueError) as e:
        raise ValueError(str(e) if "expired" in str(e) else "bad Google credential")
    email = info.get("email")
    if not isinstance(email, str) or not email.strip():
        raise ValueError("Google did not provide an email address")
    return google_gid(str(info["sub"])), email.strip()


def google_owner(gid):
    """The account a Google identity verifies, or None."""
    for u, acc in ACCOUNTS.items():
        if acc.get("google") == gid:
            return u
    return None


def google_email_status(user):
    """Allow the account menu to offer linking or confirmation without sending the address."""
    acc = ACCOUNTS.get(user) or {}
    if not acc.get("google"):
        return "unlinked"
    return "saved" if acc.get("google_email") else "pending"


def new_session(user):
    tok = secrets.token_urlsafe(32)
    with SESS_LOCK:
        SESSIONS[hashlib.sha256(tok.encode()).hexdigest()] = user
        save_json(SESSIONS_FILE, SESSIONS)
    return {"token": tok, "user": user, "admin": bool(ACCOUNTS[user].get("admin")), "verified": verified(user),
            "analytics": bool(ACCOUNTS[user].get("analytics_at")), "google_email_status": google_email_status(user)}


def session_user(handler):
    auth = handler.headers.get("Authorization", "")
    tok = auth[7:].strip() if auth.startswith("Bearer ") else ""
    if not tok:
        return None
    with SESS_LOCK:
        return SESSIONS.get(hashlib.sha256(tok.encode()).hexdigest())


def bot_path(user):
    return os.path.join(BOT_DIR, user + ".py")


# ---------------- liveries: a PNG painted onto the car body (see static/js/three/livery.js for the layout)
LIVERY_DIR = os.path.join(DATA_DIR, "liveries")
LIVERY_MAX = 256 * 1024
DISCARD_MAX = 8 * 1024 * 1024    # an upload over the limit is read and thrown away up to this size, so its 413 arrives
LIVERY_SIZES = ((1024, 1024), (512, 512))
PNG_SIG = b"\x89PNG\r\n\x1a\n"
LIVERY_LAST = {}
DESIGN_LAST = {}                                           # livery_design.rate_ok: save times per user


def livery_path(user):
    return os.path.join(LIVERY_DIR, user + ".png")


def clean_png(raw, sizes=LIVERY_SIZES):
    """-> (png, None) or (None, error). Pure stdlib, no image library: checks the signature, every chunk's CRC, the
    header, and that the pixel data inflates to exactly what the header promises (so no decompression bombs). The PNG
    that comes back keeps only the image chunks (IHDR, PLTE, tRNS, IDAT, IEND): no text, EXIF or anything else."""
    if len(raw) > LIVERY_MAX:
        return None, "image too large (256 KB max)"
    if raw[:8] != PNG_SIG:
        return None, "not a PNG file"
    i, keep, idat, hdr, end, has_plte = 8, [], [], None, False, False
    while i + 12 <= len(raw):
        n, typ = struct.unpack(">I4s", raw[i:i + 8])
        if i + 12 + n > len(raw):
            return None, "truncated PNG"
        body = raw[i + 8:i + 8 + n]
        if zlib.crc32(typ + body) & 0xFFFFFFFF != struct.unpack(">I", raw[i + 8 + n:i + 12 + n])[0]:
            return None, "corrupt PNG (bad checksum)"
        chunk = raw[i:i + 12 + n]
        i += 12 + n
        if hdr is None and typ != b"IHDR":
            return None, "corrupt PNG (no header)"
        if typ == b"IHDR":
            if hdr is not None or n != 13:
                return None, "corrupt PNG header"
            hdr = struct.unpack(">IIBBBBB", body)
        elif typ == b"IDAT":
            idat.append(body)
        elif typ == b"PLTE":
            has_plte = True
        elif typ == b"IEND":
            keep.append(chunk)
            end = True
            break
        elif typ != b"tRNS":
            if not typ[0] & 0x20:   # an unknown critical chunk: a decoder can't show the image
                return None, "unsupported PNG"
            continue                # ancillary (text, EXIF, colour profile...): dropped
        keep.append(chunk)
    if not end:
        return None, "truncated PNG"
    w, h, depth, ctype, comp, filt, inter = hdr
    if (w, h) not in sizes:
        return None, "a livery is 1024 x 1024 pixels (or 512 x 512); this one is %d x %d" % (w, h)
    chans = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}.get(ctype)
    if chans is None or comp or filt or inter or not (depth in (1, 2, 4, 8) if ctype == 3 else depth == 8):
        return None, "use an 8-bit, non-interlaced PNG"
    if ctype == 3 and not has_plte:
        return None, "corrupt PNG (no palette)"
    row = 1 + (w * chans * depth + 7) // 8
    d = zlib.decompressobj()
    try:
        px = d.decompress(b"".join(idat), h * row + 1)
    except zlib.error:
        return None, "corrupt PNG pixel data"
    if len(px) != h * row or any(px[r * row] > 4 for r in range(h)):
        return None, "corrupt PNG pixel data"
    return PNG_SIG + b"".join(keep), None


# ---------------- markets: prediction markets on fake coins, priced by the win-probability model
# (markets/engine.py: trades, wallets, settlement; markets/winprob.py: the model, also run in the browser).
# Per race: "Who wins?" (every car) opens at the track reveal and closes at the chequered flag; "Who takes
# pole?" (each team's #1 car) opens at the reveal and closes when qualifying ends.
from markets import boxes as MKB, engine as MKE, winprob as WP
import analytics as ANL
import race_recap as RECAP
import livery_design as LDS          # the editable design behind a livery PNG
import garage_design as GD           # the team's pit garage look (colours, interior, banner)
GARAGE_LAST = {}                     # garage_design.rate_ok: save times per user
ANALYTICS = ANL.Analytics(os.path.join(DATA_DIR, "analytics"))   # what people do on the site (static/js/track.js)

BETS_FILE = os.path.join(DATA_DIR, "bets.json")             # the v1 pool: archived on the first markets boot
MODEL_FILE = os.path.join(ROOT, "static", "models", "winprob.json")
MARKETS = MKE.Markets(os.path.join(DATA_DIR, "markets"), clock=time.time, save=lambda p, o: save_json(p, o))
MK_STALE_S = 3 * 3600          # a closed market with no result this long after closing is void (refunds)


def mk_ratings():
    d = SIM.director
    res = sorted(d.store.results(), key=lambda r: r["race_id"]) if d is not None else []
    return WP.team_form(res)


def mk_entries(pole):
    """Cars in the race weekend right now (incl. #2/#3 cars waiting in the garage during qualifying)."""
    d = SIM.director
    with SIM.lock:
        cars = list(SIM.cars.values()) + (list(d.garage.values()) if d is not None else [])
    seen, out = set(), []
    for c in sorted(cars, key=lambda c: (c.owner, c.num)):
        if c.name in seen or (pole and c.num != 1):
            continue
        seen.add(c.name)
        out.append({"car": c.name, "owner": c.owner, "color": c.color, "api": c.api})
    return out


def mk_probs(m, snap=None):
    """The model's odds for market m from the sim as it is now."""
    snap = snap if snap is not None else SIM.snapshot()
    phase = (snap.get("race") or {}).get("phase")
    entries = [{"name": o["car"], "owner": o["owner"], "api": o.get("api")} for o in m["outcomes"].values()]
    return WP.market_probs(WP.load(MODEL_FILE), m["kind"], phase, snap, entries, m["info"].get("ratings"),
                           m["info"].get("L") or L)


def mk_rename(store):
    """Markets keep their track's current name (the venue names changed on 2026-12-03)."""
    changed = False
    with MARKETS.lock:
        for m in MARKETS.markets.values():
            meta = store.load_race(m.get("race_id", ""), "meta") or {}
            name, info = meta.get("name"), m.get("info") or {}
            if name and name != "Classic" and info.get("track") != name:
                info["track"] = name
                m["info"] = info
                m["title"] = ("Who wins F2 at %s?" if m["kind"] == "race_b" else "Who wins %s?" if m["kind"] == "race"
                              else "Who takes pole at %s?") % name
                changed = True
    if changed:
        MARKETS.save()


def mk_tick():
    """Open, price, close and settle markets as the race weekend moves on (every few seconds)."""
    d = SIM.director
    if d is None:
        return
    phase, slot = d.phase, d.slot
    rid = slot["race_id"] if slot and d.revealed == slot["race_id"] else None
    live = {"race": ("break", "quali", "grid", "race"), "pole": ("break", "quali")}
    if rid and phase in live["race"]:
        meta = d.next_meta if d.next_meta and d.next_meta.get("race_id") == rid else (d.store.load_race(rid, "meta") or {})
        name = meta.get("name") or "the next race"
        ratings = None
        for kind, title in (("race", "Who wins %s?" % name), ("pole", "Who takes pole at %s?" % name)):
            mid = "%s-%s" % (rid, "win" if kind == "race" else "pole")
            if (mid not in MARKETS.markets and phase in live[kind] and not (kind == "race" and d.flag_t is not None)
                    and d.store.load_race(rid, "results" if kind == "race" else "quali") is None):   # not already decided
                ratings = ratings if ratings is not None else mk_ratings()
                m = {"kind": kind, "outcomes": {o["car"]: o for o in mk_entries(kind == "pole")},
                     "info": {"ratings": ratings, "L": L}}
                MARKETS.open(mid, kind, rid, title, list(m["outcomes"].values()), mk_probs(m),
                             info={"ratings": ratings, "L": L, "track": name, "type": slot.get("type"),
                                   "laps": d.laps_total})
                event("info", "MARKETS: \"%s\" is open" % title)
    rb_markets()
    snap = None
    for m in list(MARKETS.markets.values()):
        mid = m["id"]
        if m["kind"] == "race_b":
            continue                      # rb_markets runs those
        if m["status"] == "open":
            if m["race_id"] == rid and phase in live[m["kind"]] and not (m["kind"] == "race" and d.flag_t is not None):
                MARKETS.set_outcomes(mid, mk_entries(m["kind"] == "pole"))
                m["info"]["L"] = L
                snap = snap if snap is not None else SIM.snapshot()
                MARKETS.update(mid, mk_probs(m, snap))      # the model only flags cars that are out
            else:
                MARKETS.close(mid)
        if m["status"] == "closed":
            stale = time.time() - (m["closed_at"] or m["opened_at"]) > MK_STALE_S
            if m["kind"] == "pole":
                q = d.store.load_race(m["race_id"], "quali")
                if q and q.get("grid"):
                    if q.get("times"):
                        win = q["grid"][0]["owner"] + "#1"
                        MARKETS.settle(mid, win)
                        mk_announce(m, win)
                    else:
                        MARKETS.void(mid, "nobody set a qualifying time")
                elif stale:
                    MARKETS.void(mid, "qualifying didn't finish")
            else:
                res = d.store.load_race(m["race_id"], "results")
                if res and (res.get("void") or res.get("abandoned")):
                    MARKETS.void(mid, "the race was abandoned")
                elif res and res.get("rows"):
                    top = [r for r in res["rows"] if r.get("pos") == 1]
                    if top:
                        MARKETS.settle(mid, top[0]["car"])
                        mk_announce(m, top[0]["car"])
                    else:
                        MARKETS.void(mid, "no winner")
                elif stale:
                    MARKETS.void(mid, "no result")
    if MARKETS._dirty:
        MARKETS.save()


def rb_snapshot():
    got = support_get("/api/snapshot", timeout=3)
    if not got or got[0] != 200:
        return None
    try:
        return json.loads(got[2])
    except ValueError:
        return None


def rb_markets():
    """Race B has its own "who wins" market: opens when its grid forms, trades through the race like the Grand
    Prix's, closes at its flag, settles on its result. Same LMSR market maker, so the house risk per market is the same."""
    if not SUPPORT_ON:
        return
    if not RB_LIVE.get("at"):
        return                            # no word from the Race B server yet (just restarted): change nothing
    rid, ph = RB_LIVE.get("race_id"), RB_LIVE.get("phase")
    live = rid and ph in ("grid", "race") and not RB_LIVE.get("flag")
    snap = None
    mid = "%s-b" % rid if rid else None
    if live and mid not in MARKETS.markets and support_store().load_race(rid, "results") is None:
        snap = rb_snapshot()
        if snap and snap.get("cars"):
            meta = (snap.get("race") or {})
            name = meta.get("track") or "the track"
            ents = rb_entries(snap)
            m = {"kind": "race", "outcomes": {o["car"]: o for o in ents}, "info": {"ratings": mk_ratings(), "L": L}}
            title = "Who wins F2 at %s?" % name
            MARKETS.open(mid, "race_b", rid, title, ents, mk_probs(m, snap),
                         info={"ratings": m["info"]["ratings"], "L": L, "track": name, "type": (meta.get("type")),
                               "laps": meta.get("laps_total"), "race_b": True})
            event("info", "MARKETS: \"%s\" is open" % title)
    for m in list(MARKETS.markets.values()):
        if m["kind"] != "race_b":
            continue
        if m["status"] == "open":
            if live and m["race_id"] == rid:
                snap = snap or rb_snapshot()
                if snap and snap.get("cars"):
                    MARKETS.set_outcomes(m["id"], rb_entries(snap))
                    mm = dict(m, kind="race")
                    MARKETS.update(m["id"], mk_probs(mm, snap))
            else:
                MARKETS.close(m["id"])
        if m["status"] == "closed":
            res = support_store().load_race(m["race_id"], "results")
            stale = not (live and m["race_id"] == rid) and time.time() - (m["closed_at"] or m["opened_at"]) > MK_STALE_S
            if res and (res.get("void") or res.get("abandoned")):
                MARKETS.void(m["id"], "the race was abandoned")
            elif res and res.get("rows"):
                top = [r for r in res["rows"] if r.get("pos") == 1]
                if top:
                    MARKETS.settle(m["id"], top[0]["car"])
                    mk_announce(m, top[0]["car"])
                else:
                    MARKETS.void(m["id"], "no winner")
            elif stale:
                MARKETS.void(m["id"], "no result")


def rb_entries(snap):
    seen, out = set(), []
    for c in sorted(snap.get("cars") or [], key=lambda c: (c["owner"], c["num"])):
        if c["name"] in seen:
            continue
        seen.add(c["name"])
        out.append({"car": c["name"], "owner": c["owner"], "color": c.get("color"), "api": c.get("api")})
    return out


def mk_announce(m, win):
    pnl = m.get("pnl") or {}
    winners = sorted(((u, v) for u, v in pnl.items() if v > 0), key=lambda x: -x[1])
    if winners:
        event("info", "MARKETS: %s %s. %s" % (win, "wins" if m["kind"] in ("race", "race_b") else "takes pole",
                                               ", ".join("%s +%d" % (u, v) for u, v in winners[:5])))


def mk_loop():
    while True:
        time.sleep(3)
        try:
            mk_tick()
        except Exception:
            traceback.print_exc()


def mk_list(user):
    """GET /api/markets: live and recent markets, your wallet, the leaderboard, recent trades."""
    d = SIM.director
    with MARKETS.lock:
        ms = sorted(MARKETS.markets.values(), key=lambda m: m["kind"] != "race")        # newest race first, "who wins" on top
        ms = sorted(ms, key=lambda m: m["race_id"], reverse=True)
        live = [MARKETS.public(m, user) for m in ms if m["status"] in ("open", "closed")]
        done = [MARKETS.public(m, user) for m in ms if m["status"] in ("settled", "void")][:6]
        recent = list(reversed(MARKETS.recent[-25:]))
    nxt = d.schedule.next_slot(SIM.clock()) if d is not None else None
    meta = d.next_meta if d is not None and d.next_meta and nxt and d.next_meta.get("race_id") == nxt["race_id"] else {}
    return {"markets": live, "settled": done, "recent": recent,
            "wallet": MARKETS.portfolio(user) if user else None,
            "leaderboard": MARKETS.leaderboard(sorted(set(ACCOUNTS) | set(MARKETS.wallets))),
            "next": {"race_id": nxt["race_id"], "quali_at": nxt["quali_at"], "reveal_at": nxt.get("reveal_at"),
                     "type": nxt.get("type"), "name": (meta or {}).get("name")} if nxt else None,
            "phase": d.phase if d is not None else None, "now": SIM.clock(),
            "start": MKE.START, "reset_to": MKE.RESET_TO, "liquidity": MKE.LIQUIDITY, "boxes": MKB.catalog()}


def mk_trade(user, data):
    mid = str(data.get("market", ""))
    car = str(data.get("car", ""))
    side = str(data.get("side", ""))
    num = lambda k: (lambda v: None if v in (None, "") else (v if v == "all" else float(v)))(data.get(k))  # noqa: E731
    try:
        coins, shares, limit = num("coins"), num("shares"), num("limit")
    except (TypeError, ValueError):
        raise MKE.TradeError("amounts must be numbers")
    with MARKETS.lock:
        m = MARKETS.markets.get(mid)
        if not m:
            raise MKE.TradeError("no such market", 404)
        if m["status"] == "open" and m["kind"] != "race_b":   # Race B: rb_markets keeps it current
            MARKETS.update(mid, mk_probs(m))        # only flags cars that are out; trading sets the prices
        rec = MARKETS.trade(user, mid, car, side, coins=coins, shares=shares, limit=limit)
    return rec


def team_profile(data):
    """Only these fields are public. Media is played by the visitor, never fetched by the server."""
    limits = {"headline": 80, "about": 1200, "anthem": 1024, "video": 1024}
    if not isinstance(data, dict) or data.keys() - limits.keys():
        raise ValueError("unknown profile fields")
    profile = {}
    for key, limit in limits.items():
        value = data.get(key, "")
        if not isinstance(value, str) or len(value) > limit or re.search(r"[\ud800-\udfff]", value):
            raise ValueError(f"{key} must be text up to {limit} characters")
        value = value.strip()
        if not value:
            continue
        if key in ("anthem", "video"):
            url = urlparse(value)
            if (url.scheme != "https" or not url.hostname or url.username is not None
                    or re.search(r"[\s\x00-\x1f\\]", value)):
                raise ValueError(f"use a direct HTTPS link for {key}")
        profile[key] = value
    return profile


def set_livery(user, png):
    """Store (png bytes) or remove (None) a player's livery; returns the new version tag (None when removed)."""
    fp = livery_path(user)
    ver = None
    if png is None:
        try:
            os.remove(fp)
        except OSError:
            pass
        LDS.clear(LIVERY_DIR, user)      # the editable design goes with the livery
    else:
        ver = hashlib.sha256(png).hexdigest()[:12]
        os.makedirs(LIVERY_DIR, exist_ok=True)
        with open(fp + ".tmp", "wb") as f:
            f.write(png)
        os.replace(fp + ".tmp", fp)
    with ACC_LOCK:
        if user in ACCOUNTS:
            ACCOUNTS[user]["livery"] = ver
            save_json(ACCOUNTS_FILE, ACCOUNTS)
    return ver


def set_garage(user, garage):
    """Store (validated dict) or clear (None / empty) a player's garage look; returns its version tag (None when cleared)."""
    ver = None
    with ACC_LOCK:
        if user in ACCOUNTS:
            if garage:
                ver = hashlib.sha256(json.dumps(garage, sort_keys=True).encode()).hexdigest()[:8]
                ACCOUNTS[user]["garage"], ACCOUNTS[user]["gv"] = garage, ver
            else:
                ACCOUNTS[user].pop("garage", None)
                ACCOUNTS[user].pop("gv", None)
            save_json(ACCOUNTS_FILE, ACCOUNTS)
    return ver


def archive_script(user, code):
    """Keep every distinct version of a player's script (data/scripts/<user>/<utc>-<hash>.py)."""
    try:
        raw = code.encode() if isinstance(code, str) else code
        h = hashlib.sha256(raw).hexdigest()[:10]
        d = os.path.join(SCRIPT_ARCHIVE, user)
        os.makedirs(d, exist_ok=True)
        if any(f.endswith("-%s.py" % h) for f in os.listdir(d)):
            return
        with open(os.path.join(d, "%s-%s.py" % (time.strftime("%Y%m%dT%H%M%SZ", time.gmtime()), h)), "wb") as f:
            f.write(raw)
    except Exception:
        traceback.print_exc()


def _sig_lines(code):
    return {l.strip() for l in code.splitlines() if len(l.strip()) > 8 and not l.strip().startswith("#")}


def copied_from(user, code):
    """Another player whose current script this mostly is (ignoring the starter template), or None."""
    try:
        base = set()
        for starter in ("template.py", "v2_template.py", "v3_template.py", "v4_template.py"):
            with open(os.path.join(ROOT, "examples", starter)) as f:
                base.update(_sig_lines(f.read()))
    except OSError:
        base = set()
    new = _sig_lines(code) - base
    if len(new) < 40:
        return None
    for name in ACCOUNTS:
        p = bot_path(name)
        if name == user or not os.path.exists(p):
            continue
        with open(p, encoding="utf-8", errors="replace") as f:
            other = _sig_lines(f.read()) - base
        if len(new & other) / len(new) >= 0.8:
            return name
    return None


def kick_player(user, note=None):
    """Remove a player completely, live: cars off the track, account, script, boxes, sessions."""
    d = SIM.director
    with SIM.lock:
        team = SIM.team(user)
        if d is not None:     # the #2 cars waiting in the garage (qualifying, or a team that didn't qualify)
            team += [d.garage.pop(n) for n in [n for n, c in d.garage.items() if c.owner == user]]
            d.pending.pop(user, None)
            d.waiting.discard(user)
        for c in team:
            SIM.cars.pop(c.name, None)
            SLOTS.pop(c.name, None)
    for c in team:
        try:
            c.worker.stop()
        except Exception:
            pass
    with ACC_LOCK:
        ACCOUNTS.pop(user, None)
        if DISCORD_LINKS:
            DISCORD_LINKS.unlink(user)
        save_json(ACCOUNTS_FILE, ACCOUNTS)
        banned = load_json(BANNED_FILE, [])
        if user not in banned:
            save_json(BANNED_FILE, banned + [user])   # a removed name can't simply be signed up again
    with SESS_LOCK:
        for k in [k for k, v in SESSIONS.items() if v == user]:
            SESSIONS.pop(k)
        save_json(SESSIONS_FILE, SESSIONS)
    save_json(SLOTS_FILE, SLOTS)
    for fp in (bot_path(user), livery_path(user), LDS.path(LIVERY_DIR, user), os.path.join(PRACTICE_BOTS, user + ".py"), queued_path(user),
               *(os.path.join(c.bots, user + ".py") for c in CHILDREN.values())):
        try:
            os.remove(fp)
        except OSError:
            pass
    event("info", note or "Race control: %s removed" % user)


# ---------------- privacy: a player's own copy of their data, and deleting their account (static/js/ui/pages/legal.js)
TERMS_VERSION = "2026-12-20"   # bump with the Terms / Privacy Policy dates on the site; signups record the version they accepted
ACCOUNT_PRIVATE = ("salt", "hash", "google", "ip", "recap_stop")   # secrets and hashes: never sent back, not even to the owner


def setup_path(user):
    return os.path.join(DATA_DIR, "setups", user + ".json")


def _user_files(user):
    """Every file this server keeps under the player's name (scripts, liveries, bot memory, other divisions, rally)."""
    out = [bot_path(user), queued_path(user), setup_path(user), livery_path(user), LDS.path(LIVERY_DIR, user),
           os.path.join(PRACTICE_BOTS, user + ".py"), os.path.join(MEM_DIR, user + ".json"),
           os.path.join(ENDURANCE_DIR, "memory", user + ".json"),
           os.path.join(DATA_DIR, "benchmark", "scripts", user + ".py")]
    out += [os.path.join(c.bots, user + ".py") for c in CHILDREN.values()]
    for c in ENDURANCE.values():        # the drivers its cars had in today's race
        d = os.path.join(c.dir, "stints")
        out += [os.path.join(d, n) for n in (os.listdir(d) if os.path.isdir(d) else ()) if re.fullmatch(re.escape(user) + r"\.\d+\.py", n)]
    rally = os.path.join(DATA_DIR, "rally")
    for sub in ("bots", "memory", "liveries"):
        d = os.path.join(rally, sub)
        try:
            names = os.listdir(d)
        except OSError:
            continue
        out += [os.path.join(d, n) for n in names if n == user or n.startswith(user + ".")]   # names are [a-z0-9_]
    return out


def account_export(user):
    """-> everything stored about one player, as one JSON-able dict (GET /api/my/data)."""
    acc = {k: v for k, v in (ACCOUNTS.get(user) or {}).items() if k not in ACCOUNT_PRIVATE}
    if DISCORD_LINKS:
        acc["discord_id"] = DISCORD_LINKS.lookup(user)
    files = {}
    for fp in _user_files(user):
        if not os.path.isfile(fp) or fp.endswith(".png") or os.path.getsize(fp) > 2_000_000:
            continue
        with open(fp, encoding="utf-8", errors="replace") as f:
            files[os.path.relpath(fp, DATA_DIR).replace(os.sep, "/")] = f.read()
    versions = {}
    d = os.path.join(SCRIPT_ARCHIVE, user)
    for name in sorted(os.listdir(d)) if os.path.isdir(d) else []:
        with open(os.path.join(d, name), encoding="utf-8", errors="replace") as f:
            versions[name] = f.read()
    try:
        wallet = MARKETS.portfolio(user)
    except Exception:
        wallet = None
    return {"exported_at": round(time.time()), "user": user, "account": acc,
            "livery_png": "/api/livery/%s.png" % user if os.path.isfile(livery_path(user)) else None,
            "files": files, "script_versions": versions, "markets": wallet,
            "note": "Race results and standings are public records of past races and are not included here. "
                    "Optional analytics are kept for %d days. Ask the maintainers for those records." % ANL.KEEP_DAYS}


def delete_account(user):
    """A player deleting their own account: cars off the track, account, sessions, every file under their name,
    their script history. The name stays retired (banned.json, like a kick) so nobody else can take over its race
    history; past results and standings keep it as the public record."""
    kick_player(user, "%s deleted their account" % user)
    for fp in _user_files(user):
        try:
            os.remove(fp)
        except OSError:
            pass
    shutil.rmtree(os.path.join(SCRIPT_ARCHIVE, user), ignore_errors=True)
    try:
        with MARKETS.lock:
            w = MARKETS.wallets.get(user)
            if w is not None:
                w.pop("items", None)
                w.pop("theme", None)
        MARKETS.save()
    except Exception:
        traceback.print_exc()


def queued_path(user):
    return os.path.join(QUEUE_DIR, user + ".py")


def queue_script(user, code):
    """Uploaded during a session: kept (latest wins) until uploads open again, then deployed (apply_queued)."""
    archive_script(user, code)
    os.makedirs(QUEUE_DIR, exist_ok=True)
    tmp = queued_path(user) + ".tmp"
    with open(tmp, "w") as f:
        f.write(code)
    os.replace(tmp, queued_path(user))


def apply_queued():
    """Break (or overnight): deploy every script queued during the session that just ended."""
    d = SIM.director
    if (d is not None and not d.uploads_open()) or not os.path.isdir(QUEUE_DIR):
        return []
    done = []
    for fn in sorted(os.listdir(QUEUE_DIR)):
        user = fn[:-3]
        if not fn.endswith(".py") or user not in ACCOUNTS or benched(user):
            continue                   # a benched player's queued script waits until they verify
        qp = os.path.join(QUEUE_DIR, fn)
        with open(qp) as f:
            code = f.read()
        os.remove(qp)                  # once only, even if deploying it fails
        deploy_script(user, code)
        if SIM.team(user):
            event("reload", "%s: the script queued during the session is now live" % user)
        done.append(user)
    return done


def store_deployed_script(user, code):
    """Keep one authoritative copy for future grids, practice and the editor. Only the main server owns history."""
    if not SUPPORT:
        try:
            os.remove(queued_path(user))
        except FileNotFoundError:
            pass
        archive_script(user, code)
    write_script(BOT_DIR, user, code)


def deploy_script(user, code):
    """Write the user's script and swap it into their car immediately (first upload creates the car)."""
    store_deployed_script(user, code)
    fp = bot_path(user)
    if SIM.team(user):
        SIM.reload_team(user)
    SIM.add_team(user, fp)   # tops the team up to CARS_PER_PLAYER (no-op once they have all of them)


RELIEF = Relief(sys.modules[__name__])      # the endurance race's driver changes
SWAP_TRIAL_S = 8.0     # a mid-session deploy gets this long to load and drive one tick of the live race
SCRIPT_SAVES = {}    # authenticated player -> lock for script writes across browser tabs
SWAP_BUSY = set()      # players whose new script is being tried right now (one at a time each)
SWAP_LOCK = threading.Lock()


class SwapRejected(Exception):
    """The new script failed its trial (didn't load, or crashed on the live race): the old one keeps driving."""


def end_process(proc):
    try:
        proc.kill()
        proc.wait(timeout=2)
    except Exception:
        pass


def try_script(path, code, init, line, ids, trial_tick):
    """Load a new script in a fresh sandboxed process next to the running one and drive one tick of the live world with
    every car in `ids`. -> {"proc", "out", "err", "api", "log", "reply"}, the process up and waiting. Raises SwapRejected."""
    init = dict(init, code=code)           # the trial never reads the bot file (it's only written on success)
    try:
        proc = popen_bot(path)
    except Exception as e:
        raise SwapRejected("couldn't start your new script: %s" % e)
    try:
        def feed(p=proc, data=json.dumps(init) + "\n" + line):
            # init + world can be bigger than the pipe buffer: written from here, a script that hangs (or exits)
            # while loading can't block the deploy past its deadline. A broken pipe shows up below as an exit.
            try:
                p.stdin.write(data)
                p.stdin.flush()
            except Exception:
                pass
        threading.Thread(target=feed, daemon=True).start()
        out_q, err_q = queue.Queue(), queue.Queue()
        threading.Thread(target=_pump, args=(proc.stdout, out_q), daemon=True).start()
        threading.Thread(target=_pump, args=(proc.stderr, err_q), daemon=True).start()
        api, log, deadline = None, [], time.time() + SWAP_TRIAL_S
        while True:
            try:
                raw = out_q.get(timeout=max(0.05, deadline - time.time()))
            except queue.Empty:
                raise SwapRejected("your new script took over %.0f s to load and drive one tick" % SWAP_TRIAL_S)
            if raw is None:
                tail = []
                while not err_q.empty():
                    tail.append(err_q.get() or "")
                raise SwapRejected("your new script's process exited while loading\n" + "".join(tail)[-1500:])
            try:
                msg = json.loads(raw)
            except Exception:
                continue
            if not isinstance(msg, dict):
                continue
            if msg.get("type") == "fatal":
                raise SwapRejected("your new script failed to load:\n" + str(msg.get("error", ""))[-1500:])
            if msg.get("type") == "ready":
                if api is not None or type(msg.get("api")) is not int or msg["api"] not in (1, 2, 3, 4):
                    raise SwapRejected("invalid runner handshake")
                api = msg["api"]
                log += str(msg.get("log") or "").splitlines()
                continue
            if api is None or msg.get("tick") != trial_tick or not isinstance(msg.get("r"), dict):
                continue
            for cid in ids:
                r = msg["r"].get(str(cid))
                if not valid_bot_reply(r):
                    raise SwapRejected("invalid trial reply")
                if r.get("error"):
                    raise SwapRejected("your new script crashed on the live race:\n" + str(r["error"])[-1500:])
            return {"proc": proc, "out": out_q, "err": err_q, "api": api, "log": log, "reply": msg}
    except BaseException:
        end_process(proc)
        raise


def hot_swap(user, code):
    """Deploy mid-session without stopping anyone's car. The new script loads in a fresh sandboxed process next
    to the running one and drives one tick of the live world. Only if both work does it take over the team's
    cars, between two control ticks, with every bit of car state (position, tyres, battery, penalties) kept.
    Returns False if the player has no running bot to swap (the caller queues it). Raises SwapRejected."""
    with HOSTS_LOCK:
        host = HOSTS.get((user, bot_path(user)))
    if host is None or not host.workers:
        return False
    with SWAP_LOCK:
        if user in SWAP_BUSY:
            raise SwapRejected("your previous deploy is still being tested: try again in a few seconds")
        SWAP_BUSY.add(user)
    proc = None
    try:
        with SIM.lock:
            if not SIM.team(user):
                return False
            ids = set(host.workers)
            trial_tick = SIM.tick
            init = host.init_msg()
            init.pop("setup_ctx", None)        # setups are locked in a session: the car keeps the one it has
            line = SIM.world_line(list(SIM.cars.values()), trial=True)
        got = try_script(bot_path(user), code, init, line, ids, trial_tick)
        proc, out_q, err_q, api, log, msg = (got[k] for k in ("proc", "out", "err", "api", "log", "reply"))
        with SIM.lock:
            if not SIM.team(user):
                return False
            with HOSTS_LOCK:
                same = HOSTS.get((user, bot_path(user))) is host and set(host.workers) == ids
            if SUPPORT and (not same or not os.path.exists(bot_path(user))):
                return False     # the division changed sessions or the player left during the trial
            if not same:   # the team changed while we tested (a car went to the garage...): plain restart instead
                deploy_script(user, code)
                return True
            store_deployed_script(user, code)
            fp = bot_path(user)
            for w in list(host.workers.values()):
                w.car.mtime = os.path.getmtime(fp)
            host.adopt(proc, out_q, err_q, api, ["[deploy] new script live at %s" % time.strftime("%H:%M:%S")] + log)
            proc = None    # the host owns it now
            if SIM.tick == trial_tick:
                for cid, w in host.workers.items():
                    w.result(msg["r"][str(cid)])
            else:
                host.send(SIM.world_line(list(SIM.cars.values())))
        n = len(ids)
        event("reload", "%s: new script swapped in mid-session (%d car%s)" % (user, n, "" if n == 1 else "s"))
        return True
    finally:
        if proc is not None:
            try:
                proc.kill()
                proc.wait(timeout=2)
            except Exception:
                pass
        with SWAP_LOCK:
            SWAP_BUSY.discard(user)


# ---------------- recorder (everything needed to replay a race later) ----------------
FRAME_FIELDS = ["id", "x", "y", "h", "v", "s", "lat", "laps", "pos", "st", "tyre", "wear", "dmg", "drs",
                "thr", "brk", "str", "slide", "lt", "last", "best", "stops", "pitreq", "next", "bat", "ers", "pen",
                "parts", "et", "wo"]   # component damage (sparse dict, None when off), engine temperature, wheels off: appended, old indexes hold


def build_frame():
    """One 10 Hz telemetry frame of every car (+ identities), for replays."""
    with SIM.lock:
        rows, idn = [], {}
        SIM.rank()
        for c in sorted(SIM.cars.values(), key=lambda c: c.id):
            idn[c.id] = (c.name, c.owner, c.num, c.color, c.slot)
            rows.append([c.id, round(c.x, 2), round(c.y, 2), round(c.h, 3), round(c.speed, 2), round(c.s, 1),
                         round(c.lat, 2), c.laps, getattr(c, "position", None), c.status, c.compound,
                         round(c.wear, 4), round(c.damage, 3), round(c.drs, 2), round(c.throttle, 2),
                         round(c.brake, 2), round(c.steer, 3), c.sliding,
                         round(SIM.t - c.lap_start, 2) if c.lap_start is not None else None,
                         c.last_lap and round(c.last_lap, 3), c.best_lap and round(c.best_lap, 3),
                         c.pit_stops, c.pit_req, c.next_tyre,
                         round(c.soc / c.ers_cap, 3) if c.ers_cap else None, round(c.ers_now / 1e3), c.penalty,
                         DMG.sparse(c) if SIM.parts_damage else None, round(c.engine_temp) if SIM.parts_damage else None,
                         c.woff or None])
        frame = {"w": round(time.time(), 2), "t": round(SIM.t, 2), "ph": SIM.phase,
                 "paused": SIM.paused, "speed": SIM.speed, "c": rows}
        if SIM.parts_damage and SIM.debris.items:
            frame["deb"] = SIM.debris.public()
        tw = BARRIERS.public() if SIM.tyre_barriers else None
        if tw:
            frame["tw"] = tw
        if SIM.weather is not None:     # [rain, track wetness], as the live state has them (the market models' inputs)
            frame["wx"] = [round(SIM.weather.rain(SIM.weather.t), 2), round(SIM.weather.w, 3)] + ([round(SIM.weather.cover, 2)] if SIM.weather.snow else [])
    return frame, idn


def current_season():
    """The leaderboard the site opens on: the newest race's, but v3's final table for two days after v4's began."""
    from race import schedule as SCHED
    d = SIM.director
    now = SIM.clock()
    ids = [SCHED.race_id(SCHED.local_date(now), 0)]
    if d is not None:
        ids += [s["race_id"] for s in [getattr(d, "slot", None)] + (getattr(d, "recent", None) or [])[-1:] if s]
        if getattr(d, "last_result_id", None):
            ids.append(d.last_result_id)
    return SCHED.season_shown(max(ids), now)


def standings_table(store, q):
    """The answer to GET /api/standings for one division: (status, table)."""
    from race import schedule as SCHED
    season = (q.get("season") or [current_season()])[0]
    if season == "all":
        return 200, team_colours(store.alltime())
    if re.match(r"^\d{4}-\d{2}$", season):      # a link from when seasons were months
        season = SCHED.season_id(season)
    if season not in SCHED.BOARDS:
        return 400, {"error": "season is %s or 'all'" % ", ".join(SCHED.BOARDS)}
    table = store.v3_season(season) if q.get("era") == ["v3"] else store.season(season)
    return 200, dict(team_colours(table), seasons=SCHED.BOARDS)


def team_colours(tab):
    """Standings tables + each team's colour and bot API version (for the site's team chips)."""
    tab = dict(tab)
    live = {c.owner: c.api for c in list(SIM.cars.values())}
    for key in ("drivers", "constructors"):
        rows = []
        for r in tab.get(key, []):
            owner = r["name"].split("#")[0]
            rows.append(dict(r, owner=owner, color=(ACCOUNTS.get(owner) or {}).get("color"), api=live.get(owner)))
        tab[key] = rows
    return tab


class RaceRecorder:
    """Per-race replay: DATA_DIR/races/<id>/replay/<n>.jsonl.gz, one chunk per 60 s of sim time, each starting
    with {"fields", "cars"} so it can be played on its own; index.json lists the chunks; events.jsonl the race
    events. Written while a session is on (quali, grid, race, results)."""
    CHUNK_S = 60.0

    def __init__(self):
        self.rid = None
        self.buf, self.t0, self.n, self.cars = [], None, 0, {}

    def _dir(self):
        d = SIM.director                 # an endurance race's replay goes where the race server keeps them all
        return os.path.join(getattr(d, "main_dir", d.store.dir), "races", self.rid, "replay")

    def add(self, frame, idn):
        d = SIM.director
        rid = d.slot["race_id"] if d is not None and d.slot and d.phase in ("quali", "grid", "race", "results") else None
        if rid != self.rid:
            self.flush()
            self.rid, self.buf, self.t0, self.n = rid, [], None, 0
            if rid and os.path.exists(os.path.join(self._dir(), "index.json")):
                self.n = len(load_json(os.path.join(self._dir(), "index.json"), {}).get("chunks", []))
        if not rid:
            return
        self.cars = {i: dict(zip(("name", "owner", "num", "color", "slot"), v)) for i, v in idn.items()}
        frame = dict(frame, ph=d.phase)
        if self.t0 is None:
            self.t0 = frame["t"]
        self.buf.append(frame)
        if frame["t"] - self.t0 >= self.CHUNK_S:
            self.flush()

    def flush(self):
        if not self.rid or not self.buf:
            return
        import gzip
        os.makedirs(self._dir(), exist_ok=True)
        head = json.dumps({"fields": FRAME_FIELDS, "cars": self.cars})
        body = "\n".join([head] + [json.dumps(f, separators=(",", ":")) for f in self.buf]) + "\n"
        with open(os.path.join(self._dir(), "%d.jsonl.gz" % self.n), "wb") as f:
            f.write(gzip.compress(body.encode(), 6))
        ip = os.path.join(self._dir(), "index.json")
        idx = load_json(ip, {"race_id": self.rid, "chunks": []})
        idx["chunks"].append({"i": self.n, "t0": self.buf[0]["t"], "t1": self.buf[-1]["t"], "w0": self.buf[0]["w"]})
        save_json(ip, idx)
        self.n += 1
        self.buf, self.t0 = [], None

    def events(self, evs):
        if self.rid and evs:
            os.makedirs(self._dir(), exist_ok=True)
            with open(os.path.join(self._dir(), "events.jsonl"), "a") as f:
                f.write("".join(json.dumps(e) + "\n" for e in evs))


race_rec = RaceRecorder()

REPLAY_DAYS = float(os.environ.get("PITWALL_REPLAY_DAYS", "7"))   # full replays kept this long; results forever


def prune_replays(now=None):
    """Delete replay telemetry older than REPLAY_DAYS: each race's 60 s chunks (its index stays, marked expired;
    results, quali, events and track stay forever) and the old v1 daily firehose files in replay/."""
    cut = (now or time.time()) - REPLAY_DAYS * 86400
    freed = 0
    races = os.path.join(DATA_DIR, "races")
    for rid in sorted(os.listdir(races)) if os.path.isdir(races) else []:
        rdir = os.path.join(races, rid, "replay")
        chunks = [os.path.join(rdir, f) for f in (os.listdir(rdir) if os.path.isdir(rdir) else ()) if f.endswith(".jsonl.gz")]
        if chunks and (load_json(os.path.join(races, rid, "meta.json"), None) or {}).get("endurance"):
            limit = cut + (REPLAY_DAYS - min(REPLAY_DAYS, END.REPLAY_DAYS)) * 86400
            old = chunks if max(map(os.path.getmtime, chunks)) < limit else []      # a day long: whole, or not at all
        else:
            old = [fp for fp in chunks if os.path.getmtime(fp) < cut]
        for fp in old:
            freed += os.path.getsize(fp)
            os.remove(fp)
        if old and len(old) == len(chunks):
            ip = os.path.join(rdir, "index.json")
            idx = load_json(ip, None)
            if idx is not None and not idx.get("expired"):
                save_json(ip, dict(idx, expired=True))
    for f in os.listdir(REPLAY_DIR) if os.path.isdir(REPLAY_DIR) else ():
        fp = os.path.join(REPLAY_DIR, f)
        if f.startswith("frames-") and f.endswith(".jsonl.gz") and os.path.getmtime(fp) < cut:
            freed += os.path.getsize(fp)
            os.remove(fp)
    if freed:
        print("replays: freed %.0f MB (keeping %g days)" % (freed / 1e6, REPLAY_DAYS), flush=True)
    return freed


def evict_file_cache(root=None):
    """Ask the kernel to drop cached pages of every file on the volume. The host bills the container's memory
    including the page cache, so replays written (and backups read) would otherwise sit there as billed RAM."""
    if not hasattr(os, "posix_fadvise"):
        return 0
    n = 0
    for d, _, files in os.walk(root or DATA_DIR):
        for f in files:
            try:
                fd = os.open(os.path.join(d, f), os.O_RDONLY)
            except OSError:
                continue
            try:
                os.posix_fadvise(fd, 0, 0, os.POSIX_FADV_DONTNEED)
                n += 1
            except OSError:
                pass
            finally:
                os.close(fd)
    return n


def housekeeping():
    """Every 10 min drop the volume's page cache; every 6 h age out old replays so the volume never fills."""
    k = 0
    while True:
        try:
            if k % 36 == 0:
                prune_replays()
                ANALYTICS.prune()
            evict_file_cache()
        except Exception:
            traceback.print_exc()
        k += 1
        time.sleep(600)


def recorder():
    """10 Hz telemetry of every car + the race events, into the per-race replay (RaceRecorder) while a session
    is on. replay/cars.jsonl logs car identity changes; replay/track.json is the track at boot."""
    os.makedirs(REPLAY_DIR, exist_ok=True)
    try:
        save_json(os.path.join(REPLAY_DIR, "track.json"), TRACK_VIEW)
    except Exception:
        traceback.print_exc()
    ident = {}
    while True:
        try:
            time.sleep(RECORD_DT)
            if FROZEN.is_set():
                continue
            d = SIM.director
            if d is not None and d.phase in ("break", "overnight") and race_rec.rid is None:
                with EV_LOCK:       # nothing is recorded between sessions: skip the 10 Hz frame
                    del EV_LOG[:]
                continue
            frame, idn = build_frame()
            if idn != ident:
                with open(os.path.join(REPLAY_DIR, "cars.jsonl"), "a") as f:
                    f.write(json.dumps({"w": frame["w"], "cars": {i: dict(zip(("name", "owner", "num", "color", "slot"), v))
                                                                  for i, v in idn.items()}}) + "\n")
                ident = idn
            race_rec.add(frame, idn)
            with EV_LOCK:
                evs = EV_LOG[:]
                del EV_LOG[:]
            race_rec.events(evs)
        except Exception:
            traceback.print_exc()
            time.sleep(1)


# ---------------- bot folder watcher (also picks up local edits to data/bots/<user>.py) ----------------
def scan_bots():
    os.makedirs(BOT_DIR, exist_ok=True)
    while True:
        try:
            apply_queued()
            for fn in os.listdir(BOT_DIR):
                name = fn[:-3]
                if not fn.endswith(".py") or name not in ACCOUNTS or benched(name):
                    continue
                d = SIM.director
                if d is not None and name in d.pending:
                    continue  # the director retries at qualifying, without polling every waiting script
                path = bot_path(name)
                team = SIM.team(name)
                if len(team) < CARS_PER_PLAYER:
                    SIM.add_team(name, path)
                elif os.path.getmtime(path) != team[0].mtime:
                    with open(path, "rb") as f:
                        archive_script(name, f.read())
                    SIM.reload_team(name)
        except Exception:
            traceback.print_exc()
        time.sleep(0.5)


# ---------------- practice ----------------
# Opt-in local development only. Run the same nine first-drive presets as the browser.
# A guest is a practice file, never a player account or an arbitrary script upload.
GUEST_STARTERS = {}
GUEST_LOCK = threading.Lock()
GUESTS = {}  # private browser key -> public practice name


def local_guest_starters():
    if os.environ.get("PITWALL_LOCAL_GUESTS") != "1":
        return
    if (os.environ.get("HOST", "127.0.0.1") != "127.0.0.1" or not PRACTICE_ON or
            os.environ.get("PITWALL_V2", "1") != "1"):
        raise ValueError("Local guests require a loopback race server with practice enabled")
    with open(os.path.join(STATIC, "js", "ui", "starter.js")) as f:
        source = f.read() + """
        for (const setup of ["grip", "balanced", "speed"])
            for (const pass of ["early", "normal", "late"])
                console.log(JSON.stringify([setup, pass, starterCode(setup, pass)]));
        """
    rows = subprocess.check_output(["node", "--input-type=module"], input=source, text=True, timeout=10)
    for setup, timing, code in map(json.loads, rows.splitlines()):
        GUEST_STARTERS[setup, timing] = code


def guest_practice(data):
    if not isinstance(data, dict) or not isinstance(data.get("key"), str):
        return 400, {"error": "Invalid guest key"}
    key = data["key"]
    if not re.fullmatch(r"[0-9a-f]{32}", key):
        return 400, {"error": "Invalid guest key"}
    with GUEST_LOCK:
        owner = GUESTS.get(key)
        if data.get("stop") is True:
            if owner:
                try:
                    os.remove(os.path.join(PRACTICE_BOTS, owner + ".py"))
                except FileNotFoundError:
                    pass
                del GUESTS[key]
            return 200, {"ok": True}
        code = GUEST_STARTERS.get((str(data.get("setup")), str(data.get("pass"))))
        if not code or "code" in data:
            return 400, {"error": "Choose a starter setup and passing distance."}
        running = practice_running()
        if owner not in running and len(running) >= PRACTICE_MAX:
            return 409, {"error": "Practice is full. Try again in a few minutes."}
        if not owner:
            owner = "guest_" + secrets.token_hex(3)
            while owner in ACCOUNTS or owner in running:
                owner = "guest_" + secrets.token_hex(3)
        write_script(PRACTICE_BOTS, owner, code)
        GUESTS[key] = owner
        return 200, {"owner": owner}


def drop_team(owner, where="practice"):
    """Take a player's cars off a child server when their script is removed, including the qualifying reserve."""
    with SIM.lock:
        team = SIM.team(owner)
        if SUPPORT:
            garage = SIM.director.garage
            team += [garage.pop(name) for name, c in list(garage.items()) if c.owner == owner]
        for c in team:
            SIM.cars.pop(c.name, None)
    for c in team:
        try:
            c.worker.stop()
        except Exception:
            pass
    if team:
        event("info", "%s left %s" % (owner, where))


def scan_practice():
    """Practice server: run every script the race server put in bots/ (one car each, hot-reloaded when it
    changes) and drop cars whose script was removed. Accounts are re-read now and then for colours and liveries."""
    os.makedirs(BOT_DIR, exist_ok=True)
    acc_at = 0.0
    while True:
        try:
            if time.time() - acc_at > 10:
                acc_at = time.time()
                acc = load_json(ACCOUNTS_FILE, None)
                if isinstance(acc, dict):
                    ACCOUNTS.update(acc)
            names = {fn[:-3] for fn in os.listdir(BOT_DIR) if fn.endswith(".py") and NAME_RE.match(fn[:-3])}
            for name in sorted(names):
                path = bot_path(name)
                team = SIM.team(name)
                if not team:
                    SIM.add_team(name, path)
                elif os.path.getmtime(path) != team[0].mtime:
                    SIM.reload_team(name)
            for owner in {c.owner for c in list(SIM.cars.values())} - names:
                drop_team(owner)
            practice_load_track()
            practice_setups()
        except Exception:
            traceback.print_exc()
        time.sleep(0.5)


def practice_supervisor():
    """Race server: keep the practice server running (restart it if it dies) and retire stale practice cars."""
    os.makedirs(PRACTICE_BOTS, exist_ok=True)
    fails = 0
    while not STOPPING.is_set():
        p = PRACTICE_PROC[0]
        if p is None or p.poll() is not None:
            if p is not None:
                fails += 1
                print("practice server exited (%s); restarting" % p.returncode, flush=True)
            env = {k: v for k, v in os.environ.items()
                   if not any(x in k for x in ("TOKEN", "SECRET", "LAUNCH_AT", "NONSTOP", "GRID_START", "QUALI", "DIST_FIX", "DEMO", "WEBHOOK"))}
            env.update(PITWALL_PRACTICE_MODE="1", PITWALL_DATA=PRACTICE_DIR, PITWALL_V2="0", PITWALL_CARS="1",
                       PORT=str(PRACTICE_PORT), HOST="127.0.0.1", PITWALL_ACCOUNTS_FILE=ACCOUNTS_FILE,
                       PITWALL_PRACTICE_KEY=PRACTICE_KEY, PITWALL_PRACTICE_SETUPS=os.path.join(DATA_DIR, "setups"))
            try:
                PRACTICE_PROC[0] = subprocess.Popen([sys.executable, os.path.abspath(__file__)], cwd=ROOT, env=env)
            except Exception:
                traceback.print_exc()
            time.sleep(min(60, 5 * fails))
        try:
            for fn in os.listdir(PRACTICE_BOTS):
                fp = os.path.join(PRACTICE_BOTS, fn)
                ttl = min(1800, PRACTICE_TTL) if GUEST_STARTERS and fn.startswith("guest_") and fn[:-3] not in ACCOUNTS else PRACTICE_TTL
                if fn.endswith(".py") and time.time() - os.path.getmtime(fp) > ttl:
                    os.remove(fp)
            if GUEST_STARTERS:
                with GUEST_LOCK:
                    running = practice_running()
                    for key in list(GUESTS):
                        if GUESTS[key] not in running:
                            del GUESTS[key]
        except OSError:
            pass
        try:
            practice_track_sync()
        except Exception:
            traceback.print_exc()
        time.sleep(5)


PRACTICE_TRACK_AT = [None]


def practice_track_sync():
    """Race server: practice drives the next Grand Prix's track (announced at reveal time, before qualifying),
    else the one racing now. Written to practice/track.json when it changes; the practice server switches to it."""
    d = SIM.director
    nxt = getattr(d, "_next", None) if d is not None else None
    t = nxt[1] if nxt else WORLD
    rid = nxt[0] if nxt else (d.slot or {}).get("race_id") if d is not None and d.slot else None
    key = (rid, t.id, t.meta.get("setting"))
    if key == PRACTICE_TRACK_AT[0]:
        return
    classic = t.meta.get("type") == "classic" or t.id == "classic"
    save_json(os.path.join(PRACTICE_DIR, PRACTICE_TRACK),
              {"race_id": rid, "id": t.id, "name": t.meta.get("name") or "Classic",
               "pts": None if classic else t.pts, "meta": t.meta})
    PRACTICE_TRACK_AT[0] = key


def practice_ctx():
    """Practice server: what an API v2 bot's setup(ctx) gets (as in a race weekend's break)."""
    return {"race_id": PRACTICE_ON_TRACK.get("race_id"), "type": "practice", "laps": None, "track": GEOM, "budget": 60}


PRACTICE_ON_TRACK = {}   # practice server: the track.json it is driving


def practice_load_track():
    """Practice server: switch to the track the race server put in track.json (if it changed). Every car goes back
    to its box on the new track, lap times start over and the bots restart with it (and choose a new setup)."""
    fp = os.path.join(DATA_DIR, PRACTICE_TRACK)
    try:
        mt = os.path.getmtime(fp)
    except OSError:
        return
    if PRACTICE_ON_TRACK.get("_mt") == mt:
        return
    j = load_json(fp, None)
    PRACTICE_ON_TRACK["_mt"] = mt
    if not isinstance(j, dict) or (j.get("id"), j.get("race_id"), (j.get("meta") or {}).get("setting")) == tuple(PRACTICE_ON_TRACK.get(k) for k in ("id", "race_id", "setting")):
        return
    try:
        t = Track(j["pts"], tuple(j["pts"][0]), j.get("meta"), dense=True) if j.get("pts") else Track(meta=j.get("meta"))
    except Exception:
        traceback.print_exc()
        return
    with SIM.lock:
        set_world(t)
        SIM.timing = Timing(L)
        # lap times belong to a track: forget every saved one, not just the cars on track now. A player who wasn't
        # practising at the switch got their old best back from STATS when they next uploaded (a time from another
        # track, often far quicker than the car can do here)
        STATS.clear()
        save_json(STATS_FILE, STATS)
        for c in list(SIM.cars.values()):
            SIM._reset_car(c)
            c.put_in_box(first=True, wait=0.0)
            c.damage = 0.0
            c.ers_cap = 0.0          # a fresh setup (and battery) once the bot has chosen one for this track
            c.setup = None
    with HOSTS_LOCK:
        hosts = [h for h in HOSTS.values() if h.workers]
    for h in hosts:
        h.setups = {}
        h.dirty = True
    PRACTICE_ON_TRACK.update({k: j.get(k) for k in ("id", "race_id", "name")}, setting=(j.get("meta") or {}).get("setting"))
    event("track", "PRACTICE: now on %s, the next Grand Prix's track" % (j.get("name") or "the Classic")
          if j.get("pts") else "PRACTICE: now on the Classic track")


def practice_setups():
    """Practice server: API v2 cars run the setup a race would give them: the locked manual setup (Car setup on the
    site), else what the bot's setup(ctx) returned for this track, else neutral. The battery fills when it changes."""
    for c in list(SIM.cars.values()):
        if c.api < 2:
            continue
        manual = load_json(os.path.join(PRACTICE_SETUPS, "%s.json" % c.owner), {}) if PRACTICE_SETUPS else {}
        want = manual.get("levels") if isinstance(manual, dict) and manual.get("locked") else None
        if want is None:
            want = (getattr(c.worker.host, "setups", None) or {}).get(c.name) if getattr(c.worker, "host", None) else None
            if want is None:
                want = getattr(c.worker, "setup_reply", None)
        lv, err = SETUP.validate(want) if want is not None else (None, "none")
        lv = lv or SETUP.NEUTRAL
        if c.ers_cap <= 0.0 or c.setup != lv:
            with SIM.lock:
                c.apply_setup(lv)


def practice_running():
    try:
        return sorted(fn[:-3] for fn in os.listdir(PRACTICE_BOTS) if fn.endswith(".py"))
    except OSError:
        return []


def practice_get(path, timeout=5.0):
    """Race server -> practice server GET; returns (status, content type, body) or None if it is down."""
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (PRACTICE_PORT, path), headers={"X-Practice-Key": PRACTICE_KEY})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.headers.get("Content-Type", "application/json"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", "application/json"), e.read()
    except Exception:
        return None


def write_script(folder, user, code):
    os.makedirs(folder, exist_ok=True)
    fp = os.path.join(folder, user + ".py")
    tmp = fp + ".tmp"
    with open(tmp, "w") as f:
        f.write(code)
    os.replace(tmp, fp)


# ---------------- Race B (race/support.py) ----------------
def support_supervisor(ch):
    """Race server: keep a division's server running (restart it if it dies) while there is something for it to race."""
    os.makedirs(ch.bots, exist_ok=True)
    fails = 0
    while not STOPPING.is_set():
        p = ch.proc[0]
        if not ch.wanted():
            if p is not None:
                stop_children(ch)
                fails = 0
        elif p is None or p.poll() is not None:
            if p is not None:
                fails += 1
                print("%s server (%s) exited (%s); restarting" % (ch.name, ch.url, p.returncode), flush=True)
            env = {k: v for k, v in os.environ.items()
                   if not any(x in k for x in ("TOKEN", "SECRET", "LAUNCH_AT", "NONSTOP", "GRID_START", "QUALI", "DIST_FIX", "DEMO", "WEBHOOK", "SHIFT"))}
            env.update(PITWALL_SUPPORT_MODE="1", PITWALL_DATA=ch.dir, PITWALL_TIER=ch.name, PITWALL_MAIN_DATA=DATA_DIR, PITWALL_PRACTICE="0",
                       PORT=str(ch.port), HOST="127.0.0.1", PITWALL_ACCOUNTS_FILE=ACCOUNTS_FILE,
                       PITWALL_PRACTICE_KEY=PRACTICE_KEY, **ch.env)
            try:
                ch.proc[0] = subprocess.Popen([sys.executable, os.path.abspath(__file__)], cwd=ROOT, env=env)
            except Exception:
                traceback.print_exc()
            time.sleep(min(60, 5 * fails))
        time.sleep(5)


def stop_children(*children):
    """Stop these servers, all at once: each saves its race first."""
    procs = [c.proc[0] for c in children if c.proc[0] is not None]
    for p in procs:
        p.terminate()
    for p in procs:
        try:
            p.wait(8)
        except Exception:
            p.kill()
    for c in children:
        c.proc[0] = None


def support_get(path, timeout=5.0, ch=F2, data=None):
    """Race server -> division server. Return status, content type and body, or None if it is down."""
    req = urllib.request.Request("http://127.0.0.1:%d%s" % (ch.port, path), headers={"X-Practice-Key": PRACTICE_KEY})
    if data is not None:
        req.add_header("Content-Type", "application/json")
        req.data = json.dumps(data, ensure_ascii=False).encode()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, r.headers.get("Content-Type", "application/json"), r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", "application/json"), e.read()
    except Exception:
        return None


def support_store(ch=F2):
    from race.store import Store
    return Store(ch.dir)


def rb_start(out, cars, stage="grid"):
    """Race server: hand F2 and F3 their teams, for the grid (`out` in qualifying order) or for their own qualifying."""
    if not SUPPORT_ON:
        return
    QUALI_JOBS.clear()
    for tier in (2, 3):
        owners = [name for name in out if SIM.director.levels.get(name, 3) == tier]
        if owners:
            jid = start_division(owners, [c for c in cars if c.owner in owners], tier, stage)
            if stage == "quali" and jid:
                QUALI_JOBS[tier] = jid


def rb_quali(out, cars):
    rb_start(out, cars, "quali")


def divisions_racing():
    """Is the last F2 or F3 race still on? (A server that went quiet doesn't count.)"""
    return any(live.get("phase") in ("grid", "race") and time.time() - live.get("at", 0) < 30 for live in (RB_LIVE, F3_LIVE))


def call_divisions():
    """Qualifying can't wait any longer: have the F2 and F3 races still running classified now, so their results count."""
    from race import support as RB
    for directory, live in ((SUPPORT_DIR, RB_LIVE), (F3_DIR, F3_LIVE)):
        if live.get("phase") in ("grid", "race") and live.get("job"):
            save_json(os.path.join(directory, RB.CALL), {"job": live["job"]})


def division_times():
    """F2's and F3's qualifying times, or None while one of them is still running its last laps."""
    times = {}
    for tier, jid in QUALI_JOBS.items():
        live = F3_LIVE if tier == 3 else RB_LIVE
        if live.get("job") != jid or not live.get("quali_done"):
            return None
        times.update(live.get("quali") or {})
    return times


def send_job(ch, scripts, job):
    """Hand a division's server its next session: `scripts` {team: its script file} in grid order. -> the job's id"""
    from race import support as RB
    for owner, src in scripts.items():
        if (job["stage"] == "grid" and ch.live.get("race_id") == job["slot"]["race_id"]
                and owner in rb_teams(ch.live) and os.path.isfile(os.path.join(ch.bots, owner + ".py"))):
            continue   # already qualified here; the live script may have changed during qualifying
        with open(src) as f:
            write_script(ch.bots, owner, f.read())
    save_json(os.path.join(ch.dir, RB.JOB), dict(job, lineup=list(scripts), created=time.time()))
    ch.live.update(race_id=job["slot"]["race_id"], lineup=list(scripts), phase=job["stage"], at=time.time())
    return job["id"]


def start_division(out, cars, tier, stage="grid"):
    d = SIM.director
    if not SUPPORT_ON or d is None:
        return
    lineup = [owner for owner in out if os.path.exists(bot_path(owner))]       # `out` is in qualifying order
    if not lineup:
        return
    wx = SIM.weather
    meta = {k: v for k, v in (getattr(d, "meta", None) or {}).items() if k != "outline"}
    job = {"id": "%s-%s-%d" % (d.slot["race_id"], stage, int(time.time())), "stage": stage, "slot": d.slot, "laps": d.laps_total,
           "start_at": SIM.start_at, "t_phase": d.t_phase, "quali_s": d.quali_s, "meta": meta,
           "quali": {k: v for k, v in d.quali.items() if k.split("#")[0] in lineup},
           "setups": {c.name: c.setup for c in cars if c.setup},
           "weather": wx.dump() if wx is not None else None,
           "created": time.time()}
    send_job(F3 if tier == 3 else F2, {owner: bot_path(owner) for owner in lineup}, job)
    event("info", "F%d %s — %s" % (tier, "qualifying" if stage == "quali" else "grid", ", ".join(lineup)))
    return job["id"]


def rb_teams(live=None):
    """Teams in a Race B session right now (their uploads go there)."""
    live = RB_LIVE if live is None else live
    if live.get("phase") in ("quali", "grid", "race"):
        return set(live.get("lineup") or ())
    return set()


def rb_poll(ch):
    """Race server: keep a division's live state (shown in the race's own, used by the markets) up to date."""
    live = ch.live
    while True:
        try:
            got = support_get("/api/internal/race", timeout=3, ch=ch) if ch.proc[0] is not None else None
            if got and got[0] == 200:
                st = json.loads(got[2])
                live.update(st, at=time.time())
            elif live.get("phase") in ("quali", "grid", "race") and time.time() - live.get("at", 0) > 120:
                live["phase"] = "break"
        except Exception:
            traceback.print_exc()
        time.sleep(2)


def scan_support():
    """Race B server: start each new job; put the line-up's scripts on track, reload them when they change."""
    from race import support as RB
    os.makedirs(BOT_DIR, exist_ok=True)
    d = SIM.director
    acc_at = end_at = 0.0
    parent = os.getppid()
    while True:
        try:
            if END.MODE and os.getppid() != parent:       # the race server died: its next one carries this race on
                os.kill(os.getpid(), signal.SIGTERM)
                return
            if time.time() - acc_at > 10:
                acc_at = time.time()
                acc = load_json(ACCOUNTS_FILE, None)
                if isinstance(acc, dict):
                    ACCOUNTS.update(acc)
            job = load_json(os.path.join(DATA_DIR, RB.JOB), None)
            if job and job.get("id") != (d.job or {}).get("id"):
                if not d.stale(job, time.time()):
                    if d.phase == "race":      # still racing the last one (it ran long): classify it as it stands
                        d.call_race()
                    d.start_job(job)
                elif END.MODE and d.phase == "break":
                    d.over = job["id"]
            if not END.MODE and time.time() - end_at > 5:       # this division's endurance race, run by another server
                end_at = time.time()
                END.collect(d.store, os.path.join(d.main_dir, "endurance", RB.NAME.lower()))
            d.check_call(load_json(os.path.join(DATA_DIR, RB.CALL), None))
            if d.phase in ("quali", "grid", "race"):
                for owner in list(d.lineup) + sorted(getattr(d, "rejoin", ()) or ()):
                    path = bot_path(owner)
                    if not os.path.exists(path):
                        drop_team(owner, "the division")
                        continue
                    team = SIM.team(owner)
                    if not team:
                        d.late_join(owner, path)
                    elif RELIEF.on():        # the endurance race: a new script waits for the pits
                        RELIEF.check(owner, path)
                    elif owner not in SWAP_BUSY and os.path.getmtime(path) != team[0].mtime:
                        SIM.reload_team(owner)
        except Exception:
            traceback.print_exc()
        time.sleep(0.5)


def support_main():
    """Race B server: a director that only runs the races the race server hands it; localhost only."""
    from race import support as RB
    os.makedirs(BOT_DIR, exist_ok=True)
    if END.MODE:
        os.nice(END.NICE)          # the bots inherit it: the normal races come first
    if _linux_bot_user():
        os.chmod(DATA_DIR, 0o700)
    ACCOUNTS.update(load_json(ACCOUNTS_FILE, {}))
    STATS.update(load_json(STATS_FILE, {}))
    SLOTS.update(load_json(SLOTS_FILE, {}))
    live = load_json(LIVE_FILE, {})
    if END.MODE or time.time() - live.get("saved_at", 0) < 600:      # an endurance race carries on after any outage
        LIVE.update(live.get("cars", {}))
        SIM.start_at = float(live.get("start_at", 0) or 0)
    SIM.director = RB.SupportDirector(sys.modules[__name__], DATA_DIR, os.environ.get("PITWALL_MAIN_DATA") or DATA_DIR,
                                      laps_total=int(os.environ.get("PITWALL_LAPS", "50")),
                                      results_s=float(os.environ.get("PITWALL_RESULTS_S", "120")))
    SIM.phase = "break"
    SIM.director.restore(load_json(os.path.join(DATA_DIR, "director.json"), {}), load_json(os.path.join(DATA_DIR, RB.JOB), None))
    if END.MODE and SIM.director.phase != "race":     # a new grid starts with fresh cars
        LIVE.clear()
        STATS.clear()

    def stop_division(signum, frame):
        # Both systemd and the parent send SIGTERM. Finish the checkpoint on the first request.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        raise KeyboardInterrupt

    # Only save a fully restored director. Cover termination during startup too.
    try:
        signal.signal(signal.SIGTERM, stop_division)
        threading.Thread(target=SIM.run, daemon=True).start()
        threading.Thread(target=scan_support, daemon=True).start()
        threading.Thread(target=stats_saver, daemon=True).start()
        if RECORDS:
            threading.Thread(target=recorder, daemon=True).start()
        with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as srv:
            srv.daemon_threads = True
            print("PITWALL %s server on 127.0.0.1:%d" % (RB.NAME, PORT), flush=True)
            srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        save_stats()
        save_live()
        SIM.director.save()
        SIM.stop_workers()


# ---------------- HTTP ----------------
# set_world replaces GEOM on a reveal. Share one immutable wire representation
# until then, including across viewers that arrive at the same time.
_track_cache = None
_track_lock = threading.Lock()


def track_response():
    global _track_cache
    with _track_lock:
        geom = GEOM
        if _track_cache is None or _track_cache[0] is not geom:
            raw = json.dumps(geom, separators=(",", ":")).encode()
            tag = f'W/"{hashlib.sha256(raw).hexdigest()}"'
            _track_cache = (geom, raw, gzip.compress(raw, 6), tag)
        return _track_cache[1:]


# The public JS, CSS and car models are shared across viewers. Key by content
# so editing a file invalidates it even when its length stays the same.
@functools.lru_cache(maxsize=80)
def gzip_static(body):
    return gzip.compress(body, 6, mtime=0)


class BodyCount:
    """A connection's input that counts what is read with read(): the bodies (request lines and headers come with readline)."""
    def __init__(self, f):
        self.f, self.count = f, 0

    def read(self, *a):
        data = self.f.read(*a)
        self.count += len(data)
        return data

    def __getattr__(self, k):
        return getattr(self.f, k)


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    body_len = 0       # what this request's Content-Length says (None = its end can't be told)

    def log_message(self, *a):
        pass

    def setup(self):
        super().setup()
        self.rfile = BodyCount(self.rfile)

    def parse_request(self):
        self.body_len = 0
        if not super().parse_request():
            return False
        lengths = {v.strip() for v in self.headers.get_all("Content-Length") or ()} - {""}
        if self.headers.get("Transfer-Encoding") or len(lengths) > 1 or any(not re.fullmatch("[0-9]{1,18}", v) for v in lengths):
            self.body_len, self.close_connection = None, True
            if self.command == "POST":
                self._send(400, {"error": "send the body with one Content-Length"})
                return False
        else:
            self.body_len = int(lengths.pop()) if lengths else 0
        return True

    def handle_one_request(self):
        """The rest of a body that the reply didn't wait for (not logged in, no such page...) is read and dropped here, so that the
        next request starts where it should, and a connection that closes now doesn't take the reply along (_too_large)."""
        self.rfile.count = self.body_len = 0
        super().handle_one_request()
        if self.body_len is None:
            self._discard(DISCARD_MAX, wait=0.2)
            return
        left = self.body_len - self.rfile.count
        if left > 0 and (self.body_len <= DISCARD_MAX or not self.close_connection):
            self._discard(left)
            self.connection.settimeout(self.timeout)
            if left > DISCARD_MAX:
                self.close_connection = True

    def end_headers(self):
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        super().end_headers()

    def _cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _cache_headers(self, tag):
        self.send_header("Cache-Control", "no-cache")
        self.send_header("ETag", tag)
        self.send_header("Vary", "Accept-Encoding")

    def _not_modified(self, tag):
        if self.headers.get("If-None-Match") != tag:
            return False
        self.send_response(304)
        self._cache_headers(tag)
        self._cors()
        self.end_headers()
        return True

    def _send(self, code, body, ctype="application/json", *, etag=None, compressed=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        gz = (len(body) > 1200 and "gzip" in self.headers.get("Accept-Encoding", "")
              and not ctype.startswith(("image/png", "image/jpeg", "image/webp", "video/", "audio/")))
        if gz:
            if compressed is not None:
                body = compressed
            elif etag and len(body) <= 2 * 1024 * 1024:
                body = gzip_static(body)
            else:
                body = gzip.compress(body, 6)
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        if gz:
            self.send_header("Content-Encoding", "gzip")
        if etag:
            self._cache_headers(etag)
        else:
            if gz:
                self.send_header("Vary", "Accept-Encoding")
            self.send_header("Cache-Control", "public, max-age=86400" if ctype == "audio/mpeg" else "no-store")
        self._cors()
        self.end_headers()
        self.wfile.write(body)

    def _json(self):
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > MAX_CODE + 10_000:
            raise ValueError("request too large")
        raw = self.rfile.read(n).decode("utf-8", "replace") if n else ""
        return json.loads(raw or "{}")

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header("Access-Control-Max-Age", "7200")   # one preflight per 2 h, not one per request
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _decisions(self, owner):
        with SIM.lock:
            cars = {str(c.id): c.worker.inspect_decision() for c in SIM.team(owner)}
        return self._send(200, {"cars": cars})

    def do_GET(self):
        path = urlparse(self.path).path
        if not (SUPPORT or PRACTICE):
            ANALYTICS.count_request("GET", path)
        if path == "/":
            path = "/index.html"
        if path == "/api/track":
            raw, compressed, tag = track_response()
            if not self._not_modified(tag):
                self._send(200, raw, etag=tag, compressed=compressed)
            return
        if (path.startswith("/practice/api/") or path == "/api/practice/me") and not PRACTICE and not PRACTICE_ON:
            return self._send(404, {"error": "practice is closed"})
        if path.startswith("/practice/api/") and not PRACTICE:   # the practice track's live feed, from the practice server
            sub = path[len("/practice"):]
            if sub == "/api/ws":
                return self._practice_ws()
            if sub not in ("/api/track", "/api/snapshot", "/api/params"):
                return self._send(404, {"error": "not found"})
            qs = urlparse(self.path).query
            got = practice_get(sub + ("?" + qs if qs else ""))
            if got is None:
                return self._send(503, {"error": "the practice server is starting, try again in a few seconds"})
            code, ctype, body = got
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        f3 = path.startswith(("/f3/api/", "/api/f3/"))
        if path == "/api/divisions" and not SUPPORT and not PRACTICE:
            state = load_json(os.path.join(DATA_DIR, "divisions.json"), {})
            return self._send(200, {k: state.get(k) for k in ("teams", "changes", "race_id")})
        ch = CHILDREN.get(path.split("/api/", 1)[0]) if "/api/" in path and not PRACTICE and not SUPPORT else None
        if ch is not None:   # another division's live feed, or an endurance race's, from its server
            if ch in (F2, F3) and not SUPPORT_ON:
                return self._send(404, {"error": "Race B is off"})
            if not ch.wanted():
                return self._send(404, {"error": "there is no endurance race on"})
            sub = path[len(ch.url):]
            if sub == "/api/ws":
                return self._child_ws(ch.port, ch.viewers, ch.name)
            if sub not in ("/api/track", "/api/snapshot", "/api/params"):
                return self._send(404, {"error": "not found"})
            qs = urlparse(self.path).query
            got = support_get(sub + ("?" + qs if qs else ""), ch=ch)
            if got is None:
                return self._send(503, {"error": "the race's server is starting, try again in a few seconds"})
            code, ctype, body = got
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        if SUPPORT and path == "/api/internal/race":   # race server only (shared key): where Race B is
            if not hmac.compare_digest(self.headers.get("X-Practice-Key", "").encode(), PRACTICE_KEY.encode()):
                return self._send(403, {"error": "forbidden"})
            dd = SIM.director
            snap = dd.snapshot()
            return self._send(200, {"race_id": snap.get("race_id"), "phase": dd.phase, "lineup": list(dd.lineup),
                                    "job": (dd.job or {}).get("id"), "over": dd.over, "flag_at": (dd.slot or {}).get("flag_at"),
                                    "waiting": RELIEF.teams_waiting(), "quali": dd.quali, "quali_done": dd.phase == "quali" and dd.quali_done,
                                    "lap": snap.get("lap"), "laps_total": snap.get("laps_total"), "flag": snap.get("flag"),
                                    "lights_out_at": snap.get("lights_out_at"), "cars": len(SIM.cars),
                                    "leader": next((c.name for c in SIM.rank()[:1]), None) if dd.phase == "race" else None})
        if path.startswith(("/api/race-b/", "/api/f3/")) and not PRACTICE and not SUPPORT:   # Race B results + standings (files)
            st = support_store(F3 if f3 else F2)
            path = path.replace("/api/f3/", "/api/race-b/", 1)
            q = parse_qs(urlparse(self.path).query)
            if path == "/api/race-b/standings":
                return self._send(*standings_table(st, q))
            if path == "/api/race-b/races":
                return self._send(200, {"races": st.race_ids()})
            if path == "/api/race-b/results":
                rid = (q.get("race") or [""])[0]
                if not re.match(r"^\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?$", rid):
                    return self._send(400, {"error": "race=YYYY-MM-DD-HHMM or YYYY-MM-DD-HHMMSS"})
                return self._send(200, {"results": st.load_race(rid, "results"), "quali": st.load_race(rid, "quali")})
            if path == "/api/race-b/live":
                return self._send(200, dict(F3_LIVE if f3 else RB_LIVE, on=SUPPORT_ON))
            return self._send(404, {"error": "not found"})
        # Decisions never enter snapshots, recordings, or the public feed.
        if path == "/api/my/decisions" and not (PRACTICE or SUPPORT):
            owner = session_user(self)
            if not owner:
                return self._send(401, {"error": "log in first"})
            feed = parse_qs(urlparse(self.path).query).get("feed", [""])[0]
            if feed not in ("", "/practice", *CHILDREN):
                return self._send(400, {"error": "unknown feed"})
            if feed:
                sub = "/api/internal/decisions?user=" + urllib.parse.quote(owner, safe="")
                got = (practice_get(sub, timeout=1) if feed == "/practice"
                       else support_get(sub, timeout=1, ch=CHILDREN[feed]))
                if not got or got[0] != 200:
                    return self._send(503, {"error": "feed unavailable"})
                return self._send(200, got[2])
            return self._decisions(owner)
        if path == "/api/internal/decisions" and (PRACTICE or SUPPORT):
            if not hmac.compare_digest(self.headers.get("X-Practice-Key", "").encode(), PRACTICE_KEY.encode()):
                return self._send(403, {"error": "forbidden"})
            return self._decisions(parse_qs(urlparse(self.path).query).get("user", [""])[0])
        if (PRACTICE or SUPPORT) and path == "/api/internal/status":   # race server only (shared key): one player's cars here
            if not hmac.compare_digest(self.headers.get("X-Practice-Key", "").encode(), PRACTICE_KEY.encode()):
                return self._send(403, {"error": "forbidden"})
            who = (parse_qs(urlparse(self.path).query).get("user") or [""])[0]
            out, cars = None, {}
            for car in SIM.team(who):
                w = car.worker
                with w.lock:
                    out = {"err": w.error, "log": list(w.log), "ms": w.ms, "alive": w.alive, "laps": car.laps,
                           "best": car.best_lap, "last": car.last_lap, "api": car.api, "status": car.status}
                    cars[car.name] = {k: out[k] for k in ("err", "log", "ms", "alive")}
            return self._send(200, {"car": out, "cars": cars})
        if path == "/api/practice/me" and not PRACTICE:
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            fp = os.path.join(PRACTICE_BOTS, user + ".py")
            try:
                with open(fp) as f:
                    code = f.read()
                until_t = os.path.getmtime(fp) + PRACTICE_TTL
            except OSError:
                code = until_t = None
            car = None
            if code is not None:
                got = practice_get("/api/internal/status?user=" + user, timeout=3)
                if got and got[0] == 200:
                    car = json.loads(got[2]).get("car")
            return self._send(200, {"running": code is not None, "code": code, "car": car, "until": until_t,
                                    "cars": len(practice_running()), "max": PRACTICE_MAX,
                                    "track": (load_json(os.path.join(PRACTICE_DIR, PRACTICE_TRACK), {}) or {}).get("name") or "Classic",
                                    "has_race_bot": os.path.exists(bot_path(user))})
        q = parse_qs(urlparse(self.path).query)
        d = SIM.director
        if path == "/api/schedule":   # today's races: types only; a track itself is only public once revealed
            from race import schedule as SCHED
            now = SIM.clock()
            sch = d.schedule if d is not None and hasattr(d.schedule, "day") else None
            live = sch is not None and hasattr(sch, "timeline")   # back to back: recent, live, next few (estimates)
            if live:
                rows = sch.timeline(now)
            else:
                rows = list(sch.day(SCHED.local_date(now)) if sch else SCHED.day(SCHED.local_date(now)))
                nxt = sch.next_slot(now) if sch is not None and hasattr(sch, "next_slot") else None
                if nxt and all(r["race_id"] != nxt["race_id"] for r in rows):
                    rows.append(nxt)             # late evening: tomorrow's first race is the next one
            out = []
            for sl in rows:
                row = {k: sl[k] for k in ("race_id", "quali_at", "reveal_at", "type") if k in sl}
                row.update({k: sl[k] for k in ("state", "phase", "start_at", "end_at", "est", "nominal", "hold_until") if sl.get(k) is not None})
                meta = d.store.load_race(sl["race_id"], "meta") if d is not None else None
                if meta:   # revealed: name, length and corners are public now
                    row.update({k: meta[k] for k in ("name", "length_km", "turns", "outline", "laps") if k in meta})
                out.append(row)
            return self._send(200, {"now": now, "races": out, "phase": d.phase if d else None,
                                    "revealed": d.revealed if d else None, "live_estimates": live,
                                    "pace_s_km": round(sch.pace(), 2) if live else None,
                                    "endurance": ORGANISER.public(now) if ORGANISER is not None else []})
        if path == "/api/standings" and d is not None:
            return self._send(*standings_table(d.store, q))
        m = re.match(r"^/api/replay/(\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?)(?:/(\w+))?$", path)
        if m and d is not None:   # public race replays: index, track, events, then 60 s gzip chunks
            rdir = os.path.join(d.store.race_dir(m.group(1)), "replay")
            what = m.group(2)
            if what is None:
                idx = load_json(os.path.join(rdir, "index.json"), None)
                return self._send(200, idx) if idx else self._send(404, {"error": "no replay for that race"})
            if what == "track":
                tr = d.store.load_race(m.group(1), "track")
                return self._send(200, tr) if tr else self._send(404, {"error": "no track"})
            if what == "events":
                try:
                    evs = []
                    with open(os.path.join(rdir, "events.jsonl")) as f:
                        for x in f:
                            try:
                                evs.append(json.loads(x)) if x.strip() else None
                            except ValueError:   # a line cut short (a restart mid-write): skip it
                                pass
                    return self._send(200, {"events": evs})
                except OSError:
                    return self._send(200, {"events": []})
            if what.isdigit():
                fp = os.path.join(rdir, "%d.jsonl.gz" % int(what))
                if not os.path.exists(fp):
                    if load_json(os.path.join(rdir, "index.json"), {}).get("expired"):
                        long_race = (d.store.load_race(m.group(1), "meta") or {}).get("endurance")
                        return self._send(410, {"error": "replays are kept for %g days" % (min(REPLAY_DAYS, END.REPLAY_DAYS) if long_race else REPLAY_DAYS)})
                    return self._send(404, {"error": "no such chunk"})
                with open(fp, "rb") as f:
                    body = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/gzip")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "public, max-age=31536000, immutable")
                self._cors()
                self.end_headers()
                self.wfile.write(body)
                return
            return self._send(404, {"error": "not found"})
        if path == "/api/benchmarks" and BENCHMARK is not None:
            return self._send(200, BENCHMARK.public())
        if path == "/api/races" and d is not None:
            # newest 50 by default; ?limit=N for the newest N, ?limit=all for every race ever finished (results are kept forever)
            lim = (q.get("limit") or [""])[0].lower()
            n = None if lim == "all" else (min(max(int(lim), 1), 100000) if lim.isdigit() else 50)
            ids = d.store.race_ids(limit=n)
            reply = {"races": ids, "total": len(d.store.race_ids(limit=None)) if n is not None else len(ids)}
            if q.get("details") == ["1"]:
                numbers = [st.number_map() for st in (d.store, support_store(F2), support_store(F3))]
                reply["details"] = {rid: dict(d.store.race_summary(rid)) for rid in ids}
                for rid, row in reply["details"].items():
                    if any(rid in m for m in numbers):
                        row["numbers"] = {"f%d" % (i + 1): m[rid] for i, m in enumerate(numbers) if rid in m}
            return self._send(200, reply)
        if path == "/api/results" and d is not None:       # ?race=<id>, or ?division=f1&number=99 (or number=latest)
            stores = {"f1": d.store, "f2": support_store(F2), "f3": support_store(F3)}
            rid, div, which = ((q.get(k) or [""])[0] for k in ("race", "division", "number"))
            if which:
                if div not in stores or not (which == "latest" or re.match(r"^[1-9]\d{0,6}$", which)):
                    return self._send(400, {"error": "division=f1|f2|f3 and number=1, 2, 3... or latest"})
                rid = stores[div].race_by_number(which)
                if rid is None:
                    return self._send(404, {"error": "%s has no race %s yet" % (div.upper(), which) if which != "latest" else "%s hasn't finished a race yet" % div.upper()})
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?", rid):
                return self._send(400, {"error": "race=YYYY-MM-DD-HHMM or YYYY-MM-DD-HHMMSS"})
            def division_record(store, tier, name):
                # Finished rounds can still be waiting for collection by their division.
                record = store.load_race(rid, name)
                if record is None and tier in ENDURANCE:
                    record = support_store(ENDURANCE[tier]).load_race(rid, name)
                    if record:
                        record["endurance"] = True
                        record.pop("number", None)       # it gets one from its division
                return record
            records = {"race_id": rid, "last": {k: st.races_numbered() for k, st in stores.items()}}     # each division's newest number
            for tier, store, key in ((1, d.store, "results"), (2, support_store(F2), "race_b"), (3, support_store(F3), "f3")):
                records[key] = division_record(store, tier, "results")
                records["quali" if tier == 1 else key + "_quali"] = division_record(store, tier, "quali")
            return self._send(200, records)
        if path == "/api/admin/export":
            return self._export()
        if path == "/api/admin/analytics":   # ?day=YYYY-MM-DD[&off=<bytes you have>]: that day's events; no day: the days
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            if not want or not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + want):
                return self._send(404, {"error": "not found"})
            q = parse_qs(urlparse(self.path).query)
            if q.get("summary") == ["recap"]:
                with ACC_LOCK:
                    subscribers = sum(bool(a.get("recap_at")) for a in ACCOUNTS.values())
                return self._send(200, dict(subscribers=subscribers, sending=RECAP.configured()))
            if q.get("summary") == ["discord"] and DISCORD_LINKS is not None:
                return self._send(200, DISCORD_LINKS.summary())
            if q.get("summary") == ["activity"]:
                return self._send(200, {"requests": ANALYTICS.activity()})
            if q.get("summary") == ["google"]:
                # Aggregate only. A Google sign-in is not an email subscription.
                with ACC_LOCK:
                    linked = [a for a in ACCOUNTS.values() if a.get("google")]
                    saved = sum(bool(a.get("google_email")) for a in linked)
                return self._send(200, {"linked": len(linked), "with_email": saved})
            if q.get("summary") == ["accounts"]:
                return self._send(200, {"accounts": len(ACCOUNTS), "pit_boxes": track.max_boxes})
            day = q.get("day", [""])[0]
            if not day:
                return self._send(200, {"days": ANALYTICS.days()})
            try:
                data, nxt = ANALYTICS.read(day, int(num(q.get("off", ["0"])[0])))
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            return self._send(200, {"day": day, "next": nxt, "events": data.decode("utf-8", "replace")})
        if path == "/api/admin/events":   # Discord poster: only the events it hasn't seen (?off=<bytes it has>)
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            if not want or not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + want):
                return self._send(404, {"error": "not found"})
            off = int(num(parse_qs(urlparse(self.path).query).get("off", ["0"])[0]))
            out = {"size": 0, "events": "", "cars": ""}
            try:
                with open(os.path.join(REPLAY_DIR, "events.jsonl"), "rb") as f:
                    f.seek(0, 2)
                    out["size"] = f.tell()
                    if off > out["size"]:   # file was replaced: start over
                        off, out["reset"] = 0, True
                    f.seek(off)
                    data = f.read(8_000_000)
                    data = data[:data.rfind(b"\n") + 1]   # whole lines only
                    out["events"], out["size"] = data.decode("utf-8", "replace"), off + len(data)
                with open(os.path.join(REPLAY_DIR, "cars.jsonl")) as f:
                    out["cars"] = f.read()
            except FileNotFoundError:
                pass
            return self._send(200, out)
        if path == "/api/params":
            return self._send(200, {"params": P, "tyres": TYRES})
        if path == "/api/stream":
            return self.stream()
        if path == "/api/ws":
            return self.websocket()
        if path == "/api/snapshot":   # polling fallback: ?since=<last event id>
            q = parse_qs(urlparse(self.path).query)
            since = int(num(q.get("since", ["0"])[0]))
            snap, _ = live_payload(since if since > 0 else max(0, EV_ID[0] - 30))
            prof = viewer_profile(q)   # opted in (&view=map&q=low&snd=0): only what that view draws, compact JSON
            if prof:
                return self._send(200, json.dumps(lean_state(snap, feed_plan(prof)["drop"]), separators=(",", ":")))
            return self._send(200, snap)
        if path == "/api/auth/config":   # what the log-in box offers
            return self._send(200, {"google_client_id": GOOGLE_CLIENT_ID or None,
                                    "google_signup_only": bool(GOOGLE_CLIENT_ID and GOOGLE_SIGNUP_ONLY),
                                    "verify_by": VERIFY_BY if GOOGLE_CLIENT_ID and VERIFY_BY else None})
        if path == "/api/template":
            v3 = parse_qs(urlparse(self.path).query).get("api", [""])[0] == "3"
            with open(os.path.join(ROOT, "examples", "v3_template.py") if v3 else TEMPLATE_FILE) as f:
                return self._send(200, {"code": f.read()})
        if path.startswith("/api/telemetry/"):   # one team's cars this race: lap times and where the penalties happened
            owner = unquote(path[len("/api/telemetry/"):])
            result = telemetry(owner)
            if SUPPORT_ON and not (SUPPORT or PRACTICE) and not result["cars"]:
                # Prefer the actual lineup. During the first poll the grid assignment may arrive first.
                tier = next((n for n, live in ((3, F3_LIVE), (2, RB_LIVE)) if owner in (live.get("lineup") or ())), None)
                if not tier:
                    teams = load_json(os.path.join(DATA_DIR, "divisions.json"), {}).get("teams") or {}
                    tier = teams.get(owner)
                if tier in (2, 3):
                    got = support_get("/api/telemetry/" + urllib.parse.quote(owner, safe=""), timeout=2, ch=F3 if tier == 3 else F2)
                    if not got or got[0] != 200:
                        return self._send(503, {"error": "Division telemetry is temporarily unavailable"})
                    result = json.loads(got[2])
            return self._send(200, result)
        if path.startswith("/api/team/"):
            owner = path[len("/api/team/"):]
            account = ACCOUNTS.get(owner)
            if account is None:
                return self._send(404, {"error": "no such team"})
            return self._send(200, account.get("profile", {}))
        if path == "/api/me":
            user = session_user(self)
            return self._send(200, {"user": user, "admin": bool(user and ACCOUNTS.get(user, {}).get("admin")),
                                    "verified": verified(user) if user else False, "benched": benched(user) if user else False,
                                    "analytics": bool(user and ACCOUNTS.get(user, {}).get("analytics_at")),
                                    "google_email_status": google_email_status(user) if user else None,
                                    "has_bot": bool(user and os.path.exists(bot_path(user))),
                                    "livery": (ACCOUNTS.get(user) or {}).get("livery") if user else None})
        if path == "/api/markets":
            return self._send(200, mk_list(session_user(self)))
        if path == "/api/book":            # the hall of fame and the house's running total
            return self._send(200, MARKETS.board())
        if path.startswith("/api/markets/"):
            m = MARKETS.markets.get(path[len("/api/markets/"):])
            if not m:
                return self._send(404, {"error": "no such market"})
            user = session_user(self)
            with MARKETS.lock:
                out = MARKETS.public(m, user, hist=True)
                out["recent"] = [t for t in reversed(MARKETS.recent) if t["market"] == m["id"]][:25]
            return self._send(200, out)
        if path == "/api/my/data":   # privacy: download everything stored about my account (legal.js)
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            return self._send(200, account_export(user))
        if path == "/api/portfolio":
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            return self._send(200, MARKETS.portfolio(user))
        if path.startswith("/api/garage/"):   # /api/garage/<user>.json?v=<gv>: a team's garage look (public: everyone's 3-D pit lane draws it)
            m = re.match(r"^/api/garage/([a-z][a-z0-9_]{2,15})\.json$", path)
            g = (ACCOUNTS.get(m.group(1)) or {}).get("garage") if m else None
            if not g:
                return self._send(404, {"error": "no garage settings"})
            return self._send(200, g)
        if path == "/api/my/garage":
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            acc = ACCOUNTS.get(user) or {}
            return self._send(200, {"garage": acc.get("garage") or {}, "gv": acc.get("gv"), "variants": GD.VARIANTS, "max_banner": GD.MAX_BANNER})
        if path == "/api/my/livery/design":   # the editable source of your livery (livery_design.py); 404 when you have none
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            rec = LDS.load(LIVERY_DIR, user)
            if rec is None:
                return self._send(404, {"error": "no saved design"})
            cur = (ACCOUNTS.get(user) or {}).get("livery")
            return self._send(200, {"design": {k: v for k, v in rec.items() if k not in ("rev", "liv")}, "rev": rec.get("rev"), "stale": rec.get("liv") != cur})
        if path.startswith("/api/radio/"):   # /api/radio/<id>.mp3: the spoken line (race/voice.py); 501 when no voice is installed
            m = re.match(r"^/api/radio/(\d{1,12})\.mp3$", path)
            if not m:
                return self._send(404, {"error": "no such clip"})
            code, body = radio_clip(int(m.group(1)))
            if body is None:
                return self._send(code, {"error": {404: "unknown line", 501: "no voice installed", 503: "voice busy"}.get(code, "no clip")})
            self.send_response(200)
            self.send_header("Content-Type", "audio/wav" if body[:4] == b"RIFF" else "audio/mpeg")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "public, max-age=3600")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/api/livery/"):   # /api/livery/<user>.png?v=<version>: the version makes it cacheable forever
            m = re.match(r"^/api/livery/([a-z][a-z0-9_]{2,15})\.png$", path)
            fp = livery_path(m.group(1)) if m else None
            if not fp or not os.path.isfile(fp):
                return self._send(404, {"error": "no livery"})
            with open(fp, "rb") as f:
                body = f.read()
            self.send_response(200)
            self.send_header("Content-Type", "image/png")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Security-Policy", "default-src 'none'")
            self.send_header("Cache-Control", "public, max-age=31536000, immutable" if q.get("v") else "no-cache")
            self._cors()
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ("/api/my/bot", "/api/my/status", "/api/my/versions", "/api/my/setup"):
            user = session_user(self)
            if not user:
                return self._send(401, {"error": "log in first"})
            if path == "/api/my/setup":
                setup = load_json(setup_path(user), {"levels": None, "locked": False})
                if q.get("availability") == ["1"]:
                    director = SIM.director
                    setup = {**setup, "available": director is None or director.uploads_open()}
                return self._send(200, setup)
            if path == "/api/my/versions":
                directory = os.path.join(SCRIPT_ARCHIVE, user)
                files = os.listdir(directory) if os.path.isdir(directory) else []
                versions = sorted((name for name in files if re.fullmatch(
                    r"\d{8}T\d{6}Z-[0-9a-f]{10}\.py", name)), reverse=True)
                version = parse_qs(urlparse(self.path).query).get("id", [None])[0]
                if version is None:
                    return self._send(200, {"versions": versions})
                if version not in versions:
                    return self._send(404, {"error": "No such script version"})
                with open(os.path.join(directory, version), encoding="utf-8") as f:
                    return self._send(200, {"code": f.read()})
            if path == "/api/my/bot":
                fp, qp = bot_path(user), queued_path(user)
                queued = open(qp).read() if os.path.exists(qp) else None
                code = open(fp).read() if os.path.exists(fp) else None
                waiting = bool(SIM.director and user in SIM.director.waiting)
                relief = ORGANISER is not None and ORGANISER.waiting(user)      # for the endurance race's next pit stop
                return self._send(200, {"code": queued or code, "queued": queued is not None, "waiting": waiting, "relief": relief})
            out = {}
            in_f3 = user in rb_teams(F3_LIVE)
            if in_f3 or user in rb_teams():
                got = support_get("/api/internal/status?user=" + user, timeout=2, ch=F3 if in_f3 else F2)
                if got and got[0] == 200:
                    out = json.loads(got[2])["cars"]
            else:
                for car in SIM.team(user):
                    w = car.worker
                    with w.lock:
                        out[car.name] = {"err": w.error, "log": list(w.log), "ms": w.ms, "alive": w.alive}
            tier = ORGANISER.racing(user) if ORGANISER is not None else None
            got = support_get("/api/internal/status?user=" + user, timeout=1, ch=ENDURANCE[tier]) if tier else None
            return self._send(200, {"running": bool(out), "cars": out,
                                    **({"endurance": json.loads(got[2])["cars"]} if got and got[0] == 200 else {})})
        if any(part.startswith(".") for part in path.split("/")):
            return self._send(404, {"error": "not found"})
        if path == "/config.js":
            # A local checkout should use its own API, even with the Vercel config committed.
            local = self.headers.get("Host", "").lower().split(":")[0] in ("localhost", "127.0.0.1")
            same_origin = os.environ.get("PITWALL_SAME_ORIGIN", "1" if local else "0")
            if same_origin == "1" or not os.path.exists(os.path.join(STATIC, "config.js")):
                config = 'window.PITWALL_API = "";\n'
                if local and GUEST_STARTERS:
                    config += 'window.PITWALL_LOCAL_GUESTS = true;\n'
                return self._send(200, config, "application/javascript")
        if path in ("/livery", "/livery.html", "/customizer"):   # the Customizer (was the livery designer) is its own full-screen page (static/customizer.html)
            path = "/customizer.html"
        fp = os.path.normpath(os.path.join(STATIC, path.lstrip("/")))
        if os.path.isdir(fp) and os.path.isfile(os.path.join(fp, "index.html")):
            fp = os.path.join(fp, "index.html")              # /design/ -> design/index.html
        elif not os.path.isfile(fp) and "." not in path.rsplit("/", 1)[-1] and not path.startswith("/api/"):
            fp = os.path.join(STATIC, "index.html")          # site routes (/schedule, /results/f1/99, ...): the app (as on Vercel)
        if fp.startswith(STATIC) and os.path.isfile(fp):
            ctype = {"html": "text/html", "js": "application/javascript", "css": "text/css", "json": "application/json",
                     "svg": "image/svg+xml", "png": "image/png", "jpg": "image/jpeg", "glb": "model/gltf-binary",
                     "webp": "image/webp", "mp4": "video/mp4", "mp3": "audio/mpeg",
                     "wasm": "application/wasm", "woff2": "font/woff2", "txt": "text/plain"}.get(fp.rsplit(".", 1)[-1], "application/octet-stream")
            with open(fp, "rb") as f:
                if ctype == "audio/mpeg":  # the playlist is fresh for a day
                    return self._send(200, f.read(), ctype)
                # Revalidate other public files on every visit. A hit avoids both the
                # disk read and gzip. Dynamic config and API responses stay private.
                stat = os.fstat(f.fileno())
                tag = f'W/"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
                if self._not_modified(tag):
                    return
                if ctype.startswith(("text", "application/j")):
                    ctype += "; charset=utf-8"
                return self._send(200, f.read(), ctype, etag=tag)
        self._send(404, {"error": "not found"})

    def _export(self):
        """Stream a tar of the race recording, script archive and stats (never accounts/sessions).
        Only works when PITWALL_EXPORT_TOKEN is set; send it as 'Authorization: Bearer <token>'."""
        import tarfile
        want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
        auth = self.headers.get("Authorization", "")
        if not want or not hmac.compare_digest(auth, "Bearer " + want):
            return self._send(404, {"error": "not found"})
        self.send_response(200)
        self.send_header("Content-Type", "application/x-tar")
        self.send_header("Connection", "close")
        self.end_headers()
        self.close_connection = True
        try:
            with tarfile.open(fileobj=self.wfile, mode="w|") as tar:
                for name in ("replay", "scripts", "bots", "stats.json", "live.json", "slots.json"):
                    fp = os.path.join(DATA_DIR, name)
                    if os.path.exists(fp):
                        tar.add(fp, arcname=name)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:   # don't keep what we just read as (billed) page cache
            threading.Thread(target=evict_file_cache, daemon=True).start()

    def _analytics(self):
        """Accept individual events only from a signed-in player who opted in."""
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n <= 0 or n > ANL.MAX_BODY:
            return self._send(413, {"error": "batch too large"})
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8", "replace"))
            if self.headers.get("Sec-GPC", "").strip() == "1":   # Global Privacy Control: the browser opted out, keep nothing
                return self._send(200, {"ok": 0})
            if not isinstance(body, dict) or not isinstance(body.get("ev"), list):
                raise ValueError("bad batch")
            tok = body.get("tok")
            user = None
            if isinstance(tok, str) and tok:
                with SESS_LOCK:
                    user = SESSIONS.get(hashlib.sha256(tok.encode()).hexdigest())
            if not user or not ACCOUNTS.get(user, {}).get("analytics_at") or self.headers.get("DNT") == "1":
                return self._send(200, {"ok": 0})
            ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
            kept = ANALYTICS.ingest(body, user=user, ip=ip, ua=self.headers.get("User-Agent", ""))
        except PermissionError:
            return self._send(429, {"error": "slow down"})
        except ValueError:      # bad JSON / not a batch
            return self._send(400, {"error": "bad batch"})
        return self._send(200, {"ok": kept})

    def _import(self):
        """One-time move of a whole PITWALL data folder onto this server (e.g. Mac -> Railway).
        Only works when PITWALL_IMPORT_TOKEN is set in this server's environment."""
        want = os.environ.get("PITWALL_IMPORT_TOKEN", "")
        got = self.headers.get("X-Import-Token", "")
        if len(want) < 24 or not hmac.compare_digest(want, got):
            return self._send(403, {"error": "import disabled"})
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > 20_000_000:
            return self._send(413, {"error": "too large"})
        try:
            files = json.loads(self.rfile.read(n).decode())["files"]
            ok = {}
            for name, b64 in files.items():
                if not (name in ("accounts.json", "sessions.json", "stats.json", "live.json")
                        or (name.startswith("bots/") and name.count("/") == 1 and name.endswith(".py")
                            and all(ch.isalnum() or ch in "_-." for ch in name[5:]))):
                    return self._send(400, {"error": "unexpected file %s" % name})
                ok[name] = base64.b64decode(b64)
        except Exception as e:
            return self._send(400, {"error": "bad import: %s" % e})
        FROZEN.set()
        time.sleep(0.3)   # let any in-flight save finish
        for name, raw in ok.items():
            fp = os.path.join(DATA_DIR, name)
            os.makedirs(os.path.dirname(fp), exist_ok=True)
            with open(fp + ".tmp", "wb") as f:
                f.write(raw)
            os.replace(fp + ".tmp", fp)
        self._send(200, {"ok": True, "files": sorted(ok), "restarting": True})
        print("import: %d files written, restarting" % len(ok), flush=True)
        threading.Timer(0.5, lambda: os._exit(3)).start()   # the host restarts us and we load the new data

    def _too_large(self, n, error):
        """Refuse an n-byte body with a 413. Closing while the client is still sending resets the connection, and it can
        lose the reply (always on Windows), so read the body first and drop it."""
        self.close_connection = True
        self._discard(n)
        return self._send(413, {"error": error})

    def _discard(self, n, wait=10):
        """Read n bytes of a body (DISCARD_MAX at most) and drop them."""
        self.connection.settimeout(wait)
        left = min(n, DISCARD_MAX)
        try:
            while left > 0:
                got = len(self.rfile.read(min(left, 65536)))
                if not got:
                    break
                left -= got
        except OSError:          # too slow, or gone: nobody waits for it a second time
            self.close_connection = True
            self.body_len = 0

    def _livery(self):
        """POST a PNG body (Content-Type: image/png) to paint your cars. Any time, races included: it's only paint."""
        user = session_user(self)
        if not user:
            return self._send(401, {"error": "log in first"})
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > LIVERY_MAX:
            return self._too_large(n, "image too large (256 KB max)")
        raw = self.rfile.read(n) if n > 0 else b""
        now = time.time()
        if now - LIVERY_LAST.get(user, 0) < 3:
            return self._send(429, {"error": "one livery upload every few seconds"})
        LIVERY_LAST[user] = now
        png, err = clean_png(raw)
        if err:
            return self._send(400, {"error": err})
        ver = set_livery(user, png)
        event("info", "%s has a new livery" % user)
        return self._send(200, {"ok": True, "livery": ver})

    def _livery_design(self):
        """POST {design} saves the editable design behind your livery PNG; {clear: true} deletes it. Own design only."""
        user = session_user(self)
        if not user or user not in ACCOUNTS:
            return self._send(401, {"error": "log in first"})
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > LDS.MAX_BODY:
            return self._too_large(n, "design too large")
        try:
            body = json.loads(self.rfile.read(n) if n > 0 else b"{}")
        except ValueError:
            return self._send(400, {"error": "bad JSON"})
        if not isinstance(body, dict):
            return self._send(400, {"error": "send a JSON object"})
        if body.get("clear") is True:
            return self._send(200, {"ok": True, "cleared": LDS.clear(LIVERY_DIR, user)})
        try:
            design = LDS.validate(body.get("design"))
        except LDS.DesignError as e:
            return self._send(400, {"error": str(e)})
        if not LDS.rate_ok(DESIGN_LAST, user):          # (only saves that would have worked count)
            return self._send(429, {"error": "slow down: one design save every few seconds"})
        rev = LDS.save(LIVERY_DIR, user, design, (ACCOUNTS.get(user) or {}).get("livery"))
        return self._send(200, {"ok": True, "rev": rev})

    def _garage(self):
        """POST {garage: {...}} saves your pit garage look (garage_design.py); {clear: true} resets it. Own garage only."""
        user = session_user(self)
        if not user or user not in ACCOUNTS:
            return self._send(401, {"error": "log in first"})
        n = int(self.headers.get("Content-Length", 0) or 0)
        if n > 4096:
            self.close_connection = True
            return self._send(413, {"error": "garage settings too large"})
        try:
            body = json.loads(self.rfile.read(n) if n > 0 else b"{}")
        except ValueError:
            return self._send(400, {"error": "bad JSON"})
        if not isinstance(body, dict):
            return self._send(400, {"error": "send a JSON object"})
        if body.get("clear") is True:
            return self._send(200, {"ok": True, "gv": set_garage(user, None)})
        try:
            g = GD.validate(body.get("garage"))
        except GD.GarageError as e:
            return self._send(400, {"error": str(e)})
        if not GD.rate_ok(GARAGE_LAST, user, time.time()):
            return self._send(429, {"error": "slow down: one garage save every few seconds"})
        return self._send(200, {"ok": True, "gv": set_garage(user, g), "garage": g})

    def do_POST(self):
        path = urlparse(self.path).path
        if not (SUPPORT or PRACTICE):
            ANALYTICS.count_request("POST", path)
        if SUPPORT and not END.MODE and path == "/api/internal/swap":
            if not hmac.compare_digest(self.headers.get("X-Practice-Key", "").encode(), PRACTICE_KEY.encode()):
                return self._send(403, {"error": "forbidden"})
            try:
                data = self._json()
                if hot_swap(data["user"], data["code"]):
                    return self._send(200, {"swapped": True})
            except SwapRejected as e:
                return self._send(400, {"error": str(e), "kept_old": True})
            except (ValueError, KeyError, TypeError):
                return self._send(400, {"error": "invalid swap request"})
            return self._send(409, {"error": "division changing sessions, please try again", "kept_old": True})
        if PRACTICE or SUPPORT:   # only the race server manages their scripts
            return self._send(404, {"error": "not found"})
        if path == "/api/admin/import":
            return self._import()
        if path == "/api/my/livery":
            return self._livery()
        if path == "/api/my/livery/design":
            return self._livery_design()
        if path == "/api/my/garage":
            return self._garage()
        if path == "/api/t":
            return self._analytics()
        try:
            data = self._json()
        except Exception as e:
            return self._send(400, {"error": "bad request: %s" % e})
        if path == "/api/practice/guest" and GUEST_STARTERS:
            host = self.headers.get("Host", "")
            if (host not in ("localhost:%d" % PORT, "127.0.0.1:%d" % PORT) or
                    self.headers.get("Origin") != "http://" + host):
                return self._send(403, {"error": "Open Pitwall on localhost to try a guest bot."})
            return self._send(*guest_practice(data))
        if path == "/api/login":
            user = str(data.get("user", "")).strip().lower()
            now = time.time()
            fails = [t for t in FAILS.get(user, []) if now - t < 60]
            if len(fails) >= 8:
                return self._send(429, {"error": "too many attempts, wait a minute"})
            if not check_pw(user, str(data.get("password", ""))):
                FAILS[user] = fails + [now]
                return self._send(401, {"error": "wrong username or password"})
            return self._send(200, new_session(user))
        if path == "/api/admin/results":   # {race_id, results}: replace one race's results (repairs), then rebuild standings
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            got = self.headers.get("Authorization", "")[7:].strip()
            if not want or not hmac.compare_digest(got.encode(), want.encode()):
                return self._send(403, {"error": "forbidden"})
            dd = SIM.director
            rid, res = str(data.get("race_id", "")), data.get("results")
            if dd is None or not re.match(r"^\d{4}-\d{2}-\d{2}-\d{4}(?:\d{2})?$", rid) or not isinstance(res, dict) or res.get("race_id") != rid \
                    or not os.path.isdir(dd.store.race_dir(rid)) or not isinstance(res.get("rows"), list):
                return self._send(400, {"error": "need race_id of an existing race and results {race_id, rows: [...]}"})
            old = dd.store.load_race(rid, "results")
            if old is not None:
                dd.store.save_race(rid, "results.replaced-%d" % int(time.time()), old)
            dd.store.save_race(rid, "results", res)
            from race import schedule as SCHED
            tab = dd.store.rebuild(SCHED.season_id(rid))
            event("info", "Race control: results for %s corrected" % rid)
            return self._send(200, {"ok": True, "season_races": tab["races"]})
        if path in ("/api/admin/color", "/api/admin/livery"):
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            got = self.headers.get("Authorization", "")[7:].strip()
            if not want or not hmac.compare_digest(got.encode(), want.encode()):
                return self._send(403, {"error": "forbidden"})
            if path == "/api/admin/livery":   # {user}: take a player's livery down
                who = str(data.get("user", "")).strip().lower()
                if who not in ACCOUNTS:
                    return self._send(404, {"error": "no such player"})
                set_livery(who, None)
                event("info", "Race control: %s's livery removed" % who)
                return self._send(200, {"ok": True})
            if path == "/api/admin/color":   # {user, color: "#rrggbb"}: recolour a player's cars live
                who, col = str(data.get("user", "")).strip().lower(), str(data.get("color", "")).strip().lower()
                if who not in ACCOUNTS or not re.match(r"^#[0-9a-f]{6}$", col):
                    return self._send(400, {"error": "need an existing user and a #rrggbb colour"})
                with ACC_LOCK:
                    ACCOUNTS[who]["color"] = col
                    save_json(ACCOUNTS_FILE, ACCOUNTS)
                with SIM.lock:
                    for c in SIM.team(who):
                        c.color = col
                event("info", "%s has a new colour" % who)
                return self._send(200, {"ok": True})
        if path == "/api/admin/kick":
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            got = self.headers.get("Authorization", "")[7:].strip()
            if not want or not hmac.compare_digest(got.encode(), want.encode()):
                return self._send(403, {"error": "forbidden"})
            who = str(data.get("user", "")).strip().lower()
            if who not in ACCOUNTS or ACCOUNTS[who].get("admin"):
                return self._send(404, {"error": "no such player"})
            if trusted(who):
                return self._send(403, {"error": "%s is a trusted player (trusted.json / ALWAYS_TRUSTED): take them off that first" % who})
            kick_player(who)
            return self._send(200, {"ok": True, "removed": who})
        if path == "/api/admin/quali":   # skip the rest of the break: the next race's qualifying starts in a minute
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            got = self.headers.get("Authorization", "")[7:].strip()
            if not want or not hmac.compare_digest(got.encode(), want.encode()):
                return self._send(403, {"error": "forbidden"})
            dd = SIM.director
            if dd is None or dd.phase not in ("break", "overnight"):
                return self._send(409, {"error": "only in a break"})
            dd.quali_now = True                     # the director's own loop acts on it (race/director.py update)
            return self._send(200, {"ok": True})
        if path == "/api/admin/flag":   # end the race now: the flag falls and the next director tick classifies it
            want = os.environ.get("PITWALL_EXPORT_TOKEN", "")
            got = self.headers.get("Authorization", "")[7:].strip()
            if not want or not hmac.compare_digest(got.encode(), want.encode()):
                return self._send(403, {"error": "forbidden"})
            dd = SIM.director
            if dd is None or dd.phase != "race" or dd.race_t0 is None:
                return self._send(409, {"error": "no race is running"})
            RACE_RUNOFF_S = dd.race_runoff
            with SIM.lock:
                dd.flag_t = SIM.t - RACE_RUNOFF_S - 1   # past the run-off already: results on the next tick, in road order
            event("flag", "CHEQUERED FLAG: race control has ended the race")
            return self._send(200, {"ok": True, "race_id": (dd.slot or {}).get("race_id")})
        if path == "/api/login/google":   # {credential}: log in to the account this Google account verifies
            try:
                gid, email = google_identity(data.get("credential"))
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            with ACC_LOCK:
                owner = google_owner(gid)
                if owner and ACCOUNTS[owner].get("google_email") != email:
                    RECAP.preference(ACCOUNTS[owner], False)
                    ACCOUNTS[owner]["google_email"] = email
                    save_json(ACCOUNTS_FILE, ACCOUNTS)
            if not owner:
                return self._send(404, {"error": "no Pitwall account uses that Google account yet", "need_signup": True})
            return self._send(200, new_session(owner))
        if path in ("/api/signup", "/api/signup/google"):   # google: {user, credential}, the account is verified from the start
            user = str(data.get("user", "")).strip().lower()
            pw = str(data.get("password", ""))
            with_google = path == "/api/signup/google"
            ip = (self.headers.get("X-Forwarded-For") or self.client_address[0]).split(",")[0].strip()
            now = time.time()
            gid = None
            if with_google:
                try:
                    gid, email = google_identity(data.get("credential"))
                except ValueError as e:
                    return self._send(400, {"error": str(e)})
                if google_owner(gid):
                    return self._send(409, {"error": "that Google account already has a Pitwall account: log in with Google instead"})
            elif GOOGLE_CLIENT_ID and GOOGLE_SIGNUP_ONLY:
                return self._send(403, {"error": "new accounts sign up with Google (one account per person)"})
            if data.get("agree") is not True:   # the sign-up box's checkbox: Terms + Privacy Policy, 13 or older
                return self._send(400, {"error": "please confirm you're 13 or older and agree to the Terms and Privacy Policy"})
            if user in set(load_json(BANNED_FILE, [])) and not trusted(user):
                return self._send(403, {"error": "that username isn't available"})
            recent = [t for t in SIGNUPS.get(ip, []) if now - t < 3600]
            if len(recent) >= 5:
                return self._send(429, {"error": "too many sign-ups from here, try again later"})
            if GUEST_STARTERS and user.startswith("guest_"):
                return self._send(400, {"error": "Choose a team name without the guest_ prefix."})
            if not NAME_RE.match(user) or user in RESERVED_NAMES:
                return self._send(400, {"error": "username: 3-16 characters, letters/numbers/_, starting with a letter"})
            if with_google:
                pw = secrets.token_urlsafe(32)   # nobody knows it: this account logs in with Google
            elif not 8 <= len(pw) <= 128:
                return self._send(400, {"error": "password must be at least 8 characters"})
            salt = secrets.token_hex(16)
            h = hash_pw(pw, salt)
            with ACC_LOCK:
                if user in ACCOUNTS:
                    return self._send(409, {"error": "that username is taken"})
                if gid and google_owner(gid):
                    return self._send(409, {"error": "that Google account already has a Pitwall account: log in with Google instead"})
                ACCOUNTS[user] = {"admin": False, "color": None, "salt": salt, "hash": h, "created": round(now),
                                 "ip": ANALYTICS.ip_hash(ip),   # salted, like the analytics: for spotting alts
                                 "terms": TERMS_VERSION, "terms_at": round(now)}   # what they agreed to, and when
                if data.get("analytics") is True and self.headers.get("Sec-GPC") != "1" and self.headers.get("DNT") != "1":
                    ACCOUNTS[user]["analytics_at"] = round(now)
                if gid:
                    ACCOUNTS[user].update(google=gid, google_email=email, verified_at=round(now))
                save_json(ACCOUNTS_FILE, ACCOUNTS)
            SIGNUPS[ip] = recent + [now]
            event("info", "%s signed up%s" % (user, " (verified with Google)" if gid else ""))
            return self._send(200, new_session(user))
        if path == "/api/recap/unsubscribe":
            with ACC_LOCK:
                if isinstance(data, dict) and RECAP.unsubscribe(ACCOUNTS, data.get("token")):
                    save_json(ACCOUNTS_FILE, ACCOUNTS)
            return self._send(200, {"ok": True})
        if path == "/api/logout":
            auth = self.headers.get("Authorization", "")
            if auth.startswith("Bearer "):
                with SESS_LOCK:
                    SESSIONS.pop(hashlib.sha256(auth[7:].strip().encode()).hexdigest(), None)
                    save_json(SESSIONS_FILE, SESSIONS)
            return self._send(200, {"ok": True})

        user = session_user(self)
        if not user:
            return self._send(401, {"error": "log in first"})
        if path == "/api/my/recap":
            if not isinstance(data, dict) or ("enabled" in data and type(data["enabled"]) is not bool):
                return self._send(400, {"error": "Expected a boolean email preference."})
            with ACC_LOCK:
                account = ACCOUNTS.get(user)
                if not account:
                    return self._send(401, {"error": "Log in first."})
                if "enabled" in data:
                    try:
                        RECAP.preference(account, data["enabled"])
                    except ValueError as e:
                        return self._send(400, {"error": str(e)})
                    save_json(ACCOUNTS_FILE, ACCOUNTS)
                enabled = bool(account.get("recap_at"))
                eligible = bool(account.get("google") and account.get("google_email"))
            try:
                report = RECAP.report(user, RECAP.load_tables(DATA_DIR, current_season()), time.time())
            except (ValueError, OSError, KeyError, TypeError):
                report = None
            return self._send(200, dict(enabled=enabled, eligible=eligible, sending=RECAP.configured(), report=report))
        if path == "/api/my/analytics/withdraw":
            with ACC_LOCK:
                ACCOUNTS.get(user, {}).pop("analytics_at", None)
                save_json(ACCOUNTS_FILE, ACCOUNTS)
            return self._send(200, {"ok": True})
        if path == "/api/my/discord":
            if not DISCORD_LINKS:
                return self._send(503, {"error": "Discord linking is unavailable."})
            if not isinstance(data, dict):
                return self._send(400, {"error": "Invalid request."})
            return self._send(*DISCORD_LINKS.handle(user, self.headers["Authorization"], data))
        if path == "/api/my/profile":
            try:
                profile = team_profile(data)
            except ValueError as exc:
                return self._send(400, {"error": str(exc)})
            with ACC_LOCK:
                if user not in ACCOUNTS:
                    return self._send(401, {"error": "log in first"})
                ACCOUNTS[user]["profile"] = profile
                save_json(ACCOUNTS_FILE, ACCOUNTS)
            return self._send(200, profile)
        if path == "/api/my/delete":   # privacy: {confirm: <my username>} deletes my account for good (legal.js)
            if str(data.get("confirm", "")).strip().lower() != user:
                return self._send(400, {"error": "type your username to confirm"})
            if ACCOUNTS.get(user, {}).get("admin"):
                return self._send(403, {"error": "admin accounts are removed by hand on the server"})
            with SCRIPT_SAVES.setdefault(user, threading.Lock()):
                delete_account(user)
            return self._send(200, {"ok": True, "deleted": user})
        if path.startswith("/api/practice/") and not PRACTICE_ON:
            return self._send(404, {"error": "practice is closed"})
        if path in ("/api/practice/bot", "/api/practice/stop", "/api/my/bot"):
            # Serialize saves for this account only. The first-lap form may still
            # be open when the player deploys a custom script in another tab.
            with SCRIPT_SAVES.setdefault(user, threading.Lock()):
                if user not in ACCOUNTS:
                    return self._send(401, {"error": "log in first"})
                return self._save_script(path, user, data)
        return self._player_action(path, user, data)

    def _save_script(self, path, user, data):
        if data.get("create_only") is True:
            if path == "/api/practice/bot" and os.path.exists(os.path.join(PRACTICE_BOTS, user + ".py")):
                return self._send(409, {"error": "You already have a practice script. Open Practice to edit it."})
            if path == "/api/my/bot" and (os.path.exists(bot_path(user)) or os.path.exists(queued_path(user))):
                return self._send(409, {"error": "You already have a race script. Open My script to edit it."})
        if path == "/api/practice/bot":   # {code} (or nothing: run my race script): put my car on the practice track
            code = data.get("code")
            if code is None:
                fp = bot_path(user)
                if not os.path.exists(fp):
                    return self._send(400, {"error": "you have no race script yet: paste one in"})
                with open(fp) as f:
                    code = f.read()
            if not isinstance(code, str) or not code.strip():
                return self._send(400, {"error": "empty script"})
            if len(code) > MAX_CODE:
                return self._send(400, {"error": "script too large (200 KB max)"})
            try:
                compile(code, user + ".py", "exec")
            except SyntaxError as e:
                return self._send(400, {"error": "SyntaxError line %s: %s" % (e.lineno, e.msg)})
            running = practice_running()
            if user not in running and len(running) >= PRACTICE_MAX:   # full: the car saved longest ago makes room
                def saved_at(u):
                    try:
                        return os.path.getmtime(os.path.join(PRACTICE_BOTS, u + ".py"))
                    except OSError:
                        return 0.0
                for u in sorted(running, key=saved_at)[:len(running) - PRACTICE_MAX + 1]:
                    try:
                        os.remove(os.path.join(PRACTICE_BOTS, u + ".py"))
                    except OSError:
                        pass
            write_script(PRACTICE_BOTS, user, code)
            return self._send(200, {"ok": True})
        if path == "/api/practice/stop":
            try:
                os.remove(os.path.join(PRACTICE_BOTS, user + ".py"))
            except OSError:
                pass
            return self._send(200, {"ok": True})
        if path == "/api/my/bot" and benched(user):
            return self._send(403, {"error": "your team is benched: verify your account with Google (menu, top right) to race again"})
        if path == "/api/my/bot":
            d = SIM.director
            code = data.get("code", "")
            if not isinstance(code, str) or not code.strip():
                return self._send(400, {"error": "empty script"})
            if len(code) > MAX_CODE:
                return self._send(400, {"error": "script too large (200 KB max)"})
            try:
                compile(code, user + ".py", "exec")
            except SyntaxError as e:
                return self._send(400, {"error": "SyntaxError line %s: %s" % (e.lineno, e.msg)})
            twin = None if trusted(user) else copied_from(user, code)
            if twin:
                event("info", "%s tried to deploy a copy of %s's script (blocked)" % (user, twin))
                return self._send(403, {"error": "that script is a copy of another player's. Write your own: one account per person."})
            def done(**out):      # live (or queued) in the normal races; in the endurance race it waits for the next pit stop too
                relief = ORGANISER is not None and ORGANISER.hand_in(user, code)
                return self._send(200, dict(out, ok=True, **({"relief": True} if relief else {})))
            in_f3 = user in rb_teams(F3_LIVE)
            if in_f3 or user in rb_teams():
                # Trial against the live cars in their own process before changing either copy.
                got = support_get("/api/internal/swap", timeout=SWAP_TRIAL_S + 3, ch=F3 if in_f3 else F2,
                                  data={"user": user, "code": code})
                if not got:
                    return self._send(503, {"error": "division unavailable, please try again"})
                if got[0] != 200:
                    return self._send(got[0], got[2], got[1])
                event("reload", "%s: new script loaded in %s" % (user, "F3" if in_f3 else "F2"))
                if not SIM.team(user):
                    store_deployed_script(user, code)
                    return done(race_b=not in_f3, f3=in_f3, swapped=True)
            if d is not None and not d.uploads_open():
                try:   # a session is on: swap it into the running cars right now (if it loads and drives)
                    if hot_swap(user, code):
                        return done(swapped=True)
                except SwapRejected as e:
                    return self._send(400, {"error": str(e), "kept_old": True})
                queue_script(user, code)   # a new team: its cars join at the next qualifying
                return done(queued=True)
            deploy_script(user, code)
            if d is not None and user in d.pending:
                return done(queued=True)
            return done()

    def _player_action(self, path, user, data):
        if path == "/api/markets/trade":   # {market, car, side: buy|sell, coins | shares, limit}
            if benched(user):
                return self._send(403, {"error": "verify your account with Google (menu, top right) to trade"})
            try:
                rec = mk_trade(user, data)
            except MKE.TradeError as e:
                return self._send(e.status, {"error": str(e)})
            return self._send(200, {"ok": True, "trade": rec, "wallet": MARKETS.portfolio(user)})
        if path == "/api/my/verify/google":   # {credential}: link a Google account, which verifies this account
            try:
                gid, email = google_identity(data.get("credential"))
            except ValueError as e:
                return self._send(400, {"error": str(e)})
            with ACC_LOCK:
                owner = google_owner(gid)
                if owner and owner != user:
                    return self._send(409, {"error": "that Google account already verifies another Pitwall account (one account per person)"})
                if (ACCOUNTS.get(user) or {}).get("google") not in (None, gid):
                    return self._send(409, {"error": "this account is already verified with a different Google account"})
                if ACCOUNTS[user].get("google_email") != email:
                    RECAP.preference(ACCOUNTS[user], False)
                ACCOUNTS[user].update(google=gid, google_email=email, verified_at=ACCOUNTS[user].get("verified_at") or round(time.time()))
                save_json(ACCOUNTS_FILE, ACCOUNTS)
            if owner == user:  # Confirming an existing link must not redeploy a bot or announce a new verification.
                return self._send(200, {"ok": True, "verified": True})
            event("info", "%s verified their account" % user)
            if not SIM.team(user) and os.path.exists(bot_path(user)) and not os.path.exists(queued_path(user)):
                with open(bot_path(user)) as f:   # a benched team rejoins at the next qualifying
                    code = f.read()
                d = SIM.director
                if d is None or d.uploads_open():
                    deploy_script(user, code)
                else:
                    queue_script(user, code)
            return self._send(200, {"ok": True, "verified": True})
        if path == "/api/wallet/transfer":   # {to, coins}: send market coins to another player
            if GOOGLE_CLIENT_ID and not verified(user):
                return self._send(403, {"error": "verify your account with Google (menu, top right) to send coins"})
            try:
                with MARKETS.lock:
                    rec = MARKETS.transfer(user, data.get("to"), data.get("coins"), users=set(ACCOUNTS),
                                          since=(ACCOUNTS.get(user) or {}).get("created"), exempt=trusted(user))
            except MKE.TradeError as e:
                return self._send(e.status, {"error": str(e)})
            return self._send(200, {"ok": True, "transfer": rec, "wallet": MARKETS.portfolio(user)})
        if path == "/api/wallet/reset":    # back to 100 coins when you're under 100
            try:
                MARKETS.reset(user)
            except MKE.TradeError as e:
                return self._send(e.status, {"error": str(e)})
            return self._send(200, {"ok": True, "wallet": MARKETS.portfolio(user)})
        if path == "/api/boxes/open":      # {kind: daily | premium}: a random map theme
            try:
                rec = MARKETS.open_box(user, str(data.get("kind", "")))
            except MKE.TradeError as e:
                return self._send(e.status, {"error": str(e)})
            return self._send(200, {"ok": True, "box": rec, "wallet": MARKETS.portfolio(user)})
        if path == "/api/boxes/equip":     # {item: theme id | null}: the map theme you see
            try:
                theme = MARKETS.equip(user, data.get("item") or None)
            except MKE.TradeError as e:
                return self._send(e.status, {"error": str(e)})
            return self._send(200, {"ok": True, "theme": theme})
        if path == "/api/my/livery/remove":
            set_livery(user, None)
            return self._send(200, {"ok": True, "livery": None})
        if path == "/api/my/setup":   # manual car setup (API v2 cars); "locked" overrides the bot's setup()
            dd = SIM.director
            if dd is not None and not dd.uploads_open():
                return self._send(409, {"error": "setups are locked during a session"})
            lv, err = SETUP.validate(data.get("levels"))
            if err:
                return self._send(400, {"error": err})
            os.makedirs(os.path.join(DATA_DIR, "setups"), exist_ok=True)
            save_json(setup_path(user), {"levels": lv, "locked": bool(data.get("locked", True))})
            return self._send(200, {"ok": True, "levels": lv, "cost": SETUP.cost(lv)})
        if path == "/api/my/box":
            dd = SIM.director
            if dd is not None and not dd.uploads_open():
                return self._send(409, {"error": "cars can't be reset during a session"})
            for car in SIM.team(user):
                if data.get("id") in (None, car.id):
                    with SIM.lock:
                        SIM.reset_to_box(car)
                    event("tow", "%s reset to pit box" % car.name, car=car.id)
            return self._send(200, {"ok": True})
        if path == "/api/control":
            if not ACCOUNTS.get(user, {}).get("admin"):
                return self._send(403, {"error": "admin only"})
            act = data.get("action")
            if act == "livery_reset":   # {user}: take a player's livery down
                who = str(data.get("user", "")).strip().lower()
                if who not in ACCOUNTS:
                    return self._send(404, {"error": "no such player"})
                set_livery(who, None)
                event("info", "Race control: %s's livery removed" % who)
                return self._send(200, {"ok": True})
            if act == "setting":        # {value: auto | forest | city}: what the coming tracks run through
                d = SIM.director
                if d is None:
                    return self._send(409, {"error": "no races here"})
                with SIM.lock:
                    if not d.choose_setting(data.get("value")):
                        return self._send(400, {"error": "setting: auto, forest or city"})
                return self._send(200, {"ok": True, "setting": d.setting})
            with SIM.lock:
                if act == "pause":
                    SIM.paused = True
                elif act == "resume":
                    SIM.paused = False
                elif act == "speed":
                    SIM.speed = clamp(num(data.get("value", 1), 1), MIN_SPEED, MAX_SPEED)
                elif act == "box":
                    car = next((c for c in SIM.cars.values() if c.id == data.get("id")), None)
                    if car:
                        SIM.reset_to_box(car)
                        event("tow", "%s reset to pit box" % car.name, car=car.id)
                elif act == "rebox_all":
                    for c in SIM.cars.values():
                        SIM.reset_to_box(c, wait=1.0 + 0.8 * c.slot)
                    event("reset", "Race control: all cars back to the pits")
            return self._send(200, {"ok": True})
        self._send(404, {"error": "not found"})

    def _practice_ws(self):
        return self._child_ws(PRACTICE_PORT, PRACTICE_VIEWERS, "practice")

    def _child_ws(self, port, viewers, what):
        """Relay a viewer's WebSocket to the practice / Race B server, byte for byte (it does the handshake itself)."""
        PRACTICE_PORT, PRACTICE_VIEWERS = port, viewers
        if PRACTICE_VIEWERS[0] >= 300:
            return self._send(503, {"error": "too many viewers"})
        try:
            up = socket.create_connection(("127.0.0.1", PRACTICE_PORT), timeout=5)
        except OSError:
            return self._send(503, {"error": "the %s server is starting, try again in a few seconds" % what})
        qs = urlparse(self.path).query
        head = "GET /api/ws%s HTTP/1.1\r\n" % ("?" + qs if qs else "")
        for k, v in self.headers.items():
            if k.lower() == "host":
                v = "127.0.0.1:%d" % PRACTICE_PORT
            head += "%s: %s\r\n" % (k, v)
        self.close_connection = True
        cl = self.connection
        PRACTICE_VIEWERS[0] += 1
        try:
            up.sendall((head + "\r\n").encode("latin-1"))
            up.settimeout(None)
            cl.settimeout(None)

            def pump(a, b):
                try:
                    while True:
                        data = a.recv(65536)
                        if not data:
                            break
                        b.sendall(data)
                except OSError:
                    pass
                finally:
                    for x in (a, b):
                        try:
                            x.shutdown(socket.SHUT_RDWR)
                        except OSError:
                            pass
            t = threading.Thread(target=pump, args=(up, cl), daemon=True)
            t.start()
            pump(cl, up)
            t.join(5)
        finally:
            PRACTICE_VIEWERS[0] -= 1
            up.close()

    def websocket(self):
        """Minimal send-only WebSocket (RFC 6455). Works through Cloudflare quick tunnels, unlike SSE."""
        key = self.headers.get("Sec-WebSocket-Key")
        if not key or "websocket" not in self.headers.get("Upgrade", "").lower():
            return self._send(400, {"error": "websocket upgrade required"})
        accept = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        self.send_response(101, "Switching Protocols")
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", accept)
        self.end_headers()
        self.close_connection = True
        sock = self.connection
        sock.settimeout(None)
        closed = threading.Event()

        def reader():   # drain client frames; answer pings, stop on close
            try:
                while not closed.is_set():
                    hdr = self.rfile.read(2)
                    if len(hdr) < 2:
                        break
                    op, ln = hdr[0] & 0x0F, hdr[1] & 0x7F
                    if ln == 126:
                        ln = int.from_bytes(self.rfile.read(2), "big")
                    elif ln == 127:
                        ln = int.from_bytes(self.rfile.read(8), "big")
                    if ln > 65535:       # nothing the page sends is longer than a line
                        break
                    mask = self.rfile.read(4) if hdr[1] & 0x80 else b"\0\0\0\0"
                    data = bytes(b ^ mask[i % 4] for i, b in enumerate(self.rfile.read(ln)))
                    if op == 0x8:
                        break
                    if op == 0x9:
                        send(data, 0xA)
                    elif op == 0x1 and ln < 2048:
                        ws_input(data, who)
            except Exception:
                pass
            closed.set()

        lock = threading.Lock()

        def send(payload, op=0x1):
            n = len(payload)
            head = bytes([0x80 | op]) + (bytes([n]) if n < 126 else bytes([126]) + n.to_bytes(2, "big") if n < 65536
                                          else bytes([127]) + n.to_bytes(8, "big"))
            with lock:
                sock.sendall(head + payload)

        q = urlparse(self.path).query or ""
        m = re.search(r"(?:^|&)v=(\d)", q)
        ver = int(m.group(1)) if m else 1
        # sel: the car this viewer wants lidar for. prof: what it shows (viewer_profile; None = the full feed, as before).
        # Only v4+ sockets may opt in; wake cuts the wait short when the viewer switches views.
        who = {"sel": None, "prof": viewer_profile(parse_qs(q)) if ver >= 4 else None, "lean_ok": ver >= 4,
               "wake": threading.Event()}
        threading.Thread(target=reader, daemon=True).start()
        last_ev = max(0, EV_ID[0] - 30)
        try:
            if ver < 2:   # a stale cached page: plain JSON, 2x/s, until it reloads
                while not closed.is_set():
                    snap, last_ev = live_payload(last_ev)
                    send(json.dumps(snap, separators=(",", ":")).encode())
                    time.sleep(0.5)
            # v4: positions 5x/s (the client interpolates along each car's velocity), and the 1 Hz state through
            # one deflate stream per socket, so each state compresses against the previous ones (~7x smaller)
            z = zlib.compressobj(6, zlib.DEFLATED, -15) if ver >= 4 else None
            hz = FAST_HZ_V4 if ver >= 4 else FAST_HZ
            seq, prof = SPARK_SEQ[0], who["prof"]
            next_slow = next_fast = 0.0
            last_slow, pending = -PROFILE_GAP, False
            while not closed.is_set():
                if who["prof"] != prof:   # the viewer switched views or quality: a state for it soon, but at most one
                    pending = True        # per PROFILE_GAP however often it switches (each costs a full state)
                    next_slow = min(next_slow, last_slow + PROFILE_GAP)
                prof = who["prof"]
                plan = feed_plan(prof) if prof else None
                now = time.monotonic()
                fast_due = now >= next_fast
                if now + 0.005 >= next_slow and (fast_due or pending):   # (5 ms: float sums of 1/hz never skip a tick)
                    body, last_ev = slow_frame(last_ev, z, plan)
                    send(body, 0x2)
                    last_slow, pending = now, False
                    next_slow = now + (plan["slow"] if plan else SLOW_DT)
                if fast_due:   # positions keep their own pace: a wake never adds a frame inside the 1/hz interval
                    if plan:
                        tail, seq = fast_tail(seq, who["sel"] if plan["lidar"] else None, plan["sparks"])
                        send(fast_frame(ver, plan["lean"]) + tail, 0x2)
                    else:
                        tail, seq = fast_tail(seq, who["sel"])
                        send(fast_frame(ver) + tail, 0x2)
                    next_fast = now + 1.0 / (plan["hz"] if plan else hz)
                wait = (min(next_fast, next_slow) if pending else next_fast) - time.monotonic()
                if wait > 0:
                    who["wake"].wait(wait)
                    who["wake"].clear()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        closed.set()

    def stream(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache, no-transform")   # no-transform: proxies must not gzip/buffer
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("Transfer-Encoding", "chunked")
        self._cors()
        self.end_headers()
        with EV_LOCK:
            last_ev = max(0, EV_ID[0] - 30)
        try:
            n = 0
            while True:
                snap = SIM.snapshot()
                with EV_LOCK:
                    evs = [e for e in EVENTS if e["id"] > last_ev]
                    rad = [m for m in RADIO if m["id"] > last_ev]
                    last_ev = max([last_ev] + [e["id"] for e in evs] + [m["id"] for m in rad])
                snap["events"] = evs
                if rad:
                    snap["radio"] = rad
                chunk = ("data: " + json.dumps(snap, separators=(",", ":")) + "\n\n").encode()
                self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))
                self.wfile.flush()
                n += 1
                time.sleep(0.5)
        except (BrokenPipeError, ConnectionResetError, OSError):
            return


def ws_input(data, who):
    """Client -> server over the live socket: {"sel": car id or null}, the car whose lidar this viewer draws, and
    (v4+ sockets) {"view": ..., "q": ..., "snd": ...}, what it shows now (viewer_profile)."""
    try:
        msg = json.loads(data)
    except Exception:
        return
    if not isinstance(msg, dict):
        return
    if "sel" in msg:
        who["sel"] = int(msg["sel"]) if isinstance(msg["sel"], (int, float)) else None
    if who.get("lean_ok"):
        prof = viewer_profile(msg, who["prof"])
        if prof is not who["prof"]:
            who["prof"] = prof
            who["wake"].set()


# ---------------- viewer profiles: lean feeds for the 2D map and for bad connections ----------------
# A viewer may say what it shows: on the socket URL (?v=4&view=map&q=low&snd=0), later as a socket message, or on
# /api/snapshot. It then gets only what that view draws. Nobody who doesn't ask gets anything different (bots never
# read this feed: they get the world from step()). Only what is SENT changes; the simulation is the same for all.
VIEWS = ("3d", "map", "none")
NO_READER_KEYS = ("glat", "glong", "grip", "slip", "mass", "tl", "pitreq", "stops", "gap")   # no page draws these (pen: the tower does)
SCENE_KEYS = ("liv", "gar", "next", "surf", "dist", "str", "mk", "dfm", "pit")   # only the 3D scene (livery, pit crews, smoke, steering, scars, crushed bodywork) and sound
SOUND_KEYS = ("surf",)   # of those, the engines on the map need only the surface (kerb rumble, gravel); ERS comes with the state


def viewer_profile(src, prof=None):
    """{"view": "3d"|"map"|"none", "q": "high"|"low", "snd": bool} from a socket message (dict) or query args
    (parse_qs lists), merged over prof. Returns prof itself (None = never asked: the full feed) when src says nothing new."""
    def get(k):
        v = src.get(k)
        return v[0] if isinstance(v, list) and v else v
    if not any(k in src for k in ("view", "q", "snd")):
        return prof
    p = dict(prof or {"view": "3d", "q": "high", "snd": True})
    if get("view") in VIEWS:
        p["view"] = get("view")
    if get("q") in ("high", "low"):
        p["q"] = get("q")
    if "snd" in src:
        p["snd"] = str(get("snd")).lower() not in ("0", "false", "no", "none", "")
    return p if p != prof else prof


def feed_plan(prof):
    """What an opted-in viewer gets. The 3D view needs the scene detail and the full (type 3) position records; the map
    gets the lean ones (type 5) and, while its sound plays, only the one scene key the engines read; a bad connection
    gets fewer frames of either."""
    low, scene = prof["q"] == "low", prof["view"] == "3d"
    keep = SOUND_KEYS if prof["snd"] else ()
    return {"hz": FAST_HZ_IDLE if prof["view"] == "none" else FAST_HZ_LOW if low else FAST_HZ_V4,
            "slow": SLOW_DT_LOW if low else SLOW_DT,
            "lean": not scene,                                   # type 5 position records instead of type 3
            "sparks": 0 if prof["view"] == "none" and not prof["snd"] else 12 if low else 40,   # per frame; the map, the 3D effects and the sound all use them
            "lidar": prof["view"] == "map" and not low,          # only the map draws it
            "drop": NO_READER_KEYS + (() if scene else tuple(k for k in SCENE_KEYS if k not in keep))}


def lean_state(snap, drop):
    """The state without the car keys in `drop`, nor the top-level sparks list (always empty: sparks ride the fast frames)."""
    snap["cars"] = [{k: v for k, v in c.items() if k not in drop} for c in snap["cars"]]
    snap.pop("sparks", None)
    return snap


# ---------------- compact live stream (v2) ----------------
# Bandwidth is what costs money on the host, so the browser gets:
#   type 1 (binary, FAST_HZ): t + per car id/x/y/heading/speed/pedals/steer, new sparks, lidar of the ONE car it is looking at
#   type 2 (binary, 1 Hz):    deflate-raw JSON of the full snapshot + new events
#   type 5 (binary, opted-in map viewers only): type 1 header, then per car <HhhHhbBB> 13 bytes: id, x/y in decimetres,
#                             heading, speed, throttle, brake, v3 flags. Sent as type 3 when a car doesn't fit that.
FAST_CAR = struct.Struct("<IffHhbBb")       # 19 bytes per car
FAST_CAR3 = struct.Struct("<BbB")           # v3 extra: battery, ERS power, flags
FAST_CAR5 = struct.Struct("<HhhHhbBB")      # 13 bytes per car
FAST_HEAD = struct.Struct("<BdH")
SPARKS = collections.deque(maxlen=400)       # (seq, x, y, p)
SPARK_SEQ = [0]
_FAST = [0.0, b"", b"", b""]                 # built at, type 1, type 3, type 5 (b"" when a car doesn't fit it)
_FAST_LOCK = threading.Lock()
_HIT = {"edge": "e", "wall": "w", "car": "c"}


def _q(v, k, lo, hi):
    return max(lo, min(hi, int(round(v * k))))


def car_flags(c):
    """v3 per-car flag bits: 1 DRS open, 2 deploying, 4 harvesting, 8 in the pit lane, 16 retired, 32 penalty owed,
    64 serving a penalty in the box right now."""
    return ((c.drs > 0.5) | (c.ers_now > 1.0) << 1 | (c.ers_now < -1.0) << 2 | (c.status in ("pit_in", "boxed", "pit_out")) << 3
            | (c.status == "retired") << 4 | (c.penalty > 0) << 5 | (c.pen_left > 0) << 6)


def fast_frame(ver=2, lean=False):
    """Shared by every viewer: rebuilt at most 40x/s however many sockets are open.
    v2: type 1, 19 bytes/car. v3: type 3, + battery u8, ERS kW int8 (/150*127), flags u8 = 22 bytes/car.
    lean (opted-in map viewers): type 5, 13 bytes/car, or type 3 when a car doesn't fit type 5."""
    now = time.perf_counter()
    pick = lambda: _FAST[3] if lean and _FAST[3] else _FAST[1] if ver == 2 else _FAST[2]
    with _FAST_LOCK:
        if now - _FAST[0] < 1 / 40:
            return pick()
        with SIM.lock:
            cars = SIM.rank()
            new, SIM.sparks = SIM.sparks, []
            parts = [FAST_HEAD.pack(1, SIM.t, len(cars))]
            parts3 = [FAST_HEAD.pack(3, SIM.t, len(cars))]
            parts5 = [FAST_HEAD.pack(5, SIM.t, len(cars))]
            for c in cars:
                h, v = int((c.h % TAU) / TAU * 65536) & 0xFFFF, _q(c.speed, 100, -32768, 32767)
                thr, brk = _q(c.throttle, 127, -127, 127), _q(c.brake, 255, 0, 255)
                base = FAST_CAR.pack(c.id, c.x, c.y, h, v, thr, brk, _q(c.steer, 127, -127, 127))
                parts.append(base)
                fl = car_flags(c)
                parts3.append(base + FAST_CAR3.pack(_q(c.soc / c.ers_cap if c.ers_cap else 0.0, 255, 0, 255),
                                                    _q(c.ers_now / 150e3, 127, -127, 127), fl))
                if parts5 and c.id <= 0xFFFF and abs(c.x) < 3276.7 and abs(c.y) < 3276.7:
                    parts5.append(FAST_CAR5.pack(c.id, round(c.x * 10), round(c.y * 10), h, v, thr, brk, fl))
                else:
                    parts5 = None
        for sp in new:
            SPARK_SEQ[0] += 1
            SPARKS.append((SPARK_SEQ[0], sp["x"], sp["y"], sp["p"]))
        _FAST[0], _FAST[1], _FAST[2], _FAST[3] = now, b"".join(parts), b"".join(parts3), b"".join(parts5) if parts5 else b""
        return pick()


def fast_tail(seq, sel, max_sparks=40):
    """Per viewer: sparks it hasn't seen yet (at most max_sparks; 0 = none, skipping them) + lidar for the car it
    has selected (sel = car id or None)."""
    sps = [sp for sp in list(SPARKS) if sp[0] > seq]
    if sps:
        seq = sps[-1][0]
    sps = sps[-max_sparks:] if max_sparks else []
    out = [struct.pack("<B", len(sps))] + [struct.pack("<ffB", x, y, _q(p, 255, 0, 255)) for _, x, y, p in sps]
    car = None
    if sel:
        now = time.perf_counter()
        with SIM.lock:
            cars = list(SIM.cars.values())
            car = next((c for c in cars if c.id == sel), None)
            if car and now - getattr(car, "lidar_at", 0) > 0.1:
                car.lidar_at = now
                lidar_scan(car, cars)
    if car:
        out.append(struct.pack("<I", car.id))
        out.append(struct.pack("<%dH" % LIDAR_RAYS, *[_q(d, 10, 0, 65535) for d in car.lidar]))
        out.append("".join(_HIT.get(k, "-") for k in car.lidar_hit).encode())
    else:
        out.append(struct.pack("<I", 0))
    return b"".join(out), seq


FAST_KEYS = ("x", "y", "h", "v", "thr", "brk", "str")   # every fast frame carries these: v4 states leave them out


def slow_frame(last_ev, z=None, plan=None):
    """type 2: the full state as its own deflate-raw blob. type 4 (z = the socket's compressor): the state minus
    the fast-frame keys (and, for an opted-in viewer, what its view doesn't draw: feed_plan), newline-terminated,
    sync-flushed into the socket's one deflate stream."""
    snap, last_ev = live_payload(last_ev)
    if z is None:
        z = zlib.compressobj(6, zlib.DEFLATED, -15)
        return b"\x02" + z.compress(json.dumps(snap, separators=(",", ":")).encode()) + z.flush(), last_ev
    if plan:
        lean_state(snap, FAST_KEYS + plan["drop"])
    else:
        snap["cars"] = [{k: v for k, v in c.items() if k not in FAST_KEYS} for c in snap["cars"]]
    body = json.dumps(snap, separators=(",", ":")).encode() + b"\n"
    return b"\x04" + z.compress(body) + z.flush(zlib.Z_SYNC_FLUSH), last_ev


def telemetry(owner):
    """A team's laps and penalties for the current (or just finished) race, plus the track to draw them on.
    Additive: nothing else reads this."""
    d = SIM.director
    with SIM.lock:
        cars = [{"name": c.name, "num": c.num, "laps": list(c.lap_log), "violations": list(c.viol_log)} for c in SIM.team(owner)]
    cl = (GEOM or {}).get("centerline") or []
    return {"race_id": d.slot["race_id"] if d is not None and d.slot else None, "laps_total": d.laps_total if d is not None else None,
            "fastest": {"car": d.fastest[0], "time": round(d.fastest[1], 3) if d.fastest[0] else None} if d is not None else None,
            "centerline": cl[::max(1, len(cl) // 240)], "cars": cars}


def live_payload(last_ev):
    snap = SIM.snapshot()
    with EV_LOCK:
        evs = [e for e in EVENTS if e["id"] > last_ev]
        rad = [m for m in RADIO if m["id"] > last_ev]
        last_ev = max([last_ev] + [e["id"] for e in evs] + [m["id"] for m in rad])
    snap["events"] = evs
    if rad:
        snap["radio"] = rad
    snap["ev"] = last_ev
    return snap, last_ev


DISCORD_LINKS = None
ACCOUNTS = {}
SESSIONS = {}
LIVE = {}
SLOTS = {}


def parse_when(v):
    v = str(v).strip()
    try:
        return float(v)
    except ValueError:
        import datetime
        return datetime.datetime.fromisoformat(v.replace("Z", "+00:00")).timestamp()


def practice_main():
    """The practice server: the Classic track, practice rules, one car per script in DATA_DIR/bots, no race
    director, no recorder; listens on localhost only (the race server relays viewers to it)."""
    os.makedirs(BOT_DIR, exist_ok=True)
    if _linux_bot_user():
        os.chmod(DATA_DIR, 0o700)
    ACCOUNTS.update(load_json(ACCOUNTS_FILE, {}))
    STATS.update(load_json(STATS_FILE, {}))
    SLOTS.update(load_json(SLOTS_FILE, {}))
    # A short-lived race server can stop practice while it is still binding.
    try:
        signal.signal(signal.SIGTERM, lambda *a: (_ for _ in ()).throw(KeyboardInterrupt()))
        threading.Thread(target=SIM.run, daemon=True).start()
        threading.Thread(target=scan_practice, daemon=True).start()
        threading.Thread(target=stats_saver, daemon=True).start()
        with ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as srv:
            srv.daemon_threads = True
            print("PITWALL practice server on 127.0.0.1:%d" % PORT, flush=True)
            srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        save_stats()
        SIM.stop_workers()


def live_physics(sim):
    """Switch on the car the live servers race (a fresh Sim starts on the old one). Each part has an off switch."""
    on = lambda name: os.environ.get("PITWALL_" + name, "1") != "0"
    sim.adaptive = on("ADAPTIVE")
    sim.parts_damage = on("DAMAGE")            # component damage (API v4): off = the old single figure
    sim.vdyn = sim.adaptive and on("VDYN")     # the rigid-body car (race/vehicle.py): off = the point mass
    sim.tyre_barriers = on("BARRIERS")         # tyre walls catch cars (off = drawn only)


def main():
    global DISCORD_LINKS, ORGANISER, BENCHMARK
    live_physics(SIM)
    if PRACTICE:
        return practice_main()
    if SUPPORT:
        return support_main()
    if BENCHMARK_MODE:
        from race import benchmark_run
        return benchmark_run.main(sys.modules[__name__])
    local_guest_starters()
    os.makedirs(BOT_DIR, exist_ok=True)
    if _linux_bot_user():
        os.chmod(DATA_DIR, 0o700)   # bots run as another user and must not read this
    ACCOUNTS.update(load_json(ACCOUNTS_FILE, {}))
    STATS.update(load_json(STATS_FILE, {}))
    for k in [k for k in STATS if "#" not in k]:          # stats from the one-car-per-player days -> car #1
        STATS.setdefault(k + "#1", STATS[k])
        del STATS[k]
    SLOTS.update(load_json(SLOTS_FILE, {}))
    extra = [k for k in SLOTS if "#" in k and k.rsplit("#", 1)[1].isdigit() and int(k.rsplit("#", 1)[1]) > 1]
    if extra:   # one pit box per team now (the #1 car's): free the boxes the other cars had
        for k in extra:
            SLOTS.pop(k)
        save_json(SLOTS_FILE, SLOTS)
    live = load_json(LIVE_FILE, {})
    SIM.start_at = float(live.get("start_at", 0) or 0)
    if time.time() - live.get("saved_at", 0) < 600:        # only resume positions after a quick restart
        LIVE.update(live.get("cars", {}))
        SIM.speed = clamp(num(live.get("speed", 1.0), 1.0), MIN_SPEED, MAX_SPEED)
        SIM.paused = bool(live.get("paused", False))
    signal.signal(signal.SIGTERM, lambda *a: (_ for _ in ()).throw(KeyboardInterrupt()))
    v2 = os.environ.get("PITWALL_V2", "1") == "1"
    if v2:   # the race director runs the day (scheduled races); the old endless-race triggers below are off
        from race.director import Director
        from race import schedule as SCHED
        demo = os.environ.get("PITWALL_DEMO") == "1"   # local preview: a race every few minutes
        SIM.director = Director(sys.modules[__name__], DATA_DIR,
                                laps_total=int(os.environ.get("PITWALL_LAPS", "5" if demo else "50")),
                                quali_s=float(os.environ.get("PITWALL_QUALI_S", "180" if demo else "900")),
                                grid_s=30.0 if demo else 60.0, results_s=60.0 if demo else 120.0,
                                schedule=SCHED.DemoSchedule(time.time() + 60, float(os.environ.get("PITWALL_DEMO_EVERY", "900")))
                                if demo else (SCHED.LaunchSchedule(parse_when(os.environ["PITWALL_LAUNCH_AT"]),
                                                                    parse_when(os.environ["PITWALL_NONSTOP_UNTIL"]) if os.environ.get("PITWALL_NONSTOP_UNTIL") else None)
                                              if os.environ.get("PITWALL_LAUNCH_AT") else None),
                                weather_cells=[(20.0, 6000.0, float(os.environ["PITWALL_DEMO_RAIN"]))]
                                if demo and os.environ.get("PITWALL_DEMO_RAIN") else None,
                                weather_snow=True if os.environ.get("PITWALL_DEMO_SNOW") == "1" else None)     # local preview: a cold weekend
        if demo and os.environ.get("PITWALL_FAST", "1") != "0":   # local testing: no victory lap, no waiting around
            dd = SIM.director
            dd.schedule = SCHED.AsapSchedule(lambda: SIM.director)
            dd.victory_lap, dd.keep_bots = False, True
            dd.grid_s, dd.results_s = 3.0, 6.0
            dd.quali_runoff, dd.race_runoff = 15.0, 20.0
        SIM.director.division = "F1"
        SIM.director.last_result_id = next(iter(SIM.director.store.race_ids(1)), None)
        SIM.director.divisions = SUPPORT_ON
        SIM.director.on_dnq = rb_start
        if SUPPORT_ON:
            SIM.director.on_quali = rb_quali
            SIM.director.on_divisions_racing = divisions_racing
            SIM.director.on_call_divisions = call_divisions
            SIM.director.on_division_times = division_times
        if not PRACTICE and not SUPPORT:         # before the divisions' own servers start
            for store in (SIM.director.store, support_store(F2), support_store(F3)):
                store.start_boards()
        from trackgen import track_name
        renamed = SIM.director.store.rename_tracks(track_name)   # venue names changed 2026-12-03: past races too
        if renamed:
            print("tracks: %d past races renamed" % renamed, flush=True)
        if not demo:
            if os.environ.get("PITWALL_SHIFT_FROM") and os.environ.get("PITWALL_SHIFT_MIN"):   # race control delay
                SIM.director.schedule = SCHED.ShiftedSchedule(SIM.director.schedule, parse_when(os.environ["PITWALL_SHIFT_FROM"]),
                                                              60.0 * float(os.environ["PITWALL_SHIFT_MIN"]))
            if os.environ.get("PITWALL_BREAKS", "0") != "1" and not demo:   # sessions run back to back, no breaks
                SIM.director.schedule = SCHED.BackToBack(SIM.director.schedule, SIM.director)
            SIM.director.restore(load_json(os.path.join(DATA_DIR, "director.json"), {}))
        today = SCHED.local_date(time.time())
        for d in (today, today + __import__("datetime").timedelta(days=1)):
            SIM.director.pregen(d)
    if not ACCOUNTS:
        print("No accounts yet. Run:  python3 manage.py init", flush=True)
    SESSIONS.update({k: v for k, v in load_json(SESSIONS_FILE, {}).items() if v in ACCOUNTS})
    threading.Thread(target=SIM.run, daemon=True).start()
    MARKETS.load(users=list(ACCOUNTS), legacy_bets=BETS_FILE)
    if SIM.director is not None:
        mk_rename(SIM.director.store)
    threading.Thread(target=mk_loop, daemon=True).start()
    threading.Thread(target=scan_bots, daemon=True).start()
    threading.Thread(target=recorder, daemon=True).start()
    threading.Thread(target=housekeeping, daemon=True).start()
    for fn in (os.listdir(BOT_DIR) if os.path.isdir(BOT_DIR) else []):   # current scripts are version 1 of the archive
        if fn.endswith(".py"):
            with open(os.path.join(BOT_DIR, fn), "rb") as f:
                archive_script(fn[:-3], f.read())
    threading.Thread(target=stats_saver, daemon=True).start()
    if not PRACTICE and not SUPPORT and RECAP.configured():
        threading.Thread(target=RECAP.run, daemon=True, args=(
            DATA_DIR, current_season, ACCOUNTS, ACC_LOCK, lambda: save_json(ACCOUNTS_FILE, ACCOUNTS))).start()
    if os.environ.get("PITWALL_EXPORT_TOKEN"):
        from discord_link import Links
        DISCORD_LINKS = Links(DATA_DIR, ACCOUNTS, lambda u: os.path.isfile(bot_path(u)) or os.path.isfile(queued_path(u)),
                              current_season)
        threading.Thread(target=DISCORD_LINKS.run, daemon=True).start()
    if v2 and PRACTICE_ON:
        threading.Thread(target=practice_supervisor, daemon=True).start()
    if v2 and SUPPORT_ON:
        for ch in (F2, F3):
            threading.Thread(target=support_supervisor, args=(ch,), daemon=True).start()
            threading.Thread(target=rb_poll, args=(ch,), daemon=True).start()
    if v2 and ENDURANCE:
        ORGANISER = END.Organiser(sys.modules[__name__], ENDURANCE)
        for ch in ENDURANCE.values():
            threading.Thread(target=support_supervisor, args=(ch,), daemon=True).start()
            threading.Thread(target=rb_poll, args=(ch,), daemon=True).start()
        threading.Thread(target=ORGANISER.run, daemon=True).start()
    from race.benchmark import Benchmark
    BENCHMARK = Benchmark(sys.modules[__name__])
    threading.Thread(target=BENCHMARK.loop, daemon=True).start()
    host = os.environ.get("HOST", "127.0.0.1")
    srv = ThreadingHTTPServer((host, PORT), Handler)
    srv.daemon_threads = True
    print("PITWALL running on http://localhost:%d" % PORT, flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        save_stats()
        save_live()
        if SIM.director is not None:
            SIM.director.save()
        BENCHMARK.on = False
        BENCHMARK.stop()
        STOPPING.set()
        stop_children(*CHILDREN.values(), Child("practice", 0, "", PRACTICE_DIR, PRACTICE_PORT, proc=PRACTICE_PROC))
        SIM.stop_workers()


if __name__ == "__main__":
    main()
