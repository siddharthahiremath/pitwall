#include "world.h"
#include "structures.h"
#include "signs.inc"
#include <random>
#include <string.h>
static uint8_t U8(float x) {
  return (uint8_t)clampf(x * 255 + 0.5f, 0, 255);
}
static int8_t S8(float x) {
  return (int8_t)clampf(roundf(x * 127), -127, 127);
}
struct Col {
  float r, g, b, a = 1;
};
static Vtx vx(V3 p, V3 n, float u, float v, Col c, int id, int m1 = 0, int m2 = 0) {
  return {p, {S8(n.x), S8(n.y), S8(n.z), 0},       u,
          v, {U8(c.r), U8(c.g), U8(c.b), U8(c.a)}, {(uint8_t)id, (uint8_t)m1, (uint8_t)m2, 0}};
}
static void quadN(Mesh &m, V3 a, V3 b, V3 c, V3 d, V3 n, float u0, float v0, float u1, float v1, Col k,
                  int id, int m1 = 0, int m2 = 0) {
  uint32_t s = (uint32_t)m.v.size();
  m.v.push_back(vx(a, n, u0, v0, k, id, m1, m2));
  m.v.push_back(vx(b, n, u1, v0, k, id, m1, m2));
  m.v.push_back(vx(c, n, u1, v1, k, id, m1, m2));
  m.v.push_back(vx(d, n, u0, v1, k, id, m1, m2));
  for (uint32_t q : {0u, 1u, 2u, 0u, 2u, 3u}) m.i.push_back(s + q);
}
static void quad(Mesh &m, V3 a, V3 b, V3 c, V3 d, float u0, float v0, float u1, float v1, Col k, int id,
                 int m1 = 0, int m2 = 0) {
  quadN(m, a, b, c, d, norm(cross(b - a, d - a)), u0, v0, u1, v1, k, id, m1, m2);
}
static void box(Mesh &m, V3 c, V3 ax, V3 az, float hx, float y0, float y1, float hz, Col k, int id,
                int m1 = 0) {
  V3 X = ax * hx, Z = az * hz;
  V3 p[4] = {c - X - Z, c + X - Z, c + X + Z, c - X + Z};
  float per = 0;
  for (int i = 0; i < 4; i++) {
    V3 a = p[i], b = p[(i + 1) & 3];
    float L = len(b - a);
    a.y = b.y = y0;
    V3 e = b, f = a;
    e.y = f.y = y1;
    quad(m, a, b, e, f, per, 0, per + L, y1 - y0, k, id, m1);
    per += L;
  }
  for (auto &q : p) q.y = y1;
  quad(m, p[0], p[1], p[2], p[3], 0, 0, 0.01f, 0.01f, k, id == 5 ? 4 : id, m1);
  for (auto &q : p) q.y = y0;
  quad(m, p[0], p[1], p[2], p[3], 0, 0, 0.01f, 0.01f, k, id == 5 ? 4 : id, m1);
}
static void sign(Mesh &m, V3 c, V3 r, V3 up, float hw, float hh, SignR s, int id = 23) {
  quad(m, c - r * hw - up * hh, c + r * hw - up * hh, c + r * hw + up * hh, c - r * hw + up * hh, s.u0, s.v1,
       s.u1, s.v0, {1, 1, 1}, id);
}
// a bar between two points; w is half its width towards side, d half its depth
static void beam(Mesh &m, V3 a, V3 b, V3 side, float w, float d, Col k, int id, int m1 = 0) {
  V3 f = norm(b - a), x = norm(side - f * dot(side, f)), y = cross(f, x);
  float L = len(b - a);
  V3 q[4] = {x * -w - y * d, x * w - y * d, x * w + y * d, x * -w + y * d};
  for (int i = 0; i < 4; i++) {
    V3 e = q[i], g = q[(i + 1) & 3];
    quadN(m, a + e, a + g, b + g, b + e, norm(e + g), 0, 0, len(g - e), L, k, id, m1);
  }
  if (d > 0.03f) quadN(m, b + q[0], b + q[1], b + q[2], b + q[3], f, 0, 0, w * 2, d * 2, k, id, m1);
}
static void pole(Mesh &m, V3 a, V3 b, float r0, float r1, int sides, Col k, int id, int m1 = 0) {
  V3 f = norm(b - a), x = norm(cross(f, fabsf(f.x) > 0.9f ? V3(0, 0, 1) : V3(1, 0, 0))), y = cross(f, x);
  uint32_t s = (uint32_t)m.v.size();
  float L = len(b - a);
  for (int i = 0; i <= sides; i++) {
    float t = 6.2831853f * i / sides;
    V3 d = x * cosf(t) + y * sinf(t);
    m.v.push_back(vx(a + d * r0, d, r0 * t, 0, k, id, m1));
    m.v.push_back(vx(b + d * r1, d, r0 * t, L, k, id, m1));
  }
  for (int i = 0; i < sides; i++)
    for (uint32_t q : {0u, 1u, 3u, 0u, 3u, 2u}) m.i.push_back(s + i * 2 + q);
}
// a wire: the vertex shader widens it to at least a pixel and fades it instead
static void wire(Mesh &m, V3 a, V3 b, float r, Col k) {
  V3 d = norm(b - a);
  uint32_t s = (uint32_t)m.v.size();
  m.v.push_back(vx(a, d, -1, r, k, 24));
  m.v.push_back(vx(b, d, -1, r, k, 24));
  m.v.push_back(vx(b, d, 1, r, k, 24));
  m.v.push_back(vx(a, d, 1, r, k, 24));
  for (uint32_t q : {0u, 1u, 2u, 0u, 2u, 3u}) m.i.push_back(s + q);
}
// a standing person: one of the 12 in the crowd pictures (0 claps, 1 and 5 and 9 stand, 2 and 6 hold a
// camera, 3 and 7 arms down, 8 points), turned to the viewer by the vertex shader
static std::vector<Folk> *folk_ = nullptr; // people are collected in World::folk and drawn by buildPeople
static void figure(Mesh &m, V3 p, V3 face, int who, Col dye, bool overall = false) {
  if (folk_) {
    folk_->push_back({p, face, dye.r, dye.g, dye.b, who, overall});
    return;
  }
  uint32_t s = (uint32_t)m.v.size();
  for (int k = 0; k < 4; k++)
    m.v.push_back(
        vx(p, face, k == 1 || k == 2 ? 0.55f : -0.55f, k > 1 ? 2.2f : 0, dye, 27, 52 + who, overall ? 8 : 0));
  for (uint32_t q : {0u, 1u, 2u, 0u, 2u, 3u}) m.i.push_back(s + q);
}
static void cone(Mesh &m, V3 p, uint32_t s = 1) {
  auto h = [&](int k) {
    uint32_t x = (s * 40503u + k * 7919u) * 2654435761u;
    x ^= x >> 15;
    x *= 2246822519u;
    x ^= x >> 13;
    return (x & 0xffff) / 65536.f;
  };
  float d = 0.62f + 0.38f * h(1), a = h(2) * 6.28f, z = 0.92f + 0.14f * h(3);
  Col o{0.86f * d + 0.04f, 0.33f * d + 0.05f, 0.10f * d + 0.05f},
      w{0.80f * d + 0.05f, 0.79f * d + 0.05f, 0.75f * d + 0.05f}, r{0.13f, 0.125f, 0.12f};
  V3 x(cosf(a), 0, sinf(a)), y(-sinf(a), 0, cosf(a)), up(0, 1, 0),
      c = p; // dirty cones, each a little different; some have been knocked over
  bool down = h(4) < 0.16f;
  V3 t =
      down ? norm(x + V3(0, -0.16f, 0)) : norm(up + x * (0.10f * h(5) - 0.05f) + y * (0.10f * h(6) - 0.05f));
  if (down)
    c = p + V3(0, 0.17f, 0);
  else
    box(m, p, x, y, 0.19f, 0, 0.045f, 0.19f, h(7) < 0.6f ? r : o, 20, 3);
  if (down) pole(m, c - t * 0.02f, c + t * 0.02f, 0.22f, 0.22f, 8, r, 20, 3);
  pole(m, c + t * 0.04f, c + t * (0.70f * z), 0.14f, 0.03f, 10, o, 20, 3);
  pole(m, c + t * (0.36f * z), c + t * (0.52f * z), 0.094f, 0.068f, 10, w, 20, 3);
  if (h(8) < 0.5f) pole(m, c + t * (0.57f * z), c + t * (0.63f * z), 0.060f, 0.048f, 10, w, 20, 3);
}
// a service van, f where it points: a rounded body lofted along its length, windows and doors come from the
// shader (material 28)
static void quadN(Mesh &m, V3 a, V3 b, V3 c, V3 d, V3 n, float u0, float v0, float u1, float v1, Col k,
                  int id, int m1, int m2);
