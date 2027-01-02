// The mesh of the safety fence covers only a small fraction of each pixel
// on a long lens. Integrate both sets of wires over the pixel instead of
// cutting holes with an alpha test. Keep the load-bearing steel in 3D.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Rolled shoulders and an open top, with the inner wall falling into
// shadow. Sidewall stripes are mapped by height rather than profile index.
export function tyreStack() {
  const profile = [[0.334,0],[0.34,0.95],[0.327,0.99],[0.285,1.005],
    [0.199,1.0],[0.179,0.974],[0.178,0.74],[0,0.73]];
  const g = new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 12);
  const {uv} = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const j = i % profile.length;
    uv.setY(i, j > 4 ? 0.001 : Math.min(0.997, profile[j][1]));
  }
  return g;
}

function wireMaterial() {
  const mat=new THREE.MeshStandardMaterial({
    color:0x717782,metalness:0.33,roughness:0.63,
    transparent:true,side:THREE.DoubleSide,depthWrite:false,
  });
  mat.forceSinglePass=true;
  mat.onBeforeCompile=shader=>{
    shader.vertexShader="varying vec2 fence;\n"+shader.vertexShader
      .replace("#include <begin_vertex>","#include <begin_vertex>\nfence=uv;");
    shader.fragmentShader=`
      varying vec2 fence;
      // Integral of a periodic pulse train. A pixel spanning several
      // diamonds converges to the actual fraction occupied by wire.
      vec2 strands(vec2 x) {
        return floor(x)*0.031 + min(fract(x),vec2(0.031));
      }
    `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      vec2 diamond=vec2(fence.x+fence.y,fence.x-fence.y)/0.17;
      vec2 fw=max(vec2(0.012),fwidth(diamond));
      vec2 wire=clamp((strands(diamond+0.5*fw)-strands(diamond-0.5*fw))/fw,0.0,1.0);
      diffuseColor.a=(wire.x+wire.y-wire.x*wire.y)*0.87;
    `);
  };
  return mat;
}

// A post, knee, inclined arm, cable clamps and kick plate share one
// instanced draw. Local +Z points inwards, towards the track.
function steelwork() {
  const parts=[];
  function bar(x,y,z,w,h,d,angle=0) {
    parts.push(new THREE.BoxGeometry(w,h,d).rotateX(angle).translate(x,y,z));
  }
  bar(0,1.173,-0.091,0.282,0.036,0.224);
  bar(0,2.462,-0.077,0.088,2.73,0.113);
  bar(0,1.395,-0.077,0.143,0.46,0.154);
  bar(0,4.061,0.132,0.078,0.728,0.101,0.631);
  for (const y of [1.36,2.24,3.16,3.78]) bar(0,y,-0.036,0.139,0.067,0.127);
  bar(0,4.337,0.342,0.112,0.076,0.163,0.631);
  const geometry=mergeGeometries(parts);
  for(const part of parts) part.dispose();
  return geometry;
}

export function catchFence(scene,runs) {
  const panels=[], cables=[], posts=[];
  for(const [points,closed,side] of runs) {
    const n=points.length;
    if(n<2) continue;
    const along=[];
    let arclength=0, next=0;
    for(let i=0;i<n+(closed?1:0);i++) {
      const [x,y]=points[i%n];
      if(i) arclength+=Math.hypot(x-points[i-1][0],y-points[i-1][1]);
      const a=points[closed?(i+n-1)%n:Math.max(0,i-1)];
      const b=points[closed?(i+1)%n:Math.min(n-1,i+1)];
      const angle=Math.atan2(b[1]-a[1],b[0]-a[0])+(side<0?Math.PI:0);
      along.push({x,z:-y,u:arclength,dx:Math.sin(angle),dz:Math.cos(angle)});
      if (i<n && (arclength>=next || (!closed && i===n-1))) {
        posts.push(new THREE.Matrix4().makeRotationY(angle).setPosition(x,0,-y));
        next=arclength+5.5;
      }
    }
    function span(profile) {
      const pos=[],uv=[],indices=[];
      for(let i=0;i<along.length;i++) {
        const {x,z,u,dx,dz}=along[i];
        for(let j=0;j<profile.length;j++) {
          const [y,r]=profile[j], b=pos.length/3, a=b-profile.length;
          pos.push(x+r*dx,y,z+r*dz); uv.push(u,y);
          if(i && j) indices.push(a-1,b-1,b,b,a,a-1);
        }
      }
      const g=new THREE.BufferGeometry();
      g.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
      g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
      g.setIndex(indices);
      g.computeVertexNormals();
      return g;
    }
    // A folded cap over the concrete wall supports each base plate and
    // stays visible from both sides, including above the catch fence.
    cables.push(span([[1.042,0.028],[1.13,0.028],[1.16,0.01],[1.16,-0.32],[1.13,-0.36],[1.02,-0.36]]));
    panels.push(span([[1.14,0],[3.78,0],[4.34,0.408]]));
    for (const [y,r] of [[1.36,0],[2.24,0],[3.16,0],[3.78,0],[4.337,0.408]]) {
      cables.push(span([[y-0.012,r],[y+0.012,r]]));
    }
  }
  if(!posts.length) return;
  const steel=new THREE.MeshStandardMaterial({color:0x868a8b,roughness:0.57,metalness:0.34,side:THREE.DoubleSide});
  const uprights=new THREE.InstancedMesh(steelwork(),steel,posts.length);
  posts.forEach((m,i)=>uprights.setMatrixAt(i,m));
  const web=new THREE.Mesh(mergeGeometries(panels),wireMaterial());
  const tension=new THREE.Mesh(mergeGeometries(cables),steel);
  web.userData.noAO=true;
  tension.userData.noAO=true;
  tension.receiveShadow=true;
  uprights.receiveShadow=true;
  scene.add(uprights,tension,web);
  for(const g of [...panels,...cables]) g.dispose();
}
