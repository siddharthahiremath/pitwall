// Floodlit circuit. Keep the number of actual lights constant even on long tracks.
// All distances are metres, colours are linear HDR until the output pass.
import * as THREE from "three";
import { altitude, reliefGLSL } from "./relief.js";
import { moveClouds, pavementLight } from "./circuit-light.js";
export { lightCircuit, roadTint, roadStone } from "./circuit-light.js";
import { sunAt, CYCLE_SECONDS, skyGLSL, skyField } from "./cycle.js";
export { limits, adapt } from "./frame-budget.js";
export { sprayVolume, tyreJets } from "./volume.js";

const clamp = THREE.MathUtils.clamp;
const smooth = THREE.MathUtils.smoothstep;
const fogColor = new THREE.Color(0.024, 0.033, 0.049);

// PMREM filtering is linear. Encode the floodlights, sky and low horizon
// separately in a single bake, then tint the filtered atlas when conditions
// change. No cube captures or additional material samples during the race.
function stadiumReflections(renderer, source) {
  const atlas=new THREE.WebGLRenderTarget(source.width,source.height,{
    type:source.texture.type,depthBuffer:false,generateMipmaps:false
  });
  atlas.texture.mapping=THREE.CubeUVReflectionMapping;
  const lamps=new THREE.Color(), sky=new THREE.Color(), horizon=new THREE.Color();
  const material=new THREE.ShaderMaterial({
    uniforms:{weights:{value:source.texture},lamps:{value:lamps},sky:{value:sky},horizon:{value:horizon}},
    vertexShader:`varying vec2 coord;
      void main(){ coord=uv; gl_Position=vec4(position.xy,0.0,1.0); }`,
    fragmentShader:`uniform sampler2D weights;
      uniform vec3 lamps, sky, horizon;
      varying vec2 coord;
      void main(){
        vec3 w=texture2D(weights,coord).rgb;
        gl_FragColor=vec4(lamps*w.r+sky*w.g+horizon*w.b,1.0);
      }`,
    depthTest:false,depthWrite:false
  });
  const camera=new THREE.Camera(), quad=new THREE.Mesh(new THREE.PlaneGeometry(2,2),material);
  quad.frustumCulled=false;
  let last;
  const update=(sun,cover)=>{
    const {day,dusk,lamps:power,open}=sun;
    if(last && Math.max(Math.abs(power-last.power),Math.abs(day-last.day),
        Math.abs(dusk-last.dusk),Math.abs(cover-last.cover),Math.abs(open-last.open))<0.006) return;
    last={power,day,dusk,cover,open};
    lamps.setRGB(1,0.97,0.92).multiplyScalar(power);
    sky.setRGB(0.11+0.25*day-.089*open,0.14+0.36*day-.027*open,0.19+0.54*day+.083*open);
    sky.lerp(overcast,day*cover*0.85);
    horizon.setRGB(0.32+0.83*day-.12*open,0.37+0.85*day-.04*open,0.45+0.91*day+.14*open);
    horizon.lerp(overcast,day*cover*0.68).lerp(sunset,dusk*(0.85-0.55*cover));
    const prior=renderer.getRenderTarget();
    renderer.setRenderTarget(atlas);
    renderer.render(quad,camera);
    renderer.setRenderTarget(prior);
  };
  const sunset=new THREE.Color(1.39,0.51,0.20), overcast=new THREE.Color(0.35,0.395,0.454);
  return {update,texture:atlas.texture};
}

// Thin clouds come and go on a dry day too. Use the solar clock so two
// viewers see the same sky. Never infer rain, wet tyres or standing water.
export function dryClouds(seconds,seed) {
  const phase=2*Math.PI*(seconds%CYCLE_SECONDS)/CYCLE_SECONDS;
  const climate=((seed>>>12)&255)/255;
  const drift=Math.sin(phase*3+seed%79)*0.12+Math.cos(phase*7+seed%43)*0.08;
  return clamp(climate*0.83+drift-0.13,0,0.76);
}

// Procedural layouts share an X-aligned pit straight. Give each venue
// a stable compass bearing. The solar height and time of day remain
// shared, and the sky reflection, cloud plane and shadows turn together.
export function venueSun(seconds,seed) {
  const state=sunAt(seconds);
  const bearing=2*Math.PI*(Math.imul(seed,0x9e3779b1)>>>0)/4294967296;
  const c=Math.cos(bearing),s=Math.sin(bearing);
  const {x,z}=state;
  state.x=x*c-z*s;
  state.z=x*s+z*c;
  return state;
}

// Split sunlight from the sky and horizon before shading any receivers.
// The beam is normal irradiance, so the road only sees its vertical
// component. The probe and the hemisphere both supply diffuse sky.
// Preserve the full overcast fill at sunset and under the rain deck.
export function circuitSun(seconds,seed,rainCloud) {
  const state=venueSun(seconds,seed);
  const {day,direct,y}=state;
  const high=smooth(y,.05,.54)*dryClouds(seconds,seed)*(1-rainCloud);
  const cover=state.cover=rainCloud+high;
  const clear=direct*(1-cover)*smooth(y,.08,.54);
  const open=state.open=direct*smooth(y,.10,.54)*(1-smooth(cover,.21,.76))*(1-rainCloud);
  const beam=(1-day)*1.24+direct*4.85*(1-.97*cover)+3.60*clear*(1-.42*cover)
    +open*(1.35+3.15*cover);
  // Keep some skylight on the shaded side of a backlit car, but
  // avoid adding a second full dome of fill under high cloud.
  const fill=(.44+day*(.72+.5*cover)+1.18*high)*(1-.47*open);
  const environment=(1-day*.03-.135*clear)*(1-.33*open);
  return {state,clear,beam,fill,environment};
}

export function lighting(renderer, scene) {
  // Pre-filter a synthetic stadium panorama once. Narrow banks of lamps catch
  // the clearcoat even when their geometry is outside the planar reflection.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { ...skyField, probe: { value: true },
      solar:{value:new THREE.Vector3()},skyDay:{value:0},twilight:{value:0},
      cloudCover:{value:0},skyTime:{value:0} },
    vertexShader: `
      varying vec3 dir;
      void main() {
        dir = position;
        gl_Position = (projectionMatrix * modelViewMatrix * vec4(position, 1.0)).xyww;
      }`,
    fragmentShader: `
      ${skyGLSL}
      uniform bool probe;
      varying vec3 dir;
      void main() {
        vec3 d = normalize(dir);
        vec3 light=vec3(0.0);
        if (probe) {
          float a=atan(d.x,d.z);
          float row=abs(fract(a*2.54648+0.5)-0.5);
          float h=d.y-0.39-0.14*sin(floor(a*2.54648+0.5)*3.0);
          light.r=9.5*(1.0-smoothstep(0.08,0.12,row))*exp(-h*h*2600.0);
          // Sky broken up by the roofs of stands, trees and narrow uprights.
          float roof=0.028+0.11*skyHash(vec2(floor(a*7.0),3.0));
          float openSky=smoothstep(roof-0.015,roof+0.012,d.y);
          light.g=0.045+smoothstep(0.0,0.6,d.y)*openSky;
          light.b=0.038+exp(-abs(d.y)*8.5)*(0.12+0.88*openSky);
        }
        gl_FragColor = vec4(probe ? light : firmament(d),1.0);
      }`,
  }));
  const pmrem = new THREE.PMREMGenerator(renderer);
  const studio = new THREE.Scene();
  studio.add(sky);
  const reflections=stadiumReflections(renderer,pmrem.fromScene(studio, 0, 0.1, 1000));
  scene.environment=reflections.texture;
  pmrem.dispose();
  sky.material.uniforms.probe.value = false;
  sky.frustumCulled = false;
  // The dome writes at the far plane. Skip its cloud march anywhere
  // opaque geometry has already supplied depth.
  sky.renderOrder = 3;
  const hemi = new THREE.HemisphereLight(0xc8d9ff, 0x8e8083, 0.44);
  const key = new THREE.DirectionalLight(0xeff4ff, 1.25);
  key.userData.dir = new THREE.Vector3(-0.36, 0.86, 0.35).normalize();
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = 0.018;
  key.shadow.bias = -0.0001;
  key.shadow.camera.far = 900;
  scene.add(sky, hemi, key, key.target);
  const u=sky.material.uniforms;
  const moon=key.userData.dir.clone();
  const warmth=new THREE.Color(1,0.36,0.12), daylight=new THREE.Color(1,0.962,0.912);
  const blue=new THREE.Color(0.78,0.86,1);
  const fogDay=new THREE.Color(), fogRose=new THREE.Color(0.68,0.27,0.18);
  function update(seconds,rainCloud,wet,world,baseFog,seed=0) {
    const {state,clear,beam,fill,environment}=circuitSun(seconds,seed,rainCloud);
    const {x,y,z,day,dusk,cover,open}=state;
    u.solar.value.set(x,y,z);
    u.skyDay.value=day;
    u.twilight.value=dusk;
    u.skyTime.value=seconds%CYCLE_SECONDS*(Math.PI*2/CYCLE_SECONDS);
    u.cloudCover.value=cover;
    u.skyRotation.value=0.59961-Math.atan2(z,x)/(2*Math.PI);
    u.stormWeight.value=smooth(cover,0.025,0.74);
    u.photoWeight.value=u.cloudPhoto.value ? smooth(y,0.055,0.41)*0.88 : 0;
    moveClouds(state,u.skyTime.value,cover);
    const sun=key.userData.dir;
    sun.copy(moon).lerp(u.solar.value,smooth(y,-0.19,0.012)).normalize();
    sun.y=Math.max(0.035,sun.y);
    sun.normalize();
    key.color.copy(warmth).lerp(daylight,smooth(y,0.015,0.5)).lerp(blue,1-smooth(y,-0.18,-0.025));
    key.intensity=beam;
    pavementLight(key,state,seed,wet);
    hemi.color.setRGB(0.62+0.164*day-.24*open,0.762+0.089*day-.10*open,1.0-0.044*day+.19*open)
      .lerp(warmth,dusk*(0.38-0.17*cover));
    hemi.groundColor.setRGB(0.255,0.214+0.026*day,0.23-0.022*day);
    hemi.intensity=fill;
    fogDay.setRGB(0.56-0.22*cover,0.69-0.275*cover,0.84-0.325*cover);
    world.fog.color.copy(fogColor).lerp(fogDay,day).lerp(fogRose,dusk*(0.69-0.36*cover));
    const haze=Math.hypot(baseFog*(0.54+1.40*rainCloud),0.0037*rainCloud);
    world.fog.density=THREE.MathUtils.lerp(0.0038+0.003*wet,haze,day);
    // Reserve highlight range for white boards, helmets and cloud edges.
    renderer.toneMappingExposure=0.94+day*(0.211-0.12*rainCloud)-0.185*clear-.097*open;
    reflections.update(state,cover);
    world.environmentIntensity=environment;
    return state;
  }
  return { sky, hemi, key, update };
}

