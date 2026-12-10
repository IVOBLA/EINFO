import unittest
from unittest.mock import patch
from final_candidate import visual_limit,shorten_repetition

class PacingTest(unittest.TestCase):
    def test_exact_capture_end(self):
        self.assertAlmostEqual(visual_limit('source',20,30,10,{'captureActionEndMs':15000}),15.9)
    def test_speech_must_finish(self):
        self.assertAlmostEqual(visual_limit('source',20,30,15,{'captureActionEndMs':2000}),15.65)
    def test_actual_role_change_preserved(self):
        self.assertAlmostEqual(visual_limit('source',20,30,6,{'actionEnd':25000,'roleEvents':[{'ms':40000}]}),20.9)
    @patch('final_candidate.stable_tail_start',return_value=None)
    def test_live_picture_not_trimmed(self,_):
        self.assertEqual(visual_limit('source',0,30,8,{}),30)
    @patch('final_candidate.stable_tail_start',return_value=9)
    def test_frozen_tail_only(self,_):
        self.assertAlmostEqual(visual_limit('source',0,30,6,{}),9.9)
    def test_status_basics_preserved_in_first_film(self):
        t='Öffnen Sie die Meldung. Über der Protokollnummer können Sie zusätzliche Statusinformationen abrufen.'
        self.assertEqual(shorten_repetition('01-ms-eingang-papier',t),t)
        self.assertEqual(shorten_repetition('02-ms-eingang-digital',t),'Öffnen Sie die Meldung.')
if __name__=='__main__':unittest.main()
