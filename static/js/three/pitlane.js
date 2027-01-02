// Pit lane scenery: one continuous pit building (open garages with a visible interior, hospitality floor, team boards),
// lane markings, box outlines, speed-limit lines, pit wall with catch fence and team pit-wall gantries.
// Everything is static and instanced / merged: about two dozen draw calls however many boxes there are.
//
// Garage local frame (what every part below is authored in): origin = garage centre on the floor, +z points at the pit lane,
// +x along the lane, y up.  Footprint 9.8 (x) x 13 (z, from -7 back wall to +6 door line) like the old solid box, so boxes and cars
// still line up.  The box centre (where cars stop for service) is at z = +9.5.
//   PARKING SPOT (push-back for long repairs): car centre local (x 0, z +0.5), nose toward +z, 5.6 x 2.0 m
//   = lateral offset -51.0 m from the track centreline (box is -42.0, door line -45.5).  CLEAR_* below is kept free of props.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export const CAR_SPOT = { x: 0, z: 0.5, length: 5.6, width: 2.0 };
const CLEAR = { x0: -1.7, x1: 1.7, z0: -3.3, z1: 4.8 };   // nothing may stand in here (the car is x +-1, z -2.3..3.3)

const TEAM_COLS = ["#ff2d3f", "#00c2ff", "#ffd60a", "#2bd96b", "#a259ff", "#ff8a3d", "#f2f2f2"];

