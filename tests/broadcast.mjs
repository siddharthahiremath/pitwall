// Run via tests/unit/test_graphics.py to use the browser's vendored Three.
import assert from "node:assert/strict";
import { BoxGeometry, BufferGeometry, Color, MeshPhysicalMaterial, DoubleSide, Float32BufferAttribute, Matrix4, Mesh, Object3D, PerspectiveCamera, Raycaster, Scene, Uint8BufferAttribute, Vector2, Vector3, Vector4 } from "three";
import { circuitLight, lightBoxes, moveClouds, pavementLight, roadTint, roadStone } from "./circuit-light.js";
import { bakeIrradiance, bakeTreeCover } from "./irradiance.js";
import { bakeHorizon, lightProbe, locateProbe, locateWheels, reflectionFrame } from "./local-light.js";
import { terrain } from "./terrain.js";
import { crownGeometry, hillside } from "./canopy.js";
import { rigidParts } from "./rig-batches.js";
import { catchFence, tyreFacing, tyreStack } from "./catch-fence.js";
import { barrierPlan, boardSpan, boardPlan, circuitPrints } from "./barriers.js";
import { gravelBed, disturbGravel } from "./gravel.js";
import { trapPrints } from "./trap-prints.js";
import { buildGrass, setTrackField, rng } from "./photoreal.js";
import { Waves, poolCoverage } from "./waves.js";
import { bendRibbon, circuitWear, racingLine, pitRibbon, rubberBanks, roadDebris } from "./racing-surface.js";
import { bodyDesign, bodyGeometry, fitBody, fitPoint, mirrorHeight, mirrorLift, mirrorOut, noseCrown, rearPin, rearBend } from "./bodywork.js";
import { exhibitionTeam, exhibitionTrim, exhibitionBands, exhibitionWings, hoopDecals } from "./grid-paint.js";
import { seasonPrint, seasonFlap } from "./gp-prints.js";
import { adapt, circuitSun, directorShot, dryClouds, limits, markTrack, motion, rearWarning, pullFocus, setTVShutter, sprayVolume, tyreJets, trackside, venueSun } from "./broadcast.js";
import { joinServiceLane, kerbBanks, kerbPitch, shoulderMask, vergeBlocks, vergeInfill } from "./night-circuit.js";
import { SensorPass } from "./sensor.js";
import { focusLens } from "./hyper.js";
import { wheelBrow, wheelFairing, cockpitRim, cowling, cockpitPad, mirrorVane, helmetVents, mirrorCap, fairingMaterial } from "./fairings.js";
import { planVenues, sitePoint } from "./venues.js";
import { buildVenues } from "./concourses.js";
import { audience, spectatorMesh } from "./audience.js";
import { exposeWheels, tyreCasing, updateWear } from "./wear.js";
import { bayDetail, bayWidth, loadingSide } from "./paddock.js";
import { gridSlot } from "./starting-grid.js";
import { alignAxle, applyRide, carDatum, supportBody } from "./ride.js";
import { articulateFront, fitSurface, fitAero, wingRoots, applyFittingLight } from "./aero.js";
import { instrumentPod, mountedView, onCar } from "./rollhoop.js";
import { updateDashboard } from "./cockpit.js";
import { driverPose, seatDriver } from "./helmet.js";
import { SurfaceResolve, TemporalPass, samples as jitterPattern } from "./temporal.js";
import { shadowGeometry } from "./shadow-geometry.js";

import { readFileSync } from "node:fs";
import { decodeReplay } from "../pit-replay.js";
import { carrierStep, equipment, jackSwing, stopPlan, wheelWork } from "./pit-crew.js";
import { wakeFlux, visorFilm } from "./visor.js";

import { sunAt, CYCLE_SECONDS } from "./cycle.js";

