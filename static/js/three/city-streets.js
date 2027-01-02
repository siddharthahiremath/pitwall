// The reserved space between a hotel's facade and the track is 17 m deep.
// Keep the carriageway continuous under the canopy. People, lights and trees
// go on the raised pavements to either side, within the original footprint.
import * as THREE from "three";
import { rng, streetCanopy } from "./photoreal.js";

export function streets({misc, flat, Frame, MOBILE, T, time, audience, parks, addMesh}, neon, cars, night) {
  const random=rng((T.scenery_seed || 11)+847);
  const trees=[], pools=[], shades=[];
  let people=0;
  const concrete=0x80796f, stone=0x555556, iron=0x272c30, ivory=0xd3c9b2;
  const up=new THREE.Vector3(0,1,0);

  // Soft contact shadows and pools of lamplight. Fade colour and opacity
  // to zero at the rim. These discs only sit on the city's own surfaces.
  function pool(f,x,y,z,w,d,colour=null) {
    const vertices=colour ? pools : shades;
    const centre=f.M(x,y,z), c=colour || [0,0,0,0.68];
    let a=f.M(x+w,y,z);
    for(let i=1;i<=10;i++) {
      const r=i*Math.PI/5;
      const b=f.M(x+w*Math.cos(r),y,z+d*Math.sin(r));
      vertices.push(...centre,...c,...b,0,0,0,0,...a,0,0,0,0);
      a=b;
    }
  }

  function planter(f,x,z,s,base=0.16) {
    misc.frame(f);
    misc.box(x-2.1,x+2.1,base,base+0.54,z-1.22,z+1.22,stone);
    misc.box(x-2.16,x+2.16,base+0.54,base+0.66,z-1.28,z+1.28,ivory);
    misc.box(x-2,x+2,base+0.66,base+0.7,z-1.12,z+1.12,0x272720);
    misc.cyl(x,z,base+0.7,base+s*0.65,s*0.021,6,0x594638);
    trees.push([f.M(x,base+s*0.26,z),s]);
    pool(f,x,base+0.025,z,3.75,2.45);
  }

  function lamp(f,x,z,h) {
    misc.frame(f);
    misc.box(x-0.21,x+0.21,0,0.85,z-0.21,z+0.21,iron);
    misc.box(x-0.105,x+0.105,0.85,h,z-0.105,z+0.105,iron);
    misc.box(x-0.85,x+0.85,h,h+0.19,z-0.45,z+0.45,iron);
    neon.frame(f).box(x-0.7,x+0.7,h-0.34,h,z-0.33,z+0.33,0xffd79d);
    pool(f,x,0.21,z,6,3.1,[0.66,0.31,0.116,1]);
  }

  // The track can wrap around the back or either end of a hotel. Give
  // those elevations their own street entrances and planted roof edge.
  function shops(f,length,roof,fans,label,accent) {
    const half=length/2, yaw=Math.atan2(f.n0x,f.n0z)+Math.PI;
    misc.frame(f); neon.frame(f);
    misc.box(-half,half,0,0.16,-2.35,1.75,concrete);
    misc.box(-half,half,roof,roof+0.78,0,0.39,stone);
    misc.box(-half,half,roof+0.78,roof+0.91,-0.06,0.46,ivory);
    const bays=Math.max(2,Math.round(length/(MOBILE ? 39 : 27)));
    const pitch=length/bays;
    for (let i=0;i<bays;i++) {
      const u=-half+(i+0.5)*pitch, w=pitch*0.37;
      // Deep metal sunshade with a luminous lip and inset shop sign.
      const finish=i%2 ? 0x433938 : 0x26343b;
      misc.box(u-w,u+w,4.52,4.91,-2.22,1.6,finish);
      misc.box(u-w,u+w,4.91,5.88,-2.22,-1.89,iron);
      neon.vz(u-w,u+w,4.54,4.65,-2.24,-1,i%2 ? accent : 0xffcf8e);
      label(f,u,5.36,-2.25,Math.floor(6*random()));
      pool(f,u,0.2,-0.52,w+1.2,3.3,[0.88,0.43,0.17,1]);
      if (fans && !MOBILE && random()<0.55) {
        for(let j=0;j<4;j++) {
          fans.add(...f.M(u-2.45+j*0.8,0.16,-1.95+random()*0.61),0.9,true,yaw);
          people++;
        }
      }
      if(i%2===0) {
        planter(f,u-w+1,2.3,4+random()*2.4,roof);
        if(!MOBILE) planter(f,u+w-1,2.3,3+random()*2.4,roof);
      } else if (!MOBILE) {
        // Dining terrace. A folded shade sail on four posts covers the deck.
        misc.box(u-w,u+w,roof,roof+0.18,0.5,4.65,0x745037);
        for(const side of [-1,1]) for(const z of [0.8,4.4]) {
          const x=u+side*(w-0.5);
          misc.box(x-0.1,x+0.1,roof+0.18,roof+3.85,z-0.1,z+0.1,iron);
        }
        for(const side of [-1,1]) {
          const a=u+side*w;
          misc.quad(f.M(u,roof+4.65,0.48),f.M(a,roof+3.78,0.48),
            f.M(a,roof+3.78,4.68),f.M(u,roof+4.65,4.68),ivory,f.M(u,roof,2));
          neon.beam([a,roof+3.74,0.48],[u,roof+4.61,0.48],0.11,0xffd393);
        }
        if(fans) for(let j=0;j<4;j++) {
          fans.add(...f.M(u-2.6+j*0.78,roof+0.18,1.1+random()),0.76,true,yaw);
          people++;
        }
      }
    }
  }

  function frontage(f,xa,xb,za,zb,cx,width,roof,label,accent) {
    const outer=za-17, road=za-11.7, curb=za-5.1;
    misc.frame(f); neon.frame(f); flat.frame(f);
    misc.box(xa,xb,0,0.16,outer,road,stone);
    misc.box(xa,xb,0,0.16,curb,za,concrete);
    flat.hq(xa,xb,0.022,road,curb,0x343438);
    flat.hq(xa,xb,0.05,road+0.22,road+0.35,0xceb472);
    flat.hq(xa,xb,0.05,curb-0.35,curb-0.22,ivory);
    for(let x=xa+1;x<xb-3;x+=7) {
      if(Math.abs(x+1.5-cx)>4) flat.hq(x,x+3,0.05,road+3.25,road+3.38,0xadaca4);
    }
    for(let x=cx-2;x<cx+2;x+=0.82) flat.hq(x,x+0.41,0.055,road+0.6,curb-0.6,ivory);
    pool(f,cx,0.084,road+3.3,width*0.68,4.2);
    const yaw=Math.atan2(f.n0x,f.n0z);
    // Give each group its own culling and level of detail via the stands'
    // spectator renderer. Face the street with room for the canopy columns.
    const fans=audience?.batch(new THREE.Matrix4(),true);
    function group(x,z,count,y=0.16) {
      if (!fans) return;
      for(let i=0;i<count;i++) {
        fans.add(...f.M(x+0.68*i,y,z+random()*0.63),0.84,true,yaw+Math.PI);
        people++;
      }
      if(y<1) pool(f,x+0.34*count,0.18,z+0.38,count*0.59,0.83);
    }
    const step=MOBILE ? 30 : 20;
    for(let x=xa+5;x<xb-5;x+=step) {
      if(Math.abs(x-cx)>width/2+4) {
        planter(f,x,curb+2.55,5+random()*3);
        if(!MOBILE) group(x-1.8,outer+0.68,3+Math.floor(5*random()));
      }
      if (x+5<xb-2 && Math.abs(x+5-cx)>width/2+2) lamp(f,x+5,curb+1,5.6);
      if(x+8<xb-4) group(x+5,curb+2.5,2+Math.floor(4*random()));
    }
    if(!MOBILE) for(let x=xa+14;x+3<xb;x+=30) group(x,za+1.32,3,roof);
    const back=f.M((xa+xb)/2,0,zb);
    shops(Frame.rigid(back[0],back[2],[-f.n0x,-f.n0z],xb-xa),xb-xa,roof,fans,label,accent);
    for(const side of [-1,1]) {
      const end=f.M(side===1 ? xa : xb,0,(za+zb)/2);
      const normal=[side*f.n0z,-side*f.n0x];
      shops(Frame.rigid(end[0],end[2],normal,zb-za),zb-za,roof,fans,label,accent);
    }
    fans?.build();
    misc.frame(f); neon.frame(f);
    for(let x=xa+4;x<xb-3;x+=6.35) {
      if(Math.abs(x-cx)<5.5 || random()<0.52) continue;
      const z=curb-1.54;
      const [u,,v]=f.M(x,0,z);
      cars.push(u,v,yaw+Math.PI/2,Math.floor(9*random()),0.04);
      pool(f,x,0.072,z,3.4,1.52);
    }
    for(let x=xa+4;x<xb-3;x+=9) {
      // Warm spill from the shop windows and a darker joint at each bay.
      pool(f,x,0.195,za-0.56,7.8,4.6,[0.64,0.33,0.16,1]);
      misc.box(x-0.11,x+0.11,0.16,1.12,curb+0.4,curb+0.62,iron);
      neon.box(x-0.11,x+0.11,1.12,1.24,curb+0.4,curb+0.62,ivory);
    }
  }

  // The setback behind a stand or a hotel can leave a strip of land
  // between streets. Fit a row of bays with a planted island at one end.
  function service(f,w) {
    const a=-w/2,b=w/2;
    flat.frame(f).hq(a,b,0.023,-5,5,0x45454a);
    misc.frame(f).box(a,b,0,0.16,2,5,concrete);
    planter(f,a+3.6,3.5,6.8+3.8*random());
    lamp(f,b-1.4,3.9,6.7);
    for(let x=a+0.9;x+2.8<b;x+=2.8) {
      flat.hq(x,x+0.12,0.048,-3.5,2,0xb9b7af);
      if (random()<0.3) continue;
      const [u,,v]=f.M(x+1.4,0,-0.86);
      const yaw=Math.atan2(f.n0x,f.n0z)+(random()<0.5 ? Math.PI : 0);
      cars.push(u,v,yaw,Math.floor(9*random()),0.04);
      if(!MOBILE) pool(f,x+1.4,0.064,-0.86,1.5,3.1);
    }
    if(!MOBILE && w>20) planter(f,b-6,3.5,6+3*random());
  }

  function finish() {
    // These sites are reserved by the circuit's existing clearance pass.
    for(const [x,z,nx,nz] of parks || []) {
      const f=Frame.rigid(x,z,[nx,nz],16);
      misc.frame(f).box(-8,8,0,0.16,-6,6,concrete);
      for(const u of [-4.6,4.6]) {
        planter(f,u,-2.8,6+random()*4);
        planter(f,u,2.8,5+random()*4);
      }
      lamp(f,0,3.5,5);
    }
    if(trees.length) {
      const mesh=streetCanopy(trees.length,time,MOBILE);
      const rotation=new THREE.Quaternion(), scale=new THREE.Vector3(), position=new THREE.Vector3();
      const matrix=new THREE.Matrix4(), tint=new THREE.Color();
      trees.forEach(([p,h],i)=>{
        rotation.setFromAxisAngle(up,random()*2*Math.PI);
        scale.set(h*0.63,h*0.78,h*0.63);
        mesh.setMatrixAt(i,matrix.compose(position.fromArray(p),rotation,scale));
        mesh.setColorAt(i,tint.setRGB(0.72+random()*0.56,0.76+random()*0.31,0.71));
      });
      mesh.computeBoundingSphere();
      addMesh(mesh,{cast:!MOBILE}).name="city_shade_trees";
    }
    for(const data of [shades,pools]) {
      if (!data.length) continue;
      const glow=data===pools;
      const buffer=new THREE.InterleavedBuffer(new Float32Array(data),7);
      const g=new THREE.BufferGeometry();
      g.setAttribute("position",new THREE.InterleavedBufferAttribute(buffer,3,0));
      g.setAttribute("color",new THREE.InterleavedBufferAttribute(buffer,4,3));
      const mat=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,
        blending:glow ? THREE.AdditiveBlending : THREE.NormalBlending,
        polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-3});
      const mesh=addMesh(new THREE.Mesh(g,mat));
      mesh.name=glow ? "city_spill" : "city_contacts";
      mesh.userData.noAO=true;
      if(glow) mesh.onBeforeRender=()=>{ mat.opacity=night.value; };
    }
    return {pedestrians:people,trees:trees.length};
  }
  return {frontage,service,finish};
}
