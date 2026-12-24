// Surface detail in the same car coordinates as uploaded liveries.
import * as THREE from "three";
import { lightProbe, nearbyGLSL, coatReflection } from "./local-light.js";
export { bakeHorizon, locateProbe, reflectionFrame } from "./local-light.js";
import { bodySurface, detailPanel, layer, tyreCasing, tyreMaterial, updateWear } from "./wear.js";
import { LIV, prepTexture } from "./livery.js";
import { bodyDesign, bodyGeometry } from "./bodywork.js";
import { aeroSurface, fitAero } from "./aero.js";
import { instrumentPod } from "./rollhoop.js";
import { instruments, updateDashboard } from "./cockpit.js";
import { applyRide, supportBody } from "./ride.js";
export { onCar, mountedView } from "./rollhoop.js";
export { mirrors } from "./cockpit.js";

// Keep one high-resolution sheet per team. Driver numbers come from the
// separate helmet print, so team-mates can share the full mip chain.
const teamSheets = new Map();
export function raceTrim(car, mobile) {
  const name = String(car.owner || car.name || "PITWALL").split("#")[0].toUpperCase().slice(0,15);
  const color = car.color || "#888888";
  const key = JSON.stringify([name,color,mobile]);
  let entry = teamSheets.get(key);
  if (!entry) {
    const texture = paintTeam(name,color,mobile ? 768 : 2048);
    entry = { texture, users:0 };
    teamSheets.set(key,entry);
    texture.userData.release = () => {
      if (--entry.users === 0) {
        teamSheets.delete(key);
        texture.dispose();
      }
    };
  }
  entry.users++;
  return entry.texture;
}

