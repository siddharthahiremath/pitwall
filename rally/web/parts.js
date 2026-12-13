// PITWALL Rally: customisable body parts for the rally car (front/rear bumper, wing, hood, skirts, flares, mirrors, roof, mudflaps,
// exhaust). Built procedurally to the rally_car.glb's proportions (metres, car frame: +X forward, +Y left, +Z up).
//
// Cost model: every part of a kit goes into ONE paint geometry and ONE trim geometry, cached per kit key, so a car adds at most two
// draw calls and every car with the same options shares the buffers. The meshes are children of the car's shell and use the car's
// own cloned "paint" / "trim" materials, so the damage system (damage.js: panels.js sorts each triangle into a panel by position)
// and the livery projector (the paint geometry carries aRest/aRestN) treat them like the stock body. Chrome and lamp lenses are in the
// trim geometry with a finish in the vertex colour (partgeo.js, kitfx.js), so they need no material or draw call of their own.
// Options that replace stock geometry (no wing, a different wing, other mirrors) drop those stock triangles into a cached copy of the shell
// mesh that shares all vertex buffers (only the index differs).
import * as THREE from "three";
import { ensureRest } from "./livery_fx.js";
import { classify, PID } from "./panels.js";
import { lampGeo } from "./lamps.js";
import { soup, box, rbox, rrect, cyl, tube, bar, sweep, smooth, foil, revolve, bolt, finish, frame, loft, prismX, prismY, prismZ, arc, mirror, toGeometry, CHROME, LENS } from "./partgeo.js";

