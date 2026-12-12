// PITWALL Rally: customisable body parts for the rally car (front/rear bumper, wing, hood, skirts, flares, mirrors, roof, mudflaps,
// exhaust). Built procedurally to the rally_car.glb's proportions (metres, car frame: +X forward, +Y left, +Z up).
//
// Cost model: every part of a kit goes into ONE paint geometry and ONE trim geometry, cached per kit key, so a car adds at most two
// draw calls and every car with the same options shares the buffers. The meshes are children of the car's shell and use the car's
// own cloned "paint" / "trim" materials, so the damage system (damage.js: panels.js sorts each triangle into a panel by position)
// and the livery projector (the paint geometry carries aRest/aRestN) treat them like the stock body. Options that replace stock
// geometry (no wing, a different wing, no mirrors) drop those stock triangles into a cached copy of the shell mesh that shares
// all vertex buffers (only the index differs).
import * as THREE from "three";
import { ensureRest } from "./livery_fx.js";
import { classify, PID } from "./panels.js";
import { soup, box, cyl, prismX, prismY, arc, mirror, toGeometry } from "./partgeo.js";

/** the options: key -> [label, [[id, label], ...]]. The first id of each is stock. rally/livery.py has the same lists. */
export const CATALOG = {
  bumper_f: ["Front bumper", [["stock", "Stock"], ["splitter", "Rally splitter"], ["bullbar", "Bull bar"], ["skid", "Skid plate"]]],
  bumper_r: ["Rear bumper", [["stock", "Stock"], ["diffuser", "Diffuser"], ["guard", "Rally guard"]]],
  wing: ["Rear wing", [["stock", "Stock"], ["none", "None"], ["ducktail", "Ducktail"], ["rally", "Tall rally wing"], ["gt", "Big GT wing"]]],
  hood: ["Hood", [["stock", "Stock"], ["vented", "Vented"], ["scoop", "Scoop"]]],
  skirts: ["Side skirts", [["none", "None"], ["sport", "Sport"], ["rally", "Rally guard"]]],
  flares: ["Fender flares", [["stock", "Stock"], ["wide", "Wide arches"]]],
  mirrors: ["Mirrors", [["stock", "Stock"], ["aero", "Aero fins"], ["none", "None"]]],
  roof: ["Roof", [["none", "Plain"], ["scoop", "Air scoop"], ["pod", "Light pod"], ["rack", "Roof rack"]]],
  mudflaps: ["Mudflaps", [["none", "None"], ["flaps", "Flaps"], ["wide", "Big flaps"]]],
  exhaust: ["Exhaust tip", [["none", "Hidden"], ["single", "Single"], ["dual", "Dual"], ["quad", "Quad"]]],
};
export const PART_KEYS = Object.keys(CATALOG);
export const DEFAULT_PARTS = Object.fromEntries(PART_KEYS.map((k) => [k, CATALOG[k][1][0][0]]));

/** a clean parts object: unknown keys dropped, unknown ids -> stock (the rims/tyre fields are cleaned in rims.js) */
export function cleanParts(p) {
  const o = { ...DEFAULT_PARTS };
  if (p && typeof p === "object") for (const k of PART_KEYS) if (CATALOG[k][1].some(([id]) => id === p[k])) o[k] = p[k];
  return o;
}
/** the cache key of the body kit ("" for a stock car) */
export function kitKey(p) {
  p = cleanParts(p);
  return PART_KEYS.map((k) => (p[k] === DEFAULT_PARTS[k] ? "" : p[k])).join("|").replace(/^\|+$/, "");
}

// ---------------------------------------------------------------- the parts (one builder per option; P = paint soup, T = trim soup)
const zHood = (x) => (x < 1.2 ? 0.355 : 0.37 - 0.28 * (x - 1.2));          // the hood's top at the middle, from raycasts on the GLB
const PITCH = Math.atan(0.28);

