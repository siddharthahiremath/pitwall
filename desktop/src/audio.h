#pragma once
// Engine, tyres, wind and crowd, all synthesised. The game hands over a few numbers per frame; a mixer thread
// does the rest.
struct AudioCar {
  int id = -1;
  float dist = 1e9f, pan = 0, closing = 0, v = 0, thr = 0, brk = 0;
  bool slide = false;
};
struct AudioIn {
  AudioCar cars[5];
  int n = 0;
  float inside = 0, crowd = 0, rain = 0, master = 0.5f;
};
bool audioStart();
void audioSet(const AudioIn &in);
void audioStop();
void audioRender(const AudioIn &in, float *out, int frames);