function paintTeam(name,color,size) {
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=size;
  const ctx=canvas.getContext("2d");
  ctx.scale(size/LIV.size,size/LIV.size);
  ctx.lineJoin="round";
  const ink="#090f1c", white="#faf9f2", alloy="#b0b6b8", signal="#ffc525";
  const seed=Array.from(name).reduce((hash,c)=>Math.imul(hash^c.charCodeAt(0),16777619)>>>0,2166136261);
  const style=seed%5;
  const partner=["VECTOR","APEX","NOVA","ORBIT","HELIX"][(seed>>>8)%5];
  const paint=new THREE.Color(color);
  const dark="#"+paint.clone().multiplyScalar(0.14).lerp(new THREE.Color(ink),0.32).getHexString();
  const line=["#8cfff1",signal,"#ff7657","#ceff43",white,"#87cbff"][(seed>>>16)%6];
  function label(text,x,y,h,w,color=white,border=0,angle=0) {
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(angle);
    ctx.font='italic 900 '+h+'px "Arial Black", Arial, sans-serif';
    ctx.textAlign="center";
    ctx.textBaseline="middle";
    ctx.scale(Math.min(w/ctx.measureText(text).width,1.46),1);
    if(border) {
      ctx.lineWidth=border;
      ctx.strokeStyle=ink;
      ctx.strokeText(text,0,0);
    }
    ctx.fillStyle=color;
    ctx.fillText(text,0,0);
    ctx.restore();
  }
  function panel(color,points) {
    ctx.fillStyle=color;
    ctx.beginPath();
    for (const [x,y] of points) ctx.lineTo(x,y);
    ctx.closePath();
    ctx.fill();
  }
  function bars(x,y,w,h,color) {
    ctx.save();
    ctx.transform(1,0,-0.34,1,x,y);
    ctx.fillStyle=color;
    for(let i=-1;i<=1;i++) ctx.fillRect(i*w*1.56,-h/2,w,h);
    ctx.restore();
  }
  for(const side of [1,-1]) {
    ctx.save();
    const row=side===1 ? LIV.right : LIV.left;
    ctx.translate(LIV.ox + LIV.sc*(side===1 ? -LIV.x0 : LIV.x1),row+LIV.sc*LIV.y1);
    ctx.save();
    ctx.scale(side,1);
    // Carry the team colour across the engine cover, leaving the
    // model's carbon mask, suspension and floor exposed.
    const finish=ctx.createLinearGradient(-324,-110,132,-28);
    finish.addColorStop(0,dark);
    finish.addColorStop(0.64,color);
    finish.addColorStop(1,color);
    panel(finish,[[-360,-210],[10,-210],[98,-58],[-300,-25]]);
    if(style===0) {
      // Split chevron with an offset keyline.
      panel(white,[[-340,-81],[-128,-158],[97,-43],[-130,-128]]);
      panel(dark,[[-219,-58],[-128,-130],[86,-48],[-5,-26]]);
    } else if(style===1) {
      // Swept shoulder with a set of progressively shorter streaks.
      for(let i=0;i<6;i++) {
        const y=-180+15*i;
        panel(i===0?line:ink,[[-320,y+41],[-55-i*13,y],[-75-i*13,y+10],[-320,y+55]]);
      }
    } else if(style===2) {
      panel(white,[[-255,-80],[-178,-197],[-96,-197],[-151,-97],[-220,-34]]);
      panel(ink,[[-150,-94],[-93,-197],[-59,-197],[-114,-105]]);
    } else if(style===3) {
      ctx.fillStyle=dark;
      ctx.beginPath(); ctx.moveTo(-330,-22); ctx.bezierCurveTo(-235,-190,-69,-180,102,-47);
      ctx.closePath(); ctx.fill();
      ctx.strokeStyle=line; ctx.lineWidth=4; ctx.stroke();
    } else {
      // Staggered lozenges taper into the intake.
      for(let i=0;i<12;i++) for(let j=0;j<5;j++) {
        const x=-303+i*18+j*9, y=-161+j*15, r=10-i*0.67;
        panel(j===1?line:ink,[[x-r,y],[x+3,y-r*0.77],[x+r,y],[x-3,y+r*0.77]]);
      }
    }
    panel(ink,[[-167,-80],[8,-109],[47,-65],[-135,-47]]);
    panel(line,[[-173,-81],[8,-111],[-8,-105],[-155,-81]]);
    panel(dark,[[-500,-193],[-396,-193],[-392,-74],[-500,-69]]);
    for(let j=0;j<=style;j++) {
      const x=-483+9*j;
      panel(line,[[x,-124],[x+6,-124],[x+29,-70],[x+23,-70]]);
    }
    panel(ink,[[135,-108],[173,-108],[238,-37],[198,-37]]);
    panel(line,[[176,-108],[185,-108],[249,-37],[241,-37]]);
    panel(ink,[[-350,-81],[-232,-62],[-119,-53],[78,-62],[218,-28],[-350,0]]);
    panel(line,[[-350,-84],[-218,-62],[-103,-51],[-210,-57]]);
    panel(line,[[-279,-101],[-169,-123],[-84,-169],[-106,-150],[-171,-120]]);
    panel(ink,[[-500,-197],[-398,-197],[-398,-144],[-489,-165]]);
    bars(-455,-88,2.9,12,line);
    bars(-75,-134,2.2,11,line);
    bars(119,-58,2.2,7,white);
    bars(383,-26,3,8,white);
    // Seams are interrupted where panels meet. Add countersunk fixings
    // along the nose join, engine cover and removable sidepod skins.
    ctx.strokeStyle="rgba(8,10,16,.73)";
    ctx.lineWidth=0.9;
    for (const [x,y,u,v] of [[-259,-106,-235,-58],[-171,-67,-158,-34],
      [-57,-151,-85,-106],[42,-110,31,-62],[160,-112,168,-48],[315,-83,328,-41]]) {
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(u,v);ctx.stroke();
      for(let i=1;i<=3;i++) {
        const a=x+(u-x)*i/4, b=y+(v-y)*i/4;
        ctx.fillStyle=ink;
        ctx.beginPath();ctx.arc(a,b,1.39,0,Math.PI*2);ctx.fill();
        ctx.fillStyle=alloy;ctx.fillRect(a-0.68,b-0.82,1.16,1.01);
      }
    }
    // Inspection stickers and the electrical cut-off triangle.
    ctx.fillStyle=signal;ctx.fillRect(78,-89,11,8);
    ctx.fillStyle=ink;ctx.fillRect(79,-86,9,2);
    panel(white,[[84,-109],[77,-96],[92,-96]]);
    panel("#1455b0",[[84,-107],[78.5,-97],[90.5,-97]]);
    panel(signal,[[85,-106],[81,-101],[84,-101],[83,-97],[88,-103],[85,-103]]);
    ctx.restore();
    label(partner,-209*side,-91,12.5,59,white,0.85,-0.215*side);
    label(name,-60*side,-78,30,150,white,1.8,-0.142*side);
    label("PITWALL",-45*side,-47,10.5,67,white);
    label("RACING",13*side,-48,7.5,36,alloy);
    label("NOVA",124*side,-78,15,58,white,0.9);
    label("MOTORSPORT",128*side,-66,6.5,48);
    label("VECTOR",403*side,-26,8,31);
    label("PW", -449*side,-148,23,46);
    label(partner,-449*side,-130,9,45,line);
    ctx.restore();
  }
  ctx.translate(LIV.ox-LIV.x0*LIV.sc,LIV.top-LIV.z0*LIV.sc);
  for (const side of [-1,1]) {
    ctx.save();
    ctx.scale(1,side);
    // Match the side pattern where the roll hoop meets the shoulder.
    const offset=style*12;
    panel(dark,[[-365,0],[-250+offset,0],[-89,81],[-66,135],[-350,157]]);
    panel(line,[[-256+offset,0],[-245+offset,0],[-82,81],[-62,132],[-97,81]]);
    panel(ink,[[-64,77],[30,72],[52,115],[-73,124]]);
    panel(style===2?white:line,[[78,2],[238,15],[405,10],[381,15],[226,22],[90,9]]);
    panel(ink,[[123,2],[298,6],[443,2],[385,8],[271,12]]);
    panel(ink,[[-508,0],[-433,0],[-401,119],[-505,121]]);
    panel(line,[[-459,0],[-452,0],[-423,119],[-434,119]]);
    // The inner sill moves inboard towards the front of the cockpit.
    // Keep the print on the top of the laminate and the isolators clear.
    panel(ink,[[-46,44],[57,44],[96,18],[118,18],[133,24],[94,54],[29,68],[-56,64]]);
    panel(line,[[-53,65],[22,68],[70,59],[97,50],[66,63],[11,71]]);
    panel(alloy,[[6,45],[62,42],[90,24],[65,46],[24,47]]);
    panel(ink,[[98,19],[106,17],[118,26],[113,55],[98,50]]);
    panel(ink,[[57,80],[86,84],[92,135],[62,139]]);
    panel(line,[[68,90],[72,90],[73,117],[70,127]]);
    panel(ink,[[-273,113],[-153,126],[-70,124],[67,125],[17,149],[-236,157]]);
    panel(line,[[-159,129],[-15,127],[49,125],[-9,132]]);
    panel(ink,[[102,54],[237,36],[339,21],[375,28],[210,47]]);
    panel(line,[[153,49],[254,33],[323,25],[183,47]]);
    panel(ink,[[354,55],[444,58],[460,174],[372,196],[383,153]]);
    panel(color,[[394,63],[439,66],[449,165],[402,172]]);
    for(let j=0;j<=style;j++) {
      const x=360+j*6;
      panel(line,[[x,188],[x+18,65],[x+21,65],[x+4,188]]);
    }
    // Black margins around the real louvres avoid the look of a sticker
    // running over a hole in the surface.
    ctx.fillStyle=ink;ctx.fillRect(-149,89,68,32);
    ctx.restore();
    label(partner,107,side*33,9.5,24,white,0,Math.PI/2);
    label(name,44,side*56,8.4,36,white,0.4,side<0 ? 0 : Math.PI);
    label("PITWALL",-9,side*103,19,95,white,1.3,side<0 ? Math.PI : 0);
    label("NOVA",-192,side*104,15,60,white,1.05,side<0 ? Math.PI : 0);
  }
  ctx.rotate(-Math.PI/2);
  label("PITWALL",0,360,9,36,white,0.8);
  label("NOVA",0,212,15,54,white,1);
  label(partner,0,163,12,59,white,1);
  bars(0,324,3.7,15,line);
  for (const side of [-1,1]) {
    label(partner,side*124,421,20,99,white);
    bars(side*85,-448,3.5,17,line);
  }
  return prepTexture(new THREE.CanvasTexture(canvas));
}

