// Boxes are poses in the simulation, not a regular array of ten metre bays.
// Use that same coordinate frame for the workshop, pit marks and pit wall.
// Local X follows traffic. Positive Z goes into the garage.
import * as THREE from "three";
import { weathering } from "./surfaces.js";
import { PIT_VARIANTS, variantGeo } from "./pitlane.js";

export function bayWidth(boxes,i) {
  const here=boxes[i];
  const distance=b=>Math.hypot(b.x-here.x,b.y-here.y);
  const prev=boxes[i-1], next=boxes[i+1];
  const pitch=prev && next ? (distance(prev)+distance(next))/2 :
    prev || next ? distance(prev || next) : 10;
  return THREE.MathUtils.clamp(pitch,8.5,16);
}

// Project the neighbouring bay onto local X. Some tracks supply boxes
// in reverse order, and the same frontage can face any compass direction.
export function loadingSide(boxes,i) {
  if(boxes.length<2 || (i!==0 && i!==boxes.length-1)) return 0;
  const b=boxes[i], next=boxes[i===0 ? 1 : i-1];
  const dx=(b.x-next.x)*Math.cos(b.heading)+(b.y-next.y)*Math.sin(b.heading);
  return Math.abs(dx)>4 ? Math.sign(dx) : 0;
}

// The camera can only see into a bay through the open front, even with
// the longest TV lens. Keep a margin for the doorway, a second margin
// for hysteresis and measure detail in projected pixels per metre.
export function bayDetail(frame,eye,focal,previous=false) {
  const e=frame.elements;
  const dx=eye.x-e[12],dz=eye.z-e[14];
  const along=dx*e[0]+dz*e[2], inside=dx*e[8]+dz*e[10];
  if(inside>10.9 || Math.abs(along)>10+Math.max(0,5.1-inside)*2.8)return false;
  const range2=along*along+(inside-5.5)**2+(eye.y-1.1)**2;
  const limit=focal/(previous ? 9 : 12);
  return range2<limit*limit;
}

// One atlas for every workstation in the pit lane. Two timing pages,
// the actual course with car positions and a wear comparison. Update at
// the same cadence as the garage signs, only in view of the pit complex.
function raceScreens(course) {
  const canvas=document.createElement("canvas");
  canvas.width=512; canvas.height=256;
  const ctx=canvas.getContext("2d");
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshBasicMaterial({map});
  material.onBeforeCompile=sh=>{
    sh.vertexShader=sh.vertexShader.replace("#include <uv_vertex>",`#include <uv_vertex>
      int tile=gl_InstanceID%4;
      vMapUv=(vec2(float(tile%2),float(tile/2))+0.018+0.964*uv)*0.5;`);
  };
  const bounds=new THREE.Box2().setFromPoints(course.map(([x,y])=>new THREE.Vector2(x,y)));
  const centre=bounds.getCenter(new THREE.Vector2()), extent=bounds.getSize(new THREE.Vector2());
  const scale=Math.min(238/Math.max(1,extent.x),102/Math.max(1,extent.y));
  const px=x=>128+(x-centre.x)*scale, py=y=>70-(y-centre.y)*scale;
  let visible=true;
  function update(cars) {
    if(!visible) return;
    visible=false;
    const order=cars.slice().sort((a,b)=>(a.pos??99)-(b.pos??99));
    ctx.font="bold 9px monospace";
    for(let k=0;k<4;k++) {
      ctx.save();
      ctx.translate(k%2*256,k<2?128:0);
      ctx.fillStyle="#101927"; ctx.fillRect(0,0,256,128);
      ctx.fillStyle=k===2?"#30518a":"#324553"; ctx.fillRect(0,0,256,13);
      ctx.fillStyle="#e8f0ff";
      ctx.fillText(k===3?"TYRE WEAR":k===2?"TRACK POSITION":"POS  DRIVER                 KM/H    LAST LAP",6,10);
      if(k===2) {
        ctx.beginPath();
        for(const [x,y] of course)ctx.lineTo(px(x),py(y));
        ctx.closePath();
        ctx.lineWidth=3; ctx.strokeStyle="#bed2d6";ctx.stroke();
      }
      order.slice(k===1?11:0,k<2?(k+1)*11:22).forEach((c,j)=>{
        const y=23+10*j;
        if(k===2) {
          ctx.fillStyle=c.color||"#e88352";ctx.fillRect(px(c.x)-3,py(c.y)-3,6,6);
        } else if(k===3) {
          const h=99*THREE.MathUtils.clamp(c.wear??0,0,1);
          ctx.fillStyle=c.color||"#65ceb4";ctx.fillRect(8+j*11,124-h,8,h);
        } else {
          ctx.fillStyle=j%2?"#1b2a3b":"#122133";ctx.fillRect(3,y-8,250,10);
          ctx.fillStyle=c.color||"#bddae4";ctx.fillRect(23,y-8,5,9);
          ctx.fillStyle="#c3dcea";ctx.fillText(c.pos??"-",6,y);
          ctx.fillText(c.name||c.owner||"",33,y,109);
          ctx.fillStyle="#faaf66";ctx.fillText(Math.round(c.v*3.6),159,y);
          ctx.fillStyle="#64e7b5";ctx.fillText(Number.isFinite(c.last)&&c.last>0?c.last.toFixed(3):"—",204,y);
        }
      });
      ctx.restore();
    }
    map.needsUpdate=true;
  }
  return {material,update,seen:()=>{visible=true;}};
}

