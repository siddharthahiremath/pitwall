// The pit lane is 15 mm above the terrain and the tarmac is at 20 mm.
// NOVA's tyre tangency is at local zero. The loaded tyre bulges through
// the last five millimetres rather than burying the whole rim.
export const carDatum=0.015;

// The foremost lower edge of the endplate is 26 mm above local zero.
// Limit dive against both front corners and the underfloor, keeping a
// small air gap even when the suspension is loaded diagonally.
export function supportBody(body) {
  const roll=Math.abs(Math.sin(body.rotation.x));
  const pitch=Math.sin(body.rotation.z);
  const margin=0.020+0.007-carDatum;
  const front=0.0258+Math.min(2.12*pitch,2.84*pitch)-0.99*roll;
  const floor=0.035-2.78*Math.abs(pitch)-0.98*roll;
  body.position.y=Math.max(body.position.y,margin-Math.min(front,floor));
}

// Lean the wheel and its non-spinning hardware around the spindle
// centre, then apply the existing steering angle at the lower joint.
// Angles are visual setup estimates, independent of the tyre simulation.
export function alignAxle(w,axis) {
  const {steer,spin,hub,at}=w;
  if(!w.alignment) {
    const lean=-Math.sign(at.z)*(w.front ? 2.85 : 1.55)*Math.PI/180;
    hub.rotation.x=lean;
    const offset=v=>v.clone().applyQuaternion(hub.quaternion).negate().add(v);
    const mount=offset(at);
    hub.position.copy(mount);
    w.alignment={origin:steer.position.clone(),centre:offset(spin.position),height:mount.y};
  }
  const {origin,centre,height}=w.alignment;
  hub.position.y=height+w.lift;
  if(w.front)steer.quaternion.setFromAxisAngle(axis,w.angle);
  else steer.quaternion.identity();
  steer.position.copy(centre).applyQuaternion(steer.quaternion).add(origin);
  steer.position.y+=w.lift;
  steer.quaternion.multiply(hub.quaternion);
}

// Viewer-only reconstruction. Nothing is written to the snapshots. Distances
// are metres in NOVA's coordinates (+x forward, +z right), speed is m/s.
const clamp = (x,lo,hi)=>Math.max(lo,Math.min(hi,x));
const wheelbase=3.6, radius=0.36, mid=-0.25;

// A critically damped hub (high frequency) and a sprung corner (lower
// frequency). Interpolate the ground under the tyre on substeps. This
// keeps a low frame rate from multiplying the force of a kerb strike.
function travel(w, target, dt, reset) {
  if (reset) {
    w.lift=w.height;
    w.sprung=w.height+target;
    w.hubRate=w.bodyRate=0;
  } else {
    const steps=Math.ceil(dt*240);
    const h=steps ? dt/steps : 0;
    for (let i=1; i<=steps; ++i) {
      const ground=w.lastHeight+(w.height-w.lastHeight)*i/steps;
      // Limit tyre deflection on a rising edge. On the way down the
      // upright is free to separate from the ground and settle again.
      w.hubRate+=h*(105*105*(ground-w.lift)-210*w.hubRate);
      w.lift=Math.max(ground-0.005,w.lift+h*w.hubRate);
      w.bodyRate+=h*(29*29*(w.lift+target-w.sprung)-58*w.bodyRate);
      w.sprung+=h*w.bodyRate;
    }
  }
  w.lastHeight=w.height;
}

