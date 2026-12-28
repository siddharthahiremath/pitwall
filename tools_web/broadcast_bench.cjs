// Run with Playwright and Chrome against a local server. Use a fresh profile
// and count actual TemporalPass frames, including camera cuts and resizes.
// node tools_web/broadcast_bench.cjs 'http://127.0.0.1:8193/?broadcast=pit' --mode=auto --seconds=27
// Add --dry=/tmp/dry.json for bake_pit_replay.py's local San Varo clip.
// Replay runs hold the lights at 4s (wet night) or 600s (dry noon) in
// this test page only. The browser still receives the actual game weather.
// --cpu=4 slows the browser main thread only. --uncapped tests throughput
// without vsync. Neither emulates a specific integrated GPU.
const { chromium } = require("playwright");
const path = require("node:path");
const option = (name, fallback) => process.argv.find(a=>a.startsWith("--"+name+"="))?.split("=")[1] ?? fallback;
const seconds=+option("seconds",8), cpu=+option("cpu",1), dpr=+option("dpr",1);
const uncapped=process.argv.includes("--uncapped");
const level=option("level","auto");
if (!["auto","low","medium","high"].includes(level)) throw new Error("Unknown rendering level");
const url = process.argv.slice(2).find(arg=>!arg.startsWith("--")) || "http://127.0.0.1:8193/?broadcast=pit";
const target=new URL(url);
const localReplay=["localhost","127.0.0.1","[::1]"].includes(target.hostname) && target.searchParams.get("broadcast")==="pit";
const dry=option("dry","");
if(dry && !localReplay) throw new Error("Use a local ?broadcast=pit page with --dry");
if(!Number.isFinite(seconds) || seconds<=0) throw new Error("Expected a positive duration");

