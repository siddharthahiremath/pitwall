// Live instruments and driver movement on the rigged NOVA. Gear changes
// share the sound model's ratios and hysteresis. No new snapshot fields.
import * as THREE from "three";
import { mirrorHeight, mirrorOut } from "./bodywork.js";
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
  ctx.fillText("RPM",640,211);
  return new THREE.CanvasTexture(c);
}

function display(gauges,pedals) {
  const panel=new THREE.MeshBasicMaterial({color:0x10181e});
  panel.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{gauges,pedals,lcdAtlas:{value:glyphs??=lcdType()}});
    const cover="varying vec3 vDialEye, vDialFace;\n";
    shader.vertexShader=cover+"varying vec2 dial;\n"+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        dial=vec2(0.5+position.z/0.096,(position.y-0.0048)/0.05265);
        vDialEye=-(modelViewMatrix*vec4(position,1.)).xyz;
        vDialFace=normalMatrix*normal;`);
    shader.fragmentShader=cover+`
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
        vec2 p=(dial-vec2(0.016,0.20))/vec2(0.298,0.71);
        vec2 q=(dial-vec2(0.368,0.472))/vec2(0.15,0.442);
        // Use the same current engine speed as the LED ladder. Render
        // in the LCD atlas so the car still has just one panel draw.
        float rpm=floor(gauges.z*${RPM_MAX.toFixed(1)}+0.5);
        vec2 t=(dial-vec2(0.37,0.223))/vec2(0.082,0.203);
        float revs=digit(t,rpm/10000.0)*step(10000.0,rpm)
          +digit(t-vec2(1,0),rpm/1000.0)+digit(t-vec2(2,0),rpm/100.0)
          +digit(t-vec2(3,0),rpm/10.0)+digit(t-vec2(4,0),rpm);
        float tach=ink((dial-vec2(0.790,0.217))/vec2(0.19,0.196),vec2(512,0),vec2(256,96));
        float speed=digit(q,gauges.x/100.0)*step(100.0,gauges.x)
          +digit(q-vec2(1,0),gauges.x/10.0)*step(10.0,gauges.x)
          +digit(q-vec2(2,0),gauges.x);
        float drs=ink((dial-vec2(0.02,0.01))/vec2(0.31,0.18),vec2(0),vec2(256,96));
        float units=ink((dial-vec2(0.822,0.54))/vec2(0.165,0.207),vec2(256,0),vec2(256,96));
        float split=smoothstep(0.35-px.x,0.35+px.x,dial.x);
        vec3 lcd=mix(vec3(0.019,0.038,0.063),vec3(0.002,0.006,0.011),split);
        lcd+=digit(p,gauges.y)*vec3(1.67,1.26,0.38)+speed*vec3(1.11,1.35,1.41);
        lcd+=revs*vec3(0.5,1.0,0.69)+(units+tach)*vec3(0.42,0.63,0.75);
        float rule=smoothstep(0.0,px.y+0.006,abs(dial.y-0.45));
        lcd+=vec3(0.09,0.2,0.32)*(1.0-rule)*split;
        if(dial.x<0.35 && dial.y<0.19) {
          lcd=mix(vec3(0.008,0.014,0.022)+drs*vec3(0.22,0.32,0.4),
                  vec3(0.04,1.65,0.38)*(1.0-drs),gauges.w);
        }
        if(dial.x>0.39 && dial.x<0.96 && dial.y<0.18 && dial.y>0.038) {
          float x=(dial.x-0.39)/0.57;
          float v=dial.y>0.11?pedals.x:pedals.y;
          vec3 hue=dial.y>0.11?vec3(0.04,1.65,0.3):vec3(1.9,0.044,0.012);
          lcd=mix(hue,vec3(0.038,0.06,0.078),smoothstep(v-px.x,v+px.x,x));
          lcd*=smoothstep(0.0,0.022+px.y,abs(dial.y-0.11));
        }
        if(dial.y>0.95) lcd=dial.x<gauges.z?vec3(0.08,0.66,1.1):vec3(0.04);
        vec2 edge=min(dial,1.0-dial);
        float frame=smoothstep(0.0,0.026,min(edge.x,edge.y));
        // Anti-reflection cover over the backlit display. The black
        // mask is hidden against the surround except at grazing angles.
        float ray=clamp(abs(dot(normalize(vDialEye),normalize(vDialFace))),0.,1.);
        float coat=.005+.083*pow(1.-ray,4.);
        diffuseColor.rgb=lcd*frame*(.16+.34*pow(ray,5.))+vec3(.7,.84,1.)*coat*
          (.35+.65*pow(max(dial.y,0.),2.));`)
      // Negative alpha flags live digits in the HDR scene. Geometry still
      // follows the steering column but changes to the reading are immediate.
      .replace("#include <opaque_fragment>","#include <opaque_fragment>\ngl_FragColor.a=-1.0;");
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
        float core=1.0-smoothstep(0.18,1.14,length(lens));
        float dome=1.0-smoothstep(.72,1.1,length(lens));
        vec3 diode=mix(vec3(.005),hue*(.014+lit*(.18+core*.95))+lit*core*core*.17,dome);
        diffuseColor.rgb=led.y>0.05?diode:vec3(0.68,0.013,0.01);`);
  };
  return lights;
}

