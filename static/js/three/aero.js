// Close-range carbon and fasteners in NOVA's local frame (metres).
// The front upright rotates around its own kingpin. The wing and floor
// travel with the sprung body. Each assembly is a single shared mesh.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { bodyGeometry, bodyProfiles, fitBody, fitPoint, rearPin } from "./bodywork.js";
import { cockpitRim, cowling, cockpitPad, mirrorVane, wheelBrow, mirrorCap, helmetVents } from "./fairings.js";

const carbon=0x1c1c20, edge=0x414149, dark=0x090b0e, alloy=0x908c85;
const clip=0x5a5654, blade=0x696665, resin=0x282727, reflector=0xb6c5cc, caliper=0x55504a, brow=0xeeeeed;
const finish=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.49,metalness:0.28});
const bodies=new WeakMap(), uprights=new Map();

// Use connectivity to identify each element even where its projection
// overlaps the next. The physical slots are lofted in the exported mesh.
const printedFoils=new WeakMap();
// The plan view of one foil overlaps the next. Unroll the chord of
// each separate section into a strip of the exhibition sheet, following
// its actual sweep near the endplate. Distances are in NOVA metres.
function wingChord(upper,lead,x,span) {
  if(lead<2.1 || lead>2.8 || span<.27 || span>.97)return 0;
  const s=THREE.MathUtils.clamp((span-.28)/.68,0,1);
  const r=s*s, tip=r*r*r;
  let rear,front,start,width;
  if(upper) {
    rear=2.168-.018*r-.018*tip;front=2.273-.021*r-.008*tip;
    start=341;width=22;
  } else if(lead<2.42) {
    rear=2.248-.023*r-.006*tip;front=2.379-.026*r;
    start=365;width=22;
  } else if(lead<2.63) {
    rear=2.354-.026*r;front=2.517-.020*r;
    start=389;width=21;
  } else {
    rear=2.492-.021*r;front=2.782-.042*s;
    start=412;width=39;
  }
  return (start+width*THREE.MathUtils.clamp((x-rear)/(front-rear),0,1))/180;
}
// The fixed 280 mm of each flap belongs to the nose, on the other
// side of a material seam. Carry the foil's paint into the same slot
// on the nose moulding before applying the team's camber and flex.
const printedRoots=new WeakMap();
export function wingRoots(source) {
  if(printedRoots.has(source))return printedRoots.get(source);
  const p=source.attributes.position;
  const chart=new THREE.BufferAttribute(new Uint16Array(2*p.count),2,true);
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i);
    if(x<2.14 || x>2.79)continue;
    const span=Math.abs(p.getZ(i)), y=p.getY(i);
    if(span<.09 || span>.286 || y>.36)continue;
    // Overlapping chords are separated by height in the unloaded
    // section. Interpolate through the fillet into the crash box.
    const upper=x<2.248 || (x<2.273 && y>.25);
    const second=x<2.354 || (x<2.38 && y>.167);
    const third=x<2.491 || (x<2.518 && y>.105);
    const lead=upper ? 2.273 : second ? 2.379 : third ? 2.517 : 2.782;
    const edge=.148-.055*THREE.MathUtils.smoothstep(x,2.31,2.6);
    const t=THREE.MathUtils.smoothstep(span,edge,edge+.041);
    // The projection covers less than three metres forward. Store
    // the station and its weight together in four bytes per vertex.
    if(t>0)chart.setXY(i,wingChord(upper,lead,x,.28)/3,t);
  }
  const g=new THREE.BufferGeometry().setIndex(source.index);
  for(const [key,a] of Object.entries(source.attributes))g.setAttribute(key,a);
  g.setAttribute("rootPrint",chart);
  printedRoots.set(source,g);
  return g;
}

function printFoils(source,upper) {
  if(printedFoils.has(source))return printedFoils.get(source);
  const p=source.attributes.position,index=source.index;
  if(!index)return source;
  const root=Int32Array.from({length:p.count},(_,i)=>i);
  const find=i=>{
    while(root[i]!==i) {root[i]=root[root[i]]; i=root[i];}
    return i;
  };
  for(let i=0;i<index.count;i+=3) {
    const a=find(index.getX(i));
    root[find(index.getX(i+1))]=a;
    root[find(index.getX(i+2))]=a;
  }
  const edge=new Float32Array(p.count);
  for(let i=0;i<p.count;i++) {
    const id=find(i);
    edge[id]=Math.max(edge[id],p.getX(i));
  }
  const stations=new Float32Array(p.count);
  for(let i=0;i<p.count;i++) {
    const lead=edge[find(i)];
    const width=Math.abs(p.getZ(i));
    stations[i]=wingChord(upper,lead,p.getX(i),width);
  }
  const result=new THREE.BufferGeometry().setIndex(index);
  result.setAttribute("wingPrint",new THREE.BufferAttribute(stations,1));
  for(const [key,a] of Object.entries(source.attributes))result.setAttribute(key,a);
  printedFoils.set(source,result);
  return result;
}

