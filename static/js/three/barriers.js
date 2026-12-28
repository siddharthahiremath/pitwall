// The game collides with the *track side* of the barrier. Recess the
// backing wall wherever there is an energy-absorbing row in front of it.
// Keep the original samples for pit-lane clearance and never edit T.
export function barrierPlan(T, nearPit) {
  const stacks = [], belts = [], n = T.centerline.length;
  const walls = [T.wall_left, T.wall_right].map((wall, side) => {
    const blocked = wall.map(nearPit), outside = new Uint8Array(n);
    const sign = side ? -1 : 1;
    for (let i = 0; i < n; i++) {
      if (blocked[i] || blocked[(i+1)%n]) continue;
      for (let k = -4; k <= 8; k++) {
        if (T.curvature[(i+k+n)%n] * sign < -0.0085) { outside[i] = 1; break; }
      }
    }
    const centers = new Array(n);
    const backing = wall.map(([x, y], i) => {
      if (!outside[i] && !outside[(i+n-1)%n]) return wall[i];
      const dx = x - T.centerline[i][0], dy = y - T.centerline[i][1];
      const inv = 1 / (Math.hypot(dx, dy) || 1);
      centers[i] = [x + dx*inv*0.35, y + dy*inv*0.35];
      return [x + dx*inv*0.71, y + dy*inv*0.71];
    });
    // Accumulate distance along each continuous run. Restarting the pitch
    // at every vertex causes doubled stacks at irregular intervals.
    const start = (outside.indexOf(0)+1)%n;
    let next = 0.33, belt;
    for (let k = 0; k < n; k++) {
      const i = (start+k)%n;
      if (!outside[i]) { next = 0.33; belt=null; continue; }
      // The belt follows the track-facing line, tangent to the stacks.
      // Accumulate continuous runs so seams meet at the original joins.
      if(!belt) {
        belt=[wall[i]];
        belts.push(belt);
      }
      belt.push(wall[(i+1)%n]);
      const [x, y] = centers[i], b = centers[(i+1)%n];
      const dx = b[0]-x, dy = b[1]-y, length = Math.hypot(dx,dy);
      for (; next < length; next += 0.663) {
        stacks.push([x+dx*next/length, y+dy*next/length, Math.atan2(dy,dx)]);
      }
      next -= length;
    }
    return backing;
  });
  return { walls, stacks, belts };
}

// A booking covers ten low panels or five double-width scrims. Both
// faces share a schedule, so a wall never carries two rows of sponsors.
// Negative entries are concrete (-1), steel (-2) or white rail (-3).
// 0..5 are low vinyl, 6..11 are on the mesh above bare concrete.
const bays=48;
export function boardPlan(seed=0) {
  let state=seed>>>0;
  const unit=()=>((state=(Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  const plan=new Float32Array(bays);
  const partner=Math.floor(unit()*6);
  let row=-1;
  for(let i=0;i<bays;i++) {
    const slot=unit();
    if(slot<.39)plan[i]=slot<.17 ? -1 : slot<.27 ? -2 : -3;
    else {
      const next=unit()<.29 ? partner : Math.floor(unit()*6);
      row=next===row ? (next+1+Math.floor(unit()*5))%6 : next;
      plan[i]=slot<.84 ? row : row+6;
    }
  }
  return plan;
}

// The same rolls of vinyl go on the low walls, catch fencing and
// ground panels. The last colour approximates the sheet seen in a
// rough reflection, including lettering and secondary colour fields.
export function circuitPrints(seed=0) {
  return [
    seed&2 ? ["aws","#20283e",0x665f62] : ["msc","#121a39",0x62646b],
    ["aramco","#00a4d9",0x88bfc4],
    seed&4 ? ["dhl","#ffc32b",0xf7b02a] : ["emirates","#d11227",0xd97777],
    seed&32 ? ["zero","#07833d",0x7a968e] : ["salesforce","#0072d4",0x7297da],
    ["pirelli","#ffda00",0xf1b910],
    ["qatar","#911747",0xa76c79],
  ];
}

export const boardGLSL=`
  uniform float bookings[${bays}];
  float booking(float u) {
    int bay=int(mod(floor(u*.1),${bays}.));
    return bookings[bay];
  }`;

// Fit whole sheets between openings. Carry the first station through to
// the paint probe, even when the backing moved to clear the tyre stacks.
export function boardSpan(points,closed,side,first) {
  let length=0;
  const n=points.length;
  for(let i=1;i<(closed?n+1:n);i++) {
    const a=points[i-1], b=points[i%n];
    length+=Math.hypot(a[0]-b[0],a[1]-b[1]);
  }
  const count=2*Math.max(1,Math.round(length/16.8));
  const offset=10*((Math.floor(first/21)+(side<0 ? 23 : 0))%bays);
  return {first,offset,scale:count/Math.max(.1,length)};
}
