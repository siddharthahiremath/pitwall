import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";
import { ContactLight, resolveLight } from "./contact-light.js";

// Shade paint, tread and the road at each point inside a pixel. Resolve
// in linear light before computing motion or air scatter.
export class SurfaceResolve extends ShaderPass {
  constructor() {
    super({
      name:"SurfaceResolve",
      uniforms:{tDiffuse:{value:null},depth:{value:null},scale:{value:new THREE.Vector2()}},
      vertexShader:CopyShader.vertexShader,
      fragmentShader:`
        varying vec2 vUv;
        uniform sampler2D tDiffuse, depth;
        uniform vec2 scale;
        // Each quadrant of a display pixel covers at most one source
        // texel per axis in length. Map its area on either side of a
        // texel boundary to the weights of a single bilinear fetch.
        vec2 box(vec2 centre) {
          vec2 edge=floor(centre+.5);
          return edge+clamp((centre-edge)*(2./scale),-.5,.5);
        }
        void main() {
          vec2 lo=(gl_FragCoord.xy-.25)*scale, hi=(gl_FragCoord.xy+.25)*scale;
          ivec2 p=ivec2(lo), q=ivec2(hi);
          float a=texelFetch(depth,p,0).x;
          float b=texelFetch(depth,ivec2(q.x,p.y),0).x;
          float c=texelFetch(depth,ivec2(p.x,q.y),0).x;
          float d=texelFetch(depth,q,0).x;
          // The second nearest sample is a real surface. A single
          // foreground corner cannot pull the road up to the car.
          gl_FragDepth=min(min(max(a,b),max(c,d)),max(min(a,b),min(c,d)));
          if(all(equal(scale,vec2(2.)))) {
            // One linear fetch averages the four aligned texels.
            gl_FragColor=texture2D(tDiffuse,vUv);
          } else {
            vec2 unit=1./vec2(textureSize(tDiffuse,0));
            vec2 s=box(lo)*unit, t=box(hi)*unit;
            gl_FragColor=.25*(texture2D(tDiffuse,s)+texture2D(tDiffuse,t)
              +texture2D(tDiffuse,vec2(s.x,t.y))+texture2D(tDiffuse,vec2(t.x,s.y)));
          }
        }`,
    });
    this.material.depthFunc=THREE.AlwaysDepth;
    this.source=new THREE.WebGLRenderTarget(1,1,{
      type:THREE.HalfFloatType,depthTexture:new THREE.DepthTexture(1,1),
    });
    this.uniforms.depth.value=this.source.depthTexture;
  }
  setSize(w,h,scale,samples=0) {
    if (this.source.samples!==samples) {
      this.source.dispose();
      this.source.samples=samples;
    }
    this.source.setSize(Math.round(scale*w),Math.round(scale*h));
    this.uniforms.scale.value.set(this.source.width/w,this.source.height/h);
  }
  dispose() {
    this.source.dispose();
    super.dispose();
  }
}

// Centred, stratified offsets in source pixels. Adjacent frames cover
// different quadrants, including on a stationary onboard camera.
export const samples=Array.from({length:16},(_,i)=>{
  const reverse=(i%2)*8+((i>>1)%2)*4+((i>>2)%2)*2+(i>>3);
  return [(reverse-7.5)/16,((i*7)%16-7.5)/16];
});

// Four bilinear lobes and a centre tap approximate a separable cubic.
// Reconstruct colour only. The sign of depth identifies moving surfaces.
const reconstruction=`
  vec3 cubicHistory(sampler2D grid,vec2 uv,vec2 size) {
    vec2 f=fract(uv*size-0.5);
    vec2 w0=-0.5*f*(1.0-f)*(1.0-f),w3=-0.5*f*f*(1.0-f);
    vec2 w12=1.0-w0-w3;
    vec2 w2=f*(0.5+f*(2.0-1.5*f));
    vec2 c=uv+(w2/w12-f)/size;
    vec2 a=uv-(1.0+f)/size, b=uv+(2.0-f)/size;
    vec3 sum=texture2D(grid,c).rgb*w12.x*w12.y;
    sum+=w12.y*(texture2D(grid,vec2(a.x,c.y)).rgb*w0.x+texture2D(grid,vec2(b.x,c.y)).rgb*w3.x);
    sum+=w12.x*(texture2D(grid,vec2(c.x,a.y)).rgb*w0.y+texture2D(grid,vec2(c.x,b.y)).rgb*w3.y);
    return sum/(w12.x+w12.y-w12.x*w12.y);
  }
`;