// Only the version travels with the car. The next signs update consumes
// completed requests, so a late response can never repaint a reassigned bay.
function garageSettings(bay,car,api,now) {
  const url=car?.owner && car.gar
    ? `${api}/api/garage/${encodeURIComponent(car.owner)}.json?v=${encodeURIComponent(car.gar)}` : null;
  if(bay.request?.url!==url) bay.request={url,retry:0,settings:null};
  const request=bay.request;
  if(url && !request.settings && now>=request.retry) {
    request.retry=Infinity;
    fetch(url).then(r=>{
      if(!r.ok) throw new Error(r.statusText);
      return r.json();
    }).then(g=>{ request.settings=g; }).catch(()=>{ request.retry=now+15; });
  }
  return request.settings;
}

function garageSigns(scene,boxes,frames,bays,screens,api) {
  const canvas=document.createElement("canvas");
  const rows=boxes.length;
  const row=Math.min(80,Math.floor(4096/rows));
  canvas.width=896; canvas.height=rows*row;
  const ctx=canvas.getContext("2d");
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=8;
  const signs=new THREE.PlaneGeometry(1,1).rotateY(Math.PI);
  // Repeat each team's live sign on the rear and side walls without
  // another draw or an extra livery texture.
  signs.setAttribute("bay",new THREE.InstancedBufferAttribute(Float32Array.from({length:rows*3},(_,i)=>i%rows),1));
  const paint=new THREE.MeshStandardMaterial({map,roughness:0.57,emissiveMap:map,emissive:0xaaaaaa,emissiveIntensity:0.46});
  paint.onBeforeCompile=sh=>{
    sh.uniforms.rows={value:rows};
    sh.vertexShader="attribute float bay; uniform float rows;\n"+sh.vertexShader
      .replace("#include <uv_vertex>",`#include <uv_vertex>
        vMapUv.y=1.0-(bay+0.95-uv.y*0.9)/rows;
        vEmissiveMapUv=vMapUv;`);
  };
  const fascia=new THREE.InstancedMesh(signs,paint,rows*3);
  fascia.name="Team identifiers";
  frames.forEach((m,i)=>{
    const width=bayWidth(boxes,i)-0.3;
    fascia.setMatrixAt(i,new THREE.Matrix4().makeScale(width,0.91,1).setPosition(0,5.13,2.86).premultiply(m));
    fascia.setMatrixAt(i+rows,new THREE.Matrix4().makeScale(5.44,0.478,1).setPosition(0,2.87,10.53).premultiply(m));
    fascia.setMatrixAt(i+rows*2,new THREE.Matrix4().makeRotationY(-Math.PI/2)
      .scale(new THREE.Vector3(3.84,0.36,1)).setPosition(-3.78,1.88,6.51).premultiply(m));
  });
  scene.add(fascia);
  const seen=[];
  let next=-Infinity;
  return function refresh(cars,now) {
    if(now<next && now>next-2) return;
    next=now+1;
    screens?.update(cars);
    const teams=new Map();
    for(const c of cars) if(c.slot!=null && !teams.has(c.slot)) teams.set(c.slot,c);
    boxes.forEach((box,i)=>{
      const car=teams.get(box.slot ?? i);
      const bay=bays[i], garage=garageSettings(bay,car,api,now);
      const name=garage?.banner || String(car?.owner || car?.name || "PITWALL").split("#")[0].toUpperCase().slice(0,24);
      const color=garage?.accent || car?.color || "#626a74";
      const code=JSON.stringify([name,color,garage]);
      if(seen[i]===code) return;
      seen[i]=code;
      // Cabinet paint and workwear follow the same slot as the timing feed.
      // Repaint only on a change of roster, not for every camera or frame.
      if(garage?.accent || car?.color) bay.tint.set(color);
      else bay.tint.setHex(bay.fallback);
      for(const [mesh,id,key,fallback] of bay.surfaces) {
        mesh.setColorAt(id,new THREE.Color(garage?.[key] || fallback));
        mesh.instanceColor.needsUpdate=true;
      }
      bay.layout(garage?.variant);
      const enamel=bay.tint.clone().multiplyScalar(0.71);
      for(const [mesh,id] of bay.fittings) {
        mesh.setColorAt(id,enamel);
        mesh.instanceColor.needsUpdate=true;
      }
      const polo=bay.tint.clone().multiplyScalar(0.47);
      for(const [group,id] of bay.staff) group.uniform(id,polo);
      ctx.save();
      ctx.translate(0,i*row);
      ctx.scale(canvas.width/896,row/80);
      ctx.fillStyle="#151820";ctx.fillRect(0,0,896,80);
      ctx.fillStyle=color;
      ctx.fillRect(0,72,896,7);
      ctx.fillRect(105,2,6,73);
      ctx.save();
      ctx.transform(1,0,-0.39,1,0,0);
      for(let j=0;j<6;j++) ctx.fillRect(677+j*37,1,30,75);
      ctx.restore();
      ctx.fillStyle="#f5f6ee";
      ctx.textBaseline="middle";
      ctx.font="900 52px Arial, sans-serif";
      ctx.fillText(String((box.slot ?? i)+1).padStart(2,"0"),24,41,70);
      ctx.font="italic 900 42px Arial, sans-serif";
      ctx.fillText(name,145,41,456);
      ctx.restore();
      map.needsUpdate=true;
    });
  };
}

