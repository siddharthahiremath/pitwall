// PITWALL Rally: the director. Watches every car on the stage, scores what is worth seeing right now (a battle, a pass,
// contact, a car flying off a jump or one coming up (the map's one big jump most of all), a big drift, the last lap,
// the start) and cuts to it with a camera that suits the shot. Shots last at least MIN_SHOT seconds; a better story
// has to win by a margin before it cuts away, and a car that has been on screen for long gets less interesting so
// the broadcast moves round the field.
const MIN_SHOT = 6, MAX_SHOT = 24, MARGIN = 2.0;

// which cameras suit which kind of shot (picked in turn, so the same story doesn't always look the same)
const CAMS = {
  start: ["heli", "chase"],
  battle: ["chase", "trackside", "heli", "chase"],
  pass: ["trackside", "chase"],
  contact: ["trackside", "heli"],
  jump: ["trackside", "trackside", "chase"],
  air: ["trackside", "heli"],
  drift: ["trackside", "chase", "orbit"],
  finish: ["trackside", "chase"],
  leader: ["chase", "heli", "bonnet", "trackside"],
  cruise: ["chase", "heli", "trackside", "bonnet"],
};

export class Director {
  constructor() {
    this.on = false;
    this.cur = null;            // { id, kind, cam, t0, label }
    this.hot = new Map();       // car id -> [{ kind, until, w }] from events (passes, contact, wrecks)
    this.seenEv = new Set();
    this.screen = new Map();    // car id -> seconds on screen recently (decays)
    this.camTurn = {};
    this.lastT = null;
  }

  /** s: a snapshot, stage: the viewer stage (jumps, length). Returns null or a cut: { id, cam, label, kind } */
  update(s, stage, now = performance.now() / 1000) {
    const dt = this.lastT == null ? 0 : Math.min(1, now - this.lastT);
    this.lastT = now;
    this.events(s, now);
    for (const [id, t] of this.screen) this.screen.set(id, t * Math.exp(-dt / 40));
    if (this.cur) this.screen.set(this.cur.id, (this.screen.get(this.cur.id) || 0) + dt);
    if (!this.on || s.phase !== "stage") return null;
    const cars = s.cars.filter((c) => c.status === "running" && c.x != null);
    if (!cars.length) return null;
    let best = null, curScore = -1e9;
    for (const c of cars) {
      const sc = this.score(c, s, stage, now);
      if (this.cur && c.id === this.cur.id) { curScore = sc.v; this.cur.label = sc.label; }
      if (!best || sc.v > best.v) best = { ...sc, id: c.id };
    }
    const held = this.cur ? now - this.cur.t0 : 1e9;
    const gone = this.cur && !cars.some((c) => c.id === this.cur.id);
    const cut = !this.cur || gone || held > MAX_SHOT || (held > MIN_SHOT && best.id !== this.cur.id && best.v > curScore + MARGIN)
      || (held > MIN_SHOT && best.id === this.cur.id && best.kind !== this.cur.kind && ["jump", "air", "contact", "pass"].includes(best.kind));
    if (!cut) return null;
    // a long shot of the same car: still worth it? then just change the camera
    const kind = best.kind, list = CAMS[kind] || CAMS.cruise;
    let k = this.camTurn[kind] = ((this.camTurn[kind] ?? -1) + 1) % list.length;
    let cam = list[k];
    if (this.cur && cam === this.cur.cam && best.id === this.cur.id) cam = list[(k + 1) % list.length];
    this.cur = { id: best.id, kind, cam, t0: now, label: best.label };
    return this.cur;
  }

  // events: passes, contact and wrecks make the cars involved worth watching for a few seconds
  events(s, now) {
    for (const e of s.events || []) {
      const key = e.t + "|" + e.text;
      if (this.seenEv.has(key)) continue;
      this.seenEv.add(key);
      if (s.t - e.t > 6) continue;                       // old news (a page load)
      const add = (id, kind, w, secs) => { if (id == null) return; const a = this.hot.get(id) || []; a.push({ kind, w, until: now + secs }); this.hot.set(id, a); };
      if (e.kind === "pass") add(e.car, "pass", 4, 6);
      else if (e.kind === "contact") for (const id of e.cars || []) add(id, "contact", 4.5, 5);
      else if (e.kind === "fastest") add(e.car, "leader", 1.5, 10);
    }
    if (this.seenEv.size > 500) this.seenEv = new Set([...this.seenEv].slice(-250));
  }

  score(c, s, stage, now) {
    let v = 0.5, kind = "cruise", label = "";
    const take = (val, k, lb) => { v += val; if (val > (this._top || 0)) { this._top = val; kind = k; label = lb; } };
    this._top = 0;
    const name = (c.name || "").replace(/#\d+$/, "");
    // the front of the field matters more
    if (c.pos != null) v += Math.max(0, 2.2 - 0.35 * (c.pos - 1));
    if (c.pos === 1) take(1.2, "leader", `${name} leads`);
    // the start: the pack at lights out
    const lo = (s.events || []).filter((e) => e.kind === "start").pop(), since = lo ? s.t - lo.t : 1e9;
    if (since >= 0 && since < 18 && c.pos != null && c.pos <= 3) take(4 - c.pos, "start", "The start");
    // a battle: right behind the car ahead
    if (c.int != null && c.int < 1.3 && c.pos > 1 && !c.down) take(3.4 * (1 - c.int / 1.3) + 0.8, "battle", `Battle for P${c.pos - 1}`);
    // in the air, or a jump coming up
    const L = stage ? stage.lap_length || stage.length || stage.n * stage.ds : 0;
    const mega = stage && stage.jumps && c.s != null ? stage.jumps.find((j) => j.mega) : null;
    const pastMega = mega ? ((c.s - mega.s) % L + L) % L : 1e9;     // metres past the big jump's lip
    if (c.air && pastMega < (mega?.land || 0) + 20) take(7, "air", `${name}: big air`);
    else if (c.air) take(4.5, "air", `${name} airborne`);
    if (stage && stage.jumps && c.s != null && c.v > 14) {
      for (const j of stage.jumps) {
        const d = ((j.s - c.s) % L + L) % L;
        if (j.mega && d > 10 && d < 160) { take(5.5 * (1 - (d - 10) / 150) + 2.0, "jump", `${name} into the big one`); break; }
        if (d > 15 && d < 90) { take(3.0 * (1 - (d - 15) / 75) + 1.2, "jump", `${name} into the jump`); break; }
      }
    }
    // sideways
    if (c.slip > 11 && c.slip < 45 && c.v > 9) take(Math.min(3.2, (c.slip - 11) / 5 + 1.2), "drift", `${name} sideways`);
    // the last lap, close to the flag
    const laps = s.stage?.laps || stage?.laps;
    if (laps && c.lap === laps && c.pos != null && c.pos <= 3) take(2.5, "finish", `${name}: last lap`);
    // things that just happened
    for (const h of (this.hot.get(c.id) || [])) if (h.until > now)
      take(h.w, h.kind, h.kind === "pass" ? `${name} makes a pass` : h.kind === "contact" ? "Contact!" : `${name}: fastest lap`);
    this.hot.set(c.id, (this.hot.get(c.id) || []).filter((h) => h.until > now));
    // variety: a car that has been on screen a lot recently is less interesting
    v -= Math.min(3, (this.screen.get(c.id) || 0) / 18);
    return { v, kind, label: label || `${name}${c.pos ? " · P" + c.pos : ""}` };
  }
}
