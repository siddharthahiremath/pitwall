// Floodlit circuit. Keep the number of actual lights constant even on long tracks.
// All distances are metres, colours are linear HDR until the output pass.
import * as THREE from "three";
import { LandMaterial, height as landHeight } from "./hills.js";
import { moveClouds } from "./circuit-light.js";
export { lightCircuit } from "./circuit-light.js";
import { sunAt, CYCLE_SECONDS, skyGLSL } from "./cycle.js";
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

export function lighting(renderer, scene) {
  // Pre-filter a synthetic stadium panorama once. Narrow banks of lamps catch
  // the clearcoat even when their geometry is outside the planar reflection.
  const sky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { probe: { value: true }, cityGlow: {value:0},
      valley:{value:new THREE.Color()}, city:{value:false},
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
      uniform float cityGlow;
      uniform vec3 valley;
      uniform bool city;
      varying vec3 dir;
      // Two desert ridges at the edge of the valley. Project onto arcs
      // in world space so a helicopter reveal moves the nearer ridge
      // faster and the silhouette joins up on a full camera rotation.
      vec3 foothills(vec3 sky, vec3 d) {
        float h=d.y+cameraPosition.y/8500.0;
        if (h< -0.024) return valley;
        vec2 az=d.xz/max(length(d.xz),0.001);
        vec2 p=az+cameraPosition.xz/8500.0;
        float ridge=0.009+0.111*deck(p*6.0);
        float foothill=0.073*deck((az+cameraPosition.xz/4800.0)*9.0+23.0)-cameraPosition.y/4800.0;
        float blur=0.0015+0.004*cloudCover;
        float farHill=1.0-smoothstep(ridge-blur,ridge+blur,h);
        float nearHill=1.0-smoothstep(foothill-blur,foothill+blur,d.y);
        vec3 rock=valley*mix(vec3(0.57,0.67,0.93),vec3(0.7,0.8,0.93),skyDay);
        vec3 back=mix(rock,sky,0.55+0.25*cloudCover);
        vec3 front=mix(rock,sky,0.29+0.41*cloudCover);
        sky=mix(sky,back,farHill);
        sky=mix(sky,front,nearHill);
        return mix(valley,sky,smoothstep(0.0,0.047,h));
      }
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
        vec3 sky=firmament(d);
        // A low amber dome from the illuminated streets. A higher cloud
        // ceiling scatters a weaker, cooler wash over the rooftops.
        float altitude=max(0.0,d.y);
        sky+=cityGlow*(vec3(0.20,0.090,0.046)*exp(-altitude*8.5)
                      +vec3(0.021,0.037,0.075)*exp(-altitude*2.4));
        if (city && d.y<0.17) sky=foothills(sky,d);
        gl_FragColor = vec4(probe ? light : sky,1.0);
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
  const warmth=new THREE.Color(1,0.36,0.12), daylight=new THREE.Color(1,0.923,0.796);
  const blue=new THREE.Color(0.78,0.86,1);
  const fogDay=new THREE.Color(), fogRose=new THREE.Color(0.68,0.27,0.18);
  function update(seconds,cover,wet,world,baseFog,city=false) {
    const state=sunAt(seconds);
    const {x,y,z,day,dusk,direct}=state;
    u.solar.value.set(x,y,z);
    u.skyDay.value=day;
    u.cityGlow.value=city ? (1-day)*(0.74+0.62*cover) : 0;
    u.twilight.value=dusk;
    u.skyTime.value=seconds%CYCLE_SECONDS*(Math.PI*2/CYCLE_SECONDS);
    u.cloudCover.value=cover;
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
    hemi.color.setRGB(0.62+0.13*day,0.74,1.0).lerp(warmth,dusk*(0.38-0.17*cover));
    hemi.groundColor.setRGB(0.255,0.214,0.23).multiplyScalar(1-0.55*day);
    hemi.intensity=0.44+day*(0.67+0.56*cover)-0.31*clear;
    fogDay.setRGB(0.765-0.425*cover,0.824-0.409*cover,0.878-0.363*cover);
    world.fog.color.copy(fogColor).lerp(fogDay,day).lerp(fogRose,dusk*(0.69-0.36*cover));
    if (city) world.fog.color.lerp(warmth,0.081*u.cityGlow.value);
    u.city.value=city;
    u.valley.value.copy(world.fog.color).multiplyScalar(0.77);
    const clearHaze=city ? Math.max(0.00038,baseFog*0.77) : baseFog;
    const haze=Math.hypot(clearHaze*(1+1.65*cover),0.0037*cover);
    // Leave several blocks of skyline visible beyond the floodlit track.
    const nightHaze=city ? 0.00076+0.00249*wet : 0.0038+0.003*wet;
    world.fog.density=THREE.MathUtils.lerp(nightHaze,haze,day);
    renderer.toneMappingExposure=0.94-day*(0.05+0.085*cover)-0.122*clear;
    reflections.update(state,cover);
    world.environmentIntensity=1-day*0.09;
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
      gl_Position = projectionMatrix * onLand(center);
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
  const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(2,2), new LandMaterial(floodShader), count);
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
      float grazing = cameraPosition.y / range;
      float scatter = vn(wp * 8.0) * 0.58 + vn(wp * 27.0) * 0.42;
      vec4 lightClip = roadVP * vec4(vWP+vec3(0.0,vLand,0.0),1.0);
      vec2 lightUv = lightClip.xy/lightClip.w*0.5+0.5;
      vec3 sheen = vec3(0.0);
      float jitter = (scatter-0.5)*0.016;
      for (int j=-3; j<=3; j++) {
        vec2 sampleUv = lightUv+vec2(0.22*jitter,0.014*float(j)+jitter);
        vec3 light = textureLod(roadImage,sampleUv,2.5).rgb;
        sheen += max(vec3(0.0),light-0.6)*(1.0-0.19*abs(float(j)));
      }
      reflectedLight.indirectSpecular += sheen * 0.052 * (0.32+scatter) * uWetA * roadStrength
        * smoothstep(0.0,0.08,min(lightUv.y,1.0-lightUv.y));
      float glow = 0.0;
      for (int i=0; i<4; i++) {
        vec2 delta = wp - rearLamps[i].xy;
        float forward = dot(delta,along);
        float crossTrack = dot(delta,vec2(-along.y,along.x));
        float width = 0.075 + 0.052 * max(0.0,forward);
        float spread = (0.38 - forward * grazing) / (0.14 + 0.075 * max(0.0,forward));
        float transverse = (crossTrack + (scatter-0.5)*width) / width;
        float lobe = 1.0 + transverse*transverse + spread*spread;
        glow += rearLamps[i].w * smoothstep(0.0,0.4,forward) / (lobe*lobe*(1.0+0.056*forward*forward));
      }
      reflectedLight.indirectSpecular += vec3(11.0,0.055,0.009) * glow * uWetA * roadStrength
        * mix(0.28,1.0,puddle) * (0.1+2.8*scatter*scatter);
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
  const lights = Array.from({length: 4}, () => new THREE.PointLight(0xfff7ed, 0, 66, 2));
  scene.add(...lights);
  const lamps = reflection ? wetLights(reflection) : [];
  const head = new THREE.Vector3();
  return {
    lights,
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
      motion.update(nearby,subject,camera);

      lamps.forEach((lamp,i) => {
        if (!nearby[i]) { lamp.w = 0; return; }
        const { c, d } = nearby[i], dx = Math.cos(c.h), dz = -Math.sin(c.h);
        head.set(c.x-2.85*dx,0.35,-c.y-2.85*dz);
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
// Wheels share the chassis velocity. The road and kerbs keep camera motion.
export function motion(mobile = false) {
  const poses = () => Array.from({ length: 4 }, () => new THREE.Vector4());
  const current = poses(), previous = poses();
  const uniforms = { carNow: { value: current }, carThen: { value: previous }, carLand: { value: new Array(current.length).fill(0) }, carClimb: { value: new Array(current.length).fill(0) }, heat: {value:new THREE.Vector2()} };
  const ids = new Array(current.length);
  const old = poses();
  const slots = new Array(current.length);
  return {
    uniforms, shutter, maxTaps: mobile ? 14 : 32,
    glsl: `
      uniform vec4 carNow[4], carThen[4];
      uniform float carLand[4], carClimb[4];   // hills: the land under each car, seen from under the camera, and since the last frame
      // Leave the road in the camera frame, even under the front wing.
      // The lens can then reject foreground hits during a panning shot.
      bool vehiclePixel = false;
      vec4 priorSurface(vec4 world, bool canMove) {
        if (!canMove) return world;
        for (int i = 0; i < 4; i++) {
          vec4 a = carNow[i], b = carThen[i];
          vec2 p = world.xz - a.xy;
          vec2 local = vec2(dot(p,a.zw), dot(p,vec2(-a.w,a.z)));
          float high = world.y - carLand[i];
          if (high > 0.026 && high < 1.36 && abs(local.x + 0.13) < 3.04 && abs(local.y) < 1.025) {
            vehiclePixel = true;
            world.y -= carClimb[i];
            world.xz = b.xy + b.zw*local.x + vec2(-b.w,b.z)*local.y;
            break;
          }
        }
        return world;
      }`,
    update(nearby, subject, camera) {
      const under = camera ? landHeight(camera.position.x, camera.position.z) : 0;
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
        const land = landHeight(pose.x, pose.y);
        uniforms.carLand.value[i] = land - under;
        uniforms.carClimb.value[i] = land - landHeight(previous[i].x, previous[i].y);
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
  // Heat refraction grows with the path length close to hot tarmac.
  // Offset the exposure samples together, leaving temporal history stable.
  uniform vec2 heat;
  vec2 refractTrack(float depth, vec3 world) {
    if(!tripod || heat.x<0.001 || depth<42.0 || abs(world.y)>5.0) return vUv;
    float strength=heat.x*smoothstep(42.0,155.0,depth)*(1.0-smoothstep(0.2,5.0,abs(world.y)));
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
    float taps = clamp(ceil(span * 0.76 + radius * 3.0), 6.0, float(MAX_EXPOSURE_TAPS));
    vec2 seed = gl_FragCoord.xy + fract(jitter * 7.0) * 17.0;
    float xi = fract(52.982 * fract(dot(seed, vec2(0.06711, 0.00584))));
    float phase = xi * 6.283185;
    vec2 blade = vec2(cos(phase), sin(phase));
    vec3 sum = center * 0.3;
    float weight = 0.3;
    for (int i = 0; i < MAX_EXPOSURE_TAPS; i++) {
      if (float(i) >= taps) break;
      float at = (float(i) + xi) / taps;
      vec2 q = origin + velocity * (at - 0.5);
      // Decouple aperture position from shutter time. Rotate by the
      // golden angle, without calling sin/cos on every texture sample.
      q += disk * blade * sqrt(fract(at + 0.5 * float(i)));
      blade = mat2(-0.737369, 0.675490, -0.675490, -0.737369) * blade;
      // A bilinear tap straddling the silhouette can have positive
      // background depth but pick up the bright red LED next to it.
      // On a pan integrate discrete background texels, so depth sign
      // and radiance come from the same surface at every shutter time.
      vec4 tap = pan
        ? texelFetch(tDiffuse, clamp(ivec2(q*pixels), ivec2(0), size-ivec2(1)), 0)
        : texture2D(tDiffuse, q);
      if ((tap.a < 0.0) != car) continue;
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
export function trackside(track, offset, runs) {
  const cameras = [];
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
    cameras.push(new THREE.Vector3(x,h,-y));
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
  function blocked(p, car) {
    const dx=car.x-p.x,dy=car.y+p.z;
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
        if(s>0 && s<1 && t>=0 && t<=1 && p.y+(0.52-p.y)*s<4.26) return true;
      }
    }
    return false;
  }
  const center=new THREE.Vector3(), aim=new THREE.Vector3(), last=new THREE.Vector3();
  const framing=new THREE.Vector3(), pair=new THREE.Vector3(), delta=new THREE.Vector3();
  const velocity=new THREE.Vector3(), prediction=new THREE.Vector3(), bias=new THREE.Vector3();
  const error=new THREE.Vector3(), residual=new THREE.Vector3();
  let active=null, subject=null, partner=null, zoom=0;
  return (car,cars,pos,aspect,dt,reset=false) => {
    if(reset) active=null;
    const score=p=>p.distanceToSquared(pos)*(p===active ? 0.62 : 1);
    cameras.sort((a,b)=>score(a)-score(b));
    const station=cameras.find(p=>!blocked(p,car));
    if(!station) { active=null; return null; }
    const cut=active!==station || subject!==car.id;
    active=station; subject=car.id;
    if(cut) partner=null;
    const distance=station.distanceTo(pos);
    const vx=Math.cos(car.h||0),vz=-Math.sin(car.h||0),speed=car.v||0;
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
    const lead=Math.min(0.59,speed*0.008)*(0.73+0.27*across);
    // The operator anticipates the car's motion, then a slightly
    // underdamped fluid head corrects for a brake, slide or changing pair.
    // Solve the second-order response to a moving target analytically so
    // a steady pass has the same framing at 30 and 60 Hz.
    prediction.set(vx*speed,0,vz*speed);
    center.copy(pos).add(framing).setY(0.71+0.13*smooth(distance,25,130));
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
    const halfHeight=Math.max(2.48,(4.39+0.39*across+0.55*span)/Math.max(aspect,0.2));
    const size=halfHeight*(0.925+0.39*smooth(distance,23,101));
    const radial=((pos.x-station.x)*vx+(pos.z-station.z)*vz)*speed/Math.max(1,distance);
    const ahead=distance+clamp(radial*0.072,-0.14*distance,0.12*distance);
    // Zoom motors move through a ratio of focal lengths. Begin opening
    // a fraction early before a close pass so the car stays in frame.
    const desired=clamp(size/Math.max(0.1,ahead),Math.tan(Math.PI/240),Math.tan(85*Math.PI/360));
    const lens=Math.tan(zoom*Math.PI/360);
    const ratio=cut ? desired : lens*Math.exp(Math.log(desired/lens)*-Math.expm1(-dt*8.7));
    zoom=Math.atan(ratio)*360/Math.PI;
    const minimum=2*Math.atan2((4.23+span*0.5)/Math.max(aspect,0.2),distance)*180/Math.PI;
    zoom=Math.max(zoom,Math.min(85,minimum));
    return {station,target:aim,fov:zoom,cut};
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
  uniform sampler2D visor;
  uniform vec2 sourcePixel;
  float grain(vec2 p) {
    return fract(52.982 * fract(dot(p,vec2(0.06711,0.00584))));
  }
  // Inverse radial distortion for compact on-car lenses. Hold the four
  // corners inside the sensor and use the same coordinates for all taps.
  vec2 opticalUv(vec2 uv) {
    vec2 p=uv-0.5;
    vec2 image=2.0*p*normalize(vec2(aspect,1.0));
    return 0.5+p*(1.0-barrel*(1.0-dot(image,image)));
  }
  vec3 sharpen(vec3 rgb, vec2 imageUv) {
    vec2 p=vec2(sourcePixel.x,0.0), q=vec2(0.0,sourcePixel.y);
    vec3 a=texture2D(tDiffuse,imageUv-p).rgb, b=texture2D(tDiffuse,imageUv+p).rgb;
    vec3 c=texture2D(tDiffuse,imageUv-q).rgb, d=texture2D(tDiffuse,imageUv+q).rgb;
    vec3 lo=min(min(a,b),min(c,d)), hi=max(max(a,b),max(c,d));
    float contrast=dot(hi-lo,vec3(0.25,0.5,0.25));
    vec3 detail=rgb-0.25*(a+b+c+d);
    // Lens registration drifts by a fraction of a pixel at the edge.
    // Reuse the sharpening taps and soften high-contrast silhouettes.
    vec2 field=2.0*vUv-1.0;
    vec3 slope=(b-a)*field.x+(d-c)*field.y;
    rgb+=slope*vec3(0.062,0.0,-0.076)*dot(field,field);
    // Preserve local luminance while rolling off colour detail above
    // the chroma sampling frequency, particularly on fine sponsor print.
    vec3 luma=vec3(dot(detail,vec3(0.2126,0.7152,0.0722)));
    float sharp=0.35-0.58*smoothstep(0.14,0.71,contrast);
    return clamp(rgb+sharp*luma-0.46*(detail-luma),0.0,1.0);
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
    // Very small output noise, independent of temporal accumulation.
    scene+=vec3(0.012,0.014,0.019)*exp(-max(scene,vec3(0.0))*7.0);
    vec3 headroom=max(scene-0.938,vec3(0.0));
    scene-=headroom*headroom/(0.33+headroom);
    float noise=grain(gl_FragCoord.xy+fract(sensorTime)*174.0)-0.5;
    return scene+noise*mix(0.019,0.007,smoothstep(0.0,0.7,scene.g));
  }`;
