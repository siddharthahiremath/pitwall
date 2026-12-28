import * as THREE from "three";

// Same arc length, stagger and lateral offsets as Sim.form_grid. Interpolate
// unit normals across the heading wrap just as Track.point_at does.
export function gridSlot(track,i) {
  const {length,s,centerline,heading}=track;
  const station=(length-(14+9*i)%length)%length, offset=i%2 ? -3.2 : 3.2;
  let a=s.length-1;
  while(a>0 && s[a]>station) a--;
  const b=(a+1)%s.length;
  const f=(station-s[a])/((b?s[b]:length)-s[a] || 1);
  const mix=(u,v)=>u+(v-u)*f;
  const angle=Math.atan2(mix(Math.sin(heading[a]),Math.sin(heading[b])),
    mix(Math.cos(heading[a]),Math.cos(heading[b])));
  const x=mix(centerline[a][0],centerline[b][0])-Math.sin(angle)*offset;
  const y=mix(centerline[a][1],centerline[b][1])+Math.cos(angle)*offset;
  return new THREE.Matrix4().makeRotationY(angle).setPosition(x,0.026,-y);
}

export function startingGrid(scene,track,noise,wet,count) {
  const mat=new THREE.MeshStandardMaterial({
    polygonOffset:true,polygonOffsetFactor:-.12,polygonOffsetUnits:-4,
    transparent:true,depthWrite:false,roughness:0.75,
  });
  mat.onBeforeCompile=sh=>{
    sh.uniforms.markWet=wet;
    sh.vertexShader="varying vec3 slot;\n"+sh.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        slot=vec3(position.xz,dot(instanceMatrix[3].xz,vec2(3.54,1.28)));`);
    sh.fragmentShader=noise+"varying vec3 slot; uniform float markWet;\n"+sh.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 p=slot.xy;
        float aa=clamp(length(fwidth(p))*0.42,0.002,0.25);
        float grit=vn(p*37.0+slot.z);
        float rubber=vn(p*vec2(1.65,53.7)+slot.z);
        // White three-sided grid box and the yellow sight line where
        // the driver can see it outside the front tyre.
        float crossLine=abs(p.x-3.18)+max(0.0,abs(p.y)-1.26);
        float tails=abs(abs(p.y)-1.25)+max(0.0,abs(p.x-2.16)-1.05);
        float white=1.0-smoothstep(0.055-aa,0.055+aa,min(crossLine,tails));
        float tick=abs(p.x-1.8)+max(0.0,abs(abs(p.y)-1.46)-0.28);
        float yellow=1.0-smoothstep(0.05-aa,0.05+aa,tick);
        float tyre=abs(abs(p.y+0.025*grit)-0.78);
        float laydown=(1.0-smoothstep(0.11,0.27,tyre))*smoothstep(-2.19,-1.5,p.x)
          * (1.0-smoothstep(-1.3,3.75,p.x));
        float mask=max(yellow,white);
        diffuseColor.rgb=mix(vec3(0.012),mix(vec3(0.66),vec3(0.88,0.68,0.038),yellow),mask);
        diffuseColor.a=max(mask*(0.61+0.39*grit),laydown*(0.24+0.42*rubber))*(1.0-0.26*markWet);`)
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        roughnessFactor-=markWet*0.42;`);
  };
  const countWithReserves=Math.max(24,Math.min(44,count));
  const mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(7.6,3.76).rotateX(-Math.PI/2),mat,countWithReserves);
  mesh.name="Starting grid";
  mesh.receiveShadow=true;
  for(let i=0;i<countWithReserves;i++) mesh.setMatrixAt(i,gridSlot(track,i));
  scene.add(mesh);
}

export function gantry(bridge,halfWidth,lights,merge) {
  const span=halfWidth+3.5;
  const metal=new THREE.MeshStandardMaterial({color:0x79818a,roughness:0.49,metalness:0.37});
  const black=new THREE.MeshStandardMaterial({color:0x171a20,roughness:0.61});
  const rails=[], panels=[];
  const box=(x,y,z,w,h,d,r=0)=>new THREE.BoxGeometry(w,h,d).rotateX(r).translate(x,y,z);
  for (const side of [-1,1]) {
    const z=side*span;
    for(const x of [-0.48,0.48]) {
      rails.push(box(x,4.95,z,0.19,9.9,0.21));
      for(const dz of [-0.33,0.33]) rails.push(box(x,4.96,z+dz,0.142,10.1,0.136));
    }
    for(let i=0;i<10;i++) {
      rails.push(box(-0.49,i+0.48,z,0.12,1.2,0.116,i%2 ? 0.56 : -0.56));
      rails.push(box(0,0.91+i,z,1.04,0.071,0.56));
    }
    panels.push(box(0,0.46,z,1.22,0.92,1.46));
    for(const y of [7.86,9.95,10.9]) rails.push(box(side*0.62,y,0,0.081,0.08,span*2+0.83));
  }
  rails.push(box(0,7.86,0,1.71,0.162,span*2+1));
  panels.push(box(0,8.96,0,0.25,2.16,span*2+0.81));
  for(let i=0;i<=22;i++) {
    const z=(i/11-1)*span;
    for(const s of [-1,1]) rails.push(box(s*0.63,10.3,z,0.057,1.2,0.055));
  }
  const banner=new THREE.TextureLoader().load("/assets/banner.png");
  banner.colorSpace=THREE.SRGBColorSpace;
  const sign=new THREE.MeshStandardMaterial({map:banner,roughness:0.71,emissiveMap:banner,emissive:0x393939});
  for(const side of [-1,1]) {
    const board=new THREE.Mesh(new THREE.PlaneGeometry(span*2+1,2.41),sign);
    board.position.set(0.67*side,8.99,0);
    board.rotation.y=side*Math.PI/2;
    bridge.add(board);
  }
  // The cars approach along +X. Suspend the five pairs of lamps below
  // the deck facing the grid. Each pair shares a single start-sequence value.
  for(let i=0;i<5;i++) {
    const z=(i-2)*0.81;
    panels.push(box(-0.49,6.733,z,0.31,1.74,0.727));
    rails.push(box(-0.52,7.7,z,0.12,0.43,0.108));
    const lens=new THREE.MeshStandardMaterial({color:0x320508,roughness:0.3,emissive:0xff1405,emissiveIntensity:0});
    lights.push(lens);
    for(const y of [6.35,7.11]) {
      panels.push(box(-0.842,y+0.33,z,0.486,0.044,0.701));
      const lamp=new THREE.Mesh(new THREE.CircleGeometry(0.286,28).rotateY(-Math.PI/2),lens);
      lamp.position.set(-0.655,y,z);
      bridge.add(lamp);
    }
  }
  for(const [parts,mat] of [[rails,metal],[panels,black]]) {
    const m=new THREE.Mesh(merge(parts),mat);
    m.castShadow=m.receiveShadow=true;
    bridge.add(m);
  }
}
