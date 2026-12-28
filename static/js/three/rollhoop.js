// NOVA's T-shaped recorder sits on the structural hoop behind the helmet.
// Model the two optical centres and derive the live feeds from those same
// positions, including heave, pitch and roll of the sprung chassis.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { bodyDesign, mirrorHeight, mirrorOut } from "./bodywork.js";

// Seat the pod just above the airbox. Both barrels and the optics
// use the same datum, including over suspension travel.
const pod = new THREE.Vector3(-0.532,1.10,0);
const lensOffset = 0.111;
// The forward barrel occupies the left half of the transverse pod.
const lensZ = reverse => reverse ? 0 : -0.07;
const lensY = pod.y+0.011;
const yAxis = new THREE.Vector3(0,1,0);

export function onCar(body,heading,reverse,origin,up,aspect=16/9,team) {
  // Normally the forward sightline meets the centreline 1.60 m ahead.
  // The AT04 has a wider, shallower forward view over its short mirror
  // shells, with the lens aimed almost parallel to the chassis.
  const wide=!reverse && team==="AlphaTauri";
  const direction=reverse ? -1 : 1;
  const eye=pod.clone();
  eye.x+=direction*lensOffset;
  eye.y=lensY;
  eye.z=lensZ(reverse);
  // Frame the helmet crown and both mirrors at 16:9. Preserve most of
  // the horizontal field on a narrower screen, limiting edge stretch.
  const halfAngle = (reverse ? 56 : wide ? 52.1 : 48.1) * Math.PI/360;
  const expand = Math.max(1,(reverse ? 1.62 : 1.77)/Math.max(0.6,aspect));
  const fov = Math.min(84,Math.atan(Math.tan(halfAngle)*expand)*360/Math.PI);
  const sight=wide ? new THREE.Vector3(20,-3.71,.11)
    : new THREE.Vector3(20*direction,reverse ? -1.32 : -6.19,-12.5*eye.z);
  return mountedView(body,heading,origin,up,eye,sight,fov);
}

// The eye, sightline and up vector must share the same local frame. Filtering
// only the eye in world space makes the halo bounce against the dashboard.
export function mountedView(body, heading, origin, up, eye, sight, fov) {
  const world = v => heading.isQuaternion ? v.applyQuaternion(heading) : v.applyAxisAngle(yAxis,heading);
  const rotate = v => world(v.applyQuaternion(body.quaternion));
  const want = rotate(eye).add(world(body.position.clone())).add(origin);
  const target = rotate(sight).add(want);
  rotate(up.set(0, 1, 0));
  return {want, target, fov};
}

// Round only the exposed edges of the cast housings.
function roundedBox(width,height,depth,radius) {
  const g=new THREE.BoxGeometry(width,height,depth,4,4,4);
  const inner=new THREE.Vector3(width,height,depth).multiplyScalar(0.5).addScalar(-radius);
  const min=inner.clone().negate();
  const p=new THREE.Vector3(), c=new THREE.Vector3();
  const {position,normal}=g.attributes;
  for(let i=0;i<position.count;i++) {
    p.fromBufferAttribute(position,i);
    c.copy(p).clamp(min,inner);
    p.sub(c).normalize();
    normal.setXYZ(i,p.x,p.y,p.z);
    p.multiplyScalar(radius).add(c);
    position.setXYZ(i,p.x,p.y,p.z);
  }
  return g;
}

