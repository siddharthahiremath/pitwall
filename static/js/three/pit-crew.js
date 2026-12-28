import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

export { stopPlan } from "../pit-service.js";

// All coordinates are in metres in the pit box. A grip is a palm target,
// including the seven centimetres between the wrist bone and the palm.
const point=(x,y,z)=>new THREE.Vector3(x,y,z);
const ramp=THREE.MathUtils.smoothstep;
export function handOrder(fig) {
  const [a,b]=fig.hands || [];
  if(a && b && (b.x-a.x)*Math.sin(fig.yaw)+(b.z-a.z)*Math.cos(fig.yaw)<0)
    fig.hands=[b,a];
}

// Alternate planted feet in the fixed box frame. During stance undo
// the motion of the hips. Only the swinging boot moves to a new mark.
export function carrierStep(fig,side,foot) {
  const t=fig.step;
  const phase=2*t+0.25*side, stride=Math.floor(phase);
  const swing=ramp(phase-stride,0.25,0.75);
  const plant=0.5*(stride+swing);
  const arc=t=>ramp(t,0.18,0.97);
  foot.x+=fig.travelX*(arc(plant)-arc(t));
  foot.z+=fig.travelZ*(plant-t);
  return Math.sin(Math.PI*swing);
}

export function wheelWork(role,k,hub,height,s,rel,timing) {
  const [axle,side,end,span]=hub;
  const release=rel>=0?ramp(rel,0,0.45):0;
  const halfWidth=k<2?0.153:0.203;
  if(role==="gun") {
    // Unseat the socket, clear the top of the outgoing wheel, then
    // lower it onto the replacement. The socket is 419 mm from the grip.
    const engage=ramp(s,0,timing.gunA), free=ramp(s,timing.offA-0.055,timing.offA+0.155);
    const returnToNut=ramp(s,timing.onB-0.18,timing.gunB);
    const done=ramp(s,timing.gunC,timing.gunC+0.18);
    const clear=free-returnToNut;
    const shift=0.135*(1-engage)+0.35*clear+0.29*done;
    const x=axle+0.23*end*clear*(2*ramp(s,timing.offB-0.11,timing.onA+0.13)-1);
    const z=side*((k<2 ? 1.838 : 1.824)+0.115*clear+0.44*release);
    const cover=k<2?0.159:0.205;
    const pos=point(x,height+0.525*clear+0.214*done,side*(span+cover+0.419+0.004+shift));
    const wait=point(axle,0.65,z-side*0.3);
    pos.lerp(wait,release);
    const support=pos.clone().add(point(-side*0.086,0.022,-side*0.199));
    const trigger=pos.clone().add(point(0,-0.043,-side*0.045));
    const signal=ramp(s,timing.gunC+0.055,timing.gunC+0.42);
    support.lerp(point(axle-0.204*side,1.45,z-side*0.12),signal);
    const fig={x:axle,z,yaw:side*Math.PI/2,crouch:(1.21-0.31*clear-0.28*done)*(1-release),
      lean:(0.747-0.42*clear-0.36*done)*(1-release),hands:[support,trigger]};
    const spin=(s>=timing.gunA && s<timing.offA) || (s>=timing.gunB && s<timing.gunC);
    return {fig,gun:{p:pos,dir:-side,spin},tyres:[]};
  }
  const old=role==="off", approach=old?end:-end;
  const u=old ? ramp(s,timing.offA,timing.offB) : ramp(s,timing.onA,timing.onB);
  const back=old?0:Math.max(release,ramp(s,timing.onB,timing.onB+0.42));
  const away=old?u:1-u;
  // Pull parallel to the axle before turning. Leave the space directly
  // in front of the hub to the kneeling gun operator.
  const turn=ramp(away,0.18,0.97);
  const travelX=approach*(old?0.83:0.71),travelZ=side*(old?1.16:1.03);
  const p=point(axle+travelX*turn,THREE.MathUtils.lerp(height,0.624,away),side*span+travelZ*away);
  const fig={
    x:p.x+approach*(0.614+back*0.21),z:p.z+side*(0.481+back*0.84),
    yaw:Math.atan2(side*0.475,-approach*0.513),
    lean:(0.734-0.144*away)*(1-back),crouch:(0.82-0.245*away)*(1-back),
    step:away,travelX,travelZ,
  };
  // Opposite shoulders of the tyre. Both palms meet the crown, clear
  // of the disc and spokes. Maintain the holds while the car is raised.
  if(back<1) {
    fig.hands=[p.clone().add(point(0.01*approach,0.352,side*(halfWidth-0.039))),
      p.clone().add(point(0.272*approach,0.231,-side*(halfWidth-0.043)))];
    handOrder(fig);
    if(back>0)for(let i=0;i<2;i++){
      const d=(2*i-1)*0.24;
      fig.hands[i].lerp(point(fig.x+d*Math.sin(fig.yaw),0.94+0.26*(1-back),fig.z+d*Math.cos(fig.yaw)),back);
    }
  }
  const carried=old?s>=timing.offA:s<timing.onB;
  return {fig,tyres:carried?[{p,old}]:[]};
}

