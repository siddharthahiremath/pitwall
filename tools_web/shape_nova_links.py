"""Fit NOVA's front wishbones, spring links, steering arms and rack boots.

Run after shape_nova_endplates.py. Then regenerate the vertex visibility and
road mask with bake_nova_visibility.cjs. Dimensions are in local metres.
"""
import argparse
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from shape_nova_tail import Surface, rewrite_body, update


# Inboard pick-up, bearing centre, chord and thickness of each shroud.
# The four blades converge in pairs near the kingpin. The steering arm
# meets the upright below the upper pair and has its own pick-up.
LINKS = [
    ((1.234, .268, .191), (1.523, .245, .654), .074, .022),
    ((1.799, .285, .188), (1.555, .245, .650), .092, .025),
    ((1.245, .451, .204), (1.524, .521, .649), .066, .020),
    ((1.735, .437, .121), (1.551, .514, .650), .084, .024),
    ((1.475, .430, .190), (1.527, .207, .702), .046, .021),
    ((1.805, .364, .198), (1.685, .421, .656), .054, .020),
]


def components(mesh):
    """Work on complete shells including duplicated hard-edge vertices."""
    _, weld = np.unique(mesh.points, axis=0, return_inverse=True)
    weld = weld.ravel()
    a, b, c = weld[mesh.faces].T
    pairs = (np.r_[a, b], np.r_[b, c])
    graph = coo_matrix((np.ones(2 * len(a)), pairs), shape=(weld.max()+1,) * 2)
    n, ids = connected_components(graph, directed=False)
    ids = ids[weld]
    for i in range(n):
        j = np.flatnonzero(ids == i)
        p = mesh.points[j]
        p[:, 2] = abs(p[:, 2])
        if p[:, 0].min() > 1.18 and p[:, 0].max() < 1.9 and p[:, 1].min() > .16:
            yield j, p.min(0), p.max(0)


def blade(s, start, finish, chord, thickness, side, count):
    # A rounded leading edge, tapered return, separate cap normals.
    # Two stations keep vertical travel linear between both bearings.
    theta = np.arange(count) * (2 * np.pi / count)
    x = np.cos(theta)
    y = (.94 + .34*x) * np.sin(theta)
    section = np.stack([chord*x, thickness*y, np.zeros_like(x)], axis=1) * .5
    near = np.array(start) + section
    far = np.array(finish) + section * [.84, .92, 1.]
    near[:, 2] *= side
    far[:, 2] *= side
    s.loft([near, far], closed=True, reverse=side > 0)
    for ring, sign in [(near, -side), (far, side)]:
        k = len(s.points)
        s.points.extend(ring)
        s.normals.extend([[0., 0., sign]] * count)
        for j in range(1, count-1):
            tri = k, k+j, k+j+1
            s.faces.append(tri if sign > 0 else tri[::-1])


def build(level, material, mesh):
    keep = np.ones(len(mesh.points), bool)
    shafts = 0
    rack = upper = lower = bearing = 0
    for j, lo, hi in components(mesh):
        x, y, z = (lo+hi)/2
        if hi[2]-lo[2] > .32:
            shafts += 1
            keep[j] = False
        elif 1.77 < x < 1.86 and .28 < y < .33:
            # Move the bellows, inner sleeve and joint as a unit.
            mesh.points[j, 1] += .062
            if material == "F1_RubberBoot":
                # The folds stop at the start of the rigid sleeve.
                mesh.points[j, 2] = np.sign(mesh.points[j, 2]) * (.18 + .52 * (abs(mesh.points[j, 2]) - .19))
            rack += 1
        elif z > .58 and .19 < y < .26:
            mesh.points[j, 1] += (.421 if x > 1.63 else .245) - y
            bearing += 1
        elif 1.15 < x < 1.85 and .18 < y < .26:
            mesh.points[j, 1] += .053 if x < 1.5 else .036
            lower += 1
        elif 1.21 < x < 1.26 and .53 < y < .56:
            mesh.points[j, 1] -= .095
            upper += 1
    if level < 2:
        expected = {"F1_Carbon": 12, "F1_Titanium": 2, "F1_RubberBoot": 0}
        if shafts != expected[material]:
            raise ValueError(f"Unexpected {material} front axle on LOD {level}")
    targets = (2, 2, 4, 4) if material == "F1_Titanium" else (2, 0, 0, 0)
    if level == 0 and (rack, upper, lower, bearing) != targets:
        raise ValueError(f"Unexpected {material} mounting points")
    if material == "F1_RubberBoot":
        return mesh.points, mesh.normals.astype(float), mesh.tex_coord.astype(float), mesh.faces, None
    s = Surface()
    for side in (-1, 1):
        if material == "F1_Carbon":
            for link in LINKS:
                blade(s, *link, side, [20, 10, 4][level])
        else:
            # The only exposed metal on the outboard end is the pin
            # at the upright. Keep it concentric with the carbon blade.
            blade(s, (1.701, .421, .596), (1.684, .421, .664), .018, .018, side, [12, 8][level])
    return s.arrays(mesh, keep)


def verify_links(mesh):
    """Check the decoded bearings and caps that the runtime rig will move."""
    expected = {(side, i) for side in (-1, 1) for i in range(len(LINKS))}
    for ids, lo, hi in components(mesh):
        if hi[2] - lo[2] < .32:
            continue
        p = mesh.points[ids]
        side = int(np.sign(p[0, 2]))
        ends = []
        for ring in (p[abs(p[:, 2]) < .4], p[abs(p[:, 2]) > .4]):
            ends.append(.5 * (ring.max(0) + ring.min(0)))
        match, = [i for i, link in enumerate(LINKS)
                  if np.max(abs(np.abs(ends) - link[:2])) < .0001]
        expected.remove((side, match))

        # Weld the caps to the skin. Each edge must occur twice, with
        # opposite winding, including on the low-detail diamond section.
        faces = mesh.faces[np.isin(mesh.faces[:, 0], ids)]
        _, tri = np.unique(mesh.points[faces].reshape(-1, 3), axis=0, return_inverse=True)
        tri = tri.reshape(-1, 3)
        edge = np.stack([tri, np.roll(tri, -1, axis=1)], axis=-1).reshape(-1, 2)
        _, counts = np.unique(np.sort(edge, axis=1), axis=0, return_counts=True)
        if (counts != 2).any() or set(map(tuple, edge)) != set(map(tuple, edge[:, ::-1])):
            raise ValueError("Open shroud or reversed cap")
    if expected:
        raise ValueError(f"Missing NOVA links: {expected}")


def main(src, dest):
    dest.mkdir(exist_ok=True, parents=True)

    def shape(g, data, body, level):
        for name in ["F1_Carbon", "F1_Titanium", "F1_RubberBoot"]:
            if (level and name == "F1_RubberBoot") or (level == 2 and name != "F1_Carbon"):
                continue
            piece, = [p for p in body["primitives"] if g["materials"][p["material"]]["name"] == name]
            check = verify_links if name == "F1_Carbon" else None
            data = update(g, data, piece, level, name, build, check, bits=18)
        return data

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