/** the options: key -> [label, [[id, label], ...]]. The first id of each is stock. rally/livery.py has the same lists. */
export const CATALOG = {
  bumper_f: ["Front bumper", [["stock", "Stock"], ["splitter", "Rally splitter"], ["bullbar", "Bull bar"], ["skid", "Skid plate"]]],
  bumper_r: ["Rear bumper", [["stock", "Stock"], ["diffuser", "Diffuser"], ["guard", "Rally guard"]]],
  wing: ["Rear wing", [["stock", "Stock"], ["none", "None"], ["ducktail", "Ducktail"], ["rally", "Tall rally wing"], ["gt", "Big GT wing"], ["biplane", "Biplane"]]],
  hood: ["Hood", [["stock", "Stock"], ["vented", "Vented"], ["scoop", "Scoop"], ["ram", "Twin ram"]]],
  skirts: ["Side skirts", [["none", "None"], ["sport", "Sport"], ["rally", "Rally guard"]]],
  flares: ["Fender flares", [["stock", "Stock"], ["wide", "Wide arches"], ["riveted", "Riveted"]]],
  mirrors: ["Mirrors", [["stock", "Stock"], ["aero", "Aero fins"], ["slim", "Slim racing"], ["none", "None"]]],
  roof: ["Roof", [["none", "Plain"], ["scoop", "Air scoop"], ["vent", "Vent hatch"], ["pod", "Light pod"], ["rack", "Roof rack"]]],
  mudflaps: ["Mudflaps", [["none", "None"], ["flaps", "Flaps"], ["wide", "Big flaps"]]],
  exhaust: ["Exhaust tip", [["none", "Hidden"], ["single", "Single"], ["dual", "Dual"], ["quad", "Quad"]]],
  headlights: ["Headlights", [["stock", "Stock"], ["twin", "Round rally twins"], ["led", "LED strip"], ["proj", "Projector pods"], ["taped", "Taped stage lamps"]]],
  taillights: ["Taillights", [["stock", "Stock"], ["bar", "LED light bar"], ["round", "Round twin lamps"], ["blades", "LED blades"], ["smoked", "Smoked lenses"]]],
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

// ---------------------------------------------------------------- shared pieces
const zHood = (x) => (x < 1.2 ? 0.355 : 0.37 - 0.28 * (x - 1.2));          // the hood's top at the middle, from raycasts on the GLB
const PITCH = Math.atan(0.28);
const rad = (d) => (d * Math.PI) / 180;

/** a driving lamp / roof lamp looking along +X at c: a bracket, a housing, a chrome bezel and a lit lens */
function lamp(T, c, r = 0.066, depth = 0.075) {
  const o = [c[0] - depth, c[1], c[2]];
  revolve(T, [[0, 0], [0, r * 0.9]], o, [-1, 0, 0], 12);                                     // the back
  revolve(T, [[depth * 1.0, r * 0.97], [depth * 0.55, r], [0, r * 0.9]], o, [1, 0, 0], 12);       // the housing wall (runs back: faces out)
  finish(T, CHROME, () => {
    revolve(T, [[depth, r * 0.80], [depth + 0.004, r * 0.86], [depth + 0.004, r * 1.02]], o, [1, 0, 0], 12);          // the bezel
    revolve(T, [[depth + 0.004, r * 1.02], [depth, r * 1.0]], o, [1, 0, 0], 12);
  });
  finish(T, LENS, () => revolve(T, [[depth + 0.016, 0], [depth + 0.008, r * 0.5], [depth, r * 0.82]], o, [1, 0, 0], 12));    // the lens, a shallow dome
  cyl(T, [c[0] - depth * 0.5, c[1], c[2] - r * 0.9], [c[0] - depth * 0.5, c[1], c[2] - r * 1.5], 0.012, 0.016, 6);    // the stem
}

/** an air scoop looking along +X (local frame: origin on the surface, x forward, z up): a rounded body that rises to an opening,
 *  with a lip round the mouth, a dark inside and two vanes; o: {L (length), W (width), H (height)} */
function scoop(P, T, o) {
  const { L, W, H } = o, x1 = L / 2;
  const ring = (t) => {                                                  // t 0..1 from the blended tail to the mouth: a crowned, tapering oval section
    const h = H * (0.03 + 0.97 * Math.pow(t, 1.2)), w = W * (0.4 + 0.6 * Math.sqrt(t)), r = Math.min(w, h) * (0.5 - 0.1 * t);
    return rrect(w, h, r, 3).map(([u, v]) => [-L / 2 + t * L - 0.04 * (1 - t) * 0 + (t > 0.9 ? 0.012 * (1 - (v / h + 0.5)) : 0), u, v + h / 2 - 0.004]);
  };
  loft(P, [0, 0.12, 0.3, 0.52, 0.74, 0.9, 1].map(ring));
  const skirt = (t, k) => rrect(W * (0.62 + 0.5 * Math.sqrt(t)) * k, 0.034, 0.016, 3).map(([u, v]) => [-L / 2 - 0.03 + t * (L + 0.03), u, v + 0.004]);       // a fillet skirt: the base flares out into the panel
  loft(P, [0, 0.25, 0.6, 1].map((t) => skirt(t, 1.22)));
  rbox(T, [x1 + 0.006, 0, H * 0.46], [0.012, W * 0.7, H * 0.62], 0.024);                                    // the dark mouth
  rbox(P, [x1 + 0.012, 0, H * 0.93], [0.03, W * 0.8, 0.016], 0.007);                                         // the upper lip
  rbox(P, [x1 + 0.012, 0, 0.012], [0.03, W * 0.84, 0.018], 0.007);                                           // the lower lip
  for (const s of [-1, 0, 1]) rbox(T, [x1 - 0.03, s * W * 0.22, H * 0.46], [0.07, 0.008, H * 0.5], 0.002);   // vanes
}

/** two bonnet pins (chrome pin, dark clip loop) near the front corners of the hood */
function hoodPins(T) {
  for (const sd of [1, -1]) {
    const x = 1.2, y = sd * 0.5, z = zHood(x) - 0.004;
    bolt(T, [x, y, z], [0, 0, 1], 0.009, 0.014);
    cyl(T, [x, y + 0.012, z + 0.012], [x, y - 0.012, z + 0.012], 0.0035, 0.0035, 5);
  }
}

/** draw fn() in the same local frame in both soups (paint and trim) */
const both = (P, T, m, fn) => frame(P, m, () => frame(T, m, fn));

/** a rounded body-coloured fairing, an oval in section along x (mirror housings); w, h in y, z */
function pod(P, c, len, w, h, taper = 0.55) {
  const ring = (x, k) => rrect(w * k, h * k, Math.min(w, h) * k * 0.45, 2).map(([u, v]) => [c[0] + x, c[1] + u, c[2] + v]);
  loft(P, [ring(-len / 2, taper), ring(-len * 0.22, 0.95), ring(len * 0.12, 1), ring(len / 2, 0.45)]);
}

// ---------------------------------------------------------------- the parts (one builder per option; P = paint soup, T = trim soup)
const BUILD = {
  bumper_f: {
    splitter(P, T) {
      const s = T.p.length;
      prismZ(T, [[1.66, -0.80], [1.98, -0.86], [2.16, -0.74], [2.25, -0.46], [2.25, 0.46], [2.16, 0.74], [1.98, 0.86], [1.66, 0.80]], -0.458, -0.428);
      rbox(T, [2.245, 0, -0.418], [0.05, 0.96, 0.034], 0.012, [0, -0.35, 0]);                                    // the up-turned lip
      for (const y of [0.17, 0.42]) prismY(T, [[1.86, -0.43], [2.20, -0.43], [2.215, -0.385], [2.12, -0.345], [1.86, -0.37]], y - 0.007, y + 0.007);   // strakes
      for (const [x, y] of [[1.92, 0.28], [2.12, 0.28], [1.92, 0.6], [2.1, 0.6]]) bolt(T, [x, y, -0.458], [0, 0, -1], 0.012, 0.008);
      mirror(T, s);
      const e = P.p.length;
      prismZ(P, [[1.66, 0.80], [1.98, 0.86], [2.14, 0.77], [2.21, 0.64], [2.225, 0.55], [2.205, 0.55], [2.195, 0.64], [2.13, 0.755], [1.98, 0.846], [1.66, 0.786]].reverse(), -0.458, -0.408);   // endplates ride the splitter's edge
      mirror(P, e);
      for (const sd of [1, -1]) cyl(T, [1.9, sd * 0.5, -0.43], [1.84, sd * 0.5, -0.3], 0.012, 0.014, 6);          // stays up to the bumper
    },
    bullbar(P, T) {
      const s = T.p.length;
      tube(T, [[1.99, 0.52, -0.38], [2.14, 0.52, -0.33], [2.2, 0.5, -0.17], [2.2, 0.46, 0.0], [2.2, 0.36, 0.06], [2.2, 0.16, 0.08], [2.2, 0.0, 0.08]], 0.026, 10, 4);   // the hoop
      tube(T, [[2.0, 0.5, -0.4], [2.15, 0.44, -0.395], [2.2, 0.2, -0.395], [2.2, 0, -0.395]], 0.02, 8, 4);                              // the lower rail
      tube(T, [[2.2, 0.0, -0.395], [2.225, 0.0, -0.2], [2.2, 0.0, 0.08]], 0.02, 8, 3);                                                 // the centre post
      tube(T, [[2.2, 0.28, 0.07], [2.2, 0.28, -0.1], [2.2, 0.27, -0.39]], 0.016, 8, 2);
      rbox(T, [2.045, 0.52, -0.355], [0.018, 0.1, 0.16], 0.008);
      for (const [y, z] of [[0.48, -0.41], [0.56, -0.41], [0.48, -0.30], [0.56, -0.30]]) bolt(T, [2.055, y, z], [1, 0, 0], 0.011, 0.008);
      mirror(T, s);
      const s2 = T.p.length;
      lamp(T, [2.205, 0.26, 0.145], 0.068, 0.08);
      mirror(T, s2);
    },
    skid(P, T) {
      const s = T.p.length;
      prismZ(T, [[1.52, -0.70], [2.0, -0.72], [2.12, -0.60], [2.14, 0.0], [2.14, 0.0], [2.12, 0.60], [2.0, 0.72], [1.52, 0.70]].filter((q, i) => i !== 4), -0.515, -0.47);
      rbox(T, [2.115, 0, -0.43], [0.07, 1.22, 0.04], 0.014, [0, -0.7, 0]);                                         // the nose, bent up
      for (const y of [0.2, 0.4, 0.6]) rbox(T, [1.82, y, -0.52], [0.5, 0.034, 0.016], 0.007);                      // ribs
      for (const [x, y] of [[1.6, 0.5], [1.9, 0.5], [1.6, 0.2], [1.9, 0.2], [2.04, 0.55], [1.6, 0.66]]) bolt(T, [x, y, -0.515], [0, 0, -1], 0.014, 0.008);
      mirror(T, s);
      finish(T, CHROME, () => tube(T, [[2.1, -0.075, -0.44], [2.22, -0.075, -0.44], [2.27, 0, -0.44], [2.22, 0.075, -0.44], [2.1, 0.075, -0.44]], 0.013, 8, 4));     // tow hook
    },
  },
  bumper_r: {
    diffuser(P, T) {
      prismY(T, [[-1.60, -0.50], [-2.12, -0.43], [-2.145, -0.395], [-2.12, -0.395], [-1.60, -0.462]], -0.74, 0.74);
      for (const y of [-0.62, -0.42, -0.21, 0, 0.21, 0.42, 0.62]) prismY(T, [[-1.62, -0.498], [-2.12, -0.43], [-2.12, -0.27], [-1.92, -0.33]], y - 0.007, y + 0.007);
      for (const sd of [1, -1]) prismY(T, [[-1.58, -0.50], [-2.15, -0.43], [-2.15, -0.2], [-1.7, -0.3]], sd * 0.745 - 0.008, sd * 0.745 + 0.008);
      rbox(T, [-2.15, 0, -0.395], [0.05, 1.46, 0.02], 0.008);                                                      // the trailing lip
      for (const [x, y] of [[-1.72, 0.3], [-1.72, -0.3], [-1.95, 0.5], [-1.95, -0.5]]) bolt(T, [x, y, -0.5], [0, 0, -1], 0.012, 0.007);
    },
    guard(P, T) {
      const s = T.p.length;
      prismZ(T, [[-1.56, -0.70], [-2.0, -0.72], [-2.1, -0.6], [-2.1, 0.6], [-2.0, 0.72], [-1.56, 0.70]], -0.52, -0.48);
      rbox(T, [-2.095, 0, -0.43], [0.06, 1.2, 0.05], 0.014, [0, 0.7, 0]);
      for (const y of [0.18, 0.4]) rbox(T, [-1.8, y, -0.527], [0.5, 0.03, 0.014], 0.006);
      for (const [x, y] of [[-1.7, 0.55], [-1.95, 0.55], [-1.7, 0.2], [-1.95, 0.2]]) bolt(T, [x, y, -0.52], [0, 0, -1], 0.013, 0.008);
      mirror(T, s);
      for (const sd of [1, -1]) finish(T, CHROME, () => tube(T, [[-2.03, sd * 0.5, -0.4], [-2.16, sd * 0.5, -0.4], [-2.2, sd * 0.5, -0.33], [-2.16, sd * 0.5, -0.27], [-2.03, sd * 0.5, -0.27]], 0.014, 8, 3));
    },
  },
  wing: {
    ducktail(P, T) {
      prismY(P, [[-1.77, 0.495], [-1.97, 0.54], [-2.06, 0.6], [-2.075, 0.63], [-2.02, 0.625], [-1.77, 0.575]], -0.68, 0.68);
      for (const s of [1, -1]) prismY(P, [[-1.80, 0.50], [-2.05, 0.56], [-2.075, 0.665], [-1.92, 0.62]], s * 0.68 - (s > 0 ? 0 : 0.014), s * 0.68 + (s > 0 ? 0.014 : 0));
      rbox(T, [-2.07, 0, 0.628], [0.02, 1.3, 0.016], 0.005);
    },
    rally(P, T) {
      for (const sd of [1, -1]) {
        prismZ(T, foil(-1.745, sd * 0.34, 0.09, 0.17).map(([x, y]) => [x, y]), 0.5, 0.835);                         // aerofoil uprights
        rbox(T, [-1.80, sd * 0.34, 0.505], [0.15, 0.07, 0.016], 0.006);
        for (const [x, y] of [[-1.85, 0.31], [-1.85, 0.37], [-1.75, 0.31], [-1.75, 0.37]]) bolt(T, [x, y, 0.512], [0, 0, 1], 0.009, 0.006);
      }
      prismY(P, foil(-1.64, 0.865, 0.40, 0.075, 0.06), -0.70, 0.70);                                               // the main plane
      prismY(P, foil(-1.82, 0.945, 0.22, 0.05, 0.08), -0.62, 0.62);                                                // the upper flap
      rbox(T, [-2.035, 0, 0.887], [0.018, 1.4, 0.042], 0.006);
      for (const sd of [1, -1]) {
        prismY(P, [[-1.58, 0.80], [-1.96, 0.79], [-2.10, 0.81], [-2.10, 1.0], [-1.92, 1.015], [-1.66, 0.94]], sd * 0.705 - 0.01, sd * 0.705 + 0.01);
        rbox(T, [-1.85, sd * 0.722, 1.0], [0.4, 0.008, 0.014], 0.004);                                               // the edge strip
        for (const x of [-1.76, -1.86, -1.96]) rbox(T, [x, sd * 0.717, 0.89], [0.022, 0.008, 0.1], 0.003);          // louvres
      }
    },
    gt(P, T) {
      for (const sd of [1, -1]) {
        sweep(T, smooth([[-1.74, sd * 0.42, 0.50], [-1.77, sd * 0.42, 0.66], [-1.85, sd * 0.42, 0.80], [-1.96, sd * 0.42, 0.915], [-2.0, sd * 0.42, 0.94]], 4), rrect(0.02, 0.07, 0.006, 1), null, [0, 1, 0]);   // swan necks
        rbox(T, [-1.74, sd * 0.42, 0.505], [0.16, 0.08, 0.016], 0.006);
        for (const [x, y] of [[-1.80, 0.38], [-1.80, 0.46], [-1.68, 0.38], [-1.68, 0.46]]) bolt(T, [x, sd * y, 0.512], [0, 0, 1], 0.009, 0.006);
        prismY(P, [[-1.66, 0.85], [-2.04, 0.84], [-2.32, 0.88], [-2.32, 1.10], [-1.9, 1.12], [-1.72, 1.04]], sd * 0.805 - 0.01, sd * 0.805 + 0.01);   // endplates
        rbox(T, [-2.0, sd * 0.822, 1.1], [0.6, 0.008, 0.014], 0.004);
        prismY(P, [[-1.66, 0.97], [-1.82, 0.97], [-1.74, 1.03]], sd * 0.84 - 0.006, sd * 0.84 + 0.006);               // dive plane
      }
      prismY(T, foil(-1.74, 0.962, 0.48, 0.07, 0.05, 8), -0.80, 0.80);                                              // the main plane, carbon
      prismY(P, foil(-1.74, 0.962, 0.48, 0.07, 0.05, 8), -0.14, 0.14);                                              // a body-colour centre section
      prismY(P, foil(-1.88, 1.07, 0.28, 0.05, 0.08), -0.72, 0.72);                                                  // the upper flap
      rbox(T, [-2.215, 0, 0.995], [0.02, 1.6, 0.05], 0.006);
    },
    biplane(P, T) {
      for (const sd of [1, -1]) {
        for (const y0 of [0.30]) {
          prismZ(T, foil(-1.72, sd * y0, 0.09, 0.15), 0.5, 0.9);
          rbox(T, [-1.78, sd * y0, 0.505], [0.15, 0.07, 0.016], 0.006);
          for (const [x, y] of [[-1.83, -0.03], [-1.83, 0.03], [-1.73, -0.03], [-1.73, 0.03]]) bolt(T, [x, sd * y0 + y, 0.512], [0, 0, 1], 0.009, 0.006);
        }
        prismY(P, [[-1.58, 0.80], [-2.04, 0.78], [-2.22, 0.82], [-2.22, 1.16], [-1.9, 1.17], [-1.66, 1.0]], sd * 0.745 - 0.01, sd * 0.745 + 0.01);
        rbox(T, [-1.9, sd * 0.762, 1.17], [0.6, 0.008, 0.014], 0.004);
      }
      prismY(P, foil(-1.64, 0.88, 0.40, 0.07, 0.07), -0.74, 0.74);                                                  // the lower element
      prismY(P, foil(-1.72, 1.08, 0.30, 0.06, 0.09), -0.74, 0.74);                                                  // the upper element
      rbox(T, [-2.035, 0, 0.9], [0.018, 1.46, 0.04], 0.006);
      rbox(T, [-2.01, 0, 1.105], [0.018, 1.46, 0.036], 0.006);
    },
  },
  hood: {
    vented(P, T) {
      for (const sd of [1, -1]) {
        both(P, T, { p: [1.42, sd * 0.36, zHood(1.42) - 0.012], r: [0, PITCH, 0] }, () => {
          rbox(T, [0, 0, 0.004], [0.36, 0.25, 0.014], 0.004);                                                      // the dark recess
          for (let i = 0; i < 7; i++) {                                                                            // louvre slats
            const x = -0.135 + i * 0.045;
            prismY(T, [[x + 0.015, 0.006], [x - 0.015, 0.006], [x - 0.022, 0.022], [x + 0.002, 0.036]], -0.105, 0.105);
          }
          for (const dy of [-1, 1]) rbox(P, [0, dy * 0.132, 0.013], [0.4, 0.02, 0.026], 0.008);                       // raised frame
          for (const dx of [-1, 1]) rbox(P, [dx * 0.19, 0, 0.013], [0.02, 0.28, 0.026], 0.008);
        });
        frame(T, { p: [1.84, sd * 0.3, zHood(1.84) - 0.012], r: [0, PITCH, 0] }, () => { finish(T, CHROME, () => cyl(T, [0, 0, 0], [0, 0, 0.04], 0.011, 0.011, 8)); rbox(T, [0.0, 0, 0.044], [0.05, 0.012, 0.01], 0.003); });
        frame(T, { p: [1.06, sd * 0.52, zHood(1.06) - 0.012] }, () => { finish(T, CHROME, () => cyl(T, [0, 0, 0], [0, 0, 0.04], 0.011, 0.011, 8)); rbox(T, [0, 0, 0.044], [0.05, 0.012, 0.01], 0.003); });
      }
    },
    scoop(P, T) {
      both(P, T, { p: [1.37, 0, zHood(1.37) - 0.015], r: [0, PITCH * 0.55, 0] }, () => scoop(P, T, { L: 0.54, W: 0.42, H: 0.15 }));
      hoodPins(T);
    },
    ram(P, T) {
      for (const sd of [1, -1]) {
        both(P, T, { p: [1.40, sd * 0.2, zHood(1.40) - 0.014], r: [0, PITCH * 0.6, 0] }, () => scoop(P, T, { L: 0.46, W: 0.22, H: 0.1 }));
      }
      hoodPins(T);
    },
  },
  skirts: {
    sport(P, T) {
      const s = P.p.length, t = T.p.length;
      skirt(P, 1, false);
      rbox(T, [0.0, 0.935, -0.497], [1.4, 0.07, 0.014], 0.005);
      mirror(P, s); mirror(T, t);
    },
    rally(P, T) {
      const s = P.p.length, t = T.p.length;
      skirt(P, 1.15, true);
      rbox(T, [0.0, 0.97, -0.46], [1.5, 0.03, 0.12], 0.01);                                                         // the rock guard
      for (let i = 0; i < 9; i++) bolt(T, [-0.68 + i * 0.17, 0.99, -0.46], [0, 1, 0], 0.011, 0.007);
      mirror(P, s); mirror(T, t);
    },
  },
  flares: {
    wide(P, T) { flares(P, T, false); },
    riveted(P, T) { flares(P, T, true); },
  },
  mirrors: {
    aero(P, T) {
      const s = P.p.length;
      prismY(P, foil(0.76, 0.43, 0.17, 0.07), 0.93, 1.10);                                                           // the winglets
      prismY(P, foil(0.76, 0.27, 0.17, 0.07), 0.93, 1.10);
      pod(P, [0.7, 1.06, 0.35], 0.16, 0.17, 0.15, 0.6);                                                             // the rounded housing
      mirror(P, s);
      for (const sd of [1, -1]) {
        finish(T, CHROME, () => frame(T, { p: [0.61, sd * 1.06, 0.35] }, () => cyl(T, [0, 0, 0], [-0.004, 0, 0], 0.062, 0.062, 14)));   // the glass
        bar(T, [[0.72, sd * 0.89, 0.31], [0.71, sd * 0.97, 0.325], [0.7, sd * 1.0, 0.34]], 0.05, 0.02, 0.006, 3);   // the stalk
      }
    },
    slim(P, T) {
      for (const sd of [1, -1]) {
        pod(P, [0.66, sd * 0.99, 0.36], 0.2, 0.085, 0.1);
        bar(T, [[0.66, sd * 0.89, 0.32], [0.65, sd * 0.93, 0.33], [0.66, sd * 0.96, 0.345]], 0.07, 0.016, 0.006, 3);
        finish(T, CHROME, () => frame(T, { p: [0.55, sd * 0.99, 0.36] }, () => cyl(T, [0, 0, 0], [-0.004, 0, 0], 0.045, 0.045, 12)));       // the glass
      }
    },
  },
  roof: {
    scoop(P, T) { both(P, T, { p: [0.18, 0, 0.8] }, () => scoop(P, T, { L: 0.5, W: 0.36, H: 0.13 })); },
    vent(P, T) {
      rbox(P, [0.1, 0, 0.822], [0.5, 0.38, 0.022], 0.01);
      rbox(T, [0.1, 0, 0.834], [0.42, 0.3, 0.012], 0.004);
      for (let i = 0; i < 5; i++) prismY(T, [[0.1 - 0.17 + i * 0.085 + 0.02, 0.83], [0.1 - 0.17 + i * 0.085 - 0.02, 0.83], [0.1 - 0.17 + i * 0.085 - 0.01, 0.848], [0.1 - 0.17 + i * 0.085 + 0.01, 0.848]], -0.13, 0.13);
      for (const [x, y] of [[-0.12, 0.15], [-0.12, -0.15], [0.32, 0.15], [0.32, -0.15]]) bolt(T, [x, y, 0.833], [0, 0, 1], 0.01, 0.006);
    },
    pod(P, T) {
      const s = T.p.length;
      rbox(T, [0.12, 0, 0.845], [0.14, 1.0, 0.06], 0.022);
      bar(T, [[0.12, 0.5, 0.8], [0.12, 0.505, 0.84], [0.12, 0.51, 0.865]], 0.07, 0.02, 0.006, 2);
      for (const y of [0.4, 0.14]) lamp(T, [0.185, y, 0.9], 0.072, 0.09);
      bolt(T, [0.12, 0.5, 0.8], [0, 0, -1], 0.012, 0.006);
      mirror(T, s);
    },
    rack(P, T) {
      const s = T.p.length;
      tube(T, [[-0.86, 0.52, 0.87], [0.28, 0.52, 0.87]], 0.014, 8, 1);
      for (const x of [-0.78, -0.3, 0.2]) { cyl(T, [x, 0.52, 0.79], [x, 0.52, 0.87], 0.016, 0.016, 6); rbox(T, [x, 0.52, 0.795], [0.07, 0.07, 0.012], 0.004); bolt(T, [x, 0.52, 0.8], [0, 0, 1], 0.009, 0.006); }
      mirror(T, s);
      for (const x of [-0.95, -0.02, 0.28]) tube(T, [[x, -0.52, 0.87], [x, 0.52, 0.87]], 0.012, 8, 1);
      tube(T, [[-0.86, -0.52, 0.87], [-0.86, 0.52, 0.87]], 0.014, 8, 1);
      tube(T, [[0.28, -0.52, 0.87], [0.28, 0.52, 0.87]], 0.014, 8, 1);
    },
  },
  mudflaps: {
    flaps(P, T) { for (const x of [0.80, -1.70]) mudflap(P, T, x, 0.26, 0.3); },
    wide(P, T) { for (const x of [0.78, -1.72]) mudflap(P, T, x, 0.34, 0.38); },
  },
  exhaust: {
    single(P, T) { tip(T, -0.3, 0.05); },
    dual(P, T) { tip(T, 0.3, 0.05); tip(T, -0.3, 0.05); },
    quad(P, T) { for (const y of [0.17, 0.4, -0.17, -0.4]) tip(T, y, 0.036); },
  },
};

/** a side skirt, left side: a tapered, rounded sill extension between the wheel arches */
function skirt(P, k, deep) {
  const sec = deep ? [[0.84, -0.26], [0.935, -0.27], [0.98, -0.33], [0.985, -0.45], [0.95, -0.51], [0.84, -0.46]] : [[0.84, -0.27], [0.925, -0.28], [0.965, -0.34], [0.97, -0.44], [0.935, -0.495], [0.84, -0.46]];
  const rings = [[-0.84, 0.35], [-0.72, 1], [0.60, 1], [0.76, 0.35]].map(([x, t]) => sec.map(([y, z]) => [x, 0.84 + (y - 0.84) * t * k, -0.37 + (z + 0.37) * (0.5 + 0.5 * t)]));
  loft(P, rings);
}
/** fender flares: a swept band round each wheel arch of both sides; the rivets are on the riveted style */
function flares(P, T, riveted) {
  const sec = riveted ? [[0, 0.90], [0, 1.0], [0.01, 1.035], [0.15, 1.035], [0.155, 1.0], [0.155, 0.90]]
    : [[0, 0.90], [0.0, 0.96], [0.02, 1.0], [0.07, 1.022], [0.12, 1.012], [0.148, 0.97], [0.152, 0.90]];
  for (const hx of [1.2, -1.32]) {
    const s = P.p.length, t = T.p.length;
    arc(P, hx, -0.26, 0.45, rad(10), rad(170), 12, sec, (u) => Math.pow(Math.sin(Math.PI * u), 0.5));
    if (riveted) for (let i = 1; i < 10; i++) { const a = rad(10 + (160 * i) / 10); bolt(T, [hx + 0.53 * Math.cos(a), 1.035, -0.26 + 0.53 * Math.sin(a)], [0, 1, 0], 0.011, 0.008); }
    mirror(P, s); mirror(T, t);
  }
}
/** a mudflap behind the wheel at x: a bent rubber plate with a bracket, bolts, a weighted lip and a raised logo panel (body colour: decals land on it) */
function mudflap(P, T, x, w, h) {
  const s = T.p.length, y = 0.8, dir = x > 0 ? 1 : -1;
  sweep(T, smooth([[x, y, -0.17], [x - dir * 0.004, y, -0.3], [x - dir * 0.02, y, -0.17 - h * 0.7], [x - dir * 0.044, y, -0.17 - h]], 3), rrect(0.014, w, 0.005, 1), null, [1, 0, 0]);
  rbox(T, [x + dir * 0.004, y, -0.172], [0.05, w + 0.02, 0.03], 0.008);
  for (const dy of [-0.09, 0.09]) bolt(T, [x + dir * 0.03, y + dy, -0.172], [dir, 0, 0], 0.009, 0.006);
  rbox(T, [x - dir * 0.045, y, -0.17 - h - 0.006], [0.026, w, 0.028], 0.008);
  mirror(T, s);
  const ps = P.p.length;
  rbox(P, [x - dir * 0.017, y, -0.17 - h * 0.48], [0.008, w * 0.62, h * 0.36], 0.004);
  mirror(P, ps);
}
/** an exhaust tip pointing back at y: brushed metal with a rolled lip and a dark bore */
function tip(T, y, r) {
  const o = [-1.9, y, -0.335], a = [-1, 0, 0], L = 0.17, ri = r * 0.84;
  finish(T, CHROME, () => {
    revolve(T, [[L, r * 1.1], [L * 0.8, r], [0, r]], o, a, 12);                       // the outside, flared at the end
    revolve(T, [[L, ri], [L, r * 1.1]], o, a, 12);                                    // the rolled lip
    cyl(T, [-1.93, y, -0.335 + r * 0.9], [-1.93, y, -0.335 + r * 2.2], 0.012, 0.012, 6);   // the hanger
  });
  revolve(T, [[L - 0.12, ri], [L, ri]], o, a, 12);                                    // the dark bore
  revolve(T, [[L - 0.12, 0], [L - 0.12, ri]], o, a, 12);
}

// ---------------------------------------------------------------- kits (cached, shared by every car with the same options)
const kits = new Map();
/** -> {paint, trim, drop: {wing, mirrors}, special} for these parts; geometry is built once per distinct combination */
export function kitFor(parts) {
  const p = cleanParts(parts), key = kitKey(p);
  let kit = kits.get(key);
  if (kit) return kit;
  const P = soup(), T = soup();
  for (const k of PART_KEYS) { const f = BUILD[k] && BUILD[k][p[k]]; if (f) f(P, T); }
  kit = { key, paint: toGeometry(P), trim: toGeometry(T, T.colored), drop: { wing: p.wing !== "stock", mirrors: p.mirrors === "none" || p.mirrors === "slim" }, special: T.colored, tris: (P.p.length + T.p.length) / 9 };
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
/** a white vertex-colour attribute on the stock trim geometry (shared, made once): a trim material with vertexColors on would draw black without one */
function whiten(geo) {
  if (geo.attributes.color) return;
  geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3));
}

