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
