// Continue the street grid beyond the individually sited hotels. Work in
// metres along/across the grid. Each parcel stays inside its cell, outside
// both the occupied blocks and the circuit's footprint. A separate random
// stream keeps the close scenery unchanged when the horizon is extended.
export function outerDistricts(radius, mobile, random) {
  const spacing=92, end=radius+1270;
  const blocks=[];
  const districts=[];
  const count=Math.max(6,Math.round(2*Math.PI*(radius+500)/930));
  for (let i=0;i<count;i++) {
    const a=(i+random()*0.62)*2*Math.PI/count;
    const r=radius+215+random()*685;
    districts.push({x:r*Math.cos(a),z:r*Math.sin(a),width:245+random()*240,peak:142+random()*175});
  }
  // Offices around a few centres, with long low apartment blocks and
  // warehouses in between. Leave breaks along both axes for arterial roads.
  const n=Math.ceil(end/spacing);
  for (let i=-n;i<=n;i++) for (let j=-n;j<=n;j++) {
    const x=i*spacing, z=j*spacing, r=Math.hypot(x,z);
    if (r<radius+spacing/Math.SQRT2 || r>end) continue;
    let peak=0;
    for (const d of districts) {
      const falloff=1-Math.hypot(x-d.x,z-d.z)/d.width;
      if (falloff>0) peak=Math.max(peak,d.peak*falloff);
    }
    const occupancy=random();
    if (occupancy>0.75+peak*0.001) continue;
    const height=10+Math.floor((random()**2*56+peak*(0.28+random()))/3.6)*3.6;
    const high=height>83;
    const w=high ? 29+random()*28 : 47+random()*31;
    const depth=high ? 23+random()*24 : 26+random()*44;
    const block={
      x:x+(random()-0.5)*(spacing-w-13), z:z+(random()-0.5)*(spacing-depth-13),
      w,depth,height, chamfer:high && random()<0.51 ? 0.09+random()*0.26 : 0,
      style:Math.floor(random()*5), colour:random(), lights:random(), u:random()*400,
      // Some narrow buildings climb from one side of a broad podium.
      setback:high ? 0.48+random()*0.42 : 1,
      offset:random()-0.5, spire:height>155 && random()<0.46 ? 14+random()*32 : 0,
    };
    // Keep the same landmark silhouettes on both graphics settings.
    if (!mobile || high || occupancy<0.29) blocks.push(block);
  }
  return blocks;
}