// Millimetres on the NOVA steering column, y up. The existing switches
// stand proud of the carbon face by 5.5 and 10.5 mm. Batch their printed
// caps with the faceplate so the whole assembly costs one extra draw.
const fascia=[];
function wheelPrint(slot) {
  const c=document.createElement("canvas");
  c.width=1024;
  c.height=512;
  const ctx=c.getContext("2d"),xyz=[],uv=[];
  ctx.translate(512,280);
  ctx.scale(4,4);
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  function vertex(x,y,d,u=x,v=y) {
    xyz.push((0.34202*y-0.93969*d)*0.001,(0.93969*y+0.34202*d)*0.001,x*0.001);
    uv.push((128+u)/256,(58+v)/128);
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
  ctx.fillStyle="#131419";
  ctx.fillRect(-128,-70,256,128);
  // Two-over-two twill with a diagonal repeat across the mould.
  for(let i=-64;i<64;i++)for(let j=-35;j<30;j++) {
    const light=(i-j)&2;
    ctx.fillStyle=light ? "#21232b" : "#191b21";
    ctx.fillRect(i*2,j*2,light ? 1.75 : 2,light ? 2 : 1.75);
  }
  for(const [w,color] of [[53,"#555c62"],[52,"#080a0f"],[50,"#293038"]]) {
    ctx.fillStyle=color;
    ctx.fillRect(-w,-54-(w-48)*0.6,2*w,56+(w-48)*1.2);
  }
  for(const [x,y] of [[-99,-43],[99,-43],[99,67],[-99,-43],[99,67],[-99,67]]) vertex(x,y,19.29);
  const colors=["#2fa6ff","#f1f4fd","#fa4b31","#438aff","#5fdeaa","#ffc52a","#f1f4fd","#ffc52a"];
  for(const [i,name] of ["RAD","N","PIT","−","DRS","OT","OK","+"].entries()) {
    const k=i%4,x=(i<4?-1:1)*(k===3?85:75),y=[46,19,-8,-31][k];
    disk(x,y-1,11.5,"#090c10");
    disk(x,y,10.5,"#747d86");
    disk(x,y,9.6,"#06090c");
    disk(x,y,6.7,colors[i]);
    const sheen=ctx.createLinearGradient(x,-y-7,x,-y+7);
    sheen.addColorStop(0,"#ffffffbb");
    sheen.addColorStop(0.28,"#ffffff00");
    sheen.addColorStop(0.75,"#00000000");
    sheen.addColorStop(1,"#000000b0");
    disk(x,y,6.7,sheen);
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
    disk(side*59,y-0.8,4.2,"#040508");
    disk(side*59,y,3.4,"#555c66");
    disk(side*59,y,2.6,"#a7b0ba");
    disk(side*59,y,1.5,"#141719");
    cap(side*59,y,3.4,20.9);
  }
  // The rolled carbon cover above the shift lights follows the steering
  // column. Pack its print into the left margin of the existing atlas.
  ctx.save();
  ctx.translate(-114,-6);
  ctx.rotate(Math.PI/2);
  ctx.scale(.57,.42);
  ctx.fillStyle="#17191f";
  ctx.fillRect(-109,-27,218,54);
  if(slot===2) {
    ctx.fillStyle="#dbdada";
    ctx.font="21px Arial";
    ctx.scale(1.36,1);
    ctx.fillText("ORACLE",0,0,110);
  } else if(slot===1) {
    ctx.fillStyle="#ddddda";
    ctx.font="bold 22px Arial";
    ctx.fillText("Santander",11,0,107);
    ctx.beginPath();
    ctx.ellipse(-56,4,11,5,0,0,2*Math.PI);
    ctx.fill();
    for(const x of [-59,-54]) {
      ctx.beginPath();
      ctx.moveTo(x,5);
      ctx.bezierCurveTo(x+3,1,x-10,-2,x,-12);
      ctx.bezierCurveTo(x-2,-5,x+10,0,x,5);
      ctx.fill();
    }
  }
  ctx.restore();
  // Follow the section from the forward edge over the brow to the
  // narrow return facing the LEDs. Share normals across each bend.
  const hood=[[-19,63,-24],[-19,77,-23],[-17,81,-22],[-12,82,-20],
    [8,79,4],[17,76,17],[20,73,21],[20,70,23],[16,68,24]];
  const index=Array.from({length:xyz.length/3},(_,i)=>i);
  for(let i=0;i<=20;i++) {
    const t=(i-10)/10, x=97*t, corner=t**6;
    for(let k=0;k<hood.length;k++) {
      const [d,h,v]=hood[k];
      vertex(x,h-6*corner,d-3*corner,-114-.42*v,6-.57*x);
      if(!i || !k)continue;
      const b=xyz.length/3-2,a=b-hood.length;
      index.push(a,a+1,b,b,a+1,b+1);
    }
  }
  // Flat end plates have their own normals and no part of the print.
  for(const side of [-1,1]) {
    const start=xyz.length/3;
    for(const [d,h] of hood)vertex(97*side,h-6,d-3,-114,-51);
    for(let k=2;k<hood.length;k++) {
      if(side>0)index.push(start,start+k-1,start+k);
      else index.push(start,start+k,start+k-1);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setIndex(index);
  geo.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.computeVertexNormals();
  const map=new THREE.CanvasTexture(c);
  map.colorSpace=THREE.SRGBColorSpace;
  const switchBank=new THREE.MeshStandardMaterial({
    map,roughness:.64,emissive:0xffffff,emissiveMap:map,emissiveIntensity:.021,
  });
  // The vertical switch face looks into the driver's suit, while
  // the raised hood has a narrow opening to the sky above the tub.
  switchBank.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <aomap_fragment>",`#include <aomap_fragment>
        float opening=vMapUv.x<.098 ? .64 : .28;
        reflectedLight.indirectDiffuse*=opening;
        reflectedLight.indirectSpecular*=opening*.46;
      `);
  };
  const wheel=new THREE.Mesh(geo,switchBank);
  wheel.receiveShadow=true;
  return wheel;
}

// The high-detail NOVA has a separate pair of gloves. Loft both hands in
// the wheel's frame (out, up, toward driver in millimetres). Keep one
// indexed mesh for all gloves and grips and retain the existing rig pivot.

let pair;
function drivingGloves(origin) {
  if(pair) return pair;
  const positions=[],colors=[],uv=[],access=[],faces=[];
  const up=new THREE.Vector3(0,1,0);
  const leather=0x343943, suede=0x525966, palm=0x22262c, thread=0xb7bdc3;
  for(const side of [-1,1]) {
    // Each section gives the centreline and two radii. Use a fixed
    // reference axis to avoid twisting the sections around curled fingers.
    let glove=0;
    function loft(rows,axis=up,n=12) {
      const centres=rows.map(([x,y,z])=>new THREE.Vector3(x,y,z));
      for(const [i,[,,,a,b,hex]] of rows.entries()) {
        const dir=centres[Math.min(i+1,rows.length-1)].clone().sub(centres[Math.max(i-1,0)]).normalize();
        const right=dir.clone().cross(axis).normalize();
        const top=right.clone().cross(dir);
        const color=new THREE.Color(hex),base=positions.length/3;
        for(let j=0;j<n;j++) {
          const angle=2*Math.PI*j/n;
          const v=centres[i].clone().addScaledVector(right,a*Math.cos(angle)).addScaledVector(top,b*Math.sin(angle));
          positions.push(origin.x+(0.342*v.y-0.94*v.z)*0.001,
            origin.y+(0.94*v.y+0.342*v.z)*0.001,side*v.x*0.001);
          uv.push(glove,0);
          colors.push(color.r,color.g,color.b);
          access.push(THREE.MathUtils.clamp(0.35+v.y*0.004+v.z*0.001,0.06,0.82));
          if(i===0) continue;
          const k=base+j,l=base+(j+1)%n;
          if(side>0) faces.push(k-n,k,l,l,l-n,k-n);
          else faces.push(k-n,l,k,k-n,l-n,l);
        }
      }
    }
    // Rolled top and bottom of the rubber grip, beyond the leather.
    loft([[92,59,4,7,7,palm],[112,56,5,12,12,palm],[130,55,5,14,13,leather],
      [141,50,5,15,12,leather],[143,42,5,22,12,palm],[143,-26,5,22,11,palm],
      [138,-40,5,23,12,leather],[125,-44,5,23,12,palm],[100,-42,5,10,7,palm]],new THREE.Vector3(0,0,1),16);
    glove=1;
    // Gauntlet, padded wrist, palm and knuckle line.
    loft([[181,-95,100,34,38,palm],[181,-91,97,46,46,palm],[180,-88,95,46,46,thread],
      [179,-85,93,45,45,thread],[179,-82,91,45,45,palm],[177,-69,84,42,43,leather],
      [176,-66,82,40,41,palm],[175,-62,79,40,41,palm],[174,-57,75,42,43,suede],
      [171,-37,60,36,39,leather],[168,-24,52,32,37,palm],[164,-15,46,31,39,leather],
      [158,0,39,33,44,suede],[154,10,31,33,47,leather],[153,13,26,32,47,palm],
      [154,15,21,31,46,leather],[157,16,10,24,42,leather],[157,14,-5,16,37,palm],
      [153,13,-10,0,0,palm]],up,22);
    // Four individually flexed digits curling behind the wheel.
    for(let i=0;i<4;i++) {
      const y=49-22*i,r=12-0.7*i;
      loft([[160,y-4,34,0,0,palm],[164,y-2,26,r+2,r,suede],[165,y,13,r+3,r,leather],
        [163,y,4,r+3,r,palm],[162,y,1,r+3,r,leather],[156,y,-11,r+2,r,suede],
        [143,y,-22,r,r,leather],[129,y,-24,r,r,palm],[116,y,-19,r-2,r-1,leather],
        [109,y,-12,0,0,palm]]);
      loft([[169,y+8,31,0,0,leather],[174,y+7,24,1.3,1.3,thread],
        [176-i,y+7,12,1.2,1.2,thread],[172-i,y+7,0,1,1,thread],[162,y+6,-10,0,0,palm]],up,6);
    }
    // Opposed thumb on the inner shoulder, clear of the switch bank.
    loft([[153,2,43,0,0,palm],[145,12,45,18,21,leather],[134,24,45,19,19,suede],
      [128,30,44,17,17,palm],[125,33,43,17,17,leather],[112,41,40,17,16,suede],
      [102,44,36,15,15,leather],[96,44,31,11,12,leather],[93,44,27,0,0,palm]]);
    loft([[158,26,51,0,0,leather],[143,32,54,1.6,1.6,thread],[128,42,52,1.5,1.5,thread],
      [111,51,51,1.5,1.5,thread],[102,55,44,1,1,thread],[96,53,34,0,0,palm]],up,7);
  }
  pair=new THREE.BufferGeometry();
  for(const [name,data,size] of [["position",positions,3],["color",colors,3],["uv",uv,2],["skyAccess",access,1]])
    pair.setAttribute(name,new THREE.Float32BufferAttribute(data,size));
  pair.setIndex(faces);
  pair.computeVertexNormals();
  return pair;
}

function fabric(material,sw,glove,patches=null) {
  if(patches)material.defines.PW_GAUNTLET=1;
  material.onBeforeCompile=shader=>{
    if(patches)shader.uniforms.gloveSheet=patches;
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
        ${glove ? "if(uv.x<0.5) cloth.z=0.0;" : ""}
        float influence=${glove ? "smoothstep(0.055,0.31,position.x)" : "smoothstep(0.055,0.31,position.x)*smoothstep(0.39,0.46,position.y)*smoothstep(0.10,0.14,abs(position.z))*(1.0-smoothstep(0.38,0.43,position.x))"};
        objectNormal=normalize(mix(objectNormal,steer(objectNormal),influence));`)
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        transformed=mix(transformed,wheelOrigin+steer(position-wheelOrigin),influence);`);
    shader.fragmentShader=`varying vec3 cloth;
      #ifdef PW_GAUNTLET
        uniform sampler2D gloveSheet;
      #endif
    `+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        float edge=max(0.00025,0.5*length(fwidth(cloth)));
        float fold=cloth.x+0.19*cloth.y+0.008*sin(105.0*cloth.y+32.0*abs(cloth.z));
        float crease=sin(183.0*fold+2.5*sin(cloth.z*54.0)+3.0*sin(39.0*cloth.x));
        float weave=sin(1600.0*cloth.x)*cos(1600.0*(cloth.y+abs(cloth.z)));
        diffuseColor.rgb*=0.93+0.046*crease+0.13*weave*(1.0-smoothstep(0.0004,0.0016,edge));
        ${glove ? `
          if(abs(cloth.z)>0.08) {
            // Stretch panels follow the diagonal from wrist to thumb.
            float u=abs(cloth.z)-0.166+0.28*(cloth.x-0.30);
            float v=0.78*(cloth.x-0.30)+0.63*(cloth.y-0.61);
            float arch=v+0.45*abs(u);
            float strap=abs(arch+0.028);
            float seam=abs(abs(u)-0.022-0.003*sin(63.0*v));
            float stitch=0.55+0.45*sin(950.0*v);
            float piping=1.0-smoothstep(0.0008,0.0018+edge,seam);
            diffuseColor.rgb*=mix(0.52,1.0,smoothstep(0.0,0.006,seam));
            diffuseColor.rgb+=vec3(0.38)*piping;
            diffuseColor.rgb+=vec3(0.14)*stitch*(1.0-smoothstep(0.0006,0.0013+edge,abs(seam-0.004)));
            if(strap<0.012) {
              diffuseColor.rgb=mix(vec3(0.009),vec3(0.28),smoothstep(0.009,0.012,strap));
            }
            #ifdef PW_GAUNTLET
              // Both badges turn with the grip. Project along the
              // back of the hand before the wheel quaternion is applied.
              vec2 back=vec2(sign(cloth.z)*(abs(cloth.z)-.165+.16*(cloth.x-.33)),
                -.78*(cloth.x-.33)-.63*(cloth.y-.63));
              vec2 printCoord=back*vec2(672.,508.);
              vec4 badge=texture2D(gloveSheet,(vec2(475.,170.)+printCoord)/vec2(512.,256.));
              float border=1.-smoothstep(27.,31.,max(abs(printCoord.x),abs(printCoord.y)));
              float embroidery=.88+.058*crease+.064*weave*(1.-smoothstep(.0004,.0016,edge));
              diffuseColor.rgb=diffuseColor.rgb*vec3(.42,.39,.37)*(1.-badge.a*border)
                +badge.rgb*(border*.68*embroidery);
            #else
              // Three reflective flashes on the padded back, matching the halo.
              if(abs(v-0.008)<0.012 && abs(u+0.5*(v-0.008))<0.015) {
                float flash=cos(628.319*(u+0.5*(v-0.008)));
                diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.93,0.94,0.95),smoothstep(-0.36,0.12,flash));
              }
            #endif
            float ribs=sin(800.0*arch);
            diffuseColor.rgb*=1.0+0.21*ribs*smoothstep(0.028,0.034,arch);
          }
        ` : `
          // The footwell is recessed behind the instrument binnacle.
          float light=smoothstep(0.27,0.52,cloth.y);
          diffuseColor.rgb*=0.19+0.81*light;
          // Quilted fire suit with inset side tape and overlock seams.
          float across=abs(cloth.z);
          float tape=abs(across-0.147-0.057*smoothstep(0.41,0.49,cloth.y)+0.006*sin(12.0*cloth.x));
          float hem=abs(tape-0.013);
          float seam=1.0-smoothstep(0.001,0.002+edge,hem);
          float quilt=abs(sin(53.0*(cloth.x+0.55*across))*sin(53.0*(cloth.x-0.55*across)));
          diffuseColor.rgb*=0.48+0.52*smoothstep(0.0,0.15,quilt);
          diffuseColor.rgb*=0.9+0.24*crease;
          diffuseColor.rgb=mix(vec3(0.012,0.014,0.019),diffuseColor.rgb,smoothstep(0.012,0.015,tape));
          diffuseColor.rgb+=vec3(0.22)*seam;
          diffuseColor.rgb+=vec3(0.14)*(0.55+0.45*sin(1080.0*cloth.x))*
            (1.0-smoothstep(0.0003,0.0015+edge,abs(hem-0.004)));
          diffuseColor.rgb*=0.42+0.58*smoothstep(0.37,0.53,cloth.y);
        `}`);
  };
  // The variants use different bind weights and stitching.
  material.customProgramCacheKey=()=>glove?"driver-glove":"driver-suit";
}

