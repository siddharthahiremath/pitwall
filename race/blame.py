"""Who caused a car-to-car contact. Pure geometry on each car's last half second: no sim state.

A car's "move" is what it changed in the WINDOW_S before the touch. Its twin keeps the speed along the track and the
sideways drift the car had back then, and slows only as far as the corner ahead asks for. The contact is replayed
with one car swapped for its twin, then the other: the car whose twin would have missed is the one that did it
(brake test: the twin doesn't brake; chop or squeeze: the twin doesn't move over). If no twin misses, nobody changed
anything and the car that had to avoid owns it: the one rejoining, else the one behind, else (side by side for the
whole window) the one drifting into the other. Holding a speed and a line is never a fault.

A sample is what server.py records for every car on every physics step of a race:
(t, x, y, heading, nx, ny, u, w, s, lat, off, floor, corner) with (nx, ny) the track's left normal at the car,
u / w its speed along / to the left of the track, off = all four wheels off the track or only just back on it,
floor = the slowest speed that needs no excuse there (server.VSLOW) and corner = in a corner or its braking zone."""
import math

WINDOW_S = 0.5     # longer than a bot needs to react (20 Hz controls): what happened before this, the other car saw
HORIZON_S = 0.5    # the replay runs on this long past the touch: hitting a moment later anyway is still hitting
SLACK_M = 0.3      # a twin has to miss by more than this to count as missing
DRIFT_MIN = 0.2    # m/s: side by side, slower drift than this is nobody moving over


def _sep(p, q, hl, hw):
    """Gap between two car rectangles (x, y, heading): above 0 they are that far apart, below 0 they overlap."""
    dx, dy = q[0] - p[0], q[1] - p[1]
    cr, sr = abs(math.cos(q[2] - p[2])), abs(math.sin(q[2] - p[2]))
    far, side = hl + hl * cr + hw * sr, hw + hl * sr + hw * cr
    best = -1e9
    for h in (p[2], q[2]):
        c, s = math.cos(h), math.sin(h)
        best = max(best, abs(dx * c + dy * s) - far, abs(dy * c - dx * s) - side)
    return best


def _paths(h, free, own_line, n_ahead, step):
    """The car's poses through the window and straight on for the horizon, its twin's, and how far the twin ends up
    ahead of / left of the car (m) and faster than it (m/s) at the touch."""
    u0, w0 = h[0][6], h[0][7]
    real, twin = [], []
    d = l = 0.0
    tp = h[0][0]
    for t, x, y, hd, nx, ny, u, w, _s, _lat, _off, floor, _corner in h:
        du = min(u0, u if free else max(u, floor)) - u   # no faster than it was; slower only if the corner needs it
        dw = 0.0 if own_line else w0 - w
        d += du * (t - tp)
        l += dw * (t - tp)
        tp = t
        real.append((x, y, hd))
        twin.append((x + d * ny + l * nx, y - d * nx + l * ny, hd))
    out = (d, l, du)
    vx, vy = u * ny + w * nx, w * ny - u * nx
    for k in range(1, n_ahead + 1):
        x, y, d, l = x + vx * step, y + vy * step, d + du * step, l + dw * step
        real.append((x, y, hd))
        twin.append((x + d * ny + l * nx, y - d * nx + l * ny, hd))
    return real, twin, out


def _why(move):
    d, l, du = move
    if abs(l) >= abs(d):
        return "moved %.1f m %s in %.1f s" % (abs(l), "right" if l > 0 else "left", WINDOW_S)
    if d > 0:
        return "slowed %.0f km/h with nothing to slow for" % (max(du, 0.0) * 3.6)
    return "sped up %.0f km/h" % (max(-du, 0.0) * 3.6)


def judge(ha, hb, lap, size, free_a=False, free_b=False):
    """ha, hb: the two cars' samples up to the touch (oldest first). lap: track length. size: (car length, width).
    free_a / free_b: that car had a reason to slow that the track doesn't show (a car right in front of it).
    Returns (a's share of the blame 0..1, what the car more to blame did)."""
    t1 = ha[-1][0]
    t0 = t1 - WINDOW_S - 1e-6
    n = min(sum(1 for e in ha if t0 <= e[0] <= t1), sum(1 for e in hb if t0 <= e[0] <= t1))
    if n < 2:
        return 0.5, "no history"
    ha, hb = list(ha)[-n:], list(hb)[-n:]
    a0, b0 = ha[0], hb[0]
    hl, hw = size[0] / 2, size[1] / 2
    ahead = ((b0[8] - a0[8] + lap / 2) % lap) - lap / 2      # b's lead over a when the window opened, m
    a_clear, b_clear = ahead < -hl, ahead > hl                # clear ahead: the other's nose short of its middle
    step = (ha[-1][0] - a0[0]) / (n - 1)
    k = int(round(HORIZON_S / step)) if step > 0 else 0
    # the car clear ahead owns the corner: its line through it (turning in, running out wide) is not a move
    ra, ta, ma = _paths(ha, free_a, a_clear and a0[12], k, step)
    rb, tb, mb = _paths(hb, free_b, b_clear and b0[12], k, step)

    def miss(p, q):
        return max(0.0, min(_sep(i, j, hl, hw) for i, j in zip(p, q)) - SLACK_M)
    ga, gb = miss(ta, rb), miss(ra, tb)
    if ga + gb > 0:
        share = ga / (ga + gb)
        return share, _why(ma if share >= 0.5 else mb)
    if miss(ta, tb) > 0:                                      # it took both of them
        return 0.5, "both moved"
    if a0[10] != b0[10]:
        return (1.0 if a0[10] else 0.0), "rejoined into the other car"
    if a_clear or b_clear:
        return (1.0 if b_clear else 0.0), "ran into the car ahead"
    side = 1.0 if b0[9] > a0[9] else -1.0
    pa, pb = max(0.0, a0[7] * side), max(0.0, -b0[7] * side)
    if pa + pb < DRIFT_MIN:
        return 0.5, "side by side"
    return pa / (pa + pb), "moved over on the car alongside"
