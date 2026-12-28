// Low-frequency diffuse field for the circuit. Bake the *visibility* of
// skylight, so a new sun angle or storm doesn't require a new light map.
// The simulation uses XY and rendering uses X,-Z. Store in world XZ.
import * as THREE from "three";
import { reliefGLSL } from "./relief.js";
import { sitePoint } from "./venues.js";

export function bakeIrradiance(track, bounds, sections, crowns, low=false) {
  const pad=86, cell=Math.max(low ? 4 : 2.25,(bounds.span+2*pad)/(low ? 448 : 896));
  const x0=bounds.minx-pad, z0=-bounds.maxy-pad;
  const w=Math.ceil((bounds.maxx-x0+pad)/cell), h=Math.ceil((-bounds.miny-z0+pad)/cell);
  const elevation=new Float32Array(w*h);
  const sealed=new Uint8Array(w*h);
  function disk(x,y,r,top,road=false) {
    const u=(x-x0)/cell-0.5,v=(-y-z0)/cell-0.5, radius=Math.max(0.8,r/cell);
    const ax=Math.max(0,Math.ceil(u-radius)),bx=Math.min(w-1,Math.floor(u+radius));
    const az=Math.max(0,Math.ceil(v-radius)),bz=Math.min(h-1,Math.floor(v+radius));
    for(let j=az;j<=bz;j++) for(let i=ax;i<=bx;i++) {
      if((i-u)**2+(j-v)**2>radius*radius) continue;
      const k=j*w+i;
      if(road) sealed[k]=1;
      else elevation[k]=Math.max(elevation[k],top);
    }
  }
  for(const [x,y] of track.centerline) disk(x,y,track.half_width+0.75,0,true);
  for(const [x,y] of track.pit?.path || []) disk(x,y,5,0,true);
  // Open crowns admit part of the hemisphere. Dense stands and garage
  // roofs are opaque, with the front of the terraces lower than the back.
  for(let k=0;k<crowns.length;k+=4)
    disk(crowns[k],crowns[k+1],crowns[k+2],crowns[k+3]*0.72);
  for(const b of sections) {
    const height=b.kind==="main" ? 15 : b.kind==="club" ? 12 : 7;
    for(let x=-b.half;x<=b.half;x+=cell)
      for(let z=-b.depth;z<0;z+=cell)
        disk(...sitePoint(b,x,z),cell,height*(0.67-0.33*z/b.depth));
  }
  for(const b of track.pit?.boxes || []) {
    const c=Math.cos(b.heading),s=Math.sin(b.heading);
    for(let i=-5;i<=5;i+=cell)
      for(let j=4.5;j<12;j+=cell)
        disk(b.x+c*i+s*j,b.y+s*i-c*j,cell,10.8);
  }
  // Clear opposing roads near hairpins. The vertical horizon angle of
  // each sector integrates to sin²(theta) for a cosine-weighted dome.
  const data=new Uint8ClampedArray(w*h*4), sectors=[];
  const spokes=low ? 8 : 12;
  let margin=0;
  for(let i=0;i<spokes;i++) {
    const a=i*Math.PI*2/spokes,x=Math.cos(a),z=Math.sin(a), taps=[];
    for(let r=1;r*cell<=76;r*=1.68) {
      const u=Math.round(x*r),v=Math.round(z*r);
      taps.push({offset:u+w*v,inv:1/(cell*Math.hypot(u,v))});
      margin=Math.max(margin,Math.abs(u),Math.abs(v));
    }
    sectors.push({x,z,taps});
  }
  for(let i=0;i<w*h;i++) {
    if(sealed[i]) elevation[i]=0;
    data[4*i]=data[4*i+1]=128;
    data[4*i+2]=255;
    data[4*i+3]=sealed[i]?0:255;
  }
  for(let j=margin;j<h-margin;j++) for(let i=margin;i<w-margin;i++) {
    const k=j*w+i;
    let blocked=0,bx=0,bz=0;
    for(const {x,z,taps} of sectors) {
      let slope=0;
      for(let t=0;t<taps.length;t++) {
        const sample=taps[t];
        slope=Math.max(slope,(elevation[k+sample.offset]-0.8)*sample.inv);
      }
      const integral=slope*slope/(1+slope*slope);
      blocked+=integral;
      bx-=integral*x;
      bz-=integral*z;
    }
    data[4*k]=128+bx*360/spokes;
    data[4*k+1]=128+bz*360/spokes;
    data[4*k+2]=255*(1-blocked/spokes);
  }
  const map=new THREE.DataTexture(new Uint8Array(data.buffer),w,h);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  return {map,transform:new THREE.Vector4(x0,z0,1/(cell*w),1/(cell*h))};
}

