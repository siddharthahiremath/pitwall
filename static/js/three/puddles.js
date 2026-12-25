// World XZ in metres. Use integer lattice values on both CPU and GPU so
// tiny rounding differences far from the origin cannot move a whole pool.
import { POOL, poolCoverage } from "./waves.js";

function lattice(x, z) {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(z, 0xd8163841);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  return ((h ^ (h >>> 15)) & 65535) / 65535;
}
function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z);
  const u = x - i, v = z - j;
  const a = u*u*(3-2*u), b = v*v*(3-2*v);
  return (1-b)*((1-a)*lattice(i,j) + a*lattice(i+1,j))
       + b*((1-a)*lattice(i,j+1) + a*lattice(i+1,j+1));
}

// The crown drains towards the kerbs. The broad swept path dries first,
// with subtle twin wheel-track clearance along the racing line without
// letting individual skid marks carve holes through standing water.
export function drainage(lat, halfWidth, line) {
  const edge = Math.abs(lat) - halfWidth + 0.85;
  const lane = lat - line;
  const tyreL = lane - 0.785, tyreR = lane + 0.785;
  const tracks = Math.exp(-3.6 * tyreL * tyreL) + Math.exp(-3.6 * tyreR * tyreR);
  return 0.074 * Math.exp(-0.36 * edge * edge)
       - 0.041 * Math.exp(-0.22 * lane * lane)
       - 0.011 * tracks;
}

// Match the linear sampling of the track field's alpha channel. The field
// extends past the circuit, with neutral drainage outside the verges.
export function puddleField(bias, n, x0, z0, spacing) {
  function basinAt(x, z) {
    const u = (x-x0)/spacing-0.5, v = (z-z0)/spacing-0.5;
    const i = Math.floor(u), j = Math.floor(v), k = j*n+i;
    const a = u-i, b = v-j;
    const offset = i<0 || j<0 || i>=n-1 || j>=n-1 ? 0 :
      (1-b)*((1-a)*bias[k] + a*bias[k+1]) + b*((1-a)*bias[k+n] + a*bias[k+n+1]);

    // Bend the contours with domain warping, then rotate each octave so banks
    // never align with the world grid. Convex hollow shaping keeps median
    // tarmac in the broken-up damp regime even in heavy rain, while true
    // topographic hollows and kerbside gutters hold distinct pools.
    let px = 0.146*x - 0.083*z + 0.54*(noise(x*0.29+17,z*0.29)-0.5);
    let pz = 0.083*x + 0.146*z + 0.54*(noise(x*0.29,z*0.29+31)-0.5);
    let raw = 0, weight = 0.515;
    for (let k=0; k<5; k++) {
      raw += weight*noise(px,pz);
      const next = 1.71*px - 1.36*pz + 13.2;
      pz = 1.36*px + 1.71*pz + 7.9;
      px = next;
      weight *= 0.49;
    }
    const t = Math.max(0, Math.min(1, (raw - 0.14) / 0.67));
    const hollow = 0.06 + 0.88 * t * t;
    return Math.max(0, offset + hollow);
  }
  const puddleAt = (x,z,wet) => wet <= POOL.start ? 0 : poolCoverage(basinAt(x,z), wet);
  return { basinAt, puddleAt };
}

export const puddleGLSL = `
uniform highp sampler2D uTF;
uniform vec4 uTFbox;
float bedSample(ivec2 p) {
  uint h = (uint(p.x)*0x8da6b343u) ^ (uint(p.y)*0xd8163841u);
  h = (h ^ (h >> 16u))*0x7feb352du;
  return float((h ^ (h >> 15u)) & 65535u)/65535.0;
}
float bedNoise(vec2 p) {
  ivec2 i = ivec2(floor(p));
  vec2 f = fract(p);
  f = f*f*(3.0-2.0*f);
  return mix(mix(bedSample(i),bedSample(i+ivec2(1,0)),f.x),
             mix(bedSample(i+ivec2(0,1)),bedSample(i+ivec2(1,1)),f.x),f.y);
}
float roadBasin(vec2 wp) {
  float offset = textureLod(uTF,(wp-uTFbox.xy)/uTFbox.zw,0.0).a;
  vec2 p = mat2(0.146,0.083,-0.083,0.146)*wp + 0.54*(
    vec2(bedNoise(wp*0.29+vec2(17,0)),bedNoise(wp*0.29+vec2(0,31)))-0.5);
  float raw = 0.0, weight = 0.515;
  for (int k=0; k<5; k++) {
    raw += weight*bedNoise(p);
    p = mat2(1.71,1.36,-1.36,1.71)*p + vec2(13.2,7.9);
    weight *= 0.49;
  }
  float t = clamp((raw - 0.14) / 0.67, 0.0, 1.0);
  float hollow = 0.06 + 0.88 * t * t;
  return max(0.0, offset + hollow);
}`;
