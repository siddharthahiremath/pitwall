"""Rebuild NOVA's diffuser, crash structure, exhaust and warning lens after export.

Run once on the exported car_nova_l{0,1,2}.glb files, then run shape_nova_hoop.py
before baking visibility.
Offline dependencies are numpy, scipy and DracoPy 2.2. Units are metres in glTF
space. The wheel, suspension, wing pivots and paint UVs are left alone.
"""
import argparse
import json
from pathlib import Path
import struct

import DracoPy as draco
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


class Surface:
    """Loft open strips or closed rings. Join strips at hard carbon edges."""

    def __init__(self):
        self.points = []
        self.normals = []
        self.faces = []
        self.colors = None

    def loft(self, rows, closed=False, reverse=False):
        p = np.asarray(rows, dtype=float)
        n, width, _ = p.shape
        tangent = (np.roll(p, -1, 1) - np.roll(p, 1, 1)) if closed else np.gradient(p, axis=1)
        normals = np.cross(np.gradient(p, axis=0), tangent)
        lengths = np.linalg.norm(normals, axis=-1, keepdims=True)
        assert lengths.min() > 1e-12
        normals *= (-1 if reverse else 1) / lengths
        start = len(self.points)
        self.points.extend(p.reshape(-1, 3))
        self.normals.extend(normals.reshape(-1, 3))
        for i in range(n-1):
            for j in range(width if closed else width-1):
                a = start+i*width+j
                b = start+i*width+(j+1) % width
                for tri in ((a, a+width, b+width), (a, b+width, b)):
                    self.faces.append(tri[::-1] if reverse else tri)

    def plate(self, outside, inside):
        """A double-sided sheet with separate normals on the return lips."""
        a, b = np.array(outside), np.array(inside)
        self.loft(a)
        self.loft(b, reverse=True)
        for i, flip in [(0, True), (-1, False)]:
            self.loft([a[i], b[i]], reverse=flip)
            self.loft([a[:, i], b[:, i]], reverse=not flip)

    def arrays(self, source=None, keep=None):
        p, n, f = map(np.asarray, (self.points, self.normals, self.faces))
        # Check every new triangle before inserting it in the original mesh.
        # A folded lip can be smaller than a pixel and still cast a shadow.
        a, b, c = p[f].transpose(1, 0, 2)
        winding = np.sum(np.cross(b-a, c-a) * n[f].mean(axis=1), axis=1)
        if not (winding > 0).all():
            raise ValueError("Degenerate or inverted panel")
        uv = np.zeros((len(p), 2))
        if source is not None:
            src = source.faces
            assert np.all(keep[src] == keep[src[:, :1]])
            remap = np.cumsum(keep) - 1
            f = np.vstack([remap[src[keep[src[:, 0]]]], f + keep.sum()])
            p = np.vstack([source.points[keep], p])
            n = np.vstack([source.normals[keep], n])
            uv = np.vstack([source.tex_coord[keep], uv])
        return p.astype("float32"), n, uv, f.astype("uint32"), self.colors


def rounded(x, y, half_height, half_width, radius, steps):
    ring = []
    for a, b, i in [(1, 1, 0), (-1, 1, 1), (-1, -1, 2), (1, -1, 3)]:
        for u in np.linspace(i, i+1, steps)*np.pi/2:
            ring.append([x, y+a*(half_height-radius)+radius*np.cos(u),
                         b*(half_width-radius)+radius*np.sin(u)])
    return ring


