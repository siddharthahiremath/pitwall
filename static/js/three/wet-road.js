// Resolve water held in the binder separately from pools above the stones.
const wetRoadDefsGLSL = `
float wetRoadBreakup(vec2 wp, float basin, float binder, float localWet, float foot) {
  float macroSrc = mix(0.36 + 0.18 * binder, basin + 0.16 * binder, smoothstep(0.06, 0.12, localWet));
  float drainage = smoothstep(0.14, 0.64, macroSrc);
  float variation = vn(wp * 0.19 + vec2(3.7, -5.1)) * 0.58 + vn(wp * 0.67 + vec2(-2.3, 8.9)) * 0.42;
  float fineFade = 1.0 - smoothstep(0.025, 0.18, foot);
  float grain = mix(0.5, vn(wp * 3.25 + vec2(11.4, 6.2)), fineFade);
  float raw = drainage * 0.48 + variation * 0.36 + grain * 0.16;
  float lo = mix(0.58, 0.22, localWet);
  float hi = mix(0.92, 0.72, localWet);
  return smoothstep(lo, hi, raw);
}

float wetGrazingFresnel(float cosIn, float cosOut, float effRough, float puddleAmt, float rainAmt) {
  float rs = (cosIn - 1.333 * cosOut) / max(0.0001, cosIn + 1.333 * cosOut);
  float rp = (1.333 * cosIn - cosOut) / max(0.0001, 1.333 * cosIn + cosOut);
  float reflectance = 0.5 * (rs * rs + rp * rp);
  float grazingMask = smoothstep(0.015, 0.18 + 0.52 * effRough, cosIn);
  float dampAtten = (1.0 - 0.72 * effRough) * (0.34 + 0.66 * grazingMask);
  float poolAtten = mix(0.88, 0.72, rainAmt) * (0.68 + 0.32 * smoothstep(0.01, 0.12, cosIn));
  float cap = mix(0.30, mix(0.70, 0.54, rainAmt), puddleAmt);
  return min(cap, reflectance * mix(dampAtten, poolAtten, puddleAmt));
}
`;

export function wetRoadSurface({ paving = true, normalGain = 1.28 } = {}) {
  const albedo = `
      float chipHeight = clamp(0.42 * coarseChip + 0.34 * fineChip + 0.24 * clamp(0.5 + (measured.b - 0.5) * 3.0, 0.0, 1.0), 0.0, 1.0);
      float stoneCrown = mix(0.48, smoothstep(0.32, 0.78, chipHeight), stoneVis);
      float wetPatch = localWet > 0.005 ? wetRoadBreakup(wp, basin, binder, localWet, foot) : 0.0;
      float meniscus = fill * smoothstep(-0.14 - aa, 0.045 + aa, head) * (1.0 - 0.65 * puddle);
      float poreWet = clamp(
        localWet * (0.28 + 0.72 * wetPatch) * (1.0 - 0.56 * stoneCrown)
        + 0.52 * meniscus + puddle,
        0.0, 1.0
      );
      g *= 1.0 + 0.055 * (stoneCrown - 0.5) * stoneVis * (1.0 - 0.72 * localWet);
      float rubberMask = clamp(rr * 1.15 + scuff * 0.75, 0.0, 1.0);
      float porousMask = 1.0 - 0.58 * rubberMask;
      // Raised stone tips stay lighter than the saturated pores.
      float wetDark = clamp((0.36 * poreWet + 0.08 * meniscus) * porousMask + 0.06 * localWet * rubberMask, 0.0, 0.52);
      g *= max(0.46, 1.0 - wetDark + 0.045 * puddle);
      g *= mix(vec3(1.0), vec3(0.955, 0.975, 1.022), poreWet * (1.0 - 0.5 * stoneCrown) * 0.55);`;

  const rough = `
      roughnessFactor += 0.075 * binder;
      roughnessFactor *= (1.0 - 0.13 * rr - 0.08 * scuff - 0.14 * stain) * mix(0.94, 1.05, fbm(wp * 0.6));
      roughnessFactor *= (1.0 - 0.07 * rpatch + 0.05 * marb);
      ${paving ? "roughnessFactor *= mix(0.92, 1.05, age) * (1.0 - 0.05 * polish - 0.06 * seam + 0.045 * (lay - 0.5));" : ""}
      float wetRoughDrop = 0.42 * poreWet * (1.0 - 0.45 * stoneCrown) + 0.14 * rubberMask * localWet;
      roughnessFactor *= (1.0 - wetRoughDrop);
      roughnessFactor += 0.075 * stoneCrown * localWet * (1.0 - puddle);
      roughnessFactor -= 0.055 * stoneGlint * (1.0 - 0.65 * clamp(rr, 0.0, 1.0)) * (1.0 - puddle);
      float poolDepthMix = smoothstep(0.0, 0.014, poolDepth);
      float poolRough = mix(0.175, 0.085, poolDepthMix);
      roughnessFactor = clamp(mix(roughnessFactor, poolRough, puddle), 0.075, 0.96);`;

  const bumpScale = paving
    ? `(${normalGain.toFixed(2)} * (1.0 - 0.80 * puddle * smoothstep(0.0, 0.012, poolDepth) - 0.24 * meniscus * (1.0 - stoneCrown)) * aggregateBump)`
    : `(${normalGain.toFixed(2)} * (1.0 - 0.78 * puddle * smoothstep(0.0, 0.012, poolDepth) - 0.22 * meniscus * (1.0 - stoneCrown)))`;

  return { defs: wetRoadDefsGLSL, albedo, rough, bumpScale };
}