// One print sheet per rig. The two strips at the top wrap around the
// halo and DRS flap. The bottom holds the driver's helmet and safety marks.
function chassisPrint(car, mobile) {
  const canvas=document.createElement("canvas");
  const scale=mobile ? 1 : 2;
  canvas.width=512*scale;
  canvas.height=256*scale;
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  const team=String(car.owner || car.name || "NOVA").split("#")[0].toUpperCase().slice(0,15);
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  ctx.lineJoin="round";
  ctx.lineWidth=5;
  ctx.strokeStyle="#11131a";
  for (const [y,text] of [[32,"PITWALL"],[96,team]]) {
    ctx.save();
    ctx.translate(256,y);
    ctx.font='italic 900 52px Arial, sans-serif';
    ctx.scale(Math.min(1.65,358/ctx.measureText(text).width),1);
    ctx.strokeText(text,0,2);
    ctx.fillStyle="#f0f0eb";
    ctx.fillText(text,0,2);
    ctx.restore();
    ctx.fillStyle=car.color || "#ffca33";
    for (const x of [24,454]) {
      ctx.save();
      ctx.translate(x,y);
      ctx.transform(1,0,-0.32,1,0,0);
      for(let i=0;i<3;i++) ctx.fillRect(i*12,-16,8,32);
      ctx.restore();
    }
  }
  const number=String(car.num ?? car.id ?? 1);
  const hiVis=(car.num & 1) ? "#edfe38" : "#eff6fc";
  ctx.font="italic 1000 94px Arial, sans-serif";
  ctx.strokeStyle="#11131a";
  ctx.lineWidth=14;
  ctx.strokeText(number,112,188,142);
  ctx.fillStyle=hiVis;
  ctx.fillText(number,112,188,142);
  ctx.font="italic 900 19px Arial, sans-serif";
  ctx.lineWidth=6;
  ctx.strokeText(team,112,239,156);
  ctx.fillStyle="#ffffff";
  ctx.fillText(team,112,239,156);
  // Emergency switch and isolation labels sit on the cockpit shoulder.
  ctx.fillStyle="#fbf9ef";
  ctx.beginPath(); ctx.arc(299,192,44,0,2*Math.PI); ctx.fill();
  ctx.lineWidth=7; ctx.strokeStyle="#dc1430"; ctx.stroke();
  ctx.font="bold 72px Arial, sans-serif";
  ctx.fillStyle="#d6122b"; ctx.fillText("E",299,196);
  ctx.beginPath(); ctx.moveTo(415,143); ctx.lineTo(360,235); ctx.lineTo(470,235); ctx.closePath();
  ctx.fillStyle="#ffdf11"; ctx.fill(); ctx.strokeStyle="#13151c"; ctx.stroke();
  ctx.beginPath(); ctx.moveTo(418,164); ctx.lineTo(397,200); ctx.lineTo(416,197);
  ctx.lineTo(408,222); ctx.lineTo(433,185); ctx.lineTo(416,186); ctx.closePath();
  ctx.fillStyle="#15161c"; ctx.fill();
  return prepTexture(new THREE.CanvasTexture(canvas));
}

