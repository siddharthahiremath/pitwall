// A pair of local horizons along each side of the circuit. The wall and the
// skyline have different parallax. They stay available behind the camera and
// in the mirrors without rendering six more faces per car.
import * as THREE from "three";
import { sitePoint } from "./venues.js";
import { boardPlan, boardSpan } from "./barriers.js";
import { slope } from "./relief.js";
import { skyField, cloudPhotoGLSL } from "./cycle.js";
import { circuitLight } from "./circuit-light.js";

const boardColours=[0x282933,0x23665c,0xb63d43,0x2d4464,0xe2bd54,0xd6d3c8]
  .map(hex=>new THREE.Color(hex));
const grey=new THREE.Color(0x959699);
const whiteRail=new THREE.Color(0xd5d4cb);
export function bakeHorizon(track,runs,sections,trees) {
  const {centerline:cl,heading,wall_left,wall_right}=track, n=cl.length;
  // Each pair of rows stores the left and right sightlines at the same
  // station. Wall, skyline and banner have different angular extents.
  const data=new Uint8Array(n*6*4);
  const plan=boardPlan(track.scenery_seed);
  for(const [path,closed,side,strip] of runs) {
    const sign=side ?? (wall_left.includes(path[0]) ? 1 : -1);
    const span=strip ?? boardSpan(path,closed,sign,(sign>0 ? wall_left : wall_right).indexOf(path[0]));
    let u=span.offset;
    for(let i=0;i<path.length;i++) {
      const q=path[i],p=path[i-1];
      if(i) u+=Math.hypot(q[0]-p[0],q[1]-p[1])*span.scale;
      const k=4*((span.first+i)%n+(sign<0 ? n : 0));
      const row=plan[Math.floor(u/10)%plan.length];
      // CanvasTexture uploads the top of the printed atlas at v=1.
      // Both meshes sample upwards from v=0, so slot zero reflects
      // the last of the six designs drawn by signs().
      const col=row===-3 ? whiteRail : boardColours[5-row] ?? grey;
      data[k]=255*col.r; data[k+1]=255*col.g; data[k+2]=255*col.b; data[k+3]=255;
      if(row>=6) {
        const high=boardColours[5-(row-6)], j=k+16*n;
        data[j]=255*high.r; data[j+1]=255*high.g; data[j+2]=255*high.b; data[j+3]=255;
      }
    }
  }

  // Rasterise actual planted crowns and spectator bays onto the perpendicular
  // planes. Store angular height for the silhouette and fill small gaps only
  // where the geometry overlaps. Empty texels leave the sky probe intact.
  const cells=new Map(), key=(x,y)=>Math.floor(x/48)*65536+Math.floor(y/48);
  function insert(x,y,r,h,colour) {
    const id=key(x,y);
    if(!cells.has(id)) cells.set(id,[]);
    cells.get(id).push({x,y,r,h,colour});
  }
  for(let j=0;j<trees.length;j+=4)
    insert(trees[j],trees[j+1],trees[j+2],trees[j+3],null);
  for (const b of sections) {
    const tall=b.kind==="main", height=tall ? 16 : b.kind==="club" ? 12.7 : 8;
    for(let x=-b.half+2;x<b.half;x+=4) {
      const [u,v]=sitePoint(b,x,-4);
      insert(u,v,3.4,height, (x+2)%12 ? [52,54,61] : [36,37,42]);
    }
  }
  for(let i=0;i<n;i++) {
    const [x,y]=cl[i], c=Math.cos(heading[i]), s=Math.sin(heading[i]), id=key(x,y);
    for(let a=-2;a<=2;a++) for(let b=-2;b<=2;b++) {
      const group=cells.get(id+a*65536+b);
      if(!group) continue;
      for(const p of group) {
        const dx=p.x-x,dy=p.y-y, along=dx*c+dy*s;
        if(Math.abs(along)>p.r) continue;
        const side=dy*c-dx*s, dist=Math.abs(side);
        if(dist<6 || dist>96) continue;
        const k=4*(i+(side>0 ? 2 : 3)*n);
        const height=p.h*(p.colour ? 1 : 1-0.42*(along/p.r)**2);
        const value=Math.min(255,Math.round(255*height/dist));
        if(value<=data[k+3]) continue;
        data[k]=p.colour?.[0] ?? 7+dist*0.11;
        data[k+1]=p.colour?.[1] ?? 14+dist*0.14;
        data[k+2]=p.colour?.[2] ?? 6+dist*0.13;
        data[k+3]=value;
      }
    }
  }
  const tex=new THREE.DataTexture(data,n,6);
  tex.wrapS=THREE.RepeatWrapping;
  tex.magFilter=tex.minFilter=THREE.LinearFilter;
  tex.needsUpdate=true;
  return tex;
}

