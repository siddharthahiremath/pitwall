// Rebuild with playwright-core and Chrome after exporting NOVA or editing the fittings.
// node tools_web/bake_nova_visibility.cjs [--fittings-only] [optional static site URL]
// The loader and vertex order must match the live renderer. One byte per
// vertex and one shared 256 x 116 road occlusion map for the whole field.
const { chromium } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");

async function bake({lod,profile}) {
  const T = await import("three");
  const { novaStatic, pivotOf } = await import("/js/three/nova.js");
  let parts = await novaStatic(lod);
  // Both crowns should face the sky. An inverted shell can have the
  // right shape and vertex count yet store occlusion inside the tube.
  const {position,normal}=parts.find(p=>p.name==="F1_Livery").g.attributes;
  for(const sign of [-1,1]) {
    let up=0, samples=0;
    for(let i=0;i<position.count;++i) {
      const x=position.getX(i), z=sign*position.getZ(i);
      if(x<=-.10 || x>=.4 || z<=.143 || z>=.33 || position.getY(i)<=.932)continue;
      up+=normal.getY(i);
      samples++;
    }
    if(!samples || up<.4*samples)throw Error(`Check halo normals on LOD ${lod}, side ${sign}`);
  }
  // Fittings are produced by the live assembly, so the visible
  // positions and vertex order are exactly the ones being shaded.
  const occluders=[];
  if(profile!==undefined) {
    const {bodyGeometry,bodyProfiles,noseCrown}=await import("/js/three/bodywork.js");
    const {fitAero}=await import("/js/three/aero.js");
    const {cowling}=await import("/js/three/fairings.js");
    const design=bodyProfiles[profile];
    for(const {name,g} of parts) {
      occluders.push(bodyGeometry(name==="F1_Livery" ? noseCrown(g) : g,design));
    }
    // Check the three buried edges against the decoded shell while the
    // high-detail model is available. The fourth edge faces the driver.
    const shell=occluders[parts.findIndex(p=>p.name==="F1_Livery")];
    const skin=new T.Mesh(shell,new T.MeshBasicMaterial({side:T.DoubleSide}));
    const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0));
    for(const side of [-1,1]) {
      const rim=bodyGeometry(cowling(side),design);
      const {position,uv}=rim.attributes;
      // The UV across each loft station starts at the padded return.
      let stride=1;
      while(stride<uv.count && uv.getX(stride)!==uv.getX(0))stride++;
      if(stride===uv.count || uv.count%stride)throw Error("Missing cockpit cross section");
      for(let i=0;i<position.count;i++) {
        if(i>=stride && i<position.count-stride && (i+1)%stride)continue;
        ray.ray.origin.set(position.getX(i),.785,position.getZ(i));
        const hit=ray.intersectObject(skin,false)[0];
        if(!hit || hit.point.y<position.getY(i)+.0005) {
          throw Error("Open cockpit seam at profile "+profile+", side "+side+", vertex "+i);
        }
      }
      rim.dispose();
    }
    skin.material.dispose();
    const wheels=["FL","FR"].map(k=>({k,front:true,steer:new T.Object3D()}));
    const objects=fitAero({body:new T.Object3D(),wheels},design,()=>{});
    parts=objects.map(({geometry},i)=>{
      if(!i)return {g:geometry};
      // Every steering mesh is local to its lower ball joint.
      const p=pivotOf("steer_"+wheels[i-1].k);
      return {g:geometry.clone().translate(p.x,p.y,p.z)};
    });
  }
  const renderer = new T.WebGLRenderer({ antialias:false });
  const size = 1536, target = new T.WebGLRenderTarget(size,size);
  const scene = new T.Scene();
  // Encode orthographic depth in two channels. A single byte would
  // lose details smaller than 31 mm on the eight-metre depth range.
  const mat = new T.ShaderMaterial({
    side:T.DoubleSide,
    vertexShader:"void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }",
    fragmentShader:`void main(){
      float z = gl_FragCoord.z*255.0;
      gl_FragColor = vec4(floor(z)/255.0,fract(z),0.0,1.0);
    }`,
  });
  for(const geo of occluders)scene.add(new T.Mesh(geo,mat));
  const counts = parts.map(p => p.g.attributes.position.count);
  const count = counts.reduce((a,b)=>a+b,0);
  const xyz = new Float32Array(3*count), normals = new Float32Array(3*count);
  let k=0;
  for (const {g} of parts) {
    scene.add(new T.Mesh(g,mat));
    const {position,normal} = g.attributes;
    for (let i=0;i<position.count;i++,k+=3) {
      xyz[k]=position.getX(i); xyz[k+1]=position.getY(i); xyz[k+2]=position.getZ(i);
      normals[k]=normal.getX(i); normals[k+1]=normal.getY(i); normals[k+2]=normal.getZ(i);
    }
  }
  const camera = new T.OrthographicCamera(-3.35,3.35,3.35,-3.35,0.01,8.01);
  const center = new T.Vector3(-0.13,0.55,0);
  const pixels = new Uint8Array(size*size*4);
  const open = new Float32Array(count), total = new Float32Array(count);
  renderer.setRenderTarget(target);
  renderer.setClearColor(0xffffff);
  const vp = new T.Matrix4();
  const samples = 192;
  for (let i=0;i<samples;i++) {
    // Fibonacci sphere. Give the lower hemisphere less weight than
    // the floodlit sky, but keep the bounce off the wet road.
    const y = (2*i+1)/samples-1, r = Math.sqrt(1-y*y);
    const x = Math.cos(i*2.39996323)*r, z = Math.sin(i*2.39996323)*r;
    camera.position.set(x,y,z).multiplyScalar(4).add(center);
    camera.lookAt(center);
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(target,0,0,size,size,pixels);
    const m = vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse).elements;
    for (let j=0;j<count;j++) {
      const v = j*3, nx = normals[v], ny = normals[v+1], nz = normals[v+2];
      const cosine = nx*x+ny*y+nz*z;
      if (cosine < 0.08) continue;
      const a = xyz[v]+nx*0.004, b = xyz[v+1]+ny*0.004, c = xyz[v+2]+nz*0.004;
      const u = Math.floor((m[0]*a+m[4]*b+m[8]*c+m[12]+1)*size*0.5);
      const h = Math.floor((m[1]*a+m[5]*b+m[9]*c+m[13]+1)*size*0.5);
      const p = (u+size*h)*4;
      const depth = (m[2]*a+m[6]*b+m[10]*c+m[14]+1)*4;
      const delta = depth-(pixels[p]+pixels[p+1]/255)*8/255;
      total[j] += cosine;
      const energy = 0.5+0.5*Math.min(1,Math.max(0,y+0.3));
      if (delta < 0.0035) open[j] += energy*cosine;
    }
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return { counts, values:Array.from(total,(weight,i)=>weight ? Math.round(255*open[i]/weight) : 255) };
}

