// The Mac app's own graphics: the Ultra level and photo mode.
// The app adds this module to the live site, which exposes its renderer as window.v3. Both features build on the
// site's own levels, so changes to the site still arrive. If a site update removes something they need, setUp()
// throws, the controls don't appear and the site is left as it was.
import * as THREE from "three";

const KEY = "pw_mac_ultra";
const mac = window.pitwallMac;
const graphics = await import("/js/graphics.js");
const BASE = (mac.cores || 8) >= 10 ? "high" : "medium";   // the site level that Ultra builds on
const sound = await import("/js/sound/index.js").catch(() => ({}));

// ---------------------------------------------------------------- full-screen drawing
const screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), flat = new THREE.Camera();
screen.frustumCulled = false;
const vertexShader = "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";
const shader = (uniforms, fragmentShader) => new THREE.ShaderMaterial({
  uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
});
const target = (type = THREE.HalfFloatType) => new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
function draw(renderer, material, to) {
  const from = renderer.getRenderTarget(), clear = renderer.autoClear;
  renderer.autoClear = false;
  screen.material = material;
  renderer.setRenderTarget(to);
  renderer.render(screen, flat);
  renderer.setRenderTarget(from);
  renderer.autoClear = clear;
}

// ---------------------------------------------------------------- sky shadows
// The site lights open shade evenly, so a garage roof or a grandstand doesn't darken what is underneath. Render a
// shadow map from one direction of the sky at a time and average many of them: the light left is what a real
// overcast dome or blue sky would give.
const fract = (x) => x - Math.floor(x);
const radical = (i, base) => { let f = 1, r = 0; for (; i > 0; i = Math.floor(i / base)) { f /= base; r += f * (i % base); } return r; };
const plastic = (i, k) => fract(0.5 + i * [0.7548776662466927, 0.5698402909980532][k]);   // evenly spread at any length
function skyDirection(i, out) {
  // Half the samples are uniform over the dome and half favour the zenith, which lights the ground the most.
  const height = Math.max(0.06, i % 2 ? Math.sqrt(plastic(i, 0)) : plastic(i, 0));
  const angle = plastic(i, 1) * Math.PI * 2, flatness = Math.sqrt(1 - height * height);
  return out.set(flatness * Math.cos(angle), height, flatness * Math.sin(angle));
}

const skyGLSL = `
  #include <packing>
  uniform sampler2D skyMap, skyWide;
  uniform mat4 skyMatrix, skyWideMatrix;
  uniform vec3 skyRay;
  uniform vec2 skyTexel;
  float litBy(sampler2D map, mat4 toMap, vec3 p) {
    vec3 at = (toMap * vec4(p, 1.0)).xyz;
    if (any(greaterThan(abs(at - 0.5), vec3(0.498)))) return 1.0;
    return step(at.z, unpackRGBAToDepth(texture2D(map, at.xy)));
  }
  // Share of the light from this direction that reaches p, and what an open sky would deliver to the same surface.
  vec2 skySample(vec3 p, vec3 n) {
    float weight = max(0.0, dot(n, skyRay)) / (0.25 + 0.5 * skyRay.y);
    vec3 q = p + (n + skyRay) * skyTexel.x;
    vec3 at = abs((skyMatrix * vec4(q, 1.0)).xyz - 0.5);
    float lit = max(at.x, at.y) < 0.49 ? litBy(skyMap, skyMatrix, q) : litBy(skyWide, skyWideMatrix, p + (n + skyRay) * skyTexel.y);
    return vec2(weight * lit, weight);
  }`;

class ShadowMaps {
  constructor(v3, count) {
    const { renderer, scene } = v3.gfx;
    this.v3 = v3;
    this.lights = Array.from({ length: count }, () => {
      const light = new THREE.DirectionalLight();
      light.castShadow = true;
      light.shadow.autoUpdate = false;
      light.shadow.bias = 0;
      return light;
    });
    this.eye = new THREE.Camera();
    // Three can only draw a shadow map while it is rendering, so render an empty scene around it.
    this.host = new THREE.Scene();
    this.host.onAfterRender = () => renderer.shadowMap.render(this.lights, scene, this.eye);
  }
  /** Draws one map for each area: [radius in metres, size in texels]. */
  draw(ray, focus, areas, withCars) {
    const { v3 } = this, { renderer } = v3.gfx;
    areas.forEach(([radius, size], k) => {
      const light = this.lights[k], lens = light.shadow.camera;
      light.target.position.copy(focus);
      light.position.copy(focus).addScaledVector(ray, 420);
      light.updateMatrixWorld();
      light.target.updateMatrixWorld();
      if (light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        light.shadow.map?.dispose();
        light.shadow.map = null;
      }
      if (lens.right !== radius) {
        Object.assign(lens, { left: -radius, right: radius, bottom: -radius, top: radius, near: 1, far: 900 });
        lens.updateProjectionMatrix();
      }
      light.shadow.needsUpdate = true;
    });
    // Live, the cars stay out of these: their shade would trail behind them at speed.
    const hidden = withCars ? [] : [...v3.cars.values()].filter((car) => car.g.visible);
    for (const car of hidden) car.g.visible = false;
    if (!withCars) v3.trees?.secondary?.(true);   // the lighter trees the site uses for its own distant shadows
    const clear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.render(this.host, flat);
    renderer.autoClear = clear;
    if (!withCars) v3.trees?.secondary?.(false);
    for (const car of hidden) car.g.visible = true;
  }
  texture(k) { return this.lights[k].shadow.map?.texture ?? null; }
  matrix(k) { return this.lights[k].shadow.matrix; }
}

class SkyShadows extends ShadowMaps {
  constructor(v3) {
    super(v3, 2);
    this.ray = new THREE.Vector3(0, 1, 0);
    this.uniforms = {
      skyMap: { value: null }, skyMatrix: { value: new THREE.Matrix4() }, skyWide: { value: null }, skyWideMatrix: { value: new THREE.Matrix4() },
      skyRay: { value: this.ray }, skyTexel: { value: new THREE.Vector2() },
    };
  }
  /** Direction i of the sky: a sharp map near the subject and, optionally, a wider one. */
  sample(i, focus, near, wide, withCars) {
    const u = this.uniforms, second = wide ? 1 : 0, step = ([radius, size]) => 3.2 * radius / size;
    this.draw(skyDirection(i, this.ray), focus, wide ? [near, wide] : [near], withCars);
    u.skyMap.value = this.texture(0);
    u.skyMatrix.value = this.matrix(0);
    u.skyWide.value = this.texture(second);
    u.skyWideMatrix.value = this.matrix(second);
    u.skyTexel.value.set(step(near), step(wide || near));
  }
}

