import unittest
from final_candidate import role_spans
class Roles(unittest.TestCase):
    def test_constant(self):
        self.assertEqual(role_spans({'role':'S2'},0,4),[(0,4,'S2 – Lage')])
    def test_transition(self):
        meta={'startRole':'MS','endRole':'LTSTB','roleEvents':[{'ms':12000,'role':'NICHT_ANGEMELDET'},{'ms':12500,'role':'LTSTB'}]}
        self.assertEqual(role_spans(meta,10,5),[(0,2,'Meldestelle'),(2,2.5,'Anmeldung / Rollenwechsel'),(2.5,5,'Leiter des Stabes')])
    def test_missing(self):
        with self.assertRaises(ValueError):role_spans({},0,1)
        with self.assertRaises(ValueError):role_spans({'startRole':'MS','endRole':'S2'},0,1)
if __name__=='__main__':unittest.main()