// Cosine-weighted visibility from each 25 mm square of road. Project
// the full rig along each sky ray. The projection parallel to the road
// stays fixed while the silhouette above it shifts by height*tan(theta).
async function ground() {
  const T = await import("three");
  const { novaStatic } = await import("/js/three/nova.js");
  const width=256, height=116, rays=512;
  const renderer = new T.WebGLRenderer({ antialias:false });
  const scene=new T.Scene(), camera=new T.Camera();
  const slope=new T.Vector2();
  const mat=new T.ShaderMaterial({
    uniforms:{slope:{value:slope}}, side:T.DoubleSide, depthTest:false, depthWrite:false,
    vertexShader:`
      uniform vec2 slope;
      void main(){
        vec2 hit = position.xz - max(0.,position.y-.005)*slope;
        gl_Position = vec4((hit+vec2(.25,0.))/vec2(3.2,1.45),0.,1.);
      }`,
    fragmentShader:"void main(){ gl_FragColor=vec4(1.); }",
  });
  for(const {g} of await novaStatic(0)) {
    const mesh=new T.Mesh(g,mat);
    mesh.frustumCulled=false;
    scene.add(mesh);
  }
  const target=new T.WebGLRenderTarget(width,height,{depthBuffer:false});
  renderer.setRenderTarget(target);
  renderer.setClearColor(0);
  const counts=new Uint16Array(width*height);
  const data=new Uint8Array(4*counts.length);
  for(let i=0;i<rays;i++) {
    const u=(i+.5)/rays, a=i*2.39996323;
    slope.set(Math.cos(a),Math.sin(a)).multiplyScalar(Math.sqrt(u/(1-u)));
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(target,0,0,width,height,data);
    for(let j=0;j<counts.length;j++) counts[j]+=data[4*j]>0;
  }
  renderer.dispose();
  // Row zero maps to the car's left (-Z), as on the contact canvas.
  // Fade low-angle occlusion where the pad ends, especially at the nose.
  return Array.from(counts,(hits,i)=>{
    const x=i%width, z=Math.floor(i/width);
    const d=Math.min(x+.5,width-x-.5,z+.5,height-z-.5);
    return Math.round(255*hits/rays*T.MathUtils.smoothstep(d,0,5));
  });
}

