// The driver change of the endurance race, played by two of the pit crew's skinned figures. Everything is in the box's
// frame, like the crew's own poses: x = car forward, z = garage side, metres. Pure functions of the stop's clock, so a
// viewer that joins halfway, a replay and a slow-motion shot all show the same thing.
const ease = (k) => { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); };
const seg = (t, a, b) => ease((t - a) / (b - a));
const mix = (a, b, k) => a + (b - a) * k;

// seconds into the stop
export const DRIVER = { up: 0.7, over: 2.0, down: 3.3, away: 5.0, go: 3.0, climb: 4.7, top: 6.0, in: 7.8 };
const SEAT_X = -0.12;            // hips in the cockpit
const SIDE_Z = 1.42;             // standing on the ground beside the sidepod
const GARAGE_Z = 5.6, WAIT_X = 0.75, WAIT_Z = 3.5;

/** Is anyone sitting in the car, s seconds into a stop with a driver change? */
export const seated = (s) => s < DRIVER.up || s >= DRIVER.in;

const run = (t) => t * 11;
const halo = (x, z) => [[x + 0.42, 1.0, z - 0.28], [x + 0.42, 1.0, z + 0.28]];

/** The driver getting out, or null before he stirs and once he is in the garage. */
export function leaving(s) {
  const T = DRIVER;
  if (s < T.up || s >= T.away) return null;
  if (s < T.over) {                                   // up out of the seat, hands on the halo
    const k = seg(s, T.up, T.over);
    return { x: SEAT_X, z: 0, y: mix(-0.3, 0.34, k), yaw: 0, crouch: mix(0.95, 0.3, k), lean: mix(0.05, 0.35, k), hands: halo(SEAT_X, 0) };
  }
  if (s < T.down) {                                   // over the side and down to the ground
    const k = seg(s, T.over, T.down);
    return { x: SEAT_X, z: mix(0, SIDE_Z, k), y: mix(0.34, 0, k) + 0.42 * Math.sin(Math.PI * Math.min(1, k * 1.15)) * (k < 0.87 ? 1 : 0),
      yaw: -Math.PI / 2 * seg(k, 0, 0.6), crouch: 0.3 + 0.35 * Math.sin(Math.PI * k), lean: 0.3 * (1 - k), hands: k < 0.4 ? halo(SEAT_X, 0) : null };
  }
  const k = (s - T.down) / (T.away - T.down);         // off to the garage
  return { x: mix(SEAT_X, -0.55, k), z: mix(SIDE_Z, GARAGE_Z, k), y: 0, yaw: -Math.PI / 2, crouch: 0.08, lean: 0.16, hands: null, walk: run(s) };
}

/** The driver getting in: waiting by the garage before the stop (s <= 0), or null once he is in the seat. */
export function joining(s) {
  const T = DRIVER;
  if (s >= T.in) return null;
  if (s < T.go) return { x: WAIT_X, z: WAIT_Z, y: 0, yaw: Math.PI / 2, crouch: 0.04, lean: 0.04, hands: null };
  if (s < T.climb) {
    const k = (s - T.go) / (T.climb - T.go), dx = SEAT_X + 0.35 - WAIT_X, dz = SIDE_Z - WAIT_Z;
    return { x: WAIT_X + dx * k, z: WAIT_Z + dz * k, y: 0, yaw: Math.atan2(-dz, dx), crouch: 0.08, lean: 0.14, hands: null, walk: run(s) };
  }
  if (s < T.top) {                                    // up onto the sidepod and over the side
    const k = seg(s, T.climb, T.top);
    return { x: mix(SEAT_X + 0.35, SEAT_X, k), z: mix(SIDE_Z, 0, k), y: mix(0, 0.34, k) + 0.42 * Math.sin(Math.PI * k),
      yaw: Math.PI / 2 * (1 - seg(k, 0.4, 1)), crouch: 0.3 + 0.35 * Math.sin(Math.PI * k), lean: 0.3 * k, hands: k > 0.35 ? halo(SEAT_X, 0) : null };
  }
  const k = seg(s, T.top, T.in);                      // down into the seat
  return { x: SEAT_X, z: 0, y: mix(0.34, -0.3, k), yaw: 0, crouch: mix(0.3, 0.95, k), lean: mix(0.35, 0.05, k), hands: halo(SEAT_X, 0) };
}
