"""Offline DINOv2 distances for matched HUD-free views. Requires torch, Pillow
and numpy. Supply a trusted local DINOv2 checkout and ViT-L/14 weights.
No models are downloaded. Match lighting, camera and framing before comparing.
Scene content and livery can dominate both measures. They are diagnostics.
"""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image
import torch
from torch.nn import functional as F


def encode(model, path, device):
    with Image.open(path) as frame:
        if abs(frame.width/frame.height - 16/9) > 0.05:
            raise ValueError(f"Use a 16:9 crop for {path}")
        frame = frame.convert("RGB").resize((448, 252), Image.Resampling.LANCZOS)
        x = torch.from_numpy(np.array(frame)).permute(2, 0, 1).float()/255
    x = (x - torch.tensor([0.485, 0.456, 0.406])[:, None, None])
    x /= torch.tensor([0.229, 0.224, 0.225])[:, None, None]
    features = model.forward_features(x[None].to(device))
    cls = features["x_norm_clstoken"][0].float().cpu()
    patches = features["x_norm_patchtokens"][0].float().cpu()
    # Pool patches into six screen regions to retain the location of the
    # track, sky, halo and wings without needing pixel-level registration.
    regions = patches.reshape(3, 6, 2, 16, -1).mean(dim=(1, 3)).flatten(0, 1)
    return F.normalize(torch.cat([cls[None], regions]), dim=1)


def distances(a, b):
    d = 1 - (a*b).sum(dim=1)
    return [float(d[0]), float(d[1:].mean())]


@torch.inference_mode()
def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("shots", nargs="+", type=Path)
    p.add_argument("--reference", nargs="+", type=Path, required=True)
    p.add_argument("--repo", type=Path, required=True)
    p.add_argument("--weights", type=Path, required=True)
    p.add_argument("--device", default="cpu")
    args = p.parse_args()
    model = torch.hub.load(str(args.repo), "dinov2_vitl14", source="local", pretrained=False)
    model.load_state_dict(torch.load(args.weights, map_location="cpu", weights_only=True))
    model.eval().to(args.device)
    refs = [encode(model, path, args.device) for path in args.reference]
    shots = {}
    for path in args.shots:
        f = encode(model, path, args.device)
        shots[str(path)] = np.median([distances(f, r) for r in refs], axis=0).tolist()
    pairs = [distances(a, b) for i, a in enumerate(refs) for b in refs[:i]]
    print(json.dumps({
        "median_cosine_distance": ["global", "mean_of_six_regions"],
        "between_references": np.median(pairs, axis=0).tolist() if pairs else None,
        "shots_against_references": shots,
    }, indent=2))


if __name__ == "__main__":
    main()
