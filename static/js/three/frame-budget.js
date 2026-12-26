// Keep the final colour pass on a stable pixel grid as the scene adapts.
// The scale slider can still supersample or request fewer output pixels.
export function limits(width, height, dpr, scale, constrained, low=false) {
  const area=Math.max(1,width*height);
  const pixels = constrained ? 1920*1080 : 2560*1440;
  const requested = scale*Math.min(dpr,Math.sqrt(pixels/area));
  // Keep thin suspension and lettering on the display grid, including
  // small displays with a device pixel ratio of one. Allow the same
  // geometry floor as before under load. An explicit underscale wins.
  const ceiling=low ? 960*540 : 2560*1440;
  const native=low && scale>=0.8 ? Math.min(1,Math.sqrt(ceiling/area)) : 0;
  const max=Math.max(native,requested);
  // Preserve extra line resolution for the cockpit instruments and wings
  // on desktop, even during sustained load. Keep Low's memory budget.
  const min=constrained ? Math.min(requested*0.76,Math.max(0.68,requested*0.56))
    : Math.min(max*0.83,Math.max(0.78,max*0.62));
  return {max,min,reconstruct:area*max*max<=ceiling+1};
}

// Prefer 60 Hz. Learn a platform's frame cap before treating repeated
// 33.3 ms intervals as misses. Never infer overload from an isolated compile.
export function adapt(gov, seconds, now, ratio) {
  if (seconds <= 0 || seconds > 0.5) return ratio;
  const ms=seconds*1000;
  // A lone short tick after a resize or a shader compile doesn't mean a
  // 30 Hz display has switched back to 60. Require another close sample.
  if(ms<21) {
    if(now-(gov.fastTick ?? -Infinity)<110) gov.lastFast=now;
    gov.fastTick=now;
  }
  const fast=now-(gov.lastFast ?? -Infinity)<2500;
  const target=fast ? 1000/60 : 1000/30;
  gov.ema+=(Math.min(65,ms)-gov.ema)*0.09;
  const slow=ms>target*1.13 || (ms>20 && ms<31);
  gov.misses=Math.min(12,Math.max(0,(gov.misses || 0)+(slow ? 1 : -0.18)));
  if(ms>target*1.12 || gov.ema>target*1.05) gov.headroom=now;
  if(now-gov.at<1250) return ratio;
  if(gov.misses>=5 && gov.ema>Math.min(21,target*1.12)) {
    gov.at=now;
    gov.misses=0;
    return Math.max(gov.min,ratio*(gov.ema>=target*1.38 ? 0.79 : 0.9));
  }
  // Battery savers may only schedule one RAF every 33.3 ms. If startup
  // dropped the scale, probe upwards after a long, stable sequence at the
  // cap. A sustained overload uses the same immediate drop path as before.
  const capped=!fast && Math.abs(ms-1000/30)<1.1 && Math.abs(gov.ema-1000/30)<0.6;
  gov.steady=capped ? (gov.steady || 0)+1 : 0;
  if((fast || gov.steady>=180) && now-(gov.headroom || 0)>5000 && ratio<gov.max) {
    gov.at=gov.headroom=now;
    gov.steady=0;
    // Three steps from the Low floor (76%) to native. Avoid a fourth
    // allocation just to regain the last few rows at 30 Hz.
    return Math.min(gov.max,ratio*(fast ? 1.09 : 1.10));
  }
  return ratio;
}
