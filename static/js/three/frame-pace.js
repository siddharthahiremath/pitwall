// A 240 Hz display asks the page for 240 pictures a second. The graphics card draws them, but the processor has to walk
// the scene and issue every draw command for each one, so its load follows the frame rate, not the scene. Draw a whole
// fraction of the display's rate instead: every 3rd refresh at 240 Hz is an even 80 a second for a third of the work.

// Highest frame rate each choice accepts, a little over 100 and 75 so those displays stay at their own rate.
const CEILING = { smooth: Infinity, balanced: 104, saver: 78 };

/** Display refreshes per drawn frame: the smallest whole number that brings `hz` under the choice's ceiling. */
export function stride(hz, pace) {
  const cap = CEILING[pace] ?? CEILING.balanced;
  if (!(hz > 0) || cap === Infinity) return 1;
  return Math.max(1, Math.ceil(hz / cap - 1e-6));
}

const WINDOW = 40, NEAR = 0.12, SLACK = 5;

/** One per render loop. Call due() on every animation frame; it learns the display rate from the callbacks themselves. */
export function createPacer() {
  const ring = new Float64Array(WINDOW), sorted = new Float64Array(WINDOW);
  let count = 0, last = 0, period = 0, slower = 0, drawn = -Infinity, every = 1, steady = 0, slept = false, probed = -Infinity, awake = 0;
  // The display's period is the shortest gap that keeps turning up: a heavy frame only ever makes a gap a multiple of it.
  function learn() {
    sorted.set(ring);
    sorted.sort();
    const low = sorted[WINDOW / 10];
    let sum = 0, n = 0;
    for (const gap of sorted) if (Math.abs(gap - low) <= low * NEAR) { sum += gap; n++; }
    const seen = sum / n;
    if (!period || seen < period * (1 - NEAR / 2)) { period = seen; slower = steady = 0; }
    else if (seen > period * (1 + NEAR / 2)) {
      // Longer gaps alone are just a busy scene. Believe a slower display (the window moved to another monitor)
      // only when nearly every gap has been the same longer one for a few seconds.
      slower = n >= WINDOW * 0.8 ? slower + 1 : 0;
      if (slower >= 6) { period = seen; slower = steady = 0; }
    } else { period += (seen - period) * 0.2; slower = 0; steady++; }
  }
  return {
    /** Measured display rate in Hz, 0 until enough frames were seen. */
    get hz() { return period ? 1000 / period : 0; },
    get every() { return every; },
    due(now, pace) {
      const gap = now - last;
      last = now;
      // Hidden tabs and stalls say nothing about the display, and neither does a callback we slept until.
      if (slept) slept = false;
      else if (gap > 1 && gap < 100) {
        ring[count++ % WINDOW] = gap;
        if (count >= WINDOW && count % (WINDOW / 2) === 0) learn();
      }
      every = stride(period ? 1000 / period : 0, pace);
      // Half a refresh of slack: callback times wobble, and a late frame should not wait for a further refresh.
      if (every > 1 && now - drawn < period * (every - 0.5)) return false;
      drawn = now;
      return true;
    },
    /** Milliseconds from `clock` (performance.now()) that the loop should sleep before it asks for a callback again,
     *  0 to ask now. A skipped refresh still costs the browser a full callback round, so sleep through them and
     *  wake SLACK ms before the refresh that is due: a timer may be that late before the frame slips a refresh. */
    rest(clock) {
      // A first guess can be half the truth (frames longer than a refresh hide every other one): no sleeping,
      // which would hide the evidence, until the same rate has been measured three times running.
      if (every <= 1 || steady < 3) return 0;
      // Only back-to-back callbacks show the display's rate. Stay awake for a few every three seconds to keep it current.
      if (clock - probed > 3000) { probed = clock; awake = 12; }
      if (awake > 0) { awake--; return 0; }
      const ms = drawn + period * every - SLACK - clock;
      if (ms < 2) return 0;
      slept = true;
      return ms;
    },
  };
}
