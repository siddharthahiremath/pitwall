// Extra rendering for the Hyper preset. The circuit is flat, so one reflected
// camera covers all puddles, including objects outside the driver's view.
import * as THREE from "three";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { Reflector } from "three/addons/objects/Reflector.js";
export { treeModels } from "./woodland.js";

export function roadReflection(mobile, time) {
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
  const strength = { value: 0 }, rain = { value: 0 };
  return {
    uniforms: { roadImage: { value: target.texture }, roadVP: { value: vp }, roadStrength: strength, roadTime: time, roadRain: rain },
    defs: `
      uniform sampler2D roadImage;
      uniform mat4 roadVP;
      uniform float roadStrength, roadTime, roadRain;
    `,
    post: `
      if (roadStrength > 0.0) {
        vec4 clip = roadVP * vec4(vWP, 1.0);
        vec2 uv = clip.xy / clip.w * 0.5 + 0.5;
        // A shallow pool already has a smooth surface. Only the damp
        // aggregate around it should scatter the reflected image.
        vec2 grain = texture2D(nrmTex, p1).xy - 0.5;
        vec2 ripple = vec2(vn(wp * 9.0 + roadTime * 1.6), vn(wp * 13.0 - roadTime * 1.9)) - 0.5;
        uv += mix(grain * 0.025, ripple * (0.0025 * roadRain), puddle);
        vec2 edge = min(uv, 1.0 - uv);
        float fade = smoothstep(0.0, 0.035, min(edge.x, edge.y));
        float grazing = 1.0 - clamp((cameraPosition.y - vWP.y) / max(dcam, 0.01), 0.0, 1.0);
        float fresnel = 0.035 + 0.965 * pow(grazing, 3.5);
        float film = roadStrength * fade * mix(0.22 * uWetA, 1.0, puddle);
        vec3 image = textureLod(roadImage, uv, mix(3.8, 0.15 + 0.4 * roadRain, puddle)).rgb;
        // Replace the sky probe inside a pool so it cannot wash out a
        // darker car or building captured by the mirrored camera.
        reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, image * fresnel, film);
        reflectedLight.indirectDiffuse *= 1.0 - film * fresnel;
        reflectedLight.directDiffuse *= 1.0 - film * fresnel;
      }
    `,
    render(renderer, scene, camera, wet, roads, grass, cars, drops) {
      strength.value = THREE.MathUtils.smoothstep(wet, 0.08, 0.32)
        * (1 - THREE.MathUtils.smoothstep(camera.position.y, 30, 65));
      if (!strength.value) return;
      rain.value = drops?.visible ? drops.material.uniforms.inten.value : 0;
      renderer.getDrawingBufferSize(size);
      const scale = Math.min(0.5, (mobile ? 448 : 960) / Math.max(1, size.x, size.y));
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

export function focusLens(u, camera, shot, hasCar) {
  // Thin lens on a 24 mm high sensor at f/2.8. The shader scales this
  // infinity blur radius by relative focus error for each sampled depth.
  const focal = 0.012 / Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  const focus = u.carDepth.value;
  const tracking = hasCar && ["tv", "chase", "orbit", "parade"].includes(shot);
  const radius = tracking ? focal * focal / (2 * 2.8 * Math.max(0.1, focus - focal) * 0.024) : 0;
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
            sky = mix(sky, vec3(0.42,0.49,0.58), storm * 0.95);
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
  patch(0, 0, 3.1, 1.27);
  for (const p of Object.values(wheels)) patch(p.x + 0.25, p.z, 0.54, 0.37);
}

// The tread runs around the wheel's local Z axis. Noise across its width
// makes the polished bands continuous as it spins. Fade out subpixel detail.
export function slickMaterial(wet) {
  const mat = new THREE.MeshStandardMaterial({ name: "Slick", color: 0x323235, roughness: 0.72 });
  mat.onBeforeCompile = shader => {
    shader.uniforms.wetRoad = wet;
    shader.vertexShader = "varying vec3 tyrePos;\n" + shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n tyrePos = position;");
    shader.fragmentShader = `
      varying vec3 tyrePos;
      uniform float wetRoad;
      float rubberNoise(float x) {
        float i = floor(x), f = smoothstep(0.0, 1.0, fract(x));
        vec2 pair = fract(43758.5453 * sin(vec2(i,i+1.0) * 17.71));
        return mix(pair.x,pair.y,f);
      }
    ` + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        float tread = smoothstep(0.31, 0.35, length(tyrePos.xy));
        float z = tyrePos.z;
        float grain = 1.0 - smoothstep(0.001, 0.006, fwidth(z));
        float polish = 0.55 * rubberNoise(z * 48.0) + 0.45 * mix(0.5, rubberNoise(z * 240.0), grain);
        diffuseColor.rgb *= mix(0.78, 0.96 + 0.62 * polish, tread) * (1.0 - wetRoad * 0.26);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor -= tread * (0.27 * polish + wetRoad * 0.19);`);
  };
  return mat;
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
export function shadowRanges(scene, light, mobile) {
  const far = new THREE.DirectionalLight(0xffffff, 0);
  far.castShadow = true;
  // Render both maps once per frame and reuse them during the AO pass.
  light.shadow.autoUpdate = far.shadow.autoUpdate = false;
  const size = mobile ? 1024 : 2048;
  far.shadow.mapSize.set(size, size);
  far.shadow.bias = -0.00012;
  far.shadow.normalBias = 0.075;
  scene.add(far, far.target);
  const right = new THREE.Vector3().crossVectors(light.up, sun).normalize();
  const up = new THREE.Vector3().crossVectors(sun, right);
  function place(source, radius, focus) {
    const camera = source.shadow.camera;
    if (camera.right !== radius) {
      Object.assign(camera, { left: -radius, right: radius, bottom: -radius, top: radius, near: 1, far: 900 });
      camera.updateProjectionMatrix();
    }
    // Move by whole shadow texels in the sun's coordinate system. Small
    // movements of the camera then leave the projected shadow grid still.
    const step = 2 * radius / source.shadow.mapSize.x;
    const centre = source.target.position.copy(focus);
    for (const axis of [right, up]) {
      const offset = focus.dot(axis);
      centre.addScaledVector(axis, Math.round(offset / step) * step - offset);
    }
    source.position.copy(centre).addScaledVector(sun, 400);
    source.shadow.needsUpdate = true;
  }
  return {
    update(focus) {
      place(light, 44, focus);
      place(far, 256, focus);
    },
    setEnabled(enabled) { light.castShadow = far.castShadow = enabled; },
  };
}

// Blend before either map's edge. In the overlap use a single visibility value
// rather than multiplying shadows, which would leave a dark band.
const shadowGLSL = `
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
  float trackShadow() {
    #if NUM_DIR_LIGHT_SHADOWS == 1
      DirectionalLightShadow s = directionalLightShadows[0];
      return getShadow(directionalShadowMap[0], s.shadowMapSize, s.shadowBias, s.shadowRadius, vDirectionalShadowCoord[0]);
    #else
    float blend = edgeBlend(vDirectionalShadowCoord[0]);
    float fade = edgeBlend(vDirectionalShadowCoord[1]);
    vec3 nearStep = dFdy(vDirectionalShadowCoord[0].xyz);
    vec3 farStep = dFdy(vDirectionalShadowCoord[1].xyz);
    float metres = length(dFdy(vViewPosition));
    float closeVisibility = 1.0, distantVisibility = 1.0;
    if (blend < 1.0) {
      closeVisibility = sampleRange(directionalShadowMap[0], directionalLightShadows[0], vDirectionalShadowCoord[0], nearStep, metres);
    }
    if (blend > 0.0 && fade < 1.0) {
      distantVisibility = sampleRange(directionalShadowMap[1], directionalLightShadows[1], vDirectionalShadowCoord[1], farStep, metres);
    }
    return mix(closeVisibility, mix(distantVisibility, 1.0, fade), blend);
    #endif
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
export function receiveShadows(mesh) {
  if (!mesh.receiveShadow) return;
  for (const mat of [].concat(mesh.material || [])) {
    if (!mat.isMeshStandardMaterial || receivers.has(mat)) continue;
    receivers.add(mat);
    const compile = mat.onBeforeCompile, key = mat.customProgramCacheKey();
    mat.customProgramCacheKey = () => key + ":shadowRanges";
    mat.onBeforeCompile = function(shader, renderer) {
      compile.call(this, shader, renderer);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <shadowmap_pars_fragment>", "#include <shadowmap_pars_fragment>\n" + shadowGLSL)
        .replace("#include <lights_fragment_begin>", lighting)
        .replace(/getShadow\(directionalShadowMap\[0\], directionalLightShadows\[0\][^)]*\)/, "trackShadow()");
    };
  }
}
