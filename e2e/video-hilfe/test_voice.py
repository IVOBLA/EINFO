import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
import final_candidate as render
from speech import spoken_text, spoken_syllables, TARGET_SPS


def fake_piper(calls, slow_short=0.0, ):
    """Piper-Ersatz: Dauer proportional zu length-scale und Silben; kurze Sätze optional langsamer (wie das echte Modell)."""
    def run(*args, **kwargs):
        if args[0] == "piper":
            text = kwargs["input"].decode().strip()
            scale = float(args[args.index("--length-scale")+1])
            calls.append((text, scale))
            syl = max(1, sum(1 for _ in text.split()))
            from speech import syllables
            syl = syllables(text)
            bias = 1 + (slow_short if syl < 20 else 0)
            seconds = syl / TARGET_SPS * scale / render.LENGTH_SCALE * bias
            run.last = seconds
            out = Path(args[args.index("--output-file")+1])
        else:
            assert not any("atempo" in a for a in args), "Kein atempo im Ton"
            out = Path(args[-1])
        with wave.open(str(out), "wb") as clip:
            clip.setparams((1, 2, render.RATE, 0, "NONE", "not compressed"))
            clip.writeframes(b"\0\0" * round(render.RATE * run.last))
    run.last = 1
    return run


class VoiceTests(unittest.TestCase):
    def test_sentences_preserve_clauses_and_abbreviations(self):
        text = "Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft. Anschließend speichern."
        self.assertEqual(render.sentences(text), ["Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft.", "Anschließend speichern."])

    def test_whole_sentences_at_target_rate_without_atempo(self):
        text = "Dieser lange Satz wird vollständig und ohne Unterbrechung gesprochen, damit auch die Betonung bis zum Satzende erhalten bleibt. Danach folgt ein kurzer Satz."
        calls = []
        with tempfile.TemporaryDirectory() as tmp, patch.object(render, "run", side_effect=fake_piper(calls)):
            _, captions, duration = render.voice(text, Path("model"), Path(tmp))
        # Bereits richtiges Tempo: genau ein Aufruf je ganzem Satz, feste length-scale.
        self.assertEqual([c[0] for c in calls], [spoken_text(s) for s in render.sentences(text)])
        self.assertTrue(all(c[1] == render.LENGTH_SCALE for c in calls))
        self.assertTrue(all(a < b for a, b, _ in captions))
        self.assertTrue(all(a[1] <= b[0] + 1e-8 for a, b in zip(captions, captions[1:])))
        self.assertGreater(len(captions), len(calls))

    def test_slow_sentence_is_resynthesized_to_uniform_rate(self):
        # Kurze Sätze spricht Piper langsamer: sie werden mit kleinerer length-scale neu erzeugt.
        text = "Der Leiter des Stabes bestätigt den Eingang. Dieser zweite Satz ist bewusst deutlich länger und enthält viele Silben, damit er nicht betroffen ist."
        calls = []
        with tempfile.TemporaryDirectory() as tmp, patch.object(render, "run", side_effect=fake_piper(calls, slow_short=0.25)):
            render.voice(text, Path("model"), Path(tmp))
        rates = [r["silbenProSekunde"] for r in render.voice.rates]
        mean = sum(rates) / len(rates)
        self.assertTrue(all(abs(r / mean - 1) <= 0.10 for r in rates), rates)
        self.assertTrue(all(abs(r / TARGET_SPS - 1) <= render.RATE_TOLERANCE + 1e-6 for r in rates), rates)
        self.assertLess(render.voice.rates[0]["lengthScale"], render.LENGTH_SCALE)
        lo, hi = render.LENGTH_SCALE_RANGE
        self.assertTrue(all(lo <= c[1] <= hi for c in calls))


class PronunciationTests(unittest.TestCase):
    def test_abbreviations_are_spelled(self):
        self.assertEqual(spoken_text("BAWZ und ÖBFV"), "B A W Z und Ö B F V")
        self.assertIn("S K K M", spoken_text("Laut SKKM"))
        self.assertEqual(spoken_text("LtStb"), "Leiter des Stabes")

    def test_english_email_spoken_english(self):
        for word in ("E-Mail", "eMail", "Email", "E-Mails"):
            self.assertTrue(spoken_text(word).startswith("Ihmäil"), word)
        self.assertEqual(spoken_text("E-Mail-Postfach"), "Ihmäil-Postfach")

    def test_subtitles_keep_original_spelling(self):
        # Untertitel kommen aus dem Originaltext; nur die Synthese erhält die Umschreibung.
        text = "Die E-Mail geht an BAWZ."
        self.assertEqual(render.sentences(text), [text])
        self.assertGreaterEqual(spoken_syllables(text), 9)


if __name__ == "__main__":
    unittest.main()
