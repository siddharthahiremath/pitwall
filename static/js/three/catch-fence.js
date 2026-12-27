// The mesh of the safety fence covers only a small fraction of each pixel
// on a long lens. Integrate both sets of wires over the pixel instead of
// cutting holes with an alpha test. Keep the load-bearing steel in 3D.
import * as THREE from "three";
import { weathering } from "./surfaces.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Rolled shoulders and an open top, with the inner wall falling into
// shadow. Sidewall stripes are mapped by height rather than profile index.
export function tyreStack() {
  const profile=[];
  for(let i=0;i<4;i++) {
    const y=.25*i;
    profile.push([.301,y],[.338,y+.034],[.34,y+.206],[.326,y+.239]);
  }
  profile.push([.285,1.005],[.199,1.0],[.179,.974],[.178,.74],[0,.73]);
  const g = new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 12);
  const {uv} = g.attributes;
  for (let i = 0; i < uv.count; i++) {
    const j = i % profile.length;
    uv.setY(i, j >= 18 ? 0.001 : Math.min(0.997, profile[j][1]));
  }
  return g;
}

// A wide rubber apron holds the stacks together and keeps an arriving
// wheel from snagging on a tyre. Hang it on the surveyed barrier face,
// with a clear gap to the ground and a lip of exposed rubber above it.
export function tyreFacing(runs,seed=0) {
  const vertices=[],coords=[],triangles=[];
  const styles=[[0x16202d,0xd3d3c8],[0x171719,0x232425],[0x104732,0xd6d6cd],
    [0x0a3970,0x0773a0],[0xd6261b,0xdeddd2],[0x18191b,0x202026]];
  const [base,stripe]=styles[(seed>>>14)%styles.length];
  for(const line of runs) {
    let s=0;
    for(let i=0;i<line.length;i++) {
      const [x,y]=line[i];
      if(i)s+=Math.hypot(x-line[i-1][0],y-line[i-1][1]);
      const j=vertices.length/3;
      vertices.push(x,.058,-y,x,.926,-y);
      coords.push(s,0,s,1);
      if(i)triangles.push(j-2,j,j+1,j+1,j-1,j-2);
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(coords,2));
  g.setIndex(triangles);
  g.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({roughness:.89,side:THREE.DoubleSide});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.beltBase={value:new THREE.Color(base)};
    shader.uniforms.beltStripe={value:new THREE.Color(stripe)};
    shader.uniforms.rubScan=weathering();
    shader.vertexShader="varying vec2 belt;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nbelt=uv;");
    shader.fragmentShader=`
      varying vec2 belt;
      uniform vec3 beltBase,beltStripe;
      uniform sampler2D rubScan;
    `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      vec3 dirt=texture2D(rubScan,belt*vec2(.127,.42)).rgb;
      vec3 crust=texture2D(rubScan,belt*vec2(.43,.81)+.12).rgb;
      vec2 w=clamp(fwidth(belt),.002,.24);
      // A pair of domed washers clamps the belt to each stack.
      float pitch=belt.x/.663;
      float distanceToBolt=length(vec2((fract(pitch)-.5)*.663,abs(belt.y-.5)-.341));
      float fw=.64*max(w.x,w.y);
      float bolt=(1.-smoothstep(.021-fw,.021+fw,distanceToBolt))*min(1.,.025/fw);
      float joint=abs(fract(pitch/7.+.5)-.5)*4.641;
      float join=(1.-smoothstep(.009-w.x,.009+w.x,joint))*min(1.,.014/w.x);
      float mark=fract(pitch/14.);
      float stripe=smoothstep(.25-w.x*.11,.25+w.x*.11,abs(mark-.5));
      vec3 rubber=mix(beltBase,beltStripe,stripe);
      float abrasion=abs(belt.y-.45+.23*(dirt.r-.5)+.038*(crust.g-.5));
      float wear=(1.-smoothstep(.015,.19,abrasion))*smoothstep(.37,.88,dirt.b+.17*crust.b);
      float shade=(.82+.27*dirt.r+.17*(crust.g-.5))*(.41+.59*smoothstep(.0,.36,belt.y));
      shade*=1.-.46*join-.049*cos(6.283185*pitch);
      rubber=mix(rubber,vec3(.048,.042,.039),.7*wear);
      diffuseColor.rgb=mix(rubber*shade,vec3(.19,.185,.172),bolt);
    `);
  };
  const mesh=new THREE.Mesh(g,mat);
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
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

// A printed sheet has to write depth: the lens should focus on the
// fabric, not a tree behind it. Keep the fine steel mesh transparent.
// Use the same stations as the barrier and the reflection probe. Split at
// the actual ends of a sheet, including inside long or uneven wall spans.
function hangSheets(along,side,plan,{points,uv,indices}) {
  const width=16.8;
  const hem=[0,.5,1];
  let last=-1;
  for(let i=1;i<along.length;i++) {
    const a=along[i-1],b=along[i];
    for(let k=Math.floor(a.u/width); k*width<b.u; k++) {
      const row=plan[Math.floor(k/5)%plan.length]-6;
      if(row<0)continue;
      const start=k*width;
      const lo=Math.max(start+.012,a.u), hi=Math.min(start+width-.012,b.u);
      if(hi<=lo)continue;
      // The rails carry the hems at 1.36 and 3.16 m. Stand the vinyl
      // forward of the cable clamps, with a slight bow between them.
      function column(u) {
        const t=(u-a.u)/(b.u-a.u);
        const x=a.x+(b.x-a.x)*t, z=a.z+(b.z-a.z)*t;
        const dx=a.dx+(b.dx-a.dx)*t, dz=a.dz+(b.dz-a.dz)*t;
        const sag=.007*Math.sin(2.28*u)+.004*Math.sin(3.16*u);
        for(const h of hem) {
          const r=h===.5 ? .103+.021*Math.sin(.644*u) : .065;
          points.push(x+r*dx,1.36+1.8*h-sag,z+r*dz);
          const s=(u-start)/width;
          uv.push(side>0 ? s : 1-s,(row+.025+.95*h)/6);
        }
      }
      if(last!==k)column(lo);
      const p=points.length/3-hem.length;
      column(hi);
      for(let j=0;j<hem.length-1;j++) {
        const q=p+j,r=q+hem.length;
        if(side>0)indices.push(q,r,r+1,r+1,q+1,q);
        else indices.push(r,q,q+1,q+1,r+1,r);
      }
      last=k;
    }
  }
}

function printedFence(boards,{points,uv,indices}) {
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  g.setIndex(indices);
  g.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({map:boards,roughness:.72,side:THREE.DoubleSide});
  mat.defines.PW_BOARD=1;
  mat.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <map_fragment>",`
      // Resolve the eyelets and the short tension creases in metres.
      // Do the derivatives before the wrap to avoid dark seams in motion.
      vec2 local=vec2(16.8*vMapUv.x,1.8*(fract(6.*vMapUv.y)-.025)/.95);
      vec2 pixel=max(vec2(.0002),fwidth(vMapUv)*vec2(16.8,10.8/.95));
      vec2 edge=min(local,vec2(16.8,1.8)-local);
      float h=min(edge.x,edge.y);
      float hem=1.-smoothstep(.021-pixel.y,.037+pixel.y,h);
      float pitch=fract(local.x/.56)-.5;
      float tie=length(vec2(pitch*.56,edge.y-.034));
      float px=max(pixel.x,pixel.y);
      float eyelet=(1.-smoothstep(.013-px*.5,.019+px*.5,tie))*min(1.,.031/px);
      float wave=6.283185*pitch+sin(local.y*10.+.42*local.x);
      float crease=sin(wave)*exp(-abs(pitch)*3.7-1.7*edge.y)*(1.-smoothstep(.07,.33,pixel.x));
      vec3 face=texture2D(map,vMapUv).rgb;
      // The reverse of the mounting cloth only transmits a little ink.
      vec3 substrate=gl_FrontFacing ? face : mix(vec3(.37,.37,.35),face,.14);
      diffuseColor.rgb*=mix(substrate*(.976+.18*crease-.24*hem),vec3(.075),eyelet);
    `);
  };
  const mesh=new THREE.Mesh(g,mat);
  mesh.castShadow=mesh.receiveShadow=true;
  return mesh;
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

export function catchFence(scene,runs,boards) {
  const panels=[], cables=[], posts=[];
  const fabric={points:[],uv:[],indices:[]};
  for(const [points,closed,side,layout] of runs) {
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
      const u=layout ? (layout.offset+arclength*layout.scale)*8.4 : arclength;
      along.push({x,z:-y,u,dx:Math.sin(angle),dz:Math.cos(angle)});
      if (i<n && (arclength>=next || (!closed && i===n-1))) {
        posts.push(new THREE.Matrix4().makeRotationY(angle).setPosition(x,0,-y));
        next=arclength+5.5;
      }
    }
    if(boards)hangSheets(along,side,boards.userData.bookings,fabric);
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
      // Cables support the scrim from behind. Keep them clear of
      // the fabric so depth testing cannot slice through a wordmark.
      cables.push(span([[y-0.012,r-.031],[y+0.012,r-.031]]));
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
  if(fabric.indices.length)scene.add(printedFence(boards,fabric));
  for(const g of [...panels,...cables]) g.dispose();
}
