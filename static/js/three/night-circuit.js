// Broadcast-only circuit dressing. All positions derive from the same racing
// surface, barriers and pit exclusion map as the rest of the scene.
import * as THREE from "three";
import { kerbMask, kerbProfile } from "./relief.js";
import { markTrack } from "./broadcast.js";
import { buildVenues } from "./concourses.js";
import { weathering } from "./surfaces.js";
import { boardPlan, boardGLSL, circuitPrints } from "./barriers.js";
import { aramco } from "./gp-prints.js";
export { terrain } from "./terrain.js";
export { gravelBed, disturbGravel } from "./gravel.js";
export { lightBoxes } from "./circuit-light.js";
export { catchFence, tyreStack, tyreFacing } from "./catch-fence.js";
export { circuitWear, edgePaint, racingLine, bendRibbon, rubberBanks, roadDebris } from "./racing-surface.js";
export { planVenues, sitePoint } from "./venues.js";
export { paddock } from "./paddock.js";
export { startingGrid, gantry } from "./starting-grid.js";

// Straight sections use a drain or painted shoulder outside the white
// line. Do not run either through a pit crossing or under a raised kerb.
export function shoulderMask(track,sign,nearPit,kerb) {
  const edge=sign>0 ? track.left : track.right;
  return Uint8Array.from(kerb,(on,i)=>Number(!on && !nearPit(edge[i]) &&
    !nearPit(edge[(i+1)%edge.length])));
}

// Kerb paint and the cut of each block depend on which side of a
// turn it sits. Carry that through each subdivided strip in one byte
// per vertex. The shoulder uses negative stations, the right edge
// negative offsets. The same bend runs through the timing line.
export function kerbBanks(geometry,{s,curvature,length}) {
  const uv=geometry.attributes.uv, n=s.length;
  const data=new Int8Array(uv.count);
  // The masks extend past the end of a turn. Use adjacent samples
  // there, without jumping to a different radius at a chicane.
  const bank=new Float32Array(n);
  for(let i=0;i<n;i++) {
    let turn=0,strength=.001;
    for(let j=-5;j<=5;j++) {
      const w=6-Math.abs(j), k=curvature[(i+(j%n)+n)%n];
      turn+=w*k;
      strength+=w*Math.abs(k);
    }
    bank[i]=turn/strength;
  }
  for(let i=0;i<data.length;i++) {
    const u=Math.min(length,Math.abs(uv.getX(i)));
    let j=Math.min(n-1,Math.floor(n*u/length));
    while(j>0 && u<s[j])j--;
    while(j<n-1 && u>=s[j+1])j++;
    const next=(j+1)%n, end=next===0 ? length : s[next];
    const t=end>s[j] ? (u-s[j])/(end-s[j]) : 1;
    const side=Math.sign(uv.getY(i));
    data[i]=Math.round(127*side*(bank[j]+(bank[next]-bank[j])*t));
  }
  geometry.setAttribute("kerbBank",new THREE.Int8BufferAttribute(data,1,true));
  return geometry;
}

// Fit whole concrete slabs around the lap so paint and relief meet at
// the timing line. Two pairs of coloured blocks share each slab.
export function kerbPitch(length,seed) {
  const pitch=[.914,1.387,.966,1.086,1.704,1.322,1.19,.843][(seed>>>12)&7];
  const pairs=2*Math.max(1,Math.round(length/(4*pitch)));
  const ribs=Math.max(1,Math.round(pitch/.368));
  return new THREE.Vector2(pairs/length,2*ribs);
}

