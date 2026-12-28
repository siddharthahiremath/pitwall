"""Loft the four front wing elements from NOVA's inboard sections.

Run after shape_nova_outlets.py and before shape_nova_endplates.py.
Retain the endplates, nose, attachment span and the existing materials.
"""
import argparse
from pathlib import Path

import numpy as np

from shape_nova_tail import Surface, rewrite_body, update


def sections(shell, count):
    """Read the perimeter of each root from the triangles leaving its cap."""
    p = shell.points
    on = (abs(p[:, 2] - .28) < .0002) & (p[:, 0] > 2.1)
    faces = shell.faces[on[shell.faces].sum(1) == 2]
    edges = np.array([tri[on[tri]] for tri in faces])
    points, labels = np.unique(p[edges, :2].astype(float).reshape(-1, 2), axis=0, return_inverse=True)
    graph = {}
    for a, b in labels.reshape(-1, 2):
        graph.setdefault(a, []).append(b)
        graph.setdefault(b, []).append(a)
    loops = []
    while graph:
        # Unique points sort by x, so each walk starts at the trailing edge.
        j = min(graph)
        prev, loop = None, []
        while j in graph:
            a, b = graph.pop(j)
            loop.append(j)
            prev, j = j, b if a == prev else a
        if j != loop[0] or len(loop) < 12:
            raise ValueError("Open root on NOVA front wing")
        q = points[loop]
        if signed_area(q) > 0:
            q = np.concatenate([q[:1], q[:0:-1]])
        loops.append(q)
    if len(loops) != count:
        raise ValueError("Unexpected NOVA root count")
    return loops


def signed_area(loop):
    x, y = loop.T
    return np.dot(x, np.roll(y, -1)) - np.dot(y, np.roll(x, -1))


def cross(u, v):
    return u[..., 0]*v[..., 1] - u[..., 1]*v[..., 0]


def reduce_ring(q, count):
    """Keep the nose and tail. Remove vertices in order of swept area."""
    while len(q) > count:
        a = abs(cross(np.roll(q, 1, 0)-q, np.roll(q, -1, 0)-q))
        a[[0, q[:, 0].argmax()]] = np.inf
        q = np.delete(q, a.argmin(), 0)
    return q


def close_ring(surface, contour, outward):
    # Ear clipping in the end face keeps the concave pressure side intact.
    start = len(surface.points)
    surface.points.extend(contour)
    surface.normals.extend([[0., 0., outward]] * len(contour))
    order = list(range(len(contour)))
    while len(order) > 2:
        best = None
        for i, j in enumerate(order):
            a, b = order[i-1], order[(i+1) % len(order)]
            triangle = [a, j, b]
            xy = contour[triangle, :2]
            area = signed_area(xy)
            if area >= -1.e-12:
                continue
            edges = np.roll(xy, -1, 0) - xy
            inside = (cross(edges, contour[order, None, :2]-xy) <= 1.e-13).all(1)
            if inside.sum() > 3:
                continue
            score = -area / np.sum(edges**2)
            if not best or score > best[0]:
                best = score, i, triangle
        if not best:
            raise ValueError("Cannot seal a foil")
        _, i, triangle = best
        if outward > 0:
            triangle.reverse()
        surface.faces.append(tuple(start+k for k in triangle))
        order.pop(i)


# Planform follows the chord map in aero.js. Trim in metres at each tip,
# ordered from the top element down to the mainplane.
def station(q, number, u):
    x, y = q.T
    t = (x - x.min()) / np.ptp(x)
    r, tip = u*u, u**6
    back = [-.018*r-.018*tip, -.023*r-.006*tip, -.026*r, -.021*r][number]
    front = [-.021*r-.008*tip, -.026*r, -.020*r, -.042*u][number]
    lift = [-.075, -.046, -.014, .016][number]
    toe = [-.044, -.013, .011, .014][number]
    # Include the slot in every level of the mesh. Hardware, paint and
    # shading can then all use the same unloaded section. The short
    # inboard run remains flush where it joins the moulded nose.
    def ease(lo, hi):
        w = np.clip((.28+.685*u-lo) / (hi-lo), 0, 1)
        return w*w*(3-2*w)

    wash = ease(.48, .73) * (1 - ease(.816, .97))
    slot = [.042+.007*wash, .033+.009*wash, .018+.006*wash, 0][number] * ease(.28, .605)
    return np.column_stack([x + back + (front-back)*t,
                            y + (lift + (toe-lift)*t)*r + slot,
                            np.full(len(q), .28+.685*u)])


