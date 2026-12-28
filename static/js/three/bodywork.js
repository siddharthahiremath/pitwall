// The NOVA file uses metres, with X forward and Z across the car.
// Each profile defines a continuous change of coordinates shared by the
// various material islands, level meshes and shadow passes. Kingpins, the
// cockpit aperture, wheel housings and the floor stay on their hardpoints.
import { BufferAttribute, BufferGeometry, Vector2, Vector3 } from "three";

// Keep the lower T-cam's view of both mirrors clear of the halo. Move
// the housings, optical surface and pickup point by the same amount.
export const mirrorLift=0.005, mirrorOut=0.016;
// The return, adjustment screws and glass share a fixed lower pivot.
// Derive the height in the rear-view camera from that same hinge.
export function mirrorHeight(design,y) {
  return y+mirrorLift+((design?.mirrorScale ?? 1)-1)*(y-.736);
}

// Drop the bridge on the lower cowl.
export const bridgeDrop=.026;

// Transverse strain per metre of height on the rear wing. The print
// shader unwinds the same taper before looking up the flap artwork.
export const rearSlope=.433, rearNeutral=.903;
export const rearPin={x:-2.985,y:1.0815,span:.472};
export function rearBend(span) {
  const u=Math.min(1,span/.55);
  return u*u*(1.55-.55*u*u);
}

// Pod shoulder lift, lower flank inset, engine width change, nose camber,
// nose width change, fin trailing height / sweep, mirror flick angle,
// outer intake pinch, inlet extension and rear wing tip drop. Lengths are in metres.
const garageProfiles = [
  { twinIntake:true, lift: 0.048, inset: 0.067, waist: -0.024, rise: -0.035, width: -0.14, tip: 0.76, sweep: 0.18, rake: 0.07, pinch:0.046, brow:0.036, rearDrop:0.032 },
  { bowedFin:true, lift:-0.029, inset: 0.016, waist:  0.019, rise:  0.019, width:  0.12, tip: 0.61, sweep: 0.05, rake: 0.19, pinch:0.004, brow:0.009, rearDrop:0.018 },
  { lift: 0.016, inset: 0.089, waist:  0.012, rise: -0.013, width:  0.04, tip: 0.82, sweep: 0.29, rake: 0.13, pinch:0.024, brow:0.073, rearDrop:0.041 },
  { lift:-0.048, inset: 0.052, waist: -0.016, rise:  0.008, width: -0.09, tip: 0.69, sweep:-0.07, rake: 0.24, pinch:0.032, brow:0.015, rearDrop:0.050 },
];

// Match the order of the seven visibility bakes, including the
// short mirrors, narrow inlet and raised sidepods.
const shortArm={...garageProfiles[2],shortMirrors:true};
const blade={...garageProfiles[3],narrowIntake:true,spoonWing:true,
  foldedMirrors:true,mirrorScale:.68,
  lift:.035, inset:.084, pinch:.044, brow:.047, width:-.105, rearDrop:.032};
const raised={raisedPod:true,lift:-0.005, inset:0.037, waist:-0.006, rise:-0.019, width:-0.045,
  tip:0.647, sweep:0.350, rake:0.082, pinch:0.042, brow:0.035, rearDrop:0.030};
export const bodyProfiles=[...garageProfiles,shortArm,blade,raised];

export function bodyDesign(car) {
  const name = String(car.owner || car.name || (car.slot ?? "")).split("#")[0].toLowerCase();
  let hash = 2166136261;
  for (let i=0;i<name.length;i++) hash = Math.imul(hash ^ name.charCodeAt(i),16777619);
  return bodyProfiles[(hash >>> 12) % bodyProfiles.length];
}

function ramp(a,b,x) {
  const f = Math.min(1,Math.max(0,(x-a)/(b-a)));
  return f*f*(3-2*f);
}

function inFloorEdge(x,y,s) {
  return x>-1.49 && x<0.56 && s>0.68 && y<0.34;
}

function displace(d,x,y,z,out,withHoop=true,wrap) {
  const point=section(d,x,y,z,out,withHoop,wrap);
  // Draw the cover and inner ducts in towards the narrow roll blade.
  // Blend continuously down the headrest and back along the spine.
  if(d.narrowIntake && x<-.235 && point.x>.668 && Math.abs(z)<.35) {
    const taper=ramp(-1.58,-.65,x)*ramp(-.235,-.273,x)*ramp(.35,.205,Math.abs(z));
    const rise=ramp(.668,.90,point.x);
    point.y*=1.-taper*rise*(.48+.26*ramp(.926,1.026,point.x));
  }
  return point;
}

