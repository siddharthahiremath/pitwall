import datetime
import unittest
from unittest.mock import patch

from tools_web.launch_calendar import calendar, history


class CalendarTests(unittest.TestCase):
    def test_two_channels_in_posting_order(self):
        def post(mid, cid, name):
            return dict(id=mid, channel_id=cid, author={"username": "creator"},
                        attachments=[dict(id=mid, filename=name)])

        first = post("9", "80", "a.mov")
        messages = [post("12", "81", "b.mp4"), first, first, post("11", "81", "c.jpg")]
        start = datetime.date(2026, 12, 31)
        rows = list(calendar(messages, "70", "80", start))
        self.assertEqual([row[0] for row in rows], [start, datetime.date(2027, 1, 1)])
        self.assertEqual([row[4].split("channels/")[1] for row in rows], ["70/80/9", "70/81/12"])

    @patch("tools_web.launch_calendar.urllib.request.urlopen")
    def test_cursor_excludes_last_seen(self, fetch):
        fetch.return_value.__enter__.return_value.read.return_value = b'[{"id":"101"},{"id":"100"},{"id":"99"}]'
        self.assertEqual(list(history("1", "test", after=100)), [{"id": "101"}])
        fetch.assert_called_once()
