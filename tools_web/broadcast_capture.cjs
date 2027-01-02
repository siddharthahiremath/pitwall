// Capture the canvas before the HUD is composited. Use only against a local
// server. No time, selection or weather switches are shipped with the app.
const {chromium}=require("playwright");
const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const arg=(name,def)=>process.argv.slice(2).find(a=>a.startsWith("--"+name+"="))?.slice(name.length+3)??def;
const port=Number(arg("port",8195)), width=Number(arg("width",1536)), height=Math.round(width*9/16);
const level=arg("level","high"), count=Number(arg("frames",1)), fps=Number(arg("fps",30));
const depth=process.argv.includes("--depth");
const directory=path.resolve(arg("out","captures"));
const baseline=arg("match","");
if(baseline)assert.notEqual(path.resolve(baseline),directory,"Keep the baseline in a separate directory");
const replay=path.resolve(arg("replay",path.join(__dirname,"../static/fixtures/pit-replay.json")));
const data=JSON.parse(fs.readFileSync(replay,"utf8"));
const setting=arg("setting",data.track.setting ?? "forest");
assert.ok(["city","forest"].includes(setting));
const grid=data.frames[0].c.every(row=>row[data.fields.indexOf("v")]===0);
const wet=data.frames[0].wx[1]>0;
const defaults=grid?["grid","profile","diffuser","pole"]:wet?["night","storm","box","wide"]:
  ["trackside","pack","side","front","tcam","chase","dusk"];
// Camera, car, shared clock in seconds, replay offset, optional fixed
// calibration station [forward, height, right, vertical FOV] in grid metres.
const angles={
  boulevard:["tv",1,4,4,[-8,4,3,58,65,10]],
  skyline:["tv",1,875,4,[5,77,-14,56,172,48]],
  grid:["tv",2,600,1.5,[15,1.23,15,11.6]], profile:["tv",2,600,1.5,[2,1.35,15,14]],
  diffuser:["tv",2,600,1.5,[-12,1.25,15,12]], pole:["tv",39,600,1.5],
  suspension:["tv",2,600,1.5,[9,0.78,7,8.6,1.56,0.35]],
  trackside:["tv",5,615,5.7],pack:["tv",1,584,1.8],side:["tv",3,540,12.9],
  front:["tv",2,485,10],tcam:["tcam",1,595,2.2],chase:["chase",5,615,12.3],
  onboard:["tcam",9,614,8.1],group:["tv",2,640,18.3],dusk:["tv",1,879,4.8],
  night:["tv",3,4,0.9],storm:["tcam",1,4,1.42],box:["auto",1,4,8.45],wide:["auto",15,4,16.65],
  ...JSON.parse(arg("angles","{}")),
};
const shots=arg("shots",defaults.join(",")).split(",");
assert.ok([width,fps,count,port].every(n=>Number.isInteger(n)&&n>0));
assert.ok(["low","medium","high","auto"].includes(level));
assert.ok(data.frames.length>1);
const duration=data.frames.at(-1).t-data.frames[0].t;
for(const name of shots){
  assert.ok(/^[\w-]+$/.test(name)&&Object.hasOwn(angles,name),"Unknown shot "+name);
  assert.ok(angles[name][3]+(count-1)/fps<=duration,"Clip would run beyond the replay");
}
fs.mkdirSync(directory,{recursive:true});

// Framing may change between renderers. Never let changes to the actual
// race, timing, resolution or driver selection masquerade as a visual win.
function validateMatch(name,current) {
  const previous=JSON.parse(fs.readFileSync(path.join(baseline,name+".json"),"utf8"));
  assert.equal(current.setting,previous.setting ?? "forest",name+" changed setting");
  for(const key of ["race","chunk","track","level","fps","options"])
    assert.deepEqual(current[key],previous[key],name+" changed "+key);
  assert.equal(current.frames.length,previous.frames.length,name+" changed frame count");
  current.frames.forEach((frame,i)=>{
    const ref=previous.frames[i], where=name+" frame "+i;
    for(const key of ["id","shot","cars","internal","output"])
      assert.deepEqual(frame[key],ref[key],where+" changed "+key);
    assert.ok(Math.abs(frame.time-ref.time)<1e-6,where+" changed simulation time");
    assert.ok(Math.abs(frame.speed-ref.speed)<0.01,where+" changed speed");
    assert.ok(frame.target.every((v,k)=>Math.abs(v-ref.target[k])<0.01),where+" changed car position");
  });
}

