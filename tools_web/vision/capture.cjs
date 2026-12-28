// Record full frames under the production Director. Only the replay clock,
// randomness, graphics resolution and HUD are controlled by the harness.
// Usage: node capture.cjs --out=... [--match=...] clip.json ...
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");

function options(argv) {
  const {values,positionals}=require("node:util").parseArgs({
    args:argv, allowPositionals:true,
    options:{...Object.fromEntries(["root","out","match","fps","seconds","width","every","control","sequence"].map(k=>[k,{type:"string"}])),
      "compare-lenses":{type:"boolean"},"check-detail":{type:"boolean"},gp:{type:"boolean"}}
  });
  assert.ok(values.out && positionals.length,"Specify --out and at least one race clip");
  if(values.control)assert.ok(values.match && !values["compare-lenses"],"A camera control requires strict pose matching");
  const width=Number(values.width || 960), fps=Number(values.fps || 20);
  const seconds=Number(values.seconds || 55), every=Number(values.every || 1);
  assert.ok(Number.isInteger(width/16) && width>=640 && width<=1920);
  assert.ok(Number.isInteger(fps) && fps>=12 && fps<=60);
  assert.ok(seconds>1 && every>=0.25 && Number.isInteger(every*fps));
  // Optional contiguous clips for inspecting motion at the capture frame
  // rate. Ranges are in seconds and exclude the end. Always play through
  // the gaps so the Director, shutter and exposure keep their history.
  let sequence;
  if (values.sequence!==undefined) {
    assert.equal(values.every,undefined,"Choose a sequence or a fixed interval");
    let next=0;
    sequence=values.sequence.split(",").map(range=>{
      assert.match(range,/^\d+(?:\.\d+)?-\d+(?:\.\d+)?$/);
      const [start,end]=range.split("-").map(n=>Math.round(Number(n)*fps));
      assert.ok(start>=next && end>start && end<=seconds*fps,"Invalid or overlapping sequence");
      next=end;
      return [start,end];
    });
  }
  return {width,height:width*9/16,fps,seconds,every,sequence,files:positionals,gp:!!values.gp,
    checkDetail:!!values["check-detail"],
    control:values.control && path.resolve(values.control,"static"),
    dir:path.resolve(values.out),base:values.match && path.resolve(values.match),lenses:values["compare-lenses"],
    root:path.resolve(values.root || path.join(__dirname,"../.."),"static")};
}

function* schedule({fps,seconds,every,sequence}) {
  if(sequence) {
    for(const [begin,end] of sequence)for(let i=begin;i<end;i++)yield i;
  } else {
    for(let i=fps;i<=fps*seconds;i+=every*fps)yield i;
  }
}

// For the rendering-only comparison, run the original camera functions
// inside the current scene. All choices still come from the live Director.
// Strict pose checks below must pass for every frame, including non-TV cuts.
function cameraControl(current,previous,names=["trackside","tvFraming"]) {
  for(const name of names) {
    const body=src=>{
      const start=src.indexOf("export function "+name+"(");
      const end=src.indexOf("\n}",start);
      assert.ok(start>=0 && end>start,"Cannot identify camera function "+name);
      return src.slice(start,end+2);
    };
    current=current.replace(body(current),()=>body(previous));
  }
  return current;
}

// The barrel sits on the same T-cam mount in all three builds. Its
// sightline changed along with its focal length. Undo just those known
// sightlines so the chassis under the lens can still be checked.
function mountRotation([x,y,z,w],pitch,side) {
  // Inverse of the look-at rotation for (20, pitch, side), up = +Y.
  const h=-Math.atan2(pitch,Math.hypot(20,side))*.5;
  const v=-Math.atan2(-20,-side)*.5;
  const c=Math.cos(h),s=Math.sin(h),a=Math.cos(v),b=Math.sin(v);
  // Postmultiply first by the inverse pitch, then the inverse yaw.
  const i=x*c+w*s,j=y*c+z*s,k=z*c-y*s,l=w*c-x*s;
  return [i*a-k*b,j*a+l*b,k*a+i*b,l*a-j*b];
}

