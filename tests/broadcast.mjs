// Run via tests/unit/test_graphics.py to use the browser's vendored Three.
import assert from "node:assert/strict";
import { BufferGeometry, Float32BufferAttribute, Matrix4, Object3D, PerspectiveCamera, Scene, Vector2, Vector3, Vector4 } from "three";
import { circuitLight, lightBoxes, lightCircuit, moveClouds } from "./circuit-light.js";
import { inset, perimeter } from "./city-architecture.js";
import { outerDistricts } from "./city-skyline.js";
import { datePalm } from "./date-palm.js";
import { bakeIrradiance } from "./irradiance.js";
import { bakeHorizon, lightProbe, locateProbe, reflectionFrame } from "./local-light.js";
import { terrain } from "./terrain.js";
import { crownGeometry } from "./canopy.js";
import { rigidParts } from "./rig-batches.js";
import { catchFence, tyreStack } from "./catch-fence.js";
import { barrierPlan } from "./barriers.js";
import { gravelBed, disturbGravel } from "./gravel.js";
import { rng, setTrackField } from "./photoreal.js";
import { Waves, poolCoverage } from "./waves.js";
import { circuitWear, racingLine } from "./racing-surface.js";
import { bodyDesign, bodyGeometry, mirrorLift, mirrorOut } from "./bodywork.js";
import { adapt, directorShot, limits, markTrack, motion, sprayVolume, tyreJets, trackside } from "./broadcast.js";
import { planVenues, sitePoint } from "./venues.js";
import { buildVenues } from "./concourses.js";
import { audience, spectatorMesh } from "./audience.js";
import { tyreCasing, updateWear } from "./wear.js";
import { bayDetail, bayWidth, loadingSide } from "./paddock.js";
import { gridSlot } from "./starting-grid.js";
import { applyRide, carDatum, supportBody } from "./ride.js";
import { aeroSurface, fitAero } from "./aero.js";
import { instrumentPod, mountedView, onCar } from "./rollhoop.js";
import { updateDashboard } from "./cockpit.js";
import { shadowGeometry } from "./shadow-geometry.js";

import { readFileSync } from "node:fs";
import { decodeReplay } from "../pit-replay.js";
import { carrierStep, equipment, jackSwing, stopPlan, wheelWork } from "./pit-crew.js";
import { wakeFlux, visorFilm } from "./visor.js";

import { sunAt, CYCLE_SECONDS } from "./cycle.js";

{
  const radius=1090, blocks=mobile=>outerDistricts(radius,mobile,rng(817));
  const city=blocks(false), low=blocks(true);
  assert.deepEqual(city,blocks(false));
  assert.ok(low.length<city.length);
  const towers=city.filter(b=>b.setback<1);
  assert.ok(towers.some(b=>b.spire>0) && towers.some(b=>b.chamfer>0));
  assert.deepEqual(low.filter(b=>b.setback<1),towers);
  for (const b of city) {
    const dx=Math.abs(b.x)-b.w/2, dz=Math.abs(b.z)-b.depth/2;
    assert.ok(Math.hypot(Math.max(dx,0),Math.max(dz,0))>radius,"outer block in the downtown grid");
    assert.ok(b.height>0 && b.setback>0 && b.setback<=1);
  }
}

{
  // A straight with the racing line offset to the left. Compare the same
  // world positions to a neutral field to isolate drainage from noise.
  const cl=Array.from({length:17},(_,i)=>[4*i-32,0]);
  const makeField=(half,line)=>{
    const tfU={uTF:{},uTFbox:{value:new Vector4()},uTFedge:{}};
    const water=setTrackField({userData:{tfU}},cl,cl.map(()=>0),half,{R:32,N:128,line:cl.map(()=>line)});
    tfU.uTF.value.dispose();
    return water;
  };
  const water=makeField(7.5,2), neutral=makeField(24,18);
  const delta=z=>water.basinAt(0,z)-neutral.basinAt(0,z);
  assert.ok(delta(-2)<-0.03 && delta(2)>-0.005,"the swept path follows the racing line");
  assert.ok(delta(-6.5)>0.05 && delta(6.5)>0.05,"both kerbs collect water");
  let full=0, shallow=0, dry=0;
  for(let i=-600;i<=600;i++) {
    const x=i*0.05, z=4*Math.sin(x);
    const sample=wet=>water.puddleAt(x,z,wet);
    assert.equal(sample(0),0);
    const mid=sample(0.5);
    assert.ok(sample(0.25)<=mid && mid<=sample(0.85));
    assert.equal(mid,poolCoverage(water.basinAt(x,z),0.5));
    assert.ok(Math.abs(mid-water.puddleAt(x+0.001,z,0.5))<0.05);
    if(mid===0) dry++;
    else if(mid===1) full++;
    else shallow++;
  }
  assert.ok(full && shallow && dry,"distinct pools, soft shores and exposed asphalt");
  const waves=new Waves(32);
  waves.setWater(water.basinAt,1);
  assert.ok(waves.depth.some(d=>d>0));
  waves.setWater(()=>0,1);
  assert.ok(waves.depth.every(d=>d===0),"a new track invalidates cached basins");
}

{
  const bounds={minx:-75,maxx:75,miny:-75,maxy:75,span:150};
  const layout={centerline:[[0,0]],half_width:7.5};
  const canopy=[12,0,6,18];
  for(const low of [false,true]) {
    const {map,transform:v}=bakeIrradiance(layout,bounds,[],canopy,low);
    const {data,width,height}=map.image;
    const pixel=(x,z)=>4*(Math.floor((x-v.x)*v.z*width)+width*Math.floor((z-v.y)*v.w*height));
    const centre=pixel(0,0),open=pixel(-65,62);
    assert.equal(data[centre+3],0,"the racing surface returns neutral light");
    assert.equal(data[open+3],255,"the verge returns green light");
    assert.ok(data[centre]<128,"the open hemisphere leans away from the tree");
    assert.ok(data[centre+2]<data[open+2],"the crown intercepts light above the track");
    map.dispose();
  }
}

{
  // The glazing stays behind all eight faces, including the two inner
  // corners of the courtyard. Each floor uses the same mitred corners.
  const block=[[12,-40],[72,-40],[72,40],[12,40],[12,15],[45,15],[45,-15],[12,-15]];
  assert.deepEqual(inset(perimeter(block),2),
    [[14,-38],[70,-38],[70,38],[14,38],[14,17],[47,17],[47,-17],[14,-17]]);
  const podium=[[10,-45],[75,-45],[75,45],[10,45]];
  const layout={centerline:[[0,0]],half_width:7.5};
  const bounds={minx:-75,maxx:75,miny:-75,maxy:75,span:150};
  for(const low of [false,true]) {
    lightCircuit(layout,bounds,[],[],low,[[block,138],[podium,15]]);
    const v=circuitLight.fieldSpace.value;
    const {data,width,height}=circuitLight.fieldMap.value.image;
    const pixel=(x,z)=>4*(Math.floor((x-v.x)*v.z*width)+width*Math.floor((z-v.y)*v.w*height));
    assert.equal(data[pixel(25,28)+3],138,"the tower rises through the podium");
    assert.equal(data[pixel(25,0)+3],15,"the courtyard only sees the podium roof");
    assert.equal(data[pixel(0,0)+3],0,"the track has no roof");
    assert.ok(data[pixel(0,0)+2]<255,"buildings shade the track");
    assert.ok(data[pixel(0,0)]<128,"the open sky points away from the building");
    assert.equal(circuitLight.fieldIsCity.value,true);
    lightCircuit(layout,bounds,[],[],low);
    assert.equal(circuitLight.fieldIsCity.value,false,"a forest reveal restores grass bounce");
  }
}
{
  // The street and roof palms share a material and use different scales.
  // All wind weights and UVs must survive both geometry presets.
  const palm=datePalm(12,false), low=datePalm(12,true);
  assert.ok(low.attributes.position.count<palm.attributes.position.count);
  for (const tree of [palm,low,datePalm(1,false)]) {
    const {position,uv,fl}=tree.attributes;
    assert.equal(position.count,uv.count);
    assert.equal(fl.count,position.count);
    assert.ok(position.array.every(Number.isFinite));
    assert.ok(uv.array.every(v=>v>=0 && v<=1));
    assert.ok(fl.array.every(v=>v>=0 && v<=1));
    tree.computeBoundingBox();
    assert.equal(tree.boundingBox.min.y,0);
    for(let i=0;i<position.count;i++) {
      if(position.getY(i)<0.4*tree.boundingBox.max.y) assert.equal(fl.getX(i),0);
    }
    tree.dispose();
  }
}
assert.equal(CYCLE_SECONDS,1200);
assert.equal(sunAt(0).lamps,1);
assert.equal(sunAt(300).dusk,1);
assert.equal(sunAt(600).day,1);
assert.equal(sunAt(600).lamps,0);
assert.equal(sunAt(900).dusk,1);
assert.ok(sunAt(300).x>0 && sunAt(900).x<0);
for (let t=0;t<1200;t++) {
  const sun=sunAt(t);
  assert.deepEqual(sun,sunAt(1200+t));
  assert.ok(Math.abs(Math.hypot(sun.x,sun.y,sun.z)-1)<1e-6);
  const next=sunAt(t+1);
  for(const key of ["day","dusk","lamps","direct"]) {
    assert.ok(sun[key]>=0 && sun[key]<=1);
    assert.ok(Math.abs(next[key]-sun[key])<0.04);
  }
}

