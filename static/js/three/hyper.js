// Reflect about the local tangent at the subject. Fade the planar image
// where the road curves away, leaving the environment probe in the distance.
import { altitude, slope } from "./relief.js";
import { circuitGLSL, circuitLight } from "./circuit-light.js";
import { Waves, TyreWake, RainField, Splash } from "./waves.js";
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { skyField } from "./cycle.js";
import { Reflector } from "three/addons/objects/Reflector.js";
export { flyDrop } from "./waves.js";
export { treeModels } from "./woodland.js";

// The analytic sun supplies direct light. Limit the recorded sun before
// mip generation or a single 44000-unit texel lights the entire car.
export function streamDaylight() {
  new RGBELoader().setDataType(THREE.HalfFloatType).load("/assets/kloofendal_38d_partly_cloudy_puresky_2k.hdr",map=>{
    const data=map.image.data, ceiling=THREE.DataUtils.toHalfFloat(2.2);
    for(let i=0;i<data.length;i++) if(data[i]>ceiling)data[i]=ceiling;
    map.wrapS=THREE.RepeatWrapping;
    map.generateMipmaps=true;
    map.minFilter=THREE.LinearMipmapLinearFilter;
    skyField.cloudPhoto.value=map;
  },undefined,()=>{}); // Procedural clouds remain active offline.
}

