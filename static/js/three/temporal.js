import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";
import { ContactLight, resolveLight } from "./contact-light.js";

// Resolve in linear HDR before the lens and bloom passes. Store depth in
// history alpha so a car revealing the track cannot leave a trail behind it.
export class TemporalPass extends ShaderPass {
  constructor(composer, lens, rain, time, spray, motion, indirect=false) {
    super({
      uniforms: {
        tDiffuse: { value: null }, tDepth: { value: null }, history: { value: null },
        pixel: { value: new THREE.Vector2() }, valid: { value: false },
        invVP: { value: null }, prevVP: { value: null }, rain: { value: 0 }, time: { value: 0 },
        eye: { value: new THREE.Vector3() },
        airLight: { value: new THREE.Color(0,0,0) },
        sunRay: { value: new THREE.Vector4(0,1,0,0) },
        airDensity: { value: 0 },
      },
      vertexShader: CopyShader.vertexShader,
      fragmentShader: `
        ${motion?.glsl || ""}
        ${indirect ? resolveLight : ""}
        varying vec2 vUv;
        ${spray ? "uniform sampler2D spray;" : ""}
        uniform sampler2D tDiffuse, history, tDepth;
        uniform vec2 pixel;
        uniform mat4 invVP, prevVP;
        uniform vec3 eye;
        uniform vec3 airLight;
        uniform vec4 sunRay;
        uniform float airDensity;
        uniform bool valid;
        uniform float rain, time, cameraNear, cameraFar;
        float meters(float z) { return cameraNear * cameraFar / mix(cameraFar, cameraNear, z); }
        void main() {
          float z = texture2D(tDepth, vUv).r;
          float depth = meters(z);
          vec4 world = invVP * vec4(vUv * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
          world /= world.w;
          vec4 surface = texture2D(tDiffuse, vUv);
          vec3 c = surface.rgb;
          vec3 original = c, lo = c, hi = c, bounce = vec3(0.0);
          for (int i = 0; i < 4; i++) {
            vec2 dir = i < 2 ? vec2(i == 0 ? 1.0 : -1.0, 0.0) : vec2(0.0, i == 2 ? 1.0 : -1.0);
            vec3 nearColor = texture2D(tDiffuse, vUv + dir * pixel).rgb;
            lo = min(lo, nearColor);
            hi = max(hi, nearColor);
            ${indirect ? "" : `// Lightweight fallback for devices without the indirect pass.
            vec2 uv = vUv + dir * pixel * clamp(240.0 / depth, 3.0, 32.0);
            float dz = depth - meters(texture2D(tDepth, uv).r);
            float weight = smoothstep(0.01,0.18,dz) * (1.0 - smoothstep(0.4,1.8,dz));
            bounce += weight * clamp(texture2D(tDiffuse, uv).rgb - c, 0.0, 1.0);`}
          }
          ${indirect ? `
          if(z<1.0) {
            vec3 transfer=contactAt(vUv,depth);
            vec3 albedo=clamp(c,0.0,0.68);
            c+=min(transfer,0.0)*albedo+max(transfer,0.0)*sqrt(albedo);
          }` : "c += bounce * 0.035 * sqrt(max(c, vec3(0.0)));"}
          // Integrate a shallow aerosol layer along the reconstructed
          // camera ray. The exponential density falls off with height.
          // The sky already contains its own scattering. Restrict the
          // extra layer to opaque geometry before resolving the spray.
          if (airDensity>0.0 && z<1.0) {
            vec3 ray=world.xyz-eye;
            float distanceM=max(0.01,length(ray));
            float a=max(0.0,eye.y)*0.057;
            float b=max(0.0,world.y)*0.057;
            float average=abs(b-a)<0.001 ? exp(-0.5*(a+b)) : (exp(-a)-exp(-b))/(b-a);
            float amount=1.0-exp(-airDensity*max(0.0,distanceM-3.0)*(0.27+0.73*average));
            float alignment=max(0.0,dot(ray/distanceM,sunRay.xyz));
            float forward=alignment*alignment;
            forward*=forward;
            vec3 scattered=airLight+vec3(0.74,0.55,0.38)*sunRay.w*forward*(0.29+forward*forward);
            c=mix(c,scattered,amount);
          }
          // Integrate low drifting mist only along the visible part of the ray.
          if (rain > 0.01 && depth > 3.0) {
            vec3 ray = world.xyz - eye;
            ray *= min(1.0, 180.0 / length(ray));
            float mass = 0.0;
            for (int i = 0; i < 6; i++) {
              vec3 p = eye + ray * ((float(i) + 0.5) / 6.0);
              float wind = sin(p.x * 0.085 + time * 0.55) * sin(p.z * 0.13 + time * 0.24);
              mass += exp(-max(p.y, 0.0) * 0.25) * (1.0 + wind * 0.48);
            }
            c = mix(c, ${spray ? "vec3(0.17,0.19,0.22)" : "vec3(0.48,0.54,0.60)"}, 1.0 - exp(-mass * length(ray) * rain * 0.00023));
          }
          ${spray ? `
          vec4 cloud = texture2D(spray, vUv);
          float glint = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(0.06711,0.00584))+time*11.0));
          c = c*(1.0-cloud.a) + cloud.rgb*(0.965+0.07*glint);` : ""}
          vec3 lighting = c - original;
          vec4 prior = prevVP * ${motion ? "priorSurface(world, movingSurface(surface.a))" : "world"};
          vec2 uv = prior.xy / prior.w * 0.5 + 0.5;
          if (valid && prior.w > 0.0 && all(lessThan(abs(uv - 0.5), vec2(0.5)))) {
            vec4 old = texture2D(history, uv);
            float matchDepth = 1.0 - smoothstep(0.005, 0.025, abs(abs(old.a) - prior.w) / prior.w);
            float speed = length((uv - vUv) / pixel);
            float blend=mix(0.78,0.24,smoothstep(1.0,20.0,speed));
            ${motion ? `
            if ((old.a<0.0) != vehiclePixel) matchDepth = 0.0;
            if (vehiclePixel) {
              // The signed depths of a tyre and the sky cancel under
              // bilinear filtering. Reconstruct just the valid taps at a
              // discontinuity so an edge can accumulate across frames.
              if (matchDepth < 0.99) {
                vec2 pos=uv/pixel-0.5, f=fract(pos);
                ivec2 base=ivec2(floor(pos)), limit=textureSize(history,0)-1;
                vec3 sum=vec3(0.0);
                float coverage=0.0;
                for (int i=0;i<4;i++) {
                  ivec2 offset=ivec2(i%2,i/2);
                  vec4 tap=texelFetch(history,clamp(base+offset,ivec2(0),limit),0);
                  vec2 w=mix(1.0-f,f,vec2(offset));
                  float diff=abs(tap.a+prior.w)/prior.w;
                  float weight=w.x*w.y*(1.0-smoothstep(0.005,0.025,diff));
                  sum+=weight*tap.rgb;
                  coverage+=weight;
                }
                old.rgb=sum/max(coverage,0.0001);
                matchDepth=sqrt(coverage);
              }
              blend=mix(0.82,0.48,smoothstep(1.0,20.0,speed));
            }` : ""}
            c = mix(c, clamp(old.rgb, lo + lighting, hi + lighting), matchDepth*blend);
          }
          // Use the sign bit of history depth to carry the motion group
          // into the lens pass without a separate mask render target.
          gl_FragColor = vec4(c, ${motion ? "vehiclePixel ? -depth : depth" : "depth"});
        }`,
    });
    for (const name of ["invVP", "prevVP", "tDepth", "cameraNear", "cameraFar"]) this.uniforms[name] = lens.uniforms[name];
    Object.assign(this.uniforms, { rain, time }, motion?.uniforms);
    if (spray) this.uniforms.spray = { value: spray };
    if (indirect) this.contact = new ContactLight(this.uniforms,motion);
    this.composer = composer;
    this.lens = lens;
    this.needsSwap = false;
    // Own exactly one extra target. The composer resizes its original two
    // targets, even when one of them is currently serving as history.
    this.extra = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    this.history = this.extra;
    this.frame = 0;
  }
  setSize(w, h) {
    this.extra.setSize(w, h);
    this.lens.setSize(w, h);
    this.contact?.setSize(w,h);
    this.uniforms.pixel.value.set(1 / w, 1 / h);
    this.uniforms.valid.value = false;
  }
  jitter(camera) {
    const p = this.uniforms.pixel.value, i = this.frame++ % 4;
    const dx=[-0.25, 0.75, -0.75, 0.25][i]*p.x;
    const dy=[-0.75, -0.25, 0.25, 0.75][i]*p.y;
    // The shutter must not turn the stochastic pixel offset into motion.
    this.uniforms.jitterDelta?.value.set((dx-(this.dx??dx))*0.5,(dy-(this.dy??dy))*0.5);
    this.dx=dx;
    this.dy=dy;
    camera.projectionMatrix.elements[8] += dx;
    camera.projectionMatrix.elements[9] += dy;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    this.contact?.prepare(camera,this.frame);
    this.uniforms.eye.value.copy(camera.position);
  }
  render(renderer, write, read) {
    // Resolve into the spare buffer, then put the lens result back in read.
    // Retire the old history as the next scratch buffer instead of copying
    // an entire HDR frame. Bloom and grading cannot overwrite the new history.
    this.uniforms.history.value = this.history.texture;
    this.contact?.render(renderer,this.sceneInput || read);
    super.render(renderer, write, this.sceneInput || read);
    this.lens.render(renderer, read, write);
    this.composer.writeBuffer = this.history;
    this.history = write;
    this.uniforms.valid.value = true;
  }
  dispose() {
    this.extra.dispose();
    this.contact?.dispose();
    this.lens.dispose();
    super.dispose();
  }
}
