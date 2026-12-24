// Hyper woodland. The crown and the wood share one coordinate system, so the
// forks can actually reach the foliage even on tall or narrow instances.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { rng, newGeo, pushCard, finishGeo } from "./photoreal.js";

const up = new THREE.Vector3(0, 1, 0);
const radial = (a, r, y) => new THREE.Vector3(r * Math.cos(a), y, r * Math.sin(a));

function limb(parts, a, b, base, tip, sides = 3) {
  const axis = b.clone().sub(a);
  const g = new THREE.CylinderGeometry(tip, base, axis.length(), sides, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, axis.normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  parts.push(g);
}

// A reflection on a rough surface resolves the canopy as a single mass.
// Keep its height, width, lean and colour without drawing every twig.
function reflection(whole, width, lean, conifer) {
  const g=newGeo(), trunk=[];
  for(let i=0;i<3;i++) {
    const y=conifer ? 0.37+0.253*i : 0.47+0.234*i;
    const radius=conifer ? width*(1.04-0.32*i) : (width+0.225)*(1-0.15*i);
    for(let j=0;j<4;j++) {
      const angle=i*1.59+j*Math.PI*0.5;
      const p=radial(angle,radius*0.19,y).addScaledVector(lean,y);
      const n=radial(angle,1,-0.22+0.32*i).normalize();
      pushCard(g,p,n,0,radius,conifer ? 0.245 : 0.287,0.49+0.17*i,n);
    }
  }
  limb(trunk,radial(0,0,-0.02),lean.clone().multiplyScalar(0.91).setY(0.91),0.032,0.006,4);
  const crown=finishGeo(g);
  whole.addEventListener("dispose",()=>{ crown.dispose(); trunk[0].dispose(); });
  return {crown,trunk:trunk[0]};
}

function broadleaf(seed, width, mobile) {
  const random = rng(seed), wood = [], near = newGeo(), far = newGeo();
  const lean = radial(random() * 6.28, 0.065, 0);
  const stem = y => lean.clone().multiplyScalar(y).setY(y);
  limb(wood, stem(-0.02), stem(0.08), 0.05, 0.029, 8);
  limb(wood, stem(0.08), stem(0.41), 0.029, 0.021, 8);
  limb(wood, stem(0.41), stem(0.95), 0.022, 0.004, 5);

  // Group small sprays around each branch tip. Nearby leaves share the
  // same lit side of the branch, with darker leaves low inside the crown.
  function cluster(tip, azimuth, size) {
    const outward = radial(azimuth, 1, (tip.y - 0.57) * 2.8).normalize();
    for (let i = 0; i < (mobile ? 4 : 7); i++) {
      const dir = radial(azimuth + i * 2.4, 1, random() * 2 - 0.8).normalize();
      const p = tip.clone().addScaledVector(dir, size * (0.3 + random() * 0.45));
      const n = dir.clone().addScaledVector(outward, 0.7).normalize();
      const shade = THREE.MathUtils.clamp(0.34 + (p.y - 0.25) * 0.49 + dir.dot(outward) * 0.2 + random() * 0.15, 0.19, 1);
      const roll = random() * Math.PI * 2, r = size * (0.82 + random() * 0.32);
      pushCard(near, p, dir, roll, r, r, shade, n);
      if (i < 2) pushCard(far, p, dir, roll, r * 1.26, r * 1.26, shade, n);
    }
  }
  // Successive limbs spiral up the trunk. Each one bends and splits as
  // it reaches open light, leaving gaps between the groups of leaves.
  for (let i = 0; i < 11; i++) {
    const t = i / 11, a = i * 2.4 + random() * 0.54;
    const foot = stem(0.21 + 0.56 * t + random() * 0.055);
    const reach = width * (0.76 + random() * 0.34) * Math.sqrt(1 - t * t);
    const elbow = foot.clone().add(radial(a, reach * 0.47, 0.09 + random() * 0.075));
    const radius = 0.015 - 0.008 * t;
    limb(wood, foot, elbow, radius, radius * 0.65, 4);
    for (const side of [-1, 1]) {
      const angle = a + side * (0.3 + random() * 0.48);
      const end = elbow.clone().add(radial(angle, reach * 0.62, 0.04 + random() * 0.14));
      limb(wood, elbow, end, radius * 0.62, 0.002);
      cluster(end, angle, 0.125 + random() * 0.047);
    }
    if (i % 2 === 0) cluster(elbow, a, 0.14);
  }
  cluster(stem(0.97), 0, 0.18);
  // In the distance the trunk and lower forks still show against the
  // sky. Small twigs are entirely inside the crown or below a pixel.
  const low=finishGeo(far);
  return { near: finishGeo(near), far: low, reflected:reflection(low,width,lean,false), wood: mergeGeometries(wood),
    stem:mergeGeometries(wood.slice(0,3).concat(wood.slice(3,19).filter((_,i)=>i%3===0))) };
}

function spruce(seed, width, mobile) {
  const random = rng(seed), wood = [], near = newGeo(), far = newGeo();
  limb(wood, radial(0, 0, -0.01), radial(0, 0, 0.09), 0.045, 0.025, 7);
  limb(wood, radial(0, 0, 0.09), radial(0, 0, 1.05), 0.025, 0.003, 7);
  // Sweep each textured bough down from its attachment and lift the new
  // growth at the tip. Offset the two edges to break up flat fan shapes.
  function bough(g, origin, dir, side, length, droop, half, shade, roll, segments) {
    const normal = new THREE.Vector3();
    for (let j = 0; j <= segments; j++) {
      const t = j / segments;
      const p = origin.clone().addScaledVector(dir, length * t);
      p.y -= length * (droop * t + 0.105 * Math.sin(Math.PI * t));
      const base = g.pos.length / 3;
      for (const k of [-1, 1]) {
        const v = p.clone().addScaledVector(side, half * k);
        g.pos.push(v.x, v.y + k * roll * half, v.z);
        // Round the light across each spray and lift the fresh tips.
        normal.copy(dir).multiplyScalar(0.42+0.55*t)
          .addScaledVector(side,0.61*k+0.24*roll)
          .addScaledVector(up,0.36+0.44*t-droop).normalize();
        g.nor.push(normal.x, normal.y, normal.z);
        g.uv.push((k + 1) / 2, 1 - t);
        const light = shade * (0.48 + t * 0.52);
        g.col.push(light, light, light); g.exp.push(light);
      }
      if (j) g.idx.push(base - 2, base - 1, base, base, base - 1, base + 1);
    }
  }
  // Stagger the attachment heights. Denser, upswept young branches
  // fill the leader while long lower boughs sag under their own weight.
  const tiers = mobile ? 17 : 20;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers-1), start = random() * Math.PI * 2;
    const n = Math.round(10 - 4*t), reach = width * (1 - t) ** 0.69 + 0.064;
    for (let j = 0; j < n; j++) {
      const angle = start + (j + 0.45 * random()) * Math.PI * 2 / n;
      const dir = radial(angle, 1, 0), side = radial(angle + Math.PI / 2, 1, 0);
      const root = new THREE.Vector3(0, 0.235 + 0.80*t + (random()-0.5)*0.068, 0);
      const len = reach * (0.69+random()*0.45);
      const droop = 0.24 - 0.34*t - 0.44*t**5 + (random()-0.5)*0.42;
      const shade = 0.73+0.32*t+random()*0.19, roll = 1.6*(random()-0.5);
      const half = len*0.30+0.013;
      bough(near, root, dir, side, len, droop, half, shade, roll, mobile ? 1 : 2);
      if (j%2===0) bough(far, root, dir, side, len, droop, half*1.32, shade, roll, 1);
    }
  }
  const low=finishGeo(far);
  return { near: finishGeo(near), far: low, reflected:reflection(low,width,new THREE.Vector3(),true), wood: mergeGeometries(wood) };
}

export function treeModels(mobile) {
  return [
    [broadleaf(91, 0.42, mobile), broadleaf(203, 0.28, mobile), broadleaf(75, 0.51, mobile)],
    [spruce(52, 0.47, mobile), spruce(83, 0.36, mobile)],
  ];
}
