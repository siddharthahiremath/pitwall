"""Score full Director captures or race photographs with saved checkpoints."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch

from train import Frame, load, predict, restore_model


def classify(directory, files, photos=False):
    info = json.loads((directory / "results.json").read_text())
    if info["fixed"]:
        raise ValueError("For a transfer evaluation use the original training directory")
    # Keep the same per-seed decisions as the benchmark. Only the image
    # preprocessing differs for uncropped photographs and Director frames.
    seeds = [row["seed"] for row in info["seeds"]]
    if not seeds or any(type(seed) is not int for seed in seeds):
        raise ValueError("Expected numeric checkpoint seeds")
    models = [restore_model(directory / f"seed-{seed}.npz", info["scale"], residual=info.get("residual", False))
              for seed in seeds]
    for first in range(0, len(files), 32):
        source = "original" if photos and info.get("references") == "originals" else "photo"
        rows = [Frame(str(p), "", "", int(not photos), p, source) for p in files[first:first+32]]
        x, _ = load(rows, info["width"], "cpu")
        scores = np.stack([predict(net, x) for net in models], axis=1)
        for row, logits in zip(rows, scores):
            if not np.isfinite(logits).all():
                raise ValueError(f"Non-finite score for {row.path}")
            yield dict(file=row.key, sim_votes=int((logits >= 0).sum()), models=len(seeds),
                       logits=dict(zip(seeds, logits.tolist())))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("models", type=Path, help="Training directory with results.json and seed-*.npz")
    parser.add_argument("images", type=Path, nargs="+")
    parser.add_argument("--photos", action="store_true",
                        help="Apply the real-photo centre fit instead of requiring a 960x540 canvas")
    args = parser.parse_args()
    torch.set_num_threads(4)
    cv2.setNumThreads(1)
    for result in classify(args.models, args.images, args.photos):
        print(json.dumps(result, allow_nan=False))