export function roadReflection(mobile, time, maxSize = 1536) {
  // Use the Three reflector for its mirrored frustum and oblique near plane.
  // The visible surface is still the normal asphalt mesh, with its own BRDF.
  const mirror = new Reflector(new THREE.PlaneGeometry(), { multisample: 0, textureWidth: 1, textureHeight: 1 });
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.y = 0.02;
  mirror.updateMatrixWorld();
  const target = mirror.getRenderTarget();
  target.texture.generateMipmaps = true;
  target.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const vp = new THREE.Matrix4(), size = new THREE.Vector2();
  const roadPlane=new THREE.Vector4(), up=new THREE.Vector3(), face=new THREE.Vector3(0,0,1);
  const waves = new Waves(mobile ? 128 : 192);
  const waveMap = new THREE.DataTexture(waves.slopes, waves.n, waves.n, THREE.RGFormat);
  waveMap.minFilter = waveMap.magFilter = THREE.LinearFilter;
  const waveGrid = new THREE.Vector4();
  const trail = new TyreWake();
  const trailMap = new THREE.DataTexture(trail.data, trail.width, trail.rows, THREE.RGFormat);
  trailMap.minFilter = trailMap.magFilter = THREE.LinearFilter;
  const trailFrame = new THREE.Vector4();
  const strength = { value: 0 }, rain = { value: 0 };
  return {
    waves, trail,
    updateWaves(dt, focus, now) {
      if (focus) {
        trail.draw(focus.x, -focus.y, focus.h, now);
        trailFrame.set(focus.x, -focus.y, Math.cos(focus.h), Math.sin(focus.h));
        trailMap.needsUpdate = true;
      } else {
        trailFrame.set(0, 0, 0, 0);
        trail.paths.length = 0;
      }
      waves.advance(dt);
      waveMap.needsUpdate = true;
      waveGrid.set(waves.x, waves.z, 1 / waves.spacing, 1 / waves.n);
    },
    uniforms: { roadPlane:{value:roadPlane}, trailMap: { value: trailMap }, trailFrame: { value: trailFrame },
      waveMap: { value: waveMap }, waveGrid: { value: waveGrid }, roadImage: { value: target.texture }, roadVP: { value: vp }, roadStrength: strength, roadTime: time, roadRain: rain },
    defs: `
      uniform sampler2D roadImage, waveMap, trailMap;
      uniform vec4 waveGrid, trailFrame;
      uniform mat4 roadVP; uniform vec4 roadPlane;
      uniform float roadStrength, roadTime, roadRain;
      // Unpolarised Fresnel reflectance at the air/water interface.
      // The two polarisations have different responses near grazing angles.
      const float waterIOR = 1.333;
      // A ring can cross either tile boundary. Its support plus centre
      // jitter stays below one tile, so only four nearby seeds contribute.
      vec2 rainRing(vec2 p, vec2 cell) {
        float cycle = roadTime * (1.15 + h21(cell + 9.0)) + h21(cell);
        float age = fract(cycle);
        vec2 seed = cell + floor(cycle) * vec2(13.0, 7.0);
        vec2 delta = p - cell - .98 * (vec2(h21(seed), h21(seed + 5.7)) - .5);
        float r = length(delta);
        float wave = r - (.33 + .11 * h21(seed + 1.7)) * age;
        float envelope = smoothstep(-.19, -.025, wave) * (1.0 - smoothstep(.0, .055, wave));
        return delta / max(r, .001) * sin(wave * 83.0) * envelope
          * smoothstep(.0, .09, age) * (1.0 - smoothstep(.28, 1.0, age));
      }
      vec2 rainField(vec2 p) {
        vec2 c = floor(p);
        return rainRing(p,c) + rainRing(p,c+vec2(1,0))
          + rainRing(p,c+vec2(0,1)) + rainRing(p,c+vec2(1,1));
      }
    `,
    post: `
      if (roadStrength > 0.0) {
        vec4 clip = roadVP * vec4(vWP, 1.0);
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        // A shallow pool already has a smooth surface. Only the damp
        // aggregate around it should scatter the reflected image.
        vec2 grain = texture2D(nrmTex, p1).xy - 0.5;
        vec2 ripple = vec2(vn(wp * 9.0 + roadTime * 1.6), vn(wp * 13.0 - roadTime * 1.9)) - 0.5;
        float footprint = length(fwidth(wp));
        float detail = 1.0 - smoothstep(0.018, 0.095, footprint);
        vec2 fieldUv = (wp * waveGrid.z - waveGrid.xy + 0.5) * waveGrid.w;
        float border = max(abs(fieldUv.x - 0.5), abs(fieldUv.y - 0.5));
        vec2 wake = (texture2D(waveMap, fieldUv).rg * 255.0 - 128.0) / 100.0;
        wake *= (1.0 - smoothstep(0.39, 0.49, border)) * (1.0 - smoothstep(0.1, 0.4, footprint));
        // At driver height the longitudinal footprint spans metres. Keep
        // the transverse crests visible even when tiny rain rings filter out.
        vec2 relative = wp - trailFrame.xy;
        vec2 axis = trailFrame.zw;
        vec2 track = vec2(dot(relative, axis.yx), dot(relative, axis * vec2(1.0,-1.0)));
        vec2 coord = (track + vec2(16.0)) / vec2(32.0,96.0);
        float margin = max(abs(coord.x - 0.5), abs(coord.y - 0.5));
        vec2 trail = texture2D(trailMap, coord).rg * (1.0 - smoothstep(0.43,0.5,margin)) * dot(axis,axis);
        float crest = trail.y * (0.65 + 0.55 * vn(wp * 12.0 + roadTime * 2.0));
        vec2 slope = wake * 0.21 + ripple * crest * 0.085;
        // Visible drops feed the local wave grid. Fade into procedural
        // impacts only outside the simulated area.
        float distantRain = smoothstep(0.36, 0.49, border);
        if (detail * distantRain > 0.0 && puddle * roadRain > 0.0) {
          mat2 turn = mat2(.8, .6, -.6, .8);
          vec2 rings = rainField(wp * 1.65) + rainField(turn * wp * 2.72 + 3.7) * turn;
          slope += rings * (0.021 * detail * roadRain * distantRain);
        }
        // Trace the view through the water to the aggregate underneath.
        // Snell refraction limits how far the bottom shifts at grazing angles.
        vec3 incident = normalize(vWP - cameraPosition);
        vec3 surface = normalize(roadPlane.xyz-vec3(slope.x,0.0,slope.y));
        vec3 transmitted = refract(incident, surface, 1.0 / waterIOR);
        // Recover the local bed slope from screen derivatives, then intersect
        // the refracted ray with that slope instead of a flat bottom.
        vec2 dx = dFdx(wp), dy = dFdy(wp);
        vec2 dz = vec2(dFdx(poolDepth), dFdy(poolDepth));
        mat2 fineGrad = mat2(dFdx(fineUv), dFdy(fineUv));
        mat2 coarseGrad = mat2(dFdx(coarseUv), dFdy(coarseUv));
        vec3 throughWater = vec3(1.0);
        if (poolDepth > 0.0) {
          float det = dx.x * dy.y - dx.y * dy.x;
          vec2 bed = abs(det) < 1e-10 ? vec2(0.0)
            : vec2(dz.x * dy.y - dz.y * dx.y, dx.x * dz.y - dy.x * dz.x) / det;
          float slopeAlongRay = clamp(dot(bed, transmitted.xz), -0.32, 0.32);
          float path = min(poolDepth / max(0.4, -transmitted.y - slopeAlongRay), 0.28);
          // Explicit gradients keep both layers sharp under moving ripples.
          vec2 shift = transmitted.xz * path;
          vec3 fine = textureGrad(map, fineUv + shift / fineTile, fineGrad[0], fineGrad[1]).rgb;
          vec3 coarse = textureGrad(map, coarseUv + grainRotation * shift / coarseTile, coarseGrad[0], coarseGrad[1]).rgb;
          vec3 bottom = mix(fine, coarse, blendStone);
          vec3 stone = (bottom + 0.002) / (mix(ga, gb, blendStone) + 0.002);
          vec3 transmission = exp(-vec3(0.92, 0.46, 0.24) * path);
          throughWater = mix(vec3(1.0), transmission * stone, puddle * roadStrength);
        }
        vec3 viewSlope = mat3(viewMatrix) * vec3(slope.x, 0.0, slope.y);
        uv += mix(grain * 0.025, ripple * (0.0025 * roadRain) + viewSlope.xz / (1.0 + 44.0 * length(viewSlope)), puddle);
        vec2 edge = min(uv, 1.0 - uv);
        float fade = smoothstep(0.0, 0.035, min(edge.x, edge.y))
          * (1.0-smoothstep(0.07,0.74,abs(dot(roadPlane,vec4(vWP,1.0)))));
        float cosIn = clamp(dot(-incident, surface), 0.0, 1.0);
        float cosOut = clamp(dot(-transmitted, surface), 0.0, 1.0);
        float fresnel = wetGrazingFresnel(cosIn, cosOut, material.roughness, puddle, roadRain);
        float depthMix = smoothstep(0.0, 0.014, poolDepth);
        float wetFilm = localWet * (0.15 + 0.32 * wetPatch + 0.18 * rr)*(1.0-0.27*stoneCrown);
        float film = roadStrength * fade * mix(wetFilm + 0.12 * damp, 1.0, puddle);
        // The swept centre exposes darker aggregate. Foam at the edges
        // scatters the reflected sky, fading as the tracks fill back in.
        // Tyres also clear the thin film between pools, leaving a subtler
        // dark line that connects one patch of disturbed water to the next.
        float cleared = trail.x * mix(0.74 * uWetA, 1.0 - 0.62 * depthMix, puddle);
        film *= 1.0 - 0.78 * cleared;
        throughWater *= 1.0 - 0.65 * cleared;
        // Aggregate protruding above shallow water breaks up the reflected
        // image. Deep standing water retains a smoother Fresnel reflection.
        float aggregate=mix(0.22,0.85,clamp(0.58*rr+0.42*basin,0.0,1.0));
        float disturbed=min(2.0,length(wake)*6.0+crest*2.0);
        float blur=mix(4.2,0.36+1.45*(1.0-depthMix)+0.72*roadRain+disturbed,puddle);
        vec3 image=textureLod(roadImage,uv,blur).rgb;
        film*=mix(0.65+0.26*aggregate,0.96,depthMix);
        // Replace the sky probe inside a pool so it cannot wash out a
        // darker car or building captured by the mirrored camera.
        // Suppress the broad sky reflection on the cleared rubber path.
        // Otherwise the probe simply replaces the planar reflection there.
        float exposed = 1.0 - 0.82 * cleared;
        // The mirrored camera already includes the sky. Suppress the
        // leftover bright probe along the transition from film to pool.
        float shoulder = 4.0 * puddle * (1.0 - puddle);
        exposed *= 1.0 - 0.38 * shoulder * roadStrength;
        reflectedLight.directSpecular *= exposed;
        reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular * exposed, image * fresnel, film);
        vec3 scatterTint = vec3(0.04,0.046,0.055)+min(image,vec3(1.25))*0.42;
        reflectedLight.indirectSpecular += scatterTint * 0.24 * crest * roadStrength * uWetA;
        // Broken crests scatter sky light, strongest in the fresh tyre wake.
        reflectedLight.indirectSpecular += scatterTint * film * puddle
          * min(0.38, 1.3 * length(slope) + 0.52 * crest);
        reflectedLight.indirectDiffuse *= throughWater * (1.0 - film * fresnel);
        reflectedLight.directDiffuse *= throughWater * (1.0 - film * fresnel);
      }
    `,
    render(renderer, scene, camera, wet, roads, grass, cars, drops, subject) {
      const x=subject?.x ?? camera.position.x, z=subject ? -subject.y : camera.position.z;
      const {rise,bank}=slope(x,z,0);
      up.set(-rise,1,-bank).normalize();
      mirror.position.set(x,altitude(x,z)+0.02,z);
      mirror.quaternion.setFromUnitVectors(face,up);
      mirror.updateMatrixWorld();
      roadPlane.set(up.x,up.y,up.z,-up.dot(mirror.position));
      strength.value = THREE.MathUtils.smoothstep(wet, 0.08, 0.32)
        * (1 - THREE.MathUtils.smoothstep(camera.position.y-mirror.position.y, 30, 65));
      if (up.dot(camera.position)+roadPlane.w<0.03) strength.value=0;
      if (!strength.value) return;
      rain.value = drops?.visible ? drops.material.uniforms.inten.value : 0;
      renderer.getDrawingBufferSize(size);
      const scale = Math.min(mobile ? 0.65 : 0.75, (mobile ? 640 : maxSize) / Math.max(1, size.x, size.y));
      target.setSize(Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale)));
      // Don't sample the target while rendering to it, or reflect name tags.
      const hidden = [...roads, grass, drops].filter(o => o?.visible);
      for (const m of cars.values()) {
        if (m.label.visible) hidden.push(m.label);
        if (m.shadow?.visible) hidden.push(m.shadow);
      }
      for (const o of hidden) o.visible = false;
      try {
        mirror.onBeforeRender(renderer, scene, camera);
        vp.multiplyMatrices(mirror.camera.projectionMatrix, mirror.camera.matrixWorldInverse);
      } finally {
        for (const o of hidden) o.visible = true;
      }
    },
  };
}

