// PITWALL for Windows. A small Direct3D 11 engine that draws the live bot race as if it were on television.
#define NOMINMAX
#include <windows.h>
#include <windowsx.h>
#include <d3d11_1.h>
#include <dxgi1_5.h>
#include <wincodec.h>
#include <shellapi.h>
#include <shlobj.h>
#include <timeapi.h>
#include <stdio.h>
#include <string.h>
#include "hud.h"
#include "world.h"
#include "structures.h"
#include "audio.h"
#pragma comment(lib, "d3d11")
#pragma comment(lib, "dxgi")
#pragma comment(lib, "dxguid")
#pragma comment(lib, "windowscodecs")
#pragma comment(lib, "ole32")
#pragma comment(lib, "user32")
#pragma comment(lib, "gdi32")
#pragma comment(lib, "shell32")
#pragma comment(lib, "advapi32")
#pragma comment(lib, "winmm")
extern "C" {
__declspec(dllexport) DWORD NvOptimusEnablement = 1;
__declspec(dllexport) int AmdPowerXpressRequestHighPerformance = 1;
}
template <class T> static void rel(T *&p) {
  if (p) {
    p->Release();
    p = nullptr;
  }
}
static ID3D11Device *dev;
static ID3D11DeviceContext *ctx;
static IDXGISwapChain1 *swap;
static HWND wnd;
static std::wstring dataDir;
static bool tearing = false;
static void fail(const wchar_t *w) {
  if (wcsstr(GetCommandLineW(), L"--shot")) {
    FILE *e = _wfopen(L"error.txt", L"w");
    if (e) {
      fwprintf(e, L"%s\n", w);
      fclose(e);
    }
    ExitProcess(3);
  }
  MessageBoxW(wnd, w, L"PITWALL", MB_ICONERROR);
  ExitProcess(1);
}
// ------------------------------------------------------------ GPU helpers
struct Tex {
  ID3D11Texture2D *t = nullptr;
  ID3D11RenderTargetView *rt = nullptr;
  ID3D11ShaderResourceView *sr = nullptr;
  ID3D11DepthStencilView *ds = nullptr, *dsr = nullptr;
  int w = 0, h = 0;
  void free() {
    rel(t);
    rel(rt);
    rel(sr);
    rel(ds);
    rel(dsr);
  }
};
static Tex mkRT(int w, int h, DXGI_FORMAT f, bool mips = false) {
  Tex x;
  x.w = w;
  x.h = h;
  D3D11_TEXTURE2D_DESC d = {(UINT)w,
                            (UINT)h,
                            mips ? 0u : 1u,
                            1,
                            f,
                            {1, 0},
                            D3D11_USAGE_DEFAULT,
                            D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE,
                            0,
                            mips ? (UINT)D3D11_RESOURCE_MISC_GENERATE_MIPS : 0u};
  if (FAILED(dev->CreateTexture2D(&d, 0, &x.t))) fail(L"Out of graphics memory.");
  D3D11_RENDER_TARGET_VIEW_DESC r = {f, D3D11_RTV_DIMENSION_TEXTURE2D};
  dev->CreateRenderTargetView(x.t, &r, &x.rt);
  dev->CreateShaderResourceView(x.t, 0, &x.sr);
  return x;
}
static Tex mkDepth(int w, int h, bool small16 = false) {
  Tex x;
  x.w = w;
  x.h = h;
  D3D11_TEXTURE2D_DESC d = {(UINT)w,
                            (UINT)h,
                            1,
                            1,
                            small16 ? DXGI_FORMAT_R16_TYPELESS : DXGI_FORMAT_R32_TYPELESS,
                            {1, 0},
                            D3D11_USAGE_DEFAULT,
                            D3D11_BIND_DEPTH_STENCIL | D3D11_BIND_SHADER_RESOURCE,
                            0,
                            0};
  if (FAILED(dev->CreateTexture2D(&d, 0, &x.t))) fail(L"Out of graphics memory.");
  D3D11_DEPTH_STENCIL_VIEW_DESC v = {small16 ? DXGI_FORMAT_D16_UNORM : DXGI_FORMAT_D32_FLOAT,
                                     D3D11_DSV_DIMENSION_TEXTURE2D};
  dev->CreateDepthStencilView(x.t, &v, &x.ds);
  v.Flags = D3D11_DSV_READ_ONLY_DEPTH;
  dev->CreateDepthStencilView(x.t, &v, &x.dsr);
  D3D11_SHADER_RESOURCE_VIEW_DESC s = {small16 ? DXGI_FORMAT_R16_UNORM : DXGI_FORMAT_R32_FLOAT,
                                       D3D11_SRV_DIMENSION_TEXTURE2D};
  s.Texture2D.MipLevels = 1;
  dev->CreateShaderResourceView(x.t, &s, &x.sr);
  return x;
}
static ID3D11Buffer *mkBuf(const void *p, size_t bytes, UINT bind) {
  D3D11_BUFFER_DESC d = {(UINT)bytes, D3D11_USAGE_IMMUTABLE, bind, 0, 0, 0};
  D3D11_SUBRESOURCE_DATA s = {p};
  ID3D11Buffer *b = nullptr;
  dev->CreateBuffer(&d, &s, &b);
  return b;
}
struct Dyn {
  ID3D11Buffer *b = nullptr;
  ID3D11ShaderResourceView *sr = nullptr;
  UINT cap = 0, st = 0;
  void make(UINT stride, UINT n) {
    st = stride;
    cap = n;
    D3D11_BUFFER_DESC d = {stride * n,
                           D3D11_USAGE_DYNAMIC,
                           D3D11_BIND_SHADER_RESOURCE,
                           D3D11_CPU_ACCESS_WRITE,
                           D3D11_RESOURCE_MISC_BUFFER_STRUCTURED,
                           stride};
    dev->CreateBuffer(&d, 0, &b);
    dev->CreateShaderResourceView(b, 0, &sr);
  }
  void set(const void *p, size_t n) {
    if (!n) return;
    n = std::min<size_t>(n, cap);
    D3D11_MAPPED_SUBRESOURCE m;
    if (SUCCEEDED(ctx->Map(b, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
      memcpy(m.pData, p, n * st);
      ctx->Unmap(b, 0);
    }
  }
  void free() {
    rel(b);
    rel(sr);
  }
};
struct CB {
  ID3D11Buffer *b = nullptr;
  UINT n = 0;
  void make(UINT s) {
    n = (s + 15) & ~15u;
    D3D11_BUFFER_DESC d = {n, D3D11_USAGE_DYNAMIC, D3D11_BIND_CONSTANT_BUFFER, D3D11_CPU_ACCESS_WRITE, 0, 0};
    dev->CreateBuffer(&d, 0, &b);
  }
  void set(const void *p, size_t s) {
    D3D11_MAPPED_SUBRESOURCE m;
    if (SUCCEEDED(ctx->Map(b, 0, D3D11_MAP_WRITE_DISCARD, 0, &m))) {
      memcpy(m.pData, p, s);
      ctx->Unmap(b, 0);
    }
  }
};
static std::vector<char> slurp(const std::wstring &p) {
  std::vector<char> v;
  HANDLE h = CreateFileW(p.c_str(), GENERIC_READ, FILE_SHARE_READ, 0, OPEN_EXISTING, 0, 0);
  if (h == INVALID_HANDLE_VALUE) return v;
  LARGE_INTEGER z;
  GetFileSizeEx(h, &z);
  v.resize((size_t)z.QuadPart);
  DWORD g;
  ReadFile(h, v.data(), (DWORD)v.size(), &g, 0);
  CloseHandle(h);
  return v;
}
static std::vector<char> cso(const wchar_t *n) {
  auto v = slurp(dataDir + L"\\" + n + L".cso");
  if (v.empty()) fail((std::wstring(L"A file is missing from the data folder: ") + n + L".cso").c_str());
  return v;
}
static ID3D11VertexShader *VS(const wchar_t *n) {
  auto c = cso(n);
  ID3D11VertexShader *s = nullptr;
  dev->CreateVertexShader(c.data(), c.size(), 0, &s);
  return s;
}
static ID3D11PixelShader *PS(const wchar_t *n) {
  auto c = cso(n);
  ID3D11PixelShader *s = nullptr;
  dev->CreatePixelShader(c.data(), c.size(), 0, &s);
  return s;
}
static ID3D11ShaderResourceView *texRGBA(const uint8_t *p, int w, int h) {
  D3D11_TEXTURE2D_DESC d = {(UINT)w,
                            (UINT)h,
                            0,
                            1,
                            DXGI_FORMAT_R8G8B8A8_UNORM,
                            {1, 0},
                            D3D11_USAGE_DEFAULT,
                            D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE,
                            0,
                            D3D11_RESOURCE_MISC_GENERATE_MIPS};
  ID3D11Texture2D *t;
  if (FAILED(dev->CreateTexture2D(&d, 0, &t))) return nullptr;
  ID3D11ShaderResourceView *s;
  dev->CreateShaderResourceView(t, 0, &s);
  ctx->UpdateSubresource(t, 0, 0, p, w * 4, 0);
  ctx->GenerateMips(s);
  t->Release();
  return s;
}
struct Img {
  std::vector<uint8_t> p;
  int w = 0, h = 0;
};
static Img loadImg(const std::wstring &f) {
  Img r;
  CoInitializeEx(0, COINIT_MULTITHREADED);
  IWICImagingFactory *w = nullptr;
  if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, 0, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&w)))) return r;
  IWICBitmapDecoder *d = nullptr;
  if (SUCCEEDED(
          w->CreateDecoderFromFilename(f.c_str(), 0, GENERIC_READ, WICDecodeMetadataCacheOnDemand, &d))) {
    IWICBitmapFrameDecode *fr;
    d->GetFrame(0, &fr);
    IWICFormatConverter *c;
    w->CreateFormatConverter(&c);
    c->Initialize(fr, GUID_WICPixelFormat32bppRGBA, WICBitmapDitherTypeNone, 0, 0,
                  WICBitmapPaletteTypeCustom);
    UINT a, b;
    c->GetSize(&a, &b);
    r.w = a;
    r.h = b;
    r.p.resize((size_t)a * b * 4);
    c->CopyPixels(0, a * 4, (UINT)r.p.size(), r.p.data());
    c->Release();
    fr->Release();
    d->Release();
  }
  w->Release();
  return r;
}
// a DX10 .dds file as it is: compressed, with its smaller copies, one or more layers
static ID3D11ShaderResourceView *texDDS(const std::wstring &f) {
  auto v = slurp(f);
  if (v.size() < 148 || memcmp(v.data(), "DDS ", 4)) return nullptr;
  const uint32_t *h = (const uint32_t *)v.data();
  UINT H = h[3], W2 = h[4], n = h[7], fmt = h[32], ar = h[35];
  std::vector<D3D11_SUBRESOURCE_DATA> sd;
  const char *p = v.data() + 148, *e = v.data() + v.size();
  bool raw = fmt == DXGI_FORMAT_R8G8B8A8_UNORM;
  for (UINT a = 0; a < ar; a++)
    for (UINT k = 0; k < n; k++) {
      UINT w = std::max(1u, W2 >> k), hh = std::max(1u, H >> k), pitch = raw ? w * 4 : (w + 3) / 4 * 16,
           rows = raw ? hh : (hh + 3) / 4;
      if (p + (size_t)pitch * rows > e) return nullptr;
      sd.push_back({p, pitch, 0});
      p += (size_t)pitch * rows;
    }
  D3D11_TEXTURE2D_DESC d = {
      W2, H, n, ar, (DXGI_FORMAT)fmt, {1, 0}, D3D11_USAGE_IMMUTABLE, D3D11_BIND_SHADER_RESOURCE};
  ID3D11Texture2D *t;
  if (FAILED(dev->CreateTexture2D(&d, sd.data(), &t))) return nullptr;
  ID3D11ShaderResourceView *s = nullptr;
  dev->CreateShaderResourceView(t, 0, &s);
  t->Release();
  return s;
}
static void savePng(const std::wstring &f, ID3D11Texture2D *t) {
  D3D11_TEXTURE2D_DESC d;
  t->GetDesc(&d);
  d.Usage = D3D11_USAGE_STAGING;
  d.BindFlags = 0;
  d.MiscFlags = 0;
  d.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
  ID3D11Texture2D *s;
  dev->CreateTexture2D(&d, 0, &s);
  ctx->CopyResource(s, t);
  D3D11_MAPPED_SUBRESOURCE m;
  ctx->Map(s, 0, D3D11_MAP_READ, 0, &m);
  std::vector<uint8_t> o((size_t)d.Width * d.Height * 3);
  for (UINT y = 0; y < d.Height; y++)
    for (UINT x = 0; x < d.Width; x++) {
      uint8_t *p = (uint8_t *)m.pData + y * m.RowPitch + x * 4;
      uint8_t *q = &o[((size_t)y * d.Width + x) * 3];
      q[0] = p[2];
      q[1] = p[1];
      q[2] = p[0];
    }
  ctx->Unmap(s, 0);
  s->Release();
  IWICImagingFactory *w;
  CoCreateInstance(CLSID_WICImagingFactory, 0, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&w));
  IWICStream *st;
  w->CreateStream(&st);
  st->InitializeFromFilename(f.c_str(), GENERIC_WRITE);
  IWICBitmapEncoder *e;
  w->CreateEncoder(GUID_ContainerFormatPng, 0, &e);
  e->Initialize(st, WICBitmapEncoderNoCache);
  IWICBitmapFrameEncode *fr;
  e->CreateNewFrame(&fr, 0);
  fr->Initialize(0);
  fr->SetSize(d.Width, d.Height);
  GUID g = GUID_WICPixelFormat24bppBGR;
  fr->SetPixelFormat(&g);
  fr->WritePixels(d.Height, d.Width * 3, (UINT)o.size(), o.data());
  fr->Commit();
  e->Commit();
  fr->Release();
  e->Release();
  st->Release();
  w->Release();
}
// ------------------------------------------------------------ shared with the shaders
struct Frame {
  M4 VP, VPn, prevVP, invVP, SM, SK, ST;
  V3 cam;
  float time;
  V3 sunDir;
  float wet;
  V3 sunCol;
  float night;
  float res[2], outRes[2];
  float jit[2], pjit[2];
  float refl, exposure, fog, rain;
  float gridO[2];
  float gridC;
  int gridW;
  int gridH;
  float lampOn, dt, snow;
  V3 skyTop;
  float p0;
  V3 skyHor;
  float p1;
  V3 skySun;
  float p2;
  V3 focus;
  float p3;
  float sh[9][4];
  V3 gndL;
  float cloud;
  V3 skA;
  float skK;
  V3 skB;
  float envK;
  V3 skO;
  float skyRot;
  M4 SC;
};
struct DrawCB {
  uint32_t base;
  uint32_t pad[3];
  M4 L;
};
struct PostCB {
  float k0[4], k1[4], panel[16][4], panelC[16][4];
};
struct PartI {
  A34 m, p;
  uint32_t id[4];
};
struct Ptl {
  V3 p;
  float size;
  V3 v;
  float life;
  float c[4];
};
struct SkyM {
  float el = 0, az = 0;
  V3 sun, E, hor, top, sh[9];
};
static SkyM skyM[4]; // measured from the photographs
struct Look {
  int sky;
  V3 scale;
  V3 sun;
  float elev, az, night, lamps, fog, expo;
  V3 oc;
};
static const Look LOOKS[4] = {{0,
                               {0.96f, 1.00f, 0.98f},
                               {8.2f, 7.8f, 7.15f},
                               39.0f,
                               1.1f,
                               0,
                               0,
                               0.00009f,
                               1.75f,
                               {0.85f, 0.85f, 0.85f}},
                              {1,
                               {0.33f, 0.32f, 0.315f},
                               {5.75f, 4.45f, 3.25f},
                               16.5f,
                               0.7f,
                               0,
                               0,
                               0.00030f,
                               1.03f,
                               {0.62f, 0.60f, 0.58f}},
                              {2,
                               {0.046f, 0.060f, 0.088f},
                               {0.03f, 0.018f, 0.010f},
                               4.0f,
                               0.7f,
                               0.85f,
                               0.95f,
                               0.00025f,
                               1.45f,
                               {0.034f, 0.042f, 0.062f}},
                              {3,
                               {0.035f, 0.042f, 0.065f},
                               {0.012f, 0.016f, 0.025f},
                               35,
                               2.6f,
                               1,
                               1,
                               0.0002f,
                               1.45f,
                               {0.035f, 0.042f, 0.065f}}};
// ------------------------------------------------------------ app state
enum { TV, CHASE, ONBOARD, NOSE, HELI, ORBIT };
static float freeCam[6] = {}; // --free x,y,z,yaw,pitch,fov: a fixed camera for looking at the scenery
static Net net;
static Hud hud;
static int W = 1720, H = 720, feed = 0, focusId = -1, camMode = TV, tod = 0;
static int focusOpt = -1;
static float expoK = 1;
static std::vector<V3> tour;
// quiet mode: half the pictures on a fast screen and a lower ceiling for the graphics card. Kept for the next
// start
static const float restK = [] {
  const wchar_t *e = _wgetenv(L"PITWALL_REST");
  return e ? (float)_wtof(e) : 0.f;
}(); // test runs on a machine that has to stay quiet: pause after every frame, in frame times
static bool calmMode = false;
static double calmAt = -99;
static std::wstring calmFile() {
  PWSTR p = nullptr;
  std::wstring d;
  if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, 0, &p))) {
    d = std::wstring(p) + L"\\PITWALL";
    CreateDirectoryW(d.c_str(), 0);
    d += L"\\quiet";
  }
  CoTaskMemFree(p);
  return d;
}
static void setCalm(bool on) {
  calmMode = on;
  calmAt = nowSec();
  std::wstring f = calmFile();
  if (!on)
    DeleteFileW(f.c_str());
  else {
    HANDLE h = CreateFileW(f.c_str(), GENERIC_WRITE, 0, 0, CREATE_ALWAYS, 0, 0);
    if (h != INVALID_HANDLE_VALUE) CloseHandle(h);
  }
}
// A real exposure for pictures that are kept: many whole frames over the time the shutter is open and over
// the opening of the lens, averaged. phK = the frame of the exposure being drawn, -1 = none
static FILE *frameLog = nullptr; // --log file.csv: frame times for measurements
static int phN = 144, phK = -1;
static double phT = 0;
static float phSh = 0;
static std::wstring phFile;
static bool autoCam = true, full = false, showHud = true, help = false, sound = true, wantPic = false,
            quiet = false, running = true, resized = true;
