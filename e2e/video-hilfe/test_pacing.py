import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
import numpy as np
from final_candidate import LEAD_SILENCE, SENTENCE_PAUSE, leerer_anfang, visual_limit, voice
from person_scenes import FILME, MAX_ZUEGIG, bewegung, phasendauer
from speech import estimated_seconds
from test_voice import FakeStimme


class PacingTest(unittest.TestCase):
    def test_phase_waits_for_movement(self):
        # Ist der Text kürzer als die Bewegung, beginnt der nächste Abschnitt erst nach der Bewegung.
        with tempfile.TemporaryDirectory() as tmp:
            _c, spoken, starts, _r, letzte = voice(['Kurz.', 'Danach geht es weiter.'], FakeStimme(), Path(tmp) / 'a.wav', (4.9, 5.6))
        self.assertAlmostEqual(starts[1], 4.9, places=2)
        self.assertAlmostEqual(letzte, 4.9 + 5.6, places=2)

    def test_phase_follows_speech_when_text_is_longer(self):
        text = 'Dieser Abschnitt ist deutlich länger als die Bewegung, die dazu im Bild zu sehen ist, und braucht daher mehr Zeit.'
        with tempfile.TemporaryDirectory() as tmp:
            caps, _s, starts, _r, _l = voice([text, 'Weiter.'], FakeStimme(), Path(tmp) / 'a.wav', (1.0, 1.0))
        self.assertAlmostEqual(starts[1], caps[-2][1] + SENTENCE_PAUSE, places=2)

    def test_animation_speech_covers_motion(self):
        # Keine Stille ab 2,5 s: Der Text jeder Phase füllt die Bewegung.
        for stem, f in FILME.items():
            for name, a in f.get('animationen', {}).items():
                dauer = phasendauer(stem, name)
                for i, p in enumerate(a['phasen']):
                    self.assertLess(dauer[i] - estimated_seconds(p['text'], lead=LEAD_SILENCE if i == 0 else 0), 2.3, (stem, name, i))

    def test_movement_adapts_to_text_within_natural_limits(self):
        for stem, f in FILME.items():
            for name, a in f.get('animationen', {}).items():
                for natuerlich, dauer in zip(bewegung(name, len(a['rollen']) - 1), phasendauer(stem, name)):
                    self.assertLessEqual(dauer, natuerlich)
                    self.assertGreaterEqual(dauer * MAX_ZUEGIG + 1e-9, natuerlich)

    @patch('final_candidate.subprocess.run')
    def test_blank_page_before_first_scene_is_cut(self, run):
        weiss = np.full(54 * 96, 255, np.uint8)
        seite = weiss.copy()
        seite[:2000] = 20
        run.return_value.stdout = np.concatenate([weiss] * 6 + [seite] * 9).tobytes()
        self.assertAlmostEqual(leerer_anfang('source', 0, 5), 0.4)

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


if __name__=='__main__':unittest.main()