// A road sample sharing a pixel with a moving floor bypasses the shadow
// projected on the road after exposure. Apply the same contact patch to
// just that sample's radiance before accumulating the moving foreground.
const edgeContact=`
  uniform sampler2D raster, rasterDepth;
  // The tyre tag is -3, chassis 1, turf 26 and asphalt 29–32.
  // On a four-sample resolve those ranges stay separate at each
  // quarter step. Recover the ground's energy without dimming paint.
  vec3 groundPart(vec4 tap,vec3 paint) {
    float share=tap.a<10. ? .25 : tap.a<17.5 ? .5 : tap.a<25. ? .75 : 1.;
    return max(vec3(0.),tap.rgb-(1.-share)*paint);
  }
  vec3 edgeLight(vec3 world,vec3 light,bool mixed) {
    float alpha=0.;
    for(int i=0;i<4;i++) {
      if(footprintOpacity[i]<=0.)continue;
      vec3 local=(groundFrame[i]*vec4(world,1.)).xyz;
      if(abs(local.y)>.37)continue;
      // The stored depth can be the edge of the floor or the tyre.
      // Locate the ground behind it on this particular camera ray.
      vec3 ray=mat3(groundFrame[i])*(world-eye);
      if(mixed && local.y>.012 && ray.y<0.) {
        local.xz+=ray.xz*local.y/max(.018*length(ray),-ray.y);
        local.y=0.;
      }
      alpha=max(alpha,contactAtPatch(i,local));
    }
    return light*alpha;
  }
  vec3 contactSample(vec2 uv,vec3 paint) {
    vec4 tap=texture2D(tDiffuse,uv);
    if(tap.a<1.02)return tap.rgb;
    vec4 p=invVP*vec4(uv*2.-1.,texture2D(tDepth,uv).r*2.-1.,1.);
    return max(vec3(0.),tap.rgb-edgeLight(p.xyz/p.w,groundPart(tap,paint),tap.a<25.));
  }
  vec3 underBody(vec2 centre,vec3 paint) {
    // Work in integer units common to both grids. A pixel touches
    // two samples per axis at 2x and up to three on an odd 1.5x grid.
    ivec2 size=textureSize(raster,0), grid=textureSize(tDiffuse,0);
    ivec2 first=ivec2(centre*vec2(grid))*size, end=first+size;
    ivec2 base=first/grid;
    vec3 loss=vec3(0.);
    for(int y=0;y<3;y++) {
      if((base.y+y)*grid.y>=end.y)break;
      for(int x=0;x<3;x++) {
        ivec2 p=base+ivec2(x,y), corner=p*grid;
        if(corner.x>=end.x)break;
        vec4 tap=texelFetch(raster,p,0);
        if(tap.a<1.02)continue;
        vec2 area=vec2(min(corner+grid,end)-max(corner,first))/vec2(size);
        vec2 uv=(vec2(p)+.5)/vec2(size);
        float z=texelFetch(rasterDepth,p,0).r;
        vec4 world=invVP*vec4(uv*2.-1.,z*2.-1.,1.);
        world/=world.w;
        loss+=edgeLight(world.xyz,groundPart(tap,paint),tap.a<25.)*area.x*area.y;
      }
    }
    return loss;
  }`;