// Keep the whole car in frame on a portrait display. Match the zoom immediately
// when the director cuts between cameras at different distances from the car.
export function tvFov(distance, aspect) {
  const halfHeight = Math.max(3.8, 5.5 / Math.max(0.2, aspect));
  return THREE.MathUtils.clamp(2 * Math.atan2(halfHeight, distance) * 180 / Math.PI, 1.5, 85);
}

export function focusLens(u, camera, shot, hasCar, daylight=0, stop=0, broadcast=false, tvGate=.0054) {
  // Recover focal length from the Director's field of view. The manual
  // broadcast zoom has a 5.4 mm high gate. Surveyed trackside heads
  // carry larger sensors. Their gate stays fixed through the take.
  const fieldCamera=broadcast && shot==="tv";
  const gate=fieldCamera ? tvGate : 0.024;
  const focal=0.5*gate/Math.tan(THREE.MathUtils.degToRad(camera.fov)/2);
  const focus = u.carDepth.value;
  const tracking = hasCar && ["tv", "chase", "orbit", "parade"].includes(shot);
  // Panning heads stop down further for the longer exposure. The shutter
  // integrates this infinity radius at each actual surface depth.
  const fStop=2.8+daylight*(fieldCamera ? 3.43+0.41*stop : 0);
  // Keep an approaching wing within the lens's depth of field. Stop
  // down until the front of a 6 m subject falls inside the circle of
  // confusion, or until the iris reaches f/16. This affects defocus
  // with distance only, never the surface definition at focus.
  let pupil=focal/fStop;
  if(fieldCamera && tvGate>.0054) {
    const clear=Math.max(.1,focus-focal);
    const limit=2*gate*clear*(.00047/3)*Math.max(0,focus-3)/focal;
    pupil=Math.min(pupil,.082,Math.max(focal/16,limit));
  }
  const radius=tracking ? focal*pupil/(2*Math.max(0.1,focus-focal)*gate) : 0;
  u.aperture.value.set(radius / camera.aspect, radius);
}

// The brightest point in the panorama is at longitude 36°, elevation 38°.
// Use that same direction for the shadow map, glare and direct sunlight.
export const sun = new THREE.Vector3().setFromSphericalCoords(1, 52 * Math.PI / 180, 54 * Math.PI / 180);

// Stream the photo after the first frame can already be drawn with the procedural
// sky. A missing HDR asset leaves the fallback environment and sky intact.
export function loadSky(renderer, scene, sky, clouds, cover, fallback) {
  new RGBELoader().load("/assets/kloofendal_38d_partly_cloudy_puresky_2k.hdr", texture => {
    texture.wrapS = THREE.RepeatWrapping;
    const material = new THREE.ShaderMaterial({
      uniforms: { panorama: { value: texture }, storm: cover, lighting: { value: false } },
      side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = position;
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: `
        #include <common>
        uniform sampler2D panorama;
        uniform float storm;
        uniform bool lighting;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          vec3 sky = texture2D(panorama, equirectUv(d)).rgb;
          // Keep the solar disk out of the diffuse lighting integral. The
          // directional light already accounts for it and casts the shadows.
          if (lighting) {
            vec3 bounce = mix(vec3(0.08,0.085,0.095), vec3(0.16,0.17,0.12), smoothstep(-0.5,-0.08,d.y));
            sky = mix(bounce, min(sky * 1.25, vec3(4.0)), smoothstep(0.015,0.06,d.y));
          } else {
            sky = min(sky * vec3(0.95,1.26,1.62), vec3(36.0));
            float luminance = dot(sky, vec3(0.2126, 0.7152, 0.0722));
            vec3 overcast = vec3(0.24,0.30,0.38) * (0.6 + luminance / (0.6 + luminance));
            overcast = mix(vec3(0.34,0.415,0.515), overcast, smoothstep(0.0,0.32,d.y));
            sky = mix(sky, overcast, storm);
          }
          gl_FragColor = vec4(sky, 1.0);
        }`,
    });
    const capture = new THREE.Scene(), dome = new THREE.Mesh(sky.geometry, material);
    dome.scale.setScalar(100);
    capture.add(dome);
    const pmrem = new THREE.PMREMGenerator(renderer);
    material.uniforms.lighting.value = true;
    scene.environment = pmrem.fromScene(capture, 0, 0.1, 1000).texture;
    material.uniforms.lighting.value = false;
    pmrem.dispose();
    fallback.dispose();
    sky.material.dispose();
    sky.material = material;
    // Blend in moving rain clouds as weather closes in.
    clouds.onBeforeRender = () => { clouds.material.uniforms.stormAlpha.value = cover.value; };
  }, undefined, () => console.warn("Sky panorama unavailable, using the procedural sky."));
}

