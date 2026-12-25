// Live instruments and driver movement on the rigged NOVA. Gear changes
// share the sound model's ratios and hysteresis. No new snapshot fields.
import * as THREE from "three";
import { mirrorLift, mirrorOut } from "./bodywork.js";
import { gearbox, RPM_MAX } from "../sound/model.js";

function display(gauges,pedals) {
  const panel=new THREE.MeshBasicMaterial({color:0x10181e});
  panel.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{gauges,pedals});
    shader.vertexShader="varying vec2 dial;\n"+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        dial=vec2(0.5+position.z/0.096,(position.y-0.0048)/0.0533);`);
    shader.fragmentShader=`
      varying vec2 dial;
      uniform vec4 gauges;
      uniform vec2 pedals;
      // Seven segments ordered clockwise from the top, then the crossbar.
      float digit(vec2 p,float number,float edge) {
        float i=mod(floor(number),10.0);
        float code=i<1.0?63.0:i<2.0?6.0:i<3.0?91.0:i<4.0?79.0:i<5.0?102.0:
          i<6.0?109.0:i<7.0?125.0:i<8.0?7.0:i<9.0?127.0:111.0;
        float idx=p.y>0.0 ? (p.x>0.0?1.0:5.0) : (p.x>0.0?2.0:4.0);
        float vertical=mod(floor(code/exp2(idx)),2.0);
        float horizontal=mod(floor(code/exp2(p.y>0.5?0.0:p.y< -0.5?3.0:6.0)),2.0);
        vec2 v=abs(abs(p)-0.5);
        vec2 h=vec2(abs(p.x),abs(abs(abs(p.y)-0.5)-0.5));
        float d=min(max(v.x,v.y-0.3)+1.0-vertical,max(h.x-0.3,h.y)+1.0-horizontal);
        return 1.0-smoothstep(0.116-edge,0.116+edge,d);
      }
    `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
        float aa=clamp(fwidth(dial.x)*5.0,0.04,0.48);
        vec2 p=(dial-vec2(0.23,0.53))*vec2(4.8,3.5);
        float gear=digit(p,gauges.y,aa);
        vec2 q=(dial-vec2(0.708,0.603))*vec2(9.65,5.65);
        float speed=digit(q+vec2(1.52,0),gauges.x/100.0,aa*1.7)
          +digit(q,gauges.x/10.0,aa*1.7)+digit(q-vec2(1.52,0),gauges.x,aa*1.7);
        vec3 lcd=vec3(0.01,0.018,0.025);
        if(abs(dial.x-0.445)<0.01) lcd=vec3(0.38,0.51,0.56);
        if(dial.y>0.875) lcd=dial.x<gauges.z?vec3(1.45,0.87,0.02):vec3(0.07);
        if(dial.y<0.14) lcd=gauges.w>0.5?vec3(0.05,1.4,0.34):vec3(0.04,0.1,0.22);
        if(dial.x>0.486 && dial.x<0.953 && dial.y>0.2 && dial.y<0.333) {
          float x=(dial.x-0.486)*2.14;
          lcd=dial.y>0.266 ? (x<pedals.x?vec3(0.09,1.56,0.3):vec3(0.064))
            : (x<pedals.y?vec3(1.72,0.034,0.01):vec3(0.062));
        }
        diffuseColor.rgb=lcd+gear*vec3(2.7,2.72,2.6)+speed*vec3(0.87,1.84,2.2);`);
  };
  return panel;
}