function paint(g, hex) {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute("color", new THREE.BufferAttribute(a, 3));
  return g;
}
const cbox = (w, h, d, x, y, z, hex) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);
const ccyl = (r, h, x, y, z, hex, seg = 10) => paint(new THREE.CylinderGeometry(r, r, h, seg).translate(x, y, z), hex);
const cdrum = (r, len, x, y, z, hex) => paint(new THREE.CylinderGeometry(r, r, len, 10).rotateZ(Math.PI / 2).translate(x, y, z), hex);
const merge = (list) => mergeGeometries(list, false);
// the car's own parts (nova.js novaProp at the far level of detail), once the model has loaded: (kind, paint) -> geometry or null
let CAR = null;
const carPart = (kind, paint) => { const g = CAR && CAR(kind, paint); return g ? g.clone() : null; };
function canvas(w, h, draw) {
  const c = document.createElement("canvas"); c.width = w; c.height = h; draw(c.getContext("2d"), w, h); return c;
}
function tex(c, { repeat = false, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ------------------------------------------------------------------ garage parts (garage local frame)
// The "walls" mesh (the big painted surfaces) is white here and takes each garage's main colour as its instance colour; everything
// in "shell" keeps its own fixed colour.  Default main colour is dark grey.
export const GARAGE_MAIN = "#3b3f46";
export const GARAGE_FLOOR = "#b7bbc1";
export const PIT_VARIANTS = ["Classic", "Tyre wall", "Workshop", "Engine bay", "Showroom", "Screens wall", "Parts store", "Pit crew"];
const NV = PIT_VARIANTS.length;
const defaultVariant = (i) => (i * 3 + 1) % NV;   // neighbouring garages differ; deterministic by box index

function shellGeo(mobile) {
  const DK = 0x2a2e34, L = [], WL = [], WH = 0xffffff;
  WL.push(cbox(9.8, 4.4, 0.3, 0, 2.2, -6.85, WH));                             // back wall
  for (const s of [-1, 1]) {
    WL.push(cbox(0.25, 4.4, 13, s * 4.775, 2.2, -0.5, WH));                    // side (party) walls
    L.push(cbox(0.06, 1.2, 12.6, s * 4.62, 0.6, -0.5, DK));                    // dark wainscot panels
    WL.push(cbox(0.8, 4.4, 0.3, s * 4.5, 2.2, 5.85, 0xf2f2f2));                // door piers
    L.push(cbox(0.1, 3.7, 0.12, s * 4.05, 1.85, 5.9, 0x5a606a));               // roll-up door guide rails
  }
  L.push(cbox(9.3, 1.2, 0.06, 0, 0.6, -6.67, DK));                             // back wainscot
  for (let x = -3.9; x <= 3.95; x += 1.3) L.push(cbox(0.03, 2.9, 0.02, x, 2.65, -6.68, 0x7d838b));   // panel seams
  L.push(cbox(9.8, 0.3, 15, 0, 4.55, 0.5, 0x9ea3aa));                          // ceiling slab (also the canopy over the working lane)
  WL.push(cbox(8.2, 0.4, 0.3, 0, 4.2, 5.85, 0xf2f2f2));                        // door lintel
  L.push(cdrum(0.2, 8.0, 0, 3.78, 5.7, 0x8c929b));                             // the rolled-up door drum
  L.push(cbox(8.0, 0.1, 0.3, 0, 3.55, 5.7, 0x6a7079));                         // drum hood
  WL.push(cbox(9.8, 3.3, 13.6, 0, 6.35, -0.2, 0xffffff));                      // hospitality floor
  L.push(cbox(9.8, 0.1, 0.1, 0, 5.2, 6.64, 0x30353d), cbox(9.8, 0.1, 0.1, 0, 6.85, 6.64, 0x30353d));   // window frame rails
  for (let x = -4.7; x <= 4.75; x += 2.35) L.push(cbox(0.1, 1.7, 0.1, x, 6.02, 6.64, 0x30353d));        // mullions
  L.push(cbox(9.9, 0.2, 13.8, 0, 8.1, -0.2, 0x3a3f48));                        // roof
  WL.push(cbox(9.8, 0.35, 0.2, 0, 8.3, 6.5, 0xffffff));                        // front parapet
  L.push(cbox(8.2, 0.04, 0.5, 0, 0.02, 6.25, 0x6d727a));                       // door threshold
  if (!mobile) for (const s of [-1, 1]) L.push(cbox(1.7, 0.8, 1.3, s * 2.6, 8.6, -3.5, 0x9aa0a8), cbox(1.0, 0.3, 1.0, s * 2.6, 9.15, -3.5, 0x80868f));   // roof HVAC
  return { shell: merge(L), walls: merge(WL) };
}
function accentGeo() {   // team colour (instance colour)
  const L = [];
  const add = (g) => { g.deleteAttribute("uv"); L.push(g); };
  const b = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  add(b(9.82, 0.45, 0.12, 0, 4.55, 8.0));         // canopy fascia
  add(b(8.2, 0.2, 0.04, 0, 4.15, 6.02));          // lintel stripe
  add(b(9.3, 0.45, 0.04, 0, 3.3, -6.64));         // back wall band
  for (const s of [-1, 1]) { add(b(0.5, 3.9, 0.04, s * 4.5, 2.0, 6.02)); add(b(0.04, 0.45, 12.6, s * 4.62, 3.3, -0.5)); }
  return merge(L);
}

// Interior variants.  Each returns { fixed, tint }: fixed-colour props, and props painted white that take the team accent colour.
// Rule for every prop: stay out of CLEAR (the car's parking spot) below 2 m.  `put` warns in the console if one slips in.
function guard(g, what) {
  g.computeBoundingBox(); const b = g.boundingBox;
  if (b.max.y > 0.06 && b.min.y < 2.0 && b.max.x > CLEAR.x0 && b.min.x < CLEAR.x1 && b.max.z > CLEAR.z0 && b.min.z < CLEAR.z1) console.warn("pitlane: prop in the parking spot", what, b.min.toArray(), b.max.toArray());
  return g;
}
const TYRE = 0x18191b, BLK = 0x4d525a, STRAP = 0xd96a1e, METAL = 0x8c939c, COMPOUND = [0xe8e8e8, 0xf2c200, 0xd8232a];
const BOXES = [0xb98b57, 0xa57a48, 0xc9a06a, 0x8a8f96, 0x5d7a99];
const TOOLBOX = [0xc2202b, 0x1f5fb0, 0xe07a14, 0x4a5058, 0x1b1d21, 0x1f8a55, 0xe3b800, 0x138a8f];

export function variantGeo(v, mobile) {
  const F = [], T = [];
  const put = (g) => F.push(guard(g, v)), tint = (g) => T.push(guard(g, v + "t"));
  const WHITE = 0xffffff;
  const stack = (x, y, z, n, wrapped, c) => {
    const h = n * 0.38;
    if (wrapped) { put(ccyl(0.36, h, x, y + h / 2, z, BLK)); put(ccyl(0.365, 0.09, x, y + h * 0.55, z, STRAP)); put(cbox(0.7, 0.05, 0.7, x, y + h + 0.02, z, STRAP)); }
    else {
      const w = carPart("wheel", c);   // the car's own wheel, lying flat, its compound stripe showing
      if (w) for (let i = 0; i < n; i++) put(w.clone().rotateX(Math.PI / 2).translate(x, y + 0.16 + i * 0.315, z));
      else { for (let i = 0; i < n; i++) put(ccyl(0.33, 0.37, x, y + 0.19 + i * 0.38, z, TYRE)); put(ccyl(0.3, 0.02, x, y + h + 0.01, z, c)); }
    }
  };
  const racks = () => {   // tyre racks in the back corners, tyres in blankets on the shelves
    for (const s of [-1, 1]) {
      const rx = s * 3.15, rz = -6.2;
      for (const px of [-1.18, 1.18]) for (const pz of [-0.32, 0.32]) put(cbox(0.06, 2.1, 0.06, rx + px, 1.05, rz + pz, METAL));
      for (const y of [0.08, 0.98, 1.88]) {
        put(cbox(2.4, 0.05, 0.7, rx, y, rz, METAL));
        const per = mobile ? 2 : 3;
        for (let k = 0; k < per; k++) stack(rx + (k - (per - 1) / 2) * (mobile ? 1.0 : 0.78), y + 0.03, rz, 2, (k + (y > 1 ? 1 : 0)) % 2 === 0, COMPOUND[(k + (y > 1 ? 1 : 0)) % 3]);
      }
    }
  };
  const trolley = (x, z, s, col) => {   // tool trolley against a side wall (s = which wall)
    const xin = x - s * 0.31;
    put(cbox(0.62, 0.8, 0.95, x, 0.58, z, col)); put(cbox(0.56, 0.1, 0.9, x, 0.1, z, 0x22252b)); tint(cbox(0.66, 0.05, 1.0, x, 1.0, z, WHITE));
    for (const y of [0.4, 0.6, 0.8]) put(cbox(0.02, 0.035, 0.8, xin, y, z, 0x1a0508));
    put(cbox(0.04, 0.04, 0.7, xin - s * 0.02, 1.07, z, 0xc9ced6));
  };
  const bench = (x, z, w, col) => { put(cbox(w, 0.85, 0.65, x, 0.425, z, col || 0x8a9099)); put(cbox(w + 0.1, 0.07, 0.72, x, 0.88, z, 0x3b4048)); };
  const monitor = (x, y, z, w = 0.6, h = 0.38, col = 0x0b0d12) => put(cbox(w, h, 0.04, x, y, z, col));
  const deco = (w, d, x, z, hex) => put(cbox(w, 0.012, d, x, 0.036, z, hex));   // flat floor paint
  const engine = (x, z, col) => {   // V6 on a stand
    put(cbox(0.9, 0.12, 1.5, x, 0.12, z, 0x2b2f35)); for (const dx of [-0.38, 0.38]) for (const dz of [-0.6, 0.6]) put(ccyl(0.05, 0.12, x + dx, 0.06, z + dz, 0x15171b, 8));
    put(cbox(0.14, 0.7, 0.14, x, 0.5, z - 0.5, 0x3a3f46)); put(cbox(0.14, 0.7, 0.14, x, 0.5, z + 0.5, 0x3a3f46));
    put(cbox(0.7, 0.45, 1.2, x, 1.0, z, 0x5b6068));
    for (const dx of [-0.24, 0.24]) { put(cbox(0.24, 0.16, 1.1, x + dx, 1.3, z, col)); for (let k = 0; k < 3; k++) put(cdrum(0.04, 0.5, x + dx * 1.6, 1.0, z - 0.4 + k * 0.4, 0xb0b5bc)); }
  };
  const shelves = (x, z, w, d, s, levels, rng) => {   // shelving unit with cardboard boxes (laid out along its long side)
    const alongZ = d > w, len = alongZ ? d : w, dep = (alongZ ? w : d) * 0.8;
    for (const px of [-w / 2 + 0.03, w / 2 - 0.03]) for (const pz of [-d / 2 + 0.03, d / 2 - 0.03]) put(cbox(0.05, 2.0, 0.05, x + px, 1.0, z + pz, METAL));
    levels.forEach((y, li) => {
      put(cbox(w, 0.04, d, x, y, z, 0x6b727b));
      let c = -len / 2 + 0.2, k = 0;
      while (c < len / 2 - 0.25) {
        const bw = 0.25 + ((rng + k * 7 + li * 3) % 4) * 0.08, bh = 0.2 + ((rng + k) % 3) * 0.08, col = BOXES[(rng + k + li) % BOXES.length];
        put(alongZ ? cbox(dep, bh, bw, x, y + 0.02 + bh / 2, z + c + bw / 2, col) : cbox(bw, bh, dep, x + c + bw / 2, y + 0.02 + bh / 2, z, col));
        c += bw + 0.06; k++;
      }
    });
  };
  const nose = (x, z, ry) => {   // spare nose cone on a stand (team colour)
    put(cbox(0.7, 0.05, 0.7, x, 0.03, z, 0x2b2f35)); put(cbox(0.08, 0.7, 0.08, x, 0.4, z, METAL)); put(cbox(0.5, 0.05, 0.9, x, 0.76, z, 0x2b2f35));
    const real = carPart("cone");
    if (real) tint(real.rotateY(ry - Math.PI / 2).translate(x, 0.9, z));   // the car's own nose cone, pointing along the wall
    else { const c = new THREE.CylinderGeometry(0.06, 0.26, 1.5, 12).rotateX(Math.PI / 2).rotateY(ry).translate(x, 1.05, z); c.deleteAttribute("uv"); tint(paint(c, WHITE)); }
    put(cbox(0.5, 0.04, 0.04, x, 1.05, z, 0x202226));
  };
  const frontWing = (x, z) => {
    put(cbox(0.08, 0.9, 0.08, x - 0.6, 0.45, z, METAL)); put(cbox(0.08, 0.9, 0.08, x + 0.6, 0.45, z, METAL)); put(cbox(1.5, 0.05, 0.5, x, 0.9, z, 0x2b2f35));
    const real = carPart("fwing");
    if (real) tint(real.rotateY(Math.PI / 2).translate(x, 1.02, z));   // the car's own front wing, span along the wall
    else { tint(cbox(1.7, 0.05, 0.45, x, 1.05, z, WHITE)); tint(cbox(1.7, 0.04, 0.3, x, 1.2, z, WHITE)); for (const sx of [-1, 1]) tint(cbox(0.04, 0.35, 0.5, x + sx * 0.86, 1.1, z, WHITE)); }
  };
  const cabinet = (x, z, s, col) => {   // tall tool cabinet
    put(cbox(0.6, 1.9, 1.0, x, 0.95, z, col)); tint(cbox(0.62, 0.08, 1.02, x, 1.94, z, WHITE));
    for (let k = 0; k < 6; k++) put(cbox(0.02, 0.05, 0.85, x - s * 0.31, 0.3 + k * 0.28, z, 0x14171b));
  };
  const rims = (x, z, n) => { for (let k = 0; k < n; k++) put(ccyl(0.26, 0.05, x, 0.04 + k * 0.06, z, k % 2 ? 0xb8bdc4 : 0x2a2d33, 14)); };
  const trolleysAll = (zs, col) => { for (const s of [-1, 1]) for (const z of zs) trolley(s * 3.85, z, s, col); };
  const flag = (s, z, y) => tint(cbox(0.03, 1.1, 1.5, s * 4.6, y, z, WHITE));   // hanging team flag on a side wall

  switch (v) {
    case 0: {   // Classic: tyre racks, trolleys down both walls, spare stacks, bench with monitors
      racks();
      trolleysAll(mobile ? [-1.6, 2.6] : [-1.6, 1.1, 3.6], TOOLBOX[0]);
      if (!mobile) {
        for (const s of [-1, 1]) for (const z of [-3.9, -4.7]) stack(s * 4.1, 0, z, 3, (z < -4.3), COMPOUND[s > 0 ? 1 : 2]);
        bench(0, -6.35, 3.0);
        monitor(-0.7, 1.28, -6.62); monitor(0.7, 1.28, -6.62); put(cbox(0.7, 0.22, 0.4, 1.0, 1.02, -6.3, 0xc2202b));
      }
      break;
    }
    case 1: {   // Tyre wall: walls of wrapped tyre stacks, hazard stripe at the back
      racks();
      for (const s of [-1, 1]) for (let k = 0; k < (mobile ? 4 : 7); k++) { const z = -4.6 + k * 1.2; stack(s * 4.2, 0, z, 3, k % 2 === 0, COMPOUND[(k + (s > 0 ? 1 : 0)) % 3]); stack(s * 3.45, 0, z + 0.4, 2, k % 2 === 1, COMPOUND[(k + 1) % 3]); }
      trolley(-3.85, 5.0, -1, TOOLBOX[3]); trolley(3.85, 5.0, 1, TOOLBOX[3]);
      bench(0, -6.35, 2.4, 0x6f757d); monitor(0, 1.3, -6.62, 0.9, 0.5);
      for (let k = -4; k <= 4; k++) deco(0.45, 0.8, k * 0.9, -5.4, k % 2 ? 0xf2c200 : 0x1b1d21);
      break;
    }
    case 2: {   // Workshop: long bench down the left wall, cabinets, parts shelving on the right, engine on a stand
      racks();
      for (const z of [-3.6, -1.2, 1.2, 3.6]) { put(cbox(0.7, 0.85, 2.2, -4.15, 0.425, z, 0x6f757d)); put(cbox(0.76, 0.07, 2.3, -4.15, 0.88, z, 0x3b4048)); put(cbox(0.02, 0.5, 2.0, -3.79, 0.5, z, 0x15171b)); }
      put(cbox(0.3, 0.15, 0.3, -4.1, 1.0, -0.4, 0x2b2f35)); put(cbox(0.1, 0.25, 0.1, -4.1, 1.1, -0.4, 0x2b2f35));   // vise
      cabinet(3.95, -2.0, 1, TOOLBOX[1]); cabinet(3.95, -0.9, 1, TOOLBOX[1]);
      shelves(4.2, 2.2, 0.7, 2.4, 1, [0.25, 0.85, 1.45, 1.95], 2);
      engine(2.7, -4.2, 0xc2202b);
      deco(0.14, 8.0, -3.45, 0.4, 0xf2c200); deco(0.14, 8.0, 3.35, 0.4, 0xf2c200);
      monitor(0, 1.28, -6.62, 0.7, 0.45); bench(0, -6.35, 2.2, 0x6f757d);
      break;
    }
    case 3: {   // Engine bay: two engines on stands, gearbox on a pallet, orange trolleys, checker strip
      racks();
      engine(-2.7, -4.3, TOOLBOX[0]); engine(2.7, -4.3, 0x1b1d21);
      put(cbox(1.0, 0.12, 1.0, 0, 0.06, -6.0, 0x8a6a40)); put(cbox(0.5, 0.45, 0.8, 0, 0.35, -6.0, 0x30343a)); put(ccyl(0.18, 0.5, 0, 0.62, -6.0, 0x5b6068));
      trolleysAll(mobile ? [-1.0, 3.0] : [-1.6, 0.4, 2.4, 4.2], TOOLBOX[2]);
      for (let k = -5; k <= 5; k++) for (let r = 0; r < 2; r++) deco(0.35, 0.35, k * 0.7 + (r ? 0.35 : 0), -3.55 + r * 0.35, (k + r) % 2 ? 0x15171b : 0xe8e8e8);
      break;
    }
    case 4: {   // Showroom: spare nose + front wing on stands, trophy shelf, tidy trolleys
      for (const s of [-1, 1]) { put(cbox(2.4, 0.05, 0.7, s * 3.15, 0.08, -6.2, METAL)); stack(s * 3.5, 0.11, -6.2, 2, true, 0); stack(s * 2.8, 0.11, -6.2, 2, false, COMPOUND[s > 0 ? 1 : 2]); }
      nose(-3.1, -4.2, 0); frontWing(3.1, -4.2);
      put(cbox(3.2, 0.05, 0.4, 0, 1.55, -6.55, 0x3b4048)); for (let k = -3; k <= 3; k++) { put(ccyl(0.07, 0.22, k * 0.4, 1.7, -6.55, 0xd4a82a, 8)); put(cbox(0.16, 0.05, 0.16, k * 0.4, 1.59, -6.55, 0x2a2d33)); }
      bench(0, -6.35, 2.6, 0xe3e6ea); monitor(0, 1.3, -6.62, 0.8, 0.45);
      trolley(-3.85, 1.5, -1, TOOLBOX[4]); trolley(3.85, 1.5, 1, TOOLBOX[4]);
      for (const s of [-1, 1]) deco(0.5, 8.0, s * 2.35, 0.4, 0x2b2f35);
      break;
    }
    case 5: {   // Screens wall: grid of monitors on the back wall, a long console desk
      racks();
      for (let r = 0; r < 2; r++) for (let k = -2; k <= 2; k++) put(cbox(0.9, 0.5, 0.05, k * 1.0, 1.2 + r * 0.6, -6.66, 0x0b0d12)), put(cbox(0.82, 0.42, 0.03, k * 1.0, 1.2 + r * 0.6, -6.63, r ? 0x2a7fb8 : 0x2f9d79));
      put(cbox(2.6, 0.06, 0.55, 0, 0.82, -5.7, 0x2b2f35)); for (const x of [-1.2, 1.2]) put(cbox(0.06, 0.8, 0.5, x, 0.4, -5.7, 0x1b1d21));
      for (const x of [-0.8, 0, 0.8]) { put(cbox(0.4, 0.4, 0.04, x, 1.1, -5.85, 0x0b0d12)); put(cbox(0.34, 0.34, 0.03, x, 1.1, -5.82, 0x2a7fb8)); put(cbox(0.42, 0.06, 0.42, x, 0.45, -5.0, 0x1c1f24)); put(cbox(0.42, 0.45, 0.06, x, 0.75, -4.8, 0x1c1f24)); }
      trolleysAll(mobile ? [2.6] : [1.1, 3.6], TOOLBOX[3]);
      for (let k = 0; k < 8; k++) deco(0.9, 0.12, -3.5 + k * 1.0, -4.1, 0xe8e8e8);
      break;
    }
    case 6: {   // Parts store: shelving full of boxes on both walls, rims, pallets
      racks();
      shelves(4.15, -1.0, 0.8, 4.2, 1, [0.25, 0.85, 1.45, 1.95], 1); shelves(-4.15, -1.0, 0.8, 4.2, -1, [0.25, 0.85, 1.45, 1.95], 3);
      shelves(4.15, 3.2, 0.8, 2.0, 1, [0.25, 0.85, 1.45], 5); shelves(-4.15, 3.2, 0.8, 2.0, -1, [0.25, 0.85, 1.45], 4);
      rims(2.7, -4.4, 6); rims(-2.7, -4.4, 6); rims(2.7, -3.9, 4);
      put(cbox(1.2, 0.12, 1.2, 0, 0.06, -6.0, 0x8a6a40)); put(cbox(1.0, 0.7, 1.0, 0, 0.47, -6.0, BOXES[0])); put(cbox(0.8, 0.5, 0.8, 0, 1.07, -6.0, BOXES[2]));
      deco(0.12, 6.5, -2.6, -0.3, 0xf2c200); deco(0.12, 6.5, 2.6, -0.3, 0xf2c200);
      break;
    }
    case 7: {   // Pit crew: gun pegboard, jacks, extinguishers, tyre warmers and helmets
      racks();
      put(cbox(0.06, 1.3, 2.6, 4.55, 1.35, -1.5, 0x20242a));   // pegboard on the right wall
      for (let k = 0; k < 4; k++) for (let r = 0; r < 2; r++) { put(cbox(0.14, 0.13, 0.5, 4.45, 0.95 + r * 0.55, -2.4 + k * 0.6, 0x4a5058)); put(cbox(0.1, 0.1, 0.12, 4.45, 0.95 + r * 0.55 - 0.1, -2.4 + k * 0.6 + 0.14, 0xe07a14)); }
      for (const z of [2.0, 3.4]) { put(cbox(0.5, 0.18, 1.5, -4.0, 0.2, z, 0x30343a)); tint(cbox(0.14, 0.6, 0.14, -4.0, 0.5, z - 0.5, WHITE)); put(cbox(0.06, 0.06, 0.8, -4.0, 1.0, z + 0.2, 0xc9ced6)); }   // parked jacks
      for (const [x, z] of [[4.3, 1.6], [4.3, 2.0], [-4.3, -2.6]]) put(ccyl(0.09, 0.5, x, 0.25, z, 0xc2202b, 8));   // extinguishers
      for (let k = 0; k < 3; k++) { put(ccyl(0.36, 0.28, -3.7, 0.15 + k * 0.3, -4.2, 0x2d3036)); put(ccyl(0.362, 0.05, -3.7, 0.15 + k * 0.3, -4.2, 0xe07a14)); }
      put(cbox(1.8, 0.05, 0.4, 3.3, 1.0, -4.6, 0x3b4048)); for (let k = 0; k < 4; k++) tint(cbox(0.3, 0.26, 0.3, 2.65 + k * 0.42, 1.16, -4.6, WHITE));   // helmet shelf
      put(cbox(0.06, 1.0, 0.06, 2.4, 0.5, -4.6, METAL)); put(cbox(0.06, 1.0, 0.06, 4.2, 0.5, -4.6, METAL));
      trolleysAll(mobile ? [3.2] : [-3.0, 3.6], TOOLBOX[5]);
      bench(0, -6.35, 2.6); monitor(0, 1.28, -6.62, 0.8, 0.45);
      flag(1, -3.0, 2.9);
      break;
    }
  }
  if (v === 1 || v === 3 || v === 5) flag(v === 3 ? -1 : 1, -1.0, 3.0);   // a team flag for some
  const fin = (L) => { if (!L.length) return null; for (const g of L) g.deleteAttribute("uv"); return merge(L); };
  return { fixed: fin(F), tint: fin(T) };
}
function floorTexture() {   // white concrete with expansion joints: each garage's floor colour tints it (instance colour)
  return tex(canvas(196, 294, (x, w, h) => {
    x.fillStyle = "#ffffff"; x.fillRect(0, 0, w, h);
    x.strokeStyle = "rgba(60,66,76,0.28)"; x.lineWidth = 1;
    for (let i = 0; i <= w; i += 49) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, h); x.stroke(); }
    for (let j = 0; j <= h; j += 49) { x.beginPath(); x.moveTo(0, j); x.lineTo(w, j); x.stroke(); }
  }), { repeat: false });
}
function marksTexture() {   // painted bay + walkway lines, on a clear layer above the tinted floor
  return tex(canvas(196, 294, (x, w, h) => {
    x.clearRect(0, 0, w, h);
    const X = (m) => (m + 4.9) * 20, Z = (m) => (m + 6.7) * 20;   // canvas top = back wall
    x.strokeStyle = "rgba(255,255,255,0.8)"; x.lineWidth = 2.5;    // painted parking bay around the clear space
    x.strokeRect(X(-2.1), Z(-3.0), 4.2 * 20, 7.8 * 20);
    x.strokeStyle = "rgba(245,200,0,0.85)"; x.lineWidth = 3;       // yellow walkway edges
    for (const s of [-1, 1]) { x.beginPath(); x.moveTo(X(s * 3.1), Z(-5.2)); x.lineTo(X(s * 3.1), Z(5.9)); x.stroke(); }
    x.beginPath(); x.moveTo(X(-3.1), Z(5.9)); x.lineTo(X(3.1), Z(5.9)); x.stroke();
  }), { repeat: false });
}
function glowTexture() {
  return tex(canvas(64, 64, (x, w, h) => {
    const g = x.createRadialGradient(w / 2, h / 2, 2, w / 2, h / 2, w / 2);
    g.addColorStop(0, "rgba(255,244,220,1)"); g.addColorStop(0.5, "rgba(255,244,220,0.35)"); g.addColorStop(1, "rgba(255,244,220,0)");
    x.fillStyle = g; x.fillRect(0, 0, w, h);
  }), { aniso: 1 });
}
const lum = (hex) => { const c = new THREE.Color(hex); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
const onColour = (hex) => (lum(hex) > 0.3 ? "#101216" : "#ffffff");   // readable text colour on a team colour (linear luminance)
function fitText(x, text, maxW, size, weight = "bold") {
  x.font = `${weight} ${size}px Arial, sans-serif`;
  const w = x.measureText(text).width;
  if (w > maxW) x.font = `${weight} ${Math.max(8, Math.floor(size * maxW / w))}px Arial, sans-serif`;
}
function boardAtlas(n) {   // "TEAM n" boards on the hospitality facade; redrawn per garage when a team picks its own look
  const cols = 4, rows = Math.max(1, Math.ceil(n / cols)), cw = 256, ch = 64;
  const c = canvas(cols * cw, rows * ch, () => {});
  const x = c.getContext("2d");
  const draw = (i, hex, text) => {
    const cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
    x.fillStyle = hex; x.fillRect(cx, cy, cw, ch);
    x.fillStyle = "rgba(0,0,0,0.18)"; x.fillRect(cx, cy + ch - 10, cw, 10);
    x.fillStyle = onColour(hex); x.textAlign = "center"; x.textBaseline = "middle"; fitText(x, text, cw - 24, 40);
    x.fillText(text, cx + cw / 2, cy + ch / 2 - 3);
  };
  const t = tex(c);
  return { t, cols, rows, draw: (i, hex, text) => { draw(i, hex, text); t.needsUpdate = true; } };
}
function bannerAtlas(n) {   // the banner hung on each garage's back wall; the look follows the interior variant
  const cols = 2, rows = Math.max(1, Math.ceil(n / cols)), cw = 512, ch = 100;
  const c = canvas(cols * cw, rows * ch, () => {});
  const x = c.getContext("2d");
  const draw = (i, { main, accent, text, variant }) => {
    const ox = (i % cols) * cw, oy = Math.floor(i / cols) * ch, st = variant % 4;
    x.save(); x.beginPath(); x.rect(ox, oy, cw, ch); x.clip(); x.translate(ox, oy);
    let fg;
    if (st === 0) { x.fillStyle = accent; x.fillRect(0, 0, cw, ch); fg = onColour(accent); x.fillStyle = "rgba(0,0,0,0.25)"; x.fillRect(0, ch - 12, cw, 12); }
    else if (st === 1) { x.fillStyle = "#14171c"; x.fillRect(0, 0, cw, ch); x.fillStyle = accent; x.fillRect(0, 0, cw, 12); x.fillRect(0, ch - 12, cw, 12); fg = "#ffffff"; }
    else if (st === 2) {
      x.fillStyle = main; x.fillRect(0, 0, cw, ch); x.fillStyle = accent;
      for (let k = -2; k < 9; k++) { x.beginPath(); x.moveTo(cw - 150 + k * 40, ch); x.lineTo(cw - 120 + k * 40, 0); x.lineTo(cw - 100 + k * 40, 0); x.lineTo(cw - 130 + k * 40, ch); x.fill(); }
      x.fillStyle = main; x.fillRect(0, 0, cw - 160, ch); fg = onColour(main);
      x.fillStyle = accent; x.fillRect(0, ch - 10, cw - 160, 10);
    } else {
      x.fillStyle = accent; x.fillRect(0, 0, cw, ch); fg = onColour(accent);
      for (let k = 0; k < cw / 20; k++) for (let r = 0; r < 2; r++) { x.fillStyle = (k + r) % 2 ? "#111" : "#f4f4f4"; x.fillRect(k * 20, r * 20 + (r ? ch - 40 : 0), 20, 20); }
    }
    x.fillStyle = fg; x.textAlign = "center"; x.textBaseline = "middle"; fitText(x, text, cw - (st === 2 ? 220 : 60), 54);
    x.fillText(text, st === 2 ? (cw - 160) / 2 : cw / 2, ch / 2 + (st === 3 ? 0 : -2));
    x.restore();
  };
  const t = tex(c);
  return { t, cols, rows, draw: (i, o) => { draw(i, o); t.needsUpdate = true; } };
}
function screenTexture() {
  return tex(canvas(128, 72, (x, w, h) => {
    x.fillStyle = "#06121f"; x.fillRect(0, 0, w, h);
    x.strokeStyle = "rgba(80,170,255,0.35)"; x.lineWidth = 1;
    for (let i = 0; i < 8; i++) { x.beginPath(); x.moveTo(0, i * 9 + 4); x.lineTo(w, i * 9 + 4); x.stroke(); }
    const line = (col, ph, amp) => { x.strokeStyle = col; x.lineWidth = 2; x.beginPath(); for (let i = 0; i <= w; i += 4) { const y = h / 2 + Math.sin(i * 0.09 + ph) * amp * (0.6 + 0.4 * Math.sin(i * 0.031 + ph * 2)); i ? x.lineTo(i, y) : x.moveTo(i, y); } x.stroke(); };
    line("#4dd0ff", 0, 18); line("#ffd23f", 2, 12); line("#ff5470", 4, 9);
  }), { aniso: 1 });
}
function limitTexture() {
  return tex(canvas(128, 128, (x, w, h) => {
    x.clearRect(0, 0, w, h);
    x.strokeStyle = "#f4f4f4"; x.lineWidth = 9; x.beginPath(); x.arc(64, 64, 55, 0, Math.PI * 2); x.stroke();
    x.fillStyle = "#f4f4f4"; x.font = "bold 66px Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("80", 64, 68);
  }));
}
function fenceTexture() {
  const t = tex(canvas(64, 64, (x, w, h) => {
    x.clearRect(0, 0, w, h); x.strokeStyle = "rgba(150,156,164,0.95)"; x.lineWidth = 1.5;
    x.beginPath(); x.moveTo(0, h / 2); x.lineTo(w / 2, 0); x.lineTo(w, h / 2); x.lineTo(w / 2, h); x.closePath(); x.stroke();
  }), { repeat: true });
  return t;
}

// ------------------------------------------------------------------ the builder
export function buildPitLane(C) {
  const { scene, T, cl, offset, nearestIdx, std, layer, PHOTO, MOBILE } = C;
  const pp = T.pit.path, m = pp.length, bx = T.pit.boxes || [];
  const stats = { instances: bx.length, draws: 0 };
  const add = (o) => { scene.add(o); stats.draws++; return o; };
  const W3 = (p, y) => [p[0], y, -p[1]];
  const at = (f, d) => {   // point at fractional path index f, lateral offset d (left = +)
    const i = Math.max(0, Math.min(m - 2, Math.floor(f))), t = Math.max(0, Math.min(1, f - i));
    const a = offset(pp, i, d), b = offset(pp, i + 1, d);
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  };
  const headingAt = (k) => { const q1 = pp[Math.min(m - 1, k + 1)], r1 = pp[Math.max(0, k - 1)]; return Math.atan2(q1[1] - r1[1], q1[0] - r1[0]); };

  // where the lane is on its straight run beside the garages (more than 35 m from the centreline), not on the entry / exit ramps
  let i0 = -1, i1 = -1;
  for (let i = 0; i < m; i++) {
    let bd = 1e18; for (let j = 0; j < cl.length; j++) { const d = (cl[j][0] - pp[i][0]) ** 2 + (cl[j][1] - pp[i][1]) ** 2; if (d < bd) bd = d; }
    if (Math.sqrt(bd) >= 35) { if (i0 < 0) i0 = i; i1 = i; }
  }
  const hasRun = i0 >= 0 && i1 - i0 >= 4;

  // ---- lane markings (flat decals, one merged mesh per colour)
  if (hasRun) {
    const white = [], quad = (arr, a, b, c, d, y) => { const A = W3(a, y), B = W3(b, y), Cc = W3(c, y), D = W3(d, y); arr.push(...A, ...B, ...Cc, ...A, ...Cc, ...D); };
    const ribbon = (arr, fa, fb, d0, d1, y = 0.03) => { for (let f = Math.ceil(fa); f < fb; f++) quad(arr, at(f, d0), at(f, d1), at(f + 1, d1), at(f + 1, d0), y); };
    ribbon(white, i0, i1, -2.1, -1.9);                         // fast lane / working lane separator
    ribbon(white, i0, i1, 5.7, 5.85);                          // thin edge line along the pit wall side
    const across = (arr, f, d0, d1, w) => quad(arr, at(f - w / 8, d0), at(f - w / 8, d1), at(f + w / 8, d1), at(f + w / 8, d0), 0.03);
    across(white, i0 + 0.5, 6, -10, 0.45);                     // pit entry line
    across(white, i1 - 0.5, 6, -10, 0.45);                     // pit exit line
    const uFrom = (T.pit.limit_from_u ?? 90) / 4, uTo = (T.pit.limit_to_u ?? (T.pit.length - 40)) / 4;
    for (const f of [uFrom, uTo]) if (f > i0 && f < i1) { across(white, f, 6, -10, 0.8); across(white, f + 0.15, 6, -10, 0.8); }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(white, 3)); g.computeVertexNormals();
    add(new THREE.Mesh(g, layer(std({ color: 0xe8e8e8, roughness: 0.7, side: THREE.DoubleSide }), 4))).receiveShadow = true;
    // painted "80" at the start and end of the limiter zone (readable from the driver's seat)
    const lm = new THREE.MeshStandardMaterial({ map: limitTexture(), transparent: true, roughness: 0.8, depthWrite: false, side: THREE.DoubleSide });
    layer(lm, 5);
    const sg = [];
    for (const f of [uFrom + 2.2, uTo - 3.2]) if (f > i0 && f < i1) {
      const k = Math.round(f), hd = headingAt(k), c = at(f, 1.2);
      const g2 = new THREE.PlaneGeometry(3.4, 3.4).rotateX(-Math.PI / 2).rotateY(hd - Math.PI / 2);   // text up = direction of travel
      g2.translate(c[0], 0.034, -c[1]); sg.push(g2);
    }
    if (sg.length) add(new THREE.Mesh(merge(sg), lm));
  }

  // ---- pit wall + catch fence + gantries
  if (hasRun) {
    const a = i0 + 1, b = i1 - 1;   // keep clear of the entry / exit ramps (where the barrier has its gap)
    const tris = [], cols = [];
    const colv = new THREE.Color();
    const q = (p, qq, r, s, hex) => { const c = colv.set(hex); for (const v of [p, qq, r, p, r, s]) { tris.push(...v); cols.push(c.r, c.g, c.b); } };
    const wallD0 = 6.35, wallD1 = 7.05;
    for (let i = a; i < b; i++) {
      const L0 = W3(offset(pp, i, wallD0), 0), L1 = W3(offset(pp, i + 1, wallD0), 0), R0 = W3(offset(pp, i, wallD1), 0), R1 = W3(offset(pp, i + 1, wallD1), 0);
      const up = (v, h) => [v[0], h, v[2]];
      q(up(L0, 1.0), up(R0, 1.0), up(R1, 1.0), up(L1, 1.0), 0xb9bdc3);                 // top
      q(L0, up(L0, 1.0), up(L1, 1.0), L1, 0xaeb3ba);                                    // lane face
      q(up(R0, 0), R1, up(R1, 1.0), up(R0, 1.0), 0xaeb3ba);                             // track face
      q(up(L0, 0.58), up(L0, 0.78), up(L1, 0.78), up(L1, 0.58), 0xe6e8ea);              // white stripe on the lane face
      q(up(L0, 1.0), up(L0, 1.1), up(L1, 1.1), up(L1, 1.0), 0x30343b);                  // coping
    }
    const wg = new THREE.BufferGeometry(); wg.setAttribute("position", new THREE.Float32BufferAttribute(tris, 3)); wg.setAttribute("color", new THREE.Float32BufferAttribute(cols, 3));
    wg.computeVertexNormals();
    add(new THREE.Mesh(wg, std({ vertexColors: true, roughness: 0.8, side: THREE.DoubleSide }))).receiveShadow = true;

    // catch fence over the wall (cheap: one alpha-tested ribbon + merged posts)
    {
      const fp = [], fu = [], fi = [], posts = [];
      let s = 0, kk = 0, prev = null;
      for (let i = a; i <= b; i++) {
        const p = offset(pp, i, 7.0); if (prev) s += Math.hypot(p[0] - prev[0], p[1] - prev[1]); prev = p;
        fp.push(p[0], 1.1, -p[1], p[0], 2.7, -p[1]); fu.push(s / 0.4, 0, s / 0.4, 4);
        if (i > a) { fi.push(kk, kk + 2, kk + 1, kk + 1, kk + 2, kk + 3); kk += 2; } else kk += 0;
        if ((i - a) % 2 === 0) posts.push(cbox(0.07, 1.7, 0.07, p[0], 1.95, -p[1], 0x2b2f36));
      }
      const fg = new THREE.BufferGeometry(); fg.setAttribute("position", new THREE.Float32BufferAttribute(fp, 3)); fg.setAttribute("uv", new THREE.Float32BufferAttribute(fu, 2));
      fg.setIndex(fi); fg.computeVertexNormals();
      const ft = fenceTexture();
      add(new THREE.Mesh(fg, std({ map: ft, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, metalness: 0.5, roughness: 0.6 })));
      if (posts.length) add(new THREE.Mesh(merge(posts), std({ vertexColors: true, roughness: 0.6, metalness: 0.5 })));
    }

    // pit-wall gantries: one per three boxes, canopy + desk + screens, standing on the track side of the wall
    const gg = [], sc = [];
    gg.push(cbox(5.0, 0.12, 2.9, 0, 0.06, -1.75, 0x8d9299));                                        // deck
    gg.push(cbox(4.6, 0.08, 0.7, 0, 1.04, -0.15, 0x2a2e35), cbox(4.5, 0.06, 0.06, 0, 1.12, -0.5, 0x15181d));   // desk (rests on the wall)
    for (const x of [-2.3, 2.3]) for (const z of [-0.55, -3.1]) gg.push(cbox(0.1, 2.7, 0.1, x, 1.35, z, 0x2b2f36));
    gg.push(cbox(5.2, 0.1, 3.5, 0, 2.75, -1.85, 0x2b2f36), cbox(5.2, 0.12, 0.08, 0, 2.7, -3.58, 0xe6e8ea));   // canopy + trim
    for (const x of [-1.3, 0, 1.3]) gg.push(cbox(0.5, 0.45, 0.5, x, 0.3, -1.3, 0x1c1f24), cbox(0.5, 0.5, 0.07, x, 0.75, -1.0, 0x1c1f24));   // chairs
    gg.push(ccyl(0.03, 1.8, 2.0, 3.7, -2.8, 0x20242a, 6));                                          // antenna
    for (const x of [-1.4, 0, 1.4]) sc.push(new THREE.PlaneGeometry(1.15, 0.65).rotateX(-0.15).rotateY(Math.PI).translate(x, 1.55, -0.2));
    const gm = merge(gg), sgeo = merge(sc);
    const idxs = [];
    bx.forEach((b2, bi) => { const k = nearestIdx(pp, b2.x, b2.y); if (bi % 3 === 1 && k > a + 2 && k < b - 2) idxs.push(k); });
    if (idxs.length) {
      const gi = new THREE.InstancedMesh(gm, std({ vertexColors: true, roughness: 0.55, metalness: 0.3 }), idxs.length);
      const si = new THREE.InstancedMesh(sgeo, new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: screenTexture(), emissiveIntensity: 1.4, side: THREE.DoubleSide }), idxs.length);
      const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), upv = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3();
      idxs.forEach((k, i) => {
        const o = offset(pp, k, 6.7);
        m4.compose(ps.set(o[0], 0, -o[1]), q4.setFromAxisAngle(upv, headingAt(k)), one);
        gi.setMatrixAt(i, m4); si.setMatrixAt(i, m4);
      });
      gi.castShadow = true; gi.receiveShadow = true;
      for (const v of [gi, si]) { v.computeBoundingSphere(); add(v); }
      stats.gantries = idxs.length;
    }
  }

  // ---- garages + box markings
  if (bx.length) {
    const n = bx.length;
    const glowM = { emissive: 0x2a2e35, emissiveIntensity: 0.3 };   // a little self-glow so the unlit interior never goes black
    const shellMat = std({ vertexColors: true, color: 0xffffff, roughness: 0.62, metalness: 0.1, ...glowM });
    const wallMat = std({ vertexColors: true, color: 0xffffff, roughness: 0.62, metalness: 0.1, ...glowM });   // takes the garage's main colour per instance
    const floorGeo = new THREE.PlaneGeometry(9.8, 14.7).rotateX(-Math.PI / 2).translate(0, 0.03, 0.65);
    const marksGeo = floorGeo.clone().translate(0, 0.004, 0);
    const glowGeo = merge([4.2, 0.3, -3.6].map((z) => new THREE.PlaneGeometry(8.6, 3.0).rotateX(-Math.PI / 2).translate(0, 0.045, z)));
    const sh = shellGeo(MOBILE);
    const parts = {
      shell: [sh.shell, shellMat],
      walls: [sh.walls, wallMat],
      floor: [floorGeo, std({ map: floorTexture(), roughness: 0.28, metalness: 0.05 })],
      marks: [marksGeo, layer(std({ map: marksTexture(), transparent: true, roughness: 0.4, depthWrite: false }), 3)],
      accent: [accentGeo(), std({ color: 0xffffff, roughness: 0.4 })],
      glass: [new THREE.PlaneGeometry(9.5, 1.55).translate(0, 6.02, 6.66), new THREE.MeshStandardMaterial({ color: 0x1b2836, metalness: 0.85, roughness: 0.08, emissive: 0x0a1119, emissiveIntensity: 0.6 })],
      lights: [merge([4.2, 0.3, -3.6].map((z) => new THREE.BoxGeometry(8.4, 0.06, 0.35).translate(0, 4.35, z))), std({ color: 0x222222, emissive: 0xfff3dc, emissiveIntensity: 3.2 })],
      glow: [glowGeo, layer(new THREE.MeshBasicMaterial({ map: glowTexture(), color: 0xfff1d6, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }), 2)],
    };
    const im = {};
    for (const [k, [g, mat]] of Object.entries(parts)) {
      im[k] = new THREE.InstancedMesh(g, mat, n);
      im[k].castShadow = k === "shell" || k === "walls"; im[k].receiveShadow = k !== "glow" && k !== "lights";
      if (PHOTO && (k === "shell" || k === "walls" || k === "floor")) im[k].userData.cover = true;   // blade grass stays out of the garages
    }
    im.glow.renderOrder = 2; im.marks.renderOrder = 1;
    // box outlines in team colour + yellow T-bar position marks (in the box frame: x = along the lane, z = toward the garage)
    const lw = 0.12, rect = (w, d) => [[0, d / 2, w, lw], [0, -d / 2, w, lw], [w / 2, 0, lw, d + lw], [-w / 2, 0, lw, d + lw]];
    const flat = (cx, cz, w, d) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2).translate(cx, 0, cz);
    const outline = merge(rect(6.5, 3.2).map(([x, z, w, d]) => flat(x, z, w, d)));
    const tbars = merge([flat(3.85, 0, 0.12, 1.4), flat(3.45, 0, 0.7, 0.1), flat(-3.85, 0, 0.12, 1.0), flat(3.85, 1.6, 0.5, 0.1), flat(3.85, -1.6, 0.5, 0.1)]);
    im.outline = new THREE.InstancedMesh(outline, layer(std({ color: 0xffffff, roughness: 0.6 }), 4), n);
    im.tbar = new THREE.InstancedMesh(tbars, layer(std({ color: 0xf5c400, roughness: 0.6 }), 5), n);
    im.outline.receiveShadow = im.tbar.receiveShadow = true;

    // interior variants: one pair of InstancedMeshes (fixed props + team-tinted props) per variant, made when first used,
    // holding only the garages that use it
    const propMat = std({ vertexColors: true, roughness: 0.55, metalness: 0.25 }), tintMat = std({ vertexColors: true, roughness: 0.45, metalness: 0.15 });
    const VM = [];
    stats.perGarage = { shellTris: sh.shell.index.count / 3, propTris: 0 };
    const ensureV = (v) => {
      if (VM[v]) return VM[v];
      const g = variantGeo(v, MOBILE), o = VM[v] = { p: null, t: null };
      const mk = (geo, mat) => { const m5 = new THREE.InstancedMesh(geo, mat, n); m5.count = 0; m5.frustumCulled = false; m5.receiveShadow = true; scene.add(m5); stats.draws++; return m5; };
      if (g.fixed) o.p = mk(g.fixed, propMat);
      if (g.tint) o.t = mk(g.tint, tintMat);
      stats.perGarage.propTris = Math.max(stats.perGarage.propTris, ((g.fixed ? g.fixed.index.count : 0) + (g.tint ? g.tint.index.count : 0)) / 3);
      return o;
    };

    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0), ps = new THREE.Vector3(), col = new THREE.Color();
    const atlas = boardAtlas(n), banners = bannerAtlas(n), boards = [], banGeo = [], mats = [];
    bx.forEach((b, i) => {
      const k = nearestIdx(pp, b.x, b.y), hd = headingAt(k);
      q.setFromAxisAngle(up, hd);
      m4.compose(ps.set(b.x, 0.026, -b.y), q, one);
      im.outline.setMatrixAt(i, m4); im.tbar.setMatrixAt(i, m4);
      const gp = offset(pp, k, -15.5);
      m4.compose(ps.set(gp[0], 0, -gp[1]), q.setFromAxisAngle(up, hd + Math.PI), one);   // open side faces the lane
      mats.push(m4.clone());
      for (const key of ["shell", "walls", "floor", "marks", "accent", "glass", "lights", "glow"]) im[key].setMatrixAt(i, m4);
      // team name board on the hospitality facade (world-space quad, uv into the atlas)
      const quadUV = (pg, a2) => {
        const uv = pg.attributes.uv, c = i % a2.cols, r = Math.floor(i / a2.cols);
        for (let v = 0; v < uv.count; v++) uv.setXY(v, (c + uv.getX(v)) / a2.cols, 1 - (r + 1) / a2.rows + uv.getY(v) / a2.rows);
        pg.applyMatrix4(m4); return pg;
      };
      boards.push(quadUV(new THREE.PlaneGeometry(6.4, 0.9).translate(0, 7.45, 6.66), atlas));
      banGeo.push(quadUV(new THREE.PlaneGeometry(4.2, 0.8).translate(0, 2.55, -6.6), banners));   // back-wall banner
    });

    // ---- per-garage look: main colour, accent, floor colour, interior variant, banner text (all optional; see setGarage)
    const HEX = /^#[0-9a-fA-F]{6}$/;
    const raw = new Array(n).fill(null);
    const look = (i) => {
      const r = raw[i] || {};
      return {
        main: HEX.test(r.main) ? r.main : GARAGE_MAIN, accent: HEX.test(r.accent) ? r.accent : TEAM_COLS[i % TEAM_COLS.length],
        floor: HEX.test(r.floor) ? r.floor : GARAGE_FLOOR,
        variant: Number.isInteger(r.variant) && r.variant >= 0 && r.variant < NV ? r.variant : defaultVariant(i),
        banner: typeof r.banner === "string" && r.banner.trim() ? r.banner.trim().slice(0, 18) : "TEAM " + (i + 1),
      };
    };
    const drawTiles = (i) => {
      const L = look(i);
      atlas.draw(i, L.accent, L.banner); banners.draw(i, { main: L.main, accent: L.accent, text: L.banner, variant: L.variant });
    };
    const applyLooks = () => {
      const cnt = new Array(NV).fill(0);
      for (let i = 0; i < n; i++) {
        const L = look(i);
        im.walls.setColorAt(i, col.set(L.main)); im.floor.setColorAt(i, col.set(L.floor));
        im.accent.setColorAt(i, col.set(L.accent)); im.outline.setColorAt(i, col.set(L.accent));
        const o = ensureV(L.variant), j = cnt[L.variant]++;
        if (o.p) o.p.setMatrixAt(j, mats[i]);
        if (o.t) { o.t.setMatrixAt(j, mats[i]); o.t.setColorAt(j, col.set(L.accent)); }
      }
      for (const key of ["walls", "floor", "accent", "outline"]) im[key].instanceColor.needsUpdate = true;
      VM.forEach((o, v) => { for (const m5 of [o.p, o.t]) if (m5) { m5.count = cnt[v]; m5.instanceMatrix.needsUpdate = true; if (m5.instanceColor) m5.instanceColor.needsUpdate = true; } });
    };
    for (let i = 0; i < n; i++) drawTiles(i);
    applyLooks();
    for (const v of Object.values(im)) { v.computeBoundingSphere(); add(v); }
    add(new THREE.Mesh(merge(boards), std({ map: atlas.t, emissiveMap: atlas.t, emissive: 0xffffff, emissiveIntensity: 0.3, roughness: 0.5 })));
    add(new THREE.Mesh(merge(banGeo), std({ map: banners.t, emissiveMap: banners.t, emissive: 0xffffff, emissiveIntensity: 0.25, roughness: 0.6 })));
    /** Apply a team's garage settings to garage `slot` (null = back to the defaults):
     *  { main: "#rrggbb", accent: "#rrggbb", floor: "#rrggbb", variant: 0..PIT_VARIANTS.length-1, banner: "text" } (every field optional). */
    stats.setGarage = (slot, cfg) => {
      if (!(slot >= 0 && slot < n)) return false;
      raw[slot] = cfg && typeof cfg === "object" ? cfg : null; drawTiles(slot); applyLooks(); return true;
    };
    stats.garageLook = look; stats.garageCount = n;
    /** The car model has loaded: rebuild the interiors with its real wheels, nose and front wing (part: nova.js novaProp). */
    stats.useCarParts = (part) => {
      if (CAR === part) return;
      CAR = part;
      VM.forEach((o) => { for (const m5 of [o.p, o.t]) if (m5) { scene.remove(m5); m5.geometry.dispose(); m5.dispose(); stats.draws--; } });
      VM.length = 0; applyLooks();
    };
  }
  C.pitStats = stats;
  return stats;
}
