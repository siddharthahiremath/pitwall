#include "common.hlsli"
// ---------------------------------------------------------------- cars
#include "car.hlsli"
// ---------------------------------------------------------------- world
struct WV {
  float3 p : POSITION;
  float4 n : NORMAL;
  float2 uv : TEXCOORD;
  float4 c : COLOR;
  uint4 m : MAT;
};
struct WO {
  float4 sv : SV_Position;
  float3 p : P;
  float3 n : N;
  float2 uv : U;
  float4 c : C;
  nointerpolation uint4 m : M;
  float4 cc : CC;
  float4 pc : PC;
  float clip : SV_ClipDistance0;
};
Texture2D leafT : register(t17);
// ground: 0 track asphalt, 1 old asphalt, 2 mown grass, 3 bare earth, 4 gravel (alpha = height). hard: 0 pale
// concrete, 1 grey concrete, 2 galvanised steel, 3 chipped paint, 4 belt rubber, 5 tyres from above, 6 tyres
// from the side, 7 corrugated sheet (alpha = roughness)
Texture2DArray gndC : register(t25),
                      gndN : register(t26),
                             hardC : register(t27),
                                     hardN : register(t28),
                                             boardT : register(t31),
                                                      stripT : register(t33);
Texture2D maskW : register(t29),
                  rubT : register(t30),
                         signT : register(t32),
                                 zoneT
    : register(t34); // maskW: r leaks, g chipped paint, b smudges, a scratches. rubT, 8 m x 64 m: r streaks,
                     // g braking marks, b slides, a clumps
struct TreeI {
  float4 a, b;
};
StructuredBuffer<TreeI> trees : register(t0);
WO worldFin(float3 p, float3 n, WV v) {
  WO o;
  o.p = p;
  o.n = n;
  o.uv = v.uv;
  o.c = v.c;
  o.m = v.m;
  o.sv = mul(float4(p, 1), VP);
  o.cc = mul(float4(p, 1), VPn);
  o.pc = mul(float4(p, 1), prevVP);
  o.clip = refl > 0 ? p.y - 0.02 : 1;
  return o;
}
WO worldVS(WV v) { // a standing person (27) is a picture that turns to the viewer: uv comes in as metres, m.y
                   // is the picture, m.z becomes the side it is seen from
  if (v.m.x == 27) {
    float3 d = cam - v.p;
    float2 e = normalize(d.xz + 1e-4), nh = normalize(v.n.xz + 1e-5);
    float a = asin(clamp(dot(e, float2(nh.y, -nh.x)), -1, 1));
    uint s = abs(a) < 0.35 ? 0 : abs(a) < 1.02 ? 1 : 2;
    bool mir = s > 0 && a < 0;
    float x = v.uv.x, h = v.uv.y;
    v.p += float3(e.y, 0, -e.x) * x + float3(0, h, 0);
    v.uv = float2(0.5 + ((mir ? -x : x) + (s ? 0.1 : 0)) / 1.1, 1 - h / 2.2);
    v.m.z = s + (mir ? 4 : 0) + (v.m.z & 8);
  }
  return worldFin(v.p, v.n.xyz, v);
}
// trees: grown from scanned leaves and photographed from 17 sides (8 level, 8 from 40 degrees up, 1 from the
// top). Each is a flat picture turned to the viewer, lit by its stored directions
Texture2DArray trC : register(t45),
                     trN : register(t46),
                           trE
    : register(t43); // 9 trees x 8 level views; directions and sky share of 14 kinds x 17 views; 14 kinds x 9
                     // raised views, 5 kinds x 8 level ones, then two tiles of leaves and of twigs (rg =
                     // facing, b = brightness, a = rank)
struct TO {
  float4 sv : SV_Position;
  float3 p : P;
  float4 uv : U;
  nointerpolation float4 k : K;
  nointerpolation float4 q : Q;
  nointerpolation float4 e : E;
  nointerpolation float4 up : UP, mo : MO;
  float4 cc : CC;
  float4 pc : PC;
  float clip : SV_ClipDistance0;
}; // k: view a, view b, share of b, kind. q: sine and cosine of the turn, tint, size. e: share of the raised
   // views, of the top view, how deep in the wood, foot. uv.zw: the same spot in the top view
static const float2 QC[6] = {float2(-1, -1), float2(1, -1), float2(1, 1),
                             float2(-1, -1), float2(1, 1),  float2(-1, 1)};
static const float4 TX[14] = {
    float4(0.982, -0.988, 0.775, 1.000),
    float4(0.853, -0.986, 0.972, 0.857),
    float4(0.804, -0.986, 0.974, 0.812),
    float4(0.968, -1.000, 0.749, 1.000),
    float4(0.432, -0.986, 0.972, 0.441),
    float4(0.614, -0.990, 0.974, 0.624),
    float4(0.615, -0.984, 0.974, 0.623),
    float4(0.650, -0.986, 0.970, 0.663),
    float4(0.990, -0.999, 0.979, 1.000),
    float4(0.989, -1.000, 0.234, 0.992),
    float4(1.000, -1.000, 0.354, 1.000),
    float4(1.000, -1.000, 0.531, 1.000),
    float4(1.000, -1.000, 0.578, 1.000),
    float4(0.989, -1.000, 0.656, 0.999)}; // what the trees really fill of their pictures: half width, bottom,
                                          // top, radius seen from above
TO treeQ(TreeI t, uint vi, float3 to) {
  TO o;
  float2 d = normalize(to.xz + 1e-5), c = QC[vi];
  float el = atan2(to.y, length(to.xz)), tl = el * smoothstep(0.18, 0.40, el), S = t.a.w, kind = floor(t.b.w);
  {
    float4 x = TX[(uint)kind];
    c = el < 1 ? float2(c.x * x.x, c.y < 0 ? (frac(t.b.w) > 0.93
                                                  ? lerp(x.y, x.z, 0.38 * (1 - smoothstep(0.10, 0.28, el)))
                                                  : x.y)
                                           : x.z)
               : c * x.w;
  } /* the feet of trees far inside a wood are never seen from its outside */
  float v = (t.b.x - atan2(d.y, d.x)) / (PI * 0.25);
  v -= 8 * floor(v / 8);
  float a = floor(v), f = v - a;
  o.k = float4(fmod(a, 8), fmod(a + 1, 8), smoothstep(0.45, 0.55, f), kind);
  o.q = float4(sin(t.b.x), cos(t.b.x), t.b.z, S);
  o.e = float4(smoothstep(0.25, 0.36, el), smoothstep(1.0, 1.22, el), min(frac(t.b.w) / 0.9, 1), t.a.y);
  float sa, ca;
  sincos(v * PI * 0.25, sa, ca);
  o.uv = float4(c.x, -c.y, -c.x * ca + c.y * sa, c.x * sa + c.y * ca) * 0.5 + 0.5;
  o.p = t.a.xyz + float3(0, S * 0.5 - t.b.y, 0) +
        (float3(d.y, 0, -d.x) * c.x + float3(-d.x * sin(tl), cos(tl), -d.y * sin(tl)) * c.y) * (S * 0.5);
  if (kind < 11) {
    float h = max(o.p.y - t.a.y, 0);
    if (kind != 4) o.p.xz += (frac(t.a.xz * float2(0.37, 0.53)) - 0.5) * 0.11 * h;
    o.p.xz += h * h * 0.00016 * float2(sin(time * 1.1 + t.a.x), cos(time * 0.9 + t.a.z));
  }
  o.sv = 0;
  o.cc = 0;
  o.pc = 0;
  o.clip = 1;
  o.up = 0;
  o.mo = 0;
  return o;
}
TO treeVS(uint vi : SV_VertexID, uint i : SV_InstanceID) {
  TreeI t = trees[baseI + i];
  TO o = treeQ(t, vi, cam - t.a.xyz - float3(0, t.a.w * 0.5 - t.b.y, 0));
  o.up = float4(irr(float3(0, 1, 0)), 1 / TX[(uint)floor(t.b.w)].x);
  {
    float4 m = float4(t.a.xyz + float3(0, t.a.w * 0.5 - t.b.y, 0), 1), m0 = mul(m, VPn), m1 = mul(m, prevVP);
    float mv = min(m0.w, m1.w) > 1 ? length(velOf(m0, m1).xy) * 1900 : 0, k = floor(t.b.w);
    o.mo = float4(clamp(log2(max(mv * 0.12, 1)), 0, 2.5), saturate(mv / 14 - 0.35),
                  (k == 5                        ? 0.018
                   : k == 4 || k == 7 || k == 13 ? 0.003
                                                 : 0.0035) *
                      (1 - o.e.x),
                  o.e.z > 0.01 ? saturate(0.35 + o.e.z * 1.8) * (k > 10 ? 0.5 : 1) : 0);
  } /* mo, once for each tree: how much the panning camera blurs it (copy of the picture, share of even
       tones), how crooked, how much shade from its neighbours */
  o.sv = mul(float4(o.p, 1), VP);
  o.cc = mul(float4(o.p, 1), VPn);
  o.pc = mul(float4(o.p, 1), prevVP);
  o.clip = refl > 0 ? o.p.y - 0.02 : 1;
  return o;
}
// long grass: cut-out cards on a fixed lattice of the land. The map made with the circuit says where it
// grows, noise says what kind and how high
Texture2D wildT : register(t47);
Texture2DArray plantT : register(t48);
Texture2D skidT : register(t49), roadT : register(t51);
StructuredBuffer<float4> tufts
    : register(t0); // wildT: r metres into the long grass (0.5 = mown edge, 16 m), g woods, b brambles, a
                    // height of the land. skidT, 16 m x 128 m: r long tyre marks, g arcs of sliding cars.
                    // roadT, 16 m x 256 m: r tone, 0.5 = none, g joints and sealed cracks. tufts: corner of a
                    // tile of 10 x 10 cards, size of a cell, how far grass is drawn
