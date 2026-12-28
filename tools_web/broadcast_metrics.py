"""Compare like-for-like stills and sequences, without a ground-truth score.

Install numpy and opencv-python-headless in a local environment. A clip is a
directory of sequential camera frames, one shot per directory. Use matching
aspect ratios, shot types and frame rates, with overlays removed or cropped.
Do not mix wet and dry references. The small trim search uses a coarse sample
of pixel colours only. Inspect the result in motion before using any trim.
"""
import argparse
import itertools
import json
from pathlib import Path

import cv2
import numpy as np

LEVELS = (1, 10, 25, 50, 75, 90, 99)
LUMA = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)


def frames(source, width, crop, depth=False):
    paths = [source] if source.is_file() else sorted(
        p for p in source.iterdir() if p.suffix.lower() in {".jpg", ".png", ".webp"})
    if not paths:
        raise ValueError(f"No frames in {source}")
    for p in paths:
        raw = cv2.imread(str(p))
        if raw is None:
            raise ValueError(f"Could not decode {p}")
        packed = None
        if depth:
            file = p.parent / "depth" / (p.stem+".png")
            packed = cv2.imread(str(file))
            if packed is None:
                raise ValueError(f"Capture {p} with --depth before measuring")
        h, w = raw.shape[:2]
        if crop:
            x0, y0, x1, y1 = crop
            raw = raw[round(y0*h):round(y1*h), round(x0*w):round(x1*w)]
            if depth:
                dh, dw = packed.shape[:2]
                packed = packed[round(y0*dh):round(y1*dh), round(x0*dw):round(x1*dw)]
            h, w = raw.shape[:2]
        image = cv2.resize(raw, (width, round(width*h/w)), interpolation=cv2.INTER_AREA)
        if depth:
            packed = cv2.resize(packed, image.shape[1::-1], interpolation=cv2.INTER_NEAREST_EXACT)
        yield image[:, :, ::-1].astype(np.float32) / 255.0, packed


def quantiles(values):
    return np.percentile(values, LEVELS)


def range_features(rgb, packed):
    """Local RMS by optical depth. Ignore sky and exclude masks' silhouettes."""
    blue, green, red = cv2.split(packed)
    depth = ((red.astype(np.float32)*256 + green) / 1024)**2
    luma = rgb @ LUMA
    residual = luma - cv2.GaussianBlur(luma, (9, 9), 1.8)
    vehicle = blue > 127
    steps = (0, 5, 35, 120, 500, 4095)
    masks = {"vehicle": vehicle}
    for near, far in zip(steps, steps[1:]):
        masks[f"{near}-{far}m"] = (~vehicle) & (depth > near) & (depth <= far)
    result = {}
    for key, mask in masks.items():
        inside = cv2.erode(mask.astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
        if inside.sum() >= 96:
            result["depth_"+key] = [float(mask.mean()), float(luma[inside].mean()),
                                    float(np.sqrt(np.mean(residual[inside]**2)))]
    return result


def features(rgb):
    """All images are measured at the same presentation size, in display space."""
    y = rgb @ LUMA
    h, w = y.shape
    window = np.outer(np.hanning(h), np.hanning(w))
    spec = abs(np.fft.rfft2(window*(y-y.mean())))**2
    radius = np.hypot(np.fft.fftfreq(h)[:, None], np.fft.rfftfreq(w))
    bands = np.histogram(radius, bins=[0.01, 0.04, 0.12, 0.25, 0.5], weights=spec)[0]
    lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB)
    dx = cv2.Sobel(y, cv2.CV_32F, 1, 0, scale=0.125)
    dy = cv2.Sobel(y, cv2.CV_32F, 0, 1, scale=0.125)
    magnitude = np.hypot(dx, dy)
    # The three screen regions are composition proxies. Use explicit depth
    # planes for rendered frames when measuring actual atmospheric falloff.
    return {
        "luma": quantiles(y), "clipped": [(y < 0.025).mean(), (rgb.max(2) > 0.985).mean()],
        "chroma": quantiles(np.hypot(lab[:, :, 1], lab[:, :, 2])),
        "balance": np.median(lab[:, :, 1:], axis=(0, 1)),
        "power": bands / max(float(bands.sum()), 1e-10),
        "edges": [(magnitude > t).mean() for t in (0.02, 0.06, 0.15)],
        "zone_contrast": [band.std() for band in np.array_split(y, 3)],
        "detail": [(np.abs(y-cv2.GaussianBlur(y, (0, 0), s))).mean() for s in (0.8, 2, 6, 20)],
    }


