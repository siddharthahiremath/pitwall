// Two orthogonal views of each actual branch volume, three depth slices
// per view. The planes never rotate toward the camera. A pan moves the
// forward and rear branches relative to the trunk even at close range.
import * as THREE from "three";

export function crownGeometry(pine,compact=false,middle=false) {
  const points=[], normals=[], uv=[], index=[];
  const radius=pine ? 0.405 : 0.595;
  const u0=pine ? 1280/2048 : 0, du=(pine?384:640)/2048;
  for(let layer=0;layer<6;layer++) {
    if(middle && layer%3!==1)continue;
    const depth=(layer%3-1)*radius*0.51, side=layer>=3;
    const start=points.length/3;
    // Let the normals follow the crown envelope across each sheet. Use
    // the same normals from both sides to avoid sudden lighting flips.
    // The reflected and far shadow views retain all six silhouettes.
    // They do not need the extra vertices for normal interpolation.
    const n=compact ? 1 : 2;
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++) {
      // Bury the flared foot of the scanned trunk just below the sod.
      const t=radius*(2*i/n-1),y=j*1.079/n-0.043;
      const x=side?depth:t, z=side?-t:depth;
      points.push(x,y,z);
      uv.push(u0+du*i/n,1-(layer+1-j/n)/6);
      const normal=new THREE.Vector3(x,Math.max(-0.18,1.4*y-0.598),z).normalize();
      normals.push(normal.x,normal.y,normal.z);
      if(i<n && j<n) {
        const k=start+i+(n+1)*j;
        index.push(k,k+1,k+n+1,k+n+1,k+1,k+n+2);
      }
    }
  }
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(points,3));
  g.setAttribute("normal",new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  return g.setIndex(index);
}

// Bend both types of foliage downwind in world space. The instances
// have random yaw and width. Project the same gust onto their local
// axes so neighbouring trees move together and the roots stay fixed.
export const crownWind=`
  vec2 wind=vec2(.8,.6);
  float phase=dot(instanceMatrix[3].xz,wind)*.124-groveTime*1.62;
  float gust=sin(phase)+.31*sin(2.65*phase+.71*position.y);
  vec2 bend=vec2(dot(instanceMatrix[0].xz,wind),dot(instanceMatrix[2].xz,wind));
  float flex=max(0.,position.y-.12);
  transformed.xz+=bend*.009*length(instanceMatrix[1].xyz)*flex*flex*gust/
    vec2(dot(instanceMatrix[0].xz,instanceMatrix[0].xz),dot(instanceMatrix[2].xz,instanceMatrix[2].xz));
`;