export function instruments(m,patches=null,design) {
  m.fascia=null;
  m.wheelBadge=!!patches;
  m.loadingScreen=null;
  const low=mirrorHeight(design,.723);
  const span=mirrorHeight(design,.7858)-low;
  m.mirrorFeed={image:{value:null},ready:{value:false},height:mirrorHeight(design,.754),
    glassRange:{value:new THREE.Vector2(low,span)}};
  m.mats.mirrors=glass(m.mirrorFeed);
  m.gauges={value:new THREE.Vector4()};
  m.pedals={value:new THREE.Vector2()};
  m.mats.screen=display(m.gauges,m.pedals);
  m.mats.leds=shiftLights(m.gauges);
  m.mats.gloves=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.78});
  fabric(m.mats.suit,m.sw,false);
  fabric(m.mats.gloves,m.sw,true,patches);
}

// The mid-detail model batches its fixed steering wheel into the body
// and omits the LCD. Fit one shared quad in that recess while the moving
// rig streams in, using the same live data and shader as the full wheel.
let lcdFace;
export function updateDashboard(m,car) {
  const waiting=m.lod===1 && m.hideHelmet;
  if(waiting && !m.loadingScreen) {
    lcdFace??=new THREE.PlaneGeometry(0.096,0.056).rotateY(-Math.PI/2)
      .translate(-0.021,0.0255,0).rotateZ(-Math.PI/9);
    m.loadingScreen=new THREE.Mesh(lcdFace,m.mats.screen);
    m.loadingScreen.position.copy(m.sw.position);
    m.body.add(m.loadingScreen);
  }
  if(m.loadingScreen) m.loadingScreen.visible=waiting;
  if(m.lod===0 && !m.fascia) {
    for(const mesh of m.lodMeshes[0]) {
      if(mesh.material===m.mats.gloves) mesh.geometry=drivingGloves(m.sw.position);
    }
    const slot=m.exhibition==="Red Bull" ? 2 : m.wheelBadge ? 1 : 0;
    fascia[slot]??=wheelPrint(slot);
    m.fascia=fascia[slot].clone();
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
    shader.uniforms.glassRange=feed.glassRange;
    shader.vertexShader="varying vec3 glassUV; uniform vec2 glassRange;\n"+shader.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        float side=sign(position.z);
        glassUV=vec3(0.5-(position.z-${(0.55+mirrorOut).toFixed(4)}*side)/0.149,(position.y-glassRange.x)/glassRange.y,side);`);
    shader.fragmentShader="varying vec3 glassUV; uniform bool hasRear; uniform sampler2D rearImage;\n"+shader.fragmentShader
      .replace("#include <opaque_fragment>",`
        if(hasRear) {
          // A shallow convex lens compresses the outer field and the
          // ferrule shades its rounded corners. Stay inside this eye.
          vec2 offset=glassUV.xy-0.5;
          vec2 radius=offset*vec2(1.0,0.43);
          vec2 q=clamp(0.5+offset*(0.925+0.34*dot(radius,radius)),vec2(0.006,0.012),vec2(0.994,0.988));
          vec2 uv=vec2((q.x+step(0.0,glassUV.z))*0.5,q.y);
          vec3 reflection=texture2D(rearImage,uv).rgb;
          vec2 edge=abs(radius)-vec2(0.429,0.142);
          float dist=min(max(edge.x,edge.y),0.0)+length(max(edge,0.0))-0.060;
          float aa=max(0.006,fwidth(dist));
          float bevel=smoothstep(-aa-0.023,0.002,dist)*(1.0-smoothstep(0.0,aa,dist));
          vec3 glass=reflection*vec3(0.61,0.68,0.71)+outgoingLight*(0.041+0.10*bevel);
          outgoingLight=mix(glass,vec3(0.009,0.011,0.013),smoothstep(-aa,aa,dist));
        }
        #include <opaque_fragment>`);
  };
  return mirror;
}

export function mirrors(balanced=false,low=false) {
  const width=low ? 120 : balanced ? 168 : 240, height=width*5/12;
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
    const both=bound!==feed || dt>(low ? 0.16 : balanced ? 0.085 : 0.024);
    const interval=low ? 1/24 : balanced ? 1/34 : 1/68;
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
        camera.position.set(0.429,feed.height,(0.55+mirrorOut)*side).applyMatrix4(body);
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
