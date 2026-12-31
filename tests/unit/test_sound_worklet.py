"""The field engine sound (static/js/sound/engine-worklet.js + fleet.js), rendered offline in node by
tools_web/engine_render.mjs: the engine sings at its firing frequency, Doppler bends pitch by exactly the
moving-source amount, a passing car crosses from one ear to the other, a 22-car pack stays out of clipping and
cheap enough for the audio thread, and the per-frame packing gives each car a stable slot, detail level and shift cues."""
import json
import os
import shutil
import subprocess

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
NODE = shutil.which("node")
RENDER = os.path.join(ROOT, "tools_web", "engine_render.mjs")
FLEET = os.path.join(ROOT, "static", "js", "sound", "fleet.js")

PACK_JS = r"""
const { packField, makeFieldState, STRIDE, FIELDS } = await import(process.argv[2]);
const F = Object.fromEntries(FIELDS.map((k, i) => [k, i]));
const L = (cut = false) => ({ x: 0, y: 1.7, z: 0, fx: 0, fy: 0, fz: -1, ux: 0, uy: 1, uz: 0, cut });
const st = makeFieldState({ full: 2, total: 4 });
const cars = [];
for (let i = 0; i < 6; i++) cars.push({ id: "c" + i, x: 20 + i * 40, y: 10, h: 0, v: 40, thr: 1 });
cars.push({ id: "far", x: 5000, y: 0, h: 0, v: 80, thr: 1 });
const out = {};
let m = packField(st, cars, L(), 1 / 30, 0, "c5");
const row = (m, id) => { for (let i = 0; i < m.n; i++) if (m.a[i * STRIDE + F.seed] === st.cars.get(id)?.seed) return Array.from(m.a.subarray(i * STRIDE, (i + 1) * STRIDE)); return null; };
out.n = m.n;
out.detail = Object.fromEntries(["c0", "c1", "c2", "c3", "c4", "c5", "far"].map((id) => [id, row(m, id) ? row(m, id)[F.detail] : null]));
out.slots1 = Object.fromEntries([...st.cars].map(([id, c]) => [id, c.slot]));
out.c0 = row(m, "c0");
// accelerate c0 through a gear: an upshift cue for its slot
cars[0] = { ...cars[0], v: 52 };
m = packField(st, cars, L(), 1 / 30, 1 / 30, "c5");
out.ev = m.ev; out.c0slot = st.cars.get("c0").slot;
out.slots2 = Object.fromEntries([...st.cars].map(([id, c]) => [id, c.slot]));
// a car to the right of a listener looking down -z: pan > 0; ahead: front > 0
out.pan = row(m, "c0")[F.pan]; out.front = row(m, "c0")[F.front];
// c0 drives off (+x) away from the listener: moving apart, vr > 0
out.vr = row(m, "c0")[F.vr];
out.snap = packField(st, cars, L(true), 1 / 30, 2 / 30, "c5").snap;
// cars that vanish give their slot back after 2 s
m = packField(st, [], L(), 1 / 30, 5, "c5");
out.freed = m.free.length; out.left = st.cars.size;
// The onboard voice must use the same clock and drivetrain as the dash.
// After a seek, a stale rig should fall back to the road-speed estimate.
const rig = { onKerb: true, g: { visible: true, position: { y: 6 } }, transmission: { gear: 3, rpm: 11345, clock: 12 } };
const listener = { ...L(), rigs: new Map([["c0", rig]]), clock: 12.05 };
for (const key of ["driven", "stale"]) {
  m = packField(st, cars, listener, 1 / 30, 6, "c0");
  out[key] = [row(m, "c0")[F.gear], row(m, "c0")[F.rpm], row(m, "c0")[F.surf]];
  listener.clock = 3;
}
console.log(JSON.stringify(out));
"""


def node(*args, **kw):
    if NODE is None:
        pytest.skip("node is not installed")
    r = subprocess.run([NODE, *args], capture_output=True, text=True, timeout=180, cwd=ROOT, **kw)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout.strip().splitlines()[-1])


@pytest.fixture(scope="module")
def snd():
    return node(RENDER, "json")


