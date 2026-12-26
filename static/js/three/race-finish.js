// Surface detail in the same car coordinates as uploaded liveries.
import * as THREE from "three";
import { lightProbe, locateWheels, nearbyGLSL, coatReflection } from "./local-light.js";
import { skyField, cloudPhotoGLSL } from "./cycle.js";
export { bakeHorizon, locateProbe, reflectionFrame } from "./local-light.js";
import { bodySurface, detailPanel, layer, tyreCasing, tyreMaterial, updateWear, wheelBands } from "./wear.js";
export { exposeWheels } from "./wear.js";
export { exhibitionReplay } from "./grid-paint.js";
import { LIV, prepTexture } from "./livery.js";
import { drawExhibition, hoopDecals, helmetDecal, exhibitionTeam, exhibitionTrim, exhibitionBands, exhibitionWings } from "./grid-paint.js";
import { bodyDesign, fitBody, noseCrown } from "./bodywork.js";
import { fitSurface, fitAero } from "./aero.js";
import { fairingMaterial } from "./fairings.js";
import { instrumentPod } from "./rollhoop.js";
import { instruments, updateDashboard } from "./cockpit.js";
export { onCar, mountedView } from "./rollhoop.js";
export { mirrors } from "./cockpit.js";
export { loadPanels } from "./wear.js";

// Team-mates share the same vinyl, rear wing lettering and clear finish.
function factoryStyle(car) {
  if(car.exhibition)return car.exhibition;
  const name=String(car.owner || car.name || "PITWALL").split("#")[0].toUpperCase().slice(0,15);
  const team=Array.from(name).reduce((n,c)=>(31*n+c.charCodeAt(0))>>>0,0);
  return {name,style:team%3,scheme:team%5,satin:[0.87,0.42,0.95,0.17,0.56][team%5]};
}

// Only the mesh builder sees this copy. Timing, team identity, the
// Director and the driver's actual roster number stay in the replay.
export function showCar(car,cars) {
  const team=exhibitionTeam(car,cars,new URLSearchParams(location.search));
  if(!team)return car;
  return {...car,exhibition:team,color:team.body,num:team.numbers[car.num-1]};
}

