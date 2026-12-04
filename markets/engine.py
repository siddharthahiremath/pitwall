"""PITWALL Markets: trader-priced prediction markets on fake coins.

Every market is a question with one outcome per car ("Who wins Glacier Raceway?", "Who's fastest in qualifying?").
A share of an outcome pays 1 coin if that car wins and 0 otherwise. Players can't open markets: the server opens one
"who wins" and one "fastest in qualifying" market per race.

Prices are set by trading. Each market is an LMSR automated market maker: the price of a car is softmax(q / b) over
the shares traders hold, so every buy pushes that car's price up and every sell pushes it down. A market opens at the
win-probability model's odds (markets/winprob.py: q_i = b ln p_i); after that the model only flags cars that are out
of the race (they can't be bought). The house funds the market maker (worst case b ln n coins per market).

Players can also send each other coins (transfer). Pure bookkeeping: no sim or HTTP here. server.py decides when
markets open, close and settle; everything is persisted under DATA_DIR/markets/.
"""
import json
import math
import os
import threading
import time

START = 1000.0          # coins everyone starts with (and gets on the v1 -> markets switch)
RESET_TO = 100.0        # a player whose net worth is under this can reset to it, any time
SPREAD = 0.0            # no fixed spread: an LMSR market maker charges through price impact instead
LIQUIDITY = 400.0       # LMSR b: bigger = prices move less per coin traded
FLOOR = 0.003           # lowest opening price a car gets
MIN_TRANSFER = 1.0
MIN_TRADE = 1.0         # coins
HIST_EVERY = 10.0       # seconds between price-history points
KEEP = 40               # markets kept in markets.json (older ones are archived to their own file)


def ask_price(p):
    return min(1.0, p + SPREAD)


def bid_price(p):
    return max(0.0, p - SPREAD)


# ---------------------------------------------------------------- LMSR maths
def _lse(qs, b):
    m = max(qs)
    return m + b * math.log(sum(math.exp((x - m) / b) for x in qs))


def lmsr_probs(q, b):
    """q: {car: shares outstanding} -> {car: price}."""
    if not q:
        return {}
    m = max(q.values())
    e = {c: math.exp((v - m) / b) for c, v in q.items()}
    tot = sum(e.values())
    return {c: v / tot for c, v in e.items()}


def lmsr_shares_for(q, b, car, coins):
    """Shares of `car` that `coins` buys: solve C(q + s e_car) - C(q) = coins (closed form)."""
    m = max(q.values())
    e = {c: math.exp((v - m) / b) for c, v in q.items()}
    tot = sum(e.values())
    return b * math.log((math.exp(coins / b) * tot - (tot - e[car])) / e[car])


def lmsr_coins_for_sell(q, b, car, shares):
    q2 = dict(q)
    q2[car] -= shares
    return _lse(list(q.values()), b) - _lse(list(q2.values()), b)


def _save_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(obj, f, separators=(",", ":"))
    os.replace(tmp, path)


def _load_json(path, default):
    try:
        with open(path) as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def _cents(p):
    c = p * 100
    return ("%.1f" % c) if c < 10 else str(round(c))


class TradeError(Exception):
    def __init__(self, msg, status=400):
        super().__init__(msg)
        self.status = status