// A tree's contact patch is much smaller than a sky-visibility cell.
// Keep the foot and three horizontal slices of the actual stands. The
// roots stay put as the sun moves and gaps between groups admit light.
export function bakeTreeCover(bounds, trees, low=false) {
  const pad=170, cell=Math.max(low ? 1.9 : .78,(bounds.span+2*pad)/(low ? 768 : 1536));
  const x0=bounds.minx-pad, z0=-bounds.maxy-pad;
  const w=Math.ceil((bounds.maxx-x0+pad)/cell), h=Math.ceil((-bounds.miny-z0+pad)/cell);
  const data=new Uint8Array(w*h*4);
  const merge=(k,a)=>{data[k]+=Math.round((255-data[k])*a);};
  for(let k=0;k<trees.length;k+=4) {
    const u=(trees[k]-x0)/cell-.5, v=(trees[k+1]-z0)/cell-.5;
    const r=trees[k+2], height=trees[k+3];
    const radius=Math.max(1,r/cell), reach=1.46*radius;
    if(u<-reach || v<-reach || u>w+reach || v>h+reach) continue;
    const x1=Math.max(1,Math.ceil(u-reach)), x2=Math.min(w-2,Math.floor(u+reach));
    const z1=Math.max(1,Math.ceil(v-reach)), z2=Math.min(h-2,Math.floor(v+reach));
    // The broadest part of the crown is around two thirds of its height.
    const width=y=>Math.max(.0,1.-((y/height-.64)/.53)**2);
    const lo=width(3.4), mid=width(7.0), high=width(12.5);
    const base=1/Math.max(1.35,radius*radius*.19);
    for(let j=z1;j<=z2;j++)for(let i=x1;i<=x2;i++) {
      const d=(i-u)**2+(j-v)**2, t=d/(radius*radius);
      if(t>=2.1) continue;
      const id=4*(j*w+i);
      const root=Math.max(0,1-d*base);
      merge(id,.56*root+.44*(1-t/2.1)**2);
      const a=1.6*t;
      merge(id+1,Math.min(.76,Math.max(0,1.36*lo-a)));
      merge(id+2,Math.min(.84,Math.max(0,1.36*mid-a)));
      merge(id+3,Math.min(.84,Math.max(0,1.36*high-a)));
    }
  }
  const map=new THREE.DataTexture(data,w,h);
  map.magFilter=THREE.LinearFilter;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;
  map.needsUpdate=true;
  return {map,transform:new THREE.Vector4(x0,z0,1/(cell*w),1/(cell*h))};
}

export const diffuseFieldGLSL=reliefGLSL+`
  uniform vec4 fieldSpace;
  uniform sampler2D fieldMap;
  uniform vec3 groundFlux;
  uniform vec4 roadBeam;
  uniform vec3 roadStone;
  // Use the same surface in the diffuse bounce and the glossy
  // reflection when the actual road is outside the camera view.
  vec3 groundAlbedo(float grass) {
    return mix(vec3(.095,.092,.090)*roadStone*roadBeam.w,vec3(.121,.145,.032),grass);
  }
  vec3 diffuseField(vec3 p, vec3 n, vec3 albedo, float sunshine, inout vec3 diffuse, inout vec3 specular) {
    vec2 uv=(p.xz-fieldSpace.xy)*fieldSpace.zw;
    vec4 field=texture2D(fieldMap,uv);
    float weight=1.0-smoothstep(1.4,12.0,p.y-altitude(p.xz));
    vec2 sky=(field.rg-128.0/255.0)*0.708;
    float mask=clamp(1.0-field.b-dot(n.xz,sky)*0.95,0.0,1.0)*weight;
    diffuse*=1.0-0.67*mask;
    specular*=1.0-0.38*mask;
    // Wide Lambertian return from the ground, incident predominantly
    // from below. Keep little of it on an upward-facing horizontal road.
    vec3 terrain=mix(vec3(0.157,0.15,0.142),vec3(0.132,0.192,0.053),field.a);
    float projected=0.5-0.5*n.y;
    // The two-metre asphalt scan has 5.2% mean reflectance before
    // mineral wash and tint. The beam reaches exposed pavement beside
    // the chassis, not the narrow strip directly below the underfloor.
    vec3 reflector=groundAlbedo(field.a);
    float horizon=smoothstep(.018,.48,p.y-altitude(p.xz));
    vec3 returned=.8*reflector*roadBeam.rgb*sunshine*horizon;
    diffuse+=albedo*(terrain*groundFlux+returned)*projected*weight*(1.0-0.62*mask);
    // Reuse this sample for the broad reflection on the tyre face.
    return reflector*(groundFlux+roadBeam.rgb*sunshine)*field.b;
  }`;