// Build the droplet profile in millimetres, then differentiate it in the
// screen-space tangent frame. Fade subpixel features to roughness instead of
// allowing them to sparkle across the whole car on long lenses.
function weatherPaint(shader, noise, lights, wear, print, probe) {
  bodySurface(shader,wear,print);
  Object.assign(shader.uniforms,lights,probe);
  shader.fragmentShader = noise + `
    ${probe ? nearbyGLSL : ""}
    uniform vec4 bankCenter[8];
    uniform vec2 bankAxis[8];
    // Trace the wet coat's reflection against the actual rectangular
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
    .replace("#include <lights_physical_fragment>", `
      // Pigments sit in a dielectric binder. Preserve the dark weave
      // under the resin without turning painted panels into metal.
      metalnessFactor = mix(mix(0.032,0.12,carbon)*(1.0-dirt),0.81,fitting);
      roughnessFactor = clamp(roughnessFactor+0.238-0.072*carbon+0.17*dirt
        -0.13*paintWet+0.165*(streaks-0.5)+0.13*(layup-0.5)+0.21*gap-0.24*fitting,0.24,0.87);
      #include <lights_physical_fragment>
    `)
    .replace("#include <lights_fragment_begin>", `
      vec3 dxP = dFdx(-vViewPosition), dyP = dFdy(-vViewPosition);
      vec3 du = cross(dyP,clearcoatNormal), dv = cross(clearcoatNormal,dxP);
      float jac = dot(dxP,du);
      vec3 slope = sign(jac)*(dFdx(relief)*du+dFdy(relief)*dv)/max(abs(jac),1e-10);
      slope=clamp(slope,vec3(-0.26),vec3(0.26));
      clearcoatNormal = normalize(clearcoatNormal-slope);
      normal = normalize(normal-slope*0.64);
      material.clearcoatRoughness = clamp(0.166-0.065*carbon+0.11*streaks+0.25*dirt+0.113*layup
        -0.185*paintWet-0.058*film*bead,0.12,0.65);
      material.clearcoat = (0.21+0.31*carbon+0.13*layup+0.28*paintWet)*(1.0-0.79*dirt)*(1.0-gap);
      #include <lights_fragment_begin>
    `)
    .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      vec3 viewRay = -normalize(vViewPosition);
      vec3 mirrorDir = reflect(viewRay,clearcoatNormal)*mat3(viewMatrix);
      vec3 worldPoint = cameraPosition - vViewPosition*mat3(viewMatrix);
      float spread = max(0.6*material.clearcoatRoughness*material.clearcoatRoughness,
        min(0.13,0.36*length(fwidth(mirrorDir))));
      float bank = bankCenter[0].w>0.0 ? panelReflection(worldPoint,mirrorDir,spread) : 0.0;
      float fresnel = 0.04+0.96*pow(1.0-clamp(-dot(viewRay,clearcoatNormal),0.0,1.0),5.0);
      ${probe ? coatReflection : ""}
      clearcoatSpecularDirect += vec3(12.0,12.6,13.1)*bank*fresnel;
    `);
}

