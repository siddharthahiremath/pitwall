"""Train a small binary classifier on whole race frames. Class 1 is Pitwall.

The default run never opens a test photograph or capture. The loaded tensor
contains pixels only. No filenames, metadata, labels or shot IDs enter the net.
"""
import argparse
from collections import Counter
from dataclasses import asdict, dataclass
import hashlib
from io import BytesIO
import json
from pathlib import Path

import cv2
import numpy as np
import torch
from torch import nn
from sklearn.metrics import roc_auc_score

import photo_index

HERE = Path(__file__).parent
WIDTH = 192
SEEDS = (13, 43, 71)
FINAL_SEEDS = (97, 127, 181, 227, 293)


@dataclass(frozen=True)
class Frame:
    key: str
    venue: str
    split: str
    sim: int
    path: Path
    shot: str = "photo"
    sha256: str = ""
    selection: tuple = ()


def director_digest(rows):
    """Match decisions in both train and evaluation even across separate runs."""
    decisions = [(r.key, r.shot, r.selection) for r in rows if r.sim]
    return hashlib.sha256(json.dumps(decisions, allow_nan=False).encode()).hexdigest()


def input_digest(rows):
    """Identify the exact input files, independent of local paths."""
    items = [(r.key, r.sha256) for r in rows]
    return hashlib.sha256(json.dumps(items).encode()).hexdigest()


def check_splits(rows):
    venues, keys = {}, set()
    for row in rows:
        if row.split not in ("train", "dev", "test"):
            raise ValueError(f"Bad split for {row.key}")
        if row.key in keys:
            raise ValueError(f"Duplicate example {row.key}")
        keys.add(row.key)
        if venues.setdefault((row.sim, row.venue), row.split) != row.split:
            raise ValueError(f"{row.venue} occurs on both sides of a split")


def check_manifest(index):
    """Check *all* partitions without opening held-out images or manifests."""
    seen, groups = set(), {}
    for key, fields in (("photos", ("track", "by", "race")), ("clips", ("track", "seed"))):
        for row in index[key]:
            split = row["split"]
            if split not in ("train", "dev", "test"):
                raise ValueError(f"Unknown split {split}")
            if key == "photos" and (source := photo_index.source_id(row)):
                if groups.setdefault(("flickr", source), split) != split:
                    raise ValueError(f"Overlap across splits for source photograph {source}")
            for field in fields:
                group = (key, field, row[field])
                if groups.setdefault(group, split) != split:
                    raise ValueError(f"Overlap across splits {group}")
            for field in ("id" if key == "photos" else "race", "sha256"):
                item = (key, field, row[field])
                if item in seen:
                    raise ValueError(f"Duplicate item {item}")
                seen.add(item)


def external_index(index, extra):
    """Substitute a second test set without changing a single training row."""
    combined = {}
    for key in ("photos", "clips"):
        if not extra[key] or any(r["split"] != "test" for r in extra[key]):
            raise ValueError("Only reserved examples belong in the external set")
        # Check disjoint circuits and photographers against *all* previous
        # partitions, including the original test, before replacing it.
        old = [{**r, "split": "train"} for r in index[key]]
        combined[key] = old + extra[key]
    check_manifest(index)
    check_manifest(combined)
    return {key: [r for r in index[key] if r["split"] != "test"] + extra[key] for key in combined}


def paint_grid(grid):
    if grid is None:
        return "stock"
    if not isinstance(grid, list) or len(grid) != 22 or not all(
        isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], int)
        and isinstance(pair[1], str) and pair[1] for pair in grid
    ):
        raise ValueError("Invalid exhibition grid")
    if len(dict(grid)) != 22 or set(Counter(team for _, team in grid).values()) != {2}:
        raise ValueError("Expected eleven exhibition pairs")
    return "gp"


