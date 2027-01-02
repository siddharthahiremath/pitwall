import * as THREE from "three";

// Grass banks with groups of fans on the near slope and hospitality tents behind.
// Batch by shape so the number of draw calls doesn't grow with the crowd.
export function spectatorBanks({ scene, track, offset, clearOf, addPt, flagSpots, rnd, mobile, bankMaterial, audience, rain }) {
  // A broad crest tapering into the field, with a different outline on each side.
  const rise = (x, z) => Math.max(0, 1 - x ** 4 - (z + 0.09 * Math.sin(x * 5)) ** 2) ** 2;
  const bank = new THREE.PlaneGeometry(2, 2.2, 44, 32).rotateX(-Math.PI / 2);
  const vertices = bank.attributes.position;
  for (let i = 0; i < vertices.count; i++) vertices.setY(i, rise(vertices.getX(i), vertices.getZ(i)));
  bank.computeVertexNormals();
  const groves = [];
  const batches = new Map([
    ["bank", bank],
    ["box", new THREE.BoxGeometry()],
    ["roof", new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(Math.PI / 4)],
    ["head", new THREE.IcosahedronGeometry(1, 0)],
  ]);
  if (audience) {
    batches.set("canopy",new THREE.SphereGeometry(1,12,4,0,Math.PI*2,0,Math.PI/2));
    batches.set("shaft",new THREE.CylinderGeometry(0.5,0.5,1,5));
    batches.set("shade",new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2));
  }
  const parts = new Map([...batches.keys()].map(key => [key, []]));
  const shirts = [0xf14b37, 0xffb423, 0xffffff, 0x18304a, 0x2285b4, 0x167765, 0xffefda];
  const skin = [0x874d35, 0xd78b5c, 0xedba91, 0x633a2c];
  const pick = palette => palette[Math.floor(rnd() * palette.length)];
  const cl = track.centerline;
  const frame = new THREE.Matrix4();
  const world = (x, y, z) => new THREE.Vector3(x, y, z).applyMatrix4(frame);
  function part(key, color, x, y, z, w, h, d) {
    const matrix = new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y, z);
    parts.get(key).push([matrix.premultiply(frame), color]);
  }

  for (let i = 90; i < cl.length - 100; i += 12) {
    const side = rnd() < 0.5 ? 1 : -1;
    const [x, y] = offset(cl, i, side * (track.wall + 46 + rnd() * 18));
    // Reserve a disc enclosing the whole bank, including its far side.
    if (!clearOf(x, y, track.wall + 40)) continue;
    frame.makeRotationY(track.heading[i] + (side < 0 ? Math.PI : 0)).setPosition(x, 0, -y);
    const fans = audience?.batch(frame,true);
    const seated = audience?.batch(frame);
    const height = 4 + rnd() * 3;
    const surface = (u, v) => height * rise(u / 38, v / 23) - 0.06;
    const grove = world(0, 0, -56);
    groves.push([grove.x, -grove.z]);
    part("bank", pick([0x596b3b, 0x686e40, 0x516839]), 0, -0.06, 0, 38, height, 23);
    // Fit each soft footprint to the local slope. A horizontal quad would
    // cut through the embankment on its high side and float on the other.
    function shade(u,v,w,d) {
      const dx = surface(u+0.5,v)-surface(u-0.5,v);
      const dz = surface(u,v+0.5)-surface(u,v-0.5);
      const m = new THREE.Matrix4().set(
        w,0,0,u, w*dx,1,d*dz,surface(u,v)+0.022, 0,0,d,v, 0,0,0,1
      );
      parts.get("shade").push([m.premultiply(frame),0x101611]);
    }
    for (let j = 0; j < (mobile ? 6 : fans ? 17 : 10); j++) {
      const start = rnd() * 48 - 27, depth = 3 + rnd() * 13;
      const color = pick(shirts);
      const chairs = fans && j%5===3;
      for (let k = 0; k < 12; k++) {
        if (rnd() < 0.17) continue;
        const u = start + (k % 6) * 1.12 + rnd() * 0.5, v = depth + Math.floor(k / 6) * 1.6 + rnd();
        const ground = surface(u, v);
        const size = 0.85 + rnd() * 0.2;
        if (fans) {
          (chairs ? seated : fans).add(u,ground-0.045,v,0.82);
          shade(u,v,1.72,1.52);
        }
        else {
          part("box", 0x293344, u, ground + 0.35, v, 0.36, 0.95, 0.29);
          part("box", rnd() < 0.6 ? color : pick(shirts), u, ground + 1.12 * size, v, 0.5, 0.81, 0.34);
          part("head", pick(skin), u, ground + 1.68 * size, v, 0.19, 0.23, 0.19);
        }
        if (fans && k%2 === 0 && rnd()<0.43) {
          const top = ground + 1.99*size-(chairs?0.38:0);
          part("shaft",0x343744,u+0.2,top-0.33,v+0.24,0.027,1.31,0.027);
          part("canopy",rnd()<0.55 ? 0x202733 : pick(shirts),u+0.2,top,v+0.24,0.74,0.31,0.74);
        }
      }
    }
    fans?.build();
    seated?.build();
    if (fans) {
      // Timber uprights and twin tensioned rails follow the terrain.
      const z=19.4;
      for(let x=-30;x<=30;x+=2) {
        const floor=surface(x,z);
        part("box",0x62615a,x,floor+0.49,z,0.077,1.1,0.077);
        if(x===30) break;
        const dh=surface(x+2,z)-floor;
        for(const h of [0.56,1]) {
          const m=new THREE.Matrix4().makeRotationZ(Math.atan2(dh,2))
            .scale(new THREE.Vector3(Math.hypot(2,dh)+0.025,0.052,0.05))
            .setPosition(x+1,floor+dh/2+h,z+0.046);
          parts.get("box").push([m.premultiply(frame),0x9c9c91]);
        }
      }
    }
    for (const u of [-19, 0, 19]) {
      if (rnd() < 0.3) continue;
      const floor = surface(u, 0) + 0.3;
      part("box", 0x726859, u, floor - 1.4, -4, 10, 3, 8);
      for (const dx of [-4.7, 4.7]) for (const z of [-7.7, -0.3])
        part("box", 0xf1eee2, u + dx, floor + 1.6, z, 0.16, 3.2, 0.16);
      part("box", 0xefece0, u, floor + 1.6, -7.7, 9.5, 3.2, 0.1);
      part("roof", rnd() < 0.75 ? 0xfff9ea : pick(shirts), u, floor + 4.3, -4, 11, 2.4, 9);
      flagSpots.push(world(u, floor + 5.4, -4));
    }
    for (const u of [-26, 0, 26]) {
      const p = world(u, 0, 0);
      addPt(p.x, -p.z);
    }
    i += 27 + Math.floor(rnd() * 45);
  }

  const material = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  for (const [key, geometry] of batches) {
    const list = parts.get(key);
    if (!list.length) continue;
    const mesh = new THREE.InstancedMesh(geometry, key === "bank" ? bankMaterial : material, list.length);
    list.forEach(([matrix, color], i) => {
      mesh.setMatrixAt(i, matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    if (key==="canopy" || key==="shaft") {
      mesh.material = new THREE.MeshStandardMaterial({roughness:0.49,side:THREE.DoubleSide});
      mesh.material.onBeforeCompile = sh=>{
        sh.uniforms.rain=rain;
        sh.vertexShader="uniform float rain;\n"+sh.vertexShader
          .replace("#include <begin_vertex>", "#include <begin_vertex>\ntransformed*=smoothstep(0.05,0.27,rain);");
      };
    }
    if (key==="shade") {
      mesh.material=new THREE.MeshBasicMaterial({transparent:true,depthWrite:false,opacity:0.73});
      mesh.material.onBeforeCompile=sh=>{
        sh.vertexShader="varying vec2 footprint;\n"+sh.vertexShader
          .replace("#include <begin_vertex>", "#include <begin_vertex>\nfootprint=uv*2.0-1.0;");
        sh.fragmentShader="varying vec2 footprint;\n"+sh.fragmentShader
          .replace("#include <color_fragment>", "#include <color_fragment>\ndiffuseColor.a*=pow(max(0.0,1.0-length(footprint)),1.6);");
      };
    }
    mesh.castShadow = !["canopy","shaft","shade"].includes(key);
    mesh.receiveShadow = key!=="shade";
    scene.add(mesh);
  }
  return groves;
}
