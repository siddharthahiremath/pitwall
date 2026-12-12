// PITWALL Rally: the low-poly innards that show when body panels are loose or gone (used by damage.js).
//   buildBay()      the engine bay under the hood (block, cam cover, intake, turbo + manifold, strut towers + brace,
//                   battery, reservoirs, firewall, hoses ...). Dark metal and plastic with a few coloured caps.
//   buildReveals()  what is behind the other panels, one index range per group: the radiator + fan (front end), crash bar
//                   behind the front bumper, a dark box section behind the rear one, wheel-arch liners + strut tops behind
//                   fenders and quarters, door aperture bars, a boot floor with a spare wheel under the trunk lid, roof bars.
// Pure geometry (typed arrays, no three.js) in the car's frame: x forward, y left, z up, metres from the centre of mass.
// Everything is built once and shared by every car.

const DM = 0x484c52, DP = 0x2a2d31, MD = 0x5d6168, AL = 0xb4bac1, RUST = 0x5b3b2b, BRONZE = 0x8a5630, YEL = 0xe8b410,
  BLUE = 0x2468e8, RED = 0xcc2020, GOLD = 0xd4a017, WHITE = 0xc9ccd0, HOSE = 0x1b1c1e;

function lin(h) {                                   // sRGB hex -> linear rgb (vertex colours are linear in three)
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return [f((h >> 16) & 255), f((h >> 8) & 255), f(h & 255)];
}

class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.i = []; this.groups = {}; this.cur = null; }
  group(name) { this.end(); this.cur = [name, this.i.length]; }
  end() { if (this.cur) { this.groups[this.cur[0]] = [this.cur[1], this.i.length - this.cur[1]]; this.cur = null; } }
  vert(x, y, z, nx, ny, nz, col) { this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col[0], col[1], col[2]); return this.p.length / 3 - 1; }
  quad(a, b, c, d, nx, ny, nz, col) {
    const i = this.vert(a[0], a[1], a[2], nx, ny, nz, col); this.vert(b[0], b[1], b[2], nx, ny, nz, col);
    this.vert(c[0], c[1], c[2], nx, ny, nz, col); this.vert(d[0], d[1], d[2], nx, ny, nz, col);
    this.i.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  box(x0, x1, y0, y1, z0, z1, hex) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    if (z0 > z1) [z0, z1] = [z1, z0];
    const c = lin(hex);
    this.quad([x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1], 1, 0, 0, c);
    this.quad([x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], -1, 0, 0, c);
    this.quad([x1, y1, z0], [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], 0, 1, 0, c);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], 0, -1, 0, c);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], 0, 0, 1, c);
    this.quad([x0, y1, z0], [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], 0, 0, -1, c);
  }
  // a tube / cylinder from a to b (arrays [x,y,z]), flat-capped, seg sides
  cyl(a, b, r, hex, seg = 8) {
    const c = lin(hex);
    let ax = b[0] - a[0], ay = b[1] - a[1], az = b[2] - a[2];
    const L = Math.hypot(ax, ay, az) || 1e-6; ax /= L; ay /= L; az /= L;
    // any vector not parallel to the axis
    let ux = 0, uy = 0, uz = 1;
    if (Math.abs(az) > 0.9) { ux = 1; uz = 0; }
    let vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
    const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl;
    ux = vy * az - vz * ay; uy = vz * ax - vx * az; uz = vx * ay - vy * ax;
    const ring = (p, k) => { const t = (k / seg) * Math.PI * 2, cs = Math.cos(t), sn = Math.sin(t);
      return [p[0] + r * (ux * cs + vx * sn), p[1] + r * (uy * cs + vy * sn), p[2] + r * (uz * cs + vz * sn), ux * cs + vx * sn, uy * cs + vy * sn, uz * cs + vz * sn]; };
    const base = this.p.length / 3;
    for (let k = 0; k <= seg; k++) {
      const q = ring(a, k % seg), w = ring(b, k % seg);
      this.vert(q[0], q[1], q[2], q[3], q[4], q[5], c); this.vert(w[0], w[1], w[2], q[3], q[4], q[5], c);
    }
    for (let k = 0; k < seg; k++) { const i = base + 2 * k; this.i.push(i, i + 1, i + 3, i, i + 3, i + 2); }
    for (const [p, s] of [[a, -1], [b, 1]]) {
      const ci = this.vert(p[0], p[1], p[2], ax * s, ay * s, az * s, c);
      const r0 = this.p.length / 3;
      for (let k = 0; k < seg; k++) { const q = ring(p, k); this.vert(q[0], q[1], q[2], ax * s, ay * s, az * s, c); }
      for (let k = 0; k < seg; k++) { const i1 = r0 + k, i2 = r0 + (k + 1) % seg; if (s > 0) this.i.push(ci, i1, i2); else this.i.push(ci, i2, i1); }
    }
  }
  // a hose through the points
  hose(pts, r, hex, seg = 6) { for (let k = 0; k + 1 < pts.length; k++) this.cyl(pts[k], pts[k + 1], r, hex, seg); }
  // part of a cylinder shell about the y axis through (cx, cz): the wheel-arch liner, angles a0..a1 (0 = forward, pi/2 = up)
  arc(cx, cz, r, a0, a1, y0, y1, hex, seg = 10) {
    const c = lin(hex), base = this.p.length / 3;
    for (let k = 0; k <= seg; k++) {
      const t = a0 + (a1 - a0) * k / seg, cs = Math.cos(t), sn = Math.sin(t);
      this.vert(cx + r * cs, y0, cz + r * sn, -cs, 0, -sn, c); this.vert(cx + r * cs, y1, cz + r * sn, -cs, 0, -sn, c);
    }
    for (let k = 0; k < seg; k++) { const i = base + 2 * k; this.i.push(i, i + 1, i + 3, i, i + 3, i + 2); }
  }
  done() {
    this.end();
    return { pos: new Float32Array(this.p), nor: new Float32Array(this.n), col: new Float32Array(this.c), idx: new Uint16Array(this.i), groups: this.groups };
  }
}

