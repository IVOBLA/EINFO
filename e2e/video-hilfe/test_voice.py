import tempfile
import unittest
import wave
from pathlib import Path
from unittest.mock import patch
import final_candidate as render

class VoiceTests(unittest.TestCase):
    def test_sentences_preserve_clauses_and_abbreviations(self):
        text = "Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft. Anschließend speichern."
        self.assertEqual(render.sentences(text), ["Die Meldung enthält z. B. einen Auftrag; danach wird sie geprüft.", "Anschließend speichern."])

    def test_no_subtitle_driven_synthesis_or_tempo_changes(self):
        text = "Dieser lange Satz wird vollständig und ohne Unterbrechung gesprochen, damit auch die Betonung bis zum Satzende erhalten bleibt. Danach folgt ein kurzer Satz."
        calls = []
        def fake_run(*args, **kwargs):
            if args[0] == "piper":
                calls.append((args, kwargs["input"].decode().strip()))
                out = Path(args[args.index("--output-file")+1])
            else:
                self.assertFalse(any("atempo" in arg for arg in args))
                out = Path(args[-1])
            with wave.open(str(out), "wb") as clip:
                clip.setparams((1,2,render.RATE,0,"NONE","not compressed"))
                clip.writeframes(b"\0\0"*render.RATE)
        with tempfile.TemporaryDirectory() as tmp, patch.object(render,"run",side_effect=fake_run):
            _, captions, duration = render.voice(text, Path("model"), Path(tmp))
        self.assertEqual([x[1] for x in calls], render.sentences(text))
        self.assertTrue(all(x[0][x[0].index("--length-scale")+1] == str(render.LENGTH_SCALE) for x in calls))
        self.assertGreater(len(captions),len(calls))
        self.assertAlmostEqual(duration,2+render.SENTENCE_PAUSE+render.LEAD_SILENCE,places=3)
        self.assertTrue(all(a < b for a,b,_ in captions))
        self.assertTrue(all(a[1]<=b[0]+1e-8 for a,b in zip(captions,captions[1:])))

if __name__ == "__main__":
    unittest.main()