// Bind the last linear scene only during the main camera render. The
// composer recycles it as a scratch target after temporal accumulation.
const screen={
  paintHistory:{value:null},
  paintProjection:{value:new THREE.Matrix4()},
  paintScale:{value:new THREE.Vector2()},
};

// A trackside board can reuse the same previous scene as the paint
// reflections. No additional camera pass or render target is needed.
export const venueFeed={sceneFeed:screen.paintHistory, feedScale:screen.paintScale};

export function reflectionFrame(pass) {
  const ready=pass?.enabled && pass.uniforms.valid.value;
  const scale=screen.paintScale.value;
  screen.paintHistory.value=ready ? pass.history.texture : null;
  if(!ready) { scale.set(0,0); return; }
  const matrix=screen.paintProjection.value.copy(pass.uniforms.prevVP.value);
  // The length of each projected row is focal length in NDC, independent
  // of the camera's world-space attitude. Convert to texture coordinates.
  const e=matrix.elements;
  // Previous VP includes the subpixel sample offset. The resolved
  // colour we trace against sits on the unshifted display grid.
  const offset=pass.uniforms.offsets?.value;
  if(offset) for(let i=0;i<16;i+=4) {
    e[i]+=2*offset.z*e[i+3];
    e[i+1]+=2*offset.w*e[i+3];
  }
  scale.set(Math.hypot(e[0],e[4],e[8])/2,Math.hypot(e[1],e[5],e[9])/2);
}

export function lightProbe() {
  return {
    ...screen,
    rimCentre:{value:Array.from({length:4},()=>new THREE.Vector3())},
    rimAxis:{value:Array.from({length:4},()=>new THREE.Vector3())},
    roadPlane:{value:new THREE.Vector4(0,1,0,0)}, trackProbe:{value:null},
    trackBasis:{value:new THREE.Vector4()},
    trackStation:{value:new THREE.Vector4(0,0,0,0)},
    rivalFrame:{value:[new THREE.Vector4(),new THREE.Vector4()]},
    rivalPaint:{value:[new THREE.Vector4(),new THREE.Vector4()]},
    ...circuitLight,
  };
}
// Express the wheel centres and axles in the sprung shell's frame. Ignore
// spin about the axle, but carry the actual kingpin rotation and damper
// travel. No feedback from the paint shader to the pose or tyre dynamics.
const inverseBody=new THREE.Quaternion();
export function locateWheels(probe,body,wheels) {
  inverseBody.copy(body.quaternion).invert();
  for(let i=0;i<wheels.length;i++) {
    const {steer,spin}=wheels[i];
    probe.rimCentre.value[i].copy(spin.position).applyQuaternion(steer.quaternion)
      .add(steer.position).sub(body.position).applyQuaternion(inverseBody);
    probe.rimAxis.value[i].set(0,0,1).applyQuaternion(steer.quaternion).applyQuaternion(inverseBody);
  }
}

const tint=new THREE.Color();
function rival(u,i,car,d2) {
  const paint=u.rivalPaint.value[i];
  if(!car) { paint.w=0; return; }
  u.rivalFrame.value[i].set(car.x,-car.y,Math.cos(car.h),-Math.sin(car.h));
  tint.set(car.color || "#777");
  paint.set(tint.r,tint.g,tint.b,1-THREE.MathUtils.smoothstep(d2,49,144));
}

