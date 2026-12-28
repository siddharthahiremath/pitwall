"""Print image statistics for the training and development trackside shots only."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path

import cv2
import numpy as np

import photo_index
from train import HERE, dataset, director_digest, pixels


def measurements(rgb):
    """All values use the same 8-bit sRGB pixels seen by the small network."""
    f = rgb.astype(np.float32)
    r, g, b = cv2.split(f)
    y = f @ np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    return {
        "mean_luma": y.mean(),
        "luma_deviation": y.std(),
        "dark_fraction": (y < 20).mean(),
        "colourful_fraction": (f.max(axis=2) - f.min(axis=2) > 64).mean(),
        "green_fraction": ((g - r > 3) & (g - b > 8)).mean(),
        "detail": np.abs(y - cv2.GaussianBlur(y, (5, 5), 1.0)).mean(),
    }


def summary(rows):
    with ThreadPoolExecutor(max_workers=5) as pool:
        values = list(pool.map(lambda r: measurements(pixels(r)), rows))
    return dict(images=len(values), **{
        key: float(np.mean([v[key] for v in values], dtype=np.float64)) for key in values[0]
    })


def main(photos, before, after, legacy_photos=False):
    cv2.setNumThreads(1)
    index = json.loads((HERE / "manifest.json").read_text())
    if not legacy_photos:
        index = photo_index.review(index)
    a, b = [dataset(index, photos, p, "dev", "tv") for p in (before, after)]
    if director_digest(a) != director_digest(b):
        raise ValueError("Director selection changed")
    print(json.dumps({
        "photos": summary(r for r in a if not r.sim),
        "before": summary(r for r in a if r.sim),
        "after": summary(r for r in b if r.sim),
    }, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    photo_index.add_option(parser)
    for name in ("photos", "before", "after"):
        parser.add_argument(name, type=Path)
    main(**vars(parser.parse_args()))
