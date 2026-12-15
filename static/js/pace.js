// Shared by the fixture race and the presentation lap. Geometry samples are evenly spaced.
export function pace(track) {
  const n = track.centerline.length, L = track.length;
  // curvature-limited speed profile, smoothed backwards for braking and forwards for traction
  const v = track.curvature.map((k) => Math.min(88, Math.sqrt(32 / Math.max(1e-4, Math.abs(k)))));
  for (let pass = 0; pass < 3; pass++) {
    for (let i = n - 1; i >= 0; i--) { const j = (i + 1) % n, ds = L / n; v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * 38 * ds)); }
    for (let i = 0; i < n; i++) { const j = (i + n - 1) % n, ds = L / n; v[i] = Math.min(v[i], Math.sqrt(v[j] ** 2 + 2 * 11 * ds)); }
  }
  return v;
}
