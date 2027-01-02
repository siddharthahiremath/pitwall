// One material for the entire city. Coordinates on the facade are in metres,
// with the origin offset independently on each building.
export function facadeMaterial(std, night, mobile) {
  const material=std({vertexColors:true,roughness:0.78,metalness:0.04});
  material.customProgramCacheKey=()=>mobile ? "city-facade-low" : "city-facade";
  material.onBeforeCompile=shader=>{
    shader.uniforms.uNight=night;
    shader.vertexShader=shader.vertexShader
      .replace("#include <common>", `#include <common>
        attribute vec4 sty;
        attribute vec2 fuv;
        varying vec4 vSty;
        varying vec2 vF;`)
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvSty=sty; vF=fuv;");
    shader.fragmentShader=shader.fragmentShader
      .replace("#include <normal_pars_fragment>", `#include <normal_pars_fragment>
        ${mobile ? "#define CITY_LOW" : ""}
        ${facadeGLSL}`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        vec3 roomLight;
        float glazing=facade(diffuseColor.rgb,roomLight);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor=mix(roughnessFactor,0.16,glazing);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor=mix(metalnessFactor,0.46,glazing);`)
      .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>
        totalEmissiveRadiance+=roomLight;`);
  };
  return material;
}

const facadeGLSL=`
  varying vec4 vSty;
  varying vec2 vF;
  uniform float uNight;

  float cityH(vec2 p) {
    p=fract(p*vec2(123.34,456.21));
    p+=dot(p,p+45.32);
    return fract(p.x*p.y);
  }

  // Integral of a periodic rectangular pulse, for subpixel panes and mullions.
  vec2 panes(vec2 p,vec2 size) {
    return floor(p)*size+clamp(fract(p)-(1.0-size)*0.5,vec2(0.0),size);
  }

  // A short reflection ray against the roof heights in the circuit light field.
  // Fade the footprint of each tap to avoid sharp edges in the tinted glass.
  vec3 cityReflection(vec3 eye,vec3 wall) {
    vec3 ray=reflect(-normalize(eye),wall);
    float sky=smoothstep(-0.14,0.08,ray.y);
    float cloud=0.0, streak=0.0;
    #if defined(PITWALL_WORK_LINE) && !defined(CITY_LOW)
      vec3 origin=cameraPosition-eye+wall*2.5;
      vec2 uvCloud=ray.xz/(max(0.0,ray.y)+0.105)+origin.xz/640.0;
      cloud=smoothstep(0.36,0.77,skyNoise(uvCloud*1.65)+cloudPlane.w*0.32);
      for (int i=1;i<=5;i++) {
        float t=float(i)*37.0;
        vec3 p=origin+ray*t;
        vec2 uv=(p.xz-fieldSpace.xy)*fieldSpace.zw;
        vec2 edge=min(uv,1.0-uv);
        float inside=smoothstep(0.0,0.02,min(edge.x,edge.y));
        float roof=texture2D(fieldMap,uv).a*255.0;
        float blocked=inside*(1.0-smoothstep(-4.0,3.0,p.y-roof));
        float level=p.y/3.9;
        float row=cityH(vec2(floor(level),floor(dot(p.xz,vec2(0.074,0.056)))));
        streak+=sky*blocked*row*row*(0.55+0.45*cos(6.2832*level));
        sky*=1.0-blocked;
      }
    #endif
    vec3 horizon=mix(vec3(1.0,1.16,1.34),vec3(0.12,0.30,0.57),smoothstep(0.0,0.64,ray.y));
    vec3 daylight=mix(vec3(0.068,0.088,0.115),mix(horizon,vec3(0.94),0.72*cloud),sky);
    vec3 night=mix(vec3(0.01,0.018,0.04),vec3(0.18,0.11,0.076),exp(-7.0*abs(ray.y)));
    return mix(daylight,night+streak*vec3(0.92,0.54,0.26),uNight);
  }

  float facade(inout vec3 body,out vec3 light) {
    // Styles match city.js. Round before hashing so a one-ulp interpolation
    // error cannot change the lighting halfway across a room.
    int kind=int(vSty.w+0.5);
    bool hotel=kind==1 || kind==2, garage=kind==3, shop=kind==6;
    vec2 g=vF/vSty.xy, id=floor(g), uv=fract(g);
    vec2 fw=max(fwidth(g),vec2(0.0001));
    vec2 fade=smoothstep(vec2(0.17),vec2(0.63),fw);
    float farMix=max(fade.x,fade.y);
    vec2 size=kind==1 ? vec2(0.88,0.81) : kind==2 ? vec2(0.58,0.67)
      : garage ? vec2(0.98,0.74) : shop ? vec2(0.94,0.92)
      : kind==5 ? vec2(0.96,0.69) : vec2(0.93,0.86);
    vec2 coverage=(panes(g+fw*0.5,size)-panes(g-fw*0.5,size))/fw;
    // Retain the gaps between floors while the pixel footprint still
    // resolves them, even if the horizontal mullions have disappeared.
    coverage=mix(clamp(coverage,0.0,1.0),size,smoothstep(vec2(0.56),vec2(1.0),fw));
    float glass=coverage.x*coverage.y;
    vec3 eye=vViewPosition*mat3(viewMatrix);
    vec3 wall=normalize(vNormal*mat3(viewMatrix));
    float facing=clamp(dot(normalize(eye),wall),0.0,1.0);

    // Group office lights by tenant and shops by storefront. Hotel rooms
    // have their own switches. Keep broad lit runs after individual rooms
    // become smaller than a pixel, then approach the floor average.
    float run=hotel ? 1.0 : shop ? 4.0 : 2.0+floor(6.0*cityH(vec2(id.y,vSty.x)));
    vec2 suite=vec2(floor(id.x/run),id.y);
    float lamp=cityH(suite+11.1), blind=cityH(id+7.3), panel=cityH(id+0.24);
    float on=step(1.0-vSty.z,lamp);
    float circuit=cityH(vec2(id.y,vSty.x));
    float wing=cityH(vec2(floor(g.x/2.0),id.y)+3.3);
    float bank=clamp(vSty.z+0.43*(circuit-0.5)+1.14*(wing-0.5)*(1.0-smoothstep(0.55,1.6,fw.x)),0.0,1.0);
    float floors=smoothstep(0.35,1.0,fw.y);
    on=mix(mix(on,bank,farMix),vSty.z,floors);
    float cool=cityH(suite*1.37+5.0);
    vec3 warm=vec3(1.0,0.55,0.23), white=vec3(0.68,0.84,1.0);
    vec3 tint=mix(warm,white,smoothstep(hotel || shop ? 0.74 : 0.29,0.98,cool));
    tint=mix(tint,mix(warm,white,hotel ? 0.16 : 0.48),farMix);

    // A recessed reveal, lowered blinds and a brighter ceiling behind the
    // glass. The visible part of the room shifts with the viewing angle.
    vec2 room=(uv-0.5)/size+0.5;
    vec2 view=vec2(dot(eye.xz,vec2(wall.z,-wall.x)),eye.y)/max(length(eye),0.01);
    vec2 back=room-0.26*view;
    float shade=smoothstep(0.0,0.16,min(back.x,1.0-back.x));
    float curtain=1.0-smoothstep(0.46+0.58*blind,0.51+0.58*blind,room.y);
    float interior=(0.16+0.84*shade)*(0.18+0.82*curtain)*(0.24+0.86*room.y);
    float strip=1.0-smoothstep(0.025,0.095,abs(back.y-0.81));
    interior+=strip*shade*curtain*(shop ? 1.7 : 0.73);
    // Vary brightness across floors as well as within individual rooms.
    float desk=(1.0-smoothstep(0.24,0.31,back.y))*smoothstep(0.1,0.18,back.x)
              *(1.0-smoothstep(0.55,0.63,back.x));
    interior*=(0.25+1.35*panel)*(0.38+0.97*circuit)*(1.0-0.77*desk);
    if (garage) {
      float tube=strip*(1.0-smoothstep(0.08,0.18,abs(back.x-0.5)));
      interior=0.014+0.11*shade*room.y+1.5*tube;
      tint=vec3(0.85,0.87,0.86);
    }
    interior=mix(interior,garage ? 0.09 : 0.265,farMix);
    // A distant lit office still subtends several pixels on a long lens.
    // Let it show through the haze as readily as a nearby shop window.
    interior*=1.0+uNight*1.2*smoothstep(450.0,1450.0,length(eye));
    light=tint*glass*on*interior*mix(shop ? 0.22 : 0.028,shop ? 1.4 : 1.55,uNight);

    vec3 tintGlass=kind==4 ? vec3(1.0,0.73,0.45) : vec3(0.44,0.73,0.94);
    float reflectance=0.14+0.40*pow(1.0-facing,3.0);
    float variation=1.0+(panel-0.5)*0.34*(1.0-farMix);
    vec3 pane=tintGlass*(0.052+0.075*shade*blind*(1.0-farMix));
    vec3 frame=hotel || garage ? body*0.69 : mix(body,tintGlass,0.42)*0.36;
    if (garage) pane=vec3(0.025);
    else {
      vec3 reflected=cityReflection(eye,wall);
      light+=glass*mix(tintGlass,vec3(1.0),0.36)*reflected*reflectance*variation*mix(2.15,0.59,uNight);
    }
    // Shade below the lintel and leave a fine sill highlight.
    frame*=mix(0.70+0.4*smoothstep(0.0,0.08,uv.y),1.0,fade.y);
    body=mix(frame,pane*variation,glass)*mix(1.0,0.26,uNight);
    return garage ? 0.0 : glass;
  }
`;

