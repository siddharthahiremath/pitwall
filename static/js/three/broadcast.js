// Floodlit circuit. Keep the number of actual lights constant even on long tracks.
// All distances are metres, colours are linear HDR until the output pass.
import * as THREE from "three";
import { altitude, reliefGLSL } from "./relief.js";
import { moveClouds } from "./circuit-light.js";
export { lightCircuit } from "./circuit-light.js";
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
    const {day,dusk,lamps:power}=sun;
    if(last && Math.max(Math.abs(power-last.power),Math.abs(day-last.day),
        Math.abs(dusk-last.dusk),Math.abs(cover-last.cover))<0.006) return;
    last={power,day,dusk,cover};
    lamps.setRGB(1,0.97,0.92).multiplyScalar(power);
    sky.setRGB(0.11+0.15*day,0.14+0.31*day,0.19+0.57*day);
    sky.lerp(overcast,day*cover*0.85);
    horizon.setRGB(0.32+0.57*day,0.37+0.64*day,0.45+0.74*day);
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
  sky.renderOrder = -1;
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
  const warmth=new THREE.Color(1,0.36,0.12), daylight=new THREE.Color(1,0.941,0.877);
  const blue=new THREE.Color(0.78,0.86,1);
  const fogDay=new THREE.Color(), fogRose=new THREE.Color(0.68,0.27,0.18);
  function update(seconds,rainCloud,wet,world,baseFog,seed=0) {
    const state=sunAt(seconds);
    const {x,y,z,day,dusk,direct}=state;
    const highCloud=smooth(y,0.05,0.54)*dryClouds(seconds,seed);
    const cover=state.cover=rainCloud+(1-rainCloud)*highCloud;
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
    // Direct normal irradiance relative to the diffuse dome. Near noon
    // a sunlit 18% card should read about 2 stops above open shade.
    const clear=direct*(1-cover)*smooth(y,0.08,0.54);
    key.intensity=(1-day)*1.24+direct*4.16*(1-0.95*cover)+2.52*clear;
    hemi.color.setRGB(0.62+0.075*day,0.74,1.0+0.18*day).lerp(warmth,dusk*(0.38-0.17*cover));
    hemi.groundColor.setRGB(0.255,0.214,0.23).multiplyScalar(1-0.55*day);
    hemi.intensity=0.44+day*(0.67+0.56*cover)-0.31*clear+1.05*highCloud*(1-rainCloud);
    fogDay.setRGB(0.765-0.425*cover,0.824-0.409*cover,0.878-0.363*cover);
    world.fog.color.copy(fogColor).lerp(fogDay,day).lerp(fogRose,dusk*(0.69-0.36*cover));
    const haze=Math.hypot(baseFog*(0.72+1.22*rainCloud),0.0037*rainCloud);
    world.fog.density=THREE.MathUtils.lerp(0.0038+0.003*wet,haze,day);
    renderer.toneMappingExposure=0.94+day*(0.108-0.07*rainCloud)-0.124*clear;
    reflections.update(state,cover);
    world.environmentIntensity=1-day*0.03;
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
        float spread = (0.38 - forward * grazing) / (0.14 + 0.075 * max(0.0,forward));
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
      const nearby = cars.map(c => ({ c, d: (c.x-target.x)**2 + (c.y+target.z)**2 }))
        .filter(o => o.d < 85**2).sort((a,b) => a.d-b.d);
      motion.update(nearby,subject);

      lamps.forEach((lamp,i) => {
        if (!nearby[i]) { lamp.w = 0; return; }
        const { c, d } = nearby[i], dx = Math.cos(c.h), dz = -Math.sin(c.h);
        head.set(c.x-2.85*dx,(c.altitude||0)+0.35,-c.y-2.85*dz);
        const facing = ((head.x-camera.position.x)*dx + (head.z-camera.position.z)*dz) / Math.max(0.1, head.distanceTo(camera.position));
        lamp.set(head.x, head.z, 0, smooth(facing,0.02,0.58) * (1-smooth(d,50**2,85**2)));
      });
      return nearby;
    },
  };
}