const floodShader = {
  uniforms:{ power:{value:1} },
  vertexShader: `
    varying vec2 p;
    varying float gain;
    void main() {
      vec4 center = modelViewMatrix * instanceMatrix[3];
      float distanceToLamp = length(center.xyz);
      vec3 axis = normalize(mat3(modelViewMatrix) * instanceMatrix[2].xyz);
      float facing = dot(axis, normalize(-center.xyz));
      gain = (0.20 + 0.80 * smoothstep(-0.15,0.85,facing)) * exp(-0.000032*distanceToLamp*distanceToLamp);
      p = position.xy;
      center.xy += p * (6.0 + distanceToLamp * 0.032);
      gl_Position = projectionMatrix * center;
    }`,
  fragmentShader: `
    varying vec2 p;
    varying float gain;
    uniform float power;
    void main() {
      float r = length(p);
      float air = 0.32 * exp(-5.0*r) + 0.62 * exp(-40.0*r*r);
      float streak = exp(-abs(p.y)*140.0 - abs(p.x)*3.5);
      gl_FragColor = vec4(vec3(0.92,0.95,1.0) * gain * power * (air+0.18*streak) * (1.0-smoothstep(0.6,1.0,r)),1.0);
    }`,
  transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
};

function buildMasts(scene, track, offset, clearOf) {
  const positions = [];
  let next = 0, side = 1;
  for (let i = 0; i < track.centerline.length; i++) {
    if (track.s[i] < next) continue;
    const [x, y] = offset(track.centerline, i, side * (track.wall + 1.5));
    if (clearOf(x, y, track.wall - 1)) {
      // Taller poles on the main straight, with consistent heights by sector.
      const height=track.s[i]<300 ? 16.75 : 14.25+1.35*Math.sin(track.s[i]*0.013);
      positions.push({ pos: new THREE.Vector3(x, height, -y), yaw: track.heading[i] + (side < 0 ? Math.PI : 0) });
    }
    side *= -1;
    next += 24;
  }
  const count = positions.length;
  if (!count) return { positions };
  const metal = new THREE.MeshStandardMaterial({ color: 0x53606d, roughness: 0.48, metalness: 0.55 });
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.095, 0.23, 14.5, 8), metal, count);
  const bank = new THREE.InstancedMesh(new THREE.BoxGeometry(4.45, 1.26, 0.24), metal, count);
  // Ribbed heat sinks, mounting rail and the two angled support arms.
  const frame=new THREE.InstancedMesh(new THREE.BoxGeometry(),metal,count*9);
  const bulbs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.66, 0.49, 0.09),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(28, 27, 25) }), count * 12);
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(2,2), new THREE.ShaderMaterial(floodShader), count);
  glow.renderOrder = 6;
  glow.userData.noAO = true;
  const base = new THREE.Matrix4(), m = new THREE.Matrix4();
  positions.forEach(({ pos, yaw }, i) => {
    pole.setMatrixAt(i, m.makeScale(1,pos.y/14.5,1).setPosition(pos.x,pos.y/2,pos.z));
    base.makeRotationY(yaw).multiply(m.makeRotationX(0.56)).setPosition(pos);
    bank.setMatrixAt(i, base);
    frame.setMatrixAt(9*i,m.makeScale(4.1,0.13,0.13).setPosition(0,-0.05,-0.27).premultiply(base));
    for(let j=0;j<6;j++){
      frame.setMatrixAt(9*i+j+1,m.makeScale(0.52,1.09,0.13).setPosition((j-2.5)*0.72,0,-0.18).premultiply(base));
    }
    for(const s of [-1,1]){
      m.makeRotationZ(-s*0.92).scale(new THREE.Vector3(0.09,1.98,0.09)).setPosition(s*0.81,-0.62,-0.23);
      frame.setMatrixAt(9*i+(s<0?7:8),m.premultiply(base));
    }
    glow.setMatrixAt(i, m.makeTranslation(0,0,0.25).premultiply(base));
    for (let j = 0; j < 12; j++) {
      bulbs.setMatrixAt(12*i+j, m.makeTranslation((j%6-2.5)*0.72, j<6 ? 0.29 : -0.29, 0.16).premultiply(base));
    }
  });
  scene.add(pole, bank, frame, bulbs, glow);
  return { positions, bulbs, glow };
}

// Archive frames include ERS power but no discrete warning switch.
// Use high-speed harvesting under power as the dry derating cue. Run
// both flash and wet-road reflection on the presentation clock.
export function rearWarning(car,wet,clock,phase=0) {
  const derating=car.ers< -25 && car.v>42 && car.thr>.72 && !(car.brk>.05);
  if((wet<=.1 && !derating) || car.st==="boxed")return false;
  return Math.cos(2*Math.PI*(clock*2+phase))>0;
}

// Integrate the narrow reflected lamp over a wider footprint along the
// line of sight. Rough aggregate breaks the streak into separate glints.
function wetLights(reflection) {
  if (reflection.uniforms.rearLamps) return reflection.uniforms.rearLamps.value;
  const lamps = Array.from({length: 4}, () => new THREE.Vector4(0,0,0,0));
  reflection.uniforms.rearLamps = { value: lamps };
  reflection.defs += "uniform vec4 rearLamps[4];\n";
  // The planar image contains the actual lamp banks. A rough wet road
  // spreads peak radiance along the view axis more than across it.
  reflection.post += `
    if (roadStrength > 0.0) {
      vec2 toEye = cameraPosition.xz - wp;
      float range = max(0.01, length(toEye));
      vec2 along = toEye / range;
      float grazing = (cameraPosition.y-vWP.y) / range;
      float scatter = vn(wp * 8.0) * 0.58 + vn(wp * 27.0) * 0.42;
      vec4 lightClip = roadVP * vec4(vWP,1.0);
      vec2 lightUv = lightClip.xy/lightClip.w*0.5+0.5;
      vec3 sheen = vec3(0.0);
      float jitter = (scatter-0.5)*0.016;
      for (int j=-2; j<=2; j++) {
        vec2 sampleUv = lightUv+vec2(0.22*jitter,0.014*float(j)+jitter);
        vec3 light = textureLod(roadImage,sampleUv,mix(2.8,1.35,puddle)).rgb;
        float y=dot(light,vec3(0.2126,0.7152,0.0722));
        // Isolate the lamp radiance so overcast sky cannot light a streak.
        float excess=max(0.0,y-1.35)/((1.0+0.24*y)*max(y,0.001));
        sheen += light*excess*(1.0-0.24*abs(float(j)));
      }
      reflectedLight.indirectSpecular += sheen * 0.052 * (0.32+scatter) * uWetA * roadStrength
        * smoothstep(0.0,0.08,min(lightUv.y,1.0-lightUv.y));
      float glow = 0.0;
      for (int i=0; i<4; i++) {
        vec2 delta = wp - rearLamps[i].xy;
        float forward = dot(delta,along);
        float crossTrack = dot(delta,vec2(-along.y,along.x));
        float width = mix(0.113,0.06,puddle) + mix(0.074,0.038,puddle)*max(0.0,forward);
        float spread = (0.345 - forward * grazing) / (0.14 + 0.075 * max(0.0,forward));
        float transverse = (crossTrack + (scatter-0.5)*width) / width;
        float lobe = 1.0 + transverse*transverse + spread*spread;
        glow += rearLamps[i].w * smoothstep(0.0,0.4,forward) / (lobe*lobe*(1.0+0.056*forward*forward));
      }
      reflectedLight.indirectSpecular += vec3(4.3,0.035,0.008) * glow * uWetA * roadStrength
        * mix(0.18,0.93,puddle) * (0.06+2.5*scatter*scatter);
    }`;
  return lamps;
}

// World-space position and the horizontal axis of each nearby light bank.
// Both live and mirrored cameras use the same moving set of sources.
export const panelLights = {
  bankCenter: {value:Array.from({length:8},()=>new THREE.Vector4())},
  bankAxis: {value:Array.from({length:8},()=>new THREE.Vector2())},
};

export function circuit(scene, track, offset, clearOf, reflection, motion) {
  const {positions:banks, bulbs, glow} = buildMasts(scene, track, offset, clearOf);
  for (const {pos} of banks) pos.y+=altitude(pos.x,pos.z);
  const lights = Array.from({length: 4}, () => new THREE.PointLight(0xfff7ed, 0, 66, 2));
  scene.add(...lights);
  const lamps = reflection ? wetLights(reflection) : [];
  const head = new THREE.Vector3();
  return {
    lights, banks,
    update(camera, target, cars, wet, fog, power, subject) {
      if (glow) {
        glow.visible=power>0.001;
        glow.material.uniforms.power.value=power;
        bulbs.material.color.setRGB(0.36+27.64*power,0.38+26.62*power,0.40+24.6*power);
      }
      // Keep the set of light uniforms stable through dawn and dusk.
      fog.density=Math.min(fog.density,1.35/Math.max(1,camera.position.distanceTo(target)));
      if (power<=0.001) {
        for(const center of panelLights.bankCenter.value) center.w=0;
        for(const light of lights) light.intensity=0;
      } else {
        // The fifth-nearest distance is a moving cutoff. A lamp leaving the
        // budget fades to zero before the next one takes its slot.
        for (const b of banks) b.d = b.pos.distanceTo(target);
        banks.sort((a,b) => a.d - b.d);
        const reach = Math.min(114,banks[8]?.d ?? 114);
        for (const [i,center] of panelLights.bankCenter.value.entries()) {
          const b = banks[i];
          if (!b) { center.w=0; continue; }
          center.set(b.pos.x,b.pos.y,b.pos.z,power*(1-smooth(b.d,reach-22,reach)));
          panelLights.bankAxis.value[i].set(Math.cos(b.yaw),-Math.sin(b.yaw));
        }
        const limit = Math.min(65, banks[lights.length]?.d ?? 65);
        for (const [i, light] of lights.entries()) {
          const b = banks[i];
          if (b) {
            light.position.copy(b.pos);
            light.updateMatrix();   // circuit transforms are frozen after construction
          }
          light.intensity = b ? 1450 * power * (1 - smooth(b.d, limit - 12, limit)) : 0;
        }
      }
      const field = cars.map(c => ({ c, d: (c.x-target.x)**2 + (c.y+target.z)**2 }))
        .sort((a,b) => a.d-b.d);
      motion.update(field,subject,camera);
      // Rain jets and lamps have a shorter reach than a telephoto lens.
      const nearby=field.filter(o=>o.d<85**2);

      lamps.forEach((lamp,i) => {
        if (!nearby[i]?.c.warning) { lamp.w = 0; return; }
        const { c, d } = nearby[i], dx = Math.cos(c.h), dz = -Math.sin(c.h);
        head.set(c.x-2.96*dx,(c.altitude||0)+0.345,-c.y-2.96*dz);
        const facing = ((head.x-camera.position.x)*dx + (head.z-camera.position.z)*dz) / Math.max(0.1, head.distanceTo(camera.position));
        lamp.set(head.x, head.z, 0, smooth(facing,0.02,0.58) * (1-smooth(d,50**2,85**2)));
      });
      return nearby;
    },
  };
}