(async()=>{
  const browser = await chromium.launch({ channel:"chrome", args:["--enable-gpu"] });
  try {
    const page = await browser.newPage();
    const site=process.argv.slice(2).find(x=>!x.startsWith("--"));
    if(site)await page.goto(site+"/design/studio/#schedule");
    else {
      // Use only the browser's import map and local files. Starting a race
      // would compete for the same GPU and cache a second copy of each mesh.
      const host="http://127.0.0.1:8195";
      const root=path.resolve(__dirname,"../static");
      const html=fs.readFileSync(path.join(root,"index.html"),"utf8");
      const map=html.match(/<script type="importmap">[\s\S]*?<\/script>/);
      if(!map)throw Error("Missing import map");
      await page.route("**/*",r=>{
        const url=new URL(r.request().url());
        if(url.origin!==host)return r.abort();
        if(url.pathname==="/bake")return r.fulfill({contentType:"text/html",body:map[0]});
        const file=path.resolve(root,"."+decodeURIComponent(url.pathname));
        if(!file.startsWith(root+path.sep) || !fs.statSync(file,{throwIfNoEntry:false})?.isFile())return r.abort();
        return r.fulfill({path:file});
      });
      await page.goto(host+"/bake");
    }
    // Only the body batch changes between designs. The two upright
    // batches follow the same pair of kingpins on every car.
    const count=await page.evaluate(async()=> (await import("/js/three/bodywork.js")).bodyProfiles.length);
    const batches=[];
    for(let profile=0;profile<count;profile++) {
      const {counts,values}=await page.evaluate(bake,{lod:0,profile});
      if(counts.length!==3)throw Error("Expected a body and two uprights");
      const [body,left]=counts;
      batches[profile]=Buffer.from(values.slice(0,body));
      if(profile===0) {
        batches[count]=Buffer.from(values.slice(body,body+left));
        batches[count+1]=Buffer.from(values.slice(body+left));
      }
      console.log("Fittings",profile,counts);
    }
    const layout=Buffer.alloc(4*batches.length);
    batches.forEach((b,i)=>layout.writeUInt32LE(b.length,4*i));
    fs.writeFileSync(path.resolve(__dirname,"../static/assets/car_nova_fittings.bin"),Buffer.concat([layout,...batches]));
    if(process.argv.includes("--fittings-only"))return;
    const data = [];
    for (const lod of [0,1,2]) {
      const {counts,values} = await page.evaluate(bake,{lod});
      const header = Buffer.alloc(4*(counts.length+1));
      [counts.length,...counts].forEach((n,i)=>header.writeUInt32LE(n,4*i));
      data.push(header,Buffer.from(values));
      console.log("LOD",lod,counts.length,"meshes",values.length,"vertices");
    }
    const road=Buffer.from(await page.evaluate(ground));
    const size=Buffer.alloc(8);
    size.writeUInt32LE(256,0);
    size.writeUInt32LE(116,4);
    data.push(size,road);
    fs.writeFileSync(path.resolve(__dirname,"../static/assets/car_nova_visibility.bin"),Buffer.concat(data));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