{
  const grid=Object.freeze(Array.from({length:22},(_,i)=>Object.freeze({
    id:100+i,slot:15+3*Math.floor(i/2),num:i%2+1,color:"#567890"
  })));
  const gp=new URLSearchParams("broadcast=director&grid=gp");
  const names=new Set();
  const wraps=new Set();
  for(const car of grid) {
    const team=exhibitionTeam(car,grid,gp);
    names.add(team.name);
    assert.equal(team.garage.owner,team.name);
    assert.match(team.garage.color,/^#[0-9a-f]{6}$/i);
    assert.equal(car.color,"#567890","exhibition does not write to a snapshot");
    assert.equal(team,exhibitionTeam(car,[...grid].reverse(),gp));
    assert.notEqual(team.numbers[0],team.numbers[1]);
    // Check the three projections in paint coordinates. In particular a
    // number on a mirrored cover must not be printed backwards.
    const calls=[];
    const ctx={save(){},restore(){},translate(){},scale(){},measureText:()=>({width:100}),
      beginPath(){},moveTo(){},lineTo(){},bezierCurveTo(){},ellipse(){},
      stroke:()=>calls.push(["stroke"]),fillText:s=>calls.push([s])};
    const p={text:(...args)=>calls.push(args),dot(){},rect(){},shape(){}};
    const num=team.numbers[car.num-1];
    if(team.name==="AlphaTauri") {
      const tools=new Proxy(ctx,{get:(obj,key)=>obj[key] ?? (()=>{})});
      hoopDecals(tools,team,num);
      assert.deepEqual(calls.flat(),["ORLEN",String(num),"ALPHATAURI.FASHION","ALPHATAURI.FASHION"]);
      calls.length=0;
    }
    const trim=exhibitionTrim(team,num);
    assert.equal(trim.papaya,team.name==="McLaren");
    assert.equal(trim.bull,team.name==="Red Bull");
    if(trim.bull) {
      const mate=exhibitionTrim(team,team.numbers[2-car.num]);
      assert.notEqual(trim.visor,undefined);
      assert.notEqual(trim.visor,mate.visor);
      assert.notEqual(trim.shell,mate.shell);
    }
    if(trim.papaya) {
      assert.ok(trim.style===3 || trim.style===5);
      assert.notEqual(trim.visor,undefined);
      const other=exhibitionTrim(team,team.numbers[2-car.num]);
      assert.notEqual(trim.style,other.style,"the two helmets have distinct brow prints");
    }
    if(team.name==="Aston") {
      assert.ok(trim.metallic>0 && trim.metallic<1);
      assert.notEqual(trim.visor,undefined);
    } else assert.equal(trim.metallic,0);
    assert.equal(trim.silver,team.name==="Mercedes");
    assert.equal(trim.intake,team.name==="Red Bull" ? team.accent : team.name==="Ferrari" ? team.body
      : team.name==="Mercedes" ? "#be0e23" : null);
    const wrap=seasonPrint(ctx,p,team,num);
    if(wrap) {
      wraps.add(team.name);
      for(const s of [1,-1]) {
        calls.length=0;
        wrap.labels(s);
        const [[,x,y,w,h]]=calls.filter(([label])=>label===num);
        assert.ok(x*s<0 && y<0 && w>0 && h>0);
        for(const [label,cx,cy,width,height] of calls) {
          if(label===num)continue;
          assert.ok(2*Math.abs(cx-x)>width+w || 2*Math.abs(cy-y)>height+h,
            team.name+" number overlaps "+label);
        }
      }
      calls.length=0;
      wrap.nose();
      assert.ok(calls.some(([label,x])=>label===num && x===0));
      if(team.name==="Aston") {
        const strokes=calls.filter(([label])=>label==="stroke");
        assert.equal(strokes.length,2,"one print on each front flap");
        const [[,,y,,h]]=calls.filter(([label])=>label===num);
        for(const [label,cx,cy,,height] of calls) {
          if(cx===0 && label!==num)assert.ok(2*Math.abs(cy-y)>height+h,
            "number overlaps "+label);
        }
      }
      calls.length=0;
      assert.ok(seasonFlap(ctx,p,team.name) && calls.length);
      if(team.name==="Aston")assert.deepEqual(calls,[["stroke"]],"one continuous rear print");
    }
    assert.equal(exhibitionTeam({...car,liv:"player"},grid,gp),null);
    for(const query of ["","grid=gp","broadcast=director","broadcast=day&grid=gp"])
      assert.equal(exhibitionTeam(car,grid,new URLSearchParams(query)),null);
  }
  assert.equal(names.size,11);
  assert.deepEqual(wraps,new Set(["Williams","Alpine","Aston","Alfa","AlphaTauri","Racing Point"]));
  assert.deepEqual(new Set(Object.keys(exhibitionBands)),names);
  for(const [,radius,halfWidth] of Object.values(exhibitionBands)) {
    assert.ok(radius-halfWidth>=.085 && radius+halfWidth<.211,
      "the wheel paint stays between the hub well and the rim");
  }
  // The factory letters and a nearby carbon triangle share one draw.
  // A GP car can use the same batch, leaving the original index intact.
  const wing=new BufferGeometry();
  wing.setAttribute("position",new Float32BufferAttribute([
    2.45,.19,.98,2.48,.17,.98,2.41,.2,.98,2.49,.18,.98
  ],3));
  wing.setAttribute("color",new Float32BufferAttribute([
    .9,.9,.9,.9,.9,.9,.9,.9,.9,.01,.01,.01
  ],3));
  wing.setIndex([0,1,2,1,2,3]);
  const gpWing=exhibitionWings(wing);
  assert.equal(gpWing,exhibitionWings(wing));
  assert.deepEqual([...gpWing.index.array],[1,2,3]);
  assert.equal(wing.index.count,6);
  assert.equal(gpWing.attributes.position,wing.attributes.position);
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
    const cover=bakeTreeCover(bounds,[
      47,-23,4.5,5, -62,21,6,19, -62,21,6,19, 510,0,6,18
    ],low);
    const {map:trees,transform:s}=cover;
    const {width:w,height:h,data:texels}=trees.image;
    const layer=(x,z)=>{
      const offset=4*(Math.floor((x-s.x)*s.z*w)+w*Math.floor((z-s.y)*s.w*h));
      return Array.from(texels.slice(offset,offset+4));
    };
    const shrub=layer(47,-23), fir=layer(-62,21);
    assert.ok(shrub[0]>120 && shrub[1]>130 && !shrub[2] && !shrub[3],
      "a low plant shades the ground and occupies the lowest slice");
    assert.ok(fir[0]>160 && fir[3]>220 && fir[3]>fir[1],
      "overlapping tall crowns intercept sun high above the grass");
    assert.deepEqual(layer(47,23),[0,0,0,0],"use world Z and leave clearings open");
    for(let row=0;row<h;row++) for(const x of [0,w-1])
      assert.equal(texels[4*(row*w+x)],0,"the clamped edge cannot cast a long shadow");
    assert.ok(Math.max(w,h)<=(low ? 768 : 1536));
    trees.dispose();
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
  const {map,stroke,reset}=trapPrints();
  const texels=map.image.data;
  const cell=(i,j)=>texels[(j+256)*1024+i+256];
  const at=(id,x,y)=>texels[((id>>3)*128+y)*1024+(id%8)*128+x];
  assert.equal(texels.byteLength,1024**2);
  stroke(1,1,1,1,.3);
  stroke(2,2,20,2,.3);
  assert.ok(!texels.some(Boolean),"no stationary or discontinuous strokes");
  stroke(-.9,-4,.8,-4,.305);
  const left=cell(-1,-1),right=cell(0,-1);
  assert.ok(left && right && left!==right);
  assert.equal(at(left,126,64),255,"the tyre compacts the bed");
  assert.equal(at(left,126,80),0);
  for(let i=0;i<128;i++) {
    assert.equal(at(left,126,i),at(right,0,i));
    assert.equal(at(left,127,i),at(right,1,i));
  }
  const first=texels.slice();
  stroke(-.9,-4,.8,-4,.305);
  assert.ok(texels.every((v,i)=>v===first[i]),"no frame-dependent buildup");
  for(let i=0;i<48;i++) stroke(8*i+2,2,8*i+3,2,.38);
  assert.equal(cell(-1,-1),0,"eviction invalidates the old address");
  assert.equal(at(left,126,64),0,"the replacement starts clean");
  reset();
  assert.ok(!texels.some(Boolean),"no carryover after a replay seek");
}
{
  const line = y => Array.from({length:32},(_,i)=>[i*4,y]);
  const track = {centerline:line(0),wall_left:line(22),wall_right:line(-22),
    curvature:line(0).map((_,i)=>i===15 ? -0.02 : 0)};
  const {walls,stacks,belts} = barrierPlan(track,([x])=>x===56);
  assert.deepEqual(walls[1],track.wall_right);
  assert.deepEqual(track.wall_left,line(22),"collision polyline remains unmodified");
  assert.equal(walls[0][15][1],22.71);
  assert.equal(walls[0][14][1],22);
  // The backing at station 15 is a new array, deliberately not the
  // collision vertex. Reflections still need its station and side.
  const displaced=walls[0].slice(8,21);
  const span=boardSpan(displaced,false,1,8);
  const plan=boardPlan(19);
  assert.deepEqual(plan,boardPlan(19));
  assert.notDeepEqual(plan,boardPlan(20));
  assert.ok(plan.every(k=>Number.isInteger(k) && k>=-3 && k<12));
  let length=0;
  displaced.forEach(([x,y],i)=>{
    if(i)length+=Math.hypot(x-displaced[i-1][0],y-displaced[i-1][1]);
  });
  assert.ok(Math.abs(length*span.scale-2*Math.round(length*span.scale/2))<1e-6);
  const backing=bakeHorizon({...track,scenery_seed:19,heading:line(0).map(()=>0)},
    [[displaced,false,1,span]],[],[]);
  for(let i=0;i<32;i++) {
    assert.equal(backing.image.data[i*4+3],i>=8 && i<=20 ? 255 : 0);
    assert.equal(backing.image.data[(32+i)*4+3],0);
  }
  backing.dispose();
  // The second row from the bottom of the exhibition atlas is yellow.
  // Its reflection belongs at the right elevation on both mountings.
  for(const slot of [1,7]) {
    const offset=plan.indexOf(slot)*10;
    assert.ok(offset>=0);
    const run=[track.wall_left,false,1,{first:0,offset,scale:1/8.4}];
    const probe=bakeHorizon({...track,scenery_seed:19,heading:line(0).map(()=>0)},[run],[],[],true);
    const {data}=probe.image,k=slot===1 ? 0 : 16*track.centerline.length;
    assert.ok(data[k]>data[k+1] && data[k+1]>data[k+2]*4 && data[k+3]===255);
    probe.dispose();
  }
  // Distinct circuits hang different prints in the same atlas rows.
  // Compare both elevations against the actual sheet palette, including
  // where a single sponsor is used on two differently coloured sheets.
  const variants=new Set(), elevations=new Set();
  for(const seed of [0,255]) {
    const sheets=circuitPrints(seed);
    const bookings=boardPlan(seed);
    for(const slot of new Set(bookings)) {
      if(slot<0)continue;
      const high=slot>=6, [name,,ink]=sheets[5-slot%6];
      const offset=bookings.indexOf(slot)*10;
      const run=[track.wall_right,false,-1,{first:0,offset,scale:1/8.4}];
      const probe=bakeHorizon({...track,scenery_seed:seed,heading:line(0).map(()=>0)},[run],[],[],true);
      const k=(high ? 20 : 4)*track.centerline.length;
      const expected=new Color(ink).toArray().map(c=>Math.floor(255*c));
      assert.deepEqual([...probe.image.data.slice(k,k+4)],[...expected,255],name);
      variants.add(name);
      elevations.add(high);
      probe.dispose();
    }
  }
  assert.equal(variants.size,9);
  assert.equal(elevations.size,2);
  const stack = tyreStack();
  stack.computeBoundingBox();
  const facing = tyreFacing(belts).geometry;
  const {position,uv} = facing.attributes;
  assert.equal(belts.length,2,"apron stops on each side of the pit opening");
  assert.equal(facing.index.count,belts.reduce((n,run)=>n+6*(run.length-1),0));
  for(let i=0;i<facing.index.count;i+=3) {
    const ids=[0,1,2].map(j=>facing.index.getX(i+j));
    const xs=ids.map(j=>position.getX(j));
    assert.ok(Math.max(...xs)<=52 || Math.min(...xs)>=60,"no apron across the pit");
    for(const j of ids) {
      assert.equal(position.getZ(j),-22,"apron on surveyed collision line");
      assert.ok(position.getY(j)>0 && position.getY(j)<stack.boundingBox.max.y);
    }
    const us=ids.map(j=>uv.getX(j));
    assert.equal(Math.max(...us)-Math.min(...us),4,"continuous metre spacing");
  }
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
  const seed=track.scenery_seed;
  const full=hillside(land,seed,ground,null);
  const small=hillside(land,seed,ground,null,true);
  const stems=({batches})=>batches.reduce((n,b)=>n+b.count,0);
  assert.ok(stems(full)>1000 && stems(small)<stems(full)/2);
  for(const {batches,field,cover} of [full,small]) {
    const {data,width}=cover.image;
    assert.equal(data.length,width*width);
    for(const batch of batches) {
      // Only the central trunk slices should reach the horizon.
      assert.equal(batch.geometry.index.count,12);
      assert.equal(batch.instanceColor.count,batch.count);
      const matrix=new Matrix4();
      for(let j=0;j<batch.count;j+=17) {
        batch.getMatrixAt(j,matrix);
        const point=new Vector3().setFromMatrixPosition(matrix);
        const height=matrix.elements[5];
        assert.ok(Math.abs(ground(point.x,-point.z)-point.y-.14*height)<.002);
        const u=Math.floor((.5+(point.x-field.x)*field.z)*width);
        const v=Math.floor((.5+(point.z-field.y)*field.z)*width);
        assert.ok(data[v*width+u]>12,"a distant tree has cover at its root");
      }
    }
  }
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
  // Cross from an open span into two sheets in the middle of one
  // unusually long fence segment. Keep both sides readable from track.
  for(const sign of [1,-1]) {
    const scene=new Scene(), wall=[[0,22*sign],[50.4,22*sign]];
    const runs=[[wall,false,sign,{offset:8,scale:1/8.4}]];
    const boards={userData:{bookings:[-1,9]}};
    catchFence(scene,runs,boards);
    assert.equal(scene.children.length,4);
    const sheet=scene.children[3],g=sheet.geometry;
    assert.equal(sheet.material.transparent,false);
    assert.equal(sheet.material.depthWrite,true);
    assert.ok(sheet.castShadow && sheet.receiveShadow);
    g.computeBoundingBox();
    assert.ok(Math.abs(g.boundingBox.min.x-16.812)<.001 && Math.abs(g.boundingBox.max.x-50.388)<.001);
    const {normal,position,uv}=g.attributes;
    for(let i=0;i<position.count;i++) {
      assert.ok(sign*normal.getZ(i)>.99 && sign*position.getZ(i)>-21.94);
      assert.equal(Math.floor(6*uv.getY(i)),3);
      assert.ok(uv.getX(i)>=0 && uv.getX(i)<=1);
    }
    assert.ok((uv.getX(3)-uv.getX(0))*sign>.99);
  }
  const line=racingLine(track);
  assert.equal(line.length,track.centerline.length);
  for (let i=0;i<line.length;i++) {
    assert.ok(Math.abs(line[i])<track.half_width-1);
    assert.ok(Math.abs(line[i]-line[(i+1)%line.length])<1,"no step across the timing line");
  }
  assert.ok(Math.max(...line)>4 && Math.min(...line)<-4);
  {
    // One left-hander just before the finish, a right-hander half a
    // lap later. Both deposits must peak outside, decay on the exit and
    // wrap without a jump, even between stations of the road ribbon.
    const s=Array.from({length:64},(_,i)=>8*i);
    const layout={length:512,s,curvature:s.map((_,i)=>i===63 ? .022 : i===31 ? -.024 : 0)};
    const uv=new Float32BufferAttribute([0,.5, .125,.5, 31/64,.5, 63/64,.5, 63.5/64,.75, 1,.5],2);
    const b=rubberBanks(layout,s.map(()=>1),uv);
    assert.equal(b.getX(0),-1);
    assert.equal(b.getX(4),4);
    assert.equal(b.getY(3),1);
    assert.equal(b.getZ(3),0);
    assert.equal(b.getY(2),0);
    assert.equal(b.getZ(2),1);
    assert.ok(b.getY(3)>b.getY(4) && b.getY(4)>b.getY(0) && b.getY(0)>b.getY(1));
    assert.deepEqual(b.array.slice(0,4),b.array.slice(-4));
    // The gravel channel respects the actual side of the trap,
    // interpolation through the timing line and the swept centre.
    const bed=new Uint8Array(s.length);
    bed[63]=1;
    const probe=new Float32BufferAttribute([63/64,.875,63/64,.125,63/64,.5,63.5/64,.875,1,.875],2);
    const dust=rubberBanks({...layout,half_width:7.5},s.map(()=>0),probe,new Map([[1,bed]]));
    assert.deepEqual(Array.from({length:5},(_,i)=>dust.getW(i)),[1,0,0,.5,0]);
    assert.equal(b.getW(3),0);
  }
  {
    // A bank sloping one in ten. Instances must lie on its triangles,
    // with no stones where there is no gravel and none on the line.
    const road=new BufferGeometry();
    const xyz=[0,0,0, 0,.6,6, 68,0,0, 68,.6,6];
    road.setAttribute("position",new Float32BufferAttribute(xyz,3));
    road.setIndex([0,1,2, 1,3,2]);
    function scatter(offset,load,spill) {
      road.setAttribute("banks",new Float32BufferAttribute(Array(4).fill([offset,0,load,spill]).flat(),4));
      return roadDebris(road,rng(533));
    }
    assert.equal(scatter(.5,1,1),null);
    assert.equal(scatter(4,0,0),null);
    assert.equal(scatter(-3,1,0),null);
    const bits=scatter(3,1,0), stones=scatter(5,0,1);
    assert.ok(bits.count>80 && stones.count>25);
    assert.ok(bits.receiveShadow);
    assert.deepEqual(bits.instanceMatrix.array,scatter(3,1,0).instanceMatrix.array);
    const up=new Vector3(0,1,-.1).normalize(),pose=new Matrix4();
    const axis=new Vector3(),p=new Vector3();
    for(const mesh of [bits,stones])for(let i=0;i<mesh.count;i++) {
      mesh.getMatrixAt(i,pose);
      p.setFromMatrixPosition(pose);
      assert.ok(p.x>=0 && p.x<=68 && p.z>=0 && p.z<=6);
      assert.ok(Math.abs(p.y-.1*p.z)<1e-6);
      assert.ok(pose.determinant()>0);
      axis.setFromMatrixColumn(pose,1);
      assert.ok(axis.length()>.002 && axis.length()<.024);
      assert.ok(axis.normalize().dot(up)>.99999);
      assert.equal(mesh.instanceColor.getX(i)>.08,mesh===stones);
    }
    assert.deepEqual(road.attributes.position.array,new Float32Array(xyz));
    // Give the swept lane a boundary running through both triangles.
    // Every member of a cluster must stay outside it.
    road.setAttribute("banks",new Float32BufferAttribute(
      [-3,3,-3,3].flatMap(offset=>[offset,1,1,1]),4));
    const edges=roadDebris(road,rng(31));
    const sides=new Set();
    for(let i=0;i<edges.count;i++) {
      edges.getMatrixAt(i,pose);
      const offset=p.setFromMatrixPosition(pose).z-3;
      assert.ok(Math.abs(offset)>=1.62-1e-6);
      sides.add(Math.sign(offset));
    }
    assert.equal(sides.size,2);
  }
  const map=circuitWear(track,true), repeat=circuitWear(track,true);
  assert.deepEqual(map.image.data,repeat.image.data);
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
  // Each Low texel covers four samples of the same braking marks.
  // Varying trace length or consuming entropy per texel moves entire
  // pairs of lockups between tiers, even with an identical layout.
  {
    let lowMass=0,highMass=0,shared=0;
    const {width:w,height:h,data}=map.image;
    const fine=high.image.data;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
      const near=data[4*(y*w+x)+1];
      const i=4*(4*y*w+2*x)+1;
      const mean=(fine[i]+fine[i+4]+fine[i+8*w]+fine[i+8*w+4])/4;
      lowMass+=near;
      highMass+=mean;
      shared+=Math.min(near,mean);
    }
    assert.ok(shared>0.85*Math.max(lowMass,highMass),"the same scrub is visible across tiers");
  }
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
  const key={color:{r:1,g:.8,b:.6},intensity:Math.PI};
  const beam=circuitLight.roadBeam.value;
  pavementLight(key,{y:.5,day:1},track.scenery_seed,0);
  assert.deepEqual(beam.toArray(),[.5,.4,.3,roadTint(track.scenery_seed)]);
  const stone=roadStone(track.scenery_seed);
  assert.deepEqual(circuitLight.roadStone.value,stone);
  const stones=Array.from({length:80},(_,i)=>roadStone(i*12513));
  assert.ok(stones.some(c=>c.b>c.r+.1)&&stones.some(c=>c.r>c.b+.1),"aggregate varies by venue");
  for (const c of stones) {
    assert.ok(Math.abs(.2126*c.r+.7152*c.g+.0722*c.b-1)<1e-6);
    assert.ok(Math.min(c.r,c.g,c.b)>.77 && Math.max(c.r,c.g,c.b)<1.23);
  }
  pavementLight(key,{y:-.1,day:0},track.scenery_seed,1);
  assert.deepEqual(circuitLight.roadStone.value,stone,"mineral hue stays constant across weather changes");
  assert.equal(beam.x+beam.y+beam.z,0,"no solar return at night");
  assert.ok(beam.w<roadTint(track.scenery_seed),"wet pores diffuse less sunlight");
  lightBoxes([]);
  assert.equal(lights.y,0);

  const runs=[[track.wall_left,true,1],[track.wall_right.slice(3,11),false,-1]];
  const [tx,ty]=track.centerline[0], h=track.heading[0];
  const crowns=[tx-41*Math.sin(h),ty+41*Math.cos(h),5,12];
  const sky=bakeHorizon(track,runs,venues.flatMap(s=>s.bays),crowns);
  const {data,width,height}=sky.image;
  assert.equal(width,track.s.length);
  assert.equal(height,6);
  assert.equal(data[3],255);
  assert.equal(data[4*width+3],0,"no wall at a gap in the actual barrier");
  assert.ok(data[8*width+3]>64,"the planted tree is above the left horizon");
  const u=lightProbe(), car={id:1,x:tx,y:ty,h,s:track.length-1};
  const close={id:2,x:tx+2,y:ty,h,color:"#ff0000"};
  const far={id:3,x:tx,y:ty-5,h,color:"#0000ff"};
  locateProbe(u,track,sky,car,[car,far,close],true);
  assert.equal(u.trackProbe.value,sky);
  assert.equal(u.trackStation.value.w,1);
  // The reflected ground in the paint should meet the same inclined
  // road on both sides of the car. World Z is minus the simulation Y.
  const ridge=lightProbe();
  const uphill={...car,x:100,y:308,altitude:altitude(100,-308)};
  locateProbe(ridge,track,sky,uphill,[uphill],true,true);
  const plane=ridge.roadPlane.value;
  assert.ok(Math.abs(plane.z)>.001);
  for (const [dx,dz] of [[0,0],[.25,-.3],[-.25,.3]]) {
    const x=uphill.x+dx, z=-uphill.y+dz;
    const floor=new Vector4(x,altitude(x,z)+.02,z,1);
    assert.ok(Math.abs(plane.dot(floor))<.0001);
    floor.y+=.72;
    assert.ok(Math.abs(plane.dot(floor)-.72)<.0001);
  }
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
  // Compare the probe's centres and axes to the actual scene graph with
  // simultaneous steering lock, chassis roll and individual wheel lift.
  const body=new Object3D();
  body.rotation.set(0.053,0,0.015);
  body.position.y=-0.024;
  body.updateMatrixWorld();
  const wheels=[-1,1,-1,1].map((side,i)=>{
    const steer=new Object3D(),spin=new Object3D();
    steer.position.set(i<2 ? 1.55 : -2.05,0.19+0.008*i,side*0.675);
    steer.rotation.y=i<2 ? 0.28 : 0;
    spin.position.set(0,0.17,side*0.125);
    spin.rotation.z=4.1*i;
    steer.add(spin);
    steer.updateMatrixWorld();
    return {steer,spin};
  });
  locateWheels(u,body,wheels);
  wheels.forEach(({spin},i)=>{
    const centre=u.rimCentre.value[i].clone().applyMatrix4(body.matrixWorld);
    const axis=u.rimAxis.value[i].clone().transformDirection(body.matrixWorld);
    assert.ok(centre.distanceTo(spin.getWorldPosition(new Vector3()))<1e-9);
    assert.ok(axis.distanceTo(new Vector3(0,0,1).transformDirection(spin.matrixWorld))<1e-9);
  });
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
{
  const {road,length}=pitRibbon([[0,0],[50,0],[50,40]]);
  assert.equal(length,90);
  assert.equal(road.index.count,12,"open lane has no closing strip");
  const {position,uv,normal}=road.attributes;
  assert.deepEqual([position.getX(0),position.getZ(0)],[0,-6]);
  assert.deepEqual([position.getX(4),position.getZ(4)],[44,-40]);
  assert.deepEqual([...uv.array],[0,6,0,-10,50,6,50,-10,90,6,90,-10]);
  for(let i=0;i<normal.count;i++) assert.ok(normal.getY(i)>0.99);
  road.dispose();
}
const dryClip=JSON.parse(readFileSync(new URL("../director-replay.json",import.meta.url)));
const directed=decodeReplay(dryClip);
{
  const frames=[0,.17,.85,1,0].map((drs,t)=>({t,wx:[0,0],c:[[1,drs]]}));
  const parsed=decodeReplay({fields:["id","drs"],frames,track:dryClip.track,cars:dryClip.cars});
  assert.deepEqual(parsed.map(f=>f.cars[0].drs),[0,17,85,100,0]);
  assert.equal(frames[2].c[0][1],.85);
}
assert.ok(directed.at(-1).t-directed[0].t>=55);
assert.ok(directed.every(s=>!s.pitReplay && s.cars.length===22 && !s.weather.rain && !s.weather.wetness));
assert.deepEqual(directed.flatMap(s=>s.events),dryClip.events);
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
// At most a 7.5 px bead crosses a pupil of radius 12. Even two
// overlapping droplets must leave the direct image visible.
for (let i=0;i<15;i++) visor.update(driver,[ahead],"cockpit",1/60,1,1,16/9);
assert.ok(visor.texture.image.data.every(v=>v<=Math.ceil(245*7.5**2/(12**2+7.5**2))));
assert.equal(visor.update(driver,[ahead],"tv",1/60,0.6,1,16/9),0);
assert.equal(visor.update(driver,[],"tcam",1/60,0,0,16/9),0);

{
  // Every metre of paint must still be attached to the same side of
  // the asphalt. A pit gap can straddle the start of the lap.
  const rings=r=>Array.from({length:64},(_,i)=>[r*Math.cos(i*Math.PI/32),r*Math.sin(i*Math.PI/32)]);
  const centre=rings(40), inside=rings(33), outside=rings(47);
  const stations=centre.map((_,i)=>4*i), mask=stations.map((_,i)=>+(i>2 && i<62));
  const [s,a,b]=bendRibbon(centre,stations,256,inside,outside);
  const [t,c,,open]=bendRibbon(centre,stations,256,outside,rings(48),mask);
  assert.deepEqual(s,t);
  assert.deepEqual(b,c);
  assert.ok(s.length>stations.length && s.at(-1)<256);
  for(let j=0;j<s.length;j++) {
    assert.ok(!j || s[j]>s[j-1]);
    assert.equal(open[j],mask[Math.floor(s[j]/4)]);
    assert.ok(Math.abs(Math.hypot(...a[j])-33)<0.001);
    if(s[j]%4===0) assert.deepEqual(a[j],inside[s[j]/4]);
  }
}
const budget = limits(1920,1080,2,1,false);
assert.equal(budget.max,4/3);
assert.equal(limits(1920,1080,1,1,false).max,1);
const compact=limits(848,477,1,0.8,true,true);
assert.equal(compact.max,1);
assert.equal(compact.min,0.8*0.76,"retain Low's minimum scene cost");
assert.ok(compact.reconstruct);
assert.equal(limits(848,477,1,0.5,true,true).max,0.5);
for (const [w,h,dpr] of [[390,844,1.5],[844,390,1.5],[1024,576,1],[960,540,1]]) {
  const {max,reconstruct}=limits(w,h,dpr,0.8,true,true);
  assert.ok(reconstruct);
  assert.ok(Math.floor(w*max)*Math.floor(h*max)*4*12<=24*1024*1024);
}
assert.ok(!limits(1920,1080,1,0.8,true,true).reconstruct);
assert.ok(limits(1920,1080,1,1,true).reconstruct);
assert.ok(!limits(2560,1440,2,1.25,false).reconstruct);
assert.equal(budget.shading,1.5,"stay within the UHD shading budget at high DPI");
assert.equal(compact.shading,1);
assert.equal(limits(1280,720,1,1,true).shading,1);
assert.equal(limits(2560,1440,2,1.25,false).shading,1);
assert.equal(limits(2100,720,1,1,false,false,4096).shading,1.5);
assert.equal(limits(3000,480,1,1,false,false,4096).shading,1);
const full={...limits(1920,1080,1,1,false),ema:16.67,at:0,peak:2,tried:1};
assert.equal(full.shading,2);
let scale=full.max;
for(let i=1;i<=120;i++) scale=adapt(full,1/60,i*1000/60,scale);
assert.ok(full.shading===2 && scale===full.max);
for(let i=1;i<=140;i++) {
  scale=adapt(full,0.05,2000+i*50,scale);
  if(i===10)assert.ok(scale===full.max && full.shading===1.5);
  if(i===35)assert.ok(scale===full.max && full.shading===1);
}
assert.equal(scale,full.min);
assert.equal(full.shading,1);
for(let i=1;i<=1600;i++) scale=adapt(full,1/60,9000+i*1000/60,scale);
assert.equal(scale,full.max);
assert.equal(full.shading,2,"recover shaded samples after stable native presentation");
for(let i=1;i<=140;i++) scale=adapt(full,0.05,36000+i*50,scale);
for(let i=1;i<=1800;i++) scale=adapt(full,1/60,43000+i*1000/60,scale);
assert.equal(scale,full.max);
assert.equal(full.shading,1,"avoid oscillating between allocations after a failed probe");
// Exercise the native MSAA fallback separately, including Low and
// battery caps where shading density can't be reduced any further.
const nativeBudget = { ...budget, shading: 1 };
const gov = { ...nativeBudget, ema: 16.67, at: 0 };
let ratio = budget.max;
for (let i=1; i<=95; i++) ratio = adapt(gov,0.05,i*50,ratio,false);
assert.equal(ratio,budget.min);
assert.equal(adapt(gov,1,3000,ratio,false),ratio);
for (let i=1; i<=540; i++) ratio = adapt(gov,1/60,3000+i*1000/60,ratio,false);
assert.ok(ratio > budget.min && ratio <= budget.max);
const capped = {...nativeBudget,ema:1000/30,at:0,aoOff:false};
for (let i=0;i<151;i++) {
  const interval = i%40===32 ? 2/30 : 1/30;
  assert.equal(adapt(capped,interval,i*1000/30,1,true),1);
}
assert.equal(capped.aoOff,false,"isolated hitches at 30 Hz preserve AO and resolution");
let reduced=1;
for(let i=0;i<10;i++) reduced=adapt(capped,0.048,6000+i*48,reduced);
assert.ok(reduced<1 && !capped.aoOff,"retain contact shading under load");
const cappedStartup={...nativeBudget,ema:1000/30,at:0};
let recovering=budget.max;
for(let i=0;i<90;i++)
  recovering=adapt(cappedStartup,i===40 ? 1/60 : 1/30,10000+i*1000/30,recovering);
assert.equal(recovering,budget.max,"one short tick can't lower the 30 Hz resolution");
for(let i=0;i<10;i++) recovering=adapt(cappedStartup,0.05,13000+i*50,recovering);
assert.ok(recovering<budget.max,"sustained overload reduces resolution even on battery");
for(let i=0;i<850;i++) recovering=adapt(cappedStartup,1/30,13500+i*1000/30,recovering);
assert.equal(recovering,budget.max,"a capped browser recovers from the startup drop");
const retina={...budget,peak:budget.shading,tried:1,ema:1000/30,at:0};
for(let i=0;i<10;i++) recovering=adapt(retina,0.05,10000+i*50,recovering);
assert.equal(retina.shading,1);
assert.equal(recovering,budget.max,"drop shaded samples before resolution at 30 Hz");
for(let i=0;i<60;i++) recovering=adapt(retina,0.05,10500+i*50,recovering);
assert.ok(recovering<budget.max);
for(let i=0;i<1570;i++) recovering=adapt(retina,1/30,13500+i*1000/30,recovering);
assert.equal(recovering,budget.max);
assert.equal(retina.shading,1.5);
const lowCap={...limits(1920,1080,1,0.8,true),at:0,ema:1000/30};
let lowScale=lowCap.min, allocations=0;
for(let i=0;i<780;i++) {
  const next=adapt(lowCap,1/30,10000+i*1000/30,lowScale);
  if(next!==lowScale) allocations++;
  lowScale=next;
}
assert.equal(lowScale,lowCap.max);
assert.equal(allocations,3,"recover Low resolution within one clip without a fourth resize");
const uneven={...nativeBudget,ema:1000/30,at:0};
let variableScale=budget.min;
for(let i=0;i<600;i++) variableScale=adapt(uneven,i%2 ? 0.035 : 0.032,i*33.5,variableScale);
assert.equal(variableScale,budget.min,"irregular rendering is not proof of a display cap");
const target={...nativeBudget,ema:16,at:0};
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
  const data = geometry.attributes.plume.array.slice(0,4*count);
  assert.ok(instanceMatrix.array.every(Number.isFinite));
  assert.ok(data.every(Number.isFinite));
  const lamp=geometry.attributes.plume;
  assert.equal(lamp.getW(0),0);
  car.warning=true;
  volume.update([car],camera,0.9,[],1,false,water);
  assert.equal(lamp.getW(0),1,"existing droplets scatter the current lamp state");
  for(let i=0;i<volume.mesh.count;i++) {
    assert.equal(flow[i*4+1],1,"the light cone follows the tangent of the wake");
    assert.ok(Math.abs(flow[i*4+2])<1e-6);
  }
  car.x += 60;
  volume.update([car],camera,0.9,[],1,false,water);
  assert.equal(volume.mesh.count,0, "a teleport clears old spray");
  car.x += 6;
  volume.update([car],camera,0,[],1,false);
  assert.equal(volume.mesh.count,0, "dry track");
  return data.filter((_,i) => i%4 === 2);
}
assert.deepEqual(wake(0),wake(815), "optical depth is independent of world origin");
assert.deepEqual(wake(0),wake(-630));
const damp = wake(0,()=>0), pooled = wake(0,()=>1);
assert.ok(Math.max(...pooled) > Math.max(...damp)*1.7, "puddles feed denser spray");
{
  const volume=sprayVolume(null,{value:10});
  const grit={kind:1,x:1,y:.24,z:3,vx:0,vz:0,life:1,max:1.3,seed:.7,intensity:1,s:.96,initialArea:.56};
  function sample(p) {
    volume.update([],camera,0,[],null,false,null,[p,{kind:2}]);
    const {geometry,count,instanceMatrix}=volume.mesh;
    assert.equal(count,1,"the dust is volumetric and the stones stay separate");
    assert.equal(geometry.attributes.plume.getW(0),-1);
    const basis=new Matrix4().fromArray(instanceMatrix.array);
    const opacity=geometry.attributes.plume.getZ(0);
    return [opacity,opacity*basis.determinant()];
  }
  const [density,mass]=sample(grit);
  const [faded,dispersed]=sample({...grit,s:1.5,vx:-8,vz:4});
  assert.ok(density>faded && faded>0);
  assert.ok(Math.abs(mass-dispersed)<1e-6);
}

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
{
  const full=Object.freeze({v:76,thr:1,brk:0,ers:126,st:"track"});
  const recover={...full,ers:-105};
  const brake={...recover,thr:0,brk:.87};
  assert.equal(rearWarning(brake,0,10),false,"braking alone is not a dry warning");
  assert.equal(rearWarning(full,0,10),false);
  assert.equal(rearWarning(recover,0,10),true);
  assert.equal(rearWarning({...recover,v:30},0,10),false);
  assert.equal(rearWarning({...full,st:"boxed"},.46,10),false);
  for(const t of [10,10.5,10.25,10]) {
    assert.equal(rearWarning(full,.46,t),t!==10.25);
    assert.equal(rearWarning(recover,0,t,.5),t===10.25);
  }
}
const poses = motion();
const road=markTrack({customProgramCacheKey:()=>"asphalt",onBeforeCompile(s){s.original=true;}});
const shader={fragmentShader:"#include <opaque_fragment>"};
road.onBeforeCompile(shader);
assert.ok(shader.original && shader.fragmentShader.includes("gl_FragColor.a=32.0"));
assert.ok(shader.fragmentShader.includes("sunOnRoad"));
assert.ok(poses.shutter.includes("#define PW_CAST_SHADOW"));
assert.ok(!motion(true).shutter.includes("#define PW_CAST_SHADOW"),"Low has no sun maps");
assert.notEqual(road.customProgramCacheKey(),"asphalt");
const verge=markTrack({customProgramCacheKey:()=>"asphalt",onBeforeCompile(){}},true);
const turfShader={fragmentShader:"#include <lights_fragment_end>\n#include <opaque_fragment>"};
verge.onBeforeCompile(turfShader);
assert.ok(turfShader.fragmentShader.includes("textureGrad(treeCover"));
assert.ok(!shader.fragmentShader.includes("treeCover"),"the road needs no extra tree sampler");
assert.notEqual(road.customProgramCacheKey(),verge.customProgramCacheKey());
const tag=Number(turfShader.fragmentShader.match(/gl_FragColor.a=([\d.]+)/)[1]);
for(const roadTag of [29,30,31,32]) {
  assert.ok(tag>18 && tag>(3*roadTag+1)/4+1.25 && tag<roadTag-1.25,
    "grass must remain distinct from the lit and shaded road, including 3/4 MSAA edges");
  assert.ok((roadTag+1)/2<18 && (3*roadTag-3)/4>18,
    "blending with a car or tyre retains the correct motion group");
}
assert.ok(poses.shutter.includes("abs(tag-"+tag+".0)"));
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
assert.equal(poses.uniforms.activeCars.value,6);
assert.deepEqual(poses.uniforms.carNow.value.slice(0,6).map(p=>p.x),[90,110,111,112,113,114]);
assert.equal(pack[0].c.id,0);
{
  const cars=new Map();
  for(const c of [car,...pack.map(entry=>entry.c)]) {
    const g=new Object3D();
    g.position.set(c.x,0,-c.y);
    const shadow={visible:c.id!==2,material:{map:"patch",opacity:0.75}};
    cars.set(c.id,{g,lod:c.id===1 ? 2 : 0,shadow});
  }
  const wheels=[-1,1,-1,1].map((side,j)=>{
    const steer=new Object3D(),spin=new Object3D();
    steer.position.set(j<2 ? 1.55 : -2.05,.36,(j<2 ? .8 : .78)*side);
    if(j<2)steer.rotation.y=.23;
    return {steer,spin,load:.65,lift:0,height:0};
  });
  wheels[0].steer.rotation.x=.044;
  wheels[2].height=.06;
  wheels[2].lift=.06; // On top of the kerb, still supported.
  wheels[3].lift=.055;
  cars.get(car.id).wheels=wheels;
  poses.projectFootprints(cars);
  assert.deepEqual(poses.uniforms.footprintOpacity.value.toArray(),[0.75,0.75,0,0]);
  assert.equal(poses.uniforms.groundFrame.value[1].elements[12],-110);
  const patches=poses.uniforms.tyrePose.value;
  assert.equal(patches.length,16);
  assert.deepEqual(patches.slice(0,5).map(p=>p.w),[1.65,1.65,1.65,0,-1]);
  assert.ok(patches[0].y<-.81 && patches[0].x<1.55,"camber offsets the contact patch");
  assert.ok(Math.abs(patches[1].z-Math.sin(.23))<1e-6,"front patch follows steering");
  assert.deepEqual(patches[2].toArray().slice(0,3),[-2.05,-.78,0]);
  assert.deepEqual([...cars.values()].map(m=>m.shadow.visible),[false,false,true,false,true,true]);
  poses.restoreFootprints();
  assert.deepEqual([...cars.values()].map(m=>m.shadow.visible),[true,true,true,false,true,true]);
  assert.equal(poses.uniforms.footprintOpacity.value.lengthSq(),0);
  // Only the motion of a sun shadow should extend beyond the four
  // metre contact lookup. A banking change rotates the local beam.
  assert.equal(motion(true).uniforms.castRay,undefined);
  const sun=new Vector3(3,4,0).normalize();
  const front=cars.get(car.id).g;
  const rays=poses.uniforms.castRay.value;
  assert.ok(rays[0].w===16 && rays[0].x===0 && rays[0].y===0);
  front.rotation.y=Math.PI/2;
  poses.projectFootprints(cars,sun);
  assert.ok(Math.abs(rays[0].x)<1e-6 && Math.abs(rays[0].y-.87)<1e-6);
  assert.ok(Math.abs(rays[1].x-.87)<1e-6 && Math.abs(rays[1].y)<1e-6);
  assert.ok(Math.abs(rays[1].z*.87-1)<1e-6 && Math.abs(Math.sqrt(rays[1].w)-4.87)<1e-6);
  poses.restoreFootprints();
  front.rotation.set(0,0,.15);
  poses.projectFootprints(cars,sun);
  assert.ok(rays[0].x>rays[1].x && rays[0].w>rays[1].w);
  poses.restoreFootprints();
  poses.projectFootprints(cars,new Vector3(0,0,1));
  assert.ok(rays[0].w<87 && rays[0].y>5,"limit the sweep at grazing elevation");
  poses.restoreFootprints();
}
car.x=91;
poses.update([pack[2],{c:car},pack[0],pack[1]],car);
assert.deepEqual(poses.uniforms.carThen.value.slice(0,4).map(p=>p.x),[90,112,110,111]);
poses.update([],car);
assert.equal(poses.uniforms.carNow.value[0].x,91);
assert.equal(poses.uniforms.carNow.value[1].x,1e6);
{
  const frame=motion(true), u=frame.uniforms;
  const field=Array.from({length:22},(_,i)=>({c:{id:i,x:i%2 ? 3 : -3,y:20+i*7,h:0}}));
  const head=new PerspectiveCamera(51,16/9,.1,400);
  // The distant rival starts just outside the right-hand edge. The
  // preceding transform must survive both culling and reordering.
  const entry=field[4].c;
  entry.x=47;
  frame.update(field,field[0].c,head);
  assert.equal(u.activeCars.value,21);
  const inside=field[21].c;
  const old=inside.y;
  inside.y+=2;
  entry.x=39;
  frame.update([...field].reverse(),field[0].c,head);
  assert.equal(u.activeCars.value,22);
  assert.equal(u.carNow.value[0].y,-20);
  assert.equal(u.carThen.value[1].y,-old);
  assert.equal(u.carThen.value[18].x,47);
  assert.equal(u.groundFrame.value.length,4);
  frame.update([],null,head);
  assert.equal(u.activeCars.value,0);
}
// Even a few millimetres of heave can move a close instrument several
// pixels. Confirm the previous position includes bank, pitch and heave.
{
  const before=new Matrix4().makeRotationX(0.044).setPosition(91,0.025,-20);
  const after=new Matrix4().makeRotationZ(-0.032).setPosition(93,-0.018,-20.1);
  const visor=new Vector3(0.5,0.8,0.19);
  poses.follow(before,true);
  assert.equal(poses.uniforms.trackBody.value,false);
  poses.follow(after,false);
  assert.equal(poses.uniforms.trackBody.value,true);
  const prior=visor.clone().applyMatrix4(after).applyMatrix4(poses.uniforms.bodyDelta.value);
  assert.ok(prior.distanceTo(visor.clone().applyMatrix4(before))<1e-8);
  poses.follow(new Matrix4().makeTranslation(-63,0,-20),false);
  assert.equal(poses.uniforms.trackBody.value,false,"ignore a replay rewind on the same camera");
  poses.follow(before,true);
  assert.equal(poses.uniforms.trackBody.value,false,"cut resets subject history");
  poses.follow(null,false);
  poses.follow(after,false);
  assert.equal(poses.uniforms.trackBody.value,false,"missing pose invalidates the next delta");
}

