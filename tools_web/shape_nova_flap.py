"""Separate NOVA's hinged rear flap from the fixed returns on the endplates.

Run on the output of shape_nova_hoop.py, then bake_nova_visibility.cjs.
The short Gurney strip stays on the actuator. Both returns join the existing
carbon batch so the split doesn't cost any draws. Measurements are metres.
"""
import argparse
from pathlib import Path

import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from shape_nova_tail import rewrite_body, update


def actuator(level, material, mesh):
    """Keep the actuator housing ahead of the moving blade and shorten the slot stays."""
    p, n = mesh.points.copy(), mesh.normals.astype(float)
    # Weld the split normals for identification only. The strakes,
    # pylon and stationary actuator overlap in side elevation.
    _, index = np.unique(p, axis=0, return_inverse=True)
    tri = index[mesh.faces]
    edges = tri.ravel(), np.roll(tri, 1, axis=1).ravel()
    graph = coo_matrix((np.ones(tri.size), edges))
    count, labels = connected_components(graph, directed=False)
    groups = labels[index]
    found = 0
    for group in range(count):
        mask = groups == group
        x, y, z = p[mask].T
        if x.min() > -2.9 or y.min() < .83:
            continue
        if abs(z).max() < .032:
            origin, base, scale = (-2.65, .84, 0), (-2.65, .84, 0), (.401, 1, 1)
        elif .26 < abs(z).min() and abs(z).max() < .28:
            origin, base, scale = (-2.83, .904, 0), (-2.842, .886, 0), (.48, .405, 1)
        else:
            continue
        p[mask] = base + (p[mask] - origin) * scale
        normals = n[mask] / scale
        n[mask] = normals / np.linalg.norm(normals, axis=1, keepdims=True)
        found += 1
    if found != (1 if level == 2 else 3):
        raise ValueError("Unexpected NOVA actuator assembly")
    return p, n, mesh.tex_coord.astype(float), mesh.faces.astype("uint32"), None


def cut(mesh, lower, upper):
    """Clip the foil at span stations and close the cut sections with hard normals."""
    vertices = np.column_stack((mesh.points, mesh.normals)).astype(float)
    faces = []
    for triangle in vertices[mesh.faces]:
        polygon = list(triangle)
        for sign, limit in [(-1, -lower), (1, upper)]:
            clipped = []
            for i, b in enumerate(polygon):
                a = polygon[i - 1]
                inside = sign * b[2] < limit
                if inside != (sign * a[2] < limit):
                    t = (sign * limit - a[2]) / (b[2] - a[2])
                    vertex = a + t * (b - a)
                    vertex[2] = sign * limit
                    vertex[3:] /= np.linalg.norm(vertex[3:])
                    clipped.append(vertex)
                if inside:
                    clipped.append(b)
            polygon = clipped
        for i in range(2, len(polygon)):
            faces.append((polygon[0], polygon[i - 1], polygon[i]))

    # Follow the boundary edges in reverse winding. These sections are
    # star shaped about their mean, including on the coarse silhouette.
    shell = np.asarray(faces)
    for side, z in [(-1, lower), (1, upper)]:
        a, b = shell, np.roll(shell, -1, axis=1)
        edge = (a[:, :, 2] == z) & (b[:, :, 2] == z)
        start, end = b[edge].copy(), a[edge].copy()
        if not len(start):
            continue
        start[:, 3:] = end[:, 3:] = [0, 0, side]
        centre = start.mean(axis=0)
        if np.any(np.cross(end[:, :3] - start[:, :3], centre[:3] - start[:, :3])[:, 2] * side <= 0):
            raise ValueError("Folded flap end cap")
        faces.extend((u, v, centre) for u, v in zip(start, end))

    packed, index = np.unique(np.asarray(faces).reshape(-1, 6).round(8), axis=0, return_inverse=True)
    return packed[:, :3], packed[:, 3:], index.reshape(-1, 3)


def split(g, data, body, level):
    def piece(part, material):
        match, = [p for p in part["primitives"] if g["materials"][p["material"]]["name"] == material]
        return match

    tips = []

    def moving(_, material, mesh):
        if mesh.points[:, 2].max() < .54:
            raise ValueError("Expected an uncut NOVA flap")
        tips.extend([cut(mesh, -1, -.475), cut(mesh, .475, 1)])
        p, n, f = cut(mesh, -.469, .469)
        return p.astype("f"), n, None, f.astype("uint32"), None

    def stationary(_, material, mesh):
        p, n, f = mesh.points, mesh.normals, mesh.faces
        for pts, norms, faces in tips:
            f = np.vstack((f, faces + len(p)))
            p = np.vstack((p, pts))
            n = np.vstack((n, norms))
        uv = np.pad(mesh.tex_coord, ((0, len(p) - len(mesh.points)), (0, 0)))
        return p.astype("f"), n, uv.astype(float), f.astype("uint32"), None

    drs, = [m for m in g["meshes"] if m["name"] == f"L{level}_drs"]
    data = update(g, data, piece(drs, "LIVW_F1_Accent"), level, "flap", moving, bits=17)
    data = update(g, data, piece(body, "F1_Carbon"), level, "actuator", actuator, bits=17)
    return update(g, data, piece(body, "LIVW_F1_Carbon"), level, "returns", stationary, bits=18)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.mkdir(exist_ok=True, parents=True)
    for lod in range(3):
        name = f"car_nova_l{lod}.glb"
        out = rewrite_body((args.input / name).read_bytes(), lod, split)
        (args.output / name).write_bytes(out)