// The game can double-stack two team-mates six metres apart. A straight
// rear jack would put the operator above the following car's front wing.
// Swing the handle towards the garage, retaining the central pickup point.
export function jackSwing(car,cars) {
  const co=Math.cos(car.h), si=Math.sin(car.h);
  for(const other of cars) {
    if(other===car || other.slot!==car.slot || other.st!=="pit_in") continue;
    const x=other.x-car.x, y=other.y-car.y;
    const gap=-x*co-y*si;
    if(gap<0 || gap>13 || Math.abs(x*si-y*co)>2.5) continue;
    return 1.01*(1-THREE.MathUtils.smoothstep(gap,7.8,13));
  }
  return 0;
}

// The suit coordinates are from the mechanic's unskinned bind pose. The
// pattern, stitched seams and printed chest/back marks follow every joint.
export function raceSuit(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = "varying vec3 rest;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n rest=position;");
    shader.fragmentShader = "varying vec3 rest;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float x=abs(rest.x), y=rest.y, z=abs(rest.z);
        float seam=x-0.116-0.04*sin(10.0*y);
        float trim=step(0.15,y)*step(y,1.5)*step(abs(seam),0.005);
        float pads=step(0.54,x)+step(y,0.15)+step(abs(y-0.944),0.04);
        pads+=step(abs(y-0.51),0.109)*smoothstep(0.04,0.10,rest.z);
        pads+=step(0.22,x)*step(x,0.49)*step(y,1.38);
        pads+=step(0.0,seam)*step(x,0.195)*step(0.51,y)*step(y,1.39);
        float belt=step(abs(y-0.974),0.006)+step(abs(y-0.905),0.005);
        float cuff=step(abs(x-0.536),0.009)+step(abs(x-0.515),0.004);
        float chevron=abs(y-1.331-0.46*x);
        float printMark=step(chevron,0.022)*step(x,0.124);
        printMark+=step(abs(chevron-0.037),0.004)*step(x,0.121);
        printMark+=step(abs(y-1.242),0.013)*step(x,0.082)*step(0.012,x);
        float dirt=smoothstep(0.02,0.55,y)*0.55+0.45;
        vec3 fabric=diffuseColor.rgb;
        diffuseColor.rgb=mix(fabric*1.26,0.012+0.041*fabric,min(pads,1.0))*dirt;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.74,0.77,0.76),min(1.0,
          trim*0.68+belt*0.64+cuff+printMark*smoothstep(0.075,0.105,z)));`)
      .replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        totalEmissiveRadiance+=diffuseColor.rgb*(0.095+0.17*max(normal.y,0.0));`);
  };
}

