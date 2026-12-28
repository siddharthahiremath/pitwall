"""Close the NOVA halo before running bake_nova_visibility.cjs.

Run on the three exported car_nova_l{0,1,2}.glb files after shape_nova_tail.py.
Uses its offline dependencies plus fast-simplification 0.2.0. The original
two winding-corrected stays overlap a torn bridge in a 7.5 mm band. Work in
metres, before the runtime variants apply their continuous deformations.
"""

import argparse
from pathlib import Path

import fast_simplification
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from shape_nova_tail import rewrite_body, update


def halo(mesh):
    # Index by position for topology only. The render vertices remain
    # split at the UV seams and creases of the original paint mesh.
    points, pick, weld = np.unique(mesh.points, axis=0, return_index=True, return_inverse=True)
    faces = weld.reshape(-1)[mesh.faces]
    a, b, c = faces.T
    links = coo_matrix((np.ones(2 * len(a)), (np.r_[a, b], np.r_[b, c])), shape=(len(points),) * 2)
    _, labels = connected_components(links, directed=False)
    x, y, z = points.T
    at_joint = (x > 0.315) & (x < 0.55) & (y > 0.855) & (abs(z) < 0.107)
    belongs = np.isin(labels, np.unique(labels[at_joint]))
    if not at_joint.any() or np.any(points[belongs, 1] < 0.58):
        raise ValueError("Could not isolate the halo")
    return belongs[a], points, pick, faces


def edges(faces):
    # Reverse the directed edges. An edge with only one incident face
    # gives the required winding of its missing neighbour.
    uv = np.c_[faces.ravel(), np.roll(faces, 1, axis=1).ravel()]
    _, first, inverse, count = np.unique(
        np.sort(uv, axis=1), axis=0, return_index=True, return_inverse=True, return_counts=True
    )
    wind = np.bincount(inverse.reshape(-1), weights=np.sign(uv[:, 0] - uv[:, 1]))
    return uv[first[count == 1]], count, wind[inverse].reshape(faces.shape)


def rims(p, faces):
    boundary, count, _ = edges(faces)
    chain = dict(boundary)
    if count.max() > 2 or len(chain) != len(boundary):
        raise ValueError("Branched seam")
    result = []
    while chain:
        start = min(chain)
        loop = [start]
        while (v := chain.pop(loop[-1])) != start:
            loop.append(v)
        result.append(np.array(loop))
    if len(result) != 4:
        raise ValueError("Expected one opening on each stay and two on the bridge")
    return sorted(result, key=lambda q: p[q, 2].mean())


def strip(p, n, a, b):
    """Minimum-cost triangulation of two rings with unequal sample counts."""
    b = b[::-1]
    i, j = np.unravel_index(np.argmin(np.linalg.norm(p[a, None] - p[b], axis=2)), (len(a), len(b)))
    a, b = np.roll(a, -i), np.roll(b, -j)
    a, b = np.r_[a, a[:1]], np.r_[b, b[:1]]
    m, k = len(a), len(b)

    def cost(i, j, h):
        # Follow the existing section normals. A shortest diagonal alone
        # can crease the return where the top of the bridge rolls under.
        tri = np.stack(np.broadcast_arrays(i, j, h), -1)
        u, v, w = np.moveaxis(p[tri], -2, 0)
        cross = np.cross(v - u, w - u)
        area = np.linalg.norm(cross, axis=-1)
        normal = n[tri].sum(-2)
        cosine = (normal * cross).sum(-1) / np.maximum(1e-12, area * np.linalg.norm(normal, axis=-1))
        lengths = np.sum((p[tri] - np.roll(p[tri], 1, axis=-2)) ** 2, axis=(-2, -1))
        return (
            110 * lengths
            + 0.1 * lengths / np.maximum(1e-10, area)
            + 10 * (1 - cosine)
            + 2000 * np.maximum(0.85 - cosine, 0)
        )

    # Each step consumes exactly one exposed edge, on either ring.
    ca = cost(a[:-1, None], a[1:, None], b)
    cb = cost(a[:, None], b[1:], b[:-1])
    d = np.zeros((m, k))
    use_a = np.zeros((m, k), bool)
    for i in range(m):
        for j in range(k):
            if i + j == 0:
                continue
            x = d[i - 1, j] + ca[i - 1, j] if i else np.inf
            y = d[i, j - 1] + cb[i, j - 1] if j else np.inf
            use_a[i, j] = x < y
            d[i, j] = min(x, y)
    out = []
    i, j = m - 1, k - 1
    while i + j:
        if use_a[i, j]:
            out.append((a[i - 1], a[i], b[j]))
            i -= 1
        else:
            out.append((a[i], b[j], b[j - 1]))
            j -= 1
    return np.array(out)


