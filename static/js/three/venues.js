// Venue coordinates use metres, with the front edge at z=0 and +Z towards
// the circuit. Convert directly to the game's XY plane for clearance checks.
export function sitePoint(section, u, z) {
  const { x, y, yaw }=section;
  const c=Math.cos(yaw), s=Math.sin(yaw);
  return [x+c*u+s*z, y+s*u-c*z];
}

// Distinct corner venue archetypes so no two nearby bends repeat the same
// silhouette, length rhythm, roofline, architectural age, or landmark.
const CORNER_ARCHETYPES=[
  {
    name:"apex-bowl", era:"modern",
    bays:[
      { half:15, variant:"open_steep", rows:7, rise:0.70, covered:false, gapBefore:0, setback:-2.8 },
      { half:24, variant:"arch", rows:12, rise:0.64, covered:true, gapBefore:14, setback:0 },
      { half:17, variant:"cantilever", rows:9, rise:0.62, covered:true, gapBefore:5.5, setback:-2.0 },
    ],
    landmark:{ kind:"scoring_pylon", gapIndex:1, z:-6.5 },
  },
  {
    name:"heritage-sweep", era:"heritage",
    bays:[
      { half:22, variant:"covered_classic", rows:10, rise:0.60, covered:true, gapBefore:0, setback:0 },
      { half:16, variant:"open_steep", rows:7, rise:0.68, covered:false, gapBefore:5.5, setback:-2.4 },
      { half:14, variant:"pavilion", rows:5, rise:0.58, covered:false, gapBefore:14.5, setback:-4.2 },
    ],
    landmark:{ kind:"control_tower", gapIndex:2, z:-8.5 },
  },
  {
    name:"braking-screen", era:"industrial",
    bays:[
      { half:14, variant:"pavilion", rows:6, rise:0.58, covered:false, gapBefore:0, setback:-3.6 },
      { half:21, variant:"cantilever", rows:11, rise:0.64, covered:true, gapBefore:14.5, setback:-0.8 },
      { half:23, variant:"open_steep", rows:8, rise:0.68, covered:false, gapBefore:6, setback:0 },
    ],
    landmark:{ kind:"video_tower", gapIndex:1, z:-6.0 },
  },
  {
    name:"media-plaza", era:"modern",
    bays:[
      { half:22, variant:"cantilever", rows:10, rise:0.62, covered:true, gapBefore:0, setback:0 },
      { half:14, variant:"pavilion", rows:6, rise:0.58, covered:false, gapBefore:13.5, setback:-3.2 },
      { half:19, variant:"arch", rows:11, rise:0.64, covered:true, gapBefore:6, setback:-1.2 },
    ],
    landmark:{ kind:"media_pavilion", gapIndex:1, z:-9.0 },
  },
  {
    name:"club-gate", era:"heritage",
    bays:[
      { half:18, variant:"open_steep", rows:9, rise:0.69, covered:false, gapBefore:0, setback:-2.0 },
      { half:22, variant:"covered_classic", rows:11, rise:0.61, covered:true, gapBefore:5.5, setback:0 },
      { half:14, variant:"open_steep", rows:6, rise:0.66, covered:false, gapBefore:13.5, setback:-3.8 },
    ],
    landmark:{ kind:"arch_gate", gapIndex:2, z:-5.5 },
  },
];

function bayDepth(spec) {
  if (spec.kind==="main") return 16;
  if (spec.kind==="club") return 15;
  if (spec.variant==="pavilion") return 15;
  const rows=spec.rows ?? 9;
  return Math.max(12, Math.min(18, Math.round(rows*1.12+4.5)));
}