static float mx = 0, my = 0, uiA = 0, orbYaw = 0.8f, orbPitch = 0.16f, orbDist = 8.5f;
static double uiUntil = 0;
static bool drag = false;
static float dragX, dragY, dragMoved;
static double userPick = -100;
static WINDOWPLACEMENT wpl = {sizeof wpl};
struct Vis {
  V3 pos;
  float h = 0, v = 0, spin[4] = {}, spin0[4] = {}, steer = 0, drs = 0, pitch = 0, roll = 0, heave = 0,
        heat = 0, lastV = 0, acc = 0, lat = 0, y = 0;
  A34 prev[10];
  bool has = false;
  Car c;
  double seen = 0;
  V3 ppos;
};
static const float SHUT[] = {1 / 320.f, 1 / 500.f, 1 / 250.f, 1 / 800.f}; // seconds the shutter stays open
static float wetNow = 0;
static std::map<int, Vis> vis;
static std::vector<Ptl> ptl;
static std::vector<Spark> lastSparks;
static double renderT = 0;
static World world;
static std::shared_ptr<Track> curT;
static const int FEEDN = 4;
static const char *FEEDS[FEEDN] = {"", "/race-b", "/f3", "/practice"};
static void setFeed(int f) {
  if (f == feed) return;
  feed = f;
  focusId = -1;
  vis.clear();
  renderT = 0;
  net.setFeed(FEEDS[f]);
}
static void goFull(bool on) {
  if (on == full) return;
  full = on;
  if (on) {
    GetWindowPlacement(wnd, &wpl);
    MONITORINFO mi = {sizeof mi};
    GetMonitorInfoW(MonitorFromWindow(wnd, MONITOR_DEFAULTTONEAREST), &mi);
    SetWindowLongPtrW(wnd, GWL_STYLE, WS_POPUP | WS_VISIBLE);
    SetWindowPos(wnd, HWND_TOP, mi.rcMonitor.left, mi.rcMonitor.top, mi.rcMonitor.right - mi.rcMonitor.left,
                 mi.rcMonitor.bottom - mi.rcMonitor.top, SWP_FRAMECHANGED);
  } else {
    SetWindowLongPtrW(wnd, GWL_STYLE, WS_OVERLAPPEDWINDOW | WS_VISIBLE);
    SetWindowPlacement(wnd, &wpl);
    SetWindowPos(wnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED);
  }
}
static void step(int d) {
  std::vector<std::pair<int, int>> o;
  for (auto &v : vis) o.push_back({v.second.c.pos, v.first});
  if (o.empty()) return;
  std::sort(o.begin(), o.end());
  int k = 0;
  for (size_t i = 0; i < o.size(); i++)
    if (o[i].second == focusId) k = (int)i;
  k = (k + d + (int)o.size()) % (int)o.size();
  focusId = o[k].second;
  userPick = nowSec();
}
static void click() {
  for (auto &b : hud.btns)
    if (mx >= b.x && mx < b.x + b.w && my >= b.y && my < b.y + b.h) {
      if (b.kind == 1) {
        focusId = b.val;
        userPick = nowSec();
      } else if (b.kind == 2)
        setFeed(b.val);
      else if (b.kind == 3) {
        if (b.val < 0)
          autoCam = true;
        else {
          autoCam = false;
          camMode = b.val;
        }
      } else if (b.kind == 4)
        tod = (tod + 1) % 4;
      else if (b.kind == 5)
        goFull(!full);
      else if (b.kind == 6)
        sound = !sound;
      return;
    }
}
static LRESULT CALLBACK proc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
  case WM_DESTROY:
    running = false;
    PostQuitMessage(0);
    return 0;
  case WM_SIZE:
    if (w != SIZE_MINIMIZED) {
      int a = LOWORD(l), b = HIWORD(l);
      if (a > 0 && b > 0 && (a != W || b != H)) {
        W = a;
        H = b;
        resized = true;
      }
    }
    return 0;
  case WM_ERASEBKGND:
    return 1;
  case WM_GETMINMAXINFO:
    ((MINMAXINFO *)l)->ptMinTrackSize = {960, 540};
    return 0;
  case WM_MOUSEMOVE: {
    float x = (float)GET_X_LPARAM(l), y = (float)GET_Y_LPARAM(l);
    if (fabsf(x - mx) + fabsf(y - my) > 0.5f) uiUntil = nowSec() + 2.6;
    mx = x;
    my = y;
    if (drag) {
      float dx = x - dragX, dy = y - dragY;
      dragMoved += fabsf(dx) + fabsf(dy);
      if (dragMoved > 5) {
        if (camMode != ORBIT || autoCam) {
          autoCam = false;
          camMode = ORBIT;
        }
        orbYaw -= dx * 0.005f;
        orbPitch = clampf(orbPitch + dy * 0.004f, 0.02f, 1.45f);
      }
      dragX = x;
      dragY = y;
    }
    return 0;
  }
  case WM_LBUTTONDOWN:
    SetCapture(h);
    drag = true;
    dragMoved = 0;
    dragX = mx = (float)GET_X_LPARAM(l);
    dragY = my = (float)GET_Y_LPARAM(l);
    return 0;
  case WM_LBUTTONUP:
    ReleaseCapture();
    drag = false;
    if (dragMoved < 6) click();
    return 0;
  case WM_MOUSEWHEEL:
    orbDist = clampf(orbDist * powf(0.88f, GET_WHEEL_DELTA_WPARAM(w) / 120.f), 3.5f, 160);
    return 0;
  case WM_SETCURSOR:
    if (LOWORD(l) == HTCLIENT) {
      SetCursor(nowSec() < uiUntil ? LoadCursorW(0, (LPCWSTR)IDC_ARROW) : 0);
      return 1;
    }
    break;
  case WM_SYSKEYDOWN:
    if (w == VK_RETURN) {
      goFull(!full);
      return 0;
    }
    break;
  case WM_KEYDOWN:
    if ((l >> 30 & 1) && w != VK_UP && w != VK_DOWN) return 0;
    switch (w) {
    case VK_F11:
    case 'F':
      goFull(!full);
      break;
    case VK_ESCAPE:
      if (full) goFull(false);
      break;
    case VK_UP:
    case VK_LEFT:
      step(-1);
      break;
    case VK_DOWN:
    case VK_RIGHT:
      step(1);
      break;
    case 'C':
      autoCam = false;
      camMode = (camMode + 1) % 6;
      break;
    case 'D':
    case VK_SPACE:
      autoCam = true;
      break;
    case 'T':
      tod = (tod + 1) % 4;
      break;
    case 'H':
      showHud = !showHud;
      break;
    case 'M':
      sound = !sound;
      break;
    case VK_F12:
      wantPic = true;
      break;
    case 'Q':
      setCalm(!calmMode);
      break;
    case VK_F3:
      help = !help;
      break;
    case '1':
    case '2':
    case '3':
    case '4':
      setFeed((int)w - '1');
      break;
    }
    return 0;
  }
  return DefWindowProcW(h, m, w, l);
}
// ------------------------------------------------------------ cars
static const char *PNAME[10] = {"body",     "drs",     "swheel",  "hubs",    "steer_FL",
                                "steer_FR", "spin_FL", "spin_FR", "spin_RL", "spin_RR"};
static const V3
    WH[4] = {{1.55f, 0.36f, -0.8f}, {1.55f, 0.36f, 0.8f}, {-2.05f, 0.36f, -0.78f}, {-2.05f, 0.36f, 0.78f}},
    KP[2] = {{1.55f, 0.19f, -0.675f}, {1.55f, 0.19f, 0.675f}}, DRSP(-3.089f, 1.018f, 0),
    SWP(0.161f, 0.595f, 0), SWA(-0.113f, 0.041f, 0);
