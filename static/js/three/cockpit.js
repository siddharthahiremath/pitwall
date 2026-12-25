// Live instruments and driver movement on the rigged NOVA. Gear changes
// share the sound model's ratios and hysteresis. No new snapshot fields.
import * as THREE from "three";
import { mirrorLift, mirrorOut } from "./bodywork.js";
import { gearbox, RPM_MAX } from "../sound/model.js";

// Bake the glyphs just once. Changing a readout only updates uniforms, even
// when the entire grid is visible. Mipmaps filter the type on oblique shots.
let glyphs;
function lcdType() {
  const c=document.createElement("canvas");
  c.width=1024;
  c.height=256;
  const ctx=c.getContext("2d");
  ctx.fillStyle="white";
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  ctx.font="900 163px Arial, sans-serif";
  for(let i=0;i<10;i++) ctx.fillText(i,50+i*100,84,88);
  ctx.font="bold 72px Arial, sans-serif";
  ctx.fillText("DRS",128,211);
  ctx.fillText("KM/H",384,211);
  return new THREE.CanvasTexture(c);
}

function display(gauges,pedals) {
  const panel=new THREE.MeshBasicMaterial({color:0x10181e});
  panel.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{gauges,pedals,lcdAtlas:{value:glyphs??=lcdType()}});
    shader.vertexShader="varying vec2 dial;\n"+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        dial=vec2(0.5+position.z/0.096,(position.y-0.0048)/0.05265);`);
    shader.fragmentShader=`
      varying vec2 dial;
      uniform vec4 gauges;
      uniform vec2 pedals;
      uniform sampler2D lcdAtlas;
      float ink(vec2 p,vec2 cell,vec2 size) {
        vec2 uv=(cell+clamp(p,0.0,1.0)*size)/vec2(1024,256);
        vec2 local=p*size/vec2(1024,256);
        float a=textureGrad(lcdAtlas,uv,dFdx(local),dFdy(local)).a;
        return a*step(max(abs(p.x-0.5),abs(p.y-0.5)),0.5);
      }
      float digit(vec2 p,float n) {
        return ink(p,vec2(100.0*mod(floor(n),10.0),96),vec2(100,160));
      }
    `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
        vec2 px=max(fwidth(dial),vec2(0.0001));
        vec2 p=(dial-vec2(0.02,0.17))/vec2(0.31,0.79);
        vec2 q=(dial-vec2(0.39,0.38))/vec2(0.19,0.56);
        float speed=digit(q,gauges.x/100.0)*step(100.0,gauges.x)
          +digit(q-vec2(1,0),gauges.x/10.0)*step(10.0,gauges.x)
          +digit(q-vec2(2,0),gauges.x);
        float drs=ink((dial-vec2(0.02,0.01))/vec2(0.31,0.18),vec2(0),vec2(256,96));
        float units=ink((dial-vec2(0.57,0.235))/vec2(0.24,0.155),vec2(256,0),vec2(256,96));
        float split=smoothstep(0.35-px.x,0.35+px.x,dial.x);
        vec3 lcd=mix(vec3(0.019,0.038,0.063),vec3(0.002,0.006,0.011),split);
        lcd+=digit(p,gauges.y)*vec3(2.15,1.58,0.43)+speed*vec3(1.55,1.85,2.0);
        lcd+=units*vec3(0.48,0.68,0.8);
        if(dial.x<0.35 && dial.y<0.19) {
          lcd=mix(vec3(0.008,0.014,0.022)+drs*vec3(0.22,0.32,0.4),
                  vec3(0.04,1.65,0.38)*(1.0-drs),gauges.w);
        }
        if(dial.x>0.39 && dial.x<0.96 && dial.y<0.22 && dial.y>0.038) {
          float x=(dial.x-0.39)/0.57;
          float v=dial.y>0.13?pedals.x:pedals.y;
          vec3 hue=dial.y>0.13?vec3(0.04,1.65,0.3):vec3(1.9,0.044,0.012);
          lcd=mix(hue,vec3(0.038,0.06,0.078),smoothstep(v-px.x,v+px.x,x));
          lcd*=smoothstep(0.0,0.022+px.y,abs(dial.y-0.13));
        }
        if(dial.y>0.95) lcd=dial.x<gauges.z?vec3(0.08,0.66,1.1):vec3(0.04);
        diffuseColor.rgb=lcd+vec3(0.016,0.019,0.023)*pow(max(dial.y,0.0),4.0);`);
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
        float lamp=floor(led.x/0.009+0.5);
        vec3 hue=lamp< -2.0?vec3(0.04,0.91,0.16):lamp>2.0?vec3(0.076,0.24,1.0):vec3(1.0,0.042,0.004);
        float lit=step(0.74+0.254*(lamp+7.0)/14.0,gauges.z);
        vec2 lens=vec2(led.x-0.009*lamp,led.y-0.0657)/0.003;
        float core=1.0-smoothstep(0.22,1.2,length(lens));
        vec3 diode=hue*(0.05+lit*(1.1+core*3.5))+lit*core*core*0.55;
        diffuseColor.rgb=led.y>0.05?diode:vec3(0.68,0.013,0.01);`);
  };
  return lights;
}

// Millimetres on the NOVA steering column, y up. The existing switches
// stand proud of the carbon face by 5.5 and 10.5 mm. Batch their printed
// caps with the faceplate so the whole assembly costs one extra draw.
let fascia;
function wheelPrint() {
  const c=document.createElement("canvas");
  c.width=1024;
  c.height=512;
  const ctx=c.getContext("2d"),xyz=[],uv=[];
  ctx.translate(512,280);
  ctx.scale(4,4);
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  function vertex(x,y,d) {
    xyz.push((0.34202*y-0.93969*d)*0.001,(0.93969*y+0.34202*d)*0.001,x*0.001);
    uv.push((128+x)/256,(58+y)/128);
  }
  function cap(x,y,r,d) {
    for(let i=0;i<24;i++) {
      const a=i*Math.PI/12,b=(i+1)*Math.PI/12;
      vertex(x,y,d);
      vertex(x+r*Math.cos(a),y+r*Math.sin(a),d);
      vertex(x+r*Math.cos(b),y+r*Math.sin(b),d);
    }
  }
  function disk(x,y,r,color) {
    ctx.fillStyle=color;
    ctx.beginPath();
    ctx.arc(x,-y,r,0,Math.PI*2);
    ctx.fill();
  }
  function label(x,y,text,size,color="#eef6ff") {
    ctx.font=`bold ${size}px Arial, sans-serif`;
    ctx.fillStyle=color;
    ctx.fillText(text,x,-y);
  }
  // Carbon weave and the two lips around the glass.
  ctx.fillStyle="#1c2026";
  ctx.fillRect(-128,-70,256,128);
  for(let i=-32;i<32;i++) for(let j=-17;j<15;j++) {
    ctx.fillStyle=(i+j)%2?"#272b31":"#16191c";
    ctx.fillRect(i*4,j*4,3.6,3.6);
  }
  for(const [w,color] of [[53,"#555c62"],[52,"#080a0f"],[50,"#293038"]]) {
    ctx.fillStyle=color;
    ctx.fillRect(-w,-54-(w-48)*0.6,2*w,56+(w-48)*1.2);
  }
  for(const [x,y] of [[-99,-43],[99,-43],[99,67],[-99,-43],[99,67],[-99,67]]) vertex(x,y,19.29);
  const colors=["#2fa6ff","#f1f4fd","#fa4b31","#438aff","#5fdeaa","#ffc52a","#f1f4fd","#ffc52a"];
  for(const [i,name] of ["RAD","N","PIT","−","DRS","OT","OK","+"].entries()) {
    const k=i%4,x=(i<4?-1:1)*(k===3?85:75),y=[46,19,-8,-31][k];
    disk(x,y,10.5,"#747d86");
    disk(x,y,9.6,"#06090c");
    disk(x,y,6.7,colors[i]);
    label(x,y-0.3,name,name.length>2?4.8:6,"#06090c");
    cap(x,y,6.6,24.84);
  }
  for(const [i,x] of [-50,-17,17,50].entries()) {
    const y=-21,accent=["#6cb6ff","#f55e47","#fbbc37","#5edbbc"][i];
    disk(x,y,16,"#06090c");
    for(let j=0;j<16;j++) {
      const a=Math.PI*j/8;
      disk(x+14*Math.cos(a),y+14*Math.sin(a),1,j%4?"#9ca2aa":accent);
    }
    disk(x,y,11.7,accent);
    disk(x,y,10,"#0d1116");
    const a=[-0.54,0.4,0,1.15][i];
    ctx.save();
    ctx.translate(x,-y);
    ctx.rotate(a);
    ctx.fillStyle="#505763";
    ctx.fillRect(-3,-9,6,18);
    ctx.fillStyle="white";
    ctx.fillRect(-1.4,-11,2.8,9);
    ctx.restore();
    cap(x,y,11.6,29.86);
  }
  for(const side of [-1,1]) for(const y of [48,5]) {
    disk(side*59,y,3.2,"#040508");
    disk(side*59,y,2.6,"#a7b0ba");
    disk(side*59,y,1.4,"#141719");
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.computeVertexNormals();
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  return new THREE.Mesh(geo,new THREE.MeshStandardMaterial({
    map,roughness:0.56,emissive:0xffffff,emissiveMap:map,emissiveIntensity:0.34,
  }));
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
        float edge=max(0.00025,0.5*length(fwidth(cloth)));
        float fold=cloth.x+0.19*cloth.y+0.008*sin(105.0*cloth.y+32.0*abs(cloth.z));
        float crease=sin(183.0*fold+2.5*sin(cloth.z*54.0)+3.0*sin(39.0*cloth.x));
        float weave=sin(1600.0*cloth.x)*cos(1600.0*(cloth.y+abs(cloth.z)));
        diffuseColor.rgb*=0.93+0.046*crease+0.13*weave*(1.0-smoothstep(0.0004,0.0016,edge));
        ${glove ? `
          float knuckle=cloth.y-0.61+0.32*(0.155-abs(cloth.z));
          float welt=abs(abs(knuckle)-0.014);
          float pad=1.0-smoothstep(0.013-edge,0.013+edge,abs(knuckle));
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.074,0.08,0.094),pad*0.76);
          diffuseColor.rgb+=vec3(0.37)*(1.0-smoothstep(0.0011-edge,0.0011+edge,welt));
          float stitch=0.55+0.45*sin(1100.0*(cloth.x+abs(cloth.z)));
          diffuseColor.rgb+=vec3(0.19)*stitch*(1.0-smoothstep(0.0005,0.0012+edge,abs(welt-0.003)));
          float ribs=sin(565.0*(cloth.y+0.4*cloth.x));
          diffuseColor.rgb*=1.0+0.24*ribs*smoothstep(0.612,0.637,cloth.y);
        ` : `
          // The footwell is recessed behind the instrument binnacle.
          float light=smoothstep(0.27,0.52,cloth.y);
          diffuseColor.rgb*=0.19+0.81*light;
          float cuff=abs(cloth.x-0.31+0.15*(cloth.y-0.55));
          if(cloth.y>0.44) {
            diffuseColor.rgb*=mix(0.18,1.0,smoothstep(0.008-edge,0.008+edge,cuff));
            diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.74),1.0-smoothstep(0.0017-edge,0.0017+edge,abs(cuff-0.011)));
          }
        `}`);
  };
  // The variants use different bind weights and stitching.
  material.customProgramCacheKey=()=>glove?"driver-glove":"driver-suit";
}

export function instruments(m) {
  m.fascia=null;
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
  if(m.lod===0 && !m.fascia) {
    fascia??=wheelPrint();
    m.fascia=fascia.clone();
    m.sw.add(m.fascia);
  }
  if(m.fascia) m.fascia.visible=m.lod===0;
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

export function mirrors(balanced=false) {
  const width=balanced ? 168 : 240, height=balanced ? 70 : 100;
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
    const both=bound!==feed || dt>(balanced ? 0.085 : 0.024);
    const interval=balanced ? 1/34 : 1/68;
    if(feed && !both && time-Math.min(left,right)<2*interval && dt<interval) return;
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