async function benchmark(browser) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor:dpr });
  // A laptop can switch the browser from 60 Hz to 30 Hz on battery.
  // Record the blank page cadence separately from actual scene throughput.
  const idleHz = await page.evaluate(async () => {
    const next = () => new Promise(resolve => requestAnimationFrame(resolve));
    const start = await next();
    let now = start, frames = 0;
    while (now-start < 1000) {
      now = await next();
      frames++;
    }
    return +(1000*frames/(now-start)).toFixed(1);
  });
  if(cpu>1) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate",{rate:cpu});
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => {
    if (/GL_INVALID|GL_OUT_OF_MEMORY|Shader Error|context lost/i.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(level => {
    localStorage.pw_gfx = JSON.stringify({level});
    localStorage.pw_consent = JSON.stringify({ v:1, media:false, analytics:false });
    localStorage.pw_quality = "high";
  },level);
  if(dry) {
    await page.route("**/fixtures/pit-replay.json",route=>route.fulfill({path:dry,contentType:"application/json"}));
    // Use the identical decoder to feed older builds for A/B measurements.
    await page.route("**/js/pit-replay.js",route=>route.fulfill({
      path:path.resolve(__dirname,"../static/js/pit-replay.js"),contentType:"application/javascript",
    }));
  }
  await page.goto(url);
  console.log({cpu, uncapped, dpr, seconds, idleHz});
  await page.waitForFunction(() => window.v3?.mist && v3.cars.size && v3.temporal.frame > 90, null, { timeout: 90000 });
  if(localReplay) await page.evaluate(time=>{
    const rig=v3.rig,update=rig.update;
    rig.update=(_, ...args)=>update(time,...args);
  },dry?600:4);
  console.log(await page.evaluate(async () => {
    const { S } = await import("/js/store.js");
    const gl = v3.gfx.renderer.getContext();
    const debug = gl.getExtension("WEBGL_debug_renderer_info");
    const { prefs } = await import("/js/graphics.js");
    return { level:prefs.level, tier:prefs.tier, rain:S.latest.weather?.rain, gpu: debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL), cars: v3.cars.size, feed:S.latest.race.race_id || S.conn };
  }));
  const modes = option("mode","tv,chase,tcam,rear,heli,auto").split(",");
  if (process.argv.includes("--extra")) modes.push("cockpit","wheel");
  for (const cam of modes) {
    await page.evaluate(async ({cam,localReplay})=>{
      v3.setCam(cam);
      if(localReplay && cam!=="auto") (await import("/js/store.js")).select(1,"director");
    },{cam,localReplay});
    const sample = await page.evaluate(async seconds => {
      const {S}=await import("/js/store.js");
      const next = () => new Promise(resolve => requestAnimationFrame(resolve));
      const start = await next(), frame = v3.temporal.frame;
      let last = start, rendered = frame;
      const intervals = [], canvas = v3.gfx.renderer.domElement;
      const scene=()=>v3.racePass?.target || v3.gfx.composer.readBuffer;
      let minWidth=scene().width, minHeight=scene().height;
      const [id,car]=v3.cars.entries().next().value;
      const initial=car.g.position.clone();
      // A full loop or long pit stop can put the car back at its starting
      // position. Measure the furthest excursion during the sample.
      let maxDisplacement=0,lost=0,calls=0,tris=0,minCars=v3.cars.size;
      let windowStart=0,slowest=Infinity;
      const stamps=[start], pit=[], shots={};
      const info=v3.gfx.renderer.info, reset=info.autoReset;
      // An isolated stall can be invisible even at p99. Keep enough
      // context to locate its shot, replay timestamp and shader changes.
      let previousShot=v3.audioShot, programs=info.programs.length;
      let worst=null, longest=0;
      info.autoReset=false;
      info.reset();
      try {
        while (last-start < seconds*1000) {
          const t = await next();
          if (rendered === v3.temporal.frame) {
            if(t-last>5000) throw new Error("No rendered frames for five seconds");
            continue;
          }
          const current=v3.cars.get(id);
          if (current) maxDisplacement=Math.max(maxDisplacement,current.g.position.distanceTo(initial));
          intervals.push(t-last);
          stamps.push(t);
          while(t-stamps[windowStart+1]>=1000) windowStart++;
          if(t-stamps[windowStart]>=1000)
            slowest=Math.min(slowest,1000*(intervals.length-windowStart)/(t-stamps[windowStart]));
          if(S.latest.cars.some(c=>c.st==="boxed")) pit.push(t-last);
          const shot=v3.audioShot;
          shots[shot]=(shots[shot]||0)+1;
          if(t-last>longest) {
            longest=t-last;
            worst={ms:+longest.toFixed(1),at:+((t-start)/1000).toFixed(2),replay:S.latest.t,
              shots:[previousShot,shot],programDelta:info.programs.length-programs,
              calls:info.render.calls,triangles:info.render.triangles};
          }
          previousShot=shot; programs=info.programs.length;
          minCars=Math.min(minCars,v3.cars.size);
          calls+=info.render.calls; tris+=info.render.triangles; info.reset();
          const focus=v3.frameCar;
          if(focus && !v3.motion.uniforms.carNow.value.some(p=>
            Math.abs(p.x-focus.x)<0.01 && Math.abs(p.y+focus.y)<0.01)) lost++;
          minWidth=Math.floor(Math.min(minWidth,scene().width));
          minHeight=Math.floor(Math.min(minHeight,scene().height));
          rendered = v3.temporal.frame;
          last = t;
        }
      } finally {
        info.autoReset=reset;
      }
      function timing(set) {
        if(!set.length) return null;
        set.sort((a,b)=>a-b);
        const p=q=>+set[Math.floor(q*set.length)].toFixed(1);
        return {fps:+(1000*set.length/set.reduce((a,b)=>a+b,0)).toFixed(1),
          p95ms:p(0.95),p99ms:p(0.99),under30:set.filter(ms=>ms>33.6).length,frames:set.length};
      }
      return { ...timing(intervals),fps:+((rendered-frame)*1000/(last-start)).toFixed(1),
        minInternal:[minWidth,minHeight], endInternal:[Math.floor(scene().width),Math.floor(scene().height)], output:[canvas.width,canvas.height],
        maxDisplacementM:Math.round(maxDisplacement),minCars,lost,
        slowestSecond:Number.isFinite(slowest)?+slowest.toFixed(1):null,
        calls:Math.round(calls/intervals.length),triangles:Math.round(tris/intervals.length),
        pit:timing(pit),shots,worst };
    },seconds);
    console.log(cam, JSON.stringify(sample));
    if (sample.fps < 30) errors.push(cam+" averaged below 30 fps");
    if (localReplay && sample.minCars!==22) errors.push(cam+" lost part of the field");
    if (localReplay && sample.lost) errors.push(cam+" dropped the selected car from the motion data");
    // Read the actual canvas between rendering and presentation, outside
    // the timing window. A running RAF alone can't detect a black shader.
    const ok = await page.evaluate(() => new Promise(resolve => {
      const composer = v3.gfx.composer, render = composer.render;
      composer.render = function(...args) {
        render.apply(this,args);
        this.render = render;
        const gl = v3.gfx.renderer.getContext(), rgb = new Uint8Array(4);
        for (const u of [0.25,0.5,0.75]) {
          gl.readPixels(gl.drawingBufferWidth*u, gl.drawingBufferHeight*0.5,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
          if (rgb[0]+rgb[1]+rgb[2] > 0) return resolve(true);
        }
        resolve(false);
      };
    }));
    if (!ok) errors.push(cam+" returned a black frame");
  }
  if (errors.length) throw new Error(errors.slice(0,5).join("\n"));
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome", args: ["--enable-gpu",...(uncapped ? ["--disable-frame-rate-limit","--disable-gpu-vsync"] : [])] });
  try { await benchmark(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
