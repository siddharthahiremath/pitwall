// Driver motion and finish for the rigid helmet, visor and visor strip.
import * as THREE from "three";
import { nearbyGLSL } from "./local-light.js";
import { skyField, cloudPhotoGLSL } from "./cycle.js";

// Paired shell, stripe and optional visor colours. Keep the same helmet
// through rebuilds, overtakes and changes to the team's body artwork.
const helmets=[
  [[0xcd1321,0xf0eee7,0xcc7164],[0xdc1623,0xffc71c,0xc693c3]],
  [[0xe4f130,0x681a94],[0x29adfc,0x111528]],
  [[0xf4f1e9,0x142459,0xc891ac],[0xd8fa2f,0x2341ac,0xf4af6f]],
  [[0xe4ff06,0x161943,0xc2bde1],[0x1063d3,0xeb3822,0x9caed6]],
  [[0x3845ce,0xf2a2cd],[0xda1628,0x243d92]],
  [[0x1164c5,0xf5eb0d,0x4982ff],[0x05392b,0xafef40,0xc19438]],
  [[0xf8f7f1,0xb6141b],[0xedfc1e,0x182535]],
  [[0x158de9,0xef2618],[0xbde2f7,0x1e3f9d]],
  [[0xf3f0ed,0xe8132f],[0x2c1650,0xff7288]],
  [[0x1c64b1,0xf8f0db],[0xe9e4dd,0x951a33]],
  [[0xbaee2d,0xeb86b4],[0xede7ed,0x1c3a89]]
];
export function helmetPaint(car) {
  const team=String(car.owner || car.name || (car.slot ?? "")).split("#")[0].toLowerCase();
  let hash=17;
  for(const c of team)hash=(31*hash+c.charCodeAt(0))>>>0;
  const seat=((car.num ?? 1)-1)&1;
  const [shell,flash,visor]=helmets[hash%helmets.length][seat];
  return {shell,flash,visor};
}

export function seatDriver(m,trim,print,seed,wet,time) {
  // The shell, visor and visor strip are independent materials. Rotate
  // their common frame around the neck, leaving the shared geometry alone.
  m.head=new THREE.Group();
  m.head.position.set(-0.085,0.635,0);
  m.parts.head=new THREE.Group();
  m.parts.head.position.copy(m.head.position).negate();
  // The visor and crown move together about the base of the helmet.
  // Seat the collar inside the opening with clearance below the hoop.
  m.head.position.y+=0.014;
  m.head.scale.set(1.045,1.015,1.095);
  m.body.add(m.head);
  m.head.add(m.parts.head);
  faceShield(m.mats,print,seed,trim,m.probe,m.body);
  helmet(m.mats,wet,m.airSpeed,time,print,m.stint,trim,m.probe,m.body);
}

export function driverPose(m,car,dt) {
  // Look into the bend, then ease back to centre as the driver unwinds
  // the wheel. Pitch with braking independently of the sprung camera.
  if(m.lod!==0)return;
  const a=1-Math.exp(-dt*8);
  const head=m.head.rotation;
  const turn=Math.tanh((car.str || 0)*4.2);
  // Eyes lead the bend. The driver's neck resists the load on the
  // helmet, with a little lateral travel between the cockpit pads.
  // Use the same smoothed acceleration as the dampers. A steering
  // correction on a straight should not throw the head sideways.
  const lateral=m.turn || 0, braking=m.braking || 0;
  head.y+=(turn*.235+.06*Math.tanh(m.yaw || 0)-head.y)*a;
  head.x+=(.126*lateral-.084*turn-head.x)*a;
  head.z+=(-.063*braking-.034*(car.brk || 0)+.009*(car.thr || 0)-head.z)*a;
  m.head.position.z+=(.018*lateral-m.head.position.z)*a;
}