function serviceFloor(wet,noise) {
  const mat=new THREE.MeshStandardMaterial({roughness:0.86,polygonOffset:true,polygonOffsetFactor:-3,polygonOffsetUnits:-6});
  mat.onBeforeCompile=sh=>{
    sh.uniforms.pitWet=wet;
    sh.uniforms.apronScan=weathering();
    sh.vertexShader="varying vec3 slab;\n"+sh.vertexShader.replace("#include <begin_vertex>",`#include <begin_vertex>
      slab=vec3(position.x*length(instanceMatrix[0].xyz),position.z*length(instanceMatrix[2].xyz),
        fract(dot(instanceMatrix[3].xz,vec2(0.0251,0.0618))));`);
    sh.fragmentShader=noise+"uniform float pitWet; varying vec3 slab; uniform sampler2D apronScan;\n"+sh.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 p=slab.xy+vec2(0.0,0.55), seed=p+slab.z*17.9;
        vec2 footprint=fwidth(p);
        float grain=texture2D(apronScan,seed/2.5).b;
        float oil=fbm(seed*vec2(1.9,3.1));
        float scuff=vn(seed*vec2(5.0,43.0));
        // Entry and exit arc toward the fast lane on the same side.
        float bend=max(0.0,abs(p.x)-2.0);
        float track=abs(abs(p.y+0.057*bend*bend)-0.79);
        float tyre=1.0-smoothstep(0.14,0.32,track+0.07*oil);
        float parked=1.0-smoothstep(0.21,0.68,abs(abs(p.x)-1.80));
        float rubber=tyre*(0.21+0.45*parked)*(0.58+0.58*scuff);
        float joint=abs(fract(p.x/2.5+0.5)-0.5);
        float panel=(0.15+0.09*oil+0.17*grain)*(0.51+0.49*smoothstep(0.002,0.009,joint));
        vec3 tint=vec3(panel)*(1.0-rubber);
        float aa=clamp(0.5*fwidth(p.y),0.004,0.17);
        float stop=max(abs(abs(p.x)-1.80)-0.045,abs(abs(p.y)-1.27)-0.38);
        float line=1.0-smoothstep(-aa,aa,stop);
        line=max(line,1.0-smoothstep(0.032-aa,0.039+aa,abs(abs(p.y)-1.48)+max(0.0,abs(p.x)-3.3)));
        float border=1.0-smoothstep(0.046-aa,0.046+aa,abs(p.y+2.61));
        tint=mix(tint,vec3(0.82,0.80,0.72),border);
        tint=mix(tint,vec3(0.84,0.65,0.035),line*(0.62+0.36*grain));
        // Dark water collects behind the steel lip. Resolve the slots,
        // rails and cross bars only while the pixel footprint permits it.
        float yDrain=abs(p.y+2.38);
        float drain=1.0-smoothstep(0.084-aa,0.089+aa,yDrain);
        float edge=smoothstep(0.06-aa,0.073+aa,yDrain);
        float crossBar=smoothstep(0.443,0.486,abs(fract(p.x*0.85)-0.5));
        float bar=smoothstep(0.25,0.38,abs(fract(p.x*25.0)-0.5));
        float slots=mix(0.36,bar,1.0-smoothstep(0.012,0.044,footprint.x));
        float metal=max(edge,max(crossBar,slots));
        float damp=(1.0-smoothstep(0.09,0.37,yDrain+0.21*(oil-0.5)))*pitWet;
        tint*=1.0-0.34*damp;
        tint=mix(tint,mix(vec3(0.008,0.009,0.012),vec3(0.125,0.143,0.156),metal),drain);
        float side=1.0-smoothstep(3.61,4.48,abs(p.x));
        float shelter=smoothstep(1.84,3.62,p.y);
        tint*=1.0-shelter*mix(0.66,0.22,side);
        tint*=1.0-0.42*smoothstep(0.58,0.81,oil)*smoothstep(0.0,0.62,parked+scuff*0.4);
        tint*=0.93+0.11*slab.z;
        diffuseColor.rgb=tint*(1.0-0.39*pitWet);`)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        roughnessFactor-=pitWet*(0.43+0.2*oil)+0.092*damp;
        roughnessFactor=mix(roughnessFactor,0.42-0.22*pitWet,drain*metal);`);
  };
  return mat;
}