export function locateProbe(u,track,map,car,field,enabled,close=false) {
  const station=u.trackStation.value;
  u.trackProbe.value=map;
  if(!enabled || !map) { station.w=0; return; }
  // A tangent plane through the contact patch, expressed in world XZ.
  // Project reflection rays against the grade, including on a crest.
  const {rise,bank}=slope(car.x,-car.y,0);
  u.roadPlane.value.set(-rise,1,-bank,car.x*rise-car.y*bank-(car.altitude||0)-.02);
  const {length,centerline:cl,s,heading}=track, n=cl.length;
  // Telemetry s is stepped at network frequency. Use it only to choose the
  // correct branch at hairpins, then project the interpolated world pose.
  let i=Math.floor((car.s||0)*n/length);
  i=((i%n)+n)%n;
  let nearest=Infinity, k=i;
  const steps=Math.ceil(26*n/length);
  for(let j=i-steps;j<=i+steps;j++) {
    const id=(j+n)%n;
    const dx=car.x-cl[id][0],dy=car.y-cl[id][1];
    const d=dx*dx+dy*dy;
    if(d<nearest) { nearest=d; k=id; }
  }
  const x=cl[k][0],y=cl[k][1], c=Math.cos(heading[k]),sn=Math.sin(heading[k]);
  const along=(car.x-x)*c+(car.y-y)*sn;
  const j=(k+(along>=0 ? 1 : -1)+n)%n;
  const step=Math.hypot(cl[j][0]-x,cl[j][1]-y);
  const f=Math.min(1,Math.abs(along)/Math.max(0.01,step));
  const angle=heading[k]+f*Math.atan2(Math.sin(heading[j]-heading[k]),Math.cos(heading[j]-heading[k]));
  u.trackBasis.value.set(x+f*(cl[j][0]-x),-y-f*(cl[j][1]-y),Math.cos(angle),-Math.sin(angle));
  station.set(s[k]+Math.sign(along)*f*step+0.5*length/n,1/length,track.wall,close ? 2 : 1);
  let first,second, a=144,b=144;
  for(const other of field) {
    if(other.id===car.id) continue;
    const dx=other.x-car.x,dy=other.y-car.y,d2=dx*dx+dy*dy;
    if(d2<a) { second=first; b=a; first=other; a=d2; }
    else if(d2<b) { second=other; b=d2; }
  }
  rival(u,0,first,a);
  rival(u,1,second,b);
}

