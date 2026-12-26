import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

import final_candidate as render
import stimme
from pacing_report import rauschstoesse, tonversatz
from speech import sentences, spoken_syllables, spoken_text, syllables


class FakeStimme:
    """Ersatz für das Stimmmodell: Dauer nach Silben und Tempo."""
    rate = 22050

    def __init__(self, langsam=1.0):
        self.aufrufe = []
        self.langsam = langsam

    def sprechen(self, satz, tempo):
        self.aufrufe.append((satz, tempo))
        sekunden = spoken_syllables(satz) / render.TARGET_RATE * render.TEMPO / tempo * self.langsam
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
        self.assertGreater(wert["tempo"], render.TEMPO)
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

    def sprecher(self, ton):
        s = stimme.Stimme.__new__(stimme.Stimme)
        s.rate, s.gesprochen = self.rate, []
        s._erzeugen = lambda text, tempo: (s.gesprochen.append((text, tempo)), ton)[1]
        return s

    def test_silence_around_the_sentence_is_cut_and_edges_are_faded(self):
        s = self.sprecher(np.concatenate([np.zeros(9000), np.full(8000, .2), np.zeros(9000)]).astype(np.float32))
        audio = s.sprechen("LtStb liest.", 1.1)
        self.assertEqual(s.gesprochen, [("Leiter des Stabes liest.", 1.1)])
        self.assertLess(len(audio), 8000 + round(.16 * self.rate))
        self.assertEqual((audio[0], audio[-1]), (0, 0))

    def test_loudness_is_not_adjusted_per_sentence(self):
        # Sonst wäre ein Satz mit einer lauten Spitze insgesamt leiser als seine Nachbarn.
        leise, laut = (self.sprecher(np.full(8000, x, np.float32)).sprechen("Wort.", 1.0).max() for x in (.1, .2))
        self.assertAlmostEqual(laut / leise, 2, delta=.01)

    def test_empty_output_is_an_error(self):
        with self.assertRaises(ValueError):
            self.sprecher(np.zeros(8000, np.float32)).sprechen("Wort.", 1.0)


class PronunciationTests(unittest.TestCase):
    def test_abbreviations_are_written_out(self):
        self.assertEqual(spoken_text("LtStb, z. B. S2 – Lage"), "Leiter des Stabes, zum Beispiel Ess zwei, Lage")

    def test_misread_words_get_a_spoken_form(self):
        # Ohne Sprechschreibweise klingt „Stab“ nach „Stubb“, „Häkchen“ nach „Heckchen“ und „S1“ im Satz nach „es ein“.
        self.assertEqual(spoken_text("Im Stab hakt S1 das Häkchen an, danach die Stabsstelle."), "Im Staab hakt Ess eins das Hähkchen an, danach die Staabsstelle.")

    def test_syllables(self):
        for wort, n in (("Stabsstelle", 3), ("Aufgaben", 3), ("Feuerwehr", 3), ("Dateiablage", 5), ("Information", 4), ("Quelle", 2)):
            self.assertEqual(syllables(wort), n, wort)


if __name__ == "__main__":
    unittest.main()
