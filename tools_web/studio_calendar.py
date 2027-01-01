"""Export confirmed Studio releases as an iCalendar file.

Pipe a private JSON list of {video_id, title, time, status} records into
python3 tools_web/studio_calendar.py > releases.ics. Times need an explicit
offset. The same video keeps its event UID if its release moves.
"""
from datetime import datetime, timezone
import json
import re
import sys


def _utc(value):
    if value.utcoffset() is None:
        raise ValueError("A timezone is required")
    return value.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _line(value):
    """Keep each physical line within 75 octets, including the continuation space."""
    buf = bytearray()
    for char in value:
        chunk = char.encode("utf-8")
        if len(buf) + len(chunk) > 75:
            yield bytes(buf)
            buf = bytearray(b" ")
        buf.extend(chunk)
    yield bytes(buf)


def calendar(releases, now):
    stamp = _utc(now)
    events = {}
    for release in releases:
        video = release["video_id"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{11}", video) or video in events:
            raise ValueError("Expected a unique Studio video ID")
        if release["status"] not in ("scheduled", "public"):
            raise ValueError("Expected a confirmed Studio release")
        start = _utc(datetime.fromisoformat(release["time"].replace("Z", "+00:00")))
        title = " ".join(release["title"].splitlines()).strip()
        if not title:
            raise ValueError("Expected a video title")
        events[video] = start, re.sub(r"([\\,;])", r"\\\1", title)
    if not events:
        raise ValueError("No releases")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Pitwall//Studio releases//EN"]
    for video, (start, title) in sorted(events.items(), key=lambda item: item[1]):
        lines.extend([
            "BEGIN:VEVENT", f"UID:{video}@youtube.com", f"DTSTAMP:{stamp}",
            f"DTSTART:{start}", "DURATION:PT5M", f"SUMMARY:{title}",
            f"URL:https://youtu.be/{video}", "STATUS:CONFIRMED", "TRANSP:TRANSPARENT",
            "END:VEVENT",
        ])
    lines.append("END:VCALENDAR")
    return b"".join(part + b"\r\n" for line in lines for part in _line(line))


if __name__ == "__main__":
    sys.stdout.buffer.write(calendar(json.load(sys.stdin), datetime.now(timezone.utc)))