@pytest.fixture(scope="module")
def pack(tmp_path_factory):
    tmp = tmp_path_factory.mktemp("fleet")
    (tmp / "pack.mjs").write_text(PACK_JS)
    from pathlib import Path
    return node(str(tmp / "pack.mjs"), Path(FLEET).as_uri())


def test_the_engine_fires_at_rpm_over_20(snd):
    v = snd["onboard"]["v6"]   # 4th gear: tops out at 60 m/s and 12,000 rpm
    rpm = 12000 * v / 60
    assert abs(snd["onboard"]["f6"] - rpm / 20) < rpm / 20 * 0.03


def test_onboard_is_loud_but_finite(snd):
    o = snd["onboard"]
    assert o["finite"] and 0.08 < o["rms"] < 0.4 and o["peak"] < 2.5


def test_a_fly_by_bends_pitch_like_a_real_one(snd):
    f = snd["flyby"]
    base = 12000 * 82 / 95 / 20             # 7th gear at 82 m/s
    assert abs(f["approach"] / base - 343 / (343 - 82)) < 0.03
    assert abs(f["leave"] / base - 343 / (343 + 82)) < 0.03


def test_a_fly_by_crosses_from_left_to_right_and_swells_as_it_passes(snd):
    f = snd["flyby"]
    assert f["lBefore"] > 3 * f["rBefore"] and f["rAfter"] > 3 * f["lAfter"]
    assert f["near"] > 10 * max(f["far"], 1e-6)


def test_a_full_pack_does_not_clip(snd):
    assert snd["pack"]["finite"] and snd["pack"]["peak"] < 1.2


def test_22_cars_fit_the_audio_thread():
    b = node(RENDER, "bench")
    assert b["msPerSec"] < 450, b   # under half a core even on a slow CI box (~120 ms on a dev machine)


def test_each_car_gets_a_stable_slot_and_a_detail_level(pack):
    d = pack["detail"]
    assert d["c5"] == 2                      # the car on screen is always in full detail
    assert d["c0"] == 2                      # nearest
    assert sorted(d.values(), key=lambda x: (x is None, x)).count(1) >= 1
    assert d["far"] is None                  # out of earshot: not even sent
    assert pack["n"] == 4
    assert pack["slots1"] == {k: v for k, v in pack["slots2"].items() if k in pack["slots1"]}


def test_audio_reads_the_onboard_transmission_until_a_seek(pack):
    assert pack["driven"] == [3, 11345, 1]
    assert pack["stale"] == [4, 10400, 0]


def test_an_upshift_sends_a_cut_cue(pack):
    assert pack["ev"] == [[pack["c0slot"], 1]]


def test_where_the_car_is_from_the_listener(pack):
    assert pack["pan"] > 0 and pack["front"] > 0
    assert pack["vr"] > 0
    assert pack["snap"] is True


def test_cars_that_leave_give_their_slots_back(pack):
    assert pack["freed"] == 4 and pack["left"] == 0


