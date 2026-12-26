// Query the exact triangles used by the renderer. The live feed describes
// the whole run-off as grass, and its interpolated X/Y can differ from
// the car's last reported distance along the track by several metres.
export function gravelBed() {
  const grid = new Map();
  const cell = v => Math.floor(v/12);
  const key = (x,z) => x*65536+z;
  function add(geometry) {
    const { position:p } = geometry.attributes, idx = geometry.index.array;
    for (let i = 0; i < idx.length; i += 3) {
      const a = idx[i], b = idx[i+1], c = idx[i+2];
      const x = p.getX(a), z = p.getZ(a), u = p.getX(b), v = p.getZ(b);
      const r = p.getX(c), s = p.getZ(c);
      const det = (u-x)*(s-z) - (v-z)*(r-x);
      if (Math.abs(det) < 1e-7) continue;
      const basis = [x,z,(s-z)/det,(x-r)/det,(z-v)/det,(u-x)/det];
      for (let j = cell(Math.min(x,u,r)); j <= cell(Math.max(x,u,r)); j++) {
        for (let k = cell(Math.min(z,v,s)); k <= cell(Math.max(z,v,s)); k++) {
          const id = key(j,k);
          if (!grid.has(id)) grid.set(id,[]);
          grid.get(id).push(basis);
        }
      }
    }
  }
  function contains(x,z) {
    const faces = grid.get(key(cell(x),cell(z)));
    if (!faces) return false;
    for (const t of faces) {
      const dx = x-t[0], dz = z-t[1], u = dx*t[2] + dz*t[3];
      if (u < -1e-6 || u > 1.000001) continue;
      const v = dx*t[4] + dz*t[5];
      if (v >= -1e-6 && u+v <= 1.000001) return true;
    }
    return false;
  }
  // FL, FR, RL, RR in that order. Reject pit cars even when a lane
  // crosses the trap. All wheel positions are in Three's world frame.
  function wheels(c, axles, ch, sh) {
    if (c.st !== "track" || c.surf === "asphalt" || c.surf === "kerb") return 0;
    let mask = 0;
    for (let i = 0; i < 4; i++) {
      const p = i < 2 ? axles.F : axles.R;
      const z = (i%2 ? 1 : -1) * Math.abs(p[2]);
      if (contains(c.x+ch*p[0]+sh*z,-c.y-sh*p[0]+ch*z)) mask |= 1<<i;
    }
    return mask;
  }
  return {add, wheels, contains};
}

// Reuse the smoke draw and pool. Low, rolling dust quickly loses the
// tyre's velocity to drag. The heavier grit follows a ballistic arc.
export function disturbGravel(fx, c, mask, axles, ch, sh, dt, wetness) {
  const pool = fx.smoke, v = c.v;
  if (v < 2 || pool.list.length >= pool.cap) return;
  const energy = Math.min(1,(v-2)/35) * (c.slide ? 1.22 : 0.9);
  const dry = Math.max(0, 1 - 1.65*wetness);
  let carry = fx.gravelEmit.get(c.id);
  if (!carry) fx.gravelEmit.set(c.id,carry = [0,0.37,0.71,0.14]);
  for (let i = 0; i < 4; i++) {
    if (!(mask & (1<<i))) continue;
    const axle = i < 2 ? axles.F : axles.R, side = i%2 ? 1 : -1;
    // Stable emission per metre at 30 and 60 Hz. Distribute samples
    // within this step so there are no stripes at low frame rates.
    carry[i] = Math.min(6, carry[i] + dt*Math.min(48,v*1.05));
    while (carry[i] >= 1 && pool.list.length < pool.cap) {
      carry[i]--;
      const z = side*Math.abs(axle[2]) + (Math.random()-0.5)*0.24;
      const x = axle[0] - Math.random()*v*dt;
      const wx = c.x+ch*x+sh*z, wz = -c.y-sh*x+ch*z;
      if (dry > 0.01) {
        const life = 1.12 + Math.random()*0.85;
        const back = v*(0.04+0.08*Math.random()), out = side*Math.random()*1.6;
        const vy=0.38+energy*Math.random()*1.4;
        const size=0.62+Math.random()*0.44;
        pool.list.push({kind:1, x:wx,y:0.13,z:wz,
          vx: -ch*back+sh*out, vz: sh*back+ch*out, vy,
          s:size, initialArea:size*size, grow:1.24+energy*1.32, seed:Math.random(),
          life, max:life, intensity: dry*energy*(0.75+Math.random()*0.7)});
      }
      for (let k=0; k < 2 && pool.list.length < pool.cap; k++) {
        const back = v*(0.09+0.27*Math.random()), out = (Math.random()-0.42)*side*4.8;
        pool.list.push({kind:2,x:wx,y:0.075,z:wz,
          vx:-ch*back+sh*out, vz:sh*back+ch*out, vy:0.45+Math.random()*energy*3.45,
          s:0.015+Math.random()*0.019, seed:Math.random(), life:1, max:1});
      }
    }
  }
}
