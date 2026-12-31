/** Seconds behind pole. null: this lap is from an older session on another track (endurance grids), so there is no gap. */
export const behindPole = (time, pole) => time >= pole ? time - pole : null;

/** The division a team's cars are in. The endurance line-ups stay as they are while the normal races move teams. */
export const divisionOf = (owner, long, data) => (long ? data.endurance?.find((r) => r.state === "live") : data)?.teams?.[owner];

/** An endurance feed with no race on. Its server says "break" when the race is over, then goes away. */
export const noEndurance = (long, state, ph) => long && (!state || ph === "break" || ph === "overnight");

// Mirror race/director.py form_grid while the saved grid is loading.
// Qualifying can include the other divisions. Only the current field
// belongs here, in team blocks ordered by the first driver's lap.
export function provisionalGrid(cars, times) {
  const first = new Map(Object.keys(times).map((name, i) => [name, i]));
  const teams = new Map();
  for (const car of cars) {
    const owner = car.owner || car.name.split("#")[0];
    if (!teams.has(owner)) teams.set(owner, []);
    teams.get(owner).push(car);
  }
  const number = c => c.num ?? Number(c.name.split("#")[1] || 1);
  for (const team of teams.values()) team.sort((a,b) => number(a)-number(b));
  const timed = c => Number.isFinite(times[c.name]) && times[c.name]>0;
  const time = c => timed(c) ? times[c.name] : Infinity;
  const setAt = c => timed(c) ? first.get(c.name) : Infinity;
  return [...teams.values()].sort(([a],[b]) =>
    time(a)-time(b) ||
    setAt(a)-setAt(b) ||
    (a.slot ?? 0)-(b.slot ?? 0)
  ).flatMap(team => team.map(c => c.name));
}

// Keep samples for the field. A director cut should never erase the lap
// history. At most one point per half-pixel on the 300-unit speed trace.
export function recordSpeeds(traces,cars,length,demo=false) {
  if (!(length>0) || !cars) return;
  const field=new Set();
  for(const car of cars) {
    field.add(car.id);
    if (!Number.isFinite(car.s) || !Number.isFinite(car.v)) continue;
    const progress=Math.max(0,Math.min(1,car.s/length));
    let trace=traces.get(car.id);
    if (!trace || car.laps!==trace.lap || (demo && trace.pts.at(-1)?.[0]>progress)) {
      const prev=trace && (demo || car.laps===trace.lap+1) ? trace.pts : [];
      trace={lap:car.laps,pts:[],prev,top:0,gear:0};
      traces.set(car.id,trace);
    }
    const last=trace.pts.at(-1), bucket=Math.floor(progress*600);
    if (!last || bucket>Math.floor(last[0]*600)) trace.pts.push([progress,car.v]);
    else if (bucket===Math.floor(last[0]*600)) {
      last[0]=progress;
      last[1]=car.v;
    }
    trace.top=Math.max(trace.top,car.v);
  }
  for(const id of traces.keys()) if(!field.has(id)) traces.delete(id);
}

// Keep the decision and reason together. The unabridged race-control
// message remains available on hover and in the mobile incident log.
export function penaltyHeadline(message) {
  const text=message.replace(/^PENALTY:?\s*/i,"");
  const limits=/^(.+?): track limits, all four wheels off at (\d+) m, (\+\d+ s)(, to serve at the next stop)?$/i.exec(text);
  if(!limits) return {kind:"penalty",text,prio:3};
  const [,driver,metres,penalty,stop]=limits;
  return {kind:"penalty", key:penalty+" penalty",prio:3, detail:text,
    text:driver.replace(/#(\d+)$/," $1")+" · Track limits"+(stop?" · Next stop":" · "+metres+" m")};
}

// The director ranks cars by completed laps first, then by penalty-adjusted time.
export const finishTime = row => row.time == null ? null : row.time + (row.penalty || 0);

export function finishGap(winner, row, margin = false) {
  const laps = winner.laps - row.laps;
  if (laps > 0) return laps + (laps === 1 ? " lap" : " laps");
  const a = finishTime(winner), b = finishTime(row);
  if (a == null || b == null || laps < 0 || b < a) return "";
  return margin ? (b - a).toFixed(1) + " s" : (b - a).toFixed(3);
}