def test_camera_mics_weather_and_cuts():
    """Real-time and compatibility paths use the same voice renderer."""
    from pathlib import Path
    js = r"""
import assert from "node:assert/strict";
const { packField, makeFieldState, FIELDS } = await import(process.argv[1]);
const { RaceMix } = await import(new URL("./engine.js", process.argv[1]));
const car = {id:2, h:0, x:1.2, y:0, v:72, thr:1, brk:0, lat:0, st:"track"};
const L = {x:0,y:1,z:0,fx:1,fy:0,fz:0,ux:0,uy:1,uz:0,cut:true,halfWidth:7.5,kerb:1.4};
function frame(mount,wet,c=car) {
  return {t:"f",...packField(makeFieldState(),[c],{...L,mount,wet},1/30,0,c.id)};
}
const field=(m,name)=>m.a[FIELDS.indexOf(name)];
const cockpit=frame(2,0);
assert.equal(field(cockpit,"pan"),0);
assert.equal(field(cockpit,"pitch"),1);
assert.equal(field(cockpit,"vr"),0);
assert.ok(field(frame(0,0),"pitch")<1);
assert.equal(field(frame(1,0,{...car,lat:-7}),"surf"),1);
assert.equal(field(frame(1,0,{...car,lat:10}),"surf"),2);
assert.equal(field(frame(1,0,{...car,lat:42,st:"pit_in"}),"surf"),0);
for(const sr of [44100,48000,96000]) {
  const sample=m=>{
    const mix=new RaceMix(sr), left=new Float32Array(4096), right=new Float32Array(4096);
    mix.receive(m,0);
    mix.render(left,right,null,0);
    assert.ok(left.every(Number.isFinite) && right.every(Number.isFinite));
    const tail=new Float32Array(8192);
    mix.receive({t:"mute"},0.12);
    mix.render(tail,new Float32Array(8192),null,0.12);
    assert.ok(tail.slice(-128).every(v=>Math.abs(v)<0.002));
    return left;
  };
  const a=sample(cockpit);
  assert.ok(a.some(v=>Math.abs(v)>0.08));
  assert.notDeepEqual(a,sample(frame(2,0.95)));
  assert.notDeepEqual(a,sample(frame(3,0)));
}
console.log(JSON.stringify(true));
"""
    assert node("--input-type=module", "-e", js, Path(FLEET).as_uri())


def test_sustained_revs_and_road_effects():
    from pathlib import Path
    js = r"""
import assert from "node:assert/strict";
const { packField, makeFieldState } = await import(process.argv[1]);
const { RaceMix, F } = await import(new URL("./engine.js", process.argv[1]));
const { plankContact, plankSparks } = await import(new URL("../road-contact.js", process.argv[1]));
const car = {id:7, x:9, y:0, h:0, v:95, thr:1, st:"track", surf:"asphalt"};
const L = {x:9,y:1,z:0,fx:1,fy:0,fz:0,ux:0,uy:1,uz:0,mount:1};
const frame=(c,l=L)=>({t:"f",...packField(makeFieldState(),[c],l,1/30,0,c.id)});
const scrape=plankContact(car);
assert.ok(scrape>0 && scrape<=1);
assert.equal(frame(car).a[F.plank],Math.fround(scrape));
for(const patch of [{inPit:true},{st:"boxed"},{surf:"grass"},{v:30}])
  assert.equal(plankContact({...car,...patch}),0);
let count=0;
plankSparks(car,1/30,(x,y,vx,vy,life)=>{
  assert.ok(x<car.x && vx>0 && vx<car.v && life>0 && life<=0.4);
  count++;
});
assert.ok(count>0 && count<=7);

// 13 ms RMS windows resolve the old 14 Hz ignition cuts. Compare the
// 90th and 10th percentiles after the filters have settled.
const mix=new RaceMix(48000), levels=[];
const steady=frame({...car,x:0});
for(let i=0;i<180;i++) {
  const t=i/75, left=new Float32Array(640);
  mix.receive(steady,t);
  mix.render(left,new Float32Array(640),null,t);
  if(i>=30) levels.push(left.reduce((sum,x)=>sum+x*x,0));
}
levels.sort((a,b)=>a-b);
const spread=10*Math.log10(levels[135]/levels[15]);

const wet={...L,wet:0.9,puddles:new Map([[car.id,0.8]])};
const slide=frame({...car,slide:true,surf:"kerb"},wet);
mix.receive(slide,2.4);
const motor=mix.voices[0];
assert.ok(motor.splash>0.79);
mix.render(new Float32Array(4800),new Float32Array(4800),null,2.4);
mix.receive(slide,2.5);
assert.ok(motor.splash<0.4 && motor.squeal>0 && motor.kerb>0 && motor.spray>0);
console.log(JSON.stringify({spread}));
"""
    assert node("--input-type=module", "-e", js, Path(FLEET).as_uri())["spread"] < 3


