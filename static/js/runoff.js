// Visual surfaces in metres from the white line. Both views use the same
// boundaries. The simulation's track limits and off-track grip stay fixed.
const palettes = [
  [0x128b72, 0x125146], [0x167eb6, 0x223f78],
  [0xb73535, 0x5e2235], [0x209ea1, 0x174766],
];

const ramp = t => {
  t = Math.max(0, Math.min(1, t));
  return t*t*(3-2*t);
};

export function planRunoff(track) {
  const { s, length, curvature, half_width: hw, wall, kerb, pit } = track;
  const n = s.length, seed = track.scenery_seed ?? 11;
  const street = track.type === "street";
  const room = wall - hw - (street ? 0 : 0.6);
  const sides = [1,-1].map(sign => ({
    sign, edge: sign > 0 ? track.left : track.right,
    width: new Float32Array(n), paved: new Float32Array(n), paint: new Float32Array(n),
  }));
  // Pick once per continuous bend, including a bend crossing the lap seam.
  // Walk in arc length so the exit flare doesn't depend on sample density.
  const turn = curvature.map(k => Math.abs(k) > 0.0038 ? Math.sign(k) : 0);
  const start = Math.max(0, turn.findIndex((t,i) => !t || t !== turn[(i+n-1)%n]));
  const treatments = ["paint", "gravel", "plain", "split", "paint", "plain", "gravel"];
  let corner = seed % treatments.length;
  for (let k = 0; k < n;) {
    const first = (start+k)%n, sign = turn[first];
    k++;
    if (!sign) continue;
    let last = first, peak = Math.abs(curvature[first]);
    while (k < n && turn[(start+k)%n] === sign) {
      last = (start+k++)%n;
      peak = Math.max(peak, Math.abs(curvature[last]));
    }
    const kind = treatments[corner++ % treatments.length];
    const outside = sides[sign > 0 ? 1 : 0], inside = sides[sign > 0 ? 0 : 1];
    const severity = ramp((peak-0.004)/0.012);
    const full = room * (0.7 + 0.3*severity);
    const depth = kind === "gravel" ? kerb+1.25 : kind === "split" ? full*0.51 : full;
    const exit = 78 + 52*severity;
    const span = (s[last]-s[first]+length)%length;
    for (let i = 0; i < n; i++) {
      const d = (s[i]-s[first]+length)%length;
      const flare = Math.max(ramp(1-(d-span)/exit), ramp(1-(length-d)/54));
      if (!flare) continue;
      outside.width[i] = Math.max(outside.width[i], full*flare);
      outside.paved[i] = Math.max(outside.paved[i], depth*flare);
      if (kind === "paint" || kind === "split") outside.paint[i] = Math.max(outside.paint[i], flare);
      // Shorter apron behind the apex kerb, leaving the infield green.
      const apex = Math.max(ramp(1-(d-span)/33), ramp(1-(length-d)/26));
      inside.paved[i] = Math.max(inside.paved[i], (kerb+1.5+severity*1.8)*apex);
      if (kind !== "plain") inside.paint[i] = Math.max(inside.paint[i], apex);
    }
  }

  for (const side of sides) {
    const { sign, width, paved, paint } = side;
    for (let i = 0; i < n; i++) {
      // Keep the pit approaches clear of paint and loose stones. The lane
      // and its markings sit on top of the apron through both crossovers.
      if (pit) {
        const d = (s[i]-pit.entry_s+length)%length;
        const span = pit.exit_s == null ? pit.length : (pit.exit_s-pit.entry_s+length)%length;
        const blend = Math.max(ramp(1-(d-span)/48), ramp(1-(length-d)/48));
        const pitSide = sign*pit.lane_offset > 0;
        paved[i] = Math.max(paved[i], (pitSide ? room : 3.6)*blend);
        if (pitSide) paint[i] *= 1-blend;
      }
      // Street circuits are paved up to the barrier. Limit the inside
      // offset on hairpins before the normals converge and fold the mesh.
      const limit = Math.max(0, Math.min(room, 0.91/Math.max(0.001, sign*curvature[i])-hw));
      paved[i] = Math.min(limit, street ? room : paved[i]);
      width[i] = Math.min(limit, Math.max(width[i], paved[i]));
    }
  }
  return { sides, palette: palettes[seed % palettes.length] };
}

// Interpolate the actual server edges so adjacent materials share vertices.
export function runoffEdge(track, side, widths) {
  const wall = side.sign > 0 ? track.wall_left : track.wall_right;
  return side.edge.map(([x,y],i) => {
    const t = widths[i]/(track.wall-track.half_width);
    return [x+(wall[i][0]-x)*t, y+(wall[i][1]-y)*t];
  });
}
