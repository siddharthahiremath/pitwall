import unittest

from tools_web.release_poll import payload


class ReleasePollTests(unittest.TestCase):
    def setUp(self):
        self.options = dict(question="Who wins?", choices=["A", "B"], intro="Races")
        self.first = dict(title="Launch", video_id="A0123456789", status="scheduled",
                          time="2026-12-28T15:00:00-10:00")

    def test_order_and_links(self):
        second = dict(self.first, video_id="B0123456789", time="2026-12-29T02:00:00Z")
        result = payload(releases=[second, self.first], **self.options)
        self.assertLess(result["content"].index("A012"), result["content"].index("B012"))
        self.assertIn("<t:1798506000:f> · [Launch](https://youtu.be/A0123456789)", result["content"])
        self.assertEqual(result["allowed_mentions"]["parse"], [])
        self.assertFalse(result["poll"]["allow_multiselect"])
        self.assertEqual(len(result["poll"]["answers"]), 2)

    def test_standalone_poll(self):
        result = payload(**self.options)
        self.assertEqual(result["content"], "Races")
        self.assertEqual(result["poll"]["duration"], 120)
        self.assertEqual(result["allowed_mentions"]["parse"], [])
        with self.assertRaises(ValueError):
            payload(releases=[], **self.options)

    def test_bad_release(self):
        for changes in [dict(status="draft"), dict(time="2026-12-28T15:00:00"),
                        dict(video_id="pending"), dict(title="bad](url)")]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                payload(releases=[dict(self.first, **changes)], **self.options)
        with self.assertRaises(ValueError):
            payload(releases=[self.first, self.first], **self.options)
