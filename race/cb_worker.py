"""Chatterbox worker for race/voice.py. Run with the separate venv (data/tts/venv-cb), never in the server's own interpreter:

    data/tts/venv-cb/Scripts/python.exe race/cb_worker.py <work dir>

Talks JSON lines over stdin/stdout, nothing leaves the machine:
  in : {"id", "text", "ref": path of a reference wav (made by Kokoro, never a real person), "exag", "cfg", "temp", "seed"}
  out: {"ready": 1, "device", "sr"} once, then {"id", "out": path of a 24 kHz mono wav, "secs"} or {"id", "err"}
"""
import json
import os
import sys
import time

real_out = sys.stdout
sys.stdout = sys.stderr                           # libraries print progress bars: keep stdout for the protocol only


def reply(obj):
    real_out.write(json.dumps(obj) + "\n")
    real_out.flush()


def main():
    work = sys.argv[1]
    os.makedirs(work, exist_ok=True)
    os.environ.setdefault("HF_HOME", os.path.join(os.path.dirname(os.path.abspath(work)), "hf"))
    import numpy as np
    import soundfile as sf
    import torch
    from chatterbox.tts import ChatterboxTTS, Conditionals
    dev = "cuda" if torch.cuda.is_available() else "cpu"
    m = ChatterboxTTS.from_pretrained(device=dev)
    conds = {}
    cap = {"n": 1000}
    inner = m.t3.inference

    def capped(*a, **k):                      # Chatterbox sometimes never emits its end token: stop it by the text length
        k["max_new_tokens"] = cap["n"]
        return inner(*a, **k)
    m.t3.inference = capped
    reply({"ready": 1, "device": dev, "sr": m.sr})
    for line in sys.stdin:
        try:
            j = json.loads(line)
        except ValueError:
            continue
        t0 = time.time()
        try:
            ref = j["ref"]
            if ref not in conds:
                m.prepare_conditionals(ref, exaggeration=float(j.get("exag", 0.5)))
                conds[ref] = m.conds
                if len(conds) > 40:
                    conds.pop(next(iter(conds)))
            m.conds = conds[ref]
            cap["n"] = int(min(1000, 16 * len(j["text"].split()) + 45))      # ~25 tokens/s of speech, a word is ~0.4 s
            torch.manual_seed(int(j.get("seed", 0)) & 0x7FFFFFFF)
            wav = m.generate(j["text"], exaggeration=float(j.get("exag", 0.5)), cfg_weight=float(j.get("cfg", 0.4)),
                             temperature=float(j.get("temp", 0.8)))
            y = wav.squeeze().detach().cpu().numpy().astype(np.float32)
            out = os.path.join(work, "cb_%s.wav" % j["id"])
            sf.write(out, y, m.sr)
            reply({"id": j["id"], "out": out, "secs": round(time.time() - t0, 3)})
        except Exception as e:                    # one bad line must not kill the worker
            reply({"id": j.get("id"), "err": "%s: %s" % (type(e).__name__, e)})


if __name__ == "__main__":
    main()