// Metres in car space, projected onto the existing shadow quad. The four
// narrow patches stay attached to the tyres even when sun shadows are off.
export function contactPatch(ctx, w, h, wheels) {
  ctx.translate(w / 2, h / 2);
  ctx.scale(w / 6.4, h / 2.9);
  function patch(x, y, rx, ry) {
    ctx.save();
    ctx.translate(x, y); ctx.scale(rx, ry);
    const shade = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    shade.addColorStop(0, "black");
    shade.addColorStop(0.48, "rgba(0,0,0,0.8)");
    shade.addColorStop(1, "transparent");
    ctx.fillStyle = shade;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  // The tunnels narrow behind the sidepods. Leave daylight beneath
  // the raised nose and separate the front wing from the floor.
  ctx.globalAlpha=0.91;
  patch(-0.42, 0, 2.41, 1.19);
  patch(-1.92, 0, 1.04, 0.85);
  ctx.globalAlpha=0.54;
  patch(1.56, 0, 1.43, 0.4);
  // A continuous span beneath the low front plane. Taper out at the
  // endplates, leaving a gap behind it before the forward contact pair.
  ctx.globalAlpha=0.72;
  for(const side of [-1,1])patch(2.67,side*0.45,0.42,0.69);
  ctx.globalAlpha=1;
  for (const p of Object.values(wheels)) {
    patch(p.x + 0.25, p.z, 0.49, 0.32);
    patch(p.x + 0.25, p.z, 0.255, p.x>0 ? 0.196 : 0.248);
  }
}

// Each batch is shared across every garage. Recessed bays, overhead lighting
// and a glazed timing gallery give the pit wall real depth from moving cameras.
export function garageParts(merge) {
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w,h,d).translate(x,y,z);
  const metal = new THREE.MeshStandardMaterial({ color: 0xa0a7ad, metalness: 0.48, roughness: 0.4 });
  const frame = [box(9.8,0.22,12,0,9.08,0), box(9.8,0.24,2.6,0,6.48,5.6)];
  const lights = [];
  for (const x of [-4.5,4.5]) frame.push(box(0.74,5,4,x,2.5,4));
  for (let i = -3; i <= 3; i++) frame.push(box(0.075,2.6,0.16,i*1.6,7.75,5.67));
  for (const z of [2.8,4.5,6.2]) lights.push(box(7.9,0.07,0.17,0,4.64,z));
  return {
    shell: [box(9.8,6.4,9,0,3.2,-2.5), new THREE.MeshStandardMaterial({color:0x353940})],
    inside: [box(9.8,2.55,11.6,0,7.7,-0.2), new THREE.MeshStandardMaterial({
      color:0x364e5d, metalness:0.68, roughness:0.13, envMapIntensity:1.7,
    })],
    frame: [merge(frame), metal],
    light: [merge(lights), new THREE.MeshBasicMaterial({color:new THREE.Color(2.3,2.45,2.6)})],
  };
}

export function canopy(stand, material, merge) {
  const parts = [];
  for (let x = -32; x <= 32; x += 8) {
    parts.push(new THREE.BoxGeometry(0.18,0.36,17.5).translate(x,12.18,7));
    parts.push(new THREE.BoxGeometry(0.22,10.6,0.22).rotateX(-1.22).translate(x,10.45,10.6));
  }
  for (const z of [0,4,8,12]) parts.push(new THREE.BoxGeometry(70,0.15,0.16).translate(0,11.94,z));
  const truss = new THREE.Mesh(merge(parts), material);
  truss.castShadow = truss.receiveShadow = true;
  stand.add(truss);
}

// Two concentric shadow maps. The second light only supplies depth, so adding
// coverage can't change the amount of sunlight or the weather response.
const broadcastRadius=7, defaultRadius=44;
let stadium=false;
export function shadowRanges(scene, light, mobile, broadcast = false) {
  stadium=broadcast;
  // Broadcast crops the high-resolution range to the car and its immediate
  // surroundings. Keep phone rendering to one map on this preset.
  const wide = !broadcast || !mobile;
  const far = new THREE.DirectionalLight(0xffffff, 0);
  far.castShadow = wide;
  // Render both maps once per frame and reuse them during the AO pass.
  light.shadow.autoUpdate = far.shadow.autoUpdate = false;
  const size = mobile ? 1024 : 2048;
  far.shadow.mapSize.set(size, size);
  far.shadow.bias = broadcast ? -0.000063 : -0.00012;
  far.shadow.normalBias = broadcast ? 0.06 : 0.075;
  if (wide) scene.add(far, far.target);
  if (broadcast) {
    light.shadow.bias = mobile ? -0.000025 : -0.0000025;
    light.shadow.normalBias = mobile ? 0.022 : 0.00135;
  }
  const sun=light.userData.dir;
  const right = new THREE.Vector3().crossVectors(light.up, sun).normalize();
  const up = new THREE.Vector3().crossVectors(sun, right);
  function place(source, radius, focus) {
    const camera = source.shadow.camera;
    if (camera.right !== radius) {
      Object.assign(camera, { left: -radius, right: radius, bottom: -radius, top: radius, near: 1, far: 900 });
      camera.updateProjectionMatrix();
    }
    // Anchor the fine grid to the moving car. Snapping it to the circuit
    // makes narrow wing shadows jump across the nose by a texel at a time.
    // Keep the distant map and single-map presets fixed in world space.
    const step = 2 * radius / source.shadow.mapSize.x;
    const centre = source.target.position.copy(focus);
    if (!(broadcast && wide && source===light)) for (const axis of [right, up]) {
      const offset = focus.dot(axis);
      centre.addScaledVector(axis, Math.round(offset / step) * step - offset);
    }
    source.position.copy(centre).addScaledVector(sun, 400);
    source.shadow.needsUpdate = true;
  }
  return {
    far:wide ? far : null,
    update(focus) {
      right.crossVectors(light.up,sun).normalize();
      up.crossVectors(sun,right);
      place(light, broadcast && wide ? broadcastRadius : defaultRadius, focus);
      if (wide) place(far, broadcast ? 158 : 256, focus);
    },
    setEnabled(enabled) { light.castShadow = enabled; far.castShadow = wide && enabled; },
  };
}

