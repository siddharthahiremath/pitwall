// Two orthogonal views of each actual branch volume, three depth slices
// per view. The planes never rotate toward the camera. A pan moves the
// forward and rear branches relative to the trunk even at close range.
import * as THREE from "three";

export function crownGeometry(pine,compact=false) {
  const points=[], normals=[], uv=[], index=[];
  const radius=pine ? 0.405 : 0.595;
  const u0=pine ? 1280/2048 : 0, du=(pine?384:640)/2048;
  for(let layer=0;layer<6;layer++) {
    const depth=(layer%3-1)*radius*0.51, side=layer>=3;
    const start=points.length/3;
    // Let the normals follow the crown envelope across each sheet. Use
    // the same normals from both sides to avoid sudden lighting flips.
    // The reflected and far shadow views retain all six silhouettes.
    // They do not need the extra vertices for normal interpolation.
    const n=compact ? 1 : 2;
    for(let j=0;j<=n;j++)for(let i=0;i<=n;i++) {
      const t=radius*(2*i/n-1),y=j*1.056/n-0.02;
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

function tint(shader,pine,time) {
  shader.uniforms.groveTime=time;
  shader.vertexShader="uniform float groveTime;\n"+shader.vertexShader
    .replace("#include <uv_vertex>",`#include <uv_vertex>
      vec2 site=instanceMatrix[3].xz;
      float specimen=step(0.46,fract(dot(site,vec2(0.097,0.1657))));
      vMapUv.x+=specimen*${pine?"0.1875":"0.3125"};`)
    .replace("#include <begin_vertex>",`#include <begin_vertex>
      float phase=dot(site,vec2(0.097,0.082))+position.y*1.3;
      float drift=sin(phase+groveTime*1.46)+0.3*sin(2.8*phase+groveTime*3.7);
      transformed.xz+=vec2(0.007,0.006)*drift*position.y*position.y;`);
  shader.fragmentShader=shader.fragmentShader
    .replace("#include <normal_fragment_begin>",`
      float faceDirection=1.0;
      vec3 normal=normalize(vNormal);
      vec3 nonPerturbedNormal=normal;`)
    .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS>0
        vec3 d=directionalLights[0].direction;
        float forward=max(0.0,-dot(normalize(vViewPosition),d));
        float green=smoothstep(0.0,0.025,diffuseColor.g-diffuseColor.r);
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*directionalLights[0].color
          *forward*forward*green*vec3(0.21,0.185,0.055);
      #endif
      reflectedLight.indirectSpecular*=0.33;
      reflectedLight.directSpecular*=0.31;`);
}

export function layeredTrees(time) {
  const picture=new THREE.TextureLoader().load(
    new URL("../../assets/surfaces/canopy.webp",import.meta.url).href);
  picture.colorSpace=THREE.SRGBColorSpace;
  picture.anisotropy=4;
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
    batch.userData.foliage=true;       // snow.js frosts it (no treeKind: that would hang holiday lights on it)
    return batch;
  };
}
