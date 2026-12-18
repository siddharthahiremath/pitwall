import test from "node:test";
import assert from "node:assert/strict";
import { trialCars } from "../static/js/trial-ghost.js";
import { ingest, phase } from "../static/js/store.js";

const header = {
  leader: { team: "pole", time: 10 },
  laps: 3,
  startS: 5,
  track: { length: 100 },
  ghost: [
    [0, 1, 2, 0, 0, 0, 0],
    [10, 5, 2, 100, 0.1, 1, 20],
    [20, 9, 2, 200, 0.2, 2, 20],
    [30, 1, 2, 300, 0, 3, 0],
  ],
};

test("ghost starts with the driver and follows the complete reference attempt", () => {
  const car = { id: 1, x: 1, y: 2, h: 0, t: 0, dist: 0, times: [] };
  const [driver, ghost] = trialCars(header, car);
  assert.equal(ghost.x, driver.x);
  assert.equal(ghost.y, driver.y);
  assert.deepEqual([driver.pos, ghost.pos], [1, 2]);

  car.t = 15;
  car.dist = 100;
  const [, halfway] = trialCars(header, car);
  assert.equal(halfway.x, 7);
  assert.equal(halfway.dist, 150);
  assert.equal(halfway.laps, 1);
  assert.equal(halfway.s, 55);
  assert.deepEqual([driver.pos, halfway.pos], [2, 1]);

  car.t = 25;
  car.dist = 260;
  const [, lastLap] = trialCars(header, car);
  assert.equal(lastLap.laps, 2);
  assert.deepEqual([driver.pos, lastLap.pos], [1, 2]);
});

test("finish order compares the complete trial durations", () => {
  const car = {
    id: 1,
    t: 30,
    dist: 300,
    times: [11, 12, 10],
    finishTime: 32,
  };
  let [driver, ghost] = trialCars(header, car);
  assert.deepEqual([driver.pos, ghost.pos], [2, 1]);
  assert.equal(driver.trialGap, "+2.000");

  car.finishTime = 28;
  [driver, ghost] = trialCars(header, car);
  assert.deepEqual([driver.pos, ghost.pos], [1, 2]);
  assert.equal(ghost.trialGap, "+2.000");
});

test("ghost is absent when there is no complete record trace", () => {
  const car = { times: [], t: 0 };
  assert.deepEqual(trialCars({ ghost: null }, car), [car]);
  assert.deepEqual(trialCars({ ghost: [[0]] }, car), [car]);
});

test("Time Trial frames expose the dedicated tt phase", () => {
  ingest({ t: 0, _full: 0, phase: "tt", speed: 1, cars: [], track_id: "tt" });
  assert.equal(phase(), "tt");
});