// ---------------------------------------------------------------- shading the scene
// Runs inside the site's own resolve shader, after its contact shadows and before its haze.
const shadeGLSL = `
  ${skyGLSL}
  uniform int skyMode;            // 0 off, 1 the running average, 2 only this exposure (photo mode averages them)
  uniform sampler2D skyField, sunNear, sunFar;
  uniform mat4 sunNearMatrix, sunFarMatrix;
  uniform bool sunAdded;          // sunFar is ours: the site left these surfaces in full sun
  uniform vec3 sunAxis, sunPower, skyPower;
  uniform float skyStrength;
  uniform bool raw;               // leave this frame unblended for the super-sampler
  vec2 fieldAt(vec2 uv, float depth) {
    ivec2 size = textureSize(skyField, 0);
    vec2 at = uv * vec2(size) - 0.5, f = fract(at);
    ivec2 corner = ivec2(floor(at));
    vec2 sum = vec2(0.0);
    float weight = 0.0;
    for (int i = 0; i < 4; i++) {
      ivec2 o = ivec2(i % 2, i / 2);
      vec4 tap = texelFetch(skyField, clamp(corner + o, ivec2(0), size - 1), 0);
      vec2 xy = 1.0 - abs(f - vec2(o));
      float error = (abs(tap.b) - depth) / (0.05 + depth * 0.012);
      float w = (0.02 + xy.x * xy.y) / (1.0 + error * error);
      sum += tap.rg * w;
      weight += w;
    }
    return sum / weight;
  }
  float sunBeyond(vec3 p, vec3 n) {
    vec3 at = (sunFarMatrix * vec4(p + n * (sunAdded ? 0.35 : 0.12), 1.0)).xyz;
    if (any(greaterThan(abs(at - 0.5), vec3(0.497)))) return 1.0;
    vec2 size = vec2(textureSize(sunFar, 0)), spot = at.xy * size - 0.5, f = fract(spot);
    ivec2 o = ivec2(floor(spot)), top = ivec2(size) - 1;
    vec4 lit;
    for (int i = 0; i < 4; i++)
      lit[i] = step(at.z, unpackRGBAToDepth(texelFetch(sunFar, clamp(o + ivec2(i % 2, i / 2), ivec2(0), top), 0)));
    return mix(mix(lit.x, lit.y, f.x), mix(lit.z, lit.w, f.x), f.y);
  }
  vec3 openShade(vec3 c, vec3 p, float depth) {
    vec3 n = cross(dFdx(p), dFdy(p));
    n *= inversesqrt(max(dot(n, n), 1e-20));
    if (dot(n, eye - p) < 0.0) n = -n;
    vec2 seen = skyMode == 2 ? skySample(p, n) : fieldAt(vUv, depth);
    // One exposure is compared with the exact answer for an open sky, so that averaging them stays unbiased.
    float open = skyMode == 2 ? 2.0 * seen.x / max(0.2, 1.0 + n.y) : (seen.x + 0.06) / (seen.y + 0.08);
    float facing = max(0.0, dot(n, sunAxis)), added = 1.0;
    if (facing > 0.0) {
      vec3 q = p + n * 0.05;
      vec3 at = abs((sunNearMatrix * vec4(q, 1.0)).xyz - 0.5);
      float reach = max(at.x, at.y), edge = smoothstep(0.37, 0.48, reach);   // the site's sharp shadows end here
      float close = reach < 0.499 ? litBy(sunNear, sunNearMatrix, q) : 1.0;
      float distant = edge > 0.0 ? sunBeyond(p, n) : 1.0;
      if (sunAdded) { facing *= close; added = mix(1.0, distant, edge); }
      else facing *= mix(close, distant, edge);
    }
    vec3 direct = sunPower * facing;
    // Surfaces facing down see the ground instead, and some light always bounces back.
    vec3 shade = skyPower * (0.16 + 0.84 * mix(1.0, open, 0.5 + 0.5 * n.y));
    vec3 gain = (direct * added + shade) / (direct + skyPower);
    // Brighter than white paint could be: a lamp, a screen or a glint. Leave those alone.
    vec3 albedo = c * 3.14159 / (direct + skyPower);
    float glow = smoothstep(0.9, 1.7, max(albedo.r, max(albedo.g, albedo.b)));
    return c * mix(vec3(1.0), gain, skyStrength * (1.0 - glow));
  }`;

const fieldGLSL = (motion) => `
  ${motion}
  ${skyGLSL}
  varying vec2 vUv;
  uniform sampler2D tDepth, tDiffuse, previous;
  uniform mat4 invVP, prevVP;
  uniform vec2 pixel;
  uniform vec3 eye;
  uniform bool valid;
  uniform float cameraNear, cameraFar;
  vec3 worldAt(vec2 uv) {
    vec4 p = invVP * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).r * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }
  vec3 along(vec2 uv, vec3 p, vec2 axis) {
    vec3 a = worldAt(uv + axis) - p, b = p - worldAt(uv - axis);
    return dot(a, a) < dot(b, b) ? a : b;
  }
  void main() {
    vec2 uv = (floor(vUv / pixel) + 0.5) * pixel;
    float z = texture2D(tDepth, uv).r;
    float depth = cameraNear * cameraFar / mix(cameraFar, cameraNear, z);
    if (z >= 1.0) { gl_FragColor = vec4(1.0, 1.0, depth, 0.0); return; }
    vec3 p = worldAt(uv);
    vec3 n = cross(along(uv, p, vec2(pixel.x, 0.0)), along(uv, p, vec2(0.0, pixel.y)));
    n *= inversesqrt(max(dot(n, n), 1e-20));
    if (dot(n, eye - p) < 0.0) n = -n;
    vec2 light = skySample(p, n);
    float age = 0.0;
    vec4 then = prevVP * priorSurface(vec4(p, 1.0), texture2D(tDiffuse, uv).a < 6.0);
    vec2 at = then.xy / then.w * 0.5 + 0.5;
    if (valid && then.w > 0.0 && all(lessThan(abs(at - 0.5), vec2(0.5)))) {
      vec4 old = texture2D(previous, at);
      if (abs(old.b - then.w) < 0.03 * then.w + 0.05) {
        age = min(old.a + 1.0, 40.0);
        light = mix(old.rg, light, 1.0 / (age + 1.0));
      }
    }
    gl_FragColor = vec4(light, depth, age);
  }`;

class SkyField {
  constructor(v3, sky) {
    const from = v3.temporal.uniforms;
    this.v3 = v3;
    this.sky = sky;
    this.front = target();
    this.back = target();
    this.frame = 0;
    this.valid = { value: false };
    this.material = shader({
      tDiffuse: { value: null }, previous: { value: null }, valid: this.valid, pixel: from.pixel, eye: from.eye,
      ...Object.fromEntries(["tDepth", "invVP", "prevVP", "cameraNear", "cameraFar"].map((name) => [name, from[name]])),
      ...v3.motion.uniforms, ...sky.uniforms,
    }, fieldGLSL(v3.motion.glsl));
  }
  update(renderer, input) {
    const w = Math.ceil(input.width / 2), h = Math.ceil(input.height / 2), u = this.material.uniforms;
    if (this.front.width !== w || this.front.height !== h) {
      this.front.setSize(w, h);
      this.back.setSize(w, h);
      this.valid.value = false;
    }
    if (!this.v3.temporal.uniforms.valid.value) this.valid.value = false;   // the camera cut
    // A new direction every other frame. The map stays valid in between because it belongs to the track.
    if (this.frame++ % 2 === 0) this.sky.sample((this.frame >> 1) % 64, this.v3.shadowFocus, [120, 2048], null, false);
    u.tDiffuse.value = input.texture;
    u.previous.value = this.back.texture;
    draw(renderer, this.material, this.front);
    [this.front, this.back] = [this.back, this.front];
    this.valid.value = true;
    return this.back.texture;
  }
}

