"""Fit the cooling louvres to NOVA's cowling and shorten the rear brake vanes.

Run on the output of shape_nova_flap.py, before bake_nova_visibility.cjs.
Work in metres and preserve the existing material batches and bone pivots.
"""
import argparse
from pathlib import Path

import DracoPy as draco
import numpy as np

from shape_nova_tail import Surface, rewrite_body, update


def cowling(shell):
    """Interpolate the outer skin at each louvre station, independently per LOD."""
    triangles = shell.points[shell.faces].astype(float)
    lo, hi = triangles.min(1), triangles.max(1)
    local = (lo[:, 0] < -1.2) & (hi[:, 0] > -1.7) & (lo[:, 1] < .7) & (hi[:, 1] > .45)
    a, b, c = triangles[local].transpose(1, 0, 2)
    u, v = b - a, c - a
    det = u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]
    valid = abs(det) > 1.e-10
    a, u, v, det = (attr[valid] for attr in (a, u, v, det))

    def height(x, y, side):
        dx, dy = x - a[:, 0], y - a[:, 1]
        r = (dx * v[:, 1] - dy * v[:, 0]) / det
        s = (dy * u[:, 0] - dx * u[:, 1]) / det
        hits = (r >= -1.e-7) & (s >= -1.e-7) & (r + s <= 1.0000001)
        z = side * (a[:, 2] + r * u[:, 2] + s * v[:, 2])
        outside = z[hits].max()
        if not .09 < outside < .2:
            raise ValueError("Missed engine cover")
        return outside

    return height


def outlets(level, material, mesh, height):
    # The original dark inserts and painted faces are within a fraction
    # of a millimetre of each other. Give each its own folded section.
    x, y, z = mesh.points.T
    remove = ((x > -1.6) & (x < -1.307) & (y > .475) & (y < .66)
              & (abs(z) > .11) & (abs(z) < .22))
    if remove.sum() != (324 if level == 0 else 72):
        raise ValueError("Unexpected number of engine-cover inserts")
    surface = Surface()
    # Each profile runs aft to forward. The lip stands proud at the
    # exit and turns back into the fairing at the leading edge.
    if material == "F1_Paint":
        profile = [(-.012, .008), (-.010, .0085), (.003, .0055), (.016, .0014), (.023, -.001)]
        if level:
            profile = [profile[0], profile[2], profile[-1]]
    else:
        profile = [(-.024, -.001), (-.023, .0015), (-.013, .0015), (-.012, .008)]
        if level:
            profile = [profile[1], profile[2], profile[3]]
    for side in (-1, 1):
        for i in range(6):
            rows = []
            for t in ([-1, -.85, 0, .85, 1] if not level else [-1, 0, 1]):
                y = .552 + .014 * i + .032 * t
                top = []
                for dx, lift in profile:
                    x = -1.575 + .05 * i - .014 * t + dx
                    h = height(x, y, side)
                    taper = 1 - abs(t) ** 5
                    z = h + (lift + .0015) * taper - .0015
                    top.append([x, y, side * z])
                rows.append(top)
            surface.loft(rows, reverse=side > 0)
    return surface.arrays(mesh, ~remove)


def vanes(level, side, mesh):
    # Replace just the two foils and fence. The spindle, titanium bolt
    # and suspension stay fixed, including the asymmetric hub offsets.
    _, y, z = mesh.points.T
    remove = (y > .48) & (abs(z) < .58) & (abs(y - .52) > .001)
    if remove.sum() != (300 if level == 0 else 52) or not np.all(remove[mesh.faces] == remove[mesh.faces[:, :1]]):
        raise ValueError("Rear vane selection cuts through the upright")
    surface = Surface()
    sign = 1 if side == "RR" else -1
    # The foot wraps the fastener at (-2.05, .52, +/-.57). Carry the
    # leading edge up to the forward vane, below the shoulder of the tyre.
    fence = [[[-2.062, .508], [-2.091, .616]], [[-2.038, .505], [-2.057, .613]],
             [[-1.931, .518], [-1.926, .597]], [[-1.887, .536], [-1.844, .584]]]
    if level:
        fence = [fence[0], fence[2], fence[3]]
    points = np.array([[[x, y, .57 * sign] for x, y in row] for row in fence[::sign]])
    half = np.array([0, 0, sign * .002])
    surface.plate(points + half, points - half)

    # Two staggered sections, swept back at the free ends. Preserve a
    # slot between the foils even at the reduced mesh level.
    for x0, chord, y0, rise in [(-2.081, .111, .584, .026), (-1.986, .123, .558, .021)]:
        stations = [0, .5, 1] if level else [0, .21, .51, .76, .93, 1]
        top, bottom = [], []
        for span in [0, 1][::sign]:
            upper, lower = [], []
            for t in stations:
                x = x0 + t * chord - span * (.026 - .006 * t)
                y = y0 + rise * (1 - t) ** 2 - .008 * span
                z = sign * (.57 - .039 * span)
                thickness = .00082 + .0026 * (1 - t) * t * t * 6.75
                upper.append([x, y + thickness, z])
                lower.append([x, y - thickness, z])
            top.append(upper)
            bottom.append(lower)
        surface.plate(top, bottom)
    points, normals, _, faces, _ = surface.arrays()
    keep = ~remove
    original = mesh.faces[keep[mesh.faces[:, 0]]]
    remap = np.cumsum(keep) - 1
    triangles = np.vstack([remap[original], faces + keep.sum()])
    return (np.vstack([mesh.points[keep], points]), np.vstack([mesh.normals[keep], normals]),
            None, triangles.astype("uint32"), None)


def verify(mesh, hub=False):
    """Check only the replacement faces, after Draco quantisation."""
    x, y, z = mesh.points.T
    if hub:
        region = (y > .48) & (abs(z) < .58) & (abs(y - .52) > .001)
    else:
        region = ((x > -1.651) & (x < -1.25) & (y > .488) & (y < .68)
                  & (abs(z) > .086) & (abs(z) < .25))
    selected = region[mesh.faces]
    faces = mesh.faces[selected.all(1)]
    if not len(faces) or selected.any(1).sum() != len(faces):
        raise ValueError("Missing or incomplete outlet section")
    a, b, c = mesh.points[faces].transpose(1, 0, 2)
    area = np.cross(b - a, c - a)
    if not ((area * mesh.normals[faces].mean(1)).sum(1) > 1.e-9).all():
        raise ValueError("Collapsed or inverted outlet")


def shape(g, data, body, level):
    def piece(node, name):
        item, = [q for q in node["primitives"] if g["materials"][q["material"]]["name"] == name]
        return item

    ext = piece(body, "F1_Livery")["extensions"]["KHR_draco_mesh_compression"]
    view = g["bufferViews"][ext["bufferView"]]
    pos = view.get("byteOffset", 0)
    height = cowling(draco.decode(data[pos:pos + view["byteLength"]]))

    def fit(lod, material, mesh):
        return outlets(lod, material, mesh, height)

    for material in ("F1_Interior", "F1_Paint"):
        data = update(g, data, piece(body, material), level, material, fit, verify, bits=18)
    for side in ("RL", "RR"):
        hub, = [m for m in g["meshes"] if m["name"] == f"L{level}_hub_{side}"]
        data = update(g, data, piece(hub, "F1_Carbon"), level, side, vanes,
                      lambda mesh: verify(mesh, hub=True), bits=17)
    return data


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    for lod in range(3):
        name = f"car_nova_l{lod}.glb"
        src = (args.input / name).read_bytes()
        (args.output / name).write_bytes(src if lod == 2 else rewrite_body(src, lod, shape))