// Relative targets move with both shadow and beauty passes. The body
// owns the inner pivots. The ends of the six carbon links follow the
// two uprights independently, including over a kerb. NOVA models the
// links as straight sections with a single ring of points at each end.
const flexed=new WeakSet();
const travelScale=.04;
function flexibleParts(geo) {
  if(flexed.has(geo))return geo;
  flexed.add(geo);
  const p=geo.attributes.position;
  const target=()=>new THREE.BufferAttribute(new Float32Array(p.count*3),3);
  let wing,left,right;
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i),span=Math.abs(p.getZ(i)),y=p.getY(i);
    if(x>1.38 && x<1.8 && span>.48 && span<.742 && y>.145 && y<.60) {
      left??=target();
      right??=target();
      (p.getZ(i)<0 ? left : right).setY(i,travelScale);
    }
    if(x<2.06 || span<=.27 || y>.45)continue;
    const u=THREE.MathUtils.clamp((span-.27)/.72,0,1);
    const flap=1-THREE.MathUtils.smoothstep(x,2.14,2.6);
    wing??=target();
    wing.setY(i,-u*u*(.006+.005*flap));
  }
  if(wing || left) {
    geo.morphTargetsRelative=true;
    geo.morphAttributes.position=wing ? [wing] : [];
    if(left)geo.morphAttributes.position.push(left,right);
    geo.computeBoundingSphere();
  }
  return geo;
}

// Compare the aligned upright with the sprung body at the middle of
// the kingpin. Their transforms share the same car frame (metres).
function jointTravel(wheel,heave,roll,pitch) {
  const z=Math.sign(wheel.at.z)*.6675;
  const lean=wheel.hub.rotation.x;
  const lift=wheel.hub.position.y-z*Math.sin(lean)+wheel.at.y*(Math.cos(lean)-1);
  return (lift-heave-wheel.at.x*pitch+z*roll)/travelScale;
}

function driveLinks(mesh,pressure,left,right) {
  const weights=mesh.morphTargetInfluences;
  if(!weights)return;
  // A wing contributes one target, the axle contributes a pair.
  // The fittings carry all three, other meshes may have just one set.
  if(weights.length!==2)weights[0]=pressure;
  if(weights.length>=2) {
    weights[weights.length-2]=left;
    weights[weights.length-1]=right;
  }
}

export function articulateFront(m) {
  const {rotation,position}=m.body;
  const roll=Math.sin(rotation.x),pitch=Math.sin(rotation.z);
  const left=jointTravel(m.wheels[0],position.y,roll,pitch);
  const right=jointTravel(m.wheels[1],position.y,roll,pitch);
  const pressure=m.load.value.x;
  driveLinks(m.fittings[0],pressure,left,right);
  for(const piece of m.lodMeshes[m.lod])driveLinks(piece,pressure,left,right);
}

// The arms and rack are baked in their working positions. The spring
// link alone swaps ends between a push-rod and pull-rod chassis. Limit
// the rotation to its two rings and their caps on both detailed rigs.
const links=new WeakMap();
function pullRod(source) {
  if(links.has(source))return links.get(source);
  const {index,attributes}=source,{position:p,normal:n}=attributes;
  const rings=new Uint8Array(p.count);
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i);
    if(x<1.45 || x>1.56)continue;
    const y=p.getY(i),z=Math.abs(p.getZ(i));
    if(Math.abs(z-.19)<.004 && Math.abs(y-.430)<.013)rings[i]=1;
    if(Math.abs(z-.702)<.004 && Math.abs(y-.207)<.013)rings[i]=1;
  }
  const selected=new Set();
  for(let i=0,count=index?.count ?? p.count;i<count;i+=3) {
    const a=index ? index.getX(i) : i;
    if(!rings[a])continue;
    const b=index ? index.getX(i+1) : i+1,c=index ? index.getX(i+2) : i+2;
    if(rings[b] && rings[c])selected.add(a).add(b).add(c);
  }
  if(!selected.size) {
    links.set(source,source);
    return source;
  }
  const result=new THREE.BufferGeometry().setIndex(index);
  for(const [key,attribute] of Object.entries(attributes))result.setAttribute(key,attribute);
  const pos=p.clone(),normal=n.clone(),cos=Math.cos(.915),sin=Math.sin(.915);
  for(const i of selected) {
    const side=Math.sign(p.getZ(i)),y=p.getY(i)-.43,z=Math.abs(p.getZ(i))-.19;
    pos.setY(i,.235+cos*y+sin*z);
    pos.setZ(i,side*(.19-sin*y+cos*z));
    normal.setY(i,cos*n.getY(i)+side*sin*n.getZ(i));
    normal.setZ(i,cos*n.getZ(i)-side*sin*n.getY(i));
  }
  result.setAttribute("position",pos);
  result.setAttribute("normal",normal);
  links.set(source,result);
  return result;
}

