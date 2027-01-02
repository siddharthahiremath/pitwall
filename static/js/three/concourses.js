import * as THREE from "three";
import { sitePoint } from "./venues.js";

// Adjacent sections share the same boundary even when the seating turns
// through a corner. Interpolate both edges of the aisles to fill the wedges.
function pave(scene,track,venues) {
  const pos=[], uv=[], triangles=[];
  function edge(bays,i,z) {
    const left=bays[i-1], right=bays[i];
    const a=left && sitePoint(left,left.half+2.5,z);
    const b=right && sitePoint(right,-right.half-2.5,z);
    return a && b ? [(a[0]+b[0])/2,(a[1]+b[1])/2] : a || b;
  }
  for(const {bays} of venues) {
    let u=0;
    for(let i=0;i<=bays.length;i++) {
      const k=pos.length/3;
      for(const z of [3,-26]) {
        const [x,y]=edge(bays,i,z);
        pos.push(x,0.027,-y);
        uv.push(u,z);
      }
      if(i>0) triangles.push(k-2,k,k-1,k,k+1,k-1);
      if(bays[i]) u+=2*bays[i].half+5;
    }
    // Join the aisle mouths to the service lane, stopping outside the
    // catch fence. A curved seating section may face a different station
    // from its neighbours, so find the nearest point for each gate.
    for(let i=1;i<bays.length;i++) {
      const [x,y]=edge(bays,i,3);
      let closest=Infinity,dx,dy;
      for(const [a,b] of track.centerline) {
        const r=(a-x)**2+(b-y)**2;
        if(r<closest) { closest=r; dx=a-x; dy=b-y; }
      }
      const d=Math.sqrt(closest), span=d-track.wall-5.7;
      if(span<1 || span>33) continue;
      dx/=d; dy/=d;
      const k=pos.length/3;
      for(const across of [-1.58,1.58]) {
        for(const along of [span,-0.55]) {
          pos.push(x+along*dx-across*dy,0.023,-y-along*dy-across*dx);
          uv.push(across,along+4);
        }
      }
      triangles.push(k,k+2,k+1,k+2,k+3,k+1);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({roughness:0.9,color:0x878684});
  mat.onBeforeCompile=sh=>{
    sh.vertexShader="varying vec2 apron;\n"+sh.vertexShader.replace("#include <begin_vertex>",
      "#include <begin_vertex>\napron=uv;");
    sh.fragmentShader="varying vec2 apron;\n"+sh.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      vec2 p=apron/vec2(2.5,2.0);
      vec2 joint=abs(fract(p+0.5)-0.5);
      vec2 aa=max(fwidth(p),vec2(0.002));
      vec2 line=1.0-smoothstep(vec2(0.0),aa+0.009,joint);
      float slab=fract(sin(dot(floor(p),vec2(71.31,19.74)))*5311.2);
      float shade=smoothstep(-17.8,-13.9,apron.y)*(1.0-smoothstep(-1.0,1.4,apron.y));
      float paint=1.0-smoothstep(0.045,0.07+aa.y,abs(apron.y+21.1));
      diffuseColor.rgb*=(0.81+0.22*slab)*(1.0-0.74*shade)*(1.0-0.22*max(line.x,line.y));
      diffuseColor.rgb+=vec3(0.28,0.235,0.133)*paint;
    `);
  };
  const deck=new THREE.Mesh(geo,mat);
  deck.name="Spectator concourses";
  deck.receiveShadow=true;
  deck.userData.cover=true;
  scene.add(deck);
}

function mainStand(hyper,merge) {
  const group=new THREE.Group();
  group.name="Main grandstand";
  const steel=new THREE.MeshStandardMaterial({ color:0xb4bdc1,roughness:0.56,metalness:0.24 });
  hyper.seating(group,merge,steel);
  hyper.canopy(group,steel,merge);
  const parts=[new THREE.BoxGeometry(72,0.26,18).translate(0,12.5,7)];
  for(const x of [-34,0,34]) parts.push(new THREE.BoxGeometry(0.46,12.5,0.48).translate(x,6.25,15.5));
  const roof=new THREE.Mesh(merge(parts),steel);
  roof.castShadow=roof.receiveShadow=true;
  group.add(roof);
  return group;
}

export function buildVenues({scene,track,venues,hyper,merge,flagSpots,audience,frame,block,lamp,terrace,club,mobile,rnd}) {
  if(!venues.length) return;
  pave(scene,track,venues);
  let template;
  const cream=0xdad9d1, steel=0x667077, dark=0x243038, concrete=0x555b60;
  const accents=[0xa42e29,0x17616d,0x355178,0xb77220,0x374552];
  const soft=new THREE.Color(1.3,1.22,1.06);
  const world=(x,y,z)=>new THREE.Vector3(x,y,z).applyMatrix4(frame);
  // Rear service strip, with queues out of the way of the central walkway.
  function kiosk(x,accent,people) {
    block(dark,x,1.34,-23.66,6,2.68,3.51);
    block(accent,x,2.59,-21.81,6.1,0.47,0.24);
    block(cream,x,2.93,-23.05,6.46,0.23,5.2);
    block(steel,x,1.04,-21.65,5.78,0.13,0.78);
    lamp(soft,x,2.29,-21.77,5.7,0.08,0.12);
    for(const u of [-2.84,2.84]) block(cream,x+u,1.48,-21.13,0.09,2.91,0.09);
    for(let i=0;i<(mobile ? 3 : 9);i++) people.add(x+(i%3-1)*1.45+rnd()*0.6,0.03,
      -20.64+Math.floor(i/3)*0.97+rnd()*0.36,0.89,true,Math.PI);
  }
  for(const [index,{bays}] of venues.entries()) {
    const accent=accents[index%accents.length];
    const people=audience.batch(frame,true);
    const covered=index<2 || rnd()>0.35;
    const rows=mobile ? 6 : 8+Math.floor(rnd()*3);
    for(const [j,bay] of bays.entries()) {
      const {kind,half,x,y,yaw}=bay;
      frame.makeRotationY(yaw).setPosition(x,0,-y);
      const entrance=frame.clone();
      if(kind==="main") {
        template??=mainStand(hyper,merge);
        const group=template.clone();
        group.rotation.set(0,yaw+Math.PI,0);
        group.position.set(x,0,-y);
        scene.add(group);
        audience.stand(frame,{rows:16,columns:104,run:0.95,rise:0.5,base:1,front:0.34,covered:true,occupancy:0.91+0.08*rnd()});
        for(const u of [-28,-14,0,14,28]) flagSpots.push(world(u,12.63,-1.6));
        // Deep fascia, a shadow reveal and the underside lighting trough.
        block(dark,0,12.06,1.92,72,0.68,0.19);
        block(accent,0,12.25,2.06,72,0.24,0.08);
        block(concrete,0,0.36,0,70,0.7,1.67);
        block(dark,0,3.52,-14.4,69,7,0.26);
        for(let u=-32;u<=32;u+=8) {
          lamp(soft,u,11.69,1.8,6.3,0.08,0.24);
          block(steel,u,4.2,-14.6,0.14,8.4,0.24);
        }
      } else {
        frame.multiply(new THREE.Matrix4().makeTranslation(0,0,-7.65));
        if(kind==="club") club(accent);
        else terrace(rows-(j===1 ? 0 : 1),covered && (j===1 || index%2===0),accent);
        frame.copy(entrance);
      }

      // Stair landings and a pair of portal columns join each seating
      // block to the next. Keep the through aisle clear below the lintel.
      if(j>0) {
        const gate=-half-2.5;
        for(const u of [gate-1.91,gate+1.91]) block(steel,u,1.92,-1.25,0.17,3.84,0.24);
        block(accent,gate,3.76,-1.25,4.06,0.78,0.35);
        lamp(soft,gate,3.34,-1.19,3.64,0.07,0.13);
        for(let k=0;k<(mobile ? 4 : 11);k++) {
          people.add(gate+(k%3-1)*0.82+rnd()*0.35,0.03,-1.5-1.3*Math.floor(k/3)-rnd()*0.8,
            0.89,true,k%4===0 ? Math.PI : 0);
        }
      }
      // Low retaining wall and guardrail along the front walkway.
      for(const h of [0.25,1.12]) block(h<1 ? concrete : steel,0,h,2.66,half*2,h<1 ? 0.5 : 0.049,0.16);
      for(let u=-half;u<=half;u+=4) block(steel,u,0.79,2.66,0.055,0.68,0.055);
      const big=kind==="main";
      if(kind!=="club") {
        const steps=big ? 6 : 8;
        for(const u of big ? [-16.9,0,16.9] : [-11.7,0,11.7]) {
          for(let k=0;k<steps;k++) {
            const h=(big ? 1 : 1.3)*(k+1)/steps;
            block(0x91928e,u,h/2,(big ? 2.25 : 0.85)-k*0.29,1.26,h,0.3);
          }
        }
      }
      kiosk((j%2 ? -1 : 1)*(half-8),accent,people);
      if(big) kiosk((j%2 ? 1 : -1)*(half-8),cream,people);
      // Break up long rear elevations with gates, fencing and fans.
      for(const u of [-1,1]) {
        block(steel,u*(half/2+1),0.97,-25.69,half-2,0.08,0.09);
        for(let k=2;k<=half;k+=3) block(steel,u*k,0.55,-25.69,0.08,1.1,0.1);
      }
      for(let k=0;k<(mobile ? 5 : 17);k++) {
        people.add((rnd()-0.5)*half*1.91,0.03,-16.7-rnd()*1.95,0.81,true,k%2 ? 1.57 : -1.57);
      }
    }
    people.build();
  }
}
