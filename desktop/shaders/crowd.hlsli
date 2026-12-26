// Spectators (material 6). Every pixel of a row strip looks up the few seats around it, picks one of 96
// rendered people for each by hash, from the side that fits the view, dyes the clothes, lays them over each
// other front to back and puts the plastic seat behind. t41 colour (premultiplied, sRGB) + cover; t42 facing
// xy, open sky, dye amount / 2.5 (premultiplied). Slices: person * 3 + view (0 front, 40, 78 degrees); 0-51
// dry seated, 52-63 dry standing, 64-77 poncho, 78-86 hooded, 87-92 umbrella, 93-95 cap; 288-290 the seat.
// Neighbours come in groups of 3 to 12 that share a team colour on shirts and caps; whole groups can be
// missing or on their feet.
Texture2DArray crC : register(t41), crN : register(t42);
static const float SEATP = 0.5; // metres from seat to seat
static const float3 TOPS[64] = {
    float3(0.0078, 0.0119, 0.0356), float3(0.0055, 0.009, 0.0254),  float3(0.0135, 0.021, 0.0619),
    float3(0.009, 0.0152, 0.0511),  float3(0.017, 0.0278, 0.0869),  float3(0.0046, 0.0078, 0.021),
    float3(0.0104, 0.017, 0.0415),  float3(0.0066, 0.0104, 0.0329), float3(0.021, 0.0329, 0.1011),
    float3(0.0119, 0.017, 0.0478),  float3(0.0078, 0.0135, 0.0385), float3(0.0046, 0.0046, 0.0055),
    float3(0.0078, 0.0078, 0.009),  float3(0.0029, 0.0029, 0.0037), float3(0.0119, 0.0119, 0.0135),
    float3(0.017, 0.017, 0.0189),   float3(0.0055, 0.006, 0.0078),  float3(0.009, 0.009, 0.0104),
    float3(0.0254, 0.0254, 0.0278), float3(0.0037, 0.0037, 0.0046), float3(0.0135, 0.0143, 0.017),
    float3(0.0066, 0.0066, 0.0078), float3(0.021, 0.021, 0.0254),   float3(0.0104, 0.0104, 0.0119),
    float3(0.1062, 0.1113, 0.122),  float3(0.1905, 0.1975, 0.2047), float3(0.3112, 0.3112, 0.3112),
    float3(0.0738, 0.0781, 0.0869), float3(0.1511, 0.1573, 0.1768), float3(0.2428, 0.2508, 0.2674),
    float3(0.3514, 0.3514, 0.3422), float3(0.0478, 0.0511, 0.0582), float3(0.122, 0.1275, 0.1275),
    float3(0.2758, 0.2758, 0.2932), float3(0.598, 0.598, 0.575),    float3(0.5304, 0.5304, 0.5089),
    float3(0.6335, 0.6335, 0.6335), float3(0.4877, 0.4774, 0.4372), float3(0.5637, 0.575, 0.598),
    float3(0.4471, 0.4471, 0.4372), float3(0.6579, 0.6456, 0.598),  float3(0.5089, 0.5304, 0.5637),
    float3(0.4083, 0.3989, 0.3714), float3(0.3991, 0.3244, 0.2137), float3(0.3112, 0.2428, 0.1511),
    float3(0.1166, 0.1166, 0.0619), float3(0.1905, 0.1636, 0.0963), float3(0.4932, 0.4191, 0.307),
    float3(0.0869, 0.0963, 0.0511), float3(0.1835, 0.2932, 0.4762), float3(0.1062, 0.1835, 0.3489),
    float3(0.2739, 0.37, 0.5157),   float3(0.0582, 0.1166, 0.259),  float3(0.139, 0.2271, 0.3787),
    float3(0.1062, 0.0135, 0.0189), float3(0.0869, 0.0446, 0.0254), float3(0.1573, 0.0738, 0.0385),
    float3(0.3993, 0.0119, 0.0135), float3(0.0119, 0.0150, 0.0260), float3(0.2758, 0.0078, 0.0104),
    float3(0.6253, 0.139, 0.017),   float3(0.017, 0.0915, 0.0619),  float3(0.0446, 0.1332, 0.0658),
    float3(0.5984, 0.4089, 0.0512)};
