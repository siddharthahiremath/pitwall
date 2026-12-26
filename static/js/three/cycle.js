// Time comes from the same server epoch as lights out. There is no local
// phase accumulator, so opening another tab or resuming a race cannot drift.
export const CYCLE_SECONDS=20*60;
function smooth(lo,hi,x) {
  const t=Math.min(1,Math.max(0,(x-lo)/(hi-lo)));
  return t*t*(3-2*t);
}
export function sunAt(seconds) {
  const angle=(seconds%CYCLE_SECONDS)*2*Math.PI/CYCLE_SECONDS;
  const x=Math.sin(angle), y=-Math.cos(angle)*0.72, z=-Math.cos(angle)*Math.sqrt(1-0.72**2);
  const day=smooth(-0.235,0.32,y);
  const direct=smooth(-0.055,0.23,y);
  const dusk=smooth(-0.25,-0.04,y)*(1-smooth(0.04,0.36,y));
  const lamps=1-smooth(-0.16,0.14,y);
  return {x,y,z,day,dusk,direct,lamps};
}

// Share the lower frequencies of the visible deck with its ground shadow.
// One unit on the cloud plane represents 640 m in world space.
export const cloudGLSL=`
  float skyHash(vec2 p) {
    vec3 q=fract(p.xyx*vec3(0.1031,0.1030,0.0973));
    q+=dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float skyNoise(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(skyHash(i),skyHash(i+vec2(1,0)),f.x),
               mix(skyHash(i+vec2(0,1)),skyHash(i+1.0),f.x),f.y);
  }
`;

// One sky pass through the whole cycle. Project onto two cloud decks,
// integrate the low sun along their edges and fade to a cool night sky.
// The optical depth of a long path to the horizon reddens direct light.
export const skyGLSL=`
  uniform vec3 solar;
  uniform float skyDay, twilight, cloudCover, skyTime;
  ${cloudGLSL}
  float deck(vec2 p) {
    float sum=0.0, a=0.52;
    for (int j=0;j<5;j++) {
      sum+=a*skyNoise(p);
      p=mat2(1.68,1.17,-1.17,1.68)*p+vec2(13.51,7.76);
      a*=0.5;
    }
    return sum;
  }
  vec3 firmament(vec3 d) {
    float h=max(0.0,d.y);
    float alignment=max(0.0,dot(d,solar));
    float facing=pow(alignment,5.0);
    float horizon=exp(-h*6.7);
    float blueHour=twilight*(1.0-smoothstep(-0.02,0.15,solar.y));
    vec3 zenith=mix(vec3(0.002,0.004,0.012),vec3(0.10,0.31,0.70),skyDay);
    vec3 haze=mix(vec3(0.026,0.037,0.061),vec3(0.82,1.04,1.28),skyDay);
    vec3 sky=mix(zenith,haze,horizon);
    sky=mix(sky,vec3(0.068,0.074,0.23),blueHour*(1.0-horizon)*0.71);
    vec3 peach=mix(vec3(0.98,0.24,0.149),vec3(1.45,0.38,0.089),step(solar.x,0.0));
    sky+=twilight*(peach*(0.42+1.52*facing)*exp(-9.8*h)
        + vec3(0.34,0.085,0.145)*exp(-abs(h-0.115)*9.0));
    float direct=smoothstep(-0.055,0.032,solar.y)*(1.0-cloudCover*0.96);
    vec3 sunlight=mix(vec3(1.0,0.32,0.083),vec3(1.0,0.91,0.73),smoothstep(0.0,0.38,solar.y));
    float r=length(d-solar);
    float edge=max(0.0004,0.76*fwidth(r));
    float disc=1.0-smoothstep(0.009-edge,0.009+edge,r);
    sky+=sunlight*direct*(24.0*disc+4.5*exp(-r*36.0)+0.78*exp(-r*4.3));
    if (h>0.0) {
      vec2 p=d.xz/(h+0.105)+cameraPosition.xz/640.0;
      // Periodic wind avoids a jump when the cycle rolls over.
      vec2 wind=vec2(sin(skyTime),cos(skyTime));
      vec2 uv=p*vec2(1.2,1.68)+wind*1.27;
      float thick=deck(uv);
      float veil=skyNoise(p*vec2(1.7,8.1)-wind*0.87);
      float coverage=smoothstep(0.46-0.29*cloudCover,0.72-0.2*cloudCover,thick+0.065*veil);
      float rim=clamp(0.53+(thick-skyNoise(uv+solar.xz*0.22))*1.58,0.0,1.0);
      vec3 cloud=mix(vec3(0.014,0.021,0.036),vec3(0.56,0.68,0.87),skyDay)*(1.44-thick);
      cloud+=sunlight*direct*(0.22+1.62*facing)*rim;
      cloud+=twilight*mix(vec3(0.22,0.06,0.13),peach,rim)*(0.43+1.03*facing);
      vec3 storm=mix(vec3(0.015,0.021,0.034),vec3(0.26,0.32,0.40),skyDay)*(1.45-0.94*thick);
      cloud=mix(cloud,storm,cloudCover*0.88);
      sky=mix(sky,cloud,coverage*smoothstep(0.0,0.095,h));
      sky+=twilight*peach*0.20*veil*veil*(1.0-coverage);
    }
    return mix(sky,haze*0.64,cloudCover*0.45*(1.0-twilight*0.44));
  }`;

// Use a full UTC day for the broadcast. The accelerated
// cycle remains available for lighting previews and replay comparisons.
export function solarTime(epoch, accelerated=false) {
  return accelerated ? epoch : epoch*CYCLE_SECONDS/86400;
}