// Paint the template in projection space, in px at the garage template's
// native scale. Keep the sidepod opening (x=47..72) and cooling louvres
// (x=-149..-81 on the top view) free of lettering. Custom skins bypass this.
export function raceTrim(car, scale=1.5) {
  const canvas=document.createElement("canvas");
  canvas.width=canvas.height=LIV.size*scale;
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  if(car.exhibition) {
    drawExhibition(ctx,LIV,car.exhibition,car.num);
    const sheet=prepTexture(new THREE.CanvasTexture(canvas));
    if(scale>=1) sheet.anisotropy=8;
    return sheet;
  }
  const number=String(car.num ?? (car.slot ?? 0)+1);
  const {name,style,scheme}=factoryStyle(car);
  const ink="#0d1219", white="#eceae2", alloy="#b0b6b8", signal="#ffc525";
  const line = [white,signal,"#d7e1e8"][style];
  const paint=new THREE.Color(car.color || "#c61625");
  const flash=paint.r>paint.g*1.6 && paint.r>paint.b
    ? "#ffd43f" : ["#eb3614","#ffcf07","#05dce4"][style];
  const panelInk=["#152e54","#17346b",ink,white,"#131e2c"][scheme];
  // Airbox, sidepod and wing endplates carry separate colour fields.
  // Use the team colour on the broad faces, with a safety colour to
  // mark the outside of a wing seen through spray or traffic.
  const enamel=car.color || "#c61625";
  const tip=[enamel,flash,white,enamel,flash][scheme];
  const badge=style===2 ? "#e93a15" : "#f14b0e";
  const lettering=scheme===3 ? ink : white;
  const partner = ["VECTOR","APEX","NOVA"][style];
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
    // Printed colour separations. Leave the shoulder, airbox, cockpit and
    // nose in team paint, with a darker field under the sidepod wordmark.
    if(scheme===1 || scheme===4) {
      panel(panelInk,[[-287,-99],[-115,-81],[49,-99],[26,-59],[-188,-32],[-281,-46]]);
      panel(flash,[[-246,-75],[-116,-84],[49,-99],[-7,-90],[-145,-78]]);
    } else if(scheme!==2) {
      panel(panelInk,[[-258,-66],[-204,-96],[29,-98],[-8,-59],[-196,-47]]);
      panel(flash,[[-222,-88],[-188,-98],[-27,-99],[-157,-93]]);
    }
    if(scheme!==4) {
      panel(panelInk,[[-299,-123],[-47,-193],[-99,-119],[-237,-88]]);
      panel(flash,[[-281,-118],[-122,-162],[-153,-139],[-203,-113]]);
    }
    // Two separate graphic sweeps follow the diffuser and the airbox.
    panel(ink,[[-350,-81],[-232,-62],[-119,-53],[78,-62],[218,-28],[-350,0]]);
    panel(flash,[[-304,-71],[-185,-60],[-95,-58],[33,-62],[174,-37],[13,-52],[-160,-51]]);
    panel(line,[[-350,-84],[-218,-62],[-103,-51],[-210,-57]]);
    panel(ink,[[-294,-137],[-79,-170],[-159,-122],[-260,-101],[-297,-99]]);
    panel(flash,[[-289,-123],[-181,-129],[-105,-155],[-168,-125],[-277,-111]]);
    panel(line,[[-279,-101],[-169,-123],[-84,-169],[-106,-150],[-171,-120]]);
    // A contrasting supplier mark in the triangular area behind the
    // race number. Leave the cooling inlet and sponsor script clear.
    panel(badge,[[-269,-116],[-208,-144],[-175,-137],[-198,-115],[-246,-106]]);
    panel(white,[[-250,-114],[-211,-136],[-220,-123],[-192,-133],[-207,-120]]);
    if(scheme===0 || scheme===1) {
      panel(flash,[[-131,-97],[8,-106],[34,-99],[-42,-97]]);
      panel(badge,[[97,-72],[164,-77],[150,-57],[121,-56]]);
    }
    panel(ink,[[-500,-197],[-398,-197],[-398,-144],[-489,-165]]);
    panel(tip,[[-500,-198],[-398,-198],[-400,-183],[-456,-175],[-485,-145]]);
    panel(line,[[-487,-140],[-454,-174],[-405,-182],[-451,-170]]);
    panel(enamel,[[337,-39],[430,-36],[446,-4],[382,-7]]);
    panel(tip,[[401,-40],[449,-38],[443,-15],[396,-9],[424,-28]]);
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
    // A two-colour roundel above the sill and partner plates on the
    // removable nose. Mip-filter together with the rest of the vinyl.
    for(const [r,c] of [[19,ink],[17,white],[14,flash],[10,ink]]) {
      ctx.fillStyle=c;
      ctx.beginPath();ctx.arc(-168,-77,r,0,Math.PI*2);ctx.fill();
    }
    bars(-168,-77,2.5,11,white);
    panel(ink,[[166,-85],[245,-73],[234,-55],[161,-62]]);
    bars(182,-71,3.6,13,flash);
    panel(line,[[-292,-94],[-238,-97],[-224,-91],[-282,-86]]);
    ctx.restore();
    label(number,-143*side,-109,32,52,white,2.4,-0.18*side);
    label(partner,-213*side,-94,14.5,66,white,1.25,-0.215*side);
    label(name,-60*side,-78,32,159,lettering,scheme===3 ? 0 : 1.6,-0.09*side);
    label("PITWALL",-45*side,-47,10.5,67,white);
    label("RACING",13*side,-48,7.5,36,alloy);
    label("NOVA",124*side,-78,16,58,white,1.4);
    label("MOTORSPORT",128*side,-66,6.5,48);
    label(partner,213*side,-67,11,39,white,0,0.12*side);
    label("MOTION",-221*side,-72,9,45,white,0.4,-0.14*side);
    label("VECTOR",403*side,-26,8,31);
    label("PW", -474*side,-148,13,30);
    ctx.restore();
  }
  ctx.translate(LIV.ox-LIV.x0*LIV.sc,LIV.top-LIV.z0*LIV.sc);
  for (const side of [-1,1]) {
    ctx.save();
    ctx.scale(1,side);
    if(scheme!==2) {
      panel(panelInk,[[-255,102],[-151,76],[41,81],[64,113],[-9,126],[-207,138]]);
      panel(flash,[[-256,100],[-185,78],[51,80],[16,87],[-158,85]]);
    }
    if(scheme===0 || scheme===4) {
      panel(panelInk,[[123,0],[314,0],[299,21],[155,40]]);
      panel(white,[[138,35],[291,20],[215,32],[140,42]]);
    }
    panel(ink,[[-259,23],[-61,15],[-145,42],[-254,66]]);
    panel(flash,[[-237,34],[-96,20],[-145,30],[-249,51]]);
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
    panel(flash,[[146,43],[284,21],[358,18],[233,34],[135,48]]);
    panel(flash,[[334,16],[441,22],[449,31],[386,26],[343,20]]);
    panel(ink,[[354,55],[444,58],[460,174],[372,196],[383,153]]);
    panel(tip,[[374,197],[390,171],[437,157],[451,194]]);
    panel(enamel,[[341,63],[397,59],[378,86],[368,150]]);
    panel(line,[[386,169],[448,143],[446,149],[394,168]]);
    panel(line,[[372,191],[385,109],[398,57],[381,183]]);
    // Black margins around the real louvres avoid the look of a sticker
    // running over a hole in the surface.
    ctx.fillStyle=ink;ctx.fillRect(-149,89,68,32);
    ctx.restore();
    label(partner,107,side*33,9.5,24,white,0,Math.PI/2);
    label(name,44,side*56,8.4,36,white,0.4,side<0 ? 0 : Math.PI);
    label("PITWALL",-9,side*103,23,109,lettering,scheme===3 ? 0 : 1.3,side<0 ? Math.PI : 0);
    label("NOVA",-192,side*104,17,61,lettering,scheme===3 ? 0 : 1.05,side<0 ? Math.PI : 0);
  }
  ctx.rotate(-Math.PI/2);
  label(number,0,266,53,51,white,2);
  label("NOVA",0,212,15,54,white,1);
  label(partner,0,163,12,59,white,1);
  label("MOTION",0,300,10,41,white,0.8);
  bars(0,324,3.7,15,flash);
  for (const side of [-1,1]) {
    label(partner,side*124,421,20,99,white);
    bars(side*85,-448,3.5,17,line);
  }
  const trim=prepTexture(new THREE.CanvasTexture(canvas));
  if(scale>=1) trim.anisotropy=8;
  return trim;
}