// ---------------------------------------------------------------- temporal super-resolution
// Every frame is drawn small, from a slightly different sub-pixel position. Follow each surface back to where it was
// in the finished Retina picture and add the new samples to it. The car being followed hardly moves on screen, so it
// builds up full detail within a few frames, and the site's dithered lens blur averages out on the way.
const superSampler = (v3) => {
  const from = v3.temporal.uniforms;
  return shader({
    tDiffuse: { value: null }, surface: { value: null }, past: { value: null }, fresh: { value: true },
    jitter: { value: new THREE.Vector2() }, lastJitter: { value: new THREE.Vector2() },
    ...Object.fromEntries(["tDepth", "invVP", "prevVP"].map((name) => [name, from[name]])), ...v3.motion.uniforms,
  }, `
  ${v3.motion.glsl}
  varying vec2 vUv;
  uniform sampler2D tDiffuse, tDepth, surface, past;
  uniform mat4 invVP, prevVP;
  uniform vec2 jitter, lastJitter;
  uniform bool fresh;
  vec3 toYCC(vec3 c) { return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25))); }
  vec3 toRGB(vec3 c) { return vec3(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
  // Bicubic (Catmull-Rom) in five taps, so that repeated reprojection doesn't soften the picture.
  vec4 sharpPast(vec2 uv) {
    vec2 size = vec2(textureSize(past, 0)), at = uv * size, mid = floor(at - 0.5) + 0.5, f = at - mid;
    vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
    vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2;
    vec2 p0 = (mid - 1.0) / size, p3 = (mid + 2.0) / size, p12 = (mid + w2 / w12) / size;
    vec4 sum = texture2D(past, p12) * w12.x * w12.y;
    float total = w12.x * w12.y;
    sum += texture2D(past, vec2(p12.x, p0.y)) * w12.x * w0.y; total += w12.x * w0.y;
    sum += texture2D(past, vec2(p0.x, p12.y)) * w0.x * w12.y; total += w0.x * w12.y;
    sum += texture2D(past, vec2(p3.x, p12.y)) * w3.x * w12.y; total += w3.x * w12.y;
    sum += texture2D(past, vec2(p12.x, p3.y)) * w12.x * w3.y; total += w12.x * w3.y;
    return sum / total;
  }
  void main() {
    ivec2 small = textureSize(tDiffuse, 0), top = small - 1;
    vec2 size = vec2(small), at = (vUv - jitter) * size;
    ivec2 base = ivec2(floor(at));
    vec3 sum = vec3(0.0), soft = vec3(0.0), mean = vec3(0.0), square = vec3(0.0), low = vec3(9.0), high = vec3(-9.0);
    float total = 0.0, softTotal = 0.0, closest = 0.0, nearest = 1e9;
    ivec2 front = base;
    for (int i = 0; i < 9; i++) {
      ivec2 o = base + ivec2(i % 3 - 1, i / 3 - 1), t = clamp(o, ivec2(0), top);
      vec3 c = toYCC(texelFetch(tDiffuse, t, 0).rgb);
      vec2 d = vec2(o) + 0.5 - at;
      float w = exp(-3.2 * dot(d, d));
      sum += c * w;
      total += w;
      float wide = exp(-1.5 * dot(d, d));
      soft += c * wide;
      softTotal += wide;
      closest = max(closest, w);
      mean += c;
      square += c * c;
      low = min(low, c);
      high = max(high, c);
      float depth = abs(texelFetch(surface, t, 0).a);
      if (depth < nearest) { nearest = depth; front = t; }   // a moving silhouette carries its edge with it
    }
    vec3 now = sum / total, blurred = soft / softTotal;   // smoother edges until there is a past to build on
    mean /= 9.0;
    vec3 spread = sqrt(max(vec3(0.0), square / 9.0 - mean * mean));
    vec2 there = (vec2(front) + 0.5) / size;
    vec4 world = invVP * vec4(there * 2.0 - 1.0, texelFetch(tDepth, front, 0).r * 2.0 - 1.0, 1.0);
    bool car = texelFetch(surface, front, 0).a < 0.0;
    vec4 then = prevVP * priorSurface(world / world.w, car);
    vec2 moved = then.xy / then.w * 0.5 + 0.5 + lastJitter - there - jitter;
    vec2 uv = vUv + moved;
    float worth = closest * closest, seen = 0.0;   // how close a new sample fell to this exact pixel
    vec3 result = blurred;
    // The sign of the past's alpha marks a car. Road that was behind one a moment ago has no past worth keeping:
    // using it would leave a trail of dark copies behind the car.
    ivec2 large = textureSize(past, 0);
    float mark = texelFetch(past, clamp(ivec2(uv * vec2(large)), ivec2(0), large - 1), 0).a;
    if (!fresh && then.w > 0.0 && (mark < 0.0) == car && all(lessThan(abs(uv - 0.5), vec2(0.5)))) {
      vec3 was = toYCC(max(sharpPast(uv).rgb, vec3(0.0)));
      float speed = length(moved * size);
      vec3 room = spread * mix(1.6, 0.9, smoothstep(0.5, 12.0, speed)) + 0.004;
      vec3 kept = clamp(was, max(low, mean - room), min(high, mean + room));
      // Trust the past less where it had to be pulled back to what is there now.
      float strain = length(kept - was) / (0.02 + length(spread));
      seen = min(abs(mark), mix(9.0, 4.0, smoothstep(2.0, 30.0, speed))) / (1.0 + 2.0 * strain);
      result = mix(kept, mix(blurred, now, smoothstep(0.4, 3.0, seen)), (worth + 0.02) / (worth + 0.02 + seen));
    }
    gl_FragColor = vec4(toRGB(result), (car ? -1.0 : 1.0) * (seen + worth + 0.001));
  }`);
};

