// Cars: paint with flakes and clear coat, carbon weave, stickers, tyres, brakes, dirt and rain. Included by
// scene.hlsl.
float4 wildAt(float2 q);
float ih(int2 c, int s); // where grass grows, random numbers: both in scene.hlsl
struct Part {
  float4 m0, m1, m2, p0, p1, p2;
  uint4 id;
};
struct CarI {
  float4 pri, sec, stripe, misc, acc, info, fwd, up;
}; // pri.w metal flake, sec.w driver 0/1 + 0.4 * share of the race that is over (dirt), stripe tyre colour,
   // .w speed m/s; misc: disc heat, tail light, ghost, damage; acc.w tyre 0 slick 1 inter 2 wet; info:
   // layout, race number, satin 0..1, wheel turn during one exposure
StructuredBuffer<Part> parts : register(t0);
StructuredBuffer<CarI> cars : register(t1);
Texture2DArray<float2> patT : register(t32);
Texture2DArray<float> matT : register(t33);
Texture2D<float2> nrmT : register(t34);
Texture2D<float> cavT : register(t35);
Texture2D<uint> slotT : register(t36);
Texture2D<float> logoT : register(t37);
Texture2DArray<float2> tyreT : register(t38);
struct Dec {
  float4 a, b, c;
};
StructuredBuffer<Dec> decs : register(t39);
cbuffer Draw : register(b1) {
  uint baseI;
  uint3 dpad;
  float4x4 LVP;
};
struct CV {
  float3 p : POSITION;
  float4 n : NORMAL;
  float2 uv : TEXCOORD;
  float4 c : COLOR;
  uint4 m : MAT;
};
struct CO {
  float4 sv : SV_Position;
  float3 p : P;
  float3 n : N;
  float2 uv : U;
  float4 c : C;
  nointerpolation uint4 m : M;
  nointerpolation uint2 car : K;
  float4 cc : CC;
  float4 pc : PC;
  float3 lp : LP;
  float3 on : ON;
  float ct : CT;
  float clip : SV_ClipDistance0;
};
// the driver's hands and sleeves turn with the steering wheel (up.w = its angle), tyres are pressed flat
// where they stand
void turnHands(uint id, float a, inout float3 p, inout float3 n) {
  if ((id != 16 && id != 9) || abs(a) < 1e-4 || p.x < -0.10) return;
  a *= id == 16 ? 1 : smoothstep(-0.10, 0.09, p.x) * smoothstep(0.40, 0.50, p.y);
  const float3 O = float3(0.161, 0.595, 0), A = normalize(float3(-0.113, 0.041, 0));
  float s, c;
  sincos(a, s, c);
  float3 r = p - O;
  p = O + r * c + cross(A, r) * s + A * dot(A, r) * (1 - c);
  n = n * c + cross(A, n) * s + A * dot(A, n) * (1 - c);
}
float3 squash(uint id, Part q, float3 p, float nz, float v, out float ct) {
  ct = 1;
  if (id != 5 && id != 6) return 0;
  float3 axle = float3(q.m0.z, q.m1.z, q.m2.z), up = normalize(cross(axle, cars[q.id.x].fwd.xyz)),
         c = float3(q.m0.w, q.m1.w, q.m2.w);
  float e = dot(p - c, up) + 0.36;
  ct = e;
  if (e > 0.25) return 0;
  float d = max(e - 0.015 * exp(-e / 0.065), 0.0005) - e;
  ct = e + d;
  return up * d +
         (id == 5 ? axle * (nz > 0 ? 1 : -1) * 0.015 * sin(3.1416 * saturate(v)) * exp(-e / 0.06) : 0);
}
// wheels hold three designs, each team shows one: flat covers, split spokes or pairs of spokes. Pieces of the
// other two shrink to a point. m.w: bits 4 to 6 = whose piece, bits 0 to 3 = 1 front, 2 spoke or hub, 4 cover
bool folded(uint4 m, uint ci) {
  return m.x == 13 && m.w > 15 && !((m.w >> 4) & (1u << (uint)fmod(cars[ci].info.x, 3)));
}
CO carVS(CV v, uint i : SV_InstanceID) {
  Part q = parts[baseI + i];
  CO o;
  if (folded(v.m, q.id.x)) v.p = 0;
  if (v.m.x == 13) v.m.w &= 15;
  float3 n = v.n.xyz * 2 - 1;
  turnHands(v.m.x, cars[q.id.x].up.w, v.p, n);
  float4 h = float4(v.p, 1);
  precise float3 wp = float3(dot(q.m0, h), dot(q.m1, h), dot(q.m2, h));
  float3 pp = float3(dot(q.p0, h), dot(q.p1, h), dot(q.p2, h)), sq = squash(v.m.x, q, wp, n.z, v.uv.y, o.ct);
  wp += sq;
  pp += sq;
  o.p = wp;
  o.n = float3(dot(q.m0.xyz, n), dot(q.m1.xyz, n), dot(q.m2.xyz, n));
  o.uv = v.uv;
  o.c = v.c;
  o.m = v.m;
  o.car = q.id.xy;
  o.lp = v.p;
  o.on = n;
  o.clip = refl > 0 ? o.p.y - 0.004 : 1;
  precise float4 sv = mul(float4(wp, 1), VP);
  o.sv = sv;
  o.cc = mul(float4(o.p, 1), VPn);
  o.pc = mul(float4(pp, 1), prevVP);
  return o;
}
// the first pass over the cars in the main picture only fills in the depth: same sums for the place, nothing
// else ("precise" keeps both results equal to the last digit)
float4 carDepthVS(CV v, uint i : SV_InstanceID) : SV_Position {
  Part q = parts[baseI + i];
  if (folded(v.m, q.id.x)) v.p = 0;
  float3 n = v.n.xyz * 2 - 1;
  turnHands(v.m.x, cars[q.id.x].up.w, v.p, n);
  float4 h = float4(v.p, 1);
  precise float3 p = float3(dot(q.m0, h), dot(q.m1, h), dot(q.m2, h));
  float ct;
  p += squash(v.m.x, q, p, n.z, v.uv.y, ct);
  precise float4 sv = mul(float4(p, 1), VP);
  return sv;
}
float4 carShadowVS(CV v, uint i : SV_InstanceID) : SV_Position {
  Part q = parts[baseI + i];
  if (folded(v.m, q.id.x)) v.p = 0;
  float4 h = float4(v.p, 1);
  return mul(float4(dot(q.m0, h), dot(q.m1, h), dot(q.m2, h), 1), LVP);
}
// noise with plain filtering: the sharper filter of sWrap costs four times as much and nobody sees it here
float4 nS(float2 uv) {
  float2 a = ddx(uv), b = ddy(uv);
  return noiseT.SampleLevel(sWrap, uv, max(0, 0.5 * log2(max(dot(a, a), dot(b, b)) * 262144.0 + 1e-9)));
}
#define ROADB 1.5  // strength of the road's mirror picture low on the body
#define TRD_K 0.58 // brightness of the tread
#define DIRTL 11   // layer of car_pat.dds with the dirt, after the eleven team layouts
float lum(float3 c) {
  return dot(c, float3(0.3, 0.59, 0.11));
}
// tilt a normal by the slope of a height map given in surface units, no tangents needed
float3 bump(float3 N, float3 px, float3 py, float2 g, float2 dx, float2 dy) {
  float3 r1 = cross(py, N), r2 = cross(N, px);
  float det = dot(px, r1);
  return normalize(abs(det) * N - sign(det) * (dot(g, dx) * r1 + dot(g, dy) * r2));
}
float2 plane2(float3 p, float3 n, out float3 t, out float3 b) {
  float3 a = abs(n);
  if (a.y >= max(a.x, a.z)) {
    t = float3(1, 0, 0);
    b = float3(0, 0, 1);
    return p.xz;
  }
  if (a.z >= a.x) {
    t = float3(1, 0, 0);
    b = float3(0, 1, 0);
    return p.xy;
  }
  t = float3(0, 0, 1);
  b = float3(0, 1, 0);
  return p.zy;
}
struct Weave {
  float k;
  float2 tilt;
};
// 2 x 2 twill, tows 2.6 mm wide laid at 45 degrees
Weave weave(float2 p, float fw) {
  float2 q = float2(p.x + p.y, p.x - p.y) * 272;
  float2 c = floor(q), f = frac(q) - 0.5;
  float o = frac((c.x + c.y) * 0.25) < 0.5 ? 1 : 0;
  float vis = saturate(1.5 - fw * 420);
  Weave w;
  float e = o > 0.5 ? f.x : f.y;
  w.k = lerp(0.5, o, vis);
  w.tilt = (o > 0.5 ? float2(f.x, 0) : float2(0, f.y)) * vis;
  return w;
}
float drop(float2 p, float seed, out float2 g) {
  float2 c = floor(p), f = frac(p) - 0.5;
  float h = hash(c + seed), h2 = hash(c.yx + seed * 3.1 + 7);
  f -= (float2(h, h2) - 0.5) * 0.5;
  float r = 0.10 + 0.26 * h * h2, d = length(f);
  g = 0;
  if (d > r || h2 < 0.25) return 0;
  g = f / r;
  return 1;
}
float digit(float4 rc, float2 l, float d, float2 gx, float2 gy) {
  return all(l > 0) && all(l < 1)
             ? logoT.SampleGrad(sWrap, rc.xy + float2(d + l.x, l.y) * rc.zw, gx * rc.zw, gy * rc.zw)
             : 0;
}
float speck(float2 p, float fw) {
  float2 c = floor(p);
  float h = hash(c);
  if (h < 0.94) return 0;
  float h2 = hash(c + 3), h3 = hash(c.yx + 11);
  float2 f = (frac(p) - 0.5 - (float2(h2, h3) - 0.5) * 0.4) * float2(0.55 + 0.5 * h3, 1.1);
  return smoothstep(0.30, 0.12, length(f) + (1 - h2 * h2) * 0.16) * (0.35 + 0.65 * h3);
} // small smeared spots, drawn out along the car
static const float4
    RIMC[11] = {float4(0.055, 0.055, 0.058, 0.3), float4(0.060, 0.061, 0.066, 0.4),
                float4(0.215, 0.215, 0.220, 0.5), float4(0.075, 0.075, 0.080, 0.4),
                float4(0.165, 0.104, 0.045, 0.5), float4(0.022, 0.022, 0.024, 0.2),
                float4(0.055, 0.055, 0.058, 0.3), float4(0.260, 0.258, 0.250, 0.5),
                float4(0.190, 0.128, 0.046, 0.5), float4(0.070, 0.070, 0.074, 0.4),
                float4(0.036, 0.037, 0.040, 0.3)}; // colour of the rims team by team, .w = share of metal
