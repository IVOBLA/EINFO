"""Aussprache und Sprechrate der Hilfevideos (gemeinsam für Produktion und Prüfung).

* spoken_text(): Untertiteltext -> Text für die Sprachsynthese. Abkürzungen, die
  buchstabiert werden (SKKM, BAWZ, ÖBFV …), und englische Ausdrücke (E-Mail)
  werden so umgeschrieben, dass das deutsche Piper-Modell sie richtig spricht.
  Die Untertitel behalten die Schreibweise.
* syllables(): Silbenzahl des gesprochenen Textes; Grundlage für die
  einheitliche Sprechrate (TARGET_SPS) in final_candidate.voice() und für die
  Tempo-Prüfung (pacing_report.py).
Die Tabelle liegt in aussprache.json, damit auch pacing.mjs (Aufnahme) dieselbe
Sprechdauer schätzt wie die Produktion.
"""
import json
import re
from pathlib import Path

_TABLE = json.loads((Path(__file__).with_name("aussprache.json")).read_text(encoding="utf-8"))
TARGET_SPS = float(_TABLE["zielSilbenProSekunde"])
_RULES = [(re.compile(r["muster"], re.I if r.get("ignoreCase") else 0), r["ersatz"]) for r in _TABLE["regeln"]]


def spoken_text(text):
    out = text
    for pattern, repl in _RULES:
        out = pattern.sub(repl, out)
    return re.sub(r"\s{2,}", " ", out).strip()


def syllables(text):
    """Silben über Vokalgruppen; Wörter ohne Vokal (einzelne Buchstaben, Ziffern) zählen als eine Silbe."""
    count = 0
    for word in re.findall(r"[\wÄÖÜäöüß]+", text):
        if word.isdigit():
            count += max(1, len(word))  # „15“ ≈ „fünf-zehn“; grob, aber stabil
            continue
        count += len(re.findall(r"[aeiouyäöü]+", word.lower())) or 1
    return count


def spoken_syllables(text):
    return syllables(spoken_text(text))


def sentences(text):
    """Satzweise Zerlegung; Abkürzungen mit Punkt und Dezimalzahlen trennen keinen Satz."""
    protected = re.sub(r'\b(?:z\.\s*B\.|d\.\s*h\.|u\.\s*a\.|bzw\.|Nr\.|ca\.|usw\.)', lambda m: m[0].replace('.', '\uE000'), text, flags=re.I)
    protected = re.sub(r'(?<=\d)\.(?=\d)', '\uE000', protected)
    return [s.replace('\uE000', '.').strip() for s in re.split(r'(?<=[.!?])\s+', protected.strip()) if s.strip()]


def estimated_seconds(text, pause=0.35, lead=0.45):
    """Erwartete Sprechdauer bei der Zielrate (für Haltezeiten und statische Prüfungen)."""
    parts = sentences(text)
    return lead + sum(spoken_syllables(s) / TARGET_SPS for s in parts) + pause * max(0, len(parts) - 1)
