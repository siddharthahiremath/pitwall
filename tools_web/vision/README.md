# Pitwall vs race photography

This offline check asks how often a small convolutional network can tell a
Director frame from an actual F1 race photograph. Lower balanced accuracy
and ROC AUC are better for the renderer. Chance is 50% and 0.50 respectively.
The classifier is a diagnostic. It never runs in the viewer.

For a live example, open `/?broadcast=director&light=day&hud=0` on the viewer.
The sample loops San Varo from the training split. It uses the real
Director with your viewport, frame rate and quality setting. Press H
to show the HUD. This link preserves your live HUD preference. The
sample holds the light at 14 UTC. Its exact cuts may differ from a
benchmark capture. To restore the checked-in fixture, copy the verified
`clips/2026-12-25-1630.json` to `static/fixtures/director-replay.json`.

## Inputs

| Partition | Photos | Real circuits | Photographers | Pitwall races | Director frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 214 | 9 | 16 | 18 | 990 |
| Development | 72 | 4 | 8 | 6 | 330 |
| Test | 85 | 4 | 9 | 6 | 330 |

* [manifest.json](manifest.json) credits every image with its author,
  title, licence, Commons page ID, thumbnail path and SHA-256. Open
  `https://commons.wikimedia.org/?curid=ID` with the numeric ID for the
  file page. Sources include the [2024 Dutch GP](https://commons.wikimedia.org/wiki/Category:2024_Dutch_Grand_Prix)
  and [2022 British GP](https://commons.wikimedia.org/wiki/Category:2022_British_Grand_Prix).
  The selection covers 38 Grands Prix. Race dates were checked against
  [Jolpica's F1 calendar](https://api.jolpi.ca/ergast/f1/2024/races.json).
  Race-day photos were screened for on-track action and near duplicates.
  A date alone cannot prove the precise session of every photograph.
* Respect the licence shown for each image, [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/),
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/),
  [CC BY-SA 2.0](https://creativecommons.org/licenses/by-sa/2.0/),
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) or
  [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
  The original photos stay outside the repo and the game. Only training
  inputs are centre-fitted to 16:9 and downsampled.
* Each dry daylight replay comes from a distinct procedural circuit in the
  public Pitwall archive. The harness replays telemetry at 20 Hz, warms
  the renderer, then saves the entire 960×540 High canvas once per second
  for 55 seconds. It hides the HUD, leaves the viewer selection empty
  and runs normal automatic direction. No hand-set poses, compositing,
  post-capture edits or prediction-based selection. The ordinary Pitwall
  liveries are used throughout.
* The primary **trackside** comparison uses every landed `tv` shot to
  match the viewpoint of the real photographers. The **all** comparison
  retrains on the full schedule. It also measures the mismatch between
  real trackside photography and onboard, pit or aerial footage.
  Neither score measures video continuity, audio, wet races or night.

## Reproduce

Use Python 3.12, Node 22, desktop Google Chrome with WebGL 2 and several GB
of temporary space. From the repo root, in a POSIX shell, run

```sh
V="$PWD/tools_web/vision"
B="$(mktemp -d)"
python3.12 -m venv "$B/env"
. "$B/env/bin/activate"
python -m pip install -r "$V/requirements.txt"
npm install --prefix "$B" playwright-core@1.61.1
export NODE_PATH="$B/node_modules"
mkdir "$B/previous"
git archive 3a3b57657bae66799f96dce162c0b9b05220a605 static | tar -x -C "$B/previous"
cd "$B"
python "$V/fetch.py" . > fit.txt
node "$V/capture.cjs" --root=previous --out=before $(cat fit.txt)
node "$V/capture.cjs" --control=previous --out=control --match=before $(cat fit.txt)
node "$V/capture.cjs" --out=after --match=before --compare-lenses $(cat fit.txt)
python "$V/train.py" --photos photos --captures before --out before-dev
python "$V/train.py" --photos photos --captures control --out control-dev
python "$V/train.py" --photos photos --captures after --out after-dev
python "$V/compare.py" before-dev/results.json control-dev/results.json
python "$V/compare.py" before-dev/results.json after-dev/results.json
```

Fetch reuses cached files and stops on a checksum mismatch. External
sources may disappear or be re-encoded. Keep the verified originals for
future runs. The local capture path intercepts the replay loader only to
supply the archive snapshots and a repeatable clock. It uses the production
render loop, simulation data, subject selection and camera operator.

`--match` checks the replay, tick, driver, car count, position, speed,
Director choice and actual shot. Omit `--compare-lenses` when no camera
logic changed. With it, the operator may use another fixed head or lens
at the same surveyed TV site. A changed preceding lens can affect the
suspension history of a distant car. At an onboard cut allow less than
0.5 mm mount travel and 0.1 px angular displacement. Other non-TV shots
retain their original pose tolerance.

The optional `--control=previous` run substitutes the previous renderer's
two camera functions, `trackside` and `tvFraming`, in the local module
response. This gives the new graphics the exact same Director lenses
and stations as the baseline. It requires strict pose matching. The
production viewer and the full update use no substitution.

### Reserved evaluation

Keep test inputs out of development. Freeze the renderer before running

```sh
python "$V/fetch.py" . --test > test.txt
node "$V/capture.cjs" --root=previous --out=before $(cat test.txt)
node "$V/capture.cjs" --control=previous --out=control --match=before $(cat test.txt)
node "$V/capture.cjs" --out=after --match=before --compare-lenses $(cat test.txt)
python "$V/train.py" --photos photos --captures control --final --out control-tv
for shots in tv all; do
  for rev in before after; do
    python "$V/train.py" --photos photos --captures "$rev" --shots "$shots" \
      --final --out "$rev-$shots"
  done
  python "$V/compare.py" "before-$shots/results.json" "after-$shots/results.json"
  python "$V/train.py" --photos photos --captures after --shots "$shots" \
    --final --fixed "before-$shots" --out "transfer-$shots"
done
python "$V/compare.py" before-tv/results.json control-tv/results.json
for rev in before after; do
  python "$V/train.py" --photos photos --captures "$rev" --width 384 \
    --final --out "$rev-384"
done
python "$V/compare.py" before-384/results.json after-384/results.json
python "$V/train.py" --photos photos --captures after --width 384 --final \
  --fixed before-384 --out transfer-384
```

The default device is CPU. Pass `--device mps` or `--device cuda` to
train on an available accelerator. Use the same device and graphics
settings for both revisions. Expect some variation across GPUs. Run
`python "$V/test_vision.py"` and `node --test "$V/capture.test.cjs"`
for the data and framing checks.

### Use saved weights

Score new captures without retraining. Substitute any training directory
containing its `results.json` and `seed-*.npz` files. Transfer directories
reuse the original checkpoints.

```sh
python "$V/predict.py" after-tv after/2026-12-25-1630/00960.png
python "$V/predict.py" after-tv --photos path/to/f1-photo.jpg
```

Each output line has the classifier logits for one image. A nonnegative
logit counts as one vote for Pitwall. Votes are useful for diagnosis and
are not calibrated probabilities. Keep the full 960×540 canvas for a
simulated frame. The optional `--photos` flag is for camera photographs.

## Interpretation

The 6,793-parameter network sees RGB only, downsampled to 192×108 with
area filtering. The additional 384×216 trackside run tests sensitivity
to edges and surface detail at twice the linear resolution. This follow-up
was added during development, before opening the test set. Both resolutions
use the entire canvas. Four convolutional blocks and global average pooling feed
one binary logit. Each batch contains 24 images of each class. Train from
scratch for 28 epochs with AdamW. There is no pretraining or augmentation.
Real circuits, events and photographers and simulated tracks stay in one
partition apiece. The test uses the same training set with five fresh
initialisations, excluding development images.

At a fixed probability threshold of 0.5, balanced accuracy averages real
and simulated recall. AUC measures ranking across all thresholds. Average
metrics across independent networks, without ensembling logits. The paired
bootstrap samples entire circuits within each class, keeping the same
resampled circuits for both renderers. With only four real test circuits
the intervals are indicative. Repeated frames of one race are correlated.

The frozen transfer check reuses the original weights. A detector can lose
calibration after a graphics change and still rank the images correctly.
Use the freshly trained scores to assess how much evidence remains. Camera
choice, livery, photographer processing and compression can all be useful
cues. Even chance performance here would only describe this detector and
this data.