// Outside the last shadow frustum, follow a ray towards the sun through
// the grove. Only the direct beam moves. Roots also occlude skylight.
const shadeTurf=`
  #ifdef PITWALL_WORK_LINE
    vec2 shrubUv=(receiverPoint.xz-treeSpace.xy)*treeSpace.zw;
    float litter=texture2D(treeCover,shrubUv).r;
    reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.38,.29,.28),litter);
    reflectedLight.indirectSpecular*=1.-.71*litter;
    #if NUM_DIR_LIGHTS > 0
      float gap=1.;
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 1
        gap=edgeBlend(vDirectionalShadowCoord[1]);
      #elif defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        gap=edgeBlend(vDirectionalShadowCoord[0]);
      #endif
      vec3 lightDir=directionalLights[0].direction*mat3(viewMatrix);
      gap*=smoothstep(.05,.29,lightDir.y);
      vec2 beam=lightDir.xz*treeSpace.zw/max(.14,lightDir.y);
      vec2 sx=dFdx(shrubUv),sy=dFdy(shrubUv);
      float forest=0.;
      if(gap>0.) {
        float shortTree=textureGrad(treeCover,shrubUv+3.4*beam,sx,sy).g;
        float midTree=textureGrad(treeCover,shrubUv+7.*beam,sx,sy).b;
        float tallTree=textureGrad(treeCover,shrubUv+12.5*beam,sx,sy).a;
        forest=gap*(1.-(1.-shortTree)*(1.-midTree)*(1.-tallTree));
      }
      float sunlit=(1.-.32*litter)*(1.-.89*forest);
      reflectedLight.directDiffuse*=sunlit;
      reflectedLight.directSpecular*=sunlit;
    #endif
  #endif
`;

// Road layers use polygon offset. At shallow angles the resulting depth
// can put a visible strip of asphalt inside the car's motion envelope.
// Use spare HDR alpha for how much of the sun reaches the asphalt (29–32).
// Leave space between a fully covered patch of turf (26) and a resolved
// 3/4 road pixel (24.25). Both exceed the movingSurface threshold.
const turfTag = "26.0";
export function markTrack(material, turf = false) {
  const compile=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+(turf ? "-turf-motion" : "-road-motion");
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    if(!turf)shader.fragmentShader="#define PW_ASPHALT\nfloat sunOnRoad=1.;\n"+shader.fragmentShader;
    else shader.fragmentShader="uniform vec4 treeSpace; uniform sampler2D treeCover;\n"+shader.fragmentShader
      .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n"+shadeTurf);
    shader.fragmentShader=shader.fragmentShader.replace("#include <opaque_fragment>",
      `#include <opaque_fragment>\ngl_FragColor.a=${turf ? turfTag : "32.0-3.*(1.-sunOnRoad)"};`);
  };
  return material;
}