export function* fitSurface(geo,name,design,lod,pull=false) {
  if(name==="HLM_Livery" && lod===0)return helmetVents(geo);
  if(lod===2)return bodyGeometry(geo,design);
  const foil=name==="LIVW_F1_Carbon" || name==="LIVW_F1_Accent";
  const carbon=name.startsWith("NOVA_") || name==="Rig fittings";
  const source=foil ? printFoils(geo,name==="LIVW_F1_Accent")
    : carbon && pull ? pullRod(geo) : geo;
  return flexibleParts(yield* fitBody(source,design));
}

// Sweep a closed profile across the stations. Split the end caps at the
// crease and give each adjoining face equal weight on the skin. Otherwise
// a long flat panel can flip the normal on the short return of the roll.
function rolledFoil(section,stations,side,project,bow=0) {
  const count=section.length, vertices=[], indices=[];
  for(const station of stations) {
    const offset=vertices.length/3;
    for(let i=0;i<count;i++) {
      const [u,v]=section[i];
      vertices.push(...project(station,u,v));
      if(offset) {
        const a=offset+i,b=offset+(i+1)%count;
        indices.push(a-count,b-count,a,a,b-count,b);
      }
    }
  }
  const outline=section.map(([u,v])=>new THREE.Vector2(u,v-bow*4*u*(1-u)));
  const reversed=THREE.ShapeUtils.isClockWise(outline);
  const caps=THREE.ShapeUtils.triangulateShape(outline,[]);
  for(const end of [false,true]) {
    const start=end ? (stations.length-1)*count*3 : 0, base=vertices.length/3;
    vertices.push(...vertices.slice(start,start+3*count));
    for(const [a,b,c] of caps) {
      if(end===reversed)indices.push(base+a,base+c,base+b);
      else indices.push(base+a,base+b,base+c);
    }
  }
  // Mirror the same diagonals on both sides, including the caps.
  if(side<0)for(let i=0;i<indices.length;i+=3) {
    const b=indices[i+1];
    indices[i+1]=indices[i+2];
    indices[i+2]=b;
  }
  const g=new THREE.BufferGeometry();
  const p=new THREE.Float32BufferAttribute(vertices,3);
  const n=new THREE.BufferAttribute(new Float32Array(vertices.length),3);
  const a=new THREE.Vector3(),b=a.clone(),c=a.clone();
  for(let i=0;i<indices.length;i+=3) {
    a.fromBufferAttribute(p,indices[i]);
    b.fromBufferAttribute(p,indices[i+1]).sub(a);
    c.fromBufferAttribute(p,indices[i+2]).sub(a);
    const face=b.cross(c).normalize();
    for(let j=i;j<i+3;j++) {
      const k=indices[j];
      a.fromBufferAttribute(n,k).add(face);
      n.setXYZ(k,a.x,a.y,a.z);
    }
  }
  g.setAttribute("position",p);
  g.setAttribute("normal",n);
  g.setAttribute("uv",new THREE.Float32BufferAttribute(new Float32Array(p.count*2),2));
  g.setIndex(indices);
  g.normalizeNormals();
  return g;
}

function assembly() {
  const pieces=[], colour=new THREE.Color(), up=new THREE.Vector3(0,1,0);
  function part(g,tint,x=0,y=0,z=0,printed=false) {
    if(!printed)g.attributes.uv.array.fill(0);
    colour.setHex(tint);
    const n=g.attributes.position.count;
    const rgb=new THREE.BufferAttribute(new Float32Array(n*3),3);
    // Carbon skins and machined pins share a draw, but each has its
    // own specular lobe. Keep the finish constant per piece.
    const surface=new THREE.Uint8BufferAttribute(new Uint8Array(n*4),4,true);
    const metal=tint===clip || tint===alloy || tint===reflector || tint===caliper;
    // Abrasion dulls the deck fasteners and the edges of the strakes.
    const roughness=tint===clip ? 0.555 : metal ? .365 : tint===blade ? 0.455
      : tint===resin ? 0.361 : tint===edge ? .49 : printed ? (tint===brow ? .52 : .325) : .565;
    for(let i=0;i<n;i++) {
      rgb.setXYZ(i,colour.r,colour.g,colour.b);
      surface.setXYZW(i,roughness,metal ? .82 : .035,tint===brow ? 1 : 0,1);
    }
    g.setAttribute("surface",surface);
    g.setAttribute("color",rgb);
    g.translate(x,y,z);
    pieces.push(g);
  }
  function rod(from,to,r,tint,tip=r,segments=6) {
    const a=new THREE.Vector3(...from), b=new THREE.Vector3(...to);
    const d=b.clone().sub(a);
    const geo=new THREE.CylinderGeometry(tip,r,d.length(),segments,1);
    geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up,d.normalize()));
    a.lerp(b,0.5);
    part(geo,tint,a.x,a.y,a.z);
  }
  // A profiled carbon sheet with thickness along Z.
  function plate(path,z,width,tint) {
    const outline=new THREE.Shape(path.map(([x,y])=>new THREE.Vector2(x,y)));
    const solid=new THREE.ExtrudeGeometry(outline,{depth:width,bevelEnabled:false});
    part(mergeVertices(solid),tint,0,0,z-width*0.5);
    solid.dispose();
  }
  // Sweep a closed section along the span, keeping an actual rolled edge
  // and a dark underside visible through the inlet. Each station supplies
  // the centre line, chord and incidence of the lip at that span.
  function lip(stations,tint,bow=0) {
    const outline=[[1,0],[.964,.48],[.86,.9],[.51,1],[.09,.49],[.009,.184],
      [0,0],[.011,-.101],[.15,-.23],[.77,-.63],[.94,-.49]];
    const side=Math.sign(stations[0][2]);
    const g=rolledFoil(outline,stations,side,([x,y,z,chord,rise],u,v)=>
      [x+chord*u,y+rise*u+v*.006-4*bow*u*(1-u),z],bow/.006);
    part(g,tint);
  }
  function finishGeometry() {
    const result=mergeGeometries(pieces);
    for(const g of pieces) g.dispose();
    return result;
  }
  return {part,rod,plate,lip,finishGeometry};
}