const archive=JSON.parse(readFileSync(new URL("../pit-replay.json",import.meta.url)));
{
  const line = y => Array.from({length:32},(_,i)=>[i*4,y]);
  const track = {centerline:line(0),wall_left:line(22),wall_right:line(-22),
    curvature:line(0).map((_,i)=>i===15 ? -0.02 : 0)};
  const {walls,stacks} = barrierPlan(track,([x])=>x===56);
  assert.deepEqual(walls[1],track.wall_right);
  assert.deepEqual(track.wall_left,line(22),"collision polyline remains unmodified");
  assert.equal(walls[0][15][1],22.71);
  assert.equal(walls[0][14][1],22);
  const stack = tyreStack();
  stack.computeBoundingBox();
  assert.ok(stacks.length>40);
  for (let i = 0; i < stacks.length; i++) {
    const [x,y] = stacks[i];
    assert.ok(x<52 || x>=60,"no stacks across the pit");
    assert.ok(y+stack.boundingBox.min.z>=22 && y+stack.boundingBox.max.z<22.71);
    if (i) assert.ok(x-stacks[i-1][0]>0.65,"no duplicate stacks at wall joins");
  }
  const trap = new BufferGeometry();
  trap.setAttribute("position",new Float32BufferAttribute([-8,0,-22,8,0,-22,8,0,-11,-8,0,-11],3));
  trap.setIndex([0,2,1,0,3,2]);
  const bed = gravelBed();
  bed.add(trap);
  const car = {id:5,x:0,y:11,v:36,st:"track"};
  const axles = {F:[1.7,0,0.84],R:[-1.7,0,0.87]};
  assert.equal(bed.wheels(car,axles,1,0),5,"both left wheels entered first");
  assert.equal(bed.wheels({...car,st:"pit"},axles,1,0),0);
  assert.equal(bed.wheels({...car,y:13},axles,1,0),15);
  assert.equal(bed.wheels({...car,y:21.9},axles,1,0),10);
  assert.equal(bed.wheels({...car,y:8},axles,1,0),0);
  assert.equal(bed.wheels(car,axles,0,1),3,"front axle enters first");
  function eject(hz,wetness) {
    const fx = {gravelEmit:new Map(),smoke:{list:[],cap:700}};
    for(let i=0;i<hz;i++) disturbGravel(fx,car,5,axles,1,0,1/hz,wetness);
    assert.ok(fx.smoke.list.every(p=>p.z<-11 && Number.isFinite(p.vy)));
    return fx.smoke.list;
  }
  assert.equal(eject(30,0).length,eject(60,0).length);
  assert.ok(eject(30,0).some(p=>p.kind===1));
  assert.ok(eject(30,1).every(p=>p.kind===2),"no suspended dust from wet gravel");
}
{
  const track=archive.track;
  const surround=new Scene();
  const x=track.centerline.map(p=>p[0]),y=track.centerline.map(p=>p[1]);
  const minx=Math.min(...x), maxx=Math.max(...x), miny=Math.min(...y), maxy=Math.max(...y);
  const cx=(minx+maxx)/2, cy=(miny+maxy)/2;
  const ground=terrain(surround,{cx,cy,minx,maxx,miny,maxy},track.scenery_seed);
  assert.ok(track.centerline.every(([u,v])=>ground(u,v)===0));
  assert.equal(ground(maxx+121,maxy+121),0);
  assert.ok(ground(maxx+520,cy)>5);
  const slopes=surround.children[0].geometry.attributes.normal;
  for(let i=0;i<slopes.count;i++) assert.ok(slopes.getY(i)>0);
  // Test points in both faces of each terrain cell. Check in metres at
  // off-centre positions, where re-evaluating the ridge was unreliable.
  const land=surround.children[0].geometry;
  const sample=new Vector3(),point=new Vector3();
  for(let i=0;i<land.index.count;i+=337*3) {
    sample.set(0,0,0);
    for(let j=0;j<3;j++)sample.addScaledVector(
      point.fromBufferAttribute(land.attributes.position,land.index.getX(i+j)),[0.32,0.17,0.51][j]);
    assert.ok(Math.abs(ground(sample.x,-sample.z)-Math.max(0,sample.y))<0.002);
  }
  for(const pine of [true,false]) {
    const tree=crownGeometry(pine);
    const proxy=crownGeometry(pine,true);
    assert.equal(proxy.index.count,6*6);
    for(let i=0;i<24;i++) {
      const corner=9*Math.floor(i/4)+[0,2,6,8][i%4];
      for(const k of ["position","uv"]) {
        const a=proxy.attributes[k], b=tree.attributes[k];
        for(let j=0;j<a.itemSize;j++)assert.equal(a.array[i*a.itemSize+j],b.array[corner*b.itemSize+j]);
      }
    }
    assert.equal(tree.index.count,6*4*6);
    const {position,normal,uv}=tree.attributes;
    assert.equal(normal.count,position.count);
    for(let i=0;i<uv.count;i++){
      assert.ok(uv.getX(i)>=0 && uv.getX(i)+(pine ? 0.1875 : 0.3125)<=1);
      assert.ok(uv.getY(i)>=0 && uv.getY(i)<=1);
      assert.ok(Math.abs(point.fromBufferAttribute(normal,i).length()-1)<0.00001);
    }
  }
  const fence=new Scene();
  catchFence(fence,[[track.wall_left,true,1],[track.wall_right.slice(10,53),false,-1]]);
  assert.equal(fence.children.length,3);
  for(const mesh of fence.children) {
    mesh.geometry.computeBoundingSphere();
    assert.ok(Number.isFinite(mesh.geometry.boundingSphere.radius));
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
  }
  assert.equal(fence.children[2].material.depthWrite,false);
  assert.ok(fence.children[0].count>100);
  const line=racingLine(track);
  assert.equal(line.length,track.centerline.length);
  for (let i=0;i<line.length;i++) {
    assert.ok(Math.abs(line[i])<track.half_width-1);
    assert.ok(Math.abs(line[i]-line[(i+1)%line.length])<1,"no step across the timing line");
  }
  assert.ok(Math.max(...line)>4 && Math.min(...line)<-4);
  const map=circuitWear(track,true), repeat=circuitWear(track,true);
  assert.deepEqual(map.image.data,repeat.image.data);
  {
    // Even with a perfectly straight racing line the tyres follow several
    // slightly different paths. The accumulated rubber wraps at lap zero.
    const straight=circuitWear({...track,curvature:line.map(()=>0)},true,line.map(()=>0));
    const {data,width,height}=straight.image;
    const rubber=(i,j)=>data[4*(i+j*width)];
    const peaksAt=new Set();
    for(let i=0;i<width;i++) {
      let peak=height/2;
      for(let j=height/2;j<height;j++) if(rubber(i,j)>rubber(i,peak)) peak=j;
      peaksAt.add(peak);
    }
    assert.ok(peaksAt.size>=4,"vary the path of the right tyres");
    for(let j=0;j<height;j++) assert.ok(Math.abs(rubber(0,j)-rubber(width-1,j))<30);
    straight.dispose();
  }
  const high=circuitWear(track), ages=new Set();
  const age=(texture,x,y)=>texture.image.data[4*(x+y*texture.image.width)+3];
  for(let row=12;row<map.image.height;row+=24) {
    assert.equal(age(map,0,row),age(map,map.image.width-1,row),"paving wraps across the finish");
    for(let x=0;x<map.image.width;x++) {
      const v=age(map,x,row);
      ages.add(v);
      assert.ok(v===age(high,x*2,row*2) || v===age(high,x*2+1,row*2),"same repair on both tiers");
    }
  }
  assert.ok(ages.size>10);
  high.dispose();
  const peaks=[0,0,0];
  const pixels=map.image.data;
  for(let i=0;i<pixels.length;i+=4) for(let channel=0;channel<3;channel++)
    peaks[channel]=Math.max(peaks[channel],pixels[i+channel]);
  assert.ok(peaks.every(p=>p>100));
  assert.equal(map.flipY,false);
  map.dispose(); repeat.dispose();
  const paths=[...track.centerline,...track.pit.path];
  const clear=(x,y,r)=>paths.every(([u,v])=>(x-u)**2+(y-v)**2>=r*r);
  const venues=planVenues(track,clear,(...pt)=>paths.push(pt));
  assert.ok(venues.length>=4);
  const boxes=track.pit.boxes;
  lightBoxes(boxes);
  const lights=circuitLight.workSize.value;
  assert.ok(lights.x>0 && lights.y>=8);
  moveClouds(sunAt(600),Math.PI,0);
  const dry=lights.z;
  assert.equal(circuitLight.cloudPlane.value.z,1);
  moveClouds(sunAt(0),0,0);
  assert.ok(lights.z>dry);
  assert.equal(circuitLight.cloudPlane.value.z,0);
  lightBoxes([]);
  assert.equal(lights.y,0);

  const runs=[[track.wall_left,true,1],[track.wall_right.slice(3,11),false,-1]];
  const [tx,ty]=track.centerline[0], h=track.heading[0];
  const crowns=[tx-41*Math.sin(h),ty+41*Math.cos(h),5,12];
  const sky=bakeHorizon(track,runs,venues.flatMap(s=>s.bays),crowns);
  const {data,width,height}=sky.image;
  assert.equal(width,track.s.length);
  assert.equal(height,4);
  assert.equal(data[3],255);
  assert.equal(data[4*width+3],0,"no wall at a gap in the actual barrier");
  assert.ok(data[8*width+3]>64,"the planted tree is above the left horizon");
  const u=lightProbe(), car={id:1,x:tx,y:ty,h,s:track.length-1};
  const close={id:2,x:tx+2,y:ty,h,color:"#ff0000"};
  const far={id:3,x:tx,y:ty-5,h,color:"#0000ff"};
  locateProbe(u,track,sky,car,[car,far,close],true);
  assert.equal(u.trackProbe.value,sky);
  assert.equal(u.trackStation.value.w,1);
  const camera=new PerspectiveCamera(49,16/9,0.1,500);
  camera.lookAt(1,0,0);
  camera.updateMatrixWorld();
  const vp=new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
  const pass={enabled:true,uniforms:{valid:{value:false},prevVP:{value:vp}},history:{texture:sky}};
  reflectionFrame(pass);
  assert.equal(u.paintHistory.value,null,"no history read after a resize or a cut");
  pass.uniforms.valid.value=true;
  reflectionFrame(pass);
  assert.equal(u.paintHistory.value,sky);
  assert.ok(Math.abs(u.paintScale.value.x-camera.projectionMatrix.elements[0]*0.5)<1e-6);
  assert.ok(Math.abs(u.paintScale.value.y-camera.projectionMatrix.elements[5]*0.5)<1e-6);
  reflectionFrame(null);
  assert.equal(u.paintHistory.value,null);
  assert.equal(u.paintScale.value.length(),0);
  assert.deepEqual(u.rivalPaint.value.map(c=>c.toArray()),[[1,0,0,1],[0,0,1,1]]);
  const first=u.trackStation.value.x;
  car.x+=Math.cos(h)*0.45; car.y+=Math.sin(h)*0.45;
  locateProbe(u,track,sky,car,[car,close],true,true);
  assert.equal(u.trackStation.value.w,2);
  assert.ok(Math.abs(u.trackStation.value.x-first-0.45)<0.001,"reflectors advance between network ticks");
  assert.equal(u.rivalPaint.value[1].w,0,"leaving the shot cannot leave a stale reflection");
  locateProbe(u,track,sky,car,[car],false);
  assert.equal(u.trackStation.value.w,0);
  sky.dispose();
  assert.equal(venues[0].side,-Math.sign(track.pit.lane_offset));
  assert.deepEqual(venues[0].bays.map(b=>b.kind),["club","main","main","main","club"]);
  assert.ok(venues.slice(1).every(v=>v.bays.every(b=>b.kind!=="club")));
  for(const {i,side,bays} of venues) {
    assert.ok(bays.length>=3);
    if(bays.every(b=>b.kind==="terrace")) {
      assert.ok(track.curvature[i]*side<0,"outside of the bend");
      assert.ok(bays[0].yaw>bays[1].yaw && bays[1].yaw>bays[2].yaw);
    }
    for(const b of bays) for(const x of [-b.half,b.half]) {
      const [px,py]=sitePoint(b,x,3);
      assert.ok(track.centerline.every(([u,v])=>Math.hypot(u-px,v-py)>track.wall+7.5));
    }
  }
  assert.deepEqual(planVenues(track,()=>false,()=>assert.fail("reserved rejected site")),[]);
  const scene=new Scene(), noop=()=>{};
  buildVenues({scene,track,venues,frame:new Matrix4(),flagSpots:[],mobile:false,rnd:()=>0.5,
    block:noop,lamp:noop,club:noop,terrace:noop,hyper:{seating:noop,canopy:noop},merge:parts=>parts[0],
    audience:{stand:noop,batch:()=>({add:noop,build:noop})}});
  const paving=scene.getObjectByName("Spectator concourses").geometry.attributes.normal;
  for(let i=0;i<paving.count;i++) assert.ok(paving.getY(i)>0.99,"pavement must face upwards");
  const stand=scene.getObjectByName("Main grandstand");
  const front=new Vector3(0,0,-1).applyQuaternion(stand.quaternion);
  const bay=venues[0].bays[1];
  assert.ok(front.dot(new Vector3(Math.sin(bay.yaw),0,Math.cos(bay.yaw)))>0.999);
}
const replay=decodeReplay(archive);
assert.equal(replay[0].cars.length,22);
assert.equal(replay[0].track_id,archive.track.id);
assert.deepEqual(replay.flatMap(s=>s.events),archive.stops);
assert.ok(replay.some(s=>s.pitReplay.shot==="pitwide" && s.pitReplay.id===15));
const racing=decodeReplay({...archive,stops:undefined,events:archive.stops});
assert.deepEqual(racing.flatMap(s=>s.events),archive.stops);
assert.ok(racing.every(s=>!s.pitReplay && s.cars.length===22 && s.race.lap>=1));
assert.ok(replay.every((s,i)=>!i || s.t>replay[i-1].t));
const service=stopPlan(archive.stops.find(e=>e.car===15));
assert.deepEqual(service,{seconds:2.7,t:13307.66,tyres:4,compound:"inter"});
assert.equal(stopPlan({text:"pit entry",t:90}),null);
assert.equal(stopPlan({text:"a pit stop: no tyres, parked -0.04 m, repair  (2.9s)",t:1}).tyres,0);
assert.equal(stopPlan({text:"b pit stop: 2 tyres hard, parked -0.06 m,  (2.0s)",t:1}).tyres,2);
assert.equal(stopPlan({text:"b pit stop: medium → hard (9.5s)",t:1}).tyres,4);
{
  const timing={gunA:0.12,offA:0.42,offB:0.82,onA:0.8,onB:1.28,gunB:1.3,gunC:1.72};
  for(let k=0;k<4;k++) {
    const front=k<2,side=k%2?1:-1;
    const axle=front?1.55:-2.05,span=front?0.8:0.78;
    const wheel=[axle,side,front?1:-1,span];
    const work=(role,s)=>wheelWork(role,k,wheel,0.46,s,-1,timing);
    const hub=new Vector3(axle,0.46,span*side);
    assert.ok(work("off",timing.offA).tyres[0].p.distanceTo(hub)<1e-6);
    assert.ok(work("on",timing.onB-0.0001).tyres[0].p.distanceTo(hub)<1e-6);
    assert.equal(work("off",timing.offA-0.001).tyres.length,0);
    assert.equal(work("on",timing.onB).tyres.length,0);
    const tool=work("gun",0.25).gun;
    assert.ok(tool.spin && tool.dir===-side);
    assert.ok(Math.abs(side*tool.p.z-0.419-span-(front?0.159:0.205))<0.006);
    assert.ok(work("gun",0.83).gun.p.y>0.9);
    for(let n=0;n<=150;n++)for(const role of ["gun","off","on"]) {
      const {fig,tyres}=work(role,n/60);
      const across=new Vector3(Math.sin(fig.yaw),0,Math.cos(fig.yaw));
      if(fig.hands)assert.ok(fig.hands[1].clone().sub(fig.hands[0]).dot(across)>0);
      if(tyres.length) {
        for(const h of fig.hands) {
          const grip=h.clone().sub(tyres[0].p);
          assert.ok(Math.abs(Math.hypot(grip.x,grip.y)-0.36)<0.01);
          assert.ok(Math.abs(grip.z)<(front?0.153:0.203));
        }
        const lifts=[-1,1].map(side=>carrierStep(fig,side,new Vector3()));
        assert.ok(Math.min(...lifts)<1e-6 && Math.max(...lifts)<=1);
      }
    }
  }
}
const carAt=t=>replay.find(f=>f.t>=t).cars.find(c=>c.id===15);
assert.equal(carAt(service.t-0.5).st,"pit_in");
assert.equal(carAt(service.t+0.15).tyre,"medium");
assert.equal(carAt(service.t+2.95).tyre,"inter");
assert.equal(carAt(service.t+2.95).st,"boxed","the release follows the tyre change");
assert.equal(carAt(service.t+4).st,"pit_out");
const driver={id:1,x:0,y:0,h:0,v:59}, ahead={...driver,id:2,x:9};
assert.equal(wakeFlux(driver,[driver,ahead],0),0);
assert.ok(wakeFlux(driver,[ahead],0.8)>0.75);
assert.equal(wakeFlux(driver,[{...ahead,x:-5}],1),0);
assert.equal(wakeFlux(driver,[{...ahead,h:Math.PI}],1),0);
const visor=visorFilm();
assert.ok(visor.update(driver,[ahead],"cockpit",1/60,0,0.8,16/9)>0);
assert.ok(visor.texture.image.data.some(x=>x>0));
assert.equal(visor.update(driver,[ahead],"tv",1/60,0.6,1,16/9),0);
assert.equal(visor.update(driver,[],"tcam",1/60,0,0,16/9),0);