// One print sheet per rig. The two strips at the top wrap around the
// halo and DRS flap. The bottom holds the driver's helmet and safety marks.
function chassisPrint(car,scale) {
  const canvas=document.createElement("canvas");
  canvas.width=512*scale;
  canvas.height=256*scale;
  const ctx=canvas.getContext("2d");
  ctx.scale(scale,scale);
  const {name:team,scheme:plate}=factoryStyle(car);
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  ctx.lineJoin="round";
  ctx.lineWidth=5;
  ctx.strokeStyle="#11131a";
  // DRS ink is applied only by the standard trim shader. A dark field
  // gives the white team name a consistent ground through the flap arc.
  const colour=car.color || "#ffca33";
  // The same lettering wraps around a painted halo. The GP carbon
  // backing belongs to the flap alone, so apply it on the wing mesh.
  if(!car.exhibition) {
    ctx.fillStyle=["#151924","#bd2914",colour,"#eb5410","#0a364c"][plate];
    ctx.fillRect(0,64,512,64);
  }
  for (const [y,text] of [[32,car.exhibition?.halo ?? "PITWALL"],[96,car.exhibition?.wing ?? team]]) {
    ctx.save();
    ctx.translate(256,y);
    if(car.exhibition && y===32) {
      hoopDecals(ctx,car.exhibition);
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="McLaren" && y===96) {
      ctx.fillStyle=car.exhibition.body;ctx.fillRect(-256,-32,512,64);
      ctx.fillStyle=car.exhibition.band;
      ctx.font="bold 39px Arial";
      ctx.scale(1.32,1);
      ctx.fillText(text,0,2,288);
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="Ferrari" && y===96) {
      for(const x of [-134,134]) {
        ctx.fillStyle="#f3f2ee";
        ctx.beginPath(); ctx.ellipse(x,0,36,19,0,0,Math.PI*2);ctx.fill();
        ctx.fillStyle="#1979b8";
        ctx.beginPath(); ctx.ellipse(x,0,34,17,0,0,Math.PI*2);ctx.fill();
        ctx.font="italic 900 30px Arial";
        ctx.fillStyle="#f9f8f1";
        ctx.fillText("hp",x,-2,51);
      }
      ctx.restore();
      continue;
    }
    ctx.font=car.exhibition ? 'bold 39px Arial, sans-serif' : 'italic 900 43px Arial, sans-serif';
    ctx.scale(Math.min(y===96 ? 1.88 : 1.45,356/ctx.measureText(text).width),1);
    ctx.strokeText(text,0,2);
    ctx.fillStyle="#f0f0eb";
    ctx.fillText(text,0,2);
    ctx.restore();
    ctx.fillStyle=y===96 && plate===2 ? "#f5f0ea" : colour;
    if(car.exhibition)continue;
    for (const x of [24,454]) {
      ctx.save();
      ctx.translate(x,y);
      ctx.transform(1,0,-0.32,1,0,0);
      for(let i=0;i<3;i++) ctx.fillRect(i*12,-16,8,32);
      ctx.restore();
    }
  }
  const number=String(car.num ?? car.id ?? 1);
  if(car.exhibition)helmetDecal(ctx,car.exhibition,number);
  else {
    ctx.font="italic 1000 94px Arial, sans-serif";
    ctx.strokeStyle="#11131a";
    ctx.lineWidth=14;
    ctx.strokeText(number,112,188,142);
    ctx.fillStyle=(car.num & 1) ? "#edfe38" : "#eff6fc";
    ctx.fillText(number,112,188,142);
    ctx.font="italic 900 19px Arial, sans-serif";
    ctx.lineWidth=6;
    ctx.strokeText(team,112,239,156);
    ctx.fillStyle="#ffffff";
    ctx.fillText(team,112,239,156);
  }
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
  const tex=prepTexture(new THREE.CanvasTexture(canvas));
  tex.anisotropy=scale>=2 ? 8 : 4;
  return tex;
}

