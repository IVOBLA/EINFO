"""Sprecherstimme der Hilfevideos: fertig gesprochene Sätze aus dem Ordner sprache/.

Der Anwender hat die Stimme am 28.12.2026 aus sechs Hörproben gewählt (Qwen3-TTS, Mann; künstlich erzeugt, keine echte Person).
sprache_erzeugen.py spricht damit jede Szene als ganzen Absatz, prüft sie, entfernt Atemgeräusche und legt je Film eine Tondatei ab.
Die Produktion braucht deshalb kein Sprachmodell, und jede Neuproduktion klingt genau wie die freigegebene Fassung.
"""
import json
import subprocess
from pathlib import Path

import numpy as np

ORDNER = Path(__file__).with_name("sprache")
RATE = 24000


class Stimme:
    """Liefert die gesprochenen Sätze in ihrem natürlichen Tempo."""
    rate = RATE

    def __init__(self, ordner=ORDNER):
        self.ordner = Path(ordner)
        self.saetze = json.loads((self.ordner / "index.json").read_text(encoding="utf-8"))["saetze"]
        self._filme = {}

    def _film(self, film):
        if film not in self._filme:
            r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(self.ordner / (film + ".opus")), "-ac", "1", "-ar", str(self.rate),
                                "-f", "s16le", "-"], capture_output=True, check=True)
            self._filme[film] = np.frombuffer(r.stdout, "<i2").astype(np.int16)
        return self._filme[film]

    def sprechen(self, satz):
        """Satz -> int16-Samples (mono, self.rate) ohne Stille am Anfang und Ende."""
        e = self.saetze.get(satz)
        if e is None:
            raise ValueError("Satz noch nicht gesprochen (sprache_erzeugen.py ausführen): " + satz)
        audio = self._film(e["film"])[round(e["von"] * self.rate):round(e["bis"] * self.rate)].copy()
        if len(audio) < round((e["bis"] - e["von"]) * self.rate) - 2 or np.abs(audio.astype(np.int32)).max() < 300:
            raise ValueError("Sprachdatei unvollständig: " + satz)
        n = min(len(audio) // 2, int(0.01 * self.rate))   # kurz ein- und ausblenden, damit der Übergang zur Pause nicht knackt
        blende = np.linspace(0, 1, n)
        audio[:n] = audio[:n] * blende
        audio[len(audio) - n:] = audio[len(audio) - n:] * blende[::-1]
        return audio
