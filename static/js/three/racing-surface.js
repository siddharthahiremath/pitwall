// Build the background rubber for each generated layout once, in the same
// longitudinal / lateral coordinates used by the game. Actual slides during
// the race lay their own tyre marks over this in view3d.
import * as THREE from "three";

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

// Stagger adjacent paver runs, with occasional newer strips across a section
// that was already open. Build the plan in metres before sampling it so every
// graphics tier sees the same joints. The first section spans the timing line.
function pavingPlan(length,seed) {
  const sample=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const count=Math.max(2,Math.round(length/202));
  const plan=[];
  for(let i=0;i<count;i++) {
    const dist=(i+0.27+0.46*sample())*length/count;
    const age=0.16+0.74*sample(), repair=sample()<0.3 ? Math.floor(sample()*4) : -1;
    const stagger=Math.min(6,length/(count*8));
    const runs=Array.from({length:4},(_,pass)=>({
      start:dist+(sample()-0.5)*stagger,
      value:Math.round(255*(pass===repair ? 0.065+0.15*sample() : age+(sample()-0.5)*0.123)),
    }));
    plan.push(runs);
  }
  return plan;
}

// R: polished line, G: lateral scrub, B: fluid stains, A: surface age.
// One filtered texture replaces the fixed circuit bake. The datums are at
// texel centres. U wraps at the timing line and V spans -10..10 metres.
export function circuitWear(track,low=false,line=racingLine(track)) {
  const {length, s, curvature} = track;
  const n=line.length;
  const w=low?2048:4096, h=low?128:256;
  const pixels=new Uint8Array(w*h*4);
  const lane=new Float32Array(w), load=new Float32Array(w);
  let seed=(track.scenery_seed ?? track.seed ?? 1327)>>>0;
  const paving=pavingPlan(length,seed^0x63a71519);
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const index=(i,j)=>4*(i+j*w);
  // The field spreads out on straights and compresses on the way into
  // corners. Model several paths through the wash, each drifting over
  // tens of metres. Integer cycles keep the deposits continuous at lap 0.
  const wave=(metres,phase)=>2*Math.PI*Math.round(length/metres)*phase;
  for(let i=0,k=0;i<w;i++) {
    const dist=(i+0.5)*length/w;
    while(k<n-1 && s[k+1]<dist) k++;
    const next=(k+1)%n, t=(dist-s[k])/((next?s[next]:length)-s[k]);
    lane[i]=line[k]+(line[next]-line[k])*t;
    load[i]=Math.min(1,Math.abs(curvature[k]+(curvature[next]-curvature[k])*t)*46);
    const u=dist/length, spread=1-0.61*load[i];
    const drift=spread*(0.35*Math.sin(wave(124,u))+0.11*Math.sin(wave(49,u)));
    const pass=spread*(1.16*Math.sin(wave(311,u)+1.4)+0.46*Math.sin(wave(92,u)));
    const pressure=0.68+0.32*Math.sin(wave(77,u)+1.2);
    const start=Math.max(0,Math.floor((lane[i]+6)*h/20)), end=Math.min(h,start+Math.ceil(h*0.4));
    for(let j=start;j<end;j++) {
      const across=(j+0.5)*20/h-10-lane[i];
      const trackWidth=Math.abs(across)-0.795;
      const groove=Math.abs(across-drift)-0.795, other=Math.abs(across-pass)-0.795;
      const wash=56*Math.exp(-trackWidth*trackWidth*2.15)+42*Math.exp(-across*across*0.24);
      const tread=82*pressure*Math.exp(-groove*groove*21)+47*Math.exp(-other*other*15);
      pixels[index(i,j)]=(0.73+0.27*load[i])*(wash+tread);
    }
  }
  // Deposit the two wheels along the same curved route. Braking pressure
  // ramps up on approach, then falls off through the turn. The unloaded
  // inside tyre can lock by itself. Other marks have a second, fainter run.
  function trace(start,metres,pathOffset,slip,side,strength) {
    const steps=Math.max(2,Math.ceil(metres*w/length));
    const breadth=0.09+0.092*random();
    for(let k=0;k<=steps;k++) {
      const i=((start+k)%w+w)%w,t=k/steps;
      const mid=lane[i]+pathOffset+slip*t*t+side*0.795;
      const pressure=Math.min(1,t*6,(1-t)*3.1)*(0.79+random()*0.21);
      const centre=(mid+10)*h/20-0.5;
      const radius=Math.ceil(breadth*h/20)+1;
      for(let j=Math.max(0,Math.round(centre)-radius);j<=Math.min(h-1,Math.round(centre)+radius);j++) {
        const d=Math.abs(j-centre)*20/h;
        const coverage=Math.min(1,Math.max(0,(breadth-d)*h/20+0.5));
        const p=index(i,j)+1;
        pixels[p]=Math.min(225,pixels[p]+strength*pressure*coverage);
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
    const count=3+Math.round(Math.min(1,c*38)*5);
    for(let run=0;run<count;run++) {
      const start=Math.floor((s[k]-random()*64-12)*w/length);
      const off=2.8*(random()-0.5), slip=(random()-0.58)*1.86;
      const metres=6+random()*37, force=(0.52+0.48*load[(start%w+w)%w])*(66+random()*104);
      trace(start,metres,off,slip,inside,force);
      if(random()>0.42) trace(start,metres,off,slip,-inside,force*0.65);
    }
  }
  // Off-line runs and braking corrections remain visible between turns.
  for(let run=0;run<Math.round(length/69);run++) {
    const i=Math.floor(random()*w), side=random()<0.5?-1:1;
    const off=5*(random()-0.5), slip=(random()-0.5)*2.35;
    const metres=3+random()*34;
    trace(i,metres,off,slip,side,38+79*random());
    if(random()<0.38) trace(i,metres,off,slip,-side,33+43*random());
  }
  for(let m=0;m<Math.round(length/38);m++) {
    const start=Math.floor(random()*w), off=(random()-0.5)*8.1;
    const span=1+Math.ceil(random()*6*w/length);
    const width=0.074+random()*0.33;
    for(let k=0;k<span;k++) {
      const i=(start+k)%w;
      const centre=lane[i]+off+(random()-0.5)*0.11;
      const power=0.95-0.68*k/span;
      for(let j=0;j<h;j++) {
        const d=((j+0.5)*20/h-10-centre)/(power*width);
        if(Math.abs(d)<1) pixels[index(i,j)+2]=power*(1-d*d)*(97+142*random());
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
  const mat=new THREE.MeshStandardMaterial({color:0xd6d5ca,roughness:0.74});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.edgeWear={value:wear};
    shader.uniforms.edgeWidth={value:half};
    shader.uniforms.edgeWet=wet;
    shader.vertexShader="attribute vec2 uvR; varying vec2 road, mark;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nroad=uvR; mark=uv;");
    shader.fragmentShader=noise+`
      uniform sampler2D edgeWear;
      uniform float edgeWidth, edgeWet;
      varying vec2 road, mark;
    `+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        float inward=edgeWidth-abs(mark.y);
        float coarse=vn(mark*vec2(0.62,23.0));
        float grain=vn(mark*vec2(73.0,106.0));
        float close=1.0-smoothstep(0.014,0.10,fwidth(inward));
        float slip=0.009*(vn(vec2(mark.x*0.42,9.0))-0.5);
        float border=abs(inward-0.108+slip)+0.018*(coarse-0.5)+close*0.014*(grain-0.5);
        vec2 contact=texture2D(edgeWear,road).rg;
        float rub=dot(contact,vec2(0.89,1.04));
        float missing=smoothstep(0.56,0.94,coarse*0.41+grain*0.59+rub*0.21);
        if(border>0.095 || missing*close>0.85) discard;
        float feather=smoothstep(0.083,0.108,border);
        float chipped=mix(0.093,missing,close);
        diffuseColor.rgb*=max(0.076,(0.86+0.19*coarse-0.29*feather)*
          (1.0-0.82*chipped)*(1.0-min(0.86,rub)));
      `)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        roughnessFactor+=0.11*chipped-0.37*edgeWet;
      `);
  };
  return mat;
}