function sections(origin, specs, sweep) {
  // Hinge outside bays at the front so pedestrian walkways and service
  // roads stay open while rear walls fan naturally around corners.
  const center=Math.floor(specs.length/2);
  const result=[];
  for (let i=0;i<specs.length;i++) {
    const spec=specs[i], j=i-center, w=spec.half;
    const dir=Math.sign(j);
    const angle=dir*sweep;
    let u=0;
    for (let k=center;k!==i;k+=dir) {
      const gap=dir>0 ? (specs[k+1].gapBefore ?? 5) : (specs[k].gapBefore ?? 5);
      u+=specs[k].half+gap+specs[k+dir].half;
    }
    const [bx,by]=sitePoint(origin, dir*(u-w*(1-Math.cos(angle))), w*Math.abs(Math.sin(angle)));
    const yaw=origin.yaw-angle;
    const setback=spec.setback ?? 0;
    const [x,y]=setback ? sitePoint({x:bx,y:by,yaw}, 0, setback) : [bx,by];
    result.push({
      kind:spec.kind,
      x, y, yaw,
      half:w,
      depth:bayDepth(spec),
      gapBefore:spec.gapBefore ?? (i ? 5 : 0),
      setback,
      variant:spec.variant ?? spec.kind,
      era:spec.era ?? "modern",
      rows:spec.rows ?? null,
      rise:spec.rise ?? 0.64,
      covered:spec.covered ?? (spec.kind!=="terrace"),
    });
  }
  return result;
}

function resolveLandmark(bays, spec) {
  if (!spec || spec.gapIndex<=0 || spec.gapIndex>=bays.length) return null;
  const left=bays[spec.gapIndex-1], right=bays[spec.gapIndex];
  const gap=right.gapBefore ?? 5;
  const a=sitePoint(left, left.half+gap*0.5, 0);
  const b=sitePoint(right, -right.half-gap*0.5, 0);
  const x=(a[0]+b[0])*0.5, y=(a[1]+b[1])*0.5;
  // Average facing headings cleanly across the wrap seam.
  const yaw=Math.atan2(Math.sin(left.yaw)+Math.sin(right.yaw), Math.cos(left.yaw)+Math.cos(right.yaw));
  const [lx,ly]=sitePoint({x,y,yaw}, 0, spec.z ?? -7);
  return { kind:spec.kind, x:lx, y:ly, yaw, gap, gapIndex:spec.gapIndex, half:Math.min(5.5, gap*0.38) };
}

