import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
import numpy as np
from final_candidate import LEAD_SILENCE, MAX_PAUSENZUSATZ, TAIL, leerer_anfang, pausenzusatz, visual_limit, voice
from person_scenes import FILME, MAX_GEMAECHLICH, MAX_ZUEGIG, bewegung, phasendauer
from speech import PAUSEN, estimated_seconds, pause_nach, sentences, spoken_syllables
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
        self.assertAlmostEqual(starts[1], caps[-2][1] + PAUSEN['satz'], places=2)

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
                    self.assertLessEqual(dauer, natuerlich * MAX_GEMAECHLICH + 1e-9)
                    self.assertGreaterEqual(dauer * MAX_ZUEGIG + 1e-9, natuerlich)

    def test_teaching_pace(self):
        # Schulungsfilme: Der Sprecher spricht wie ein Lehrer (26.12.2026), aber nicht schleppend (Probefilm A vom 28.12.2026).
        self.assertEqual((pause_nach('Wer fehlt?'), pause_nach('Alle sind da.')), (PAUSEN['frage'], PAUSEN['satz']))
        self.assertGreater(PAUSEN['frage'], PAUSEN['satz'])
        # Mit allen Pausen höchstens 4,2 Silben je Sekunde, in keiner Szene mehr.
        for stem, f in FILME.items():
            for name, text in f['szenen'].items():
                silben = sum(spoken_syllables(s) for s in sentences(text))
                self.assertLess(silben / (estimated_seconds(text) + TAIL), 4.2, (stem, name))

    @patch('final_candidate.subprocess.run')
    def test_blank_page_before_first_scene_is_cut(self, run):
        weiss = np.full(54 * 96, 255, np.uint8)
        seite = weiss.copy()
        seite[:2000] = 20
        run.return_value.stdout = np.concatenate([weiss] * 6 + [seite] * 9).tobytes()
        self.assertAlmostEqual(leerer_anfang('source', 0, 5), 0.4)

    def test_long_action_spreads_the_silence_over_the_pauses(self):
        text = 'Der erste Satz ist gesprochen. Der zweite Satz folgt danach. Damit ist die Szene zu Ende.'
        self.assertEqual(pausenzusatz(text, .3), 0)
        self.assertEqual(pausenzusatz('Nur ein Satz.', 3), 0)
        self.assertAlmostEqual(pausenzusatz(text, 1.2), .6)
        self.assertEqual(pausenzusatz(text, 9), MAX_PAUSENZUSATZ)
        with tempfile.TemporaryDirectory() as tmp:
            _c, kurz, *_ = voice([text], FakeStimme(), Path(tmp) / 'a.wav')
            _c, lang, *_ = voice([text], FakeStimme(), Path(tmp) / 'b.wav', zusatz=.6)
        self.assertAlmostEqual(lang - kurz, 1.2, places=2)

    def test_exact_capture_end(self):
        self.assertAlmostEqual(visual_limit('source',20,30,10,{'captureActionEndMs':15000}),15.9)
    def test_speech_must_finish(self):
        self.assertAlmostEqual(visual_limit('source',20,30,15,{'captureActionEndMs':2000}),15+TAIL)
    def test_actual_role_change_preserved(self):
        self.assertAlmostEqual(visual_limit('source',20,30,6,{'actionEnd':25000,'roleEvents':[{'ms':40000}]}),20.9)
    @patch('final_candidate.stable_tail_start',return_value=None)
    def test_live_picture_not_trimmed(self,_):
        self.assertEqual(visual_limit('source',0,30,8,{}),30)
    @patch('final_candidate.stable_tail_start',return_value=9)
    def test_frozen_tail_only(self,_):
        self.assertAlmostEqual(visual_limit('source',0,30,6,{}),9.9)


if __name__=='__main__':unittest.main()
