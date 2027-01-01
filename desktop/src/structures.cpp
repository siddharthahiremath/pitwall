#include "structures.h"
#include "crowd.h"
#include <random>
#include <array>
#include <string.h>
// Materials (vertex m.x): 13 scanned facade, 14 scanned surface, 15 plain paint / metal / plastic, 16 wall
// with real recessed windows, 17 sign or screen, 18 cloth, 19 thin things drawn as cut-outs (rails,
// scaffolding, seats). All are drawn by shaders/struct.hlsl.
namespace {
enum { FAC = 13, SRF, PLN, WIN, SGN, FAB, LAT };
enum {
  CONC = 10,
  PLAS,
  SHEET,
  CORR,
  SHUT,
  BRICK,
  STONE,
  CLAY,
  BITU,
  SLATE,
  LAND = 40,
  CITY,
  EPOX,
  DECK,
  APRN,
  CABI,
  PANL,
  HEDG,
  WOOD
};
enum { RAIL, SCAF, WEB, SEAT, GLAS, SLAT, IRON, TREES, MAN, FOOT, PLNT, LAUN, FOLD, FNCE, LEAF, RUTS };
struct C4 {
  float r, g, b, a = 1;
};
struct Mt {
  int id, a = 0, b = 0, w = 0;
  C4 c{1, 1, 1, 1};
};
C4 mul(C4 c, float k) {
  return {std::min(1.f, c.r * k), std::min(1.f, c.g * k), std::min(1.f, c.b * k), c.a};
}
Mt srf(int l, C4 c) {
  return {SRF, l, 0, 0, c};
}
Mt pln(C4 c, float ro, float me = 0, float co = 0) {
  return {PLN, (int)(ro * 255), (int)(me * 255), (int)(co * 255), c};
}
Mt lat(int k, C4 c) {
  return {LAT, k, 0, 0, c};
}
Mt glow(C4 c, int e) {
  return {7, e, 0, 0, c};
}
const V3 Y(0, 1, 0);
struct Fr {
  V3 c, f, o;
  V3 at(float a, float d, float y) const { return c + f * a + o * d + V3(0, y, 0); }
  Fr sub(float a, float d, float y = 0) const { return {at(a, d, y), f, o}; }
  Fr turn(float r) const {
    float k = cosf(r), s = sinf(r);
    return {c, f * k + o * s, o * k - f * s};
  }
  Fr back() const { return {c, -f, -o}; }
};
struct Uv {
  float u0, v0, u1, v1;
};
struct Kit {
  World &w;
  Mesh &m;
  std::mt19937 g;
  uint32_t first = 0;
  float dist = 1e9f, eave = 0, roomD = 0;
  const Fr *room = nullptr;
  int crew = 0, seen[4] = {-1, -1, -1, -1};
  float roomK = 0; // eave: height of the roof edge over the wall being built, 0 = none; room: frame of the
                   // garage being built, its door roomD along o
  Kit(World &w_, unsigned s) : w(w_), m(w_.strc), g(s) {}
  std::vector<std::pair<std::string, size_t>> log;
  size_t mark = 0;
  void note(const char *s, V3 p, V3 o) {
    char b[96];
    snprintf(b, sizeof b, "at %.0f,%.0f facing %.2f,%.2f %s", p.x, p.z, o.x, o.z, s);
    log.push_back({b, 0});
  }
  void tally(const char *s) {
    log.push_back({s, m.i.size() / 3 - mark});
    mark = m.i.size() / 3;
  }
  int lastF[2] = {-1, -1};
  int facade() {
    int l;
    do l = 2 + I(8);
    while (l == lastF[0] || l == lastF[1]);
    lastF[1] = lastF[0];
    return lastF[0] = l;
  } // no two neighbours alike
  float R(float a, float b) { return a + (b - a) * (g() / 4294967296.f); }
  bool P(float p) { return R(0, 1) < p; }
  int I(int n) { return (int)(g() % (unsigned)n); }
  void end() {
    uint32_t n = (uint32_t)m.i.size() - first;
    if (n) {
      V3 lo(1e9f, 1e9f, 1e9f), hi(-1e9f, -1e9f, -1e9f);
      for (uint32_t k = first; k < m.i.size(); k++) {
        V3 p = m.v[m.i[k]].p;
        lo = {std::min(lo.x, p.x), std::min(lo.y, p.y), std::min(lo.z, p.z)};
        hi = {std::max(hi.x, p.x), std::max(hi.y, p.y), std::max(hi.z, p.z)};
      }
      std::vector<uint32_t> g4[4];
      for (uint32_t e = first; e < m.i.size(); e += 3) {
        int id = m.v[m.i[e]].m[0], g = id == SRF ? 0 : id == FAC || id == WIN ? 1 : id == LAT ? 3 : 2;
        g4[g].insert(g4[g].end(), &m.i[e], &m.i[e] + 3);
      }
      uint32_t o = first;
      for (auto &z : g4) {
        std::copy(z.begin(), z.end(), m.i.begin() + o);
        o += (uint32_t)z.size();
      }
      w.parts.push_back({first, n, (uint32_t)g4[3].size(), (uint32_t)g4[0].size(), (uint32_t)g4[1].size(),
                         (lo + hi) * 0.5f, len(hi - lo) * 0.5f, dist});
    }
    first = (uint32_t)m.i.size();
  }
  void part(float far_ = 1e9f) {
    end();
    dist = far_;
  } // geometry from here on is drawn only up to this many metres away
  void vt(V3 p, V3 n, float u, float v, const Mt &k) {
    auto U = [](float x) { return (uint8_t)clampf(x * 255 + 0.5f, 0, 255); };
    auto S = [](float x) { return (int8_t)clampf(roundf(x * 127), -127, 127); };
    int top = eave > 0 ? (int)clampf(roundf(1 + (eave - p.y) * 2), 1, 127) : 0;
    if (room) {
      float d = dot(p - room->c, room->o) - roomD;
      if (d > -0.004f) top = -(int)clampf(2 + (d + roomK) * 6, 2, 127);
    }
    m.v.push_back({p,
                   {S(n.x), S(n.y), S(n.z), (int8_t)top},
                   u,
                   v,
                   {U(k.c.r), U(k.c.g), U(k.c.b), U(k.c.a)},
                   {(uint8_t)k.id, (uint8_t)k.a, (uint8_t)k.b, (uint8_t)k.w}});
  }
  void ix(uint32_t s) {
    for (uint32_t q : {0u, 1u, 2u, 0u, 2u, 3u}) m.i.push_back(s + q);
  }
  void wire(V3 p, V3 q, float r, const Mt &k) {
    V3 u(0, r, 0);
    quad(p - u, q - u, q + u, p + u, k);
  } // thin and flat, seen from afar only
  void quad(V3 a, V3 b, V3 c, V3 d, const Mt &k, Uv t = {0, 0, 1, 1}) {
    V3 n = norm(cross(b - a, len(d - a) > 1e-3f ? d - a : c - a));
    uint32_t s = (uint32_t)m.v.size();
    vt(a, n, t.u0, t.v0, k);
    vt(b, n, t.u1, t.v0, k);
    vt(c, n, t.u1, t.v1, k);
    if (len(c - d) < 1e-3f) {
      for (uint32_t e = 0; e < 3; e++) m.i.push_back(s + e);
      return;
    }
    vt(d, n, t.u0, t.v1, k);
    ix(s);
  }
  // upright rectangle seen from the side n points to; u runs to the viewer's right, v upwards
  void panel(V3 mid, V3 n, float wd, float h, const Mt &k, Uv t) {
    V3 r = norm(cross(Y, n)) * (wd * 0.5f), u(0, h, 0);
    V3 a = mid - r, b = mid + r;
    quad(a, b, b + u, a + u, k, t);
  }
  void panelM(V3 mid, V3 n, float wd, float h, const Mt &k) { panel(mid, n, wd, h, k, {0, 0, wd, h}); }
  void box(const Fr &q, float a0, float a1, float d0, float d1, float y0, float y1, const Mt &k, int f = 31) {
    V3 p[8];
    for (int i = 0; i < 8; i++) p[i] = q.at(i & 1 ? a1 : a0, i & 2 ? d1 : d0, i & 4 ? y1 : y0);
    float A = a1 - a0, D = d1 - d0, H = y1 - y0;
    if (f & 1) quad(p[0], p[1], p[5], p[4], k, {0, 0, A, H});
    if (f & 2) quad(p[3], p[2], p[6], p[7], k, {0, 0, A, H});
    if (f & 4) quad(p[2], p[0], p[4], p[6], k, {0, 0, D, H});
    if (f & 8) quad(p[1], p[3], p[7], p[5], k, {0, 0, D, H});
    if (f & 16) quad(p[4], p[5], p[7], p[6], k, {0, 0, A, D});
    if (f & 32) quad(p[0], p[2], p[3], p[1], k, {0, 0, D, A});
  }
  void beam(V3 p, V3 q, float r, const Mt &k, int sides = 4) {
    V3 t = norm(q - p), s = norm(cross(t, fabsf(t.y) > 0.9f ? V3(1, 0, 0) : Y)), u = cross(s, t);
    float L = len(q - p);
    for (int i = 0; i < sides; i++) {
      float a = 6.28319f * (i + 0.5f) / sides, b = 6.28319f * (i + 1.5f) / sides;
      float rr = sides == 4 ? r * 1.4142f : r;
      V3 x = (s * cosf(a) + u * sinf(a)) * rr, y = (s * cosf(b) + u * sinf(b)) * rr;
      quad(p + x, p + y, q + y, q + x, k, {0, 0, r * 2, L});
    }
  }
  void tube(V3 p, V3 q, float r0, float r1, int sides, const Mt &k, bool cap = false) {
    V3 t = norm(q - p), s = norm(cross(t, fabsf(t.y) > 0.9f ? V3(1, 0, 0) : Y)), u = cross(s, t);
    uint32_t b = (uint32_t)m.v.size();
    for (int i = 0; i <= sides; i++) {
      float a = 6.28319f * i / sides;
      V3 n = s * cosf(a) + u * sinf(a);
      vt(p + n * r0, n, (float)i / sides, 0, k);
      vt(q + n * r1, n, (float)i / sides, 1, k);
    }
    for (int i = 0; i < sides; i++) {
      uint32_t z = b + i * 2;
      for (uint32_t e : {z, z + 2, z + 3, z, z + 3, z + 1}) m.i.push_back(e);
    }
    if (cap) {
      uint32_t c = (uint32_t)m.v.size();
      vt(q, t, 0, 0, k);
      for (int i = 0; i <= sides; i++) {
        float a = 6.28319f * i / sides;
        vt(q + (s * cosf(a) + u * sinf(a)) * r1, t, 0, 0, k);
      }
      for (int i = 0; i < sides; i++) {
        m.i.push_back(c);
        m.i.push_back(c + 1 + i);
        m.i.push_back(c + 2 + i);
      }
    }
  }
  void disc(V3 c, V3 n, float r, int sides, const Mt &k) {
    V3 s = norm(cross(n, fabsf(n.y) > 0.9f ? V3(1, 0, 0) : Y)), u = cross(s, n);
    uint32_t b = (uint32_t)m.v.size();
    for (int i = 0; i < sides; i++) {
      float a = 6.28319f * i / sides;
      vt(c + (s * cosf(a) + u * sinf(a)) * r, n, 0, 0, k);
    }
    for (int i = 1; i + 1 < sides; i++)
      for (uint32_t e : {0, i, i + 1}) m.i.push_back(b + e);
  }
  void grid(const std::vector<V3> &p, int nu, int nv, const Mt &k) {
    uint32_t b = (uint32_t)m.v.size();
    for (int j = 0; j < nv; j++)
      for (int i = 0; i < nu; i++) {
        auto at = [&](int a, int c) {
          return p[std::min(std::max(c, 0), nv - 1) * nu + std::min(std::max(a, 0), nu - 1)];
        };
        vt(at(i, j), norm(cross(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1))),
           (float)i / (nu - 1), (float)j / (nv - 1), k);
      }
    for (int j = 0; j + 1 < nv; j++)
      for (int i = 0; i + 1 < nu; i++) {
        uint32_t z = b + j * nu + i;
        for (uint32_t e : {z, z + 1, z + nu + 1, z, z + nu + 1, z + nu}) m.i.push_back(e);
      }
  } // a soft sheet
  void drape(V3 a, V3 b, float y0, float y1, const Mt &k) {
    V3 f = norm(b - a), n = cross(Y, f);
    int nu = std::max(3, (int)(len(b - a) / 0.13f));
    std::vector<V3> p;
    for (int j = 0; j < 2; j++)
      for (int i = 0; i < nu; i++) {
        float u = (float)i / (nu - 1);
        p.push_back(mix(a, b, u) +
                    n * ((i & 1 ? 0.045f : -0.03f) * (1.3f - 0.5f * j) + 0.02f * sinf(i * 0.7f)) +
                    V3(0, j ? y1 : y0, 0));
      }
    grid(p, nu, 2, k);
  } // a curtain
  void ground(const Fr &q, float a0, float a1, float d0, float d1, float y, C4 c) {
    Mesh &s = w.ground;
    V3 p[4] = {q.at(a0, d0, y), q.at(a1, d0, y), q.at(a1, d1, y), q.at(a0, d1, y)};
    uint32_t b = (uint32_t)s.v.size();
    Mt k{9, 0, 0, 0, c};
    for (auto &v : p) {
      auto U = [](float x) { return (uint8_t)clampf(x * 255 + 0.5f, 0, 255); };
      s.v.push_back({v, {0, 127, 0, 0}, 3, 0, {U(c.r), U(c.g), U(c.b), 255}, {9, 0, 0, 0}});
    }
    for (uint32_t e : {0u, 1u, 2u, 0u, 2u, 3u}) s.i.push_back(b + e);
  }
  void board(V3 mid, V3 n, float wd, float h, int k, int e = 26, int mesh = 0) {
    int c = k % 24;
    float u = c % 4 * 0.25f, v = c / 4 * 84 / 2048.f;
    panel(mid, n, wd, h, {SGN, e, mesh, 0, {1, 1, 1}},
          {u + 0.002f, v + 83 / 2048.f, u + 0.248f, v + 1 / 2048.f});
  }
  void strip(V3 mid, V3 n, float wd, float h, int row, int k, int e = 26) {
    float u = k % 4 * 0.25f, v = (1024 + row * 256 + k / 4 % 4 * 64) / 2048.f;
    panel(mid, n, wd, h, {SGN, e, 0, 0, {1, 1, 1}},
          {u + 0.002f, v + 63 / 2048.f, u + 0.248f, v + 1 / 2048.f});
  } // row 0 shops, 1 teams
  void cell(V3 mid, V3 n, float s, int k, int e = 26) {
    float u = k % 8 * 0.125f, v = 0.75f + k / 8 * 0.125f;
    panel(mid, n, s, s, {SGN, e, 0, 0, {1, 1, 1}}, {u + 0.001f, v + 0.124f, u + 0.124f, v + 0.001f});
  }
  void flag(V3 base, V3 dir, float pole, float fw, float fh, C4 c, int pat) {
    tube(base, base + V3(0, pole, 0), 0.05f, 0.03f, 5, pln({0.85f, 0.86f, 0.88f}, 0.35f, 0.5f));
    V3 p = base + V3(0, pole - 0.1f, 0);
    int N = 6;
    uint32_t b = (uint32_t)m.v.size();
    V3 n = norm(cross(dir, Y));
    Mt k{FAB, 1, pat, I(255), c};
    for (int i = 0; i <= N; i++) {
      float u = (float)i / N;
      vt(p + dir * (fw * u), n, u, 1, k);
      vt(p + dir * (fw * u) - V3(0, fh, 0), n, u, 0, k);
    }
    for (int i = 0; i < N; i++) {
      uint32_t z = b + i * 2;
      for (uint32_t e : {z, z + 2, z + 3, z, z + 3, z + 1}) m.i.push_back(e);
    }
  }
  void foot(const Fr &q, float a0, float a1, float d0, float d1) {
    w.feet.push_back({q.at((a0 + a1) / 2, (d0 + d1) / 2, 0), q.f, (a1 - a0) / 2, (d1 - d0) / 2});
  }
};
const C4 STEEL{0.66f, 0.68f, 0.70f}, DARK{0.16f, 0.165f, 0.18f}, WHITE{0.88f, 0.885f, 0.89f};
Mt steel() {
  return pln(STEEL, 0.42f, 0.55f);
}
Mt dark() {
  return pln(DARK, 0.5f);
}
Mt white() {
  return pln(WHITE, 0.4f, 0, 0.3f);
}

// ------------------------------------------------------------ stands
void person(Kit &k, V3 p, V3 face, C4 top, int who, float sh = 0.28f);
C4 shirt(Kit &k);
void crowd(World &w, const Fr &q, float a0, float a1, int r, float d, float y, float off,
           float sky) { // the people of one row: a strip the crowd shader fills. The seats are real geometry
                        // here, so the shader draws none
  int n = std::min(31, (int)((a1 - a0) * 2 + 0.02f));
  if (n < 1) return;
  float u = 64.f * ((int)((a0 + off) / 4) & 31), e = 0.3f;
  crowdStrip(w.solid, q.at(a0 - e, d + 0.42f, y), q.at(a0 + n * 0.5f + e, d + 0.42f, y), -q.o, u - e,
             u + n * 0.5f + e, r, 1, 1, 1, sky, (int)(off / 56), r == (sky < 1 ? 1 : 0) ? 4 : 0, n);
}
typedef std::vector<std::pair<float, float>> Seg;
void lampAdd(World &w, V3 p, V3 at, V3 col, float range, float outer, float inner) {
  w.lamps.push_back({p, range, norm(at - p), cosf(outer), col, cosf(inner)});
}

// big permanent stand: concrete terraces on frames, stair aisles, tunnel mouths, steel cantilever roof
void standBig(Kit &k, const Fr &q, float L, int rows, int id, C4 sa, C4 sb, C4 clad) {
  const float rd = 0.86f, rr = 0.50f, y0 = 2.3f;
  int nb = std::max(3, (int)roundf(L / 8));
  float bl = L / nb, B = rows * rd, yt = y0 + rows * rr;
  float off = 56.f * (id * 7 + 1);
  int v0 = 6, v1 = 11;
  auto vom = [&](int j) { return j % 3 == 2 && j < nb; };
  C4 cc{0.64f, 0.63f, 0.61f};
  Mt con = srf(CONC, cc), con2 = srf(CONC, mul(cc, 0.86f));
  V3 in = -q.o;
  k.foot(q, -2, L + 2, -1, B + 4);
  k.part();
  for (int r = 0; r < rows; r++) {
    float d = r * rd, y = y0 + r * rr;
    Seg s;
    float a = 0;
    if (r >= v0 && r < v1)
      for (int j = 0; j <= nb; j++)
        if (vom(j)) {
          s.push_back({a, j * bl - 1.35f});
          a = j * bl + 1.35f;
        }
    s.push_back({a, L});
    Mt t = con, rs = con2;
    t.c.a = 0.82f;
    rs.c.a = 0.62f;
    for (auto &e : s) {
      k.quad(q.at(e.first, d, y), q.at(e.second, d, y), q.at(e.second, d + rd, y), q.at(e.first, d + rd, y),
             t);
      k.quad(q.at(e.first, d, y - rr), q.at(e.second, d, y - rr), q.at(e.second, d, y), q.at(e.first, d, y),
             rs);
    }
  }
  // front wall, end walls, back
  k.quad(q.at(0, 0, 0), q.at(L, 0, 0), q.at(L, 0, y0), q.at(0, 0, y0), con);
  k.box(q, 0, L, -0.12f, 0.12f, y0 - 0.05f, y0 + 0.12f, con);
  for (int s = 0; s < 2; s++) {
    float a = s ? L : 0;
    k.quad(q.at(a, 0, 0), q.at(a, B, 0), q.at(a, B, yt - rr), q.at(a, 0, y0 - rr), srf(CONC, mul(cc, 0.9f)));
    k.quad(q.at(a, 0, y0 - rr), q.at(a, B, yt - rr), q.at(a, B, yt + 0.55f), q.at(a, 0, y0 + 0.55f),
           srf(CONC, mul(cc, 1.05f)));
    k.quad(q.at(a, B, 0), q.at(a, B + 2.2f, 0), q.at(a, B + 2.2f, yt + 2.4f), q.at(a, B, yt + 2.4f),
           srf(SHEET, clad));
  }
  k.quad(q.at(0, B, yt - rr), q.at(L, B, yt - rr), q.at(L, B + 2.2f, yt - rr), q.at(0, B + 2.2f, yt - rr),
         con);
  k.quad(q.at(L, B + 2.2f, 0), q.at(0, B + 2.2f, 0), q.at(0, B + 2.2f, 3.6f), q.at(L, B + 2.2f, 3.6f), con2);
  k.panel(q.at(L / 2, B + 2.25f, 3.6f), q.o, L, 3.6f,
          {WIN, PLAS, 3, (int)((L / roundf(L / 3.2f) - 2) / 3 * 255), {0.6f, 0.6f, 0.62f, k.R(0, 1)}},
          {0, 0, roundf(L / 3.2f), 1});
  k.quad(q.at(L, B + 2.2f, 7.2f), q.at(0, B + 2.2f, 7.2f), q.at(0, B + 2.2f, yt + 2.4f),
         q.at(L, B + 2.2f, yt + 2.4f), srf(SHEET, clad));
  k.quad(q.at(0, B + 2.1f, yt - rr), q.at(L, B + 2.1f, yt - rr), q.at(L, B + 2.1f, yt + 2.4f),
         q.at(0, B + 2.1f, yt + 2.4f), srf(SHEET, mul(clad, 0.7f)));
  // roof: trusses, purlins, sheeting, front board
  float yb = yt + 4.7f, yf = yb + 2.3f, db = B + 1.7f, df = -1.2f;
  auto top = [&](float u) { return V3(mix(db, df, u), mix(yb + 1.7f, yf + 0.35f, u), 0); };
  auto bot = [&](float u) { return V3(mix(db, df, u), mix(yb, yf, u), 0); };
  Mt st = pln({0.80f, 0.81f, 0.83f}, 0.45f, 0.1f);
  k.quad(q.at(-0.8f, db + 0.9f, yb + 1.72f), q.at(L + 0.8f, db + 0.9f, yb + 1.72f),
         q.at(L + 0.8f, df - 0.2f, yf + 0.5f), q.at(-0.8f, df - 0.2f, yf + 0.5f),
         srf(SHEET, {0.56f, 0.565f, 0.57f}));
  {
    Mt u = srf(SHEET, {0.70f, 0.71f, 0.72f});
    u.c.a = 0.75f;
    k.quad(q.at(-0.8f, db + 0.9f, yb + 1.62f), q.at(L + 0.8f, db + 0.9f, yb + 1.62f),
           q.at(L + 0.8f, df - 0.2f, yf + 0.4f), q.at(-0.8f, df - 0.2f, yf + 0.4f), u);
  }
  k.box(q, -0.9f, L + 0.9f, df - 0.32f, df - 0.2f, yf - 0.55f, yf + 0.75f, pln(mul(clad, 0.9f), 0.45f), 63);
  for (float a : {-0.85f, L + 0.8f})
    k.quad(q.at(a, db + 0.9f, yb + 1.3f), q.at(a, df - 0.2f, yf - 0.1f), q.at(a, df - 0.2f, yf + 0.7f),
           q.at(a, db + 0.9f, yb + 1.95f), pln(clad, 0.45f));
  for (int j = 0; j <= nb; j++) {
    float a = j * bl;
    k.beam(q.at(a, B + 1.4f, 0), q.at(a, B + 1.4f, yb + 1.7f), 0.24f, st);
    k.beam(q.at(a, top(0).x, top(0).y), q.at(a, top(1).x, top(1).y), 0.12f, st);
    k.beam(q.at(a, bot(0).x, bot(0).y), q.at(a, bot(1).x, bot(1).y), 0.12f, st);
  }
  k.part(330);
  for (int j = 0; j <= nb; j++) {
    float a = j * bl;
    for (int e = 0; e < 7; e++) {
      V3 p = bot(e / 7.f), t = top((e + 0.5f) / 7), p2 = bot((e + 1) / 7.f);
      k.beam(q.at(a, p.x, p.y), q.at(a, t.x, t.y), 0.06f, st, 3);
      k.beam(q.at(a, t.x, t.y), q.at(a, p2.x, p2.y), 0.06f, st, 3);
    }
    k.beam(q.at(a, 0.4f, y0 - 0.7f), q.at(a, B, yt - 0.75f), 0.22f, con2);
  }
  for (int e = 0; e < 6; e++) {
    V3 p = top((e + 0.5f) / 6);
    k.box(q, 0, L, p.x - 0.07f, p.x + 0.07f, p.y - 0.18f, p.y, pln({0.56f, 0.57f, 0.59f}, 0.5f, 0.1f), 35);
  }
  {
    Mt dk = pln({0.075f, 0.078f, 0.085f}, 0.6f), wire = pln({0.05f, 0.05f, 0.055f}, 0.7f);
    V3 p = bot(0.66f), z = bot(0.22f);
    for (int j = 0; j <= nb; j++) {
      float a = j * bl;
      if (j % 2 == 0) {
        k.box(q, a - 0.24f, a + 0.24f, p.x - 0.25f, p.x + 0.2f, p.y - 0.95f, p.y - 0.2f, dk, 47);
        k.box(q, a - 0.2f, a + 0.2f, z.x - 0.2f, z.x + 0.2f, z.y - 0.8f, z.y - 0.15f, dk, 47);
      }
      if (j < nb)
        for (int e = 0; e < 1; e++) {
          V3 c = j % 2 ? z : p;
          float sag = k.R(0.15f, 0.4f);
          V3 A = q.at(a, c.x + 0.1f, c.y - 0.1f), B = q.at(a + bl, c.x + 0.1f, c.y - 0.1f),
             M = (A + B) * 0.5f - V3(0, sag, 0);
          k.beam(A, M, 0.02f, wire, 3);
          k.beam(M, B, 0.02f, wire, 3);
        }
      if (j % 2)
        k.beam(q.at(a, B + 2.33f, 0), q.at(a, B + 2.33f, yt + 2.3f), 0.07f,
               pln({0.45f, 0.46f, 0.47f}, 0.5f, 0.3f), 4);
    }
    k.box(q, 0, L, B + 1.95f, B + 2.1f, yt + 1.5f, yt + 1.62f, pln({0.5f, 0.5f, 0.5f}, 0.5f, 0.4f), 49);
  } // loudspeakers, cables, gutter pipes
  // boards along the front of the roof and the foot of the terrace, letter at each end
  k.part(520);
  int al = k.I(24);
  for (int j = 0; j < nb; j++) {
    V3 p = q.at((j + 0.5f) * bl, df - 0.34f, yf - 0.5f);
    if (j % 4 != 1)
      k.board(p, in, bl * 0.94f, 1.2f, al + j / 2);
    else
      k.cell(p, in, 1.2f, id % 8);
    if (j % 5 != 3) k.board(q.at((j + 0.5f) * bl, -0.05f, 0.35f), in, bl - 0.1f, 1.32f, al + 5 + j);
  }
  for (int j = 0; j < nb; j++) {
    float a = (j + 0.5f) * bl;
    V3 p = bot(0.45f);
    V3 A = q.at(a - 1.2f, p.x, p.y + 0.35f), D = q.at(a + 1.2f, p.x, p.y + 0.35f);
    k.quad(A, D, D + q.o * 0.28f, A + q.o * 0.28f, glow({1, 0.95f, 0.88f}, 60));
    if (j % 2 == 0)
      lampAdd(k.w, q.at(a, B * 0.55f, yb + 0.6f), q.at(a, B * 0.35f, y0), V3(1, 0.92f, 0.8f) * 230, 28, 1.25f,
              0.8f);
  }
  // seats, people, aisles, tunnel mouths
  for (int j = 0; j < nb; j++) {
    k.part(260);
    int ns = (int)((bl - 1.24f) * 2 + 0.02f);
    float a0 = (j + 0.5f) * bl - ns * 0.25f, a1 = a0 + ns * 0.5f;
    bool alt = ((j + id) % 3) == 0;
    for (int r = 1; r < rows; r++) {
      float d = r * rd, y = y0 + r * rr, x0 = a0, x1 = a1;
      if (r >= v0 && r < v1) {
        if (vom(j)) x0 = j * bl + 1.75f;
        if (vom(j + 1)) x1 = (j + 1) * bl - 1.75f;
        x0 = a0 + ceilf((x0 - a0) * 2 - 0.01f) * 0.5f;
        x1 = a0 + floorf((x1 - a0) * 2 + 0.01f) * 0.5f;
      }
      C4 c = (alt ? (r + j) % 7 < 2 : r % 9 == 4) ? sb : sa;
      Mt s = lat(SEAT, c);
      k.quad(q.at(x0, d + 0.60f, y + 0.34f), q.at(x1, d + 0.60f, y + 0.34f), q.at(x1, d + 0.68f, y + 0.80f),
             q.at(x0, d + 0.68f, y + 0.80f), s, {0, 0, x1 - x0, 0.46f});
      s.b = 1;
      k.quad(q.at(x0, d + 0.22f, y + 0.42f), q.at(x1, d + 0.22f, y + 0.42f), q.at(x1, d + 0.62f, y + 0.40f),
             q.at(x0, d + 0.62f, y + 0.40f), s, {0, 0, x1 - x0, 0.40f});
      crowd(k.w, q, x0, x1, r, d, y, off, crowdSky(d - df, yf - y - 1.6f));
    }
  }
  k.part(200);
  float aw = (bl - (int)((bl - 1.24f) * 2 + 0.02f) * 0.5f) / 2 - 0.02f;
  for (int j = 0; j <= nb; j++) {
    float a = clampf(j * bl, aw, L - aw);
    if (j > 0 && j < nb && !vom(j))
      for (int e = 0, m = k.I(4); e < m; e++) {
        int r = 2 + k.I(rows - 3);
        person(k, q.at(a + (k.P(0.5f) ? 0.3f : -0.3f), r * rd + 0.2f, y0 + r * rr),
               norm(in * (k.P(0.6f) ? 1.f : -1.f) + q.f * k.R(-0.5f, 0.5f)), shirt(k), k.I(12));
      }
    for (int r = 0; r < rows - 1; r++) {
      if (vom(j) && r >= v0 - 1 && r < v1) continue;
      float d = r * rd, y = y0 + r * rr;
      k.box(q, a - aw, a + aw, d + rd * 0.5f, d + rd, y, y + rr * 0.5f, srf(CONC, {0.56f, 0.555f, 0.54f}),
            17);
      k.quad(q.at(a - aw, d + rd - 0.001f, y + rr + 0.004f), q.at(a + aw, d + rd - 0.001f, y + rr + 0.004f),
             q.at(a + aw, d + rd + 0.06f, y + rr + 0.004f), q.at(a - aw, d + rd + 0.06f, y + rr + 0.004f),
             pln({0.62f, 0.52f, 0.12f}, 0.7f));
    }
  }
  k.part(420);
  for (int j = 0; j <= nb; j++)
    if (vom(j)) {
      float a = j * bl, da = v0 * rd, dd = v1 * rd, ya = y0 + v0 * rr - rr, yh = y0 + v1 * rr - rr;
      k.quad(q.at(a - 1.35f, dd, ya), q.at(a + 1.35f, dd, ya), q.at(a + 1.35f, dd, yh + 1),
             q.at(a - 1.35f, dd, yh + 1), srf(CONC, mul(cc, 1.05f)));
      k.quad(q.at(a - 1.15f, dd - 0.02f, ya), q.at(a + 1.15f, dd - 0.02f, ya),
             q.at(a + 1.15f, dd - 0.02f, yh - 0.1f), q.at(a - 1.15f, dd - 0.02f, yh - 0.1f),
             pln({0.07f, 0.07f, 0.075f}, 0.9f));
      k.quad(q.at(a - 1.35f, da, ya + 0.02f), q.at(a + 1.35f, da, ya + 0.02f),
             q.at(a + 1.35f, dd, ya + 0.02f), q.at(a - 1.35f, dd, ya + 0.02f), con2);
      for (float s : {-1.45f, 1.35f}) {
        for (float e : {0.f, 0.1f})
          k.quad(q.at(a + s + e, da - 0.2f, ya), q.at(a + s + e, dd, ya), q.at(a + s + e, dd, yh + 1),
                 q.at(a + s + e, da - 0.2f, ya + 1.25f), srf(CONC, mul(cc, 1.1f)));
        k.quad(q.at(a + s, da - 0.2f, ya + 1.25f), q.at(a + s + 0.1f, da - 0.2f, ya + 1.25f),
               q.at(a + s + 0.1f, dd, yh + 1), q.at(a + s, dd, yh + 1), srf(CONC, mul(cc, 1.15f)));
      }
      k.cell(q.at(a, dd - 0.05f, yh + 0.1f), in, 0.8f, 12);
    }
  k.quad(q.at(0, 0.02f, y0 + 0.1f), q.at(L, 0.02f, y0 + 0.1f), q.at(L, 0.02f, y0 + 1.15f),
         q.at(0, 0.02f, y0 + 1.15f), lat(RAIL, {0.75f, 0.76f, 0.78f}), {0, 0, L, 1.05f});
  for (int j = 1; j < nb; j++) {
    float a = j * bl;
    if (!vom(j))
      k.quad(q.at(a, 2 * rd, y0 + 2 * rr), q.at(a, B - rd, yt - rr), q.at(a, B - rd, yt - rr + 1),
             q.at(a, 2 * rd, y0 + 2 * rr + 1), lat(RAIL, {0.8f, 0.8f, 0.82f}), {0, 0, B, 1.05f});
  }
  // outside stair towers and what stands behind
  for (float a : {L * 0.2f, L * 0.8f}) {
    Fr s = q.sub(a, B + 2.2f);
    int fl = (int)(yt / 3.2f);
    for (int e = 0; e < fl; e++) {
      float ya = e * 3.2f, yh = ya + 3.2f;
      bool od = e & 1;
      k.quad(s.at(od ? 5.f : 0.f, 0.3f, ya), s.at(od ? 5.f : 0.f, 1.5f, ya), s.at(od ? 0.f : 5.f, 1.5f, yh),
             s.at(od ? 0.f : 5.f, 0.3f, yh), con2);
      k.quad(s.at(od ? 5.f : 0.f, 1.5f, ya), s.at(od ? 0.f : 5.f, 1.5f, yh),
             s.at(od ? 0.f : 5.f, 1.5f, yh + 1.05f), s.at(od ? 5.f : 0.f, 1.5f, ya + 1.05f), lat(RAIL, STEEL),
             {0, 0, 6, 1.05f});
    }
    for (float x : {-0.8f, 5.8f}) k.box(s, x - 0.1f, x + 0.1f, 1.4f, 1.6f, 0, yt + 1, steel());
  }
  k.part(700);
  for (int j = 0; j <= nb; j += 2) {
    static const C4 FC[] = {{0.85f, 0.10f, 0.10f},
                            {0.95f, 0.95f, 0.95f},
                            {0.05f, 0.20f, 0.62f},
                            {0.95f, 0.72f, 0.05f},
                            {0.92f, 0.34f, 0.08f}};
    k.flag(q.at(j * bl, df - 0.1f, yf + 0.6f), norm(q.f * 0.9f + q.o * 0.35f), 4.2f, 2.3f, 1.4f,
           FC[(j / 2 + id) % 5], (j / 2 + id) % 4);
  }
}
// open stand of scaffold tubes and planks with plastic seats, the kind put up for one weekend
void standTube(Kit &k, const Fr &q, float L, int rows, int id, C4 sa, C4 sb) {
  const float rd = 0.80f, rr = 0.42f, y0 = 1.7f;
  float B = rows * rd, yt = y0 + (rows - 1) * rr;
  int nb = std::max(1, (int)roundf(L / 9));
  float bl = L / nb;
  float off = 56.f * (id * 5 + 90);
  V3 in = -q.o;
  k.foot(q, -2, L + 2, -1.5f, B + 1.5f);
  Mt pl = pln({0.60f, 0.61f, 0.62f}, 0.5f, 0.35f), ri = pln({0.13f, 0.135f, 0.14f}, 0.8f);
  k.part();
  for (int r = 0; r < rows; r++) {
    float d = r * rd, y = y0 + r * rr;
    k.quad(q.at(0, d, y), q.at(L, d, y), q.at(L, d + rd - 0.08f, y), q.at(0, d + rd - 0.08f, y), pl);
    k.quad(q.at(0, d, y - 0.12f), q.at(L, d, y - 0.12f), q.at(L, d, y), q.at(0, d, y), pl);
    k.quad(q.at(0, d + 0.02f, y - rr), q.at(L, d + 0.02f, y - rr), q.at(L, d + 0.02f, y - 0.12f),
           q.at(0, d + 0.02f, y - 0.12f), ri);
  }
  k.box(q, 0, L, -1.2f, 0, y0 - rr - 0.1f, y0 - rr, pl, 49);
  Mt sc = lat(SCAF, {0.64f, 0.65f, 0.67f});
  k.quad(q.at(0, -0.05f, 0), q.at(L, -0.05f, 0), q.at(L, -0.05f, y0 - 0.1f), q.at(0, -0.05f, y0 - 0.1f), sc,
         {0, 0, L, y0});
  k.quad(q.at(0, B, 0), q.at(L, B, 0), q.at(L, B, yt), q.at(0, B, yt), sc, {0, 0, L, yt});
  k.quad(q.at(0, B * 0.5f, 0), q.at(L, B * 0.5f, 0), q.at(L, B * 0.5f, yt * 0.5f),
         q.at(0, B * 0.5f, yt * 0.5f), sc, {1, 0, L + 1, yt * 0.5f});
  for (float a : {0.f, L * 0.5f, L}) {
    k.quad(q.at(a, 0, 0), q.at(a, B, 0), q.at(a, B, yt), q.at(a, 0, y0), sc, {0, 0, B, yt});
  }
  k.part(420);
  Mt ra = lat(RAIL, {0.74f, 0.75f, 0.77f});
  for (float a : {0.f, L})
    k.quad(q.at(a, 0, y0), q.at(a, B, yt + 0.1f), q.at(a, B, yt + 1.25f), q.at(a, 0, y0 + 1.15f), ra,
           {0, 0, B, 1.05f});
  k.quad(q.at(0, B, yt), q.at(L, B, yt), q.at(L, B, yt + 1.3f), q.at(0, B, yt + 1.3f), ra, {0, 0, L, 1.05f});
  k.quad(q.at(0, -1.15f, y0 - rr), q.at(L, -1.15f, y0 - rr), q.at(L, -1.15f, y0 - rr + 1.05f),
         q.at(0, -1.15f, y0 - rr + 1.05f), ra, {0, 0, L, 1.05f});
  int al = k.I(24);
  for (int j = 0; j < nb; j++) {
    k.board(q.at((j + 0.5f) * bl, -1.24f, 0.12f), in, bl - 0.08f, 1.12f, al + j / 2, 16, 2);
    if ((j + id) % 3)
      k.board(q.at((j + 0.5f) * bl, B + 0.06f, yt - 1.9f), q.o, bl - 0.1f, 1.5f, al + j, 16, 2);
  }
  for (int j = 0; j < nb; j++) {
    k.part(260);
    int ns = (int)((bl - 1.1f) * 2 + 0.02f);
    float x0 = (j + 0.5f) * bl - ns * 0.25f, x1 = x0 + ns * 0.5f;
    C4 c = mul((j + id) % 2 ? sa : sb, 0.82f);
    for (int r = 0; r < rows; r++) {
      float d = r * rd, y = y0 + r * rr;
      Mt s = lat(SEAT, c);
      k.quad(q.at(x0, d + 0.55f, y + 0.32f), q.at(x1, d + 0.55f, y + 0.32f), q.at(x1, d + 0.62f, y + 0.74f),
             q.at(x0, d + 0.62f, y + 0.74f), s, {0, 0, x1 - x0, 0.46f});
      s.b = 1;
      k.quad(q.at(x0, d + 0.2f, y + 0.40f), q.at(x1, d + 0.2f, y + 0.40f), q.at(x1, d + 0.57f, y + 0.38f),
             q.at(x0, d + 0.57f, y + 0.38f), s, {0, 0, x1 - x0, 0.40f});
      crowd(k.w, q, x0, x1, r, d, y, off, 1);
    }
  }
  // stair aisles: grey grating steps with worn yellow edges, a rail down the middle, somebody on the way to
  // his seat
  k.part(260);
  {
    float aw = (bl - (int)((bl - 1.1f) * 2 + 0.02f) * 0.5f) / 2 - 0.02f;
    Mt gr = srf(CONC, {0.46f, 0.465f, 0.47f}), ye = pln({0.62f, 0.52f, 0.12f}, 0.8f);
    for (int j = 0; j <= nb; j++) {
      float a = j * bl, l = j ? -aw : 0.02f, h = j < nb ? aw : -0.02f;
      for (int r = 0; r < rows - 1; r++) {
        float d = r * rd, y = y0 + r * rr;
        k.box(q, a + l, a + h, d + rd * 0.5f, d + rd, y, y + rr * 0.5f, gr, 17);
        k.quad(q.at(a + l, d + rd * 0.5f, y + rr * 0.5f + 0.004f),
               q.at(a + h, d + rd * 0.5f, y + rr * 0.5f + 0.004f),
               q.at(a + h, d + rd * 0.5f + 0.05f, y + rr * 0.5f + 0.004f),
               q.at(a + l, d + rd * 0.5f + 0.05f, y + rr * 0.5f + 0.004f), ye);
      }
      if (j > 0 && j < nb) {
        k.quad(q.at(a, rd, y0 + rr), q.at(a, B - rd * 2, yt - rr), q.at(a, B - rd * 2, yt - rr + 0.95f),
               q.at(a, rd, y0 + rr + 0.95f), lat(RAIL, {0.55f, 0.56f, 0.58f}), {0, 0, B, 1.05f});
        for (int e = 0, m = k.I(4); e < m; e++) {
          int r = k.I(rows - 1);
          person(k, q.at(a + (k.P(0.5f) ? 0.28f : -0.28f), r * rd + 0.25f, y0 + r * rr),
                 norm(in * (k.P(0.6f) ? 1.f : -1.f) + q.f * k.R(-0.5f, 0.5f)), shirt(k), k.I(12));
        }
      }
    }
  }
  k.part(260);
  for (int s = 0; s < 2; s++) {
    float a = s ? L + 0.1f : -1.3f;
    for (int e = 0; e < 7; e++)
      k.box(q, a, a + 1.2f, -2.4f + e * 0.3f - 0.4f, -2.4f + e * 0.3f - 0.1f, e * 0.2f, e * 0.2f + 0.05f, pl,
            49);
  }
  k.part(600);
  for (float a : {0.3f, L - 0.3f})
    k.flag(q.at(a, B, yt), norm(q.f * 0.9f + q.o * 0.35f), 5.f, 2.1f, 1.3f,
           (id & 1) ? C4{0.92f, 0.34f, 0.08f} : C4{0.05f, 0.25f, 0.62f}, id % 4);
}
// ------------------------------------------------------------ buildings
const float FH[9] = {3.15f, 3.15f, 3.1f, 3.6f, 3.1f, 3.5f, 4.2f, 3.7f, 3.3f};
const int FT[10][2] = {{16, 10}, {14, 8},  {6, 6},  {6, 6},  {6, 6},
                       {16, 12}, {12, 12}, {16, 8}, {8, 12}, {12, 12}};
