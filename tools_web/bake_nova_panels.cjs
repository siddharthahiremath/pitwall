// node tools_web/bake_nova_panels.cjs (requires cwebp).
// Surface slopes and recess visibility on NOVA's removable skins. Dimensions
// in mm. Top and flank have independent projections around the centre line.
// Bake once for the entire field, independent of the player's livery.
const {execFileSync}=require("node:child_process");
const path=require("node:path");
const W=4096,H=2048,scale=0.64;
const height=new Float32Array(W*H), occlusion=new Float32Array(W*H);
let top=false;
const clip=x=>Math.min(1,Math.max(0,x));
function stamp(x,y,radius,sample) {
  const u=W/2+x*scale,v=(top?1120:64)+y*scale,n=Math.ceil(radius*scale+2);
  for(let j=Math.floor(v)-n;j<=v+n;j++)for(let i=Math.floor(u)-n;i<=u+n;i++) {
    const d=sample((i+0.5-u)/scale,(j+0.5-v)/scale);
    if(d==null)continue;
    const k=j*W+i;
    height[k]=Math.min(height[k],d);
    occlusion[k]=Math.max(occlusion[k],clip(-d*0.58));
  }
}
function joint(a,b,width=1.5) {
  const dx=b[0]-a[0],dy=b[1]-a[1];
  stamp(a[0]+dx/2,a[1]+dy/2,Math.hypot(dx,dy)/2,(x,y)=>{
    const t=clip(0.5+(x*dx+y*dy)/(dx*dx+dy*dy))-0.5;
    const r=Math.hypot(x-dx*t,y-dy*t);
    return -1.28*clip(1.4-r/width)-0.16*clip(1-r/5);
  });
}
function pathJoin(...points) {
  for(let i=1;i<points.length;i++)joint(points[i-1],points[i]);
}
function screw(x,y,r=5.6) {
  stamp(x,y,r+2,(s,t)=>{
    const d=Math.hypot(s,t)/r;
    if(d>1.2)return;
    // Countersink, washer and keyed socket.
    return -1.48*clip(1-Math.abs(0.86-d)*3.3)-1.1*clip(1.8-4*d)-0.32*clip(1-d);
  });
}
function hatch(x,y,w,h,r) {
  stamp(x,y,Math.hypot(w,h)/2+6,(a,b)=>{
    const s=Math.abs(a)-w/2+r,t=Math.abs(b)-h/2+r;
    const d=Math.hypot(Math.max(s,0),Math.max(t,0))+Math.min(Math.max(s,t),0)-r;
    return -1.32*clip(1.38-Math.abs(d)/1.55)-0.12*clip(1-d/5);
  });
  for(const s of [-1,1])for(const t of [-1,1])screw(x+s*(w/2-12),y+t*(h/2-12),4);
}
// Engine cover break, inspection ports, lower lip of the cooling exit.
pathJoin([-1940,382],[-1560,448],[-1370,480],[-817,552],[-653,579],[-457,638]);
for(const [x,y] of [[-1560,463],[-1330,501],[-1067,534],[-815,569],[-519,637]])screw(x,y);
hatch(-568,742,107,87,22);
pathJoin([-1530,184],[-1090,211],[-680,265],[-322,271],[-160,254],[52,198]);
for(const [x,y] of [[-1054,229],[-731,274],[-354,286],[-142,265]])screw(x,y);
pathJoin([570,319],[747,360],[807,430],[820,552],[801,654]);
hatch(974,449,154,71,13);
for(const p of [[596,341],[736,380],[784,443],[800,527],[1240,389],[2050,280]])screw(...p);
pathJoin([2489,60],[2501,113],[2564,152],[2661,174],[2790,160]);
for(const p of [[2515,103],[2580,147],[2742,154]])screw(...p,4);
pathJoin([-3090,753],[-2870,745],[-2770,798],[-2645,940]);
for(const p of [[-3028,766],[-2875,761],[-2784,805]])screw(...p);
top=true;
// Nose access cover, fastener pairs and forward edge of the cockpit surround.
pathJoin([694,0],[695,126],[634,242],[570,326]);
pathJoin([1008,0],[1008,72],[1050,105],[1282,98],[1308,68],[1308,0]);
for(const p of [[711,91],[656,232],[1030,52],[1287,53],[1641,102],[2050,66]])screw(...p);
pathJoin([-1770,448],[-1354,508],[-926,566],[-745,574],[-539,551],[-337,520]);
for(const p of [[-1367,495],[-962,547],[-634,548],[-357,506]])screw(...p);
hatch(-473,398,121,87,18);
hatch(316,308,86,52,11);
const bytes=Buffer.alloc(W*H*3);
for(let p=0;p<W*H;p++) {
  // RG = signed dh/dx, dh/dy. B = unresolved cavities. Preserve exact
  // neutral bytes and let the GPU filter these linear channels in mipmaps.
  bytes[3*p]=128+Math.round(80*scale*((height[p+1]||0)-(height[p-1]||0)));
  bytes[3*p+1]=128+Math.round(80*scale*((height[p+W]||0)-(height[p-W]||0)));
  bytes[3*p+2]=Math.round(255*(1-occlusion[p]));
}
const out=path.resolve(__dirname,"../static/assets/car_nova_panels.webp");
execFileSync("cwebp",["-quiet","-lossless","-m","6","-o",out,"--","-"],{
  input:Buffer.concat([Buffer.from("P6\n"+W+" "+H+"\n255\n"),bytes])
});