async function capture(browser) {
  const page=await browser.newPage({viewport:{width,height}});
  page.setDefaultTimeout(90000);
  const errors=[];
  const fault=message=>{
    if(errors.length>=5 || errors.includes(message))return;
    errors.push(message);
    console.error(message);
  };
  page.on("pageerror",e=>fault(e.stack||e.message));
  page.on("console",m=>{if(/GL_INVALID|GL_OUT_OF_MEMORY|shader error|context lost|WebGL:.*INVALID|too many.*samplers|feedback loop/i.test(m.text()))
    fault(m.text());});
  page.on("response",r=>{if(r.status()>=400 && /\.(webp|glb|js|bin|wasm|png|hdr)(?:\?|$)/.test(r.url()))fault(r.url());});
  await page.addInitScript(level=>{
    localStorage.pw_consent=JSON.stringify({v:1,media:false,analytics:false});
    localStorage.pw_gfx=JSON.stringify({level});
    localStorage.pw_quality="high";
    // Park only the 3D loop. Other UI callbacks continue to use browser RAF.
    const next=window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame=fn=>{
      if(window.captureStep===fn)return 0;
      if(fn.name==="loop"&&fn.toString().includes("composer.render()")&&window.pauseScene){
        window.captureStep=fn;
        return 0;
      }
      return next(fn);
    };
  },level);
  await page.route("**/fixtures/pit-replay.json",r=>r.fulfill({path:replay,contentType:"application/json"}));
  await page.route("**/js/pit-replay.js",async r=>{
    const original=await (await r.fetch()).text();
    const cue="  setTrack(data.track);";
    assert.ok(original.includes(cue),"Update the capture cue in playPitReplay");
    await r.fulfill({contentType:"application/javascript",body:original.replace(cue,
      cue+"\n  window.archive=frames; ingest(structuredClone(frames[0])); return;")});
  });
  await page.goto("http://127.0.0.1:"+port+"/?broadcast=pit&setting="+setting);
  await page.waitForFunction(()=>{
    // Keep the preset's render scale during warmup too. Compilation time
    // otherwise determines the resolution of the entire comparison.
    if (window.v3?.gov) v3.gov.at=performance.now();
    return window.archive && window.v3?.temporal?.frame>50 && v3.cars.size===22 &&
      Array.from(v3.cars.values()).every(m=>m.lodMeshes?.[0].length||m.lodMeshes?.[1].length);
  });
  await page.evaluate(()=>{window.pauseScene=true;});
  await page.waitForFunction(()=>!!window.captureStep);
  assert.equal(await page.evaluate(()=>!!v3.city?.city?.towers),setting==="city","Unexpected scenery");
  await page.evaluate(async ({fps,depth})=>{
    const {S,select,ingest}=await import("/js/store.js");
    const sunlight=v3.rig.update, liveTV=v3.trackside;
    let now=performance.now(), index, driver;
    performance.now=()=>now;
    window.prepare=([shot,id,seconds,offset,station])=>{
      driver=id;
      v3.rig.update=(_, ...args)=>sunlight(seconds,...args);
      v3.setCam(shot);
      select(id,shot==="auto"?"director":"user");
      if(shot==="auto")S.locked=null;
      v3.mbLast=null;
      v3.trackside=station ? (car,cars,pos)=>{
        const [x,h,z,fov,aimX=0,aimY=0.57]=station;
        return {station:pos.clone().set(pos.x+x,h,pos.z+z),target:pos.clone().set(pos.x+aimX,aimY,pos.z),fov};
      } : liveTV;
      index=0;
      while(index<archive.length && archive[index].t<archive[0].t+offset-2)index++;
      S.snaps.length=0;
      S.clock.init=false;
      S.opts.labels=false;
    };
    // Offline only. Read signed, linear view depth from the temporal resolve.
    // RG stores sqrt(metres) * 1024, B marks motion geometry. Remap it through
    // the same lens as the final image (before the wet visor refracts light).
    function readDepth(renderer,camera) {
      const gl=renderer.getContext(), prev=renderer.getRenderTarget();
      const rt=v3.temporal.history, {width:w,height:h}=rt;
      const rgba=new Float32Array(w*h*4);
      renderer.setRenderTarget(rt);
      try {gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,rgba);}
      finally {renderer.setRenderTarget(prev);}
      const map=document.createElement("canvas");
      map.width=w;map.height=h;
      const ctx=map.getContext("2d"), packed=ctx.createImageData(w,h);
      const barrel=v3.grade.uniforms.barrel.value;
      let valid=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
        const dx=x+0.5-w*0.5, dy=y+0.5-h*0.5;
        const k=1-barrel*(1-4*(dx*dx+dy*dy)/(w*w+h*h));
        const sx=Math.floor(w*0.5+dx*k),sy=h-1-Math.floor(h*0.5+dy*k);
        const z=rgba[4*(sy*w+sx)+3];
        const p=(y*w+x)*4;
        const value=Math.abs(z)>=camera.far*0.99?65535:Math.min(65534,Math.round(Math.sqrt(Math.abs(z))*1024));
        packed.data[p]=value>>8;
        packed.data[p+1]=value&255;
        packed.data[p+2]=z<0?255:0;
        packed.data[p+3]=255;
        if(value>0 && value<65535)valid++;
      }
      if(!valid)throw Error("Missing signed depth in temporal history");
      ctx.putImageData(packed,0,0);
      return map.toDataURL().split(",")[1];
    }
    window.draw=(at,save)=>{
      now+=1000/fps;
      const t=archive[0].t+at;
      while(index<archive.length&&archive[index].t<=t+S.netDelay)ingest(structuredClone(archive[index++]));
      if(S.selected!==driver)select(driver,"user");
      S.clock.rate=1;
      S.clock.offset=t+S.netDelay-now/1000;
      v3.gov.at=now;
      captureStep(now);
      if(!save)return;
      const {camera,renderer,composer}=v3.gfx;
      const c=v3.frameCar,canvas=renderer.domElement;
      return {time:t,id:c.id,shot:v3.audioShot,speed:c.v,fov:camera.fov,eye:camera.position.toArray(),
        target:[c.x,0,-c.y],internal:[composer.readBuffer.width,composer.readBuffer.height],
        output:[canvas.width,canvas.height],cars:v3.cars.size,
        pixels:canvas.toDataURL("image/jpeg",0.977).split(",")[1],
        range:depth ? readDepth(renderer,camera) : null};
    };
  },{fps,depth});
  for(const name of shots){
    const options=angles[name];
    await page.evaluate(opt=>{
      prepare(opt.cue);
      for(let i=-Math.ceil(0.8*opt.fps);i<0;i++)draw(Math.max(0,opt.cue[3]+i/opt.fps),false);
    },{cue:options,fps});
    const folder=count>1?path.join(directory,name):directory;
    fs.mkdirSync(folder,{recursive:true});
    if(depth)fs.mkdirSync(path.join(folder,"depth"),{recursive:true});
    const frames=[];
    for(let n=0;n<count;n++) {
      const {pixels,range,...meta}=await page.evaluate(t=>draw(t,true),options[3]+n/fps);
      assert.equal(meta.cars,22);
      assert.equal(meta.id,options[1]);
      const filename=(count===1?name:String(n).padStart(4,"0"))+".jpg";
      fs.writeFileSync(path.join(folder,filename),Buffer.from(pixels,"base64"));
      if(depth)fs.writeFileSync(path.join(folder,"depth",path.parse(filename).name+".png"),Buffer.from(range,"base64"));
      frames.push(meta);
    }
    console.log(name,frames[0].shot,frames[0].id,frames[0].speed,frames[0].internal,frames[0].output);
    const result={race:data.race,chunk:data.chunk,track:data.track.name,setting,level,fps,options,frames};
    if(baseline)validateMatch(name,result);
    fs.writeFileSync(path.join(directory,name+".json"),JSON.stringify(result,null,2)+"\n");
  }
  assert.deepEqual(errors.slice(0,5),[]);
}
(async()=>{
  const browser=await chromium.launch({channel:"chrome",args:["--enable-gpu","--mute-audio"]});
  try{await capture(browser);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
