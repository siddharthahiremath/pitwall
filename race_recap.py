"""Private, opt-in race recaps. No activity tracking or recipient export."""
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
import json
import os
from pathlib import Path
import re
import secrets
import smtplib
import ssl
import time

WEEK = 7 * 86400
SITE = "https://pitwalls.live"


def load_tables(root, season):
    root = Path(root)

    def read(path):
        try:
            return json.loads(path.read_text())
        except FileNotFoundError:
            return {}

    teams = read(root / "divisions.json").get("teams", {})
    boards = [read(folder / "v3" / (season + ".json")).get("constructors", [])
              for folder in (root, root / "support", root / "f3")]
    return season, teams, boards


def report(user, tables, now):
    """Use actual result times. Race IDs can be weeks ahead of the calendar."""
    season, teams, boards = tables
    current = teams.get(user)
    starts = []
    rank = None
    for tier, rows in enumerate(boards, 1):
        for index, row in enumerate(rows):
            if row["name"] != user:
                continue
            for race in row["history"]:
                if now - WEEK < (race.get("at") or 0) <= now:
                    starts.append(dict(tier=tier, race=race["race_id"], at=race["at"], points=race["points"]))
            if tier == current:
                rank = dict(position=index + 1, points=row["points"], rival="")
                if len(rows) > 1:
                    other = rows[index - 1 if index else 1]
                    gap = abs(other["points"] - row["points"])
                    if not gap:
                        rank["rival"] = f'Tied with {other["name"]} on points. Countback decides the order.'
                    else:
                        unit = "point" if gap == 1 else "points"
                        direction = "behind" if index else "ahead of"
                        rank["rival"] = f'{gap} {unit} {direction} {other["name"]} in P{index if index else 2}.'
            break
    starts.sort(key=lambda r: r["at"], reverse=True)
    trend = ""
    if len(starts) >= 10:
        last = sum(r["points"] for r in starts[:5])
        prior = sum(r["points"] for r in starts[5:10])
        trend = f"Your last five starts earned {last} points, compared with {prior} in the five before."
    return dict(season=season, tier=current, rank=rank, starts=len(starts), trend=trend,
                points=sum(r["points"] for r in starts), best=max(starts, key=lambda r: r["points"], default=None),
                recent=starts[:5])


def configured():
    return os.getenv("PITWALL_RECAP_SEND") == "1" and all(
        os.getenv("PITWALL_SMTP_" + key) for key in ("HOST", "USER", "PASSWORD", "FROM"))


def preference(account, enabled):
    if enabled:
        if not account.get("google") or not account.get("google_email"):
            raise ValueError("Confirm your Google email first.")
        if not account.get("recap_at"):
            account.update(recap_at=int(time.time()), recap_stop=secrets.token_urlsafe(32))
    else:
        account.pop("recap_at", None)
        account.pop("recap_stop", None)


def unsubscribe(accounts, token):
    if isinstance(token, str) and re.fullmatch(r"[A-Za-z0-9_-]{43}", token):
        for account in accounts.values():
            if secrets.compare_digest(token, account.get("recap_stop", "")):
                preference(account, False)
                return True
    return False


def message(user, recap, address, stop, sender):
    msg = EmailMessage()
    msg["From"], msg["To"] = sender, address
    msg["Date"], msg["Message-ID"] = formatdate(usegmt=True), make_msgid()
    rank = recap["rank"]
    title = f'{user} scored {recap["points"]} points'
    lines = [f'{recap["season"]} season · last 7 days across divisions',
             f'{recap["starts"]} starts · {recap["points"]} team points']
    if recap["trend"]:
        lines.append(recap["trend"])
    if rank:
        title = f'{user} is P{rank["position"]} in F{recap["tier"]}'
        lines.extend(["", f'{title} with {rank["points"]} season points.', rank["rival"]])
    best = recap["best"]
    msg["Subject"] = f"Pitwall · {title}"
    lines.extend(["", f'Your highest-scoring race was in F{best["tier"]} with {best["points"]} points.',
                  "Check the results and compare your cars", SITE + "/race/" + best["race"],
                  "", "Review your last five races", SITE + "/recap", "",
                  "You opted into weekly Pitwall race recaps. Unsubscribe without logging in",
                  SITE + "/recap#stop=" + stop])
    msg.set_content("\n".join(lines))
    return msg


def deliver(msg):
    with smtplib.SMTP_SSL(os.environ["PITWALL_SMTP_HOST"], 465, timeout=15,
                          context=ssl.create_default_context()) as client:
        client.login(os.environ["PITWALL_SMTP_USER"], os.environ["PITWALL_SMTP_PASSWORD"])
        client.send_message(msg)


def sweep(accounts, lock, save, tables, now):
    if not configured():
        return
    with lock:
        subscribers = [(u, a["recap_stop"]) for u, a in accounts.items() if a.get("recap_stop")]
    for user, stop in subscribers:
        recap = report(user, tables, now)
        if not recap["starts"]:
            continue
        with lock:
            account = accounts.get(user, {})
            if (account.get("recap_stop") != stop or not account.get("recap_at") or
                    not account.get("google") or not account.get("google_email") or
                    now - account.get("recap_attempt", 0) < WEEK):
                continue
            msg = message(user, recap, account["google_email"], stop, os.environ["PITWALL_SMTP_FROM"])
            # Reserve before SMTP. A timeout can mean the provider already accepted the message.
            account["recap_attempt"] = int(now)
            save()
        try:
            deliver(msg)
        except Exception as exc:
            print("Weekly recap delivery failed:", type(exc).__name__, flush=True)


def run(root, season, accounts, lock, save):
    while configured():
        try:
            utc = time.gmtime()
            if utc.tm_wday == 0 and utc.tm_hour >= 16:
                sweep(accounts, lock, save, load_tables(root, season()), time.time())
        except Exception as exc:
            print("Weekly recap sweep failed:", type(exc).__name__, flush=True)
        time.sleep(600)
