// Sample-rate independent stereo renderer. Phases are in turns, distances in
// metres. The main thread and the worklet import the same packet definition.
import { smoothPipe, sharpPipe } from "./exhaust.js";

export const FIELDS = ["rpm","thr","gear","v","ers","slide","surf","lim","brk",
  "dist","hh","pan","front","vr","detail","prio","seed","slot","still",
  "pitch","rear","mount","wet","boxed","load","plank","puddle","drs"];
export const STRIDE=FIELDS.length, MAX_SLOTS=32;
export const F=Object.fromEntries(FIELDS.map((k,i)=>[k,i]));
const TAU=Math.PI*2;
const sinTable=Float32Array.from({length:4096},(_,i)=>Math.sin(TAU*i/4096));
const sin=x=>sinTable[(x*4096)&4095];
const clip=x=>x/(1+0.52*Math.abs(x));
const pole=(freq,rate)=>1-Math.exp(-TAU*freq/rate);
const smooth=(seconds,rate)=>1-Math.exp(-1/(seconds*rate));

// Two responses of a hot exhaust port to a firing. A long, rounded pulse
// dominates off throttle. The short pressure front adds upper orders under load.
// Tables are built once, then sampled with a different gain and timing per burn.
function pressure(weights, bright) {
  const a=new Float32Array(2049);
  for(let i=0;i<2048;i++) {
    const phase=TAU*i/2048;
    for(let k=1;k<=14;k++) {
      const weight=Math.exp(-(k-1)*(bright?0.22:0.65))/Math.sqrt(k);
      a[i]+=weights[k-1]*weight*Math.sin(k*phase+0.24*k+0.031*k*k);
    }
  }
  a[2048]=a[0];
  return a;
}
// Precompute once for the entire field. Blend adjacent firing rates without
// changing crank phase or running one convolution per car.
const open=sharpPipe.map(w=>pressure(w,true)), closed=smoothPipe.map(w=>pressure(w,false));
function readPulse(bank,row,blend,k,f) {
  const a=bank[row], b=bank[row+1];
  const lo=a[k]+(a[k+1]-a[k])*f, hi=b[k]+(b[k+1]-b[k])*f;
  return lo+(hi-lo)*blend;
}

// A damped, constant-peak bandpass. Coefficients update once per block.
class Resonance {
  constructor() { this.a=this.b=this.g=this.y=this.z=this.x=this.w=0; }
  tune(hz,q,rate) {
    const angle=TAU*Math.min(rate*0.42,hz)/rate;
    const k=Math.sin(angle)/(2*q);
    this.a=2*Math.cos(angle)/(1+k);
    this.b=(k-1)/(k+1);
    this.g=k/(1+k);
  }
  tick(x) {
    const y=this.a*this.y+this.b*this.z+this.g*(x-this.w);
    this.w=this.x; this.x=x; this.z=this.y; this.y=y;
    return y;
  }
}

// The DRS flap at its mount, age in seconds after the command: a carbon panel
// struck by its actuator, so a handful of ringing modes and no noise (a burst of
// noise sounds like paper). Opening: the latch, then the light flap taps its
// stop. Closing: a small release, then the flap lands on the wing, low and firm.
const FLAP=0.42;
const LATCH=[[1240,0.4,95],[1985,0.2,150],[610,0.3,70]];
const TAP=[[392,0.62,30],[731,0.42,42],[1130,0.22,64],[208,0.4,26]];
const LAND=[[88,1.05,17],[163,0.95,23],[297,0.5,31],[521,0.27,46],[905,0.11,75]];
function struck(modes,t,k) {
  if(t<=0) return 0;
  let y=0;
  for(const [hz,gain,decay] of modes) y+=gain*Math.exp(-t*decay)*sin(hz*k*t);
  return y*Math.min(1,t*700);
}
function actuator(age,opening,take) {
  const k=0.96+0.08*take, land=age-(opening?0.046:0.058)-0.014*take;
  const y=opening ? 0.8*struck(LATCH,age,k)+struck(TAP,land,k) :
    0.35*struck(LATCH,age,0.7*k)+struck(LAND,land,k);
  return y*Math.min(1,(FLAP-age)*25);
}

