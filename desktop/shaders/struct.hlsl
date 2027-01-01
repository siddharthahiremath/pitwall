// Stands, pit building, town, farms: everything made by src/structures.cpp. Its own vertex and pixel shader,
// so it costs nothing elsewhere.
#include "common.hlsli"
Texture2DArray stC : register(t35), stN : register(t36);
Texture2D stS : register(t37), tlC : register(t43), tlN : register(t44);
Texture2DArray ppC : register(t41),
                     ppN : register(t42); // colour + glass mask; normal.xy, roughness, occlusion; signs
cbuffer Draw : register(b1) {
  uint baseI;
  uint3 dpad;
  float4x4 LVP;
};
struct SV {
  float3 p : POSITION;
  float4 n : NORMAL;
  float2 uv : TEXCOORD;
  float4 c : COLOR;
  uint4 m : MAT;
};
struct SP {
  float4 sv : SV_Position;
  float3 p : P;
  float3 n : N;
  float2 uv : U;
  float4 c : C;
  nointerpolation uint4 m : M;
  float4 cc : CC;
  float4 pc : PC;
  float top : TP;
  float clip : SV_ClipDistance0;
}; // top: metres below the eaves, negative where there are none
float3 wave(SV v, float t, inout float3 n) {
  float u = v.uv.x, s = v.m.w * 0.0246, a = t * 6.5 - u * 6.2 + s + v.p.y * 0.8;
  float3 p = v.p + v.n.xyz * sin(a) * 0.24 * u + float3(0, -0.22 * u * u * (0.7 + 0.3 * sin(t * 1.3 + s)), 0);
  float3 r = normalize(float3(-v.n.z, 0, v.n.x));
  n = normalize(v.n.xyz + r * cos(a) * 0.75);
  return p;
}
SP structVS(SV v) {
  SP o;
  float3 p = v.p, q = v.p, n = v.n.xyz;
  if (v.m.x == 18 && v.m.y == 1) {
    float3 z;
    q = wave(v, time - dt, z);
    p = wave(v, time, n);
  }
  if (v.m.x == 19 && v.m.y == 8) {
    float3 d = cam - v.p;
    p = v.p + normalize(float3(d.z, 0, -d.x)) * v.uv.x + float3(0, v.uv.y, 0);
    q = p;
  }
  if (v.m.x == 19 && v.m.y == 9) {
    p = v.p + float3(v.uv.x, 0, v.uv.y);
    p += (cam - p) * 0.0015;
    q = p;
  }
  o.top = (v.n.w * 127 - 1) * 0.5;
  o.p = p;
  o.n = n;
  o.uv = v.uv;
  o.c = v.c;
  o.m = v.m;
  o.sv = mul(float4(p, 1), VP);
  o.cc = mul(float4(p, 1), VPn);
  o.pc = mul(float4(q, 1), prevVP);
  o.clip = refl > 0 ? p.y - 0.02 : 1;
  return o;
}
float4 structShadowVS(SV v) : SV_Position {
  float4 o = mul(float4(v.p, 1), LVP);
  if (v.m.x == 19 || v.m.x == 7 || (v.m.x == 14 && v.m.y == 40)) o = float4(9, 9, 9, 1);
  return o;
}
// people are pictures with 256 lines: near the camera they would look flat, so they fade out from about 150
// to 210 pixels of height
float near2(float dist) {
  return 1 - smoothstep(150, 212, 1.75 * outRes.y * 0.5 * length(float3(VP._12, VP._22, VP._32)) / dist);
}
// how much of a pixel a line of half width h covers, d metres from its middle; w = size of a pixel in metres
float ln(float d, float h, float w) {
  return saturate((h - abs(d)) / w + 0.5) * saturate(2 * h / w);
}
float rep(float x, float P, float h, float w) {
  return lerp(ln((frac(x / P + 0.5) - 0.5) * P, h, w), 2 * h / P, saturate(w / P * 2 - 0.5));
}
float step2(float2 q, float2 lo, float2 hi, float2 w) {
  float2 a = saturate((q - lo) / w + 0.5) * saturate((hi - q) / w + 0.5);
  return a.x * a.y;
}
static const float LM[10] = {4.0, 5.0, 1.7, 1.3, 2.4, 2.2,
                             3.4, 2.4, 4.0, 2.8}; // metres per repeat: concrete plaster sheet corrugated
                                                  // shutter brick stone clay bitumen slate
static const float2 FT[10] = {float2(16, 10), float2(14, 8),  float2(6, 6),  float2(6, 6),  float2(6, 6),
                              float2(16, 12), float2(12, 12), float2(16, 8), float2(8, 12), float2(12, 12)};
// window kinds: width (negative: bay minus that), height, sill, how deep it sits | panes across, panes up,
// shutters, slab overhead
static const float4 WA[9] = {
    float4(1.15, 1.75, 0.80, 0.20),  float4(1.55, 2.25, 0.12, 0.24),  float4(-0.9, 1.65, 0.85, 0.16),
    float4(-0.22, 1.95, 0.90, 0.14), float4(-0.45, 2.50, 0.10, 1.35), float4(1.05, 2.05, 0.75, 0.30),
    float4(-0.7, 2.75, 0.25, 0.42),  float4(-0.07, 3.15, 0.12, 0.07), float4(1.0, 1.25, 1.0, 0.16)};
static const float4 WB[9] = {float4(2, 3, 1, 0), float4(2, 1, 0, 0), float4(3, 1, 0, 0),
                             float4(2, 1, 0, 0), float4(3, 1, 0, 0), float4(2, 4, 0, 0),
                             float4(3, 1, 0, 0), float4(1, 1, 0, 0), float4(2, 2, 1, 0)};
