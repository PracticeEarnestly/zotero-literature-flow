import json
import tempfile
import time
import unittest
import uuid
from pathlib import Path
from bridge import exchange


class TestBridge(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.folder = Path(scratch.name)
        self.req = dict(id=str(uuid.uuid4()), at=time.time()*1000, account='user:2',
                        action='cancel', tokens=['version'])
        self.write('center', dict(account='user:2', at=5, rows=[dict(token='version')]))
        self.write('heartbeat', dict(account='user:2', at=self.req['at']))

    def write(self, filename, data):
        (self.folder / (filename + '.json')).write_text(json.dumps(data))

    def test_client_cache_bound_to_account_and_revision(self):
        self.write('heartbeat', dict(account='user:2', revision='new', at=self.req['at']))
        self.assertIn('error', exchange(self.folder, {'account': 'user:1', 'revision': 'new'}))
        self.assertIn('error', exchange(self.folder, {'account': 'user:2', 'revision': 'old'}))
        self.write('center', dict(account='user:2', revision='new', rows=[{'token':'example'}]))
        result = exchange(self.folder, {'account': 'user:2', 'revision': 'new'})
        self.assertTrue(result['unchanged'])
        self.assertNotIn('rows', result)
        self.assertIn('rows', exchange(self.folder, {'account': 'user:2', 'revision': 'old'}))

    def test_read(self):
        value = exchange(self.folder, {'account': 'user:2'})
        self.assertEqual(value['at'], self.req['at'])

    def test_wrong_account_expired_and_unknown_commands(self):
        for change in [dict(account='user:1'), dict(at=0), dict(action='delete'),
                       dict(tokens=['old']), dict(id='other')]:
            self.assertIn('error', exchange(self.folder, {**self.req, **change}, wait=0))
            self.assertFalse((self.folder / 'control.json').exists())

    def test_disconnected_and_occupied(self):
        self.write('heartbeat', dict(account='user:2', at=0))
        self.assertIn('error', exchange(self.folder, self.req, wait=0))
        self.write('heartbeat', self.req)
        self.write('control', {'reserved': True})
        self.assertIn('error', exchange(self.folder, self.req, wait=0))
        self.assertTrue(json.loads((self.folder / 'control.json').read_text())['reserved'])

    def test_foreign_receipt_and_timeout_do_not_replay(self):
        self.write('receipt', {'id': 'old', 'ok': True})
        self.assertIn('error', exchange(self.folder, self.req, wait=.1))
        self.assertFalse((self.folder / 'control.json').exists())


if __name__ == '__main__':
    unittest.main()