// Keep the helmet shell, visor and brow strip in the same head rig.
// Mirror coatings reflect a different band of sky at oblique angles.
function faceShield(mats,print,seed,trim,probe,body) {
  const films=[0xff983e,0x70addb,0xef692d,0x78cebf,0xc3a4db,0xacb4b9];
  mats.shield=new THREE.MeshStandardMaterial({
    color:trim.visor ?? films[seed%films.length],roughness:.087,metalness:.985,envMapIntensity:1.05,
  });
  mats.shield.onBeforeCompile=shader=>{
    headReflection(shader,probe,body,mats.pal);
    shader.fragmentShader=shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      float angle=1.-clamp(dot(normalize(vNormal),normalize(vViewPosition)),0.,1.);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.brg,.5*smoothstep(.16,.84,angle));
      diffuseColor.rgb*=.82+.18*angle;
    `).replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
      reflectedLight.indirectSpecular=headReflection(vViewPosition,normal,
        material.roughness,material.specularColor,reflectedLight.indirectSpecular);
    `);
  };
  mats.brow=new THREE.MeshStandardMaterial({color:0x11151c,roughness:.29});
  mats.brow.onBeforeCompile=shader=>{
    shader.uniforms.browLogo=print;
    shader.vertexShader="varying vec3 capPos;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>","#include <begin_vertex>\n capPos=position;");
    shader.fragmentShader="varying vec3 capPos; uniform sampler2D browLogo;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        // Follow the curved upper seal between the temples.
        float azimuth=atan(capPos.z,capPos.x+.045);
        float arch=.7485+.007*smoothstep(.03,.112,abs(capPos.z));
        vec2 uv=vec2(.5-azimuth*.4,.125+(arch-capPos.y)*13.);
        uv=clamp(uv,vec2(.003,.003),vec2(.997,.247));
        vec4 ink=texture2D(browLogo,uv);
        diffuseColor.rgb=diffuseColor.rgb*(1.-ink.a)+ink.rgb;
      `);
  };
}

// Reflect the near side of the cockpit on the driver's lacquer.
// The screen trace skips every moving surface. Intersect the reflection
// with the sprung hoop and the lip of the tub in the body's own frame.
const cockpitReflection=`
  uniform mat4 bodyFrame;
  uniform vec3 railPaint, tubPaint;
  vec4 cockpit(vec3 p,vec3 d,float spread) {
    vec4 result=vec4(0.0);
    if(d.y<-.06) {
      float t=(.668-p.y)/d.y;
      vec2 hit=p.xz+d.xz*t;
      float w=.004+spread*max(.0,t);
      float edge=min(.23-abs(hit.y),.5-hit.x);
      float rail=1.-smoothstep(-w,w,abs(edge+.032)-.045);
      float mask=smoothstep(.0,.065,t)*(1.-smoothstep(-w,w,edge-.011));
      float cowl=1.-smoothstep(.39,.65,abs(hit.y));
      result=vec4(mix(vec3(.018),tubPaint,cowl*rail)*probeLight,1.)*mask;
    }
    // The origin sits inside the halo in plan. Take the positive
    // intersection with the ellipse, then test the height of the tube.
    vec2 scale=vec2(1./.456,1./.236);
    vec2 q=(p.xz+vec2(.02,0.))*scale,u=d.xz*scale;
    float a=max(.0001,dot(u,u)),b=dot(q,u);
    float t=(sqrt(max(0.,b*b+a*(1.-dot(q,q))))-b)/a;
    vec3 hit=p+t*d;
    float height=.914-.246*smoothstep(-.174,.236,-hit.x);
    float angle=abs(dot(d.xz,normalize((q+u*t)*scale+vec2(1.e-8))));
    float across=abs(height-hit.y)*angle/max(.001,length(vec2(angle,d.y)));
    float w=.005+1.32*spread*t;
    float rail=(1.-smoothstep(.031-w,.031+w,across))*smoothstep(-.24,-.192,hit.x)
      *smoothstep(.012,.18,angle);
    rail*=smoothstep(0.,.025,t)*min(1.,.031/w);
    float side=clamp(.48+(height-hit.y)*11.,0.,1.);
    vec3 coating=mix(vec3(.018),railPaint,side);
    return mix(result,vec4(probeLight*coating,1.0),rail);
  }