const float FW[10] = {1.5f, 1.5f, 3.6f, 3.6f, 3.6f, 1.9f, 2.6f, 1.6f, 3.4f, 2.6f},
            FHF[10] = {3.6f, 3.6f, 3.5f, 3.5f, 3.5f, 3.3f, 3.4f, 3.8f, 3.3f, 3.4f};
struct Side {
  V3 mid, n;
  float wd;
};
void sides(const Fr &q, float a0, float a1, float d0, float d1, Side *s) {
  s[0] = {q.at((a0 + a1) / 2, d0, 0), -q.o, a1 - a0};
  s[1] = {q.at((a0 + a1) / 2, d1, 0), q.o, a1 - a0};
  s[2] = {q.at(a0, (d0 + d1) / 2, 0), -q.f, d1 - d0};
  s[3] = {q.at(a1, (d0 + d1) / 2, 0), q.f, d1 - d0};
}
void windows(Kit &k, const Side &s, float y, int floors, int layer, int style, float pitch, C4 c,
             float seed) {
  float nb = std::max(1.f, roundf(s.wd / pitch));
  float p = s.wd / nb;
  c.a = seed;
  k.panel(s.mid + V3(0, y, 0), s.n, s.wd, floors * FH[style],
          {WIN, layer, style, (int)clampf((p - 2) / 3 * 255 + 0.5f, 0, 255), c}, {0, 0, nb, (float)floors});
}
void scan(Kit &k, const Side &s, float y, int floors, int layer, C4 c, float seed) {
  float nb = std::max(1.f, roundf(s.wd / FW[layer]));
  c.a = seed;
  float u = (float)k.I(FT[layer][0]), v = (float)k.I(FT[layer][1]);
  k.panel(s.mid + V3(0, y, 0), s.n, s.wd, floors * FHF[layer], {FAC, layer, 0, 0, c},
          {u / FT[layer][0], v / FT[layer][1], (u + nb) / FT[layer][0], (v + floors) / FT[layer][1]});
}
void roofKit(Kit &k, const Fr &q, float a0, float a1, float d0, float d1, float y, bool big,
             float seen) { // what sits on a flat roof
  k.box(q, a0, a1, d0, d1, y - 0.01f, y, srf(BITU, {0.42f, 0.42f, 0.42f}), 16);
  k.part(seen);
  float w = a1 - a0, d = d1 - d0;
  if (w < 6 || d < 6) return;
  {
    float a = k.R(a0 + 1, a1 - 5), e = k.R(d0 + d * 0.35f, d1 - 4.5f);
    k.box(q, a, a + k.R(3, 4.5f), e, e + k.R(3, 4), y, y + (big ? 3.6f : 2.7f),
          srf(PLAS, {0.66f, 0.65f, 0.63f}), 31);
  }
  int n = k.I(3) + (big ? 4 : 1);
  for (int i = 0; i < n; i++) {
    float a = k.R(a0 + 1, a1 - 2.5f), e = k.R(d0 + 1, d1 - 2), s = big ? k.R(1.2f, 2.8f) : k.R(0.7f, 1.3f);
    k.box(q, a, a + s, e, e + s * 0.8f, y + 0.25f, y + 0.25f + s * k.R(0.6f, 0.9f),
          pln({0.70f, 0.71f, 0.70f}, 0.55f, 0.2f));
  }
  if (k.P(0.45f)) {
    float a = k.R(a0 + 2, a1 - 2), e = k.R(d0 + 2, d1 - 2);
    k.tube(q.at(a, e, y + 0.8f), q.at(a, e, y + 2.6f), 1.0f, 1.0f, 9, pln({0.62f, 0.64f, 0.63f}, 0.6f), true);
    for (float x : {-0.7f, 0.7f})
      k.box(q, a + x - 0.06f, a + x + 0.06f, e - 0.7f, e + 0.7f, y, y + 0.85f, steel(), 15);
  }
  for (int i = 0, m = 1 + k.I(3); i < m; i++) {
    float a = k.R(a0 + 1, a1 - 1), e = k.R(d0 + 1, d1 - 1), h = big ? k.R(4, 11) : k.R(2, 4);
    k.beam(q.at(a, e, y), q.at(a, e, y + h), big ? 0.07f : 0.03f, steel(), 3);
    if (!big)
      for (float z : {0.75f, 0.85f, 0.95f})
        k.wire(q.at(a - 0.6f, e, y + h * z), q.at(a + 0.6f, e, y + h * z), 0.02f, steel());
  }
}
void hip(Kit &k, const Fr &q, float a0, float a1, float d0, float d1, float y, float rise, const Mt &m,
         bool gable = false, bool caps = false, bool plain = false) {
  float ov = 0.5f;
  a0 -= ov;
  a1 += ov;
  d0 -= ov;
  d1 += ov;
  float w = a1 - a0, d = d1 - d0;
  V3 A = q.at(a0, d0, y), B = q.at(a1, d0, y), C = q.at(a1, d1, y), D = q.at(a0, d1, y), E, F;
  if (w >= d) {
    float in = gable ? 0.f : d * 0.42f;
    E = q.at(a0 + in, (d0 + d1) / 2, y + rise);
    F = q.at(a1 - in, (d0 + d1) / 2, y + rise);
    k.quad(A, B, F, E, m);
    k.quad(C, D, E, F, m);
    if (!gable) {
      k.quad(D, A, E, E, m);
      k.quad(B, C, F, F, m);
    }
  } else {
    float in = gable ? 0.f : w * 0.42f;
    E = q.at((a0 + a1) / 2, d0 + in, y + rise);
    F = q.at((a0 + a1) / 2, d1 - in, y + rise);
    k.quad(D, A, E, F, m);
    k.quad(B, C, F, E, m);
    if (!gable) {
      k.quad(A, B, E, E, m);
      k.quad(C, D, F, F, m);
    }
  }
  if (caps) {
    Mt r = srf(CLAY, {0.42f, 0.42f, 0.42f});
    k.beam(E, F, 0.13f, r, 3);
    if (!gable) {
      bool x = w >= d;
      k.beam(A, E, 0.11f, r, 3);
      k.beam(x ? D : B, E, 0.11f, r, 3);
      k.beam(x ? B : C, F, 0.11f, r, 3);
      k.beam(x ? C : D, F, 0.11f, r, 3);
    }
  }
  if (!plain) k.box(q, a0, a1, d0, d1, y - 0.18f, y, pln({0.62f, 0.60f, 0.57f}, 0.7f), 47);
}
// a town house, block of flats, office or hotel; the d = 0 side faces the track
void house(Kit &k, const Fr &q, float W, float D, int fl, int kind,
           int fine) { // fine: 2 right at the track, 1 behind the first houses, 0 further off
  static const C4 OLD[] = {{0.87f, 0.83f, 0.75f}, {0.86f, 0.78f, 0.66f}, {0.84f, 0.74f, 0.68f},
                           {0.84f, 0.81f, 0.76f}, {0.78f, 0.76f, 0.73f}, {0.84f, 0.78f, 0.66f},
                           {0.76f, 0.66f, 0.59f}, {0.82f, 0.83f, 0.82f}};
  static const C4 NEW[] = {{0.82f, 0.82f, 0.81f},
                           {0.75f, 0.75f, 0.74f},
                           {0.81f, 0.79f, 0.75f},
                           {0.70f, 0.70f, 0.70f},
                           {0.78f, 0.72f, 0.66f}};
  k.part();
  k.foot(q, -W / 2, W / 2, 0, D);
  Side s[4];
  sides(q, -W / 2, W / 2, 0, D, s);
  float seed = k.R(0, 1), g = 4.2f;
  V3 in = -q.o;
  float a0 = -W / 2, a1 = W / 2;
  C4 c;
  int layer, st, base;
  float pitch;
  float top;
  if (kind == 0) {
    c = OLD[k.I(8)];
    layer = k.P(0.72f) ? PLAS : k.P(0.5f) ? STONE : BRICK;
    st = k.P(0.5f) ? 0 : k.P(0.5f) ? 5 : 1;
    pitch = k.R(2.5f, 3.2f);
    base = k.P(0.5f) ? STONE : PLAS;
  } else if (kind == 1) {
    c = NEW[k.I(5)];
    layer = k.P(0.8f) ? PLAS : BRICK;
    st = k.P(0.45f) ? 4 : k.P(0.5f) ? 2 : 1;
    pitch = st == 4 ? k.R(3.6f, 4.6f) : k.R(2.9f, 3.8f);
    base = CONC;
  } else {
    c = NEW[k.I(5)];
    layer = k.P(0.5f) ? CONC : PLAS;
    st = k.P(0.5f) ? 3 : 7;
    pitch = k.R(2.2f, 3.4f);
    base = CONC;
  }
  if (layer == BRICK) {
    float e = k.R(0.50f, 0.66f);
    c = {e, e * 0.97f, e * 0.94f};
  }
  if (layer == STONE) {
    float e = k.R(0.72f, 0.86f);
    c = {e, e * 0.98f, e * 0.95f};
  }
  int sl = kind == 2 && k.P(0.55f) ? k.facade() : -1;
  float fh = sl >= 0 ? FHF[sl] : FH[st];
  top = g + fl * fh;
  k.eave = kind == 0 ? q.c.y + top : 0;
  for (int e = 0; e < 4; e++) {
    if (e == 0 || k.P(0.5f))
      windows(k, s[e], 0, 1, base, 6, k.R(3.4f, 4.4f), mul(c, 0.92f), seed);
    else
      k.panelM(s[e].mid, s[e].n, s[e].wd, g, srf(base, mul(c, 0.92f)));
    if (sl >= 0)
      scan(k, s[e], g, fl, sl, {0.8f, 0.8f, 0.8f}, seed);
    else if (e >= 2 && kind == 0 && k.P(0.45f)) {
      k.panelM(s[e].mid + V3(0, g, 0), s[e].n, s[e].wd, top - g, srf(layer, c));
      V3 rt = cross(V3(0, 1, 0), s[e].n);
      float sw = s[e].wd;
      bool adv = k.P(0.38f) && fl > 2;
      if (!adv) {
        Side z = s[e];
        z.mid = z.mid + rt * k.R(-0.28f, 0.28f) * z.wd + z.n * 0.015f;
        z.wd = k.P(0.5f) ? 2.4f : 4.8f;
        windows(k, z, g, fl, layer, 8, 2.4f, c, seed);
      } else
        k.board(s[e].mid + s[e].n * 0.012f + V3(0, top - 1.2f - sw * 0.7f * 0.33f - 0.6f, 0), s[e].n,
                sw * 0.7f, sw * 0.7f * 0.328f, k.I(24), 0, 2);
      k.eave = 0;
      {
        float x = k.R(-0.44f, 0.44f) * sw;
        V3 b = s[e].mid + rt * x + s[e].n * 0.09f;
        k.beam(b, b + V3(0, top, 0), 0.055f, pln({0.50f, 0.48f, 0.45f}, 0.5f), 4);
        V3 z = s[e].mid + rt * (x * -0.6f) + s[e].n * 0.05f;
        k.beam(z + V3(0, g * 0.6f, 0), z + V3(0, top - 0.5f, 0), 0.022f, pln({0.12f, 0.12f, 0.12f}, 0.7f), 3);
      }
      k.eave = q.c.y + top;
    } else
      windows(k, s[e], g, fl, layer, st, pitch, c, seed);
  }
  k.eave = 0;
  Mt trim = srf(layer == BRICK ? CONC : PLAS, mul(c, 1.04f));
  auto ring = [&](float y0, float y1, float o) { k.box(q, a0 - o, a1 + o, -o, D + o, y0, y1, trim, 63); };
  if (kind == 0) {
    ring(g - 0.12f, g + 0.18f, 0.16f);
    ring(top - 0.1f, top + 0.3f, 0.45f);
  } else {
    ring(g - 0.25f, g + 0.1f, 0.06f);
  }
  if (kind == 0 && k.P(0.6f)) {
    hip(k, q, a0, a1, 0, D, top + 0.32f, std::min(W, D) * 0.22f,
        srf(k.P(0.75f) ? CLAY : SLATE, {0.60f, 0.585f, 0.57f}), false, true);
    for (int e = 0, m = 1 + k.I(3); e < m; e++) {
      float x = k.R(a0 + 1, a1 - 1.8f), z = k.R(D * 0.2f, D * 0.7f),
            y1 = top + std::min(W, D) * 0.22f + k.R(0.7f, 1.3f);
      k.box(q, x, x + 0.75f, z, z + 0.5f, top, y1, srf(k.P(0.5f) ? BRICK : PLAS, {0.50f, 0.48f, 0.46f}), 15);
      k.box(q, x - 0.08f, x + 0.83f, z - 0.08f, z + 0.58f, y1, y1 + 0.1f, pln({0.40f, 0.39f, 0.38f}, 0.8f),
            63);
    }
  } else {
    float ph = kind == 0 ? 0.5f : 1.0f;
    for (int e = 0; e < 4; e++) {
      k.panelM(s[e].mid + V3(0, top, 0), s[e].n, s[e].wd, ph, trim);
      k.panelM(s[e].mid + V3(0, top, 0) - s[e].n * 0.25f, -s[e].n, s[e].wd, ph, trim);
    }
    k.box(q, a0 - 0.04f, a1 + 0.04f, -0.04f, 0.29f, top + ph, top + ph + 0.07f, trim, 19);
    k.box(q, a0 - 0.04f, a1 + 0.04f, D - 0.29f, D + 0.04f, top + ph, top + ph + 0.07f, trim, 19);
    k.box(q, a0 - 0.04f, a0 + 0.29f, 0, D, top + ph, top + ph + 0.07f, trim, 28);
    k.box(q, a1 - 0.29f, a1 + 0.04f, 0, D, top + ph, top + ph + 0.07f, trim, 28);
    roofKit(k, q, a0 + 0.25f, a1 - 0.25f, 0.25f, D - 0.25f, top + 0.05f, false, 700);
  }
  if (!fine) return;
  k.part(300); // balconies, awnings, shop signs
  if (sl < 0 && st != 4 && st != 7 && st != 3) {
    int nb = std::max(1, (int)roundf(W / pitch));
    float p = W / nb;
    bool full = kind == 1 && k.P(0.6f);
    int rk = kind == 0 ? IRON : k.P(0.5f) ? GLAS : RAIL;
    C4 rc = kind == 0    ? C4{0.14f, 0.15f, 0.15f}
            : rk == GLAS ? C4{0.75f, 0.82f, 0.82f}
                         : C4{0.82f, 0.83f, 0.84f};
    int gr = full ? nb : 1 + k.I(2), ev = full ? nb : gr + 1 + k.I(2), of = k.I(2);
    float dp = kind == 0 ? 0.85f : 1.45f;
    Mt sb = srf(CONC, mul(c, 0.98f));
    for (int f = 0; f < fl; f++) {
      if (kind == 0 && f == fl - 1 && k.P(0.4f)) continue;
      for (int j = full ? 0 : of; j + gr <= nb; j += ev) {
        if (!full && k.P(0.16f)) continue;
        float x0 = a0 + j * p + (full ? 0.05f : 0.35f), x1 = a0 + (j + gr) * p - (full ? 0.05f : 0.35f),
              y = g + f * fh;
        k.box(q, x0, x1, -dp, 0, y - 0.16f, y + 0.02f, sb, 61);
        Uv t{0, 0, x1 - x0, 1.02f};
        Mt r = lat(rk, rc);
        k.quad(q.at(x0, -dp + 0.04f, y), q.at(x1, -dp + 0.04f, y), q.at(x1, -dp + 0.04f, y + 1.02f),
               q.at(x0, -dp + 0.04f, y + 1.02f), r, t);
        for (float x : {x0 + 0.03f, x1 - 0.03f})
          k.quad(q.at(x, -dp, y), q.at(x, 0, y), q.at(x, 0, y + 1.02f), q.at(x, -dp, y + 1.02f), r,
                 {0, 0, dp, 1.02f});
        if (full && kind == 1)
          for (int e = 1; e < nb; e += 2)
            k.quad(q.at(a0 + e * p, -dp + 0.05f, y), q.at(a0 + e * p, 0, y), q.at(a0 + e * p, 0, y + 2.6f),
                   q.at(a0 + e * p, -dp + 0.05f, y + 2.6f), srf(PLAS, c));
        if (fine > 1)
          for (float u = x0 + 0.2f; u + 1.2f < x1; u += std::max(p, 1.8f)) {
            float r2 = k.R(0, 1),
                  h = std::min(k.R(1.1f, 2.0f),
                               x1 - u - 0.1f); // plants, washing, a cloth over the rail, a cupboard, a lamp
            if (r2 < 0.24f) {
              Mt gl = lat(PLNT, {1, 1, 1, k.R(0, 1)});
              k.quad(q.at(u, -dp - 0.05f, y + 0.62f), q.at(u + h, -dp - 0.05f, y + 0.62f),
                     q.at(u + h, -dp - 0.05f, y + 1.62f), q.at(u, -dp - 0.05f, y + 1.62f), gl, {0, 0, h, 1});
              k.box(q, u + 0.05f, u + h - 0.05f, -dp - 0.02f, -dp + 0.2f, y + 0.72f, y + 0.92f,
                    pln(k.P(0.5f) ? C4{0.40f, 0.22f, 0.15f} : C4{0.42f, 0.42f, 0.40f}, 0.7f), 17);
            } else if (r2 < 0.38f)
              k.quad(q.at(u, -dp + 0.12f, y + 0.95f), q.at(u + h, -dp + 0.12f, y + 0.95f),
                     q.at(u + h, -dp + 0.12f, y + 1.95f), q.at(u, -dp + 0.12f, y + 1.95f),
                     lat(LAUN, {1, 1, 1, k.R(0, 1)}), {0, 0, h, 1});
            else if (r2 < 0.48f) {
              static const C4 CL[] = {{0.62f, 0.60f, 0.55f},
                                      {0.35f, 0.42f, 0.36f},
                                      {0.60f, 0.46f, 0.28f},
                                      {0.46f, 0.20f, 0.18f},
                                      {0.36f, 0.40f, 0.46f}};
              float l = std::max(x0, u - 0.2f), r = std::min(x1, l + (full ? p - 0.1f : 9.f));
              k.quad(q.at(l, -dp + 0.02f, y + 0.08f), q.at(r, -dp + 0.02f, y + 0.08f),
                     q.at(r, -dp + 0.02f, y + 0.98f), q.at(l, -dp + 0.02f, y + 0.98f),
                     {FAB, 0, 0, 0, CL[k.I(5)]});
              if (!full) u = x1;
            } else if (r2 < 0.58f)
              k.box(q, u, u + 0.8f, -0.45f, -0.04f, y, y + k.R(0.9f, 1.8f),
                    pln(k.P(0.5f) ? C4{0.55f, 0.54f, 0.50f} : C4{0.30f, 0.26f, 0.22f}, 0.6f), 29);
          }
        if (k.P(0.22f)) {
          float x = k.R(x0, std::max(x0, x1 - 1.6f));
          k.quad(q.at(x, -dp - 0.1f, y + fh - 1.05f), q.at(x + 1.8f, -dp - 0.1f, y + fh - 1.05f),
                 q.at(x + 1.8f, -0.02f, y + fh - 0.35f), q.at(x, -0.02f, y + fh - 0.35f),
                 {FAB, 0, 5, k.I(255), k.P(0.5f) ? C4{0.80f, 0.42f, 0.20f} : C4{0.24f, 0.42f, 0.34f}});
        }
      }
    }
  }
  if (sl >= 0)
    for (int f = 1; f <= fl; f++)
      k.box(q, a0 - 0.12f, a1 + 0.12f, -0.12f, 0, g + f * fh - 0.32f, g + f * fh - 0.1f, trim, 49);
  for (float x : {a0 + 0.18f, a1 - 0.18f})
    if (kind == 0 && k.P(0.7f))
      k.beam(q.at(x, -0.09f, 0), q.at(x, -0.09f, top), 0.055f, pln({0.52f, 0.50f, 0.47f}, 0.5f), 4);
  if (kind < 2 && sl < 0)
    for (int j = 0, m = fine > 1 ? 3 + k.I(kind ? 9 : 6) : 2; j < m; j++) {
      int nb = std::max(1, (int)roundf(W / pitch));
      float p = W / nb, x = a0 + (k.I(nb) + (k.P(0.3f) ? 0.5f : 1.f)) * p - 0.42f,
            y = g + k.I(fl) * fh + (k.P(0.5f) ? 0.12f : fh - 0.95f), tn = k.R(0.50f, 0.72f);
      if (x < a0 + 0.1f || x + 0.84f > a1) continue;
      k.box(q, x, x + 0.84f, -0.36f, -0.04f, y, y + 0.56f, pln({tn, tn, tn * 0.95f}, 0.5f), y > 9 ? 45 : 29);
      k.disc(q.at(x + 0.3f, -0.365f, y + 0.28f), in, 0.22f, 7, pln({0.13f, 0.13f, 0.135f}, 0.6f));
      if (fine > 1 && k.P(0.6f)) {
        float z = y - k.R(0.8f, 2.6f);
        k.quad(q.at(x + 0.78f, -0.03f, z), q.at(x + 0.82f, -0.03f, z), q.at(x + 0.82f, -0.03f, y + 0.1f),
               q.at(x + 0.78f, -0.03f, y + 0.1f), pln({0.58f, 0.57f, 0.54f}, 0.6f));
      }
    }
  if (fine > 1 && kind < 2 && sl < 0) {
    for (int j = 0, m = k.I(5); j < m; j++) {
      V3 c = q.at(k.R(a0 + 0.5f, a1 - 0.5f), -0.42f, g + k.I(fl) * fh + k.R(0.4f, 2.3f)),
         dn = norm(in + q.f * k.R(-0.7f, 0.7f) + V3(0, 0.5f, 0));
      k.disc(c, dn, 0.30f, 8, pln({0.56f, 0.56f, 0.55f}, 0.6f));
      k.beam(c, c - in * 0.4f - V3(0, 0.15f, 0), 0.018f, dark(), 3);
    } // dishes, and cables that run along and down the wall
    Mt cb = pln({0.07f, 0.07f, 0.075f}, 0.8f);
    for (int j = 0, m = 1 + k.I(3); j < m; j++) {
      float x = k.R(a0 + 0.4f, a1 - 0.4f), y = g + k.I(fl) * fh + fh - 0.28f,
            x2 = clampf(x + k.R(-7, 7), a0 + 0.2f, a1 - 0.2f);
      if (x > x2) std::swap(x, x2);
      k.quad(q.at(x, -0.02f, y - 0.015f), q.at(x2, -0.02f, y - 0.115f), q.at(x2, -0.02f, y - 0.09f),
             q.at(x, -0.02f, y + 0.01f), cb);
      k.quad(q.at(x2 - 0.013f, -0.02f, 3.4f), q.at(x2 + 0.013f, -0.02f, 3.4f),
             q.at(x2 + 0.013f, -0.02f, y - 0.1f), q.at(x2 - 0.013f, -0.02f, y - 0.1f), cb);
    }
  }
  {
    int n = std::max(1, (int)(W / 7));
    float p = W / n;
    for (int j = 0; j < n; j++) {
      float a = a0 + (j + 0.5f) * p;
      if (k.P(0.75f))
        k.strip(q.at(a, -0.12f, 3.35f), in, std::min(p * 0.8f, 4.6f), std::min(p * 0.8f, 4.6f) / 8, 0,
                k.I(16));
      if (k.P(0.4f)) {
        C4 ac = k.P(0.5f)   ? C4{0.70f, 0.16f, 0.14f}
                : k.P(0.5f) ? C4{0.10f, 0.32f, 0.24f}
                            : C4{0.88f, 0.84f, 0.74f};
        float h = p * 0.42f;
        k.quad(q.at(a - h, -1.7f, 2.35f), q.at(a + h, -1.7f, 2.35f), q.at(a + h, -0.05f, 3.2f),
               q.at(a - h, -0.05f, 3.2f), {FAB, 0, 5, k.I(255), ac});
        k.quad(q.at(a - h, -1.7f, 2.1f), q.at(a + h, -1.7f, 2.1f), q.at(a + h, -1.7f, 2.35f),
               q.at(a - h, -1.7f, 2.35f), {FAB, 0, 5, 0, ac});
      }
    }
  }
}
template <class F>
void treeRow(Kit &k, F at, float L, float s) { // a belt of wood through the points at(0..1): round pieces of
                                               // wood one behind the other, thinner towards the ends
  int n = std::max(2, (int)(L / 12)), kd = 11 + (k.P(0.4f) ? 1 : k.P(0.35f) ? 2 : 0);
  for (int i = 0; i < n; i++) {
    float u = (i + k.R(0.2f, 0.8f)) / n;
    V3 p = at(u);
    float e = fabsf(2 * u - 1);
    k.w.trees.push_back({p.x + k.R(-4, 4), p.y - 0.3f, p.z + k.R(-4, 4), 0, k.R(0, 6.28f),
                         22 * s * (1 - 0.35f * e * e * e) * k.R(0.82f, 1.12f), k.R(0, 1), kd + 0.4f});
  }
}
void block(Kit &k, const Fr &q, float W, float D, int fl,
           int lod) { // plain house for the streets further back
  static const C4 PC[] = {{0.84f, 0.81f, 0.76f}, {0.80f, 0.74f, 0.65f}, {0.85f, 0.77f, 0.63f},
                          {0.74f, 0.72f, 0.70f}, {0.81f, 0.69f, 0.60f}, {0.86f, 0.85f, 0.82f},
                          {0.83f, 0.73f, 0.56f}, {0.82f, 0.80f, 0.77f}};
  C4 c = PC[k.I(8)];
  float seed = k.R(0, 1);
  int ly = k.P(0.72f) ? PLAS : k.P(0.6f) ? BRICK : CONC;
  if (ly == BRICK) c = {0.56f, 0.54f, 0.52f};
  int sl = fl > 6 && k.P(0.6f) ? k.facade() : -1, st = k.P(0.4f) ? 2 : k.P(0.5f) ? 0 : k.P(0.5f) ? 5 : 3;
  float fh = sl >= 0 ? FHF[sl] : FH[st], H = fl * fh;
  k.foot(q, -W / 2, W / 2, 0, D);
  Side s[4];
  sides(q, -W / 2, W / 2, 0, D, s);
  float pit = k.R(2.6f, 3.6f);
  bool pitched = sl < 0 && fl < 7 && k.P(0.42f);
  k.eave = pitched ? q.c.y + H + 0.02f : 0;
  for (int e = 0; e < 4; e++)
    if (sl >= 0)
      scan(k, s[e], 0, fl, sl, {0.85f, 0.85f, 0.85f}, seed);
    else if (e >= 2 && k.P(0.5f))
      k.panelM(s[e].mid, s[e].n, s[e].wd, H, srf(ly, c));
    else
      windows(k, s[e], 0, fl, ly, st, pit, c, seed);
  k.eave = 0;
  float a = W / 2;
  if (pitched) {
    float rt = k.R(0.50f, 0.66f);
    Mt rf = srf(k.P(0.8f) ? CLAY : SLATE, {rt, rt * 0.98f, rt * 0.96f});
    hip(k, q, -a, a, 0, D, H + 0.18f, std::min(W, D) * 0.2f, rf, false, false, lod == 2);
    return;
  }
  Mt trim = srf(PLAS, mul(c, 0.95f));
  if (lod == 2) {
    k.box(q, -a, a, 0, D, H - 0.01f, H, srf(BITU, {0.45f, 0.45f, 0.45f}), 16);
    return;
  }
  for (auto &e : s) {
    k.panelM(e.mid + V3(0, H, 0), e.n, e.wd, 0.9f, trim);
    if (lod == 0) k.panelM(e.mid + V3(0, H, 0) - e.n * 0.3f, -e.n, e.wd, 0.9f, trim);
  }
  k.box(q, -a, a, 0, D, H + 0.04f, H + 0.05f, srf(BITU, {0.45f, 0.45f, 0.45f}), 16);
  if (lod == 0 || k.P(0.5f)) {
    float x = k.R(-a + 1, a - 5), z = k.R(1, D - 5);
    k.box(q, x, x + 3.6f, z, z + 3.4f, H, H + 2.8f, trim, 31);
  }
  if (lod == 0)
    for (int i = 0, n = 1 + k.I(3); i < n; i++) {
      float x = k.R(-a + 1, a - 2.5f), z = k.R(1, D - 2.5f), z2 = k.R(0.8f, 1.6f);
      k.box(q, x, x + z2, z, z + z2, H + 0.2f, H + 0.2f + z2 * 0.7f, pln({0.70f, 0.71f, 0.70f}, 0.55f, 0.2f),
            31);
    }
}
void tower(Kit &k, const Fr &q, float W, float D, int fl, int layer) { // tall block with a scanned skin
  k.part();
  k.foot(q, -W / 2, W / 2, 0, D);
  W = roundf(W / FW[layer]) * FW[layer];
  D = roundf(D / FW[layer]) * FW[layer];
  float fh = FHF[layer], H = 6 + fl * fh, seed = k.R(0, 1);
  C4 t{k.R(0.82f, 1), k.R(0.84f, 1), k.R(0.86f, 1)};
  Side s[4];
  int cut = fl > 12 && k.P(0.6f) ? fl - 2 - k.I(5) : fl;
  float in2 = cut < fl ? k.R(1.5f, 4) : 0;
  Mt trim = srf(CONC, {0.62f, 0.62f, 0.61f});
  sides(q, -W / 2 - 1.5f, W / 2 + 1.5f, -1.5f, D + 1.5f, s);
  for (auto &e : s) windows(k, e, 0, 1, CONC, 7, 3.2f, {0.55f, 0.55f, 0.55f}, seed);
  k.box(q, -W / 2 - 1.8f, W / 2 + 1.8f, -1.8f, D + 1.8f, 3.7f, 6, trim, 31);
  sides(q, -W / 2, W / 2, 0, D, s);
  for (auto &e : s) scan(k, e, 6, cut, layer, t, seed);
  if (cut < fl) {
    sides(q, -W / 2 + in2, W / 2 - in2, in2, D - in2, s);
    k.box(q, -W / 2, W / 2, 0, D, 6 + cut * fh, 6.9f + cut * fh, trim, 31);
    for (auto &e : s) scan(k, e, 6 + cut * fh, fl - cut, layer, t, seed);
  }
  float a = W / 2 - in2, d0 = in2, d1 = D - in2;
  k.box(q, -a - 0.2f, a + 0.2f, d0 - 0.2f, d1 + 0.2f, H, H + 1.3f, trim, 31);
  k.box(q, -a * 0.55f, a * 0.5f, d0 + (d1 - d0) * 0.25f, d0 + (d1 - d0) * 0.75f, H + 1.3f, H + 4.6f,
        {LAT, SLAT, 0, 0, {0.52f, 0.53f, 0.54f}}, 15);
  roofKit(k, q, -a, a, d0, d1, H + 1.31f, true, 1e9f);
  if (k.P(0.5f))
    for (int e = 1; e < (int)(W / FW[layer] / 2); e++) {
      float x = -W / 2 + e * FW[layer] * 2;
      k.box(q, x - 0.09f, x + 0.09f, -0.35f, 0, 6, 6 + cut * fh, trim, 13);
    }
}
// ------------------------------------------------------------ pit building and paddock
void person(
    Kit &k, V3 p, V3 face, C4 top, int who,
    float sh) { // who: 0-11, the standing people of crowd_c.dds, + 16 in overalls; the vertex shader turns
                // the card. Nobody looks like the last four; sh: how far his shadow may reach over the floor
  if (who > 99)
    who -= 100;
  else
    for (int e = 0; e < 11 && (who % 16 == k.seen[0] || who % 16 == k.seen[1] || who % 16 == k.seen[2] ||
                               who % 16 == k.seen[3]);
         e++)
      who = who / 16 * 16 + (who % 16 + 5) % 12;
  for (int e = 3; e > 0; e--) k.seen[e] = k.seen[e - 1];
  k.seen[0] = who % 16;
  Mt t = lat(MAN, top);
  t.b = who;
  t.w = k.I(255);
  uint32_t s = (uint32_t)k.m.v.size();
  for (int e = 0; e < 4; e++) k.vt(p, face, e == 1 || e == 2 ? 0.55f : -0.55f, e > 1 ? 2.2f : 0.f, t);
  k.ix(s);
  Mt f = lat(FOOT, {0, 0, 0, sh / 2.55f});
  s = (uint32_t)k.m.v.size();
  for (int e = 0; e < 4; e++) k.vt(p + V3(0, 0.012f, 0), Y, e == 1 || e == 2 ? sh : -sh, e > 1 ? sh : -sh, f);
  k.ix(s);
}
int crewman(Kit &k) {
  static const int C[] = {1, 7, 9, 5, 3, 2, 11};
  return C[(k.crew += 1 + k.I(2)) % 7] + (k.P(0.6f) ? 116 : 100);
} // + 100: the crew takes turns by itself
C4 shirt(Kit &k) {
  static const C4 T[] = {{0.17f, 0.19f, 0.26f}, {0.64f, 0.635f, 0.62f}, {0.13f, 0.13f, 0.14f},
                         {0.38f, 0.17f, 0.16f}, {0.36f, 0.38f, 0.40f},  {0.24f, 0.31f, 0.42f},
                         {0.55f, 0.50f, 0.41f}, {0.22f, 0.30f, 0.24f}};
  return T[k.I(8)];
}
void shed(Kit &k, const Fr &q, float W, float D, float h, C4 c, bool old);
void lorry(Kit &k, const Fr &q, C4 c, int team) {
  Mt b = pln(c, 0.3f, 0.1f, 1), dk = dark();
  k.box(q, -1.27f, 1.27f, 3.2f, 16.6f, 1.05f, 4.0f, b, 31);
  k.box(q, -1.2f, 1.2f, 4.2f, 14, 0.45f, 1.05f, pln({0.3f, 0.3f, 0.32f}, 0.5f), 15);
  k.box(q, -1.22f, 1.22f, 0, 2.3f, 0.5f, 3.5f, b, 31);
  k.quad(q.at(-1.1f, -0.02f, 1.9f), q.at(1.1f, -0.02f, 1.9f), q.at(1.05f, -0.02f, 3.0f),
         q.at(-1.05f, -0.02f, 3.0f), pln({0.05f, 0.06f, 0.07f}, 0.06f, 0, 1));
  for (float x : {-1.24f, 1.24f})
    k.quad(q.at(x, 0.4f, 2.0f), q.at(x, 1.5f, 2.0f), q.at(x, 1.5f, 3.0f), q.at(x, 0.4f, 3.0f),
           pln({0.05f, 0.06f, 0.07f}, 0.06f, 0, 1));
  for (float s : {-1.f, 1.f}) k.strip(q.at(s * 1.29f, 10, 1.9f), q.f * s, 11, 1.38f, 1, team, 6);
  for (float d : {1.2f, 3.9f, 12.2f, 13.5f, 14.8f})
    for (float x : {-1.25f, 0.95f})
      k.tube(q.at(x, d, 0.5f), q.at(x + 0.3f, d, 0.5f), 0.5f, 0.5f, 9, dk, true);
}
void tent(Kit &k, const Fr &q, float w, float d, float h, C4 c, int pat) {
  c.a = k.R(0, 1);
  Mt t{FAB, 0, pat, 0, c};
  float r = h + w * 0.32f;
  V3 a = q.at(-w / 2, 0, h), b = q.at(w / 2, 0, h), e = q.at(w / 2, d, h), f = q.at(-w / 2, d, h),
     g0 = q.at(0, 0, r), g1 = q.at(0, d, r);
  k.quad(f, a, g0, g1, t);
  k.quad(b, e, g1, g0, t);
  k.quad(a, b, g0, g0, t);
  k.quad(e, f, g1, g1, t);
  k.quad(q.at(-w / 2, d, 0), q.at(-w / 2, 0, 0), a, f, t);
  k.quad(q.at(w / 2, 0, 0), q.at(w / 2, d, 0), e, b, t);
  k.quad(q.at(w / 2, d, 0), q.at(-w / 2, d, 0), f, e, t);
  for (float x : {-w / 2, w / 2}) k.beam(q.at(x, 0, 0), q.at(x, 0, h), 0.05f, white(), 4);
  k.quad(q.at(-w / 2, d * 0.8f, 0), q.at(w / 2, d * 0.8f, 0), q.at(w / 2, d * 0.8f, h),
         q.at(-w / 2, d * 0.8f, h), pln({0.36f, 0.35f, 0.34f}, 0.9f));
}
void pagoda(Kit &k, const Fr &q, float w, C4 c) {
  c.a = k.R(0, 1);
  Mt t{FAB, 0, 4, 0, c};
  float h = 2.4f;
  V3 p[4] = {q.at(-w / 2, 0, h), q.at(w / 2, 0, h), q.at(w / 2, w, h), q.at(-w / 2, w, h)}, m[4],
     top = q.at(0, w / 2, h + w * 0.55f), md = q.at(0, w / 2, h + w * 0.16f);
  for (int i = 0; i < 4; i++) m[i] = mix(p[i], md, 0.62f);
  for (int i = 0; i < 4; i++) {
    int j = (i + 1) & 3;
    k.quad(p[i], p[j], m[j], m[i], t);
    k.quad(m[i], m[j], top, top, t);
    k.quad(p[i] - V3(0, 0.3f, 0), p[j] - V3(0, 0.3f, 0), p[j], p[i], t);
    k.beam(q.at(i == 1 || i == 2 ? w / 2 : -w / 2, i > 1 ? w : 0, 0), p[i], 0.04f, white(), 3);
  }
  k.box(q, -w / 2 + 0.3f, w / 2 - 0.3f, w * 0.3f, w * 0.38f, 0, 1.05f, white(), 31);
}
void container(Kit &k, const Fr &q, C4 c, bool two) {
  for (int e = 0; e <= (two ? 1 : 0); e++) {
    k.box(q, 0, 6.06f, 0, 2.44f, e * 2.6f + 0.02f, e * 2.6f + 2.58f, srf(CORR, c), 31);
    for (float x : {0.f, 5.94f})
      k.box(q, x, x + 0.12f, -0.02f, 0.1f, e * 2.6f, e * 2.6f + 2.6f, pln(mul(c, 0.8f), 0.5f), 13);
  }
}
void toilets(Kit &k, const Fr &q, int n) {
  for (int i = 0; i < n; i++) {
    float a = i * 1.25f;
    C4 c = i % 5 == 4 ? C4{0.30f, 0.50f, 0.36f} : C4{0.16f, 0.36f, 0.62f};
    k.box(q, a, a + 1.1f, 0, 1.1f, 0.05f, 2.2f, pln(c, 0.5f, 0, 0.3f), 31);
    k.box(q, a - 0.02f, a + 1.12f, -0.02f, 1.12f, 2.2f, 2.38f, pln({0.85f, 0.87f, 0.88f}, 0.5f), 31);
    k.quad(q.at(a + 0.18f, -0.02f, 0.15f), q.at(a + 0.92f, -0.02f, 0.15f), q.at(a + 0.92f, -0.02f, 2.05f),
           q.at(a + 0.18f, -0.02f, 2.05f), pln(mul(c, 0.72f), 0.5f));
  }
}
void screen(Kit &k, const Fr &q, int pic) { // big picture on a trailer
  Mt s = dark();
  k.foot(q, -5, 5, -1.5f, 3);
  k.box(q, -4, 4, -1.1f, 1.3f, 0.6f, 1.2f, s, 63);
  for (float x : {-3.f, 2.f, 3.f})
    k.tube(q.at(x, -1.12f, 0.45f), q.at(x, 1.32f, 0.45f), 0.45f, 0.45f, 9, s, true);
  for (float x : {-2.6f, 2.6f}) k.box(q, x - 0.2f, x + 0.2f, 0.2f, 0.6f, 1.2f, 4.2f, steel(), 15);
  for (float x : {-4.f, 4.f}) k.beam(q.at(x, -1, 0), q.at(x, 0.8f, 3.2f), 0.07f, steel(), 4);
  k.box(q, -4.9f, 4.9f, 0, 0.7f, 3.4f, 8.95f, s, 63);
  float v = 0.25f, u = pic ? 912 / 2048.f : 0;
  k.panel(q.at(0, -0.02f, 3.55f), -q.o, 9.4f, 5.25f, {SGN, 90, 1, 0, {1, 1, 1}},
          {u + 0.001f, v + 510 / 2048.f, u + 909 / 2048.f, v + 2 / 2048.f});
  k.board(q.at(0, -0.03f, 8.95f), -q.o, 6.4f, 1.05f, 10);
  k.box(q, -3.2f, 3.2f, 0, 0.3f, 8.95f, 10, s, 31);
}
void cameraStand(Kit &k, const Fr &q, float h) {
  Mt sc = lat(SCAF, {0.70f, 0.71f, 0.72f});
  float w = 1.05f;
  k.foot(q, -1.5f, 1.5f, -1.5f, 1.5f);
  for (int e = 0; e < 2; e++) {
    float s = e ? w : -w;
    k.quad(q.at(-w, s, 0), q.at(w, s, 0), q.at(w, s, h), q.at(-w, s, h), sc, {0, 0, 2.07f, h});
    k.quad(q.at(s, -w, 0), q.at(s, w, 0), q.at(s, w, h), q.at(s, -w, h), sc, {0, 0, 2.07f, h});
  }
  k.box(q, -1.2f, 1.2f, -1.2f, 1.2f, h - 0.12f, h, pln({0.5f, 0.42f, 0.32f}, 0.8f), 63);
  Mt ra = lat(RAIL, STEEL);
  for (int e = 0; e < 2; e++) {
    float s = e ? 1.15f : -1.15f;
    k.quad(q.at(-1.15f, s, h), q.at(1.15f, s, h), q.at(1.15f, s, h + 1.05f), q.at(-1.15f, s, h + 1.05f), ra,
           {0, 0, 2.3f, 1.05f});
    k.quad(q.at(s, -1.15f, h), q.at(s, 1.15f, h), q.at(s, 1.15f, h + 1.05f), q.at(s, -1.15f, h + 1.05f), ra,
           {0, 0, 2.3f, 1.05f});
  }
  Mt b = pln({0.10f, 0.10f, 0.11f}, 0.45f);
  for (float a : {0.f, 2.1f, 4.2f})
    k.beam(q.at(0, -0.35f, h + 1.25f), q.at(cosf(a) * 0.45f, -0.35f + sinf(a) * 0.45f, h), 0.025f, b, 3);
  k.box(q, -0.14f, 0.14f, -0.65f, 0.1f, h + 1.25f, h + 1.6f, b, 63);
  k.tube(q.at(0, -0.65f, h + 1.43f), q.at(0, -1.2f, h + 1.43f), 0.12f, 0.15f, 8,
         pln({0.55f, 0.56f, 0.58f}, 0.4f), true);
  person(k, q.at(0.1f, 0.5f, h), -q.o, {0.12f, 0.16f, 0.30f}, 7);
}
struct GL {
  uint8_t door, light, wl, wr, bk, ce, fr, ppl;
}; // a garage: tenths of the door that are shut, lamps (0 off, 2 half), left wall, right wall, back, middle,
   // things in front, people