function shoulderArc(x) {
  return .071*ramp(-.187,.062,x)*ramp(.484,.011,x)
    +.009*ramp(-.141,.064,x)*ramp(.33,.128,x)
    -.017*ramp(-.18,.014,x)*ramp(.237,.061,x);
}

function section(d,x,y,z,out,withHoop,wrap) {
  const s = Math.abs(z);
  // Roll both rear elements through the same spanwise curve. Keep
  // the centre actuator at the factory pivot. The endplates, gurney
  // strip and lamp rails follow the mainplane into the swept tips.
  if(x< -2.13) {
    const bow=rearBend(s);
    const weight=ramp(.565,.754,y)*ramp(-2.27,-2.49,x)*ramp(.653,.562,s);
    const fitted=y-d.rearDrop*bow*weight;
    // Bring the foot of each endplate in to the beam wing. Taper the
    // two foils together, leaving the exhaust and actuator on centre.
    const fair=ramp(.306,.411,y)*ramp(-2.264,-2.435,x);
    const flare=Math.max(ramp(.125,.398,s),ramp(.543,.746,y));
    return out.set(fitted,z*(1+rearSlope*(fitted-rearNeutral)*fair*flare));
  }
  // Move each probe and its shaft together. The blade carries the
  // pickups on its base instead of the two upper shoulders.
  if(x< -0.34 && x> -0.439 && y>0.893 && y<0.939 && s>0.115 && s<0.205)
    return d.narrowIntake ? out.set(y-.066,z*.47) : out.set(y+.039,z);
  // Carry the airbox crown up to the base of the recorder. Fade into
  // the original shoulder outside the intake and below the headrest.
  let airboxLift=0, airboxInset=0;
  if(x<-0.25 && x>-1.32 && s<0.17 && y>0.715) {
    const lift=ramp(-1.32,-0.46,x)*ramp(-0.25,-0.346,x)
      *ramp(0.715,0.909,y)*ramp(0.17,0.09,s);
    airboxLift=0.081*lift;
    // A narrow roof over the intake, with a wider base for the ducts.
    airboxInset=0.20*ramp(0.75,0.937,y)*ramp(-1.04,-0.54,x)
      *ramp(-0.25,-0.334,x)*ramp(0.169,0.106,s);
  }
  // Retain clearance above the driver's sightline. The forward arc and
  // pillar share a profile that blends out at both rear stays.
  if(x>-0.325 && x<0.815 && y>0.675 && s<0.393) {
    const hoop=ramp(-0.325,0.412,x)*ramp(0.815,0.623,x)*ramp(0.393,0.371,s)
      *ramp(0.675,0.832,y)*Math.max(ramp(0.077,0.197,x),ramp(0.128,0.192,s));
    const crown=0.035+0.015*ramp(0.202,0.0,s)-0.15*(y-0.923)*ramp(0.814,0.885,y);
    // The stays meet the shoulders well aft of the driver's arms.
    // Taper towards the pads and lift the curved bridge over the
    // centre post. Let the post merge gradually into the scuttle.
    const arcY=y+airboxLift-hoop*crown;
    const arcZ=s*(1-.15*hoop-airboxInset);
    const stay=ramp(-.317,-.127,x)*ramp(.046,-.136,x)*ramp(.164,.212,s)*ramp(.683,.813,y);
    const bridge=ramp(-.118,.149,x)*ramp(.806,.65,x)*ramp(.691,.83,y)
      *Math.max(ramp(.077,.197,x),ramp(.168,.215,s));
    const height=arcY+(.027-.17*(arcY-.889))*bridge-(.032+.14*(arcY-.86))*stay;
    const side=arcZ-stay*(.039+.105*(arcZ-.26));
    const post=d.narrowIntake ? .37*ramp(.456,.545,x)*ramp(.094,.038,s)*ramp(.675,.73,y) : 0;
    // The low cowl carries a shallower crown. The bridge
    // blends into the post and the stays above the sight line.
    const drop=d.narrowIntake ? bridgeDrop*ramp(.04,.328,x)*ramp(.764,.848,height) : 0;
    const top=height-drop, lateral=side*(1-post);
    if(!withHoop)return out.set(top,Math.sign(z)*lateral);
    // A halo is a continuous arch. Roll the two shoulders out and down
    // behind the steering wheel, then deepen the centre insert. Blend
    // back to the original pads below the arc and the foot of the post.
    const rail=ramp(.713,.856,top)*Math.max(ramp(.072,.106,x),ramp(.135,.176,lateral));
    // The low bridge has a lower, wider crown and a deeper inside
    // return. Keep the extra spread on the arch, above the pillar,
    // and bring it back to zero before the side mounts.
    // Blend into the underside before the painted crest. The crest
    // stays above both shoulders when seen from a trackside lens.
    const reshape=d.narrowIntake ? rail*ramp(.75,.818,top) : 0;
    const crownDrop=reshape*ramp(-.04,.139,x)*ramp(.66,.49,x)
      *(.0067+.0033*ramp(.197,.003,lateral)+.0055*ramp(.158,.02,lateral)*ramp(.921,.87,top)
        -.0065*ramp(.895,.908,top)*ramp(.30,.445,x));
    const fall=shoulderArc(x)*rail+crownDrop;
    const lip=ramp(.334,.458,x)*ramp(.657,.563,x)*rail
      *(.003+.35*(height-.918)+.006*ramp(.129,.011,lateral)+.009*ramp(.427,.508,x));
    const spread=rail*lateral/Math.hypot(lateral,.119)
      *.084*ramp(-.16,.277,x)*ramp(.546,.373,x);
    // The rear fairings flatten into the two stays.
    const taper=.23*rail*ramp(-.23,-.094,x)*ramp(.41,.163,x);
    const flare=reshape*.034*lateral/Math.hypot(lateral,.061)*ramp(.094,.384,x)*ramp(.602,.478,x);
    const dz=Math.sign(z)*(spread+flare-taper*(lateral+spread-.264));
    if(wrap)wrap.set(fall-lip,-dz);
    return out.set(top-fall+lip,Math.sign(z)*lateral+dz);
  }
  // Fade the mirror displacement into the side of the tub behind
  // the trailing lip. Keep both faces of the lip on the same contour.
  if(x>.266 && x<.56 && y>.635 && s>.381) {
    const mount=ramp(.381,.46,s)*ramp(.635,.70,y)*ramp(.266,.292,x);
    const lift=mirrorHeight(d,y)-y;
    const root=ramp(.683,.713,y);
    return out.set(y+mount*(mirrorLift+(lift-mirrorLift)*root),z+Math.sign(z)*mirrorOut*mount);
  }
  // Blend from the wide cockpit flange to the crash structure.
  // Blend out along each arm before the rocker to keep both kingpins fixed.
  if(x>0.805) {
    const root=ramp(0.805,1.585,x);
    const taper=root*ramp(0.385,0.185,s)*ramp(0.064,0.172,y);
    const nose=ramp(1.22,1.67,x)*ramp(2.67,2.23,x)*taper;
    // Raise the front bulkhead over the rack. The continuous fall
    // towards the tip carries its paint and both wishbone roots with it.
    const bridge=ramp(.852,1.556,x)*ramp(2.506,1.723,x)*ramp(.19,.41,y)*ramp(.449,.224,s);
    const narrow=taper*(0.246-0.51*d.width+0.021*ramp(2.05,2.64,x));

    // Carry the front pick-ups and the four wing roots out with the
    // nose. The mounting strip of each flap must stay close to straight
    // even on the coarsest chassis. Fade across the span of the foil.
    const flare=(0.098+0.069*ramp(1.91,2.52,x))*ramp(0.97,1.96,x);
    const cheek=(0.47-s)*ramp(0.47,.372,s)*flare*Math.tanh(z*24);

    // A gull-shaped mainplane. The centre arches under the crash box,
    // dips by the flap adjuster and rolls up along the endplate. The
    // four foils, their spacers and the fasteners follow one section.
    // The nose bridges the centre of the mainplane. Bring its crown
    // up gradually. The foil's short ramp alone would lift the skin
    // faster than its longitudinal slope and fold the paint under it.
    const center=ramp(.157,.293,y)*ramp(.333,.136,s);
    const span=((1-center)*ramp(2.012,2.142,x)+center*ramp(1.825,2.472,x))*ramp(.49,.355,y);
    const arch=ramp(0.687,0.14,s);
    const roll=ramp(0.752,0.986,s);
    // The outer blades end at 965 mm and the endplate starts at
    // 969 mm. Keep the plate tall while reducing the incidence of
    // the flaps in front of the tyre. Carry the leading edge around
    // the turn into the foot of the endplate.
    const inboard=s<.967;
    const wing=ramp(2.014,2.119,x);
    const flap=inboard ? wing*ramp(2.551,2.412,x) : 0;
    const curl=1-(.7+d.rake)*flap;
    const throat=ramp(.43,.924,s)*(1-roll*curl);
    const clearance=0.016+0.027*arch+0.014*roll;
    const chord=ramp(0.058,0.314,s)*(1-0.392*roll*curl);
    const incidence=0.458+0.32*d.rake+0.069*arch-0.131*throat;
    const camber=(y-0.091)*(incidence-1)*chord;
    const up=span*(clearance+camber-0.006*throat);
    // Seat each outward return in the inner skin of the endplate.
    const reach=inboard ? .006*ramp(.61,.956,s)*span : 0;
    const tipInset=(.003+.022*d.rake)*ramp(.24,.92,s)*span;
    const rise=ramp(.41,.97,s);
    const fence=rise*rise*wing;
    const lip=.45*fence*(y+up-.151)*curl-.005*flap*roll;
    // The upper skin has a transverse crown. Leave the centreline
    // at the antenna pickups, then roll the decal surface down towards
    // the cheeks. Measure across the finished width so a wider nose
    // gets the same curvature around the centreline.
    const side=z*(1-narrow-tipInset+reach)+cheek;
    const distance=Math.abs(side);
    const hood=ramp(.888,1.423,x)*ramp(2.664,2.462,x)
      *ramp(.236,.147,distance)*ramp(.147,.28,y);
    const camberDrop=.0095*hood*(1-Math.exp(-side*side/.011));
    const height=y+d.rise*nose+up+lip+.074*bridge-camberDrop;
    // This profile has a shallow upper stack and a separate leading
    // blade. Ease the roots down onto the wider nose, with the same
    // displacement on both sides of the fixed / adjustable split.
    if(d.spoonWing && x>1.916) {
      const centre=ramp(1.916,2.282,x)*ramp(.322,.063,s);
      const relief=ramp(2.014,2.156,x)*ramp(.052,.153,s)*ramp(.756,.178,s);
      const foil=Math.max(0,height-.104)*.422*relief;
      const stem=ramp(2.411,2.728,x)*ramp(.298,.111,s);
      return out.set(height-.012*centre-foil,side+.018*stem*Math.tanh(z*31));
    }
    return out.set(height,side);
  }

  // Roll the edge down to a thin floor between the tunnels. Keep the
  // leading scoop high and let the rear edge sweep up ahead of the tyre.
  let floorLift=0;
  if(inFloorEdge(x,y,s)) {
    const edge=ramp(0.68,0.79,s)*ramp(0.34,0.174,y);
    const floor=ramp(-1.49,-0.86,x)*ramp(0.22,-0.23,x);
    const scoop=ramp(-0.09,0.38,x)*ramp(0.56,0.47,x);
    floorLift=edge*(0.28*scoop-0.57*floor)*Math.max(0,y-0.055);
  }

  // Tuck the inlet under the upper lip. Blend to the sidepod shoulder
  // over the descending ramp so the outlet and radiator travel together.
  const deck = y - 0.235*Math.min(0,x+0.25);
  const pod = ramp(-1.63,-1.22,x)*ramp(0.49,0.14,x)*ramp(0.14,0.29,y)
    *ramp(0.226,0.414,s)*ramp(0.81,0.693,s)*ramp(0.69,0.56,y);
  const top = ramp(0.32,0.539,deck);
  const intake=ramp(-0.19,0.19,x)*ramp(0.5,0.33,x)*ramp(0.43,0.637,s);
  const pinch=d.pinch*intake*(0.68-0.92*ramp(0.404,0.558,y));
  const shoulder = pod*(d.lift*(0.2+0.8*top)-0.016*ramp(-0.46,0.08,x)+pinch);
  const cut = pod*(d.inset*(1-top)+0.019*top-0.57*d.pinch*intake);
  const engine = ramp(-2.13,-1.54,x)*ramp(-0.43,-0.91,x)*ramp(0.29,0.5,y)
    *ramp(0.0,0.14,s)*ramp(0.35,0.19,s);
  // Open the radiator throat to the flanks of the monocoque. Its
  // inboard corner starts lower, with a straighter upper lip above
  // the undercut. Apply this to the internal baffles and core too.
  const mouth=ramp(-0.85,0.14,x)*ramp(0.62,0.40,x)*ramp(0.235,0.391,y)*ramp(0.718,0.539,y);
  const aperture=mouth*ramp(0.138,0.421,s)*ramp(0.821,0.688,s);
  const span=ramp(0.395,0.683,s);
  const flare=aperture*(-0.055+(0.109-0.55*d.pinch)*span);
  const lip=aperture*(0.023+0.013*span+(0.012+0.026*span)*ramp(0.56,0.399,y));
  // The upper skin runs continuously into the head surround and the
  // mirror stand. Fade BOTH offsets to zero before the rigid sections
  // above. A step here inverts the normal where its 0.5 mm stencil
  // crosses the join, even when the triangles still face upwards.
  let shell=1;
  if(y>.49 && x>-.49) {
    // Start the stand transition on the long shoulder. A short fade
    // across the last 120 mm would pinch the sparse triangles at
    // the inboard lip and turn the top surface back under the duct.
    const surround=ramp(.566,.675,y)*ramp(-.49,-.325,x);
    const stand=ramp(.49,.635,y)*ramp(.312,.381,s)*ramp(-.49,.266,x)*ramp(.77,.56,x);
    shell=(1-surround)*(1-stand);
  }
  // Roll the raised pod up behind the cockpit. The outboard crest runs
  // above the descending exit, across both the cover and the louvres.
  // Fade in both height coordinates so it meets the flat floor without a step.
  let swell=0;
  if(d.raisedPod && x<0.106 && x> -1.52 && s>0.381 && s<.769 && y>.14) {
    const run=ramp(-1.52,-.94,x)*ramp(0.106,-0.352,x);
    const shelf=ramp(0.381,0.516,s)*ramp(.769,.632,s);
    const crest=s-0.567;
    const offset=0.012+0.059*Math.exp(-crest*crest/0.014)+0.010*ramp(-.47,-1.08,x);
    swell=shelf*run*ramp(.14,.364,y)*ramp(.21,.511,deck)*offset;
  }
  return out.set(y+shell*(shoulder+lip)+floorLift+airboxLift+swell,
    z*(1-airboxInset)+Math.sign(z)*(d.waist*engine+shell*(flare-cut)));
}

