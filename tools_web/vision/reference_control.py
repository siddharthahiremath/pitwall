"""Can a fresh classifier separate web thumbnails from the same real photos?

Both versions of a picture always belong to one split. The source labels
never refer to simulations. No test images or Director captures are read.
"""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
import torch

import photo_index
from train import HERE, SEEDS, dataset, fit, input_digest, load, metrics, predict


def inputs(directory, legacy_photos=False):
    index = json.loads((HERE / "manifest.json").read_text())
    if not legacy_photos:
        index = photo_index.review(index)
    index["clips"] = []
    hashes = json.loads((HERE / "originals.json").read_text())
    uploads = dataset(index, directory / "masters", None, "dev", "tv", originals=hashes)
    thumbs = dataset(index, directory / "photos", None, "dev", "tv")
    if [(f.key, f.split) for f in uploads] != [(f.key, f.split) for f in thumbs]:
        raise ValueError("Unpaired reference set")
    return uploads, thumbs


def pairs(rows, split, width, device):
    batch = [r for r in rows if r.split == split]
    x, sim = load(batch, width, device)
    if sim.any():
        raise ValueError("The reference control accepts real photographs only")
    return x, np.array([int(r.shot == "photo") for r in batch])


def experiment(directory, out, device, scales, residual=False, legacy_photos=False):
    torch.set_num_threads(4)
    cv2.setNumThreads(1)
    originals, thumbs = inputs(directory, legacy_photos)
    rows = originals + thumbs
    report = dict(uploads_sha256=input_digest(originals), thumbnails_sha256=input_digest(thumbs),
                  train_pairs=sum(r.split == "train" for r in originals),
                  dev_pairs=sum(r.split == "dev" for r in originals), epochs=28, runs=[])
    if not legacy_photos:
        report["photo_review"] = photo_index.REVIEW
    if residual:
        report["residual"] = True
    for width in (192, 384):
        x, y = pairs(rows, "train", width, device)
        v, truth = pairs(rows, "dev", width, device)
        for scale in scales:
            runs = []
            for seed in SEEDS:
                net = fit(x, y, seed, report["epochs"], scale, residual=residual)
                scores = predict(net, v)
                result = metrics(truth, scores)
                result["upload_recall"] = result.pop("real_recall")
                result["thumbnail_recall"] = result.pop("sim_recall")
                result["pair_order"] = float(np.mean(scores[truth == 1] > scores[truth == 0]))
                runs.append(dict(seed=seed, evaluation=result))
            mean = {key: float(np.mean([r["evaluation"][key] for r in runs])) for key in result}
            report["runs"].append(dict(width=width, scale=scale, parameters=sum(p.numel() for p in net.parameters()),
                                       seeds=runs, mean=mean))
            print(width, scale, {k: round(a, 4) for k, a in mean.items()}, flush=True)
    out.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=Path)
    photo_index.add_option(parser)
    parser.add_argument("out", type=Path)
    parser.add_argument("--scales", type=int, nargs="+", default=[1])
    parser.add_argument("--residual", action="store_true")
    parser.add_argument("--device", default="cpu", choices=("cpu", "mps", "cuda"))
    experiment(**vars(parser.parse_args()))
