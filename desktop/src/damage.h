// Crash damage: where every car was hit, and the broken models that take the place of the whole parts.
// Included once by main.cpp, right before updateCars.
#pragma once
enum { DZ_FL, DZ_FR, DZ_SL, DZ_SR, DZ_RL, DZ_RR };
// numbers of the pieces in car_dmg.pwm, same order as PIECES in tools/car_damage/dmg.py. The ones that end in
// 0 are the whole parts
enum {
  DP_CORE,
  DP_NOSE,
  DP_FWL = 4,
  DP_FWR = 7,
  DP_FSL = 10,
  DP_FSR = 12,
  DP_FFL = 14,
  DP_FFR = 16,
  DP_SL = 18,
  DP_SR = 21,
  DP_RE = 24,
  DP_RSL = 30,
  DP_RSR = 32,
  DP_STL = 34,
  DP_STR = 35,
  DP_HUBL = 36,
  DP_HUBR = 37,
  DP_N = 38
};
struct DmgCar {
  float z[6] = {}, seen = -1, v = 0, x = 0, y = 0, h = 0, due = 0, dz[6] = {};
  double dueT = 0;
  bool any = false, use[DP_N] = {}, bent[4] = {}, noFlap = false;
};
struct DmgSub {
  UINT ib = 0, n = 0, vb = 0, nv = 0;
  int own = 0, att = 0;
  const char *pv = nullptr, *pi = nullptr;
  ID3D11Buffer *bv = nullptr, *bi = nullptr;
  ULONGLONG used = 0;
};
static DmgSub dsub[3][DP_N];
static ID3D11InputLayout *dmgIl = nullptr;
static ID3D11VertexShader *dmgVS = nullptr;
static ID3D11PixelShader *dmgPS = nullptr;
static A34 dmgX[4];
static bool dmgOk = false;
static std::map<int, DmgCar> dmgC;
static double dmgT = -1;
static float hurtZ[6] = {};
static bool hurtOn = false, hurtAll = false;
static const float DMG_GAIN =
    4; // one hit of 17 m/s breaks a corner completely; the server counts it as 0.21 to 0.25
