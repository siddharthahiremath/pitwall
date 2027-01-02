import * as THREE from "three";

// The crown uses folded, curved strips. One alpha-tested leaf texture
// separates their leaflets, including in silhouettes against the sky.
export function palmLeaves() {
  const canvas=document.createElement("canvas");
  canvas.width=256;
  canvas.height=512;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#fff";
  ctx.fillRect(123,0,10,512);
  ctx.fillRect(0,480,256,32); // opaque sample for the trunk
  for (const side of [-1,1]) for (let i=0;i<65;i++) {
    const y=485-i*7.25+side*1.6;
    const x=128+side*(102+24*Math.sin(i*25.8+side));
    const dy=Math.min(y,46+34*Math.cos(i*1.16+side));
    const v=193+Math.floor(59*Math.sin(81.5*i+side));
    ctx.fillStyle="rgb("+v+","+Math.min(255,v+8)+","+Math.floor(v*0.86)+")";
    ctx.beginPath();
    ctx.moveTo(128,y);
    ctx.quadraticCurveTo(128+side*69,y-21,x,y-dy);
    ctx.quadraticCurveTo(128+side*72,y-36,128,y-10);
    ctx.fill();
  }
  const map=new THREE.CanvasTexture(canvas);
  map.colorSpace=THREE.SRGBColorSpace;
  map.anisotropy=4;
  return map;
}

export function datePalm(height, mobile) {
  const p=[],colour=[],uv=[],flex=[];
  const green=[0.125,0.208,0.061],dry=[0.19,0.123,0.054];
  function vertex(x,y,z,c,t=0,u=0.5) {
    p.push(x*height,y*height,z*height);
    colour.push(...c);
    flex.push(t);
    uv.push(u,t*0.97+0.015);
  }
  const lean=t=>0.052*t*t;
  for(let j=0;j<8;j++) for(let k=0;k<7;k++) {
    const c=j%2 ? [0.19,0.14,0.09] : [0.125,0.092,0.06];
    function trunk(i,s) {
      const t=(j+i)/8, a=(k+s)*2*Math.PI/7;
      const r=0.016+0.008*(1-t)**5+0.008*t**7;
      vertex(lean(t)+r*Math.cos(a),t,r*Math.sin(a),c);
    }
    trunk(0,0); trunk(1,0); trunk(1,1);
    trunk(0,0); trunk(1,1); trunk(0,1);
  }
  const fronds=mobile ? 16 : 24, segments=mobile ? 3 : 5;
  for(let i=0;i<fronds;i++) {
    const angle=i*2.39996, dx=Math.cos(angle), dz=Math.sin(angle);
    const level=i/(fronds-1), lift=1.22-1.75*level;
    const length=0.30+0.075*Math.sin(i*13.2)-0.14*level**5;
    const c=level>0.9 ? dry : green;
    function blade(j,side) {
      const t=j/segments, w=0.061*Math.sin(0.09+3*t)**0.52;
      const d=length*t*Math.cos(lift)+0.045*t*t;
      const y=1+length*t*(Math.sin(lift)-0.63*t)-0.04*level-0.48*w*Math.abs(side);
      const exposure=(0.52+0.65*t+0.23*Math.cos(i*5))*(1-0.34*level);
      vertex(lean(1)+dx*d-dz*w*side,y,dz*d+dx*w*side,c.map(v=>v*exposure),t,0.5+side*0.5);
    }
    for(let j=0;j<segments;j++) for(const s of [-1,1]) {
      blade(j,0); blade(j,s); blade(j+1,s);
      blade(j,0); blade(j+1,s); blade(j+1,0);
    }
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute("position",new THREE.Float32BufferAttribute(p,3));
  geo.setAttribute("color",new THREE.Float32BufferAttribute(colour,3));
  geo.setAttribute("uv",new THREE.Float32BufferAttribute(uv,2));
  geo.setAttribute("fl",new THREE.Float32BufferAttribute(flex,1));
  geo.computeVertexNormals();
  return geo;
}
