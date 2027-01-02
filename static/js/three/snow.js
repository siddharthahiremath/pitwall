// Snow: flakes falling around the camera, and a white cover on the ground, the trees and the road. A race's own weather
// drives it (createSnow, from view3d.js); the holiday circuit (christmas.js) borrows the two builders.
import * as THREE from "three";

// ---------------------------------------------------------------- snow
export function buildSnow(time, mobile, race = false) {
  const N = race ? (mobile ? 5000 : 26000) : mobile ? 3500 : 14000, p0 = new Float32Array(N * 3);
  for (let i = 0; i < p0.length; i++) p0[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  g.setAttribute("p0", new THREE.BufferAttribute(p0, 3));
  const m = new THREE.ShaderMaterial({
    uniforms: { time, cam: { value: new THREE.Vector3() }, inten: { value: 0 }, scale: { value: 800 }, box: { value: race ? new THREE.Vector3(64, 30, 64) : new THREE.Vector3(90, 40, 90) } },
    vertexShader: `uniform float time; uniform vec3 cam; uniform float inten; uniform float scale; uniform vec3 box;
      attribute vec3 p0; varying float vA;
      void main(){
        float fall = 1.1 + p0.z * 0.9;                       // m/s, flakes flutter as they drift down the wind
        vec3 move = vec3(0.4 * time + sin(time * 0.7 + p0.x * 40.0) * 0.7, -fall * time, cos(time * 0.55 + p0.y * 37.0) * 0.6);
        vec3 lo = cam - box * 0.5;
        vec3 w = lo + mod(p0 * box * 5.0 + move - lo, box);   // world-anchored, wraps around the camera
        vec4 mv = viewMatrix * vec4(w, 1.0);
        float d = max(0.2, -mv.z);
        float on = step(fract(p0.x * 17.0 + p0.z * 29.0), inten);
        vA = on * smoothstep(0.5, 3.0, d) * (1.0 - smoothstep(box.x * 0.3, box.x * 0.5, d));
        gl_PointSize = clamp((0.05 + 0.04 * p0.y) * scale / d, 1.0, 14.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `varying float vA; void main(){ vec2 p = gl_PointCoord * 2.0 - 1.0; float r2 = dot(p, p); if (r2 > 1.0 || vA < 0.01) discard;
      gl_FragColor = vec4(vec3(0.95, 0.97, 1.0), vA * (1.0 - r2) * 0.9); }`,
    transparent: true, depthWrite: false, fog: false,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false; pts.userData.noAO = true; pts.renderOrder = 5;
  return pts;
}

// ---------------------------------------------------------------- snow cover: on the ground, and on top of the trees
// Spliced in just before lighting, so the snow is lit and shadowed like the surface under it. The texture's own
// light and dark survive faintly, which keeps the ground from turning into a flat white sheet.
export function snowify(mat, cover, top, road = false) {
  if (!mat || mat.userData.snowy) return;
  mat.userData.snowy = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = function (sh, r) {
    prev?.call(this, sh, r);
    sh.uniforms.uSnow = cover;
    const amount = road ? "uSnow * mix(0.16, 0.8, smoothstep(1.2, 4.6, abs(vSnowD) + 0.8 * (lum - 0.3)))"   // swept where the cars run
      : top
      ? "uSnow * 0.8 * smoothstep(0.15, 0.85, inverseTransformDirection(normal, viewMatrix).y)"   // what faces the sky
      : "uSnow * 0.92";
    // before the lighting model reads diffuseColor (lights_physical_fragment copies it into the material)
    const hook = ["#include <lights_physical_fragment>", "#include <lights_lambert_fragment>", "#include <lights_phong_fragment>"]
      .find((h) => sh.fragmentShader.includes(h));
    if (!hook) return;
    if (road) sh.vertexShader = sh.vertexShader.replace("void main() {", "varying float vSnowD;\nvoid main() {")
      .replace("#include <begin_vertex>", `#include <begin_vertex>\nvSnowD = uv.y * ${road.toFixed(1)};`);      // metres from the centreline
    sh.fragmentShader = sh.fragmentShader.replace("void main() {", `uniform float uSnow;${road ? " varying float vSnowD;" : ""}\nvoid main() {`)
      .replace(hook, `{
        float lum = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.72, 0.76, 0.83) * (0.8 + 0.5 * lum), ${amount});
      }
      ${hook}`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : "") + "|snow" + (road ? "R" : top ? "T" : "G");
  mat.needsUpdate = true;
}

// ---------------------------------------------------------------- a race in the snow
/** Built the first time a race's weather is a cold one. update({ fall, cover }): how hard it snows and how much lies, 0..1. */
export function createSnow({ scene, mobile, time, ground, banks, gravel, road, roadScale, grass }) {
  const cover = { value: 0 }, white = new THREE.Vector3(0.62, 0.66, 0.72), buf = new THREE.Vector2();
  snowify(ground, cover, false);
  snowify(banks, cover, false);
  snowify(gravel, cover, false);
  snowify(road, cover, false, roadScale);
  scene.traverse((o) => { if (o.isInstancedMesh && (o.userData.treeKind != null || o.userData.foliage)) snowify(o.material, cover, true); });
  const blades = grass?.U.uMean.value.clone();
  const flakes = buildSnow(time, mobile, true);
  scene.add(flakes);
  return {
    dispose() { scene.remove(flakes); flakes.geometry.dispose(); flakes.material.dispose(); },
    update(camera, renderer, { fall, cover: lying }) {
      cover.value = lying;
      if (blades) grass.U.uMean.value.copy(blades).lerp(white, 0.85 * lying);
      flakes.visible = fall > 0.02;
      if (!flakes.visible) return;
      const u = flakes.material.uniforms;
      u.cam.value.copy(camera.position);
      u.scale.value = renderer.getDrawingBufferSize(buf).y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      u.inten.value = 0.25 + 0.75 * fall;
    },
  };
}
