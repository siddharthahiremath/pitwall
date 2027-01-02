// Hills. The world is laid out flat: every module places things at their height above the ground, and shaders shade them
// there. Only the last step of a vertex shader moves a vertex, by how much higher the land is there than under the camera:
//
//     screen position = projection * view * (flat position + up * (H(vertex) - H(camera)))
//
// so the road, cars, crowds, buildings and particles all follow the land without knowing about it, and shadows, puddles
// and local lights keep working in flat space. H is the server's height field (race/hills.py): change both together.
// What is left for the CPU: aiming cameras (lifted), putting labels on the screen (lifted), culling (the frustum patch).
// Passes with an orthographic camera (the sun's shadow map) are left flat on purpose: they are looked up in flat space.
//
// Import this before anything compiles a shader. On a track without hills it does nothing.
import * as THREE from "three";

const WAVES = 5;
// waves: (kx, ky, phase, amplitude) x 5, then the level straight (ax, ay, bx, by), then (flat radius, 1 / ramp, on, 0)
export const land = { value: Array.from({ length: WAVES + 2 }, () => new THREE.Vector4()) };

export const landGLSL = `
uniform vec4 landWave[${WAVES + 2}];
float landHeight(vec2 p) {   // p = world (x, z)
  p.y = -p.y;
  vec4 a = landWave[${WAVES}], b = landWave[${WAVES + 1}];
  vec2 e = a.zw - a.xy, q = p - a.xy;
  float t = clamp((length(q - e * clamp(dot(q, e) / dot(e, e), 0.0, 1.0)) - b.x) * b.y, 0.0, 1.0);
  float h = 0.0;
  for (int i = 0; i < ${WAVES}; i++) h += landWave[i].w * cos(dot(landWave[i].xy, p) + landWave[i].z);
  return h * t * t * t * (t * (6.0 * t - 15.0) + 10.0);
}`;
// view space in, view space out; needs projectionMatrix, viewMatrix and cameraPosition (three's vertex shader prefix)
export const onLandGLSL = `
float landLift(vec2 p) { return landWave[${WAVES + 1}].z < 0.5 ? 0.0 : landHeight(p) - landHeight(cameraPosition.xz); }
vec4 onLand(vec4 mv) {
  if (landWave[${WAVES + 1}].z < 0.5 || projectionMatrix[3][3] == 1.0) return mv;
  vec3 w = cameraPosition + mv.xyz * mat3(viewMatrix);
  mv.xyz += viewMatrix[1].xyz * landLift(w.xz);
  return mv;
}`;

// three's own materials: declare in chunks every vertex shader includes, apply where gl_Position is written
const C = THREE.ShaderChunk;
C.clipping_planes_pars_vertex += "\n" + landGLSL + onLandGLSL;
C.project_vertex = C.project_vertex.replace("gl_Position = projectionMatrix * mvPosition;", "gl_Position = projectionMatrix * onLand( mvPosition );");
THREE.ShaderLib.sprite.vertexShader = THREE.ShaderLib.sprite.vertexShader.replace(
  /vec4 mvPosition = modelViewMatrix \* vec4\( ?0\.0, 0\.0, 0\.0, 1\.0 ?\);/, "$& mvPosition = onLand( mvPosition );");
for (const lib of Object.values(THREE.ShaderLib)) if (lib.vertexShader.includes("clipping_planes_pars_vertex")) lib.uniforms.landWave = land;   // (an array of vectors: clones share the vectors)

// our own shaders: a ShaderMaterial whose vertex shader can call onLand() on the view position
export class LandMaterial extends THREE.ShaderMaterial {
  constructor(options) {
    super(options);
    if (!options) return;       // clone() copies the rest
    this.uniforms.landWave = land;
    this.vertexShader = landGLSL + onLandGLSL + "\n" + this.vertexShader;
  }
}

