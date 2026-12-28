// Track microphones. Buffers are synthesised once per context and shared
// between independent sources. All generated noise uses separate stereo lanes.
export function gainN(ctx,v=0) {
  const g=ctx.createGain();
  g.gain.value=v;
  return g;
}
function chain(...nodes) {
  for(let i=1;i<nodes.length;i++) nodes[i-1].connect(nodes[i]);
}
function noise() { return Math.random()*2-1; }
function stereo(ctx,duration,fill) {
  const sr=ctx.sampleRate;
  const b=ctx.createBuffer(2,Math.ceil(sr*duration),sr);
  for(let ch=0;ch<2;ch++) fill(b.getChannelData(ch),sr,ch);
  return b;
}

export function makeShared(ctx) {
  // Barriers give discrete early returns. The later tail is dark and short
  // in the open air. Keep a little asymmetry between the two sides.
  const reverb=stereo(ctx,0.54,(data,sr,ch)=>{
    let low=0;
    for(let i=0;i<data.length;i++) {
      low+=0.22*(noise()-low);
      const t=i/sr;
      if(t>0.035) data[i]=low*0.038*Math.exp(-t*9);
    }
    for(const [t,amp] of [[0.021,0.54],[0.037,-0.37],[0.059,0.31],[0.087,0.16],[0.14,-0.12]]) {
      const start=Math.round((t+(ch?0.002:0)+noise()*0.0017)*sr);
      for(let j=0;j<17;j++) data[start+j]+=amp*Math.exp(-0.31*j);
    }
  });
  const atmosphere=stereo(ctx,5.79,(data,sr,ch)=>{
    // A dense, continuously moving bank of formants with independent
    // swells avoids repeating one recognisable cheer across the venue.
    let throat=0, breath=0;
    for(let i=0;i<data.length;i++) {
      const w=noise();
      throat+=0.082*(w-throat);
      breath+=0.36*(w-breath);
      data[i]=(throat-0.22*breath)*0.51;
    }
    for(let j=0;j<52;j++) {
      const base=170+Math.random()*267;
      const length=Math.round((0.28+Math.random()*1.6)*sr);
      const start=Math.floor(Math.random()*data.length);
      const pitch=base*6.283185/sr;
      let phase=0;
      for(let i=0;i<length;i++) {
        const s=i/length, window=4*s*(1-s);
        phase+=pitch*(0.9+0.2*window+0.016*Math.sin(29*s+ch));
        data[(i+start)%data.length]+=window*0.024*(Math.sin(phase)+0.59*Math.sin(phase*2)+0.33*Math.sin(phase*3));
      }
    }
  });
  const rain=stereo(ctx,3.73,(data,sr)=>{
    let low=0, mid=0, impact=0;
    for(let i=0;i<data.length;i++) {
      const w=noise();
      low+=0.082*(w-low); mid+=0.55*(w-mid);
      if (Math.random()<82/sr) impact=Math.random()*0.85;
      impact*=1-320/sr;
      data[i]=(mid-low)*(0.24+impact);
    }
  });
  // Separate stereo impacts on the cockpit and camera housing. A different
  // loop length keeps nearby taps from repeating with the distant rain.
  const drops=stereo(ctx,5.17,(data,sr)=>{
    for(let j=0;j<430;j++) {
      const start=Math.floor(Math.random()*data.length);
      const size=Math.random(), pitch=950+3700*(1-size);
      const decay=Math.exp(-1/(sr*(0.002+0.006*size)));
      let amp=0.14+size*0.36;
      for(let i=0;i<sr*0.035;i++) {
        const t=i/sr;
        data[(start+i)%data.length]+=amp*(noise()*0.62+Math.sin(6.283185*pitch*t*(1+9*t)));
        amp*=decay;
      }
    }
  });
  return {reverb,atmosphere,rain,drops};
}