const budget = limits(1920,1080,2,1,false);
assert.equal(budget.max,4/3);
assert.equal(limits(1920,1080,1,1,false).max,1);
const gov = { ...budget, ema: 16.67, at: 0 };
let ratio = budget.max;
for (let i=1; i<=95; i++) ratio = adapt(gov,0.05,i*50,ratio,false);
assert.equal(ratio,budget.min);
assert.equal(adapt(gov,1,3000,ratio,false),ratio);
for (let i=1; i<=540; i++) ratio = adapt(gov,1/60,3000+i*1000/60,ratio,false);
assert.ok(ratio > budget.min && ratio <= budget.max);
const capped = {...budget,ema:1000/30,at:0,aoOff:false};
for (let i=0;i<151;i++) {
  const interval = i%40===32 ? 2/30 : 1/30;
  assert.equal(adapt(capped,interval,i*1000/30,1,true),1);
}
assert.equal(capped.aoOff,false,"isolated hitches at 30 Hz preserve AO and resolution");
let reduced=1;
for(let i=0;i<10;i++) reduced=adapt(capped,0.048,6000+i*48,reduced);
assert.ok(reduced<1 && !capped.aoOff,"retain contact shading under load");
const cappedStartup={...budget,ema:1000/30,at:0};
let recovering=budget.max;
for(let i=0;i<90;i++)
  recovering=adapt(cappedStartup,i===40 ? 1/60 : 1/30,10000+i*1000/30,recovering);
