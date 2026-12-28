// Driver motion and finish for the rigid helmet, visor and visor strip.
import * as THREE from "three";
import { nearbyGLSL } from "./local-light.js";
import { skyField, cloudPhotoGLSL } from "./cycle.js";

export function seatDriver(m,trim,print,seed,wet,time) {
  // The shell, visor and visor strip are independent materials. Rotate
  // their common frame around the neck, leaving the shared geometry alone.
  m.head=new THREE.Group();
  m.head.position.set(-0.085,0.635,0);
  m.parts.head=new THREE.Group();
  m.parts.head.position.copy(m.head.position).negate();
  // The visor and crown move together about the base of the helmet.
  // Seat the collar inside the opening with clearance below the hoop.
  m.head.position.y+=0.014;
  m.head.scale.set(1.045,1.015,1.095);
  m.body.add(m.head);
  m.head.add(m.parts.head);
  faceShield(m.mats,print,seed,trim,m.probe,m.body);
  helmet(m.mats,wet,m.airSpeed,time,print,m.stint,trim,m.probe,m.body);
}

export function driverPose(m,car,dt) {
  // Look into the bend, then ease back to centre as the driver unwinds
  // the wheel. Pitch with braking independently of the sprung camera.
  if(m.lod!==0)return;
  const a=1-Math.exp(-dt*8);
  const head=m.head.rotation;
  const turn=Math.tanh((car.str || 0)*4.2);
  // Eyes lead the bend. The driver's neck resists the load on the
  // helmet, with a little lateral travel between the cockpit pads.
  // Use the same smoothed acceleration as the dampers. A steering
  // correction on a straight should not throw the head sideways.
  const lateral=m.turn || 0, braking=m.braking || 0;
  head.y+=(turn*.235+.06*Math.tanh(m.yaw || 0)-head.y)*a;
  head.x+=(.126*lateral-.084*turn-head.x)*a;
  head.z+=(-.063*braking-.034*(car.brk || 0)+.009*(car.thr || 0)-head.z)*a;
  m.head.position.z+=(.018*lateral-m.head.position.z)*a;
}