#define KC                                                                                                   \
  cars[i.car.x] // read again where needed: kept in registers the whole time it makes the shader several times
                // slower
// A player's own livery, laid over the team colours the way the site does it: right side, left side or top of
// the sheet, whichever way the surface faces (dither instead of a double picture where it turns). q =
// CarI.fwd.w: 1 + layer + 32 * race numbers (0 none, 1 dark, 2 white; fin right + 3 * fin left + 9 * nose) +
// 864 * side of the rear wing to turn round (1 facing forward, 2 facing back). Sharp borders, printable
// colours: src/livery.h. Kept small on purpose, carPS has no registers to spare. K and B: the texture
// src/livery.h makes holds our own car, 340 pixels per metre, right side, left side and top; the way from the
// site's sheet to our car is worked out there. The belly under the pods goes with the side.
Texture2DArray livT : register(t50);
void livPaint(uint q, CO i, uint aux, float3 on, inout float3 c, inout float ink, inout float3 inkC,
              inout float carb, inout float flake) {
  float3 p = i.lp + (i.car.y == 1 ? float3(-3.089, 1.018, 0) : 0),
         a = pow(abs(on) * float3(1, on.y < 0 ? 0.6 : 1, 1), 3);
  bool top = a.y > (a.y + a.z) * lerp(0.36, 0.64, ignT(i.sv.xy, 0.754878)), left = on.z < 0;
  float3 K = float3(0.166016, 0.241477, 0.241477) * float3(left && !top ? -1 : 1, 1, 1),
         B = float3(left && !top ? 0.443016 : 0.556984,
                    top    ? 0.75
                    : left ? 0.505881
                           : 0.255881,
                    0);
  if (top && p.x < -2.6 && q / 864 == (on.x + on.y > 0 ? 1 : 2))
    K.z = -K.z; // words on the rear wing read the right way round from both sides
  float3 x = ddx(i.lp) * K, y = ddy(i.lp) * K;
  float4 v =
      livT.SampleGrad(sWrap, float3(p.x * K.x + B.x, B.y + (top ? p.z * K.z : -p.y * K.y), (q & 31) - 1),
                      float2(x.x, top ? x.z : -x.y), float2(y.x, top ? y.z : -y.y));
  uint n = abs(p.x - 1.85) < 0.125 && abs(p.z) < 0.115 && on.y > 0.7               ? 9
           : abs(p.x + 1.57) < 0.11 && abs(p.y - 0.838) < 0.075 && abs(on.z) > 0.7 ? (left ? 3 : 1)
                                                                                   : 0;
  n = n ? (q >> 5) / n % 3 : 0;
  c = c * (1 - v.a) + v.rgb;
  if (n)
    inkC = (v.a < 0.5 ? lum(c) > 0.22 : n == 1) ? 0.013 : 0.78;
  else
    ink = 0;
  flake *= 1 - 0.65 * v.a; // the call puts the plain team colour into c: no pattern and no sponsor of ours on
                           // a player's design, only the race number
  carb = aux == 1 ? 0 : saturate((matT.Sample(sWrap, float3(i.uv, 0)) - 0.5) * 6 + 0.5);
  if (abs(p.x + 1.6) < 0.4 && abs(p.z) > 0.25)
    carb *= saturate((max(0.5025 + p.x * 0.25, -1.51 - p.x * 0.9) - p.y) * 150 +
                     0.5); /* paint reaches further down at the tail of the pod, or the carbon cuts rows of
                              letters in half */
} // bare carbon stays only along the floor, not where one of our own team layouts wants it
#define right cross(KC.fwd.xyz, KC.up.xyz)
#ifdef CAR_DMG // broken parts, see cardmg.hlsl
static float4 dmgD = 0;
static bool dmgFront = true;
void dmgLook(uint id, float3 lp, float3 on, float2 q2, float fw, uint ci, inout Surf s, inout float3 N,
             inout float ao);