// Pack the small rigid parts into one draw per equipment type. Each
// vertex carries a fixed finish or takes its team/compound colour from
// the instance, so all active boxes can share the same geometry.
const ink=0x17191f, steel=0x969da3, team=null, white=0xefefea;
function kit(build) {
  const parts=[];
  function add(geometry,color,x=0,y=0,z=0,polish=0) {
    const g=geometry.translate(x,y,z);
    const n=g.attributes.position.count, tint=new THREE.Color(color ?? 0xffffff);
    const rgb=new Float32Array(n*3), finish=new Float32Array(n*2);
    for(let i=0;i<n;i++) {
      tint.toArray(rgb,i*3);
      finish[i*2]=color===team?1:0;
      finish[i*2+1]=polish;
    }
    g.setAttribute("color",new THREE.BufferAttribute(rgb,3));
    g.setAttribute("finish",new THREE.BufferAttribute(finish,2));
    parts.push(g);
  }
  build(add);
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.6});
  mat.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec2 finish; varying float gloss;\n"+shader.vertexShader
      .replace("#include <color_vertex>",`
        vColor=color*mix(vec3(1.0),instanceColor,finish.x);
        gloss=finish.y;`);
    shader.fragmentShader="varying float gloss;\n"+shader.fragmentShader
      .replace("#include <roughnessmap_fragment>","float roughnessFactor=mix(0.78,0.13,gloss);")
      .replace("#include <metalnessmap_fragment>","float metalnessFactor=0.63*gloss;")
      .replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        totalEmissiveRadiance+=0.085*diffuseColor.rgb;
        totalEmissiveRadiance+=vec3(0.32,0.50,0.59)*pow(max(0.0,1.0-abs(dot(normal,normalize(vViewPosition)))),3.0)*gloss;`);
  };
  return [mergeGeometries(parts),mat];
}
const box=(x,y,z)=>new THREE.BoxGeometry(x,y,z);
const barrel=(r,h,n=20)=>new THREE.CylinderGeometry(r,r,h,n).rotateX(Math.PI/2);
const shell=(a,b,c)=>new THREE.SphereGeometry(1,22,14).scale(a,b,c);
function helmet(add) {
  add(new THREE.CylinderGeometry(0.087,0.098,0.185,14),ink,-0.023,-0.122);
  add(shell(0.151,0.159,0.139),team,-0.006,0.006,0,0.57);
  add(shell(0.156,0.089,0.136),ink,0.01,-0.048,0,0.48);
  add(shell(0.158,0.079,0.137),team,0.017,-0.045,0,0.47);
  for(const [a,b,c,y,paint,shine] of [
    [0.17,0.145,0.146,0,ink,0.6],[0.175,0.12,0.147,0.002,0x152c39,1],
  ]) {
    const visor=new THREE.SphereGeometry(1,24,6,Math.PI-1.36,2.72,1.03,0.79);
    add(visor.scale(a,b,c),paint,0,y,0,shine);
  }
  for(const s of [-1,1]) {
    add(barrel(0.048,0.025),ink,-0.018,-0.012,0.132*s,0.42);
    add(barrel(0.034,0.026),team,-0.018,-0.012,0.134*s,0.47);
    add(barrel(0.012,0.027),steel,0.021,0.019,0.134*s,0.8);
    const band=new THREE.TorusGeometry(0.151,0.007,5,32,Math.PI*0.78).rotateZ(0.6);
    add(band,white,-0.008,0.006,s*0.043,0.42);
    add(box(0.043,0.015,0.028),ink,0.039,0.151,s*0.029);
    add(box(0.034,0.023,0.015),ink,0.152,-0.063,s*0.031);
  }
  add(box(0.035,0.021,0.14),ink,-0.138,0.021,0,0.43);
}
function wheel(add) {
  const profile=[[0.224,-0.174],[0.303,-0.18],[0.338,-0.172],[0.354,-0.154],
    [0.36,-0.126],[0.36,0.126],[0.354,0.154],[0.338,0.172],[0.303,0.18],[0.224,0.174]];
  add(new THREE.LatheGeometry(profile.map(p=>new THREE.Vector2(...p)),44).rotateX(Math.PI/2),0x222325);
  add(barrel(0.232,0.332,40),0x39393a,0,0,0,0.35);
  for(const s of [-1,1]) {
    add(barrel(0.049,0.016),steel,0,0,s*0.171,0.68);
    add(barrel(0.034,0.024,8),ink,0,0,s*0.169,0.52);
    for(const [r,t,paint] of [[0.221,0.006,steel],[0.202,0.009,ink],[0.272,0.004,team],[0.307,0.005,team]]) {
      add(new THREE.TorusGeometry(r,t,4,40),paint,0,0,s*(r>0.24?0.18:0.166),0.28);
    }
    for(let i=0;i<3;i++) {
      add(new THREE.RingGeometry(0.283,0.298,8,1,i*2.094,0.59).rotateY(s<0?Math.PI:0),team,0,0,s*0.181);
    }
  }
}
// Below ~16 pixels across (or in a mirror), keep the visor, jaw line
// and compound bands. The fasteners alone cost more than this whole kit.
function helmetWide(add) {
  add(new THREE.CylinderGeometry(0.087,0.098,0.185,7,1,true),ink,-0.023,-0.122);
  add(new THREE.SphereGeometry(1,12,7).scale(0.151,0.159,0.139),team,-0.006,0.006,0,0.57);
  add(new THREE.SphereGeometry(1,9,4).scale(0.111,0.073,0.127),team,0.063,-0.047,0,0.47);
  const visor=new THREE.SphereGeometry(1,10,3,Math.PI-1.36,2.72,1.03,0.79);
  add(visor.scale(0.175,0.136,0.147),0x152c39,0,0,0,1);
}
function wheelWide(add) {
  add(barrel(0.36,0.34,20),0x222325);
  add(barrel(0.232,0.35,16),0x39393a,0,0,0,0.35);
  for(const s of [-1,1])
    add(new THREE.RingGeometry(0.281,0.299,20).rotateY(s<0?Math.PI:0),team,0,0,s*0.177,0.28);
}
function gun(add) {
  const shaft=(r,h)=>barrel(r,h,12).rotateY(Math.PI/2);
  add(shaft(0.061,0.19),ink,0.097,0,0,0.48);
  add(shaft(0.065,0.094),team,0.092,0,0,0.3);
  add(shaft(0.041,0.128),steel,0.25,0,0,0.72);
  add(shaft(0.05,0.107),0x37383f,0.366,0,0,0.62);
  add(box(0.057,0.159,0.057),ink,0.045,-0.092,0);
  add(box(0.039,0.038,0.188),ink,0.2,0.02,0);
}
export function equipment(mk,crews,men) {
  // The apron is itself offset over the pit road. Keep its footprint in
  // front of both layers while respecting the depth of boots and tyres.
  const shadow=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,color:0x030304,
    polygonOffset:true,polygonOffsetFactor:-5,polygonOffsetUnits:-12});
  shadow.onBeforeCompile=sh=>{
    sh.vertexShader="varying vec3 patchUV;\n"+sh.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\n patchUV=vec3(uv-0.5,instanceColor.r);");
    sh.fragmentShader="varying vec3 patchUV;\n"+sh.fragmentShader.replace("#include <color_fragment>",
      "diffuseColor.a=patchUV.z*pow(max(0.,1.-4.*dot(patchUV.xy,patchUV.xy)),2.);");
  };
  const footprint=mk(new THREE.PlaneGeometry().rotateX(-Math.PI/2),shadow,men*3+crews*8,false);
  footprint.renderOrder=1;
  footprint.userData.noAO=true;
  return {
    helmet:mk(...kit(helmet),men), wheel:mk(...kit(wheel),crews*8), wrench:mk(...kit(gun),crews*4),
    helmetWide:mk(...kit(helmetWide),men), wheelWide:mk(...kit(wheelWide),crews*8),
    light:mk(barrel(0.078,0.19,16).rotateY(Math.PI/2),new THREE.MeshBasicMaterial({color:new THREE.Color(4,4,4)}),crews*3,false),
    panel:mk(box(0.18,0.25,0.69),new THREE.MeshStandardMaterial({color:ink}),crews),
    footprint,
  };
}
