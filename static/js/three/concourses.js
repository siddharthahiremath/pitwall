import * as THREE from "three";
import { sitePoint } from "./venues.js";
import { venueFeed } from "./local-light.js";

const ERA_STYLE={
  modern:{
    deck:0x434a52, concrete:0x666c72, wall:0x222c35, trim:0xc9d0d4,
    roof:0xa8b1b8, soffit:0x323b44, steel:0x7c868e, cream:0xdad9d1,
    accents:[0xa42e29,0x17616d,0x2f4f78,0xb77220,0x374552],
  },
  heritage:{
    deck:0x635f57, concrete:0x868176, wall:0x343839, trim:0xc8bfa9,
    roof:0x7e837e, soffit:0x4a4740, steel:0x555d59, cream:0xd2c9b6,
    accents:[0x7e2c26,0x275142,0x8c5b28,0x33475c,0x5f3430],
  },
  industrial:{
    deck:0x363b40, concrete:0x555a60, wall:0x1b2229, trim:0x959ea6,
    roof:0x6b747d, soffit:0x232930, steel:0x49535c, cream:0xc8cbc6,
    accents:[0xc24824,0x255b6b,0xb08322,0x364758,0x8f292e],
  },
};

// Procedural daylight-balanced LED screen material shared by all trackside
// broadcast video boards and position pylons (zero extra canvas or draw cost).
function ledMaterial() {
  const mat=new THREE.MeshStandardMaterial({ roughness:0.34, metalness:0.15, color:0x1a1f26 });
  mat.customProgramCacheKey=()=>"venue-led-screen-v1";
  mat.onBeforeCompile=sh=>{
    Object.assign(sh.uniforms,venueFeed);
    sh.vertexShader="attribute float aMode;\nvarying vec2 vScreenUv;\nvarying float vMode;\n"+
      sh.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\nvScreenUv=uv;\nvMode=aMode;");
    sh.fragmentShader="uniform sampler2D sceneFeed; uniform vec2 feedScale; varying vec2 vScreenUv;\nvarying float vMode;\n"+sh.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 suv=vScreenUv;
        vec3 bg=vec3(0.032,0.042,0.062);
        vec3 graphic=bg;
        if(vMode<0.5) {
          // Trackside broadcast jumbo-screen: left timing column, upper live
          // badge, telemetry bar and stylized track/action frame.
          float border=step(0.03,suv.x)*step(suv.x,0.97)*step(0.05,suv.y)*step(suv.y,0.95);
          float col=step(suv.x,0.27);
          float row=fract(suv.y*12.0);
          float rowId=floor(suv.y*12.0);
          float bar=step(0.18,row)*step(row,0.78)*step(0.05,suv.x)*step(suv.x,0.24);
          vec3 stripe=rowId>9.5 ? vec3(0.62,0.11,0.10) : mod(rowId,3.0)<1.0 ? vec3(0.76,0.74,0.70) : vec3(0.24,0.44,0.68);
          vec3 tower=mix(vec3(0.05,0.065,0.095),stripe*0.58,bar*step(suv.x,0.10));
          tower=mix(tower,vec3(0.55,0.58,0.62),bar*step(0.12,suv.x)*step(suv.x,0.22));
          // Right feed area: sky horizon, track ribbon and subtle graphic sweep.
          vec2 fuv=vec2((suv.x-0.29)/0.68,(suv.y-0.07)/0.86);
          vec3 sky=mix(vec3(0.18,0.26,0.34),vec3(0.42,0.50,0.58),clamp(fuv.y,0.0,1.0));
          vec3 tarmac=mix(vec3(0.07,0.08,0.095),vec3(0.13,0.16,0.11),smoothstep(0.44,0.54,fuv.y));
          vec3 feed=fuv.y>0.52 ? sky : tarmac;
          float kerb=1.0-smoothstep(0.0,0.025,abs(fuv.y-0.30-0.14*sin(fuv.x*3.4)));
          feed=mix(feed,vec3(0.70,0.16,0.14),kerb*0.75);
          if(feedScale.x>0.0) {
            // Centre crop the live picture irrespective of device orientation.
            float crop=1.42*feedScale.x/feedScale.y;
            vec2 uvFeed=0.5+(fuv-0.5)*min(vec2(1.0),vec2(crop,1.0/crop));
            vec3 hdr=textureLod(sceneFeed,uvFeed,0.0).rgb;
            feed=hdr/(0.68+hdr);
          }
          float lower=step(suv.y,0.16)*step(0.29,suv.x)*step(suv.x,0.95);
          feed=mix(feed,vec3(0.06,0.08,0.11),lower*0.9);
          feed=mix(feed,vec3(0.78,0.22,0.16),lower*step(suv.x,0.42)*step(0.09,suv.y)*step(suv.y,0.13));
          graphic=mix(feed,tower,col)*border;
          float pitch=0.88+0.12*sin(suv.x*360.0)*sin(suv.y*190.0);
          graphic*=pitch;
        } else {
          // Vertical motorsport scoring pylon: stacked illuminated position
          // rows with subtle team colour bars and top race header.
          float frameMask=step(0.06,suv.x)*step(suv.x,0.94)*step(0.03,suv.y)*step(suv.y,0.97);
          float header=step(0.88,suv.y);
          float row=fract(suv.y*16.0);
          float rowId=floor(suv.y*16.0);
          float band=step(0.18,row)*step(row,0.80);
          vec3 team=mod(rowId,4.0)<1.0 ? vec3(0.76,0.16,0.14) : mod(rowId,4.0)<2.0 ? vec3(0.16,0.52,0.74)
            : mod(rowId,4.0)<3.0 ? vec3(0.82,0.54,0.12) : vec3(0.18,0.62,0.46);
          vec3 slot=mix(vec3(0.04,0.05,0.07),team*0.72,band*step(0.10,suv.x)*step(suv.x,0.28));
          slot=mix(slot,vec3(0.74,0.74,0.70),band*step(0.34,suv.x)*step(suv.x,0.84));
          graphic=mix(slot,vec3(0.68,0.14,0.12),header)*frameMask;
        }
        diffuseColor.rgb=graphic;
      `)
      .replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        totalEmissiveRadiance+=diffuseColor.rgb*0.72;
      `);
  };
  return mat;
}

