// Surface detail shared by the NOVA race cars. All masks are evaluated in
// car space. Neither a camera cut nor a LOD transition moves a paint chip.
import * as THREE from "three";
import { bridgeDrop, rearSlope, rearNeutral } from "./bodywork.js";

let rubber;
const prints=new Map();
let panelAtlas;
// Shared by all liveries. Use a neutral slope until the lossless map
// arrives. On smaller devices keep the analytic seams and fasteners.
export function loadPanels() {
  if(panelAtlas) return;
  panelAtlas={value:null};
  new THREE.TextureLoader().load("/assets/car_nova_panels.webp",map=>{
    map.flipY=false;
    map.anisotropy=4;
    panelAtlas.value=map;
  });
}

// Store the sparse impacts in a mipmapped texture. Step functions over
// fractal noise alias badly on a long lens. R = rubber transfer, G = cuts
// through paint, B = dry grit. Randomise projection per car, not per frame.
function transferMap() {
  if (rubber) return rubber;
  const n = 512, pixels = new Uint8Array(n*n*4);
  let seed = 9135;
  const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0) / 4294967296);
  function dab(x,y,r,stretch,angle,channel,strength) {
    const length = Math.ceil(r*stretch), width = Math.ceil(r+length*Math.abs(angle));
    for (let i=-length; i<=length; i++) for (let j=-width; j<=width; j++) {
      const u = i/(r*stretch), v = (j-i*angle)/r;
      const w = Math.min(1,1.7*(1-u*u-v*v));
      if (w<=0) continue;
      const p = 4*(((y+j)&511)*n + ((x+i)&511)) + channel;
      pixels[p] = Math.max(pixels[p],255*w*strength);
    }
  }
  for (let i=0; i<2950; i++) {
    const x = random()*n, y = random()*n;
    const radius = 0.65+Math.pow(random(),5)*2.55;
    const slope = (random()-0.54)*0.36;
    dab(x,y,radius,1+random()*1.5,slope,0,0.53+random()*0.47);
    // Short tails and satellite marks follow the shear over the panel.
    if (radius>1.7) for (let k=0;k<5;k++) {
      const d = radius*(0.5+random()*6);
      dab(x-d,y-d*slope+random()*5-2.5,0.74+random(),1+random()*3,slope,0,random()*0.83);
    }
  }
  for (let i=0;i<215;i++) dab(random()*n,random()*n,0.7+random()*0.9,1+18*random(),(random()-0.5)*0.21,1,0.3+random()*0.7);
  for (let i=0;i<8000;i++) dab(random()*n,random()*n,0.7+random(),1+random(),0,2,random());
  // The fourth channel holds the small-scale, isotropic part of the
  // surface relief. Mip filtering removes it as the car recedes.
  for (let i=3;i<pixels.length;i+=4) pixels[i]=255*random();
  rubber = new THREE.DataTexture(pixels,n,n,THREE.RGBAFormat);
  rubber.wrapS = rubber.wrapT = THREE.RepeatWrapping;
  rubber.generateMipmaps = true;
  rubber.magFilter = THREE.LinearFilter;
  rubber.minFilter = THREE.LinearMipmapLinearFilter;
  rubber.anisotropy = 4;
  rubber.needsUpdate = true;
  return rubber;
}

export function layer(material, name, apply) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => name+"-"+key;
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this,shader,renderer);
    apply(shader);
  };
}

// Parameterise the halo by distance along the tube and angle about its
// tangent. Both eyes of a camera facing forward see upright lettering.
const haloTrim=`
  vec3 p=bodyPoint;
  float arc=p.x-0.49*abs(p.z);
  float arcPixel=clamp(fwidth(arc)*0.64,0.00015,0.028);
  float haloFinish=0.;
  if (p.x > -0.327 && p.x < 0.815 && p.y>0.692 && (p.x > -0.205 || abs(p.z)>0.249)) {
    float edge=abs(arc-0.305);
    float fade=smoothstep(0.69,0.731,p.y);
    haloFinish=fade;
    // Keep the junction continuous. Projected body graphics otherwise
    // cross the nose of the tube and leave slivers of unrelated paint.
    vec3 colour=vec3(0.022,0.024,0.028);
    // Coloured fairings cover the outer crown. Exposed carbon remains
    // inside the hoop and at the foot of the centre post.
    float facing=dot(pn.xz,normalize(vec2(0.25+1.22*p.x,sign(p.z)+0.001)));
    float lacquer=smoothstep(rimCoat.w-.06,rimCoat.w+.06,facing)*smoothstep(-0.58,-0.28,pn.y)
      *smoothstep(0.715,0.762,p.y);
    #ifdef PW_GP_PRINT
      // The SF24 has a black cockpit face and a red outer fairing.
      // Split on the moulded crest so the white T-cam stripe ends
      // before the leading edge, regardless of the viewing angle.
      float side=abs(p.z);
      float crest=p.x-.4835+side*(.514+4.84*side);
      float outer=abs(rimCoat.w)<1. ? smoothstep(-arcPixel,arcPixel,crest)
        *(1.-smoothstep(.079,.103,side)) : 0.;
      lacquer=max(lacquer,outer*smoothstep(.71,.791,p.y));
    #endif
    colour=mix(colour,rimCoat.rgb*0.62,lacquer);
    #ifndef PW_GP_PRINT
      float bandMask=1.0-smoothstep(0.018-arcPixel,0.018+arcPixel,edge);
      float pin=1.0-smoothstep(0.0013-arcPixel,0.0013+arcPixel,abs(edge-0.022));
      colour=mix(colour,cPri,bandMask);
      colour=mix(colour,vec3(0.43),pin*min(1.0,0.0026/arcPixel));
    #endif
    // Keep the upright and its two junctions in satin carbon.
    float angle=atan(-facing,pn.y);
    // Joint collars with a narrow anodised edge and exposed fasteners.
    float band=abs(arc+0.301);
    if (band<0.021) colour=vec3(0.027);
    if (abs(band-0.02)<0.002) colour=vec3(0.32);
    float screw=length(vec2(band,(angle-0.85)*0.036));
    if(screw<0.006) colour=vec3(screw<0.003 ? 0.023 : 0.43);
    // Follow the tows around the tube. A two-over-two twill has a
    // diagonal rib. Integrate both directions over the pixel, including
    // the turn around the underside where the fibres foreshorten.
    vec2 tow=vec2(arc+.035*angle,arc-.035*angle)*1490.;
    vec2 weave=cos(tow)*(1.-smoothstep(vec2(.93),vec2(3.1),fwidth(tow)));
    colour*=1.045+dot(weave,vec2(.106,.046))*(1.-.71*lacquer);
    #ifdef PW_GP_PRINT
      // Elliptical coordinates on the bridge. Measured from the
      // unloaded tube, the top of each section rolls towards the
      // driver at the ends of the stays. Use the same chart on both
      // sides of a split normal and on both levels of the mesh.
      // Lay out the split crown print on the unbent surface.
      float bridgeY=p.y;
      if(abs(rimCoat.w)<1.)bridgeY+=${bridgeDrop}*smoothstep(.04,.328,p.x)
        *smoothstep(.764,${(.848-bridgeDrop).toFixed(4)},p.y);
      vec2 oval=vec2((p.x+.020)/.456,abs(p.z)/.236);
      float a=atan(oval.y,oval.x);
      float rim=length(oval);
      float sweep=oval.y/max(.1,rim);
      float transverse=.84*(bridgeY-.90)+(.25-.082*sweep*sweep)*(rim-1.);
      float path=.0337+a*(-.09136+a*(-.04027+a*(.17377-.07662*a)));
      // Across the centre post the cap is straight, with a small
      // ridge at the joint. Use one plane across the entire insert.
      float front=(.916-bridgeY-.24*(p.x-.46))-.027*smoothstep(.048,.134,abs(p.z));
      float u=sign(p.z)*mix(467.*abs(p.z),a*(82.+16.77*a*a),smoothstep(.064,.157,abs(p.z)));
      // Wrap the centre sponsor over the wider SF-24 insert without
      // stretching the disc, fading into the shoulder artwork.
      if(abs(rimCoat.w)<1.)u+=13.1*p.z/length(vec2(p.z,.061))*(1.-smoothstep(.067,.22,abs(p.z)));
      float v=mix(887.*front,924.*(path-transverse),smoothstep(.36,.93,a));
      if(p.x>.548)v=40.;
    #else
      float u=sign(p.z)*(0.067-arc)*1280.0;
      float v=sign(p.z)*(angle-0.76)*47.0;
    #endif
    // Keep the texture footprint continuous through the edge of a
    // printed strip. The stencil is antialiased independently of the ink.
    vec2 local=vec2(u,v);
    vec2 dx=dFdx(local),dy=dFdy(local);
    #ifdef PW_GP_PRINT
      if(splitLabel>.5) {
        // Opposite faces read in opposite directions. Evaluate each
        // footprint before switching charts, or the full row of decals
        // bleeds through the seam at the top of the facing.
        vec2 sponsor=vec2((sign(p.z)*.108-p.z)*532.,-22.+(.911-p.y)*542.);
        vec2 sx=dFdx(sponsor),sy=dFdy(sponsor);
        float roll=p.x-.509+side*(1.+2.75*side);
        if(roll>.004 && side<.183) {
          local=sponsor;
          dx=sx;
          dy=sy;
          if(local.y> -14. || abs(local.x)>14.)local.y=40.;
        } else if(local.y< -12.)local.y=40.;
      }
    #endif
    vec2 width=clamp(.5*(abs(dx)+abs(dy)),.15,2.);
    vec2 mask=1.-smoothstep(vec2(254.,30.)-width,vec2(254.,30.)+width,abs(local));
    float coverage=mask.x*mask.y;
    #ifdef PW_GP_PRINT
      coverage*=1.-outer;
      // The separate forward badge sits high on the rolled lip. The
      // print faces the other way here. Only its white border carries
      // around the disc, leaving the rest of the fairing uncovered.
      vec2 badge=vec2(-395.*p.z,1420.*(.925-bridgeY+.134*(p.x-.521)));
      vec2 bx=dFdx(badge),by=dFdy(badge);
      float radius=length(badge/vec2(13.35,17.25));
      float aa=clamp(.57*fwidth(radius),.016,.57);
      float disc=outer*(1.-smoothstep(1.1-aa,1.1+aa,radius));
      if(disc>.001) {
        local=badge;
        dx=bx;
        dy=by;
        coverage=disc;
      }
    #endif
    if(coverage>.001) {
      #ifdef PW_GP_PRINT
        vec2 mark=vec2(256.,32.)+local;
      #else
        vec2 mark=vec2(256.0,p.z<0.0?32.0:96.0)+local;
      #endif
      const vec2 unit=vec2(1./512.,1./256.);
      vec4 decal=textureGrad(chassisPrint,mark*unit,dx*unit,dy*unit)*coverage;
      // Reduce the print at grazing angles where it foreshortens into
      // a bright, broken line on the underside of the tube.
      float facingEye=max(0.0,dot(normalize(vNormal),normalize(vViewPosition)));
      colour=mix(colour,colour*(1.0-decal.a)+decal.rgb,smoothstep(0.12,0.52,facingEye));
    }
    diffuseColor.rgb=mix(diffuseColor.rgb,colour,fade);
    carbon=mix(carbon,0.90-0.87*lacquer,fade);
  }
`;

