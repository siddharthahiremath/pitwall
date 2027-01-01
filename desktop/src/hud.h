#pragma once
#include "net.h"
#include "math3.h"
#include <d3d11_1.h>
#include <d2d1_1.h>
#include <dwrite_3.h>
struct Panel {
  float x, y, w, h, r, g, b, rad;
};
struct HudBtn {
  float x, y, w, h;
  int kind, val;
};
struct HudIn {
  std::vector<Car> cars;
  RaceInfo race;
  std::shared_ptr<Track> track;
  std::vector<Event> events;
  std::string status;
  bool live;
  int focus, feed, cam, tod;
  bool autoCam;
  float ui;
  double time;
  float dt;
  double simT;
  int fps;
  float gpu;
  bool help;
  float mx, my;
  float intro = 0, loadA = 1;
  bool sound = true;
  float detail = 1;
  bool calm = false;
  float calmT = 99;
};
struct Hud {
  bool init(ID3D11Device *d, const std::wstring &dir);
  bool resize(ID3D11Device *d, int w, int h);
  void draw(const HudIn &in);
  std::vector<uint8_t> ads(ID3D11Device *d, int n);
  ID3D11ShaderResourceView *srv = nullptr;
  std::vector<Panel> panels;
  std::vector<HudBtn> btns;
  int W = 0, H = 0;

private:
  IDWriteTextFormat *fmt(float size, int weight);
  void text(const std::string &s, float x, float y, float w, float h, float size, int weight, unsigned rgb,
            float a = 1, int align = 0, float track = 0);
  void rect(float x, float y, float w, float h, unsigned rgb, float a = 1, float rad = 0);
  void panel(float x, float y, float w, float h, float rad);
  ID2D1Factory1 *fac = nullptr;
  ID2D1Device *dev = nullptr;
  ID2D1DeviceContext *dc = nullptr;
  ID2D1Bitmap1 *bmp = nullptr;
  ID3D11Texture2D *tex = nullptr;
  IDWriteFactory5 *dw = nullptr;
  IDWriteFontCollection1 *fonts = nullptr;
  std::wstring fam = L"Saira Condensed";
  ID2D1SolidColorBrush *br = nullptr;
  std::map<long long, IDWriteTextFormat *> fmts;
  std::map<int, float> rowY;
  ID2D1PathGeometry *mapG = nullptr;
  std::string mapId;
  float mx0 = 0, my0 = 0, mk = 1;
  std::map<int, float> flash;
  std::map<int, int> lastPos;
  double evSeen = 0;
  std::vector<std::pair<std::string, double>> toasts;
  size_t evN = 0;
  double lastEvT = -1;
};
std::string upper(std::string s);
std::string lapTime(double t);
