// Build the background rubber for each generated layout once, in the same
// longitudinal / lateral coordinates used by the game. Actual slides during
// the race lay their own tyre marks over this in view3d.
import * as THREE from "three";
import { weathering } from "./surfaces.js";

// The layout supplies points about four metres apart. Preserve those
// exact stations and the timing of every gap. Insert Catmull-Rom samples
// on bends for the visible road, paint and kerbs only. Each strip bases
// its sample count on the same centreline, so adjacent edges still meet.
export function bendRibbon(cl,s,length,a,b,mask) {
  const n=cl.length;
  const along=[], left=[], right=[], active=mask ? [] : null;
  function between(points,i,t) {
    if (!t) return points[i];
    const p=points[(i+n-1)%n],q=points[i],r=points[(i+1)%n],u=points[(i+2)%n];
    const k=t*(1-t)*0.5;
    const component=d=>q[d]*(1-t)+r[d]*t+k*((2*q[d]-p[d]-r[d])*(1-t)+(2*r[d]-q[d]-u[d])*t);
    return [component(0),component(1)];
  }
  for(let i=0;i<n;i++) {
    const p=cl[(i+n-1)%n],q=cl[i],r=cl[(i+1)%n],u=cl[(i+2)%n];
    const x=p[0]-q[0]-r[0]+u[0],y=p[1]-q[1]-r[1]+u[1];
    // Squared midpoint error from the straight chord, scaled by 256.
    const sag=x*x+y*y;
    const pieces=sag>0.26 ? 4 : sag>0.017 ? 2 : 1;
    const end=i+1<n ? s[i+1] : length;
    for(let j=0;j<pieces;j++) {
      const t=j/pieces;
      along.push(s[i]+(end-s[i])*t);
      left.push(between(a,i,t));
      right.push(between(b,i,t));
      active?.push(mask[i]);
    }
  }
  return [along,left,right,active];
}

// Unlike the course, the pit lane is open. At either end its tangent
// comes from the adjacent segment alone. Measure distance along the
// actual path so shoulder paint follows both the entry and the exit.
export function pitRibbon(path) {
  const pos=[], uv=[], indices=[];
  let length=0;
  for(let i=0;i<path.length;i++) {
    const [x,y]=path[i], a=path[Math.max(0,i-1)], b=path[Math.min(path.length-1,i+1)];
    const dx=b[0]-a[0], dy=b[1]-a[1], span=Math.hypot(dx,dy)||1;
    if(i) {
      length+=Math.hypot(x-a[0],y-a[1]);
      const k=2*i;
      indices.push(k-2,k-1,k,k-1,k+1,k);
    }
    for(const side of [6,-10]) {
      pos.push(x-side*dy/span,0.015,-y-side*dx/span);
      uv.push(length,side);
    }
  }
  const road=new THREE.BufferGeometry();
  road.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  road.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  road.setIndex(indices);
  road.computeVertexNormals();
  return {road,length};
}

// Relax a closed path towards minimum integrated squared curvature. With
// uniform spacing, each term is the squared second difference in world XY.
// The minimizer for one point uses neighbours at ±1 and ±2. Project it
// back onto the track normal, allowing room for the outside tyre. Coarse
// passes let the solution move out onto the straights before turn-in.
export function racingLine(track) {
  const { centerline:cl, heading, half_width:half }=track;
  const n=cl.length, bound=Math.max(0,half-1.18);
  const x=new Float64Array(n), y=new Float64Array(n);
  const nx=new Float64Array(n), ny=new Float64Array(n);
  const path=new Float32Array(n);
  for(let i=0;i<n;i++) {
    x[i]=cl[i][0]; y[i]=cl[i][1];
    nx[i]=-Math.sin(heading[i]); ny[i]=Math.cos(heading[i]);
  }
  for(const stride of [8,4,2,1]) {
    if(4*stride>=n) continue;
    // The weak centre bias keeps the path from wandering on long straights.
    const scale=1/(6+0.000086*stride**4);
    for(let pass=0;pass<40;pass++) {
      for(let k=0;k<n;k++) {
        const i=(pass&1)?n-1-k:k;
        const a=(i+n-stride)%n,b=(i+stride)%n,c=(i+n-2*stride)%n,d=(i+2*stride)%n;
        const u=4*(x[a]+x[b])-x[c]-x[d]-6*cl[i][0];
        const v=4*(y[a]+y[b])-y[c]-y[d]-6*cl[i][1];
        const offset=Math.max(-bound,Math.min(bound,(u*nx[i]+v*ny[i])*scale));
        path[i]=offset;
        x[i]=cl[i][0]+offset*nx[i]; y[i]=cl[i][1]+offset*ny[i];
      }
    }
  }
  return path;
}

