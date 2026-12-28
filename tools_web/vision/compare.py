"""Paired comparison of two runs on the same held-out venues.

Draw circuits with replacement within each class, keeping all frames of a
drawn circuit together. The intervals describe variation across venues
conditional on training data and seeds. With few venues they are indicative.
"""
import argparse
import json
from pathlib import Path

import numpy as np


def circuit_weights(groups, count, rng):
    """One unweighted estimate, followed by count bootstrap replicates."""
    venues, index = np.unique(groups, return_inverse=True)
    n = len(venues)
    if n < 2:
        raise ValueError("Need at least two circuits per class")
    draws = rng.multinomial(n, np.full(n, 1/n), size=count)
    weights = np.vstack((np.ones(n), draws))[:, index]
    return weights / weights.sum(axis=1, keepdims=True)


def estimates(rows, photo, sim):
    # Average metrics over independent fits. Never average predictions
    # before taking a threshold. Tied positive/negative pairs count as 1/2.
    real, fake = (np.array([r["logits"] for r in rows if r["sim"] == label])
                  for label in (0, 1))
    if not np.isfinite(real).all() or not np.isfinite(fake).all():
        raise ValueError("Non-finite logits")
    tn = photo @ (real < 0).mean(axis=1)
    tp = sim @ (fake >= 0).mean(axis=1)
    diff = real[:, None, :] - fake[None, :, :]
    pairs = ((diff < 0) + 0.5*(diff == 0)).mean(axis=2)
    auc = ((photo @ pairs)*sim).sum(axis=1)
    return dict(balanced_accuracy=(tp+tn)/2, auc=auc, real_recall=tn, sim_recall=tp)


def interval(values):
    bounds = np.quantile(values[1:], [0.025, 0.975]).clip(-1, 1)
    return dict(mean=float(np.clip(values[0], -1, 1)), circuit_95=bounds.tolist())


def compare(before, after, samples=4000):
    if before.get("photo_review") != after.get("photo_review"):
        raise ValueError("Incompatible photo selections")
    if before.get("residual", False) != after.get("residual", False):
        raise ValueError("Incompatible network architectures")
    for key in ("manifest_sha256", "director_sha256", "split", "parameters", "width", "scale",
                "scenes", "epochs", "counts"):
        if before[key] != after[key]:
            raise ValueError(f"Incompatible runs: {key}")
    seeds = [seed["seed"] for seed in before["seeds"]]
    rows = before["predictions"]
    if not seeds or seeds != [s["seed"] for s in after["seeds"]]:
        raise ValueError("Different training seeds")
    if not rows or len(rows) != len(after["predictions"]):
        raise ValueError("Different number of examples")
    if len({r["key"] for r in rows}) != len(rows):
        raise ValueError("Duplicate examples")
    for a, b in zip(rows, after["predictions"]):
        if any(a[k] != b[k] for k in ("key", "venue", "sim", "shot", "split")):
            raise ValueError("Different evaluation frames")
        if not a["sim"] and a["sha256"] != b["sha256"]:
            raise ValueError("Reference photograph changed")
        if a["selection"] != b["selection"]:
            raise ValueError("Director selection changed")
        if a["split"] != before["split"] or a["sim"] not in (0, 1):
            raise ValueError("Invalid evaluation sample")
        if len(a["logits"]) != len(seeds) or len(b["logits"]) != len(seeds):
            raise ValueError("Incomplete model output")

    rng = np.random.default_rng(727)
    groups = [[r["venue"] for r in rows if r["sim"] == label] for label in (0, 1)]
    weights = [circuit_weights(v, samples, rng) for v in groups]
    old, new = (estimates(run["predictions"], *weights) for run in (before, after))
    metrics = {k: dict(before=interval(old[k]), after=interval(new[k]), delta=interval(new[k]-old[k]))
               for k in old}
    return dict(split=before["split"], scenes=before["scenes"], seeds=seeds,
                counts=before["counts"], circuits=dict(real=len(set(groups[0])), sim=len(set(groups[1]))),
                resamples=samples, metrics=metrics)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("before", type=Path, help="Baseline results.json")
    parser.add_argument("after", type=Path, help="Candidate results.json")
    args = parser.parse_args()
    comparison = compare(json.loads(args.before.read_text()), json.loads(args.after.read_text()))
    print(json.dumps(comparison, indent=2, allow_nan=False))