function shiftLights(gauges) {
  const lights=new THREE.MeshBasicMaterial();
  lights.onBeforeCompile=shader=>{
    shader.uniforms.gauges=gauges;
    shader.vertexShader="varying vec2 led;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nled=position.zy;");
    shader.fragmentShader="uniform vec4 gauges; varying vec2 led;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec3 hue=led.x< -0.022?vec3(0.04,0.91,0.16):led.x>0.022?vec3(0.076,0.24,1.0):vec3(1.0,0.042,0.004);
        float lit=step(0.74+0.254*(led.x+0.067)/0.134,gauges.z);
        diffuseColor.rgb=led.y>0.05?hue*(0.07+5.4*lit):vec3(0.68,0.013,0.01);`);
  };
  return lights;
}

function fabric(material,sw,glove) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.wheelQ={value:sw.quaternion};
    shader.uniforms.wheelOrigin={value:sw.position};
    shader.vertexShader=`
      uniform vec4 wheelQ;
      uniform vec3 wheelOrigin;
      varying vec3 cloth;
      vec3 steer(vec3 v) { return v+2.0*cross(wheelQ.xyz,cross(wheelQ.xyz,v)+wheelQ.w*v); }
    `+shader.vertexShader
      .replace("#include <beginnormal_vertex>",`#include <beginnormal_vertex>
        cloth=position;
        float influence=${glove ? "1.0" : "smoothstep(0.055,0.36,position.x)*smoothstep(0.37,0.52,position.y)"};
        objectNormal=normalize(mix(objectNormal,steer(objectNormal),influence));`)
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        transformed=mix(transformed,wheelOrigin+steer(position-wheelOrigin),influence);`);
    shader.fragmentShader="varying vec3 cloth;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        float cuff=abs(cloth.x-${glove?"0.354":"0.31"});
        float ridge=0.55+0.45*sin(213.0*cloth.x+53.0*cloth.z+7.0*sin(50.0*cloth.y));
        diffuseColor.rgb*=0.79+0.23*ridge;
        float seam=abs(cuff-0.011);
        if(seam<0.0025 && cloth.y>0.44) diffuseColor.rgb=vec3(0.67,0.65,0.6);
        ${glove ? "if(abs(cloth.z)>0.15) diffuseColor.rgb+=vec3(0.044,0.038,0.034)*(1.0-ridge);" : ""}`);
  };
  // The variants use different bind weights and stitching.
  material.customProgramCacheKey=()=>glove?"driver-glove":"driver-suit";
}

export function instruments(m) {
  m.mirrorFeed={image:{value:null},ready:{value:false}};
  m.mats.mirrors=glass(m.mirrorFeed);
  m.gauges={value:new THREE.Vector4()};
  m.pedals={value:new THREE.Vector2()};
  m.mats.screen=display(m.gauges,m.pedals);
  m.mats.leds=shiftLights(m.gauges);
  m.mats.gloves=new THREE.MeshStandardMaterial({color:0x292c31,roughness:0.9});
  fabric(m.mats.suit,m.sw,false);
  fabric(m.mats.gloves,m.sw,true);
}

export function updateDashboard(m,car) {
  const speed=Math.max(0,car.v||0);
  const {gear,rpm}=car.transmission ?? gearbox(speed,m.gear);
  m.gear=gear;
  m.gauges.value.set(Math.round(speed*3.6),gear+1,rpm/RPM_MAX,(car.drs||0)>40||car.drsOpen?1:0);
  m.pedals.value.set(car.thr||0,car.brk||0);
}

// Both sides share a single viewport atlas. Only the camera car is ever
// bound to this texture. Other cars keep ordinary reflective glass.
function glass(feed) {
  const mirror=new THREE.MeshStandardMaterial({color:0x77787a,roughness:0.13,metalness:0.92});
  mirror.onBeforeCompile=shader=>{
    shader.uniforms.rearImage=feed.image;
    shader.uniforms.hasRear=feed.ready;
    shader.vertexShader="varying vec3 glassUV;\n"+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        float side=sign(position.z);
        glassUV=vec3(0.5-(position.z-${(0.5505+mirrorOut).toFixed(4)}*side)/0.149,(position.y-${(0.714+mirrorLift).toFixed(4)})/0.0628,side);`);
    shader.fragmentShader="varying vec3 glassUV; uniform bool hasRear; uniform sampler2D rearImage;\n"+shader.fragmentShader
      .replace("#include <opaque_fragment>",`
        if(hasRear) {
          vec2 q=clamp(glassUV.xy,vec2(0.005),vec2(0.995));
          vec2 uv=vec2((q.x+step(0.0,glassUV.z))*0.5,q.y);
          vec3 reflection=texture2D(rearImage,uv).rgb;
          float rim=smoothstep(0.91,1.0,max(abs(q.x*2.0-1.0),abs(q.y*2.0-1.0)));
          outgoingLight=reflection*vec3(0.67,0.72,0.74)*(1.0-0.63*rim)+outgoingLight*0.055;
        }
        #include <opaque_fragment>`);
  };
  return mirror;
}

export function mirrors() {
  const width=240,height=100;
  const atlas=new THREE.WebGLRenderTarget(width*2,height,{type:THREE.HalfFloatType});
  const camera=new THREE.PerspectiveCamera(22,width/height,0.06,166);
  const aim=new THREE.Vector3();
  // Repaint the older eye first. At 60 Hz each eye still gets 30 live
  // views per second but rendering two scenes never lands on one frame.
  // Light both on a cut, or if either eye would fall behind at 30 Hz.
  let bound, last=-Infinity, left=-Infinity, right=-Infinity;
  atlas.scissorTest=true;
  return function render(renderer,scene,model,time,grass,reflection) {
    const feed=model?.mirrorFeed;
    const dt=time-last;
    const both=bound!==feed || dt>0.024;
    if(feed && !both && time-Math.min(left,right)<1/36 && dt<1/68) return;
    const older=left<=right ? -1 : 1;
    // Never sample the active colour attachment, including in a mirror
    // behind the player on an abrupt change of the selected driver.
    if(bound) {
      bound.ready.value=false;
      bound.image.value=null;
      bound=null;
    }
    if(!feed) return;
    const oldTarget=renderer.getRenderTarget(), clear=renderer.autoClear;
    const shadows=renderer.shadowMap.autoUpdate;
    const blades=grass?.visible;
    const strength=reflection?.uniforms.roadStrength;
    const old=strength?.value;
    try {
      if(strength) strength.value=0;
      if(grass) grass.visible=false;
      renderer.shadowMap.autoUpdate=false;
      renderer.autoClear=false;
      const body=model.body.matrixWorld;
      for(const side of [-1,1]) {
        if(!both && side!==older) continue;
        camera.position.set(0.429,0.746+mirrorLift,(0.5505+mirrorOut)*side).applyMatrix4(body);
        camera.up.set(0,1,0).transformDirection(body);
        aim.set(-1,-0.012,side*0.34).transformDirection(body).add(camera.position);
        camera.lookAt(aim);
        atlas.viewport.set(side<0 ? 0 : width,0,width,height);
        atlas.scissor.copy(atlas.viewport);
        renderer.setRenderTarget(atlas);
        renderer.clear();
        renderer.render(scene,camera);
        if(side<0) left=time;
        else right=time;
      }
    } finally {
      renderer.setRenderTarget(oldTarget);
      renderer.autoClear=clear;
      renderer.shadowMap.autoUpdate=shadows;
      if(grass) grass.visible=blades;
      if(strength) strength.value=old;
    }
    feed.image.value=atlas.texture;
    feed.ready.value=true;
    bound=feed;
    last=time;
  };
}