// Recover rigid-body motion at the visible surface from depth and the two
// poses. The tight NOVA envelopes save a second geometry/velocity pass.
// Locate the steering column and the four upright assemblies in the
// followed car's local frame. Their travel differs from the sprung body.
export function motion(mobile = false) {
  // The four closest contact patches are independent of the field of
  // motion. A fifth car moving with the pack must not smear like the road.
  const capacity=32;
  const frustum=new THREE.Frustum(), vp=new THREE.Matrix4(), bounds=new THREE.Sphere();
  const poses = () => Array.from({ length: capacity }, () => new THREE.Vector4());
  const current = poses(), previous = poses();
  const uniforms = { carNow: { value: current }, carThen: { value: previous }, heat: {value:new THREE.Vector2()} };
  const lastBody=new THREE.Matrix4();
  const matrices=()=>Array.from({length:5},()=>new THREE.Matrix4());
  const lastPart=matrices();
  let previousRig=null;
  uniforms.partLocal={value:matrices()};
  uniforms.partDelta={value:matrices()};
  uniforms.trackParts={value:false};
  const footprints=[];
  uniforms.activeCars={value:0};
  uniforms.groundFrame={value:current.slice(0,4).map(()=>new THREE.Matrix4())};
  const centre=new THREE.Vector3(),axle=new THREE.Vector3();
  const sunLocal=new THREE.Vector3();
  if(!mobile)uniforms.castRay={value:current.slice(0,4).map(()=>new THREE.Vector4())};
  uniforms.tyrePose={value:Array.from({length:16},()=>new THREE.Vector4(0,0,0,-1))};
  uniforms.footprintMap={value:null};
  uniforms.footprintOpacity={value:new THREE.Vector4(0,0,0,0)};
  let tracked=false;
  uniforms.bodyDelta={value:new THREE.Matrix4()};
  uniforms.trackBody={value:false};
  uniforms.openingPan={value:new THREE.Vector2()};
  const ids = new Array(current.length);
  const old = poses();
  const slots = new Array(current.length), outside=new Array(current.length);
  return {
    uniforms, shutter:mobile ? shutter : "#define PW_CAST_SHADOW\n"+shutter, maxTaps:mobile ? 14 : 32,
    glsl: reliefGLSL+`
      uniform mat4 groundFrame[4];
      uniform vec4 tyrePose[16];
      uniform sampler2D footprintMap;
      uniform vec4 footprintOpacity;
      float contactAtPatch(int i, vec3 p) {
        vec2 uv=vec2(0.5)+vec2((p.x+0.25)/6.4,-p.z/2.9);
        if(any(greaterThan(abs(uv-0.5),vec2(0.5))))return 0.;
        // Reproject just the tyre portion of the baked visibility map.
        // The floor, wings and body stay in the unsteered car frame.
        bool front=p.x>0.;
        vec4 patchPose=tyrePose[4*i+(front ? 0 : 2)+(p.z>0. ? 1 : 0)];
        vec2 delta=p.xz-patchPose.xy;
        float contact=0.;
        if(patchPose.w>=0. && dot(delta,delta)<.51) {
          vec2 side=vec2(patchPose.z,sqrt(max(0.,1.-patchPose.z*patchPose.z)));
          vec2 local=vec2(dot(delta,side.yx*vec2(1.,-1.)),dot(delta,side));
          vec2 rest=vec2(front ? 1.55 : -2.05,sign(p.z)*(front ? .80 : .78));
          float fade=1.-smoothstep(.38,.67,length(delta));
          uv+=fade*(rest+local-p.xz)/vec2(6.4,-2.9);
          // Same radial compression and lateral bulge as the rubber
          // in wear.js. The chord grows as more tread meets the road.
          float load=clamp(patchPose.w-1.,0.,1.);
          float deflection=.006+.011*load;
          float halfChord=sqrt(deflection*(.72-deflection));
          float halfTread=(front ? .153 : .203)*(1.026+.044*load);
          vec2 edge=max(vec2(0.),abs(local)-vec2(halfChord,halfTread-.067));
          contact=1.-smoothstep(.025,.335,length(edge));
        }
        float coverage=textureLod(footprintMap,uv,0.0).a;
        if(contact>0.) {
          float seated=smoothstep(0.,1.,patchPose.w);
          coverage=mix(coverage,min(coverage,.57),contact*(1.-seated));
          coverage=max(coverage,contact*seated);
        }
        coverage*=1.0-smoothstep(0.052,0.18,abs(p.y));
        return footprintOpacity[i]*coverage;
      }
      uniform int activeCars;
      uniform vec4 carNow[${capacity}], carThen[${capacity}];
      uniform mat4 bodyDelta;
      uniform bool trackBody;
      uniform bool trackParts;
      uniform mat4 partLocal[5], partDelta[5];
      // Four MSAA samples can resolve to 8.75 or 16.5 at the edge of
      // a car against tagged tarmac. Still require a chassis depth hit.
      bool movingSurface(float alpha) { return alpha < 18.0; }
      // Leave the road in the camera frame, even under the front wing.
      // The lens can then reject foreground hits during a panning shot.
      bool vehiclePixel = false;
      vec4 priorSurface(vec4 world, bool canMove) {
        if (!canMove || world.y < 0.026 || world.y > 12.0) return world;
        for (int i = 0; i < activeCars; i++) {
          vec4 a = carNow[i];
          vec2 p = world.xz - a.xy;
          if(dot(p,p)>11.25)continue;
          vec2 local = vec2(dot(p,a.zw), dot(p,vec2(-a.w,a.z)));
          if (abs(local.x + 0.13) < 3.04 && abs(local.y) < 1.025) {
            float localHeight=world.y-altitude(world.xz);
            if(localHeight<0.026 || localHeight>1.36) return world;
            vehiclePixel = true;
            if (i==0 && trackBody) {
              if (trackParts) {
                // Test the actual turned wheel in its own frame. An
                // axis-aligned box would take part of the wishbone with it.
                if (abs(local.y)>0.41 && localHeight<0.82) {
                  int part=(local.x>0.0 ? 0 : 2)+(local.y>0.0 ? 1 : 0);
                  vec3 hub=(partLocal[part]*world).xyz;
                  if (abs(hub.z)<(part<2 ? 0.161 : 0.211) && dot(hub.xy,hub.xy)<0.139)
                    return partDelta[part]*world;
                } else if (abs(local.y)<0.25 && abs(local.x-0.41)<0.21) {
                  vec3 column=(partLocal[4]*world).xyz;
                  if (all(lessThan(abs(column),vec3(0.115,0.139,0.185))))
                    return partDelta[4]*world;
                }
              }
              return bodyDelta*world;
            }
            vec4 b=carThen[i];
            world.xz = b.xy + b.zw*local.x + vec2(-b.w,b.z)*local.y;
            world.y=localHeight+altitude(world.xz);
            break;
          }
        }
        return world;
      }`,
    // The foremost slot belongs to the subject. Its sprung frame includes
    // roll, banking and heave, which a horizontal velocity cannot cancel.
    follow(body,cut,rig) {
      uniforms.trackBody.value=!!body && tracked && !cut &&
        Math.hypot(body.elements[12]-lastBody.elements[12],body.elements[14]-lastBody.elements[14])<15;
      if (uniforms.trackBody.value) uniforms.bodyDelta.value.copy(body).invert().premultiply(lastBody);
      if (body) lastBody.copy(body);
      tracked=!!body;
      const active=rig?.lod<2 && rig.sw && rig.wheels?.length===4 ? rig : null;
      uniforms.trackParts.value=!!active && active===previousRig && uniforms.trackBody.value;
      previousRig=active;
      if (!active) return;
      // Spin is already integrated over the camera exposure by the
      // tyre and rim shaders. Track the axle centre without its phase.
      for (let i=0;i<5;i++) {
        const inverse=uniforms.partLocal.value[i], prev=lastPart[i];
        if (i===4) inverse.copy(active.sw.matrixWorld).invert();
        else {
          const w=active.wheels[i], p=w.spin.position;
          inverse.makeTranslation(-p.x,-p.y,-p.z).multiply(uniforms.partDelta.value[i].copy(w.steer.matrixWorld).invert());
        }
        uniforms.partDelta.value[i].multiplyMatrices(prev,inverse);
        prev.copy(inverse).invert();
      }
    },
    // Project the same patch for the four closest subjects. A flat mesh
    // can disappear inside a raised kerb or move away from a rival
    // during a fast pan. All rigs share one contact texture.
    projectFootprints(models,sun) {
      const alpha=uniforms.footprintOpacity.value;
      alpha.set(0,0,0,0);
      for(let i=0;i<Math.min(4,uniforms.activeCars.value);i++) {
        const m=models.get(ids[i]);
        if(!m?.shadow?.visible || !m.g.visible || !(m.lod<2))continue;
        m.g.updateWorldMatrix(true,false);
        const local=uniforms.groundFrame.value[i].copy(m.g.matrixWorld).invert();
        if(!mobile) {
          // Sweep the chassis bounds up toward the light. On a bank
          // use the wheel plane, not the circuit's horizontal datum.
          if(sun)sunLocal.copy(sun).transformDirection(local);
          else sunLocal.set(0,1,0);
          const scale=1.16/Math.max(.22,sunLocal.y);
          const dx=scale*sunLocal.x, dz=scale*sunLocal.z, length=Math.hypot(dx,dz);
          uniforms.castRay.value[i].set(dx,dz,1/Math.max(.001,length),(4+length)**2);
        }
        for(let j=0;j<4;j++) {
          const point=uniforms.tyrePose.value[4*i+j], w=m.wheels?.[j];
          if(!w?.spin || !w.steer) { point.set(0,0,0,-1); continue; }
          // Project the lowest point of the cambered tyre onto the
          // same contact plane used to compress its rotating tread.
          axle.set(0,0,1).applyQuaternion(w.steer.quaternion);
          centre.copy(w.spin.position).applyQuaternion(w.steer.quaternion).add(w.steer.position);
          centre.addScaledVector(axle,.36*axle.y);
          // Above 1 the last component carries the tyre load. Below
          // that, release the contact shadow as the wheel lifts clear.
          const lift=Math.max(0,(w.lift??0)-(w.height??0));
          const seated=Math.max(0,1-lift/.044);
          const load=(w.load??0)*Math.max(0,1-lift/.011);
          point.set(centre.x,centre.z,axle.x,seated+load);
        }
        uniforms.footprintMap.value=m.shadow.material.map;
        alpha.setComponent(i,m.shadow.material.opacity);
        footprints.push(m.shadow);
        m.shadow.visible=false;
      }
    },
    restoreFootprints() {
      for(const mesh of footprints)mesh.visible=true;
      footprints.length=0;
      uniforms.footprintOpacity.value.set(0,0,0,0);
    },
    update(field,subject,camera) {
      // Cull once per frame on the CPU. Keep the preceding transforms
      // for cars just outside the frame so they have velocity on entry.
      // The camera vehicle retains slot zero, including on a forward
      // onboard where its centre is behind the lens.
      let n=0,hidden=0;
      if(camera) {
        camera.updateMatrixWorld();
        frustum.setFromProjectionMatrix(vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
        bounds.radius=3.65;
      }
      if(subject)slots[n++]=subject;
      for(const {c} of field) {
        if(n===slots.length)break;
        if(c.id===subject?.id)continue;
        if(camera) {
          bounds.center.set(c.x,(c.altitude??altitude(c.x,-c.y))+.59,-c.y);
          if(!frustum.intersectsSphere(bounds)) {
            if(hidden<capacity)outside[hidden++]=c;
            continue;
          }
        }
        slots[n++]=c;
      }
      uniforms.activeCars.value=n;
      for(let i=0;i<hidden && n<capacity;i++)slots[n++]=outside[i];
      for(let i=0;i<current.length;i++) old[i].copy(current[i]);
      for (let i=0; i<current.length; i++) {
        if(i>=n) { current[i].set(1e6,1e6,1,0); continue; }
        const c=slots[i];
        const pose = current[i].set(c.x,-c.y,Math.cos(c.h),-Math.sin(c.h));
        const prior=old[ids.indexOf(c.id)];
        previous[i].copy(prior && ((prior.x-pose.x)**2 + (prior.y-pose.y)**2) < 225 ? prior : pose);
      }
      for(let i=0;i<ids.length;i++) ids[i]=i<n ? slots[i].id : null;
    },
  };
}

// Integrate each stratum of the exposure once, with interleaved noise to
// break up regularly spaced copies of the catch fence. On a fixed tripod
// every background depth sweeps through the same angle. Rejecting the
// foreground there would keep each tree, spectator and railing razor sharp.
const shutter = `
  uniform sampler2D groundScene,airborne;
  uniform vec3 groundEye;
  float movingShadow=-1.;
  float shadowWeight=0.;
  #ifdef PW_CAST_SHADOW
    uniform vec4 castRay[4];
    // A cast shadow can travel well beyond the small contact print.
    // Clip to the three pairs of opposing edges of the chassis box
    // projected along the sun. The map still supplies the silhouette.
    float projectedExtent(vec2 p,vec4 ray) {
      vec2 halfSpan=vec2(3.08,1.04);
      vec2 offset=p+.5*ray.xy;
      vec2 edge=abs(offset)-.5*abs(ray.xy)-halfSpan;
      vec2 n=ray.yx*vec2(-1.,1.)*ray.z;
      float side=abs(dot(offset,n))-dot(halfSpan,abs(n));
      return 1.-smoothstep(.14,.56,max(max(edge.x,edge.y),side));
    }
  #endif
  float groundTransmission(vec3 world, bool car) {
    if(car)return 1.0;
    float alpha=0.0;
    for(int i=0;i<4;i++) {
      vec2 delta=world.xz-carNow[i].xy;
      float radius2=16.;
      #ifdef PW_CAST_SHADOW
        if(tripod)radius2=castRay[i].w;
      #endif
      if(footprintOpacity[i]<=0.0 || dot(delta,delta)>radius2)continue;
      vec3 p=(groundFrame[i]*vec4(world,1.0)).xyz;
      if(abs(p.y)>.37)continue;
      // The grass ranges from roots below the tyre to blades above it.
      // Intersect the viewing ray with the local tyre plane, limiting
      // the correction near the horizon. Keep kerb and gravel profiles.
      ivec2 size=textureSize(groundScene,0);
      ivec2 pixel=clamp(ivec2((vUv-offsets.xy)*vec2(size)),ivec2(0),size-1);
      float tag=texelFetch(groundScene,pixel,0).a;
      #ifdef PW_CAST_SHADOW
      if(tripod && tag>=28.9 && shadowWeight<.999) {
        vec4 beam=castRay[i];
        float support=projectedExtent(p.xz,beam);
        if(support>shadowWeight) {
          // A stationary car, e.g. one pulled off with damage, casts a
          // stationary shadow. Compare the screen motion of its footprint
          // with the motion of the road, fading out towards the perimeter.
          vec4 now=carNow[i], then=carThen[i];
          vec2 at=vec2(dot(delta,now.zw),dot(delta,vec2(-now.w,now.z)));
          // Rotate the point on the car, keeping the sun in world space.
          vec2 offset=beam.xy*clamp(-dot(at,beam.xy)*beam.z*beam.z,0.,1.);
          vec2 prev=then.xy+at.x*then.zw+at.y*vec2(-then.w,then.z);
          vec2 turn=then.zw-now.zw;
          prev+=offset.x*turn+offset.y*vec2(-turn.y,turn.x);
          vec4 lane=prevVP*vec4(world,1.);
          vec4 body=lane+prevVP*vec4(prev.x-world.x,0.,prev.y-world.z,0.);
          vec2 screen=vUv-offsets.zw-.5;
          float roadSpeed=length((screen-.5*lane.xy/lane.w)*vec2(size));
          float pace=length((screen-.5*body.xy/body.w)*vec2(size));
          shadowWeight=max(shadowWeight,support*(1.-smoothstep(.12,.73,pace/max(.01,roadSpeed))));
          // Reading between a post and the road interpolates unrelated
          // material identifiers into the range reserved for penumbrae.
          movingShadow=clamp((tag-29.)/3.,0.,1.);
        }
      }
      #endif
      if(abs(tag-${turfTag})<1.25 || (tag>1.01 && tag<24.9)) {
        vec3 ray=mat3(groundFrame[i])*(world-groundEye);
        p.xz+=ray.xz*p.y/max(.001,max(.025*length(ray),-ray.y));
        if(tag<24.9)p.y=0.;
      }
      alpha=max(alpha,contactAtPatch(i,p));
    }
    return 1.0-alpha;
  }
  // Contact shadows affect incident light below the car. The front
  // part of the dust or spray cloud scatters light above that shadow.
  vec3 shadowSurface(vec3 light,float shade) {
    if(shade>=1.)return light;
    vec3 fog=texture2D(airborne,vUv-offsets.xy).rgb;
    return light-(1.-shade)*max(light-fog,vec3(0.));
  }
  // Heat refraction grows with the path length close to hot tarmac.
  // Offset the exposure samples together, leaving temporal history stable.
  uniform vec2 heat, openingPan;
  vec2 refractTrack(float depth, vec3 world) {
    if(!tripod || heat.x<0.001 || depth<42.0) return vUv;
    world.y-=altitude(world.xz);
    if(abs(world.y)>5.0) return vUv;
    float strength=heat.x*smoothstep(62.0,198.0,depth)*(1.0-smoothstep(0.2,4.2,abs(world.y)));
    vec2 p=world.xz*vec2(4.7,5.3);
    float wave=sin(p.x+heat.y*5.0+sin(p.y+heat.y*2.8));
    wave+=0.53*sin(p.y*2.5-heat.y*8.2+world.y*6.7);
    return vUv+strength*vec2(0.000085*sin(p.y+heat.y*4.0),0.00035*wave);
  }
  vec4 lensTap(vec2 q,bool car,bool pan,float depth,out float coverage) {
    // Subpixel sampling keeps thin fences and kerbs continuous through
    // the exposure. At a depth discontinuity check for a car inside
    // the filter footprint. A mixed tree and sky sample is still a
    // valid exposure, even though its interpolated depth is unusual.
    vec4 tap = texture2D(tDiffuse,q);
    // Bilinear taps can straddle a body panel. Keep the exposed
    // fraction of the background in the pan. Restoring the sharp
    // centre sample here leaves a row of frozen text along a wing.
    coverage=1.;
    if((pan && abs(tap.a-depth)>.10*depth) || (car && tap.a>-.95*depth)) {
      ivec2 size=textureSize(tDiffuse,0);
      vec2 pixels=vec2(size);
      vec2 coord=clamp(q*pixels-.5,vec2(0.),pixels-1.);
      ivec2 base=min(ivec2(coord),size-ivec2(2));
      vec2 f=coord-vec2(base);
      vec4 a=texelFetch(tDiffuse,base,0);
      vec4 b=texelFetch(tDiffuse,base+ivec2(1,0),0);
      vec4 c=texelFetch(tDiffuse,base+ivec2(0,1),0);
      vec4 d=texelFetch(tDiffuse,base+ivec2(1),0);
      vec4 area=vec4(1.-f.x,f.x,1.-f.x,f.x)*vec4(1.-f.yy,f.yy);
      area*=step(vec4(0.),(car ? -1. : 1.)*vec4(a.a,b.a,c.a,d.a));
      coverage=dot(area,vec4(1.));
      if(coverage<.02)return tap;
      tap.rgb=(a.rgb*area.x+b.rgb*area.y+c.rgb*area.z+d.rgb*area.w)/coverage;
    } else if ((tap.a < 0.0) != car) coverage=0.;
    return tap;
  }
  vec3 expose(vec2 origin, vec3 center, bool car, float depth, vec2 velocity, vec2 disk) {
    ivec2 size = textureSize(tDiffuse, 0);
    vec2 pixels = vec2(size);
    float span = length(velocity * pixels);
    bool pan = tripod && !car && span > 1.5;
    float radius = disk.y * pixels.y;
    float taps = clamp(ceil(span * 0.91 + radius * 3.5), 6.0, float(MAX_EXPOSURE_TAPS));
    vec2 seed = gl_FragCoord.xy + fract(jitter * 7.0) * 17.0;
    float xi = fract(52.982 * fract(dot(seed, vec2(0.06711, 0.00584))));
    // Keep neighbouring rays on similar positions on the aperture.
    // Independent rotations on each pixel dither the edges of trees
    // and fence cables in a pan. Open the jitter only when undersampled.
    float spread = mix(0.16,1.0,smoothstep(1.0,2.5,span/taps));
    float phase = (xi-0.5)*spread*2.40;
    vec2 blade = vec2(cos(phase), sin(phase));
    vec3 inSun=vec3(0.);
    float sunny=0.;
    vec3 sum = center * 0.3;
    float weight = 0.3;
    for (int i = 0; i < MAX_EXPOSURE_TAPS; i++) {
      if (float(i) >= taps) break;
      float at = (float(i) + 0.5 + spread*(xi-0.5)) / taps;
      vec2 q = origin + velocity * (at - 0.5);
      // Decouple aperture position from shutter time. Rotate by the
      // golden angle, without calling sin/cos on every texture sample.
      float radial = mix(at,fract(0.5+float(i)*0.41421356),smoothstep(0.2,1.6,span));
      q += disk * blade * sqrt(radial);
      blade = mat2(-0.737369, 0.675490, -0.675490, -0.737369) * blade;
      float coverage;
      vec4 tap=lensTap(q,car,pan,depth,coverage);
      if(coverage<.02)continue;
      // Very bright lamp edges can resolve into a mostly-background
      // MSAA pixel. Do not sweep that residue into a red dotted trail.
      if(pan && tap.r>max(1.2,4.0*center.r) && tap.r>4.0*tap.g)continue;
      if (!tripod && abs(tap.a) < depth * 0.92 - 0.5) continue;
      // A panning head follows the car's cast shadow while the aggregate
      // passes through it. Accumulate the sunlit part of this exposure.
      if(pan && shadowWeight>.0) {
        ivec2 grid=textureSize(groundScene,0);
        ivec2 pixel=clamp(ivec2((q-offsets.xy)*vec2(grid)),ivec2(0),grid-1);
        float tag=texelFetch(groundScene,pixel,0).a;
        float sun=clamp((tag-29.)/3.,0.,1.);
        if(tag<28.8)sun=movingShadow;
        inSun+=tap.rgb*(sun*coverage);
        sunny+=sun*coverage;
      }
      sum += tap.rgb*coverage;
      weight += coverage;
    }
    vec3 integrated=sum/weight;
    if(pan && shadowWeight>.0) {
      // The shadow map already integrated the penumbra. Keep that
      // fractional coverage on the car while the road streams past.
      vec3 lit=(inSun+.3*center)/(.3+sunny);
      vec3 shade=(sum-inSun)/max(.3,weight-sunny);
      integrated=mix(integrated,mix(shade,lit,movingShadow),shadowWeight);
    }
    return integrated;
  }`;

// Map the existing event weights to rigs a TV crew can actually operate.
// Keep game cameras available to a viewer who explicitly selects them.
export function directorShot(shot) {
  if (shot === "wheel") return "rear";
  if (shot === "cockpit") return "tcam";
  return ["tv","heli","rear","tcam","pitcam","pitwide","pitfront"].includes(shot) ? shot : "tv";
}

// A low long lens on straights, higher cameras at bends. Test the sightline
// against actual wall segments so a hairpin never selects the other straight.
export function trackside(track, offset, runs, clearOf, {structures=[], banks=[], obstacles=[],stands=[]}={}) {
  const cameras = [], platforms=new Map();
  // Survey sightlines from the lowest usable head at each station. The
  // Director can also use a mast just behind it. Keeping the mast
  // fixed for the entire pan avoids a floating, car-relative camera.
  const heights=[1.48,10.8,1.27,8.1,11.6,1.63,9.55,6.8,1.23,10.2,5.2];
  const reaches=[82,104,0,66,87,78,55,0,98,71,114];
  let next = 0;
  for (let i = 0; i < track.s.length; i++) {
    if (track.s[i] < next) continue;
    const bend = Math.abs(track.curvature[i]) > 0.004;
    const side = track.curvature[i] > 0 ? -1 : 1;
    // Remote head on the barrier cap or raised operator platform behind
    // the catch fence. The remote sits just in front of the mesh.
    const high = bend && cameras.length%3 === 1;
    const [x,y] = offset(track.centerline,i,side*(track.wall+(high ? 2.8 : -0.35)));
    const h = high ? 7.6 : [1.26,1.56,1.85][cameras.length%3];
    const ground=altitude(x,-y), base=new THREE.Vector3(x,h+ground,-y);
    const height=Math.max(h,heights[cameras.length%heights.length]);
    // Set the longer lenses back on the service verge. Keep space for
    // the pit lane, spectator banks and bridge. A low head stays inside
    // the fence, and a blocked platform drops back to its wall camera.
    const setback=height>=7.5 ? Math.min(16,height+2) : 0;
    const mast=new THREE.Vector3(x,ground+height,-y);
    if(setback && clearOf) {
      const [mx,my]=offset(track.centerline,i,side*(track.wall+setback));
      if(clearOf(mx,my,8))mast.set(mx,height+altitude(mx,-my),-my);
    }
    const [rx,ry]=offset(track.centerline,i,side*(track.wall-0.86));
    const remote=new THREE.Vector3(rx,altitude(rx,-ry)+1.48,-ry);
    // A fixed outside long lens can see a side-on pass for much longer
    // than a camera on the barrier. Site it beyond the service road
    // towards corner exit. Keep a low head at some stations for variety.
    const reach=reaches[cameras.length%reaches.length];
    const towers=[];
    if(reach && clearOf && track.heading) {
      // A reverse angle from the opposite bank is useful when the
      // outside is masked by trees. Survey both before the race.
      const bearing=track.heading[i];
      const addTower=(lateral,along)=>{
        const [tx,ty]=offset(track.centerline,i,side*lateral);
        const u=tx+along*Math.cos(bearing), v=ty+along*Math.sin(bearing);
        if(clearOf(u,v,9))towers.push(new THREE.Vector3(
          u,altitude(u,-v)+Math.abs(lateral)*0.242+2.4,-v));
      };
      addTower(reach,bend ? 6 : 16);
      addTower(-Math.max(45,reach*0.78),bend ? -12 : -24);
    }
    // Face the outside terrace where the inside wall offers a clear
    // crossing shot. Both wall heads are fixed at this track section.
    const [ix,iy]=offset(track.centerline,i,-side*(track.wall-0.45));
    const gallery=stands.some(b=>Math.hypot(b.x-x,b.y-y)<85 &&
        (b.x-x)*(x-ix)+(b.y-y)*(y-iy)>0);
    const inside=gallery && cameras.length%2===1 ? new THREE.Vector3(ix,altitude(ix,-iy)+1.55,-iy) : null;
    // Equip the station with fixed remotes on the exit and a long
    // lens above the spectator bank. Survey both sides of the curve
    // once. The operator can then follow the car without moving a head.
    const approaches=[];
    if(track.spacing && track.heading) {
      const run=bend ? 62 : 94;
      for(const step of [run*0.38,run*0.67,run,run*1.42,run*1.86]) {
        const j=(i+Math.round(step/track.spacing))%track.s.length;
        for(const facing of [side,-side]) {
          const [u,v]=offset(track.centerline,j,facing*(track.wall-0.92));
          // Mount a head in a photo opening or on a short platform.
          // Look along the bend from inside the fence. High positions
          // retain a clear view of a pack over the first car.
          const lift=[2.32,1.49,6.3,3.24,1.73,8.1,3.78][(j+cameras.length)%7];
          approaches.push(new THREE.Vector3(u,altitude(u,-v)+lift,-v));
        }
      }
      if(clearOf) {
        // The plan and elevation are sampled at the same chainage, so
        // the long lens also works around a hairpin or over a hill.
        for(const along of [0,42,-36,88,-76]) {
          const j=(i+track.s.length+Math.round(along/track.spacing))%track.s.length;
          const reach=83+8*((j+cameras.length)%6);
          for(const facing of [side,-side]) {
            const [u,v]=offset(track.centerline,j,facing*reach);
            if(!clearOf(u,v,12))continue;
            const [cx,cy]=track.centerline[j];
            const lift=reach*(0.222+0.021*(j%4))+1.45;
            towers.push(new THREE.Vector3(u,Math.max(altitude(u,-v)+5,altitude(cx,-cy)+lift),-v));
          }
        }
      }
    }
    const field=inside ? 1.04 : [0.95,1.04,1.45,0.92,1.08,1.64,1.18][cameras.length%7];
    // A long lens above the service verge can see down the pit
    // straight when the low remotes look through the timing stands.
    const gantry=[];
    const lane=track.pit?.path;
    if(track.spacing && lane?.some(([u,v])=>(u-x)**2+(v-y)**2<240*240)) {
      const n=track.s.length;
      for(const step of [-120,-40,40,120]) {
        const j=(i+n+Math.round(step/track.spacing)%n)%n;
        for(const facing of [-1,1]) {
          const [u,v]=offset(track.centerline,j,facing*(track.wall+25.5));
          gantry.push(new THREE.Vector3(u,altitude(u,-v)+31,-v));
        }
      }
    }
    platforms.set(base,{i,mast,remote,gantry,towers,inside,field,approaches,press:cameras.length%5});
    cameras.push(base);
    next = track.s[i] + (bend ? 87 : 192);
  }
  // Reject complete sections of fence before doing segment intersections.
  // This matters on a pit straight where many candidate stations are hidden.
  const fences=[];
  for(const [wall,closed] of runs) {
    for(let first=closed ? 0 : 1;first<wall.length;first+=20) {
      const end=Math.min(first+20,wall.length);
      let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
      for(let i=first-1;i<end;i++) {
        const [x,y]=wall[i<0 ? wall.length-1 : i];
        xmin=Math.min(xmin,x); xmax=Math.max(xmax,x);
        ymin=Math.min(ymin,y); ymax=Math.max(ymax,y);
      }
      fences.push({wall,first,end,xmin,xmax,ymin,ymax});
    }
  }
  function blocked(p, car, footprint=false) {
    const dx=car.x-p.x,dy=car.y+p.z;
    // A long lens cannot see through a crest even when the wall is clear.
    const targetY=(car.altitude||0)+0.52;
    const steps=Math.ceil(Math.hypot(dx,dy)/10);
    for(let j=1;j<steps;j++) {
      const t=j/steps;
      if(p.y+(targetY-p.y)*t<altitude(p.x+dx*t,p.z-dy*t)+0.07) return true;
    }
    const x0=Math.min(p.x,car.x), x1=Math.max(p.x,car.x);
    const y0=Math.min(-p.z,car.y), y1=Math.max(-p.z,car.y);
    for(const block of fences) {
      if(x0>block.xmax || x1<block.xmin || y0>block.ymax || y1<block.ymin) continue;
      const {wall,first,end}=block;
      for (let i=first;i<end;i++) {
        const a=wall[i],b=wall[i ? i-1 : wall.length-1];
        const u=a[0]-p.x,v=a[1]+p.z,ex=b[0]-a[0],ey=b[1]-a[1];
        const det=dx*ey-dy*ex;
        if(Math.abs(det)<1e-6) continue;
        const s=(u*ey-v*ex)/det,t=(u*dy-v*dx)/det;
        if(s<=0 || s>=1 || t<0 || t>1)continue;
        const cap=4.34+altitude(p.x+dx*s,p.z-dy*s);
        if(!footprint) {
          if(p.y+(targetY-p.y)*s<cap-0.08)return true;
          continue;
        }
        // A clear sightline to the driver's helmet can still bisect
        // a tyre. Project the wing and wheel envelope onto the fence
        // normal and trace to its nearest point at road level.
        const c=Math.cos(car.h||0),sn=Math.sin(car.h||0);
        const width=3.08*Math.abs(c*ey-sn*ex)+1.04*Math.abs(c*ex+sn*ey);
        const near=1-width/Math.abs(det);
        if(s>=near || p.y+((car.altitude||0)-p.y)*s/near<cap+0.17)return true;
      }
    }
    return false;
  }
  // Fences alone miss overhead bridges and the lighting rig. Check the
  // actual deformed bridge meshes, lamp banks and their support poles
  // only for the selected pan.
  const sight=new THREE.Raycaster(), hit=[], point=new THREE.Vector3();
  // Cull whole groups before testing a lens against individual
  // trees. Each cell includes its crowns, even across a cell edge.
  const cells=[];
  const grid=new Map();
  for(let i=0;i<obstacles.length;i+=4) {
    const x=obstacles[i], z=-obstacles[i+1], r=obstacles[i+2]+1.1;
    const key=Math.floor(x/96)+","+Math.floor(z/96);
    let cell=grid.get(key);
    if(!cell) {
      cell={x0:Infinity,z0:Infinity,x1:-Infinity,z1:-Infinity,items:[]};
      cells.push(cell);
      grid.set(key,cell);
    }
    cell.x0=Math.min(cell.x0,x-r);
    cell.z0=Math.min(cell.z0,z-r);
    cell.x1=Math.max(cell.x1,x+r);
    cell.z1=Math.max(cell.z1,z+r);
    cell.items.push(i);
  }
  const bounds=new WeakMap();
  function crosses(a,b,half) {
    // Bridge meshes are stationary once the course is assembled.
    for(const o of structures) {
      let box=bounds.get(o);
      if(!box) {
        box=new THREE.Box3().setFromObject(o);
        bounds.set(o,box);
      }
      if(Math.min(a.x,b.x)-half<=box.max.x && Math.max(a.x,b.x)+half>=box.min.x &&
         Math.min(a.z,b.z)-half<=box.max.z && Math.max(a.z,b.z)+half>=box.min.z)return true;
    }
    return false;
  }
  function obstructed(from,pos,landscape,vx=0,vz=0) {
    point.copy(pos).y+=0.56;
    const ray=sight.ray;
    ray.origin.copy(from);
    ray.direction.subVectors(point,from);
    sight.far=ray.direction.length();
    ray.direction.normalize();
    hit.length=0;
    const rx=ray.direction.z,rz=-ray.direction.x;
    const half=landscape ? 3.03*Math.abs(rx*vx+rz*vz)+1.04*Math.abs(rx*vz-rz*vx) : 1.08;
    if(crosses(from,pos,half)) {
      if(sight.intersectObjects(structures,true,hit).length)return true;
      // A ray to the helmet can pass beside a bridge upright while
      // the same post covers a wing. Test the projected chassis too.
      if(landscape) {
        for(const l of [-1,1,-0.5,0.5]) {
          ray.direction.set(point.x-from.x+rx*half*l,point.y-from.y-0.26,point.z-from.z+rz*half*l);
          sight.far=ray.direction.length();
          ray.direction.normalize();
          if(sight.intersectObjects(structures,true,hit).length)return true;
        }
        ray.direction.subVectors(point,from);
        sight.far=ray.direction.length();
        ray.direction.normalize();
      }
    }
    const x=point.x-from.x,z=point.z-from.z, inv=1/Math.max(1,x*x+z*z);
    for(const {pos:p} of banks) {
      if(ray.distanceSqToPoint(p)<6.25 && p.distanceToSquared(from)<sight.far*sight.far) return true;
      // A clear view of the road under a bank can still put the post
      // in front of the car. Expand from the pole radius at the lens
      // to the width of a front wing at the focal plane.
      const dx=p.x-from.x,dz=p.z-from.z;
      const t=(dx*x+dz*z)*inv;
      if(t<=0 || t>=1 || from.y+t*(point.y-from.y)>p.y)continue;
      if((dx-t*x)**2+(dz-t*z)**2<(0.26+half*t)**2)return true;
    }
    if(landscape) {
      // Trees, roofs and garages use the same envelopes as the local
      // reflection probe. Reject a grazing ray before the driver disappears.
      const x0=Math.min(from.x,pos.x), x1=Math.max(from.x,pos.x);
      const z0=Math.min(from.z,pos.z), z1=Math.max(from.z,pos.z);
      for(const cell of cells) {
        if(x1<cell.x0 || x0>cell.x1 || z1<cell.z0 || z0>cell.z1)continue;
        for(const i of cell.items) {
          const dx=obstacles[i]-from.x, dz=-obstacles[i+1]-from.z;
          const t=clamp((dx*x+dz*z)*inv,0,1);
          const r=obstacles[i+2]+1.1;
          if((dx-t*x)**2+(dz-t*z)**2>r*r)continue;
          if(from.y+t*(point.y-from.y)<obstacles[i+3]+1.4)return true;
        }
      }
    }
    return false;
  }
  // Forecast a few sightlines at a cut. Current heading alone aims
  // straight into the barrier at a hairpin. Use the local centreline,
  // retaining the actual lateral offset, with no lookahead telemetry.
  const path=Array.from({length:32},()=>({point:new THREE.Vector3()}));
  const interval=1.2/path.length, hold=Math.ceil(0.66/interval);
  const horizons=new Map();
  function survey(i,pos,car) {
    horizons.clear();
    const {spacing,centerline:line,heading}=track;
    const n=line.length, steps=Math.min(n,Math.ceil(168/spacing));
    let nearest=i, best=Infinity;
    for(let step=-steps;step<=steps;step++) {
      const j=(i+n+step)%n;
      const [x,y]=line[j];
      const d=(pos.x-x)**2+(pos.z+y)**2;
      if(d<best) {best=d; nearest=j;}
    }
    const speed=Math.max(0,car.v||0);
    // A car peeling off to the pits is no longer following the racing
    // line. Forecast along the open lane instead of across its wall.
    const lane=track.pit?.path;
    let at=-1;
    if(lane && best>4) {
      let near=Math.min(best-2,36);
      for(let j=1;j+1<lane.length;j++) {
        const d=(lane[j][0]-pos.x)**2+(lane[j][1]+pos.z)**2;
        if(d<near) {near=d;at=j;}
      }
    }
    const route=at<0 ? line : lane, start=at<0 ? nearest : at;
    let j=start,s=0;
    for(let k=0;k<path.length;k++) {
      const ahead=(k+1)*speed*interval;
      if(at<0)j=(nearest+Math.round(ahead/spacing))%n;
      else while(j+1<lane.length && s<ahead) {
        s+=Math.hypot(lane[j+1][0]-lane[j][0],lane[j+1][1]-lane[j][1]);
        j++;
      }
      const q=path[k];
      q.x=pos.x+route[j][0]-route[start][0];
      q.y=-pos.z+route[j][1]-route[start][1];
      q.h=at<0 ? heading[j] : Math.atan2(lane[j][1]-lane[j-1][1],lane[j][0]-lane[j-1][0]);
      q.altitude=altitude(q.x,-q.y);
      q.point.set(q.x,q.altitude,-q.y);
    }
  }
  function exposureWindow(p) {
    if(horizons.has(p))return horizons.get(p);
    let j=0;
    for(;j<path.length;j++) {
      const q=path[j];
      if(j && q.x===path[j-1].x && q.y===path[j-1].y)continue;
      if(blocked(p,q,true) || obstructed(p,q.point,true,Math.cos(q.h),-Math.sin(q.h)))break;
    }
    horizons.set(p,j);
    return j;
  }
  const center=new THREE.Vector3(), aim=new THREE.Vector3(), last=new THREE.Vector3();
  // At the handoff between stations, do not insert another angle
  // for a momentary brush at the outside edge of the field.
  const forecast=new THREE.Vector3();
  const retention=0.62;
  function handingOff(base,car,pos,vx,vz) {
    const run=Math.max(0,car.v||0)*0.13;
    if(!run)return false;
    const x=pos.x+vx*run,z=pos.z+vz*run;
    const altitudeY=altitude(x,z);
    forecast.set(x,altitudeY,z);
    const next={x,y:-z,h:car.h,altitude:altitudeY};
    if(blocked(base,next))return true;
    const score=base.distanceToSquared(forecast)*retention;
    return cameras.some(p=>p!==base && p.distanceToSquared(forecast)<score && !blocked(p,next));
  }
  const framing=new THREE.Vector3(), pair=new THREE.Vector3(), delta=new THREE.Vector3();
  const velocity=new THREE.Vector3(), prediction=new THREE.Vector3(), bias=new THREE.Vector3();
  const error=new THREE.Vector3(), residual=new THREE.Vector3();
  let active=null, subject=null, partner=null, yaw=0, zoom=0, head=null, automatic=false, recovery=0;
  return (car,cars,pos,aspect,dt,reset=false,directed=false) => {
    if(reset) active=null;
    const score=p=>p.distanceToSquared(pos)*(p===active ? retention : 1);
    cameras.sort((a,b)=>score(a)-score(b));
    const base=cameras.find(p=>!blocked(p,car));
    if(!base) { active=null; return null; }
    const outgoing=directed && automatic && active && subject===car.id ? head : null;
    let cut=active!==base || subject!==car.id || automatic!==directed;
    active=base; subject=car.id; automatic=directed;
    const {i,mast,remote,gantry,towers,inside,field,approaches,press}=platforms.get(base);
    const vx=Math.cos(car.h||0),vz=-Math.sin(car.h||0),speed=car.v||0;
    // A full obstruction must always cut. A tyre grazing the edge
    // can wait if the next station is about to take over anyway.
    const raised=directed && !cut && (towers.includes(head) || gantry.includes(head) || approaches.includes(head));
    const clipped=(raised || (!cut && directed && head===inside)) && blocked(head,car,true);
    if((clipped || (raised && obstructed(head,pos,true,vx,vz))) &&
        (blocked(head,car) || obstructed(head,pos) || !handingOff(base,car,pos,vx,vz))) {
      cut=true;
      recovery++;
    } else if(cut) recovery=0;
    if(cut) {
      head=base;
      if(directed) {
        const clear=p=>!blocked(p,car,true) && !obstructed(p,pos,true,vx,vz);
        const rail=inside && !blocked(inside,car,true) ? inside : null;
        if(!approaches.length)head=rail || towers.find(clear) || mast;
        else if(recovery>1)head=mast;
        else {
          survey(i,pos,car);
          const pan=press<2;
          const forward=p=>vx*(p.x-pos.x)+vz*(p.z-pos.z);
          // A visible change of angle reads as a cut. Prefer to carry
          // screen direction through it while the car is crossing frame.
          const side=p=>vx*(p.z-pos.z)-vz*(p.x-pos.x);
          const previous=outgoing ? Math.max(1,outgoing.distanceTo(pos)) : 1;
          const cross=outgoing ? side(outgoing)/previous : 0;
          function change(p,range) {
            if(!outgoing)return 0;
            const dot=(pos.x-outgoing.x)*(pos.x-p.x)+(pos.y-outgoing.y)*(pos.y-p.y)
              +(pos.z-outgoing.z)*(pos.z-p.z);
            const jump=smooth(dot/(range*previous),0.806,0.981);
            const other=side(p)/range;
            const reverse=cross*other<0 ? smooth(Math.min(Math.abs(cross),Math.abs(other)),0.11,0.42) : 0;
            return 0.85*jump+1.3*reverse;
          }
          function penalty(p) {
            const steps=exposureWindow(p);
            return 0.029*(path.length-steps)+0.062*Math.max(0,hold-1-steps);
          }
          let best=Infinity;
          head=rail || mast;
          // A pan starts slightly before the car draws level. A
          // foreshortened shot needs enough room for the zoom motor
          // to open before the approaching car reaches the camera.
          for(const p of towers) {
            const range=p.distanceTo(pos), along=forward(p);
            if(range>170 || range<32 || along< -0.28*range)continue;
            const angle=Math.abs(along-Math.min(38,0.53*speed))/range;
            const score=change(p,range)+angle+0.0028*Math.abs(112-range)+(pan ? 0 : 0.65);
            if(score>=best || !clear(p))continue;
            const cost=score+penalty(p);
            if(cost<best) {head=p; best=cost;}
          }
          if(best>0.42 || !pan) for(const p of approaches) {
            const along=forward(p), range=p.distanceTo(pos);
            if(along<Math.max(22,0.61*speed) || range>174)continue;
            const score=change(p,range)+Math.abs((press===3 ? 0.963 : press===4 ? 0.85 : 0.713)-along/range)*2.4
              +0.0039*Math.abs(range-(press===3 ? 110 : 74))+(pan ? 0.5 : 0);
            if(score>=best || !clear(p))continue;
            const cost=score+penalty(p);
            if(cost<best) {head=p; best=cost;}
          }
          const long=base.distanceToSquared(pos)>185*185;
          if(long || !clear(head) || exposureWindow(head)<hold) {
            // Keep a short clear view if none of the other heads can
            // sustain a pan. A pit entry can end under a second later.
            let reserve=Infinity;
            const options=[head,rail,remote,base,mast,...approaches];
            if(long)options.push(...gantry,...towers);
            for(const p of options) {
              if(!p)continue;
              const range=p.distanceTo(pos), along=forward(p);
              if(range<13 || (!long && (range>180 || along< -0.95*range)))continue;
              const rank=long ? 0.006*range-0.01*(p.y-pos.y)+(along<0 ? 0.4 : 0) :
                change(p,range)+Math.abs(.68-along/range)+.003*Math.abs(range-74);
              if(rank>=reserve || !clear(p))continue;
              const steps=exposureWindow(p);
              const risk=steps<hold ? 1.8+0.085*(hold-steps) : 0;
              if(rank+risk>=reserve)continue;
              reserve=rank+risk;
              head=p;
            }
          }
        }
      }
    }
    if(head===mast && blocked(head,car,directed)) {
      head=base;
      cut=true;
    }
    if(directed && !towers.includes(head) && head!==remote && (structures.length || banks.length) &&
        obstructed(head,pos) && !blocked(remote,car)) {
      // Stay with the wall remote until the next cut. Do not bounce
      // between cameras as cars disappear under a pedestrian crossing.
      head=remote;
      cut=true;
    }
    const station=head;
    if(cut) partner=null;
    const distance=station.distanceTo(pos);
    // Retain the current pair during a three-car battle. The new
    // contender must close appreciably before the operator changes targets.
    const inLane=!!car.inPit;
    let rival=null,best=17;
    for(const c of cars) {
      if(c.id===car.id || !!c.inPit!==inLane) continue;
      const range=Math.hypot(c.x-car.x,c.y-car.y);
      const rank=range*(c.id===partner ? 0.78 : 1);
      if(range<17 && rank<best) { best=rank; rival=c; }
    }
    partner=rival?.id;
    pair.set(0,0,0);
    if(rival) {
      pair.set(rival.x-car.x,0,car.y-rival.y);
      // Hold the midpoint until there is a full car length of clear
      // tarmac between them, then let the departing car leave the shot.
      pair.multiplyScalar(.5*(1-smooth(pair.length(),12,17)));
    }
    const blend=cut ? 1 : -Math.expm1(-dt*6.8);
    framing.lerp(pair,blend);
    const turn=(rival?.h ?? car.h ?? 0)-(car.h || 0);
    yaw+=(Math.atan2(Math.sin(turn),Math.cos(turn))-yaw)*blend;
    const nx=station.z-pos.z,nz=pos.x-station.x;
    const span=2*Math.abs(framing.x*nx+framing.z*nz)/Math.max(1,distance);
    const across=Math.abs(vx*nx+vz*nz)/Math.max(1,distance);
    const separation=2*framing.length();
    const lead=Math.min(directed ? .39 : .69,speed*.011)*(.73+.27*across)
      *(1-.63*smooth(separation,1,8));
    // The operator anticipates the car's motion, then a slightly
    // underdamped fluid head corrects for a brake, slide or changing pair.
    // Solve the second-order response to a moving target analytically so
    // a steady pass has the same framing at 30 and 60 Hz.
    prediction.set(vx*speed,(altitude(pos.x+vx,pos.z+vz)-altitude(pos.x-vx,pos.z-vz))*0.5*speed,vz*speed);
    const height=directed ? 0.601+0.43*Math.max(0,field-1) : 0.71;
    center.copy(pos).add(framing).setY(pos.y+height+(directed ? 0.055 : 0.13)*smooth(distance,25,130));
    center.x+=vx*lead;
    center.z+=vz*lead;
    delta.copy(center).sub(last);
    if(cut || delta.lengthSq()>225 || dt>0.18) {
      aim.copy(center);
      velocity.copy(prediction);
    } else if(dt>0) {
      const decay=18, angular=15, square=decay*decay+angular*angular;
      const k=Math.exp(-dt*decay), cos=k*Math.cos(angular*dt), sin=k*Math.sin(angular*dt)/angular;
      delta.multiplyScalar(1/dt);
      bias.copy(prediction).sub(delta).multiplyScalar(2*decay/square);
      error.copy(aim).sub(last).sub(bias);
      residual.copy(velocity).sub(delta);
      aim.copy(center).add(bias).addScaledVector(error,cos+decay*sin).addScaledVector(residual,sin);
      velocity.copy(delta).addScaledVector(residual,cos-decay*sin).addScaledVector(error,-square*sin);
    }
    last.copy(center);
    // Bound corrections when telemetry pauses, a battle breaks up or the
    // operator has just picked up a different car through the viewfinder.
    delta.copy(aim).sub(pos).sub(framing).setY(0);
    if(delta.lengthSq()>1.21) aim.addScaledVector(delta,1.1/delta.length()-1);
    // A foreshortened car needs less horizontal space than a broadside
    // pass. Widen for a battle, including the vertical separation when
    // looking down on two cars in line.
    const tilt=Math.abs(station.y-pos.y)/Math.max(1,distance);
    const size=directed
      ? field*Math.max(0.83+tilt*(2.35+0.54*separation),
          (1.42+1.98*across+0.53*span)/Math.max(aspect,0.2))*(1+0.066*smooth(distance,63,154))
      : Math.max(2.48,(4.39+0.39*across+0.55*span)/Math.max(aspect,0.2))*(0.925+0.39*smooth(distance,23,101));
    const radial=((pos.x-station.x)*vx+(pos.z-station.z)*vz)*speed/Math.max(1,distance);
    const ahead=distance+clamp(radial*0.085,-0.14*distance,0.12*distance);
    // Zoom motors move through a ratio of focal lengths. Begin opening
    // a fraction early before a close pass so the car stays in frame.
    // The far end of the pit straight needs the full telephoto range.
    const desired=clamp(size/Math.max(0.1,ahead),Math.tan(Math.PI/(directed ? 695 : 240)),Math.tan(85*Math.PI/360));
    const lens=Math.tan(zoom*Math.PI/360);
    // Hold the wider shot through the apex. Pull in more gradually
    // than we open so the lens doesn't hunt as the cars change places.
    const rate=desired>lens ? 8.7 : 5.4;
    const travel=cut ? 0 : Math.log(desired/lens)*-Math.expm1(-dt*rate);
    const ratio=cut ? desired : lens*Math.exp(Math.max(-2.1*dt,travel));
    zoom=Math.atan(ratio)*360/Math.PI;
    const margin=directed ? 1.24+1.87*across : 4.23;
    const minimum=2*Math.atan2((margin+span*.53)/Math.max(aspect,.2),distance)*180/Math.PI;
    zoom=Math.max(zoom,Math.min(85,minimum));
    const receding=radial/Math.max(1,speed);
    // Mirror the selected car about the filtered midpoint. Using the
    // raw rival position here would snap the zoom on a change of partner.
    const second=separation>.05 ? {
      x:car.x+2*framing.x,y:car.y-2*framing.z,h:(car.h || 0)+yaw,
      altitude:altitude(pos.x+2*framing.x,pos.z+2*framing.z)
    } : null;
    const frame={station,base,target:aim,second,fov:zoom,cut,directed,across,receding,pan:directed && across>0.71};
    // Feed the safety correction back to the zoom motor. Without it
    // the lens snaps shut when a nearby car leaves the shot.
    if(second) zoom=frame.fov=tvFraming(frame,car,aspect,{width:1,shift:0}).fov;
    frame.viewHeight=2*distance*Math.tan(zoom*Math.PI/360);
    return frame;
  };
}

// Project a car's speed along the optical axis. A focus pull driven
// solely by the last distance lags behind the nose on a fast approach.
// Predict the new distance, then damp the remaining error.
export function pullFocus(depth,previous,dt,car,view) {
  if(previous==null || !(dt>0))return depth;
  const h=car.h || 0, m=view.elements;
  const approach=(car.v || 0)*(Math.cos(h)*m[2]-Math.sin(h)*m[10]);
  const predicted=previous-approach*dt;
  return depth+clamp((predicted-depth)*Math.exp(-dt*18),-.36,.36);
}

// A long approach can end in a broadside pass on the same head.
// Keep the aperture fixed through the take. As the car crosses the
// optical axis, let the road and rolling tyres travel during exposure.
export function setTVShutter(rig,frame,speed) {
  if(!frame) {
    rig.headTime=rig.passTime=rig.shutterRatio=rig.stop=rig.gate=undefined;
    return;
  }
  const fast=smooth(speed,43,88);
  if(frame.cut || rig.headTime===undefined) {
    const p=frame.station;
    const preset=.5+.5*Math.sin(.19*p.x-.13*p.z);
    // A low remote can face down the straight. Base its shutter on
    // the direction of travel at the cut as well as the mounting.
    const remote=p.y-altitude(p.x,p.z)<2.04;
    const pan=frame.pan || (remote && (!frame.directed || frame.across>.59));
    const approach=remote ? .123+.092*preset : .038+.023*preset;
    // A pan starts with 2.08–4.94 ms at the base 4 ms shutter.
    // A front-on take can still open to 1.92–4 ms mid-pass.
    const time=frame.directed ? (pan ? .52+.715*preset : approach)
      : (pan ? .58+.57*preset : approach+(.33+.26*preset)*smooth(frame.across ?? 0,.35,.9));
    rig.headTime=time*(1-.28*fast);
    rig.passTime=.48+.52*preset;
    rig.stop=pan ? 5+(frame.directed ? 4 : 5)*preset : 1+3*preset;
    // Assign each surveyed station a fixed 16:9 camera format, from a
    // compact remote to a Super 35 or full-frame long lens. Changing
    // sensor area changes pupil size at the requested field of view.
    const format=Math.sin(.17*p.x+.043*p.z);
    const gate=format<-.77 ? .00742 : !remote && format>.72 ? .02025 : .01365;
    rig.gate=frame.directed ? gate : undefined;
  }
  // Start to follow as the car turns across the lens, and hold
  // the pan a few degrees longer as it recedes past the station.
  const exit=.05*smooth(frame.receding ?? 0,-.15,.65);
  const across=frame.directed ? smooth(frame.across ?? 0,.434-exit,.938-.15*exit) : 0;
  const minimum=rig.passTime*(1-.28*fast);
  let opening=THREE.MathUtils.lerp(rig.headTime,Math.max(rig.headTime,minimum),across);
  if(frame.directed && frame.viewHeight>0) {
    // Meter a pan by the distance travelled in the picture during the
    // base 4 ms exposure. A tight long lens sees the background cross
    // the frame faster than a wide shot of the same pass. Ease into
    // a shorter shutter without a step in road texture or rim speed.
    const traverse=.004*speed*(frame.across ?? 0)/frame.viewHeight;
    const limit=.014+.017*rig.passTime;
    const ratio=opening*traverse/limit;
    // Smooth minimum of the chosen time and limit / traverse.
    opening/=Math.sqrt(Math.hypot(1,ratio*ratio));
  }
  rig.shutterRatio=opening;
}

// Render a second, fine layer of rain in the illuminated part of the frustum.
// The normal rain field still simulates the nearby drops that hit the road.
// Project both ends of a short exposure so the streaks fan out on board
// and lean sideways during a tracking pan. One line draw, no CPU simulation.
export function rainStreaks(scene, intensity, time, mobile) {
  const count = mobile ? 1250 : 3800;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(count*6),3));
  const prior = new THREE.Matrix4(), exposure = { value: 0 };
  const lines = new THREE.LineSegments(geometry, new THREE.ShaderMaterial({
    uniforms: { prior: { value: prior }, exposure, intensity, time },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `
      uniform mat4 prior;
      uniform float exposure, intensity, time;
      varying float opacity;
      float hash(float f) { return fract(sin(f)*43758.5); }
      void main() {
        float id = float(gl_VertexID/2);
        float seed = hash(id*13.735);
        float age = time * (2.0+seed*2.0) + seed*21.0;
        float frame = floor(age);
        vec2 center = vec2(hash(id*7.83+frame),hash(id*0.417-frame))*2.1-1.05;
        float d = mix(3.0,58.0,seed);
        vec2 slope = vec2(projectionMatrix[0][0],projectionMatrix[1][1]);
        vec3 v = vec3(center*d/slope,-d);
        vec3 wind = mat3(viewMatrix)*vec3(1.6,-7.4-seed,0.9);
        vec4 old = prior * vec4(v,1.0);
        vec2 drift = (old.xy/max(1.0,old.w)-center)*exposure;
        drift -= (wind.xy + v.xy*wind.z/d)*slope*(0.006/d);
        float extent = length(drift);
        drift *= min(1.0,0.065/max(0.0001,extent));
        float end = float(gl_VertexID%2);
        float life = fract(age);
        gl_Position = projectionMatrix * vec4(v,1.0);
        gl_Position.xy += (end+5.0-10.0*life)*drift*gl_Position.w;
        opacity = intensity * (0.05+0.15*seed) * (1.0-end*0.9) * 4.0*life*(1.0-life);
      }`,
    fragmentShader: `
      varying float opacity;
      void main() { gl_FragColor = vec4(0.86,0.93,1.0,opacity); }`,
  }));
  lines.frustumCulled = false;
  lines.userData.noAO = true;
  lines.renderOrder = 6;
  scene.add(lines);
  return { lines, update(camera, lens) {
    lines.visible = intensity.value > 0.02;
    prior.multiplyMatrices(lens.prevVP.value, camera.matrixWorld);
    exposure.value = lens.strength.value;
  } };
}