function checkFrame(a,b,lenses=false,team) {
  for(const key of ["index","shot","choice","driver","cars","time","canvas","scene","mode","locked"])
    assert.deepEqual(a[key],b[key],"Director frame "+a.index+" differs in "+key);
  if(b.samples!=null)assert.equal(a.samples,b.samples,"Different temporal sample at "+a.index);
  // The production Director may choose another head at the same
  // surveyed TV site. Require the original base, driver and timing.
  const changing=lenses && a.shot==="tv";
  if(changing)for(const axis of [0,2])
    assert.equal((a.site||a.eye)[axis],(b.site||b.eye)[axis],"Different TV station");
  for(const key of ["target","speed"])assert.deepEqual(a[key],b[key],"Changed "+key+" at "+a.index);
  if(changing)return;
  let now=a.look,then=b.look;
  if(lenses && a.shot==="tcam" && a.fov!==b.fov) {
    // The older 55.8 degree pod and the intermediate 48.1 degree
    // barrel have distinct fixed axes. A different field of view
    // must never excuse a moved camera or a change of subject.
    const near=(u,v)=>Math.abs(u-v)<1e-8;
    const wide=team==="AlphaTauri";
    assert.ok(near(a.fov,wide ? 52.1 : 48.1),"Unknown forward lens");
    assert.ok(near(b.fov,55.8) || (wide && near(b.fov,48.1)),"Unknown previous lens");
    now=wide ? mountRotation(a.look,-3.71,.11) : mountRotation(a.look,-6.19,.875);
    then=near(b.fov,55.8) ? mountRotation(b.look,-3.82,.28) : mountRotation(b.look,-6.19,.875);
  } else assert.equal(a.fov,b.fov,"Different focal length");
  const distance=k=>Math.hypot(...a[k].map((v,i)=>v-b[k][i]));
  // A different preceding lens can change the distant mesh's suspension
  // history. Allow sub-millimetre mount travel and <0.1 px of optical-axis
  // drift at an onboard cut. All other cameras must repeat their pose.
  if(lenses && ["tcam","rear"].includes(a.shot)){
    const focal=a.canvas[1]/(2*Math.tan(a.fov*Math.PI/360));
    // A quaternion and its negative represent the same orientation.
    const q=sign=>Math.hypot(...now.map((v,i)=>v-sign*then[i]));
    assert.ok(distance("eye")<0.0005 && 2*Math.min(q(1),q(-1))*focal<0.1,"Changed mount at "+a.index);
  } else {
    for(const key of ["eye","look"])assert.ok(distance(key)<0.0001,"Changed "+key+" at "+a.index);
  }
}

function prepare({epoch,seed}) {
  // Also seed procedural asset creation before any modules execute.
  Math.random=()=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  };
  localStorage.pw_consent=JSON.stringify({v:1,media:false,analytics:false});
  localStorage.pw_gfx=JSON.stringify({level:"high"});
  localStorage.pw_quality="high";
  // Let the scene and all streamed models warm up. Then take over the
  // cadence of the scene RAF, leaving the normal render loop intact.
  const next=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=fn=>{
    if(window.step===fn)return 0;
    if(fn.name==="loop" && fn.toString().includes("composer.render()")){
      if(window.park){window.step=fn;return 0;}
      return next(t=>{
        if(window.v3?.gov)window.v3.gov.at=t;
        fn(t);
      });
    }
    return next(fn);
  };
  Date.now=()=>epoch;
}

// Runs inside the page, after all high-detail meshes have streamed.
// Check against the lens that actually rendered this tick. A distant
// helicopter can cut directly to a car filling a telephoto frame.
function checkDetail(state,tick) {
  if(!["tv","tcam","rear"].includes(state.audioShot))return;
  const car=state.cars.get(state.frameCar?.id);
  if(!car)throw Error("Missing camera car at tick "+tick);
  const {camera}=state.gfx;
  const halfHeight=camera.position.distanceTo(car.g.position)*Math.tan(camera.fov*Math.PI/360);
  if((halfHeight<20 && car.lod!==0) || (halfHeight<8.7 && !car.nearAero))
    throw Error("Incomplete car at tick "+tick+" on "+state.audioShot+
      " (LOD "+car.lod+", half height "+halfHeight.toFixed(2)+" m)");
}

