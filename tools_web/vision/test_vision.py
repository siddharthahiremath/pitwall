"""Offline integrity checks. Run here using the benchmark virtual environment."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest

import cv2
import numpy as np

import compare
import diagnose
import fetch
import photo_index
import predict
import reference_control
import train


class Verification(unittest.TestCase):
    def setUp(self):
        self.index = json.loads((train.HERE / "manifest.json").read_text())

    def test_pixel_statistics(self):
        rgb = np.zeros((108, 192, 3), dtype=np.uint8)
        black = diagnose.measurements(rgb)
        self.assertEqual(black["detail"], 0)
        self.assertEqual(black["dark_fraction"], 1)
        self.assertEqual(black["green_fraction"], 0)
        # Alternating stripes expose uint8 wraparound in channel differences.
        rgb[:, ::2, 0] = 255
        rgb[:, 1::2, 1] = 160
        stripes = diagnose.measurements(rgb)
        self.assertEqual(stripes["green_fraction"], 0.5)
        self.assertEqual(stripes["colourful_fraction"], 1)
        self.assertGreater(stripes["detail"], 0)

    def test_saved_detector(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            config = dict(fixed=False, scale=1, width=192, seeds=[dict(seed=7), dict(seed=9)])
            (folder / "results.json").write_text(json.dumps(config))
            frame = folder / "canvas.png"
            cv2.imwrite(str(frame), np.full((540, 960, 3), 117, np.uint8))
            for n, score in [(7, -1.), (9, 0.5)]:
                model = train.network()
                head = model[-1].state_dict()
                head["weight"].zero_()
                head["bias"].fill_(score)
                state = model.state_dict()
                np.savez(folder / f"seed-{n}.npz", **{k: v.numpy() for k, v in state.items()})
            result, = predict.classify(folder, [frame])
            self.assertEqual(result["sim_votes"], 1)
            self.assertEqual(result["logits"], {7: -1., 9: 0.5})
            cv2.imwrite(str(frame), np.full((580, 960, 3), 117, np.uint8))
            with self.assertRaisesRegex(ValueError, "960x540"):
                list(predict.classify(folder, [frame]))
            self.assertEqual(len(list(predict.classify(folder, [frame], photos=True))), 1)
            for record in config["seeds"]:
                path = folder / f"seed-{record['seed']}.npz"
                record["weights_sha256"] = hashlib.sha256(path.read_bytes()).hexdigest()
            (folder / "results.json").write_text(json.dumps(config))
            self.assertEqual(next(predict.classify(folder, [frame], True))["sim_votes"], 1)
            # A valid model of exactly the same size, from the wrong fit.
            (folder / "seed-9.npz").write_bytes((folder / "seed-7.npz").read_bytes())
            with self.assertRaisesRegex(ValueError, "Checkpoint checksum"):
                list(predict.classify(folder, [frame], photos=True))

    def test_manifest(self):
        train.check_manifest(self.index)
        for key, fields in (("photos", ("track", "race", "id", "by", "sha256")),
                            ("clips", ("track", "seed", "race", "sha256"))):
            for field in fields:
                changed = copy.deepcopy(self.index)
                first = changed[key][0]
                other = next(x for x in changed[key] if x["split"] != first["split"])
                other[field] = first[field]
                with self.assertRaises(ValueError):
                    train.check_manifest(changed)

    def test_source_exposure_review(self):
        extra = json.loads((train.HERE / "external.json").read_text())
        for index, evaluation in [(self.index, 85), (train.external_index(self.index, extra), 91)]:
            original = copy.deepcopy(index)
            clean = photo_index.review(index)
            self.assertEqual(original, index)
            self.assertEqual(clean, photo_index.review(clean))
            self.assertEqual(clean["clips"], index["clips"])
            rows = clean["photos"]
            self.assertEqual([sum(r["split"] == s for r in rows) for s in ("train", "dev", "test")],
                             [201, 70, evaluation])
            sources = [photo_index.source_id(r) for r in rows if photo_index.source_id(r)]
            self.assertEqual(len(sources), len(set(sources)))
            ids = {r["id"] for r in rows}
            self.assertTrue({125594086, 120717888, 79899058} <= ids)
            self.assertFalse({198665136, 128994423, 121141840, 128994376, 202303918} & ids)
            index["photos"].reverse()
            self.assertEqual({r["id"] for r in photo_index.review(index)["photos"]}, ids)

    def test_crop_cannot_cross_splits(self):
        # Treat source identity independently of Commons ID and file hashes.
        original = next(p for p in self.index["photos"] if p["id"] == 125594086)
        other = next(p for p in self.index["photos"] if p["split"] == "dev")
        other["title"] = original["title"].removesuffix(".jpg") + " (cropped).jpg"
        with self.assertRaisesRegex(ValueError, "source photograph"):
            train.check_manifest(self.index)
        with self.assertRaisesRegex(ValueError, "source photograph"):
            photo_index.review(self.index)
        reviewed = {"photo_review": photo_index.REVIEW}
        for a, b in [(reviewed, {}), ({}, reviewed)]:
            with self.assertRaisesRegex(ValueError, "photo selections"):
                train.check_references(a, b)
            with self.assertRaisesRegex(ValueError, "photo selections"):
                compare.compare(a, b)

    def test_original_sources(self):
        extra = json.loads((train.HERE / "external.json").read_text())
        photos = self.index["photos"] + extra["photos"]
        ledger = json.loads((train.HERE / "originals.json").read_text())
        self.assertEqual(set(ledger), {str(p["id"]) for p in photos})
        self.assertEqual(len(set(ledger.values())), len(photos))
        for photo in photos:
            self.assertRegex(ledger[str(photo["id"])], r"^[0-9a-f]{64}$")
            self.assertRegex(fetch.original_url(photo["path"]),
                             r"^https://upload\.wikimedia\.org/wikipedia/commons/[a-f0-9]/[a-f0-9]{2}/[^/]+$")
        with self.assertRaises(ValueError):
            fetch.original_url("https://example.org/wikipedia/commons/thumb/a/ab/a.jpg/1px-a.jpg")
        train.check_references({}, {"references": "thumbnails"})
        original = {"references": "originals"}
        train.check_references(original, original)
        for a, b in [(original, {}), ({}, original)]:
            with self.assertRaisesRegex(ValueError, "photo sources"):
                train.check_references(a, b)

    def test_external_set(self):
        extra = json.loads((train.HERE / "external.json").read_text())
        second = train.external_index(self.index, extra)
        for key, expected in (("photos", 92), ("clips", 10)):
            self.assertEqual(len(extra[key]), expected)
            self.assertEqual([r for r in second[key] if r["split"] == "test"], extra[key])
            self.assertEqual([r for r in second[key] if r["split"] == "train"],
                             [r for r in self.index[key] if r["split"] == "train"])
        for key, field in (("photos", "by"), ("photos", "track"), ("clips", "seed")):
            changed = copy.deepcopy(extra)
            # An overlap with the old test is just as invalid as train leakage.
            changed[key][0][field] = next(r[field] for r in self.index[key] if r["split"] == "test")
            with self.assertRaises(ValueError):
                train.external_index(self.index, changed)
        extra["photos"][0]["split"] = "train"
        with self.assertRaises(ValueError):
            train.external_index(self.index, extra)

    def test_paint_grid(self):
        field = [[i, f"team{i//2}"] for i in range(22)]
        self.assertEqual(train.paint_grid(None), "stock")
        self.assertEqual(train.paint_grid(field), "gp")
        for invalid in ([], field[:20], field[:21] + [field[0]], field[:21] + [[21, "unknown"]],
                        field[:21] + [[21, None]]):
            with self.assertRaises(ValueError):
                train.paint_grid(invalid)

    def test_published_comparison(self):
        runs = json.loads((train.HERE / "benchmarks.json").read_text())
        digest = hashlib.sha256((train.HERE / "manifest.json").read_bytes()).hexdigest()
        # Both resolutions use the same source frames, including each
        # photograph and the complete set of automatic camera decisions.
        lo, hi = runs["trackside"], runs["trackside_384"]
        self.assertEqual(lo["director_sha256"], hi["director_sha256"])
        for name in ("before", "after", "transfer"):
            self.assertEqual(lo["input_hashes"][name], hi["input_hashes"][name])
        for run in runs.values():
            self.assertEqual(run["manifest_sha256"], digest)
            self.assertEqual(run["paired"]["seeds"], list(train.FINAL_SEEDS))
            files = run["input_hashes"]
            self.assertEqual(files["transfer"]["training_sha256"], files["before"]["training_sha256"])
            self.assertEqual(files["transfer"]["evaluation_sha256"], files["after"]["evaluation_sha256"])
            for side in ("before", "after"):
                scores = run["scores"][side]
                self.assertEqual(len(scores), len(train.FINAL_SEEDS))
                for metric, values in run["paired"]["metrics"].items():
                    self.assertAlmostEqual(np.mean([s[metric] for s in scores]), values[side]["mean"])

    def test_capture_integrity(self):
        clip = next(x for x in self.index["clips"] if x["split"] == "train")
        race = clip["race"]
        seed = int.from_bytes(hashlib.sha256(race.encode()).digest()[:4], "little")
        index = dict(clips=[clip], photos=[])
        h = dict(track=clip["track"], race=race, chunk=clip["chunk"], trackId=f"gen-{clip['seed']}",
                 replay=clip["sha256"], width=960, height=540, fps=20, every=1, seconds=55, seed=seed,
                 epoch=1717232400000 + seed % 25200000)
        rows = [dict(index=i, file=f"{i:05d}.png", mode="auto", locked=None, driver=8, cars=22,
                     choice="tv", time=4+i/20, target=[3, 5], speed=70, eye=[0, 1, 2],
                     canvas=[960, 540], scene=[960, 540], shot="tv" if i % 40 else "heli", sha256="a"*64)
                for i in range(20, 1101, 20)]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / race).mkdir()

            def read(frames, shots="tv"):
                (root / race / "frames.json").write_text(json.dumps(dict(manifest=h, frames=frames)))
                return train.dataset(index, root, root, "dev", shots)

            self.assertEqual(len(read(rows)), 28)
            self.assertEqual(len(read(rows, "all")), 55)
            changed = [{**rows[0], "sha256": "b"*64}]+rows[1:]
            self.assertNotEqual(train.input_digest(read(rows)), train.input_digest(read(changed)))
            signature = train.director_digest(read(rows))
            self.assertEqual(signature, train.director_digest(read(changed)))
            self.assertNotEqual(signature, train.director_digest(read([{**rows[0], "driver": 7}]+rows[1:])))
            # A telephoto head still belongs to its surveyed station.
            lens = {**rows[0], "site": rows[0]["eye"], "eye": [8, 10, 16]}
            self.assertEqual(signature, train.director_digest(read([lens]+rows[1:])))
            with self.assertRaises(ValueError):
                read(rows[1:])
            for change in [dict(locked=8), dict(mode="tv"), dict(driver=None), dict(scene=[640, 360]),
                           dict(file="crop.png"), dict(cars=1), dict(index=41), dict(sha256="")]:
                with self.assertRaises(ValueError):
                    read(rows[:1]+[{**rows[1], **change}]+rows[2:])  # Check even non-TV shots.
            h["epoch"] += 30000
            with self.assertRaises(ValueError):
                read(rows)

    def test_whole_canvas(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "frame.png"
            rgb = np.zeros((540, 960, 3), dtype=np.uint8)
            rgb[:5, :5] = [92, 110, 17]
            rgb[-5:, -5:] = [180, 117, 93]
            self.assertTrue(cv2.imwrite(str(path), rgb[:, :, ::-1]))
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            frame = train.Frame("f", "t", "train", 1, path, "tv", digest)
            x = train.pixels(frame)
            self.assertEqual(x.shape, (108, 192, 3))
            np.testing.assert_array_equal(x[0, 0], rgb[0, 0])
            np.testing.assert_array_equal(x[-1, -1], rgb[-1, -1])
            path.write_bytes(b"changed")
            with self.assertRaises(ValueError):
                train.pixels(frame)

    def test_original_source_preserves_pairing(self):
        photo = next(r for r in self.index["photos"] if r["split"] == "train")
        key = str(photo["id"])
        index = dict(photos=[photo], clips=[])
        self.assertTrue(fetch.original_url(photo["path"]).endswith(photo["path"].split("/")[-2]))
        with self.assertRaises(ValueError):
            fetch.original_url("https://example.org/file.jpg")
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            path = root / f"{key}.jpg"
            bgr = np.random.default_rng(9).integers(0, 256, (842, 1352, 3), dtype=np.uint8)
            self.assertTrue(cv2.imwrite(str(path), bgr))
            digest = hashlib.sha256(path.read_bytes()).hexdigest()
            for hashes in (None, {}, {key: "0"*64}):
                with self.assertRaises(ValueError):
                    train.dataset(index, root, None, "dev", "tv", originals=hashes)
            row, = train.dataset(index, root, None, "dev", "tv", originals={key: digest})
            self.assertEqual((row.key, row.split, row.shot, row.sim), (key, "train", "original", 0))
            centre = cv2.imread(str(path))[41:801]
            area = cv2.resize(centre, (960, 540), interpolation=cv2.INTER_AREA)
            expected = cv2.resize(area, (384, 216), interpolation=cv2.INTER_AREA)
            np.testing.assert_array_equal(train.pixels(row, 384), expected[:, :, ::-1])
            thumbnail = train.Frame(key, row.venue, "train", 0, path)
            _, labels = reference_control.pairs([row, thumbnail], "train", 192, "cpu")
            np.testing.assert_array_equal(labels, [0, 1])

    def test_residual_checkpoints(self):
        torch = train.torch
        torch.set_num_threads(2)
        with self.assertRaises(ValueError):
            train.network(3, residual=True)
        for a, b in [({}, {"residual": True}), ({"residual": True}, {})]:
            with self.assertRaises(ValueError):
                train.check_references(a, b)
            with self.assertRaises(ValueError):
                compare.compare(a, b)
        with tempfile.TemporaryDirectory() as directory:
            # One tiny fit checks train, evaluation and the portable
            # checkpoint on the same code path used for both holdouts.
            x = torch.linspace(-1, 1, 4*3*18*32).reshape(4, 3, 18, 32)
            model = train.fit(x, np.array([0, 0, 1, 1]), 43, 1, residual=True)
            self.assertEqual(sum(p.numel() for p in model.parameters()), 1367521)
            path = Path(directory, "example.npz")
            np.savez(path, **{k: v.numpy() for k, v in model.state_dict().items()})
            restored = train.restore_model(path, residual=True)
            scores = train.predict(restored, x)
            self.assertEqual(scores.shape, (4,))
            self.assertTrue(np.isfinite(scores).all())
            np.testing.assert_allclose(scores, train.predict(model, x), rtol=1e-4, atol=1e-6)

    def test_published_photo_controls(self):
        # Verify membership from the ledgers, without downloading any images.
        ledger = json.loads((train.HERE / "originals.json").read_text())
        rows = [p for p in photo_index.review(self.index)["photos"] if p["split"] in ("train", "dev")]

        def digest(master):
            return train.input_digest([
                train.Frame(str(p["id"]), p["track"], p["split"], 0, Path(),
                            sha256=ledger[str(p["id"])] if master else p["sha256"])
                for p in rows])

        for file, residual in (("reference_results.json", False), ("reference_residual.json", True)):
            report = json.loads((train.HERE / file).read_text())
            self.assertEqual(report.get("residual", False), residual)
            self.assertEqual(report["photo_review"], photo_index.REVIEW)
            self.assertEqual(report["uploads_sha256"], digest(True))
            self.assertEqual(report["thumbnails_sha256"], digest(False))
            for split in ("train", "dev"):
                self.assertEqual(report[split + "_pairs"], sum(p["split"] == split for p in rows))
            self.assertEqual(report["epochs"], 28)
            scales = [1] if residual else [1, 3, 6]
            self.assertCountEqual([(r["width"], r["scale"]) for r in report["runs"]],
                                  [(w, s) for w in (192, 384) for s in scales])
            for run in report["runs"]:
                model = train.network(run["scale"], residual=residual)
                self.assertEqual(run["parameters"], sum(p.numel() for p in model.parameters()))
                self.assertEqual(tuple(r["seed"] for r in run["seeds"]), train.SEEDS)
                for metric, value in run["mean"].items():
                    scores = [r["evaluation"][metric] for r in run["seeds"]]
                    self.assertAlmostEqual(value, np.mean(scores))

    def test_fit_is_balanced(self):
        self.assertEqual(sum(p.numel() for p in train.network().parameters()), 6793)
        self.assertEqual(sum(p.numel() for p in train.network(3).parameters()), 56665)
        y = np.repeat([0, 1], [5, 37])
        indices = train.batches(y, np.random.default_rng(123), half=4)
        self.assertEqual(set(indices.ravel()), set(range(len(y))))
        self.assertTrue(np.all(y[indices].sum(axis=1) == 4))
        self.assertEqual(train.metrics(y, np.zeros_like(y))["balanced_accuracy"], 0.5)
        self.assertEqual(train.metrics(y, y-0.5)["auc"], 1.0)

    def test_paired_comparison(self):
        rows = [dict(key=str(i), sim=i//2, venue=str(i), split="dev", shot="tv" if i//2 else "photo",
                     selection=[i] if i//2 else [], sha256="a"*64, logits=[i-1.5]) for i in range(4)]
        run = dict(manifest_sha256="a", director_sha256="b", parameters=6793, width=192, scale=1,
                   scenes="tv", epochs=28, counts={}, seeds=[{"seed": 7}], predictions=rows, split="dev")
        other = copy.deepcopy(run)
        other["predictions"][3]["sha256"] = "b"*64
        self.assertEqual(compare.compare(run, other, 16)["metrics"]["auc"]["delta"]["mean"], 0)
        for idx, change in [(0, {"sha256": "b"*64}), (3, {"selection": [4]}), (1, {"logits": []})]:
            invalid = copy.deepcopy(other)
            invalid["predictions"][idx].update(change)
            with self.assertRaises(ValueError):
                compare.compare(run, invalid, 16)

    def test_circuits_resampled_together(self):
        w = compare.circuit_weights(["a", "b", "a"], 300, np.random.default_rng(4))
        np.testing.assert_array_equal(w[:, 0], w[:, 2])
        np.testing.assert_allclose(w.sum(axis=1), 1)
        y, scores = [0, 0, 0, 1, 1], np.array([[-1, -2, 0, 1, 0], [2, 3, -1, -1, 5]])
        rows = [dict(sim=c, logits=scores[:, i].tolist()) for i, c in enumerate(y)]
        # Uniform per-frame estimates agree with sklearn, including ties.
        result = compare.estimates(rows, w, np.full((301, 2), 0.5))
        for key in result:
            self.assertAlmostEqual(result[key][0], np.mean([train.metrics(y, s)[key] for s in scores]))


if __name__ == "__main__":
    unittest.main()