// Match the overhead strips and the occlusion along the cabinet toe kick.
function garageFloor(noise) {
  const mat=new THREE.MeshStandardMaterial({roughness:0.56});
  mat.onBeforeCompile=sh=>{
    sh.vertexShader="varying vec3 localFloor;\n"+sh.vertexShader.replace("#include <begin_vertex>",`#include <begin_vertex>
      localFloor=vec3(position.x*length(instanceMatrix[0].xyz),position.z*length(instanceMatrix[2].xyz)+9.55,
        fract(dot(instanceMatrix[3].xz,vec2(0.1513,0.0933))));`);
    sh.fragmentShader=noise+"varying vec3 localFloor;\n"+sh.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 p=localFloor.xy;
        float along=abs(p.x), contact=min(3.84-along,9.60-p.y);
        float wear=vn(p*vec2(14.0,29.0)+localFloor.z);
        float grime=vn(p*5.2+wear*0.21+localFloor.z);
        float line=min(abs(fract(p.y/1.26)-0.5),abs(fract(p.x/1.35)-0.5));
        float seams=1.0-smoothstep(0.001,0.009,line);
        float spill=abs(fract((p.y-4.08)/1.99+0.5)-0.5);
        float walk=smoothstep(0.71,1.48,along)*(1.0-smoothstep(1.48,1.58,along));
        vec3 epoxy=mix(vec3(0.27,0.288,0.295),vec3(0.085,0.097,0.11),0.45*walk);
        vec3 deck=epoxy*(0.80+0.12*grime+0.064*wear-0.14*seams+0.24*exp(-9.8*spill*spill));
        diffuseColor.rgb*=deck*(0.26+0.74*smoothstep(-0.12,0.93,contact));`)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        roughnessFactor+=0.089*seams+0.17*(grime-0.5);`);
  };
  return mat;
}