// A rolled intake around the triangular opening above the headrest.
// Sweep from the shell around the leading edge and back into the duct.
// Rake the upper edge back under the forward barrel, clear of its view.
// A rounded triangular throat carried by a blade behind the seat.
// Stations run from the top to the lower return on the right hand side.
const throat=[
  [1.029,0],[1.024,.010],[1.012,.016],[.977,.031],[.944,.045],
  [.910,.059],[.874,.074],[.843,.085],[.829,.085],[.820,.078],
  [.815,.065],[.813,.036],[.813,0],
];
const ringSize=2*(throat.length-1);
function airbox(narrow,twin) {
  const vertices=[],indices=[],count=ringSize;
  // The insert with two vanes turns into a dark duct in front of the
  // original liner. Keep the split surfaces away from the rolled lip.
  const lining=twin ? [[-.021,.83],[-.022,.001]] : [[-.096,.75]];
  for(const [depth,radius] of [[-.099,.92],[-.032,1],[-.009,1],
    [-.002,.97],[0,.928],[-.004,.886],[-.014,.864],...lining]) {
    const base=vertices.length/3;
    for(let i=0;i<count;i++) {
      if(narrow) {
        const [height,span]=throat[Math.min(i,count-i)];
        const y=.887+(height-.887)*radius;
        vertices.push(-.255-.54*(y-.82)+depth,y,(i<count/2 ? span : -span)*radius);
      } else if(twin) {
        const a=i*2*Math.PI/count,c=Math.cos(a);
        // The 1.008 m crown clears the lower edge of the onboard lens.
        const y=.918+.09*c*radius;
        const z=.11*Math.sin(a)*(1-.042*c+.28*c*c)*radius;
        vertices.push(-.28-.351*(y-.917)+depth,y,z);
      } else {
        const angle=i*2*Math.PI/count, v=Math.cos(angle);
        const y=0.907+0.103*v*radius;
        const z=0.116*Math.sin(angle)*(1-0.22*v)*radius;
        vertices.push(-0.318-0.45*(y-0.907)+depth,y,z);
      }
      if(base) {
        const a=base+i,b=base+(i+1)%count;
        indices.push(a-count,b-count,a,b-count,b,a);
      }
    }
  }
  const shell=new THREE.BufferGeometry();
  shell.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  shell.setAttribute("uv",new THREE.Float32BufferAttribute(new Float32Array(vertices.length/3*2),2));
  shell.setIndex(indices);
  shell.computeVertexNormals();
  return shell;
}