// Measure joins on the actual panels in metres. Pair each signed distance
// with distance along the joint, so fasteners stay on the removable side.
// The coverage of a subpixel gap falls with its projected width.
const joints=`
  float side=abs(p.z);
  vec2 join=vec2(1.0,0.0);
  if(spoonNose<.5 && p.x>2.725 && p.y>.148 && side<.091)
    join=vec2(p.y-.183+.87*side*side,0.);
  if(p.x>1.24 && p.x<2.56 && p.y>0.203 && side<0.25) {
    join=vec2(p.x-1.514+0.245*side+0.22*(0.47-p.y),p.z);
    if (p.x>1.94) join.x=p.x-2.192-0.62*side*side;
  }
  if (p.x> -1.68 && p.x<0.42 && p.y>0.196 && p.y<0.613 && side>0.304) {
    // Measure the break along the skin. Where the undercut turns
    // parallel to the joint plane, a fixed width in Z would leave
    // a large black patch across a nearly vertical sidepod.
    float taper=max(-p.x-.58,0.);
    vec3 grad=vec3(-.322*taper,0.,sign(p.z));
    float along=length(grad-pn*dot(pn,grad));
    float flank=(side-.642+.161*taper*taper)/max(.096,along);
    float duct=p.x-0.213+0.55*(side-0.5)+0.52*max(0.45-p.y,0.0);
    join=abs(flank)<abs(duct) ? vec2(flank,p.x) : vec2(duct,side-p.y);
  }
  if(p.x< -0.366 && p.x> -1.92 && p.y>0.31 && side<0.319) {
    float cover=p.x+0.47+0.76*(0.814-p.y);
    if(p.x< -1.22) cover=p.x+1.635-0.37*(p.y-0.565);
    if (p.y>0.57+0.17*(p.x+0.6)-0.31*side) join=vec2(cover,p.y-side);
  }
  float fw=clamp(.5*fwidth(join.x),max(.00016,.09*footprint),max(.0003,.77*footprint));
  float resolve=1.0-smoothstep(0.008,0.032,footprint);
  float edgeD=abs(join.x);
  float gap=clamp((min(join.x+fw,.00112)-max(join.x-fw,-.00112))/(2.*fw),0.,1.);
  float lip=(1.0-smoothstep(0.0027,0.0042+fw,edgeD))*resolve;
  float pitch=0.166;
  vec2 fastener=vec2(join.x-0.013,mod(join.y+0.038,pitch)-0.5*pitch);
  float d=length(fastener);
  float seat=resolve*(1.0-smoothstep(0.006-fw,0.006+fw,d));
  float head=resolve*(1.0-smoothstep(0.0047-fw,0.0047+fw,d));
  float slot=1.0-smoothstep(0.0006,0.0011+fw,abs(fastener.x+0.49*fastener.y));
  float fitting=head*(1.0-0.85*slot);
  float jointDirt=1.0-smoothstep(0.0,0.017,edgeD);
  diffuseColor.rgb*=1.0-0.24*jointDirt*(0.17+stint.x);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.005),max(0.91*gap,seat));
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.27,0.25,0.23),fitting);
  float panelRelief=0.00036*lip-0.00132*gap-0.00055*seat+0.00048*fitting;
  // Mount safety labels just inside the mirror stalks. Keep artwork out
  // of the driver's sightline and off the customer's sidepod graphics.
  vec2 safety=vec2(sign(p.z)*(side-0.345),0.351-p.x);
  if (abs(safety.x)<0.029 && abs(safety.y)<0.032 && p.y>0.52 && p.y<0.662 && pn.y>0.27) {
    vec2 xy=vec2(p.z>0.0?415.0:299.0,192.0)+safety*1980.0;
    #ifdef PW_GP_PRINT
      xy=(xy-vec2(357.,192.))*.64+vec2(357.,172.);
    #endif
    vec4 label=texture2D(chassisPrint,xy/vec2(512.0,256.0));
    diffuseColor.rgb=diffuseColor.rgb*(1.0-label.a)+label.rgb;
  }
`;

