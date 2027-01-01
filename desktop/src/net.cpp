#include "net.h"
#define NOMINMAX
#include <windows.h>
#include <winhttp.h>
#include <stdio.h>
#include <math.h>
#pragma comment(lib, "winhttp")
double nowSec() {
  static LARGE_INTEGER f = [] {
    LARGE_INTEGER x;
    QueryPerformanceFrequency(&x);
    return x;
  }();
  LARGE_INTEGER c;
  QueryPerformanceCounter(&c);
  return double(c.QuadPart) / f.QuadPart;
}

// ---------- JSON ----------
static const Json kNull;
const Json &Json::operator[](const char *k) const {
  for (auto &p : o)
    if (p.first == k) return p.second;
  return kNull;
}
const Json &Json::operator[](size_t i) const {
  return i < a.size() ? a[i] : kNull;
}
struct JP {
  const char *p, *e;
  void ws() {
    while (p < e && (unsigned char)*p <= 32) p++;
  }
  std::string str() {
    std::string r;
    p++;
    while (p < e && *p != '"') {
      if (*p == '\\' && p + 1 < e) {
        p++;
        switch (*p) {
        case 'n':
          r += '\n';
          break;
        case 't':
          r += '\t';
          break;
        case 'r':
        case 'b':
        case 'f':
          break;
        case 'u': {
          if (p + 4 >= e) break;
          unsigned c = strtoul(std::string(p + 1, 4).c_str(), 0, 16);
          p += 4;
          if (c >= 0xD800 && c < 0xDC00 && p + 6 < e && p[1] == '\\' && p[2] == 'u') {
            unsigned d = strtoul(std::string(p + 3, 4).c_str(), 0, 16);
            c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00);
            p += 6;
          }
          if (c < 0x80)
            r += (char)c;
          else if (c < 0x800) {
            r += char(0xC0 | c >> 6);
            r += char(0x80 | (c & 63));
          } else if (c < 0x10000) {
            r += char(0xE0 | c >> 12);
            r += char(0x80 | (c >> 6 & 63));
            r += char(0x80 | (c & 63));
          } else {
            r += char(0xF0 | c >> 18);
            r += char(0x80 | (c >> 12 & 63));
            r += char(0x80 | (c >> 6 & 63));
            r += char(0x80 | (c & 63));
          }
          break;
        }
        default:
          r += *p;
        }
        p++;
      } else
        r += *p++;
    }
    p++;
    return r;
  }
  Json val(int d) {
    ws();
    Json j;
    if (p >= e || d > 64) {
      p = e;
      return j;
    }
    if (*p == '{') {
      j.t = Json::Obj;
      p++;
      for (;;) {
        ws();
        if (p >= e || *p == '}') {
          p++;
          break;
        }
        if (*p == ',') {
          p++;
          continue;
        }
        if (*p != '"') {
          p = e;
          break;
        }
        std::string k = str();
        ws();
        if (p < e && *p == ':') p++;
        j.o.emplace_back(std::move(k), val(d + 1));
      }
    } else if (*p == '[') {
      j.t = Json::Arr;
      p++;
      for (;;) {
        ws();
        if (p >= e || *p == ']') {
          p++;
          break;
        }
        if (*p == ',') {
          p++;
          continue;
        }
        j.a.push_back(val(d + 1));
      }
    } else if (*p == '"') {
      j.t = Json::Str;
      j.s = str();
    } else if (*p == 't') {
      j.t = Json::Bool;
      j.b = true;
      p += 4;
    } else if (*p == 'f') {
      j.t = Json::Bool;
      p += 5;
    } else if (*p == 'n')
      p += 4;
    else {
      char *q;
      j.n = strtod(p, &q);
      if (q == p)
        p = e;
      else {
        p = q;
        j.t = Json::Num;
      }
    }
    return j;
  }
};
Json Json::parse(const char *p, size_t n) {
  std::string z(p, n);
  JP x{z.c_str(), z.c_str() + n};
  return x.val(0);
}