#endif
POut carPS(CO i) {
  eFull = envK;
  f90K = 1;
  envSat = 0.80;
  coatF = 0.075;
  coatS = 0.65;
  shN = 0.35;
  bnc = 0;
  float cdK = 0;
  {
    float3 gn = normalize(i.n);
    coatW = 2 * max(length(ddx(gn)), length(ddy(gn))) + 1e-4;
  }
  coatA = lerp(0.012, 0.42,
               saturate(cloud * 1.6) * (1 - lampOn)); /* a hidden sun leaves no hard spot on the paint */
  CarI k = cars[i.car.x];
  Surf s;
  s.p = i.p;
  float3 vd = cam - i.p, V = normalize(vd);
  float3 N = normalize(i.n);
  float3 px = ddx(i.p), py = ddy(i.p);
  float2 dx = ddx(i.uv), dy = ddy(i.uv);
  float fw = max(length(px), length(py));
  bool cheap = refl > 0, close = !cheap && fw < 0.006;
  float3 lp = i.lp, on = normalize(i.on);
  float edgeN = smoothstep(0.20, 0.55, length(fwidth(i.n)));
  {
    float3 Ng = cross(px, py);
    if (dot(Ng, V) < 0) Ng = -Ng;
    if (dot(N, Ng) < 0) N = -N;
    float q_ = dot(N, V);
    if (q_ < 0.02) N = normalize(N + V * (0.02 - q_));
  } // only real back faces turn round; on an outline the smooth normal is just held at the horizon, or single
    // pixels there would go dark
  uint id = i.m.x, aux = i.m.w;
  float seal = 0;
  if (id == 10) { /* the visor is cut out of the helmet here, so its edge stays a clean line */
    float an = atan2(abs(lp.z), lp.x + 0.325),
          a_ = max(lp.y - (0.7785 - 0.004 * an * an), 0.6900 + 0.012 * an * an - lp.y),
          b_ = (an - 1.72) * 0.11, h_ = saturate(0.5 + 0.5 * (a_ - b_) / 0.030),
          f_ = lerp(b_, a_, h_) + 0.030 * h_ * (1 - h_), wv_ = max(fwidth(lp.y), 2e-4);
    if (lp.x + 0.25 > -0.10) {
      if (f_ < 0) id = 11;
      seal = 1 - smoothstep(-0.6, 0.6, (abs(f_) - 0.0018) / wv_);
    }
  }
  float ao = i.c.a;
  s.alb = pow(abs(i.c.rgb), 2.2);
  s.rough = i.m.y / 255.0;
  s.metal = i.m.z / 255.0;
  s.coat = 0;
  s.emi = 0;
  float carb = 0, dirtK = 1, flake = 0;
  float2 q2;
  {
    float3 t_, b_;
    q2 = plane2(lp, on, t_, b_);
  }
  bool body = i.car.y < 2;
  float3 nz = nS(q2 * 1.7 + 0.13).rgb;
  float2 wo =
      float2(hash(float2(i.car.x * 3.1 + 1.7, i.car.y * 5.3 + 0.4)),
             hash(float2(i.car.y * 7.9 + 2.2, i.car.x * 1.3 + 5.1))); /* no two wheels are marked alike */
  if (id == 1 || id == 10 || id == 4) {                               // painted surfaces
    float3 A = KC.pri.rgb, B = KC.sec.rgb, C = KC.acc.rgb;
    flake = KC.pri.w;
    float ink = 0;
    float3 inkC = 0;
    if (id == 10) {
      flake = 0.15;
      if (KC.sec.w > 0.5) {
        A = lum(KC.pri.rgb) > 0.3 ? float3(0.012, 0.014, 0.022) : float3(0.76, 0.76, 0.75);
        B = KC.pri.rgb;
      } else {
        A = KC.pri.rgb;
        B = lum(KC.pri.rgb) > 0.25 ? float3(0.012, 0.014, 0.022) : float3(0.76, 0.76, 0.75);
      }
    }
    float3 c = A;
    if (id == 4)
      c = aux == 0   ? A
          : aux == 1 ? B
          : aux == 2 ? C
          : aux == 3 ? float3(0.75, 0.75, 0.74)
                     : (KC.sec.w > 0.5 ? float3(0.75, 0.52, 0.02) : float3(0.02, 0.02, 0.022));
    else {
      float3 uvl = float3(i.uv, KC.info.x);
      float w = clamp(max(length(dx), length(dy)) * 1024, 0.12, 8);
      w *= 1.35; /* a paint edge as soft as a lens draws it */
      float2 pt = saturate((patT.Sample(sWrap, uvl) - 0.5) * 12 / w + 0.5);
      if (id == 1) {
        carb = saturate((matT.Sample(sWrap, uvl) - 0.5) * 12 / w + 0.5);
        if (aux == 1 && fmod(KC.info.x, 2) < 1)
          carb = 1; /* half the teams leave the lowest wing element bare */
      }
      c = lerp(lerp(A, B, pt.x), C, pt.y);
      uint sl = slotT.Load(int3(i.uv * 512, 0));
      [branch] if (sl > 0 && fw < 0.05) {
        Dec d = decs[(uint)KC.info.x * 96 + sl];
        float2 e = i.uv - d.a.xy;
        float2x2 M = float2x2(d.a.zw, d.b.xy);
        float2 l = mul(M, e) + 0.5, gx = mul(M, dx) * 1.45, gy = mul(M, dy) * 1.45;
        if (d.c.w > 0.5) {
          float n = KC.info.y;
          bool two = n > 9.5;
          l.x = l.x * 2 - (two ? 0 : 0.5);
          gx.x *= 2;
          gy.x *= 2;
          float dg = two ? (l.x < 1 ? floor(n / 10) : fmod(n, 10)) : n;
          if (two && l.x >= 1) l.x -= 1;
          ink = digit(float4(d.b.zw, d.c.xy), l, dg, gx, gy);
        } else if (all(l > 0) && all(l < 1))
          ink = logoT.SampleGrad(sWrap, d.b.zw + l * d.c.xy, gx * d.c.xy, gy * d.c.xy);
        float2 st = float2(M._22, -M._21) / (M._11 * M._22 - M._12 * M._21) * 0.36;
        float cw = 9, cd = 9;
        [unroll] for (int j = -1; j <= 1; j++) {
          float3 uc = float3(d.a.xy + st * j * (d.c.w > 0.5 ? 0.4 : 1), KC.info.x);
          float2 pm = step(0.5, patT.SampleLevel(sWrap, uc, 2));
          float3 mid = lerp(lerp(A, B, pm.x), C, pm.y);
          if (id == 1 && matT.SampleLevel(sWrap, uc, 2) > 0.5) mid = 0.02;
          float q = sqrt(lum(mid));
          cw = min(cw, abs(0.885 - q));
          cd = min(cd, abs(0.115 - q));
        } /* one ink for a whole sticker: the one that reads better over the paint at its start, middle and
             end */
        inkC = cd > cw * 1.35 ? float3(0.012, 0.013, 0.018) : float3(0.78, 0.78, 0.77);
        if (d.c.z > 4.5)
          inkC = float3(0.72, 0.42, 0.01);
        else if (d.c.z > 3.5)
          inkC = float3(0.50, 0.015, 0.012);
        else if (d.c.z > 2.5)
          inkC = 0.012;
        else if (d.c.z > 1.5)
          inkC = 0.78;
        else if (d.c.z > 0.5)
          inkC = C;
      }
    }
    [branch] if (k.fwd.w > 0.5 && id == 1) {
      c = A;
      livPaint((uint)k.fwd.w, i, aux, on, c, ink, inkC, carb, flake);
    }
    float satin = k.info.z;
    {
      float mx = max(max(c.r, c.g), max(c.b, 1e-3));
      c *= pow(saturate(c / mx), 0.24) * (1 + 0.16 * (nz.g - 0.5)) *
           lerp(1.05, 0.80 - 0.20 * smoothstep(0.35, 0.8, lum(c)), pow(1 - saturate(dot(N, V)), 1.5));
    } /* a deep colour layer under the varnish: purer than on screen, its tone wanders a little and it darkens
         towards the outline */
    s.alb = lerp(c, inkC, ink);
    s.alb *= 1 - 0.26 * smoothstep(0.35, 0.80, lum(s.alb));
    s.alb *= min(
        1, 0.56 / max(max(s.alb.r, s.alb.g), max(s.alb.b, 1e-3))); /* race paint is never as white as paper */
    float gap = 0, rim_ = 0;
    if (id == 1 && i.c.b > 0.5) { // front wing: corner colour holds the metres to the trailing edge and to
                                  // the nose of each element
      float dT = i.c.r * 0.2, dL = i.c.g * 0.2;
      float2 wgA = max(float2(fwidth(i.c.r), fwidth(i.c.g)) * 0.2, 2e-4);
      rim_ = max(1 - smoothstep(-0.6, 0.6, (dL - 0.010) / wgA.y),
                 1 - smoothstep(-0.6, 0.6, (dT - 0.006) / wgA.x));
      if (i.c.b > 0.9) {
        float c_ = -dot(sunDir, KC.fwd.xyz) / max(dot(sunDir, KC.up.xyz), 0.08),
              len = 0.017 +
                    clamp(c_ * 0.065 - 0.085, 0, 0.11); /* hard shadow of the next flap; it reaches further
                                                           forward when a low sun stands behind the car */
        gap = 1 - smoothstep(-0.6, 0.6, (dT - len) / max(wgA.x, 0.0012));
        ao *= 1 - 0.55 * exp(-dT / 0.020);
      }
      carb = max(carb, rim_);
      ink *= 1 - rim_;
    }
    s.metal = flake * (1 - ink) * 0.30;
    s.rough = lerp(0.46, 0.52, satin);
    s.coat = lerp(1.0, 0.75, satin) * (0.72 + 0.50 * nz.r);
    coatL = lerp(0.12, 0.34, satin);
        /* the picture of the surroundings is too coarse for a perfect mirror on a flat panel close by */ /* above
                                                                                                             1: a thick polished coat that mirrors a little more than plain varnish */
    flake *= 1 - ink;
    carb *= 1 - ink;
    if (id == 10) s.coat = 1;
    s.alb *= 1 - gap * 0.80;
    s.coat *= 1 - gap * 0.8;
    ao *= 1 - gap * 0.6;
    if (id == 1 && lp.x > 1.90 && lp.y < 0.45)
      s.p += N * 0.05; /* the shadow in a wing slot is worked out above, because the shadow map is too coarse
                          for a 2 cm step */
    {
      float3 wv = noiseT.SampleLevel(sWrap, q2 * 0.8 + 0.31, 4).rgb - 0.5;
      N = normalize(N + (wv - dot(wv, N) * N) * 0.045);
    } // hand-laid panels are never perfectly flat
    [branch] if (!cheap && fw < 0.014 && id != 4) {
      float2 g = (nrmT.SampleBias(sWrap, i.uv, 0.6) - 0.5) * 1.6 * saturate(1.45 - fw * 95);
      float cv = cavT.Sample(sWrap, i.uv);
      float2 sc = 4096 / 740.0;
      N = bump(N, px, py, g, dx * sc, dy * sc);
      float lk = saturate(1.45 - fw * 95), dk = saturate(1 - cv * 2) * lk, mt = saturate(cv * 2 - 1) * lk;
      s.alb *= 1 - dk * 0.88;
      ao *= 1 - dk * 0.75;
      s.coat *= 1 - dk;
      if (mt > 0.1) {
        s.alb = lerp(s.alb, 0.15, mt);
        s.metal = lerp(s.metal, 0.6, mt);
        s.rough = lerp(s.rough, 0.55, mt);
        s.coat *= 1 - mt;
        carb *= 1 - mt;
      }
    }
    if (close) {
      float3 pe = nS(q2 * 11).rgb - 0.5;
      N = normalize(N + (pe - dot(pe, N) * N) * 0.010 * saturate(1.3 - fw * 500));
    } // slight orange peel
  } else if (id == 2)
    carb = 1;
  else if (id == 3) {
    carb = 1;
  }
  if ((id == 2 || id == 14) && body && lp.x > 1.90 && lp.y < 0.45) s.p += N * 0.05;
  if (carb > 0) {
    float3 tt, bb;
    plane2(lp, on, tt, bb);
    Weave w = weave(q2, fw);
    float3 T = w.k > 0.5 ? tt + bb : tt - bb;
    T = normalize(KC.fwd.xyz * T.x + KC.up.xyz * T.y + right * T.z);
    float an = 1 - abs(dot(T, V));
    float3 cc = 0.010 + 0.022 * an * an;
    cc *= 0.8 + 0.4 * nz.g;
    bool sat = id == 3;
    s.alb = lerp(s.alb, cc, carb);
    s.metal = lerp(s.metal, 0.25, carb);
    s.rough = lerp(s.rough, 0.38, carb);
    s.coat = lerp(s.coat, sat ? 0.08 : 0.85, carb);
    if (sat) {
      s.rough = 0.58;
      s.metal = 0.40;
      s.alb *= 0.85;
      f90K = 0.20;
    }
    if (body && lp.x > 1.90 && lp.y < 0.45) {
      s.coat *= 1 - 0.72 * carb;
      s.rough = lerp(s.rough, 0.50, carb);
      f90K = lerp(f90K, 0.35, carb);
    } /* wings carry matt carbon */
    flake *= 1 - carb;
    float3 tl = tt * w.tilt.x + bb * w.tilt.y;
    N = normalize(N + (KC.fwd.xyz * tl.x + KC.up.xyz * tl.y + right * tl.z) * 0.10 * carb);
  }
  if (flake > 0.01 && close) {
    float2 fp = q2 * 1500;
    float2 h2 = float2(hash(floor(fp)), hash(floor(fp) + 17));
    float vis = saturate(1.2 - fw * 1100);
    float3 H = normalize(V + sunDir);
    float3 fn = normalize(N + (float3(h2.x, h2.y, frac(h2.x * 7.3)) - 0.5) * 0.55);
    s.alb *= 1 + vis * flake * (pow(saturate(dot(fn, H)), 60) * 2.2 + (h2.x - 0.5) * 0.35);
  }
  if (id == 5) { // tyre side wall. Scuffs, dust and rubbed off print come from the tyre picture (layer 7)
    float inner = aux >= 2 ? 1 : 0;
    float sg = on.z > 0 ? -1 : 1, b = KC.info.w * 2, jt = ignT(i.sv.xy, 0.754878);
    float2 uv = float2(i.uv.x * sg * 2, i.uv.y), gx = float2(dx.x * 2 * sg, dx.y),
           gy = float2(dy.x * 2 * sg, dy.y);
    float2 pr = 0;
    [unroll] for (int j = 0; j < 4; j++) pr +=
        tyreT.SampleGrad(sWrap, float3(uv.x + (j + jt - 2) * 0.25 * b, uv.y, 0), gx, gy);
    pr /= 4;
    float bl = saturate(1 - b * 20), v = uv.y;
    float2 wr =
        lerp(float2(0.34, 0.86), tyreT.Sample(sWrap, float3(i.uv + float2(wo.x, 0), 7)), 0.4 + 0.6 * bl);
    s.alb = lerp(float3(0.0115, 0.0112, 0.0108), float3(0.050, 0.047, 0.042), wr.x * 0.62);
    f90K = 0.15;
    f0K = 0.45;
    s.rough = 0.78 + 0.15 * wr.x;
    if (inner < 0.5) {
      float p_ = lerp(tyreT.SampleLevel(sWrap, float3(uv, 0), 5.4).x, pr.x, bl) *
                 lerp(0.35, 1, wr.y); /* a turning wheel smears words and bars into one wide soft band */
      s.alb = lerp(
          s.alb, lerp(KC.stripe.rgb * (0.46 + 0.28 * wr.y), float3(0.070, 0.062, 0.050), 0.14 + 0.42 * wr.x),
          p_ * 0.90);
      s.alb = lerp(s.alb, 0.40, pr.y * wr.y);
    }
    if (close && bl > 0) {
      float2 g = (tyreT.SampleGrad(sWrap, float3(uv, 1), gx, gy) - 0.5) * 2.2;
      float2 me = float2(3.1416 * 0.30, 0.113);
      N = bump(N, px, py, g * 0.42 * bl, gx * me, gy * me);
    }
    dirtK = 0;
  } else if (id == 6) { // tread: scrubbed bands, graining, fine lines and stuck rubber from the tyre picture,
                        // layer 5 sharp and layer 6 as the turning wheel blurs it
    float b = KC.info.w, bl = saturate(1 - b * 26), a = abs(i.uv.y * 2 - 1);
    float2 uv = float2(i.uv.x + wo.x, wo.y > 0.5 ? i.uv.y : 1 - i.uv.y);
    float2 T = lerp(tyreT.Sample(sWrap, float3(uv, 6)), tyreT.Sample(sWrap, float3(uv, 5)), bl);
    float al = 0.1 + 0.2 * T.x * lerp(0.94, 1.06, frac(wo.x * 7.3 + wo.y)); /* no two wheels are worn alike */
    s.alb = al * al * TRD_K * float3(1.01, 1, 0.985);
    s.rough = 0.50 + 0.42 * T.y;
    f90K = 0.12;
    f0K = 0.36; /* matt: torn rubber returns far less than a smooth surface */
    if (close && bl > 0) {
      float hx = ddx(T.x), hy = ddy(T.x);
      float3 r1 = cross(py, N), r2 = cross(N, px);
      float de = dot(px, r1);
      N = normalize(abs(de) * N - sign(de) * (hx * r1 + hy * r2) * 0.0024 * bl);
    }
    if (KC.acc.w > 0.5) {
      float2 tu = float2(i.uv.x * 3, i.uv.y);
      float2 gx = float2(dx.x * 3, dx.y), gy = float2(dy.x * 3, dy.y);
      float2 g0 = 0;
      float jt = ignT(i.sv.xy, 0.754878);
      [unroll] for (int j = 0; j < 4; j++) g0 +=
          tyreT.SampleGrad(sWrap, float3(tu.x + (j + jt - 2) * 0.75 * b, tu.y, 2), gx, gy);
      g0 /= 4;
      float g = KC.acc.w > 1.5 ? g0.x : g0.y;
      s.alb *= 1 - 0.7 * g;
      ao *= 1 - 0.6 * g;
      s.rough = lerp(s.rough, 0.95, g);
    }
    dirtK = 0;
  } else if (id == 7) { // carbon brake disc: dark, a dull glow only after hard braking
    float v = i.uv.y, h = KC.misc.x;
    float ring = nS(float2(0.3, v * 1.6)).b;
    s.alb = lerp(0.022, 0.050, ring);
    s.metal = 0;
    s.rough = lerp(0.30, 0.46, ring);
    if (abs(on.z) < 0.6) {
      float2 c = float2(i.uv.x * 150, lp.z * 190);
      c.x += 0.5 * fmod(floor(abs(c.y)), 2);
      float hole = smoothstep(0.36, 0.28, length(frac(c) - 0.5));
      s.alb *= 1 - 0.9 * hole * saturate(1 - KC.info.w * 40);
    }
    s.emi = float3(1, 0.075, 0.006) * pow(saturate(h), 4) * (0.55 + 0.75 * smoothstep(0.1, 0.8, v)) * 0.030;
    dirtK = 0;
  } else if (id == 8) { // tail lights: rows of small diodes under a red lens
    float2 c = frac(float2(lp.z, lp.y) * 125) - 0.5;
    float dot_ = lerp(0.35, smoothstep(0.45, 0.15, length(c)), saturate(1.4 - fw * 200));
    float on2 = aux == 1 ? saturate(KC.misc.y) * saturate(wet * 4 - 0.6) : KC.misc.y;
    s.alb = float3(0.10, 0.004, 0.004);
    s.rough = 0.25;
    s.coat = 1;
    s.emi = float3(1, 0.012, 0.010) * on2 * (aux == 1 ? 2.2 : lerp(1.6, 5.0, saturate(wet * 3))) * dot_;
    dirtK = 0.3;
  } else if (id == 9) {
    float2 w = q2 * 900;
    float wv = lerp(0.5, frac((floor(w.x) + floor(w.y)) * 0.5) * 2, saturate(1.3 - fw * 900));
    float3 c = aux == 1 ? KC.sec.rgb * 0.4 + 0.02
                        : lerp(KC.pri.rgb, KC.sec.rgb, step(0.5, frac(lp.x * 3.1 + 0.3))) * 0.62;
    f90K = 0.3;
    s.alb = c * (0.75 + 0.35 * wv) * (0.8 + 0.4 * nz.r);
    s.rough = 0.88;
    dirtK = 0;
  } else if (id == 11) {
    float3 t = KC.sec.w > 0.5 ? float3(0.42, 0.27, 0.09) : float3(0.07, 0.12, 0.22);
    float f = 1 - saturate(dot(N, V));
    s.alb = lerp(t, t.zxy * 1.2, f * 0.7) * 0.7;
    s.metal = 0.9;
    s.rough = 0.10;
    s.coat = 1;
    if (i.m.x == 10 ? lp.y > 0.7608 : i.uv.x > 0.80 && body) {
      s.alb = 0.012;
      s.metal = 0;
    }
    dirtK = 0.5;
  } else if (id == 12) {
    s.alb = 0.82;
    s.metal = 1;
    s.rough = 0.04;
    dirtK = 0.6;
  } else if (id == 13 &&
             aux >= 4) { // flat wheel cover: dark satin plate with ten air slots, marks and brake dust, all
                         // drawn in the tyre picture (this shader has no room left for more sums)
    float r = length(lp.xy), sg = on.z > 0 ? -1 : 1;
    float2 lx = ddx(lp.xy), ly = ddy(lp.xy), pu = float2(-lp.y, lp.x) * sg * 0.159155 / (r * r + 1e-5),
           pv = lp.xy * 6.25 / (r + 1e-4),
           cu = float2(atan2(lp.y, lp.x) * sg * 0.159155 + wo.x, (r - 0.04) * 6.25),
           gx = float2(dot(pu, lx), dot(pv, lx)), gy = float2(dot(pu, ly), dot(pv, ly));
    float fb = saturate(1.1 - KC.info.w * 34); /* from about 100 km/h on every mark and slot is a full ring */
    float2 ma = lerp(tyreT.SampleGrad(sWrap, float3(cu, 8), gx, gy),
                     tyreT.SampleGrad(sWrap, float3(cu, 3), gx, gy), fb),
           mb = lerp(tyreT.SampleGrad(sWrap, float3(cu, 9), gx, gy),
                     tyreT.SampleGrad(sWrap, float3(cu, 4), gx, gy), fb);
    float du = r < 0.042 ? 0.6 : mb.y;
    N = bump(N, px, py, -lp.xy * (r < 0.186 ? 0.9 : 0), lx, ly); /* slightly domed */
    s.alb = lerp(RIMC[(uint)KC.info.x].rgb * 0.8, float3(0.066, 0.057, 0.047), du * 0.60);
    s.alb = lerp(s.alb, (lum(KC.pri.rgb) > lum(KC.acc.rgb) ? KC.pri.rgb : KC.acc.rgb) * 0.72,
                 ma.y * (1 - 0.5 * du));
    s.alb = lerp(s.alb, 0.50, ma.x * (1 - 0.55 * du) * lerp(0.30, 1, fb));
    s.alb *= 1 - 0.94 * mb.x;
    s.rough = lerp(0.60, 0.88, du);
    s.metal = 0.15 * (1 - du);
    s.coat = 0;
    f90K = 0.30;
    ao *= 1 - 0.8 * mb.x;
    s.emi = float3(1, 0.075, 0.006) * pow(saturate(KC.misc.x), 4) * 0.012 * lerp(0.06, 1, saturate(lampOn)) *
            step(0.72, mb.x);
    dirtK = 0;
    bnc = (0.010 + s.alb.g * 0.45) * (1 - 0.8 * mb.x);
  } else if (id == 13) { // rim: matt paint or dull metal under a film of brake dust, thicker towards the hub
                         // and down in the barrel; the edge of the flange is scraped bare, but dull
    float r = length(lp.xy), lip = smoothstep(0.2358, 0.2370, r) * smoothstep(0.2428, 0.2414, r);
    float4 rc = RIMC[(uint)KC.info.x];
    float3 dn = nS(lp.xy * 4.3 + wo).rgb;
    float du = saturate((aux & 2 ? 0.06 : 0.42 * smoothstep(0.232, 0.222, r)) +
                        0.42 * smoothstep(0.17, 0.06, r) + 1.7 * (dn.r - 0.44));
    s.alb = lerp(rc.rgb * (0.80 + 0.40 * dn.g), 0.13 + 0.10 * dn.b, lip * 0.75);
    s.alb = lerp(s.alb, float3(0.040, 0.034, 0.029), du * 0.72);
    s.metal = lerp(rc.w, 0.4, lip) * (1 - 0.75 * du);
    s.rough = lerp(0.52, 0.86, du);
    f90K = 0.35;
    dirtK = 0;
    bnc = s.alb.g * 0.35 * i.c.a;
  } else if (id == 14) {
    s.alb *= 0.8 + 0.4 * nz.g;
    s.rough = saturate(s.rough + (nz.r - 0.5) * 0.2);
  } else if (id == 16) {
    float3 c = lerp(float3(0.020, 0.020, 0.024), KC.pri.rgb * 0.5, step(lp.x, 0.10));
    float2 w = q2 * 700;
    c *= 0.7 + 0.6 * lerp(0.5, frac((floor(w.x) + floor(w.y * 0.5)) * 0.5) * 2, saturate(1.3 - fw * 800));
    s.alb = c;
    s.rough = 0.9;
    dirtK = 0;
    f90K = 0.3;
  } else if (id == 17) {
    s.rough = 0.15;
    s.coat = 1;
    dirtK = 0;
    if (aux == 3) {
      float li = lp.z / 0.0074 + 7, rev = frac(KC.stripe.w / 13.5);
      s.emi = s.alb * (li < rev * 16 ? 3.0 : 0.02);
      s.alb *= 0.1;
    } else if (aux == 2) {
      float2 up2 = float2(0.341, 0.94);
      float t = dot(i.car.y == 2 ? lp.xy : lp.xy - float2(0.161, 0.595), up2) - 0.014;
      float2 u = float2((lp.z + 0.05) / 0.10, (0.028 - t) / 0.056), ux = ddx(u), uy = ddy(u);
      s.alb = 0.01;
      float3 e = float3(0.004, 0.005, 0.007);
      Dec d = decs[(uint)KC.info.x * 96];
      float4 rc = float4(d.b.zw, d.c.xy);
      float v = KC.stripe.w, gear = clamp(floor(v / 11.5) + 1, 1, 8);
      float2 l = (u - float2(0.41, 0.20)) / float2(0.18, 0.52);
      e += digit(rc, l, gear, ux / float2(0.18, 0.52), uy / float2(0.18, 0.52)) * float3(1, 0.85, 0.1);
      float kmh = v * 3.6;
      [unroll] for (int j = 0; j < 3; j++) {
        float2 sz = float2(0.055, 0.17);
        e += digit(rc, (u - float2(0.09 + 0.06 * j, 0.24)) / sz,
                   fmod(floor(kmh / (j == 0   ? 100
                                     : j == 1 ? 10
                                              : 1)),
                        10),
                   ux / sz, uy / sz) *
             0.8;
      }
      float2 b1 = step(float2(0.68, 0.24), u) * step(u, float2(0.94, 0.34)),
             b2 = step(float2(0.68, 0.46), u) * step(u, float2(0.94, 0.56)),
             b3 = step(float2(0.06, 0.82), u) * step(u, float2(0.94, 0.90));
      e += b1.x * b1.y * (u.x < 0.68 + 0.26 * frac(v * 0.013 + 0.4) ? float3(0.05, 0.8, 0.2) : 0.03) +
           b2.x * b2.y * float3(0.1, 0.35, 0.9) * 0.6 +
           b3.x * b3.y * (frac(u.x * 11) < 0.85 ? float3(0.7, 0.1, 0.06) : 0) * 0.5;
      s.emi = e * 0.8;
    }
  } else if (id == 18) {
    s.alb = (i.car.y == 6 || i.car.y == 8 ? float3(0.26, 0.030, 0.026) : float3(0.030, 0.060, 0.22)) * 0.9;
    s.alb = lerp(
        s.alb, float3(0.075, 0.066, 0.057),
        saturate(0.34 + 0.5 * (nz.r - 0.5) +
                 0.40 * saturate(KC.info.w * 6))); /* dusty; a turning nut mixes with the metal around it */
    {
      float an = atan2(lp.y, lp.x) * 0.159155;
      s.alb *= 0.62 + 0.55 * step(0.5, frac(an * 3 + 0.2)) * smoothstep(0.012, 0.018, length(lp.xy));
      s.alb = lerp(s.alb, 0.62, step(abs(frac(an - 0.12 + 0.5) - 0.5), 0.020));
    } /* worn flats and a painted line across the nut */
    s.metal = 0.75;
    s.rough = 0.46;
    dirtK = 0.4;
    bnc = 0.01;
  } else if (id == 19) {
    s.alb = 0.020 + 0.014 * nz.g;
    s.rough = 0.9;
    dirtK = 0;
    f90K = 0.2;
  } else if (id == 20) {
    float h = saturate((lp.x + 2.95) * 2.4);
    s.alb *= lerp(float3(0.75, 0.62, 0.80), float3(1.0, 0.86, 0.66), h) * (0.75 + 0.5 * nz.g);
  } else if (id == 21) {
    float2 c = abs(frac(float2(lp.z, lp.y) * 160) - 0.5);
    float w = lerp(0.35, smoothstep(0.36, 0.44, max(c.x, c.y)), saturate(1.4 - fw * 260));
    s.alb = lerp(0.016, 0.20, w) * (0.8 + 0.4 * nz.g);
    s.metal = 0.35;
    ao = max(ao, 0.35);
    dirtK = 0;
    bnc = lerp(0.020, 0.075, w) * (0.75 + 0.5 * step(0.5, frac(lp.y * 22)));
  } else if (id == 22) {
    s.alb *= 0.7 + 0.5 * nS(float2(lp.x * 0.7, lp.z * 9)).g;
  }
  if (id == 5 || id == 6) {
    float wm = saturate(sunCol.r / max(sunCol.b, 1e-3) - 1.25),
          ns = dot(N, sunDir); /* rubber stays a neutral dark grey: less orange where a low sun reaches it,
                                  less blue on the side that sees only sky */
    s.alb *= lerp(1, float3(0.70, 0.84, 1.0), saturate(wm * 0.7) * saturate(0.12 + 2.5 * ns)) *
             lerp(1, float3(1.12, 1.0, 0.76), saturate(0.35 + wm * 0.5) * saturate(0.5 - 2.5 * ns));
    float cd = 1 - smoothstep(0.002, 0.055, i.ct);
    cd *= cd;
    s.alb *= 1 - 0.80 * cd;
    ao *= 1 - 0.85 * cd;
    f90K *= 1 - 0.8 * cd;
    s.rough = lerp(s.rough, 0.95, cd);
    cdK = cd; // no light gets in where the tyre meets the road
    [branch] if (!cheap &&
                 i.p.y < 0.055) { // a tyre that stands in the grass: blades in front of its lowest part
      float gr_ = saturate((wildAt(i.p.xz).z - 0.5) * 8 - 0.7), ce = max(0.0060, 1.2 * fw),
            x_ = dot(i.p.xz, float2(-V.z, V.x)) / max(length(V.xz), 0.1) / ce;
      float2 bl_ = 0;
      [unroll] for (int j = 0; j < 2; j++) {
        float u_ = x_ * (1 + 0.37 * j) + i.p.y * (j ? 25 : -30), h_ = ih(int2(floor(u_), 11), 5 + j),
              H_ = gr_ * 0.050 * (0.30 + 0.70 * h_) * lerp(1, 0.55, saturate(V.y));
        float c_ = saturate((H_ * (1.15 - 1.5 * abs(frac(u_) - 0.5)) - i.p.y) / max(fw, 0.0015) + 0.5) *
                   step(0.01, gr_);
        if (c_ > bl_.x) bl_ = float2(c_, frac(h_ * 37.7));
      }
      s.alb = lerp(s.alb, float3(0.050, 0.069, 0.024) * (0.75 + 9 * i.p.y) * (0.65 + 0.7 * bl_.y), bl_.x);
      s.rough = lerp(s.rough, 1, bl_.x);
      N = normalize(lerp(N, float3(0, 1, 0), 0.7 * bl_.x));
      ao = lerp(ao, 0.9, bl_.x);
      cdK *= 1 - bl_.x;
      dirtK *= 1 - bl_.x;
    }
  }
  // dirt: on painted panels from the picture made by dirt.py (streaks that follow the air, tails behind
  // joints, more behind the wheels), elsewhere one drawn out noise
  float dirtR = lerp(0.50, 1.25, saturate(frac(KC.sec.w) * 2.5)); // more towards the end of the race
  if (id == 1 || id == 10) {
    float2 dt = patT.Sample(sWrap, float3(i.uv, DIRTL)) * lerp(0.80, 1.25, wo.x) * dirtR;
    s.alb = lerp(s.alb, float3(0.070, 0.064, 0.056), saturate(dt.x * 0.72));
    s.coat *= 1 - 0.75 * saturate(dt.x);
    s.metal *= 1 - 0.6 * saturate(dt.x);
    s.rough = lerp(s.rough, 0.85, saturate(dt.x) * 0.7);
    dt.y = saturate(dt.y);
    s.alb = lerp(s.alb, 0.016, dt.y * 0.82);
    s.coat *= 1 - 0.8 * dt.y;
  } else if (dirtK > 0) {
    if (id == 3) dirtK = 0.6;
    float hgt = i.car.y == 0 ? lp.y : 0.50, st = nS(float2(lp.x * 0.5, (lp.y * 1.3 + lp.z) * 4.6)).r,
          zn = i.car.y == 0 ? smoothstep(1.35, 0.95, lp.x) * smoothstep(-0.9, 0.5, lp.x) *
                                      smoothstep(0.66, 0.28, lp.y) * smoothstep(0.12, 0.30, abs(lp.z)) +
                                  smoothstep(-1.5, -2.2, lp.x) * smoothstep(1.0, 0.35, lp.y) * 0.8
                            : 0.3;
    float d = smoothstep(0.50, 0.06, hgt) * (0.35 + 0.65 * smoothstep(1.4, -2.4, lp.x)) + 0.06 + 0.9 * zn +
              0.5 * smoothstep(0.55, 0.80, abs(lp.z)) * step(lp.y, 0.20) * step(i.car.y, 0);
    d = dirtR * saturate(d * smoothstep(0.20, 0.80, st * 0.7 + nz.r * 0.35)) * dirtK;
    d = saturate(d);
    s.alb = lerp(s.alb,
                 (id == 3 || id == 22 ? float3(0.040, 0.038, 0.035) : float3(0.064, 0.059, 0.052)) *
                     (0.6 + 0.8 * nz.g),
                 d * 0.64);
    s.coat *= 1 - d * 0.75;
    s.metal *= 1 - d * 0.6;
    s.rough = lerp(s.rough, 0.85, d * 0.7);
    if (close && i.car.y == 0) {
      float fl = speck(q2 * float2(44, 150) + 1.9, fw * 0.6) * saturate(1.5 - fw * 240) * saturate(zn * 1.4);
      s.alb = lerp(s.alb, 0.016, fl * 0.85);
      s.coat *= 1 - fl;
    }
  }
  if (!cheap && i.car.y == 0 && carb > 0.5 &&
      on.y < 0.4) { // bare carbon low on the body: light from the road, a clear coat that mirrors it and a
                    // film of dust
    float lo = smoothstep(0.09, 0.26, lp.y) * smoothstep(0.80, 0.50, lp.y);
    ao = max(ao, 0.75 * lo);
    float du = saturate(0.30 + 0.9 * (nS(float2(lp.x * 0.55, lp.y * 3.3)).g - 0.35));
    s.alb = lerp(s.alb, float3(0.044, 0.041, 0.037), du * lo * 0.60);
    s.coat = max(s.coat, 1.3 * lo * (1 - 0.5 * du));
    // the road mirrored in it: follow the mirrored ray down to the road and see whether the sun reaches that
    // spot; plus the soft light that comes up from the road
    float lw = smoothstep(0.05, 0.14, lp.y) * smoothstep(0.85, 0.60, lp.y);
    if (lw > 0.01) {
      float3 R_ = reflect(-V, N), rd_ = irr(float3(0, 1, 0));
      [branch] if (R_.y < -0.02) {
        rd_ += sunCol * (sunK * saturate(sunDir.y) *
                         shSun(i.p + R_ * min(lp.y / -R_.y, 5) + float3(0, 0.03, 0), float3(0, 1, 0)));
        s.emi += rd_ * (0.11 / PI) * lw * smoothstep(-0.02, -0.10, R_.y) *
                 (0.045 + 0.40 * pow(1 - saturate(dot(N, V)), 5)) * ROADB * (1 - 0.4 * du);
      }
    }
  }
  if (!cheap && i.car.y == 0 && id == 3 && on.y > 0.5 &&
      lp.y < 0.18) { // floor seen from above: streaks of dust, seams, screws, a worn edge
    float az = abs(lp.z), sa = nS(float2(lp.x * 0.33 + 0.2, lp.z * 2.9)).g,
          sb = nS(float2(lp.x * 1.3, lp.z * 11)).r, du = saturate(1.7 * (0.6 * sa + 0.4 * sb) - 0.42),
          fd = saturate(1.5 - fw * 170);
    s.alb = lerp(s.alb + 0.010, float3(0.066, 0.064, 0.060), du * 0.62);
    s.metal *= 1 - du;
    s.coat = 0.28 * (1 - du);
    s.rough = lerp(0.50, 0.85, du);
    f90K = 0.15;
    ao = max(ao, 0.30);
    float ln =
        smoothstep(0.0040, 0.0015, min(abs(frac(lp.x / 0.46 + 0.3) - 0.5) * 0.46, abs(az - 0.535))) * fd;
    s.alb *= 1 - 0.75 * ln;
    s.coat *= 1 - ln;
    float bt =
        smoothstep(0.0055, 0.0035, length(float2((frac(lp.x / 0.092) - 0.5) * 0.092, az - 0.556))) * fd;
    s.alb = lerp(s.alb, 0.30, bt);
    s.metal = lerp(s.metal, 0.9, bt);
    s.rough = lerp(s.rough, 0.4, bt);
    s.alb = lerp(s.alb, 0.12, smoothstep(0.770, 0.795, az) * smoothstep(0.35, 0.65, sb) * 0.7);
  }
  if (!cheap && fw < 0.012 && i.car.y == 0 && (id == 1 || id == 4) && on.x > 0.15) {
    float cp_ = speck(q2 * 145 + 3.1, fw) * smoothstep(0.15, 0.6, on.x) * saturate(1.4 - fw * 110);
    s.alb = lerp(s.alb, lum(s.alb) > 0.10 ? 0.028 : 0.20, saturate(cp_ * 1.2) * 0.8);
    s.coat *= 1 - saturate(cp_);
  } // stone chips
  // light that comes up from the road
  if (!cheap && i.car.y < 6 && id != 8 && id != 17) {
    bool dk = carb > 0.5 || id == 2 || id == 3 || id == 14 || id == 15 || id == 19 || id == 22;
    float u = saturate(0.5 - 0.5 * N.y),
          h_ = i.car.y == 0 ? smoothstep(0.95, 0.55, lp.y) * (on.y < -0.5 ? smoothstep(0.06, 0.20, lp.y) : 1)
                            : 1;
    if (dk)
      bnc = max(bnc, h_ * (0.042 + 0.028 * u + s.alb.g * 0.45) * lerp(0.65, 1, ao));
    else if (id == 1)
      bnc = s.alb.g * u * 0.30 * h_;
  }
  if (id == 5 || id == 6) bnc = (0.022 + s.alb.g * 0.60) * (1 - cdK);
  // water: a film on everything, beads and running streaks on the panels
  float wt = saturate(wet * 1.35);
  if (wt > 0.02 && !cheap && id != 17) {
    bool soak = id == 5 || id == 6 || id == 9 || id == 16;
    s.alb *= lerp(1, soak ? 0.62 : 0.86, wt);
    s.rough = lerp(s.rough, soak ? (id == 6 ? 0.44 : 0.52) : s.rough, wt * 0.75);
    s.coat = max(s.coat, (soak ? (id == 6 ? 0.35 : 0.20) : id == 3 ? 0.55 : 0.8) * wt);
    if (soak) {
      f90K = 0.3;
      coatL = 0.52;
    } /* wet rubber and cloth mirror the surroundings as a soft glow, without a line where the sky begins */
    [branch] if (fw < 0.0035 && !soak && id != 7 && body) {
      float2 g, g2;
      float vis = saturate(1.6 - fw * 450) * wt;
      float3 tt, bb;
      plane2(lp, on, tt, bb);
      float2 rp = float2(q2.x * (abs(on.y) > 0.7 ? 1 : 0.55), q2.y);
      float a = drop(rp * 95, 1, g), b = drop(rp * 185 + 3.3, 5, g2);
      if (a < 0.5) {
        a = b * 0.8;
        g = g2;
      }
      float3 t2 = tt * g.x + bb * g.y;
      t2 = KC.fwd.xyz * t2.x + KC.up.xyz * t2.y + right * t2.z;
      N = normalize(N + (t2 - dot(t2, N) * N) * a * vis * 0.85);
      s.alb *= 1 - 0.25 * a * vis;
      s.coat = max(s.coat, a * vis);
      s.rough = lerp(s.rough, 0.15, a * vis);
    }
  }
  if (id == 3 && on.y > 0.5 && lp.y < 0.17 && i.car.y == 0)
    f90K = min(f90K, 0.3); /* the floor sees the pods above it, not the horizon */
  s.coat = min(s.coat, lerp(1.6, 1.0, cloud));
  f90K *= lerp(1, 0.5, saturate(s.coat)); /* the edge shine belongs to the clear coat */
  if (abs(on.z) > 0.9 && lp.x < -2.3 && id == 1) s.coat *= 0.6;
  s.alb = lerp(s.alb, 0.010, seal);
  s.metal *= 1 - seal;
  s.coat *= 1 - seal;
  // small hard glints where the sun meets a bolt, a chipped edge or a tow of carbon
  [branch] if (!cheap && cloud < 0.6 && lampOn < 0.5 && wt < 0.3 && (id == 14 || id == 18 || id == 20)) {
    float cell = id == 14 || id == 18 ? 0.017 : carb > 0.5 ? 0.030 : 0.048;
    float2 gp = q2 / cell, c0 = floor(gp) + wo * 91;
    float h1 = hash(c0), h2 = hash(c0.yx + 9.1), h3 = hash(c0 + 31.7), h4 = hash(c0.yx + 57.3);
    float3 H = normalize(V + sunDir), fn = normalize(N + (float3(h1, h2, h3) - 0.5) * 1.15);
    float2 fp = (frac(gp) - 0.5 - (float2(h2, h3) - 0.5) * 0.5) * cell;
    float al = dot(fn, H), gk = smoothstep(0.984 - 0.05 * edgeN, 0.996, al) *
                                saturate(1.35 - length(fp) / max(0.0009, fw * 0.52)) *
                                step(carb > 0.5 || id == 14 || id == 18 ? 0.25 : 0.80 - 0.68 * edgeN, h4) *
                                saturate(1.6 - fw * 60) * (1 - cloud * 1.6);
    if (gk > 0.01) {
      N = normalize(lerp(N, H, gk));
      s.alb = lerp(s.alb, 0.62, gk);
      s.metal = lerp(s.metal, 1, gk);
      s.rough = lerp(s.rough, 0.24, gk);
      s.coat *= 1 - gk;
    }
  }

#ifdef CAR_DMG
  s.n = N;
  s.ao = ao;
  dmgLook(id, lp, on, q2, fw, i.car.x, s, N, ao);
#endif
  s.n = N;
  s.ao = lerp(0.10, 1, ao);
  POut o;
  o.col = lit(s, i.sv.xy, cheap);
  o.vel = velOf(i.cc, i.pc);
  return o;
}
#undef right
