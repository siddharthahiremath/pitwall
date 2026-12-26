// The NOVA file uses metres, with X forward and Z across the car.
// Each profile defines a continuous change of coordinates shared by the
// various material islands, level meshes and shadow passes. Suspension,
// cockpit aperture, wheel housings and the floor stay on their hardpoints.
import { BufferGeometry, Vector2 } from "three";

// Keep the lower T-cam's view of both mirrors clear of the halo. Move
// the housings, optical surface and pickup point by the same amount.
export const mirrorLift=0.005, mirrorOut=0.071;

// Pod shoulder lift, lower flank inset, engine width change, nose camber,
// nose width change, fin trailing height / sweep, mirror flick angle,
// outer intake pinch and inlet extension. Lengths are in metres.
const designs = [
  { lift: 0.048, inset: 0.067, waist: -0.024, rise: -0.035, width: -0.14, tip: 0.76, sweep: 0.18, rake: 0.07, pinch:0.046, brow:0.036 },
  { lift:-0.029, inset: 0.016, waist:  0.019, rise:  0.019, width:  0.12, tip: 0.61, sweep: 0.05, rake: 0.19, pinch:0.004, brow:0.009 },
  { lift: 0.016, inset: 0.089, waist:  0.012, rise: -0.013, width:  0.04, tip: 0.82, sweep: 0.29, rake: 0.13, pinch:0.024, brow:0.073 },
  { lift:-0.048, inset: 0.052, waist: -0.016, rise:  0.008, width: -0.09, tip: 0.69, sweep:-0.07, rake: 0.24, pinch:0.032, brow:0.015 },
];

export function bodyDesign(car) {
  const name = String(car.owner || car.name || car.slot || "").split("#")[0].toLowerCase();
  let hash = 2166136261;
  for (let i=0;i<name.length;i++) hash = Math.imul(hash ^ name.charCodeAt(i),16777619);
  return designs[(hash >>> 12) % designs.length];
}

function ramp(a,b,x) {
  const f = Math.min(1,Math.max(0,(x-a)/(b-a)));
  return f*f*(3-2*f);
}

function inFloorEdge(x,y,s) {
  return x>-1.49 && x<0.56 && s>0.68 && y<0.34;
}

function displace(d,x,y,z,out) {
  const s = Math.abs(z);
  // Carry the airbox crown up to the base of the recorder. Fade into
  // the original shoulder outside the intake and below the headrest.
  let airboxLift=0;
  if(x<-0.25 && x>-1.32 && s<0.17 && y>0.715) {
    const lift=ramp(-1.32,-0.46,x)*ramp(-0.25,-0.346,x)
      *ramp(0.715,0.909,y)*ramp(0.17,0.09,s);
    airboxLift=0.083*lift;
  }
  // Retain clearance above the driver's sightline. The forward arc and
  // pillar share a profile that blends out at both rear stays.
  if(x>-0.325 && x<0.815 && y>0.675 && s<0.393) {
    const hoop=ramp(-0.325,0.412,x)*ramp(0.815,0.623,x)*ramp(0.393,0.371,s)
      *ramp(0.675,0.832,y)*Math.max(ramp(0.077,0.197,x),ramp(0.128,0.192,s));
    const crown=0.035+0.015*ramp(0.202,0.0,s)-0.15*(y-0.923)*ramp(0.814,0.885,y);
    return out.set(y+airboxLift-hoop*crown,z*(1-0.15*hoop));
  }
  if(x>0.38 && x<0.56 && y>0.635 && s>0.381) {
    const mount=ramp(0.381,0.46,s)*ramp(0.635,0.70,y);
    return out.set(y+mirrorLift*mount,z+Math.sign(z)*mirrorOut*mount);
  }
  if (x > 1.22) {
    const nose = ramp(1.22,1.67,x)*ramp(2.67,2.23,x)*ramp(0.17,0.32,y)*ramp(0.37,0.20,s);
    // Raise the outboard mainplane and open the slots progressively
    // toward the trailing edge. The inboard nose mounting stays fixed.
    const wing=ramp(2.0,2.118,x)*ramp(0.276,0.55,s)*ramp(0.46,0.34,y);
    const flap=ramp(0.067,0.30,y)*ramp(2.67,2.285,x);
    // Sweep the tips up into the endplate. The outer flap and its
    // separators bend with it, leaving the skid and leading edge low.
    const tip=ramp(0.82,0.97,s)*ramp(0.099,0.32,y)*(0.068+0.092*d.rake);
    // Carry the floor of the nose and inboard wing off the road.
    // Curve the lower plane up to the two pylons and roll it back
    // down just inside the endplates. Every strake follows that arc.
    const span=ramp(2.016,2.16,x)*ramp(.52,.36,y);
    const channel=ramp(.71,.22,s)*ramp(.08,.37,s);
    const sill=ramp(.81,.934,s);
    const clearance=span*(.028+.022*channel-.009*sill);
    const up=wing*(.008+(.007+.096*d.rake)*flap+tip);
    const tipInset=(.022+.082*d.rake)*ramp(.24,.92,s)*span;
    return out.set(y+d.rise*nose+clearance+up,z*(1+(d.width-.094)*nose-tipInset));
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
  const pinch=d.pinch*intake*(1-1.35*ramp(0.407,0.548,y));
  const shoulder = pod*(d.lift*(0.2+0.8*top)-0.016*ramp(-0.46,0.08,x)+pinch);
  const cut = pod*(d.inset*(1-top)+0.019*top-0.57*d.pinch*intake);
  const engine = ramp(-2.13,-1.54,x)*ramp(-0.43,-0.91,x)*ramp(0.29,0.5,y)
    *ramp(0.0,0.14,s)*ramp(0.35,0.19,s);
  return out.set(y+shoulder+floorLift+airboxLift,z+Math.sign(z)*(d.waist*engine-cut));
}

const profiles = new WeakMap();
export function bodyGeometry(source,design) {
  let shapes = profiles.get(source);
  if (!shapes) profiles.set(source,shapes=new Map());
  if (shapes.has(design)) return shapes.get(design);

  const {position,normal} = source.attributes;
  const p=new Vector2(), dx=new Vector2(), dy=new Vector2(), dz=new Vector2();
  const step=0.0005;
  let points, normals;
  for (let i=0;i<position.count;i++) {
    const x=position.getX(i), y=position.getY(i), z=position.getZ(i);
    const floor=inFloorEdge(x,y,Math.abs(z));
    if (!floor && x<=2 && (y<=0.14 || x<=-2.13 || (x>=0.815 && x<=1.22) || Math.abs(z)>=0.81)) continue;
    displace(design,x,y,z,p);
    if (p.x===y && p.y===z) continue;
    points ??= position.clone();
    normals ??= normal.clone();
    points.setXYZ(i,x,p.x,p.y);
    // Apply the cofactor of the deformation gradient to the original
    // split normal. Rebuilding normals per triangle loses the smooth
    // shading across separate materials, UV cuts and hard creases.
    displace(design,x+step,y,z,dx).sub(p).multiplyScalar(1/step);
    displace(design,x,y+step,z,dy).sub(p).multiplyScalar(1/step);
    displace(design,x,y,z+step,dz).sub(p).multiplyScalar(1/step);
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
    result.computeBoundingSphere();
  }
  shapes.set(design,result);
  return result;
}