/** the engine bay under the hood */
export function buildBay() {
  const b = new Builder();
  b.box(0.95, 1.86, -0.62, 0.62, -0.40, -0.36, DP);                       // undertray
  b.box(0.93, 1.0, -0.62, 0.62, -0.40, 0.34, DM);                         // firewall
  for (const s of [1, -1]) {                                              // inner wings (lower toward the nose, under the fender line)
    const y0 = s > 0 ? 0.58 : -0.62, y1 = s > 0 ? 0.62 : -0.58;
    b.box(0.99, 1.32, y0, y1, -0.40, 0.28, DM); b.box(1.32, 1.86, y0, y1, -0.40, 0.14, DM);
  }
  b.box(1.0, 1.12, 0.1, 0.5, 0.02, 0.3, MD);                              // scuttle / heater box
  // engine (transverse four): block, sump, gearbox, cam cover, plugs and coils
  b.box(1.16, 1.50, -0.32, 0.32, -0.33, -0.02, DM);
  b.box(1.2, 1.46, -0.26, 0.26, -0.38, -0.33, DP);
  b.box(1.14, 1.46, 0.32, 0.5, -0.3, -0.05, MD);
  b.box(1.2, 1.46, -0.27, 0.27, -0.02, 0.07, DP);
  b.box(1.23, 1.43, -0.24, 0.24, 0.07, 0.085, AL);
  b.cyl([1.33, 0.18, 0.085], [1.33, 0.18, 0.125], 0.03, YEL);             // oil cap
  for (let k = 0; k < 4; k++) b.box(1.28, 1.34, -0.19 + k * 0.125, -0.15 + k * 0.125, 0.085, 0.14, 0x9a1f1f);
  b.box(1.5, 1.54, -0.3, 0.3, -0.12, 0.0, MD);                            // belt cover
  // intake: plenum + runners + air hose to the airbox
  b.cyl([1.58, -0.29, 0.04], [1.58, 0.29, 0.04], 0.055, MD, 8);
  for (let k = 0; k < 4; k++) { const y = -0.2 + k * 0.133; b.cyl([1.58, y, 0.04], [1.46, y, 0.05], 0.022, MD, 6); }
  b.box(1.64, 1.84, -0.58, -0.4, -0.05, 0.17, DP); b.box(1.66, 1.82, -0.56, -0.42, 0.17, 0.19, MD);
  b.hose([[1.64, -0.5, 0.08], [1.6, -0.36, 0.06], [1.58, -0.29, 0.04]], 0.038, HOSE);
  // exhaust manifold, turbo, downpipe, blue intercooler pipe
  b.box(1.06, 1.15, -0.22, 0.22, -0.15, -0.01, RUST);
  for (const y of [-0.2, -0.07, 0.07, 0.2]) b.cyl([1.15, y, -0.07], [1.2, y, -0.07], 0.022, RUST, 6);
  b.cyl([1.03, -0.22, -0.1], [1.03, -0.02, -0.1], 0.072, BRONZE);
  b.cyl([1.03, -0.31, -0.1], [1.03, -0.22, -0.1], 0.055, AL);
  b.cyl([1.03, -0.04, -0.1], [1.03, -0.04, -0.38], 0.04, RUST, 6);
  b.hose([[1.03, -0.31, -0.1], [1.03, -0.52, -0.1], [1.66, -0.52, -0.13]], 0.032, 0x1e63d6);
  // strut towers with a brace bar across
  for (const s of [1, -1]) {
    b.box(1.1, 1.3, s > 0 ? 0.48 : -0.58, s > 0 ? 0.58 : -0.48, -0.2, 0.22, DM);
    b.cyl([1.2, s * 0.53, 0.22], [1.2, s * 0.53, 0.285], 0.075, 0x4a4d52, 8);
    b.box(1.17, 1.23, s * 0.53 - 0.012, s * 0.53 + 0.012, 0.285, 0.3, AL);
  }
  b.cyl([1.2, -0.53, 0.3], [1.2, 0.53, 0.3], 0.015, AL, 6);
  b.box(1.17, 1.23, -0.04, 0.04, 0.285, 0.305, AL);
  // battery with a red terminal, reservoirs and their caps, brake master cylinder
  b.box(1.5, 1.7, 0.42, 0.58, -0.34, -0.12, DP); b.box(1.56, 1.62, 0.43, 0.47, -0.12, -0.1, RED); b.box(1.58, 1.64, 0.53, 0.57, -0.12, -0.1, 0x222222);
  b.box(1.36, 1.48, -0.55, -0.4, -0.1, 0.07, 0xa9b4bb); b.cyl([1.42, -0.475, 0.07], [1.42, -0.475, 0.115], 0.03, BLUE);
  b.box(1.5, 1.62, -0.6, -0.5, -0.12, 0.1, 0x203a78); b.cyl([1.56, -0.55, 0.1], [1.56, -0.55, 0.14], 0.026, WHITE);
  b.cyl([0.99, 0.4, 0.02], [1.1, 0.4, 0.02], 0.03, 0x888b90);
  b.box(1.02, 1.09, 0.35, 0.45, 0.03, 0.11, 0x2b2b2b); b.cyl([1.055, 0.4, 0.11], [1.055, 0.4, 0.14], 0.022, GOLD);
  // coolant hoses, heater hoses, a wiring loom
  b.hose([[1.74, -0.3, 0.07], [1.56, -0.26, 0.12], [1.47, -0.2, 0.03]], 0.03, HOSE);
  b.hose([[1.74, 0.25, -0.26], [1.56, 0.3, -0.26], [1.46, 0.25, -0.2]], 0.03, HOSE);
  b.hose([[1.3, 0.22, -0.02], [1.1, 0.28, 0.1], [1.02, 0.25, 0.2]], 0.018, 0x2a2a2d, 5);
  b.hose([[1.3, 0.12, -0.02], [1.12, 0.2, 0.08], [1.02, 0.18, 0.18]], 0.018, 0x2a2a2d, 5);
  b.hose([[1.2, -0.27, 0.095], [1.1, -0.25, 0.2], [1.02, -0.1, 0.28]], 0.012, 0x444444, 4);
  return b.done();
}

