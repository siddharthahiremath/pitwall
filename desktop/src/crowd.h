#pragma once
#include "world.h"
// One row of spectators for the crowd shader (material 6): a strip 1.95 m tall standing on the step, about
// 0.35 m behind its front edge. a, b: its two ends on the step; front: level direction towards the track; u0,
// u1: metres along the row (seats sit every 0.5 m, centred on 0.25, 0.75, ...); row: number from the bottom
// (0-255); r, g, bl: colour of the plastic seats; sky: how much of the open sky this row sees under the roof
// (1 = no roof); seed: another one for every stand; flags: 2 = the shader draws the seats, 4 = stairs every
// 14 m, or with a number of seats given: this is the front row, hang banners of the fans on its rail; seats:
// 0 = the row has no ends here; 1-31 = this run has so many seats, the first one right after u = a multiple
// of 64 m. Such a strip may reach 0.3 m past its seats on both sides, so nobody loses an elbow
inline float crowdSky(float back, float up) {
  float a = atan2f(up, back);
  return clampf((a + sinf(2 * a) * 0.5f) / 1.5708f, 0.12f, 1);
} // back: metres from the row to the roof's front edge, up: metres from the heads to that edge
inline void crowdStrip(Mesh &m, V3 a, V3 b, V3 front, float u0, float u1, int row, float r, float g, float bl,
                       float sky, int seed, int flags = 2, int seats = 0) {
  auto U = [](float x) { return (uint8_t)clampf(x * 255 + 0.5f, 0, 255); };
  auto S = [](float x) { return (int8_t)clampf(roundf(x * 127), -127, 127); };
  V3 n = norm(V3(front.x, 0, front.z));
  uint32_t s = (uint32_t)m.v.size();
  const float H = 1.95f;
  for (int k = 0; k < 4; k++) {
    V3 p = k == 1 || k == 2 ? b : a;
    float h = k > 1 ? H : 0;
    p.y += h;
    m.v.push_back({p,
                   {S(n.x), 0, S(n.z), 0},
                   k == 1 || k == 2 ? u1 : u0,
                   h,
                   {U(r), U(g), U(bl), U(sky)},
                   {6, (uint8_t)(flags | 1 | seats << 3), (uint8_t)row, (uint8_t)seed}});
  }
  for (uint32_t q : {0u, 1u, 2u, 0u, 2u, 3u}) m.i.push_back(s + q);
}
