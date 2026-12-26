import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

import final_candidate as render
import stimme
from pacing_report import pausen_im_satz, rauschstoesse, tonversatz
from speech import sentences, spoken_syllables, spoken_text, syllables


class FakeStimme:
    """Ersatz für das Stimmmodell: Dauer nach Silben und Tempo."""
    rate = 22050

    def __init__(self, langsam=1.0):
        self.aufrufe = []
        self.langsam = langsam

    def sprechen(self, satz, tempo, startwert=0):
        self.aufrufe.append((satz, tempo))
        sekunden = spoken_syllables(satz) / render.MODELL_RATE * render.TEMPO / tempo * self.langsam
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

    def test_sentence_is_stretched_to_the_teaching_rate(self):
        # Das Modell spricht nahezu natürlich schnell, die Zielrate entsteht durch Dehnen.
        satz = "Der Leiter des Stabes bestätigt den Eingang."
        s = FakeStimme()
        audio, wert = render.satz_sprechen(s, satz)
        self.assertAlmostEqual(wert["silbenProSekunde"], render.TARGET_RATE, delta=.05)
        self.assertGreater(wert["dehnung"], 1.1)
        self.assertAlmostEqual(len(audio) / s.rate, spoken_syllables(satz) / render.TARGET_RATE, delta=.12)

    def test_model_is_never_slowed_into_stuttering(self):
        for langsam in (.6, .8, 1.0, 1.3):
            s = FakeStimme(langsam=langsam)
            render.satz_sprechen(s, "Der Leiter des Stabes bestätigt den Eingang.")
            self.assertGreaterEqual(min(t for _, t in s.aufrufe), .85)

    def test_stretching_keeps_the_pitch(self):
        rate = 22050
        ton = (8000 * np.sin(2 * np.pi * 150 * np.arange(rate) / rate)).astype(np.int16)
        lang = render.dehnen(ton, rate, 1.2)
        self.assertAlmostEqual(len(lang) / len(ton), 1.2, delta=.03)
        spektrum = np.abs(np.fft.rfft(lang[2000:20000].astype(float)))
        self.assertAlmostEqual(np.argmax(spektrum) * rate / 18000, 150, delta=2)

    def test_clause_pauses_are_lengthened_but_stops_are_not(self):
        rate = 22050
        ton = lambda sek: np.full(round(sek * rate), 4000, np.int16)
        still = lambda sek: np.zeros(round(sek * rate), np.int16)
        komma = render.pausen_verlaengern(np.concatenate([ton(1), still(.25), ton(1)]), rate)
        self.assertAlmostEqual(len(komma) / rate, 2 + render.SATZTEIL_PAUSE, delta=.03)
        verschluss = np.concatenate([ton(1), still(.1), ton(1)])
        self.assertEqual(len(render.pausen_verlaengern(verschluss, rate)), len(verschluss))

    def test_attempt_with_long_pause_is_discarded(self):
        # Das Stimmmodell schwieg beim langsamen Sprechen bis zu 2,5 s, meist vor dem ersten Wort.
        class Stockend(FakeStimme):
            def sprechen(self, satz, tempo, startwert=0):
                ton = super().sprechen(satz, tempo)
                return ton if startwert == stimme.STARTWERTE[1] else np.concatenate([ton[:500], np.zeros(self.rate * 2, np.int16), ton[500:]])
        audio, wert = render.satz_sprechen(Stockend(), "Der Leiter des Stabes bestätigt den Eingang.")
        self.assertEqual(wert["startwert"], stimme.STARTWERTE[1])
        self.assertLess(render.laengste_pause(audio, FakeStimme.rate), render.MAX_SATZPAUSE)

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

    def test_long_pause_inside_sentence_is_reported(self):
        a = np.concatenate([self.ton(.2, "wort"), self.ton(1.6, "stille"), self.ton(1, "wort"), self.ton(2, "stille")])
        self.assertAlmostEqual(pausen_im_satz(a, [(0, 2.8)])[0][1], 1.6, delta=.03)
        self.assertEqual(pausen_im_satz(a, [(1.7, 2.9)]), [])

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
        s._erzeugen = lambda text, tempo, startwert: (s.gesprochen.append((text, tempo)), ton)[1]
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
