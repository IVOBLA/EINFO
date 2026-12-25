import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

import numpy as np

import final_candidate as render
import stimme
from pacing_report import rauschstoesse, tonversatz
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


class NoiseTests(unittest.TestCase):
    rate = 22050

    def ton(self, sekunden, art):
        n = round(sekunden * self.rate)
        if art == "wort":
            return (0.3 * np.sin(2 * np.pi * 140 * np.arange(n) / self.rate)).astype(np.float32)
        if art == "rauschen":
            return (0.2 * np.random.default_rng(1).uniform(-1, 1, n)).astype(np.float32)
        return np.zeros(n, np.float32)

    def test_noise_burst_after_last_word_is_found(self):
        a = np.concatenate([self.ton(1, "wort"), self.ton(.1, "stille"), self.ton(.15, "rauschen"), self.ton(.5, "stille")])
        self.assertAlmostEqual(rauschstoesse(a, [1.25])[0], 1.1, delta=0.02)

    def test_last_syllable_ending_voiced_is_no_burst(self):
        # „Kommunika-tion“: Verschlusspause, Zischlaut, dann stimmhafter Auslaut.
        a = np.concatenate([self.ton(1, "wort"), self.ton(.06, "stille"), self.ton(.08, "rauschen"), self.ton(.1, "wort"), self.ton(.5, "stille")])
        self.assertEqual(rauschstoesse(a, [1.24]), [])

    def test_position_stays_exact_in_long_films(self):
        a = np.concatenate([self.ton(150, "stille"), self.ton(1, "wort"), self.ton(.1, "stille"), self.ton(.15, "rauschen"), self.ton(.5, "stille")])
        self.assertAlmostEqual(rauschstoesse(a, [151.25])[0], 151.1, delta=0.02)

    def test_clean_sentence_end_is_accepted(self):
        a = np.concatenate([self.ton(1, "wort"), self.ton(.6, "stille"), self.ton(1, "wort"), self.ton(.6, "stille")])
        self.assertEqual(rauschstoesse(a, [1.1, 2.7]), [])

    def test_audio_drift_is_measured(self):
        teile, saetze = [self.ton(.5, "stille")], []
        for i in range(8):
            saetze.append(.5 + i * 1.5)
            teile += [self.ton(1, "wort") + .001, self.ton(.5 + .05, "stille")]  # Ton läuft je Satz 0,05 s nach
        self.assertAlmostEqual(tonversatz(np.concatenate(teile), saetze), .3, delta=.02)
        self.assertAlmostEqual(tonversatz(np.concatenate(teile), [.5 + i * 1.55 for i in range(8)]), 0, delta=.02)

    def test_sentence_is_one_sequence_without_empty_block(self):
        # Ein [[…]]-Block erzeugt in Piper einen leeren Satz, der als lautes Rauschen zu hören ist.
        class Modell:
            aufrufe = []
            def phonemes_to_ids(self, laute):
                self.aufrufe.append(laute)
                return [1] * len(laute)
            def phoneme_ids_to_audio(self, ids, _config):
                return np.concatenate([np.zeros(4000), np.full(8000, .2), np.zeros(4000)])
            def synthesize(self, *_a):
                raise AssertionError("synthesize() darf nicht verwendet werden")
        s = stimme.Stimme.__new__(stimme.Stimme)
        s.voice, s.rate, s._cache = Modell(), self.rate, {}
        s.lautschrift = lambda t: "vˈɔɾt."
        class Config:
            def __init__(self, **_k): pass
        with patch.dict("sys.modules", {"piper": type("P", (), {"SynthesisConfig": Config})}):
            audio = s.sprechen("Wort.", 1.3)
        self.assertEqual(Modell.aufrufe, [list("vˈɔɾt.")])
        self.assertEqual(audio.max(), 32767)
        self.assertLess(len(audio), 12000)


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