// --hurt front:0.9 or rear:0.5,left:0.8 for the car in view; also frontl frontr rearl rearr; with "all," in
// front for every car
static void hurtArg(const std::wstring &a) {
  hurtOn = true;
  for (size_t p = 0; p < a.size();) {
    size_t e = a.find(L',', p);
    if (e == std::wstring::npos) e = a.size();
    std::wstring q = a.substr(p, e - p), n = q.substr(0, q.find(L':'));
    float v = q.find(L':') == std::wstring::npos ? 1 : (float)_wtof(q.c_str() + q.find(L':') + 1);
    static const struct {
      const wchar_t *n;
      int a, b;
    } K[] = {{L"front", 0, 1},  {L"rear", 4, 5},   {L"left", 2, 2},  {L"right", 3, 3},
             {L"frontl", 0, 0}, {L"frontr", 1, 1}, {L"rearl", 4, 4}, {L"rearr", 5, 5}};
    if (n == L"all") hurtAll = true;
    for (auto &k : K)
      if (n == k.n) hurtZ[k.a] = hurtZ[k.b] = v;
    if (n == L"rear") hurtZ[4] *= 0.98f;
    p = e + 1;
  }
}
// which models show the state of the six zones
static void dmgPick(DmgCar &d) {
  const float *z = d.z;
  memset(d.use, 0, sizeof d.use);
  memset(d.bent, 0, sizeof d.bent);
  d.noFlap = false;
  d.any = false;
  for (int i = 0; i < 6; i++) d.any |= z[i] > 0.09f;
  if (!d.any) return;
  auto lv = [](float x) { return x < 0.09f ? 0 : x < 0.28f ? 1 : x < 0.62f ? 2 : 3; };
  int fl = lv(z[0]), fr = lv(z[1]),
      sl = z[2] < 0.09f   ? 0
           : z[2] < 0.42f ? 1
                          : 2,
      sr = z[3] < 0.09f   ? 0
           : z[3] < 0.42f ? 1
                          : 2,
      r = lv(std::max(z[4], z[5]));
  bool rl = z[4] > z[5], head = std::max(fl, fr) == 3;
  bool bl = head || z[2] > 0.72f, br = head || z[3] > 0.72f;
  d.use[DP_CORE] = true;
  d.use[DP_NOSE + (head ? 2 : std::max(fl, fr) == 2 ? 1 : 0)] = true;
  if (!head) d.use[DP_FWL + fl] = d.use[DP_FWR + fr] = true;
  d.use[DP_FSL + bl] = d.use[DP_FSR + br] = true;
  d.use[DP_FFL + (head || sl == 2)] = d.use[DP_FFR + (head || sr == 2)] = true;
  d.use[DP_SL + sl] = d.use[DP_SR + sr] = true;
  if (head) d.use[DP_STL] = d.use[DP_STR] = true;
  d.bent[0] = bl;
  d.bent[1] = br;
  d.use[DP_RE + (r == 0 ? 0 : r == 3 ? 5 : r * 2 - (rl ? 1 : 0))] = true;
  bool wl = r == 3 && rl, wr = r == 3 && !rl;
  d.use[DP_RSL + wl] = d.use[DP_RSR + wr] = true;
  d.use[DP_HUBL] = d.use[DP_HUBR] = true;
  d.bent[2] = wl;
  d.bent[3] = wr;
  d.noFlap = r >= 2;
}
// one contact in the frame of a car: how much goes to its end and how much to its flank. lx forward, lz to
// the right, e = size, lon = share of the hit that changed the speed along the car
static void dmgHit(DmgCar &d, float lx, float lz, float e, float lon) {
  float u = clampf(lx / 2.8f, -1, 1), w = clampf(lz, -1, 1), E = smooth(sat((fabsf(u) - 0.55f) / 0.35f)),
        S = smooth(sat((fabsf(w) - 0.45f) / 0.45f));
  float a = E <= 0   ? 0
            : S <= 0 ? 1
                     : mix(0.25f, 1, lon) * E / (mix(0.25f, 1, lon) * E + mix(1, 0.12f, lon) * S),
        add[6] = {};
  int b = u > 0 ? 0 : 4;
  float r = sat(0.5f + w * 0.9f), k = e * a;
  add[b] = std::min(1.f, 2 * (1 - r)) * k;
  add[b + 1] = std::min(1.f, 2 * r) * k;
  add[w < 0 ? 2 : 3] += e * (1 - a);
  if (E > 0) add[b + (w > 0)] += 0.45f * e * (1 - a); // a wing corner breaks before the flank does
  for (int i = 0; i < 6; i++) {
    d.dz[i] += add[i];
    d.z[i] = std::min(1.f, d.z[i] + add[i]);
  }
  d.due += e;
}
// distance of a point to the outline of a car (0 inside) and its place in the frame of the car
static float dmgBox(float x, float y, float h, float px, float py, float &lx, float &lz) {
  float c = cosf(h), s = sinf(h), dx = px - x, dy = py - y;
  lx = dx * c + dy * s;
  lz = dx * s - dy * c;
  float a = std::max(0.f, fabsf(lx) - 2.8f), b = std::max(0.f, fabsf(lz) - 1.f);
  return sqrtf(a * a + b * b);
}
static void dmgStep(const Snapshot &A, const Snapshot &B) {
  struct M {
    const Car *a, *b;
  };
  std::vector<M> m;
  for (auto &b : B.cars)
    for (auto &a : A.cars)
      if (a.id == b.id && !b.ghost && hypotf(b.x - a.x, b.y - a.y) < 25) m.push_back({&a, &b});
  auto at = [](const M &q, float t, float &x, float &y, float &h) {
    x = mix(q.a->x, q.b->x, t);
    y = mix(q.a->y, q.b->y, t);
    h = q.a->h + angd(q.a->h, q.b->h) * t;
  };
  // The feed gives the place of a contact but not its moment within the tenth of a second between two states,
  // in which a car moves up to 8 m: look for the moment at which the point lies on two cars at once, or on a
  // corner of one car (a wall)
  for (auto &s : B.sparks) {
    std::vector<const M *> nr;
    for (auto &q : m)
      if (std::min(hypotf(q.a->x - s.x, q.a->y - s.y), hypotf(q.b->x - s.x, q.b->y - s.y)) < 13)
        nr.push_back(&q);
    float best = 0.55f, bt = 0;
    const M *p0 = nullptr, *p1 = nullptr;
    for (int k = -2; k <= 11; k++) {
      float t = k / 10.f;
      const M *c0 = nullptr, *c1 = nullptr;
      float d0 = 9, d1 = 9;
      for (auto *q : nr) {
        float x, y, h, lx, lz;
        at(*q, t, x, y, h);
        float d = dmgBox(x, y, h, s.x, s.y, lx, lz);
        if (d < d0) {
          d1 = d0;
          c1 = c0;
          d0 = d;
          c0 = q;
        } else if (d < d1) {
          d1 = d;
          c1 = q;
        }
      }
      if (c1 && d0 + d1 + 0.01f * fabsf(t - 0.5f) < best) {
        best = d0 + d1 + 0.01f * fabsf(t - 0.5f);
        bt = t;
        p0 = c0;
        p1 = c1;
      }
    }
    float dv = s.p * 20;
    auto hit = [&](const M *q, float lx, float lz, float per) {
      DmgCar &d = dmgC[q->b->id];
      float lon = sat((fabsf(q->b->v - q->a->v) - 1.5f) / std::max(dv, 3.f) * 1.4f);
      dmgHit(d, lx, lz, std::max(0.f, dv - 2) / per * DMG_GAIN, lon);
      d.dueT = B.t;
    };
    if (p1) {
      for (auto *q : {p0, p1}) {
        float x, y, h, lx, lz;
        at(*q, bt, x, y, h);
        dmgBox(x, y, h, s.x, s.y, lx, lz);
        hit(q, lx, lz, 70);
      }
      continue;
    }
    float bc = 0.9f, bx = 0, bz = 0;
    const M *bq = nullptr;
    for (auto *q : nr)
      for (int k = -2; k <= 11; k++) {
        float x, y, h, lx, lz;
        at(*q, k / 10.f, x, y, h);
        dmgBox(x, y, h, s.x, s.y, lx, lz);
        float ex = fabsf(lx) - 2.8f, ez = fabsf(lz) - 1,
              d = std::min(hypotf(ex, ez),
                           0.4f + (ex > 0 || ez > 0 ? hypotf(std::max(ex, 0.f), std::max(ez, 0.f))
                                                    : std::min(-ex, -ez))) +
                  (lx < 0 ? 0.12f : 0) + 0.01f * fabsf(k - 5.f);
        if (d < bc) {
          bc = d;
          bx = lx;
          bz = lz;
          bq = q;
        }
      }
    if (bq) hit(bq, bx, bz, 60);
  }
  for (auto &c : B.cars) {
    DmgCar &d = dmgC[c.id];
    if (d.seen < 0) {
      d.seen = c.dmg;
      if (c.dmg > 0.01f && d.due <= 0)
        d.z[c.id & 1] = std::max(d.z[c.id & 1], std::min(0.26f, 0.03f + c.dmg * 3));
    } // hurt before we came: nobody knows where, so a light front corner
    if (c.dmg < d.seen - 0.004f) {
      if (c.dmg <= 0.001f)
        d = DmgCar();
      else
        for (float &z : d.z) z *= c.dmg / d.seen;
      d.seen = c.dmg;
    } else if (c.dmg > d.seen + 0.0005f) {
      float up = (c.dmg - d.seen) * DMG_GAIN;
      if (d.due > 0) {
        float k = clampf(up / d.due, 0, 3) - 1;
        for (int i = 0; i < 6; i++) d.z[i] = clampf(d.z[i] + d.dz[i] * k, 0, 1), d.dz[i] = 0;
        d.due = 0;
      } else {
        int b = 0;
        for (int i = 1; i < 6; i++)
          if (d.z[i] > d.z[b]) b = i;
        if (d.z[b] <= 0) b = c.id & 1;
        d.z[b] = std::min(1.f, d.z[b] + up);
      }
      d.seen = c.dmg;
    } // the exact number comes once a second
    else if (d.due > 0 && B.t - d.dueT > 2.6) {
      for (int i = 0; i < 6; i++) d.z[i] = std::max(0.f, d.z[i] - d.dz[i]), d.dz[i] = 0;
      d.due = 0;
    }
    dmgPick(d);
  }
}
static void dmgFeed(const std::vector<Snapshot> &s, const Snapshot &B) {
  if (B.t < dmgT - 0.5 || (dmgT >= 0 && B.t > dmgT + 20)) {
    dmgC.clear();
    dmgT = -1;
  }
  if (B.t <= dmgT) return;
  for (size_t i = 0; i < s.size() && s[i].t <= B.t; i++)
    if (s[i].t > dmgT) dmgStep(s[i ? i - 1 : 0], s[i]);
  dmgT = B.t;
  for (auto it = dmgC.begin(); it != dmgC.end();) {
    bool f = false;
    for (auto &c : B.cars) f |= c.id == it->first;
    it = f ? std::next(it) : dmgC.erase(it);
  }
}
static DmgCar dmgTest;
static const DmgCar *dmgOf(int id) {
  if (!dmgOk) return nullptr;
  if (hurtOn && (hurtAll || focusId < 0 || id == focusId)) {
    memcpy(dmgTest.z, hurtZ, sizeof hurtZ);
    dmgPick(dmgTest);
    return dmgTest.any ? &dmgTest : nullptr;
  }
  auto f = dmgC.find(id);
  return f != dmgC.end() && f->second.any ? &f->second : nullptr;
}
// a bent wheel: a fixed turn and shift in the frame of the car, on top of rolling and steering
static A34 dmgInv(const A34 &r) {
  A34 o;
  for (int i = 0; i < 3; i++) {
    for (int k = 0; k < 3; k++) o.m[i][k] = r.m[k][i];
    o.m[i][3] = -(r.m[0][i] * r.m[0][3] + r.m[1][i] * r.m[1][3] + r.m[2][i] * r.m[2][3]);
  }
  return o;
}
static void dmgPose(const Vis &v, A34 *o) {
  const DmgCar *d = dmgOf(v.c.id);
  if (!d) return;
  A34 r = carRoot(v), q = dmgInv(r);
  for (int k = 0; k < 4; k++)
    if (d->bent[k]) {
      A34 x = amul(r, amul(dmgX[k], q));
      o[6 + k] = amul(x, o[6 + k]);
      if (k < 2) o[4 + k] = amul(x, o[4 + k]);
    }
}
static bool dmgHides(const Vis &v, int part) {
  const DmgCar *d = dmgOf(v.c.id);
  return d && (part == 0 || part == 3 || (part == 1 && d->noFlap) || (part == 4 && d->use[DP_STL]) ||
               (part == 5 && d->use[DP_STR]));
}
static bool dmgUses(const Vis &v, int piece) {
  const DmgCar *d = dmgOf(v.c.id);
  return d && d->use[piece];
}
static A34 dmgAt(const Vis &v, const A34 *o, int piece) {
  const DmgCar *d = dmgOf(v.c.id);
  if ((piece == DP_HUBL || piece == DP_HUBR) && d && d->bent[2 + piece - DP_HUBL])
    return amul(o[3], dmgX[2 + piece - DP_HUBL]);
  return o[piece == DP_STL ? 4 : piece == DP_STR ? 5 : piece >= DP_HUBL ? 3 : 0];
}
// which version of a piece a pass draws. l: what the whole car uses in this pass, set: 0 picture, 1 and 2
// wide shadows, 3 sharp shadow near by, k = distance x lens (22 m with the normal lens is 8). Torn edges have
// far more triangles than smooth skin, so broken pieces change to the simpler version earlier; photos keep
// the full one
static float dmgNear = 1.8f; // 5 m with the normal lens
static int dmgLod(int l, int set, int piece, float k, bool photo) {
  if (l > 2 || !dsub[0][piece].own) return l;
  if (set) return photo && set == 3 && k < 9 ? 0 : k < (set == 3 ? 4 : 2) ? 1 : 2;
  return k < (photo ? 9 : dmgNear) ? 0 : k < 8 ? 1 : 2;
}
static bool dmgLoad(const std::vector<char> &car) {
  uint64_t sum = 0;
  for (size_t i = 0; i < car.size() / 8; i++) {
    uint64_t w;
    memcpy(&w, &car[i * 8], 8);
    sum += w * (2 * i + 1);
  }
  uint32_t stamp = (uint32_t)(sum >> 32 ^ sum);
  // the file stays mapped: the pieces go to the graphics card when a car needs them and leave it again later,
  // so whole fields of unbroken cars cost no memory
  HANDLE hf = CreateFileW((dataDir + L"\\car_dmg.pwm").c_str(), GENERIC_READ, FILE_SHARE_READ, 0,
                          OPEN_EXISTING, 0, 0);
  if (hf == INVALID_HANDLE_VALUE) return false;
  LARGE_INTEGER z;
  GetFileSizeEx(hf, &z);
  HANDLE hm = z.QuadPart > 1000 ? CreateFileMappingW(hf, 0, PAGE_READONLY, 0, 0, 0) : nullptr;
  CloseHandle(hf);
  if (!hm) return false;
  const char *f = (const char *)MapViewOfFile(hm, FILE_MAP_READ, 0, 0, 0);
  CloseHandle(hm);
  if (!f) return false;
  const uint32_t *h = (const uint32_t *)f;
  if (memcmp(f, "PWD2", 4) || h[1] != stamp) {
    UnmapViewOfFile(f);
    return false;
  } // made for another version of the car
  memcpy(dmgX, h + 6, sizeof dmgX);
  const uint32_t *q = h + 6 + 48;
  const char *data = (const char *)(q + (size_t)h[2] * 8), *end = f + z.QuadPart;
  if (data + h[3] > end) return false;
  for (uint32_t i = 0; i < h[2]; i++, q += 8)
    if (q[0] < 3 && q[1] < DP_N) {
      DmgSub &s = dsub[q[0]][q[1]];
      s.own = q[2];
      s.att = q[3];
      if (s.own) {
        s.nv = q[4];
        s.pv = data + q[5];
      } else
        s.vb = q[4];
      s.pi = data + q[6];
      if (s.pi + (size_t)q[7] * 4 <= end && (!s.own || s.pv + (size_t)s.nv * 40 <= end)) s.n = q[7];
    }
  auto c = cso(L"carDmgVS");
  dev->CreateVertexShader(c.data(), c.size(), 0, &dmgVS);
  dmgPS = PS(L"carDmgPS");
  D3D11_INPUT_ELEMENT_DESC ie[] = {
      {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"NORMAL", 0, DXGI_FORMAT_R10G10B10A2_UNORM, 0, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 0, DXGI_FORMAT_R16G16_SNORM, 0, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"COLOR", 0, DXGI_FORMAT_R8G8B8A8_UNORM, 0, 20, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"MAT", 0, DXGI_FORMAT_R8G8B8A8_UINT, 0, 24, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"HURT", 0, DXGI_FORMAT_R8G8B8A8_UNORM, 0, 28, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"WHOLE", 0, DXGI_FORMAT_R16G16B16A16_SINT, 0, 32, D3D11_INPUT_PER_VERTEX_DATA, 0}};
  return dmgOk = dmgVS && dmgPS && SUCCEEDED(dev->CreateInputLayout(ie, 7, c.data(), c.size(), &dmgIl));
}
// draws the pieces of the hurt cars with whatever pass is set up: shadow, depth only or picture.
template <class T, class F>
static void dmgDraw(const std::vector<T> &ds, ID3D11Buffer *cvb, ID3D11InputLayout *il,
                    ID3D11VertexShader *vCar, ID3D11PixelShader *pCar, F draw) {
  bool any = false;
  for (auto &d : ds) any |= d.part >= 100;
  if (!any) return;
  ID3D11VertexShader *v0 = nullptr;
  ID3D11PixelShader *p0 = nullptr;
  ctx->VSGetShader(&v0, 0, 0);
  ctx->PSGetShader(&p0, 0, 0);
  ULONGLONG now = GetTickCount64();
  for (auto &l : dsub)
    for (auto &s : l)
      if (s.bi && now - s.used > 20000) {
        rel(s.bi);
        rel(s.bv);
      }
  for (int own = 0; own < 2; own++) {
    UINT st = own ? 40 : 32, z = 0;
    if (!own) ctx->IASetVertexBuffers(0, 1, &cvb, &st, &z);
    ctx->IASetInputLayout(own ? dmgIl : il);
    if (own) {
      if (v0 == vCar) ctx->VSSetShader(dmgVS, 0, 0);
      if (p0 && p0 == pCar) ctx->PSSetShader(dmgPS, 0, 0);
    }
    for (auto &d : ds)
      if (d.part >= 100) {
        DmgSub &s = dsub[d.lod][d.part - 100];
        if (s.own != own) continue;
        if (!s.bi) {
          s.bi = mkBuf(s.pi, (size_t)s.n * 4, D3D11_BIND_INDEX_BUFFER);
          if (own) s.bv = mkBuf(s.pv, (size_t)s.nv * 40, D3D11_BIND_VERTEX_BUFFER);
          if (!s.bi || (own && !s.bv)) {
            rel(s.bi);
            rel(s.bv);
            continue;
          }
        }
        s.used = now;
        if (own) ctx->IASetVertexBuffers(0, 1, &s.bv, &st, &z);
        ctx->IASetIndexBuffer(s.bi, DXGI_FORMAT_R32_UINT, 0);
        draw(d, s);
      }
  }
  ctx->VSSetShader(v0, 0, 0);
  ctx->PSSetShader(p0, 0, 0);
  rel(v0);
  rel(p0);
}
