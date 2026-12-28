"""Prepare a Discord poll, optionally with confirmed YouTube Studio releases.

For a standalone vote, omit "releases" and include the context in "intro".
An explicit schedule must have at least one confirmed release.

Read a private JSON file via stdin. Review stdout before submitting it to the
bot's channel. This formatter does not contact Discord or YouTube.
"""
from datetime import datetime
import json
import re
import sys


def payload(question, choices, intro, duration=120, *, releases=None):
    """Format dates in the viewer's timezone and suppress mentions and previews."""
    if not 2 <= len(choices) <= 10 or len(set(choices)) != len(choices):
        raise ValueError("Use 2–10 distinct poll choices")
    if not 1 <= duration <= 768 or not 1 <= len(question.strip()) <= 300:
        raise ValueError("Check poll question and duration in hours")
    if any(not 1 <= len(choice.strip()) <= 55 for choice in choices):
        raise ValueError("Check poll choice lengths")
    content = intro.strip()
    if releases is not None:
        content += "\n\n" + schedule(releases)
    if not content.strip() or len(content) > 2000:
        raise ValueError("Provide poll context within Discord's message limit")
    return {
        "content": content,
        "allowed_mentions": {"parse": []},
        "flags": 4,
        "poll": {
            "question": {"text": question},
            "answers": [{"poll_media": {"text": choice}} for choice in choices],
            "duration": duration,
            "allow_multiselect": False,
        },
    }


def schedule(releases):
    items = []
    seen = set()
    for release in releases:
        if release["status"] not in ("scheduled", "public"):
            raise ValueError("Only include confirmed releases")
        when = datetime.fromisoformat(release["time"].replace("Z", "+00:00"))
        if when.utcoffset() is None:
            raise ValueError("Include the UTC offset in every release time")
        video = release["video_id"]
        if not re.fullmatch(r"[a-zA-Z0-9_-]{11}", video) or video in seen:
            raise ValueError("Expected a unique YouTube video ID")
        seen.add(video)
        title = release["title"].strip()
        if not title or re.search(r"[\[\]\n\r]", title):
            raise ValueError("Use a single line of plain text for each link")
        timestamp = int(when.timestamp())
        items.append((timestamp, f"<t:{timestamp}:f> · [{title}](https://youtu.be/{video})"))
    if not items:
        raise ValueError("Expected a nonempty schedule")
    return "\n".join(line for _, line in sorted(items))


if __name__ == "__main__":
    print(json.dumps(payload(**json.load(sys.stdin)), ensure_ascii=False, indent=2))
