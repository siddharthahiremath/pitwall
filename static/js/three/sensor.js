// A broadcast iris meters the world through the current lens. Two 1x1
// targets keep EV adaptation on the GPU. No synchronous pixel readback.
import * as THREE from "three";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";

const metering=`
  uniform sampler2D tDiffuse,prior;
  uniform float interval,day,gain;
  uniform bool cut;
  void main() {
    float sum=0.0,weight=0.0,high=0.0;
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
    }
    // The operator keeps night scenes dark. The light meter can trim
    // by less than half a stop within either lighting setup.
    float target=mix(-4.32,-3.43,day);
    float stops=clamp((target-sum/weight)*0.245-high/weight*0.5,-0.41,0.29);
    float last=texture2D(prior,vec2(0.5)).r;
    float speed=last<stops ? 2.7 : 5.1;
    float ev=cut ? stops : mix(last,stops,1.0-exp(-interval*speed));
    gl_FragColor=vec4(ev,0.0,0.0,1.0);
  }`;

// A toe with a nonzero slope preserves carbon detail. A shoulder rolls
// highlights toward the neutral axis as photosites reach full well.
const response=`
  varying vec2 vUv;
  uniform sampler2D tDiffuse,iris,resolved;
  uniform float gain,day;
  void main(){
    float exposure=gain*exp2(texture2D(iris,vec2(0.5)).r);
    vec3 light=max(vec3(0.0),texture2D(tDiffuse,vUv).rgb)*exposure;
    float y=dot(light,vec3(0.2126,0.7152,0.0722));
    float excess=max(0.0,max(max(light.r,light.g),light.b)-1.05);
    light=mix(light,vec3(y),0.35*excess/(1.0+excess));
    // Cross-channel response of the sensor before the display transform.
    vec3 v=mix(light,vec3(y),0.161)*1.62;
    vec3 a=v*(v+mix(0.038,0.062,day))+mix(0.00024,0.00070,day);
    vec3 b=v*(0.9837*v+0.448)+0.247;
    // Maintain separation between coated bodywork and grey pavement
    // while letting sunlit paint and sky use the top of the display.
    vec3 image=a/b;
    image*=mix(1.0,mix(0.82,1.12,smoothstep(0.09,0.75,y)),day);
    float level=dot(image,vec3(0.2126,0.7152,0.0722));
    image=mix(vec3(level),image,1.08);
    // A restrained daylight S curve in display space. Keep the whole
    // shoulder and toe outside the contrast boost so changing the sun
    // angle does not clip the white striping or crush a carbon weave.
    vec3 encoded=sRGBTransferOETF(vec4(clamp(image,0.0,1.0),1.0)).rgb;
    float grey=dot(encoded,vec3(0.2126,0.7152,0.0722));
    float toe=1.0-smoothstep(0.02,0.20,grey);
    float mid=smoothstep(0.076,0.305,grey)*(1.0-smoothstep(0.54,0.88,grey));
    float contrast=2.0*smoothstep(0.198,0.558,grey)-1.0;
    vec3 graded=grey+0.01*toe+0.064*mid*contrast+0.970*(encoded-grey);
    // Carry just foreground coverage across the colour transform. Bloom
    // can modify alpha in the lens buffer, so read the untouched resolve.
    float subject=texture2D(resolved,vUv).a<0.0 ? 1.0 : 0.0;
    gl_FragColor=vec4(mix(encoded,clamp(graded,0.0,1.0),day),subject);
  }`;

export class SensorPass extends ShaderPass {
  constructor(day,temporal) {
    super({vertexShader:CopyShader.vertexShader,fragmentShader:response,
      uniforms:{tDiffuse:{value:null},iris:{value:null},gain:{value:1},resolved:{value:null}}});
    this.temporal=temporal;
    this.meter=new ShaderPass({vertexShader:CopyShader.vertexShader,fragmentShader:metering,
      uniforms:{tDiffuse:{value:null},prior:{value:null},interval:{value:0},cut:{value:true}}});
    this.meter.uniforms.day=this.uniforms.day=day;
    this.meter.uniforms.gain=this.uniforms.gain;
    const target=()=>new THREE.WebGLRenderTarget(1,1,{type:THREE.HalfFloatType,depthBuffer:false});
    this.current=target();
    this.last=target();
  }
  update(dt,cut){
    this.meter.uniforms.interval.value=Math.max(0,Math.min(0.12,dt));
    this.meter.uniforms.cut.value=cut;
  }
  render(renderer,write,read) {
    this.uniforms.resolved.value=this.temporal?.history.texture ?? null;
    this.uniforms.gain.value=renderer.toneMappingExposure;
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
