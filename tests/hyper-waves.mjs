import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
const source = await readFile(new URL("../static/js/three/waves.js", import.meta.url));
const { Waves, TyreWake, RainField, flyDrop, Splash } = await import("data:text/javascript;base64," + source.toString("base64"));
const w = new Waves(64);
w.center(12, -9);
w.impact(12, -9, 1);
assert.equal(w.height.reduce((a,b) => a+b), 0);
for (const [x,z] of [[12.4,-9.1],[11.7,-8.8],[12,-9]]) {
  w.center(x,z);
  assert.equal(w.height[(-90-w.z)*64 + 120-w.x], -1);
}
for (let i = 0; i < 8; i++) w.advance(1/60);
assert.ok(Math.abs(w.height[32*64 + 35]) > 0.005);
assert.ok(w.slopes.some(x => x !== 128));
for (let i = 0; i < 180; i++) w.advance(1/60);
assert.ok(w.slopes.every(x => x === 128));
w.impact(12, -9, 1);
w.center(-80, 90);
w.advance(1/30);
assert.ok(w.slopes.every(x => x === 128));

const trail = new TyreWake();
const sample = (ahead, lateral, channel) =>
  trail.data[2 * ((ahead + 16) * 4 * trail.width + 128 + lateral * 8) + channel];
trail.record(27, 1, 39, 1, 1, 0, 70);
trail.draw(0, 0, 0, 0);
assert.equal(sample(31, 1, 0), 0);
assert.ok(sample(38, 1, 0) > 180);
assert.ok(sample(38, 1.25, 1) > 80);
trail.draw(32, 0, 0, 0.05);
assert.ok(sample(6, 1, 0) > 0);
assert.ok(sample(6, 1.5, 1) > sample(6, 1.25, 1));
trail.draw(32, 0, 0, 0.11);
assert.ok(trail.data.every(x => !x));
assert.equal(trail.paths.length, 0);

const pools = new Waves(32);
pools.center(0, 0);
const divided = x => x === 0 ? 0 : 1;
pools.setWater(divided, 1);
assert.equal(pools.impact(0, 0, 1), 0);
pools.impact(-0.1, 0, 1);
for (let i = 0; i < 10; i++) pools.advance(1/60);
assert.ok(pools.height.some(h => h !== 0));
assert.ok(pools.height.every((h,i) => i % 32 < 16 || h === 0));
pools.setWater(divided, 0);
assert.ok(pools.height.every(h => h === 0));

// A stationary wave grid must observe the next drying-line update.
const flat=()=>0.46;
const traffic={texture:{version:1},clearing:()=>0};
pools.setWater(flat,1,traffic);
assert.ok(pools.depth[16*32+16]>0);
traffic.clearing=x=>x>=0 ? 0.45 : 0;
traffic.texture.version++;
pools.setWater(flat,1,traffic);
assert.equal(pools.depth[16*32+16],0);
assert.ok(pools.depth[16*32+1]>0);

const drop = {x:0,y:2,z:0,vx:5,vy:1,vz:-3,drag:2,mass:1};
const split = {...drop};
flyDrop(drop, .1, 3, 2);
for (let i = 0; i < 2; i++) flyDrop(split, .05, 3, 2);
for (const key in drop) assert.ok(Math.abs(drop[key]-split[key]) < 1e-10);

const field = new RainField(2, () => .5);
const eye = {x:0,y:1,z:0};
field.update(eye, 1, 0, 0, 0);
Object.assign(field.drops[0], {y:.1,vy:-6,vx:2});
const hits = [];
field.update(eye, 1, .05, 0, 0, {impact(...args){ hits.push(args); }});
assert.equal(hits.length, 1);
assert.ok(hits[0][0] > 0 && hits[0][0] < .1 && hits[0][2] > 0);
assert.equal(field.positions[1], 14);
assert.ok(field.positions[10] > field.positions[7]);

function splashRun(speed, depth) {
  const sheet = new Splash();
  sheet.launch(0, 0, 0, 1, speed, depth, () => .5);
  const spray = { list: [], cap: 100 };
  const indices = new Uint16Array(144);
  let peak = 0, impacts = 0, detached = 0, previous = 144;
  const water = { impact(x,z,power) { assert.ok(power > 0); impacts++; } };
  for (let frame = 0; frame < 120; frame++) {
    const count = sheet.advance(1/60, 0, 0, water, indices, 0, 0, spray);
    assert.ok(count <= previous);
    if (!frame) assert.equal(count, 144);
    previous = count;
    for (const a of sheet.points) peak = Math.max(peak, a.y);
    for (const a of spray.list) {
      detached++;
      for (let i = 0; i < 120 && flyDrop(a, 1/60, 0, 0, water); i++) {}
    }
    spray.list.length = 0;
  }
  assert.equal(impacts, sheet.points.length);
  assert.equal(previous, 0);
  return {peak, detached};
}
const fastSplash = splashRun(80, 1);
assert.ok(fastSplash.detached > 0);
assert.ok(fastSplash.peak > splashRun(40, 1).peak);
assert.ok(fastSplash.peak > splashRun(80, .35).peak);

// A half-cell contact must be symmetric across the sample boundary.
const radial = new Waves(64);
radial.center(0, 0);
const origin = 32 * 64 + 32;
radial.impact(.05, 0, 1);
assert.equal(radial.height[origin], radial.height[origin+1]);
radial.reset();
radial.impact(0, 0, 1);
for (let i = 0; i < 10; i++) radial.advance(1/60);
// Compare the leading crest at two points exactly 50 cm from impact.
const axial = radial.height[origin+5], oblique = radial.height[origin+3*64+4];
assert.ok(axial > 0 && Math.abs(axial - oblique) < .1 * axial);