// NOVA's cowl and nose meet at a return only a few millimetres deep.
// The vertices on the outer skin inherited the cut faces' normals and
// sky visibility. Fit a common tangent across the seam before bending
// the shell to suit each chassis. Distances are in metres.
const crowns=new WeakMap(), shells=new WeakSet();
export function noseCrown(geo) {
  if(crowns.has(geo))return crowns.get(geo);
  const {position:p,normal:n,skyAccess:ao}=geo.attributes;
  let normal,sky,position;
  for(let i=0;i<p.count;i++) {
    const x=p.getX(i);
    if(x<.997 || (x>1.117 && x<1.94) || x>2.28)continue;
    const y=p.getY(i),z=p.getZ(i),s=Math.abs(z);
    if(s>.261)continue;
    const sq=z*z;
    let w,nx,nz;
    if(x<1.117) {
      // The shoulder turns much more sharply outside 220 mm.
      const edge=Math.max(0,s-.22);
      const skin=.6234-.233*(x-1.05)-sq*(.07+sq*(5+245*sq))-1380*edge**3;
      w=ramp(.997,1.043,x)*ramp(1.117,1.062,x)*ramp(.259,.245,s)
        *ramp(.017+edge*.5,.005+edge*.31,Math.abs(y-skin));
      nx=.233;
      nz=z*(.14+sq*(20+1470*sq))+Math.sign(z)*4140*edge**2;
    } else if(x<2.09) {
      const skin=.384-.204*(x-2)-sq*(.28+52*sq);
      w=ramp(1.94,1.986,x)*ramp(2.09,2.02,x)*ramp(.161,.12,s)*ramp(.012,.003,Math.abs(y-skin));
      nx=.204;
      nz=z*(.56+208*sq);
    } else {
      // Tuck the centre of the raised mainplane return under the tip.
      // Only the inboard end intersects the crash structure.
      const skin=.338-.294*(x-2.175)-sq*(.27+77*sq);
      w=ramp(2.105,2.169,x)*ramp(2.27,2.218,x)*ramp(.162,.105,s)*ramp(-.012,-.001,y-skin);
      nx=.294;
      nz=z*(.54+308*sq);
      if(w>0 && y>skin) {
        position??=p.clone();
        position.setY(i,y-.985*w*(y-skin));
      }
    }
    if(!w)continue;
    normal??=n.clone();
    const k=w/Math.hypot(nx,1,nz);
    const a=(1-w)*n.getX(i)+k*nx,b=(1-w)*n.getY(i)+k,c=(1-w)*n.getZ(i)+k*nz;
    const inv=1/Math.max(1e-9,Math.hypot(a,b,c));
    normal.setXYZ(i,a*inv,b*inv,c*inv);
    if(ao) {
      sky??=ao.clone();
      sky.setX(i,Math.max(ao.getX(i),w*.85));
    }
  }
  let result=geo;
  if(normal) {
    result=new BufferGeometry().setIndex(geo.index);
    for(const [key,a] of Object.entries(geo.attributes))result.setAttribute(key,a);
    result.setAttribute("normal",normal);
    if(sky)result.setAttribute("skyAccess",sky);
    if(position)result.setAttribute("position",position);
  }
  crowns.set(geo,result);
  shells.add(result);
  return result;
}

