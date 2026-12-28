// One fill curve for the wave grid, tyre pickup and the asphalt shader.
// Basin values are dimensionless, with larger values in lower ground.
export const POOL = { start: 0.06, full: 0.27, sill: 0.63, rise: 0.245, shore: 0.078, deep: 0.23 };
function ramp(x) {
  const u = Math.max(0, Math.min(1, x));
  return u*u*(3-2*u);
}
const waterline = wet => POOL.sill - POOL.rise * wet;
const fill = wet => ramp((wet - POOL.start) / (POOL.full - POOL.start));
export function poolCoverage(basin, wet) {
  return fill(wet) * ramp((basin - waterline(wet)) / POOL.shore);
}

// Local, world-anchored wave equation. Scroll by whole cells so old waves
// remain where the tyre hit, even when the chase camera moves or turns.
export class Waves {
  constructor(n = 192, spacing = 0.1) {
    this.n = n;
    this.spacing = spacing;
    this.depth = new Float32Array(n * n).fill(1);
    this.basin = new Float32Array(n * n).fill(-1);
    this.height = new Float32Array(n * n);
    this.last = new Float32Array(n * n);
    this.slopes = new Uint8Array(n * n * 2).fill(128);
    this.x = this.z = this.elapsed = 0;
  }
  center(x, z) {
    const n = this.n;
    const left = Math.round(x / this.spacing) - n / 2;
    const top = Math.round(z / this.spacing) - n / 2;
    const dx = left - this.x, dz = top - this.z;
    this.x = left;
    this.z = top;
    if (!dx && !dz) return;
    for (const a of [this.height, this.last, this.basin]) {
      const empty = a === this.basin ? -1 : 0;
      if (Math.abs(dx) >= n || Math.abs(dz) >= n) { a.fill(empty); continue; }
      const shift = dz * n + dx;
      a.copyWithin(Math.max(0, -shift), Math.max(0, shift));
      if (dz > 0) a.fill(empty, n * (n - dz));
      if (dz < 0) a.fill(empty, 0, -n * dz);
      a.fill(empty, 0, n);
      a.fill(empty, n * (n - 1));
      for (let i = 0; i < n * n; i += n) {
        a.fill(empty, i + n - Math.max(1, dx), i + n);
        a.fill(empty, i, i + Math.max(1, -dx));
      }
    }
  }
  // Sample only newly exposed terrain as the grid moves. The waterline
  // changes smoothly with weather without flushing waves already in flight.
  setWater(sampleBasin, wet, traffic) {
    // During a stop the grid can sit over the same asphalt for hundreds
    // of frames. Only the impulses and the wave equation keep changing.
    if (this.sampler !== sampleBasin) this.reset();
    const version=traffic?.texture.version;
    if (this.sampler === sampleBasin && this.waterX === this.x && this.waterZ === this.z &&
        this.level === wet && this.trafficVersion === version) return;
    this.trafficVersion=version;
    this.sampler=sampleBasin;
    this.waterX=this.x;
    this.waterZ=this.z;
    this.level=wet;
    const { n, spacing, basin, depth, height, last } = this;
    // Clearing varies over whole lanes. Sample it every 16 cells and
    // interpolate, keeping the detailed basin cached at full resolution.
    const stride=16, side=Math.ceil(n/stride)+1;
    if(traffic) {
      this.film??=new Float32Array(side*side);
      for(let j=0;j<side;j++) for(let k=0;k<side;k++) {
        const cleared=traffic.clearing((this.x+k*stride)*spacing,(this.z+j*stride)*spacing);
        this.film[j*side+k]=wet*(1-cleared);
      }
    }
    for (let row = 0; row < n; row++) {
      const j=Math.floor(row/stride)*side, fy=(row%stride)/stride;
      for (let col = 0; col < n; col++) {
        const i = row * n + col;
        if (basin[i] < 0) basin[i] = sampleBasin((this.x + col) * spacing, (this.z + row) * spacing);
        let local=wet;
        if(traffic) {
          const k=j+Math.floor(col/stride), fx=(col%stride)/stride, film=this.film;
          local=(1-fy)*((1-fx)*film[k]+fx*film[k+1]) + fy*((1-fx)*film[k+side]+fx*film[k+side+1]);
        }
        const head = basin[i] - waterline(local);
        depth[i] = fill(local) * ramp(head / POOL.shore) * ramp(head / POOL.deep);
        if (depth[i] <= 0.0001) height[i] = last[i] = 0;
      }
    }
  }
  reset() {
    this.sampler=null;
    this.height.fill(0);
    this.last.fill(0);
    this.basin.fill(-1);
    this.slopes.fill(128);
    this.elapsed = 0;
  }
  impact(x, z, power) {
    const u = x / this.spacing - this.x, v = z / this.spacing - this.z;
    const col = Math.round(u), row = Math.round(v), n = this.n;
    if (col < 2 || row < 2 || col >= n-2 || row >= n-2) return 0;
    const i = row*n + col, d = this.depth;
    if (d[i] <= .0001) return 0;
    // Distribute momentum around the true contact, including between samples.
    const dx = u < col ? -1 : 1, dz = v < row ? -n : n;
    const fx = Math.abs(u-col), fz = Math.abs(v-row);
    let amount = this.displace(i, power*(1-fx)*(1-fz));
    if (fx && d[i+dx] > .0001) amount += this.displace(i+dx, power*fx*(1-fz));
    if (fz && d[i+dz] > .0001) amount += this.displace(i+dz, power*(1-fx)*fz);
    if (fx && fz && Math.min(d[i+dx], d[i+dz], d[i+dx+dz]) > .0001)
      amount += this.displace(i+dx+dz, power*fx*fz);
    return amount;
  }
  displace(i, power) {
    const n = this.n, a = this.height, d = this.depth;
    // Displace into wet neighbours only. No wave crosses a dry strip.
    const left = d[i-1] > 0.0001, right = d[i+1] > 0.0001;
    const top = d[i-n] > 0.0001, bottom = d[i+n] > 0.0001;
    const count = left + right + top + bottom;
    if (!count) return 0;
    const amount = Math.min(power * (0.32 + 0.68 * Math.sqrt(d[i])), Math.max(0, a[i] + 1));
    a[i] -= amount;
    const rim = amount / count;
    if (left) a[i-1] += rim;
    if (right) a[i+1] += rim;
    if (top) a[i-n] += rim;
    if (bottom) a[i+n] += rim;
    return amount;
  }
  advance(dt) {
    this.elapsed += Math.min(dt, 0.1);
    const n = this.n;
    while (this.elapsed >= 1 / 60) {
      this.elapsed -= 1 / 60;
      const a = this.height, b = this.last, d = this.depth;
      for (let y = 1; y < n - 1; y++) {
        for (let i = y * n + 1; i < (y + 1) * n - 1; i++) {
          if (d[i] <= 0.0001) { b[i] = 0; continue; }
          // Symmetric coupling across each wet edge. Deeper water carries
          // disturbances faster, thin films dissipate them more quickly.
          const h = a[i], depth = d[i];
          const flux = Math.min(depth, d[i-1]) * (a[i-1] - h)
                     + Math.min(depth, d[i+1]) * (a[i+1] - h)
                     + Math.min(depth, d[i-n]) * (a[i-n] - h)
                     + Math.min(depth, d[i+n]) * (a[i+n] - h);
          // Nine-point Laplacian reduces the axial bias of a square lattice.
          // Exclude diagonals at banks so waves cannot cut across dry corners.
          const left = d[i-1] > .0001, right = d[i+1] > .0001;
          const up = d[i-n] > .0001, down = d[i+n] > .0001;
          const diagonal = (up && left ? Math.min(depth,d[i-n-1]) * (a[i-n-1]-h) : 0)
            + (up && right ? Math.min(depth,d[i-n+1]) * (a[i-n+1]-h) : 0)
            + (down && left ? Math.min(depth,d[i+n-1]) * (a[i+n-1]-h) : 0)
            + (down && right ? Math.min(depth,d[i+n+1]) * (a[i+n+1]-h) : 0);
          b[i] = h + (0.66 + 0.22 * depth) * (h - b[i]) + (0.16/6) * (4*flux + diagonal);
        }
      }
      this.height = b;
      this.last = a;
    }
    const a = this.height, s = this.slopes;
    for (let i = n; i < n * (n - 1); i++) {
      if (i % n === 0 || i % n === n-1 || this.depth[i] <= 0.0001) { s[2*i] = s[2*i+1] = 128; continue; }
      // Average across the crest before quantizing the reflection normal.
      const gx = 2*(a[i+1]-a[i-1]) + a[i-n+1]-a[i-n-1] + a[i+n+1]-a[i+n-1];
      const gz = 2*(a[i+n]-a[i-n]) + a[i+n-1]-a[i-n-1] + a[i+n+1]-a[i-n+1];
      s[2*i] = Math.max(0, Math.min(255, Math.round(128 + 25*gx)));
      s[2*i+1] = Math.max(0, Math.min(255, Math.round(128 + 25*gz)));
    }
  }
}

