"""PITWALL Rally: a starter TECHNICIAN. Your team is two scripts. This one never touches the controls: it has the whole
map and turns it into calls on the radio, which reach the driver 0.2 s later. The driver (examples/rally_driver.py) can
only see what is out of the windscreen, so what you call is what it knows about the road beyond ~80 m.

call(state) is run 20 times a second for each of your cars and returns {"calls": [...]} (plus, optionally, "tyre":
"gravel" | "tarmac" | "snow" and "setup": {...} for the next stage). It can't return throttle / brake / steer / gear /
target_speed / line (they are ignored, with a warning in your log).

The radio holds 6 calls and refills 4 a second: call what matters, once, in good time (see state["radio"]).
Distances in a call are metres ahead of the car along the road ("dist"). The server stamps each call with the driver's
odometer, so the driver knows where "corner in 120 m" is even after it has driven on.

Call types (see /docs on the rally site): corner (dir, severity 1..6, 1 = tightest, optional length and mods), hairpin / uturn, jump
(size small|big|huge, mods, pace 1..6), crest, narrows, bumps, surface (to), obstacle / debris (side), keep (side),
caution (level), drop (side), flat, brake, finish. Severity is the corner's tightness, so the driver (which knows its own
grip) picks the speed: radius R maps to severity as below (the driver uses the same table).
"""
import math

G = 9.81
R1, R6 = 8.0, 180.0                  # corner radius (m) at severity 1 and severity 6
PACE = {1: 14.0, 2: 17.0, 3: 20.0, 4: 23.0, 5: 26.0, 6: 30.0}      # take-off speed a "pace" means (m/s)
LEAD_S = 6.5                         # seconds of driving ahead a feature is called
LEAD_MIN, LEAD_MAX = 150.0, 330.0
RECALL = 100.0                       # metres: remind the driver of anything serious once more this close
CALL_OBSTACLES = True               # call the rocks and logs on the road
CALL_KEEPS = True                   # ... and where to be instead
T = {}


def sev_of(R):
    R = max(R1, min(R6, R))
    return max(1.0, min(6.0, 1.0 + 5.0 * math.log(R / R1) / math.log(R6 / R1)))


def pace_of(v):
    best = 1
    for p in range(1, 7):
        if PACE[p] <= v + 0.7:
            best = p
    return best


def jump_speed(j, hard=-3.0):
    """the fastest take-off that still lands on the downslope gently"""
    H, D, Lr, Ll = j["height"], j["drop"], j["ramp"], j["land"]
    th = math.atan(1.6 * H / Lr)

    def ground(x):
        u = max(0.0, min(1.0, x / Ll))
        return H - (H + D) * u * u * (3 - 2 * u), (H + D) * 6 * u * (1 - u) / Ll if x < Ll else 0.0
    for v10 in range(300, 79, -5):
        v = v10 / 10.0
        vx, vz = v * math.cos(th), v * math.sin(th)
        t = 0.0
        while t < 4.0:
            t += 0.01
            x, z = vx * t, H + vz * t - 0.5 * G * t * t
            g, slope = ground(x)
            if z <= g:
                vn = ((vz - G * t) + slope * vx) / math.sqrt(1 + slope * slope)
                if vn > hard:
                    return v
                break
    return 8.0


