// Non-spinning wheel brows and the returned front edge of the cockpit.
// These share the fitting batches, including their steering and heave.
import * as THREE from "three";
import { hpRoundel } from "./grid-paint.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// The carbon shroud fits inside the existing 218 mm rim bore. The
// cooling annulus is left open. Both this surface of revolution and the
// wheel fairing fit in one mesh. The asymmetric inlet stays on the upright.
const fairings=new Map();
export function wheelFairing(front) {
  if(fairings.has(front))return fairings.get(front);
  // Inside out: centre lock, machined collar, recessed fasteners, carbon
  // fairing, outlet annulus and exposed rim.
  const profile = [[0,.026],[.011,.026],[.013,.024],[.014,.019],[.016,.018],
    [.018,.015],[.023,.015],[.024,.018],[.03,.018],[.033,.015],
    [.034,-.004],[.046,-.004],[.055,-.005],[.063,-.016],[.071,-.019],
    [.078,-.016],[.083,-.008],[.087,.001],[.092,.005],[.103,.007],
    [.129,.010],[.154,.009],[.169,.007],[.179,.003],[.184,-.004],
    [.187,-.013],[.192,-.014],[.197,-.006],[.202,-.005],[.21,-.006],
    [.214,-.011],[.220,-.01],[.223,-.004],[.226,-.004],[.231,-.01]];
  // Use the plain return of the rim as the datum for the drum.
  // Increasing radius faces the inboard skin towards the suspension.
  const seat=front ? -.159-.146 : -.205-.194;
  const shroud=[[.033,.036],[.041,.013],[.048,.008],[.075,.006],
    [.084,-.001],[.15,-.002],[.18,.001],[.189,.008],[.194,.008],
    [.207,.001],[.212,.003],[.214,.009],[.214,.064]];
  const face=new THREE.LatheGeometry(profile.reverse().map(([r,d])=>new THREE.Vector2(r,d)),72);
  const drum=new THREE.LatheGeometry(shroud.map(([r,d])=>new THREE.Vector2(r,d+seat)),48);
  const both=mergeGeometries([face,drum]).rotateX(Math.PI/2);
  face.dispose();
  drum.dispose();
  fairings.set(front,both);
  return both;
}

