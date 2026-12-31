// Send one compact telemetry packet per frame. Camera velocities and
// propagation use the same metre scale as the 3D scene.
import { plankContact } from "../road-contact.js";
import { drsFlap, gearbox, pickVoices, RPM_IDLE, SOUND_SPEED } from "./model.js";
import { F, FIELDS, MAX_SLOTS, STRIDE, RaceMix } from "./engine.js";
export { FIELDS, STRIDE, MAX_SLOTS };
const SURF = { kerb: 1, grass: 2, gravel: 3, sand: 3 };
const clamp01 = (x) => Math.max(0, Math.min(1, x));

/** A stable 1..2^24 seed per car, so each car keeps its own build (pipe lengths, cylinder scatter) every visit. */
export function seedOf(id) {
  let h = 2166136261;
  for (const ch of String(id)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0) % 16777213 + 1;   // < 2^24: exact in the Float32Array it travels in
}

/** Per-car memory between frames (held gear, smoothed throttle, slot) and the listener's own motion. */
export function makeFieldState({ full = 8, total = 24 } = {}) {
  return { cars: new Map(), free: Array.from({ length: MAX_SLOTS }, (_, i) => MAX_SLOTS - 1 - i), full, total, L: null, lv: [0, 0, 0] };
}

/** -> { n, a: Float32Array, ev: [[slot, ±1 gear or ±2 DRS]], free: [slot], snap }
 *  cars: interpolated cars (sim coords: x, y metres, h heading, v m/s); L: listener in three.js coords (x, up, -y) with
 *  forward f* and up u* vectors and cut = camera cut; dt seconds since the last frame; t a clock in seconds. */