// ---------------------------------------------------------------- attach to the site's renderer
function setUp(v3) {
  const { renderer, camera, composer } = v3.gfx, { temporal, grade, mb, rig, shadows } = v3;
  const passes = composer.passes, race = passes[passes.indexOf(temporal) - 1];
  for (const [name, part] of Object.entries({ temporal, grade, mb, rig, shadows, race, depth: race?.target?.depthTexture, motion: v3.motion?.glsl }))
    if (!part) throw new Error("The race view has no " + name);
  if (!renderer.getContext().getExtension("EXT_color_buffer_float")) throw new Error("No float render targets");

  // Remember what the site points its shadows at.
  v3.shadowFocus = new THREE.Vector3();
  const place = shadows.update;
  shadows.update = (focus) => { v3.shadowFocus.copy(focus); place(focus); };

  const sky = new SkyShadows(v3), field = new SkyField(v3, sky);
  const shade = {
    ...sky.uniforms, skyMode: { value: 0 }, skyField: { value: null }, skyStrength: { value: 1 }, raw: { value: false },
    sunNear: { value: null }, sunFar: { value: null }, sunAdded: { value: !shadows.far },
    sunNearMatrix: { value: rig.key.shadow.matrix }, sunFarMatrix: { value: shadows.far ? shadows.far.shadow.matrix : new THREE.Matrix4() },
    sunAxis: { value: new THREE.Vector3() }, sunPower: { value: new THREE.Color() }, skyPower: { value: new THREE.Color() },
  };
  const source = temporal.material.fragmentShader, anchor = "// Integrate a shallow aerosol layer", blend = "if (valid && prior.w";
  if (![anchor, blend, "void main() {"].every((text) => source.includes(text))) throw new Error("The resolve shader has changed");
  temporal.material.fragmentShader = source
    .replace("void main() {", shadeGLSL + "\nvoid main() {")
    .replace(anchor, "if (skyMode > 0 && z < 1.0) c = openShade(c, world.xyz, depth);\n" + anchor)
    .replace(blend, "if (valid && !raw && prior.w");
  Object.assign(temporal.uniforms, shade);
  temporal.material.needsUpdate = true;

  // The Medium level only has sun shadows within 44 m. Buildings and trees don't move and the sun barely does, so one
  // wide map lasts until the car has covered some ground.
  const distance = shadows.far ? null : new ShadowMaps(v3, 1), drawnFor = { focus: new THREE.Vector3(1e9, 0, 0), sun: new THREE.Vector3() };
  function distantSun() {
    if (drawnFor.focus.distanceTo(v3.shadowFocus) < 40 && drawnFor.sun.angleTo(shade.sunAxis.value) < 0.004) return;
    drawnFor.focus.copy(v3.shadowFocus);
    drawnFor.sun.copy(shade.sunAxis.value);
    distance.draw(shade.sunAxis.value, v3.shadowFocus, [[280, 2048]], false);
    shade.sunFar.value = distance.texture(0);
    shade.sunFarMatrix.value = distance.matrix(0);
  }

  /** Light arriving at an unshaded surface, in the units the site's materials use. */
  const dome = new THREE.Color(), horizon = new THREE.Color();
  function readLight() {
    const { key, hemi } = rig, day = v3.sun?.day ?? 1;
    shade.sunNear.value = key.shadow.map?.texture ?? null;
    shade.sunAxis.value.copy(key.position).sub(key.target.position).normalize();
    if (shadows.far) shade.sunFar.value = shadows.far.shadow.map?.texture ?? null;
    else if (key.castShadow) distantSun();
    shade.sunPower.value.copy(key.color).multiplyScalar(key.intensity);
    dome.setRGB(0.11 + 0.15 * day, 0.14 + 0.31 * day, 0.19 + 0.57 * day);
    horizon.setRGB(0.32 + 0.57 * day, 0.37 + 0.64 * day, 0.45 + 0.74 * day);
    shade.skyPower.value.copy(hemi.color).multiplyScalar(hemi.intensity)
      .add(dome.multiplyScalar(1.9)).add(horizon.multiplyScalar(0.6));
    shade.skyStrength.value = 0.35 + 0.6 * day;   // at night the light comes from lamps, not the sky
    return !!shade.sunNear.value;
  }

  // ------------------------------------------------------------ Ultra, live
  const ultra = { on: false, ratio: 1, ema: 33, at: 0, frames: 0 };
  const resolveAll = temporal.render, output = grade.render, buffer = renderer.setDrawingBufferSize;
  const resolve = Object.getPrototypeOf(temporal.constructor.prototype).render;   // only the resolve shader, without the lens
  const sampler = superSampler(v3), jitter = temporal.jitter;
  let picture = target(), before = target(), step = 0;
  for (const t of [picture, before]) t.texture.minFilter = t.texture.magFilter = THREE.LinearFilter;
  const dpr = () => Math.min(2, window.devicePixelRatio || 1);
  const FLOOR = 0.7;   // smallest scene, as a share of the window's points
  const outputFor = (ratio) => Math.min(dpr(), Math.max(1.5, ratio * 2.1));

  // Sixteen well-spread positions inside a pixel. The site uses four, close to the centre.
  temporal.jitter = function (view) {
    if (!ultra.on) return jitter.call(this, view);
    const u = sampler.uniforms, pixel = this.uniforms.pixel.value, i = step++ % 16 + 1;
    u.lastJitter.value.copy(u.jitter.value);
    u.jitter.value.set((radical(i, 2) - 0.5) * pixel.x, (radical(i, 3) - 0.5) * pixel.y);
    view.projectionMatrix.elements[8] += 2 * u.jitter.value.x;
    view.projectionMatrix.elements[9] += 2 * u.jitter.value.y;
    view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
    this.contact?.prepare(view, ++this.frame);
    this.uniforms.eye.value.copy(view.position);
  };
  temporal.render = function (r, write, read, ...rest) {
    shade.skyMode.value = 0;
    shade.raw.value = ultra.on;
    if (ultra.on && this.enabled) {
      if (!this.uniforms.valid.value) sampler.uniforms.fresh.value = true;   // the camera cut
      try {
        if (readLight()) {
          shade.skyField.value = field.update(renderer, this.sceneInput || read);
          shade.skyMode.value = 1;
        }
      } catch (e) {   // never take the race view down with it
        console.warn("Ultra is off:", e);
        apply(false);
      }
    }
    return resolveAll.call(this, r, write, read, ...rest);
  };
  grade.render = function (r, write, read, ...rest) {
    if (!ultra.on || !this.renderToScreen || ultra.photo) return output.call(this, r, write, read, ...rest);
    const { width: w, height: h } = renderer.domElement, u = sampler.uniforms;
    if (picture.width !== w || picture.height !== h) {
      picture.setSize(w, h);
      before.setSize(w, h);
      u.fresh.value = true;
    }
    u.tDiffuse.value = read.texture;
    u.surface.value = temporal.history.texture;
    u.past.value = before.texture;
    draw(renderer, sampler, picture);
    u.fresh.value = false;
    this.uniforms.sourcePixel?.value.set(1 / w, 1 / h);
    const result = output.call(this, r, write, picture, ...rest);
    [picture, before] = [before, picture];
    return result;
  };
  // The picture is about twice as fine as the scene it is built from, up to every pixel of a Retina display.
  renderer.setDrawingBufferSize = function (w, h, ratio) { return buffer.call(this, w, h, ultra.on ? outputFor(ultra.ratio) : ratio); };
  const scale = composer.setPixelRatio;
  composer.setPixelRatio = function (ratio) { return scale.call(this, ultra.on ? ultra.ratio : ratio); };

  function setRatio(ratio) {
    ultra.ratio = Math.min(dpr(), Math.max(FLOOR, ratio));
    scale.call(composer, ultra.ratio);
    const { width, height } = renderer.domElement.getBoundingClientRect(), output = outputFor(ultra.ratio);
    if (width && Math.abs(output - renderer.getPixelRatio()) > 0.01) buffer.call(renderer, width, height, output);
    temporal.uniforms.valid.value = false;
  }
  // The site aims for 60 frames a second and gives up resolution to get there. Ultra keeps its detail down to 30.
  function pace(now) {
    const ms = now - ultra.last;
    ultra.last = now;
    if (!(ms > 0 && ms < 500)) return;
    ultra.ema += (ms - ultra.ema) * 0.08;
    if (++ultra.frames < 45) return;
    const before = ultra.ratio;
    if (ultra.ema > 36 && ultra.ratio > FLOOR) {
      // Fewer pixels only help if the graphics chip is the slow part.
      if (ultra.tried && ultra.ema > ultra.tried * 0.95) { ultra.tried = 0; ultra.hold = now + 20000; return; }
      if (now > (ultra.hold || 0)) { ultra.tried = ultra.ema; setRatio(ultra.ratio * 0.88); }
    } else if (ultra.ema < 27 && ultra.ratio < dpr()) { ultra.tried = 0; setRatio(ultra.ratio * 1.1); }
    if (ultra.ratio !== before) ultra.frames = 0;
  }
  function apply(on = localStorage.getItem(KEY) === "1" && graphics.prefs.tier === BASE && !graphics.prefs.uhd) {
    if (on === ultra.on) return;
    ultra.on = on;
    sampler.uniforms.fresh.value = true;
    v3.gov.at = on ? Infinity : 0;   // Infinity parks the site's own resolution control
    field.valid.value = false;
    const { width, height } = renderer.domElement.getBoundingClientRect();
    if (!width) return;
    if (on) {
      ultra.frames = 0;
      ultra.ema = 33;
      setRatio(1);
    } else {
      buffer.call(renderer, width, height, v3.gov.max);
      scale.call(composer, v3.gov.max);
      picture.setSize(1, 1);   // 80 MB on a Retina display
      before.setSize(1, 1);
    }
  }

  // ------------------------------------------------------------ hook each frame
  const compose = composer.render;
  const watchers = new Set();
  composer.render = function (...args) {
    if (ultra.on) pace(performance.now());
    compose.apply(this, args);
    for (const fn of [...watchers]) fn();
  };
  return { v3, sky, shade, readLight, ultra, apply, watchers, race, resolve, canvas: (w, h, ratio) => buffer.call(renderer, w, h, ratio),
    scene: (ratio) => scale.call(composer, ratio) };
}