// Blend before either map's edge. In the overlap use a single visibility value
// rather than multiplying shadows, which would leave a dark band.
const shadowGLSL = span => `
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
  float edgeBlend(vec4 coord) {
    vec2 d = abs(coord.xy / coord.w * 2.0 - 1.0);
    return smoothstep(0.74, 0.98, max(d.x, d.y));
  }
  // At a grazing angle one pixel can cover several metres of asphalt.
  // Integrate across its footprint so a narrow gantry shadow can't fall
  // between two pixel centres. Close surfaces keep the usual soft filtering.
  float sampleRange(sampler2D depths, DirectionalLightShadow s, vec4 coord, vec3 footprint, float metres) {
    if (metres < 0.5) return getShadow(depths, s.shadowMapSize, s.shadowBias, s.shadowRadius, coord);
    vec3 stepUV = footprint * min(1.0, 12.0 / metres) / 12.0;
    float sum = 0.0;
    for (int tap = 0; tap < 12; tap++) {
      vec3 p = coord.xyz + stepUV * (float(tap) - 5.5);
      sum += texture2DCompare(depths, p.xy, p.z + s.shadowBias);
    }
    return sum / 12.0;
  }
  #if defined(PITWALL_WORK_LINE) || defined(PW_BOARD)
  float filterPlane(sampler2D depths, DirectionalLightShadow s, vec3 p, vec2 slope) {
    vec2 texel=1.0/s.shadowMapSize;
    // A quadratic footprint rolls continuously between shadow texels
    // during a pan. Evaluate the receiver plane at each sample
    // so the thin surfaces don't need a large normal bias.
    vec2 uv=p.xy*s.shadowMapSize;
    vec2 f=fract(uv)-.5;
    vec2 a=.5*(.5-f)*(.5-f), b=.5*(.5+f)*(.5+f);
    vec3 wx=vec3(a.x,1.-a.x-b.x,b.x);
    vec3 wy=vec3(a.y,1.-a.y-b.y,b.y);
    float vis=0.;
    for(int j=0;j<9;j++) {
      vec2 offset=(vec2(float(j%3),float(j/3))-1.-f)*texel;
      float receiver=p.z+dot(slope,offset);
      vis+=wx[j%3]*wy[j/3]*texture2DCompare(depths,p.xy+offset,receiver);
    }
    return vis;
  }
  vec2 depthSlope(vec3 dx,vec3 dy,float limit) {
    vec3 plane=cross(dx,dy);
    return clamp(-plane.xy*sign(plane.z)/max(abs(plane.z),1.e-14),-limit,limit);
  }
  #endif
  // Use the actual near cascade width. Both cameras span 899 metres in depth.
  // Estimate the caster-to-receiver distance with four taps, then open
  // the kernel with that distance. A tyre touching the road keeps its
  // edge while a fence or tree several metres above casts a soft shadow.
  float contactShadow(sampler2D depths, DirectionalLightShadow s, vec4 coord, vec3 footprint, float metres, vec2 slope) {
    if (metres>=0.5) return sampleRange(depths,s,coord,footprint,metres);
    vec2 texel=1.0/s.shadowMapSize;
    vec3 p=coord.xyz/coord.w;
    p.z+=s.shadowBias;
    float blocked=0.0, separation=0.0;
    for (int j=0;j<4;j++) {
      vec2 dir=vec2((j==0 || j==2)?1.0:-1.0,j<2?1.0:-1.0);
      float depth=unpackRGBAToDepth(texture2D(depths,p.xy+dir*texel*1.34));
      float delta=clamp((p.z-depth)*899.0,0.0,20.0);
      float hit=smoothstep(0.07,0.21,delta);
      separation+=delta*hit;
      blocked+=hit;
    }
    float radius=clamp(separation/max(1.0,blocked)*0.00465*s.shadowMapSize.x/${span}.0,0.0,3.25);
    if (radius<0.78) {
      #ifdef PITWALL_WORK_LINE
        return filterPlane(depths,s,p,slope);
      #else
        return getShadow(depths,s.shadowMapSize,s.shadowBias,s.shadowRadius,coord);
      #endif
    }
    float total=texture2DCompare(depths,p.xy,p.z);
    vec2 v=vec2(0.9659,0.2588);
    for(int j=0;j<12;j++) {
      vec2 offset=texel*v*(radius+0.63)*sqrt((float(j)+0.5)/12.0);
      total+=texture2DCompare(depths,p.xy+offset,p.z);
      v=mat2(-0.73737,0.67549,-0.67549,-0.73737)*v;
    }
    return total/13.0;
  }
  float sunVisibility() {
    // The sun grazes the long flat sheets beside the track. Comparing
    // every tap to the centre depth produces moving diagonal bands,
    // particularly on the far map, whose texels span several decimetres.
    #ifdef PW_BOARD
      vec3 p=vDirectionalShadowCoord[0].xyz;
      vec2 slope=depthSlope(dFdx(p),dFdy(p),4.);
      p.z+=directionalLightShadows[0].shadowBias;
      float amount=1.;
      float blend=edgeBlend(vDirectionalShadowCoord[0]);
      #if NUM_DIR_LIGHT_SHADOWS > 1
        vec3 q=vDirectionalShadowCoord[1].xyz;
        vec2 farSlope=depthSlope(dFdx(q),dFdy(q),4.);
        q.z+=directionalLightShadows[1].shadowBias;
        float fade=edgeBlend(vDirectionalShadowCoord[1]);
        if(blend>0. && fade<1.)
          amount=mix(filterPlane(directionalShadowMap[1],directionalLightShadows[1],q,farSlope),1.,fade);
      #endif
      if(blend<1.)
        amount=mix(filterPlane(directionalShadowMap[0],directionalLightShadows[0],p,slope),amount,blend);
      return amount;
    #elif NUM_DIR_LIGHT_SHADOWS == 1
      DirectionalLightShadow s = directionalLightShadows[0];
      return getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    #else
    float blend = edgeBlend(vDirectionalShadowCoord[0]);
    float fade = edgeBlend(vDirectionalShadowCoord[1]);
    vec3 nearStep = dFdy(vDirectionalShadowCoord[0].xyz);
    vec3 farStep = dFdy(vDirectionalShadowCoord[1].xyz);
    vec2 slope=vec2(0.);
    #ifdef PITWALL_WORK_LINE
      // Derivatives must be taken before the per-fragment cascade branch.
      slope=depthSlope(dFdx(vDirectionalShadowCoord[0].xyz),nearStep,.09);
    #endif
    float metres = length(dFdy(vViewPosition));
    float closeVisibility = 1.0, distantVisibility = 1.0;
    if (blend < 1.0) {
      closeVisibility = contactShadow(directionalShadowMap[0], directionalLightShadows[0], vDirectionalShadowCoord[0], nearStep, metres, slope);
    }
    if (blend > 0.0 && fade < 1.0) {
      distantVisibility = sampleRange(directionalShadowMap[1], directionalLightShadows[1], vDirectionalShadowCoord[1], farStep, metres);
    }
    return mix(closeVisibility, mix(distantVisibility, 1.0, fade), blend);
    #endif
  }
  float trackShadow() {
    float amount=sunVisibility();
    #ifdef PW_ASPHALT
      sunOnRoad=amount;
    #endif
    return amount;
  }
#endif
`;