assert.equal(recovering,budget.max,"one short tick can't lower the 30 Hz resolution");
for(let i=0;i<10;i++) recovering=adapt(cappedStartup,0.05,13000+i*50,recovering);
assert.ok(recovering<budget.max,"sustained overload reduces resolution even on battery");
for(let i=0;i<850;i++) recovering=adapt(cappedStartup,1/30,13500+i*1000/30,recovering);
assert.equal(recovering,budget.max,"a capped browser recovers from the startup drop");
const lowCap={...limits(1920,1080,1,0.8,true),at:0,ema:1000/30};
let lowScale=lowCap.min, allocations=0;
for(let i=0;i<780;i++) {
  const next=adapt(lowCap,1/30,10000+i*1000/30,lowScale);
  if(next!==lowScale) allocations++;
  lowScale=next;
}
assert.equal(lowScale,lowCap.max);
assert.equal(allocations,3,"recover Low resolution within one clip without a fourth resize");
const uneven={...budget,ema:1000/30,at:0};
let variableScale=budget.min;
for(let i=0;i<600;i++) variableScale=adapt(uneven,i%2 ? 0.035 : 0.032,i*33.5,variableScale);
assert.equal(variableScale,budget.min,"irregular rendering is not proof of a display cap");
const target={...budget,ema:16,at:0};
let adaptive=budget.max;
for(let i=1;i<=100;i++) adaptive=adapt(target,i%3===0 ? 2/60 : 1/60,i*22,adaptive);
assert.ok(adaptive<budget.max,"sustained missed 60 Hz frames reduce scene resolution");

