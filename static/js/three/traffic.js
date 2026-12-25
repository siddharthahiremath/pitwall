// Reconstruct traffic since the spectator joined. Same lane boundaries,
// deposition, wash and refill rates as race/dynamics.py. This never feeds
// values back to a driver. Filtering the cells prevents visible square edges.
import * as THREE from "three";
import { POOL, poolCoverage } from "./waves.js";

export function trafficSurface(track, project, bed) {
  const n=Math.ceil(track.length/40), cells=new Float32Array(n*3*2);
  const lastStart=(n-1)*40;
  const data=new Uint8Array(cells.length);
  const texture=new THREE.DataTexture(data,n,3,THREE.RGFormat);
  texture.unpackAlignment=1;
  texture.wrapS=THREE.RepeatWrapping;
  texture.magFilter=texture.minFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  let last,uploaded;
  const hit={};
  function update(cars,time,wet) {
    const dt=time-last;
    // The live interpolation buffer sometimes grows by a few frames.
    // Hold deposits until presentation time catches up.
    if(dt<0 && dt> -0.25) return;
    last=time;
    if(!Number.isFinite(dt) || dt<0 || dt>1) {
      cells.fill(0);
      uploaded=-Infinity;
    } else if(dt>0) {
      for(let i=0;i<cells.length;i+=2) {
        cells[i]*=1-dt*0.025;
        cells[i+1]*=1-dt*wet*0.004;
      }
      for(const car of cars) {
        if(!(car.v>0) || car.inPit || (car.st && car.st!=="track") || car.victory) continue;
        project(car.x,car.y,hit);
        if(hit.station<0 || Math.abs(hit.lat)>track.half_width) continue;
        const lane=hit.lat< -2.5 ? 0 : hit.lat>2.5 ? 2 : 1;
        const i=2*(lane*n+Math.floor(hit.station/40)%n);
        const distance=car.v*dt/40;
        cells[i]=Math.min(0.45,cells[i]+0.035*distance*wet);
        cells[i+1]=Math.min(1,cells[i+1]+0.006*distance*(1-wet));
      }
    }
    if(time-uploaded<0.25) return;
    uploaded=time;
    for(let i=0;i<data.length;i++) data[i]=Math.round(255*cells[i]);
    texture.needsUpdate=true;
  }
  function clearing(x,z) {
    project(x,-z,hit);
    if(hit.station<0 || Math.abs(hit.lat)>track.half_width) return 0;
    // The final cell may be shorter than 40 m. Interpolate right up
    // to the seam, as in the asphalt shader.
    const cell=hit.station<lastStart ? hit.station/40 :
      n-1+(hit.station-lastStart)/(track.length-lastStart);
    const s=cell-0.5, i=Math.floor(s), f=s-i;
    const row=Math.max(0,Math.min(2,1+hit.lat/5)), a=Math.floor(row);
    const k=2*((i+n)%n), m=2*((i+1)%n);
    const value=j=>data[j*2*n+k]*(1-f)+data[j*2*n+m]*f;
    return (value(a)*(1-row+a)+value(Math.min(a+1,2))*(row-a))/255;
  }
  function puddleAt(x,z,wet) {
    if(wet<=POOL.start) return 0;
    return poolCoverage(bed.basinAt(x,z),wet*(1-clearing(x,z)));
  }
  function reset() { last=undefined; }
  return {texture,update,reset,puddleAt,clearing,basinAt:bed.basinAt};
}