// Build the droplet profile in millimetres, then differentiate it in the
// screen-space tangent frame. Fade subpixel features to roughness instead of
// allowing them to sparkle across the whole car on long lenses.
function weatherPaint(shader, noise, lights, wear, print, probe, satin, hoop) {
  bodySurface(shader,wear,print,hoop);
  Object.assign(shader.uniforms,lights,probe,skyField);
  shader.uniforms.satinFinish={value:satin};
  shader.fragmentShader = noise + cloudPhotoGLSL + `
    uniform float satinFinish;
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
      float satinWeight=satinFinish*(1.0-paintWet)*(1.0-carbon)*(1.0-fitting);
      // A matte film broadens the specular lobe. Keep the diffuse
      // reflectance of the paint itself independent of finish.
      roughnessFactor = clamp(roughnessFactor+0.078+0.15*satinWeight+0.026*carbon+0.16*haloFinish+0.17*dirt
        -0.13*paintWet+0.068*(streaks-0.5)+0.074*(layup-0.5)+0.21*gap-0.24*fitting,0.24,0.87);
      #include <lights_physical_fragment>
    `)
    .replace("#include <lights_fragment_begin>", `
      vec3 dxP = dFdx(-vViewPosition), dyP = dFdy(-vViewPosition);
      vec3 du = cross(dyP,clearcoatNormal), dv = cross(clearcoatNormal,dxP);
      float jac = dot(dxP,du);
      vec3 slope = sign(jac)*((dFdx(relief)+engraved.x)*du+(dFdy(relief)+engraved.y)*dv)/max(abs(jac),1e-10);
      slope=clamp(slope,vec3(-0.13),vec3(0.13));
      clearcoatNormal = normalize(clearcoatNormal-slope);
      normal = normalize(normal-slope*0.64);
      float variance=min(0.10,0.38*dot(fwidth(clearcoatNormal),fwidth(clearcoatNormal)));
      material.clearcoatRoughness = clamp(0.084+0.28*satinWeight+0.102*carbon+0.026*streaks+0.24*dirt+0.039*layup+variance
        -0.185*paintWet-0.058*film*bead,0.12,0.65);
      material.clearcoat = (0.87-0.41*satinWeight-0.35*carbon+0.055*layup+0.16*paintWet)*(1.0-0.79*dirt)*(1.0-gap)*(1.0-recess);
      // Clear resin and the paint binder share a refractive interface.
      // A second full-strength air/paint reflection below the clear coat
      // makes the middle of the panel look milky even away from the sun.
      // Satin finish keeps the reflected sun from erasing the print
      // along the curved top face of the driver's halo.
      material.clearcoatRoughness=mix(material.clearcoatRoughness,0.41,haloFinish*(1.0-paintWet));
      material.clearcoat*=1.0-0.51*haloFinish;
      material.clearcoat*=1.0-.66*satinWeight;
      float bonded=material.clearcoat*(1.0-carbon)*(1.0-fitting);
      material.specularColor*=1.0-0.86*bonded;
      material.specularF90*=1.0-0.70*bonded;
      // On a dry matte surface the microfacets in the path to the eye
      // mask some of the reflection at grazing angles.
      float scatter=(1.0-paintWet)*max(satinWeight,0.64*carbon);
      material.specularF90*=1.0-.72*scatter;
      material.specularColor*=1.0-.54*scatter;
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
      if(photoWeight>0.0 && mirrorDir.y>0.02) {
        vec3 dome=daylightField(mirrorDir,clamp(log2(340.0*spread),1.0,7.0));
        clearcoatSpecularIndirect=mix(clearcoatSpecularIndirect,dome*fresnel,
          photoWeight*smoothstep(0.02,0.23,mirrorDir.y));
      }
      ${probe ? coatReflection : ""}
      // The binder in dry screen-printed vinyl has a broad diffuse
      // sheen. Reduce the mirror component on matte film, preserving
      // glints on fasteners and wet panels.
      float matte=scatter*(1.-fitting);
      reflectedLight.directSpecular*=1.-.86*matte;
      clearcoatSpecularDirect*=1.-.74*matte;
      // The physical shader accounts for the clearcoat Fresnel term
      // when it combines lobes. Avoid charging that loss a second time.
      // Diffuse fill from the lower hemisphere falls away close to the
      // floor. Leave the clearcoat free to reflect the brighter sky.
      float undercut=(1.0-smoothstep(0.045,0.49,bodyPoint.y))*(1.0-smoothstep(-0.45,0.68,pn.y));
      reflectedLight.indirectDiffuse*=1.0-0.46*undercut;
      reflectedLight.indirectSpecular*=1.0-0.32*undercut;
      // The upward-facing printed strip is above the coaming, with
      // open sky even when the roll structure blocks direct sunlight.
      float rimSky=haloFinish*smoothstep(-.68,.32,pn.y)*(.21+.79*photoWeight);
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.42,.48,.60)*rimSky;
      clearcoatSpecularDirect += vec3(12.0,12.6,13.1)*bank*fresnel;
    `);
}