static const GL GT[20] = {
    {0, 1, 0, 2, 0, 0, 1, 4}, {4, 1, 1, 4, 2, 2, 7, 2},  {0, 2, 3, 0, 4, 3, 3, 5},  {10, 0, 0, 0, 0, 0, 6, 0},
    {0, 1, 5, 1, 3, 5, 2, 3}, {0, 0, 4, 4, 2, 1, 4, 1},  {2, 1, 2, 5, 0, 4, 9, 4},  {0, 1, 6, 3, 1, 2, 5, 2},
    {7, 0, 1, 0, 2, 1, 8, 1}, {0, 1, 0, 5, 4, 3, 10, 6}, {0, 2, 1, 1, 2, 0, 0, 0},  {10, 0, 0, 0, 0, 0, 2, 0},
    {0, 1, 4, 2, 3, 4, 8, 3}, {3, 1, 5, 0, 0, 1, 1, 1},  {0, 0, 3, 6, 4, 5, 9, 4},  {0, 1, 2, 1, 2, 3, 7, 2},
    {5, 2, 0, 4, 1, 0, 2, 3}, {0, 1, 1, 3, 0, 2, 4, 5},  {10, 0, 0, 0, 0, 0, 5, 2}, {0, 1, 5, 6, 4, 5, 3, 2}};
