"""Sprecherstimme der Hilfevideos: Lautschrift und Sprachausgabe mit Piper (lokal, ohne Internetdienst).

espeak-ng liefert für viele zusammengesetzte Fachwörter eine falsche Lautschrift („Einsatz-tag-EH-buch“,
„Aufgabenboard“ englisch, „Stabsstelle“ mit kurzem a). Deshalb wird der ganze Satz zuerst von espeak-ng
in Lautschrift umgesetzt, danach werden die Wörter aus aussprache.json (lautschrift) ersetzt. Piper erhält
die Lautfolge des vollständigen Satzes; so bleibt die Satzmelodie erhalten.
"""
import json
import re
import unicodedata
from pathlib import Path

import numpy as np

from speech import spoken_text

LAUTSCHRIFT = json.loads(Path(__file__).with_name("aussprache.json").read_text(encoding="utf-8"))["lautschrift"]
_WORTE = re.compile(r"(?<![\w-])(" + "|".join(sorted(map(re.escape, LAUTSCHRIFT), key=len, reverse=True)) + r")(?![\w])")
_STRESS = "ˈˌ"
_VOKALE = "aeiouyæøœɐɑɒɔəɘɚɛɜɪʊʏʌ"


def _muster(laute):
    """Lautfolge als Suchmuster ohne Rücksicht auf Betonungszeichen (die hängen vom Satz ab)."""
    kern = [re.escape(c) for c in laute if c not in _STRESS and not c.isspace()]
    return re.compile(rf"[{_STRESS}]*" + rf"[{_STRESS}\s]*".join(kern))


def silben(laute):
    """Silben = Vokalkerne der Lautschrift; Diphthonge zählen einmal."""
    laute = unicodedata.normalize("NFC", re.sub(f"[{_STRESS}ː]", "", laute))
    laute = re.sub(r"aɪ|aʊ|ɔø|ɔɪ|eɪ|ʊɐ|iʲə", "a", laute)
    return sum(c in _VOKALE for c in laute)


class Stimme:
    """Lädt das Stimmmodell einmal und spricht beliebig viele Sätze."""

    def __init__(self, model):
        from piper import PiperVoice
        self.voice = PiperVoice.load(str(model))
        self.rate = self.voice.config.sample_rate
        self._cache = {}

    def _espeak(self, text):
        if text not in self._cache:
            self._cache[text] = unicodedata.normalize("NFC", "".join("".join(s) for s in self.voice.phonemize(text)))
        return self._cache[text]

    def lautschrift(self, satz):
        text = spoken_text(satz)
        laute = self._espeak(text)
        pos = 0
        for wort in _WORTE.findall(text):
            treffer = _muster(self._espeak(wort).strip(" .,")).search(laute, pos)
            if not treffer:
                return self._zerlegt(text)
            laute = laute[:treffer.start()] + LAUTSCHRIFT[wort] + laute[treffer.end():]
            pos = treffer.start() + len(LAUTSCHRIFT[wort])
        return laute

    def _zerlegt(self, text):
        """Ersatzweg, wenn espeak-ng ein Wort im Satz anders verschleift als allein."""
        teile = []
        for teil in _WORTE.split(text):
            teile.append(LAUTSCHRIFT[teil] if teil in LAUTSCHRIFT else self._espeak(teil).strip() if re.search(r"\w", teil) else teil.strip())
        return re.sub(r"\s+([.,:;!?])", r"\1", " ".join(t for t in teile if t))

    def sprechen(self, satz, scale):
        """Satz -> int16-Samples (mono, self.rate) ohne Stille am Anfang und Ende."""
        from piper import SynthesisConfig
        # Lautschrift direkt an das Modell geben, nicht als [[…]]-Block über synthesize(): Piper 1.3 hängt hinter
        # einen Block einen leeren Satz an und verstärkt dessen Grundrauschen auf volle Lautstärke (Rauschstoß).
        # NFD wie bei Piper selbst: „ç“ (ich, nichts) besteht für das Modell aus c und Cedille.
        laute = list(unicodedata.normalize("NFD", self.lautschrift(satz)).strip())
        config = SynthesisConfig(length_scale=scale, noise_scale=0.6, noise_w_scale=0.35)
        ton = np.asarray(self.voice.phoneme_ids_to_audio(self.voice.phonemes_to_ids(laute), config), np.float32).reshape(-1)
        spitze = float(np.abs(ton).max()) if len(ton) else 0.0
        if spitze < 1e-3:
            raise ValueError("Sprachausgabe ohne Ton: " + satz)
        audio = np.clip(ton / spitze * 32767, -32767, 32767).astype(np.int16)
        laut = np.nonzero(np.abs(audio.astype(np.int32)) > 260)[0]
        return audio[max(0, laut[0] - int(0.05 * self.rate)):laut[-1] + int(0.10 * self.rate)]
