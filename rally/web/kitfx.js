// PITWALL Rally: the surface finish of the custom parts. A kit's trim mesh carries its finish in the vertex colour (partgeo.js):
// plain trim = (1, 1, 1); brushed metal = all channels 24; a lamp lens = only green 24. The car's own trim material (one clone per
// car, as before) gets this small shader chunk, so chrome tips and lit lenses cost no extra draw call or material, and they stay on
// the panel they are fixed to when the damage system tears it off (damage.js sorts triangles by position and copies vertex colours).
// Damage may darken the colour, so a finish is recognised by "bigger than 2.5" and its strength is the channel / 24.
import * as THREE from "three";

const DEF_COMPILE = THREE.Material.prototype.onBeforeCompile, DEF_KEY = THREE.Material.prototype.customProgramCacheKey;

/** give a (cloned, per-car) trim material the finish chunk; chained after any existing onBeforeCompile (dirt, livery) */
export function patchTrim(mat) {
  if (mat.userData.kitFx) return;
  mat.userData.kitFx = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== DEF_COMPILE) prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float kFin = 0.0, kLens = 0.0;
        #ifdef USE_COLOR
        if (vColor.g > 2.5) {
          float kd = min(1.0, vColor.g / 24.0);
          if (vColor.r > 2.5) { kFin = kd; diffuseColor.rgb = vec3(0.60, 0.62, 0.66) * kd; }
          else { kLens = kd; diffuseColor.rgb = vec3(0.95, 0.90, 0.70) * kd; }
        }
        #endif`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        if (kFin > 0.0) roughnessFactor = 0.24;`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        if (kFin > 0.0) metalnessFactor = 0.35;`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        if (kFin > 0.0) {                          // no environment map in the scene: a cheap sky/ground reflection so metal reads as metal
          vec3 rv = inverseTransformDirection(reflect(-normalize(vViewPosition), normal), viewMatrix);
          totalEmissiveRadiance += kFin * mix(vec3(0.05, 0.05, 0.06), vec3(0.55, 0.62, 0.74), smoothstep(-0.25, 0.55, rv.z));
        }
        if (kLens > 0.0) totalEmissiveRadiance += kLens * vec3(1.0, 0.93, 0.74) * 1.05;`);
  };
  mat.customProgramCacheKey = () => (prevKey && prevKey !== DEF_KEY ? prevKey.call(mat) : "") + "|kitfx1";
  mat.needsUpdate = true;
}

/** the lamp materials ("headlight" / "brakelight") of a car whose lamps have a style (lamps.js): vertex colour with green well below red marks an
 *  unlit part (housing, tape, bezel: the diffuse grey is the red channel); otherwise the colour tints the lens and its emission */
export function patchLamp(mat) {
  if (mat.userData.lampFx) return;
  mat.userData.lampFx = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev && prev !== DEF_COMPILE) prev.call(mat, sh, r);
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float lHouse = 0.0;
        #ifdef USE_COLOR
        lHouse = 1.0 - step(0.55, vColor.g / max(vColor.r, 0.02));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(vColor.r), lHouse);
        #endif`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        #ifdef USE_COLOR
        if (lHouse > 0.5) roughnessFactor = vColor.r > 0.7 ? 0.22 : 0.6;
        #endif`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        #ifdef USE_COLOR
        totalEmissiveRadiance *= (1.0 - lHouse) * vColor.rgb;
        totalEmissiveRadiance += lHouse * step(0.7, vColor.r) * vec3(0.26, 0.28, 0.32) * vColor.r;
        #endif`);
  };
  mat.customProgramCacheKey = () => (prevKey && prevKey !== DEF_KEY ? prevKey.call(mat) : "") + "|lampfx1";
  mat.needsUpdate = true;
}
