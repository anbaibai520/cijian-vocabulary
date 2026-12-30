import unittest
from server import check_table
import time, tempfile, server
from pathlib import Path
from unittest.mock import patch

class TableHealthTest(unittest.TestCase):
    def test_table_must_match(self):
        for name in ['shared_vocabulary','generated_vocab_private']:
            self.assertTrue(check_table([{'service':name,'ready':True}],name)[0])
            for invalid in [[],None,{},[{}],[{'service':'different','ready':True}],
                            [{'service':name,'ready':'false'}],[{'service':name,'ready':False}]]:
                self.assertFalse(check_table(invalid,name)[0])

class HistoryTest(unittest.TestCase):
    def test_incremental_history_and_legacy(self):
        now=int(time.time())
        with tempfile.TemporaryDirectory() as d, patch.object(server,'DB',Path(d)/'mock.db'), patch.object(server,'last',now):
            server.init()
            with server.db() as db:
                db.executemany('insert into samples values (?,?,?,?,?,?)',
                    [(ts,k,'ok',200,10,'sample') for ts in [now-700000,now-10,now,now+5] for k in ['sync','web']])
            self.assertEqual(len(server.snapshot()['rows']),4)
            self.assertEqual(len(server.snapshot(now-10)['rows']),4)
            update=server.snapshot(now-10,True)
            self.assertNotIn('rows',update)
            self.assertEqual([r['ts'] for r in update['append']],[now,now])
            self.assertNotIn('append',server.snapshot(now,True))
            self.assertEqual(len(server.snapshot(now+500,True)['rows']),4)

if __name__=='__main__':
    unittest.main()