export function suspension(m, car, dt, exposure) {
  updateWear(m,car,dt,exposure);
  if(m.probe?.trackStation.value.w>1.5)locateWheels(m.probe,m.body,m.wheels);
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
  if(m.lod===2) {
    // The distant mesh includes its wheels. Keep their contact with the
    // road instead of pitching the entire car about its centre.
    m.body.rotation.set(0,0,0);
    m.body.position.y=0;
  }
}

// Keep the helmet shell, visor and brow strip in the same head rig.
// Mirror coatings reflect a different band of sky at oblique angles.
function faceShield(mats,print,seed) {
  const films=[0xff983e,0x70addb,0xef692d,0x78cebf,0xc3a4db,0xacb4b9];
  mats.shield=new THREE.MeshStandardMaterial({
    color:films[seed%films.length],roughness:.12,metalness:.94,envMapIntensity:1.32,
  });
  mats.shield.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      float angle=1.-clamp(dot(normalize(vNormal),normalize(vViewPosition)),0.,1.);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.brg,.78*smoothstep(.12,.82,angle));
      diffuseColor.rgb*=.68+.32*angle;
    `);
  };
  mats.brow=new THREE.MeshStandardMaterial({color:0x11151c,roughness:.29});
  mats.brow.onBeforeCompile=shader=>{
    shader.uniforms.browLogo=print;
    shader.vertexShader="varying vec3 capPos;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>","#include <begin_vertex>\n capPos=position;");
    shader.fragmentShader="varying vec3 capPos; uniform sampler2D browLogo;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 uv=vec2(.5-atan(capPos.z,capPos.x+.045)*.52,.125+(.752-capPos.y)*10.);
        vec4 ink=texture2D(browLogo,clamp(uv,vec2(.003,.003),vec2(.997,.247)));
        diffuseColor.rgb=diffuseColor.rgb*(1.-ink.a)+ink.rgb;
      `);
  };
}

