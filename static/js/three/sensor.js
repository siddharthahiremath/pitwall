// A broadcast iris meters the world through the current lens. Two 1x1
// targets keep exposure and white balance on the GPU.
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";

const metering=`
  uniform sampler2D tDiffuse,prior;
  uniform float interval,day,gain;
  uniform bool cut;
  void main() {
    float sum=0.0,weight=0.0,high=0.0;
    vec2 chroma=vec2(0.0);
    float samples=0.0;
    // Broad centre weighting. Reject the borders, deep holes in the
    // garage and individual lights when estimating reflected grey.
    for(int y=0;y<8;y++) for(int x=0;x<12;x++) {
      vec2 uv=(vec2(float(x),float(y))+0.5)/vec2(12.0,8.0);
      vec3 c=texture2D(tDiffuse,uv).rgb*gain;
      float l=dot(c,vec3(0.2126,0.7152,0.0722));
      vec2 p=uv-vec2(0.5,0.54);
      float w=1.0/(1.0+8.0*dot(p,p));
      sum+=w*log2(clamp(l,0.014,1.25));
      high+=w*smoothstep(0.64,1.4,l);
      weight+=w;
      // Greys on asphalt and concrete make better illuminant estimates
      // than a bright car. Exclude clipped highlights and crushed blacks.
      vec2 ratio=log2((max(vec2(0.0),c.rb)+0.008)/(max(0.0,c.g)+0.008));
      float neutral=(1.0-smoothstep(0.14,0.58,length(ratio)))
        *smoothstep(0.025,0.075,l)*(1.0-smoothstep(0.64,1.24,l));
      chroma+=ratio*neutral;
      samples+=neutral;
    }
    // The operator keeps night scenes dark. The light meter can trim
    // by less than half a stop within either lighting setup.
    float target=mix(-4.32,-3.02,day);
    // A daytime operator holds the exposure through a pass. Avoid
    // pumping when a dark car covers the bright kerb behind it.
    float stops=clamp((target-sum/weight)*mix(0.245,0.122,day)-high/weight*0.5,-0.41,0.29);
    vec3 last=texture2D(prior,vec2(0.5)).rgb;
    float speed=last.r<stops ? 2.7 : 5.1;
    float ev=cut ? stops : mix(last.r,stops,1.0-exp(-interval*speed));
    // Keep the lamp colour after dark. On a cut initialise from the new
    // view. During a pan adapt much more slowly than the aperture.
    vec2 correction=day*clamp(-0.76*chroma/max(14.0,samples),-0.145,0.145);
    vec2 wb=cut ? correction : mix(last.gb,correction,1.0-exp(-0.53*interval));
    gl_FragColor=vec4(ev,wb,1.0);
  }`;