const aerials=[[.89,.664,.048,.302],[1.037,.626,-.031,.291]];
// Two loop aerials on different nose profiles. Both feet rest on the
// crown just beyond the race number.
const loopSpan=.022;
const maranelloLoop={x:1.596,y:.566};
const miltonLoop={x:1.385,y:.588};
// The steel shafts taper to 2.2 mm. A solid triangle mesh blinks out
// between samples on a long pan. Integrate each shaft's cross section
// over the raster pixel, before the camera resolves depth and motion.
function whips(loop) {
  const vertices=[],uv=[],indices=[],axes=[];
  for(const [x,y,z,h] of aerials) {
    const i=vertices.length/3;
    for(const dy of [.01,h+.0115])for(const side of [-1,1]) {
      vertices.push(x,y+dy,z);
      axes.push(0,1,0);
      uv.push(side,h+.0115-dy);
    }
    indices.push(i,i+1,i+2,i+2,i+1,i+3);
  }
  if(loop) {
    // A continuous strip with a shared tangent through the bend.
    // Negative V records a constant radius instead of a distance
    // to one of the aerial tips.
    const path=[[-loopSpan,0],[-.020,.076],[-.019,.084],[-.015,.092],
      [-.009,.099],[0,.104],[.009,.099],[.015,.092],[.019,.084],[.020,.076],[loopSpan,0]];
    for(let j=0;j<path.length;j++) {
      const [z,y]=path[j], a=path[Math.max(j-1,0)], b=path[Math.min(j+1,path.length-1)];
      const dz=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dy,dz);
      const i=vertices.length/3;
      for(const side of [-1,1]) {
        vertices.push(loop.x,loop.y+y,z);
        axes.push(0,dy/length,dz/length);
        uv.push(side,-.00126);
      }
      if(j)indices.push(i-2,i-1,i,i,i-1,i+1);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("normal",new THREE.Float32BufferAttribute(axes,3));
  geo.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(indices);
  const mat=new THREE.MeshStandardMaterial({
    color:0x44444a,roughness:.57,metalness:.18,transparent:true,
    // Blend light while replacing the background's motion tag.
    blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,
    blendDst:THREE.OneMinusSrcAlphaFactor,blendSrcAlpha:THREE.OneFactor,
    blendDstAlpha:THREE.ZeroFactor
  });
  mat.onBeforeCompile=shader=>{
    shader.vertexShader="varying vec2 wire;\n"+shader.vertexShader
      .replace("#include <beginnormal_vertex>",`
        vec3 eye=(cameraPosition-modelMatrix[3].xyz)*mat3(modelMatrix)-position;
        vec3 face=eye-normal*dot(eye,normal);
        vec3 objectNormal=face/max(length(face),.00001);
      `)
      .replace("#include <begin_vertex>",`
        float depth=abs((modelViewMatrix*vec4(position,1.)).z);
        float halfSpan=.0027+.004*depth/projectionMatrix[1][1];
        wire=vec2(uv.x*halfSpan,uv.y);
        vec3 transformed=position+cross(normal,objectNormal)*wire.x;
      `);
    shader.fragmentShader="varying vec2 wire;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 pixel=max(vec2(.000001),fwidth(wire));
        float sleeve=1.-smoothstep(.023-.5*pixel.y,.023+.5*pixel.y,wire.y);
        float radius=mix(.0011+.0033*wire.y,.0025,sleeve);
        if(wire.y<0.){sleeve=0.;radius=-wire.y;}
        float area=min(2.*radius,radius+.5*pixel.x-abs(wire.x));
        if(area<=.008*pixel.x)discard;
        diffuseColor.a=clamp(area/pixel.x,0.,1.);
        diffuseColor.rgb*=1.-.73*sleeve;
      `);
  };
  const mesh=new THREE.Mesh(geo,mat);
  mesh.name="Radio aerials";
  return mesh;
}

// Outlined vinyl on the raised W15 fin. The faces share a draw with the
// probe hardware, but the two sets of digits read in opposite X directions.
function finNumbers(number) {
  const paths={
    4:[
      [[.29,0],[.66,0],[.66,.55],[.76,.55],[.76,.75],[.66,.75],[.66,1],[.41,1],[.41,.75],[0,.75],[0,.55]],
      [[.41,.21],[.20,.55],[.41,.55]],
    ],
    6:[
      [[.68,.23],[.44,.23],[.43,.19],[.35,.16],[.26,.2],[.22,.37],[.34,.31],[.53,.31],[.66,.37],[.72,.5],[.72,.79],[.67,.92],[.56,1],[.15,1],[.04,.93],[0,.8],[0,.26],[.06,.09],[.18,0],[.55,0],[.66,.07]],
      [[.26,.55],[.31,.5],[.43,.5],[.47,.55],[.47,.75],[.43,.8],[.31,.8],[.26,.75]],
    ],
    3:[
      [[.01,.25],[.06,.09],[.16,0],[.57,0],[.67,.06],[.72,.16],[.72,.36],[.62,.49],[.72,.59],[.72,.84],[.65,.96],[.56,1],[.14,1],[.04,.94],[0,.82],[0,.70],[.24,.70],[.27,.79],[.43,.79],[.47,.75],[.47,.63],[.43,.59],[.26,.59],[.26,.4],[.43,.4],[.47,.36],[.47,.24],[.43,.2],[.28,.2],[.24,.26]],
    ]
  };
  const pos=[], index=[];
  for(const face of [-1,1])for(let i=0;i<2;i++)for(const path of paths[String(number)[i]]) {
    const start=pos.length/3;
    for(let j=0;j<path.length;j++) {
      const [x,y]=path[j], n=path.length;
      const [x0,y0]=path[(j+n-1)%n], [x1,y1]=path[(j+1)%n];
      const prev=new THREE.Vector2(y0-y,x-x0).normalize();
      const next=new THREE.Vector2(y-y1,x1-x).normalize();
      const miter=prev.add(next).normalize();
      const bevel=.037/Math.max(.52,miter.dot(next));
      for(const k of [-bevel,bevel]) {
        const v=y+k*miter.y;
        pos.push(-1.51+face*.111*(x+k*miter.x+.19*(.5-v)+.88*i-.80),
          .843-.113*v, .0065*face);
      }
      const a=start+2*j, b=start+2*((j+1)%n);
      // Reflecting X already reverses the normal on the far side.
      index.push(a,a+1,b,b,a+1,b+1);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(new Float32Array(pos.length/3*2),2));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

const variants=new Map();
function components(yellow,design,mercedes,twin) {
  const pieces=[];
  const black=0x17191e, grey=0x4e4e50, alloy=0x8f8a84, glass=0x101626;
  const cap=yellow ? 0xe2ef1e : 0x212228;
  function part(g,colour,x,y,z) {
    const count=g.attributes.position.count, tint=new THREE.Color(colour);
    const colors=new THREE.BufferAttribute(new Float32Array(count*3),3);
    for(let i=0;i<count;i++) colors.setXYZ(i,tint.r,tint.g,tint.b);
    g.setAttribute("color",colors);
    g.translate(x,y,z);
    pieces.push(g);
  }
  const narrow=design.narrowIntake;
  const loop=narrow ? maranelloLoop : twin ? miltonLoop : null;
  const inlet=airbox(narrow,twin);
  part(inlet,twin ? 0xffb207 : mercedes ? 0xc51b30 : narrow ? 0x5a5050 : 0x24252a,0,0,0);
  if(twin) {
    const lining=inlet.getAttribute("color");
    for(let i=5*ringSize;i<lining.count;i++) {
      const value=i<6*ringSize ? .026 : i<7*ringSize ? .009 : .001;
      lining.setXYZ(i,value,value,value*1.22);
    }
    for(const s of [-1,1]) {
      part(roundedBox(.014,.172,.004,.001).rotateX(-s*.238).rotateZ(.338),0x323137,
        -.299,.918,s*.038);
      // The two pads reach into the tub behind the visor hinge.
      // Roll the painted return over their upper and outer edges.
      const z=s*.184;
      part(roundedBox(.138,.205,.105,.021).rotateZ(-.09),0xffb109,-.236,.713,z);
      part(roundedBox(.082,.182,.083,.016).rotateZ(-.09),0x14233c,-.195,.714,z);
      for(const i of [-1,1]) {
        const mark=new THREE.Shape();
        mark.moveTo(.003,.012);
        mark.lineTo(.008,.017);
        mark.lineTo(.026,0);
        mark.lineTo(.009,-.017);
        mark.lineTo(.003,-.012);
        mark.closePath();
        const decal=new THREE.ShapeGeometry(mark).rotateY(Math.PI/2);
        if(i<0)decal.rotateX(Math.PI);
        part(decal.rotateZ(-.09),0xe5e6e7,-.1494,.757,z);
      }
    }
  }
  const base=1.006;
  const mast=pod.y-(narrow ? .015 : .039)-base;
  part(roundedBox(0.19,0.037,narrow ? .051 : .112,0.013).rotateZ(0.196),black,pod.x,base,0);
  part(roundedBox(0.106,mast,narrow ? .038 : .064,0.017),black,pod.x,base+mast/2,0);
  if(!narrow)part(roundedBox(0.109,0.052,0.069,0.013),cap,pod.x,pod.y-0.064,0);
  // A thin carbon fin grows out of the sloping engine cover. Its lower
  // contour stays just inside the shell, including on the far mesh.
  const fin=new THREE.Shape();
  fin.moveTo(-0.616,1.013);
  if(mercedes)fin.bezierCurveTo(-1.109,1.009,-1.465,.875,-1.914,.782);
  else fin.quadraticCurveTo(-1.15,0.968,-2.04+design.sweep,design.tip);
  fin.lineTo(-2.065,0.54);
  fin.lineTo(-2.065,0.501);
  fin.lineTo(-1.48,0.638);
  fin.lineTo(-0.616,0.859);
  fin.closePath();
  const blade=new THREE.ExtrudeGeometry(fin,{
    depth:0.006,bevelThickness:0.002,bevelSize:0.002,bevelSegments:1,curveSegments:6,
  });
  part(mergeVertices(blade),mercedes ? 0x14141b : 0x252730,0,0,-0.003);
  if(mercedes)part(finNumbers(yellow ? 44 : 63),yellow ? 0xd9ed1a : 0x00abec,0,0,0);
  blade.dispose();
  // The high-visibility lid stops inside the two black end blocks.
  // Both optical centres and the stem stay on their original mounts.
  part(roundedBox(.192,narrow ? .032 : .049,.275,.012),black,pod.x,pod.y-(narrow ? .005 : .011),0);
  part(roundedBox(.193,.035,.207,.01),cap,pod.x,pod.y+.024,0);
  for(const z of narrow ? [0] : [-.045,0,.045])
    part(new THREE.CylinderGeometry(.004,.009,.018,7),black,pod.x-.032,pod.y+.049,z);
  for(const side of [-1,1]) {
    part(roundedBox(.191,.039,.034,.008),black,pod.x,pod.y+.021,.120*side);
    part(roundedBox(.004,.011,.021,.001),grey,pod.x+.096,pod.y+.022,.120*side);
  }
  for(const s of [-1,1]) {
    const end=pod.x+s*lensOffset, z=lensZ(s<0);
    part(new THREE.CylinderGeometry(0.034,0.036,0.026,16).rotateZ(Math.PI/2),
      black,end-s*0.011,lensY,z);
    part(new THREE.CylinderGeometry(0.023,0.023,0.006,16).rotateZ(Math.PI/2),
      glass,end+s*0.004,lensY,z);
    part(roundedBox(0.046,0.017,0.006,0.0025),alloy,pod.x,pod.y-0.018,0.137*s);
    for(const dx of [-0.062,0.062]) {
      part(new THREE.CylinderGeometry(0.006,0.006,0.006,6),grey,pod.x+dx,base+0.019+dx*0.2,(narrow ? .015 : .033)*s);
    }
    // The narrow shell carries the probes directly on the lower duct.
    if(!narrow) {
      part(new THREE.CylinderGeometry(0.012,0.019,0.055,12).rotateX(s*Math.PI/2),
        black,-0.39,0.954,0.102*s);
      part(new THREE.CylinderGeometry(0.0125,0.0125,0.004,12).rotateX(Math.PI/2),
        grey,-0.39,0.954,0.124*s);
    }
    // Carbon backing lip and the adjusters at the edge of the glass.
    const mirror=(geo,tint,x,y,z)=>part(geo,tint,x,mirrorHeight(design,y),z+s*mirrorOut);
    for (const z of [0.483,0.617]) {
      mirror(new THREE.CylinderGeometry(0.0038,0.0038,0.004,6).rotateZ(Math.PI/2),alloy,0.435,0.77,z*s);
    }
    mirror(roundedBox(0.074,0.006,0.16,0.002).rotateZ(0.04),black,0.466,0.713,0.55*s);
  }
  // Slender aerials on the sloping nose. Their tips rise above the
  // bridge in the forward camera, one on each side of the post.
  for(const [x,y,z] of aerials) {
    part(new THREE.CylinderGeometry(0.014,0.022,0.031,10),black,x,y,z);
  }
  if(design.narrowIntake) {
    // Rear-facing pod under the brow. The foot overlaps the carbon
    // tube, clear of the steering wheel and the opening above it.
    const x=.439,y=.843,r=.013;
    part(roundedBox(.041,.027,.026,.006),black,x+.01,y+.01,0);
    const barrel=(at,len,rad,ink)=>part(new THREE.CylinderGeometry(rad,rad,len,24)
      .rotateZ(Math.PI/2),ink,x+at,y,0);
    barrel(0,.04,r,black);
    barrel(-.02,.002,.79*r,0x2d2c31);
    barrel(-.021,.002,.70*r,0x08090c);
    barrel(-.022,.0015,.46*r,glass);
  }
  if(loop)for(const side of [-1,1])
    part(new THREE.CylinderGeometry(.003,.0045,.009,8),alloy,loop.x,loop.y,loopSpan*side);
  // Pressure probe with a forward-facing opening and an insulated shank.
  part(new THREE.CylinderGeometry(0.004,0.008,0.092,8),grey,1.225,0.621,0);
  part(new THREE.CylinderGeometry(0.0054,0.0054,0.065,8).rotateZ(Math.PI/2),alloy,1.254,0.666,0);
  const geo=mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.43,metalness:0.24});
  const hardware=new THREE.Mesh(geo,mat);
  hardware.name="Camera pod and probes";
  hardware.add(whips(loop));
  hardware.castShadow=hardware.receiveShadow=true;
  return hardware;
}

export function instrumentPod(car,design=bodyDesign(car)) {
  const mercedes=car.exhibition?.name==="Mercedes";
  const twin=car.exhibition?.name==="Red Bull";
  const yellow = twin ? +car.num===11 : mercedes ? +car.num===44 :
    car.exhibition?.name==="McLaren" ? +car.num===4 : !!((car.num ?? car.slot ?? 0) & 1);
  if(!variants.has(design)) variants.set(design,new Map());
  const caps=variants.get(design);
  const key=Number(yellow)+(mercedes ? 2 : twin ? 4 : 0);
  if(!caps.has(key)) caps.set(key,components(yellow,design,mercedes,twin));
  return caps.get(key).clone();
}
