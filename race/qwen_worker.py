"""Voice designer worker for race/voice.py. Run with the separate venv (data/tts/venv-qwen), never in the server's own interpreter:

    data/tts/venv-qwen/Scripts/python.exe race/qwen_worker.py

Qwen3-TTS VoiceDesign (Apache-2.0) makes a new, made-up voice from a written description (never a copy of a real person). Each
driver and engineer gets two reference clips from it once (a calm and a heated take); Chatterbox then speaks every radio line in
that voice. JSON lines over stdin/stdout, nothing listens on a port, nothing leaves the machine:
  in : {"id", "text", "instruct", "out": wav path to write, "seed"}
  out: {"ready": 1, "device"} once, then {"id", "out", "secs"} or {"id", "err"}
The worker exits when stdin closes (the server closes it when idle, so the model leaves the GPU).
"""
import json
import os
import sys
import time

real_out = sys.stdout
sys.stdout = sys.stderr                           # libraries print banners and progress bars: stdout is for the protocol only

MODEL = "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign"


def reply(obj):
    real_out.write(json.dumps(obj) + "\n")
    real_out.flush()


def main():
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel
    dev = "cuda:0" if torch.cuda.is_available() else "cpu"
    from huggingface_hub import snapshot_download
    path = snapshot_download(MODEL, local_files_only=True)      # the local copy: qwen_tts would otherwise ask the hub even when offline
    m = Qwen3TTSModel.from_pretrained(path, device_map=dev, dtype=torch.bfloat16 if dev != "cpu" else torch.float32,
                                      attn_implementation="sdpa")
    reply({"ready": 1, "device": dev})
    for line in sys.stdin:
        try:
            j = json.loads(line)
        except ValueError:
            continue
        t0 = time.time()
        try:
            torch.manual_seed(int(j.get("seed", 0)) & 0x7FFFFFFF)
            wavs, sr = m.generate_voice_design(text=j["text"], language="English", instruct=j["instruct"])
            tmp = j["out"] + ".tmp.wav"
            sf.write(tmp, wavs[0], sr)
            os.replace(tmp, j["out"])
            reply({"id": j["id"], "out": j["out"], "secs": round(time.time() - t0, 2)})
        except Exception as e:                    # one bad description must not kill the worker
            reply({"id": j.get("id"), "err": "%s: %s" % (type(e).__name__, e)})


if __name__ == "__main__":
    main()
