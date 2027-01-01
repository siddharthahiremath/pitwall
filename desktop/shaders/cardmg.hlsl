// Broken car parts: torn carbon, honeycomb, loose fibres, flaked paint, cracks, scrapes and tyre marks. This
// is scene.hlsl once more with CAR_DMG set: car.hlsli then calls dmgLook just before the light is worked out.
// Whole cars use the shaders of scene.hlsl and pay nothing. ids: 24 torn edge, 25 honeycomb core, 26 loose
// fibres, 27 raw inner side of a laminate, 28 cooler, 29 crumpled heat shield. dmgD = near a tear, cracked,
// scraped, tyre mark (on whole skin) or .w = place across the thickness (on broken edges)
#define CAR_DMG
#include "scene.hlsl"
struct DV {
  float3 p : POSITION;
  float4 n : NORMAL;
  float2 uv : TEXCOORD;
  float4 c : COLOR;
  uint4 m : MAT;
  float4 d : HURT;
  int4 r : WHOLE;
};
struct DO {
  CO b;
  float4 d : HURT;
};
DO carDmgVS(DV v, uint i : SV_InstanceID) {
  CV a;
  a.p = v.p;
  a.n = v.n;
  a.uv = v.uv;
  a.c = v.c;
  a.m = v.m;
  DO o;
  o.b = carVS(a, i);
  o.b.lp = v.r.xyz * (4 / 32767.0);
  int w = v.r.w + 32768;
  float2 e = float2((w & 255) - 128, (w >> 8) - 128) / 127.0;
  float3 q = float3(e, 1 - abs(e.x) - abs(e.y));
  if (q.z < 0) q.xy = (1 - abs(q.yx)) * (q.xy < 0 ? -1 : 1);
  o.b.on = normalize(q);
  o.d = v.d;
  return o;
} // pictures and patterns keep to the place on the whole car
// straight cracks: distance to the borders of random cells, and a number for each cell
float2 crackCell(float2 p) {
  float2 c = floor(p), f = p - c, b = 0, bd = 0;
  float m = 9, id = 0;
  [unroll] for (int y = -1; y <= 1; y++)[unroll] for (int x = -1; x <= 1; x++) {
    float2 o = float2(x, y), q = o + float2(hash(c + o + 3.7), hash((c + o).yx + 8.3)) - f;
    float d = dot(q, q);
    if (d < m) {
      m = d;
      b = q;
      id = hash(c + o + 21.9);
    }
  }
  float e = 9;
  [unroll] for (int y2 = -1; y2 <= 1; y2++)[unroll] for (int x2 = -1; x2 <= 1; x2++) {
    float2 o = float2(x2, y2), q = o + float2(hash(c + o + 3.7), hash((c + o).yx + 8.3)) - f;
    bd = q - b;
    if (dot(bd, bd) > 1e-5) e = min(e, dot(0.5 * (b + q), normalize(bd)));
  }
  return float2(e, id);
}
void dmgLook(uint id, float3 lp, float3 on, float2 q2, float fw, uint ci, inout Surf s, inout float3 N,
             inout float ao) {
  float3 tt, bb;
  plane2(lp, on, tt, bb);
  float3 carF = cars[ci].fwd.xyz, carU = cars[ci].up.xyz, carR = cross(carF, carU);
  float4 d = dmgD;
  float3 n3 = nS(q2 * 2.1 + 0.17).rgb, n9 = nS(q2 * 8.3 + 0.61).rgb;
  float nn = n3.r * 0.50 + n9.g * 0.33 + nS(q2 * 27).b * 0.17;
  Weave w = weave(q2, fw);
  float3 tl = tt * w.tilt.x + bb * w.tilt.y;
  tl = carF * tl.x + carU * tl.y + carR * tl.z;
  if (!dmgFront && id <= 4) {
    id = 27;
    ao *= 0.45;
  } // the inner side of a skin
  if (id <= 4 || id == 10) {
    // paint comes off in plates near a tear: first the pale filler, then the bare weave
    float2 cl = float2(9, 0.5), cs = cl;
    [branch] if (d.x + d.y > 0.02 && fw < 0.03) {
      cl = crackCell(q2 * 34 + (n9.rg - 0.5) * 0.7);
      [branch] if (fw < 0.005) cs = crackCell(q2 * 90 + (n9.gb - 0.5) * 0.8);
    } /* only where they can be seen: this is the dear part */
    bool skin = id == 1 || id == 4 || id == 10;
    float b = d.x * 1.15 + d.y * 0.16 + (nn - 0.5) * 1.25 + (cl.y - 0.5) * 0.34 - 0.74,
          soft = max(fwidth(b), 0.01), bare = saturate(b / soft + 0.5),
          rim = saturate((b + 0.055) / soft + 0.5) * (1 - bare);
    float gate = saturate((d.x * 0.9 + d.y * 0.55 + (n3.b - 0.5) * 1.5 - 0.62) * 3),
          fac = gate * saturate(1.4 - fw * 60);
    N = normalize(N + (tt * (cl.y - 0.5) + bb * (frac(cl.y * 7.3) - 0.5)) * 0.14 *
                          fac); // plates between the cracks no longer lie in one plane
    float cw = max(0.0006, fw * 0.55), brk = smoothstep(0.42, 0.58, nS(q2 * 5.3 + 0.37).g),
          lin = (1 - smoothstep(0, cw * 34, cl.x)) * gate * saturate(1.3 - fw * 130) * brk * 0.9;
    lin = max(lin, (1 - smoothstep(0, cw * 90, cs.x)) *
                       saturate((d.y * 0.4 + d.x + (n3.g - 0.5) * 1.2 - 0.95) * 4) *
                       saturate(1.3 - fw * 260) * brk * 0.7);
    if (!skin) lin *= 0.15; // cracks come and go, they never make a full net
    float hz = 0.5 + 0.5 * nS(q2 * float2(41, 41)).g;
    float3 raw = 0.012 + 0.014 * w.k + 0.030 * saturate(n9.b * 1.8 - 0.75) * hz;
    if (skin) {
      s.alb = lerp(s.alb, float3(0.36, 0.35, 0.33) * (0.7 + 0.5 * n9.r), rim * 0.85);
      s.coat *= 1 - rim;
      s.rough = lerp(s.rough, 0.75, rim);
      s.metal *= 1 - rim;
    }
    s.alb = lerp(s.alb, raw, bare);
    s.metal = lerp(s.metal, 0.12, bare);
    s.rough = lerp(s.rough, 0.46 + 0.25 * n9.g, bare);
    s.coat = lerp(s.coat, 0.10, bare);
    N = normalize(N + tl * 0.16 * bare);
    s.alb = lerp(s.alb, 0.02, 0.85 * lin);
    s.coat *= 1 - lin;
    ao *= 1 - 0.4 * lin;
    // scrapes run along the car
    float2 a = float2(lp.x * 0.55, (lp.y + abs(lp.z) * 0.35));
    float st = nS(a * float2(1, 13)).r * 0.55 + nS(a * float2(2.3, 47) + 0.4).g * 0.45,
          g = saturate((st + (n3.g - 0.5) * 0.7 + d.z * 0.55 - 0.86) * 7) * step(0.01, d.z),
          deep = saturate((st + d.z * 0.4 + (n3.r - 0.5) * 0.5 - 1.02) * 9) * step(0.01, d.z);
    s.alb = lerp(s.alb, skin ? lerp(s.alb * 0.55 + 0.10, float3(0.30, 0.29, 0.275), n9.r) : 0.060, g * 0.80);
    s.alb = lerp(s.alb, 0.022, deep);
    s.coat *= 1 - max(g, deep) * 0.95;
    s.rough = lerp(s.rough, 0.66, max(g, deep));
    s.metal *= 1 - g * 0.8;
    // rubber left by a tyre: dark arcs, thick in the middle
    float rb = saturate((d.w * 1.25 + (nS(a * float2(1.4, 9) + 0.7).b - 0.5) * 1.1 +
                         (nS(a * float2(3, 31)).r - 0.5) * 0.5 - 0.52) *
                        3.2) *
               step(0.01, d.w);
    s.alb = lerp(s.alb, 0.016, rb * 0.90);
    s.coat *= 1 - rb;
    s.rough = lerp(s.rough, 0.80, rb);
    s.metal *= 1 - rb;
  } else if (id == 24) {
    float p = d.w * 7 + (n9.r - 0.5) * 1.6, e = abs(frac(p) - 0.5) * 2, f = nS(q2 * float2(90, 90)).g;
    s.alb = lerp(0.014, 0.050, saturate(e * 1.2 - 0.2)) * (0.6 + 0.9 * f);
    s.alb = lerp(s.alb, 0.13, saturate(f * 2.4 - 1.75) * 0.7);
    s.rough = 0.62;
    s.metal = 0.10;
    s.coat = 0;
    N = normalize(N + (n9 - 0.5) * 0.5);
  } else if (id == 25) {
    float3 c = s.alb * (0.75 + 0.5 * n9.r);
    if (d.y > 0.5) {
      float2 p = q2 / 0.0052, r = float2(1, 1.732), h = r * 0.5, a1 = p - r * floor(p / r) - h,
             a2 = (p - h) - r * floor((p - h) / r) - h, g = dot(a1, a1) < dot(a2, a2) ? a1 : a2;
      g = abs(g);
      float e = 0.5 - max(dot(g, normalize(r)), g.x),
            wl = 1 - smoothstep(0.05, 0.05 + max(0.06, fw * 260), e);
      wl = lerp(0.36, wl, saturate(1.6 - fw * 420));
      s.alb = lerp(0.010, c, wl);
      ao *= lerp(0.5, 1, wl);
    } else {
      float t = frac(dot(lp, float3(0.71, 0.37, 0.60)) / 0.0045),
            wl = lerp(0.55, abs(t - 0.5) * 2, saturate(1.6 - fw * 420));
      s.alb = c * lerp(0.18, 1.0, wl) * lerp(1, 0.55, abs(d.w - 0.5));
    }
    s.rough = 0.85;
    s.metal = 0;
    s.coat = 0;
  } else if (id == 26) {
    s.alb = d.w > 0.955 ? float3(0.36, 0.27, 0.07) : 0.018 + 0.040 * frac(d.w * 7.7);
    s.rough = 0.42;
    s.metal = 0.15;
    s.coat = 0;
  } else if (id == 27) {
    s.alb = 0.017 + 0.012 * w.k + 0.020 * saturate(n3.g * 1.6 - 0.6);
    s.rough = 0.55 + 0.2 * n9.r;
    s.metal = 0.08;
    s.coat = 0.05;
    N = normalize(N + tl * 0.18);
  } else if (id == 28) {
    float v = lp.y / 0.0095, fin = abs(frac(lp.x / 0.0021) - 0.5) * 2,
          tb = smoothstep(0.62, 0.74, abs(frac(v) - 0.5) * 2), bentF = smoothstep(0.50, 0.62, nn),
          far_ = saturate(1.5 - fw * 700);
    float m = lerp(lerp(0.35, smoothstep(0.35, 0.7, fin), far_), 0.8, bentF * 0.7);
    s.alb = lerp(0.010, float3(0.30, 0.30, 0.31), max(m * 0.7, tb)) * (0.55 + 0.6 * n3.b);
    s.metal = 0.7;
    s.rough = 0.48;
    s.coat = 0;
    ao *= lerp(0.6, 1, max(m, tb));
  } else if (id == 29) {
    N = normalize(N + (n9 - 0.5) * 0.7 + (nS(q2 * 19).rgb - 0.5) * 0.5);
    s.alb = float3(0.70, 0.50, 0.24) * (0.7 + 0.4 * n3.r);
    s.metal = 1;
    s.rough = 0.32;
    s.coat = 0;
  } else if (id == 20 || id == 14) {
    N = normalize(N + (n9 - 0.5) * 0.25 * d.y);
    if (id == 20) s.alb *= lerp(1, float3(0.42, 0.46, 0.50) * (0.5 + n3.r), d.y);
  }
  if (id >= 24)
    bnc = (0.030 + 0.030 * saturate(0.5 - 0.5 * N.y) + s.alb.g * 0.45) * smoothstep(0.95, 0.55, lp.y) * ao;
  else if (id <= 4)
    bnc *= lerp(0.6, 1, ao); // light that the road sends back
}
POut carDmgPS(DO i, bool f : SV_IsFrontFace) {
  dmgD = i.d;
  dmgFront =
      f ==
      (refl >
       0); /* the model turns the other way round than Direct3D expects, the mirrored picture turns it back */
  return carPS(i.b);
}
