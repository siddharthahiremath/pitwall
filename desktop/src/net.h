#pragma once
// Live race feed: track geometry, 10 Hz car positions and the 1 Hz full state, all over one WebSocket.
#include <string>
#include <vector>
#include <map>
#include <memory>
#include <mutex>
#include <atomic>
#include <thread>
#include <functional>
struct Json {
  enum T { Null, Bool, Num, Str, Arr, Obj } t = Null;
  double n = 0;
  bool b = false;
  std::string s;
  std::vector<Json> a;
  std::vector<std::pair<std::string, Json>> o;
  const Json &operator[](const char *k) const;
  const Json &operator[](size_t i) const;
  const Json &operator[](int i) const { return (*this)[(size_t)i]; }
  double num(double d = 0) const { return t == Num ? n : d; }
  bool isNum() const { return t == Num; }
  bool truth() const { return t == Bool ? b : t == Num ? n != 0 : t == Str ? !s.empty() : false; }
  const std::string &str() const {
    static std::string e;
    return t == Str ? s : e;
  }
  size_t size() const { return t == Arr ? a.size() : o.size(); }
  static Json parse(const char *p, size_t n);
};
struct Car {
  int id = 0, num = 1, slot = 0, pos = 0, laps = 0, stops = 0;
  std::string name, owner, tyre, st, liv;
  unsigned color = 0xffffff; // 0xRRGGBB
  float x = 0, y = 0, h = 0, v = 0, thr = 0, brk = 0, str = 0, drs = 0, wear = 0, dmg = 0, bat = -1, ers = 0,
        pen = 0, psv = 0, gap = -1, intv = -1;
  double s = 0, lt = -1, last = -1, best = -1;
  bool slide = false, ghost = false;
};
struct Spark {
  float x, y, p;
};
struct Event {
  double t;
  std::string kind, text;
};
struct Snapshot {
  double t = 0, recv = 0, speed = 1;
  bool paused = false;
  std::vector<Car> cars;
  std::vector<Spark> sparks;
};
struct RaceInfo {
  std::string phase, type, trackName, trackId, nextName, sc;
  int lap = 0, laps = 0;
  bool flag = false;
  double qualiEnds = 0, lightsOut = 0, nextAt = 0, now = 0, nowRecv = 0;
  float rain = 0, wet = 0;
  std::map<std::string, double> quali;
  std::vector<Json> results;
};
struct V2 {
  float x, y;
};
struct PitBox {
  float x, y, h;
  int slot;
};
struct Track {
  std::string id, name, type;
  double length = 0, spacing = 4;
  float halfW = 7.5f, kerb = 1.4f, wall = 22;
  unsigned seed = 1;
  std::vector<V2> c;
  std::vector<float> s, head, curv;
  std::vector<double> sectors;
  float laneOff = -36, boxOff = -42, entryS = 0, pitLen = 0;
  std::vector<V2> pit;
  std::vector<PitBox> boxes;
};
double nowSec();
class Net {
public:
  void start(const std::string &host, const std::string &feed);
  void stop();
  void setFeed(const std::string &f);
  std::mutex m;
  std::vector<Snapshot> snaps;
  RaceInfo race;
  std::vector<Event> events;
  std::shared_ptr<Track> track;
  std::atomic<int> trackGen{0};
  std::string status = "Connecting";
  std::atomic<bool> live{false}, replaying{false};
  std::wstring record, replay;
  bool replayOnly = false;
  double replaySkip = 0;
  std::atomic<bool> failFirst{false};

private:
  void run();
  void onFrame(const std::string &d, std::vector<Car> &base, Json &slow, double &slowT);
  void onState(const Json &j, std::vector<Car> &base);
  bool loadTrack();
  bool useTrack(const std::string &b);
  void playReplay(int g);
  bool get(const std::wstring &path, std::string &out);
  std::string host, feed;
  std::atomic<bool> quit{false};
  std::atomic<int> gen{0};
  std::thread th;
  void *sess = nullptr;
  std::mutex wm;
  void *ws = nullptr;
  long long lastEv = -1;
};