static void van(Mesh &m, V3 p, V3 f, Col c, int bar,
                int who = 0) { // bar: 1 warning band, 2 windows in the back too, 4 ladder on the roof, 8
                               // lettering (board number who)
  V3 l = cross(V3(0, 1, 0), f);
  static const float S[][3] = {{-2.55f, 1.90f, 0.90f}, {-2.52f, 2.02f, 0.95f}, {-2.38f, 2.09f, 0.98f},
                               {-1.0f, 2.13f, 1.0f},   {0.45f, 2.11f, 1.0f},   {0.85f, 2.05f, 1.0f},
                               {1.02f, 1.97f, 1.0f},   {1.40f, 1.63f, 1.0f},   {1.74f, 1.27f, 0.99f},
                               {1.90f, 1.16f, 0.985f}, {2.22f, 1.07f, 0.95f},  {2.42f, 0.95f, 0.89f},
                               {2.53f, 0.76f, 0.80f},  {2.56f, 0.55f, 0.74f}};
  static const float K[][3] = {{0, 0.97f, 1},      {0.12f, 1, 1},      {0.42f, 1, 1}, {0.72f, 0.945f, 1},
                               {0.90f, 0.885f, 1}, {0.975f, 0.80f, 0}, {1, 0.55f, 0}, {1.012f, 0, 0}};
  const int N = 14, Q = 15;
  V3 g[N][Q];
  float al[Q];
  for (int i = 0; i < N; i++)
    for (int k = 0; k < Q; k++) {
      int j = k < 8 ? k : 14 - k;
      float s = k < 8 ? 1.f : -1.f;
      g[i][k] = p + f * S[i][0] + V3(0, 0.36f + (S[i][1] - 0.36f) * K[j][0], 0) +
                l * (s * K[j][1] * S[i][2] * 0.98f);
      al[k] = K[j][2];
    }
  uint32_t b = (uint32_t)m.v.size();
  for (int i = 0; i < N; i++)
    for (int k = 0; k < Q; k++) {
      V3 u = g[std::min(i + 1, N - 1)][k] - g[std::max(i - 1, 0)][k],
         v = g[i][std::min(k + 1, Q - 1)] - g[i][std::max(k - 1, 0)];
      V3 nn = norm(cross(u, v));
      if (dot(nn, g[i][k] - (p + V3(0, 0.9f, 0) + f * S[i][0])) < 0) nn = nn * -1.f;
      Col q = c;
      q.a = al[k];
      m.v.push_back(vx(g[i][k], nn, S[i][0], g[i][k].y - p.y, q, 28, bar & 3));
    }
  for (int i = 0; i + 1 < N; i++)
    for (int k = 0; k + 1 < Q; k++) {
      uint32_t a = b + i * Q + k;
      for (uint32_t q : {a, a + 1, a + Q + 1, a, a + Q + 1, a + Q}) m.i.push_back(q);
    }
  for (int e : {0, N - 1}) {
    uint32_t s = (uint32_t)m.v.size();
    Col q = c;
    q.a = 0;
    for (int k = 0; k < Q; k++)
      m.v.push_back(vx(g[e][k], f * (e ? 1.f : -1.f), e ? 2.56f : -2.55f, g[e][k].y - p.y, q, 28, bar & 3));
    for (int k = 1; k + 1 < Q; k++)
      for (int q2 : {0, k, k + 1}) m.i.push_back(s + q2);
  }
  for (float s : {-1.f, 1.f}) {
    for (float a : {1.62f, -1.62f}) {
      V3 w = p + f * a + V3(0, 0.34f, 0) + l * (s * 0.995f);
      pole(m, w - l * (s * 0.22f), w, 0.34f, 0.34f, 20, {0.10f, 0.10f, 0.10f}, 4);
      auto dsc = [&](V3 o, float r, Col k, int id) {
        V3 u(0, 1, 0);
        auto at = [&](int j) {
          float a = 6.2831853f * j / 20;
          return o + f * (cosf(a) * r) + u * (sinf(a) * r);
        };
        for (int j = 0; j < 20; j += 2)
          quadN(m, o, at(j), at(j + 1), at(j + 2), l * s, 0, 0, 1, 1, k, id, 0, 0);
      };
      dsc(w + l * (s * 0.001f), 0.34f, {0.13f, 0.13f, 0.135f}, 4);
      dsc(w + l * (s * 0.004f), 0.225f, {0.05f, 0.05f, 0.052f}, 4);
      pole(m, w + l * (s * 0.004f), w + l * (s * 0.022f), 0.215f, 0.19f, 20, {0.44f, 0.45f, 0.46f}, 20, 3);
      dsc(w + l * (s * 0.012f), 0.195f, {0.36f, 0.37f, 0.38f}, 20);
      for (int j = 0; j < 6; j++) {
        float a = 1.0472f * j + 0.3f;
        dsc(w + l * (s * 0.014f) + f * (cosf(a) * 0.135f) + V3(0, sinf(a) * 0.135f, 0), 0.030f,
            {0.03f, 0.03f, 0.03f}, 4);
      }
      dsc(w + l * (s * 0.015f), 0.06f, {0.20f, 0.20f, 0.21f}, 4);
    }
    box(m, p + f * 1.36f + l * (s * 1.09f), l, f, 0.10f, 1.22f, 1.46f, 0.05f, {0.06f, 0.06f, 0.06f}, 4);
    V3 t0 = p - f * 2.565f + l * (s * 0.84f) + V3(0, 0.80f, 0);
    quad(m, t0 - l * 0.055f, t0 + l * 0.055f, t0 + l * 0.055f + V3(0, 0.42f, 0),
         t0 - l * 0.055f + V3(0, 0.42f, 0), 0, 0, 1, 1, {0.55f, 0.04f, 0.04f}, 4);
  }
  if (bar & 8)
    for (float s : {-1.f, 1.f}) {
      V3 r = cross(V3(0, 1, 0), l * s), c0 = p - f * 1.24f;
      quad(m, c0 + l * (s * 0.988f) - r * 1.02f + V3(0, 1.22f, 0),
           c0 + l * (s * 0.988f) + r * 1.02f + V3(0, 1.22f, 0),
           c0 + l * (s * 0.945f) + r * 1.02f + V3(0, 1.56f, 0),
           c0 + l * (s * 0.945f) - r * 1.02f + V3(0, 1.56f, 0), 0.01f, 1, 0.99f, 0, {0.92f, 0.92f, 0.92f}, 10,
           who);
    }
  for (float e : {-2.575f, 2.59f})
    box(m, p + f * e, l, f, 0.26f, e < 0 ? 0.62f : 0.47f, e < 0 ? 0.74f : 0.58f, 0.012f,
        e < 0 ? Col{0.72f, 0.60f, 0.12f} : Col{0.78f, 0.78f, 0.76f}, 4);
  box(m, p - f * 2.60f, l, f, 0.90f, 0.40f, 0.56f, 0.06f, {0.09f, 0.09f, 0.09f}, 4);
  if (bar & 4) {
    Col al{0.55f, 0.56f, 0.57f};
    for (float a : {-1.9f, -0.9f, 0.1f}) {
      box(m, p + f * a, l, f, 0.86f, 2.20f, 2.23f, 0.025f, al, 20, 2);
      for (float s : {-0.82f, 0.82f}) box(m, p + f * a + l * s, l, f, 0.02f, 2.04f, 2.21f, 0.025f, al, 20, 2);
    }
    for (float s : {0.10f, 0.48f})
      box(m, p - f * 0.75f + l * s, l, f, 0.022f, 2.23f, 2.30f, 1.75f, al, 20, 2);
    for (int j = 0; j < 12; j++)
      box(m, p + f * (-2.35f + j * 0.29f) + l * 0.29f, l, f, 0.18f, 2.25f, 2.28f, 0.015f, al, 20, 2);
    pole(m, p - f * 2.3f - l * 0.45f + V3(0, 2.29f, 0), p + f * 0.6f - l * 0.45f + V3(0, 2.29f, 0), 0.055f,
         0.055f, 8, {0.44f, 0.40f, 0.33f}, 4);
  }
  if (bar & 1) {
    box(m, p + f * 0.35f, l, f, 0.60f, 2.12f, 2.17f, 0.10f, {0.10f, 0.10f, 0.10f}, 4);
    for (float s : {-0.38f, 0.38f})
      box(m, p + f * 0.35f + l * s, l, f, 0.20f, 2.17f, 2.25f, 0.085f, {0.62f, 0.27f, 0.04f}, 4);
  }
}
static float hsh(uint32_t a, uint32_t b = 0) {
  uint32_t x = a * 2654435761u ^ (b + 0x9e37u) * 2246822519u;
  x ^= x >> 15;
  x *= 2246822519u;
  x ^= x >> 13;
  x *= 3266489917u;
  x ^= x >> 16;
  return (x & 0xffffff) / 16777216.f;
}
static float vnoise(float x, float y, uint32_t s) {
  int a = (int)floorf(x), b = (int)floorf(y);
  float u = smooth(x - a), v = smooth(y - b);
  auto g = [&](int i, int j) { return hsh((uint32_t)(i * 7349 + j * 9151), s); };
  return mix(mix(g(a, b), g(a + 1, b), u), mix(g(a, b + 1), g(a + 1, b + 1), u), v);
}
static void cloth(Mesh &m, V3 a, V3 b, float y, float h, int who, uint32_t s,
                  bool flip) { // a printed sheet tied to a fence: it sags, creases run from the corners, now
                               // and then one corner has come loose
  const int U = 15, V = 6;
  V3 f = norm(b - a), n = cross(V3(0, 1, 0), f), g[V][U];
  float p0 = hsh(s, 1) * 6.28f, p1 = hsh(s, 2) * 6.28f, sag = 0.02f + 0.07f * hsh(s, 3);
  bool loose = hsh(s, 4) < 0.22f;
  for (int j = 0; j < V; j++)
    for (int i = 0; i < U; i++) {
      float u = (float)i / (U - 1), v = (float)j / (V - 1), e = u * (1 - u) * 4;
      float d = 0.020f * sinf(u * 34 + p0 + v * 2.5f) * (0.4f + 0.6f * v) +
                0.030f * sinf((u * 9 + v * 4) + p1) * e + 0.02f * sinf((u * 13 - v * 6) + p0) * e;
      V3 q = mix(a, b, u) + V3(0, y + h * v - sag * e * (0.5f + 0.5f * v), 0);
      if (loose) {
        float c = sat((u - 0.72f) / 0.28f) * sat((v - 0.35f) / 0.65f);
        q = q - V3(0, 0.62f * h * c * c, 0) - f * (0.25f * c);
        d -= 0.16f * c;
      }
      g[j][i] = q + n * d;
    }
  uint32_t o = (uint32_t)m.v.size();
  for (int j = 0; j < V; j++)
    for (int i = 0; i < U; i++) {
      V3 du = g[j][std::min(i + 1, U - 1)] - g[j][std::max(i - 1, 0)],
         dv = g[std::min(j + 1, V - 1)][i] - g[std::max(j - 1, 0)][i];
      V3 nn = norm(cross(du, dv));
      if (flip) nn = -nn;
      float u = (float)i / (U - 1);
      m.v.push_back(vx(g[j][i], nn, flip ? 1 - u : u, 1 - (float)j / (V - 1), {0.92f, 0.92f, 0.91f}, 10, who,
                       1 + (int)(hsh(s, 5) * 240)));
    }
  for (int j = 0; j + 1 < V; j++)
    for (int i = 0; i + 1 < U; i++) {
      uint32_t z = o + j * U + i;
      for (uint32_t e : {z, z + 1, z + U + 1, z, z + U + 1, z + U}) m.i.push_back(e);
    }
}
static void
cutTo(const Mesh &m, std::vector<Chunk> &c,
      float far_) { // ends the current run; a long one is split wherever its things stop standing together
  uint32_t a = c.empty() ? 0 : c.back().a + c.back().n, e = (uint32_t)m.i.size();
  if (e == a) return;
  bool big = e - a > 24000;
  V3 lo, hi;
  auto fresh = [&]() {
    lo = V3(1e9f, 1e9f, 1e9f);
    hi = V3(-1e9f, -1e9f, -1e9f);
  };
  auto close = [&](uint32_t to) {
    c.push_back({(lo + hi) * 0.5f, len(hi - lo) * 0.5f, a, to - a, far_});
    a = to;
    fresh();
  };
  fresh();
  for (uint32_t k = a; k < e; k += 3) {
    V3 l2 = lo, h2 = hi;
    for (int q = 0; q < 3; q++) {
      V3 p = m.v[m.i[k + q]].p;
      l2 = V3(std::min(l2.x, p.x), std::min(l2.y, p.y), std::min(l2.z, p.z));
      h2 = V3(std::max(h2.x, p.x), std::max(h2.y, p.y), std::max(h2.z, p.z));
    }
    if (big && k - a >= 1500 && len(h2 - lo) > 90 && len(h2 - l2) > 90) {
      close(k);
      for (int q = 0; q < 3; q++) {
        V3 p = m.v[m.i[k + q]].p;
        lo = V3(std::min(lo.x, p.x), std::min(lo.y, p.y), std::min(lo.z, p.z));
        hi = V3(std::max(hi.x, p.x), std::max(hi.y, p.y), std::max(hi.z, p.z));
      }
    } else {
      lo = l2;
      hi = h2;
    }
  }
  close(e);
}
void World::cut(float far_) {
  cutTo(solid, solidC, far_);
  cutTo(ground, groundC, 1e9f);
  cutTo(thin, thinC, far_);
}
float World::height(float x, float z) const {
  if (hn < 2) return 0;
  float u = clampf((x - hx) / hc, 0, hn - 1.001f), v = clampf((z - hz) / hc, 0, hn - 1.001f);
  int a = (int)u, b = (int)v;
  u -= a;
  v -= b;
  const float *q = &hg[(size_t)b * hn + a];
  return mix(mix(q[0], q[1], u), mix(q[hn], q[hn + 1], u), v);
}
void buildWorld(const Track &t, World &w) {
  folk_ = &w.folk;
  int n = (int)t.c.size();
  std::mt19937 rng(t.seed);
  auto R = [&](float a, float b) { return a + (b - a) * (rng() / 4294967296.f); };
  auto I = [&](int i) { return ((i % n) + n) % n; };
  const bool street = townLook && t.type == "street";
  auto fw = [&](int i) {
    float h = t.head[I(i)];
    return V3(cosf(h), 0, -sinf(h));
  };
  auto lf = [&](int i) {
    float h = t.head[I(i)];
    return V3(-sinf(h), 0, -cosf(h));
  };
  auto P = [&](int i, float lat, float y) {
    V2 c = t.c[I(i)];
    return V3(c.x, y, -c.y) + lf(i) * lat;
  };
  float x0 = 1e9f, x1 = -1e9f, z0 = 1e9f, z1 = -1e9f;
  for (auto &c : t.c) {
    x0 = std::min(x0, c.x);
    x1 = std::max(x1, c.x);
    z0 = std::min(z0, -c.y);
    z1 = std::max(z1, -c.y);
  }
  w.centre = V3((x0 + x1) / 2, 0, (z0 + z1) / 2);
  w.radius = 0.5f * hypotf(x1 - x0, z1 - z0) + 90;
  auto near2 = [&](V3 p, int *at = nullptr) {
    float b = 1e18f;
    int bi = 0;
    for (int i = 0; i < n; i += 2) {
      float dx = t.c[i].x - p.x, dz = -t.c[i].y - p.z, d = dx * dx + dz * dz;
      if (d < b) {
        b = d;
        bi = i;
      }
    }
    if (at) *at = bi;
    return sqrtf(b);
  };
  // racing line, found by relaxing towards the least bend inside the track
  w.line.assign(n, 0);
  {
    std::vector<float> o(n, 0);
    std::vector<V2> p(n);
    for (int it = 0; it < 6000; it++) {
      for (int i = 0; i < n; i++) {
        float h = t.head[i];
        p[i] = {t.c[i].x - sinf(h) * o[i], t.c[i].y + cosf(h) * o[i]};
      }
      for (int i = 0; i < n; i++) {
        V2 a = p[I(i - 1)], b = p[I(i + 1)], c = p[I(i - 2)], d = p[I(i + 2)];
        float tx = (4 * (a.x + b.x) - c.x - d.x) / 6, ty = (4 * (a.y + b.y) - c.y - d.y) / 6, h = t.head[i];
        float q = (tx - t.c[i].x) * -sinf(h) + (ty - t.c[i].y) * cosf(h);
        o[i] = clampf(o[i] + (q - o[i]) * 0.7f, -5.2f, 5.2f);
      }
    }
    w.line = o;
  }
  // what the driver does here: speed from grip, then where the braking is
  std::vector<float> spd(n), brk(n), load(n);
  {
    for (int i = 0; i < n; i++) spd[i] = std::min(92.f, sqrtf(38 / std::max(fabsf(t.curv[i]), 0.0045f)));
    for (int p = 0; p < 2; p++) {
      for (int i = n * 2; i > 0; i--)
        spd[I(i - 1)] = std::min(spd[I(i - 1)], sqrtf(spd[I(i)] * spd[I(i)] + 2 * 42 * t.spacing));
      for (int i = 0; i < n * 2; i++)
        spd[I(i + 1)] = std::min(spd[I(i + 1)], sqrtf(spd[I(i)] * spd[I(i)] + 2 * 13 * t.spacing));
    }
    std::vector<float> b(n);
    for (int i = 0; i < n; i++) b[i] = sat((spd[i] - spd[I(i + 1)]) * spd[i] / t.spacing / 36);
    for (int i = 0; i < n; i++) {
      float s = 0, q = 0;
      for (int k = -5; k <= 3; k++) s += b[I(i + k)] / 9;
      for (int k = -4; k <= 4; k++) q += clampf(t.curv[I(i + k)] * 75, -1, 1) / 9;
      brk[i] = sat(s * 1.15f);
      load[i] = q;
    }
  }
  // the track and its verges
  std::vector<float> kL(n), kR(n), gr(n);
  std::vector<int> side(n, 1);
  for (int i = 0; i < n; i++) {
    float mx = 0;
    for (int k = -6; k <= 6; k++) {
      float c = t.curv[I(i + k)];
      if (fabsf(c) > fabsf(mx)) mx = c;
    }
    kL[i] = (mx > 0.004f || mx < -0.007f) ? 1.f : 0.f;
    kR[i] = (mx < -0.004f || mx > 0.007f) ? 1.f : 0.f;
    float m2 = 0;
    for (int k = -14; k <= 5; k++) {
      float c = t.curv[I(i + k)];
      if (fabsf(c) > fabsf(m2)) m2 = c;
    }
    gr[i] = fabsf(m2) > 0.0085f ? 1.f : 0.f;
    side[i] = m2 > 0 ? 2 : 1;
  }
  auto soft = [&](std::vector<float> &a, int r) {
    std::vector<float> o(n);
    for (int i = 0; i < n; i++) {
      float s = 0;
      for (int k = -r; k <= r; k++) s += a[I(i + k)];
      o[i] = s / (2 * r + 1);
    }
    a = o;
  };
  std::vector<float> corner = gr, trap[2] = {gr, gr};
  for (int i = 0; i < n; i++) trap[side[i] == 1 ? 1 : 0][i] = 0;
  soft(trap[0], 2);
  soft(trap[1], 2);
  soft(kL, 2);
  soft(kR, 2);
  soft(gr, 2); // trap: gravel on the left [0] and on the right [1] of the middle
  // each corner gets one look: what lies behind the kerb, and how its run-off is painted
  std::vector<int> cid(n, 0);
  {
    int id = 0;
    for (int i = 0; i < n; i++) {
      if (corner[i] > 0.5f && corner[I(i - 1)] < 0.5f) id++;
      cid[i] = id;
    }
  }
  std::vector<int> bid = cid;
  for (int i = n - 2; i >= 0; i--)
    if (std::max(kL[i], kR[i]) > 0 && std::max(kL[i + 1], kR[i + 1]) > 0)
      bid[i] = bid[i + 1]; // the strip behind a kerb does not change along it
  static const float LT[] = {-22.9f, -20.6f, -15,   -11,  -9.06f, -8.9f, -8.2f, -7.56f, -7.5f, -3.75f, 0,
                             3.75f,  7.5f,   7.56f, 8.2f, 8.9f,   9.06f, 11,    15,     20.6f, 22.9f};
  const int NL = 21;
  static const float LK[] = {0, 0, 0,      0,      0.004f, 0.050f, 0.030f, 0.008f, 0, 0, 0,
                             0, 0, 0.008f, 0.030f, 0.050f, 0.004f, 0,      0,      0, 0};
  // tight corners get more pieces, on a smooth curve through the same points, so that kerbs and lines bend
  // instead of having corners
  for (int c0 = 0; c0 < n; c0 += 24) {
    uint32_t base = (uint32_t)w.ground.v.size();
    int c1 = std::min(n, c0 + 24), rows = 0;
    auto row = [&](int i, float u) {
      int k = I(i), m = I(i + 1);
      auto L = [&](const std::vector<float> &a) { return mix(a[k], a[m], u); };
      V2 p0 = t.c[I(i - 1)], p1 = t.c[k], p2 = t.c[m], p3 = t.c[I(i + 2)];
      float u2 = u * u, u3 = u2 * u;
      auto C = [&](float a, float b, float c, float d) {
        return 0.5f * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u2 + (3 * b - a - 3 * c + d) * u3);
      };
      float dh = t.head[m] - t.head[k];
      dh -= 6.2831853f * roundf(dh / 6.2831853f);
      float h = t.head[k] + dh * u;
      V3 c(C(p0.x, p1.x, p2.x, p3.x), 0, -C(p0.y, p1.y, p2.y, p3.y)), l(-sinf(h), 0, -cosf(h));
      float s =
          i == n ? (float)t.length : mix((float)t.s[k], i + 1 >= n ? (float)t.length : (float)t.s[m], u);
      int cc = cid[k];
      int own = 1 + (hsh(t.seed, 77) < 0.6f), beh = !street && hsh(bid[k], t.seed) < 0.68f ? 0 : own,
          pnt = street ? (hsh(cc, t.seed + 5) < 0.72f ? 1 + (int)(hsh(t.seed, 9) * 3) : 0)
                       : (hsh(cc, t.seed + 5) < 0.16f ? 1 : 0);
      int fl = (side[k] == 1 ? 1 : 0) | (street ? 2 : 0) | beh << 2 | pnt << 4;
      float hd = fmodf(h / 6.2831853f + 8, 1.f), g = L(gr), a = L(kL), b = L(kR),
            tr[2] = {L(trap[0]), L(trap[1])};
      rows++;
      for (int j = 0; j < NL; j++)
        w.ground.v.push_back(vx(c + l * LT[j] + V3(0, LK[j] * (LT[j] > 0 ? a : b), 0), V3(L(brk), g, L(load)),
                                LT[j], s,
                                {a, b, L(w.line) / 5.2f * 0.5f + 0.5f, street ? 0 : tr[LT[j] > 0 ? 0 : 1]}, 0,
                                fl, (int)(hd * 256) & 255));
    };
    for (int i = c0; i < c1; i++) {
      float q = std::max(fabsf(t.curv[I(i)]), fabsf(t.curv[I(i + 1)]));
      int sub = q > 0.022f ? 6 : q > 0.009f ? 4 : q > 0.003f ? 2 : 1;
      for (int z = 0; z < sub; z++) row(i, (float)z / sub);
    }
    row(c1, 0);
    for (int i = 0; i + 1 < rows; i++)
      for (int j = 0; j < NL - 1; j++) {
        uint32_t a = base + i * NL + j;
        for (uint32_t q : {a, a + 1, a + NL + 1, a, a + NL + 1, a + NL}) w.ground.i.push_back(q);
      }
    w.cut();
  }
  // pit lane
  auto pitNear = [&](V3 p) {
    float b = 1e18f;
    for (auto &q : t.pit) {
      float dx = q.x - p.x, dz = -q.y - p.z;
      b = std::min(b, dx * dx + dz * dz);
    }
    return sqrtf(b);
  };
  float sgn = t.laneOff < 0 ? -1.f : 1.f;
  V3 pa, pf, po;
  float pl = 0;
  if (!t.boxes.empty()) {
    auto &q = t.boxes.front(), &e = t.boxes.back();
    pa = V3(q.x, 0, -q.y);
    pf = V3(cosf(q.h), 0, -sinf(q.h));
    po = V3(-sinf(q.h), 0, -cosf(q.h)) * sgn;
    pl = dot(V3(e.x, 0, -e.y) - pa, pf);
    if (pl < 0) {
      pa = V3(e.x, 0, -e.y);
      pl = -pl;
    }
  }
  // land: flat beside the track, banks behind it, low hills further out
  {
    float E = 1700;
    w.hc = 16;
    w.hx = floorf((w.centre.x - E) / 16) * 16;
    w.hz = floorf((w.centre.z - E) / 16) * 16;
    w.hn = 214;
    w.hg.resize((size_t)w.hn * w.hn);
    float amp = street ? 0.f : 46.f, bank = street ? 0.f : 3.4f;
    for (int j = 0; j < w.hn; j++)
      for (int i = 0; i < w.hn; i++) {
        V3 p(w.hx + i * 16.f, 0, w.hz + j * 16.f);
        float d = near2(p),
              pd = t.boxes.empty() ? 1e9f
                                   : std::max({-60 - dot(p - pa, pf), dot(p - pa, pf) - pl - 60,
                                               dot(p - pa, po) - 130, -dot(p - pa, po) - 10}),
              k = smooth((d - 50) / 45) * smooth(pd / 70), far_ = smooth((d - 150) / 520) * smooth(pd / 200);
        float b = vnoise(p.x / 70, p.z / 70, t.seed) * 0.7f + vnoise(p.x / 31, p.z / 31, t.seed + 1) * 0.3f,
              h = vnoise(p.x / 640, p.z / 640, t.seed + 2) * 0.72f +
                  vnoise(p.x / 270, p.z / 270, t.seed + 3) * 0.28f;
        w.hg[(size_t)j * w.hn + i] = k * b * bank + far_ * (street ? 0 : h * amp + 4) - 0.06f;
      }
    std::vector<int> gx, gz;
    auto lines = [&](std::vector<int> &g, float o, float a, float b) {
      for (int i = 0; i < w.hn;) {
        g.push_back(i);
        float q = o + i * 16.f;
        i += q > a - 150 && q < b + 134 ? 1 : 4;
      }
      if (g.back() != w.hn - 1) g.push_back(w.hn - 1);
    };
    lines(gx, w.hx, x0, x1);
    lines(gz, w.hz, z0, z1);
    auto H = [&](int i, int j) {
      return w.hg[(size_t)std::clamp(j, 0, w.hn - 1) * w.hn + std::clamp(i, 0, w.hn - 1)];
    };
    const int B = 12;
    for (size_t bz = 0; bz + 1 < gz.size(); bz += B)
      for (size_t bx = 0; bx + 1 < gx.size(); bx += B) {
        size_t ex = std::min(gx.size() - 1, bx + B), ez = std::min(gz.size() - 1, bz + B);
        uint32_t s = (uint32_t)w.ground.v.size(), wd = (uint32_t)(ex - bx + 1);
        for (size_t j = bz; j <= ez; j++)
          for (size_t i = bx; i <= ex; i++) {
            int a = gx[i], b = gz[j];
            V3 nn = norm(V3(H(a - 1, b) - H(a + 1, b), 32, H(a, b - 1) - H(a, b + 1)));
            w.ground.v.push_back(
                vx({w.hx + a * 16.f, H(a, b), w.hz + b * 16.f}, nn, 0, 0, {1, 1, 1}, 1, 0, street));
          }
        for (uint32_t j = 0; j < ez - bz; j++)
          for (uint32_t i = 0; i < ex - bx; i++) {
            uint32_t a = s + j * wd + i;
            for (uint32_t q : {a, a + 1, a + wd + 1, a, a + wd + 1, a + wd}) w.ground.i.push_back(q);
          }
        w.cut();
      }
    {
      uint32_t s = (uint32_t)w.ground.v.size();
      std::vector<std::pair<int, int>> rim;
      int e = w.hn - 1;
      for (int k = 0; k + 1 < (int)gx.size(); k++) rim.push_back({gx[k], 0});
      for (int k = 0; k + 1 < (int)gz.size(); k++) rim.push_back({e, gz[k]});
      for (int k = (int)gx.size() - 1; k > 0; k--) rim.push_back({gx[k], e});
      for (int k = (int)gz.size() - 1; k > 0; k--) rim.push_back({0, gz[k]});
      V3 mid(w.hx + e * 8.f, 0, w.hz + e * 8.f);
      for (auto &r : rim) {
        V3 a(w.hx + r.first * 16.f, H(r.first, r.second), w.hz + r.second * 16.f), d = a - mid;
        d.y = 0;
        V3 o = mid + d * 4.2f;
        o.y = a.y * 0.6f;
        w.ground.v.push_back(vx(a, {0, 1, 0}, 0, 0, {1, 1, 1}, 1, 0, street));
        w.ground.v.push_back(vx(o, {0, 1, 0}, 0, 0, {1, 1, 1}, 1, 0, street));
      }
      uint32_t m = (uint32_t)rim.size();
      for (uint32_t k = 0; k < m; k++) {
        uint32_t a = s + k * 2, b = s + (k + 1) % m * 2;
        for (uint32_t q : {a, b, b + 1, a, b + 1, a + 1}) w.ground.i.push_back(q);
      }
      w.cut();
    }
  }
  // the pit lane is one ribbon, cut off along the white line of the track, so that its own lines run into it
  auto trackD = [&](V3 p) {
    int at = 0;
    near2(p, &at);
    float b = 1e18f;
    for (int k = -3; k <= 2; k++) {
      V2 a = t.c[I(at + k)], e = t.c[I(at + k + 1)];
      float ex = e.x - a.x, ey = e.y - a.y, qx = p.x - a.x, qy = -p.z - a.y,
            u = clampf((qx * ex + qy * ey) / (ex * ex + ey * ey), 0, 1), dx = qx - ex * u, dy = qy - ey * u;
      b = std::min(b, dx * dx + dy * dy);
    }
    return sqrtf(b);
  };
  if (t.pit.size() > 2) {
    int np = (int)t.pit.size();
    const float HW = 4.2f, TE = 7.47f;
    struct Row {
      V3 c, l;
      float in, s;
    };
    auto pt = [&](int k) {
      k = std::clamp(k, 0, np - 1);
      return V3(t.pit[k].x, 0.012f, -t.pit[k].y);
    };
    auto row = [&](float q) {
      int i = std::clamp((int)q, 0, np - 2);
      float u = q - i;
      Row r;
      r.c = mix(pt(i), pt(i + 1), u);
      r.l = cross(V3(0, 1, 0), norm(mix(pt(i + 1) - pt(i - 1), pt(i + 2) - pt(i), u)));
      if (trackD(r.c + r.l) > trackD(r.c - r.l)) r.l = r.l * -1.f;
      r.s = q * 4;
      r.in = -1;
      if (trackD(r.c - r.l * HW) < TE) return r;
      r.in = HW * 2;
      if (trackD(r.c + r.l * HW) < TE) {
        float a = 0, b = HW * 2;
        for (int k = 0; k < 14; k++) {
          float m = (a + b) / 2;
          (trackD(r.c + r.l * (m - HW)) < TE ? b : a) = m;
        }
        r.in = a;
      }
      return r;
    }; // l points to the track, in: how much of the width is left, counted from the far side
    std::vector<Row> run;
    auto flush = [&] {
      const int NC = 6;
      uint32_t s = (uint32_t)w.ground.v.size();
      for (auto &r : run)
        for (int j = 0; j <= NC; j++) {
          float o = r.in * j / NC - HW;
          w.ground.v.push_back(vx(r.c + r.l * o, {0, 1, 0}, o, r.s, {0.46f, 0.46f, 0.47f}, 9));
        }
      for (size_t i = 0; i + 1 < run.size(); i++)
        for (int j = 0; j < NC; j++) {
          uint32_t a = s + (uint32_t)i * (NC + 1) + j;
          bool up = dot(cross(run[i].l, run[i + 1].c - run[i].c), V3(0, 1, 0)) < 0;
          for (uint32_t q : {a, a + (up ? 1u : NC + 2u), a + (up ? NC + 2u : 1u), a,
                             a + (up ? NC + 2u : NC + 1u), a + (up ? NC + 1u : NC + 2u)})
            w.ground.i.push_back(q);
        }
      run.clear();
    };
    float q0 = 0;
    bool on = false;
    for (float q = 0; q <= np - 1;) {
      Row r = row(q);
      if ((r.in >= 0) != on) {
        if (q > 0) {
          float a = q0, b = q;
          for (int k = 0; k < 14; k++) {
            float m = (a + b) / 2;
            ((row(m).in >= 0) == on ? a : b) = m;
          }
          Row e = row(on ? a : b);
          if (e.in >= 0) run.push_back(e);
        }
        on = !on;
        if (!on) flush();
      }
      if (r.in >= 0) run.push_back(r);
      q0 = q;
      q += trackD(r.c) < 24 ? 0.25f : 1.f;
    }
    if (run.size() > 1) flush();
  }
  auto addLamp = [&](V3 p, V3 at, V3 col, float range, float outer, float inner) {
    w.lamps.push_back({p, range, norm(at - p), cosf(outer), col, cosf(inner)});
  };
  w.cut();
  // ---------------------------------------------------------------- the edge of the track
  const float WL = 22;
  enum { CONC, ARMCO, TYRES, BLOCKS, NONE };
  auto wrapd = [&](int a, int b) {
    int d = abs(a - b) % n;
    return std::min(d, n - d);
  };
  std::vector<uint8_t> kind[2];
  std::vector<uint8_t> fen[2];
  std::vector<int8_t> brd[2];
  for (int q = 0; q < 2; q++) {
    int sd = q ? 1 : -1;
    kind[q].assign(n, CONC);
    fen[q].assign(n, 1);
    brd[q].assign(n, -1);
    for (int i = 0; i < n; i++) {
      bool out = corner[i] > 0.5f && (side[i] == 1) == (sd > 0);
      float g = hsh(i / 34 + q * 777, t.seed + 3);
      bool home = wrapd(i, 0) < 150 && fabsf(t.curv[i]) < 0.004f;
      int k = street ? CONC : home || g < 0.08f ? CONC : ARMCO;
      if (out) k = street ? (hsh(cid[i], t.seed + 21) < 0.6f ? BLOCKS : TYRES) : TYRES;
      if (pitNear(P(i, sd * WL, 0)) < 6.5f || pitNear(P(i + 1, sd * WL, 0)) < 6.5f) k = NONE;
      kind[q][i] = (uint8_t)k;
      fen[q][i] = k == NONE ? 0 : street || k != ARMCO || hsh(i / 34 + q * 777, t.seed + 4) < 0.35f;
    }
    int last = -1;
    for (int i = 0; i < n;) {
      int len_ = 10 + (int)(hsh(i, t.seed + 31 + q) * 26), who;
      do who = (int)(hsh(i, t.seed + 41 + q + last * 7) * 24) % 24;
      while (who == last && (last = -1, false));
      if (who == last) who = (who + 5) % 24;
      bool on = hsh(i, t.seed + 51 + q) < (street ? 0.66f : 0.24f) || wrapd(i, 0) < 90;
      if (wrapd(i, 0) < 24) who = 10 + (int)(hsh(i, 5) * 2);
      for (int k = 0; k < len_ && i < n; k++, i++) brd[q][i] = on ? (int8_t)who : -1;
      if (on) last = who;
      if (!on) continue;
      int gap = (int)(hsh(i, t.seed + 61) * 3);
      for (int k = 0; k < gap && i < n; k++, i++) brd[q][i] = -1;
    }
  }
  Mesh &M = w.solid;
  Mesh &T = w.thin;
  Col wt{1, 1, 1}, gal{0.98f, 0.99f, 1.0f};
  for (int q = 0; q < 2; q++) {
    int sd = q ? 1 : -1;
    for (int c0 = 0; c0 < n; c0 += 24) {
      int c1 = std::min(n, c0 + 24);
      auto strip = [&](Mesh &m, int i, float l0, float y0, float l1, float y1, float u0, float u1, float v0,
                       float v1, Col k, int id, int m1 = 0, int m2 = 0, float o0 = 0, float o1 = 0) {
        quad(m, P(i, sd * (l0 + o0), y0), P(i + 1, sd * (l0 + o1), y0), P(i + 1, sd * (l1 + o1), y1),
             P(i, sd * (l1 + o0), y1), u0, v0, u1, v1, k, id, m1, m2);
      };
      for (int i = c0; i < c1; i++) {
        int k = kind[q][i];
        if (k == NONE) continue;
        float s = t.s[i], e = s + t.spacing, back = WL + 0.33f;
        uint32_t hs = i * 2 + q;
        if (k == CONC) {
          float o = (hsh(hs, 7) - 0.5f) * 0.022f, y = 1.03f + (hsh(hs, 8) - 0.5f) * 0.014f;
          Col c{1, 1, 1};
          strip(M, i, WL, 0, WL, y - 0.035f, s, e, 0, y - 0.035f, c, 2, 1, 0, o, o);
          strip(M, i, WL, y - 0.035f, WL + 0.03f, y, s, e, y - 0.035f, y, c, 2, 1, 0, o, o);
          strip(M, i, WL + 0.03f, y, back, y, s, e, y, y + 0.3f, c, 2, 2, 0, o, o);
          strip(M, i, back, y, back, 0, s, e, y, 0, c, 2, 1, 0, o, o);
        } else if (k == ARMCO) {
          static const float PR[7][2] = {{0.075f, 0}, {0, 0.055f}, {0, 0.10f},     {0.07f, 0.155f},
                                         {0, 0.21f},  {0, 0.255f}, {0.075f, 0.31f}};
          for (int r = 0; r < 3; r++)
            for (int j = 0; j < 6; j++)
              strip(M, i, WL + PR[j][0], 0.10f + r * 0.325f + PR[j][1], WL + PR[j + 1][0],
                    0.10f + r * 0.325f + PR[j + 1][1], s, e, r + PR[j][1] / 0.31f, r + PR[j + 1][1] / 0.31f,
                    gal, 21);
        } else if (k == TYRES) {
          float o0 = (hsh(hs, 9) - 0.5f) * 0.07f, o1 = (hsh(hs + 2, 9) - 0.5f) * 0.07f,
                y0 = 1.07f + hsh(hs, 10) * 0.05f;
          bool belt = brd[q][i] >= 0 || hsh(cid[i] + 99, t.seed + q) < 0.7f;
          static const Col BC[4][2] = {{{0.64f, 0.19f, 0.18f}, {0.84f, 0.84f, 0.82f}},
                                       {{0.10f, 0.22f, 0.52f}, {0.84f, 0.84f, 0.82f}},
                                       {{0.13f, 0.13f, 0.13f}, {0.13f, 0.13f, 0.13f}},
                                       {{0.80f, 0.62f, 0.08f}, {0.13f, 0.13f, 0.13f}}};
          Col c = BC[brd[q][i] >= 0 ? 2 : (int)(hsh(cid[i], t.seed + 70) * 4) & 3][i & 1];
          if (belt) {
            strip(M, i, WL, 0.015f, WL - 0.02f, y0 * 0.55f, s, e, 0, y0 * 0.55f, c, 22, 0, 0, o0, o1);
            strip(M, i, WL - 0.02f, y0 * 0.55f, WL + 0.02f, y0, s, e, y0 * 0.55f, y0, c, 22, 0, 0, o0, o1);
          } else
            strip(M, i, WL, 0, WL, 1.0f, s / 1.8f, e / 1.8f, 1, 0, wt, 20, 6, 0, o0, o1);
          strip(M, i, WL + 0.02f, 1.0f, WL + 1.22f, 1.0f, s / 1.8f, e / 1.8f, 0, 0.6667f, wt, 20, 5);
          strip(M, i, WL + 1.3f, 0, WL + 1.3f, 1.12f, s, e, 0, 1.12f, wt, 2, 1);
          strip(M, i, WL + 1.3f, 1.12f, WL + 1.6f, 1.12f, s, e, 1.1f, 1.4f, wt, 2, 2);
          back = WL + 1.6f;
          strip(M, i, back, 1.12f, back, 0, s, e, 1.12f, 0, wt, 2, 1);
        } else {
          for (int b = 0; b < 2; b++) {
            float a0 = b * 0.5f, a1 = a0 + 0.5f;
            auto X = [&](float a, float l, float y) { return mix(P(i, sd * l, y), P(i + 1, sd * l, y), a); };
            static const Col BC[3] = {{0.64f, 0.19f, 0.18f}, {0.86f, 0.86f, 0.85f}, {0.08f, 0.20f, 0.50f}};
            Col c = BC[(i * 2 + b) % (hsh(cid[i], t.seed + 71) < 0.5f ? 2 : 3)];
            float y = 1.18f, r = 0.022f, g = 0.004f, o = (hsh(hs * 2 + b, 12) - 0.5f) * 0.05f, f0 = WL + o;
            quad(M, X(a0 + r, f0, 0.02f), X(a1 - r, f0, 0.02f), X(a1 - r, f0, y - 0.05f),
                 X(a0 + r, f0, y - 0.05f), 0.1f, 0, 1.9f, y - 0.05f, c, 22, 1);
            quad(M, X(a0 + g, f0 + 0.09f, 0.02f), X(a0 + r, f0, 0.02f), X(a0 + r, f0, y - 0.05f),
                 X(a0 + g, f0 + 0.09f, y - 0.05f), 0, 0, 0.1f, y - 0.05f, c, 22, 1);
            quad(M, X(a1 - r, f0, 0.02f), X(a1 - g, f0 + 0.09f, 0.02f), X(a1 - g, f0 + 0.09f, y - 0.05f),
                 X(a1 - r, f0, y - 0.05f), 1.9f, 0, 2.0f, y - 0.05f, c, 22, 1);
            quad(M, X(a0 + g, f0, y - 0.05f), X(a1 - g, f0, y - 0.05f), X(a1 - g, f0 + 0.08f, y),
                 X(a0 + g, f0 + 0.08f, y), 0, 0, 2, 0.1f, c, 22, 2);
            quad(M, X(a0 + g, f0 + 0.08f, y), X(a1 - g, f0 + 0.08f, y), X(a1 - g, f0 + 0.95f, y),
                 X(a0 + g, f0 + 0.95f, y), 0, 0, 2, 0.87f, c, 22, 2);
          }
          strip(M, i, WL + 1.0f, 0, WL + 1.0f, 1.12f, s, e, 0, 1.12f, wt, 2, 1);
          strip(M, i, WL + 1.0f, 1.12f, WL + 1.33f, 1.12f, s, e, 1.1f, 1.4f, wt, 2, 2);
          back = WL + 1.33f;
          strip(M, i, back, 1.12f, back, 0, s, e, 1.12f, 0, wt, 2, 1);
        }
        // advertising: printed sheets on walls and belts, larger boards on legs behind the steel rail
        int who = brd[q][i];
        float bh = hsh(i * 2 + q, t.seed + 61);
        if (who >= 0 && k != BLOCKS && (bh < 0.955f || wrapd(i, 0) < 90)) {
          int pn = 1 + (int)(bh * 250);
          float jy = (hsh(i, 62 + q) - 0.5f) * 0.05f, jl = (hsh(i, 64 + q) - 0.5f) * 0.05f;
          float u0 = s / 6.1f, u1 = e / 6.1f;
          if (sd < 0) {
            u0 = -u0;
            u1 = -u1;
          }
          float h1 = hsh(i, 66 + q), h2 = hsh(i, 68 + q), g0 = 0.004f + 0.012f * h1 * h1,
                g1 = 1 - 0.004f - 0.016f * h2 * h2, tl = (h1 - 0.5f) * (h2 < 0.14f ? 0.24f : 0.05f);
          auto hung = [&](float l0, float y0, float l1, float y1, float t, float v0, float v1, Col c, int id,
                          int m1, int m2) {
            auto X = [&](float g, float l, float y) {
              return mix(P(i, sd * l, y - t), P(i + 1, sd * l, y + t), g);
            };
            quad(M, X(g0, l0, y0), X(g1, l0, y0), X(g1, l1, y1), X(g0, l1, y1), mix(u0, u1, g0), v0,
                 mix(u0, u1, g1), v1, c, id, m1, m2);
          };
          if (k != ARMCO) {
            float l = WL - (k == TYRES ? 0.055f : 0.022f);
            hung(l, 0.045f + 0.03f * h2, l, 0.965f + 0.035f * h1, tl * 0.18f, 1, 0, wt, 10, who, pn);
          } else {
            u0 *= 0.86f;
            u1 *= 0.86f;
            hung(WL + 0.52f, 1.10f + jy, WL + 0.60f + jl * 2, 2.22f + jy, tl, 1, 0, wt, 10, who, pn);
            hung(WL + 0.56f, 1.10f + jy, WL + 0.64f + jl * 2, 2.22f + jy, tl, 0, 1.1f, {0.42f, 0.43f, 0.45f},
                 20, 3, 0);
          }
        }
        // closed ends where a wall stops or another kind begins
        if (k != ARMCO)
          for (int z = 0; z < 2; z++) {
            int a = i + z;
            if (kind[q][I(z ? i + 1 : i - 1)] == k) continue;
            auto cap = [&](float l0, float l1, float y, Col c, int id, int m1) {
              quadN(M, P(a, sd * l0, 0), P(a, sd * l1, 0), P(a, sd * l1, y), P(a, sd * l0, y),
                    fw(a) * (z ? 1.f : -1.f), 0, 0, l1 - l0, y, c, id, m1);
            };
            if (k == CONC)
              cap(WL, back, 1.02f, wt, 2, 0);
            else {
              float m = k == TYRES ? 1.3f : 1.0f;
              cap(WL, WL + m, k == TYRES ? 1.0f : 1.14f,
                  k == TYRES ? Col{0.13f, 0.13f, 0.13f} : Col{0.86f, 0.86f, 0.85f}, 22, k == TYRES ? 0 : 1);
              cap(WL + m, back, 1.12f, wt, 2, 0);
            }
          }
        // debris fence: posts every 4 m bent in at the top, fine mesh, steel ropes (drawn by the shader)
        if (fen[q][i]) {
          float F = back + 0.10f, y0 = k == ARMCO ? 0.5f : 0.98f;
          float vv = 0;
          static const float FB[4][2] = {{0, 0}, {0, 3.55f}, {-0.17f, 4.02f}, {-0.55f, 4.36f}};
          for (int j = 0; j < 3; j++) {
            float a0 = j ? FB[j][1] : y0, dl = FB[j + 1][0] - FB[j][0], dy = FB[j + 1][1] - a0,
                  L_ = sqrtf(dl * dl + dy * dy);
            strip(T, i, F + FB[j][0], a0, F + FB[j + 1][0], FB[j + 1][1], s, e, vv, vv + L_, wt, 3);
            vv += L_;
          }
        }
        // grass at the foot of the wall: single tufts, thick in some places and missing in others, every one
        // with its own size, lean and colour
        if (!street && k != NONE)
          for (int z = 0; z < 12; z++) {
            bool behind = z > 7;
            uint32_t s0 = (uint32_t)(i * 13 + z), sq = t.seed + 700 + q;
            float dn = vnoise(i * 0.17f + q * 40, 3.3f, t.seed + 9), h0 = hsh(s0, sq);
            if (h0 > 0.03f + 0.75f * smooth((dn - 0.45f) * 3.2f)) continue;
            float a1 = hsh(s0, sq + 2), a2 = hsh(s0, sq + 4), a3 = hsh(s0, sq + 6), a4 = hsh(s0, sq + 8),
                  a5 = hsh(s0, sq + 10), a6 = hsh(s0, sq + 12);
            float lat = sd * (behind ? back + 0.32f + 0.3f * a4 : WL - 0.03f - 0.16f * a4 * a4);
            V3 b0 = mix(P(i, lat, 0), P(i + 1, lat, 0), a1), f = fw(i), l = lf(i) * (float)sd;
            float wd2 = 0.10f + 0.55f * a2 * a2, hg = (0.05f + 0.22f * a3 * a3 * a3) * (behind ? 1.5f : 1.f),
                  u0 = a5 * 5, uw = wd2 * (0.9f + 0.9f * a6);
            V3 up = V3(0, hg, 0) + f * ((a5 - 0.5f) * 0.9f * hg) - l * (0.35f * a6 * hg);
            Col c = a6 < 0.55f   ? Col{0.62f + 0.10f * a2, 0.70f + 0.08f * a4, 0.66f}
                    : a6 < 0.85f ? Col{0.76f, 0.74f, 0.72f}
                                 : Col{0.96f, 0.86f, 0.80f};
            uint32_t v0 = (uint32_t)T.v.size();
            for (int j = 0; j < 3; j++) {
              V3 p = b0 + f * ((j - 1) * wd2 * (0.8f + 0.4f * a3));
              c.a = j == 1 ? 1.f : 0.f;
              T.v.push_back(vx(p - V3(0, 0.01f, 0), l * -1.f, u0 + (j - 1) * uw, 1, c, 25));
              T.v.push_back(vx(p + up, l * -1.f, u0 + (j - 1) * uw, 0, c, 25));
            }
            for (uint32_t o : {0u, 1u, 3u, 0u, 3u, 2u, 2u, 3u, 5u, 2u, 5u, 4u}) T.i.push_back(v0 + o);
          }
      }
      w.cut();
      for (int i = c0; i < c1; i++) {
        int k = kind[q][i];
        if (k == NONE) continue;
        V3 f = fw(i), l = lf(i) * (float)sd;
        float back = k == TYRES ? WL + 1.6f : k == BLOCKS ? WL + 1.33f : k == CONC ? WL + 0.33f : WL + 0.33f;
        Col st{0.60f, 0.61f, 0.63f};
        if (fen[q][i]) {
          for (int e = 0; e < 2; e++)
            if (!fen[q][I(i + e * 2 - 1)]) {
              V3 z = P(i + e, sd * (back + 0.17f), 0), g = f * (e ? -1.f : 1.f);
              beam(M, z, z + V3(0, 3.62f, 0), f, 0.07f, 0.07f, st, 20, 2);
              beam(M, z + V3(0, 2.9f, 0), z + g * 2.3f + V3(0, 0.1f, 0), l, 0.035f, 0.035f, st, 20, 2);
            }
          V3 b = P(i, sd * (back + 0.17f), 0);
          beam(M, b, b + V3(0, 3.55f, 0), f, 0.045f, 0.055f, st, 20, 2);
          Col tip = st;
          tip.a = 0.5f; /* casts no shadow */
          beam(M, b + V3(0, 3.55f, 0), b - l * 0.17f + V3(0, 4.02f, 0), f, 0.04f, 0.045f, tip, 20, 2);
          beam(M, b - l * 0.17f + V3(0, 4.02f, 0), b - l * 0.55f + V3(0, 4.36f, 0), f, 0.035f, 0.04f, tip, 20,
               2);
        }
        if (!street && fen[q][i] && brd[q][i] < 0 && hsh(i / 5 + q * 511, t.seed + 150) < 0.13f &&
            hsh(i, 151 + q) < 0.75f) {
          float lt = back + 0.03f, hh = 0.62f + 0.34f * hsh(i / 5, 152);
          cloth(M, mix(P(i, sd * lt, 0), P(i + 1, sd * lt, 0), 0.04f + 0.08f * hsh(i, 153)),
                mix(P(i, sd * lt, 0), P(i + 1, sd * lt, 0), 0.96f - 0.10f * hsh(i, 154)),
                (k == ARMCO ? 1.12f : 1.22f) + 0.25f * hsh(i, 155), hh, (int)(hsh(i / 5, 156 + q) * 24) % 24,
                i * 2 + q, sd < 0);
        } // now and then a banner on the fence
        if (k == ARMCO)
          for (int h = 0; h < 2; h++) {
            V3 b = mix(P(i, sd * (WL + 0.17f), 0), P(i + 1, sd * (WL + 0.17f), 0), h * 0.5f + 0.02f);
            beam(M, b, b + V3(0, 0.99f, 0), f, 0.032f, 0.06f, {0.45f, 0.455f, 0.46f}, 20, 2);
          }
        if (k == ARMCO && brd[q][i] >= 0) {
          V3 b = P(i, sd * (WL + 0.68f), 0);
          beam(M, b, b + V3(0, 2.2f, 0), f, 0.03f, 0.04f, st, 20, 2);
          beam(M, b + V3(0, 1.7f, 0), b + l * 0.8f, f, 0.025f, 0.03f, st, 20, 2);
        }
      }
      w.cut(330);
    }
  }
  // braking boards, on the outside of the corner they belong to
  for (int i = 0; i < n; i++)
    if (spd[i] > spd[I(i + 1)] + 0.05f && spd[I(i - 1)] <= spd[i] + 0.05f) {
      int e = i;
      while (spd[I(e + 1)] < spd[I(e)] - 0.02f && e - i < 120) e++;
      if (spd[i] - spd[I(e)] < 14) continue;
      int sd = load[I(e + 4)] > 0 ? -1 : 1, z = e - 3;
      const SignR SR[3] = {SG_D150, SG_D100, SG_D50};
      for (int j = 0; j < 3; j++) {
        int a = z - (int)((150 - j * 50) / t.spacing);
        int k = kind[sd > 0][I(a)];
        if (k == NONE) continue;
        bool up = k == ARMCO && brd[sd > 0][I(a)] >= 0;
        V3 c = P(a, sd * (WL - 0.02f), up ? 2.75f : 1.62f), l = lf(a) * (float)sd, f = fw(a),
           nn = norm(-f - l * 0.55f), r = cross(V3(0, 1, 0), nn);
        sign(M, c, r, {0, 1, 0}, 0.62f, 0.42f, SR[j]);
        quad(M, c - nn * 0.03f - r * 0.62f - V3(0, 0.42f, 0), c - nn * 0.03f + r * 0.62f - V3(0, 0.42f, 0),
             c - nn * 0.03f + r * 0.62f + V3(0, 0.42f, 0), c - nn * 0.03f - r * 0.62f + V3(0, 0.42f, 0), 0, 0,
             1, 1, {0.6f, 0.6f, 0.6f}, 20, 3);
        for (float o : {-0.4f, 0.4f})
          beam(M, c - nn * 0.06f + r * o - V3(0, 0.75f, 0), c - nn * 0.06f + r * o + V3(0, 0.35f, 0), r,
               0.02f, 0.02f, {0.6f, 0.6f, 0.62f}, 20, 2);
      }
    }
  // marshal posts with their light panels
  std::vector<V3> keep;
  {
    int num = 0;
    for (int i = 14; i < n - 6; i += (int)(196 / t.spacing)) {
      num++;
      int sd = fabsf(load[i]) > 0.15f ? (load[i] > 0 ? -1 : 1) : (num & 1 ? 1 : -1);
      if (kind[sd > 0][i] == NONE || pitNear(P(i, sd * 25.f, 0)) < 9) sd = -sd;
      if (kind[sd > 0][i] == NONE || pitNear(P(i, sd * 25.f, 0)) < 9) continue;
      int kk = kind[sd > 0][i];
      float off = kk == TYRES ? 1.35f : kk == BLOCKS ? 1.05f : 0;
      V3 f = fw(i), l = lf(i) * (float)sd, c = P(i, sd * (24.25f + off), 0);
      Col wh{0.70f + 0.07f * hsh(i, 88), 0.70f + 0.06f * hsh(i, 88), 0.67f}, org{0.74f, 0.31f, 0.10f},
          dk{0.35f, 0.36f, 0.38f};
      box(M, c, f, l, 1.5f, 0, 0.32f, 0.85f, {0.9f, 0.9f, 0.9f}, 2);
      box(M, c, f, l, 1.35f, 0.32f, 2.62f, 0.75f, wh, 20, 3);
      box(M, c - l * 0.25f, f, l, 1.55f, 2.62f, 2.74f, 1.15f, org, 20, 3);
      sign(M, c - l * 0.765f + V3(0, 1.55f, 0), f * (float)sd, {0, 1, 0}, 1.25f, 1.0f, SG_HUT);
      sign(M, c - f * 1.365f + V3(0, 1.4f, 0), l * -1.f, {0, 1, 0}, 0.45f, 1.0f, SG_DOOR);
      static const SignR NB[20] = {SG_N1,  SG_N2,  SG_N3,  SG_N4,  SG_N5,  SG_N6,  SG_N7,
                                   SG_N8,  SG_N9,  SG_N10, SG_N11, SG_N12, SG_N13, SG_N14,
                                   SG_N15, SG_N16, SG_N17, SG_N18, SG_N19, SG_N20};
      sign(M, c - l * 1.0f + V3(0, 3.12f, 0), f * (float)sd, {0, 1, 0}, 0.4f, 0.4f, NB[(num - 1) % 20]);
      box(M, c + f * 1.75f, f, l, 0.16f, 0, 0.62f, 0.16f, {0.55f, 0.08f, 0.07f}, 20, 3);
      {
        V3 q = c - l * 0.965f;
        box(M, q, f, l, 0.41f, 2.74f, 3.53f, 0.02f, {0.40f, 0.41f, 0.42f}, 20, 2);
        q = c + l * 0.80f + f * (0.9f * (hsh(i, 87) - 0.5f));
        box(M, q, f, l, 0.17f, 1.15f, 1.62f, 0.07f, {0.36f, 0.37f, 0.38f}, 20, 3);
        pole(M, q + V3(0, 1.62f, 0), q + V3(0, 2.62f, 0), 0.018f, 0.018f, 5, {0.2f, 0.2f, 0.2f}, 20, 2);
        pole(M, c + f * 1.1f + l * 0.7f + V3(0, 2.7f, 0), c + f * 1.12f + l * 0.7f + V3(0, 4.3f, 0), 0.014f,
             0.007f, 4, {0.3f, 0.3f, 0.3f}, 20, 2);
      }
      keep.push_back(c);
      for (int z = 0, m = 2 + (int)(hsh(i, 91) * 2.4f); z < m; z++) {
        static const int PO[] = {7, 1, 9, 3, 5, 10};
        float a = (z & 1 ? 1.f : -1.f) * (2.0f + 1.1f * hsh(i + z, 92) + (z > 1 ? 1.1f : 0));
        figure(M, c + f * a - l * (0.05f + 0.55f * hsh(i + z, 93)),
               norm(-l + f * (hsh(i + z, 95) * 2.8f - 1.4f)), PO[(int)(hsh(i + z, 96) * 6) % 6],
               {0.93f, 0.40f + 0.06f * hsh(i + z, 97), 0.08f}, true);
      }
      for (int z = 0; z < 2; z++) {
        V3 g = P(i + (z ? -1 : 2), sd * (WL + 0.42f + off), 0), nn = norm(f * (z ? -1.f : -1.f) - l * 0.7f),
           r = cross(V3(0, 1, 0), nn);
        if (z) continue;
        pole(M, g, g + V3(0, 3.1f, 0), 0.045f, 0.045f, 6, {0.55f, 0.56f, 0.58f}, 20, 2);
        V3 p = g + nn * 0.16f + V3(0, 2.55f, 0);
        sign(M, p, r, {0, 1, 0}, 0.68f, 0.46f, SG_LIGHT);
        box(M, p - nn * 0.09f, r, nn, 0.72f, 2.05f, 3.05f, 0.07f, {0.10f, 0.10f, 0.11f}, 20, 3);
      }
    }
  }
  w.cut(600);
  // a small lamp body that is dark by day
  auto lit7 = [&](V3 c, V3 f, V3 l, float hx, float y0, float y1, float hz, Col k, int e) {
    box(M, c, f, l, hx, y0, y1, hz, k, 7, e);
    for (size_t q = M.v.size() - 24; q < M.v.size(); q++) M.v[q].m[2] = 1;
  };
  // share of its light a floodlight lays on the ground under p; the same sum as flood() in common.hlsli
  auto flood = [](const LampG &l, V3 p) {
    V3 d = l.pos - p;
    float t = l.pos.y / std::max(d.y, 0.5f), X = -(d.x * l.dir.x + d.z * l.dir.z) * t,
          Z = (d.z * l.dir.x - d.x * l.dir.z) * t, c = cosf(std::min(fabsf(Z) / l.ci, 1.f) * 1.5708f);
    return smooth(sat((X + 2.5f) / 4.5f)) * smooth(sat((53 - X) / 17)) * c * c;
  };
  // one floodlight: glass over a bright reflector, a frame around it, a tapered body with a box at the back
  // and the bracket it hangs in. c middle of the glass, f along the bar, up across it, dn where it looks
  auto lampHead = [&](V3 c, V3 f, V3 up, V3 dn, float hw, float hh, int id2) {
    V3 a = c - f * hw - up * hh, q = c + f * hw - up * hh, d = up * (hh * 2);
    quad(M, a, q, q + d, a + d, 0, 0, 1, 1, {1, 0.95f, 0.86f}, 7, 255);
    if (id2)
      for (size_t j = M.v.size() - 4; j < M.v.size(); j++) M.v[j].m[2] = 1;
    V3 e = dn * -(hh * 1.05f);
    Col hs{0.22f, 0.23f, 0.24f}, fr{0.34f, 0.35f, 0.36f};
    float sx = hw * 0.42f, sy = hh * 0.40f;
    V3 a2 = a + e + f * sx + up * sy, q2 = q + e - f * sx + up * sy, d2 = up * (hh * 2 - sy * 2);
    quad(M, a, q, q2, a2, 0, 0, 1, 1, hs, 4);
    quad(M, a + d, q + d, q2 + d2, a2 + d2, 0, 0, 1, 1, hs, 4);
    quad(M, a, a + d, a2 + d2, a2, 0, 0, 1, 1, hs, 4);
    quad(M, q, q + d, q2 + d2, q2, 0, 0, 1, 1, hs, 4);
    quad(M, a2, q2, q2 + d2, a2 + d2, 0, 0, 1, 1, hs, 4);
    for (float z : {-1.f, 1.f}) {
      beam(M, c - f * (hw + 0.012f) + up * (z * hh) + dn * 0.012f,
           c + f * (hw + 0.012f) + up * (z * hh) + dn * 0.012f, up, 0.014f, 0.016f, fr, 20, 2);
      beam(M, c + f * (z * hw) - up * hh + dn * 0.012f, c + f * (z * hw) + up * hh + dn * 0.012f, f, 0.014f,
           0.016f, fr, 20, 2);
      beam(M, c + f * (z * (hw + 0.035f)) + e * 0.35f,
           c + f * (z * (hw + 0.035f)) + e * 0.55f + up * (hh + 0.10f), f, 0.007f, 0.022f, fr, 20, 2);
    }
    pole(M, c + e * 0.95f, c + e * 1.55f, hh * 0.44f, hh * 0.36f, 7, fr, 20, 2);
    quadN(M, c + e * 1.55f - f * (hh * 0.25f) - up * (hh * 0.25f),
          c + e * 1.55f + f * (hh * 0.25f) - up * (hh * 0.25f),
          c + e * 1.55f + f * (hh * 0.25f) + up * (hh * 0.25f),
          c + e * 1.55f - f * (hh * 0.25f) + up * (hh * 0.25f), dn * -1.f, 0, 0, 1, 1, hs, 4);
  };
  // floodlight masts
  int step = std::max(8, (int)(52 / t.spacing));
  int alt = 0;
  V3 lastTop[2];
  int lastI[2] = {-999, -999};
  for (int i = 6; i < n - 4; i += step) {
    float sd = (alt++ & 1) ? 1.f : -1.f;
    auto off = [&](float q) {
      int k = kind[q > 0][i];
      return 23.95f + (k == TYRES ? 1.35f : k == BLOCKS ? 1.05f : 0);
    };
    V3 b = P(i, sd * off(sd), 0);
    if (pitNear(b) < 7) {
      sd = -sd;
      b = P(i, sd * off(sd), 0);
    }
    int at;
    if (near2(b, &at) < 22.8f) continue;
    bool hut = false;
    for (auto &m : keep)
      if (len(m - b) < 3.2f) hut = true;
    if (hut) b = b + fw(i) * 4.5f;
    V3 l = lf(i) * sd, f = fw(i);
    float H = 19;
    Col gs{0.62f, 0.64f, 0.66f};
    box(M, b, f, l, 0.45f, 0, 0.42f, 0.45f, {0.9f, 0.9f, 0.9f}, 2);
    pole(M, b + V3(0, 0.4f, 0), b + V3(0, H, 0), 0.20f, 0.10f, 8, gs, 20, 2);
    V3 hd = b + V3(0, H, 0) - l * 1.1f;
    V3 dn = norm(-l * 1.0f + V3(0, -1.0f, 0)), up = norm(cross(f, dn));
    if (up.y < 0) up = -up;
    beam(M, b + V3(0, H - 0.25f, 0), hd + V3(0, 0.25f, 0), f, 0.05f, 0.05f, gs, 20, 2);
    beam(M, b + V3(0, H - 1.6f, 0), hd - V3(0, 0.2f, 0), f, 0.035f, 0.035f, gs, 20, 2);
    for (float z : {-0.34f, 0.34f})
      beam(M, hd - f * 1.75f + up * z - dn * 0.12f, hd + f * 1.75f + up * z - dn * 0.12f, up, 0.04f, 0.04f,
           gs, 20, 2);
    for (int r = 0; r < 2; r++)
      for (int k = -2; k <= 2; k++) {
        V3 c = hd + f * (k * 0.72f) + up * (r ? 0.36f : -0.36f);
        float tw = (hsh(i * 31 + r * 5 + k, 411) - 0.5f) * 0.10f;
        V3 d1 = norm(dn + f * tw);
        lampHead(c, norm(f - d1 * dot(f, d1)), up, d1, 0.27f, 0.24f, 0);
      }
    /* small platform with a rail for whoever changes the lamps, a box with the switches, the cable down the
     * mast */
    {
      V3 pc = b + V3(0, H - 1.35f, 0) + l * 0.05f;
      Col dk{0.40f, 0.41f, 0.42f};
      box(M, pc, f, l, 0.62f, -0.03f, 0.02f, 0.42f, dk, 20, 2);
      for (float z : {-0.60f, 0.60f})
        for (float y : {-0.40f, 0.40f})
          beam(M, pc + f * z + l * y, pc + f * z + l * y + V3(0, 1.0f, 0), f, 0.014f, 0.014f, gs, 20, 2);
      for (float h : {0.52f, 1.0f}) {
        beam(M, pc - f * 0.60f + l * 0.40f + V3(0, h, 0), pc + f * 0.60f + l * 0.40f + V3(0, h, 0), l, 0.012f,
             0.012f, gs, 20, 2);
        for (float z : {-0.60f, 0.60f})
          beam(M, pc + f * z - l * 0.40f + V3(0, h, 0), pc + f * z + l * 0.40f + V3(0, h, 0), f, 0.012f,
               0.012f, gs, 20, 2);
      }
      box(M, b + f * 0.24f, f, l, 0.13f, 1.25f, 1.80f, 0.10f, {0.50f, 0.51f, 0.50f}, 20, 3);
      pole(M, b + f * 0.215f + V3(0, 1.8f, 0), b + f * 0.115f + V3(0, H - 1.4f, 0), 0.016f, 0.016f, 4,
           {0.14f, 0.14f, 0.14f}, 4);
      for (int z = 0; z < 26; z++) {
        V3 r0 = b - f * (0.20f - 0.10f * (3.2f + z * 0.55f) / H) + V3(0, 3.2f + z * 0.55f, 0);
        beam(M, r0 - l * 0.13f, r0 + l * 0.13f, f, 0.010f, 0.010f, gs, 20, 2);
      }
    }
    w.lamps.push_back({hd, 115, -l, -2, V3(1, 0.975f, 0.945f), 58});
    if (alt % 3 == 0) lit7(b, f, l, 0.07f, H + 0.05f, H + 0.19f, 0.07f, {1, 0.10f, 0.06f}, 90);
    keep.push_back(b);
    {
      int z = sd > 0;
      V3 top = b + V3(0, H - 4.5f, 0);
      if (i - lastI[z] <= step * 2 + 1 && fabsf(load[i]) < 0.35f) {
        V3 pv = lastTop[z];
        float L_ = len(top - pv);
        for (int k = 1; k <= 10; k++) {
          float u = k / 10.f;
          V3 p = mix(lastTop[z], top, u) - V3(0, 4 * u * (1 - u) * L_ * 0.028f, 0);
          wire(T, pv, p, 0.014f, {0.10f, 0.10f, 0.10f});
          pv = p;
        }
      }
      lastTop[z] = top;
      lastI[z] = i;
    }
  }
  w.cut();
  if (pl > 0) {
    float hb = pl / std::max(1.f, (float)t.boxes.size() - 1) / 2;
    Col gs{0.50f, 0.51f, 0.52f};
    for (float a = -24; a < pl + 30; a += 32) {
      bool roof = a > -hb && a < pl + hb;
      V3 b = pa + pf * a + po * (roof ? 6.6f : 5.1f);
      const float H = 9.6f;
      if (roof) {
        box(M, b, pf, po, 0.16f, 4.9f, 5.42f, 0.16f, gs, 20, 2);
        pole(M, b + V3(0, 4.9f, 0), b + V3(0, H, 0), 0.075f, 0.06f, 6, gs, 20, 2);
        for (float z : {-1.f, 1.f})
          beam(M, b + pf * (z * 0.95f) + po * 0.5f + V3(0, 5.35f, 0), b + V3(0, 7.3f, 0), po, 0.025f, 0.025f,
               gs, 20, 2);
        beam(M, b + po * 1.5f + V3(0, 5.6f, 0), b + V3(0, 7.6f, 0), pf, 0.025f, 0.025f, gs, 20, 2);
      } else {
        box(M, b, pf, po, 0.3f, 0, 0.35f, 0.3f, {0.9f, 0.9f, 0.9f}, 2);
        pole(M, b, b + V3(0, H, 0), 0.10f, 0.06f, 8, gs, 20, 2);
      }
      beam(M, b - pf * 1.25f + V3(0, H - 0.02f, 0), b + pf * 1.25f + V3(0, H - 0.02f, 0), po, 0.035f, 0.035f,
           gs, 20, 2);
      {
        V3 dn = norm(po * -1.f + V3(0, -0.75f, 0)), up = norm(cross(pf, dn));
        if (up.y < 0) up = -up;
        for (float z : {-0.90f, -0.30f, 0.30f, 0.90f})
          lampHead(b + pf * z - po * 0.10f + V3(0, H + 0.24f, 0), pf, up, dn, 0.23f, 0.19f, 1);
      }
      w.lamps.push_back({b + V3(0, H + 0.2f, 0), 100, -po, -2, V3(1, 0.975f, 0.945f), 64});
    }
  } // on the roof of the pits; beyond its ends they stand on the ground
  // aim them: strengths that light the track and the pit lane evenly from end to end, found step by step
  {
    size_t nl = w.lamps.size();
    std::vector<std::vector<std::pair<int, float>>> s;
    std::vector<V3> at;
    for (int i = 0; i < n; i++)
      for (float o : {-5.f, 5.f}) at.push_back(P(i, o, 0));
    for (auto &q : t.pit) at.push_back(V3(q.x, 0, -q.y));
    for (float a = 0; a < pl; a += 4) at.push_back(pa + pf * a);
    for (V3 p : at) {
      s.push_back({});
      for (size_t k = 0; k < nl; k++)
        if (len(w.lamps[k].pos - p) < 115) {
          float e = flood(w.lamps[k], p);
          if (e > 0.001f) s.back().push_back({(int)k, e});
        }
    }
    std::vector<float> g(nl, 0.5f), a, b;
    for (int it = 0; it < 80; it++) {
      a.assign(nl, 1e-6f);
      b = a;
      for (auto &q : s) {
        float e = 1e-3f;
        for (auto &x : q) e += g[x.first] * x.second;
        for (auto &x : q) {
          a[x.first] += x.second / e;
          b[x.first] += x.second;
        }
      }
      for (size_t k = 0; k < nl; k++) g[k] = clampf(g[k] * a[k] / b[k], 0.05f, 3);
    }
    for (size_t k = 0; k < nl; k++) w.lamps[k].col = w.lamps[k].col * (g[k] * 6.2f);
  }
  buildStructures(t, w, keep); // stands, pit building, paddock, bridge, screens, town or farmland
  // street lamps on the service roads behind the fences: sodium, warm and cold ones by district
  for (int q = 0; q < 2; q++)
    for (int i = 3 + q * 3; i < n; i += std::max(2, (int)(26 / t.spacing))) {
      uint32_t hs = i * 2 + q;
      if (hsh(hs, 90) > (street ? 0.88f : 0.35f)) continue;
      float sd = q ? 1.f : -1.f, o = street ? 31.2f : 37;
      V3 b = P(i, sd * o, 0), l = lf(i) * sd, f = fw(i);
      if (near2(b) < o - 1.5f || pitNear(b) < 13 || onStructure(w, b, 0.7f)) continue;
      bool bad = false;
      for (auto &m : keep)
        if (len(m - b) < 2.5f) bad = true;
      if (bad) continue;
      float d = hsh(i / 26 + q * 77, t.seed + 80);
      Col c = d < 0.4f ? Col{1, 0.66f, 0.30f} : d < 0.72f ? Col{1, 0.86f, 0.68f} : Col{0.90f, 0.96f, 1};
      pole(M, b, b + V3(0, 7.6f, 0), 0.075f, 0.05f, 6, {0.30f, 0.31f, 0.32f}, 20, 2);
      V3 h = b + l * 1.0f;
      beam(M, b + V3(0, 7.55f, 0), h + V3(0, 7.7f, 0), f, 0.03f, 0.03f, {0.30f, 0.31f, 0.32f}, 20, 2);
      box(M, h, f, l, 0.17f, 7.70f, 7.76f, 0.36f, {0.22f, 0.23f, 0.24f}, 4);
      lit7(h, f, l, 0.15f, 7.60f, 7.70f, 0.32f, c, 150);
      w.lamps.push_back({h + V3(0, 7.5f, 0), -26, V3(0, -1, 0), cosf(1.42f),
                         V3(powf(c.r, 2.2f), powf(c.g, 2.2f), powf(c.b, 2.2f)) * 13, cosf(0.9f)});
    }
  w.cut();
  // people and things that belong to the circuit: photographers outside the corners, cones, service vans on
  // the road behind the walls
  for (int i = 0; i < n; i++) {
    int q = side[i] == 1;
    int sd = q ? 1 : -1;
    if (corner[i] < 0.5f || kind[q][i] == NONE) continue;
    float h = hsh(i * 3 + 1, t.seed + 81);
    float back = kind[q][i] == TYRES ? 1.6f : kind[q][i] == BLOCKS ? 1.33f : 0.33f;
    V3 f = fw(i), l = lf(i) * (float)sd;
    if (h < 0.17f) {
      V3 p = P(i, sd * (WL + back + 0.75f), 0) + f * (h * 12);
      if (!onStructure(w, p, 0.3f) && near2(p) > 22.5f) {
        static const Col PD[] = {{0.80f, 0.86f, 0.20f}, {0.85f, 0.85f, 0.84f}, {0.16f, 0.17f, 0.20f},
                                 {0.22f, 0.24f, 0.30f}, {0.45f, 0.47f, 0.50f}, {0.30f, 0.34f, 0.24f},
                                 {0.14f, 0.20f, 0.38f}, {0.52f, 0.44f, 0.34f}};
        static const int PP[] = {2, 6, 6, 1, 11, 2}, PC[] = {7, 1, 3, 9, 11};
        auto X = [&](int k) { return hsh(i * 5 + k, t.seed + 95); };
        figure(M, p + l * (0.7f * X(0)), norm(-l + f * (X(1) * 1.4f - 0.7f)), PP[(int)(X(2) * 6) % 6],
               PD[(int)(X(3) * 8) & 7]);
        if (X(10) < 0.4f)
          figure(M, p - f * (0.7f + 1.1f * X(11)) + l * (0.6f * X(12)), norm(-l + f * (X(13) * 1.6f - 0.8f)),
                 PP[(int)(X(14) * 6) % 6], PD[(int)(X(15) * 8) & 7]);
        if (X(4) < 0.45f)
          figure(M, p + f * (0.8f + 0.9f * X(5)) + l * (0.5f * X(6)), norm(-l + f * (X(7) * 2 - 1)),
                 PC[(int)(X(8) * 5) % 5], PD[(int)(X(9) * 8) & 7]);
      }
    } else if (h > 0.965f)
      for (int k = 0, m = 1 + (int)(hsh(i, 71) * 4); k < m; k++)
        cone(M, P(i, sd * (WL - 0.7f - 1.1f * hsh(i + k, 72)), 0) + f * (k * 0.9f + 1.5f * hsh(i + k, 73)),
             i * 8 + k);
  }
  for (int i = 5, st = std::max(3, (int)(41 / t.spacing)); i < n; i += st) {
    auto X = [&](int j) { return hsh(i * 11 + j, t.seed + 160); };
    int q = X(0) < 0.5f, sd = q ? 1 : -1, a = I(i + (int)(X(1) * st * 0.7f));
    if (X(2) > 0.5f || kind[q][a] == NONE) continue;
    float back = kind[q][a] == TYRES ? 1.6f : kind[q][a] == BLOCKS ? 1.33f : 0.33f;
    V3 f = fw(a), l = lf(a) * (float)sd, p = P(a, sd * (WL + back + 0.65f), 0);
    if (onStructure(w, p, 0.4f) || near2(p) < 22.4f || pitNear(p) < 6) continue;
    bool no = false;
    for (auto &m : keep)
      if (len(V3(m.x - p.x, 0, m.z - p.z)) < 6.5f) no = true;
    if (no) continue;
    static const int PM[] = {1, 7, 9, 5, 3, 11, 10, 0};
    for (int z = 0, m = 1 + (int)(X(3) * 2.7f); z < m; z++) {
      float s = X(20 + z) * 2 - 1;
      figure(M, p + f * (z ? (z & 1 ? 1.1f : -1.0f) + 0.6f * s : 0) + l * (0.55f * X(24 + z)),
             norm(-l + f * (z ? (z & 1 ? -1.f : 1.f) * X(28 + z) * 1.4f : s * 0.5f)),
             PM[(int)(X(32 + z) * 8) & 7],
             X(36 + z) < 0.72f  ? Col{0.90f, 0.38f + 0.08f * X(40 + z), 0.08f}
             : X(36 + z) < 0.9f ? Col{0.74f, 0.80f, 0.22f}
                                : Col{0.80f, 0.80f, 0.78f},
             true);
    }
  } // marshals along the rail between the posts
  {
    int num = 0;
    for (int i = 30; i < n; i += (int)(268 / t.spacing)) {
      num++;
      for (int tr = 0; tr < 8; tr++) {
        int a = I(i + tr * 5), sd = (num + tr) & 1 ? 1 : -1;
        V3 p = P(a, sd * 26.3f, w.height(P(a, sd * 26.3f, 0).x, P(a, sd * 26.3f, 0).z) + 0.06f),
           f = fw(a) * (hsh(i, 83) < 0.5f ? 1.f : -1.f);
        if (near2(p) < 25.6f || pitNear(p) < 12 || onStructure(w, p, 3.4f) ||
            onStructure(w, p + f * 2.5f, 1.4f) || onStructure(w, p - f * 2.5f, 1.4f))
          continue;
        bool no = false;
        for (auto &m : keep)
          if (len(V3(m.x - p.x, 0, m.z - p.z)) < 5.5f) no = true;
        if (no) continue;
        static const Col VC[] = {
            {0.86f, 0.86f, 0.84f}, {0.60f, 0.62f, 0.64f}, {0.80f, 0.79f, 0.74f}, {0.20f, 0.27f, 0.36f}};
        {
          int vn = num % 6;
          static const int VB[] = {9, 12, 3, 13, 2, 8}, VW[] = {0, 3, 2, 0, 3, 1};
          van(M, p, f, VC[VW[vn]], VB[vn], (num * 5 + 3) % 24);
        }
        figure(M, p - f * 3.4f + lf(a) * 0.4f, norm(-lf(a) * (float)sd + f * 0.3f), hsh(i, 86) < 0.5f ? 1 : 7,
               {0.93f, 0.42f, 0.08f}, true);
        for (int k = 0; k < 2; k++)
          cone(M,
               p + f * (3.5f + k * 1.1f + 0.8f * hsh(i + k, 74)) -
                   lf(a) * (sd * (0.3f + 0.8f * hsh(i + k, 75))),
               i * 8 + k);
        break;
      }
    }
  }
  w.cut();
  buildPeople(w);
  folk_ = nullptr;
  // trackside TV cameras
  for (int i = 8, k = 0; i < n; i += std::max(1, (int)(118 / t.spacing)), k++) {
    float c = 0;
    for (int q = -8; q < 16; q++) c += t.curv[I(i + q)];
    int sd = fabsf(c) > 0.03f ? (c > 0 ? -1 : 1) : (k & 1 ? 1 : -1);
    static const float Hh[] = {3.4f, 6.4f, 1.7f, 10.5f, 2.6f};
    float h = Hh[k % 5];
    auto clear = [&](V3 p) {
      for (auto &m : keep) {
        V3 d = m - p;
        d.y = 0;
        if (dot(d, d) < 17 * 17) return false;
      }
      return true;
    };
    int at = i;
    for (int q = 0; q < 7; q++) {
      at = i + (q & 1 ? -1 : 1) * (q + 1) / 2 * 2;
      if (clear(P(at, sd * 23.f, 0))) break;
    }
    w.tv.push_back({P(at, sd * (h > 4.4f ? 24.f : 19.5f), h), I(at)});
  }
  // woods that come down to the fence, open meadows between them. Nothing grows in the way of a TV camera
  auto view = [&](V3 p, float r) {
    for (auto &c : w.tv) {
      V3 d = p - c.p;
      d.y = 0;
      float dd = dot(d, d);
      if (dd < 100) return true;
      if (dd > 130 * 130) continue;
      for (int q = -36; q <= 36; q += 3) {
        V3 e = P(c.i + q, 0, 0) - c.p;
        e.y = 0;
        float l2 = dot(e, e);
        if (l2 > 170 * 170) continue;
        float u = dot(d, e) / l2;
        if (u > 0 && u < 1 && len(d - e * u) < r) return true;
      }
    }
    return false;
  };
  // woods: closed patches with a rim of low, leaning and young trees and a skirt of bushes, tall trees
  // behind, single old ones in the meadows, round pieces of wood far off
  const float ph = R(0, 100);
  auto woodAt = [&](float x, float z, float d) {
    return vnoise(x / 240 + ph, z / 240, 5) * 0.56f + vnoise(x / 92, z / 92 + ph, 6) * 0.30f +
           vnoise(x / 30, z / 30, 7) * 0.14f - 0.505f + 0.055f * smooth((150 - d) / 110);
  }; // above 0 inside a wood
  {
    auto rim = [&](V3 p, float d, V3 &out, int at = -1) {
      float v = woodAt(p.x, p.z, d), gx = (woodAt(p.x + 5, p.z, d) - woodAt(p.x - 5, p.z, d)) / 10,
            gz = (woodAt(p.x, p.z + 5, d) - woodAt(p.x, p.z - 5, d)) / 10, g = sqrtf(gx * gx + gz * gz);
      out = V3(-gx, 0, -gz) * (1 / std::max(g, 1e-6f));
      v /= std::max(g, 0.0022f);
      if (v > 0 && at >= 0 && d - 33 < v) {
        v = d - 33;
        out = norm(V3(t.c[at].x - p.x, 0, -t.c[at].y - p.z));
      }
      return v;
    }; // about how many metres inside; the clearing of the circuit has a rim too
    enum { OAK, LIME, ASH, MAPLE, SPRUCE, BIRCH, TALL, PINE, EDGE, BUSH, LOW, WOOD, MIXED, FIRS };
    auto pick = [&](std::initializer_list<std::pair<int, float>> l) {
      float q = R(0, 1);
      for (auto &e : l) {
        if (q < e.second) return e.first;
        q -= e.second;
      }
      return l.begin()->first;
    };
    auto grow = [&](V3 p, int kind, float h, float deep, float yaw) {
      float u = fabsf(sinf(p.x * 12.9898f + p.z * 78.233f)) * 437.58f;
      u -= floorf(u);
      if (kind == BIRCH && vnoise(p.x / 26, p.z / 26, 15) < 0.54f) kind = h < 9 ? EDGE : TALL;
      if (kind == BIRCH) h = std::min(h * 0.95f, 17.5f); /* birches stand in groups */
      bool open = deep > 0.03f && vnoise(p.x / 31, p.z / 31, 16) < 0.40f;
      if (deep > 0.9f && u < (open ? 0.7f : 0.45f) && (kind < SPRUCE || kind == TALL)) {
        kind = EDGE;
        h *= 0.8f;
      } else if (open && deep <= 0.9f) {
        if (kind == BUSH || kind == LOW)
          return;
        else if ((kind == EDGE || kind == MAPLE) && h > 5) {
          kind = u < 0.4f ? PINE : TALL;
          h = h * 1.3f + 2;
        }
      } /* here and there the wood is open below: a few rows of trunks, and behind them, 12 m in, dark leaves
           down to the ground. They also end the look through the wood, which would cost a lot */
      if (kind == BUSH || kind == LOW) {
        if (u < 0.12f) {
          kind = u < 0.08f ? EDGE : MAPLE;
          h = 3.2f + 24 * u;
        } else
          h = std::min(h * (0.45f + 1.25f * u), 4.4f);
      } /* no two bushes in a row alike: young trees, low scrub and tall shrubs */
      w.trees.push_back({p.x, w.height(p.x, p.z) - 0.04f * h, p.z, 0, yaw, h, R(0, 1),
                         kind + (deep > 1.5f ? 0.96f : 0.9f * sat(deep))});
    };
    auto free = [&](V3 p, float d, float clear, float r) {
      if (d < clear || pitNear(p) < 30 || (d < 62 && view(p, r))) return false;
      V3 q = p - pa;
      float a = dot(q, pf), b = dot(q, po);
      if (pl > 0 && a > -40 && a < pl + 40 && b > -12 && b < 120) return false;
      return !onStructure(w, p, 2.6f) && !onLane(w, p);
    };
    auto firs = [&](V3 p) {
      return vnoise(p.x / 190, p.z / 190, 8) * 0.8f + vnoise(p.x / 50, p.z / 50, 9) * 0.2f;
    };
    const float bx0 = x0 - 330, bx1 = x1 + 330, bz0 = z0 - 330, bz1 = z1 + 330, G = 5.2f;
    const float rare = street ? 0.12f : 1.f;
    for (float z = bz0; z < bz1; z += G)
      for (float x = bx0; x < bx1; x += G) {
        V3 p(x + R(-2.3f, 2.3f), 0, z + R(-2.3f, 2.3f));
        if (R(0, 1) > rare) continue;
        int at;
        float d = near2(p, &at);
        if (d < 31) continue;
        V3 o;
        float v = rim(p, d, o, at), fr = firs(p), out = atan2f(o.z, o.x) + R(-0.7f, 0.7f), any = R(0, 6.28f);
        if (v < -9) continue;
        if (v < 0) {
          if (R(0, 1) < 0.05f && free(p, d, 32, 2.5f))
            grow(p, pick({{BIRCH, 0.35f}, {MAPLE, 0.35f}, {EDGE, 0.3f}}), R(2, 6), 0, any);
          continue;
        }
        if (v < R(4, 9)) {
          if (R(0, 1) < 0.16f || !free(p, d, 33, 4.5f)) continue;
          int k = fr > 0.6f
                      ? pick({{SPRUCE, 0.45f}, {EDGE, 0.25f}, {BIRCH, 0.2f}, {MAPLE, 0.1f}})
                      : pick({{EDGE, 0.44f}, {MAPLE, 0.2f}, {OAK, 0.12f}, {BIRCH, 0.14f}, {LIME, 0.1f}});
          grow(p, k, R(6, 11) + 5 * vnoise(p.x / 40, p.z / 40, 11) + (k == SPRUCE ? 3 : 0),
               0.35f * smooth(v / 9), k == EDGE ? out : any);
          continue;
        }
        bool in = v > 24 && d > 78;
        if (in && R(0, 1) < (fr > 0.6f ? 0.22f : 0.45f)) continue;
        if (!free(p, d, 34, 5.5f)) continue;
        int k = fr > 0.6f ? pick({{SPRUCE, 0.78f}, {PINE, 0.17f}, {BIRCH, 0.05f}})
                : vnoise(p.x / 45, p.z / 45, 12) > 0.74f ? pick({{BIRCH, 0.6f}, {PINE, 0.25f}, {ASH, 0.15f}})
                                                         : pick({{TALL, 0.40f},
                                                                 {ASH, 0.17f},
                                                                 {LIME, 0.17f},
                                                                 {OAK, 0.14f},
                                                                 {SPRUCE, 0.07f},
                                                                 {BIRCH, 0.05f}});
        grow(p, k, clampf(13 + 9.5f * vnoise(p.x / 70, p.z / 70, 13) + R(-2, 3) + (in ? 2 : 0), 11, 26),
             in ? 2 : smooth((v - 1) / 13), any);
        if (!in && R(0, 1) < 0.2f)
          grow(p + V3(R(-2, 2), 0, R(-2, 2)), pick({{MAPLE, 0.5f}, {BUSH, 0.5f}}), R(2, 5), smooth(v / 9),
               any);
      }
    for (float z = bz0; z < bz1; z += 3.4f)
      for (float x = bx0; x < bx1; x += 3.4f) {
        V3 p(x + R(-1.6f, 1.6f), 0, z + R(-1.6f, 1.6f));
        if (R(0, 1) > rare) continue;
        float d0 = woodAt(p.x, p.z, 60);
        if (d0 < -0.05f) continue;
        int at;
        float d = near2(p, &at);
        if (d < 30.6f || d > 240 || (d0 > 0.09f && d > 40)) continue;
        V3 o;
        float v = rim(p, d, o, at);
        if (v < -3.5f || v > 5 || vnoise(p.x / 13, p.z / 13, 14) < 0.36f || !free(p, d, 30.6f, 1.5f))
          continue;
        bool low = R(0, 1) < (v < 0 ? 0.7f : 0.35f);
        grow(p, low ? LOW : BUSH, low ? R(0.7f, 1.6f) : R(1.5f, 3.4f) * mix(0.7f, 1.1f, sat(v / 4)), 0.1f,
             R(0, 6.28f));
      }
    for (float z = bz0; z < bz1; z += 27)
      for (float x = bx0; x < bx1; x += 27) {
        V3 p(x + R(-12, 12), 0, z + R(-12, 12)), o;
        float d = near2(p), q = R(0, 1);
        if (q > 0.19f * rare || d < 33 || rim(p, d, o) > -14) continue;
        if (q < 0.07f) {
          if (free(p, d, 36, 7))
            grow(p, pick({{OAK, 0.5f}, {LIME, 0.25f}, {ASH, 0.25f}}), R(12, 19), 0, R(0, 6.28f));
        } else if (q < 0.125f) {
          for (int e = 0, m = 3 + (int)R(0, 4); e < m; e++) {
            V3 c = p + V3(R(-7, 7), 0, R(-7, 7));
            float dc = near2(c);
            if (free(c, dc, 34, 4))
              grow(c, pick({{MAPLE, 0.3f}, {BIRCH, 0.3f}, {EDGE, 0.2f}, {BUSH, 0.2f}}), R(3, 11), 0.1f,
                   R(0, 6.28f));
          }
        } else
          for (int e = 0, m = 1 + (int)R(0, 4); e < m; e++) {
            V3 c = p + V3(R(-5, 5), 0, R(-5, 5));
            float dc = near2(c);
            if (free(c, dc, 31, 2)) grow(c, R(0, 1) < 0.5f ? BUSH : LOW, R(0.8f, 2.6f), 0, R(0, 6.28f));
          }
      }
    if (!street)
      for (float z = w.hz + 20; z < w.hz + 3380; z += 15)
        for (float x = w.hx + 20; x < w.hx + 3380; x += 15) {
          V3 p(x + R(-6, 6), 0, z + R(-6, 6));
          if (p.x > bx0 && p.x < bx1 && p.z > bz0 && p.z < bz1) continue;
          V3 o;
          float v = rim(p, 1e3f, o);
          if (v < 0) {
            if (v < -20 && R(0, 1) < 0.006f)
              grow(p, pick({{OAK, 0.6f}, {ASH, 0.4f}}), R(11, 19), 0, R(0, 6.28f));
            continue;
          }
          bool in = v > 30;
          if (in && R(0, 1) < 0.45f) continue;
          float fr = firs(p);
          grow(p,
               fr > 0.62f  ? FIRS
               : fr > 0.5f ? MIXED
                           : WOOD,
               R(16, 22) * (in ? 1.18f : 1.f), 0.4f, R(0, 6.28f));
        }
  }
  // which lamps reach which patch of ground
  w.gx = x0 - 170;
  w.gz = z0 - 170;
  w.gw = (int)((x1 - x0 + 340) / w.gc) + 1;
  w.gh = (int)((z1 - z0 + 340) / w.gc) + 1;
  w.cells.assign((size_t)w.gw * w.gh * 8, 0xffffffffu);
  for (int y = 0; y < w.gh; y++)
    for (int x = 0; x < w.gw; x++) {
      std::vector<std::pair<float, uint32_t>> c;
      V3 p(w.gx + (x + 0.5f) * w.gc, 0.5f, w.gz + (y + 0.5f) * w.gc);
      for (uint32_t k = 0; k < w.lamps.size(); k++) {
        auto &l = w.lamps[k];
        V3 d = p - l.pos;
        float r = len(d), lr = fabsf(l.range);
        if (r > lr + w.gc) continue;
        if (l.co < -1.5f) {
          LampG lw = l;
          lw.ci *= 1.2f;
          float e = 0;
          for (float y : {0.5f, 4.f, 9.f})
            for (int q = 0; q < 9; q++)
              e = std::max(e, flood(lw, V3(p.x + (q % 3 - 1) * 8.f, y, p.z + (q / 3 - 1) * 8.f)));
          if (e > 0.02f) c.push_back({-l.col.x * e * 8, k});
          continue;
        }
        float ang = acosf(clampf(dot(d * (1 / r), l.dir), -1, 1)) - atanf(w.gc * 0.75f / r);
        if (ang > acosf(l.co)) continue;
        float wt = l.col.x / (r * r + 4) * powf(sat(1 - powf(std::max(r - w.gc * 0.5f, 0.f) / lr, 4)), 2);
        if (l.range > 0 || wt > 0.02f) c.push_back({-wt, k});
      }
      std::sort(c.begin(), c.end());
      for (size_t k = 0; k < c.size() && k < 8; k++) w.cells[((size_t)y * w.gw + x) * 8 + k] = c[k].second;
    }
  // what the ground is made of, every 2 m: r distance to the middle of the track / 128, g distance to the
  // edge of paving (0.5 = edge, 64 m range, below = paved), b how much of it is concrete, a distance to the
  // edge of the pit lane with a rounded mouth at the track (0.5 = edge, 16 m range). wild: r metres into the
  // long grass (0.5 = mown edge, 16 m range), g woods, b brambles and nettles along the fence, in front of it
  // metres into the mown verge (0.5 = its edge, 4 m range), a height of the land (128 m range)
  w.zw = w.gw * 8;
  w.zh = w.gh * 8;
  w.zone.assign((size_t)w.zw * w.zh * 4, 0);
  w.wild.assign((size_t)w.zw * w.zh * 4, 0);
  w.wildTile.assign((size_t)w.gw * w.gh * 4, 0);
  std::vector<float> wood((size_t)w.zw * w.zh, 0.f), most(wood);
  for (auto &e : w.trees) {
    if (e.s < 5) continue;
    int ix = (int)((e.x - w.gx) / 2), iz = (int)((e.z - w.gz) / 2);
    for (int b = -4; b <= 4; b++)
      for (int a = -4; a <= 4; a++) {
        int X = ix + a, Z = iz + b;
        if (X < 0 || Z < 0 || X >= w.zw || Z >= w.zh) continue;
        float dx = w.gx + X * 2 + 1 - e.x, dz = w.gz + Z * 2 + 1 - e.z, r = sat(1 - (dx * dx + dz * dz) / 56);
        size_t n = (size_t)Z * w.zw + X;
        r *= r * 0.8f;
        wood[n] += r;
        most[n] = std::max(most[n], r);
      }
  }
  for (size_t n = 0; n < wood.size(); n++)
    wood[n] =
        1.25f *
        (wood[n] -
         most[n]); // the floor of a wood: only where several trees stand together, never round a single one
  for (int cy = 0; cy < w.gh; cy++)
    for (int cx = 0; cx < w.gw; cx++) {
      V3 cc(w.gx + (cx + 0.5f) * w.gc, 0, w.gz + (cy + 0.5f) * w.gc);
      float dc = near2(cc) + 24;
      std::vector<int> cand;
      if (dc < 170)
        for (int i = 0; i < n; i++) {
          float dx = t.c[i].x - cc.x, dz = -t.c[i].y - cc.z;
          if (dx * dx + dz * dz < dc * dc) cand.push_back(i);
        }
      for (int y = 0; y < 8; y++)
        for (int x = 0; x < 8; x++) {
          V3 p(w.gx + cx * w.gc + x * 2 + 1.f, 0, w.gz + cy * w.gc + y * 2 + 1.f);
          float d2 = 128.f * 128, bu = 0;
          int bi = -1;
          for (int i : cand) {
            V2 a = t.c[i], b = t.c[I(i + 1)];
            float ex = b.x - a.x, ey = b.y - a.y, qx = p.x - a.x, qy = -p.z - a.y,
                  u = clampf((qx * ex + qy * ey) / (ex * ex + ey * ey), 0, 1), dx = qx - ex * u,
                  dy = qy - ey * u, e2 = dx * dx + dy * dy;
            if (e2 < d2) {
              d2 = e2;
              bi = i;
              bu = u;
            }
          }
          float d = sqrtf(d2), sdp = fabsf(d - 26.2f) - 1.35f, con = 0;
          if (street) sdp = std::min(sdp, d - 47 + 14 * (vnoise(p.x / 34, p.z / 34, t.seed + 8) - 0.35f));
          sdp = std::min(sdp, std::max(pitNear(p) - 13, 19 - d));
          if (pl > 0) {
            V3 r = p - pa;
            float a = dot(r, pf), b = dot(r, po), q = std::max({-34 - a, a - pl - 34, -18 - b, b - 56});
            if (q < 0) con = sat(-q / 3) * smooth((b - 3) / 3);
            sdp = std::min(sdp, std::max(q, 21.5f - d));
          }
          uint16_t *o = &w.zone[((size_t)(cy * 8 + y) * w.zw + cx * 8 + x) * 4];
          o[0] = (uint16_t)(sat(d / 128) * 65535);
          o[1] = (uint16_t)(sat(sdp / 64 + 0.5f) * 65535);
          o[2] = (uint16_t)(con * 65535);
          float mouth = 8;
          if (pitNear(p) < 24) {
            float b = 1e18f;
            for (size_t i = 0; i + 1 < t.pit.size(); i++) {
              V2 a = t.pit[i], e = t.pit[i + 1];
              float ex = e.x - a.x, ey = e.y - a.y, qx = p.x - a.x, qy = -p.z - a.y,
                    u = clampf((qx * ex + qy * ey) / (ex * ex + ey * ey + 1e-6f), 0, 1), dx = qx - ex * u,
                    dy = qy - ey * u;
              b = std::min(b, dx * dx + dy * dy);
            }
            float a = sqrtf(b) - 4.5f, h = std::max(8 - fabsf(a - d + 7.6f), 0.f) / 8;
            mouth = a - h * h * 2;
          }
          o[3] = (uint16_t)(sat(mouth / 16 + 0.5f) * 65535);
          // where the grass is left to grow: metres into it. Mown behind the kerb and around the start, long
          // in front of the fence, behind it and all over the land
          float in_ = d - 28.1f, rough = 0;
          bool verge = false;
          if (bi >= 0) {
            int k = bi, m = I(bi + 1), sd = dot(p - P(k, 0, 0), lf(k)) > 0 ? 1 : -1, q = sd > 0;
            auto L = [&](const std::vector<float> &a) { return mix(a[k], a[m], bu); };
            float kb = L(sd > 0 ? kL : kR), tr = L(trap[sd > 0 ? 0 : 1]), st = (float)t.s[k],
                  home = 1 - smooth((std::min(st, (float)t.length - st) - 130) / 110);
            int kd = kind[q][k];
            float me =
                      7.5f + 1.42f * smooth((kb - 0.08f) / 0.77f) +
                      (street || hsh(bid[k], t.seed) < 0.68f ? 0 : 2 * smooth((kb - 0.25f) / 0.7f)) +
                      mix(8.6f, 12.5f, smooth((vnoise(st / 60 + sd * 40, 7.7f, t.seed + 12) - 0.3f) * 2.5f)) +
                      home * 14,
                  front = std::min(d - me, (kd == NONE ? 99.f : 21.9f) - d),
                  behind = std::min(d - (kd == TYRES    ? 23.95f
                                         : kd == BLOCKS ? 23.7f
                                                        : 22.65f),
                                    24.6f - d);
            if (tr > 0.05f)
              front = std::min(front, std::max(-((tr - 0.45f) * 20 + (d - 15) * 0.3f) - 0.5f, d - 20.5f));
            in_ = std::max({front, behind, d - 28.1f - home * 5});
            if (d > 21.6f && d < 34)
              rough = smooth((vnoise(st / 37 + sd * 90, 3.1f, t.seed + 13) - 0.50f) * 6) * (1 - home);
            else if (d <= 21.6f) {
              float v =
                  std::min({d - 7.9f - 1.42f * smooth((kb - 0.08f) / 0.77f) -
                                (street || hsh(bid[k], t.seed) < 0.68f ? 0 : 2 * smooth((kb - 0.25f) / 0.7f)),
                            mouth - 0.6f, sdp - 0.3f});
              if (tr > 0.05f && d < 20.6f) v = std::min(v, -((tr - 0.45f) * 20 + (d - 15) * 0.3f) - 0.6f);
              rough = sat(v / 4 + 0.5f);
              verge = v > -1;
            }
          }
          in_ = std::min({in_, sdp - 0.8f, mouth - 1.6f});
          if (d < 120 && onStructure(w, p, 1.2f)) in_ = std::min(in_, -0.8f);
          size_t zi = (size_t)(cy * 8 + y) * w.zw + cx * 8 + x;
          uint16_t *g = &w.wild[zi * 4];
          g[0] = (uint16_t)(sat(in_ / 16 + 0.5f) * 65535);
          g[1] = (uint16_t)(sat(wood[zi]) * 65535);
          g[2] = (uint16_t)(rough * 65535);
          g[3] = (uint16_t)(sat((d < 23.5f ? 0.f : w.height(p.x, p.z)) / 128 + 0.5f) * 65535);
          if (in_ > -1 || verge) w.wildTile[(size_t)(cy * 2 + y / 4) * w.gw * 2 + cx * 2 + x / 4] = 1;
        }
    }
}
void buildTree(Mesh &hi, Mesh &lo) {
  std::mt19937 rng(5);
  auto R = [&](float a, float b) { return a + (b - a) * (rng() / 4294967296.f); };
  for (Mesh *m : {&hi, &lo}) {
    bool H = m == &hi;
    int sg = H ? 7 : 3;
    for (int k = 0; k < sg; k++) {
      float a = 6.2832f * k / sg, b = 6.2832f * (k + 1) / sg;
      V3 p(cosf(a), 0, sinf(a)), q(cosf(b), 0, sinf(b));
      V3 t(0, 4.4f, 0);
      quad(*m, p * 0.24f, q * 0.24f, q * 0.09f + t, p * 0.09f + t, 0, 0, 1, 1, {0.30f, 0.24f, 0.19f}, 4);
    }
    static const float BL[6][4] = {{0, 5.6f, 0, 1.9f},         {1.25f, 4.7f, 0.5f, 1.35f},
                                   {-1.1f, 4.9f, 0.8f, 1.4f},  {0.2f, 4.5f, -1.35f, 1.35f},
                                   {-0.7f, 6.7f, -0.4f, 1.3f}, {0.75f, 6.4f, 0.55f, 1.2f}};
    int nc = H ? 330 : 60;
    float sz = H ? 0.62f : 1.35f;
    for (int k = 0; k < nc; k++) {
      float u = R(-1, 1), a = R(0, 6.2832f), r = sqrtf(1 - u * u), q = powf(R(0.25f, 1), 0.45f);
      V3 d(r * cosf(a), u, r * sinf(a));
      const float *B = BL[k % 6];
      V3 c(B[0] + d.x * B[3] * q, B[1] + d.y * B[3] * 0.85f * q, B[2] + d.z * B[3] * q);
      V3 od = norm(c - V3(0, 4.6f, 0));
      float od2 = sat(len(c - V3(0, 5.1f, 0)) / 2.5f);
      V3 n = norm(d + V3(0, 0.35f, 0)), t = norm(cross(n, V3(R(-1, 1), R(-1, 1), R(-1, 1)))), b = cross(n, t);
      n = norm(n + t * R(-0.5f, 0.5f));
      V3 tt = t * sz * R(0.75f, 1.2f), bb = norm(b + n * R(-0.5f, 0.5f)) * sz * R(0.75f, 1.2f);
      float ao = clampf(0.18f + 0.82f * od2 * q * (0.6f + 0.4f * d.y), 0.12f, 1), g = R(0.75f, 1.05f);
      quadN(*m, c - tt - bb, c + tt - bb, c + tt + bb, c - tt + bb,
            norm(d * 0.6f + od * 0.6f + V3(0, 0.2f, 0)), 0, 0, 1, 1, {g * R(0.9f, 1.05f), g, g * 0.85f, ao},
            8);
    }
  }
}
std::vector<uint8_t> noiseTex(int n) {
  std::vector<uint8_t> o((size_t)n * n * 4);
  for (int ch = 0; ch < 4; ch++) {
    std::vector<float> f((size_t)n * n, 0);
    float amp = 1, tot = 0;
    std::mt19937 rng(77 + ch * 13);
    for (int c = 4 + ch; c <= n / 4; c *= 2) {
      std::vector<float> g((size_t)c * c);
      for (auto &x : g) x = rng() / 4294967296.f;
      for (int y = 0; y < n; y++)
        for (int x = 0; x < n; x++) {
          float fx = (float)x * c / n, fy = (float)y * c / n;
          int ix = (int)fx, iy = (int)fy;
          float a = smooth(fx - ix), b = smooth(fy - iy);
          auto G = [&](int p, int q) { return g[(size_t)(q % c) * c + p % c]; };
          f[(size_t)y * n + x] +=
              amp * mix(mix(G(ix, iy), G(ix + 1, iy), a), mix(G(ix, iy + 1), G(ix + 1, iy + 1), a), b);
        }
      tot += amp;
      amp *= 0.52f;
    }
    for (size_t i = 0; i < f.size(); i++) o[i * 4 + ch] = U8(sat((f[i] / tot - 0.5f) * 1.9f + 0.5f));
  }
  return o;
}
std::vector<uint8_t> leafTex(int n) {
  std::vector<uint8_t> o((size_t)n * n * 4);
  for (size_t i = 0; i < o.size(); i += 4) {
    o[i] = 70;
    o[i + 1] = 104;
    o[i + 2] = 40;
    o[i + 3] = 0;
  }
  std::mt19937 rng(9);
  auto R = [&](float a, float b) { return a + (b - a) * (rng() / 4294967296.f); };
  for (int k = 0; k < 330; k++) {
    float a = R(0, 6.2832f), r = sqrtf(R(0, 1)) * 0.40f * n, cx = n / 2 + cosf(a) * r,
          cy = n / 2 + sinf(a) * r, t = R(0, 6.2832f), L = n * R(0.045f, 0.075f), W = L * 0.46f,
          br = R(0.6f, 1.15f) * (0.65f + 0.35f * k / 330.f), hu = R(-0.1f, 0.16f);
    int x0 = std::max(0, (int)(cx - L)), x1 = std::min(n - 1, (int)(cx + L)), y0 = std::max(0, (int)(cy - L)),
        y1 = std::min(n - 1, (int)(cy + L));
    for (int y = y0; y <= y1; y++)
      for (int x = x0; x <= x1; x++) {
        float dx = x - cx, dy = y - cy, u = (dx * cosf(t) + dy * sinf(t)) / L,
              v = (-dx * sinf(t) + dy * cosf(t)) / W;
        float e = fabsf(v) - (1 - u * u) * (0.8f + 0.2f * u);
        if (fabsf(u) < 1 && e < 0) {
          float vein = fabsf(v) < 0.07f ? 1.18f : 1, sh = 0.86f + 0.2f * v;
          uint8_t *p = &o[((size_t)y * n + x) * 4];
          p[0] = U8((0.36f + hu) * br * vein * sh);
          p[1] = U8(0.50f * br * vein * sh);
          p[2] = U8(0.19f * br * sh);
          p[3] = 255;
        }
      }
  }
  return o;
}
