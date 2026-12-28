# Pitwall vs race photography

This offline check asks how often a small convolutional network can tell a
Director frame from an actual F1 race photograph. Lower balanced accuracy
and ROC AUC are better for the renderer. Chance is 50% and 0.50 respectively.
The classifier is a diagnostic. It never runs in the viewer.

For a live example, open `/?broadcast=director&light=day&hud=0` on the viewer.
The sample loops San Varo from the training split. It uses the real
Director with your viewport, frame rate and quality setting. Press H
or tap once to show the HUD. This link preserves your live HUD preference. The
sample holds the light at 14 UTC. Its exact cuts may differ from a
benchmark capture. To restore the checked-in fixture, copy the verified
`clips/2026-12-25-1630.json` to `static/fixtures/director-replay.json`.

## Historical held-out results

The previous build was `3a3b576` and the final graphics were frozen at
`069a7f4`. The primary comparison uses all 108 trackside shots from six
reserved races and 85 photographs from four reserved real circuits.
The full schedule uses all 330 shots from those same races. Each row
is the average of five freshly trained networks. Recall is the share
of each class identified correctly.

| Input and build | Balanced accuracy | AUC | Real recall | Sim recall |
| --- | ---: | ---: | ---: | ---: |
| Trackside 192×108, previous | 96.94% | 0.9989 | 93.9% | 100.0% |
| Trackside 192×108, updated with original cameras | 82.10% | 0.9353 | 70.1% | 94.1% |
| Trackside 192×108, updated | 70.95% | 0.7958 | 51.5% | 90.4% |
| Trackside 384×216, previous | 97.29% | 0.9995 | 94.6% | 100.0% |
| Trackside 384×216, updated | 75.57% | 0.8428 | 59.3% | 91.9% |
| All shots 192×108, previous | 95.65% | 0.9982 | 91.3% | 100.0% |
| All shots 192×108, updated | 70.86% | 0.8730 | 45.4% | 96.3% |

The primary reduction was 25.99 percentage points. The 95% paired
circuit bootstrap interval for the reduction was 17.37 to 30.24 points.
On the same camera poses and lenses, changing only the rendering reduced
accuracy by 14.85 points. The revised automatic cameras accounted for a
further 11.15 points in this comparison. All 1,650 sampled instants per
build retained their original car, shot type and timing. The primary
test still correctly flags about nine of every ten simulated frames
and mistakes nearly half the real photographs for renders.

On the full schedule the retrained networks flagged 98.5% of the 40
forward onboard shots and 99.7% of the 76 rear shots, averaged across
seeds. The reference photos are trackside. Recognising a camera angle
would be enough to get many of these right, so this does not establish
how well an onboard detector would do against real onboard footage.

Reusing the **old** detectors on the revised frames gives 48.14% (AUC 0.5342)
for trackside at 192, 48.22% (AUC 0.5700) at 384 and 50.37% (AUC 0.6488)
on the full schedule. These transfer results measure how far the images
moved from the previous build. The retrained results above are a better
test of the cues that remain.

[benchmarks.json](benchmarks.json) records the seeds, input digests,
per-seed scores, paired changes and circuit intervals. Training used
PyTorch on Apple MPS. All photographs and network weights stay outside
the viewer.

## Inputs

| Partition | Photos | Real circuits | Photographers | Pitwall races | Director frames |
| --- | ---: | ---: | ---: | ---: | ---: |
| Train | 201 | 9 | 16 | 18 | 990 |
| Development | 70 | 4 | 8 | 6 | 330 |
| Test | 85 | 4 | 9 | 6 | 330 |
| Independent test | 91 | 9 | 25 | 10 | 550 |