export function kerbs(scene, track, strip, merge, noise, wet, nearPit, rubber) {
  const { centerline: cl, s, half_width: hw, kerb, length } = track;
  // Kerb paint and the colour of the synthetic turf immediately behind
  // it are site finishes. Leave all relief, tyre contacts and pit gaps
  // on the original profile, stopping short of the first gravel strip.
  const colours=[
    [0xb40a0a,0x007348], [0xd60b06,0x095388], [0x11121c,0xa7130d],
    [0xd24507,0x222732], [0xbc070b,0x007d4c], [0x103775,0x008598],
    [0xd71106,0x2e631b], [0xc90906,0x007646],
  ];
  const [stripe,verge]=colours[(track.scenery_seed>>>16)%colours.length];
  const stripePlan=(track.scenery_seed>>>27)%6;
  // Resurfaced sections expose darker anti-skid towards the drain.
  const basecoat=[0x171f26,0x072b4e,0x01472c,0x191c20,0x273040,0x202225][stripePlan];
  const apron=track.type==="street" ? 2.13 : 0.88+1.26*((track.scenery_seed>>>9)&31)/31;
  const drainage=track.type==="street" ? 1 : (track.scenery_seed>>>22)%5;
  const shoulder=[0.53,1.68,2.44,1.23,2.78][drainage];
  const pieces = [];
  for (const sign of [-1,1]) {
    const mask=kerbMask(track,sign,nearPit), profile=kerbProfile;
    const edge=sign>0 ? track.left : track.right;
    for (let k=1; k<profile.length; k++) {
      const [u,y] = profile[k-1], [v,h] = profile[k];
      pieces.push(strip(cl,s,length,sign*(hw+u*kerb),sign*(hw+v*kerb),y,h,
        { mask, bend:true, edge0: k === 1 ? edge : null }));
    }
    pieces.push(strip(cl,s,length,sign*(hw+kerb),sign*(hw+kerb+apron),0.007,0.005,{mask,bend:true}));
    const straight=shoulderMask(track,sign,nearPit,mask);
    // Negative U distinguishes the straight from the rumble strip
    // in the shared material. The UVs still measure metres.
    if(straight.includes(1))pieces.push(strip(cl,s,length,sign*hw,sign*(hw+shoulder),0.014,0.006,
      {mask:straight,edge0:edge,su:-1,bend:true}));
  }
  const mat = new THREE.MeshStandardMaterial({ roughness:0.80 });
  mat.onBeforeCompile = shader => {
    shader.uniforms.kerbWet = wet;
    shader.uniforms.kerbWear={value:rubber};
    shader.uniforms.kerbLength={value:length};
    shader.uniforms.kerbRate={value:kerbPitch(length,track.scenery_seed)};
    shader.uniforms.finishScan = weathering();
    shader.uniforms.stripeTint={value:new THREE.Color(stripe)};
    shader.uniforms.apronTint={value:new THREE.Color(verge)};
    shader.uniforms.edgeBase={value:new THREE.Color(basecoat)};
    shader.uniforms.stripePlan={value:stripePlan};
    shader.uniforms.shoulder={value:new THREE.Vector3(hw,shoulder,drainage)};
    shader.uniforms.apronEdge={value:new THREE.Vector2(hw+kerb,apron)};
    shader.vertexShader = "attribute float kerbBank; varying float bank; varying vec2 kerbUV;\n"+shader.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n kerbUV=uv; bank=kerbBank;");
    shader.fragmentShader = noise+"varying vec2 kerbUV; varying float bank; uniform vec2 kerbRate; uniform float kerbWet,kerbLength; uniform sampler2D finishScan,kerbWear; uniform vec3 stripeTint,apronTint,edgeBase,shoulder; uniform float stripePlan; uniform vec2 apronEdge;\n"+shader.fragmentShader
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec2 q = abs(kerbUV);
        float w = clamp(fwidth(q.x)*0.22,0.001,0.22);
        // Separate the paint cycle from the shorter serrations. A
        // saw cut under the tape spans both colours of the block.
        float lap=q.x*kerbRate.x+step(0.,kerbUV.y)*.67;
        float stepWidth=fwidth(lap);
        float shape=clamp(.61*stepWidth,.001,.25);
        float edge=abs(fract(lap+.25)-.5);
        float red=mix(smoothstep(.25-shape,.25+shape,edge+.014*(vn(q*vec2(.67,22.))-.5)),
                      .5,smoothstep(.26,.82,stepWidth));
        float rib=abs(fract(lap*kerbRate.y+.5)-.5);
        float ribPx=stepWidth*kerbRate.y;
        float kerf=clamp(.59*ribPx,.008,.5);
        float seam=(1.-smoothstep(.032-kerf,.032+kerf,rib))*(.032/max(.032,kerf));
        float corner=smoothstep(-.91,.93,bank);
        // The same rubber map continues over the track limit onto the
        // blocks at an apex. Sample the signed lateral coordinate before
        // folding the two sides into the common paint pattern.
        vec2 rp=vec2(q.x/kerbLength,.5+.05*kerbUV.y);
        vec2 tyre=texture2D(kerbWear,rp).rg;
        float load=clamp(1.62*tyre.x+tyre.y,0.,1.);
        vec3 surface=texture2D(finishScan,kerbUV/9.17).rgb;
        vec3 grain=surface-texture2D(finishScan,kerbUV/9.17,1.82).rgb;
        float chips=texture2D(finishScan,q*0.5).g;
        float wear = 0.43*vn(q*vec2(0.68,13.0))+0.23*vn(q*23.0)+0.34*chips;
        float skid=vn(vec2(q.x*0.23,q.y*7.6+q.x*0.48));
        float cuts=vn(vec2(q.x*.95,q.y*28.+q.x*1.6+chips*.55));
        float band=1.-smoothstep(.016,.073,fwidth(q.y));
        float drag=(.61*skid+.39*wear)+.32*(cuts-.5)*band;
        float fill=smoothstep(.515,.918,drag+.23*load)*(.59+.41*load);
        // Worn shoulders on the raised blocks catch more rubber. Let
        // the exposed aggregate show through where paint has flaked off.
        float shoulderWear=smoothstep(.62,.93,.53*wear+.47*surface.b+.18*load+.19*seam);
        float block=abs(fract(.5*lap+.5)-.5)*2./kerbRate.x;
        float joint=(1.0-smoothstep(0.012,0.032+w,block))*(1.0-smoothstep(0.04,0.16,w));
        float slabIndex=mod(floor(.5*lap),floor(.5*kerbLength*kerbRate.x+.5));
        float age=h21(vec2(slabIndex,sign(kerbUV.y)));
        vec3 white=vec3(.291,.288,.270);
        vec3 paint=mix(white,stripeTint*.817,red);
        // Black bituminous joint between the track stripe and precast
        // blocks. Patches feather into the first centimetres of paint.
        float across=q.y-shoulder.x;
        float da=clamp(fwidth(across),.003,.16);
        float sealant=1.-smoothstep(.046-da,.046+da,across+.034*(wear-.5));
        float residue=0.;
        // The exit lip has a broader brushed concrete return than
        // the apex. Scuff the paint more on the exposed shoulder.
        float turf=q.y-apronEdge.x;
        float shoulderWidth=mix(.26+.24*mod(shoulder.z,2.),.065,corner);
        float skirt=step(0.,kerbUV.x)*smoothstep(-shoulderWidth-da,-shoulderWidth+da,turf);
        vec3 lip=mix(vec3(.091,.084,.074),vec3(.19,.176,.15),wear);
        paint=mix(paint,lip,skirt*(.79+.18*chips));
        float bandWidth=apronEdge.x-shoulder.x;
        // The high edge catches more rubber. On a wet shoulder the
        // colour of the exposed concrete darkens along each joint.
        float crest=abs(across-.73*bandWidth);
        float polish=(1.-smoothstep(.02,.45,crest))*(.26+.34*load);
        float scrub=vn(vec2(.46*q.x,q.y*17.+.74*q.x+.32*chips));
        float layup=mix(.61*wear+.39*chips,.56*scrub+.44*cuts,band);
        float exposed=smoothstep(.47,.93,layup+.23*load+.20*polish+.12*seam);
        paint=mix(paint,lip*(.58+.39*chips-.22*kerbWet),.73*exposed);
        paint*=1.-.3*polish-.087*load;
        float softness=max(fwidth(turf)*.68,0.006);
        if(turf>0.0) {
          float border=abs(turf-apronEdge.y+0.11);
          float line=1.0-smoothstep(0.055-softness,0.055+softness,border);
          float warn=abs(fract(q.x*0.40-0.30*turf)-0.5);
          float ribWidth=clamp(2.0*w,0.006,0.24);
          float hatch=(1.0-smoothstep(0.081-ribWidth,0.081+ribWidth,warn))
            *smoothstep(0.21,0.23,border)*(1.0-smoothstep(0.42,0.44,border));
          // Coloured anti-skid is laid over dark aggregate. Vary the
          // edge detail with the circuit's drainage system.
          float outside=apronEdge.y-turf;
          float second=1.-smoothstep(.038-softness,.038+softness,abs(outside-.36));
          float edgeBand=1.-smoothstep(.36-softness,.36+softness,outside);
          float boundary=shoulder.z<1.5 ? 0.0 : max(line,shoulder.z>3.5 ? hatch : 0.);
          if(stripePlan<1.5) {
            float blocks=1.-smoothstep(.18-w,.18+w,abs(fract((q.x+.24*turf)/4.)-.5));
            boundary=max(boundary,second*(stripePlan<.5 ? blocks : 1.));
          }
          vec3 topcoat=mix(apronTint,edgeBase,edgeBand*(stripePlan<2.5 ? .89 : .16));
          paint=mix(topcoat,white,boundary);
          float drain=1.-smoothstep(.046-softness,.046+softness,outside);
          float grate=.45+.38*cos(q.x*115.)*(1.-smoothstep(.008,.04,w));
          paint=mix(paint,vec3(.014+.042*grate),drain);
          residue=1.-smoothstep(.012,.074,abs(turf+.041*(chips-.5)));
          seam=0.0;
          joint*=0.28;
        }
        // Mineral filler shows through the thin coloured top coat on
        // the trafficked kerb. Older concrete blocks bleach unevenly.
        if(kerbUV.x<0.0) {
          sealant=0.;residue=0.;
          float u=q.y-shoulder.x, v=shoulder.y-u;
          float fw=clamp(fwidth(u),.004,.18);
          float gap=abs(fract(q.x*.667+.5)-.5)*1.5;
          joint=(1.-smoothstep(.003,.018+w,gap))*(1.-smoothstep(.006,.068,w));
          float lift=smoothstep(.015,.17,v);
          float tar=vn(q*vec2(.24,5.6)+wear*.4);
          vec3 slab=mix(vec3(.10,.095,.087),vec3(.38,.366,.345),wear)*(.77+.44*tar);
          float groove=1.-smoothstep(.043,.043+fw,abs(v-.16));
          float slots=(.49+.45*cos(q.x*88.))*(1.-smoothstep(.004,.021,w));
          seam=groove*(.54+.46*slots)+.38*(1.-lift);
          paint=slab;
          if(shoulder.z>1.5) {
            vec3 colour=shoulder.z>3.5 ? mix(apronTint,edgeBase,.81) : apronTint;
            float border=1.-smoothstep(.045-fw,.045+fw,abs(v-.36));
            float seal=1.-smoothstep(.27-fw,.27+fw,v);
            paint=mix(colour*(.82+.36*tar),white,border);
            paint=mix(paint,slab,seal);
          }
          fill*=.36;
        }
        // Outside the serrated blocks, the exposed dressing remains
        // visible through wheel paths and the feathered edges of repairs.
        if(turf>0. || (kerbUV.x<0. && shoulder.z>1.5)) {
          float rake=q.y+.19*sin(.35*q.x)+.27*(surface.g-.5);
          float scuffs=vn(vec2(q.x*.17,rake*3.6));
          float chip=smoothstep(.68,.86,.5*scuffs+.31*wear+.19*chips+.13*load);
          vec3 under=vec3(.092,.089,.087)*(.75+.5*surface.b);
          paint=mix(paint,under,.66*chip);
          float buff=vn(q*vec2(.10,1.8)+.23*scuffs);
          paint*=.74+.44*buff+.12*wear;
          fill=max(fill,.45*smoothstep(.70,.95,scuffs+.14*load));
        }
        float chalk=(0.004+0.024*age+0.023*wear)*(1.0-0.71*kerbWet);
        paint=mix(paint,vec3(0.19,0.184,0.174),chalk);
        paint*=(.69+.36*age)*(1.247-.51*chips);
        paint=mix(paint,vec3(0.106,0.095,0.084),
          max(shoulderWear,smoothstep(.56,.88,wear)));
        float grit=dot(grain,vec3(1.05,.84,-.98));
        paint*=clamp(1.+1.72*grit*(1.-.46*kerbWet)-.43*load,.16,1.83);
        paint=mix(paint,vec3(.022+.041*chips),max(.86*sealant,.69*residue));
        diffuseColor.rgb = mix(paint,vec3(0.043),fill)*(1.0-0.58*seam)*(1.0-0.69*joint);
        // A bevel in the concrete reflects the sky along one edge,
        // with a darker resin joint at its base. Fade the profile
        // before a single pixel covers the whole groove.
        float bed=smoothstep(.03,.29,across)*(1.-smoothstep(-.36,-.002,turf))*step(0.,kerbUV.x);
        float bevel=(.003+.006*corner)*(1.-smoothstep(.04,.27,rib));
        float cut=.0023*(1.-smoothstep(.012,.032,block))+.0013*(1.-smoothstep(.01,.068,rib));
        float relief=.0018*grit-bed*(bevel+cut);
      `)
      .replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>
        vec3 du=dFdx(-vViewPosition),dv=dFdy(-vViewPosition);
        vec3 su=cross(dv,normal),sv=cross(normal,du);
        float area=dot(du,su);
        vec3 slope=sign(area)*(dFdx(relief)*su+dFdy(relief)*sv)/max(1e-9,abs(area));
        normal=normalize(normal-clamp(slope,vec3(-.35),vec3(.35))*(1.-smoothstep(.10,.58,ribPx)));
      `)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor += 0.21*(wear-0.4)-0.54*kerbWet+0.20*seam-0.1*fill
          +0.07*shoulderWear+0.10*step(0.0,turf);
        roughnessFactor=clamp(roughnessFactor,.19,.985);
      `)
      .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
        // A dry block is broken up by grit and rubber. Only a thin
        // skin of standing water carries a full reflection of the sun.
        float scatter=(1.-.9*kerbWet)*(1.-.38*fill);
        reflectedLight.directSpecular*=1.-.66*scatter;
        reflectedLight.indirectSpecular*=1.-.36*scatter;`);
  };
  const mesh = new THREE.Mesh(kerbBanks(merge(pieces),track),markTrack(mat));
  mesh.userData.cover = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// Only put a stencil on an uninterrupted section of mown verge. Use