def carbon(s, level, base):
    # Section at the floor, throat, divergent ramp and rolled exit. The
    # waist clears the rear tyres and the exit turns in behind them.
    # Distance aft, half width, roof height, central ridge drop.
    sections = [
        (1.55, .625, .112, .019), (1.79, .571, .081, .010),
        (1.91, .564, .082, .012), (2.04, .559, .101, .021),
        (2.17, .554, .138, .043), (2.32, .551, .198, .068),
        (2.49, .553, .263, .076), (2.59, .552, .301, .057),
        (2.69, .545, .327, .038), (2.76, .533, .337, .027),
    ]
    rows = [sections[i] for i in [[*range(10)], [0, 1, 2, 4, 5, 6, 8, 9], [0, 2, 4, 6, 9]][level]]
    spans = [[0, .06, .12, .17, .24, .36, .54, .71, .85, .93, .97, .99, 1],
             [0, .09, .18, .31, .56, .81, .92, .98, 1],
             [0, .2, .58, .93, 1]][level]
    top, bottom = [], []
    for x, width, height, drop in rows:
        upper, lower = [], []
        h = base+.039*max(0, 1-(x-1.55)/.32)
        curl = min(1, (height-h-.012)/.058)
        for r in [-u for u in spans[:0:-1]] + spans:
            z = r*width
            y = height - drop*np.exp(-35*r*r) - curl*(.019*r*r + .039*abs(r)**20)
            # At the mouth the laminate rolls down into the side walls.
            bevel = min(1, abs(r)**34)
            end = -x + ((x-1.55)/1.21)**5*(.033*np.exp(-8*r*r)+.045*r*r)
            upper.append((end, y, z))
            lower.append((end, y-.008*curl*(1-bevel), z-.009*bevel*np.sign(z)))
        for sign in [-1, 1]:
            # Extend just the outboard wall to the base of the floor.
            tip = upper[-1 if sign == 1 else 0][0] + min(.032, x-1.55)
            at = len(upper) if sign == 1 else 0
            upper.insert(at, (tip, h, sign*width))
            lower.insert(at, (tip, h, sign*(width-.009)))
        top.append(upper)
        bottom.append(lower)
    s.plate(top, bottom)

    # The tapered crash structure runs through the beam wing. A narrow
    # recess at the tail accepts the separate, live three-column light.
    rings = [(2.41, .303, .092, .080), (2.63, .339, .082, .073),
             (2.82, .344, .078, .061), (2.935, .345, .077, .055),
             (2.953, .345, .073, .052), (2.953, .345, .064, .042)]
    steps = [5, 3, 2][level]
    s.loft([rounded(-x, y, h, w, .009, steps) for x, y, h, w in rings], closed=True)
    # The structure closes just inside the lens. Far cars have no separate lamp mesh.
    s.loft([[[-2.950, y, z] for z in [-.044, .044]] for y in [.411, .279]])


def lamp(s):
    # Each strip on the wing stays in its own position. The old central
    # lens was horizontal and disappeared from the middle distance rig.
    rows = [rounded(-2.951, .345, .063, .041, .008, 4),
            rounded(-2.957, .345, .061, .039, .007, 4)]
    s.loft(rows, closed=True)
    half = len(rows[1])//2
    s.loft([rows[1][half:], rows[1][half-1::-1]])


def exhaust(s, level):
    # Flared tube above the beam wing. Roll the end of the thin wall
    # back in on itself so the camera sees the dark bore on approach.
    path = [(2.39, .482, .046), (2.50, .492, .050), (2.60, .540, .054),
            (2.735, .598, .057), (2.796, .608, .059),
            (2.803, .609, .0605), (2.811, .610, .059), (2.884, .618, .060),
            (2.89, .619, .061), (2.894, .619, .060)]
    angles = np.arange((36, 16)[level])*(2*np.pi/(36, 16)[level])
    rings = []
    for spiral, offset in ((path, 0.), (path[::-1], .003)):
        for x, h, r in spiral:
            radius = r-offset
            rings.append([[-x, h+radius*np.cos(a), radius*np.sin(a)] for a in angles])
    s.loft(rings, closed=True)
    # Oxide bands around the weld and a soot-darkened bore. glTF
    # vertex colours multiply the tube material in linear space.
    heat = [(130, 118, 98), (161, 136, 85), (158, 112, 77),
            (55, 90, 170), (113, 132, 168), (208, 192, 146),
            (141, 119, 124), (174, 177, 195), (232, 238, 244), (249, 248, 234)]
    inside = [(54, 51, 50), (23, 20, 18)] + [(7, 6, 5)]*(len(path)-2)
    s.colors = np.repeat(np.uint8(heat + inside), len(angles), axis=0)


def keep_body(mesh, material):
    p = mesh.points
    if material == "F1_RainLight":
        return np.abs(p[:, 2]) > .25
    # Identify connected parts geometrically. Indices, UV cuts and
    # decimation vary between Blender exports and between levels.
    _, ids = np.unique(p, axis=0, return_inverse=True)
    ids = ids.reshape(-1)
    faces = ids[mesh.faces]
    a = faces.ravel()
    b = np.roll(faces, 1, 1).ravel()
    count, tags = connected_components(coo_matrix((np.ones(len(a)), (a, b))), directed=False)
    tags = tags[ids]
    keep = np.ones(len(p), bool)
    floors = 0
    for k in range(count):
        mask = tags == k
        q = p[mask]
        x, y, z = q.min(0)
        X, Y, Z = q.max(0)
        if x > -2.3 or y > .38:
            continue
        if abs(x+2.65) < .01 and abs(X+1.55) < .01 and y < .05 and Z > .63:
            floors += 1
        elif not (x < -2.4 and Y < .41 and (min(abs(z), abs(Z)) > .64
              or (.34 < abs(z) < .37 and Z-z < .012))):
            continue
        keep[mask] = False
    if floors != 1:
        raise ValueError("Expected the original NOVA diffuser")
    return keep


