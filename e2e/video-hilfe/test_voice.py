import json
import tempfile
import unittest
import wave
from pathlib import Path

import numpy as np

import final_candidate as render
import sprache_erzeugen as erzeugen
from pacing_report import pausen_im_satz, rauschstoesse, tonversatz, zischt_am_ende
from speech import sentences, spoken_syllables, spoken_text, syllables
from stimme import ORDNER, Stimme


class FakeStimme:
    """Ersatz für die Sprachdateien: Dauer nach Silben, schneller oder langsamer als die Zielrate."""
    rate = 24000

    def __init__(self, tempo=1.0):
        self.aufrufe = []
        self.tempo = tempo

    def sprechen(self, satz):
        self.aufrufe.append(satz)
        sekunden = spoken_syllables(satz) / (render.TARGET_RATE * self.tempo)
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
        self.assertEqual(s.aufrufe, sentences(text))
        self.assertEqual(" ".join(c[2] for c in caps), text)
        self.assertTrue(all(a < b for a, b, _ in caps))
        self.assertTrue(all(a[1] <= b[0] + 1e-8 for a, b in zip(caps, caps[1:])))
        self.assertEqual(len(raten), 2)

    def test_sentence_is_brought_to_the_target_rate(self):
        satz = "Der Leiter des Stabes bestätigt den Eingang."
        for tempo in (.9, 1.0, 1.15):
            s = FakeStimme(tempo)
            audio, wert = render.satz_sprechen(s, satz)
            self.assertAlmostEqual(wert["silbenProSekunde"], render.TARGET_RATE, delta=.06)
            self.assertAlmostEqual(len(audio) / s.rate, spoken_syllables(satz) / render.TARGET_RATE, delta=.12)

    def test_tempo_change_is_limited(self):
        # Stärkere Eingriffe schaden der Betonung (Anwender, 28.12.2026).
        for tempo, faktor in ((.5, render.FAKTOR_RANGE[0]), (2, render.FAKTOR_RANGE[1])):
            self.assertEqual(render.satz_sprechen(FakeStimme(tempo), "Der Leiter des Stabes bestätigt den Eingang.")[1]["faktor"], faktor)

    def test_tempo_change_keeps_the_pitch(self):
        rate = 24000
        ton = (8000 * np.sin(2 * np.pi * 150 * np.arange(2 * rate) / rate)).astype(np.int16)
        for faktor in (.87, 1.2):
            neu = render.tempo_anpassen(ton, rate, faktor)
            self.assertAlmostEqual(len(neu) / len(ton), faktor, delta=.03)
            stueck = neu[4000:28000].astype(float)
            self.assertAlmostEqual(np.argmax(np.abs(np.fft.rfft(stueck))) * rate / len(stueck), 150, delta=2)

    def test_pauses_inside_a_sentence_do_not_count(self):
        rate = 22050
        ton = np.full(rate, 4000, np.int16)
        self.assertAlmostEqual(render.sprechzeit(np.concatenate([ton, np.zeros(rate // 2, np.int16), ton]), rate), 2.0, delta=0.05)


class RecordedSpeechTests(unittest.TestCase):
    """sprache/: jeder Satz ist gesprochen, vollständig und in sinnvollem Tempo."""

    def test_every_sentence_is_recorded(self):
        index = json.loads((ORDNER / "index.json").read_text(encoding="utf-8"))["saetze"]
        soll = {s: film for film, f in erzeugen.filme().items() for a in erzeugen.absaetze(f) for s in sentences(a)}
        self.assertEqual({s: e["film"] for s, e in index.items()}, soll, "Texte geändert: sprache_erzeugen.py ausführen")

    def test_recordings_match_length_and_loudness(self):
        stimme, pegel = Stimme(), {}
        for satz, e in stimme.saetze.items():
            audio = stimme.sprechen(satz)
            n = spoken_syllables(satz)
            if n >= render.MIN_SYLLABLES_FOR_RATE:
                self.assertTrue(3.2 <= n / render.sprechzeit(audio, stimme.rate) <= 6.8, (satz, n / render.sprechzeit(audio, stimme.rate)))
            self.assertEqual((audio[0], audio[-1]), (0, 0))
            self.assertLess(np.abs(audio.astype(np.int32)).max(), 32700, satz)
            pegel.setdefault(e["film"], []).append(audio)
        for film, teile in pegel.items():
            x = np.concatenate(teile) / 32768
            self.assertAlmostEqual(np.sqrt((x[np.abs(x) > .01] ** 2).mean()), erzeugen.SPRECHPEGEL, delta=.012, msg=film)

    def test_missing_sentence_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "sprache_erzeugen.py"):
            Stimme().sprechen("Diesen Satz gibt es nicht.")


class SpeechToolTests(unittest.TestCase):
    rate = 24000

    def test_comparison_ignores_spelling_of_numbers_and_abbreviations(self):
        self.assertEqual(erzeugen.verstanden("S4 – Versorgung liest die SKKM-Richtlinie.", "S vier Versorgung liest die S K K M Richtlinie"), 1)
        self.assertLess(erzeugen.verstanden("Die Bestätigung fehlt noch.", "Die Bestätigung fehlt."), .95)

    def test_sentence_starts_follow_the_recognised_words(self):
        worte = [["Erster", 0.1], ["Satz.", 0.6], ["Zweiter", 1.9], ["Satz", 2.4], ["hier.", 2.8]]
        self.assertEqual(erzeugen.zuordnen(["Erster Satz.", "Zweiter Satz hier."], worte), [1.9])

    def test_absatz_is_split_in_the_silence(self):
        ton, still = np.full(self.rate, .2), np.zeros(self.rate // 2)
        teile = erzeugen.teilen(np.concatenate([ton, still, ton]), self.rate, [["Eins.", 0], ["Zwei.", 1.5]], ["Eins.", "Zwei."])
        self.assertEqual(len(teile), 2)
        for t in teile:
            self.assertAlmostEqual(np.count_nonzero(t), self.rate, delta=10)

    def test_breath_in_the_pause_is_muted_but_words_stay(self):
        from unittest.mock import patch
        r = self.rate
        wort = .2 * np.sin(2 * np.pi * 140 * np.arange(r) / r)
        atem = .02 * np.random.default_rng(1).uniform(-1, 1, r // 2)
        still = np.zeros(r // 10)
        x = np.concatenate([still, wort, still, atem, still, wort, still])
        laut = [(10, 110), (180, 280)]
        db = np.where([any(a <= i < b for a, b in laut) for i in range(len(x) * 100 // r)], -17.0, -39.0)
        for a, b in ((0, 10), (110, 120), (170, 180), (280, 290)):
            db[a:b] = -140
        with patch.object(erzeugen, "stimmspur", return_value=(db, db > -20)):
            y = erzeugen.ohne_atem(x, r, [["Immer.", 0.1], ["Alle.", 1.8]], "Immer. Alle.")
        self.assertEqual(np.abs(y[int(1.25 * r):int(1.68 * r)]).max(), 0)
        for a, b in ((.12, 1.08), (1.82, 2.78)):
            np.testing.assert_array_equal(y[int(a * r):int(b * r)], x[int(a * r):int(b * r)])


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

    def test_word_ends_like_platz_are_no_burst(self):
        for satz in ("Kräfte brauchen einen Platz.", "Eingetragen sind nur sechs.", "Dann erscheint sie rechts.", "Betrieben wird sie von S6.", "Damit ist noch nichts."):
            self.assertTrue(zischt_am_ende(satz), satz)
        for satz in ("Der Eintrag ist gesperrt nun.", "Das ist die Kommunikation.", "Er prüft den Eingang.", "Sie öffnet das Formular."):
            self.assertFalse(zischt_am_ende(satz), satz)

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


class BreathLimitTests(unittest.TestCase):
    def test_sounds_with_a_closure_are_not_cut(self):
        # „im Text. Sprechen“: In „xt“ und „Sp“ liegt eine kurze Lücke. Dahinter kommt ein lauter Zischlaut, der zum Wort gehört.
        from unittest.mock import patch
        r = 24000
        x = np.full(int(2.6 * r), .1)
        db = np.full(260, -80.0)
        db[10:80] = -17                      # Text, stimmhaft
        db[80:84], db[88:98] = -35, -22      # Verschluss, dann „st“
        db[115:140] = -38                    # Atemzug
        db[160:172], db[172:178] = -22, -60  # „Sch“, Verschluss von „p“
        db[178:250] = -17
        v = np.zeros(260, bool)
        v[10:80] = v[178:250] = True
        with patch.object(erzeugen, "stimmspur", return_value=(db, v)):
            y = erzeugen.ohne_atem(x, r, [["Text.", 0.1], ["Sprechen.", 1.6]], "Text. Sprechen.")
        np.testing.assert_array_equal(y[int(.12 * r):int(.97 * r)], x[int(.12 * r):int(.97 * r)])
        self.assertEqual(np.abs(y[int(1.15 * r):int(1.4 * r)]).max(), 0)
        np.testing.assert_array_equal(y[int(1.61 * r):int(2.45 * r)], x[int(1.61 * r):int(2.45 * r)])


class PronunciationTests(unittest.TestCase):
    def test_abbreviations_are_written_out(self):
        self.assertEqual(spoken_text("LtStb, z. B. S2 – Lage"), "Leiter des Stabes, zum Beispiel S zwei, Lage")
        self.assertEqual(spoken_text("ÖBFV-Behelf E-31, BAWZ"), "Ö B F V-Behelf E 31, B A W Z")

    def test_syllables(self):
        for wort, n in (("Stabsstelle", 3), ("Aufgaben", 3), ("Feuerwehr", 3), ("Dateiablage", 5), ("Information", 4), ("Quelle", 2)):
            self.assertEqual(syllables(wort), n, wort)


if __name__ == "__main__":
    unittest.main()
