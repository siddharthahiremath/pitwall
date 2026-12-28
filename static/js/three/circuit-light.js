// Uniforms for the shared sun and the row of work lights over the pit lane.
// The hyper renderer is also used outside Broadcast, where these stay off.
import * as THREE from "three";
import { cloudGLSL } from "./cycle.js";
import { bakeIrradiance, bakeTreeCover, diffuseFieldGLSL } from "./irradiance.js";

export const circuitLight = {
  probeLight:{value:new THREE.Vector3()},
  cloudPlane:{value:new THREE.Vector4()},
  workLine:{value:new THREE.Vector4()},
  workSize:{value:new THREE.Vector3()},
  groundFlux:{value:new THREE.Vector3()},
  roadBeam:{value:new THREE.Vector4(0,0,0,1)},
  roadStone:{value:new THREE.Color()},
  fieldSpace:{value:new THREE.Vector4()},
  fieldMap:{value:null},
  treeSpace:{value:new THREE.Vector4()},
  treeCover:{value:null},
};

// Both the road material and the light that bounces off it use the
// same mix of dark binder and pale aggregate.
export function roadTint(seed) {
  return .49+1.30*((seed>>>4)&255)/255;
}

// The local stone can run from iron-rich quartzite to cool basalt.
// Vary its hue separately from surface age, holding linear luminance
// constant. Use the same stone under the tyres and in the car's bounce.
export function roadStone(seed,out=new THREE.Color()) {
  const hash=Math.imul(seed,0x9e3779b1)>>>0;
  const iron=-.003+.074*(((hash>>>16)&255)/127.5-1);
  const olive=.012+.027*((hash&255)/127.5-1);
  const level=1-(.2126-.0722)*iron-.7152*olive;
  return out.setRGB(level+iron,level+olive,level-iron);
}

export function pavementLight(key,sun,seed,wet) {
  // Direct horizontal irradiance divided by pi, before the albedo of
  // the surface. Leave the diffuse sky and pit lights to groundFlux.
  const flux=key.intensity*Math.max(sun.y,0)*sun.day/Math.PI;
  const {r,g,b}=key.color;
  roadStone(seed,circuitLight.roadStone.value);
  circuitLight.roadBeam.value.set(r*flux,g*flux,b*flux,roadTint(seed)*(1-.56*wet));
}

export function lightCircuit(track,bounds,sections,crowns,low,trees=[]) {
  const {map,transform}=bakeIrradiance(track,bounds,sections,crowns,low);
  circuitLight.fieldMap.value?.dispose();
  circuitLight.fieldMap.value=map;
  circuitLight.fieldSpace.value.copy(transform);
  const cover=bakeTreeCover(bounds,trees,low);
  circuitLight.treeCover.value?.dispose();
  circuitLight.treeCover.value=cover.map;
  circuitLight.treeSpace.value.copy(cover.transform);
}

export function lightBoxes(boxes=[]) {
  const a=boxes[0], b=boxes.at(-1), u=circuitLight;
  if(!a) {
    u.workSize.value.set(0,0,0);
    return;
  }
  const span=Math.hypot(b.x-a.x,b.y-a.y);
  const step=span>0 ? span/(boxes.length-1) : 10;
  u.workLine.value.set(a.x,-a.y,Math.cos(a.heading),-Math.sin(a.heading));
  u.workSize.value.set(span+step*0.5,step,0);
}

export function moveClouds(sun,angle,cover) {
  const {x,y,z,direct,day}=sun;
  const light=day*(1-0.48*cover), warm=sun.dusk*(1-0.62*cover);
  circuitLight.probeLight.value.set(0.18+1.18*light+0.32*warm,0.20+1.16*light,0.26+1.06*light);
  circuitLight.groundFlux.value.set(0.08+1.02*light+0.24*warm,0.1+0.94*light,0.15+0.9*light);
  // The reflected pavement sees the same reduction in diffuse sky.
  circuitLight.groundFlux.value.multiplyScalar(1-.27*(sun.open ?? 0));
  const altitude=Math.max(0,y)+0.105;
  circuitLight.cloudPlane.value.set(
    x*1.2/altitude+Math.sin(angle)*1.27,
    z*1.68/altitude+Math.cos(angle)*1.27,
    direct*(1-0.92*cover)*THREE.MathUtils.smoothstep(y,0.03,0.22),
    cover
  );
  circuitLight.workSize.value.z=1-0.74*day*(1-0.55*cover);
}

export const circuitGLSL=`
  ${cloudGLSL}
  ${diffuseFieldGLSL}
  #define PITWALL_WORK_LINE
  uniform vec4 cloudPlane, workLine;
  uniform vec3 workSize;

  float sunTransmission(vec3 p) {
    if (cloudPlane.z<=0.001) return 1.0;
    vec2 uv=cloudPlane.xy+p.xz*(vec2(1.2,1.68)/640.0);
    // Project the same cloud edges as the visible deck. Average the
    // last octave over the solar disc instead of casting a hard edge.
    mat2 drift=mat2(1.68,1.17,-1.17,1.68);
    float thick=0.52*skyNoise(uv);
    uv=drift*uv+vec2(13.51,7.76);
    thick+=0.26*skyNoise(uv);
    uv=drift*uv+vec2(13.51,7.76);
    thick+=0.13*skyNoise(uv)+0.065*skyNoise(drift*uv+vec2(13.51,7.76));
    // Thin high cloud already attenuates the beam. Only dense patches
    // cast the second, local shadow across the course.
    float shadow=smoothstep(.60,.757,thick+.34*cloudPlane.w);
    return 1.0-cloudPlane.z*0.73*shadow;
  }

  // Integrate a run of short overhead strips and a softer row inside
  // the garages. Match the arm offsets and lamp height in paddock.js.
  vec3 workLight(vec3 p, vec3 n) {
    if (workSize.y<=0.0) return vec3(0.0);
    vec2 delta=p.xz-workLine.xy;
    vec2 right=vec2(-workLine.w,workLine.z);
    vec2 q=vec2(dot(delta,workLine.zw),dot(delta,right));
    float edge=min(q.x+workSize.y*0.5,workSize.x-q.x);
    if (edge<=-2.0 || q.y < -9.0 || q.y>12.0 || p.y>=4.52) return vec3(0.0);
    float x=q.x-workSize.y*floor(q.x/workSize.y+0.5);
    vec2 boom=vec2((x < -0.5 ? -2.30 : 1.30)-x,clamp(q.y,-1.32,1.32)-q.y);
    vec2 offset=workLine.zw*boom.x+right*boom.y;
    vec3 toLight=vec3(offset.x,3.84-p.y,offset.y);
    float reach=dot(toLight,toLight)+0.66;
    float incidence=max(0.0,dot(n,toLight)*inversesqrt(reach));
    float strip=(0.12+incidence)*smoothstep(-0.1,1.1,toLight.y)*10.8/(reach+2.4);
    float bay=(0.35+0.55*max(0.0,n.y))*smoothstep(0.5,4.4,q.y)
      *(1.0-smoothstep(9.0,11.1,q.y))*(1.0-smoothstep(3.75,4.28,abs(x)));
    float spill=smoothstep(-9.0,-3.0,q.y)*(1.0-smoothstep(2.8,4.9,q.y));
    return vec3(0.83,0.92,1.0)*workSize.z*smoothstep(-2.0,1.2,edge)
      *(strip*spill+1.25*bay)*(1.0-smoothstep(4.18,4.52,p.y));
  }`;