// Stagger adjacent paver runs, with occasional localized newer strips.
// Build the plan in metres before sampling so every graphics tier sees
// the same joints. Keep pass-to-pass tonal variation realistic for a
// maintained circuit, and wrap the first section across the timing line.
function pavingPlan(length,seed) {
  const sample=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const count=Math.max(3,Math.round(length/190));
  const plan=[];
  for(let i=0;i<count;i++) {
    const dist=(i+0.27+0.46*sample())*length/count;
    const age=0.31+0.52*sample();
    const repair=sample()<0.20 ? Math.floor(sample()*4) : -1;
    const stagger=Math.min(5,length/(count*8));
    const runs=Array.from({length:4},(_,pass)=>{
      const raw=pass===repair
        ? Math.max(0.16,age-0.19-0.12*sample())
        : Math.min(0.91,Math.max(0.26,age+(sample()-0.5)*0.15));
      return {
        start:dist+(sample()-0.5)*stagger,
        value:Math.round(255*raw),
      };
    });
    plan.push(runs);
  }
  return plan;
}

// Small pieces of hot rubber are swept off the line and come to rest
// towards the outside of bends. Carry the load out of the corner in
// metres. Sampling the stations keeps the distribution independent of
// the resolution of the wear texture and of the road tessellation.
export function rubberBanks({length,s,curvature,half_width},line,uv,gravelBeds) {
  const n=line.length;
  const banks=new Float32Array(n*2);
  for(let i=0;i<n;i++) {
    let j=i;
    for(const behind of [0,8,18,32,50,74,104]) {
      const distance=s[i]-behind;
      while(j>i-n && s[(j+n)%n]+(j<0 ? -length : 0)>distance)j--;
      const c=curvature[(j+n)%n];
      const side=c>0 ? 0 : 1;  // Positive curvature puts the outside on the right.
      const deposit=Math.min(1,Math.abs(c)*71)*Math.exp(-behind/56);
      banks[2*i+side]=Math.max(banks[2*i+side],deposit);
    }
  }
  const out=new THREE.BufferAttribute(new Float32Array(4*uv.count),4);
  for(let i=0,k=0;i<uv.count;i++) {
    const dist=uv.getX(i)*length;
    while(k<n-1 && s[k+1]<=dist)k++;
    const b=(k+1)%n, t=(dist-s[k])/((b ? s[b] : length)-s[k]);
    const mix=(x,y)=>x+t*(y-x);
    // A light stone can only be carried back onto the track from
    // a gravel bed on this side. Fade out towards the swept centre.
    const lateral=uv.getY(i)*20-10;
    const trap=gravelBeds?.get(lateral<0 ? -1 : 1);
    const edge=trap ? Math.max(0,Math.min(1,2*Math.abs(lateral)/half_width-1)) : 0;
    out.setXYZW(i,lateral-mix(line[k],line[b]),
      mix(banks[2*k],banks[2*b]),mix(banks[2*k+1],banks[2*b+1]),
      trap ? edge*mix(trap[k],trap[b]) : 0);
  }
  return out;
}

