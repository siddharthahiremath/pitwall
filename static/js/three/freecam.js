// Free camera for the 3D viewer: fly anywhere, detached from the cars.
//   keys   WASD / arrows move, Space or E up, Q or C down, Shift faster, mouse wheel changes the speed, Esc leaves
//   mouse  drag to look        touch  one finger looks, two fingers slide (and pinch to move forward / back)
// view3d.js owns the camera object and calls update(dt) from place() while v3.cam === "free"; gestures.js callbacks are
// forwarded to drag / pinch / wheel. Starts from the camera's current pose, so entering never jumps.
const MIN_Y = 0.3, MAX_Y = 6000;
const MOVE = { KeyW: [0, 0, 1], ArrowUp: [0, 0, 1], KeyS: [0, 0, -1], ArrowDown: [0, 0, -1], KeyA: [-1, 0, 0], ArrowLeft: [-1, 0, 0], KeyD: [1, 0, 0], ArrowRight: [1, 0, 0],
  Space: [0, 1, 0], KeyE: [0, 1, 0], KeyQ: [0, -1, 0], KeyC: [0, -1, 0] };
const FAST = ["ShiftLeft", "ShiftRight"];

export function createFreeCam({ camera, onExit }) {
  const st = { on: false, yaw: 0, pitch: 0, ty: 0, tp: 0, vx: 0, vy: 0, vz: 0, speed: 25, keys: new Set(), px: 0, py: 0, pz: 0 };

  const typing = (e) => e.target instanceof Element && !!e.target.closest("input, textarea, select, [contenteditable]");
  function down(e) {
    if (!st.on || typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === "Escape" || e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); onExit?.(); return; }
    if (MOVE[e.code] || FAST.includes(e.code)) { st.keys.add(e.code); e.preventDefault(); e.stopImmediatePropagation(); }
  }
  function up(e) { if (st.keys.delete(e.code) && st.on) { e.stopImmediatePropagation(); } }
  const clear = () => st.keys.clear();
  window.addEventListener("keydown", down, true);
  window.addEventListener("keyup", up, true);
  window.addEventListener("blur", clear);

  function enter() {
    const d = camera.getWorldDirection(camera.position.clone());
    st.yaw = st.ty = Math.atan2(-d.x, -d.z);   // three: yaw 0 looks down -z
    st.pitch = st.tp = Math.asin(Math.max(-1, Math.min(1, d.y)));
    st.px = camera.position.x; st.py = camera.position.y; st.pz = camera.position.z;
    st.vx = st.vy = st.vz = 0; st.keys.clear(); st.on = true;
    camera.rotation.order = "YXZ";
    if (camera.near > 0.5) { camera.near = 0.3; camera.updateProjectionMatrix(); }
  }
  function exit() { st.on = false; st.keys.clear(); camera.rotation.order = "XYZ"; }

  function look(dx, dy, k = 0.004) {
    st.ty -= dx * k; st.tp = Math.max(-1.5, Math.min(1.5, st.tp - dy * k));
  }
  // world-space move relative to the view heading (forward ignores pitch only for the vertical keys)
  function nudge(right, upv, fwd) {
    const sy = Math.sin(st.ty), cy = Math.cos(st.ty), cp = Math.cos(st.tp), sp = Math.sin(st.tp);
    st.px += cy * right - sy * cp * fwd; st.py += upv + sp * fwd; st.pz += -sy * right - cy * cp * fwd;
  }
  const api = {
    enter, exit, get on() { return st.on; }, get speed() { return st.speed; },
    drag: (dx, dy) => look(dx, dy),
    pinch(k, dx, dy) {   // two fingers: spread = fly forward, slide = strafe / rise, scaled by the speed setting
      const s = st.speed * 0.012;
      nudge(-dx * s, dy * s, Math.log(k) * st.speed * 1.2);
    },
    place(x, y, z, yaw, pitch) {   // jump to an exact pose (test shots: view3d ?shot=x,y,z,yaw,pitch)
      st.px = x; st.py = y; st.pz = z; st.yaw = st.ty = yaw; st.pitch = st.tp = pitch; st.vx = st.vy = st.vz = 0;
    },
    wheel(deltaY) { st.speed = Math.max(2, Math.min(600, st.speed * Math.exp(-deltaY * 0.0015))); },
    update(dt) {
      let ix = 0, iy = 0, iz = 0;
      for (const k of st.keys) { const m = MOVE[k]; if (m) { ix += m[0]; iy += m[1]; iz += m[2]; } }
      const fast = FAST.some((k) => st.keys.has(k)) ? 3.5 : 1, sp = st.speed * fast;
      const a = 1 - Math.exp(-dt * 7);
      st.vx += (ix * sp - st.vx) * a; st.vy += (iy * sp - st.vy) * a; st.vz += (iz * sp - st.vz) * a;
      nudge(st.vx * dt, st.vy * dt, st.vz * dt);
      st.py = Math.max(MIN_Y, Math.min(MAX_Y, st.py));
      const b = 1 - Math.exp(-dt * 20);
      st.yaw += (st.ty - st.yaw) * b; st.pitch += (st.tp - st.pitch) * b;
      camera.position.set(st.px, st.py, st.pz);
      camera.rotation.set(st.pitch, st.yaw, 0, "YXZ");
    },
  };
  return api;
}