export function planVenues(track, clearOf, addPt) {
  const { centerline, heading, s, length, curvature, wall, pit }=track;
  const n=centerline.length, step=length/n;
  const distance=(a,b)=>Math.min(Math.abs(a-b),length-Math.abs(a-b));
  let seed=((track.scenery_seed ?? track.seed ?? 1327) ^ 0x51f29a3b)>>>0;
  const pick=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const venues=[];

  function place(i, side, specs, sweep=0, meta={}) {
    const yaw=heading[i]+(side<0 ? Math.PI : 0);
    const d=wall+15;
    const x=centerline[i][0]-Math.sin(yaw)*d, y=centerline[i][1]+Math.cos(yaw)*d;
    const bays=sections({x,y,yaw}, specs, sweep);
    // Check the entire apron, roof, rear walk and any gap landmark against
    // both sides of the circuit, other corners, pit lane, garages and bridges.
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
    let landmark=resolveLandmark(bays, meta.landmark);
    if (landmark) {
      let ok=true;
      const lmPts=[];
      for (const u of [-landmark.half, 0, landmark.half]) {
        for (const v of [3, -2, -9]) {
          const pt=sitePoint(landmark, u, v);
          if (!clearOf(...pt, wall+8.5)) { ok=false; break; }
          lmPts.push(pt);
        }
        if (!ok) break;
      }
      if (ok) points.push(...lmPts);
      else landmark=null;
    }
    // Commit together. A rejected wing must not leave an orphan stand or
    // reserve space that should still be available to the next candidate.
    for (const pt of points) addPt(...pt);
    venues.push({
      i, side, bays,
      era:meta.era ?? "modern",
      archetype:meta.name ?? "standard",
      landmark,
    });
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
  const pitLineups=[
    {
      specs:[
        { kind:"club", half:20, gapBefore:0, setback:-2.2, era:"modern" },
        { kind:"main", half:36, gapBefore:10.5, setback:0, era:"modern" },
        { kind:"main", half:36, gapBefore:5, setback:0, era:"modern" },
        { kind:"main", half:36, gapBefore:5, setback:0, era:"modern" },
        { kind:"club", half:20, gapBefore:10.5, setback:-2.2, era:"modern" },
      ],
      meta:{ name:"pit-main", era:"modern", landmark:{ kind:"control_tower", gapIndex:1, z:-11 } },
    },
    {
      specs:[
        { kind:"club", half:20, gapBefore:0, setback:0, era:"modern" },
        { kind:"main", half:36, gapBefore:5, setback:0, era:"modern" },
        { kind:"main", half:36, gapBefore:5, setback:0, era:"modern" },
        { kind:"main", half:36, gapBefore:5, setback:0, era:"modern" },
        { kind:"club", half:20, gapBefore:5, setback:0, era:"modern" },
      ],
      meta:{ name:"pit-main", era:"modern" },
    },
    {
      specs:[
        { kind:"club", half:20, gapBefore:0, setback:-1.5, era:"modern" },
        { kind:"main", half:36, gapBefore:7, setback:0, era:"modern" },
        { kind:"club", half:20, gapBefore:7, setback:-1.5, era:"modern" },
      ],
      meta:{ name:"pit-compact", era:"modern" },
    },
  ];
  for (const {specs, meta} of pitLineups) {
    if (grid.some(i=>place(i,side,specs,0,meta))) break;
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
  // Pair the main stand with asymmetric wings and a braking-zone video tower.
  for (const c of candidates) {
    const i=at(c.i,-108);
    if (nearby(i) || [-68,-32,0,32,68].some(m=>bend(i,m)>0.003)) continue;
    const approachSpecs=[
      { kind:"terrace", half:22, variant:"cantilever", rows:11, rise:0.63, covered:true, gapBefore:0, setback:-1.2, era:"industrial" },
      { kind:"main", half:36, variant:"main", gapBefore:13, setback:0, era:"industrial" },
      { kind:"terrace", half:15, variant:"pavilion", rows:6, rise:0.58, covered:false, gapBefore:6, setback:-3.4, era:"industrial" },
    ];
    const compactApproach=[
      { kind:"terrace", half:19, variant:"cantilever", rows:10, rise:0.63, covered:true, gapBefore:0, setback:0, era:"industrial" },
      { kind:"main", half:36, variant:"main", gapBefore:5.5, setback:0, era:"industrial" },
      { kind:"terrace", half:15, variant:"pavilion", rows:6, rise:0.58, covered:false, gapBefore:5.5, setback:-2.0, era:"industrial" },
    ];
    if (place(i,c.side,approachSpecs,0,{name:"braking-main",era:"industrial",landmark:{kind:"video_tower",gapIndex:1,z:-6}})
      || place(i,c.side,compactApproach,0,{name:"braking-main",era:"industrial"})) break;
  }

  // Shuffle corner archetypes deterministically per circuit so consecutive
  // corners have distinct skylines, eras, stand lengths, and landmarks.
  const order=CORNER_ARCHETYPES.map((arch,idx)=>({arch,k:pick()+idx*0.001}))
    .sort((a,b)=>a.k-b.k).map(e=>e.arch);
  const limit=Math.max(3,Math.round(length/540));
  let archIdx=0;
  for (const c of candidates) {
    if (venues.length>=limit) break;
    if (nearby(c.i)) continue;
    const sweep=Math.min(0.49,Math.atan(45*c.turn/(1+(wall+15)*c.turn)));
    const arch=order[archIdx%order.length];
    const flip=pick()<0.35;
    const rawBays=flip ? arch.bays.slice().reverse() : arch.bays;
    const buildSpecs=(scale, gapScale, setScale)=>rawBays.map((b,idx)=>{
      const gap=idx===0 ? 0 : Math.max(4.5, (flip ? arch.bays[arch.bays.length-idx].gapBefore : b.gapBefore)*gapScale);
      return {
        kind:"terrace",
        half:Math.round(b.half*scale*2)/2,
        variant:b.variant,
        rows:b.rows,
        rise:b.rise,
        covered:b.covered,
        gapBefore:gap,
        setback:b.setback*setScale,
        era:arch.era,
      };
    });
    const lm=arch.landmark ? {
      ...arch.landmark,
      gapIndex:flip ? (arch.bays.length-arch.landmark.gapIndex) : arch.landmark.gapIndex,
    } : null;
    if (place(c.i, c.side, buildSpecs(1, 1, 1), sweep, { name:arch.name, era:arch.era, landmark:lm })
      || place(c.i, c.side, buildSpecs(0.88, 0.72, 0.5), sweep, { name:arch.name, era:arch.era, landmark:lm })
      || place(c.i, c.side, buildSpecs(0.84, 0.45, 0), sweep, { name:arch.name, era:arch.era })) {
      archIdx++;
    }
  }
  return venues;
}