// Keep rear-tyre paths in world space after the car leaves a pool. A narrow
// texture aligned with the followed car covers 16 m behind and 80 m ahead.
// The road shader clips the disturbance to the actual waterline.
export class TyreWake {
  constructor() {
    this.width = 256;
    this.rows = 384;
    this.data = new Uint8Array(this.width * this.rows * 2);
    this.paths = [];
  }
  record(x, z, endX, endZ, power, now, speed) {
    const distance = Math.hypot(endX - x, endZ - z);
    if (distance < 0.001 || distance > 18) return;
    // Fade within seven metres even at racing speed, independently of view range.
    const lifetime = Math.min(0.35, 7 / speed);
    this.paths.push({ x, z, endX, endZ, power, now, lifetime, duration: distance / speed });
  }
  draw(x, z, heading, now) {
    const c = Math.cos(heading), s = Math.sin(heading);
    const { width, rows, data } = this;
    data.fill(0);
    let count = 0;
    for (const path of this.paths) {
      const age = now - path.now;
      if (age >= path.lifetime || age < 0) continue;
      this.paths[count++] = path;
      const dx = path.x - x, dz = path.z - z;
      const u = (dx * s + dz * c) * 8 + width / 2;
      const v = (dx * c - dz * s + 16) * 4;
      const sx = path.endX - path.x, sz = path.endZ - path.z;
      const du = (sx * s + sz * c) * 8, dv = (sx * c - sz * s) * 4;
      if (Math.max(v, v+dv) < 0 || Math.min(v, v+dv) >= rows ||
          Math.max(u, u+du) < -12 || Math.min(u, u+du) >= width+12) continue;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(du), Math.abs(dv))));
      for (let k = 0; k <= steps; k++) {
        // A single frame can span the whole wake. Age each point separately.
        const t = (age + path.duration * (1 - k / steps)) / path.lifetime;
        if (t >= 1) continue;
        const energy = 255 * path.power * (1 - t) ** 1.4;
        const crest = 1.7 + t * 3.5;
        const col = u + du * k / steps;
        const row = Math.floor(v + dv * k / steps);
        if (row < 0 || row >= rows) continue;
        for (let j = Math.max(0, Math.floor(col - crest - 2)); j < Math.min(width, col + crest + 2); j++) {
          const d = Math.abs(j + 0.5 - col);
          const i = 2 * (row * width + j);
          // Red stores the cleared channel, green the two spreading crests.
          data[i] = Math.max(data[i], energy * Math.min(1, 2.05 - d));
          const ring = Math.max(0, 1 - Math.abs(d - crest) * 0.65);
          data[i+1] = Math.max(data[i+1], energy * ring);
        }
      }
    }
    this.paths.length = count;
  }
}

