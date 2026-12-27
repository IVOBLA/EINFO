"""Sprecherstimme der Hilfevideos: Supertonic 3 über sherpa-onnx (lokal, ohne Internetdienst und ohne Grafikkarte).

Der Anwender hat die Stimme am 26.12.2026 aus fünf Hörproben gewählt (Probe B, männlich, mittlere Tonlage).
Das Modell liest den ausgeschriebenen Text des ganzen Satzes, die Satzmelodie kommt also vom Modell selbst.
Abkürzungen und Wörter, die es falsch liest, stehen in aussprache.json unter „regeln“ in Sprechschreibweise.
"""
from pathlib import Path

import numpy as np

from speech import spoken_text

SPRECHER = 5
SCHRITTE = 12
# Fester Startwert: Derselbe Satz klingt in jeder Produktion gleich, eine Freigabe gilt also auch nach einer Neuproduktion.
# Weitere Startwerte nur für Sätze, die mit dem ersten nicht gelingen (final_candidate.satz_sprechen).
STARTWERTE = (7, 11, 23, 42)
# Feste Verstärkung statt Aussteuern je Satz: Das Modell spricht gleichmäßig laut, einzelne Spitzen sollen das nicht verschieben.
VERSTAERKUNG = 1.6


class Stimme:
    """Lädt das Stimmmodell einmal und spricht beliebig viele Sätze."""

    def __init__(self, ordner):
        import sherpa_onnx
        o = Path(ordner)
        modell = sherpa_onnx.OfflineTtsSupertonicModelConfig(*(str(o / f) for f in (
            "duration_predictor.int8.onnx", "text_encoder.int8.onnx", "vector_estimator.int8.onnx", "vocoder.int8.onnx",
            "tts.json", "unicode_indexer.bin", "voice.bin")))
        self.tts = sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(
            model=sherpa_onnx.OfflineTtsModelConfig(supertonic=modell, num_threads=2), max_num_sentences=1))
        self.rate = self.tts.sample_rate

    def _erzeugen(self, text, tempo, startwert):
        import sherpa_onnx
        g = sherpa_onnx.GenerationConfig()
        g.sid, g.speed, g.num_steps = SPRECHER, tempo, SCHRITTE
        g.extra = {"lang": "de", "seed": str(startwert)}
        return np.asarray(self.tts.generate(text, g).samples, np.float32)

    def sprechen(self, satz, tempo, startwert=STARTWERTE[0]):
        """Satz -> int16-Samples (mono, self.rate) ohne Stille am Anfang und Ende."""
        ton = self._erzeugen(spoken_text(satz), tempo, startwert)
        if not len(ton) or float(np.abs(ton).max()) < 1e-3:
            raise ValueError("Sprachausgabe ohne Ton: " + satz)
        audio = np.clip(ton * VERSTAERKUNG * 32767, -32767, 32767).astype(np.int16)
        laut = np.nonzero(np.abs(audio.astype(np.int32)) > 260)[0]
        audio = audio[max(0, laut[0] - int(0.05 * self.rate)):laut[-1] + int(0.10 * self.rate)].copy()
        # Kurz ein- und ausblenden, damit der Übergang zur Pause nicht knackt.
        n = min(len(audio) // 2, int(0.01 * self.rate))
        blende = np.linspace(0, 1, n)
        audio[:n] = audio[:n] * blende
        audio[len(audio) - n:] = audio[len(audio) - n:] * blende[::-1]
        return audio