C4 dullC(C4 c, float s, float v) {
  float m = (c.r + c.g + c.b) / 3;
  return C4{mix(m, c.r, s) * v, mix(m, c.g, s) * v, mix(m, c.b, s) * v, 1};
}
void covered(Kit &k, const Fr &q, C4 c) { // a car under its cloth
  static const float S[][4] = {
      {-2.66f, 0.55f, 0.48f, 0.12f}, {-2.56f, 0.62f, 0.52f, 0.96f}, {-2.2f, 0.68f, 0.48f, 1.0f},
      {-1.98f, 0.98f, 0.52f, 0.80f}, {-1.5f, 1.0f, 0.55f, 0.80f},   {-1.1f, 0.95f, 0.40f, 0.88f},
      {-0.5f, 0.86f, 0.22f, 1.05f},  {0.0f, 0.82f, 0.32f, 0.92f},   {0.5f, 0.78f, 0.36f, 0.72f},
      {1.0f, 0.93f, 0.36f, 0.68f},   {1.5f, 0.98f, 0.42f, 0.67f},   {1.9f, 0.92f, 0.30f, 0.50f},
      {2.4f, 0.95f, 0.22f, 0.33f},   {2.75f, 0.92f, 0.20f, 0.22f},  {2.86f, 0.86f, 0.18f, 0.03f}};
  std::vector<V3> p;
  for (auto &e : S)
    for (int j = -4; j <= 4; j++) {
      float t = fabsf((float)j), sg = j < 0 ? -1.f : 1.f, x, y;
      if (t < 0.5f) {
        x = 0;
        y = e[3];
      } else if (t < 1.5f) {
        x = e[2] * 0.55f;
        y = e[3] - 0.01f;
      } else if (t < 2.5f) {
        x = e[2];
        y = e[3] * 0.93f;
      } else if (t < 3.5f) {
        x = mix(e[2], e[1], 0.72f);
        y = e[3] * 0.48f;
      } else {
        x = e[1];
        y = 0.03f;
      }
      p.push_back(q.at(e[0] + k.R(-0.03f, 0.03f), sg * (x + k.R(-0.03f, 0.03f)),
                       std::max(0.02f, y + (t > 3 ? k.R(0, 0.08f) : k.R(-0.02f, 0.02f)))));
    }
  k.grid(p, 9, 15, {FAB, 0, 0, 0, c});
}
void chair(Kit &k, const Fr &z, C4 c) {
  Mt cl{FAB, 0, 0, 0, c}, mt = pln({0.40f, 0.41f, 0.42f}, 0.45f, 0.4f);
  k.quad(z.at(-0.24f, -0.22f, 0.44f), z.at(0.24f, -0.22f, 0.44f), z.at(0.24f, 0.22f, 0.38f),
         z.at(-0.24f, 0.22f, 0.38f), cl);
  k.quad(z.at(-0.24f, 0.22f, 0.40f), z.at(0.24f, 0.22f, 0.40f), z.at(0.24f, 0.36f, 0.88f),
         z.at(-0.24f, 0.36f, 0.88f), cl);
  for (float x : {-0.26f, 0.26f}) {
    k.beam(z.at(x, -0.26f, 0), z.at(x, 0.24f, 0.42f), 0.011f, mt, 3);
    k.beam(z.at(x, 0.28f, 0), z.at(x, -0.22f, 0.62f), 0.011f, mt, 3);
    k.beam(z.at(x, 0.22f, 0.36f), z.at(x, 0.36f, 0.9f), 0.011f, mt, 3);
  }
}
void garage(Kit &k, const Fr &s, int b, float w, float F, float D, float g0, C4 tc,
            const GL &G) { // the inside, no two alike
  V3 in = -s.o;
  float zb = D - 3;
  Mt cab = srf(CABI, b % 3 == 0   ? dullC(tc, 0.7f, 0.62f)
                     : b % 3 == 1 ? C4{0.30f, 0.31f, 0.33f}
                                  : C4{0.55f, 0.56f, 0.57f}),
     blk = pln({0.055f, 0.055f, 0.06f}, 0.7f),
     red = srf(CABI, b % 3 ? C4{0.44f, 0.10f, 0.08f} : C4{0.20f, 0.23f, 0.27f}),
     tyre = pln({0.075f, 0.075f, 0.08f}, 0.8f), wrap = pln(dullC(tc, 0.75f, 0.6f), 0.8f),
     bl{FAB, 0, 6, 0, dullC(tc, 0.75f, 0.5f)}, sil = pln({0.55f, 0.56f, 0.58f}, 0.35f, 0.6f),
     top = pln({0.34f, 0.34f, 0.35f}, 0.4f);
  static const C4 BX[] = {{0.46f, 0.38f, 0.27f}, {0.52f, 0.44f, 0.32f}, {0.12f, 0.13f, 0.14f},
                          {0.13f, 0.22f, 0.36f}, {0.56f, 0.56f, 0.54f}, {0.36f, 0.12f, 0.10f},
                          {0.30f, 0.32f, 0.33f}, {0.52f, 0.42f, 0.10f}};
  C4 cloth = b % 4 == 0   ? dullC(tc, 0.6f, 0.45f)
             : b % 4 == 1 ? C4{0.09f, 0.09f, 0.10f}
             : b % 4 == 2 ? C4{0.38f, 0.39f, 0.40f}
                          : C4{0.16f, 0.18f, 0.23f};
  auto bx = [&](float a0, float a1, float d0, float d1, float y0, float y1, const Mt &m, int f = 31) {
    k.box(s, std::min(a0, a1), std::max(a0, a1), d0, d1, y0, y1, m, f);
  };
  auto tv = [&](V3 c, V3 n, float wd) {
    bool off = k.P(0.35f);
    if (off) {
      k.panelM(c, n, wd, wd * 0.56f, pln({0.02f, 0.02f, 0.025f}, 0.12f, 0, 0.6f));
      return;
    }
    float u = k.P(0.5f) ? 912 / 2048.f : 0, v = 0.25f;
    k.panel(c, n, wd, wd * 0.56f, {SGN, 90, 1, 0, {1, 1, 1}},
            {u + 0.001f, v + 510 / 2048.f, u + 909 / 2048.f, v + 2 / 2048.f});
  };
  auto wheels = [&](float x, float d, int m, bool warm) {
    for (int z = 0; z < m; z++)
      k.tube(s.at(x + k.R(-0.02f, 0.02f), d, z * 0.385f + 0.02f),
             s.at(x + k.R(-0.02f, 0.02f), d, z * 0.385f + 0.385f), 0.345f, 0.345f, 10, warm ? bl : tyre);
    V3 c = s.at(x, d, m * 0.385f + 0.005f);
    k.disc(c, Y, 0.34f, 10, tyre);
    k.disc(c + Y * 0.006f, Y, 0.21f, 8, sil);
    k.disc(c + Y * 0.012f, Y, 0.06f, 6, blk);
  };
  auto heap = [&](float a0, float a1, float d0, float d1, float y, float h) {
    float a = a0;
    while (a < a1 - 0.18f) {
      float q = std::min(a1 - a, k.R(0.2f, 0.65f)), e = k.R(0.55f, 1.f);
      bx(a, a + q - k.R(0.01f, 0.06f), d0, mix(d0, d1, e), y, y + h * k.R(0.35f, 1.f),
         pln(mul(BX[k.I(8)], k.R(0.7f, 1.05f)), 0.75f), 31);
      a += q + (k.P(0.2f) ? 0.25f : 0);
    }
  };
  // lamps and what hangs under the ceiling
  if (G.light) {
    Mt gl = glow(b % 3 == 1 ? C4{1, 0.95f, 0.86f} : C4{0.96f, 0.98f, 1}, 70);
    int kd = b % 3;
    if (kd == 0)
      for (int j = 0; j < (G.light == 2 ? 1 : 3); j++) {
        float z = F + 2 + j * 3 + (b % 2) * 0.4f;
        k.quad(s.at(-w * 0.85f, z, g0 - 0.03f), s.at(w * 0.85f, z, g0 - 0.03f),
               s.at(w * 0.85f, z + 0.16f, g0 - 0.03f), s.at(-w * 0.85f, z + 0.16f, g0 - 0.03f), gl);
      }
    else if (kd == 1) {
      for (float x : {-w * 0.45f, w * 0.45f})
        if (G.light == 1 || x < 0)
          k.quad(s.at(x - 0.07f, F + 1, g0 - 0.25f), s.at(x + 0.07f, F + 1, g0 - 0.25f),
                 s.at(x + 0.07f, zb - 1.5f, g0 - 0.25f), s.at(x - 0.07f, zb - 1.5f, g0 - 0.25f), gl);
    } else
      for (int j = 0; j < 6; j++) {
        if (j == b % 6 || (G.light == 2 && j > 2)) continue;
        float x = j % 2 ? w * 0.42f : -w * 0.42f, z = F + 1.6f + (j / 2) * 2.9f;
        k.quad(s.at(x - 0.3f, z, g0 - 0.04f), s.at(x + 0.3f, z, g0 - 0.04f),
               s.at(x + 0.3f, z + 0.6f, g0 - 0.04f), s.at(x - 0.3f, z + 0.6f, g0 - 0.04f), gl);
      }
  }
  if (b % 2 == 0)
    for (float x : {-w * 0.62f, w * 0.62f})
      bx(x - 0.13f, x + 0.13f, F + 0.4f, zb, g0 - 0.22f, g0 - 0.14f, top, 45);
  if (b % 3 != 1) {
    float x = b % 4 == 0 ? 0.f : w * 0.5f;
    k.tube(s.at(x, F + 0.3f, g0 - 0.34f), s.at(x, zb, g0 - 0.34f), 0.19f, 0.19f, 8, sil);
  } else
    for (int j = 0; j < 3; j++)
      k.beam(s.at(-w, F + 2.2f + j * 2.8f, g0 - 0.3f), s.at(w, F + 2.2f + j * 2.8f, g0 - 0.3f), 0.09f,
             pln({0.45f, 0.46f, 0.47f}, 0.6f), 4);
  if (b % 5 == 1 || b % 5 == 2) {
    float dt = F + k.R(2.6f, 4.2f), h = k.R(2.5f, 2.8f), a = k.R(1.6f, 2.7f);
    bx(-a, a, dt, dt + 0.12f, h, h + 0.1f, sil, 63);
    for (float x : {-a, a - 0.1f}) bx(x, x + 0.1f, dt + 0.03f, dt + 0.1f, h + 0.1f, g0, sil, 15);
    for (int e = 0, m = 1 + b % 3; e < m; e++) {
      float x = -a + (e + 0.5f) * 2 * a / m;
      V3 p0 = s.at(x, dt, h), p1 = s.at(x + 0.2f, dt + 0.3f, 1.5f), p2 = s.at(x, dt + 0.6f, 1.15f),
         p3 = s.at(x - 0.05f, dt + 0.1f, 1.8f);
      k.beam(p0, p1, 0.022f, blk, 3);
      k.beam(p1, p2, 0.022f, blk, 3);
      k.beam(p2, p3, 0.022f, blk, 3);
    }
    if (k.P(0.6f)) {
      float x = k.R(-0.5f, 0.5f);
      bx(x - 0.52f, x + 0.52f, dt - 0.05f, dt, h - 0.62f, h, blk, 63);
      tv(s.at(x, dt - 0.055f, h - 0.59f), in, 0.98f);
    }
  } // gantry with air lines
  // the two side walls
  auto side = [&](int kind, float sx) {
    auto X = [&](float i) { return sx * (w - i); };
    V3 n = s.f * -sx;
    float d0 = F + k.R(0.7f, 1.8f);
    if (kind == 0) {
      int m = 2 + k.I(3);
      float z1 = d0 + m * k.R(1.2f, 1.45f), h = k.R(0.86f, 0.98f);
      bx(X(0), X(0.62f), d0, z1, 0.07f, h, cab, 29);
      bx(X(0), X(0.66f), d0 - 0.02f, z1 + 0.02f, h, h + 0.035f, top, 29);
      float z = d0 + 0.1f, y = h + 0.035f;
      while (z < z1 - 0.7f) {
        int it = k.I(7);
        if (it == 0)
          bx(X(0.16f), X(0.44f), z, z + 0.55f, y, y + 0.26f, k.P(0.5f) ? red : blk, 31);
        else if (it == 1)
          for (int v = 0, q = 2 + k.I(3); v < q; v++)
            k.tube(s.at(X(0.2f + 0.06f * k.I(4)), z + v * 0.11f, y),
                   s.at(X(0.2f + 0.06f * k.I(4)), z + v * 0.11f, y + k.R(0.16f, 0.27f)), 0.036f, 0.03f, 6,
                   pln(BX[k.I(8)], 0.4f), true);
        else if (it == 2) {
          V3 c = s.at(X(0.32f), z + 0.2f, y);
          k.tube(c, c + V3(0, 0.16f, 0), 0.13f, 0.14f, 8, pln(tc, 0.2f, 0, 0.8f));
          k.tube(c + V3(0, 0.16f, 0), c + V3(0, 0.27f, 0), 0.14f, 0.06f, 8, pln(tc, 0.2f, 0, 0.8f), true);
        } else if (it == 3) {
          bx(X(0.24f), X(0.48f), z, z + 0.36f, y, y + 0.02f, blk, 31);
          tv(s.at(X(0.22f), z + 0.18f, y + 0.02f), n, 0.36f);
        } else if (it == 4)
          heap(std::min(X(0.1f), X(0.5f)), std::max(X(0.1f), X(0.5f)), z, z + 0.5f, y, 0.4f);
        else if (it == 5)
          bx(X(0.08f), X(0.36f), z, z + 0.3f, y, y + 0.42f, sil, 31);
        z += k.R(0.5f, 1.3f);
      }
      for (int v = 0, q = k.I(3); v < q; v++) {
        float wd = k.R(0.5f, 1.05f), d = d0 + 0.4f + v * 1.6f + k.R(0, 0.5f), yy = k.R(1.35f, 1.8f);
        bx(X(0), X(0.06f), d - wd * 0.52f, d + wd * 0.52f, yy - 0.02f, yy + wd * 0.58f, blk, 31);
        tv(s.at(X(0.065f), d, yy), n, wd);
      }
    } else if (kind == 1) {
      float z1 = d0 + k.R(2.2f, 5.0f), dp = k.R(0.42f, 0.6f), h = k.R(1.9f, 2.5f);
      int lv = 3 + k.I(3);
      for (float d = d0; d < z1 + 0.05f; d += (z1 - d0) / std::max(1.f, roundf((z1 - d0) / 1.5f)))
        for (float i : {0.03f, dp})
          k.beam(s.at(X(i), d, 0), s.at(X(i), d, h), 0.022f,
                 k.P(0.99f) ? pln({0.16f, 0.24f, 0.38f}, 0.5f) : sil, 4);
      for (int v = 0; v < lv; v++) {
        float y = 0.12f + v * (h - 0.35f) / (lv - 1);
        bx(X(0), X(dp), d0, z1, y, y + 0.03f, sil, 63);
        float d = d0 + 0.05f;
        while (d < z1 - 0.2f) {
          float q = k.R(0.2f, 0.62f);
          q = std::min(q, z1 - d);
          if (k.P(0.78f))
            bx(X(0.03f), X(dp * k.R(0.6f, 1.02f)), d, d + q - 0.03f, y + 0.03f,
               y + 0.03f + (h - 0.5f) / lv * k.R(0.35f, 0.92f),
               pln(mul(BX[k.I(8)], k.R(0.65f, 1.05f)), 0.75f), 31);
          d += q;
        }
      }
    } // open shelves
    else if (kind == 2) {
      int col = 3 + k.I(3), row = 2 + k.I(2);
      float ds = k.P(0.5f) ? zb - col * 0.42f - 0.4f : d0 + 0.5f, step = row == 3 ? 0.74f : 0.80f;
      for (int r = 0; r < row; r++)
        for (int j = 0; j < col; j++) {
          if (k.P(0.12f)) continue;
          float d = ds + j * 0.42f, y = 0.44f + r * step;
          k.tube(s.at(X(0.50f), d, y), s.at(X(0.50f), d + 0.37f, y), 0.35f, 0.35f, 10, k.P(0.6f) ? bl : tyre);
          k.disc(s.at(X(0.50f), d, y), in, 0.35f, 10, tyre);
          k.disc(s.at(X(0.50f), d - 0.01f, y), in, 0.2f, 8, sil);
        }
      for (float d : {ds - 0.08f, ds + col * 0.42f + 0.04f})
        for (float i : {0.12f, 0.90f})
          k.beam(s.at(X(i), d, 0), s.at(X(i), d, row * step + 0.15f), 0.025f, sil, 3);
      for (int r = 0; r < row; r++)
        for (float i : {0.25f, 0.75f})
          k.beam(s.at(X(i), ds - 0.08f, 0.13f + r * step),
                 s.at(X(i), ds + col * 0.42f + 0.04f, 0.13f + r * step), 0.018f, sil, 3);
    } // wheels in a rack
    else if (kind == 3) {
      int m = 2 + k.I(4);
      float z = d0;
      for (int j = 0; j < m; j++) {
        float q = k.R(0.55f, 0.95f), h = k.R(1.75f, 2.1f);
        bx(X(0), X(0.55f), z, z + q, 0.05f, h, j % 2 ? cab : srf(CABI, {0.42f, 0.44f, 0.45f}), 29);
        if (k.P(0.5f))
          bx(X(0.08f), X(0.45f), z + 0.05f, z + q * 0.8f, h, h + k.R(0.15f, 0.4f), pln(BX[k.I(8)], 0.8f), 31);
        z += q + (k.P(0.3f) ? 0.5f : 0.02f);
      }
    } // lockers
    else if (kind == 4) {
      k.drape(s.at(X(0.12f), F + 0.5f, 0), s.at(X(0.12f), zb, 0), 0.04f, k.R(2.5f, 3.2f),
              {FAB, 0, 0, 0, cloth});
      float z = d0 + 0.6f;
      for (int j = 0, m = 1 + k.I(3); j < m; j++) {
        float q = k.R(0.6f, 1.2f), h = k.R(0.5f, 1.05f);
        bx(X(0.25f), X(0.95f), z, z + q, 0.10f, h, blk, 31);
        for (float y : {0.12f, h - 0.03f})
          bx(X(0.24f), X(0.96f), z - 0.01f, z + q + 0.01f, y, y + 0.03f, sil, 15);
        if (k.P(0.4f)) heap(std::min(X(0.3f), X(0.9f)), std::max(X(0.3f), X(0.9f)), z, z + q, h, 0.35f);
        z += q + k.R(0.2f, 1.2f);
      }
    } // curtain and flight cases
    else if (kind == 5) {
      float a = k.R(1.8f, 2.8f), d = d0 + 0.3f;
      bx(X(0), X(0.04f), d, d + a, 1.0f, 2.05f,
         pln(b % 2 ? C4{0.42f, 0.42f, 0.40f} : C4{0.16f, 0.22f, 0.32f}, 0.7f), 31);
      for (int j = 0; j < 14; j++) {
        float z = d + 0.12f + (a - 0.25f) * ((j % 7) + k.R(0.2f, 0.8f)) / 7, y = j < 7 ? 1.9f : 1.45f,
              h = k.R(0.12f, 0.36f);
        k.beam(s.at(X(0.06f), z, y), s.at(X(0.06f), z + k.R(-0.04f, 0.04f), y - h), k.R(0.010f, 0.028f),
               j % 3 ? sil : pln(BX[k.I(8)], 0.5f), 3);
      }
      for (int j = 0, m = 1 + k.I(3); j < m; j++) {
        V3 c = s.at(X(0.10f), d + a + 0.4f + j * 0.42f, 1.75f);
        k.drape(c - s.o * 0.2f, c + s.o * 0.2f, -1.05f, 0, {FAB, 0, 0, 0, dullC(tc, 0.8f, 0.55f)});
      }
      if (k.P(0.5f))
        bx(X(0), X(0.6f), d, d + 1.5f, 0.80f, 0.84f, top, 63),
            bx(X(0.05f), X(0.5f), d + 0.1f, d + 0.6f, 0.02f, 0.6f, red, 31);
      k.beam(s.at(X(0.5f), d + a + 0.2f, 0), s.at(X(0.08f), d + a + 0.3f, 1.5f), 0.014f,
             srf(WOOD, {0.42f, 0.36f, 0.27f}), 4);
    } // tools on the wall, overalls on hooks, a broom
    else {
      float z = d0;
      for (int j = 0, m = 2 + k.I(3); j < m; j++) {
        float q = k.R(0.8f, 1.2f), h = 0.14f;
        bx(X(0.1f), X(1.0f), z, z + q, 0, 0.14f, srf(WOOD, {0.45f, 0.37f, 0.26f}), 31);
        for (int v = 0, e = 1 + k.I(3); v < e; v++) {
          float g = k.R(0.3f, 0.55f), i = k.R(0, 0.15f);
          bx(X(0.14f + i), X(0.96f - k.R(0, 0.2f)), z + k.R(0, 0.1f), z + q - k.R(0, 0.15f), h, h + g,
             pln(mul(BX[k.I(8)], k.R(0.8f, 1.05f)), 0.8f), 31);
          h += g;
        }
        z += q + k.R(0.1f, 0.6f);
      }
    } // boxes on pallets
    if (b % 3 != 2) k.beam(s.at(X(0.03f), F + 0.5f, 1.27f), s.at(X(0.03f), zb, 1.27f), 0.035f, top, 4);
    if (k.P(0.4f))
      k.strip(s.at(X(0.02f), F + k.R(3.5f, 5.f), 2.45f), n, k.R(2.6f, 4.8f), 0.5f, 1, b % 16, 14);
    if (k.P(0.35f)) {
      V3 c = s.at(X(0.14f), F + 0.5f, 0.02f);
      k.tube(c, c + V3(0, 0.5f, 0), 0.08f, 0.08f, 7, pln({0.52f, 0.06f, 0.05f}, 0.35f, 0, 0.4f), true);
      k.tube(c + V3(0, 0.5f, 0), c + V3(0, 0.6f, 0), 0.03f, 0.03f, 5, blk);
    } else if (k.P(0.5f))
      for (int v = 0, m = 1 + k.I(3); v < m; v++) {
        V3 c = s.at(X(0.18f), F + 0.45f + v * 0.27f, 0.02f);
        Mt bm = pln(BX[2 + k.I(5)], 0.45f, 0, 0.15f);
        k.tube(c, c + V3(0, 1.30f, 0), 0.115f, 0.115f, 10, bm);
        k.tube(c + V3(0, 1.30f, 0), c + V3(0, 1.45f, 0), 0.115f, 0.04f, 10, pln({0.55f, 0.55f, 0.53f}, 0.5f));
        k.tube(c + V3(0, 1.45f, 0), c + V3(0, 1.58f, 0), 0.028f, 0.022f, 5, sil, true);
        k.beam(c + V3(0, 1.5f, 0), c + n * 0.3f + V3(0, 0.7f, 0) + s.o * 0.3f, 0.009f, blk, 3);
      } // extinguisher or gas bottles
    for (int v = 0, m = k.I(3); v < m; v++) {
      V3 a = s.at(X(0.62f), d0 + v * 1.7f, 0.035f), c = s.at(X(k.R(1.0f, 1.8f)), d0 + v + 1.1f, 0.035f),
         z = s.at(X(k.R(1.3f, 2.8f)), d0 + v * 1.2f + 2.6f, 0.035f);
      k.beam(a, c, 0.014f, blk, 3);
      k.beam(c, z, 0.014f, blk, 3);
    }
  };
  side(G.wl, -1);
  side(G.wr, 1);
  float dx = b % 2 ? 1.f : -1.f;
  // the back
  if (G.bk == 0) {
    if (k.P(0.6f)) k.strip(s.at(k.R(-0.6f, 0.6f), zb - 0.04f, 2.5f), in, k.R(4, 6), 0.7f, 1, b % 16, 22);
    k.panelM(s.at(dx * 0.4f, zb - 0.02f, 0), in, 1.0f, 2.1f, pln({0.10f, 0.105f, 0.12f}, 0.5f));
    float x0 = dx * (w - 2.3f), a = k.R(0.8f, 1.25f);
    bx(x0 - a, x0 + a, zb - 0.75f, zb - 0.05f, 0.80f, 0.85f, top, 63);
    for (float x : {-a + 0.05f, a - 0.1f}) bx(x0 + x, x0 + x + 0.05f, zb - 0.7f, zb - 0.1f, 0, 0.8f, blk, 15);
    for (int j = 0, m = 1 + k.I(3); j < m; j++) {
      float x = x0 - a + (j + 0.5f) * 2 * a / m, h = k.R(0.95f, 1.15f), q = k.R(0.5f, 0.66f);
      bx(x - q * 0.53f, x + q * 0.53f, zb - 0.35f, zb - 0.3f, h - 0.02f, h + q * 0.6f, blk, 1);
      tv(s.at(x, zb - 0.36f, h), in, q);
    }
    for (int j = 0; j < 2; j++)
      chair(k, Fr{s.at(x0 - 0.5f + j * 1.0f, zb - 1.2f, 0), s.f, -s.o}.turn(k.R(-0.6f, 0.6f)),
            {0.10f, 0.10f, 0.11f});
  } else if (G.bk == 1) {
    const Fr *r = k.room;
    k.room = nullptr;
    float x0 = dx * k.R(0.6f, 1.4f), a = 1.25f;
    Mt sk = pln({0.50f, 0.54f, 0.58f}, 0.9f), gr = srf(HEDG, {0.60f, 0.62f, 0.50f}),
       as = pln({0.44f, 0.43f, 0.42f}, 0.9f);
    k.quad(s.at(x0 - a, zb - 0.03f, 0), s.at(x0 + a, zb - 0.03f, 0), s.at(x0 + a, zb - 0.03f, 0.75f),
           s.at(x0 - a, zb - 0.03f, 0.75f), as);
    k.quad(s.at(x0 - a, zb - 0.03f, 0.75f), s.at(x0 + a, zb - 0.03f, 0.75f), s.at(x0 + a, zb - 0.03f, 2.1f),
           s.at(x0 - a, zb - 0.03f, 2.1f), gr);
    k.quad(s.at(x0 - a, zb - 0.03f, 2.1f), s.at(x0 + a, zb - 0.03f, 2.1f), s.at(x0 + a, zb - 0.03f, 2.6f),
           s.at(x0 - a, zb - 0.03f, 2.6f), sk);
    k.room = r;
    for (float x : {x0 - a - 0.08f, x0 + a}) bx(x, x + 0.08f, zb - 0.1f, zb, 0, 2.68f, top, 13);
    heap(-w + 0.3f, x0 - a - 0.3f, zb - 0.7f, zb - 0.05f, 0, 0.8f);
  } // the back door stands open
  else if (G.bk == 2) {
    float z = zb - k.R(0.3f, 3.2f);
    k.drape(s.at(-w + 0.1f, z, 0), s.at(w * (b % 3 ? 1 : 0.35f) - 0.1f, z, 0), 0.03f, 2.9f,
            {FAB, 0, 0, 0, cloth});
    k.beam(s.at(-w, z, 2.92f), s.at(w, z, 2.92f), 0.025f, sil, 4);
    if (k.P(0.5f)) wheels(dx * k.R(1, 2.6f), z - 0.5f, 2 + k.I(3), k.P(0.5f));
  } else if (G.bk == 3) {
    float x = -w + 0.6f;
    while (x < w - 0.5f) {
      if (k.P(0.75f)) wheels(x, zb - 0.55f + k.R(-0.08f, 0.05f), 1 + k.I(4), k.P(0.3f));
      x += k.R(0.74f, 1.1f);
    }
  } else {
    float a = k.R(1.6f, w - 0.8f), h = 2.2f, x0 = dx * k.R(0, 0.8f);
    for (int v = 0; v < 4; v++) {
      float y = 0.1f + v * 0.6f;
      bx(x0 - a, x0 + a, zb - 0.55f, zb - 0.05f, y, y + 0.03f, sil, 63);
      heap(x0 - a + 0.05f, x0 + a - 0.05f, zb - 0.5f, zb - 0.1f, y + 0.03f, 0.5f);
    }
    for (float x = x0 - a; x < x0 + a + 0.1f; x += a)
      k.beam(s.at(x, zb - 0.55f, 0), s.at(x, zb - 0.55f, h), 0.022f, sil, 4);
  }
  // the middle
  auto cart = [&](float x, float d) {
    for (int e = 0; e < 2; e++) {
      float dd = d + 0.38f + e * 0.76f;
      int m = 2 + k.I(2);
      for (int z = 0; z < m; z++)
        k.tube(s.at(x, dd, 0.2f + z * 0.38f), s.at(x, dd, 0.57f + z * 0.38f), 0.345f, 0.345f, 10, bl);
      V3 c = s.at(x, dd, 0.2f + m * 0.38f);
      k.disc(c, Y, 0.34f, 10, tyre);
      k.disc(c + Y * 0.006f, Y, 0.2f, 7, sil);
      k.beam(c, s.at(x - dx * 0.42f, dd + 0.2f, 0.25f), 0.012f, blk, 3);
    }
    bx(x - 0.4f, x + 0.4f, d - 0.02f, d + 1.54f, 0.12f, 0.18f, sil, 31);
    for (float z : {-0.34f, 0.3f})
      for (float v : {0.1f, 1.36f}) bx(x + z, x + z + 0.05f, d + v, d + v + 0.1f, 0.0f, 0.12f, blk, 15);
    k.beam(s.at(x - 0.36f, d - 0.2f, 1.02f), s.at(x + 0.36f, d - 0.2f, 1.02f), 0.018f, sil, 3);
    for (float z : {-0.36f, 0.36f})
      k.beam(s.at(x + z, d - 0.06f, 0.15f), s.at(x + z, d - 0.2f, 1.02f), 0.018f, sil, 3);
  };
  if (G.ce == 1)
    covered(k, Fr{s.at(k.R(-0.4f, 0.4f), F + 4.6f, 0.02f), -s.o, s.f}.turn(k.R(-0.12f, 0.12f)),
            b % 3 == 1 ? C4{0.42f, 0.43f, 0.44f}
            : b % 3    ? C4{0.10f, 0.10f, 0.11f}
                       : dullC(tc, 0.7f, 0.5f));
  else if (G.ce == 2) {
    float x = dx * k.R(0.3f, 1.5f), d = F + k.R(2, 5.2f);
    bx(x - 0.95f, x + 0.95f, d, d + 0.38f, 0.86f, 0.89f, wrap, 63);
    bx(x - 0.95f, x + 0.95f, d + 0.3f, d + 0.55f, 0.97f, 0.99f, wrap, 63);
    for (float z : {-0.97f, 0.95f}) bx(x + z, x + z + 0.02f, d, d + 0.62f, 0.80f, 1.10f, blk, 63);
    k.tube(s.at(x, d + 0.1f, 0.95f), s.at(x, d + 1.1f, 1.08f), 0.08f, 0.17f, 12,
           pln(mul(tc, 0.8f), 0.3f, 0, 0.6f), true);
    for (float z : {-0.5f, 0.45f})
      for (float v : {0.05f, 0.7f})
        k.beam(s.at(x + z, d + v, 0.86f), s.at(x + z + 0.1f, d + v, 0), 0.02f, sil, 4);
  } else if (G.ce == 3) {
    cart(dx * (w - 1.6f), F + k.R(0.9f, 1.8f));
    if (k.P(0.5f)) cart(dx * -k.R(0.2f, 1.2f), F + k.R(3, 5));
  } else if (G.ce == 4) {
    float x = dx * k.R(-1.0f, 0.6f), d = F + k.R(2.4f, 4.5f);
    bx(x - 0.32f, x + 0.32f, d, d + 0.75f, 0.55f, 1.0f, pln({0.30f, 0.31f, 0.32f}, 0.4f, 0.7f), 63);
    k.tube(s.at(x, d - 0.05f, 0.75f), s.at(x, d - 0.55f, 0.72f), 0.2f, 0.12f, 9,
           pln({0.42f, 0.42f, 0.43f}, 0.4f, 0.6f), true);
    for (int j = 0; j < 4; j++)
      k.tube(s.at(x + (j % 2 ? 0.3f : -0.3f), d + 0.2f + (j / 2) * 0.3f, 0.95f),
             s.at(x + (j % 2 ? 0.55f : -0.55f), d + 0.3f + (j / 2) * 0.3f, 0.7f), 0.035f, 0.035f, 6,
             pln({0.45f, 0.30f, 0.16f}, 0.4f, 0.7f));
    for (float z : {-0.3f, 0.3f})
      for (float v : {0.05f, 0.7f})
        k.beam(s.at(x + z, d + v, 0), s.at(x + z, d + v, 0.56f), 0.025f, pln({0.50f, 0.13f, 0.08f}, 0.5f), 4);
    bx(x + 1.0f, x + 1.6f, d + 0.3f, d + 0.8f, 0.12f, 0.95f, red, 31);
  } // an engine on its stand
  else if (G.ce == 5) {
    float x = k.R(-0.8f, 0.8f), d = F + k.R(2.2f, 4.2f), a = k.R(0.7f, 1.2f);
    bx(x - a, x + a, d, d + 0.75f, 0.74f, 0.78f, top, 63);
    for (float z : {-a + 0.05f, a - 0.05f})
      for (float v : {0.06f, 0.68f}) k.beam(s.at(x + z, d + v, 0), s.at(x + z, d + v, 0.74f), 0.018f, sil, 4);
    heap(x - a + 0.1f, x + a - 0.1f, d + 0.3f, d + 0.65f, 0.78f, 0.3f);
    bx(x - 0.2f, x + 0.16f, d + 0.05f, d + 0.28f, 0.78f, 0.80f, blk, 31);
    chair(k, Fr{s.at(x + a + 0.5f, d + 0.2f, 0), s.f, s.o}.turn(k.R(1.2f, 2)), {0.12f, 0.16f, 0.24f});
  }
  if (k.P(0.55f)) {
    float x = dx * k.R(-0.6f, 1.3f), d = F + k.R(0.5f, 1.2f);
    k.beam(s.at(x, d, 0.09f), s.at(x + 0.2f, d + 1.3f, 0.12f), 0.05f, pln(tc, 0.4f), 4);
    k.beam(s.at(x + 0.2f, d + 1.3f, 0.12f), s.at(x + 0.26f, d + 1.6f, 0.95f), 0.022f, sil, 3);
    for (float z : {-0.16f, 0.16f})
      k.tube(s.at(x + z - 0.03f, d, 0.08f), s.at(x + z + 0.03f, d, 0.08f), 0.08f, 0.08f, 7, blk, true);
  } // the quick jack
}
void apron(Kit &k, const Fr &s, int b, float w, float F, float g0, C4 tc,
           int kind) { // what stands in front of a garage
  float sd = (b * 7 / 3) % 2 ? 1.f : -1.f, x = sd * (w - 0.35f);
  Mt blk = pln({0.055f, 0.055f, 0.06f}, 0.7f), sil = pln({0.50f, 0.51f, 0.53f}, 0.4f, 0.5f),
     tyre = pln({0.07f, 0.07f, 0.072f}, 0.85f), yl = pln({0.56f, 0.44f, 0.09f}, 0.6f),
     rd = pln({0.42f, 0.09f, 0.07f}, 0.5f), wd = srf(WOOD, {0.45f, 0.38f, 0.28f});
  auto bx = [&](float a0, float a1, float d0, float d1, float y0, float y1, const Mt &m, int f = 31) {
    k.box(s, std::min(a0, a1), std::max(a0, a1), F + d0, F + d1, y0, y1, m, f);
  };
  auto at = [&](float a, float d, float y) { return s.at(a, F + d, y); };
  if (kind == 1)
    for (int j = 0; j < 3; j++) {
      float a = x - sd * (0.3f + j * 0.85f), d = -0.55f - 0.2f * (j % 2);
      int m = j == 2 ? 1 : 3 - j;
      for (int z = 0; z < m; z++)
        k.tube(at(a, d, z * 0.39f + 0.02f), at(a, d, z * 0.39f + 0.40f), 0.35f, 0.35f, 12, tyre);
      k.disc(at(a, d, m * 0.39f + 0.015f), Y, 0.345f, 12, tyre);
      k.disc(at(a, d, m * 0.39f + 0.02f), Y, 0.21f, 10, sil);
    }
  else if (kind == 2) {
    float a = x;
    for (int j = 0, m = 2 + k.I(2); j < m; j++) {
      float q = k.R(0.6f, 1.1f), h = k.R(0.45f, 0.95f);
      Fr z = Fr{at(a - sd * q * 0.5f, -0.6f, 0), s.f, s.o}.turn(k.R(-0.12f, 0.12f));
      k.box(z, -q / 2, q / 2, -0.3f, 0.3f, 0.1f, h, blk, 31);
      for (float y : {0.10f, h - 0.03f})
        k.box(z, -q / 2 - 0.012f, q / 2 + 0.012f, -0.312f, 0.312f, y, y + 0.035f, sil, 31);
      if (k.P(0.5f)) k.box(z, -0.2f, 0.15f, -0.15f, 0.12f, h, h + 0.2f, pln({0.48f, 0.41f, 0.31f}, 0.8f), 31);
      a -= sd * (q + 0.12f);
    }
  } // flight cases
  else if (kind == 3) {
    V3 c = at(x - sd * 0.7f, -0.6f, 0.72f), n = norm(-s.o - s.f * (sd * 0.35f));
    k.tube(c - n * 0.13f, c + n * 0.13f, 0.52f, 0.52f, 18, rd);
    k.tube(c + n * 0.13f, c - n * 0.13f, 0.49f, 0.49f, 18, blk);
    k.disc(c + n * 0.05f, n, 0.48f, 16, blk);
    k.disc(c + n * 0.10f, n, 0.12f, 8, sil);
    for (int j = 0; j < 6; j++) {
      float a = j * 0.5236f;
      V3 r = norm(cross(Y, n)), u = cross(n, r), e = (r * cosf(a) + u * sinf(a)) * 0.51f;
      k.beam(c + n * 0.135f - e, c + n * 0.135f + e, 0.006f, sil, 3);
    }
    V3 r = norm(cross(Y, n));
    for (float e : {-0.38f, 0.38f}) k.beam(c + r * e - Y * 0.3f, c + r * e * 1.2f - Y * 0.72f, 0.02f, blk, 4);
    k.beam(c - n * 0.2f, at(w * sd, 0, 0.03f), 0.012f, blk, 3);
  } // a big fan
  else if (kind == 4) {
    V3 p[5];
    for (int j = 0; j < 5; j++) {
      p[j] = at(-w + 0.4f + j * (2 * w - 0.8f) / 4 + k.R(-0.25f, 0.25f), -0.8f + k.R(-0.35f, 0.3f), 0);
      if (j == 2 && b % 2) continue;
      k.tube(p[j], p[j] + Y * 0.04f, 0.17f, 0.15f, 10, blk, true);
      k.beam(p[j], p[j] + Y * 0.96f, 0.028f, blk, 5);
    }
    for (int j = 0; j < 4; j++) {
      if (b % 2 && (j == 1 || j == 2)) continue;
      V3 a = p[j] + Y * 0.9f, c = p[j + 1] + Y * 0.9f, m = (a + c) * 0.5f - Y * 0.05f;
      Mt t{FAB, 0, 0, 0, dullC(tc, 0.8f, 0.6f)};
      for (int e = 0; e < 2; e++) {
        V3 u = e ? m : a, v = e ? c : m;
        k.quad(u - Y * 0.025f, v - Y * 0.025f, v + Y * 0.025f, u + Y * 0.025f, t);
      }
    }
  } // belt barriers
  else if (kind == 5) {
    for (int j = 0; j < 2; j++) {
      V3 c = at(x - sd * (0.3f + 0.68f * j), -0.5f - 0.12f * j, 0.01f);
      Mt m = pln(j ? C4{0.13f, 0.20f, 0.33f} : C4{0.30f, 0.31f, 0.30f}, 0.5f);
      for (int z = 0; z < 3; z++) {
        k.tube(c + Y * (z * 0.29f), c + Y * (z * 0.29f + 0.28f), 0.285f, 0.285f, 14, m);
        k.tube(c + Y * (z * 0.29f + 0.27f), c + Y * (z * 0.29f + 0.29f), 0.297f, 0.297f, 14, m);
      }
      k.disc(c + Y * 0.865f, Y, 0.28f, 14, m);
    }
    bx(x - sd * 1.5f, x - sd * 1.78f, -0.65f, -0.48f, 0, 0.36f, rd, 31);
    k.tube(at(x - sd * 1.64f, -0.56f, 0.36f), at(x - sd * 1.7f, -0.56f, 0.44f), 0.03f, 0.025f, 6, blk, true);
  } // drums and a can
  else if (kind == 6) {
    float a = x - sd * 0.2f;
    for (float z : {-0.22f, 0.22f}) {
      k.beam(at(a + z, -0.95f, 0), at(a + z * 0.7f, -0.45f, 1.75f), 0.022f, sil, 4);
      k.beam(at(a + z, -0.02f, 0), at(a + z * 0.7f, -0.43f, 1.72f), 0.018f, sil, 4);
    }
    for (int j = 1; j < 7; j++) {
      float u = j / 7.f;
      bx(a - 0.2f, a + 0.2f, -0.95f + 0.5f * u - 0.04f, -0.95f + 0.5f * u + 0.05f, 1.75f * u,
         1.75f * u + 0.025f, sil, 63);
    }
    k.beam(at(x + sd * 0.12f, -0.5f, 0.03f), at(x + sd * 0.25f, -0.06f, 1.45f), 0.013f, wd, 4);
  } // step ladder, broom
  else if (kind == 7) {
    for (int j = 0, m = 2 + k.I(2); j < m; j++)
      chair(k,
            Fr{at(x - sd * (0.3f + 0.8f * j), -0.7f + k.R(-0.25f, 0.2f), 0), s.f, s.o}.turn(k.R(-0.5f, 0.5f)),
            j % 2 ? C4{0.12f, 0.13f, 0.15f} : dullC(tc, 0.7f, 0.5f));
  } else if (kind == 8) {
    float a = x - sd * 0.5f;
    bx(a - 0.42f, a + 0.42f, -0.85f, -0.3f, 0.12f, 0.62f, b % 2 ? yl : rd, 31);
    bx(a - 0.45f, a + 0.45f, -0.88f, -0.27f, 0.62f, 0.66f, blk, 63);
    for (float z : {-0.44f, 0.44f})
      for (float v : {-0.86f, -0.29f}) k.beam(at(a + z, v, 0), at(a + z, v, 0.66f), 0.018f, blk, 4);
    V3 g = at(a - sd * 0.44f, -0.6f, 0.25f);
    V3 e = at(a - sd * 0.9f, -0.75f, 0.02f), h = at(a - sd * 2.0f, -0.35f, 0.02f),
       i = at(a - sd * 2.4f, 0.5f, 0.02f);
    k.beam(g, e, 0.013f, blk, 3);
    k.beam(e, h, 0.013f, blk, 3);
    k.beam(h, i, 0.013f, blk, 3);
  } // generator
  else if (kind == 9) {
    V3 a = at(x - sd * 0.75f, -0.38f, 0.02f), u = s.o * 0.30f + Y * 1.35f, r = s.f;
    k.quad(a, a + r * 0.62f, a + r * 0.62f + u, a + u, blk);
    k.quad(a - s.o * 0.012f + u * 0.62f + r * 0.05f, a - s.o * 0.012f + u * 0.62f + r * 0.57f,
           a - s.o * 0.012f + u * 0.94f + r * 0.57f, a - s.o * 0.012f + u * 0.94f + r * 0.05f,
           pln({0.55f, 0.45f, 0.05f}, 0.6f));
    k.quad(a - s.o * 0.012f + u * 0.2f + r * 0.05f, a - s.o * 0.012f + u * 0.2f + r * 0.36f,
           a - s.o * 0.012f + u * 0.52f + r * 0.36f, a - s.o * 0.012f + u * 0.52f + r * 0.05f,
           pln({0.58f, 0.58f, 0.56f}, 0.6f));
    k.beam(a + r * 0.31f, a + r * 0.31f - u * 0.02f, 0.02f, blk, 3);
    k.tube(at(x + sd * 0.1f, -0.35f, 0.02f), at(x + sd * 0.2f, -0.06f, 1.1f), 0.05f, 0.02f, 6,
           {FAB, 0, 0, 0, dullC(tc, 0.8f, 0.5f)});
  } // pit board and an umbrella against the wall
  else if (kind == 10) {
    for (int j = 0; j < 3; j++) {
      V3 c = at(-w + 0.6f + j * 1.1f * w * k.R(0.7f, 0.9f), -0.9f + k.R(-0.3f, 0.3f), 0.01f);
      k.tube(c, c + Y * 0.03f, 0.18f, 0.18f, 4, blk, true);
      k.tube(c + Y * 0.03f, c + Y * 0.25f, 0.125f, 0.085f, 10, pln({0.62f, 0.21f, 0.06f}, 0.7f));
      k.tube(c + Y * 0.25f, c + Y * 0.36f, 0.085f, 0.06f, 10, pln({0.60f, 0.59f, 0.55f}, 0.7f));
      k.tube(c + Y * 0.36f, c + Y * 0.52f, 0.06f, 0.025f, 10, pln({0.62f, 0.21f, 0.06f}, 0.7f), true);
    }
    V3 g = at(x, -0.1f, 0.02f);
    for (int j = 0; j < 9; j++) {
      V3 h = at(x - sd * (0.5f + 0.35f * cosf(j * 0.9f) + j * 0.05f), -0.7f + 0.3f * sinf(j * 0.9f), 0.02f);
      k.beam(g, h, 0.016f, pln({0.10f, 0.22f, 0.13f}, 0.6f), 3);
      g = h;
    }
  } // cones and a hose
}
void telehandler(Kit &k, const Fr &q, C4 c, float lift) { // recovery tractor with a boom; q.f is its front
  Mt pa = pln(c, 0.5f, 0, 0.15f), pd = pln(mul(c, 0.55f), 0.6f), bk = pln({0.055f, 0.055f, 0.06f}, 0.65f),
     ty = pln({0.075f, 0.073f, 0.07f}, 0.9f), gl = pln({0.03f, 0.036f, 0.04f}, 0.08f, 0, 0.8f),
     st = pln({0.33f, 0.33f, 0.33f}, 0.5f, 0.4f);
  k.foot(q, -2.4f, 3.6f, -1.2f, 1.2f);
  k.box(q, -2.05f, 1.95f, -0.45f, 0.45f, 0.55f, 0.98f, pd, 63);
  k.box(q, -1.0f, 1.25f, 0.42f, 1.08f, 0.72f, 1.42f, pa, 63);
  k.box(q, -0.9f, 1.15f, 0.48f, 1.02f, 1.42f, 1.52f, pa, 31);
  for (int j = 0; j < 5; j++) k.box(q, -0.1f + j * 0.2f, 0.0f + j * 0.2f, 1.08f, 1.09f, 0.95f, 1.3f, bk, 2);
  k.box(q, -2.3f, -1.95f, -0.8f, 0.8f, 0.6f, 1.15f, bk, 63);
  k.box(q, -0.62f, 0.78f, -1.08f, -0.18f, 0.68f, 1.25f, pa, 63);
  k.quad(q.at(-0.6f, -1.06f, 1.25f), q.at(0.76f, -1.06f, 1.25f), q.at(0.42f, -1.0f, 2.32f),
         q.at(-0.55f, -1.0f, 2.32f), gl);
  k.quad(q.at(0.76f, -0.2f, 1.25f), q.at(-0.6f, -0.2f, 1.25f), q.at(-0.55f, -0.24f, 2.32f),
         q.at(0.42f, -0.24f, 2.32f), gl);
  k.quad(q.at(0.76f, -1.06f, 1.25f), q.at(0.76f, -0.2f, 1.25f), q.at(0.42f, -0.24f, 2.32f),
         q.at(0.42f, -1.0f, 2.32f), gl);
  k.quad(q.at(-0.6f, -0.2f, 1.25f), q.at(-0.6f, -1.06f, 1.25f), q.at(-0.55f, -1.0f, 2.32f),
         q.at(-0.55f, -0.24f, 2.32f), gl);
  k.box(q, -0.62f, 0.5f, -1.06f, -0.18f, 2.32f, 2.40f, pa, 63);
  for (float d : {-1.05f, -0.2f}) {
    k.beam(q.at(0.77f, d, 1.25f), q.at(0.43f, d * 0.97f, 2.33f), 0.035f, bk, 4);
    k.beam(q.at(-0.6f, d, 1.25f), q.at(-0.55f, d * 0.97f, 2.33f), 0.035f, bk, 4);
    k.beam(q.at(0.1f, d, 1.25f), q.at(0.02f, d * 0.97f, 2.33f), 0.022f, bk, 4);
  }
  k.tube(q.at(-0.35f, -0.6f, 2.4f), q.at(-0.35f, -0.6f, 2.54f), 0.06f, 0.05f, 8,
         pln({0.60f, 0.27f, 0.03f}, 0.3f), true);
  V3 b0 = q.at(-1.85f, 0.12f, 1.62f), b1 = q.at(2.35f, 0.12f, 1.05f + lift), bd = norm(b1 - b0);
  k.beam(b0, mix(b0, b1, 0.72f), 0.15f, pa, 4);
  k.beam(mix(b0, b1, 0.6f), b1, 0.115f, st, 4);
  k.box(q, -2.0f, -1.65f, -0.1f, 0.34f, 0.95f, 1.75f, pd, 63);
  k.beam(q.at(-0.6f, 0.12f, 0.98f), mix(b0, b1, 0.42f), 0.05f, st, 5);
  k.beam(b1, b1 - Y * 0.5f + q.f * 0.12f, 0.08f, bk, 4);
  V3 e = b1 - Y * 0.55f + q.f * 0.18f;
  k.beam(e - q.o * 0.55f, e + q.o * 0.55f, 0.045f, bk, 4);
  k.beam(e - q.o * 0.55f - Y * 0.4f, e + q.o * 0.55f - Y * 0.4f, 0.045f, bk, 4);
  for (float d : {-0.35f, 0.35f}) {
    V3 g = e + q.o * d - Y * 0.44f;
    k.beam(g + Y * 0.6f, g, 0.03f, bk, 4);
    k.beam(g, g + q.f * 1.15f, 0.025f, bk, 4);
  }
  for (float a : {-1.32f, 1.38f})
    for (float sd : {-1.f, 1.f}) {
      V3 o = q.at(a, sd * 0.72f, 0.60f), z = q.at(a, sd * 1.10f, 0.60f), n = q.o * sd;
      k.tube(o, z, 0.60f, 0.60f, 18, ty);
      k.disc(z, n, 0.595f, 18, ty);
      k.disc(o, -n, 0.595f, 18, ty);
      k.disc(z + n * 0.006f, n, 0.34f, 14, pln(mul({0.60f, 0.58f, 0.52f}, 0.9f), 0.6f));
      k.disc(z + n * 0.012f, n, 0.12f, 8, bk);
      for (int j = 0; j < 18; j++) {
        float t = j * 0.349f, t2 = t + 0.16f;
        V3 u = q.f * cosf(t) + Y * sinf(t), v = q.f * cosf(t2) + Y * sinf(t2);
        k.beam(mix(o, z, j % 2 ? 0.05f : 0.52f) + u * 0.605f, mix(o, z, j % 2 ? 0.5f : 0.97f) + v * 0.605f,
               0.035f, ty, 3);
      }
      k.box(q, a - 0.68f, a + 0.68f, sd > 0 ? 0.70f : -1.12f, sd > 0 ? 1.12f : -0.70f, 1.24f, 1.27f, bk, 63);
    }
}
void pitBuilding(Kit &k, const Track &t, float sg) {
  if (t.boxes.size() < 2) return;
  auto &b0 = t.boxes[0];
  float n = (float)t.boxes.size();
  V3 f(cosf(b0.h), 0, -sinf(b0.h)), o = V3(-sinf(b0.h), 0, -cosf(b0.h)) * sg;
  Fr q{V3(b0.x, 0, -b0.y), f, o};
  float p = dot(V3(t.boxes[1].x, 0, -t.boxes[1].y) - q.c, f), go = 1;
  if (p < 0) {
    q.f = -q.f;
    p = -p;
    go = -1;
  }
  p = clampf(p, 4, 16);
  float hw = p / 2, F = 6.2f, D = 18.6f, x0 = -hw, x1 = (n - 1) * p + hw;
  int N = (int)n;
  V3 in = -q.o;
  k.foot(q, x0 - 26, x1 + 26, F - 14, 76);
  k.foot(q, x0 - 60, x1 + 60, -18, F);
  C4 clad{0.70f, 0.705f, 0.71f};
  Mt deck = srf(DECK, {0.47f, 0.47f, 0.465f});
  C4 grey{0.42f, 0.43f, 0.45f};
  Mt wc = pln(clad, 0.5f, 0, 0.08f), al = pln({0.62f, 0.635f, 0.65f}, 0.35f, 0.7f);
  float g0 = 3.75f, g1 = 4.75f;
  auto dull = [](C4 c, float s, float v) {
    float m = (c.r + c.g + c.b) / 3;
    return C4{mix(m, c.r, s) * v, mix(m, c.g, s) * v, mix(m, c.b, s) * v, 1};
  };
  (void)grey;
  for (int b = 0; b < N; b++) {
    V3 bp(t.boxes[b].x, 0, -t.boxes[b].y);
    Fr s = q.sub(dot(bp - q.c, q.f), 0);
    int team = b % 16;
    float w = hw - 0.55f;
    static const C4 TC[] = {
        {0, 0.59f, 0.67f},     {0.74f, 0.08f, 0.16f}, {0.08f, 0.24f, 0.63f}, {0.98f, 0.59f, 0},
        {0.90f, 0.90f, 0.91f}, {0.59f, 0.04f, 0.12f}, {0.12f, 0.35f, 0.78f}, {0.09f, 0.09f, 0.10f},
        {0.94f, 0.78f, 0.08f}, {0.04f, 0.43f, 0.24f}, {0.47f, 0.67f, 0.82f}, {0.86f, 0.31f, 0.63f},
        {0.43f, 0.20f, 0.67f}, {0.43f, 0.27f, 0.16f}, {0.98f, 0.43f, 0.12f}, {0.78f, 0.86f, 0.92f}};
    C4 tc = TC[team];
    k.part();
    {
      V3 r(in.z, 0, -in.x);
      Mt a{SRF,
           APRN,
           (int)(p * 7) | (dot(r, q.f) * go > 0 ? 128 : 0),
           team,
           {0.56f, 0.55f, 0.525f, k.R(0, 1)}};
      k.quad(s.at(-hw, -2.2f, 0.018f), s.at(hw, -2.2f, 0.018f), s.at(hw, F, 0.018f), s.at(-hw, F, 0.018f), a,
             {-hw * go, -2.2f, hw * go, F});
      if (b == 0 || b == N - 1) {
        float e = b ? hw : -hw, z = b ? hw + 11 : -hw - 11;
        Mt m0 = srf(CONC, {0.55f, 0.54f, 0.515f, 0.95f}), m1 = srf(CONC, {0.40f, 0.40f, 0.395f, 0.95f});
        uint32_t v = (uint32_t)k.m.v.size();
        k.vt(s.at(e, -2.2f, 0.018f), Y, 0, 0, m0);
        k.vt(s.at(z, -2.2f, 0.018f), Y, 0, 0, m1);
        k.vt(s.at(z, F, 0.018f), Y, 0, 0, m1);
        k.vt(s.at(e, F, 0.018f), Y, 0, 0, m0);
        k.ix(v);
      }
    } // concrete slab with the painted box; u runs the way the cars drive
    const GL &G = GT[(b + (N > 20 ? b / 20 * 7 : 0)) % 20];
    k.room = &s;
    k.roomD = F;
    k.roomK = G.light == 0 ? 3.2f : G.light == 2 ? 1.0f : 0;
    int blk6 = b / 6;
    Mt pier = blk6 % 3 == 1   ? srf(BRICK, {0.62f, 0.60f, 0.57f, 0.95f})
              : blk6 % 3 == 2 ? srf(PLAS, {0.74f, 0.73f, 0.69f, 0.95f})
                              : srf(CONC, {0.64f, 0.64f, 0.62f, 0.95f}),
       fas = srf(blk6 % 3 == 1 ? WOOD : SHEET, blk6 % 3 == 1   ? C4{0.50f, 0.44f, 0.36f}
                                               : blk6 % 3 == 2 ? C4{0.36f, 0.42f, 0.36f}
                                                               : C4{0.56f, 0.565f, 0.55f});
    k.box(s, -hw, -w, F - 0.05f, F + 0.6f, 0, g0, pier, 13);
    k.box(s, w, hw, F - 0.05f, F + 0.6f, 0, g0, pier, 13);
    k.quad(s.at(-hw, F - 0.05f, g0), s.at(hw, F - 0.05f, g0), s.at(hw, F - 0.05f, g1),
           s.at(-hw, F - 0.05f, g1), fas);
    k.box(s, -w, w, F - 0.08f, F + 0.2f, g0 - 0.02f, g0 + 0.12f, pln({0.40f, 0.41f, 0.42f}, 0.55f, 0.3f), 33);
    k.quad(s.at(-w, F, g0 + 0.02f), s.at(w, F, g0 + 0.02f), s.at(w, D - 3, g0 + 0.02f),
           s.at(-w, D - 3, g0 + 0.02f), srf(PANL, {0.60f, 0.605f, 0.61f}));
    {
      Mt fl = srf(EPOX, {0.49f, 0.495f, 0.50f, k.R(0, 1)});
      k.quad(s.at(-w, F, 0.022f), s.at(w, F, 0.022f), s.at(w, D - 3, 0.022f), s.at(-w, D - 3, 0.022f), fl,
             {-w, 0, w, D - 3 - F});
    }
    for (float x : {-w, w}) {
      k.quad(s.at(x, F, 0), s.at(x, D - 3, 0), s.at(x, D - 3, 1.25f), s.at(x, F, 1.25f),
             srf(PANL, dull(tc, 0.60f, 0.62f)));
      k.quad(s.at(x, F, 1.25f), s.at(x, D - 3, 1.25f), s.at(x, D - 3, g0), s.at(x, F, g0),
             srf(PANL, {0.60f, 0.605f, 0.61f}));
    }
    k.quad(s.at(-w, D - 3, 0), s.at(w, D - 3, 0), s.at(w, D - 3, g0), s.at(-w, D - 3, g0),
           srf(PANL, b % 2 ? C4{0.44f, 0.44f, 0.43f} : dull(tc, 0.50f, 0.50f)));
    k.room = nullptr;
    {
      float sw = std::min(5.2f, p - 2);
      int sk = b * 3 % 7;
      if (sk == 2)
        k.strip(s.at(-0.9f, F - 0.1f, g0 + 0.30f), in, sw * 0.62f, sw / 13, 1, team, 12);
      else if (sk == 4) {
        float a = sw * 0.45f, h = sw * 0.125f, t0 = k.R(-0.06f, 0.06f);
        V3 r = s.f * (dot(s.f, cross(Y, in)) > 0 ? 1.f : -1.f), c = s.at(0.4f, F - 0.12f, g0 - 0.12f);
        float u = team % 4 * 0.25f, v = (1024 + 256 + team / 4 % 4 * 64) / 2048.f;
        k.quad(c - r * a - Y * t0, c + r * a + Y * t0, c + r * a + Y * (h + t0), c - r * a + Y * (h - t0),
               {SGN, 12, 2, 0, {1, 1, 1}}, {u + 0.002f, v + 63 / 2048.f, u + 0.248f, v + 1 / 2048.f});
      } else if (sk != 6)
        k.strip(s.at(sk == 5 ? 0.7f : 0, F - 0.1f, g0 + 0.20f), in, sw * (sk == 1 ? 0.75f : 1),
                sw / 8 * (sk == 1 ? 0.75f : 1), 1, team, 12);
    }
    if (b % 2 == 0)
      lampAdd(k.w, s.at(b + 1 < N ? p / 2 : 0, 2.6f, 6.2f), s.at(b + 1 < N ? p / 2 : 0, -3, 0),
              V3(1, 0.94f, 0.85f) * 105, 30, 1.42f,
              0.15f); // wide and soft: the light fades out over the pit lane
    k.part(220);
    {
      Mt gv = pln({0.50f, 0.51f, 0.52f}, 0.5f, 0.3f), bk = pln({0.06f, 0.06f, 0.065f}, 0.7f),
         yl = pln({0.60f, 0.48f, 0.08f}, 0.6f), rd = pln({0.52f, 0.07f, 0.05f}, 0.5f);
      float d = F - 0.05f, x = -hw + 0.16f;
      k.beam(s.at(x, d - 0.03f, 1.55f), s.at(x, d - 0.03f, g0), 0.022f, gv, 3);
      k.box(s, x - 0.13f, x + 0.13f, d - 0.13f, d, 1.12f, 1.55f, gv, 29);
      k.box(s, x - 0.06f, x + 0.02f, d - 0.15f, d - 0.13f, 1.2f, 1.3f, rd,
            1); // a switch box and its pipe, plastic guards at the foot, a hose or a cable reel
      for (float e : {-w, w})
        k.box(s, e - 0.07f, e + 0.07f, d - 0.03f, d + 0.02f, 0.02f, 1.05f, (b % 3) ? bk : yl, 13);
      float x1 = hw - 0.2f;
      if (b % 2) {
        V3 c = s.at(x1, d, 1.35f);
        k.tube(c, c + in * 0.14f, 0.17f, 0.17f, 9, b % 4 == 1 ? rd : bk);
        k.disc(c + in * 0.14f, in, 0.17f, 9, b % 4 == 1 ? rd : bk);
        k.disc(c + in * 0.15f, in, 0.07f, 6, gv);
        V3 z = s.at(x1 - 0.1f, d - 0.12f, 0.03f);
        k.beam(c + in * 0.12f - V3(0, 0.15f, 0), z, 0.016f, bk, 3);
        k.beam(z, s.at(x1 - 1.1f, d - 0.5f, 0.03f), 0.016f, bk, 3);
      } else
        k.box(s, x1 - 0.1f, x1 + 0.1f, d - 0.012f, d, 1.6f, 1.9f, k.P(0.5f) ? rd : gv, 1);
    }
    if (G.door < 10) {
      k.room = &s;
      k.part(210);
      garage(k, s, b, w, F, D, g0, tc, G);
    }
    k.part(420);
    k.room = nullptr;
    apron(k, s, b, w, F, g0, tc, G.fr);
    if (G.door < 9) k.room = &s;
    {
      V3 c0 = s.at(k.R(-0.5f, 0.5f) * w, F + k.R(1.2f, 3.5f), 0.024f);
      C4 team_ = k.P(0.5f)   ? mul(tc, k.R(0.50f, 0.72f))
                 : k.P(0.5f) ? C4{0.15f, 0.16f, 0.18f}
                             : C4{0.52f, 0.53f, 0.54f};
      for (int e = 0; e < G.ppl; e++) {
        bool out = G.door > 6 || k.P(0.34f);
        V3 p = c0 + s.f * k.R(-1.1f, 1.1f) + s.o * k.R(-0.8f, 0.9f), fc = c0 - p + V3(0, 0, 0.01f);
        if (out) {
          p = s.at(k.R(-0.85f, 0.85f) * w, F - k.R(0.4f, 1.7f), 0.024f);
          fc = in * k.R(0.2f, 1) + q.f * k.R(-1.2f, 1.2f);
        } else if (k.P(0.4f)) {
          p = s.at(k.R(-0.75f, 0.75f) * w, F + k.R(0.3f, 6.5f), 0.024f);
          fc = in * k.R(-0.6f, 1) + q.f * k.R(-1, 1);
        }
        person(k, p, norm(fc), k.P(0.8f) ? team_ : shirt(k), crewman(k), out ? 1.6f : 0.9f);
      }
    }
    k.room = nullptr;
    if (G.door) {
      float y = g0 * (1 - G.door * 0.1f);
      static const C4 SC_[] = {
          {0.72f, 0.73f, 0.74f}, {0.52f, 0.55f, 0.50f}, {0.62f, 0.60f, 0.55f}, {0.36f, 0.42f, 0.50f}};
      k.quad(s.at(-w, F + 0.3f, y), s.at(w, F + 0.3f, y), s.at(w, F + 0.3f, g0), s.at(-w, F + 0.3f, g0),
             srf(SHUT, SC_[b % 4]));
      k.box(s, -w, w, F + 0.26f, F + 0.34f, y - 0.01f, y + 0.08f, pln({0.22f, 0.22f, 0.23f}, 0.6f, 0.2f), 33);
      if (G.door > 9 && b % 2) k.board(s.at(k.R(-0.4f, 0.4f), F + 0.27f, 1.5f), in, 3.4f, 0.57f, b * 5, 10);
    }
  }
  // the roof: a long low shed of sheet metal with a canopy over the doors; one part is a terrace with the
  // race office on it
  for (int b = 0; b < N; b += 6) {
    float a0 = x0 + b * p, a1 = std::min(x1, a0 + 6 * p), w = a1 - a0;
    int e = b / 6;
    bool terr = e == 1;
    Mt gut = pln({0.42f, 0.43f, 0.43f}, 0.5f, 0.3f),
       rf = srf(e % 3 == 2 ? SHEET : CORR, e % 3 == 2 ? C4{0.36f, 0.39f, 0.35f}
                                           : e % 3    ? C4{0.30f, 0.30f, 0.29f}
                                                      : C4{0.31f, 0.275f, 0.25f});
    float yf = g1 + 0.10f, md = (F - 1.5f + D + 0.5f) / 2, yr = g1 + 2.0f;
    k.part();
    k.quad(q.at(a1, F - 1.47f, terr ? g1 - 0.01f : yf - 0.04f),
           q.at(a0, F - 1.47f, terr ? g1 - 0.01f : yf - 0.04f), q.at(a0, F, g1 + (terr ? -0.01f : 0.43f)),
           q.at(a1, F, g1 + (terr ? -0.01f : 0.43f)),
           srf(SHEET, {0.46f, 0.46f, 0.45f})); // the canopy seen from below
    if (!terr) {
      k.quad(q.at(a0 - 0.15f, F - 1.5f, yf), q.at(a1 + 0.15f, F - 1.5f, yf), q.at(a1 + 0.15f, md, yr),
             q.at(a0 - 0.15f, md, yr), rf);
      k.quad(q.at(a1 + 0.15f, D + 0.5f, yf), q.at(a0 - 0.15f, D + 0.5f, yf), q.at(a0 - 0.15f, md, yr),
             q.at(a1 + 0.15f, md, yr), rf);
      Mt gb = srf(WOOD, {0.42f, 0.38f, 0.32f});
      for (float x : {a0, a1})
        k.quad(q.at(x, F, g1 - 0.05f), q.at(x, D, g1 - 0.05f), q.at(x, md, yr - 0.04f),
               q.at(x, md, yr - 0.04f), gb);
      k.part(420);
      k.beam(q.at(a0 - 0.15f, md, yr + 0.02f), q.at(a1 + 0.15f, md, yr + 0.02f), 0.11f, gut, 4);
      for (int j = 0; j < 6; j++) {
        float x = a0 + (j + 0.5f) * w / 6;
        if ((j + e) % 2)
          for (int z = 0; z < 2; z++) {
            float u0 = 0.18f + z * 0.36f, u1 = u0 + 0.26f;
            auto Q = [&](float a, float u) { return q.at(a, mix(F - 1.5f, md, u), mix(yf, yr, u) + 0.03f); };
            k.quad(Q(x - 0.5f, u0), Q(x + 0.5f, u0), Q(x + 0.5f, u1), Q(x - 0.5f, u1),
                   pln({0.60f, 0.62f, 0.56f}, 0.35f, 0, 0.25f));
          }
        else if (k.P(0.6f)) {
          V3 c = q.at(x, md - 1.2f, yr - 0.35f);
          k.tube(c, c + V3(0, 0.55f, 0), 0.20f, 0.20f, 8, gut);
          k.tube(c + V3(0, 0.55f, 0), c + V3(0, 0.72f, 0), 0.32f, 0.10f, 8, gut, true);
        }
      }
    } // plastic roof lights gone dull, vents
    else {
      Mt slab = srf(CONC, {0.56f, 0.555f, 0.54f});
      k.box(q, a0, a1, F - 1.5f, D, g1, g1 + 0.28f, slab, 45);
      k.box(q, a0, a1, F - 1.5f, D, g1, g1 + 0.28f, deck, 16);
      float y = g1 + 0.28f, o0 = a0 + p * 1.6f, o1 = a1 - p * 1.6f, d0 = F + 4.2f, d1 = D - 1.2f;
      C4 wl{0.80f, 0.775f, 0.71f};
      Fr s = q.sub((o0 + o1) / 2, d0);
      s.c.y += y;
      float W2 = (o1 - o0) / 2, D2 = d1 - d0;
      Side z[4];
      sides(s, -W2, W2, 0, D2, z);
      float sd = k.R(0, 1);
      for (auto &v : z) windows(k, v, 0, 1, PLAS, 8, 2.9f, wl, sd);
      float hh = FH[8], r = D2 * 0.26f;
      for (float x : {-W2, W2})
        k.quad(s.at(x, 0, hh), s.at(x, D2, hh), s.at(x, D2 / 2, hh + r), s.at(x, D2 / 2, hh + r),
               srf(WOOD, {0.46f, 0.41f, 0.34f}));
      hip(k, s, -W2, W2, 0, D2, hh, r, srf(SLATE, {0.52f, 0.52f, 0.53f}), true);
      Mt ra = lat(RAIL, {0.55f, 0.56f, 0.57f});
      k.quad(q.at(a0, F - 1.42f, y), q.at(a1, F - 1.42f, y), q.at(a1, F - 1.42f, y + 1.05f),
             q.at(a0, F - 1.42f, y + 1.05f), ra, {0, 0, w, 1.05f});
      for (float x : {a0 + 0.05f, a1 - 0.05f})
        k.quad(q.at(x, F - 1.42f, y), q.at(x, D, y), q.at(x, D, y + 1.05f), q.at(x, F - 1.42f, y + 1.05f), ra,
               {0, 0, D - F + 1.42f, 1.05f});
      k.part(420);
      float px = a0 + 1.5f;
      for (int j = 0; j < 8 && px < a1 - 1; j++) {
        person(k, q.at(px, F - k.R(-0.6f, 1.0f), y + 0.01f), norm(in + q.f * k.R(-1.5f, 1.5f)), shirt(k),
               k.I(12), 0.4f);
        px += k.P(0.5f) ? k.R(0.6f, 0.95f) : k.R(4, 9);
      }
      for (int j = 0; j < 3; j++) {
        float x = a0 + w * (0.12f + 0.36f * j);
        Mt wd = srf(WOOD, {0.50f, 0.42f, 0.32f});
        k.box(q, x, x + 1.8f, F + 1.9f, F + 2.3f, y + 0.42f, y + 0.47f, wd, 31);
        for (float v : {0.15f, 1.55f})
          k.box(q, x + v, x + v + 0.08f, F + 1.95f, F + 2.25f, y, y + 0.42f, wd, 15);
      }
      static const C4 FC[] = {{0.72f, 0.70f, 0.66f}, {0.12f, 0.20f, 0.42f}};
      for (int j = 0; j < 2; j++)
        k.flag(q.at(j ? a1 - 1 : a0 + 1, F - 0.9f, y), norm(q.f * 0.9f + q.o * 0.35f), 4.2f, 1.8f, 1.1f,
               FC[j], j ? 3 : 1);
    }
    k.part(420);
    if (!terr) k.beam(q.at(a0, F - 1.56f, yf - 0.03f), q.at(a1, F - 1.56f, yf - 0.03f), 0.075f, gut, 4);
    for (int j = 0; j <= 6 && a0 + j * w / 6 <= a1 + 0.1f; j++) {
      float x = a0 + j * w / 6;
      if (j < 6) {
        k.beam(q.at(x, F - 0.05f, g0 - 0.15f), q.at(x, F - 1.4f, g1), 0.045f, gut, 4);
        k.beam(q.at(x, F - 0.05f, g1 - 0.03f), q.at(x, F - 1.45f, g1 - 0.0f), 0.05f, gut, 4);
      }
      if (j % 2 == 1) {
        k.beam(q.at(x + 0.28f, F - 0.12f, 0.1f), q.at(x + 0.28f, F - 0.12f, g0 - 0.2f), 0.045f, gut, 4);
        k.beam(q.at(x + 0.28f, F - 0.12f, g0 - 0.2f), q.at(x + 0.28f, F - 1.5f, g1 + 0.02f), 0.045f, gut, 4);
      }
    } // gutter, brackets of the canopy, down pipes
    k.part();
    {
      V3 c = q.at((a0 + a1) / 2, D, 0);
      k.panelM(
          c, q.o, w, g1 + 0.1f,
          srf(e % 3 == 1 ? BRICK : SHEET, e % 3 == 1 ? C4{0.62f, 0.60f, 0.57f} : C4{0.56f, 0.57f, 0.55f}));
      for (int j = 0; j < 6 && a0 + (j + 1) * p <= a1 + 0.1f; j++) {
        V3 z = q.at(a0 + (j + 0.5f) * p, D + 0.03f, 0);
        if (j % 3 == 2) {
          k.panelM(z, q.o, 1.1f, 2.15f, pln({0.25f, 0.27f, 0.30f}, 0.5f));
          k.box(q, a0 + (j + 0.5f) * p + 1.6f, a0 + (j + 0.5f) * p + 2.6f, D, D + 0.4f, 2.2f, 2.95f,
                pln({0.66f, 0.66f, 0.63f}, 0.5f), 62);
        } else
          k.panelM(z, q.o, std::min(5.2f, p - 1.4f), 3.2f,
                   srf(SHUT, k.P(0.5f) ? C4{0.50f, 0.51f, 0.50f} : C4{0.30f, 0.35f, 0.32f}));
      }
    }
  }
  // race control: two floors, brick below, boards above, a wide window and a tiled roof, a mast behind
  {
    Fr s = q.sub(x1 + 6.5f, F - 0.3f);
    k.part();
    Side z[4];
    sides(s, -4.5f, 4.5f, 0, 8, z);
    float sd = 0.37f;
    for (int v = 0; v < 4; v++) {
      windows(k, z[v], 0, 1, BRICK, 8, 3.2f, {0.62f, 0.60f, 0.57f}, sd);
      windows(k, z[v], FH[8], 1, WOOD, v == 0 || v == 2 ? 7 : 8, 2.6f, {0.52f, 0.46f, 0.38f}, sd + 0.2f);
    }
    float y = FH[8] + FH[7];
    k.box(s, -4.6f, 4.6f, -0.08f, 0, FH[8] - 0.12f, FH[8] + 0.12f, srf(CONC, {0.6f, 0.6f, 0.58f}), 49);
    hip(k, s, -4.5f, 4.5f, 0, 8, y, 1.9f, srf(CLAY, {0.56f, 0.55f, 0.53f}), false, true);
    k.part(500);
    k.cell(s.at(-3.1f, -0.04f, 0.9f), in, 1.3f, 14, 14);
    k.tube(s.at(2, 9.2f, 0), s.at(2, 9.2f, 13), 0.09f, 0.04f, 6, steel());
    for (float v : {9.f, 11.2f}) k.beam(s.at(1.2f, 9.2f, v), s.at(2.8f, 9.2f, v), 0.02f, steel(), 3);
    Mt st = pln({0.40f, 0.41f, 0.42f}, 0.5f, 0.3f);
    k.quad(s.at(-4.65f, 6.8f, 0), s.at(-5.65f, 6.8f, 0), s.at(-5.65f, 2.2f, FH[8]), s.at(-4.65f, 2.2f, FH[8]),
           st);
    k.quad(s.at(-5.65f, 6.8f, 0), s.at(-5.65f, 2.2f, FH[8]), s.at(-5.65f, 2.2f, FH[8] + 1.05f),
           s.at(-5.65f, 6.8f, 1.05f), lat(RAIL, STEEL), {0, 0, 5.6f, 1.05f});
    k.box(s, -5.7f, -4.6f, 0.9f, 2.2f, FH[8] - 0.1f, FH[8], st, 63);
  }
  {
    Fr s = q.sub(x0 - 11, F);
    shed(k, s, 15, 11, 3.6f, {0.40f, 0.42f, 0.37f}, true);
  }
  // paddock: a row of lorries with gaps, a few cabins and two awnings; grass behind
  k.ground(q, x0 - 22, x1 + 14, D, 46, 0.0f, {0.50f, 0.50f, 0.50f});
  k.part();
  for (int j = 0, m = (int)((x1 - x0) / 7.4f); j < m; j++) {
    if (j % 12 == 0) k.part(650);
    if (j % 5 == 4 || k.P(0.15f)) continue;
    static const C4 LC[] = {{0.80f, 0.80f, 0.79f}, {0.17f, 0.18f, 0.20f}, {0.14f, 0.24f, 0.46f},
                            {0.74f, 0.74f, 0.72f}, {0.33f, 0.12f, 0.11f}, {0.13f, 0.21f, 0.18f}};
    lorry(k, q.sub(x0 + 3 + j * 7.4f, D + 6), LC[(j / 2 * 5) % 6], j / 2 % 16);
  }
  for (int j = 0, m = (int)((x1 - x0) / 26); j < m; j++) {
    k.part(600);
    Fr s = q.sub(x0 + 12 + j * 26.f, D + 29);
    if (j % 3 == 1) {
      for (int e = 0; e < 2; e++) pagoda(k, s.sub(-3 + e * 5.2f, 0), 4.6f, {0.74f, 0.74f, 0.72f});
      continue;
    }
    Side z[4];
    C4 c = j & 1 ? C4{0.44f, 0.48f, 0.43f} : C4{0.70f, 0.70f, 0.68f};
    sides(s, -4.8f, 4.8f, 0, 3, z);
    for (auto &v : z) {
      k.panelM(v.mid, v.n, v.wd, 2.75f, srf(SHEET, c));
    }
    for (float x : {-3.2f, 0.4f, 2.6f})
      k.panel(s.at(x, -0.02f, 1.0f), in, 1.2f, 1.1f, pln({0.05f, 0.06f, 0.065f}, 0.08f, 0, 1), {0, 0, 1, 1});
    k.panelM(s.at(-1.4f, -0.02f, 0.2f), in, 0.9f, 2.0f, pln({0.62f, 0.62f, 0.60f}, 0.5f));
    k.box(s, -2.0f, -0.8f, -0.9f, 0, 0, 0.2f, srf(WOOD, {0.46f, 0.40f, 0.32f}), 29);
    k.box(s, -4.9f, 4.9f, -0.1f, 3.1f, 2.75f, 2.87f, pln({0.45f, 0.46f, 0.46f}, 0.6f), 63);
  }
}
// ------------------------------------------------------------ over the track
void truss(Kit &k, V3 a, V3 b, float s, const Mt &m, V3 side) {
  V3 u = Y * (s / 2), r = side * (s / 2);
  for (int i = 0; i < 4; i++) {
    V3 e = u * (i & 1 ? 1.f : -1.f) + r * (i & 2 ? 1.f : -1.f);
    k.beam(a + e, b + e, 0.05f, m, 4);
  }
  float L = len(b - a);
  int n = std::max(2, (int)roundf(L / s));
  for (int i = 0; i < n; i++) {
    V3 p = mix(a, b, (float)i / n), q = mix(a, b, (float)(i + 1) / n);
    float z = i & 1 ? 1.f : -1.f;
    for (float e : {-1.f, 1.f}) k.beam(p + r * e - u * z, q + r * e + u * z, 0.028f, m, 3);
    k.beam(p + u - r * z, q + u + r * z, 0.028f, m, 3);
  }
}
void gantry(Kit &k, const Fr &q) { // q.f across the track, q.o towards the oncoming cars' backs
  Mt s = pln({0.78f, 0.79f, 0.80f}, 0.4f, 0.45f);
  k.part(900);
  float X = 10.9f, h0 = 6.7f;
  for (float e : {-1.f, 1.f}) {
    for (float a : {-0.45f, 0.45f})
      for (float d : {-0.45f, 0.45f})
        k.beam(q.at(e * X + a, d, 0), q.at(e * X + a, d, h0 + 1.7f), 0.055f, s, 4);
    int n = 9;
    for (int i = 0; i < n; i++) {
      float y0 = i * 0.93f, y1 = y0 + 0.93f, z = i & 1 ? 0.45f : -0.45f;
      for (float d : {-0.45f, 0.45f}) {
        k.beam(q.at(e * X - z, d, y0), q.at(e * X + z, d, y1), 0.03f, s, 3);
        k.beam(q.at(e * X + d, -z, y0), q.at(e * X + d, z, y1), 0.03f, s, 3);
      }
    }
    k.box(q, e * X - 0.9f, e * X + 0.9f, -0.9f, 0.9f, 0, 0.5f, srf(CONC, {0.62f, 0.62f, 0.61f}), 31);
  }
  for (float y : {h0, h0 + 1.7f})
    for (float d : {-0.45f, 0.45f}) k.beam(q.at(-X, d, y), q.at(X, d, y), 0.06f, s, 4);
  for (int i = 0; i < 16; i++) {
    float a = -X + i * 2 * X / 16, b = a + 2 * X / 16, z = i & 1 ? 1.7f : 0;
    for (float d : {-0.45f, 0.45f}) k.beam(q.at(a, d, h0 + z), q.at(b, d, h0 + 1.7f - z), 0.03f, s, 3);
  }
  k.quad(q.at(-X, -0.5f, h0 + 1.75f), q.at(X, -0.5f, h0 + 1.75f), q.at(X, 0.5f, h0 + 1.75f),
         q.at(-X, 0.5f, h0 + 1.75f), pln({0.2f, 0.2f, 0.21f}, 0.6f));
  for (float e : {-1.f, 1.f}) {
    V3 n = q.o * e;
    k.box(q, -8.3f, 8.3f, e > 0 ? 0.5f : -0.62f, e > 0 ? 0.62f : -0.5f, h0 - 0.1f, h0 + 1.75f,
          pln({0.12f, 0.12f, 0.13f}, 0.5f), 63);
    for (int j = 0; j < 2; j++) {
      float w = 7.9f;
      k.board(q.at((j ? 1 : -1) * 4.05f, e * 0.64f, h0 + 0.18f), n, w, w * 0.168f, j ? 11 : 10, 46);
    }
  }
  for (int j = 0; j < 5; j++) {
    float a = (j - 2) * 0.95f;
    k.box(q, a - 0.3f, a + 0.3f, -0.95f, -0.62f, h0 - 1.55f, h0 - 0.1f, dark(), 63);
    for (int r = 0; r < 4; r++)
      k.tube(q.at(a, -0.95f, h0 - 0.32f - r * 0.34f), q.at(a, -1.05f, h0 - 0.32f - r * 0.34f), 0.12f, 0.12f,
             8, pln({0.20f, 0.03f, 0.03f}, 0.2f, 0, 1), true);
  }
}
void bridge(Kit &k, const Fr &q,
            int id) { // people cross on this one: box truss with a roof, stair towers outside the fences
  float X = 27.5f, y0 = 7.2f, w = 1.7f;
  Mt s = pln({0.86f, 0.865f, 0.87f}, 0.4f, 0.1f, 0.2f);
  k.part();
  k.box(q, -X, X, -w, w, y0 - 0.35f, y0, pln({0.40f, 0.41f, 0.43f}, 0.6f), 63);
  k.box(q, -X, X, -w - 0.25f, w + 0.25f, y0 + 2.75f, y0 + 2.9f, srf(SHEET, {0.80f, 0.81f, 0.82f}), 63);
  int n = 20;
  for (float d : {-w, w}) {
    k.beam(q.at(-X, d, y0 + 2.6f), q.at(X, d, y0 + 2.6f), 0.11f, s);
    k.beam(q.at(-X, d, y0 - 0.15f), q.at(X, d, y0 - 0.15f), 0.16f, s);
    for (int i = 0; i < n; i++) {
      float a = -X + 2 * X * i / n, b = a + 2 * X / n;
      k.beam(q.at(a, d, y0), q.at(a, d, y0 + 2.6f), 0.06f, s, 4);
      k.beam(q.at(a, d, i & 1 ? y0 + 2.6f : y0), q.at(b, d, i & 1 ? y0 : y0 + 2.6f), 0.05f, s, 3);
    }
    k.quad(q.at(-X, d, y0), q.at(X, d, y0), q.at(X, d, y0 + 1.2f), q.at(-X, d, y0 + 1.2f), lat(RAIL, STEEL),
           {0, 0, 2 * X, 1.05f});
  }
  for (float e : {-1.f, 1.f}) {
    for (int j = -1; j <= 1; j++)
      k.board(q.at(j * 9.4f, e * (w + 0.3f), y0 - 0.45f), q.o * e, 9.2f, 1.55f, id + (j ? 0 : 7), 40);
  }
  for (float e : {-1.f, 1.f}) {
    Fr s2 = q.sub(e * (X + 1.6f), 0);
    for (float a : {-1.5f, 1.5f})
      for (float d : {-3.4f, 3.4f}) k.beam(s2.at(a, d, 0), s2.at(a, d, y0 + 2.9f), 0.10f, s);
    for (int f = 0; f < 3; f++) {
      float ya = f * y0 / 3, yb = ya + y0 / 3, u = f & 1 ? 2.2f : -2.2f;
      k.quad(s2.at(f & 1 ? 0.f : -1.4f, u, ya), s2.at(f & 1 ? 1.4f : 0.f, u, ya),
             s2.at(f & 1 ? 1.4f : 0.f, -u, yb), s2.at(f & 1 ? 0.f : -1.4f, -u, yb),
             pln({0.45f, 0.46f, 0.47f}, 0.6f));
      for (float a : {-1.45f, 1.45f})
        k.quad(s2.at(a, u, ya), s2.at(a, -u, yb), s2.at(a, -u, yb + 1.05f), s2.at(a, u, ya + 1.05f),
               lat(RAIL, STEEL), {0, 0, 5, 1.05f});
      k.box(s2, -1.5f, 1.5f, -u - (u > 0 ? 1.2f : 0), -u + (u > 0 ? 0 : 1.2f), yb - 0.12f, yb,
            pln({0.45f, 0.46f, 0.47f}, 0.6f), 63);
    }
    k.box(s2, -1.7f, 1.7f, -3.6f, 3.6f, y0 + 2.9f, y0 + 3.02f, srf(SHEET, {0.80f, 0.81f, 0.82f}), 63);
    k.quad(s2.at(e * 1.55f, -3.4f, 0.2f), s2.at(e * 1.55f, 3.4f, 0.2f), s2.at(e * 1.55f, 3.4f, y0 + 2.8f),
           s2.at(e * 1.55f, -3.4f, y0 + 2.8f), lat(SLAT, {0.62f, 0.63f, 0.64f}), {0, 0, 6.8f, 9});
  }
}
// ------------------------------------------------------------ country
void shed(Kit &k, const Fr &q, float W, float D, float h, C4 c, bool old) {
  k.part();
  k.foot(q, -W / 2, W / 2, 0, D);
  Side s[4];
  sides(q, -W / 2, W / 2, 0, D, s);
  int l = old ? CORR : SHEET;
  for (auto &e : s) {
    k.panelM(e.mid, e.n, e.wd, 1.1f, srf(CONC, {0.62f, 0.61f, 0.59f}));
    k.panelM(e.mid + V3(0, 1.1f, 0), e.n, e.wd, h - 1.1f, srf(l, c));
  }
  float r = (W < D ? W : D) * 0.17f;
  if (W < D) {
    for (float d : {0.f, D})
      k.quad(q.at(-W / 2, d, h), q.at(W / 2, d, h), q.at(0, d, h + r), q.at(0, d, h + r), srf(l, c));
  } else
    for (float a : {-W / 2, W / 2})
      k.quad(q.at(a, 0, h), q.at(a, D, h), q.at(a, D / 2, h + r), q.at(a, D / 2, h + r), srf(l, c));
  hip(k, q, -W / 2, W / 2, 0, D, h, r,
      srf(old ? CORR : SHEET, old ? C4{0.52f, 0.46f, 0.42f} : C4{0.62f, 0.63f, 0.63f}), true);
  int n = std::max(1, (int)(W / 9));
  for (int i = 0; i < n; i++) {
    float a = -W / 2 + W * (i + 0.5f) / n;
    k.quad(q.at(a - 2, -0.04f, 0), q.at(a + 2, -0.04f, 0), q.at(a + 2, -0.04f, std::min(4.2f, h - 0.6f)),
           q.at(a - 2, -0.04f, std::min(4.2f, h - 0.6f)), srf(SHUT, mul(c, 0.75f)));
  }
}
void cottage(Kit &k, const Fr &q, float W, float D, int fl) {
  static const C4 WC[] = {{0.88f, 0.85f, 0.80f},
                          {0.85f, 0.79f, 0.69f},
                          {0.58f, 0.56f, 0.54f},
                          {0.78f, 0.76f, 0.73f},
                          {0.90f, 0.89f, 0.88f}};
  int v = k.I(5), l = v == 2 ? BRICK : v == 3 ? STONE : PLAS;
  float sd = k.R(0, 1);
  k.part(1500);
  k.foot(q, -W / 2, W / 2, 0, D);
  Side s[4];
  sides(q, -W / 2, W / 2, 0, D, s);
  int st = k.P(0.5f) ? 0 : 8;
  for (auto &e : s) windows(k, e, 0, fl, l, st, 3.0f, WC[v], sd);
  float h = fl * FH[st], r = std::min(W, D) * k.R(0.36f, 0.46f);
  Mt rf = srf(k.P(0.65f) ? CLAY : SLATE, {0.58f, 0.56f, 0.55f});
  if (W >= D)
    for (float a : {-W / 2, W / 2})
      k.quad(q.at(a, 0, h), q.at(a, D, h), q.at(a, D / 2, h + r), q.at(a, D / 2, h + r), srf(l, WC[v]));
  else
    for (float d : {0.f, D})
      k.quad(q.at(-W / 2, d, h), q.at(W / 2, d, h), q.at(0, d, h + r), q.at(0, d, h + r), srf(l, WC[v]));
  hip(k, q, -W / 2, W / 2, 0, D, h, r, rf, true);
  float a = k.R(-W * 0.3f, W * 0.3f);
  k.box(q, a, a + 0.8f, D / 2 - 0.4f, D / 2 + 0.4f, h + r * 0.5f, h + r + 1.0f,
        srf(BRICK, {0.52f, 0.50f, 0.48f}), 31);
}
void church(Kit &k, const Fr &q) {
  k.part();
  k.foot(q, -6, 6, -6, 26);
  C4 c{0.76f, 0.74f, 0.70f};
  Side s[4];
  sides(q, -5.5f, 5.5f, 0, 24, s);
  for (auto &e : s) windows(k, e, 0, 1, STONE, 5, 4.4f, c, 0.5f);
  for (auto &e : s) k.panelM(e.mid + V3(0, FH[5], 0), e.n, e.wd, 3.5f, srf(STONE, c));
  for (float d : {0.f, 24.f})
    k.quad(q.at(-5.5f, d, 7), q.at(5.5f, d, 7), q.at(0, d, 12.5f), q.at(0, d, 12.5f), srf(STONE, c));
  hip(k, q, -5.5f, 5.5f, 0, 24, 7, 5.5f, srf(SLATE, {0.5f, 0.5f, 0.52f}), true);
  k.box(q, -2.6f, 2.6f, -5.2f, 0, 0, 19, srf(STONE, c), 15);
  V3 t = q.at(0, -2.6f, 33);
  V3 p[4] = {q.at(-2.8f, -5.4f, 19), q.at(2.8f, -5.4f, 19), q.at(2.8f, 0.2f, 19), q.at(-2.8f, 0.2f, 19)};
  for (int i = 0; i < 4; i++) k.quad(p[i], p[(i + 1) & 3], t, t, srf(SLATE, {0.45f, 0.46f, 0.48f}));
  for (auto e : {q.at(0, -5.23f, 14)})
    k.panel(e, -q.o, 1.6f, 2.6f, pln({0.10f, 0.10f, 0.11f}, 0.9f), {0, 0, 1, 1});
}
// ---- fences, hedges, gates, farm tracks: each follows a list of points on the land
typedef std::vector<V3> Pts;
void fenceWire(Kit &k, const Pts &p, bool rails) { // wooden posts, four wires or three rails; h 1.15 m
  float u = 0;
  Mt wd = srf(WOOD, {0.36f, 0.335f, 0.30f});
  wd.b = 1;
  Mt cd = lat(FNCE, {0.42f, 0.38f, 0.33f, rails ? 1.f : 0.f});
  for (size_t i = 0; i + 1 < p.size(); i++) {
    if (i % 12 == 0) k.part(rails ? 500.f : 380.f);
    float L = len(p[i + 1] - p[i]);
    k.quad(p[i], p[i + 1], p[i + 1] + V3(0, 1.25f, 0), p[i] + V3(0, 1.25f, 0), cd, {u, 0, u + L, 1.25f});
    u += L;
  }
  u = 0;
  float nx = 0;
  for (size_t i = 0; i + 1 < p.size(); i++) {
    if (i % 10 == 0) k.part(190);
    float L = len(p[i + 1] - p[i]);
    V3 f = norm(p[i + 1] - p[i]), l = norm(cross(Y, f));
    while (nx < u + L) {
      V3 c = p[i] + f * (nx - u);
      V3 t = Y * k.R(1.12f, 1.28f) + f * k.R(-0.05f, 0.05f) + l * k.R(-0.05f, 0.05f);
      k.beam(c - Y * 0.1f, c + t, k.R(0.045f, 0.06f), wd, 4);
      nx += 3;
    }
    if (rails)
      for (float y : {0.36f, 0.70f, 1.04f})
        k.beam(p[i] + Y * (y + k.R(-0.02f, 0.02f)) + l * 0.06f,
               p[i + 1] + Y * (y + k.R(-0.02f, 0.02f)) + l * 0.06f, 0.04f, wd, 4);
    u += L;
  }
}
void gate(Kit &k, V3 a, V3 b) { // five bars of galvanised steel or old wood between two thick posts
  k.part(420);
  V3 f = norm(b - a);
  bool st = k.P(0.55f);
  Mt m = st ? pln({0.52f, 0.53f, 0.54f}, 0.5f, 0.45f) : srf(WOOD, {0.40f, 0.37f, 0.33f}),
     wd = srf(WOOD, {0.34f, 0.31f, 0.27f});
  wd.b = 1;
  if (!st) m.b = 1;
  k.beam(a - Y * 0.1f, a + Y * 1.45f, 0.10f, wd, 4);
  k.beam(b - Y * 0.1f, b + Y * 1.45f, 0.10f, wd, 4);
  V3 p = a + f * 0.16f + Y * 0.02f, q = b - f * 0.16f + Y * 0.02f;
  for (float y : {0.18f, 0.38f, 0.60f, 0.86f, 1.16f})
    k.beam(p + Y * y, q + Y * y, st ? 0.022f : 0.035f, m, 4);
  for (float u : {0.f, 0.5f, 1.f})
    k.beam(mix(p, q, u) + Y * 0.16f, mix(p, q, u) + Y * 1.18f, st ? 0.024f : 0.04f, m, 4);
  k.beam(p + Y * 0.18f, q + Y * 1.12f, st ? 0.018f : 0.03f, m, 4);
}
void hedge(
    Kit &k, const Pts &p0, float h,
    float w) { // a cut hedge that has grown out again: a lumpy body, twigs and leaves standing out of it
  static const float SX[8] = {-0.80f, -1.06f, -0.98f, -0.55f, 0.50f, 0.96f, 1.08f, 0.82f},
                     SY[8] = {0, 0.34f, 0.74f, 0.98f, 1.0f, 0.72f, 0.32f, 0};
  Pts p;
  for (size_t i = 0; i + 1 < p0.size(); i++) {
    int m = std::max(1, (int)roundf(len(p0[i + 1] - p0[i]) / 1.4f));
    for (int j = 0; j < m; j++) p.push_back(mix(p0[i], p0[i + 1], (float)j / m));
  }
  p.push_back(p0.back());
  int N = (int)p.size();
  if (N < 3) return;
  float sd = k.R(0, 1), u = 0;
  auto dirAt = [&](int j) { return norm(p[std::min(j + 1, N - 1)] - p[std::max(j - 1, 0)]); };
  std::vector<std::array<V3, 8>> g(N);
  for (int j = 0; j < N; j++) {
    V3 l = norm(cross(Y, dirAt(j)));
    float e = j == 0 || j == N - 1   ? 0.55f
              : j == 1 || j == N - 2 ? 0.88f
                                     : 1.f,
          tall = 0.90f + 0.14f * sinf(j * 0.37f + sd * 9) + k.R(-0.07f, 0.09f), fat = k.R(0.86f, 1.12f);
    for (int z = 0; z < 8; z++)
      g[j][z] = p[j] + l * (SX[z] * w * e * fat * k.R(0.88f, 1.12f)) +
                Y * (SY[z] * h * (0.4f + 0.6f * e) * tall * k.R(0.93f, 1.07f) - (SY[z] == 0 ? 0.2f : 0));
  }
  Mt m = srf(HEDG, {0.5f, 0.5f, 0.5f, sd}), lf = lat(LEAF, {1, 1, 1, sd});
  for (int j0 = 0; j0 < N - 1; j0 += 36) {
    int j1 = std::min(N - 1, j0 + 36);
    k.part(700);
    uint32_t s = (uint32_t)k.m.v.size();
    float uu = u;
    for (int j = j0; j <= j1; j++) {
      if (j > j0) uu += len(p[j] - p[j - 1]);
      float v = 0;
      for (int z = 0; z < 8; z++) {
        V3 a = g[std::min(j + 1, N - 1)][z] - g[std::max(j - 1, 0)][z],
           b = g[j][std::min(z + 1, 7)] - g[j][std::max(z - 1, 0)], n = norm(cross(b, a)),
           o = g[j][z] - (p[j] + Y * h * 0.45f);
        if (dot(n, o) < 0) n = -n;
        if (z) v += len(g[j][z] - g[j][z - 1]);
        k.vt(g[j][z], n, uu, v, m);
      }
    }
    for (int j = 0; j < j1 - j0; j++)
      for (int z = 0; z < 7; z++) {
        uint32_t q = s + j * 8 + z;
        for (uint32_t e : {q, q + 1, q + 9, q, q + 9, q + 8}) k.m.i.push_back(e);
      }
    for (int j = j0; j < j1; j++) {
      float L = len(p[j + 1] - p[j]);
      V3 l = norm(cross(Y, dirAt(j)));
      for (int z = 1; z < 7; z++) {
        V3 o = l * (SX[z] * 0.30f) + Y * (z > 1 && z < 6 ? 0.40f : 0.24f),
           d = l * (SX[z] * -0.10f) - Y * 0.10f;
        float x = u + z * 9.7f;
        k.quad(g[j][z] + d, g[j + 1][z] + d, g[j + 1][z] + o, g[j][z] + o, lf, {x, 0, x + L, 0.56f});
      }
      u += L;
    }
  }
  for (int e = 0; e < 2; e++) {
    auto &r = g[e ? N - 1 : 0];
    uint32_t s = (uint32_t)k.m.v.size();
    V3 n = dirAt(e ? N - 1 : 0) * (e ? 1.f : -1.f);
    for (int z = 0; z < 8; z++) k.vt(r[z], n, SX[z] * w, SY[z] * h, m);
    for (int z = 1; z < 7; z++)
      for (uint32_t q : {0, z, z + 1}) k.m.i.push_back(s + q);
  }
}
void ruts(Kit &k, const Pts &p, float hw) { // two wheel tracks in the grass, for tractors or many feet
  float u = 0;
  for (size_t i = 0; i + 1 < p.size(); i++) {
    if (i % 20 == 0) k.part(700);
    auto side = [&](size_t j) {
      return norm(cross(Y, norm(p[std::min(j + 1, p.size() - 1)] - p[j ? j - 1 : 0]))) * hw;
    };
    V3 a = side(i), b = side(i + 1), h(0, 0.07f, 0);
    float L = len(p[i + 1] - p[i]);
    Mt m = lat(RUTS, {1, 1, 1, sat(hw / 4)});
    m.b = i == 0 ? 1 : i + 2 == p.size() ? 2 : 0;
    k.quad(p[i] - a + h, p[i + 1] - b + h, p[i + 1] + b + h, p[i] + a + h, m, {u, -hw, u + L, hw});
    u += L;
  }
}
void parasol(Kit &k, V3 p, float r, C4 a, C4 b) {
  V3 t = p + V3(k.R(-0.15f, 0.15f), 2.15f, k.R(-0.15f, 0.15f)), ax = norm(t - p),
     s = norm(cross(ax, V3(1, 0, 0))), u = cross(ax, s);
  k.beam(p, t, 0.02f, pln({0.60f, 0.60f, 0.58f}, 0.4f, 0.3f), 3);
  for (int i = 0; i < 8; i++) {
    float x = 0.7854f * i, y = x + 0.7854f;
    Mt c{FAB, 0, 0, 0, i & 1 ? b : a};
    k.quad(t + (s * cosf(x) + u * sinf(x)) * r - ax * (r * 0.42f),
           t + (s * cosf(y) + u * sinf(y)) * r - ax * (r * 0.42f), t + ax * 0.05f, t + ax * 0.05f, c);
  }
}
// grass bank for spectators, in the place of a stand: same frame as standTube (q.f along the track, q.o away
// from it), rows of people on folding chairs, blankets and the bare grass
void bank(Kit &k, const Fr &q, float L, int rows, int id) {
  const float rd = 1.3f, rr = 0.36f, d0 = 2.0f;
  float B = d0 + rows * rd, top = rows * rr, D = B + 2.4f + top * 2.7f;
  auto Ht = [&](float a, float d) {
    float u = sat((d - d0 + 0.6f) / (B - d0)), e = smooth(sat((std::min(a, L - a) + 5) / 10)),
          h = d < B          ? mix(u, smooth(u), 0.45f)
              : d < B + 2.4f ? 1.f
                             : 1 - smooth(sat((d - B - 2.4f) / (top * 2.7f)));
    return top * h * e * (1 + 0.10f * sinf(a * 0.23f + id * 1.7f) + 0.05f * sinf(a * 0.61f + d * 0.4f + id));
  };
  auto At = [&](float a, float d) {
    V3 p = q.at(a, d, 0);
    p.y = std::max(0.f, k.w.height(p.x, p.z)) + Ht(a, d);
    return p;
  };
  k.foot(q, -5, L + 5, 0, D);
  {
    Mesh &g = k.w.ground;
    int na = std::max(4, (int)((L + 11) / 2.4f)), nd = std::max(6, (int)((D + 1.5f) / 1.3f));
    uint32_t s = (uint32_t)g.v.size();
    for (int i = 0; i <= na; i++)
      for (int j = 0; j <= nd; j++) {
        float a = mix(-5.5f, L + 5.5f, (float)i / na), d = mix(0.2f, D + 1, (float)j / nd);
        V3 p = At(a, d),
           n = norm(cross(At(a, d + 0.7f) - At(a, d - 0.7f), At(a + 0.7f, d) - At(a - 0.7f, d)));
        if (n.y < 0) n = -n;
        bool rim = i == 0 || j == 0 || i == na || j == nd;
        p.y += rim ? -0.10f : 0.015f;
        auto S = [](float x) { return (int8_t)clampf(roundf(x * 127), -127, 127); };
        g.v.push_back({p, {S(n.x), S(n.y), S(n.z), 0}, 0, 0, {255, 255, 255, 255}, {1, 0, 0, 0}});
      }
    for (int i = 0; i < na; i++)
      for (int j = 0; j < nd; j++) {
        uint32_t z = s + i * (nd + 1) + j;
        for (uint32_t e : {z, z + 1, z + nd + 2, z, z + nd + 2, z + (uint32_t)nd + 1}) g.i.push_back(e);
      }
  }
  V3 in = -q.o;
  k.note("bank", q.at(L / 2, 0, 0), q.o);
  static const C4 CH[] = {{0.12f, 0.17f, 0.30f},
                          {0.14f, 0.26f, 0.18f},
                          {0.40f, 0.12f, 0.11f},
                          {0.22f, 0.22f, 0.23f},
                          {0.31f, 0.28f, 0.21f}};
  k.part(420);
  int um = 0;
  for (int r = 0; r < rows; r++) {
    if (r % 5 == 4) k.part(420);
    float a = 2.5f + k.R(0, 3), d = d0 + 0.2f + r * rd;
    while (a < L - 3.5f) {
      int n = 1 + k.I(3) + (k.P(0.4f) ? k.I(6) : 0);
      n = std::min(n, (int)((L - 2.5f - a) * 2));
      if (n < 1) break;
      float w = n * 0.5f, dd = d + k.R(-0.55f, 0.55f);
      bool chair = k.P(0.42f);
      float sink = chair ? 0.f : -0.31f, u = 64.f * k.I(32), e = 0.3f;
      float sl = k.R(-0.10f, 0.10f) * std::min(w, 3.f);
      V3 p0 = At(a - e, dd - sl), p1 = At(a + w + e, dd + sl);
      {
        Mt sh = lat(RUTS, {1, 1, 1, (w + 1.4f) / 25.5f});
        sh.b = 4;
        V3 z(0, 0.05f, 0);
        k.quad(At(a - 0.7f, dd - sl - 1.0f) + z, At(a + w + 0.7f, dd + sl - 1.0f) + z,
               At(a + w + 0.7f, dd + sl + 0.8f) + z, At(a - 0.7f, dd - sl + 0.8f) + z, sh,
               {0, 0, w + 1.4f, 1.8f});
      }
      p0.y += sink;
      p1.y += sink;
      crowdStrip(k.w.solid, p0, p1, in, u - e, u + w + e, r, 1, 1, 1, 1, (id * 7 + r * 3) % 255, 0, n);
      if (chair) {
        V3 c0 = At(a, dd + 0.10f), c1 = At(a + w, dd + 0.10f);
        Mt c = lat(FOLD, CH[k.I(5)]);
        c.b = k.I(255);
        k.quad(c0, c1, c1 + V3(0, 1, 0), c0 + V3(0, 1, 0), c, {0, 0, w, 1});
      } else if (k.P(0.5f)) {
        float x = a - 0.15f, y = std::min(x + std::max(1.5f, w + 0.3f), x + 3);
        V3 h(0, 0.045f, 0);
        k.quad(At(x, dd - 0.95f) + h, At(y, dd - 0.95f) + h, At(y, dd + 0.45f) + h, At(x, dd + 0.45f) + h,
               {FAB, 0, 7, 0, CH[k.I(5)]}, {0, 0, y - x, 1.4f});
      }
      if (k.P(0.16f)) {
        V3 c = At(a + w + 0.35f, dd - 0.2f);
        Fr b{c, q.f, q.o};
        k.box(b, -0.22f, 0.22f, -0.15f, 0.15f, 0, 0.34f,
              pln(k.P(0.5f) ? C4{0.14f, 0.26f, 0.44f} : C4{0.44f, 0.14f, 0.12f}, 0.5f), 15);
        k.box(b, -0.23f, 0.23f, -0.16f, 0.16f, 0.34f, 0.40f, pln({0.70f, 0.70f, 0.68f}, 0.5f), 31);
      }
      if (um < 1 + (int)(L / 14) && k.P(0.07f)) {
        static const C4 UC[][2] = {{{0.56f, 0.54f, 0.49f}, {0.14f, 0.25f, 0.20f}},
                                   {{0.54f, 0.52f, 0.47f}, {0.36f, 0.13f, 0.12f}},
                                   {{0.44f, 0.41f, 0.33f}, {0.44f, 0.41f, 0.33f}}};
        int c = k.I(3);
        parasol(k, At(a + w * 0.5f, dd + 0.55f) - V3(0, 0.1f, 0), 1.05f, UC[c][0], UC[c][1]);
        um++;
      }
      a += w + (k.P(0.3f) ? k.R(2.5f, 6) : k.R(0.5f, 1.6f));
    }
  }
  k.part(420);
  for (int j = 0, m = (int)(L / 4.5f); j < m; j++) {
    float a = mix(1.f, L - 1, (j + k.R(0.1f, 0.9f)) / m), d = k.P(0.6f) ? B + k.R(0.2f, 2.0f) : k.R(d0, B);
    int c = 1 + k.I(3);
    for (int z = 0; z < c; z++)
      person(k, At(a + z * k.R(0.55f, 0.8f), d + k.R(-0.3f, 0.3f)),
             norm(in * k.R(0.1f, 1) + q.f * k.R(-1, 1)), shirt(k), k.I(12), 0.7f);
  }
  {
    Pts c;
    for (float a = -2; a <= L + 2; a += 3) {
      V3 p = At(a, B + 1.2f + 0.4f * sinf(a * 0.3f));
      c.push_back(p);
    }
    ruts(k, c, 0.8f);
  }
  {
    Pts f;
    for (float a = -4; a <= L + 4.01f; a += 3) f.push_back(At(a, 0.9f));
    fenceWire(k, f, id % 3 != 1);
  }
}
// what lies between the circuit and the hills: hedges and fences round the fields, gates, a farm track or two
template <class A, class Bf> void farmland(Kit &k, const Track &t, A trackD, Bf pitD) {
  int n = (int)t.c.size(), put = 0, lanes = 0;
  auto on = [&](V3 p) {
    p.y = std::max(0.f, k.w.height(p.x, p.z));
    return p;
  };
  auto ok = [&](V3 p, float c) { return trackD(p) > c && pitD(p) > 62 && !onStructure(k.w, p, 4); };
  for (int e = 0; e < 700 && put < 30; e++) {
    int i = k.I(n);
    float h = t.head[i], sd = k.P(0.5f) ? 1.f : -1.f;
    V3 f(cosf(h), 0, -sinf(h)), l = V3(-sinf(h), 0, -cosf(h)) * sd,
                                p = V3(t.c[i].x, 0, -t.c[i].y) + l * k.R(44, 170);
    bool lane = lanes < 3;
    V3 dir = norm(k.P(0.6f) ? f + l * k.R(-0.25f, 0.25f) : l + f * k.R(-0.3f, 0.3f));
    if (k.P(0.5f) && dot(dir, l) < 0.5f) dir = -dir;
    float bend = k.R(-0.004f, 0.004f), st = lane ? 5.f : 4.f, L = lane ? k.R(180, 380) : k.R(70, 230);
    Pts q;
    for (float s = 0; s < L; s += st) {
      if (!ok(p, lane ? 38.f : 42.f)) break;
      q.push_back(on(p));
      float b = bend * st + (lane ? 0.03f * sinf(s * 0.03f) : 0);
      dir = norm(dir + cross(Y, dir) * b);
      p = p + dir * st;
    }
    if (q.size() < (lane ? 22u : 12u)) continue;
    bool near_ = false;
    if (!lane)
      for (auto &c : k.w.lane)
        if (len(c - q[q.size() / 2]) < 14) near_ = true;
    if (near_) continue;
    put++;
    if (lane) k.note("farm track", q[q.size() / 2], norm(q[1] - q[0]));
    if (lane) {
      lanes++;
      ruts(k, q, 1.7f);
      for (auto &c : q) k.w.lane.push_back(c);
      if (k.P(0.7f)) {
        Pts s;
        for (size_t j = 0; j + 1 < q.size(); j++)
          s.push_back(on(q[j] + norm(cross(Y, q[j + 1] - q[j])) * 3.4f));
        fenceWire(k, s, false);
      }
      continue;
    }
    int kind = 10 + k.I(10);
    size_t g = 4 + k.I((int)q.size() - 8);
    V3 a = q[g], b = on(a + norm(q[g + 1] - a) * 3.7f);
    Pts q0(q.begin(), q.begin() + g + 1), q1(q.begin() + g + 1, q.end());
    if (kind < 10) {
      float hh = k.R(1.3f, 2.1f), ww = k.R(0.55f, 0.85f);
      hedge(k, q0, hh, ww);
      hedge(k, q1, hh, ww);
    } else {
      fenceWire(k, q0, kind > 16);
      fenceWire(k, q1, kind > 16);
    }
    gate(k, a, b);
    k.note(kind < 10   ? "gate in a hedge"
           : kind > 16 ? "gate in a rail fence"
                       : "gate in a wire fence",
           a, norm(b - a));
  }
}
// people who belong to the world outside this file: marshals, photographers
} // namespace
namespace {
void clutter(
    Kit &k, V3 p, V3 face,
    int n) { // what lies about where marshals and photographers stand all day; behind them and beside them
  V3 b = -face, s = norm(cross(Y, face));
  Fr q{p, s, b};
  int last = -1;
  float a = k.R(-1.6f, -0.9f);
  for (int e = 0; e < n; e++) {
    int w;
    do w = k.I(15);
    while (w == last);
    last = w;
    float d = k.R(0.55f, 1.5f);
    Fr z = q.sub(a, d).turn(k.R(-0.7f, 0.7f));
    a += k.R(0.7f, 1.5f);
    static const C4 CC[] = {{0.15f, 0.19f, 0.28f},
                            {0.28f, 0.13f, 0.12f},
                            {0.15f, 0.21f, 0.16f},
                            {0.16f, 0.16f, 0.17f},
                            {0.36f, 0.32f, 0.23f}};
    C4 c = CC[k.I(5)];
    Mt pl = pln(c, 0.6f), cl{FAB, 0, 0, 0, c}, mt = pln({0.40f, 0.41f, 0.42f}, 0.45f, 0.4f),
       bk = pln({0.05f, 0.05f, 0.055f}, 0.7f);
    if (w == 0) {
      k.quad(z.at(-0.24f, -0.22f, 0.44f), z.at(0.24f, -0.22f, 0.44f), z.at(0.24f, 0.22f, 0.38f),
             z.at(-0.24f, 0.22f, 0.38f), cl);
      k.quad(z.at(-0.24f, 0.22f, 0.40f), z.at(0.24f, 0.22f, 0.40f), z.at(0.24f, 0.36f, 0.88f),
             z.at(-0.24f, 0.36f, 0.88f), cl);
      for (float x : {-0.26f, 0.26f}) {
        k.beam(z.at(x, -0.26f, 0), z.at(x, 0.24f, 0.42f), 0.011f, mt, 3);
        k.beam(z.at(x, 0.28f, 0), z.at(x, -0.22f, 0.62f), 0.011f, mt, 3);
        k.beam(z.at(x, 0.22f, 0.36f), z.at(x, 0.36f, 0.9f), 0.011f, mt, 3);
        k.box(z, x - 0.025f, x + 0.025f, -0.24f, 0.28f, 0.60f, 0.62f, bk, 31);
      }
    } // camping chair
    else if (w == 1) {
      for (int j = 0; j < 6; j++) {
        V3 b0 = z.at(-0.09f + 0.092f * (j % 3), -0.05f + 0.092f * (j / 3), 0.01f);
        if (j == 4 && k.P(0.5f)) continue;
        k.tube(b0, b0 + Y * 0.22f, 0.044f, 0.042f, 6, pln({0.40f, 0.46f, 0.48f}, 0.18f, 0, 0.8f));
        k.tube(b0 + Y * 0.22f, b0 + Y * 0.29f, 0.040f, 0.014f, 6, pln({0.44f, 0.50f, 0.52f}, 0.18f, 0, 0.8f));
        k.tube(b0 + Y * 0.29f, b0 + Y * 0.31f, 0.016f, 0.016f, 5, pln({0.16f, 0.26f, 0.50f}, 0.5f), true);
      }
      if (k.P(0.5f))
        k.tube(z.at(0.34f, 0.05f, 0.04f), z.at(0.55f, 0.12f, 0.04f), 0.035f, 0.03f, 7,
               pln({0.50f, 0.56f, 0.60f}, 0.15f, 0, 1));
    } // water
    else if (w == 2) {
      V3 f0 = q.at(a, -0.15f, 0);
      for (int j = 0, m = 1 + k.I(3); j < m; j++) {
        V3 g = f0 + s * (0.16f * j), t = g + face * 0.32f + Y * 1.35f + s * k.R(-0.2f, 0.2f);
        k.beam(g, t, 0.013f, srf(WOOD, {0.40f, 0.35f, 0.27f}), 4);
        if (j % 2)
          k.beam(g - s * 0.16f, g + s * 0.16f, 0.035f, pln({0.30f, 0.12f, 0.09f}, 0.9f), 4);
        else
          k.quad(g - s * 0.12f, g + s * 0.12f, g + s * 0.10f + (t - g) * 0.2f, g - s * 0.10f + (t - g) * 0.2f,
                 mt);
      }
    } // brooms and shovels against the wall
    else if (w == 3) {
      for (int j = 0; j < 3; j++)
        k.tube(z.at(0, 0, 0.03f * j), z.at(0, 0, 0.03f * j + 0.035f), 0.24f - 0.02f * j, 0.22f - 0.03f * j,
               10, j == 1 ? pln({0.42f, 0.16f, 0.05f}, 0.6f) : bk, true);
      V3 g = z.at(0.22f, 0, 0.015f);
      for (int j = 0; j < 5; j++) {
        V3 h = g + s * k.R(0.3f, 0.7f) + b * k.R(-0.25f, 0.2f);
        k.beam(g, h, 0.012f, bk, 3);
        g = h;
      }
    } // cable
    else if (w == 4) {
      k.box(z, -0.30f, 0.30f, -0.20f, 0.20f, 0, 0.30f, pl, 31);
      k.box(z, -0.26f, 0.26f, -0.16f, 0.16f, 0.30f, 0.31f, bk, 16);
      if (k.P(0.6f))
        k.box(z.turn(0.3f), -0.12f, 0.12f, -0.1f, 0.1f, 0.30f, 0.44f, pln({0.62f, 0.60f, 0.55f}, 0.7f), 31);
    } // crate
    else if (w == 5) {
      V3 tp = z.at(k.R(-0.1f, 0.1f), 0, k.R(0.30f, 0.52f));
      V3 r[8];
      for (int j = 0; j < 7; j++)
        r[j] = z.at(cosf(j * 0.8976f) * k.R(0.40f, 0.75f), sinf(j * 0.8976f) * k.R(0.30f, 0.50f), 0);
      r[7] = r[0];
      for (int j = 0; j < 7; j++) {
        V3 u0 = mix(r[j], tp, 0.55f) + Y * 0.10f, u1 = mix(r[j + 1], tp, 0.55f) + Y * 0.10f;
        k.quad(r[j], r[j + 1], u1, u0, cl);
        k.quad(u0, u1, tp, tp, cl);
      }
    } // something under a sheet
    else if (w == 6) {
      k.box(z, -0.17f, 0.17f, -0.11f, 0.11f, 0, 0.40f, pl, 31);
      k.box(z, -0.13f, 0.13f, -0.17f, -0.11f, 0.05f, 0.26f, pln(mul(c, 0.8f), 0.8f), 31);
    } // rucksack
    else if (w == 7) {
      k.tube(z.at(0, 0, 0), z.at(0, 0, 0.31f), 0.13f, 0.155f, 10, pl);
      static const C4 FL[] = {
          {0.62f, 0.50f, 0.06f}, {0.10f, 0.20f, 0.46f}, {0.10f, 0.32f, 0.14f}, {0.60f, 0.60f, 0.58f}};
      for (int j = 0; j < 4; j++) {
        V3 g = z.at(0.05f * (j % 2) - 0.02f, 0.05f * (j / 2) - 0.02f, 0.05f),
           t = g + Y * 1.05f + s * k.R(-0.25f, 0.25f) + b * k.R(-0.2f, 0.2f);
        k.beam(g, t, 0.010f, srf(WOOD, {0.40f, 0.35f, 0.27f}), 3);
        k.tube(mix(g, t, 0.42f), t, 0.045f, 0.03f, 6, {FAB, 0, 0, 0, FL[j]});
      }
    } // rolled flags in a bucket
    else if (w == 9) {
      for (int j = 0, m = 2 + k.I(2); j < m; j++) {
        V3 g = z.at(0.2f * j, 0.05f * (j % 2), 0);
        Mt r = pln({0.50f, 0.07f, 0.05f}, 0.35f, 0, 0.4f);
        k.tube(g, g + Y * 0.44f, 0.075f, 0.075f, 9, r);
        k.tube(g + Y * 0.44f, g + Y * 0.50f, 0.075f, 0.03f, 9, r);
        k.tube(g + Y * 0.50f, g + Y * 0.56f, 0.02f, 0.02f, 5, bk, true);
        k.beam(g + Y * 0.53f, g + Y * 0.12f + s * 0.09f, 0.010f, bk, 3);
        k.tube(g + Y * 0.20f, g + Y * 0.33f, 0.0765f, 0.0765f, 9, pln({0.55f, 0.54f, 0.50f}, 0.6f));
      }
    } // fire extinguishers
    else if (w == 10) {
      k.box(z, -0.6f, 0.6f, -0.3f, 0.3f, 0.70f, 0.73f, pln({0.52f, 0.52f, 0.50f}, 0.6f), 63);
      for (float x : {-0.55f, 0.55f}) {
        k.beam(z.at(x, -0.26f, 0), z.at(x * 0.9f, 0.2f, 0.70f), 0.012f, mt, 3);
        k.beam(z.at(x, 0.26f, 0), z.at(x * 0.9f, -0.2f, 0.70f), 0.012f, mt, 3);
      }
      k.box(z.turn(0.2f), -0.45f, -0.15f, -0.15f, 0.08f, 0.73f, 0.745f, pln({0.66f, 0.66f, 0.64f}, 0.8f), 31);
      k.box(z, 0.05f, 0.13f, 0.05f, 0.1f, 0.73f, 0.90f, bk, 31);
      k.beam(z.at(0.11f, 0.075f, 0.9f), z.at(0.11f, 0.075f, 1.05f), 0.005f, bk, 3);
      k.tube(z.at(0.34f, -0.05f, 0.73f), z.at(0.34f, -0.05f, 0.98f), 0.045f, 0.04f, 8, pln(c, 0.35f, 0.3f),
             true);
      for (int j = 0; j < 2; j++)
        k.tube(z.at(0.45f, -0.12f + 0.14f * j, 0.73f), z.at(0.45f, -0.12f + 0.14f * j, 0.82f), 0.03f, 0.038f,
               7, pln({0.62f, 0.60f, 0.56f}, 0.7f));
      a += 0.6f;
    } // table with a radio, papers and a flask
    else if (w == 11) {
      for (int j = 0, m = 2 + k.I(4); j < m; j++) {
        Fr y = z.sub(0.16f * (j % 2) - 0.08f + k.R(-0.05f, 0.05f), k.R(-0.04f, 0.04f), j * 0.115f)
                   .turn(k.R(-0.18f, 0.18f));
        k.box(y, -0.27f, 0.27f, -0.17f, 0.17f, 0, 0.075f, pln({0.50f, 0.45f, 0.36f}, 0.9f), 15);
        k.box(y, -0.24f, 0.24f, -0.14f, 0.14f, 0.075f, 0.115f, pln({0.54f, 0.49f, 0.40f}, 0.9f), 31);
      }
      V3 g = z.at(0.42f, 0.25f, 0), t = g + face * 0.28f + Y * 1.25f;
      k.beam(g, t, 0.014f, srf(WOOD, {0.40f, 0.35f, 0.27f}), 4);
    } // bags of cement for oil
    else if (w == 12) {
      V3 g = p + b * 0.18f + Y * 0.018f;
      float dr = k.P(0.5f) ? 1.f : -1.f, r = k.P(0.6f) ? 0.014f : 0.024f;
      Mt cb = k.P(0.75f) ? bk : pln({0.44f, 0.17f, 0.05f}, 0.6f);
      for (int j = 0, m = 9 + k.I(9); j < m; j++) {
        V3 h = p + s * (dr * (j + 1) * 1.05f) + b * (0.12f + k.R(0, 0.34f)) + Y * 0.018f;
        k.beam(g, h, r, cb, 3);
        if (j % 5 == 2) {
          V3 e = h + b * 0.22f + s * 0.2f;
          k.beam(h, e, r, cb, 3);
          k.beam(e, h + s * 0.35f, r, cb, 3);
          h = h + s * 0.35f;
        }
        g = h;
      }
    } // a long cable along the rail
    else if (w == 13) {
      V3 t = z.at(0, -0.2f, 1.32f);
      for (float v : {0.4f, 2.5f, 4.6f})
        k.beam(t, z.at(0.42f * cosf(v), -0.2f + 0.42f * sinf(v), 0), 0.013f, bk, 4);
      k.box(z, -0.075f, 0.075f, -0.28f, -0.14f, 1.33f, 1.45f, bk, 63);
      k.tube(z.at(0, -0.28f, 1.39f), z.at(0, -0.62f, 1.38f), 0.05f, 0.068f, 10,
             k.P(0.6f) ? pln({0.56f, 0.55f, 0.52f}, 0.45f) : bk, true);
      k.box(z, 0.45f, 0.85f, -0.1f, 0.18f, 0, 0.26f, pln({0.07f, 0.07f, 0.075f}, 0.8f), 31);
    } // camera on a tripod, bag beside it
    else if (w == 14) {
      static const C4 FL[] = {
          {0.66f, 0.54f, 0.06f}, {0.12f, 0.36f, 0.16f}, {0.62f, 0.62f, 0.60f}, {0.58f, 0.10f, 0.07f}};
      C4 fc = FL[k.I(4)];
      V3 g = q.at(a, -0.12f, 0), t = g + face * 0.20f + s * k.R(-0.25f, 0.25f) + Y * 1.75f;
      k.beam(g, t, 0.012f, srf(WOOD, {0.45f, 0.40f, 0.30f}), 4);
      std::vector<V3> v;
      for (int j = 0; j < 4; j++)
        for (int i = 0; i < 6; i++) {
          float u = i / 5.f, d = j / 3.f;
          v.push_back(mix(t, g, 0.02f + 0.36f * d * (1 - 0.15f * u)) + s * (0.40f * u * (0.5f + 0.5f * d)) -
                      Y * (0.45f * u) + face * (0.05f * sinf(u * 9 + d * 3)));
        }
      k.grid(v, 6, 4, {FAB, 0, 0, 0, fc});
    } // a flag leaning on the rail
    else {
      V3 g = z.c, h = g + s * k.R(1.8f, 3.2f) + b * k.R(-0.4f, 0.4f);
      Mt tp{FAB, 0, 5, 0, {0.52f, 0.10f, 0.08f}};
      for (V3 v : {g, h}) k.beam(v, v + Y * 1.0f + s * k.R(-0.06f, 0.06f), 0.012f, mt, 4);
      V3 pv = g + Y * 0.92f;
      for (int j = 1; j <= 5; j++) {
        float u = j / 5.f;
        V3 nx = mix(g, h, u) + Y * (0.92f - 0.55f * u * (1 - u));
        k.quad(pv - Y * 0.035f, nx - Y * 0.035f, nx + Y * 0.035f, pv + Y * 0.035f, tp, {u - 0.2f, 0, u, 1});
        pv = nx;
      }
      a += 1.5f;
    }
  } // red and white tape
}
} // namespace
void buildPeople(World &w) {
  Kit k(w, 77);
  k.first = (uint32_t)w.strc.i.size();
  V3 last(1e9f, 0, 0);
  FILE *st = getenv("PITWALL_STATS") ? fopen(getenv("PITWALL_STATS"), "a") : nullptr;
  for (auto &f : w.folk) {
    if (len(f.p - last) > 14) {
      k.part(330);
      clutter(k, f.p, f.face, f.overall ? 3 + k.I(3) : 1 + k.I(2));
      if (st)
        fprintf(st, "at %.0f,%.0f facing %.2f,%.2f %s\n", f.p.x, f.p.z, f.face.x, f.face.z,
                f.overall ? "marshals" : "photographer");
    }
    last = f.p;
    person(k, f.p, f.face, {f.r, f.g, f.b}, f.who + (f.overall ? 116 : 100), 1.5f);
  }
  k.end();
  if (st) fclose(st);
}
bool onLane(const World &w, V3 p) {
  for (auto &c : w.lane) {
    float x = c.x - p.x, z = c.z - p.z;
    if (x * x + z * z < 3.6f * 3.6f) return true;
  }
  return false;
}
namespace {
bool hit(const Foot &a, const Foot &b, float pad) {
  V3 d = b.c - a.c;
  V3 ar = V3(-a.f.z, 0, a.f.x), br = V3(-b.f.z, 0, b.f.x);
  for (V3 n : {a.f, ar, b.f, br}) {
    float ra = a.hx * fabsf(dot(a.f, n)) + a.hz * fabsf(dot(ar, n)),
          rb = b.hx * fabsf(dot(b.f, n)) + b.hz * fabsf(dot(br, n));
    if (fabsf(dot(d, n)) > ra + rb + pad) return false;
  }
  return true;
}
} // namespace
bool onStructure(const World &w, V3 p, float pad) {
  for (auto &f : w.feet) {
    V3 d = p - f.c;
    if (fabsf(dot(d, f.f)) < f.hx + pad && fabsf(dot(d, V3(-f.f.z, 0, f.f.x))) < f.hz + pad) return true;
  }
  return false;
}

