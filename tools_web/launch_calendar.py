"""Read Discord launch attachments into a private draft CSV. No publishing.

Run with python3 tools_web/launch_calendar.py GUILD CHANNEL YYYY-MM-DD > ~/Downloads/launches.csv
For new replies, pass --after MESSAGE_ID and the next open date. Repeat
--include-channel CHANNEL to merge related channels in posting order.
"""
import argparse
import csv
import datetime
import json
import os
from pathlib import Path
import sys
import time
import urllib.request
from urllib.error import HTTPError


def history(channel, token, after=0):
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
        for message in page:
            if int(message["id"]) <= after:
                return
            yield message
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
            source = message.get("channel_id", channel)
            link = f"https://discord.com/channels/{guild}/{source}/{message['id']}"
            yield [start + datetime.timedelta(days=len(seen)), "14:00",
                   safe(message["author"]["username"]), safe(name), link,
                   "Draft — verify creator permission, audio and prior posts"]
            seen.add(file["id"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("guild")
    parser.add_argument("channel")
    parser.add_argument("date", type=datetime.date.fromisoformat)
    parser.add_argument("--include-channel", action="append", default=[])
    parser.add_argument("--after", type=int, default=0, help="Exclude messages through this Discord ID")
    args = parser.parse_args()
    channels = list(dict.fromkeys([args.channel, *args.include_channel]))
    if not all(value.isdecimal() for value in [args.guild, *channels]) or args.after < 0:
        parser.error("Expected numeric Discord IDs")
    token = os.getenv("DISCORD_TOKEN") or (
        Path(__file__).resolve().parents[1] / "data/DISCORD_TOKEN.local.txt"
    ).read_text().strip()
    messages = (msg for channel in channels for msg in history(channel, token, args.after))
    rows = list(calendar(messages, args.guild, args.channel, args.date))
    writer = csv.writer(sys.stdout)
    writer.writerow(["Date", "HST", "Creator", "File", "Discord", "Status"])
    writer.writerows(rows)
