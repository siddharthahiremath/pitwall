#include "hud.h"
#include <windows.h>
#include <stdio.h>
#pragma comment(lib, "d2d1")
#pragma comment(lib, "dwrite")
template <class T> static void rel(T *&p) {
  if (p) {
    p->Release();
    p = nullptr;
  }
}
std::string upper(std::string s) {
  for (auto &c : s)
    if (c >= 'a' && c <= 'z') c -= 32;
  return s;
}
std::string lapTime(double t) {
  if (t < 0 || t > 5999) return "-";
  char b[32];
  snprintf(b, sizeof b, "%d:%06.3f", (int)(t / 60), fmod(t, 60));
  return b;
}
static std::wstring wide(const std::string &s) {
  int n = MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), 0, 0);
  std::wstring w(n, 0);
  MultiByteToWideChar(CP_UTF8, 0, s.c_str(), (int)s.size(), &w[0], n);
  return w;
}
static D2D1_COLOR_F C(unsigned c, float a) {
  return {(c >> 16 & 255) / 255.f, (c >> 8 & 255) / 255.f, (c & 255) / 255.f, a};
}
bool Hud::init(ID3D11Device *d, const std::wstring &dir) {
  if (FAILED(D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &fac))) return false;
  IDXGIDevice *x = nullptr;
  if (FAILED(d->QueryInterface(&x))) return false;
  HRESULT hr = fac->CreateDevice(x, &dev);
  x->Release();
  if (FAILED(hr) || FAILED(dev->CreateDeviceContext(D2D1_DEVICE_CONTEXT_OPTIONS_NONE, &dc))) return false;
  if (FAILED(DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory5), (IUnknown **)&dw)))
    return false;
  IDWriteFontSetBuilder1 *b = nullptr;
  dw->CreateFontSetBuilder(&b);
  for (auto n : {L"Medium", L"SemiBold", L"Bold", L"ExtraBold"}) {
    IDWriteFontFile *f = nullptr;
    if (SUCCEEDED(dw->CreateFontFileReference((dir + L"\\SairaCondensed-" + n + L".ttf").c_str(), 0, &f))) {
      b->AddFontFile(f);
      f->Release();
    }
  }
  IDWriteFontSet *fs = nullptr;
  b->CreateFontSet(&fs);
  if (fs) {
    dw->CreateFontCollectionFromFontSet(fs, &fonts);
    fs->Release();
  }
  b->Release();
  if (fonts && fonts->GetFontFamilyCount()) {
    IDWriteFontFamily1 *ff;
    fonts->GetFontFamily(0, &ff);
    IDWriteLocalizedStrings *ls;
    ff->GetFamilyNames(&ls);
    wchar_t nm[128];
    ls->GetString(0, nm, 128);
    fam = nm;
    FILE *o;
    if (GetEnvironmentVariableW(L"PW_DEBUG", nm, 4) && !fopen_s(&o, "fonts.txt", "w")) {
      for (UINT i = 0; i < fonts->GetFontFamilyCount(); i++) {
        fonts->GetFontFamily(i, &ff);
        ff->GetFamilyNames(&ls);
        ls->GetString(0, nm, 128);
        fprintf(o, "%ls %u\n", nm, ff->GetFontCount());
      }
      fclose(o);
    }
    ls->Release();
    ff->Release();
  } else
    fonts = nullptr;
  dc->CreateSolidColorBrush(C(0xffffff, 1), &br);
  dc->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
  return true;
}
bool Hud::resize(ID3D11Device *d, int w, int h) {
  dc->SetTarget(nullptr);
  rel(bmp);
  rel(tex);
  rel(srv);
  W = w;
  H = h;
  for (auto &f : fmts) f.second->Release();
  fmts.clear();
  D3D11_TEXTURE2D_DESC t = {(UINT)w,
                            (UINT)h,
                            1,
                            1,
                            DXGI_FORMAT_B8G8R8A8_UNORM,
                            {1, 0},
                            D3D11_USAGE_DEFAULT,
                            D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE,
                            0,
                            0};
  if (FAILED(d->CreateTexture2D(&t, 0, &tex))) return false;
  d->CreateShaderResourceView(tex, 0, &srv);
  IDXGISurface *s;
  tex->QueryInterface(&s);
  D2D1_BITMAP_PROPERTIES1 p = D2D1::BitmapProperties1(
      D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
      D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED), 96, 96);
  HRESULT hr = dc->CreateBitmapFromDxgiSurface(s, &p, &bmp);
  s->Release();
  dc->SetTarget(bmp);
  return SUCCEEDED(hr);
}
IDWriteTextFormat *Hud::fmt(float size, int weight) {
  long long k = (long long)(size * 16) * 1000 + weight;
  auto &f = fmts[k];
  if (!f) {
    dw->CreateTextFormat(fam.c_str(), fonts, (DWRITE_FONT_WEIGHT)weight, DWRITE_FONT_STYLE_NORMAL,
                         DWRITE_FONT_STRETCH_CONDENSED, size, L"en-us", &f);
    f->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
    f->SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
  }
  return f;
}
void Hud::text(const std::string &s, float x, float y, float w, float h, float size, int weight, unsigned rgb,
               float a, int align, float track) {
  if (s.empty() || a <= 0) return;
  std::wstring t = wide(s);
  IDWriteTextLayout *l = nullptr;
  if (FAILED(dw->CreateTextLayout(t.c_str(), (UINT32)t.size(), fmt(size, weight), w, h, &l))) return;
  l->SetTextAlignment(align == 1   ? DWRITE_TEXT_ALIGNMENT_CENTER
                      : align == 2 ? DWRITE_TEXT_ALIGNMENT_TRAILING
                                   : DWRITE_TEXT_ALIGNMENT_LEADING);
  IDWriteTypography *ty = nullptr;
  dw->CreateTypography(&ty);
  ty->AddFontFeature({DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES, 1});
  l->SetTypography(ty, {0, (UINT32)t.size()});
  ty->Release();
  if (track != 0) {
    IDWriteTextLayout1 *l1;
    if (SUCCEEDED(l->QueryInterface(&l1))) {
      l1->SetCharacterSpacing(0, track, 0, {0, (UINT32)t.size()});
      l1->Release();
    }
  }
  IDWriteInlineObject *el = nullptr;
  DWRITE_TRIMMING tr = {DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0};
  dw->CreateEllipsisTrimmingSign(fmt(size, weight), &el);
  l->SetTrimming(&tr, el);
  if (el) el->Release();
  br->SetColor(C(rgb, a));
  dc->DrawTextLayout({x, y}, l, br);
  l->Release();
}
void Hud::rect(float x, float y, float w, float h, unsigned rgb, float a, float rad) {
  br->SetColor(C(rgb, a));
  if (rad > 0)
    dc->FillRoundedRectangle({{x, y, x + w, y + h}, rad, rad}, br);
  else
    dc->FillRectangle({x, y, x + w, y + h}, br);
}
void Hud::panel(float x, float y, float w, float h, float rad) {
  if (panels.size() < 16) panels.push_back({x, y, w, h, 0.028f, 0.032f, 0.042f, rad});
}
static unsigned tyreCol(const std::string &t) {
  switch (t.empty() ? ' ' : t[0]) {
  case 's':
    return 0xff3b3b;
  case 'm':
    return 0xffd23f;
  case 'h':
    return 0xf2f2f2;
  case 'i':
    return 0x3ddc6a;
  case 'w':
    return 0x3f8cff;
  }
  return 0x8a8f98;
}
static unsigned lift(unsigned c) {
  float r = (c >> 16 & 255) / 255.f, g = (c >> 8 & 255) / 255.f, b = (c & 255) / 255.f,
        l = 0.3f * r + 0.59f * g + 0.11f * b;
  if (l < 0.35f) {
    float t = (0.35f - l) / 0.75f + 0.12f;
    r = mix(r, 1, t);
    g = mix(g, 1, t);
    b = mix(b, 1, t);
  }
  return (unsigned)(r * 255) << 16 | (unsigned)(g * 255) << 8 | (unsigned)(b * 255);
}
void Hud::draw(const HudIn &in) {
  const float u = H / 1440.f;
  panels.clear();
  btns.clear();
  dc->BeginDraw();
  dc->Clear({0, 0, 0, 0});
  const unsigned WH = 0xffffff, DIM = 0xaeb4bf, OR = 0xff6a1f;
  auto &rc = in.race;
  const Car *fc = nullptr;
  for (auto &c : in.cars)
    if (c.id == in.focus) fc = &c;
  if (in.intro > 0.004f) {
    float a = in.intro, k = smooth((float)std::min(1.0, in.time / 1.1));
    float cy = H * 0.5f;
    rect(W / 2 - 330 * u * k, cy - 96 * u, 660 * u * k, 4 * u, OR, a);
    text("PITWALL", 0, cy - 92 * u, (float)W, 168 * u, 150 * u, 800, WH, a * k, 1, (4 + 10 * (1 - a)) * u);
    text(in.status == "Live" ? "LIVE BOT RACING" : upper(in.status), 0, cy + 78 * u, (float)W, 40 * u, 27 * u,
         600, DIM, a * k, 1, 7 * u);
    dc->EndDraw();
    return;
  }
  bool racing = rc.phase == "race" || rc.phase == "grid", quali = rc.phase.find("quali") != std::string::npos;
  double sim = in.simT;
  // ---- timing tower
  float X = 44 * u, Y = 40 * u, w = 372 * u, rh = 40 * u, hh = 104 * u;
  int n = std::min<int>((int)in.cars.size(), (int)((H - 260 * u - hh) / rh));
  if (in.live) {
    panel(X, Y, w, hh + n * rh + (n ? 10 * u : 0), 14 * u);
  } else
    panel(X, Y, w, hh, 14 * u);
  rect(X + 20 * u, Y + 21 * u, 7 * u, 28 * u, OR);
  text("PITWALL", X + 37 * u, Y + 14 * u, 200 * u, 42 * u, 36 * u, 800, WH, 1, 0, 0.6f * u);
  static const char *FN[] = {"F1", "F2", "F3", "PRACTICE"};
  text(in.status == "Replay" ? "REPLAY" : FN[in.feed & 3], X + w - 140 * u, Y + 14 * u, 120 * u, 42 * u,
       30 * u, 700, OR, 1, 2);
  std::string line;
  char b[96];
  if (!in.live)
    line = in.status;
  else if (racing) {
    snprintf(b, sizeof b, "LAP %d / %d", std::max(1, rc.lap), rc.laps);
    line = b;
  } else if (quali) {
    double q = std::max(0.0, rc.qualiEnds - sim);
    snprintf(b, sizeof b, "QUALIFYING  %d:%02d", (int)q / 60, (int)q % 60);
    line = b;
  } else if (rc.nextAt > 0) {
    double q = std::max(0.0, rc.nextAt - sim);
    snprintf(b, sizeof b, "NEXT RACE IN %d:%02d", (int)q / 60, (int)q % 60);
    line = b;
  } else
    line = in.feed == 3 ? "OPEN PRACTICE" : upper(rc.phase);
  text(line, X + 20 * u, Y + 58 * u, w - 40 * u, 32 * u, 24 * u, 600, WH, 0.92f);
  if (racing && !rc.sc.empty() && rc.sc != "none" && rc.sc != "green") {
    rect(X + w - 132 * u, Y + 60 * u, 112 * u, 28 * u, 0xffd23f, 1, 5 * u);
    text(upper(rc.sc), X + w - 132 * u, Y + 60 * u, 112 * u, 28 * u, 20 * u, 700, 0x111111, 1, 1);
  } else if (racing && rc.laps > 0) {
    rect(X + 180 * u, Y + 73 * u, w - 200 * u, 4 * u, WH, 0.18f, 2 * u);
    rect(X + 180 * u, Y + 73 * u, (w - 200 * u) * sat((float)rc.lap / rc.laps), 4 * u, OR, 1, 2 * u);
  }
  std::vector<const Car *> ord;
  for (auto &c : in.cars) ord.push_back(&c);
  std::sort(ord.begin(), ord.end(), [&](const Car *a, const Car *b) {
    if (quali || in.feed == 3) {
      double p = a->best > 0 ? a->best : 1e9 + a->pos, q = b->best > 0 ? b->best : 1e9 + b->pos;
      return p < q;
    }
    return a->pos < b->pos;
  });
  std::map<int, int> rank;
  for (size_t i = 0; i < ord.size(); i++) rank[ord[i]->id] = (int)i + 1;
  for (int i = 0; i < n && in.live; i++) {
    const Car &c = *ord[i];
    float ty = Y + hh + i * rh;
    auto it = rowY.find(c.id);
    if (it == rowY.end())
      rowY[c.id] = ty;
    else
      it->second += (ty - it->second) * std::min(1.f, in.dt * 9);
    int ps = i + 1;
    if (lastPos.count(c.id) && lastPos[c.id] != ps) flash[c.id] = lastPos[c.id] > ps ? 1.f : -1.f;
    lastPos[c.id] = ps;
    float &fl = flash[c.id];
    fl *= expf(-in.dt * 0.8f);
    float y = rowY[c.id];
    bool f = c.id == in.focus;
    bool hov = in.mx > X && in.mx < X + w && in.my > ty && in.my < ty + rh;
    if (f)
      rect(X + 10 * u, y + 2 * u, w - 20 * u, rh - 4 * u, 0xf4f5f7, 1, 7 * u);
    else if (fabsf(fl) > 0.05f)
      rect(X + 10 * u, y + 2 * u, w - 20 * u, rh - 4 * u, fl > 0 ? 0x27c26c : 0xe0483e, fabsf(fl) * 0.45f,
           7 * u);
    else if (hov)
      rect(X + 10 * u, y + 2 * u, w - 20 * u, rh - 4 * u, WH, 0.10f, 7 * u);
    unsigned ink = f ? 0x0e1014 : WH;
    snprintf(b, sizeof b, "%d", ps);
    text(b, X + 14 * u, y, 34 * u, rh, 25 * u, 700, ink, 1, 1);
    rect(X + 55 * u, y + 9 * u, 6 * u, rh - 18 * u, f ? c.color : lift(c.color), 1, 2 * u);
    std::string nm = upper(c.owner);
    text(nm, X + 72 * u, y, 148 * u, rh, 25 * u, 700, ink);
    if (c.num > 0) {
      snprintf(b, sizeof b, "%d", c.num);
      text(b, X + 222 * u, y, 26 * u, rh, 19 * u, 600, f ? 0x5b616c : DIM, 1, 1);
    }
    std::string g;
    bool dim = false;
    if (c.st == "out" || c.st == "dnf" || c.st == "retired") {
      g = "OUT";
      dim = true;
    } else if (c.st.find("pit") != std::string::npos || c.st == "box") {
      g = "PIT";
      dim = true;
    } else if (quali || in.feed == 3)
      g = c.best > 0 ? lapTime(c.best) : "-";
    else if (racing) {
      if (i == 0)
        g = "LEADER";
      else if (c.intv >= 0) {
        snprintf(b, sizeof b, c.intv < 10 ? "+%.3f" : "+%.1f", c.intv);
        g = b;
      } else
        g = "-";
    }
    text(g, X + 240 * u, y, 92 * u, rh, 22 * u, 600, ink, dim ? 0.55f : 0.95f, 2);
    br->SetColor(C(f && tyreCol(c.tyre) == 0xf2f2f2 ? 0x777777 : tyreCol(c.tyre), 1));
    dc->DrawEllipse({{X + w - 23 * u, y + rh / 2}, 6.5f * u, 6.5f * u}, br, 3 * u);
    btns.push_back({X, ty, w, rh, 1, c.id});
  }
  // ---- the car we are following
  if (fc && in.live && W > 1100 * u) {
    float cw = 1010 * u, ch = 138 * u, cx = (W - cw) / 2, cy = H - ch - 44 * u;
    panel(cx, cy, cw, ch, 16 * u);
    rect(cx, cy + 22 * u, 7 * u, ch - 44 * u, lift(fc->color));
    snprintf(b, sizeof b, "%d", rank[fc->id]);
    text(b, cx + 22 * u, cy + 8 * u, 96 * u, ch - 16 * u, 100 * u, 800, WH, 1, 1);
    text(upper(fc->owner), cx + 130 * u, cy + 22 * u, 280 * u, 52 * u, 48 * u, 800, WH);
    snprintf(b, sizeof b, "CAR %d   %s", fc->num, upper(fc->tyre).c_str());
    text(b, cx + 131 * u, cy + 76 * u, 160 * u, 34 * u, 24 * u, 600, DIM);
    rect(cx + 296 * u, cy + 90 * u, 96 * u, 6 * u, WH, 0.18f, 3 * u);
    float wl = sat(1 - fc->wear * (fc->wear > 1.5f ? 0.01f : 1));
    rect(cx + 296 * u, cy + 90 * u, 96 * u * wl, 6 * u, tyreCol(fc->tyre), 1, 3 * u);
    snprintf(b, sizeof b, "%d", (int)(fabsf(fc->v) * 3.6f + 0.5f));
    text(b, cx + 420 * u, cy + 10 * u, 170 * u, 92 * u, 88 * u, 800, WH, 1, 1);
    text("KM/H", cx + 420 * u, cy + 96 * u, 170 * u, 26 * u, 20 * u, 600, DIM, 1, 1, 1.5f * u);
    float gx = cx + 612 * u;
    auto bar = [&](const char *l, float y, float v, unsigned c) {
      text(l, gx, y - 11 * u, 50 * u, 28 * u, 20 * u, 600, DIM);
      rect(gx + 52 * u, y, 126 * u, 7 * u, WH, 0.16f, 3.5f * u);
      rect(gx + 52 * u, y, 126 * u * sat(v), 7 * u, c, 1, 3.5f * u);
    };
    bar("THR", cy + 37 * u, fc->thr, 0x35d07f);
    bar("BRK", cy + 67 * u, fc->brk, 0xff4b3e);
    bar("BAT", cy + 97 * u, fc->bat < 0 ? 0 : fc->bat > 1.5f ? fc->bat / 100 : fc->bat, 0x4aa8ff);
    float lx = cx + 816 * u;
    auto kv = [&](const char *l, float y, const std::string &v, unsigned c) {
      text(l, lx, y, 56 * u, 30 * u, 20 * u, 600, DIM);
      text(v, lx + 48 * u, y, 124 * u, 30 * u, 26 * u, 700, c, 1, 2);
    };
    kv("LAP", cy + 22 * u, lapTime(fc->lt), WH);
    kv("LAST", cy + 54 * u, lapTime(fc->last), WH);
    kv("BEST", cy + 86 * u, lapTime(fc->best), 0xc58bff);
  }
  // ---- circuit map
  if (in.track && !in.track->c.empty()) {
    auto &t = *in.track;
    float mw = 340 * u, mh = 250 * u, px = W - mw - 44 * u, py = H - mh - 44 * u;
    float x0 = 1e9f, x1 = -1e9f, y0 = 1e9f, y1 = -1e9f;
    for (auto &p : t.c) {
      x0 = std::min(x0, p.x);
      x1 = std::max(x1, p.x);
      y0 = std::min(y0, p.y);
      y1 = std::max(y1, p.y);
    }
    float k = std::min((mw - 52 * u) / (x1 - x0), (mh - 92 * u) / (y1 - y0));
    panel(px, py, mw, mh, 16 * u);
    float ox = px + mw / 2 - k * (x0 + x1) / 2,
          oy = py + 30 * u + (mh - 76 * u) / 2 + k * (y0 + y1) / 2 - 4 * u;
    char key[96];
    snprintf(key, sizeof key, "%s%d%d", t.id.c_str(), W, H);
    if (mapId != key) {
      mapId = key;
      rel(mapG);
      fac->CreatePathGeometry(&mapG);
      ID2D1GeometrySink *s;
      mapG->Open(&s);
      s->BeginFigure({ox + t.c[0].x * k, oy - t.c[0].y * k}, D2D1_FIGURE_BEGIN_HOLLOW);
      for (size_t i = 2; i < t.c.size(); i += 2) s->AddLine({ox + t.c[i].x * k, oy - t.c[i].y * k});
      s->EndFigure(D2D1_FIGURE_END_CLOSED);
      s->Close();
      s->Release();
    }
    br->SetColor(C(WH, 0.9f));
    dc->DrawGeometry(mapG, br, 5 * u);
    br->SetColor(C(0x12151b, 1));
    dc->DrawGeometry(mapG, br, 2.2f * u);
    for (int pass = 0; pass < 2; pass++)
      for (auto &c : in.cars) {
        bool f = c.id == in.focus;
        if ((pass == 1) != f) continue;
        float a = ox + c.x * k, d = oy - c.y * k;
        if (a < px || a > px + mw || d < py || d > py + mh) continue;
        br->SetColor(C(f ? WH : 0x0b0d11, 1));
        dc->FillEllipse({{a, d}, (f ? 9.5f : 6.5f) * u, (f ? 9.5f : 6.5f) * u}, br);
        br->SetColor(C(lift(c.color), 1));
        dc->FillEllipse({{a, d}, (f ? 6.5f : 5.f) * u, (f ? 6.5f : 5.f) * u}, br);
      }
    text(upper(t.name), px + 22 * u, py + mh - 44 * u, mw - 130 * u, 32 * u, 24 * u, 700, WH);
    snprintf(b, sizeof b, "%.3f KM", t.length / 1000);
    text(b, px + mw - 122 * u, py + mh - 44 * u, 100 * u, 32 * u, 22 * u, 600, DIM, 1, 2);
  }
  // ---- what just happened
  for (auto &e : in.events)
    if (e.t > lastEvT) {
      lastEvT = e.t;
      if (e.kind != "lap" && e.kind != "reload" && in.live) toasts.push_back({e.text, in.time});
    }
  while (toasts.size() > 3 || (!toasts.empty() && in.time - toasts[0].second > 7))
    toasts.erase(toasts.begin());
  {
    float y = 40 * u;
    for (auto &t : toasts) {
      float age = (float)(in.time - t.second), a = std::min(smooth(age * 4), smooth((7 - age) * 2)),
            tw = 470 * u;
      panel(W - tw - 44 * u + (1 - a) * (tw + 60 * u), y, tw, 50 * u, 10 * u);
      float x = W - tw - 44 * u + (1 - a) * (tw + 60 * u);
      rect(x + 16 * u, y + 15 * u, 5 * u, 20 * u, OR);
      text(t.first, x + 34 * u, y, tw - 50 * u, 50 * u, 23 * u, 600, WH);
      y += 60 * u;
    }
  }
  // ---- controls, only while the mouse is moving
  if (in.ui > 0.01f) {
    float a = in.ui;
    static const char *CN[] = {"TV", "CHASE", "ONBOARD", "NOSE", "HELI", "ORBIT"};
    static const char *TN[] = {"DAY", "GOLDEN", "DUSK", "NIGHT"};
    struct It {
      std::string s;
      float w;
      bool on;
      int k, v;
    };
    std::vector<It> it;
    for (int i = 0; i < 4; i++)
      it.push_back({i == 3 ? "PRACTICE" : FN[i], i == 3 ? 104.f : 58.f, in.feed == i, 2, i});
    it.push_back({"", 22, false, 0, 0});
    it.push_back({"DIRECTOR", 108, in.autoCam, 3, -1});
    for (int i = 0; i < 6; i++)
      it.push_back({CN[i], i == 2 ? 100.f : i == 0 ? 52.f : 78.f, !in.autoCam && in.cam == i, 3, i});
    it.push_back({"", 22, false, 0, 0});
    it.push_back({TN[in.tod & 3], 92, false, 4, 0});
    it.push_back({in.sound ? "SOUND ON" : "SOUND OFF", 116, false, 6, 0});
    it.push_back({"FULL SCREEN", 126, false, 5, 0});
    float tw = 20;
    for (auto &q : it) tw += q.w;
    tw *= u;
    float x = (W - tw) / 2, y = 40 * u - (1 - a) * 90 * u, h = 56 * u;
    panel(x, y, tw, h, 14 * u);
    x += 10 * u;
    for (auto &q : it) {
      float ww = q.w * u;
      if (!q.k) {
        rect(x + ww / 2 - 0.5f * u, y + 16 * u, 1.5f * u, h - 32 * u, WH, 0.25f);
        x += ww;
        continue;
      }
      bool hov = in.mx > x && in.mx < x + ww && in.my > y && in.my < y + h;
      if (q.on)
        rect(x + 2 * u, y + 9 * u, ww - 4 * u, h - 18 * u, 0xf4f5f7, 1, 8 * u);
      else if (hov)
        rect(x + 2 * u, y + 9 * u, ww - 4 * u, h - 18 * u, WH, 0.12f, 8 * u);
      text(q.s, x, y, ww, h, 22 * u, 700, q.on ? 0x0e1014 : WH, q.on || hov ? 1.f : 0.85f, 1);
      btns.push_back({x, y, ww, h, q.k, q.v});
      x += ww;
    }
  }
  if (in.help) {
    snprintf(b, sizeof b, "%d FPS   GPU %.1f MS   DETAIL %d%%", in.fps, in.gpu,
             (int)(in.detail * 100 + 0.5f));
    text(b, W - 344 * u, H - 336 * u, 300 * u, 30 * u, 22 * u, 600, WH, 0.9f, 2);
  }
  if (in.calmT < 3)
    text(in.calm ? "QUIET MODE ON" : "QUIET MODE OFF", W - 344 * u, H - 372 * u, 300 * u, 30 * u, 22 * u, 600,
         WH, 0.9f * std::min(1.f, 3 - in.calmT), 2);
  dc->EndDraw();
}
std::vector<uint8_t> Hud::ads(ID3D11Device *d, int n) {
  std::vector<uint8_t> out((size_t)n * n * 4);
  ID3D11Texture2D *t = nullptr, *st = nullptr;
  D3D11_TEXTURE2D_DESC td = {(UINT)n,
                             (UINT)n,
                             1,
                             1,
                             DXGI_FORMAT_B8G8R8A8_UNORM,
                             {1, 0},
                             D3D11_USAGE_DEFAULT,
                             D3D11_BIND_RENDER_TARGET,
                             0,
                             0};
  d->CreateTexture2D(&td, 0, &t);
  IDXGISurface *s;
  t->QueryInterface(&s);
  D2D1_BITMAP_PROPERTIES1 p = D2D1::BitmapProperties1(
      D2D1_BITMAP_OPTIONS_TARGET | D2D1_BITMAP_OPTIONS_CANNOT_DRAW,
      D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED), 96, 96);
  ID2D1Bitmap1 *bm = nullptr;
  dc->CreateBitmapFromDxgiSurface(s, &p, &bm);
  s->Release();
  dc->SetTarget(bm);
  dc->BeginDraw();
  dc->Clear({0, 0, 0, 1});
  struct A {
    const char *s;
    unsigned bg, fg;
    float k;
  };
  static const A L[] = {{"PITWALL", 0xff5a14, 0xffffff, 0.78f},
                        {"NO DRIVERS. JUST CODE.", 0x0d1016, 0xffffff, 0.56f},
                        {"PITWALL  GRAND PRIX", 0xf2f3f5, 0x0d1016, 0.62f},
                        {"BOX BOX BOX", 0x12349a, 0xffffff, 0.68f},
                        {"22 BOTS  /  ONE LINE", 0x0c6b48, 0xffffff, 0.58f},
                        {"PITWALL", 0x0d1016, 0xff5a14, 0.78f},
                        {"LIGHTS OUT", 0xc4161c, 0xffffff, 0.70f},
                        {"WRITE. RACE. REPEAT.", 0xffc21a, 0x0d1016, 0.58f}};
  float h = n / 8.f;
  for (int i = 0; i < 8; i++) {
    rect(0, i * h, (float)n, h, L[i].bg);
    if (i % 3 == 0)
      for (int k = 0; k < 5; k++) {
        rect(n * 0.03f + k * h * 0.12f, i * h + h * 0.3f, h * 0.05f, h * 0.4f, L[i].fg, 0.8f);
        rect(n * 0.97f - k * h * 0.12f, i * h + h * 0.3f, h * 0.05f, h * 0.4f, L[i].fg, 0.8f);
      }
    text(L[i].s, 0, i * h, (float)n, h, h * L[i].k, 800, L[i].fg, 1, 1, h * 0.02f);
  }
  dc->EndDraw();
  dc->SetTarget(bmp);
  if (bm) bm->Release();
  td.Usage = D3D11_USAGE_STAGING;
  td.BindFlags = 0;
  td.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  d->CreateTexture2D(&td, 0, &st);
  ID3D11DeviceContext *c;
  d->GetImmediateContext(&c);
  c->CopyResource(st, t);
  D3D11_MAPPED_SUBRESOURCE m;
  if (SUCCEEDED(c->Map(st, 0, D3D11_MAP_READ, 0, &m))) {
    for (int y = 0; y < n; y++)
      for (int x = 0; x < n; x++) {
        uint8_t *q = (uint8_t *)m.pData + y * m.RowPitch + x * 4;
        uint8_t *o = &out[((size_t)y * n + x) * 4];
        o[0] = q[2];
        o[1] = q[1];
        o[2] = q[0];
        o[3] = 255;
      }
    c->Unmap(st, 0);
  }
  c->Release();
  st->Release();
  t->Release();
  return out;
}