export function suspension(m, car, dt, exposure) {
  updateWear(m,car,dt,exposure);
  updateDashboard(m,car);
  m.pod.visible = !m.xrayK;
  if (m.fittings) {
    for(const bit of m.fittings) bit.visible=m.nearAero && !m.xrayK && m.lod<2;
    const pressure=m.load.value.x;
    if (m.lod>=0 && m.lod<2) {
      m.fittings[0].morphTargetInfluences[0]=pressure;
      for(const piece of m.lodMeshes[m.lod]) if(piece.morphTargetInfluences)
        piece.morphTargetInfluences[0]=pressure;
    }
  }
  // Look into the bend, then ease back to centre as the driver unwinds
  // the wheel. Pitch with braking independently of the sprung camera.
  if (m.lod===0) {
    const a=1-Math.exp(-dt*8);
    const head=m.head.rotation;
    const turn=Math.tanh((car.str || 0)*4.2);
    head.y+=(turn*0.24-head.y)*a;
    head.x+=(-turn*0.078-head.x)*a;
    head.z+=(-0.043*(car.brk || 0)+0.009*(car.thr || 0)-head.z)*a;
  }
  for (const cover of m.covers) cover.visible = m.lod < 2 && !m.xrayK;
  applyRide(m, car, dt);
  if(m.lod===2) {
    // The distant mesh includes its wheels. Keep their contact with the
    // road instead of pitching the entire car about its centre.
    m.body.rotation.set(0,0,0);
    m.body.position.y=0;
  } else supportBody(m.body);
}