// Rigid accessories must join the same displaced mounts as the
// surrounding carbon, without warping their circular cross-sections.
export function fitPoint(design,x,y,z) {
  const p=displace(design,x,y,z,new Vector2());
  return new Vector3(x,p.x,p.y);
}

const profiles = new WeakMap();
export function bodyGeometry(source,design) {
  const task=fitBody(source,design);
  let result;
  do { result=task.next(); } while(!result.done);
  return result.value;
}

// The largest shell has more than 70,000 split vertices. Give the rig
// loader bounded chunks to schedule. Only complete geometry is shared.
export function* fitBody(source,design,pivot) {
  let shapes = profiles.get(source);
  if (!shapes) profiles.set(source,shapes=new Map());
  if (shapes.has(design)) return shapes.get(design);

  const {position,normal} = source.attributes;
  const p=new Vector2(), dx=new Vector2(), dy=new Vector2(), dz=new Vector2();
  // The articulated flap is stored relative to its hinge. Shape it in
  // the same car frame as the fixed element, then restore the pivot.
  const dx0=pivot?.x ?? 0, dy0=pivot?.y ?? 0;
  const step=0.0005;
  let points, normals;
  // The projected print is present only on the main shell, never on
  // fittings batched together for the distant cars.
  const shell=shells.has(source);
  const wrap=shell ? new BufferAttribute(new Int16Array(position.count*2),2,true) : null;
  const delta=wrap ? new Vector2() : null;
  for (let i=0;i<position.count;i++) {
    if(i && !(i%4096)) {
      yield;
      if(shapes.has(design)) return shapes.get(design);
    }
    const x=position.getX(i)+dx0, y=position.getY(i)+dy0, z=position.getZ(i);
    const floor=inFloorEdge(x,y,Math.abs(z));
    if (!floor && x<=2 && (y<=0.14 || (x<=-2.13 && y<=.306) || Math.abs(z)>=0.81)) continue;
    displace(design,x,y,z,p,shell,delta?.set(0,0));
    if(delta && (delta.x!==0 || delta.y!==0)) {
      // Keep the old coordinates alongside the fitted normal so every
      // colour separation follows the same bend, including at UV seams.
      wrap.setXY(i,delta.x,delta.y);
    }
    if (p.x===y && p.y===z) continue;
    points ??= position.clone();
    normals ??= normal.clone();
    points.setXYZ(i,position.getX(i),p.x-dy0,p.y);
    // Apply the cofactor of the deformation gradient to the original
    // split normal. Rebuilding normals per triangle loses the smooth
    // shading across separate materials, UV cuts and hard creases.
    displace(design,x+step,y,z,dx,shell).sub(p).multiplyScalar(1/step);
    displace(design,x,y+step,z,dy,shell).sub(p).multiplyScalar(1/step);
    displace(design,x,y,z+step,dz,shell).sub(p).multiplyScalar(1/step);
    const nx=normal.getX(i), ny=normal.getY(i), nz=normal.getZ(i);
    const a=dy.cross(dz)*nx+dz.cross(dx)*ny+dx.cross(dy)*nz;
    const b=dz.y*ny-dy.y*nz, c=dy.x*nz-dz.x*ny;
    const inv=1/Math.max(1e-8,Math.sqrt(a*a+b*b+c*c));
    normals.setXYZ(i,a*inv,b*inv,c*inv);
  }

  let result=source;
  if (points) {
    result=new BufferGeometry();
    result.setIndex(source.index);
    for (const [key,attr] of Object.entries(source.attributes)) result.setAttribute(key,attr);
    result.setAttribute("position",points);
    result.setAttribute("normal",normals);
    if(wrap)result.setAttribute("haloWrap",wrap);
    result.computeBoundingSphere();
  }
  shapes.set(design,result);
  return result;
}
