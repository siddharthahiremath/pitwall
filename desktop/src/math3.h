#pragma once
#include <math.h>
#include <algorithm>
struct V3 {
  float x = 0, y = 0, z = 0;
  V3() {}
  V3(float a, float b, float c) : x(a), y(b), z(c) {}
  V3 operator+(V3 o) const { return {x + o.x, y + o.y, z + o.z}; }
  V3 operator-(V3 o) const { return {x - o.x, y - o.y, z - o.z}; }
  V3 operator*(float s) const { return {x * s, y * s, z * s}; }
  V3 operator-() const { return {-x, -y, -z}; }
  V3 &operator+=(V3 o) {
    x += o.x;
    y += o.y;
    z += o.z;
    return *this;
  }
};
inline float dot(V3 a, V3 b) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}
inline V3 cross(V3 a, V3 b) {
  return {a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x};
}
inline float len(V3 a) {
  return sqrtf(dot(a, a));
}
inline V3 norm(V3 a) {
  float l = len(a);
  return l > 1e-9f ? a * (1 / l) : V3(0, 1, 0);
}
inline float mix(float a, float b, float t) {
  return a + (b - a) * t;
}
inline V3 mix(V3 a, V3 b, float t) {
  return a + (b - a) * t;
}
inline float clampf(float x, float a, float b) {
  return x < a ? a : x > b ? b : x;
}
inline float sat(float x) {
  return clampf(x, 0, 1);
}
inline float smooth(float x) {
  x = sat(x);
  return x * x * (3 - 2 * x);
}
inline float angd(float a, float b) {
  float d = fmodf(b - a, 6.2831853f);
  if (d > 3.14159265f) d -= 6.2831853f;
  if (d < -3.14159265f) d += 6.2831853f;
  return d;
}
struct M4 {
  float m[4][4] = {};
}; // row vectors: p' = p * M
inline M4 mul(const M4 &a, const M4 &b) {
  M4 r;
  for (int i = 0; i < 4; i++)
    for (int j = 0; j < 4; j++) {
      float s = 0;
      for (int k = 0; k < 4; k++) s += a.m[i][k] * b.m[k][j];
      r.m[i][j] = s;
    }
  return r;
}
inline M4 inverse(const M4 &a) {
  double w[4][8];
  for (int i = 0; i < 4; i++)
    for (int j = 0; j < 4; j++) {
      w[i][j] = a.m[i][j];
      w[i][j + 4] = i == j;
    }
  for (int c = 0; c < 4; c++) {
    int p = c;
    for (int r = c + 1; r < 4; r++)
      if (fabs(w[r][c]) > fabs(w[p][c])) p = r;
    if (p != c)
      for (int j = 0; j < 8; j++) std::swap(w[p][j], w[c][j]);
    double d = w[c][c];
    if (fabs(d) < 1e-20) d = 1e-20;
    for (int j = 0; j < 8; j++) w[c][j] /= d;
    for (int r = 0; r < 4; r++)
      if (r != c) {
        double f = w[r][c];
        for (int j = 0; j < 8; j++) w[r][j] -= f * w[c][j];
      }
  }
  M4 o;
  for (int i = 0; i < 4; i++)
    for (int j = 0; j < 4; j++) o.m[i][j] = (float)w[i][j + 4];
  return o;
}
inline M4 viewProj(V3 eye, V3 f, V3 up, float tanY, float asp, float nr, float jx, float jy) {
  V3 r = norm(cross(f, up)), u = cross(r, f);
  float sy = 1 / tanY, sx = sy / asp;
  M4 o;
  float R[3] = {r.x, r.y, r.z}, U[3] = {u.x, u.y, u.z}, F[3] = {f.x, f.y, f.z};
  for (int i = 0; i < 3; i++) {
    o.m[i][0] = R[i] * sx + F[i] * jx;
    o.m[i][1] = U[i] * sy + F[i] * jy;
    o.m[i][3] = F[i];
  }
  float d = dot(eye, f);
  o.m[3][0] = -dot(eye, r) * sx - d * jx;
  o.m[3][1] = -dot(eye, u) * sy - d * jy;
  o.m[3][2] = nr;
  o.m[3][3] = -d;
  return o;
} // endless reversed depth: near = 1, far = 0
inline M4 ortho(V3 c, V3 l, float R, float zn, float zf) {
  V3 r = norm(cross(l, fabsf(l.y) > 0.99f ? V3(1, 0, 0) : V3(0, 1, 0))), u = cross(r, l);
  M4 o;
  float a[3] = {r.x, r.y, r.z}, b[3] = {u.x, u.y, u.z}, d[3] = {l.x, l.y, l.z};
  for (int i = 0; i < 3; i++) {
    o.m[i][0] = a[i] / R;
    o.m[i][1] = b[i] / R;
    o.m[i][2] = d[i] / (zf - zn);
  }
  o.m[3][0] = -dot(c, r) / R;
  o.m[3][1] = -dot(c, u) / R;
  o.m[3][2] = (-dot(c, l) - zn) / (zf - zn);
  o.m[3][3] = 1;
  return o;
}
struct A34 {
  float m[3][4];
}; // column vectors, used for car parts
inline A34 amul(const A34 &a, const A34 &b) {
  A34 r;
  for (int i = 0; i < 3; i++)
    for (int j = 0; j < 4; j++)
      r.m[i][j] =
          a.m[i][0] * b.m[0][j] + a.m[i][1] * b.m[1][j] + a.m[i][2] * b.m[2][j] + (j == 3 ? a.m[i][3] : 0);
  return r;
}
inline A34 trans(V3 t) {
  return {{{1, 0, 0, t.x}, {0, 1, 0, t.y}, {0, 0, 1, t.z}}};
}
inline A34 rot(V3 a, float t) {
  a = norm(a);
  float c = cosf(t), s = sinf(t), k = 1 - c;
  return {{{c + a.x * a.x * k, a.x * a.y * k - a.z * s, a.x * a.z * k + a.y * s, 0},
           {a.y * a.x * k + a.z * s, c + a.y * a.y * k, a.y * a.z * k - a.x * s, 0},
           {a.z * a.x * k - a.y * s, a.z * a.y * k + a.x * s, c + a.z * a.z * k, 0}}};
}
inline V3 apply(const A34 &a, V3 p) {
  return {a.m[0][0] * p.x + a.m[0][1] * p.y + a.m[0][2] * p.z + a.m[0][3],
          a.m[1][0] * p.x + a.m[1][1] * p.y + a.m[1][2] * p.z + a.m[1][3],
          a.m[2][0] * p.x + a.m[2][1] * p.y + a.m[2][2] * p.z + a.m[2][3]};
}