const BUILD = {
  bumper_f: {
    splitter(P, T) {
      prismY(T, [[1.68, -0.445], [2.20, -0.435], [2.235, -0.405], [2.19, -0.39], [1.68, -0.385]], -0.84, 0.84);
      for (const y of [0.835]) { box(T, [2.08, y, -0.34], [0.30, 0.022, 0.16]); box(T, [1.80, y, -0.40], [0.16, 0.022, 0.10]); }
      for (const y of [0.30]) box(T, [2.06, y, -0.405], [0.22, 0.012, 0.045]);
      mirror(T, 0);
    },
    bullbar(P, T) {
      const s = T.p.length;
      cyl(T, [2.15, -0.52, 0.045], [2.15, 0.52, 0.045], 0.024);               // top bar
      cyl(T, [2.13, -0.46, -0.30], [2.13, 0.46, -0.30], 0.02);                // bottom bar
      for (const y of [0.5, 0.18]) cyl(T, [2.14, y, 0.045], [2.12, y, -0.30], 0.02);
      cyl(T, [2.15, 0.5, 0.045], [1.80, 0.52, -0.06], 0.018);                 // stays back to the nose
      for (const y of [0.3]) cyl(T, [2.14, y, 0.07], [2.235, y, 0.07], 0.062, 0.062, 10);   // spot lamps
      mirror(T, s);
    },
    skid(P, T) {
      prismY(T, [[1.52, -0.50], [2.04, -0.485], [2.13, -0.43], [2.13, -0.375], [1.52, -0.43]], -0.72, 0.72);
      for (const y of [0.52, 0.0]) for (const x of [1.78, 2.0]) cyl(T, [x, y, -0.485], [x, y, -0.51], 0.025, 0.025, 6);
      mirror(T, 0);
    },
  },
  bumper_r: {
    diffuser(P, T) {
      const s = T.p.length;
      prismY(T, [[-1.62, -0.50], [-2.10, -0.445], [-2.12, -0.405], [-1.62, -0.44]], -0.78, 0.78);
      for (const y of [0.13, 0.40, 0.66]) prismY(T, [[-1.64, -0.50], [-2.10, -0.445], [-2.10, -0.30], [-1.64, -0.43]], y - 0.011, y + 0.011);
      mirror(T, s);
      prismY(T, [[-1.62, -0.50], [-2.10, -0.445], [-2.10, -0.30], [-1.64, -0.43]], -0.011, 0.011);
    },
    guard(P, T) {
      prismY(T, [[-1.56, -0.505], [-2.02, -0.505], [-2.09, -0.43], [-2.09, -0.38], [-1.56, -0.44]], -0.74, 0.74);
      const s = T.p.length;
      box(T, [-2.075, 0.55, -0.30], [0.05, 0.05, 0.16]); box(T, [-2.11, 0.55, -0.22], [0.12, 0.05, 0.04]);   // tow loops
      mirror(T, s);
    },
  },
  wing: {
    ducktail(P, T) {
      prismY(P, [[-1.78, 0.495], [-2.02, 0.54], [-2.06, 0.585], [-2.03, 0.595], [-1.78, 0.57]], -0.68, 0.68);
      for (const s of [1, -1]) box(P, [-1.92, s * 0.69, 0.575], [0.30, 0.016, 0.085]);
    },
    rally(P, T) {
      const s = T.p.length;
      box(T, [-1.80, 0.34, 0.69], [0.06, 0.045, 0.40], [0, 0.12, 0]);
      mirror(T, s);
      prismY(P, [[-1.66, 0.858], [-1.84, 0.905], [-2.03, 0.875], [-2.03, 0.845], [-1.84, 0.85]], -0.70, 0.70);
      box(T, [-2.045, 0, 0.885], [0.025, 1.40, 0.06]);                              // gurney lip
      for (const side of [1, -1]) prismY(P, [[-1.60, 0.80], [-2.09, 0.80], [-2.09, 0.975], [-1.72, 0.935]], side * 0.705, side * 0.725);
    },
    gt(P, T) {
      for (const side of [1, -1]) {
        cyl(T, [-1.74, side * 0.42, 0.50], [-1.80, side * 0.42, 0.76], 0.026, 0.026, 8);
        cyl(T, [-1.80, side * 0.42, 0.76], [-1.96, side * 0.42, 0.945], 0.026, 0.026, 8);
        prismY(P, [[-1.66, 0.85], [-2.30, 0.85], [-2.30, 1.095], [-1.76, 1.04]], side * 0.80, side * 0.82);
      }
      prismY(P, [[-1.74, 0.955], [-1.97, 1.01], [-2.22, 0.99], [-2.22, 0.96], [-1.97, 0.955]], -0.80, 0.80);          // main plane
      prismY(P, [[-1.90, 1.045], [-2.02, 1.075], [-2.14, 1.06], [-2.14, 1.045]], -0.70, 0.70);                       // upper flap
      box(T, [-2.235, 0, 0.995], [0.025, 1.58, 0.05]);                                                                // gurney
    },
  },
  hood: {
    vented(P, T) {
      const s = T.p.length;
      for (const x of [1.30, 1.40, 1.50, 1.60]) box(T, [x, 0.36, zHood(x) + 0.012], [0.05, 0.26, 0.04], [0, PITCH - 0.55, 0]);
      box(T, [1.47, 0.36, zHood(1.47) - 0.008], [0.36, 0.28, 0.02], [0, PITCH, 0]);
      for (const [x, y] of [[1.05, 0.5], [1.80, 0.34]]) cyl(T, [x, y, zHood(x) - 0.01], [x, y, zHood(x) + 0.035], 0.013, 0.013, 6);
      mirror(T, s);
    },
    scoop(P, T) {
      prismY(P, [[1.08, 0.31], [1.62, 0.195], [1.62, 0.385], [1.30, 0.455], [1.08, 0.36]], -0.22, 0.22);
      box(T, [1.628, 0, 0.30], [0.016, 0.31, 0.11]);                                // the dark mouth
    },
  },
  skirts: {
    sport(P, T) {
      prismX(P, [[0.84, -0.27], [0.925, -0.28], [0.965, -0.43], [0.915, -0.495], [0.84, -0.46]], -0.82, 0.74);
      mirror(P, 0);
    },
    rally(P, T) {
      prismX(P, [[0.84, -0.26], [0.935, -0.27], [0.975, -0.44], [0.93, -0.505], [0.84, -0.46]], -0.82, 0.74);
      prismX(T, [[0.93, -0.40], [0.985, -0.43], [0.96, -0.54], [0.895, -0.54]], -0.80, 0.72);
      mirror(P, 0); mirror(T, 0);
    },
  },
  flares: {
    wide(P, T) {
      for (const hx of [1.2, -1.32]) {
        const s = P.p.length;
        arc(P, hx, -0.26, 0.45, (12 * Math.PI) / 180, (168 * Math.PI) / 180, 9, [[0, 0.91], [0, 0.985], [0.045, 1.02], [0.12, 1.02], [0.14, 0.985], [0.14, 0.91]]);
        mirror(P, s);
      }
    },
  },
  mirrors: {
    aero(P, T) {
      const s = P.p.length;
      box(P, [0.67, 0.99, 0.43], [0.15, 0.10, 0.012], [0, 0, 0.12]);
      box(P, [0.67, 0.99, 0.27], [0.15, 0.10, 0.012], [0, 0, 0.12]);
      box(P, [0.655, 1.045, 0.35], [0.17, 0.010, 0.17]);
      mirror(P, s);
    },
  },
  roof: {
    scoop(P, T) {
      prismY(P, [[-0.04, 0.80], [0.40, 0.80], [0.40, 0.935], [0.14, 0.97], [-0.04, 0.84]], -0.17, 0.17);
      box(T, [0.405, 0, 0.875], [0.016, 0.24, 0.07]);
    },
    pod(P, T) {
      box(T, [0.12, 0, 0.835], [0.12, 0.98, 0.04]);
      for (const y of [0.37, 0.125]) { cyl(T, [0.10, y, 0.905], [0.30, y, 0.905], 0.07, 0.07, 10); cyl(T, [0.14, y, 0.82], [0.14, y, 0.88], 0.02, 0.02, 6); }
      mirror(T, 0);
    },
    rack(P, T) {
      const s = T.p.length;
      box(T, [-0.30, 0.52, 0.875], [1.35, 0.03, 0.03]);
      for (const x of [-0.85, -0.3, 0.2]) box(T, [x, 0.52, 0.835], [0.035, 0.035, 0.09]);
      mirror(T, s);
      for (const x of [-0.95, -0.02, 0.28]) box(T, [x, 0, 0.885], [0.03, 1.08, 0.022]);
    },
  },
  mudflaps: {
    flaps(P, T) {
      for (const x of [0.80, -1.70]) { const s = T.p.length; box(T, [x, 0.81, -0.37], [0.014, 0.25, 0.28]); mirror(T, s); }
    },
    wide(P, T) {
      for (const x of [0.78, -1.72]) {
        const s = T.p.length;
        box(T, [x, 0.81, -0.37], [0.016, 0.34, 0.34]); box(T, [x - 0.012, 0.81, -0.525], [0.014, 0.34, 0.05]);
        mirror(T, s);
      }
    },
  },
  exhaust: {
    single(P, T) { cyl(T, [-1.88, -0.30, -0.335], [-2.08, -0.30, -0.335], 0.052, 0.058, 10); },
    dual(P, T) { const s = T.p.length; cyl(T, [-1.88, 0.30, -0.335], [-2.08, 0.30, -0.335], 0.05, 0.056, 10); mirror(T, s); },
    quad(P, T) { for (const y of [0.17, 0.40]) { const s = T.p.length; cyl(T, [-1.88, y, -0.335], [-2.07, y, -0.335], 0.036, 0.04, 8); mirror(T, s); } },
  },
};