def build(level, material, mesh):
    part = Surface()
    if material == "F1_InconelHeat":
        exhaust(part, level)
        return part.arrays()
    keep = keep_body(mesh, material)
    if material == "F1_RainLight":
        lamp(part)
    else:
        carbon(part, level, float(mesh.points[:, 1].min()))
    return part.arrays(mesh, keep)


def update(g, data, piece, level, material, builder=build, validate=None, *, bits=14):
    ext = piece["extensions"]["KHR_draco_mesh_compression"]
    view = g["bufferViews"][ext["bufferView"]]
    pos, length = view.get("byteOffset", 0), view["byteLength"]
    original = draco.decode(data[pos:pos+length])
    points, normals, uv, faces, colors = builder(level, material, original)
    encoded = draco.encode(points, faces, tex_coord=uv, normals=normals, colors=colors, compression_level=7,
                           quantization_bits=bits, tex_coord_quantization_bits=12, normal_quantization_bits=8)
    mesh = draco.decode(encoded)
    if validate is not None:
        validate(mesh)
    if np.max(abs(mesh.points)) > 3.11 or not np.isfinite(mesh.normals).all():
        raise ValueError("Invalid geometry after compression")
    print(level, material, len(original.faces), "->", len(mesh.faces))
    attrs = {"POSITION": 0, "NORMAL": 1}
    if uv is not None:
        attrs["TEXCOORD_0"] = 3
    if colors is not None:
        attrs["COLOR_0"] = 2
        piece["attributes"]["COLOR_0"] = len(g["accessors"])
        g["accessors"].append({"type": "VEC3", "componentType": 5121, "normalized": True})
    for key, kind in attrs.items():
        uid, = [a["unique_id"] for a in mesh.attributes if a["attribute_type"] == kind]
        ext["attributes"][key] = uid
        acc = g["accessors"][piece["attributes"][key]]
        acc["count"] = len(mesh.points)
        if key == "POSITION":
            acc.update(max=mesh.points.max(0).tolist(), min=mesh.points.min(0).tolist())
    g["accessors"][piece["indices"]]["count"] = mesh.faces.size
    end = pos + ((length+3) & ~3)
    view["byteLength"] = len(encoded)
    block = encoded + bytes(-len(encoded) % 4)
    for v in g["bufferViews"]:
        if v.get("byteOffset", 0) > pos:
            v["byteOffset"] += len(block) + pos - end
    return data[:pos] + block + data[end:]


def reshape_tail(g, data, body, level):
    if not any(g["materials"][p["material"]]["name"] == "F1_Carbon" for p in body["primitives"]):
        raise ValueError("Missing NOVA carbon floor")
    for primitive in body["primitives"].copy():
        material = g["materials"][primitive["material"]]["name"]
        if material == "F1_Accent":
            # The isolated pair of old bargelets floats behind the rear
            # wheels. The upper flap belongs to a separate wing primitive.
            bounds = g["accessors"][primitive["attributes"]["POSITION"]]
            assert bounds["max"][0] < -2.49 and bounds["max"][1] < .36
            body["primitives"].remove(primitive)
        if material in ("F1_Carbon", "F1_RainLight", "F1_InconelHeat"):
            data = update(g, data, primitive, level, material)
    return data


def rewrite_body(src, level, operation):
    size, = struct.unpack_from("<I", src, 12)
    g = json.loads(src[20:20+size])
    data = src[28+size:]
    assert src[24+size:28+size] == b"BIN\0" and len(data) == g["buffers"][0]["byteLength"]
    body, = [m for m in g["meshes"] if m["name"] == f"L{level}_body"]
    data = operation(g, data, body, level)
    g["buffers"][0]["byteLength"] = len(data)
    desc = json.dumps(g, separators=(",", ":")).encode()
    desc += b" " * (-len(desc) % 4)
    return (src[:8] + struct.pack("<II", len(desc)+len(data)+28, len(desc)) + b"JSON" + desc
            + struct.pack("<I", len(data)) + b"BIN\x00" + data)


def remodel(src, level):
    return rewrite_body(src, level, reshape_tail)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help="Freshly exported NOVA assets")
    parser.add_argument("output", type=Path, help="Destination assets directory")
    args = parser.parse_args()
    results = {}
    for lod in range(3):
        name = f"car_nova_l{lod}.glb"
        results[name] = remodel((args.input / name).read_bytes(), lod)
    args.output.mkdir(parents=True, exist_ok=True)
    for name, contents in results.items():
        (args.output / name).write_bytes(contents)
