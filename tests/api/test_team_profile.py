import json
import os

from tests.api.test_http import get, post, server


def test_team_profile(server):
    base, tmp = server
    path = "/api/my/profile"
    public = "/api/team/paddock"
    assert post(base, path, {})[0] == 401
    _, auth = post(base, "/api/signup", {"user": "paddock", "password": "correct horse 42"})
    token = auth["token"]
    assert get(base, public) == {}
    profile = {"headline": "Full throttle", "about": "First season\n<script>",
               "anthem": "https://example.org/team.mp3", "video": "https://example.org/car.mp4"}
    assert post(base, path, profile, token) == (200, profile)
    with open(os.path.join(tmp, "accounts.json")) as f:
        assert json.load(f)["paddock"]["profile"] == profile
    for bad in ({"user": "tester"}, {"admin": True}, {"about": "x" * 1201},
                {"anthem": "javascript:alert(1)"}, {"video": "https://a@b/c"}, {"headline": []}):
        assert post(base, path, bad, token)[0] == 400
    assert get(base, public) == profile
    assert post(base, path, {"about": "  "}, token) == (200, {})
    assert get(base, public) == {}