// The straight tie rod runs between two deformed mounts. Fitting
// the sleeve to the curved nose itself makes it bend off the rod.
function steeringCovers(skin,design) {
  const {rod,finishGeometry}=assembly();
  const a=fitPoint(design,1.805,.364,.198),b=fitPoint(design,1.685,.421,.656);
  for(const side of [-1,1]) {
    const at=t=>{
      const p=a.clone().lerp(b,t);
      return [p.x,p.y,side*p.z];
    };
    rod(at(.055),at(.079),.022,carbon,.024,12);
    rod(at(.079),at(.093),.024,caliper,.024,12);
    rod(at(.093),at(.199),.024,edge,.022,12);
    rod(at(.199),at(.207),.022,alloy,.022,12);
    rod(at(.207),at(.293),.022,edge,.020,12);
    rod(at(.293),at(.302),.020,carbon,.016,12);
  }
  // The outboard bearing follows the upright. Each band travels a
  // fraction of that stroke, proportional to its station along the rod.
  const geo=flexibleParts(mergeGeometries([skin,finishGeometry()]));
  const p=geo.attributes.position,axis=b.sub(a),offset=new THREE.Vector3();
  const [left,right]=geo.morphAttributes.position.slice(-2);
  axis.multiplyScalar(travelScale/axis.lengthSq());
  for(let i=skin.attributes.position.count;i<p.count;i++) {
    offset.set(p.getX(i),p.getY(i),Math.abs(p.getZ(i))).sub(a);
    (p.getZ(i)<0 ? left : right).setY(i,offset.dot(axis));
  }
  return geo;
}

// The longitudinal slot follows the moulding on the exported tub. Each
// station gives X, the inboard and outboard radii, and the top and bottom
// of the roll before applying the tunnel deformation in bodyGeometry().
const floorStations=[
  [-1.296,.766,.781,.218,.174],[-1.223,.798,.834,.223,.151],
  [-1.151,.812,.851,.213,.138],[-1.057,.815,.862,.201,.122],
  [-.936,.818,.864,.177,.107],[-.787,.818,.864,.154,.089],
  [-.602,.818,.864,.141,.081],[-.461,.818,.864,.144,.079],
  [-.365,.818,.866,.155,.084],[-.296,.818,.874,.163,.097],
  [-.205,.818,.877,.159,.108],[-.119,.818,.876,.147,.087],
  [-.046,.818,.865,.135,.072],[.031,.818,.853,.146,.066],
  [.101,.817,.845,.155,.064],[.174,.812,.837,.167,.067],
  [.249,.805,.828,.164,.075],[.31,.793,.819,.151,.094],
  [.356,.778,.804,.138,.109],[.389,.759,.781,.135,.117],
];
function floorWing(side) {
  const section=[[0,.86],[.026,.969],[.081,1],[.144,.963],[.205,.884],
    [.260,.756],[.39,.533],[.65,.277],[.842,.208],[.975,.176],[1,.137],
    [.997,.06],[.955,.018],[.842,0],[.628,.095],[.382,.322],[.122,.673]];
  return rolledFoil(section,floorStations,side,([x,start,end,high,low],u,v)=>
    [x,low+(high-low)*v,side*(start+(end-start)*u)]);
}