// Resolve in linear HDR before the lens and bloom passes. Store depth in
// history alpha so a car revealing the track cannot leave a trail behind it.
export class TemporalPass extends ShaderPass {
  constructor(composer, lens, rain, time, spray, motion, indirect=false) {
    super({
      uniforms: {
        tDiffuse: { value: null }, tDepth: { value: null }, history: { value: null },
        pixel: { value: new THREE.Vector2() }, valid: { value: false },
        offsets:{value:new THREE.Vector4()}, supersampled:{value:false},
        raster:{value:null}, rasterDepth:{value:null},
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
        uniform vec4 offsets;
        ${motion ? reconstruction : ""}
        uniform vec2 pixel;
        uniform mat4 invVP, prevVP;
        uniform vec3 eye;
        uniform vec3 airLight;
        uniform vec4 sunRay;
        uniform float airDensity;
        uniform bool valid, supersampled;
        uniform float rain, time, cameraNear, cameraFar;
        ${motion ? edgeContact : ""}
        float meters(float z) { return cameraNear * cameraFar / mix(cameraFar, cameraNear, z); }
        void main() {
          // The new frame is jittered. History lives on a fixed pixel grid,
          // even when the source changes resolution between these frames.
          vec2 source=vUv-offsets.xy;
          vec2 centre=(floor(source/pixel)+0.5)*pixel;
          vec2 dist=(centre-source)/pixel;
          float z = texture2D(tDepth, centre).r;
          float depth = meters(z);
          vec4 world = invVP * vec4(source * 2.0 - 1.0, z * 2.0 - 1.0, 1.0);
          world /= world.w;
          vec4 surface = texture2D(tDiffuse, centre);
          vec3 c = surface.rgb;
          vec3 original = c, lo = c, hi = c, bounce = vec3(0.0);
          vec4 prior = prevVP * ${motion ? "priorSurface(world, movingSurface(surface.a))" : "world"};
          vec4 paint=surface;
          float neighbour=surface.a;
          for (int i = 0; i < 4; i++) {
            vec2 dir = i < 2 ? vec2(i == 0 ? 1.0 : -1.0, 0.0) : vec2(0.0, i == 2 ? 1.0 : -1.0);
            vec4 samplePoint=texture2D(tDiffuse, centre + dir * pixel);
            vec3 nearColor=samplePoint.rgb;
            if(samplePoint.a<paint.a)paint=samplePoint;
            neighbour=max(neighbour,samplePoint.a);
            lo = min(lo, nearColor);
            hi = max(hi, nearColor);
            ${indirect ? "" : `// Lightweight fallback for devices without the indirect pass.
            vec2 uv = centre + dir * pixel * clamp(240.0 / depth, 3.0, 32.0);
            float dz = depth - meters(texture2D(tDepth, uv).r);
            float weight = smoothstep(0.01,0.18,dz) * (1.0 - smoothstep(0.4,1.8,dz));
            bounce += weight * clamp(texture2D(tDiffuse, uv).rgb - c, 0.0, 1.0);`}
          }
          ${motion ? `if(vehiclePixel && surface.a>1.01) {
            vec3 edge=supersampled ? underBody(centre,paint.rgb) :
              edgeLight(world.xyz,groundPart(surface,paint.rgb),true);
            c=max(vec3(0.),c-edge);
          }` : ""}
          vec3 covered=c;
          ${indirect ? `
          if(z<1.0) {
            vec3 transfer=contactAt(centre,depth);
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
          vec4 cloud = texture2D(spray, source);
          // Never interpolate a distant plume onto a nearby wing. The
          // half-resolution integration ends at the depth of each ray.
          // At an occlusion edge choose rays that end on this surface.
          if(cloud.a>.002) {
            vec2 resolution=vec2(textureSize(spray,0));
            vec2 grid=source*resolution-.5, phase=fract(grid);
            vec4 adjacent=vec4(0.);
            float coverage=0.;
            for(int i=0;i<4;i++) {
              vec2 d=vec2(i%2,i/2);
              vec2 q=(floor(grid)+d+.5)/resolution;
              vec2 w=mix(1.-phase,phase,d);
              float limit=meters(texture2D(tDepth,q).r);
              float same=1.-smoothstep(.05,.53,abs(limit-depth));
              adjacent+=texture2D(spray,q)*same*w.x*w.y;
              coverage+=same*w.x*w.y;
            }
            cloud=mix(cloud,adjacent/max(.001,coverage),smoothstep(.02,.31,coverage));
          }
          c = c*(1.0-cloud.a) + cloud.rgb;` : ""}
          vec3 lighting = c - original;
          vec2 uv = prior.xy / prior.w * 0.5 + 0.5 + offsets.zw;
          float error2=dot(dist,dist);
          // At a cut or a disocclusion fall back to the spatial estimate.
          vec3 spatial=${motion ? "clamp(cubicHistory(tDiffuse,source,1.0/pixel),lo,hi)" : "texture2D(tDiffuse,source).rgb"}+lighting;
          ${motion ? `// A reconstruction pixel may straddle the contact patch.
          // Integrate the shaded neighbours before temporal accumulation.
          if(vehiclePixel && !supersampled && neighbour>1.02 &&
             world.y-altitude(world.xz)<.38) {
            vec2 delta=-sign(dist)*pixel;
            vec3 x=contactSample(centre+vec2(delta.x,0.),paint.rgb);
            vec3 y=contactSample(centre+vec2(0.,delta.y),paint.rgb);
            vec3 xy=contactSample(centre+delta,paint.rgb);
            vec2 f=abs(dist);
            spatial=mix(mix(covered,x,f.x),mix(y,xy,f.x),f.y)+c-covered;
          }` : ""}
          float trust=0.0;
          vec3 previous=spatial;
          if (valid && prior.w > 0.0 && all(lessThan(abs(uv - 0.5), vec2(0.5)))) {
            vec4 old = texture2D(history, uv);
            float matchDepth = 1.0 - smoothstep(0.005, 0.025, abs(abs(old.a) - prior.w) / prior.w);
            vec2 size=vec2(textureSize(history,0));
            float speed = length((uv - vUv)*size);
            float blend=mix(0.79,0.25,smoothstep(1.0,20.0,speed));
            ${motion ? `
            if ((old.a<0.0) != vehiclePixel) matchDepth = 0.0;
            if (vehiclePixel) {
              // The signed depths of a tyre and the sky cancel under
              // bilinear filtering. Reconstruct just the valid taps at a
              // discontinuity so an edge can accumulate across frames.
              if (matchDepth < 0.99) {
                vec2 pos=uv*size-0.5, f=fract(pos);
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
              else if(speed>0.04) old.rgb=cubicHistory(history,uv,size);
              blend=supersampled ? mix(0.63,0.32,smoothstep(0.3,12.0,speed))
                                 : mix(0.82,0.49,smoothstep(1.0,20.0,speed));
            }` : ""}
            trust=matchDepth*blend;
            if (surface.a< -1.5) {
              trust*=0.065;
            } else if (surface.a<0.0) {
              float change=length(old.rgb-c);
              trust*=1.0-smoothstep(0.35,1.25,change);
            }
            // Favour samples close to this display pixel. Clip old colour
            // along a ray so that saturated wing edges keep their hue.
            vec3 mid=0.5*(lo+hi)+lighting, box=0.5*(hi-lo)+0.0004;
            vec3 delta=old.rgb-mid, outside=abs(delta)/box;
            previous=mid+delta/max(1.0,max(max(outside.x,outside.y),outside.z));
          }
          // Interpolate before merging with history. The previous sample
          // already lives on the unjittered grid. At disocclusions the
          // bounded current reconstruction carries the full exposure.
          float useCentre=supersampled ? smoothstep(0.38,0.82,trust) : smoothstep(0.10,0.68,trust);
          float centreWeight=useCentre*(1.0-smoothstep(0.092,0.47,error2));
          vec3 fresh=mix(spatial,c,centreWeight);
          c=max(vec3(0.0),mix(fresh,previous,trust*(1.0+0.22*error2)));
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
    lens.uniforms.offsets=this.uniforms.offsets;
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
    this.uniforms.valid.value = false;
    this.setSourceSize(w,h);
  }
  setSourceSize(w,h,samples=0,raster=null) {
    // MSAA integrates the silhouette. Full shading also samples small
    // markings within the surface, so a steady pan needs less history.
    // Keep the entire sampling pattern for temporal upscaling.
    const native=w>=Math.floor(this.extra.width) && h>=Math.floor(this.extra.height);
    const supersampled=native && !!raster;
    this.uniforms.supersampled.value=supersampled;
    this.uniforms.raster.value=supersampled ? raster.texture : null;
    this.uniforms.rasterDepth.value=supersampled ? raster.depthTexture : null;
    this.jitterScale=!native ? 1 : supersampled ? 0.32 : samples>=4 ? 0.54 : 1;
    this.contact?.setSize(w,h);
    this.uniforms.pixel.value.set(1 / w, 1 / h);
  }
  jitter(camera) {
    const p = this.uniforms.pixel.value, sample=samples[this.frame++ % samples.length];
    const dx=sample[0]*2*p.x*this.jitterScale, dy=sample[1]*2*p.y*this.jitterScale;
    this.uniforms.offsets.value.set(dx*0.5,dy*0.5,(this.dx??dx)*0.5,(this.dy??dy)*0.5);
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
