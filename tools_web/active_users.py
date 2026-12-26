"""Run with a directory of consecutive, complete UTC analytics logs (YYYY-MM-DD.jsonl).
Requires matplotlib. Writes active_users.csv and active_users.png in the working directory.
"""
import csv
import datetime as dt
import json
import sys
from pathlib import Path


def accounts(lines):
    # Match the operator's signed-in interaction metric.
    users = set()
    for line in lines:
        event = json.loads(line.lstrip("\0"))
        if event.get("u") and (
            event["k"] in {"click", "key"}
            or event["k"] == "act" and event.get("a") in {
                "select", "quality", "hud", "graphics", "sound"
            }
        ):
            users.add(event["u"])
    return users


def rolling(days):
    history = []
    previous = None
    for day, users in days:
        if previous and day - previous != dt.timedelta(days=1):
            raise ValueError(f"Missing or unordered logs after {previous}")
        previous = day
        history = history[-29:] + [users]
        yield day, len(users), len(set.union(*history[-7:])), len(set.union(*history)), len(history)


def report(folder):
    import matplotlib.pyplot as plt
    import matplotlib.dates as dates

    def read_days():
        for path in sorted(folder.glob("????-??-??.jsonl")):
            with path.open(encoding="utf8") as log:
                yield dt.date.fromisoformat(path.stem), accounts(log)

    rows = list(rolling(read_days()))
    if not rows:
        raise ValueError("No dated analytics logs")
    with open("active_users.csv", "w", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["date_utc", "dau", "wau_observed", "mau_observed", "history_days_capped_30"])
        writer.writerows(rows)

    days, daily, weekly, monthly, _ = zip(*rows)
    fig, ax = plt.subplots(figsize=(11, 5.4))
    fig.subplots_adjust(left=.075, right=.85, top=.81, bottom=.19)
    fig.text(.075, .91, "Pitwall   /   Active accounts", fontsize=20, weight="bold")
    fig.text(.075, .85, "Distinct signed-in accounts with recorded interactions   •   UTC days   •   " + str(days[-1].year), color="#495666")
    for values, window, name, color in [
        (monthly, 30, "MAU", "#6242bd"),
        (weekly, 7, "WAU", "#09796c"),
        (daily, 1, "DAU", "#c54c16"),
    ]:
        i = window - 1
        ax.plot(days[:window], values[:window], "--", color=color, lw=2)
        ax.plot(days[i:], values[i:], color=color, lw=2.4)
        ax.scatter(days[-1], values[-1], color=color)
        prefix = "≥" if len(days) < window else ""
        ax.annotate(f"{name}  {prefix}{values[-1]:,}", (days[-1], values[-1]),
                    xytext=(10, 0), textcoords="offset points", va="center", color=color, weight="bold")
    ax.set_ylim(bottom=0)
    ax.margins(x=.01)
    ax.spines[:].set_visible(False)
    ax.grid(axis="y", color="#e2e6eb")
    ax.set_axisbelow(True)
    ax.tick_params(length=0, pad=8)
    ax.set_xticks(days[::-max(1, (len(days) + 8) // 10)])
    ax.xaxis.set_major_formatter(dates.DateFormatter("%b %d"))
    fig.text(.075, .045, "Dashed lines show lower bounds until 7 days (WAU) or 30 days (MAU) are available.", color="#495666")
    fig.savefig("active_users.png", dpi=150)


if __name__ == "__main__":
    report(Path(sys.argv[1]))