// The centre of the leading blade hangs beneath the painted nose.
// Stations run from the centreline into the lower surface on each
// side. These dimensions are in the car frame after fitting the shell.
function underNose() {
  const {part,rod,finishGeometry}=assembly();
  const section=[[1,.51],[.986,.71],[.931,.9],[.785,1],[.534,.86],
    [.262,.65],[.057,.354],[0,.238],[.007,.152],[.166,.064],[.477,0],
    [.738,.051],[.908,.167],[.977,.316]];
  // Span, trailing and leading X, datum, thickness and rise in metres.
  const half=[
    [0,2.622,2.842,.040,.029,.022],
    [.044,2.622,2.842,.040,.029,.022],
    [.082,2.627,2.841,.041,.029,.022],
    [.116,2.636,2.839,.044,.029,.021],
    [.149,2.648,2.837,.049,.030,.020],
    [.180,2.658,2.834,.058,.030,.019],
    [.211,2.666,2.832,.068,.030,.017],
    [.245,2.679,2.830,.076,.030,.014],
    [.267,2.684,2.829,.079,.031,.012],
    [.286,2.690,2.828,.081,.030,.011],
    [.316,2.697,2.827,.082,.029,.010],
    [.403,2.696,2.824,.082,.028,.009],
    [.495,2.693,2.815,.080,.027,.008],
    [.555,2.692,2.807,.077,.026,.008],
    [.603,2.692,2.795,.074,.024,.008],
    [.641,2.694,2.779,.073,.021,.008],
    [.672,2.698,2.764,.074,.019,.007],
    [.696,2.703,2.754,.078,.015,.006],
    [.718,2.711,2.748,.083,.010,.005],
    [.741,2.718,2.744,.087,.005,.004],
  ];
  const left=half.slice(1).reverse().map(([z,...row])=>[-z,...row]);
  part(rolledFoil(section,[...left,...half],1,([z,x,end,y,h,rise],u,v)=>
    [x+(end-x)*u,y+h*v+(1-u)*rise,z]),carbon);
  for(const side of [-1,1]) {
    for(const [z,y,x,top] of [[.084,.064,2.788,.109],[.48,.1,2.773,.109]]) {
      rod([x,y-.009,side*z],[x-.009,top,side*(z+.006)],.003,edge,.0027,8);
    }
  }
  return finishGeometry();
}

// Narrow titanium ties take the load at the forward edge, away
// from the adjustment screw sitting further back in the slot.
function flapTies(rod,side) {
  for(const [span,x,lo,top] of [
    [.28,2.378,.15,.179],[.525,2.37,.166,.206],[.783,2.363,.17,.21],
    [.28,2.516,.098,.118],[.555,2.51,.099,.136],[.865,2.495,.107,.145],
  ]) {
    const z=side*span;
    rod([x+.023,lo-.001,z],[x-.008,top+.003,z],.0031,alloy,.003,8);
    rod([x+.021,lo-.002,z],[x+.024,lo+.003,z],.0061,clip,.0049,8);
    rod([x-.007,top+.001,z],[x-.012,top+.005,z],.0061,clip,.005,8);
  }
}

