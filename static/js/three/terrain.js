// A low, continuous terrain mesh behind the circuit. Build the crest in
// world coordinates so foreground trees and distant ridges move at
// different rates under a panning lens. Coordinates are still game XY.
import * as THREE from "three";
import { hillside } from "./canopy.js";

export function terrain(scene,{cx,cy,minx,maxx,miny,maxy},seed,picture=null,low=false) {
  // A sixth-order superellipse encloses the bounding rectangle. Expand
  // enough to keep even the corner of the paddock on flat ground.
  const ax=((maxx-minx)/2+122)*Math.pow(2,1/6);
  const ay=((maxy-miny)/2+122)*Math.pow(2,1/6);
  const phase=((seed || 0)%1024)*0.006136;
  const relief=0.13+0.87*((Math.imul(seed|0,48271)>>>8)%1024)/1023;
  function base(c,s) {
    return Math.pow((c/ax)**6+(s/ay)**6,-1/6);
  }
  function ridge(d,x,y) {
    if (d<=0) return 0;
    const shoulder=Math.min(1,d/149);
    const low=Math.sin(x*0.009+y*0.003+phase)*0.31+Math.cos(y*0.018-0.2*phase)*0.19;
    const roll=Math.sin(x*0.027-y*0.013+phase)*0.19+Math.sin(y*0.046+x*0.022)*0.088;
    const spine=0.5+0.5*Math.sin(x*0.005-y*0.002+phase+low*1.3);
    const cut=Math.abs(Math.sin(y*0.023+x*0.038+1.9*roll));
    const peak=0.65+low+roll+0.12*Math.sin(d*0.044)+0.13*(0.5-cut);
    const massif=THREE.MathUtils.smoothstep(d,350,1560);
    const rock=(1-cut)*Math.abs(Math.cos(0.073*x+0.052*y));
    const remote=massif*relief*(31+spine*spine*125+29*roll+17*rock);
    return shoulder*shoulder*(3-2*shoulder)*Math.max(5,15+peak*24+0.032*d+remote);
  }
  const rings=[];
  for(let d=0;d<2100;d+=d<280?16:d<780?32:63)rings.push(d);
  const samples=448, pos=[], faces=[], colors=[];
  const turn=2*Math.PI/samples;
  const axes=Array.from({length:samples},(_,i)=>{
    const c=Math.cos(i*turn),s=Math.sin(i*turn);
    return {c,s,inner:base(c,s)};
  });
  for(let j=0;j<rings.length;j++) {
    const d=rings[j];
    for(let i=0;i<samples;i++) {
      const {c,s,inner}=axes[i],r=inner+d,x=c*r,y=s*r;
      const h=ridge(d,x,y);
      pos.push(cx+x,h-0.18,-cy-y);
      const exposed=0.5+0.24*Math.sin(0.025*x+phase)+0.17*Math.cos(0.034*y)+0.09*Math.sin(0.21*x+0.16*y);
      const crag=THREE.MathUtils.smoothstep(h+exposed*44,92,188);
      colors.push(0.016+0.048*exposed+crag*0.064,0.032+0.063*exposed+crag*0.032,
        0.016+0.021*exposed+crag*0.058);
      if(j) {
        const a=(j-1)*samples+i,b=(j-1)*samples+(i+1)%samples;
        faces.push(a,a+samples,b,b,a+samples,b+samples);
      }
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute("color",new THREE.Float32BufferAttribute(colors,3));
  geo.setIndex(faces);
  geo.computeVertexNormals();
  const area=Math.sin(turn);
  const height=(i,j)=>pos[(j*samples+i)*3+1];
  const woods=picture && hillside(geo,seed,ground,picture,low);
  const material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1});
  material.customProgramCacheKey=()=>"hills-"+Number(!!woods);
  if(woods)material.addEventListener("dispose",()=>woods.cover.dispose());
  material.onBeforeCompile=shader=>{
    if(woods)Object.assign(shader.uniforms,{woodCover:{value:woods.cover},woodField:{value:woods.field}});
    shader.vertexShader="varying vec3 hill;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\n hill=position;");
    shader.fragmentShader=`
      varying vec3 hill;
      uniform sampler2D woodCover;
      uniform vec3 woodField;
      float brush(vec2 id) {
        vec3 h=fract(id.xyx*vec3(0.1031,0.1079,0.0973));
        h+=dot(h,h.yzx+31.32);
        return fract((h.x+h.y)*h.z);
      }
      float copse(vec2 p) {
        vec2 i=floor(p),f=smoothstep(vec2(0.0),vec2(1.0),fract(p));
        return mix(mix(brush(i),brush(i+vec2(1,0)),f.x),
          mix(brush(i+vec2(0,1)),brush(i+1.0),f.x),f.y);
      }
    `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      vec2 uvSlope=hill.xz+vec2(0.3,-0.58)*hill.y;
      float wood=copse(uvSlope*0.012);
      float scrub=copse(uvSlope*0.052);
      float detail=1.0-smoothstep(0.4,4.0,length(fwidth(uvSlope)));
      float leaves=mix(0.5,copse(uvSlope*0.36),detail);
      float meadow=smoothstep(0.34,0.73,0.6*wood+0.29*scrub+0.11*leaves);
      float bank=copse(uvSlope*.112+6.*scrub);
      diffuseColor.rgb*=mix(vec3(.58,.69,.7),vec3(1.58,1.28,.77),meadow)
        *(.37+.43*scrub+.42*leaves+.46*bank);
      ${woods ? `
      vec2 uv=.5+(hill.xz-woodField.xy)*woodField.z;
      float canopy=texture2D(woodCover,uv).r;
      diffuseColor.rgb*=1.-.46*canopy;
      #if NUM_DIR_LIGHTS>0
        vec3 d=directionalLights[0].direction*mat3(viewMatrix);
        vec2 stepUV=woodField.z*d.xz*(5./max(.23,d.y));
        float shadow=.47*texture2D(woodCover,uv+stepUV).r
          +.53*texture2D(woodCover,uv+2.*stepUV).r;
        diffuseColor.rgb*=1.-.56*shadow;
      #endif` : ""}`);
  };
  const mesh=new THREE.Mesh(geo,material);
  mesh.name="Circuit hills";
  mesh.userData.noAO=true;
  scene.add(mesh);

  // Express each tree in the two radial axes bracketing it. Locate the
  // actual rendered triangle, then use its barycentric height. Evaluating
  // the analytic ridge between samples can leave a whole tree in mid-air.
  function ground(x,y) {
    x-=cx; y-=cy;
    if(Math.abs(x)<(maxx-minx)/2+120 && Math.abs(y)<(maxy-miny)/2+120) return 0;
    const i=(Math.floor(Math.atan2(y,x)/turn)+samples)%samples,k=(i+1)%samples;
    const a=axes[i],b=axes[k];
    const u=(x*b.s-y*b.c)/area,v=(y*a.c-x*a.s)/area;
    const inside=d=>u/(a.inner+d)+v/(b.inner+d)<1;
    if(inside(0) || !inside(rings.at(-1)))return 0;
    let j=0,end=rings.length-1;
    while(end>j+1) {
      const mid=(end+j)>>1;
      if(inside(rings[mid]))end=mid; else j=mid;
    }
    const d=rings[j],e=rings[end];
    const nearB=v/(b.inner+d);
    const farA=(u-(1-nearB)*(a.inner+d))/(e-d);
    const nearA=1-nearB-farA;
    if(nearA>=0)return Math.max(0,height(i,j)*nearA+height(k,j)*nearB+height(i,end)*farA);
    const outerA=u/(a.inner+e);
    const innerB=((1-outerA)*(b.inner+e)-v)/(e-d);
    return Math.max(0,height(i,end)*outerA+height(k,j)*innerB+height(k,end)*(1-outerA-innerB));
  }
  if(woods)scene.add(...woods.batches);
  return ground;
}
