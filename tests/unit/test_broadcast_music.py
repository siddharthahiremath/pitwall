"""Run the live music controller with a manual audio clock and no remote media requests."""
from pathlib import Path
import shutil
import subprocess

import pytest


@pytest.mark.skipif(not shutil.which("node"), reason="requires Node")
def test_broadcast_music(tmp_path):
    static = Path(__file__).resolve().parents[2] / "static"
    shutil.copytree(static / "js" / "sound", tmp_path / "sound")
    shutil.copy(static / "js" / "fmt.js", tmp_path)
    (tmp_path / "package.json").write_text('{"type":"module"}')
    subprocess.run(["node", "--input-type=module", "-e", CHECK, str(static)], cwd=tmp_path, check=True, timeout=20)


CHECK = """
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { BroadcastMusic } from "./sound/music.js";
import { anthemCue } from "./sound/model.js";
import { playAnthem } from "./sound/anthem.js";
const songs = [], tracks = [], profiles = [];
const flush = () => new Promise(resolve => setImmediate(resolve));
const ctx = {
  currentTime: 0,
  createGain: () => ({ connect(){}, disconnect(){}, gain: {
    linearRampToValueAtTime(){}, setTargetAtTime(){}, setValueAtTime(){}, cancelScheduledValues(){},
  }}),
  createBufferSource: () => ({ connect(){}, start(){}, stop(t){ this.stopped = t; } }),
  decodeAudioData: async () => ({ duration: 30 }),
};
globalThis.fetch = async path => {
  tracks.push(path);
  return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
};
globalThis.Audio = class {
  async play(){ songs.push(this); this.onplaying(); }
  pause(){ this.paused = true; }
  removeAttribute(){}
  load(){}
};
let late;
const player = new BroadcastMusic({ctx, buses:{}}, {}, async owner => {
  profiles.push(owner);
  if (owner === "slow") return new Promise(resolve => late = resolve);
  if (owner === "missing") return {};
  return { anthem: "https://team.example/" + owner + ".mp3" };
});
const leader = { pos: 1, laps: 9, s: 980, owner: "slow" };
const race = { phase: "race", race_id: "one", lap: 9, laps_total: 10 };
const snap = { race, cars: [leader] };
const tick = () => player.update(snap, 1000, 1000, 0.4);
assert.equal(anthemCue(snap, 1000), null);
assert.equal(anthemCue({race:{...race, lap:1, laps_total:1}, cars:[{...leader, laps:0}]}, 1000), null);
for (let i=0; i<14; i++) {
  tick(); await flush();
  if (i === 0) {
    const trackside = player.gain;
    player.update(snap, 1000, 1000, 0.4, true);
    const onboard = player.gain;
    player.update({...snap, weather:{rain:1}}, 1000, 1000, 0.4, true);
    assert.ok(trackside > onboard && onboard > player.gain && player.gain > 0);
    tick();
    assert.equal(player.gain, trackside);
  }
  ctx.currentTime += 60;
}
assert.equal(new Set(tracks).size, 13);
assert.equal(tracks[0], tracks[13]);
assert.ok(tracks.every(t => existsSync(process.argv[1] + t)));
assert.equal(profiles.length, 0);

const last = player.local.source;
race.lap = 10;
leader.s = 800;
tick(); tick();
assert.deepEqual(profiles, ["slow"]);
assert.equal(last.stopped, undefined);
leader.s = 890;
leader.owner = "first";
tick(); await flush(); tick();
assert.equal(last.stopped, ctx.currentTime + 3);
late({ anthem:"https://team.example/stale.mp3" });
await flush();
race.flag = true;
race.flag_car = "first#1";
leader.owner = "other";
tick();
race.phase = "results";
race.results = { rows:[{car:"first#1", classified:true}] };
tick();
assert.equal(songs.length, 1);
assert.equal(songs[0].src, "https://team.example/first.mp3");
assert.ok(songs[0].loop && !songs[0].controls);
assert.equal(tracks.length, 14);

// A penalty changes the official winner. Only the new anthem may play.
race.results.rows[0].car = "other#2";
tick(); await flush(); tick();
assert.ok(songs[0].paused);
assert.equal(songs[1].src, "https://team.example/other.mp3");
songs[1].onerror();
tick(); await flush();
assert.ok(songs[1].paused);
assert.equal(tracks.at(-1), "/assets/music/vgma-challenge-06.mp3");
assert.ok(existsSync(process.argv[1] + tracks.at(-1)));
ctx.currentTime += 180;
tick(); await flush();
assert.equal(tracks.length, 15);
race.phase = "break";
tick(); await flush();
assert.notEqual(tracks.at(-1), tracks[14]);

// Joining during results with no team track should skip the rotation altogether.
player.reset();
race.phase = "results";
race.results.rows[0].car = "missing#1";
tick(); await flush(); tick(); await flush();
assert.equal(tracks.length, 17);
assert.equal(tracks.at(-1), tracks[14]);
race.results.rows[0].classified = false;
assert.equal(anthemCue(snap, 1000), null);
player.dispose();

// Exercise the IFrame API contract without contacting YouTube.
let events, frame, volume, played = false, destroyed = false;
globalThis.location = { origin:"https://pitwall.example" };
globalThis.document = { createElement: tag => ({ tag, remove(){} }) };
globalThis.window = { YT: {
  PlayerState: { PLAYING:1, BUFFERING:3 },
  Player: class {
    constructor(el, options) { events = options.events; events.onReady({target:this}); }
    setVolume(v){ volume = v; }
    playVideo(){ played = true; }
    destroy(){ destroyed = true; }
  }
} };
const video = playAnthem("https://youtu.be/abcdefghijk", { append(el){ frame = el; } }, assert.fail);
await flush();
const url = new URL(frame.src);
assert.equal(url.hostname, "www.youtube-nocookie.com");
assert.equal(url.searchParams.get("controls"), "0");
assert.equal(url.searchParams.get("disablekb"), "1");
assert.equal(url.searchParams.get("loop"), "1");
assert.ok(played && volume === 0);
events.onStateChange({data:1});
video.dispose();
assert.ok(destroyed);
"""