// Measure the horizontal opening at the height of a side-on car. Ignore
// the narrow bottom controls and any panel the viewer has hidden.
export function tvOpening(stage, panels) {
  let left=0,right=1;
  for(const box of panels) {
    if(!box.width || !box.height || box.bottom<stage.top+stage.height*0.34 ||
       box.top>stage.top+stage.height*0.66) continue;
    const a=(box.left-stage.left)/stage.width,b=(box.right-stage.left)/stage.width;
    if(b<0.5) left=Math.max(left,b);
    if(a>0.5) right=Math.min(right,a);
  }
  const width=Math.max(0.42,right-left);
  return { width, shift:(left+right-1)*0.5 };
}

// The pan can lead the centre of the chassis by over a metre. Fit all
// four corners in the visible interval before applying the lateral shift.
// Use the depth of each corner so close, oblique passes also clear the HUD.
export function tvFraming(frame,car,aspect,opening) {
  const {station,target}=frame;
  if(!frame.directed && !frame.second && opening.width>=0.999 && Math.abs(opening.shift)<0.001) return frame;
  const axis=target.clone().sub(station), distance=axis.length();
  axis.normalize();
  const right=new THREE.Vector3(-axis.z,0,axis.x).normalize();
  const up=(frame.directed || frame.second) && right.clone().cross(axis);
  let half=Math.tan(frame.fov*Math.PI/360)*aspect*Math.max(1,0.80/opening.width);
  function fit(subject) {
    const c=Math.cos(subject.h || 0),s=Math.sin(subject.h || 0);
    for(const x of [-3.08,2.97]) for(const z of [-1.04,1.04]) {
      const dx=subject.x+x*c+z*s-station.x, dz=-subject.y-x*s+z*c-station.z;
      const height=(subject.altitude||0)-station.y;
      const middle=dx*axis.x+dz*axis.z+height*axis.y;
      const depth=middle+(up ? Math.min(0,axis.y*1.18) : axis.y*0.56);
      half=Math.max(half,Math.abs(dx*right.x+dz*right.z)/(Math.max(1,depth)*0.91*opening.width));
      if(up) {
        const low=dx*up.x+dz*up.z+height*up.y;
        const extent=Math.max(Math.abs(low),Math.abs(low+1.18*up.y));
        half=Math.max(half,aspect*extent/(Math.max(1,depth)*0.90));
      }
    }
  }
  fit(car);
  if(frame.second) fit(frame.second);
  const fov=Math.min(85,Math.atan(half/aspect)*360/Math.PI);
  const offset=-2*opening.shift*distance*aspect*Math.tan(fov*Math.PI/360);
  return {target:target.clone().addScaledVector(right,offset),fov};
}
