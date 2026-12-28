// Screen-space diffuse transport and occlusion, one pixel for every 2x2
// scene pixels. A single material sample along each direction provides
// both the obscured solid angle and the radiance returned from it.
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";

const gather=`
  varying vec2 vUv;
  uniform sampler2D tDiffuse,tDepth,previous;
  uniform mat4 invProjection,invVP,prevVP;
  uniform vec2 pixel;
  uniform float phase,cameraNear,cameraFar;
  uniform bool valid;

  float metres(float z) { return cameraNear*cameraFar/mix(cameraFar,cameraNear,z); }
  vec3 positionAt(vec2 uv,float z) {
    // Reconstruct in eye space. Subtracting two large world positions
    // loses too much precision in a long lens shot.
    vec4 p=invProjection*vec4(uv*2.0-1.0,z*2.0-1.0,1.0);
    return p.xyz/p.w;
  }
  vec3 tangent(vec2 uv,vec3 p,vec2 axis) {
    vec3 a=positionAt(uv+axis,texture2D(tDepth,uv+axis).r)-p;
    vec3 b=p-positionAt(uv-axis,texture2D(tDepth,uv-axis).r);
    return abs(a.z)<abs(b.z) ? a : b;
  }

  void main() {
    // Match the texel centre of the (nearest-filtered) depth sample.
    vec2 uv=(floor(vUv/pixel)+0.5)*pixel;
    float z=texture2D(tDepth,uv).r;
    float depth=metres(z);
    float scale=0.5/(invProjection[1][1]*pixel.y*depth);
    if(z>=1.0 || scale<1.2) { gl_FragColor=vec4(0,0,0,depth); return; }
    vec3 p=positionAt(uv,z);
    vec3 du=tangent(uv,p,vec2(pixel.x,0.0));
    vec3 dv=tangent(uv,p,vec2(0.0,pixel.y));
    vec3 n=cross(du,dv);
    n*=inversesqrt(max(dot(n,n),1e-16));
    float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(0.06711,0.00584))));
    float phi=6.283185*(noise+phase);
    vec2 axis=vec2(cos(phi),sin(phi));
    vec3 returned=vec3(0.0);
    float blocked=0.0;
    float footprint=clamp(scale*1.35,3.0,94.0);
    // Log-biased spiral. Estimate the disk each occluder subtends, rejecting
    // the back of a distant silhouette and coplanar faces of the receiver.
    for(int i=0;i<16;i++) {
      float f=(float(i)+0.6)/16.0;
      vec2 sampleUv=uv+pixel*round(axis*(1.0+footprint*f*f));
      axis=mat2(-0.737369,0.675490,-0.675490,-0.737369)*axis;
      if(any(greaterThan(abs(sampleUv-0.5),vec2(0.5))))continue;
      float sampleZ=texture2D(tDepth,sampleUv).r;
      vec3 delta=positionAt(sampleUv,sampleZ)-p;
      float r2=dot(delta,delta);
      float cosine=max(0.0,dot(n,delta)*inversesqrt(max(r2,1e-8))-0.075);
      float w=cosine*(1.0-smoothstep(0.012,2.5,r2));
      blocked+=w;
      vec3 radiance=texture2D(tDiffuse,sampleUv).rgb;
      returned+=min(vec3(1.35),max(vec3(0.0),radiance))*w;
    }
    // Store a bounded, signed irradiance adjustment. Direct highlights
    // are excluded when applying it to the full-resolution surfaces.
    vec3 light=(0.71*returned-vec3(1.04*blocked))/16.0;
    light+=0.98*(returned-vec3(dot(returned,vec3(0.25,0.56,0.19))))/16.0;
    light=clamp(light,vec3(-0.46),vec3(0.14))*smoothstep(1.2,4.0,scale);
    vec4 world=invVP*vec4(uv*2.0-1.0,z*2.0-1.0,1.0);
    vec4 old=prevVP*priorSurface(world/world.w,movingSurface(texture2D(tDiffuse,uv).a));
    vec2 prev=old.xy/old.w*0.5+0.5;
    if(valid && old.w>0.0 && all(lessThan(abs(prev-0.5),vec2(0.5)))) {
      vec4 history=texture2D(previous,prev);
      float dz=abs(abs(history.a)-old.w);
      float tolerance=0.014+0.003*old.w;
      float match=1.0-smoothstep(0.25*tolerance,tolerance,dz);
      if((history.a<0.0)!=vehiclePixel)match=0.0;
      light=mix(light,clamp(history.rgb,light-0.15,light+0.15),0.82*match);
    }
    gl_FragColor=vec4(light,vehiclePixel ? -depth : depth);
  }`;

export const resolveLight=`
  uniform sampler2D contact;
  // Bilateral reconstruction keeps the dark side of a tyre off the grass
  // and prevents the underside of the floor from following the asphalt.
  vec3 contactAt(vec2 uv,float depth) {
    vec2 size=vec2(textureSize(contact,0));
    vec2 tc=uv*size-0.5;
    vec2 f=fract(tc);
    ivec2 corner=ivec2(floor(tc));
    float weight=0.065;
    vec3 sum=vec3(0.0);
    for(int i=0;i<4;i++) {
      ivec2 offset=ivec2(i%2,i/2);
      vec4 tap=texelFetch(contact,clamp(corner+offset,ivec2(0),ivec2(size)-1),0);
      vec2 xy=1.0-abs(f-vec2(offset));
      float error=(abs(tap.a)-depth)/(0.026+depth*0.006);
      float w=xy.x*xy.y/(1.0+error*error);
      sum+=tap.rgb*w;
      weight+=w;
    }
    return sum/weight;
  }
`;

export class ContactLight extends ShaderPass {
  constructor(u,motion) {
    super({
      uniforms:{tDiffuse:{value:null}, previous:{value:null}, phase:{value:0},
        invProjection:{value:new THREE.Matrix4()}},
      vertexShader:CopyShader.vertexShader,fragmentShader:motion.glsl+gather,
    });
    for(const key of ["pixel","invVP","prevVP","tDepth","valid","cameraNear","cameraFar"])
      this.uniforms[key]=u[key];
    Object.assign(this.uniforms,motion.uniforms);
    const target=()=>new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
    this.front=target();
    this.back=target();
    u.contact={value:null};
    this.result=u.contact;
  }
  setSize(w,h) {
    // A resized half-resolution buffer has no usable samples, even when
    // the full-resolution colour history survived an adaptive step.
    this.resized=true;
    for(const target of [this.front,this.back])target.setSize(Math.ceil(w/2),Math.ceil(h/2));
  }
  prepare(camera,frame) {
    this.uniforms.invProjection.value.copy(camera.projectionMatrixInverse);
    this.uniforms.phase.value=((frame*5)%8)/8;
  }
  render(renderer,scene) {
    this.uniforms.previous.value=this.resized ? null : this.back.texture;
    this.resized=false;
    super.render(renderer,this.front,scene);
    this.result.value=this.front.texture;
    [this.front,this.back]=[this.back,this.front];
  }
  dispose() {
    this.front.dispose();
    this.back.dispose();
    super.dispose();
  }
}