export class Ambience {
  constructor(A) {
    this.ctx=A.ctx;
    const bed=buffer=>{
      const src=A.ctx.createBufferSource(), level=gainN(A.ctx);
      src.buffer=buffer; src.loop=true;
      chain(src,level,A.buses.fx);
      src.start();
      return level.gain;
    };
    this.crowd=bed(A.sh.atmosphere);
    this.rain=bed(A.sh.rain);
    this.drops=bed(A.sh.drops);
    this.cheer=0;
  }
  set(stands,weather,mount,speed) {
    const t=this.ctx.currentTime;
    const shelter=mount===2?0.18:mount?0.41:1;
    const gust=0.86+0.1*Math.sin(t*1.1)+0.04*Math.sin(t*2.3);
    this.crowd.setTargetAtTime((0.012+0.085*stands+this.cheer)*shelter*gust,t,0.19);
    this.cheer*=0.95;
    const exposure=mount ? Math.min(1,speed/90) : 0;
    this.rain.setTargetAtTime(Math.sqrt(weather)*(0.24+0.15*exposure)*gust*shelter,t,0.34);
    this.drops.setTargetAtTime(weather*(mount ? 0.24+0.15*exposure : 0.13),t,0.12);
  }
}

// Render short transients directly. No continuously running oscillators or
// permanent nodes for cars outside the shot.
function oneShot(A,t,duration,x,y,level,paint) {
  const ctx=A.ctx, rate=ctx.sampleRate;
  const buffer=ctx.createBuffer(1,Math.ceil(duration*rate),rate);
  const samples=buffer.getChannelData(0);
  for(let i=0;i<samples.length;i++) {
    const age=i/rate;
    samples[i]=paint(age,rate)*Math.min(1,age*1800,(duration-age)*180);
  }
  const src=ctx.createBufferSource(), pan=ctx.createPanner(), trim=gainN(ctx,level);
  pan.panningModel="equalpower"; pan.refDistance=9;
  pan.rolloffFactor=0.9;
  pan.setPosition(x,0.6,-y);
  src.buffer=buffer;
  chain(src,trim,pan,A.buses.fx);
  src.start(t);
  src.onended=()=>{src.disconnect();trim.disconnect();pan.disconnect();};
}

export function contact(A,t,x,y,energy) {
  let low=0,mid=0;
  oneShot(A,t,0.48,x,y,Math.min(1,energy)*0.87,age=>{
    const n=noise();
    low+=0.025*(n-low); mid+=0.36*(n-mid);
    const rattle=Math.max(0,Math.sin(age*137)*Math.cos(age*48));
    return mid*(Math.exp(-age*52)+rattle*Math.exp(-age*6))
      +Math.exp(-age*21)*(low*3+Math.sin(age*(650-age*980))*0.53);
  });
}

// Spin-up, impact hammer, free spin and shutoff. Wheel locations are
// transformed into the same simulation frame used for car positions.
export function service(A,t,c,stop) {
  if(!stop.tyres) return;
  const duration=Math.min(4.8,stop.seconds);
  const cos=Math.cos(c.h),sin=Math.sin(c.h);
  for(const axle of stop.tyres===2?[-1.8]:[-1.8,1.8]) for(const side of [-1,1]) {
    const x=c.x+cos*axle-sin*side, y=c.y+sin*axle+cos*side;
    for(const fit of [false,true]) {
      const at=t+(fit?duration*0.66:0.08)+Math.random()*0.095;
      const len=Math.min(duration*0.26,fit?0.46:0.39);
      const note=810+noise()*115;
      let rotation=0, air=0, strike=0, rotor=0;
      oneShot(A,at,len,x,y,0.47,(age,sr)=>{
        const u=age/len, torque=fit?u:1-u;
        const rpm=Math.min(1,u*15,(1-u)*6)*(1-0.57*torque);
        rotation+=rpm*note*6.283185/sr;
        rotor+=(22+rpm*45)/sr;
        if(rotor>=1) { rotor--; strike=torque; }
        strike*=1-450/sr;
        const n=noise();
        air+=0.6*(n-air);
        return (air*0.51+0.29*Math.sin(rotation)+0.17*Math.sin(2*rotation))*rpm+strike*(n*1.72+0.71*Math.sin(rotation*0.27));
      });
    }
  }
  contact(A,t+duration-0.095,c.x,c.y,0.52);
}
