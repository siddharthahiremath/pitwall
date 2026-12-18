// A solo worker can run faster than real time. Play its public frames on the
// normal broadcast clock, starting at pit exit even if the worker already finished.
import { S, ingest, setTrack, select } from "../store.js";
import { api } from "../net.js";
import { trialCars } from "../trial-ghost.js";
import { toastErr } from "./components.js";
import { mount as broadcast } from "./broadcast.js";

export async function mount(el, params, query) {
  const id = query.get("id") || "";
  const release = await broadcast(el);
  const frames = [];
  let header, team, color, closed = false, done = false, next = 0, timer, animation;
  let at = 0, cursor = 0, ended = false, last = performance.now(), lastError = "";
  const show = (reset = false) => {
    const f = frames[cursor], n = f.times.length;
    const valid = f.times.filter(t => t != null);
    const car = {
      ...f, id: 1, owner: team, name: team + "#1", num: 1, pos: 1, color, slot: 0,
      laps: n, last: f.times.at(-1), best: valid.length ? Math.min(...valid) : null,
      drsOpen: f.drs > 40, inPit: f.st !== "track",
    };
    if (reset) { S.snaps.length = 0; S.clock.init = false; }
    ingest({
      t: f.t, _full: cursor, phase: "tt", speed: 1, paused: ended,
      cars: trialCars(header, car), cars_per_player: 1,
      track_id: S.trackId, track_name: header.name,
    });
  };
  function tick(now) {
    if (closed) return;
    animation = requestAnimationFrame(tick);
    const delta = Math.min((now - last) / 1000, 0.5);
    last = now;
    if (!frames.length || ended || document.hidden) return;
    at = Math.min(frames.at(-1).t, at + delta);
    const before = cursor;
    while (cursor + 1 < frames.length && frames[cursor+1].t <= at) cursor++;
    ended = done && cursor === frames.length - 1;
    if (ended || before !== cursor) show(ended);
  }

  async function fetchFrames() {
    let data;
    try {
      data = await api("/api/timetrial/watch?id=" + encodeURIComponent(id) + "&chunk=" + next);
    } catch (e) {
      if (closed) return;
      if (e.message !== lastError) toastErr(e);
      lastError = e.message;
      if (!e.status || e.status >= 500) timer = setTimeout(fetchFrames, 3000);
      return;
    }
    if (closed) return;
    lastError = "";
    team = data.team;
    color = data.color;
    next = data.next;
    done = !!data.done || (data.status === "finished" && !data.header && !frames.length);
    if (!header && data.header) {
      header = data.header;
      setTrack(header.track);
    }
    if (!header && data.frames.length) {
      toastErr("Time Trial broadcast is missing its track data.");
      return;
    }
    if (header && header.startS == null && data.frames.length) header.startS = data.frames[0].s;
    if (done && !data.frames.length && !frames.length) {
      toastErr("No broadcast was recorded for this run.");
      return;
    }
    const first = !frames.length;
    for (const frame of data.frames) {
      if (frame.times.length === header.laps) frame.finishTime = frame.t;
      frames.push(frame);
    }
    // If the racer finishes first, keep showing the remainder of the record run.
    if (done && header?.ghost) {
      const finish = frames.at(-1);
      for (const [t] of header.ghost) {
        if (t > finish.t) frames.push({...finish, t, v: 0, thr: 0, brk: 0});
      }
    }
    if (first && frames.length) {
      at = frames[0].t;
      show(true);
      select(1, "user");
    }
    if (!done) timer = setTimeout(fetchFrames, data.frames.length ? 100 : 1000);
  }
  fetchFrames();
  animation = requestAnimationFrame(tick);
  return () => { closed = true; clearTimeout(timer); cancelAnimationFrame(animation); release(); };
}