def dataset(index, photos, captures, split, shots, *, grid=None, originals=None):
    # Use every scheduled image for the camera cohort, independent of the
    # image itself, driver, position, quality, speed or network prediction.
    check_manifest(index)
    examples = []
    for photo in index["photos"]:
        if photo["split"] not in ("train", split):
            continue
        key = str(photo["id"])
        path = photos / f"{key}.jpg"
        digest = photo["sha256"] if originals is None else originals.get(key)
        if not digest or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Photo checksum mismatch {path}")
        examples.append(Frame(key, photo["track"], photo["split"], 0, path,
                              "photo" if originals is None else "original", digest))
    for clip in index["clips"]:
        if clip["split"] not in ("train", split):
            continue
        folder = captures / clip["race"]
        meta = json.loads((folder / "frames.json").read_text())
        scheme = paint_grid(meta.get("grid"))
        if grid is None:
            grid = scheme
        if scheme != grid:
            raise ValueError(f"Unexpected paint grid {scheme} in {folder}, expected {grid}")
        h = meta["manifest"]
        for field in ("track", "chunk", "race"):
            if h[field] != clip[field]:
                raise ValueError(f"Mismatched {field} for {folder}")
        if h["trackId"] != f"gen-{clip['seed']}" or h["replay"] != clip["sha256"]:
            raise ValueError(f"Replay mismatch for {folder}")
        seed = int.from_bytes(hashlib.sha256(clip["race"].encode()).digest()[:4], "little")
        if h["seed"] != seed or h["epoch"] != 1717232400000 + seed % 25200000:
            raise ValueError(f"Unexpected capture seed or time of day for {folder}")
        if [h[k] for k in ("width", "height", "fps", "seconds", "every")] != [960, 540, 20, 55, 1]:
            raise ValueError(f"Nonstandard capture settings for {folder}")
        schedule = list(range(h["fps"], int(h["seconds"] * h["fps"])+1, round(h["every"] * h["fps"])))
        if [f["index"] for f in meta["frames"]] != schedule:
            raise ValueError(f"Incomplete capture {folder}")
        for f in meta["frames"]:
            if f["mode"] != "auto" or f["locked"] is not None or f["cars"] != 22 or f["driver"] is None:
                raise ValueError(f"Manual framing in {folder}")
            if f["file"] != f"{f['index']:05d}.png" or f["canvas"] != [960, 540] or f["scene"] != f["canvas"]:
                raise ValueError(f"Invalid canvas or frame name in {folder}")
            digest = f.get("sha256", "")
            if len(digest) != 64 or any(ch not in "0123456789abcdef" for ch in digest):
                raise ValueError(f"Missing or invalid frame checksum in {folder}")
            if shots == "tv" and f["shot"] != "tv":
                continue
            site = (f.get("site") or f["eye"])[::2] if f["shot"] == "tv" else None
            selection = (f["choice"], f["driver"], f["time"], f["target"], f["speed"], site)
            examples.append(Frame(clip["race"] + "/" + f["file"], clip["track"], clip["split"],
                                  1, folder / f["file"], f["shot"], digest, selection))
    check_splits(examples)
    return examples


