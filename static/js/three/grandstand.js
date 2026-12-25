// The floor and roof are circuit-specific. Gangways and draped supporter
// flags use the same row coordinates as the actual seats (+Z trackside).
import * as THREE from "three";

const ERA_STAIRS={
  modern:{ step:0x65676a, nosing:0xc8b58c, post:0x9ba0a5, rail:0xc4c8c4 },
  heritage:{ step:0x777268, nosing:0xbda878, post:0x57615d, rail:0x9ca19b },
  industrial:{ step:0x50545a, nosing:0xc7ae64, post:0x444c54, rail:0xb0b7bc },
};

function makeFabric(time) {
  const cloth=new THREE.MeshStandardMaterial({roughness:0.96,side:THREE.DoubleSide});
  cloth.customProgramCacheKey=()=>"grandstand-flag-v2";
  cloth.onBeforeCompile=sh=>{
    sh.uniforms.terraceTime=time;
    sh.vertexShader=`uniform float terraceTime;
      varying vec3 flag;
      varying float foldAO;
      `+sh.vertexShader.replace("#include <beginnormal_vertex>",`
        #include <beginnormal_vertex>
        float seed=fract(dot(instanceMatrix[3].xz,vec2(0.478,0.146)));
        flag=vec3(uv,seed);
        float x=uv.x, drop=1.0-uv.y;
        float phase=seed*55.0+terraceTime*2.6;
        float a=x*23.0+drop*2.0+seed*11.0;
        float b=x*49.0+3.0*drop+sin(phase+x*5.0)*drop;
        float c=x*8.0+drop+phase;
        float fold=0.037*sin(a)+0.016*sin(b)+0.076*drop*sin(c);
        float slope=0.85*cos(a)+0.78*cos(b)+0.61*drop*cos(c);
        foldAO=0.90+0.10*sin(a)+0.05*drop*sin(c);
        objectNormal=normalize(vec3(-slope*(0.33+0.67*drop),0.12,1.0));
      `).replace("#include <begin_vertex>",`
        #include <begin_vertex>
        // The two clips at the top corners stay fixed on the handrail.
        transformed.y-=0.078*sin(x*3.14159)+0.012*drop*sin(b);
        transformed.z+=0.038+0.13*drop+fold*(0.33+0.67*drop);
        transformed.x+=drop*0.014*sin(phase+x);
      `);
    sh.fragmentShader="varying vec3 flag;\nvarying float foldAO;\n"+sh.fragmentShader.replace("#include <color_fragment>",`
      #include <color_fragment>
      // Natural dyed-cloth tones rather than saturated primaries.
      vec3 white=vec3(0.71,0.69,0.645), navy=vec3(0.022,0.044,0.142);
      vec3 green=vec3(0.034,0.205,0.082), red=vec3(0.51,0.038,0.044);
      vec3 ochre=vec3(0.76,0.47,0.052), charcoal=vec3(0.028,0.030,0.034);
      float design=floor(9.0*flag.z);
      vec2 q=flag.xy;
      vec3 ink=diffuseColor.rgb;
      if(design<2.0) ink=q.x<0.333 ? (design<1.0?green:navy) : q.x<0.667 ? white : red;
      else if(design<3.0) ink=q.y<0.333 ? navy : q.y<0.667 ? white : red;
      else if(design<4.0) ink=q.y<0.333 ? ochre : q.y<0.667 ? red : charcoal;
      else if(design<5.0) ink=mix(white,charcoal,mod(floor(q.x*10.0)+floor(q.y*5.0),2.0));
      else if(design<6.0) ink=length((q-0.5)*vec2(1.89,1.0))<0.26 ? red : white;
      else if(design<7.0) {
        float stripe=abs(abs(q.x+0.16*q.y-0.58)-0.109);
        if(stripe<0.029 || abs(q.y-0.5)>0.41) ink=white;
      } else if(design<8.0) {
        if(abs(q.y-0.5)<0.14) ink=white;
      } else {
        // Horizontal circuit / fan-club banner with twin border piping.
        if(abs(q.y-0.5)>0.36) ink=white;
        else if(abs(q.y-0.5)>0.31) ink=charcoal;
      }
      // Subtle sun-fade and woven cloth attenuation along creases and hem.
      float sunFade=0.06+0.10*fract(flag.z*19.3);
      ink=mix(ink,vec3(dot(ink,vec3(0.3,0.59,0.11)))*0.95+0.08,sunFade);
      float seam=step(0.479,max(abs(q.x-0.5),abs(q.y-0.5)));
      diffuseColor.rgb=ink*(1.0-0.28*seam)*foldAO;
    `);
  };
  return cloth;
}

