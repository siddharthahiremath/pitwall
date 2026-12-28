"""Restore exactly the benchmark inputs outside the game's static directory."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import time

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

import photo_index

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from bake_pit_replay import STATIC, extract


def restore(path, record, source):
    # Do not silently substitute a newer upload, transcode, missing shot
    # or changed race. Comparisons need exactly the same inputs.
    data = path.read_bytes() if path.is_file() else source()
    if hashlib.sha256(data).hexdigest() != record["sha256"]:
        raise ValueError(f"Input has changed or is incomplete at {path}")
    if not path.is_file():
        path.write_bytes(data)


def replay(record, read):
    track = json.loads(read("track"))
    events = json.loads(read("events"))["events"]
    clip = extract(track, events, read(record["chunk"]), dry=True, race=record["race"],
                   number=record["chunk"], duration=None)
    return json.dumps(clip, separators=(",", ":")).encode()


def original_url(path):
    stem = "/wikipedia/commons/thumb/"
    if not path.startswith(stem) or len(path[len(stem):].split("/")) != 4:
        raise ValueError("Unexpected Commons thumbnail path")
    return "https://upload.wikimedia.org" + path.replace("/thumb/", "/", 1).rsplit("/", 1)[0]


def main(directory, test, external=False, originals=False, legacy_photos=False):
    directory = directory.resolve()
    if directory.is_relative_to(STATIC):
        raise ValueError("Keep training data outside static/")
    index = json.loads((HERE / ("external.json" if external else "manifest.json")).read_text())
    if not legacy_photos:
        index = photo_index.review(index)
    api = re.search(r'window.PITWALL_API\s*=\s*"([^"]+)"', (STATIC / "config.js").read_text())[1]
    session = requests.Session()
    session.headers["User-Agent"] = "PitwallGraphicsBench/1.0 (https://github.com/siddharthahiremath/pitwall)"
    session.mount("https://", HTTPAdapter(max_retries=Retry(
        total=4, backoff_factor=2, status_forcelist=(429, 500, 502, 503, 504))))

    def get(url):
        time.sleep(0.55)
        response = session.get(url, timeout=45)
        response.raise_for_status()
        return response.content

    hashes = json.loads((HERE / "originals.json").read_text()) if originals else None
    photos = directory / ("masters" if originals else "photos")
    clips = directory / "clips"
    photos.mkdir(exist_ok=True, parents=True)
    clips.mkdir(exist_ok=True, parents=True)
    for record in index["clips"]:
        if (record["split"] == "test") != (test or external):
            continue
        race = record["race"]
        base = f"{api}/api/replay/{race}/"
        restore(clips / f"{race}.json", record, lambda: replay(record, lambda n: get(base + str(n))))
        print(clips / f"{race}.json", flush=True)
    for record in index["photos"]:
        if (record["split"] == "test") != (test or external):
            continue
        if originals:
            url = original_url(record["path"])
            record = {**record, "sha256": hashes[str(record["id"])]}
        else:
            url = "https://thumb.wikimedia.org" + record["path"]
        restore(photos / f"{record['id']}.jpg", record, lambda: get(url))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    photo_index.add_option(parser)
    parser.add_argument("--originals", action="store_true",
                        help="Restore full-size uploads instead of web thumbnails")
    reserved = parser.add_mutually_exclusive_group()
    reserved.add_argument("--test", action="store_true", help="Restore only the original reserved inputs")
    reserved.add_argument("--external", action="store_true", help="Restore only the independent second holdout")
    args = parser.parse_args()
    main(**vars(args))
