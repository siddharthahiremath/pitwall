// Coalesce materials sharing a rigid pivot. The uploaded bodywork, rubber,
// brake discs, visor, moving aero and driver keep their separate shaders.
// Hardware holds the finish per vertex, so a steering linkage now needs
// one submission instead of separate steel, carbon, hub and accent draws.
import * as THREE from "three";

const caches=[new WeakMap(),new WeakMap()];
function surface(part,flat,hub) {
  if(part.hub)return [0,hub.roughness,hub.metalness,hub.color];
  if(part.name.startsWith("HLM_"))return null;
  if(part.bucket)return [0,part.src.roughness,part.src.metalness];
  const wing=flat && part.name.startsWith("LIVW_");
  const name=wing ? part.name.slice(5) : part.name;
  if(name==="F1_Accent")return [wing?5:1,0.53,0.04];
  if(name==="F1_Paint")return [wing?6:2,0.53,0.04];
  if(wing && name==="F1_Carbon")return [4,0.53,0.04,part.src.color];
  if(flat && name==="F1_TyreStripe")return [3,0.60,0];
  return null;
}

export function rigidParts(parts,flat,hub) {
  const cache=caches[flat?1:0];
  if(cache.has(parts))return cache.get(parts);
  const keep=[],batch=[];
  let vertices=0,faces=0,baked=false;
  for(const part of parts) {
    const desc=surface(part,flat,hub);
    if(!desc) { keep.push(part); continue; }
    const {index,attributes}=part.geo;
    vertices+=attributes.position.count;
    faces+=index?.count ?? attributes.position.count;
    baked ||= !!attributes.skyAccess;
    batch.push({desc,index,attributes});
  }
  if(batch.length<2) {
    cache.set(parts,parts);
    return parts;
  }
  const xyz=new Float32Array(vertices*3),normals=new Float32Array(vertices*3);
  const colour=new Float32Array(vertices*3),finish=new Float32Array(vertices*3);
  const indices=vertices<=65535 ? new Uint16Array(faces) : new Uint32Array(faces);
  const access=baked ? new Uint8Array(vertices) : null;
  let start=0,offset=0;
  for(const {desc,index,attributes} of batch) {
    const [kind,roughness,metalness,base]=desc;
    const {position,normal,color,skyAccess}=attributes;
    for(let i=0;i<position.count;i++) {
      const j=3*(start+i);
      xyz[j]=position.getX(i);
      xyz[j+1]=position.getY(i);
      xyz[j+2]=position.getZ(i);
      normals[j]=normal.getX(i);
      normals[j+1]=normal.getY(i);
      normals[j+2]=normal.getZ(i);
      colour[j]=base?.r ?? color?.getX(i) ?? 1;
      colour[j+1]=base?.g ?? color?.getY(i) ?? 1;
      colour[j+2]=base?.b ?? color?.getZ(i) ?? 1;
      finish[j]=kind;
      finish[j+1]=roughness;
      finish[j+2]=metalness;
      if(access)access[start+i]=Math.round(255*(skyAccess?.getX(i) ?? 1));
    }
    const n=index?.count ?? position.count;
    for(let i=0;i<n;i++)indices[offset++]=start+(index ? index.getX(i):i);
    start+=position.count;
  }
  const geo=new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(indices,1));
  geo.setAttribute("position",new THREE.BufferAttribute(xyz,3));
  geo.setAttribute("normal",new THREE.BufferAttribute(normals,3));
  geo.setAttribute("color",new THREE.BufferAttribute(colour,3));
  geo.setAttribute("finish",new THREE.BufferAttribute(finish,3));
  if(access)geo.setAttribute("skyAccess",new THREE.BufferAttribute(access,1,true));
  geo.computeBoundingSphere();
  keep.push({name:"Rig fittings",geo,packed:true});
  cache.set(parts,keep);
  return keep;
}

export function fittingMaterial(mats,projection,point) {
  const mat=new THREE.MeshStandardMaterial({vertexColors:true,roughness:0.6});
  mat.name="Rig fittings";
  const projected=!!(mats.liv && projection);
  mat.customProgramCacheKey=()=>"rig-fitting-"+Number(projected);
  mat.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{
      trimTone:{value:mats.accent.color},bodyTone:{value:mats.paint.color},stripeTone:{value:mats.stripe.color},
    });
    if(projected)shader.uniforms.livMap={value:mats.liv};
    shader.vertexShader=`
      attribute vec3 finish;
      uniform vec3 trimTone,bodyTone,stripeTone;
      varying vec3 finishData;
      ${projected ? "varying vec3 vLivP; varying vec3 vLivN;" : ""}
    `+shader.vertexShader.replace("#include <color_vertex>",`#include <color_vertex>
      finishData=finish;
      float tone=mod(finish.x,4.0);
      if(tone==1.0)vColor.rgb=trimTone;
      if(tone==2.0)vColor.rgb=bodyTone;
      if(tone==3.0)vColor.rgb=stripeTone;
      ${projected ? "vLivP="+point+"; vLivN=normal;" : ""}`);
    shader.fragmentShader="varying vec3 finishData;\n"+(projected ? projection : "")+shader.fragmentShader
      .replace("#include <color_fragment>",`#include <color_fragment>
        ${projected ? `if(finishData.x>3.5) {
          vec4 printColour=livSample(vLivP,vLivN);
          diffuseColor.rgb=diffuseColor.rgb*(1.0-printColour.a)+printColour.rgb;
        }` : ""}`)
      .replace("#include <roughnessmap_fragment>","float roughnessFactor=finishData.y;")
      .replace("#include <metalnessmap_fragment>","float metalnessFactor=finishData.z;")
      .replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
        if(abs(finishData.x-3.0)<0.1)totalEmissiveRadiance+=vec3(0.06);`);
  };
  return mat;
}
