"""Short-lived Time Trial broadcasts, shared between the race server and its solo worker."""
import json
import os
import tempfile

# Only public car telemetry crosses into the viewer. No source, setup or bot logs.
FIELDS = ("x", "y", "h", "s", "dist", "v", "thr", "brk", "str", "drs", "st", "tyre", "wear",
          "bat", "ers", "dmg", "slide", "slip", "glat", "glong", "temps", "battery_temp", "api")


class Broadcast:
    """The parent holds this directory until the last reader releases an evicted run."""
    def __init__(self, team, kind):
        self.team = team
        self.kind = kind
        self.directory = tempfile.TemporaryDirectory(prefix="pitwall-trial-")
        self.status = "queued"

    def read(self, chunk):
        status = self.status
        result = {"status": status, "team": self.team, "type": self.kind, "frames": [], "next": chunk}

        def load(name):
            try:
                with open(os.path.join(self.directory.name, name + ".json")) as f:
                    return json.load(f)
            except FileNotFoundError:
                return None

        if chunk == 0:
            result["header"] = load("header")
            if not result["header"]:
                return result
        # A fast bot can finish before the viewer opens. Bound each catch-up response.
        for i in range(chunk, chunk + 8):
            batch = load(str(i))
            if batch is None:
                result["done"] = status == "finished"
                break
            result["frames"].extend(batch)
            result["next"] += 1
        return result


class Recorder:
    """Publish complete chunks atomically, without pacing or pausing the physics loop."""
    def __init__(self, directory, save, header):
        self.directory = directory
        self.save = save
        self.frames = []
        self.index = 0
        self.write("header", header)

    def write(self, name, data):
        try:
            self.save(os.path.join(self.directory, name + ".json"), data)
        except OSError:
            # A failed recording must not invalidate a scored run.
            self.directory = None

    def add(self, sim, laps, elapsed, bad):
        if not self.directory:
            return
        c = sim._snapshot(0)["cars"][0]  # snapshot() caches by wall time, but the worker runs faster
        frame = {k: c[k] for k in FIELDS}
        frame.update(t=round(sim.t, 3), times=list(laps), lt=elapsed, invalid=bad)
        self.frames.append(frame)
        if len(self.frames) >= 25:
            self.flush()

    def flush(self):
        if self.directory and self.frames:
            self.write(str(self.index), self.frames)
            self.frames = []
            self.index += 1
