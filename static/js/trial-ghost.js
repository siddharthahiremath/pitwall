import { lerp, lerpAngle } from "./fmt.js";

// Both cars use elapsed time from the same pit box. A lap crossing or deleted
// lap never restarts the ghost. Only the viewer sees it, never the simulator.
export function trialCars(header, car) {
  const points = header.ghost;
  if (!points || points.length < 2) return [car];
  const end = points.at(-1)[0], t = Math.min(car.t, end);
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  const [a,x,y,d,h,laps,v] = points[lo], [b,nx,ny,nd,nh,nextLaps,nv] = points[hi];
  const u = (t - a) / (b - a);
  const dist = lerp(d, nd, u);
  const ghost = {
    id: 2, name: "Ghost · " + header.leader.team, owner: "Ghost · " + header.leader.team,
    ghost: true, referenceCar: true, color: "#65eaff", st: "track",
    x: lerp(x,nx,u), y: lerp(y,ny,u), h: lerpAngle(h,nh,u), dist,
    s: (header.startS + dist) % header.track.length,
    v: t >= end ? 0 : lerp(v,nv,u), laps: u === 1 ? nextLaps : laps,
    best: header.leader.time, thr: 0, brk: 0, str: 0, drs: 0,
  };
  const gap = dist - car.dist;
  const bothDone = t >= end && car.times.length >= header.laps;
  const ghostAhead = bothDone ? end < car.finishTime : gap > 0;
  const ahead = ghostAhead ? ghost : car, behind = ghostAhead ? car : ghost;
  ahead.pos = 1;
  behind.pos = 2;
  ahead.trialGap = bothDone ? "Finish" : "Leader";
  behind.trialGap = bothDone ? "+" + Math.abs(end - car.finishTime).toFixed(3)
    : "+" + Math.abs(gap).toFixed(1) + " m";
  return [car, ghost];
}
