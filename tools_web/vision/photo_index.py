"""Resolve Commons crops to their source exposure before loading any pixels."""
import re


REVIEW = "race-day-v2"
# A parade of miniature cars during the 2026 British GP weekend.
PARADE = 198665136


def source_id(row):
    # These Commons titles retain the numeric Flickr photo ID when a
    # contributor uploads another crop under a new Commons page ID.
    match = re.search(r"\((\d{9,12})\)(?: \((?:cropped|2)\))?\.jpe?g$", row.get("title", ""), re.I)
    return match[1] if match else None


def review(index):
    """Keep the earliest page per exposure, preserving manifest order and clips."""
    originals = {}
    for row in index["photos"]:
        key = source_id(row)
        if not key:
            continue
        first = originals.setdefault(key, row)
        if any(row[field] != first[field] for field in ("split", "race", "by")):
            raise ValueError(f"Conflicting source photograph {key}")
        if row["id"] < first["id"]:
            originals[key] = row
    keep = {row["id"] for row in originals.values()}
    photos = [r for r in index["photos"]
              if r["id"] != PARADE and (not source_id(r) or r["id"] in keep)]
    return {**index, "photos": photos}


def add_option(parser):
    parser.add_argument("--legacy-photos", action="store_true",
                        help="Restore the original photo rows only to reproduce historical scores")