const camera = { position: new Vector3() };
function wake(y, water) {
  const time = {value:0}, volume = sprayVolume(null,time);
  camera.position.set(0,1,-y);
  const car = {id:1,x:0,y,h:0,v:90};
  for (let frame=0; frame<40; frame++) {
    time.value += 1/30;
    car.x += car.v/30;
    volume.update([car],camera,0.9,[],1,false,water);
  }
  const { count, geometry, instanceMatrix } = volume.mesh;
  const flow = geometry.attributes.wake.array.slice(0,4*count);
  assert.ok(flow.every(Number.isFinite));
  const center = flow.filter((age,i) => i%4 === 0 && flow[i+3] === 0);
  assert.equal(count - center.length,32,"two tyre streams over the first 48 metres");
  assert.equal(center.filter(age=>age<0.25).length,6,"low sheet below the diffuser");
  assert.ok(center.filter(age=>age>0.5).length >= 8,"the tail merges and fades below the density cutoff");
  assert.ok(flow.some((value,i) => i%4 === 0 && value > 1),"old spray survives at speed");
  const data = geometry.attributes.plume.array.slice(0,3*count);
  assert.ok(instanceMatrix.array.every(Number.isFinite));
  assert.ok(data.every(Number.isFinite));
  car.x += 60;
  volume.update([car],camera,0.9,[],1,false,water);
  assert.equal(volume.mesh.count,0, "a teleport clears old spray");
  car.x += 6;
  volume.update([car],camera,0,[],1,false);
  assert.equal(volume.mesh.count,0, "dry track");
  return data.filter((_,i) => i%3 === 2);
}
assert.deepEqual(wake(0),wake(815), "optical depth is independent of world origin");
assert.deepEqual(wake(0),wake(-630));
const damp = wake(0,()=>0), pooled = wake(0,()=>1);
assert.ok(Math.max(...pooled) > Math.max(...damp)*1.7, "puddles feed denser spray");

for (const pitch of [-0.006,0,0.003]) for(const roll of [-0.012,0,0.012]) {
  const body=new Object3D();
  body.rotation.set(roll,0,pitch);
  body.position.y=-0.016;
  supportBody(body);
  for(const z of [-0.98,0.98]) for(const [x,y] of [[2.84,0.026],[2.12,0.026],[-2.78,0.036]]) {
    const corner=body.localToWorld(new Vector3(x,y,z));
    assert.ok(corner.y+carDatum>0.0269,"braking and roll preserve endplate clearance");
  }
}
const poses = motion();
const road=markTrack({customProgramCacheKey:()=>"asphalt",onBeforeCompile(s){s.original=true;}});
const shader={fragmentShader:"#include <opaque_fragment>"};
road.onBeforeCompile(shader);
assert.ok(shader.original && shader.fragmentShader.includes("gl_FragColor.a=32.0"));
assert.notEqual(road.customProgramCacheKey(),"asphalt");
const car = { id: 42, x: 15, y: 20, h: 0 };
poses.update([{ c: car }]);
car.x = 18;
poses.update([{ c: car }]);
assert.equal(poses.uniforms.carThen.value[0].x,15);
car.x = 90;
poses.update([{ c: car }]);
assert.equal(poses.uniforms.carThen.value[0].x,90);
// Five rivals are closer to the optical aim point than the camera car.
// Never drop its motion, nor reorder the wake and rain-light candidates.
const pack=Array.from({length:5},(_,id)=>({c:{id,x:110+id,y:20,h:0}}));
poses.update(pack,car);
assert.deepEqual(poses.uniforms.carNow.value.map(p=>p.x),[90,110,111,112]);
assert.equal(pack[0].c.id,0);
car.x=91;
poses.update([pack[2],{c:car},pack[0],pack[1]],car);
assert.deepEqual(poses.uniforms.carThen.value.map(p=>p.x),[90,112,110,111]);
poses.update([],car);
assert.equal(poses.uniforms.carNow.value[0].x,91);
assert.equal(poses.uniforms.carNow.value[1].x,1e6);

const track = {s:[0,200],curvature:[0,0],centerline:[[0,0],[50,0]],wall:20};
const shot = trackside(track,(cl,i)=>cl[i],[[[[4,-2],[4,2]],false]]);
const pos = new Vector3(10,0,0);
const frame = shot({id:1,x:10,y:0},[],pos,1.7,0.033);
assert.equal(frame.station.x,50, "reject nearer camera behind a wall");
assert.ok(Number.isFinite(frame.fov));

for (const shot of ["chase","wheel","orbit","cockpit","parade"]) {
  assert.ok(["tv","tcam","rear"].includes(directorShot(shot)),shot);
}
for (const shot of ["tv","tcam","rear","heli","pitwide"]) assert.equal(directorShot(shot),shot);

const blocked = trackside(track,(cl,i)=>cl[i],[[[[4,-2],[4,2],[30,2],[30,-2]],false]]);
assert.equal(blocked({id:1,x:10,y:0},[],pos,1.7,0.033),null,"no view through the pit wall");

const raised = trackside({...track, curvature:[0,0.01]},(cl,i)=>cl[i],[[[[47,-2],[47,2]],false]]);
const bend = raised({id:2,x:37,y:0},[],new Vector3(37,0,0),1.7,1/30);
assert.equal(bend.station.x,50,"a high camera can clear its own fence");
assert.ok(bend.station.y>4.2);

const pan = trackside(track,(cl,i,d)=>[cl[i][0],d],[]);
for (let x=-24; x<=21; x+=3) {
  const rig = pan({id:1,x,y:0,h:0,v:90},[],new Vector3(x,0,0),16/9,1/30);
  assert.ok(Math.abs(rig.station.z)>=track.wall-0.4,"camera remains on the wall");
  const width = Math.tan(rig.fov*Math.PI/360)*Math.hypot(x-rig.station.x,rig.station.z)*16/9;
  assert.ok(width>=4.2,"room for a broadside pass");
}

const follow=hz=>{
  const head=trackside(track,(cl,i,d)=>[cl[i][0],d],[]);
  let last;
  for(let i=0;i<=hz/2;i++) {
    const x=-24+90*i/hz;
    const rig=head({id:1,x,y:0,h:0,v:90},[],new Vector3(x,0,0),16/9,1/hz);
    assert.ok(Math.abs(rig.target.x-x)<0.75);
    last=rig.target.x;
  }
  return last;
};
assert.ok(Math.abs(follow(30)-follow(60))<0.002,"steady pan at either rate");
const trio=trackside(track,(cl,i,d)=>[cl[i][0],d],[]);
const threeWide=[{id:1,x:0,y:0},{id:2,x:5,y:0},{id:3,x:-5.1,y:0}];
let head=trio(threeWide[0],threeWide,new Vector3(),1.7,1/60);
const start=head.target.x;
threeWide[2].x=-4.9;
head=trio(threeWide[0],threeWide,new Vector3(),1.7,1/60);
assert.ok(Math.abs(head.target.x-start)<0.02,"retain current pair through a small gap change");
threeWide[2].x=-2.4;
head=trio(threeWide[0],threeWide,new Vector3(),1.7,1/60);
assert.ok(Math.abs(head.target.x-start)<0.15,"ease into a new two-car frame");
head=trio(threeWide[0],threeWide,new Vector3(),1.7,1/60,true);
assert.ok(head.cut && head.target.x<0,"clear framing after a camera cut");

const clock = {value:0}, water = sprayVolume(null,clock);
const leader = {id:8,x:0,y:0,h:0,v:75};
camera.position.set(0,1,0);
for (let i=0;i<20;i++) {
  clock.value += 0.04;
  leader.x += 3;
  water.update([leader],camera,0.8,[],8,false);
}
leader.v = 0;
clock.value += 0.04;
water.update([leader],camera,0.8,[],8,false);
assert.ok(water.mesh.count > 0,"the cloud survives sudden braking");
let previousDistance = Infinity;
for (let i=0; i<water.mesh.count; i++) {
  const center = new Vector3().fromArray(water.mesh.instanceMatrix.array,i*16+12);
  const d = center.distanceToSquared(camera.position);
  assert.ok(d <= previousDistance,"distant scattering is composited first");
  previousDistance = d;
}
clock.value += 1.7;
water.update([leader],camera,0.8,[],8,false);
assert.equal(water.mesh.count,0,"a stopped car's wake dissipates");