/** Fit the kit onto a car's shell (the cloned GLB body, before the car's materials are cloned): replaces stock triangles where an
 *  option removes them and adds the kit meshes with the shell's own paint / trim materials. -> {meshes, special} (special: the trim
 *  has chrome / lens finishes, so after the materials are cloned call finishTrim()) */
export function applyParts(shell, parts) {
  const kit = kitFor(parts);
  if (!kit.key) return { meshes: 0, special: false, lamps: false };
  let paintMat = null, trimMat = null;
  const stock = [];
  shell.traverse((o) => { if (o.isMesh && o.material && (o.material.name === "paint" || o.material.name === "trim")) stock.push(o); });
  for (const o of stock) {
    if (o.material.name === "paint") paintMat = o.material; else trimMat = o.material;
    if (kit.drop.wing || kit.drop.mirrors) {
      const dr = { wing: kit.drop.wing && o.material.name === "trim", mirrors: kit.drop.mirrors };
      if (dr.wing || dr.mirrors) o.geometry = trimmed(o.geometry, o.material.name, dr);
    }
    if (kit.special && o.material.name === "trim") whiten(o.geometry);
  }
  const p = cleanParts(parts);
  let lamps = false;
  shell.traverse((o) => {                       // the lamp styles swap the shell's own lamp meshes for cached recoloured copies (lamps.js): no extra mesh
    const mn = o.isMesh && o.material && o.material.name, st = mn === "headlight" ? p.headlights : mn === "brakelight" ? p.taillights : "stock";
    if (st !== "stock") { o.geometry = lampGeo(o.geometry, mn, st); lamps = true; }
  });
  let n = 0;
  for (const [geo, mat, name] of [[kit.paint, paintMat, "paint"], [kit.trim, trimMat, "trim"]]) {
    if (!geo || !mat) continue;
    const m = new THREE.Mesh(geo, mat);
    m.name = "kit_" + name; m.castShadow = true; m.receiveShadow = false;
    shell.add(m); n++;
  }
  return { meshes: n, special: kit.special, lamps };
}