// Keep the helmet shell, visor and brow strip in the same head rig.
// Mirror coatings reflect a different band of sky at oblique angles.
function faceShield(mats,print,seed,trim,probe,body) {
  const films=[0xff983e,0x70addb,0xef692d,0x78cebf,0xc3a4db,0xacb4b9];
  mats.shield=new THREE.MeshStandardMaterial({
    color:trim?.visor ?? films[seed%films.length],roughness:.087,metalness:.985,envMapIntensity:1.05,
  });
  mats.shield.onBeforeCompile=shader=>{
    headReflection(shader,trim,probe,body,mats.pal);
    shader.fragmentShader=shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      float angle=1.-clamp(dot(normalize(vNormal),normalize(vViewPosition)),0.,1.);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.brg,.5*smoothstep(.16,.84,angle));
      diffuseColor.rgb*=.82+.18*angle;
    `).replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
      reflectedLight.indirectSpecular=headReflection(vViewPosition,normal,
        material.roughness,material.specularColor,reflectedLight.indirectSpecular);
    `);
  };
  mats.brow=new THREE.MeshStandardMaterial({color:trim?.split ? 0xdc1421 : 0x11151c,roughness:.29});
  mats.brow.onBeforeCompile=shader=>{
    shader.uniforms.browLogo=print;
    shader.uniforms.blueStrip={value:trim?.papaya ? 1 : 0};
    shader.uniforms.visorTape={value:trim?.bull ? 1 : 0};
    shader.uniforms.browExtent={value:trim?.split ? .198 : .4};
    shader.vertexShader="varying vec3 capPos;\n"+shader.vertexShader.replace(
      "#include <begin_vertex>","#include <begin_vertex>\n capPos=position;");
    shader.fragmentShader="varying vec3 capPos; uniform sampler2D browLogo; uniform float browExtent,blueStrip,visorTape;\n"+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        // Follow the curved upper seal. The front badge spans about
        // 3 cm between the two temples on the red strip.
        float azimuth=atan(capPos.z,capPos.x+.045);
        float arch=.7485+.007*smoothstep(.03,.112,abs(capPos.z));
        vec2 uv=vec2(.5-azimuth*browExtent,.125+(arch-capPos.y)*13.);
        uv=clamp(uv,vec2(.003,.003),vec2(.997,.247));
        if(visorTape>.5) {
          // Independent visor tape, with its own gutter. Leave the
          // end stops and tear-off tabs in black.
          vec2 span=vec2((capPos.y-arch)*951.,-azimuth*49.);
          uv=(vec2(242.,173.)+clamp(span,vec2(-9.,-38.),vec2(9.,38.)))/vec2(512.,256.);
        }
        vec4 ink=texture2D(browLogo,uv);
        vec3 tape=mix(vec3(.011,.191,.62),vec3(.89,.93,.97),1.-smoothstep(.51,.56,abs(azimuth)));
        diffuseColor.rgb=mix(diffuseColor.rgb,tape,blueStrip);
        diffuseColor.rgb=diffuseColor.rgb*(1.-ink.a)+ink.rgb;
      `);
  };
}

// Reflect the near side of the cockpit on the driver's lacquer.
// The screen trace skips every moving surface. Intersect the reflection
// with the sprung hoop and the lip of the tub in the body's own frame.
const cockpitReflection=`
  uniform mat4 bodyFrame;
  uniform vec3 railPaint, tubPaint;
  vec4 cockpit(vec3 p,vec3 d,float spread) {
    vec4 result=vec4(0.0);
    if(d.y<-.06) {
      float t=(.668-p.y)/d.y;
      vec2 hit=p.xz+d.xz*t;
      float w=.004+spread*max(.0,t);
      float edge=min(.23-abs(hit.y),.5-hit.x);
      float rail=1.-smoothstep(-w,w,abs(edge+.032)-.045);
      float mask=smoothstep(.0,.065,t)*(1.-smoothstep(-w,w,edge-.011));
      float cowl=1.-smoothstep(.39,.65,abs(hit.y));
      result=vec4(mix(vec3(.018),tubPaint,cowl*rail)*probeLight,1.)*mask;
    }
    // The origin sits inside the halo in plan. Take the positive
    // intersection with the ellipse, then test the height of the tube.
    vec2 scale=vec2(1./.456,1./.236);
    vec2 q=(p.xz+vec2(.02,0.))*scale,u=d.xz*scale;
    float a=max(.0001,dot(u,u)),b=dot(q,u);
    float t=(sqrt(max(0.,b*b+a*(1.-dot(q,q))))-b)/a;
    vec3 hit=p+t*d;
    float height=.914-.246*smoothstep(-.174,.236,-hit.x);
    float angle=abs(dot(d.xz,normalize((q+u*t)*scale+vec2(1.e-8))));
    float across=abs(height-hit.y)*angle/max(.001,length(vec2(angle,d.y)));
    float w=.005+1.32*spread*t;
    float rail=(1.-smoothstep(.031-w,.031+w,across))*smoothstep(-.24,-.192,hit.x)
      *smoothstep(.012,.18,angle);
    rail*=smoothstep(0.,.025,t)*min(1.,.031/w);
    float side=clamp(.48+(height-hit.y)*11.,0.,1.);
    vec3 coating=mix(vec3(.018),railPaint,side);
    return mix(result,vec4(probeLight*coating,1.0),rail);
  }
`;

// The curved shield and the lacquered shell see the same sky, cockpit
// and passing cars. Only the coating and its Fresnel response differ.
function headReflection(shader,trim,probe,body,pal) {
  Object.assign(shader.uniforms,skyField,probe);
  if(probe)Object.assign(shader.uniforms,{
    bodyFrame:{value:body.matrixWorld},
    railPaint:{value:new THREE.Color(trim?.hoop || 0x21232a)},
    tubPaint:{value:pal.primary}
  });
  shader.fragmentShader=cloudPhotoGLSL+(probe ? nearbyGLSL+cockpitReflection : "")+`
    vec3 headReflection(vec3 eye,vec3 n,float roughness,vec3 f0,vec3 fallback) {
      vec3 v=normalize(eye);
      vec3 ray=reflect(-v,n)*mat3(viewMatrix);
      float spread=max(.6*roughness*roughness,min(.13,.36*length(fwidth(ray))));
      vec3 fresnel=mix(f0,vec3(1.),pow(1.-clamp(dot(v,n),0.,1.),5.));
      vec3 result=fallback;
      if(photoWeight>.0 && ray.y>.02) {
        vec3 dome=daylightField(ray,clamp(log2(340.0*spread),1.,7.));
        result=mix(result,dome*fresnel,photoWeight*smoothstep(.02,.23,ray.y));
      }
      ${probe ? `
        if(trackStation.w>1.5) {
          vec3 bounced;
          vec3 worldPoint=cameraPosition-eye*mat3(viewMatrix);
          vec4 light=localRadiance(worldPoint,ray,spread,n*mat3(viewMatrix),bounced);
          result=result*(1.-light.a)+light.rgb*fresnel;
          vec3 localPoint=(worldPoint-bodyFrame[3].xyz)*mat3(bodyFrame);
          vec4 nearHit=cockpit(localPoint,ray*mat3(bodyFrame),spread);
          result=result*(1.-nearHit.a)+nearHit.rgb*fresnel;
        }` : ""}
      return result;
    }
  `+shader.fragmentShader;
}

function helmet({ helmet, pal }, wet, speed, time, print, stint, trim, probe, body) {
  // A second colour on the shell reads through the halo even when
  // the driver is too distant to resolve the number on the crown.
  if(trim) {
    helmet.color.set(trim.shell);
    helmet.defines.PW_GP_PRINT=1;
  }
  else helmet.color.copy(pal.primary).multiplyScalar(0.65);
  helmet.metalness = 0.08;
  helmet.roughness = 0.44;
  helmet.clearcoat = 0.88;
  helmet.clearcoatRoughness = trim?.style===2 ? .218 : .105;
  helmet.onBeforeCompile = shader => {
    shader.uniforms.trim = {value:new THREE.Color(trim?.flash ?? (stint.value.w<0.5 ? 0xffe633 : 0xe4f4fd))};
    shader.uniforms.racePrint = print;
    shader.uniforms.headSeed = {value:stint.value.w};
    shader.uniforms.shellDesign = {value:trim?.style ?? 0};
    shader.vertexShader = "varying vec3 shell;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n shell=position;");
    shader.fragmentShader = "uniform vec3 trim; uniform sampler2D racePrint; uniform float headSeed, shellDesign; varying vec3 shell;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        // Carry the scallop down the side of the shell. Keep the small
        // sponsor mark inside the coloured rim, even at full steering lock.
        vec3 dark=vec3(0.009,0.012,0.018);
        float footprint=length(fwidth(shell));
        float details=1.0-smoothstep(0.001,0.005,footprint);
        float w=clamp(footprint*.41,.00024,.027);
        float t=shell.x+0.085;
        float edge=abs(shell.z)-.064-.014*cos(32.0*t+2.4*headSeed)-.016*t;
        float brow=abs(shell.y-.736+.026*cos(19.0*shell.x));
        float sweep=edge+.017*cos(21.0*t)+.007*sin(12.0*shell.y);
        diffuseColor.rgb=mix(diffuseColor.rgb,trim,1.0-smoothstep(.013-w,.013+w,abs(edge-.01)));
        float blade=1.0-smoothstep(.014-w,.014+w,abs(sweep-.022));
        diffuseColor.rgb=mix(diffuseColor.rgb,dark,.90*blade);
        float border=min(abs(sweep-.007),abs(edge+.007));
        float pin=(1.0-smoothstep(.0006-w,.0006+w,border))*min(1.0,.0018/w);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.85,.88),max(pin,1.0-smoothstep(.006-w,.006+w,brow)));
        diffuseColor.rgb=mix(diffuseColor.rgb,trim,
          (1.0-smoothstep(.001-w,.001+w,abs(sweep-.011)))*min(1.0,.003/w));
        #ifdef PW_GP_PRINT
          // Paint the colour boundaries on the surface. The upper
          // and lower markings share one continuous edge at the ear.
          if(shellDesign>0.5 && shellDesign<2.5) {
            bool flag=shellDesign>1.5;
            float arch=shell.y-.787-.017*smoothstep(-.063,.058,t)
              +.018*smoothstep(.080,.104,t);
            float trail=t+.55*(shell.y-.75);
            float zig=.006*smoothstep(-.005,.001,trail+.021)
                     -.009*smoothstep(.002,.009,trail-.043);
            float top=arch+zig;
            float upper=smoothstep(-w,w,top);
            vec3 racing=vec3(.87,.005,.013);
            vec3 deep=vec3(.173,.002,.012);
            vec3 crown=flag ? vec3(.013,.017,.027) : dark;
            vec3 base=mix(racing,crown,upper);
            float equator=abs(shell.y-.733-.081*t+zig);
            float pin=abs(equator-.016);
            vec3 stripe=flag ? trim : deep;
            base=mix(base,stripe,1.-smoothstep(.014-w,.014+w,equator));
            base=mix(base,flag ? deep : vec3(.9),.91*(1.-smoothstep(.0008-w,.0008+w,pin)));
            float lip=abs(top+.018);
            base=mix(base,flag ? vec3(.014,.011,.014) : deep,
                     .78*(1.-smoothstep(.002-w,.002+w,lip)));
            float width=abs(shell.z)-(.022+.018*smoothstep(-.026,.074,t));
            if(flag) {
              // The red centre panel widens above the visor. Double
              // pinstripes turn down onto the side panels behind it.
              float flash=smoothstep(.038,.069,t);
              float rim=abs(width);
              base=mix(base,racing,flash*(1.-smoothstep(-w,w,width)));
              base=mix(base,dark,flash*(1.-smoothstep(.001-w,.001+w,rim)));
              float branch=abs(shell.z)-.063+.76*(t-.007);
              float flank=abs(shell.z)-.092+.17*(t+.021);
              float key=max(branch+.010,-flank-.01);
              float returnEdge=min(abs(key),abs(key-.004));
              float tail=upper*smoothstep(-.116,-.05,t)*(1.-smoothstep(.025,.059,t));
              base=mix(base,racing,tail*(1.-smoothstep(-w,w,key)));
              base=mix(base,deep,tail*(1.-smoothstep(.00052-w,.00052+w,returnEdge)));
              // The Spanish band bridges the two red fields on the
              // rear shell, folding down at the visor hardware.
              float fold=.016*smoothstep(-.023,.005,t)-.009*smoothstep(.01,.026,t);
              float flagEdge=abs(shell.y-.729-.10*t-fold)-.022;
              float widthFade=1.-smoothstep(.012,.042,t);
              base=mix(base,trim,widthFade*(1.-smoothstep(-w,w,flagEdge)));
              base=mix(base,deep,widthFade*(1.-smoothstep(.001-w,.001+w,abs(flagEdge))));
              float foil=abs(shell.y-.774+.074*t+.12*fold);
              base=mix(base,trim,widthFade*(1.-smoothstep(.0012-w,.0012+w,foil)));
            } else {
              // A single rounded pinstripe follows the crown around
              // both intakes. End the centre ribbon against the pin,
              // leaving the rear script on exposed black lacquer.
              vec2 inset=vec2(abs(shell.z)-.058,-.019-t+4.1*shell.z*shell.z);
              float frame=min(max(inset.x,inset.y),0.)+length(max(inset,0.))-.008;
              float stripeEdge=abs(shell.z)-.023+.004*smoothstep(-.026,.086,t);
              vec3 ribbon=mix(racing,vec3(.007,.37,.166),step(0.,shell.z));
              float piping=min(abs(stripeEdge+.00068)-.00068,abs(shell.z)-.0069);
              float white=1.-smoothstep(-w,w,piping);
              ribbon=mix(ribbon,vec3(.96,.96,.89),white);
              base=mix(base,ribbon,upper*(1.-smoothstep(-w,w,max(frame,stripeEdge))));
              float line=(1.-smoothstep(.0007-w,.0007+w,abs(frame)))*min(1.,.0014/w);
              base=mix(base,vec3(1.,.78,.048),upper*line);
            }
            diffuseColor.rgb=base;
          } else if(shellDesign>5.5) {
            // The two lacquered side panels wrap back under the
            // collar. Continue the crown ribbon around both vents.
            float rail=abs(shell.z)-.038-.023*smoothstep(-.09,.069,t);
            float flash=shell.y-.767+.11*t+.023*smoothstep(-.04,.018,t);
            float seam=min(abs(rail),abs(flash-.026));
            vec3 field=mix(diffuse,trim,smoothstep(-w,w,rail)*smoothstep(-w,w,flash));
            float rim=1.-smoothstep(.006-w,.006+w,abs(flash));
            field=mix(field,vec3(.74,.009,.018),rim);
            float edge=1.-smoothstep(.0014-w,.0014+w,seam);
            diffuseColor.rgb=mix(field,vec3(.93,.78,.53),edge*min(1.,.003/w));
          } else if(shellDesign>3.5) {
            // The crown is blue, with yellow sides and a narrow band
            // folded around the edge of the visor. The stepped border
            // tracks the vent on either temple.
            float rim=shell.y-.777+.019*smoothstep(.068,.131,t);
            float stripe=abs(shell.z)-.074+.010*smoothstep(.062,.125,t);
            float frame=max(stripe,.009-rim);
            float pip=1.-smoothstep(.0015-w,.0015+w,abs(frame));
            vec3 field=mix(diffuseColor.rgb,trim,smoothstep(-w,w,frame));
            field=mix(field,dark,pip*min(1.,.004/w));
            diffuseColor.rgb=mix(diffuseColor.rgb,field,smoothstep(-w,w,rim));
          } else if(shellDesign>2.5) {
            float flank=abs(shell.z);
            float line=flank-.036-.017*sin(48.*t+1.2)-.022*sin(84.*t+32.*flank);
            float wash=smoothstep(.014,.044,flank);
            float stroke=1.-smoothstep(.008-w,.008+w,abs(line));
            float trace=1.-smoothstep(.0015-w,.0015+w,abs(line-.014));
            diffuseColor.rgb=mix(diffuseColor.rgb,dark,wash*max(stroke,trace));
          }
        #endif
        // A thin dark band around the rear exhaust vents below the crest.
        float lip=abs(shell.x+.170-.056*smoothstep(.0,.094,abs(shell.z)));
        diffuseColor.rgb=mix(diffuseColor.rgb,dark,.78*(1.0-smoothstep(.0045-w,.0045+w,lip)));
        vec2 crown=vec2(shell.z,-t-0.012);
        vec2 mark=vec2(112.0,192.0)+crown*vec2(1500.0,1240.0);
        vec4 ink=texture2D(racePrint,mark/vec2(512.0,256.0));
        if (abs(crown.x)<0.073 && abs(crown.y)<0.051 && shell.y>0.816)
          diffuseColor.rgb=diffuseColor.rgb*(1.0-ink.a)+ink.rgb;
        #ifdef PW_GP_PRINT
        // The nose of the shell curves away above the visor. Unroll
        // it onto the small frontal tile without stretching the temples.
        if(shellDesign==3. || shellDesign>=5.) {
          float theta=atan(-shell.z,t);
          vec2 face=vec2(theta*23.8,(.811-shell.y)*560.);
          vec2 uv=(vec2(471.,170.)+clamp(face,vec2(-35.,-38.),vec2(35.,38.)))/vec2(512.,256.);
          vec4 band=texture2D(racePrint,uv);
          float mask=(1.-smoothstep(1.25,1.48,abs(theta)))
            *smoothstep(.741,.762,shell.y)*(1.-smoothstep(.853,.877,shell.y));
          diffuseColor.rgb=mix(diffuseColor.rgb,band.rgb,mask*band.a);
        }
        // A single horizontal strip reads forward on both temples.
        // Its wrap ends at the visor seal and the two rear vents.
        vec2 side=vec2(sign(shell.z)*(shell.x+.088),.782-shell.y);
        vec2 strip=(vec2(366.,235.)+side*vec2(1080.,926.))/vec2(512.,256.);
        vec4 logo=texture2D(racePrint,strip);
        bool sideLabel=(shellDesign!=3. && shellDesign<5.) || t<.03;
        if(sideLabel && abs(side.x)<.118 && abs(side.y)<.020 && abs(shell.z)>.065)
          diffuseColor.rgb=diffuseColor.rgb*(1.-logo.a)+logo.rgb;
        #endif
        // Printed colours describe the enamel under the clear resin.
        float enamel=shellDesign==3. || shellDesign==5. ? .8 : (shellDesign==2. ? .68 : .59);
        diffuseColor.rgb*=shellDesign==6. ? .721 : enamel;
        vec2 intake=vec2(abs(shell.z)-0.057,shell.x+0.043);
        float vent=length(intake*vec2(2.5,1.0));
        if (shell.y>0.806) {
          diffuseColor.rgb=mix(diffuseColor.rgb,dark,1.0-smoothstep(0.011,0.014,vent));
          diffuseColor.rgb+=vec3(.064)*details*(1.0-smoothstep(0.0,0.0016,abs(vent-0.014)));
        }`);
    headReflection(shader,trim,probe,body,pal);
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
        clearcoatSpecularIndirect=headReflection(vViewPosition,clearcoatNormal,
          material.clearcoatRoughness,vec3(.04),clearcoatSpecularIndirect);
        // The shell and its lacquer share one air interface.
        reflectedLight.directSpecular*=.08;
        reflectedLight.indirectDiffuse*=.76;
        reflectedLight.indirectSpecular*=.085;`);
    if (!time) return;
    Object.assign(shader.uniforms,{shellWater:wet,shellSpeed:speed,shellTime:time});
    // Map beads in the helmet frame so the edge of the crown stays wet
    // through a camera cut. Airflow pulls the larger beads towards the rear.
    shader.fragmentShader = "uniform float shellWater, shellSpeed, shellTime;\n"+shader.fragmentShader
      .replace("#include <roughnessmap_fragment>",`#include <roughnessmap_fragment>
        vec2 film=vec2(shell.x,shell.z+0.52*shell.y)*94.0;
        float resolved=1.0-smoothstep(0.35,1.4,length(fwidth(film)));
        vec2 cell=floor(film);
        float seed=fract(52.982*fract(dot(cell,vec2(0.06711,0.00584))));
        float travel=fract(shellTime*(0.28+0.9*seed)+seed*13.1);
        vec2 local=fract(film)-0.5;
        local.x+=(travel*travel-0.42)*shellSpeed*0.45;
        local.y+=0.29*sin(76.0*seed);
        local.x*=1.0-0.52*shellSpeed;
        float water=resolved*shellWater*smoothstep(0.22,0.48,seed)*
          (1.0-smoothstep(0.062,0.13+0.096*seed,length(local)))*
          smoothstep(0.0,0.1,travel)*(1.0-smoothstep(0.7,1.0,travel));
        roughnessFactor=mix(roughnessFactor,0.09,water);
        diffuseColor.rgb*=1.0-0.38*water;
        totalEmissiveRadiance+=water*vec3(0.53,0.64,0.74)*smoothstep(0.01,0.13,local.y-local.x);`);
  };
}