function helmet({ helmet, pal }, wet, speed, time, print, stint) {
  helmet.color.copy(pal.primary).multiplyScalar(0.65);
  helmet.metalness = 0.08;
  helmet.roughness = 0.44;
  helmet.clearcoat = 0.34;
  helmet.clearcoatRoughness = 0.22;
  helmet.onBeforeCompile = shader => {
    shader.uniforms.trim = {value:pal.secondary};
    shader.uniforms.racePrint = {value:print};
    shader.uniforms.headSeed = {value:stint.value.w};
    shader.vertexShader = "varying vec3 shell;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n shell=position;");
    shader.fragmentShader = "uniform vec3 trim; uniform sampler2D racePrint; uniform float headSeed; varying vec3 shell;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float rim = shell.y-0.71+0.024*cos(shell.x*20.0);
        float line = abs(shell.z)+0.017*sin((12.0+6.0*headSeed)*shell.x+shell.y*24.0+headSeed*4.0);
        float stripe = 1.0-smoothstep(0.022,0.024,abs(line-0.056));
        diffuseColor.rgb = mix(diffuseColor.rgb,trim,stripe);
        float bar = 1.0-smoothstep(0.011,0.014,abs(rim-0.018));
        float chevron = 1.0-smoothstep(0.004,0.006,abs(line-0.093-0.018*sin(shell.x*28.0)));
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.75),max(chevron,bar));
        float piping = 1.0-smoothstep(0.002,0.003,abs(abs(line-0.056)-0.023));
        vec3 dark=vec3(0.012,0.014,0.018);
        diffuseColor.rgb = mix(diffuseColor.rgb,dark,piping);
        float blade=abs(abs(shell.z)-0.072+0.022*cos(38.0*shell.x+headSeed*6.0));
        float details=1.0-smoothstep(0.001,0.005,length(fwidth(shell)));
        diffuseColor.rgb=mix(diffuseColor.rgb,dark,details*(1.0-smoothstep(0.003,0.005,blade)));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.83),details*(1.0-smoothstep(0.0003,0.0014,abs(blade-0.006))));
        vec2 crown=vec2(shell.z,-shell.x-0.085);
        vec2 mark=vec2(112.0,192.0)+crown*vec2(1440.0,1160.0);
        vec4 ink=texture2D(racePrint,mark/vec2(512.0,256.0));
        if (abs(crown.x)<0.077 && abs(crown.y)<0.054 && shell.y>0.816)
          diffuseColor.rgb=diffuseColor.rgb*(1.0-ink.a)+ink.rgb;
        vec2 intake=vec2(abs(shell.z)-0.039,shell.x+0.023);
        float vent=length(intake*vec2(2.5,1.0));
        if (shell.y>0.806) {
          diffuseColor.rgb=mix(diffuseColor.rgb,dark,1.0-smoothstep(0.011,0.014,vent));
          diffuseColor.rgb+=vec3(0.21)*details*(1.0-smoothstep(0.0,0.0016,abs(vent-0.014)));
        }`);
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

// The visibility bake stores the sky contribution at each original vertex
// before the NOVA loader merges draw calls. Reject stale meshes as a whole.
export function visibilityData(buffer) {
  const view = new DataView(buffer);
  let cursor = 0;
  function read() {
    const value = view.getUint32(cursor,true);
    cursor += 4;
    return value;
  }
  const levels = [];
  for (let i=0; i<3; i++) {
    const count = read();
    if (!count || count>2048) throw new Error("Invalid visibility mesh count");
    const sizes = Array.from({length:count},read);
    levels.push(sizes.map(n=>{
      const slice = new Uint8Array(buffer,cursor,n);
      cursor += n;
      return slice;
    }));
  }
  if (cursor !== buffer.byteLength) throw new Error("Invalid visibility data size");
  return {
    apply(root,lod) {
      const meshes = [], data = levels[lod];
      root.traverse(o=>{ if (o.isMesh) meshes.push(o.geometry); });
      if (meshes.length !== data.length || meshes.some((g,i)=>g.attributes.position.count!==data[i].length)) return;
      meshes.forEach((g,i)=>g.setAttribute("skyAccess", new THREE.BufferAttribute(data[i],1,true)));
    },
  };
}

export async function loadVisibility() {
  try {
    const r = await fetch("/assets/car_nova_visibility.bin");
    if (!r.ok) throw new Error(r.statusText);
    return visibilityData(await r.arrayBuffer());
  } catch (e) {
    console.warn("NOVA visibility unavailable",e);
    return null;
  }
}

const shaded = new WeakSet();
export function shade(material) {
  if (shaded.has(material)) return material;
  shaded.add(material);
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => "night-visibility-"+key;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this,shader,renderer);
    shader.vertexShader = "attribute float skyAccess; varying float visibility;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n visibility=skyAccess;");
    shader.fragmentShader = "varying float visibility;\n"+shader.fragmentShader
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>
        float access = clamp(visibility*1.24,0.0,1.0);
        float keyVisibility = mix(0.41,1.0,smoothstep(0.0,0.66,access));
        reflectedLight.directDiffuse *= keyVisibility;
        reflectedLight.directSpecular *= keyVisibility;
        // The sky bake excludes light bounced back up by the road and
        // neighbouring panels. Keep some warm fill in those recesses.
        reflectedLight.indirectDiffuse *= mix(vec3(0.245,0.225,0.21),vec3(1.0),access);
        reflectedLight.indirectSpecular *= 0.135+0.865*access*access;
        #ifdef USE_CLEARCOAT
          clearcoatSpecularIndirect *= 0.1+0.9*access;
          clearcoatSpecularDirect *= keyVisibility;
        #endif`);
  };
  return material;
}

