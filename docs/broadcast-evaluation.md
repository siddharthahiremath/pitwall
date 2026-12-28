# Reviewing Broadcast changes

Start with the stopped grid at noon, then follow the same 22 cars in motion. In direct light examine contact at all four wheels, the wing gaps, the sidepod openings and the shadow on the floor. Follow reflections as a barrier goes past. Finally check the entire wet pit sequence, including the first arrival, wheel exchange and release.

## Capture matched frames

Run locally with Chrome, Node and the Playwright package. Use a separate local directory for captures. The commands below assume two terminals in the repository root. In the first, serve the build being tested.

```sh
python3 -m http.server 8195 --bind 127.0.0.1 --directory static
```

In the second, extract the actual San Varo replay once. The grid and moving shots are adjacent chunks. The wet Harrowfield excerpt already ships in `static/fixtures/pit-replay.json`.

```sh
work=$(mktemp -d)
python3 tools_web/bake_pit_replay.py --grid --output "$work/grid.json"
python3 tools_web/bake_pit_replay.py --dry --output "$work/dry.json"

capture() {
  node tools_web/broadcast_capture.cjs --port=8195 --replay="$work/grid.json" \
    --out="$work/$1" --shots=grid,profile,pole,suspension,diffuser ${2:+"--match=$work/$2"}
  node tools_web/broadcast_capture.cjs --port=8195 --replay="$work/dry.json" \
    --out="$work/$1" --shots=trackside,pack,tcam,onboard,dusk --depth ${2:+"--match=$work/$2"}
  node tools_web/broadcast_capture.cjs --port=8195 --replay="$work/dry.json" \
    --out="$work/$1-motion" --shots=pack,tcam,trackside,dusk --frames=60 --width=1280 ${2:+"--match=$work/$2-motion"}
  node tools_web/broadcast_capture.cjs --port=8195 --out="$work/$1-motion" \
    --shots=night,storm --frames=60 --width=1280 ${2:+"--match=$work/$2-motion"}
  node tools_web/broadcast_capture.cjs --port=8195 --out="$work/$1-motion" \
    --angles='{"service":["auto",1,4,9.08]}' --shots=service --frames=101 --width=1280 ${2:+"--match=$work/$2-motion"}
  node tools_web/broadcast_capture.cjs --port=8195 --out="$work/$1-motion" \
    --angles='{"release":["auto",15,4,17.28]}' --shots=release --frames=150 --width=1280 ${2:+"--match=$work/$2-motion"}
}
capture before
# Change the served directory to the candidate build, keeping the same CLI and replay files.
capture after before
```

Each capture advances the local 3D loop at fixed simulation times and reads the canvas before the HUD. Camera positions, FOV and the shared clock are controlled on this test page only. The selected car, team colours, weather and tyre state come from the replay. The four inspection views around the stationary car use fixed camera stations. The moving TV views use the actual camera operator. The two T-cam presets select different cars on the same lap.

`--match` checks the replay, time, selected car, speed, car position, frame count, view, tier and resolution against the baseline metadata. Camera framing is allowed to change. Wind, particles and asynchronous assets can still differ. Compare movement at the recorded frame rate. These captures cannot measure real-time performance.

## Measure image differences

Use NumPy and OpenCV in a local Python environment. Supply comparable, HUD-free reference images. Compare shots of one type and one lighting condition at a time.

```sh
python3 tools_web/broadcast_metrics.py "$work/after/tcam.jpg" "$work/after/onboard.jpg" \
  --depth --reference /path/to/daylight-onboards/*.png --fit
python3 tools_web/broadcast_metrics.py "$work/after-motion/tcam" \
  --reference "$work/before-motion/tcam" --fps 30
```

The first command estimates a bounded display trim over 2,268 candidates. The result is a suggested change. Check skin, paint, black carbon, grass and lamps in the rendered output before adopting it. Signed depth comes from the temporal history before visor refraction and groups the visible car separately from its surroundings. Physical depth is unavailable for ordinary reference images. Flow is meaningful only on consecutive frames of a single uninterrupted shot.

For a feature comparison, use a trusted local DINOv2 checkout with the original ViT-L/14 weights, Pillow and PyTorch.

```sh
python3 tools_web/broadcast_features.py "$work/after/tcam.jpg" "$work/after/onboard.jpg" \
  --reference /path/to/daylight-onboards/*.png --repo /path/to/dinov2 --weights /path/to/dinov2_vitl14_pretrain.pth
```

Keep the global and six-region cosine distances separate. Compare them with variation between references, since liveries, composition and scenery influence both. Reserve other circuits until after tuning. `bake_pit_replay.py --validation ridgeway` and `--validation kaimana` take the same output argument. Kessling is now a regression case for gravel and barrier contacts. None of these distances estimates the probability that a viewer will mistake a simulation for a race.

## Measure live frame times

Run the following outside the capture session. Use the same hardware, power source, browser and background workload on both revisions.

```sh
for level in high low; do
  for weather in dry wet; do
    replay=
    if [ "$weather" = dry ]; then replay="--dry=$work/dry.json"; fi
    node tools_web/broadcast_bench.cjs 'http://127.0.0.1:8195/?broadcast=pit' \
      --mode=auto,tcam,tv --level="$level" --seconds=27 ${replay:+"$replay"}
  done
done
```

Report the rendered fps, p95 and p99 intervals, slowest rolling second, frames above 33.6 ms, minimum internal size and output size. Inspect the pit subset, worst frame and selected-car motion count. A 60 Hz cap can hide a performance change. A high average can hide a stall. Low on a fast machine exercises that tier's shaders and budget. Hardware claims still require measurements on the intended device.

For a human test, randomise matched real and simulated silent clips, hide the origins and keep the same crop, frame rate and codec. Use independent viewers who did not tune the renderer. Record answers and sample sizes by shot type, including dry daylight and stopped cars.
