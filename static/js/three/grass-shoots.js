// The closest grass is a tuft of separate leaves. Precompute their arcs and
// twists once. All patches share this small mesh, with a different rotation,
// height, colour, lean and wind response at each root.
import * as THREE from "three";

export function grassShoots(random) {
  const vertices=[], leaves=[], indices=[];
  for(let j=0;j<16;j++) {
    const angle=j*2.39996+random()*0.54;
    const dx=Math.cos(angle), dz=Math.sin(angle);
    const offset=0.008+random()*0.043;
    const length=0.095+random()*0.125;
    const width=0.0037+random()*0.0046;
    const roll=(random()-0.5)*2.4;
    const bend=0.23+random()*1.57;
    const lean=0.07+random()*0.24;
    const age=random();
    let reach=offset, y=0;
    // Integrate the tangent along the centre rib. Older outside leaves
    // turn back down near the tip without stretching the blade.
    for(let k=0;k<=5;k++) {
      const t=k/5, pitch=lean+bend*t;
      if(k) {
        reach+=Math.sin(pitch-0.1*bend)*length/5;
        y+=Math.cos(pitch-0.1*bend)*length/5;
      }
      const twist=roll*t*t;
      const w=width*(1-0.37*t-0.63*t**4)*0.5;
      const acrossX=-dz*Math.cos(twist)+dx*Math.cos(pitch)*Math.sin(twist);
      const acrossZ=dx*Math.cos(twist)+dz*Math.cos(pitch)*Math.sin(twist);
      const acrossY=-Math.sin(pitch)*Math.sin(twist);
      const i=vertices.length/3;
      for(const side of k===5 ? [0] : [-1,1]) {
        vertices.push(dx*reach+side*w*acrossX,y+side*w*acrossY,dz*reach+side*w*acrossZ);
        leaves.push(t,side,age);
      }
      if(k) {
        indices.push(i-2,i-1,i);
        if(k<5) indices.push(i,i-1,i+1);
      }
    }
  }
  return plantShape(vertices,leaves,indices);
}

function plantShape(vertices,leaves,indices) {
  const g=new THREE.BufferGeometry();
  g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  return { pos:g.attributes.position, index:g.index, normal:g.attributes.normal,
    leaf:new THREE.Float32BufferAttribute(leaves,3) };
}

// A mixed patch at metre scale. Each species has its own emergence mask
// in the vertex shader, so a shared draw can carry independent colonies.
export function meadowPlants(random) {
  const vertices=[], leaves=[], indices=[];
  // leaf.z is age [0,1) on grass, otherwise an organ identifier shared
  // with the material. The height fraction drives lighting and wind.
  const point=(x,y,z,part,side=0)=>{
    vertices.push(x,y,z);
    leaves.push(Math.min(1,y/0.22),side,part);
    return vertices.length/3-1;
  };
  // Give stems two crossing faces so
  // their seed heads and flowers stay attached from any viewing angle.
  function stem(x,z,h,part) {
    for(const [u,v] of [[0.0012,0],[0,0.0012]]) {
      const i=point(-u,0,-v,part);
      point(u,0,v,part); point(x-u,h,z-v,part); point(x+u,h,z+v,part);
      indices.push(i,i+1,i+2,i+2,i+1,i+3);
    }
  }
  function leaf(x,y,z,a,length,width,lift,part) {
    const c=Math.cos(a), s=Math.sin(a);
    const i=point(x,y,z,part);
    for(const t of [0.44,0.82]) {
      for(const side of [-1,1]) {
        const w=side*width*(t<0.5 ? 0.77 : 1);
        point(x+c*length*t-s*w,y+lift*t+0.003,z+s*length*t+c*w,part,side);
      }
    }
    point(x+c*length,y+lift,z+s*length,part);
    indices.push(i,i+1,i+2,i+2,i+1,i+3,i+2,i+3,i+4,i+4,i+3,i+5);
  }
  // Low trefoils with rounded leaflets, in several stages of opening.
  for(let j=0;j<5;j++) {
    const a=j*2.4, h=0.07+random()*0.072;
    const x=0.11*Math.cos(a),z=0.11*Math.sin(a);
    stem(x,z,h,1);
    for(let k=0;k<3;k++) leaf(x,h,z,a+2.094*k,0.029,0.011,random()*0.019-0.004,1);
  }
  // Narrow seed spikes with paired, alternating husks.
  for(let j=0;j<3;j++) {
    const x=0.19*random()-0.09,z=0.17*random()-0.09,h=0.22+random()*0.11;
    stem(x,z,h,2);
    for(let k=0;k<9;k++) {
      const t=0.81+k*0.023;
      leaf(x*t,h*t,z*t,k*2.8,0.0055,0.0017,0.017,3);
    }
  }
  // A rosette of low, broad plantain leaves among the clover.
  for(let j=0;j<6;j++) {
    leaf(0,0,0,2.4*j,0.074+0.065*random(),0.014,0.071+random()*0.071,1);
  }
  // A small tilted daisy. Build the disk separately from the ray petals.
  const h=0.21;
  stem(0.032,0,h,4);
  const centre=point(0.032,h+0.005,0,6);
  for(let k=0;k<11;k++) {
    const a=k*2*Math.PI/11;
    point(0.032+0.006*Math.cos(a),h+0.002*Math.cos(a),0.006*Math.sin(a),6);
    indices.push(centre,centre+1+k,centre+1+(k+1)%11);
  }
  for(let k=0;k<11;k++) {
    const a=k*2*Math.PI/11;
    leaf(0.032,h,0,a,0.017+random()*0.005,0.004,0.008*Math.cos(a)+0.005*random(),5);
  }
  return plantShape(vertices,leaves,indices);
}
