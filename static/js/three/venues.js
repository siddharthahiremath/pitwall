// Venue coordinates use metres, with the front edge at z=0 and +Z towards
// the circuit. Convert directly to the game's XY plane for clearance checks.
export function sitePoint(section, u, z) {
  const { x, y, yaw }=section;
  const c=Math.cos(yaw), s=Math.sin(yaw);
  return [x+c*u+s*z, y+s*u-c*z];
}

function sections(origin, kinds, sweep) {
  // Hinge the outside bays at the front, preserving a pedestrian entrance
  // between roofs. Their rear edges fan out around a corner.
  const half=kind=>kind==="main" ? 36 : 20;
  const center=Math.floor(kinds.length/2);
  const result=[];
  for (let i=0;i<kinds.length;i++) {
    const kind=kinds[i], j=i-center, w=half(kind);
    const angle=Math.sign(j)*sweep;
    let u=0;
    for (let k=center;k!==i;k+=Math.sign(j)) {
      u+=half(kinds[k])+5+half(kinds[k+Math.sign(j)]);
    }
    const [x,y]=sitePoint(origin, Math.sign(j)*(u-w*(1-Math.cos(angle))),w*Math.abs(Math.sin(angle)));
    result.push({kind,x,y,yaw:origin.yaw-angle,half:w,depth:kind==="main" ? 16 : 15});
  }
  return result;
}

export function planVenues(track, clearOf, addPt) {
  const { centerline, heading, s, length, curvature, wall, pit }=track;
  const n=centerline.length, step=length/n;
  const distance=(a,b)=>Math.min(Math.abs(a-b),length-Math.abs(a-b));
  const venues=[];
  function place(i,side,kinds,sweep=0) {
    const yaw=heading[i]+(side<0 ? Math.PI : 0);
    const d=wall+15;
    const x=centerline[i][0]-Math.sin(yaw)*d, y=centerline[i][1]+Math.cos(yaw)*d;
    const bays=sections({x,y,yaw},kinds,sweep);
    // Check the entire apron, roof and rear walk against both sides of
    // the circuit, other corners, pit lane, garages and bridge towers.
    const points=[];
    for (const bay of bays) {
      const count=Math.ceil(bay.half/4);
      for (let k=0;k<=count;k++) {
        const u=(2*k/count-1)*(bay.half+2.5);
        for(const v of [3,-6,-16,-bay.depth-11]) {
          const pt=sitePoint(bay,u,v);
          if (!clearOf(...pt,wall+8.5)) return false;
          points.push(pt);
        }
      }
    }
    // Commit together. A rejected wing must not leave an orphan stand or
    // reserve space that should still be available to the next candidate.
    for (const pt of points) addPt(...pt);
    venues.push({i,side,bays});
    return true;
  }

  // The pit straight wraps around the timing line. Aim at the middle of
  // the actual garages so a shifted grid doesn't split the main stand.
  const boxes=pit?.boxes;
  const center=boxes?.[Math.floor(boxes.length/2)]?.s ?? 0;
  const side=pit?.lane_offset>0 ? -1 : 1;
  const samples=Array.from({length:n},(_,i)=>i);
  const grid=samples.filter(i=>distance(s[i],center)<160 && Math.abs(curvature[i])<0.0018)
    .sort((i,j)=>distance(s[i],center)-distance(s[j],center));
  for (const lineup of [["club","main","main","main","club"],["club","main","club"]]) {
    if (grid.some(i=>place(i,side,lineup))) break;
  }

  // Look for braking after a fast approach, then a sustained change of
  // heading. Score in physical metres, independent of centreline density.
  const at=(i,m)=>(i+Math.round(m/step)%n+n)%n;
  const bend=(i,m)=>Math.abs(curvature[at(i,m)]);
  const candidates=[];
  for(let i=0;i<n;i+=Math.max(1,Math.round(12/step))) {
    const turn=curvature[at(i,-16)]*0.25+curvature[i]*0.5+curvature[at(i,16)]*0.25;
    if (Math.abs(turn)<0.0035) continue;
    const approach=bend(i,-120)+bend(i,-84)+bend(i,-48);
    const score=Math.min(0.016,Math.abs(turn))+0.016/(1+90*approach);
    candidates.push({i,side:turn>0 ? -1 : 1,score,turn:Math.abs(turn)});
  }
  candidates.sort((a,b)=>b.score-a.score);
  const nearby=i=>venues.some(v=>distance(s[i],s[v.i])<350);
  // A second large section only fits on a sufficiently straight approach.
  for (const c of candidates) {
    const i=at(c.i,-108);
    if (nearby(i) || [-68,-32,0,32,68].some(m=>bend(i,m)>0.003)) continue;
    if (place(i,c.side,["terrace","main","terrace"])) break;
  }
  const limit=Math.max(3,Math.round(length/540));
  for (const c of candidates) {
    if (venues.length>=limit) break;
    if (nearby(c.i)) continue;
    const sweep=Math.min(0.49,Math.atan(45*c.turn/(1+(wall+15)*c.turn)));
    place(c.i,c.side,["terrace","terrace","terrace"],sweep);
  }
  return venues;
}