// the same exclusions as the gravel beds, pit entrance and pit exit.
export function vergeBlocks(track,side,gravel,nearPit) {
  const n=track.s.length, edge=side>0 ? track.left : track.right;
  const blocks=[];
  const seed=track.scenery_seed>>>0;
  const step=Math.max(1,Math.round((96+(seed>>>15)%24)/track.spacing));
  const first=((seed>>>9)+(side===1 ? 0 : Math.round(step/2)))%step;
  const span=Math.max(2,Math.round(45/track.spacing));
  for(let start=first;start+span<n;start+=step) {
    let free=true;
    for(let j=start;j<=start+span;j++) {
      if(gravel[j] || nearPit(edge[j])) { free=false;break; }
    }
    if(free)blocks.push([start,start+span]);
  }
  return blocks;
}

// Infill between painted bays. A street venue uses continuous drainage
// blocks. Other circuits can have a reinforced shoulder on one bank.
// This strip starts beyond the kerb and the full two-metre grass verge.
export function vergeInfill(track,side,bed,nearPit,painted) {
  const edge=side>0 ? track.left : track.right;
  const mask=new Uint8Array(edge.length);
  if(track.type!=="street" && !(track.scenery_seed & (side>0 ? 64 : 128)))return mask;
  for(let i=0;i<edge.length;i++) {
    if(bed[i] || painted[i])continue;
    const next=(i+1)%edge.length;
    if(!nearPit(edge[i]) && !nearPit(edge[next]))mask[i]=1;
  }
  return mask;
}

export function vergeArt(scene,track,strip,merge,beds,nearPit,atlas,noise,wet) {
  const {centerline,s,length,half_width,kerb,wall}=track;
  const inner=half_width+kerb+3.6,outer=Math.min(inner+5.9,wall-1.5);
  if(outer-inner<2.5)return;
  const pieces=[];
  for(const [side,bed] of beds) {
    const spans=vergeBlocks(track,side,bed,nearPit);
    const mask=new Uint8Array(s.length);
    for(const [start,end] of spans)mask.fill(1,start,end);
    // Negative V stores the lateral distance in metres instead of a
    // sponsor row. Both finishes use the same contour and draw call.
    const infill=vergeInfill(track,side,bed,nearPit,mask);
    if(infill.includes(1))pieces.push(strip(centerline,s,length,side*inner,side*outer,0.008,0.008,
      {mask:infill,sv:-side}));
    if(!spans.length)continue;
    const part=strip(centerline,s,length,side*inner,side*outer,0.008,0.008,{mask});
    const uv=part.attributes.uv;
    for(const [start,end] of spans) {
      const rows=[1,3,2,5,1,4,2,4,0];
      const design=rows[((track.scenery_seed>>>7)+Math.floor(start/8))%rows.length];
      for(let i=start;i<=end;i++) {
        const t=(s[i]-s[start])/(s[end]-s[start]);
        for(let j=0;j<2;j++)uv.setXY(2*i+j,side>0 ? t : 1-t,design+j*0.99);
      }
    }
    pieces.push(part);
  }
  if(!pieces.length)return;
  const paint=new THREE.MeshStandardMaterial({map:atlas,roughness:0.93});
  paint.onBeforeCompile=shader=>{
    shader.uniforms.turfWet=wet;
    shader.uniforms.finishScan=weathering();
    const mixes=[0x535353,0x5e5c5c,0x777671,0x46494c,0x8e8675];
    shader.uniforms.vergeMix={value:new THREE.Color(mixes[(track.scenery_seed>>>6)%mixes.length])};
    shader.uniforms.vergeSpan={value:new THREE.Vector2(inner,outer)};
    shader.fragmentShader=noise+"uniform float turfWet; uniform sampler2D finishScan; uniform vec3 vergeMix; uniform vec2 vergeSpan;\n"+shader.fragmentShader
      .replace("#include <map_fragment>",`
        if(vMapUv.y<0.0) {
          vec2 p=vec2(vMapUv.x,-vMapUv.y-vergeSpan.x);
          float across=vergeSpan.y-vergeSpan.x;
          float aggregate=vn(p*23.0)-0.5;
          float chips=vn(p*6.0+aggregate*0.31)-0.5;
          float damp=vn(p*vec2(0.32,1.37)+0.24*chips);
          vec2 width=max(vec2(0.003),fwidth(p));
          vec2 joint=abs(fract(p*vec2(1.25,2.5)+0.5)-0.5)*vec2(0.8,0.4);
          vec2 grout=(1.0-smoothstep(vec2(0.0),width+0.012,joint))*0.012/(width+0.012);
          float pores=(1.0-smoothstep(0.025,0.14,length(width)))*aggregate;
          float rubber=vn(vec2(p.x*0.074,p.y*6.0+sin(p.x*0.093)+chips*0.2));
          float flecks=1.0+0.58*pores+0.24*chips-0.18*damp-0.42*max(grout.x,grout.y);
          vec3 base=vergeMix*flecks*(0.94+0.19*rubber-0.34*turfWet);
          float stripe=abs(p.y-0.22);
          float white=1.0-smoothstep(0.045,0.064+width.y,stripe);
          float grate=1.0-smoothstep(0.11,0.13+width.y,abs(across-p.y-0.28));
          float drain=0.5+0.5*cos(131.0*p.x)*(1.0-smoothstep(0.012,0.046,width.x));
          base=mix(base,vec3(.407,.399,.362),white*(0.73+0.32*chips-0.33*damp));
          diffuseColor.rgb*=mix(base,vec3(0.018+0.049*drain),grate);
        } else {
          vec2 q=vec2(vMapUv.x,fract(vMapUv.y));
          float row=floor(vMapUv.y);
          float logo=clamp((q.x-.07)/.86,.005,.995);
          vec3 ink=texture2D(map,vec2(logo,(row+.07+.86*q.y)/6.)).rgb;
          vec2 aa=clamp(.5*fwidth(q),vec2(.002),vec2(.09));
          float dash=(q.x+.051*q.y)*43.;
          float tip=min(q.x,1.-q.x);
          float bars=(1.-smoothstep(.06-aa.x,.06+aa.x,tip))
            *mix(.85,smoothstep(.065,.10,abs(fract(dash)-.5)),1.-smoothstep(.16,.76,fwidth(dash)));
          float edge=min(q.y,1.-q.y);
          float line=(1.-smoothstep(.028-aa.y,.028+aa.y,edge))*min(1.,.028/aa.y);
          // Grass paint sticks to the tips. Fill, roller overlap and
          // worn patches belong to the ground, not the banner atlas.
          vec2 patchUV=q*vec2(7.42,1.07)+vec2(row*.16,.37);
          vec3 fibres=texture2D(finishScan,patchUV).rgb;
          float pass=vn(q*vec2(2.4,17.0));
          float film=.51*fibres.g+.27*pass+.22*fibres.r;
          float wear=smoothstep(.54,.79,film+.08*line);
          vec3 roots=vec3(.133,.141,.026)*(.47+fibres.b);
          ink=mix(ink,vec3(.59,.58,.54),max(line,bars*.61));
          ink*=.33+.31*fibres.b+.207*pass;
          diffuseColor.rgb*=mix(ink,roots,.055+.71*wear)*(1.-.32*turfWet);
        }
      `);
  };
  const panels=new THREE.Mesh(merge(pieces),markTrack(paint));
  panels.userData.cover=true;
  panels.receiveShadow=true;
  scene.add(panels);
}

