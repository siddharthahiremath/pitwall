// The look of the cars: model and texture loading, paint colours, teams. Included once by main.cpp.
#pragma once
struct CarI {
  float pri[4], sec[4], stripe[4], misc[4], acc[4], info[4], fwd[4], up[4];
}; // same as in shaders/car.hlsli
// block compressed picture with mips and layers, made by tools/car
static ID3D11ShaderResourceView *carDDS(const std::wstring &f) {
  auto b = slurp(f);
  if (b.size() < 148 || memcmp(b.data(), "DDS ", 4)) return nullptr;
  const uint32_t *h = (const uint32_t *)b.data();
  UINT ht = h[3], w = h[4], mips = std::max(1u, h[7]);
  DXGI_FORMAT fm = (DXGI_FORMAT)h[32];
  UINT n = std::max(1u, h[35]);
  bool bc = fm == DXGI_FORMAT_BC4_UNORM || fm == DXGI_FORMAT_BC5_UNORM;
  UINT bs = fm == DXGI_FORMAT_BC4_UNORM ? 8 : fm == DXGI_FORMAT_BC5_UNORM ? 16 : 1;
  std::vector<D3D11_SUBRESOURCE_DATA> sd;
  size_t o = 148;
  for (UINT a = 0; a < n; a++)
    for (UINT m = 0; m < mips; m++) {
      UINT x = std::max(1u, w >> m), y = std::max(1u, ht >> m), cols = bc ? (x + 3) / 4 : x,
           rows = bc ? (y + 3) / 4 : y;
      size_t z = (size_t)cols * rows * bs;
      if (o + z > b.size()) return nullptr;
      sd.push_back({b.data() + o, cols * bs, 0});
      o += z;
    }
  D3D11_TEXTURE2D_DESC d = {w, ht, mips, n, fm, {1, 0}, D3D11_USAGE_IMMUTABLE, D3D11_BIND_SHADER_RESOURCE,
                            0, 0};
  ID3D11Texture2D *t;
  if (FAILED(dev->CreateTexture2D(&d, sd.data(), &t))) return nullptr;
  ID3D11ShaderResourceView *s = nullptr;
  dev->CreateShaderResourceView(t, 0, &s);
  t->Release();
  return s;
}
struct CarLook {
  ID3D11ShaderResourceView *t[8] = {};
  ID3D11InputLayout *il = nullptr;
  bool load(const std::wstring &dir, const void *vs, size_t vn) {
    static const wchar_t *F[7] = {L"pat", L"mat", L"nrm", L"cav", L"slot", L"logo", L"tyre"};
    for (int i = 0; i < 7; i++)
      if (!(t[i] = carDDS(dir + L"\\car_" + F[i] + L".dds"))) return false;
    auto b = slurp(dir + L"\\car_dec.bin");
    if (b.size() < 8) return false;
    const uint32_t *h = (const uint32_t *)b.data();
    UINT n = h[0] * h[1];
    if (b.size() < 8 + (size_t)n * 48) return false;
    D3D11_BUFFER_DESC d = {
        n * 48, D3D11_USAGE_IMMUTABLE, D3D11_BIND_SHADER_RESOURCE, 0, D3D11_RESOURCE_MISC_BUFFER_STRUCTURED,
        48};
    D3D11_SUBRESOURCE_DATA s = {b.data() + 8};
    ID3D11Buffer *q;
    if (FAILED(dev->CreateBuffer(&d, &s, &q))) return false;
    dev->CreateShaderResourceView(q, 0, &t[7]);
    q->Release();
    D3D11_INPUT_ELEMENT_DESC ie[] = {
        {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"NORMAL", 0, DXGI_FORMAT_R10G10B10A2_UNORM, 0, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT, 0, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"COLOR", 0, DXGI_FORMAT_R8G8B8A8_UNORM, 0, 24, D3D11_INPUT_PER_VERTEX_DATA, 0},
        {"MAT", 0, DXGI_FORMAT_R8G8B8A8_UINT, 0, 28, D3D11_INPUT_PER_VERTEX_DATA, 0}};
    return SUCCEEDED(dev->CreateInputLayout(ie, 5, vs, vn, &il));
  }
  void bind() { ctx->PSSetShaderResources(32, 8, t); }
};
// Screen colours are purer and brighter than any paint: keep the hue, bring brightness and purity into the
// range of real pigments.
static V3 paintOf(unsigned c) {
  V3 p(s2l((c >> 16 & 255) / 255.f), s2l((c >> 8 & 255) / 255.f), s2l((c & 255) / 255.f));
  float l = dot(p, V3(0.30f, 0.59f, 0.11f));
  float ye = sat(std::min(p.x, p.y * 2) * 1.2f - p.z * 1.5f); /* yellow pigments are clean and bright */
  p = mix(p, V3(l, l, l), 0.16f - 0.10f * ye);
  float m = std::max({p.x, p.y, p.z, 0.02f}), gr = sat((p.y - std::max(p.x * 0.75f, p.z * 0.9f)) / m *
                                                       1.6f); /* greens and limes glow most on screen */
  p = mix(p, V3(l, l, l) * 0.75f, 0.13f * gr);
  float top = 0.48f + 0.10f * ye - 0.22f * gr;
  p = p * (std::min(m, top) / m);
  return p + V3(0.008f, 0.008f, 0.009f);
}
static float apart(V3 a, V3 b) {
  auto g = [](V3 v) { return V3(sqrtf(v.x), sqrtf(v.y), sqrtf(v.z)); };
  V3 d = g(a) - g(b);
  return sqrtf(d.x * d.x * 0.8f + d.y * d.y * 1.6f + d.z * d.z * 0.6f);
}
// every owner gets one of the eleven layouts, both cars of a team share it
static int layoutOf(const Car &c) {
  static std::map<std::string, int> own;
  auto f = own.find(c.owner);
  if (f != own.end()) return f->second;
  int n[11] = {};
  for (auto &o : own) n[o.second]++;
  int k = (c.slot * 4 + 1) % 11, b = k;
  for (int i = 0; i < 11; i++) {
    int q = (k + i) % 11;
    if (n[q] < n[b]) b = q;
  }
  return own[c.owner] = b;
}
// test pictures with a forced weather: show the tyres that fit it (races always show the real ones)
static void tyresFor(CarI &o, float w) {
  if (w >= 0.3f) {
    bool full = w > 0.7f;
    V3 r = full ? V3(.025f, .13f, .55f) : V3(.030f, .36f, .070f);
    o.stripe[0] = r.x;
    o.stripe[1] = r.y;
    o.stripe[2] = r.z;
    o.acc[3] = full ? 2.f : 1.f;
  } else if (w >= 0 && o.acc[3] > 0) {
    o.stripe[0] = .54f;
    o.stripe[1] = .385f;
    o.stripe[2] = .040f;
    o.acc[3] = 0;
  }
}
static void colours(const Car &c, CarI &o, float speed, const A34 &root) {
  static const V3 NAVY(0.008f, 0.013f, 0.032f), BLACK(0.011f, 0.011f, 0.013f), WHITE(0.76f, 0.76f, 0.75f),
      GRAPH(0.045f, 0.048f, 0.054f), SILVER(0.42f, 0.43f, 0.45f), CREAM(0.66f, 0.60f, 0.46f),
      RED(0.48f, 0.014f, 0.014f), AMBER(0.70f, 0.34f, 0.008f), SKY(0.06f, 0.32f, 0.52f),
      GOLD(0.46f, 0.31f, 0.10f), LIME(0.36f, 0.50f, 0.02f), ORANGE(0.66f, 0.13f, 0.008f);
  V3 p = paintOf(c.color), deep = p * 0.16f + V3(0.003f, 0.003f, 0.004f);
  int L = layoutOf(c);
  const V3 S[11][3] = {{NAVY, GRAPH, WHITE},  {WHITE, NAVY, BLACK},  {GRAPH, BLACK, WHITE},
                       {deep, NAVY, WHITE},   {BLACK, BLACK, BLACK}, {NAVY, BLACK, WHITE},
                       {WHITE, NAVY, BLACK},  {CREAM, NAVY, BLACK},  {BLACK, WHITE, NAVY},
                       {SILVER, NAVY, BLACK}, {deep, BLACK, WHITE}},
           A[11][4] = {{WHITE, AMBER, RED, SKY},   {RED, NAVY, AMBER, SKY},    {WHITE, AMBER, SKY, RED},
                       {CREAM, WHITE, AMBER, RED}, {WHITE, AMBER, SKY, RED},   {SKY, WHITE, AMBER, RED},
                       {NAVY, RED, AMBER, SKY},    {RED, BLACK, WHITE, AMBER}, {SILVER, AMBER, RED, WHITE},
                       {RED, BLACK, WHITE, AMBER}, {WHITE, AMBER, LIME, RED}};
  V3 s = S[L][0], a = A[L][0];
  for (auto &q : S[L])
    if (apart(q, p) > 0.38f) {
      s = q;
      break;
    }
  for (auto &q : A[L])
    if (apart(q, p) > 0.36f && apart(q, s) > 0.36f) {
      a = q;
      break;
    }
  auto W = [](float *d, V3 v, float w) {
    d[0] = v.x;
    d[1] = v.y;
    d[2] = v.z;
    d[3] = w;
  };
  static const float FL[11] = {0.7f, 0.0f, 0.45f, 0.85f, 0.2f, 0.6f, 0.1f, 0.0f, 0.5f, 0.75f, 0.3f},
                     SA[11] = {0, 0, 1, 0, 0.8f, 0, 0.1f, 0, 0, 0.9f, 0.2f};
  char t = c.tyre.empty() ? 'x' : c.tyre[0];
  V3 ty = t == 's'   ? V3(.58f, .022f, .020f)
          : t == 'm' ? V3(.54f, .385f, .040f)
          : t == 'h' ? V3(.60f, .60f, .59f)
          : t == 'i' ? V3(.030f, .36f, .070f)
          : t == 'w' ? V3(.025f, .13f, .55f)
                     : V3(.4f, .4f, .4f);
  W(o.pri, p, FL[L]);
  W(o.sec, s, c.num % 2 ? 0.f : 1.f);
  W(o.stripe, ty, fabsf(speed));
  W(o.acc, a, t == 'i' ? 1.f : t == 'w' ? 2.f : 0.f);
  W(o.info, V3((float)L, (float)(c.id % 100), SA[L]),
    std::min(0.5f, fabsf(speed) / 0.36f / 6.2832f * 0.0022f));
  W(o.fwd, V3(root.m[0][0], root.m[1][0], root.m[2][0]), 0);
  W(o.up, V3(root.m[0][1], root.m[1][1], root.m[2][1]), 0);
}