export function bodySurface(shader, wear, print, trim) {
  // Store the boundary of the return as a cosine. A value outside
  // [-1,1] selects either a full wrap or all exposed carbon.
  const rim=new THREE.Vector4(0,0,0,2);
  if(trim?.hoop) {
    const colour=new THREE.Color(trim.hoop);
    rim.set(colour.r,colour.g,colour.b,trim.split ? .205 : -2);
  }
  shader.uniforms.rimCoat={value:rim};
  shader.uniforms.splitLabel={value:trim?.bull ? 1 : 0};
  const lip=new THREE.Vector4(.012,.014,.018,.95);
  if(trim?.intake) {
    const colour=new THREE.Color(trim.intake);
    lip.set(colour.r,colour.g,colour.b,.04);
  }
  shader.uniforms.intakeCoat={value:lip};
  if(panelAtlas)shader.uniforms.panelAtlas=panelAtlas;
  shader.uniforms.chassisPrint = print;
  shader.uniforms.transfer = {value:transferMap()};
  shader.uniforms.stint = wear;
  shader.vertexShader="attribute vec2 haloWrap; varying vec3 bodyPoint;\n"+shader.vertexShader
    .replace("#include <begin_vertex>", "#include <begin_vertex>\nbodyPoint=position;bodyPoint.yz+=haloWrap;");
  shader.fragmentShader = `
    uniform sampler2D transfer;
    uniform vec4 stint;
    uniform sampler2D chassisPrint;
    uniform vec4 rimCoat, intakeCoat;
    uniform float splitLabel;
    uniform float spoonNose;
    ${panelAtlas ? "uniform sampler2D panelAtlas;" : ""}
    varying vec3 bodyPoint;
  ` + shader.fragmentShader.replace("#include <roughnessmap_fragment>", `
    #include <roughnessmap_fragment>
    vec3 panel = vLivP;
    vec3 pn = normalize(vLivN);
    ${haloTrim}
    vec2 skin = vec2(p.x+0.18*p.y+0.17*p.z,p.y-0.86*abs(p.z)+0.21*p.x);
    // On the nose the same ply turns down the front. Continue the
    // weave over the centreline instead of mirroring two thin strips.
    if(p.x>2.35 && abs(p.z)<.21 && p.y>.092)
      skin=vec2(p.z,p.x-.74*p.y);
    float footprint = max(0.00001,length(fwidth(p)));
    // The mainplane runs continuously below the crash structure.
    // Wrap its carbon return up around the underside of the nose.
    if(p.x>2.45 && abs(p.z)<0.16) {
      float skirt=mix(.148+.010*smoothstep(.030,.101,abs(p.z)),
                      .106+.011*smoothstep(.044,.138,abs(p.z)),spoonNose);
      float mask=1.0-smoothstep(skirt-footprint,skirt+footprint,p.y);
      mask*=smoothstep(2.45,2.626,p.x)*(1.0-smoothstep(0.091,0.119,abs(p.z)));
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.013,0.014,0.019),mask);
      carbon=mix(carbon,0.92,mask);
    }
    // Wrap the return separately from the engine-cover print. The
    // exposed seam borders either a painted lip or the bare carbon.
    if(p.y>0.757 && p.x< -0.27 && p.x> -0.61 && abs(p.z)<0.145) {
      float band=p.x+0.52*p.y;
      float lip=smoothstep(0.045,0.074,band)*smoothstep(0.757,0.828,p.y);
      float seam=(1.0-smoothstep(0.002,0.004+footprint,abs(band-0.052)))
                *min(1.0,0.006/footprint)*smoothstep(0.776,0.831,p.y);
      diffuseColor.rgb=mix(diffuseColor.rgb,intakeCoat.rgb,lip);
      diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.33,0.295,0.272),seam);
      carbon=mix(carbon,intakeCoat.a,lip);
    }
    ${joints}
    vec2 engraved=vec2(0.0);
    float recess=0.0;
    ${panelAtlas ? `
    // Jacobian from vehicle-space metres to the two images in the atlas.
    // Sample both sides of a shoulder continuously. The carbon on the
    // underside and the cylindrical halo have separate surface treatments.
    vec2 flankUv=vec2(0.5,0.03125)+p.xy*vec2(0.15625,0.3125);
    vec2 planUv=vec2(0.5,0.546875)+vec2(p.x,side)*vec2(0.15625,0.3125);
    vec3 flankMap=texture2D(panelAtlas,flankUv).rgb;
    vec3 planMap=texture2D(panelAtlas,planUv).rgb;
    float upper=smoothstep(0.26,0.78,pn.y);
    float coatArea=smoothstep(0.15,0.59,max(abs(pn.z),pn.y))*(1.0-smoothstep(0.006,0.026,footprint));
    coatArea*=1.0-smoothstep(0.67,0.697,p.y)*step(-0.30,p.x)*step(p.x,0.82);
    if(textureSize(panelAtlas,0).x>1) {
      vec3 atlas=mix(flankMap,planMap,upper);
      recess=(1.0-atlas.b)*coatArea*.78;
      diffuseColor.rgb*=1.0-0.89*recess;
      vec2 grad=(atlas.rg-128.0/255.0)*1.594*coatArea;
      // Interpolate derivatives, not coordinates, across the projection seam.
      vec3 dx=dFdx(p),dy=dFdy(p);
      engraved=grad.x*vec2(dx.x,dy.x)+grad.y*mix(vec2(dx.y,dy.y),sign(p.z)*vec2(dx.z,dy.z),upper);
    }` : ""}
    // Only the open cap has this recess. Keep the underside on
    // distant shells after the separate lip and fasteners drop out.
    float duct=0.;
    if(spoonNose<.5 && p.x>2.73 && abs(p.z)<.07 && p.y>.134) {
      vec2 mouth=vec2(p.z,p.y-.165);
      float dst=length(mouth*vec2(.46,1.))-.0138;
      float radius=max(.00024,footprint*.29);
      duct=(1.-smoothstep(-radius,radius,dst))*(1.-smoothstep(.023,.058,footprint));
      recess=max(recess,duct);
    }
    vec2 loc = skin+vec2(stint.w*1.61,stint.w);
    vec4 flecks = texture2D(transfer,loc*vec2(0.83,1.03));
    vec4 fineMarks = texture2D(transfer,loc*vec2(1.64,2.73)+0.41);
    // Airflow carries rubber from the front tyres towards the floor
    // fences, with less contamination high on the airbox.
    float floorDust = 1.0-smoothstep(0.07,0.54,panel.y);
    float exposed = smoothstep(0.04,0.91,pn.x);
    float flank = smoothstep(0.24,0.76,abs(panel.z))*(1.0-smoothstep(0.51,1.47,panel.x));
    float thrown = min(1.0,0.77*floorDust+0.58*flank+0.61*exposed);
    float wash = vn(loc*vec2(3.8,33.0)+vn(loc*12.0)*0.51);
    float streaks = 0.58*vn(loc*vec2(5.6,92.0))+0.42*vn(loc*vec2(21.0,253.0));
    float patina = 0.09+0.91*stint.x;
    float grime = (0.014+0.19*floorDust+0.085*thrown)*(0.21+1.36*streaks)*patina;
    float splats = max(flecks.r,fineMarks.r*0.71)*mix(0.17,0.85,thrown)*patina;
    // A glancing contact leaves an asymmetric smear at wheel height,
    // with broken edges and exposed fibre. Use the race damage reading.
    float rubbed = abs(p.y-0.32-0.038*sin(p.x*7.0+stint.w*13.0));
    float swipe = smoothstep(0.042,0.39,stint.y)*smoothstep(0.49,0.64,side)
      * (1.0-smoothstep(0.018,0.094,rubbed))*smoothstep(0.19,0.69,streaks)
      * smoothstep(0.28,0.48,vn(loc*vec2(1.33,6.0)));
    splats=max(splats,swipe*0.93);
    float scrape = flecks.g*(0.035+floorDust*0.18+stint.y*0.92)+fineMarks.b*thrown*0.34;
    float dirt = clamp(grime+splats+0.11*thrown*wash*paintWet,0.0,0.94);
    vec3 deposit = mix(vec3(0.028,0.023,0.021),vec3(0.011,0.012,0.014),splats);
    diffuseColor.rgb = mix(diffuseColor.rgb,deposit,dirt);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.27,0.245,0.20),min(0.84,scrape*patina));
    #ifdef PW_GP_PRINT
      float opaqueInk=min(min(diffuseColor.r,diffuseColor.g),diffuseColor.b);
      // The pigment on the upper faces is under a satin film.
      // Retain the thinner vinyl on the side elevation.
      float wrapFace=max(haloFinish,smoothstep(.04,.54,pn.y));
      diffuseColor.rgb*=1.-(.097+.251*wrapFace)*smoothstep(.11,.69,opaqueInk);
    #endif
    // Wet paint has a discontinuous skin of water over the satin substrate.
    // Hide individual beads as their footprint falls below a pixel.
    vec2 grid = loc*vec2(76.0,118.0);
    vec2 id = floor(grid);
    vec2 point = fract(grid)-0.5+(vec2(h21(id),h21(id+19.7))-0.5)*0.38;
    float bead = max(0.0,1.0-dot(point,point)*mix(9.0,54.0,h21(id-2.1)));
    float film = paintWet*(1.0-smoothstep(0.001,0.009,footprint));
    float weave = sin(1050.0*(skin.x+skin.y))*sin(1050.0*(skin.x-skin.y));
    float thread = weave*carbon*(1.-haloFinish)*(1.0-smoothstep(0.0014,0.0049,footprint));
    diffuseColor.rgb *= 1.0+0.16*thread;
    // A dry wrap has fine peel and follows the tool marks on the panel.
    // Under a water film these small normal variations are less apparent.
    float peel = (flecks.a-0.5)*0.000108+(fineMarks.a-0.5)*0.000067;
    float layup = vn(loc*vec2(7.1,12.6)+vec2(0.1*wash,0.05*streaks));
    float tool = (wash-0.5)*0.00039+(streaks-0.5)*0.00017+(layup-0.5)*0.00061;
    float relief = panelRelief+(bead*bead*0.00098+(streaks-0.5)*0.00026)*film
      + ((peel*0.36+tool*0.42)*(1.0-0.4*paintWet)+0.0002*splats-0.00016*scrape+0.000026*thread)
        *(1.0-smoothstep(0.005,0.022,footprint));
  `);
}