// Droplets carry the water and launch direction from the contact patch,
// even if the car has turned and all four tyres are now on drier tarmac.
const scene = new Scene(), now = {value:0};
const jets = tyreJets(scene,now,true,{ F:[1.8,0.36,0.8], R:[-1.8,0.36,0.78] });
const racer = {id:1,x:0,y:0,h:0,v:60};
jets([{c:racer}],0.9,(x,z)=>Number(x>0 && z<0));
const lines = scene.children[0], trail = lines.material.uniforms.trail.value.image;
assert.equal(lines.geometry.instanceCount,1);
const row = (r,j)=>Array.from(trail.data.slice((r*trail.width+j)*4,(r*trail.width+j+1)*4));
assert.deepEqual(row(1,0),[1,0,0,0]);
now.value += 1/30;
racer.x = 2;
racer.h = 0.1;
jets([{c:racer}],0.9,()=>0);
assert.deepEqual(row(1,0),[0,0,0,0]);
assert.deepEqual(row(1,1),[1,0,0,0]);
assert.deepEqual(row(0,1).map(Math.abs),[0,0,60,0]);
assert.ok(row(0,0)[3] < 0);
now.value += 1/30;
racer.x += 60;
jets([{c:racer}],0.9,()=>0);
assert.deepEqual(row(1,2),[0,0,0,0],"no jets across teleports");
jets([],0,()=>0);
assert.ok(!lines.visible);

// A new set of tyres clears tread wear, but does not erase body pickup.
const rig={stint:{value:new Vector4(0,0,0,0.715)},tyreMotion:{value:0},tread:{value:0},sweep:{value:0},airSpeed:{value:0},
  gauges:{value:new Vector4()}, pedals:{value:new Vector2()}};
updateWear(rig,{});
assert.deepEqual(rig.stint.value.toArray(),[0,0,0,0.715]);
updateWear(rig,{age:15,laps:20,wear:0.94,v:80,dmg:0.4});
const used=rig.stint.value.x;
assert.ok(used>0.8 && used<=1);
assert.equal(rig.tyreMotion.value,1);
assert.ok(Math.abs(rig.sweep.value-80*0.004/(2*Math.PI*0.36))<1e-6);
const locked={...rig,angularSpeed:0};
updateWear(locked,{v:80,slide:true,brk:1},1/60,0.005);
assert.equal(locked.sweep.value,0);
assert.equal(locked.tyreMotion.value,0);
assert.equal(locked.airSpeed.value,1);
updateWear(rig,{age:0,laps:20,wear:0,v:0,dmg:0.4});
assert.ok(rig.stint.value.x>0.5 && rig.stint.value.x<used);
assert.deepEqual(rig.stint.value.toArray().slice(1),[0.4,0,0.715]);
updateWear(rig,{tyre:"wet"});
assert.equal(rig.tread.value,1);
updateWear(rig,{tyre:"inter"});
assert.ok(rig.tread.value>0 && rig.tread.value<1);
updateWear(rig,{tyre:"soft"});
assert.equal(rig.tread.value,0);
for(let i=0;i<40;i++) updateWear(rig,{surf:"grass"},1/40);
const pickup=rig.stint.value.x;
updateWear(rig,{surf:"asphalt"},1/60);
assert.ok(pickup>0.12 && rig.stint.value.x<pickup && rig.stint.value.x>0.99*pickup);
updateDashboard(rig,{v:88,thr:1,drsOpen:true});
assert.equal(rig.gauges.value.x,317);
assert.equal(rig.gauges.value.y,8);
assert.equal(rig.gauges.value.w,1);
updateDashboard(rig,{v:0,brk:1});
assert.equal(rig.gauges.value.y,1);
assert.deepEqual(rig.pedals.value.toArray(),[0,1]);

// Verify the cameras point through their respective pod apertures.
// Both share chassis suspension travel and orientation.
const chassis=new Object3D();
const mount=instrumentPod({num:1});
mount.geometry.computeBoundingBox();
const up=new Vector3();
const front=onCar(chassis,0,false,new Vector3(),up);
const back=onCar(chassis,0,true,new Vector3(),up);
assert.ok(mount.geometry.boundingBox.containsPoint(front.want));
assert.ok(mount.geometry.boundingBox.containsPoint(back.want));
assert.ok(front.want.y>1.04 && front.want.y<1.11,"short T-cam above the airbox");
assert.equal(front.want.y,back.want.y);
assert.ok(mount.geometry.boundingBox.max.y<1.16);
const cap=mount.geometry.attributes.color;
assert.ok(Array.from({length:cap.count},(_,i)=>i).some(i=>
  cap.getX(i)>0.6 && cap.getY(i)>0.6 && cap.getZ(i)<0.1),"retain car one’s yellow identifier");
assert.ok(front.target.x>front.want.x && back.target.x<back.want.x);
assert.ok(front.want.x>back.want.x);
assert.ok(front.fov>51 && front.fov<54);
const horizon=0.5+(front.target.y-front.want.y)/(40*Math.tan(front.fov*Math.PI/360));
assert.ok(horizon>0.22 && horizon<0.26,"a level straight sits in the top quarter of the onboard frame");
assert.ok(front.want.z<=-0.09 && Math.abs(back.want.z)<1e-6);
assert.ok(Math.abs(front.want.z)+0.036<0.157,"the front barrel stays inside the cap");
assert.ok(Math.abs(front.want.clone().lerp(front.target,0.25).z)<1e-6);
const narrow=onCar(chassis,0,false,new Vector3(),up,0.54);
assert.ok(narrow.fov>front.fov && narrow.fov<=84 && narrow.want.equals(front.want));
chassis.position.y=0.04;
chassis.rotation.x=0.12;
const moved=onCar(chassis,Math.PI/2,false,new Vector3(6,0,-5),up);
assert.ok(Math.abs(moved.want.y-(0.04+front.want.y*Math.cos(0.12)-front.want.z*Math.sin(0.12)))<1e-6);
assert.ok(moved.target.z<moved.want.z);
assert.ok(Math.abs(up.x)>0.1);

// A team shares geometry across rigs. Deforming the same hardpoints at
// different detail levels must agree, including the supplied split normals.
const surface = new BufferGeometry();
const samples = [[-0.58,0.414,0.61],[-0.58,0.414,-0.61],[1.88,0.39,0.129],
                 [-1.36,0.55,0.156],[1.55,0.36,0.8],[-0.06,0.81,0.12],[0,0.091,0.68]];
