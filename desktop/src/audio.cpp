#include "audio.h"
#define NOMINMAX
#include <windows.h>
#include <xaudio2.h>
#include <math.h>
#include <string.h>
#include <mutex>
#include <thread>
#include <atomic>
#include <algorithm>
#pragma comment(lib, "xaudio2")
static const float SR = 48000, TAU = 6.2831853f;
static std::mutex mu;
static AudioIn cur;
static std::atomic<bool> go{false};
static std::thread th;
static IXAudio2 *xa;
static IXAudio2MasteringVoice *mv;
static IXAudio2SourceVoice *sv;
static unsigned rs = 1;
static float nz() {
  rs = rs * 1664525 + 1013904223;
  return (int)rs * (1 / 2147483648.f);
}
static float table[2048];
static bool tabled = false; // one firing cycle of six uneven cylinders
struct Voice {
  int id = -1;
  double ph = 0;
  float rpm = 5000, gain = 0, pan = 0, thr = 0, lp = 0, hp = 0, bp = 0, bl = 0, sq = 0, sqp = 0, whine = 0;
  int gear = 1;
  float cutT = 0, pop = 0, dop = 1;
};
static Voice vo[5];
static float wl[2], wr2[2], cr[4], limiter = 1, inS = 0, mS = 0;
static void mkTable() {
  tabled = true;
  for (int i = 0; i < 2048; i++) {
    float p = i / 2048.f, s = 0;
    for (int h = 1; h <= 42; h++) {
      float a = h % 6 == 0   ? 1.0f / powf(h / 6.f, 0.85f)
                : h % 3 == 0 ? 0.42f / powf(h / 3.f, 0.9f)
                             : 0.10f / powf((float)h, 0.45f);
      s += a * sinf(TAU * h * p + h * h * 0.71f);
    }
    table[i] = s * 0.34f;
  }
}
static float wave(double ph) {
  double f = ph - floor(ph);
  float x = (float)f * 2048;
  int i = (int)x;
  float t = x - i;
  return table[i & 2047] * (1 - t) + table[(i + 1) & 2047] * t;
}
void audioRender(const AudioIn &in, float *out, int n) {
  if (!tabled) mkTable();
  static const float TOP[9] = {0, 27, 39, 51, 62, 72, 81, 90, 102};
  bool used[5] = {};
  int slot[5];
  for (int c = 0; c < in.n; c++) {
    slot[c] = -1;
    for (int k = 0; k < 5; k++)
      if (vo[k].id == in.cars[c].id && !used[k]) {
        slot[c] = k;
        used[k] = true;
        break;
      }
  }
  for (int c = 0; c < in.n; c++)
    if (slot[c] < 0)
      for (int k = 0; k < 5; k++)
        if (!used[k] && vo[k].gain < 0.004f) {
          vo[k] = Voice();
          vo[k].id = in.cars[c].id;
          slot[c] = k;
          used[k] = true;
          break;
        }
  memset(out, 0, sizeof(float) * n * 2);
  float dt = n / SR;
  for (int k = 0; k < 5; k++) {
    AudioCar a;
    bool on = false;
    for (int c = 0; c < in.n; c++)
      if (slot[c] == k) {
        a = in.cars[c];
        on = true;
      }
    Voice &v = vo[k];
    if (!on && v.gain < 1e-4f) {
      v.id = -1;
      v.gain = 0;
      continue;
    }
    if (on) {
      while (v.gear < 8 && a.v > TOP[v.gear] * 0.97f) {
        v.gear++;
        v.cutT = 0.035f;
      }
      while (v.gear > 1 && a.v < TOP[v.gear - 1] * 0.80f) {
        v.gear--;
        v.pop = 1;
      }
    }
    float R = on ? std::max(4300.f, 11900 * a.v / TOP[v.gear]) : v.rpm;
    R = std::min(R, 12300.f);
    float g1 = on ? std::min(1.f, 30 / (a.dist * a.dist + 26)) * 1.1f + 1.8f / (a.dist + 40) * 0.35f : 0;
    if (in.inside > 0.5f && a.dist < 4) g1 = 0.85f;
    float sp = on ? 343 / std::max(343 - a.closing, 120.f) : v.dop;
    float r0 = v.rpm, d0 = v.dop, ga0 = v.gain, p0 = v.pan, t0 = v.thr;
    v.rpm += (R - v.rpm) * std::min(1.f, dt * 26);
    v.dop += (sp - v.dop) * std::min(1.f, dt * 14);
    v.gain += (g1 - v.gain) * std::min(1.f, dt * 16);
    v.pan += (a.pan - v.pan) * std::min(1.f, dt * 14);
    v.thr += ((on ? a.thr : 0) - v.thr) * std::min(1.f, dt * 22);
    float sqT = on && a.slide ? 1.f : 0;
    float far_ = std::min(1.f, a.dist / 160);
    float cut = 0.72f - 0.55f * far_;
    for (int i = 0; i < n; i++) {
      float u = (float)i / n, rpm = r0 + (v.rpm - r0) * u, dop = d0 + (v.dop - d0) * u,
            ga = ga0 + (v.gain - ga0) * u, pa = p0 + (v.pan - p0) * u, th2 = t0 + (v.thr - t0) * u;
      if (v.cutT > 0) {
        v.cutT -= 1 / SR;
        th2 *= 0.15f;
      }
      v.pop *= 0.99992f;
      v.ph += rpm / 60.0 / 2 * dop / SR * (1 + 0.0016f * nz());
      float w = wave(v.ph), w2 = wave(v.ph * 2 + 0.13);
      float drive = 1.1f + 2.6f * th2;
      float s = tanhf((w + 0.35f * w2) * drive) * (0.26f + 0.74f * th2);
      v.whine += rpm * 0.21f * dop / SR;
      if (v.whine > 1) v.whine -= 1;
      s += sinf(TAU * v.whine) * 0.030f * th2;
      float no = nz();
      v.bp += 0.22f * (no - v.bp);
      s += v.bp * (0.05f + 0.13f * th2) * (0.6f + 0.6f * w);
      if (v.pop > 0.03f && th2 < 0.3f) {
        float b = (w > 0.55f ? 1.f : 0.f) * no;
        v.bl += 0.3f * (b - v.bl);
        s += v.bl * v.pop * 1.3f;
      }
      v.lp += cut * (s - v.lp);
      v.hp += 0.010f * (v.lp - v.hp);
      float o = v.lp - v.hp;
      v.sq += (sqT - v.sq) * 0.0006f;
      if (v.sq > 0.002f) {
        v.sqp += (930 + 90 * v.bp) * dop / SR;
        if (v.sqp > 1) v.sqp -= 1;
        o += (sinf(TAU * v.sqp) * 0.5f + sinf(TAU * v.sqp * 2.02f) * 0.25f + v.bp * 1.2f) * v.sq * 0.16f;
      }
      o *= ga;
      float l = cosf((pa + 1) * 0.7854f), r = sinf((pa + 1) * 0.7854f);
      out[i * 2] += o * l * 1.2f;
      out[i * 2 + 1] += o * r * 1.2f;
    }
  }
  float v0 = in.n ? in.cars[0].v : 0, wind = in.inside * std::min(1.f, v0 * v0 / 8000) * 0.20f,
        crowd = in.crowd * 0.13f, rain = in.rain * 0.10f;
  for (int i = 0; i < n; i++) {
    inS += (wind - inS) * 0.0004f;
    float a = nz(), b = nz();
    wl[0] += 0.06f * (a - wl[0]);
    wr2[0] += 0.06f * (b - wr2[0]);
    cr[0] += 0.10f * (a - cr[0]);
    cr[1] += 0.022f * (cr[0] - cr[1]);
    cr[2] += 0.10f * (b - cr[2]);
    cr[3] += 0.022f * (cr[2] - cr[3]);
    float cl = (cr[0] - cr[1]) * crowd * 2.2f, c2 = (cr[2] - cr[3]) * crowd * 2.2f;
    out[i * 2] += wl[0] * inS * 3 + cl + a * rain * 0.4f;
    out[i * 2 + 1] += wr2[0] * inS * 3 + c2 + b * rain * 0.4f;
    mS += (in.master - mS) * 0.0005f;
    float L = out[i * 2] * mS, R = out[i * 2 + 1] * mS, pk = std::max(fabsf(L), fabsf(R));
    float want = pk > 0.8f ? 0.8f / pk : 1;
    limiter += (want - limiter) * (want < limiter ? 0.05f : 0.00008f);
    out[i * 2] = tanhf(L * limiter);
    out[i * 2 + 1] = tanhf(R * limiter);
  }
}
bool audioStart() {
  if (FAILED(XAudio2Create(&xa)) || FAILED(xa->CreateMasteringVoice(&mv, 2, 48000))) return false;
  WAVEFORMATEX f = {WAVE_FORMAT_IEEE_FLOAT, 2, 48000, 384000, 8, 32, 0};
  if (FAILED(xa->CreateSourceVoice(&sv, &f))) return false;
  go = true;
  th = std::thread([] {
    const int N = 720;
    static float buf[4][N * 2];
    int k = 0;
    sv->Start();
    while (go) {
      XAUDIO2_VOICE_STATE s;
      sv->GetState(&s, XAUDIO2_VOICE_NOSAMPLESPLAYED);
      if (s.BuffersQueued >= 3) {
        Sleep(3);
        continue;
      }
      AudioIn in;
      {
        std::lock_guard<std::mutex> l(mu);
        in = cur;
      }
      audioRender(in, buf[k], N);
      XAUDIO2_BUFFER b = {};
      b.AudioBytes = sizeof buf[k];
      b.pAudioData = (BYTE *)buf[k];
      sv->SubmitSourceBuffer(&b);
      k = (k + 1) & 3;
    }
  });
  SetThreadPriority(th.native_handle(), THREAD_PRIORITY_HIGHEST);
  return true;
}
void audioSet(const AudioIn &in) {
  std::lock_guard<std::mutex> l(mu);
  cur = in;
}
void audioStop() {
  go = false;
  if (th.joinable()) th.join();
  if (sv) sv->DestroyVoice();
  if (xa) xa->Release();
  sv = nullptr;
  xa = nullptr;
}