{
  const camera=new PerspectiveCamera(57,16/9,0.05,1000);
  const lens={uniforms:{},setSize(){},dispose(){}};
  for(const key of ["invVP","prevVP","tDepth","cameraNear","cameraFar"]) lens.uniforms[key]={value:null};
  const pass=new TemporalPass({},lens,{value:0},{value:0},null,motion(),true);
  // Exhaust the possible ground/vehicle mixtures at 4x and 2x MSAA.
  // A tyre uses -3 to skip temporal accumulation, ordinary paint uses 1.
  const thresholds=[...pass.material.fragmentShader.match(/float share=([^;]+);/)[1]
    .matchAll(/tap\.a<([\d.]+)/g)].map(m=>Number(m[1]));
  assert.equal(thresholds.length,3);
  for(const terrain of [tag,29,32])for(const body of [-3,1])for(const n of [1,2,3,4]) {
    const mixed=(n*terrain+(4-n)*body)/4;
    const fraction=(1+thresholds.filter(t=>mixed>=t).length)/4;
    assert.equal(fraction,n/4,"the ground's share survives a mixed edge");
    const paint=.16,road=.38;
    const radiance=fraction*road+(1-fraction)*paint;
    assert.ok(Math.abs((radiance-(1-fraction)*paint)-road*n/4)<1e-6);
  }
  pass.setSize(1920,1080);
  pass.uniforms.valid.value=true;
  pass.setSourceSize(1497,842);
  assert.deepEqual([pass.history.width,pass.history.height],[1920,1080]);
  assert.equal(pass.uniforms.valid.value,true,"an adaptive step preserves resolved colour");
  assert.deepEqual([pass.contact.front.width,pass.contact.front.height],[749,421]);
  const sum=new Vector2();
  assert.equal(new Set(jitterPattern.map(String)).size,16);
  for(const [x,y] of jitterPattern) {
    sum.x+=x;
    sum.y+=y;
    camera.updateProjectionMatrix();
    pass.jitter(camera);
    const point=new Vector3(0,0,-1).project(camera);
    const offset=lens.uniforms.offsets.value;
    assert.ok(Math.abs(point.x/2+offset.x)<1e-9 && Math.abs(point.y/2+offset.y)<1e-9);
  }
  assert.equal(sum.length(),0,"a full sample cycle is centred on the output pixel");
  pass.setSize(1280,720);
  assert.equal(pass.uniforms.valid.value,false,"resizing the display resets history");
  const footprint=(w,h,samples,full=null)=>{
    pass.setSourceSize(w,h,samples,full);
    let total=0;
    for(const _ of jitterPattern) {
      camera.updateProjectionMatrix();
      pass.jitter(camera);
      const {x,y}=lens.uniforms.offsets.value;
      total+=Math.hypot(x*w,y*h);
    }
    return total;
  };
  const native=footprint(1280,720,0);
  const msaa=footprint(1280,720,4);
  assert.ok(msaa>0 && msaa<native,"reduce double sampling on multisampled geometry");
  const resolve=new SurfaceResolve();
  resolve.setSize(1280,720,2);
  assert.deepEqual([resolve.source.width,resolve.source.height,resolve.source.samples],[2560,1440,0]);
  assert.equal(resolve.uniforms.depth.value,resolve.source.depthTexture);
  resolve.setSize(960,540,2,4);
  assert.deepEqual([resolve.source.width,resolve.source.height,resolve.source.samples],[1920,1080,4]);
  assert.equal(resolve.uniforms.depth.value,resolve.source.depthTexture);
  resolve.setSize(1079,641,1.5);
  assert.equal(resolve.source.samples,0,"release coverage samples after a scale change");
  assert.deepEqual([resolve.source.width,resolve.source.height],[1619,962]);
  assert.deepEqual(resolve.uniforms.scale.value.toArray(),[1619/1079,962/641]);
  resolve.setSize(1280,720,2);
  const shaded=footprint(1280,720,0,resolve.source);
  assert.equal(pass.uniforms.raster.value,resolve.source.texture);
  assert.equal(pass.uniforms.rasterDepth.value,resolve.source.depthTexture);
  assert.ok(shaded>0 && shaded<msaa && pass.uniforms.supersampled.value);
  assert.ok(Math.abs(footprint(960,540,0,resolve.source)-native)<1e-9);
  assert.ok(!pass.uniforms.supersampled.value);
  assert.equal(pass.uniforms.rasterDepth.value,null,"upscaling drops the oversized depth reference");
  pass.setSourceSize(1280,720,0,resolve.source);
  assert.equal(footprint(1280,720,4),msaa,"the MSAA fallback restores the original pattern");
  assert.equal(pass.uniforms.raster.value,null,"MSAA releases the old sample targets");
  assert.equal(pass.uniforms.rasterDepth.value,null);
  resolve.dispose();
  assert.ok(Math.abs(footprint(960,540,4)-native)<1e-9,
    "a subnative source still needs the whole pixel for reconstruction");
  pass.dispose();
}

{
  const movement=motion(), body=new Matrix4();
  const rig={lod:0,sw:new Object3D(),wheels:Array.from({length:4},()=>({spin:new Object3D(),steer:new Object3D()}))};
  const wheel=rig.wheels[0], hub=wheel.spin.position.set(1.55,0.36,-0.8);
  movement.follow(body,true,rig);
  wheel.steer.position.y=0.036;
  wheel.steer.updateMatrixWorld();
  rig.sw.rotation.x=0.3;
  rig.sw.updateMatrixWorld();
  movement.follow(body,false,rig);
  assert.equal(movement.uniforms.trackParts.value,true);
  const delta=movement.uniforms.partDelta.value;
  assert.ok(hub.clone().applyMatrix4(wheel.steer.matrixWorld).applyMatrix4(delta[0]).distanceTo(hub)<1e-8);
  const knob=new Vector3(0,0.05,-0.07);
  assert.ok(knob.clone().applyMatrix4(rig.sw.matrixWorld).applyMatrix4(delta[4]).distanceTo(knob)<1e-8);
  movement.follow(body,true,rig);
  assert.equal(movement.uniforms.trackParts.value,false);
  rig.lod=2;
  movement.follow(body,false,rig);
  assert.equal(movement.uniforms.trackParts.value,false);
}

