#include "common.hlsli"
Texture2D a0 : register(t0);
Texture2D a1 : register(t1);
Texture2D<float> dz : register(t2);
Texture2D a3 : register(t3), a4 : register(t4), a5 : register(t5);
Texture2D a6 : register(t6);
Texture2D a7 : register(t7), a8 : register(t8);
cbuffer Pc : register(b1) {
  float4 k0, k1;
  float4 panel[16];
  float4 panelC[16];
};
struct FO {
  float4 sv : SV_Position;
  float2 uv : U;
  nointerpolation float m : M;
};
FO fsVS(uint i : SV_VertexID) {
  FO o;
  float2 p = float2((i << 1) & 2, i & 2);
  o.uv = p;
  o.sv = float4(p * float2(2, -2) + float2(-1, 1), 0, 1);
  float s = 0, w = 0;
  for (int k = 0; k < 24; k++) {
    float2 u = float2((k % 6 + 0.5) / 6, (k / 6 + 0.5) / 4);
    float g = 1 - length(u - 0.5);
    s += log2(max(dot(a7.SampleLevel(sClamp, u, 0).rgb, float3(0.2126, 0.7152, 0.0722)) * exposure, 0.004)) *
         g;
    w += g;
  }
  o.m = s / w;
  return o;
} // the light meter reads the smallest bloom level here, three times a picture instead of at every pixel
float3 wpos(float2 uv, float z) {
  float4 h = mul(float4(uv * float2(2, -2) + float2(-1, 1), z, 1), invVP);
  return h.xyz / h.w;
}
// ambient occlusion, half size
float aoPS(FO i) : SV_Target {
  float z = dz.SampleLevel(sPoint, i.uv, 0);
  if (z <= 0) return 1;
  float3 p = wpos(i.uv, z);
  float d = length(p - cam);
  if (d > 160) return 1;
  float3 n = normalize(cross(ddy(p), ddx(p)));
  if (dot(n, cam - p) < 0) n = -n;
  float R = 0.55, pr = R / d * k0.x;
  float s = 0;
  float a = ign(i.sv.xy + 5.588238 * p3) * 6.283;
  [unroll] for (int k = 0; k < 10; k++) {
    float r = (k + 0.5) / 10, t = a + k * 2.4;
    float2 o = float2(cos(t), sin(t)) * r * pr * float2(res.y / res.x, 1);
    float2 uv = i.uv + o;
    if (any(abs(uv - 0.5) > 0.5)) continue; /* outside the picture nothing is known */
    float3 q = wpos(uv, dz.SampleLevel(sPoint, uv, 0)) - p;
    float l = length(q);
    s += saturate(dot(q, n) / (l + 1e-3) - 0.12) * saturate(1 - l / (R * 2.2));
  }
  return pow(saturate(1 - s / 10 * 2.1), 1.5);
}
// light in the air, quarter size: rgb = added light, a = how much of the scene gets through
float4 volPS(FO i) : SV_Target {
  float z = dz.SampleLevel(sPoint, i.uv, 0);
  float3 p = z > 0 ? wpos(i.uv, z) : cam + normalize(wpos(i.uv, 0.5) - cam) * 900;
  float3 v = p - cam;
  float L = min(length(v), 900);
  v /= max(length(v), 1e-4);
  float3 sum = 0;
  float T = 1;
  const int N = 16;
  float3 hzc = skyAt(normalize(float3(v.x, 0.06, v.z)), 6) * 0.9;
  float j = ign(i.sv.xy + 5.588238 * p3), prev = 0;
  float mu = dot(v, sunDir), g = 0.72, ph = (1 - g * g) / (4 * PI * pow(abs(1 + g * g - 2 * g * mu), 1.5));
  [loop] for (int k = 0; k < N; k++) {
    float t = L * pow((k + j) / N, 2.0), ds = t - prev;
    prev = t;
    float3 q = cam + v * t;
    float den = fog * (exp(-max(q.y, 0) * 0.055) + 0.06);
    float3 li = hzc + sunCol * ph * shStatic(q) * 0.18;
    if (lampOn > 0 && q.y < 24) {
      int2 c = int2((q.xz - gridO) / gridC);
      if (all(c >= 0) && c.x < gridW && c.y < gridH) {
        uint b = (c.y * gridW + c.x) * 8;
        [loop] for (int m = 0; m < 4; m++) {
          uint id = cells[b + m];
          if (id == 0xffffffff) break;
          Lamp l = lamps[id];
          float3 d = l.pos - q;
          float r2 = dot(d, d), r = sqrt(r2);
          d /= r;
          float w = saturate(1 - pow(r / l.range, 4));
          li += l.col * (w * smoothstep(l.co, l.ci, dot(-d, l.dir)) / (r2 + 70)) * 0.018 * lampOn;
        }
      }
    }
    float a = exp(-den * ds);
    sum += T * (1 - a) * li;
    T *= a;
  }
  return float4(sum, T);
}
// What belongs on the sharp picture: k0 = lens (blur at infinity in pixels, focus distance, largest blur),
// k1.z = open shutter in frames
float2 streak(float2 v) {
  v *= k1.z;
  float l = length(v * outRes);
  return v * (smoothstep(1, 4, l) * min(1, 0.05 * outRes.x / max(l, 1e-4)));
} // path of a point during the exposure. A drift of a pixel or two is held still: the camera follows the car
float coc(float z) {
  float d = 0.1 / max(z, 1e-5);
  return min(k0.x * abs(d - k0.y) / d, k0.z);
}
float crisp(float z, float2 v) {
  return (1 - saturate((coc(z) - 0.15) * 0.87)) * (1 - smoothstep(4, 9, length(streak(v) * outRes)));
}
// scene + occlusion + air. Alpha says what belongs on the sharp picture
float4 combinePS(FO i) : SV_Target {
  float3 c = a0.SampleLevel(sPoint, i.uv, 0).rgb;
  float z = dz.SampleLevel(sPoint, i.uv, 0);
  float lz = 0.1 / max(z, 1e-6);
  float2 q;
  a4.GetDimensions(q.x, q.y);
  float2 b = floor(i.uv * q) + 0.5;
  float ao = 0, wa = 0;
  float4 vo = 0;
  float wv = 0;
  [unroll] for (int k = 0; k < 9; k++) {
    float2 o = float2(k % 3, k / 3) - 1;
    float2 uv = (b + o) / q;
    float d = 0.1 / max(dz.SampleLevel(sPoint, uv, 0), 1e-6);
    float2 f = saturate(1 - abs(i.uv * q - b - o) * 0.667);
    float w = f.x * f.y / (0.02 + abs(d - lz) / lz * 4) + 1e-4;
    vo += a4.SampleLevel(sPoint, uv, 0) * w;
    wv += w;
  }
  float2 q2;
  a3.GetDimensions(q2.x, q2.y);
  [unroll] for (int m = 0; m < 9; m++) {
    float2 uv = i.uv + (float2(m % 3, m / 3) - 1) * 1.2 / q2;
    float d = 0.1 / max(dz.SampleLevel(sPoint, uv, 0), 1e-6);
    float w = 1 / (0.03 + abs(d - lz) / lz * 10);
    ao += a3.SampleLevel(sClamp, uv, 0).r * w;
    wa += w;
  }
  vo /= wv;
  ao /= wa;
  float lum = dot(c, 0.33);
  c *= lerp(ao, 1, saturate(lum * 0.35));
  return float4(c * vo.a + vo.rgb, crisp(z, a1.SampleLevel(sPoint, i.uv, 0).xy));
}
// temporal reconstruction: many low-resolution frames make one sharp full-resolution frame
float3 toY(float3 c) {
  return float3(dot(c, float3(0.25, 0.5, 0.25)), dot(c, float3(0.5, 0, -0.5)),
                dot(c, float3(-0.25, 0.5, -0.25)));
}
float3 fromY(float3 c) {
  float t = c.x - c.z;
  return float3(t + c.y, c.x + c.z, t - c.y);
}
float3 tm(float3 c) {
  return c / (1 + max(c.r, max(c.g, c.b)));
}
float3 itm(float3 c) {
  return c / max(1 - max(c.r, max(c.g, c.b)), 1e-3);
}
float4 hist(float2 uv) {
  const float A = -0.65;
  float2 sz = outRes, p = uv * sz, c = floor(p - 0.5) + 0.5, f = p - c, f2 = f * f, f3 = f2 * f,
         w0 = A * (f3 - 2 * f2 + f), w1 = (A + 2) * f3 - (A + 3) * f2 + 1, w3 = A * (f2 - f3),
         w2 = 1 - w0 - w1 - w3, w12 = w1 + w2, t0 = (c - 1) / sz, t3 = (c + 2) / sz,
         t12 = (c + w2 / w12) / sz;
  float3 r = 0;
  float w = 0;
  float s = w12.x * w0.y;
  r += a1.SampleLevel(sClamp, float2(t12.x, t0.y), 0).rgb * s;
  w += s;
  s = w0.x * w12.y;
  r += a1.SampleLevel(sClamp, float2(t0.x, t12.y), 0).rgb * s;
  w += s;
  s = w12.x * w12.y;
  float4 m = a1.SampleLevel(sClamp, t12, 0);
  r += m.rgb * s;
  w += s;
  s = w3.x * w12.y;
  r += a1.SampleLevel(sClamp, float2(t3.x, t12.y), 0).rgb * s;
  w += s;
  s = w12.x * w3.y;
  r += a1.SampleLevel(sClamp, float2(t12.x, t3.y), 0).rgb * s;
  w += s;
  return float4(max(r / w, 0), m.a);
}
float4 taaPS(FO i) : SV_Target {
  float2 pr = i.uv * res + jit * res * float2(0.5, -0.5);
  int2 c = int2(floor(pr));
  float best = -1, wa = 0, ka = 1, kb = 0;
  int2 bo = 0;
  float3 m1 = 0, m2 = 0, mn = 9, mxx = -9;
  float4 acc = 0;
  float sc = 1 / max(res.x / outRes.x, 0.5);
  float2 d0 = (float2(c) + 0.5 - pr) * sc;
  float3 gx = float3(-1, 0, 1) * sc + d0.x, gy = float3(-1, 0, 1) * sc + d0.y;
  gx = exp(-gx * gx * 3.0);
  gy = exp(-gy * gy * 3.0);
  [unroll] for (int y = -1; y <= 1; y++)[unroll] for (int x = -1; x <= 1; x++) {
    int2 q = clamp(c + int2(x, y), 0, int2(res) - 1);
    float d = dz.Load(int3(q, 0));
    if (d > best) {
      best = d;
      bo = q;
    }
    float4 t = a0.Load(int3(q, 0));
    float3 s = toY(tm(t.rgb));
    m1 += s;
    m2 += s * s;
    mn = min(mn, s);
    mxx = max(mxx, s);
    ka = min(ka, t.a);
    kb = max(kb, t.a);
    float w = gx[x + 1] * gy[y + 1];
    acc += float4(s, t.a) * w;
    wa += w;
  }
  float4 cur = acc / max(wa, 1e-4);
  m1 /= 9;
  float3 sd = sqrt(abs(m2 / 9 - m1 * m1));
  float2 vel = a3.Load(int3(bo, 0)).xy;
  float2 h = i.uv - vel;
  float conf = exp(-dot(d0, d0) * 1.8);
  float al = lerp(0.035, 0.12, conf);
  float sp = length(vel * outRes);
  {
    float2 fr = frac(h * outRes - 0.5);
    fr *= 4 * (1 - fr);
    al *= 1 + 0.6 * max(fr.x, fr.y);
  }
  al = lerp(al, 0.16, saturate(sp / 60));
  if (any(h < 0) || any(h > 1) || k1.x > 0) al = 1;
  float4 hh = hist(h);
  hh.a = clamp(hh.a, ka, kb);
  float3 hs = toY(tm(hh.rgb));
  float gm = lerp(1.35, 0.95, saturate(sp / 24));
  float3 lo = max(m1 - sd * gm, float3(mn.x * 0.85, mn.yz)),
         hi = min(m1 + sd * gm, float3(mxx.x * 1.15, mxx.yz)), ce = (lo + hi) * 0.5,
         ex = (hi - lo) * 0.5 + 1e-4;
  float3 dv = hs - ce, au = abs(dv / ex);
  float mx = max(au.x, max(au.y, au.z));
  if (mx > 1) hs = ce + dv / mx;
  if (k1.x <= 0) {
    hs = lerp(hs, m1, saturate(mx - 1.6) * 0.6);
    if (any(h < 0) || any(h > 1)) cur.rgb = lerp(cur.rgb, m1, 0.75);
  } /* nothing known from before: the mean of the neighbours is quieter than one sample */
  return float4(itm(saturate(fromY(lerp(hs, cur.rgb, al)))), lerp(hh.a, cur.a, al));
}
// evens out the grain in the air light
float4 vblPS(FO i) : SV_Target {
  float2 q;
  a0.GetDimensions(q.x, q.y);
  float lz = 0.1 / max(dz.SampleLevel(sPoint, i.uv, 0), 1e-6);
  float4 s = 0;
  float w = 0;
  [unroll] for (int k = 0; k < 25; k++) {
    float2 uv = i.uv + float2(k % 5 - 2, k / 5 - 2) / q;
    float d = 0.1 / max(dz.SampleLevel(sPoint, uv, 0), 1e-6);
    float g = 1 / (0.05 + abs(d - lz) / min(lz, d) * 3);
    s += a0.SampleLevel(sPoint, uv, 0) * g;
    w += g;
  }
  return s / w;
}
// bloom
float3 downPS(FO i) : SV_Target {
  [branch] if (k0.x > 0) {
    float2 t;
    a0.GetDimensions(t.x, t.y);
    t = 1 / t;
    float3 v = a0.SampleLevel(sClamp, i.uv + t * float2(-1.5, -0.5), 0).rgb +
               a0.SampleLevel(sClamp, i.uv + t * float2(0.5, -1.5), 0).rgb +
               a0.SampleLevel(sClamp, i.uv + t * float2(1.5, 0.5), 0).rgb +
               a0.SampleLevel(sClamp, i.uv + t * float2(-0.5, 1.5), 0).rgb;
    return min(v * 0.25, 60);
  } /* the first step from the full picture: four soft samples do */
  float2 s;
  a0.GetDimensions(s.x, s.y);
  s = 1 / s;
  float2 u = i.uv;
  float3 a = a0.SampleLevel(sClamp, u, 0).rgb * 0.125;
  float3 b = 0;
  b += a0.SampleLevel(sClamp, u + s * float2(-1, -1), 0).rgb;
  b += a0.SampleLevel(sClamp, u + s * float2(1, -1), 0).rgb;
  b += a0.SampleLevel(sClamp, u + s * float2(-1, 1), 0).rgb;
  b += a0.SampleLevel(sClamp, u + s * float2(1, 1), 0).rgb;
  float3 c = 0;
  c += a0.SampleLevel(sClamp, u + s * float2(-2, 0), 0).rgb;
  c += a0.SampleLevel(sClamp, u + s * float2(2, 0), 0).rgb;
  c += a0.SampleLevel(sClamp, u + s * float2(0, 2), 0).rgb;
  c += a0.SampleLevel(sClamp, u + s * float2(0, -2), 0).rgb;
  float3 r = a + b * 0.15625 + c * 0.0625;
  if (k0.x > 0) r = min(r, 60);
  return r;
}
float4 upPS(FO i) : SV_Target {
  float2 s;
  a0.GetDimensions(s.x, s.y);
  s = 1 / s;
  float3 r = 0;
  [unroll] for (int y = -1; y <= 1; y++)[unroll] for (int x = -1; x <= 1; x++) r +=
      a0.SampleLevel(sClamp, i.uv + float2(x, y) * s, 0).rgb * (2 - abs(x)) * (2 - abs(y));
  return float4(r / 16, k0.y);
}
// Everything that is not on the sharp picture, half size. Lens first: what is away from the focused distance
// goes soft. Things in front of the focus are a layer of their own that covers what is behind by its share of
// the lens; sharp things are left out, so the car never bleeds into its background. second target: how much
// the front layer covers, and how far the softness reaches (in sixteenths)
struct DO {
  float4 c : SV_Target0;
  float4 m : SV_Target1;
}; // m.z = how far the shadow of the cars was taken out here, m.w = 1 where there is one: finalPS puts it
   // back
