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
  shader.vertexShader="uniform float groveTime; varying vec3 vCrown;\n"+shader.vertexShader
    .replace("#include <uv_vertex>",`#include <uv_vertex>
      vec2 site=instanceMatrix[3].xz;
      float specimen=step(0.46,fract(dot(site,vec2(0.097,0.1657))));
      vMapUv.x+=specimen*${pine?"0.1875":"0.3125"};`)
    .replace("#include <begin_vertex>",`#include <begin_vertex>
      // Apply the same warp to all six slices and their shadow caster.
      // Keep the root fixed. Vary the taper and tilt of the outer crown.
      vec2 trait=fract(site*vec2(0.237,0.317)+site.yx*0.053)-0.5;
      float height=max(0.0,position.y);
      float outer=dot(position.xz,position.xz);
      transformed.xz*=1.0+trait.x*(height-0.42)*${pine?"0.43":"0.72"};
      transformed.y+=height*dot(position.xz,trait)*${pine?"0.18":"0.35"};
      vCrown=vec3(position.xz+trait*3.0,height+0.42*outer);
      float phase=dot(site,vec2(0.097,0.082))+groveTime*1.46;
      float drift=sin(phase)+0.32*sin(phase*2.7+height*2.5);
      vec3 wind=vec3(0.86,0.0,0.51);
      vec2 local=vec2(dot(normalize(instanceMatrix[0].xyz),wind),
                      dot(normalize(instanceMatrix[2].xyz),wind));
      transformed.xz+=local*0.012*drift*height*height;`);
  shader.fragmentShader="varying vec3 vCrown;\n"+shader.fragmentShader
    .replace("#include <color_fragment>",`#include <color_fragment>
      // Shade pockets between boughs. Sunlit tips are warmer and less
      // occluded than the lower canopy. Keep the bark neutral.
      float foliage=smoothstep(0.0,0.024,diffuseColor.g-diffuseColor.r);
      float branch=sin(dot(vCrown,vec3(22.0,9.0,33.0)))*
                   sin(dot(vCrown,vec3(11.0,-25.0,17.0)));
      float exposure=smoothstep(0.26,1.04,vCrown.z+branch*0.21);
      diffuseColor.rgb*=mix(vec3(0.72),mix(vec3(0.51,0.60,0.73),
        vec3(1.29,1.15,0.92),exposure),foliage);`)
    .replace("#include <normal_fragment_begin>",`
      float faceDirection=1.0;
      vec3 normal=normalize(vNormal);
      vec3 nonPerturbedNormal=normal;`)
    .replace("#include <lights_fragment_end>",`#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS>0
        vec3 d=directionalLights[0].direction;
        float forward=max(0.0,-dot(normalize(vViewPosition),d));
        float green=foliage*(0.31+0.88*exposure);
        reflectedLight.indirectDiffuse+=diffuseColor.rgb*directionalLights[0].color
          *forward*forward*green*vec3(0.21,0.185,0.055);
      #endif
      reflectedLight.indirectSpecular*=0.33;
      reflectedLight.directSpecular*=0.31;`);
}

export function layeredTrees(time, configureMaterial) {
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
    configureMaterial(mat);
    mat.customProgramCacheKey=depth.customProgramCacheKey=()=>"layers-"+Number(pine);
    mat.addEventListener("dispose",()=>depth.dispose());
    return {geometry,reflected,mat,depth};
  });
  return (source,kind)=>{
    const {geometry,reflected,mat,depth}=kinds[kind];
    const batch=new THREE.InstancedMesh(geometry,mat,source.count);
    batch.renderOrder=-1;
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