// ---------------------------------------------------------------- photo mode
// Freeze the race, then average many exposures of the same instant. Each one uses a different point on the lens, a
// different moment while the shutter is open, a different point on the sun and a different direction of the sky.
// Their average is what a real camera would have recorded.
const STOPS = [1.4, 2, 2.8, 4, 5.6, 8, 16], EXPOSURES = 192;

function photoMode(stage, local) {
  const { v3, sky, shade, readLight, ultra, watchers, race, resolve } = stage;
  const { renderer, camera, composer } = v3.gfx, { temporal, mb, rig, shadows, grade, sensor } = v3;
  const canvas = renderer.domElement;
  const average = shader({
    tDiffuse: { value: null }, previous: { value: null }, share: { value: 1 }, gap: { value: new THREE.Vector2() }, focus: { value: 10 },
  }, `
    varying vec2 vUv;
    uniform sampler2D tDiffuse, previous;
    uniform float share, focus;
    uniform vec2 gap;
    void main() {
      // Spread each exposure over the space between lens samples, so a bright lamp blurs into a disc and not dots.
      float depth = abs(texture2D(tDiffuse, vUv).a);
      vec2 uv = vUv + gap * min(3.0, abs(depth - focus) / max(0.1, depth));
      vec3 c = min(texture2D(tDiffuse, uv).rgb, vec3(80.0));
      gl_FragColor = vec4(mix(texture2D(previous, vUv).rgb, c, share), 1.0);
    }`);
  const copy = shader({ tDiffuse: { value: null } }, "varying vec2 vUv; uniform sampler2D tDiffuse; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }");
  const probe = shader({ tDepth: { value: null }, at: { value: new THREE.Vector2() }, planes: { value: new THREE.Vector2() } }, `
    uniform sampler2D tDepth;
    uniform vec2 at, planes;
    void main() { gl_FragColor = vec4(planes.x * planes.y / mix(planes.y, planes.x, texture2D(tDepth, at).r)); }`);
  let film = target(THREE.FloatType), spare = target(THREE.FloatType);
  const point = target(THREE.FloatType), latest = target();   // the last exposure, with depth, for reflections
  for (const t of [film, spare, point]) t.texture.minFilter = t.texture.magFilter = THREE.NearestFilter;

  const right = new THREE.Vector3(), up = new THREE.Vector3(), tilt = new THREE.Vector3(), axis = new THREE.Vector3(), shift = new THREE.Vector3();
  const turn = new THREE.Quaternion(), still = new THREE.Quaternion(), view = new THREE.Matrix4(), size = new THREE.Vector2();
  const shot = { on: false, taken: 0, stop: 2.8, shutter: 1 / 125, bias: 0 };

  const pose = () => ({
    at: performance.now(), p: camera.position.clone(), q: camera.quaternion.clone(), fov: camera.fov,
    cars: new Map([...v3.cars.values()].map((car) => [car, { p: car.g.position.clone(), turn: car.g.rotation.y }])),
  });
  /** Two consecutive frames of the race give the speed of the camera and every car. */
  const freeze = () => new Promise((done) => {
    const seen = [];
    const watch = () => {
      if (seen.push(pose()) < 2) return;
      watchers.delete(watch);
      mac.freeze();
      done(seen);
    };
    watchers.add(watch);
  });

  function readMotion([before, now]) {
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    shot.now = now;
    shot.step = Math.max(0.004, (now.at - before.at) / 1000);
    shot.cars = [];
    for (const [car, b] of now.cars) {
      const a = before.cars.get(car);
      const moved = a ? b.p.clone().sub(a.p) : new THREE.Vector3();
      if (moved.length() > 20) moved.set(0, 0, 0);
      shot.cars.push({ car, at: b, moved, turned: a ? wrap(b.turn - a.turn) : 0 });
    }
    shot.move = now.p.clone().sub(before.p);
    shot.spin = before.q.clone().invert().multiply(now.q);
    if (shot.move.length() > 25 || before.q.angleTo(now.q) > 0.4) { shot.move.set(0, 0, 0); shot.spin.identity(); }   // the director cut
    shot.subject = shot.cars.find((c) => c.car === v3.cars.get(v3.frameCar?.id));
    shot.p = now.p.clone();
    shot.q = now.q.clone();
    shot.fov = now.fov;
    shot.moved = false;
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(now.q);
    shot.pivot = shot.subject ? shot.subject.at.p.clone().setY(0.55) : now.p.clone().addScaledVector(forward, 40);
    shot.focus = Math.max(0.6, shot.pivot.clone().sub(now.p).dot(forward));
  }

  function resizeTo(ratio) {
    const box = canvas.getBoundingClientRect();
    stage.canvas(box.width, box.height, ratio);
    stage.scene(ratio);
    const { width, height } = composer.readBuffer;
    size.set(width | 0, height | 0);
    for (const t of [film, spare, latest]) t.setSize(size.x, size.y);
    grade.uniforms.sourcePixel?.value.set(1 / size.x, 1 / size.y);
    shot.ratio = ratio;
  }

  /** One exposure. A quick one skips the lens, shutter, sun and sky samples, to follow the mouse. */
  function expose(i, quick) {
    const k = quick ? 0 : (radical(i + 1, 5) - 0.5) * shot.shutter / shot.step;
    for (const { car, at, moved, turned } of shot.cars) {
      car.g.position.copy(at.p).addScaledVector(moved, k);
      car.g.rotation.y = at.turn + turned * k;
      car.g.updateMatrixWorld(true);
    }
    camera.quaternion.copy(shot.q);
    camera.position.copy(shot.p);
    if (!shot.moved) {
      camera.position.addScaledVector(shot.move, k);
      camera.quaternion.multiply(turn.copy(still).slerp(shot.spin, k));
    } else if (shot.subject) camera.position.addScaledVector(shot.subject.moved, k);   // a rig driving alongside
    // A thin lens: move across the aperture while keeping the plane of focus in place.
    camera.fov = shot.fov;
    camera.updateProjectionMatrix();
    const e = camera.projectionMatrix.elements;
    const iris = 0.012 / Math.tan(THREE.MathUtils.degToRad(shot.fov) / 2) / (2 * shot.stop);
    const reach = quick ? 0 : iris * Math.sqrt(plastic(i, 0)), angle = plastic(i, 1) * Math.PI * 2;
    const x = reach * Math.cos(angle), y = reach * Math.sin(angle);
    right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.position.addScaledVector(right, x).addScaledVector(up, y);
    const ax = radical(i + 1, 2) - 0.5, ay = radical(i + 1, 3) - 0.5;
    e[8] += (quick ? 0 : 2.4 * ax / size.x) - e[0] * x / shot.focus;
    e[9] += (quick ? 0 : 2.4 * ay / size.y) - e[5] * y / shot.focus;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    camera.updateMatrixWorld();
    rig.sky.position.copy(shot.p);
    rig.sky.updateMatrixWorld();

    // The sun is half a degree across.
    const sun = rig.key.userData.dir, centre = shot.sun;
    sun.copy(centre);
    if (!quick) {
      axis.set(0, 1, 0).cross(centre).normalize();
      tilt.copy(centre).cross(axis);
      const r = 0.0062 * Math.sqrt(radical(i + 1, 7)), a = radical(i + 1, 11) * Math.PI * 2;
      sun.addScaledVector(axis, r * Math.cos(a)).addScaledVector(tilt, r * Math.sin(a)).normalize();
    }
    shadows.update(v3.shadowFocus);
    for (const light of [rig.key, shadows.far]) { light?.updateMatrixWorld(); light?.target.updateMatrixWorld(); }
    if (!quick) sky.sample(i, v3.shadowFocus, [42, 2048], [260, 2048], true);

    // The paint traces its reflections in the previous exposure, exactly as it does live.
    local.reflectionFrame?.(shot.taken ? { enabled: true, history: latest,
      uniforms: { valid: { value: true }, prevVP: { value: view } } } : null);
    race.render(renderer, composer.writeBuffer, composer.readBuffer);
    local.reflectionFrame?.(null);
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const u = temporal.uniforms, input = temporal.sceneInput || composer.readBuffer;
    mb.uniforms.prevVP.value.copy(view);
    mb.uniforms.invVP.value.copy(view).invert();
    u.valid.value = false;
    u.eye.value.copy(camera.position);
    temporal.contact?.prepare(camera, i);   // only the High level has it
    temporal.contact?.render(renderer, input);
    shade.skyMode.value = readLight() && !quick ? 2 : 0;
    shade.raw.value = false;
    temporal.renderToScreen = false;
    resolve.call(temporal, renderer, latest, input);
    shade.skyMode.value = 0;

    const a = average.uniforms, spread = quick ? 0 : 0.9 / Math.sqrt(EXPOSURES) * iris / shot.focus * 0.5;
    a.tDiffuse.value = latest.texture;
    a.previous.value = film.texture;
    a.share.value = 1 / (shot.taken + 1);
    a.focus.value = shot.focus;
    const g = Math.sqrt(radical(i + 1, 13)) * spread, ga = radical(i + 1, 17) * Math.PI * 2;
    a.gap.value.set(g * e[0] * Math.cos(ga), g * e[5] * Math.sin(ga));
    draw(renderer, average, spare);
    [film, spare] = [spare, film];
    shot.taken++;
  }

  /** Runs the average through the site's own bloom, sensor and colour stages, onto the screen. */
  function develop() {
    copy.uniforms.tDiffuse.value = film.texture;
    draw(renderer, copy, composer.readBuffer);
    const gain = renderer.toneMappingExposure, g = grade.uniforms;
    renderer.toneMappingExposure = gain * 2 ** shot.bias;
    sensor?.update(0, shot.moved);   // meter again only if the camera moved
    if (shot.moved) {
      shift.copy(shot.p).addScaledVector(rig.sky.material.uniforms.solar.value, 3000).project(camera);
      const seen = shift.z < 1 && Math.abs(shift.x) < 1.6 && Math.abs(shift.y) < 1.6;
      g.sunUv.value.set(shift.x * 0.5 + 0.5, shift.y * 0.5 + 0.5);
      if (!seen) g.sunVis.value = 0;
      if (g.barrel) g.barrel.value = 0;
      if (g.glassWet) g.glassWet.value = 0;
    }
    const rest = composer.passes.slice(composer.passes.indexOf(temporal) + 1).filter((pass) => pass.enabled);
    let read = composer.readBuffer, write = composer.writeBuffer;
    ultra.photo = true;   // already full size, so the super-sampler has nothing to add
    rest.forEach((pass, i) => {
      pass.renderToScreen = i === rest.length - 1;
      pass.render(renderer, write, read, 0, false);
      if (pass.needsSwap) [read, write] = [write, read];
    });
    ultra.photo = false;
    renderer.toneMappingExposure = gain;
  }

  function restart() { shot.taken = 0; }
  function tick() {
    if (!shot.on) return;
    mac.raf(tick);
    try {
      advance();
    } catch (e) {   // the race moved to another track underneath the photo, for example
      console.warn("Photo mode closed:", e);
      shot.leave();
    }
  }
  function advance() {
    const quick = performance.now() < shot.busyUntil;
    const want = quick ? 1 : shot.quality;
    // Resizing the window makes the site resize the canvas too, which wipes it.
    if (shot.ratio !== want || canvas.width !== size.x || (composer.readBuffer.width | 0) !== size.x) { resizeTo(want); restart(); }
    if (quick) {
      restart();
      expose(0, true);
      develop();
    } else if (shot.taken < EXPOSURES) {
      expose(shot.taken, false);
      const n = shot.taken;
      if (n < 4 || n % 8 === 0 || n === EXPOSURES) develop();
    } else if (shot.stale) develop();
    shot.stale = false;
    shot.report?.(quick ? 0 : shot.taken / EXPOSURES);
  }
  /** Something about the picture changed. Dragging draws quick frames until it stops. */
  function touch(dragging) {
    restart();
    if (dragging) shot.busyUntil = performance.now() + 260;
  }
  function follow() {   // detail around a camera the site doesn't know has moved
    const h = canvas.height * camera.projectionMatrix.elements[5] / 2;
    v3.trees?.update?.(camera.position, h);
    v3.grass?.update?.(camera, shot.pivot, null);
    v3.audience?.update?.(camera, canvas.height, v3.frameCar);
  }

  return {
    shot, develop,
    async open(report, leave) {
      if (shot.on || shot.opening || !v3.on) return false;
      shot.opening = true;
      const saved = { ratio: composer._pixelRatio, canvas: renderer.getPixelRatio() };
      try {
        readMotion(await freeze());
      } catch (e) {
        console.warn("Photo mode didn't open:", e);
        mac.thaw();
        return false;
      } finally {
        shot.opening = false;
      }
      Object.assign(shot, { on: true, report, leave, saved, taken: 0, busyUntil: 0, stale: false, bias: 0, sun: rig.key.userData.dir.clone(),
        quality: Math.min(2, window.devicePixelRatio || 1), ratio: 0 });
      sound.hushSound?.(true);
      tick();
      return true;
    },
    close() {
      if (!shot.on) return;
      shot.on = false;
      const box = canvas.getBoundingClientRect(), { saved } = shot;
      stage.canvas(box.width, box.height, saved.canvas);
      stage.scene(ultra.on ? ultra.ratio : saved.ratio);
      for (const t of [film, spare, latest]) t.setSize(1, 1);
      rig.key.userData.dir.copy(shot.sun);
      temporal.uniforms.valid.value = false;
      v3.mbLast = null;   // the next live frame is a cut
      sound.hushSound?.(false);
      mac.thaw();
    },
    orbit(dx, dy) {
      const offset = shot.p.clone().sub(shot.pivot), level = Math.asin(THREE.MathUtils.clamp(offset.y / offset.length(), -1, 1));
      const lift = THREE.MathUtils.clamp(level + dy, 0.02, 1.45) - level;
      turn.setFromAxisAngle(axis.set(0, 1, 0), -dx);
      offset.applyQuaternion(turn);
      shot.q.premultiply(turn);
      right.set(offset.z, 0, -offset.x).normalize();
      turn.setFromAxisAngle(right, -lift);
      offset.applyQuaternion(turn);
      shot.q.premultiply(turn);
      shot.p.copy(shot.pivot).add(offset);
      shot.p.y = Math.max(0.18, shot.p.y);
      shot.moved = true;
      shot.focus = Math.max(0.6, shot.pivot.clone().sub(shot.p).dot(tilt.set(0, 0, -1).applyQuaternion(shot.q)));
      follow();
      touch(true);
    },
    zoom(amount) {
      const limit = Math.tan(THREE.MathUtils.degToRad(shot.fov) / 2) * Math.exp(amount);
      shot.fov = THREE.MathUtils.clamp(2 * THREE.MathUtils.radToDeg(Math.atan(limit)), 1, 90);
      shot.moved = true;
      touch(true);
    },
    focusAt(x, y) {
      probe.uniforms.tDepth.value = race.target.depthTexture;
      probe.uniforms.at.value.set(x, y);
      probe.uniforms.planes.value.set(camera.near, camera.far);
      draw(renderer, probe, point);
      const metres = new Float32Array(4);
      renderer.readRenderTargetPixels(point, 0, 0, 1, 1, metres);
      if (!(metres[0] > 0.3)) return;
      shot.focus = Math.min(metres[0], 2000);
      touch(false);
    },
    set(name, value) {
      shot[name] = value;
      if (name === "bias") shot.stale = true; else touch(false);
    },
    save() {
      develop();   // the canvas only keeps its picture until the browser has shown it
      return new Promise((done) => canvas.toBlob(done, "image/png"));
    },
  };
}