export const nearbyGLSL=`
  uniform vec3 rimCentre[4], rimAxis[4];

  // Project the tyre onto the plane perpendicular to the reflected ray.
  // This silhouette is the projected axle swept by an elliptical end
  // cap. Erode it by the shoulder radius, then roll that edge back out.
  float casing(vec3 to, vec3 axis, vec3 ray, float halfWidth, float spread) {
    float travel=dot(ray,to);
    if(travel<0.03 || travel>3.25) return 0.0;
    vec3 delta=to-travel*ray;
    float cosine=abs(dot(ray,axis));
    float sine=sqrt(max(0.000001,1.0-cosine*cosine));
    float along=abs(dot(delta,axis))/sine;
    float across=sqrt(max(0.0,dot(delta,delta)-along*along));
    const float roll=0.024, belt=0.36-roll;
    float reach=cosine*sqrt(max(0.0,belt*belt-across*across));
    vec2 gap=vec2(along-(halfWidth-roll)*sine-reach,across-belt);
    float edge=min(0.0,max(gap.x,gap.y))+length(max(gap,0.0))-roll;
    float width=0.006+spread*travel;
    return (1.0-smoothstep(-width,width,edge))*min(1.0,0.32/width);
  }

  uniform vec4 roadPlane;
  uniform sampler2D trackProbe;
  uniform sampler2D paintHistory;
  uniform mat4 paintProjection;
  uniform vec2 paintScale;
  uniform vec4 trackBasis, trackStation, rivalFrame[2], rivalPaint[2];
  uniform vec3 probeLight;
  #ifndef PITWALL_WORK_LINE
    uniform vec4 workLine;
    uniform vec3 workSize;
  #endif
  // Project rays from the CURRENT body position into the last linear
  // image. Static surfaces are world locked even at racing speed. Ignore
  // moving silhouettes (negative depths), including our own body. Rival
  // cars use their live probe poses below, including behind the camera.
  vec4 sceneReturn(vec3 origin,vec3 dir,float spread) {
    if (paintScale.x==0.0 || trackStation.w<1.5 || spread>0.155) return vec4(0.0);
    vec4 start=paintProjection*vec4(origin,1.0);
    vec4 slope=paintProjection*vec4(dir,0.0);
    float previous=0.0, gap=0.0, reach=0.33;
    for(int i=0;i<12;i++) {
      vec4 ray=start+slope*reach;
      if(ray.w<0.16 || any(greaterThan(abs(ray.xy),vec2(ray.w)))) break;
      vec2 uv=0.5+0.5*ray.xy/ray.w;
      float delta=textureLod(paintHistory,uv,0.0).a-ray.w;
      if(delta<=0.0 && gap>0.0 && delta>previous-reach-0.31) {
        float t=mix(previous,reach,gap/(gap-delta));
        ray=start+slope*t;
        uv=0.5+0.5*ray.xy/ray.w;
        vec4 hit=textureLod(paintHistory,uv,0.0);
        float thickness=0.095+0.03*t;
        float certainty=1.0-smoothstep(0.3*thickness,thickness,abs(hit.a-ray.w));
        if(hit.a<=0.0 || certainty<=0.0) break;
        // Filter over the physical roughness cone, rejecting disjoint
        // depths and smoothly handing its edges to the persistent probe.
        vec2 radius=min(vec2(0.06),paintScale*(spread*t/ray.w))*0.63;
        vec2 margin=min(uv,1.0-uv)-radius;
        certainty*=smoothstep(0.0,0.088,min(margin.x,margin.y));
        certainty*=1.0-smoothstep(0.082,0.155,spread);
        vec3 sum=hit.rgb*2.0;
        float weight=2.0;
        for(int j=0;j<4;j++) {
          vec2 offset=j<2 ? vec2(j==0 ? 1.0 : -1.0,0.0) : vec2(0.0,j==2 ? 1.0 : -1.0);
          vec4 tap=textureLod(paintHistory,uv+offset*radius,0.0);
          float w=1.0-smoothstep(thickness,4.0*thickness,abs(tap.a-hit.a));
          sum+=tap.rgb*w;
          weight+=w;
        }
        return vec4(min(sum/weight,vec3(3.6)),certainty*(0.36+0.073*weight));
      }
      gap=delta;
      previous=reach;
      reach=1.48*reach+0.23;
    }
    return vec4(0.0);
  }
  vec4 stripSample(float station,float row,float spread) {
    vec2 uv=vec2(station*trackStation.y,(row+.5)/6.);
    vec2 stepUV=vec2(spread*trackStation.y,0.0);
    return texture2D(trackProbe,uv)*0.5
      +0.25*(texture2D(trackProbe,uv+stepUV)+texture2D(trackProbe,uv-stepUV));
  }
  // Returned radiance is premultiplied by the fraction of the distant
  // environment hidden by each local object. Open directions retain PMREM.
  vec4 localRadiance(vec3 p,vec3 d,float blur,vec3 normalWS,out vec3 bounce) {
    vec4 light=vec4(0.0);
    bounce=vec3(0.0);
    if (trackStation.w<0.5) return light;
    vec3 origin=p;
    p.y=dot(roadPlane,vec4(origin,1.));
    vec2 axis=trackBasis.zw, left=vec2(axis.y,-axis.x);
    vec2 base=p.xz-trackBasis.xy;
    float lateral=dot(base,left), run=dot(base,axis)+trackStation.x;
    float side=dot(d.xz,left), forward=dot(d.xz,axis);
    float inv=1.0/max(0.12,abs(side));
    float weight=smoothstep(0.12,0.39,abs(side));
    float wall=trackStation.z, facing=side>0.0 ? 1.0 : -1.0;
    float outside=lateral*facing < -wall ? -1.0 : 1.0;
    float railDistance=(wall*outside-lateral*facing)*inv;
    float row=side>0.0 ? 0.0 : 1.0;
    if (weight>0.0 && d.y<0.87) {
      float t=max(1.0,(wall+25.0-lateral*facing)*inv);
      float width=blur*t;
      vec4 tree=stripSample(run+forward*t,row+2.,min(14.0,width));
      float height=tree.a*(wall+25.0);
      float hit=weight*smoothstep(0.0,3.0,height)*(1.0-smoothstep(height-width,height+width,p.y+t*d.y));
      hit*=smoothstep(-0.11,0.025,d.y);
      light=vec4(tree.rgb*probeLight,1.0)*hit;
      if(railDistance>0.0 && railDistance<120.0) {
        float h=p.y+railDistance*d.y;
        float span=max(0.12,railDistance*blur);
        float occlusion=1.0-smoothstep(0.56-span,0.56+span,abs(h-0.56));
        float coverage=weight*occlusion*min(1.0,1.12/span);
        float hitSide=outside>0. ? row : 1.-row;
        vec4 panel=stripSample(run+forward*railDistance,hitSide,min(9.0,span));
        light=mix(light,vec4((panel.rgb*1.24+0.057)*probeLight,1.0),panel.a*coverage);
        if(abs(h-2.26)<.9+span) {
          vec4 high=stripSample(run+forward*railDistance,hitSide+4.,min(9.,span));
          float mesh=weight*(1.-smoothstep(.9-span,.9+span,abs(h-2.26)))*min(1.,1.8/span);
          // Unprinted texels contain transparent black, including when
          // interpolating the last few metres of a run.
          light=light*(1.-high.a*mesh)+vec4(high.rgb*probeLight,high.a)*mesh;
        }
      }
    }
    #ifdef PITWALL_WORK_LINE
      // The distant probe has no pavement. Use the projected track
      // below the ray wherever the previous frame cannot supply it.
      float spread=max(.041,blur);
      float pitch=dot(roadPlane.xyz,d);
      if(pitch<spread && p.y>0.) {
        float t=min(36.,p.y/max(-pitch,.021));
        vec2 uv=(p.xz+t*d.xz-fieldSpace.xy)*fieldSpace.zw;
        vec4 field=textureLod(fieldMap,uv,0.);
        float open=smoothstep(.08,.96,t);
        vec3 road=groundAlbedo(field.a)*(groundFlux+roadBeam.rgb*open*sunTransmission(origin))*field.b;
        float pavement=(1.-smoothstep(-spread,spread,pitch))*smoothstep(.04,.65,t);
        // Keep the edge of a barrier between the paint and the road.
        float transition=max(.21,t*spread);
        if (railDistance>0.) pavement*=1.-weight*smoothstep(-transition,transition,t-railDistance);
        light=mix(light,vec4(road,1.),pavement);
      }
    #endif
    float verge=smoothstep(5.7,8.2,abs(lateral));
    float down=max(0.0,-normalWS.y);
    bounce+=mix(vec3(0.072,0.064,0.058),vec3(0.064,0.095,0.039),verge)*down*probeLight;
    if(workSize.y>0.0) {
      vec2 across=vec2(-workLine.w,workLine.z);
      vec2 pos=p.xz-workLine.xy;
      float depth=dot(pos,across);
      float along=dot(pos,workLine.zw);
      if (depth > -60.0 && depth<3.4 && along> -64.0 && along<workSize.x+64.0) {
        float reach=dot(d.xz,across);
        if (reach>0.04) {
          float t=(3.4-depth)/reach;
          float rise=p.y+t*d.y, u=along+t*dot(d.xz,workLine.zw);
          float soft=max(0.065,blur*t);
          float inside=smoothstep(-soft,soft,min(u+0.5*workSize.y,workSize.x-u));
          float limit=smoothstep(-soft,soft,min(11.0-rise,rise))*min(1.0,11.0/soft);
          float x=abs(fract(u/workSize.y+0.5)-0.5)*workSize.y;
          float door=1.0-smoothstep(4.02-soft,4.02+soft,x);
          float opening=door*(1.0-smoothstep(4.5-soft,4.5+soft,rise));
          float lamp=door*(1.0-smoothstep(0.15-soft,0.15+soft,abs(rise-4.31)))*min(1.0,0.3/soft);
          vec3 garage=mix(probeLight*0.33,vec3(0.105,0.13,0.16),opening);
          garage+=vec3(2.3,2.6,3.0)*lamp;
          light=mix(light,vec4(garage,1.0),inside*limit);
        }
        if (depth > -12.0 && d.y>0.1) {
          float t=(3.84-p.y)/d.y;
          float v=depth+t*reach, u=along+t*dot(d.xz,workLine.zw);
          float w=max(0.044,t*blur);
          float x=(fract(u/workSize.y+0.5)-0.5)*workSize.y;
          float lamp=1.0-smoothstep(0.05-w,0.05+w,min(abs(x+2.30),abs(x-1.30)));
          lamp*=smoothstep(-w,w,min(u+0.5*workSize.y,workSize.x-u));
          lamp*=1.0-smoothstep(1.32-w,1.32+w,abs(v));
          light.rgb+=vec3(5.5,6.1,6.8)*lamp*min(1.0,0.1/w);
        }
      }
    }
    vec4 sampleLight=sceneReturn(origin+0.044*normalWS,d,blur);
    light=mix(light,vec4(sampleLight.rgb,1.0),sampleLight.a);
    for (int i=0;i<2;i++) {
      vec4 paint=rivalPaint[i];
      if(paint.w<=0.0) continue;
      vec4 frame=rivalFrame[i];
      vec2 across=vec2(-frame.w,frame.z), delta=frame.xy-p.xz;
      vec3 car=vec3(delta.x,0.39-p.y,delta.y);
      float dist=max(0.1,length(car));
      float incidence=max(0.0,dot(normalWS,car)/dist);
      bounce+=paint.rgb*paint.w*incidence*probeLight*(0.28/(1.0+dist*dist));
      // Intersect a roughness-expanded ellipsoid in the rival's own frame.
      vec3 scale=1.0/(vec3(2.54,0.465,0.94)+blur*dist*0.45);
      vec3 o=scale*vec3(dot(delta,frame.zw),car.y,dot(delta,across));
      vec3 ray=scale*vec3(dot(d.xz,frame.zw),d.y,dot(d.xz,across));
      float t=dot(ray,o)/max(0.0001,dot(ray,ray));
      float soft=min(0.9,0.14+blur*dist);
      float shape=1.0-smoothstep(1.0-soft,1.0+soft,length(o-t*ray));
      float hit=paint.w*shape*smoothstep(0.0,0.47,t)*min(1.0,0.66/(blur*dist));
      light=mix(light,vec4((0.035+0.59*paint.rgb)*probeLight,1.0),hit);
    }
    return light;
  }`;

