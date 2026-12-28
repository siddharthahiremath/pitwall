// Compile the 1k JPG channels of the CC0 materials in assets/surfaces.
// node tools_web/bake_surfaces.cjs /path/to/source
// Arrange each asset in <source>/<asset ID>/{Diffuse,nor_gl,Rough}.jpg.
// All of this work is offline. The viewer only needs its local WebP files.
const {execFileSync}=require("node:child_process");
const fs=require("node:fs");
const path=require("node:path");
const src=process.argv[2];
if(!src)throw Error("Expected the directory containing the scan folders");
const out=path.resolve(__dirname,"../static/assets/surfaces");
fs.mkdirSync(out,{recursive:true});
function channel(id,key,size) {
  return execFileSync("ffmpeg",["-loglevel","error","-i",path.resolve(src,id,key+".jpg"),
    "-vf","scale="+size+":"+size+":flags=lanczos","-f","rawvideo","-pix_fmt","rgb24","-"],
    {maxBuffer:16*1024*1024});
}
function save(name,size,rgb,quality){
  const file=path.join(out,name+".webp");
  execFileSync("cwebp",["-quiet","-q",String(quality),"-m","5","-sharp_yuv","-o",file,"--","-"],
    {input:Buffer.concat([Buffer.from("P6\n"+size+" "+size+"\n255\n"),rgb])});
  console.log(name,fs.statSync(file).size);
}
const byte=x=>Math.max(0,Math.min(255,Math.round(x)));
const mean=rgb=>{
  const sum=[0,0,0];
  for(let i=0;i<rgb.length;i++)sum[i%3]+=rgb[i];
  return sum.map(v=>v*3/rgb.length);
};
// Retain the spatial relationships between pigment, local slope and gloss.
// Neutralise differences in scan exposure before switching paving types.
function surface(id,name,size,base,contrast,colour,quality) {
  const rgb=channel(id,"Diffuse",size),avg=mean(rgb);
  for(let i=0;i<rgb.length;i+=3) {
    const lum=(rgb[i]-avg[0])*0.21+(rgb[i+1]-avg[1])*0.72+(rgb[i+2]-avg[2])*0.07;
    for(let j=0;j<3;j++)
      rgb[i+j]=byte(base[j]+contrast*(lum*(1-colour)+(rgb[i+j]-avg[j])*colour));
  }
  save(name,size,rgb,quality);
  const n=Math.min(size,512),norm=channel(id,"nor_gl",n),rough=channel(id,"Rough",n),r0=mean(rough)[0];
  for(let i=0;i<norm.length;i+=3)norm[i+2]=byte(128+(rough[i]-r0)*4.5);
  save(name+"-surface",n,norm,85);
}
surface("asphalt_track","circuit",1024,[63,63,64],1.25,0.85,85);
surface("asphalt_pit_lane","lane",512,[75,75,74],1.2,0.82,80);
surface("grass_ground","sod",1024,[91,120,56],1.65,0.64,81);
surface("gravel_floor_02","trap",768,[145,134,116],1.0,0.79,83);
// Weathering at three physical scales. One repeatable RGB texture
// supplies patches, worn paint, and rough concrete where needed.
const n=768;
const layers=["aerial_asphalt_01","concrete_floor_painted","brushed_concrete_2"].map(id=>channel(id,"Diffuse",n));
const avgs=layers.map(mean);
const packed=Buffer.alloc(n*n*3);
for(let i=0;i<packed.length;i+=3)for(let j=0;j<3;j++) {
  const rgb=layers[j],m=avgs[j];
  packed[i+j]=byte(128+(rgb[i]+rgb[i+1]+rgb[i+2]-m[0]-m[1]-m[2])*[0.95,0.69,1.71][j]);
}
save("weathering",n,packed,88);
