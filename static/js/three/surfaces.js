// Local CC0 material scans. Keep a small neutral swatch on the GPU while
// the WebP streams or if decoding fails. No synchronous canvas painting
// of millions of individual stones before the first race frame.
import * as THREE from "three";

// At 60 samples per metre a world coordinate can reach six figures.
// Multiplying it by a large float and taking fract() discarded every
// fractional bit, turning the asphalt and paint into a regular grid.
// Hash integer lattice cells before doing the smooth interpolation.
export const materialNoise = `
float h21(vec2 p) {
  uvec2 cell=uvec2(ivec2(floor(p*8.0)));
  uint n=cell.x*1597334677u+cell.y*3812015801u;
  n=(n^(n>>16u))*2246822519u;
  n=(n^(n>>13u))*3266489917u;
  return float(n^(n>>16u))*(1.0/4294967296.0);
}
float vn(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1)),f.x),f.y);
}
float fbm(vec2 p) {
  float a=0.5, s=0.0;
  for(int i=0;i<4;i++) { s+=a*vn(p); p=p*2.03+17.1; a*=0.5; }
  return s;
}`;

const base={
  circuit:[63,63,64], lane:[75,75,74], sod:[91,120,56], trap:[145,134,116],
};

function tile(name,bytes,srgb,anisotropy=8) {
  const swatch=document.createElement("canvas");
  swatch.width=swatch.height=1;
  const ctx=swatch.getContext("2d");
  ctx.fillStyle="rgb("+bytes.join(",")+")";
  ctx.fillRect(0,0,1,1);
  const texture=new THREE.CanvasTexture(swatch);
  texture.name=name;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.anisotropy=anisotropy;
  if(srgb)texture.colorSpace=THREE.SRGBColorSpace;
  let disposed=false, swapping=false;
  texture.addEventListener("dispose",()=>{ if(!swapping) disposed=true; });
  const url=new URL("../../assets/surfaces/"+name+".webp",import.meta.url);
  new THREE.ImageLoader().load(url.href,image=>{
    if(disposed) return;
    swapping=true;
    texture.dispose();
    swapping=false;
    texture.image=image;
    texture.needsUpdate=true;
  });
  return texture;
}

export function surfaceMaps(id) {
  const [r,g,b]=base[id];
  // Preserve the narrow detail in grazing views down the race line.
  const filter=id==="circuit" || id==="lane" || id==="trap" ? 16 : 8;
  const mean=new THREE.Color().setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace).toArray();
  return {
    map:tile(id,base[id],true,filter),
    normal:tile(id+"-surface",[128,128,128],false,filter),
    mean,
  };
}

// All track materials share this texture across rebuilds. Its channels
// are scalar data and deliberately bypass sRGB decoding.
let weather;
export function weathering() {
  return weather??={value:tile("weathering",[128,128,128],false,8)};
}