const coatReflection=`
  vec3 bounced;
  vec4 localLight=localRadiance(worldPoint,mirrorDir,spread,normal*mat3(viewMatrix),bounced);
  if(trackStation.w>1.5) {
    // The flap rotates independently. Wheel centres and axes always
    // stay in the sprung chassis frame, even on a moving wing.
    vec3 d=normalize(mirrorDir*mat3(bodyFrame));
    vec3 point=(worldPoint-bodyFrame[3].xyz)*mat3(bodyFrame);
    float occlusion=0.0;
    for(int i=0;i<4;i++) {
      vec3 to=rimCentre[i]-point;
      float hit=casing(to,rimAxis[i],d,i<2 ? 0.153 : 0.203,spread);
      occlusion=max(occlusion,hit);
    }
    localLight=mix(localLight,vec4(vec3(0.033,0.031,0.030)*probeLight,1.0),occlusion);
  }
  float influence=0.91-0.52*dirt;
  clearcoatSpecularIndirect=clearcoatSpecularIndirect*(1.0-localLight.a*influence)
    +localLight.rgb*fresnel*influence;
  float baseWeight=influence*(1.0-roughnessFactor*0.79);
  reflectedLight.indirectSpecular=reflectedLight.indirectSpecular*(1.0-localLight.a*baseWeight)
    +localLight.rgb*baseWeight*EnvironmentBRDF(normal,-viewRay,material.specularColor,
      material.specularF90,material.roughness);
  reflectedLight.indirectDiffuse+=material.diffuseColor*bounced;
`;

