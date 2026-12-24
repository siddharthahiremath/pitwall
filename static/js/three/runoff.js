import * as THREE from "three";
import { planRunoff, runoffEdge } from "../runoff.js";
import { surfaceMaps, weathering } from "./surfaces.js";

// One indexed draw per surface, with matching vertices along the shared
// boundary. Skip collapsed segments so gravel contact uses the exact traps.
export function runoffGeometry(track) {
  const { sides, palette } = planRunoff(track);
  const { s, length, half_width: hw } = track;
  const asphalt = [], stones = [];
  for (const side of sides) {
    const seam = runoffEdge(track, side, side.paved);
    asphalt.push({ side, inner: side.edge, outer: seam });
    stones.push({ side, inner: seam, outer: runoffEdge(track, side, side.width) });
  }
  function build(bands, gravel) {
    if (gravel && sides.every(side => side.width.every((w,i) => w === side.paved[i]))) return null;
    const pos = [], uv = [], apron = [], idx = [];
    for (const { side, inner, outer } of bands) {
      const { sign, paved, width, paint } = side;
      for (let i=0; i<=s.length; i++) {
        const j = i%s.length, next = (j+1)%s.length;
        const a = gravel ? paved[j] : 0, b = gravel ? width[j] : paved[j];
        const k = pos.length/3, station = i === s.length ? length : s[j];
        for (const [point,d] of [[inner[j],a],[outer[j],b]]) {
          const [x,y] = point;
          pos.push(x,0.006,-y);
          if (gravel) uv.push(station/6,(hw+d)/6);
          else {
            uv.push(x/3.2,y/3.2);
            apron.push(station,d,b,paint[j]);
          }
        }
        if (i === s.length) continue;
        if (b>a) sign>0 ? idx.push(k,k+2,k+1) : idx.push(k,k+1,k+2);
        if (gravel ? width[next]>paved[next] : paved[next]>0)
          sign>0 ? idx.push(k+1,k+2,k+3) : idx.push(k+1,k+3,k+2);
      }
    }
    if (!idx.length) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position",new THREE.Float32BufferAttribute(pos,3));
    geometry.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
    if (!gravel) geometry.setAttribute("apron",new THREE.Float32BufferAttribute(apron,4));
    geometry.setIndex(idx);
    geometry.computeVertexNormals();
    return geometry;
  }
  return { paved: build(asphalt,false), gravel: build(stones,true), palette, edges: stones.map(band=>band.outer) };
}

export function apronMaterial(palette, kerb) {
  const { map, normal } = surfaceMaps("lane");
  const mat = new THREE.MeshStandardMaterial({ map, normalMap:normal, roughness:0.9 });
  mat.normalScale.setScalar(0.52);
  mat.onBeforeCompile = sh => {
    sh.uniforms.apronColor = { value:new THREE.Color(palette[0]) };
    sh.uniforms.apronShade = { value:new THREE.Color(palette[1]) };
    sh.uniforms.kerbWidth = { value:kerb };
    sh.uniforms.finishScan = weathering();
    sh.vertexShader = "attribute vec4 apron; varying vec4 vApron;\n"+sh.vertexShader
      .replace("#include <begin_vertex>", "#include <begin_vertex>\n vApron=apron;");
    sh.fragmentShader = `
      varying vec4 vApron;
      uniform vec3 apronColor, apronShade;
      uniform float kerbWidth;
      uniform sampler2D finishScan;
    `+sh.fragmentShader.replace("#include <map_fragment>", `#include <map_fragment>
      float s = vApron.x, d = vApron.y, width = vApron.z;
      float outer = width-d;
      float aa = clamp(fwidth(d)*0.55,0.008,0.19);
      vec3 wear = texture2D(finishScan,vMapUv*0.47).rgb;
      vec3 tarmac = diffuseColor.rgb*(1.13+0.52*wear.b);
      // Rolled paving seams, rubber sweeps and a concrete drainage channel.
      float seam = abs(fract((d+0.04*wear.g)/3.8)-0.5)*3.8;
      tarmac *= 1.0-0.28*(1.0-smoothstep(0.0,0.043+aa,seam));
      float tyre = abs(abs(d-4.7+1.3*sin(0.079*s)+0.08*wear.r)-0.88);
      tarmac *= 1.0-0.48*smoothstep(0.44,0.87,wear.g)*(1.0-smoothstep(0.04,0.21,tyre));
      float drain = smoothstep(4.0,6.0,width)*(1.0-smoothstep(0.36-aa,0.36+aa,outer));
      float slot = 1.0-smoothstep(0.028,0.055+aa,abs(outer-0.18));
      tarmac = mix(tarmac,vec3(0.18-0.155*slot)*(0.68+0.54*wear.r),drain);
      // Painted shoulder behind the kerb. Only broad escape areas get the
      // contrasting diagonal hatch at the wall. Leave a clear asphalt lane.
      float shoulder = 1.0-smoothstep(kerbWidth+1.66-aa,kerbWidth+1.66+aa,d);
      float line = 1.0-smoothstep(0.058-aa,0.058+aa,abs(d-kerbWidth-1.41));
      float band = smoothstep(7.0,9.5,width)*smoothstep(0.46-aa,0.46+aa,outer)
                 *(1.0-smoothstep(3.75-aa,3.75+aa,outer));
      float u = (s-outer*1.32)/7.5;
      float blur = min(0.2,fwidth(u));
      float hatch = smoothstep(0.26-blur,0.26+blur,abs(fract(u)-0.5));
      vec3 pigment = mix(apronColor,apronShade,band*hatch);
      pigment = mix(pigment,vec3(0.72,0.72,0.66),line);
      float coat = smoothstep(0.2,0.82,vApron.w)*max(shoulder,band);
      coat *= 1.0-0.64*smoothstep(0.64,0.94,wear.g);
      diffuseColor.rgb = mix(tarmac,diffuse*pigment*(0.67+0.51*wear.b),coat);
    `).replace("#include <normal_fragment_maps>", `
      // The packed blue channel is roughness, not the normal's Z component.
      vec3 stone = texture2D(normalMap,vNormalMapUv).rgb;
      vec2 slope = (stone.rg*2.0-1.0)*normalScale;
      normal = normalize(mat3(viewMatrix)*vec3(slope.x,1.0,-slope.y));
      roughnessFactor += (stone.b-0.5)*0.18;
    `);
  };
  return mat;
}