// The underside of the front wing, endplates, mirror stalks and halo
// are separate materials. Give these the same satin base and edge pickup.
export function detailPanel(mat, wear, wet, wing, print, carbonFlap=false, rearDrop=0) {
  const coat = mat.isMeshPhysicalMaterial;
  mat.roughness = coat ? 0.51 : 0.49;
  mat.metalness = coat ? 0.04 : 0.08;
  mat.envMapIntensity = 0.87;
  if (coat) { mat.clearcoat = 0.13; mat.clearcoatRoughness = 0.39; }
  layer(mat, carbonFlap ? "carbonFlap" : print ? "flap" : wing ? "aero" : "panel", shader=>{
    if (print) {
      shader.uniforms.chassisPrint=print;
      // Convert NOVA metres to height in the existing livery template.
      shader.uniforms.tipDrop={value:rearDrop*1.011/1.065};
    }
    shader.uniforms.transfer = {value:transferMap()};
    shader.uniforms.stint = wear;
    shader.uniforms.panelWet = wet;
    if (!wing) {
      shader.vertexShader = "varying vec3 panelPos;\n"+shader.vertexShader
        .replace("#include <begin_vertex>", "#include <begin_vertex>\n panelPos = position;");
    }
    shader.fragmentShader = `
      uniform sampler2D transfer;
      uniform vec4 stint;
      uniform float panelWet;
      ${print ? "uniform sampler2D chassisPrint; uniform float tipDrop;" : ""}
      ${wing ? "" : "varying vec3 panelPos;"}
    ` + shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 surfaceP = ${wing ? "vLivP" : "panelPos"};
        ${print ? `
        // Project the print in the blank's original coordinates.
        if(surfaceP.x< -2.53) {
          float height=.035+(surfaceP.y-.097)*1.065/1.011;
          surfaceP.z/=1.+${rearSlope}*(height-${rearNeutral});
          float u=min(1.,abs(surfaceP.z)*1.978/(2.212*.55));
          surfaceP.y+=tipDrop*u*u*(1.55-.55*u*u);
        }
        // Follow the chord of the arched flap in the livery sheet.
        // At the centre the leading edge is (-2.605,.928) and the
        // trailing edge (-2.756,1.044). Both rise towards the tips.
        vec2 section=surfaceP.xy-vec2(-2.605,.928)-vec2(.307,.195)*surfaceP.z*surfaceP.z;
        float chord=dot(section,vec2(-4.16,3.2));
        float face=dot(vLivN.xy,vec2(.85,.53))>0. ? -1. : 1.;
        vec2 uv=vec2(.5+face*surfaceP.z*.83,.375+.238*(.5-clamp(chord,0.,1.)));
        if(surfaceP.x< -2.53 && abs(surfaceP.z)<.60 && surfaceP.y>.91 && chord>-.04) {
          vec4 ink=texture2D(chassisPrint,uv);
          ${carbonFlap ? "diffuseColor.rgb=vec3(0.005,0.007,0.010);" : ""}
          diffuseColor.rgb=diffuseColor.rgb*(1.0-ink.a)+ink.rgb;
        }` : ""}
        #ifdef PW_FOIL_PRINT
        // The slots are in shade under the flap above. Leave a narrow
        // seal and a strip of exposed carbon on each trailing edge.
        if(surfaceP.x>1.84 && abs(surfaceP.z)<1.086) {
          float chord=surfaceP.x*180.;
          float edge=min(min(abs(chord-341.),abs(chord-365.)),min(abs(chord-389.),abs(chord-412.)));
          float aa=clamp(fwidth(chord)*.58,.2,5.);
          float tape=1.-smoothstep(.77-aa,.77+aa,edge);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.009,.01,.014),tape*.93);
          diffuseColor.rgb*=.68+.32*smoothstep(0.,5.6,edge);
        }
        #endif
        #ifdef PW_GP_PRINT
          float opaqueInk=min(min(diffuseColor.r,diffuseColor.g),diffuseColor.b);
          diffuseColor.rgb*=1.-.32*smoothstep(.11,.69,opaqueInk);
        #endif
        vec2 along = vec2(surfaceP.x+0.23*surfaceP.z,surfaceP.y+0.78*surfaceP.z)+stint.w;
        vec3 marks = texture2D(transfer,along*1.13).rgb;
        float proximity = 1.0-smoothstep(0.12,0.79,surfaceP.y);
        float pickup = (0.085+0.79*stint.x)*(0.19+0.79*proximity);
        diffuseColor.rgb = mix(diffuseColor.rgb,vec3(0.016),pickup*min(0.94,marks.r+0.15));
        diffuseColor.rgb += (0.19*marks.g+0.09*marks.b)*pickup;
      `)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor += marks.r*0.2-panelWet*0.14+.062*(1.-panelWet);
      `)
      .replace("#include <lights_physical_fragment>", `#include <lights_physical_fragment>
        // Dry carbon and the matte vinyl on the wing are less specular
        // than the nose, especially between the louvres.
        float dryPanel=1.0-panelWet;
        material.specularF90*=1.0-0.63*dryPanel;
        material.specularColor*=1.0-0.42*dryPanel;
        #ifdef USE_CLEARCOAT
          material.clearcoat*=1.-.46*dryPanel;
          material.clearcoat += 0.24*panelWet;
          material.clearcoatRoughness -= 0.17*panelWet;
        #endif
      `)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        reflectedLight.directSpecular*=1.-.51*dryPanel;
      `);
  });
}

export function updateWear(m,c,dt=0,shutter=0.004) {
  // Telemetry is already present in replays as well as live snapshots.
  const clamp = THREE.MathUtils.clamp;
  const wear = clamp(c.wear || 0,0,1);
  const exposure = 1-Math.exp(-0.067*(c.laps || 0)-0.025*(c.age || 0));
  const off=c.surf==="grass" || c.surf==="gravel";
  const dirt=m.vergeDirt || 0;
  m.vergeDirt=dirt+((off?0.22:0)-dirt)*(1-Math.exp(-dt/(off?0.55:43)));
  m.stint.value.x = clamp(exposure+0.15*wear+m.vergeDirt,0,1);
  m.stint.value.y = clamp(c.dmg || 0,0,1);
  m.stint.value.z = wear;
  const speed=c.v || 0;
  if (m.load) {
    const load=m.load.value;
    // Interpolated movement carries actual cornering and braking load.
    // A parked preview may only have a speed and steering request.
    const pressure=clamp((speed/85)**2,0,1);
    const turn=Math.tanh((c.str || 0)*speed*speed/500)*(c.slide ? 0.4 : 1);
    const response=-Math.expm1(-dt*17);
    load.x+=response*(pressure-load.x);
    load.y+=response*((m.braking ?? (c.brk || 0)*clamp(speed/20,0,1))-load.y);
    load.z+=response*((m.turn ?? turn)-load.z);
  }
  exposeWheels(m,speed,shutter);
  // Locking a wheel does not stop the air or rain across the visor.
  m.airSpeed.value=clamp(speed/60,0,1);
  m.tread.value = c.tyre === "wet" ? 1 : c.tyre === "inter" ? 0.58 : 0;
}

const inversePivot=new THREE.Quaternion(), wheelUp=new THREE.Vector3();
// The operator can change lenses after the suspension pass. Resample
// rotation only, without advancing the suspension or tyre wear twice.
export function exposeWheels(m,speed,shutter) {
  const clamp=THREE.MathUtils.clamp;
  const radians=(m.angularSpeed ?? speed/0.36)*shutter;
  m.tyreMotion.value=clamp(1.5*radians,0,1);
  m.sweep.value=clamp(radians/(2*Math.PI),0,1);
  if (m.wheelState) {
    for (let i=0;i<4;i++) {
      const w=m.wheels[i];
      // Up in wheel-local space. Using world Y here would flatten the
      // tread at sea level on every hill and break under pit jacks.
      wheelUp.set(0,1,0).applyQuaternion(inversePivot.copy(w.steer.quaternion).invert())
        .applyQuaternion(inversePivot.copy(w.spin.quaternion).invert());
      m.crossSlope.value.setComponent(i,wheelUp.z);
      m.wheelState.value[i].set(wheelUp.x,wheelUp.y,Math.abs(w.rate)*shutter,w.film);
      m.contact.value[i].set(w.load,w.lift-w.height,w.slip,w.grass ? 1 : 0);
    }
  }
}

// Integrate each narrow annulus over the pixel footprint. Smoothing
// just the nearest edge leaves a half-bright line even when both edges
// of the pinstripe fall inside one pixel on a distant car.
export const wheelBands = `
  float ringCoverage(float d,float halfWidth,float px) {
    float h=0.5*px;
    return clamp((min(d+h,halfWidth)-max(d-h,-halfWidth))/px,0.0,1.0);
  }