void buildStructures(const Track &t, World &w, std::vector<V3> &masts) {
  int n = (int)t.c.size();
  Kit k(w, t.seed ^ 0x51ed27u);
  const bool street = townLook && t.type == "street";
  auto I = [&](int i) { return ((i % n) + n) % n; };
  auto fw = [&](int i) {
    float h = t.head[I(i)];
    return V3(cosf(h), 0, -sinf(h));
  };
  auto lf = [&](int i) {
    float h = t.head[I(i)];
    return V3(-sinf(h), 0, -cosf(h));
  };
  auto P = [&](int i, float lat) {
    V2 c = t.c[I(i)];
    return V3(c.x, 0, -c.y) + lf(i) * lat;
  };
  auto trackD = [&](V3 p) {
    float b = 1e18f;
    for (int i = 0; i < n; i++) {
      float dx = t.c[i].x - p.x, dz = -t.c[i].y - p.z;
      b = std::min(b, dx * dx + dz * dz);
    }
    return sqrtf(b);
  };
  auto pitD = [&](V3 p) {
    float b = 1e18f;
    for (auto &q : t.pit) {
      float dx = q.x - p.x, dz = -q.y - p.z;
      b = std::min(b, dx * dx + dz * dz);
    }
    return sqrtf(b);
  };
  // room for something here? clear of the circuit, the pit lane and everything already built
  auto room = [&](const Fr &q, float a0, float a1, float d0, float d1, float clear, float pit, float pad) {
    Foot f{q.at((a0 + a1) / 2, (d0 + d1) / 2, 0), q.f, (a1 - a0) / 2, (d1 - d0) / 2};
    for (auto &e : w.feet)
      if (hit(f, e, pad)) return false;
    int na = std::max(1, (int)((a1 - a0) / 9)), nd = std::max(1, (int)((d1 - d0) / 9));
    for (int i = 0; i <= na; i++)
      for (int j = 0; j <= nd; j++) {
        V3 p = q.at(mix(a0, a1, (float)i / na), mix(d0, d1, (float)j / nd), 0);
        if (trackD(p) < clear || pitD(p) < pit) return false;
      }
    return true;
  };
  float sg = t.laneOff < 0 ? -1.f : 1.f;
  pitBuilding(k, t, sg);
  k.tally("pit");
  int ps = sg < 0 ? 1 : -1;
  auto front = [&](int i, int sd, float d) {
    Fr q{P(i, sd * d), fw(i), lf(i) * (float)sd};
    q.c.y = std::max(0.f, w.height(q.c.x, q.c.z));
    return q;
  };
  auto sink = [&](Fr &q, float W, float D) {
    float y = 1e9f;
    for (float a : {-W / 2, W / 2})
      for (float d : {0.f, D}) {
        V3 p = q.at(a, d, 0);
        y = std::min(y, w.height(p.x, p.z));
      }
    q.c.y = std::max(0.f, y);
  }; // stands on the land, on its lowest corner
  {
    Fr q{P(0, 0) + fw(0) * 1.5f, lf(0), fw(0)};
    gantry(k, q);
  }
  // main stands opposite the pits, then the slow corners
  static const C4 SEATS[] = {{0.10f, 0.22f, 0.52f}, {0.62f, 0.10f, 0.11f}, {0.72f, 0.73f, 0.74f},
                             {0.88f, 0.45f, 0.10f}, {0.12f, 0.42f, 0.36f}, {0.35f, 0.37f, 0.40f}};
  static const C4 CL[] = {
      {0.86f, 0.87f, 0.88f}, {0.34f, 0.36f, 0.40f}, {0.75f, 0.76f, 0.77f}, {0.20f, 0.27f, 0.40f}};
  int id = 0;
  float sp = (float)t.spacing;
  for (int j = street ? -3 : -1; j < (street ? 3 : 1); j++) {
    float L = 88;
    Fr q = front(j * 24 + 2, ps, 27.5f);
    bool big = street ? (j == -1 || j == 0 || j == 2) : j == 0;
    int rows = big ? 22 + (j & 1) * 3 : 14;
    if (!room(q, -1, L + 1, 0, rows * 0.86f + 4, 26, 20, 1.5f)) continue;
    if (big)
      standBig(k, q, L, rows, id, SEATS[id % 6], SEATS[(id + 2) % 6], CL[id % 4]);
    else
      standTube(k, q, L, rows, id, SEATS[id % 6], SEATS[(id + 3) % 6]);
    id++;
  }
  {
    std::vector<std::pair<float, int>> c;
    for (int i = 0; i < n; i += 4) c.push_back({-fabsf(t.curv[i]), i});
    std::sort(c.begin(), c.end());
    std::vector<int> got;
    int cs = (int)(100 / sp);
    for (auto &e : c) {
      if (got.size() >= (street ? 9u : 3u)) break;
      bool ok = true;
      for (int g : got)
        if (std::min(abs(g - e.second), n - abs(g - e.second)) < cs) ok = false;
      if (!ok) continue;
      got.push_back(e.second);
      int sd = t.curv[e.second] > 0 ? -1 : 1;
      bool big = street && got.size() % 4 == 2;
      float L = big ? 40 : 27;
      int rows = big ? 18 : 11 + (int)got.size() % 4;
      for (int b = street ? -3 : 0; b <= (street ? 3 : 1); b++) {
        Fr q = front(e.second + (int)roundf(b * (L + 3.5f) / sp / 1.2f), sd, 27.5f);
        if (!room(q, -L / 2 - 1.5f, L / 2 + 1.5f, 0, rows * 0.86f + 3, 26.3f, 20, 0.6f)) continue;
        if (k.P(0.12f)) continue;
        Fr s = q.sub(-L / 2, 0);
        if (!street && got.size() != 1) {
          if (b) continue;
          float LB = 46 + 9.f * (got.size() % 3);
          int nr = 7 + (int)got.size() % 3;
          float D = 2 + nr * 2.27f + 2.4f;
          Fr z = q;
          bool fit = false;
          for (int tr = 0; tr < 5 && !(fit = room(z, -LB / 2 - 5, LB / 2 + 5, 0, D, 26.3f, 20, 0.6f)); tr++)
            LB *= 0.8f;
          if (fit) {
            bank(k, q.sub(-LB / 2, 0), LB, nr, id);
            id++;
          }
          continue;
        }
        if (big)
          standBig(k, s, L, rows, id, SEATS[(int)got.size() % 6], SEATS[((int)got.size() + 2) % 6],
                   CL[(int)got.size() % 4]);
        else
          standTube(k, s, L, rows, id, SEATS[(int)got.size() % 6], SEATS[((int)got.size() + 3) % 6]);
        id++;
      }
    }
  }
  k.tally("stands");
  // footbridges on straights, screens facing the stands, camera platforms, service corners
  auto clearM = [&](V3 p, float r) {
    for (auto &m : masts) {
      V3 d = m - p;
      d.y = 0;
      if (dot(d, d) < r * r) return false;
    }
    return true;
  };
  int nbz = 0;
  for (int i = 40; i < n - 90 && nbz < (street ? 2 : 1); i++) {
    float mx = 0;
    for (int e = -8; e <= 8; e++) mx = std::max(mx, fabsf(t.curv[I(i + e)]));
    if (mx > 0.0012f || (nbz && i < n * 0.55f)) continue;
    Fr q{P(i, 0), lf(i), fw(i)};
    bool ok = true;
    for (float e : {-1.f, 1.f}) {
      Fr z = q.sub(e * 29, 0);
      if (!room(z, -3, 3, -5, 5, 25.8f, 14, 0.5f) || !clearM(z.c, 7.5f)) ok = false;
    }
    if (!ok) continue;
    bridge(k, q, 3 + nbz * 5);
    for (float e : {-1.f, 1.f}) {
      k.foot(q.sub(e * 29, 0), -3, 3, -5, 5);
      masts.push_back(q.at(e * 22, 0, 0));
    }
    nbz++;
    i += 60;
  }
  int ns = 0;
  for (int i = 12; i < n && ns < (street ? 8 : 2); i += 9) {
    int sd = k.P(0.5f) ? 1 : -1;
    Fr q = front(i, sd, 31);
    q = q.turn(k.R(-0.35f, 0.35f));
    if (!room(q, -5.5f, 5.5f, -2.5f, 4, 27.5f, 16, 1) || !clearM(q.c, 6)) continue;
    k.part();
    screen(k, q, ns & 1);
    ns++;
    i += (int)(300 / sp);
  }
  if (!street) {
    int nt = 0;
    static const C4 TC_[] = {{0.62f, 0.45f, 0.08f},
                             {0.16f, 0.30f, 0.17f},
                             {0.52f, 0.13f, 0.09f},
                             {0.62f, 0.45f, 0.08f},
                             {0.20f, 0.30f, 0.40f}};
    for (int i = 22; i < n && nt < 5; i += 5) {
      if (fabsf(t.curv[i]) < 0.006f) continue;
      int sd = (t.curv[i] > 0 ? -1 : 1) * (nt % 3 == 2 ? -1 : 1);
      Fr q = front(i, sd, 27.8f).turn((nt & 1 ? 3.1416f : 0) + k.R(-0.35f, 0.35f));
      if (!room(q, -2.8f, 4, -1.6f, 1.6f, 25.6f, 13, 0.6f) || !clearM(q.c, 4)) continue;
      k.part(420);
      telehandler(k, q, TC_[nt], k.R(-0.35f, 0.9f));
      k.note("telehandler", q.c, q.o);
      V3 p = q.at(k.R(1.2f, 2.4f), sd * -1.9f, 0);
      if (nt != 3)
        w.folk.push_back(
            {p, norm(-q.o * (float)sd + q.f * k.R(-0.6f, 0.6f)), 0.90f, 0.40f, 0.08f, nt & 1 ? 5 : 7, true});
      nt++;
      i += (int)(230 / sp);
    }
  } // recovery tractors behind the corners
  int nc = 0;
  for (int i = 16; i < n && nc < (street ? 26 : 14); i += (int)(118 / sp) + k.I(9)) {
    int sd = k.P(0.5f) ? 1 : -1;
    Fr q = front(i, sd, 25.6f);
    if (!room(q, -1.4f, 1.4f, -1.4f, 1.4f, 23.9f, 9, 0.6f) || !clearM(q.c, 3)) continue;
    k.part(500);
    cameraStand(k, q, k.P(0.5f) ? 4.1f : 6.2f);
    nc++;
  }
  int nv = 0;
  for (int i = 5; i < n && nv < (street ? 46 : 8); i += (street ? 6 : 30) + k.I(12)) {
    int sd = k.P(0.5f) ? 1 : -1;
    Fr q = front(i, sd, k.R(28.5f, 33));
    int what = k.I(5);
    float a = what == 0 ? 13.f : what == 1 ? 7.f : what == 2 ? 11.f : 16.f, d = what == 3 ? 9.f : 6;
    if (!room(q, -1, a + 1, -0.5f, d, 27.2f, 15, 1.2f) || !clearM(q.at(a / 2, 0, 0), a / 2 + 1)) continue;
    k.part(500);
    k.foot(q, -0.5f, a, 0, d);
    if (what == 0)
      toilets(k, q, 10);
    else if (what == 1) {
      static const C4 CC[] = {
          {0.55f, 0.20f, 0.16f}, {0.18f, 0.32f, 0.50f}, {0.75f, 0.76f, 0.76f}, {0.30f, 0.42f, 0.32f}};
      container(k, q, CC[k.I(4)], k.P(0.5f));
    } else if (what == 2) {
      for (int e = 0; e < 2; e++)
        pagoda(k, q.sub(2.7f + e * 5.3f, 0), 5,
               k.P(0.7f) ? C4{0.85f, 0.85f, 0.84f} : C4{0.86f, 0.30f, 0.16f});
    } else
      tent(k, q.sub(a / 2, 0), 9, what == 3 ? 8.f : 5.f, 2.8f, {0.76f, 0.76f, 0.75f}, 4);
    k.part(300);
    for (int e = 0, m = k.I(5); e < m; e++)
      person(k, q.at(k.R(0, a), -k.R(0.4f, 1.3f), 0), norm(-q.o + q.f * k.R(-1.2f, 1.2f)), shirt(k), k.I(12));
    nv++;
  }
  k.tally("service");
  // the town: rows of houses along the streets the race runs on, taller blocks behind, towers far off
  if (street) {
    float ph = k.R(0, 50);
    for (int sd = -1; sd <= 1; sd += 2) {
      float s = 0;
      int guard = 0;
      while (s < t.length && guard++ < 900) {
        int i = (int)(s / sp);
        float dist = sinf(s * 0.0042f + ph + sd * 1.9f) + 0.5f * sinf(s * 0.0113f + ph * 2.3f + sd);
        if (dist < -0.75f) {
          s += 14;
          continue;
        }
        int kind = dist > 0.35f ? 0 : dist > -0.3f ? 1 : 2;
        float W = kind == 0 ? k.R(13, 24) : k.R(20, 34), D = k.R(12, 17);
        int fl = kind == 0 ? 3 + k.I(4) : kind == 1 ? 4 + k.I(6) : 5 + k.I(7);
        int im = I((int)((s + W / 2) / sp));
        float c = 0;
        for (int e = -3; e <= 3; e++) c += t.curv[I(im + e)] / 7;
        float setb = k.R(34, 36.5f);
        bool put = false;
        for (int tr = 0; tr < 4 && !put; tr++) {
          Fr q = front(im, sd, setb + tr * 9.f);
          if (room(q, -W / 2, W / 2, -1, D, 32.5f + tr * 5, 26, -0.35f)) {
            house(k, q, W, D, fl, kind, tr == 0 ? 2 : tr < 3);
            k.ground(q, -W / 2 - 2, W / 2 + 2, -8, 0.5f, -0.02f, {0.72f, 0.70f, 0.68f});
            put = true;
          }
        }
        float r = 1 - sd * c * -1.f * 34;
        s += put ? std::max(6.f, W / std::max(0.35f, 1 + (sd > 0 ? -1.f : 1.f) * c * 36)) +
                       (k.P(0.13f) ? 9.f : 0.1f)
                 : 7;
        (void)r;
      }
    }
    k.tally("front row");
    int nt = 15;
    float cx = k.R(0, 6.28f);
    for (int e = 0; e < 900 && nt > 0; e++) {
      float a = cx + k.R(-0.75f, 0.75f) + (k.P(0.25f) ? 2.6f : 0), r = w.radius + k.R(60, 520);
      V3 p = w.centre + V3(cosf(a) * r, 0, sinf(a) * r);
      if (trackD(p) < 230) continue;
      Fr q{p, fw(0), lf(0)};
      q = q.turn(k.R(-0.6f, 0.6f));
      float W = k.R(20, 34), D = k.R(18, 28);
      if (!room(q, -W / 2 - 2, W / 2 + 2, -2, D + 2, 200, 200, 14)) continue;
      static const int TL[] = {0, 5, 6, 7, 8, 9, 1, 9, 5};
      tower(k, q, W, D, 11 + k.I(20), TL[k.I(9)]);
      nt--;
    }
    k.tally("towers");
    // the rest of the town on a street grid: every cell is a block with its streets, painted by the shader,
    // houses round its edge
    V3 town = w.centre + V3(cosf(cx), 0, sinf(cx)) * (w.radius + 200);
    Fr g{w.centre, fw(0), lf(0)};
    const float BX = 78, BZ = 60, ST = 13;
    int gx = (int)(1260 / BX), gz = (int)(1260 / BZ);
    for (int cj = -gz; cj <= gz; cj++) {
      for (int ci = -gx; ci <= gx; ci++) {
        Fr c = g.sub(ci * BX, cj * BZ);
        float rr2 = len(c.c - w.centre);
        if (rr2 > 1080) continue;
        float d = trackD(c.c);
        if (ci % 6 == 0) k.part();
        bool nearT = d < 70;
        int type = nearT ? 2 : k.P(0.13f) ? 1 : k.P(0.09f) ? 3 : 0;
        {
          Mt m = srf(CITY, {0.5f, 0.5f, 0.5f, k.R(0, 1)});
          m.b = type;
          k.quad(c.at(-BX / 2, -BZ / 2, -0.035f), c.at(BX / 2, -BZ / 2, -0.035f),
                 c.at(BX / 2, BZ / 2, -0.035f), c.at(-BX / 2, BZ / 2, -0.035f), m,
                 {-BX / 2, -BZ / 2, BX / 2, BZ / 2});
        }
        if (type == 1 || type == 3) continue;
        float hot = sat(1.25f - len(c.c - town) / 520);
        float hx = (BX - ST) / 2 - 1.5f, hz = (BZ - ST) / 2 - 1.5f;
        int lod = d < 170 ? 0 : d < 360 ? 1 : 2;
        if (type == 0 && hot > 0.35f && k.P(0.5f)) {
          float W = k.R(26, 40), D = k.R(18, 26);
          Fr q = c.sub(k.R(-8, 8), -D / 2);
          if (room(q, -W / 2, W / 2, 0, D, 56, 80, 1)) block(k, q, W, D, 8 + k.I(6 + (int)(hot * 9)), lod);
          continue;
        }
        for (int side = 0; side < 2; side++) {
          Fr r = side ? Fr{c.at(0, hz, 0), -c.f, -c.o} : Fr{c.at(0, -hz, 0), c.f, c.o};
          float a = -hx;
          while (a < hx - 9) {
            float W = lod == 2 ? k.R(44, 70) : k.R(14, 28);
            W = std::min(W, hx - a);
            if (hx - a - W < 9) W = hx - a;
            float D = k.R(11, 15);
            Fr q = r.sub(a + W / 2, 0);
            a += W;
            if (k.P(lod == 2 ? 0.18f : 0.10f)) continue;
            if (!room(q, -W / 2, W / 2, 0, D, 56, 78, -0.3f)) continue;
            block(k, q, W, D, 3 + k.I(4) + (int)(hot * k.R(0, 6)), lod);
          }
        }
      }
    }
  } else {
    int nh = 4;
    for (int e = 0; e < 1500 && nh > 0; e++) {
      int i = k.I(n), sd = k.P(0.5f) ? 1 : -1;
      Fr q = front(i, sd, k.R(130, 300)).turn(k.R(-0.7f, 0.7f));
      if (k.P(0.6f)) {
        float W = k.R(16, 30), D = k.R(18, 38);
        if (!room(q, -W / 2, W / 2, 0, D, 46, 60, 10)) continue;
        static const C4 SC[] = {
            {0.36f, 0.42f, 0.34f}, {0.62f, 0.63f, 0.62f}, {0.50f, 0.24f, 0.20f}, {0.72f, 0.70f, 0.64f}};
        sink(q, W, D);
        shed(k, q, W, D, k.R(4.8f, 7.5f), SC[k.I(4)], k.P(0.4f));
      } else {
        float W = k.R(9, 15), D = k.R(7, 9.5f);
        if (!room(q, -W / 2, W / 2, 0, D, 44, 60, 6)) continue;
        sink(q, W, D);
        cottage(k, q, W, D, 1 + k.I(2));
      }
      nh--;
    }
    if (townLook) {
      float a = k.R(0, 6.28f);
      V3 vc = w.centre + V3(cosf(a), 0, sinf(a)) * (w.radius + 170);
      {
        Fr q{vc, V3(cosf(a + 1), 0, sinf(a + 1)), V3(-sinf(a + 1), 0, cosf(a + 1))};
        sink(q, 8, 22);
        church(k, q);
      }
      int nv2 = 38;
      for (int e = 0; e < 900 && nv2 > 0; e++) {
        float r = 22 + 125 * sqrtf(k.R(0, 1)), b = k.R(0, 6.28f);
        Fr q{vc + V3(cosf(b) * r, 0, sinf(b) * r), V3(cosf(a), 0, sinf(a)), V3(-sinf(a), 0, cosf(a))};
        q = q.turn(k.R(-0.25f, 0.25f) + (k.P(0.5f) ? 1.57f : 0));
        float W = k.R(9, 15), D = k.R(7.5f, 10);
        if (!room(q, -W / 2, W / 2, 0, D, 60, 60, 3)) continue;
        sink(q, W, D);
        cottage(k, q, W, D, 2 + (k.P(0.25f) ? 1 : 0));
        nv2--;
      }
    }
    int ct = 5;
    for (int e = 0; e < 500 && ct > 0; e++) {
      int i = k.I(n), sd = k.P(0.5f) ? 1 : -1;
      Fr q = front(i, sd, k.R(40, 85)).turn(k.R(-1.5f, 1.5f));
      if (!room(q, -3, 3, 0, 6, 38, 40, 2)) continue;
      k.part(500);
      if (k.P(0.5f))
        pagoda(k, q, 4.5f, {0.84f, 0.84f, 0.83f});
      else
        tent(k, q, 5, 6, 2.2f, k.P(0.6f) ? C4{0.84f, 0.84f, 0.83f} : C4{0.30f, 0.45f, 0.36f}, 4);
      k.foot(q, -3, 3, 0, 6);
      ct--;
    }
    farmland(k, t, trackD, pitD);
    k.tally("fields");
    // car parks behind the main stands and the paddock, laid over the land
    V3 pk[2] = {front(0, ps, 205).c, front(0, -ps, 215).c};
    Fr g{w.centre, fw(0), lf(0)};
    const float BX = 78, BZ = 60;
    int rn = (int)((w.radius + 285) / BZ);
    for (int cj = -rn; cj <= rn; cj++)
      for (int ci = -rn; ci <= rn; ci++) {
        Fr c = g.sub(ci * BX, cj * BZ);
        bool park = false;
        for (auto &z : pk)
          if (fabsf(dot(c.c - z, g.f)) < 200 && fabsf(dot(c.c - z, g.o)) < 62) park = true;
        if (!townLook || !park || trackD(c.c) < 76 || pitD(c.c) < 92) continue;
        k.part();
        Mt m = srf(CITY, {0.5f, 0.5f, 0.5f, k.R(0, 1)});
        m.b = 3;
        auto G = [&](float x, float z) {
          V3 p = c.at(x, z, 0);
          p.y = std::max(0.f, w.height(p.x, p.z)) + 0.10f;
          return p;
        };
        for (int i = 0; i < 5; i++)
          for (int j = 0; j < 4; j++) {
            float u0 = -BX / 2 + i * BX / 5, u1 = u0 + BX / 5, v0 = -BZ / 2 + j * BZ / 4, v1 = v0 + BZ / 4;
            k.quad(G(u0, v0), G(u1, v0), G(u1, v1), G(u0, v1), m, {u0, v0, u1, v1});
          }
        k.foot(c, -BX / 2, BX / 2, -BZ / 2, BZ / 2);
      }
    // lines of trees behind the stands and along the fields
    int nl = 0;
    for (int e = 0; e < 2400 && nl > 0; e++) {
      int i = k.I(n), sd = k.P(0.5f) ? 1 : -1;
      Fr q = front(i, sd, k.R(85, 230)).turn(k.R(-0.5f, 0.5f));
      float L = k.R(60, 160);
      if (!room(q, -L / 2, L / 2, -4, 4, 78, 100, 2)) continue;
      k.part();
      treeRow(
          k,
          [&](float u) {
            V3 p = q.at((u - 0.5f) * L, 7 * sinf(u * 4 + i), 0);
            p.y = w.height(p.x, p.z);
            return p;
          },
          L, k.R(0.6f, 0.95f));
      nl--;
    }
  }
  k.tally(street ? "town" : "country");
  // hills all round, with trees along the ridges and in belts on the slopes
  {
    k.part();
    int A = 150, Rn = 11;
    float r0 = street ? std::max(w.radius + 300, 1090.f) : 1430.f, r1 = street ? 2050.f : 2600.f;
    float f1 = k.R(0, 6.28f), f2 = k.R(0, 6.28f), f3 = k.R(0, 6.28f);
    auto H = [&](float a, float u) {
      float s = 0.45f + 0.30f * sinf(a * 2 + f1) + 0.22f * sinf(a * 5 + f2 + u) +
                0.12f * sinf(a * 11 + f3 + u * 2) + 0.07f * sinf(a * 23 + f1 + u * 5);
      return std::max(0.f, s) * (street ? 150.f : 130.f) * powf(u, 1.35f) *
                 (1 - 0.25f * smooth((u - 0.8f) * 5)) +
             5 * sinf(a * 31 + u * 9) * u + (street ? 0.f : 46 * smooth(u * 2.6f));
    };
    uint32_t b = (uint32_t)k.m.v.size();
    Mt m = srf(LAND, {0.5f, 0.5f, 0.5f});
    m.b = street;
    auto Pa = [&](float a, float u) {
      float r = mix(r0, r1, u);
      return w.centre + V3(cosf(a) * r, u > 0.01f ? H(a, u) + 0.6f : street ? -0.3f : -9.f, sinf(a) * r);
    };
    auto Pt = [&](int i, int j) { return Pa(6.28319f * i / A, (float)j / Rn); };
    for (int i = 0; i <= A; i++)
      for (int j = 0; j <= Rn; j++) {
        V3 p = Pt(i % A, j), nn = norm(cross(Pt(i % A, std::min(j + 1, Rn)) - Pt(i % A, std::max(j - 1, 0)),
                                             Pt((i + 1) % A, j) - Pt((i + A - 1) % A, j)));
        if (nn.y < 0) nn = -nn;
        k.vt(p, nn, (float)i, (float)j, m);
      }
    for (int i = 0; i < A; i++)
      for (int j = 0; j < Rn; j++) {
        uint32_t q = b + i * (Rn + 1) + j;
        for (uint32_t e : {q, q + 1, q + Rn + 2, q, q + Rn + 2, q + Rn + 1}) k.m.i.push_back(e);
      }
    auto belt = [&](float a, float u0, float L, float s, float dr) {
      float r = mix(r0, r1, u0), da = L / r;
      k.part();
      treeRow(
          k,
          [&](float t) {
            V3 p = Pa(a + (t - 0.5f) * da, clampf(u0 + dr * (t - 0.5f), 0.02f, 0.99f));
            p.y -= 1.2f;
            return p;
          },
          L, s);
    };
    for (float a = 0; a < 6.28f;) {
      float best = -1, bu = 0.8f;
      for (float u = 0.45f; u < 1; u += 0.05f)
        if (H(a, u) > best) {
          best = H(a, u);
          bu = u;
        }
      float L = k.R(90, 164);
      if (k.P(0.82f)) {
        belt(a, bu, L, k.R(0.7f, 1.05f), k.R(-0.03f, 0.03f));
        if (k.P(0.4f)) belt(a + 0.02f, bu - 0.07f, L * 0.7f, k.R(0.6f, 0.9f), k.R(-0.05f, 0.05f));
      }
      a += L * 0.93f / mix(r0, r1, bu);
    }
    for (int e = 0; e < (street ? 30 : 75); e++) {
      float a = k.R(0, 6.28f), u = 0.12f + 0.72f * k.R(0, 1), dr = k.R(-0.12f, 0.12f), L = k.R(90, 164);
      for (int j = 0, m = 2 + k.I(3); j < m; j++)
        belt(a + k.R(-0.022f, 0.022f), u + j * 0.022f, L * k.R(0.5f, 1), k.R(0.5f, 0.95f),
             dr + k.R(-0.03f, 0.03f));
    }
    if (street)
      for (float a = 0; a < 6.28f;) {
        float L = k.R(70, 164);
        if (k.P(0.78f)) belt(a, 0.025f, L, k.R(0.55f, 0.9f), 0.01f);
        a += L / r0;
      }
  }
  k.end();
  if (FILE *f = getenv("PITWALL_STATS") ? fopen(getenv("PITWALL_STATS"), "w") : nullptr) {
    size_t by[32] = {};
    for (size_t e = 0; e < k.m.i.size(); e += 3) by[k.m.v[k.m.i[e]].m[0]]++;
    fprintf(f, "total %zu parts %zu crowd strips %zu\n", k.m.i.size() / 3, w.parts.size(),
            w.solid.i.size() / 6);
    for (int e = 0; e < 32; e++)
      if (by[e]) fprintf(f, "material %d: %zu\n", e, by[e]);
    for (auto &s : k.log) fprintf(f, "%s: %zu\n", s.first.c_str(), s.second);
    fclose(f);
  }
}
