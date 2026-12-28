"use strict";
const assert=require("node:assert/strict");
const test=require("node:test");
const {checkFrame,checkDetail,options,cameraControl,schedule}=require("./capture.cjs");

test("a cut cannot leave a telephoto subject on the helicopter's distant mesh",()=>{
  assert.ok(options(["--out=after","--check-detail","clip.json"]).checkDetail);
  const car={g:{position:100},lod:2,nearAero:false};
  const camera={position:{distanceTo:x=>x},fov:52};
  const state={gfx:{camera},cars:new Map([[2,car]]),frameCar:{id:2},audioShot:"tv"};
  checkDetail(state,119);
  camera.fov=1.8;
  assert.throws(()=>checkDetail(state,120),/tick 120 on tv/);
  car.lod=0;
  assert.throws(()=>checkDetail(state,120),/Incomplete car/);
  car.nearAero=true;
  checkDetail(state,120);
  state.audioShot="tcam";
  car.lod=1;
  assert.throws(()=>checkDetail(state,160),/tick 160 on tcam/);
});

test("render-only control imports trackside and mounted cameras and enforces a strict match",()=>{
  const code=n=>"export function trackside(){\n  return "+n+";\n}\nexport function tvFraming(){\n  return "+n+";\n}";
  assert.equal(cameraControl("current\n"+code(2),"old\n"+code(1)),"current\n"+code(1));
  assert.throws(()=>cameraControl(code(2),"unrelated"));
  const pod=n=>"export function onCar(){\n  return "+n+";\n}";
  assert.equal(cameraControl(pod(2)+code(2),pod(1)+code(1),["onCar"]),pod(1)+code(2));
  assert.throws(()=>cameraControl(pod(2),code(1),["onCar"]),/onCar/);
  const args=["--out=new","--control=old","data.json"];
  assert.throws(()=>options(args));
  assert.ok(options([...args,"--match=before"]).control);
  assert.throws(()=>options([...args,"--match=before","--compare-lenses"]));
});

const shot={
  index:20,mode:"auto",locked:null,choice:"tv",shot:"tv",driver:7,cars:22,time:2,speed:80,
  target:[10,30],eye:[0,1.2,20],look:[0,0,0,1],fov:30,canvas:[960,540],scene:[960,540],
};

test("captures after warmup must use the same temporal sample",()=>{
  const first={...shot,samples:21};
  checkFrame(first,first);
  checkFrame(first,shot); // Legacy runs recorded poses only.
  assert.throws(()=>checkFrame({...first,samples:23},first),/temporal sample/);
});

test("record actual geometry samples independently of the matched camera and output",()=>{
  const current={...shot,raster:[1920,1080],msaa:0};
  checkFrame(current,{...shot,raster:[960,540],msaa:4});
  assert.throws(()=>checkFrame({...current,scene:[748,421]},shot),/scene/);
  assert.throws(()=>checkFrame({...current,canvas:[1920,1080]},shot),/canvas/);
});

test("the TV comparison allows different optics only at the same surveyed site",()=>{
  const tele={...shot,site:shot.eye,eye:[0,12,41],fov:6};
  assert.throws(()=>checkFrame(tele,shot));
  checkFrame(tele,shot,true);
  assert.throws(()=>checkFrame({...tele,site:[1,1.2,20]},shot,true));
  for(const changed of [{mode:"tv"},{locked:7},{driver:8},{choice:"heli"},{time:2.1},{index:21},
    {target:[10.01,30]},{speed:81},{scene:[800,450]},{shot:"rear"},{cars:21}])
    assert.throws(()=>checkFrame({...tele,...changed},shot,true));
});

test("a TV change cannot reposition a different camera",()=>{
  for(const name of ["pitcam","tcam","rear","heli","pitwide","pitfront"]){
    const a={...shot,shot:name,choice:name};
    checkFrame(a,a,true);
    for(const changed of [{fov:31},{eye:[0,1.201,20]},{look:[0,.001,0,1]}])
      assert.throws(()=>checkFrame({...a,...changed},a,true));
  }
});

test("a recalibrated T-cam must still be on the same mount",()=>{
  // The same automatic shot at Wolfsried, one second into the replay.
  const forward={...shot,choice:"tcam",shot:"tcam",driver:19};
  const first={...forward,fov:55.8,look:[-.06877199,-.70877687,-.06430181,.69912162]};
  const pod={...forward,fov:48.1,look:[-.10587434,-.71436037,-.10508964,.68369295]};
  const wide={...forward,fov:52.1,look:[-.06720838,-.70596452,-.06216165,.70230553]};
  checkFrame(pod,first,true);
  checkFrame(wide,first,true,"AlphaTauri");
  checkFrame(wide,pod,true,"AlphaTauri");
  checkFrame({...wide,look:wide.look.map(x=>-x)},pod,true,"AlphaTauri");
  assert.throws(()=>checkFrame(wide,pod,false,"AlphaTauri"),/focal/);
  assert.throws(()=>checkFrame(wide,pod,true,"Ferrari"),/lens/);
  assert.throws(()=>checkFrame(wide,{...pod,fov:49},true,"AlphaTauri"),/lens/);
  for(const changed of [{fov:52.2},{eye:[0,1.201,20]},{look:pod.look},
    {look:wide.look.map((x,i)=>i===0 ? x+.001 : x)},{driver:18}]){
    assert.throws(()=>checkFrame({...wide,...changed},pod,true,"AlphaTauri"));
  }
});

test("capture records at 20 Hz with a one-second interval by default",()=>{
  const args=["--out=/tmp/captures","clip.json"];
  const {width,height,fps,every,seconds}=options(args);
  assert.deepEqual([width,height,fps,every,seconds],[960,540,20,1,55]);
  assert.throws(()=>options(["--camera=tv",...args]));
  assert.throws(()=>options(["--every=0.37",...args]));
  assert.deepEqual([...schedule(options(args))],Array.from({length:55},(_,i)=>(i+1)*20));
});

test("motion clips use the original replay ticks, including sub-second cuts",()=>{
  const args=["--out=/tmp/motion","--fps=60","clip.json"];
  const config=options(["--sequence=0-0.05,12.5-12.6",...args]);
  assert.deepEqual([...schedule(config)],[0,1,2,750,751,752,753,754,755]);
  for(const range of ["","1","-1-0","1-1.001","10-12,11-15","1-60","12-13,2-3"]) {
    assert.throws(()=>options(["--sequence="+range,...args]));
  }
  assert.throws(()=>options(["--sequence=3-4","--every=0.5",...args]));
});
