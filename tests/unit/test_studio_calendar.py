from datetime import datetime, timezone
import unittest

from tools_web.studio_calendar import calendar


class StudioCalendarTests(unittest.TestCase):
    now = datetime(2026, 12, 29, tzinfo=timezone.utc)
    one = dict(video_id="A0123456789", title="One, two; 🏁" * 12,
               time="2026-12-29T21:00:00-10:00", status="scheduled")

    def test_time_and_utf8(self):
        data = calendar([self.one], self.now)
        self.assertTrue(all(len(part) <= 75 for part in data.splitlines()))
        text = data.decode().replace("\r\n ", "")
        self.assertIn("DTSTART:20261230T070000Z", text)
        self.assertIn(r"One\, two\; 🏁" * 12, text)
        self.assertIn("URL:https://youtu.be/A0123456789", text)

    def test_invalid_releases(self):
        for change in [{"time": "2026-12-29T21:00:00"}, {"status": "draft"},
                       {"video_id": "not a link"}, {"title": ""}]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                calendar([dict(self.one, **change)], self.now)
        with self.assertRaises(ValueError):
            calendar([self.one, self.one], self.now)