The default photo review keeps the first Commons page for each identified
Flickr exposure. Different crops of one exposure have different filenames
and file hashes. Matching the source ID removes 12 extra training crops,
two development crops and one independent test crop. The training set
also excludes [a parade of miniature cars](https://commons.wikimedia.org/?curid=198665136).
This check uses only source metadata. It preserves the split assignments,
all Director frames and the original 85 test photos. A shared exposure
across splits fails validation.

The manifests retain all credits and hashes. To reproduce the historical
tables and JSON files, pass `--legacy-photos` to the fetch, train, diagnose
and reference control scripts. New runs record `photo_review` in their
results. Transfer, comparison and independent evaluation require a matching
selection.

* [manifest.json](manifest.json) credits every image with its author,
  title, licence, Commons page ID, thumbnail path and SHA-256. Open
  `https://commons.wikimedia.org/?curid=ID` with the numeric ID for the
  file page. Sources include the [2024 Dutch GP](https://commons.wikimedia.org/wiki/Category:2024_Dutch_Grand_Prix)
  and [2022 British GP](https://commons.wikimedia.org/wiki/Category:2022_British_Grand_Prix).
  The main set covers 38 Grands Prix. Race dates were checked against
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

## What changed in the images

The old broadcast had lifted blacks, muted paint, soft track detail and
a large amount of green in the frame. These were useful clues even when
the cars were too small to read the liveries. More than 50 development
variants tested changes to materials, lighting, cameras and the circuit.
The viewer now keeps fast-moving car edges separate from the panning
background, shades the tyres and bodywork under the same daylight as the
road, and varies the wear and paint on the asphalt and verges. The
Director can use a tighter lens or a different head at its chosen site.

These descriptive statistics cover all 286 photos and 458 trackside frames
in training and development. Each image has equal weight. They describe
the entire frame at 192×108. They do not measure the car in isolation or
establish which feature the classifier used.

| Measurement | Photos | Previous | Updated |
| --- | ---: | ---: | ---: |
| Mean luma | 117.04 | 104.24 | 119.13 |
| Within-frame luma standard deviation | 46.20 | 41.00 | 45.23 |
| Dark pixels | 4.45% | 0.06% | 3.35% |
| Strong colour | 13.87% | 1.43% | 13.33% |
| Green-dominant pixels | 6.84% | 31.81% | 12.11% |
| Fine detail | 8.49 | 5.49 | 7.70 |

Luma uses the Rec. 709 weights on 8-bit sRGB channels. Dark means luma
below 20. Strong colour means a difference over 64 between the highest
and lowest channels. Green must exceed red by more than 3 and blue by
more than 8. Detail is the mean absolute difference between luma and
a Gaussian blur of that luma (5×5, σ = 1 px). Texture, sharpness,
photographic noise and motion all affect that measure.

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
python "$V/diagnose.py" photos before after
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

Use `--check-detail` on the current build to check the selected car on
every trackside and roll-hoop tick, including the gaps between saved
frames. It stops on a missing close mesh or missing aero detail. For
example, the Glenmarra helicopter cuts to a tight Ferrari at six seconds.

```sh
node "$V/capture.cjs" --check-detail --out=cuts --sequence=5.9-6.2 clips/2026-12-23-1030.json
```

`--match` checks the replay, tick, driver, car count, position, speed,
Director choice and actual shot. Omit `--compare-lenses` when no camera
logic changed. With it, the operator may use another fixed head or lens
at the same surveyed TV site. The forward camera also has two documented
changes from the old 55.8° lens. The standard barrel is now 48.1° and
the short-mirror profile uses a 52.1° lens. For these changes the
check removes the known local sightline rotation from both poses before
comparing the mount. It rejects arbitrary focal lengths or aim changes.
A preceding cut can affect the suspension history of a distant car.
Onboard shots allow less than 0.5 mm mount travel and 0.1 px angular
displacement. Other non-TV shots retain their original pose tolerance.

The optional `--control=previous` run substitutes the previous renderer's
camera functions `trackside`, `tvFraming` and `onCar` in local module
responses. This gives the new graphics the exact same Director lenses
and stations as the baseline. It requires strict pose matching. The
production viewer and the full update use no substitution.

For trackside shots, the capture records the actual shutter interval
in seconds, focus distance and gate height in metres, and the radius
of the defocus disc at infinity in output pixels. These fields let you
check the lens at each point in a zoom. The classifier only sees RGB.

### Use a deeper classifier

The separate `--residual` run fits 1,367,521 parameters from scratch.
Each of four stages starts with a stride-two convolution, then adds
two more convolutions on a residual path. Stage widths are 32, 64, 128
and 192. The input, splits, batch composition, training schedule and
decision threshold stay the same. Use a fresh output directory. For
the four-layer model, `--scale 3` and `--scale 6` instead test width
at 56,665 and 222,193 parameters. Keep results separate for each model.

```sh
python "$V/train.py" --photos masters --originals --captures after --grid stock \
    --residual --width 192 --out deep-dev
```

Pass `--residual` to the reference control or either held-out evaluation
to test that architecture there too. The prediction tool reads the
architecture from the weights directory's `results.json`.

### Check how the photo source affects the classifier

The Commons thumbnails and the full uploads have different fine detail.
We repeated the control on the reviewed list. Each of 201 training
and 70 development photos supplies two examples. Both
versions stay on the same side of the split. One is the usual thumbnail.
The other is the full upload, centre-cropped to 16∶9 and reduced by pixel
area to the 960×540 canvas size. Both then pass through the usual input
resize. The task here is to tell the two sources apart.

| Input | Parameters | Balanced accuracy | AUC | Correctly ordered pairs |
| --- | ---: | ---: | ---: | ---: |
| 192×108 | 6,793 | 52.14% | 0.5463 | 94.29% |
| 192×108 | 56,665 | 50.24% | 0.5217 | 88.57% |
| 192×108 | 222,193 | 51.43% | 0.5263 | 97.62% |
| 192×108 | 1,367,521 | 50.24% | 0.5063 | 69.52% |
| 384×216 | 6,793 | 69.52% | 0.8042 | 100.00% |
| 384×216 | 56,665 | 61.90% | 0.7239 | 100.00% |
| 384×216 | 222,193 | 68.81% | 0.7801 | 100.00% |
| 384×216 | 1,367,521 | 72.86% | 0.8014 | 100.00% |

The last column counts pairs where the thumbnail scores higher than
its own source. Comparing a picture to itself removes scene variation,
so that number can be high even when a single decision threshold works
poorly across different races. Both the [four-layer classifiers](reference_results.json)
and the [residual classifier](reference_residual.json) used 28 epochs
and seeds 13, 43 and 71. These scores measure sensitivity
to the photo pipeline. They cannot be subtracted from the real versus
simulated scores. The [earlier controls](https://github.com/siddharthahiremath/pitwall/tree/6f63d03e019d67d3cfed6b4eb18aedca606354c3/tools_web/vision)
used 214 training and 72 development photos. In particular, the
384-pixel residual control changed from 51.85% to 72.86%. This sensitivity
to the training selection calls for caution with any single run.

To repeat this check after fetching the standard development inputs,
allow about 3 GB for the [original uploads](originals.json). The following
commands use Apple MPS. Omit `--device mps` for CPU training.

```sh
python "$V/fetch.py" . --originals
python "$V/reference_control.py" . reference_results.json --device mps --scales 1 3 6
python "$V/reference_control.py" . reference_residual.json --device mps --residual
```

For a second real versus simulated run, point `train.py` at
`--originals --photos masters` and use a separate output directory.
Keep the Director files identical. The control changes only the source
of the reference photos. No capture undergoes JPEG encoding. Pass
`--originals` to `fetch.py` for each reserved split when evaluating it.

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

### Repeat with Pitwall teams and independent circuits

Use this workflow in a separate working directory after freezing the
renderer. It uses original uploads, the reviewed selection and all
scheduled trackside shots. The second evaluation holds back nine more
real circuits and ten more replay circuits. Both evaluations use the
same five sets of weights for each architecture and input width.

```sh
python "$V/fetch.py" . --originals > development.txt
python "$V/fetch.py" . --originals --test > test.txt
python "$V/fetch.py" . --originals --external > independent.txt
node "$V/capture.cjs" --check-detail --out=stock $(cat development.txt test.txt independent.txt)
for width in 192 384; do
  for model in 1 3 6 residual; do
    if [ "$model" = residual ]; then
      set -- --residual
    else
      set -- --scale "$model"
    fi
    out="stock-$width-$model"
    python "$V/train.py" --photos masters --originals --captures stock --grid stock \
      --width "$width" "$@" --final --out "$out"
    python "$V/train.py" --photos masters --originals --captures stock --grid stock \
      --width "$width" "$@" --final --external "$out" --out "$out-independent"
  done
done
```

Use the same options for both evaluations. The second run verifies the
training inputs, seed list, architecture, selection and checkpoint hashes.
It reads the saved models without fitting them again. It writes predictions
into its own directory. For an all-camera check, add `--shots all` to both
commands and choose a new output directory.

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

Each new fit records the SHA-256 of its weights alongside its seed in
`results.json`. The independent test requires these values and checks the
files before scoring. Use the original training directory for `predict.py`.
It also supports older runs that predate these per-model checksums.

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

## Viewer checks

On an Apple M4 Max with Chrome, an uncapped 1920×1080 browser viewport
and 22 cars, an eight-second sample per mode produced the following
average frames per second. These are local throughput measurements.
The viewer can adjust render resolution. Low used a 1536×864 canvas
and High used 1920×1080 output with internal resolution as low as
1728×972. The manually selected modes below are separate performance
checks and contributed no images to the network.

| Sample | Director | Trackside | Forward onboard | Cockpit |
| --- | ---: | ---: | ---: | ---: |
| San Varo, daylight, High | 122.6 | 71.9 | 101.4 | 109.3 |
| Harrowfield, wet night, Low | 150.0 | 143.2 | 141.6 | 147.4 |

One wet automatic replay frame took 970 ms during concurrent testing.
In two isolated 29-second repeats covering the full wet sequence,
the longest frames took 41.9 ms and 38.3 ms. The pause did not recur.
Its cause remains unconfirmed.

The CPU recheck of the 35 saved models reproduced all 8,975 per-image
decisions. The camera comparison verified the PNG digests of all 4,950
captures. The seven simulation scenarios gave byte-identical trajectory
records on both branches, including the existing `pit_once` mismatch
against the stored golden file.