async function setClock({fps,seed,epoch}) {
  const {S,ingest}=await import("/js/store.js");
  if(v3.cam!=="auto" || S.locked!=null)throw Error("Expected an unlocked Director");
  S.opts.labels=false;
  // A session rewind clears the event history but normally remembers a
  // viewer's selection. Start as a new viewer with no prior camera bias.
  S.selected=S.selBy=null;
  let index=0,now=100000;
  performance.now=()=>now;
  Date.now=()=>epoch+now-100000;
  // Rewind the archive via the ordinary session change in ingest().
  // Seed each frame independently, so changes in particle counts cannot
  // perturb the camera operator's next random draw.
  let state=0;
  Math.random=()=>{
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    return state/4294967296;
  };
  // Asset warmup finishes on an arbitrary refresh. Rewind only the
  // temporal sample sequence and discard that unrelated colour history.
  // The first archived tick now always has the first subpixel offset.
  v3.temporal.frame=0;
  v3.temporal.uniforms.valid.value=false;
  const frames=window.archive;
  const first=frames[0].t;
  window.advance=(start,end,save=true)=>{
    let time;
    for(let tick=start;tick<=end;tick++){
      now=100000+tick*1000/fps;
      state=(seed ^ Math.imul(tick+1,0x9e3779b1))>>>0;
      time=first+tick/fps;
      while(index<frames.length && frames[index].t<=time+S.netDelay) ingest(frames[index++]);
      S.clock.offset=time+S.netDelay-now/1000;
      v3.gov.at=now;
      window.step(now);
      window.checkDetail?.(v3,tick);
      if(v3.cam!=="auto" || S.locked!=null || S.latest.pitReplay)throw Error("Manual or scripted camera");
    }
    if(!save)return;
    const {camera,renderer}=v3.gfx, subject=v3.frameCar, rt=v3.racePass.target;
    const canvas=renderer.domElement, geometry=v3.racePass.coverage?.source ?? rt;
    if(!subject || renderer.getContext().isContextLost())throw Error("No subject or lost WebGL context");
    // Save the simulated optics with the pose. Keep these out of the
    // classifier and its inputs. Each frame can have a different focal
    // length, even within a single pan at the same station.
    const lens=v3.mb?.uniforms;
    const optics=v3.audioShot==="tv" && lens?.aperture ? {
      exposure:v3.exposure,focus:lens.carDepth.value,
      radius:lens.aperture.value.y*canvas.height,gate:v3.gate ?? .0054
    } : undefined;
    return {index:end,optics,samples:v3.temporal.frame,mode:v3.cam,locked:S.locked??null,choice:v3.director.shot,shot:v3.audioShot,
      driver:subject.id,cars:v3.cars.size,time,speed:subject.v,target:[subject.x,subject.y],
      eye:camera.position.toArray(),site:v3.tvSite?.toArray(),look:camera.quaternion.toArray(),fov:camera.fov,
      canvas:[canvas.width,canvas.height],scene:[rt.width,rt.height],
      raster:[geometry.width,geometry.height],msaa:geometry.samples,
      png:canvas.toDataURL("image/png").split(",")[1]};
  };
}