DRS_JS = r"""
import assert from "node:assert/strict";
const { packField, makeFieldState } = await import(process.argv[1]);
const { RaceMix, F, STRIDE } = await import(new URL("./engine.js", process.argv[1]));
const SR=48000, FPS=30;
const mic=(x,own=true)=>({x,y:own?1.1:2.5,z:0,fx:1,fy:0,fz:0,ux:0,uy:1,uz:0,mount:own?1:0});
const car=(drsOpen,more)=>({id:7,x:0,y:0,h:0,v:80,thr:1,brk:0,st:"track",surf:"asphalt",drsOpen,...more});
"""


def test_the_drs_flap_is_heard_once_per_real_change():
    from pathlib import Path
    js = DRS_JS + r"""
let st, t;
const start=()=>{ st=makeFieldState(); t=100; };
// one car for `secs`; state(i) gives its patch in frame i. -> the DRS cues sent, the last flap value, the last packet
function drive(secs,state,l={}) {
  const cues=[]; let m;
  for(let i=0;i<secs*FPS;i++) {
    t+=1/FPS;
    m=packField(st,[].concat(state(i)),{...mic(0),...l},1/FPS,t,7);
    if(!m.snap) cues.push(...m.ev.filter(e=>Math.abs(e[1])===2).map(e=>e[1]));
  }
  return {cues,flap:m.n?m.a[F.drs]:null,m};
}
start();
let r=drive(1,()=>car(true));                       // joined with the flap already open
assert.deepEqual([r.cues,r.flap],[[],1]);
assert.deepEqual(drive(1,()=>car(false)).cues,[-2]);
assert.deepEqual(drive(1,()=>car(true)).cues,[2]);
assert.deepEqual(drive(1,()=>car(false,{drs:100})).cues,[-2]);   // the flag beats a value that is a second old
r=drive(3,i=>car(i%2===0));                         // chatter: the first change, then quiet
assert.deepEqual(r.cues,[2]);
assert.deepEqual(drive(3,i=>car(i%30<15)).cues,[]); // also at Low quality's two frames a second
r=drive(1,()=>car(false));                          // it comes to rest shut: the air follows, no late thunk
assert.deepEqual([r.cues,r.flap],[[],0]);
assert.deepEqual(drive(1,()=>car(true)).cues,[2]);

start();                                            // a state without the flag: 0..100
drive(1,()=>car(undefined,{drs:0}));
r=drive(2,i=>car(undefined,{drs:i%2?45:35}));       // wobbling round the threshold
assert.deepEqual(r.cues,[2]);
r=drive(1,()=>car(undefined,{drs:60}));
assert.deepEqual(r.cues,[]); assert.ok(Math.abs(r.flap-0.6)<1e-6);
assert.deepEqual(drive(1,()=>car(undefined,{})).cues,[-2]);

start(); drive(1,()=>car(false));
t+=30;                                              // a paused tab
assert.deepEqual(drive(1,()=>car(true)).cues,[]);
assert.deepEqual(drive(1/FPS,()=>car(false),{cut:true}).cues,[]);   // changed across a camera cut
assert.deepEqual(drive(1,()=>car(false)).cues,[]);
drive(1,()=>car(true)); drive(0.2,()=>car(false));  // chatter just before a cut is not played after it
assert.equal(drive(1/FPS,()=>car(true),{cut:true}).flap,1);
assert.deepEqual(drive(1,()=>car(true)).cues,[]);
assert.deepEqual(drive(1,()=>car(false,{v:0,st:"boxed"})).cues,[]); // reset in the box
drive(1,()=>car(true));
assert.equal(drive(3,()=>[]).m.n,0);                // retired with it open, then back
assert.equal(st.cars.size,0);
assert.deepEqual(drive(1,()=>car(true)).cues,[]);

const { decodeReplay } = await import(new URL("../pit-replay.js", process.argv[1]));   // archived as 0..1
const old=decodeReplay({track:{},cars:{7:{id:7}},fields:["id","drs"],frames:[{t:1,wx:[0,0],c:[[7,1]]}]})[0].cars[0];
start(); drive(1,()=>car(undefined));
assert.deepEqual(drive(1,()=>car(undefined,{drs:old.drs})).cues,[2]);

// A full field opening together: only voices in full detail near the microphone play the mechanism.
start();
const field=open=>Array.from({length:22},(_,i)=>car(open,{id:7+i,x:-i*12}));
const mix=new RaceMix(SR);
mix.receive({t:"f",...drive(1,()=>field(false)).m},0);
const m=drive(1/FPS,()=>field(true)).m;
mix.receive({t:"f",...m},0);
assert.equal(m.ev.filter(e=>e[1]===2).length,22);
const busy=mix.voices.filter(v=>v?.clack===0).length;
assert.ok(busy>=1 && busy<=9,busy);
mix.receive({t:"f",...m,ev:[]},0);
mix.receive({t:"f",...m,ev:[[0,0],[0,1],[0,-1]]},0);  // gear cues do not move the flap
assert.notEqual(mix.voices[0].clack,0);
console.log(JSON.stringify(true));
"""
    assert node("--input-type=module", "-e", js, Path(FLEET).as_uri())