class Motor {
  constructor(rate,seed) {
    this.rate=rate;
    this.seed=seed;
    this.rng=seed || 1;
    this.phase=this.random()*0.5+0.5;
    this.cylinder=0;
    this.burn=1;
    this.scatter=0;
    this.bias=0.5+this.random()*0.5;
    this.fire=Float32Array.from([1.065,0.94,1.035,0.93,1.06,0.97],v=>v+this.random()*0.045);
    this.pipe=new Resonance();
    this.pipe.tune(1580+this.bias*890,1.35,rate);
    this.chest=new Resonance();
    this.chest.tune(120+this.bias*74,1.28,rate);
    this.scrub=new Resonance();
    this.squeal=this.squealPhase=this.kerb=this.scrape=this.splash=this.spray=0;
    this.splashDecay=Math.exp(-1/(0.105*rate));
    this.gust=0;
    this.gustRate=pole(8,rate);
    this.rateRpm=smooth(0.016,rate);
    this.rateGain=smooth(0.013,rate);
    this.hiss=pole(4700,rate);
    this.rumble=pole(290,rate);
    this.buffet=pole(57,rate);
    this.head=new Float32Array(256);
    this.rpm=this.vol=this.left=this.right=this.load=this.detail=this.air=0;
    this.mesh=this.wheel=this.spool=this.turbo=this.at=0;
    this.low=this.mid=this.bass=this.limiter=this.thump=0;
    this.skip=1;
    this.period=0.064;
    this.cut=this.blip=this.lift=this.detonate=this.surge=0;
    this.flap=0; this.flapRate=smooth(0.045,rate);
    this.clack=FLAP; this.opening=true; this.take=this.bias;
    this.hum=new Resonance();
    this.deploy=this.harvest=0; this.motorRate=smooth(0.07,rate);
    this.p=new Float32Array(STRIDE);
  }
  random() {
    let r=this.rng;
    r^=r<<13; r^=r>>>17; r^=r<<5;
    this.rng=r;
    return r/2147483648;
  }
  update(a,offset,time,cut) {
    const p=this.p;
    if (!cut && p[F.thr]>0.6 && a[offset+F.thr]<p[F.thr]-0.21 && p[F.rpm]>7400) {
      this.lift=0.19;
      this.surge=this.spool;
    }
    if (cut) this.splash=0;
    else if (a[offset+F.puddle]>0 && !p[F.puddle]) this.splash=a[offset+F.puddle];
    for(let j=0;j<STRIDE;j++) p[j]=a[offset+j];
    if(cut || this.vol<0.001) { this.flap=p[F.drs]; this.clack=FLAP; }
    if(!this.rpm || cut) {
      this.rpm=p[F.rpm]*p[F.pitch];
      this.load=p[F.thr];
      this.cut=this.lift=this.blip=0;
    }
    this.seen=time;
  }
  shift(dir) {
    if(dir>0) this.cut=0.046;
    if(dir<0) this.blip=0.093;
    if(dir) this.thump=1;
  }
  drs(dir) {
    if(this.p[F.detail]!==2 || this.p[F.dist]>120) return;
    this.clack=0;
    this.opening=dir>0;
    this.take=(this.take+0.618)%1;   // no two in a row sound the same
  }
  render(left,right,send,now) {
    const p=this.p, sr=this.rate, dt=1/sr, count=left.length;
    const active=p[F.detail] && now-this.seen<0.8;
    const mount=p[F.mount], own=mount>0, helmet=mount===2, wheelCam=mount===3;
    const distance=Math.max(1,p[F.dist]);
    // A soft near field keeps a microphone on the car from blowing out.
    const range=own ? 1 : Math.min(1,15/(distance+5))*Math.exp(-distance/390);
    const gain=active ? range*p[F.prio]*(own?1.03:0.87)*(p[F.boxed]?0.58:1) : 0;
    if(gain===0 && this.vol<0.0001) return;
    const high=p[F.detail]===2 && distance<175;
    const pan=own ? (wheelCam?0.16:0) : p[F.pan]*0.975;
    const gl=Math.sqrt(0.5-0.5*pan), gr=Math.sqrt(0.5+0.5*pan);
    const itd=Math.min(254,Math.round(Math.abs(pan)*sr*0.00053));
    const pitch=p[F.pitch], rpm=p[F.rpm]*pitch, speed=p[F.v];
    const flow=Math.min(speed/88,1.25);
    const air=pole((helmet?3700:10800)/(1+distance*0.014),sr);
    const rear=p[F.rear], load=p[F.thr], wet=p[F.wet];
    const rolling=flow**0.84*(wheelCam?1.55:own?1:0.66);
    const road=p[F.surf], brake=p[F.brk], kw=p[F.ers];
    const slip=Math.min(1,p[F.slide]+p[F.load]*0.35+brake*0.12);
    const reverberant=own ? 0.035 : 0.14+Math.min(0.5,distance/215);
    const drive=0.66+0.41*rear;
    const whine=(own?0.097:0.022)*(0.44+0.56*load)*Math.min(1,speed/12);
    // The electric motor is geared to the crank: driving it sings high, harvesting growls lower.
    const motor=(own?0.15:0.05)*(helmet?0.75:1)*Math.min(1,speed/15);
    const deploy=1.35*motor*Math.min(1,Math.max(0,kw)/120)**0.6, harvest=motor*Math.min(1,Math.max(0,-kw)/120)**0.6;
    const pitchMesh=(14.7+0.62*p[F.gear])/60;
    // The gearbox already caps RPM. Reserve audible ignition cuts for
    // pit speed control so long straights sustain a continuous note.
    const limiter=p[F.lim];
    const lock=brake>0.92 && speed>35 ? (brake-0.92)*12.5 : 0;
    const squeal=road>1 ? 0 : Math.min(1,Math.max(p[F.slide],lock,p[F.load]*0.65-0.22))
      * Math.min(1,speed/22)*(1-0.78*wet);
    const squealHz=(930+this.bias*260+brake*190+speed*1.3)*pitch;
    const spray=wet*rolling*(1+0.5*slip);
    const kerb=road===1 ? Math.min(1,speed/22) : 0;
    const fuel=limiter ? Math.max(load,0.41) : load;
    const idle=p[F.boxed] || p[F.still];
    const hunt=idle ? 120*sin(now*(2+this.bias))+80*sin(now*6.2) : 0;
    // The mechanism fades out well before the engine does; the swoosh goes a little further.
    const latch=(own?(helmet?0.8:mount===4?1.25:1):Math.exp(-distance/24))*(0.6+0.4*flow);
    const swoosh=flow*flow*(own?1:Math.exp(-distance/45));
    this.hum.tune((250+330*flow)*pitch,5,sr);
    const gearCut=this.cut>0 || this.blip>0;
    const rpmRate=gearCut ? this.rateRpm*1.65 : this.rateRpm;
    this.scrub.tune((830+310*this.bias+100*brake+38*sin(now*5))*pitch,7+8*slip,sr);
    this.spool+=(load-this.spool)*Math.min(1,count*dt*(load>this.spool?3.4:6.7));
    let phase=this.phase, body=this.vol, crank=this.rpm;
    for(let i=0;i<count;i++) {
      body+=(gain-body)*this.rateGain;
      this.left+=(gl-this.left)*this.rateGain;
      this.right+=(gr-this.right)*this.rateGain;
      this.load+=(fuel-this.load)*this.rateGain;
      this.detail+=((high?1:0)-this.detail)*this.rateGain;
      const blip=this.blip>0 ? sin(this.blip*0.5/0.093) : 0;
      const droop=limiter ? (1-this.skip)*280 : 0;
      crank+=(rpm+blip*920+hunt-droop-crank)*rpmRate;
      const fireHz=crank/20;
      phase+=fireHz*dt*(1+this.scatter);
      if(phase>=1) {
        phase-=1;
        this.cylinder=(this.cylinder+1)%6;
        this.limiter+=1/Math.max(80,fireHz);
        // Staggered cuts over several cylinders keep the regulator from
        // becoming a continuous square-wave buzz in the pit lane.
        if(this.limiter>this.period) {
          this.limiter-=this.period;
          this.period=0.061+0.018*this.bias+0.016*this.random();
        }
        const cutting=limiter && this.limiter<this.period*0.42;
        this.skip=cutting && this.random()<0.75 ? 0.065 : 1;
        this.scatter=this.random()*(0.002+0.012*(1-this.load));
        this.burn=this.fire[this.cylinder]*(1+this.random()*(0.045+0.12*(1-this.load)));
        if(this.lift>0 && this.random()>0.944) this.detonate=0.6+0.24*this.random();
      }
      const noise=this.random();
      const x=phase*2048, k=x|0, f=x-k;
      const band=Math.max(0,Math.min(8.999,fireHz/100-1)), row=band|0;
      const hot=readPulse(open,row,band-row,k,f);
      const soft=readPulse(closed,row,band-row,k,f);
      const cycle=(this.cylinder+phase)/6;
      const ignition=this.cut>0.011?0.07:this.skip;
      const power=(0.29+this.load*0.71+blip*0.68)*ignition;
      const pulse=(soft+(hot-soft)*this.load)*this.burn;
      // Unequal banks, induction at crank speed and irregular combustion.
      const intake=sin(2*cycle+0.13)+0.34*sin(3*cycle+0.32)+0.42*sin(cycle);
      let raw=power*(pulse*drive*1.04+intake*(own?0.66:0.47));
      this.low+=this.rumble*(noise-this.low);
      this.mid+=this.hiss*(noise-this.mid);
      this.bass+=this.buffet*(noise-this.bass);
      const rush=this.mid-this.low;
      raw+=this.low*(0.46+1.83*power)+rush*(0.07+0.35*power);
      if(this.detail>0.001) {
        const vent=0.14+power*0.68+this.surge*(0.8+0.7*sin(this.lift*26));
        const rasp=this.pipe.tick(rush*(1.35+0.52*hot)+pulse*0.37);
        const chest=this.chest.tick(noise*5.3+intake*0.34+this.thump*4);
        const clunk=this.thump*(noise*0.54+1.4*sin(this.thump*2.3));
        const crack=this.detonate*(noise+this.low*7);
        this.thump*=1-86*dt;
        this.detonate*=1-160*dt;
        this.surge*=1-16*dt;
        this.wheel+=speed*dt*pitch/2.1;
        this.wheel-=Math.floor(this.wheel);
        this.mesh+=crank*pitchMesh*dt;
        this.mesh-=Math.floor(this.mesh);
        this.turbo+=(1480+this.spool*2510)*pitch*dt;
        this.turbo-=Math.floor(this.turbo);
        const transmission=whine*(sin(this.mesh+0.055*sin(this.wheel*5))+0.51*sin(this.wheel*39))
          +0.057*this.spool*sin(this.turbo);
        this.deploy+=(deploy-this.deploy)*this.motorRate;
        this.harvest+=(harvest-this.harvest)*this.motorRate;
        const electric=this.deploy*(sin(cycle*18)+0.5*sin(cycle*36+0.2)+0.2*sin(cycle*54))+
          this.harvest*(sin(cycle*10)+0.6*sin(cycle*15+0.3)+0.25*sin(cycle*30));
        const scrub=this.scrub.tick(noise)*(1+0.27*sin(this.wheel*3));
        // Tyre resonance builds under steering load, then sings on a lock or slide.
        this.squeal+=(squeal-this.squeal)*this.rateGain;
        this.squealPhase+=squealHz*(1+0.06*this.low+0.026*sin(this.wheel))*dt;
        this.squealPhase-=Math.floor(this.squealPhase);
        const skid=this.squeal*(0.29*sin(this.squealPhase)+0.09*sin(2*this.squealPhase)+scrub*2.6);
        // An open flap takes the low roar off the rear wing. The slot it opens hums softly; no extra hiss.
        this.flap+=(p[F.drs]-this.flap)*this.flapRate;
        const roar=1-0.6*this.flap;
        const tread=rolling*(1.16*this.low*(1-0.35*this.flap*flow)+0.17*rush+slip*scrub*3)+skid;
        // Continuous wet tread and a short, heavier fan on puddle entry.
        this.spray+=(spray-this.spray)*this.rateGain;
        const water=this.spray*(1.4*this.low+1.13*rush+this.splash*(6*this.low+3.4*rush));
        this.splash*=this.splashDecay;
        this.gust+=(noise-this.gust)*this.gustRate;
        const buffeting=own ? flow*flow*((this.bass*6+this.low*1.65)*roar+0.27*(1-0.3*this.flap)*rush)
          *(1+Math.min(1,Math.abs(this.gust)*22))*(helmet?0.39:wheelCam?1.16:0.86) : 0;
        this.kerb+=(kerb-this.kerb)*this.rateGain;
        this.scrape+=(p[F.plank]-this.scrape)*this.rateGain;
        const rib=sin(this.wheel*4);
        let verge=this.kerb*(0.92*rib+this.low*3.6+Math.max(0,rib-0.7)*rush*3);
        verge+=this.scrape*(rush*1.15+0.46*(noise-this.mid)+0.12*sin(this.wheel*73));
        if(road>1) verge+=rolling*(rush*0.83+this.low*4+(road===3 && noise>0.958?1.6:0));
        let wing=0, gulp=0;
        if(this.clack<FLAP) {
          const swell=sin(this.clack*0.5/FLAP);
          wing=latch*actuator(this.clack,this.opening,this.take)*(this.opening?1.5:1.7);
          gulp=swell*swell;
          this.clack+=dt;
        }
        if(this.flap>0.001 || gulp) wing+=swoosh*(0.5*this.flap+1.6*gulp)*this.hum.tick(noise);
        raw+=this.detail*(vent*rasp+chest*(0.39+power*0.68)+crack+clunk+
          transmission+electric+tread+water+buffeting+verge+wing);
      }
      if(this.cut>0) this.cut-=dt;
      if(this.blip>0) this.blip-=dt;
      if(this.lift>0) this.lift-=dt;
      this.air+=air*(clip(raw)-this.air);
      const mono=this.air*body*0.39;
      this.head[this.at]=mono;
      const other=this.head[(this.at-itd)&255];
      this.at=(this.at+1)&255;
      left[i]+=(pan>0?other:mono)*this.left;
      right[i]+=(pan<0?other:mono)*this.right;
      if(send) send[i]+=mono*reverberant;
    }
    this.phase=phase;
    this.vol=body;
    this.rpm=crank;
  }
}

export class RaceMix {
  constructor(rate) {
    this.rate=rate;
    this.voices=Array(MAX_SLOTS).fill(null);
  }
  receive(msg,time) {
    for(const motor of this.voices) if(motor) motor.p[F.detail]=0;
    if(msg.t!=="f") return;
    for(let i=0;i<msg.n;i++) {
      const o=i*STRIDE, slot=msg.a[o+F.slot]|0;
      if(slot<0 || slot>=MAX_SLOTS) continue;
      const seed=msg.a[o+F.seed];
      let motor=this.voices[slot];
      if(!motor || motor.seed!==seed) motor=this.voices[slot]=new Motor(this.rate,seed);
      motor.update(msg.a,o,time,msg.snap);
    }
    if(!msg.snap) for(const [slot,dir] of msg.ev||[]) {
      if(Math.abs(dir)===2) this.voices[slot]?.drs(dir);
      else this.voices[slot]?.shift(dir);
    }
  }
  render(left,right,send,now) {
    for(const motor of this.voices) if(motor) motor.render(left,right,send,now);
    for(let i=0;i<left.length;i++) {
      left[i]=clip(left[i]);
      right[i]=clip(right[i]);
    }
  }
}
