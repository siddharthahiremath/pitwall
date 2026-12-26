// NOVA's T-shaped recorder sits on the structural hoop behind the helmet.
// Model the two optical centres and derive the live feeds from those same
// positions, including heave, pitch and roll of the sprung chassis.
import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";
import { bodyDesign, mirrorLift, mirrorOut } from "./bodywork.js";

// Seat the pod just above the airbox. Both barrels and the optics
// use the same datum, including over suspension travel.
const pod = new THREE.Vector3(-0.532,1.10,0);
const lensOffset = 0.111;
// The forward barrel occupies the left half of the transverse pod. Aim
// it back towards the centreline about five metres beyond the airbox.
const lensZ = reverse => reverse ? 0 : -0.07;
const lensY = pod.y+0.011;
const yAxis = new THREE.Vector3(0,1,0);

export function onCar(body,heading,reverse,origin,up,aspect=16/9) {
  const direction=reverse ? -1 : 1;
  const eye=pod.clone();
  eye.x+=direction*lensOffset;
  eye.y=lensY;
  eye.z=lensZ(reverse);
  // Frame the helmet crown and both mirrors at 16:9. Preserve most of
  // the horizontal field on a narrower screen, limiting edge stretch.
  const halfAngle = (reverse ? 56 : 55.8) * Math.PI/360;
  const expand = Math.max(1,1.62/Math.max(0.6,aspect));
  const fov = Math.min(84,Math.atan(Math.tan(halfAngle)*expand)*360/Math.PI);
  return mountedView(body, heading, origin, up, eye,
    new THREE.Vector3(20*direction,reverse ? -1.32 : -3.82,-4*eye.z), fov);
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

// Round only the exposed edges of the cast housings. Both sides, optics
// and the instrument aerials share one draw call and one geometry per cap.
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
function airbox() {
  const vertices=[],indices=[],count=24;
  for(const [depth,radius] of [[-0.099,0.92],[-0.032,1],[-0.009,1],
    [-0.002,0.97],[0,0.928],[-0.004,0.886],[-0.014,0.864],[-0.096,0.75]]) {
    const base=vertices.length/3;
    for(let i=0;i<count;i++) {
      const angle=i*2*Math.PI/count, v=Math.cos(angle);
      const y=0.907+0.103*v*radius;
      const z=0.116*Math.sin(angle)*(1-0.22*v)*radius;
      vertices.push(-0.318-0.45*(y-0.907)+depth,y,z);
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

const variants=new Map();
function components(yellow,design) {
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
  part(airbox(),0x24252a,0,0,0);
  const base=1.006;
  const mast=pod.y-0.039-base;
  part(roundedBox(0.19,0.037,0.112,0.013).rotateZ(0.196),black,pod.x,base,0);
  part(roundedBox(0.106,mast,0.064,0.017),black,pod.x,base+mast/2,0);
  part(roundedBox(0.109,0.052,0.069,0.013),cap,pod.x,pod.y-0.064,0);
  // A thin carbon fin grows out of the sloping engine cover. Its lower
  // contour stays just inside the shell, including on the far mesh.
  const fin=new THREE.Shape();
  fin.moveTo(-0.616,1.013);
  fin.quadraticCurveTo(-1.15,0.968,-2.04+design.sweep,design.tip);
  fin.lineTo(-2.065,0.54);
  fin.lineTo(-2.065,0.501);
  fin.lineTo(-1.48,0.638);
  fin.lineTo(-0.616,0.859);
  fin.closePath();
  const blade=new THREE.ExtrudeGeometry(fin,{
    depth:0.006,bevelThickness:0.002,bevelSize:0.002,bevelSegments:1,curveSegments:6,
  });
  part(mergeVertices(blade),0x252730,0,0,-0.003);
  blade.dispose();
  // The high-visibility lid stops inside the two black end blocks.
  // Both optical centres and the stem stay on their original mounts.
  part(roundedBox(.192,.049,.275,.012),black,pod.x,pod.y-.011,0);
  part(roundedBox(.193,.035,.207,.01),cap,pod.x,pod.y+.024,0);
  for(const z of [-.045,0,.045])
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
      part(new THREE.CylinderGeometry(0.006,0.006,0.006,6),grey,pod.x+dx,base+0.019+dx*0.2,0.033*s);
    }
    // The two castings of the halo meet on a split normal at each
    // shoulder. Seat a tapered collar over the joint on the measured
    // elliptical section. The inner ridge stops the seam catching sun.
    const profile=[[0.032,-0.014],[0.037,-0.010],[0.038,-0.008],
      [0.038,0.006],[0.039,0.007],[0.039,0.009],[0.037,0.011],[0.031,0.013]];
    const collar=new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),40);
    collar.scale(0.85,1,1).rotateZ(Math.PI/2).rotateY(0.528*s);
    part(collar,0x252730,0.397,0.885,0.082*s);
    // Mirror fairing, two bridges over the air gap and the trailing
    // adjusters on the glass. Vary the incidence with the sidepod.
    const mirror=(geo,tint,x,y,z)=>part(geo,tint,x,y+mirrorLift,z+s*mirrorOut);
    mirror(roundedBox(0.091,0.009,0.192,0.004).rotateZ(-design.rake),black,0.468,0.794,0.55*s);
    for (const z of [0.483,0.617]) {
      mirror(new THREE.BoxGeometry(0.031,0.026,0.005),grey,0.466,0.783,z*s);
      mirror(new THREE.CylinderGeometry(0.0038,0.0038,0.004,6).rotateZ(Math.PI/2),alloy,0.435,0.77,z*s);
    }
    mirror(roundedBox(0.072,0.041,0.005,0.002).rotateZ(-design.rake),black,0.471,0.778,0.64*s);
    mirror(roundedBox(0.08,0.01,0.193,0.004).rotateZ(0.14),black,0.469,0.707,0.55*s);
  }
  // Thin whips sit on the sloping nose. Place the short probe off-axis
  // so the air path through it clears the radio antenna's base.
  for(const [x,y,z,h] of [[0.89,0.664,0.048,0.19],[1.037,0.626,-0.055,0.119]]) {
    part(new THREE.CylinderGeometry(0.014,0.022,0.031,10),black,x,y,z);
    part(new THREE.CylinderGeometry(0.0021,0.0035,h,6),grey,x,y+h/2,z);
    part(new THREE.CylinderGeometry(0.005,0.005,0.012,7),black,x,y+h,z);
  }
  // Pressure probe with a forward-facing opening and an insulated shank.
  part(new THREE.CylinderGeometry(0.004,0.008,0.092,8),grey,1.225,0.621,0);
  part(new THREE.CylinderGeometry(0.0054,0.0054,0.065,8).rotateZ(Math.PI/2),alloy,1.254,0.666,0);
  const geo=mergeGeometries(pieces);
  for (const g of pieces) g.dispose();
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.43,metalness:0.24});
  const hardware=new THREE.Mesh(geo,mat);
  hardware.name="Camera pod and probes";
  hardware.castShadow=hardware.receiveShadow=true;
  return hardware;
}

export function instrumentPod(car,design=bodyDesign(car)) {
  const yellow = !!((car.num ?? car.slot ?? 0) & 1);
  if(!variants.has(design)) variants.set(design,new Map());
  const caps=variants.get(design);
  if(!caps.has(yellow)) caps.set(yellow,components(yellow,design));
  return caps.get(yellow).clone();
}