function bodyFittings(design) {
  const {part,rod,plate,lip,finishGeometry}=assembly();
  // Captive screws and a rolled inlet on the removable nose cap.
  // The crash structure widens the opening as the front wing is fitted.
  if(!design.spoonWing) {
    const throat=new THREE.LatheGeometry([
      new THREE.Vector2(.0138,-.012),new THREE.Vector2(.0127,.001),
      new THREE.Vector2(.0119,.0032),new THREE.Vector2(.0106,.0035),
      new THREE.Vector2(.0101,.0026),new THREE.Vector2(.0097,-.007)
    ],24);
    throat.rotateZ(-Math.PI/2).scale(1,1.21,1);
    part(throat,carbon,2.78,.122,0);
  }
  part(cockpitRim(),0xd6d5d4,0,0,0,true);
  for(const side of [-1,1]) {
    if(!design.spoonWing) for(const [x,y,z] of [[2.767,.128,.028],[2.776,.104,.025]]) {
      const k=side*z;
      rod([x-.012,y-.002,k],[x+.0028,y,k],.0055,dark,.0044,10);
      rod([x,y,k],[x+.0036,y,k],.0036,alloy,.0031,10);
    }
    // A bearing through the cut in the carbon return and a short
    // spindle under the Gurney strip. Both move with the endplate.
    const pin=t=>[rearPin.x,rearPin.y,(rearPin.span+t)*side];
    rod(pin(-.014),pin(.017),.005,alloy);
    rod(pin(.005),pin(.025),.011,carbon,.008);
    rod(pin(.025),pin(.027),.006,alloy);
    part(cockpitPad(side),0x202024);
    part(cowling(side),0xe2e1e1,0,0,0,true);
    part(mirrorVane(side),0xdddcdb,0,0,0,true);
    part(mirrorCap(side,design),0xe7e6e5,0,0,0,true);
    // Keep the fins at the sides of the glass. Both attach to the lower
    // lip, wrapping onto the nose of the housing below the top skin.
    plate([[.427,.79],[.428,.72],[.472,.714],[.496,.733],
      [.492,.768],[.473,.793]],.467*side,.004,carbon);
    let end,returnTip;
    if(design.foldedMirrors) {
      end=[[.433,.783],[.429,.751],[.425,.72],[.43,.714]];
      returnTip=[.452,.797];
    } else if(design.shortMirrors) {
      end=[[.435,.787],[.431,.749],[.433,.727],[.441,.714]];
      returnTip=[.447,.793];
    } else {
      end=[[.37,.79],[.382,.753],[.407,.723],[.428,.714]];
      returnTip=[.401,.797];
    }
    plate([...end,[.474,.714],[.496,.733],[.492,.768],[.473,.793],returnTip],
      .633*side,.004,carbon);
    if(design.foldedMirrors) {
      // The outer stay sits on a separate foot on the inlet roll.
      plate([[.224,.573],[.24,.589],[.409,.703],[.443,.724],
        [.478,.723],[.457,.709],[.27,.57]],.624*side,.007,0xad111d);
      plate([[.22,.577],[.233,.593],[.263,.592],[.294,.567]],.624*side,.014,0xa91119);
    } else {
      // Outer tab and inboard adjuster on the 170 mm shell.
      part(new THREE.BoxGeometry(.003,.019,.032),0x2a292c,.499,.749,.603*side);
      part(new THREE.BoxGeometry(.003,.011,.024),reflector,.501,.749,.603*side);
      rod([.496,.747,.493*side],[.502,.747,.493*side],.004,alloy);
    }
    lip([[.491,.714,.466*side,.035,-.008],[.502,.715,.489*side,.063,-.006],
      [.499,.715,.613*side,.06,-.006],[.489,.72,.637*side,.028,-.003]],carbon);
    // Original radiator recess at X=.235, Z=.435..644. The lip, splitter
    // and core are deformed with the skin, including the outer pinch.
    const ext=design.brow;
    lip([[0.312,0.559,0.423*side,0.076,-0.006],
      [0.307,0.558,0.454*side,0.101+ext,-0.012],
      [0.279,0.559,0.518*side,0.11+ext,-0.009],
      [0.252,0.557,0.596*side,0.094+ext*0.71,-0.013],
      [0.237,0.554,0.641*side,0.058,-0.004],
      [0.232,0.551,0.655*side,0.033,0]],carbon);
    lip([[0.32,0.408,0.425*side,0.102,-0.005],[0.31,0.409,0.466*side,0.12,-0.008],
      [0.275,0.409,0.56*side,0.103,-0.01],[0.25,0.407,0.632*side,0.061,-0.005],
      [0.246,0.407,0.655*side,0.032,-0.003]],edge);
    const divider=(0.504+design.rake*0.29)*side;
    plate([[0.239,0.402],[0.304,0.404],[0.341,0.562],[0.239,0.568]],divider,0.004,carbon);
    for(let i=0;i<12;i++)
      part(new THREE.BoxGeometry(0.004,0.132,0.002),0x373539,0.242,0.48,(0.449+i*0.016)*side);
    // Thin return under the shoulder vent, with a folded rim. Leave the
    // blades and the view between them in the original shell unobstructed.
    for(let i=0;i<7;i++) {
      const x=-0.925+i*0.054, y=0.384+0.26*(x+0.93);
      lip([[x,y,side*0.526,0.036,-0.015],[x,y+0.004,side*0.578,0.039,-0.019],
        [x-0.003,y-0.01,side*0.627,0.037,-0.012]],carbon);
    }
    // Seat the separators inside both skins of each slot. Each triple
    // gives the overlap centre and the two blade heights at that span,
    // before the team's camber and the load-dependent flex are applied.
    for(const [span,slots] of [
      [.400,[[2.504,.101,.121],[2.366,.162,.187],[2.260,.245,.273]]],
      [.650,[[2.498,.105,.140],[2.359,.176,.212],[2.254,.262,.294]]],
      [.836,[[2.491,.111,.144],[2.349,.173,.207],[2.244,.248,.278]]],
    ]) {
      const z=side*span;
      for(const [i,[x,low,high]] of slots.entries()) {
        const slope=[.36,.59,.94][i];
        plate([[x+.015,low-.015*slope],[x+.002,high],
          [x-.013,high+.002],[x-.003,low+.003*slope]],z,.008,carbon);
        part(new THREE.BoxGeometry(.005,.006,.012),alloy,x,(high+low)/2,z);
      }
    }
    if(design.spoonWing)flapTies(rod,side);
    // Screw jack at the inboard end of each flap.
    const z=0.371*side;
    rod([2.355,0.162,z],[2.203,0.30,z],0.013,edge,0.008);
    rod([2.215,0.29,z],[2.185,0.333,z],0.005,alloy);
    rod([2.20,0.314,z],[2.188,0.339,z],0.011,carbon);
    // Scuff strip, endplate foot, flick and fastener line.
    plate([[2.12,0.03],[2.817,0.03],[2.826,0.066],[2.73,0.052],[2.32,0.053],[2.12,0.076]],
      side*0.981,0.009,carbon);
    plate([[2.123,0.039],[2.806,0.034],[2.786,0.042],[2.29,0.052],[2.124,0.073]],
      side*0.983,0.032,edge);
    // The dive plane wraps across the endplate. Embed the root
    // in the skin, then roll the loaded edge down away from it.
    lip([[2.122,.252,side*.978,.429,-.079],[2.126,.251,side*.987,.417,-.078],
      [2.155,.247,side*.997,.355,-.073],[2.193,0.240,side*1.003,.257,-.054]],carbon,.022);
    for(const x of [2.23,2.674])
      part(new THREE.CylinderGeometry(.005,.006,.01,6).rotateX(Math.PI/2),alloy,x,.044,.995*side);
    // Small floor fences turn the incoming air around the front
    // contact patch. Close the inboard foot with a short rolled lip.
    plate([[2.33,.091],[2.524,.054],[2.699,.062],[2.734,.084],
      [2.659,.086],[2.556,.092],[2.443,.13],[2.353,.168],[2.307,.167]],.779*side,.006,carbon);
    // Each station starts on the trailing side of the roll. Follow
    // the swept leading edge (X=2.75 to 2.74) up to the end plate.
    lip([[2.632,.067,.778*side,.105,.012],[2.614,.066,.827*side,.121,.012],
      [2.597,.069,.881*side,.135,.013],[2.579,.070,.949*side,.149,.015],
      [2.565,.073,.966*side,.165,.016],[2.563,.08,.981*side,.17,.016]],carbon);
    part(floorWing(side),resin);
    // The inlet fence ends ahead of the exposed, swept deflectors.
    plate([[.439,.071],[.408,.155],[.372,.162],[.236,.127],
      [.026,.078],[.047,.067]],side*.753,.009,carbon);
    for(let i=0;i<4;i++) {
      const x=-.061-.082*i, y=.12+.011*i;
      lip([[x,y-.01,side*.814,.057,.005],
        [x-.011,y+.028,side*.843,.077,.012],
        [x-.044,y+.058,side*.865,.072,.013],
        [x-.078,y+.049,side*.89,.067,.011]],blade);
    }
    // Formed brackets hold the edge wing clear of the main floor.
    for(const [x,y] of [[.221,.157],[.036,.143],[-.495,.143],[-.78,.154],[-1.041,.198]]) {
      lip([[x-.015,y-.009,side*.789,.03,.006],[x-.013,y+.005,side*.812,.029,.006],
        [x-.014,y-.007,side*.824,.029,.004],
        [x-.013,y-.026,side*.834,.027,.004]],clip);
      rod([x,y+.002,.817*side],[x,y+.013,.824*side],.0065,clip,.006,8);
      rod([x,y+.013,.824*side],[x,y+.015,.826*side],.003,dark);
    }
    // Flush fasteners follow the outer return on the inboard floor.
    // Both points are on the same deformed shelf as the tunnel lip.
    for(const [x,y] of [[.098,.155],[-.019,.164],[-.149,.168],[-.299,.17],
      [-.47,.172],[-.61,.175],[-.77,.182],[-.94,.197],[-1.06,.212],[-1.15,.221]]) {
      rod([x,y-.006,.794*side],[x,y+.003,.802*side],.0059,alloy,.0044,7);
    }
    // Tension stay to the top of the rear floor and its stud.
    rod([-1.374,0.388,0.232*side],[-1.196,0.19,0.773*side],0.005,edge);
    rod([-1.216,0.202,0.741*side],[-1.196,0.19,0.778*side],0.008,alloy);
    // Inclined barge ahead of the rear tyre and staggered edge slots.
    for(let i=0;i<3;i++) {
      const x=-1.03-i*0.093,y=0.157+i*0.013;
      plate([[x,y],[x-0.02,y+0.038],[x-0.072,y+0.046],[x-0.049,y-0.004]],
        (0.782+0.006*i)*side,0.037,carbon);
    }
    // Both wishbones and the diagonal spring link are already in
    // NOVA's carbon mesh. Only add the exposed ball joint housings.
    for(const [x,y,z] of [[1.54,0.245,0.68],[1.54,0.51,0.666]]) {
      rod([x,y,(z-0.017)*side],[x,y,(z+0.022)*side],0.017,edge,0.014);
      rod([x,y,(z-0.021)*side],[x,y,(z-0.016)*side],0.011,alloy);
    }
    rod([1.727,0.417,0.546*side],[1.688,0.421,0.669*side],0.008,edge,0.006);
    part(new THREE.CylinderGeometry(0.014,0.014,0.026,8),alloy,1.69,0.421,0.66*side);
    // Pickups over the moulded wishbones. The last centimetres of each
    // bearing are bare metal with a smaller dark centre on the cap.
    for(const [x,y,z] of [[1.234,0.436,0.202],[1.244,0.267,0.207],
      [1.711,0.434,0.152],[1.793,0.282,0.154],[-1.963,0.511,0.21],[-2.197,0.503,0.201]]) {
      const shell=new THREE.SphereGeometry(1,12,8).scale(0.052,0.023,0.048).rotateZ(-0.22);
      part(shell,carbon,x,y,z*side);
      rod([x,y,(z+0.037)*side],[x,y,(z+0.049)*side],0.012,alloy);
      rod([x,y,(z+0.049)*side],[x,y,(z+0.05)*side],0.006,dark);
    }
  }
  // Fit the ties with the upper stack. The lower blade is lofted
  // directly between the finished attachment points.
  let skin=bodyGeometry(finishGeometry(),design);
  if(design.spoonWing)skin=mergeGeometries([skin,underNose()]);
  return steeringCovers(skin,design);
}