// Break up the repeating panels with expansion joints, rain streaks,
// recessed fixings, scuffed concrete and unbranded sections of Armco.
export function barrier(shader, noise, banner) {
  shader.uniforms.finishScan=weathering();
  shader.uniforms.bookings={value:banner.userData.bookings};
  shader.fragmentShader = "#define PW_BOARD\n"+noise+boardGLSL+"\nuniform sampler2D finishScan;\n"+shader.fragmentShader.replace("#include <map_fragment>", `
    vec2 uv=vMapUv;
    vec2 tc=vec2(uv.x*8.4,uv.y);
    float design=booking(uv.x);
    float sheet=h21(vec2(floor(uv.x*2.),2.));
    float dirt=vn(tc*vec2(13.,1.8))*.55+vn(tc*vec2(3.2,.65))*.45;
    float joint=abs(fract(uv.x*2.+.5)-.5)*4.2;
    vec2 px=max(vec2(.0005),fwidth(tc));
    vec3 scuff=texture2D(finishScan,tc*.5).rgb;
    vec3 surface;
    float slope=0.;
    float seam=1.-smoothstep(.002,.021+px.x,joint);
    float boltY=abs(uv.y-.5)-.35;
    float rail=1.-step(-1.5,design);
    float printed=step(0.,design)*(1.-step(6.,design));
    vec2 decal=vec2(gl_FrontFacing ? uv.x : -uv.x,(.025+.95*uv.y)/6.);
    vec2 dx=dFdx(decal), dy=dFdy(decal);
    if(rail>.5) {
      // Three overlapping lengths of pressed W-beam. The middle
      // channel takes a pair of coach bolts at each lap joint.
      float h=fract(uv.y*3.)-.5;
      float fold=cos(12.56637*h);
      float visible=1.-smoothstep(.028,.112,px.y);
      slope=(.4*sin(12.56637*h)-.32*sin(6.28318*h))*visible;
      float lip=1.-smoothstep(.006,.019+px.y,(.5-abs(h))/3.);
      float shadow=1.-visible*(.051*fold+.28*lip+.05);
      surface=design< -2.5 ? vec3(.69,.69,.664) : vec3(.264,.274,.283);
      surface*=shadow*(.86+.26*scuff.b);
      boltY=h/3.;
    } else if(printed>.5) {
      // Vinyl is tensioned at the perimeter. Folds radiate out from
      // the lower tethers, with a narrow dark overlap at a splice.
      float edge=min(uv.y,1.-uv.y);
      float tuck=abs(fract(tc.x*1.43+.19*sheet)-.5);
      float crease=tuck-.73*edge+.061*(scuff.g-.5);
      float slack=(1.-smoothstep(.02,.21,edge))*(1.-smoothstep(.01,.10,px.x));
      slope=slack*crease*4.2*exp(-33.*abs(crease));
      // On a covered rail the two ridges of each beam still show
      // through the sheet. Let the tension change at the join.
      float rib=uv.y*37.69911+.13*(dirt-.5);
      float pull=(.028+.038*sheet)*(1.-smoothstep(.024,.103,px.y));
      slope+=sin(rib)*pull;
      decal.y+=.022*slope;
      surface=textureGrad(map,decal+vec2(0.,design/6.),dx,dy).rgb;
      surface*=.92+.12*scuff.b+.04*sheet-.47*pull*cos(rib)
               -.3*slack*(1.-smoothstep(.0,.022,edge));
    } else {
      surface=vec3(.97,.97,.95)*(.16+.19*scuff.b+.057*sheet);
    }
    float swipe=abs(tc.y-.43+.13*vn(tc*vec2(.37,2.2)));
    float scar=smoothstep(.58,.89,scuff.g+.12*dirt)*(1.-smoothstep(.03,.22,swipe));
    surface*=1.-.47*scar;
    surface*=(.81+.3*dirt)*(.57+.43*smoothstep(.01,.43,uv.y+dirt*.11));
    surface*=1.-(.41-.22*printed)*seam*min(1.,.025/px.x);
    float bolt=length(vec2(joint-.072,boltY));
    float lug=(1.-smoothstep(.009,.021+px.y,bolt))*min(1.,.029/max(px.x,px.y));
    diffuseColor.rgb*=mix(surface,vec3(.046),lug);`)
    .replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>
      // Finish the fold in world up, so the sun and the grazing sky
      // travel over the pressed ribs as the camera tracks the car.
      normal=normalize(normal-viewMatrix[1].xyz*slope);`);
}

// Fold the highlights over the pressed edges of metal cabinets.
// The section sizes come from each instance in metres. Fade the
// fold across the pixel footprint on the distant side of a pan.
function enamel(shader) {
  shader.uniforms.finishScan=weathering();
  const varying="varying vec4 panel; varying vec3 panelU; varying vec2 panelPatch;\n";
  shader.vertexShader=varying+shader.vertexShader.replace("#include <begin_vertex>",`#include <begin_vertex>
    vec3 across=vec3(normal.z+abs(normal.y),0.,-normal.x);
    mat3 basis=mat3(modelViewMatrix)*mat3(instanceMatrix);
    vec3 u=basis*across, v=basis*cross(normal,across);
    vec2 extent=vec2(length(u),length(v));
    panel=vec4((uv-0.5)*extent,extent*0.5);
    panelU=u/extent.x;
    panelPatch=0.57*panel.xy+instanceMatrix[3].xz*0.033;`);
  shader.fragmentShader=varying+"uniform sampler2D finishScan;\n"+shader.fragmentShader
    .replace("#include <color_fragment>",`#include <color_fragment>
      vec3 wear=texture2D(finishScan,panelPatch).rgb-0.5;
      diffuseColor.rgb*=1.0+0.41*wear.r+0.12*wear.g;`)
    .replace("#include <normal_fragment_maps>",`#include <normal_fragment_maps>
      vec2 pixel=max(fwidth(panel.xy),vec2(0.00025));
      vec2 d=panel.zw-abs(panel.xy);
      float radius=clamp(min(panel.z,panel.w)*0.166,0.0014,0.023);
      vec2 edge=(1.0-smoothstep(vec2(0.0),radius+0.52*pixel,d))*sign(panel.xy);
      edge*=radius/(radius+0.24*pixel);
      vec3 tangent=normalize(panelU-dot(panelU,normal)*normal);
      normal=normalize(normal+edge.x*tangent+edge.y*cross(normal,tangent));
      roughnessFactor=clamp(roughnessFactor+0.368*wear.b,0.25,0.79);`);
}

export function surroundings({ scene, track, offset, clearOf, addPt, rnd, mobile, banks, audience, venues, hyper, merge, flagSpots, gates=[] }) {
  const { centerline: cl, wall, heading, s } = track;
  const steel = new THREE.MeshStandardMaterial({ roughness:0.62, metalness:0.26 });
  const casing=steel.clone();
  casing.roughness=0.39;
  casing.onBeforeCompile=enamel;
  const emissive = new THREE.MeshBasicMaterial();
  const box = new THREE.BoxGeometry();
  const frame = new THREE.Matrix4(), tint = new THREE.Color();
  const batches = new Map();
  function part(geometry,material,color,x,y,z,w,h,d,angle=0) {
    const m = new THREE.Matrix4().makeRotationZ(angle).scale(new THREE.Vector3(w,h,d))
      .setPosition(x,y,z).premultiply(frame);
    // Local batches avoid drawing the entire circuit in the road mirror.
    const key = [geometry.id,material.id,Math.floor(m.elements[12]/235),Math.floor(m.elements[14]/235)].join("/");
    let batch = batches.get(key);
    if (!batch) batches.set(key,batch={geometry,material,instances:[]});
    batch.instances.push([m,color]);
  }
  const block = (...args) => part(box,steel,...args);
  const lamp = (...args) => part(box,emissive,...args);
  const white = new THREE.Color(4.8,5.2,6.1), warm = new THREE.Color(4.2,3.15,1.98);
  const amber = new THREE.Color(4.2,1.14,0.03);
  const metal = 0x73808a, dark = 0x233039;
  const marshals=audience.batch(frame,true,true);
  const marshal=(x,z)=>marshals.add(x,0.01,z,0.89,true,0,frame,0xe45219);
  const hill = new THREE.PlaneGeometry(2,2,28,16).rotateX(-Math.PI/2);
  const p = hill.attributes.position;
  for (let i=0; i<p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    // A long cut bank with a flattened crest and irregular shoulder.
    const v=z+.09*Math.sin(4*x-1.5*z)*(1-z*z);
    const reach=Math.max(0,1-x**4-v*v);
    const ridge=reach*reach*(2.-reach);
    p.setY(i,ridge*(0.86+0.11*Math.sin(5*x+2*z)+0.035*Math.cos(12*x-3*z)+0.042*rnd()));
  }
  hill.computeVertexNormals();
  function terrace(rows,covered,accent) {
    const roof = rows*0.66+4.1;
    const occupancy = 0.68+0.31*rnd();
    audience.stand(frame,{ rows,columns:52,run:1.16,rise:0.66,base:1.3,front:5.38,covered,occupancy });
    for (let r=0; r<rows; r++) {
      const h = 1.3+r*0.66, z = 5.5-r*1.16;
      block(0x3b444b,0,h/2,z,35,h,1.18);
    }
    for (let x=-17; x<=17; x+=4.25) {
      if (covered) {
        block(metal,x,roof/2,-7.1,0.15,roof,0.17);
        block(metal,x,roof-0.28,0,0.18,0.28,14.4);
        lamp(rnd()>0.7 ? warm : white,x,roof-0.52,5.7,3.24,0.10,0.2);
        if (Math.abs(x)<17) block(metal,x+2.12,roof-0.54,7.04,4.31,0.055,0.05,x%8.5 ? 0.17 : -0.17);
      }
      block(metal,x,1.8,6.22,0.05,1.35,0.06);

    }
    if (covered) {
      block(0x8b939c,0,roof,0,39,0.18,14.9);
      block(dark,0,roof-0.93,7.04,38,0.08,0.07);
    }
    block(metal,0,2.43,6.22,35,0.058,0.056);
    block(0x17202c,0,0.87,6.14,35,1.03,0.095);
    block(accent,0,0.99,6.22,35,0.27,0.06);
  }
  // One occupied storey over a podium, at the two ends of the main stand.
  function club(accent) {
    const bays=11, span=bays*3.2;
    const visitors = audience.batch(frame,true);
    const cladding=0xb7bfc0;
    block(dark,0,1.52,0,span,3.04,10);
    const y=3.1;
    for(let j=-4;j<=4;j++) {
      block(0x344350,j*3.77,1.56,5.03,3.54,2.88,0.11);
      block(cladding,j*3.77-1.88,1.56,5.16,0.16,2.98,0.31);
    }
    block(cladding,0,y,0,span+1,0.30,12);
    block(0x101a29,0,y+1.59,-1.12,span,3,7);
    block(metal,0,y+1.16,5.71,span,0.06,0.06);
    block(dark,0,y+0.52,5.71,span,0.72,0.04);
    for (let j=0;j<bays;j++) {
      const x = (j-(bays-1)/2)*3.2;
      const lit = rnd();
      const glass = lit<0.16 ? new THREE.Color(0.036,0.055,0.084) :
        (lit<0.53 ? new THREE.Color(0.69,0.46,0.27) : new THREE.Color(0.27,0.39,0.5)).multiplyScalar(0.44+0.98*rnd());
      lamp(glass,x,y+1.67,2.46,3.13,2.87,0.11);
      block(metal,x-1.59,y+1.68,4.64,0.12,3.2,0.14);
      block(dark,x,y+1.6,2.59,0.055,2.98,0.05);
      block(metal,x,y+0.64,5.7,0.052,1.1,0.05);
      if (lit>0.16) {
        lamp(lit<0.53 ? warm : white,x,y+2.9,2.64,2.57,0.105,0.08);
        const n = Math.floor(4*rnd());
        for (let k=0;k<n;k++) {
          const u = x-1.01+k*0.88+0.25*rnd();
          visitors.add(u,y+0.15,3.35+rnd()*1.94,0.39);
        }
      }
    }
    visitors.build();
    block(cladding,0,6.46,0.5,span+2,0.33,13);
    block(accent,0,6.36,7.04,span+1.98,0.19,0.08);
    // Screen the air handling units behind the parapet.
    for(const u of [-9,9]) {
      block(0x5e6c73,u,7.02,-2.1,4.65,0.89,2.45);
      for(let k=0;k<4;k++) block(metal,u,6.77+k*0.19,-0.83,4.65,0.052,0.13);
    }
  }
  buildVenues({scene,track,venues,hyper,merge,flagSpots,audience,frame,block,lamp,terrace,club,mobile,rnd});

  // Maintenance bay with a cab and equipment trailer. Keep vehicles
  // parallel to the service lane and outside the marshal sightline.
  const tyre = new THREE.CylinderGeometry(0.5,0.5,1,12).rotateX(Math.PI/2);
  const hardstanding = new THREE.PlaneGeometry().rotateX(-Math.PI/2);
  function transporter() {
    const livery = rnd()<0.5 ? 0xd8dad5 : 0x32415a;
    // Run up to the service road 3.9 m in front of the bay. The occlusion
    // below the trailer is still visible outside the shadow cascades.
    part(hardstanding,steel,0x565953,0,0.012,0.9,18,1,6.7);
    part(hardstanding,steel,0x2e3030,0,0.024,0,13.2,1,2.34);
    for(const x of [-7.4,7.4]) {
      part(hardstanding,steel,0xc2bca8,x,0.024,0,0.095,1,4.3);
      block(0x99958b,x,0.1,-1.93,1.08,0.17,0.22);
    }
    block(dark,0,0.84,0,13.4,0.46,2.39);
    block(livery,-1.54,2.41,0,10.55,2.78,2.58);
    block(0x29303b,-1.54,2.14,1.31,10.55,0.35,0.058);
    for (let x=-6.7;x<3.8;x+=1.16) block(0x727d85,x,2.41,1.301,0.027,2.76,0.02);
    block(metal,-1.54,3.78,1.31,10.65,0.07,0.072);
    block(dark,-1.54,1.06,1.31,10.65,0.12,0.072);
    for (let k=0;k<3;k++) block(0xc44328,0.3+k*0.51,2.76,1.33,0.32,1.31,0.054,-0.4);
    const paint=0xdde0d9, trim=0x182025;
    block(paint,5.52,1.6,0,2.7,1.63,2.46);
    block(0x253949,5.52,2.77,0,2.63,0.82,2.41);
    block(paint,5.48,3.36,0,2.68,0.43,2.48);
    block(paint,4.65,2.75,0,0.96,0.87,2.46);
    block(trim,6.89,3.15,0,0.21,0.098,2.43);
    block(trim,6.88,1.69,0,0.052,1.28,1.63);
    block(trim,6.78,0.65,0,0.36,0.48,2.44);
    block(metal,6.96,0.91,0,0.084,0.11,2.45);
    for(let j=0;j<4;j++) block(metal,6.92,1.26+0.27*j,0,0.054,0.047,1.63);
    for(const side of [-1,1]) {
      block(paint,6.7,2.77,side*1.18,0.129,0.84,0.11,0.17);
      block(trim,6.56,2.98,side*1.36,0.095,0.065,0.35);
      block(trim,6.59,2.75,side*1.51,0.2,0.48,0.14);
      block(0xd7d3bd,6.98,0.69,side*0.89,0.07,0.21,0.41);
      block(0xb85120,6.98,0.69,side*1.15,0.07,0.2,0.09);
      block(0xb12821,-6.74,0.77,side*0.92,0.087,0.18,0.45);
      block(trim,-6.83,2.36,side*0.55,0.051,2.33,0.054);
      block(0x3f5360,5.52,1.49,side*1.24,2.68,0.16,0.052);
      block(metal,4.86,0.67,side*1.21,0.86,0.14,0.17);
    }
    for (const x of [-5.8,-4.7,3,5.86]) {
      part(tyre,steel,0x15171c,x,0.52,0,1.03,1.03,2.61);
      part(tyre,steel,metal,x,0.52,0,0.57,0.57,2.65);
      part(tyre,steel,trim,x,0.52,0,0.29,0.29,2.68);
    }
    for (let x=-6.5;x<4;x+=2.5) lamp(amber,x,1.22,1.34,0.1,0.065,0.06);
  }

  let next = 0;
  for (let i=0; i<cl.length; i++) {
    if (s[i]<next) continue;
    next = s[i]+42+rnd()*30;
    for (const side of [-1,1]) {
      const setup = (distance,margin) => {
        const [x,y] = offset(cl,i,side*(wall+distance));
        if (!clearOf(x,y,wall+margin)) return false;
        frame.makeRotationY(heading[i]+(side<0 ? Math.PI : 0)).setPosition(x,0,-y);
        addPt(x,y);
        return true;
      };
      // Leave unspectated stretches of woodland and grass between venues.
      if (rnd()<0.62 && setup(39,33)) {
        const h=2.8+rnd()*3.9;
        banks.add(hill,frame,0,-0.065,0,29,h,21);
        banks.add(hill,frame,4,-0.08,-12,25,h*1.14,19);
      }
      if (rnd()<0.2 && setup(11.4,8)) {
        transporter();
        continue;
      }
      if (rnd()>0.54 || !setup(9.6,3.2)) continue;
      // Steel-framed marshal posts, light panel, safety equipment and aerial.
      block(0x343c44,0,1.37,-1.3,4.4,2.74,0.14);
      block(0x85919a,0,2.85,0,5,0.18,3.4);
      for (const x of [-2,2]) for (const z of [-1.3,1.3]) block(metal,x,1.42,z,0.09,2.84,0.09);
      lamp(warm,0,2.7,0.65,3.6,0.08,0.11);
      block(metal,-2,4.26,-1,0.045,3.2,0.045);
      lamp(amber,-2,5.9,-1,0.105,0.14,0.105);
      block(dark,1.4,2.12,1.36,1.08,0.77,0.16);
      block(0xaf2718,2.7,0.55,1,0.72,1.1,0.65);
      marshal(-1.3,0.56);
      if (rnd()>0.4) marshal(0.43,0.27);
    }
  }
  // Access arms, reflective sleeves and their sockets share the
  // marshal posts' batch and follow the road grade.
  for(const {x,y,i} of gates) {
    frame.makeRotationY(heading[i]).setPosition(x,0,-y);
    const span=gateHalfWidth, beam=0.84, red=0xaa2217, enamel=0xb8bbb3;
    block(0x454847,0,0.05,span,0.34,0.10,0.32);
    block(metal,0,0.46,span,0.108,0.84,0.108);
    block(dark,0,beam-0.064,span,0.145,0.071,0.145);
    for(const x of [-0.065,0.065])block(metal,x,beam+0.013,span,0.019,0.115,0.113);
    block(enamel,0,0.60,span,0.117,0.07,0.117);
    block(0x343635,0,0.05,-span,0.47,0.10,0.44);
    block(0x536469,0,0.58,-span,0.3,0.96,0.3);
    block(0x3b4045,0,1.067,-span,0.315,0.052,0.315);
    block(0x232625,0,beam,-span+0.151,0.174,0.19,0.124);
    for(const face of [-1,1]) {
      block(0x292c2e,face*0.168,beam,-span,0.055,0.125,0.152);
      block(metal,face*0.199,beam,-span,0.018,0.06,0.065);
      block(enamel,face*0.156,0.46,-span,0.016,0.092,0.204);
      block(dark,face*0.156,0.20,-span,0.019,0.052,0.204);
    }
    // Butt adjacent colours together. Two coincident strips shimmer
    // as the telephoto lens pans along the pit wall.
    const pitch=(2*span-0.13)/11;
    for(let j=0;j<11;j++)
      block(j%2 ? red : enamel,0,beam,span+0.046-(j+0.5)*pitch,0.081,0.088,pitch);
  }
  marshals.build();
  for (const {geometry,material,instances} of batches.values()) {
    const body=geometry===box && material===steel ? casing : material;
    const mesh = new THREE.InstancedMesh(geometry,body,instances.length);
    mesh.userData.followGrade=true;
    mesh.castShadow=material===steel && geometry!==hardstanding;
    if(geometry===hardstanding) mesh.userData.cover=true;
    mesh.receiveShadow=material!==emissive;
    instances.forEach(([m,c],i) => {
      mesh.setMatrixAt(i,m);
      mesh.setColorAt(i,tint.set(c));
    });
    scene.add(mesh);
  }
}

// Each 8.4 metre strip gets one complete repeat. Keep clear margins
// at either end so consecutive panels line up across the mounting seam.
function exhibitionBoards(ctx,seed) {
  const rolls=circuitPrints(seed);
  const paper="#f7f7f1";
  function label(s,x,y,font,ink,w) {
    ctx.fillStyle=ink;
    ctx.font=font;
    ctx.fillText(s,x,y,w);
  }
  function field(row) {
    ctx.setTransform(1,0,0,1,0,row*128);
    ctx.fillStyle=rolls[row][1];
    ctx.fillRect(0,0,1024,128);
  }
  ctx.save();
  ctx.textAlign="center";
  ctx.textBaseline="middle";
  field(0);
  if(rolls[0][0]==="aws") {
    for(const x of [128,384,640,896]) {
      label("aws",x,41,"bold 76px Arial",paper,125);
      ctx.save();
      ctx.translate(x,85);
      ctx.fillStyle="#ff9d00";
      ctx.fill(new Path2D("M-66 -7 Q-9 27 54 0 Q59 -2 56 3 Q2 43 -66 -3 Q-71 -9 -66 -7 M42 -5 Q55 -14 69 -9 Q70 3 58 15 L62 -4 Z"));
      ctx.restore();
    }
  } else {
    for(const x of [86,598]) {
      ctx.save();
      ctx.translate(x,64);
      ctx.fillStyle=paper;
      for(let i=0;i<12;i++) {
        ctx.rotate(Math.PI/6);
        ctx.beginPath();
        ctx.moveTo(-7,21);
        ctx.lineTo(0,i%3===0 ? 46 : 35);
        ctx.lineTo(6,21);
        ctx.fill();
      }
      ctx.beginPath(); ctx.arc(0,0,22,0,Math.PI*2);ctx.fill();
      ctx.lineWidth=2.75;
      ctx.strokeStyle=rolls[0][1];
      ctx.beginPath();
      for(const y of [-6,1,8]) {
        ctx.moveTo(-14,y);ctx.bezierCurveTo(-4,y-9,4,y+9,14,y);
      }
      ctx.stroke();
      ctx.restore();
      label("MSC",x+116,66,"bold 78px Georgia, serif",paper,141);
      label("CRUISES",x+288,67,"44px Georgia, serif",paper,181);
    }
  }
  // Individual blue and green sheets join at the panel seam. Round
  // counters and cut terminals stay readable even grazing the wall.
  field(1);
  ctx.fillStyle="#00a474";
  ctx.fillRect(512,0,512,128);
  for(const x of [258,770])aramco(ctx,x,64,431,90,paper);
  field(2);
  if(rolls[2][0]==="dhl") {
    ctx.fillStyle="#d70b28";
    for(const start of [64,785])for(const y of [63,74,85])ctx.fillRect(start,y,start===64 ? 202 : 175,5);
    ctx.save();
    ctx.transform(1,0,-.62,1,318,27);
    ctx.fill(new Path2D("M0 0 H136 Q182 0 182 30 H61 V21 H0 Z M72 36 H182 Q177 68 135 68 H0 V36 H63 V46 H119 Q127 46 130 36 H72 Z M195 0 H250 V22 H299 V0 H354 V30 H195 Z M195 36 H250 V68 H195 Z M299 36 H354 V68 H299 Z M367 0 H423 V30 H367 Z M367 36 H423 V47 H489 V68 H402 Q367 68 367 36"));
    ctx.restore();
  } else {
    label("Emirates",284,69,"bold 116px Georgia",paper,436);
    label("FLY BETTER",740,67,"bold 74px Arial",paper,432);
  }
  field(3);
  if(rolls[3][0]==="zero") {
    ctx.fillStyle="#0d438f";
    ctx.fill(new Path2D("M649 0 H1004 L965 128 H610 Z"));
    label("Heineken",318,68,"bold 120px Georgia",paper,496);
    label("0.0",814,68,"bold 116px Arial",paper,146);
    ctx.fill(new Path2D("M689 63 H730 V71 Z M897 63 L938 71 H897 Z"));
    ctx.save();
    ctx.translate(630,65);
    const star=new Path2D();
    for(let j=0;j<10;j++) {
      const a=j*Math.PI/5,r=j%2 ? 21 : 48;
      star.lineTo(r*Math.sin(a),-r*Math.cos(a));
    }
    star.closePath();
    ctx.fillStyle="#e52026";ctx.strokeStyle=paper;ctx.lineWidth=6;
    ctx.stroke(star);ctx.fill(star);
    ctx.restore();
  } else {
    for(const x of [259,770]) {
      label("salesforce",x,64,"bold 90px Arial",paper,422);
      ctx.fillStyle=paper;
      ctx.beginPath();ctx.arc(x+221,33,4,0,2*Math.PI);ctx.fill();
    }
  }
  field(4);
  ctx.fillStyle="#ce1523";
  for(const x of [67,579]) {
    ctx.save();ctx.translate(x,23);
    // A single overhanging P, with a slit running through the bar.
    ctx.fill(new Path2D(
      "M0 0 H360 Q378 0 378 15 Q378 29 360 29 H36 V82 H0 Z M36 11 V18 H339 Q345 18 345 14 Q345 11 339 11 Z "+
      "M50 39 H77 V82 H50 Z M89 39 H145 Q162 39 162 53 Q162 62 150 65 L164 82 H132 L118 66 H116 V82 H89 Z "+
      "M116 49 V58 H128 Q135 58 135 53 Q135 49 128 49 Z M174 39 H238 V49 H201 V55 H233 V65 H201 V72 H238 V82 H174 Z "+
      "M247 39 H274 V72 H293 V82 H247 Z M302 39 H329 V72 H346 V82 H302 Z M351 39 H378 V82 H351 Z"
    ),"evenodd");
    ctx.restore();
  }
  field(5);
  // Leave the stock behind the capitals visible between repeats.
  label("QATAR",258,66,"108px Georgia, serif",paper,337);
  label("AIRWAYS",689,65,"104px Georgia, serif",paper,462);
  ctx.restore();
}

export function signs(seed=0,exhibition=false) {
  const sheet = document.createElement("canvas");
  sheet.width = 1024; sheet.height = 768;
  const ctx = sheet.getContext("2d");
  const designs = [
    ["#111c34","#e93d28","PITWALL","RACING"],
    [seed&8 ? "#008546" : "#057c42","#f5db5b","APEX","MOTORSPORT"],
    [seed&4 ? "#db250a" : "#c4191a","#ffffff","NOVA","ENERGY"],
    [seed&1 ? "#095ca7" : "#03748b","#9deffa","VECTOR","ENGINEERING"],
    [seed&16 ? "#ffd709" : "#ffae08","#b71c0a","PITWALL","GP"],
    [seed&2 ? "#dbdcd9" : "#dd4716",seed&2 ? "#193143" : "#f5f0ea","MOTION","GRAND PRIX"],
  ];
  if(exhibition)exhibitionBoards(ctx,seed);
  else designs.forEach(([base,accent,name,tag],i)=>{
    ctx.save();
    ctx.translate(0,i*128);
    ctx.fillStyle = base; ctx.fillRect(0,0,1024,128);
    ctx.fillStyle = accent;
    ctx.strokeStyle=accent;
    if(name==="PITWALL") {
      ctx.transform(1,0,-0.34,1,22,0);
      for (let j=0;j<3;j++) ctx.fillRect(70+j*32,23,23,82);
    } else if(name==="NOVA") {
      // Broken ring on the red energy hoarding.
      ctx.lineWidth=13;
      for(let j=0;j<3;j++) {
        const start=j*2*Math.PI/3-0.38;
        ctx.beginPath();ctx.arc(133,64,40,start,start+1.81);ctx.stroke();
      }
      ctx.beginPath();ctx.arc(133,64,17,0,2*Math.PI);ctx.fill();
    } else if(name==="APEX") {
      ctx.beginPath();
      for(const [x,y] of [[66,102],[139,20],[182,102],[147,102],[133,63],[103,102]])ctx.lineTo(x,y);
      ctx.closePath();ctx.fill();
    } else if(name==="VECTOR") {
      ctx.lineWidth=15;
      for(const x of [91,125]) {
        ctx.beginPath();ctx.moveTo(x,26);ctx.lineTo(x+44,64);ctx.lineTo(x,102);ctx.stroke();
      }
    } else {
      ctx.lineWidth=11;
      for(const y of [42,64,86]) {
        ctx.beginPath();ctx.moveTo(64,y+10);ctx.bezierCurveTo(116,y-38,114,y+34,180,y-9);ctx.stroke();
      }
    }
    ctx.fillStyle = i<4 ? "#f2f3f0" : accent;
    ctx.textBaseline = "middle";
    ctx.font = i===1 ? "bold 106px Georgia, serif" : "900 100px Arial, sans-serif";
    ctx.fillText(name,207,68,468);
    ctx.fillStyle = accent;
    ctx.font = i===4 ? "900 89px Arial, sans-serif" : "bold 51px Arial, sans-serif";
    ctx.fillText(tag,687,68,268);
    ctx.restore();
  });
  const tex = new THREE.CanvasTexture(sheet);
  tex.userData.bookings=boardPlan(seed);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

const gateHalfWidth=2.34;

// The centreline clearance test ends the service road well before
// the pits. Continue under the pit apron only when its full width
// fits inside the narrow side of the pit ribbon. Keep the gate
// where the service road was last clear of pit traffic.
export function joinServiceLane(track,edge,mask) {
  const {wall,s,length,centerline:cl}=track, n=mask.length;
  const path=track.pit?.path, gates=[];
  const distance=new Float32Array(n).fill(64);
  if(!path?.length)return {distance,gates};
  const point=(i,d)=>{
    const [x,y]=cl[i];
    return [x+(edge[i][0]-x)*d/wall,y+(edge[i][1]-y)*d/wall];
  };
  const onApron=([x,y])=>path.some(([u,v])=>(u-x)**2+(v-y)**2<5.8**2);
  const original=mask.slice();
  for(let i=0;i<n;i++) {
    if(original[i]===original[(i+n-1)%n])continue;
    const sign=original[i] ? -1 : 1;
    // A mask entry represents the section starting at that vertex.
    const at=k=>(i+n+sign*k)%n;
    const metres=k=>{
      const ds=Math.abs(s[at(k)]-s[i]);
      return Math.min(ds,length-ds);
    };
    let count=0;
    for(let k=1;k<n && metres(k)<2*wall+10;k++) {
      const j=at(k);
      if(original[sign===1 ? at(k-1) : j])break;
      if(onApron(point(j,wall+2.2)) && onApron(point(j,wall+7.5))) {
        count=k;
        break;
      }
    }
    if(!count)continue;
    for(let k=0;k<count;k++)mask[at(sign===1 ? k : k+1)]=1;
    for(let k=count;k>-n && metres(k)<64;k--) {
      distance[at(k)]=Math.min(distance[at(k)],k>0 ? -metres(k) : metres(k));
    }
    const [x,y]=point(i,wall+4.85);
    gates.push({x,y,i});
  }
  return {distance,gates};
}

// Follow both wall polylines through tight bends.
export function serviceLanes(scene,track,strip,merge,nearPit,clearOf) {
  const {centerline: cl,wall,s,length} = track;
  const pieces=[], distances=[], gates=[];
  for (const side of [1,-1]) {
    const edge = side>0 ? track.wall_left : track.wall_right;
    const mask = new Uint8Array(cl.length);
    for (let i=0;i<cl.length;i++) {
      const [x,y] = edge[i];
      const u = x+(x-cl[i][0])*0.29, v = y+(y-cl[i][1])*0.29;
      if (clearOf(u,v,wall+2) && !nearPit([u,v])) mask[i] = 1;
    }
    const access=joinServiceLane(track,edge,mask);
    gates.push(...access.gates);
    for(let j=0;j<=cl.length;j++) {
      const d=access.distance[j%cl.length];
      distances.push(d,d);
    }
    pieces.push(strip(cl,s,length,side*(wall+2.2),side*(wall+7.5),0.006,0.006,{mask}));
  }
  const material = new THREE.MeshStandardMaterial({color:0x525455,roughness:0.83});
  material.onBeforeCompile = sh=>{
    sh.uniforms.finishScan=weathering();
    sh.vertexShader = "attribute float approach; varying vec3 lane;\n"+sh.vertexShader
      .replace("#include <begin_vertex>",`#include <begin_vertex>
        lane = vec3(uv.x,abs(uv.y)-${(wall+2.2).toFixed(4)},approach);`);
    sh.fragmentShader = "uniform sampler2D finishScan; varying vec3 lane;\n"+sh.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        vec2 p=lane.xy;
        float margin=abs(p.y-2.65);
        vec3 scan=texture2D(finishScan,p/7.5).rgb-0.5;
        vec3 stain=texture2D(finishScan,p*vec2(0.027,0.093)).rgb-0.5;
        vec2 px=max(fwidth(p),vec2(0.002));
        float path=abs(margin-1.34+0.15*stain.r);
        float rubber=1.0-smoothstep(0.03,0.48,path);
        float chips=0.52*scan.r+0.22*scan.g+0.38*stain.b;
        float grit=smoothstep(2.17,2.72,margin+chips*0.37);
        vec3 road=diffuseColor.rgb*(1.0+1.32*chips-0.149*rubber);
        road=mix(road,vec3(0.135,0.116,0.091)*(1.0+chips),grit*0.69);
        float stripe=1.0-smoothstep(0.018,0.082+px.y,abs(margin-2.41+scan.r*0.021));
        float dash=smoothstep(0.54,0.58,abs(fract(p.x/6.0)-0.5)*2.0);
        float line=(1.0-smoothstep(0.025,0.094+px.y,margin))*dash;
        float paint=max(stripe,line)*min(1.0,0.11/px.y)*smoothstep(3.6,5.4,lane.z);
        float stopLine=(1.0-smoothstep(0.062,0.123+px.x,abs(lane.z-3.1)))*min(1.0,0.19/px.x);
        paint=max(paint,stopLine*(1.0-smoothstep(2.23,2.41,margin)));
        diffuseColor.rgb=mix(road,0.35*vec3(1.0,0.966,0.88),paint*clamp(0.78+chips,0.0,1.0));
        // The shadow cascade cannot resolve a socket seen end-on.
        // The soft contact at the feet remains in diffuse skylight.
        vec2 base=vec2(lane.z,margin-${gateHalfWidth});
        float gap=length(max(abs(base)-vec2(0.18,0.17),vec2(0.0)));
        float baseShade=0.71*exp(-gap*7.45)/(1.0+3.4*px.x);
        float armShade=0.075*exp(-abs(lane.z)*1.76);
        diffuseColor.rgb*=1.0-baseShade-armShade;
      `);
  };
  const geometry=merge(pieces);
  geometry.setAttribute("approach",new THREE.Float32BufferAttribute(distances,1));
  markTrack(material);
  const mesh = new THREE.Mesh(geometry,material);
  mesh.userData.cover = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return gates;
}