// Both strips have a rolled edge. Keep the bends in the geometry so they
// catch the light as the car passes a tower or drives into a shadow.
function loft(profiles,steps,point,reverse=false) {
  const xyz=[],uv=[],indices=[];
  for(let j=0;j<=steps;j++) {
    for(const profile of profiles) {
      const [x,y,z,u,v]=point(j/steps,profile);
      xyz.push(x,y,z);
      uv.push(u/768,v/256);
    }
    if(!j)continue;
    for(let k=0;k<profiles.length-1;k++) {
      const a=(j-1)*profiles.length+k,b=a+profiles.length;
      if(reverse)indices.push(a,a+1,b,b,a+1,b+1);
      else indices.push(a,b,a+1,b,b+1,a+1);
    }
  }
  // Close each cut face with its own normals. The brow's section is
  // concave where it folds below the tyre shoulder.
  if(profiles[0][0]===profiles.at(-1)[0] && profiles[0][1]===profiles.at(-1)[1]) {
    const ring=profiles.slice(0,-1).map(([x,y])=>new THREE.Vector2(x,y));
    const faces=THREE.ShapeUtils.triangulateShape(ring,[]);
    for(const end of [0,steps]) {
      const start=xyz.length/3;
      for(let k=0;k<ring.length;k++) {
        const i=(end*profiles.length+k)*3;
        xyz.push(xyz[i],xyz[i+1],xyz[i+2]);
        uv.push(80/768,17/256);
      }
      for(const [a,b,c] of faces) {
        if(reverse!==(end>0))indices.push(start+a,start+b,start+c);
        else indices.push(start+c,start+b,start+a);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(xyz,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Relative to the lower ball joint. Leave space for the hot tread and
// sidewall under compression. Turn the lip down inboard of the tyre.
export function wheelBrow(side) {
  const profile=[
    [-.058,.326],[-.058,.356],[-.054,.371],[-.047,.382],[-.035,.392],[-.019,.399],
    [.002,.405],[.023,.409],[.043,.412],[.066,.414],[.078,.414],[.080,.413],
    [.078,.411,true],[.042,.406,true],[.003,.399,true],[-.017,.393,true],[-.032,.386,true],[-.042,.378,true],
    [-.048,.368,true],[-.051,.356,true],[-.051,.326,true],[-.058,.326,true],
  ];
  return loft(profile,30,(t,[z,r,under])=>{
    const angle=1.29+t*1.08;
    const taper=Math.pow(Math.abs(2*t-1),6);
    const width=z-0.046*taper*THREE.MathUtils.smoothstep(z,-0.04,0.08);
    const radius=r-.004*taper;
    const u=80+side*THREE.MathUtils.clamp((z-0.013)*965,-59,59);
    // Fold the UV back into bare carbon at the very tip. A radial
    // threshold also picks up the underside of a cambered vane.
    const lead=angle-1.29;
    const top=angle<1.951 ? 18+lead*(40+216*lead) : 139+(angle-1.951)*359;
    const v=under ? 17 : Math.min(236,top);
    return [Math.cos(angle)*radius,0.17+Math.sin(angle)*radius,width*side,u,v];
  },side<0);
}

// The overhanging top skin shades the glass from the camera above the
// driver. Keep the return above the driver's sightline through the mirror.
export function mirrorCap(side,rake) {
  const section=[
    [0.367,0.782,252],[0.358,0.778,252],[0.352,0.768,252],
    [0.347,0.760,252],[0.340,0.759,252],[0.335,0.762,251],
    [0.334,0.780,249],[0.336,0.791,247],[0.341,0.796,245],
    [0.356,0.799,243],[0.386,0.802,238],[0.432,0.803,230],
    [0.462,0.802,226],[0.482,0.795,224],[0.497,0.780,223],
    [0.501,0.765,223],[0.487,0.772,222],[0.458,0.786,222],
    [0.429,0.788,222],[0.380,0.785,252],[0.367,0.782,252],
  ];
  return loft(section,26,(f,[x,y,v])=>{
    const span=f*2-1, edge=span**8;
    // Curl the back towards the driver, sweeping the outboard tip
    // forward. The eye is inboard of the lens. The painted return is
    // outside the sightline from the helmet across the whole glass.
    const aft=1-THREE.MathUtils.smoothstep(x,.338,.438);
    const outer=(1+side*span)*.5;
    const sweep=aft*(-.042+.044*outer+.031*edge*(.34+.66*outer)+.016*outer**4);
    const hem=(.007+.010*(1-outer))*(1-THREE.MathUtils.smoothstep(y,.759,.79));
    return [x+sweep,y+aft*hem-.004*edge+(.428-x)*.25*(rake-.14),
      0.55*side+0.085*span,336+151*span,v];
  });
}

// Only the outside of the driver's helmet has a continuous crown.
// The inner liner has nearly the same coordinates and reversed normals.
// Round the upper shell and split shared edges there, tapering to the
// existing visor seal and trim. Keep the original UV-free panel shader.
function helmetShell(source) {
  const {position:p, normal:n,skyAccess:sky}=source.attributes;
  const center=new THREE.Vector3(-.084,.736,0);
  const radius=new THREE.Vector3(.152,.1446,.117);
  const pos=Array.from(p.array), norm=Array.from(n.array);
  const access=sky ? Array.from(sky.array) : null;
  const roll=[],vertices=new Map(),faces=[];
  const a=new THREE.Vector3(),b=new THREE.Vector3(),surface=new THREE.Vector3();
  function bend(i,w) {
    a.fromArray(pos,i*3).sub(center).divide(radius);
    surface.copy(a).normalize().divide(radius).normalize();
    b.fromArray(norm,i*3);
    if(w===undefined) {
      const exterior=THREE.MathUtils.smoothstep(surface.dot(b),.6,.89);
      w=exterior*THREE.MathUtils.smoothstep(pos[3*i+1],.756,.805);
    }
    roll[i]=w;
    if(!w)return;
    const r=a.length();
    a.multiplyScalar(1+w*(1/r-1)).multiply(radius).add(center).toArray(pos,3*i);
    b.lerp(surface,w).normalize().toArray(norm,3*i);
  }
  for(let i=0;i<p.count;i++)bend(i);
  function split(i,j) {
    if(!roll[i] || !roll[j])return -1;
    const k=Math.min(i,j)*p.count+Math.max(i,j);
    if(vertices.has(k))return vertices.get(k);
    const v=pos.length/3;
    vertices.set(k,v);
    for(const target of [pos,norm])for(let c=0;c<3;c++)
      target.push(.5*(target[3*i+c]+target[3*j+c]));
    if(access)access.push(Math.round(.5*(access[i]+access[j])));
    bend(v,.5*(roll[i]+roll[j]));
    return v;
  }
  // A triangle can have zero, one or three edges with both ends on
  // the dome. Share the midpoint with the neighbour in either winding.
  const index=source.index.array;
  for(let t=0;t<index.length;t+=3) {
    const i=index[t],j=index[t+1],k=index[t+2];
    const ij=split(i,j),jk=split(j,k),ki=split(k,i);
    if(ij>=0 && jk>=0)faces.push(i,ij,ki, ij,j,jk, ki,jk,k, ij,jk,ki);
    else if(ij>=0)faces.push(i,ij,k, ij,j,k);
    else if(jk>=0)faces.push(j,jk,i, jk,k,i);
    else if(ki>=0)faces.push(k,ki,j, ki,i,j);
    else faces.push(i,j,k);
  }
  const g=new THREE.BufferGeometry().setIndex(faces);
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("normal",new THREE.Float32BufferAttribute(norm,3));
  if(access)g.setAttribute("skyAccess",new THREE.Uint8BufferAttribute(access,1,true));
  return g;
}

// Ridges on the helmet follow the mould of the NOVA shell. Join the
// intake lip and two outlet ramps to the existing draw so they inherit
// its paint, pivot, visor cutaway and the same shadow pass.
const crests=new WeakMap();
export function helmetVents(source) {
  if(!source.index)return source;
  if(crests.has(source))return crests.get(source);
  function skin(x,z) {
    const r=1-((x+0.084)/0.152)**2-(z/0.117)**2;
    return 0.736+0.1446*Math.sqrt(Math.max(0,r));
  }
  const inlet=[
    [-.074,-.004],[-.070,.001],[-.058,.004],[-.045,.0055],
    [-.039,.0054],[-.038,.0038],[-.045,.003],[-.048,-.004],[-.074,-.004],
  ];
  const outlet=[
    [-.176,-.004],[-.177,.000],[-.188,.001],[-.189,.003],
    [-.176,.008],[-.159,.007],[-.136,.004],[-.113,-.0002],[-.11,-.004],[-.176,-.004],
  ];
  const vents=[loft(inlet,14,(t,[x,h])=>{
    const u=t*2-1,z=.014*u;
    return [x,skin(x,z)+h-.004*u**6,z,0,0];
  })];
  for(const side of [-1,1]) {
    vents.push(loft(outlet,18,(t,[x,h])=>{
      const u=t*2-1,z=.045*side+.022*u;
      x+=.02*u*side+.011*u**6;
      return [x,skin(x,z)+h-.006*u**6,z,0,0];
    }));
  }
  const base=helmetShell(source);
  for(const g of vents) {
    g.deleteAttribute("uv");
    if(source.attributes.skyAccess) {
      const access=new Uint8Array(g.attributes.position.count);
      for(let i=0;i<access.length;i++) access[i]=Math.round(110+103*Math.max(0,g.attributes.normal.getY(i)));
      g.setAttribute("skyAccess",new THREE.BufferAttribute(access,1,true));
    }
  }
  const result=mergeGeometries([base,...vents]);
  crests.set(source,result);
  return result;
}

export function cockpitRim() {
  // Span coordinates are symmetric about the centre post. Tuck both
  // corners into the existing shell and keep the return ahead of the
  // steering wheel. The far edge meets the shell below the pitot.
  const rows=[
    [0.030,-0.036,216],[0.004,-0.020,216],[-0.004,-0.011,216],
    [-0.003,-0.004,217],[0,0,207],[0.01,0.002,202],[0.04,0.004,182],
    [0.09,0.006,148],[0.15,0.005,107],[0.20,0.002,72],
    [0.25,-0.004,38],[0.29,-0.018,28],[0.32,-0.054,20],
  ];
  return loft(rows,40,(s,[dx,dy,v])=>{
    const k=s*2-1;
    return [0.543-0.086*k*k+dx,0.692-0.018*k*k-0.047*k**6+dy,0.267*k,336+153*k,v];
  });
}

// The cockpit edge rolls down into the sidepod. Wrap the inner edge
// back inside the padded flange, keeping the driver's arms and shoulder
// opening clear. Span runs from the headrest to the scuttle.
export function cowling(side) {
  const section=[
    [-.024,.536,0],[-.025,.626,.01],[-.024,.661,.016],
    [-.020,.67,.027],[-.012,.671,.043],[.002,.67,.086],[.021,.667,.146],
    [.061,.661,.343],[.084,.657,.461],[.106,.648,.576],
    [.123,.633,.659],[.138,.612,.741],[.155,.594,.819],
    [.181,.582,.906],[.203,.567,.96],[.218,.535,1],
  ];
  return loft(section,27,(t,[lateral,h,k])=>{
    const rear=1-THREE.MathUtils.smoothstep(t,0,.37);
    const front=THREE.MathUtils.smoothstep(t,.63,1);
    const root=.274-.024*rear-.048*front;
    // The outer skin widens and rises under the mirror vane. Leave
    // the pad and the inner edge in their original positions.
    const x=-.195+.747*t-.139*k*front;
    const y=h+.018*front-.018*k*rear+.016*rear*(1-k)+.039*k;
    const z=root+lateral*(1-.18*front)+.042*k;
    return [x,y,z*side,640+side*(k-.17)*152,12+132*(1-t)];
  },side>0);
}

// Pad the inner return where the shoulder belts enter the tub. Keep
// the upright foam edge inside the outer laminate all the way forward.
export function cockpitPad(side) {
  const rim=[[-.025,.476],[-.046,.542],[-.046,.636],
    [-.044,.658],[-.038,.668],[-.030,.671],[-.024,.672],
    [-.017,.664],[-.014,.63],[-.012,.548],[-.025,.476]];
  return loft(rim,28,(t,[lateral,h])=>{
    const rear=1-THREE.MathUtils.smoothstep(t,0,.37);
    const front=THREE.MathUtils.smoothstep(t,.63,1);
    const root=.274-.024*rear-.048*front;
    const inset=.055*THREE.MathUtils.smoothstep(t,.815,.972);
    return [-.195+.747*t,h+.018*front+.016*rear-inset,
            (root+lateral*(1-.18*front))*side,0,0];
  },side>0);
}

// Wide, thin inboard support below the mirror. Put the return under
// the glass so it cannot intrude on the driver's reflected sightline.
export function mirrorVane(side) {
  const section=[
    [.352,-.024,79],[.343,-.015,77],[.341,-.008,75],
    [.348,-.003,73],[.371,0,68],[.429,.002,47],[.492,0,26],
    [.518,-.006,17],[.518,-.011,16],[.498,-.015,19],
    [.445,-.022,28],[.366,-.025,77],[.352,-.024,79],
  ];
  return loft(section,22,(t,[x,y,v])=>{
    const h=.632+.064*THREE.MathUtils.smoothstep(t,0,.27)+.019*t;
    const chord=1.033-.116*t-.311*t*t;
    return [.460+(x-.441)*chord,h+y*(.81+.19*t),(.223+.324*t)*side,
            640+111*side*(2*t-1),157+1.08*v];
  },side<0);
}

// One small atlas for the fittings shared by teammates. The unprinted
// parts sample the white corner and keep their original vertex colours.
const finishes=new Map();
export function fairingMaterial(team,scale=1) {
  const key=(team?.name ?? "stock")+":"+scale;
  if(finishes.has(key))return finishes.get(key);
  const sheet=document.createElement("canvas");
  sheet.width=768*scale; sheet.height=256*scale;
  const ctx=sheet.getContext("2d");
  ctx.scale(scale,scale);
  ctx.fillStyle="#ffffff"; ctx.fillRect(0,0,768,256);
  ctx.fillStyle="#24242b"; ctx.fillRect(12,8,500,248);
  ctx.fillStyle=team?.body ?? "#282932"; ctx.fillRect(168,8,336,201);
  ctx.fillStyle="#121419"; ctx.fillRect(168,213,336,3);
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  const text=(label,x,y,size,width,ink)=>{
    ctx.font="900 "+size+"px Arial, sans-serif";
    ctx.fillStyle=ink;
    ctx.fillText(label,x,y,width);
  };
  ctx.fillStyle=team?.name==="McLaren" ? team.band : team?.body ?? "#212329";
  ctx.fillRect(512,0,256,256);
  ctx.fillStyle="rgba(0,0,0,.55)";
  ctx.fillRect(609,8,1,136);
  ctx.fillRect(678,8,1,136);
  if(team?.name==="Ferrari") {
    ctx.save();
    ctx.translate(640,54);
    ctx.scale(1.87,.69);
    text("°", -7.2,-1.5,9,5,"#f9b149");
    text("C",1,0,15,12,"#fffdf7");
    text("CELSIUS",0,9.5,5.4,21,"#fffdf7");
    ctx.restore();
    ctx.save();
    ctx.fillStyle="#fffaf8";
    ctx.translate(640,209);
    ctx.scale(1,1.42);
    ctx.font="italic 900 19px Georgia";
    ctx.fillText("Riva",0,0,58);
    ctx.restore();
    ctx.fillStyle="#fafaff";
    ctx.beginPath();ctx.ellipse(80,138,55,49,0,0,Math.PI*2);ctx.fill();
    hpRoundel(ctx,80,138,51,45);
    text("PERONI",336,126,47,222,"#f0ebe4");
    text("NASTRO AZZURRO",336,152,15,199,"#f0ebe4");
    text("0.0%",336,182,34,109,"#f0ebe4");
  } else if(team) {
    ctx.fillStyle=team.band;
    ctx.fillRect(22,110,116,8);
    text(team.halo,80,141,37,106,"#faf9f7");
    text(team.engine,336,145,44,200,team.ink);
    ctx.fillStyle=team.accent;
    ctx.fillRect(262,179,148,4);
  }
  for(const sign of [-1,1]) {
    const x=336+sign*121;
    ctx.fillStyle="#15161a"; ctx.fillRect(x,39,1,159);
    for(const y of [100,183]) {
      ctx.fillStyle="#211f22"; ctx.beginPath(); ctx.arc(x,y,4,0,Math.PI*2); ctx.fill();
      ctx.fillStyle="#c2c2bb"; ctx.fillRect(x-2,y-1,4,1);
    }
  }
  ctx.fillStyle=team?.body ?? "#24252a";
  ctx.fillRect(168,221,336,34);
  if(team) {
    ctx.save();
    if(team.name==="Ferrari") {
      ctx.translate(336,234);
      ctx.scale(5.4,.56);
      text("VGW",-9.8,0,10.8,25,team.ink);
      text("PLAY",13,0,9,19,team.accent);
    } else {
      ctx.translate(336,236);
      ctx.scale(3.5,.94);
      text(team.halo,0,0,9,65,team.name==="AlphaTauri" ? team.band : team.ink);
    }
    ctx.restore();
  }
  if(team?.name==="Ferrari" || team?.name==="McLaren") {
    // Follow the leading turn over the tyre. Limit paint to the upper
    // skin so a stripe can't bleed onto the underside of the vane.
    const ferrari=team.name==="Ferrari";
    ctx.fillStyle=ferrari ? team.accent : team.body;
    ctx.fillRect(19,20,122,3);
    if(ferrari) {
      ctx.fillStyle=team.body;
      ctx.fillRect(19,23,122,4);
      ctx.fillStyle="#f0ece6";
      ctx.fillRect(19,27,122,1.5);
    }
  }
  const map=new THREE.CanvasTexture(sheet);
  map.colorSpace=THREE.SRGBColorSpace;
  map.flipY=false;
  map.anisotropy=8;
  const mat=new THREE.MeshStandardMaterial({map,vertexColors:true,roughness:0.435,metalness:0.16});
  mat.onBeforeCompile=shader=>{
    shader.vertexShader="attribute vec4 surface; varying vec4 fittingSurface;\n"+shader.vertexShader
      .replace("#include <color_vertex>","#include <color_vertex>\n fittingSurface=surface;");
    shader.fragmentShader="varying vec4 fittingSurface;\n"+shader.fragmentShader
      .replace("#include <roughnessmap_fragment>","float roughnessFactor=fittingSurface.x;")
      .replace("#include <metalnessmap_fragment>","float metalnessFactor=fittingSurface.y;")
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        // The exposed, unpolished carbon over the tyre has a rough
        // resin surface. Mask steep grazing reflections on the turned lip.
        material.specularF90*=1.-.82*fittingSurface.z;
        material.specularColor*=1.-.66*fittingSurface.z;
      `)
      .replace("#include <aomap_fragment>", `#include <aomap_fragment>
        // Recesses between the mirror arm and the cockpit, and the
        // turned edges of the wheel brows, see very little sky. Keep
        // the moving sun and its shadows independent of that opening.
        float opening=clamp(fittingSurface.w*1.10,0.,1.);
        reflectedLight.indirectDiffuse*=.17+.83*opening;
        reflectedLight.indirectSpecular*=.06+.94*opening;
      `);
  };
  finishes.set(key,mat);
  return mat;
}
