// Presentation coordinates only. The grid and pit lane occupy the level
// strip along X. Intersect two ridges beyond it so that the same gradient
// produces both grade and crossfall, even where sectors run side by side.
import * as THREE from "three";

export function altitude(x,z) {
  const d=Math.max(0,Math.abs(z)-65);
  return (1-Math.cos(d*0.009))*(3.3+1.24*Math.sin(x*0.012+d*0.004))
    + (1-Math.cos(d*0.016))*0.72;
}

// Procedural vertices (grass, rain jets) are emitted after mesh construction.
export const reliefGLSL = `
float altitude(vec2 p) {
  float d=max(0.0,abs(p.y)-65.0);
  return (1.0-cos(d*0.009))*(3.3+1.24*sin(p.x*0.012+d*0.004))
    + (1.0-cos(d*0.016))*0.72;
}`;

// Rigid items stand vertically. Bend the continuous road, walls and
// gravel beds at their existing vertices. LODs can share instance buffers.
export function contour(roots) {
  const used=new Set(), point=new THREE.Vector3(), up=new THREE.Vector3();
  const inv=new THREE.Matrix4();
  for(const root of roots) {
    if (root.name==="grass") continue;
    root.updateMatrixWorld(true);
    root.traverse(o=>{
      if(!o.isMesh) return;
      const p=o.geometry.attributes.position;
      const buffer=o.instanceMatrix || p;
      if(!buffer) return;
      if(used.has(buffer)) {
        if(o.isInstancedMesh && o.boundingSphere) o.computeBoundingSphere();
        return;
      }
      used.add(buffer);
      const world=o.matrixWorld;
      inv.copy(world).invert();
      up.set(0,1,0).applyMatrix3(new THREE.Matrix3().setFromMatrix4(inv));
      if(o.isInstancedMesh) {
        const a=buffer.array;
        for(let i=12;i<a.length;i+=16) {
          point.fromArray(a,i).applyMatrix4(world);
          const h=altitude(point.x,point.z);
          a[i]+=h*up.x; a[i+1]+=h*up.y; a[i+2]+=h*up.z;
          // Follow the local ground across long seat rows, roofs and
          // rails. Leave vertical supports plumb and tree trunks rigid.
          if(h && o.userData.followGrade) {
            const {rise,bank}=slope(point.x,point.z,0);
            for(let j=i-12;j<i;j+=4) a[j+1]+=rise*a[j]+bank*a[j+2];
          }
        }
        if(o.boundingSphere) o.computeBoundingSphere();
        if(o.boundingBox) o.computeBoundingBox();
      } else {
        for(let i=0;i<p.count;i++) {
          point.fromBufferAttribute(p,i).applyMatrix4(world);
          const h=altitude(point.x,point.z);
          if(h) p.setXYZ(i,p.getX(i)+h*up.x,p.getY(i)+h*up.y,p.getZ(i)+h*up.z);
        }
        if(o.geometry.index && o.geometry.attributes.normal) o.geometry.computeVertexNormals();
        if(o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        if(o.geometry.boundingBox) o.geometry.computeBoundingBox();
      }
      buffer.needsUpdate=true;
    });
  }
}

// Each grassy slope has to follow the field below it. One affine
// instance per bank leaves the uphill edge buried and the downhill
// edge hanging in the air. Batch in world space before contour() so
// every vertex picks up the same relief and turf as the meadow.
export function embankments(scene, material, merge) {
  const groups=new Map(), sites=[];
  const p=new THREE.Vector3();

  function add(grid,frame,x,y,z,sx,sy,sz) {
    const matrix=new THREE.Matrix4().makeScale(sx,sy,sz).setPosition(x,y,z).premultiply(frame);
    const {width,height,widthSegments:n,heightSegments:m}=grid.parameters;
    const geo=grid.clone().applyMatrix4(matrix);
    const centre=new THREE.Vector3().setFromMatrixPosition(matrix);
    const key=Math.floor(centre.x/235)+"/"+Math.floor(centre.z/235);
    if(!groups.has(key))groups.set(key,[]);
    groups.get(key).push(geo);

    // PlaneGeometry splits a quad on the b-d diagonal. Interpolate
    // those two triangles for the tree roots, shade and spectators.
    const source=grid.attributes.position, stride=n+1;
    function surface(u,v) {
      const a=n*(u/(width*sx)+.5), b=m*(v/(height*sz)+.5);
      if(a<0 || a>=n || b<0 || b>=m)return y;
      const i=Math.floor(a), j=Math.floor(b), k=i+j*stride;
      const s=a-i, t=b-j;
      const left=source.getY(k+stride), right=source.getY(k+1);
      return y+sy*(s+t<=1
        ? (1-s-t)*source.getY(k)+s*right+t*left
        : (s+t-1)*source.getY(k+stride+1)+(1-s)*left+(1-t)*right);
    }
    const inverse=matrix.clone().invert();
    const radius=Math.hypot(width*sx,height*sz)/2;
    sites.push({centre,radius,inverse,sx,sz,surface});
    return surface;
  }

  function build() {
    for(const group of groups.values()) {
      const mesh=new THREE.Mesh(merge(group),material);
      mesh.castShadow=mesh.receiveShadow=true;
      scene.add(mesh);
    }
    groups.clear();
  }
  function ground(x,y) {
    let h=0;
    for(const site of sites) {
      if(Math.abs(x-site.centre.x)>site.radius || Math.abs(y+site.centre.z)>site.radius)continue;
      p.set(x,0,-y).applyMatrix4(site.inverse);
      h=Math.max(h,site.surface(p.x*site.sx,p.z*site.sz));
    }
    return h;
  }
  return {add,build,ground};
}

// A fine central grid and a coarse skirt share one draw. The outer rings
// are hidden behind the existing hill mesh.
export function meadow(span) {
  const n=Math.ceil((span+240)/5);
  const mesh=new THREE.PlaneGeometry(n*5,n*5,n,n);
  const p=mesh.attributes.position;
  for(let i=0;i<p.count;i++){
    if(Math.abs(p.getX(i))>=n*2.5) p.setX(i,Math.sign(p.getX(i))*span*5);
    if(Math.abs(p.getY(i))>=n*2.5) p.setY(i,Math.sign(p.getY(i))*span*5);
  }
  return mesh;
}

export function slope(x,z,h) {
  const dx=(altitude(x+1,z)-altitude(x-1,z))*0.5;
  const dz=(altitude(x,z+1)-altitude(x,z-1))*0.5;
  const a=Math.cos(h), b=Math.sin(h);
  return { rise:dx*a-dz*b, bank:dx*b+dz*a };
}

export const kerbProfile=[[0,0.02],[0.16,0.038],[0.81,0.067],[1,0.007]];
export function kerbMask(track,sign,nearPit) {
  const {curvature}=track, n=curvature.length;
  const mask=new Uint8Array(n);
  for(let i=0;i<n;i++) {
    if(Math.abs(curvature[i])<0.0038) continue;
    const apex=curvature[i]*sign>0;
    for(let k=apex?-3:-6;k<=(apex?4:9);k++) mask[(i+k+n)%n]=1;
  }
  const edge=sign>0?track.left:track.right;
  for(let i=0;i<n;i++) if(nearPit(edge[i]) || nearPit(edge[(i+1)%n])) mask[i]=0;
  return mask;
}

// A 16 m spatial index also works for old replays without a lap station.
// Return signed left offset, projected station and segment, including the seam.
export function contacts(track,nearPit) {
  const cl=track.centerline,n=cl.length,grid=new Map();
  const left=kerbMask(track,1,nearPit),right=kerbMask(track,-1,nearPit);
  const key=(x,y)=>Math.floor(x/16)*65536+Math.floor(y/16);
  const reach=track.half_width+track.kerb+2;
  for(let i=0;i<n;i++) {
    const a=cl[i],b=cl[(i+1)%n],dx=b[0]-a[0],dy=b[1]-a[1],length=Math.hypot(dx,dy);
    if(!length) continue;
    const seg={i,x:a[0],y:a[1],u:dx/length,v:dy/length,length};
    for(let x=Math.floor((Math.min(a[0],b[0])-reach)/16);x<=Math.floor((Math.max(a[0],b[0])+reach)/16);x++)
      for(let y=Math.floor((Math.min(a[1],b[1])-reach)/16);y<=Math.floor((Math.max(a[1],b[1])+reach)/16);y++) {
        const k=x*65536+y;
        if(!grid.has(k)) grid.set(k,[]);
        grid.get(k).push(seg);
      }
  }
  return (x,y,out)=>{
    let best=Infinity;
    out.height=0; out.grass=true; out.kerb=false; out.station=-1;
    const list=grid.get(key(x,y));
    if(!list) return;
    for(const p of list) {
      const dx=x-p.x,dy=y-p.y,along=dx*p.u+dy*p.v;
      const t=Math.min(p.length,Math.max(0,along)),lat=dy*p.u-dx*p.v;
      const d=(along-t)**2+lat*lat;
      if(d>=best) continue;
      best=d;
      out.lat=lat; out.station=track.s[p.i]+t; out.index=p.i;
    }
    const distance=Math.sqrt(best)-track.half_width;
    if(distance<=0) {out.grass=false; return;}
    if(distance>track.kerb || !(out.lat>0?left:right)[out.index]) return;
    out.grass=false; out.kerb=true;
    const u=distance/track.kerb;
    for(let i=1;i<kerbProfile.length;i++){
      const [a,h]=kerbProfile[i-1], [b,k]=kerbProfile[i];
      if(u<=b){ out.height=h+(k-h)*(u-a)/(b-a)-0.02; break; }
    }
  };
}