function helmet({ helmet, pal }, wet, speed, time, print, stint, trim, probe) {
  // A second colour on the shell reads through the halo even when
  // the driver is too distant to resolve the number on the crown.
  if(trim)helmet.color.set(trim.shell);
  else helmet.color.copy(pal.primary).multiplyScalar(0.65);
  helmet.metalness = 0.08;
  helmet.roughness = 0.44;
  helmet.clearcoat = 0.88;
  helmet.clearcoatRoughness = 0.105;
  helmet.onBeforeCompile = shader => {
    shader.uniforms.trim = {value:new THREE.Color(trim?.flash ?? (stint.value.w<0.5 ? 0xffe633 : 0xe4f4fd))};
    shader.uniforms.racePrint = print;
    shader.uniforms.headSeed = {value:stint.value.w};
    shader.vertexShader = "varying vec3 shell;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n shell=position;");
    shader.fragmentShader = "uniform vec3 trim; uniform sampler2D racePrint; uniform float headSeed; varying vec3 shell;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        // Carry the scallop down the side of the shell. Keep the small
        // sponsor mark inside the coloured rim, even at full steering lock.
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
        diffuseColor.rgb*=0.59;
        vec2 intake=vec2(abs(shell.z)-0.057,shell.x+0.043);
        float vent=length(intake*vec2(2.5,1.0));
        if (shell.y>0.806) {
          diffuseColor.rgb=mix(diffuseColor.rgb,dark,1.0-smoothstep(0.011,0.014,vent));
          diffuseColor.rgb+=vec3(0.21)*details*(1.0-smoothstep(0.0,0.0016,abs(vent-0.014)));
        }`);
    Object.assign(shader.uniforms,skyField,probe);
    shader.fragmentShader=cloudPhotoGLSL+(probe ? nearbyGLSL : "")+shader.fragmentShader
      .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
        // A clear visor coating and the lacquered shell both see the
        // dome and the moving line of barriers, even on dark paint.
        vec3 viewRay=-normalize(vViewPosition);
        vec3 ray=reflect(viewRay,clearcoatNormal)*mat3(viewMatrix);
        float spread=max(.6*material.clearcoatRoughness*material.clearcoatRoughness,
          min(.13,.36*length(fwidth(ray))));
        float fresnel=.04+.96*pow(1.0-clamp(dot(-viewRay,clearcoatNormal),0.,1.),5.);
        if(photoWeight>.0 && ray.y>.02) {
          vec3 dome=daylightField(ray,clamp(log2(340.0*spread),1.,7.));
          clearcoatSpecularIndirect=mix(clearcoatSpecularIndirect,dome*fresnel,
            photoWeight*smoothstep(.02,.23,ray.y));
        }
        ${probe ? `
          if(trackStation.w>1.5) {
            vec3 bounced;
            vec3 worldPoint=cameraPosition-vViewPosition*mat3(viewMatrix);
            vec4 localLight=localRadiance(worldPoint,ray,spread,normal*mat3(viewMatrix),bounced);
            clearcoatSpecularIndirect=clearcoatSpecularIndirect*(1.0-localLight.a)+localLight.rgb*fresnel;
          }` : ""}
        reflectedLight.indirectDiffuse*=.76;
        reflectedLight.indirectSpecular*=.52;`);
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
        #ifdef PITWALL_WORK_LINE
          // The sky-access bake misses the reflected strip of road
          // seen through the diffuser and the underside of each wing.
          // Sample the open ground to that side, outside the car shadow.
          float underside=clamp(0.48-0.72*receiverNormal.y,0.0,1.0)*(1.0-access);
          if(underside>0.02) {
            vec2 roadSample=receiverPoint.xz+receiverNormal.xz*1.7;
            vec4 spill=texture2D(fieldMap,(roadSample-fieldSpace.xy)*fieldSpace.zw);
            vec3 ground=mix(vec3(0.095,0.087,0.082),vec3(0.098,0.135,0.046),spill.a);
            float edge=1.0-abs(dot(normal,normalize(vViewPosition)));
            vec3 incoming=ground*groundFlux*underside*spill.b;
            reflectedLight.indirectDiffuse+=material.diffuseColor*incoming*0.72;
            reflectedLight.indirectSpecular+=incoming*(0.026+0.085*edge*edge);
          }
        #endif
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
  // Wheel cover paint varies independently of the compound marking.
  const trim=exhibitionBands[m.exhibition];
  const ring=trim ? new THREE.Color(trim[0]) : m.trim ? m.mats.pal.primary : new THREE.Color(0x1b1b1b);
  // Inside out: centre lock, machined collar, recessed fasteners, carbon
  // fairing, outlet annulus and exposed rim. Keep all in one draw per wheel.
  const profile = [[0,.026],[.011,.026],[.013,.024],[.014,.019],[.016,.018],
    [.018,.015],[.023,.015],[.024,.018],[.03,.018],[.033,.015],
    [.034,-.004],[.046,-.004],[.055,-.005],[.063,-.016],[.071,-.019],
    [.078,-.016],[.083,-.008],[.087,.001],[.092,.005],[.103,.007],
    [.129,.010],[.154,.009],[.169,.007],[.179,.003],[.184,-.004],
    [.187,-.013],[.192,-.014],[.197,-.006],[.202,-.005],[.21,-.006],
    [.214,-.011],[.220,-.01],[.223,-.004],[.226,-.004],[.231,-.01]];
  discProfile ??= new THREE.LatheGeometry(profile.reverse().map(([r,d])=>new THREE.Vector2(r,d)),72).rotateX(Math.PI/2);
  const material = m.mats.cover = new THREE.MeshStandardMaterial({ color:0x292a2c, metalness:0.29, roughness:0.54 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{rotationBlur:m.tyreMotion,discWet:wet,stint:m.stint,
      hubInk:{value:ring},hubBand:{value:new THREE.Vector2(trim?.[1] ?? .161,trim?.[2] ?? .003)},
      innerInk:{value:new THREE.Color(trim?.[3] ?? 0x212124)},collarInk:{value:new THREE.Color(trim?.[4] ?? 0xa58340)},
      sectors:{value:m.exhibition==="McLaren" ? 1 : 0},sweep:m.sweep});
    shader.vertexShader = "varying vec2 hub;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\n hub=position.xy;");
    shader.fragmentShader = wheelBands+`
      uniform float rotationBlur,discWet;
      uniform vec3 hubInk,innerInk,collarInk;
      uniform vec2 hubBand;
      uniform float sectors,sweep;
      uniform vec4 stint;
      varying vec2 hub;

      // Integrated area of equally spaced countersunk holes up to x.
      // Subtract two samples for a box shutter of any angular width.
      float openings(float x,float width) {
        return floor(x)*width+min(fract(x),width);
      }
    `+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float r = length(hub);
        float a = atan(hub.y,hub.x);
        float px = max(0.0001,fwidth(r));
        float spinning = smoothstep(0.02,0.45,rotationBlur);
        float lip = ringCoverage(r-0.225,0.003,px);
        float lock = 1.0-smoothstep(0.031,0.034,r);
        float machined = lip+lock+0.55*ringCoverage(r-0.047,0.003,px);
        float lathe = sin(r*1470.0)*(1.0-smoothstep(0.0008,0.004,px));
        float weave = sin((hub.x-hub.y)*980.0)*sin((hub.x+hub.y)*980.0);
        float dust = 0.5+0.5*sin(r*238.0+1.5*sin(41.0*r+stint.w));
        float rotor = sin(6.0*a+stint.w)*mix(1.0,0.26,spinning);
        float slots = smoothstep(0.18,0.52,cos(44.0*a+19.0*r));
        float outlet = ringCoverage(r-0.198,0.005,px)*mix(0.38+0.62*slots,0.61,spinning);
        vec2 bolt = vec2(fract(1.27324*a+0.5)-0.5,r-0.060)*vec2(0.047,1.0);
        float recess = 1.0-smoothstep(0.002,0.004+px,length(bolt));
        float spline = mix(smoothstep(0.0,0.7,cos(a*18.0)),0.38,spinning);
        float detail = (1.0-spinning)*(1.0-smoothstep(0.001,0.006,px));
        float finish = 0.64+0.14*lathe+0.20*weave*detail+0.16*rotor+0.32*stint.x*dust;
        // The circumferential rubbing bands survive a fast shutter.
        float lipShade=smoothstep(0.058,0.093,r)*(1.0-smoothstep(0.163,0.195,r));
        float vents=ringCoverage(r-0.079,0.009,px);
        float ports=mix(smoothstep(-0.26,0.53,cos(a*18.0+r*44.0)),0.455,spinning);
        float slot=1.0-0.94*vents*ports;
        diffuseColor.rgb *= finish*(1.0-0.91*outlet)*(1.0-0.8*recess*detail)
          *slot*(0.48+0.68*lipShade);
        diffuseColor.rgb += vec3(0.041,0.031,0.018)*lipShade*dust*stint.x;
        // Painted annulus on the fairing, with an exposed alloy lip.
        float annulus=ringCoverage(r-hubBand.x,hubBand.y,px);
        float pin=ringCoverage(r-0.211,0.0021,px);
        float liner=ringCoverage(r-0.089,0.004,px);
        float keeper=ringCoverage(r,0.012,px);
        float rim=ringCoverage(r-0.171,.009,px);
        float hole=0.142*sqrt(max(0.,1.-pow(min(1.,abs(r-.170)/.008),2.)));
        float extent=max(.002,10.*sweep+px*9.36);
        float phaseHoles=a*1.59154943+.5*hole;
        float air=(openings(phaseHoles+.5*extent,hole)-openings(phaseHoles-.5*extent,hole))/extent;
        air=mix(air,.092*rim,smoothstep(.003,.013,px));
        vec3 enamel=hubInk;
        if(sectors>0.5) {
          // Each of the four sectors subtends a quarter turn. Integrate
          // how much of it the pixel sees while the wheel is rotating.
          float phase=a*0.15915494;
          float width=min(1.,max(.001,sweep+px*0.15915494/max(.03,r)));
          vec4 offset=abs(fract(phase-vec4(.0,.25,.5,.75)+.5)-.5);
          vec4 share=clamp((.5*width+.125-offset)/width,0.,min(1.,.25/width));
          share+=max(vec4(0.),(.5*width-.875+offset)/width);
          enamel=share.x*vec3(.88,.037,.012)+share.y*vec3(.96,.56,.009)
            +share.z*vec3(.008,.47,.057)+share.w*vec3(.009,.099,.83);
        }
        float transfer=(.78-.38*stint.x*dust)*(.85+.16*lipShade+.06*rotor)*slot;
        diffuseColor.rgb=mix(diffuseColor.rgb,enamel*transfer,annulus);
        diffuseColor.rgb=mix(diffuseColor.rgb,innerInk*transfer,liner);
        diffuseColor.rgb+=vec3(.17,.16,.15)*pin;
        diffuseColor.rgb+=vec3(.36,.32,.27)*machined*(1.+.16*lathe)*(1.-.8*lock*spline);
        diffuseColor.rgb=mix(diffuseColor.rgb,collarInk*.87,keeper);
        diffuseColor.rgb*=1.-.985*air;
        diffuseColor.rgb += vec3(0.16,0.14,0.11)*recess*detail*(1.0-smoothstep(0.0014,0.0024,length(bolt)));
      `)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(0.43+0.10*dust+0.19*outlet+0.24*vents*ports-0.20*machined-0.13*annulus+0.34*air-0.12*discWet,0.23,0.87);
      `)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = mix(0.16*(1.-annulus),0.74,clamp(machined-0.66*keeper,0.0,1.0));
      `);
  };
  return new THREE.Mesh(discProfile,material);
}
// Direct lighting in Photo and Hyper does not use the night stadium.
const unlitPanels = {
  bankCenter: {value:Array.from({length:8},()=>new THREE.Vector4())},
  bankAxis: {value:Array.from({length:8},()=>new THREE.Vector2())},
};

export function detailRig(m, car, wet, noise, lights, hyper, time, printScale=1) {
  const mats = m.mats;
  const design=bodyDesign(car);
  m.shape=(geo,name,lod)=>{
    const panel=car.exhibition ? exhibitionWings(geo) : geo;
    const source=name==="F1_Livery" ? noseCrown(panel) : panel;
    return lights ? fitSurface(source,name,design,lod) : fitBody(source,design);
  };
  m.pod=instrumentPod(car,design);
  m.body.add(m.pod);
  if(lights) {
    m.fittings=fitAero(m,design,hyper.receiveShadows,fairingMaterial(car.exhibition,printScale));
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
  if(car.exhibition)mats.livery.defines.PW_GP_PRINT=1;
  m.print=chassisPrint(car,printScale);
  // One uniform is shared by the hoop, shields, helmet and rear flap.
  // Reserve the fine sheet for the onboard subject, including through
  // changes of mesh level and any later shader compilations.
  const print={value:m.print};
  m.printDetail=active=>{
    if(active && !m.closePrint) {
      m.closePrint=chassisPrint(car,2*printScale);
      print.value=m.closePrint;
    } else if(!active && m.closePrint) {
      print.value=m.print;
      m.closePrint.dispose();
      m.closePrint=null;
    }
  };
  const trim=car.exhibition && exhibitionTrim(car.exhibition,car.num);
  m.probe=lights ? lightProbe() : null;
  layer(mats.livery,"satin",shader=>{
    if (!hyper) {
      shader.uniforms.paintWet = wet;
      shader.fragmentShader = "uniform float paintWet;\n"+shader.fragmentShader;
    }
    weatherPaint(shader,noise,lights || unlitPanels,m.stint,print,m.probe,m.trim ? factoryStyle(car).satin : 0,trim?.hoop);
  });
  for (const mat of [mats.paint,mats.accent,mats.white]) detailPanel(mat,m.stint,wet,false);
  mats.detailWing = (mat,part,source)=>{
    if(car.exhibition)mat.defines.PW_GP_PRINT=1;
    if(car.exhibition && lights && part==="body") {
      if(source==="F1_Carbon" || source==="F1_Accent")mat.defines.PW_FOIL_PRINT=1;
      if(source==="F1_Paint")mat.defines.PW_ENDPLATE=1;
    }
    return detailPanel(mat,m.stint,wet,true,m.trim ? print : null,!!car.exhibition);
  };

  if (m.trim) {
    // Keep bright complementary accents small on the default paint job.
    // Custom liveries use the same underlying palette as the garage.
    // An emissive screen swatch is brighter than a coloured base coat.
    // Reserve room for sky reflections on vivid enamel, preserving hue
    // and the lightness of neutral liveries. Mix a little binder into
    // the pigment so a saturated channel never has zero reflectance.
    const coat=mats.pal.primary;
    const range=Math.max(coat.r,coat.g,coat.b)-Math.min(coat.r,coat.g,coat.b);
    const binder=0.01*range;
    coat.multiplyScalar(0.87/(1+0.57*range)).addScalar(binder);
    mats.paint.color.copy(mats.pal.primary);
    mats.pal.secondary.set(car.exhibition?.band ?? 0x1c2128);
    mats.accent.color.copy(mats.pal.secondary);
  }
  // The shell, visor and visor strip are independent materials. Rotate
  // their common frame around the neck, leaving the shared geometry alone.
  m.head=new THREE.Group();
  m.head.position.set(-0.085,0.635,0);
  m.parts.head=new THREE.Group();
  m.parts.head.position.copy(m.head.position).negate();
  // The visor and crown move together about the base of the helmet.
  // Seat the collar inside the opening with clearance below the hoop.
  m.head.position.y+=0.028;
  m.head.scale.set(1.045,1.015,1.095);
  m.body.add(m.head);
  m.head.add(m.parts.head);
  faceShield(m.mats,print,seed);
  helmet(m.mats,wet,m.airSpeed,time,print,m.stint,trim,m.probe);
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