const track = {s:[0,200],curvature:[0,0],centerline:[[0,0],[50,0]],wall:20};
{
  // Hold the framing constant for a box zoom and a larger gate. The
  // 200 mm lens focuses 75 m away at f/2.8 for the wide-open check.
  const fov=2*Math.atan(5.4/400)*180/Math.PI;
  const camera=new PerspectiveCamera(fov,16/9,0.1,500);
  const u={carDepth:{value:75},aperture:{value:new Vector2()}};
  focusLens(u,camera,"tv",true,0,0,true);
  const {x,y}=u.aperture.value;
  assert.ok(Math.abs(y-200**2/(2*2.8*(75000-200)*5.4))<1e-7);
  assert.ok(Math.abs(x*camera.aspect-y)<1e-7);
  focusLens(u,camera,"tv",true,1,5,true);
  assert.ok(u.aperture.value.y>0 && u.aperture.value.y<y);
  focusLens(u,camera,"tv",true);
  assert.ok(u.aperture.value.y>4*y);
  for(const [shot,tracking] of [["tcam",true],["tv",false]]) {
    focusLens(u,camera,shot,tracking,1,1,true);
    assert.equal(u.aperture.value.length(),0);
  }
  // Only change the gate and iris. The lens must keep the car's
  // 3 m near extent sharp at 1080p, subject to the f/16 iris limit.
  for(const gate of [.01365,.02025]) {
    focusLens(u,camera,"tv",true,1,2,true,gate);
    const radius=u.aperture.value.y;
    const focal=gate*200/5.4;
    const iris=focal*focal/(2*16*(75-focal)*gate);
    assert.ok(radius>0 && radius<y);
    assert.ok(Math.abs(radius-Math.max(iris,.00047*72/3))<1e-7);
    assert.ok(Math.abs(u.aperture.value.x*camera.aspect-radius)<1e-8);
  }
  assert.equal(camera.fov,fov);
}
{
  const view=new Matrix4();
  for(const dt of [1/20,1/30,1/60,1/120]) {
    const car={v:84,h:-Math.PI/2};
    const previous=95+car.v*dt;
    assert.ok(Math.abs(pullFocus(95,previous,dt,car,view)-95)<1e-10);
    assert.ok(Math.abs(pullFocus(previous,95,dt,{...car,h:Math.PI/2},view)-previous)<1e-10);
    assert.equal(pullFocus(70,70,dt,{...car,h:0},view),70);
    assert.equal(pullFocus(44,null,dt,car,view),44);
    assert.ok(Math.abs(pullFocus(44,100,dt,car,view)-44)<.361);
  }
}
{
  const sensor=new SensorPass(), hdr={}, target={};
  const draws=[];
  let active;
  const renderer={
    setRenderTarget(frame){ active=frame; },
    render(){ draws.push([active,sensor.uniforms.tDiffuse.value,sensor.uniforms.gain.value]); },
  };
  for (const [i,gain] of [1.06,0.94,1.06].entries()) {
    renderer.toneMappingExposure=gain;
    sensor.renderToScreen=i>0;
    sensor.render(renderer,target,{texture:hdr});
  }
  assert.deepEqual(draws,[[target,hdr,1.06],[null,hdr,0.94],[null,hdr,1.06]],
    "each cut presents the resolved HDR once, using only the light rig for exposure");
  assert.equal(sensor.uniforms.glassWet.value,0);
  const source=sensor.material.fragmentShader.replace(/\/\/[^\n]*/g,"");
  assert.equal(source.match(/sRGBTransferOETF/g)?.length,1,"convert to display space once");
  assert.doesNotMatch(source,/headCurve|headFilter|sharpen|gl_FragCoord|sensorTime|barrel/,
    "the final pass adds no camera-specific colour, ringing or synthetic grain");
  sensor.dispose();
}
const shot = trackside(track,(cl,i)=>cl[i],[[[[4,-2],[4,2]],false]]);
{
  const head={station:new Vector3(6,20,12),directed:true};
  const rig={};
  setTVShutter(rig,{...head,across:.1,cut:true},64);
  const {stop,shutterRatio}=rig;
  setTVShutter(rig,{...head,across:.66,receding:-.75},64);
  const middle=rig.shutterRatio;
  setTVShutter(rig,{...head,across:.66,receding:.75},64);
  const exit=rig.shutterRatio;
  setTVShutter(rig,{...head,across:.98},64);
  assert.ok(shutterRatio<middle && middle<exit && exit<rig.shutterRatio);
  const seconds=rig.shutterRatio*.004;
  assert.ok(shutterRatio*.004<1/5000,"the approaching car keeps a short exposure");
  assert.ok(seconds>1/500 && seconds<1/300,"a follow pan leaves motion in the road");
  assert.equal(rig.stop,stop,"the follow pan keeps the aperture set at the cut");
  setTVShutter(rig,{...head,across:.2},64);
  assert.equal(rig.shutterRatio,shutterRatio,"the next approach freezes the tread again");
  setTVShutter(rig,{...head,cut:true,pan:true,across:.95},57);
  assert.equal(rig.shutterRatio,rig.headTime,"an existing tracking shutter is preserved");
  setTVShutter(rig,{...head,directed:false,cut:true,across:.12},40);
  const manual=rig.shutterRatio;
  setTVShutter(rig,{...head,directed:false,across:.88,receding:.48},40);
  assert.equal(rig.shutterRatio,manual,"the manual TV lens keeps its selected exposure");
  setTVShutter(rig,null,57);
  assert.equal(rig.shutterRatio,undefined);
  assert.equal(rig.gate,undefined);
  const remote={...head,station:new Vector3(0,.35,0)};
  setTVShutter(rig,{...remote,cut:true,across:.18},70);
  const approach=rig.shutterRatio;
  assert.equal(rig.gate,.01365);
  setTVShutter(rig,{...remote,across:.95},70);
  assert.equal(rig.gate,.01365);
  assert.ok(approach<rig.shutterRatio);
  setTVShutter(rig,{...head,cut:true,across:.1},70);
  assert.equal(rig.gate,.02025);
  // Zoom, pan and the speed of the car must not resize the sensor.
  for(const [x,format] of [[-9,.00742],[0,.01365],[9,.02025]]) {
    const station=new Vector3(x,20,0);
    setTVShutter(rig,{station,directed:true,cut:true,across:.16},38);
    assert.equal(rig.gate,format);
    const start=rig.shutterRatio;
    setTVShutter(rig,{station,directed:true,pan:true,across:.98},84);
    assert.equal(rig.gate,format);
    assert.ok(rig.shutterRatio>start);
    setTVShutter(rig,{station,directed:true,cut:true,pan:true,across:.98},38);
    assert.equal(rig.gate,format);
  }
  setTVShutter(rig,null,70);
  setTVShutter(rig,{...head,directed:false,across:1},30);
  assert.equal(rig.shutterRatio,rig.headTime,"the manual shutter stays fixed");
  const pan={...head,cut:true,pan:true,across:1};
  const exposure=(viewHeight,directed=true,across=1)=>{
    setTVShutter(rig,{...pan,viewHeight,directed,across},103);
    return rig.shutterRatio*.004;
  };
  // Cover 4 m at focus, then open out to see the entire pack.
  const close=exposure(4),wide=exposure(12);
  assert.ok(close<wide && close>1/2000);
  assert.ok(close*103/4<.032 && wide*103/12<.032);
  assert.equal(exposure(4,false),exposure(12,false));
  assert.equal(exposure(4,true,0),exposure(12,true,0));
  assert.ok(Math.abs(exposure(4.001)-close)<.001*close);
  const initial=exposure(4);
  setTVShutter(rig,{...pan,viewHeight:4,cut:false},103);
  assert.equal(rig.shutterRatio*.004,initial);
}
const pos = new Vector3(10,0,0);
const frame = shot({id:1,x:10,y:0},[],pos,1.7,0.033);
assert.equal(frame.station.x,50, "reject nearer camera behind a wall");
assert.ok(Number.isFinite(frame.fov));
assert.ok(Math.abs(frame.viewHeight-2*frame.station.distanceTo(pos)*Math.tan(frame.fov*Math.PI/360))<1e-7);

{
  const s=Array.from({length:200},(_,i)=>i*5);
  const circuit={s,centerline:s.map(x=>[x,0]),spacing:5,wall:21,
    curvature:s.map(()=>0),heading:s.map(()=>0)};
  const offset=(line,i,d)=>[line[i][0],d];
  const structures=[];
  const take=trackside(circuit,offset,[],()=>true,{structures});
  const car={id:11,x:34,y:0,v:51,h:0};
  const shoot=auto=>take(car,[car],new Vector3(car.x,0,car.y),16/9,1/60,false,auto);
  const manual=shoot(false);
  const pan=shoot(true);
  assert.equal(pan.base,manual.station,"the Director keeps the surveyed section");
  assert.notEqual(pan.station,manual.station);
  car.x++;
  assert.equal(shoot(true).station,pan.station,"a fixed lens does not chase the subject");
  const gantry=new Mesh(new BoxGeometry(4,7,4));
  gantry.position.copy(pan.station).lerp(new Vector3(car.x,0,0),0.25);
  gantry.updateMatrixWorld();
  structures.push(gantry);
  const reserve=shoot(true);
  assert.ok(reserve.cut);
  assert.notEqual(reserve.station,pan.station);
  assert.equal(reserve.base,pan.base);
  assert.equal(shoot(true).station,reserve.station);
  assert.equal(shoot(false).station,manual.station);
  gantry.geometry.dispose();
  gantry.material.dispose();
}

{
  const s=Array.from({length:360},(_,i)=>5*i);
  const circuit={s,spacing:5,wall:22,centerline:s.map(x=>[x,0]),
    heading:s.map(()=>0),curvature:s.map(()=>0)};
  const offset=(line,i,d)=>[line[i][0],d];
  const sample=(operator,x,y,v,hz,auto=true)=>{
    const car={id:5,x,y,v,h:0};
    return operator(car,[car],new Vector3(x,0,-y),16/9,1/hz,false,auto);
  };
  const tower=sample(trackside(circuit,offset,[],()=>true),22,0,51,60);
  // At pickup the lighting post is nowhere near the car. It would
  // cross the shot about 0.9 s later, just before the next station.
  const post=tower.station.clone().lerp(new Vector3(71,0,0),0.61).setY(30);
  for(const rate of [20,30,60]) {
    const operator=trackside(circuit,offset,[],()=>true,{banks:[{pos:post}]});
    const first=sample(operator,22,0,51,rate);
    assert.deepEqual(first.base,tower.base);
    assert.ok(tower.station.z*first.station.z<0,"anticipate the post from the other bank");
    for(let j=1;j<=rate;j++) {
      const f=sample(operator,22+51*j/rate,0,51,rate);
      assert.equal(f.station,first.station,"hold the clear pan");
      assert.ok(!f.cut);
    }
    assert.deepEqual(sample(operator,73,0,51,rate,false).station,tower.base);
  }
  // All nearby sections look through the pit wall. The distant base
  // is behind a stand, but its elevated head sees down the fast lane.
  const route={...circuit,pit:{path:s.map(x=>[x,-36])}};
  const runs=[[[[-30,-22],[74,-22]],false]];
  const obstacles=[75,-25,8,15,145,-14,13,23,350,15,9,14,199,-26,5,9];
  const operator=trackside(route,offset,runs,()=>true,{obstacles});
  const manual=sample(operator,0,-36,22,60,false);
  const pit=sample(operator,0,-36,22,60);
  assert.equal(pit.base,manual.station);
  assert.ok(pit.station.y>15 && pit.station.z>36);
  assert.ok(pit.fov>0 && pit.fov<manual.fov);
  for(let j=1;j<=60;j++) {
    const f=sample(operator,j*22/60,-36,22,60);
    assert.equal(f.station,pit.station);
    assert.ok(!f.cut);
  }
}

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

{
  const offset=(line,i,d)=>[line[i][0],d];
  const car={id:9,x:50,y:0,h:0,v:68};
  const position=new Vector3(50,0,0);
  const shoot=camera=>camera(car,[car],position,16/9,1/60,false,true);
  const operator=trackside(track,offset,[],()=>true);
  const mast=shoot(operator);
  assert.ok(mast.station.y>10 && mast.station.z < -track.wall);
  assert.equal(mast.base.x,50);
  assert.ok(!shoot(operator).cut,"a pan stays on its head");
  const crossing=new Mesh(new BoxGeometry(4,3,4));
  crossing.position.copy(mast.station).lerp(position,0.33);
  crossing.updateMatrixWorld();
  const structures=[crossing];
  const backup=trackside(track,offset,[],()=>true,{structures});
  const view=shoot(backup);
  assert.deepEqual(view.base,mast.base,"a bridge does not change the surveyed station");
  assert.ok(view.station.y<2 && view.station.z>-track.wall,"camera looks under the crossing");
  structures.length=0;
  const follow=shoot(backup);
  assert.equal(follow.station,view.station,"stay with the clear remote until the cut");
  assert.ok(!follow.cut);
  const lamps=[{pos:crossing.position}];
  assert.deepEqual(shoot(trackside(track,offset,[],()=>true,{banks:lamps})).station,view.station);
  const post={pos:crossing.position.clone().setY(18)};
  assert.deepEqual(shoot(trackside(track,offset,[],()=>true,{banks:[post]})).station,view.station,
    "the bank clears the line of sight but its support pole blocks the shot");
  post.pos.z=8;
  assert.deepEqual(shoot(trackside(track,offset,[],()=>true,{banks:[post]})).station,mast.station,
    "a pole behind the car must not trigger a cut");
  const manual=operator(car,[car],position,16/9,1/60,true,false);
  assert.equal(manual.station,manual.base);
  const restored=shoot(operator);
  assert.ok(restored.cut);
  assert.equal(restored.station,mast.station,"returning to the Director must unlock the mast");
  const gallery=trackside(track,offset,[],()=>true,{stands:[{x:50,y:56}]});
  const terrace=shoot(gallery);
  assert.deepEqual(terrace.base,mast.base);
  assert.ok(terrace.station.z>0 && terrace.station.z<track.wall,"inside head faces the grandstand");
  assert.equal(shoot(gallery).station,terrace.station);
  crossing.geometry.dispose();
  crossing.material.dispose();
}

{
  const layout={...track,heading:[0,0]};
  const offset=(line,i,d)=>[line[i][0],d];
  const car={id:7,x:0,y:0,h:Math.PI/2,v:50};
  const shoot=(runs=[],obstacles=[])=>trackside(layout,offset,runs,()=>true,{obstacles})(
    car,[car],new Vector3(),16/9,1/60,false,true);
  const tower=shoot();
  assert.ok(tower.station.z<-70 && tower.station.y>20);
  const reverse=shoot([], [8,41,5,13]);
  assert.ok(reverse.station.z>60,"an obstructed tower can use the opposite direction");
  const remote=shoot([], [8,41,5,13,-12,-32,5,13]);
  assert.deepEqual(remote.base,tower.base);
  assert.ok(remote.station.y<2,"a spectator roof obstructs the outside tower");
  // This pole is outside a helmet-sized view cone but crosses the
  // back end of a side-on car. The opposite tower still sees all of it.
  const broadside={...car,h:0};
  const pole=tower.station.clone().multiplyScalar(0.5).setY(24);
  pole.x+=1.36;
  const protectedView=trackside(layout,offset,[],()=>true,{banks:[{pos:pole}]})(
    broadside,[broadside],new Vector3(),16/9,1/60,false,true);
  assert.deepEqual(protectedView.station,reverse.station,"check wing clearance at a lighting post");
  const fence=y=>[[[[1,y],[6,y]],false]];
  assert.deepEqual(shoot(fence(23)).station,tower.station);
  assert.deepEqual(shoot(fence(17)).station,reverse.station,
    "the helmet clears this fence but the front wing would disappear");
}

{
  // The two roads may meet at either side of the lap seam. A free
  // end can advance only as far as the paved pit apron.
  for(const phase of [0,11,42]) {
    const s=Array.from({length:64},(_,i)=>4*i);
    const k=i=>(i+64-phase)%64;
    const centerline=s.map((_,i)=>[4*((i+phase)%64),0]);
    const edge=centerline.map(([x])=>[x,-22]);
    const track={centerline,s,length:256,wall:22,
      pit:{path:[[70,-26.85],[80,-26.85],[138,-26.85],[150,-26.85]]}};
    const mask=Uint8Array.from(centerline,([x])=>Number(x<36 || x>=184));
    const untouched=mask.slice();
    const absent=joinServiceLane({...track,pit:undefined},edge,mask);
    assert.equal(absent.gates.length,0);
    assert.deepEqual(mask,untouched);
    const {distance,gates}=joinServiceLane(track,edge,mask);
    assert.equal(gates.length,2);
    assert.deepEqual(gates.map(g=>g.x).sort((a,b)=>a-b),[36,184]);
    assert.ok(gates.every(g=>Math.abs(g.y+26.85)<1e-5));
    assert.equal(mask[k(16)],1);
    assert.equal(mask[k(17)],0);
    assert.equal(mask[k(37)],0);
    assert.equal(mask[k(38)],1);
    assert.equal(distance[k(8)],4);
    assert.equal(distance[k(10)],-4);
    assert.equal(distance[k(46)],0);
    assert.equal(distance[k(45)],-4);
    assert.equal(distance[k(47)],4);
    // Only the inner edge fits. Extending here would leave an
    // exposed vertical end in the grass or over another road.
    const path=[[70,-22],[148,-22]];
    const single=untouched.slice();
    assert.equal(joinServiceLane({...track,pit:{path}},edge,single).gates.length,0);
    assert.deepEqual(single,untouched);
  }
}

{
  const s=Array.from({length:72},(_,i)=>4*i), length=s.length*4;
  const curvature=s.map(x=>x<16 || x>length-16 ? .018 : Math.abs(x-140)<16 ? -.018 : 0);
  const uv=new Float32BufferAttribute([
    0,7, length,7, 0,-7, 139,7, 139,-7, -139,7, 72,7,
  ],2);
  const mesh=new BufferGeometry().setAttribute("uv",uv);
  const original=uv.array.slice();
  kerbBanks(mesh,{s,curvature,length});
  assert.deepEqual(uv.array,original);
  const side=mesh.attributes.kerbBank;
  assert.ok(side.array instanceof Int8Array && side.normalized);
  assert.equal(side.getX(0),side.getX(1),"same paint at the timing line");
  assert.ok(side.getX(0)>.89 && side.getX(2)<-.89);
  assert.ok(side.getX(3)<-.89 && side.getX(4)>.89,"reverse the apex in the next turn");
  assert.equal(side.getX(3),side.getX(5),"the shoulder uses negative stations");
  assert.equal(side.getX(6),0);
  const widths=new Set();
  for(let seed=0;seed<16;seed++) {
    const lap=4157.583;
    const {x:cycles,y:ribs}=kerbPitch(lap,seed<<12);
    assert.ok(Math.abs(cycles*lap/2-Math.round(cycles*lap/2))<1e-9,"whole slabs per lap");
    assert.ok(ribs>0 && ribs%2===0);
    const width=.5/cycles;
    assert.ok(width>.8 && width<1.75);
    const tooth=2*width/ribs;
    assert.ok(tooth>.3 && tooth<.46);
    widths.add(width);
  }
  assert.ok(widths.size>=6,"vary block lengths between venues");
}

