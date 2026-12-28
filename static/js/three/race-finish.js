// Surface detail in the same car coordinates as uploaded liveries.
import * as THREE from "three";
import { lightProbe, locateWheels, nearbyGLSL, coatReflection } from "./local-light.js";
import { skyField, cloudPhotoGLSL } from "./cycle.js";
export { bakeHorizon, locateProbe, reflectionFrame } from "./local-light.js";
import { bodySurface, detailPanel, layer, tyreCasing, tyreMaterial, updateWear, wheelBands } from "./wear.js";
export { exhibitionReplay } from "./grid-paint.js";
import { LIV, prepTexture } from "./livery.js";
import { drawExhibition, bybit, alternateFlap, maranelloFlap, papayaFlap, haasWord, hoopDecals, helmetDecal, glovePatches, exhibitionTeam, exhibitionTrim, exhibitionBands, exhibitionWings } from "./grid-paint.js";
import { bodyDesign, fitBody, mirrorHeight, mirrorOut, noseCrown, rearBend, rearPin } from "./bodywork.js";
import { articulateFront, fitSurface, fitAero, wingRoots, applyFittingLight } from "./aero.js";
import { fairingMaterial, wheelFairing } from "./fairings.js";
import { instrumentPod } from "./rollhoop.js";
import { driverPose, seatDriver } from "./helmet.js";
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
      hoopDecals(ctx,car.exhibition,car.num);
      ctx.restore();
      continue;
    }
    if(car.exhibition && y===96 && alternateFlap(ctx,team)) {
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="Haas" && y===96) {
      ctx.fillStyle=car.exhibition.accent;ctx.fillRect(-256,-32,512,64);
      haasWord(ctx,0,0,360,51);
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="Red Bull" && y===96) {
      bybit(ctx,0,2,364,47);
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="McLaren" && y===96) {
      papayaFlap(ctx,car.exhibition);
      ctx.restore();
      continue;
    }
    if(car.exhibition && team==="Ferrari" && y===96) {
      maranelloFlap(ctx);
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
  // Leave the bottom right of the GP sheet for the driver's temple
  // graphics. The switch labels are still many texels across.
  if(car.exhibition?.name==="Ferrari")glovePatches(ctx);
  if(car.exhibition) {
    ctx.translate(357,172);
    ctx.scale(.64,.64);
    ctx.translate(-357,-192);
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
function weatherPaint(shader, noise, lights, wear, print, probe, satin, trim) {
  bodySurface(shader,wear,print,trim);
  Object.assign(shader.uniforms,lights,probe,skyField);
  shader.uniforms.satinFinish={value:satin};
  shader.uniforms.flakeCover={value:trim?.metallic ?? 0};
  shader.uniforms.silverSpine={value:trim?.silver ? 1 : 0};
  shader.uniforms.orangeInk={value:trim?.papaya ? 1 : 0};
  shader.fragmentShader = noise + cloudPhotoGLSL + `
    uniform float satinFinish,flakeCover, orangeInk,silverSpine;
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
      float metalFilm=0., graphite=0.;
      #ifdef PW_GP_PRINT
        // The dark fields on the exhibition sheet continue the exposed
        // resin across the sidepods. They take less of the satin wrap.
        // Keep the pigment's metalness and the actual dirt/gap masks.
        float resin=1.-smoothstep(.028,.129,max(max(diffuseColor.r,diffuseColor.g),diffuseColor.b));
        carbon=mix(carbon,1.,.84*resin);
        if(silverSpine>.5) {
          // Graphite fleck in the upper wrap from the cockpit to
          // the engine shoulder, below the star transfers.
          graphite=resin*(1.-haloFinish)*(1.-gap)*(1.-fitting)*(1.-dirt)
            *smoothstep(.31,.665,bodyPoint.y)*smoothstep(-2.13,-1.42,bodyPoint.x)
            *(1.-smoothstep(.53,.86,bodyPoint.x));
          diffuseColor.rgb+=vec3(.048,.052,.064)*0.96*graphite;
        }
        // Only exposed teal paint carries aluminium flakes. The white
        // lettering, lime stripe, fittings and carbon use the usual film.
        float pigment=min(diffuseColor.g,diffuseColor.b)-diffuseColor.r;
        metalFilm=flakeCover*smoothstep(.018,.118,pigment)
          *(1.-carbon)*(1.-fitting)*(1.-dirt)*(1.-gap);
      #endif
      // Polished resin follows the exposed deck and the turned edge of
      // the tunnel. Exclude the underside and the sidepod itself.
      float deck=carbon*smoothstep(.44,.68,side)*smoothstep(-1.59,-1.21,p.x)
        *(1.-smoothstep(.43,.59,p.x))*(1.-smoothstep(.162,.265,p.y))
        *smoothstep(-.68,.15,pn.y);
      float satinWeight=satinFinish*(1.0-paintWet)*(1.0-carbon)*(1.0-fitting);
      // A matte film broadens the specular lobe. Keep the diffuse
      // reflectance of the paint itself independent of finish.
      roughnessFactor = clamp(roughnessFactor+0.078+0.15*satinWeight+0.026*carbon+0.16*haloFinish+0.17*dirt
        -0.13*paintWet+0.068*(streaks-0.5)+0.074*(layup-0.5)+0.21*gap-0.24*fitting,0.24,0.87);
      roughnessFactor=mix(roughnessFactor,.53-.12*paintWet,metalFilm);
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
      material.clearcoatRoughness = clamp(0.047+0.317*satinWeight+0.052*carbon+0.013*streaks+0.24*dirt+0.022*layup+variance
        -0.185*paintWet-0.058*film*bead,0.072,0.65);
      material.clearcoat = (0.84-0.415*satinWeight-0.094*carbon+0.055*layup+0.16*paintWet)*(1.0-0.79*dirt)*(1.0-gap)*(1.0-recess);
      // Satin finish keeps the reflected sun from erasing the print
      // along the curved top face of the driver's halo.
      // The printed wrap on the halo has a softer, satin finish.
      // Water restores a narrower reflection across the exposed tube.
      float wrap=haloFinish*(1.-paintWet);
      material.clearcoatRoughness=mix(material.clearcoatRoughness,.45+.025*carbon,wrap);
      material.clearcoat*=1.-.31*haloFinish-.18*wrap;
      material.clearcoat*=1.0-.46*satinWeight;
      material.clearcoatRoughness+=.087*graphite;
      material.clearcoat=mix(material.clearcoat,0.91*(1.-.8*dirt)*(1.-gap)*(1.-recess),deck);
      material.clearcoatRoughness+=0.151*deck*(1.-paintWet);
      // With a refractive index near 1.5, the ray transmitted into
      // the paint cannot exceed 42 degrees from the surface
      // normal. Reflected rays meet that interface twice. The ink
      // underneath the resin never sees the external grazing angle.
      float bonded=(1.-fitting)*(1.-.47*carbon)*(1.-.79*satinWeight);
      float uncovered=1.-bonded;
      material.specularColor*=.032+.968*uncovered*uncovered;
      material.specularF90*=uncovered*uncovered;
      // On a dry matte surface the microfacets in the path to the eye
      // mask some of the reflection at grazing angles.
      float scatter=(1.0-paintWet)*max(satinWeight,0.26*carbon);
      scatter=max(scatter,.37*wrap);
      material.specularF90*=1.0-.67*scatter;
      material.specularColor*=1.0-.54*scatter;
      #ifdef PW_GP_PRINT
        // Flakes reflect part of the beam before it reaches the base.
        // At half coating depth their path through the tinted binder
        // is half as long. The clear surface still reflects white light.
        vec3 binderF0=.76*sqrt(max(vec3(0.),diffuseColor.rgb));
        material.specularColor=mix(material.specularColor,binderF0,metalFilm);
        material.diffuseColor*=1.-metalFilm;
        // A protective film runs over the metallic base and the
        // sponsor transfers. Keep direct sunlight narrow on fittings.
        float laminate=flakeCover*(1.-paintWet)*(1.-fitting)*(1.-carbon);
        material.clearcoatRoughness+=.108*laminate;
        material.specularColor=mix(material.specularColor,vec3(.17,.185,.22),0.49*graphite);
        material.diffuseColor*=1.-0.49*graphite;
      #endif
      #include <lights_fragment_begin>
    `)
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
      if(photoWeight>0.0 && mirrorDir.y>0.02) {
        vec3 dome=daylightField(mirrorDir,clamp(log2(340.0*spread),1.0,7.0));
        clearcoatSpecularIndirect=mix(clearcoatSpecularIndirect,dome*fresnel,
          photoWeight*smoothstep(0.02,0.23,mirrorDir.y));
      }
      ${probe ? coatReflection : ""}
      // The binder in dry screen-printed vinyl has a broad diffuse
      // sheen. Reduce the mirror component on matte film, preserving
      // glints on fasteners and wet panels.
      float matte=scatter*(1.-fitting)*(1.-0.92*deck);
      // The rough film screens both the reflected sun and the surrounding
      // sky. Preserve the narrow reflection on a rolled shoulder.
      float screen=matte*smoothstep(.04,.245,abs(dot(normal,viewRay)));
      float dryGloss=1.-0.55*screen;
      float binder=1.-0.35*screen;
      clearcoatSpecularIndirect*=dryGloss*dryGloss;
      reflectedLight.indirectSpecular*=binder*binder;
      reflectedLight.directSpecular*=binder;
      float satin=1.-.875*matte;
      reflectedLight.directSpecular*=satin*satin;
      clearcoatSpecularDirect*=satin*satin;
      // The physical shader accounts for the clearcoat Fresnel term
      // when it combines lobes. Avoid charging that loss a second time.
      // Diffuse fill from the lower hemisphere falls away close to the
      // floor. Leave the clearcoat free to reflect the brighter sky.
      float undercut=(1.0-smoothstep(0.045,0.49,bodyPoint.y))*(1.0-smoothstep(-0.45,0.68,pn.y));
      reflectedLight.indirectDiffuse*=1.0-0.13*undercut;
      reflectedLight.indirectSpecular*=1.0-0.09*undercut;
      // The upward-facing printed strip is above the coaming, with
      // open sky even when the roll structure blocks direct sunlight.
      float rimSky=haloFinish*smoothstep(-.68,.32,pn.y)*(.21+.79*photoWeight);
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.242,.279,.328)*rimSky;
      #ifdef PW_GP_PRINT
        // Fluorescent dye converts a portion of the absorbed short-wave
        // light. Leave carbon, logos, unlit panels and other dyes alone.
        float orange=orangeInk*(1.-carbon)*(1.-haloFinish)*(1.-gap)*(1.-fitting)
          *smoothstep(.22,.64,diffuseColor.r-diffuseColor.g)
          *smoothstep(.048,.18,diffuseColor.g-diffuseColor.b);
        if(orange>0.) {
          vec3 flux=reflectedLight.directDiffuse+reflectedLight.indirectDiffuse;
          float pump=flux.g*(1.-diffuseColor.g)/max(.08,diffuseColor.g);
          reflectedLight.indirectDiffuse+=orange*pump*vec3(.38,.102,0.);
        }
        float fibre=resin*(1.-paintWet)*(1.-fitting)*(1.-deck);
        reflectedLight.indirectDiffuse*=1.-.18*fibre*(1.-graphite);
        clearcoatSpecularIndirect*=1.-.18*fibre+0.39*graphite;
      #endif
      clearcoatSpecularDirect += vec3(12.0,12.6,13.1)*bank*fresnel;
    `)
    .replace("#include <opaque_fragment>", `
      #ifdef PW_GP_PRINT
        // Clip out-of-gamut channels after the clearcoat and the ink
        // have been combined, before filtering neighbouring pixels.
        outgoingLight=max(outgoingLight,vec3(0.));
      #endif
      outgoingLight=mix(outgoingLight,vec3(.0012,.0014,.0018),duct);
      #include <opaque_fragment>
    `);
}

export function suspension(m, car, dt, exposure) {
  updateWear(m,car,dt,exposure);
  if(m.probe?.trackStation.value.w>1.5)locateWheels(m.probe,m.body,m.wheels);
  updateDashboard(m,car);
  m.pod.visible = !m.xrayK;
  m.aerials.visible = m.nearAero && m.lod<2;
  if (m.fittings) {
    for(const bit of m.fittings) bit.visible=m.nearAero && !m.xrayK && m.lod<2;
    if (m.lod>=0 && m.lod<2)articulateFront(m);
  }
  driverPose(m,car,dt);
  for (const cover of m.covers) cover.visible = m.lod < 2 && !m.xrayK;
  if(m.lod===2) {
    // The distant mesh includes its wheels. Keep their contact with the
    // road instead of pitching the entire car about its centre.
    m.body.rotation.set(0,0,0);
    m.body.position.y=0;
  }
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
  // Original bakes had no road samples. Keep their vertex visibility
  // when a replay is opened with an older copy of the asset in cache.
  let ground=null;
  if(cursor<buffer.byteLength) {
    if(read()!==256 || read()!==116 || buffer.byteLength-cursor!==256*116)
      throw new Error("Invalid road visibility data");
    ground=new Uint8Array(buffer,cursor);
  }
  return {
    ground,
    apply(root,lod) {
      const meshes = [], data = levels[lod];
      root.traverse(o=>{ if (o.isMesh) meshes.push(o.geometry); });
      if (meshes.length !== data.length || meshes.some((g,i)=>g.attributes.position.count!==data[i].length)) return;
      meshes.forEach((g,i)=>g.setAttribute("skyAccess", new THREE.BufferAttribute(data[i],1,true)));
    },
  };
}

export async function loadFittingLight() {
  try {
    const r=await fetch("/assets/car_nova_fittings.bin");
    if(!r.ok)throw new Error(r.statusText);
    applyFittingLight(await r.arrayBuffer());
  } catch(e) {
    console.warn("NOVA fitting visibility unavailable",e);
  }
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
        reflectedLight.indirectDiffuse *= mix(vec3(0.245,0.225,0.21),vec3(1.0),access*(1.55-0.55*access));
        reflectedLight.indirectSpecular *= 0.135+0.865*access;
        #ifdef PITWALL_WORK_LINE
          // The underfloor mostly sees shaded asphalt. The flanks see
          // sunlit pavement outside the chassis shadow. Keep the return
          // out of enclosed ducts and fade it where diffuseField already
          // sees the ground through the sky-access bake.
          float underside=(.5-.5*receiverNormal.y)*smoothstep(.025,.58,access);
          if(underside>0.02) {
            vec2 roadSample=receiverPoint.xz+receiverNormal.xz*1.7;
            vec4 spill=texture2D(fieldMap,(roadSample-fieldSpace.xy)*fieldSpace.zw);
            float opening=smoothstep(.14,.73,length(receiverNormal.xz));
            vec3 sunshine=roadBeam.rgb*sunTransmission(receiverPoint)*opening;
            vec3 incoming=groundAlbedo(spill.a)*(groundFlux+sunshine)*underside*spill.b;
            float edge=1.0-abs(dot(normal,normalize(vViewPosition)));
            reflectedLight.indirectDiffuse+=material.diffuseColor*incoming*(1.0-access);
            reflectedLight.indirectSpecular+=incoming*(.05+.072*edge*edge*edge);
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
function wheelDisc(m,wet) {
  // Wheel cover paint varies independently of the compound marking.
  const trim=exhibitionBands[m.exhibition];
  const ring=trim ? new THREE.Color(trim[0]) : m.trim ? m.mats.pal.primary : new THREE.Color(0x1b1b1b);
  const material = m.mats.cover = new THREE.MeshStandardMaterial({ color:0x1e1e22, metalness:0.29, roughness:0.54 });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{rotationBlur:m.tyreMotion,discWet:wet,stint:m.stint,
      hubInk:{value:ring},hubBand:{value:new THREE.Vector2(trim?.[1] ?? .161,trim?.[2] ?? .003)},
      innerInk:{value:new THREE.Color(trim?.[3] ?? 0x212124)},collarInk:{value:new THREE.Color(trim?.[4] ?? 0xa58340)},
      sectors:{value:m.exhibition==="McLaren" ? 1 : 0},
      silverSlashes:{value:m.exhibition==="AlphaTauri" ? 1 : 0},
      pinstripes:{value:m.exhibition==="Ferrari" ? 1 : 0},sweep:m.sweep});
    shader.vertexShader = "varying vec3 coverPoint; varying float hubElevation;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\n coverPoint=position; hubElevation=(mat3(modelMatrix)*vec3(position.xy,0.)).y;");
    shader.fragmentShader = wheelBands+`
      uniform float rotationBlur,discWet;
      uniform vec3 hubInk,innerInk,collarInk;
      uniform vec2 hubBand;
      uniform float sectors,pinstripes,silverSlashes,sweep;
      uniform vec4 stint;
      varying vec3 coverPoint; varying float hubElevation;

      // Integrated area of equally spaced countersunk holes up to x.
      // Subtract two samples for a box shutter of any angular width.
      float openings(float x,float width) {
        return floor(x)*width+min(fract(x),width);
      }
    `+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 hub=coverPoint.xy;
        bool inboard=coverPoint.z<-.20;
        float r = length(hub);
        float a = atan(hub.y,hub.x);
        float px = max(0.0001,fwidth(r));
        float spinning = smoothstep(0.02,0.45,rotationBlur);
        float lip = ringCoverage(r-0.225,0.003,px);
        float lock = ringCoverage(r,0.032,px);
        float machined=lip+.15*lock+.41*ringCoverage(r-.026,.002,px)+.19*ringCoverage(r-.047,.002,px);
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
        float pin=ringCoverage(r-.211,.0013,px);
        float liner=sectors>.5 ? ringCoverage(r-.082,.018,px) : ringCoverage(r-.063,.003,px);
        if(silverSlashes>.5)liner=ringCoverage(r-.075,.014,px);
        float keyline=0.;
        if(pinstripes>.5) {
          // Two separate arcs of ink round the centre recess. Integrate
          // the edges separately when both fall in the same display pixel.
          liner=ringCoverage(r-.113,.0049,px);
          keyline=ringCoverage(r-.1015,.0054,px);
        }
        float keeper=ringCoverage(r-.019,.0025,px);
        // Integrate fastener cut-outs over the exposure and projected
        // footprint. The radial derivative alone broadens holes on
        // the leading and trailing edge of a wheel seen obliquely.
        vec2 tangent=vec2(-hub.y,hub.x)/max(.001,r);
        float trail=abs(dot(dFdx(hub),tangent))+abs(dot(dFdy(hub),tangent));
        float rim=ringCoverage(r-.169,.0096,px);
        float chord=clamp(1.-pow(min(1.,abs(r-.169)/.0096),2.),0.,1.);
        float hole=mix(.181*sqrt(chord),.142*rim,smoothstep(.005,.018,px));
        float extent=max(.002,10.*sweep+trail*9.42);
        float phaseHoles=a*1.59154943+.5*hole;
        float air=(openings(phaseHoles+.5*extent,hole)-openings(phaseHoles-.5*extent,hole))/extent;
        air=clamp(air,0.,1.);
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
        float transfer=(.802-.24*stint.x*dust)*(.82+.18*lipShade+.06*rotor)*slot;
        if(silverSlashes>.5) {
          // Four raked groups of silver slashes around a red centre.
          // Integrate each stroke over the actual angular exposure.
          float band=clamp((r-.11)/.071,0.,1.);
          float drift=.51*band;
          float path=max(.002,4.*sweep+4.*trail+.51*px/.071);
          float weight=ringCoverage(r-.1455,.0355,px);
          float arc=0.;
          for(int j=0;j<4;j++) {
            float pitch=1.124*band-.094*float(j);
            float ink=.073*max(0.,1.-abs(2.*pitch-1.));
            float phase=a*.63661977+drift-.113*float(j);
            arc+=openings(phase+.5*path,ink)-openings(phase-.5*path,ink);
          }
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.88,.87,.85)*transfer,weight*clamp(arc/path,0.,1.));
        }
        diffuseColor.rgb=mix(diffuseColor.rgb,enamel*transfer,annulus);
        diffuseColor.rgb=mix(diffuseColor.rgb,innerInk*transfer,liner);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.89,.86,.83)*transfer,keyline);
        diffuseColor.rgb+=vec3(.054,.056,.063)*pin;
        diffuseColor.rgb+=vec3(.30,.298,.29)*(machined-.64*lip)*(1.+.16*lathe)*(1.-.8*lock*spline);
        diffuseColor.rgb=mix(diffuseColor.rgb,collarInk,keeper);
        // Steel axle in a dark lock socket. The retaining collar is
        // a thin band on the socket and leaves the nut exposed.
        float axle=ringCoverage(r,.011,px);
        diffuseColor.rgb*=1.-.81*ringCoverage(r,.048,px);
        diffuseColor.rgb+=vec3(.45,.44,.40)*axle;
        diffuseColor.rgb*=1.-.985*air;
        diffuseColor.rgb += vec3(0.16,0.14,0.11)*recess*detail*(1.0-smoothstep(0.0014,0.0024,length(bolt)));
        if(inboard) {
          // Dry carbon inside the rim. Keep the fasteners and duct
          // on the non-rotating upright visible in front of this skin.
          float seam=ringCoverage(r-.19,.004,px);
          float seal=ringCoverage(r-.081,.003,px);
          diffuseColor.rgb=vec3(.018,.018,.019)*(.74+.38*dust-.68*seam+.42*seal);
        }
      `)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = inboard ? .548 : clamp(0.34+0.09*dust+0.20*outlet+0.24*vents*ports-0.145*machined-0.054*annulus+0.46*air-0.12*discWet,0.23,0.87);
      `)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor = inboard ? .09 : mix(0.16*(1.-annulus),0.74,clamp(machined+.39*axle,0.0,1.0));
      `)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        if(!inboard) {
          // The vertical axis is fixed to the road as the hub spins.
          float recessLight=.34+.66*smoothstep(.041,.09,r);
          recessLight=mix(recessLight,.96,lock);
          float dome=.49+.62*smoothstep(-.16,.16,hubElevation);
          reflectedLight.indirectDiffuse*=dome*recessLight;
          reflectedLight.indirectSpecular*=dome*mix(.14,.61,recessLight);
          reflectedLight.directDiffuse*=.53+.47*recessLight;
          reflectedLight.directSpecular*=mix(.36,.67,recessLight);
        }
      `);
  };
  return new THREE.Mesh(wheelFairing(true),material);
}
// Direct lighting in Photo and Hyper does not use the night stadium.
const unlitPanels = {
  bankCenter: {value:Array.from({length:8},()=>new THREE.Vector4())},
  bankAxis: {value:Array.from({length:8},()=>new THREE.Vector2())},
};

// The central lamp has three columns behind a dark red lens. The two
// strips on the rear wing share its supply. Integrate the LED pattern
// into a single source once individual emitters become subpixel.
function warningLenses(material) {
  material.color.setHex(0x490b12);
  material.emissive.setHex(0xff1309);
  material.roughness=.235;
  material.onBeforeCompile=shader=>{
    shader.vertexShader="varying vec3 lensPoint;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>","#include <begin_vertex>\n lensPoint=position;");
    shader.fragmentShader="varying vec3 lensPoint;\n"+shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        bool strip=abs(lensPoint.z)>.25;
        vec2 grid=strip ? vec2(0.,(lensPoint.y-.78)*51.5)
                        : vec2(lensPoint.z,lensPoint.y-.345)*40.;
        float pixel=max(.001,length(fwidth(grid))*.5);
        float core=length(fract(grid+.5)-.5);
        float led=1.-smoothstep(.32-pixel,.32+pixel,core);
        led=mix(led,strip ? .64 : .322,smoothstep(.23,.51,pixel));
        float rear=smoothstep(.02,.75,dot(normalize(vNormal),normalize(vViewPosition)));
        // The clear covers on the fifteen diodes reflect the sky even
        // while the warning circuit is off.
        diffuseColor.rgb*=.45+.61*led;
        if(!strip) {
          // Narrow retaining lip. Filter each edge in emitter units.
          float edge=min(1.57-abs(grid.x),2.47-abs(grid.y));
          float bezel=smoothstep(-pixel,pixel,edge)-smoothstep(.12-pixel,.12+pixel,edge);
          diffuseColor.rgb+=vec3(.135,.115,.096)*led + vec3(.55,.48,.29)*bezel;
        }
        totalEmissiveRadiance*=(.06+.94*led)*(.23+.77*rear);
      `);
  };
}

