// Local CC0 material scans. Keep a small neutral swatch on the GPU while
// the WebP streams or if decoding fails. No synchronous canvas painting
// of millions of individual stones before the first race frame.
import * as THREE from "three";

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
  const filter=id==="circuit" || id==="lane" ? 16 : 8;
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