// ---------------------------------------------------------------- controls
const CAMERA = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.6"/></svg>';
const STYLE = `
  body.mac-photo > *:not(#stage):not(.mac-shoot) { visibility: hidden !important; }
  body.mac-photo #stage > canvas:not(#world3d) { visibility: hidden; }
  .mac-shoot { position: fixed; inset: 0; z-index: 9000; cursor: grab; touch-action: none; outline: 0; user-select: none; -webkit-user-select: none; color: var(--text, #fff); }
  .mac-shoot.is-dragging { cursor: grabbing; }
  .mac-shoot__bar { position: absolute; left: 50%; bottom: 28px; transform: translateX(-50%); display: flex; align-items: center; gap: 18px;
    padding: 10px 12px 10px 18px; border-radius: 12px; background: rgb(13 15 24 / .86); box-shadow: 0 6px 24px #0006; cursor: default; font-size: 13px; }
  .mac-shoot__bar label { display: grid; gap: 4px; color: var(--text-2, #c6c9d3); }
  .mac-shoot__bar input { width: 104px; accent-color: var(--brand, #ff2d55); }
  .mac-shoot__state { min-width: 104px; font-variant-numeric: tabular-nums; }
  .mac-shoot__state i { display: block; height: 3px; margin-top: 6px; border-radius: 2px; background: #fff3; overflow: hidden; }
  .mac-shoot__state i::after { content: ""; display: block; height: 100%; width: var(--done, 0%); background: var(--brand, #ff2d55); }
  .mac-shoot__tip { position: absolute; top: 24px; left: 50%; transform: translateX(-50%); padding: 7px 14px; border-radius: 999px;
    background: rgb(13 15 24 / .7); font-size: 13px; transition: opacity .6s; pointer-events: none; white-space: nowrap; }
  #cam [data-mac-photo] { display: inline-flex; align-items: center; justify-content: center; margin-left: 4px; border-left: 1px solid var(--hair); }
  #cam [data-mac-photo] .ic { width: 16px; height: 16px; }`;

