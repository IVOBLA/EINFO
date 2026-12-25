import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import final_candidate as render
import stimme
from speech import sentences, spoken_text


class FakeStimme:
    """Ersatz für Piper: Dauer proportional zu length-scale und Silben."""
    rate = 22050

    def __init__(self, langsam=1.0):
        self.aufrufe = []
        self.langsam = langsam

    def lautschrift(self, satz):
        return satz

    def sprechen(self, satz, scale):
        self.aufrufe.append((satz, scale))
        sekunden = stimme.silben(satz) / render.TARGET_RATE * scale / render.LENGTH_SCALE * self.langsam
        return np.full(max(1, round(sekunden * self.rate)), 4000, np.int16)


class VoiceTests(unittest.TestCase):
    def test_sentences_preserve_clauses_and_abbreviations(self):
        text = "Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft. Anschließend speichern."
        self.assertEqual(sentences(text), ["Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft.", "Anschließend speichern."])

    def test_whole_sentences_and_complete_captions(self):
        text = "Dieser lange Satz wird vollständig und ohne Unterbrechung gesprochen, damit auch die Betonung erhalten bleibt. Danach folgt ein kurzer Satz."
        s = FakeStimme()
        with tempfile.TemporaryDirectory() as tmp:
            caps, dauer, _st, raten, _l = render.voice([text], s, Path(tmp) / "a.wav")
            with wave.open(str(Path(tmp) / "a.wav")) as w:
                self.assertAlmostEqual(w.getnframes() / w.getframerate(), dauer, places=3)
        self.assertEqual([a[0] for a in s.aufrufe], sentences(text))
        self.assertEqual(" ".join(c[2] for c in caps), text)
        self.assertTrue(all(a < b for a, b, _ in caps))
        self.assertTrue(all(a[1] <= b[0] + 1e-8 for a, b in zip(caps, caps[1:])))
        self.assertEqual(len(raten), 2)

    def test_deviating_sentence_is_spoken_again_without_atempo(self):
        s = FakeStimme(langsam=1.25)
        audio, wert = render.satz_sprechen(s, "Der Leiter des Stabes bestätigt den Eingang.")
        self.assertGreater(len(s.aufrufe), 1)
        self.assertLess(wert["lengthScale"], render.LENGTH_SCALE)
        self.assertLessEqual(abs(wert["silbenProSekunde"] / render.TARGET_RATE - 1), render.RATE_TOLERANCE + 1e-6)

    def test_pauses_inside_a_sentence_do_not_count(self):
        rate = 22050
        ton = np.full(rate, 4000, np.int16)
        self.assertAlmostEqual(render.sprechzeit(np.concatenate([ton, np.zeros(rate // 2, np.int16), ton]), rate), 2.0, delta=0.05)


class PronunciationTests(unittest.TestCase):
    def fake(self):
        s = stimme.Stimme.__new__(stimme.Stimme)
        s._cache = {}
        laute = {"Einsatztagebuch": "ˈaɪnzˌatstaɡˌeːbʊx", "Das Einsatztagebuch führt S3.": "das ˈaɪnzˌatstaɡˌeːbʊx fˈyːɾt ˈɛs drˈaɪ."}
        s._espeak = lambda t: laute[t]
        return s

    def test_wrong_transcription_is_replaced_inside_the_sentence(self):
        self.assertEqual(self.fake().lautschrift("Das Einsatztagebuch führt S3."), "das " + stimme.LAUTSCHRIFT["Einsatztagebuch"] + " fˈyːɾt ˈɛs drˈaɪ.")

    def test_technical_terms_have_a_transcription(self):
        for wort in ("SKKM", "ÖBFV", "BAWZ", "ETB", "E-Mail", "Scanner", "Einsatzboard", "Aufgabenboard", "Meldestelle", "Stabsstelle", "Geschäftsbuch"):
            self.assertIn(wort, stimme.LAUTSCHRIFT)

    def test_abbreviations_are_written_out(self):
        self.assertEqual(spoken_text("LtStb, z. B. S2 – Lage"), "Leiter des Stabes, zum Beispiel S2, Lage")

    def test_syllables(self):
        self.assertEqual(stimme.silben("ʃtˈɑːpsʃtˌɛlə"), 3)
        self.assertEqual(stimme.silben("ˈaʊfɡɑːbən"), 3)


if __name__ == "__main__":
    unittest.main()