export function packField(st, cars, L, dt, t, selected, now = t) {
  // listener velocity (for Doppler of a moving camera), not across a cut
  if (st.L && !L.cut && dt > 0) {
    const k = Math.min(1, dt * 6);
    st.lv[0] += ((L.x - st.L.x) / dt - st.lv[0]) * k; st.lv[1] += ((L.y - st.L.y) / dt - st.lv[1]) * k; st.lv[2] += ((L.z - st.L.z) / dt - st.lv[2]) * k;
  } else st.lv = [0, 0, 0];
  st.L = { x: L.x, y: L.y, z: L.z };
  const [lvx, lvy, lvz] = st.lv;
  const rx = L.fy * L.uz - L.fz * L.uy, ry = L.fz * L.ux - L.fx * L.uz, rz = L.fx * L.uy - L.fy * L.ux;   // right = f × u

  const ranked = pickVoices(cars, L.x, -L.z, L.y, selected, st.total);
  const rank = new Map(ranked.map((id, i) => [id, i]));
  const a = new Float32Array(cars.length * STRIDE), ev = [], seen = new Set();
  let n = 0;
  for (const c of cars) {
    let m = st.cars.get(c.id);
    const detail = rank.has(c.id) ? (rank.get(c.id) < st.full || c.id === selected ? 2 : 1) : 0;
    if (!m) {
      if (!detail) continue;                     // silent and never voiced: nothing to send
      if (!st.free.length) continue;
      m = { slot: st.free.pop(), g: 0, thr: 0.5, pv: null, seed: seedOf(c.id), fresh: true, seen: now };
      st.cars.set(c.id, m);
    }
    const gap = now - m.seen;                    // long after a paused tab
    m.seen = now; seen.add(c.id);

    // throttle: the car's own; a bot that doesn't send one gets one from how it's accelerating
    let thr = c.thr;
    if (typeof thr !== "number") {
      const acc = m.pv != null && dt > 0 ? (c.v - m.pv) / dt : 0;
      thr = acc > 0.4 ? 1 : acc < -3 ? 0 : 0.45;
    }
    m.pv = c.v; thr = clamp01(thr);
    m.thr += (thr - m.thr) * Math.min(1, dt * 14);

    const boxed = c.st === "boxed", pit = boxed || c.inPit || c.st === "pit_in" || c.st === "pit_out";
    const v = Math.max(0, c.v || 0), still = !boxed && v < 2;
    const rig=L.rigs?.get(c.id);
    const drive=rig?.g?.visible && Math.abs(rig.transmission?.clock-L.clock)<0.25 ? rig.transmission : null;
    const gb = drive ?? gearbox(v, m.g);
    if (!m.fresh && gb.gear !== m.g && !still) ev.push([m.slot, gb.gear > m.g ? (m.thr > 0.4 ? 1 : 0) : -1]);
    m.g = gb.gear;
    const flap = drsFlap(m, c, now, m.fresh || L.cut || gap > 0.5 || boxed || v < 10);
    if (flap) ev.push([m.slot, flap * 2]);
    const wob = Math.sin(t * 4.3 + (m.seed % 97));
    const rpm = drive ? drive.rpm : boxed ? RPM_IDLE * (1 + 0.02 * Math.sin(t * 2.7 + m.seed)) : still ? RPM_IDLE + m.thr * 4300 + 250 * wob : gb.rpm;

    // Locate the emitter when the sound left it. Solve |r - velocity*t| = c*t.
    // A microphone bolted to the selected car cannot Doppler against itself.
    const px=c.x-L.x, py=(rig?.g?.position?.y||0)+0.55-L.y, pz=-c.y-L.z;
    const direct=Math.hypot(px,py,pz);
    const own=c.id===selected && (L.mount || (L.mount==null && direct<3));
    const mount=own ? L.mount || 1 : 0;
    const hx=Math.cos(c.h || 0), hz=-Math.sin(c.h || 0);
    const cvx=v*hx, cvz=v*hz;
    const b=px*cvx+pz*cvz;
    const air2=Math.max(1,SOUND_SPEED**2-v*v);
    const delay=own ? 0 : (Math.sqrt(b*b+air2*direct*direct)-b)/air2;
    const x=px-cvx*delay, z=pz-cvz*delay;
    const d=Math.max(0.5,Math.hypot(x,py,z)), ux=x/d, uy=py/d, uz=z/d;
    const source=cvx*ux+cvz*uz, listener=lvx*ux+lvy*uy+lvz*uz;
    const vr=own ? 0 : source-listener;
    const pitch=own ? 1 : (SOUND_SPEED+listener)/Math.max(100,SOUND_SPEED+source);

    const kw = typeof c.ers === "number" ? c.ers : c.deploying ? 60 : c.harvesting ? -60 : 0;
    const o = n * STRIDE;
    a[o + F.rpm] = rpm; a[o + F.thr] = boxed ? 0 : m.thr; a[o + F.gear] = gb.gear; a[o + F.v] = v;
    a[o + F.ers] = pit ? 0 : kw;
    a[o + F.slide] = c.slide && v > 10 && !pit ? 1 : 0;
    // The archive has lateral offset but no named surface. Start rumble
    // when the outer tyre reaches the kerb, never from pit lane offset.
    const edge=Math.abs(c.lat || 0)+0.91-(L.halfWidth ?? Infinity);
    const surface=c.surf || c.surface;
    const reported=surface ? SURF[surface] || 0 : edge<=0 ? 0 : edge<=(L.kerb || 0) ? 1 : 2;
    const kerb=drive ? rig.onKerb : undefined;
    a[o + F.surf] = pit ? 0 : reported>1 || kerb==null ? reported : kerb ? 1 : 0;
    a[o + F.plank] = pit ? 0 : plankContact(c, a[o + F.surf] === 1);
    a[o + F.puddle] = clamp01(L.puddles?.get(c.id) || 0);
    a[o + F.lim] = pit && !boxed && Math.abs(v-(L.pitSpeed || 22.2))<1.2 ? 1 : 0; a[o + F.brk] = clamp01(c.brk || 0);
    a[o + F.dist] = d; a[o + F.hh] = Math.max(0, L.y) * 0.55;
    a[o + F.pan] = Math.max(-1, Math.min(1, ux * rx + uy * ry + uz * rz));
    a[o + F.front] = ux * L.fx + uy * L.fy + uz * L.fz;
    a[o + F.vr] = Math.max(-160, Math.min(160, vr));
    a[o + F.detail] = detail;
    a[o + F.prio] = own ? 1 : L.mount ? 0.23 : c.id===selected ? 1 : 0.79;
    a[o + F.pitch] = Math.min(1.54,Math.max(0.58,pitch));
    a[o + F.mount] = mount;
    a[o + F.rear] = mount ? (mount===4 ? 1 : 0.28) : 0.5+0.5*(hx*ux+hz*uz);
    a[o + F.wet] = clamp01(L.wet || 0);
    a[o + F.boxed] = boxed ? 1 : 0;
    a[o + F.load] = drive && Number.isFinite(rig.turn) ? Math.abs(rig.turn) : clamp01(Math.abs(c.str || 0)*v/16);
    a[o + F.drs] = !m.drs ? 0 : typeof c.drsOpen === "boolean" ? 1 : clamp01((c.drs || 0) / 100);
    a[o + F.seed] = m.seed; a[o + F.slot] = m.slot; a[o + F.still] = still ? 1 : 0;
    m.fresh = false;
    n++;
  }
  // cars gone for a couple of seconds give their slot back
  const free = [];
  for (const [id, m] of st.cars) if (!seen.has(id) && now - m.seen > 2) { st.cars.delete(id); st.free.push(m.slot); free.push(m.slot); }
  return { n, a, ev, free, snap: !!L.cut };
}

// AudioWorklet and legacy Web Audio share the same engine. On the main
// thread fallback use fewer voices and a longer buffer.
export async function createFleet(A, opts) {
  const ctx=A.ctx;
  let node, post;
  if (ctx.audioWorklet && typeof AudioWorkletNode!=="undefined") {
    try {
      await ctx.audioWorklet.addModule("/js/sound/engine-worklet.js");
      node=new AudioWorkletNode(ctx,"field-engines",{numberOfInputs:0,numberOfOutputs:2,outputChannelCount:[2,2]});
      node.connect(A.verb,1);
      post=msg=>node.port.postMessage(msg,msg.a ? [msg.a.buffer] : []);
    } catch (e) { console.warn("Using buffered race audio",e); }
  }
  if (!post) {
    opts={full:2,total:6};
    const render=new RaceMix(ctx.sampleRate);
    node=ctx.createScriptProcessor(2048,0,2);
    node.onaudioprocess=({outputBuffer:b})=>{
      const l=b.getChannelData(0), r=b.getChannelData(1);
      l.fill(0); r.fill(0);
      render.render(l,r,null,ctx.currentTime);
    };
    post=msg=>render.receive(msg,ctx.currentTime);
  }
  node.connect(A.buses.engines,0);
  const st=makeFieldState(opts);
  return {
    node,st,
    update(cars,L,dt,t,selected) { post({t:"f",...packField(st,cars,L,dt,t,selected)}); },
    silence() { post({t:"mute"}); },
  };
}