def init(track, params):
    T.clear()
    n, ds = track["n"], track["ds"]
    L = track.get("lap_length") or n * ds
    k = track["curvature"]
    ks = [sum(k[(i + d) % n] for d in range(-3, 4)) / 7 for i in range(n)]
    T.update(n=n, ds=ds, L=L, ks=ks, track=track, z=track["z"], cl=track["centerline"], hd=track["heading"],
             hw=track["half_width"], sent={}, t_recall={}, finish_called=False)
    feats = []

    def add(s, prio, call, recall=False):
        feats.append({"s": s % L, "prio": prio, "call": call, "recall": recall})

    for nt in track.get("pacenotes", []):
        ty = nt["type"]
        s, e = nt["s"], nt.get("s_end", nt["s"])
        if ty == "corner":
            i0, i1 = int(s / ds), max(int(s / ds) + 1, int(e / ds))
            kmax = max(abs(ks[q % n]) for q in range(i0, i1 + 1))
            R = 1.0 / max(kmax, 1e-4)
            sev = sev_of(R * 1.0)
            grade = (T["z"][i1 % n] - T["z"][i0 % n]) / max(1.0, (i1 - i0) * ds)
            sev = max(1.0, sev - max(0.0, -grade) * 3.0)          # downhill: it pushes you wide, call it tighter
            mods = [m for m in nt.get("mods", []) if m in ("tightens", "opens", "long")]
            if "don't cut" in nt.get("mods", []):
                mods.append("dont_cut")
            ln = round(max(20.0, e - s))
            c = {"type": "corner", "dir": nt["dir"], "severity": round(sev, 2), "length": ln, "mods": mods}
            if "hairpin" in nt.get("mods", []):
                c = {"type": "uturn" if nt.get("angle", 0) > 165 else "hairpin", "dir": nt["dir"], "length": ln,
                     "severity": 1.0}
            if sev < 5.6:
                add(s - 6, 2 if sev < 3.5 else 3, c, recall=sev < 4.0)
        elif ty == "jump":
            j = next((q for q in track["jumps"] if abs(q["s"] - nt.get("lip_s", -1)) < 0.5), None)
            if j is None:
                continue
            huge = bool(j.get("mega"))
            v = j["air_speed"] if huge else jump_speed(j)
            big = j["height"] + j["drop"] > 2.2
            c = {"type": "jump", "size": "huge" if huge else "big" if big else "small", "pace": pace_of(v),
                 "mods": ["keep_straight", "flat"] if pace_of(v) >= 6 else ["keep_straight"]}
            add(s, 1, c, recall=True)
        elif ty == "crest":
            r = nt.get("radius", 150)
            add(nt["top_s"] - 8, 4, {"type": "crest", "pace": pace_of(max(14.0, min(30.0, 1.1 * math.sqrt(G * r))))})
        elif ty == "bumps":
            amp = nt.get("amplitude", 0.1)
            add(s - 5, 4, {"type": "bumps", "length": round(e - s), "pace": pace_of(max(13.0, 24.0 - (amp - 0.10) * 85))})
        elif ty == "narrows":
            add(s, 4, {"type": "narrows", "length": round(e - s)})
        elif ty == "surface":
            add(s, 5, {"type": "surface", "to": nt["surface"]})
    # rocks, logs, bales: obstacles close together are one call. For each group, work out where across the road a car
    # still fits past all of them, and call the side the group leaves shut ("both" = thread the middle)
    obs = []
    for o in (track.get("obstacles", []) or []) if CALL_OBSTACLES else []:
        hw = T["hw"][int(o["s"] / ds) % n]
        off = o.get("offset", 0.0)
        ext = o.get("r", 0.5) + o.get("len", 0.0) * 0.45
        if hw - (abs(off) - ext) < 0.2 * hw + 0.3:                                   # bales at the verge and the like: not worth a call
            continue
        obs.append((o["s"], off, ext, hw, o.get("kind", "obstacle")))
    obs.sort()
    groups = []
    for ob in obs:
        if groups and ob[0] - groups[-1][-1][0] < 26:
            groups[-1].append(ob)
        else:
            groups.append([ob])
    for g in groups:
        hw = min(ob[3] for ob in g)
        lo, hi = -(hw - 1.1), hw - 1.1                                               # where the middle of the car may be
        for _, off, ext, _, _ in g:
            if off > 0:
                hi = min(hi, off - ext - 1.25)
            else:
                lo = max(lo, off + ext + 1.25)
        mid = (lo + hi) / 2.0
        tight = hi - lo < 0.6
        side = "both" if abs(mid) < 0.22 * hw else ("right" if mid > 0 else "left")
        span = g[-1][0] - g[0][0]
        kinds = list(dict.fromkeys(ob[4] for ob in g))
        text = (kinds[0] if len(kinds) == 1 else "%s + %s" % (kinds[0], kinds[1]))[:24]
        add(g[0][0], 1, {"type": "obstacle", "side": side, "length": round(span), "text": text})
        if CALL_KEEPS:
            add(g[0][0] - 14, 2, {"type": "keep", "side": {"both": "middle", "left": "right", "right": "left"}[side], "length": round(22 + span)})
        if tight or len(g) > 1:
            add(g[0][0] - 6, 1, {"type": "caution", "level": 3 if tight else 2})
    # drops: where the ground falls away past the road edge (mountain stages: drop_left / drop_right, metres)
    for key, side in (("drop_left", "left"), ("drop_right", "right")):
        arr = track.get(key)
        if not arr:
            continue
        i = 0
        while i < n:
            if arr[i] > 2.5:
                j = i
                while j < n and arr[j] > 2.0:
                    j += 1
                add(i * ds - 10, 2, {"type": "drop", "side": side, "length": round((j - i) * ds + 10)}, recall=True)
                i = j
            else:
                i += 1
    # a left drop and a right drop that overlap are one "both"
    drops = [f for f in feats if f["call"]["type"] == "drop"]
    for a in drops:
        for b in drops:
            if a is not b and a["call"]["side"] != b["call"]["side"] and abs(a["s"] - b["s"]) < 30 and a in feats:
                a["call"]["side"] = "both"
                feats.remove(b)
    feats.sort(key=lambda f: f["s"])
    T["feats"] = feats