// A recessed, turned carbon disc follows the existing spin and steering
// pivots. The outer lip sits just inside the tyre bead on each axle.
let discProfile;
function wheelDisc(m,wet) {
  // Inside out: centre lock, machined collar, recessed fasteners, carbon
  // fairing, outlet annulus and exposed rim. Keep all in one draw per wheel.
  const profile = [[0.015,-0.008],[0.019,0.011],[0.022,0.013],[0.031,0.013],[0.033,0.011],
    [0.034,-0.003],[0.039,-0.003],[0.042,0.006],[0.047,0.008],[0.052,0.007],
    [0.055,0.003],[0.065,0.003],[0.068,0.001],[0.134,0.004],[0.187,0.004],
    [0.19,0.003],[0.193,-0.001],[0.203,-0.001],[0.206,0.004],
    [0.211,0.004],[0.214,-0.003],[0.220,-0.003],[0.223,0.002],[0.227,0.002],[0.231,-0.004]];
  discProfile ??= new THREE.LatheGeometry(profile.reverse().map(([r,d])=>new THREE.Vector2(r,d)),72).rotateX(Math.PI/2);
  const material = m.mats.cover = new THREE.MeshStandardMaterial({ color:0x333335, metalness:0.29, roughness:0.54 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{rotationBlur:m.tyreMotion,discWet:wet,stint:m.stint});
    shader.vertexShader = "varying vec2 hub;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\n hub=position.xy;");
    shader.fragmentShader = `
      uniform float rotationBlur,discWet;
      uniform vec4 stint;
      varying vec2 hub;
    `+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float r = length(hub);
        float a = atan(hub.y,hub.x);
        float px = max(0.0001,fwidth(r));
        float spinning = smoothstep(0.02,0.45,rotationBlur);
        float lip = smoothstep(0.219,0.223,r);
        float lock = 1.0-smoothstep(0.031,0.034,r);
        float machined = lip+lock+0.55*(1.0-smoothstep(0.002,0.004,abs(r-0.047)));
        float lathe = sin(r*1470.0)*(1.0-smoothstep(0.0008,0.004,px));
        float weave = sin((hub.x-hub.y)*980.0)*sin((hub.x+hub.y)*980.0);
        float dust = 0.5+0.5*sin(r*238.0+1.5*sin(41.0*r+stint.w));
        float rotor = mix(sin(6.0*a+stint.w),0.0,spinning);
        float slots = smoothstep(0.18,0.52,cos(44.0*a+19.0*r));
        float outlet = (1.0-smoothstep(0.004,0.006+px,abs(r-0.198)))*mix(0.38+0.62*slots,0.61,spinning);
        vec2 bolt = vec2(fract(1.27324*a+0.5)-0.5,r-0.060)*vec2(0.047,1.0);
        float recess = 1.0-smoothstep(0.002,0.004+px,length(bolt));
        float spline = mix(smoothstep(0.0,0.7,cos(a*18.0)),0.38,spinning);
        float detail = (1.0-spinning)*(1.0-smoothstep(0.001,0.006,px));
        float finish = 0.64+0.14*lathe+0.20*weave*detail+0.16*rotor+0.32*stint.x*dust;
        // The circumferential rubbing bands survive a fast shutter.
        float lipShade=smoothstep(0.058,0.093,r)*(1.0-smoothstep(0.163,0.195,r));
        float vents=1.0-smoothstep(0.006,0.012+px,abs(r-0.079));
        float ports=mix(smoothstep(-0.26,0.53,cos(a*18.0+r*44.0)),0.455,spinning);
        float slot=1.0-0.94*vents*ports;
        diffuseColor.rgb *= finish*(1.0-0.91*outlet)*(1.0-0.8*recess*detail)
          *slot*(0.48+0.68*lipShade);
        diffuseColor.rgb += vec3(0.041,0.031,0.018)*lipShade*dust*stint.x;
        diffuseColor.rgb += vec3(0.28,0.27,0.24)*machined*(1.0+0.16*lathe)*(1.0-0.8*lock*spline);
        diffuseColor.rgb += vec3(0.16,0.14,0.11)*recess*detail*(1.0-smoothstep(0.0014,0.0024,length(bolt)));
      `)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(0.43+0.10*dust+0.19*outlet+0.24*vents*ports-0.18*machined-0.12*discWet,0.23,0.87);
      `)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(0.19,0.79,machined);
      `);
  };
  return new THREE.Mesh(discProfile,material);
}
// Direct lighting in Photo and Hyper does not use the night stadium.
const unlitPanels = {
  bankCenter: {value:Array.from({length:8},()=>new THREE.Vector4())},
  bankAxis: {value:Array.from({length:8},()=>new THREE.Vector2())},
};

export function detailRig(m, car, wet, noise, lights, hyper, time, mobile) {
  const mats = m.mats;
  const design=bodyDesign(car);
  m.shape=lights ? (geo,name,lod)=>aeroSurface(geo,name,design,lod) : geo=>bodyGeometry(geo,design);
  m.pod=instrumentPod(car,design);
  m.body.add(m.pod);
  if(lights) {
    m.fittings=fitAero(m,design,hyper.receiveShadows);
    hyper.receiveShadows(m.pod);
  }
  instruments(m);
  const seed = Array.from(String(car.id)).reduce((n,ch)=>(31*n+ch.charCodeAt(0))>>>0,17);
  m.stint = {value:new THREE.Vector4(0,0,0,(seed*0.61803398875)%1)};
  m.tyreMotion = {value:0};
  m.load = {value:new THREE.Vector3()};
  m.casing = tyreCasing;
  m.sweep = {value:0};
  m.airSpeed = {value:0};
  m.tread = {value:0};
  mats.slick = tyreMaterial(m,wet);
  mats.livery.envMapIntensity = 0.84;
  m.print=chassisPrint(car,mobile);
  m.print.userData.raceNumbers=!!m.trim;
  m.probe=lights ? lightProbe() : null;
  layer(mats.livery,"satin",shader=>{
    if (!hyper) {
      shader.uniforms.paintWet = wet;
      shader.fragmentShader = "uniform float paintWet;\n"+shader.fragmentShader;
    }
    weatherPaint(shader,noise,lights || unlitPanels,m.stint,m.print,m.probe);
  });
  for (const mat of [mats.paint,mats.accent,mats.white]) detailPanel(mat,m.stint,wet,false);
  mats.detailWing = mat=>detailPanel(mat,m.stint,wet,true,m.trim ? m.print : null);

  if (m.trim) {
    // Keep bright complementary accents small on the default paint job.
    // Custom liveries use the same underlying palette as the garage.
    mats.pal.primary.multiplyScalar(0.78);
    mats.paint.color.copy(mats.pal.primary);
    mats.pal.secondary.setHex(0x191c20);
    mats.accent.color.copy(mats.pal.secondary);
  }
  // The shell, visor and visor strip are independent materials. Rotate
  // their common frame around the neck, leaving the shared geometry alone.
  m.head=new THREE.Group();
  m.head.position.set(-0.085,0.635,0);
  m.parts.head=new THREE.Group();
  m.parts.head.position.copy(m.head.position).negate();
  m.body.add(m.head);
  m.head.add(m.parts.head);
  helmet(m.mats,wet,m.airSpeed,time,m.print,m.stint);
  const cover = wheelDisc(m,wet);
  cover.receiveShadow=true;
  hyper?.receiveShadows(cover);
  m.covers = m.wheels.map(w=>{
    const disc = cover.clone(), side = w.k.endsWith("R") ? 1 : -1;
    disc.position.z = side*(w.front ? 0.159 : 0.205);
    if (side<0) disc.rotation.y = Math.PI;
    w.spin.add(disc);
    return disc;
  });
  // At speed the printed sidewall band blends into the rubber.
  m.mats.stripe.emissiveIntensity = 0;
  m.mats.stripe.onBeforeCompile = shader => {
    shader.uniforms.rotationBlur = m.tyreMotion;
    shader.vertexShader = "varying vec2 sidewall;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n sidewall=position.xy;");
    shader.fragmentShader = "varying vec2 sidewall; uniform float rotationBlur;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float radius = length(sidewall);
        float w = max(0.0015,0.7*fwidth(radius));
        float print = 1.0-smoothstep(0.006-w,0.006+w,abs(radius-0.276));
        diffuseColor.rgb = mix(vec3(0.025),diffuseColor.rgb*(0.64-0.215*rotationBlur),print);
      `);
  };
}