{
  const s=Array.from({length:190},(_,i)=>4*i);
  const edge=s.map(x=>[x,0]);
  const layout={s,spacing:4,left:edge,right:edge,scenery_seed:32115};
  const gravel=s.map(x=>x>=120 && x<281);
  const pit=([x])=>x>=340 && x<=440;
  for(const side of [-1,1]) {
    const blocks=vergeBlocks(layout,side,gravel,pit);
    assert.ok(blocks.length);
    assert.deepEqual(blocks,vergeBlocks(layout,side,gravel,pit));
    const marked=new Uint8Array(s.length);
    for(const [from,to] of blocks) {
      assert.ok(Math.abs(s[to]-s[from]-45)<=layout.spacing/2);
      for(let i=from;i<=to;i++) assert.ok(!pit(edge[i]) && !gravel[i]);
      marked.fill(1,from,to);
    }
    const shoulder=shoulderMask(layout,side,pit,gravel);
    for(const [i,active] of shoulder.entries()) {
      assert.equal(!!active,!gravel[i] && !pit(edge[i]) && !pit(edge[(i+1)%s.length]),
        "shoulder clears kerbs and both ends of the pit crossing");
    }
    const paved=vergeInfill({...layout,type:"street"},side,gravel,pit,marked);
    assert.ok(paved.includes(1));
    for(const [i,active] of paved.entries()) {
      if(active)assert.ok(!pit(edge[i]) && !pit(edge[(i+1)%s.length]) && !gravel[i] && !marked[i]);
    }
    assert.ok(!vergeInfill({...layout,scenery_seed:0},side,gravel,pit,marked).includes(1));
  }
  for(let t=0;t<CYCLE_SECONDS;t+=31) {
    const cover=dryClouds(t,143123);
    assert.ok(cover>=0 && cover<=0.76);
    assert.equal(dryClouds(t+CYCLE_SECONDS,143123),cover,"same sky on the shared solar clock");
    const sun=sunAt(t), here=venueSun(t,143123),there=venueSun(t,3184621);
    assert.deepEqual(here,venueSun(t+CYCLE_SECONDS,143123));
    assert.deepEqual(sun,venueSun(t,0));
    assert.equal(here.y,sun.y);
    assert.equal(here.lamps,there.lamps);
    assert.ok(Math.abs(Math.hypot(here.x,here.y,here.z)-1)<1e-10);
    assert.ok(Math.hypot(here.x-there.x,here.z-there.z)>.01);
    for(const seed of [0,143123,3184621]) {
      let last=Infinity;
      for(const rain of [0,.1,.25,.5,.8,1]) {
        const light=circuitSun(t,seed,rain);
        const {state,beam,fill,environment}=light;
        assert.deepEqual(light,circuitSun(t+CYCLE_SECONDS,seed,rain));
        assert.equal(state.y,sun.y);
        assert.ok(beam>=0 && beam<=last+1e-7 && fill>0 && environment>0);
        assert.ok(state.open>=0 && state.open<=1-rain);
        if(sun.y<=.10 || rain===1)assert.equal(state.open,0);
        last=beam;
      }
    }
  }
}

// A clear zenith puts more energy in the directional light and less
// in the fill. The wet sky takes over from the disc in heavy rain.
// No daylight weighting should dim the night lighting or the pit lane.
{
  const noon=circuitSun(600,0,0), grey=circuitSun(600,0,1);
  assert.equal(noon.state.open,1);
  assert.ok(noon.beam*noon.state.y>7 && grey.beam<.2);
  assert.ok(noon.fill<grey.fill*.40 && noon.environment<grey.environment*.7);
  moveClouds(noon.state,Math.PI,noon.state.cover);
  const ambient=circuitLight.groundFlux.value.y;
  moveClouds({...noon.state,open:0},Math.PI,noon.state.cover);
  assert.ok(ambient>0 && ambient<.8*circuitLight.groundFlux.value.y);
  const night=circuitSun(0,0,0);
  assert.equal(night.environment,1);
  assert.equal(night.fill,.44);
  assert.equal(night.beam,1.24);
}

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
{
  const wheels=[0,105,90,110].map((rate,i)=>{
    const front=i<2, side=i%2 ? 1 : -1;
    const at=new Vector3(front ? 1.55 : -2.05,.36,side*(front ? .8 : .78));
    const steer=new Object3D(),spin=new Object3D(),hub=new Object3D();
    if(front)steer.position.set(at.x,.19,.675*side);
    spin.position.copy(at).sub(steer.position);
    return {front,steer,spin,hub,at,rate,phase:0.16,film:0,load:1,lift:0,height:0,slip:0};
  });
  const subject={...rig,wheels,angularSpeed:76.25,contact:{value:wheels.map(()=>new Vector4())},
    crossSlope:{value:new Vector4()},wheelState:{value:wheels.map(()=>new Vector4())}};
  updateWear(subject,{v:40,age:5,surf:"gravel"},0.05,0.005);
  const wear=subject.stint.value.clone();
  exposeWheels(subject,40,0.001);
  assert.deepEqual(subject.stint.value,wear,"opening a new shutter cannot advance the stint twice");
  for(const [i,w] of wheels.entries())assert.equal(subject.wheelState.value[i].z,w.rate*0.001);
  assert.ok(Math.abs(subject.sweep.value-76.25*0.001/(2*Math.PI))<1e-8);
  const up=new Vector3(0,1,0);
  for(const turn of [0,-.39,.21,.34,0]) {
    for(const w of wheels) {
      const {steer,hub,spin,front,at}=w;
      const axis=new Vector3(0,.33,-.015*Math.sign(at.z)).normalize();
      w.angle=front ? turn : 0;
      w.lift=turn*.04;
      w.phase+=.45;
      spin.rotation.z=-w.phase;
      const origin=front ? new Vector3(1.55,.19,.675*Math.sign(at.z)) : new Vector3();
      const ref=at.clone().sub(origin).applyAxisAngle(axis,w.angle).add(origin);
      ref.y+=w.lift;
      alignAxle(w,axis);
      const actual=spin.position.clone().applyQuaternion(steer.quaternion).add(steer.position);
      assert.ok(actual.distanceTo(ref)<1e-10,"alignment cannot shift the wheel centre");
      const carrier=at.clone().applyQuaternion(hub.quaternion).add(hub.position);
      assert.ok(carrier.distanceTo(at.clone().addScaledVector(up,w.lift))<1e-10);
      if(!turn) {
        const top=up.clone().applyQuaternion(steer.quaternion);
        assert.ok(top.z*at.z<0 && top.y>.998,"the top of each tyre leans inboard");
      }
    }
    exposeWheels(subject,40,.001);
    wheels.forEach((w,i)=>{
      const {x,y}=subject.wheelState.value[i];
      const road=new Vector3(x,y,subject.crossSlope.value.getComponent(i));
      road.applyQuaternion(w.spin.quaternion).applyQuaternion(w.steer.quaternion);
      assert.ok(road.distanceTo(up)<1e-10,"the loaded contact stays level as the wheel turns");
      const forward=new Vector3(y,-x,0).applyQuaternion(w.spin.quaternion).applyQuaternion(w.steer.quaternion);
      const axle=new Vector3(0,0,1).applyQuaternion(w.steer.quaternion);
      assert.ok(forward.distanceTo(up.clone().cross(axle))<1e-10,
        "the shaded part of the tyre steers with the deflector and stays independent of spin");
    });
  }
}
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
{
  const waiting={gauges:{value:new Vector4()},pedals:{value:new Vector2()},
    body:new Object3D(),sw:new Object3D(),mats:{},lod:1,hideHelmet:true};
  updateDashboard(waiting,{v:60});
  assert.equal(waiting.loadingScreen.visible,true);
  assert.equal(waiting.gauges.value.x,216);
  waiting.hideHelmet=false;
  updateDashboard(waiting,{v:60});
  assert.equal(waiting.loadingScreen.visible,false);
}

// The wheel cap shares a draw with the switches. Check it with a
// driver looking down the inclined steering column and with the lens
// above the cockpit. A second car must not inherit the GP markings.
{
  const marks=[];
  const ctx=new Proxy({
    createLinearGradient:()=>({addColorStop(){}}),
    fillText:t=>marks.push(t),
  },{get:(obj,k)=>obj[k]??(()=>{})});
  globalThis.document={createElement:()=>({getContext:()=>ctx})};
  try {
    const wheel=(wheelBadge,exhibition)=>{
      const m={mats:{},lod:0,lodMeshes:[[]],wheelBadge,exhibition,sw:new Object3D(),
        gauges:{value:new Vector4()},pedals:{value:new Vector2()}};
      updateDashboard(m,{v:60});
      assert.equal(m.fascia.parent,m.sw);
      assert.ok(m.fascia.receiveShadow);
      assert.equal(m.gauges.value.x,216);
      return m.fascia;
    };
    const plain=wheel(false);
    assert.ok(!marks.includes("Santander"));
    const printed=wheel(true);
    assert.equal(marks.filter(t=>t==="Santander").length,1);
    assert.ok(!marks.includes("ORACLE"));
    const other=wheel(false,"Red Bull");
    assert.equal(marks.filter(t=>t==="ORACLE").length,1);
    assert.notEqual(other.material.map,plain.material.map);
    assert.notEqual(other.material.map,printed.material.map);
    assert.equal(wheel(false).material.map,plain.material.map);
    assert.equal(wheel(true).geometry,printed.geometry);
    assert.notEqual(plain.material.map,printed.material.map);
    const {uv,normal}=printed.geometry.attributes;
    let upper=0;
    for(let i=0;i<uv.count;i++) {
      const u=uv.getX(i),v=uv.getY(i);
      assert.ok(u>=0 && u<=1 && v>=0 && v<=1);
      if(u<.098 && normal.getY(i)>.8)upper++;
    }
    assert.ok(upper>=60,"rolled brow faces upwards");
    const eye=new Vector3(-.468,.173,-.03);
    const face=printed.material.side;
    printed.material.side=DoubleSide;
    for(let i=-7;i<=7;i++) {
      const point=new Vector3(.002,.0657,.009*i);
      const ray=new Raycaster(eye,point.clone().sub(eye).normalize(),0,eye.distanceTo(point)-.001);
      assert.equal(ray.intersectObject(printed).length,0,"shift light "+i+" clears the lip");
    }
    printed.material.side=face;
    const camera=new Vector3(-.831,.526,-.07);
    const target=new Vector3(.0274,.0752,.007);
    const ray=new Raycaster(camera,target.sub(camera).normalize(),0,1);
    const cover=ray.intersectObject(printed)[0];
    assert.ok(cover?.uv.x<.098 && cover.face.normal.y>.8,"camera sees the printed cover");
  } finally {
    delete globalThis.document;
  }
}