static const float3 RAINC[32] = {
    float3(0.5860, 0.6253, 0.6661), float3(0.5114, 0.5605, 0.6121), float3(0.6800, 0.7083, 0.7227),
    float3(0.4423, 0.4995, 0.5605), float3(0.6253, 0.6524, 0.6388), float3(0.2674, 0.4098, 0.6121),
    float3(0.1905, 0.3204, 0.5234), float3(0.0090, 0.0170, 0.0582), float3(0.0066, 0.0104, 0.0329),
    float3(0.0066, 0.0066, 0.0078), float3(0.0119, 0.0119, 0.0152), float3(0.6524, 0.4535, 0.0415),
    float3(0.3587, 0.0152, 0.0170), float3(0.0329, 0.1011, 0.0478), float3(0.0210, 0.0415, 0.0254),
    float3(0.1905, 0.2047, 0.2195), float3(0.0055, 0.0055, 0.0066), float3(0.0037, 0.0037, 0.0046),
    float3(0.0078, 0.0078, 0.0090), float3(0.0104, 0.0104, 0.0119), float3(0.0046, 0.0046, 0.0066),
    float3(0.0066, 0.0066, 0.0078), float3(0.0135, 0.0135, 0.0170), float3(0.0078, 0.0135, 0.0478),
    float3(0.0119, 0.0210, 0.0781), float3(0.0055, 0.0090, 0.0303), float3(0.1905, 0.1975, 0.2120),
    float3(0.3112, 0.0119, 0.0152), float3(0.0119, 0.0582, 0.0356), float3(0.6524, 0.6524, 0.6388),
    float3(0.0582, 0.1573, 0.3587), float3(0.0963, 0.0119, 0.0210)};
uint3 pcg(uint3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}
static const float3 TEAM[16] = {
    float3(0.34, 0.012, 0.014),     float3(0.21, 0.008, 0.011),  float3(0.42, 0.105, 0.017),
    float3(0.010, 0.017, 0.060),    float3(0.013, 0.025, 0.085), float3(0.009, 0.014, 0.045),
    float3(0.016, 0.033, 0.120),    float3(0.011, 0.055, 0.040), float3(0.130, 0.240, 0.400),
    float3(0.420, 0.290, 0.035),    float3(0.490, 0.490, 0.475), float3(0.410, 0.415, 0.430),
    float3(0.0065, 0.0065, 0.0080), float3(0.010, 0.010, 0.012), float3(0.030, 0.030, 0.034),
    float3(0.320, 0.265, 0.180)};
static const float3 CAPS[8] = {float3(0.0065, 0.0065, 0.0075), float3(0.0080, 0.0080, 0.0090),
                               float3(0.010, 0.015, 0.045),    float3(0.58, 0.57, 0.54),
                               float3(0.52, 0.52, 0.51),       float3(0.40, 0.33, 0.22),
                               float3(0.15, 0.15, 0.16),       float3(0.34, 0.012, 0.014)};
static const uint WORD[64] = {
    14699, 31599, 0,     14699, 31599, 0,     14699, 31599, 31140, 18727, 11245, 29842, 0,
    31599, 23407, 29842, 0,     11245, 18727, 18727, 31143, 29351, 0,     0,     0,     23402,
    11245, 24557, 31599, 14478, 0,     0,     27565, 11245, 14627, 31143, 0,     27502, 11245,
    23186, 27556, 23407, 14478, 23533, 27556, 23407, 14478, 23533, 0,     31140, 11245, 14478,
    29842, 31143, 27565, 0,     23533, 29847, 0,     0,     24557, 23407, 24557, 0}; // 3 x 5 dots a letter,
                                                                                     // for the banners
