// PITWALL Rally: which body panel every triangle of the rally_car.glb shell belongs to.
// The GLB is one body (not split by panel), so the triangles are sorted by where their centre is in the car's own
// frame (x forward, y left, z up, metres from the centre of mass). Pure functions, no three.js, so it can be tested in node.
export const PANEL = ["body", "hood", "bumper_f", "bumper_r", "door_l", "door_r", "fender_l", "fender_r",
  "quarter_l", "quarter_r", "trunk", "roof", "glass", "wing"];
export const PID = Object.fromEntries(PANEL.map((n, i) => [n, i]));
export let second = 0;           // classify() also leaves a secondary panel here (side glass: the door AND the glass part), 0 = none

const HOOD = 1, BF = 2, BR = 3, DL = 4, DR = 5, FL = 6, FR = 7, QL = 8, QR = 9, TR = 10, ROOF = 11, GL = 12, WING = 13;

/** panel index of a triangle with material `mat` ("paint", "trim", "glass", ...) and centre (x, y, z) */
export function classify(mat, x, y, z) {
  second = 0;
  const l = y > 0, ay = Math.abs(y);
  if (mat === "interior" || mat === "metal") return 0;
  if (mat === "headlight") return BF;
  if (mat === "brakelight") return ay > 0.74 ? (l ? QL : QR) : z < 0.2 ? BR : TR;
  if (mat === "glass") {
    if (x < -1.2) { second = GL; return TR; }                         // rear window rides on the hatch (and goes with the glass)
    if (x > 0.0 && ay < 0.58) return GL;                              // windscreen
    second = GL;
    return x > -0.98 ? (l ? DL : DR) : (l ? QL : QR);                 // side windows belong to the door / quarter
  }
  if (x < -1.5 && z > 0.40) return WING;
  if (x < -1.58 && z < 0.2) return BR;
  if (x > 1.62 && z < 0.10 && ay < 0.85) return BF;
  if (x > 0.95 && ay < 0.66 && z > 0.10 && z > 0.28 - 0.2 * (x - 0.95)) return HOOD;
  if (z < -0.40 && ay < 0.7) return 0;                                // floor
  if (x > 0.35 && x < 0.95 && z > 0.5 && ay < 0.85) return ROOF;       // A pillars
  if (x > 0.84) return z < 0.10 && ay < 0.5 ? 0 : (l ? FL : FR);
  if (x < -1.0) {
    if (z > 0.2 && ay < 0.76 && x < -1.48) return TR;
    if (z > 0.62 && ay < 0.8) return ROOF;
    return l ? QL : QR;
  }
  if (z > 0.62 && ay < 0.8) return ROOF;
  if (ay > 0.55) return l ? DL : DR;
  if (z > 0.5) return ROOF;
  return 0;
}
