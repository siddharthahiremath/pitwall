// The players' own liveries: one square PNG per owner, fetched and unpacked by a background thread, kept on
// disk, drawn onto the cars by livPaint() in shaders/car.hlsli. The files come from other people, so nothing
// in them is trusted: size limit, only 1024 or 512 square, only the PNG decoder, and any error leaves the car
// in its team colours. The car shader has no room for more sums, so everything that can be done once per
// picture is done here: the fit to our car, borders like cut vinyl, colours a paint can have, the choice of
// the race numbers.
#pragma once
#include <winhttp.h>
#include <condition_variable>
#include <algorithm>
#include <array>
#include <set>
#include <winrt/Windows.Foundation.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Graphics.Imaging.h>
#include <winrt/Windows.Media.Ocr.h>
#include <winrt/Windows.Security.Cryptography.h>
#pragma comment(lib, "windowsapp")
struct Livery {
  static const int LAYERS = 15, WD = 2048, HT = 1408, MIPS = 9;
  static const size_t LIMIT = 512 * 1024; // 15 pictures in BC7 with small versions: 58 MB. Right side, left
                                          // side and top of the car one above the other, 340 pixels per metre
  struct Job {
    std::string owner, tag;
    std::wstring feed;
  };
  struct Pic {
    std::string owner, tag;
    bool ok = false, retry = false;
    int num = 0;
    std::vector<uint8_t> bc;
  };
  struct Slot {
    std::string owner, tag;
    int num = 0;
    double seen = 0;
    bool used = false;
  };
  struct Miss {
    int n = 0;
    double next = 0;
  };
  std::wstring dir;
  std::mutex m;
  std::condition_variable cv;
  std::vector<Job> jobs;
  std::vector<Pic> done;
  bool started = false, broken = false;
  Slot slot[LAYERS];
  std::map<std::string, Miss> miss;
  std::set<std::string> asked;
  ID3D11Texture2D *tex = nullptr;
  ID3D11ShaderResourceView *sr = nullptr;
  double lastUse = 0;
  static std::string ownerOf(const Car &c) {
    std::string o;
    for (char q : c.owner) {
      if (q >= 'A' && q <= 'Z') q += 32;
      if (!((q >= 'a' && q <= 'z') || (q >= '0' && q <= '9') || q == '_')) return "";
      o += q;
    }
    return o.size() > 32 ? "" : o;
  }
  static bool tagOk(const std::string &t) {
    if (t.empty() || t.size() > 40) return false;
    for (char q : t)
      if (!((q >= 'a' && q <= 'z') || (q >= 'A' && q <= 'Z') || (q >= '0' && q <= '9'))) return false;
    return true;
  }
  // ---------------------------------------------------------------- main thread
  // once per frame: ask for what is missing, take over at most one finished picture, forget owners that left
  void update(const std::map<int, Vis> &vis, const char *feed) {
    if (broken) return;
    double now = nowSec();
    std::string f(feed);
    for (auto &v : vis) {
      const Car &c = v.second.c;
      if (!tagOk(c.liv)) continue;
      std::string o = ownerOf(c);
      if (o.empty()) continue;
      Slot *s = find(o);
      if (s) s->seen = now;
      if (s && s->tag == c.liv) continue;
      std::string key = o + "/" + c.liv;
      if (asked.count(key)) continue;
      auto q = miss.find(key);
      if (q != miss.end() && now < q->second.next) continue;
      asked.insert(key);
      if (!started) {
        started = true;
        std::thread([this] { work(); }).detach();
      }
      {
        std::lock_guard<std::mutex> l(m);
        jobs.push_back({o, c.liv, std::wstring(f.begin(), f.end())});
      }
      cv.notify_one();
    }
    for (auto &s : slot)
      if (s.used && now - s.seen > 30) s = Slot();
    for (auto &s : slot)
      if (s.used) lastUse = now;
    if (tex && now - lastUse > 120) {
      rel(sr);
      rel(tex);
    }
    Pic p;
    {
      std::lock_guard<std::mutex> l(m);
      if (done.empty()) return;
      p = std::move(done.back());
      done.pop_back();
    }
    std::string key = p.owner + "/" + p.tag;
    asked.erase(key);
    if (!p.ok) {
      Miss &q = miss[key];
      q.n++;
      q.next = p.retry && q.n < 4 ? now + 20 * q.n : 1e18;
      return;
    } // the server did not answer: three more tries; a bad picture: never again
    if (!tex) {
      D3D11_TEXTURE2D_DESC d = {(UINT)WD,
                                (UINT)HT,
                                (UINT)MIPS,
                                (UINT)LAYERS,
                                DXGI_FORMAT_BC7_UNORM_SRGB,
                                {1, 0},
                                D3D11_USAGE_DEFAULT,
                                D3D11_BIND_SHADER_RESOURCE,
                                0,
                                0};
      if (FAILED(dev->CreateTexture2D(&d, 0, &tex)) || FAILED(dev->CreateShaderResourceView(tex, 0, &sr))) {
        rel(sr);
        rel(tex);
        broken = true;
        return;
      }
    }
    Slot *old = find(p.owner), *to = nullptr;
    for (auto &s : slot)
      if (!s.used) {
        to = &s;
        break;
      }
    if (!to) to = old;
    if (!to) {
      Miss &q = miss[key];
      q.next = now + 60;
      return;
    }
    const uint8_t *q = p.bc.data();
    int L = int(to - slot);
    for (int k = 0; k < MIPS; k++) {
      UINT b = ((WD >> k) + 3) / 4, e = ((HT >> k) + 3) / 4;
      ctx->UpdateSubresource(tex, D3D11CalcSubresource(k, L, MIPS), 0, q, b * 16, 0);
      q += (size_t)b * e * 16;
    }
    if (old && old != to) *old = Slot();
    to->owner = p.owner;
    to->tag = p.tag;
    to->num = p.num;
    to->seen = lastUse = now;
    to->used = true;
  }
  Slot *find(const std::string &o) {
    for (auto &s : slot)
      if (s.used && s.owner == o) return &s;
    return nullptr;
  }
  // the number for CarI.fwd.w: 0 = team colours, else 1 + place in the texture + 32 * how the three race
  // numbers are drawn + 864 * which side of the rear wing is turned round
  float of(const Car &c) {
    if (!sr || !tagOk(c.liv)) return 0;
    Slot *s = find(ownerOf(c));
    return s ? float(1 + int(s - slot) + 32 * s->num) : 0.f;
  }
  void bind() {
    if (sr) ctx->PSSetShaderResources(50, 1, &sr);
  }
  // ---------------------------------------------------------------- background thread
  void work() {
    SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
    CoInitializeEx(0, COINIT_MULTITHREADED);
    PWSTR p = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, 0, &p))) {
      dir = std::wstring(p) + L"\\PITWALL";
      CreateDirectoryW(dir.c_str(), 0);
      dir += L"\\liveries";
      CreateDirectoryW(dir.c_str(), 0);
    }
    CoTaskMemFree(p);
    for (;;) {
      Job j;
      {
        std::unique_lock<std::mutex> l(m);
        cv.wait(l, [&] { return !jobs.empty(); });
        j = jobs.front();
        jobs.erase(jobs.begin());
      }
      Pic r;
      r.owner = j.owner;
      r.tag = j.tag;
      try {
        load(j, r);
      } catch (...) {
        r.ok = false;
        r.retry = false;
      }
      if (!r.ok) std::vector<uint8_t>().swap(r.bc);
      std::lock_guard<std::mutex> l(m);
      done.push_back(std::move(r));
    }
  }
  // The finished picture is kept on disk as well (3.8 MB per owner), so from the second start on a livery is
  // there at once.
  static uint64_t sum(const std::vector<uint8_t> &b) {
    uint64_t h = 1469598103934665603ull;
    for (uint8_t c : b) h = (h ^ c) * 1099511628211ull;
    return h;
  }
  static size_t bytes() {
    size_t s = 0;
    for (int k = 0; k < MIPS; k++) s += size_t(((WD >> k) + 3) / 4) * (((HT >> k) + 3) / 4) * 16;
    return s;
  }
  static bool store(const std::wstring &f, const void *a, size_t na, const void *b, size_t nb) {
    std::wstring tmp = f + L".part";
    HANDLE h = CreateFileW(tmp.c_str(), GENERIC_WRITE, 0, 0, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, 0);
    if (h == INVALID_HANDLE_VALUE) return false;
    DWORD g = 0;
    bool w = (!na || (WriteFile(h, a, (DWORD)na, &g, 0) && g == na)) && WriteFile(h, b, (DWORD)nb, &g, 0) &&
             g == nb;
    CloseHandle(h);
    if (w && MoveFileExW(tmp.c_str(), f.c_str(), MOVEFILE_REPLACE_EXISTING)) return true;
    DeleteFileW(tmp.c_str());
    return false;
  }
  static bool sized(const std::wstring &f, size_t least, size_t most) {
    WIN32_FILE_ATTRIBUTE_DATA a;
    return GetFileAttributesExW(f.c_str(), GetFileExInfoStandard, &a) && !a.nFileSizeHigh &&
           a.nFileSizeLow >= least && a.nFileSizeLow <= most;
  }
  void load(const Job &j, Pic &r) {
    std::wstring o(j.owner.begin(), j.owner.end()), t(j.tag.begin(), j.tag.end()),
        f = dir + L"\\" + o + L"_" + t, ready = f + L".v3";
    f += L".png";
    std::vector<uint8_t> b;
    struct Head {
      char id[8];
      int32_t num, size;
      uint64_t sum;
    } hd = {{'P', 'W', 'L', 'I', 'V', '3', 'h', 0}, 0, (int32_t)bytes(), 0};
    if (!dir.empty() && sized(ready, sizeof hd + bytes(), sizeof hd + bytes())) {
      auto v = slurp(ready);
      if (v.size() == sizeof hd + bytes()) {
        Head q;
        memcpy(&q, v.data(), sizeof q);
        r.bc.assign(v.begin() + sizeof q, v.end());
        if (!memcmp(q.id, hd.id, 8) && q.size == hd.size && q.num >= 0 && q.num < 81 && q.sum == sum(r.bc)) {
          r.num = q.num;
          r.ok = true;
          return;
        }
        r.bc.clear();
      }
    }
    auto keep = [&] {
      if (dir.empty()) return;
      hd.num = r.num;
      hd.sum = sum(r.bc);
      if (!store(ready, &hd, sizeof hd, r.bc.data(), r.bc.size())) return;
      WIN32_FIND_DATAW d;
      HANDLE h = FindFirstFileW((dir + L"\\" + o + L"_*.v3").c_str(), &d);
      if (h == INVALID_HANDLE_VALUE) return;
      do {
        std::wstring n = d.cFileName;
        size_t c = n.rfind(L'_');
        if (c == o.size() && n != o + L"_" + t + L".v3") DeleteFileW((dir + L"\\" + n).c_str());
      } while (FindNextFileW(h, &d));
      FindClose(h);
    }; // finished pictures of the owner's older designs go
    if (!dir.empty() && sized(f, 1, LIMIT)) {
      auto v = slurp(f);
      b.assign(v.begin(), v.end());
      if (unpack(b, r)) {
        keep();
        return;
      }
      b.clear();
    }
    DWORD code = 0;
    if (!fetch(j.feed + L"/api/livery/" + o + L".png?v=" + t, b, code)) {
      r.retry = code == 0 || code >= 500;
      return;
    }
    if (!unpack(b, r) || dir.empty()) return;
    store(f, 0, 0, b.data(), b.size());
    keep();
  }
  static bool fetch(const std::wstring &path, std::vector<uint8_t> &out,
                    DWORD &code) { // a plain GET on the server of the race feed, nothing else is sent
    HINTERNET s = WinHttpOpen(L"PITWALL", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, 0, 0, 0);
    if (!s) return false;
    WinHttpSetTimeouts(s, 5000, 5000, 6000, 12000);
    HINTERNET c = WinHttpConnect(s, L"pyzhost.tailca0a48.ts.net", INTERNET_DEFAULT_HTTPS_PORT, 0),
              r = c ? WinHttpOpenRequest(c, L"GET", path.c_str(), 0, WINHTTP_NO_REFERER,
                                         WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE)
                    : 0;
    DWORD never = WINHTTP_OPTION_REDIRECT_POLICY_NEVER, z = sizeof code;
    if (r) WinHttpSetOption(r, WINHTTP_OPTION_REDIRECT_POLICY, &never, sizeof never);
    bool ok =
        r && WinHttpSendRequest(r, 0, 0, 0, 0, 0, 0) && WinHttpReceiveResponse(r, 0) &&
        WinHttpQueryHeaders(r, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, 0, &code, &z, 0) &&
        code == 200;
    uint8_t b[16384];
    DWORD g = 0;
    while (ok) {
      if (!WinHttpReadData(r, b, sizeof b, &g)) {
        ok = false;
        code = 0;
        break;
      }
      if (!g) break;
      if (out.size() + g > LIMIT) {
        ok = false;
        break;
      }
      out.insert(out.end(), b, b + g);
    }
    if (r) WinHttpCloseHandle(r);
    if (c) WinHttpCloseHandle(c);
    WinHttpCloseHandle(s);
    return ok && !out.empty();
  }
  struct F4 {
    float r, g, b, a;
  };
  // what a printer and a paint shop can make of a screen colour: the limits of paintOf() for coloured parts,
  // white and black and grey stay clean
  static V3 pigment(V3 p) {
    float hi = std::max({p.x, p.y, p.z, 0.002f}), lo = std::min({p.x, p.y, p.z}),
          k = smooth(sat(((hi - lo) / hi - 0.15f) / 0.5f)), l = dot(p, V3(0.30f, 0.59f, 0.11f)),
          ye = sat(std::min(p.x, p.y * 2) * 1.2f - p.z * 1.5f);
    p = mix(p, V3(l, l, l), (0.16f - 0.10f * ye) * k);
    float m = std::max({p.x, p.y, p.z, 0.02f}),
          gr = sat((p.y - std::max(p.x * 0.75f, p.z * 0.9f)) / m * 1.6f);
    p = mix(p, V3(l, l, l) * 0.75f, 0.13f * gr * k);
    m = std::max({p.x, p.y, p.z, 0.02f});
    float top = mix(0.80f, 0.48f + 0.10f * ye - 0.22f * gr, k), kn = top * 0.7f,
          q = m <= kn ? m : kn + (top - kn) * (1 - expf(-(m - kn) / (top - kn)));
    return p * (q / m) + V3(0.007f, 0.007f, 0.008f);
  }
  static bool unpack(const std::vector<uint8_t> &f, Pic &out) {
    static const uint8_t SIG[16] = {0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R'};
    if (f.size() < 64 || f.size() > LIMIT || memcmp(f.data(), SIG, 16)) return false;
    auto be = [&](size_t o) { return (UINT)f[o] << 24 | f[o + 1] << 16 | f[o + 2] << 8 | f[o + 3]; };
    UINT n = be(16);
    if (n != be(20) || (n != 1024 && n != 512)) return false;
    std::vector<uint8_t> px;
    {
      IWICImagingFactory *w = nullptr;
      IWICStream *st = nullptr;
      IWICBitmapDecoder *d = nullptr;
      IWICBitmapFrameDecode *fr = nullptr;
      IWICBitmapSource *s = nullptr;
      UINT a = 0, b = 0;
      bool ok =
          SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, 0, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&w))) &&
          SUCCEEDED(w->CreateStream(&st)) &&
          SUCCEEDED(st->InitializeFromMemory((BYTE *)f.data(), (DWORD)f.size())) &&
          SUCCEEDED(CoCreateInstance(CLSID_WICPngDecoder, 0, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&d))) &&
          SUCCEEDED(d->Initialize(st, WICDecodeMetadataCacheOnDemand)) && SUCCEEDED(d->GetFrame(0, &fr)) &&
          SUCCEEDED(fr->GetSize(&a, &b)) && a == n && b == n &&
          SUCCEEDED(WICConvertBitmapSource(GUID_WICPixelFormat32bppBGRA, fr, &s));
      if (ok) {
        px.resize((size_t)n * n * 4);
        ok = SUCCEEDED(s->CopyPixels(0, n * 4, (UINT)px.size(), px.data()));
      }
      rel(s);
      rel(fr);
      rel(d);
      rel(st);
      rel(w);
      if (!ok) return false;
    }
    // An opaque sheet of one colour around the drawing means empty paper, unless the drawing uses that colour
    // as well
    V3 paper;
    bool sheet = false;
    {
      std::map<uint32_t, int> cn;
      auto at = [&](size_t i) {
        uint32_t c;
        memcpy(&c, &px[i * 4], 4);
        return c;
      };
      for (UINT i = 0; i < n; i++)
        for (size_t k : {(size_t)i, (size_t)(n - 1) * n + i, (size_t)i * n, (size_t)i * n + n - 1})
          cn[at(k)]++;
      uint32_t bg = 0;
      int most = 0;
      for (auto &c : cn)
        if (c.second > most) {
          most = c.second;
          bg = c.first;
        }
      if (bg >> 24 == 255 && most > (int)n * 4 * 85 / 100) {
        std::vector<uint8_t> out((size_t)n * n);
        std::vector<int> q;
        auto add = [&](int i) {
          if (!out[i] && at(i) == bg) {
            out[i] = 1;
            q.push_back(i);
          }
        };
        for (UINT i = 0; i < n; i++) {
          add(i);
          add((n - 1) * n + i);
          add(i * n);
          add(i * n + n - 1);
        }
        for (size_t k = 0; k < q.size(); k++) {
          int i = q[k], x = i % n;
          if (x) add(i - 1);
          if (x < (int)n - 1) add(i + 1);
          if (i >= (int)n) add(i - n);
          if (i < int((n - 1) * n)) add(i + n);
        }
        size_t in = 0;
        for (size_t i = 0; i < out.size(); i++)
          if (!out[i] && at(i) == bg) in++;
        if (q.size() > (size_t)n * n * 3 / 10 && in * 100 < (out.size() - q.size()) * 6) {
          sheet = true;
          paper = V3((bg >> 16 & 255) / 255.f, (bg >> 8 & 255) / 255.f, (bg & 255) / 255.f);
          for (int i : q) memset(&px[(size_t)i * 4], 0, 4);
        }
      }
    }
    std::vector<F4> im((size_t)n * n);
    for (size_t i = 0; i < im.size(); i++) {
      const uint8_t *p = &px[i * 4];
      float a = p[3] / 255.f, k = a / 255;
      im[i] = {p[2] * k, p[1] * k, p[0] * k, a};
    }
    std::vector<uint8_t>().swap(px); // colour already multiplied with its cover, still in screen numbers:
                                     // there a half covered pixel at an edge really is half way
    carryOn(im, n, sheet ? &paper : nullptr);
    out.num = numbers(im, n) + 27 * wingText(im, n, out.owner);
    im = enlarge(im, n);
    // from here on real light: only so can the small versions be averaged without dark seams
    std::vector<float> lin(1025);
    for (int i = 0; i < 1025; i++) {
      float c = i / 1024.f;
      lin[i] = c <= 0.04045f ? c / 12.92f : powf((c + 0.055f) / 1.055f, 2.4f);
    }
    auto D = [&](float c) {
      c = clampf(c, 0, 1) * 1024;
      int i = std::min(1023, (int)c);
      return mix(lin[i], lin[i + 1], c - i);
    };
    rows(HT, [&](int y0, int y1) {
      F4 last = {-1, 0, 0, 0};
      V3 v;
      for (size_t i = (size_t)y0 * WD; i < (size_t)y1 * WD; i++) {
        F4 &p = im[i];
        if (p.a < 0.002f) {
          p = {};
          continue;
        }
        if (memcmp(&p, &last, sizeof p)) {
          last = p;
          v = pigment(V3(D(p.r / p.a), D(p.g / p.a), D(p.b / p.a)));
        }
        p = {v.x * p.a, v.y * p.a, v.z * p.a, p.a};
      }
    });
    std::vector<uint8_t> enc(4096);
    for (int i = 0; i < 4096; i++) {
      float c = powf((i + 0.5f) / 4096, 2);
      enc[i] = (uint8_t)(255 * (c <= 0.0031308f ? c * 12.92f : 1.055f * powf(c, 1 / 2.4f) - 0.055f) + 0.5f);
    }
    auto E = [&](float c) { return enc[std::max(0, std::min(4095, (int)(sqrtf(std::max(0.f, c)) * 4096)))]; };
    out.bc.assign(bytes(), 0);
    std::vector<uint8_t> q;
    int w = WD, h = HT;
    size_t at = 0;
    for (int k = 0; k < MIPS; k++) {
      q.resize((size_t)w * h * 4);
      int bw = (w + 3) / 4, bh = (h + 3) / 4;
      rows(h, [&](int y0, int y1) {
        for (size_t i = (size_t)y0 * w; i < (size_t)y1 * w; i++) {
          q[i * 4] = E(im[i].r);
          q[i * 4 + 1] = E(im[i].g);
          q[i * 4 + 2] = E(im[i].b);
          q[i * 4 + 3] = (uint8_t)(clampf(im[i].a, 0, 1) * 255 + 0.5f);
        }
      });
      rows(bh, [&](int y0, int y1) {
        for (int y = y0; y < y1; y++)
          for (int x = 0; x < bw; x++) {
            uint8_t b[64];
            for (int j = 0; j < 16; j++)
              memcpy(b + j * 4,
                     &q[((size_t)std::min(y * 4 + j / 4, h - 1) * w + std::min(x * 4 + j % 4, w - 1)) * 4],
                     4);
            bc7(b, &out.bc[at + ((size_t)y * bw + x) * 16]);
          }
      });
      at += (size_t)bw * bh * 16;
      int W2 = w / 2, H2 = h / 2;
      std::vector<F4> d((size_t)W2 * H2);
      for (int y = 0; y < H2; y++)
        for (int x = 0; x < W2; x++) {
          F4 &t = d[(size_t)y * W2 + x], *a = &im[(size_t)y * 2 * w + x * 2], *b = a + w;
          t = {(a[0].r + a[1].r + b[0].r + b[1].r) / 4, (a[0].g + a[1].g + b[0].g + b[1].g) / 4,
               (a[0].b + a[1].b + b[0].b + b[1].b) / 4, (a[0].a + a[1].a + b[0].a + b[1].a) / 4};
        }
      im.swap(d);
      w = W2;
      h = H2;
    }
    return out.ok = true;
  }
  // rows 0 to n shared between three threads, all below the drawing thread
  template <class F> static void rows(int n, F f) {
    if (n < 64) {
      f(0, n);
      return;
    }
    std::thread t[2];
    for (int i = 0; i < 2; i++)
      t[i] = std::thread([&, i] {
        SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL);
        f(n * (i + 1) / 3, n * (i + 2) / 3);
      });
    f(0, n / 3);
    for (auto &q : t) q.join();
  }
  // ---------------------------------------------------------------- from the player's sheet to our car
  // Where a point of our texture lies in the sheet (in 1024ths of it). The site's box-to-box fit, and on top
  // of it what our car needs because it is shaped differently: the end plates of the rear wing get the whole
  // end plate of the template, and the flank of the side pod, which is low and falls away to the back, gets
  // the band of the sheet with the lettering (top at height T, k times as high as the flank) laid along its
  // upper edge, so words are not cut there.
  struct Fit {
    float T = 0.51f, k = 1, rest = 0;
    bool ridge = false;
  };
  static float table(const float *t, float x) {
    float f = clampf((x + 1.75f) * 4, 0, 7.999f);
    int i = (int)f;
    return mix(t[i], t[i + 1], f - i);
  }
  static float podTop(float x) {
    static const float t[9] = {0.215f, 0.265f, 0.326f, 0.387f, 0.442f, 0.490f, 0.517f, 0.539f, 0.555f};
    return table(t, x);
  } // upper edge of the flank
  static float podEnd(float x) {
    static const float t[9] = {0.274f, 0.345f, 0.420f, 0.480f, 0.556f, 0.650f, 0.700f, 0.700f, 0.700f};
    return table(t, x);
  } // above this line it is the engine cover
  static float ridge(float x) {
    static const float t[10] = {0.480f, 0.538f, 0.595f, 0.650f, 0.711f,
                                0.775f, 0.827f, 0.888f, 0.920f, 0.935f};
    float f = clampf((x + 2.75f) * 4, 0, 8.999f);
    int i = (int)f;
    return mix(t[i], t[i + 1], f - i) - 0.015f;
  } // where the engine cover turns from the side to its narrow back
  static void place(int view, float px, float py, const Fit &f, float &X, float &Y) {
    float x = (view == 1 ? WD - px : px) / 340 - 3.355f;
    if (view == 2 && f.ridge && fabsf(py - 1056) < 0.14f * 340 && x > -2.7f && x < -0.45f) {
      X = 1024 * (0.54962f + x * 0.156858f);
      Y = 255.2f - ridge(x) * 182.345f;
      if (py < 1056) {
        X = 1023 - X;
        Y += 274;
      }
      return;
    } // words drawn on the top view are wider than this back and would leave scraps of letters there: it
      // takes the colour of the side instead
    if (view == 2) {
      X = 1024 * (0.54962f + x * 0.156858f);
      Y = 1024 * (0.77832f + (py - 1056) / 340 * 0.194414f);
      return;
    }
    float y = (360.28f - (py - 352 * view)) / 340;
    X = 1024 * (0.54962f + x * 0.156858f);
    if (X < 126) {
      Y = 255.2f - y * 182.345f;
      X = 52.7f + (X - 31.6f) * 0.6464f;
      Y = 70.1f + (Y - 65.9f) * 0.7222f;
    } else {
      if (x > -1.75f && x < 0.15f && y < podEnd(x))
        y = clampf(f.T - (podTop(x) - 0.012f - y) * f.k * (1 + clampf(-1.2f - x, 0, 0.5f)), 0.02f, f.T);
      else if (x > -2.4f && x < -0.4f)
        y = std::max(y, f.rest - std::max(0.f, -1.8f - x) * 0.9f);
      Y = 255.2f - y * 182.345f;
    }
    if (view == 1) {
      X = 1023 - X;
      Y += 274;
    }
  }
  // the band for the pod: as much lettering as possible inside, as little as possible cut by its borders, not
  // far from the site's place. The same for both sides. rest: tall letters would show their upper half once
  // more on the engine cover, there the quietest row just above them is carried down instead
  static Fit band(const std::vector<F4> &im, int n) {
    Fit best;
    const int d = 1024 / n, R = 160;
    float cross = 0;
    float in[R + 1] = {}, all[R + 1] = {}, up[R + 1] = {}, cov[R + 1] = {};
    auto step = [&](int x, int y) {
      const F4 &p = im[(size_t)y * n + x + 1], &q = im[(size_t)y * n + x - 1];
      return std::max({fabsf(p.r - q.r), fabsf(p.g - q.g), fabsf(p.b - q.b), 0.7f * fabsf(p.a - q.a)});
    };
    for (int j = 0; j < R; j++) {
      float y = j * 0.005f, a = 0, b = 0, c = 0, e = 0;
      for (int view = 0; view < 2; view++) {
        int sy = int(255.2f - y * 182.345f + 274 * view) / d;
        for (int X = 256; X < 579; X += d) {
          int sx = (view ? 1022 - X : X) / d;
          float g = step(sx, sy);
          if (g < 0.22f) continue;
          float x = (X / 1024.f - 0.54962f) / 0.156858f;
          if (x < -0.45f) e += g;
          if (X < 362) continue;
          b += g;
          if (x > -0.55f || y < podEnd(x))
            a += g;
          else
            c += g;
        }
      }
      in[j + 1] = in[j] + a * a * d * d;
      all[j + 1] = all[j] + b * b * d * d;
      up[j + 1] = up[j] + c * c * d * d;
      cov[j + 1] = cov[j] + e * e * d * d;
    } // squares: rows of letters are full of borders, stripes and dots have few
    for (float z : {-0.13f, -0.10f, -0.07f, 0.07f, 0.10f, 0.13f})
      for (int X = 209; X < 482; X += d) {
        float g = step(X / d, int(1024 * (0.77832f + z * 0.194414f)) / d);
        if (g >= 0.22f) cross += g;
      }
    best.ridge = cross > 20;
    float tot = in[R];
    if (tot < 20) return best;
    float bs = -1e9f;
    auto I = [&](const float *s, float a, float b) {
      return s[std::max(0, std::min(R, int(b * 200 + 0.5f)))] -
             s[std::max(0, std::min(R, int(a * 200 + 0.5f)))];
    };
    for (float T = 0.36f; T < 0.725f; T += 0.01f)
      for (float k = 1; k < 2.6f; k += 0.25f) {
        float H = 0.22f * k,
              s = I(in, T - H, T) -
                  (I(all, T - 0.01f, T + 0.015f) + I(in, T - H - 0.01f, T - H + 0.01f)) * H / 0.0225f -
                  tot * (0.5f * (k - 1) + 0.6f * fabsf(T - 0.51f));
        if (s > bs) {
          bs = s;
          best.T = T;
          best.k = k;
        }
      }
    if (bs < -0.15f * tot) {
      best.T = 0.51f;
      best.k = 1;
      return best;
    }
    if (I(up, 0, best.T) > 0.03f * tot) {
      float least = 0.004f * tot;
      for (float y = best.T - 0.06f; y < best.T + 0.065f; y += 0.005f) {
        float s = I(cov, y - 0.01f, y + 0.015f);
        if (s < least) {
          least = s;
          best.rest = y;
        }
      }
    }
    return best;
  }
  // the mean over a small round neighbourhood
  static void blur(std::vector<float> &a, int n, int ch, float s) {
    int r = int(3 * s + 1);
    std::vector<float> k(2 * r + 1), t(a.size());
    float q = 0;
    for (int i = -r; i <= r; i++) q += k[i + r] = expf(-0.5f * i * i / (s * s));
    for (float &v : k) v /= q;
    rows(n, [&](int y0, int y1) {
      for (int y = y0; y < y1; y++)
        for (int x = 0; x < n; x++)
          for (int c = 0; c < ch; c++) {
            float v = 0;
            for (int i = -r; i <= r; i++)
              v += k[i + r] * a[((size_t)y * n + std::max(0, std::min(n - 1, x + i))) * ch + c];
            t[((size_t)y * n + x) * ch + c] = v;
          }
    });
    rows(n, [&](int y0, int y1) {
      size_t w = (size_t)n * ch;
      for (int y = y0; y < y1; y++) {
        float *o = &a[y * w];
        std::fill(o, o + w, 0.f);
        for (int i = -r; i <= r; i++) {
          const float *p = &t[std::max(0, std::min(n - 1, y + i)) * w], m = k[i + r];
          for (size_t x = 0; x < w; x++) o[x] += m * p[x];
        }
      }
    });
  }
  // To the size of the texture with borders like cut vinyl. Most sheets are drawn without soft edges, so a
  // slanting line is a staircase of pixels. For every pixel near a border the direction of the border is
  // measured (over a wide neighbourhood where it runs straight, a small one at corners and letters), the
  // colour is averaged along it, which turns stairs into a line, and then the passage from one colour to the
  // other is pulled together across it.
  static std::vector<F4> enlarge(const std::vector<F4> &im, int n) {
    const int d = 1024 / n;
    const Fit fit = band(im, n);
    struct Dir {
      float x, y, len, e;
    };
    std::vector<Dir> dir((size_t)n * n);
    {
      std::vector<float> b((size_t)n * n * 4), t((size_t)n * n * 3), u;
      memcpy(b.data(), im.data(), b.size() * 4);
      blur(b, n, 4, 0.6f);
      for (int y = 1; y < n - 1; y++)
        for (int x = 1; x < n - 1; x++) {
          const float *p = &b[((size_t)y * n + x) * 4];
          float a = 0, c = 0, e = 0;
          for (int i = 0; i < 4; i++) {
            float gx = (p[4 + i] - p[i - 4]) / 2, gy = (p[4 * n + i] - p[i - 4 * n]) / 2;
            a += gx * gx;
            c += gx * gy;
            e += gy * gy;
          }
          float *o = &t[((size_t)y * n + x) * 3];
          o[0] = a;
          o[1] = c;
          o[2] = e;
        }
      u = t;
      blur(t, n, 3, 1.2f);
      blur(u, n, 3, 3.5f);
      rows(n, [&](int y0, int y1) {
        for (size_t i = (size_t)y0 * n; i < (size_t)y1 * n; i++) {
          auto look = [](const float *p, float &th, float &co, float &e) {
            float q = sqrtf((p[0] - p[2]) * (p[0] - p[2]) + 4 * p[1] * p[1]);
            e = (p[0] + p[2] + q) / 2;
            co = q / (p[0] + p[2] + 1e-5f);
            th = 0.5f * atan2f(2 * p[1], p[0] - p[2]);
          };
          float ts, cs, es, tb, cb, eb;
          look(&t[i * 3], ts, cs, es);
          Dir &o = dir[i];
          o = {0, 0, 0, es};
          if (es < 0.0001f) continue;
          look(&u[i * 3], tb, cb, eb);
          float dt = tb - ts;
          if (dt > 1.5708f) dt -= 3.14159f;
          if (dt < -1.5708f) dt += 3.14159f;
          float big = fabsf(dt) < 0.45f && es > 0.0004f ? sat((cb - 0.80f) / 0.12f) : 0, th = ts + dt * big,
                co = mix(cs, cb, big);
          o.x = -sinf(th);
          o.y = cosf(th);
          o.len = mix(1.6f, 14.f, big) * sat((co - 0.35f) / 0.4f);
        }
      });
    }
    auto pick = [&](float x, float y) {
      x = clampf(x, 0, n - 1.001f);
      y = clampf(y, 0, n - 1.001f);
      int a = (int)x, b = (int)y;
      float u = x - a, v = y - b;
      const F4 *p = &im[(size_t)b * n + a], *q = p + n;
      float w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v;
      return F4{p[0].r * w0 + p[1].r * w1 + q[0].r * w2 + q[1].r * w3,
                p[0].g * w0 + p[1].g * w1 + q[0].g * w2 + q[1].g * w3,
                p[0].b * w0 + p[1].b * w1 + q[0].b * w2 + q[1].b * w3,
                p[0].a * w0 + p[1].a * w1 + q[0].a * w2 + q[1].a * w3};
    };
    auto way = [&](float x, float y, float hx, float hy) {
      x = clampf(x, 0, n - 1.001f);
      y = clampf(y, 0, n - 1.001f);
      int a = (int)x, b = (int)y;
      float u = x - a, v = y - b, w[4] = {(1 - u) * (1 - v), u * (1 - v), (1 - u) * v, u * v};
      Dir r = {};
      for (int i = 0; i < 4; i++) {
        const Dir &p = dir[(size_t)(b + i / 2) * n + a + i % 2];
        if (hx == 0 && hy == 0) {
          hx = p.x;
          hy = p.y;
        }
        float s = p.x * hx + p.y * hy < 0 ? -w[i] : w[i];
        r.x += p.x * s;
        r.y += p.y * s;
        r.len += p.len * w[i];
        r.e += p.e * w[i];
      }
      float l = sqrtf(r.x * r.x + r.y * r.y);
      if (l > 1e-4f) {
        r.x /= l;
        r.y /= l;
      } else
        r.x = r.y = 0;
      return r;
    };
    std::vector<F4> o((size_t)WD * HT), im2;
    struct Edge {
      int i;
      float dx, dy;
    };
    std::vector<Edge> edges;
    std::mutex lock;
    rows(HT, [&](int y0, int y1) {
      std::vector<Edge> mine;
      for (int y = y0; y < y1; y++) {
        int view = y / 352 > 1 ? 2 : y / 352;
        for (int x = 0; x < WD; x++) {
          float X, Y;
          place(view, x + 0.5f, y + 0.5f, fit, X, Y);
          X = X / d - 0.5f;
          Y = Y / d - 0.5f;
          F4 c = pick(X, Y);
          F4 &r = o[(size_t)y * WD + x];
          r = c;
          Dir t = way(X, Y, 0, 0);
          if (t.e < 0.0008f || (t.x == 0 && t.y == 0)) continue;
          float wt = 1, sg = std::max(0.3f, t.len * 0.6f);
          for (int side = -1; side < 2; side += 2) {
            float hx = t.x * side, hy = t.y * side, qx = X, qy = Y, w = 1, fall = expf(-0.32f / (sg * sg)),
                  ff = fall * fall;
            for (int k = 1; k < 29; k++) {
              w *= fall;
              fall *= ff;
              if (w < 0.03f) break;
              qx += hx * 0.8f;
              qy += hy * 0.8f;
              int gx = (int)(qx + 0.5f), gy = (int)(qy + 0.5f);
              if (qx < 0 || qy < 0 || gx >= n || gy >= n) break;
              const Dir &g = dir[(size_t)gy * n + gx];
              float si = g.x * hx + g.y * hy < 0 ? -1.f : 1.f;
              if (g.e < 0.0005f || (g.x * t.x + g.y * t.y) * si * side < 0.94f) break;
              hx = g.x * si;
              hy = g.y * si;
              F4 s = pick(qx, qy);
              c.r += s.r * w;
              c.g += s.g * w;
              c.b += s.b * w;
              c.a += s.a * w;
              wt += w;
            }
          }
          r = {c.r / wt, c.g / wt, c.b / wt, c.a / wt};
          float X1, Y1, X2, Y2;
          place(view, x + 1.5f, y + 0.5f, fit, X1, Y1);
          place(view, x + 0.5f, y + 1.5f, fit, X2, Y2);
          float a = (X1 / d - 0.5f - X), b = clampf(Y2 / d - 0.5f - Y, 0.1f, 2.5f),
                s = clampf(Y1 / d - 0.5f - Y, -1, 1);
          a = (a < 0 ? -1 : 1) * clampf(fabsf(a), 0.1f, 1.5f);
          float ux = t.y * 1.15f / a, uy = (-t.x * 1.15f - s * ux) / b;
          mine.push_back({y * WD + x, clampf(ux, -9, 9), clampf(uy, -9, 9)});
        }
      }
      std::lock_guard<std::mutex> l(lock);
      edges.insert(edges.end(), mine.begin(), mine.end());
    });
    im2 = o;
    rows((int)edges.size(), [&](int e0, int e1) {
      for (int e = e0; e < e1; e++) {
        const Edge &g = edges[e];
        int x = g.i % WD, y = g.i / WD;
        if (x < 10 || y < 10 || x > WD - 12 || y > HT - 12) continue;
        F4 P[13];
        for (int k = 0; k < 13; k++) {
          float qx = x + g.dx * (k - 6) / 6, qy = y + g.dy * (k - 6) / 6;
          int a = (int)qx, b = (int)qy;
          float u = qx - a, v = qy - b;
          const F4 *p = &im2[(size_t)b * WD + a], *q = p + WD;
          float w0 = (1 - u) * (1 - v), w1 = u * (1 - v), w2 = (1 - u) * v, w3 = u * v;
          P[k] = {p[0].r * w0 + p[1].r * w1 + q[0].r * w2 + q[1].r * w3,
                  p[0].g * w0 + p[1].g * w1 + q[0].g * w2 + q[1].g * w3,
                  p[0].b * w0 + p[1].b * w1 + q[0].b * w2 + q[1].b * w3,
                  p[0].a * w0 + p[1].a * w1 + q[0].a * w2 + q[1].a * w3};
        }
        auto sub = [](const F4 &a, const F4 &b) { return F4{a.r - b.r, a.g - b.g, a.b - b.b, a.a - b.a}; };
        auto dot4 = [](const F4 &a, const F4 &b) { return a.r * b.r + a.g * b.g + a.b * b.b + a.a * b.a; };
        F4 u = sub(P[7], P[5]);
        float l = sqrtf(dot4(u, u)) + 1e-6f;
        u = {u.r / l, u.g / l, u.b / l, u.a / l};
        float pr[13];
        for (int k = 0; k < 13; k++) pr[k] = dot4(P[k], u);
        int ia = 6, ib = 6;
        for (int k = 5; k >= 0; k--) {
          if (pr[k] < pr[ia] - 0.001f)
            ia = k;
          else if (pr[k] > pr[ia] + 0.004f)
            break;
        }
        for (int k = 7; k < 13; k++) {
          if (pr[k] > pr[ib] + 0.001f)
            ib = k;
          else if (pr[k] < pr[ib] - 0.004f)
            break;
        }
        float r = pr[ib] - pr[ia];
        if (r < 0.04f) continue;
        float t0 = (pr[6] - pr[ia]) / r, t = sat((t0 - 0.5f) * 2.6f + 0.5f);
        F4 D = sub(P[ib], P[ia]), A = P[ia], c = P[6],
           off = {c.r - A.r - D.r * t0, c.g - A.g - D.g * t0, c.b - A.b - D.b * t0, c.a - A.a - D.a * t0};
        float res = sqrtf(dot4(off, off)) / (sqrtf(dot4(D, D)) + 1e-3f),
              k = sat((r - 0.04f) / 0.08f) * sat((0.22f - res) / 0.12f);
        if (k <= 0) continue;
        F4 &z = o[g.i];
        z = {mix(c.r, A.r + D.r * t, k), mix(c.g, A.g + D.g * t, k), mix(c.b, A.b + D.b * t, k),
             mix(c.a, A.a + D.a * t, k)};
      }
    });
    return o;
  }
  // Many liveries are painted exactly inside the outline of the old template, with nothing (or a dark line)
  // around it. Our car has another outline, so there the paint is carried on outwards, up to 60 pixels, from
  // a little inside the edge. Only for views that are mostly painted, and only from the empty space around
  // the drawing: holes in it and loose logos on an empty sheet stay as the player made them.
  static void carryOn(std::vector<F4> &im, int n, const V3 *paper) {
    int d = 1024 / n;
    static const int V[3][4] = {{0, 1024, 20, 294}, {0, 1024, 294, 568}, {0, 1024, 568, 1024}};
    for (auto &v : V) {
      int x0 = v[0] / d, x1 = v[1] / d, y0 = v[2] / d, y1 = v[3] / d, w = x1 - x0, h = y1 - y0;
      std::vector<uint8_t> out((size_t)w * h);
      std::vector<int> q;
      size_t full = 0;
      auto A = [&](int i) -> F4 & { return im[(size_t)(y0 + i / w) * n + x0 + i % w]; };
      for (int i = 0; i < w * h; i++) {
        int x = i % w, y = i / w;
        if (A(i).a > 0.5f)
          full++;
        else if (x == 0 || y == 0 || x == w - 1 || y == h - 1) {
          out[i] = 1;
          q.push_back(i);
        }
      }
      if (full < (size_t)w * h / 4 || q.empty()) continue;
      auto spread = [&](int a, auto &&f) {
        int x = a % w;
        if (x > 0) f(a - 1);
        if (x < w - 1) f(a + 1);
        if (a >= w) f(a - w);
        if (a < w * (h - 1)) f(a + w);
      };
      for (size_t k = 0; k < q.size(); k++)
        spread(q[k], [&](int b) {
          if (!out[b] && A(b).a <= 0.5f) {
            out[b] = 1;
            q.push_back(b);
          }
        });
      std::vector<int> rim = q;
      for (int s = 0; s < (d == 1 ? 7 : 4); s++) {
        std::vector<int> nx;
        for (int a : rim)
          spread(a, [&](int b) {
            if (!out[b]) {
              out[b] = 1;
              nx.push_back(b);
            }
          });
        rim.swap(nx);
        q.insert(q.end(), rim.begin(), rim.end());
      } // drop the outline itself, it is only the border of the template
      std::vector<int> from((size_t)w * h, -1), ring;
      for (int a : q)
        spread(a, [&](int b) {
          if (!out[b] && from[b] < 0) {
            from[b] = b;
            ring.push_back(b);
          }
        });
      int reach = 60 / d; // every empty pixel takes the nearest painted one
      for (int s = 0; s < reach * 3 / 2 && !ring.empty(); s++) {
        std::vector<int> nx;
        for (int a : ring)
          spread(a, [&](int b) {
            if (!out[b]) return;
            int f = from[a], dx = f % w - b % w, dy = f / w - b / w, now = dx * dx + dy * dy;
            if (now > reach * reach) return;
            if (from[b] >= 0) {
              int ex = from[b] % w - b % w, ey = from[b] / w - b / w;
              if (ex * ex + ey * ey <= now) return;
            } else
              nx.push_back(b);
            from[b] = f;
          });
        ring.swap(nx);
      }
      std::vector<F4> put(q.size());
      for (size_t j = 0; j < q.size(); j++)
        if (from[q[j]] >= 0) {
          int f = from[q[j]], X = f % w, Y = f / w, k = 0;
          F4 s = {};
          for (int y = std::max(0, Y - 2); y <= std::min(h - 1, Y + 2); y++)
            for (int x = std::max(0, X - 2); x <= std::min(w - 1, X + 2); x++)
              if (!out[y * w + x]) {
                const F4 &p = A(y * w + x);
                s.r += p.r;
                s.g += p.g;
                s.b += p.b;
                s.a += p.a;
                k++;
              }
          s = {s.r / k, s.g / k, s.b / k, s.a / k};
          float near_ = 1e9f;
          for (int y = std::max(0, Y - 2); y <= std::min(h - 1, Y + 2); y++)
            for (int x = std::max(0, X - 2); x <= std::min(w - 1, X + 2); x++)
              if (!out[y * w + x]) {
                const F4 &p = A(y * w + x);
                float e = fabsf(p.r - s.r) + fabsf(p.g - s.g) + fabsf(p.b - s.b) + fabsf(p.a - s.a);
                if (e < near_) {
                  near_ = e;
                  put[j] = p;
                }
              }
        } // the most ordinary of the pixels there: a speck must not become a streak, and a border stays a
          // border
      for (size_t j = 0; j < q.size(); j++)
        if (int a = q[j]; from[a] >= 0)
          A(a) = put[j];
        else if (paper)
          A(a) = {paper->x, paper->y, paper->z, 1};
    }
  }
  // The rear wing has one place in the sheet but two sides, so words on it always read backwards on one of
  // them; which one depends on how the player drew them. Windows can read: the words of the two side views
  // are looked for on the wing, as drawn and mirrored. 1: drawn mirrored, the side facing forward has to be
  // turned round, 2: drawn plainly, the side facing back, 0: no known word there, nothing is turned.
  static std::string readText(const std::vector<F4> &im, int n, int x0, int y0, int x1, int y1, int turn,
                              bool mirror) {
    namespace G = winrt::Windows::Graphics::Imaging;
    const int d = 1024 / n, k = 3 * d;
    x0 /= d;
    x1 /= d;
    y0 /= d;
    y1 /= d;
    const int w = (x1 - x0) * k, h = (y1 - y0) * k, Wd = turn ? h : w, Hd = turn ? w : h;
    std::vector<uint8_t> b((size_t)Wd * Hd * 4, 255);
    for (int y = 0; y < Hd; y++)
      for (int x = 0; x < Wd; x++) {
        int u = mirror ? Wd - 1 - x : x,
            sx = turn == 1   ? y
                 : turn == 2 ? w - 1 - y
                             : u,
            sy = turn == 1   ? h - 1 - u
                 : turn == 2 ? u
                             : y;
        float fx = clampf((sx + 0.5f) / k - 0.5f, 0, x1 - x0 - 1.001f) + x0,
              fy = clampf((sy + 0.5f) / k - 0.5f, 0, y1 - y0 - 1.001f) + y0;
        int a = (int)fx, c = (int)fy;
        float s = fx - a, t = fy - c;
        const F4 *p = &im[(size_t)c * n + a], *q = p + n;
        auto L = [](const F4 &v) { return v.r * 0.3f + v.g * 0.59f + v.b * 0.11f; };
        float l = mix(mix(L(p[0]), L(p[1]), s), mix(L(q[0]), L(q[1]), s), t);
        uint8_t *o = &b[((size_t)y * Wd + x) * 4];
        o[0] = o[1] = o[2] = (uint8_t)(clampf(l, 0, 1) * 255);
      }
    std::string r;
    auto e = winrt::Windows::Media::Ocr::OcrEngine::TryCreateFromUserProfileLanguages();
    if (!e || std::max(Wd, Hd) > (int)e.MaxImageDimension()) return r;
    auto buf = winrt::Windows::Security::Cryptography::CryptographicBuffer::CreateFromByteArray(b);
    auto pic = G::SoftwareBitmap::CreateCopyFromBuffer(buf, G::BitmapPixelFormat::Bgra8, Wd, Hd,
                                                       G::BitmapAlphaMode::Ignore);
    for (auto &&line : e.RecognizeAsync(pic).get().Lines()) {
      for (auto &&word : line.Words()) {
        for (wchar_t c : word.Text())
          if (c < 128 && isalnum(c)) r += (char)tolower(c);
        r += ' ';
      }
    }
    return r;
  }
  static int wingText(const std::vector<F4> &im, int n, const std::string &owner,
                      std::string *note = nullptr) {
    try {
      std::set<std::string> known;
      std::string cur, s = readText(im, n, 0, 40, 1024, 276, 0, false) + " " +
                           readText(im, n, 0, 314, 1024, 550, 0, false) + " " + owner + " ";
      for (char c : s)
        if (c != ' ')
          cur += c;
        else {
          if (cur.size() >= 4) known.insert(cur);
          cur.clear();
        }
      if (note) *note = "sides: " + s;
      int best[2] = {};
      for (int m = 0; m < 2; m++)
        for (int t = 1; t < 7; t++) {
          static const int X[3][2] = {{0, 150}, {10, 74}, {56, 140}};
          const int *z = X[(t - 1) / 2];
          std::string r = readText(im, n, z[0], 588, z[1], 1006, 2 - t % 2, m == 1), c;
          for (char q : r)
            if (q != ' ') c += q;
          if (note) *note += "| " + std::string(m ? "mirrored " : "plain ") + r;
          int sc = 0;
          for (auto &w : known) {
            std::vector<int> D(c.size() + 1, 0);
            for (size_t i = 1; i <= w.size(); i++) {
              int dg = D[0];
              D[0] = (int)i;
              for (size_t j = 1; j <= c.size(); j++) {
                int up = D[j];
                D[j] = std::min({up + 1, D[j - 1] + 1, dg + (w[i - 1] != c[j - 1])});
                dg = up;
              }
            }
            if (*std::min_element(D.begin(), D.end()) * 4 <= (int)w.size()) sc += (int)w.size();
          }
          best[m] = std::max(best[m], sc);
        } // a word may have one wrong letter in four
      return best[1] >= best[0] + 3 ? 1 : best[0] >= best[1] + 3 ? 2 : 0;
    } catch (...) {
      return 0;
    }
  } // no text recognition on this machine: leave it as drawn
  // Our own race numbers stay where the livery is one calm surface: 0 leave the number out, 1 dark, 2 white;
  // fin right + 3 * fin left + 9 * nose
  static int numbers(const std::vector<F4> &im, int n_) {
    auto look = [&](int x0, int x1, int y0, int y1, int cx, int cy) {
      double s = 0, s2 = 0, a = 0, ne = 0;
      int n = 0, nn = 0, d = 1024 / n_;
      for (int y = y0; y < y1; y += d)
        for (int x = x0; x < x1; x += d) {
          const F4 &p = im[(size_t)(y / d) * n_ + x / d];
          if (p.a < 0.5f) continue;
          float q = 0.92f * (p.r * 0.3f + p.g * 0.59f + p.b * 0.11f) / p.a;
          s += q;
          s2 += q * q;
          n++;
          if (abs(x - cx) < 16 && abs(y - cy) < 10) {
            ne += q;
            nn++;
          }
        }
      if (!nn) return 1;
      a = s / n;
      double dev = sqrt(std::max(0.0, s2 / n - a * a));
      if (dev > 0.085) return 0;
      return ne / nn > 0.53 ? 1 : 2;
    };
    return look(251, 491, 80, 124, 311, 102) + 3 * look(532, 772, 354, 398, 712, 376) +
           9 * look(837, 883, 775, 819, 860, 797);
  }
  // one 4 x 4 block in BC7 mode 6: a line through the colours of the block with 16 steps
  static void bc7(const uint8_t *p, uint8_t *out) {
    static const int WT[16] = {0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64};
    float mean[4] = {}, cv[4][4] = {}, ax[4];
    for (int i = 0; i < 64; i++) mean[i & 3] += p[i] / 16.f;
    for (int i = 0; i < 16; i++)
      for (int a = 0; a < 4; a++)
        for (int b = 0; b < 4; b++) cv[a][b] += (p[i * 4 + a] - mean[a]) * (p[i * 4 + b] - mean[b]);
    {
      int k = 0;
      for (int a = 1; a < 4; a++)
        if (cv[a][a] > cv[k][k]) k = a;
      for (int a = 0; a < 4; a++) ax[a] = cv[k][a];
    }
    for (int k = 0; k < 5; k++) {
      float t[4] = {}, l = 0;
      for (int a = 0; a < 4; a++) {
        for (int b = 0; b < 4; b++) t[a] += cv[a][b] * ax[b];
        l += t[a] * t[a];
      }
      if (l < 1e-9f) break;
      l = 1 / sqrtf(l);
      for (int a = 0; a < 4; a++) ax[a] = t[a] * l;
    }
    float ll = 0;
    for (float a : ax) ll += a * a;
    if (ll < 1e-9f) ll = 1;
    float lo = 1e9f, hi = -1e9f;
    for (int i = 0; i < 16; i++) {
      float d = 0;
      for (int a = 0; a < 4; a++) d += (p[i * 4 + a] - mean[a]) * ax[a] / ll;
      lo = std::min(lo, d);
      hi = std::max(hi, d);
    }
    float e[2][4];
    for (int a = 0; a < 4; a++) {
      e[0][a] = clampf(mean[a] + ax[a] * lo, 0, 255);
      e[1][a] = clampf(mean[a] + ax[a] * hi, 0, 255);
    }
    int bq[2][4] = {}, bp[2] = {}, bi[16] = {};
    float best = 1e18f;
    for (int round = 0; round < 2; round++) {
      int q[2][4], pb[2], v[2][4], id[16];
      for (int s = 0; s < 2; s++) {
        float be = 1e18f;
        for (int b = 0; b < 2; b++) {
          int t[4];
          float er = 0;
          for (int a = 0; a < 4; a++) {
            t[a] = std::max(0, std::min(127, (int)floorf((e[s][a] - b) / 2 + 0.5f)));
            float d = t[a] * 2 + b - e[s][a];
            er += d * d;
          }
          if (er < be) {
            be = er;
            pb[s] = b;
            memcpy(q[s], t, sizeof t);
          }
        }
        for (int a = 0; a < 4; a++) v[s][a] = q[s][a] * 2 + pb[s];
      }
      float dv[4], dd = 0;
      for (int a = 0; a < 4; a++) {
        dv[a] = float(v[1][a] - v[0][a]);
        dd += dv[a] * dv[a];
      }
      float err = 0, aa = 0, ab = 0, bb = 0, ra[4] = {}, rb[4] = {};
      for (int i = 0; i < 16; i++) {
        float d = 0;
        for (int a = 0; a < 4; a++) d += (p[i * 4 + a] - v[0][a]) * dv[a];
        int g = dd > 0 ? std::max(0, std::min(15, (int)(d / dd * 15 + 0.5f))) : 0;
        float be = 1e18f;
        for (int k = std::max(0, g - 1); k <= std::min(15, g + 1); k++) {
          float er = 0;
          for (int a = 0; a < 4; a++) {
            float z = float(((64 - WT[k]) * v[0][a] + WT[k] * v[1][a] + 32) >> 6) - p[i * 4 + a];
            er += z * z;
          }
          if (er < be) {
            be = er;
            id[i] = k;
          }
        }
        err += be;
        float w = WT[id[i]] / 64.f, u = 1 - w;
        aa += u * u;
        ab += u * w;
        bb += w * w;
        for (int a = 0; a < 4; a++) {
          ra[a] += u * p[i * 4 + a];
          rb[a] += w * p[i * 4 + a];
        }
      }
      if (err < best) {
        best = err;
        memcpy(bq, q, sizeof q);
        memcpy(bp, pb, sizeof pb);
        memcpy(bi, id, sizeof id);
      }
      float det = aa * bb - ab * ab;
      if (err < 2 || fabsf(det) < 1e-4f) break;
      for (int a = 0; a < 4; a++) {
        e[0][a] = clampf((ra[a] * bb - rb[a] * ab) / det, 0, 255);
        e[1][a] = clampf((rb[a] * aa - ra[a] * ab) / det, 0, 255);
      }
    }
    if (bi[0] > 7) {
      for (int a = 0; a < 4; a++) std::swap(bq[0][a], bq[1][a]);
      std::swap(bp[0], bp[1]);
      for (int &i : bi) i = 15 - i;
    }
    uint64_t w[2] = {};
    int o = 0;
    auto put = [&](uint64_t v, int n) {
      for (int i = 0; i < n; i++, o++) w[o >> 6] |= (v >> i & 1) << (o & 63);
    };
    put(64, 7);
    for (int a = 0; a < 4; a++) {
      put(bq[0][a], 7);
      put(bq[1][a], 7);
    }
    put(bp[0], 1);
    put(bp[1], 1);
    for (int i = 0; i < 16; i++) put(bi[i], i ? 4 : 3);
    memcpy(out, w, 16);
  }
};
static Livery livery;