def test_the_drs_flap_sits_under_the_engine_and_thins_the_wind():
    """Two renders with the same noise, with and without DRS: the difference is what DRS adds or takes away."""
    from pathlib import Path
    js = DRS_JS + r"""
function run(kmh,open,{own=true,back=0,gone=9,drs=true}={}) {
  const mix=new RaceMix(SR), st=makeFieldState(), out=new Float32Array(3*SR), B=160;
  for(let i=0;i<out.length;i+=B) {
    const t=i/SR;
    if(i%(SR/FPS)===0) {
      const x=t*kmh/3.6, shut=t>=2;
      const cars=t<gone ? [car(drs && open(t),{x,v:kmh/3.6,thr:shut?0:1,brk:shut?1:0})] : [];
      mix.receive({t:"f",...packField(st,cars,{...mic(x-back,own),cut:!i},1/FPS,t,7)},t);
    }
    mix.render(out.subarray(i,i+B),new Float32Array(B),null,t);
  }
  return out;
}
const cut=(x,a,b)=>x.subarray(Math.round(a*SR),Math.round(b*SR));
const peak=(x,a,b)=>cut(x,a,b).reduce((m,v)=>Math.max(m,Math.abs(v)),0);
const rms=(x,a,b)=>Math.sqrt(cut(x,a,b).reduce((s,v)=>s+v*v,0)/((b-a)*SR));
const mean=(x,a,b)=>cut(x,a,b).reduce((s,v)=>s+v,0)/((b-a)*SR);
function low(x,hz) { const k=1-Math.exp(-2*Math.PI*hz/SR); let a=0,b=0; return x.map(v=>{ a+=k*(v-a); b+=k*(a-b); return b; }); }
const use=t=>t>=1 && t<2;
const pair=(kmh,o)=>{ const on=run(kmh,use,o), off=run(kmh,use,{...o,drs:false}); return {on,off,d:on.map((v,i)=>v-off[i])}; };
const hold=[];
for(const kmh of [200,320]) {
  const {on,off,d}=pair(kmh), engine=peak(off,0.5,1);
  assert.equal(peak(d,0,1),0);                          // nothing before the flap moves
  assert.ok(peak(d,1,1.01)>0.2*engine);                 // the latch, at once
  assert.ok(peak(d,1.04,1.09)>1.3*peak(d,1.025,1.04));  // then the flap on its stop
  assert.ok(peak(d,2.05,2.1)>1.5*peak(d,2,2.045));      // closing lands later and firmer
  assert.ok(peak(low(d,300),2.05,2.12)>2*peak(low(d,300),1,1.15));
  assert.ok(peak(d,1,1.25)<1.5*engine && peak(d,2,2.3)<1.7*engine);
  assert.ok(peak(on,0,3)<1.15*peak(off,0,3) && peak(on,0,3)<0.6);   // the mix gets no louder, nothing clips
  assert.ok(rms(d,1.3,2)<0.3*rms(off,1.3,2));           // held open: a shade of wind, not a hiss
  assert.ok(Math.abs(mean(d,1,1.3))<0.003 && Math.abs(mean(d,2,2.3))<0.003);
  assert.ok(peak(d,2.6,3)<0.001*engine);                // and all of it is over
  hold.push(rms(d,1.3,2));
  // less low roar, and nothing papery: noise from a click or the open wing would sit above 3 kHz
  const top=(x,a,b)=>{ const l=low(x,3000); return rms(x.map((v,i)=>v-l[i]),a,b); };
  for(const [a,b] of [[1,1.25],[2,2.3]]) assert.ok(top(d,a,b)<0.45*rms(d,a,b),[kmh,a,top(d,a,b)/rms(d,a,b)]);
  assert.ok(rms(low(on,90),1.3,2)<0.95*rms(low(off,90),1.3,2));
  assert.ok(top(on,1.3,2)<1.02*top(off,1.3,2));
}
assert.ok(hold[1]>1.8*hold[0]);                         // grows with speed
// Behind the car the mechanism fades faster than the engine; by 150 m it is gone.
const share=back=>{ const {off,d}=pair(320,{own:false,back}); return peak(d,1,1.8)/peak(off,0.5,1); };
const near=share(7), mid=share(40), far=share(150);
assert.ok(near>0.4 && mid<0.6*near && far<0.1*near,[near,mid,far]);
// Two openings differ, and a car that vanishes mid-click goes quiet without a step.
const twice=t=>(t>=0.7 && t<1.4) || t>=2.1, a=run(320,twice), b=run(320,twice,{drs:false});
const d=a.map((v,i)=>v-b[i]), one=cut(d,0.7,0.8), two=cut(d,2.1,2.2);
assert.ok(rms(one,0,0.1)>0.01);
assert.ok(rms(one.map((v,i)=>v-two[i]),0,0.1)>0.2*rms(one,0,0.1));
const lost=run(320,use,{gone:1.05});
assert.ok(peak(lost,1.3,3)<1e-3 && peak(lost,1.05,1.1)<=1.2*peak(lost,0.5,1));
console.log(JSON.stringify(true));
"""
    assert node("--input-type=module", "-e", js, Path(FLEET).as_uri())