float4 wildAt(float2 q) {
  float2 u = (q - gridO) / (gridC * float2(gridW, gridH));
  float4 w = wildT.SampleLevel(sClamp, u, 0);
  return all(abs(u - 0.5) < 0.499) ? float4((w.r - 0.5) * 16, w.gb, (w.a - 0.5) * 128) : float4(6, 0, 0, 0);
}
float zoomK() {
  return length(float3(VPn[0][1], VPn[1][1], VPn[2][1])) * 0.364;
} // 1 at a normal lens of 40 degrees
struct GO {
  float4 sv : SV_Position;
  float3 p : P;
  float3 uv : U;
  float3 n : N;
  nointerpolation float4 k : K;
  float4 cc : CC;
  float4 pc : PC;
}; // k: tint, sun
int ihc(int2 c, int s) {
  uint h = (uint)c.x * 374761393u + (uint)c.y * 668265263u + (uint)s * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return (int)((h ^ (h >> 16)) & 0x7fffffff);
}
GO tuftVS(uint vi : SV_VertexID) {
  GO o = (GO)0;
  o.sv = float4(2, 2, 2, 1);
  float4 t = tufts[vi / 600];
  uint n = (vi % 600) / 6;
  float2 c = QC[vi % 6];
  int2 ce = int2(floor(t.xy / t.z + 0.5)) + int2(n % 10, n / 10);
  int h0 = ihc(ce, 3), h9 = ihc(ce, 8);
  float4 h = float4(h0 & 1023, (h0 >> 10) & 1023, (h0 >> 20) & 1023, h9 & 1023) / 1023;
  float h5 = ((h9 >> 10) & 1023) / 1023.0;
  float2 q = (ce + 0.5 + (h.xy - 0.5) * 0.95) * t.z;
  float dist = length(cam.xz - q);
  [branch] if (t.z < 0.1) { /* mown blades that stand around a wheel on the grass, in front of the rubber as
                               well. They belong to the ground and do not move with the car */
    float4 w0 = wildAt(q);
    float d0 = zoneT.SampleLevel(sClamp, (q - gridO) / (gridC * float2(gridW, gridH)), 0).r * 128,
          k0 = saturate(((w0.z - 0.5) * 4 + 0.25) / 0.3) *
               saturate(3.0 - 2.9 * length((float2(n % 10, n / 10) - 4.5) / 5)) *
               (w0.x <= 0 && d0 > 7.4 && d0 < 21.6 ? 1 : 0) * saturate((t.w - dist) / (0.28 * t.w)),
          hg0 = lerp(0.026, 0.074, h.w * h.w) * k0;
    if (hg0 < 0.012) return o;
    float2 e0 = normalize(cam.xz - q + 1e-4);
    float a0 = (h.x - 0.5) * 1.1;
    e0 = float2(e0.x * cos(a0) - e0.y * sin(a0), e0.x * sin(a0) + e0.y * cos(a0));
    float up0 = c.y * 0.5 + 0.5;
    float3 p0_ = float3(q.x, -0.004, q.y) + float3(e0.y, 0, -e0.x) * (c.x * lerp(0.06, 0.12, h5)) +
                 float3(0, up0 * hg0, 0);
    float3 M1 = noiseT.SampleLevel(sWrap, q * 0.0113, 0).rgb;
    p0_.xz += up0 * hg0 * (h.yz - 0.5) * 0.8;
    o.uv = float3(c.x * (h.y < 0.5 ? 1 : -1) * 0.5 + 0.5, lerp(0.998, 0.002, up0), 8);
    o.p = p0_;
    o.n = normalize(float3(e0.x * 0.25, 1, e0.y * 0.25));
    o.k = float4(lerp(float3(0.86, 0.95, 0.86), float3(1.04, 1.02, 0.90), M1.r) * lerp(0.80, 1.15, h.w), 1);
    o.sv = mul(float4(p0_, 1), VP);
    o.cc = mul(float4(p0_, 1), VPn);
    o.pc = mul(float4(p0_, 1), prevVP);
    return o;
  }
  float fade = saturate((t.w - dist) / (0.28 * t.w)) * saturate((dist - 1.4) / 1.6);
  if (fade <= 0) return o;
  float4 w = wildAt(q);
  if (w.x <= 0) return o; /* the mown part is drawn by the ground itself */
  float d = zoneT.SampleLevel(sClamp, (q - gridO) / (gridC * float2(gridW, gridH)), 0).r * 128;
  float3 N1 = noiseT.SampleLevel(sWrap, q * 0.0113, 0).rgb,
         N2 = noiseT.SampleLevel(sWrap, q.yx * 0.0031 + 0.3, 0).rgb,
         N3 = noiseT.SampleLevel(sWrap, q * 0.071, 0).rgb;
  float3 b = float3(q.x, w.w - 0.03, q.y), V = cam - b;
  float el = V.y / length(V);
  float big = N1.r * 0.40 + N1.b * 0.30 + N2.b * 0.30, lies = smoothstep(0.60, 0.70, N3.g * 0.6 + N1.g * 0.4),
        hg = lerp(0.40, 0.92, smoothstep(0.34, 0.66, N3.g * 0.4 + N1.r * 0.6)) * lerp(0.70, 1.15, h5) *
             lerp(0.30, 1, smoothstep(0.0, 3.2, w.x + (N3.b - 0.5) * 2.4)) *
             smoothstep(-0.5, 0.8, w.x + (N3.b - 0.5) * 1.6 + (h5 - 0.5) * 1.2) * (1 - 0.55 * lies),
        wd = 1;
  int kind = h.z < 0.5 ? 0 : 1;
  if (h.w < 0.08 + 0.75 * smoothstep(0.47, 0.62, N1.g * 0.45 + N3.r * 0.55))
    kind = 3;
  else if (h.w > 1 - 0.75 * smoothstep(0.47, 0.60, N1.g * 0.40 + N2.r * 0.25 + N3.b * 0.35))
    kind = 2;
  // brambles and nettles in stretches behind the fence and as a hedge beyond the service road; ferns and bare
  // floor in the woods
  float row = max(smoothstep(22.5, 22.9, d) * smoothstep(24.8, 24.4, d) * 0.75,
                  smoothstep(28.2, 28.9, d) * smoothstep(32.0, 31.0, d)),
        rk = w.z * row;
  float edge_ = smoothstep(0.05, 0.22, w.y) * smoothstep(0.55, 0.30, w.y);
  float3 tint = lerp(float3(0.74, 0.93, 0.86), float3(0.94, 0.99, 0.88), smoothstep(0.36, 0.64, big));
  if (h.z < max(rk * 0.95, edge_ * 0.22)) {
    kind = N3.b + (h.w - 0.5) * 0.25 > 0.47 ? 7 : h.w < 0.12 ? 4 : 5;
    hg = lerp(0.75, 1.15, h5) * (d > 27 ? 1.35 * lerp(0.75, 1.25, N1.b) : 0.9) * saturate(w.x * 2) *
         (kind == 4 ? 0.70 : 1);
    wd = 1.25;
  } else if (w.y > 0.35) {
    if (h.z > 0.20) return o;
    kind = h.w < 0.60 ? 6 : h.w < 0.75 ? 5 : h.w < 0.88 ? 7 : 0;
    hg = lerp(0.35, 0.80, h5);
  }
  hg *= fade * (1 - smoothstep(0.38, 0.58, el));
  if (hg < 0.13) return o;
  float far_ = t.z > 0.5 && kind < 4 ? 1.7 : 1;
  wd *= far_ * lerp(0.85, 1.15, h5) * (0.62 + 0.42 * hg);
  float2 e = normalize(V.xz + 1e-4);
  float a = (h.x - 0.5) * 0.9;
  e = float2(e.x * cos(a) - e.y * sin(a), e.x * sin(a) + e.y * cos(a));
  float up = c.y * 0.5 + 0.5;
  float3 p = b + float3(e.y, 0, -e.x) * (c.x * wd * 0.5) + float3(0, up * hg, 0);
  p.xz -= e * up * hg * 0.7 * saturate(el * 1.3 - 0.1); // seen from above it leans away, so it still shows
  float gust = noiseT.SampleLevel(sWrap, q * 0.012 + time * float2(0.021, 0.013), 0).g;
  p.xz += up * up * hg * (kind < 4 ? 1 : 0.35) *
          (float2(0.10, 0.06) * (gust * 1.8 - 0.5) +
           0.022 * float2(sin(time * 2.3 + q.x * 1.7 + h.x * 6), cos(time * 1.9 + q.y * 1.3)));
  o.uv = float3((c.x * (h.y < 0.5 ? 1 : -1) * 0.5 + 0.5) * far_ + (far_ > 1 ? h.x : 0),
                lerp(0.998, 0.002, up), kind);
  o.p = p;
  o.n = normalize(float3(e.x * 0.25 + (h.x - 0.5) * 0.5, 1, e.y * 0.25 + (h.y - 0.5) * 0.5));
  o.k = float4((kind < 4 ? tint : lerp(0.75, 1.05, N1.r)) * lerp(0.86, 1.14, h.w) * lerp(1, 0.75, w.y),
               shStatic(b + float3(0, 0.45, 0)));
  o.sv = mul(float4(p, 1), VP);
  o.cc = mul(float4(p, 1), VPn);
  o.pc = mul(float4(p, 1), prevVP);
  return o;
}
POut tuftPS(GO i) {
  float4 c = plantT.Sample(sWrap, i.uv);
  if (c.a < lerp(0.28, 0.56, ignT(i.sv.yx + 17, 0.381966))) discard;
  float up = 1 - i.uv.y;
  float3 al = c.rgb * i.k.rgb * (1 - 0.25 * saturate(wet)), n = normalize(i.n), vd = normalize(i.p - cam);
  float nl = dot(n, sunDir), s = 0.70 * saturate(nl) + 0.30 * saturate((nl + 0.5) / 1.5),
        ao = lerp(0.66, 1, saturate(up * 2.2));
  if (up < 0.20 * pow(frac(floor(i.uv.x * 90) * 0.7548776 + i.k.x * 7.1), 2))
    discard; /* the blades start at different places on the ground, not on one straight line */
  if (i.uv.z > 3.5)
    al = lerp(dot(al, float3(0.3, 0.59, 0.11)), al, 0.52) *
         float3(1.02, 0.86, 0.90); /* leaves are never bright green */
  else
    al *= float3(0.86, 0.95, 0.88);
  if (i.uv.z > 7.5) {
    al = c.rgb * i.k.rgb * (1 - 0.25 * saturate(wet));
    i.k.w = shSun(i.p, float3(0, 1, 0));
    ao = lerp(0.45, 1, saturate(up * 1.4));
  }
  float3 col = al / PI * (sunCol * s * i.k.w * ao + irr(n) * ao + 0.065 * lampOn * (1 - 0.9 * night)) +
               al * float3(1.15, 1, 0.4) * sunCol * (0.14 * i.k.w * up * pow(saturate(dot(vd, sunDir)), 3));
  if (lampOn > 0) {
    f90K = 0.1;
    Surf q;
    q.p = i.p;
    q.n = n;
    q.alb = al;
    q.metal = 0;
    q.rough = 0.9;
    q.coat = 0;
    q.ao = ao;
    q.emi = 0;
    col += lampSum(q, -vd, 0.02, false) * 0.8;
  }
  POut o;
  o.col = col;
  o.vel = velOf(i.cc, i.pc);
  return o;
}
// the picture for this pixel: n decides between neighbouring views. x = its layer in the directions, y = its
// layer in the colours, z = 0 for the large level views
float3 treeL(TO i, float3 n, out bool top) {
  top = n.y < i.e.y;
  bool up = n.x < i.e.x;
  float az = n.z < i.k.z ? i.k.y : i.k.x, k = i.k.w;
  return top  ? float3(k * 17 + 16, k * 9 + 8, 1)
         : up ? float3(k * 17 + 8 + az, k * 9 + az, 1)
              : float3(k * 17 + az, k < 9 ? k * 8 + az : 126 + (k - 9) * 8 + az, k >= 9);
}
float shTree(float3 p, float2 px, float2 nz) {
  float4 q = mul(float4(p, 1), SM);
  if (any(abs(q.xy) > 0.999)) return 1;
  float2 uv = q.xy * float2(0.5, -0.5) + 0.5;
  float w, h;
  smStatic.GetDimensions(w, h);
  float a = ignT(px, 0.754878) * 6.283;
  float2 d = float2(cos(a), sin(a)) * 1.2 / w;
  uv += (nz - 0.5) * 7 / w;
  return 0.5 * (smStatic.SampleCmpLevelZero(sCmp, uv + d, q.z - 0.0009) +
                smStatic.SampleCmpLevelZero(sCmp, uv - d, q.z - 0.0009));
}
// leaves and twigs from a tile of 1 m, always a few pixels big: further off the tile grows in steps of two,
// patch by patch, so nothing jumps. rg = facing, b = brightness, a = rank
float4 leafAt(float2 t, float l, float pm, float n) {
  float k = max(log2(pm / 0.018), 0), e = exp2(-floor(k + n * saturate(k * 3)));
  return trE.SampleLevel(sWrap, float3(t * e, l), log2(max(pm * e * 384, 1)));
}
void leaves(float2 t, float ls, bool fir, float pm, inout float3 ns, inout float4 lf) {
  ns = noiseT.SampleLevel(sWrap, t * 0.31, log2(max(pm * 159, 1))).rgb;
  lf = leafAt(t * ls, fir ? 167 : 166, pm * ls, saturate((ns.b - 0.28) / 0.44) * 0.99);
}
POut treeP(TO i, const bool near_) {
  bool fir = i.k.w == 4 || i.k.w == 7 || i.k.w == 13, top;
  i.uv.x += sin(i.uv.y * 5.5 + i.q.z * 40) * (1 - i.uv.y) * i.mo.z; // no trunk is quite straight
  float2 tq = i.uv.xy * float2(i.q.w, -i.q.w) + i.q.z * float2(37, 91);
  float2 dx = ddx(i.uv.xy), dy = ddy(i.uv.xy);
  float pw = sqrt(max(dot(dx, dx), dot(dy, dy))), pm = pw * i.q.w,
        mag = saturate(2 - pw * lerp(2048, 768, i.k.w > 8 ? 1 : i.e.x));
  // leaves smaller than a pixel, or drawn into streaks by a panning camera, melt into even tones: smaller
  // copies of the picture, no single leaves
  float far = near_ ? max(smoothstep(0.018, 0.044, pm), i.mo.y) : 1;
  float2 px = i.sv.xy;
  // each leaf has a rank: it decides which of the neighbouring pictures the leaf comes from and, where the
  // crown is only half closed, whether it is there. So an outline is made of whole leaves and twigs, never of
  // a fade
  float ls = i.k.w == 5 ? 1.7 : i.k.w > 8 ? 1.4 : 1;
  float3 gn = float3(ignT(px, 0.618034), ignT(px.yx + 31, 0.754878), ignT(px + 77, 0.569840)), ns = gn,
         nz = gn;
  float4 lf = 0.5, c;
  mag *= 1 - far;
  bool one = near_ && far < 1, two = any(frac(float3(i.k.z, i.e.xy)) > 0);
  [branch] if (one && two) {
    leaves(tq, ls, fir, pm, ns, lf);
    nz = lerp(saturate((ns - 0.28) / 0.44 + (frac(lf.a * float3(3, 5, 7)) - 0.5) * 0.9), gn, far);
  }
  nz = nz * 0.998 + 0.001;
  float3 L = treeL(i, nz, top);
  float2 uv = top ? i.uv.zw : i.uv.xy;
  float lv = log2(max(pw * (L.z > 0 ? 307 : 819), 1)) + i.mo.x + (i.k.w == 5 ? far * 1.2 : 0);
  [branch] if (L.z > 0) c = trE.SampleLevel(sClamp, float3(uv, L.y), lv);
  else c = trC.SampleLevel(sClamp, float3(uv, L.y), lv);
  [branch] if (mag <= 0 && c.a < (fir ? 0.07 : 0.17)) {
    discard;
    return (POut)0;
  } // empty air costs one look, leaves come first only where two pictures meet
  [branch] if (one && !two) leaves(tq, ls, fir, pm, ns, lf);
  ns = lerp(ns, 0.28 + 0.44 * gn, far);
  lf = lerp(lf, 0.5, far);
  mag = near_ ? mag * saturate((c.g - c.r) * 22) : 0;
  [branch] if (mag > 0) {
    float2 w = uv + (lf.rg - 0.5) * float2(1, -1) * ((fir ? 0.15 : 0.12) / i.q.w) * mag;
    if (L.z > 0)
      c = trE.SampleLevel(sClamp, float3(w, L.y), lv);
    else
      c = trC.SampleLevel(sClamp, float3(w, L.y), lv);
  } // a leaf shows the colour of its own middle, bark stays as it is
  if (c.a < 0.5 + lerp((lf.a - 0.5) * (fir ? lerp(0.60, 0.85, mag) : lerp(0.40, 0.62, mag)),
                       (ignT(px.yx + 17, 0.618034) - 0.5) * 0.66, far)) {
    discard;
    return (POut)0;
  }
  float4 m = trN.SampleLevel(sClamp, float3(uv, L.x), log2(max(pw * 205, 1)));
  float3 n = normalize(m.xyz * 2 - 1);
  n = float3(n.x * i.q.y - n.z * i.q.x, n.y, n.x * i.q.x + n.z * i.q.y);
  float t1 = i.q.z, t2 = frac(t1 * 7.31), hg = saturate((i.p.y - i.e.w) / (i.q.w * 0.92)),
        ao = m.a * m.a * sqrt(m.a) * 1.07, wood = i.e.z;
  {
    float x = (i.uv.x * 2 - 1) * i.up.w,
          g = saturate(hg * 1.3 - 0.22 + 0.55 * (1 - x * x) + (ns.g - 0.5) * 0.7);
    ao *= lerp(1, 0.18 + 0.82 * g * g, i.mo.w);
  } /* trees that stand close take the light from each other: dark gaps between the crowns, dusk under them */
  float3 vd = normalize(i.p - cam), al = pow(c.rgb, 2.2);
  {
    float bk = saturate((al.r / max(al.g, 1e-4) - 1.25) * 2.5);
    al = lerp(al, dot(al, float3(0.3, 0.59, 0.11)) * float3(1.16, 0.98, 0.80) * 0.8, bk * 0.70);
  } /* pine bark is brown, not orange */
  [branch] if (i.k.w == 5) al =
      lerp(al, float3(0.25, 0.235, 0.20),
           (0.25 + 0.45 * far) * (1 - saturate((c.g - c.b) * 14)) * saturate(1.4 - abs(i.uv.x * 2 - 1) * 8) *
               (1 - i.e.x)); /* the marks of birch bark fade into one grey */
  al = lerp(dot(al, float3(0.3, 0.59, 0.11)), al, 0.78) *
       lerp(float3(1.13, 1.00, 0.86), float3(0.92, 0.99, 1.00), t1) * lerp(0.86, 1.20, t2) *
       (1 - 0.25 * saturate(wet)) * lerp(1, max(lf.b * 2, 0.45), max(mag * 0.9, 0.42 * (1 - far)));
  [branch] if (mag > 0) n =
      normalize(n + (float3(-vd.z, 0, vd.x) * (lf.r * 2 - 1) + float3(0, lf.g * 2 - 1, 0)) * 0.8 * mag);
  float into = saturate(dot(vd, sunDir) * 0.5 + 0.5);
  into *= into;
  float leaf = saturate((c.g - c.r) * 9), nl = dot(n, sunDir),
        s = ao * (0.78 * saturate(nl) + 0.17 * saturate((nl + 0.3) / 1.3)) *
            (fir ? 1.25 : lerp(1.55, 1.08, i.e.x));
  float sh = shTree(i.p + sunDir * i.q.w * (0.30 + 0.45 * ns.b), i.sv.xy, ns.rg + (lf.rg - 0.5) * 0.8);
  float deep = lerp(1, lerp(0.42, 1, smoothstep(0.10, 0.95, hg)), wood);
  float3 amb = irr(n) * ao * deep; // under a closed roof of leaves little of the sky is left
  float3 col =
      al / PI *
          (sunCol * sh *
               (s * lerp(1, float3(1.22, 1.12, 0.74), into * leaf) +
                float3(1.28, 1.20, 0.42) *
                    ((0.14 + 0.62 * into) * (fir ? 0.35 : 1) * lerp(smoothstep(0.25, 0.75, lf.b), 0.5, far) *
                     (0.35 + 0.65 * ao) * ao * leaf * saturate(0.55 - nl * 0.8))) +
           amb + i.up.rgb * 0.13 + 0.065 * lampOn * (1 - 0.9 * night)) +
      i.up.rgb * float3(0.0058, 0.0070, 0.0060) * (0.5 + wood) +
      (sunCol * s * sh * 0.010 + amb * 0.012) *
          leaf; // light through the leaves is yellower, their skin mirrors a little sky
  if (lampOn > 0) {
    Surf q;
    q.p = i.p;
    q.n = n;
    q.alb = al;
    q.metal = 0;
    q.rough = 0.9;
    q.coat = 0;
    q.ao = ao;
    q.emi = 0;
    col += lampSum(q, -vd, 0.02, false);
  }
  POut o;
  o.col = col;
  o.vel = velOf(i.cc, i.pc);
  return o;
}
POut treePS(TO i) {
  return treeP(i, true);
}
POut treeFarPS(TO i) {
  return treeP(i, false);
} // trees so far away that a leaf is smaller than a pixel: the same picture for half the work
struct SO {
  float4 sv : SV_Position;
  float2 uv : U;
  nointerpolation uint m : M;
};
SO worldShadowVS(WV v) {
  SO o;
  if (v.m.x == 27)
    v.p += normalize(float3(LVP[0][0], 0, LVP[2][0])) * v.uv.x * 0.36 +
           float3(0, v.uv.y * 0.8, 0); /* a person: a slim upright shape towards the sun */
  o.sv = mul(float4(v.p, 1), LVP);
  if (v.m.x == 20 && v.c.a < 0.6)
    o.sv = float4(2, 2, 2, 1); /* bent fence tips: motion blur would leave only their marks */
  o.uv = v.uv;
  o.m = v.m.x + (v.m.x == 6 ? (v.m.y & 1) * 256 : 0);
  return o;
}
TO treeShadowVS(uint vi : SV_VertexID, uint i : SV_InstanceID) {
  TO o = treeQ(trees[baseI + i], vi, sunDir * 1000);
  o.sv = mul(float4(o.p, 1), LVP);
  o.up = log2(0.667 / (length(float3(LVP[0][0], LVP[1][0], LVP[2][0])) * o.q.w));
  return o;
} // up: which copy of the picture fits the grain of the shadow map
void treeShadowPS(TO i) {
  bool top;
  float3 L = treeL(i, 0.5, top);
  float2 uv = top ? i.uv.zw : i.uv.xy;
  float a;
  [branch] if (L.z > 0) a = trE.SampleLevel(sClamp, float3(uv, L.y), max(i.up.x - 1.415, 0)).a;
  else a = trC.SampleLevel(sClamp, float3(uv, L.y), max(i.up.x, 0)).a;
  if (a < 0.58) discard;
}
void shadowPS(SO i) {
  if (i.m == 8 && leafT.Sample(sWrap, i.uv).a < 0.45) discard;
  if (i.m == 3 || i.m == 26) discard;
  if ((i.m & 255) == 6 && (i.m > 255 ? i.uv.y : frac(i.uv.y / 0.9) * 0.9 + 0.44) > 0.95) discard;
}
float3 nmap(float3 t, float str) {
  t.xy = (t.xy * 2 - 1) * str;
  return normalize(float3(t.x, sqrt(saturate(1 - dot(t.xy, t.xy))), t.y));
}
float band(float x, float a, float b) {
  float w = fwidth(x) + 1e-5;
  return saturate((x - a) / w + 0.5) * saturate((b - x) / w + 0.5);
}
// detail from a tangent-space normal, with the tangents taken from the picture itself
float3 bump(float3 n, float3 p, float2 uv, float2 t) {
  float3 p1 = ddx(p), p2 = ddy(p);
  float2 d1 = ddx(uv), d2 = ddy(uv);
  float3 a = cross(p2, n), b = cross(n, p1), T = a * d1.x + b * d2.x, B = a * d1.y + b * d2.y;
  return normalize(n + (T * t.x + B * t.y) * rsqrt(max(dot(T, T), dot(B, B)) + 1e-20));
}
struct GS {
  float3 c;
  float h;
  float2 n;
};
GS gnd(uint l, float2 uv, float2 dx, float2 dy) {
  GS g;
  float4 t = gndC.SampleGrad(sWrap, float3(uv, l), dx, dy);
  g.c = t.rgb;
  g.h = t.a;
  g.n = gndN.SampleGrad(sWrap, float3(uv, l), dx, dy).xy * 2 - 1;
  return g;
}
GS mixG(GS a, GS b, float k) {
  a.c = lerp(a.c, b.c, k);
  a.h = lerp(a.h, b.h, k);
  a.n = lerp(a.n, b.n, k);
  return a;
}
// puddles, rain rings and the mirror image on wet ground, then light
// stones and dust at the size of a pixel, whatever the distance: pictures of real asphalt never go smooth,
// the contrast only gets weaker with the area a pixel covers
float ih(int2 c, int s) {
  uint h = (uint)c.x * 374761393u + (uint)c.y * 668265263u + (uint)s * 2246822519u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return ((h ^ (h >> 16)) & 0xffff) / 65535.0;
} // whole numbers: hash() repeats once cells run into the thousands
float4 fh4(float2 c, float s) {
  float2 x = float2(c.x, c.x + 1), y = float2(c.y, c.y + 1);
  s *= 0.137;
  float4 a = frac(x * 0.1031 + s).xyxy, b = frac(y * 0.1030 + s).xxyy, e = frac(x * 0.0973 + s).xyxy,
         d = a * (b + 33.33) + b * (e + 33.33) + e * (a + 33.33);
  return frac((a + b + 2 * d) * (e + d));
} // four neighbours at once, without whole-number products
float grit1(float2 q, float s) {
  float2 c = floor(q), f = q - c;
  f = f * f * (3 - 2 * f);
  float4 h = fh4(c, s);
  float2 r = lerp(h.xz, h.yw, f.x);
  return lerp(r.x, r.y, f.y);
}
float grit(float2 q, float fp) {
  q = frac(q / 64) * 64;
  q = float2(q.x * 0.8253 + q.y * 0.5646, q.y * 0.8253 - q.x * 0.5646);
  float l = -log2(fp), k = floor(l), f = l - k, m = exp2(k - 0.4);
  float2 r = float2(q.x * 0.5 - q.y * 0.866, q.x * 0.866 + q.y * 0.5) * 2;
  return (lerp(grit1(q * m, (int)k), grit1(r * m, (int)k + 1), f) - 0.5) * 1.7;
}                                      // turned layers: no weave against the pixel rows
static float gS = 1;                   /* how much the asphalt still glitters: less under rubber */
static float4 gK = float4(1, 0, 0, 0); // what this spot of ground is made of: asphalt, paint, gravel, grass
static float
    gBk = 0,
    gTall = 0; // grass: share of thin blades the sun shines through; 0 mown .. 1 where the long grass begins
static float2 gEd = float2(0, 1e3);
static float gFr = 0; // the ragged border of the lawn. gEd: how far the eye ray moves to its inside, metres
                      // inside; gFr: share of the pixel that blades in front of this spot cover