function tint(shader,pine,time) {
  shader.uniforms.groveTime=time;
  shader.vertexShader="varying vec4 vStem; uniform float groveTime;\n"+shader.vertexShader
    .replace("#include <uv_vertex>",`#include <uv_vertex>
      vec2 site=instanceMatrix[3].xz;
      vec3 axis=mat3(instanceMatrix)*vec3(position.x,0.,position.z);
      vStem=vec4(mat3(viewMatrix)*axis/length(instanceMatrix[0].xyz), position.y);
      float specimen=step(0.46,fract(dot(site,vec2(0.097,0.1657))));
      vMapUv.x+=specimen*${pine?"0.1875":"0.3125"};`)
    .replace("#include <begin_vertex>",`#include <begin_vertex>
      ${crownWind}`);
  shader.fragmentShader="varying vec4 vStem;\n"+shader.fragmentShader
    .replace("#include <normal_fragment_begin>",`
      float faceDirection=1.0;
      vec3 normal=normalize(vNormal);
      // The foliage normals follow the outside of the crown. Bark below
      // the first fork instead wraps around a nearly vertical cylinder.
      // Its photographed colour already contains understorey shadow.
      float wood=1.-smoothstep(.11,.32,vStem.w);
      if(wood>0.) {
        vec3 right=normalize(cross(viewMatrix[1].xyz,vViewPosition));
        vec3 front=cross(right,viewMatrix[1].xyz);
        float s=clamp(dot(vStem.xyz,right)*${pine?"43.":"36."},-.98,.98);
        normal=normalize(mix(normal,s*right+sqrt(1.-s*s)*front,wood));
        diffuseColor.rgb=mix(diffuseColor.rgb,sqrt(diffuseColor.rgb)*vec3(.58,.54,.50),wood);
      }
      vec3 nonPerturbedNormal=normal;`)
    .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
      // Shade the interior leaves even beyond the last shadow map.
      // The upper and outer sprays see much more open sky than the
      // shaded layers behind them. Keep the trunk on its own response.
      float rim=smoothstep(.04,${pine?".35":".50"},length(vStem.xyz));
      float top=smoothstep(.23,.94,vStem.w);
      float exposed=mix(.46+.36*top+.24*rim,1.,wood);
      reflectedLight.indirectDiffuse*=mix(vec3(.80,.92,1.08),vec3(1.),top)*exposed;
      reflectedLight.directDiffuse*=mix(.60,1.0,exposed);
      #if NUM_DIR_LIGHTS>0
        vec3 d=directionalLights[0].direction;
        float forward=max(0.0,-dot(normalize(vViewPosition),d));
        float green=smoothstep(0.0,0.025,diffuseColor.g-diffuseColor.r);
        float through=forward*forward*green*(.16+.84*rim)*top;
        #ifdef PITWALL_WORK_LINE
          through*=sunTransmission(receiverPoint);
        #endif
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*directionalLights[0].color
          *through*vec3(.22,.17,.065);
      #endif
      reflectedLight.indirectSpecular*=0.33;
      reflectedLight.directSpecular*=0.31;`);
}

export function canopyMap() {
  const picture=new THREE.TextureLoader().load(
    new URL("../../assets/surfaces/canopy.webp",import.meta.url).href);
  picture.colorSpace=THREE.SRGBColorSpace;
  picture.anisotropy=4;
  return picture;
}

// Low canopies on the rising ground beyond the circuit grounds. Use
// the two central slices of a crown here, including their trunks.
// Each tree is anchored in one actual triangle of the hill mesh.
// The circuit's random stream, camera survey and shadow casters do
// not depend on the number of distant trees or the graphics setting.
export function hillside(land,seed,ground,picture,low=false) {
  const {position:p,normal:n}=land.attributes, faces=land.index.array;
  let state=(seed|0)^0x2cf8233;
  const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
  const phase=random()*Math.PI*2;
  const stem=new THREE.Vector3(),other=new THREE.Vector3();
  land.computeBoundingBox();
  const centre=land.boundingBox.getCenter(new THREE.Vector3());
  const extent=land.boundingBox.getSize(new THREE.Vector3());
  const radius=.5*Math.max(extent.x,extent.z);
  const size=low ? 512 : 1024, shade=new Uint8Array(size*size);
  const px=(size-12)/(2*radius);
  // Group trees by sector for narrow long lenses. A single forest
  // draw would submit the entire horizon on every shot.
  const groups=Array.from({length:16},()=>[]);
  const randomSeed=state;
  for(let i=0;i<faces.length;i+=3) {
    state=(randomSeed^Math.imul(0x9e3779b1,i))>>>0;
    const a=faces[i],b=faces[i+1],c=faces[i+2];
    const x=p.getX(a),h=p.getY(a),z=p.getZ(a);
    if(h<5 || h>185 || n.getY(a)<.69)continue;
    const grove=Math.sin(.013*x+.007*z+phase)+.82*Math.cos(.018*z-.006*x+2*phase)
      +.65*Math.sin(.052*z+.028*x)+.34*Math.cos(.085*x-.019*z);
    if(grove<.44 || random()>.265-.19*THREE.MathUtils.smoothstep(h,88,195))continue;
    const u=Math.sqrt(random()),v=u*random();
    stem.fromBufferAttribute(p,a).multiplyScalar(1-u);
    stem.addScaledVector(other.fromBufferAttribute(p,b),u-v);
    stem.addScaledVector(other.fromBufferAttribute(p,c),v);
    const sx=stem.x,sz=stem.z;
    const sector=2*(Math.floor(Math.atan2(sz-centre.z,sx-centre.x)*4/Math.PI)+4)%16;
    const pines=h>94 || random()<.29;
    const patch=11+11*random();
    const crown=9+6*random();
    const count=Math.floor(low ? 2+.16*patch : 5+.32*patch);
    for(let j=0;j<count;j++) {
      const r=Math.sqrt(random()),theta=random()*Math.PI*2;
      const pine=Number(pines ? random()>.14 : random()<.11);
      const height=crown*(.73+.47*random())*(1.21-.31*r)*(pine ? 1.23 : 1.);
      const width=height*(pine ? 1.02 : 1.51)*(.95+random()*.44);
      stem.x=sx+r*patch*Math.cos(theta);
      stem.z=sz+r*patch*Math.sin(theta);
      stem.y=ground(stem.x,-stem.z);
      if(stem.y<3)continue;
      stem.y-=.14*height;
      const yaw=random()*Math.PI;
      const sun=.44+.50*random()+.17*n.getY(a);
      groups[sector+pine].push(stem.x,stem.y,stem.z,width*Math.cos(yaw),width*Math.sin(yaw),
        height,sun*(.97+.39*random()),sun*(.9+.18*random()),sun*(.76+.24*random()));
      // Rasterise the crown into a separate, coarse forest cover map.
      // It is too distant to cast into the racing line's shadow atlas.
      const x0=(stem.x-centre.x)*px+.5*size-.5,z0=(stem.z-centre.z)*px+.5*size-.5;
      const w=Math.min(5,1.06+.34*width*px);
      for(let z=Math.ceil(z0-w);z<=z0+w;z++)for(let x=Math.ceil(x0-w);x<=x0+w;x++) {
        const power=Math.max(0,1-((z-z0)**2+(x-x0)**2)/(w*w));
        const at=z*size+x;
        shade[at]=Math.min(255,shade[at]+186*power*power);
      }
    }
  }
  const cover=new THREE.DataTexture(shade,size,size,THREE.RedFormat);
  cover.minFilter=THREE.LinearMipmapLinearFilter;
  cover.magFilter=THREE.LinearFilter;
  cover.generateMipmaps=true;
  cover.needsUpdate=true;
  const field=new THREE.Vector3(centre.x,centre.z,px/size);
  const assets=[false,true].map(pine=>{
    const geometry=crownGeometry(pine,true,true);
    const material=new THREE.MeshStandardMaterial({
      map:picture,alphaTest:.24,alphaToCoverage:true,side:THREE.DoubleSide,
      roughness:1,envMapIntensity:.53,color:pine ? 0x84937c : 0xafb998,
    });
    material.onBeforeCompile=shader=>tint(shader,pine,{value:0});
    material.customProgramCacheKey=()=>"hillside-"+Number(pine);
    return {geometry,material};
  });
  const batches=groups.map((items,i)=>{
    const {geometry,material}=assets[i%2];
    const count=items.length/9;
    const wood=new THREE.InstancedMesh(geometry,material,count);
    wood.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(3*count),3);
    const mat=new THREE.Matrix4();
    for(let j=0,k=0;j<count;j++,k+=9) {
      const cos=items[k+3],sin=items[k+4];
      mat.set(cos,0,sin,items[k], 0,items[k+5],0,items[k+1], -sin,0,cos,items[k+2], 0,0,0,1);
      wood.setMatrixAt(j,mat);
      wood.instanceColor.setXYZ(j,items[k+6],items[k+7],items[k+8]);
    }
    wood.name=i%2 ? "Fir stands" : "Hillside woodland";
    wood.userData.noAO=true;
    return wood;
  });
  return {batches,cover,field};
}

export function layeredTrees(time,picture) {
  const kinds=[false,true].map(pine=>{
    const surface={map:picture,alphaTest:0.315,side:THREE.DoubleSide};
    const mat=new THREE.MeshStandardMaterial({...surface,roughness:0.93,alphaToCoverage:true,
      color:pine?0xabb89f:0xebf5db});
    const depth=new THREE.MeshDepthMaterial({...surface,depthPacking:THREE.RGBADepthPacking});
    const geometry=crownGeometry(pine), reflected=crownGeometry(pine,true);
    geometry.addEventListener("dispose",()=>reflected.dispose());
    mat.onBeforeCompile=depth.onBeforeCompile=shader=>tint(shader,pine,time);
    mat.customProgramCacheKey=depth.customProgramCacheKey=()=>"layers-"+Number(pine);
    mat.addEventListener("dispose",()=>depth.dispose());
    return {geometry,reflected,mat,depth};
  });
  return (source,kind)=>{
    const {geometry,reflected,mat,depth}=kinds[kind];
    const batch=new THREE.InstancedMesh(geometry,mat,source.count);
    batch.instanceMatrix=source.instanceMatrix;
    batch.instanceColor=source.instanceColor;
    batch.computeBoundingSphere();
    batch.customDepthMaterial=depth;
    batch.secondary=active=>{batch.geometry=active?reflected:geometry;};
    batch.castShadow=batch.receiveShadow=true;
    batch.visible=false;
    batch.userData.noAO=true;
    batch.name="Layered woodland";
    return batch;
  };
}
