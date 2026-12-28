"""Render the private guide with a synthetic track and no network."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_decision_overlay(tmp_path):
    js = Path(__file__).resolve().parents[2] / "static/js"
    (tmp_path / "ui").mkdir()
    shutil.copy(js / "ui/decisions.js", tmp_path / "ui")
    shutil.copy(js / "fmt.js", tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    shutil.copy(js / "store.js", tmp_path)
    shutil.copy(js / "pace.js", tmp_path)
    (tmp_path / "net.js").write_text("export const api = async () => globalThis.response;")
    subprocess.run(["node", "--input-type=module"], cwd=tmp_path, text=True, check=True, input="""
import assert from "node:assert/strict";
import { S, interpCars } from "./store.js";
import { startDecisions, invalidateDecisions, stopDecisions, decisionPanel, decisionFor, predictedPath, drawDecision, drawDecisionReadout } from "./ui/decisions.js";
globalThis.document = { body: {classList:{contains:()=>false}} };
S.auth = {user:"a",token:"t"};
S.car = {id:1,owner:"a",s:0,x:20,y:0,v:25,h:0};
S.selected = 1;
S.latest = {cars:[S.car]};
S.snaps = [0,1,2].map(i => ({t:i*.2, cars:[{...S.car,x:i*8,h:i*.8,v:40,slide:true}]}));
const sliding = interpCars(.3)[0];
assert.equal(sliding.motion.t,.3);
assert.equal(sliding.motion.yaw,0);
assert.equal(predictedPath(sliding,{steer:1}).at(-1)[1],0);
assert.ok(!S.snaps[1].cars[0].motion);
S.track = {length:400,centerline:[[0,0],[100,0],[100,100],[0,100]],s:[0,100,200,300],heading:[0,0,1.57,3.14]};
globalThis.response = {cars:{1:{intent:"<img>",line:2,target_speed:50,braking_distance:30}}};
startDecisions();
await new Promise(resolve=>setTimeout(resolve,0));
assert.ok(decisionPanel(S.car).includes("&lt;img&gt;"));
assert.ok(decisionPanel(S.car).includes("180 km/h"));
const starts = [];
const ctx = {save(){},restore(){},beginPath(){},setLineDash(){},stroke(){},lineTo(){},moveTo(...p){starts.push(p)}};
drawDecision(ctx, S.car, [], decisionFor(S.car), (x,y)=>[x,y]);
assert.deepEqual(starts[0],[23,2]);
assert.deepEqual(starts.at(-1),[50,0]);
// Both renderers use the same readout, including on a narrow viewport.
const labels = [];
const panel = {...ctx, canvas:{clientWidth:390,clientHeight:840},
  setTransform(){},arcTo(){},closePath(){},fill(){},
  fillText(text,x,y,width){ labels.push(text); assert.ok(x>=0 && x+width<=390 && y<=840); }};
drawDecisionReadout(panel, {intent:"Pass",steer:-.2,throttle:.8,brake:0}, 390, 820);
assert.deepEqual(labels, ["Pass", "Right 20%   Gas 80%   Brake 0%"]);
// Measured motion takes priority over an impossible high-speed full-lock arc.
const straight = {x:0,y:0,h:0,v:50,motion:{direction:0,yaw:0,acceleration:-20}};
const [px,py] = predictedPath(straight,{steer:1}).at(-1);
assert.ok(Math.abs(px - 22.5) < 1e-6 && py === 0);
assert.ok(predictedPath({...straight,motion:{direction:Math.PI,yaw:0,acceleration:0}},{}).at(-1)[0] < 0);
assert.ok(predictedPath({...straight,v:10},{}).at(-1)[0] <= 2.500001);
globalThis.response = {cars:{1:{t:3.1,frames:[
  {t:3,steer:.4,brake:1,throttle:0,intent:"Brake",braking_distance:20},
  {t:3.1,steer:-.4,brake:0,throttle:1,intent:"Pass"}
]}}};
startDecisions();
await new Promise(resolve=>setTimeout(resolve,0));
const displayed = { ...S.car, noSteering:true, str:0, thr:.6, motion:{t:3.04} };
const exact = decisionFor(displayed);
assert.equal(exact.intent,"Brake");
assert.equal(exact.steer,.4);
assert.equal(exact.throttle,0);
assert.equal(exact.braking_distance,19);
assert.equal(globalThis.response.cars[1].frames[0].braking_distance,20);
assert.equal(decisionFor({...displayed,motion:{t:2.9}}),null);
assert.equal(decisionFor({...displayed,motion:{t:4}}),null);
assert.equal(decisionFor({...displayed,motion:{t:3.12}}).intent,"Pass");
S.latest={pitReplay:true};
assert.equal(decisionFor(displayed),null);
S.latest={cars:[S.car]};
invalidateDecisions();
assert.equal(decisionFor(S.car),null);
assert.ok(decisionPanel(S.car).includes("Private · On"));
S.auth.token = "other";
invalidateDecisions();
assert.equal(decisionFor(S.car),null);
const other = {...S.car,id:2,owner:"other"};
S.latest = {cars:[other]};
assert.ok(decisionPanel(other).includes("Only other can view this car"));
S.latest.cars.push(S.car);
assert.ok(decisionPanel(other).includes("Follow my bot"));
assert.ok(!decisionPanel(other).includes("&lt;img&gt;"));
S.auth.user = null;
assert.ok(decisionPanel(other).includes("Sign in"));
stopDecisions();
assert.equal(decisionFor(S.car),null);
""")