static float gFp = 0.01, gJ = 0.5;
static float3 gV = float3(0, 1, 0); // ground covered by one pixel in metres, direction to the eye
// loose stones, one by one: offset from the middle of the stone, its own number, and 0 in the gap to the next
float4 stones(float2 u) {
  int2 b = int2(floor(u - 0.5));
  float d1 = 9, d2 = 9, t = 0;
  float2 v = 0;
  [unroll] for (int k = 0; k < 4; k++) {
    int2 c = b + int2(k & 1, k >> 1);
    float h = ih(c, 5), h2 = frac(h * 113.7), h3 = frac(h * 1297.3);
    float2 e = u - (c + 0.5 + (float2(h2, h3) - 0.5) * 0.80);
    float d = length(e * float2(1, 0.70 + 0.6 * h2)) * lerp(0.75, 1.75, h3);
    if (d < d1) {
      d2 = d1;
      d1 = d;
      v = e;
      t = h;
    } else
      d2 = min(d2, d);
  }
  return float4(v, t, smoothstep(0.02, 0.34, d2 - d1) * smoothstep(0.92, 0.50, d1));
}
POut finGround(Surf s, WO i, float wetK, float dist, float3 vd) {
  POut o;
  bool cheap = refl > 0 || p0 > 0;
  float gg_ = 0;
  if (!cheap) {
    float2 qx = ddx(i.p.xz), qy = ddy(i.p.xz);
    float fp = max(min(length(qx), length(qy)), 0.0015);
    float f2 = fp * (1 + 0.9 * gK.z + 0.5 * gK.w),
          gg = clamp((grit(i.p.xz, f2) + 0.5 * grit(i.p.zx * 0.31 + 9, f2 * 0.31)) * 1.10 *
                         pow(saturate(0.005 / fp), 0.62) * (1 - 0.6 * saturate(wet)) *
                         dot(gK, float4(1.45, 0.40, 0.60, 0.66)),
                     -0.85, 1.6);
    gg_ = gg;
    s.alb *= 1 + gg;
    s.alb *= lerp(1,
                  float3(1 + gg * 0.5, 1 + gg * 0.15, 1 - gg * 0.3) *
                      lerp(1, float3(0.91, 1.01, 1.18),
                           saturate((sunCol.r / max(sunCol.b, 1e-3) - 1.6) *
                                    0.5)) /* a low sun must not turn grass into gold */,
                  gK.w);
    [branch] if (gK.z > 0.05 && fp < 0.024) {
      float k = gK.z * saturate(1.7 - fp / 0.014);
      float4 t = stones(i.p.xz / 0.036);
      float gp = 0.38;
      [branch] if (fp < 0.008) {
        float4 t2 = stones(float2(i.p.x * 0.8 + i.p.z * 0.6, i.p.z * 0.8 - i.p.x * 0.6) / 0.015);
        gp = lerp(gp, (0.40 + 0.55 * t2.z) * (0.45 + 0.55 * t2.w), saturate(1.8 - fp / 0.0045));
      }
      s.alb *= lerp(1,
                    (0.72 + 0.62 * t.z * t.z) * lerp(gp, 1, t.w) * 1.42 *
                        lerp(float3(1.07, 1, 0.89), float3(0.95, 1, 1.05), frac(t.z * 37)),
                    k * 0.72);
      s.n = normalize(s.n + float3(t.x, 0, t.y) * 0.8 * k);
    }
  }
  s.alb *= lerp(1, float3(1.02, 0.985, 1.10), gK.w) *
           lerp(1, float3(0.985, 1, 1.025), gK.x); /* measured on photos of real tracks */
  float pud = 0, film = 0;
  float damp = saturate(wet);
  float3 n0 = s.n;
  if (wetK > 0 && damp > 0) {
    float nl = noiseT.SampleLevel(sWrap, i.p.xz * 0.021, 0).r * 0.65 +
               noiseT.SampleLevel(sWrap, i.p.zx * 0.09, 0).g * 0.35,
          nf = noiseT.SampleLevel(sWrap, i.p.xz * 0.27 + 0.4, 0).b;
    if (i.m.x == 0 && abs(i.uv.x) < 9) {
      float2 u = i.uv;
      nl = noiseT.SampleLevel(sWrap, float2(u.x * 0.083 + 0.2, u.y * 0.0085), 0).r * 0.52 +
           noiseT.SampleLevel(sWrap, float2(u.y * 0.031, u.x * 0.21), 0).g * 0.33 +
           noiseT.SampleLevel(sWrap, i.p.zx * 0.09, 0).g * 0.15 + 0.075 * smoothstep(4.2, 7.0, abs(u.x)) -
           0.02;
    } /* on the track water runs in long strips: along the ruts and out to the edges */
    pud = smoothstep(0.715 - damp * 0.13, 0.86 - damp * 0.13, nl + (nf - 0.5) * 0.10) *
          smoothstep(0.3, 0.9, damp) * wetK;
    film = damp * wetK *
           saturate(lerp(0.45 + 0.75 * nl + (nf - 0.5) * 0.5, 0.80 + 0.35 * nl + (nf - 0.5) * 0.25,
                         smoothstep(0.35, 0.7, damp)));
    s.alb *= lerp(1, lerp(0.52, 0.27, night), film);
    s.rough = lerp(s.rough, 0.40 - 0.10 * nf, film);
    s.rough = lerp(s.rough, 0.07, pud);
    s.n = normalize(lerp(s.n, float3(0, 1, 0), max(pud * 0.97, film * 0.35)));
    if (rain > 0) {
      float2 rp = i.p.xz * 3;
      float2 ci = floor(rp);
      float ph = frac(time * 1.7 + hash(ci) * 9);
      float2 dv = frac(rp) - 0.5;
      float rr = length(dv);
      s.n.xz += normalize(dv + 1e-4) * sin((rr - ph * 0.5) * 50) * smoothstep(0.08, 0, abs(rr - ph * 0.5)) *
                (1 - ph) * rain * 0.35 * saturate(1 - dist / 45) * (0.2 + 0.8 * pud);
      s.n = normalize(s.n);
    }
  } else if (damp > 0)
    s.alb *= lerp(1, 0.75, damp);
  f90K = lerp(1, 0.18, gK.y * (1 - film)); // road paint is full of grit: no glare against a low sun
  {
    float l1 = smoothstep(0.55, 0.25, sunDir.y) * (1 - night) * (1 - film),
          low = max(lerp(0.6 * (1 - night) * (1 - film), 1, l1), 0.90 * gK.w * (1 - film)),
          sh_ = gS *
                max(1 + 0.8 * gg_,
                    0); /* against a low sun: stones hide one another, so asphalt shines in a band towards the
                           sun only and rubber keeps it dark; blades of grass and gravel mirror nothing */
    f90K = lerp(f90K, dot(gK, float4(0.055 * sh_, 0.035, 0.04, 0.02)), low);
    f0K = lerp(1, dot(gK, float4(0.32 * sh_, 0.30, 0.30, 0.15)), low);
    s.rough = lerp(s.rough, 0.68, l1 * gK.x * 0.8);
    float wk = lerp(1, 0.13, saturate(film * 1.3) * night * (1 - pud));
    f0K *= wk;
    f90K *= wk;
  } /* water throws back half as much as stone, and the film fills the grain that glittered */
  o.col = lit(s, i.sv.xy, cheap);
  if (!cheap && gK.w * gBk > 0) {
    float tw = saturate(dot(-gV, sunDir));
    o.col += s.alb * sunCol * (sunOpen * carLeft * gK.w * gBk) *
             (float3(1.08, 1, 0.55) * (0.22 * tw * tw) + 0.09 * (1 - sunDir.y) * saturate(dot(gV, sunDir)));
  } // low sun: blades glow against it, and show their lit sides with it
  // the mirror image, broken up: a thin film over rough stone draws it out up and down, only standing water
  // shows a clear picture
  if (!cheap && film > 0.02) {
    float3 V = vd / dist;
    float2 uv = i.sv.xy / res;
    float near = saturate(14 / dist + 0.10);
    float2 off = (s.n.xz * float2(0.05, 0.13) + (n0.xz - s.n.xz) * float2(0.03, 0.10)) * near;
    float L = lerp(0.11, 0.022, pud), mip = lerp(3.6, 1.8, pud);
    float j = ign(i.sv.xy + 5.588238 * p3) - 0.5;
    float3 rc = 0;
    float w = 0;
    [unroll] for (int k = 0; k < 7; k++) {
      float t = (k + j - 3) / 3.0, g = exp(-t * t * 1.6);
      rc += min(reflT.SampleLevel(sClamp, uv + off + float2(j * L * 0.10, t * L), mip).rgb, 12) * g;
      w += g;
    }
    float f = 0.02 + 0.98 * pow(1 - saturate(V.y), 5);
    float kf =
        f * lerp(0.34 + 0.2 * noiseT.SampleLevel(sWrap, i.p.xz * 0.9, 0).g, 0.85, pud) * saturate(film * 1.2);
    float3 hz = skyAt(normalize(float3(-V.x, 0.30, -V.z)), 5);
    rc = lerp(rc / w, hz * dot(rc / w, 0.333) / max(dot(hz, 0.333), 1e-4), lerp(0.55, 0.15, pud));
    o.col = lerp(o.col, rc, saturate(kf));
    carLoss *= 1 - saturate(kf);
  }
  o.vel = velOf(i.cc, i.pc);
  if (!cheap) {
    float t = max(dot(o.col, 0.333), 0) + 1e-4;
    o.vel.zw = float2(
        lerp(carLeft, clamp(t / (t + max(dot(carLoss, 0.333), 0)), 0.03, 1), saturate(damp * 3)), -o.vel.w);
  }
  return o;
} // a wet road also shows the sky, which the shadow of a car does not darken
// small round things on thin stalks (flower heads, thistles): they look round from any height. Share of the
// pixel, two random numbers
float3 flecks(float2 p, float cell, float few, float r0, float r1, int sd) {
  float2 u = p / cell;
  int2 c = int2(floor(u));
  float h = ih(c, sd);
  if (h < 1 - few) return 0;
  float h2 = frac(h * 57.3), h3 = frac(h * 811.9), rd = lerp(r0, r1, h2);
  float2 e = (u - c - 0.5 - (float2(h2, h3) - 0.5) * 0.6) * cell, w = normalize(gV.xz + 1e-5);
  float a = dot(e, w), d = length(float2(length(e - w * a), a * max(gV.y, max(0.13, 2.4 * r1 / cell))));
  return float3(saturate((rd - d) / gFp + 0.5) * min(1, rd * rd * 3 / (gFp * gFp)), h3, frac(h * 3371.1));
}
// a small stone with corners: where on it (-1..1 from its middle), its number, share of the pixel
float4 pebble(float2 p, float cell, float few, float r0, float r1, int sd) {
  float2 u = p / cell;
  int2 c = int2(floor(u));
  float h = ih(c, sd);
  if (h < 1 - few) return 0;
  float h2 = frac(h * 57.3), h3 = frac(h * 811.9), rd = lerp(r0, r1, h2 * h2);
  float2 e = (u - c - 0.5 - (float2(h3, frac(h * 3371.1)) - 0.5) * 0.6) * cell;
  e = float2(e.x, e.y * lerp(0.75, 1.45, h3));
  float d = max(length(e), 1.18 * max(abs(e.x * 0.8 + e.y * 0.6), abs(e.x * 0.4 - e.y * 0.9)));
  return float4(e / rd, frac(h * 4177.3), saturate((rd - d) / gFp + 0.5) * min(1, rd * rd * 3 / (gFp * gFp)));
}
// loose stones from sand to walnut, brown and grey, each lit on its sunny side and with its shadow. many:
// 0..1
void pebbles(inout GS g, float2 q, float many, int sd) {
  float2 sh = sunDir.xz / max(sunDir.y, 0.30);
  float4 a = pebble(q, 0.031, 0.60 * many, 0.0015, 0.0055, sd),
         b = pebble(q.yx + 1.3, 0.105, 0.42 * many, 0.004, 0.013, sd + 1), c = a;
  if (b.w > a.w) c = float4(b.yx, b.zw);
  float s = max(pebble(q + sh * 0.0035, 0.031, 0.60 * many, 0.0015, 0.0055, sd).w,
                pebble((q + sh * 0.008).yx + 1.3, 0.105, 0.42 * many, 0.004, 0.013, sd + 1).w);
  g.c *= 1 - 0.55 * s * (1 - c.w);
  g.c = lerp(g.c,
             lerp(float3(0.118, 0.092, 0.066), float3(0.165, 0.160, 0.150), frac(c.z * 7.3)) *
                 (0.50 + 0.85 * c.z) * (1 - 0.30 * dot(c.xy, c.xy)),
             c.w * 0.94);
  g.n = lerp(g.n, c.xy * 0.75, c.w);
}
// ---- grass. lawnT, 5.6 m: 0 mown grass put together from scans, 1 long grass from above (alpha = height).
// bladeT: rows of upright blades 1, 4 and 16 m wide, 3 mown and 3 rough with stalks (colour = tint around a
// half, alpha = cover)
Texture2DArray lawnT : register(t60), bladeT : register(t61);
// two turned pieces of the picture change over along ragged borders, so nothing repeats; the side of a tuft
// that looks at the sun is brighter
float4 turf(uint l, float2 q, float s, float n) { // s: metres the picture is smoothed over
  float2x2 R = float2x2(0.857, 0.515, -0.515, 0.857) / 6.7;
  float2 a = q / 5.6, b = mul(R, q) + 0.37, ax = float2(s / 5.6, 0), ay = ax.yx, bx = float2(s / 6.7, 0),
         by = bx.yx, sd = sunDir.xz / max(length(sunDir.xz), 0.02) * max(0.014, s * 1.4);
  float4 A = lawnT.SampleGrad(sWrap, float3(a, l), ax, ay), B = lawnT.SampleGrad(sWrap, float3(b, l), bx, by);
  float k = smoothstep(0.44, 0.56, n + (B.a - A.a) * 0.22), h;
  [branch] if (k < 0.5) h = lawnT.SampleGrad(sWrap, float3(a + sd / 5.6, l), ax, ay).a;
  else h = lawnT.SampleGrad(sWrap, float3(b + mul(R, sd), l), bx, by).a;
  float4 c = lerp(A, B, k);
  c.rgb *= 1 + clamp(((k < 0.5 ? A.a : B.a) - h) * lerp(1.9, 1.1, sunDir.y), -0.55, 0.60) *
                   saturate(dot(sunCol, 1)) * lerp(1, l == 0 ? 0.20 : 0.35, smoothstep(0.003, 0.014, s));
  return c;
}
// blades that stand: the eye ray runs down through upright rows of them, planted in three directions, of
// which the one across the view counts. Rows are as close as the picture can show, so that near and far the
// same grass is seen
void stand(inout GS g, float2 q, float w1, float w2) {
  float el = max(gV.y, 0.045), cl = sqrt(saturate(1 - gV.y * gV.y)), top = 1 - smoothstep(0.40, 0.66, gV.y),
        am2 = top * saturate(1.7 - gFp / 0.045),
        amt = top * saturate(1.7 - gFp / lerp(0.022, 0.045, gTall)) *
              lerp(1, lerp(0.45, 1, gTall),
                   smoothstep(0.002, 0.012, gFp)) /* from further away cut grass is one even colour */;
  [branch] if ((gEd.y < 0.7 ? am2 : amt) <= 0.01) return;
  float H = lerp(0.048, 0.17, gTall), slide = H * cl / el;
  float2 f = gV.xz / max(cl, 1e-3), n;
  sincos(floor(atan2(f.y, f.x) * (3 / PI) + 0.5 + (gJ - 0.5) * 0.2) * (PI / 3), n.y, n.x);
  float2 m = float2(-n.y, n.x);
  float lay = clamp(floor(log2(gFp * 0.8 / 0.001) * 0.5 + 0.5 + (gJ - 0.5) * 0.4), 0, 2),
        fr_ = lay < 0.5 ? 0 : 1;
  float s = 0.022 *
            exp2(floor(max(log2(max(2.0 * gFp / el, slide / 3.4) / 0.022), 0) + 0.5 + (gJ - 0.5) * 0.25)),
        of = ((w1 - 0.5) * 0.05 + (w2 - 0.5) * 0.03) / s + fr_ * ((w1 - 0.5) * 2.4 + (w2 - 0.5) * 2.0),
        b0 = dot(q, m), a0, da = slide * dot(f, n) / s, db = slide * dot(f, m), k0;
  of += frac(floor(b0 / (0.007 * exp2(lay * 2))) * 0.7548777) *
        0.9; /* every hand of blades stands a little nearer or further away: no rows to be seen */
  a0 = dot(q, n) / s + of;
  k0 = floor(a0 + da);
  float W = exp2(lay * 2), l1 = gTall > 0.25 + 0.5 * frac(gJ * 7.3) ? 1 : 0, L = lay + 3 * l1, A = 0, y = 0;
  float3 C = 0;
  float2 gu = float2(gFp / W, 0), gv = float2(0, gFp * cl / H * 0.5), tu = float2(gFp / 5.6, 0);
  float de = H * gEd.x / el - 0.10, cs = gFp > 0.006 + 0.004 * frac(gJ * 5.1)
                                             ? 2.3
                                             : 1; /* cs: from far away the tufts are taken smaller, so that in
                                                     the picture they are about as wide as high */
  [unroll] for (int i = 0; i < 4; i++) {
    float k = k0 - i, t = (k - a0) / da;
    [branch] if (t >= 0 && A < 0.94) {
      float bb = b0 + db * t;
      float4 b = bladeT.SampleGrad(sWrap, float3(bb / W + frac(k * 0.6180339), 0.75 - t * 0.5, L), gu, gv);
      float tf =
                dot(lawnT.SampleGrad(sWrap, float3((m * (bb * cs) + n * ((k - of) * s)) / 5.6, l1), tu, tu.yx)
                        .rgb,
                    lerp(float3(4.6, 9.3, 1.5), float3(3.8, 7.6, 1.25), l1)),
            o = (1 - A) * saturate((b.a - 0.5) * (lay < 0.5 ? 1.8 : 1.15) +
                                   0.5); /* the tuft that this blade belongs to */
      [branch] if (gEd.y < 0.7) o *= saturate(
          (gEd.y + t * de + (frac(floor(bb / (0.011 * W)) * 0.7548777 + k * 0.5698403) - 0.5) * 0.34) /
              max(0.05, gFp) +
          0.5); /* at the border every blade ends or stands for itself */
      C += (0.5 + (b.rgb - 0.5) * lerp(1.0, 1.45, gTall)) *
           (o * lerp(lerp(1.62, 1.62, fr_), lerp(2.18, 2.20, fr_), t) *
            max(1 + (tf - 1) * lerp(0.45, 0.85, max(fr_, gTall)), 0.25));
      y += o * t;
      A += o;
    }
  }
  gFr = A * am2;
  g.c *= lerp(1, (C + (1 - A) * lerp(lerp(0.72, 0.45, gTall), 0.65, fr_)) * 1.16, amt);
  g.h = lerp(g.h, saturate(0.22 + y * 1.1), amt * 0.6);
  gBk = amt * saturate(y * 1.6);
}
// mown grass, then patches: lush, tired, dry, and earth showing through
GS lawn(float2 q, float2 dx, float2 dy, float3 N1, float3 N2, float3 N3, float rough_) {
  float up = 1 - smoothstep(0.40, 0.66, gV.y),
        s = max(gFp, up * 0.35 * lerp(0.056, 0.17, gTall) * sqrt(1 - gV.y * gV.y) /
                         max(gV.y, 0.045)); /* seen from the side the tips hide the ground: only broad patches
                                               of it show through */
  float4 t = turf(0, q, s, N3.b * 0.65 + N1.r * 0.35);
  GS g;
  g.c = t.rgb * lerp(float3(0.94, 0.92, 0.80), float3(0.87, 0.91, 0.80), smoothstep(0.002, 0.012, gFp));
  g.h = t.a;
  g.n = 0;
  float m2 =
      dot(lawnT.SampleGrad(sWrap, float3(q.yx / 17 + 0.13, 0), float2(s / 17, 0), float2(0, s / 17)).rgb,
          float3(4.6, 9.3, 1.5)) -
      1;
  g.c *= max(1 + m2 * lerp(0.28, 0.60, smoothstep(0.012, 0.05, gFp)) * (1 - 0.65 * up),
             0.2); // tufts and hollows a few hand widths wide
  float v = N1.r * 0.5 + N2.g * 0.3 + N3.b * 0.2;
  g.c *= lerp(0.88, 1.13, smoothstep(0.32, 0.68, v));
  float l = dot(g.c, float3(0.3, 0.6, 0.1));
  float dn = N1.g * 0.55 + N3.r * 0.45 + rough_ * 0.10,
        dry = saturate((dn - 0.62) * 3.4 + m2 * 1.0 + (g.h - 0.45) * 0.9) * smoothstep(0.47, 0.62, dn);
  g.c = lerp(g.c, l * float3(1.18, 1.10, 0.66), dry * 0.45);
  g.c = lerp(g.c, g.c * float3(0.88, 1.00, 0.90), smoothstep(0.55, 0.75, N2.r) * 0.5);
  float bn = N3.g * 0.55 + N1.b * 0.45 + rough_ * 0.015,
        bare = saturate((bn - 0.74) * 5.0 + m2 * 0.9 - (g.h - 0.40) * 2.2) * smoothstep(0.62, 0.74, bn);
  [branch] if (bare > 0) {
    GS e = gnd(3, q * 0.4, dx * 0.4, dy * 0.4);
    g = mixG(g, e, bare * 0.55);
  }
  g.n += (N3.rg - 0.5) * 0.30 * (1 + rough_);
  // daisies, white clover and dandelions, thick in some places
  float pt = smoothstep(0.50, 0.70, N1.b * 0.6 + N2.g * 0.4) * (1 - bare);
  [branch] if (pt > 0 && gFp < 0.03) {
    float3 k = flecks(q, 0.11, 0.22 * pt * smoothstep(-0.10, 0.25, m2) * smoothstep(0.46, 0.64, N3.g), 0.005,
                      0.0105, 11);
    g.c = lerp(g.c, k.y < 0.72 ? float3(0.42, 0.42, 0.37) : float3(0.45, 0.32, 0.03), k.x * 0.9);
  }
  // duller than the scans, and never one green: olive and straw come and go over 5 to 40 m
  g.c = lerp(dot(g.c, float3(0.25, 0.65, 0.10)), g.c, 0.82) *
        lerp(float3(0.93, 1.00, 0.98), float3(1.14, 1.00, 0.93),
             smoothstep(0.34, 0.66, N2.b * 0.55 + N1.g * 0.45));
  return g;
}
// grass that is left to grow (k: 0 mown, 1 never cut): soft changes of colour over 5 to 40 m, tussocks with
// dark gaps, a pale veil of seed heads, buttercups, daisies and thistles, places where it lies flat
void meadow(inout GS g, float k, float2 q, float2 dx, float2 dy, float3 N1, float3 N2, float3 N3, float3 N4) {
  float graz = 1 - saturate(gV.y * 1.5);
  float s = max(gFp, (1 - smoothstep(0.40, 0.66, gV.y)) * 0.08 * sqrt(1 - gV.y * gV.y) / max(gV.y, 0.045));
  float4 t = turf(1, q, s, N3.g * 0.65 + N1.b * 0.35);
  float3 T = noiseT.SampleGrad(sWrap, q * 0.19 + 0.17, dx * 0.19, dy * 0.19).rgb;
  float big = N1.r * 0.40 + N1.b * 0.30 + N2.b * 0.30, lies = smoothstep(0.60, 0.70, N3.g * 0.6 + N1.g * 0.4),
        m2 = dot(lawnT.SampleGrad(sWrap, float3(q / 14 + 0.41, 1), float2(s / 14, 0), float2(0, s / 14)).rgb,
                 float3(3.8, 7.6, 1.25)) -
             1;
  float3 c = t.rgb * max(1 + m2 * lerp(0.25, 0.45, smoothstep(0.012, 0.05, gFp)), 0.25);
  float l = dot(c, float3(0.3, 0.6, 0.1));
  c = lerp(c, l * float3(0.98, 1.16, 0.62), 0.35);
  c *= lerp(float3(0.84, 0.97, 0.88), float3(1.02, 1.03, 0.94), smoothstep(0.36, 0.64, big));
  c = lerp(c, l * float3(1.30, 1.18, 0.74),
           0.42 * smoothstep(0.44, 0.66, N1.g * 0.45 + N3.r * 0.30 + T.b * 0.25 + m2 * 0.10));
  c *=
      lerp(lerp(0.82, 1.12, smoothstep(0.30, 0.66, T.r * 0.55 + N4.r * 0.30 + T.b * 0.15)), 1.12, lies * 0.8);
  float sd = smoothstep(0.42, 0.64, N1.b * 0.5 + T.g * 0.3 + N3.b * 0.2) * graz * (1 - lies) *
             smoothstep(0.7, 1.0, k);
  c = lerp(c, float3(0.175, 0.155, 0.092), 0.7 * sd * saturate(0.10 + t.a * 0.7));
  [branch] if (gFp < 0.06) {
    float fw = smoothstep(0.50, 0.64, N1.g * 0.40 + N2.r * 0.25 + T.r * 0.35);
    float3 f =
        flecks(q + 7.3, 0.17, 0.42 * fw * smoothstep(50, 85, length(cam.xz - q) / clamp(zoomK(), 0.67, 4.2)),
               0.007, 0.013, 31);
    c = lerp(c, N3.b + (f.y - 0.5) * 0.3 < 0.56 ? float3(0.62, 0.44, 0.02) : float3(0.55, 0.55, 0.50), f.x);
  }
  k = lerp(smoothstep(0.35, 1, k), saturate(k * 1.9 - 0.45 + (t.a - 0.45) * 1.3 * (1 - abs(2 * k - 1))),
           smoothstep(0.40, 0.66, gV.y)); /* from the side the change is slow, the blades hide it */
  g.c = lerp(g.c, c, k);
  g.h = lerp(g.h, t.a, k);
  g.n += (T.rg - 0.5) * 0.5 * k * (1 - lies);
  gBk = lerp(gBk, 0.6 * t.a, k);
}
// floor of a wood: old leaves one by one, needles, moss, little light
void floorW(inout GS g, inout float r, float k, float2 q, float2 dx, float2 dy, float3 N1, float3 N3,
            float3 N4) {
  GS e = gnd(3, q * 0.4, dx * 0.4, dy * 0.4);
  float3 c = e.c * float3(0.92, 0.70, 0.46) * lerp(0.55, 1.05, N4.r) * lerp(0.8, 1.2, N1.g);
  [branch] if (gFp < 0.05) {
    float4 t = stones(q / 0.075);
    c = lerp(c, lerp(float3(0.060, 0.036, 0.018), float3(0.160, 0.098, 0.046), t.z) * (0.45 + 0.55 * t.w),
             saturate(1.6 - gFp / 0.03) * smoothstep(0.36, 0.56, N3.r * 0.6 + N4.g * 0.4) * 0.85);
  }
  c = lerp(c, float3(0.030, 0.046, 0.014) * (0.7 + 0.6 * N4.b),
           smoothstep(0.54, 0.68, N3.g * 0.7 + N4.g * 0.3) * 0.85);
  g.c = lerp(g.c, c * 0.85, k);
  g.n = lerp(g.n, e.n + (N4.rg - 0.5) * 0.8, k);
  r = lerp(r, 0.96, k);
}
// old tarmac with tired borders. e: metres to its edge, below 0 = paved, con: share of concrete
void pave(inout GS g, inout float r, inout float wetK, float2 q, float2 dx, float2 dy, float3 N1, float3 N2,
          float3 N3, float e, float con) {
  float dirt = smoothstep(1.7, 0.0, abs(e - 0.2));
  GS b = gnd(3, q * 0.45, dx * 0.45, dy * 0.45);
  g = mixG(g, b, saturate(dirt * 1.35 - g.h * 0.7) * 0.9);
  float pv = saturate(-e / 0.12 - (g.h - 0.5) * 1.5 + 0.5);
  [branch] if (pv > 0) {
    GS a = gnd(1, q * 0.24, dx * 0.24, dy * 0.24);
    a.c *= 0.80 * lerp(0.72, 1.14, N1.r) * lerp(0.82, 1.12, N3.g) * lerp(0.86, 1.14, N2.b);
    a.c = lerp(a.c, float3(0.105, 0.092, 0.072),
               0.45 * smoothstep(0.55, 0.8, N3.b) + 0.35 * smoothstep(-1.4, 0, e));
    float2 sl = abs(frac(q / 5 + 0.5) - 0.5) * 5;
    float jt = saturate(1 - (min(sl.x, sl.y) - 0.012) / max(length(dx), 0.012));
    a.c = lerp(a.c, a.c * float3(1.75, 1.72, 1.66) * (1 - 0.45 * jt), con);
    g = mixG(g, a, pv);
    gK = lerp(gK, float4(1, 0, 0, 0), pv);
    r = lerp(r, 0.88, pv);
    wetK = max(wetK * (1 - pv), pv);
  }
}
float4 zoneAt(float2 q) {
  float2 u = (q - gridO) / (gridC * float2(gridW, gridH));
  float4 z = zoneT.SampleLevel(sClamp, u, 0);
  float k = all(abs(u - 0.5) < 0.499) ? 1 : 0;
  return float4(lerp(128, z.r * 128, k), lerp(32, (z.g - 0.5) * 64, k), z.b * k,
                lerp(8, (z.a - 0.5) * 16, k));
} // metres to the middle of the track, to the edge of paving, share of concrete, metres to the pit lane with
  // its rounded mouth