// The top of a podium is a working roof. Fade membrane seams with distance
// and use the four adjacent heights to shade its junction with the tower.
export function weatherBuilding(material,mobile) {
  material.customProgramCacheKey=()=>mobile ? "city-masonry-low" : "city-masonry";
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
      #ifdef PITWALL_WORK_LINE
      vec3 cityPoint=cameraPosition-vViewPosition*mat3(viewMatrix);
      vec3 cityNormal=vNormal*mat3(viewMatrix);
      if (cityNormal.y>0.9) {
        vec2 roofPos=cityPoint.xz;
        vec2 tile=roofPos/vec2(2.2,5.3);
        vec2 join=abs(fract(tile)-0.5);
        vec2 pixel=max(fwidth(tile),vec2(0.002));
        vec2 seams=(1.0-smoothstep(vec2(0.0),pixel,join))*min(vec2(1.0),0.025/pixel);
        float grain=skyNoise(roofPos*1.63)*0.16+skyNoise(roofPos*0.155)*0.31;
        float slab=skyHash(floor(tile));
        diffuseColor.rgb*=0.62+grain+0.15*slab-0.28*max(seams.x,seams.y);
        ${mobile ? "" : `
        vec2 baseUV=(roofPos-fieldSpace.xy)*fieldSpace.zw;
        vec2 stepUV=fieldSpace.zw*4.5;
        vec4 roofs=255.0*vec4(texture2D(fieldMap,baseUV+vec2(stepUV.x,0.0)).a,
          texture2D(fieldMap,baseUV-vec2(stepUV.x,0.0)).a,
          texture2D(fieldMap,baseUV+vec2(0.0,stepUV.y)).a,
          texture2D(fieldMap,baseUV-vec2(0.0,stepUV.y)).a);
        vec4 rise=smoothstep(vec4(3.0),vec4(64.0),roofs-cityPoint.y);
        diffuseColor.rgb*=max(0.37,1.0-0.36*dot(rise,vec4(1.0)));`}
      } else {
        float grime=skyNoise(cityPoint.xz*2.5+cityPoint.y*0.04);
        diffuseColor.rgb*=(0.72+0.24*grime)*mix(0.46,1.0,smoothstep(0.0,1.35,cityPoint.y));
      }
      #endif`);
  };
}
