"""Lock v1 example trajectories to the Classic practice baseline, including control cadence and DRS rules."""
import json

import pytest

from tests.golden.scenarios import SCENARIOS, run, path_for


@pytest.mark.golden
@pytest.mark.parametrize("name", sorted(SCENARIOS))
def test_trajectory_matches_baseline(name):
    want = json.load(open(path_for(name)))
    got = run(name)
    assert got["geom_sha256"] == want["geom_sha256"], "Classic track geometry changed"
    assert got["cars"] == want["cars"]
    assert got["trajectory_sha256"] == want["trajectory_sha256"]