// wear picture without a visible repeat: the piece that is used changes along the way (n), blended
float4 wearT(float2 u, float2 a, float2 b, float n) {
  float l = floor(n), f = n - l;
  float4 A = maskW.SampleGrad(sWrap, u + frac(sin(float2(3.17, 7.31) * (l + 1)) * 437.7), a, b),
         B = maskW.SampleGrad(sWrap, u + frac(sin(float2(3.17, 7.31) * (l + 2)) * 437.7), a, b);
  return lerp(A, B, smoothstep(0.25, 0.75, f - 0.2 * (A.g - B.g)));
}
float edge1(float st, float gx, float gy, float o) {
  return (noiseT
              .SampleGrad(sWrap, float2(st * 0.0113 + o, 0.13), float2(gx * 0.0113, 0),
                          float2(gy * 0.0113, 0))
              .r -
          0.5) *
             0.95 +
         (noiseT.SampleGrad(sWrap, float2(st * 0.093 + o, 0.41), float2(gx * 0.093, 0), float2(gy * 0.093, 0))
              .g -
          0.5) *
             0.36 +
         (noiseT.SampleGrad(sWrap, float2(st * 0.47 + o, 0.77), float2(gx * 0.47, 0), float2(gy * 0.47, 0))
              .b -
          0.5) *
             0.15;
}
POut groundPS(WO i) {
  uint id = i.m.x;
  Surf s;
  s.p = i.p;
  s.n = float3(0, 1, 0);
  s.metal = 0;
  s.rough = 0.9;
  s.coat = 0;
  s.ao = 0.97;
  s.emi = 0;
  s.alb = 0.1;
  float3 vd = cam - i.p;
  float dist = length(vd), wetK = 0;
  float2 q = i.p.xz, dx = ddx(q), dy = ddy(q), uv = i.uv, ux = ddx(uv), uy = ddy(uv);
  float fl = length(float2(ux.x, uy.x)), fs = length(float2(ux.y, uy.y));
  gFp = max(min(length(dx), length(dy)), 0.0015);
  gV = vd / dist;
  gJ = ign(i.sv.xy + 5.588238 * p3); // fl, fs: how much of the ground one pixel covers across and along
  float3 N1 = noiseT.Sample(sWrap, q * 0.0113).rgb, N2 = noiseT.Sample(sWrap, q.yx * 0.0031 + 0.3).rgb,
         N3 = noiseT.Sample(sWrap, q * 0.071).rgb, N4 = noiseT.Sample(sWrap, q * 0.61).rgb;
  [branch] if (id == 0) {
    float lat = uv.x, st = uv.y, al = abs(lat), sg = lat < 0 ? -1 : 1;
    uint f = i.m.y;
    bool street = (f & 2) != 0;
    float brake = saturate(i.n.x), corner = saturate(i.n.y), load = i.n.z,
          outer = (((f & 1) != 0) == (lat > 0)) ? 1 : 0;
    uint beh = (f >> 2) & 3, pnt = (f >> 4) & 7;
    float hd = i.m.z / 256.0 * 2 * PI;
    float3 T = float3(cos(hd), 0, -sin(hd)), Lf = float3(-sin(hd), 0, -cos(hd));
    float kerb = lat > 0 ? i.c.r : i.c.g, kw = 1.42 * smoothstep(0.08, 0.85, kerb), aw = fwidth(al) + 1e-4,
          caw = fwidth(i.c.a) + 0.012, ew = edge1(st, ux.y, uy.y, sg * 0.23 + 0.5),
          fine = saturate(1.5 - aw / 0.10);
    float3 V = vd / dist;
    float wob = (N4.r - 0.5) * 0.5 + (N3.g - 0.5) * 0.7;
    GS g;
    float r = 0.93, bumpK = 1, hang = 0; /* grass hanging over the edge, metres */
    float4 rb = rubT.SampleGrad(sWrap, float2(lat / 8, st / 64), float2(ux.x / 8, ux.y / 64),
                                float2(uy.x / 8, uy.y / 64)),
           rb2 = rubT.SampleGrad(sWrap, float2(lat / 8 + 0.37, st / 96 + 0.21), float2(ux.x / 8, ux.y / 96),
                                 float2(uy.x / 8, uy.y / 96));
    // slides: arcs that leave the line and run to the outside of the corner, over kerb and run-off
    float arcs = 0, slideK = smoothstep(0.07, 0.42, abs(load));
    [branch] if (slideK > 0) {
      float so = load > 0 ? -1 : 1, u = lat * so;
      float2 gx = float2(ux.x, ux.y), gy = float2(uy.x, uy.y);
      float a1 = skidT
                     .SampleGrad(sWrap, float2(u / 16 + 0.5, st / 128), gx / float2(16, 128),
                                 gy / float2(16, 128))
                     .g,
            a2 = skidT
                     .SampleGrad(sWrap, float2(u / 12.7 + 0.31, st / 97 + 0.43), gx / float2(12.7, 97),
                                 gy / float2(12.7, 97))
                     .g;
      arcs = (1 - (1 - a1) * (1 - 0.85 * a2)) * slideK * lerp(0.40, 1, smoothstep(-5, 1, u)) *
             smoothstep(17, 9, abs(u)) * lerp(0.75, 1.25, N1.b);
      arcs = smoothstep(0.14, 0.86, arcs) * 0.86; /* rubber lies in single, clear tracks, not in clouds */
    }
    // what lies beyond the kerb
    [branch] if (al > 7.45) {
      float4 zn = zoneAt(q);
      float open_ = smoothstep(2.4, 4.8, zn.w); /* no wall, no dirt at its foot */
      if (street) {
        g = gnd(1, q * 0.23, dx * 0.23, dy * 0.23);
        g.c *= 0.60 * lerp(0.74, 1.20, N1.r) * lerp(0.84, 1.14, N3.g) * lerp(0.88, 1.12, N2.b);
        float lane = floor((al - 7.5) / 3.6), bay = floor(st / 46 + lane * 0.37);
        g.c *= 0.84 + 0.32 * hash(float2(bay, lane + sg * 3));
        float fw1 = length(dx) + length(dy);
        {
          float pc = floor(st / 31), h = hash(float2(pc, 9.1 + sg));
          if (h < 0.55) {
            float2 hs = float2(lerp(0.5, 2.6, frac(h * 91)), lerp(1.0, 9, frac(h * 173))),
                   pe = hs - abs(float2(al - lerp(10.5, 19, frac(h * 37)), frac(st / 31) * 31 - 15.5));
            float pin = saturate(min(pe.x, pe.y) / max(fw1, 0.01));
            g.c *= lerp(1, frac(h * 57) < 0.65 ? 0.72 : 1.22, pin);
            g.c *= 1 - 0.45 * saturate(1 - (abs(min(pe.x, pe.y)) - 0.02) / max(fw1, 0.02));
          }
        }
        float ck = abs(N1.g + (N3.b - 0.5) * 0.10 + (N4.g - 0.5) * 0.02 - 0.5), cw = max(fwidth(ck), 1e-4);
        g.c = lerp(g.c, 0.032,
                   saturate((0.0016 - ck) / cw + 0.5) * saturate(0.0032 / cw) * 0.75 *
                       smoothstep(0.42, 0.55, N2.g));
        float oil = smoothstep(0.70, 0.86, N3.r * 0.75 + N4.b * 0.25);
        g.c *= 1 - 0.38 * oil;
        float dust = smoothstep(0.42, 0.80,
                                N1.b * 0.5 + N3.b * 0.3 + (1 - g.h) * 0.3 + 0.18 * smoothstep(12, 21, al) +
                                    0.12 * smoothstep(9.4, 8.6, al));
        g.c = lerp(g.c, float3(0.150, 0.136, 0.112), dust * 0.38);
        float jl = abs(frac((al - 7.5) / 3.6 + 0.5) - 0.5) * 3.6,
              js = abs(frac(st / 46 + lane * 0.37 + 0.5) - 0.5) * 46;
        g.c *= 1 - 0.45 * saturate(1 - (jl - 0.012) / max(aw, 0.012)) * 0.6 -
               0.35 * saturate(1 - (js - 0.02) / max(fs, 0.02)) * 0.6;
        r = 0.88;
      } else {
        float4 wl_ = wildAt(q);
        float me = wl_.x + ew * 0.7 + (N3.b - 0.5) * 1.6 + (N4.r - 0.5) * 0.5;
        gTall = smoothstep(-1.6, 0.6, me + (N3.r - 0.5) * 1.4);
        const float bA =
            0.16 +
            0.84 * smoothstep(0.50, 0.68,
                              N2.g * 0.7 + N1.r * 0.3); /* mostly cut straight, frayed in some places */
        gEd = float2(dot(gV.xz, Lf.xz) * sg,
                     al -
                         (7.48 + kw +
                          lerp(0.03, 0.32, smoothstep(0.42, 0.68, N1.b * 0.6 + N2.r * 0.4)) *
                              (1 - 0.88 * saturate(kw / 0.9)) +
                          (ew * 0.70 + 0.12) * bA) -
                         (N3.b * 0.65 + N1.g * 0.35 - 0.5) * 0.9 *
                             bA /* the grass creeps over the tarmac here and leaves soil open there */);
        [branch] if (me < 1.5 + aw) g = lawn(q, dx, dy, N1, N2, N3, 0);
        else {
          g.c = 0.08;
          g.h = 0.5;
          g.n = 0;
        }
        float tall = smoothstep(-0.9, 1.5 + aw, me), ed = gEd.y,
              d = ed + 0.16 + ew * (0.70 * bA - 0.40) +
                  (N3.b * 0.65 + N1.g * 0.35 - 0.5) * 0.9 *
                      bA /* a machine laid the tarmac, so it ends nearly straight */;
        gK = float4(0, 0, 0, 1);
        float home = 1 - smoothstep(130, 240, min(st, p1 - st));
        r = 0.95;
        // passes of the mower along the track: the blades lie one way, then the other. A line stays uncut
        // between two passes, the wheels leave theirs
        float mp = (al + ew * 0.35 +
                    (noiseT
                         .SampleGrad(sWrap, float2(st * 0.0043 + sg * 0.31, 0.63), float2(ux.y * 0.0043, 0),
                                     float2(uy.y * 0.0043, 0))
                         .r -
                     0.5) *
                        2.6) /
                   2.05,
              md = (0.5 - abs(frac(mp) - 0.5)) * 2.05, mk_ = (1 - gTall) * lerp(0.6, 1.2, N2.b),
              lv = max(length(V.xz), 0.05);
        g.c *= 1 + clamp(sin(mp * PI) * 3.2, -1, 1) * saturate(1.7 - aw / 0.75) * mk_ * lerp(0.6, 1.3, home) *
                       (0.15 * dot(V.xz, T.xz) / lv + 0.09 * dot(sunDir.xz, T.xz));
        g.c *=
            1 + mk_ * (0.17 * (g.h - 0.2) * saturate((0.055 - md) / max(aw, 0.03) + 0.5) * min(1, 0.11 / aw) -
                       0.07 * saturate((0.10 - abs(md - 0.42)) / max(aw, 0.05) + 0.5) * min(1, 0.2 / aw));
        // mown for 3 to 6 m behind the kerb, then left to grow; long again where no mower gets to the foot of
        // the wall
        float near_ =
            tall * smoothstep(90, 60, dist / clamp(zoomK(), 0.67, 4.2)) * smoothstep(0.62, 0.40, gV.y);
        [branch] if (tall > 0) meadow(g, tall, q, dx, dy, N1, N2, N3, N4);
        g.c *= 1 - 0.40 * near_ * smoothstep(0.3, 1.8, me);
        stand(g, q, N3.r, N4.r);
        // where the grass gives up: soil, dust and stones, then the tarmac shoulder under a film of them.
        // Single blades stand in front
        float gc_ = saturate((ed + ((N4.r - 0.5) * 0.42 + (N4.b - 0.5) * 0.28) * lerp(0.35, 1, bA) +
                              (g.h - 0.5) * 0.25 * fine) /
                                 max(0.08, aw) +
                             0.5);
        gc_ = lerp(gc_, 1, saturate(kw / 0.22)); /* the lawn grows right up to a kerb */
        [branch] if (gc_ < 0.999) {
          GS e = gnd(3, q * 0.5, dx * 0.5, dy * 0.5);
          e.c = lerp(dot(e.c, 0.333).xxx, e.c, 0.55) * float3(0.96, 0.92, 0.86) * (0.68 + 0.5 * N4.r) *
                lerp(0.80, 1.20, N3.g);
          e.c = lerp(e.c, dot(g.c, float3(0.3, 0.6, 0.1)) * float3(1.48, 1.30, 0.84) * (0.62 + 0.95 * g.h),
                     0.74); /* mostly dry, short grass, little open soil */
          float sh = saturate(
              (-0.02 - d + (N4.g - 0.5) * 0.10 * fine - (e.h - 0.5) * 0.12 * fine) / max(0.05, aw) + 0.5);
          [branch] if (sh > 0) {
            GS a = gnd(1, q * 0.31, dx * 0.31, dy * 0.31);
            a.c *= 0.70 + 0.25 * N3.r;
            a.c = lerp(a.c, e.c,
                       saturate(0.72 * smoothstep(-0.60, 0.05, d + (N4.b - 0.5) * 0.45) +
                                0.45 * smoothstep(-0.35, 0.05, ed + (N4.r - 0.5) * 0.5)) *
                           (0.55 + 0.45 * smoothstep(0.62, 0.40, a.h)));
            e = mixG(e, a, sh);
          }
          [branch] if (gFp < 0.012 && abs(d) < 0.8)
              pebbles(e, q,
                      smoothstep(0.80, 0.10, abs(d + 0.05)) *
                          smoothstep(0.34, 0.60, N3.r * 0.5 + N4.g * 0.5) * saturate(2 - gFp / 0.006),
                      41);
          e.c *= 1 - 0.35 * saturate(1 + ed / 0.22) * fine; /* the blades throw a shadow */
          float fr = gFr * (1 - gc_);
          g = mixG(e, g, gc_ + fr);
          float kA = sh * (1 - gc_) * (1 - fr);
          gK = lerp(gK, float4(1, 0, 0, 0), kA);
          r = lerp(r, 0.88, kA);
          wetK = kA;
        }
        // a car ran through here: gravel is ploughed, grass pressed down to the soil
        float rk = 0, bm = 0;
        float2 rn = 0;
        float tc = floor(st / 64), th = hash(float2(tc, sg * 5 + 2.3));
        [branch] if (th < (outer * corner > 0.05 ? 0.70 : 0.04)) {
          float t2 = frac(th * 91.7), t3 = frac(th * 417.3), tx = st - (tc * 64 + 4 + 20 * t2),
                tl = lerp(18, 38, t3),
                tu = al - 9.2 - tx * lerp(0.12, 0.34, frac(th * 1733)) + tx * tx * 0.0022 +
                     (N3.g - 0.5) * 0.25,
                ta = abs(tu) - 0.80, ru = abs(ta), on_ = smoothstep(0, 3, tx) * smoothstep(tl, tl - 5, tx),
                tw = 0.15 + 0.08 * N4.r;
          rk = smoothstep(tw + 0.07, tw - 0.05, ru) * on_;
          bm = smoothstep(0.55, 0.22, ru) * on_ * (1 - rk);
          rn = Lf.xz * sg * sign(ta) * sign(tu) * 0.45 * on_ * smoothstep(0.12, 0.0, abs(ru - tw)) *
               saturate(1.5 - aw / 0.12);
        }
        [branch] if (rk + bm > 0.01) {
          GS e = gnd(3, q * 0.4, dx * 0.4, dy * 0.4);
          g.c *= 1 + 0.10 * bm + 0.20 * rk;
          g = mixG(g, e, rk * saturate(0.75 + (N3.b - 0.5) * 2.2 - (g.h - 0.4) * 0.9) * 0.45);
        }
        // the trap is a rounded shape measured in metres, so its ends are curves and not cuts
        float gi = 9.35 + kw * 1.1 + ew * 0.5;
        float2 gd = float2(min(al - gi, 20.2 + ew - al),
                           (i.c.a - 0.45) * 20 + (N1.b - 0.5) * 3 + (N3.g - 0.5) * 1.1 + (al - 15) * 0.30),
               gp = 3.6 - gd, gm = max(gp, 0);
        float gl = length(gm);
        float2 gq = gl > 0.01 ? gm / gl : gp.x > gp.y ? float2(1, 0) : float2(0, 1);
        float gsf = max(0.035, dot(gq, float2(aw, caw * 20))), ge = 3.6 - gl - min(max(gp.x, gp.y), 0),
              gb = noiseT.SampleGrad(sWrap, q * 0.83, dx * 0.83, dy * 0.83).r,
              gt = noiseT.SampleGrad(sWrap, q.yx * 0.37 + 0.2, dx.yx * 0.37, dy.yx * 0.37).b,
              gx_ = ge + (N3.b - 0.5) * 0.34 + (gt - 0.5) * 0.17 +
                    ((gb - 0.5) * 0.20 + (0.5 - g.h) * 0.46) *
                        fine; /* metres into the gravel. A machine cut the edge, so it runs smoothly and only
                                 the turf frays */
        float gw = saturate(gx_ / (gsf + 0.16) + 0.5),
              tf = saturate((gb * 0.45 + gt * 0.55 + (g.h - 0.5) * 0.55 * fine - 0.66 -
                             0.16 * saturate(ge / 2.2)) /
                                0.30 +
                            0.5) *
                   step(0, ge) * smoothstep(2.4, 0.6, ge);
        gw *= 1 - 0.60 * tf; /* tufts that grow in */
        [branch] if (gw > 0) {
          GS v = gnd(4, q * 0.42, dx * 0.42, dy * 0.42);
          float3 v2 = gndC.SampleGrad(sWrap, float3(q.yx * 0.11, 4), dx.yx * 0.11, dy.yx * 0.11).rgb;
          v.c = lerp(v.c, v2, 0.35);
          v.c = lerp(dot(v.c, 0.333).xxx, v.c, 0.72) * 0.62 * lerp(0.80, 1.12, N3.r) *
                lerp(0.88, 1.12, N1.g) * float3(1, 0.985, 0.95);
          float ph = (lat + (N1.b - 0.5) * 1.1 + (N3.b - 0.5) * 0.22 + (N4.g - 0.5) * 0.07) * 2 * PI / 0.34,
                rf = saturate(1.35 - fl / 0.085) * smoothstep(0.46, 0.66, N1.g * 0.6 + N3.r * 0.4) * 0.50;
          v.c *= 1 + 0.07 * sin(ph + 0.8) * rf;
          v.c *= lerp(0.92, 1.08, N4.g);
          float2 dl = Lf.xz * cos(ph) * 0.30 * rf;
          v.n = v.n * 1.0 - dl;
          float3 hx = float3(noiseT.SampleGrad(sWrap, q * 0.16, dx * 0.16, dy * 0.16).g,
                             noiseT.SampleGrad(sWrap, (q + Lf.xz * 0.3) * 0.16, dx * 0.16, dy * 0.16).g,
                             noiseT.SampleGrad(sWrap, (q + T.xz * 0.3) * 0.16, dx * 0.16, dy * 0.16).g);
          v.n -= (Lf.xz * (hx.y - hx.x) + T.xz * (hx.z - hx.x)) * 0.55;
          v.c *= lerp(0.84, 1.13, smoothstep(0.30, 0.70, hx.x)); /* uneven heaps */
          float rut = saturate(rb2.b * 1.6) * 0.8;
          v.c *= 1 - 0.28 * rut;
          v.c *= 1 - 0.34 * rk + 0.16 * bm;
          v.n -= rn;
          v.c *= 1 - 0.42 * saturate(1 - gx_ / 0.09) * fine;
          v.c = lerp(v.c, g.c,
                     0.30 * smoothstep(1.4, 0, ge) *
                         smoothstep(0.45, 0.62, gt)); // the grass throws a shadow, soil has washed in
          [branch] if (gFp < 0.05) {
            float2 sd2 = sunDir.xz * 0.022 / max(sunDir.y, 0.35);
            float3 b1 = flecks(q, 0.13, 0.30, 0.006, 0.019, 61);
            float sh1 = flecks(q + sd2 * 0.6, 0.13, 0.30, 0.006, 0.019, 61).x * (1 - b1.x);
            v.c *= 1 - 0.45 * sh1;
            v.c = lerp(v.c, float3(0.24, 0.23, 0.205) * (0.35 + 0.95 * b1.y), b1.x * 0.70);
          } // bigger stones, each with its own shade
          g = mixG(g, v, gw);
          gK = lerp(gK, float4(0, 0, 1, 0), gw);
          r = lerp(r, 0.95, gw);
        }
        [branch] if (ge > -1.6 && ge < 0.6 && gFp < 0.014) {
          float out_ = exp(-max(-ge, 0) / 0.55);
          pebbles(g, q, out_ * (1 - gw), 63);
        } // stones thrown out into the grass
        float pe = min(zn.w + wob * 0.35, al > 17 ? zn.y + wob * 0.7 : 9);
        [branch] if (pe < 2.2) pave(g, r, wetK, q, dx, dy, N1, N2, N3, pe, zn.z);
      } // the pit lane runs into the track
      if (street) wetK = 1;
      // the strip behind the kerb
      float kr0 = rb.r * saturate(0.3 + abs(load));
      hang =
          gK.w * fine *
          ((g.h - 0.30) * 0.10 +
           0.13 * smoothstep(0.42, 0.72,
                             noiseT
                                 .SampleGrad(sWrap, float2(st * 0.23, 0.37 + sg * 0.2),
                                             float2(ux.y * 0.23, 0), float2(uy.y * 0.23, 0))
                                 .g) +
           0.05 *
               noiseT.SampleGrad(sWrap, float2(st * 1.7, 0.11), float2(ux.y * 1.7, 0), float2(uy.y * 1.7, 0))
                   .b);
      float ks = 7.5 + kw, kx = saturate((kerb - 0.25) / 0.34),
            k2 = 2.0 * sqrt(kx * (2 - kx)) /* one smooth line with a round end */, rag = beh == 2 ? 0 : -hang,
            onB = saturate((al - ks) / aw + 0.5) * saturate((ks + k2 + rag - al) / aw + 0.5) * step(0.05, k2);
      [branch] if (onB > 0 && beh > 0) {
        if (beh == 1) {
          float fib = noiseT.SampleGrad(sWrap, q * 2.9, dx * 2.9, dy * 2.9).g * 0.6 +
                      noiseT.SampleGrad(sWrap, q.yx * 0.83 + q * 0.21, dx.yx * 0.83 + dx * 0.21,
                                        dy.yx * 0.83 + dy * 0.21)
                              .b *
                          0.4;
          float3 t = float3(0.034, 0.090, 0.032) * (0.65 + 0.7 * fib) * lerp(0.8, 1.25, N3.r);
          float sj = abs(frac(st / 4 + 0.5) - 0.5) * 4;
          t *= 1 - 0.4 * saturate(1 - (sj - 0.01) / max(fs, 0.012));
          t = lerp(t, 0.09, smoothstep(0.55, 0.85, N3.b) * 0.35);
          gK = lerp(gK, float4(0, 0.6, 0, 0.4), onB);
          g.c = lerp(g.c, t, onB);
          g.n *= 1 - 0.5 * onB;
          r = lerp(r, 0.95, onB);
          wetK *= 1 - 0.75 * onB;
        } else {
          GS a = gnd(1, q * 0.27 + 0.5, dx * 0.27, dy * 0.27); /* painted tarmac */
          float xk = al - ks,
                wn1 = noiseT
                          .SampleGrad(sWrap, float2(st * 0.0105, al * 0.31 + sg * 0.3),
                                      float2(ux.y * 0.0105, ux.x * 0.31), float2(uy.y * 0.0105, uy.x * 0.31))
                          .g,
                wn2 = noiseT
                          .SampleGrad(sWrap, float2(st * 0.19, al * 0.67), float2(ux.y * 0.19, ux.x * 0.67),
                                      float2(uy.y * 0.19, uy.x * 0.67))
                          .r,
                path = smoothstep(0.50, 0.70, wn1 + 0.13 * smoothstep(1.1, 0.2, xk)),
                edg = smoothstep(0.30, 0.0, k2 + rag - xk),
                wear = saturate(
                           ((wn2 - 0.5) * 1.2 + (0.5 - a.h) * 0.6 * fine + path * 0.40 + edg * 0.30 - 0.36) *
                           4.5) *
                       saturate(0.10 + path + edg);
          float3 gp = float3(0.032, 0.142, 0.082) * lerp(0.84, 1.08, N3.g) * lerp(0.86, 1.10, N1.r) *
                      (0.90 + 0.20 * a.h) *
                      (0.90 + 0.20 * noiseT
                                         .SampleGrad(sWrap, float2(al * 0.67, st * 0.03),
                                                     float2(ux.x * 0.67, ux.y * 0.03),
                                                     float2(uy.x * 0.67, uy.y * 0.03))
                                         .b); /* roller marks */
          a.n *= lerp(0.45, 1, wear);
          gK = lerp(gK, float4(wear, 1 - wear, 0, 0), onB);
          gp = lerp(gp, dot(gp, 0.333).xxx * 1.30, 0.30);
          a.c = lerp(gp, a.c * 0.62, saturate(wear * 0.80 + path * 0.16));
          a.c *= 1 - 0.45 * smoothstep(0.10, 0.0, xk);
          float dst = saturate(smoothstep(0.40, 0.85, N3.b * 0.5 + N1.g * 0.35 + (1 - a.h) * 0.35) * 0.45 +
                               0.35 * smoothstep(k2 * 0.55, k2, al - ks + wob * 0.3));
          a.c = lerp(a.c, float3(0.142, 0.128, 0.104), 0.12 + dst * 0.62);
          a.c *= 1 - 0.65 * saturate(arcs + 0.45 * kr0 * smoothstep(1.3, 0.1, al - ks));
          g = mixG(g, a, onB);
          r = lerp(r, 0.86, onB);
          wetK = max(wetK, onB);
        }
      }
      // painted run-off
      [branch] if (pnt > 0 && outer > 0 && corner > 0.05 && street) {
        float rg = ew * 0.6,
              a = al - 10.9 +
                  (noiseT
                       .SampleGrad(sWrap, float2(st * 0.31, 0.9), float2(ux.y * 0.31, 0),
                                   float2(uy.y * 0.31, 0))
                       .g -
                   0.5) *
                      0.05,
              on = step(0.5, corner) * saturate((al + rg - 10.9) / aw) * saturate((20.4 + rg - al) / aw);
        float3 pc = 0;
        float pk = 0;
        float3 blue = float3(0.036, 0.092, 0.235), red = float3(0.24, 0.048, 0.045), whi = 0.47;
        if (pnt == 1) {
          pc = a < 3.2 ? blue : a < 3.55 ? whi : a < 5.6 ? red : a < 5.95 ? whi : blue;
          pk = 1;
        } else if (pnt == 2) {
          float d = frac((al + st) / 4.2) * 4.2;
          pc = d < 2.1 ? blue : whi;
          pk = d < 2.1 ? 1 : 1;
          pc = a < 0.3 || a > 9.15 ? whi : pc;
        } else {
          float d = frac((abs(al - 15.6) * 1.2 + st) / 6) * 6;
          pc = d < 1.2 ? whi : red;
          pk = d < 2.4 ? 1 : 0;
        }
        float wn1 = noiseT
                        .SampleGrad(sWrap, float2(st * 0.0085, al * 0.16 + sg * 0.37),
                                    float2(ux.y * 0.0085, ux.x * 0.16), float2(uy.y * 0.0085, uy.x * 0.16))
                        .r,
              wn2 = noiseT
                        .SampleGrad(sWrap, float2(st * 0.17, al * 0.49), float2(ux.y * 0.17, ux.x * 0.49),
                                    float2(uy.y * 0.17, uy.x * 0.49))
                        .g,
              path = smoothstep(0.52, 0.72, wn1 + 0.14 * smoothstep(15.5, 10.9, al)),
              edg = smoothstep(0.40, 0.0, al + rg - 10.9) + smoothstep(0.40, 0.0, 20.4 + rg - al);
        float wear = saturate(
            saturate(((wn2 - 0.5) * 1.25 + (0.5 - g.h) * 0.6 * fine + path * 0.42 + edg * 0.24 - 0.38) *
                     4.5) *
                saturate(0.08 + path + edg) +
            path * 0.20 + arcs * outer * 0.35);
        pc = lerp(pc, dot(pc, 0.333) * 1.1, 0.24);
        pc = lerp(pc, float3(0.150, 0.138, 0.116),
                  0.08 + 0.26 * smoothstep(0.45, 0.72, N1.g * 0.7 + N2.b * 0.3));
        pc =
            pc * lerp(0.86, 1.05, N3.g) * (0.92 + 0.16 * g.h) *
            (0.90 + 0.20 * noiseT
                               .SampleGrad(sWrap, float2(al * 0.67, st * 0.03),
                                           float2(ux.x * 0.67, ux.y * 0.03), float2(uy.x * 0.67, uy.y * 0.03))
                               .b);
        {
          float pq = on * pk * (1 - wear);
          gK = lerp(gK, float4(0, 1, 0, 0), pq);
          g.n *= 1 - 0.55 * pq;
        }
        g.c = lerp(g.c, pc, on * pk * (1 - wear * 0.85));
        r = lerp(r, 0.75, on * pk * (1 - wear));
      }
      if (street && pnt == 0 || street && corner < 0.3) {
        float d = abs(al - 15.0), dash = band(frac(st / 9) * 9, 0, 3);
        float wl = saturate((0.06 - d) / aw + 0.5) * dash;
        g.c = lerp(g.c, 0.50, wl * 0.55 * smoothstep(0.75, 0.35, N3.r));
      }
      // slides and spins, dust and dirt at the foot of the wall
      if (street || outer < 0.5 || al < 9.5) {
        float sl = saturate(arcs * lerp(0.35, 1, outer) + rb2.g * brake * 0.5 + rb.b * 0.12);
        g.c *= 1 - 0.66 * sl * (street ? 1 : 0.35);
      }
      float foot = smoothstep(19.6, 22.0, al + wob * 0.8) * open_;
      g.c = lerp(g.c, street ? float3(0.085, 0.076, 0.062) * (0.6 + 0.8 * N4.r) : g.c * 0.62,
                 foot * (street ? 0.62 : 0.8));
      s.ao *= 1 - 0.45 * smoothstep(21.2, 22.0, al) * open_;
    }
    else {
      g.c = 0.1;
      g.h = 0.5;
      g.n = 0;
    }
    // the kerb: painted concrete with ridges, rubbed black where cars use it
    float onK = saturate((al - 7.5) / aw + 0.5) *
                saturate((7.5 + kw - al - (beh == 0 && al > 7.6 ? hang : 0)) / aw + 0.5) * step(0.04, kw);
    [branch] if (onK > 0) {
      float style = frac(p1 * 0.1373), per = 1.3, sw = frac(st / (2 * per)) * 2 * per;
      float3 ca = style < 0.80 || style > 0.93 ? float3(0.33, 0.024, 0.027)
                  : style < 0.87               ? float3(0.022, 0.075, 0.25)
                                               : 0.028,
             cb = style > 0.93 ? float3(0.42, 0.29, 0.035) : float3(0.52, 0.515, 0.50);
      float cov = saturate(0.5 + (per * 0.5 - abs(sw - per * 0.5)) / max(fs, 0.012));
      float3 k = lerp(cb, ca, cov);
      GS a = gnd(1, q * 0.6, dx * 0.6, dy * 0.6);
      float x = (al - 7.5) / 1.42;
      float xo = 7.5 + kw - al, bk = floor(st / per), hb = hash(float2(bk, sg * 3 + 7.7)),
            hb2 = frac(hb * 57.31), hb3 = frac(hb * 191.7), jd = abs(frac(st / per + 0.5) - 0.5) * per;
      // solid paint, every block with its own age; chips only on a few, from their edges inwards
      k *= lerp(0.84, 1.06, hb) * (0.95 + 0.10 * N1.r);
      k = lerp(k, k * 0.72 + 0.045,
               0.05 + 0.50 * hb2 * hb2 +
                   0.45 * smoothstep(0.42, 0.66, N1.g)); /* in some corners the sun has bleached the paint */
      k *= 0.95 + 0.10 * N4.r;
      float2 cs = float2(0.41, 0.83) * lerp(0.6, 2.6, hb2) * (hb > 0.5 ? 1 : -1), co = float2(hb, hb2) * 7.3;
      float cn = noiseT
                     .SampleGrad(sWrap, float2(st, al) * cs + co, float2(ux.y, ux.x) * cs,
                                 float2(uy.y, uy.x) * cs)
                     .r,
            lipd = min(jd, xo);
      float wear = saturate((cn * 0.62 + N4.g * 0.38 + 0.22 * smoothstep(0.16, 0.0, lipd) +
                             (0.5 - a.h) * 0.75 * fine - lerp(0.98, 0.74, hb3 * hb3)) *
                            4.5);
      k = lerp(k, k * 0.30 + a.c * 0.85, wear * 0.80);
      k *= 0.91 + 0.18 * noiseT
                             .SampleGrad(sWrap, float2(al * 0.67 + hb, st * 0.10),
                                         float2(ux.x * 0.67, ux.y * 0.10), float2(uy.x * 0.67, uy.y * 0.10))
                             .b; /* roller marks */
      gK = lerp(gK, float4(wear * 0.8, 1 - wear * 0.8, 0, 0), onK);
      // rubber where wheels run: the inner third, more in the busy stretches; dust lies on the outer part
      float lw = noiseT
                     .SampleGrad(sWrap, float2(st / 43 + 0.3 * sg, 0.2), float2(ux.y / 43, 0),
                                 float2(uy.y / 43, 0))
                     .g,
            wheel = smoothstep(0.0, 0.10, x) * smoothstep(0.66, 0.20, x + (N3.r - 0.5) * 0.25),
            busy = saturate(abs(load) * 1.4) * lerp(0.55, 1, outer);
      float2 ku = float2((al - 7.5) * 0.34 + st * 0.0021, st / 41), kx = float2(ux.x * 0.34, ux.y / 41),
             ky = float2(uy.x * 0.34, uy.y / 41);
      float2 fu = float2((al - 7.5) / 5.2 + st * 0.017 + 0.3 * sg, st / 29),
             fx = float2(ux.x / 5.2 + ux.y * 0.017, ux.y / 29),
             fy = float2(uy.x / 5.2 + uy.y * 0.017, uy.y / 29),
             fv = float2((al - 7.5) / 6.1 - st * 0.013 + 0.61, st / 37 + 0.2),
             gx2 = float2(ux.x / 6.1 - ux.y * 0.013, ux.y / 37),
             gy2 = float2(uy.x / 6.1 - uy.y * 0.013, uy.y / 37);
      float fan =
          (1 - (1 - skidT.SampleGrad(sWrap, fu, fx, fy).r) * (1 - skidT.SampleGrad(sWrap, fv, gx2, gy2).r)) *
          smoothstep(0.02, 0.22, x) * smoothstep(1.0, 0.45, x) * lerp(0.35, 1, busy) *
          lerp(0.6, 1.2, hb3); /* fans of thin tyre smears over the middle of the blocks */
      float rubk =
          saturate(wheel * (0.05 + busy * (0.12 + 0.62 * smoothstep(0.42, 0.72, lw))) * (0.75 + 0.5 * N4.g) +
                   rubT.SampleGrad(sWrap, ku, kx, ky).g * wheel * 0.45 * busy + arcs * 0.85 +
                   saturate(fan * 1.5) * 0.62);
      k = lerp(k, 0.030, rubk * 0.80);
      k = lerp(k, float3(0.13, 0.11, 0.085),
               smoothstep(0.55, 0.05, xo) * (0.08 + 0.55 * smoothstep(0.45, 0.70, N3.g)));
      // low ribs across the way of travel, flat where they are worn, not seen from far; joints of different
      // width; blocks that sit a little differently
      float rp = 0.186, rf = smoothstep(0.095, 0.020, fs) * (0.65 + 0.35 * hb3) * (1 - 0.30 * wheel),
            ph = st * 2 * PI / rp, rw = smoothstep(0.03, 0.16, x) * smoothstep(0.05, 0.16, xo);
      float2 nr = T.xz * -sin(ph) * 0.34 * rf * rw + T.xz * (hb2 - 0.5) * 0.09 + Lf.xz * (hb3 - 0.5) * 0.09;
      k *= 1 - rw * rf *
                   (0.10 * saturate(-cos(ph) * 1.2) + 0.40 * smoothstep(0.80, 1.0, -cos(ph)) *
                                                          lerp(0.4, 1, N4.b)); /* dirt lies in the grooves */
      float jw = lerp(0.002, 0.010, hash(float2(floor(st / per + 0.5), 4.4 + sg)));
      k *= 1 - 0.62 * saturate((jw - jd) / max(fs, 0.004) + 0.5) * saturate(jw * 2 / max(fs, 0.004));
      k = lerp(k, a.c * 1.15, 0.6 * smoothstep(0.06, 0.02, xo + (N4.r - 0.5) * 0.10));
      k *= 1 - 0.5 * smoothstep(0.045, 0.0, al - 7.5); // bare lip outside, dirty seam at the white line
      g.c = lerp(g.c, k, onK);
      g.n = lerp(g.n, a.n * 0.35 + nr - Lf.xz * sg * 0.05, onK);
      r = lerp(r, lerp(0.75, 0.86, wear) - rubk * 0.10, onK);
      wetK = max(wetK, onK * 0.8);
      s.ao *= 1 - 0.30 * onK * smoothstep(0.05, 0.0, xo);
    }
    // the track
    float onT = saturate((7.5 - al) / aw + 0.5);
    [branch] if (onT > 0) {
      GS a = gnd(0, q * 0.41, dx * 0.41, dy * 0.41);
      float3 a2 = gndC.SampleGrad(sWrap, float3(q.yx * 0.093 + 0.2, 0), dx.yx * 0.093, dy.yx * 0.093).rgb;
      float3 c = lerp(a.c, a2, 0.40) * 0.70 * lerp(0.92, 1.08, N1.r) * lerp(0.95, 1.05, N3.r) *
                 lerp(0.92, 1.08, N2.g);
      float rr = 0.86 + 0.08 * a.h;
      // years of use, painted: lanes of the paver and their joints, new surface, patches, sealed cracks,
      // stains, leaks, dust, scrapes
      float2 rw = roadT
                      .SampleGrad(sWrap, float2(lat / 16 + 0.5, st / 256), float2(ux.x / 16, ux.y / 256),
                                  float2(uy.x / 16, uy.y / 256))
                      .rg;
      float seam = rw.g;
      c *= 0.5 + rw.r;
      c = lerp(c, 0.030, seam * 0.72);
      rr = lerp(rr, 0.92, seam);
      a.n *= 1 - 0.6 * seam;
      float line0 = (i.c.b * 2 - 1) * 5.2, x = lat - line0, xw = x + (N1.b - 0.5) * 1.3 + (N3.g - 0.5) * 0.35,
            use = saturate(0.74 + 0.38 * max(brake, abs(load)) + (N1.g - 0.5) * 0.3);
      // the racing line is made of hundreds of thin lines, more of them where the wheels run; in places it is
      // polished pale instead of black
      float2 k1 = skidT
                      .SampleGrad(sWrap, float2(lat / 16 + 0.5, st / 128), float2(ux.x / 16, ux.y / 128),
                                  float2(uy.x / 16, uy.y / 128))
                      .rg,
             k2_ = skidT
                       .SampleGrad(sWrap, float2(lat / 11.3 + 0.27, st / 83 + 0.61),
                                   float2(ux.x / 11.3, ux.y / 83), float2(uy.x / 11.3, uy.y / 83))
                       .rg;
      float fibre = saturate((rb.r * 0.55 + rb2.r * 0.45 - 0.30) * 2.0) * 0.62 +
                    saturate((k1.r + k2_.r) * 1.5) * 0.38,
            wh = exp(-pow((abs(xw) - 0.82) / 0.50, 2)), wide = exp(-pow(abs(xw) / 2.1, 3)),
            pol = smoothstep(0.50, 0.66, N2.r) * (1 - brake);
      float rub = saturate((wide * 0.62 + wh * 0.42) * use * (0.42 + 0.78 * fibre)) * (1 - 0.50 * pol);
      c *= lerp(1, 0.60, rub);
      c *= 1 + 0.16 * pol * wide * (0.5 + fibre);
      rr -= rub * 0.05 + pol * wide * 0.06;
      a.n *= 1 - 0.55 * rub;
      float busyM = lerp(0.55, 1, smoothstep(0.36, 0.62, N1.g)),
            mk = max(rb.g, rb2.g * 0.8) * saturate(1.15 - abs(x) / 4.2) * 0.8 * smoothstep(0.08, 0.6, brake),
            ln_ = smoothstep(
                0.10, 0.80,
                1 - (1 - k1.r) *
                        (1 - 0.8 * k2_.r)); /* single marks: dozens of them, of every age and width */
      mk = 1 - (1 - saturate(mk)) * (1 - saturate(arcs)) *
                   (1 - saturate(ln_ * lerp(1.05, 1.35, max(brake, slideK * 0.6)) * busyM));
      c *= 1 - 0.66 * mk;
      rr -= mk * 0.04;
      gS = lerp(1, (1 - 0.65 * saturate(rub * 1.1)) * (1 - 0.75 * saturate(mk)), onT);
      float off = smoothstep(2.2, 4.4, abs(x));
      c *= 1 + off * float3(0.13, 0.115, 0.09);
      float2 cu = float2(lat / 5.3 + st * 0.011, st / 43), cx = float2(ux.x / 5.3 + ux.y * 0.011, ux.y / 43),
             cy = float2(uy.x / 5.3 + uy.y * 0.011, uy.y / 43);
      float crumbs = rubT.SampleGrad(sWrap, cu, cx, cy).a * off * (0.35 + 0.65 * abs(load)) *
                     smoothstep(0.30, 0.65, N1.b * 0.5 + N3.b * 0.5);
      c = lerp(c, 0.018, crumbs * 0.55);
      float mb = off * smoothstep(7.4, 5.6, al) * (0.32 + 0.68 * saturate(abs(load) + brake)) *
                 smoothstep(0.38, 0.58, N3.b * 0.6 + N1.g * 0.4);
      c *= 1 - 0.13 * mb;
      [branch] if (gFp < 0.03) { /* marbles: crumbs of rubber beside the line */
        float3 m1 = flecks(q * float2(1.0, 0.55) + q.yx * 0.31, 0.055, 0.50 * mb, 0.002, 0.0055, 51),
               m2 = flecks(q.yx * float2(0.6, 1.0) - q * 0.23 + 3.7, 0.12, 0.30 * mb, 0.003, 0.008, 53);
        c = lerp(c, 0.024, max(m1.x, m2.x) * 0.8); /* small and drawn out, never round */
      }
      [branch] if (p1 - st < 210) {
        float u = abs(abs(lat) - 3.2),
              la = saturate((0.21 - abs(u - 0.80)) / max(aw, 0.06) + 0.5) * smoothstep(210, 190, p1 - st);
        c *= 1 - 0.62 * la * saturate(0.25 + 0.9 * fibre + 0.6 * k1.g);
      } // black tracks of every start
      // white lines and grid places, worn and grey
      float4 wm = 0.5;
      [branch] if (al > 7.1 || p1 - st < 200 || st < 1) wm = wearT(
          float2(st, lat) * 0.37, float2(ux.y, ux.x) * 0.37, float2(uy.y, uy.x) * 0.37, st * 0.31 + N3.g * 3);
      float pw = 1 - 0.80 * smoothstep(0.30, 0.78, wm.g * 0.62 + (1 - a.h) * 0.62 + N3.b * 0.22 - 0.16);
      pw *= lerp(1, 0.80, smoothstep(0.45, 0.70, N1.b));
      float wj = (wm.b - 0.5) * 0.008 + (N4.g - 0.5) * 0.005;
      float wl = saturate((al + wj - 7.27) / aw + 0.5) * saturate((7.46 - al + wj) / aw + 0.5);
      float3 white =
          float3(0.60, 0.595, 0.575) * (0.80 + 0.25 * wm.b) * (1 - 0.70 * saturate(rub * 1.2 + mk));
      float dG = p1 - st, bx = 0;
      if (dG > 0 && dG < 200) {
        float row = floor(dG / 8), fz = frac(dG / 8) * 8, sd = fmod(row, 2) < 1 ? 3.2 : -3.2,
              u = abs(lat - sd);
        bx = saturate((1.35 - u) / aw + 0.5) * band(fz, 1.0, 1.16) +
             saturate((0.07 - abs(u - 1.28)) / aw + 0.5) * band(fz, 1.0, 2.6);
      }
      float sf = band(st, 0.0, 0.62);
      wl = max(wl, saturate(bx));
      c = lerp(c, white, wl * pw);
      rr = lerp(rr, 0.75, wl * pw);
      c = lerp(c, white, sf * pw);
      a.c = c;
      {
        float wp = saturate(max(wl, sf) * pw);
        gK = lerp(gK, float4(1 - wp, wp, 0, 0), onT);
      }
      g = mixG(g, a, onT);
      r = lerp(r, rr, onT);
      wetK = max(wetK, onT) * lerp(1, saturate(1.0 - 0.30 * rub), onT);
    }
    float nk = lerp(lerp(1, 0.60, gK.x), 0.22, saturate(dist / 90));
    float2 m = g.n * nk;
    s.n = normalize(float3(m.x, sqrt(saturate(1 - dot(m, m))), m.y));
    s.alb = g.c;
    s.rough = r;
  }
  else if (id == 1) { // land
    float4 z = zoneAt(q);
    float d = z.x, sd = z.y, con = z.z, wob = (N4.r - 0.5) * 0.5 + (N3.g - 0.5) * 0.9;
    float3 nn = normalize(i.n);
    float far_ = smoothstep(110, 128, d);
    float4 wl_ = wildAt(q);
    gTall = smoothstep(-1.6, 0.6, wl_.x + wob + (N3.r - 0.5) * 1.4);
    float tall = smoothstep(-0.9, 1.5, wl_.x + wob) * (1 - 0.6 * far_);
    GS g;
    [branch] if (tall < 0.999) g = lawn(q, dx, dy, N1, N2, N3, 0.6);
    else {
      g.c = 0.08;
      g.h = 0.5;
      g.n = 0;
    }
    float2 cq = q + (N2.rg - 0.5) * 60, ce = cq / float2(210, 165);
    float2 cid = floor(ce), cf = abs(frac(ce) - 0.5);
    float ch = hash(cid + 3.1);
    if (i.m.z == 0) {
      float3 crop = ch < 0.30   ? float3(1.75, 1.42, 0.95)
                    : ch < 0.45 ? float3(1.25, 0.95, 0.8)
                    : ch < 0.72 ? float3(0.75, 0.95, 0.75)
                                : float3(1.08, 1.12, 0.9);
      g.c *= lerp(1, crop, far_ * 0.75);
      {
        float2 sd_, sq = q + (N1.rg - 0.5) * 7;
        sincos(ch * 37.0, sd_.y, sd_.x);
        float sw = dot(sq, sd_) / 5.5, sf_ = (abs(dot(dx, sd_)) + abs(dot(dy, sd_))) / 5.5;
        g.c *= 1 + far_ * saturate(1.4 - sf_ * 1.6) *
                       (0.085 * clamp(sin(sw * PI) * 2.5, -1, 1) -
                        0.13 * saturate(1 - abs(frac(sw * 0.25) - 0.5) * 4 * 5.5 / 0.7) *
                            min(1, 0.13 / max(sf_, 0.01)));
      } /* swaths of the mower and the lanes of the tractor */
      float hedge = smoothstep(0.485, 0.496, max(cf.x, cf.y));
      g.c = lerp(g.c, float3(0.022, 0.032, 0.013), hedge * far_ * 0.85);
    }
    [branch] if (tall > 0) meadow(g, tall, q, dx, dy, N1, N2, N3, N4);
    float r = 0.95;
    g.c *=
        1 - 0.40 * tall * smoothstep(90, 60, dist / clamp(zoomK(), 0.67, 4.2)) * smoothstep(0.62, 0.40, gV.y);
    stand(g, q, N3.r, N4.r);
    {
      float hr = wl_.z * max(smoothstep(22.3, 22.9, d) * smoothstep(25.0, 24.4, d) * 0.8,
                             smoothstep(27.9, 28.9, d) * smoothstep(32.4, 31.0, d)),
            hk = saturate((hr - 0.30 + (N4.g - 0.5) * 0.5 + (g.h - 0.5) * 0.5) *
                          3); /* brambles and nettles: leaves cover the ground between them too, from the air
                                 it is one low thicket */
      g.c = lerp(g.c,
                 dot(g.c, float3(0.3, 0.6, 0.1)) *
                     lerp(float3(0.52, 0.72, 0.30), float3(0.78, 0.94, 0.46), smoothstep(0.35, 0.65, N3.b)) *
                     (0.45 + 0.9 * g.h),
                 hk * 0.9);
    }
    float wo = smoothstep(0.28, 0.52, wl_.y + (N3.r - 0.5) * 0.35);
    [branch] if (wo > 0) floorW(g, r, wo, q, dx, dy, N1, N3, N4);
    gK = float4(0, 0, 0, 1);
    float e = min(sd + wob * 0.7, z.w + wob * 0.35);
    [branch] if (e < 2.2) pave(g, r, wetK, q, dx, dy, N1, N2, N3, e, con);
    float nk = lerp(1, 0.25, saturate(dist / 110));
    s.n = normalize(nn + float3(g.n.x, 0, g.n.y) * nk);
    s.alb = g.c;
    s.rough = r;
  }
  else { // pit lane
    GS a = gnd(0, q * 0.37, dx * 0.37, dy * 0.37);
    s.alb = a.c * pow(abs(i.c.rgb), 2.2) * 6 * lerp(0.82, 1.1, N3.g) * lerp(0.85, 1.12, N1.r);
    float2 m = a.n * 0.7;
    s.n = normalize(float3(m.x, 1, m.y));
    s.rough = 0.82;
    wetK = 1;
    float o_ = abs(uv.x), ln = saturate((0.07 - abs(o_ - 4.05)) / (fwidth(uv.x) + 1e-4) + 0.5) *
                               smoothstep(0.98, 0.62, (1 - a.h) * 0.8 + N4.r * 0.4);
    s.alb *= 1 - 0.24 * exp(-pow((o_ - 0.85) / 0.38, 2));
    s.alb = lerp(s.alb, 0.52 * (0.7 + 0.35 * N3.r), ln);
    gK = float4(1 - ln, ln, 0, 0);
  }
  return finGround(s, i, wetK, dist, vd);
}
// ---------------------------------------------------------------- fine mesh, ropes, wires, long grass:
// blended, so they never shimmer
struct ThO {
  float4 sv : SV_Position;
  float3 p : P;
  float3 n : N;
  float2 uv : U;
  float4 c : C;
  nointerpolation uint4 m : M;
  float a : A;
};
ThO thinVS(WV v) {
  ThO o;
  float3 p = v.p;
  o.n = v.n.xyz;
  o.a = 1;
  if (v.m.x == 24) {
    float w = max(dot(float4(p, 1), float4(VP[0][3], VP[1][3], VP[2][3], VP[3][3])), 0.05),
          px = w * 2 / (res.y * length(float3(VPn[0][1], VPn[1][1], VPn[2][1]))), h = max(v.uv.y, 0.75 * px);
    float3 V = normalize(cam - p);
    p += normalize(cross(v.n.xyz, V) + 1e-6) * v.uv.x * h;
    o.a = v.uv.y / h;
    o.n = V;
  } else if (v.m.x == 25 && v.uv.y < 0.5)
    p.xz += float2(sin(time * 1.9 + p.x * 0.8), cos(time * 1.6 + p.z * 0.9)) * 0.018;
  o.p = p;
  o.uv = v.uv;
  o.c = v.c;
  o.m = v.m;
  o.sv = mul(float4(p, 1), VP);
  return o;
}
// share of a pixel covered by lines of width w every P metres, exact for a box filter
float lines(float x, float P, float w, float f) {
  f = max(f, 1e-4);
  float2 e = float2(x + f * 0.5, x - f * 0.5) / P;
  float2 k = floor(e) * w + min((e - floor(e)) * P, w);
  return saturate((k.x - k.y) / f);
}
float rope(float x, float c, float w, float f) {
  return saturate((min(x + f * 0.5, c + w * 0.5) - max(x - f * 0.5, c - w * 0.5)) / f);
}
float4 thinPS(ThO i) : SV_Target {
  uint id = i.m.x;
  Surf s;
  s.p = i.p;
  s.n = normalize(i.n);
  s.metal = 0;
  s.rough = 0.6;
  s.coat = 0;
  s.ao = 1;
  s.emi = 0;
  s.alb = pow(abs(i.c.rgb), 2.2);
  float3 vd = cam - i.p, V = normalize(vd);
  if (dot(s.n, V) < 0) s.n = -s.n;
  float a = i.a;
  float2 fw = float2(length(float2(ddx(i.uv.x), ddy(i.uv.x))), length(float2(ddx(i.uv.y), ddy(i.uv.y))));
  if (id == 3) { // debris fence: woven wire standing on its corners, slack between the posts, with a few
                 // steel ropes that do not hang alike
    float3 th = normalize(cross(float3(0, 1, 0), s.n)), tu = cross(th, s.n);
    float vn = abs(dot(V, s.n)), st = frac(i.uv.x / 4), sg = 4 * st * (1 - st), sp = floor(i.uv.x / 4);
    float2 cs = float2(dot(V, normalize(th * 0.62 + tu)), dot(V, normalize(th * 0.62 - tu))),
           w = 0.0029 / clamp(vn / sqrt(max(1 - cs * cs, 0.0025)), 0.16, 1);
    float2 nz = noiseT.SampleLevel(sWrap, i.uv * float2(0.083, 0.11), 0).rg - 0.5,
           g = i.uv + nz * float2(0.030, 0.050);
    float2 q = float2(g.x + g.y * 0.62, g.x - g.y * 0.62);
    float fq = length(float2(fw.x, fw.y * 0.62));
    float m = 1 - (1 - lines(q.x, 0.075, min(w.x, 0.070), fq)) * (1 - lines(q.y, 0.075, min(w.y, 0.070), fq));
    float farN = smoothstep(0.007, 0.040, fq), top = 3.98 + 0.24 * nz.x - 0.10 * sg;
    m = min(m, lerp(0.55, 0.17, farN)) * lerp(1, 0.75, smoothstep(0.05, 0.18, fq)) *
        smoothstep(top + 0.30, top - 0.22,
                   i.p.y); /* far away the wires melt into a thin veil, open at the top */
    float rp = 0;
    [unroll] for (int k = 0; k < 5; k++) {
      float hk = hash(float2(k * 3.1, sp));
      rp = max(rp, rope(i.uv.y + sg * (0.008 + 0.050 * hk) + nz.y * 0.012,
                        0.13 + k * 0.69 + 0.05 * sin(k * 5.0), 0.011, fw.y) *
                       (0.65 + 0.35 * hk));
    }
    a = 1 - (1 - m) * (1 - rp * lerp(1, 0.42, farN));
    s.alb = lerp(0.062 + 0.05 * nz.x, 0.115, farN);
    s.n = normalize(s.n * 0.6 + float3(0, 0.5, 0) + V * 0.4);
  } else if (id == 25) {
    float en = pow(saturate(i.c.a), 0.33) *
               lerp(0.62, 1.12, noiseT.SampleLevel(sWrap, float2(i.uv.x * 0.9, 0.37), 0).b),
          hv = (1 - i.uv.y) /
               max(en, 0.04); /* blades get shorter to the sides of a tuft and differ between them */
    float4 t = stripT.Sample(sWrap, float3(i.uv.x, 1 - min(hv, 1), 0));
    a = saturate(t.a * 1.15) * step(hv, 1);
    s.alb = lerp(t.rgb, dot(t.rgb, float3(0.3, 0.6, 0.1)), 0.30) * pow(abs(i.c.rgb), 2.2) * 1.45;
    s.n = normalize(float3(0, 1, 0) + s.n * 0.35);
    s.rough = 0.9;
  }
  if (a < 0.004) discard;
  float3 c = lit(s, i.sv.xy, true);
  float sh = shStatic(i.p + float3(0, 0.3, 0));
  c = lerp(c, c * 0.45, (1 - sh) * saturate(dot(sunCol, 1)));
  return float4(c * a, a);
}
#include "crowd.hlsli"
POut worldPS(WO i, bool ff : SV_IsFrontFace) {
  if (i.m.x == 6) {
    POut c;
    if (!crowd(i, refl > 0 || p0 > 0, c.col)) discard;
    c.vel = velOf(i.cc, i.pc);
    return c;
  }
  uint id = i.m.x;
  Surf s;
  s.p = i.p;
  s.n = normalize(i.n);
  s.metal = 0;
  s.rough = 0.8;
  s.coat = 0;
  s.ao = 1;
  s.emi = 0;
  s.alb = pow(abs(i.c.rgb), 2.2);
  float3 vd = cam - i.p;
  float dist = length(vd);
  float2 hu = i.uv;
  float hl = 0;
  float3 gn = s.n;
  if (id == 2) {
    hu *= 0.42;
    hl = i.m.y > 0 ? 0 : 1;
  } else if (id == 20)
    hl = i.m.y;
  else if (id == 21) {
    hu = float2(i.uv.x * 0.7, i.uv.y * 0.4);
    hl = 2;
  } else if (id == 22) {
    hu *= 0.9;
    hl = 4;
  }
  float4 hc = hardC.Sample(sWrap, float3(hu, hl));
  float2 hn = hardN.Sample(sWrap, float3(hu, hl)).xy * 2 - 1;
  bool vert = abs(gn.y) < 0.6;
  float along = abs(gn.x) > abs(gn.z) ? i.p.z : i.p.x;
  float pnl = id == 21 ? hash(float2(floor(i.uv.x / 4 + 0.001), 5.3)) : id == 10 ? i.m.z / 251.0 : 0;
  float2 mu = float2(along * 0.31, -i.p.y * 0.42);
  float4 mk =
      maskW.SampleGrad(sWrap, mu * (0.72 + 0.5 * pnl) + float2(pnl * 17.3, pnl * 5.1), ddx(mu), ddy(mu));
  float3 wn = noiseT.Sample(sWrap, float2(along, i.p.y * 2) * 0.13).rgb;
  float fu = fwidth(i.uv.x) + 1e-4, fv = fwidth(i.uv.y) + 1e-4;
  if (id == 2) { // concrete. m.y 1: 4 m blocks along the track, 2: their tops, 0: plain
    s.alb = hc.rgb * i.c.rgb * i.c.rgb;
    s.rough = hc.a;
    s.n = bump(gn, i.p, hu, hn * 0.8);
    float y = i.p.y;
    if (i.m.y > 0) {
      float blk = floor(i.uv.x / 4 + 0.001), bh = hash(float2(blk, 3.7)),
            jx = abs(frac(i.uv.x / 4 + 0.5) - 0.5) * 4;
      s.alb *= (0.80 + 0.36 * bh) * lerp(float3(1, 1, 1), float3(1.03, 0.99, 0.92), frac(bh * 7));
      float gap = saturate(1 - (jx - 0.009 - 0.012 * step(0.72, wn.r)) / max(fu, 0.004));
      s.alb *= 1 - 0.88 * gap;
      s.ao *= 1 - 0.35 * smoothstep(0.10, 0.0, jx);
      if (i.m.y == 1) {
        float2 pin = float2(abs(abs(frac(i.uv.x / 4) - 0.5) * 4 - 1.0), i.uv.y - 0.80);
        s.alb *= 1 - 0.75 * saturate((0.032 - length(pin)) / max(fu, 0.003) + 0.5);
        float2 sk = rubT.Sample(sWrap, float2(i.uv.y * 0.26 + bh * 0.1, i.uv.x / 41)).gr;
        float sc = sk.x * smoothstep(0.02, 0.2, i.uv.y) * smoothstep(0.95, 0.6, i.uv.y);
        s.alb = lerp(s.alb, 0.03, sc * 0.62);
      }
    }
    if (vert) {
      s.alb = lerp(s.alb, s.alb * float3(0.42, 0.40, 0.36), mk.r * 0.62 * smoothstep(0.15, 0.7, wn.g));
      s.alb = lerp(s.alb, float3(0.075, 0.064, 0.048), smoothstep(0.34, 0.0, y + (wn.r - 0.5) * 0.35) * 0.72);
      s.ao *= 0.60 + 0.40 * saturate(y * 2.2);
    } else
      s.alb *= 0.72 + 0.4 * wn.g;
    s.rough = saturate(s.rough);
  } else if (id == 20) {
    if (hl == 3) {
      float2 cl = floor(hu + float2(0.37, 0.21)), cf = hu + float2(0.37, 0.21) - cl;
      float2 ch = frac(float2(hash(cl + floor(i.p.xz * 0.2) * 7.3), hash(cl * 1.7 + 4.1)));
      float2 ed = min(cf, 1 - cf), cu = (hu + ch * 7.3) * float2(ch.x > 0.5 ? 1 : -1, 1);
      float pk = step(ch.y, 0.42) * smoothstep(0.02, 0.22, min(ed.x, ed.y));
      float2 gx = ddx(hu), gy = ddy(hu);
      hc = lerp(hardC.SampleLevel(sWrap, float3(hu, 3), 9), hardC.SampleGrad(sWrap, float3(cu, 3), gx, gy),
                pk);
      hn = (hardN.SampleGrad(sWrap, float3(cu, 3), gx, gy).xy * 2 - 1) * pk;
    } /* old paint: worn in places only, not in every square metre */
    s.alb = hc.rgb * pow(abs(i.c.rgb), 2.2) * (hl == 3 ? 1.25 : 1);
    s.rough = hc.a;
    s.n = bump(gn, i.p, hu, hn);
    if (hl == 2) {
      s.metal = 0.35;
      s.alb *= 1.15;
      s.emi = s.alb * night * 0.07;
    }
    if (vert) {
      s.alb *= 1 - 0.45 * mk.r * wn.g;
      s.alb = lerp(s.alb, float3(0.07, 0.06, 0.045), smoothstep(0.30, 0.0, i.p.y + (wn.r - 0.5) * 0.3) * 0.6);
    }
    if (hl == 5 || hl == 6) {
      s.ao *= 0.75;
    }
  } else if (id == 21) { // steel rail
    float row = floor(i.uv.y), v = frac(i.uv.y), jx = abs(frac(i.uv.x / 4 + 0.5) - 0.5) * 4,
          bh = hash(float2(floor(i.uv.x / 4 + 0.001), row));
    s.alb = hc.rgb * float3(0.76, 0.755, 0.74) * (0.90 + 0.18 * bh);
    s.rough = 0.45 + 0.25 * wn.r;
    s.metal = 0.15;
    s.n = bump(gn, i.p, hu, hn * 0.25);
    float lap = saturate(1 - (abs(jx - 0.16) - 0.004) / max(fu, 0.004));
    s.alb *= 1 - 0.55 * lap;
    float2 bt = float2(abs(jx - 0.08), abs(abs(v - 0.5) - 0.18) * 0.31);
    s.alb *= 1 - 0.5 * saturate((0.016 - length(bt)) / max(fu, 0.003) + 0.5);
    float rust = smoothstep(0.55, 0.9, mk.g * lerp(0.35, 1.15, frac(pnl * 23.7)) + wn.b * 0.5);
    s.alb *= 0.84 + 0.14 * frac(pnl * 7.9) + 0.16 * step(0.93, frac(pnl * 41.3));
    s.alb = lerp(s.alb, float3(0.16, 0.075, 0.035), rust * 0.6);
    s.metal *= 1 - rust;
    float dirtv = saturate(0.25 + 0.55 * (1 - v) * wn.g + smoothstep(0.55, 0.1, i.p.y) * 0.5);
    s.alb = lerp(s.alb, float3(0.10, 0.088, 0.068), dirtv * 0.55);
    float2 sk = rubT.Sample(sWrap, float2(i.p.y * 0.21, i.uv.x / 37)).gr;
    s.alb = lerp(s.alb, 0.03, sk.x * 0.6 * step(0.25, frac(bh * 13)));
    s.ao = 0.55 + 0.45 * saturate(1 - abs(v - 0.5) * 0.6);
    s.ao *= 0.7 + 0.3 * saturate(i.p.y * 1.6);
  } else if (id == 22) { // belts in front of tyres (m.y 0), plastic blocks (1, their tops 2)
    float3 base = pow(abs(i.c.rgb), 2.2);
    s.alb = base * lerp(0.78, 1.12, hc.r);
    s.rough = 0.62;
    s.n = bump(gn, i.p, hu, hn * 0.5);
    float2 sk = rubT.Sample(sWrap, float2(i.uv.y * 0.23 + 0.3, i.uv.x / 33)).gb;
    if (i.m.y == 0) {
      float jx = abs(frac(i.uv.x / 2 + 0.5) - 0.5) * 2;
      s.alb *= 1 - 0.75 * saturate(1 - (jx - 0.008) / max(fu, 0.005));
      float2 bt = float2(abs(frac(i.uv.x / 0.5) - 0.5) * 0.5, min(abs(i.uv.y - 0.10), abs(i.uv.y - 0.95)));
      s.alb *= 1 - 0.7 * saturate((0.020 - length(bt)) / max(fu, 0.003) + 0.5);
      s.n.y += (wn.g - 0.5) * 0.35;
      s.n = normalize(s.n + gn * 0.01);
    } else {
      s.rough = 0.45;
      float y = i.uv.y;
      float gr = min(abs(y - 0.40), abs(y - 0.78));
      if (i.m.y == 1) {
        float k = saturate(1 - gr / 0.045);
        s.n.y += k * (min(y - 0.40, 0) < -0.05 ? 0 : 1) * sign(frac(y / 0.38) - 0.5) * 0.7;
        s.n = normalize(s.n);
        s.alb *= 1 - 0.5 * k;
      }
    }
    float w = smoothstep(0.42, 0.75, mk.g * 0.8 + mk.b * 0.35 + wn.r * 0.2);
    s.alb = lerp(s.alb, dot(s.alb, 0.333) * 0.75, w * 0.5);
    s.alb = lerp(s.alb, 0.03, saturate(sk.x + sk.y * 0.7) * 0.68);
    s.alb = lerp(s.alb, float3(0.085, 0.073, 0.055),
                 smoothstep(0.38, 0.0, i.p.y + (wn.b - 0.5) * 0.4) * 0.75 + 0.10);
    s.ao *= 0.65 + 0.35 * saturate(i.p.y * 1.8);
  } else if (id == 27) {
    float3 c3 = float3(i.uv, i.m.y * 3 + (i.m.z & 3));
    float4 t = crC.Sample(sClamp, c3), d = crN.Sample(sClamp, c3);
    if (t.a < lerp(0.25, 0.75, ignT(i.sv.xy, 0.618034))) discard;
    float3 dye = pow(abs(i.c.rgb), 2.2);
    s.alb = (t.rgb + dye * d.a * 2.5) / t.a;
    d /= t.a;
    if (i.m.z & 8) {
      static const float WST[12] = {0.86, 1.04, 1.07, 1.07, 0.98, 0.99, 0.76, 0.89, 0.81, 0.98, 0.96, 0.86};
      float hh = (1 - i.uv.y) * 2.2;
      bool leg = hh < WST[clamp((int)i.m.y - 52, 0, 11)] + 0.03 && d.a < 0.05 && hh > 0.09;
      if (leg) s.alb = dye * lerp(0.80, 1.05, saturate(dot(s.alb, 1.5)));
      if ((leg && abs(hh - 0.42) < 0.03) || (d.a > 0.05 && abs(hh - 1.20) < 0.03)) s.alb = 0.55;
    }
    d.xy = d.xy * 2 - 1;
    if (i.m.z & 4) d.x = -d.x;
    float3 V1 = normalize(vd), R1 = normalize(cross(float3(0, 1, 0), V1));
    s.n = normalize(R1 * d.x + cross(V1, R1) * d.y + V1 * sqrt(saturate(1 - dot(d.xy, d.xy))));
    s.ao = saturate(d.z);
    s.rough = 0.85;
    gn = vd;
  } else if (id == 28) { // service van: u metres from the middle to the front, v height, colour alpha 1 on
                         // the sides; m.y 1 = with a warning band
    float X = i.uv.x, Y = i.uv.y, e = fwidth(X) + fwidth(Y) + 1e-4;
    bool side = i.c.a > 0.5;
    s.rough = 0.38;
    s.coat = 0.8;
    float3 dirtc = float3(0.12, 0.105, 0.085);
    float ln = 9;
    if (side) {
      ln = min(min(abs(X - 0.02), abs(X - 1.22)), Y > 0.62 ? abs(X + 1.12) : 9);
      if (Y > 1.72) ln = 9;
      if ((i.m.y & 1) && Y > 0.90 && Y < 1.10)
        s.alb = frac((X + Y) / 0.4) < 0.5 ? float3(0.66, 0.17, 0.04) : float3(0.60, 0.52, 0.12);
    }
    s.alb *= 1 - 0.8 * saturate(1 - (ln - 0.004) / max(e, 0.006));
    s.alb = lerp(s.alb, dirtc, 0.55 * smoothstep(1.0, 0.45, Y + (wn.r - 0.5) * 0.5) + 0.06);
    s.alb *= 0.46 + 0.16 * mk.g;
    if (side) {
      s.n =
          normalize(s.n + float3(0, Y > 0.98 ? 0.16 * exp((0.98 - Y) * 7) : -0.26 * exp((Y - 0.98) * 5), 0));
      s.alb *=
          1 - 0.75 * saturate(1 - (min(abs(Y - 1.89), X < -1.12 && X > -2.4 ? abs(Y - 1.17) : 9) - 0.004) /
                                      max(e, 0.006));
    }
    s.alb = lerp(s.alb, dirtc, 0.36 * smoothstep(0.45, 0.8, mk.r) * smoothstep(1.7, 0.7, Y));
    s.coat = 0.35;
    s.rough = 0.46;
    if (side && ((abs(Y - 0.80) < 0.032 && X < 1.95 && X > -2.4) ||
                 (abs(Y - 1.12) < 0.017 && (abs(X - 0.17) < 0.07 || abs(X + 1.0) < 0.07)))) {
      s.alb = 0.035;
      s.rough = 0.7;
      s.coat = 0;
    }
    bool gl = side ? Y > 1.22 && Y < 1.80 && X > 0.10 && X < 1.66 - (Y - 1.22) * 0.98 && abs(X - 1.10) > 0.02
                   : X > 1.02 && X < 1.74;
    if (X < -2.52 && Y > 1.25 && Y < 1.80) gl = true;
    float2 wb = float2(abs(abs(X + 1.20) - 0.60) - 0.52, abs(Y - 1.51) - 0.27);
    if (side && (i.m.y & 2) && max(wb.x, wb.y) < 0) gl = true;
    bool rub = side && !gl &&
               ((i.m.y & 2) && max(wb.x, wb.y) < 0.035 ||
                (Y > 1.19 && Y < 1.83 && X > 0.07 && X < 1.70 - (Y - 1.22) * 0.98));
    if (rub) {
      s.alb = 0.022;
      s.rough = 0.6;
      s.coat = 0;
    }
    if (gl) {
      s.alb = 0.014 + 0.035 * smoothstep(1.72, 1.24, Y) * (0.6 + 0.8 * wn.b);
      s.rough = 0.12;
      s.coat = 0;
      s.n = normalize(s.n + float3(0, 0.05, 0) * (wn.g - 0.5));
    }
    float arch = min(length(float2(X - 1.62, Y - 0.34)), length(float2(X + 1.62, Y - 0.34)));
    if (Y < 0.54 || (side && arch < 0.44)) {
      s.alb = side && arch < 0.42 ? 0.006 : 0.028;
      s.rough = 0.75;
      s.coat = 0;
    }
    if (X > 2.36 && Y > 0.60 && Y < 0.74 && !side) {
      s.alb = 0.012;
      s.coat = 0;
    }
    if (X > 2.12 && side && Y > 0.74 && Y < 0.90) {
      s.alb = 0.55;
      s.rough = 0.15;
    }
  } else if (id == 23) {
    s.alb = signT.Sample(sWrap, i.uv).rgb * 0.92;
    s.rough = 0.45;
    s.alb *= 0.82 + 0.25 * wn.r;
    s.emi = s.alb * lampOn * 0.10;
  } else if (id == 26) {
    float4 t = stripT.Sample(sWrap, float3(i.uv, 1));
    if (t.a < 0.5) discard;
    s.alb = t.rgb * (0.7 + 0.6 * noiseT.Sample(sWrap, i.p.xz * 0.006).r);
    s.rough = 0.95;
    s.n = normalize(float3(0, 0.75, 0) + normalize(vd) * 0.5);
  } else if (id == 5) {
    float2 g = i.uv / float2(2.3, 3.3), id2 = floor(g), f = frac(g);
    float win = band(f.x, 0.2, 0.8) * band(f.y, 0.26, 0.80);
    float on = step(0.60, hash(id2 + i.c.a * 91));
    s.alb *= 0.9 + 0.1 * step(0.08, f.y);
    float3 wc = lerp(float3(1, 0.66, 0.34), float3(0.65, 0.82, 1), step(0.8, hash(id2 + 9)));
    s.rough = lerp(0.8, 0.08, win);
    s.metal = 0;
    s.alb = lerp(s.alb, 0.015, win);
    s.emi = win * on * wc * lampOn * (0.12 + 1.1 * pow(hash(id2 + 4), 2)) * (0.75 + 0.25 * f.y);
  } else if (id == 7) {
    bool fl = i.m.y > 250;
    s.emi =
        s.alb * i.m.y / 255.0 * 40 * lerp(fl ? 0 : 0.15, 1, lampOn) * (i.m.z ? saturate(night * 1.5) : 1) *
        (p0 > 0 ? 1 - 0.95 * lampOn
                : 1); /* m.z: only lit after dark. Car paint mirrors the lamps by itself, see lampMirror */
    s.alb = fl ? lerp(0.22, 0.05, saturate(lampOn * 4)) : 0.05;
    if (fl)
      s.rough = 0.16; /* by day the glass of the floodlights is dull and grey, with the round reflector and
                         the lamp behind it */
    if (fl) {
      float2 q = i.uv.xy * 2 - 1;
      float r = length(q), aa = saturate(1.4 - 2.2 * max(fwidth(q.x), fwidth(q.y))),
            bowl = smoothstep(1.02, 0.90, r);
      float3 sd_ = normalize(cross(s.n, float3(0, 1, 0)) + 1e-5), su = cross(sd_, s.n);
      float day = saturate(1 - lampOn * 4);
      s.alb = lerp(s.alb,
                   s.alb * (0.35 + bowl * (0.75 + 0.95 * saturate(0.5 - 0.5 * q.y * sign(su.y)) +
                                           0.5 * smoothstep(0.55, 0.95, r))) +
                       0.30 * smoothstep(0.13, 0.07, abs(q.y)) * smoothstep(0.42, 0.34, abs(q.x)),
                   aa * day);
      s.n = normalize(s.n + (sd_ * q.x + su * q.y) * (0.45 * bowl * aa * day));
    }
  } else if (id == 8) {
    float4 t = leafT.Sample(sWrap, i.uv);
    if (t.a < 0.4) discard;
    s.alb = pow(abs(t.rgb), 1.6) * i.c.rgb * 0.85;
    s.rough = 0.75;
    s.ao = i.c.a;
    float bl = saturate(dot(-normalize(vd), sunDir));
    s.emi = s.alb * sunCol * 0.05 * pow(bl, 2);
  } else if (id == 10) { // printed boards: m.y picks one of 24, u repeats along the wall
    float4 t = boardT.Sample(sWrap, float3(i.uv.x, clamp(i.uv.y, 0.004, 0.996), i.m.y));
    s.alb = t.rgb;
    s.rough = 0.42 + 0.2 * mk.b;
    float y = 1 - i.uv.y;
    float2 p4 = frac(pnl * float4(13.7, 29.3, 51.9, 87.1)).xy, p5 = frac(pnl * float2(51.9, 87.1));
    s.alb *= 0.86 + 0.16 * mk.b;
    s.alb = lerp(s.alb, dot(s.alb, 0.333) * 0.8, 0.10 + 0.25 * mk.r * wn.g);
    if (i.m.z > 0) {
      s.alb = lerp(s.alb, dot(s.alb, 0.333) * float3(1.06, 1.0, 0.90) + 0.02, 0.06 + 0.40 * pow(p4.x, 6)) *
              (0.84 + 0.18 * p4.y);
      float L = abs(ddx(i.uv.x)) + 1e-5;
      float2 q = float2(i.uv.x * 6.4, y);
      float dent = 0;
      float2 dn = 0;
      [unroll] for (int e = 0; e < 2; e++) {
        float2 c = float2(floor(q.x / 2.9 + e * 0.5) + 0.5 - e * 0.5, 0) * 2.9 +
                   float2((frac(p5.x * (3 + e * 4)) - 0.5) * 1.6, 0.2 + 0.6 * frac(p5.y * (5 + e * 3)));
        float2 d2 = (q - c) * float2(0.8, 0.5);
        float g2 = exp(-dot(d2, d2) * (9 + 14 * p4.y));
        dn += d2 * g2;
        dent += g2;
      }
      dn *= step(0.78, p5.x) * 1.2; /* boards are flat: now and then a shallow dent, never a row of bumps */
      s.n = normalize(s.n + cross(s.n, float3(0, 1, 0)) * (dn.x + sin(q.x * 5.3 + pnl * 40) * 0.035 * p5.y) +
                      float3(0, dn.y, 0));
      float dr = noiseT.SampleLevel(sWrap, float2(q.x * 0.23 + pnl * 9, q.y * 0.021), 0).r;
      s.alb = lerp(s.alb, float3(0.095, 0.085, 0.068), (0.10 + 0.30 * p5.x) * smoothstep(0.48, 0.78, dr));
      s.rough += 0.12 * dr;
      float2 cu = q * float2(0.16, 0.10) + pnl * 7;
      float cn = noiseT.SampleLevel(sWrap, cu, 0).g - 0.5, cw = max(fwidth(q.x) * 0.55, 0.010),
            crs = saturate(1 - abs(cn) / cw) *
                  smoothstep(0.35, 0.65, noiseT.SampleLevel(sWrap, cu * 0.31 + 0.4, 0).b) *
                  saturate(0.03 / cw);
      s.alb *= 1 - 0.30 * crs;
      s.n = normalize(s.n + cross(s.n, float3(0, 1, 0)) * crs * 0.35 * sign(cn));
      s.rough += 0.1 * crs;
    } /* creases in the sheet */
    s.alb = lerp(s.alb, float3(0.10, 0.088, 0.068),
                 smoothstep(0.42, 0.0, y + (wn.r - 0.5) * 0.45) * 0.45 * saturate(1.6 - i.p.y));
    float2 sk = rubT.Sample(sWrap, float2(y * 0.24 + 0.11, i.p.x * 0.017 + i.p.z * 0.013)).gb;
    s.alb = lerp(s.alb, 0.03, saturate(sk.x * 0.8) * 0.55 * saturate(1.5 - i.p.y));
    s.n = normalize(s.n + float3(0, (wn.g - 0.5) * 0.12, 0) +
                    cross(s.n, float3(0, 1, 0)) * (wn.b - 0.5) * 0.16);
    s.emi = s.alb * lampOn * 0.22 * i.c.a;
  } else if (id == 11) {
    s.metal = 0.9;
    s.rough = 0.4;
  } else if (id == 12) {
    s.rough = 0.12;
    s.metal = 0;
    s.coat = 1;
    s.alb *= 0.5;
  }
  if (id != 8 && dot(gn, vd) < 0) s.n = -s.n;
  POut o;
  bool cheap = refl > 0 || p0 > 0;
  o.col = lit(s, i.sv.xy, cheap);
  o.vel = velOf(i.cc, i.pc);
  return o;
}
// ---------------------------------------------------------------- sky, sparks, smoke, rain
struct FO {
  float4 sv : SV_Position;
  float2 uv : U;
};
FO skyVS(uint i : SV_VertexID) {
  FO o;
  float2 p = float2((i << 1) & 2, i & 2);
  o.uv = p;
  o.sv = float4(p * float2(2, -2) + float2(-1, 1), 0, 1);
  return o;
}
POut skyPS(FO i) {
  float2 uv = i.sv.xy / res;
  float4 h = mul(float4(uv * float2(2, -2) + float2(-1, 1), 0.5, 1), invVP);
  float3 d = normalize(h.xyz / h.w - cam);
  if (refl > 0) d.y = abs(d.y);
  POut o;
  o.col = sky(d, true);
  float4 a = mul(float4(cam + d * 5000, 1), VPn), b = mul(float4(cam + d * 5000, 1), prevVP);
  o.vel = velOf(a, b);
  return o;
}
cbuffer Cube : register(b2) {
  float4 fx, fy, fz, fr;
};
float4 envPS(FO i) : SV_Target {
  float2 p = i.uv * 2 - 1;
  float3 d = normalize(fz.xyz + fx.xyz * p.x - fy.xyz * p.y);
  if (fr.x < 0.02) {
    float3 c = sky(float3(d.x, max(d.y, 0), d.z), false);
    if (d.y < 0) c = lerp(c, gndL + 0.02 * lampOn, saturate(-d.y * 12));
    return float4(c, 1);
  }
  float3 t = normalize(cross(abs(d.y) < 0.9 ? float3(0, 1, 0) : float3(1, 0, 0), d)), b = cross(d, t);
  float3 c = 0;
  float w = 0;
  float a = fr.x * fr.x;
  [loop] for (int k = 0; k < 48; k++) {
    float u = (k + 0.5) / 48, ph = k * 2.399963;
    float ct = sqrt((1 - u) / (1 + (a * a - 1) * u)), st = sqrt(1 - ct * ct);
    float3 h = d * ct + (t * cos(ph) + b * sin(ph)) * st, l = reflect(-d, h);
    float nl = saturate(dot(d, l));
    c += envT.SampleLevel(sClamp, l, 0).rgb * nl;
    w += nl;
  }
  return float4(c / max(w, 1e-3), 1);
}
struct Ptl {
  float3 p;
  float size;
  float3 v;
  float life;
  float4 c;
};
StructuredBuffer<Ptl> ptl : register(t0);
Texture2D<float> depthT : register(t1);
struct PO {
  float4 sv : SV_Position;
  float2 uv : U;
  float4 c : C;
  float z : Z;
  nointerpolation float2 k : K;
}; // k: kind and age, light of the bare road
PO ptlVS(uint vi : SV_VertexID, uint i : SV_InstanceID) {
  Ptl q = ptl[i];
  float2 c = float2(vi & 1, vi >> 1) * 2 - 1;
  float3 V = normalize(cam - q.p);
  PO o;
  o.k = float2(q.c.a > 1 ? 1 : -max(q.life, 0.001),
               dot(irr(float3(0, 1, 0)) * 0.12 + sunCol * (max(sunDir.y, 0) * 0.11), 0.333) * 0.6 + 1e-3);
  float3 ax, ay;
  if (o.k.x > 0) {
    float3 dir = normalize(q.v + 1e-4);
    ax = dir * (length(q.v) * 0.018 + q.size);
    ay = normalize(cross(dir, V)) * q.size;
  } else {
    float3 r = normalize(cross(float3(0, 1, 0), V)), u = cross(V, r);
    float an = q.c.r * 31.4;
    float2 ks = 1;
    float3 sm = 0;
    if (q.c.b > 1.5) {
      sm = q.v * 0.02;
      sm -= V * dot(sm, V);
      if (q.c.b < 2.5) {
        float yo = saturate(q.life / 0.60 - 0.25);
        float3 dv = normalize(q.v + float3(0, 0.6, 0));
        float2 fl = float2(dot(dv, r), dot(dv, u));
        an = atan2(fl.y, fl.x) + (an - PI) * 0.40 * (1 - yo) * (1 - yo);
        ks = lerp(1, float2(2.4 * max(length(fl), 0.42), 0.85), yo);
      } /* the puff turns out of the direction of flight; its two axes always stay square to each other, or it
           would shrink to a needle */
    }
    float3 e0 = r * cos(an) + u * sin(an), e1 = u * cos(an) - r * sin(an);
    ax = e0 * (q.size * ks.x + abs(dot(e0, sm)));
    ay = e1 * (q.size * ks.y + abs(dot(e1, sm)));
  } // close to the tyre the water flies in threads, later it is a cloud   // spray is drawn out along its way
    // while the shutter is open
  float3 p = q.p + ax * c.x + ay * c.y;
  o.sv = mul(float4(p, 1), VP);
  o.uv = c;
  o.c = q.c;
  o.z = o.sv.w;
  return o;
}
// smoke, and water torn off by the tyres: each puff is eaten away by noise, more so as it gets old
// What lies in front of the ground also covers the shadow on it. The second output brings the share of light
// on the ground (z of the velocity picture) closer to 1 by the part of the pixel that is smoke, or the blur
// would take a shadow out that is not there
struct PtO {
  float4 c : SV_Target0, v : SV_Target1;
};
PtO over(float3 c, float a, float road) {
  PtO o;
  o.c = float4(c, a);
  float l = dot(c, 0.333), k = l / (l + (1 - a) * road + 1e-5);
  o.v = float4(0, 0, k, k);
  return o;
}
PtO ptlPS(PO i) {
  float r = dot(i.uv, i.uv);
  if (r > 1) discard;
  if (i.k.x > 0) {
    float a = (1 - r);
    return over(i.c.rgb * a * a, 0, i.k.y);
  }
  float d = depthT.Load(int3(i.sv.xy, 0)), zs = 0.1 / max(d, 1e-6),
        soft = saturate((zs - i.z) * 1.6) * saturate((i.z - 1.2) / 5);
  if (soft <= 0) discard;
  bool water = i.c.b > 1.5;
  float age = 1 - saturate(-i.k.x * (i.c.b > 2.5 ? 0.6 : 1.3));
  float n = noiseT.Sample(sWrap, i.uv * 0.20 + i.c.rg * 7).r * 0.62 +
            noiseT.Sample(sWrap, i.uv * float2(0.46, 0.62) + i.c.gr * 5).g * 0.38;
  if (water && i.c.b < 2.5) {
    float yo = saturate(-i.k.x / 0.60 - 0.25);
    n = lerp(n,
             noiseT.Sample(sWrap, i.uv * float2(0.07, 0.80) + i.c.rg * 7).g * 0.65 +
                 noiseT.Sample(sWrap, i.uv * float2(0.16, 1.9) + i.c.gr * 3).b * 0.35,
             yo);
  }
  float e = water ? 0.32 + 0.22 * age : 0.30;
  float a = saturate(((1 - r) * 0.55 + n - e - 0.22) * (water ? 2.3 : 2.0)) * saturate((1 - r) * 1.5) *
            (1 - 0.35 * r) * i.c.a * soft;
  float3 am = dot(irr(float3(0, 1, 0)), 0.333) / PI * float3(1, 1.005, 1.02);
  float3 lt = am * (water ? 0.80 : 0.8) * (0.82 + 0.36 * n) + lampOn * 0.20 + dot(sunCol, 0.333) * 0.07;
  return over(lt * a, a, i.k.y);
}
// the dark pool under a car: what the floor, wings and tyres keep from the open sky, worked out exactly from
// their outlines
struct Pool {
  float3 p;
  float c;
  float s, k, a, b;
};
StructuredBuffer<Pool> pools : register(t0);
struct PlO {
  float4 sv : SV_Position;
  nointerpolation uint i : I;
};
PlO poolVS(uint vi : SV_VertexID, uint i : SV_InstanceID) {
  Pool q = pools[i];
  float2 l = (float2(vi & 1, vi >> 1) * 2 - 1) * (float2(4.4, 2.4) + 2.6 * night) + float2(-0.25, 0);
  PlO o;
  o.i = i;
  o.sv = mul(float4(q.p + float3(q.c * l.x + q.s * l.y, 0.01, -q.s * l.x + q.c * l.y), 1), VP);
  return o;
}
float sdB(float2 p, float2 c, float2 h, float r) {
  float2 q = abs(p - c) - h + r;
  return length(max(q, 0)) + min(max(q.x, q.y), 0) - r;
}
struct PlC {
  float4 c : SV_Target0, v : SV_Target1;
};
// share of the floodlight a car keeps from the ground: one faint shadow for every mast. Car = boxes: four
// tyres, body, sidepods, wings
float fan(float3 p, float2 l, float c, float s) {
  static const float4 BX[8] = {float4(1.55, 0.79, 0.34, 0.15),  float4(1.55, -0.79, 0.34, 0.15),
                               float4(-2.05, 0.77, 0.34, 0.20), float4(-2.05, -0.77, 0.34, 0.20),
                               float4(-0.1, 0, 2.5, 0.26),      float4(-0.55, 0, 1.0, 0.70),
                               float4(2.75, 0, 0.25, 0.92),     float4(-2.9, 0, 0.22, 0.48)};
  static const float2 BH[8] = {float2(0, 0.68),    float2(0, 0.68),    float2(0, 0.68),
                               float2(0, 0.68),    float2(0.08, 0.72), float2(0.05, 0.55),
                               float2(0.08, 0.26), float2(0.45, 0.95)};
  int2 g = int2((p.xz - gridO) / gridC);
  if (any(g < 0) || g.x >= gridW || g.y >= gridH) return 1;
  float sum = 0.05, lost = 0;
  uint b = (g.y * gridW + g.x) * 8;
  [loop] for (uint i = 0; i < 8; i++) {
    uint k = cells[b + i];
    if (k == 0xffffffff) break;
    Lamp m = lamps[k];
    if (m.co >= -1.5) continue;
    m.ci *= 1.5; /* spill of the next masts */
    float3 d = m.pos - p;
    float gl;
    flood(m, d, length(d), gl);
    if (gl < 0.01) continue;
    gl *= m.col.g;
    sum += gl;
    d /= d.y;
    float2 e = float2(c * d.x - s * d.z, s * d.x + c * d.z);
    e = abs(e) < 1e-3 ? 1e-3 : e;
    float o = 0;
    [unroll] for (int j = 0; j < 8; j++) {
      float2 u = (BX[j].xy - BX[j].zw - l) / e, v = (BX[j].xy + BX[j].zw - l) / e, lo = min(u, v),
             hi = max(u, v);
      o = max(o, min(min(hi.x, hi.y), BH[j].y) - max(max(lo.x, lo.y), BH[j].x));
    }
    lost += gl * smoothstep(0, 0.3, o);
  }
  return 1 - night * min(0.85 * lost / sum, 0.7);
}
PlC poolPS(PlO i) {
  Pool q = pools[i.i];
  float2 px;
  depthT.GetDimensions(px.x, px.y);
  float z = depthT.Load(int3(i.sv.xy, 0));
  if (z <= 0) discard;
  float4 h = mul(float4(i.sv.xy / px * float2(2, -2) + float2(-1, 1), z, 1), invVP);
  float3 p = h.xyz / h.w, d = p - q.p;
  if (abs(d.y) > 0.22) discard;
  float2 l = float2(q.c * d.x - q.s * d.z, q.s * d.x + q.c * d.z);
  float o = 1;
  o *= lerp(0.10, 1, smoothstep(-0.22, 0.50, sdB(l, float2(-0.55, 0), float2(2.05, 0.74), 0.3)));
  o *= lerp(0.42, 1, smoothstep(-0.12, 0.42, sdB(l, float2(2.55, 0), float2(0.34, 0.92), 0.1)));
  o *= lerp(0.55, 1, smoothstep(-0.2, 0.6, sdB(l, float2(-2.75, 0), float2(0.35, 0.5), 0.1)));
  float t = 1, near_ = 1;
  [unroll] for (int k = 0; k < 4; k++) {
    float2 c = float2(k < 2 ? 1.55 : -2.05, k & 1 ? 0.79 : -0.79);
    float2 hw = float2(0.10, k < 2 ? 0.15 : 0.20);
    t *= lerp(0.06, 1, smoothstep(-0.03, 0.17, sdB(l, c, hw, 0.04))) *
         lerp(0.62, 1, smoothstep(-0.05, 0.55, sdB(l, c, float2(0.2, hw.y), 0.08)));
    near_ = min(near_, sdB(l, c, hw + float2(0.015, 0), 0.03));
  }
  float sun = dot(sunCol, 0.333) > 0.2 ? shSun(p, float3(0, 1, 0)) : 0;
  o = lerp(o, lerp(1, o, 0.22), sun) * lerp(t, lerp(1, t, 0.40), sun);
  [branch] if (night > 0.02) o *= fan(p, l, q.c, q.s);
  o *= lerp(0.34, 1, smoothstep(-0.015, 0.060, near_)); /* where a tyre stands on the road, also in the sun */
  o = lerp(o, 1, smoothstep(0.012, 0.075, d.y));
  o = max(o, lerp(0.30, 0.60,
                  smoothstep(-0.02, 0.12,
                             near_))); /* the lit road around the car always sends a little light below it */
  PlC r;
  r.c = float4(o.xxx, 1);
  r.v = float4(1, 1, o, 1);
  return r;
}
// the rim of a turning wheel, averaged over the arc it covers during one exposure
struct Wh {
  float4 m0, m1, m2, k;
};
StructuredBuffer<Wh> whs : register(t0);
Texture2D<float3> whC : register(t2);
PlO wheelVS(uint vi : SV_VertexID, uint i : SV_InstanceID) {
  Wh q = whs[i];
  float3 c = float3(q.m0.w, q.m1.w, q.m2.w), f = normalize(c - cam), r = normalize(cross(float3(0, 1, 0), f)),
         u = cross(f, r);
  float2 l = (float2(vi & 1, vi >> 1) * 2 - 1) * 0.36;
  PlO o;
  o.i = i;
  o.sv = mul(float4(c + r * l.x + u * l.y, 1), VP);
  return o;
}
float4 wheelPS(PlO i) : SV_Target {
  Wh q = whs[i.i];
  float2 px;
  depthT.GetDimensions(px.x, px.y);
  float z = depthT.Load(int3(i.sv.xy, 0));
  if (z <= 0) discard;
  float4 h = mul(float4(i.sv.xy / px * float2(2, -2) + float2(-1, 1), z, 1), invVP);
  float3 c = float3(q.m0.w, q.m1.w, q.m2.w), d = h.xyz / h.w - c,
         l = d.x * q.m0.xyz + d.y * q.m1.xyz + d.z * q.m2.xyz;
  float rr = length(l.xy), a = smoothstep(0.250, 0.236, rr);
  if (a <= 0 || abs(l.z) > 0.24) discard;
  float3 s = 0;
  float w = 0, j = ignT(i.sv.xy, 0.381966);
  [loop] for (int k = 0; k < 16; k++) {
    float sn, cs;
    sincos(q.k.x * ((k + j) / 16 - 0.5), sn, cs);
    float3 e = float3(cs * l.x - sn * l.y, sn * l.x + cs * l.y, l.z);
    float4 v = mul(float4(c + float3(dot(q.m0.xyz, e), dot(q.m1.xyz, e), dot(q.m2.xyz, e)), 1), VP);
    float2 uv = v.xy / v.w * float2(0.5, -0.5) + 0.5;
    float zz = depthT.Load(int3(uv * px, 0));
    float g = abs(0.1 / max(zz, 1e-6) - v.w) < 0.30 ? 1 : 0;
    s += whC.SampleLevel(sClamp, uv, 0) * g;
    w += g;
  }
  if (w < 1) discard;
  return float4(s / w * a, a);
}
struct RO {
  float4 sv : SV_Position;
  float a : A;
};
RO rainVS(uint v : SV_VertexID) {
  uint i = v >> 1;
  float3 r = float3(hash1(i * 1.17), hash1(i * 2.31 + 5), hash1(i * 3.77 + 9));
  float3 b = float3(34, 16, 34);
  float3 p = r * b;
  p.y -= time * (17 + 5 * r.x);
  p.x += time * 1.5;
  p = cam + (frac((p - cam) / b) - 0.5) * b;
  if (v & 1) p += float3(0.03, -0.42, 0);
  RO o;
  o.sv = mul(float4(p, 1), VP);
  float d = length(p - cam);
  o.a = saturate(1 - d / 17) * saturate(d / 1.5) * rain * step(i, rain * 9000);
  return o;
}
float4 rainPS(RO i) : SV_Target {
  return float4((skyHor * 0.5 + 0.35 * lampOn) * i.a * 0.20, 0);
}