function openPhoto(photo) {
  const { shot } = photo, el = document.createElement("div");
  // role=dialog also tells the app not to reload for a site update while a photo is open.
  el.className = "mac-shoot";
  el.tabIndex = -1;
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "Photo mode");
  const stop = Math.max(0, STOPS.indexOf(shot.stop)), shutters = [0, 1 / 500, 1 / 250, 1 / 125, 1 / 60, 1 / 30];
  const slider = (name, label, max, value) => `<label>${label}<input type="range" data-set="${name}" min="0" max="${max}" step="1" value="${value}"></label>`;
  el.innerHTML = `<div class="mac-shoot__tip">Drag to look around. Scroll to zoom. Click something to focus on it.</div>
    <div class="mac-shoot__bar"><div class="mac-shoot__state"><span></span><i></i></div>
      ${slider("stop", "Background blur", STOPS.length - 1, STOPS.length - 1 - stop)}
      ${slider("shutter", "Motion blur", shutters.length - 1, Math.max(0, shutters.indexOf(shot.shutter)))}
      <label>Brightness<input type="range" data-set="bias" min="-1.5" max="1.5" step="0.1" value="0"></label>
      <button class="btn btn--primary btn--sm" data-save>Save photo</button><button class="btn btn--ghost btn--sm" data-done>Done</button></div>`;
  const state = el.querySelector(".mac-shoot__state"), text = state.querySelector("span"), tip = el.querySelector(".mac-shoot__tip");
  const close = () => {
    photo.close();
    el.remove();
    document.body.classList.remove("mac-photo");
    removeEventListener("keydown", keys, true);
  };
  const save = async (button) => {
    button.disabled = true;
    button.textContent = "Saving…";
    const blob = await photo.save(), now = new Date(), two = (n) => String(n).padStart(2, "0");
    button.disabled = false;
    button.textContent = "Save photo";
    if (!blob) return;
    const name = `Pitwall ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} at ${two(now.getHours())}.${two(now.getMinutes())}.${two(now.getSeconds())}.png`;
    const link = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
    link.dataset.external = "";
    document.body.append(link);   // not el: encoding takes a moment, and the photo may have been closed since
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  };
  const keys = (e) => {
    if (e.metaKey || e.ctrlKey) return;
    if (e.key === "Escape") close();
    e.stopPropagation();   // the race view has its own single-key shortcuts
  };
  addEventListener("keydown", keys, true);
  let from = null, travelled = 0;
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest(".mac-shoot__bar")) return;
    from = [e.clientX, e.clientY];
    travelled = 0;
    el.setPointerCapture(e.pointerId);
    el.classList.add("is-dragging");
  });
  el.addEventListener("pointermove", (e) => {
    if (!from) return;
    const dx = e.clientX - from[0], dy = e.clientY - from[1];
    travelled += Math.abs(dx) + Math.abs(dy);
    from = [e.clientX, e.clientY];
    if (travelled > 4) { tip.style.opacity = 0; photo.orbit(dx * 0.005, dy * 0.004); }
  });
  el.addEventListener("pointerup", (e) => {
    if (from && travelled <= 4) photo.focusAt(e.clientX / innerWidth, 1 - e.clientY / innerHeight);
    from = null;
    el.classList.remove("is-dragging");
  });
  el.addEventListener("wheel", (e) => { e.preventDefault(); tip.style.opacity = 0; photo.zoom(e.deltaY * 0.0022); }, { passive: false });
  el.addEventListener("input", (e) => {
    const name = e.target.dataset.set, value = +e.target.value;
    if (name) photo.set(name, name === "stop" ? STOPS[STOPS.length - 1 - value] : name === "shutter" ? shutters[value] : value);
  });
  el.addEventListener("click", (e) => {
    if (e.target.closest("[data-done]")) close();
    const button = e.target.closest("[data-save]");
    if (button) save(button);
  });
  setTimeout(() => { tip.style.opacity = 0; }, 6000);
  return photo.open((done) => {
    const label = done >= 1 ? "Ready" : `Developing ${Math.floor(done * 100)}%`;
    if (text.textContent !== label) text.textContent = label;
    state.style.setProperty("--done", done * 100 + "%");
  }, close).then((opened) => {
    if (!opened) return removeEventListener("keydown", keys, true);
    document.body.classList.add("mac-photo");
    document.body.append(el);
    el.focus();
  });
}