`;

// One unwrapped print for all four sidewalls. Its angular footprint widens
// with the distance the wheel rolls while the shutter is open.
function tyrePrint(exhibition) {
  if (prints.has(exhibition)) return prints.get(exhibition);
  const sheet = document.createElement("canvas");
  sheet.width = 2048; sheet.height = 64;
  const pen = sheet.getContext("2d");
  pen.fillStyle = "black"; pen.fillRect(0,0,2048,64);
  pen.fillStyle = "white";
  pen.textAlign = "center"; pen.textBaseline = "middle";
  for (let i=0;i<2;i++) {
    pen.save();
    pen.translate(1024*i+(exhibition ? 300 : 328),32);
    if(exhibition) {
      // Raised P, long overbar and two underlines. The remaining
      // sidewall is bare rubber. Do not turn the ink into a solid ring.
      pen.scale(i ? 1.54 : 1.89,1.01);
      if(i) {
        pen.font="italic 900 61px Arial, sans-serif";
        pen.fillText("P ZERO",0,2);
        pen.fillRect(-85,22,166,3);
      } else {
        pen.font="900 57px Arial, sans-serif";
        pen.fillText("P",-67,1);
        pen.fillRect(-80,-21,157,7);
        pen.fillRect(63,-19,14,10);
        pen.font="900 40px Arial, sans-serif";
        pen.fillText("IRELLI",17,8);
      }
      pen.restore();
      // The compound flash is a single roughly 25 mm strip. Keep a
      // small gap at both ends of each wordmark and round the shoulders.
      pen.save();
      pen.translate(1024*i,0);
      pen.beginPath();
      pen.moveTo(568,19); pen.lineTo(1013,19);
      pen.quadraticCurveTo(1021,19,1018,23);
      pen.lineTo(1009,40); pen.quadraticCurveTo(1007,45,1001,45);
      pen.lineTo(559,45); pen.lineTo(562,29);
      pen.closePath(); pen.fill();
      pen.fillStyle="black"; pen.fillRect(580,19,4,26);
      pen.fillStyle="white";
      pen.lineWidth=2;pen.strokeStyle="white";
      pen.beginPath();pen.moveTo(543,39);pen.lineTo(550,20);pen.lineTo(557,39);pen.closePath();pen.stroke();
      pen.fillRect(559,51,22,3);
      pen.restore();
      continue;
    }
    pen.scale(i ? 1.78 : 1.84,1);
    pen.font = "italic 900 56px Arial, sans-serif";
    pen.fillText(i ? "RACING" : "NOVA",0,3);
    if(!i)pen.fillRect(-66,-25,134,5);
    pen.restore();
    // Compound-colour flashes between the two wordmarks. Their
    // weighted average forms a broken ring during a long exposure.
    pen.beginPath();
    pen.moveTo(1024*i+548,12); pen.lineTo(1024*i+902,12);
    pen.lineTo(1024*i+879,22); pen.lineTo(1024*i+538,22);
    pen.fill();
    pen.fillRect(1024*i+562,43,336,6);
    pen.font = "bold 16px Arial, sans-serif";
    pen.fillText("PITWALL  R18",1024*i+757,31);
    pen.fillRect(1024*i+550,52,354,1);
    for (let j=0;j<14;j++) pen.fillRect(1024*i+925+4*j,19,1+(j%3),20);
  }
  const lettering = new THREE.CanvasTexture(sheet);
  lettering.wrapS = THREE.RepeatWrapping;
  lettering.anisotropy = 8;
  prints.set(exhibition,lettering);
  return lettering;
}

const casings=new Map();
// Turn the bead, shoulder and crown about the actual spin pivot. Preserve
// the two rim widths and the 360 mm rolling radius on both detail levels.
export function tyreCasing(wheel,lod) {
  const key=wheel+lod;
  if(casings.has(key))return casings.get(key);
  const front=wheel[0]==="F", right=wheel[1]==="R";
  const width=front ? 0.153 : 0.203;
  const edge=lod===0 ?
    [[0.235,0.016],[0.244,0.009],[0.251,0.006],[0.254,0.006],[0.256,0.004],
      [0.265,0.002],[0.286,0],[0.305,0.0006],[0.322,0.0034],[0.331,0.0065],
      [0.339,0.0105],[0.346,0.0175],[0.350,0.025],[0.353,0.034],[0.355,0.045],
      [0.357,0.062],[0.3587,0.089],[0.3597,0.12]] :
    [[0.235,0.016],[0.255,0.004],[0.291,0],[0.331,0.006],[0.346,0.017],[0.354,0.039],[0.357,0.062],[0.359,0.098]];
  const section=edge.map(([r,d])=>new THREE.Vector2(r,d-width));
  const back=section.map(p=>new THREE.Vector2(p.x,-p.y)).reverse();
  const shape=new THREE.LatheGeometry([...section,new THREE.Vector2(0.36,0),...back],
    lod===0 ? 112 : 48).rotateX(Math.PI/2);
  const {position}=shape.attributes;
  const access=new Uint8Array(position.count),axle=new Int8Array(position.count*2);
  for(let i=0;i<position.count;i++) {
    const z=position.getZ(i)*(right ? 1 : -1);
    access[i]=Math.round(244-130*THREE.MathUtils.smoothstep(-z,0.066,width));
    axle[2*i]=front ? 1 : -1;
    axle[2*i+1]=right ? 1 : -1;
  }
  shape.setAttribute("skyAccess",new THREE.BufferAttribute(access,1,true));
  shape.setAttribute("axle",new THREE.BufferAttribute(axle,2));
  casings.set(key,shape);
  return shape;
}

export function tyreMaterial(m, wet) {
  const mat = new THREE.MeshStandardMaterial({
    name:"Race rubber",color:0x333336,roughness:0.62,envMapIntensity:0.95,
  });
  m.crossSlope={value:new THREE.Vector4()};
  m.wheelState={value:Array.from({length:4},()=>new THREE.Vector4())};
  m.contact={value:Array.from({length:4},()=>new THREE.Vector4())};
  mat.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{
      wetRoad:wet, stint:m.stint, treadDepth:m.tread, wheelState:m.wheelState, contact:m.contact, crossSlope:m.crossSlope,
      ink:{value:tyrePrint(!!m.exhibition)}, transfer:{value:transferMap()},
      compound:{value:m.mats.stripe.color}, wheelLoad:m.load,
      compoundRings:{value:m.exhibition ? 0 : 0.42},
    });
    shader.vertexShader = `
      attribute vec2 axle;
      uniform vec3 wheelLoad;
      uniform vec4 wheelState[4], contact[4], crossSlope;
      varying vec3 tyrePos;
      varying vec4 beltMotion;
      varying vec4 treadProfile;
      varying vec2 upright;
    `+shader.vertexShader
      .replace("#include <begin_vertex>", `#include <begin_vertex>
        tyrePos=position;
        int wheel=(axle.x<0.0 ? 2 : 0)+(axle.y>0.0 ? 1 : 0);
        vec4 state=wheelState[wheel], patchState=contact[wheel];
        beltMotion=vec4(state.zw,abs(patchState.z),patchState.w);
        vec3 localUp=vec3(state.xy,crossSlope[wheel]);
        // Coordinates stationary in the steering frame. The deflector
        // shadows the same place as successive bands of rubber pass.
        upright=vec2(dot(position.xy,vec2(state.y,-state.x)),sign(axle.y)*position.z);
        float y=dot(localUp,transformed)+0.36;
        float belt=smoothstep(0.245,0.315,length(position.xy));
        float squash=(1.0-smoothstep(0.008,0.145,y))*belt;
        float pressure=patchState.x;
        float contactPlane=clamp(-patchState.y,-0.009,0.005);
        // A rebounding tyre loses its contact patch once clear of the road.
        squash*=1.0-smoothstep(0.002,0.011,patchState.y);
        transformed.z+=squash*((0.026+0.044*pressure)*position.z+0.006*wheelLoad.z);
        transformed-=localUp*min(y-contactPlane,(0.006+0.011*pressure)*squash);
        // Height relative to this wheel's own patch, even on a bank or
        // on the jack. This gradient stays still as the sidewall spins.
        float clearance=dot(localUp,transformed)+0.36+patchState.y;
        treadProfile=vec4(axle.x>0.0 ? 0.153 : 0.203,patchState.x,clearance,float(wheel));
      `);
    shader.fragmentShader = wheelBands+`
      varying vec3 tyrePos;
      varying vec4 beltMotion;
      varying vec4 treadProfile;
      varying vec2 upright;
      uniform float wetRoad, treadDepth;
      uniform vec3 compound;
      uniform float compoundRings;
      uniform vec4 stint;
      uniform sampler2D transfer, ink;
      float rubberNoise(float x) {
        float i = floor(x), f = smoothstep(0.0,1.0,fract(x));
        vec2 pair = fract(43758.5453*sin(vec2(i,i+1.0)*17.71));
        return mix(pair.x,pair.y,f);
      }
    ` + shader.fragmentShader
    .replace("#include <color_fragment>", `#include <color_fragment>
      float r = length(tyrePos.xy), z = tyrePos.z;
      float tread = smoothstep(0.327,0.355,r);
      float a = atan(tyrePos.y,tyrePos.x);
      float angle = a*0.15915494;
      // Start each wheel on a different part of the shared scuff map.
      vec2 origin=vec2(stint.w*.49,.37*stint.w)+treadProfile.w*vec2(.177,.633);
      vec2 belt=vec2(angle*3.0,z*1.65+stint.w)+origin;
      float grain = 1.0-smoothstep(0.002,0.018,fwidth(z));
      // Small ridges travel a full pixel in a fraction of the time
      // needed to blur the lettering. Integrate the two independently.
      float spin = smoothstep(0.004,0.084,beltMotion.x);
      float film = clamp(wetRoad*0.48+0.78*beltMotion.y,0.0,1.0);
      float crossBelt = abs(z)/treadProfile.x;
      float edge = smoothstep(0.54,0.97,crossBelt);
      // Pick-up gathers at the shoulder. The loaded band polishes into
      // long tracks which remain visible when individual specks blur out.
      float line = z+stint.w*0.11+treadProfile.x+.083*treadProfile.w;
      // Integrate the narrow circumferential ridges as they approach
      // one pixel. The much wider bands of polished rubber remain.
      float ripple = mix(0.5,rubberNoise(line*168.0),1.0-smoothstep(0.003,0.010,fwidth(z)));
      float polish = .235*rubberNoise(line*24.)+.071*ripple+.055*mix(.5,rubberNoise(line*297.),grain)+.32;
      // The tread develops longitudinal grain and patchy pickup.
      // Sidewalls retain thin concentric lettering and mould ridges.
      float scrub = 0.5-abs(polish-0.5);
      // Small torn flecks contribute a wide mottled reflection. The
      // high-frequency grain blurs sooner than the grain on the shoulder.
      // Both scales move with the actual tyre and use its contact load.
      // Wrap the pattern three times around a 2.26 m circumference.
      // Each of the three taps covers a third of the angular travel.
      vec2 run=vec2(min(.072,beltMotion.x*.15915494),0.);
      vec2 patchUv=belt+vec2(.27,0.);
      // Keep the derivatives continuous at the atan seam.
      vec2 across=dFdx(belt), along=dFdy(belt);
      across.x-=round(across.x);
      along.x-=round(along.x);
      // Add the exposure footprint along the belt without widening it
      // across the tyre. Factor the resulting 2x2 covariance into two
      // gradients so anisotropic sampling follows the tread in a turn.
      vec2 travel=vec2(across.x,along.x), width=vec2(across.y,along.y);
      float extent=max(length(width),1e-7);
      float shear=dot(travel,width)/extent;
      across=vec2(shear,extent);
      along=vec2(sqrt(max(0.0,dot(travel,travel)-shear*shear)+run.x*run.x),0.0);
      // Sidewall scuffs and the loose grains on the crown share the
      // same shutter as the three contiguous samples of the wider pits.
      // Combine the full angular interval with the spatial footprint.
      vec2 sweep=vec2(sqrt(along.x*along.x+8.*run.x*run.x),0.);
      vec4 grit=textureGrad(transfer,belt,across,sweep);
      vec4 coarse=(textureGrad(transfer,patchUv-run,across,along)+textureGrad(transfer,patchUv,across,along)+
                   textureGrad(transfer,patchUv+run,across,along))/3.0;
      // A long pan erases small pits before it erases larger patches.
      // The shutter travels a fraction of the circumference even at
      // race speed. Retain the low-frequency torn rubber on fast heads.
      float smear=smoothstep(.044,.47,beltMotion.x);
      float scuff=(grit.a-.5)*(.49-.406*spin)+(coarse.a-.5)*(1.16+.12*spin-.37*smear);
      float rubberGrit=grain*(coarse.b-.073)*(1.65-1.09*smear);
      // A rolling slick polishes fastest where the belt bears load.
      // Keep the rough edge where tyre pickup is out of the footprint.
      // A locked wheel exposes the stationary cuts to the camera.
      float clean=spin*(1.-film)*(1.-edge)*(.48+.40*treadProfile.y)
        *(1.-.60*stint.z)*(1.-.68*beltMotion.w);
      // The contact strip wears smooth between pits. Leave larger
      // tears at the shoulder and on a heavily locked or spent tyre.
      float scrubbedBand=(1.-edge)*(1.-film)*(1.-stint.z)*(1.-beltMotion.w);
      float textureGain=(.68+.32*spin)*(1.-.48*clean)*(1.-.60*scrubbedBand);
      scuff*=textureGain;
      rubberGrit*=textureGain;
      float tear=grain*textureGain*(smoothstep(0.083,0.55,coarse.r)*(1.0-0.78*smear)+
                        smoothstep(0.23,0.71,grit.b)*(1.0-0.96*spin));
      float pickup = smoothstep(0.24,0.81,grit.r+grit.b*0.4+0.18*edge);
      // The central contact band is scoured smooth. Rolled-up rubber
      // accumulates at the boundaries and retains axial ridges at speed.
      float shoulder = smoothstep(0.48,0.72,crossBelt)*(1.0-smoothstep(0.85,0.99,crossBelt));
      // Scrub tears small holes in the pickup. Integrate the torn edge
      // with the pits so neither boils when the tyre rolls at speed.
      float torn=grain*textureGain*(.5+.85*edge+.22*stint.z);
      float bite=smoothstep(.128,.65,coarse.r+coarse.g*.38)*torn;
      float ridges=torn*clamp(coarse.b-.075,-.2,.59);
      float grainBand = shoulder*grain*(0.23+stint.z+0.45*beltMotion.z);
      pickup = mix(pickup,0.027+0.098*edge,spin)*(0.21+0.79*stint.z)
        +grainBand*smoothstep(0.38,0.92,ripple)*0.52+0.13*beltMotion.w;
      polish *= 1.0-0.45*shoulder;
      polish *= 0.88+0.22*treadProfile.y;
      float letteringU = -sign(z)*angle+0.25;
      vec2 wrap = vec2(letteringU,(r-0.282)*17.85);
      float blur = min(1.0,beltMotion.x*0.15915494);
      vec2 dx = dFdx(wrap), dy = dFdy(wrap);
      // Unwrap the differential at the atan seam to avoid a dull spoke.
      dx.x-=round(dx.x);
      dy.x-=round(dy.x);
      // Integrate angular travel independently of radial print height.
      // The orientation of screen X relative to the lettering changes
      // through a turn. Build a frame from the two UV gradients.
      vec2 radial=vec2(dx.y,dy.y), turn=vec2(dx.x,dy.x);
      float high=max(1e-6,length(radial));
      float skew=dot(turn,radial)/high;
      dx=vec2(skew,high);
      dy=vec2(sqrt(max(0.,dot(turn,turn)-skew*skew)+blur*blur/81.),0.);
      float outside=abs(r-.31);
      float margin=clamp(.54*high/17.85,.0007,.018);
      float marking=0.0;
      if (outside<.028+margin) {
        float paint = 0.0;
        for (int j=-4; j<=4; j++) {
          paint += textureGrad(ink,wrap+vec2(float(j)*blur/9.0,0),dx,dy).r;
        }
        float rub = 1.0-0.54*grit.r*(1.0-spin)-0.19*stint.z;
        marking=rub*(paint/9.0)*(1.-smoothstep(.026-margin,.028+margin,outside));
      }
      float seam = abs(r-0.331);
      float aa=max(0.0012,1.18*fwidth(r));
      float band=ringCoverage(r-0.277,0.0046,aa);
      float border=ringCoverage(r-0.338,0.00165,aa);
      float printWear=1.0-0.38*stint.z-0.53*grit.r*(1.0-spin);
      float lip = ringCoverage(seam,0.0016,aa);
      float mould = ringCoverage(min(abs(r-0.258),abs(r-0.341)),0.001,aa);
      float breakup = 0.35*scuff+0.27*pickup+stint.z*(0.45*edge-0.29*polish);
      float rimShadow=smoothstep(0.236,0.28,r);
      float rib=0.5+0.5*sin(r*784.0+stint.w);
      float sidewall=(0.32+0.062*rib*grain+0.185*lip+0.28*mould)*(0.372+.499*rimShadow);
      diffuseColor.rgb *= mix(sidewall,0.67+0.49*polish,tread)*(1.0-film*0.26+breakup);
      // Ink sits above the dark rubber. Keep its pigment out of the
      // sidewall shading term, including the lettering blurred by spin.
      // Coloured ink is on the curved sidewall. The chalk-white
      // compound picks up a buff film from rubber and brake dust.
      float chalk=smoothstep(.31,.77,min(compound.r,min(compound.g,compound.b)));
      vec3 label=compound*mix(vec3(1.),vec3(.72,.67,.57),chalk*(.62+.38*stint.x));
      float polishFilm=0.79*(1.-.082*stint.x);
      diffuseColor.rgb += (label+0.006)*(polishFilm*marking+compoundRings*printWear*
        (band+0.21*border)*smoothstep(0.117,0.145,abs(z)));
      float loaded=tread*(1.0-0.38*edge)*(1.0-film);
      float rubbed=loaded*(.44+.36*treadProfile.y+.20*stint.z);
      // Rounded shoulders see much less pavement than the hot,
      // compressed centre of the belt. Vary the contact band with load.
      float drive=smoothstep(.164,.196,treadProfile.x);
      float lane=(1.-smoothstep(.29,.86,crossBelt))*rubbed;
      float slick=clamp(lane+.76*loaded*(polish-.49),0.,1.);
      // A wide, broken patch of scuff remains visible between the
      // narrow ridges. Keep it stationary in the rotating wheel frame.
      // A second, coarse layer of rubber tears runs along the belt.
      // Two repeats keep the seam closed across a full revolution.
      vec2 bandScale=vec2(2./3.,.68);
      vec2 beltUv=vec2(angle*2.+origin.x,(z+stint.w)*1.122+.137+origin.y);
      vec4 rasp=textureGrad(transfer,beltUv,across*bandScale,sweep*bandScale);
      float abrasion=(rasp.a-.5)*.74+(rasp.r-.085)*.60-(rasp.b-.07)*.49;
      float pores=abrasion*(1.-.72*smear)*(.34+.29*spin+.16*textureGain);
      float textureSlope=clamp(.25*(polish-.5)+.097*(ripple-.5)*grain+.17*scuff+.20*pores,-.22,.22);
      diffuseColor.rgb*=1.+loaded*(-.336+.734*pores+.32*textureSlope);
      diffuseColor.rgb*=max(0.22,1.0+loaded*(0.49*scuff+0.058*(ripple-0.5)-0.39*tear-0.42*rubberGrit));
      diffuseColor.rgb += vec3(0.084,0.063,0.048)*(pickup+edge*ripple*stint.z*0.61)*tread;
      diffuseColor.rgb+=loaded*vec3(.011,.010,.009)*(.46+.52*stint.z)*(1.+.72*scuff);
      float channel = abs(fract(z*15.0)-0.5);
      float cut = abs(fract(a*8.91268+abs(z)*11.0)-0.5);
      float slash = mix(1.0-smoothstep(0.035,0.11,cut),0.145,spin);
      float grooves = (1.0-smoothstep(0.066*treadDepth,0.13*treadDepth+0.01,channel))+0.78*slash;
      grooves = min(1.0,grooves)*tread*treadDepth*(1.0-smoothstep(0.004,0.024,fwidth(z)));
      diffuseColor.rgb *= 1.0-0.84*grooves;
      float relief = tread*(.00085*(ridges-.56*bite)+.00052*scuff+.00041*pores+.00065*pickup
        -.00052*tear-.00047*rubberGrit+.00021*polish*grain-.0027*grooves)
        + 0.00024*mould;
    `)
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      vec3 du = dFdx(-vViewPosition), dv = dFdy(-vViewPosition);
      vec3 u = cross(dv,normal), v = cross(normal,du);
      float jac = dot(du,u);
      vec3 slope = sign(jac)*(dFdx(relief)*u+dFdy(relief)*v)/max(abs(jac),1e-9);
      normal = normalize(normal-clamp(slope,vec3(-0.3),vec3(0.3)));
    `)
    .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
      roughnessFactor -= tread*(0.088*polish+film*0.37+stint.z*0.035)+.064*slick+loaded*textureSlope*.16;
      roughnessFactor += loaded*(0.156*scuff+0.115*tear+0.014+0.167*rubberGrit);
      roughnessFactor += tread*(0.094*scrub+0.035*(ripple-0.5)+0.041*shoulder)*grain;
      // Mould release leaves a satin band on the sidewall, while the
      // crown becomes glossier along the contact strip.
      float shoulderGloss=smoothstep(0.286,0.331,r)*(1.0-smoothstep(0.345,0.359,r));
      roughnessFactor -= (1.0-tread)*(0.064*rimShadow+0.12*mould+0.14*shoulderGloss);
      roughnessFactor = clamp(roughnessFactor+0.15*grooves+0.13*pickup,0.23,0.91);
    `)
    .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
      // The contact wedge shuts out the sky and most of its reflection.
      // Keep a narrow strip of warm, diffuse road bounce on the sidewall.
      float openSky=smoothstep(0.0,0.225,treadProfile.z);
      reflectedLight.indirectDiffuse*=mix(vec3(0.24,0.21,0.18),vec3(1.0),openSky);
      // At the footprint the small opening between the tyre and the
      // road also limits the line of sight to the reflected ground.
      float wedge=smoothstep(.008,.182,treadProfile.z);
      reflectedLight.indirectDiffuse*=.125+.875*wedge;
      reflectedLight.directDiffuse*=.21+.79*wedge;
      // Above it, warm pavement is visible to the vertical rubber.
      reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(.052,.052,.055)*openSky;
      reflectedLight.indirectSpecular*=.027+.973*openSky;
      reflectedLight.directSpecular*=smoothstep(.005,.132,treadProfile.z)*(1.-.14*loaded);
      // Fade both sides of the tyre into the dark contact line. The
      // moving tyre remains the source of light and relief variation.
      float crown=.18+.82*smoothstep(.139,.454,treadProfile.z);
      reflectedLight.directDiffuse*=mix(1.,crown,loaded);
      // The sidewall bulges into the light at the crown and faces
      // the track at the loaded patch. Use contact-relative height so
      // this falloff stays still as the printed rubber rotates.
      float wallFlux=mix(.51,1.36,smoothstep(.16,.72,treadProfile.z));
      float underRim=mix(wallFlux,1.,tread);
      reflectedLight.indirectDiffuse*=underRim;
      reflectedLight.directDiffuse*=underRim;
      reflectedLight.directSpecular*=underRim;
      reflectedLight.indirectSpecular*=mix(.114*wallFlux,1.,tread)*(1.+loaded*(textureSlope*1.34+.4*pores));
      float grazing=1.-smoothstep(.23,.80,dot(normal,normalize(vViewPosition)));
      // Grazing rays cross more of the rough, broken surface. Water
      // fills the asperities and restores the reflective interface.
      float ridge=clamp(.26+.245*textureSlope+.22*pores+.087*slick,.08,.5);
      reflectedLight.directSpecular*=mix(1.,ridge*(1.-.87*grazing),tread*(1.-film));
      // Light scattered from the fine, scoured rubber on the running
      // surface. The wide lobe receives the whole sky, even when the
      // reflected sun has moved beyond the camera.
      #ifdef PITWALL_WORK_LINE
        // The running face can see either asphalt or the sky. Use the
        // same prefiltered radiance as the underlying dielectric, with
        // a broad lobe for the abrasion on the rubber.
        vec3 sight=normalize(vViewPosition);
        vec3 reflected=reflect(-sight,normal)*mat3(viewMatrix);
        float dome=smoothstep(-.62,.78,reflected.y);
        // A broad reflection straddles the neutral horizon and bluer
        // upper sky. Use the same ambient level as the ground bounce.
        vec3 skyReturn=groundFlux;
        #if NUM_HEMI_LIGHTS > 0
          vec3 overcast=hemisphereLights[0].skyColor;
          skyReturn=mix(groundFlux,overcast*groundFlux.g/max(.08,overcast.g),.28);
        #endif
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
          skyReturn=.72*skyReturn+min(.59*radiance,vec3(.73));
        #endif
        // Use the irradiance at this wheel, including the self-shadow
        // under the deflector and the shadow of a neighbouring car.
        float sun=reflectedLight.directDiffuse.g/max(.012,material.diffuseColor.g);
        float sky=reflectedLight.indirectDiffuse.g/max(.012,material.diffuseColor.g);
        float lit=clamp(sqrt(max(.01,sky)*1.19)+sun*(.061-.044*drive),.19,1.35);
        float struck=loaded*openSky*(.12+.88*openSky)*(.80+.2*slick);
        // Traction polishes the middle of a driven slick. Let its
        // scuffed shoulders catch more sky than the smooth belt.
        float scrubbed=drive*lane*(.73+.27*stint.z);
        float dust=clamp(.089+.049*scuff+.111*pores+.032*ridges+.016*textureSlope,.022,.16);
        dust*=1.-drive*(.28+.18*slick);
        // The broad band of sky across the belt fades quickly when
        // the tread is seen at a grazing angle.
        float face=clamp(dot(normal,sight),0.,1.);
        float top=max(0.,receiverNormal.y);
        float shade=(.109+2.37*dome)*(1.-.39*top)*(.19+1.08*face);
        // The curved carbon deflector sits about 45 mm over the inboard
        // shoulder. Approximate the projected arc of sky between its edges.
        vec2 span=vec2(-.167,-.043)-upright.y;
        vec2 sine=span*inversesqrt(span*span+.047*.047);
        float arc=smoothstep(-.333,-.195,upright.x)*(1.-smoothstep(.05,.15,upright.x));
        float cover=(sine.y-sine.x)*.50*arc*(1.-drive)*smoothstep(.491,.686,treadProfile.z);
        // Near the monocoque the back of the wheel faces dark bodywork
        // and the underside of the flap above the suspension.
        float aft=smoothstep(-.061,.18,-upright.x)*(1.-drive);
        // The inboard side looks back at the monocoque and front wing
        // while the outer shoulder sees almost the whole hemisphere.
        float halfWidth=treadProfile.x;
        float nearCar=1.-smoothstep(-.88*halfWidth,.68*halfWidth,upright.y);
        float opening=(1.-.92*cover)*(1.-.89*aft)*(1.-.38*nearCar);
        reflectedLight.indirectDiffuse*=mix(1.,opening*(.46+.54*crown),loaded);
        reflectedLight.indirectSpecular*=mix(1.,opening*(.28+.72*crown),loaded);
        // Direct light reaches the same grains as the diffuse sky.
        // Honour both the wheel fairing's shadow and the exposed tread.
        vec3 field=skyReturn*lit*shade*(1.-.088*scrubbed);
        vec3 beam=reflectedLight.directDiffuse/max(material.diffuseColor,vec3(.012));
        // Below the horizon the lobe sees the ground around the tyre.
        // The contact wedge closes up before it reaches the footprint.
        field+=groundRadiance*(1.-dome)*smoothstep(.07,.315,treadProfile.z)*1.4;
        // Dust warms the broad lobe while the direct highlight still
        // takes its colour from the sun.
        // The rear belt is already lit by the direct diffuse lobe.
        // Reduce the directional return of the polished contact strip
        // and let it pick up the wider opening to the sky behind it.
        float direct=mix(.43,.064-.04*scrubbed,drive);
        vec3 reflectedSky=field*vec3(1.105,1.,.872);
        reflectedSky+=drive*(.168+slick*.21)*skyReturn*smoothstep(.03,.58,top);
        field=(reflectedSky+beam*direct*(1.-.68*top))*opening;
        float buff=drive*loaded*(.48+.52*slick);
        reflectedLight.directSpecular*=1.-.24*buff;
        reflectedLight.directDiffuse*=1.-.16*buff;
        reflectedLight.indirectSpecular+=struck*field*dust;
        // The driven belt rubs off as patches on either side of the
        // polished centre. Let the exposure average the broken grains
        // along the wheel, but leave a few scuffs across its width.
        float wearBand=drive*grain*(.65+.35*shoulder+.41*stint.z);
        float wearMarks=.11*(ripple-.5)+.65*pores-.15*(rasp.b-.073)*(1.-.78*smear);
        float mottled=loaded*clamp(.82*ridges-.48*bite+wearBand*wearMarks,-.48,.62);
        reflectedLight.directDiffuse*=1.+mottled;
        reflectedLight.indirectDiffuse*=1.+mottled;
        reflectedLight.indirectSpecular*=1.+mottled;
      #endif
    `)
    .replace("#include <opaque_fragment>", `#include <opaque_fragment>
      // Both lettering and rubber were integrated over the shutter.
      // The axle reprojects the silhouette but does not track spin.
      // Reject a stale sample from elsewhere on the turning belt.
      if(beltMotion.x>0.005)gl_FragColor.a=-3.0;
    `);
  };
  return mat;
}
