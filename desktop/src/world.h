#pragma once
#include "net.h"
#include "math3.h"
#include <stdint.h>
struct Vtx {
  V3 p;
  int8_t n[4];
  float u, v;
  uint8_t c[4];
  uint8_t m[4];
};
struct Mesh {
  std::vector<Vtx> v;
  std::vector<uint32_t> i;
};
struct LampG {
  V3 pos;
  float range;
  V3 dir;
  float co;
  V3 col;
  float ci;
};
inline bool townLook =
    false; // --town: street circuits get their town back. Without it every circuit lies in open country
struct TreeG {
  float x, y, z, s, yaw, h, tint, pad;
};
struct TvCam {
  V3 p;
  int i;
};
struct Foot {
  V3 c, f;
  float hx, hz;
}; // ground plan of something built, f along its hx side
struct Part3 {
  uint32_t first, count, cut, srf, wall;
  V3 c;
  float r, far_;
}; // a run of triangles in World::strc, drawn when in view and nearer than far_: first srf indices of scanned
   // surfaces, then wall ones of facades, then plain paint; the last cut ones are see-through (rails, seats)
struct Chunk {
  V3 c;
  float r;
  uint32_t a, n;
  float far_;
}; // a run of indices with its bounding ball; not drawn beyond far_
struct Folk {
  V3 p, face;
  float r, g, b;
  int who;
  bool overall;
}; // someone standing about, drawn by buildPeople (structures.cpp)
struct World {
  std::vector<Folk> folk;
  std::vector<V3> lane;
  Mesh strc;
  std::vector<Part3> parts;
  std::vector<Foot> feet;
  Mesh ground, solid, thin;
  std::vector<Chunk> groundC, solidC, thinC;
  std::vector<uint16_t> zone, wild;
  std::vector<uint8_t> wildTile;
  int zw = 0, zh = 0;
  std::vector<float> hg;
  float hx = 0, hz = 0, hc = 16;
  int hn = 0;
  void
  cut(float far_ =
          1e9f); // closes the current run in each mesh: call after every group of things that stand together
  float height(float x, float z) const; // the land away from the track
  std::vector<LampG> lamps;
  std::vector<uint32_t> cells;
  float gx, gz, gc = 16;
  int gw, gh;
  std::vector<TreeG> trees;
  std::vector<TvCam> tv;
  V3 centre;
  float radius;
  std::vector<float> line;
};
void buildWorld(const Track &t, World &w);
void buildTree(Mesh &hi, Mesh &lo);
std::vector<uint8_t> noiseTex(int n);
std::vector<uint8_t> leafTex(int n);
