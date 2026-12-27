"""Aussprache und Sprechrate der Hilfevideos (gemeinsam für Produktion und Prüfung).

* spoken_text(): Untertiteltext -> Text für die Sprachausgabe (Abkürzungen ausgeschrieben).
* syllables(): Silbenzahl des Textes, für die Haltezeit bei der Aufnahme und die Sprechrate der fertigen Filme.
Die Tabelle liegt in aussprache.json, damit auch pacing.mjs (Aufnahme) dieselbe
Sprechdauer schätzt wie die Produktion.
"""
import json
import re
from pathlib import Path

_TABLE = json.loads((Path(__file__).with_name("aussprache.json")).read_text(encoding="utf-8"))
TARGET_SPS = float(_TABLE["zielSilbenProSekunde"])
# Pausen wie im Unterricht: Nach jedem Satz Zeit zum Mitdenken, nach einer Frage etwas mehr.
PAUSEN = {k: float(v) for k, v in _TABLE["pausen"].items() if k != "beschreibung"}
_RULES = [(re.compile(r["muster"], re.I if r.get("ignoreCase") else 0), r["ersatz"]) for r in _TABLE["regeln"]]

_KERN = re.compile(r"äu|eu|ei|ai|au|ie|ee|aa|oo|[aeiouyäöü]")


def spoken_text(text):
    out = text
    for pattern, repl in _RULES:
        out = pattern.sub(repl, out)
    return re.sub(r"\s{2,}", " ", out).strip()


def syllables(text):
    """Silben über Vokale und Doppellaute; Wörter ohne Vokal zählen eine."""
    count = 0
    for word in re.findall(r"[\wÄÖÜäöüß]+", text):
        if word.isdigit():
            count += max(1, len(word))  # „15“ ≈ „fünf-zehn“; grob, aber stabil
            continue
        count += len(_KERN.findall(word.lower().replace("tion", "tjon").replace("qu", "qw"))) or 1
    return count


def spoken_syllables(text):
    return syllables(spoken_text(text))


def sentences(text):
    """Satzweise Zerlegung; Abkürzungen mit Punkt und Dezimalzahlen trennen keinen Satz."""
    protected = re.sub(r'\b(?:z\.\s*B\.|d\.\s*h\.|u\.\s*a\.|bzw\.|Nr\.|ca\.|usw\.)', lambda m: m[0].replace('.', '\uE000'), text, flags=re.I)
    protected = re.sub(r'(?<=\d)\.(?=\d)', '\uE000', protected)
    return [s.replace('\uE000', '.').strip() for s in re.split(r'(?<=[.!?])\s+', protected.strip()) if s.strip()]


def pause_nach(satz):
    return PAUSEN["frage"] if satz.rstrip().endswith("?") else PAUSEN["satz"]


def estimated_seconds(text, lead=PAUSEN["vorlauf"]):
    """Erwartete Sprechdauer bei der Zielrate (für Haltezeiten und statische Prüfungen)."""
    parts = sentences(text)
    return lead + sum(spoken_syllables(s) / TARGET_SPS for s in parts) + sum(map(pause_nach, parts[:-1]))
