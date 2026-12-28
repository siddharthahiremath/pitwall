"""Read Discord launch attachments into a private draft CSV. No publishing.

Run with python3 tools_web/launch_calendar.py GUILD CHANNEL YYYY-MM-DD > ~/Downloads/launches.csv
Use the same start date to refresh before publishing. Reconcile deletions manually.
"""
import csv
import datetime
import json
import os
from pathlib import Path
import sys
import time
import urllib.request
from urllib.error import HTTPError


def history(channel, token):
    url = f"https://discord.com/api/v10/channels/{channel}/messages?limit=100"
    cursor = ""
    while True:
        request = urllib.request.Request(url + cursor, headers={
            "Authorization": "Bot " + token,
            "User-Agent": "DiscordBot (https://github.com/siddharthahiremath/pitwall, 1.0)",
        })
        try:
            with urllib.request.urlopen(request, timeout=20) as response:
                page = json.load(response)
        except HTTPError as error:
            if error.code != 429:
                raise
            time.sleep(float(json.load(error)["retry_after"]) + .1)
            continue
        yield from page
        if len(page) < 100:
            return
        cursor = "&before=" + page[-1]["id"]


def safe(value):
    return "'" + value if value.lstrip().startswith(("=", "+", "-", "@")) else value


def calendar(messages, guild, channel, start):
    seen = set()
    for message in sorted(messages, key=lambda item: int(item["id"])):
        for file in message["attachments"]:
            name = file["filename"]
            if not ((file.get("content_type") or "").startswith("video/")
                    or name.lower().endswith((".mp4", ".mov", ".webm", ".m4v", ".mkv"))):
                continue
            if file["id"] in seen:
                continue
            link = f"https://discord.com/channels/{guild}/{channel}/{message['id']}"
            yield [start + datetime.timedelta(days=len(seen)), "14:00",
                   safe(message["author"]["username"]), safe(name), link,
                   "Draft — verify creator permission, audio and prior posts"]
            seen.add(file["id"])


if __name__ == "__main__":
    guild, channel, date = sys.argv[1:]
    if not guild.isdecimal() or not channel.isdecimal():
        raise SystemExit("Expected a numeric channel ID")
    token = os.getenv("DISCORD_TOKEN") or (
        Path(__file__).resolve().parents[1] / "data/DISCORD_TOKEN.local.txt"
    ).read_text().strip()
    rows = list(calendar(history(channel, token), guild, channel, datetime.date.fromisoformat(date)))
    writer = csv.writer(sys.stdout)
    writer.writerow(["Date", "HST", "Creator", "File", "Discord", "Status"])
    writer.writerows(rows)