const xyz = samples.flatMap(([x,y,z])=>[x,y,z,x+0.0005,y,z,x,y+0.0005,z]);
surface.setAttribute("position",new Float32BufferAttribute(xyz,3));
surface.setAttribute("normal",new Float32BufferAttribute(samples.flatMap(()=>[0,0,1,0,0,1,0,0,1]),3));
surface.setAttribute("skyAccess",new Float32BufferAttribute(new Array(xyz.length/3).fill(0.75),1));
surface.setIndex([0,1,2]);
const designs = new Set(Array.from({length:100},(_,i)=>bodyDesign({owner:"Team "+i})));
for(const lod of [0,1])for(const wheel of ["FL","FR","RL","RR"]) {
  const casing=tyreCasing(wheel,lod);
  assert.equal(casing,tyreCasing(wheel,lod));
  const {position,axle,normal,skyAccess}=casing.attributes;
  assert.equal(axle.count,position.count);
  assert.equal(skyAccess.count,position.count);
  assert.equal(axle.getX(0),wheel[0]==="F" ? 1 : -1);
  assert.equal(axle.getY(0),wheel[1]==="R" ? 1 : -1);
  casing.computeBoundingBox();
  assert.ok(Math.abs(casing.boundingBox.max.z-(wheel[0]==="F"?0.153:0.203))<0.00001);
  assert.ok(Math.abs(casing.boundingBox.max.y-0.36)<0.00001);
  for(let i=0;i<position.count;i++)if(Math.abs(position.getZ(i))<0.05)
    assert.ok(position.getX(i)*normal.getX(i)+position.getY(i)*normal.getY(i)>0.345);
}
{
  const loads={...rig,load:{value:new Vector3()}};
  updateWear(loads,{v:85,str:0.14,brk:1},1);
  assert.ok(loads.load.value.x>0.999 && loads.load.value.y>0.999 && loads.load.value.z>0.94);
  updateWear(loads,{v:0,str:0.4,brk:1},1);
  assert.ok(loads.load.value.length()<0.0001);
}
{
  // Adjacent airfoils can have nearly coincident vertices while remaining
  // topologically distinct. Move the trailing element without welding them.
  const wing=new BufferGeometry();
  wing.setAttribute("position",new Float32BufferAttribute([2.77,0.09,0.73,2.51,0.11,0.73,2.58,0.09,0.8,
    2.51,0.11,0.73,2.34,0.164,0.73,2.4,0.12,0.8],3));
  wing.setAttribute("normal",new Float32BufferAttribute(Array(6).fill([0,1,0]).flat(),3));
  wing.setIndex([0,1,2,3,4,5]);
  const g=aeroSurface(wing,"LIVW_F1_Carbon",bodyDesign({owner:"Test"}),0);
  assert.ok(g.attributes.position.getY(3)>g.attributes.position.getY(1)+0.008);
  assert.equal(wing.attributes.position.getY(1),wing.attributes.position.getY(3));
  assert.equal(g.morphTargetsRelative,true);
  assert.equal(g.morphAttributes.position[0].getY(3),g.morphAttributes.position[0].getY(1));
  assert.equal(wing.morphAttributes.position,undefined);
}
assert.equal(designs.size,4);
assert.equal(bodyDesign({owner:"Team",num:1}),bodyDesign({name:"team#2",num:2}));
function aeroRig(design) {
  const body=new Object3D();
  const wheels=["FL","FR","RL","RR"].map(k=>({k,front:k[0]==="F",steer:new Object3D()}));
  const parts=fitAero({body,wheels},design,()=>{});
  assert.equal(parts.length,3);
  assert.equal(parts[0].parent,body);
  assert.equal(parts[1].parent,wheels[0].steer);
  assert.equal(parts[2].parent,wheels[1].steer);
  for(const p of parts) {
    const g=p.geometry;
    assert.ok(g.attributes.position.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    g.computeBoundingBox();
    assert.ok(g.boundingBox.min.y>0.025);
  }
  return parts;
}
const glass=new BufferGeometry();
glass.setAttribute("position",new Float32BufferAttribute([0.438,0.746,-0.5505,0.438,0.746,0.5505],3));
glass.setAttribute("normal",new Float32BufferAttribute([-1,0,0,-1,0,0],3));
const noses = new Set();
for (const design of designs) {
  const mirrors=bodyGeometry(glass,design).attributes.position;
  assert.ok(Math.abs(mirrors.getZ(1)-0.5505-mirrorOut)<1e-6);
  assert.ok(Math.abs(mirrors.getY(0)-0.746-mirrorLift)<1e-6);
  assert.equal(mirrors.getZ(0),-mirrors.getZ(1));
  const [body,left,right]=aeroRig(design);
  const flex=body.geometry.morphAttributes.position[0];
  for(let i=0;i<flex.count;i++) {
    const p=body.geometry.attributes.position;
    assert.ok(Math.abs(flex.getY(i))<0.0111);
    assert.ok(p.getY(i)+flex.getY(i)>0.025);
    if(p.getX(i)<2.06)assert.equal(flex.getY(i),0);
  }
  assert.equal(body.geometry,aeroRig(design)[0].geometry);
  assert.ok(Math.abs(left.geometry.boundingBox.max.z+right.geometry.boundingBox.min.z)<0.0001);
  assert.ok(body.geometry.boundingBox.max.z<=1.001);
  const mesh = bodyGeometry(surface,design);
  assert.equal(mesh,bodyGeometry(surface,design));
  assert.notEqual(mesh,surface);
  assert.equal(mesh.index,surface.index);
  assert.equal(mesh.attributes.skyAccess,surface.attributes.skyAccess);
  assert.notEqual(mesh.attributes.normal,surface.attributes.normal);
  const position = i=>new Vector3().fromBufferAttribute(mesh.attributes.position,i);
  assert.ok(Math.abs(position(0).z+position(3).z)<1e-6);
  assert.equal(position(0).y,position(3).y);
  noses.add(position(6).z);
  for (let i=0;i<samples.length;i++) {
    const anchor=position(i*3);
    const normal=new Vector3().fromBufferAttribute(mesh.attributes.normal,i*3);
    const error=anchor.distanceTo(new Vector3(...samples[i]));
    assert.ok(i>=4 ? error<1e-6 : error>0.001 && error<0.105);
    const u=position(i*3+1).sub(anchor), v=position(i*3+2).sub(anchor);
    assert.ok(Math.abs(normal.length()-1)<1e-6 && u.cross(v).normalize().dot(normal)>0.9999);
  }
  const other=bodyGeometry(surface.clone(),design);
  assert.deepEqual(mesh.attributes.position.array,other.attributes.position.array);
}
assert.equal(noses.size,4);
assert.deepEqual(surface.attributes.position.array,new Float32Array(xyz));

// A rough verge must not displace the halo relative to the driver. Check
// the same physical instant across frame rates, including surface changes.
const rideSamples = [];
for (const fps of [30, 60, 120]) {
  const body = new Object3D(), car = {v: 90}, rig = {body, heave: -0.03};
  const samples = [];
  const start = new Vector3(8, 0, 5), heading = 1.4;
  const eye = new Vector3(0.02, 0.8, 0), look = new Vector3(20, -0.6, 0);
  const camera = new PerspectiveCamera();
  let peak = 0;
  for (let i = 0; i < 4 * fps; i++) {
    car.surf = i < fps ? "track" : i < 2*fps ? "grass" : i < 3*fps ? "kerb" : "track";
    body.rotation.set(0, 0, 0);
    applyRide(rig, car, 1/fps);
    const lift = body.position.y - rig.heave;
    assert.ok(Math.abs(lift) < 0.004 && Math.abs(body.rotation.z) < 0.001 && Math.abs(body.rotation.x) < 0.0013);
    if (i === fps) assert.ok(rig.rideRoughness < 0.3);
    if (car.surf === "grass") peak = Math.max(peak, Math.abs(lift));
    if ((i+1) % (fps/30) === 0) samples.push(lift);
    const view = mountedView(body, heading, start, camera.up, eye.clone(), look.clone(), 74);
    camera.position.copy(view.want);
    camera.lookAt(view.target);
    const localEye = camera.position.clone().sub(start).applyAxisAngle(new Vector3(0,1,0), -heading)
      .sub(body.position).applyQuaternion(body.quaternion.clone().invert());
    assert.ok(localEye.distanceTo(eye) < 1e-8);
  }
  assert.ok(peak > 0.002 && rig.rideRoughness < 0.001);
  rideSamples.push(samples);
}
for (const samples of rideSamples.slice(1))
  samples.forEach((value, i) => assert.ok(Math.abs(value - rideSamples[0][i]) < 1e-9));

// The silhouette belongs exclusively to the appropriate depth pass. Verify
// restoration on a render failure as well as when a mirror reuses depth.
{
  const world=new Scene(), lens=new PerspectiveCamera(), mirror=new PerspectiveCamera();
  const car=smallShadow=>({hi:{visible:true},caster:{visible:false},smallShadow});
  const field=[car(false),car(true),{hi:{visible:true}},car(true)];
  field[3].hi.visible=false;
  const near={shadow:{needsUpdate:true}}, far={shadow:{needsUpdate:true}};
  let compactTrees=false,compactKit=false,fail=false;
  const calls=[];
  const state=()=>[compactTrees,compactKit,...field.map(c=>[c.hi.visible,!!c.caster?.visible])];
  const initial=state();
  const map={
    enabled:true,autoUpdate:true,
    render(lights,root,cam) {
      assert.equal(this,map);
      assert.equal(root,world);
      calls.push([lights,cam,state()]);
      if(fail && lights[0]===far) throw new Error("interrupted");
    },
  };
  const v={cars:field,shadows:{far},trees:{secondary(on){compactTrees=on;}}};
  shadowGeometry({shadowMap:map},world,lens,v,on=>{compactKit=on;});
  map.render([near,far],world,mirror);
  map.render([near,far],world,lens);
  assert.deepEqual(calls[0],[[near,far],mirror,initial]);
  assert.deepEqual(calls[1],[[near],lens,[false,true,[true,false],[false,true],[true,false],[false,false]]]);
  assert.deepEqual(calls[2],[[far],lens,[true,true,[false,true],[false,true],[true,false],[false,false]]]);
  assert.deepEqual(state(),initial);
  fail=true;
  assert.throws(()=>map.render([near,far],world,lens),/interrupted/);
  assert.deepEqual(state(),initial);
  far.shadow.needsUpdate=false;
  map.render([near,far],world,lens);
  assert.deepEqual(calls.at(-1),calls[1]);
  assert.deepEqual(state(),initial);
}

// Small and large meshes must agree on the local pose and stay finite.
const kit=equipment((geometry,material,count)=>({geometry,material,count,userData:{}}),4,68);
for(const h of [0,Math.PI/2,2.1,-2.95]) {
  const boxed={x:33,y:7,h,slot:2,st:"boxed"};
  const queue=(gap,slot=2)=>[boxed,{x:33-gap*Math.cos(h),y:7-gap*Math.sin(h),st:"pit_in",slot}];
  assert.ok(1.6*Math.sin(jackSwing(boxed,queue(6)))>1.24);
  assert.ok(jackSwing(boxed,queue(10))>0 && jackSwing(boxed,queue(10))<1);
  for (const group of [queue(6,5),queue(-6),queue(18),[boxed]])
    assert.equal(jackSwing(boxed,group),0);
}
assert.equal(kit.footprint.count,68*3+4*8);
for (const part of ["wheel","helmet"]) {
  const full=kit[part], proxy=kit[part+"Wide"];
  assert.equal(full.count,proxy.count);
  assert.ok(proxy.geometry.index.count < full.geometry.index.count*0.15);
  for(const g of [full.geometry,proxy.geometry]) g.computeBoundingBox();
  for(const bound of ["min","max"])
    assert.ok(proxy.geometry.boundingBox[bound].distanceTo(full.geometry.boundingBox[bound]) < 0.035);
}
for (const stand of [true,false]) {
  const dense=spectatorMesh(stand,true), wide=spectatorMesh(stand,false);
  const distant=spectatorMesh(stand,false,true), compact=spectatorMesh(stand,false,true,true);
  assert.ok(compact.index.count <= distant.index.count*0.4);
  assert.ok(dense.index.count>wide.index.count);
  for(const g of [dense,wide,distant,compact]) {
    assert.equal(g.attributes.fanPart.count,g.attributes.position.count);
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    assert.ok(g.index.array.every(i=>i<g.attributes.position.count));
  }
}
function section(mobile) {
  const arena=new Scene();
  let seed=1;
  const fans=audience(arena,()=>((seed=seed*16807%2147483647)/2147483647),now,now,mobile);
  fans.stand(new Matrix4(),{rows:6,columns:52,run:1.16,rise:0.66,base:1.3,front:5.38,covered:true});
  const lens=new PerspectiveCamera(50,16/9,0.1,500);
  const seats=arena.children.filter(c=>c.name.startsWith("Spectators"));
  assert.equal(seats.length,mobile?3:4);
  assert.ok(seats.every(s=>s.instanceMatrix===seats[0].instanceMatrix));
  assert.equal(seats[0].count,6*(52-6),"three two-seat aisles");
  lens.position.set(0,2,12);
  fans.update(lens,720,racer);
  assert.equal(seats.filter(m=>m.visible).length,1);
  assert.equal(seats[0].visible,mobile);
  lens.position.set(0,2,150);
  fans.update(lens,720,racer);
  assert.ok(seats.at(-2).visible);
  fans.secondary(true);
  assert.ok(seats.at(-1).visible);
  assert.equal(seats.filter(m=>m.visible).length,1);
  fans.secondary(false);
  assert.ok(seats.at(-2).visible);
  lens.position.set(0,2,260);
  fans.update(lens,720,racer);
  assert.ok(seats.at(-1).visible);
  assert.ok(seats.at(-1).geometry.index.count < seats[0].geometry.index.count);
  assert.equal(seats.filter(m=>m.visible).length,1);
  return seats[0].instanceMatrix.array;
}
assert.deepEqual(section(true),section(false),"changing detail keeps the same seats");

// The preview and a live grid use different bay spacings.
{
  // A rigid assembly can contain indexed and non-indexed material islands.
  // The moving tread and user-painted skin stay independent.
  const triangle=(name,offset)=>{
    const geo=new BufferGeometry();
    geo.setAttribute("position",new Float32BufferAttribute([offset,0,0,offset,1,0,offset,0,1],3));
    geo.setAttribute("normal",new Float32BufferAttribute([1,0,0,1,0,0,1,0,0],3));
    return {geo,name};
  };
  const rim=triangle("F1_Accent",1),link=triangle("F1_Paint",2);
  const panel=triangle("F1_Livery",3),tyre=triangle("F1_Rubber",4);
  const ring=triangle("F1_TyreStripe",5),wing=triangle("LIVW_F1_Accent",6);
  rim.geo.setIndex([0,2,1]);
  rim.geo.setAttribute("skyAccess",new Float32BufferAttribute([1,.5,0],1));
  const parts=[rim,link,panel,tyre,ring,wing];
  const batched=rigidParts(parts,false);
  assert.equal(batched,rigidParts(parts,false));
  assert.deepEqual(batched.slice(0,-1),[panel,tyre,ring,wing]);
  const mesh=batched.at(-1).geo;
  assert.deepEqual([...mesh.index.array],[0,2,1,3,4,5]);
  assert.deepEqual([...mesh.attributes.skyAccess.array],[255,128,0,255,255,255]);
  assert.equal(mesh.attributes.finish.getX(3),2);
  const far=rigidParts(parts,true);
  assert.deepEqual(far.slice(0,-1),[panel,tyre]);
  assert.equal(far.at(-1).geo.attributes.finish.getX(6),3);
  assert.equal(far.at(-1).geo.attributes.finish.getX(9),5);
  assert.equal(link.geo.index,null);
  assert.equal(link.geo.attributes.finish,undefined);
}
assert.equal(bayWidth([{x:0,y:0},{x:12.5,y:0}],0),12.5);
assert.equal(bayWidth([{x:0,y:0},{x:6,y:8}],1),10);
{
  const bay=new Matrix4().makeRotationY(Math.PI/2).setPosition(5,0,30);
  const eye=(x,z)=>new Vector3(x,2,z).applyMatrix4(bay);
  assert.ok(bayDetail(bay,eye(-2,-5),480));
  assert.ok(!bayDetail(bay,eye(30,3),480));
  assert.ok(!bayDetail(bay,eye(0,12),480));
  assert.ok(!bayDetail(bay,eye(1,-41),480));
  assert.ok(bayDetail(bay,eye(1,-41),480,true));
  assert.ok(bayDetail(bay,eye(1,-100),5500));
}
const rotatedBays=[23,13,3].map(y=>({x:14,y,heading:Math.PI/2}));
assert.deepEqual(rotatedBays.map((_,i)=>loadingSide(rotatedBays,i)),[1,0,-1]);
assert.equal(loadingSide(rotatedBays.slice(0,1),0),0);
const straight={s:[0,30,60,90],length:100,heading:[0,0,0,0],centerline:[[0,0],[-70,0],[-40,0],[-10,0]]};
const pole=new Vector3().setFromMatrixPosition(gridSlot(straight,0));
const second=new Vector3().setFromMatrixPosition(gridSlot(straight,1));
assert.deepEqual([pole.x,pole.z,second.x,second.z],[-14,-3.2,-23,3.2]);