static const float CAPH[64] = {
    9,    9,    9, 1.1,  1.06, 1.13, 9, 9,    9,    1.12, 1.11, 9,    9, 9,   9,    9,    9,
    9,    1.15, 9, 9,    9,    9,    9, 1.08, 9,    9,    9,    1.06, 9, 1.1, 9,    1.01, 9,
    1.07, 9,    9, 1.02, 0.97, 1.06, 9, 1.15, 9,    9,    9,    9,    9, 9,   1.18, 9,    1.09,
    9,    9,    9, 0.01, 1.64, 9,    9, 9,    1.52, 9,    9,    1.64, 9}; // metres above the step from which
                                                                          // a person's dye is the cap, 9: cap
                                                                          // not dyeable
struct Seat {
  uint3 r, g;
  bool taken;
}; // r: this seat's own dice, g: those of its group
float2 rowWave(int row, uint seed) {
  return float2(seed * 1.7 + 1.3 * sin(row * 0.8 + seed), row * 0.55 + seed * 2.3);
} // slow waves of full and empty places, the part that is the same along a row
Seat seatAt(int k, int row, uint seed, bool edge, float2 rw) {
  Seat s;
  s.g = 0;
  s.taken = false;
  s.r = pcg(uint3(k + 1048576, row + 7, seed + 11));
  float f = edge ? 1
                 : smoothstep(-0.95, 0.45,
                              sin(k * 0.19 + rw.x) * cos(rw.y + k * 0.045) +
                                  0.7 * sin(k * 0.071 - row * 0.27 + seed * 0.9));
  [branch] if ((s.r.x & 0xffff) < lerp(0.66, 0.985, f) * (1 - 0.16 * rain) * 65535) {
    int R = row >> 1;
    uint B = k + 1048576 + R * 11;
    uint3 q = pcg(uint3(B >> 5, R + 3, seed + 97));
    s.g = pcg(uint3((B >> 5) * 16 + (B & 31) / (3 + q.x % 10), R + 5, seed + 41));
    if ((row & 1) && (s.g.z & 3) == 0) s.g = s.g.yzx; // some groups fill one row only
    s.taken = (s.g.x & 255) < lerp(0.84, 1.01, f) * 256;
  }
  return s;
}
float3 crowdLamps(float3 p, float3 n) {
  int2 g = int2((p.xz - gridO) / gridC);
  if (any(g < 0) || g.x >= gridW || g.y >= gridH) return 0;
  float3 c = 0;
  uint b = (g.y * gridW + g.x) * 8; // lampSum of common.hlsli for dry cloth: no highlights
  [loop] for (uint i = 0; i < 8; i++) {
    uint k = cells[b + i];
    if (k == 0xffffffff) break;
    Lamp l = lamps[k];
    float3 d = l.pos - p;
    float r2 = dot(d, d), r = sqrt(r2), nl = dot(n, d) / r;
    if (r > l.range || nl <= 0) continue;
    float w = saturate(1 - pow(r / l.range, 4));
    c += l.col * ((l.co < -1.5 ? 0 : lerp(1, 0.13, night)) * nl * w * w *
                  smoothstep(l.co, l.ci, dot(-d, l.dir) / r) / (r2 + 4));
  }
  return c * lampOn * 0.96 / PI;
}
// i.uv.x metres along the row; i.m.y flags: 1 = strip 1.95 m tall with i.uv.y in metres above the step and
// the row number in i.m.z (else i.uv.y = row * 0.9 + height, 0.9 m of picture), 2 = draw seats, coloured
// i.c.rgb, 4 = stairs every 14 m, the rest (y >> 3) = number of seats in this run, which then starts at a
// multiple of 64 m and has no stairs: there 4 = front row, hang banners on the rail; i.m.w seed; i.c.a open
// sky under the roof
bool crowd(WO i, bool cheap, out float3 col) {
  bool tall = i.m.y & 1;
  float x = i.uv.x, h = tall ? i.uv.y : frac(i.uv.y / 0.9) * 0.9 + 0.44;
  int row = tall ? i.m.z : (int)floor(i.uv.y / 0.9);
  uint seed = i.m.w;
  col = 0;
  bool fl = false;
  int cnt = i.m.y >> 3;
  float3 up = float3(0, 1, 0), nh = normalize(float3(i.n.x, 0, i.n.z)), T = cross(up, nh);
  float4 g = float4(ddx(x), ddy(x), ddx(i.uv.y), ddy(i.uv.y));
  if (dot(ddx(i.p), T) * g.x + dot(ddy(i.p), T) * g.y < 0) {
    x = -x;
    g.xy = -g.xy;
    fl = true;
  }
  float3 V = cam - i.p;
  float dist = length(V);
  V /= dist;
  float2 vh = normalize(float2(dot(V, T), dot(V, nh)));
  float sn = vh.x, cs = max(abs(vh.y), 0.3), ang = asin(clamp(sn, -1, 1));
  g.xy *= cs;
  g *= 0.8;
  float lod =
      7 + 0.5 * log2(max(dot(g.xz, g.xz), dot(g.yw, g.yw)) +
                     1e-12); // the same for every person here; SampleGrad would cost four times as much
  float side = sn >= 0 ? 1 : -1, wn = lerp(0.40, 0.56, saturate(abs(sn) * 1.6)) / cs,
        wf = lerp(0.40, 0.32, saturate(abs(sn) * 1.6)) / cs; // knees reach away from the camera side
  float3 acc = 0;
  float4 nd = 0;
  float A = 0;
  float open = tall ? smoothstep(0.45, 0.85, i.c.a) : 1,
        raining = saturate(rain * 1.3) * lerp(0.45, 0.92, open),
        flash = 0; // few rain clothes and no umbrellas under a roof
  float2 pw = float2(abs(g.x) + abs(g.y), abs(g.z) + abs(g.w)) + 1e-5;
  [branch] if (cnt >= 7 && (i.m.y & 4)) {
    float xr = fl ? -x : x, run = floor((xr + 1) / 64), xl = xr - run * 64;
    if (fl) xl = cnt * 0.5 - xl;
    uint3 bq = pcg(uint3((int)run + 4096, 5, seed + 201));
    float2 q = float2(xl - 0.2 - (bq.y & 255) / 255.0 * (cnt * 0.5 - 3.1), h - 0.10);
    q.y += 0.035 * (1 - pow(q.x / 1.36 - 1, 2));
    if ((bq.x & 3) < 2) {
      float a = saturate(min(q.x, 2.72 - q.x) / pw.x + 0.5) * saturate(min(q.y, 0.68 - q.y) / pw.y + 0.5);
      if (a > 0.01) {
        int2 e = int2(floor(float2((q.x - 0.10) / 0.08, (0.59 - q.y) / 0.1)));
        float ink =
            all(e >= 0) && e.x < 32 && e.y < 5
                ? lerp(0.30,
                       (e.x & 3) < 3 ? (WORD[(bq.z & 7) * 8 + (e.x >> 2)] >> (14 - e.y * 3 - (e.x & 3))) & 1
                                     : 0,
                       saturate(1.5 - pw.x / 0.07))
                : 0;
        float3 tc = TEAM[(bq.x >> 8) & 15], wc = 0.55;
        bool inv = (bq.x >> 5) & 1;
        if (dot(tc, 1) > 0.7) tc = 0.012;
        float fold = sin(q.x * 5 + bq.y % 7) + sin(q.x * 11.3);
        acc = lerp(inv ? tc : wc, inv ? wc : tc, ink) * a;
        nd = float4(-vh.x + 0.07 * fold, 0, 0.92, 0) * a;
        A = a;
      }
    }
  }
  int k0 = (int)floor((x * side + wn) / SEATP - 0.5), n = min(8, (int)ceil((wn + wf) / SEATP));
  float2 rw = rowWave(row, seed);
  [loop] for (int j = 0; j < n; j++) {
    int s = k0 - j, k = side > 0 ? s : -1 - s, K = fl ? -1 - k : k;
    if (cnt && ((uint)(K + 128000) & 127) >= (uint)cnt) continue;
    if ((i.m.y & 4) && ((uint)(K + 28000) % 28) < 2) continue;
    int ki = (K + 128000) & 127;
    Seat st = seatAt(K, row, seed, cnt && (ki == 0 || ki == cnt - 1), rw);
    if (!st.taken) continue;
    uint3 r = st.r, gr = st.g;
    float4 b = float4(r.z & 255, (r.z >> 8) & 255, (r.z >> 16) & 255, r.z >> 24) / 255.0;
    uint q = r.x >> 16, dye = r.y & 63;
    float ph = (r.y >> 8 & 1023) * 0.00614;
    uint p;
    bool wetSet = ((r.y >> 20) & 255) < raining * 255;
    bool big = false;
    uint gq = (uint)(K + 2 * row) & 3;
    if (wetSet) {
      p = 64 + gq + 4 * (q & 7);
      big = p >= 87 && p <= 92;
      if (big && open < 0.6) {
        p = 78 + gq + (q >> 1 & 4);
        big = false;
      }
    } else if ((r.y >> 28) < (((gr.z >> 4) & 15) == 0 ? 10u : 1u) && tall) {
      p = 52 + (uint)(K + 5 * row) % 12;
      if ((p == 54 || p == 57) && (q & 3)) p++;
      big = true;
    } else
      p = gq + 4 * (q % 13); // the four groups keep the same person from sitting next to himself
    bool fan = (gr.y & 255) < 145;
    uint team = ((gr.y >> 8) & 255) < 105 ? pcg(uint3((K >> 7) + 4096, row / 7, seed + 301)).x & 15
                                          : (gr.y >> 16) & 15; // a block of the stand leans to one team
    [branch] if (fan && tall && !wetSet && ((r.y >> 14) & 127) == 0) {
      float2 q = float2((x - (k + 0.5) * SEATP) * side, h - 1.62);
      float wv = q.x * 9 - time * (4 + b.x) + ph;
      q.y += 0.03 * sin(wv);
      q.x += 0.02 * sin(wv * 0.7);
      float a = saturate((0.36 - abs(q.x)) / pw.x + 0.5) * saturate((0.24 - abs(q.y)) / pw.y + 0.5) * (1 - A);
      if (a > 0.004) {
        uint pt = r.z & 3;
        float3 fc = pt == 0   ? (abs(q.y) < 0.08 ? 0.55 : TEAM[team])
                    : pt == 1 ? (q.x + q.y < 0 ? TEAM[team] : 0.55)
                    : pt == 2
                        ? lerp(((int)floor(q.x / 0.12 + 8) + (int)floor(q.y / 0.12 + 8)) & 1 ? 0.55 : 0.01,
                               0.28, saturate(pw.x / 0.10 - 0.3))
                        : TEAM[team];
        acc += fc * a;
        nd += float4(-vh.x + 0.35 * cos(wv), 0.1, 1, 0) * a;
        A += a;
      }
    } // a flag held up
    float ay = ang + (b.x - 0.5) * 0.5;
    int v = abs(ay) < 0.35 ? 0 : abs(ay) < 1.02 ? 1 : 2;
    bool mir = v == 0 ? b.y > 0.5 : ay < 0;
    float2 ext = (big ? float2(1.1, 2.2) : float2(1, 2)) * (0.96 + 0.08 * b.z);
    if (!big && h > 1.8) continue;
    float hh = h - step(0.93, b.w) * max(0, sin(time * (2.5 + 2 * b.x) + ph)) * 0.05,
          ix = (x - (k + 0.5) * SEATP + (b.w - 0.5) * 0.08) * cs +
               (sin(time * (0.4 + 0.7 * b.y) + ph) * 0.010 + sin(time * 0.13 * (1 + b.z) + ph * 3) * 0.014) *
                   hh * hh;
    if (mir) ix = -ix;
    float2 uv = float2(0.5 + (ix + (v == 0 ? 0 : 0.1)) / ext.x, 1 - hh / ext.y);
    if (any(abs(uv - 0.5) > 0.5)) continue;
    float3 c3 = float3(uv, p * 3 + v);
    float lv = lod - (big ? 0.1375 : 0);
    float4 c = crC.SampleLevel(sClamp, c3, lv);
    if (c.a < 0.004) continue;
    float4 d = crN.SampleLevel(sClamp, c3, lv);
    float3 dc = wetSet                          ? (p < 78               ? RAINC[(dye & 15) == 11 && dye > 15 ? 0 : dye & 15]
                                                   : p >= 87 && p <= 92 ? RAINC[16 + (dye & 15)]
                                                                        : TOPS[dye])
                : fan && ((r.z >> 5) & 15) < 10 ? TEAM[team] * (0.75 + 0.5 * b.y)
                                                : TOPS[dye % 57];
    bool head = p < 64 && hh > (p < 52 ? 1.06 : 1.45);
    if (p < 64 && hh > CAPH[p]) dc = fan && ((r.z >> 9) & 15) < 11 ? TEAM[team] : CAPS[(r.z >> 13) & 7];
    if (wetSet && p < 87 && fan && ((r.z >> 5) & 15) < 11) {
      uint rc = (gr.y >> 16) & 15;
      if ((rc == 11 || rc == 12) && (gr.z & 0x300)) rc -= 11 - (gr.z >> 10 & 1) * 8;
      dc = RAINC[rc];
    }
    c.rgb = (c.rgb * ((head ? 0.95 : 0.82) + 0.3 * b.x) + dc * d.a * 2.5) * (1 - 0.12 * raining);
    d.xy = d.xy * 2 - c.a;
    if (mir) d.x = -d.x;
    float w = 1 - A;
    acc += c.rgb * w;
    nd.xyz += d.xyz * w;
    nd.w += (wetSet ? 1 : 0) * c.a * w;
    A += c.a * w;
    if (lampOn > 0.5 && abs(hh - 1.08) < 0.03 && abs(ix) < 0.04)
      flash = step(0.9994, hash(float2(k + floor(time * 9) * 0.37, row)));
    if (A > 0.985) break;
  }
  if ((i.m.y & 2) && A < 0.97) {
    float3 sc = pow(abs(i.c.rgb), 2.2);
    int v = abs(ang) < 0.35 ? 0 : abs(ang) < 1.02 ? 1 : 2;
    float w0 = 0.33 / cs;
    int s0 = (int)floor((x * side + w0) / SEATP - 0.5), m = min(4, (int)ceil(2 * w0 / SEATP));
    [loop] for (int j = 0; j < m; j++) {
      int s = s0 - j, k = side > 0 ? s : -1 - s, K = fl ? -1 - k : k;
      if (cnt && ((uint)(K + 128000) & 127) >= (uint)cnt) continue;
      if ((i.m.y & 4) && ((uint)(K + 28000) % 28) < 2) continue;
      float ix = (x - (k + 0.5) * SEATP) * cs;
      if (sn < 0) ix = -ix;
      float2 uv = float2(0.5 + (ix + (v == 0 ? 0 : 0.1)), 1 - h / 2);
      if (any(abs(uv - 0.5) > 0.5)) continue;
      float3 c3 = float3(uv, 288 + v);
      float4 c = crC.SampleLevel(sClamp, c3, lod), d = crN.SampleLevel(sClamp, c3, lod);
      c.rgb += sc * d.a * 2.5;
      d.xy = d.xy * 2 - c.a;
      if (sn < 0) d.x = -d.x;
      float w = 1 - A;
      acc += c.rgb * w;
      nd.xyz += d.xyz * w;
      nd.w += c.a * w * 0.7;
      A += c.a * w;
      if (A > 0.985) break;
    }
  }
  if (saturate(A * 2 - 0.5) < 0.03 + 0.94 * ignT(i.sv.xy, 0.618034))
    return false; // soft edges are left to the anti-aliasing over time
  Surf s;
  s.p = i.p;
  s.alb = lerp(acc / A, dot(acc / A, 0.333), 0.4 * night) * (0.88 + 0.24 * hash(float2(row, seed))) *
          lerp(0.80, 1, saturate(row / 5.0));
  s.metal = 0;
  s.coat = 0;
  s.emi = 0;
  float gl = nd.w / A;
  s.rough = lerp(0.85, 0.42, gl);
  nd /= A;
  float3 Rt = normalize(cross(up, V)), Up = cross(V, Rt);
  float nz = sqrt(saturate(1 - dot(nd.xy, nd.xy)));
  s.n = normalize(Rt * nd.x + Up * nd.y + V * max(nz, 0.05));
  float ao = pow(saturate(nd.z), 1.1),
        roof =
            tall ? lerp(0.32, 1, i.c.a) : 0.75; // under a roof the lit track and the steps still give light
  s.ao = ao;
  float nl = dot(s.n, sunDir), sun = 0;
  if (nl > 0) {
    float mic = saturate(nl + 2 * ao * ao -
                         0.9); // folds shade themselves; so does the row in front when the sun is low
    float ln = dot(sunDir, nh);
    if (abs(ln) > 0.02) {
      float t = 0.86 / abs(ln), x2 = x + dot(sunDir, T) * t, h2 = h + sunDir.y * t + (ln > 0 ? 0.5 : -0.5);
      int k = (int)floor(x2 / SEATP), K = fl ? -1 - k : k, r2 = row + (ln > 0 ? -1 : 1);
      if (h2 < 1.5 && r2 >= 0 && seatAt(K, r2, seed, false, rowWave(r2, seed)).taken) {
        float dx = abs(x2 - (k + 0.5) * SEATP);
        mic *= 1 - max(smoothstep(1.10, 0.98, h2) * smoothstep(0.27, 0.19, dx),
                       smoothstep(0.15, 0.09, length(float2(dx, h2 - 1.2)))) *
                       smoothstep(6, 3, t);
      }
    }
    sun = mic * (cheap ? 1 : shStatic(i.p + nh * 0.35 + up * 0.35));
  }
  col = shade1(s, V, sunDir, 0.04) * sunCol * sun +
        s.alb *
            (irr(s.n) / PI * roof + lerp(float3(0.02, 0.02, 0.022) * lampOn,
                                         float3(1, 0.90, 0.77) * 0.38 *
                                             (0.35 + 1.1 * noiseT.SampleLevel(sWrap, i.p.xz * 0.017, 0).r) *
                                             lerp(1.2, 0.6, saturate(i.p.y / 16)),
                                         night)) *
            ao;
  [branch] if (lampOn > 0) {
    float3 lp;
    [branch] if (gl > 0.05) lp = lampSum(s, V, 0.04, false);
    else lp = s.alb * crowdLamps(s.p, s.n);
    col += lp * lerp(0.45, 1, ao);
  }
  if (!cheap && gl > 0.01) {
    float3 Rr = reflect(-V, s.n);
    col += envS(Rr, s.rough) * (0.04 + 0.5 * pow(1 - saturate(dot(s.n, V)), 5)) * gl * ao * roof *
           saturate(1 + Rr.y * 2);
  }
  col += flash * 14 * lampOn;
  return true;
}