export function applyRide(m,car,frameDt,sampleWheel,clock) {
  const speed=Math.max(0,car.v || 0), heading=car.h || 0;
  const dx=car.x-m.lastX, dy=car.y-m.lastY;
  const elapsed=clock!=null && m.lastClock!=null ? clock-m.lastClock : frameDt;
  const reset=m.lastSpeed==null || elapsed<0 || elapsed>0.2 ||
    dx*dx+dy*dy>(4+elapsed*1.75*Math.max(speed,m.lastSpeed))**2;
  const dt=reset ? 0 : elapsed;
  const steer=m.steerS=0.32*clamp(car.str || 0,-1,1); // server max_steer
  const curvature=Math.tan(steer)/wheelbase;
  // Heading and velocity diverge in a slide. Use body yaw for the
  // velocity at a wheel and trajectory curvature for lateral load.
  const dh=heading-m.lastHeading;
  const yaw=dt>0 ? clamp(Math.atan2(Math.sin(dh),Math.cos(dh))/dt,-5,5)
    : reset ? clamp(speed*curvature,-2,2) : m.yaw;
  const direction=car.motion?.direction ?? (dx*dx+dy*dy>1e-6 && !reset ?
    Math.atan2(dy,dx)+yaw*dt*0.5 : heading);
  const drift=direction-heading;
  const forward=speed*Math.cos(drift), lateral=speed*Math.sin(drift);
  const ax=car.motion?.acceleration ?? (dt>0 ? (speed-m.lastSpeed)/dt : 0);
  const ay=(car.motion?.yaw ?? yaw)*speed;
  const response=reset ? 1 : -Math.expm1(-dt*18);
  const braking=clamp(-ax/42,-0.55,1), turn=clamp(ay/42,-1,1);
  m.braking=(m.braking || 0)*(1-response)+braking*response;
  m.turn=(m.turn || 0)*(1-response)+turn*response;
  m.yaw=yaw;
  m.lastX=car.x; m.lastY=car.y; m.lastSpeed=speed;
  m.lastHeading=heading; m.lastClock=clock;

  const brake=car.brk || 0, throttle=car.thr || 0;
  const aero=Math.min(1,(speed/85)**2);
  let driven=0, rotation=0;
  for (const w of m.wheels) {
    const {x,z}=w.at, axle=w.front ? 1 : -1, side=Math.sign(z);
    // Front inside wheel takes a larger angle. Project each contact's
    // velocity onto the steering direction before estimating slip.
    w.angle=w.front ? Math.atan2(Math.tan(steer),1+z*curvature) : 0;
    const roll=(forward+yaw*z)*Math.cos(w.angle)+(lateral+yaw*(x-mid))*Math.sin(w.angle);
    w.height=0; w.water=0; w.grass=false; w.kerb=false;
    if (m.lod!==2) sampleWheel?.(car,x,z,w);
    const fresh=reset || w.lastHeight==null || m.farRig!==(m.lod===2);
    w.film=fresh ? w.water : w.film+(w.water-w.film)*-Math.expm1(-dt*(w.water>w.film ? 32 : 3));
    w.load=clamp(0.36+0.36*aero+0.22*m.braking*axle+0.25*m.turn*side,0.1,1);
    const target=-0.012*aero-0.009*m.braking*axle-0.006*m.turn*side;
    travel(w,target,dt,fresh);
    // Neither lockup nor wheelspin is sent per wheel. Estimate slip only
    // during a reported slide, favouring the unloaded inside tyre.
    const unload=clamp(-side*m.turn*2.4+0.65*w.water+(w.grass ? 1 : 0),0,1);
    let slip=0;
    if (car.slide && speed>2) {
      if (brake>0.65) slip=-clamp((brake-0.65)*(w.front ? 1.55+1.75*unload : 0.38+0.75*unload),0,1);
      else if (!w.front) slip=throttle*(0.12+0.38*unload);
    }
    w.slip=fresh ? slip : w.slip+(slip-w.slip)*-Math.expm1(-dt*31);
    const rate=roll*(1+w.slip)/radius;
    // A change of mesh resets the suspension sampler, but the same
    // wheel keeps turning. Only a discontinuity in the replay restarts it.
    w.phase=reset || w.phase==null ? 0 : (w.phase+0.5*(rate+w.rate)*dt)%(2*Math.PI);
    w.rate=rate;
    if (!w.front) driven+=Math.abs(rate)*radius;
    rotation+=Math.abs(rate);
  }
  m.farRig=m.lod===2;
  m.driveSpeed=driven/2;
  m.angularSpeed=rotation/4;
  const [fl,fr,rl,rr]=m.wheels;
  const pitch=clamp((fl.sprung+fr.sprung-rl.sprung-rr.sprung)/(2*wheelbase),-0.021,0.021);
  const roll=clamp((fl.sprung-fr.sprung+rl.sprung-rr.sprung)/(2*1.58),-0.034,0.034);
  const heave=(fl.sprung+fr.sprung+rl.sprung+rr.sprung)*0.25;
  m.body.rotation.set(roll,0,pitch);
  m.body.position.y=heave-mid*pitch;
  supportBody(m.body);
}
