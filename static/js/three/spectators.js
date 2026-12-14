import * as THREE from "three";

// Grass banks with groups of fans on the near slope and hospitality tents behind.
// Batch by shape so the number of draw calls doesn't grow with the crowd.
export function spectatorBanks({ scene, track, offset, clearOf, addPt, flagSpots, rnd, mobile, bankMaterial }) {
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
    const height = 4 + rnd() * 3;
    const surface = (u, v) => height * rise(u / 38, v / 23) - 0.06;
    const grove = world(0, 0, -56);
    groves.push([grove.x, -grove.z]);
    part("bank", pick([0x79954e, 0x8a9d57, 0x668b4b]), 0, -0.06, 0, 38, height, 23);
    for (let j = 0; j < (mobile ? 6 : 10); j++) {
      const start = rnd() * 48 - 27, depth = 3 + rnd() * 13;
      const color = pick(shirts);
      for (let k = 0; k < 12; k++) {
        if (rnd() < 0.17) continue;
        const u = start + (k % 6) * 1.12 + rnd() * 0.5, v = depth + Math.floor(k / 6) * 1.6 + rnd();
        const ground = surface(u, v);
        const size = 0.85 + rnd() * 0.2;
        part("box", 0x293344, u, ground + 0.35, v, 0.36, 0.95, 0.29);
        part("box", rnd() < 0.6 ? color : pick(shirts), u, ground + 1.12 * size, v, 0.5, 0.81, 0.34);
        part("head", pick(skin), u, ground + 1.68 * size, v, 0.19, 0.23, 0.19);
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
    mesh.castShadow = mesh.receiveShadow = true;
    scene.add(mesh);
  }
  return groves;
}
