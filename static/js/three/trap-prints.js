import * as THREE from "three";

// A tyre compacts the gravel and pushes stones out to either side.
// Keep the depth field in world space so the ruts receive all the bed's
// lighting, perspective and shadows, including on banked corners.
//
// One R8 atlas. The first quadrant indexes 512 x 512 cells of 8 metres.
// The other three hold 48 active patches, each with a one texel border
// that duplicates its neighbour for bilinear filtering across seams.
const SIZE=1024, TILE=128, SPAN=TILE-2, INDEX=SIZE/2, SIDE=8;
export function trapPrints() {
  const pixels=new Uint8Array(SIZE*SIZE);
  const map=new THREE.DataTexture(pixels,SIZE,SIZE,THREE.RedFormat);
  map.minFilter=map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const slots=[];
  let clock=0;
  for(let j=0;j<8;j++)for(let i=0;i<8;i++) {
    if(i>=4 || j>=4) slots.push({id:i+8*j,base:(j*SIZE+i)*TILE,key:-1,used:0});
  }
  const assigned=new Map();
  function acquire(x,z) {
    const key=(z+INDEX/2)*SIZE+x+INDEX/2;
    let slot=assigned.get(key);
    if(!slot) {
      slot=slots[0];
      for(const s of slots)if(s.used<slot.used)slot=s;
      if(slot.key!==-1) {
        assigned.delete(slot.key);
        pixels[slot.key]=0;
        for(let j=slot.base;j<slot.base+TILE*SIZE;j+=SIZE)pixels.fill(0,j,j+TILE);
      }
      slot.key=key;
      pixels[key]=slot.id;
      assigned.set(key,slot);
    }
    slot.used=++clock;
    return slot.base;
  }
  function stroke(x,z,u,v,width) {
    const dx=u-x,dz=v-z,len2=dx*dx+dz*dz;
    if(!(len2>1e-6 && len2<=36))return;
    const cell=SIDE/SPAN, pad=width*.5+.117, reach=pad+cell;
    const i0=Math.floor((Math.min(x,u)-reach)/SIDE), i1=Math.floor((Math.max(x,u)+reach)/SIDE);
    const j0=Math.floor((Math.min(z,v)-reach)/SIDE), j1=Math.floor((Math.max(z,v)+reach)/SIDE);
    for(let j=j0;j<=j1;j++)for(let i=i0;i<=i1;i++) {
      if(i< -INDEX/2 || j< -INDEX/2 || i>=INDEX/2 || j>=INDEX/2)continue;
      const base=acquire(i,j);
      const ox=i*SIDE-cell*.5, oz=j*SIDE-cell*.5;
      const left=Math.max(0,Math.ceil((Math.min(x,u)-pad-ox)/cell));
      const right=Math.min(TILE-1,Math.floor((Math.max(x,u)+pad-ox)/cell));
      const near=Math.max(0,Math.ceil((Math.min(z,v)-pad-oz)/cell));
      const far=Math.min(TILE-1,Math.floor((Math.max(z,v)+pad-oz)/cell));
      for(let a=near;a<=far;a++)for(let b=left;b<=right;b++) {
        const px=ox+b*cell-x, pz=oz+a*cell-z;
        const t=Math.max(0,Math.min(1,(px*dx+pz*dz)/len2));
        const r2=(px-t*dx)**2+(pz-t*dz)**2;
        if(r2>=pad*pad) continue;
        const k=base+a*SIZE+b;
        // A settled centre and a sloping bank. Repeated footprints
        // cannot deepen a stationary wheel's hole on every video frame.
        const edge=Math.max(0,Math.min(1,(pad-Math.sqrt(r2))/.195));
        pixels[k]=Math.max(pixels[k],Math.round(255*edge*edge*(3-2*edge)));
      }
    }
    map.needsUpdate=true;
  }
  function reset() {
    assigned.clear();
    for(const slot of slots){slot.key=-1; slot.used=0;}
    clock=0;
    pixels.fill(0);
    map.needsUpdate=true;
  }
  return {map,stroke,reset};
}

// Resolve the same packed coordinates as the writer. A high ridge of
// displaced stones forms along each shoulder of the depression.
export const trapGLSL=`
  uniform sampler2D furrows;
  float reliefOfRut(float fill) {
    return .11*exp2(-75.*(fill-.173)*(fill-.173))-.24*fill;
  }
  float compaction(vec2 wp,float foot,out vec2 slope) {
    slope=vec2(0.);
    vec2 page=wp/8.;
    ivec2 cell=ivec2(floor(page))+256;
    if(any(lessThan(cell,ivec2(0))) || any(greaterThanEqual(cell,ivec2(512))))return 0.;
    float id=floor(texelFetch(furrows,cell,0).r*255.+.5);
    if(id<1.)return 0.;
    vec2 base=vec2(mod(id,8.),floor(id/8.))*128.;
    vec2 xy=fract(page)*126.+1.;
    vec2 uv=(base+xy)/1024.;
    float strength=1.-smoothstep(.065,.41,foot);
    float r=textureLod(furrows,uv,0.).r;
    if(r>.002) {
      vec2 h=vec2(1./1024.,0.);
      vec2 hi=(base+vec2(127.5))/1024.,lo=(base+.5)/1024.;
      slope=strength*vec2(
        reliefOfRut(textureLod(furrows,max(uv-h,lo),0.).r)-reliefOfRut(textureLod(furrows,min(uv+h,hi),0.).r),
        reliefOfRut(textureLod(furrows,max(uv-h.yx,lo),0.).r)-reliefOfRut(textureLod(furrows,min(uv+h.yx,hi),0.).r));
    }
    return r*strength;
  }
`;