// The shader resolves thin flakes in the surface. A handful of larger
// pieces stand proud of it, particularly in the view down a straight.
// Sample the finished triangles so that even a small fragment follows
// the actual bank and camber rather than a second terrain estimate.
export function roadDebris(road,random) {
  const {position,banks}=road.attributes;
  const matrices=[],colours=[];
  const a=new THREE.Vector3(),u=a.clone(),v=a.clone(),normal=a.clone();
  const right=a.clone(),across=a.clone(),centre=a.clone(),size=a.clone();
  const pose=new THREE.Matrix4(),turn=new THREE.Matrix4();
  const tint=new THREE.Color();
  for(let i=0;i<road.index.count;i+=3) {
    const j=road.index.getX(i),k=road.index.getX(i+1),l=road.index.getX(i+2);
    a.fromBufferAttribute(position,j);
    u.fromBufferAttribute(position,k).sub(a);
    v.fromBufferAttribute(position,l).sub(a);
    normal.crossVectors(u,v);
    const area=normal.length()*.5;
    // Whole and fractional clusters per square metre, independent of
    // subdivision. Leave the swept lane and quiet straights clear.
    const clusters=Math.floor(area*.236+random());
    if(!clusters)continue;
    normal.normalize();
    right.copy(u).normalize();
    across.crossVectors(right,normal);
    const run=u.length(),skew=v.dot(right),rise=v.dot(across);
    const field=(axis,s,t)=>(1-s-t)*banks.getComponent(j,axis)+s*banks.getComponent(k,axis)+t*banks.getComponent(l,axis);
    for(let b=0;b<clusters;b++) {
      let s=random(),t=random();
      if(s+t>1) { s=1-s; t=1-t; }
      const offset=field(0,s,t),d=Math.abs(offset);
      if(d<1.62)continue;
      const bank=field(offset<0 ? 1 : 2,s,t);
      const strip=THREE.MathUtils.smoothstep(d,1.62,2.68)*(1-.64*THREE.MathUtils.smoothstep(d,4.2,7.1));
      const stone=field(3,s,t)*.48;
      const r=random();
      if(r>=stone+bank*strip)continue;
      const gravel=r<stone;
      const count=1+Math.floor(5*random()**2);
      for(let m=0;m<count;m++) {
        // Scatter in metres on the road plane. A long, skewed triangle
        // must not stretch a cluster or carry a chip back onto the line.
        const dt=m ? .4*(random()-.5)/rise : 0;
        const p=m ? s+(.4*(random()-.5)-skew*dt)/run : s, q=t+dt;
        if(p<0 || q<0 || p+q>1 || Math.abs(field(0,p,q))<1.62)continue;
        if(gravel && field(3,p,q)<=0)continue;
        centre.copy(a).addScaledVector(u,p).addScaledVector(v,q);
        const w=.007+.012*random();
        if(gravel) {
          size.set(w*1.27,w*(.57+.6*random()),w);
          tint.setHex(0xcab394).multiplyScalar(.28+.63*random());
        } else {
          size.set(.012+.036*random(),w*(.4+.52*random()),w*.85);
          tint.setHex(0x282429).multiplyScalar(.48+.89*random());
        }
        pose.makeBasis(right,normal,across).multiply(turn.makeRotationY(2*Math.PI*random()));
        pose.scale(size).setPosition(centre).toArray(matrices,matrices.length);
        tint.toArray(colours,colours.length);
      }
    }
  }
  if(!colours.length)return null;
  // Sink the foot into the road. A dark contact edge rolls into the
  // exposed broken faces and the top ridge picks up the sun.
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute([
    -1,-.13,-.32, -.52,-.13,.76, .6,-.13,1, 1,-.13,-.02, .31,-.13,-.91,
    -.41,.72,.12, .22,1,-.04],3));
  g.setIndex([0,1,5, 1,2,5, 2,6,5, 2,3,6, 3,4,6, 4,0,5, 4,5,6]);
  g.setAttribute("color",new THREE.Float32BufferAttribute([.18,.26,.17,.24,.2,.81,1].flatMap(c=>[c,c,c]),3));
  g.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({roughness:.87,vertexColors:true});
  const mesh=new THREE.InstancedMesh(g,mat,colours.length/3);
  mesh.name="Loose rubber and gravel";
  mesh.instanceMatrix.array.set(matrices);
  mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(colours),3);
  mesh.receiveShadow=true;
  return mesh;
}