/** what is behind the other panels, as index ranges ("groups") of one geometry */
export function buildReveals() {
  const b = new Builder();
  // radiator, fan and the front crossmember: visible with the front bumper gone OR the hood ajar (badly crumpled: the hood never comes off)
  b.group("radiator");
  b.box(1.70, 1.76, -0.46, 0.46, -0.30, 0.10, 0x1b1d20);
  for (let k = 0; k < 6; k++) b.box(1.76, 1.775, -0.44, 0.44, -0.27 + 0.065 * k, -0.255 + 0.065 * k, 0x6a6f75);
  b.box(1.69, 1.77, -0.5, -0.46, -0.3, 0.1, DM); b.box(1.69, 1.77, 0.46, 0.5, -0.3, 0.1, DM);
  b.box(1.60, 1.69, -0.3, 0.3, -0.26, 0.06, DP);                                          // fan shroud
  b.cyl([1.58, 0, -0.1], [1.6, 0, -0.1], 0.04, AL, 8);                                    // fan hub
  b.box(1.6, 1.615, -0.17, 0.17, -0.115, -0.085, 0x3a3d41); b.box(1.6, 1.615, -0.015, 0.015, -0.27, 0.07, 0x3a3d41);
  b.box(1.80, 1.9, -0.5, 0.5, 0.1, 0.15, DM); b.box(1.80, 1.9, -0.55, -0.5, -0.3, 0.15, DM); b.box(1.80, 1.9, 0.5, 0.55, -0.3, 0.15, DM);
  b.box(1.6, 1.9, -0.55, 0.55, -0.40, -0.36, DP);
  b.group("bumper_f");
  b.box(1.90, 1.97, -0.62, 0.62, -0.17, -0.09, 0x4a4e54);                                 // crash bar
  b.cyl([1.78, -0.3, -0.13], [1.9, -0.3, -0.13], 0.04, DM, 6); b.cyl([1.78, 0.3, -0.13], [1.9, 0.3, -0.13], 0.04, DM, 6);
  b.box(1.76, 1.8, -0.55, 0.55, -0.40, -0.30, DP);
  b.box(1.97, 2.04, 0.28, 0.32, -0.14, -0.11, RED);                                       // tow hook
  b.group("bumper_r");
  b.box(-1.66, -1.62, -0.72, 0.72, -0.38, 0.16, DP);                                      // dark box section
  b.box(-1.88, -1.62, -0.72, 0.72, 0.14, 0.17, DM); b.box(-1.88, -1.62, -0.72, 0.72, -0.40, -0.37, DM);
  b.box(-1.88, -1.62, 0.7, 0.73, -0.38, 0.16, DM); b.box(-1.88, -1.62, -0.73, -0.7, -0.38, 0.16, DM);
  b.box(-1.86, -1.8, -0.6, 0.6, -0.18, -0.08, AL);                                        // crash bar
  b.cyl([-1.9, -0.35, -0.26], [-1.68, -0.35, -0.26], 0.05, AL, 8);                        // tail pipe
  for (const s of [1, -1]) {
    const L = s > 0 ? "l" : "r";
    // fender: inner wing, wheel-arch liner, strut top
    b.group("fender_" + L);
    b.box(0.84, 1.62, s > 0 ? 0.64 : -0.67, s > 0 ? 0.67 : -0.64, -0.38, 0.30, DM);
    b.arc(1.2, -0.272, 0.47, -0.3, Math.PI + 0.3, s > 0 ? 0.58 : -0.98, s > 0 ? 0.98 : -0.58, DP, 12);
    b.cyl([1.2, s * 0.6, 0.1], [1.2, s * 0.6, 0.29], 0.08, DM, 8);
    b.cyl([1.2, s * 0.6, 0.29], [1.2, s * 0.6, 0.315], 0.06, AL, 8);
    // quarter
    b.group("quarter_" + L);
    b.box(-1.62, -1.0, s > 0 ? 0.68 : -0.71, s > 0 ? 0.71 : -0.68, -0.38, 0.45, DM);
    b.arc(-1.32, -0.272, 0.47, -0.3, Math.PI + 0.3, s > 0 ? 0.58 : -0.98, s > 0 ? 0.98 : -0.58, DP, 12);
    b.cyl([-1.32, s * 0.6, 0.1], [-1.32, s * 0.6, 0.38], 0.07, DM, 8);
    b.cyl([-1.32, s * 0.6, 0.38], [-1.32, s * 0.6, 0.405], 0.055, AL, 8);
    // door aperture: sill, A / B / C posts, intrusion bar, dark lower cavity
    b.group("door_" + L);
    const y0 = s > 0 ? 0.62 : -0.96, y1 = s > 0 ? 0.96 : -0.62;
    b.box(-0.92, 0.82, y0, y1, -0.42, -0.33, DM);
    for (const [x0, x1] of [[0.74, 0.84], [-0.12, -0.02], [-1.0, -0.9]]) b.box(x0, x1, s > 0 ? 0.6 : -0.72, s > 0 ? 0.72 : -0.6, -0.33, 0.62, DM);
    b.cyl([-0.9, s * 0.72, 0.0], [0.78, s * 0.72, 0.0], 0.025, AL, 6);
    b.box(-0.9, 0.8, s > 0 ? 0.65 : -0.68, s > 0 ? 0.68 : -0.65, -0.33, -0.08, DP);
  }
  // trunk lid off: boot floor, tail panel, bulkhead, side walls, spare wheel, fire extinguisher
  b.group("trunk");
  b.box(-1.82, -1.46, -0.7, 0.7, 0.10, 0.14, DP);
  b.box(-1.86, -1.82, -0.7, 0.7, 0.10, 0.46, DM);
  b.box(-1.48, -1.44, -0.7, 0.7, 0.10, 0.44, DM);
  b.box(-1.86, -1.44, 0.68, 0.72, 0.10, 0.5, DM); b.box(-1.86, -1.44, -0.72, -0.68, 0.10, 0.5, DM);
  b.cyl([-1.64, 0, 0.14], [-1.64, 0, 0.25], 0.32, 0x0c0c0d, 14);
  b.cyl([-1.64, 0, 0.25], [-1.64, 0, 0.262], 0.2, 0x8a8e94, 12);
  b.cyl([-1.64, 0, 0.262], [-1.64, 0, 0.275], 0.05, AL, 8);
  b.cyl([-1.52, 0.5, 0.14], [-1.52, 0.5, 0.42], 0.05, 0xc81e1e, 8);
  // roof gone: two roll-cage cross bars and side rails
  b.group("roof");
  b.cyl([-0.6, -0.64, 0.66], [-0.6, 0.64, 0.66], 0.022, DM, 6); b.cyl([0.2, -0.6, 0.68], [0.2, 0.6, 0.68], 0.022, DM, 6);
  b.cyl([-1.4, 0.56, 0.68], [0.3, 0.56, 0.7], 0.022, DM, 6); b.cyl([-1.4, -0.56, 0.68], [0.3, -0.56, 0.7], 0.022, DM, 6);
  return b.done();
}