def pixels(frame, width=WIDTH):
    """Fit the stills to the Director's native aspect. Never reframe the sim."""
    data = frame.path.read_bytes()
    if frame.sha256 and hashlib.sha256(data).hexdigest() != frame.sha256:
        raise ValueError(f"Frame checksum mismatch {frame.path}")
    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None:
        raise ValueError(f"Unreadable frame {frame.path}")
    h, w = image.shape[:2]
    if frame.sim and (w, h) != (960, 540):
        raise ValueError(f"Expected 960x540 canvas, got {w}x{h}")
    dh, dw = min(h, round(w*9/16)), min(w, round(h*16/9))
    y, x = (h - dh)//2, (w - dw)//2
    image = image[y:y+dh, x:x+dw]
    if not frame.sim and frame.shot == "original":
        # Control for the web thumbnail generator. Reduce the full-size
        # source to the Director's canvas by area alone, then process the
        # two 960x540 inputs identically. Never re-encode either as JPEG.
        image = cv2.resize(image, (960, 540), interpolation=cv2.INTER_AREA)
    return cv2.resize(image, (width, width*9//16), interpolation=cv2.INTER_AREA)[:, :, ::-1]


class Residual(nn.Module):
    """A pair of spatial convolutions at a fixed resolution."""

    def __init__(self, channels):
        super().__init__()
        self.path = nn.Sequential(
            nn.Conv2d(channels, channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(channels), nn.SiLU(),
            nn.Conv2d(channels, channels, 3, padding=1, bias=False),
            nn.BatchNorm2d(channels),
        )
        self.activation = nn.SiLU()

    def forward(self, x):
        return self.activation(x + self.path(x))


def network(scale=1, *, residual=False):
    # Independent depth check. Match the final output stride and the
    # number of training examples. Never reuse a trained feature extractor.
    if residual:
        if scale != 1:
            raise ValueError("The residual network has fixed channel counts")
        layers, prev = [], 3
        for n in (32, 64, 128, 192):
            layers.extend([nn.Conv2d(prev, n, 3, stride=2, padding=1, bias=False),
                           nn.BatchNorm2d(n), nn.SiLU(), Residual(n)])
            prev = n
        return nn.Sequential(*layers, nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Linear(prev, 1))
    # Global pooling keeps the parameter count independent of image size.
    layers = []
    prev = 3
    for i, ch in enumerate([8, 12, 16, 24]):
        n = scale*ch
        layers.extend([nn.Conv2d(prev, n, 5 if not i else 3, stride=2 if not i else 1,
                                 padding=2 if not i else 1, bias=False),
                       nn.BatchNorm2d(n), nn.SiLU()])
        if i:
            layers.append(nn.AvgPool2d(2))
        prev = n
    return nn.Sequential(*layers, nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Linear(prev, 1))


def restore_model(checkpoint, scale=1, *, residual=False):
    """Read numeric tensors only, with strict key and shape checks."""
    net = network(scale, residual=residual)
    with np.load(checkpoint, allow_pickle=False) as saved:
        net.load_state_dict({k: torch.from_numpy(v) for k, v in saved.items()})
    return net.eval()


def read_fit(directory, run, seed):
    """Read one fit and verify its identity before using it on new frames."""
    path = directory / f"seed-{seed}.npz"
    data = path.read_bytes()
    digest = hashlib.sha256(data).hexdigest()
    saved = next(item for item in run["seeds"] if item["seed"] == seed)
    # Allow older published models to be scored with predict.py.
    if saved.get("weights_sha256", digest) != digest:
        raise ValueError(f"Checkpoint checksum mismatch {path}")
    model = restore_model(BytesIO(data), run["scale"], residual=run.get("residual", False))
    return model, digest


def metrics(y, scores):
    y = np.asarray(y)
    scores = np.asarray(scores)
    tn = np.mean(scores[y == 0] < 0)
    tp = np.mean(scores[y == 1] >= 0)
    return {"balanced_accuracy": float((tp+tn)/2), "auc": float(roc_auc_score(y, scores)),
            "real_recall": float(tn), "sim_recall": float(tp)}


def batches(labels, rng, half=24):
    # Equal weight for both classes. Shuffle whole sets before repeating.
    sets = [np.where(labels == c)[0] for c in (0, 1)]
    if not all(len(v) for v in sets):
        raise ValueError("Both real and simulated images are required")
    n = int(np.ceil(max(map(len, sets))/half)) * half
    sides = [np.concatenate([rng.permutation(v) for _ in range((n+len(v)-1)//len(v))])[:n]
             for v in sets]
    return np.concatenate([v.reshape(-1, half) for v in sides], axis=1)


@torch.inference_mode()
def predict(model, x):
    model.eval()
    return torch.cat([model(b).flatten() for b in x.split(64)]).cpu().numpy()


def fit(x, labels, seed, epochs, scale=1, *, residual=False):
    rng = np.random.default_rng(seed)
    torch.manual_seed(seed)
    net = network(scale, residual=residual).to(x.device, memory_format=torch.channels_last)
    loss = nn.BCEWithLogitsLoss()
    opt = torch.optim.AdamW(net.parameters(), lr=0.003, weight_decay=0.01)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, epochs, eta_min=0.00015)
    targets = torch.tensor(labels, device=x.device, dtype=torch.float32)
    # Fixed budget, no stopping, threshold selection or checkpoint search
    # on either validation or test frames.
    for _ in range(epochs):
        for idx in torch.from_numpy(batches(labels, rng)).to(x.device):
            xb, yb = torch.index_select(x, 0, idx), torch.index_select(targets, 0, idx)
            opt.zero_grad(set_to_none=True)
            err = loss(net(xb).flatten(), yb)
            err.backward()
            opt.step()
        sched.step()
    return net


def load(rows, width, device):
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(max_workers=5) as pool:
        arr = np.stack(list(pool.map(lambda r: pixels(r, width), rows)))
    x = torch.from_numpy(arr).to(device=device, dtype=torch.float32).permute(0, 3, 1, 2)
    return (x/255 - 0.45)/0.25, np.array([r.sim for r in rows])


def check_references(prior, settings):
    if prior.get("photo_review") != settings.get("photo_review"):
        raise ValueError("Mismatched photo selections for saved weights")
    if prior.get("residual", False) != settings.get("residual", False):
        raise ValueError("Mismatched network architectures for saved weights")
    # Older runs all used the web thumbnails. Keep the distinction
    # symmetric even when restoring a run without a references key.
    if prior.get("references", "thumbnails") != settings.get("references", "thumbnails"):
        raise ValueError("Mismatched photo sources for saved weights")


def run(args):
    torch.set_num_threads(4)
    cv2.setNumThreads(1)
    if args.scale < 1 or args.width < 32 or args.width % 16 or args.epochs < 1:
        raise ValueError("Positive epochs and scale, and a width divisible by 16 (at least 32) required")
    if args.residual and args.scale != 1:
        raise ValueError("The residual network has fixed channel counts")
    index = json.loads(args.index.read_text())
    split, seeds = ("test", FINAL_SEEDS) if args.final else ("dev", SEEDS)
    if args.external:
        if not args.final:
            raise ValueError("The independent test set is only available with --final")
        extra = (HERE / "external.json").read_bytes()
        index = external_index(index, json.loads(extra))
    if not args.legacy_photos:
        # Validate the full input before a crop can conceal a split violation.
        check_manifest(index)
        index = photo_index.review(index)
    originals = json.loads((HERE / "originals.json").read_text()) if args.originals else None
    rows = dataset(index, args.photos, args.captures, split, args.shots, grid=args.grid,
                   originals=originals)
    train = [r for r in rows if r.split == "train"]
    val = [r for r in rows if r.split == split]
    if any(not a for a in (train, val)):
        raise ValueError("Need training and evaluation rows")
    args.out.mkdir(exist_ok=True, parents=True)
    stats = {k: Counter(f.shot for f in rows if f.split == k) for k in ("train", split)}
    settings = dict(width=args.width, scale=args.scale, epochs=args.epochs, split=split,
                    manifest_sha256=hashlib.sha256(args.index.read_bytes()).hexdigest(),
                    director_sha256=director_digest(rows), scenes=args.shots, counts=stats)
    if args.residual:
        settings["residual"] = True
    if args.originals:
        settings["references"] = "originals"
    if not args.legacy_photos:
        settings["photo_review"] = photo_index.REVIEW
    first = next(r for r in train if r.sim)
    grid = paint_grid(json.loads((first.path.parent / "frames.json").read_text()).get("grid"))
    source = args.external or args.fixed
    if source and source.resolve() == args.out.resolve():
        raise ValueError("Keep trained weights separate from evaluation scores")
    if args.external:
        prior = json.loads((args.external / "results.json").read_text())
        check_references(prior, settings)
        # A second test is a second evaluation of exactly the same models.
        # No adaptation, new seed, stopping criterion or retraining allowed.
        if (prior.get("fixed") or prior.get("external_sha256") or prior.get("grid", "stock") != grid
                or any(not s.get("weights_sha256") for s in prior["seeds"])
                or prior["training_sha256"] != input_digest(train)
                or any(prior.get(k) != settings[k] for k in settings if k not in ("director_sha256", "counts"))
                or [s["seed"] for s in prior["seeds"]] != list(seeds)):
            raise ValueError("Use the matching freshly trained final models and identical training inputs")
        settings["external_sha256"] = hashlib.sha256(extra).hexdigest()
    if args.fixed:
        prior = json.loads((args.fixed / "results.json").read_text())
        check_references(prior, settings)
        if prior.get("fixed") or prior.get("external_sha256") or any(prior.get(k) != v for k, v in settings.items()):
            raise ValueError("Train the baseline on the same scenes with the same settings")
        if [r.key for r in val] != [p["key"] for p in prior["predictions"]]:
            raise ValueError("Changed evaluation frames")
    print(args.device, args.shots, stats, flush=True)
    x, y = load(train, args.width, args.device)
    v, truth = load(val, args.width, args.device)
    details = []
    predictions = []
    for seed in seeds:
        if source:
            net, digest = read_fit(source, prior, seed)
            net = net.to(args.device)
        else:
            net = fit(x, y, seed, args.epochs, args.scale, residual=args.residual)
            path = args.out / f"seed-{seed}.npz"
            np.savez(path, **{k: t.cpu().numpy() for k, t in net.state_dict().items()})
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
        train_scores = predict(net, x)
        scores = predict(net, v)
        run_stats = dict(seed=seed, weights_sha256=digest, train=metrics(y, train_scores),
                         evaluation=metrics(truth, scores))
        details.append(run_stats)
        predictions.append(scores)
        print(seed, "train", round(run_stats["train"]["balanced_accuracy"], 3),
              *[f"{k} {s:.4f}" for k, s in run_stats["evaluation"].items()], flush=True)
    summary = {k: float(np.mean([s["evaluation"][k] for s in details])) for k in details[0]["evaluation"]}
    nparams = sum(p.numel() for p in net.parameters())
    out = dict(parameters=nparams, **settings, grid=grid, fixed=bool(args.fixed), seeds=details, mean=summary,
               training_sha256=prior["training_sha256"] if args.fixed else input_digest(train),
               evaluation_sha256=input_digest(val))
    for i, row in enumerate(val):
        rec = asdict(row)
        rec.pop("path")
        out.setdefault("predictions", []).append({**rec, "logits": [float(p[i]) for p in predictions]})
    (args.out / "results.json").write_text(json.dumps(out, indent=2, allow_nan=False) + "\n")
    print(nparams, "parameters", {k: round(v, 4) for k, v in summary.items()}, flush=True)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--index", type=Path, default=HERE / "manifest.json")
    photo_index.add_option(p)
    p.add_argument("--photos", type=Path, required=True)
    p.add_argument("--originals", action="store_true",
                   help="Use the camera-source control with --photos pointing to masters/")
    p.add_argument("--captures", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--device", default="cpu", choices=("cpu", "mps", "cuda"))
    p.add_argument("--shots", choices=("tv", "all"), default="tv")
    p.add_argument("--width", type=int, default=WIDTH)
    p.add_argument("--scale", type=int, default=1)
    p.add_argument("--residual", action="store_true", help="Use the 12-convolution depth check with fixed channels")
    p.add_argument("--epochs", type=int, default=28)
    p.add_argument("--grid", choices=("stock", "gp"), help="Require this paint scheme across all races")
    source = p.add_mutually_exclusive_group()
    source.add_argument("--fixed", type=Path, help="For a transfer check only, reuse weights from a baseline directory")
    source.add_argument("--external", type=Path, metavar="FINAL_MODEL",
                        help="Score identical final weights on the second independent holdout")
    p.add_argument("--final", action="store_true", help="Evaluate the reserved circuits with fresh seeds")
    run(p.parse_args())
