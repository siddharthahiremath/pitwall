import * as THREE from "three";

// Relative flux through the visor. A leading car throws a spreading plume
// along its own heading. A car on the other side of a hairpin contributes
// nothing, even if it's close in world space.
export function wakeFlux(car, field, wet) {
  let sum = 0;
  for (const rival of field) {
    if (rival.id === car.id || rival.v < 12) continue;
    const dx = rival.x-car.x, dy = rival.y-car.y;
    const x = Math.cos(rival.h), y = Math.sin(rival.h);
    const gap = x*dx + y*dy;
    if (gap < 1 || gap > 55 || Math.cos(rival.h-car.h) < 0.5) continue;
    const across = (x*dy-y*dx)/(1.1+0.08*gap);
    sum += Math.min(1,rival.v/48)*Math.exp(-0.65*across*across-gap/24);
  }
  return Math.min(1,sum*wet*2.4);
}

// Sparse height stamps in camera space. One R8 upload only on wet onboards.
// Small pinned beads accumulate, larger ones depin and shed a thin trail.
// Store a single height so overlapping drops share a refracting surface.
export function visorFilm() {
  const width = 640, height = 360;
  const map = new Uint8Array(width*height);
  const texture = new THREE.DataTexture(map,width,height,THREE.RedFormat);
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  const drops = [];
  let last, credit = 0, spray = 0;

  function stamp(x,y,r,weight) {
    // Project the pupil onto the protective window. Preserve the area
    // intercepted by each bead as its footprint spreads out of focus.
    const area=r*r;
    r=Math.sqrt(area+12*12);
    weight*=area/(r*r);
    const x0=Math.max(0,Math.ceil(x-r)), x1=Math.min(width-1,Math.floor(x+r));
    const y0=Math.max(0,Math.ceil(y-r)), y1=Math.min(height-1,Math.floor(y+r));
    const inv=1/(r*r);
    for(let j=y0;j<=y1;j++) {
      const ring=1-(j-y)*(j-y)*inv;
      const offset=0.18*(j-y);
      for(let i=x0;i<=x1;i++) {
        const k=j*width+i;
        const v=ring-(i-x+offset)*(i-x+offset)*inv;
        if(v>0) map[k]=Math.max(map[k],weight*v*(1.6-0.6*v));
      }
    }
  }

  function update(car,cars,shot,dt,rain,wet,aspect) {
    if (!car || !["cockpit","tcam","rear"].includes(shot) || Math.max(rain,wet)<0.02) {
      last=null;
      return 0;
    }
    const id=shot+car.id, speed=THREE.MathUtils.clamp(car.v/70,0,1.35);
    const flux=shot==="rear" ? wet*speed*0.3 : wakeFlux(car,cars,wet);
    if(last!==id) {
      last=id;
      drops.length=0;
      spray=flux;
      credit=45*rain+68*flux;
    }
    spray+=(flux-spray)*(1-Math.exp(-dt*9));
    credit+=dt*(rain*(19+87*speed)+spray*(80+160*speed));
    const squeeze=(width/height)/Math.max(0.3,aspect);
    map.fill(0);
    while(credit>=1) {
      credit--;
      if(drops.length>=260) continue;
      const size=Math.random()**4;
      drops.push({x:Math.random()*width,y:Math.random()*height,
        r:1.05+(4.65+spray*1.8)*size,age:0,life:0.38+Math.random()*2.45,
        pin:Math.random()*0.55,dx:0,dy:0});
    }
    for(let i=drops.length-1;i>=0;i--) {
      const d=drops[i];
      d.age+=dt;
      if(d.age>d.life || d.x < -12 || d.x > width+12 || d.y < -12 || d.y > height+12) {
        drops[i]=drops.at(-1);
        drops.pop();
        continue;
      }
      const run=Math.max(0,d.age-d.pin)*Math.max(0,d.r-1.45)*2.6;
      const air=speed*speed*Math.min(1,run)*52;
      const a=1-Math.exp(-dt*8);
      d.dx+=a*((d.x/width-0.5)*air*5 - (car.str||0)*air*1.8-d.dx);
      d.dy+=a*(air*(0.94+1.8*(d.y/height-0.5))-Math.min(28,run*6)-d.dy);
      d.x+=dt*d.dx*squeeze;
      d.y+=dt*d.dy;
      const r=d.r*Math.min(1,0.42+d.age*18,(d.life-d.age)*3);
      const heightScale=Math.min(245,42+r*28);
      const stretch=Math.min(1,air/36);
      if(stretch>0.08) {
        for(let j=1;j<=7;j++) {
          const k=j/7;
          stamp(d.x-k*d.dx*0.124*squeeze,d.y-k*d.dy*0.124,r*(0.76-0.55*k),heightScale*(0.7-0.5*k));
        }
      }
      stamp(d.x,d.y,r,heightScale);
    }
    texture.needsUpdate=true;
    return Math.min(1,0.44*Math.sqrt(rain)+0.78*spray);
  }
  return {texture,update};
}