// ---------------------------------------------------------------- kits (cached, shared by every car with the same options)
const kits = new Map();
/** -> {paint, trim, drop: {wing, mirrors}} for these parts; geometry is built once per distinct combination */
export function kitFor(parts) {
  const p = cleanParts(parts), key = kitKey(p);
  let kit = kits.get(key);
  if (kit) return kit;
  const P = soup(), T = soup();
  for (const k of PART_KEYS) { const f = BUILD[k] && BUILD[k][p[k]]; if (f) f(P, T); }
  kit = { key, paint: toGeometry(P), trim: toGeometry(T), drop: { wing: p.wing !== "stock", mirrors: p.mirrors === "none" } };
  if (kit.paint) ensureRest(kit.paint);                // so the livery decals project onto the new paint surfaces too
  kits.set(key, kit);
  return kit;
}

// stock triangles that an option removes: a copy of the shell geometry that shares every vertex buffer and only has a shorter index
const cuts = new WeakMap();      // geometry -> Map(dropKey -> geometry)
function dropTest(name, drop) {
  const W = PID.wing;
  return (cx, cy, cz) => {
    if (drop.wing && name === "trim" && classify(name, cx, cy, cz) === W) return true;
    if (drop.mirrors && (name === "paint" || name === "trim") && Math.abs(cy) > 0.9 && cz > 0.27 && cx > 0.45 && cx < 0.85) return true;
    return false;
  };
}
function trimmed(geo, name, drop) {
  const dk = (drop.wing ? "w" : "") + (drop.mirrors ? "m" : "");
  let m = cuts.get(geo);
  if (!m) cuts.set(geo, (m = new Map()));
  let g = m.get(dk);
  if (g) return g;
  const pos = geo.attributes.position, ix = geo.index, n = ix ? ix.count : pos.count, out = [], test = dropTest(name, drop);
  const at = (i) => (ix ? ix.getX(i) : i);
  for (let t = 0; t < n; t += 3) {
    const a = at(t), b = at(t + 1), c = at(t + 2);
    if (test((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3)) continue;
    out.push(a, b, c);
  }
  g = new THREE.BufferGeometry();
  for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
  g.setIndex(new THREE.BufferAttribute(pos.count > 65535 ? new Uint32Array(out) : new Uint16Array(out), 1));
  g.boundingSphere = geo.boundingSphere; g.boundingBox = geo.boundingBox;
  m.set(dk, g);
  return g;
}

/** Fit the kit onto a car's shell (the cloned GLB body, before the car's materials are cloned): replaces stock triangles where an
 *  option removes them and adds the kit meshes with the shell's own paint / trim materials. -> number of meshes added */
export function applyParts(shell, parts) {
  const kit = kitFor(parts);
  if (!kit.key) return 0;
  let paintMat = null, trimMat = null;
  const stock = [];
  shell.traverse((o) => { if (o.isMesh && o.material && (o.material.name === "paint" || o.material.name === "trim")) stock.push(o); });
  for (const o of stock) {
    if (o.material.name === "paint") paintMat = o.material; else trimMat = o.material;
    if (kit.drop.wing || kit.drop.mirrors) {
      const dr = { wing: kit.drop.wing && o.material.name === "trim", mirrors: kit.drop.mirrors };
      if (dr.wing || dr.mirrors) o.geometry = trimmed(o.geometry, o.material.name, dr);
    }
  }
  let n = 0;
  for (const [geo, mat, name] of [[kit.paint, paintMat, "paint"], [kit.trim, trimMat, "trim"]]) {
    if (!geo || !mat) continue;
    const m = new THREE.Mesh(geo, mat);
    m.name = "kit_" + name; m.castShadow = true; m.receiveShadow = false;
    shell.add(m); n++;
  }
  return n;
}
