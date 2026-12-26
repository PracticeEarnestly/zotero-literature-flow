import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from jlss_feishu import check, REMINDER, send


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.signal = self.root / "session.json"
        self.deliver = Mock(return_value=True)
        self.now = 10_000_000

    def event(self, incident, updated=None):
        self.signal.write_text(json.dumps(dict(version=1, incident=incident,
                                               updatedAt=self.now if updated is None else updated)))

    def run_check(self):
        return check(self.signal, self.root / "local", self.deliver, self.now)

    def test_repeat_and_recovery(self):
        self.event(10)
        self.assertEqual(self.run_check(), "sent")
        self.now += 30*60_000
        self.event(10)
        self.assertEqual(self.run_check(), "duplicate")
        self.event(0)
        self.assertEqual(self.run_check(), "idle")
        self.deliver.assert_called_once_with(REMINDER)
        self.event(self.now)
        self.assertEqual(self.run_check(), "sent")

    def test_ignore_missing_paused_malformed_and_stale(self):
        self.assertEqual(self.run_check(), "idle")
        for incident, updated in [(10, 0), (False, 40), ("secret", self.now),
                                  (10, self.now+20), (10, 50)]:
            self.event(incident, updated)
            self.assertEqual(self.run_check(), "idle")
        self.deliver.assert_not_called()

    def test_retry(self):
        self.event(12)
        self.deliver.side_effect = [False, True]
        self.assertEqual(self.run_check(), "failed")
        self.assertEqual(self.run_check(), "waiting")
        self.now += 60_000
        self.assertEqual(self.run_check(), "sent")
        self.assertEqual(self.run_check(), "duplicate")

    @patch("jlss_feishu.subprocess.run")
    def test_hermes_receipt(self, run):
        for response in ["{}", "invalid", '{"success":true,"skipped":true}', '{"error":"down"}']:
            run.return_value.stdout = response
            self.assertFalse(send("hermes", "mock"))
        run.return_value.stdout = '{"success":true,"message_id":"mock"}'
        self.assertTrue(send("hermes", "mock"))
        self.assertEqual(run.call_args.args[0], ["hermes","send","--to","feishu","--json","mock"])


if __name__ == "__main__":
    unittest.main()