// ---------- raw deflate ----------
static bool inflateRaw(const uint8_t *in, size_t n, std::string &out) {
  size_t ip = 0;
  uint32_t bb = 0;
  int bc = 0;
  bool bad = false;
  auto bits = [&](int k) {
    while (bc < k) {
      if (ip >= n) {
        bad = true;
        return 0u;
      }
      bb |= uint32_t(in[ip++]) << bc;
      bc += 8;
    }
    uint32_t r = bb & ((1u << k) - 1);
    bb >>= k;
    bc -= k;
    return r;
  };
  struct H {
    uint16_t cnt[16], sym[288];
  };
  auto build = [](H &h, const uint8_t *len, int c) {
    memset(h.cnt, 0, sizeof h.cnt);
    for (int i = 0; i < c; i++) h.cnt[len[i]]++;
    h.cnt[0] = 0;
    uint16_t of[16];
    of[1] = 0;
    for (int i = 1; i < 15; i++) of[i + 1] = of[i] + h.cnt[i];
    for (int i = 0; i < c; i++)
      if (len[i]) h.sym[of[len[i]]++] = (uint16_t)i;
  };
  auto dec = [&](H &h) {
    int code = 0, first = 0, idx = 0;
    for (int l = 1; l < 16; l++) {
      code |= bits(1);
      if (bad) return -1;
      int c = h.cnt[l];
      if (code - c < first) return (int)h.sym[idx + code - first];
      idx += c;
      first = (first + c) << 1;
      code <<= 1;
    }
    bad = true;
    return -1;
  };
  static const uint16_t LB[] = {3,  4,  5,  6,  7,  8,  9,  10, 11,  13,  15,  17,  19,  23, 27,
                                31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258},
                        LE[] = {0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2,
                                2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0};
  static const uint16_t DB[] = {1,    2,    3,    4,    5,    7,    9,    13,    17,    25,
                                33,   49,   65,   97,   129,  193,  257,  385,   513,   769,
                                1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577},
                        DE[] = {0, 0, 0, 0, 1, 1, 2, 2,  3,  3,  4,  4,  5,  5,  6,
                                6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13};
  for (int last = 0; !last && !bad;) {
    last = bits(1);
    int type = bits(2);
    if (type == 0) {
      bb = 0;
      bc = 0;
      if (ip + 4 > n) return false;
      size_t len = in[ip] | in[ip + 1] << 8;
      ip += 4;
      if (ip + len > n) return false;
      out.append((const char *)in + ip, len);
      ip += len;
      continue;
    }
    if (type == 3) return false;
    H lh, dh;
    uint8_t len[320];
    if (type == 1) {
      int i = 0;
      for (; i < 144; i++) len[i] = 8;
      for (; i < 256; i++) len[i] = 9;
      for (; i < 280; i++) len[i] = 7;
      for (; i < 288; i++) len[i] = 8;
      build(lh, len, 288);
      for (i = 0; i < 30; i++) len[i] = 5;
      build(dh, len, 30);
    } else {
      int nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4;
      static const uint8_t O[] = {16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15};
      memset(len, 0, sizeof len);
      for (int i = 0; i < nc; i++) len[O[i]] = bits(3);
      build(lh, len, 19);
      int i = 0;
      uint8_t l2[320] = {};
      while (i < nl + nd && !bad) {
        int s = dec(lh);
        if (s < 0) return false;
        if (s < 16)
          l2[i++] = s;
        else {
          int pv = 0, r;
          if (s == 16) {
            if (!i) return false;
            pv = l2[i - 1];
            r = 3 + bits(2);
          } else
            r = s == 17 ? 3 + bits(3) : 11 + bits(7);
          while (r-- && i < 320) l2[i++] = pv;
        }
      }
      build(lh, l2, nl);
      build(dh, l2 + nl, nd);
    }
    while (!bad) {
      int s = dec(lh);
      if (s < 0) return false;
      if (s < 256)
        out += char(s);
      else if (s == 256)
        break;
      else {
        s -= 257;
        if (s > 28) return false;
        int l = LB[s] + bits(LE[s]), d = dec(dh);
        if (d < 0 || d > 29) return false;
        size_t dist = DB[d] + bits(DE[d]);
        if (dist > out.size()) return false;
        size_t p = out.size() - dist;
        while (l--) out += out[p++];
      }
    }
  }
  return !bad;
}