def elements(level, mesh, source):
    x, _, z = mesh.points.T
    keep = ~((x > 2.1) & (abs(z) > .255) & (abs(z) < .978))
    loft = Surface()
    for number, original in source:
        q = reduce_ring(original, [99, 16, 12][level])
        rows = np.array([station(q, number, s) for s in np.linspace(0, 1, [20, 10, 7][level])])
        for direction in (1, -1):
            p = rows * (1, 1, direction)
            # Duplicate only the sharp trailing edge. Keep a continuous
            # normal around the curved leading edge and separate end caps.
            panel = np.concatenate([p, p[:, :1]], axis=1)
            start = len(loft.points)
            loft.loft(panel, reverse=direction < 0)
            # Equalise the neighbouring chords before averaging their
            # tangents. Otherwise one long face on the coarse level can
            # swing the nose normal past the short leading-edge face.
            chord = np.diff(panel, axis=1)
            chord /= np.linalg.norm(chord, axis=-1, keepdims=True)
            tangent = np.concatenate([chord[:, :1], chord[:, 1:] + chord[:, :-1], chord[:, -1:]], axis=1)
            normals = direction * np.cross(np.gradient(panel, axis=0), tangent)
            normals /= np.linalg.norm(normals, axis=-1, keepdims=True)
            loft.normals[start:] = normals.reshape(-1, 3)
            close_ring(loft, p[0], -direction)
            close_ring(loft, p[-1], direction)
    return loft.arrays(mesh, keep)


def validate_closed(mesh, faces):
    """Weld split normals for the topology check, leaving the render mesh alone."""
    a, b, c = mesh.points[faces].transpose(1, 0, 2)
    facing = np.cross(b - a, c - a) * mesh.normals[faces].mean(1)
    if not len(faces) or not (facing.sum(1) > 1.e-9).all():
        raise ValueError("Inverted or collapsed front wing after compression")
    _, weld = np.unique(mesh.points, axis=0, return_inverse=True)
    edges = np.stack([weld[faces], np.roll(weld[faces], -1, 1)], axis=-1).reshape(-1, 2)
    _, group, count = np.unique(np.sort(edges, axis=1), axis=0, return_inverse=True, return_counts=True)
    winding = np.bincount(group, weights=np.sign(edges[:, 1] - edges[:, 0]))
    if (count != 2).any() or winding.any():
        raise ValueError("Open front wing element")


def validate(mesh):
    x, _, z = mesh.points.T
    select = (x > 2.1) & (abs(z) > .255) & (abs(z) < .978)
    validate_closed(mesh, mesh.faces[select[mesh.faces].all(1)])


def main(src, dest):
    rings = {}
    dest.mkdir(exist_ok=True, parents=True)

    def shape(g, data, body, level):
        for mat, low, count in [("LIVW_F1_Accent", 0, 1), ("LIVW_F1_Carbon", 1, 3)]:
            piece, = [v for v in body["primitives"] if g["materials"][v["material"]]["name"] == mat]

            def build(lod, name, mesh):
                if not lod:
                    rings[name] = list(enumerate(sections(mesh, count), low))
                return elements(lod, mesh, rings[name])

            data = update(g, data, piece, level, mat, build, validate, bits=18)
        return data

    for lod in range(3):
        name = f"car_nova_l{lod}.glb"
        out = rewrite_body((src / name).read_bytes(), lod, shape)
        (dest / name).write_bytes(out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    main(args.input, args.output)