async function record(browser,cfg,file) {
  const input=fs.readFileSync(file), data=JSON.parse(input);
  const {race,chunk,track,frames}=data;
  const {dir,base,width,height,root,fps,seconds,every}=cfg;
  assert.match(race,/^\d{4}-\d{2}-\d{2}-\d{4}$/);
  assert.ok(Number.isInteger(chunk) && !data.stops && !frames.some(f=>f.pitReplay));
  assert.ok(frames.at(-1).t-frames[0].t>seconds+0.5);
  const seed=createHash("sha256").update(race).digest().readUInt32LE();
  // Reproduce a daytime broadcast for comparison with daylight photography.
  const epoch=Date.UTC(2024,5,1,9)+(seed%25200000);
  const manifest={race,chunk,track:track.name,trackId:track.id,seed,epoch,width,height,fps,seconds,every,
    replay:createHash("sha256").update(input).digest("hex")};
  if(cfg.sequence)Object.assign(manifest,{sequence:cfg.sequence,every:null});
  const folder=path.join(dir,race);
  const prior=base && JSON.parse(fs.readFileSync(path.join(base,race,"frames.json"),"utf8"));
  if(prior)assert.deepEqual(prior.manifest,manifest,"Replay setup differs");
  fs.mkdirSync(folder,{recursive:true});
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
  try {
    const errors=[];
    // The viewer intentionally falls back to 2D on a module or GPU
    // failure. Report the original cause before the warm-up times out.
    let signalError;
    const failed=new Promise(resolve=>{signalError=resolve;});
    function recordError(message) {
      errors.push(message);
      signalError();
    }
    page.on("pageerror",e=>recordError(e.stack||e.message));
    page.on("console",m=>{
      if(/3D view unavailable|GL_INVALID|GL_OUT_OF_MEMORY|shader error|context lost|WebGL:.*INVALID|too many.*samplers|feedback loop/i.test(m.text()))
        recordError(m.text());
    });
    page.setDefaultTimeout(90000);
    await page.addInitScript(prepare,{epoch,seed});
    if(cfg.checkDetail)await page.addInitScript("window.checkDetail="+checkDetail.toString());
    const host="http://127.0.0.1:8195";
    // All resources are fulfilled from the checkout. No API, local server
    // or network access is needed during capture.
    await page.route("**/*",r=>{
      const url=new URL(r.request().url());
      if(url.origin!==host)return r.abort();
      const file=path.resolve(root,"."+(url.pathname==="/"?"/index.html":decodeURIComponent(url.pathname)));
      if(!file.startsWith(root+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())return r.abort();
      return r.fulfill({path:file});
    });
    if(cfg.control) {
      for(const [file,names] of [["broadcast",["trackside","tvFraming"]],["rollhoop",["onCar"]]]) {
        const module="/js/three/"+file+".js";
        const source=dir=>fs.readFileSync(path.join(dir,module),"utf8");
        const body=cameraControl(source(root),source(cfg.control),names);
        await page.route(host+module,r=>r.fulfill({contentType:"application/javascript",body}));
      }
    }
    await page.route(host+"/fixtures/pit-replay.json",r=>r.fulfill({body:input,contentType:"application/json"}));
    // Replace only the wall-clock feeder with an archive handle. Warming
    // up on the second snapshot guarantees an actual rewind at tick zero.
    await page.route(host+"/js/pit-replay.js",r=>{
      const original=fs.readFileSync(path.join(root,"js/pit-replay.js"),"utf8");
      const cue="  setTrack(data.track);";
      assert.ok(original.includes(cue),"Replay loader changed");
      return r.fulfill({contentType:"application/javascript",body:original.replace(cue,
        cue+"\n  window.archive=frames; ingest(structuredClone(frames[1])); return;")});
    });
    await page.goto(host+"/?broadcast=pit"+(cfg.gp ? "&grid=gp" : ""));
    await page.addStyleTag({content:"#tower,#card,#battle{visibility:hidden!important}"});
    await Promise.race([failed,page.waitForFunction(n=>window.archive && window.v3?.temporal?.frame>32 &&
      v3.cars.size===n && Array.from(v3.cars.values()).every(m=>m.lodMeshes?.[0].length),
      frames[0].c.length)]);
    assert.deepEqual(errors.slice(0,2),[]);
    await page.evaluate(()=>{window.park=true;});
    await page.waitForFunction(()=>!!window.step);
    await page.evaluate(setClock,{fps,seed,epoch});
    const grid=await page.evaluate(()=>Array.from(v3.cars,([id,m])=>[id,m.exhibition || null]));
    const teams=new Map(grid);
    if(cfg.gp) {
      assert.equal(grid.length,22);
      assert.ok(grid.every(([,team])=>team),"Exhibition paint did not load");
      assert.equal(new Set(grid.map(([,team])=>team)).size,11);
    } else assert.ok(grid.every(([,team])=>team===null),"Unexpected exhibition paint");
    const results=[];
    let start=0;
    for(const i of schedule(cfg)){
      // Yield to the event loop on long prerolls. No unrendered ticks
      // between motion clips, no extra frames written to the dataset.
      while(i-start>fps) {
        await page.evaluate(([first,last])=>window.advance(first,last,false),[start,start+fps-1]);
        assert.deepEqual(errors.slice(0,2),[]);
        start+=fps;
      }
      const {png,...frame}=await page.evaluate(([first,last])=>window.advance(first,last),[start,i]);
      assert.deepEqual(errors.slice(0,2),[]);
      assert.equal(frame.samples,i+1,"Expected one temporal sample for each Director tick");
      assert.deepEqual(frame.canvas,[width,height]);
      assert.deepEqual(frame.scene,frame.canvas);
      assert.equal(frame.cars,frames[0].c.length);
      if(prior)checkFrame(frame,prior.frames[results.length],cfg.lenses,teams.get(frame.driver));
      const name=String(i).padStart(5,"0")+".png";
      const pixels=Buffer.from(png,"base64");
      assert.ok(pixels.length>width*height/8,"Unexpectedly empty render");
      fs.writeFileSync(path.join(folder,name),pixels);
      results.push({...frame,file:name,sha256:createHash("sha256").update(pixels).digest("hex")});
      start=i+1;
    }
    if(prior)assert.equal(results.length,prior.frames.length);
    fs.writeFileSync(path.join(folder,"frames.json"),JSON.stringify({manifest,grid:cfg.gp?grid:null,frames:results},null,2)+"\n");
    const counts={};
    for(const f of results)counts[f.shot]=(counts[f.shot]||0)+1;
    console.log(race,track.name,counts);
  } finally {await page.close();}
}

async function main() {
  const { chromium } = require("playwright-core");
  const cfg=options(process.argv.slice(2));
  assert.notEqual(cfg.dir,cfg.base);
  const browser=await chromium.launch({channel:"chrome",args:["--enable-gpu","--mute-audio"]});
  try {for(const file of cfg.files)await record(browser,cfg,file);}
  finally {await browser.close();}
}
if(require.main===module)main().catch(e=>{console.error(e);process.exitCode=1;});
module.exports={checkFrame,checkDetail,options,cameraControl,schedule,record};