def setup(ctx):
    """called at each service before a stage; ctx says what's coming"""
    s = ctx["surfaces"]
    tyre = "tarmac" if s.get("tarmac", 0) > 0.6 else "snow" if s.get("snow", 0) > 0.4 else "gravel"
    soft = ctx["jumps"] >= 3
    return {"tyre": tyre, "springs": 4 if soft else 6, "dampers": 5, "ride_height": 6 if soft else 4,
            "anti_roll": 5, "diff": 2, "brake_bias": 4, "gearing": 5, "steering": 6}


DEBRIS_REACH = 330.0                # m: state["debris"] only holds pieces within 350 m of the car anyway
DEBRIS_GAP = 25.0                   # m: pieces closer together than this along the road are one cluster


def _road_index(x, y, guess):
    """the centreline sample nearest (x, y): walk downhill from a guess (a few steps, not a scan of the road)"""
    cl, n = T["cl"], T["n"]
    i = guess % n
    best = (cl[i][0] - x) ** 2 + (cl[i][1] - y) ** 2
    for step in (1, -1):
        while True:
            j = (i + step) % n
            d2 = (cl[j][0] - x) ** 2 + (cl[j][1] - y) ** 2
            if d2 >= best:
                break
            i, best = j, d2
        if i != guess % n:
            break
    return i, best