// Linear drag integrated analytically for a constant wind over this frame.
// Interpolate the impact within the segment so a slow frame never sends a
// fast droplet below the road or puts its ripple at the next frame's position.
export function flyDrop(p, dt, windX, windZ, waves) {
  const drag = p.drag;
  const fall = -9.81 / drag;
  const gain = -Math.expm1(-drag * dt);
  const travel = gain / drag;
  const dx = windX * dt + (p.vx - windX) * travel;
  const dz = windZ * dt + (p.vz - windZ) * travel;
  const dy = fall * dt + (p.vy - fall) * travel;
  p.vx += (windX - p.vx) * gain;
  p.vz += (windZ - p.vz) * gain;
  p.vy += (fall - p.vy) * gain;
  if (p.y + dy <= 0.02 && dy < 0) {
    const fraction = Math.max(0, (0.02 - p.y) / dy);
    p.x += dx * fraction;
    p.z += dz * fraction;
    p.y = 0.02;
    if (waves) waves.impact(p.x, p.z, Math.min(0.35, -p.vy * p.mass * 0.025));
    return false;
  }
  p.x += dx; p.y += dy; p.z += dz;
  return true;
}

// Keep a fixed pool of independent trajectories around the active camera.
// The same coordinates drive the visible shutter streak and surface impact.
export class RainField {
  constructor(count, random = Math.random) {
    this.random = random;
    this.positions = new Float32Array(count * 6);
    this.sizes = new Float32Array(count * 2);
    this.drops = Array.from({ length: count }, (_, i) => {
      const size = 0.35 + 0.65 * random();
      this.sizes[i*2] = size;
      this.sizes[i*2+1] = size * 0.14;
      return { x: 0, y: -1, z: 0, vx: 0, vy: 0, vz: 0,
        drag: 9.81 / (3 + 6.5 * size), mass: size ** 3, size };
    });
    this.active = 0;
  }
  update(camera, intensity, dt, windX, windZ, waves) {
    const count = Math.round(intensity * this.drops.length);
    const base = Math.max(0.02, camera.y - 14);
    const top = camera.y + 13;
    const out = this.positions;
    for (let i = 0; i < count; i++) {
      const p = this.drops[i];
      const reset = i >= this.active || Math.abs(p.x - camera.x) > 35 ||
        Math.abs(p.z - camera.z) > 35 || p.y < base || p.y > top;
      if (reset || !flyDrop(p, dt, windX, windZ, waves) || p.y < base) {
        p.x = camera.x + 70 * (this.random() - 0.5);
        p.z = camera.z + 70 * (this.random() - 0.5);
        p.y = reset ? base + this.random() * (top - base) : top;
        p.vx = windX + this.random() - 0.5;
        p.vz = windZ + this.random() - 0.5;
        p.vy = -9.81 / p.drag * (0.85 + 0.15 * this.random());
      }
      const k = i*6, exposure = 0.016 + p.size * 0.024;
      out[k] = p.x; out[k+1] = p.y; out[k+2] = p.z;
      out[k+3] = p.x - p.vx * exposure;
      out[k+4] = p.y - p.vy * exposure;
      out[k+5] = p.z - p.vz * exposure;
    }
    this.active = count;
  }
}

