import unittest
from server import check_table

class TableHealthTest(unittest.TestCase):
    def test_table_must_match(self):
        for name in ['shared_vocabulary','generated_vocab_private']:
            self.assertTrue(check_table([{'service':name,'ready':True}],name)[0])
            for invalid in [[],None,{},[{}],[{'service':'different','ready':True}],
                            [{'service':name,'ready':'false'}],[{'service':name,'ready':False}]]:
                self.assertFalse(check_table(invalid,name)[0])

if __name__=='__main__':
    unittest.main()
