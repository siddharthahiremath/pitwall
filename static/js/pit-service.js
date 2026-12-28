// Read the game's v1 and v2 public pit announcements. Unrecognised events
// leave the estimate in place, never overriding the observed release.
export function stopPlan(event) {
  const stop = event.text?.match(/ pit stop: (?:(2|4) tyres (\w+)|no tyres|\w+ → (\w+)).*\(([\d.]+)s\)$/);
  if (!stop || !(+stop[4] > 0) || !Number.isFinite(event.t)) return null;
  return { t:event.t, seconds:+stop[4], tyres:stop[3] ? 4 : +(stop[1] || 0), compound:stop[2] || stop[3] };
}