// A tyre displaces a patch of water. Each sample carries its own momentum.
// Neighbouring samples form a film until stretching breaks the connection.
export class Splash {
  static width = 7;
  static rows = 5;
  constructor() {
    this.torn = new Uint8Array(2 * Splash.width * Splash.rows);
    this.points = Array.from({length: Splash.width * Splash.rows}, () => ({}));
  }
  launch(x, z, heading, side, speed, depth, random = Math.random) {
    const ch = Math.cos(heading), sh = Math.sin(heading);
    const impulse = Math.min(85, speed) * Math.sqrt(depth);
    const { width, rows } = Splash;
    this.torn.fill(0);
    this.depth = depth;
    for (let i = 0; i < this.points.length; i++) {
      const u = 2 * (i % width) / (width - 1) - 1;
      const t = Math.floor(i / width) / (rows - 1);
      const rim = 1 - .38 * u * u;
      const forward = impulse * (.08 + .14 * t + .031 * u);
      const outward = side * impulse * (.04 + .078 * t + .025 * u);
      const along = .19 * t, across = side * (.13 + .09 * u);
      Object.assign(this.points[i], {
        x: x + ch * along + sh * across, y: .035 + .035 * t,
        z: z - sh * along + ch * across,
        vx: ch * forward + sh * outward, vz: -sh * forward + ch * outward,
        vy: .25 + impulse * (.012 + .052 * t) * rim * (.88 + .24 * random()),
        drag: 1.2 + .45 * t + .23 * random(), mass: .32 * depth,
        active: true, linked: false, rim,
      });
    }
  }
  advance(dt, windX, windZ, waves, indices, offset, base, spray) {
    const p = this.points, w = Splash.width;
    for (const a of p) {
      a.linked = false;
      if (a.active) a.active = flyDrop(a, dt, windX, windZ, waves);
    }
    const span = .24 + .23 * this.depth;
    for (let i = 0; i < p.length - w; i++) {
      if (i % w === w - 1) continue;
      for (let half = 0; half < 2; half++) {
        const face = 2*i + half;
        if (this.torn[face]) continue;
        const j = half ? i+w+1 : i, k = half ? i+1 : i+w, l = half ? i+w : i+1;
        const a = p[j], b = p[k], c = p[l];
        if (!a.active || !b.active || !c.active ||
            separated(a,b,span) || separated(a,c,span) || separated(b,c,span)) {
          this.torn[face] = 1;
          continue;
        }
        a.linked = b.linked = c.linked = true;
        indices[offset++] = base+j;
        indices[offset++] = base+k;
        indices[offset++] = base+l;
      }
    }
    this.live = false;
    for (const a of p) {
      if (!a.active) continue;
      if (!a.linked && spray.list.length < spray.cap) {
        // The spray pass runs later this frame. Don't integrate twice.
        spray.list.push({...a, firstStep: 0, s: .032, drop: true, life: 1.5, max: 1.5});
        a.active = false;
      } else this.live = true;
    }
    return offset;
  }
}

function separated(a, b, span) {
  return (a.x-b.x)**2 + (a.y-b.y)**2 + (a.z-b.z)**2 > span*span;
}