let span = 0;       // highest minus lowest, 0 = flat
export const hilly = () => span > 0;
export function setLand(track) {
  const h = track?.hills, v = land.value;
  span = 0;
  v[WAVES + 1].set(0, 0, 0, 0);
  if (!h) return;
  for (let i = 0; i < WAVES; i++) v[i].fromArray(h.waves[i] || [0, 0, 0, 0]);
  v[WAVES].fromArray(h.flat);
  v[WAVES + 1].set(h.inner, 1 / h.ramp, 1, 0);
  span = h.waves.reduce((s, w) => s + Math.abs(w[3]), 0) * 2;
}
export function height(x, z) {   // the land's height at three's (x, z)
  if (!span) return 0;
  const v = land.value, y = -z, a = v[WAVES], b = v[WAVES + 1];
  const ex = a.z - a.x, ey = a.w - a.y, qx = x - a.x, qy = y - a.y;
  const u = Math.min(1, Math.max(0, (qx * ex + qy * ey) / (ex * ex + ey * ey)));
  const t = Math.min(1, Math.max(0, (Math.hypot(qx - ex * u, qy - ey * u) - b.x) * b.y));
  if (!t) return 0;
  let s = 0;
  for (let i = 0; i < WAVES; i++) s += v[i].w * Math.cos(v[i].x * x + v[i].y * y + v[i].z);
  return s * t * t * t * (t * (6 * t - 15) + 10);
}
// where a flat world position appears to a camera at `eye` (moves p, returns it)
export function lifted(p, eye) {
  if (span) p.y += height(p.x, p.z) - height(eye.x, eye.z);
  return p;
}

// Culling: test things where they are drawn. The camera's place comes from the matrix itself (the point where its x, y and
// w planes meet), so every perspective pass (mirrors, reflections) is right too. Orthographic ones stay flat.
const F = THREE.Frustum.prototype, setMatrix = F.setFromProjectionMatrix, hitSphere = F.intersectsSphere, hitBox = F.intersectsBox;
const _m = new THREE.Matrix3(), _e = new THREE.Vector3(), _s = new THREE.Sphere(), _b = new THREE.Box3();
F.setFromProjectionMatrix = function (m, system) {
  const e = m.elements;
  this.landEye = null;
  if (span && (e[3] || e[7] || e[11])) {
    _m.set(e[0], e[4], e[8], e[1], e[5], e[9], e[3], e[7], e[11]);
    if (Math.abs(_m.determinant()) > 1e-12) {
      _e.set(-e[12], -e[13], -e[15]).applyMatrix3(_m.invert());
      this.landEye = height(_e.x, _e.z);
    }
  }
  return setMatrix.call(this, m, system);
};
F.intersectsSphere = function (sphere) {
  if (!span || this.landEye == null) return hitSphere.call(this, sphere);
  _s.copy(sphere);
  _s.center.y += height(sphere.center.x, sphere.center.z) - this.landEye;
  _s.radius += Math.min(span, sphere.radius * 0.12);      // the land's slope across it
  return hitSphere.call(this, _s);
};
F.intersectsBox = function (box) {
  if (!span || this.landEye == null) return hitBox.call(this, box);
  const x = (box.min.x + box.max.x) / 2, z = (box.min.z + box.max.z) / 2, d = height(x, z) - this.landEye;
  const r = Math.min(span, Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) * 0.06);
  _b.copy(box); _b.min.y += d - r; _b.max.y += d + r;
  return hitBox.call(this, _b);
};

// The ground: a grid fine enough to follow the land next to the road, growing coarser out to the horizon.
export function groundGeometry(cx, cy, minx, maxx, miny, maxy, reach, step) {
  const axis = (lo, hi, c) => {
    const out = [];
    for (let x = lo - 180; x < hi + 180 + step; x += step) out.push(x);
    for (let d = step * 1.3, x = out.at(-1) + d; ; d *= 1.3, x += d) { out.push(Math.min(x, c + reach)); if (x >= c + reach) break; }
    for (let d = step * 1.3, x = out[0] - d; ; d *= 1.3, x -= d) { out.unshift(Math.max(x, c - reach)); if (x <= c - reach) break; }
    return out;
  };
  const xs = axis(minx, maxx, cx), ys = axis(miny, maxy, cy), nx = xs.length, ny = ys.length;
  const pos = new Float32Array(nx * ny * 3), uv = new Float32Array(nx * ny * 2), nor = new Float32Array(nx * ny * 3), idx = [];
  for (let j = 0, k = 0; j < ny; j++) for (let i = 0; i < nx; i++, k++) {
    // laid out like the CircleGeometry it replaces: x, y in the plane, turned flat by the mesh
    pos[k * 3] = xs[i] - cx; pos[k * 3 + 1] = ys[j] - cy; nor[k * 3 + 2] = 1;
    uv[k * 2] = 0.5 + (xs[i] - cx) / reach / 2; uv[k * 2 + 1] = 0.5 + (ys[j] - cy) / reach / 2;
    if (i < nx - 1 && j < ny - 1) idx.push(k, k + 1, k + nx, k + 1, k + nx + 1, k + nx);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}