function upright(side) {
  const {part,rod,plate,finishGeometry}=assembly();
  // Coordinates from the lower ball joint. The duct mouth feeds the gap
  // between the brake drum and the inside rim, without spinning with it.
  const z=-0.085*side;
  const rim=[[0.137,0.108],[0.224,0.127],[0.21,0.235],[0.17,0.245],[0.115,0.22]];
  for(const wall of [-1,1])plate(rim,z+wall*0.035,0.006,carbon);
  plate([[0.14,0.108],[0.224,0.127],[0.224,0.134],[0.136,0.117]],z,0.065,carbon);
  plate([[0.114,0.21],[0.172,0.236],[0.21,0.227],[0.21,0.235],[0.17,0.245],[0.114,0.22]],z,0.065,carbon);
  part(new THREE.BoxGeometry(0.009,0.107,0.065).rotateZ(0.125),dark,0.16,0.178,z);
  for(const y of [0.158,0.184,0.21])
    part(new THREE.BoxGeometry(0.049,0.003,0.065).rotateZ(0.12),edge,0.188-(y-0.18)*0.134,y,z);
  // The machined bell, its fasteners and caliper remain behind the duct.
  // Rim, rotor and outer wheel cover are carried by the existing spin group.
  const bell=new THREE.TorusGeometry(0.134,0.009,6,36);
  part(bell,edge,0,0.17,-0.002*side);
  for(let i=0;i<12;i++) {
    const a=i*Math.PI/6, x=0.128*Math.sin(a), y=0.17+0.128*Math.cos(a);
    rod([x,y,-0.012*side],[x,y,0.025*side],0.005,alloy);
  }
  plate([[-0.153,0.088],[-0.103,0.099],[-0.099,0.246],[-0.148,0.262],
    [-0.178,0.218],[-0.175,0.139]],-0.015*side,0.051,caliper);
  for(const y of [0.125,0.17,0.215])
    rod([-0.142,y,-0.044*side],[-0.142,y,-0.034*side],0.014,edge);
  // Bridge from the brake duct to the underside of the curved brow.
  // The inner lip clears the casing even at the shoulder of the slick.
  part(wheelBrow(side),brow,0,0,0,true);
  plate([[-0.053,0.344],[0.036,0.322],[0.165,0.509],[0.087,0.541],[-0.066,0.537]],
    -0.054*side,0.008,carbon);
  rod([0,0.327,-0.018*side],[0.104,0.519,-0.054*side],0.009,edge);
  return finishGeometry();
}