// Verify the cameras point through their respective pod apertures.
// Both share chassis suspension travel and orientation.
const chassis=new Object3D();
{
  // Both W15s use the same base shape as other teams. A populated pod
  // cache must neither leak a race number nor swap the black/yellow cap.
  const cast=new Raycaster(), point=new Vector3(), corner=new Vector3();
  for(const num of [63,44]) {
    const pod=instrumentPod({num,exhibition:{name:"Mercedes"}});
    const {index,attributes:{position:p,color:c}}=pod.geometry;
    const marked=i=>c.getX(i)>.59 && c.getY(i)>.6 && c.getZ(i)<.1;
    assert.equal(Array.from({length:c.count},(_,j)=>j).some(j=>marked(j) && p.getY(j)>1.05),num===44);
    const seen=[0,0];
    for(let i=0;i<index.count;i+=3) {
      const j=index.getX(i);
      if(p.getX(j)>-1.30 || (num===44 ? !marked(j) : c.getZ(j)<.6))continue;
      point.fromBufferAttribute(p,j);
      point.add(corner.fromBufferAttribute(p,index.getX(i+1)));
      point.add(corner.fromBufferAttribute(p,index.getX(i+2))).multiplyScalar(1/3);
      const side=Math.sign(point.z);
      const ray=corner.set(.02,-.073,-side).normalize();
      cast.set(point.addScaledVector(ray,-2),ray);
      const first=cast.intersectObject(pod,false)[0];
      assert.ok(first && Math.abs(first.distance-2)<.0001,"number must face outward and clear the carbon fin");
      seen[side===1 ? 1 : 0]++;
    }
    assert.ok(seen[0]>20 && seen[0]===seen[1],"both faces must carry the full number");
    assert.notEqual(instrumentPod({num,owner:"Mercedes"}).geometry,pod.geometry);
  }
}
const mount=instrumentPod({num:1});
mount.geometry.computeBoundingBox();
const up=new Vector3();
const front=onCar(chassis,0,false,new Vector3(),up);
const back=onCar(chassis,0,true,new Vector3(),up);
{
  // The two cars share an inlet shape and have different camera caps.
  // Its yellow upper return must clear the actual onboard image.
  const camera=new PerspectiveCamera(front.fov,16/9,.1,430);
  camera.position.copy(front.want);
  camera.lookAt(front.target);
  camera.updateMatrixWorld();
  const point=new Vector3();
  for(const num of [1,11]) {
    const pod=instrumentPod({num,exhibition:{name:"Red Bull"}});
    assert.notEqual(pod.geometry,instrumentPod({num,owner:"Red Bull"}).geometry);
    const {position:p,color:c}=pod.geometry.attributes;
    let lid=false,rim=0;
    for(let i=0;i<p.count;i++) {
      if(c.getX(i)<.6 || c.getZ(i)>.05)continue;
      if(p.getY(i)>1.05 && c.getY(i)>.6)lid=true;
      if(p.getY(i)<.94 || p.getY(i)>1.03 || p.getX(i)<-.4)continue;
      rim++;
      point.fromBufferAttribute(p,i).project(camera);
      assert.ok(point.y< -1 || point.z< -1,"airbox enters the camera's field of view");
    }
    assert.equal(lid,num===11);
    assert.ok(rim>18);
  }
}
assert.ok(mount.geometry.boundingBox.containsPoint(front.want));
assert.ok(mount.geometry.boundingBox.containsPoint(back.want));
assert.ok(front.want.y>1.1 && front.want.y<1.125,"short T-cam above the airbox");
assert.equal(front.want.y,back.want.y);
assert.ok(mount.geometry.boundingBox.max.y<1.16);
const cap=mount.geometry.attributes.color;
assert.ok(Array.from({length:cap.count},(_,i)=>i).some(i=>
  cap.getX(i)>0.6 && cap.getY(i)>0.6 && cap.getZ(i)<0.1),"retain car one’s yellow identifier");
{
  const marked=num=>instrumentPod({num,exhibition:{name:"McLaren"}}).geometry.attributes.color;
  const a=marked(4),b=marked(81);
  const lit=(c,i)=>c.getX(i)>.6 && c.getY(i)>.6 && c.getZ(i)<.1;
  assert.ok(Array.from({length:a.count},(_,i)=>i).some(i=>lit(a,i) && !lit(b,i)));
  assert.equal(a.count,b.count);
}
assert.ok(front.target.x>front.want.x && back.target.x<back.want.x);
assert.ok(front.want.x>back.want.x);
assert.ok(front.fov>47.9 && front.fov<48.3);
assert.ok(Math.abs(back.fov-56)<1e-6);
const horizon=0.5+(front.target.y-front.want.y)/(40*Math.tan(front.fov*Math.PI/360));
assert.ok(horizon>0.14 && horizon<0.17,"the forward barrel covers the cockpit and the approach");
const forwardLens=new PerspectiveCamera(front.fov,16/9,0.1,200);
forwardLens.position.copy(front.want);
forwardLens.lookAt(front.target);
forwardLens.updateMatrixWorld();
// Both antenna tips clear the top of the hoop. Inspect the actual
// hardware so a change of camera mount or body scale cannot bury one.
{
  const wires=mount.getObjectByName("Radio aerials");
  const other=instrumentPod({num:1}).getObjectByName("Radio aerials");
  assert.notEqual(wires,other,"the two cars have independent visibility");
  assert.equal(wires.geometry,other.geometry);
  assert.equal(wires.material.transparent,true);
  assert.equal(wires.material.depthWrite,true);
  const terminals=new Set(), {position:p,uv}=wires.geometry.attributes;
  assert.equal(p.count,8);
  assert.equal(wires.geometry.index.count,12);
  for(let i=0;i<p.count;i+=2) {
    assert.equal(uv.getX(i),-1);
    assert.equal(uv.getX(i+1),1);
    assert.equal(uv.getY(i),uv.getY(i+1));
    assert.ok(new Vector3().fromBufferAttribute(p,i).equals(new Vector3().fromBufferAttribute(p,i+1)));
  }
  for(let i=0;i<p.count;i++) {
    const point=new Vector3().fromBufferAttribute(p,i);
    if(point.x<.8 || point.y<.91)continue;
    // The quad ends at the top of the 23 mm sleeve. Project the centre
    // of that terminal, as with the former cylindrical cap.
    assert.equal(uv.getY(i),0);
    point.y-=.0115;
    const side=Math.sign(point.z);
    point.project(forwardLens);
    if(point.y>.29 && point.y<.45 && Math.abs(point.x)<.13)terminals.add(side);
  }
  assert.equal(terminals.size,2);
  // The extra nose loop shares the aerial draw and pixel footprint.
  // Its endpoints have to meet the narrow shell at both levels of detail.
  const ferrari=instrumentPod({num:55,exhibition:{name:"Ferrari"}}).getObjectByName("Radio aerials");
  const {position,normal,uv:ink}=ferrari.geometry.attributes;
  assert.equal(position.count,normal.count);
  assert.equal(position.count,ink.count);
  const foot=new Vector3().fromBufferAttribute(position,p.count);
  const last=new Vector3().fromBufferAttribute(position,position.count-1);
  assert.ok(Math.abs(foot.x-1.596)<1e-6 && Math.abs(foot.y-.566)<.0005);
  assert.ok(Math.abs(last.z-foot.z-.044)<1e-6 && last.y===foot.y);
  for(let i=p.count;i<position.count;i++) {
    assert.ok(ink.getY(i)<0);
    assert.ok(Math.abs(new Vector3().fromBufferAttribute(normal,i).length()-1)<1e-6);
    assert.ok(position.getY(i)<.68);
  }
}
assert.ok(front.want.z<=-0.06 && Math.abs(back.want.z)<1e-6);
assert.ok(Math.abs(front.want.z)+0.036<0.157,"the front barrel stays inside the cap");
assert.ok(Math.abs(front.want.clone().lerp(front.target,1.60/20).z)<1e-6);
const highSight=onCar(chassis,0,false,new Vector3(),up,16/9,"AlphaTauri");
assert.deepEqual(onCar(chassis,0,true,new Vector3(),up,16/9,"AlphaTauri"),back);
assert.deepEqual(onCar(chassis,0,false,new Vector3(),up,16/9,"Ferrari"),front);
assert.ok(highSight.want.equals(front.want) && highSight.fov>front.fov);
const highLens=new PerspectiveCamera(highSight.fov,16/9,.1,200);
highLens.position.copy(highSight.want);
highLens.lookAt(highSight.target);
highLens.updateMatrixWorld();
const bridge=new Vector3(.449,.938,0).project(highLens);
assert.ok(bridge.x>.04 && bridge.x<.17 && Math.abs(bridge.y)<.05);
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
for(const front of [true,false]) {
  const profile=wheelFairing(front);
  assert.equal(profile,wheelFairing(front));
  const mesh=new Mesh(profile);
  const width=front ? .153 : .203;
  mesh.position.z=front ? .159 : .205;
  mesh.updateMatrixWorld(true);
  const inside=r=>new Raycaster(new Vector3(r,0,-.40),new Vector3(0,0,1),0,.35)
    .intersectObject(mesh);
  for(const radius of [.08,.123,.165,.203]) {
    const hit=inside(radius)[0];
    assert.ok(hit && hit.point.z<-.1 && hit.point.z>-width,"drum screens the hot rotor inside the rim");
    assert.ok(hit.face.normal.z<0,"inner skin faces the suspension");
  }
  assert.equal(inside(.216).length,0,"cooling gap before the rim bore");
  const crown=r=>new Raycaster(new Vector3(r,0,.4),new Vector3(0,0,-1),0,.35)
    .intersectObject(mesh)[0].point.z-mesh.position.z;
  const crest=crown(.154);
  assert.ok(crest>crown(.009) && crown(.009)>crown(.048)+.008,"the lock clears the bearing and sits behind the dish");
  assert.ok(crest>crown(.07)+.034,"a recessed centre gives the inner ring a curved return");
  assert.ok(crest>crown(.093)+.005,"the annulus curves up from the recessed centre");
  assert.ok(crest>crown(.18)+.004 && crown(.18)>crown(.192)+.012,
    "the fairing rolls over its outer edge before the outlet");
  mesh.material.dispose();
}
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
  // The baked rack is already separate from both wishbones. Fitting
  // either rig keeps the original mounting heights on the upright.
  const design=bodyDesign({owner:"Test"});
  const fit=src=>fitSurface(src,"Rig fittings",design,1).next().value;
  const part=points=>{
    const g=new BufferGeometry();
    g.setAttribute("position",new Float32BufferAttribute(points.flat(),3));
    g.setAttribute("normal",new Float32BufferAttribute(points.flatMap(()=>[0,1,0]),3));
    return g;
  };
  const rear=[1.245,.451,.204],rack=[1.685,.421,.656],lower=[1.555,.245,.650];
  const tub=part([rear,[1.02,.564,.2],[1.25,.55,.26]]);
  assert.equal(fit(tub),bodyGeometry(tub,design));
  const src=part([rear,rack,lower]);
  const plain=bodyGeometry(src,design).attributes.position;
  const linked=fit(src).attributes.position;
  assert.deepEqual(linked.array,plain.array);
  assert.ok(Math.abs(linked.getY(1)-.421)<1e-6);
  assert.ok(Math.abs(linked.getY(2)-.245)<1e-6);
  assert.deepEqual(src.attributes.position.array,new Float32Array([...rear,...rack,...lower]));
  assert.equal(fit(src).attributes.position,linked);
}
{
  // Small strip from each side of the carbon strut with a nearby
  // triangle on the chassis sharing the same inboard mounting area.
  const rods=new BufferGeometry();
  const side=[1.48,.43,.19,1.485,.432,.192,1.535,.207,.702,1.54,.21,.7];
  const points=side.map((v,i)=>i%3===2 ? -v : v).concat(side,[1.48,.43,.19,1.4,.42,.19,1.44,.3,.19]);
  rods.setAttribute("position",new Float32BufferAttribute(points,3));
  rods.setAttribute("normal",new Float32BufferAttribute(Array(11).fill([0,1,0]).flat(),3));
  rods.setIndex([0,1,2,2,1,3,4,5,6,6,5,7,8,9,10]);
  const design=bodyDesign({owner:"Test"});
  const fit=(pull,lod=0)=>fitSurface(rods,lod ? "Rig fittings" : "NOVA_carbon",design,lod,pull).next().value;
  const push=fit(false);
  const pull=fit(true);
  const p=pull.attributes.position, n=pull.attributes.normal;
  assert.equal(fit(true,1),pull);
  assert.equal(fit(false),push);
  assert.equal(pull.index,rods.index);
  assert.ok(push.attributes.position.getY(2)<.22);
  assert.ok(p.getY(2)>.49 && p.getY(0)<.27);
  assert.equal(p.getY(6),p.getY(2));
  assert.equal(p.getZ(6),-p.getZ(2));
  assert.ok(n.getZ(6)<-.75 && n.getZ(2)>.75);
  assert.ok(Math.abs(Math.hypot(n.getY(6),n.getZ(6))-1)<1e-6);
  assert.equal(p.getY(8),push.attributes.position.getY(8));
  assert.deepEqual(rods.attributes.position.array,new Float32Array(points));

  const [left,right]=pull.morphAttributes.position;
  assert.equal(left.getY(0),0);
  assert.equal(left.getY(6),0);
  assert.equal(right.getY(2),0);
  assert.ok(Math.abs(left.getY(2)-.04)<1e-6);
  const links=new Mesh(pull),wing={morphTargetInfluences:[0]}, nose={morphTargetInfluences:[0,0,0]};
  const body=new Object3D();
  const wheels=[-1,1].map(side=>({at:new Vector3(1.55,.36,side*.8),hub:new Object3D()}));
  const car={body,wheels,load:{value:new Vector3(.7,0,0)},fittings:[nose],lod:0,lodMeshes:[[wing,links,{}]]};
  wheels[0].hub.position.y=.02;
  body.position.y=.005;
  articulateFront(car);
  const weights=links.morphTargetInfluences;
  assert.deepEqual(wing.morphTargetInfluences,[.7]);
  assert.deepEqual(nose.morphTargetInfluences,[.7,...weights]);
  assert.ok(Math.abs(weights[0]*left.getY(2)-.015)<1e-6);
  assert.ok(Math.abs(weights[1]*right.getY(6)+.005)<1e-6);
  body.rotation.set(.01,0,-.005);
  articulateFront(car);
  for(let i=0;i<2;i++) {
    const joint=body.position.y+1.55*Math.sin(-.005)-(2*i-1)*.6675*Math.sin(.01);
    assert.ok(Math.abs(.04*weights[i]+joint-wheels[i].hub.position.y)<1e-6);
  }
}
{
  // The two elements share a station in plan. Their 24 mm slot already
  // exists in the exported mesh. Preserve it as the two surfaces flex.
  const wing=new BufferGeometry();
  wing.setAttribute("position",new Float32BufferAttribute([2.77,0.09,0.73,2.51,0.11,0.73,2.58,0.09,0.8,
    2.51,0.134,0.73,2.34,0.164,0.73,2.4,0.12,0.8],3));
  wing.setAttribute("normal",new Float32BufferAttribute(Array(6).fill([0,1,0]).flat(),3));
  wing.setIndex([0,1,2,3,4,5]);
  const result=fitSurface(wing,"LIVW_F1_Carbon",bodyDesign({owner:"Test"}),0).next();
  assert.ok(result.done);
  const g=result.value;
  assert.ok(g.attributes.position.getY(3)>g.attributes.position.getY(1)+0.008);
  const neutral=bodyGeometry(wing,bodyDesign({owner:"Test"}));
  assert.deepEqual(g.attributes.position.array,neutral.attributes.position.array,
    "applying the print does not open a second slot");
  assert.ok(Math.abs(wing.attributes.position.getY(3)-wing.attributes.position.getY(1)-.024)<1e-6);
  assert.ok(g.attributes.wingPrint.getX(1)*180>411,"front element samples its own print strip");
  assert.ok(g.attributes.wingPrint.getX(3)*180<411,"the next element overlaps it only in plan");
  assert.equal(wing.attributes.wingPrint,undefined,"stock geometry is unchanged");
  assert.equal(g.morphTargetsRelative,true);
  assert.equal(g.morphAttributes.position[0].getY(3),g.morphAttributes.position[0].getY(1));
  assert.equal(wing.morphAttributes.position,undefined);
}
{
  const panel=new BufferGeometry().setIndex([0,1,2]);
  panel.setAttribute("position",new Float32BufferAttribute([
    2.264,.260,.28, 2.264,.228,-.28, 2.264,.288,.02,
    2.37,.18,.26, 2.37,.15,-.26, 2.51,.098,.25
  ],3));
  const printed=wingRoots(panel), chart=printed.attributes.rootPrint;
  assert.equal(wingRoots(panel),printed);
  assert.equal(panel.attributes.rootPrint,undefined);
  assert.equal(printed.attributes.position,panel.attributes.position);
  assert.equal(chart.getY(2),0,"preserve the centre of the nose");
  for(const [i,start] of [[0,341],[1,365],[3,365],[4,389],[5,412]]) {
    assert.equal(chart.getY(i),1);
    const station=chart.getX(i)*3*180;
    assert.ok(station>=start-.01 && station<=start+(start===412?39:22)+.01,
      "the wing root shares the print strip of its matching outboard foil");
  }
}
assert.equal(designs.size,4);
{
  // Exhibition garages keep a common shape through changes in the
  // underlying start list. The far mesh stores a closed, static flap.
  const exhibition={name:"Ferrari"};
  assert.equal(bodyDesign({owner:"A",exhibition}),bodyDesign({owner:"B",exhibition}));
  assert.notEqual(bodyDesign({owner:"A",exhibition}),bodyDesign({owner:"Ferrari"}));
  assert.equal(bodyDesign({owner:"A",exhibition:{name:"McLaren"}}),bodyDesign({owner:"McLaren"}));
  const frame=new BufferGeometry();
  const pivot=new Vector3(rearPin.x,rearPin.y,0);
  const stations=[[-3.089,1.034,0],[-2.873,.946,.47],[-2.851,.959,.47],
    [-2.851,.959,-.47],[-3.041,.634,.55],[-2.82,.48,.25],[pivot.x,pivot.y,rearPin.span]];
  frame.setAttribute("position",new Float32BufferAttribute(stations.flat(),3));
  frame.setAttribute("normal",new Float32BufferAttribute(stations.flatMap(()=>[0,1,0]),3));
  const hinged=frame.clone().translate(-pivot.x,-pivot.y,0);
  const tips=new Set();
  for(const d of designs){
    const full=bodyGeometry(frame,d).attributes;
    const task=fitBody(hinged,d,pivot).next();
    assert.ok(task.done);
    const local=task.value.attributes;
    const y=i=>full.position.getY(i);
    for(let j=0;j<stations.length;j++){
      const a=new Vector3().fromBufferAttribute(full.position,j);
      const b=new Vector3().fromBufferAttribute(local.position,j).add(pivot);
      assert.ok(a.distanceTo(b)<1e-6,"the two coordinate frames agree");
      assert.ok(Math.abs(new Vector3().fromBufferAttribute(full.normal,j).length()-1)<1e-6);
    }
    assert.ok(Math.abs(y(2)-y(1)-.013)<1e-6,"the slot stays open");
    assert.equal(y(2),y(3));
    assert.equal(y(0),frame.attributes.position.getY(0));
    assert.equal(y(5),frame.attributes.position.getY(5));
    assert.ok(y(4)>.61 && y(4)<.634);
    assert.ok(full.position.getZ(4)<.50,"endplate foot tapers in toward the beam wing");
    assert.equal(full.position.getZ(2),-full.position.getZ(3));
    const drop=d.rearDrop*rearBend(rearPin.span);
    const pin=new Vector3().fromBufferAttribute(local.position,6);
    pin.y+=drop;
    assert.ok(Math.hypot(pin.x,pin.y)<1e-6,"flap rotates about the endplate bearings");
    tips.add(y(2));
  }
  assert.equal(tips.size,designs.size);
}
{
  // A streamed close-up stays private between slices. Another car with
  // the same design may finish it while the original is off screen.
  const panel=new BufferGeometry();
  panel.setAttribute("position",new Float32BufferAttribute(new Float32Array(3*9500).fill(0.44),3));
  panel.setAttribute("normal",new Float32BufferAttribute(new Float32Array(3*9500).fill(0.57),3));
  const team=bodyDesign({owner:"Test"});
  const streamed=fitSurface(panel,"F1_Livery",team,0);
  assert.equal(streamed.next().done,false);
  assert.equal(streamed.next().done,false);
  const fitted=bodyGeometry(panel,team);
  const end=streamed.next();
  assert.ok(end.done);
  assert.equal(end.value,fitted);
  assert.equal(fitSurface(panel,"F1_Livery",team,0).next().value,fitted);
}
assert.equal(bodyDesign({owner:"Team",num:1}),bodyDesign({name:"team#2",num:2}));
// The fairings move with the existing pivots, without intersecting a
// hot tyre or the steering rim. Check both windings using the normals.
for(const side of [-1,1]) {
  const {position:p,normal:n,uv}=wheelBrow(side).attributes;
  let covered=0, underside=0, lip=0;
  for(let i=0;i<p.count;i++) {
    const z=side*p.getZ(i),radius=Math.hypot(p.getX(i),p.getY(i)-0.17);
    if(z>=0.125-0.153)assert.ok(radius>0.371);
    assert.ok(uv.getX(i)>0 && uv.getX(i)<1 && uv.getY(i)>0 && uv.getY(i)<1);
    if(z>0.04 && n.getY(i)>0.9 && p.getY(i)>0.554)covered++;
    if(p.getX(i)>.035 && n.getY(i)>.7 && uv.getY(i)*256>19 && uv.getY(i)*256<29)lip++;
    if(n.getY(i)<-.7 && z>-.02 && radius>.38) {
      assert.ok(uv.getY(i)*256<30,"the printed badge stays on the top skin");
      underside++;
    }
  }
  assert.ok(covered>4,"the upper fairing covers the inboard shoulder");
  assert.ok(underside>4);
  assert.ok(lip>4,"the pinstripe wraps over the advancing lip");
  for(const part of [cowling,mirrorVane,cockpitPad]) {
    const {position,normal,uv}=part(side).attributes;
    let upper=0,inner=0;
    for(let i=0;i<position.count;i++) {
      assert.ok(position.getZ(i)*side>.18,"the driver's arms clear the return");
      if(normal.getZ(i)*side<-.85)inner++;
      if(normal.getY(i)<.86)continue;
      upper++;
      if(part===cockpitPad)continue;
      const u=uv.getX(i)*768,v=uv.getY(i)*256;
      assert.ok(u>512 && u<768,"the print stays clear of the brow and mirror");
      assert.ok(part===mirrorVane ? v>156 && v<250 : v>0 && v<150);
    }
    if(part===cockpitPad)assert.ok(inner>38,"foam faces the driver");
    else assert.ok(upper>32,"both printed faces are lit from above");
  }
}
{
  const rim=cockpitRim();
  const {position:p,normal:n}=rim.attributes;
  let top=0;
  for(let i=0;i<p.count;i++) {
    if(Math.abs(p.getZ(i))<0.19)assert.ok(p.getX(i)>0.488);
    if(n.getY(i)>0.9 && p.getY(i)>0.688)top++;
  }
  assert.ok(top>40);
}
// The two upper triangles share a curved diagonal. A third, inward
// facing triangle belongs to the liner and retains its original shape.
{
  const source=new BufferGeometry();
  const points=[-.12,.874,-.019, -.12,.874,.019, -.056,.876,-.019, -.056,.876,.019,
    -.09,.873,0, -.1,.872,0, -.09,.872,.01];
  source.setAttribute("position",new Float32BufferAttribute(points,3));
  source.setAttribute("normal",new Float32BufferAttribute(points.map((_,i)=>i%3===1 ? (i<12 ? 1 : -1) : 0),3));
  source.setAttribute("skyAccess",new Uint8BufferAttribute([100,125,155,250,50,34,48],1,true));
  source.setIndex([0,1,2, 2,1,3, 4,5,6]);
  const g=helmetVents(source),{position,normal,skyAccess}=g.attributes;
  assert.equal(new Set(g.index.array.slice(0,24)).size,9,"only five shared midpoints");
  assert.deepEqual([...g.index.array.slice(24,27)],[4,5,6]);
  assert.equal(position.getY(4),source.attributes.position.getY(4));
  assert.equal(skyAccess.array[8],140);
  assert.ok(position.getY(8)>.880 && position.getY(8)<.881);
  assert.ok(normal.getZ(0)<0 && normal.getZ(1)>0);
  assert.equal(source.attributes.position.count,7);
}
// The visor, shell and printed strip share the head pivot. Moving the
// car must also move the cockpit reflected in both curved surfaces.
for(const local of [false,true]) {
  const probe=local ? {trackStation:{value:new Vector4()}} : null;
  const primary=new Color(0x173196), print={value:null};
  const trim=local ? {shell:0xac131b,split:true,visor:0xa186ba} : null;
  const m={body:new Object3D(),parts:{},probe,stint:{value:new Vector4()},
    mats:{helmet:new MeshPhysicalMaterial(),pal:{primary}}};
  seatDriver(m,trim,print,0);
  assert.equal(m.parts.head.parent,m.head);
  assert.equal(m.head.parent,m.body);
  assert.equal(m.mats.shield.color.getHex(),trim?.visor ?? 0xff983e);
  for(const name of ["helmet","shield","brow"]) {
    const shader={uniforms:{},vertexShader:"#include <begin_vertex>",
      fragmentShader:"#include <color_fragment>\n#include <lights_fragment_end>"};
    m.mats[name].onBeforeCompile(shader);
    if(name==="brow") {
      assert.equal(shader.uniforms.browLogo,print);
      assert.equal(m.mats.brow.color.getHex(),trim ? 0xdc1421 : 0x11151c);
    } else {
      assert.equal(shader.uniforms.bodyFrame?.value,local ? m.body.matrixWorld : undefined);
      assert.equal(shader.uniforms.trackStation,probe?.trackStation);
      assert.equal(shader.uniforms.tubPaint?.value,local ? primary : undefined);
      assert.equal(shader.fragmentShader.includes("localRadiance("),local);
      assert.match(shader.fragmentShader,/headReflection\(vViewPosition,/);
    }
    m.mats[name].dispose();
  }
}
{
  const state=Object.freeze({str:.23,brk:.85});
  const pose=fps=>{
    const m={lod:0,turn:.9,yaw:1,braking:1,head:new Object3D()};
    for(let i=0;i<fps;i++)driverPose(m,state,1/fps);
    return m;
  };
  const a=pose(20),b=pose(60);
  assert.ok(a.head.position.distanceTo(b.head.position)<1e-8);
  assert.ok(a.head.quaternion.angleTo(b.head.quaternion)<1e-6);
  assert.ok(a.head.rotation.y>0 && a.head.rotation.z<0);
  assert.ok(a.head.position.z>0 && a.head.position.z<=.018);
  a.turn=a.braking=a.yaw=0;
  for(let i=0;i<30;i++)driverPose(a,{},1/30);
  assert.ok(a.head.position.length()<.0001 && a.head.rotation.y<.001);
}
for(const baked of [true,false]) {
  const shell=new BoxGeometry(.2,.1,.12);
  const count=shell.attributes.position.count;
  if(baked)shell.setAttribute("skyAccess",new Uint8BufferAttribute(new Uint8Array(count).fill(208),1,true));
  const fitted=helmetVents(shell);
  assert.equal(helmetVents(shell),fitted);
  assert.equal(shell.attributes.position.count,count);
  const {position,normal,skyAccess}=fitted.attributes;
  assert.ok(position.count>count && normal.count===position.count);
  assert.equal(skyAccess?.count,baked ? position.count : undefined);
  for(let i=count;i<position.count;i++) {
    assert.ok(position.getY(i)>.77 && position.getY(i)<.89);
    assert.ok(Math.abs(position.getZ(i))<.07);
    assert.ok(normal.getY(i)>=-1 && normal.getY(i)<=1);
  }
}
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
    const {position,surface}=g.attributes;
    assert.ok(p.castShadow && p.receiveShadow);
    assert.equal(surface.count,position.count);
    assert.equal(surface.itemSize,4);
    assert.equal(surface.normalized,true);
    let alloy=0,matte=0,feet=0,brow=0;
    for(let i=0;i<position.count;i++) {
      if(surface.getY(i)>.75) alloy++;
      if(surface.getZ(i)>.5) {
        assert.ok(surface.getX(i)>.50 && surface.getY(i)<.05);
        brow++;
      }
      if(surface.getY(i)<.05 && surface.getX(i)>.55) matte++;
      const span=Math.abs(position.getZ(i));
      // Outside this section the endplate's sacrificial strip curls
      // ahead of the foil. Each design pulls that strip in differently.
      if(span>.755 && span<.93 && position.getX(i)>2.59 && position.getY(i)<.13) {
        assert.ok(position.getX(i)<2.75,"rolled foot stays behind the leading edge");
        feet++;
      }
    }
    assert.ok(alloy && matte);
    assert.equal(brow,p===parts[0] ? 0 : wheelBrow(1).attributes.position.count);
    if(p===parts[0]) {
      assert.ok(feet>=32);
      // Probe just inside each side of the two outer slots. These are
      // sections of the unloaded blades, before applying team camber.
      const probes=[];
      for(const side of [-1,1])for(const [s,x,low,high] of [
        [.65,2.359,.184,.201],[.65,2.254,.270,.284],
        [.836,2.349,.181,.198],[.836,2.244,.255,.269],
      ]) {
        probes.push(x+.005,low,s*side,x-.004,high,s*side);
      }
      const sample=new BufferGeometry();
      sample.setAttribute("position",new Float32BufferAttribute(probes,3));
      sample.setAttribute("normal",new Float32BufferAttribute(probes.map((_,i)=>+(i%3===1)),3));
      const points=bodyGeometry(sample,design).attributes.position;
      for(let j=0;j<points.count;j++) {
        const from=new Vector3().fromBufferAttribute(points,j);
        from.z+=.012;
        const ray=new Raycaster(from,new Vector3(0,0,-1),0,.024);
        assert.ok(ray.intersectObject(p).length,"spacer reaches both flaps at station "+j);
      }
    }
    assert.ok(g.attributes.position.array.every(Number.isFinite));
    assert.ok(g.attributes.normal.array.every(Number.isFinite));
    g.computeBoundingBox();
    assert.ok(g.boundingBox.min.y>0.025);
  }
  return parts;
}
const glass=new BufferGeometry();
glass.setAttribute("position",new Float32BufferAttribute([0.438,0.754,-0.55,0.438,0.754,0.55],3));
glass.setAttribute("normal",new Float32BufferAttribute([-1,0,0,-1,0,0],3));
// Opposed normals at the tub joint, the front return, and two points
// which must stay on the original wing and lower skin.
{
  const tub=new BufferGeometry();
  tub.setAttribute("position",new Float32BufferAttribute([
    1.047,.611,.172, 1.050,.611,.172, 1.053,.569,-.229,
    2.174,.359,0, 2.174,.349,.23, 1.05,.485,.1
  ],3));
  tub.setAttribute("normal",new Float32BufferAttribute([
    -.53,.81,.25, .84,.52,.17, .74,.66,-.12,
    -.71,.71,0, -.7,.7,0, 0,-1,0
  ],3));
  tub.setAttribute("skyAccess",new Uint8BufferAttribute([14,201,139,75,198,0],1,true));
  const shell=noseCrown(tub), {position,normal,skyAccess}=shell.attributes;
  assert.equal(noseCrown(tub),shell);
  assert.ok(tub.attributes.normal.getX(0)<0 && normal.getX(0)>0);
  assert.ok(new Vector3().fromBufferAttribute(normal,0).dot(new Vector3().fromBufferAttribute(normal,1))>.999);
  assert.ok(normal.getZ(2)<-.6 && skyAccess.getX(0)>.8);
  assert.equal(tub.attributes.skyAccess.array[0],14);
  assert.ok(position.getY(3)>.337 && position.getY(3)<.34 && tub.attributes.position.getY(3)>.358);
  for(const name of ["normal","position","skyAccess"]) {
    const a=shell.attributes[name], b=tub.attributes[name];
    assert.deepEqual(a.array.slice(4*a.itemSize),b.array.slice(4*b.itemSize));
  }
  const bridge=new BufferGeometry();
  const spine=[[1.91,.407],[1.98,.39],[2,.384],[2.044,.375],[2.08,.365],
    [2.15,.345],[2.174,.359],[2.20,.338],[2.23,.322],[2.26,.313]];
  bridge.setAttribute("position",new Float32BufferAttribute(spine.flatMap(([x,y])=>[x,y,0]),3));
  bridge.setAttribute("normal",new Float32BufferAttribute(spine.flatMap(()=>[.25,.968,0]),3));
  for(const d of designs) {
    const attr=bodyGeometry(shell,d).attributes.normal;
    for(let i=0;i<4;i++)assert.ok(Math.abs(new Vector3().fromBufferAttribute(attr,i).length()-1)<1e-6);
    const p=bodyGeometry(noseCrown(bridge),d).attributes.position;
    for(let i=1;i<p.count;i++)assert.ok(p.getY(i)<p.getY(i-1),"no ridge over the inboard wing at "+p.getX(i));
  }
}
{
  // Sample the NOVA outer skin from the lower strip to the crest.
  // Each flap and its spacers must follow the same monotone section.
  const edge=new BufferGeometry();
  const points=Array.from({length:29},(_,i)=>[2.354,.035+.01*i,.975]);
  edge.setAttribute("position",new Float32BufferAttribute(points.flat(),3));
  edge.setAttribute("normal",new Float32BufferAttribute(points.flatMap(()=>[0,0,1]),3));
  for(const design of designs) {
    const {position:p}=bodyGeometry(edge,design).attributes;
    assert.ok(p.getY(0)>.04 && p.getY(0)<.06);
    assert.ok(p.getY(p.count-1)>.32 && p.getY(p.count-1)<.35);
    for(let i=1;i<p.count;i++) {
      assert.ok(p.getY(i)>p.getY(i-1));
      assert.ok(p.getZ(i)>.96 && p.getZ(i)<.99);
    }
  }
}
const noses = new Set();
{
  // Sections through the crash structure, the fixed flap and the
  // outboard end of a suspension arm. The inner cheek must carry the
  // wing root smoothly through the split between the two materials.
  const panel=new BufferGeometry();
  const rows=[[2.44,.24],[2.68,.17],[2.22,.31]];
  const points=rows.flatMap(([x,y])=>Array.from({length:101},(_,i)=>[x,y,(i-50)/100]));
  points.push([1.625,.315,.759]);
  panel.setAttribute("position",new Float32BufferAttribute(points.flat(),3));
  panel.setAttribute("normal",new Float32BufferAttribute(points.flatMap(()=>[0,1,0]),3));
  for(const design of designs) {
    const {position}=bodyGeometry(panel,design).attributes;
    for(let j=0;j<rows.length;j++) {
      const z=i=>position.getZ(101*j+50+i);
      for(let i=1;i<=50;i++) {
        assert.ok(z(i)>z(i-1)+.004,"the wing skin must stay ordered");
        assert.ok(Math.abs(z(i)+z(-i))<1e-7,"centred on the nose");
      }
      if(j===0)assert.ok(2*z(10)>.244 && 2*z(10)<.301);
      if(j===1)assert.ok(2*z(6)>.19 && 2*z(6)<.24);
    }
    assert.equal(position.getZ(points.length-1),panel.attributes.position.getZ(points.length-1));
  }
}
// Stations sampled along the NOVA mould, from the centre insert to
// either side of the driver's head. Measure the fitted part through
// the actual forward lens. The mirror test below checks the outer edge.
const arch=new BufferGeometry();
const stations=[[.449,.938,.002],[.195,.905,.256],[-.043,.914,.287],[-.070,.855,.311]];
const rails=stations.flatMap(([x,y,z])=>[x,y,-z,x,y,z]);
arch.setAttribute("position",new Float32BufferAttribute(rails,3));
arch.setAttribute("normal",new Float32BufferAttribute(rails.map((_,i)=>Number(i%3===1)),3));
// A cut between teammates can select the new driver before releasing
// the previous one. Both share the same material and shadow program.
{
  const context=new Proxy({}, {get:()=>()=>{}});
  globalThis.document={createElement:()=>({getContext:()=>context})};
  try {
    const mat=fairingMaterial(null), field=mat.map;
    const uniforms={};
    mat.onBeforeCompile({uniforms,vertexShader:"",fragmentShader:""});
    assert.equal(uniforms.capHeight.value,.778+mirrorLift);
    const first={}, second={};
    mat.printDetail(first,true);
    const close=mat.map;
    assert.equal(close.image.width,2*field.image.width);
    assert.equal(close.image.height,2*field.image.height);
    let disposed=0;
    close.addEventListener("dispose",()=>disposed++);
    mat.printDetail(second,true);
    mat.printDetail(first,false);
    assert.equal(mat.map,close);
    assert.equal(disposed,0);
    mat.printDetail(second,false);
    assert.equal(mat.map,field);
    assert.equal(disposed,1);
  } finally {
    delete globalThis.document;
  }
}
// The first car can finish building before the optional visibility file arrives.
{
  const ready=aeroRig([...designs][0]);
  const bytes=Uint8Array.from(readFileSync(new URL("./car_nova_fittings.bin",import.meta.url)));
  assert.throws(()=>applyFittingLight(bytes.buffer.slice(0,-1)),/Invalid fitting/);
  assert.throws(()=>applyFittingLight(new Uint8Array([...bytes,0]).buffer),/Trailing fitting/);
  for(const part of ready) {
    const {surface}=part.geometry.attributes;
    for(let i=0;i<surface.count;i++)assert.equal(surface.getW(i),1);
  }
  applyFittingLight(bytes.buffer);
  for(const part of ready)assert.ok(part.geometry.attributes.surface.version>0);
}
const openShell=bodyDesign({exhibition:{name:"AlphaTauri"}});
assert.equal(openShell.shortMirrors,true);
assert.ok(!designs.has(openShell) && designs.has(bodyDesign({owner:"AlphaTauri"})));
const blade=bodyDesign({exhibition:{name:"Ferrari"}});
assert.ok(!designs.has(blade) && designs.has(bodyDesign({owner:"Ferrari"})));
assert.ok(blade.spoonWing && !bodyDesign({owner:"Ferrari"}).spoonWing);
// A cross section through the two fixed flaps and their extension
// onto the adjustable stack. Preserve vertical order across the joint.
for(const span of [.11,.152,.21,.279,.281,.36,.54,.76]) {
  for(const [x,lo,hi] of [[2.26,.24,.27],[2.364,.161,.184],[2.504,.102,.122]]) {
    const bottom=fitPoint(blade,x,lo,span),top=fitPoint(blade,x,hi,span);
    assert.ok(top.y-bottom.y>.006,"slot remains open");
    const mirror=fitPoint(blade,x,hi,-span);
    assert.ok(Math.abs(top.z+mirror.z)<1e-6 && top.y===mirror.y);
  }
}
// The low crown belongs only to the SF-24. Leave the pads and the
// narrow foot of the centre post where they meet the existing tub.
const fullCrown={...blade,narrowIntake:false};
const height=(d,p)=>fitPoint(d,...p).y;
const insert=d=>bodyGeometry(arch.clone(),d).attributes.position.getY(0);
assert.ok(Math.abs(insert(fullCrown)-insert(blade)-.026)<.0001,"retain the unloaded print coordinates");
const lowered=height(fullCrown,stations[0])-height(blade,stations[0]);
assert.ok(lowered>.038 && lowered<.040,"the rear face rolls down towards the driver");
assert.ok(fitPoint(blade,.5,.94,.12).z>fitPoint(fullCrown,.5,.94,.12).z+.025,"wide front radius");
for(const p of [stations[3],[.49,.717,0]])
  assert.equal(height(blade,p),height(fullCrown,p));
