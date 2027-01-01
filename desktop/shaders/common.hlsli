#pragma pack_matrix(row_major)
cbuffer Frame : register(b0) {
  float4x4 VP, VPn, prevVP, invVP, SM, SK, ST; // jittered, steady, last frame, inverse of steady; shadow
                                               // maps: whole track, key light on cars, cars from above
  float3 cam;
  float time;
  float3 sunDir;
  float wet;
  float3 sunCol;
  float night;
  float2 res, outRes;
  float2 jit, pjit;
  float refl, exposure, fog, rain;
  float2 gridO;
  float gridC;
  int gridW;
  int gridH;
  float lampOn, dt, snow;
  float3 skyTop;
  float p0;
  float3 skyHor;
  float p1;
  float3 skySun;
  float p2;
  float3 focus;
  float p3;
  float4 sh[9];
  float3 gndL;
  float cloud;
  float3 skA;
  float skK;
  float3 skB;
  float envK;
  float3 skO;
  float skyRot;
  float4x4 SC; // shadow map of the cars near the one in shot
};
Texture2D skyA : register(t22), skyB : register(t23), skyO : register(t24);
struct Lamp {
  float3 pos;
  float range;
  float3 dir;
  float co;
  float3 col;
  float ci;
};
StructuredBuffer<Lamp> lamps : register(t20);
StructuredBuffer<uint> cells : register(t21);
Texture2D noiseT : register(t10);
Texture2D<float>
    smStatic : register(t11), smKey : register(t12), smTop : register(t13), smCar : register(t16);