// Keep the shader modification local to Hyper's receivers. Preserve existing
// material hooks for the surface textures, liveries and foliage.
const receivers = new WeakSet();
const lighting = THREE.ShaderChunk.lights_fragment_begin.replace(
  /getShadow\( directionalShadowMap\[ i \][^)]*\)/,
  "(UNROLLED_LOOP_INDEX == 0 ? trackShadow() : 1.0)"
);
// Use one world-space light field on both sides of the shadow-map split.
// The second directional light exists only to deliver its depth texture.
const dayLighting = lighting.replace("getDirectionalLightInfo( directionalLight, directLight );", `
  getDirectionalLightInfo( directionalLight, directLight );
  #if UNROLLED_LOOP_INDEX == 0
    directLight.color *= sunTransmission(receiverPoint);
  #endif
`);
export function receiveShadows(mesh) {
  if (!mesh.receiveShadow) return;
  for (const mat of [].concat(mesh.material || [])) {
    if (!mat.isMeshStandardMaterial || receivers.has(mat)) continue;
    receivers.add(mat);
    const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + (stadium ? ":stadiumRanges" : ":shadowRanges");
    mat.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer);
      if(stadium) {
        Object.assign(shader.uniforms,circuitLight);
        shader.fragmentShader = circuitGLSL+"\n"+shader.fragmentShader
          .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
            vec3 receiverNormal=normal*mat3(viewMatrix);
            vec3 groundRadiance=diffuseField(receiverPoint,receiverNormal,material.diffuseColor,sunTransmission(receiverPoint),
              reflectedLight.indirectDiffuse,reflectedLight.indirectSpecular);
            reflectedLight.indirectDiffuse += material.diffuseColor*workLight(receiverPoint,receiverNormal);
          `);
      }
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + shadowGLSL(2*(stadium ? broadcastRadius : defaultRadius)))
        .replace("#include <lights_fragment_begin>", stadium ?
          "vec3 receiverPoint=cameraPosition-vViewPosition*mat3(viewMatrix);\n"+dayLighting : lighting)
        .replace(/getShadow\(directionalShadowMap\[0\], directionalLightShadows\[0\][^)]*\)/, "trackShadow()");
    };
  }
}

// Billboard each small cloud of atomised water. Instance scale carries the
// initial droplet radius and remaining lifetime without a second GPU buffer.
export function sprayMist(cap, noise) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    vertexShader: `
      varying vec2 offset;
      varying float opacity, seed;
      void main() {
        vec4 center = modelViewMatrix * instanceMatrix[3];
        float life = instanceMatrix[1].y;
        // Size is constant for a particle, unlike the index in the sorted pool.
        seed = fract(instanceMatrix[0].x * 937.0) + life * 0.38;
        float radius = instanceMatrix[0].x * (3.6 + 17.0 * (1.0 - life));
        offset = position.xy;
        vec3 velocity = vec3(instanceMatrix[0].yz, instanceMatrix[1].x);
        vec3 motion = mat3(modelViewMatrix) * velocity;
        vec2 flow = motion.xy + center.xy * motion.z / max(0.3, -center.z);
        float speed = length(flow);
        vec2 along = speed > 0.001 ? flow / speed : vec2(1.0, 0.0);
        vec2 across = vec2(-along.y, along.x);
        bool drop = instanceMatrix[2].z < 0.0;
        float width = drop ? 0.007 : radius;
        float reach = width + min(speed * (drop ? 0.0025 : 0.038), 0.78);
        center.xy += along * offset.x * reach + across * offset.y * width;
        opacity = (drop ? 0.55 : 0.112) * life * smoothstep(0.4, 2.0, -center.z)
          * (1.0 - smoothstep(40.0, 180.0, -center.z));
        gl_Position = projectionMatrix * center;
      }`,
    fragmentShader: `
      varying vec2 offset;
      varying float opacity, seed;
      ${noise}
      void main() {
        vec2 p = offset + vec2(19.0, 31.0) * seed;
        float eddy = vn(p * 2.1) * 0.68 + vn(p * 6.7) * 0.32;
        float falloff = max(0.0, 0.70 + 0.57 * eddy - dot(offset, offset));
        gl_FragColor = vec4(vec3(0.36,0.425,0.49) * (0.78 + 0.45 * eddy), opacity * falloff * falloff);
      }`,
  });
  return new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2), material, cap);
}

export { SurfaceResolve, TemporalPass } from "./temporal.js";
export { volumeClouds } from "./atmosphere.js";

// Adapt the static probe to cloud cover without regenerating a cube map.
const stormLighting = THREE.ShaderChunk.envmap_physical_pars_fragment
  .replace("return PI * envMapColor.rgb * envMapIntensity;",
    "return PI * stormProbe(envMapColor.rgb, worldNormal) * envMapIntensity;")
  .replace("return envMapColor.rgb * envMapIntensity;",
    "return stormProbe(envMapColor.rgb, reflectVec) * envMapIntensity;");

export function lacquer(shader, wet, cover) {
  shader.uniforms.paintCover = cover;
  shader.uniforms.paintWet = wet;
  shader.fragmentShader = `
    uniform float paintWet, paintCover;
    vec3 stormProbe(vec3 rgb, vec3 direction) {
      float luma = dot(rgb, vec3(0.2126,0.7152,0.0722));
      float horizon = smoothstep(-0.045,0.12,direction.y);
      vec3 asphalt = vec3(0.055,0.063,0.075) * (0.7 + luma);
      vec3 overcast = vec3(0.35,0.43,0.53) * (0.52 + luma / (0.75 + luma));
      vec3 cloudy = mix(asphalt, overcast, horizon);
      return mix(rgb, cloudy, paintCover * 0.91);
    }
  ` + shader.fragmentShader.replace("#include <envmap_physical_pars_fragment>", stormLighting).replace(
    "#include <lights_physical_fragment>", `
      vec3 cell = floor(vLivP * 330.0);
      float flake = fract(sin(dot(cell, vec3(13.71, 47.17, 7.31))) * 1537.9);
      float visibleFlake = (1.0 - carbon) * (1.0 - smoothstep(0.001, 0.006, length(fwidth(vLivP))));
      roughnessFactor += (flake - 0.5) * visibleFlake * 0.12;
      diffuseColor.rgb *= 1.0 + (flake - 0.5) * visibleFlake * 0.14;
      #include <lights_physical_fragment>
      material.clearcoatRoughness = mix(material.clearcoatRoughness, 0.045, paintWet);
    `);
}

// Three r160 allocates independent targets for each post-process stage. Share
// storage only where the last reader has finished before the next writer.
export function preparePostEffects(bloom, smaa, webgl2) {
  // The bright pass is consumed by the first horizontal blur. The vertical
  // blur can then overwrite that same half-size buffer. No blur tests depth.
  bloom.renderTargetBright.dispose();
  bloom.renderTargetBright = bloom.renderTargetsVertical[0];
  for (const target of [...bloom.renderTargetsHorizontal, ...bloom.renderTargetsVertical]) {
    target.depthBuffer = false;
  }

  if (!smaa) return;
  // The weights shader samples only horizontal and vertical edge flags.
  // Retain half-float filtering precision, dropping the two unused channels.
  if (webgl2) smaa.edgesRT.texture.format = THREE.RGFormat;
  const render = smaa.render;
  smaa.render = function(renderer, write, read) {
    // The final blend draws straight to the screen. Borrow the composer's
    // idle HDR target for weights, except when rendering offscreen.
    if (!this.renderToScreen) return render.call(this, renderer, write, read);
    const owned = this.weightsRT;
    this.weightsRT = write;
    this.uniformsBlend.tDiffuse.value = write.texture;
    try {
      render.call(this, renderer, write, read);
    } finally {
      this.weightsRT = owned;
      this.uniformsBlend.tDiffuse.value = owned.texture;
    }
  };
}

// NOVA's rear lamp is centred at x=-2.96, 35 cm above the road. Draw the
// scattered light in the scene so it is occluded and reflected in puddles.
let rainHalo;
export function rearLamp(body, cover) {
  if (!rainHalo) {
    const material = new THREE.ShaderMaterial({
      uniforms: { cover },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float cover;
        varying vec2 offset;
        varying float gain;
        void main() {
          vec4 center = modelViewMatrix[3];
          vec3 rear = normalize(-modelViewMatrix[0].xyz);
          float facing = dot(rear, normalize(-center.xyz));
          float distanceToLamp = length(center.xyz);
          gain = cover * smoothstep(0.05,0.72,facing) * (1.0 - smoothstep(40.0,170.0,distanceToLamp));
          offset = position.xy;
          center.xy += offset * min(1.2,0.52 + distanceToLamp * 0.007);
          gl_Position = projectionMatrix * center;
        }`,
      fragmentShader: `
        varying vec2 offset;
        varying float gain;
        void main() {
          float r2 = dot(offset,offset);
          float glare = 14.53 * exp(-r2 * 97.0) + 1.68 * exp(-r2 * 14.0);
          gl_FragColor = vec4(vec3(1.0,0.008,0.004) * glare * gain,1.0);
        }`,
    });
    rainHalo = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    rainHalo.position.set(-2.978, 0.345, 0);
    rainHalo.userData.noAO = true;
    rainHalo.renderOrder = 8;
  }
  const lamp = rainHalo.clone();
  body.add(lamp);
  return lamp;
}