assert.ok(mirrorHeight(blade,.786)-mirrorHeight(blade,.723)<.046);
assert.ok(mirrorHeight(blade,.786)-mirrorHeight(blade,.723)>.039);
assert.equal(mirrorHeight(openShell,.754),.754+mirrorLift);
for (const design of [...designs,openShell,blade]) {
  // Fittings and the visor pass through this same region. Only the
  // paint shell carries the bowed hoop and its unrolled artwork.
  const fixture=bodyGeometry(arch.clone(),design).attributes;
  assert.ok(!fixture.haloWrap);
  const {position:fitted,haloWrap}=bodyGeometry(noseCrown(arch),design).attributes;
  assert.ok(haloWrap.normalized && haloWrap.array instanceof Int16Array);
  for(let i=0;i<fitted.count;i++) {
    assert.ok(Math.abs(fitted.getY(i)+haloWrap.getX(i)-fixture.position.getY(i))<.00002);
    assert.ok(Math.abs(fitted.getZ(i)+haloWrap.getY(i)-fixture.position.getZ(i))<.00002);
  }
  // With a trackside lens looking down a straight at about 7 degrees,
  // the arch should rise towards the centre rather than dip at the post.
  const crest=(...at)=>{
    const p=fitPoint(design,...at);
    return p.y-.12*p.x;
  };
  const lip=crest(.489,.956,.005);
  assert.ok(lip>crest(.298,.951,.173)+.01 && lip>crest(-.165,.875,.305)+.008);
  assert.ok(fitted.getZ(3)>.25 && fitted.getZ(3)<.30);
  let span=0;
  for(let i=0;i<fitted.count;i+=2) {
    const a=new Vector3().fromBufferAttribute(fitted,i);
    const b=new Vector3().fromBufferAttribute(fitted,i+1);
    assert.equal(a.y,b.y);
    assert.equal(a.z,-b.z);
    if(i>1)assert.ok(b.z>.21,"the stays clear the helmet");
    a.project(forwardLens);
    b.project(forwardLens);
    assert.ok(b.x-a.x>span && a.x>-1 && b.x<1,"the hoop widens to both visible pads");
    span=b.x-a.x;
    if(i===0)assert.ok(a.y>.10 && a.y<.21,"the bridge clears the steering wheel");
  }
  assert.ok(span>1.39 && span<1.65);
  const mirrors=bodyGeometry(glass,design).attributes.position;
  assert.ok(Math.abs(mirrors.getZ(1)-0.55-mirrorOut)<1e-6);
  assert.ok(Math.abs(mirrors.getY(0)-mirrorHeight(design,.754))<1e-6);
  assert.equal(mirrors.getZ(0),-mirrors.getZ(1));
  const [body,left,right]=aeroRig(design);
  {
    // Through the slot, through a tab and through the curved blade. A
    // flat plate across the gap would also hide the swept deflectors.
    const mesh=new Mesh(body.geometry);
    const probe=(x,z)=>new Raycaster(new Vector3(x,.27,z),new Vector3(0,-1,0),0,.24)
      .intersectObject(mesh,false)[0];
    for(const side of [-1,1]) {
      assert.equal(probe(-.64,side*.814),undefined);
      assert.ok(probe(-.495,side*.814)?.face.normal.y>.5,"bridge across the floor slot");
      const inner=probe(-.64,side*.823), outer=probe(-.64,side*.858);
      assert.ok(inner.point.y>outer.point.y+.012 && outer.face.normal.y>.5);
      assert.ok(Math.abs(outer.point.y-probe(-.64,-side*.858).point.y)<1e-6);
    }
    mesh.material.dispose();
  }
  if(design===blade) {
    const mesh=new Mesh(body.geometry);
    const probe=(x,z)=>new Raycaster(new Vector3(x,.26,z),new Vector3(0,-1,0),0,.26)
      .intersectObject(mesh,false)[0];
    const centre=probe(2.811,0);
    assert.ok(centre.face.normal.y>.8 && centre.point.y>.06 && centre.point.y<.074);
    for(const side of [-1,1]) {
      const shoulder=probe(2.811,.32*side);
      assert.ok(shoulder.point.y>centre.point.y+.035,"leading blade dips below the nose");
      const pin=new Raycaster(new Vector3(2.782,.09,.06*side),new Vector3(0,0,side),0,.055);
      assert.ok(pin.intersectObject(mesh).length,"tie through the open slot");
    }
    const slot=new Raycaster(new Vector3(2.85,.09,0),new Vector3(-1,0,0),0,.072);
    assert.equal(slot.intersectObject(mesh).length,0,"air passes above the leading blade");
    mesh.material.dispose();
  } else {
    // The inner return must face the opening. Check the actual fitted
    // cross section, including the lateral stretch of the nose.
    const throat=new Mesh(body.geometry);
    const start=fitPoint(design,2.781,.122,0);
    const reach=(y,z)=>new Raycaster(start,new Vector3(0,y,z),0,.04)
      .intersectObject(throat)[0]?.distance;
    for(const sign of [-1,1]) {
      const h=reach(sign,0),w=reach(0,sign);
      assert.ok(h>.010 && h<.016 && w>.022 && w<.031,"rolled inlet faces the throat");
    }
    assert.equal(new Raycaster(start,new Vector3(1,0,0),0,.05)
      .intersectObject(throat).length,0,"no fitting seals the inlet");
    throat.material.dispose();
  }
  // Sleeves should stay concentric after fitting the nose. They would
  // otherwise curve away from the straight shaft on the wider chassis.
  for(const side of [-1,1]) {
    const root=fitPoint(design,1.805,.364,.198*side),tip=fitPoint(design,1.685,.421,.656*side);
    const length=root.distanceTo(tip);
    const axis=tip.sub(root).normalize();
    const [leftSlide,rightSlide]=body.geometry.morphAttributes.position.slice(-2);
    const point=new Vector3(),vertices=body.geometry.attributes.position;
    let rings=0;
    for(let i=0;i<vertices.count;i++) {
      point.fromBufferAttribute(vertices,i).sub(root);
      const t=point.dot(axis);
      if(t<.055 || t>.122)continue;
      const r=point.addScaledVector(axis,-t).length();
      if(r<.019 || r>.025)continue;
      assert.ok(Math.abs((side<0 ? leftSlide : rightSlide).getY(i)-.04*t/length)<1e-6);
      assert.equal((side<0 ? rightSlide : leftSlide).getY(i),0);
      rings++;
    }
    assert.ok(rings>=64,"the turned sleeve and both bands follow the steering shaft");
  }
  for(const part of [body,left,right]) {
    const {surface}=part.geometry.attributes;
    const access=Array.from({length:surface.count},(_,i)=>surface.getW(i));
    assert.ok(Math.min(...access)<.10 && Math.max(...access)>.81,"occluded and exposed fittings");
  }
  for(const side of [-1,1]) {
    // A single inverted smooth normal can leave a black triangle in
    // otherwise continuous paint. Check the fitted surface, including
    // the transition to the mirror, on every shoulder profile.
    const skin=bodyGeometry(cowling(side),design);
    const {position,normal}=skin.attributes;
    const corners=skin.index.array;
    const a=new Vector3(),b=new Vector3(),c=new Vector3(),n=new Vector3();
    for(let i=0;i<corners.length;i+=3) {
      a.fromBufferAttribute(position,corners[i]);
      b.fromBufferAttribute(position,corners[i+1]).sub(a);
      c.fromBufferAttribute(position,corners[i+2]).sub(a);
      const face=b.cross(c).normalize();
      for(let j=0;j<3;j++) {
        n.fromBufferAttribute(normal,corners[i+j]);
        assert.ok(n.dot(face)>.5,"cowling normals follow the fitted skin");
      }
    }
    const cap=bodyGeometry(mirrorCap(side,design),design).attributes;
    const camera=design.shortMirrors ? highLens : forwardLens;
    let top=0;
    for(let i=0;i<cap.position.count;i++) {
      const sample=new Vector3().fromBufferAttribute(cap.position,i);
      const screen=sample.project(camera);
      assert.ok(Math.abs(screen.x)<1 && screen.y<0 && screen.y>-1,"both caps fit in the 16:9 image");
      if(cap.normal.getY(i)>0.85)top++;
    }
    assert.ok(top>60,"the printed skin faces the sun on both sides");
    // Cast from the driver's eye to points across the active glass.
    // A fairing can look correct to the T-cam while blocking the driver.
    const eye=new Vector3(-0.058,0.758,-0.03);
    const fittings=new Mesh(body.geometry);
    fittings.material.side=DoubleSide;
    let visible=0, shaded=0;
    for(const dz of [-.06,-.03,0,.03,.06])for(const dy of [-.022,0,.022]) {
      const dest=new Vector3(.436,mirrorHeight(design,.754+dy),side*(.55+mirrorOut+dz));
      const ray=new Raycaster(eye,dest.clone().sub(eye).normalize(),0.1,dest.distanceTo(eye)-.001);
      if(!ray.intersectObject(fittings).length)visible++;
      const pod=camera.position;
      const above=new Raycaster(pod,dest.clone().sub(pod).normalize(),.1,dest.distanceTo(pod)-.001);
      if(above.intersectObject(fittings).length)shaded++;
    }
    assert.equal(visible,15,"driver sees the full mirror on side "+side);
    if(design.foldedMirrors) {
      let lo=1,hi=-1;
      for(let i=0;i<cap.position.count;i++) {
        const {x}=new Vector3().fromBufferAttribute(cap.position,i).project(camera);
        lo=Math.min(lo,x);hi=Math.max(hi,x);
      }
      assert.ok(hi-lo>.25 && hi-lo<.29,"compact folded mirror in the onboard");
      const ray=new Raycaster(new Vector3(.357,.66,side*.68),new Vector3(0,0,-side),0,.09);
      assert.ok(ray.intersectObject(fittings).length,"stay between foot and outer adjuster");
    }
    fittings.material.dispose();
    if(design.shortMirrors)assert.ok(shaded<=3,"short shell exposes the reflection to the high camera");
    else assert.ok(shaded>=12,"the top skin shades the glass from the higher camera");
  }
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
  const ridge=fitPoint(design,1.98,.384,0);
  const shoulder=fitPoint(design,1.98,.384,.077);
  const opposite=fitPoint(design,1.98,.384,-.077);
  assert.equal(shoulder.y,opposite.y);
  assert.ok(Math.abs(shoulder.z+opposite.z)<1e-7);
  assert.ok(ridge.y-shoulder.y>.002 && ridge.y-shoulder.y<.010,
    "the upper print follows a shallow, symmetric crown");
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
assert.equal(noses.size,5,"four garage nose profiles and a separate Ferrari crash structure");
assert.deepEqual(surface.attributes.position.array,new Float32Array(xyz));

// The carbon lips, radiator and shell share the same deformation.
// Test the steep return above the intake and the shoulder below the
// mirror on each variant. Reversed sections expose the back of the skin.
{
  const inlet=new BufferGeometry(), samples=[];
  const points=[[.221,.466,.656],[.123,.429,.305],[.099,.594,.337],
    [.188,.479,.716],[.237,.483,.667],[.411,.6,.343],[-.13,.367,.324]];
  for(const [x,y,z] of points)for(const side of [-1,1]){
    samples.push(x,y,z*side,x,y+.0005,z*side,x,y,z*side+.0005);
  }
  inlet.setAttribute("position",new Float32BufferAttribute(samples,3));
  inlet.setAttribute("normal",new Float32BufferAttribute(Array(samples.length/3).fill([1,0,0]).flat(),3));
  for(const design of [...designs,openShell,blade]) {
    const {position,normal}=bodyGeometry(inlet,design).attributes;
    for(let i=0;i<position.count;i+=3) {
      const at=j=>new Vector3().fromBufferAttribute(position,i+j);
      const u=at(1).sub(at(0)), v=at(2).sub(at(0));
      assert.ok(u.cross(v).x>0.1*.0005**2,"radiator profile must preserve winding");
      assert.ok(normal.getX(i)>0,"intake faces forward");
    }
  }
}

// Long triangles at the inner lip run past the mirror mounting foot.
// Sampling the local derivative alone misses folds across their span.
{
  const cheeks=[
    [[-.422639,.550951,.329568],[-.389969,.557698,.334895],[-.328180,.577939,.338801]],
    [[.117833,.572967,.365730],[.147307,.572967,.365375],[.226851,.578294,.351525]],
    [[.147307,.575808,.366440],[.117833,.575453,.367150],[.226851,.580780,.352946]],
    [[.065277,.576163,.367209],[.146951,.575808,.366499],[.194891,.580425,.354070]],
  ];
  const face=([a,b,c])=>b.sub(a).cross(c.sub(a)).normalize();
  for(const design of [...designs,openShell,blade])for(const side of [-1,1])for(const triangle of cheeks) {
    const skin=face(triangle.map(([x,y,z])=>new Vector3(x,y,z*side)));
    const bent=face(triangle.map(([x,y,z])=>fitPoint(design,x,y,z*side)));
    assert.ok(bent.dot(skin)>0,"the two faces of the inlet must keep their winding");
  }
}

// Replay one one-sided kerb strike at three frame rates. The rear wheel
// must reach the kerb one wheelbase later. The camera stays on the sprung body.
function testRig() {
  const wheels=[[1.55,-0.8],[1.55,0.8],[-2.05,-0.78],[-2.05,0.78]]
    .map(([x,z])=>({at:{x,z},front:x>0}));
  return {body:new Object3D(),wheels};
}
const rideSamples = [];
for (const fps of [30, 60, 120]) {
  const rig=testRig(), {body,wheels}=rig;
  const samples = [];
  const start = new Vector3(8, 0, 5), heading = 1.4;
  const eye = new Vector3(0.02, 0.8, 0), look = new Vector3(20, -0.6, 0);
  const camera = new PerspectiveCamera();
  const kerb=(car,x,z,hit)=>{
    const t=(car.x+x)/15;
    hit.height=z<0 && t>=0 && t<=1 ? 0.04*Math.sin(Math.PI*t)**2 : 0;
  };
  let front,rear,peak=0;
  for (let i=0;i<=fps;i++) {
    const car=Object.freeze({x:60*i/fps-12,y:0,v:60});
    applyRide(rig,car,1/fps,kerb,i/fps);
    if (wheels[0].height>0) front??=i;
    if (wheels[2].height>0) rear??=i;
    assert.equal(wheels[1].lift,0);
    assert.equal(wheels[3].lift,0);
    assert.ok(wheels[0].lift>=wheels[0].height-0.005);
    peak=Math.max(peak,body.position.y);
    if (i%(fps/30)===0) samples.push(body.position.y);
    const view = mountedView(body, heading, start, camera.up, eye.clone(), look.clone(), 74);
    camera.position.copy(view.want);
    camera.lookAt(view.target);
    const localEye = camera.position.clone().sub(start).applyAxisAngle(new Vector3(0,1,0), -heading)
      .sub(body.position).applyQuaternion(body.quaternion.clone().invert());
    assert.ok(localEye.distanceTo(eye) < 1e-8);
  }
  assert.ok(Math.abs((rear-front)/fps-0.06)<1/fps);
  assert.ok(peak-body.position.y>0.01 && body.position.y<0);
  rideSamples.push(samples);
}
for (const samples of rideSamples.slice(1))
  samples.forEach((value,i)=>assert.ok(Math.abs(value-rideSamples[0][i])<0.001));

{
  // A car dropping behind the battle and coming back into focus must
  // show the same tyre lettering as if it had stayed on the close rig.
  const close=testRig(), switching=testRig();
  for(const [i,lod] of [0,1,2,2,1,0].entries()) {
    const car={x:i*1.1,y:0,v:55,str:0};
    switching.lod=lod;
    for(const rig of [close,switching])applyRide(rig,car,.02,null,i*.02);
    assert.deepEqual(switching.wheels.map(w=>w.phase),close.wheels.map(w=>w.phase));
  }
  assert.ok(switching.wheels.every(w=>w.phase>0));
}

{
  const m=testRig();
  const car=Object.freeze({x:0,y:0,v:52,str:0.1,brk:1,slide:true,
    motion:{yaw:0.5,acceleration:-36,direction:0}});
  const wetInside=(c,x,z,w)=>{w.water=z<0 && x>0 ? 1 : 0;};
  applyRide(m,car,1/60,wetInside,1);
  const [fl,fr,rl,rr]=m.wheels;
  assert.equal(m.steerS,0.032);
  assert.ok(fl.angle>m.steerS && fr.angle<m.steerS);
  assert.ok(fl.rate===0 && fr.rate>0 && rl.rate>0 && rr.rate>rl.rate);
  assert.ok(fl.film===1 && fr.film===0 && fr.load>fl.load);
  assert.ok(m.body.rotation.z<0 && m.body.rotation.x>0);
  const next={...car,brk:0,thr:1,x:1};
  applyRide(m,next,1/60,wetInside,1.02);
  const phases=m.wheels.map(w=>w.phase);
  applyRide(m,next,1/60,wetInside,1.02);
  assert.deepEqual(m.wheels.map(w=>w.phase),phases,"paused replay");
  applyRide(m,{...next,x:4},0.06,wetInside,1.08);
  assert.ok(m.driveSpeed>car.v,"driven wheels can spin independently of road speed");
  const parked={x:1000,y:5,v:0,st:"pit"};
  applyRide(m,parked,1/60,null,0);
  assert.equal(m.driveSpeed,0);
  assert.ok(m.wheels.every(w=>w.phase===0 && w.film===0 && w.lift===0));
  assert.equal(m.body.position.y,0);
}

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

// Rendering a race may reconstruct vertical motion and road deposits but
// must leave the input car, track and shared clock alone.
import { altitude, slope, contacts, contour, embankments } from "./relief.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { trafficSurface } from "./traffic.js";
import { solarTime } from "./cycle.js";
import { tvOpening, tvFraming } from "./broadcast.js";
import { transmission, RPM_IDLE } from "../sound/model.js";
import { InstancedMesh, PlaneGeometry, MeshBasicMaterial } from "three";
{
  // With the camera looking up a slope the flat datum is completely
  // outside the picture, even though the grass roots are in focus.
  const scene=new Scene(), camera=new PerspectiveCamera(2,16/9,.1,500);
  const root=new Vector3(100,altitude(100,-308)-.03,-308);
  camera.position.copy(root).add(new Vector3(-100,3.5,0));
  camera.lookAt(root);
  camera.updateMatrixWorld();
  assert.ok(Math.abs(root.clone().setY(.2).project(camera).y)>1);
  assert.ok(Math.abs(root.clone().project(camera).y)<.01);
  const noop=()=>{};
  const renderer={getRenderTarget:()=>null,getClearAlpha:()=>1,getClearColor:noop,
    setClearColor:noop,setRenderTarget:noop,render:noop};
  const ground={userData:{mean:[.1,.2,.1],tfU:{uTF:{value:null}}}};
  const field=buildGrass({scene,renderer,ground,cover:[],time:{value:0},density:.0001});
  field.update(camera,root);
  assert.ok(field.shown>0,"the CPU keeps grass on the far side of a rise");
  const blade=field.group.children.find(m=>m.visible);
  const shader={uniforms:{},vertexShader:"#include <begin_vertex>",fragmentShader:""};
  blade.material.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/grade\s*=\s*altitude\(bxz\).*vec4 clip\s*=[^;]+grade/s,
    "the GPU tests the same altitude as the blade");
  field.dispose();
}
{
  const scene=new Scene(), grass=new MeshBasicMaterial();
  const banks=embankments(scene,grass,mergeGeometries);
  const bank=new PlaneGeometry(2,2.2,4,3).rotateX(-Math.PI/2);
  const p=bank.attributes.position;
  for(let i=0;i<p.count;i++)p.setY(i,(1-p.getX(i)**2)*(1-(p.getZ(i)/1.1)**2));
  const frame=new Matrix4().makeRotationY(1.35).setPosition(60,0,-308);
  const surface=banks.add(bank,frame,4,-.06,-12,25,4,19);
  banks.build();
  const [hill]=scene.children;
  assert.equal(hill.material,grass);
  assert.equal(banks.ground(0,0),0);
  const {index,attributes:{position}}=hill.geometry;
  const inverse=frame.clone().invert();
  // Both halves of every quad must support a root at the same height
  // as the rendered slope, even with an offset and a rotated frame.
  for(let i=0;i<index.count;i+=3) {
    const point=new Vector3();
    for(let j=0;j<3;j++)point.add(new Vector3().fromBufferAttribute(position,index.getX(i+j)));
    point.divideScalar(3);
    const local=point.clone().applyMatrix4(inverse);
    assert.ok(Math.abs(surface(local.x-4,local.z+12)-point.y)<1e-5);
    assert.ok(Math.abs(banks.ground(point.x,-point.z)-Math.max(0,point.y))<1e-5);
  }
  contour([hill]);
  for(let i=0;i<p.count;i++) {
    const ground=altitude(position.getX(i),position.getZ(i));
    assert.ok(Math.abs(position.getY(i)-(ground-.06+4*p.getY(i)))<1e-5);
  }
  bank.dispose();hill.geometry.dispose();grass.dispose();
}
{
  assert.equal(altitude(230,-42),0);
  assert.equal(altitude(-160,0),0);
  assert.equal(solarTime(43200),600);
  assert.equal(solarTime(43200+86400)-solarTime(43200),1200);
  assert.equal(solarTime(753,true),753);
  const x=100,z=-308, y=altitude(x,z), gradient=slope(x,z,0);
  assert.ok(y>4 && Math.abs(gradient.bank)>0.001);
  assert.ok(Math.abs(gradient.bank-slope(x,z,-Math.PI/2).rise)<1e-8);
  const geo=new PlaneGeometry(1,1);
  const batch=new InstancedMesh(geo,new MeshBasicMaterial(),1);
  batch.setMatrixAt(0,new Matrix4().makeTranslation(x,1,z));
  batch.computeBoundingSphere();
  const twin=batch.clone();
  twin.instanceMatrix=batch.instanceMatrix;
  const surface=new Mesh(new PlaneGeometry(1,1));
  surface.rotation.x=-Math.PI/2;
  surface.position.set(x,0,z);
  contour([batch,twin,surface]);
  assert.ok(Math.abs(batch.boundingSphere.center.y-1-y)<0.0001);
  assert.ok(Math.abs(twin.instanceMatrix.array[13]-1-y)<0.0001);
  const corner=new Vector3().fromBufferAttribute(surface.geometry.attributes.position,0).applyMatrix4(surface.matrixWorld);
  assert.ok(Math.abs(corner.y-altitude(corner.x,corner.z))<0.00001);

  const path=Array.from({length:25},(_,i)=>[i*4,0]);
  const ring=Object.freeze({centerline:path.concat([[96,36],[0,36]]),length:264,
    s:[...path.map(([x])=>x),132,228], curvature:Array.from({length:27},(_,i)=>i===5?0.04:0),
    half_width:7, kerb:1.5,left:path.concat([[96,36],[0,36]]),right:path.concat([[96,36],[0,36]])});
  const probe=contacts(ring,()=>false), hit={};
  probe(21,7+1.5*0.81,hit);
  assert.ok(hit.kerb && !hit.grass && Math.abs(hit.height-0.047)<1e-8);
  probe(21,5,hit); assert.equal(hit.height,0); assert.equal(hit.station,21);
  probe(63,8,hit); assert.ok(hit.grass && !hit.height);
  contacts(ring,()=>true)(21,8,hit);
  assert.equal(hit.height,0,"no raised kerb across pit apron");
  assert.equal(hit.kerb,false);

  const wet=trafficSurface(ring,probe,{basinAt:()=>0.46});
  const car=Object.freeze({x:20,y:5,st:"track",v:40,thr:0.8});
  wet.update([car],0,1);
  const before=wet.puddleAt(20,-5,1);
  for(let i=1;i<=40;i++) wet.update([car],i/2,1);
  assert.ok(wet.clearing(20,-5)>0.36 && wet.clearing(20,5)===0);
  assert.ok(wet.puddleAt(20,-5,1)<before && wet.puddleAt(20,5,1)===before);
  wet.update([car],19.98,1);
  assert.ok(wet.clearing(20,-5)>0.36,"small clock corrections preserve the drying line");
  wet.update([car],0,1);
  assert.equal(wet.clearing(20,-5),0,"seek discards future spray history");
  wet.update([car],1,0);
  assert.ok(wet.texture.image.data.some((v,i)=>i%2 && v>0),"dry traffic deposits rubber");
  wet.texture.dispose();

  const road=transmission(car,40,null,1), spin=transmission(car,52,road,1.1);
  assert.equal(spin.gear,road.gear);
  assert.ok(spin.rpm>road.rpm);
  assert.equal(transmission(car,0,spin,1.1),spin);
  assert.equal(transmission(car,40,spin,0).rpm,road.rpm);
  assert.equal(transmission({...car,st:"boxed"},40,spin,1.15).rpm,RPM_IDLE);
  const bounds={top:48,left:0,width:1280,height:752};
  assert.deepEqual(tvOpening(bounds,[]),{width:1,shift:0});
  const room=tvOpening(bounds,[{left:24,right:262,top:72,bottom:668,width:238,height:596},
    {left:932,right:1256,top:470,bottom:772,width:324,height:302}]);
  assert.ok(room.shift<0 && Math.abs(room.width-670/1280)<0.001);
  const station=new Vector3(0,1.5,26), aspect=bounds.width/bounds.height;
  for(const h of [0,0.36,Math.PI,Math.PI*0.75]) {
    const frame={target:new Vector3(Math.cos(h)*1.1,0.74,-Math.sin(h)*1.1),station,fov:11};
    const fit=tvFraming(frame,{x:0,y:0,h},aspect,room);
    const camera=new PerspectiveCamera(fit.fov,aspect,0.1,500);
    camera.position.copy(station);
    camera.lookAt(fit.target);
    camera.updateMatrixWorld();
    for(const x of [-3,2.9]) for(const z of [-1,1]) {
      const edge=new Vector3(x,0.55,z).applyAxisAngle(new Vector3(0,1,0),h).project(camera);
      const pixel=(1+edge.x)*bounds.width/2;
      assert.ok(pixel>262 && pixel<932,"wings clear the tower and telemetry card");
    }
  }
}