TextureCube envT : register(t14);
Texture2D reflT : register(t15);
SamplerState sWrap : register(s0), sClamp : register(s1), sPoint : register(s3);
SamplerComparisonState sCmp : register(s2);
static const float PI = 3.14159265;
float hash(float2 p) {
  p = frac(p * float2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return frac(p.x * p.y);
}
float hash1(float n) {
  return frac(sin(n) * 43758.5453);
}
float ign(float2 p) {
  return frac(52.9829189 * frac(dot(p, float2(0.06711056, 0.00583715))));
}
float ignT(float2 p, float c) {
  return frac(ign(p) + p3 * c);
} // the same from picture to picture, in even steps: a mean over many of them leaves no pattern
// the sky is a photograph: upper half of a panorama, two looks blended, heavy cloud on top when it rains
float3 skyAt(float3 d, float m) {
  float u = (atan2(d.z, d.x) - skyRot) / (2 * PI), e = exp2(m) / 1024 * 0.5;
  float2 uv = float2(u, clamp(1 - asin(saturate(d.y)) / (PI * 0.5), e, 1 - e));
  float3 c = skyA.SampleLevel(sWrap, uv, m).rgb * skA;
  if (skK > 0) c = lerp(c, skyB.SampleLevel(sWrap, uv, m).rgb * skB, skK);
  if (cloud > 0) c = lerp(c, skyO.SampleLevel(sWrap, uv + float2(time * 0.0002, 0), m).rgb * skO, cloud);
  return lerp(dot(c, float3(0.2126, 0.7152, 0.0722)), c, 0.68);
}
float3 irr(float3 n) {
  float cr = cos(skyRot), sr = sin(skyRot);
  n = float3(cr * n.x + sr * n.z, n.y, cr * n.z - sr * n.x);
  float3 e = max(sh[0].rgb + sh[1].rgb * n.y + sh[2].rgb * n.z + sh[3].rgb * n.x + sh[4].rgb * n.x * n.y +
                     sh[5].rgb * n.y * n.z + sh[6].rgb * (3 * n.z * n.z - 1) + sh[7].rgb * n.x * n.z +
                     sh[8].rgb * (n.x * n.x - n.y * n.y),
                 0) +
             gndL * PI * (0.5 - 0.5 * n.y);
  return lerp(dot(e, float3(0.2126, 0.7152, 0.0722)), e, 0.24);
}
float3 sky(float3 d, bool full) {
  float3 c = skyAt(d, full ? 0 : 2) * (1 + 0.45 * (1 - night) * (1 - 0.6 * cloud));
  if (!full) {
    float l = dot(c, 0.333), cap = dot(skyTop + skyHor, 0.333) * 7;
    c *= min(1, cap / max(l, 1e-5));
  }
  float az = atan2(d.z, d.x), ridge = 0.010 +
                                      0.020 * noiseT.SampleLevel(sWrap, float2(az * 0.63661977, 0.13), 0).r +
                                      0.007 * noiseT.SampleLevel(sWrap, float2(az * 2.2281692, 0.57), 0).g +
                                      0.0016 * noiseT.SampleLevel(sWrap, float2(az * 19.098593, 0.31), 0)
                                                   .b; // far hills, washed out by the air
  float3 hz = skyAt(normalize(float3(d.x, 0.05, d.z)), 5);
  float n = noiseT.SampleLevel(sWrap, float2(az * 7.957747, d.y * 6), 0).g;
  float3 hill = lerp(float3(0.035, 0.05, 0.022) * (0.6 + 0.8 * n) * (sh[0].rgb + sunCol * 0.25), hz,
                     0.62 + 0.2 * saturate(1 - d.y / ridge));
  float hw = 0.0007;
  c = lerp(c, hill, smoothstep(ridge + hw, ridge - hw, d.y));
  if (full && lampOn > 0.3) {
    float2 g = float2(az * 260, d.y * 420), id = floor(g);
    float on = step(0.93, hash(id + 1.7)) * step(d.y, ridge * 0.55) * step(0.0, d.y);
    c += on * smoothstep(0.35, 0.05, length(frac(g) - 0.5)) * float3(1, 0.72, 0.4) * lampOn * 0.8;
  }
  return c;
}
static float sunK = 1; // extra shade a surface works out for itself (window recesses, slabs)
static float eFull =
    0; // 1 while drawing cars: their reflection picture holds the whole surroundings, ground included
static float coatA = 0.012; // width of the glint in clear coat, wider when the sun is behind cloud
static float3 floodG = 0;   // light the floodlights lay on the ground under this point; set by lampSum
static float coatW = 0;    // car paint: how far the mirror direction turns from one pixel to the next; 0 = no
                           // mirror image of the lamps
static float bnc = 0;      // share of the road's brightness that a car surface sends on to the camera
static float coatF = 0.04; // what clear coat mirrors when looked at straight on
static float coatL = 0.03; // blur of its mirror picture (satin paint)
static float coatS = 0;    // share of the even sky light taken out of the mirror picture, so that it shows
                           // shapes and does not bleach the paint
static float envSat = 1;   // how much colour the mirror picture in clear coat keeps
static float
    f0K = 1,
    f90K = 1; // strength of the shine at grazing angles, lowered by rubber, cloth and paint under clear coat
float3 envS(float3 r, float rough) {
  return envT.SampleLevel(sClamp, r, rough * (6 + eFull))
      .rgb; /* the cars' picture is twice as fine, one level more for the same blur */
}
float shStatic(float3 p) {
  float4 q = mul(float4(p, 1), SM);
  if (any(abs(q.xy) > 0.999)) return 1;
  float2 uv = q.xy * float2(0.5, -0.5) + 0.5;
  float w, h;
  smStatic.GetDimensions(w, h);
  float s = 0;
  [unroll] for (int y = -1; y <= 1; y++)[unroll] for (int x = -1; x <= 1; x++) s +=
      smStatic.SampleCmpLevelZero(sCmp, uv + float2(x, y) * 1.1 / w, q.z - 0.0009);
  return s / 9;
}
static float shN =
    1; // less than 1: the pattern turns less and every place gets the full number of samples. For bright
       // smooth paint, where the shade of leaves would else fall apart into black grains
static float shA = 0; // angle that turns the pattern of samples, a new one for every pixel and picture
float shKey(float3 p) {
  float4 q = mul(float4(p, 1), SK);
  if (any(abs(q.xy) > 0.99)) return 1;
  float kr = 1 / length(float3(SK._11, SK._21, SK._31)), bias = (0.012 + kr * 0.0009) / 180;
  float2 uv = q.xy * float2(0.5, -0.5) + 0.5;
  float z = min(q.z, 0.9999) - bias, zb = 0, nb = 0, s = 0,
        m1 = 0.5 / kr; /* ground beyond the far end of the map is not in the shade for that */
  float2 o;
  sincos(shA, o.y, o.x);
  const float2x2 G = float2x2(-0.7373688, 0.6754903, -0.6754903, -0.7373688);
  [unroll] for (int i = 0; i < 4; i++) {
    float4 g = smKey.GatherRed(sClamp, uv + o * (0.42 * m1 * sqrt((i + 0.5) / 4)));
    float4 b = step(g, z);
    zb += dot(g, b);
    nb += dot(b, 1);
    o = mul(o, G);
  }
  if (nb < 0.5 && shN > 0.9) return 1;
  if (nb > 15.5 && shN > 0.9) return 0; // nothing or everything is in the way
  float w = clamp((z - zb / max(nb, 1)) * 180 * 0.0052, 1.2 * kr / 1536, 0.45) * m1;
  [unroll] for (int j = 0; j < 9; j++) {
    s += smKey.SampleCmpLevelZero(sCmp, uv + o * (w * sqrt((j + 0.5) / 9)), z);
    o = mul(o, G);
  }
  return s / 9;
} // the sun is half a degree wide: the farther away the thing that throws the shadow, the softer its edge
// the sharp map around the car in shot holds cars and scenery; further out only the coarse map of the whole
// circuit
float shCar(float3 p, float3 n) {
  float4 q = mul(float4(p, 1), SC);
  if (any(abs(q.xy) > 0.985)) return 1;
  float kr = 1 / length(float3(SC._11, SC._21, SC._31)), tx = kr / 1536;
  q = mul(float4(p + n * (0.004 + tx * 0.9), 1), SC);
  float2 uv = q.xy * float2(0.5, -0.5) + 0.5;
  float s = 0, g = max(1.0 / 3072, 0.0035 / (2 * kr));
  [unroll] for (int y = -1; y <= 1; y++)[unroll] for (int x = -1; x <= 1; x++) s +=
      smCar.SampleCmpLevelZero(sCmp, uv + float2(x, y) * g, min(q.z, 0.9999) - (0.005 + tx) / 80);
  return s / 9;
}
static float sunOpen = 1;
static float carLeft = 1;
static float3 carLoss =
    0; // sun without the shadows of nearby cars; share of the light those cars leave on level ground, free of
       // the grain of the surface; the light they take away here, exactly
float shSun(float3 p, float3 n) {
  float4 q = mul(float4(p, 1), SK);
  float e = max(abs(q.x), abs(q.y)), k = 1, s = 1;
  if (e < 0.97) k = shKey(p + n * 0.02);
  if (e > 0.82) s = lerp(1, shStatic(p + n * 0.15), smoothstep(0.82, 0.95, e));
  sunOpen = min(k, s);
  [branch] if (dot(n, sunDir) <=
               0) return sunOpen; /* turned away from the sun: no direct light, so no need to ask */
  return sunOpen * shCar(p, n);
}
static const float2 PD[12] = {float2(-.326, -.406), float2(-.840, -.074), float2(-.696, .457),
                              float2(-.203, .621),  float2(.962, -.195),  float2(.473, -.480),
                              float2(.519, .767),   float2(.185, -.893),  float2(.507, .064),
                              float2(.896, .412),   float2(-.322, -.933), float2(-.792, -.598)};
float shTop(float3 p, float2 px) {
  float4 q = mul(float4(p, 1), ST);
  if (any(abs(q.xy) > 0.98)) return 1;
  float2 uv = q.xy * float2(0.5, -0.5) + 0.5;
  float a = ignT(px, 0.381966) * 6.283, s = 0;
  float2x2 R = float2x2(cos(a), sin(a), -sin(a), cos(a));
  [unroll] for (int i = 0; i < 12; i++) s +=
      smTop.SampleCmpLevelZero(sCmp, uv + mul(PD[i], R) * 0.0042, q.z - 0.002);
  return s / 12;
}
float D(float nh, float a) {
  float a2 = a * a, d = nh * nh * (a2 - 1) + 1;
  return a2 / (PI * d * d + 1e-6);
}
float Vg(float nl, float nv, float a) {
  return 0.5 / max(lerp(2 * nl * nv, nl + nv, a), 1e-4);
}
struct Surf {
  float3 p, n, alb;
  float metal, rough, coat, ao;
  float3 emi;
};
float3 shade1(Surf s, float3 V, float3 L, float3 F0) {
  float nl = saturate(dot(s.n, L));
  if (nl <= 0) return 0;
  float3 H = normalize(V + L);
  float nv = max(abs(dot(s.n, V)), 0.03), nh = saturate(dot(s.n, H)), vh = saturate(dot(V, H)),
        a = max(s.rough * s.rough, 0.006), fc = pow(1 - vh, 5);
  float3 F = F0 + (1 - F0) * fc * f90K;
  float3 r = s.alb * (1 - s.metal) / PI * (1 - F) + min(D(nh, a) * Vg(nl, nv, a), 60) * F;
  if (s.coat > 0) {
    float ca = coatA;
    r = r * (1 - 0.04 * s.coat) + min(D(nh, ca) * Vg(nl, nv, ca), 90) * (0.04 + 0.96 * fc) * s.coat;
  }
  return r * nl;
}
// floodlight of the circuit (co = -2): its mirrors spread the light evenly over a stretch of track and cut it
// off at the fences. dir = level, across the track; ci = half the stretch, metres; col = light on the ground.
// d = way to the lamp, r its length. Returns the light on a surface turned to the lamp, g the light on the
// ground below, both as a share of col
float flood(Lamp l, float3 d, float r, out float g) {
  float t = l.pos.y / max(d.y, 0.5), X = -dot(d.xz, l.dir.xz) * t,
        Z = dot(d.xz, float2(-l.dir.z, l.dir.x)) * t, c = cos(min(abs(Z) / l.ci, 1) * PI * 0.5);
  g = smoothstep(-2.5, 2, X) * smoothstep(53, 36, X) * c * c;
  return g * min(t * t, 1.5) * min(r / max(d.y, 0.5), 3.5);
}
// its row of lamps mirrored in clear coat: a thin streak, never thinner than the picture can show
float lampMirror(Lamp l, float3 d, float3 R) {
  float3 a = float3(-l.dir.z, 0, l.dir.x), nn = normalize(l.dir - float3(0, 1, 0)), b = cross(a, nn);
  float c = dot(R, nn);
  if (c > -0.05) return 0;
  float k = dot(d, nn) / c;
  float3 q = R * k - d;
  float2 o = float2(dot(q, a), dot(q, b));
  float en = saturate(abs(o.x) / 18);
  o = max(abs(o) - float2(18, 0.35), 0);
  float w = max(0.010, coatW * 0.6), x = length(o) / max(k, 1) / w;
  x = 1 / (1 + x * x);
  return x * x * x * min(1, pow(0.2 / w, 1.5)) * lerp(1, 0.18, en);
}
float3 lampSum(Surf s, float3 V, float3 F0, bool specOnly) {
  floodG = 0;
  float mir = 0;
  bool matt = night > 0.5 && coatW == 0 && s.n.y < 0.5 && s.rough > 0.5 && s.metal < 0.3 &&
              s.coat < 0.1; /* walls after dark: no highlights, half the cost */
  float3 R = reflect(-V, s.n);
  if (lampOn <= 0) return 0;
  int2 g = int2((s.p.xz - gridO) / gridC);
  if (any(g < 0) || g.x >= gridW || g.y >= gridH) return 0;
  float3 c = 0;
  uint b = (g.y * gridW + g.x) * 8;
  [loop] for (uint i = 0; i < 8; i++) {
    uint k = cells[b + i];
    if (k == 0xffffffff) break;
    Lamp l = lamps[k];
    float3 d = l.pos - s.p;
    float r2 = dot(d, d), r = sqrt(r2);
    if (r > abs(l.range)) continue;
    [branch] if (l.co < -1.5) {
      float g, e = flood(l, d, r, g);
      e *= saturate(g * 25 - 1);
      [branch] if (g > 0.04) {
        floodG += l.col * g * lampOn;
        Surf q = s;
        q.coat = 0;
        q.rough = lerp(q.rough, max(q.rough, 0.6), saturate(s.coat));
        float fk = f90K;
        f90K *= lerp(1, 0.2, saturate(s.rough * 2 - 0.8));
        float hk = coatW > 0 ? lerp(0.35, 1, saturate((0.75 - s.rough) * 5 + s.metal))
                             : lerp(1, 0.12,
                                    saturate((wet > 0.1 ? 3.1 : 2.4) - s.rough * 4) * s.n.y *
                                        s.n.y); /* rubber stays dark, wet road does not burn out */
        float3 ld = s.alb * (1 - s.metal) * (0.306 * saturate(dot(s.n, d)) / r);
        [branch] if (!matt) ld = lerp(ld, shade1(q, V, d / r, F0), hk);
        c += ld * l.col * e;
        f90K = fk;
        if (coatW > 0 && s.coat > 0) mir += lampMirror(l, d, R) * smoothstep(0, 0.12, g);
      }
      continue;
    }
    d /= r;
    float w = saturate(1 - pow(r / abs(l.range), 4)) *
              (l.range < 0 ? night : lerp(1, l.range > 30 ? 0.12 : 0.13, night));
    float sp = smoothstep(l.co, l.ci, dot(-d, l.dir));
    if (sp <= 0) continue;
    w *= w * sp / (r2 + 4);
    [branch] if (l.col.g * w <= 0.012 * night) continue;
    [branch] if (matt) c += s.alb * (0.306 * saturate(dot(s.n, d))) * l.col * w;
    else c += shade1(s, V, d, F0) * l.col * w;
  }
  if (mir > 0) c += min(mir * 100 * (0.04 + 0.96 * pow(1 - saturate(dot(s.n, V)), 5)) * s.coat, 9) * s.ao;
  return c * lampOn;
}
float3 lit(Surf s, float2 px, bool cheap) {
  shA = ignT(px, 0.381966) * 6.283 * shN;
  float3 V = normalize(cam - s.p);
  float3 F0 = lerp(0.04 * f0K, s.alb, s.metal);
  float nv = saturate(dot(s.n, V));
  float sh = cheap ? 1 : shSun(s.p, s.n);
  float top = cheap ? 1 : lerp(shTop(s.p + s.n * 0.03, px), 1, saturate(-s.n.y));
  float3 sp = shade1(s, V, sunDir, F0) * sunCol * sunK, lp = lampSum(s, V, F0, false), c = sp * sh;
  c += lp * lerp(0.35, 1, top);
  if (!cheap) {
    Surf g = s;
    g.n = float3(0, 1, 0);
    g.alb = 0.11;
    g.metal = 0;
    g.rough = 0.8;
    g.coat = 0;
    float3 sf = shade1(g, V, sunDir, 0.04) * sunCol * sunK;
    float3 am = (irr(g.n) / PI + float3(0.02, 0.02, 0.022) * lampOn) * 0.12 + max(lp, 0) * 0.5;
    float full = dot(sf * sunOpen + am, 0.333), left = dot(sf * sh + am * lerp(0.45, 1, top), 0.333);
    carLeft = full > 1e-4 ? clamp(left / full, 0.03, 1) : 1;
  }
  float3 R = reflect(-V, s.n);
  float hz = max(saturate(1 + R.y * 3.5), eFull);
  float3 gnd = gndL + lerp(float3(0.035, 0.035, 0.038) * lampOn, floodG * 0.035, night);
  float3 Fr = F0 + (max(1 - s.rough, F0) - F0) * pow(1 - nv, 5) * f90K;
  float3 ambD = (irr(s.n) / PI + lerp(float3(0.02, 0.02, 0.022) * lampOn,
                                      0.002 + floodG * (0.004 + 0.022 * (1 - s.n.y)), night)) *
                s.ao,
         eS = envS(R, s.rough),
         ambS = lerp(gnd,
                     lerp(eS, dot(eS, float3(0.2126, 0.7152, 0.0722)),
                          0.62 * saturate(s.rough * 2.2 - 0.9) * (1 - night)),
                     hz) *
                Fr * s.ao;
  ambD *= s.alb * (1 - s.metal);
  c += ambD * lerp(0.45, 1, top) + ambS * lerp(0.55, 1, top);
  if (!cheap) carLoss = sp * (sunOpen - sh) + (lp * 0.65 + ambD * 0.55 + ambS * 0.45) * (1 - top);
  if (s.coat > 0) {
    float3 ec = lerp(gnd, envS(R, coatL), hz);
    if (coatS > 0) ec = max(ec - lerp(gnd, envS(R, 0.6), hz) * coatS * nv, ec * 0.15);
    ec = lerp(dot(ec, float3(0.2126, 0.7152, 0.0722)), ec, envSat);
    c += ec * (coatF + (1 - coatF) * pow(1 - nv, 5)) * s.coat * s.ao * lerp(0.6, 1, top);
  }
  if (!cheap)
    c += bnc * ((sunCol * (sunK * saturate(sunDir.y) * sunOpen) + irr(float3(0, 1, 0))) * (0.11 / PI) +
                0.03 * lampOn);
  return c + s.emi;
}
struct POut {
  float3 col : SV_Target0;
  float4 vel : SV_Target1;
}; // z: share of the light that nearby cars leave on the ground, w: distance, below zero on the ground
float4 velOf(float4 c, float4 p) {
  return float4((c.xy / c.w - p.xy / p.w) * float2(0.5, -0.5), 1, c.w);
}
