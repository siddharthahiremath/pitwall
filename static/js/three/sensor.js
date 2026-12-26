// The broadcast resolves directly from linear HDR to the presentation
// grid. The same lens response applies to the car, scenery and every TV
// head. Keep the camera independent of where an operator set up the tripod.
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { CopyShader } from "three/addons/shaders/CopyShader.js";

const response=`
  varying vec2 vUv;
  uniform sampler2D tDiffuse, visor;
  uniform float gain, glassWet, aspect;

  // A wet onboard lens refracts incoming light before exposure. Outside
  // a drop, sample the resolved scene once at its native pixel centre.
  vec3 incident() {
    vec3 scene=texture2D(tDiffuse,vUv).rgb;
    if (glassWet>0.001) {
      float h=texture2D(visor,vUv).r;
      if(h>0.001) {
        vec2 px=vec2(1.0/640.0,0.0), py=vec2(0.0,1.0/360.0);
        vec2 n=vec2(texture2D(visor,vUv-px).r-texture2D(visor,vUv+px).r,
                    texture2D(visor,vUv-py).r-texture2D(visor,vUv+py).r);
        vec2 bend=n*vec2(0.068/aspect,0.068);
        vec3 light=texture2D(tDiffuse,vUv-bend).rgb*0.44;
        light+=0.28*(texture2D(tDiffuse,vUv-0.78*bend).rgb+texture2D(tDiffuse,vUv-1.21*bend).rgb);
        float rim=smoothstep(0.06,0.46,length(n));
        float glint=pow(max(0.0,dot(normalize(vec3(n,0.15)),vec3(-0.42,0.82,0.38))),8.0);
        light=light*(1.0-0.27*rim)+vec3(0.78,0.88,1.0)*(glint*0.47+0.046*rim);
        scene=mix(scene,light,(0.58+0.34*glassWet)*smoothstep(0.0,0.15,h));
      }
      scene=mix(scene,vec3(0.55,0.63,0.69),glassWet*glassWet*0.095);
    }
    return scene;
  }

  void main() {
    vec3 light=max(incident()*gain,vec3(0.0));
    // Common channel gain keeps paint hues constant through the toe.
    // Retain a nonzero slope for the dark cockpit and carbon weave.
    float y=dot(light,vec3(0.2126,0.7152,0.0722));
    vec3 c=light*(0.115+1.196*y/(y+0.052));
    // Put the knee above diffuse paint. At 0.85 the slope is still one.
    // This leaves narrow sun glints room to separate from white decals.
    float peak=max(c.r,max(c.g,c.b));
    if(peak>0.85) {
      float white=1.0-0.0225/(peak-0.7); // 1 - (1-k)^2 / (peak+1-2k)
      // At the start of the knee, a bright single channel can still be
      // diffuse pigment. Let the common energy in all three channels
      // drive the approach to paper white under specular illumination.
      float neutral=min(c.r,min(c.g,c.b));
      float over=(peak-white)*smoothstep(0.06,0.66,neutral);
      c=mix(c*(white/peak),vec3(white),over/(4.0+over));
    }
    gl_FragColor=sRGBTransferOETF(vec4(c,1.0));
  }`;

export class SensorPass extends ShaderPass {
  constructor() {
    super({vertexShader:CopyShader.vertexShader,fragmentShader:response,uniforms:{
      tDiffuse:{value:null},visor:{value:null},gain:{value:1},glassWet:{value:0},aspect:{value:1},
    }});
  }
  render(renderer,write,read) {
    this.uniforms.gain.value=renderer.toneMappingExposure;
    super.render(renderer,write,read);
  }
}