function controls(stage, photo) {
  document.head.append(Object.assign(document.createElement("style"), { textContent: STYLE }));
  const chosen = () => localStorage.getItem(KEY) === "1" && graphics.prefs.level === BASE;
  function paint() {
    const panel = document.querySelector(".gfx");
    if (!panel?.dataset.mac || !chosen()) return;
    panel.querySelector('[value="ultra"]').checked = true;
    panel.querySelector("[data-fixed]").hidden = true;
    panel.querySelector("[data-description]").textContent =
      "Made for this Mac: a sharp Retina picture, shade from the open sky and smoother lens blur. It favours detail over frame rate.";
  }
  function choose(on) {
    if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY);
    if (on) graphics.setLevel(BASE);   // reloads the view if it was running at another level
    stage.apply();
    paint();
  }
  function extend(panel) {
    panel.dataset.mac = "1";
    panel.querySelector(".gfx__choices").insertAdjacentHTML("beforeend",
      '<label><input type="radio" name="level" value="ultra"><span>Ultra</span></label>');
    panel.querySelector("[data-fixed]").insertAdjacentHTML("beforebegin",
      '<div class="gfx__row"><span>Photo mode</span><button class="btn btn--sm btn--ghost" data-mac-photo>Take a photo</button></div>');
    panel.addEventListener("change", (e) => {
      if (e.target.name !== "level") return;
      if (e.target.value !== "ultra") return choose(false);
      e.stopImmediatePropagation();
      choose(true);
    }, true);
    paint();
  }
  graphics.onGraphics(() => queueMicrotask(() => { stage.apply(); paint(); }));
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-mac-photo]")) return void openPhoto(photo);
    const panel = document.querySelector(".gfx:not([data-mac])");   // the site has just opened it
    if (panel) extend(panel);
  });
  setInterval(() => {
    const button = document.querySelector("#cam [data-gfx]");
    if (button && !document.querySelector("#cam [data-mac-photo]"))
      button.insertAdjacentHTML("afterend", `<button data-mac-photo aria-label="Photo mode" title="Photo mode">${CAMERA}</button>`);
  }, 700);
  Object.assign(mac, { photo: () => openPhoto(photo), ultra: choose, isUltra: chosen });
}

// ---------------------------------------------------------------- start with the race view
const wait = setInterval(async () => {
  const v3 = window.v3;
  if (!v3?.gfx || !v3.trees) return;   // the scene is still being built
  clearInterval(wait);
  try {
    const local = await import("/js/three/local-light.js").catch(() => ({}));
    const stage = setUp(v3);
    controls(stage, photoMode(stage, local));
    stage.apply();
    mac.stage = stage;
  } catch (e) {
    console.warn("Mac graphics are off:", e);
  }
}, 250);
