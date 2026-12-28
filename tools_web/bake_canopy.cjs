// Offline only. The 1K Poly Haven glTF downloads stay on the build machine.
// node tools_web/bake_canopy.cjs /path/to/assets
// Each species lives in a directory named after its ID including textures/.
const {chromium}=require("playwright");
const {execFileSync}=require("node:child_process");
const http=require("node:http");
const path=require("node:path");
const fs=require("node:fs");

if(!process.argv[2])throw Error("Supply the source model directory");
const source=path.resolve(process.argv[2]);
const root=path.resolve(__dirname,"../static");
const ids=["tree_small_02","jacaranda_tree","fir_tree_01","grass_bermuda_01","grass_medium_02"];
const index='<script type="importmap">'+JSON.stringify({imports:{
  three:"/vendor/three/build/three.module.min.js","three/addons/":"/vendor/three/examples/jsm/",
}})+'</script>';
// Stream the uncompressed buffers directly. Avoid base64 copies of the
// millions of source vertices in the automation channel.
const local=http.createServer((req,res)=>{
  const url=new URL(req.url,"http://localhost").pathname;
  if(url==="/favicon.ico")return res.writeHead(204).end();
  if(url==="/")return res.writeHead(200,{"Content-Type":"text/html"}).end(index);
  const base=url.startsWith("/vendor/three/") ? root : source;
  const file=path.resolve(base,"."+url);
  if((base===source && !ids.includes(url.split("/")[1])) ||
    !file.startsWith(base+path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile())
    return res.writeHead(404).end();
  res.writeHead(200,{"Content-Type":file.endsWith(".js")?"application/javascript":"application/octet-stream",
    "Content-Length":fs.statSync(file).size});
  fs.createReadStream(file).pipe(res);
});

async function bake(ids) {
  const T=await import("three");
  const {GLTFLoader}=await import("three/addons/loaders/GLTFLoader.js");
  const loader=new GLTFLoader();
  const renderer=new T.WebGLRenderer({alpha:true,antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(1024,1024);
  renderer.setClearColor(0,0);
  const sheet=(w,h)=>{
    const c=document.createElement("canvas"); c.width=w; c.height=h;
    const ctx=c.getContext("2d");
    ctx.imageSmoothingQuality="high";
    return ctx;
  };
  const crowns=sheet(2048,6*448), verges=sheet(1024,256);
  for(const [type,id] of ids.entries()) {
    const grass=type>=3, pine=type===2;
    const {scene}=await loader.loadAsync("/"+id+"/"+id+".gltf");
    const models=grass ? 4 : pine ? 2 : 1;
    for(let k=0;k<models;k++) {
      const group=scene.children[k];
      const pivot=group.position.clone();
      group.position.set(0,0,0);
      group.updateMatrixWorld(true);
      const box=new T.Box3().setFromObject(group);
      const height=box.max.y;
      const radius=1.065*Math.max(box.max.x,box.max.z,-box.min.x,-box.min.z);
      console.log(id,k,"radius/height",radius/height);
      const camera=new T.OrthographicCamera(-radius,radius,height*1.036,-height*0.02,0.01,radius*6);
      const clip={value:new T.Vector2()}, depthAxis={value:new T.Vector3()};
      const parts=[];
      group.traverse(obj=>{
        if(!obj.isMesh)return;
        const original=obj.material;
        const leaves=grass || /leaves|twig/.test(original.name);
        parts.push([obj,original]);
        obj.material=new T.ShaderMaterial({
          side:T.DoubleSide,
          uniforms:{textureMap:{value:original.map},clip,depthAxis,
            size:{value:new T.Vector2(radius,height)},leaves:{value:leaves}},
          vertexShader:`
            varying vec3 point,axis;
            varying vec2 surface;
            void main() {
              surface=uv;
              point=(modelMatrix*vec4(position,1.0)).xyz;
              axis=normalize(mat3(modelMatrix)*normal);
              gl_Position=projectionMatrix*viewMatrix*vec4(point,1.0);
            }
          `,
          fragmentShader:`
            uniform vec2 clip,size;
            uniform vec3 depthAxis;
            uniform bool leaves;
            uniform sampler2D textureMap;
            varying vec3 point,axis;
            varying vec2 surface;
            void main() {
              float layer=dot(depthAxis,point)/size.x;
              if(layer<clip.x || layer>=clip.y)discard;
              vec3 albedo=texture2D(textureMap,surface).rgb;
              float radial=length(point.xz)/size.x;
              float top=point.y/size.y;
              // Bake the open-sky contribution, leaving the direction
              // of direct light and the distance haze to the runtime.
              float sky=0.23+0.61*top+0.42*radial;
              float tilt=0.57+0.46*abs(axis.y);
              if(leaves) {
                float y=dot(albedo,vec3(0.22,0.7,0.08));
                vec3 colour=mix(vec3(0.49,1.0,0.225)*y,albedo,0.46);
                gl_FragColor=vec4(colour*tilt*sky*1.67,1.0);
              } else gl_FragColor=vec4(albedo*(0.42+0.39*top),1.0);
              #include <colorspace_fragment>
            }
          `,
        });
      });
      for(let i=0;i<(grass ? 1 : 6);i++) {
        const view=i<3 ? 0 : Math.PI/2, axis=depthAxis.value;
        axis.set(Math.sin(view),0,Math.cos(view));
        camera.position.copy(axis).multiplyScalar(radius*3);
        camera.lookAt(0,0,0);
        camera.updateMatrixWorld();
        if(grass)clip.value.set(-2,2);
        else clip.value.set([-2,-0.25,0.25][i%3],[-0.25,0.25,2][i%3]);
        renderer.render(group,camera);
        if(grass)verges.drawImage(renderer.domElement,k*256,(type-3)*128,256,128);
        else crowns.drawImage(renderer.domElement,pine ? 1280+384*k : type*640,i*448,pine ? 384 : 640,448);
      }
      for(const [obj,original] of parts) {
        obj.material.dispose();
        obj.material=original;
      }
      group.position.copy(pivot);
    }
    scene.traverse(obj=>{
      if(!obj.isMesh)return;
      obj.geometry.dispose();
      for(const v of Object.values(obj.material))if(v?.isTexture)v.dispose();
      obj.material.dispose();
    });
    if(renderer.getContext().isContextLost())throw Error("Baking lost the graphics context");
  }
  renderer.dispose();
  return [crowns,verges].map(ctx=>ctx.canvas.toDataURL().split(",")[1]);
}

(async()=>{
  await new Promise(resolve=>local.listen(0,"127.0.0.1",resolve));
  const browser=await chromium.launch({channel:"chrome",args:["--enable-gpu"]});
  try {
    const p=await browser.newPage();
    p.on("console",m=>console.log(m.text()));
    p.on("pageerror",console.error);
    await p.goto("http://127.0.0.1:"+local.address().port+"/");
    const images=await p.evaluate(bake,ids);
    images.forEach((data,i)=>{
      const output=path.resolve(root,"assets/surfaces/"+(i?"verges":"canopy")+".webp");
      execFileSync("cwebp",["-q","85","-m","5","-quiet","-alpha_q","83","-o",output,"--","-"],
        {input:Buffer.from(data,"base64")});
      console.log(output,fs.statSync(output).size);
    });
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>local.close());