// Direct lighting in Photo and Hyper does not use the night stadium.
const unlitPanels = {
  bankCenter: {value:Array.from({length:8},()=>new THREE.Vector4())},
  bankAxis: {value:Array.from({length:8},()=>new THREE.Vector2())},
};

// Use the same panorama, track and floodlights on the painted wing
// elements as on the shell, including when the DRS flap rotates.
export function reflectPaint(shader, lights, probe, body) {
  if(probe)shader.uniforms.bodyFrame={value:body.matrixWorld};
  Object.assign(shader.uniforms,lights || unlitPanels,probe,skyField);
  shader.fragmentShader = cloudPhotoGLSL + `
    ${probe ? "uniform mat4 bodyFrame;\n"+nearbyGLSL : ""}
    uniform vec4 bankCenter[8];
    uniform vec2 bankAxis[8];
    // Trace the coat's reflection against the actual rectangular
    // arrays. Broaden their edges by the pixel footprint and surface
    // roughness, conserving energy as a panel shrinks in the distance.
    float panelReflection(vec3 start, vec3 dir, float spread) {
      float light = 0.0;
      for (int i=0; i<8; i++) {
        vec2 u = bankAxis[i];
        vec3 n = vec3(-0.847*u.y,-0.531,0.847*u.x);
        vec3 delta = bankCenter[i].xyz-start;
        float incidence = -dot(dir,n);
        if (incidence <= 0.06 || bankCenter[i].w==0.0) continue;
        float t = -dot(delta,n)/incidence;
        if (t <= 0.0) continue;
        vec3 hit = t*dir-delta;
        vec2 offset = abs(vec2(dot(hit.xz,u),dot(hit,cross(n,vec3(u.x,0.0,u.y)))));
        vec2 radius = vec2(2.22,0.63);
        vec2 width = max(vec2(0.025),t*spread/vec2(1.0,incidence));
        vec2 profile = 1.0-smoothstep(radius-width,radius+width,offset);
        vec2 weight = profile*min(vec2(1.0),radius/width);
        light += weight.x*weight.y*bankCenter[i].w;
      }
      return light;
    }
  ` + shader.fragmentShader
    .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      vec3 viewRay = -normalize(vViewPosition);
      vec3 mirrorDir = reflect(viewRay,clearcoatNormal)*mat3(viewMatrix);
      vec3 worldPoint = cameraPosition - vViewPosition*mat3(viewMatrix);
      float spread = max(0.6*material.clearcoatRoughness*material.clearcoatRoughness,
        min(0.13,0.36*length(fwidth(mirrorDir))));
      float bank = bankCenter[0].w>0.0 ? panelReflection(worldPoint,mirrorDir,spread) : 0.0;
      // A broad lobe sees a range of incidence angles. Use the same
      // directional albedo as the prefiltered stadium probe, including
      // grazing-angle masking, for the sky and local reflections.
      float fresnel = EnvironmentBRDF(clearcoatNormal,-viewRay,
        material.clearcoatF0,material.clearcoatF90,material.clearcoatRoughness).g;
      if(photoWeight>0.0 && mirrorDir.y>0.012) {
        vec3 dome=daylightField(mirrorDir,clamp(log2(340.0*spread),1.0,7.0));
        clearcoatSpecularIndirect=mix(clearcoatSpecularIndirect,dome*fresnel,
          photoWeight*smoothstep(0.012,0.095,mirrorDir.y));
      }
      ${probe ? coatReflection : ""}
      clearcoatSpecularDirect += vec3(12.0,12.6,13.1)*bank*fresnel;
    `);
}