export function grandstandDetails(scene,time) {
  const rails=new THREE.MeshStandardMaterial({roughness:0.79,metalness:0.12});
  const cloth=makeFabric(time);
  const box=new THREE.BoxGeometry(), flag=new THREE.PlaneGeometry(1,1,30,8);
  const colour=new THREE.Color();
  function place(geometry,material,instances) {
    if(!instances.length) return;
    const mesh=new THREE.InstancedMesh(geometry,material,instances.length);
    mesh.userData.followGrade=true;
    mesh.receiveShadow=true;
    instances.forEach(([matrix,c],i)=>{
      mesh.setMatrixAt(i,matrix);
      mesh.setColorAt(i,colour.setHex(c));
    });
    scene.add(mesh);
  }
  return function dress(matrix,layout,aisle,team) {
    const {rows,columns,run,rise,base,front,railZ,era,flagRate}=layout;
    const steps=[], flags=[];
    const main=columns>80;
    const edge=main ? 0.535 : Math.min(0.71, run*0.61);
    const zRail=railZ ?? (main ? 0.93 : front+0.84);
    const palette=ERA_STAIRS[era] ?? ERA_STAIRS.modern;
    const subdivisions=Math.max(2,Math.round(rise/0.17));
    const stepDepth=run/subdivisions;
    function part(c,x,y,z,w,h,d,angle=0) {
      const m=new THREE.Matrix4().makeRotationX(angle).scale(new THREE.Vector3(w,h,d))
        .setPosition(x,y,z).premultiply(matrix);
      steps.push([m,c]);
    }
    const maxCol=columns/2-2.2;
    for(let col=-aisle;col<=aisle;col+=aisle) {
      if(Math.abs(col)>maxCol) continue;
      const x=col*0.65;
      for(let r=0;r<rows;r++) {
        const floor=base+rise*r, lip=front-run*r+edge;
        if(!main && r%2===0) part(palette.post,x,floor+0.51,lip-0.17,0.055,1.02,0.055);
        if(r===rows-1) break;
        for(let i=1;i<subdivisions;i++) {
          const h=rise*i/subdivisions, z=lip-stepDepth*i;
          part(palette.step,x,floor+h/2,z-stepDepth*0.5,1.23,h,stepDepth);
          part(palette.nosing,x,floor+h-0.012,z+0.002,1.23,0.034,0.025);
        }
      }
      if(!main) {
        const distance=rows-1;
        part(palette.rail,x,base+rise*distance/2+1,front-run*distance/2+edge-0.17,
          0.062,0.064,distance*Math.hypot(run,rise)+0.56,Math.atan2(rise,run));
      }
    }
    // Keep clear of the aisles. Hash the world position so decorations
    // never alter the crowd or scenery generator's random sequence.
    const seed=matrix.elements[12]+2.49*matrix.elements[14];
    const threshold=1-(flagRate ?? 0.35);
    for(let i=0;i<columns-4;i+=6) {
      const col=i+2-columns/2;
      const t=Math.abs(Math.sin(i*7.811+seed));
      if (t<threshold || Math.abs(col-aisle*Math.round(col/aisle))<3.6) continue;
      const h=0.82+0.33*t, w=1.87+1.14*Math.abs(Math.cos(i*21.82+seed));
      const m=new THREE.Matrix4().makeScale(w,h,1).setPosition(col*0.65,base+1.14-h/2,zRail+0.035)
        .premultiply(matrix);
      flags.push([m,team]);
    }
    place(box,rails,steps);
    place(flag,cloth,flags);
  };
}