// ---------- feed ----------
static std::wstring W(const std::string &s) {
  return std::wstring(s.begin(), s.end());
}
void Net::start(const std::string &h, const std::string &f) {
  host = h;
  feed = f;
  quit = false;
  sess = WinHttpOpen(L"PITWALL", WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, 0, 0, 0);
  WinHttpSetTimeouts(sess, 5000, 5000, 6000, 12000);
  th = std::thread([this] { run(); });
}
void Net::stop() {
  quit = true;
  {
    std::lock_guard<std::mutex> l(wm);
    if (ws) {
      WinHttpCloseHandle(ws);
      ws = nullptr;
    }
  }
  if (th.joinable()) th.join();
  if (sess) WinHttpCloseHandle(sess);
  sess = nullptr;
}
void Net::setFeed(const std::string &f) {
  {
    std::lock_guard<std::mutex> l(m);
    if (f == feed) return;
    feed = f;
    snaps.clear();
    events.clear();
    race = RaceInfo();
    live = false;
    status = "Connecting";
  }
  gen++;
  std::lock_guard<std::mutex> l(wm);
  if (ws) {
    WinHttpCloseHandle(ws);
    ws = nullptr;
  }
}
bool Net::get(const std::wstring &path, std::string &out) {
  HINTERNET c = WinHttpConnect(sess, W(host).c_str(), INTERNET_DEFAULT_HTTPS_PORT, 0);
  if (!c) return false;
  HINTERNET r = WinHttpOpenRequest(c, L"GET", path.c_str(), 0, WINHTTP_NO_REFERER,
                                   WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
  DWORD dc = WINHTTP_DECOMPRESSION_FLAG_ALL;
  if (r) WinHttpSetOption(r, WINHTTP_OPTION_DECOMPRESSION, &dc, sizeof dc);
  bool ok = r && WinHttpSendRequest(r, 0, 0, 0, 0, 0, 0) && WinHttpReceiveResponse(r, 0);
  DWORD code = 0, sz = sizeof code;
  if (ok) {
    WinHttpQueryHeaders(r, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, 0, &code, &sz, 0);
    ok = code == 200;
  }
  char b[16384];
  DWORD g;
  while (ok && WinHttpReadData(r, b, sizeof b, &g) && g) out.append(b, g);
  if (r) WinHttpCloseHandle(r);
  WinHttpCloseHandle(c);
  return ok && !out.empty();
}
static unsigned hex(const std::string &s) {
  return s.size() > 1 && s[0] == '#' ? strtoul(s.c_str() + 1, 0, 16) : 0xcccccc;
}
static FILE *rec = nullptr;
static double rec0 = 0;
bool Net::loadTrack() {
  std::string f;
  {
    std::lock_guard<std::mutex> l(m);
    f = feed;
  }
  std::string b;
  if (!get(W(f + "/api/track"), b)) return false;
  if (!useTrack(b)) return false;
  if (rec) {
    double z = 0;
    uint32_t n = (uint32_t)b.size();
    fwrite(&z, 8, 1, rec);
    fwrite(&n, 4, 1, rec);
    fwrite(b.data(), 1, n, rec);
  }
  return true;
}
bool Net::useTrack(const std::string &b) {
  Json j = Json::parse(b.data(), b.size());
  if (j["centerline"].size() < 20) return false;
  auto t = std::make_shared<Track>();
  t->id = j["id"].str();
  t->name = j["name"].str();
  t->type = j["type"].str();
  t->length = j["length"].num();
  t->spacing = j["spacing"].num(4);
  t->halfW = (float)j["half_width"].num(7.5);
  t->kerb = (float)j["kerb"].num(1.4);
  t->wall = (float)j["wall"].num(22);
  t->seed = (unsigned)fmod(j["scenery_seed"].num(j["seed"].num(1)), 4294967296.0);
  for (auto &p : j["centerline"].a) t->c.push_back({(float)p[0].num(), (float)p[1].num()});
  for (auto &p : j["s"].a) t->s.push_back((float)p.num());
  for (auto &p : j["heading"].a) t->head.push_back((float)p.num());
  for (auto &p : j["curvature"].a) t->curv.push_back((float)p.num());
  for (auto &p : j["sectors"].a) t->sectors.push_back(p.num());
  const Json &q = j["pit"];
  t->laneOff = (float)q["lane_offset"].num(-36);
  t->boxOff = (float)q["box_offset"].num(-42);
  t->entryS = (float)q["entry_s"].num();
  t->pitLen = (float)q["length"].num();
  for (auto &p : q["path"].a) t->pit.push_back({(float)p[0].num(), (float)p[1].num()});
  for (auto &p : q["boxes"].a)
    t->boxes.push_back(
        {(float)p["x"].num(), (float)p["y"].num(), (float)p["heading"].num(), (int)p["slot"].num()});
  std::lock_guard<std::mutex> l(m);
  track = t;
  snaps.clear();
  trackGen++;
  return true;
}
void Net::onState(const Json &j, std::vector<Car> &base) {
  base.clear();
  for (auto &c : j["cars"].a) {
    Car k;
    k.id = (int)c["id"].num();
    k.name = c["name"].str();
    k.owner = c["owner"].str();
    if (k.owner.empty()) k.owner = k.name.substr(0, k.name.find('#'));
    k.num = (int)c["num"].num(1);
    k.color = hex(c["color"].str());
    k.slot = (int)c["slot"].num();
    k.pos = (int)c["pos"].num();
    k.x = (float)c["x"].num();
    k.y = (float)c["y"].num();
    k.h = (float)c["h"].num();
    k.v = (float)c["v"].num();
    k.thr = (float)c["thr"].num();
    k.brk = (float)c["brk"].num();
    k.str = (float)c["str"].num();
    k.drs = (float)c["drs"].num();
    k.laps = (int)c["laps"].num();
    k.s = c["s"].num();
    k.lt = c["lt"].num(-1);
    k.last = c["last"].num(-1);
    k.best = c["best"].num(-1);
    k.tyre = c["tyre"].str();
    k.wear = (float)c["wear"].num();
    k.dmg = (float)c["dmg"].num();
    k.st = c["st"].str();
    k.slide = c["slide"].truth();
    k.ghost = c["ghost"].truth();
    k.bat = (float)c["bat"].num(-1);
    k.ers = (float)c["ers"].num();
    k.pen = (float)c["pen"].num();
    k.psv = (float)c["psv"].num();
    k.gap = (float)c["gap"].num(-1);
    k.intv = (float)c["int"].num(-1);
    k.stops = (int)c["stops"].num();
    k.liv = c["liv"].str();
    base.push_back(k);
  }
  std::lock_guard<std::mutex> l(m);
  const Json &r = j["race"];
  race.phase = r["phase"].str().empty() ? j["phase"].str() : r["phase"].str();
  race.type = r["type"].str();
  race.lap = (int)r["lap"].num();
  race.laps = (int)r["laps_total"].num();
  race.flag = r["flag"].truth();
  race.qualiEnds = r["quali_ends_at"].num();
  race.lightsOut = r["lights_out_at"].num();
  race.nextName = r["next"]["name"].str();
  race.nextAt = r["next"]["quali_at"].num();
  race.now = j["now"].num();
  race.nowRecv = nowSec();
  race.trackName = j["track_name"].str();
  race.trackId = j["track_id"].str();
  race.sc = j["sc"].str();
  const Json &w = j["weather"];
  race.rain = (float)w["rain"].num();
  race.wet = (float)(w["wet"].isNum() ? w["wet"].num() : w["wetness"].num());
  race.quali.clear();
  for (auto &q : j["quali"].o)
    if (q.second.isNum()) race.quali[q.first] = q.second.n;
  race.results = r["results"]["rows"].a;
  bool first = lastEv < 0;
  for (auto &e : j["events"].a) {
    long long id = (long long)e["id"].num();
    if (id > lastEv) {
      lastEv = id;
      if (!first) events.push_back({e["t"].num(), e["kind"].str(), e["text"].str()});
    }
  }
  if (first && lastEv < 0) lastEv = 0;
  if (events.size() > 60) events.erase(events.begin(), events.end() - 60);
}
template <class T> static T rd(const uint8_t *p) {
  T v;
  memcpy(&v, p, sizeof v);
  return v;
}
void Net::onFrame(const std::string &d, std::vector<Car> &base, Json &slow, double &slowT) {
  const uint8_t *p = (const uint8_t *)d.data();
  size_t n = d.size();
  if (!n) return;
  if (p[0] == 2) {
    std::string s;
    if (!inflateRaw(p + 1, n - 1, s)) return;
    slow = Json::parse(s.data(), s.size());
    slowT = slow["t"].num();
    onState(slow, base);
    return;
  }
  if (p[0] == '{') {
    slow = Json::parse(d.data(), n);
    slowT = slow["t"].num();
    onState(slow, base);
    return;
  }
  if ((p[0] != 1 && p[0] != 3) || base.empty() || n < 11) return;
  size_t rec = p[0] == 3 ? 22 : 19, o = 11;
  Snapshot s;
  s.t = rd<double>(p + 1);
  int cnt = rd<uint16_t>(p + 9);
  s.recv = nowSec();
  s.paused = slow["paused"].truth();
  s.speed = slow["speed"].num(1);
  for (int i = 0; i < cnt && o + rec <= n; i++, o += rec) {
    int id = (int)rd<uint32_t>(p + o);
    for (auto &b : base)
      if (b.id == id) {
        Car c = b;
        c.x = rd<float>(p + o + 4);
        c.y = rd<float>(p + o + 8);
        c.h = rd<uint16_t>(p + o + 12) / 65536.f * 6.2831853f;
        c.v = rd<int16_t>(p + o + 14) / 100.f;
        c.thr = (int8_t)p[o + 16] / 127.f;
        c.brk = p[o + 17] / 255.f;
        c.str = (int8_t)p[o + 18] / 127.f;
        c.pos = (int)s.cars.size() + 1;
        if (b.lt >= 0 && !s.paused) c.lt = b.lt + (s.t > slowT ? s.t - slowT : 0);
        s.cars.push_back(c);
        break;
      }
  }
  if (o < n) {
    int k = p[o++];
    for (; k > 0 && o + 9 <= n; k--, o += 9)
      s.sparks.push_back({rd<float>(p + o), rd<float>(p + o + 4), p[o + 8] / 255.f});
  }
  std::lock_guard<std::mutex> l(m);
  if (track && !race.trackId.empty() && race.trackId != track->id) return;
  if (!snaps.empty() && s.t < snaps.back().t - 1) snaps.clear();
  snaps.push_back(std::move(s));
  if (snaps.size() > 60) snaps.erase(snaps.begin(), snaps.end() - 60);
  live = true;
  status = "Live";
}
// a file of real frames: track first, then every message with its arrival time
void Net::playReplay(int g) {
  FILE *f = nullptr;
  if (_wfopen_s(&f, replay.c_str(), L"rb") || !f) return;
  struct R {
    double t;
    std::string d;
  };
  std::vector<R> v;
  double t;
  uint32_t n;
  while (fread(&t, 8, 1, f) == 1 && fread(&n, 4, 1, f) == 1 && n < 50000000) {
    R r{t, std::string(n, 0)};
    if (fread(&r.d[0], 1, n, f) != n) break;
    v.push_back(std::move(r));
  }
  fclose(f);
  if (v.size() < 10 || !useTrack(v[0].d)) return;
  replaying = true;
  std::thread probe([&] {
    std::string p;
    int k = 0;
    while (!quit && g == gen && !replayOnly && replaying) {
      if (++k > 80) {
        k = 0;
        std::string fd;
        {
          std::lock_guard<std::mutex> l(m);
          fd = feed;
        }
        if (get(W(fd + "/api/track"), p)) {
          replaying = false;
          break;
        }
      }
      Sleep(100);
    }
  });
  std::vector<Car> base;
  Json slow;
  double slowT = 0;
  for (double skip = replaySkip; !quit && g == gen && replaying; skip = 0) {
    double s = nowSec() - skip;
    lastEv = -1;
    for (size_t i = 1; i < v.size() && !quit && g == gen && replaying; i++) {
      while (nowSec() - s < v[i].t - v[1].t && !quit && g == gen && replaying) Sleep(4);
      onFrame(v[i].d, base, slow, slowT);
    }
  }
  replaying = false;
  probe.join();
  live = false;
  std::lock_guard<std::mutex> l(m);
  snaps.clear();
  race = RaceInfo();
  events.clear();
  track = nullptr;
}
void Net::run() {
  if (!record.empty()) _wfopen_s(&rec, record.c_str(), L"wb");
  int bad = 0;
  while (!quit) {
    int g = gen;
    std::string f;
    {
      std::lock_guard<std::mutex> l(m);
      f = feed;
    }
    lastEv = -1;
    if (replayOnly) {
      playReplay(g);
      Sleep(300);
      continue;
    }
    if (failFirst.exchange(false) || !loadTrack()) {
      if (++bad >= 1 && !replay.empty()) {
        playReplay(g);
        bad = 0;
        continue;
      }
      {
        std::lock_guard<std::mutex> l(m);
        status = "Server not answering, trying again";
      }
      for (int i = 0; i < 20 && !quit && g == gen; i++) Sleep(100);
      continue;
    }
    HINTERNET c = WinHttpConnect(sess, W(host).c_str(), INTERNET_DEFAULT_HTTPS_PORT, 0),
              r = c ? WinHttpOpenRequest(c, L"GET", W(f + "/api/ws?v=2").c_str(), 0, 0, 0,
                                         WINHTTP_FLAG_SECURE)
                    : 0,
              w = 0;
    if (r) {
      WinHttpSetOption(r, WINHTTP_OPTION_UPGRADE_TO_WEB_SOCKET, 0, 0);
      if (WinHttpSendRequest(r, 0, 0, 0, 0, 0, 0) && WinHttpReceiveResponse(r, 0))
        w = WinHttpWebSocketCompleteUpgrade(r, 0);
      WinHttpCloseHandle(r);
    }
    if (w) {
      {
        std::lock_guard<std::mutex> l(wm);
        ws = w;
      }
      {
        std::lock_guard<std::mutex> l(m);
        if (!live) status = f == "/practice" ? "Nobody on track" : "Waiting for the race";
      }
      std::vector<Car> base;
      Json slow;
      double slowT = 0;
      std::string msg, tid;
      std::vector<char> b(1 << 16);
      double lastTry = 0;
      while (!quit && g == gen) {
        DWORD got = 0;
        WINHTTP_WEB_SOCKET_BUFFER_TYPE bt;
        if (WinHttpWebSocketReceive(w, b.data(), (DWORD)b.size(), &got, &bt) != NO_ERROR ||
            bt == WINHTTP_WEB_SOCKET_CLOSE_BUFFER_TYPE)
          break;
        msg.append(b.data(), got);
        if (bt == WINHTTP_WEB_SOCKET_BINARY_FRAGMENT_BUFFER_TYPE ||
            bt == WINHTTP_WEB_SOCKET_UTF8_FRAGMENT_BUFFER_TYPE)
          continue;
        if (g == gen) {
          onFrame(msg, base, slow, slowT);
          if (rec) {
            if (rec0 == 0) rec0 = nowSec();
            double z = nowSec() - rec0;
            uint32_t n = (uint32_t)msg.size();
            fwrite(&z, 8, 1, rec);
            fwrite(&n, 4, 1, rec);
            fwrite(msg.data(), 1, n, rec);
            fflush(rec);
          }
        }
        msg.clear();
        bad = 0;
        bool stale;
        {
          std::lock_guard<std::mutex> l(m);
          stale = track && !race.trackId.empty() && race.trackId != track->id;
        }
        if (stale && nowSec() - lastTry > 1.5) {
          lastTry = nowSec();
          loadTrack();
        }
      }
      std::lock_guard<std::mutex> l(wm);
      if (ws) {
        WinHttpCloseHandle(ws);
        ws = nullptr;
      }
    }
    if (c) WinHttpCloseHandle(c);
    live = false;
    if (!quit && g == gen) {
      {
        std::lock_guard<std::mutex> l(m);
        status = "Reconnecting";
      }
      Sleep(1500);
    }
  }
}