// R: rubbered groove, G: braking/exit scrub, B: fluid stains, A: surface age.
// One filtered texture replaces the fixed circuit bake. The datums are at
// texel centres. U wraps at the timing line and V spans -10..10 metres.
export function circuitWear(track,low=false,line=racingLine(track)) {
  const {length, s, curvature} = track;
  const n=line.length;
  const w=low?2048:4096, h=low?128:256;
  const pixels=new Uint8Array(w*h*4);
  const lane=new Float32Array(w), absCurv=new Float32Array(w), curvSign=new Float32Array(w);
  const cornerLoad=new Float32Array(w), brakeLoad=new Float32Array(w), exitLoad=new Float32Array(w);
  let seed=(track.scenery_seed ?? track.seed ?? 1327)>>>0;
  const paving=pavingPlan(length,seed^0x63a71519);
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const index=(i,j)=>4*(i+j*w);
  for(let i=0,k=0;i<w;i++) {
    const dist=(i+0.5)*length/w;
    while(k<n-1 && s[k+1]<dist) k++;
    const next=(k+1)%n, t=(dist-s[k])/((next?s[next]:length)-s[k]);
    lane[i]=line[k]+(line[next]-line[k])*t;
    const c=curvature[k]+(curvature[next]-curvature[k])*t;
    absCurv[i]=Math.abs(c);
    curvSign[i]=Math.sign(c);
    cornerLoad[i]=Math.min(1,absCurv[i]*50);
  }
  // Derive braking approaches and traction exits in physical metres so
  // rubber builds naturally before slow bends and fans softly on exits.
  const pxPerM=w/length;
  const aheadOffsets=[14,28,44,62,84,108].map(m=>Math.round(m*pxPerM));
  const behindOffsets=[10,22,36,54,74].map(m=>Math.round(m*pxPerM));
  for(let i=0;i<w;i++) {
    let peakAhead=0;
    for(let a=0;a<aheadOffsets.length;a++) {
      const c=absCurv[(i+aheadOffsets[a])%w];
      const weight=1-a*0.11;
      if(c*weight>peakAhead) peakAhead=c*weight;
    }
    const approaching=Math.max(0,peakAhead-absCurv[i]*0.55);
    brakeLoad[i]=Math.min(1,approaching*56);
    let peakBehind=0;
    for(let b=0;b<behindOffsets.length;b++) {
      const c=absCurv[(i-behindOffsets[b]+w)%w];
      const weight=1-b*0.14;
      if(c*weight>peakBehind) peakBehind=c*weight;
    }
    exitLoad[i]=Math.min(1,Math.max(0,peakBehind-absCurv[i]*0.35)*48);
  }
  const ph1=random()*6.283, ph2=random()*6.283, ph3=random()*6.283;
  const ph4=random()*6.283, ph5=random()*6.283;
  // Accumulate overlapping paths (primary apex groove plus defending,
  // late-apex, and exit-fan trajectories) instead of a single hard band.
  for(let i=0;i<w;i++) {
    const u=2*Math.PI*i/w;
    const cLoad=cornerLoad[i], bLoad=brakeLoad[i], eLoad=exitLoad[i];
    const spread=0.56+0.52*(1-cLoad)+0.38*eLoad+0.26*bLoad;
    const off1=(0.46+0.24*Math.sin(u*3+ph1))*spread;
    const off2=-(0.50+0.26*Math.cos(u*5+ph2))*spread;
    const off3=(1.05*Math.sin(u*7+ph3)+0.32*curvSign[i])*spread;
    const intensity=Math.min(1.12,0.31+0.44*cLoad+0.41*bLoad+0.19*eLoad)
      *(0.87+0.08*Math.sin(u*17+ph4)+0.05*Math.cos(u*31+ph5));
    const twinSharp=1.35+1.15*Math.max(cLoad,bLoad)-0.32*eLoad;
    const washWidth=0.22/(1+0.45*eLoad+0.22*(1-cLoad));
    const outWeight=1+0.18*cLoad, inWeight=1-0.18*cLoad;
    const halfSpan=5.4;
    const start=Math.max(0,Math.floor((lane[i]+10-halfSpan)*h/20));
    const end=Math.min(h,Math.ceil((lane[i]+10+halfSpan)*h/20));
    for(let j=start;j<end;j++) {
      const across=(j+0.5)*20/h-10-lane[i];
      // Lateral load transfer concentrates rubber on the outside loaded tyre
      // through corners while converging continuously to balanced twin tracks on straights.
      const dOut=across+curvSign[i]*0.785, dIn=across-curvSign[i]*0.785;
      const twin=curvSign[i]
        ? 76*(outWeight*Math.exp(-dOut*dOut*twinSharp)+inWeight*Math.exp(-dIn*dIn*twinSharp))
        : 76*Math.exp(-twinSharp*(Math.abs(across)-0.785)**2);
      const p0=twin+52*Math.exp(-across*across*washWidth);
      const a1=across-off1, d1=Math.abs(a1)-0.785;
      const p1=44*Math.exp(-d1*d1*1.45)+32*Math.exp(-a1*a1*0.24);
      const a2=across-off2, d2=Math.abs(a2)-0.785;
      const p2=40*Math.exp(-d2*d2*1.35)+28*Math.exp(-a2*a2*0.22);
      const a3=across-off3;
      const p3=22*Math.exp(-a3*a3*0.18);
      const val=intensity*(0.58*p0+0.20*p1+0.15*p2+0.07*p3)*1.38;
      pixels[index(i,j)]=Math.min(216,Math.round(val));
    }
  }
  // Deposit the two wheels along the same curved route. Braking pressure
  // ramps up on approach, then falls off through the turn. The unloaded
  // inside tyre can lock by itself. Other marks have a second, fainter run.
  function trace(start,metres,pathOffset,slip,side,strength,widthScale=1) {
    // Keep the same path and pressure profile when Low integrates the
    // mark on a coarser grid. Advancing the circuit random generator
    // once per pixel would move all later marks on that tier.
    const span=metres*pxPerM, phase=random()*2*Math.PI;
    // A loaded contact patch lays rubber across the tread. The softer
    // edge of each shoulder is a few centimetres wide. Integrate that
    // boundary over the width of one map cell, including on Low.
    const half=(0.125+0.045*random())*widthScale;
    const blend=10/h+0.019;
    const radius=Math.ceil((half+blend)*h/20);
    for(let k=Math.ceil(start-0.5);k+0.5<=start+span;k++) {
      const i=(k%w+w)%w, t=(k+0.5-start)/span;
      const mid=lane[i]+pathOffset+slip*t*t+side*0.795;
      const pressure=Math.min(1,t*5.2,(1-t)*3.7)*(0.91+0.09*Math.sin(phase+t*metres*1.17));
      const centre=(mid+10)*h/20-0.5;
      for(let j=Math.max(0,Math.round(centre)-radius);j<=Math.min(h-1,Math.round(centre)+radius);j++) {
        const d=(j-centre)*20/h;
        const coverage=Math.min(1,Math.max(0,0.5+(half-Math.abs(d))/(2*blend)));
        const soft=coverage*(0.88+0.12*side*d/half);
        const p=index(i,j)+1;
        pixels[p]=Math.min(212,pixels[p]+strength*pressure*soft);
      }
    }
  }
  for(let k=0;k<n;k++) {
    const c=Math.abs(curvature[k]);
    if(c<0.006) continue;
    let peak=true;
    const around=Math.max(1,Math.round(28*n/length));
    for(let r=1;r<=around;r++) {
      if(Math.abs(curvature[(k+n-r)%n])>=c || Math.abs(curvature[(k+r)%n])>c) { peak=false; break; }
    }
    if(!peak) continue;
    const inside=Math.sign(curvature[k]);
    const severity=Math.min(1,c*38);
    // Braking approach deposits: staggered lockups and overlapping scrubbing.
    const count=3+Math.round(severity*13);
    for(let run=0;run<count;run++) {
      const start=(s[k]-random()*72-14)*pxPerM;
      const off=(2.6+1.95*severity)*(random()-0.5), slip=(random()-0.55)*1.41;
      const metres=11+random()*46;
      const idx0=(Math.floor(start)%w+w)%w;
      const force=(0.48+0.52*Math.max(cornerLoad[idx0],brakeLoad[idx0]))*(52+random()**2*157);
      trace(start,metres,off,slip,inside,force);
      if(random()>0.36) trace(start,metres,off,slip,-inside,force*0.68);
    }
    // Softer exit traction washes fanning toward the outside kerb.
    const exits=2+Math.round(severity*3);
    for(let run=0;run<exits;run++) {
      const start=(s[k]+4+random()*24)*pxPerM;
      const off=(random()-0.5)*2.0, drift=-inside*(0.45+random()*1.4);
      const metres=10+random()*28, force=34+random()*46;
      trace(start,metres,off,drift,-inside,force,1.35);
      trace(start,metres,off,drift,inside,force*0.72,1.25);
    }
  }
  // Off-line runs and braking corrections remain visible between turns.
  for(let run=0;run<Math.round(length/45);run++) {
    const i=random()*w, side=random()<0.5?-1:1;
    const off=5.2*(random()-0.5), slip=(random()-0.5)*2.2;
    const metres=4+random()*37;
    trace(i,metres,off,slip,side,31+120*random()**2);
    if(random()<0.36) trace(i,metres,off,slip,-side,36+56*random());
  }
  // Fluid, oil and clutch-dust stains: concentrate along the starting grid
  // launch zone and heavy-load traction exits, with sparse off-line spots.
  const gridSpan=Math.min(w,Math.round(145*w/length));
  for(let k=0;k<gridSpan;k++) {
    const i=(w-Math.round(120*w/length)+k+w)%w;
    const env=Math.sin(Math.PI*k/Math.max(1,gridSpan));
    const strength=(68+58*env)*env;
    for(const slot of [-3.2,3.2]) {
      const centre=slot;
      const j0=Math.max(0,Math.floor((centre+10-0.55)*h/20));
      const j1=Math.min(h-1,Math.ceil((centre+10+0.55)*h/20));
      for(let j=j0;j<=j1;j++) {
        const d=((j+0.5)*20/h-10-centre)/0.48;
        if(Math.abs(d)<1) pixels[index(i,j)+2]=Math.max(pixels[index(i,j)+2],Math.round((1-d*d)*strength));
      }
    }
  }
  for(let m=0;m<Math.round(length/52);m++) {
    const start=Math.floor(random()*w);
    const load=Math.max(cornerLoad[start],exitLoad[start],brakeLoad[start]);
    const off=(random()-0.5)*(load>0.35 ? 4.4 : 7.6);
    const span=1+Math.ceil((1.5+random()*5.5)*w/length);
    const width=0.12+random()*0.34;
    for(let k=0;k<span;k++) {
      const i=(start+k)%w;
      const centre=lane[i]+off+(random()-0.5)*0.10;
      const power=(0.90-0.62*k/span)*(0.72+0.38*load);
      for(let j=0;j<h;j++) {
        const d=((j+0.5)*20/h-10-centre)/(power*width);
        if(Math.abs(d)<1) pixels[index(i,j)+2]=Math.max(pixels[index(i,j)+2],Math.min(210,Math.round(power*(1-d*d)*(92+118*random()))));
      }
    }
  }
  for(let j=0;j<h;j++) {
    const lat=(j+0.5)*20/h-10;
    const pass=Math.min(3,Math.max(0,Math.floor((lat+7.5)/3.75)));
    let value=paving.at(-1)[pass].value, next=0;
    for(let i=0;i<w;i++) {
      if(next<paving.length && (i+0.5)*length/w>=paving[next][pass].start)
        value=paving[next++][pass].value;
      pixels[index(i,j)+3]=value;
    }
  }
  const texture=new THREE.DataTexture(pixels,w,h,THREE.RGBAFormat);
  texture.wrapS=THREE.RepeatWrapping;
  texture.generateMipmaps=true;
  texture.magFilter=THREE.LinearFilter;
  texture.minFilter=THREE.LinearMipmapLinearFilter;
  texture.anisotropy=low?4:8;
  texture.needsUpdate=true;
  return texture;
}