// A stepped seating bank with aisles and guardrails. The shaded risers and
// steelwork are static batches. Coats and heads share two instance draws.
export function seating(stand, merge, steel) {
  const concrete = [], rails = [];
  const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w,h,d).translate(x,y,z);
  for (let row = 0; row < 16; row++) {
    concrete.push(box(70, 0.15, 0.95, 0, row*0.5 + 0.925, row*0.95 - 0.4));
    concrete.push(box(70, 0.36, 0.11, 0, row*0.5 + 0.675, row*0.95 - 0.82));
  }
  for (let x = -34; x <= 34; x += 17) {
    for (let row = 0; row < 8; row++) {
      rails.push(box(0.05, 1, 0.05, x, row + 1.48, row * 1.9 - 0.5));
    }
    rails.push(new THREE.BoxGeometry(0.065, 0.065, 17).rotateX(-Math.atan(1 / 1.9)).translate(x,5.46,6.15));
    // Sloping stringers stay below the stepped deck.
    concrete.push(new THREE.BoxGeometry(0.32,0.48,16).rotateX(-Math.atan(1 / 1.9)).translate(x,3.6,6.65));
  }
  // Carry the deck to the ground at the middle and rear of every bay.
  for (let x = -34; x <= 34; x += 8.5) {
    concrete.push(box(0.38, 7.25, 0.42, x, 3.625, 13.35));
    concrete.push(box(0.38, 3.8, 0.42, x, 1.9, 6.8));
    rails.push(new THREE.BoxGeometry(0.17, 7.4, 0.17).rotateX(-1.08).translate(x,1.85,10.05));
  }
  for (let x = -35; x <= 35; x += 2.5) rails.push(box(0.06,1.1,0.06,x,1.55,-0.93));
  for (const y of [1.55,2.1]) rails.push(box(70,0.065,0.065,0,y,-0.93));
  const steps = new THREE.Mesh(merge(concrete), new THREE.MeshStandardMaterial({ color: 0x424851, roughness: 0.94 }));
  steps.receiveShadow = steps.castShadow = true;
  stand.add(steps, new THREE.Mesh(merge(rails), steel));
}

