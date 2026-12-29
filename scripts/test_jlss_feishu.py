import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch

from jlss_feishu import check, check_extras, REMINDER, send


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

    def extras(self, active, age=0, **fields):
        self.signal.write_text(json.dumps(dict(at=self.now-age, account="user:5",
            alerts=dict(active=active, paused=False, **fields))))
        return check_extras(self.signal, self.root / "local", self.deliver, self.now)

    def test_opt_in_redaction_daily_limit(self):
        self.assertEqual(self.extras([], quota=5), "idle")
        options = ["alertQuota", "alertDelayed"]
        self.assertEqual(self.extras(options, quota=5, delayed=1, title="sensitive"), "sent")
        self.assertNotIn("sensitive", self.deliver.call_args.args[0])
        self.assertEqual(self.extras(options, quota=6, delayed=2), "idle")
        self.now += 86400000
        self.assertEqual(self.extras(options, quota="private", delayed=2), "sent")
        self.assertNotIn("private", self.deliver.call_args.args[0])

    def test_repair_alert_opt_in_dedup_and_no_title(self):
        self.assertEqual(self.extras([], repairs=3), "idle")
        self.assertEqual(self.extras(["alertRepair"], repairs=0), "idle")
        self.assertEqual(self.extras(["alertRepair"], repairs=3, title="PRIVATE"), "sent")
        self.assertIn("3 篇 PDF", self.deliver.call_args.args[0])
        self.assertNotIn("PRIVATE", self.deliver.call_args.args[0])
        self.assertEqual(self.extras(["alertRepair"], repairs=4), "idle")
        self.deliver.assert_called_once()

    def test_sustained_service_issue_offline_and_recovery(self):
        self.assertEqual(self.extras(["alertModel"], model=True), "idle")
        self.now += 10*60_000
        self.assertEqual(self.extras(["alertModel"], model=True), "idle")
        self.assertEqual(self.extras(["alertModel"], model=False), "idle")
        self.now += 6*60_000
        self.assertEqual(self.extras(["alertModel"], model=True), "idle")
        self.now += 15*60_000
        self.assertEqual(self.extras(["alertModel"], model=True), "sent")
        self.assertEqual(self.extras(["alertOffline"], age=31*60_000), "sent")
        self.assertEqual(self.extras(["alertOffline"], age=32*60_000), "idle")

    def test_evening_summary_opt_in_and_paused(self):
        import time
        self.now = int(time.mktime((2026, 12, 27, 20, 5, 0, 0, 0, -1))*1000)
        self.assertEqual(self.extras(["alertDaily"], done=4, failed=1, quota=2), "sent")
        self.assertEqual(self.extras(["alertDaily"], done=5), "idle")
        self.now += 3600000
        self.assertEqual(self.extras(["alertDaily"], done=5), "idle")
        self.signal.write_text(json.dumps(dict(at=self.now,alerts=dict(active=["alertQuota"],paused=True,quota=3))))
        self.assertEqual(check_extras(self.signal,self.root/"local",self.deliver,self.now),"idle")
        self.deliver.assert_called_once()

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