def _debris_clusters(me, state):
    """the debris lying in the road ahead as clusters: [(s of the first piece, length m, side, pieces)]. Only pieces that
    are actually on the road (within the road's width + 1 m of its middle) count; a piece at the verge is not a call."""
    ds, n, cl, hd, hwid, L = T["ds"], T["n"], T["cl"], T["hd"], T["hw"], T["L"]
    s, h = me["s"], me["heading"]
    ch, sh = math.cos(h), math.sin(h)
    i0 = int(s / ds)
    pts = []
    for db in state.get("debris") or ():
        dx, dy = db["x"] - me["x"], db["y"] - me["y"]
        if dx * dx + dy * dy > DEBRIS_REACH * DEBRIS_REACH or db.get("r", 1.0) < 0.2:      # (glass and shards: drive over them)
            continue
        i, d2 = _road_index(db["x"], db["y"], i0 + int((dx * ch + dy * sh) / ds))
        w = hwid[i]
        if d2 > (w + 1.0) ** 2:
            continue
        lat = -(db["x"] - cl[i][0]) * math.sin(hd[i]) + (db["y"] - cl[i][1]) * math.cos(hd[i])
        along = ((i - i0 + n // 2) % n - n // 2) * ds - s % ds
        if 8.0 < along < 320.0:
            pts.append((along, "centre" if abs(lat) < 0.25 * w else "left" if lat > 0 else "right"))
    pts.sort()
    out, cur = [], []
    for p in pts + [(1e9, "")]:
        if cur and p[0] - cur[-1][0] > DEBRIS_GAP:
            sides = {q[1] for q in cur}
            side = "both" if ("left" in sides and "right" in sides) else "centre" if "centre" in sides else cur[0][1]
            out.append(((s + cur[0][0]) % L, cur[-1][0] - cur[0][0], side, len(cur)))
            cur = []
        cur.append(p)
    return out


def call(state):
    me = state["me"]
    if me["status"] != "running":
        return {}
    L, n, ds = T["L"], T["n"], T["ds"]
    s, v = me["s"], me["speed"]
    lead = max(LEAD_MIN, min(LEAD_MAX, v * LEAD_S))
    C = me.get("components") or {}                      # a hurt car (steering, suspension, wheels) needs its calls earlier
    hurt = max(C.get("steering", 0.0), max((C.get(k, 0.0) for k in ("susp_fl", "susp_fr", "susp_rl", "susp_rr", "wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr")), default=0.0))
    lead *= 1.0 + 0.4 * hurt
    tokens = state.get("radio", {}).get("tokens", 6.0)
    now = state["t"]
    in_dust = me.get("in_dust", 0.0)
    cand = []
    sent = T["sent"]
    for k2 in [k for k in sent if isinstance(k, tuple)]:            # debris already gone
        if now - sent[k2][1] > 60:
            del sent[k2]
    for idx, f in enumerate(T["feats"]):
        d = (f["s"] - s) % L
        if d > L - 25:
            d -= L
        key = idx
        if d < -25 or d > lead + 40:                 # behind us, or still a long way off: forget what we said about it
            sent.pop(key, None)
            continue
        if d > lead:
            continue
        st = sent.get(key)
        if st is None:
            cand.append((f["prio"], d, key, f, 0))
        elif (f["recall"] or in_dust > 0.35) and st[0] == 0 and d < RECALL and 5 < d:
            cand.append((f["prio"] + 1, d, key, f, 1))
        elif now - st[1] > 10.0 and 5 < d < lead:
            cand.append((f["prio"] + 2, d, key, f, 1))        # said a while ago (the car sat in the grid?): the driver only keeps 15 s
        elif in_dust > 0.35 and now - st[1] > 3.0 and d < 160 and d > 5:
            cand.append((f["prio"] + 2, d, key, f, 1))        # the driver is blind in dust: keep it told
    # live debris: whole clusters, once ("debris, both sides, 60 m long"), not piece by piece. The road is only looked at
    # 4 times a second per car (the pieces mostly lie still), and a cluster is called again only once it has doubled.
    cache = T.setdefault("deb", {})
    ent = cache.get(me["id"])
    if ent is None or now - ent[0] >= 0.25:
        ent = cache[me["id"]] = (now, _debris_clusters(me, state))
    for s0, ln, side, cnt in ent[1]:
        d = (s0 - s) % L
        if d > L - 25:
            d -= L
        if not 8.0 < d < 320.0:
            continue
        k2 = ("deb", int(s0 / 30.0))
        old = sent.get(k2)
        if old is not None and cnt < 2 * (old[2] if len(old) > 2 else 1):
            continue
        what = "debris, %s, %d m long" % ({"both": "both sides", "centre": "in the middle"}.get(side, side), round(ln)) if ln >= 10 else "debris, %s" % side
        c = {"type": "debris", "side": side, "text": what}
        if ln >= 10:
            c["length"] = round(ln)
        cand.append((0, d, k2, {"call": c, "cnt": cnt}, 0))
    cand.sort(key=lambda c: (c[0] * 25 + c[1] / 6.0))        # urgent kinds first, nearer first
    out = []
    for prio, d, key, f, again in cand:
        if len(out) >= int(tokens):
            break
        c = dict(f["call"])
        c["dist"] = round(d, 1)
        out.append(c)
        sent[key] = (1 if again else 0, now, f.get("cnt", 1))
    # the chequered flag
    if not T["finish_called"] and 0 < me.get("distance_to_finish", 1e9) < 320 and len(out) < int(tokens):
        out.append({"type": "finish", "dist": round(me["distance_to_finish"], 1)})
        T["finish_called"] = True
    if me.get("distance_to_finish", 0) > 1000:
        T["finish_called"] = False
    return {"calls": out}