// The procedural pieces are already in the frame of their parent
// pivot. Store one byte per vertex in the unused surface channel. The
// chassis and each front upright share their geometry across the grid.
const fittingLight=new Map();
function fitVisibility(geo,key) {
  const samples=fittingLight.get(key), attr=geo.attributes.surface;
  if(samples?.length!==attr.count)return;
  for(let i=0;i<attr.count;i++)attr.setW(i,samples[i]/255);
  attr.needsUpdate=true;
}

export function applyFittingLight(buffer) {
  const keys=[...bodyProfiles,-1,1];
  const header=new DataView(buffer);
  const fields=[];
  let offset=4*keys.length;
  for(let i=0;i<keys.length;i++) {
    const count=header.getUint32(4*i,true);
    if(!count || offset+count>buffer.byteLength)throw Error("Invalid fitting visibility");
    fields.push(new Uint8Array(buffer,offset,count));
    offset+=count;
  }
  if(offset!==buffer.byteLength)throw Error("Trailing fitting data");
  for(const [i,key] of keys.entries()) {
    fittingLight.set(key,fields[i]);
    const geo=typeof key==="number" ? uprights.get(key) : bodies.get(key);
    if(geo)fitVisibility(geo,key);
  }
}

function remember(cache,key,geo) {
  fitVisibility(geo,key);
  cache.set(key,geo);
}

export function fitAero(m,design,receive,material=finish) {
  const add=(group,geometry)=>{
    const mesh=new THREE.Mesh(geometry,material);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.matrixAutoUpdate=false;
    receive(mesh);
    group.add(mesh);
    return mesh;
  };
  if(!bodies.has(design)) remember(bodies,design,bodyFittings(design));
  const fittings=[add(m.body,bodies.get(design))];
  for(const wheel of m.wheels) if(wheel.front) {
    const side=wheel.k==="FR" ? 1 : -1;
    if(!uprights.has(side)) remember(uprights,side,upright(side));
    fittings.push(add(wheel.steer,uprights.get(side)));
  }
  return fittings;
}