`;

// The curved shield and the lacquered shell see the same sky, cockpit
// and passing cars. Only the coating and its Fresnel response differ.
function headReflection(shader,probe,body,pal) {
  Object.assign(shader.uniforms,skyField,probe);
  if(probe)Object.assign(shader.uniforms,{
    bodyFrame:{value:body.matrixWorld},
    railPaint:{value:new THREE.Color(0x21232a)},
    tubPaint:{value:pal.primary}
  });
  shader.fragmentShader=cloudPhotoGLSL+(probe ? nearbyGLSL+cockpitReflection : "")+`
    vec3 headReflection(vec3 eye,vec3 n,float roughness,vec3 f0,vec3 fallback) {
      vec3 v=normalize(eye);
      vec3 ray=reflect(-v,n)*mat3(viewMatrix);
      float spread=max(.6*roughness*roughness,min(.13,.36*length(fwidth(ray))));
      vec3 fresnel=mix(f0,vec3(1.),pow(1.-clamp(dot(v,n),0.,1.),5.));
      vec3 result=fallback;
      if(photoWeight>.0 && ray.y>.02) {
        vec3 dome=daylightField(ray,clamp(log2(340.0*spread),1.,7.));
        result=mix(result,dome*fresnel,photoWeight*smoothstep(.02,.23,ray.y));
      }
      ${probe ? `
        if(trackStation.w>1.5) {
          vec3 bounced;
          vec3 worldPoint=cameraPosition-eye*mat3(viewMatrix);
          vec4 light=localRadiance(worldPoint,ray,spread,n*mat3(viewMatrix),bounced);
          result=result*(1.-light.a)+light.rgb*fresnel;
          vec3 localPoint=(worldPoint-bodyFrame[3].xyz)*mat3(bodyFrame);
          vec4 nearHit=cockpit(localPoint,ray*mat3(bodyFrame),spread);
          result=result*(1.-nearHit.a)+nearHit.rgb*fresnel;
        }` : ""}
      return result;
    }
  `+shader.fragmentShader;
}

function helmet({ helmet, pal }, wet, speed, time, print, stint, trim, probe, body) {
  // A second colour on the shell reads through the halo even when
  // the driver is too distant to resolve the number on the crown.
  helmet.color.set(trim.shell);
  helmet.metalness = 0.08;
  helmet.roughness = 0.44;
  helmet.clearcoat = 0.88;
  helmet.clearcoatRoughness = .105;
  helmet.onBeforeCompile = shader => {
    shader.uniforms.trim = {value:new THREE.Color(trim.flash)};
    shader.uniforms.racePrint = print;
    shader.uniforms.headSeed = {value:stint.value.w};
    shader.vertexShader = "varying vec3 shell;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n shell=position;");
    shader.fragmentShader = "uniform vec3 trim; uniform sampler2D racePrint; uniform float headSeed; varying vec3 shell;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        // Carry the scallop down the side of the shell. Keep the small
        // team name inside the coloured rim, even at full steering lock.
        vec3 dark=vec3(0.009,0.012,0.018);
        float footprint=length(fwidth(shell));
        float details=1.0-smoothstep(0.001,0.005,footprint);
        float w=clamp(footprint*.41,.00024,.027);
        float t=shell.x+0.085;
        float edge=abs(shell.z)-.064-.014*cos(32.0*t+2.4*headSeed)-.016*t;
        float brow=abs(shell.y-.736+.026*cos(19.0*shell.x));
        float sweep=edge+.017*cos(21.0*t)+.007*sin(12.0*shell.y);
        diffuseColor.rgb=mix(diffuseColor.rgb,trim,1.0-smoothstep(.013-w,.013+w,abs(edge-.01)));
        float blade=1.0-smoothstep(.014-w,.014+w,abs(sweep-.022));
        diffuseColor.rgb=mix(diffuseColor.rgb,dark,.90*blade);
        float border=min(abs(sweep-.007),abs(edge+.007));
        float pin=(1.0-smoothstep(.0006-w,.0006+w,border))*min(1.0,.0018/w);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.85,.88),max(pin,1.0-smoothstep(.006-w,.006+w,brow)));
        diffuseColor.rgb=mix(diffuseColor.rgb,trim,
          (1.0-smoothstep(.001-w,.001+w,abs(sweep-.011)))*min(1.0,.003/w));
        // A thin dark band around the rear exhaust vents below the crest.
        float lip=abs(shell.x+.170-.056*smoothstep(.0,.094,abs(shell.z)));
        diffuseColor.rgb=mix(diffuseColor.rgb,dark,.78*(1.0-smoothstep(.0045-w,.0045+w,lip)));
        vec2 crown=vec2(shell.z,-t-0.012);
        vec2 mark=vec2(112.0,192.0)+crown*vec2(1500.0,1240.0);
        vec4 ink=texture2D(racePrint,mark/vec2(512.0,256.0));
        if (abs(crown.x)<0.073 && abs(crown.y)<0.051 && shell.y>0.816)
          diffuseColor.rgb=diffuseColor.rgb*(1.0-ink.a)+ink.rgb;
        // Printed colours describe the enamel under the clear resin.
        diffuseColor.rgb*=.67;
        vec2 intake=vec2(abs(shell.z)-0.057,shell.x+0.043);
        float vent=length(intake*vec2(2.5,1.0));
        if (shell.y>0.806) {
          diffuseColor.rgb=mix(diffuseColor.rgb,dark,1.0-smoothstep(0.011,0.014,vent));
          diffuseColor.rgb+=vec3(.064)*details*(1.0-smoothstep(0.0,0.0016,abs(vent-0.014)));
        }`);
    headReflection(shader,probe,body,pal);
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
        clearcoatSpecularIndirect=headReflection(vViewPosition,clearcoatNormal,
          material.clearcoatRoughness,vec3(.04),clearcoatSpecularIndirect);
        // The shell and its lacquer share one air interface.
        reflectedLight.directSpecular*=.08;
        reflectedLight.indirectDiffuse*=.76;
        reflectedLight.indirectSpecular*=.085;`);
    if (!time) return;
    Object.assign(shader.uniforms,{shellWater:wet,shellSpeed:speed,shellTime:time});
    // Map beads in the helmet frame so the edge of the crown stays wet
    // through a camera cut. Airflow pulls the larger beads towards the rear.
    shader.fragmentShader = "uniform float shellWater, shellSpeed, shellTime;\n"+shader.fragmentShader
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        vec2 film=vec2(shell.x,shell.z+0.52*shell.y)*94.0;
        float resolved=1.0-smoothstep(0.35,1.4,length(fwidth(film)));
        vec2 cell=floor(film);
        float seed=fract(52.982*fract(dot(cell,vec2(0.06711,0.00584))));
        float travel=fract(shellTime*(0.28+0.9*seed)+seed*13.1);
        vec2 local=fract(film)-0.5;
        local.x+=(travel*travel-0.42)*shellSpeed*0.45;
        local.y+=0.29*sin(76.0*seed);
        local.x*=1.0-0.52*shellSpeed;
        float water=resolved*shellWater*smoothstep(0.22,0.48,seed)*
          (1.0-smoothstep(0.062,0.13+0.096*seed,length(local)))*
          smoothstep(0.0,0.1,travel)*(1.0-smoothstep(0.7,1.0,travel));
        roughnessFactor=mix(roughnessFactor,0.09,water);
        diffuseColor.rgb*=1.0-0.38*water;
        totalEmissiveRadiance+=water*vec3(0.53,0.64,0.74)*smoothstep(0.01,0.13,local.y-local.x);`);
  };
}