export function detailRig(m, car, wet, noise, lights, hyper, time, printScale=1) {
  const mats = m.mats;
  const design=bodyDesign(car);
  m.drs.position.y-=design.rearDrop*rearBend(rearPin.span);
  const pull=car.exhibition?.name==="Red Bull" || car.exhibition?.name==="McLaren";
  m.shape=(geo,name,lod,pivot)=>{
    if(pivot)return fitBody(geo,design,pivot);
    const panel=car.exhibition ? exhibitionWings(geo) : geo;
    const root=name==="F1_Livery" && car.exhibition ? wingRoots(panel) : panel;
    const source=name==="F1_Livery" ? noseCrown(root) : root;
    return lights ? fitSurface(source,name,design,lod,pull) : fitBody(source,design);
  };
  m.pod=instrumentPod(car,design);
  m.body.add(m.pod);
  m.aerials=m.pod.getObjectByName("Radio aerials");
  if(lights) {
    warningLenses(mats.rain);
    m.fittings=fitAero(m,design,hyper.receiveShadows,fairingMaterial(car.exhibition,printScale));
    hyper.receiveShadows(m.pod);
  }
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
  instruments(m,car.exhibition?.name==="Ferrari" ? print : null,design);
  m.printDetail=active=>{
    if(active && !m.closePrint) {
      m.closePrint=chassisPrint(car,2*printScale);
      print.value=m.closePrint;
      m.fittings?.[0].material.printDetail(m,true);
    } else if(!active && m.closePrint) {
      print.value=m.print;
      m.fittings?.[0].material.printDetail(m,false);
      m.closePrint.dispose();
      m.closePrint=null;
    }
  };
  const trim=car.exhibition && exhibitionTrim(car.exhibition,car.num);
  m.probe=lights ? lightProbe() : null;
  layer(mats.livery,"satin",shader=>{
    shader.uniforms.spoonNose={value:design.spoonWing ? 1 : 0};
    if (!hyper) {
      shader.uniforms.paintWet = wet;
      shader.fragmentShader = "uniform float paintWet;\n"+shader.fragmentShader;
    }
    weatherPaint(shader,noise,lights || unlitPanels,m.stint,print,m.probe,m.trim ? factoryStyle(car).satin : 0,trim);
  });
  for (const mat of [mats.paint,mats.accent,mats.white]) detailPanel(mat,m.stint,wet,false);
  if((trim?.papaya || trim?.bull || car.exhibition?.name==="Aston") && mats.liv) {
    layer(mats.paint,"mirrorPrint",shader=>{
      shader.uniforms.mirrorPrint=mats.liv;
      shader.uniforms.capCentre={value:new THREE.Vector2(.55+mirrorOut,mirrorHeight(design,.743))};
      shader.fragmentShader="uniform sampler2D mirrorPrint; uniform vec2 capCentre;\n"+shader.fragmentShader
        .replace("#include <color_fragment>", `#include <color_fragment>
          // Inboard bracket and stalk retain their factory paint.
          vec2 cap=vec2(sign(panelPos.z)*capCentre.x-panelPos.z,capCentre.y-panelPos.y);
          vec2 logo=vec2(780.,20.)+cap*vec2(884.,694.);
          vec3 film=texture2D(mirrorPrint,clamp(logo,vec2(680.,4.),vec2(880.,36.))/1024.).rgb;
          if(abs(cap.x)<.093 && abs(cap.y)<.042 && panelPos.x>.436 && panelPos.x<.515)
            diffuseColor.rgb=mix(vec3(.014,.015,.021),film,smoothstep(.458,.485,panelPos.x));
        `);
    });
  }
  mats.detailWing = (mat,part,source)=>{
    if(car.exhibition)mat.defines.PW_GP_PRINT=1;
    if(car.exhibition && lights && part==="body") {
      if(source==="F1_Carbon" || source==="F1_Accent")mat.defines.PW_FOIL_PRINT=1;
      if(source==="F1_Paint")mat.defines.PW_ENDPLATE=1;
    }
    // Only the accent mesh carries the DRS print. This also works in
    // the flattened far rig where the flap no longer has its own pivot.
    const foil=m.trim && source==="F1_Accent";
    return detailPanel(mat,m.stint,wet,true,foil ? print : null,!!car.exhibition && foil,design.rearDrop);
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
  seatDriver(m,trim,print,seed,wet,time);
  const cover = wheelDisc(m,wet);
  cover.receiveShadow=true;
  hyper?.receiveShadows(cover);
  m.covers = m.wheels.map(w=>{
    const disc = cover.clone(), side = w.k.endsWith("R") ? 1 : -1;
    if(!w.front)disc.geometry=wheelFairing(false);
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