export function paddock({scene,pit,course,addPt,audience,noise,wet,random,mobile,api=""}) {
  const boxes=pit.boxes;
  const frames=boxes.map(b=>new THREE.Matrix4().makeRotationY(b.heading).setPosition(b.x,0,-b.y));
  const lane=(pit.box_offset ?? -42)-(pit.lane_offset ?? -36);
  const walls=new THREE.MeshStandardMaterial({roughness:0.68,metalness:0.11});
  const steel=new THREE.MeshStandardMaterial({roughness:0.36,metalness:0.58});
  const windows=new THREE.MeshStandardMaterial({roughness:0.15,metalness:0.71,envMapIntensity:1.43});
  const lamps=new THREE.MeshBasicMaterial();
  const rubber=new THREE.MeshStandardMaterial({roughness:0.94});
  const apron=serviceFloor(wet,noise), epoxy=garageFloor(noise);
  const box=new THREE.BoxGeometry();
  const floor=new THREE.PlaneGeometry().rotateX(-Math.PI/2);
  const tyre=new THREE.CylinderGeometry(0.5,0.5,1,16);
  const screens=course?.length&&!mobile ? raceScreens(course) : null;
  const display=screens && new THREE.PlaneGeometry(1,1).rotateY(Math.PI);
  const white=new THREE.Color(2.56,2.79,3.1), amber=new THREE.Color(2.67,1.62,0.73);
  const iron=0x62676e, dark=0x20262c, pale=0xb7bdc0, chalk=0xdadbd7;
  const paint=[0xb01a26,0x174d7f,0x184a45,0x484c52,0xac5315,0x253e60];
  const bays=boxes.map((_,i)=>{
    const fallback=paint[i%paint.length];
    return {fallback,tint:new THREE.Color(fallback),fittings:[],staff:[],surfaces:[],stock:[]};
  });
  const finishes=new Map(bays.map(bay=>[bay.tint,bay]));
  const mainPaint=new Set([0x313842,0xa7acaf,0x2b2e34,0x555d62,0xadb1b1]);
  const contact=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,color:0x05070a});
  contact.onBeforeCompile=sh=>{
    sh.vertexShader="varying vec2 spot;\n"+sh.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nspot=uv-0.5;");
    sh.fragmentShader="varying vec2 spot;\n"+sh.fragmentShader
      .replace("#include <color_fragment>","diffuseColor.a=0.61*pow(max(0.,1.-4.*dot(spot,spot)),2.);");
  };
  const groups=new Map();
  const tint=new THREE.Color(), size=new THREE.Vector3();
  let frame, section, people, bay, interior=false;
  const sections=[];
  function add(geo,mat,color,x,y,z,w,h,d,angle=0) {
    const key=section+"-"+mat.id+"-"+geo.id;
    let batch=groups.get(key);
    if(!batch) groups.set(key,batch={geo,mat,parts:[],section});
    const m=new THREE.Matrix4().makeRotationZ(angle).scale(size.set(w,h,d)).setPosition(x,y,z).premultiply(frame);
    batch.parts.push([m,color,interior,bay]);
  }
  const block=(...a)=>add(box,walls,...a);
  const metal=(...a)=>add(box,steel,...a);
  const light=(...a)=>add(box,lamps,...a);
  function tyreStack(x,z,n,base=0.057) {
    if(base<0.1)add(floor,contact,0xffffff,x,0.067,z,1.36,1,1.32);
    for(let i=0;i<n;i++) {
      const y=base+0.166+i*0.338;
      add(tyre,rubber,0x212326,x,y,z,0.714,0.332,0.714);
      add(tyre,rubber,i%2 ? 0x6f2026 : 0x8e772e,x,y+0.169,z,0.58,0.009,0.58);
      add(tyre,rubber,0x16181b,x,y+0.178,z,0.52,0.012,0.52);
    }
  }
  function toolChest(x,z,hue,side,i) {
    // The back wheels, bumper rails, drawer slides and cylinders share
    // the workshop's three instance batches. Leave the centre aisle clear.
    const paint=i%3===1 && side<0 ? 0x32373a : hue;
    block(0x252c33,x,0.735,z,1.397,1.01,0.744);
    add(floor,contact,0xffffff,x,0.067,z,2.7,1,1.49);
    metal(0xafafb2,x,1.26,z,1.48,0.075,0.89);
    block(0x181b20,x,1.308,z,1.42,0.021,0.84);
    for(const dx of [-0.62,0.62]) {
      metal(iron,x+dx,0.74,z-0.38,0.055,0.99,0.045);
      for(const dz of [-0.281,0.281]) {
        add(tyre,rubber,0x16191b,x+dx,0.131,z+dz,0.144,0.071,0.144,Math.PI/2);
        metal(iron,x+dx,0.192,z+dz,0.098,0.106,0.044);
      }
    }
    for(let j=0;j<5;j++) {
      const height=j===4 ? 0.3 : 0.165, top=1.216-j*0.17;
      const front=z-0.412-(j===(i+2)%5 && side>0 && i%3===0 ? 0.113 : 0);
      block(paint,x,top-height/2,front+0.092,1.158,height,0.185);
      metal(0x838b90,x,top-0.029,front-0.017,1.134,0.027,0.034);
      if(!mobile)block(chalk,x+side*0.38,top-0.079,front-0.005,0.136,0.033,0.009);
    }
    if(mobile)return;
    // Park a closed flight case or a charge dock on the rubber mat.
    const u=x+side*0.215;
    if((i+side+1)%3===0) {
      block(dark,u,1.49,z,0.74,0.34,0.52);
      for(const y of [1.343,1.552,1.642])metal(pale,u,y,z,0.753,0.024,0.537);
      for(const dx of [-0.3,0.3])metal(iron,u+dx,1.526,z-0.27,0.051,0.096,0.031);
      metal(dark,u,1.462,z-0.274,0.26,0.039,0.039);
    } else {
      block(dark,u,1.381,z,0.71,0.126,0.426);
      for(let k=-1;k<2;k++) {
        block(k===0 ? paint : iron,u+k*0.206,1.521,z,0.158,0.18,0.317);
        light(k+(i%3)===1 ? amber : 0x58c394,u+k*0.206,1.396,z-0.22,0.064,0.021,0.018);
      }
    }
    // Roll of tape on the inboard end of the bench.
    add(tyre,rubber,0xebcd52,x-side*0.403,1.347,z-0.17,0.159,0.055,0.159);
    add(tyre,rubber,dark,x-side*0.403,1.375,z-0.17,0.094,0.009,0.094);
  }
  function safetyBottle(x) {
    const z=3.226;
    add(tyre,rubber,0x73181b,x,0.095,z,0.244,0.116,0.244);
    add(tyre,steel,0xd72028,x,0.444,z,0.238,0.656,0.238);
    add(tyre,steel,0xb82627,x,0.786,z,0.168,0.063,0.168);
    add(tyre,steel,iron,x,0.843,z,0.079,0.074,0.079);
    for(const dy of [0.24,0.68])add(tyre,steel,iron,x,dy,z,0.25,0.038,0.25);
    metal(dark,x+0.055,0.895,z,0.213,0.036,0.054);
    block(chalk,x,0.471,z-0.118,0.117,0.227,0.009);
    metal(dark,x-0.12,0.566,z,0.034,0.559,0.038,-0.11);
    metal(dark,x-0.057,0.83,z,0.113,0.036,0.038);
    add(floor,contact,0xffffff,x,0.04,z,0.516,1,0.486);
  }
  function consoleAt(x,y,z,side) {
    block(0x141719,x,y,z,0.76,0.45,0.09);
    metal(iron,x,y-0.36,z,0.05,0.33,0.06);
    if(screens) {
      add(display,screens.material,0xffffff,x,y,z+0.052*side,0.722,0.405,1);
      return;
    }
    light(0x203744,x,y,z+0.052*side,0.72,0.41,0.02);
    for(let j=0;j<5;j++) {
      const w=0.13+0.48*random();
      light(j===0 ? 0x66cdc1 : j===3 ? 0xeb9042 : 0x718491,
        x-0.31+w/2,y+0.15-0.069*j,z+0.068*side,w,0.023,0.014);
    }
  }
  function loadingApron(i,width) {
    const side=loadingSide(boxes,i);
    if(!side) return;
    const x=u=>side*(width/2+u);
    const end=new THREE.Vector3(x(5.8),0,10).applyMatrix4(frame);
    addPt(end.x,-end.z);
    // Keep the yard behind the working line of the mechanics. The trolley
    // and crowd-control rails use the workshop batches at either end.
    add(box,epoxy,0xb9bec0,x(3.6),0.027,9.55,7.2,0.06,12.3);
    for(const d of [0.42,5.54,6.78]) {
      metal(iron,x(d),0.13,3.76,0.38,0.12,0.38);
      block(0xd37932,x(d),0.58,3.76,0.155,0.94,0.155);
      block(chalk,x(d),0.91,3.76,0.162,0.15,0.162);
    }
    for(let k=0;k<4;k++) {
      const z=5.45+k*2.8;
      for(const d of [-1.24,1.24]) {
        metal(iron,x(6.68),0.64,z+d,0.054,1.17,0.053);
        metal(iron,x(6.68),0.102,z+d,0.65,0.08,0.14);
      }
      for(const y of [0.35,1.21]) metal(pale,x(6.68),y,z,0.049,0.045,2.53);
      for(let j=-5;j<=5;j++) metal(iron,x(6.68),0.78,z+j*0.21,0.03,0.86,0.03);
      if(k%2===0) block(0xb93a23,x(6.68),0.89,z,0.08,0.28,1.04);
    }
    for(let j=0;j<2;j++) {
      const z=5.98+3.32*j;
      add(floor,contact,0xffffff,x(1.04),0.07,z,2.5,1,3.86);
      metal(dark,x(1.04),0.23,z,1.31,0.119,2.66);
      for(const u of [0.48,1.6]) for(const v of [-1.17,1.17]) {
        block(0x191b1f,x(u),0.14,z+v,0.13,0.17,0.17);
        metal(pale,x(u),0.98,z+v,0.058,1.45,0.053);
      }
      for(const v of [-1.17,1.17]) metal(iron,x(1.04),1.68,z+v,1.17,0.075,0.06);
      for(const d of [-0.77,0,0.77]) tyreStack(x(1.04),z+d,j===i%2 ? 4 : 3,0.29);
    }
  }
  function workshop(i,width) {
    const half=width/2, hue=bays[i].tint;
    // The apron meets the 16 m pit road at the slow lane. Keep all fixed
    // equipment behind the active tyre crew and the path to the fast lane.
    add(floor,apron,0xffffff,0,0.022,0.55,width,1,6.65);
    add(box,epoxy,0xffffff,0,0.027,9.55,width,0.06,12.3);
    block(0x313842,0,2.47,13.3,width,4.92,4.75);
    block(0xa7acaf,0,5.22,9.28,width,1.13,12.72);
    block(0x2b2e34,0,5.13,2.94,width-0.25,0.94,0.13);
    metal(0x666a6c,0,5.8,8.92,width,0.2,13.5);
    block(0x878c8f,0,5.53,2.71,width,0.21,1.04);
    metal(0x2d3133,0,4.55,3.52,8.41,0.18,0.14);
    for(const side of [-1,1]) {
      const w=half-4.09;
      block(0x555d62,side*(4.09+w/2),2.37,9.47,w,4.74,12.16);
      metal(pale,4.08*side,2.34,3.49,0.19,4.65,0.34);
      metal(iron,(half-0.095)*side,2.45,3.375,0.13,4.9,0.09);
      block(dark,3.97*side,1.23,7.21,0.28,2.4,6.95);
      block(hue,3.816*side,1.88,7.21,0.04,0.13,6.94);
    }
    for(let j=0;j<4;j++) {
      const z=4.08+j*1.99;
      metal(iron,0,4.45,z,8.25,0.12,0.21);
      for(const x of [-1.96,1.96]) light(white,x,4.34,z,3.65,0.067,0.138);
    }
    // Workbench, banks of electronics and wheeled tool cabinets.
    block(0xadb1b1,0,2.27,10.79,8,4.46,0.22);
    block(hue,0,2.87,10.62,8,0.51,0.15);
    block(0x383c45,0,0.64,10.11,7.9,1.19,1.05);
    metal(pale,0,1.25,10.08,7.95,0.077,1.19);
    interior=true;
    for(let j=-2;j<=2;j++) {
      const x=j*(1.18+0.094*(i%3));
      consoleAt(x,1.87+0.037*((j+i+2)%2),9.83,-1);
      block(0x1e2027,x,1.308,9.76,0.44,0.038,0.154);
      block(0x2d3239,x+0.29,1.31,9.76,0.052,0.05,0.091);
    }
    metal(iron,0,3.42,10.52,7.48,0.084,0.18);
    light(white,0,3.356,10.42,6.44,0.035,0.055);
    for(const side of [-1,1]) {
      const x=side*(2.79+0.238*random()),z=5.95+2.36*random();
      toolChest(x,z,hue,side,i);
      if(!mobile || side>0) tyreStack(3.37*side,4.23,2+Math.floor(3*random()));
      if(random()<0.62) tyreStack(3.37*side,5.02,2);
      const rail=3.76*side;
      metal(iron,rail,2.71,7.43,0.095,0.112,6.38);
      block(dark,rail,1.23,9.19,0.32,2.31,0.72);
      for(let j=0;j<5;j++) {
        metal(iron,rail-side*0.14,0.47+0.37*j,8.816,0.42,0.031,0.052);
        light(j%3 ? 0x71add0 : 0x55bd94,rail-side*0.19,0.54+0.37*j,8.806,0.13,0.038,0.051);
      }
    }
    interior=false;
    for(const side of [-1,1])if(side>0 || half>4.7)safetyBottle(side*Math.min(4.34,half-0.21));
    // An overhead boom, hose reel and work light extend into the box.
    // Drop one air line per corner, keeping the apron clear of hoses.
    for(const arm of [-2.30,1.30]) {
      metal(iron,arm,4.18,0.93,0.103,0.125,6.48);
      metal(pale,arm,3.87,0.93,0.051,0.054,6.48);
      for(let j=0;j<8;j++) metal(iron,arm,4.012,-2.26+0.897*j,0.065,0.4,0.046);
      for(const z of [-1.94,1.94]) {
        block(dark,arm,3.71,z,0.24,0.42,0.33);
        block(hue,arm,3.72,z,0.25,0.23,0.34);
        light(white,arm,3.49,z,0.2,0.046,0.24);
      }
      light(white,arm,3.84,0,0.075,0.034,2.67);
    }
    metal(iron,2.51,3.87,1.92,0.075,0.09,3.58);
    if(i%4===1) {
      const h=0.72+random()*1.35;
      block(iron,0,4.4-h/2,3.57,8.13,h,0.13);
      for(let j=0;j<h;j+=0.15) block(0x474d54,0,4.4-j,3.498,8.13,0.034,0.032);
    }
    // Service doors and roof equipment are also visible from above.
    block(0x888889,0,2.05,15.73,width-1.15,4.05,0.11);
    for(let j=0;j<13;j++) metal(iron,0,0.25+0.3*j,15.792,width-1.17,0.027,0.05);
    light(i%3 ? white : amber,0,4.3,15.79,2.42,0.085,0.18);
  }
  function terrace(i,width) {
    const glass=[0x455866,0x526978,0x394d5a,0x444f59];
    block(iron,0,7.49,11.12,width,3.27,9.05);
    for(let j=0;j<6;j++) {
      const x=(j-2.5)*width/6;
      add(box,windows,glass[Math.floor(random()*4)],x,7.47,6.48,width/6,3.14,0.13);
      metal(0x2e3741,x-width/12,7.47,6.36,0.096,3.25,0.18);
      if(random()<0.58) light(i%3 ? white : amber,x,8.82,6.37,1.14,0.045,0.08);
      if(j%2===0) {
        metal(0x888f96,x-width/12,7.52,2.67,0.126,3.4,0.14);
        metal(0xabadae,x-width/12,8.88,4.3,0.139,0.159,3.95);
      }
      metal(pale,x,6.48,2.38,0.057,1.23,0.053);
    }
    metal(pale,0,7.09,2.38,width,0.077,0.077);
    block(dark,0,6.29,2.38,width,0.72,0.07);
    block(0xb4b7ba,0,9.32,8.55,width,0.29,14.21);
    metal(iron,0,9.59,1.62,width,0.36,0.14);
    light(new THREE.Color(1.12,1.21,1.29),0,9.17,1.65,width-0.26,0.056,0.072);
    if(i%2) {
      block(0x84898e,0,9.99,10.4,5.15,1.24,2.56);
      for(const x of [-1.38,1.38]) {
        add(tyre,steel,dark,x,10.66,10.4,1.77,0.115,1.77);
        for(let j=-3;j<=3;j++) metal(0x8d8f91,x+0.195*j,10.76,10.4,0.037,0.046,1.46);
      }
    }
    if(i%3===0) {
      metal(iron,0,10.8,4,0.086,2.74,0.086);
      metal(pale,0,12.2,4,0.038,1.16,0.038);
      light(0xf52c20,0,12.78,4,0.067,0.059,0.067);
    }
    const guests=mobile ? 3 : Math.floor(4+10*random());
    for(let j=0;j<guests;j++) {
      const x=((j+0.5)/guests-0.5)*(width-0.73);
      people.add(x,5.89,2.86+1.93*random(),0.67,true,Math.PI,frame);
    }
  }
  function pitWall(i,width) {
    const z=lane-5.68;
    block(0x95948e,0,0.54,z,width,1.08,0.39);
    metal(0xc3c2bd,0,1.08,z,width,0.07,0.43);
    block(0xd8d4c7,0,0.031,lane-5.14,width,0.009,0.12);
    block(0x2285a7,0,0.031,lane+3.47,width,0.012,0.23);
    if(i%3===0) return;
    // Teams sit behind the concrete wall. Displays face away from
    // traffic and leave the timing strip clear for a travelling shot.
    block(0x31383e,0,0.11,z-1.71,7.6,0.23,3.21);
    block(0x202a33,0,1.14,z-0.59,7.3,0.14,0.82);
    metal(0x70777b,0,2.72,z-1.67,7.77,0.15,3.36);
    block(0x15202e,0,2.51,z,7.78,0.33,0.11);
    for(const x of [-3.58,3.58]) for(const d of [-3.04,-0.32])
      metal(iron,x,1.45,z+d,0.091,2.6,0.092);
    light(white,0,2.48,z-1.7,5.83,0.054,0.085);
    for(let j=0;j<6;j++) {
      const x=(j-2.5)*1.09;
      consoleAt(x,1.58,z-0.66,-1);
      block(0x182128,x,0.81,z-1.38,0.54,1.19,0.41);
      if(random()>0.18) people.add(x,0.23,z-2.02,0.52,true,0,frame,0x303644);
    }
  }
  const identity=new THREE.Matrix4();
  frames.forEach((m,i)=>{
    frame=m; bay=bays[i];
    section=Math.floor(i/7);
    const wing=sections[section]??={frames:[],batches:[],layouts:[],visible:true,reflected:true};
    wing.frames.push(frame);
    if(i%7===0) people=audience.batch(identity,true);
    const width=bayWidth(boxes,i);
    const back=new THREE.Vector3(0,0,13).applyMatrix4(frame);
    addPt(back.x,-back.z);
    workshop(i,width);
    loadingApron(i,width);
    terrace(i,width);
    pitWall(i,width);
    const staff=mobile ? 2 : 2+Math.floor(5*random());
    for(let j=0;j<staff;j++) {
      const x=(j%3-1)*1.47+random()*0.74-0.37;
      const z=6.36+1.58*(j%2)+0.95*random();
      const id=people.add(x,0.057,z,0.93,true,j%2 ? 0 : Math.PI-x*0.65,frame,bays[i].fallback);
      bays[i].staff.push([people,id]);
      add(floor,contact,0xffffff,x,0.068,z,1.05,1,0.89);
    }
    if(i%7===6 || i===frames.length-1) people.build();
  });
  for(const {geo,mat,parts,section} of groups.values()) {
    // Keep a permanent prefix of external geometry. Reuse the instance
    // data and team-colour indices in the full view and both reflections.
    parts.sort((a,b)=>Number(a[2])-Number(b[2]));
    const mesh=new THREE.InstancedMesh(geo,mat,parts.length);
    mesh.name="Pit building";
    mesh.castShadow=mat===walls;
    mesh.receiveShadow=mat!==lamps && mat!==contact && mat!==screens?.material;
    if(mat===screens?.material)mesh.onBeforeRender=screens.seen;
    if(mat===contact) mesh.userData.noAO=true;
    if(mat===walls || mat===apron || mat===epoxy) mesh.userData.cover=true;
    parts.forEach(([m,c,stock,bay],j)=>{
      mesh.setMatrixAt(j,m);
      mesh.setColorAt(j,tint.set(c));
      finishes.get(c)?.fittings.push([mesh,j]);
      if(mat===epoxy) bay.surfaces.push([mesh,j,"floor",c]);
      if(mat===walls && mainPaint.has(c)) bay.surfaces.push([mesh,j,"main",c]);
      if(stock) bay.stock.push([mesh,j,m]);
    });
    const shell=parts.findIndex(p=>p[2]);
    if(shell>=0) {
      mesh.computeBoundingSphere();
      sections[section].batches.push({mesh,shell,full:parts.length});
    }
    scene.add(mesh);
  }
  // Custom interiors use the existing eight authored prop sets. Each is
  // built only when requested, and shared by all bays using that layout.
  const layouts=[], hidden=new THREE.Matrix4().makeScale(0,0,0);
  const fixed=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.55,metalness:0.25});
  bays.forEach((bay,i)=>{
    const root=new THREE.Group(), variants=[];
    // pitlane props face +Z and span 9.8 x 13 m. Our door faces -Z,
    // with the working floor from z=3.4 to z=10.7 in the box frame.
    root.position.set(0,0.057,6.8);
    root.rotation.y=Math.PI;
    root.scale.set(0.81,1,0.55);
    root.applyMatrix4(frames[i]);
    scene.add(root);
    sections[Math.floor(i/7)].layouts.push(root);
    let current=null;
    bay.layout=(variant)=>{
      const custom=Number.isInteger(variant) && variant>=0 && variant<PIT_VARIANTS.length;
      if(custom && !variants[variant]) {
        const props=layouts[variant] ??= variantGeo(variant,mobile);
        const group=variants[variant]=new THREE.Group();
        if(props.fixed) group.add(new THREE.Mesh(props.fixed,fixed));
        if(props.tint) {
          const material=fixed.clone();
          material.color=bay.tint;
          group.add(new THREE.Mesh(props.tint,material));
        }
        root.add(group);
      }
      const next=custom ? variants[variant] : null;
      if(next===current) return;
      if(current) current.visible=false;
      if(next) next.visible=true;
      // Swap out just this bay's stock fittings in the shared instance batches.
      for(const [mesh,id,matrix] of bay.stock) {
        mesh.setMatrixAt(id,next ? hidden : matrix);
        mesh.instanceMatrix.needsUpdate=true;
      }
      current=next;
    };
  });
  const signs=garageSigns(scene,boxes,frames,bays,screens,api);
  function secondary(active) {
    for(const wing of sections) {
      const detailed=active ? wing.reflected : wing.visible;
      for(const root of wing.layouts) root.visible=detailed;
      for(const {mesh,shell,full} of wing.batches) {
        mesh.count=detailed ? full : shell;
        mesh.visible=mesh.count>0;
      }
    }
  }
  function update(cars,now,camera,height) {
    const focal=height*camera.projectionMatrix.elements[5]*0.5;
    for(const wing of sections) {
      wing.visible=wing.frames.some(m=>bayDetail(m,camera.position,focal,wing.visible));
      wing.reflected=wing.visible && wing.frames.some(m=>bayDetail(m,camera.position,0.36*focal,wing.reflected));
    }
    secondary(false);
    signs(cars,now);
  }
  update.secondary=secondary;
  return update;
}