static A34 carRoot(const Vis &v) {
  float c = cosf(v.h), s = sinf(v.h);
  return {{{c, 0, s, v.pos.x}, {0, 1, 0, v.pos.y}, {-s, 0, c, v.pos.z}}};
}
static void pose(const Vis &v, A34 *o) {
  A34 r = carRoot(v),
      b = amul(r, amul(trans({0, v.heave, 0}), amul(rot({0, 0, 1}, v.pitch), rot({1, 0, 0}, v.roll))));
  o[0] = b;
  o[1] = amul(b, amul(trans(DRSP), rot({0, 0, 1}, 0.4538f * v.drs)));
  o[2] = amul(b, amul(trans(SWP), rot(SWA, 2 * v.steer)));
  o[3] = r;
  float d = v.steer, R = fabsf(d) > 1e-4f ? 3.6f / tanf(d) : 1e6f,
        aL = atanf(3.6f / (R - 0.8f * (R > 0 ? 1 : 1))), aR = atanf(3.6f / (R + 0.8f));
  if (fabsf(d) <= 1e-4f) aL = aR = 0;
  o[4] = amul(r, amul(trans(KP[0]), rot({0, 1, 0}, aL)));
  o[5] = amul(r, amul(trans(KP[1]), rot({0, 1, 0}, aR)));
  for (int k = 0; k < 4; k++) {
    A34 s = rot({0, 0, 1}, -v.spin[k]);
    o[6 + k] = k < 2 ? amul(o[4 + k], amul(trans(WH[k] - KP[k]), s)) : amul(r, amul(trans(WH[k]), s));
  }
}
static float hashf(int n) {
  unsigned x = n * 2654435761u;
  x ^= x >> 15;
  x *= 2246822519u;
  x ^= x >> 13;
  return (x & 0xffffff) / 16777216.f;
}
static float rnd() {
  static unsigned s = 12345;
  s = s * 1664525 + 1013904223;
  return (s >> 8) / 16777216.f;
}
static float s2l(float c) {
  return powf(c, 2.2f);
}
#include "car.h"
#include "livery.h"
static V3 puffEye;
static void puff(V3 p, V3 v, float size, float life, V3 c, float a) {
  if (ptl.size() < 5000 && dot(p - puffEye, p - puffEye) < 320 * 320)
    ptl.push_back({p, size, v, life, {c.x, c.y, c.z, a}});
}
#include "damage.h"
static void updateCars(double now, float dt, RaceInfo &race, std::vector<Event> &ev, std::string &status,
                       bool &live) {
  static std::vector<Snapshot> s;
  if (phK <= 0) {
    std::lock_guard<std::mutex> l(net.m);
    s = net.snaps;
    race = net.race;
    ev = net.events;
    status = net.status;
    live = net.live;
    if (net.track != curT) {
      s.clear();
    }
  }
  if (s.empty()) return;
  const Snapshot &L = s.back();
  double sp = L.paused ? 0 : L.speed,
         target = L.t + std::min(now - L.recv, 0.4) * sp - 0.22 * std::max(1.0, sp);
  if (renderT == 0 || fabs(target - renderT) > 1.2)
    renderT = target;
  else {
    renderT += dt * sp;
    renderT += (target - renderT) * std::min(1.0, dt * 2.0);
  }
  size_t k = 0;
  while (k + 1 < s.size() && s[k + 1].t <= renderT) k++;
  const Snapshot &A = s[k], &B = s[std::min(k + 1, s.size() - 1)];
  double span = B.t - A.t;
  float u = span > 1e-6 ? (float)std::min(1.25, std::max(0.0, (renderT - A.t) / span)) : 0;
  for (auto &b : B.cars) {
    const Car *a = nullptr;
    for (auto &c : A.cars)
      if (c.id == b.id) a = &c;
    if (!a) a = &b;
    Vis &v = vis[b.id];
    float dx = b.x - a->x, dy = b.y - a->y, jump = hypotf(dx, dy);
    bool tele = jump > 14 + fabsf(b.v) * (float)span * 2;
    float x, y;
    if (tele || span < 1e-6) {
      x = b.x;
      y = b.y;
    } else {
      float ds = (float)span, u2 = u * u, u3 = u2 * u, h0 = 2 * u3 - 3 * u2 + 1, h1 = u3 - 2 * u2 + u,
            h2 = -2 * u3 + 3 * u2, h3 = u3 - u2;
      auto tan = [&](const Car &c, float &tx, float &ty) {
        float al = fabsf(c.v) * ds;
        tx = dx;
        ty = dy;
        if (jump > 0.05f && al > 0.05f) {
          float q = clampf(al / jump, 0.8f, 1.2f);
          float ha = c.h + (c.v < 0 ? 3.14159f : 0), ca = cosf(ha) * jump * q, sa = sinf(ha) * jump * q;
          tx = mix(dx, ca, 0.6f);
          ty = mix(dy, sa, 0.6f);
        }
      };
      float ax, ay, bx, by;
      tan(*a, ax, ay);
      tan(b, bx, by);
      x = h0 * a->x + h1 * ax + h2 * b.x + h3 * bx;
      y = h0 * a->y + h1 * ay + h2 * b.y + h3 * by;
    }
    float hd = a->h + angd(a->h, b.h) * u, vel = mix(a->v, b.v, u);
    if (!v.has || tele) {
      v.pos = V3(x, 0, -y);
      v.h = hd;
      v.lastV = vel;
      if (tele || !v.has) v.seen = now;
    }
    v.ppos = v.pos;
    v.pos = V3(x, 0, -y);
    float yaw = dt > 0 ? angd(v.h, hd) / dt : 0;
    v.h = hd;
    v.v = vel;
    v.c = b;
    v.c.thr = mix(a->thr, b.thr, u);
    v.c.brk = mix(a->brk, b.brk, u);
    v.c.str = mix(a->str, b.str, u);
    v.c.v = vel;
    float ac = dt > 0 ? clampf((vel - v.lastV) / dt, -60, 30) : 0;
    v.lastV = vel;
    v.acc += (ac - v.acc) * std::min(1.f, dt * 7);
    v.lat += (clampf(yaw * vel, -60, 60) - v.lat) * std::min(1.f, dt * 7);
    float str = v.c.str, sv = (str < 0 ? -1.f : 1.f) * powf(fabsf(str), 0.7f) * 0.384f;
    v.steer += (sv - v.steer) * std::min(1.f, dt * 14);
    v.drs += clampf((v.c.drs > 40 ? 1.f : 0.f) - v.drs, -dt * 5, dt * 5);
    v.pitch += (clampf(v.acc * 0.00055f, -0.02f, 0.012f) - v.pitch) * std::min(1.f, dt * 9);
    v.roll += (clampf(v.lat * 0.00055f, -0.018f, 0.018f) - v.roll) * std::min(1.f, dt * 9);
    float sc = std::min(1.f, vel * vel / 7225);
    v.heave += (-0.03f * sc + sinf((float)now * 61 + b.id) * 0.0022f * sc - v.heave) * std::min(1.f, dt * 20);
    float w = vel * dt / 0.36f;
    for (int i = 0; i < 4; i++)
      v.spin[i] = fmodf(v.spin[i] + w * (i < 2 && b.slide && b.brk > 0.6f ? 0.1f : 1), 6.2831853f);
    v.heat = clampf(v.heat + (v.c.brk * sat(fabsf(vel) / 45) * 1.5f - v.heat * 0.7f) * dt, 0, 1);
    // smoke from sliding tyres, spray in the wet
    if (dt > 0 && fabsf(vel) > 6) {
      A34 r = carRoot(v);
      V3 f(r.m[0][0], 0, r.m[2][0]);
      if (((b.slide && fabsf(v.lat) > 14) || (b.brk > 0.95f && v.c.brk > 0.95f && rnd() < 0.05f)) &&
          rnd() < dt * 16)
        for (int q = 2; q < 4; q++)
          puff(apply(r, WH[q] + V3(0, -0.25f, 0)) + V3(rnd() - .5f, 0, rnd() - .5f) * 0.3f,
               f * (vel * 0.25f) + V3(rnd() - .5f, 0.8f, rnd() - .5f), 0.24f, 0.7f,
               {rnd() * 0.2f, rnd() * 0.2f, 1}, 0.07f);
      if (wetNow > 0.25f && vel > 14) {
        float s = sat(vel / 62), w = sat((wetNow - 0.25f) / 0.6f), sq = 0.35f + 0.65f * s;
        static std::map<int, float> due;
        float &u = due[b.id];
        u += dt * (8 + 92 * s);
        for (; u >= 1; u -= 1) {
          V3 bk = f * (-vel * dt * rnd());
          for (int q = 2; q < 4; q++)
            puff(apply(r, WH[q] + V3(-0.42f, -0.05f + rnd() * 0.15f, (rnd() - .5f) * 0.3f)) + bk,
                 f * (vel * (0.30f + 0.25f * rnd())) +
                     V3((rnd() - .5f) * 2.2f, (1.6f + rnd() * 3.4f) * sq, (rnd() - .5f) * 2.2f),
                 0.16f + rnd() * 0.12f, 0.85f, {rnd(), rnd(), 2}, 0.27f * w * sq);
          if (rnd() < 0.55f)
            puff(apply(r, V3(-2.2f, 0.35f + rnd() * 0.4f, (rnd() - .5f) * 1.5f)) + bk,
                 f * (vel * (0.20f + 0.2f * rnd())) +
                     V3((rnd() - .5f) * 2.0f, (0.8f + rnd() * 1.8f) * sq, (rnd() - .5f) * 2.0f),
                 0.5f + rnd() * 0.3f, 1.9f, {rnd(), rnd(), 3}, 0.10f * w * sq);
          if (rnd() < 0.85f) {
            int q = rnd() < .5f ? 0 : 1;
            puff(apply(r, WH[q] + V3(-0.35f, -0.12f, 0)) + bk,
                 f * (vel * 0.5f) + V3((rnd() - .5f) * 1.6f, 0.7f + rnd() * 1.6f, (rnd() - .5f) * 1.6f),
                 0.12f, 0.42f, {rnd(), rnd(), 2}, 0.18f * w * sq);
          }
        }
      }
    }
    v.has = true;
    v.y = (float)(now - v.seen);
  }
  for (auto it = vis.begin(); it != vis.end();) {
    bool f = false;
    for (auto &b : B.cars)
      if (b.id == it->first) f = true;
    it = f ? std::next(it) : vis.erase(it);
  }
  dmgFeed(s, B);
  static double lastSp = 0;
  if (B.t != lastSp) {
    lastSp = B.t;
    for (auto &q : B.sparks) {
      V3 p(q.x, 0.06f, -q.y);
      float best = 1e9f;
      V3 cv;
      for (auto &c : vis) {
        V3 d = c.second.pos - p;
        float l = dot(d, d);
        if (l < best) {
          best = l;
          cv = V3(cosf(c.second.h), 0, -sinf(c.second.h)) * c.second.v;
        }
      }
      for (int i = 0; i < 10 + (int)(q.p * 22); i++)
        puff(p + V3(rnd() - .5f, 0, rnd() - .5f) * 0.5f,
             cv * (0.35f + 0.45f * rnd()) + V3((rnd() - .5f) * 7, 1 + rnd() * 5, (rnd() - .5f) * 7),
             0.014f + rnd() * 0.012f, 0.35f + rnd() * 0.6f, V3(26, 11, 2.6f) * (0.5f + rnd()), 2);
    }
  }
}
static void updatePtl(float dt) {
  size_t j = 0;
  for (auto &p : ptl) {
    p.life -= dt;
    if (p.life <= 0) continue;
    bool sp = p.c[3] > 1;
    if (sp) {
      p.v.y -= 9.8f * dt;
      p.v = p.v * expf(-dt * 1.1f);
      p.p += p.v * dt;
      if (p.p.y < 0.015f) {
        p.p.y = 0.015f;
        p.v.y = fabsf(p.v.y) * 0.35f;
      }
      float k = expf(-dt * 1.8f);
      p.c[0] *= k;
      p.c[1] *= k * expf(-dt * 1.2f);
      p.c[2] *= k * expf(-dt * 2);
    } else {
      int k = p.c[2] > 2.5f ? 2 : p.c[2] > 1.5f ? 1 : 0;
      static const float DR[] = {2.2f, 2.0f, 1.5f}, GR[] = {1.7f, 1.9f, 1.35f}, FA[] = {1.6f, 2.5f, 1.35f};
      p.v = p.v * expf(-dt * DR[k]);
      if (k == 1) p.v.y -= 3.2f * dt;
      p.p += p.v * dt;
      if (p.p.y < 0.05f) p.p.y = 0.05f;
      p.size += dt * GR[k];
      p.c[3] *= expf(-dt * FA[k]);
    }
    ptl[j++] = p;
  }
  ptl.resize(j);
}
// ------------------------------------------------------------ cameras
struct Shot {
  V3 eye, at;
  float fov = 40;
  V3 up = V3(0, 1, 0);
};
static float camYaw = 0;
static int tvIdx = -1;
static bool cut = true;
static double shotStart = 0, shotLen = 8;
static int shotKind = TV, shotSeed = 0;
static float tvFov = 30;
static float shutterOf(int mode) {
  return mode == TV        ? SHUT[shotSeed & 3]
         : mode == HELI    ? 1 / 400.f
         : mode == ONBOARD ? (tod < 2 ? 1 / 1000.f : 1 / 500.f)
                           : 1 / 250.f;
} // the small camera on the car has a fast shutter and everything in focus
static float lensOf(int mode, float night) {
  return mode == ONBOARD ? 1e5f
         : mode == CHASE ? 13.f
                         : (mode == TV ? 10.f * sqrtf(shutterOf(mode) * 250) : 10.f) * (1 - 0.55f * night);
} // aperture: a fast shutter needs an open lens, so what lies before and behind the car gets softer
struct Crown {
  float x, z, y0, y1, r;
};
static std::vector<Crown> crowns; // the leafy part of every tree
static bool blocked(V3 a, V3 b) {
  V3 d = b - a;
  float l2 = d.x * d.x + d.z * d.z;
  if (l2 > 1)
    for (auto &c : crowns) {
      float u = ((c.x - a.x) * d.x + (c.z - a.z) * d.z) / l2;
      if (u < 0.01f || u > 0.99f) continue;
      float ex = a.x + d.x * u - c.x, ez = a.z + d.z * u - c.z, y = a.y + d.y * u;
      if (ex * ex + ez * ez < c.r * c.r && y > c.y0 && y < c.y1) return true;
    }
  int n = (int)(len(d) / 2.5f) + 1;
  for (int i = 0; i < n - 1; i++) {
    V3 p = a + d * (i / (float)n);
    if (p.y < 27 && onStructure(world, p, 0.6f)) return true;
  }
  return false;
} // a building stands in the view
static Shot makeShot(int mode, const Vis &v, double now, float dt, bool fresh) {
  Shot s;
  V3 f(cosf(v.h), 0, -sinf(v.h)), r(sinf(v.h), 0, cosf(v.h)), p = v.pos;
  float t = (float)now;
  float sh = sat(fabsf(v.v) / 80) * 0.012f;
  V3 jit(sinf(t * 31) * sh, sinf(t * 37 + 1) * sh, sinf(t * 29 + 2) * sh);
  if (fabsf(v.v) < 1.5f && mode != ORBIT && mode != ONBOARD) {
    float a = t * 0.12f + shotSeed * 1.7f;
    s.eye = p + V3(cosf(a) * 6.4f, 1.05f + 0.35f * sinf(t * 0.1f), sinf(a) * 6.4f);
    s.at = p + V3(0, 0.45f, 0);
    s.fov = 42;
    return s;
  }
  if (mode == TV) {
    if (world.tv.empty())
      mode = CHASE;
    else {
      auto best = [&]() {
        int b = 0;
        float bs = 1e18f;
        for (size_t i = 0; i < world.tv.size(); i++) {
          V3 d = world.tv[i].p - p;
          float ah = dot(d, f), l = len(d);
          float want = clampf(fabsf(v.v) * 1.5f, 42, 105),
                sc = fabsf(l - want) + (ah < l * 0.55f ? 60.f : 0) + (ah < 0 ? 150.f : 0) +
                     (i % 3 == (size_t)shotSeed % 3 ? 0 : 12);
          if (sc < bs && (blocked(world.tv[i].p, p + V3(0, 0.6f, 0)) ||
                          blocked(world.tv[i].p, p + f * (v.v * 1.2f) + V3(0, 0.6f, 0))))
            sc += 500;
          if (sc < bs) {
            bs = sc;
            b = (int)i;
          }
        }
        return b;
      };
      if (fresh || tvIdx < 0 || tvIdx >= (int)world.tv.size()) {
        tvIdx = best();
        cut = true;
      }
      V3 c = world.tv[tvIdx].p;
      V3 d = p - c;
      static double lastB = 0;
      static int nB = 0;
      if (cut)
        lastB = nowSec(), nB = 0;
      else if (nowSec() - lastB > 0.4) {
        lastB = nowSec();
        nB = blocked(c, p + V3(0, 0.6f, 0)) ? nB + 1 : 0;
      }
      if (dot(d, f) > 22 || len(d) > 260 || (nB > 2 && (nB = 0, best() != tvIdx))) {
        tvIdx = best();
        cut = true;
        c = world.tv[tvIdx].p;
        d = p - c;
      }
      float l = len(d);
      static const float TIGHT[] = {3.3f, 4.6f, 2.9f, 8.5f, 3.8f};
      float ca = fabsf(dot(d, f)) / l, whole = 0.66f * (5.6f * sqrtf(std::max(0.f, 1 - ca * ca)) + 2 * ca);
      float want = clampf(
          2 *
              atanf(std::max(std::max(TIGHT[(tvIdx + shotSeed) % 5], whole) * H / std::max(W, 1), 1.25f) /
                    l) *
              57.3f,
          1.8f, 46); // half the width of the picture, metres at the car
      if (cut && now - userPick > 45) {
        V3 vd = d * (1 / l);
        float bl = l - 3;
        int who = -1;
        for (auto &o : vis)
          if (&o.second != &v) {
            V3 e = o.second.pos - c;
            float el = len(e);
            if (el < bl && el > 12 && dot(e, vd) > el * 0.9985f - 0.0004f * 45) {
              V3 x = e - vd * dot(e, vd);
              if (len(x) < 3.4f) {
                bl = el;
                who = o.first;
              }
            }
          }
        if (who >= 0 && focusOpt < 0) focusId = who;
      } // never on a car hidden behind another
      if (cut)
        tvFov = want;
      else
        tvFov += (want - tvFov) * std::min(1.f, dt * (want > tvFov ? 9.f : 2.2f));
      s.eye = c;
      s.at = p + f * 0.15f +
             V3(sinf(t * 1.3f), 0.55f + sinf(t * 1.7f + 1) * 0.5f, sinf(t * 1.1f + 2)) * (0.0018f * l) +
             V3(0, 0.1f + l * tanf(tvFov * 0.5f / 57.3f) * 0.16f, 0);
      s.fov = tvFov;
      return s;
    }
  }
  if (mode == CHASE) {
    if (fresh) camYaw = v.h;
    camYaw += angd(camYaw, v.h) * std::min(1.f, dt * 5.5f);
    V3 cf(cosf(camYaw), 0, -sinf(camYaw));
    s.eye = p - cf * (5.9f + sat(v.v / 90) * 0.9f) + V3(0, 1.62f, 0) + jit;
    s.at = p + cf * 5 + V3(0, 0.72f, 0);
    s.fov = 50 + sat(v.v / 90) * 14;
  } else if (mode == ONBOARD) {
    A34 q[10];
    pose(v, q);
    s.eye = apply(q[0], {-0.62f, 1.13f, 0.0f}) + jit * 0.7f;
    s.at = apply(q[0], {9, 0.42f, 0});
    s.fov = 66;
  } else if (mode == NOSE) {
    int k = shotSeed % 3;
    float a = t * 0.35f;
    if (k == 0) {
      s.eye = p + f * (4.9f + 0.6f * sinf(a)) + r * 2.3f + V3(0, 0.55f, 0) + jit;
      s.at = p + f * 0.2f + V3(0, 0.5f, 0);
      s.fov = 46;
    } else if (k == 1) {
      s.eye = p + f * (0.6f + sinf(a)) - r * 3.5f + V3(0, 0.62f, 0) + jit;
      s.at = p + f * 0.1f + V3(0, 0.45f, 0);
      s.fov = 62;
    } else {
      s.eye = p - f * 4.4f + r * 2.1f + V3(0, 0.42f, 0) + jit;
      s.at = p + f * 2.4f + V3(0, 0.6f, 0);
      s.fov = 54;
    }
  } else if (mode == HELI) {
    static float side = 0;
    float a = t * 0.05f + shotSeed + side;
    if (fresh) {
      static const float OF[10] = {0.55f, 2.55f, -0.62f, -2.70f, 0.25f, 2.95f, -0.30f, -2.95f, 0.85f, -0.85f};
      const float ah_ = atan2f(f.z, f.x);
      bool ok = false;
      for (int k = 0; k < 10 && !ok; k++) {
        side = ah_ + OF[(k + (k < 4 ? (shotSeed & 3) : 0)) % (k < 4 ? 4 : 10)] - t * 0.05f - shotSeed;
        a = t * 0.05f + shotSeed + side;
        ok = !blocked(p + V3(cosf(a) * 99, 89, sinf(a) * 99), p);
      } /* along the track, from in front or behind: there no floodlight mast stands in the way */
      if (!ok)
        for (int k = 0; k < 12; k++) {
          side = k * 0.52f;
          a = t * 0.05f + shotSeed + side;
          if (!blocked(p + V3(cosf(a) * 99, 89, sinf(a) * 99), p)) break;
        }
    }
    s.eye = p + V3(cosf(a) * 99, 89, sinf(a) * 99);
    s.at = p + f * 3 + V3(0, 0.5f, 0);
    s.fov = 9;
    static double lastC = 0;
    if (fresh)
      lastC = nowSec();
    else if (nowSec() - lastC > 1.5 && blocked(s.eye, p))
      cut = true, lastC = nowSec();
  } else {
    s.eye = p + V3(cosf(orbYaw + v.h * 0) * cosf(orbPitch), sinf(orbPitch), sinf(orbYaw) * cosf(orbPitch)) *
                    orbDist;
    s.eye.y = std::max(s.eye.y, 0.22f);
    s.at = p + V3(0, 0.55f, 0);
    s.fov = 48;
  }
  return s;
}
static void director(double now) {
  auto pits = [](const Car &q) { return q.st.find("pit") != std::string::npos || q.st == "box"; };
  const int wide_ = autoCam ? shotKind : camMode;
  bool pickNew =
      focusId < 0 || !vis.count(focusId) ||
      ((wide_ == TV || wide_ == HELI) && focusOpt < 0 && now - userPick > 45 &&
       pits(vis.find(focusId)->second.c) &&
       std::any_of(
           vis.begin(), vis.end(),
           [&](const auto &v) {
             return !pits(v.second.c);
           })); /* the cameras along the track leave a car that drives into the pits, as on television */
  if (vis.empty()) return;
  if (!autoCam && !pickNew) {
    return;
  }
  if (now - shotStart < shotLen && !pickNew) return;
  shotStart = now;
  shotLen = 6.5 + rnd() * 5;
  shotSeed++;
  float r = rnd();
  if (autoCam) {
    int k = r < 0.46f ? TV : r < 0.62f ? CHASE : r < 0.76f ? NOSE : r < 0.88f ? ONBOARD : HELI;
    if (k == shotKind && k != TV) k = TV;
    shotKind = k;
  }
  tvIdx = -1;
  cut = true;
  if (now - userPick > 45 || pickNew) {
    std::vector<std::pair<float, int>> c;
    for (auto &v : vis) {
      auto &q = v.second.c;
      float sc = rnd() * 1.1f;
      if (fabsf(v.second.v) > 8) sc += 2;
      if (q.intv >= 0 && q.intv < 1.2f) sc += 1.6f * (1.2f - q.intv);
      if (q.pos <= 3) sc += 0.5f;
      if (pits(q)) sc -= 6;
      c.push_back({-sc, v.first});
    }
    std::sort(c.begin(), c.end());
    focusId = c[0].second;
  }
  if (focusOpt >= 0 && vis.count(focusOpt)) focusId = focusOpt;
}
static ID3D11ShaderResourceView *
texSky(const Img &g) { // rgbe to a compact float format, with its own smaller copies
  int w = g.w, h = g.h;
  std::vector<V3> a((size_t)w * h), b;
  for (size_t i = 0; i < a.size(); i++) {
    const uint8_t *q = &g.p[i * 4];
    float s = ldexpf(1, q[3] - 136);
    a[i] = V3(q[0] * s, q[1] * s, q[2] * s);
  }
  std::vector<std::vector<uint32_t>> lv;
  std::vector<D3D11_SUBRESOURCE_DATA> sd;
  auto pk = [](V3 c) {
    float m = std::max({c.x, c.y, c.z, 1e-9f});
    int e;
    frexpf(m, &e);
    e = std::max(e, -15);
    float s = ldexpf(1, 9 - e);
    auto q = [&](float v) { return (uint32_t)std::min(511.f, std::max(0.f, v * s + 0.5f)); };
    return q(c.x) | q(c.y) << 9 | q(c.z) << 18 | (uint32_t)(e + 15) << 27;
  };
  for (int W2 = w;;) {
    std::vector<uint32_t> o(a.size());
    for (size_t i = 0; i < a.size(); i++) o[i] = pk(a[i]);
    lv.push_back(std::move(o));
    D3D11_SUBRESOURCE_DATA s = {};
    s.SysMemPitch = W2 * 4;
    sd.push_back(s);
    if (h == 1) break;
    int nw = W2 / 2, nh = h / 2;
    b.assign((size_t)nw * nh, V3());
    for (int y = 0; y < nh; y++)
      for (int x = 0; x < nw; x++)
        b[(size_t)y * nw + x] =
            (a[(size_t)y * 2 * W2 + x * 2] + a[(size_t)y * 2 * W2 + x * 2 + 1] +
             a[(size_t)(y * 2 + 1) * W2 + x * 2] + a[(size_t)(y * 2 + 1) * W2 + x * 2 + 1]) *
            0.25f;
    a.swap(b);
    W2 = nw;
    h = nh;
  }
  for (size_t i = 0; i < lv.size(); i++) sd[i].pSysMem = lv[i].data();
  D3D11_TEXTURE2D_DESC d = {(UINT)w,
                            (UINT)g.h,
                            (UINT)lv.size(),
                            1,
                            DXGI_FORMAT_R9G9B9E5_SHAREDEXP,
                            {1, 0},
                            D3D11_USAGE_IMMUTABLE,
                            D3D11_BIND_SHADER_RESOURCE};
  ID3D11Texture2D *t;
  if (FAILED(dev->CreateTexture2D(&d, sd.data(), &t))) return nullptr;
  ID3D11ShaderResourceView *s;
  dev->CreateShaderResourceView(t, 0, &s);
  t->Release();
  return s;
}
// ------------------------------------------------------------ main
int WINAPI wWinMain(HINSTANCE hi, HINSTANCE, LPWSTR, int) {
  SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
  CoInitializeEx(0, COINIT_MULTITHREADED);
  timeBeginPeriod(1);
  std::wstring shot;
  bool photoShots = false;
  double wait = 8;
  int shots = 1;
  double every = 3;
  bool hidden = false, noHud = false, windowed = false;
  float forceWet = -1, scaleOpt = 0;
  int ac;
  LPWSTR *av = CommandLineToArgvW(GetCommandLineW(), &ac);
  std::wstring srv, raceFile;
  for (int i = 1; i < ac; i++) {
    std::wstring a = av[i];
    auto N = [&]() { return i + 1 < ac ? av[++i] : L""; };
    if (a == L"--shot") {
      shot = N();
      hidden = true;
    } else if (a == L"--wait")
      wait = _wtof(N());
    else if (a == L"--shots")
      shots = _wtoi(N());
    else if (a == L"--every")
      every = _wtof(N());
    else if (a == L"--feed")
      feed = _wtoi(N()) & 3;
    else if (a == L"--cam") {
      camMode = _wtoi(N());
      autoCam = false;
    } else if (a == L"--tod")
      tod = _wtoi(N()) & 3;
    else if (a == L"--size") {
      swscanf_s(N(), L"%dx%d", &W, &H);
    } else if (a == L"--seed")
      shotSeed = _wtoi(N());
    else if (a == L"--wet")
      forceWet = (float)_wtof(N());
    else if (a == L"--scale")
      scaleOpt = (float)_wtof(N());
    else if (a == L"--nohud")
      noHud = true;
    else if (a == L"--town")
      townLook = true;
    else if (a == L"--stats")
      help = true;
    else if (a == L"--hurt")
      hurtArg(N());
    else if (a == L"--photo") {
      phN = std::max(1, _wtoi(N()));
      photoShots = true;
    } else if (a == L"--log")
      _wfopen_s(&frameLog, N(), L"w");
    else if (a == L"--windowed")
      windowed = true;
    else if (a == L"--failfirst")
      net.failFirst = true;
    else if (a == L"--quiet")
      quiet = true;
    else if (a == L"--record")
      net.record = N();
    else if (a == L"--replay")
      net.replayOnly = true;
    else if (a == L"--mute")
      sound = false;
    else if (a == L"--noliv")
      livery.broken = true;
    else if (a == L"--skip")
      net.replaySkip = _wtof(N());
    else if (a == L"--race")
      raceFile = N();
    else if (a == L"--tour") {
      std::wstring q = N();
      for (size_t p = 0; p < q.size();) {
        size_t e = q.find(L';', p);
        if (e == std::wstring::npos) e = q.size();
        V3 v;
        if (swscanf_s(q.substr(p, e - p).c_str(), L"%f,%f,%f", &v.x, &v.y, &v.z) == 3) tour.push_back(v);
        p = e + 1;
      }
      shots = (int)tour.size();
    } else if (a == L"--expo")
      expoK = (float)_wtof(N());
    else if (a == L"--focus")
      focusOpt = _wtoi(N());
    else if (a == L"--free")
      swscanf_s(N(), L"%f,%f,%f,%f,%f,%f", &freeCam[0], &freeCam[1], &freeCam[2], &freeCam[3], &freeCam[4],
                &freeCam[5]);
    else if (a == L"--orbit")
      swscanf_s(N(), L"%f,%f,%f", &orbYaw, &orbPitch, &orbDist);
  }
  wchar_t ex[MAX_PATH];
  GetModuleFileNameW(0, ex, MAX_PATH);
  dataDir = ex;
  dataDir = dataDir.substr(0, dataDir.find_last_of(L'\\')) + L"\\data";
  WNDCLASSW wc = {};
  wc.lpfnWndProc = proc;
  wc.hInstance = hi;
  wc.lpszClassName = L"PITWALL";
  wc.hIcon = LoadIconW(hi, L"APP");
  wc.hbrBackground = (HBRUSH)GetStockObject(BLACK_BRUSH);
  RegisterClassW(&wc);
  RECT r = {0, 0, W, H};
  if (!hidden) {
    calmMode = GetFileAttributesW(calmFile().c_str()) != INVALID_FILE_ATTRIBUTES;
    r.right = GetSystemMetrics(SM_CXSCREEN) * 7 / 10;
    r.bottom = GetSystemMetrics(SM_CYSCREEN) * 7 / 10;
    W = r.right;
    H = r.bottom;
  }
  AdjustWindowRect(&r, WS_OVERLAPPEDWINDOW, 0);
  int ww = r.right - r.left, wh = r.bottom - r.top;
  if (hidden) {
    ww = W;
    wh = H;
  }
  wnd = CreateWindowExW(hidden ? WS_EX_TOOLWINDOW : 0, L"PITWALL", L"PITWALL",
                        hidden ? WS_POPUP : WS_OVERLAPPEDWINDOW, (GetSystemMetrics(SM_CXSCREEN) - ww) / 2,
                        (GetSystemMetrics(SM_CYSCREEN) - wh) / 2, ww, wh, 0, 0, hi, 0);
  D3D_FEATURE_LEVEL fl = D3D_FEATURE_LEVEL_11_0;
  if (FAILED(D3D11CreateDevice(0, D3D_DRIVER_TYPE_HARDWARE, 0, D3D11_CREATE_DEVICE_BGRA_SUPPORT, &fl, 1,
                               D3D11_SDK_VERSION, &dev, 0, &ctx)))
    fail(L"PITWALL needs a graphics card with DirectX 11.");
  IDXGIDevice1 *xd;
  dev->QueryInterface(&xd);
  xd->SetMaximumFrameLatency(1);
  IDXGIAdapter *ad;
  xd->GetAdapter(&ad);
  IDXGIFactory5 *fc = nullptr;
  ad->GetParent(IID_PPV_ARGS(&fc));
  if (!fc) fail(L"PITWALL needs Windows 10 or later.");
  BOOL tr = 0;
  fc->CheckFeatureSupport(DXGI_FEATURE_PRESENT_ALLOW_TEARING, &tr, sizeof tr);
  tearing = tr;
  DXGI_SWAP_CHAIN_DESC1 sd = {(UINT)W,
                              (UINT)H,
                              DXGI_FORMAT_R8G8B8A8_UNORM,
                              0,
                              {1, 0},
                              DXGI_USAGE_RENDER_TARGET_OUTPUT,
                              3,
                              DXGI_SCALING_STRETCH,
                              DXGI_SWAP_EFFECT_FLIP_DISCARD,
                              DXGI_ALPHA_MODE_IGNORE,
                              tearing ? (UINT)DXGI_SWAP_CHAIN_FLAG_ALLOW_TEARING : 0};
  if (FAILED(fc->CreateSwapChainForHwnd(dev, wnd, &sd, 0, 0, &swap)))
    fail(L"Could not open the window for drawing.");
  fc->MakeWindowAssociation(wnd, DXGI_MWA_NO_ALT_ENTER);
  if (!hidden) {
    if (!windowed) goFull(true);
    ShowWindow(wnd, quiet ? SW_SHOWNOACTIVATE : SW_SHOW);
    if (!quiet) SetForegroundWindow(wnd);
    audioStart();
  }
  net.replay = raceFile.empty() ? dataDir + L"\\replay.pwr" : raceFile;
  net.start("pyzhost.tailca0a48.ts.net", FEEDS[feed]);
  // assets load on several threads
  static const wchar_t *EN[] = {L"ground_c", L"ground_n", L"hard_c", L"hard_n", L"masks",
                                L"rubber",   L"boards",   L"signs",  L"strips"};
  ID3D11ShaderResourceView *edge[10] = {};
  {
    std::vector<std::thread> th;
    for (int i = 0; i < 9; i++)
      th.emplace_back([&, i] { edge[i] = texDDS(dataDir + L"\\" + EN[i] + L".dds"); });
    for (auto &t : th) t.join();
    for (int i = 0; i < 9; i++)
      if (!edge[i]) fail(L"A picture is missing from the data folder.");
  }
  ID3D11ShaderResourceView *lawnS[2] = {texDDS(dataDir + L"\\lawn.dds"), texDDS(dataDir + L"\\blades.dds")};
  if (!lawnS[0] || !lawnS[1]) fail(L"The grass pictures are missing from the data folder.");
  ID3D11ShaderResourceView *wild[4] = {nullptr, texDDS(dataDir + L"\\plants.dds"),
                                       texDDS(dataDir + L"\\skids.dds"), texDDS(dataDir + L"\\road.dds")};
  if (!wild[1] || !wild[2] || !wild[3])
    fail(L"The plant pictures are missing from the data folder."); // t47 where the long grass grows, t48 its
                                                                   // plants, t49 tyre marks, t51 wear of the
                                                                   // road
  // registers t25 to t33; t34 is the ground map of the circuit
  static const wchar_t *SN[] = {L"day", L"golden", L"dusk", L"rain"};
  ID3D11ShaderResourceView *skyT[4] = {};
  {
    std::vector<std::thread> th;
    for (int i = 0; i < 4; i++)
      th.emplace_back([&, i] {
        Img g = loadImg(dataDir + L"\\sky_" + SN[i] + L".png");
        if (!g.p.empty()) skyT[i] = texSky(g);
      });
    for (auto &t : th) t.join();
    for (auto t : skyT)
      if (!t) fail(L"A sky is missing from the data folder.");
    FILE *f = nullptr;
    _wfopen_s(&f, (dataDir + L"\\sky.txt").c_str(), L"r");
    if (!f) fail(L"The sky data is missing from the data folder.");
    char nm[32];
    for (auto &s : skyM) {
      fscanf_s(f, "%31s %f %f", nm, 32, &s.el, &s.az);
      auto rv = [&](V3 &v) { fscanf_s(f, "%f %f %f", &v.x, &v.y, &v.z); };
      rv(s.sun);
      rv(s.E);
      rv(s.hor);
      rv(s.top);
      for (auto &q : s.sh) rv(q);
    }
    fclose(f);
  }
  ID3D11ShaderResourceView *stS[3] = {texDDS(dataDir + L"\\struct_c.dds"),
                                      texDDS(dataDir + L"\\struct_n.dds"),
                                      texDDS(dataDir + L"\\struct_s.dds")};
  for (auto s : stS)
    if (!s) fail(L"A building picture is missing from the data folder.");
  auto nz = noiseTex(512);
  ID3D11ShaderResourceView *nzS = texRGBA(nz.data(), 512, 512);
  auto lf = leafTex(512);
  ID3D11ShaderResourceView *leafS = texRGBA(lf.data(), 512, 512);
  if (!hud.init(dev, dataDir)) fail(L"Could not start the text renderer.");
  ID3D11ShaderResourceView *crowdT[2] = {texDDS(dataDir + L"\\crowd_c.dds"),
                                         texDDS(dataDir + L"\\crowd_n.dds")};
  if (!crowdT[0] || !crowdT[1]) fail(L"The spectator pictures are missing from the data folder.");
  // shaders and fixed state
  auto carVSc = cso(L"carVS");
  D3D11_INPUT_ELEMENT_DESC ie[] = {
      {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"NORMAL", 0, DXGI_FORMAT_R8G8B8A8_SNORM, 0, 12, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"TEXCOORD", 0, DXGI_FORMAT_R32G32_FLOAT, 0, 16, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"COLOR", 0, DXGI_FORMAT_R8G8B8A8_UNORM, 0, 24, D3D11_INPUT_PER_VERTEX_DATA, 0},
      {"MAT", 0, DXGI_FORMAT_R8G8B8A8_UINT, 0, 28, D3D11_INPUT_PER_VERTEX_DATA, 0}};
  static_assert(sizeof(Vtx) == 32, "vertex");
  ID3D11InputLayout *il;
  dev->CreateInputLayout(ie, 5, carVSc.data(), carVSc.size(), &il);
  static CarLook carLook;
  if (!carLook.load(dataDir, carVSc.data(), carVSc.size()))
    fail(L"The car pictures are missing from the data folder.");
  auto *vCar = VS(L"carVS"), *vCarS = VS(L"carShadowVS"), *vCarD = VS(L"carDepthVS"),
       *vWorld = VS(L"worldVS"), *vTree = VS(L"treeVS"), *vWorldS = VS(L"worldShadowVS"),
       *vTreeS = VS(L"treeShadowVS"), *vSky = VS(L"skyVS"), *vPtl = VS(L"ptlVS"), *vPool = VS(L"poolVS"),
       *vWh = VS(L"wheelVS"), *vRain = VS(L"rainVS"), *vStr = VS(L"structVS"), *vStrS = VS(L"structShadowVS"),
       *vFs = VS(L"fsVS"), *vThin = VS(L"thinVS"), *vBok = VS(L"bokVS"), *vTuft = VS(L"tuftVS");
  auto *pCar = PS(L"carPS"), *pWorld = PS(L"worldPS"), *pShadow = PS(L"shadowPS"), *pSky = PS(L"skyPS"),
       *pEnv = PS(L"envPS"), *pPtl = PS(L"ptlPS"), *pPool = PS(L"poolPS"), *pWh = PS(L"wheelPS"),
       *pRain = PS(L"rainPS"), *pStr = PS(L"structPS"), *pStrC = PS(L"structCutPS"),
       *pStrW = PS(L"structWallPS"), *pStrP = PS(L"structPlainPS"), *pStrF = PS(L"structFarPS"),
       *pAo = PS(L"aoPS"), *pVol = PS(L"volPS"), *pComb = PS(L"combinePS"), *pTaa = PS(L"taaPS"),
       *pAcc = PS(L"accPS"), *pVbl = PS(L"vblPS"), *pDown = PS(L"downPS"), *pUp = PS(L"upPS"),
       *pFinal = PS(L"finalPS"), *pDof = PS(L"dofPS"), *pBok = PS(L"bokPS"), *pMb = PS(L"mbPS"),
       *pGround = PS(L"groundPS"), *pThin = PS(L"thinPS"), *pTree = PS(L"treePS"), *pTreeF = PS(L"treeFarPS"),
       *pTreeS = PS(L"treeShadowPS"), *pTuft = PS(L"tuftPS");
  ID3D11SamplerState *sm[4];
  {
    D3D11_SAMPLER_DESC s = {};
    s.MaxLOD = 99;
    s.MaxAnisotropy = 4;
    s.Filter = D3D11_FILTER_ANISOTROPIC;
    s.MipLODBias = -0.6f;
    s.AddressU = s.AddressV = s.AddressW = D3D11_TEXTURE_ADDRESS_WRAP;
    dev->CreateSamplerState(&s, &sm[0]);
    s.MipLODBias = 0;
    s.AddressU = s.AddressV = s.AddressW = D3D11_TEXTURE_ADDRESS_CLAMP;
    s.Filter = D3D11_FILTER_MIN_MAG_MIP_LINEAR;
    dev->CreateSamplerState(&s, &sm[1]);
    s.Filter = D3D11_FILTER_COMPARISON_MIN_MAG_LINEAR_MIP_POINT;
    s.ComparisonFunc = D3D11_COMPARISON_LESS_EQUAL;
    dev->CreateSamplerState(&s, &sm[2]);
    s.Filter = D3D11_FILTER_MIN_MAG_MIP_POINT;
    s.ComparisonFunc = D3D11_COMPARISON_NEVER;
    dev->CreateSamplerState(&s, &sm[3]);
  }
  ID3D11DepthStencilState *dsW, *dsR, *dsS, *dsN;
  {
    D3D11_DEPTH_STENCIL_DESC d = {};
    d.DepthEnable = 1;
    d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
    d.DepthFunc = D3D11_COMPARISON_GREATER_EQUAL;
    dev->CreateDepthStencilState(&d, &dsW);
    d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ZERO;
    dev->CreateDepthStencilState(&d, &dsR);
    d.DepthWriteMask = D3D11_DEPTH_WRITE_MASK_ALL;
    d.DepthFunc = D3D11_COMPARISON_LESS_EQUAL;
    dev->CreateDepthStencilState(&d, &dsS);
    d.DepthEnable = 0;
    dev->CreateDepthStencilState(&d, &dsN);
  }
  ID3D11RasterizerState *rsN, *rsS, *rsC;
  {
    D3D11_RASTERIZER_DESC d = {};
    d.FillMode = D3D11_FILL_SOLID;
    d.CullMode = D3D11_CULL_NONE;
    d.DepthClipEnable = 1;
    dev->CreateRasterizerState(&d, &rsN);
    d.SlopeScaledDepthBias = 1.6f;
    d.DepthClipEnable = 0;
    dev->CreateRasterizerState(&d, &rsS);
    d.SlopeScaledDepthBias = 0;
    d.DepthClipEnable = 1;
    dev->CreateRasterizerState(&d, &rsC);
  }
  ID3D11BlendState *bsP, *bsA, *bsM, *bsV;
  {
    D3D11_BLEND_DESC b = {};
    auto &t = b.RenderTarget[0];
    t.BlendEnable = 1;
    t.SrcBlend = D3D11_BLEND_ONE;
    t.DestBlend = D3D11_BLEND_INV_SRC_ALPHA;
    t.BlendOp = t.BlendOpAlpha = D3D11_BLEND_OP_ADD;
    t.SrcBlendAlpha = D3D11_BLEND_ONE;
    t.DestBlendAlpha = D3D11_BLEND_INV_SRC_ALPHA;
    t.RenderTargetWriteMask = 7;
    dev->CreateBlendState(&b, &bsP);
    b.IndependentBlendEnable = 1;
    b.RenderTarget[1] = t;
    b.RenderTarget[1].RenderTargetWriteMask = 4;
    dev->CreateBlendState(&b, &bsV);
    b.IndependentBlendEnable =
        0; /* smoke: also thins out the share of the car shadow in the velocity picture */
    t.RenderTargetWriteMask = 15;
    t.SrcBlend = D3D11_BLEND_SRC_ALPHA;
    dev->CreateBlendState(&b, &bsA);
    t.SrcBlend = D3D11_BLEND_ZERO;
    t.DestBlend = D3D11_BLEND_SRC_COLOR;
    t.SrcBlendAlpha = D3D11_BLEND_ZERO;
    t.DestBlendAlpha = D3D11_BLEND_ONE;
    dev->CreateBlendState(&b, &bsM);
  }
  // car model
  struct Sub {
    UINT ib, n, vb;
  };
  Sub sub[3][10] = {};
  ID3D11Buffer *cvb, *cib;
  {
    auto f = slurp(dataDir + L"\\car.pwm");
    if (f.size() < 8 || memcmp(f.data(), "PWM2", 4)) fail(L"The car model is missing from the data folder.");
    uint32_t n = *(uint32_t *)&f[4];
    struct Hd {
      uint32_t l, p, v, i;
    } *hd = (Hd *)&f[8];
    const char *q = &f[8 + n * 16];
    std::vector<Vtx> V;
    std::vector<uint32_t> I;
    for (uint32_t k = 0; k < n; k++) {
      Sub &s = sub[hd[k].l][hd[k].p];
      s.vb = (UINT)V.size();
      s.ib = (UINT)I.size();
      s.n = hd[k].i;
      V.insert(V.end(), (const Vtx *)q, (const Vtx *)q + hd[k].v);
      q += (size_t)hd[k].v * sizeof(Vtx);
      I.insert(I.end(), (uint32_t *)q, (uint32_t *)q + hd[k].i);
      q += hd[k].i * 4;
    }
    cvb = mkBuf(V.data(), V.size() * sizeof(Vtx), D3D11_BIND_VERTEX_BUFFER);
    cib = mkBuf(I.data(), I.size() * 4, D3D11_BIND_INDEX_BUFFER);
    dmgLoad(f);
  }
  ID3D11ShaderResourceView *treeT[3] = {texDDS(dataDir + L"\\woods_c.dds"),
                                        texDDS(dataDir + L"\\woods_n.dds"),
                                        texDDS(dataDir + L"\\woods_e.dds")};
  if (!treeT[0] || !treeT[1] || !treeT[2]) fail(L"The tree pictures are missing from the data folder.");
  struct TreeK {
    float side, high, foot;
  };
  std::vector<TreeK> treeK;
  {
    auto v = slurp(dataDir + L"\\woods.txt");
    v.push_back(0);
    for (char *p = strtok(v.data(), "\r\n"); p; p = strtok(nullptr, "\r\n")) {
      char nm[64];
      int r;
      float off;
      TreeK k;
      if (sscanf(p, "%d %63s %f %f %f %f", &r, nm, &k.side, &k.high, &off, &k.foot) == 6) treeK.push_back(k);
    }
    if (treeK.empty()) fail(L"The tree list is missing from the data folder.");
  }
  CB cbF, cbD, cbC, cbP;
  cbF.make(sizeof(Frame));
  cbD.make(sizeof(DrawCB));
  cbC.make(64);
  cbP.make(sizeof(PostCB));
  Dyn dPart, dCar, dPtl, dTree, dPool;
  dPart.make(sizeof(PartI), 4096);
  dCar.make(sizeof(CarI), 64);
  dPtl.make(sizeof(Ptl), 5000);
  dTree.make(32, 131072);
  Dyn dTreeA;
  dTreeA.make(32, 65536); /* the second one: every tree, for the shadow over the whole circuit */
  struct TreeC {
    V3 c;
    float r;
    uint32_t a, n;
  };
  std::vector<TreeC> treeC; /* trees by plots of 64 m */
  dPool.make(32, 64);
  Dyn dWh;
  dWh.make(64, 96);
  struct TuftT {
    float x, z, cell, reach;
  };
  Dyn dTuft;
  dTuft.make(16, 1024);
  UINT nTuft = 0;
  Tex smStatic = mkDepth(4096, 4096, true), smKey = mkDepth(3072, 3072), smTop = mkDepth(1024, 1024),
      smCar = mkDepth(3072, 3072);
  // sky light cube
  ID3D11Texture2D *cubA, *cubB;
  ID3D11ShaderResourceView *cubAS, *cubBS;
  ID3D11RenderTargetView *cubR[7][6];
  {
    D3D11_TEXTURE2D_DESC d = {128,
                              128,
                              7,
                              6,
                              DXGI_FORMAT_R16G16B16A16_FLOAT,
                              {1, 0},
                              D3D11_USAGE_DEFAULT,
                              D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE,
                              0,
                              D3D11_RESOURCE_MISC_TEXTURECUBE};
    dev->CreateTexture2D(&d, 0, &cubB);
    dev->CreateShaderResourceView(cubB, 0, &cubBS);
    d.MipLevels = 1;
    dev->CreateTexture2D(&d, 0, &cubA);
    dev->CreateShaderResourceView(cubA, 0, &cubAS);
    for (int m = 0; m < 7; m++)
      for (int f = 0; f < 6; f++) {
        D3D11_RENDER_TARGET_VIEW_DESC v = {d.Format, D3D11_RTV_DIMENSION_TEXTURE2DARRAY};
        v.Texture2DArray = {(UINT)(m ? m : 0), (UINT)f, 1};
        dev->CreateRenderTargetView(m ? cubB : cubA, &v, &cubR[m][f]);
      }
  }
  const int CD = 256;
  ID3D11Texture2D *cubD;
  ID3D11ShaderResourceView *cubDS;
  ID3D11RenderTargetView *cubDR[6];
  Tex cubDz = mkDepth(CD, CD);
  {
    D3D11_TEXTURE2D_DESC d = {(UINT)CD,
                              (UINT)CD,
                              0,
                              6,
                              DXGI_FORMAT_R11G11B10_FLOAT,
                              {1, 0},
                              D3D11_USAGE_DEFAULT,
                              D3D11_BIND_RENDER_TARGET | D3D11_BIND_SHADER_RESOURCE,
                              0,
                              D3D11_RESOURCE_MISC_TEXTURECUBE | D3D11_RESOURCE_MISC_GENERATE_MIPS};
    dev->CreateTexture2D(&d, 0, &cubD);
    dev->CreateShaderResourceView(cubD, 0, &cubDS);
    for (int f = 0; f < 6; f++) {
      D3D11_RENDER_TARGET_VIEW_DESC v = {d.Format, D3D11_RTV_DIMENSION_TEXTURE2DARRAY};
      v.Texture2DArray = {0, (UINT)f, 1};
      dev->CreateRenderTargetView(cubD, &v, &cubDR[f]);
    }
  }
  ID3D11Buffer *gvb = nullptr, *gib = nullptr, *svb = nullptr, *sib = nullptr, *stvb = nullptr,
               *stib = nullptr, *hvb = nullptr, *hib = nullptr;
  UINT runN = 0;
  UINT gn = 0, sn = 0;
  Dyn dLamp, dCell, dLts;
  UINT ltsN = 0;
  Tex rtDof, rtNear, rtMb[2], rtVol2, rtC, rtWh, rtV, rtD, rtRef, rtRefD, rtAo, rtVol, rtMix, hist[2], blm[7];
  ID3D11RenderTargetView *bb = nullptr;
  float scale = scaleOpt > 0 ? scaleOpt : 0.6f, builtScale = 0;
  int hi_ = 0;
  M4 prevVP;
  bool havePrev = false;
  int frame = 0;
  Look look = LOOKS[tod];
  float lookT = 1;
  Look from = look;
  int lastTod = tod, skFrom = look.sky;
  float cloudS = 0;
  bool envDirty = true, staticDirty = true;
  float wetS = 0, rainS = 0, fade = 0;
  struct Q {
    ID3D11Query *dj, *t[8];
    bool used = false;
  };
  Q qs[4];
  for (auto &q : qs) {
    D3D11_QUERY_DESC d = {D3D11_QUERY_TIMESTAMP_DISJOINT, 0};
    dev->CreateQuery(&d, &q.dj);
    d.Query = D3D11_QUERY_TIMESTAMP;
    for (auto &t : q.t) dev->CreateQuery(&d, &t);
  }
  float gpuMs = 0, passMs[7] = {};
  double gpuSum = 0;
  int gpuN = 0;
  std::vector<float> fts;
  double prevT = nowSec(), start = prevT, fpsT = prevT;
  int fpsN = 0, fps = 0, shotN = 0;
  double lastScale = prevT;
  auto nextStop = [&](int i) {
    if (tour.empty()) return;
    V3 q = tour[i % tour.size()];
    autoCam = q.x < 0;
    if (!autoCam) camMode = (int)q.x;
    tod = (int)q.y & 3;
    forceWet = q.z;
    shotSeed++;
    tvIdx = -1;
    cut = true;
    focusId = -1;
    shotStart = -1e9;
  };
  nextStop(0);
  auto fs = [&](ID3D11PixelShader *p) {
    ctx->IASetInputLayout(0);
    ctx->VSSetShader(vFs, 0, 0);
    ctx->PSSetShader(p, 0, 0);
    ctx->Draw(3, 0);
  };
  auto target = [&](Tex &t, ID3D11DepthStencilView *d = nullptr) {
    D3D11_VIEWPORT v = {0, 0, (float)t.w, (float)t.h, 0, 1};
    ctx->RSSetViewports(1, &v);
    ctx->OMSetRenderTargets(1, &t.rt, d);
  };
  ID3D11ShaderResourceView *nul[24] = {};
  auto unbind = [&]() { ctx->PSSetShaderResources(0, 10, nul); };
  UINT stv = 32, zero = 0;
  auto geo = [&](ID3D11Buffer *v, ID3D11Buffer *i) {
    ctx->IASetInputLayout(il);
    ctx->IASetVertexBuffers(0, 1, &v, &stv, &zero);
    ctx->IASetIndexBuffer(i, DXGI_FORMAT_R32_UINT, 0);
  };
  // the big structures: only the parts in view, small detail only near the camera
  UINT strTris = 0;
  auto drawStruct = [&](const M4 &m, V3 eye, float zoom, bool shadow, bool nearS = false,
                        bool simple = false) {
    if (!stvb) return;
    V3 pn[5];
    float pd[5];
    if (!shadow || nearS)
      for (int k = 0; k < 5; k++) {
        int c = k / 2;
        float s = k & 1 ? -1.f : 1.f;
        auto g = [&](int r) { return k == 4 ? m.m[r][3] : m.m[r][3] + s * m.m[r][c]; };
        V3 q(g(0), g(1), g(2));
        float l = std::max(1e-9f, len(q));
        pn[k] = q * (1 / l);
        pd[k] = g(3) / l;
      }
    geo(stvb, stib);
    ctx->VSSetShader(shadow ? vStrS : vStr, 0, 0);
    ctx->PSSetShader(shadow ? nullptr : pStr, 0, 0);
    ctx->PSSetShaderResources(35, 3, stS);
    ctx->PSSetShaderResources(41, 2, crowdT);
    UINT tr = 0;
    static std::vector<std::pair<float, const Part3 *>> vis;
    vis.clear();
    for (auto &q : world.parts) {
      float d = len(q.c - eye);
      if (shadow && !nearS) {
        if (q.far_ < 280) continue;
      } else {
        if (d - q.r > q.far_ * zoom) continue;
        bool in = true;
        for (int k = 0; k < 5 && in; k++)
          if (dot(pn[k], q.c) + pd[k] < -q.r) in = false;
        if (!in) continue;
      }
      vis.push_back({d - q.r, &q});
    }
    if (!shadow)
      std::sort(vis.begin(), vis.end(), [](auto &a, auto &b) {
        return a.first < b.first;
      }); // near to far, so what is hidden is never shaded
    if (simple) ctx->PSSetShader(pStrF, 0, 0);
    for (auto &v : vis) {
      const Part3 &q = *v.second;
      UINT n = q.count - q.cut, a = q.first;
      tr += q.count / 3;
      if (!n) continue;
      if (shadow || simple) {
        ctx->DrawIndexed(n, a, 0);
        continue;
      }
      UINT ns[3] = {q.srf, q.wall, n - q.srf - q.wall};
      ID3D11PixelShader *ps[3] = {pStr, pStrW, pStrP};
      for (int k = 0; k < 3; a += ns[k++])
        if (ns[k]) {
          ctx->PSSetShader(ps[k], 0, 0);
          ctx->DrawIndexed(ns[k], a, 0);
        }
    }
    if (!shadow && !simple) {
      ctx->PSSetShader(pStrC, 0, 0);
      for (auto &v : vis)
        if (v.second->cut)
          ctx->DrawIndexed(v.second->cut, v.second->first + v.second->count - v.second->cut, 0);
      strTris = tr;
    }
  };
  bool wasLive = false;
  float introA = 1;
  double readyT = 0;
  RaceInfo race;
  std::vector<Event> evs;
  std::string status = "Connecting";
  bool live = false;
  int lastFocus = -2, lastMode = -1;
  while (running) {
    MSG m;
    while (PeekMessageW(&m, 0, 0, 0, PM_REMOVE)) {
      TranslateMessage(&m);
      DispatchMessageW(&m);
    }
    if (!running) break;
    if (IsIconic(wnd)) {
      Sleep(60);
      prevT = nowSec();
      continue;
    }
    double now = nowSec();
    float dt = (float)std::min(0.1, now - prevT);
    if (now - prevT < 0.5) fts.push_back((float)(now - prevT) * 1000);
    prevT = now;
    fpsN++;
    if (now - fpsT > 0.5) {
      fps = (int)(fpsN / (now - fpsT) + 0.5);
      fpsT = now;
      fpsN = 0;
    }
    if (frameLog) { // one line per frame: wall clock, time in the race, frame time, graphics card time, internal size
      FILETIME ft;
      GetSystemTimePreciseAsFileTime(&ft);
      double wall = (((uint64_t)ft.dwHighDateTime << 32 | ft.dwLowDateTime) - 116444736000000000ull) * 1e-7;
      fprintf(frameLog, "%.4f,%.3f,%.3f,%.2f,%d,%d\n", wall, renderT, fts.empty() ? 0.f : fts.back(), gpuMs, rtC.w, rtC.h);
      if (fpsN == 0) fflush(frameLog);
    }
    if (phK >= 0 && (resized || scale != builtScale)) phK = -1;
    if (phK >= 0) {
      dt = phSh / phN;
      now = phT + dt * (phK + 1);
    }
    float time = (float)fmod(now - start, 4000.0);
    if (resized || scale != builtScale) {
      bool rs = resized;
      resized = false;
      builtScale = scale;
      if (rs) {
        ctx->OMSetRenderTargets(0, 0, 0);
        rel(bb);
        {
          DXGI_SWAP_CHAIN_DESC1 cd1;
          swap->GetDesc1(&cd1);
          if ((int)cd1.Width != W || (int)cd1.Height != H) {
            ctx->ClearState();
            ctx->Flush();
            if (FAILED(swap->ResizeBuffers(0, W, H, DXGI_FORMAT_UNKNOWN, sd.Flags)))
              fail(L"Could not resize the picture.");
          }
        }
        ID3D11Texture2D *t;
        swap->GetBuffer(0, IID_PPV_ARGS(&t));
        dev->CreateRenderTargetView(t, 0, &bb);
        t->Release();
        hud.resize(dev, W, H);
        rtDof.free();
        rtDof = mkRT(W / 2, H / 2, DXGI_FORMAT_R16G16B16A16_FLOAT);
        rtNear.free();
        rtNear = mkRT(W / 2, H / 2, DXGI_FORMAT_R8G8B8A8_UNORM);
        for (int i = 0; i < 2; i++) {
          rtMb[i].free();
          rtMb[i] = mkRT(W / 2, H / 2, DXGI_FORMAT_R16G16B16A16_FLOAT);
        }
        for (int i = 0; i < 2; i++) {
          hist[i].free();
          hist[i] = mkRT(W, H, DXGI_FORMAT_R16G16B16A16_FLOAT);
        }
        int a = W, b = H;
        for (int i = 0; i < 7; i++) {
          blm[i].free();
          a = std::max(2, a / 2);
          b = std::max(2, b / 2);
          blm[i] = mkRT(a, b, DXGI_FORMAT_R11G11B10_FLOAT);
        }
        havePrev = false;
      }
      int rw = (int)(W * scale + 0.5f) & ~1, rh = (int)(H * scale + 0.5f) & ~1;
      for (Tex *t : {&rtC, &rtWh, &rtV, &rtD, &rtRef, &rtRefD, &rtAo, &rtVol, &rtVol2, &rtMix}) t->free();
      rtC = mkRT(rw, rh, DXGI_FORMAT_R11G11B10_FLOAT);
      rtWh = mkRT(rw, rh, DXGI_FORMAT_R11G11B10_FLOAT);
      rtV = mkRT(rw, rh, DXGI_FORMAT_R16G16B16A16_FLOAT);
      rtD = mkDepth(rw, rh);
      rtRef = mkRT(rw / 2, rh / 2, DXGI_FORMAT_R11G11B10_FLOAT, true);
      rtRefD = mkDepth(rw / 2, rh / 2);
      rtAo = mkRT(rw / 2, rh / 2, DXGI_FORMAT_R8_UNORM);
      rtVol = mkRT(rw / 4, rh / 4, DXGI_FORMAT_R16G16B16A16_FLOAT);
      rtVol2 = mkRT(rw / 4, rh / 4, DXGI_FORMAT_R16G16B16A16_FLOAT);
      rtMix = mkRT(rw, rh, DXGI_FORMAT_R16G16B16A16_FLOAT);
    }
    // new circuit
    std::shared_ptr<Track> nt;
    {
      std::lock_guard<std::mutex> l(net.m);
      nt = net.track;
    }
    if (nt && nt != curT) {
      bool same = curT && curT->id == nt->id;
      curT = nt;
      if (!same) {
        world = World();
        buildWorld(*curT, world);
        {
          auto &T = world.trees;
          crowns.clear();
          for (auto &g : T) {
            const TreeK &q = treeK[std::min((size_t)g.pad, treeK.size() - 1)];
            float k = g.h / q.high;
            crowns.push_back({g.x, g.z, g.y + g.h * 0.12f, g.y + g.h * 0.96f, q.side * k * 0.34f});
            g.s = q.side * k;
            g.h = q.foot * k;
          }
          auto key = [](const TreeG &g) {
            return std::make_pair((int)floorf(g.x / 64), (int)floorf(g.z / 64));
          };
          std::sort(T.begin(), T.end(), [&](const TreeG &a, const TreeG &b) { return key(a) < key(b); });
          treeC.clear();
          for (size_t i = 0; i < T.size();) {
            size_t e = i;
            V3 lo(1e9f, 1e9f, 1e9f), hi(-1e9f, -1e9f, -1e9f);
            for (; e < T.size() && key(T[e]) == key(T[i]); e++) {
              auto &g = T[e];
              lo =
                  V3(std::min(lo.x, g.x - g.s * 0.5f), std::min(lo.y, g.y), std::min(lo.z, g.z - g.s * 0.5f));
              hi = V3(std::max(hi.x, g.x + g.s * 0.5f), std::max(hi.y, g.y + g.s),
                      std::max(hi.z, g.z + g.s * 0.5f));
            }
            treeC.push_back({(lo + hi) * 0.5f, len(hi - lo) * 0.5f, (uint32_t)i, (uint32_t)(e - i)});
            i = e;
          }
        }
        world.cut();
        for (auto b : {&gvb, &gib, &svb, &sib, &stvb, &stib, &hvb, &hib}) rel(*b);
        hvb = mkBuf(world.thin.v.data(), world.thin.v.size() * 32, D3D11_BIND_VERTEX_BUFFER);
        hib = mkBuf(world.thin.i.data(), world.thin.i.size() * 4, D3D11_BIND_INDEX_BUFFER);
        {
          rel(edge[9]);
          D3D11_TEXTURE2D_DESC d = {(UINT)world.zw,
                                    (UINT)world.zh,
                                    1,
                                    1,
                                    DXGI_FORMAT_R16G16B16A16_UNORM,
                                    {1, 0},
                                    D3D11_USAGE_IMMUTABLE,
                                    D3D11_BIND_SHADER_RESOURCE};
          D3D11_SUBRESOURCE_DATA z = {world.zone.data(), (UINT)world.zw * 8};
          ID3D11Texture2D *zt;
          if (SUCCEEDED(dev->CreateTexture2D(&d, &z, &zt))) {
            dev->CreateShaderResourceView(zt, 0, &edge[9]);
            zt->Release();
          }
          rel(wild[0]);
          z.pSysMem = world.wild.data();
          if (SUCCEEDED(dev->CreateTexture2D(&d, &z, &zt))) {
            dev->CreateShaderResourceView(zt, 0, &wild[0]);
            zt->Release();
          }
        }
        stvb = mkBuf(world.strc.v.data(), world.strc.v.size() * 32, D3D11_BIND_VERTEX_BUFFER);
        stib = mkBuf(world.strc.i.data(), world.strc.i.size() * 4, D3D11_BIND_INDEX_BUFFER);
        gvb = mkBuf(world.ground.v.data(), world.ground.v.size() * 32, D3D11_BIND_VERTEX_BUFFER);
        gib = mkBuf(world.ground.i.data(), world.ground.i.size() * 4, D3D11_BIND_INDEX_BUFFER);
        svb = mkBuf(world.solid.v.data(), world.solid.v.size() * 32, D3D11_BIND_VERTEX_BUFFER);
        sib = mkBuf(world.solid.i.data(), world.solid.i.size() * 4, D3D11_BIND_INDEX_BUFFER);
        gn = (UINT)world.ground.i.size();
        sn = (UINT)world.solid.i.size();
        dLamp.free();
        dCell.free();
        dLamp.make(48, (UINT)world.lamps.size() + 1);
        dLamp.set(world.lamps.data(), world.lamps.size());
        dCell.make(4, (UINT)world.cells.size());
        dCell.set(world.cells.data(), world.cells.size());
        {
          struct Lt {
            V3 p;
            float size;
            V3 c;
            float k;
            V3 n;
            float pad;
          };
          std::vector<Lt> lt;
          for (const Mesh *m : {&world.solid, &world.strc})
            for (size_t k = 0; k + 5 < m->i.size(); k += 3) {
              const Vtx &a = m->v[m->i[k]], &b = m->v[m->i[k + 1]], &c = m->v[m->i[k + 2]];
              if (a.m[0] != 7) continue;
              V3 q = cross(b.p - a.p, c.p - b.p);
              float s = sqrtf(len(q));
              if (s < 1.5f)
                lt.push_back(
                    {(a.p + c.p) * 0.5f, s, V3(s2l(a.c[0] / 255.f), s2l(a.c[1] / 255.f), s2l(a.c[2] / 255.f)),
                     a.m[1] / 255.f * 40 * 6, V3(a.n[0] / 127.f, a.n[1] / 127.f, a.n[2] / 127.f), 0});
              k += 3;
            }
          dLts.free();
          ltsN = (UINT)lt.size();
          dLts.make(48, ltsN + 1);
          dLts.set(lt.data(), ltsN);
        } /* every small light, for the discs they make out of focus */
        staticDirty = true;
        vis.clear();
        ptl.clear();
        renderT = 0;
        tvIdx = -1;
        fade = 0;
        cut = true;
        if (!shot.empty())
          printf("world solid %zu ground %zu lamps %zu trees %zu\n", world.solid.i.size() / 3,
                 world.ground.i.size() / 3, world.lamps.size(), world.trees.size());
      }
    }
    updateCars(now, dt, race, evs, status, live);
    updatePtl(dt);
    if (phK < 0) director(now);
    if (!wasLive && live) {
      wasLive = true;
    }
    fade = std::min(1.f, fade + (curT ? dt * 0.9f : 0));
    if (curT && readyT == 0) readyT = now;
    if (readyT > 0 && now - readyT > 1.9 && now - start > 2.4) introA = std::max(0.f, introA - dt * 1.8f);
    uiA += ((now < uiUntil && !hidden ? 1.f : 0.f) - uiA) * std::min(1.f, dt * 9);
    wetNow = forceWet >= 0 ? forceWet : race.wet;
    float tw = wetNow, tr2 = forceWet >= 0 ? (forceWet > 0.7f ? forceWet : 0) : race.rain;
    float base = 0;
    float ct = std::max(tr2 > 0.02f ? 1.f : 0.f, sat(tw * 2.0f));
    float cp = cloudS;
    cloudS += (ct - cloudS) * std::min(1.f, dt * (frame < 60 ? 60 : 0.25f));
    if (fabsf(cloudS - ct) < 0.004f) cloudS = ct;
    if (cloudS != cp) envDirty = true;
    wetS += (std::max(base, tw) - wetS) * std::min(1.f, dt * (frame < 60 ? 60 : 0.5f));
    rainS += (tr2 - rainS) * std::min(1.f, dt * (frame < 60 ? 60 : 0.5f));
    if (tod != lastTod) {
      from = look;
      skFrom = look.sky;
      lookT = 0;
      lastTod = tod;
    }
    float lk = 1;
    {
      const Look &b = LOOKS[tod];
      if (lookT < 1) {
        lookT = std::min(1.f, lookT + dt / 2.2f);
        float k = lk = smooth(lookT);
        auto V = [&](V3 p, V3 q) { return mix(p, q, k); };
        look = {b.sky,
                V(from.scale, b.scale),
                V(from.sun, b.sun),
                mix(from.elev, b.elev, k),
                mix(from.az, b.az, k),
                mix(from.night, b.night, k),
                mix(from.lamps, b.lamps, k),
                mix(from.fog, b.fog, k),
                mix(from.expo, b.expo, k),
                V(from.oc, b.oc)};
        envDirty = staticDirty = true;
      }
    }
    // camera
    int mode = autoCam ? shotKind : camMode;
    {
      auto f = vis.find(focusId);
      if ((mode == TV || mode == HELI) && f != vis.end()) {
        auto &c = f->second.c;
        if (c.st.find("pit") != std::string::npos || c.st == "box") mode = NOSE;
      }
    }
    Shot s;
    bool fresh = focusId != lastFocus || mode != lastMode;
    if (fresh) {
      cut = true;
      tvIdx = -1;
    }
    lastFocus = focusId;
    lastMode = mode;
    auto fv = vis.find(focusId);
    if (fv != vis.end())
      s = makeShot(mode, fv->second, now, dt, fresh || cut);
    else if (curT) {
      float a = time * 0.03f;
      s.eye = world.centre + V3(cosf(a) * world.radius * 0.8f, 95, sinf(a) * world.radius * 0.8f);
      s.at = world.centre;
      s.fov = 48;
    } else {
      s.eye = V3(0, 2, 0);
      s.at = V3(cosf(time * 0.02f) * 10, 3.4f, sinf(time * 0.02f) * 10);
      s.fov = 55;
    }
    if (freeCam[5] > 0) {
      s.eye = V3(freeCam[0], freeCam[1], freeCam[2]);
      float a = freeCam[3] / 57.3f, b = freeCam[4] / 57.3f;
      s.at = s.eye + V3(cosf(a) * cosf(b), sinf(b), sinf(a) * cosf(b)) * 40;
      s.fov = freeCam[5];
      s.up = V3(0, 1, 0);
    }
    V3 fwd = norm(s.at - s.eye);
    float tanY = tanf(s.fov * 0.5f / 57.2958f), asp = (float)W / H;
    if (asp > 1.9f) tanY *= 1.9f / asp * 1.12f;
    if (phK >= 0 &&
        (mode == TV || mode == HELI)) { // nobody follows a car perfectly: the long lens drifts a pixel or two
                                        // while the shutter is open, in a slightly bent path
      auto rnd = [](double x) {
        double s = sin(x * 91.7 + 3.1) * 43758.5453;
        return (float)(s - floor(s));
      };
      const float a = 6.2831853f * rnd(phT), n = 0.4f + 1.1f * rnd(phT + 7.7),
                  b = 6.2831853f * rnd(phT + 3.3), u = (phK + 0.5f) / phN - 0.5f, k = 2 * tanY / 1080 * n,
                  p = 0.10f * sinf(u * 5 + b);
      V3 rt = norm(cross(fwd, s.up)), up = cross(rt, fwd);
      fwd = norm(fwd + rt * (k * (cosf(a) * u - sinf(a) * p)) + up * (k * (sinf(a) * u + cosf(a) * p)));
    }
    auto hal = [](int i, int b) {
      float f = 1, r = 0;
      while (i) {
        f /= b;
        r += f * (i % b);
        i /= b;
      }
      return r;
    };
    static V3 wEye, wFwd, wUpv;
    static float wTan = 1;
    const V3 eye0 = s.eye, fwd0 = fwd;
    float lensK = 0, lensZ = 1;
    auto fr1 = [](double x) { return (float)(x - floor(x)); };
    if (phK >= 0) {
      cut = false;
      float zf = std::max(0.5f, len((fv != vis.end() ? fv->second.pos : s.at) + V3(0, 0.5f, 0) - s.eye)),
            ap = lensOf(mode, look.night), RR = 12 / tanY / ap * 0.0005f,
            rr = RR * sqrtf(fr1(0.5 + phK * 0.7548776662)), th = 6.2831853f * fr1(0.5 + phK * 0.5698402910);
      lensK = RR / (2 * tanY) / sqrtf((float)phN);
      lensZ = 1 / zf;
      auto lens = [&](V3 &e, V3 &f, V3 u) {
        V3 rt = norm(cross(f, u)), up = cross(rt, f), fp = e + f * zf;
        e = e + rt * (rr * cosf(th)) + up * (rr * sinf(th));
        f = norm(fp - e);
      };
      lens(s.eye, fwd, s.up);
      if (havePrev) {
        V3 e = wEye, f = wFwd;
        lens(e, f, wUpv);
        prevVP = viewProj(e, f, wUpv, wTan, asp, 0.1f, 0, 0);
      }
    } // the part before is seen through the same point, so that the way in between is movement only   // a
      // point on the opening of the lens, looking at the same point in focus
    int jn = (phK >= 0 ? phK : frame % 24) + 1;
    float jx = (hal(jn, 2) - 0.5f) * 2 / rtC.w, jy = (hal(jn, 3) - 0.5f) * 2 / rtC.h;
    if (phK >= 0) {
      float gr = 0.52f * sqrtf(-2 * logf(1 - 0.985f * hal(jn, 2))), ga = 6.2831853f * hal(jn, 3);
      jx = gr * cosf(ga) * 2 / rtC.w;
      jy = gr * sinf(ga) * 2 / rtC.h;
    } /* a lens draws a point as a soft spot a little wider than one pixel, not as a square */
    Frame F = {};
    F.VP = viewProj(s.eye, fwd, s.up, tanY, asp, 0.1f, jx, jy);
    F.VPn = viewProj(s.eye, fwd, s.up, tanY, asp, 0.1f, 0, 0);
    bool reset = cut || !havePrev;
    F.prevVP = reset ? F.VPn : prevVP;
    M4 nextPrev = F.VPn;
    wEye = eye0;
    wFwd = fwd0;
    wUpv = s.up;
    wTan = tanY;
    F.invVP = inverse(F.VPn);
    F.jit[0] = jx;
    F.jit[1] = jy;
    float el = look.elev / 57.3f;
    static float rot = 0;
    {
      static const void *rt0 = nullptr;
      if (curT && curT.get() != rt0) {
        rt0 = curT.get();
        float a = 0, b = 0;
        for (int i = 0; i < 12; i++) {
          a += cosf(curT->head[i]);
          b -= sinf(curT->head[i]);
        }
        rot = atan2f(b, a) + 1.15f - LOOKS[tod].az;
        envDirty = staticDirty = true;
      }
    }
    F.skyRot = rot;
    float saz = look.az + rot;
    F.sunDir = V3(cosf(el) * cosf(saz), sinf(el), cosf(el) * sinf(saz));
    const V3 sd0 = F.sunDir;
    if (phK >= 0) {
      float rr = 0.0047f * sqrtf(fr1(0.5 + phK * 0.4142135624)),
            th = 6.2831853f * fr1(0.5 + phK * 0.7320508076);
      V3 a = norm(cross(sd0, V3(0, 1, 0))), b = cross(a, sd0);
      F.sunDir = norm(sd0 + a * (rr * cosf(th)) + b * (rr * sinf(th)));
    }
    F.cam = s.eye;
    puffEye = s.eye;
    F.time = time;
    F.wet = wetS;
    F.sunCol = look.sun * (1 - cloudS);
    F.night = look.night;
    F.res[0] = (float)rtC.w;
    F.res[1] = (float)rtC.h;
    F.outRes[0] = (float)W;
    F.outRes[1] = (float)H;
    F.exposure = look.expo * expoK;
    F.fog = look.fog + 0.0007f * rainS + 0.0002f * cloudS;
    F.rain = rainS;
    F.gridO[0] = world.gx;
    F.gridO[1] = world.gz;
    F.gridC = world.gc;
    F.gridW = curT ? world.gw : 0;
    F.gridH = curT ? world.gh : 0;
    F.lampOn = std::max(look.lamps, std::max(rainS, cloudS * 0.6f) * 0.08f);
    F.dt = dt;
    {
      const SkyM &A = skyM[skFrom], &B = skyM[look.sky], &O = skyM[3];
      V3 sa = lk < 1 ? from.scale : look.scale, sb = lk < 1 ? LOOKS[tod].scale : look.scale;
      auto mulv = [](V3 a, V3 b) { return V3(a.x * b.x, a.y * b.y, a.z * b.z); };
      auto bl = [&](V3 a, V3 b, V3 o) {
        return mix(mix(mulv(a, sa), mulv(b, sb), lk), mulv(o, look.oc), cloudS);
      };
      for (int i = 0; i < 9; i++) {
        V3 q = bl(A.sh[i], B.sh[i], O.sh[i]);
        F.sh[i][0] = q.x;
        F.sh[i][1] = q.y;
        F.sh[i][2] = q.z;
        F.sh[i][3] = 0;
      }
      F.skyTop = bl(A.top, B.top, O.top);
      F.skyHor = bl(A.hor, B.hor, O.hor);
      V3 E = bl(A.E, B.E, O.E);
      V3 clear = mix(mulv(A.E, sa), mulv(B.E, sb), lk) + look.sun * sinf(el);
      E = E + F.sunCol * sinf(el);
      F.gndL = mulv(E, V3(0.165f, 0.16f, 0.152f)) * (1 / 3.14159f);
      V3 g(0.3f, 0.59f, 0.11f);
      F.exposure =
          look.expo * expoK * powf(clampf(dot(clear, g) / std::max(dot(E, g), 1e-4f), 0.5f, 4), 0.42f);
      F.cloud = cloudS;
      F.envK = 1;
      F.skA = sa;
      F.skB = sb;
      F.skK = skFrom == look.sky ? 0 : lk;
      F.skO = look.oc;
      F.skySun = F.skyHor;
      if (skFrom == look.sky) F.skA = look.scale;
    }
    F.p1 = curT ? (float)curT->length : 1e9f;
    F.p3 = (float)(phK >= 0 ? phK : frame % 64);
    V3 fo = fv != vis.end() ? fv->second.pos : s.at;
    F.focus = fo;
    V3 lt = -F.sunDir;
    F.SM = ortho(world.centre, -sd0, world.radius + 60, -(world.radius + 220), world.radius + 220);
    float cd = len(s.eye - fo), kr = 16;
    while (kr < cd * 1.25f && kr < 78) kr *= 1.3f;
    {
      V3 r = norm(cross(lt, V3(0, 1, 0))), u = cross(r, lt);
      float tx = 2 * kr / 3072, a = dot(fo, r), b = dot(fo, u);
      V3 sn = fo + r * (roundf(a / tx) * tx - a) + u * (roundf(b / tx) * tx - b);
      F.SK = ortho(sn, lt, kr, -90, 90);
    }
    float kc = clampf(cd * tanY * asp * 1.25f, 6, 30);
    {
      V3 r = norm(cross(lt, V3(0, 1, 0))), u = cross(r, lt);
      float tx = 2 * kc / 3072, a = dot(fo, r), b = dot(fo, u);
      F.SC = ortho(fo + r * (roundf(a / tx) * tx - a) + u * (roundf(b / tx) * tx - b), lt, kc, -40, 40);
    }
    F.ST = ortho(fo + V3(0, 7, 0), {0, -1, 0}, 42, 0, 8.2f);
    {
      AudioIn au;
      au.master = sound && GetForegroundWindow() == wnd ? 0.55f * fade : 0;
      au.rain = rainS;
      V3 rt = norm(cross(fwd, V3(0, 1, 0)));
      static V3 le;
      V3 ev_ = reset || dt <= 0 ? V3() : (s.eye - le) * (1 / dt);
      le = s.eye;
      std::vector<std::pair<float, Vis *>> o;
      for (auto &q : vis)
        if (fabsf(q.second.v) > 1.5f || q.first == focusId)
          o.push_back({len(q.second.pos - s.eye) * (q.first == focusId ? 0.2f : 1), &q.second});
      std::sort(o.begin(), o.end(), [](auto &a, auto &b) { return a.first < b.first; });
      for (size_t i = 0; i < o.size() && i < 5; i++) {
        Vis &q = *o[i].second;
        AudioCar &c = au.cars[au.n++];
        V3 d = q.pos - s.eye;
        c.id = q.c.id;
        c.dist = len(d);
        V3 dn = c.dist > 0.1f ? d * (1 / c.dist) : V3();
        c.pan = clampf(dot(dn, rt), -1, 1) * 0.8f * sat(c.dist / 6);
        V3 cv = V3(cosf(q.h), 0, -sinf(q.h)) * q.v;
        c.closing = clampf(dot(ev_ - cv, dn), -110, 110);
        c.v = fabsf(q.v);
        c.thr = q.c.thr;
        c.brk = q.c.brk;
        c.slide = q.c.slide;
      }
      au.inside = mode == ONBOARD ? 1.f : mode == CHASE || mode == NOSE ? 0.45f : 0;
      float ne = 1e9f;
      for (auto &t : world.tv) ne = std::min(ne, len(t.p - s.eye));
      au.crowd = race.phase == "race" || race.phase == "grid" ? 0.8f : 0.35f;
      audioSet(au);
    }
    // instances
    if (phK < 0) livery.update(vis, FEEDS[feed]);
    static std::vector<PartI> P;
    P.clear();
    std::vector<CarI> C;
    struct Dr {
      int lod, part;
      UINT base, n;
    };
    static std::vector<Dr> dMain, dSec, dKey, dNear;
    for (auto *x : {&dMain, &dSec, &dKey, &dNear}) x->clear();
    V3 lr = norm(cross(lt, V3(0, 1, 0))), lu = cross(lr, lt);
    {
      struct T {
        Vis *v;
        int l, l2, l3;
        bool in;
        A34 o[10];
      };
      std::vector<T> ts;
      for (auto &q : vis) {
        T t;
        t.v = &q.second;
        pose(q.second, t.o);
        dmgPose(q.second, t.o);
        float d = len(q.second.pos - s.eye), k = d * tanY;
        V3 to = q.second.pos - s.eye;
        float ah = dot(to, fwd);
        t.l = ah < -6 ? 3 : k < (phK >= 0 ? 9 : 4.2f) ? 0 : k < 34 ? 1 : 2;
        t.l2 = k < 14 ? 1 : 2;
        t.l3 = k < 5 ? 0 : 1;
        {
          V3 df = q.second.pos - fo;
          t.in = fabsf(dot(df, lr)) < kc - 3.2f && fabsf(dot(df, lu)) < kc - 3.2f;
        }
        ts.push_back(t);
        if (!q.second.has || reset) memcpy(q.second.prev, t.o, sizeof t.o);
        CarI c = {};
        colours(q.second.c, c, q.second.v, t.o[0]);
        c.fwd[3] = livery.of(q.second.c);
        if (phK >= 0) c.info[3] = 0; /* the wheels really turn */
        c.misc[0] = q.second.heat;
        c.sec[3] +=
            0.4f * (race.laps > 1 ? sat((float)race.lap / race.laps) : 0.5f); /* dirt grows with the race */
        c.up[3] = t.l ? 0.f : 2 * q.second.steer;
        if (forceWet >= 0) tyresFor(c, forceWet);
        bool wetL = wetNow > 0.25f;
        c.misc[1] = (q.second.c.brk > 0.15f ? 1.f : 0.f) +
                    (wetL ? 0.6f : 0.12f) * (fmodf(time * 4 + hashf(q.first), 1) < 0.5f);
        c.misc[2] =
            q.second.c.ghost && q.second.c.st.find("pit") == std::string::npos && q.second.c.st != "box" ? 1.f
                                                                                                         : 0;
        c.misc[3] = q.second.c.dmg;
        C.push_back(c);
      }
      if (C.size() > 64) C.resize(64);
      for (int set = 0; set < 4; set++)
        for (int l = 0; l < 3; l++)
          for (int p = 0; p < 10; p++) {
            if (!sub[l][p].n) continue;
            UINT b = (UINT)P.size();
            for (size_t i = 0; i < ts.size() && i < 64; i++)
              if ((set == 0   ? ts[i].l
                   : set == 3 ? ts[i].l3
                              : ts[i].l2) == l &&
                  (set < 2 || ts[i].in == (set == 3)) && !dmgHides(*ts[i].v, p)) {
                PartI pi;
                pi.m = ts[i].o[p];
                pi.p = ts[i].v->prev[p];
                if (p > 5 && fabsf(ts[i].v->v) > 11)
                  pi.p = amul(
                      pi.p, ::rot({0, 0, 1}, ts[i].v->spin0[p - 6] -
                                                 ts[i].v->spin[p - 6])); /* and the smoothing over time
                                                                            follows the hub, not the spokes */
                pi.id[0] = (uint32_t)i;
                pi.id[1] = (uint32_t)p;
                P.push_back(pi);
              }
            if (P.size() > b)
              (set == 0   ? dMain
               : set == 1 ? dSec
               : set == 2 ? dKey
                          : dNear)
                  .push_back({l, p, b, (UINT)P.size() - b});
          }
      if (dmgOk)
        for (int set = 0; set < 4; set++)
          for (int l = 0; l < 3; l++)
            for (int k = 0; k < DP_N; k++) {
              const DmgSub &z = dsub[l][k];
              if (!z.n) continue;
              UINT b = (UINT)P.size();
              for (size_t i = 0; i < ts.size() && i < 64; i++)
                if (dmgLod(set == 0   ? ts[i].l
                           : set == 3 ? ts[i].l3
                                      : ts[i].l2,
                           set, k, len(ts[i].v->pos - s.eye) * tanY, phK >= 0) == l &&
                    (set < 2 || ts[i].in == (set == 3)) && dmgUses(*ts[i].v, k)) {
                  PartI pi;
                  pi.m = dmgAt(*ts[i].v, ts[i].o, k);
                  pi.p = dmgAt(*ts[i].v, ts[i].v->prev, k);
                  pi.id[0] = (uint32_t)i;
                  pi.id[1] = (uint32_t)z.att;
                  P.push_back(pi);
                }
              if (P.size() > b)
                (set == 0   ? dMain
                 : set == 1 ? dSec
                 : set == 2 ? dKey
                            : dNear)
                    .push_back({l, 100 + k, b, (UINT)P.size() - b});
            } /* broken cars: every section on its own */
      dPart.set(P.data(), P.size());
      dCar.set(C.data(), C.size());
      for (size_t i = 0; i < ts.size(); i++) {
        memcpy(ts[i].v->prev, ts[i].o, sizeof ts[i].o);
        memcpy(ts[i].v->spin0, ts[i].v->spin, sizeof ts[i].v->spin);
      }
    }
    UINT nh = 0, nl = 0, nk = 0, nAll = 0;
    {
      static std::vector<TreeG> a;
      a.clear();
      const auto &T = world.trees;
      if (staticDirty) {
        for (auto &t : T)
          if (t.pad < 11) a.push_back(t);
        if (a.size() > 65536) a.resize(65536);
        nAll = (UINT)a.size();
        dTreeA.set(a.data(), a.size());
        a.clear();
      }
      {
        static std::vector<std::pair<float, uint32_t>> o;
        o.clear();
        auto seen = [&](V3 c, float r) {
          V3 d = c - s.eye;
          float ah = dot(d, fwd), l2 = dot(d, d);
          if (ah < -r) return false;
          return sqrtf(std::max(0.f, l2 - ah * ah)) - r <=
                 std::max(ah, 0.f) * tanY * sqrtf(asp * asp + 1) * 1.04f + 1;
        };
        for (uint32_t k = 0; k < treeC.size(); k++)
          if (seen(treeC[k].c, treeC[k].r)) o.push_back({len(treeC[k].c - s.eye) - treeC[k].r, k});
        std::sort(o.begin(), o.end()); /* near ones first: what they hide costs nothing */
        size_t near_ = 0;
        for (auto &e : o) {
          auto &c = treeC[e.second];
          for (uint32_t i = c.a; i < c.a + c.n; i++)
            if (seen(V3(T[i].x, T[i].y + T[i].s * 0.45f, T[i].z), T[i].s * 0.7f)) a.push_back(T[i]);
          if (e.first < 130 || a.size() < 7000) near_ = a.size();
        }
        std::sort(a.begin(), a.begin() + near_, [&](const TreeG &p, const TreeG &q) {
          float dx = p.x - s.eye.x, dz = p.z - s.eye.z, ex = q.x - s.eye.x, ez = q.z - s.eye.z;
          return dx * dx + dz * dz < ex * ex + ez * ez;
        });
        {
          float pm = 2 * tanY / H;
          for (size_t i = 0; i < a.size(); i++)
            if ((dot(V3(a[i].x, a[i].y + a[i].s * 0.45f, a[i].z) - s.eye, fwd) - a[i].s * 0.8f) * pm < 0.045f)
              nh = (UINT)i + 1;
        }
        nl = (UINT)a.size() - nh; /* the first nh are near enough to show single leaves */
        V3 l = -F.sunDir, r = norm(cross(l, V3(0, 1, 0))), u = cross(r, l);
        const float reach = clampf(kr * 0.5f + 24 / std::max(F.sunDir.y, 0.05f), 92, 320);
        auto casts = [&](V3 p, float q) {
          V3 d = p - fo;
          return fabsf(dot(d, r)) < kr + q && fabsf(dot(d, u)) < kr + q && dot(d, F.sunDir) > -kr &&
                 dot(d, F.sunDir) < reach;
        }; /* a low sun: tall trees far away still reach the car */
        for (auto &c : treeC)
          if (casts(c.c, c.r))
            for (uint32_t i = c.a; i < c.a + c.n; i++)
              if (casts(V3(T[i].x, T[i].y + T[i].s * 0.45f, T[i].z), T[i].s * 0.6f)) {
                a.push_back(T[i]);
                nk++;
              }
        std::sort(a.end() - nk, a.end(), [&](const TreeG &p, const TreeG &q) {
          return dot(V3(p.x - q.x, p.y - q.y, p.z - q.z), F.sunDir) > 0;
        }); /* nearest to the sun first: what lies in their shade costs nothing */
      }
      if (a.size() > 131072) {
        a.resize(131072);
        nk = 0;
        nl = std::min(nl, 131072u);
      }
      dTree.set(a.data(), a.size());
    }
    dPtl.set(ptl.data(), ptl.size());
    // draw
    Q &q = qs[frame & 3];
    if (q.used) {
      D3D11_QUERY_DATA_TIMESTAMP_DISJOINT dj;
      UINT64 t[8];
      bool ok = ctx->GetData(q.dj, &dj, sizeof dj, 0) == S_OK;
      for (int i = 0; i < 8 && ok; i++) ok = ctx->GetData(q.t[i], &t[i], 8, 0) == S_OK;
      if (ok && !dj.Disjoint) {
        float g = (float)((t[7] - t[0]) * 1000.0 / dj.Frequency);
        gpuMs = mix(gpuMs, g, 0.1f);
        for (int i = 0; i < 7; i++)
          passMs[i] = mix(passMs[i], (float)((t[i + 1] - t[i]) * 1000.0 / dj.Frequency), 0.1f);
        if (now - start > 3) {
          gpuSum += g;
          gpuN++;
        }
      }
    }
    ctx->Begin(q.dj);
    auto stamp = [&](int i) { ctx->End(q.t[i]); };
    stamp(0);
    ctx->ClearState();
    ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
    ctx->PSSetSamplers(0, 4, sm);
    ctx->VSSetSamplers(0, 4, sm);
    ID3D11Buffer *cbs[3] = {cbF.b, cbD.b, cbC.b};
    ctx->VSSetConstantBuffers(0, 3, cbs);
    ctx->PSSetConstantBuffers(0, 3, cbs);
    ctx->PSSetShaderResources(10, 1, &nzS);
    ctx->VSSetShaderResources(10, 1, &nzS);
    {
      ID3D11ShaderResourceView *sk[3] = {skyT[skFrom], skyT[look.sky], skyT[3]};
      ctx->PSSetShaderResources(22, 3, sk);
    }
    cbF.set(&F, sizeof F);
    DrawCB D = {};
    auto drawCars = [&](std::vector<Dr> &ds) {
      geo(cvb, cib);
      ctx->IASetInputLayout(carLook.il);
      ID3D11ShaderResourceView *v[2] = {dPart.sr, dCar.sr};
      ctx->VSSetShaderResources(0, 2, v);
      ctx->PSSetShaderResources(1, 1, &dCar.sr);
      carLook.bind();
      livery.bind();
      for (auto &d : ds) {
        if (d.part >= 100) continue;
        D.base = d.base;
        cbD.set(&D, sizeof D);
        Sub &s = sub[d.lod][d.part];
        ctx->DrawIndexedInstanced(s.n, d.n, s.ib, s.vb, 0);
      }
      dmgDraw(ds, cvb, carLook.il, vCar, pCar, [&](const Dr &d, const DmgSub &s) {
        D.base = d.base;
        cbD.set(&D, sizeof D);
        ctx->DrawIndexedInstanced(s.n, d.n, s.ib, s.vb, 0);
      });
    };

    // tiles of long grass in view, near ones first: small cells close by, wider ones further out, all of it
    // scaled with the lens
    {
      static std::vector<TuftT> T;
      static std::vector<std::pair<float, TuftT>> O;
      T.clear();
      O.clear();
      float zk = 0.364f / tanY, R = clampf(90 * zk, 60, 380);
      for (auto &e : vis) {
        V3 d = e.second.pos - s.eye;
        if (len(d) > 45 * zk || dot(d, fwd) < -4 || T.size() > 60) continue;
        A34 r = carRoot(e.second);
        for (auto &h : WH) {
          V3 p = apply(r, h);
          T.push_back({p.x - 0.375f, p.z - 0.375f, 0.075f, 45 * zk + 6});
        }
      } /* blades around the wheels, where they stand on grass */
      int tw = world.gw * 2, th = world.gh * 2;
      if (!world.wildTile.empty()) {
        int ax = std::max(0, (int)((s.eye.x - R - world.gx) / 8)),
            bx = std::min(tw - 1, (int)((s.eye.x + R - world.gx) / 8)),
            az = std::max(0, (int)((s.eye.z - R - world.gz) / 8)),
            bz = std::min(th - 1, (int)((s.eye.z + R - world.gz) / 8));
        for (int z = az; z <= bz; z++)
          for (int x = ax; x <= bx; x++) {
            if (!world.wildTile[(size_t)z * tw + x]) continue;
            V3 d = V3(world.gx + x * 8 + 4, 0.3f, world.gz + z * 8 + 4) - s.eye;
            float ah = dot(d, fwd), l = len(d);
            if (l > R + 6 || ah < -6) continue;
            float si = sqrtf(std::max(0.f, l * l - ah * ah));
            if (si - 6.5f > std::max(ah, 0.f) * tanY * asp * 1.06f + 1) continue;
            O.push_back({l, {world.gx + x * 8, world.gz + z * 8, 0.8f, R}});
          }
        std::sort(O.begin(), O.end(), [](auto &a, auto &b) { return a.first < b.first; });
        for (auto &e : O) {
          if (T.size() > 1000) break;
          if (e.first < R * 0.42f)
            for (int k = 0; k < 4; k++)
              T.push_back({e.second.x + (k & 1) * 4, e.second.z + (k >> 1) * 4, 0.4f, R});
          else
            T.push_back(e.second);
        }
      }
      nTuft = (UINT)T.size();
      dTuft.set(T.data(), T.size());
    }
    auto drawTufts = [&]() {
      if (!nTuft || !wild[0]) return;
      ctx->IASetInputLayout(0);
      ctx->VSSetShader(vTuft, 0, 0);
      ctx->PSSetShader(pTuft, 0, 0);
      ID3D11ShaderResourceView *none = nullptr, *sh = smStatic.sr;
      ctx->VSSetShaderResources(0, 1, &dTuft.sr);
      ctx->VSSetShaderResources(11, 1, &sh);
      ctx->VSSetShaderResources(34, 1, &edge[9]);
      ctx->VSSetShaderResources(47, 2, wild);
      ctx->Draw(nTuft * 600, 0);
      ctx->VSSetShaderResources(11, 1, &none);
    };
    auto drawTrees = [&](bool sh) {
      UINT n = sh ? nAll : nh + nl;
      if (!n) return;
      ctx->PSSetShaderResources(45, 2, treeT);
      ctx->PSSetShaderResources(43, 1, treeT + 2);
      ctx->IASetInputLayout(0);
      ctx->VSSetShader(sh ? vTreeS : vTree, 0, 0);
      ctx->PSSetShader(sh ? pTreeS : pTree, 0, 0);
      ctx->VSSetShaderResources(0, 1, sh ? &dTreeA.sr : &dTree.sr);
      D.base = 0;
      cbD.set(&D, sizeof D);
      if (sh) {
        ctx->DrawInstanced(6, n, 0, 0);
        return;
      }
      if (nh) ctx->DrawInstanced(6, nh, 0, 0);
      if (nl) {
        ctx->PSSetShader(pTreeF, 0, 0);
        D.base = nh;
        cbD.set(&D, sizeof D);
        ctx->DrawInstanced(6, nl, 0, 0);
        D.base = 0;
        cbD.set(&D, sizeof D);
      }
    };
    if (envDirty) {
      envDirty = false;
      ctx->OMSetDepthStencilState(dsN, 0);
      static const float A[6][9] = {{0, 0, -1, 0, 1, 0, 1, 0, 0}, {0, 0, 1, 0, 1, 0, -1, 0, 0},
                                    {1, 0, 0, 0, 0, -1, 0, 1, 0}, {1, 0, 0, 0, 0, 1, 0, -1, 0},
                                    {1, 0, 0, 0, 1, 0, 0, 0, 1},  {-1, 0, 0, 0, 1, 0, 0, 0, -1}};
      ctx->IASetInputLayout(0);
      ctx->VSSetShader(vSky, 0, 0);
      ctx->PSSetShader(pEnv, 0, 0);
      for (int m = 0; m < 7; m++) {
        if (m == 1) {
          ctx->OMSetRenderTargets(0, 0, 0);
          for (int f = 0; f < 6; f++)
            ctx->CopySubresourceRegion(cubB, D3D11CalcSubresource(0, f, 7), 0, 0, 0, cubA, f, 0);
          ctx->PSSetShaderResources(14, 1, &cubAS);
        }
        for (int f = 0; f < 6; f++) {
          float c[16] = {A[f][0], A[f][1], A[f][2], 0, A[f][3], A[f][4], A[f][5], 0,
                         A[f][6], A[f][7], A[f][8], 0, m / 6.f, 0,       0,       0};
          cbC.set(c, 64);
          D3D11_VIEWPORT v = {0, 0, (float)(128 >> m), (float)(128 >> m), 0, 1};
          ctx->RSSetViewports(1, &v);
          ctx->OMSetRenderTargets(1, &cubR[m][f], 0);
          ctx->Draw(3, 0);
        }
      }
      ctx->OMSetRenderTargets(0, 0, 0);
    }
    auto shadow = [&](Tex &t, const M4 &L) {
      ID3D11RenderTargetView *z = nullptr;
      ctx->OMSetRenderTargets(1, &z, t.ds);
      D3D11_VIEWPORT v = {0, 0, (float)t.w, (float)t.h, 0, 1};
      ctx->RSSetViewports(1, &v);
      ctx->ClearDepthStencilView(t.ds, D3D11_CLEAR_DEPTH, 1, 0);
      D.L = L;
      ctx->OMSetDepthStencilState(dsS, 0);
      ctx->RSSetState(rsS);
    };
    bool didStatic = false;
    if (staticDirty && sn) {
      shadow(smStatic, F.SM);
      ctx->PSSetShader(pShadow, 0, 0);
      ctx->PSSetShaderResources(17, 1, &leafS);
      geo(svb, sib);
      ctx->VSSetShader(vWorldS, 0, 0);
      cbD.set(&D, sizeof D);
      ctx->DrawIndexed(sn, 0, 0);
      drawTrees(true);
      drawStruct(F.SM, s.eye, 1, true);
      staticDirty = false;
      didStatic = true;
    }
    ctx->PSSetShader(0, 0, 0);
    ctx->VSSetShader(vCarS, 0, 0);
    shadow(smCar, F.SC);
    drawCars(dNear);
    shadow(smKey, F.SK);
    drawCars(dKey);
    if (sn) {
      ctx->PSSetShader(pShadow, 0, 0);
      ctx->PSSetShaderResources(17, 1, &leafS);
      geo(svb, sib);
      ctx->VSSetShader(vWorldS, 0, 0);
      cbD.set(&D, sizeof D);
      V3 r = norm(cross(lt, V3(0, 1, 0))), u = cross(r, lt);
      for (auto &c : world.solidC) {
        V3 d = c.c - fo;
        if (fabsf(dot(d, r)) < kr + c.r && fabsf(dot(d, u)) < kr + c.r) ctx->DrawIndexed(c.n, c.a, 0);
      }
      drawStruct(F.SK, fo, 1, true, true);
      if (nk) {
        ctx->PSSetShaderResources(45, 2, treeT);
        ctx->PSSetShaderResources(43, 1, treeT + 2);
        ctx->IASetInputLayout(0);
        ctx->VSSetShader(vTreeS, 0, 0);
        ctx->PSSetShader(pTreeS, 0, 0);
        ctx->VSSetShaderResources(0, 1, &dTree.sr);
        D.base = nh + nl;
        cbD.set(&D, sizeof D);
        ctx->DrawInstanced(6, nk, 0, 0);
        D.base = 0;
      }
      ctx->PSSetShader(0, 0, 0);
      ctx->VSSetShader(vCarS, 0, 0);
    }
    shadow(smTop, F.ST);
    drawCars(dSec);
    stamp(1);
    ctx->OMSetRenderTargets(0, 0, 0);
    ID3D11ShaderResourceView *late[8] = {nzS,   smStatic.sr, smKey.sr, smTop.sr,
                                         cubBS, nullptr,     smCar.sr, leafS};
    ctx->PSSetShaderResources(10, 8, late);
    ctx->PSSetShaderResources(60, 2, lawnS);
    ctx->PSSetShaderResources(25, 10, edge);
    ctx->PSSetShaderResources(47, 3, wild);
    ctx->PSSetShaderResources(51, 1, wild + 3);
    ID3D11ShaderResourceView *lg[2] = {dLamp.sr, dCell.sr};
    ctx->PSSetShaderResources(20, 2, lg);
    ctx->PSSetShaderResources(41, 2, crowdT);
    ctx->OMSetDepthStencilState(dsW, 0);
    // the parts of a mesh that this view can see, near ones first
    auto runs = [&](const std::vector<Chunk> &cs, const Frame &q, float lim) {
      V3 pn[4];
      float pd[4];
      for (int k = 0; k < 4; k++) {
        float s = k & 1 ? -1.f : 1.f;
        int c = k >> 1;
        const M4 &V = q.VP;
        V3 a(V.m[0][3] + s * V.m[0][c], V.m[1][3] + s * V.m[1][c], V.m[2][3] + s * V.m[2][c]);
        float l = 1 / len(a);
        pn[k] = a * l;
        pd[k] = (V.m[3][3] + s * V.m[3][c]) * l;
      }
      static std::vector<std::pair<float, const Chunk *>> o;
      o.clear();
      for (auto &c : cs) {
        float d = std::max(0.f, len(c.c - q.cam) - c.r);
        if (d > std::min(lim, c.far_)) continue;
        bool in = true;
        for (int k = 0; k < 4 && in; k++) in = dot(pn[k], c.c) + pd[k] > -c.r;
        if (in) o.push_back({d, &c});
      }
      std::sort(o.begin(), o.end());
      for (auto &e : o) ctx->DrawIndexed(e.second->n, e.second->a, 0);
      runN += (UINT)o.size();
    };
    runN = 0;
    auto scene = [&](std::vector<Dr> &cars, bool refl, const Frame *fr = nullptr) {
      ctx->RSSetState(rsC);
      ctx->VSSetShader(vCar, 0, 0);
      ctx->PSSetShader(pCar, 0, 0);
      ctx->PSSetShaderResources(14, 1, &cubDS);
      if (!refl) { /* carDepthFirst: hidden parts are never shaded */
        ctx->PSSetShader(0, 0, 0);
        ctx->VSSetShader(vCarD, 0, 0);
        drawCars(cars);
        ctx->VSSetShader(vCar, 0, 0);
        ctx->PSSetShader(pCar, 0, 0);
      }
      drawCars(cars);
      ctx->PSSetShaderResources(14, 1, &cubBS);
      if (sn) {
        ctx->PSSetShaderResources(60, 2, lawnS);
        ctx->PSSetShaderResources(25, 10, edge);
        ctx->PSSetShaderResources(47, 3, wild);
        ctx->PSSetShaderResources(51, 1, wild + 3);
        ctx->PSSetShader(pWorld, 0, 0);
        ctx->VSSetShader(vWorld, 0, 0);
        geo(svb, sib);
        runs(world.solidC, fr ? *fr : F, !fr ? 1e9f : refl ? 700.f : 260.f);
        if (!refl && !fr) {
          drawTufts();
          ctx->VSSetShader(vWorld, 0, 0);
        }
        if (!refl) {
          ctx->PSSetShader(pGround, 0, 0);
          geo(gvb, gib);
          runs(world.groundC, fr ? *fr : F, 1e9f);
        }
        drawTrees(false);
        {
          const Frame &q = fr ? *fr : F;
          drawStruct(q.VP, q.cam, fr ? 0.6f : std::max(1.f, 0.55f / tanY), false, false, fr != nullptr);
        }
      }
      ctx->IASetInputLayout(0);
      ctx->VSSetShader(vSky, 0, 0);
      ctx->PSSetShader(pSky, 0, 0);
      ctx->Draw(3, 0);
    };
    // what the car in shot sees around it, one side of the box per frame
    if (sn && !didStatic) {
      static bool all = true;
      if (reset) all = true;
      static const V3 FD[6] = {{1, 0, 0}, {-1, 0, 0}, {0, 1, 0}, {0, -1, 0}, {0, 0, 1}, {0, 0, -1}},
                      UD[6] = {{0, 1, 0}, {0, 1, 0}, {0, 0, -1}, {0, 0, 1}, {0, 1, 0}, {0, 1, 0}};
      ID3D11RenderTargetView *z0 = nullptr;
      std::vector<Dr> none;
      for (int f = 0; f < 6; f++) {
        if (!all && f != frame % 6) continue;
        Frame R = F;
        V3 e = fo + V3(0, 0.75f, 0);
        M4 vp = viewProj(e, FD[f], UD[f], 1, 1, 0.1f, 0, 0), mir;
        mir.m[0][0] = -1;
        mir.m[1][1] = 1;
        mir.m[2][2] = 1;
        mir.m[3][3] = 1;
        R.VP = mul(vp, mir);
        R.VPn = R.prevVP = R.VP;
        R.invVP = inverse(R.VP);
        R.cam = e;
        R.p0 = 1;
        R.res[0] = R.res[1] = (float)CD;
        cbF.set(&R, sizeof R);
        D3D11_VIEWPORT v = {0, 0, (float)CD, (float)CD, 0, 1};
        ctx->RSSetViewports(1, &v);
        ctx->OMSetRenderTargets(1, &cubDR[f], cubDz.ds);
        ctx->ClearDepthStencilView(cubDz.ds, D3D11_CLEAR_DEPTH, 0, 0);
        scene(none, false, &R);
        ctx->OMSetRenderTargets(1, &z0, 0);
      }
      all = false;
      ctx->GenerateMips(cubDS);
    }
    // mirror image of the world for wet tarmac
    if (wetS > 0.02f) {
      Frame R = F;
      M4 mir;
      mir.m[0][0] = 1;
      mir.m[1][1] = -1;
      mir.m[2][2] = 1;
      mir.m[3][3] = 1;
      R.VP = mul(mir, F.VPn);
      R.VPn = R.VP;
      R.prevVP = R.VP;
      R.invVP = inverse(R.VP);
      R.cam.y = -F.cam.y;
      R.refl = 1;
      R.res[0] = (float)rtRef.w;
      R.res[1] = (float)rtRef.h;
      cbF.set(&R, sizeof R);
      target(rtRef, rtRefD.ds);
      ctx->ClearDepthStencilView(rtRefD.ds, D3D11_CLEAR_DEPTH, 0, 0);
      scene(dSec, true, &R);
      ctx->OMSetRenderTargets(0, 0, 0);
      ctx->GenerateMips(rtRef.sr);
    }
    stamp(2);
    cbF.set(&F, sizeof F);
    ctx->PSSetShaderResources(15, 1, &rtRef.sr);
    {
      D3D11_VIEWPORT v = {0, 0, (float)rtC.w, (float)rtC.h, 0, 1};
      ctx->RSSetViewports(1, &v);
      ID3D11RenderTargetView *t[2] = {rtC.rt, rtV.rt};
      ctx->OMSetRenderTargets(2, t, rtD.ds);
      ctx->ClearDepthStencilView(rtD.ds, D3D11_CLEAR_DEPTH, 0, 0);
      scene(dMain, false);
      if (sn) {
        ctx->OMSetRenderTargets(1, &rtC.rt, rtD.dsr);
        ctx->OMSetDepthStencilState(dsR, 0);
        ctx->OMSetBlendState(bsP, 0, ~0u);
        ctx->VSSetShader(vThin, 0, 0);
        ctx->PSSetShader(pThin, 0, 0);
        geo(hvb, hib);
        runs(world.thinC, F, 900);
        ctx->OMSetBlendState(0, 0, ~0u);
        ctx->OMSetRenderTargets(0, 0, 0);
      }
      {
        struct Pool {
          V3 p;
          float c, s, k, a, b;
        };
        std::vector<Pool> pl;
        for (auto &v : vis)
          if (pl.size() < 64 && len(v.second.pos - F.cam) < 420)
            pl.push_back({v.second.pos, cosf(v.second.h), sinf(v.second.h), 0, 0, 0});
        if (!pl.empty()) {
          dPool.set(pl.data(), pl.size());
          unbind();
          {
            ID3D11RenderTargetView *t2[2] = {rtC.rt, rtV.rt};
            ctx->OMSetRenderTargets(2, t2, 0);
          }
          ctx->OMSetDepthStencilState(dsN, 0);
          ctx->OMSetBlendState(bsM, 0, ~0u);
          ctx->RSSetState(rsN);
          ctx->IASetInputLayout(0);
          ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
          ctx->VSSetShaderResources(0, 1, &dPool.sr);
          ctx->PSSetShaderResources(0, 1, &dPool.sr);
          ctx->PSSetShaderResources(1, 1, &rtD.sr);
          ctx->VSSetShader(vPool, 0, 0);
          ctx->PSSetShader(pPool, 0, 0);
          ctx->DrawInstanced(4, (UINT)pl.size(), 0, 0);
          ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
          ctx->OMSetBlendState(0, 0, ~0u);
          ctx->OMSetRenderTargets(0, 0, 0);
          ID3D11ShaderResourceView *z2[2] = {};
          ctx->VSSetShaderResources(0, 1, z2);
          ctx->PSSetShaderResources(0, 2, z2);
        }
      }
      // rims turn while the shutter is open: smear each one around its own axle
      {
        struct Wh {
          A34 m;
          float ang, a, b, c;
        };
        std::vector<Wh> wl;
        float te = mode == TV ? SHUT[shotSeed & 3] : mode == HELI ? 1 / 400.f : 1 / 250.f;
        for (auto &v : vis) {
          float d = len(v.second.pos - F.cam) * tanY;
          if (phK >= 0 || d > 16 || fabsf(v.second.v) < 1.5f) continue;
          for (int i = 0; i < 4 && wl.size() < 96; i++)
            wl.push_back({v.second.prev[6 + i],
                          std::min(1.3f, fabsf(v.second.v) / 0.36f * te *
                                             (i < 2 && v.second.c.slide && v.second.c.brk > 0.6f ? 0.1f : 1)),
                          0, 0, 0});
        }
        if (!wl.empty()) {
          dWh.set(wl.data(), wl.size());
          unbind();
          ctx->CopyResource(rtWh.t, rtC.t);
          ctx->OMSetRenderTargets(1, &rtC.rt, 0);
          ctx->OMSetDepthStencilState(dsN, 0);
          ctx->OMSetBlendState(bsP, 0, ~0u);
          ctx->RSSetState(rsN);
          ctx->IASetInputLayout(0);
          ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
          ID3D11ShaderResourceView *w3[3] = {dWh.sr, rtD.sr, rtWh.sr};
          ctx->VSSetShaderResources(0, 1, w3);
          ctx->PSSetShaderResources(0, 3, w3);
          ctx->VSSetShader(vWh, 0, 0);
          ctx->PSSetShader(pWh, 0, 0);
          ctx->DrawInstanced(4, (UINT)wl.size(), 0, 0);
          ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
          ctx->OMSetBlendState(0, 0, ~0u);
          ctx->OMSetRenderTargets(0, 0, 0);
          ID3D11ShaderResourceView *z3[3] = {};
          ctx->VSSetShaderResources(0, 1, z3);
          ctx->PSSetShaderResources(0, 3, z3);
        }
      }
    }
    stamp(3);
    ID3D11Buffer *pcb = cbP.b;
    ctx->PSSetConstantBuffers(1, 1, &pcb);
    PostCB pc = {};
    pc.k0[0] = 1 / tanY * 0.5f;
    cbP.set(&pc, sizeof pc);
    ctx->OMSetDepthStencilState(dsN, 0);
    unbind();
    target(rtAo);
    ctx->PSSetShaderResources(2, 1, &rtD.sr);
    fs(pAo);
    target(rtVol);
    ctx->PSSetShaderResources(2, 1, &rtD.sr);
    fs(pVol);
    unbind();
    target(rtVol2);
    ID3D11ShaderResourceView *vb[3] = {rtVol.sr, nullptr, rtD.sr};
    ctx->PSSetShaderResources(0, 3, vb);
    fs(pVbl);
    stamp(4);
    float shut = reset ? 0.f : clampf(shutterOf(mode) / std::max(dt, 0.002f), 0.03f, 5.f);
    float zf = std::max(0.5f, len(fo + V3(0, 0.5f, 0) - s.eye)), fmm = 12 / tanY,
          ap = lensOf(mode, look.night), inf = fmm * fmm / (ap * (zf * 1000 - fmm)) / 24 * H * 0.5f;
    PostCB q2 = {};
    q2.k0[0] = inf;
    q2.k0[1] = zf;
    q2.k0[2] = std::min(inf * 1.5f, 15.f);
    q2.k1[2] = shut;
    q2.k1[0] = reset ? 1.f : 0;
    memset(&pc, 0, sizeof pc);
    cbP.set(&q2, sizeof q2);
    target(rtMix);
    ID3D11ShaderResourceView *mx_[5] = {rtC.sr, rtV.sr, rtD.sr, rtAo.sr, rtVol2.sr};
    ctx->PSSetShaderResources(0, 5, mx_);
    fs(pComb);
    ctx->PSSetConstantBuffers(1, 1, &cbD.b);
    unbind();
    if (!ptl.empty() || rainS > 0.02f) {
      target(rtMix, rtD.dsr);
      ctx->OMSetDepthStencilState(dsR, 0);
      ctx->OMSetBlendState(bsP, 0, ~0u);
      ctx->PSSetShaderResources(1, 1, &rtD.sr);
      if (!ptl.empty()) {
        ID3D11RenderTargetView *t2[2] = {rtMix.rt, rtV.rt};
        ctx->OMSetRenderTargets(2, t2, rtD.dsr);
        ctx->OMSetBlendState(bsV, 0, ~0u);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLESTRIP);
        ctx->VSSetShaderResources(0, 1, &dPtl.sr);
        ctx->VSSetShader(vPtl, 0, 0);
        ctx->PSSetShader(pPtl, 0, 0);
        ctx->DrawInstanced(4, (UINT)std::min<size_t>(ptl.size(), 5000), 0, 0);
      }
      if (rainS > 0.02f) {
        ctx->OMSetRenderTargets(1, &rtMix.rt, rtD.dsr);
        ctx->OMSetBlendState(bsP, 0, ~0u);
        ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_LINELIST);
        ctx->VSSetShader(vRain, 0, 0);
        ctx->PSSetShader(pRain, 0, 0);
        ctx->Draw(18000, 0);
      }
      ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
      ctx->OMSetBlendState(0, 0, ~0u);
      ctx->OMSetDepthStencilState(dsN, 0);
      ctx->OMSetRenderTargets(0, 0, 0);
      unbind();
    }
    stamp(5);
    ctx->PSSetConstantBuffers(1, 1, &pcb);
    int hc = hi_ & 1, hp = hc ^ 1;
    hi_++;
    static Tex acc;
    static ID3D11BlendState *bsS = nullptr;
    static ID3D11Query *evq = nullptr;
    if (phK >= 0) {
      if (!bsS) {
        D3D11_BLEND_DESC b = {};
        auto &t = b.RenderTarget[0];
        t.BlendEnable = 1;
        t.SrcBlend = t.DestBlend = t.SrcBlendAlpha = t.DestBlendAlpha = D3D11_BLEND_ONE;
        t.BlendOp = t.BlendOpAlpha = D3D11_BLEND_OP_ADD;
        t.RenderTargetWriteMask = 15;
        dev->CreateBlendState(&b, &bsS);
        D3D11_QUERY_DESC d = {D3D11_QUERY_EVENT, 0};
        dev->CreateQuery(&d, &evq);
      }
      if (phK == 0) {
        acc.free();
        acc = mkRT(W, H, DXGI_FORMAT_R32G32B32A32_FLOAT);
        float z[4] = {};
        ctx->ClearRenderTargetView(acc.rt, z);
      }
      PostCB pa = {};
      {
        auto sl = [](float t) { return std::min(1.f, std::min(t, 1 - t) / 0.17f); };
        float sw = 0;
        for (int i = 0; i < phN; i++) sw += sl((i + 0.5f) / phN);
        pa.k0[0] = sl((phK + 0.5f) / phN) / sw;
      } /* a shutter opens and closes, it does not switch */
      pa.k0[2] = 1;
      pa.k1[0] = lensK;
      pa.k1[1] = lensZ;
      pa.k1[2] = 1 / asp;
      cbP.set(&pa, sizeof pa);
      target(acc);
      ctx->OMSetBlendState(bsS, 0, ~0u);
      ctx->PSSetShaderResources(0, 1, &rtMix.sr);
      ctx->PSSetShaderResources(2, 2, std::array<ID3D11ShaderResourceView *, 2>{rtD.sr, rtV.sr}.data());
      fs(pAcc);
      ctx->OMSetBlendState(0, 0, ~0u);
      unbind();
      stamp(6);
      if (phK + 1 < phN) {
        stamp(7);
        ctx->End(q.dj);
        q.used = true;
        ctx->OMSetRenderTargets(0, 0, 0);
        ctx->End(evq);
        ctx->Flush();
        while (ctx->GetData(evq, 0, 0, 0) == S_FALSE) Sleep(0);
        if (restK > 0) Sleep((DWORD)(gpuMs * restK));
        prevVP = nextPrev;
        havePrev = true;
        cut = false;
        frame++;
        phK++;
        continue;
      }
      pa.k0[0] = pa.k0[1] = 1;
      pa.k0[2] = 0;
      cbP.set(&pa, sizeof pa);
      target(hist[hc]);
      ctx->PSSetShaderResources(0, 1, &acc.sr);
      fs(pAcc);
      unbind();
      float z[4] = {};
      ctx->ClearRenderTargetView(rtNear.rt, z);
      ctx->ClearRenderTargetView(rtMb[1].rt, z);
      shut = 0;
      memset(&pc, 0, sizeof pc);
    } else {
      target(hist[hc]);
      ID3D11ShaderResourceView *ta[4] = {rtMix.sr, hist[hp].sr, rtD.sr, rtV.sr};
      ctx->PSSetShaderResources(0, 4, ta);
      fs(pTaa);
      unbind();
      stamp(6);
    }
    for (int i = 0; i < 7; i++) {
      pc.k0[0] = i == 0;
      cbP.set(&pc, sizeof pc);
      target(blm[i]);
      ctx->PSSetShaderResources(0, 1, i ? &blm[i - 1].sr : &hist[hc].sr);
      fs(pDown);
      unbind();
    }
    ctx->OMSetBlendState(bsA, 0, ~0u);
    for (int i = 5; i >= 0; i--) {
      pc.k0[1] = 0.62f;
      cbP.set(&pc, sizeof pc);
      target(blm[i]);
      ctx->PSSetShaderResources(0, 1, &blm[i + 1].sr);
      fs(pUp);
      unbind();
    }
    ctx->OMSetBlendState(0, 0, ~0u);
    if (showHud && !noHud && phK < 0 && (frame % 2 == 0 || resized)) {
      static double hT = now;
      HudIn in;
      for (auto &v : vis) {
        Car c = v.second.c;
        c.x = v.second.pos.x;
        c.y = -v.second.pos.z;
        in.cars.push_back(c);
      }
      in.race = race;
      in.track = curT;
      in.events = evs;
      in.status = status;
      in.live = live && !vis.empty();
      if (live && vis.empty()) in.status = "Nobody on track";
      in.focus = focusId;
      in.feed = feed;
      in.cam = camMode;
      in.tod = tod;
      in.autoCam = autoCam;
      in.ui = uiA;
      in.time = now;
      in.dt = (float)(now - hT);
      hT = now;
      in.simT = race.now + (now - race.nowRecv);
      in.fps = fps;
      in.gpu = gpuMs;
      in.help = help;
      if (net.replaying) in.status = "Replay";
      in.intro = introA;
      in.sound = sound;
      in.detail = scale;
      in.calm = calmMode;
      in.calmT = (float)(nowSec() - calmAt);
      if (introA > 0.004f) in.time = now - start;
      in.mx = mx;
      in.my = my;
      hud.draw(in);
      ctx->VSSetConstantBuffers(0, 3, cbs);
      ctx->PSSetConstantBuffers(0, 1, &cbF.b);
      ctx->PSSetSamplers(0, 4, sm);
      ctx->IASetPrimitiveTopology(D3D11_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
      ctx->RSSetState(rsC);
      ctx->OMSetDepthStencilState(dsN, 0);
      ctx->OMSetBlendState(0, 0, ~0u);
      ctx->PSSetShaderResources(10, 1, &nzS);
    }
    bool hu = showHud && !noHud && phK < 0;
    pc.k0[0] = hu ? (float)hud.panels.size() : 0;
    pc.k0[2] = phK >= 0 ? 1.f : 0.f;
    pc.k0[3] = (float)((mode == TV ? tvIdx * 7 : mode * 31) % 97 + (shotSeed % 5) * 0.37f);
    static float hudA = 0;
    hudA = introA > 0.004f ? (introA > 0.99f ? 1.f : introA)
                           : std::min(1.f, (hudA > 0.95f && frame % 2 ? hudA : hudA) + dt * 1.6f);
    if (introA > 0.004f && introA < 0.05f) hudA = 0;
    pc.k1[0] = hu ? hudA : 0;
    {
      static const float MT[4] = {0.20f, 0.185f, 0.14f, 0.165f};
      static float mt = 0;
      mt = mt <= 0 || reset ? MT[tod] : mt + (MT[tod] - mt) * std::min(1.f, dt * 1.5f);
      pc.k1[3] = mt * expoK;
    }
    if (phK < 0) {
      cbP.set(&q2, sizeof q2);
      ctx->PSSetConstantBuffers(1, 1, &pcb);
      target(rtDof);
      ID3D11RenderTargetView *dr[2] = {rtDof.rt, rtNear.rt};
      ctx->OMSetRenderTargets(2, dr, 0);
      ID3D11ShaderResourceView *d3[4] = {hist[hc].sr, nullptr, rtD.sr, rtV.sr};
      ctx->PSSetShaderResources(0, 4, d3);
      fs(pDof);
      unbind();
      if (look.night > 0.02f && ltsN) {
        ctx->OMSetRenderTargets(1, &rtDof.rt, 0);
        ctx->VSSetShader(vBok, 0, 0);
        ctx->PSSetShader(pBok, 0, 0);
        ctx->VSSetConstantBuffers(1, 1, &pcb);
        ctx->VSSetShaderResources(2, 1, &rtD.sr);
        ctx->VSSetShaderResources(8, 1, &dLts.sr);
        ctx->PSSetShaderResources(2, 1, &rtD.sr);
        ctx->OMSetBlendState(bsP, 0, ~0u);
        ctx->DrawInstanced(6, ltsN, 0, 0);
        ctx->OMSetBlendState(0, 0, ~0u);
        ctx->VSSetShaderResources(2, 1, nul);
        ctx->VSSetConstantBuffers(1, 1, &cbD.b);
        unbind();
      }
      for (int i = 0; i < 2; i++) {
        q2.k1[0] = i ? 1 / 3.f : 1.f;
        cbP.set(&q2, sizeof q2);
        target(rtMb[i]);
        ID3D11ShaderResourceView *d4[5] = {i ? rtMb[0].sr : rtDof.sr, hist[hc].sr, rtD.sr, rtV.sr, rtNear.sr};
        ctx->PSSetShaderResources(0, 5, d4);
        fs(pMb);
        unbind();
      }
    }
    pc.k1[2] = shut;
    pc.k1[1] = smooth(fade) * (1 - 0.55f * introA);
    for (size_t i = 0; i < hud.panels.size(); i++) {
      auto &p = hud.panels[i];
      float a[4] = {p.x, p.y, p.w, p.h}, b[4] = {p.r, p.g, p.b, p.rad};
      memcpy(pc.panel[i], a, 16);
      memcpy(pc.panelC[i], b, 16);
    }
    cbP.set(&pc, sizeof pc);
    ctx->PSSetConstantBuffers(1, 1, &pcb);
    D3D11_VIEWPORT v = {0, 0, (float)W, (float)H, 0, 1};
    ctx->RSSetViewports(1, &v);
    ctx->OMSetRenderTargets(1, &bb, 0);
    ID3D11ShaderResourceView *fi[9] = {hist[hc].sr, blm[0].sr,  nullptr,   rtV.sr,   blm[3].sr,
                                       hud.srv,     rtMb[1].sr, blm[6].sr, rtNear.sr};
    ctx->PSSetShaderResources(0, 9, fi);
    ctx->VSSetShaderResources(7, 1, &blm[6].sr);
    fs(pFinal);
    unbind();
    stamp(7);
    ctx->End(q.dj);
    q.used = true;
    prevVP = nextPrev;
    havePrev = true;
    cut = false;
    frame++;
    const double shOpen = shutterOf(mode);
    auto expose = [&](const std::wstring &f) {
      phFile = f;
      phT = now;
      phSh = (float)shOpen * 1.2f;
      phK = 0;
    };
    bool done = phK >= 0;
    if (done) {
      phK = -1;
      ID3D11Texture2D *t;
      swap->GetBuffer(0, IID_PPV_ARGS(&t));
      savePng(phFile, t);
      t->Release();
      acc.free();
      start += nowSec() - now;
      shotStart += nowSec() - now;
      prevT = nowSec();
      havePrev = false;
    }
    if (wantPic && phK < 0) {
      wantPic = false;
      PWSTR pd = nullptr;
      if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_Pictures, 0, 0, &pd))) {
        std::wstring d = std::wstring(pd) + L"\\PITWALL";
        CoTaskMemFree(pd);
        CreateDirectoryW(d.c_str(), 0);
        SYSTEMTIME st;
        GetLocalTime(&st);
        wchar_t nm[80];
        swprintf_s(nm, L"\\PITWALL %04d-%02d-%02d %02d.%02d.%02d.png", st.wYear, st.wMonth, st.wDay, st.wHour,
                   st.wMinute, st.wSecond);
        expose(d + nm);
      }
    }
    if (!shot.empty() && phK < 0 && (done || now - start > wait + shotN * every)) {
      std::wstring f = shot;
      if (shots > 1) f.insert(f.rfind(L'.'), std::to_wstring(shotN));
      if (photoShots && !done) {
        expose(f);
        continue;
      }
      if (!photoShots) {
        ID3D11Texture2D *t;
        swap->GetBuffer(0, IID_PPV_ARGS(&t));
        savePng(f, t);
        t->Release();
      }
      shotN++;
      nextStop(shotN);
      prevT = nowSec();
      if (shotN >= shots) {
        FILE *o;
        _wfopen_s(&o, (shot + L".txt").c_str(), L"w");
        std::sort(fts.begin(), fts.end());
        if (o) {
          fprintf(o,
                  "gpu %.2f ms avg %.2f | shadow %.2f refl %.2f main %.2f ao+vol %.2f mix %.2f taa %.2f post "
                  "%.2f | frame med %.2f p99 %.2f | cars %zu phase %s lap %d %s internal %dx%d trees %u/%u "
                  "structures %u of %zu solid %u ground %u thin %u runs %u lamps %zu mode %d\n",
                  gpuMs, gpuN ? gpuSum / gpuN : 0, passMs[0], passMs[1], passMs[2], passMs[3], passMs[4],
                  passMs[5], passMs[6], fts.size() ? fts[fts.size() / 2] : 0,
                  fts.size() ? fts[fts.size() * 99 / 100] : 0, vis.size(), race.phase.c_str(), race.lap,
                  status.c_str(), rtC.w, rtC.h, nh, nl, strTris, world.strc.i.size() / 3, sn / 3, gn / 3,
                  (UINT)world.thin.i.size() / 3, runN, world.lamps.size(), mode);
          fclose(o);
        }
        break;
      }
    }
    // quiet mode (Q), or another window is in front: about 50 pictures a second are enough, the graphics card
    // rests in between
    const bool rest = !hidden && !frameLog && (calmMode || GetForegroundWindow() != wnd);
    static float hz = 60;
    const int every_ = rest ? std::min(4, std::max(1, (int)ceilf(hz / 60 - 0.05f))) : 1;
    if (!hidden && IsIconic(wnd)) Sleep(120);
    swap->Present(hidden ? 0 : every_, hidden && tearing ? DXGI_PRESENT_ALLOW_TEARING : 0);
    if (restK > 0) Sleep((DWORD)(gpuMs * restK));
    // keep the picture smooth: trade a little internal sharpness, but only when frames really are late
    {
      static int late = 0, total = 0;
      static float bud0 = 0;
      if (bud0 == 0 || frame % 600 == 0) {
        MONITORINFOEXW mi = {};
        mi.cbSize = sizeof mi;
        DEVMODEW dm = {};
        dm.dmSize = sizeof dm;
        bud0 = 1000.f / 60;
        if (GetMonitorInfoW(MonitorFromWindow(wnd, MONITOR_DEFAULTTONEAREST), &mi) &&
            EnumDisplaySettingsW(mi.szDevice, ENUM_CURRENT_SETTINGS, &dm) && dm.dmDisplayFrequency > 30)
          bud0 = 1000.f / dm.dmDisplayFrequency;
        hz = 1000.f / bud0;
      }
      const float bud = bud0 * every_,
                  top = calmMode ? 0.6f
                        : rest   ? scale
                                 : 0.9f,
                  low = calmMode ? 0.45f : 0.55f, use = calmMode ? 0.5f : 1;
      if (introA > 0) {
        late = total = 0;
        lastScale = now;
      }
      total++;
      if (dt * 1000 > bud * 1.5f) late++;
      if (scaleOpt <= 0 && !hidden && now - lastScale > 1.2 && introA <= 0) {
        lastScale = now;
        float ls = (float)late / std::max(1, total);
        late = total = 0;
        static int calm = 0;
        if ((ls > 0.04f || calmMode) && gpuMs > bud * 0.75f * use && scale > low) {
          scale = std::max(low, scale * clampf(sqrtf(bud * 0.78f * use / gpuMs), 0.8f, 0.96f));
          calm = 0;
        } else if (scale > top)
          scale = top;
        else if (ls < 0.01f && gpuMs < bud * 0.62f * use && scale < top && ++calm > 4) {
          scale = std::min(top, scale + 0.05f);
          calm = 0;
        }
      }
    }
  }
  audioStop();
  net.stop();
  ExitProcess(0);
}