class Markets:
    def __init__(self, folder, clock=time.time, save=_save_json):
        self.dir = folder
        os.makedirs(folder, exist_ok=True)
        self.clock = clock
        self.save_fn = save
        self.lock = threading.RLock()
        self.wallets = {}       # user -> {"cash": coins, "resets": n}
        self.markets = {}       # market id -> market (see open())
        self.recent = []        # last trades, newest last (for the ticker)
        self._dirty = False

    # ------------------------------------------------------------ persistence
    @property
    def wallets_path(self):
        return os.path.join(self.dir, "wallets.json")

    @property
    def markets_path(self):
        return os.path.join(self.dir, "markets.json")

    def load(self, users=(), legacy_bets=None):
        """Read state. The first boot gives every player START coins and archives the v1 betting pool."""
        with self.lock:
            w = _load_json(self.wallets_path, None)
            if w is None:
                if legacy_bets and os.path.exists(legacy_bets):
                    os.replace(legacy_bets, os.path.join(self.dir, "bets-v1-archive.json"))
                self.wallets = {u: {"cash": START, "resets": 0} for u in users}
                self.save_fn(self.wallets_path, {"v": 1, "users": self.wallets})
            else:
                self.wallets = w.get("users", {})
            m = _load_json(self.markets_path, {})
            self.markets = m.get("markets", {})
            self.recent = m.get("recent", [])
            for mk in self.markets.values():          # markets from before trader pricing: start them at their last price
                if "q" not in mk:
                    mk["b"] = LIQUIDITY
                    mk["q"] = {c: LIQUIDITY * math.log(max(FLOOR, o.get("p") or 0.0)) for c, o in mk["outcomes"].items()}

    def save(self):
        with self.lock:
            self.save_fn(self.wallets_path, {"v": 1, "users": self.wallets})
            live = sorted(self.markets.values(), key=lambda m: m["opened_at"])
            for m in live[:-KEEP]:                      # archive old markets: one file each
                if m["status"] in ("settled", "void"):
                    self.save_fn(os.path.join(self.dir, "%s.json" % m["id"]), m)
                    self.markets.pop(m["id"], None)
            self.save_fn(self.markets_path, {"markets": self.markets, "recent": self.recent[-60:]})
            self._dirty = False

    def _log(self, rec):
        with open(os.path.join(self.dir, "trades.jsonl"), "a") as f:
            f.write(json.dumps(rec, separators=(",", ":")) + "\n")

    # ------------------------------------------------------------ wallets
    def wallet(self, user):
        with self.lock:
            return self.wallets.setdefault(user, {"cash": START, "resets": 0})

    def positions(self, user):
        """-> [(market, car, position)] for the user's open (unsettled) holdings."""
        out = []
        for m in self.markets.values():
            if m["status"] in ("settled", "void"):
                continue
            for car, pos in (m["pos"].get(user) or {}).items():
                if pos["sh"] > 1e-9:
                    out.append((m, car, pos))
        return out

    def net_worth(self, user):
        """Cash plus every open position valued at what it would sell for now."""
        with self.lock:
            w = self.wallet(user)
            val = sum(self.sell_value(m, car, pos["sh"]) for m, car, pos in self.positions(user)
                      if car in m["outcomes"])
            return w["cash"] + val

    def sell_value(self, m, car, sh):
        """What `sh` shares would sell for right now (so buying can't pump your own net worth); 0 if the car is out."""
        o = m["outcomes"].get(car) or {}
        if o.get("out") or sh <= 1e-9 or car not in m.get("q", {}):
            return 0.0
        if m["status"] != "open":
            return sh * o.get("p", 0.0)
        return lmsr_coins_for_sell(m["q"], m["b"], car, sh)

    def reset(self, user):
        """Back to RESET_TO coins, allowed whenever net worth is under it. Open positions are given up."""
        with self.lock:
            if self.net_worth(user) >= RESET_TO:
                raise TradeError("you can reset once you're under %d coins" % RESET_TO, 409)
            for m, car, pos in self.positions(user):
                m["pos"][user].pop(car, None)
            w = self.wallet(user)
            w["cash"] = RESET_TO
            w["resets"] = w.get("resets", 0) + 1
            self._log({"t": self.clock(), "user": user, "reset": RESET_TO})
            self.save()
            return w

    # ------------------------------------------------------------ market lifecycle
    def open(self, mid, kind, race_id, title, outcomes, probs, info=None):
        """outcomes: [{"car", "owner", "color", "api"}]; probs: {car: p}. No-op if it already exists."""
        with self.lock:
            if mid in self.markets:
                return self.markets[mid]
            now = self.clock()
            m = {"id": mid, "kind": kind, "race_id": race_id, "title": title, "status": "open",
                 "opened_at": now, "closed_at": None, "settled_at": None, "winner": None,
                 "outcomes": {}, "hist": {"t": [], "p": {}}, "pos": {}, "volume": 0.0, "trades": 0,
                 "info": info or {}, "b": LIQUIDITY, "q": {}}
            self.markets[mid] = m
            probs = probs or {}
            for o in outcomes:                        # open at the model's odds: q_i = b ln p_i
                m["q"][o["car"]] = LIQUIDITY * math.log(max(FLOOR, float(probs.get(o["car"], 0.0))))
            self.set_outcomes(mid, outcomes)
            self.update(mid, probs, force_hist=True)
            for o in m["outcomes"].values():
                o["p0"] = o["p"]
            self.save()
            return m

    def set_outcomes(self, mid, outcomes):
        """Add cars that joined (a team uploaded a bot after the market opened); never removes any."""
        with self.lock:
            m = self.markets[mid]
            for o in outcomes:
                car = o["car"]
                if car not in m["outcomes"]:
                    m["outcomes"][car] = {"car": car, "owner": o.get("owner"), "color": o.get("color"),
                                          "api": o.get("api"), "p": 0.0, "p0": None, "out": False}
                    if car not in m["q"]:             # a late entry starts at the floor price
                        m["q"][car] = min([LIQUIDITY * math.log(FLOOR)] + list(m["q"].values()))
                else:
                    for k in ("color", "api"):
                        if o.get(k) is not None:
                            m["outcomes"][car][k] = o[k]
            self._reprice(m)

    def _reprice(self, m):
        for car, pr in lmsr_probs(m["q"], m["b"]).items():
            if car in m["outcomes"]:
                m["outcomes"][car]["p"] = round(pr, 6)

    def update(self, mid, probs=None, force_hist=False):
        """Record the price history. Prices come only from trading; the model just says which cars are out of the
        race (a car missing from probs, or at 0, can't be bought any more)."""
        with self.lock:
            m = self.markets.get(mid)
            if not m or m["status"] != "open":
                return
            if probs is not None:
                for car, o in m["outcomes"].items():
                    o["out"] = float(probs.get(car, 0.0)) <= 0.0
            self._reprice(m)
            now = self.clock()
            h = m["hist"]
            if force_hist or not h["t"] or now - h["t"][-1] >= HIST_EVERY:
                n = len(h["t"])
                h["t"].append(round(now, 1))
                for car, o in m["outcomes"].items():
                    h["p"].setdefault(car, [None] * n).append(round(o["p"], 4))
                self._dirty = True

    def close(self, mid, reason=None):
        with self.lock:
            m = self.markets.get(mid)
            if m and m["status"] == "open":
                m["status"] = "closed"
                m["closed_at"] = self.clock()
                if reason:
                    m["info"]["closed_because"] = reason
                self.save()

    def settle(self, mid, winner):
        """Pay 1 coin a share on the winner. -> {user: payout}."""
        with self.lock:
            m = self.markets.get(mid)
            if not m or m["status"] in ("settled", "void"):
                return {}
            pay = {}
            for user, cars in m["pos"].items():
                sh = (cars.get(winner) or {}).get("sh", 0.0)
                pay[user] = sh
                if sh:
                    self.wallet(user)["cash"] += sh
                for car, p in cars.items():   # profit: what selling made + the payout - what's still paid in
                    p["result"] = p.get("rz", 0.0) + (p["sh"] if car == winner else 0.0) - p["cost"]
                m.setdefault("pnl", {})[user] = round(sum(p["result"] for p in cars.values()), 2)
            for car, o in m["outcomes"].items():
                o["p"] = 1.0 if car == winner else 0.0
            m.update(status="settled", winner=winner, settled_at=self.clock(), closed_at=m["closed_at"] or self.clock())
            self._log({"t": self.clock(), "market": mid, "settled": winner, "paid": round(sum(pay.values()), 2)})
            self.save()
            return pay

    def void(self, mid, reason=None):
        """Refund what everyone still has in (the cost of the shares they hold); sales made already stand."""
        with self.lock:
            m = self.markets.get(mid)
            if not m or m["status"] in ("settled", "void"):
                return {}
            refunds = {}
            for user, cars in m["pos"].items():
                net = sum(p["cost"] for p in cars.values())
                if net > 0:
                    self.wallet(user)["cash"] += net
                refunds[user] = net
                for p in cars.values():
                    p["result"] = p.get("rz", 0.0)
                m.setdefault("pnl", {})[user] = round(sum(p["result"] for p in cars.values()), 2)
            m.update(status="void", settled_at=self.clock(), closed_at=m["closed_at"] or self.clock())
            if reason:
                m["info"]["void_because"] = reason
            self._log({"t": self.clock(), "market": mid, "void": reason})
            self.save()
            return refunds

    # ------------------------------------------------------------ trading
    def trade(self, user, mid, car, side, coins=None, shares=None, limit=None):
        """Buy `coins` worth (or a number of `shares`) of a car, or sell `shares` ("all"), against the market maker.
        The price moves with every trade. limit: the worst average price per share you accept. -> the trade record."""
        with self.lock:
            m = self.markets.get(mid)
            if not m:
                raise TradeError("no such market", 404)
            if m["status"] != "open":
                raise TradeError("this market is closed", 409)
            o = m["outcomes"].get(car)
            if not o:
                raise TradeError("that car isn't in this market", 400)
            w = self.wallet(user)
            pos = m["pos"].setdefault(user, {}).setdefault(car, {"sh": 0.0, "cost": 0.0, "rz": 0.0})
            q, b = m["q"], m["b"]
            if side == "buy":
                if o.get("out"):
                    raise TradeError("that car can't win any more", 409)
                if coins is None and shares is not None:
                    sh = float(shares)
                    coins = lmsr_coins_for_sell(dict(q, **{car: q[car] + sh}), b, car, sh)
                coins = round(float(coins or 0), 2)
                if coins < MIN_TRADE:
                    raise TradeError("spend at least %d coin" % MIN_TRADE)
                if coins > w["cash"] + 1e-9:
                    raise TradeError("you only have %d coins" % int(w["cash"]))
                sh = lmsr_shares_for(q, b, car, coins)
                price = coins / sh
                if limit is not None and price > float(limit) + 1e-9:
                    raise TradeError("the price moved to %s¢; try again" % _cents(price), 409)
                q[car] += sh
                w["cash"] = round(w["cash"] - coins, 6)
                pos["sh"] += sh
                pos["cost"] += coins
            elif side == "sell":
                held = pos["sh"]
                sh = held if shares in ("all", None) else float(shares)
                if held <= 1e-9:
                    raise TradeError("you don't hold that car")
                if sh <= 0 or sh > held + 1e-6:
                    raise TradeError("you hold %.1f shares" % held)
                sh = min(sh, held)
                coins = round(lmsr_coins_for_sell(q, b, car, sh), 2)
                price = coins / sh if sh else 0.0
                if limit is not None and price < float(limit) - 1e-9:
                    raise TradeError("the price moved to %s¢; try again" % _cents(price), 409)
                basis = pos["cost"] if sh >= held - 1e-9 else pos["cost"] * sh / held
                pos["rz"] = pos.get("rz", 0.0) + coins - basis          # realised profit on what was sold
                pos["cost"] -= basis
                pos["sh"] = 0.0 if sh >= held - 1e-9 else held - sh
                q[car] -= sh
                w["cash"] = round(w["cash"] + coins, 6)
            else:
                raise TradeError("side must be buy or sell")
            self._reprice(m)
            m["volume"] = round(m["volume"] + coins, 2)
            m["trades"] += 1
            rec = {"t": round(self.clock(), 2), "user": user, "market": mid, "car": car, "side": side,
                   "shares": round(sh, 4), "price": round(price, 4), "coins": coins, "p": round(o["p"], 4)}
            self._log(rec)
            self.recent.append(rec)
            del self.recent[:-60]
            self.save()
            return rec

    def transfer(self, src, dst, coins, users=None):
        """Send coins from one player's wallet to another's. users: the accounts that exist (dst must be one)."""
        with self.lock:
            try:
                coins = round(float(coins), 2)
            except (TypeError, ValueError):
                raise TradeError("amount must be a number")
            if not coins >= MIN_TRANSFER:
                raise TradeError("send at least %d coin" % MIN_TRANSFER)
            dst = str(dst or "").strip().lower()
            if users is not None and dst not in users:
                raise TradeError("no such player", 404)
            if dst == src:
                raise TradeError("that's you")
            w = self.wallet(src)
            if coins > w["cash"] + 1e-9:
                raise TradeError("you only have %d coins" % int(w["cash"]))
            w["cash"] = round(w["cash"] - coins, 6)
            d = self.wallet(dst)
            d["cash"] = round(d["cash"] + coins, 6)
            rec = {"t": round(self.clock(), 2), "user": src, "to": dst, "coins": coins}
            self._log(dict(rec, transfer=True))
            self.save()
            return rec

    # ------------------------------------------------------------ views
    def public(self, m, user=None, hist=False):
        out = {k: m[k] for k in ("id", "kind", "race_id", "title", "status", "opened_at", "closed_at", "settled_at",
                                 "winner", "volume", "trades", "info")}
        out["b"] = m.get("b", LIQUIDITY)
        out["outcomes"] = [dict(o, ask=round(ask_price(o["p"]), 4), bid=round(bid_price(o["p"]), 4), q=round(m["q"].get(o["car"], 0.0), 4),
                                holders=sum(1 for u in m["pos"].values() if (u.get(o["car"]) or {}).get("sh", 0) > 1e-9))
                           for o in sorted(m["outcomes"].values(), key=lambda o: -o["p"])]
        if user:
            out["mine"] = {car: {"sh": round(p["sh"], 4), "cost": round(p["cost"], 2)}
                           for car, p in (m["pos"].get(user) or {}).items() if p["sh"] > 1e-9}
            if m.get("pnl") and user in m["pnl"]:
                out["my_pnl"] = m["pnl"][user]
        if hist:
            out["hist"] = m["hist"]
        return out

    def leaderboard(self, users, n=20):
        with self.lock:
            rows = [{"user": u, "worth": round(self.net_worth(u), 1)} for u in users]
        return sorted(rows, key=lambda r: -r["worth"])[:n]

    def portfolio(self, user):
        with self.lock:
            w = self.wallet(user)
            open_pos, settled = [], []
            for m in sorted(self.markets.values(), key=lambda m: -m["opened_at"]):
                for car, p in (m["pos"].get(user) or {}).items():
                    o = m["outcomes"].get(car) or {}
                    row = {"market": m["id"], "title": m["title"], "kind": m["kind"], "car": car,
                           "color": o.get("color"), "shares": round(p["sh"], 3), "cost": round(p["cost"], 2),
                           "status": m["status"]}
                    if m["status"] in ("open", "closed"):
                        if p["sh"] <= 1e-9:
                            continue
                        row.update(p=o.get("p", 0.0), value=round(self.sell_value(m, car, p["sh"]), 2),
                                   if_wins=round(p["sh"], 2))
                        open_pos.append(row)
                    elif p.get("result") is not None:
                        row.update(won=m.get("winner") == car, result=round(p["result"], 2))
                        settled.append(row)
            return {"cash": round(w["cash"], 2), "worth": round(self.net_worth(user), 2), "resets": w.get("resets", 0),
                    "can_reset": self.net_worth(user) < RESET_TO, "open": open_pos, "settled": settled[:30],
                    "start": START, "reset_to": RESET_TO}
