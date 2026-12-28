"""Rebuild the curved front wing endplates before fitting the suspension links.

The painted element is a separate primitive. Keep both blade attachment faces,
the skid and the outboard turning vane at their existing stations in metres.
"""
import argparse
from pathlib import Path

import numpy as np

from shape_nova_foils import validate_closed
from shape_nova_tail import Surface, rewrite_body, update


# Longitudinal station, skid and crown. Keep the rolled leading edge visible
# even when a lower detail car is approaching a Director cut.
PROFILE = (
    (2.120, .035, .333), (2.125, .035, .355), (2.140, .035, .372),
    (2.170, .035, .380), (2.220, .035, .381), (2.310, .035, .379),
    (2.397, .035, .366), (2.470, .035, .343), (2.528, .035, .311),
    (2.591, .035, .276), (2.669, .035, .232), (2.730, .035, .198),
    (2.780, .035, .158), (2.806, .035, .129), (2.822, .050, .109),
    (2.832, .062, .092), (2.837, .073, .080),
)
STATIONS = (range(len(PROFILE)), (0, 2, 4, 6, 8, 10, 12, 13, 15, 16), (0, 3, 6, 10, 13, 16))


def plates(level, name, mesh):
    x, _, z = mesh.points.T
    if x.min() < 2.1 or x.max() > 2.85 or abs(z).min() < .966 or abs(z).max() > .982:
        raise ValueError(f"Unexpected primitive in {name}")
    part = Surface()
    for sign in (-1, 1):
        outside, inside = [], []
        for station in STATIONS[level][::sign]:
            x, base, top = PROFILE[station]
            for rows, wall, inward in ((outside, .981, -.003), (inside, .969, .003)):
                row = [[x, base, sign * wall]]
                if not level:
                    # Separate the thin rounded shoulder from the flat sponsor panel.
                    row.append([x, top - .004, sign * wall])
                    wall += inward
                row.append([x, top, sign * wall])
                rows.append(row)
        part.plate(outside, inside)
    points, normals, uv, faces, colors = part.arrays()
    uv[:, 1] = 1  # Retain NOVA's constant UV. Team paint uses a planar projection.
    return points, normals, uv, faces, colors


def validate(mesh):
    validate_closed(mesh, mesh.faces)
    z = mesh.points[mesh.faces, 2]
    if (np.ptp(z, axis=1) > .013).any() or np.abs(z.mean()) > 1.e-4:
        raise ValueError("Endplates must form separate, opposite shells")


def shape(g, data, body, level):
    material = "LIVW_F1_Paint"
    piece, = [v for v in body["primitives"] if g["materials"][v["material"]]["name"] == material]
    return update(g, data, piece, level, material, plates, validate, bits=18)


def main(src, dest):
    dest.mkdir(exist_ok=True, parents=True)
    for level in range(3):
        name = f"car_nova_l{level}.glb"
        out = rewrite_body((src / name).read_bytes(), level, shape)
        (dest / name).write_bytes(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    main(args.input, args.output)