def validate(mesh):
    # Check the final, quantised Draco stream, including face direction.
    mask, p, _, f = halo(mesh)
    f = f[mask]
    _, counts, winding = edges(f)
    chi = len(np.unique(f)) - len(counts) + len(f)
    if chi != 2 or np.any(counts != 2) or np.any(winding):
        raise ValueError("Expected a closed, consistently wound halo")
    pts = p[f].astype(float)
    cross = np.cross(pts[:, 1] - pts[:, 0], pts[:, 2] - pts[:, 0])
    volume = np.sum(pts[:, 0] * cross) / 6
    alignment = (cross * mesh.normals[mesh.faces[mask]].mean(1)).sum(1)
    if not (0.007 < volume < 0.011 and (alignment > 0).all()):
        raise ValueError("Collapsed or inverted hoop")


def stitch(mesh):
    mask, p, pick, f = halo(mesh)
    x, y, z = p.T
    waste = (abs(z) >= 0.0665) & (abs(z) <= 0.074) & (y > 0.842) & (x > 0.215) & (x < 0.568)
    keep = mask & ~waste[f].any(1)
    if np.array_equal(mask, keep):
        raise ValueError("Expected the original halo joints, before stitching")
    # An isolated facet just beyond the left seam is inside out. Its
    # three render vertices have their own normal on the exported mesh.
    _, _, winding = edges(f[keep])
    q = np.flatnonzero(keep)[(abs(winding) == 2).all(1)]
    raw = mesh.faces.copy()
    vids = raw[q].ravel()
    if len(q) > 1 or np.isin(raw, vids).sum() != len(vids):
        raise ValueError("Unexpected winding or shared normals")
    f[q] = f[q, ::-1]
    raw[q] = raw[q, ::-1]
    normal = mesh.normals.copy()
    normal[vids] *= -1
    left, port, starboard, right = rims(p, f[keep])
    n = normal[pick].astype(float)
    band = np.r_[strip(p, n, left, port), strip(p, n, starboard, right)]
    samples, sub = np.unique(np.r_[f[keep], band], return_inverse=True)
    indices, ofs = np.unique(np.r_[raw[keep | ~mask], pick[band]], return_inverse=True)
    return (mesh.points[indices], normal[indices], mesh.tex_coord[indices], ofs.reshape(-1, 3)), (
        p[samples],
        n[samples],
        sub.reshape(-1, 3),
    )


def distant(mesh, source):
    # The distant export has lost both junctions entirely. Reduce just
    # the repaired hoop to the same budget and retain its local UV sheet.
    p, n, f = source
    points, faces = fast_simplification.simplify(p.astype(float), f.astype("int32"), target_count=432)
    i = cKDTree(p).query(points)[1]
    mask, *_ = halo(mesh)
    sheet = np.unique(mesh.faces[mask])
    chart = mesh.tex_coord[sheet[cKDTree(mesh.points[sheet]).query(points)[1]]]
    k, ix = np.unique(mesh.faces[~mask], return_inverse=True)
    return (
        np.vstack([mesh.points[k], points]),
        np.vstack([mesh.normals[k], n[i]]),
        np.vstack([mesh.tex_coord[k], chart]),
        np.vstack([ix.reshape(-1, 3), faces + len(k)]),
    )


def main(src, dest):
    near = None

    def fix(lod, _, mesh):
        nonlocal near
        if lod == 2:
            p, n, u, f = distant(mesh, near)
        else:
            (p, n, u, f), obj = stitch(mesh)
            if lod == 0:
                near = obj
        return p.astype(float), n.astype(float), u.astype(float), f.astype("uint32"), None

    def process(g, data, body, level):
        (shell,) = [q for q in body["primitives"] if g["materials"][q["material"]]["name"] == "F1_Livery"]
        return update(g, data, shell, level, "F1_Livery", fix, validate)

    results = {}
    for lod in range(3):
        file = f"car_nova_l{lod}.glb"
        results[file] = rewrite_body((src / file).read_bytes(), lod, process)
    dest.mkdir(parents=True, exist_ok=True)
    for file, contents in results.items():
        (dest / file).write_bytes(contents)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("src", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    main(args.src, args.dest)
