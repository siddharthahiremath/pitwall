// Rebuild after exporting NOVA. Serve static/ and run with Playwright and Chrome:
// node tools_web/bake_nova_visibility.cjs http://127.0.0.1:4174
// The loader and vertex order must match the live renderer. One byte per
// vertex, shared by all liveries. No extra work for the garage or other modes.
const { chromium } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

async function bake(lod) {
  const T = await import("three");
  const { novaStatic } = await import("/js/three/nova.js");
  const parts = await novaStatic(lod);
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
  return { counts, values:Array.from(total,(weight,i)=>weight ? Math.round(255*open[i]/weight) : 255) };
}

(async()=>{
  const browser = await chromium.launch({ channel:"chrome", args:["--enable-gpu"] });
  try {
    const page = await browser.newPage();
    await page.goto((process.argv[2] || "http://127.0.0.1:4174")+"/design/studio/#schedule");
    const data = [];
    for (const lod of [0,1,2]) {
      const {counts,values} = await page.evaluate(bake,lod);
      const header = Buffer.alloc(4*(counts.length+1));
      [counts.length,...counts].forEach((n,i)=>header.writeUInt32LE(n,4*i));
      data.push(header,Buffer.from(values));
      console.log("LOD",lod,counts.length,"meshes",values.length,"vertices");
    }
    fs.writeFileSync(path.resolve(__dirname,"../static/assets/car_nova_visibility.bin"),Buffer.concat(data));
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