// The shadow of a followed car stands still in the picture while the road streaks by under it: take it out
// before the lens and the shutter, put it back at the end x = the share of light, y = how much to trust it:
// on the very edge of the shadow the picture and the share never match to the pixel. f = how far to take the
// shadow out: not where the lens is soft, there the shadow goes soft too
float2 carSg(float2 uv, float f) {
  float4 g = a3.GatherBlue(sClamp, uv + jit * float2(0.5, -0.5));
  g = g > 0 ? min(g, 1) : 1;
  float lo = min(min(g.x, g.y), min(g.z, g.w)), hi = max(max(g.x, g.y), max(g.z, g.w));
  return lerp(1, float2(clamp(dot(g, 0.25), 0.03, 1), 1 - saturate((hi - lo) * 5)), f);
}
float shOut(float c) {
  return 1 - smoothstep(0.3, 1.0, c);
}
// The same share for each colour: a car takes the warm light of the sun away first, the blue light of the sky
// last. k = colour and size of what the sky alone gives
float4 skyPart() {
  float3 a = (max(irr(float3(0, 1, 0)), 0) + float3(0.063, 0.063, 0.069) * lampOn) * 0.12 + 1e-3,
         f = a + max(sunCol, 0) * (max(sunDir.y, 0) * 0.11);
  return float4(a / f, min(dot(a, 0.333) / dot(f, 0.333), 0.98));
}
float3 shCol(float s, float4 k) {
  return s > k.w ? lerp(k.rgb, 1, (s - k.w) / (1 - k.w)) : k.rgb * (s / k.w);
}
DO dofPS(FO i) {
  DO o;
  float4 cc = a0.SampleLevel(sClamp, i.uv, 0);
  float4 sk = skyPart();
  float2 gs = shOut(coc(dz.SampleLevel(sPoint, i.uv, 0)));
  {
    float2 g0 = carSg(i.uv, gs.x);
    cc.rgb /= shCol(g0.x, sk);
    gs.y = g0.x < 0.998 || g0.y < 0.998;
    [branch] if (g0.y < 0.9 && cc.a < 0.2) {
      float3 s = cc.rgb * 0.02;
      float w = 0.02;
      [unroll] for (int k = 0; k < 8; k++) {
        float2 d;
        sincos(k * 0.785398 + 0.39, d.y, d.x);
        float2 u = i.uv + d * (k & 1 ? 3.2 : 5.5) / outRes;
        float4 q = a0.SampleLevel(sClamp, u, 0);
        float2 g = carSg(u, gs.x);
        float v = g.y * g.y * (1 - saturate(q.a * 4));
        s += q.rgb / shCol(g.x, sk) * v;
        w += v;
      }
      cc.rgb = s / w;
    }
  } /* the edge itself takes the road from both sides */
  cc.rgb = min(cc.rgb, 60);
  float bk = 1 - saturate(cc.a * 4), z0 = dz.SampleLevel(sPoint, i.uv, 0), lz = 0.1 / max(z0, 1e-5),
        c0 = coc(z0), R = c0;
  o.c = float4(cc.rgb, bk);
  o.m = float4(0, 0, gs);
  if (k0.z < 0.5) return o;
  float2 px = 2 / outRes;
  bool front = lz < k0.y && c0 > 0.5;
  [unroll] for (int e = 0; e < 12; e++) {
    float r = (e % 3 == 0 ? 0.16 : e % 3 == 1 ? 0.45 : 1) * k0.z;
    float2 d;
    sincos(e * 0.5236 + 0.4, d.y, d.x);
    float z = dz.SampleLevel(sPoint, i.uv + d * r * px, 0), c = coc(z);
    if (c + 1 > r && (0.1 / max(z, 1e-5) < k0.y || bk < 0.5)) R = max(R, c);
  }
  if (R < 0.25) return o;
  float top_ = lerp(40, 1.5, night); /* lamps after dark: drawn as discs by bokVS */
  float3 sf = min(cc.rgb, top_) * (bk + 0.002), sn = 0;
  float wf = bk + 0.002, wn = 0;
  if (front) {
    sn = sf;
    wn = wf;
    sf = 0;
    wf = 0;
  }
  int N = R < 3 ? 10 : R < 7 ? 16 : 26;
  [loop] for (int k = 0; k < N; k++) {
    float r = sqrt((k + 0.5) / N) * R;
    float2 d;
    sincos(k * 2.399963, d.y, d.x);
    float2 uv = i.uv + d * r * px;
    float z = dz.SampleLevel(sPoint, uv, 0), dd = 0.1 / max(z, 1e-5), c = coc(z);
    float4 q = a0.SampleLevel(sClamp, uv, 0);
    float2 sg = 1;
    [branch] if (c < 1) {
      sg = carSg(uv, shOut(c));
      q.rgb /= shCol(sg.x, sk);
    }
    q.rgb = min(q.rgb, top_);
    q.a = max(saturate(q.a * 4), 1 - sg.y); /* a rim pixel holds some of the sharp thing, leave it out */
    if (dd < k0.y && c > 0.5) {
      float g = saturate(c - r + 1) * (1.002 - q.a) * min(R * R / (c * c), 8);
      sn += q.rgb * g;
      wn += g;
    } else {
      if (bk > 0.5 && dd > lz * 1.02) c = min(c, c0);
      float g = front ? 1 : saturate(c - r + 1) * (1.002 - q.a);
      sf += q.rgb * g;
      wf += g;
    }
  }
  float cv = saturate(wn / (front ? wn + wf : N + 1));
  float mixN = cc.a > 0.5 ? saturate(cv * 8) : cv;
  o.c.rgb = wf < 1e-4 ? sn / max(wn, 1e-4) : lerp(sf / wf, sn / max(wn, 1e-4), mixN);
  cv *= saturate(R * 2 - 1);
  o.c.a = max(bk, cv);
  o.m = float4(cv, (cv > 0.02 ? R : c0 * bk) / 16, gs);
  return o;
}
// small lights out of focus: each one a disc as wide as the blur at its distance, hidden by sharp things in
// front
struct Lt {
  float3 p;
  float size;
  float3 c;
  float k;
  float3 n;
  float pad;
};
StructuredBuffer<Lt> lts : register(t8);
struct BO {
  float4 sv : SV_Position;
  float2 uv : U;
  nointerpolation float4 c : C;
  nointerpolation float2 z : Z;
};
BO bokVS(uint vi : SV_VertexID, uint ii : SV_InstanceID) {
  BO o;
  o.sv = float4(9, 9, 9, 1);
  o.uv = 0;
  o.c = 0;
  o.z = 0;
  Lt l = lts[ii];
  float4 h = mul(float4(l.p, 1), VPn);
  float z = h.w;
  if (z < 2 || any(abs(h.xy) > z * 1.05)) return o;
  float c = min(k0.x * abs(z - k0.y) / z, k0.z), f = saturate(dot(l.n, normalize(cam - l.p)) * 3);
  if (c < 1.2 || f <= 0) return o;
  float2 u = h.xy / z * float2(0.5, -0.5) + 0.5;
  float vis = 0;
  [unroll] for (int k = 0; k < 5; k++) vis += 0.1 / max(dz.SampleLevel(sPoint,
                                                                       u + float2(k == 1   ? 1
                                                                                  : k == 2 ? -1
                                                                                           : 0,
                                                                                  k == 3   ? 1
                                                                                  : k == 4 ? -1
                                                                                           : 0) *
                                                                               1.5 / res,
                                                                       0),
                                                        1e-6) >
                                                      z * 0.985 - 0.5
                                                  ? 0.2
                                                  : 0;
  if (vis <= 0) return o;
  float px = l.size * outRes.y * 0.25 / z * length(float3(VPn[0][1], VPn[1][1], VPn[2][1])),
        R = sqrt(c * c + px * px * 0.3);
  o.c = float4(l.c * min(l.k * px * px / (PI * R * R), 12) * f * vis * smoothstep(1.2, 2.2, c) * night, R);
  o.z = float2(z, c);
  static const float2 QC[6] = {float2(-1, -1), float2(1, -1), float2(1, 1),
                               float2(-1, -1), float2(1, 1),  float2(-1, 1)};
  o.uv = QC[vi] * (R + 1);
  o.sv = float4(h.xy / z + o.uv * 4 / outRes, 0.5, 1);
  return o;
}
float4 bokPS(BO i) : SV_Target {
  float d = length(i.uv), R = i.c.a, a = saturate(R - d + 0.5) * lerp(0.8, 1.1, smoothstep(0.5, 1, d / R));
  if (a <= 0) discard;
  float lz = 0.1 / max(dz.SampleLevel(sPoint, i.sv.xy * 2 / outRes, 0), 1e-6),
        own = min(k0.x * abs(lz - k0.y) / lz, k0.z);
  if (lz < i.z.x * 0.97) a *= saturate(own / i.z.y * 1.5 - 0.5);
  return float4(i.c.rgb * a, 0);
}
// then the shutter, run twice: nine steps along the path, and again over a third of it, which fills the gaps
// and lets the streaks fade out at both ends. The steps also spread sideways by the gaps the lens left. k1.x
// = share of the path
float4 mbPS(FO i) : SV_Target {
  float4 c = a0.SampleLevel(sClamp, i.uv, 0), v0 = a3.SampleLevel(sPoint, i.uv, 0);
  float2 mv = streak(v0.xy), nr = a4.SampleLevel(sClamp, i.uv, 0).xy;
  float z0 = max(abs(v0.w), 0.1);
  if (z0 > k0.y || coc(0.1 / z0) < 0.5) mv *= 1 - saturate(nr.x * 2.5);
  float ml = length(mv * outRes),
        sp = nr.y * 16 * 0.36 * k1.x; // the soft rim of something in front stays where it is
  bool own = true, front = false;
  if (ml < 14) {
    float rim = a1.SampleLevel(sClamp, i.uv, 0).a, m0 = ml;
    [unroll] for (int e = 0; e < 6; e++) {
      float4 v = a3.SampleLevel(
          sPoint,
          i.uv + (e < 4 ? float2((e & 1) * 4 - 2, e < 2 ? 0 : 1) * (e < 2 ? float2(1, 0) : float2(4, 0))
                        : float2(0, e * 4 - 18)) /
                     outRes,
          0);
      float2 p = streak(v.xy);
      float l = length(p * outRes);
      bool f = abs(v.w) < z0 * 0.93;
      if (l > ml && (f ? l > m0 + 2 : rim > 0.02 && l > 14)) {
        ml = l;
        mv = p;
        own = false;
        front = f;
      }
    }
  } // beside something faster in front, or under the rim of a sharp thing: use that path
  if (ml < 0.7 && sp < 0.3) return c;
  float3 s = 0;
  float w = 0, cov = 0;
  const int N = 9;
  float j = (ign(i.sv.xy) - 0.5) * 0.33;
  [unroll] for (int k = 0; k < N; k++) {
    float2 d;
    float n = (k * 4) % 9, a = (k + 0.5 + j) / N * 2 - 1;
    sincos(n * 2.399963 + k1.x, d.y, d.x);
    float2 q = i.uv + mv * k1.x * a * 0.5 + d * sqrt((n + 0.3) / N) * sp * 2 / outRes;
    float4 vs = a3.SampleLevel(sPoint, q, 0), t = a0.SampleLevel(sClamp, q, 0);
    float r = saturate((length(streak(vs.xy) * outRes) - abs(a) * k1.x * ml) / (ml * 0.2 + 1) +
                       1); /* does the point there come by here */
    if (own)
      r = max(r, saturate(abs(vs.w) / z0 * 10 - 10.5));
    else if (abs(vs.w) > z0 * 0.93 && front)
      r = 0;
    float g = (r + 0.002) * (t.a + 0.002);
    s += t.rgb * g;
    w += g;
    cov += r;
    if (!own) {
      g = (1 - r) * (c.a + 0.002);
      s += c.rgb * g;
      w += g;
    }
  } // what lies behind shows while this point is away
  return float4(s / w, front ? max(c.a, cov / N) : c.a);
}
float3 noise3(float2 p) {
  float3 q = frac(p.xyx * float3(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yxz + 33.33);
  return frac((q.xxy + q.yzz) * q.zyx);
} // no pattern on whole pixels (after Dave Hoskins, "hash without sine", MIT)
// one frame of a long exposure, or (alpha 1) its sum
float4 accPS(FO i) : SV_Target {
  float2 uv = i.uv;
  if (k0.z <= 0) return float4(clamp(a0.SampleLevel(sClamp, uv, 0).rgb, 0, 30) * k0.x, k0.y);
  float3 h = frac(noise3(i.sv.xy) + p3 * float3(0.618034, 0.754878, 0.569840));
  float z = dz.SampleLevel(sPoint, uv, 0);
  float2 v0 = a3.SampleLevel(sPoint, uv, 0).xy, vn = 0;
  float zn = 0;
  [unroll] for (int k = 0; k < 14; k++) {
    float2 e;
    sincos(k * 2.399963 + h.z * 6.2831853, e.y, e.x);
    e.y *= 0.5;
    float2 o = uv + e * (2 + 2.6 * k) / outRes, v = a3.SampleLevel(sPoint, o, 0).xy;
    float zo = dz.SampleLevel(sPoint, o, 0);
    if (zo > max(z * 1.03, zn) && length((v - v0) * outRes) > 1) {
      vn = v;
      zn = zo;
    }
  } // something nearer with another way of its own, close by
  int n = clamp((int)ceil(max(length(v0 * outRes), length(vn * outRes)) / 1.3), 1, 8);
  float3 s = 0;
  [loop] for (int j = 0; j < n; j++) {
    float t = (j + h.x) / n, zb = z;
    float2 q = uv + v0 * t;
    if (dz.SampleLevel(sPoint, q, 0) > z * 1.03 &&
        length((a3.SampleLevel(sPoint, q, 0).xy - v0) * outRes) * t > 1)
      q = uv; // that is something else in front
    [branch] if (zn > 0) {
      float2 g = uv + vn * t;
      float zt = dz.SampleLevel(sPoint, g, 0);
      if (zt > zn * 0.9 && length((a3.SampleLevel(sPoint, g, 0).xy - vn) * outRes) * t < 1.5) {
        q = g;
        zb = zt;
      }
    } // it was here at that moment
    float a = (h.z + j * 0.381966) * 6.2831853,
          r = min(k1.x * 1.5 * abs(k1.y - max(zb, 1e-5) * 10), 0.02) * sqrt(frac(h.y + j * 0.618034));
    float2 l = q + float2(cos(a) * k1.z, sin(a)) * r;
    float zl = dz.SampleLevel(sPoint, l, 0);
    if (zl < zb * 1.03 && zl > zb * 0.97) q = l;
    float3 c1 = clamp(a0.SampleLevel(sClamp, q, 0).rgb, 0, 14);
    s += c1 / max(1, max(c1.r, max(c1.g, c1.b)) * exposure / 4.5);
  } // far beyond white one bright thread would eat up all the soft edge around it
    /* several moments on the way since the part before, and places on the piece of the lens this part stands
     * for, so that fast and soft things smear evenly instead of leaving copies; the lens step stays on its own
     * surface */
  return float4(s / n * k0.x, k0.y);
}
// film look + glass panels + interface
// A camera's own picture style: straight in the middle, a deep toe, a soft shoulder that still reaches white,
// each colour channel on its own. Comes out ready for the screen
float3 agx(float3 c) {
  float l = dot(c, float3(0.2126, 0.7152, 0.0722));
  c = max(l + (c - l) * 1.26, 0);
  const float P = 1.035, m = 0.22, S0 = m + (P - m) * 0.36, K = P / (P - S0);
  float3 w0 = 1 - smoothstep(0, m, c), w2 = step(S0, c);
  c = saturate(m * pow(c / m + 1e-6, 1.32) * w0 + c * (1 - w0 - w2) +
               (P - (P - S0) * exp(-K * (c - S0) / P)) * w2);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1 / 2.4) - 0.055;
}
float rbox(float2 p, float4 r, float rad) {
  float2 c = r.xy + r.zw * 0.5, q = abs(p - c) - r.zw * 0.5 + rad;
  return length(max(q, 0)) + min(max(q.x, q.y), 0) - rad;
}
// metering, as a camera does it: half way towards the brightness this time of day should have (k1.w)
// the contrast of a camera picture. The numbers were searched so that black, white, colour and the contrast
// at every size fall where they fall in 38 racing photographs Every camera has its own small ways: colour
// cast, black level, contrast, saturation, noise. k0.w = which camera
float own(float n) {
  return frac(sin((k0.w + 1) * 12.9898 + n * 78.233) * 43758.5453);
}
float3 curve(float3 c) {
  float g = lerp(1.35, 1.16, night), b = lerp(0.011, 0.006, night);
  const float p = 0.44;
  c = saturate((c * 1.03 - b) / (1 - b));
  c = max(c - 0.060 * (1 - night) * exp(-c * c / 0.0225),
          0); /* photos have deeper blacks than a plain curve gives: 0.5 % of a picture lies below 8 of 255 */
  c = c < p ? p * pow(max(c / p, 1e-5), g)
            : 1 - (1 - p) * pow(max((1 - c) / (1 - p), 1e-5), lerp(1.16, 1.08, night));
  float w = (own(1) - 0.55) * 0.055, l = own(2) * own(2) * 0.036 * (1 - night) + lerp(0.004, 0.012, night);
  c = lerp(dot(c, float3(0.2126, 0.7152, 0.0722)), c, lerp(0.96, 1.18, own(3))) *
      float3(1 + w, 1 - 0.25 * abs(w), 1 - w * 1.2);
  return max(c, 0) * (1 - l) + l * float3(0.94, 0.98, 1.08);
}
float meter(float m) {
  return k1.w > 0 ? clamp(pow(k1.w / exp2(m), 0.80), 0.55, 2.1) : 1;
}
float3 enc(float3 c) {
  return sqrt(c / (1 + c));
}
float3 dec(float3 c) {
  c = min(c * c, 0.996);
  return c / (1 - c);
}
// How much of a point belongs to the sharp picture, and the finished picture at a point: sharp part over soft
// part bg
float share(float a, float cv) {
  return saturate(a * 2 - saturate(cv * 4)) * (1 - cv);
}
float3 whole(float4 t, float3 bg, float cv, float ex) {
  return enc(lerp(bg, t.rgb, share(t.a, cv)) * ex);
}
// The last stage of the lens. Fine detail is made crisper; a strong edge is smoothed along its own direction,
// which takes out stair-steps, and spread to the width an edge has in a photo. e = this point, n s w o = its
// neighbours
float3 edgeSoft(float2 uv, float3 e, float3 n, float3 s, float3 w, float3 o, float3 bg, float cv, float ex) {
  const float3 L = float3(0.3, 0.6, 0.1);
  float3 lo = min(e, min(min(n, s), min(w, o))), hi = max(e, max(max(n, s), max(w, o))), rg = hi - lo;
  float k = smoothstep(0.08, 0.25, max(rg.r, max(rg.g, rg.b)));
  float2 g = float2(dot(o - w, L), dot(s - n, L));
  float l = length(g), kd = k0.z > 0 ? 0 : k * smoothstep(0.3, 0.8, l / (dot(rg, L) + 1e-4));
      /* a real exposure has no stair-steps */ // none on hair lines, they have no clear direction
  [branch] if (kd > 0) {
    float2 t = float2(-g.y, g.x) / (l * outRes);
    float3 m = 0;
    [unroll] for (int i = 0; i < 4; i++) m +=
        whole(a0.SampleLevel(sClamp, uv + t * ((i & 1 ? 1 : -1) * (i < 2 ? 1.5 : 3.5)), 0), bg, cv, ex) *
        (i < 2 ? 0.27 : 0.12);
    e = lerp(e, e * 0.22 + m, kd);
  }
  return clamp(e + (e - (n + s + w + o) * 0.25) * (k0.z > 0 ? 1.9 * (1 - 0.55 * k) : 4 * (1 - k)),
               lo - rg * (k0.z > 0 ? 0.12 : 0.05), hi + rg * (k0.z > 0 ? 0.12 : 0.05));
} // a real exposure (k0.z) is sharp by itself
float4 finalPS(FO i) : SV_Target {
  float ex =
      exposure *
      lerp(meter(i.m), 1, saturate(night * 1.15)); /* after dark the camera is set for the floodlit track */
  float2 uv = i.uv, cc = uv - 0.5;
  float4 nm = a8.SampleLevel(sClamp, uv, 0), c4 = a0.SampleLevel(sPoint, uv, 0),
         cn = a0.SampleLevel(sPoint, uv, 0, int2(0, -1)), cs = a0.SampleLevel(sPoint, uv, 0, int2(0, 1)),
         cw = a0.SampleLevel(sPoint, uv, 0, int2(-1, 0)), co = a0.SampleLevel(sPoint, uv, 0, int2(1, 0));
  float cv = nm.x, kl = min(c4.a, min(min(cn.a, cs.a), min(cw.a, co.a))),
        kh = max(c4.a, max(max(cn.a, cs.a), max(cw.a, co.a)));
  float4 v0 = a3.SampleLevel(sPoint, uv, 0), sf = a6.SampleLevel(sClamp, uv, 0);
  float mq = saturate(kl * 20 - 19) * saturate(sf.a * 1.4 - 0.4);
  float3 c = 0;
  [branch] if (share(kl, cv) < 0.996 || mq > 0) c =
      sf.rgb; // the soft part. mq = share of something fast that sweeps across a sharp thing
  [branch] if (nm.z * nm.w > 0.002) {
    float2 v = 0;
    [unroll] for (int k = 0; k < 4; k++) v +=
        a3.SampleLevel(sClamp, uv + jit * float2(0.5, -0.5) + (float2(k & 1, k >> 1) * 2 - 1) / outRes, 0)
            .zw *
        0.25;
    float g = saturate(0.5 - 0.5 * v.y / max(abs(v0.w), 0.1));
    [branch] if (g > 0.02 && g < 0.98) {
      float2 t = 0;
      [unroll] for (int k = 0; k < 4; k++) {
        float2 q = uv + jit * float2(0.5, -0.5) + (float2(k & 1, k >> 1) * 2 - 1) / outRes;
        float4 m = a3.GatherAlpha(sClamp, q) < 0 ? 1 : 0;
        t += float2(dot(a3.GatherBlue(sClamp, q), m), dot(m, 1));
      }
      v.x = t.y > 0 ? t.x / t.y : 1;
    } /* on the outline of a car: the ground points alone */
    c *= shCol(lerp(1, g > 0.02 && v.x > 0 ? clamp(v.x, 0.03, 1) : 1, nm.z * (1 - saturate(cv * 3))),
               skyPart());
  } // the shadow of the cars back on the road. g = share of ground
  [branch] if (share(kh, cv) > 0.004) {
    float3 bg = c;
    float2 mv = streak(v0.xy);
    float ml = length(mv * outRes);
    bool sp = ml > 0.7 && ml < 9 && c4.a > 0.002;
    [branch] if (!sp || ml < 1.04) c =
        dec(edgeSoft(uv, whole(c4, bg, cv, ex), whole(cn, bg, cv, ex), whole(cs, bg, cv, ex),
                     whole(cw, bg, cv, ex), whole(co, bg, cv, ex), bg, cv, ex)) /
        ex;
    [branch] if (sp) {
      float2 sd = float2(-mv.y * outRes.y, mv.x * outRes.x) / (ml * outRes) * 0.4;
      float4 t = float4(c4.rgb, 1) * 0.4;
      [unroll] for (int k = 0; k < 6; k++) {
        float2 q = uv + mv * ((k + 0.5) / 6 - 0.5) + (k & 1 ? sd : -sd);
        float4 vs = a3.SampleLevel(sPoint, q, 0), u = a0.SampleLevel(sClamp, q, 0);
        t += float4(u.rgb, 1) * (max(saturate(1.25 - length((streak(vs.xy) - mv) * outRes) / (ml * 0.6 + 1)),
                                     saturate(abs(vs.w) / max(abs(v0.w), 0.1) * 10 - 10.5)) *
                                 u.a);
      }
      c = lerp(c, lerp(bg, t.rgb / t.w, share(c4.a, cv)), saturate(ml * 3 - 2.1));
    }
    c = lerp(c, bg, mq);
  } // short paths: on the full-size picture, sharp things only
  float3 b = a1.SampleLevel(sClamp, uv, 0).rgb;
  c = lerp(c, b, 0.045 * lerp(1, saturate(dot(b, 0.5) - 0.3), night));
  c *= ex;
  float vg = 1 - dot(cc * float2(0.8, 1), cc) * 0.42;
  c = c * vg + 0.0007;
  c = curve(agx(c));
  {
    float2 gp = i.sv.xy + frac(time * 7.13) * 317;
    float gl = dot(c, 0.333);
    gp = floor(gp);
    float3 gn = noise3(gp) + noise3(gp + float2(1, 0)) + noise3(gp + float2(0, 1)) + noise3(gp + 1) -
                2; /* neighbours share a part of the noise, as on a sensor */
    c += (gn.x * 0.0098 +
          float3(gn.y, -0.5 * (gn.y + gn.z), gn.z) * 0.0010) /* cameras take the colour out of their noise */
         * lerp(0.55, 1.75, own(4)) * (0.25 + 1.9 * sqrt(saturate(gl)) * (1 - 0.8 * gl));
  }
  c *= k1.y;
  float2 p = i.sv.xy;
  [loop] for (int k = 0; k < (int)k0.x; k++) {
    float d = rbox(p, panel[k], panelC[k].w);
    if (d < 24) {
      float sh = saturate(1 - max(d, 0) / 24);
      if (d > 0) c *= 1 - 0.28 * sh * sh * k1.x;
      float m = saturate(0.5 - d);
      if (m > 0) {
        float3 g = a4.SampleLevel(sClamp, uv, 0).rgb * ex;
        g = agx(g);
        float3 pc = lerp(g * 0.55, panelC[k].rgb, 0.62);
        float edge = saturate(1.5 - abs(d + 0.75));
        pc += edge * 0.10;
        c = lerp(c, pc, m * k1.x);
      }
    }
  }
  float4 h = a5.SampleLevel(sPoint, uv, 0);
  c = c * (1 - h.a * k1.x) + h.rgb * k1.x;
  return float4(c, 1);
}