// Adjacent sections share the same boundary even when the seating turns
// through a corner. Wide access gaps become asphalt service plazas while
// pedestrian concourses reflect each venue's architectural age.
function pave(scene,track,venues) {
  const pos=[], uv=[], zone=[], triangles=[];
  function pushQuad(a,b,c,d,uva,uvb,uvc,uvd,eraCode,roadFlag,y=0.027) {
    const ny1=(-b[1]+a[1])*(c[0]-a[0])-(b[0]-a[0])*(-c[1]+a[1]);
    const ny2=(-c[1]+a[1])*(d[0]-a[0])-(c[0]-a[0])*(-d[1]+a[1]);
    if(Math.abs(ny1)<1e-6 && Math.abs(ny2)<1e-6) return;
    const k=pos.length/3;
    const pts=[a,b,c,d], uvs=[uva,uvb,uvc,uvd];
    for(let i=0;i<4;i++) {
      pos.push(pts[i][0],y,-pts[i][1]);
      uv.push(uvs[i][0],uvs[i][1]);
      zone.push(eraCode,roadFlag);
    }
    // Enforce upward (+Y) normal for both triangles regardless of sweep or setback.
    if(Math.abs(ny1)>=1e-6) {
      if(ny1>0) triangles.push(k,k+1,k+2);
      else triangles.push(k,k+2,k+1);
    }
    if(Math.abs(ny2)>=1e-6) {
      if(ny2>0) triangles.push(k,k+2,k+3);
      else triangles.push(k,k+3,k+2);
    }
  }
  function pushGrid(a,b,c,d,uva,uvb,uvc,uvd,eraCode,roadFlag,y=0.027,segU=1,segV=1) {
    const lerp2=(p,q,t)=>[p[0]+(q[0]-p[0])*t, p[1]+(q[1]-p[1])*t];
    for(let iv=0;iv<segV;iv++) {
      const v0=iv/segV, v1=(iv+1)/segV;
      const l0=lerp2(a,d,v0), r0=lerp2(b,c,v0);
      const l1=lerp2(a,d,v1), r1=lerp2(b,c,v1);
      const ul0=lerp2(uva,uvd,v0), ur0=lerp2(uvb,uvc,v0);
      const ul1=lerp2(uva,uvd,v1), ur1=lerp2(uvb,uvc,v1);
      for(let iu=0;iu<segU;iu++) {
        const u0=iu/segU, u1=(iu+1)/segU;
        pushQuad(
          lerp2(l0,r0,u0), lerp2(l0,r0,u1), lerp2(l1,r1,u1), lerp2(l1,r1,u0),
          lerp2(ul0,ur0,u0), lerp2(ul0,ur0,u1), lerp2(ul1,ur1,u1), lerp2(ul1,ur1,u0),
          eraCode, roadFlag, y,
        );
      }
    }
  }
  for(const venue of venues) {
    const {bays, era}=venue;
    const eraCode=era==="heritage" ? 0 : era==="industrial" ? 0.5 : 1;
    let uCursor=0;
    for(let i=0;i<bays.length;i++) {
      const bay=bays[i];
      const rear=-(bay.depth+10.5);
      const padL=bay.half+(i===0 ? 2.4 : 0);
      const padR=bay.half+(i===bays.length-1 ? 2.4 : 0);
      const a=sitePoint(bay,-padL,3), b=sitePoint(bay,padR,3);
      const c=sitePoint(bay,padR,rear), d=sitePoint(bay,-padL,rear);
      const segU=Math.max(1,Math.ceil((padL+padR)/8));
      const segV=Math.max(1,Math.ceil((3-rear)/8));
      pushGrid(a,b,c,d,[uCursor,3],[uCursor+padL+padR,3],[uCursor+padL+padR,rear],[uCursor,rear],eraCode,0,0.027,segU,segV);
      if(i>0) {
        const left=bays[i-1], gap=bay.gapBefore ?? 5;
        const isRoad=gap>=10 ? 1 : 0;
        const rearL=-(left.depth+10.5), rearR=rear;
        const gA=sitePoint(left,left.half,3), gB=sitePoint(bay,-bay.half,3);
        const gC=sitePoint(bay,-bay.half,rearR), gD=sitePoint(left,left.half,rearL);
        const gSegU=Math.max(1,Math.ceil(gap/8));
        const gSegV=Math.max(1,Math.ceil((3-Math.min(rearL,rearR))/8));
        pushGrid(gA,gB,gC,gD,[0,3],[gap,3],[gap,Math.min(rearL,rearR)],[0,Math.min(rearL,rearR)],eraCode,isRoad,isRoad ? 0.025 : 0.027,gSegU,gSegV);

        // Join each gap mouth to the circuit service lane, stopping outside
        // the catch fence. Wide access gaps get full-width service roads.
        const mx=(gA[0]+gB[0])*0.5, my=(gA[1]+gB[1])*0.5;
        let closest=Infinity,dx=0,dy=0;
        for(const [cx,cy] of track.centerline) {
          const r=(cx-mx)**2+(cy-my)**2;
          if(r<closest) { closest=r; dx=cx-mx; dy=cy-my; }
        }
        const dist=Math.sqrt(closest), span=dist-track.wall-5.7;
        if(span>=1 && span<=34) {
          dx/=dist; dy/=dist;
          const halfW=isRoad ? 2.65 : 1.58;
          const p0=[mx-0.55*dx-halfW*dy, my-0.55*dy+halfW*dx];
          const p1=[mx-0.55*dx+halfW*dy, my-0.55*dy-halfW*dx];
          const p2=[mx+span*dx+halfW*dy, my+span*dy-halfW*dx];
          const p3=[mx+span*dx-halfW*dy, my+span*dy+halfW*dx];
          pushGrid(p0,p1,p2,p3,[-halfW,3.45],[halfW,3.45],[halfW,span+4],[-halfW,span+4],eraCode,isRoad,0.023,1,Math.max(1,Math.ceil(span/8)));
        }
      }
      uCursor+=padL+padR+(bay.gapBefore ?? 5);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute("aZone",new THREE.Float32BufferAttribute(zone,2));
  geo.setIndex(triangles);
  geo.computeVertexNormals();
  const mat=new THREE.MeshStandardMaterial({roughness:0.9,color:0x878684});
  mat.customProgramCacheKey=()=>"spectator-concourse-v2";
  mat.onBeforeCompile=sh=>{
    sh.vertexShader="attribute vec2 aZone;\nvarying vec2 apron;\nvarying vec2 vZone;\n"+
      sh.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\napron=uv;\nvZone=aZone;");
    sh.fragmentShader="varying vec2 apron;\nvarying vec2 vZone;\n"+sh.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      vec2 p=apron/vec2(2.5,2.0);
      vec2 joint=abs(fract(p+0.5)-0.5);
      vec2 aa=max(fwidth(p),vec2(0.002));
      vec2 line=1.0-smoothstep(vec2(0.0),aa+0.009,joint);
      float slab=fract(sin(dot(floor(p),vec2(71.31,19.74)))*5311.2);
      float shade=smoothstep(-17.8,-13.9,apron.y)*(1.0-smoothstep(-1.0,1.4,apron.y));
      float paint=1.0-smoothstep(0.045,0.07+aa.y,abs(apron.y+21.1));
      // Era tint: heritage concrete is warmer and more variegated; modern slabs are cleaner.
      vec3 eraTint=mix(vec3(1.03,0.99,0.92),vec3(0.96,0.98,1.02),vZone.x);
      vec3 concreteCol=diffuseColor.rgb*eraTint*(0.81+0.22*slab)*(1.0-0.68*shade)*(1.0-0.22*max(line.x,line.y));
      concreteCol+=vec3(0.26,0.22,0.13)*paint;
      // Access-gap asphalt service road with pale curb borders and walkway dashes.
      float grain=fract(sin(dot(floor(apron*3.5),vec2(12.9898,78.233)))*43758.5453);
      vec3 roadCol=vec3(0.185,0.192,0.202)*(0.88+0.22*grain);
      float zebra=step(0.45,fract(apron.x*0.95))*(1.0-smoothstep(0.95,1.2,abs(apron.y+4.5)));
      roadCol=mix(roadCol,vec3(0.56,0.54,0.48),zebra*0.42);
      diffuseColor.rgb=mix(concreteCol,roadCol,vZone.y);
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
  const soft=new THREE.Color(1.3,1.22,1.06);
  const warm=new THREE.Color(1.7,1.28,0.84), cool=new THREE.Color(0.95,1.2,1.45);
  const amber=new THREE.Color(3.2,0.95,0.08);
  const world=(x,y,z)=>new THREE.Vector3(x,y,z).applyMatrix4(frame);
  const _saved=new THREE.Matrix4(), _tr=new THREE.Matrix4(), _rot=new THREE.Matrix4();
  const screenPanels=[];

  function pitched(color,x,y,z,w,h,d,rx=0,ry=0,rz=0) {
    _saved.copy(frame);
    frame.multiply(_tr.makeTranslation(x,y,z));
    if(ry) frame.multiply(_rot.makeRotationY(ry));
    if(rx) frame.multiply(_rot.makeRotationX(rx));
    block(color,0,0,0,w,h,d,rz);
    frame.copy(_saved);
  }
  function pitchedLamp(color,x,y,z,w,h,d,rx=0,ry=0,rz=0) {
    _saved.copy(frame);
    frame.multiply(_tr.makeTranslation(x,y,z));
    if(ry) frame.multiply(_rot.makeRotationY(ry));
    if(rx) frame.multiply(_rot.makeRotationX(rx));
    lamp(color,0,0,0,w,h,d,rz);
    frame.copy(_saved);
  }
  function addScreen(x,y,z,w,h,mode,ry=0) {
    const m=new THREE.Matrix4().makeTranslation(x,y,z);
    if(ry) m.multiply(_rot.makeRotationY(ry));
    m.scale(new THREE.Vector3(w,h,1)).premultiply(frame);
    screenPanels.push({ m, mode });
  }

  // Rear service strip, with queues out of the way of the central walkway.
  function kiosk(x,accent,style,people,rearZ) {
    block(style.wall,x,1.34,rearZ,6,2.68,3.51);
    block(accent,x,2.59,rearZ+1.85,6.1,0.47,0.24);
    block(style.cream,x,2.93,rearZ+0.61,6.46,0.23,5.2);
    block(style.steel,x,1.04,rearZ+2.01,5.78,0.13,0.78);
    lamp(soft,x,2.29,rearZ+1.89,5.7,0.08,0.12);
    for(const u of [-2.84,2.84]) block(style.cream,x+u,1.48,rearZ+2.53,0.09,2.91,0.09);
    for(let i=0;i<(mobile ? 3 : 8);i++) people.add(x+(i%3-1)*1.45+rnd()*0.6,0.03,
      rearZ+3.02+Math.floor(i/3)*0.97+rnd()*0.36,0.89,true,Math.PI);
  }

  // Distinct grandstand architectures replacing repeated uniform terraces.
  function buildTerraceVariant(bay,accent,style,people) {
    const variant=bay.variant ?? "cantilever";
    const era=bay.era ?? "modern";
    const W=Math.max(18, bay.half*2-3.6);
    const columns=Math.max(24, Math.min(76, Math.floor((W-1.2)/0.65)));
    const rows=mobile ? Math.max(5, Math.round((bay.rows ?? 8)*0.72)) : (bay.rows ?? 9);
    const run=variant==="open_steep" ? 1.06 : variant==="pavilion" ? 1.08 : 1.14;
    const rise=bay.rise ?? (variant==="open_steep" ? 0.69 : 0.63);
    const base=variant==="covered_classic" ? 1.45 : variant==="pavilion" ? 1.2 : 1.3;
    const front=-2.05;
    const railZ=front+0.84;
    const rearZ=front-(rows-1)*run;
    const topY=base+(rows-1)*rise;
    const covered=variant==="cantilever" || variant==="arch" || variant==="covered_classic";
    const occupancy=0.72+0.26*rnd();

    audience.stand(frame,{
      rows, columns, run, rise, base, front, railZ, era,
      covered, occupancy,
      flagRate:variant==="open_steep" ? 0.44 : variant==="pavilion" ? 0.20 : 0.34,
    });

    // Stepped seating substructure.
    for(let r=0;r<rows;r++) {
      const h=base+r*rise, z=front-r*run+0.12;
      block(style.deck,0,h/2,z,W,h,run+0.04);
    }
    // Front parapet wall, accent stripe and safety rail.
    block(style.wall,0,base*0.64,front+0.76,W,base*0.78,0.12);
    block(accent,0,base*0.74,front+0.84,W,0.28,0.06);
    block(style.steel,0,base+1.12,railZ,W,0.058,0.056);
    const postStep=Math.max(3.6, W/Math.max(4, Math.round(W/4.2)));
    for(let x=-W/2+0.5;x<=W/2-0.4;x+=postStep) {
      block(style.steel,x,base+0.5,railZ,0.05,1.28,0.055);
    }

    const colSpan=Math.max(4.4, W/Math.max(4, Math.round(W/5.4)));
    if(variant==="cantilever") {
      // Sweeping upward-angled modern cantilever canopy with exposed rear
      // steel masts and diagonal tension ties reaching out over the deck.
      const roofMidZ=(front+rearZ)*0.5+0.6;
      const roofD=(front-rearZ)+4.8;
      const roofMidY=topY+3.65;
      const tilt=-0.145;
      const rearH=roofMidY+Math.sin(-tilt)*(-roofD*0.42)+1.9;
      pitched(style.roof,0,roofMidY,roofMidZ,W+3.2,0.22,roofD,tilt);
      pitched(style.soffit,0,roofMidY-0.15,roofMidZ,W+2.8,0.12,roofD-0.6,tilt);
      // Forward fascia & colored architectural trim lip.
      const frontY=roofMidY+Math.sin(-tilt)*(roofD*0.48);
      const frontZ=roofMidZ+Math.cos(tilt)*(roofD*0.48);
      block(style.wall,0,frontY-0.25,frontZ+0.08,W+3.2,0.56,0.18);
      block(accent,0,frontY-0.08,frontZ+0.19,W+3.2,0.22,0.07);
      block(style.wall,0,topY+0.9,rearZ-0.9,W,2.6,0.18);
      for(let x=-W/2+0.6;x<=W/2-0.5;x+=colSpan) {
        block(style.trim,x,rearH/2,rearZ-1.25,0.22,rearH,0.26);
        pitched(style.trim,x,roofMidY-0.22,roofMidZ,0.16,0.34,roofD-0.5,tilt);
        // Diagonal tension tie from mast crest to forward roof cantilever.
        pitched(style.steel,x,rearH-0.85,rearZ+roofD*0.24,0.09,0.09,roofD*0.58,0.34);
        lamp(soft,x,frontY-0.58,frontZ-0.8,Math.min(3.4,colSpan*0.72),0.08,0.16);
      }
      for(const u of [-W*0.36, 0, W*0.36]) flagSpots.push(world(u,rearH+0.1,rearZ-1.25));
    } else if(variant==="arch") {
      // Focal apex arched / twin-facet vaulted roof with structural ribs
      // and recessed shadowed rear elevation.
      const roofD=(front-rearZ)+5.2;
      const midZ=(front+rearZ)*0.5+0.4;
      const crownY=topY+4.75;
      const segD=roofD/3;
      pitched(style.roof,0,crownY-0.55,midZ-segD*0.92,W+3.6,0.20,segD+0.5,-0.25);
      block(style.roof,0,crownY,midZ,W+3.6,0.22,segD+0.4);
      pitched(style.roof,0,crownY-0.45,midZ+segD*0.92,W+3.6,0.20,segD+0.5,0.22);
      block(style.wall,0,crownY-0.92,midZ+roofD*0.48,W+3.6,0.44,0.20);
      block(accent,0,crownY-0.78,midZ+roofD*0.49+0.09,W+3.6,0.20,0.07);
      // Recessed rear acoustic/wind wall with vertical concrete fins.
      block(style.wall,0,topY*0.65,rearZ-1.05,W,topY*1.25,0.24);
      for(let x=-W/2+0.6;x<=W/2-0.5;x+=colSpan) {
        block(style.concrete,x,(crownY-0.9)/2,rearZ-1.35,0.34,crownY-0.9,0.46);
        pitched(style.trim,x,crownY-0.78,midZ-segD*0.92,0.18,0.36,segD+0.4,-0.25);
        block(style.trim,x,crownY-0.24,midZ,0.18,0.38,segD+0.3);
        pitched(style.trim,x,crownY-0.68,midZ+segD*0.92,0.18,0.36,segD+0.4,0.22);
        lamp(soft,x,crownY-1.15,midZ+roofD*0.36,Math.min(3.8,colSpan*0.75),0.09,0.18);
      }
      for(const u of [-W*0.4, -W*0.14, W*0.14, W*0.4]) flagSpots.push(world(u,crownY+0.2,midZ));
    } else if(variant==="covered_classic") {
      // Weathered older European permanent-circuit stand: heavy masonry rear
      // piers, gently rearward-sloping corrugated roof and deep heritage eaves.
      const roofD=(front-rearZ)+4.2;
      const midZ=(front+rearZ)*0.5+0.5;
      const eavesY=topY+3.3;
      pitched(style.roof,0,eavesY,midZ,W+2.8,0.26,roofD,0.085);
      block(style.cream,0,eavesY+0.24,midZ+roofD*0.49,W+2.9,0.72,0.22);
      block(accent,0,eavesY+0.08,midZ+roofD*0.50+0.11,W+2.9,0.26,0.07);
      block(style.concrete,0,topY*0.55,rearZ-0.95,W,topY*1.12,0.32);
      for(let x=-W/2+0.8;x<=W/2-0.7;x+=colSpan) {
        block(style.concrete,x,(eavesY-0.3)/2,rearZ-1.2,0.42,eavesY-0.3,0.52);
        // Classic slender mid-stand steel columns typical of older circuits.
        if(Math.abs(x)>W*0.28 || Math.abs(x)<colSpan*0.6) {
          block(style.steel,x,(eavesY+0.1)/2,front+0.4,0.17,eavesY+0.1,0.17);
        }
        pitched(style.soffit,x,eavesY-0.22,midZ,0.15,0.26,roofD-0.4,0.085);
        lamp(warm,x,eavesY-0.32,midZ+roofD*0.34,Math.min(2.8,colSpan*0.65),0.08,0.14);
      }
      for(const u of [-W*0.38, W*0.38]) flagSpots.push(world(u,eavesY+0.72,midZ+roofD*0.45));
    } else if(variant==="pavilion") {
      // Lower open terrace crowned at the rear by an elevated glazed
      // hospitality & commentary suite with balcony spectators.
      const deckY=topY+0.35;
      const suiteD=5.6;
      const suiteZ=rearZ-suiteD*0.5-0.6;
      // Supporting concrete undercroft behind the seating deck.
      block(style.concrete,0,deckY*0.5,suiteZ,W-0.6,deckY,suiteD);
      block(style.trim,0,deckY+0.16,suiteZ+0.7,W+1.2,0.30,suiteD+2.0);
      // Glazed upper suite with alternating subtle daylight room tones.
      const suiteH=3.15;
      block(style.wall,0,deckY+0.3+suiteH*0.5,suiteZ-0.5,W-0.8,suiteH,suiteD-1.1);
      const bayCount=Math.max(5, Math.round((W-2)/3.1));
      const bayW=(W-2)/bayCount;
      for(let k=0;k<bayCount;k++) {
        const bx=(k-(bayCount-1)/2)*bayW;
        const lit=rnd();
        const pane=lit<0.28 ? new THREE.Color(0.055,0.08,0.11)
          : (lit<0.62 ? new THREE.Color(0.54,0.40,0.26) : new THREE.Color(0.26,0.36,0.46)).multiplyScalar(0.55+0.55*rnd());
        lamp(pane,bx,deckY+0.35+suiteH*0.48,suiteZ+suiteD*0.34,bayW-0.16,suiteH-0.42,0.10);
        block(style.steel,bx-bayW*0.5,deckY+0.3+suiteH*0.5,suiteZ+suiteD*0.38,0.10,suiteH,0.12);
        if(!mobile && lit>0.35) {
          people.add(bx+(rnd()-0.5)*bayW*0.4,deckY+0.32,suiteZ+suiteD*0.54,0.75,true,0);
        }
      }
      // Balcony glass rail + cantilevered canopy roof + rooftop HVAC & dish.
      block(style.steel,0,deckY+1.28,suiteZ+suiteD*0.5+0.88,W+0.8,0.06,0.06);
      block(style.wall,0,deckY+0.72,suiteZ+suiteD*0.5+0.88,W+0.8,0.68,0.05);
      const roofY=deckY+suiteH+0.42;
      block(style.trim,0,roofY,suiteZ+0.9,W+2.4,0.28,suiteD+3.4);
      block(accent,0,roofY-0.06,suiteZ+suiteD*0.5+2.64,W+2.4,0.20,0.08);
      for(const u of [-W*0.26, W*0.26]) {
        block(style.steel,u,roofY+0.55,suiteZ-0.9,3.8,0.82,2.1);
      }
      flagSpots.push(world(-W*0.45,roofY+0.2,suiteZ+1.2), world(W*0.45,roofY+0.2,suiteZ+1.2));
    } else {
      // "open_steep": Uncovered steeply raked sun bleacher opening the
      // skyline to hills & trees, with crisp rear windbreak & steel bracing.
      block(style.wall,0,topY+0.58,rearZ-0.78,W,1.18,0.14);
      block(accent,0,topY+0.86,rearZ-0.70,W,0.34,0.06);
      block(style.steel,0,topY+1.24,rearZ-0.78,W,0.06,0.06);
      for(let x=-W/2+0.6;x<=W/2-0.5;x+=colSpan) {
        block(style.steel,x,(topY+0.6)/2,rearZ-0.96,0.16,topY+1.2,0.18);
        if(x+colSpan<=W/2-0.4) {
          block(style.steel,x+colSpan*0.5,topY*0.46,rearZ-1.0,colSpan*1.12,0.07,0.07,0.34);
        }
      }
      flagSpots.push(world(-W*0.46,topY+1.3,rearZ-0.8), world(W*0.46,topY+1.3,rearZ-0.8));
    }
  }

  // Distinct braking-zone & corner landmarks so viewers recognize each turn.
  function buildLandmark(lm,accent,style,people) {
    if(!lm) return;
    frame.makeRotationY(lm.yaw).setPosition(lm.x,0,-lm.y);
    if(lm.kind==="video_tower") {
      // Giant angled broadcast LED jumbo-screen on twin steel lattice pylons.
      frame.multiply(_rot.makeRotationY(-0.16));
      block(style.concrete,0,0.45,0,5.2,0.9,2.6);
      for(const u of [-2.05,2.05]) {
        block(style.wall,u,5.1,0,0.34,10.2,0.38);
        block(style.steel,u,5.1,-0.55,0.16,10.0,0.16);
      }
      for(let h=1.8;h<=6.2;h+=1.5) {
        block(style.steel,0,h,-0.25,4.1,0.12,0.14,h%3<1.5 ? 0.30 : -0.30);
      }
      // Screen cabinet bezel, top header fascia and rear maintenance catwalk.
      block(0x161c22,0,8.65,0.22,10.4,5.9,0.78);
      block(accent,0,11.95,0.26,10.4,0.62,0.36);
      block(style.trim,0,12.34,0.26,10.6,0.14,0.44);
      block(style.steel,0,5.55,-0.55,9.6,0.12,1.1);
      block(style.steel,0,6.45,-1.05,9.6,0.06,0.06);
      addScreen(0,8.65,0.63,9.8,5.3,0,0);
    } else if(lm.kind==="control_tower") {
      // Multi-storey race-direction / commentary tower with cantilevered
      // glass observation deck and communications mast.
      block(style.concrete,0,2.2,0,5.8,4.4,5.4);
      block(style.wall,0,2.1,2.74,2.8,3.2,0.12);
      block(style.concrete,0,7.2,-0.5,4.4,11.6,4.4);
      // Recessed vertical stair-core glazing slit.
      lamp(new THREE.Color(0.24,0.32,0.42),0,7.4,1.74,0.72,7.2,0.08);
      // Two-level cantilevered glazed race-control deck.
      for(const [y,w,d,h] of [[10.6,7.0,6.2,2.5],[13.5,7.8,6.8,2.7]]) {
        block(style.trim,0,y-h*0.5-0.16,0.2,w+0.9,0.30,d+0.9);
        block(0x151e28,0,y,0.2,w-0.4,h,d-0.4);
        const lit=y>12 ? new THREE.Color(0.62,0.48,0.32) : new THREE.Color(0.28,0.38,0.48);
        lamp(lit,0,y+0.05,0.2+d*0.5-0.16,w-0.9,h-0.48,0.08);
        for(const sx of [-1,1]) lamp(lit,sx*(w*0.5-0.16),y+0.05,0.2,0.08,h-0.48,d-0.9);
        for(let u=-w*0.42;u<=w*0.43;u+=w*0.21) block(style.steel,u,y,0.2+d*0.5-0.1,0.09,h,0.10);
      }
      block(style.trim,0,15.05,0.2,8.8,0.34,7.8);
      block(accent,0,15.02,4.14,8.8,0.24,0.08);
      // Rooftop antenna mast, radar housing and aviation beacon.
      block(style.steel,0,15.65,-1.2,2.2,0.9,1.8);
      block(style.trim,1.6,18.2,-0.6,0.14,6.1,0.14);
      block(style.steel,1.6,19.4,-0.6,1.3,0.10,0.10);
      lamp(amber,1.6,21.35,-0.6,0.18,0.22,0.18);
    } else if(lm.kind==="scoring_pylon") {
      // Iconic slim 19m motorsport timing/position pylon.
      block(style.concrete,0,0.6,0,3.8,1.2,2.8);
      block(0x181f27,0,9.5,0,2.7,17.2,1.65);
      for(const u of [-1.42,1.42]) block(style.trim,u,9.7,0,0.16,17.6,1.82);
      block(accent,0,18.6,0,2.9,1.15,1.85);
      block(style.trim,0,19.45,0,0.12,1.2,0.12);
      lamp(amber,0,20.1,0,0.18,0.22,0.18);
      addScreen(0,9.6,0.85,2.3,15.8,1,0);
      addScreen(0,9.6,-0.85,2.3,15.8,1,Math.PI);
    } else if(lm.kind==="media_pavilion") {
      // Elevated cantilevered glass media/commentary bridge over the plaza.
      for(const u of [-3.6,3.6]) {
        pitched(style.concrete,u,2.4,0,0.75,5.1,1.6,0,0,u<0 ? -0.18 : 0.18);
        block(style.concrete,u,0.4,0,1.6,0.8,2.2);
      }
      block(style.soffit,0,4.85,0,11.8,0.42,6.2);
      block(0x18222d,0,6.85,-0.2,11.2,3.5,5.6);
      for(let u=-4.5;u<=4.5;u+=2.25) {
        const lit=u%4.5===0 ? new THREE.Color(0.58,0.44,0.28) : new THREE.Color(0.24,0.34,0.45);
        lamp(lit,u,6.9,2.64,2.05,2.9,0.08);
        block(style.steel,u-1.12,6.85,2.68,0.10,3.4,0.12);
      }
      block(style.trim,0,8.76,0.3,12.4,0.34,6.9);
      block(accent,0,8.70,3.78,12.4,0.22,0.08);
      // Rooftop camera platform & perimeter safety rail.
      block(style.steel,0,9.5,2.9,11.6,0.06,0.06);
      for(let u=-5.6;u<=5.6;u+=2.8) block(style.steel,u,9.15,2.9,0.06,0.72,0.06);
      if(!mobile) {
        people.add(-2.0,8.95,2.2,0.85,true,0);
        people.add(1.6,8.95,2.3,0.85,true,0);
      }
    } else if(lm.kind==="arch_gate") {
      // Sculptural angled steel fan-zone portal spanning the access road.
      const span=Math.max(8.5, Math.min(13.5, lm.gap-1.2));
      const h=6.9;
      for(const sgn of [-1,1]) {
        block(style.concrete,sgn*(span*0.5+0.2),0.55,0,1.2,1.1,1.6);
        pitched(style.wall,sgn*(span*0.48),h*0.5,0,0.48,h,0.75,0,0,sgn*0.09);
      }
      block(style.wall,0,h+0.15,0,span+1.6,1.25,1.15);
      block(accent,0,h+0.35,0.61,span+1.6,0.48,0.08);
      block(style.trim,0,h+0.86,0,span+1.9,0.18,1.35);
      for(let u=-span*0.36;u<=span*0.37;u+=span*0.24) {
        lamp(soft,u,h-0.52,0.2,1.4,0.08,0.16);
      }
    }
  }

  for(const [index,venue] of venues.entries()) {
    const {bays, era="modern", landmark}=venue;
    const style=ERA_STYLE[era] ?? ERA_STYLE.modern;
    const accent=style.accents[index%style.accents.length];
    const people=audience.batch(frame,true);
    const covered=index<2 || rnd()>0.35;
    const defaultRows=mobile ? 6 : 8+Math.floor(rnd()*3);
    for(const [j,bay] of bays.entries()) {
      const {kind,half,x,y,yaw}=bay;
      const rearZ=-(bay.depth+8.2);
      frame.makeRotationY(yaw).setPosition(x,0,-y);
      const entrance=frame.clone();
      if(kind==="main") {
        template??=mainStand(hyper,merge);
        const group=template.clone();
        // Each elevated deck needs its own vertices when the road is
        // contoured. The level grid can keep sharing the template.
        if(Math.abs(y)+40>65) group.traverse(o=>{
          if(o.isMesh && !o.isInstancedMesh) o.geometry=o.geometry.clone();
        });
        group.rotation.set(0,yaw+Math.PI,0);
        group.position.set(x,0,-y);
        scene.add(group);
        audience.stand(frame,{rows:16,columns:104,run:0.95,rise:0.5,base:1,front:0.34,era,covered:true,occupancy:0.91+0.08*rnd()});
        for(const u of [-28,-14,0,14,28]) flagSpots.push(world(u,12.63,-1.6));
        // Deep fascia, a shadow reveal and the underside lighting trough.
        block(style.wall,0,12.06,1.92,72,0.68,0.19);
        block(accent,0,12.25,2.06,72,0.24,0.08);
        block(style.concrete,0,0.36,0,70,0.7,1.67);
        block(style.wall,0,3.52,-14.4,69,7,0.26);
        for(let u=-32;u<=32;u+=8) {
          lamp(soft,u,11.69,1.8,6.3,0.08,0.24);
          block(style.steel,u,4.2,-14.6,0.14,8.4,0.24);
        }
        // Central commentary/TV camera box on focal main stands.
        if((index===0 && j===2) || index===1) {
          block(style.wall,0,13.65,-3.2,11.5,2.1,3.8);
          lamp(new THREE.Color(0.35,0.44,0.52),0,13.7,-1.26,10.4,1.35,0.08);
          block(style.trim,0,14.8,-2.9,12.2,0.24,4.5);
          block(accent,0,14.76,-0.62,12.2,0.18,0.07);
        }
      } else if(kind==="club") {
        frame.multiply(new THREE.Matrix4().makeTranslation(0,0,-7.65));
        club(accent);
        // Subtle rooftop hospitality pergola frame distinguishing the wings.
        block(style.trim,0,7.95,0.8,24,0.16,5.2);
        for(const u of [-11.5,0,11.5]) block(style.steel,u,7.2,3.2,0.14,1.5,0.14);
        frame.copy(entrance);
      } else if(bay.variant && bay.variant!=="terrace") {
        buildTerraceVariant(bay,accent,style,people);
      } else {
        frame.multiply(new THREE.Matrix4().makeTranslation(0,0,-7.65));
        terrace(defaultRows-(j===1 ? 0 : 1),covered && (j===1 || index%2===0),accent);
        frame.copy(entrance);
      }

      // Narrow pedestrian portals join closely spaced bays; wide access gaps
      // stay open for service roads, sightlines and corner landmarks.
      const gap=bay.gapBefore ?? 5;
      if(j>0 && gap<9.5) {
        const gate=-half-gap*0.5;
        const postOff=Math.min(2.2, gap*0.38);
        for(const u of [gate-postOff,gate+postOff]) block(style.steel,u,1.92,-1.25,0.17,3.84,0.24);
        block(accent,gate,3.76,-1.25,postOff*2+0.24,0.78,0.35);
        lamp(soft,gate,3.34,-1.19,postOff*2-0.18,0.07,0.13);
        for(let k=0;k<(mobile ? 4 : 9);k++) {
          people.add(gate+(k%3-1)*0.82+rnd()*0.35,0.03,-1.5-1.3*Math.floor(k/3)-rnd()*0.8,
            0.89,true,k%4===0 ? Math.PI : 0);
        }
      } else if(j>0 && gap>=9.5) {
        // Low bollard curbs bordering the wide access plaza / service lane.
        for(const z of [2.2, -2.2, -7.2]) {
          block(style.concrete,-half-1.35,0.38,z,0.24,0.76,0.24);
        }
      }

      // Low retaining wall and guardrail along the front walkway.
      for(const h of [0.25,1.12]) block(h<1 ? style.concrete : style.steel,0,h,2.66,half*2,h<1 ? 0.5 : 0.049,0.16);
      for(let u=-half;u<=half;u+=4) block(style.steel,u,0.79,2.66,0.055,0.68,0.055);
      const big=kind==="main";
      if(kind!=="club") {
        const steps=big ? 6 : 8;
        const stepCols=big ? [-16.9,0,16.9] : (half>=17.5 ? [-11.7,0,11.7] : [0]);
        for(const u of stepCols) {
          for(let k=0;k<steps;k++) {
            const h=(big ? 1 : 1.3)*(k+1)/steps;
            block(era==="heritage" ? 0x999284 : 0x91928e,u,h/2,(big ? 2.25 : 0.85)-k*0.29,1.26,h,0.3);
          }
        }
      }
      if(half>=16) kiosk((j%2 ? -1 : 1)*(half-7.5),accent,style,people,rearZ);
      if(big) kiosk((j%2 ? 1 : -1)*(half-8),style.cream,style,people,rearZ);
      // Break up long rear elevations with gates, fencing and fans.
      const fenceZ=rearZ-2.0;
      for(const u of [-1,1]) {
        block(style.steel,u*(half/2+1),0.97,fenceZ,half-2,0.08,0.09);
        for(let k=2;k<=half;k+=3) block(style.steel,u*k,0.55,fenceZ,0.08,1.1,0.1);
      }
      for(let k=0;k<(mobile ? 4 : Math.round(half*0.75));k++) {
        people.add((rnd()-0.5)*half*1.85,0.03,-bay.depth-1.6-rnd()*1.95,0.81,true,k%2 ? 1.57 : -1.57);
      }
    }
    if(landmark) buildLandmark(landmark,accent,style,people);
    people.build();
  }

  // Merge all broadcast LED screen faces into one single lightweight draw.
  if(screenPanels.length) {
    const pos=[], nor=[], uv=[], mode=[], idx=[];
    const v=new THREE.Vector3(), n=new THREE.Vector3(), nMat=new THREE.Matrix3();
    for(const {m, mode:screenMode} of screenPanels) {
      const base=pos.length/3;
      nMat.getNormalMatrix(m);
      n.set(0,0,1).applyMatrix3(nMat).normalize();
      for(const [px,py,u,vv] of [[-0.5,-0.5,0,0],[0.5,-0.5,1,0],[0.5,0.5,1,1],[-0.5,0.5,0,1]]) {
        v.set(px,py,0).applyMatrix4(m);
        pos.push(v.x,v.y,v.z);
        nor.push(n.x,n.y,n.z);
        uv.push(u,vv);
        mode.push(screenMode);
      }
      idx.push(base,base+1,base+2,base,base+2,base+3);
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute("normal",new THREE.Float32BufferAttribute(nor,3));
    geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
    geo.setAttribute("aMode",new THREE.Float32BufferAttribute(mode,1));
    geo.setIndex(idx);
    const screens=new THREE.Mesh(geo,ledMaterial());
    screens.name="Venue screens";
    scene.add(screens);
  }
}