// Road layers use polygon offset. At shallow angles the resulting depth
// can put a visible strip of asphalt inside the car's motion envelope.
// Tag the road in spare HDR alpha, leaving headroom for additive lights, skids
// and wheel shadows. The temporal resolve replaces alpha with signed depth.
export function markTrack(material) {
  const compile=material.onBeforeCompile;
  const key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+"-road-motion";
  material.onBeforeCompile=function(shader,renderer) {
    compile.call(this,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace("#include <opaque_fragment>",
      "#include <opaque_fragment>\ngl_FragColor.a=32.0;");
  };
  return material;
}

// Recover rigid-body motion at the visible surface from depth and the two
// poses. The tight NOVA envelopes save a second geometry/velocity pass.
// Locate the steering column and the four upright assemblies in the
// followed car's local frame. Their travel differs from the sprung body.
export function motion(mobile = false) {
  const poses = () => Array.from({ length: 4 }, () => new THREE.Vector4());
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
  uniforms.groundFrame={value:current.map(()=>new THREE.Matrix4())};
  uniforms.footprintMap={value:null};
  uniforms.footprintOpacity={value:new THREE.Vector4(0,0,0,0)};
  let tracked=false;
  uniforms.bodyDelta={value:new THREE.Matrix4()};
  uniforms.trackBody={value:false};
  uniforms.openingPan={value:new THREE.Vector2()};
  const ids = new Array(current.length);
  const old = poses();
  const slots = new Array(current.length);
  return {
    uniforms, shutter, maxTaps: mobile ? 14 : 32,
    glsl: reliefGLSL+`
      uniform vec4 carNow[4], carThen[4];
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
        for (int i = 0; i < 4; i++) {
          vec4 a = carNow[i], b = carThen[i];
          vec2 p = world.xz - a.xy;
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
    // Project the same patch for all four motion slots. A flat mesh
    // can disappear inside a raised kerb or move away from a rival
    // during a fast pan. All rigs share one contact texture.
    projectFootprints(models) {
      const alpha=uniforms.footprintOpacity.value;
      alpha.set(0,0,0,0);
      for(let i=0;i<ids.length;i++) {
        const m=models.get(ids[i]);
        if(!m?.shadow?.visible || !m.g.visible || !(m.lod<2))continue;
        m.g.updateWorldMatrix(true,false);
        uniforms.groundFrame.value[i].copy(m.g.matrixWorld).invert();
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
    update(nearby, subject) {
      // The T-cam looks twenty metres down the road. Cars around that
      // point can fill the entire motion budget on a packed grid. Reserve
      // the first transform for the chassis carrying the camera, without
      // changing the distance order used by spray and wet lamp reflections.
      let n=0;
      if(subject) slots[n++]=subject;
      for(const {c} of nearby) {
        if(n===slots.length) break;
        if(c.id!==subject?.id) slots[n++]=c;
      }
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
  uniform mat4 groundFrame[4];
  uniform sampler2D footprintMap;
  uniform vec4 footprintOpacity;
  // Reject distant fragments before transforming. A contact print
  // never extends more than four metres from the chassis origin.
  float groundTransmission(vec3 world, bool car) {
    if(car)return 1.0;
    float alpha=0.0;
    for(int i=0;i<4;i++) {
      vec2 delta=world.xz-carNow[i].xy;
      if(footprintOpacity[i]<=0.0 || dot(delta,delta)>16.0)continue;
      vec3 p=(groundFrame[i]*vec4(world,1.0)).xyz;
      vec2 uv=vec2(0.5)+vec2((p.x+0.25)/6.4,-p.z/2.9);
      if(abs(p.y)>0.18 || any(greaterThan(abs(uv-0.5),vec2(0.5))))continue;
      float coverage=textureLod(footprintMap,uv,0.0).a*(1.0-smoothstep(0.052,0.18,abs(p.y)));
      alpha=max(alpha,footprintOpacity[i]*coverage);
    }
    return 1.0-alpha;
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
    return vUv+strength*vec2(0.00021*sin(p.y+heat.y*4.0),0.00105*wave);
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
      // Subpixel sampling keeps thin fences and kerbs continuous through
      // the exposure. At a depth discontinuity check for a car inside
      // the filter footprint. A mixed tree and sky sample is still a
      // valid exposure, even though its interpolated depth is unusual.
      vec4 tap = texture2D(tDiffuse,q);
      if ((tap.a < 0.0) != car) continue;
      if(pan && abs(tap.a-depth)>0.10*depth) {
        ivec2 base=clamp(ivec2(floor(q*pixels-0.5)),ivec2(0),size-ivec2(2));
        vec4 depths=vec4(texelFetch(tDiffuse,base,0).a,
          texelFetch(tDiffuse,base+ivec2(1,0),0).a,
          texelFetch(tDiffuse,base+ivec2(0,1),0).a,
          texelFetch(tDiffuse,base+ivec2(1),0).a);
        if(any(lessThan(depths,vec4(0.0))))continue;
      }
      // Very bright lamp edges can resolve into a mostly-background
      // MSAA pixel. Do not sweep that residue into a red dotted trail.
      if(pan && tap.r>max(1.2,4.0*center.r) && tap.r>4.0*tap.g)continue;
      if (!tripod && abs(tap.a) < depth * 0.92 - 0.5) continue;
      sum += tap.rgb;
      weight += 1.0;
    }
    return sum / weight;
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
          const lift=[9.2,7.2,15.5,8.1,8.6][(j+cameras.length)%5];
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
    const field=inside ? 1.04 : [0.95,1.04,1.45,0.87,1.02,1.68,0.96][cameras.length%7];
    platforms.set(base,{i,mast,remote,towers,inside,field,approaches,press:cameras.length%5});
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
    if(structures.length) {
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
      for(let i=0;i<obstacles.length;i+=4) {
        const dx=obstacles[i]-from.x, dz=-obstacles[i+1]-from.z;
        const t=clamp((dx*x+dz*z)*inv,0,1);
        const r=obstacles[i+2]+1.1;
        if((dx-t*x)**2+(dz-t*z)**2>r*r)continue;
        if(from.y+t*(point.y-from.y)<obstacles[i+3]+1.4)return true;
      }
    }
    return false;
  }
  // Forecast a few sightlines at a cut. Current heading alone aims
  // straight into the barrier at a hairpin. Use the local centreline,
  // retaining the actual lateral offset, with no lookahead telemetry.
  const path=Array.from({length:16},()=>({point:new THREE.Vector3()}));
  function survey(i,pos,car) {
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
    for(let k=0;k<path.length;k++) {
      const j=(nearest+Math.round((k+1)*speed*0.045/spacing))%n;
      const q=path[k];
      q.x=pos.x+line[j][0]-line[nearest][0];
      q.y=-pos.z+line[j][1]-line[nearest][1];
      q.h=heading[j];
      q.altitude=altitude(q.x,-q.y);
      q.point.set(q.x,q.altitude,-q.y);
    }
  }
  function exposureWindow(p) {
    for(let j=0;j<path.length;j++) {
      const q=path[j];
      if(blocked(p,q,true) || obstructed(p,q.point,true,Math.cos(q.h),-Math.sin(q.h)))return j;
    }
    return path.length;
  }
  const center=new THREE.Vector3(), aim=new THREE.Vector3(), last=new THREE.Vector3();
  const framing=new THREE.Vector3(), pair=new THREE.Vector3(), delta=new THREE.Vector3();
  const velocity=new THREE.Vector3(), prediction=new THREE.Vector3(), bias=new THREE.Vector3();
  const error=new THREE.Vector3(), residual=new THREE.Vector3();
  let active=null, subject=null, partner=null, zoom=0, head=null, automatic=false, recovery=0;
  return (car,cars,pos,aspect,dt,reset=false,directed=false) => {
    if(reset) active=null;
    const score=p=>p.distanceToSquared(pos)*(p===active ? 0.62 : 1);
    cameras.sort((a,b)=>score(a)-score(b));
    const base=cameras.find(p=>!blocked(p,car));
    if(!base) { active=null; return null; }
    let cut=active!==base || subject!==car.id || automatic!==directed;
    active=base; subject=car.id; automatic=directed;
    const {i,mast,remote,towers,inside,field,approaches,press}=platforms.get(base);
    const vx=Math.cos(car.h||0),vz=-Math.sin(car.h||0),speed=car.v||0;
    // Replace an obstructed view with another *clear* head at this
    // station. Going straight back to the mast often shows only the
    // back of the car. Limit this recovery to one extra cut per pass.
    if(!cut && directed && ((head===inside && blocked(head,car,true)) ||
        ((towers.includes(head) || approaches.includes(head)) &&
          (blocked(head,car,true) || obstructed(head,pos,true,vx,vz))))) {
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
          const pan=press<4;
          const forward=p=>vx*(p.x-pos.x)+vz*(p.z-pos.z);
          let best=Infinity;
          head=rail || mast;
          // A pan starts slightly before the car draws level. A
          // foreshortened shot needs enough room for the zoom motor
          // to open before the approaching car reaches the camera.
          for(const p of towers) {
            const range=p.distanceTo(pos), along=forward(p);
            if(range>170 || range<32 || along< -0.28*range)continue;
            const angle=Math.abs(along-Math.min(38,0.53*speed))/range;
            const score=angle+0.0028*Math.abs(112-range)+(pan ? 0 : 0.67);
            if(score>=best || !clear(p))continue;
            const cost=score+0.09*(path.length-exposureWindow(p));
            if(cost<best) {head=p; best=cost;}
          }
          if(best>0.42 || !pan) for(const p of approaches) {
            const along=forward(p), range=p.distanceTo(pos);
            if(along<Math.max(22,0.61*speed) || range>174)continue;
            const score=Math.abs((press===3 ? 0.942 : 0.78)-along/range)*2.4
              +0.0039*Math.abs(range-(press===3 ? 116 : 89))+(pan ? 0.5 : 0);
            if(score>=best || !clear(p))continue;
            const cost=score+0.09*(path.length-exposureWindow(p));
            if(cost<best) {head=p; best=cost;}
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
    let rival=null,best=15;
    for(const c of cars) {
      if(c.id===car.id) continue;
      const range=Math.hypot(c.x-car.x,c.y-car.y);
      const rank=range*(c.id===partner ? 0.78 : 1);
      if(range<15 && rank<best) { best=rank; rival=c; }
    }
    partner=rival?.id;
    pair.set(0,0,0);
    if(rival) {
      pair.set(rival.x-car.x,0,car.y-rival.y);
      pair.multiplyScalar(0.49*(1-smooth(pair.length(),6,15)));
    }
    framing.lerp(pair,cut ? 1 : -Math.expm1(-dt*6.8));
    const nx=station.z-pos.z,nz=pos.x-station.x;
    const span=2*Math.abs(framing.x*nx+framing.z*nz)/Math.max(1,distance);
    const across=Math.abs(vx*nx+vz*nz)/Math.max(1,distance);
    const lead=Math.min(directed ? 0.29 : 0.59,speed*0.008)*(0.73+0.27*across);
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
    // looking down on two cars in line. Leave manual TV's wide lens alone.
    const tilt=Math.abs(station.y-pos.y)/Math.max(1,distance);
    const separation=2*framing.length();
    const size=directed
      ? field*Math.max(0.83+tilt*(2.35+0.54*separation),
          (1.42+1.98*across+0.53*span)/Math.max(aspect,0.2))*(1+0.066*smooth(distance,63,154))
      : Math.max(2.48,(4.39+0.39*across+0.55*span)/Math.max(aspect,0.2))*(0.925+0.39*smooth(distance,23,101));
    const radial=((pos.x-station.x)*vx+(pos.z-station.z)*vz)*speed/Math.max(1,distance);
    const ahead=distance+clamp(radial*0.072,-0.14*distance,0.12*distance);
    // Zoom motors move through a ratio of focal lengths. Begin opening
    // a fraction early before a close pass so the car stays in frame.
    const desired=clamp(size/Math.max(0.1,ahead),Math.tan(Math.PI/(directed ? 445 : 240)),Math.tan(85*Math.PI/360));
    const lens=Math.tan(zoom*Math.PI/360);
    const ratio=cut ? desired : lens*Math.exp(Math.log(desired/lens)*-Math.expm1(-dt*8.7));
    zoom=Math.atan(ratio)*360/Math.PI;
    const margin=directed ? 1.24+1.87*across : 4.23;
    const minimum=2*Math.atan2((margin+span*0.5)/Math.max(aspect,0.2),distance)*180/Math.PI;
    zoom=Math.max(zoom,Math.min(85,minimum));
    return {station,base,target:aim,fov:zoom,cut,directed,pan:directed && across>0.71};
  };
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

// Resolve on the presentation grid after tone mapping, outside temporal history.
export const lens = `
  uniform float sensorTime, glassWet, barrel;
  uniform vec4 headCurve;
  uniform vec3 headFilter;
  uniform sampler2D visor;
  uniform vec2 sourcePixel;
  float grain(vec2 p) {
    // Three independent samples approximate the sensor's zero-mean
    // noise. Break the interleaved gradient visible in panning highlights.
    uvec2 q=uvec2(p);
    uint t=(q.x*1597334677u)^(q.y*3812015801u);
    t=(t^(t>>16u))*2246822519u;
    t=(t^(t>>13u))*3266489917u;
    return (float((t&1023u)+((t>>10u)&1023u)+((t>>20u)&1023u))-1534.5)/512.0;
  }
  // Inverse radial distortion for compact on-car lenses. Hold the four
  // corners inside the sensor and use the same coordinates for all taps.
  vec2 opticalUv(vec2 uv) {
    vec2 p=uv-0.5;
    vec2 image=2.0*p*normalize(vec2(aspect,1.0));
    return 0.5+p*(1.0-barrel*(1.0-dot(image,image)));
  }
  vec3 sharpen(vec4 centre, vec2 imageUv) {
    vec2 p=vec2(sourcePixel.x,0.0), q=vec2(0.0,sourcePixel.y);
    vec4 left=texture2D(tDiffuse,imageUv-p), right=texture2D(tDiffuse,imageUv+p);
    vec4 below=texture2D(tDiffuse,imageUv-q), above=texture2D(tDiffuse,imageUv+q);
    vec3 a=left.rgb,b=right.rgb,c=below.rgb,d=above.rgb,rgb=centre.rgb;
    vec4 coverage=abs(vec4(left.a,right.a,below.a,above.a)-centre.a);
    float boundary=clamp(dot(coverage,vec4(1.0)),0.0,1.0);
    vec3 lo=min(min(a,b),min(c,d)), hi=max(max(a,b),max(c,d));
    float contrast=dot(hi-lo,vec3(0.25,0.5,0.25));
    // Follow diagonal edges on the resolved image. This catches the
    // remaining stair steps at the boundary of two shutter velocities
    // without blurring whole regions of paint, tarmac or lettering.
    const vec3 Y=vec3(0.2126,0.7152,0.0722);
    vec2 gradient=vec2(dot(b-a,Y),dot(d-c,Y));
    float extent=max(abs(gradient.x),abs(gradient.y));
    float edge=smoothstep(0.063,0.28,extent);
    if (boundary>0.0) {
      // At the edge of a panning car the shutter acts on either side
      // independently. Give the last pixel a finite lens footprint after
      // that split. Never use the same soft filter on the dashboard text.
      // Integrate in approximate linear light so a dark tyre does not
      // grow an opaque one-pixel fringe against a sunlit kerb.
      vec3 across=sqrt(0.25*(a*a+b*b+c*c+d*d));
      vec2 slope=vec2(above.a-below.a,left.a-right.a);
      vec2 t=sourcePixel*slope/max(0.001,length(slope));
      vec3 along=0.5*(texture2D(tDiffuse,imageUv-t).rgb+texture2D(tDiffuse,imageUv+t).rgb);
      rgb=mix(rgb,0.68*across+0.32*along,0.55*boundary);
    } else if (edge>0.0) {
      vec2 tangent=vec2(-gradient.y,gradient.x)/extent;
      vec2 stepUv=0.82*sourcePixel*tangent;
      vec3 along=0.5*(texture2D(tDiffuse,imageUv-stepUv).rgb+texture2D(tDiffuse,imageUv+stepUv).rgb);
      rgb=mix(rgb,along,edge*0.38);
    }
    vec3 detail=rgb-0.25*(a+b+c+d);
    // Lens registration drifts by a fraction of a pixel at the edge.
    // Reuse the sharpening taps and soften high-contrast silhouettes.
    vec2 field=2.0*vUv-1.0;
    vec3 slope=(b-a)*field.x+(d-c)*field.y;
    rgb+=slope*vec3(0.037,0.0,-0.043)*dot(field,field);
    // Preserve local luminance while rolling off colour detail above
    // the chroma sampling frequency, particularly on fine sponsor print.
    vec3 luma=vec3(dot(detail,Y));
    // Restore fine brightness detail lost during accumulation while
    // limiting overshoot at the white edges of lettering. A silhouette
    // with mixed velocity stays on the edge path above.
    float y=dot(rgb,Y);
    float shade=1.0-smoothstep(0.085,0.323,y);
    float light=smoothstep(0.44,0.857,y);
    float vivid=smoothstep(0.07,0.278,max(max(rgb.r,rgb.g),rgb.b)-min(min(rgb.r,rgb.g),rgb.b));
    float smoothArea=1.0-smoothstep(0.023,0.138,contrast);
    float strong=smoothstep(0.048,0.31,contrast);
    float sharp=clamp(2.02-0.99*strong-0.32*shade
      -0.0365*light+0.4067*smoothArea+headFilter.x,0.27,4.2);
    float shoulder=min(0.089,0.021+0.455*contrast);
    vec3 fine=clamp(sharp*luma,-shoulder,shoulder);
    // Recover mid-frequency detail without ringing around a dark tyre
    // or turning individual aggregate grains into white points. Two
    // radii track the picture height across presentation resolutions.
    vec2 radius=sourcePixel*clamp(0.0026/sourcePixel.y,1.32,2.75);
    vec4 blur=texture2D(tDiffuse,imageUv+radius)+texture2D(tDiffuse,imageUv-radius)
             +texture2D(tDiffuse,imageUv+vec2(radius.x,-radius.y))
             +texture2D(tDiffuse,imageUv+vec2(-radius.x,radius.y));
    vec2 dx=vec2(1.73*radius.x,0.0),dy=vec2(0.0,1.73*radius.y);
    vec4 outer=texture2D(tDiffuse,imageUv+dx)+texture2D(tDiffuse,imageUv-dx)
              +texture2D(tDiffuse,imageUv+dy)+texture2D(tDiffuse,imageUv-dy);
    // The asphalt beside a tyre must never be brightened by recovering
    // detail from the rubber. Reject a radius touching the other surface.
    float crossing=max(abs(4.0*centre.a-blur.a),abs(4.0*centre.a-outer.a));
    vec3 band=rgb-0.25*mix(blur.rgb,outer.rgb,0.47)-0.29*detail;
    float mid=dot(band,Y);
    float gain=(0.39+0.61*smoothstep(0.001,0.023,abs(mid)))*(1.0-smoothstep(0.16,0.39,abs(mid)));
    // Limit the wider filter to contrast which is also present at the
    // smaller scale. A feature outside the footprint cannot cast a halo.
    float limit=min(0.073,1.01*abs(dot(rgb-blur.rgb*0.25,Y)))*(1.0-smoothstep(0.0,1.0,crossing));
    // Increase edge acutance through the central lobe of the optical
    // response. Leave broad transitions and isolated noise alone.
    float acutance=clamp(0.99-0.50*strong-0.074*shade
      -0.0708*light+0.1970*smoothArea+headFilter.x*0.33,0.0,1.63);
    float chroma=clamp(0.3070+0.0022*vivid,-0.12,0.74);
    vec3 recovery=clamp(gain*(acutance*mid+chroma*(band-mid)),-limit,limit);
    // Demosaicing reconstructs colour on a slightly wider footprint.
    float colourEdge=smoothstep(0.014,0.065,length(detail-luma));
    float filterWidth=clamp(1.0253-0.24*colourEdge
      +0.1414*strong+0.0152*smoothArea+0.0208*shade,0.04,1.03);
    vec3 colour=filterWidth*(detail-luma);
    vec3 dye=colour-recovery;
    colour+=vec3(-0.715,0.285,-0.715)*(dye.g-0.5*(dye.r+dye.b))*0.0649;
    // Compact on-car optics have a softer response in the corners
    // than the centre of a telephoto. Preserve fine centre detail on
    // the instruments, avoiding bright ringing along moving wishbones.
    if(barrel>0.0) {
      float fieldLoss=smoothstep(0.16,1.71,dot(field,field));
      fine*=0.57-0.28*fieldLoss;
      recovery*=0.51-0.26*fieldLoss;
      colour*=0.83;
    }
    vec3 sampleRgb=clamp(rgb+(1.0-boundary)*(fine-colour+recovery),0.0,1.0);
    float lum=dot(sampleRgb,Y);
    float centreWeight=4.0*lum*(1.0-lum);
    float tone=lum+centreWeight*(headCurve.x+0.004+(lum-0.43)*(headFilter.y+0.021)
      +0.0443*(centreWeight-0.74))+0.0012*shade;
    float dyeGain=clamp(1.04+headCurve.w+0.081*shade-0.047*light
      +0.0471*(1.0-vivid),0.58,1.51);
    float warmth=headCurve.y+0.0027;
    float tint=headCurve.z+0.0049;
    vec3 tintRgb=vec3(warmth,-0.0,-warmth)+vec3(-0.715,0.285,-0.715)*tint;
    return mix(sampleRgb,clamp(tone+(sampleRgb-lum)*dyeGain+tintRgb*centreWeight,0.0,1.0),headFilter.z);
  }
  vec3 throughGlass(vec3 scene, vec2 imageUv) {
    if (glassWet>0.001) {
      float h=texture2D(visor,vUv).r;
      if(h>0.001) {
        vec2 px=vec2(1.0/640.0,0.0), py=vec2(0.0,1.0/360.0);
        vec2 n=vec2(texture2D(visor,vUv-px).r-texture2D(visor,vUv+px).r,
                    texture2D(visor,vUv-py).r-texture2D(visor,vUv+py).r);
        vec2 bend=n*vec2(0.068/aspect,0.068);
        vec3 light=texture2D(tDiffuse,imageUv-bend).rgb*0.44;
        light+=0.28*(texture2D(tDiffuse,imageUv-0.78*bend).rgb+texture2D(tDiffuse,imageUv-1.21*bend).rgb);
        float rim=smoothstep(0.06,0.46,length(n));
        float glint=pow(max(0.0,dot(normalize(vec3(n,0.15)),vec3(-0.42,0.82,0.38))),8.0);
        light=light*(1.0-0.27*rim)+vec3(0.78,0.88,1.0)*(glint*0.47+0.046*rim);
        scene=mix(scene,light,(0.58+0.34*glassWet)*smoothstep(0.0,0.15,h));
      }
      scene=mix(scene,vec3(0.55,0.63,0.69),glassWet*glassWet*0.095);
    }
    if(barrel>0.0) {
      // Shadow lift on the wide-angle head helps when the sky and
      // steering wheel share the same exposure. A bright cloud should
      // not close the iris far enough to lose the dark cockpit.
      float level=dot(scene,vec3(0.2126,0.7152,0.0722));
      float lift=(0.32+0.39*smoothstep(0.011,0.096,level))*(1.0-smoothstep(0.15,0.64,level));
      scene+=vec3(0.046,0.052,0.064)*lift;
    }
    // Very small output noise, independent of temporal accumulation.
    scene+=vec3(0.007,0.008,0.015)*exp(-max(scene,vec3(0.0))*7.0);
    vec3 headroom=max(scene-0.957,vec3(0.0));
    scene-=headroom*headroom/(0.33+headroom);
    float noise=grain(gl_FragCoord.xy+floor(fract(sensorTime*vec2(0.91,1.23))*8192.0));
    float signal=clamp(dot(scene,vec3(0.2126,0.7152,0.0722)),0.0,1.0);
    // Sensor gain lifts shot noise in midtones, attenuated at saturation
    // and at the black clamp.
    return scene+noise*mix(0.0016,0.0046-0.00009,smoothstep(0.0,0.21,signal)*(1.0-smoothstep(0.44,0.99,signal)));
  }`;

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
  if(!frame.directed && opening.width>=0.999 && Math.abs(opening.shift)<0.001) return frame;
  const axis=target.clone().sub(station), distance=axis.length();
  axis.normalize();
  const right=new THREE.Vector3(-axis.z,0,axis.x).normalize();
  const up=frame.directed && right.clone().cross(axis);
  let half=Math.tan(frame.fov*Math.PI/360)*aspect*Math.max(1,0.80/opening.width);
  const c=Math.cos(car.h),s=Math.sin(car.h);
  for(const x of [-3.08,2.97]) for(const z of [-1.04,1.04]) {
    const dx=car.x+x*c+z*s-station.x, dz=-car.y-x*s+z*c-station.z;
    const height=(car.altitude||0)-station.y;
    const middle=dx*axis.x+dz*axis.z+height*axis.y;
    const depth=middle+(up ? Math.min(0,axis.y*1.18) : axis.y*0.56);
    half=Math.max(half,Math.abs(dx*right.x+dz*right.z)/(Math.max(1,depth)*0.91*opening.width));
    if(up) {
      const low=dx*up.x+dz*up.z+height*up.y;
      const extent=Math.max(Math.abs(low),Math.abs(low+1.18*up.y));
      half=Math.max(half,aspect*extent/(Math.max(1,depth)*0.90));
    }
  }
  const fov=Math.min(85,Math.atan(half/aspect)*360/Math.PI);
  const offset=-2*opening.shift*distance*aspect*Math.tan(fov*Math.PI/360);
  return {target:target.clone().addScaledVector(right,offset),fov};
}