// The road remains visible through missing paint. Filter small chips into
// the paint colour as the stripe recedes, keeping a continuous distant line.
export function edgePaint(half,wear,noise,wet) {
  const mat=new THREE.MeshStandardMaterial({color:0xc7c6be,roughness:0.78});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.edgeWear={value:wear};
    shader.uniforms.paintBase=weathering();
    shader.uniforms.edgeWidth={value:half};
    shader.uniforms.edgeWet=wet;
    shader.vertexShader="attribute vec2 uvR; varying vec2 road, mark;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nroad=uvR; mark=uv;");
    shader.fragmentShader=noise+`
      uniform sampler2D edgeWear,paintBase;
      uniform float edgeWidth, edgeWet;
      varying vec2 road, mark;
    `+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        float inward=edgeWidth-abs(mark.y);
        float coarse=vn(mark*vec2(0.62,23.0));
        float grain=vn(mark*vec2(73.0,106.0));
        float close=1.0-smoothstep(0.012,0.069,length(fwidth(mark)));
        // The sprayed stripe follows the coarse stones underneath it.
        // Integrate speckles over the projected area before discarding
        // the occasional bare patch at the very edge of the stripe.
        vec3 fleck=texture2D(paintBase,mark/7.42).rgb;
        float worn=smoothstep(.52,.91,.46*coarse+.54*fleck.g);
        float slip=0.009*(vn(vec2(mark.x*0.42,9.0))-0.5);
        float border=abs(inward-0.108+slip)+0.018*(coarse-0.5)+close*0.014*(grain-0.5);
        vec2 contact=texture2D(edgeWear,road).rg;
        float rub=dot(contact,vec2(0.89,1.04));
        float missing=smoothstep(0.56,0.94,coarse*0.41+grain*0.59+rub*0.21);
        if(border>0.095 || missing*close>0.85) discard;
        float feather=smoothstep(0.083,0.108,border);
        float chipped=mix(.078,missing,close)+.37*worn;
        float paintDamp=edgeWet*smoothstep(0.18,0.84,coarse*0.58+vn(mark*vec2(0.19,3.8))*0.42);
        diffuseColor.rgb*=max(0.076,(0.739+0.22*coarse-0.38*feather+0.26*fleck.r)*
          (1.0-0.82*chipped)*(1.0-min(0.84,rub)));
        // Wet road paint darkens modestly and shifts slightly cooler in saturated
        // patches so track borders harmonize with damp tarmac without looking glossy-flat.
        diffuseColor.rgb*=(1.0-0.19*edgeWet-0.11*paintDamp)*mix(vec3(1.0),vec3(0.95,0.975,1.02),paintDamp*0.6);
      `)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        roughnessFactor=clamp(roughnessFactor+0.12*chipped-0.20*edgeWet-0.22*paintDamp*(1.0-0.65*chipped),0.24,0.96);
      `);
  };
  return mat;
}