export function rainLines(count, intensity) {
  const field = new RainField(count);
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(field.positions, 3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("position", positions);
  geometry.setAttribute("size", new THREE.BufferAttribute(field.sizes, 1));
  const material = new THREE.ShaderMaterial({
    uniforms: { inten: intensity },
    transparent: true, depthWrite: false, fog: false,
    vertexShader: `
      attribute float size;
      varying float opacity;
      void main() {
        vec4 view = modelViewMatrix * vec4(position,1.0);
        float d = length(view.xyz);
        opacity = size * 0.32 * smoothstep(0.0,6.0,d) * (1.0 - smoothstep(12.0,35.0,d));
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying float opacity;
      void main() { gl_FragColor = vec4(0.82,0.86,0.92,opacity); }`,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.userData.noAO = true;
  lines.renderOrder = 5;
  lines.updateRain = (camera, dt, windX, windZ, waves) => {
    const {x,y,z}=camera.position;
    field.update({x,y:y-altitude(x,z),z},lines.visible ? intensity.value : 0,dt,windX,windZ,waves);
    for(let i=0;i<field.active*6;i+=6) {
      const h=altitude(field.positions[i],field.positions[i+2]);
      field.positions[i+1]+=h;
      field.positions[i+4]+=h;
    }
    geometry.setDrawRange(0, field.active * 2);
    if (!field.active) return;
    positions.clearUpdateRanges();
    positions.addUpdateRange(0, field.active * 6);
    positions.needsUpdate = true;
  };
  return lines;
}

export function splashMesh(cap, material, noise) {
  const pool = Array.from({length: cap}, () => new Splash());
  const stride = Splash.width * Splash.rows;
  const geometry = new THREE.BufferGeometry();
  const pos = new THREE.BufferAttribute(new Float32Array(cap * stride * 3), 3);
  const color = new THREE.BufferAttribute(new Float32Array(cap * stride * 4), 4);
  const triangles = new THREE.BufferAttribute(new Uint16Array(cap * stride * 6), 1);
  geometry.setIndex(triangles.setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("position", pos.setUsage(THREE.DynamicDrawUsage));
  geometry.setAttribute("color", color.setUsage(THREE.DynamicDrawUsage));
  // Anchor the broken film to the moving samples so its texture travels
  // with the water. Feather both sides and the thin outer lip.
  const uv = new THREE.BufferAttribute(new Float32Array(cap * stride * 2), 2);
  for (let i = 0; i < cap * stride; i++) {
    const j = i % stride;
    uv.setXY(i, (j % Splash.width) / (Splash.width - 1) + 3 * Math.floor(i / stride),
      Math.floor(j / Splash.width) / (Splash.rows - 1));
  }
  geometry.setAttribute("uv", uv);
  material.vertexColors = true;
  material.roughness = .22;
  material.clearcoat = .28;
  material.forceSinglePass = true;
  material.onBeforeCompile = shader => {
    shader.vertexShader = "varying vec2 filmUV;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\nfilmUV = uv;");
    shader.fragmentShader = "varying vec2 filmUV;\n" + noise + "\n" + shader.fragmentShader.replace(
      "#include <color_fragment>", `#include <color_fragment>
        float t = filmUV.y;
        float edge = abs(fract(filmUV.x) * 2.0 - 1.0);
        vec2 grain = filmUV * vec2(16.0, 5.0);
        float strands = vn(grain + vn(grain * 0.38) * 1.6);
        float holes = vn(grain * 3.7);
        float cover = smoothstep(0.22, 0.64, strands * .68 + holes * .32 - t * .23);
        diffuseColor.a *= cover * smoothstep(0.0, .18, t)
          * (1.0 - smoothstep(.36, 1.0, t)) * (1.0 - smoothstep(.28, .98, edge));`);
  };
  material.customProgramCacheKey = () => "hyper-film-v2";
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = mesh.visible = false;
  mesh.userData.noAO = true;
  mesh.renderOrder = 6;
  mesh.reset = () => {
    for (const sheet of pool) sheet.live=false;
    mesh.visible=false;
  };
  mesh.launch = (...args) => {
    const sheet = pool.find(s => !s.live);
    if (!sheet) return;
    sheet.launch(...args);
    sheet.live = true;
  };
  mesh.advance = (dt, windX, windZ, waves, spray) => {
    let count = 0;
    for (let i = 0; i < cap; i++) {
      const sheet = pool[i];
      if (!sheet.live) continue;
      const base = i * stride;
      count = sheet.advance(dt, windX, windZ, waves, triangles.array, count, base, spray);
      for (let j = 0; j < stride; j++) {
        const a = sheet.points[j];
        pos.setXYZ(base+j, a.x, a.y+altitude(a.x,a.z), a.z);
        color.setXYZW(base+j, 1, 1, 1, sheet.depth * a.rim * .34);
      }
    }
    mesh.visible = count > 0;
    if (!count) return;
    // Three computes normals over index.count even with a draw range.
    // Leave the allocation in place and expose only the live triangles.
    triangles.count = count;
    triangles.clearUpdateRanges();
    triangles.addUpdateRange(0,count);
    geometry.setDrawRange(0, count);
    geometry.computeVertexNormals();
    triangles.needsUpdate = pos.needsUpdate = color.needsUpdate = true;
  };
  return mesh;
}
