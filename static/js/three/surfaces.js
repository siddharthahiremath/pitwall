// Local CC0 material scans. Keep a small neutral swatch on the GPU while
// the WebP streams or if decoding fails. No synchronous canvas painting
// of millions of individual stones before the first race frame.
import * as THREE from "three";

const base={
  circuit:[63,63,64], lane:[75,75,74], sod:[91,120,56], trap:[145,134,116],
};

function tile(name,bytes,srgb) {
  const swatch=document.createElement("canvas");
  swatch.width=swatch.height=1;
  const ctx=swatch.getContext("2d");
  ctx.fillStyle="rgb("+bytes.join(",")+")";
  ctx.fillRect(0,0,1,1);
  const texture=new THREE.CanvasTexture(swatch);
  texture.name=name;
  texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
  texture.anisotropy=8;
  if(srgb)texture.colorSpace=THREE.SRGBColorSpace;
  const url=new URL("../../assets/surfaces/"+name+".webp",import.meta.url);
  new THREE.ImageLoader().load(url.href,image=>{
    texture.dispose();
    texture.image=image;
    texture.needsUpdate=true;
  });
  return texture;
}

export function surfaceMaps(id) {
  const [r,g,b]=base[id];
  const mean=new THREE.Color().setRGB(r/255,g/255,b/255,THREE.SRGBColorSpace).toArray();
  return {map:tile(id,base[id],true),normal:tile(id+"-surface",[128,128,128],false),mean};
}

// All track materials share this texture across rebuilds. Its channels
// are scalar data and deliberately bypass sRGB decoding.
let weather;
export function weathering() {
  return weather??={value:tile("weathering",[128,128,128],false)};
}