def measure(source, width, crop, fps, depth=False):
    metrics, motion, samples = [], [], []
    previous = None
    for rgb, packed in frames(source, width, crop, depth):
        metrics.append(features(rgb))
        if depth:
            metrics[-1].update(range_features(rgb, packed))
        samples.append(rgb[::9, ::9].reshape(-1, 3))
        gray = np.uint8((rgb @ LUMA)*255)
        if previous is not None:
            if gray.shape != previous.shape:
                raise ValueError("Mismatched clip dimensions")
            flow = cv2.calcOpticalFlowFarneback(previous, gray, None, 0.5, 4, 21, 4, 7, 1.5, 0)
            speeds = np.linalg.norm(flow, axis=2) * (fps/width)
            motion.append([np.median(speeds), np.percentile(speeds, 90),
                           np.median(speeds[:, width//3:2*width//3])])
        previous = gray
    keys = set.union(*(set(f) for f in metrics))
    result = {k: np.median([f[k] for f in metrics if k in f], axis=0) for k in keys}
    if motion:
        result["widths_per_second"] = np.median(motion, axis=0)
    return result, np.concatenate(samples)


def trim_search(sample, reference):
    """A bounded toe, midtone contrast and saturation search in display space.

    Match a group of shots. Limit the extremes to avoid spending highlight
    headroom or obscuring the texture in dark carbon on a different circuit.
    """
    rgb = sample[::max(1, len(sample)//10000)]
    y = (rgb @ LUMA)[:, None]
    target = np.concatenate([quantiles(reference @ LUMA), quantiles(np.ptp(reference, axis=1))])

    def smooth(a, b):
        t = np.clip((y-a)/(b-a), 0, 1)
        return t*t*(3-2*t)

    toe = 1-smooth(0.02, 0.20)
    mid = smooth(0.076, 0.305)*(1-smooth(0.54, 0.88))

    def loss(trim):
        lift, bend, pivot, sat = trim
        delta = lift*toe + bend*mid*(2*smooth(pivot-0.18, pivot+0.18)-1)
        graded = np.clip(y + delta + sat*(rgb-y), 0, 1)
        values = np.concatenate([quantiles(graded @ LUMA), quantiles(np.ptp(graded, axis=1))])
        return float(np.mean(np.abs(target-values)) + 0.04*lift + 0.03*abs(sat-1) + 0.032*bend)

    cases = itertools.product([0, 0.01, 0.02, 0.03], np.linspace(0, 0.096, 9),
                              np.linspace(0.32, 0.48, 9), np.linspace(0.78, 1.02, 7))
    best = min(cases, key=loss)
    return {"lift_bend_pivot_saturation": best, "before_loss": loss((0, 0, 0.4, 1)), "after_loss": loss(best)}


def analyse(paths, args, depth=False):
    results = [measure(p, args.width, args.crop, args.fps, depth) for p in paths]
    common = set.intersection(*(set(row) for row, _ in results))
    # Weight each shot equally regardless of its duration.
    profile = {k: np.median([row[k] for row, _ in results], axis=0) for k in sorted(common)}
    return profile, np.concatenate([s[np.linspace(0, len(s)-1, 4096, dtype=int)] for _, s in results])


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("shots", nargs="+", type=Path)
    p.add_argument("--reference", nargs="+", type=Path)
    p.add_argument("--width", type=int, default=592)
    p.add_argument("--fps", type=float, default=30)
    p.add_argument("--crop", type=float, nargs=4, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"))
    p.add_argument("--fit", action="store_true")
    p.add_argument("--depth", action="store_true", help="Read depth/*.png for rendered shots only")
    args = p.parse_args()
    if args.crop:
        a, b, c, d = args.crop
        if not (0 <= a < c <= 1 and 0 <= b < d <= 1):
            p.error("crop coordinates must be ordered fractions")
    if args.width < 32 or args.fps <= 0 or (args.fit and not args.reference):
        p.error("use width >= 32, positive fps and --reference with --fit")
    candidate, rgb = analyse(args.shots, args, args.depth)
    result = {"percentiles": LEVELS, "measured": candidate}
    if args.depth:
        result["depth_values"] = ["frame_fraction", "mean_luma", "local_rms"]
    if args.reference:
        ref, reference = analyse(args.reference, args)
        result["reference"] = ref
        result["mean_absolute_error"] = {k: float(np.mean(np.abs(v-ref[k]))) for k,v in candidate.items() if k in ref}
        if args.fit:
            result["suggested_trim"] = trim_search(rgb, reference)
    print(json.dumps(result, default=lambda x: np.asarray(x).round(6).tolist(), indent=2))


if __name__ == "__main__":
    main()