// after dark every lit room has its own strength and colour
float3 roomLight(float3 w, float2 id) {
  float a = hash(id + 41.3), b = hash(id + 17.9);
  return lerp(w,
              (b < 0.45  ? w * w
               : b < 0.8 ? w
                         : float3(0.62, 0.82, 1.05)) *
                  (0.10 + 1.5 * a * a * a),
              night);
}
static const float WH[9] = {3.15, 3.15, 3.1, 3.6, 3.1, 3.5, 4.2, 3.7, 3.3};
float2 NZ(float2 uv, float px) {
  return noiseT.SampleLevel(sWrap, uv, log2(max(px * 512, 1))).rg;
} // noise with the size of a pixel given, so it can sit in a branch
// oil on concrete: ragged stains with a darker core, drops around them, some dragged along by a tyre. q
// metres, px size of a pixel; share of light lost
float spill(float2 q, float sd, float px, float few) {
  float2 b = floor(q / 1.7 + sd * 50), n1 = NZ(q * 0.9 + sd, px * 0.9) - 0.5,
         n2 = NZ(q * 4.3 + 0.3, px * 4.3) - 0.5;
  float m = 0;
  float h = hash(b), h2 = hash(b + 5), h3 = hash(b + 9), h4 = hash(b + 13);
  float2 f = q - (b - sd * 50 + 0.5) * 1.7 - (float2(h2, h3) - 0.5) * 0.7;
  float s = 0.03 + 0.30 * h4 * h4 * h4, a = h2 * 6.283;
  f = float2(f.x * cos(a) - f.y * sin(a), f.x * sin(a) + f.y * cos(a));
  if (h3 > 0.60 && f.x > 0) f.x *= lerp(0.10, 0.30, h4);
  float d = length(f * float2(1, 1 + 0.9 * h3) + n1 * s * 2.6 + n2 * s * 1.5) / s;
  m = step(h, few) *
      (0.24 * smoothstep(1.25, 0.70, d + n2.x * 0.9) + 0.34 * smoothstep(0.62, 0.20, d + n2.y * 0.8)) *
      lerp(0.6, 1, h2);
  [branch] if (px < 0.05) {
    float2 c = floor(q * 7.3 + sd * 90),
           e = frac(q * 7.3 + sd * 90) - 0.5 - (float2(hash(c + 3), hash(c + 7)) - 0.5) * 0.6;
    float k = hash(c + 11), r = 0.05 + 0.20 * k * k;
    m = max(m, step(hash(c + 17), 0.025 + 0.40 * step(h, few) * smoothstep(5, 1.2, d)) * 0.42 *
                   smoothstep(r, r * 0.6, length(e + n2 * 0.25)));
  }
  return m * saturate(0.15 / px);
}
float3 bump(float2 t, float str, float3 n, float3 T, float3 B) {
  float2 q = (t * 2 - 1) * str;
  return normalize(n * sqrt(saturate(1 - dot(q, q))) + T * q.x - B * q.y);
}
// what a pane of glass throws back low down: the other side of the street, not only sky
static float3 ambG = 0;
float3 leafy(float2 q, float px, out float hole) {
  float a = NZ(q * 0.31, px * 0.31).r, b = NZ(q * 2.3, px * 2.3).g, c = NZ(q * 7.7 + 0.6, px * 7.7).r,
        d = NZ(q * 19 + 0.2, px * 19).g, l = b * 0.35 + c * 0.40 + d * 0.25;
  hole = smoothstep(0.33, 0.55, l);
  float3 k = lerp(float3(0.022, 0.033, 0.012), float3(0.060, 0.078, 0.027),
                  smoothstep(0.38, 0.72, l * 0.8 + a * 0.2));
  return lerp(k, k * float3(1.25, 1.08, 0.80), smoothstep(0.55, 0.75, a) * 0.5) * lerp(0.35, 1.0, hole);
}
float seg(float2 p, float2 a, float2 b) {
  float2 e = b - a, d = p - a;
  return length(d - e * saturate(dot(d, e) / dot(e, e)));
}
float skyline(float3 r, out float3 seen) {
  float a = atan2(r.z, r.x) * 5.1, b = floor(a * 3);
  float2 z = noiseT.SampleLevel(sWrap, float2(b * 0.137, 0.3), 0).rg;
  float h = 0.05 + 0.20 * z.r;
  float2 g = abs(frac(float2(a * 21, r.y * 34)) - 0.5);
  seen = lerp(float3(0.42, 0.36, 0.28), float3(0.36, 0.37, 0.38), saturate(z.g * 3 - 1)) *
         (g.x < 0.24 && g.y < 0.30 ? 0.25 : 1);
  return smoothstep(h + 0.008, h - 0.008, r.y);
}
void glass(inout Surf s, float3 V, float3 T, float3 B, float2 id, float3 inside) {
  float h = hash(id + 3.1), g = hash(id + 7.7);
  s.n = normalize(s.n + T * (h - 0.5) * 0.035 + B * (g - 0.5) * 0.03);
  s.rough = 0.05;
  s.metal = 0;
  s.coat = 1;
  s.ao = 1;
  float3 opp, R = reflect(-V, s.n);
  float k = skyline(R, opp), fr = 0.05 + 0.75 * pow(1 - saturate(dot(s.n, V)), 4);
  if (h > 0.955) {
    s.coat = 0;
    s.alb = 0.01;
    s.emi = inside * 0.35;
    return;
  }
  s.coat = 1 - 0.78 * k;
  s.alb = 0.004; /* a few stand open */
  s.emi = inside * 0.8 +
          envS(R, 0.04) * (0.055 + 0.22 * pow(1 - saturate(dot(s.n, V)), 4)) * (1 - 0.85 * k) *
              saturate(1 + R.y * 3.5) +
          opp * ambG * k * fr * 1.5;
}
// one body, compiled into small shaders so the graphics card can keep more pixels in flight: grp 1 surfaces,
// 2 facades and walls with windows, 3 plain paint, signs, cloth, 4 everything in simple form for reflections
#define HAS(g) (grp == g || grp == 4)
float3 irrW(float3 n) {
  float3 e = irr(n);
  return lerp(e, dot(e, float3(0.2126, 0.7152, 0.0722)) * float3(1.035, 1.0, 0.945), 0.72 * (1 - night));
} // light in the shade, less blue: a wall sees the sunlit ground as much as the sky
float3 litS(Surf s, float2 px, bool cheap) {
  shA = ignT(px, 0.381966) * 6.283;
  float3 V = normalize(cam - s.p), F0 = lerp(0.04, s.alb, s.metal);
  float nv = saturate(dot(s.n, V)), top = 1;
  float3 c = 0;
  [branch] if (!cheap) top = lerp(shTop(s.p + s.n * 0.03, px), 1, saturate(-s.n.y));
  [branch] if (dot(s.n, sunDir) > 0 && sunK > 0.004) {
    float sh = 1;
    [branch] if (!cheap) sh = shSun(s.p, s.n);
    c = shade1(s, V, sunDir, F0) * sunCol * (sh * sunK);
  }
  [branch] if (lampOn > 0) c += lampSum(s, V, F0, false) * lerp(0.35, 1, top);
  float3 R = reflect(-V, s.n), gnd = gndL + float3(0.035, 0.035, 0.038) * lampOn;
  float hz = saturate(1 + R.y * 3.5), g5 = pow(1 - nv, 5);
  float3 Fr = F0 + (max(1 - s.rough, F0) - F0) * g5 * f90K;
  c += s.alb * (1 - s.metal) * (irrW(s.n) / PI + float3(0.02, 0.02, 0.022) * lampOn) * s.ao *
           lerp(0.45, 1, top) +
       lerp(gnd, envS(R, s.rough), hz) * Fr * s.ao * lerp(0.55, 1, top);
  [branch] if (s.coat > 0.01) c +=
      lerp(gnd, envS(R, 0.03), hz) * (0.04 + 0.96 * g5) * s.coat * s.ao * lerp(0.6, 1, top);
  return c + s.emi;
}
void lim(inout float2 a, inout float2 b, float k) {
  float la = length(a) + 1e-7, lb = length(b) + 1e-7, m = max(la, lb) / k;
  a *= max(1, m / la);
  b *= max(1, m / lb);
} // no more than k samples along the slope
POut shadeStruct(SP i, uniform bool cut, uniform uint grp) {
  uint id = grp == 1 ? 14 : cut ? 19 : i.m.x, k = i.m.y;
  float3 dpx = ddx(i.p), dpy = ddy(i.p);
  float2 dux = ddx(i.uv), duy = ddy(i.uv);
  float2 w = max(abs(dux) + abs(duy), 1e-5);
  float3 vd = cam - i.p;
  float dist = length(vd);
  float3 V = vd / dist, n = normalize(i.n);
  if (dot(n, V) < 0 && id != 18) n = -n;
  const bool cheap = grp == 4;
  float rnd = ignT(i.sv.xy, 0.618034);
  Surf s;
  s.p = i.p;
  s.n = n;
  s.alb = pow(abs(i.c.rgb), 2.2);
  s.metal = 0;
  s.rough = 0.8;
  s.coat = 0;
  s.ao = 1;
  s.emi = 0;
  sunK = 1;
  float seed = i.c.a;
  float3 T = abs(n.y) > 0.96 ? float3(1, 0, 0) : normalize(float3(n.z, 0, -n.x)), B = cross(n, T);
  float3 amb = irr(n) / PI + 0.02 * lampOn;
  ambG = amb;
  if (cut) { // cut-outs
    float2 q = i.uv;
    float px = max(w.x, w.y), c = 0;
    s.metal = 0.5;
    s.rough = 0.42;
    if (k == 0)
      c = 1 - (1 - ln(q.y - 1.02, 0.026, w.y)) * (1 - ln(q.y - 0.56, 0.02, w.y)) *
                  (1 - ln(q.y - 0.12, 0.02, w.y)) * (1 - rep(q.x, 1.5, 0.024, w.x));
    else if (k == 1) {
      float2 g = q / float2(2.07, 2.0), f = frac(g);
      float dg = (fmod(floor(g.x) + floor(g.y), 2) < 1 ? f.x - f.y : f.x + f.y - 1) * 1.44;
      c = 1 - (1 - rep(q.x, 2.07, 0.030, w.x)) * (1 - rep(q.y, 2.0, 0.026, w.y)) *
                  (1 - ln(dg, 0.022, px * 1.2) * step(0.35, hash(floor(g) + 4)));
      s.ao = 0.75;
    } else if (k == 3) {
      float P = 0.5;
      float2 f = float2((frac(q.x / P) - 0.5) * P, q.y - 0.23);
      float2 e = abs(f) - float2(0.205, 0.21) + 0.06;
      float sd = length(max(e, 0)) + min(max(e.x, e.y), 0) - 0.06;
      c = lerp(saturate(0.5 - sd / px), 0.76, saturate(px * 5 - 0.6));
      s.metal = 0;
      s.rough = 0.38;
      s.alb *= 0.75 + 0.5 * hash1(floor(q.x / P) + floor(i.p.y * 5) * 7);
      s.ao = i.m.z == 1 ? 0.55 : 0.8;
      if (hash1(floor(q.x / P) * 1.7 + floor(i.p.y * 5) * 3.1) > 0.985) s.alb *= 0.3;
    } else if (k == 4) {
      c = max(max(ln(q.y - 1.02, 0.03, w.y), ln(q.y - 0.03, 0.04, w.y)), 0.30 * step(0.02, 1.0 - q.y));
      c = max(c, rep(q.x, 1.6, 0.02, w.x));
      s.metal = 0;
      s.rough = 0.05;
      s.coat = 1;
      if (q.y < 0.97) s.alb *= 0.35;
    } else if (k == 5) {
      c = lerp(step(frac(q.y / 0.22), 0.72), 0.72, saturate(w.y * 6));
      s.alb *= 0.75 + 0.35 * frac(q.y / 0.22);
      s.metal = 0.2;
    } else if (k == 8) {
      float3 T2 = float3(i.n.z, 0, -i.n.x);
      float ang = atan2(dot(V, T2), dot(V, i.n)), r1 = i.m.w / 255.0;
      int v = abs(ang) < 0.35 ? 0 : abs(ang) < 1.02 ? 1 : 2;
      bool mir = v == 0 ? frac(r1 * 7) > 0.5 : ang < 0;
      float ex = 0.91 + 0.13 * r1, ix = mir ? -q.x : q.x, sgn = mir ? -1 : 1;
      float3 uv =
          float3(0.5 + (ix + (v == 0 ? 0 : 0.1)) / 1.1, 1 - q.y / 2.2 / ex, (52 + (i.m.z & 15)) * 3 + v);
      float2 sc = float2(1 / 1.1, -1 / 2.2 / ex) * 0.8;
      float4 a = ppC.SampleGrad(sClamp, uv, dux * sc * float2(sgn, 1), duy * sc * float2(sgn, 1)),
             d = ppN.SampleGrad(sClamp, uv, dux * sc, duy * sc);
      c = any(abs(uv.xy - 0.5) > 0.5) ? 0 : a.a;
      float ia = 1 / max(a.a, 0.02), dy = saturate(d.a * ia * 3);
      float3 cl = a.rgb * ia;
      float sk = saturate((cl.r - cl.b) * 6 - 0.25) * (1 - dy) * step(0.25, cl.r);
      bool ov = i.m.z > 15;
      if (q.y < 0.98 && !ov && r1 > 0.35)
        cl = lerp(cl, dot(cl, 0.33) * 0.4, saturate((cl.b - cl.r) * 30 + 0.4));
      cl = lerp(cl, lerp(dot(cl, 0.333), cl, 0.62) * 0.66, sk);
      cl = lerp(dot(cl, 0.333), cl, 0.80) * 0.88 + 0.006;
      float3 dye = lerp(dot(s.alb, 0.333), s.alb, 0.82);
      float2 fq = float2(ix * 1.9 + r1 * 17, q.y * 0.75 + r1 * 5);
      float fl = max(w.x, w.y) * 1.9, f0 = NZ(fq, fl).r, f1 = NZ(fq * float2(2.3, 1.1) + 0.37, fl * 2.3).g,
            fold = f0 * 0.6 + f1 * 0.4;
      s.alb = cl + dye * d.a * 2.5 * ia;
      if (ov) {
        float leg = step(0.10, q.y) * step(q.y, 0.96) * (1 - sk);
        s.alb = lerp(s.alb, dye * (0.55 + 0.9 * saturate(dot(cl, 0.8))), leg * 0.9);
        if (dy + leg > 0.5 && (abs(q.y - 0.44) < 0.022 || abs(q.y - 1.18) < 0.022)) s.alb = 0.42;
      }
      s.alb *= lerp(1, 0.55 + 0.85 * smoothstep(0.25, 0.75, fold), 1 - sk) *
               lerp(0.62, 1, saturate(q.y * 1.6)) * (0.82 + 0.3 * frac(r1 * 13.7));
      float2 nn = (d.xy * 2 - a.a) * ia;
      nn.x = nn.x * sgn + (f0 - 0.5) * 0.7 * (1 - sk);
      float3 Rt = normalize(cross(float3(0, 1, 0), V));
      s.n = normalize(Rt * nn.x + cross(V, Rt) * nn.y + V * max(sqrt(saturate(1 - dot(nn, nn))), 0.05));
      s.ao = pow(saturate(d.z * ia), 1.25) * lerp(0.7, 1, saturate(q.y));
      s.metal = 0;
      s.rough = 0.9;
      f90K = 0.25;
      c *= near2(dist);
    }                  // someone standing
    else if (k == 9) { // shadow at somebody's feet: soft contact, and the slim shadow away from the sun; uv
                       // metres from the feet, colour a = half width / 2.55
      float hs = seed * 2.55, el = max(sunDir.y, 0.05), r0 = length(q);
      float2 e = -sunDir.xz / el * 1.6;
      float u = saturate(dot(q, e) / dot(e, e)), sd = length(q - e * u),
            hw = 0.10 + 0.07 * sin(saturate(u * 1.15) * 3.14), sf = 0.03 + 0.10 * u;
      float3 es = sunCol * saturate(sunDir.y);
      float ks = dot(es, 0.333) / max(dot(es + irr(float3(0, 1, 0)), 0.333), 1e-4);
      c = 0.58 * exp(-r0 * r0 * 16) + 0.18 * exp(-r0 * r0 * 4);
      if (hs > 0.5 && ks > 0.05)
        c = max(c, ks * smoothstep(hw + sf, hw - sf, sd) * shStatic(i.p + float3(0, 0.05, 0)));
      c = saturate(c * 1.12 - 0.10) * smoothstep(hs, hs * 0.65, max(abs(q.x), abs(q.y))) * near2(dist) *
          saturate(2 - dist / 90);
      s.alb = 0;
      s.metal = 0;
      s.rough = 1;
      f90K = 0;
    } else if (k == 10) { // plants on a balcony: leaves hang over the rail, uv in metres
      float2 z = q * 1.9 + seed * 40;
      float a1 = NZ(z, px * 1.9).r * 0.6 + NZ(z * 2.7 + 0.3, px * 5).g * 0.4, bx = q.x * 0.9 + seed * 60,
            rise = 0.16 + 0.34 * hash1(floor(bx) * 1.9) * (1 - 2 * abs(frac(bx) - 0.5));
      c = smoothstep(-0.04, 0.10, a1 - 0.34 - max((q.y - 0.32 - rise) * 1.8, (0.24 - q.y) * 1.5));
      float3 gr = lerp(float3(0.022, 0.038, 0.013), float3(0.066, 0.080, 0.028), NZ(z * 4.1, px * 8).r) *
                  (0.5 + 0.9 * saturate(q.y * 1.6));
      float fl = step(0.72, NZ(z * 5.3 + 0.7, px * 10).g) * step(0.45, hash1(floor(bx) * 5.1));
      s.alb = lerp(gr, hash1(floor(bx) * 3.3) > 0.5 ? float3(0.50, 0.05, 0.06) : float3(0.55, 0.20, 0.35),
                   fl * 0.8 * saturate(0.03 / px));
      s.metal = 0;
      s.rough = 0.8;
      s.ao = 0.5 + 0.5 * saturate(q.y * 1.8);
    } else if (k == 11) { // washing on a line, uv in metres, the line at v = 1
      float cw = 0.40, ci = floor(q.x / cw), h0 = hash1(ci * 1.7 + seed * 91),
            h1b = hash1(ci * 2.9 + seed * 37), gx = (frac(q.x / cw) - 0.5) * cw, hw = 0.10 + 0.085 * h1b,
            ln2 = 0.26 + 0.55 * h0 * h0;
      float sag = 0.03 * sin(q.x * 2);
      c = h0 < 0.18 ? 0
                    : step2(float2(gx + sin(q.y * 9 + ci) * 0.008, q.y - sag), float2(-hw, 0.99 - ln2),
                            float2(hw, 0.99), w);
      if (h1b > 0.6 && 0.99 - q.y > ln2 * 0.35) c *= 1 - ln(gx, 0.02, w.x);
      c = max(c, ln(q.y - sag - 0.99, 0.006, w.y));
      float3 cc = h1b < 0.35   ? 0.62
                  : h1b < 0.5  ? float3(0.12, 0.17, 0.30)
                  : h1b < 0.62 ? float3(0.42, 0.10, 0.09)
                  : h1b < 0.74 ? float3(0.06, 0.06, 0.07)
                  : h1b < 0.88 ? float3(0.40, 0.46, 0.52)
                               : float3(0.50, 0.40, 0.22);
      s.alb = cc * (0.72 + 0.4 * NZ(float2(q.x * 2.6, q.y * 0.5) + seed * 9, px * 2.6).r);
      s.metal = 0;
      s.rough = 0.9;
    } else if (k == 12) { // folding chairs seen from behind, one every half metre, uv in metres
      float ci = floor(q.x / 0.5), h0 = hash1(ci * 1.7 + i.m.z), h1b = hash1(ci * 2.9 + i.m.z * 0.7);
      float2 f = float2((frac(q.x / 0.5) - 0.5) * 0.5, q.y);
      f.x += (h1b - 0.5) * 0.06;
      float a = saturate((0.21 - abs(f.x)) / px + 0.5) *
                saturate((0.215 - abs(f.y - 0.635 + 0.05 * f.x * f.x * 20)) / px + 0.5),
            leg = max(saturate((0.013 - seg(f, float2(-0.21, 0), float2(0.21, 0.42))) / px + 0.5),
                      saturate((0.013 - seg(f, float2(0.21, 0), float2(-0.21, 0.42))) / px + 0.5));
      leg = max(leg, ln(abs(f.x) - 0.215, 0.012, w.x) * step(f.y, 0.86) * step(0.38, f.y)) *
            saturate(0.03 / px + 0.1);
      c = h0 < 0.10 ? 0 : max(a, leg);
      s.alb = lerp(0.20,
                   lerp(s.alb, dot(s.alb, 0.33) * 0.8, step(0.6, h1b)) *
                       (0.7 + 0.5 * NZ(q * 1.3 + h0, px * 1.3).r),
                   a);
      s.alb *= 0.8 + 0.2 * step(0.02, abs(f.y - 0.84));
      s.metal = 0.3 * (1 - a);
      s.rough = lerp(0.45, 0.9, a);
      s.ao = lerp(0.6, 1, saturate(q.y * 1.5));
    } else if (k == 13) { // wires, or the rails of a wooden fence seen from afar; posts only where the real
                          // ones are no longer drawn
      float yy = q.y + 0.025 * sin(q.x * 2.1) * (1 - abs(frac(q.x / 3) - 0.5) * 2),
            far_ = smoothstep(165, 190, dist),
            post = ln((frac(q.x / 3 + 0.5) - 0.5) * 3, 0.055, w.x) * step(q.y, 1.2);
      if (seed > 0.5)
        c = far_ * max(post, max(ln(yy - 0.40, 0.045, w.y),
                                 max(ln(yy - 0.74, 0.045, w.y), ln(yy - 1.08, 0.045, w.y))));
      else {
        float wi = max(max(ln(yy - 0.30, 0.0025, w.y), ln(yy - 0.58, 0.0025, w.y)),
                       max(ln(yy - 0.86, 0.0025, w.y), ln(yy - 1.12, 0.0025, w.y)));
        float net = step(yy, 0.86) * 0.5 * rep(q.x, 0.15, 0.0015, w.x);
        c = max(far_ * post, max(wi, net));
        if (post * far_ < 0.3) {
          s.alb = 0.23;
          s.metal = 0.4;
        }
      }
      s.ao = 0.9;
    } else if (k == 14) { // twigs and leaves standing out of a hedge, uv in metres, v = 0 inside it
      float2 z = q + seed * 40;
      float hole, a1 = NZ(z * 1.9, px * 1.9).r, a2 = NZ(z * 6.1 + 0.3, px * 6.1).g,
                  a3 = NZ(z * 15 + 0.7, px * 15).r;
      c = smoothstep(-0.03, 0.06, a1 * 0.40 + a2 * 0.35 + a3 * 0.25 - 0.36 - 0.36 * saturate(q.y / 0.56)) *
          saturate(2.4 - dist / 110);
      s.alb = leafy(z, px, hole) * (0.9 + 0.35 * saturate(q.y * 2));
      s.n = normalize(n * 0.3 * (dot(i.n, V) < 0 ? -1 : 1) + float3(0, 0.9, 0));
      s.metal = 0;
      s.rough = 0.85;
      s.ao = lerp(0.55, 0.95, hole);
      f90K = 0.25;
    } else if (k == 15 &&
               i.m.z == 4) { // flattened grass and shade where people sit, uv in metres from a corner
      float na = NZ(i.p.xz * 1.1, px * 1.1).r,
            ex = smoothstep(0, 0.6, min(q.x, seed * 25.5 - q.x) + (na - 0.5) * 0.5),
            ey = smoothstep(0, 0.7, min(q.y, 1.8 - q.y) + (na - 0.5) * 0.3);
      c = 0.62 * ex * ey * saturate(2.4 - dist / 120);
      s.alb = float3(0.022, 0.026, 0.011);
      s.metal = 0;
      s.rough = 1;
      s.n = float3(0, 1, 0);
      f90K = 0;
    } else if (k == 15) { // two wheel tracks, or a trodden path when the strip is narrow; u along, v from the
                          // middle
      float hw = seed * 4, na = NZ(i.p.xz * 0.23, px * 0.23).r, nb = NZ(i.p.xz * 1.7, px * 1.7).g,
            nc = NZ(i.p.xz * 0.045, px * 0.045).g, x = q.y + (NZ(float2(q.x * 0.05, 0.3), 0).r - 0.5) * 0.5,
            tr = hw > 1.2 ? abs(abs(x) - 0.78) : abs(x), wd = hw > 1.2 ? 0.25 : 0.30;
      c = smoothstep(wd + 0.30, wd - 0.12, tr + (nb - 0.5) * 0.55 + (na - 0.5) * 0.5) *
          lerp(0.45, 1, smoothstep(0.25, 0.55, nc));
      if (hw > 1.2) c = max(c, 0.30 * smoothstep(1.55, 0.9, abs(x) + (na - 0.5)));
      c *= saturate(2.6 - dist / 170) * saturate((hw - abs(q.y)) * 6);
      s.alb = lerp(float3(0.080, 0.067, 0.047), float3(0.132, 0.116, 0.088), nb * 0.6 + na * 0.4) *
              (0.72 + 0.55 * nc);
      float pud = smoothstep(0.60, 0.66, na) * step(tr, wd) * wet;
      s.alb *= lerp(1, 0.5, wet);
      s.rough = lerp(lerp(0.95, 0.5, wet), 0.05, pud);
      s.n = float3(0, 1, 0);
      s.metal = 0;
      s.ao = 0.9;
      f90K = lerp(0.3, 1, pud);
    } else if (k == 7) {
      float4 t =
          tlC.SampleGrad(sWrap, float2(q.x, 1 - q.y), dux * float2(0.7, -0.7), duy * float2(0.7, -0.7));
      float3 tn = tlN.SampleGrad(sWrap, float2(q.x, 1 - q.y), dux, duy).rgb * 2 - 1;
      float sd = dot(i.n, V) < 0 ? -1 : 1;
      c = smoothstep(0.38, 0.62, t.a);
      s.alb = pow(abs(t.rgb), 2.2);
      s.n = normalize(T * tn.x * sd + float3(0, 1, 0) * tn.y + n * max(tn.z, 0.05));
      s.metal = 0;
      s.rough = 0.95;
    } // tree line
    else {
      c = 1 - (1 - ln(q.y - 1.0, 0.025, w.y)) * (1 - ln(q.y - 0.08, 0.018, w.y)) *
                  (1 - rep(q.x, 0.115, 0.009, w.x));
      s.metal = 0.1;
    }
    if (c < 0.02 + 0.96 * rnd) discard;
  } else
    [branch] if (HAS(2) && id == 13) { // scanned facade: mask says where the glass is
      float3 q = float3(i.uv.x, 1 - i.uv.y, k);
      float2 a = dux * float2(0.7, -0.7), b = duy * float2(0.7, -0.7);
      lim(a, b, 4);
      float4 c = stC.SampleGrad(sWrap, q, a, b), e = float4(0.5, 0.5, 0.5, 1);
      [branch] if (dist < 260) e = stN.SampleGrad(sWrap, q, a, b);
      float2 id2 = floor(i.uv * FT[k]) + floor(seed * 91);
      float far = saturate(dist / 900);
      s.n = bump(e.rg, 1.0, n, T, B);
      s.ao = e.a;
      s.rough = e.b;
      if (c.a > lerp(rnd * 0.6 + 0.2, 0.5, cheap)) {
        float on = step(0.70, hash(id2 + 13)) * (0.35 + 0.65 * hash(id2 + 31));
        float3 wm = lerp(float3(1, 0.72, 0.42), float3(0.8, 0.9, 1), step(0.7, hash(id2 + 9)));
        float bz = hash(id2 + 21), up = frac(i.uv.y * FT[k].y);
        if (bz < 0.42 && up > 1 - bz * 2.1)
          c.rgb = lerp(float3(0.50, 0.47, 0.42), float3(0.30, 0.32, 0.33), hash(id2 + 23)) *
                  (0.9 + 0.1 * step(0.5, frac(up * 40)));
        else
          c.rgb *= 0.45 + 1.1 * hash(id2 + 25);
        glass(s, V, T, B, id2,
              c.rgb * amb * 1.15 + on * roomLight(wm, id2) * lampOn *
                                       (0.05 + 1.3 * dot(c.rgb, 0.4) + 0.5 * pow(hash(id2 + 4), 3)) *
                                       (0.45 + 0.9 * up));
      } else {
        s.alb = c.rgb * s.alb * 1.45;
        s.rough = max(s.rough, 0.35);
        s.alb *= 0.82 + 0.3 * noiseT.SampleLevel(sWrap, float2(i.p.x + i.p.z, i.p.y * 0.4) * 0.021, 0).r;
      }
    }
  else[branch] if ((HAS(1) && id == 14) || (HAS(2) && id == 16)) {
    uint l = k;
    bool pane = false;
    float2 fr2 = 0;
    [branch] if (HAS(1) &&
                 l == 41) { // town ground: one cell of the street grid, uv in metres from its middle
      float2 q = i.uv, hb = float2(78, 60) * 0.5 - 6.5, a = abs(q);
      uint ty = i.m.z;
      float px = max(max(w.x, w.y), 0.02);
      float2 e = a - hb;
      float d = max(e.x, e.y);
      float nz = NZ(i.p.xz * 0.05, px * 0.05).r, nb = NZ(i.p.xz * 0.013, px * 0.013).g;
      float3 road = 0.062 * (0.75 + 0.5 * nz), walk = 0.27 * (0.8 + 0.35 * nz),
             yard = lerp(float3(0.17, 0.165, 0.155), float3(0.26, 0.25, 0.235), nb);
      float3 gr = float3(0.055, 0.082, 0.026) * (0.65 + 0.8 * nz);
      float2 along = e.x > e.y ? q.yx : q.xy;
      float across = 6.5 - d; // 0 = middle of the street
      float3 st2 = lerp(road, 0.55, ln(across, 0.07, px) * step(frac(along.x / 6), 0.5));
      if (ty != 2 && across > 2.6 && across < 4.7) {
        float cs = floor(along.x / 5.2),
              h = hash1(cs * 1.37 + seed * 57 + (e.x > e.y ? 5.3 : 1.1) + sign(e.x > e.y ? q.x : q.y) * 3.7);
        float2 cq = float2((frac(along.x / 5.2) - 0.5) * 5.2, across - 3.65);
        if (h > 0.35 && abs(cq.x) < 2.15 && abs(cq.y) < 0.88) {
          float3 cc = h < 0.52   ? 0.50
                      : h < 0.68 ? 0.025
                      : h < 0.82 ? 0.14
                      : h < 0.87 ? float3(0.02, 0.05, 0.13)
                      : h < 0.91 ? float3(0.20, 0.02, 0.02)
                                 : 0.30;
          st2 = abs(cq.x + 0.2) < 1.2 && abs(cq.y) < 0.74 ? (abs(cq.x + 0.25) < 0.65 ? cc : 0.02) : cc;
        }
      }
      float3 inner = ty == 1   ? gr
                     : ty == 3 ? road * 1.15
                     : ty == 2 ? lerp(walk * 0.72, yard * 0.8, nb)
                               : lerp(yard, gr, step(hash1(seed * 91), 0.6) * saturate((-14 - d) / px + 0.5));
      if (ty == 1) {
        float pth =
            min(abs(q.x + 9 * sin(q.y * 0.09 + seed * 9)), abs(q.y - 7 * sin(q.x * 0.07 + seed * 20)));
        inner = lerp(inner, float3(0.30, 0.26, 0.20), saturate((1.3 - pth) / px + 0.5));
        inner = lerp(inner, float3(0.022, 0.038, 0.014) * (0.5 + nz), smoothstep(0.52, 0.6, nb));
      }
      if (ty == 3) {
        float2 cq = float2((frac(q.x / 2.6) - 0.5) * 2.6, (frac(q.y / 15.6) - 0.5) * 15.6);
        float rw = abs(cq.y) - 2.6;
        float h = hash1(floor(q.x / 2.6) * 1.31 + (floor(q.y / 15.6) * 2 + step(0, cq.y)) * 7.7 + seed * 13);
        inner = lerp(inner, 0.5, ln(abs(cq.x) - 1.3, 0.05, px) * step(abs(rw), 2.4));
        if (h > 0.3 && abs(cq.x) < 0.9 && abs(rw) < 2.15) {
          float3 cc = h < 0.52   ? 0.50
                      : h < 0.68 ? 0.025
                      : h < 0.82 ? 0.14
                      : h < 0.87 ? float3(0.02, 0.05, 0.13)
                      : h < 0.91 ? float3(0.20, 0.02, 0.02)
                                 : 0.30;
          inner = abs(rw) < 1.2 && abs(cq.x) < 0.75 ? (abs(rw) < 0.65 ? cc : 0.02) : cc;
        }
      }
      float inb = saturate(-(d + 2.4) / px + 0.5), onw = saturate(-d / px + 0.5);
      s.alb = lerp(st2, lerp(walk, inner, ty == 2 ? 1 : inb), onw);
      if (ty == 2) {
        float2 sl = abs(frac(i.p.xz / 1.2) - 0.5) * 1.2, pc = floor(i.p.xz / float2(9.3, 6.1)),
               pf = abs(frac(i.p.xz / float2(9.3, 6.1)) - 0.5) * float2(9.3, 6.1) -
                    float2(1.2 + 2.6 * hash(pc + 3), 0.8 + 1.6 * hash(pc + 5));
        float mend = step(0.72, hash(pc)) * saturate(0.5 - max(pf.x, pf.y) / px);
        s.alb = seed < 0.62 ? road * 1.7 * lerp(1, 0.72, mend)
                            : float3(0.21, 0.205, 0.195) * (0.8 + 0.4 * nz) *
                                  (1 - 0.18 * max(ln(sl.x - 0.6, 0.01, px), ln(sl.y - 0.6, 0.01, px))) *
                                  lerp(1, 0.88, mend);
      }
      s.rough = 0.85;
      s.ao = 0.95;
      s.alb *= lerp(1, 0.6, wet);
      s.rough = lerp(s.rough, 0.3, wet * 0.8 * (1 - (ty == 1 ? onw : 0)));
    }
    else[branch] if (HAS(1) && l == 42) { // painted garage floor, uv in metres from the middle of the door
      float2 q = i.uv;
      float px = max(max(w.x, w.y), 0.002), nz = NZ(i.p.xz * 0.37, px * 0.37).r,
            nb = NZ(i.p.xz * 0.05, px * 0.05).g, nf = NZ(float2(q.x * 1.9, q.y * 0.13) + seed * 9, px).r;
      s.alb *= 0.72 + 0.34 * nb + 0.2 * nz;
      float tw = abs(abs(q.x + (nb - 0.5) * 0.3) - 0.80);
      s.alb *= 1 - 0.55 * smoothstep(0.24, 0.10, tw) * smoothstep(0.30, 0.62, nf);
      s.alb *= 1 - 0.25 * smoothstep(0.55, 0.8, nz) *
                       smoothstep(1.6, 0.4, abs(q.x)); // where the car is pushed in, and where it stands
      s.alb *= 1 - spill(i.p.xz, 0, px, 0.35);
      s.alb = lerp(s.alb, 0.42,
                   0.75 * ln(abs(q.x) - 1.42, 0.04, px) * step(0.8, q.y) * step(q.y, 7.2) * (0.5 + nz * 0.7));
      s.rough = 0.5; // faint picture of the ceiling lamps and the walls in the paint
      float3 gu = normalize(dpx * duy.y - dpy * dux.y), gv = normalize(dpy * dux.x - dpx * duy.x);
      if (dux.x * duy.y - dux.y * duy.x < 0) {
        gu = -gu;
        gv = -gv;
      }
      float3 Rf = reflect(-V, normalize(float3((nb - 0.5) * 0.006, 1, (nb - 0.5) * 0.006)));
      float3 rl = float3(dot(Rf, gu), max(Rf.y, 0.01), dot(Rf, gv));
      float tc = 3.7 / rl.y, zh = q.y + rl.z * tc;
      float3 rc = irr(float3(0, 1, 0)) / PI * 0.035 + 0.10 * lampOn;
      if (zh < 9.4 && zh > 0) {
        float b2 = 0.22 + 0.10 * tc, lz = min(min(abs(zh - 2.08), abs(zh - 5.08)), abs(zh - 8.08));
        rc += lerp(0.5, 2.2, lampOn) * pow(smoothstep(b2 * 2.4, 0, lz), 1.5) *
              smoothstep(5.0, 2.6, abs(q.x + rl.x * tc)) * 0.13 / b2;
      } else if (zh <= 0)
        rc = envS(Rf, 0.3) * 0.6;
      s.emi = rc * (0.04 + 0.55 * pow(1 - saturate(V.y), 4)) * (0.55 + 0.6 * nz);
    }
    else[branch] if (HAS(1) &&
                     l == 44) { // concrete in front of a garage: u metres the way the cars drive from the
                                // middle of the box, v metres from the box towards the garage
      float2 q = i.uv;
      float px = max(max(w.x, w.y), 0.002), P = (i.m.z & 127) / 7.0, dv = i.m.z > 127 ? 1 : -1;
      float nz = NZ(i.p.xz * 0.37, px * 0.37).r, nb = NZ(i.p.xz * 0.05, px * 0.05).g,
            ng = NZ(i.p.xz * 2.1, px * 2.1).g, wear = nz * 0.55 + ng * 0.45;
      float2 sl = float2(floor(q.x / P * 2 + 0.5), step(1.62, q.y));
      s.alb *= (0.80 + 0.22 * nb + 0.10 * nz + 0.08 * ng) * (0.93 + 0.12 * hash(sl + seed * 31));
      float rb = 0;
      [branch] if (q.y < 2.2 && px < 0.25)[unroll] for (int j = -1; j <= 1; j++) {
        float x = q.x - j * P;
        [unroll] for (int e = 0; e < 2; e++) {
          float o2 = e * 2 - 1, path = -2.7 * smoothstep(-2.4 - e * 0.5, -8.0 - e, x) -
                                       3.0 * smoothstep(2.6 + e * 0.8, 8.8, x) + o2 * 0.07 +
                                       0.10 * sin(x * 0.7 + e * 2 + j + seed * 6);
          float dw = abs(abs(q.y - path) - 0.80),
                st = lerp(0.25, 0.75, smoothstep(-6, -1.6, x)) * smoothstep(9.5, 3.5, x),
                sn = NZ(float2(x * 0.045 + e * 0.37, q.y * 1.7 + j * 0.21), max(w.x * 0.045, w.y * 1.7)).r;
          rb += st * smoothstep(0.24, 0.13, dw) * smoothstep(0.22, 0.60, sn);
        }
      } // tyre marks running in and out, also those of the neighbours
      float2 bq = q;
      float band = step2(q, float2(-99, -2.05), float2(99, -1.23), w);
      float3 tcl =
          stS.SampleLevel(sWrap,
                          float2(((i.m.w & 3) + 0.97) * 0.25, (1280 + (i.m.w >> 2) * 64 + 50) / 2048.0), 2)
              .rgb;
      float2 tq = float2(q.x * dv / 6.4 + 0.5, (q.y + 2.05) / 0.82);
      if (all(abs(tq - 0.5) < 0.5))
        tcl = stS.SampleLevel(sClamp,
                              float2(((i.m.w & 3) + 0.01 + tq.x * 0.98) * 0.25,
                                     (1280 + (i.m.w >> 2) * 64 + 1 + (1 - tq.y) * 62) / 2048.0),
                              log2(max(sqrt(w.x * w.y) * 72, 1)))
                  .rgb;
      float whl = max(ln(q.y + 2.12, 0.06, w.y), ln(q.y + 1.16, 0.06, w.y)),
            ox = saturate((2.9 - abs(q.x)) / w.x + 0.5);
      whl = max(whl, ln(q.y - 1.48, 0.055, w.y));
      whl = max(whl, ln(q.x - 2.95, 0.075, w.x) * step(-1.16, q.y) * step(q.y, 1.5));
      float wy = abs(abs(q.y) - 0.8);
      whl = max(whl, ln(q.x - 2.08, 0.05, w.x) * step(wy, 0.26));
      whl = max(whl, ln(wy, 0.05, w.y) * step(2.08, q.x) * step(q.x, 2.42));
      float yl = max(
          saturate((0.055 - min(seg(float2(abs(q.x + 0.2), q.y), float2(1.5, 6.2), float2(1.5, 4.3)),
                                seg(float2(q.x + 0.2, q.y), float2(-1.5, 4.3), float2(-4.0, 1.7)))) /
                       px +
                   0.5),
          saturate((0.055 - seg(float2(q.x + 0.2, q.y), float2(1.5, 4.3), float2(-1.2, 1.7))) / px + 0.5));
      s.alb = lerp(s.alb, tcl * 0.72, band * lerp(0.55, 0.96, smoothstep(0.20, 0.42, wear)));
      s.alb = lerp(s.alb, 0.66, whl * lerp(0.30, 0.92, smoothstep(0.26, 0.50, wear)));
      s.alb = lerp(s.alb, float3(0.62, 0.32, 0.03), yl * lerp(0.35, 0.9, smoothstep(0.26, 0.50, wear)));
      s.alb *= 1 - 0.80 * saturate(rb) * saturate(0.35 + ng * 1.1);
      s.alb *= 1 - 0.40 * smoothstep(0.52, 0.74, nz) * smoothstep(1.3, 0.5, abs(q.y)) *
                       smoothstep(3.2, 1.8, abs(q.x));
      s.alb *= 1 - spill(q, seed, px, 0.55);
      float jn = max(max(rep(q.x - P * 0.25, P * 0.5, 0.012, w.x), ln(q.y - 1.62, 0.012, w.y)),
                     ln(q.y + 1.09, 0.010, w.y));
      s.alb *= 1 - 0.72 * jn;
      float gr = ln(q.y - 5.88, 0.09, w.y);
      s.alb = lerp(s.alb, 0.10 * lerp(step(0.4, frac(q.x / 0.04)), 0.6, saturate(w.x * 30)) + 0.02,
                   gr); // joints and the gutter
      s.alb *= lerp(1, 0.40, wet);
      s.rough = lerp(0.86 - 0.25 * saturate(rb), 0.08 + 0.22 * nz, wet * 0.9);
      f90K = lerp(1, lerp(0.7, 0.25, smoothstep(-2, 4, q.y)),
                  wet); // wet, it mirrors the building more than the sky
    }
    else[branch] if (HAS(1) && l == 43) { // roof deck: welded sheets, dirt washed towards the drains
      float2 q = i.uv;
      float px = max(max(w.x, w.y), 0.002), nz = NZ(i.p.xz * 0.23, px * 0.23).r,
            nb = NZ(i.p.xz * 0.034, px * 0.034).g, nl = NZ(i.p.xz * 0.011 + 0.4, px * 0.011).r,
            run = NZ(float2(q.x * 0.21, q.y * 0.045) + 0.3, px * 0.2).g;
      s.alb *= 0.66 + 0.34 * nb + 0.22 * nz;
      s.alb = lerp(s.alb, s.alb * float3(0.62, 0.58, 0.50),
                   smoothstep(0.40, 0.80, run * 0.45 + nl * 0.55) * 0.45);
      s.alb *= 1 - 0.30 * rep(q.x, 1.55, 0.018, px);
      s.alb *= 1 - 0.22 * rep(q.y - 2.1, 6.2, 0.02, px);
      float2 dq = float2((frac(q.x / 9.3) - 0.5) * 9.3, q.y - 1.0);
      float dd = length(dq * float2(0.8, 1));
      s.alb *= lerp(0.50, 1, smoothstep(0.1, 1.6 + nz, dd));
      s.alb = lerp(s.alb, 0.03, saturate((0.13 - dd) / px + 0.5));
      s.rough = lerp(0.8, 0.22, wet * 0.9);
      s.alb *= lerp(1, 0.6, wet);
    }
    else[branch] if (HAS(1) && l == 45) { // workshop cupboard: drawers with handles
      float2 q = float2(dot(i.p, T), i.p.y),
             pq = float2(max(abs(dot(dpx, T)) + abs(dot(dpy, T)), 1e-3), max(abs(dpx.y) + abs(dpy.y), 1e-3));
      float pm = max(pq.x, pq.y), g1 = NZ(q * 0.9, pm * 0.9).r,
            g2 = NZ(q * float2(2.7, 1.3) + 0.4, pm * 2.7).g;
      s.rough = 0.45 + 0.25 * g1;
      s.coat = 0.2;
      if (abs(n.y) < 0.5) {
        float2 ci = floor(float2(q.x / 0.69, (q.y - 0.07) / 0.212));
        float cx = frac(q.x / 0.69) * 0.69 - 0.345, cy = frac((q.y - 0.07) / 0.212) * 0.212, h1 = hash(ci),
              h2 = hash(ci + 5.1), h3 = hash(ci + 9.7), hc = hash1(ci.x * 1.3 + 2);
        float3 gy = 0.05 + 0.22 * hash1(ci.x * 3.1);
        s.alb = lerp(s.alb, gy, hc < 0.28 ? 0.9 : 0);
        s.alb *= 0.70 + 0.42 * h1;
        if (h2 < 0.10) s.alb = lerp(s.alb, 0.035, 0.85); // some fronts in another colour
        float eg = min(0.345 - abs(cx), min(cy, 0.212 - cy)),
              jt = max(ln(abs(cx) - 0.345, 0.007, pq.x),
                       max(ln(cy, 0.006, pq.y), ln(cy - 0.212, 0.006, pq.y)));
        s.alb = lerp(s.alb, 0.34,
                     0.75 * saturate((0.016 - eg) / max(pm, 0.004) + 0.5) * smoothstep(0.52, 0.72, g2) *
                         saturate(0.02 / pm));
        s.alb *= 1 - 0.85 * jt; // paint knocked off the edges
        s.alb *= 1 - 0.45 * saturate(1 - (0.212 - cy) / 0.03) * saturate(0.03 / pq.y);
        float hd = ln(cy - 0.158, 0.011, pq.y) * saturate((0.24 - abs(cx)) / pq.x + 0.5);
        s.alb = lerp(s.alb, 0.36 * (0.7 + 0.5 * g2), hd);
        s.alb *= 1 - 0.6 * ln(cy - 0.138, 0.010, pq.y) * step(abs(cx), 0.25);
        float2 lb = float2(cx - (h3 - 0.5) * 0.34, cy - 0.075);
        float lc = step2(lb, float2(-0.052, -0.017), float2(0.052, 0.017), pq);
        if (h3 > 0.42)
          s.alb = lerp(s.alb,
                       (h2 > 0.75 ? float3(0.55, 0.42, 0.05) : 0.50) *
                           (1 - 0.6 * step(abs(lb.y), 0.007) *
                                    step(0.35, hash1(floor(lb.x * 220) + h1 * 70)) * saturate(0.006 / pm)),
                       lc); // stuck on labels
        s.alb *= lerp(float3(0.50, 0.47, 0.43), 1, smoothstep(0.02, 0.45, q.y + (g1 - 0.5) * 0.35));
      }
      s.alb *= 0.62 + 0.62 * smoothstep(0.2, 0.75, g1 * 0.6 + g2 * 0.4);
    }
    else[branch] if (HAS(1) && l == 46) { // garage lining: panels, a skirting, sockets, scuffs
      float2 q = float2(dot(i.p, T), i.p.y),
             pq = float2(max(abs(dot(dpx, T)) + abs(dot(dpy, T)), 1e-3), max(abs(dpx.y) + abs(dpy.y), 1e-3));
      float pm = max(pq.x, pq.y), nz = NZ(q * 0.31, pm * 0.31).r,
            g2 = NZ(q * float2(1.9, 0.7) + 0.3, pm * 1.9).g,
            run = NZ(float2(q.x * 2.1, q.y * 0.07) + 0.6, pq.x * 2.1).r;
      s.alb *= 0.74 + 0.36 * nz;
      if (abs(n.y) < 0.5) {
        float pn = floor(q.x / 1.2), jx = abs(frac(q.x / 1.2 + 0.5) - 0.5) * 1.2, ph = hash1(pn * 1.7);
        s.alb *= 0.84 + 0.22 * ph;
        s.alb *= 1 - 0.68 * saturate((0.009 - jx) / pq.x + 0.5) * saturate(0.018 / pq.x);
        s.alb *= 1 - 0.22 * smoothstep(0.09, 0.0, jx) -
                 0.60 * ln(q.y - 2.45, 0.008, pq.y); // boards, dirt collects at the joints
        s.alb *= 1 - 0.34 * smoothstep(0.48, 0.80, run) * smoothstep(0.4, 2.6, q.y);
        float sc = smoothstep(0.50, 0.70, g2) * smoothstep(1.5, 0.35, q.y);
        s.alb = lerp(s.alb, 0.045, 0.42 * sc);
        s.alb = lerp(s.alb, 0.045, step(q.y, 0.12));
        s.alb *= lerp(float3(0.58, 0.54, 0.49), 1, smoothstep(0.05, 0.75, q.y + (nz - 0.5) * 0.5));
        float2 sk = float2(frac(q.x / 2.4) * 2.4 - 1.2, q.y - 1.16);
        if (max(abs(sk.x) - 0.13, abs(sk.y) - 0.05) < 0)
          s.alb = abs(frac(sk.x / 0.085 + 0.5) - 0.5) < 0.22 && abs(sk.y) < 0.022 ? 0.05 : 0.36;
        float cb = ln(sk.x + 0.17, 0.016, pq.x) * step(1.1, q.y);
        s.alb = lerp(s.alb, 0.30 * (0.7 + 0.6 * saturate(sk.x * 30 + 5.6)),
                     cb); // sockets on a pipe that comes down the wall
        float sg = 2.36 - 0.13 * sin(frac(q.x / 1.7) * 3.1416),
              sg2 = 2.40 - 0.24 * sin(frac(q.x / 2.9 + 0.3) * 3.1416);
        float cx = max(ln(q.y - sg, 0.012, pq.y), ln(q.y - sg2, 0.009, pq.y));
        s.alb = lerp(s.alb, 0.03, cx); // cables slung from hook to hook
        float2 pc = float2(floor(q.x / 0.9), 0),
               pf = float2((frac(q.x / 0.9) - 0.5) * 0.9, q.y - 1.78 - 0.16 * hash1(pc.x * 2.3));
        float hp = hash1(pc.x * 4.7 + 1);
        if (hp > 0.62) {
          float2 hz = hp > 0.86 ? float2(0.15, 0.105) : float2(0.105, 0.148);
          float on = step2(pf, -hz, hz, pq);
          float3 pp = hp > 0.94 ? float3(0.50, 0.38, 0.03) : 0.52;
          pp *= 1 - 0.55 * step(0.45, frac(pf.y / 0.028)) *
                        step(0.30, hash(floor(float2(pf.x / 0.02, pf.y / 0.028)) + pc.x)) *
                        step(abs(pf.x), hz.x * 0.8) * saturate(0.012 / pm);
          s.alb = lerp(s.alb, pp, on);
        }
      } // papers and notices
      else {
        float2 c2 = i.p.xz;
        float pp = max(max(abs(dpx.x) + abs(dpy.x), abs(dpx.z) + abs(dpy.z)), 1e-3);
        float2 tc = floor(c2 / 0.6);
        s.alb *=
            (1 - 0.50 * max(rep(c2.x, 0.6, 0.012, pp), rep(c2.y, 0.6, 0.012, pp))) * (0.82 + 0.22 * hash(tc));
        if (hash(tc + 7) > 0.95) s.alb *= float3(0.72, 0.62, 0.48);
      }
      s.rough = 0.62;
      s.coat = 0.05;
    }
    else[branch] if (HAS(1) && l == 40) { // fields, hedges and woods on the hills
      float2 P = i.p.xz;
      float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.05, 40);
      float2 big = NZ(P * 0.00083, fp * 0.00083),
             mid = NZ(float2(P.x * 0.8 - P.y * 0.6, P.x * 0.6 + P.y * 0.8) * 0.0037, fp * 0.0037),
             fin = NZ(float2(P.x * 0.6 + P.y * 0.8, P.y * 0.6 - P.x * 0.8) * 0.019, fp * 0.019);
      float2 g = P * 0.0055 + (big - 0.5) * 3.1 + (mid - 0.5) * 0.35;
      float2 c = floor(g), f = frac(g);
      float h = hash(c), h2 = hash(c + 17), ed = min(min(f.x, 1 - f.x), min(f.y, 1 - f.y)) * 180;
      float town = i.m.z == 1, plain = i.m.z == 2;
      float3 fld = h < 0.35   ? float3(0.070, 0.098, 0.036)
                   : h < 0.6  ? float3(0.092, 0.112, 0.044)
                   : h < 0.78 ? float3(0.150, 0.130, 0.068)
                              : float3(0.115, 0.095, 0.060);
      fld *= 1 - 0.16 * plain * step(0.35, h) * rep(P.x * cos(h2 * 3.1) + P.y * sin(h2 * 3.1), 2.6, 0.7, fp);
      float wood =
          (1 - plain) *
          saturate((big.r * 0.75 + mid.r * 0.55 + (h2 - 0.5) * 0.28 - (town ? 0.52 : 0.62)) * 14 + 0.5);
      wood = max(wood, saturate((5.5 - ed) / max(fp, 1.5) + 0.5) * smoothstep(0.42, 0.55, mid.g));
      s.alb = lerp(fld * (0.72 + 0.32 * mid.g + 0.32 * fin.r),
                   float3(0.026, 0.040, 0.018) * (0.35 + 0.75 * mid.r + 0.75 * fin.g), wood);
      s.rough = 0.95;
      s.ao = lerp(1, 0.72, wood);
      [branch] if (town) {
        float2 vb = P * 0.083, vc = floor(vb);
        float vh = hash(vc), vm = NZ(vc * 0.0061, 0).g;
        float2 vo =
            abs(frac(vb) - 0.5 + (hash(vc + 3) - 0.5) * 0.3) - float2(0.30, 0.2) * (0.6 + 0.5 * hash(vc + 8));
        if (vh < saturate((vm - 0.60) * 4) * 0.62 && i.p.y < 62 && max(vo.x, vo.y) < 0) {
          s.alb = lerp(float3(0.30, 0.275, 0.24), float3(0.17, 0.10, 0.07), step(0.45, hash(vc + 21))) *
                  (0.65 + 0.5 * hash(vc + 31));
          s.emi = lampOn * float3(1, 0.7, 0.4) * 0.25 * step(0.6, hash(vc + 41));
        }
      }
    }
    else[branch] if (HAS(1) && l == 47) { // hedge: leaves in clumps with dark holes between them; uv in
                                          // metres along it and round it
      float px = max(max(w.x, w.y), 0.002), hole;
      s.alb = leafy(i.uv + seed * 40, px, hole);
      float e = 0.035, k2 = saturate(0.10 / px);
      float2 z = (i.uv + seed * 40) * 2.3;
      float bx = NZ(z + float2(e, 0), px * 2.3).g - NZ(z - float2(e, 0), px * 2.3).g,
            by = NZ(z + float2(0, e), px * 2.3).g - NZ(z - float2(0, e), px * 2.3).g;
      s.n = normalize(n - (T * bx + B * by) * 2.6 * k2 + float3(0, 0.25, 0));
      s.rough = 0.85;
      s.ao = lerp(0.40, 1, hole) * lerp(0.45, 1, saturate(i.uv.y * 1.3));
      f90K = 0.25;
      s.alb *= lerp(1, 0.75, wet);
    }
    else {
      float sunR = 1;
      float3 wallN = n;
      float ao = seed;
      [branch] if (HAS(2) && id == 16) {
        uint st = min(i.m.z, 8u);
        ao = 1;
        float pit = 2 + i.m.w / 255.0 * 3, fh = WH[st];
        float2 cell = floor(i.uv), f = frac(i.uv), sz = float2(pit, fh), q = f * sz, pw = max(w * sz, 1e-4);
        float4 A = WA[st], C = WB[st];
        float ww = A.x > 0 ? min(A.x, pit - 0.5) : pit + A.x;
        float2 lo = float2((pit - ww) * 0.5, A.z), hi = lo + float2(ww, A.y);
        float2 cid = cell + floor(seed * 211);
        float h1 = hash(cid), h2 = hash(cid + 5.3), h3 = hash(cid + 11.9);
        if (st < 6 && st != 3 && st != 4 && hash(cid + 41.3) > 0.945) {
          lo = 90;
          hi = 91;
        } // no window here
        float3 r = float3(-dot(V, T), -dot(V, B), max(dot(V, n), 0.03));
        float3 L = float3(dot(sunDir, T), dot(sunDir, B), dot(sunDir, n));
        float vis = step2(q, lo, hi, pw);
        float dep = A.w;
        bool deep = st == 4;
        // slab or balcony above throws its shade down the wall
        if (C.w > 0 && L.z > 0.01) {
          float dn = (fh - 0.16 - q.y);
          sunR *= smoothstep(-0.04, 0.04, dn - C.w * max(L.y, 0) / L.z);
        }
        float2 e = 1 / (abs(r.xy) + 1e-4) * (r.xy > 0 ? hi - q : q - lo);
        float tS = min(e.x, e.y), tP = dep / r.z;
        float dt2 = saturate((max(pw.x, pw.y) - 0.10) * 6); // far away the reveal is too thin to follow
        float3 trim = 0;
        if (vis > lerp(rnd * 0.9 + 0.05, 0.5, cheap)) {
          pane = true;
        } else { // plain wall, with shutters and a frame round the opening
          float2 dO = max(lo - q, q - hi);
          float d = max(dO.x, dO.y);
          if (C.z > 0 && dO.y < 0.02 && dO.x > 0.03 && dO.x < ww * 0.5 && h3 > 0.12) {
            float3 sc = frac(seed * 7.3) < 0.4   ? float3(0.05, 0.12, 0.09)
                        : frac(seed * 7.3) < 0.7 ? float3(0.10, 0.16, 0.22)
                                                 : float3(0.22, 0.17, 0.12);
            s.alb = sc * (0.75 + 0.35 * lerp(step(0.5, frac(q.y / 0.07)), 0.5, saturate(pw.y * 12)));
            s.rough = 0.6;
            l = 99;
          } else if (dO.x < 0.05 && q.y < lo.y && q.y > lo.y - 0.21 && lo.y > 0.4 && pw.y < 0.12) {
            bool sl = q.y > lo.y - 0.075;
            s.alb = sl ? lerp(s.alb, 0.42, 0.6) : s.alb * 0.62;
            if (sl) l = 99;
          } else if (d < 0.13 && st != 3 && st != 7 && st != 4 && st != 2)
            s.alb = saturate(s.alb * 1.22 + 0.02);
          if (st == 3 || st == 7 || st == 2)
            s.alb *=
                1 - 0.45 * max(ln(min(q.y, fh - q.y), 0.014, pw.y), ln(min(q.x, pit - q.x), 0.010, pw.x));
          if (q.y < lo.y && q.y > lo.y - 0.9 && dO.x < 0)
            s.alb *= 0.93 - 0.10 * noiseT.SampleLevel(sWrap, float2(i.p.x + i.p.z, 0.3) * 0.9, 0).r;
        }
        bool over = false;
        if (pane && (st < 3 || st == 8)) {
          float hs = hash(cid + 57.1);
          if (hs > 0.80 && q.y > hi.y - (hi.y - lo.y) * (hs > 0.93 ? 1 : 0.22 + (hs - 0.80) * 5)) {
            over = true;
            s.alb = lerp(float3(0.50, 0.485, 0.45), float3(0.24, 0.20, 0.16), step(0.55, frac(seed * 9.1))) *
                    (0.72 + 0.30 * lerp(smoothstep(0, 0.5, frac(q.y / 0.055)), 0.7, saturate(pw.y * 16))) *
                    (0.85 + 0.2 * h2);
            s.rough = 0.55;
            ao = 0.85;
          }
        } // roller shutters
        if (pane && deep) {
          float hu = hash(cid + 71.7), rk = frac(seed * 5.1),
                bar = max(ln(q.y - 1.12, 0.03, pw.y), rep(q.x, 0.12, 0.012, pw.x));
          float3 cp = rk < 0.75 ? 0.42 : float3(0.30, 0.34, 0.33);
          bool low = q.y < 1.13 && q.y > lo.y;
          if (low && rk > 0.45)
            bar = 1;
          else if (low && hu < 0.22) {
            bar = 1;
            cp = hu < 0.08   ? float3(0.45, 0.40, 0.30)
                 : hu < 0.15 ? float3(0.12, 0.22, 0.16)
                             : float3(0.38, 0.38, 0.37);
            cp *= 0.8 + 0.25 * sin(q.x * 40);
          } else if (!low)
            bar = 0;
          if (hu > 0.80 && q.y > 1.13) {
            float2 fq = float2(abs(frac(q.x / 0.95) - 0.5) * 0.95, abs(q.y - 1.95));
            if (fq.x > 0.44 || q.y > hi.y - 0.07 ||
                (hash1(floor(q.x / 0.95) + hu * 90) > 0.55 && q.y > 1.5)) {
              bar = 1;
              cp = fq.x > 0.44 || q.y > hi.y - 0.07 ? 0.48 : 0.40;
            }
          } // glazed in later
          else if (hu > 0.62 && hu < 0.80) {
            float cw = 0.42, ci = floor(q.x / cw), h0 = hash1(ci * 1.7 + hu * 91),
                  hb = hash1(ci * 2.9 + hu * 37);
            if (h0 > 0.25 && abs(frac(q.x / cw) - 0.5) * cw < 0.11 + 0.08 * hb && q.y < 1.98 &&
                q.y > 1.98 - 0.3 - 0.5 * h0) {
              bar = 1;
              cp = hb < 0.35   ? 0.60
                   : hb < 0.55 ? float3(0.12, 0.17, 0.30)
                   : hb < 0.7  ? float3(0.42, 0.10, 0.09)
                   : hb < 0.85 ? float3(0.40, 0.46, 0.52)
                               : 0.06;
            }
          } // washing
          else if (hu > 0.40 && hu < 0.62) {
            float lf = NZ(q * 1.7 + hu * 60, pw.x * 1.7).r * 0.6 + NZ(q * 4.6, pw.x * 4.6).g * 0.4,
                  tp = 1.10 + 0.55 * hash1(floor(q.x / 0.6) + hu * 77);
            if (q.y > 0.85 && q.y < tp + 0.25 && lf > 0.44 + max(q.y - tp, 0) * 1.2) {
              bar = 1;
              cp = lerp(float3(0.028, 0.055, 0.016), float3(0.09, 0.12, 0.035), lf);
            }
          } // plants
          if (bar > lerp(rnd, 0.5, cheap)) {
            over = true;
            s.alb = cp;
            s.rough = 0.6;
            s.metal = 0;
            sunR = 1;
          }
        }
        if (over) {
          pane = false;
          l = 99;
        }
        [branch] if (pane) {
          float2 g = q + r.xy * tP;
          if (tS < tP && dt2 < 0.5) { // side, top or foot of the opening
            bool sd = e.x < e.y;
            float z = r.z * tS;
            float2 at = q + r.xy * tS;
            s.n = sd ? -sign(r.x) * T : -sign(r.y) * B;
            ao = 0.72 - 0.3 * saturate(z / 1.2);
            if (L.z > 0.01) {
              float2 o = at + L.xy / L.z * z;
              sunR *= step2(o, lo, hi, 0.03);
            } else
              sunR = 0;
            wallN = s.n;
            if (st == 7 || st == 3) {
              l = 99;
              s.alb = 0.35;
              s.rough = 0.4;
            }
            pane = false;
            fr2 = 1;
            if (deep && z > 0.02) {
            }
          } else {
            g = clamp(g, lo, hi);
            float2 o = g + L.xy / max(L.z, 0.02) * dep;
            if (L.z > 0.01) sunR *= step2(o, lo, hi, max(pw, 0.03));
            float2 u = (g - lo) / (hi - lo);
            float2 m2 = abs(frac(u * C.xy + 0.5) - 0.5) / C.xy * (hi - lo);
            float2 ed = min(g - lo, hi - g);
            float fw = st == 7 ? 0.035 : 0.055;
            float fr = max(saturate((fw - min(ed.x, ed.y)) / max(pw.x, pw.y) + 0.5),
                           saturate((0.028 - min(m2.x, m2.y)) / max(pw.x, pw.y) + 0.5) *
                               saturate(0.056 / max(pw.x, pw.y)));
            l = 99;
            if (fr > rnd) {
              float dkf = step(0.55, frac(seed * 3.7));
              s.alb = lerp(0.62, 0.05, st == 7 || st == 3 ? 1 : dkf);
              s.rough = 0.45;
              ao = 0.8;
              pane = false;
            } else { // a room behind the glass: walls, floor, ceiling, back; blinds and curtains in front
              float hr = hash(floor(cid / float2(st == 7 ? 4 : 1, 1)) + 2.2), t = 0, lamp = 0;
              float3 col = 0.10, at = float3(g, 2.2);
              [branch] if (!cheap && max(pw.x, pw.y) < 0.20) {
                float3 rd = normalize(float3(r.xy, r.z));
                float dp = st == 7 ? 7 : st == 6 ? 6 : 4.2;
                float2 bx = st == 7 ? float2(pit * 4, fh) : sz;
                float2 gp = st == 7 ? float2(g.x + fmod(cell.x, 4) * pit, g.y) : g;
                float3 t3 = float3((rd.x > 0 ? bx.x - gp.x : gp.x) / max(abs(rd.x), 1e-3),
                                   (rd.y > 0 ? bx.y - 0.3 - gp.y : gp.y) / max(abs(rd.y), 1e-3), dp / rd.z);
                t = min(t3.x, min(t3.y, t3.z));
                at = float3(gp, 0) + rd * t;
                float3 tone = lerp(float3(0.62, 0.55, 0.46), float3(0.55, 0.58, 0.60), hr);
                if (t == t3.y)
                  col = rd.y > 0 ? 0.68 : float3(0.24, 0.19, 0.14);
                else if (t == t3.z) {
                  col = tone * 0.8;
                  float2 fz = at.xy;
                  col *= 1 - 0.75 * step(fz.y, 0.8 + 0.9 * hash1(floor(fz.x * 0.9) + hr * 50)) *
                                 step(0.35, hash1(floor(fz.x * 0.9) + hr * 91));
                } else
                  col = tone * 0.65;
                if (t == t3.y && rd.y > 0 && (st == 7 || st == 3 || st == 6))
                  lamp = step(abs(frac(at.x / 2.4) - 0.5), 0.09) * step(abs(frac(at.z / 2.0) - 0.5), 0.30);
                if (st == 7 || st == 6) {
                  float px2 = g.x + rd.x * 1.6, yy = g.y + rd.y * 1.6, pc = floor(px2 / 1.05),
                        ph = hash1(pc * 1.7 + cid.y * 13 + floor(cid.x / 4) * 7);
                  if (ph > 0.60 && yy > 0 && yy < 2.1) {
                    float r2 = hash(float2(pc * 3.17 + 5.1, cid.y * 7.3 + floor(cid.x / 4) * 2.9)),
                          m2 = frac(r2 * 37.3) > 0.5 ? 1 : -1;
                    float3 uv = float3(0.5 + m2 * (frac(px2 / 1.05) - 0.5) * 1.05 / 1.1, 1 - yy / 2.2,
                                       (52 + ((uint)(pc + 64) * 5 +
                                              (uint)(hash(float2(cid.y, floor(cid.x / 4)) + 3.3) * 12)) %
                                                 12) *
                                               3 +
                                           (r2 > 0.5 ? 1 : 0));
                    float lod = log2(max(max(pw.x, pw.y) * 116, 1));
                    float4 pa = ppC.SampleLevel(sClamp, uv, lod);
                    if (pa.a > 0.5) {
                      pa.rgb = lerp(dot(pa.rgb, 0.333), pa.rgb, 0.55) * 0.8;
                      col = (pa.rgb +
                             hash1(pc + 5) * float3(0.30, 0.28, 0.27) * ppN.SampleLevel(sClamp, uv, lod).a) /
                            pa.a * 1.3;
                      at.z = 1.6;
                    }
                  } /* guests */
                }
              }
              float day = exp(-at.z * 0.42) * 0.42 + 0.03;
              float on = step(st == 6 || st == 7 ? 0.25 : 0.62, h3);
              float3 warm =
                  lerp(lerp(float3(1, 0.62, 0.30), float3(1, 0.78, 0.52), frac(h3 * 31)),
                       float3(0.85, 0.93, 1), step(0.62, frac(h3 * 17)) * (st == 3 || st == 7 ? 1 : 0.35));
              warm = roomLight(warm, cid);
              float3 ins = col * amb * day * 1.6 +
                           lamp * warm * (st == 7 || st == 6 ? 0.9 : 0.35) * (0.10 + lampOn) * step(0.3, h3);
              {
                float3 lp = at - float3(sz.x * (0.3 + 0.4 * hr), fh - 0.55, 1.7);
                float fall = 1 / (0.45 + dot(lp, lp) * 0.33);
                ins += on * warm * lampOn * col * (0.25 + 1.3 * h2 * h2) * 3.4 * fall;
              }
              float bl = h1 < 0.11 ? 1 : h1 < 0.50 ? 0.15 + h2 * 0.65 : 0;
              float hv = hash(cid + 23.7), opn = st < 7 ? step(0.84, hv) : 0;
              if (st == 7) bl = h1 < 0.10 ? 0.45 : 0;
              if (st == 6) bl = 0;
              float2 un = (g - lo) / (hi - lo);
              float cu = st == 3 || st >= 6 ? 0 : (0.06 + hv * 0.30) * step(0.35, frac(h3 * 5.3));
              bool shade = un.y > 1 - bl, curt = !shade && min(un.x, 1 - un.x) < cu;
              if (shade || curt) {
                float st2 = shade ? 0.90 + 0.10 * lerp(step(0.45, frac(g.y / 0.05)), 0.5, saturate(pw.y * 16))
                                  : 0.80 + 0.2 * sin(g.x * 70);
                float3 bc = shade ? lerp(float3(0.56, 0.54, 0.50), float3(0.40, 0.42, 0.42), hr)
                                  : lerp(float3(0.62, 0.58, 0.52), float3(0.45, 0.36, 0.30), hr);
                ins = bc * st2 *
                          (amb * 0.55 + sunCol * max(L.z, 0) / PI * sunR * 0.55 * shStatic(i.p + n * 0.3)) +
                      on * warm * lampOn * bc * (0.10 + 0.5 * h2 * h2) *
                          (shade ? 0.55 + 0.9 * un.y : 0.8 + 0.4 * sin(g.x * 41 + h1 * 9));
              }
              if (deep) ins *= 0.6;
              float2 pid = cid * 7 + floor(u * C.xy);
              glass(s, V, T, B, pid, ins);
              if (opn > 0 && (hv > 0.94 || un.x < 0.5) && !shade) {
                s.coat = 0;
                s.alb = 0.01;
                s.emi = ins * (abs(un.x - 0.46) < 0.035 ? 0.25 : 0.8);
              }
              if (deep) {
                s.coat *= 0.45;
                s.ao = 0.5;
              }
              ao = 1;
            }
          }
        }
      }
      if (!pane && l == 48) { // boards of a shed (upright, with cover strips), posts and rails (m.z = 1:
                              // along the uv); silver grey where the paint has gone
        float2 q = i.m.z == 1       ? i.uv + floor(i.p.xz * 0.33).x * 0.37
                   : abs(n.y) > 0.6 ? i.p.xz
                                    : float2(dot(i.p, T), i.p.y);
        float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.0008, 8), bd = floor(q.x / 0.19),
              bx = (frac(q.x / 0.19) - 0.5) * 0.19;
        float g1 = NZ(float2(q.x * 6.3, q.y * 0.31) + hash1(bd) * 7, fp * 6.3).r,
              g2 = NZ(float2(q.x * 2.1, q.y * 0.17) + 0.4, fp * 2.1).g, g3 = NZ(q * 0.23, fp * 0.23).r;
        float3 grey = float3(0.215, 0.200, 0.178);
        s.alb = lerp(s.alb, grey * (0.4 + dot(s.alb, 0.333) * 2.6), saturate(0.30 + 0.9 * (g2 - 0.4))) *
                (0.62 + 0.62 * g1) * (0.82 + 0.3 * g3);
        if (i.m.z != 1) {
          s.alb *= 0.80 + 0.34 * hash1(bd * 1.7 + 3);
          float st = saturate((0.024 - abs(bx)) / fp + 0.5) * saturate(0.05 / fp);
          s.alb *= lerp(1, 1.10, st) * (1 - 0.55 * ln(abs(bx) - 0.028, 0.006, fp));
          if (abs(n.y) < 0.5) {
            s.alb *= lerp(float3(0.62, 0.62, 0.56), 1, smoothstep(0.0, 0.8, i.p.y + (g3 - 0.5) * 0.6));
            s.n = normalize(n + T * (bx > 0 ? 0.35 : -0.35) * smoothstep(0.020, 0.030, abs(bx)) *
                                    smoothstep(0.045, 0.032, abs(bx)) * saturate(0.02 / fp));
          }
        }
        s.rough = 0.88;
        s.alb *= lerp(1, 0.72, wet);
      } else if (!pane && l < 20) {
        float2 q = float2(dot(i.p, T), -dot(i.p, B)) / LM[l - 10];
        float2 a = float2(dot(dpx, T), -dot(dpx, B)) / LM[l - 10],
               b = float2(dot(dpy, T), -dot(dpy, B)) / LM[l - 10];
        lim(a, b, 4);
        float4 c = stC.SampleGrad(sWrap, float3(q, l), a, b), e = float4(0.5, 0.5, 0.72, 0.95);
        [branch] if (dist < 160) e = stN.SampleGrad(sWrap, float3(q, l), a, b);
        c.rgb = lerp(0.40, c.rgb, l == 10 ? 0.45 : l == 11 ? 0.55 : 1);
        s.alb *= c.rgb * 2.5;
        if (l == 17) {
          float2 tz = NZ(i.p.xz * 0.17 + i.p.y * 0.11, 0.004 * dist * 0.17),
                 ty2 = NZ(i.p.xz * 0.9 + i.p.y * 0.5, 0.002 * dist);
          float3 tc = lerp(float3(0.235, 0.118, 0.070), float3(0.125, 0.072, 0.050),
                           smoothstep(0.15, 0.85, tz.r * 0.6 + ty2.r * 0.4));
          tc = lerp(tc, float3(0.115, 0.108, 0.088), 0.55 * smoothstep(0.50, 0.85, tz.g * 0.6 + ty2.g * 0.4));
          s.alb = tc * dot(c.rgb, 0.8333) * (0.4 + i.c.r);
        }
        if (fr2.x < 0.5)
          s.n = bump(e.rg,
                     l == 13 || l == 12 ? saturate(1.3 - 26 * sqrt(length(dpx) * length(dpy))) *
                                              saturate(1.4 - 14 * max(length(dpx), length(dpy)))
                                        : 1,
                     n, T, B);
        s.rough = e.b;
        ao *= e.a;
        if (l >= 12 && l <= 14) {
          s.rough = clamp(e.b * 0.8, 0.35, 0.7);
          s.coat = 0.15;
        }
        float2 lg = float2(i.p.x * 0.7 + i.p.z * 0.6, i.p.y);
        float grime = noiseT.SampleLevel(sWrap, float2(lg.x * 0.11, lg.y * 0.011), 0).r,
              big = noiseT.SampleLevel(sWrap, i.p.xz * 0.013 + i.p.y * 0.021, 0).g;
        s.alb *= (0.93 + 0.12 * big) * lerp(1, 0.94 + 0.10 * grime, saturate(1 - abs(n.y)));
        float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.001, 8);
        [branch] if (abs(n.y) < 0.5 && fp < 0.6) { // rain streaks, mended patches, day joints
          float2 wq = float2(dot(i.p, T), i.p.y);
          float sk = NZ(float2(wq.x * 0.55, wq.y * 0.012), fp * 0.3).r,
                sf = NZ(float2(wq.x * 2.3 + 0.3, wq.y * 0.05), fp * 1.2).g;
          s.alb *= 1 - (l == 12 ? 0.10 : 0.24) * smoothstep(0.50, 0.85, sk) * (0.45 + 0.9 * sf) *
                           smoothstep(0.36, 0.66, NZ(wq * 0.043, fp * 0.043).r);
          s.rough = saturate(s.rough + 0.1 * sk);
          if (l == 10 || l == 11) {
            float2 pg = wq / float2(4.1, 2.9) + seed * 37, pc = floor(pg),
                   pf = abs(pg - pc - 0.5 + (float2(hash(pc + 2), hash(pc + 6)) - 0.5) * 0.4) *
                            float2(4.1, 2.9) -
                        float2(0.4 + 1.0 * hash(pc + 4), 0.3 + 0.7 * hash(pc + 8));
            float ph = hash(pc + 11);
            if (ph > 0.80) s.alb *= lerp(1, ph > 0.92 ? 1.09 : 0.88, saturate(0.5 - max(pf.x, pf.y) / fp));
            if (l == 10) s.alb *= 1 - 0.22 * rep(wq.y, 3.0, 0.012, fp);
          }
        }
        else if (n.y > 0.5) {
          float st3 = NZ(i.p.xz * 0.16, fp * 0.16).g, st4 = NZ(i.p.xz * 0.031 + 0.4, fp * 0.031).r;
          if ((l == 12 || l == 13) && n.y < 0.995) {
            float2 sq = float2(dot(i.p, T), dot(i.p, B));
            float rn = NZ(float2(sq.x * 0.9, sq.y * 0.05), fp * 0.9).r,
                  sh2 = hash(floor(sq / float2(1.05, 3.1)) + 5), jx = abs(frac(sq.x / 1.05) - 0.5) * 1.05,
                  jy = abs(frac(sq.y / 3.1) - 0.5) * 3.1;
            s.alb *= 0.80 + 0.32 * sh2;
            s.alb = lerp(s.alb, float3(0.115, 0.066, 0.040),
                         0.55 * smoothstep(0.56, 0.80, rn * 0.65 + st4 * 0.35));
            s.alb = lerp(s.alb, float3(0.052, 0.058, 0.034),
                         0.60 * smoothstep(0.52, 0.76, st3 * 0.6 + st4 * 0.4));
            s.alb *= 1 - 0.35 * saturate((0.03 - (1.55 - jy)) / fp + 0.5) -
                     0.18 * saturate((0.02 - (0.525 - jx)) / fp + 0.5) * saturate(0.04 / fp);
            s.rough = max(s.rough, 0.72);
            s.coat = 0;
            f90K = 0.2;
          }
          s.alb *= 0.80 + 0.25 * st3 + 0.14 * smoothstep(0.35, 0.65, st4);
        }
        if (abs(n.y) < 0.5) {
          float2 wd = float2(dot(i.p, T), i.p.y);
          float up = NZ(wd * float2(0.7, 0.35), max(fp, 0.001) * 0.7).g,
                sp2 = NZ(wd * 1.9 + 0.5, max(fp, 0.001) * 1.9).r;
          s.alb *= lerp(float3(0.56, 0.53, 0.48), 1, smoothstep(0.0, 1.15, i.p.y + (up - 0.5) * 1.1)) *
                   (1 - 0.16 * smoothstep(0.5, 0.8, sp2));
          if (l == 15) s.alb = lerp(s.alb, dot(s.alb, 0.333) * float3(1.12, 1.0, 0.90), 0.38) * 0.82;
        }
        if (n.y > 0.6) {
          s.alb *= lerp(1, 0.62, wet);
          s.rough = lerp(s.rough, 0.28, wet * 0.8);
        }
      }
      if (i.top > -0.01) {
        float lz = dot(sunDir, n), ed = lz > 0.01 ? 0.5 * max(sunDir.y, 0) / lz : 0;
        sunR *= smoothstep(-0.05, 0.05, i.top - ed);
        ao *= lerp(0.45, 1, smoothstep(0, 1.4, i.top));
        if (!pane) s.alb *= lerp(0.80, 1, smoothstep(0, 1.8, i.top));
      }
      s.ao *= ao;
      sunK = sunR;
    }
  }
  else[branch] if (HAS(3) && id == 15) {
    s.rough = k / 255.0;
    s.metal = i.m.z / 255.0;
    s.coat = i.m.w / 255.0;
    s.ao = i.c.a;
    float d = noiseT.SampleLevel(sWrap, float2(i.p.x + i.p.z, i.p.y * 0.5) * 0.09, 0).r;
    s.alb *= 0.88 + 0.2 * d;
    s.rough = saturate(s.rough + (d - 0.5) * 0.12);
    {
      float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.001, 8),
            dr = NZ(float2((i.p.x + i.p.z) * 0.8, i.p.y * 0.06), fp * 0.5).g,
            du = NZ(i.p.xz * 0.45, fp * 0.45).r;
      if (i.top > -1)
        s.alb *= abs(n.y) < 0.5 ? 1 - 0.16 * smoothstep(0.50, 0.85, dr)
                                : 1 - (n.y < 0 ? 0.06 : 0.20) * smoothstep(0.40, 0.80, du);
      else {
        float gr = NZ(float2(i.p.x + i.p.z, i.p.y * 1.1) * 1.3, fp * 1.3).g;
        s.alb *= 0.60 + 0.60 * smoothstep(0.2, 0.8, gr);
        s.rough = saturate(s.rough + 0.15 * gr);
      }
    }
    if (n.y > 0.7) {
      s.alb *= lerp(1, 0.7, wet);
      s.rough = lerp(s.rough, 0.15, wet * 0.7);
    }
  }
  else[branch] if (HAS(3) && id == 17) {
    float3 c = stS.SampleGrad(sWrap, i.uv, dux * 0.7, duy * 0.7).rgb;
    s.alb = c * 0.78;
    s.rough = 0.42;
    s.coat = 0.3;
    if (i.m.z == 0) {
      float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.001, 8), xx = dot(i.p, T),
            sk = NZ(float2(xx * 1.1, i.p.y * 0.07) + 0.2, fp * 1.1).r,
            sp = NZ(float2(xx, i.p.y) * 0.9, fp * 0.9).g;
      s.alb =
          lerp(s.alb, dot(s.alb, 0.333), 0.14) * (1 - 0.42 * smoothstep(0.46, 0.80, sk)) * (0.80 + 0.26 * sp);
      s.alb = lerp(s.alb, float3(0.13, 0.12, 0.10), 0.35 * smoothstep(0.52, 0.80, sp));
      s.rough = 0.6;
      s.coat = 0.1;
    }
    if (i.m.z == 2) {
      s.alb *= 0.86;
      s.rough = 0.8;
      s.coat = 0;
      s.emi = s.alb * amb * 0.15;
    }
    if (i.m.z == 1) {
      s.alb = 0.02;
      s.rough = 0.35;
      s.coat = 0.4;
      s.emi = c * (1.15 + 0.4 * dot(sunCol, 0.05)) * lerp(1.6, 0.9, lampOn);
    } else
      s.emi += s.alb * lampOn * k / 255.0 * 2.2;
    float dd = noiseT.SampleLevel(sWrap, float2(i.p.x + i.p.z, i.p.y) * 0.15, 0).r;
    s.alb *= 0.9 + 0.14 * dd;
  }
  else if (HAS(3) && id == 18) {
    uint pt = i.m.z;
    float3 c0 = s.alb, wh = 0.80;
    float2 q = i.uv;
    if (k == 1) {
      float f = 0;
      if (pt == 1)
        f = step(0.5, frac((floor(q.x * 6) + floor(q.y * 4)) * 0.5));
      else if (pt == 2)
        f = step(abs(q.x - 0.5), 0.1667);
      else if (pt == 3)
        f = step(abs(q.y - 0.5), 0.13);
      if (pt == 1) c0 = 0.02;
      s.alb = lerp(c0, wh, f);
    } else if (pt == 5)
      s.alb = lerp(c0, wh, step(0.5, frac(q.x * 7)));
    s.rough = 0.85;
    if (pt >= 4) {
      float fp = clamp(sqrt(length(dpx) * length(dpy)), 0.001, 8),
            sk = NZ(float2((i.p.x + i.p.z) * 0.6, i.p.y * 0.09), fp * 0.6).r,
            bl = NZ(i.p.xz * 0.21, fp * 0.21).g;
      s.alb *= (1 - 0.05 * smoothstep(0.50, 0.85, sk)) * (0.88 + 0.16 * bl);
    }
    if (dot(s.n, V) < 0) {
      s.n = -s.n;
      n = -n;
    }
    float back = saturate(-dot(s.n, sunDir)), thin = 1;
    float3 glowT = 0;
    if (pt == 4) { // PVC sheets on a frame: folds, welded seams, windows in the walls, rain dirt at the foot,
                   // light from the other side and from lamps inside
      float px = clamp(sqrt(length(dpx) * length(dpy)), 0.001, 8), t = dot(i.p, T), sd = seed * 40;
      bool wall = abs(n.y) < 0.3;
      float v = wall ? i.p.y * 0.05 : q.y * 0.35;
      float2 z = float2(t * 0.42 + sd, v);
      float e = 0.012, h0 = NZ(z, px * 0.42).r, hl = NZ(z - float2(e, 0), px * 0.42).r,
            hr = NZ(z + float2(e, 0), px * 0.42).r,
            m0 = NZ(float2(t * 0.19 + q.y * 0.4, q.y * 0.31) + sd, px * 0.19).g;
      s.n = normalize(s.n + T * (hl - hr) * (wall ? 1.7 : 1.1) * saturate(0.25 / px));
      s.alb *= 0.80 + 0.26 * h0;
      float sx = abs(frac(t / 2.5 + 0.5) - 0.5) * 2.5,
            sm = saturate((0.022 - sx) / px + 0.5) * saturate(0.044 / px);
      s.alb *= 1 - 0.30 * sm - 0.10 * smoothstep(0.20, 0.03, sx);
      float pole = smoothstep(0.10, 0.03, sx) * saturate(0.2 / px);
      if (wall) {
        float dt3 = smoothstep(0.08 + 0.30 * m0, 0.0, q.y);
        s.alb = lerp(s.alb, s.alb * float3(0.55, 0.50, 0.41), dt3 * 0.8);
        float bay = floor(t / 2.5 + 0.5 + 0.5);
        float2 wq = float2((frac(t / 2.5) - 0.5) * 2.5, q.y);
        if (hash1(bay * 1.9 + floor(sd)) > 0.35) {
          float ar = 0.80 - 0.10 * saturate(abs(wq.x) / 0.62) * saturate(abs(wq.x) / 0.62);
          float win = saturate((0.62 - abs(wq.x)) / px + 0.5) * step(0.34, wq.y) * step(wq.y, ar) *
                      (1 - 0.8 * max(ln(wq.x, 0.02, px), ln(abs(wq.x) - 0.31, 0.012, px))) *
                      (1 - 0.6 * step(abs(wq.y - 0.58), 0.008));
          s.alb = lerp(s.alb, float3(0.16, 0.18, 0.19) * (0.7 + 0.6 * h0), win * 0.88);
          s.rough = lerp(s.rough, 0.25, win);
          s.coat = 0.5 * win;
          thin = lerp(1, 0.6, win);
        }
      } else {
        s.alb *= lerp(float3(0.82, 0.80, 0.75), 1, smoothstep(0.0, 0.26, q.y + (m0 - 0.5) * 0.3));
        s.alb *= 1 - 0.16 * smoothstep(0.52, 0.78, m0);
      }
      thin *= 1 - 0.65 * pole;
      glowT = lampOn * float3(1, 0.82, 0.62) * (0.07 + 0.12 * h0) * step(0.35, hash1(floor(sd * 7) + 3));
    } else if (pt == 7) { // picnic blanket, uv in metres: checks, crumpled
      float px = max(w.x, w.y);
      float2 f = abs(frac(q / 0.22) - 0.5) * 0.22;
      float ck = 0.5 * (step(f.x, 0.055) + step(f.y, 0.055)),
            th = max(ln(f.x - 0.085, 0.006, w.x), ln(f.y - 0.085, 0.006, w.y)),
            nz = NZ(i.p.xz * 1.3, px * 1.3).r;
      s.alb = lerp(lerp(c0, float3(0.34, 0.31, 0.26), ck * 0.7 * saturate(0.09 / px)), 0.40, th * 0.5) *
              (0.62 + 0.6 * nz);
      s.n = normalize(s.n + T * (nz - 0.5) * 0.8);
      s.rough = 0.95;
      thin = 0;
    } else if (pt == 6) { // tyre blanket: quilted cloth with straps; uv round the tyre, along it
      float qx = frac(q.x * 12), sk = NZ(i.p.xz * 1.7 + i.p.y, max(w.x, w.y)).r;
      s.alb = c0 * (0.55 + 0.55 * sk) * (0.70 + 0.30 * sin(qx * 3.1416));
      float st = max(ln(q.y - 0.22, 0.045, w.y), ln(q.y - 0.78, 0.045, w.y));
      s.alb = lerp(s.alb, 0.025, st);
      if (abs(frac(q.x * 2) - 0.5) < 0.10 && abs(q.y - 0.5) < 0.14) s.alb = 0.40;
      s.rough = 0.95;
      thin = 0;
    }
    s.emi = s.alb *
            (sunCol * back * (pt == 4 ? 0.24 : 0.13) * shStatic(i.p + sunDir * 0.6) + irr(-s.n) / PI * 0.16 +
             glowT) *
            thin;
    s.alb *= 0.92;
  }
  else {
    s.emi = s.alb * k / 255.0 * 40 * lerp(0.15, 1, lampOn);
    s.alb = 0.05;
  }
  if (i.top < -1.01) {
    float dep = (-i.top - 1.5) / 3, fd = exp(-dep * 0.42), lo2 = smoothstep(-0.2, 1.7, i.p.y);
    s.ao *= lerp(0.08, 0.55, fd);
    f90K = 0.10;
    s.coat *= 0.35;
    if (id == 17 && i.m.z == 1)
      s.emi *= 0.6;
    else if (id != 7)
      s.emi += s.alb *
               (irr(float3(0, 1, 0)) / PI * lerp(0.150, 0.390, exp(-dep * 0.30)) +
                0.185 * lampOn * lerp(0.40, 1.08, exp(-dep * 0.24))) *
               (0.78 + 0.25 * n.y) * lerp(0.62, 1.06, lo2);
  } // in a garage: little sky, own lamps, darker towards the back and the floor
  sunK *= smoothstep(-0.5, -0.2,
                     n.y); // low sun never gets under a roof, and the shadow map would draw rings there
  if (night > 0) {
    float nz = noiseT.SampleLevel(sWrap, i.p.xz * 0.019, 0).g;
    s.emi += s.alb * saturate(night * 5 - 4) * s.ao *
             (float3(1, 0.72, 0.45) * 0.17 * exp(-max(i.p.y, 0) / 6) * saturate(nz * 2.4 - 0.5) *
                  saturate(1 - n.y) +
              float3(0.85, 0.92, 1.1) * 0.020);
  } // street light washing up the walls, and the glow over the town
  if (dot(s.n, V) < 0.02) s.n = normalize(s.n + V * (0.03 - dot(s.n, V)));
  POut o;
  o.col = litS(s, i.sv.xy, cheap);
  o.vel = velOf(i.cc, i.pc);
  return o;
}
[earlydepthstencil] POut structPS(SP i) {
  return shadeStruct(i, false, 1);
} // solid things: hidden pixels cost nothing
    [earlydepthstencil] POut structWallPS(SP i) {
  return shadeStruct(i, false, 2);
}
[earlydepthstencil] POut structPlainPS(SP i) { return shadeStruct(i, false, 3); }[earlydepthstencil] POut
    structFarPS(SP i) {
  return shadeStruct(i, false, 4);
} // reflections
POut structCutPS(SP i) {
  return shadeStruct(i, true, 3);
} // rails, scaffolding, seats, people
