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
