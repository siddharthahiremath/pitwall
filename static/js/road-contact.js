// Estimate skid-block contact for both microphones and cameras. No suspension
// travel is sent over the wire. Use the same broad bumps at each world position
// for every car, with earlier contact on raised kerbs under aerodynamic load.
export function plankContact(c, kerb = c.onKerb ?? (c.surf === "kerb")) {
  if (!(c.v > 46) || c.inPit || (c.st && c.st !== "track") ||
      ["grass", "gravel", "sand"].includes(c.surf)) return 0;
  const load = Math.min(1, (c.v / 92) ** 2);
  if (!kerb && load < 0.6) return 0;
  const bump = 0.56 * Math.sin(c.x * 0.113 + c.y * 0.17)
             + 0.44 * Math.sin(c.x * 0.22 - c.y * 0.093);
  return Math.max(0, Math.min(1, (load + 0.55 * bump + (kerb ? 0.72 : 0) - 1.13) * 3));
}

// Hot fragments leave the floor with some forward momentum and fan out
// behind the car. The map and the 3D pool both use simulation coordinates.
export function plankSparks(c, dt, emit) {
  const strength = plankContact(c);
  if (!strength || dt <= 0) return;
  const count = Math.min(dt, 0.06) * 210 * strength + Math.random();
  const ch = Math.cos(c.h), sh = Math.sin(c.h);
  for (let i = 1; i <= count; i++) {
    const back = 1.4 + Math.random() * (0.8 + c.v * Math.min(dt, 0.06));
    const side = Math.random() * 0.36 - 0.18;
    const forward = c.v * (0.18 + Math.random() * 0.44);
    const spread = (Math.random() - 0.5) * 8;
    emit(c.x - ch * back - sh * side, c.y - sh * back + ch * side,
      ch * forward - sh * spread, sh * forward + ch * spread, 0.12 + Math.random() * 0.28);
  }
}