// A toe with a nonzero slope preserves carbon detail. A shoulder rolls
// highlights toward the neutral axis as photosites reach full well.
const response=`
  varying vec2 vUv;
  uniform sampler2D tDiffuse,iris,resolved;
  uniform float gain,day;
  uniform vec3 balance;
  uniform float flare,transmission;
  void main(){
    vec3 meter=texture2D(iris,vec2(0.5)).rgb;
    vec3 stops=vec3(meter.g,0.0,meter.b);
    vec3 exposure=gain*exp2(stops+meter.r-dot(stops,vec3(0.2126,0.7152,0.0722)));
    vec3 light=max(vec3(0.0),texture2D(tDiffuse,vUv).rgb)*exposure;
    // Low-angle sunlight scatters between the elements of a long
    // lens. Integrate it before the sensor response and white balance.
    light+=vec3(0.015,0.013,0.011)*flare;
    float y=dot(light,vec3(0.2126,0.7152,0.0722));
    float excess=max(0.0,max(max(light.r,light.g),light.b)-1.05);
    light=mix(light,vec3(y),0.35*excess/(1.0+excess));
    // Daylight has much less channel cross-talk than floodlights. Remove
    // the daylight pedestal before encoding so carbon and tyre shadows
    // can approach black without clipping individual colour channels.
    float black=mix(1.0,mix(0.24,1.0,smoothstep(0.0,0.09,y)),day);
    vec3 v=mix(light,vec3(y),mix(0.161,0.046,day))*1.62*black;
    vec3 a=v*(v+mix(0.038,0.061,day))+0.00024*(1.0-day);
    vec3 b=v*(0.9837*v+0.448)+0.247;
    // Maintain separation between coated bodywork and grey pavement
    // while letting sunlit paint and sky use the top of the display.
    vec3 image=a/b;
    image*=mix(1.0,mix(1.01,1.15,smoothstep(0.095,0.83,y)),day);
    float level=dot(image,vec3(0.2126,0.7152,0.0722));
    image=mix(vec3(level),image,1.08);
    // A restrained daylight S curve in display space. Keep the whole
    // shoulder and toe outside the contrast boost so changing the sun
    // angle does not clip the white striping or crush a carbon weave.
    vec3 encoded=sRGBTransferOETF(vec4(clamp(image,0.0,1.0),1.0)).rgb;
    float grey=dot(encoded,vec3(0.2126,0.7152,0.0722));
    // Daylight reference whites approach neutral as the photosites
    // saturate. Keep the colour separation in darker enamel and decals
    // while avoiding a yellow cast in hot reflections and white paint.
    float bleach=smoothstep(0.67,0.98,grey);
    float chroma=length(encoded-grey);
    float saturation=(0.935+0.28*smoothstep(0.03,0.22,chroma))*transmission;
    vec3 graded=grey+(encoded-grey)*saturation*(1.0-0.79*bleach);
    // Keep the toe below graphite. Compress the broad sunlit shoulder
    // while preserving small specular highlights above diffuse white.
    graded-=0.023*(1.0-smoothstep(0.0,0.12,grey));
    graded+=0.092*(grey-0.38)*smoothstep(0.0,0.3,grey)*(1.0-smoothstep(0.65,1.0,grey));
    float mid=smoothstep(0.08,0.29,grey)*(1.0-smoothstep(0.5,0.84,grey));
    graded+=0.006*mid*(2.0*smoothstep(0.2,0.57,grey)-1.0);
    // Green and magenta spill is most apparent on nearly neutral
    // surfaces facing the trees. Filter only the opponent component,
    // preserving luminance, blue shadows and saturated race paint.
    float green=graded.g-0.5*(graded.r+graded.b);
    graded+=vec3(0.715,-0.285,0.715)*green*0.28*(1.0-smoothstep(0.048,0.123,chroma));
    graded+=balance*grey*(1.0-smoothstep(0.57,0.98,grey));
    // Carry just foreground coverage across the colour transform. Bloom
    // can modify alpha in the lens buffer, so read the untouched resolve.
    float subject=texture2D(resolved,vUv).a<0.0 ? 1.0 : 0.0;
    gl_FragColor=vec4(mix(encoded,clamp(graded,0.0,1.0),day),subject);
  }`;

export class SensorPass extends ShaderPass {
  constructor(day,temporal) {
    super({vertexShader:CopyShader.vertexShader,fragmentShader:response,
      uniforms:{tDiffuse:{value:null},iris:{value:null},gain:{value:1},resolved:{value:null},
        balance:{value:new THREE.Vector3()},flare:{value:0},transmission:{value:1}}});
    this.temporal=temporal;
    this.meter=new ShaderPass({vertexShader:CopyShader.vertexShader,fragmentShader:metering,
      uniforms:{tDiffuse:{value:null},prior:{value:null},interval:{value:0},cut:{value:true}}});
    this.meter.uniforms.day=this.uniforms.day=day;
    this.meter.uniforms.gain=this.uniforms.gain;
    const target=()=>new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
    this.current=target();
    this.last=target();
  }
  update(dt,cut,station,sun,camera){
    this.meter.uniforms.interval.value=Math.max(0,Math.min(0.12,dt));
    this.meter.uniforms.cut.value=cut;
    // Each physical head keeps its own lens transmission and white
    // balance set through the entire pan. Onboards use the pit reference.
    const x=station?.x ?? 0,z=station?.z ?? 0;
    const {cover,direct}=sun;
    const m=camera.matrixWorld.elements;
    const facing=-(m[8]*sun.x+m[9]*sun.y+m[10]*sun.z);
    const clear=direct*(1-cover);
    const stray=THREE.MathUtils.smoothstep(facing,0.32,1)*clear;
    const warm=0.034*Math.sin(0.17*x-0.14*z)+0.018*cover-0.014;
    const tint=0.016*Math.sin(0.3*x+0.16*z)-0.016;
    this.uniforms.balance.value.set(warm-0.7*tint,0.3*tint,-warm-0.7*tint);
    this.uniforms.flare.value=stray;
    this.uniforms.transmission.value=0.92+0.18*clear-0.17*stray;
    this.trim=2**(this.uniforms.day.value*(0.46*Math.sin(0.37*x+0.19*z)-0.067-0.14*stray));
  }
  render(renderer,write,read) {
    this.uniforms.resolved.value=this.temporal?.history.texture ?? null;
    this.uniforms.gain.value=renderer.toneMappingExposure*(this.trim ?? 1);
    this.meter.uniforms.prior.value=this.last.texture;
    this.meter.render(renderer,this.current,read);
    this.uniforms.iris.value=this.current.texture;
    super.render(renderer,write,read);
    [this.last,this.current]=[this.current,this.last];
  }
  dispose() {
    this.current.dispose();
    this.last.dispose();
    this.meter.dispose();
    super.dispose();
  }
}