def test_the_electric_motor_sings_when_it_drives_and_growls_when_it_harvests():
    from pathlib import Path
    js = DRS_JS + r"""
function run(ers,brk=0) {
  const mix=new RaceMix(SR), st=makeFieldState(), out=new Float32Array(2*SR), B=160;
  for(let i=0;i<out.length;i+=B) {
    const t=i/SR;
    if(i%(SR/FPS)===0) mix.receive({t:"f",...packField(st,[car(false,{x:t*70,v:70,thr:brk?0:1,brk,ers:t<1?0:ers})],{...mic(t*70),cut:!i},1/FPS,t,7)},t);
    mix.render(out.subarray(i,i+B),new Float32Array(B),null,t);
  }
  return out;
}
const rms=(x,a,b)=>Math.sqrt(x.subarray(a*SR,b*SR).reduce((s,v)=>s+v*v,0)/((b-a)*SR));
const zero=(x,a,b)=>{ let n=0; for(let i=a*SR+1;i<b*SR;i++) n+=(x[i]>0)!==(x[i-1]>0); return n/2/(b-a); };
const drive=run(0), brake=run(0,1), diff=(a,b)=>a.map((v,i)=>v-b[i]);
const up=diff(run(120),drive), down=diff(run(-120,1),brake);
assert.equal(rms(up,0,1),0);
for(const [d,base] of [[up,drive],[down,brake]]) { const r=rms(d,1.3,2)/rms(base,1.3,2); assert.ok(r>0.06 && r<0.35,r); }   // heard, under the engine
assert.ok(zero(up,1.3,2)>1.3*zero(down,1.3,2),[zero(up,1.3,2),zero(down,1.3,2)]);
let step=0; for(let i=SR;i<1.1*SR;i++) step=Math.max(step,Math.abs(up[i]));      // it fades in, no click
assert.ok(rms(up,1,1.02)<0.6*rms(up,1.3,2) && step<4*rms(up,1.3,2));
console.log(JSON.stringify(true));
"""
    assert node("--input-type=module", "-e", js, Path(FLEET).as_uri())
