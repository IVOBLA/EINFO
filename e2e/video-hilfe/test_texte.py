"""Sprechertexte: keine doppelten Beschreibungen, richtige Rollen, Lautschrift vorhanden."""
import difflib
import json
import re
import unittest
from pathlib import Path

from speech import sentences

HIER = Path(__file__).resolve().parent
FILME = json.loads((HIER / "sprechertexte.json").read_text(encoding="utf-8"))["filme"]
KATALOG = json.loads((HIER.parents[1] / "docs" / "video-hilfe" / "katalog.json").read_text(encoding="utf-8"))
# Ab dieser Ähnlichkeit (Wortfolge, 1 = gleich) gelten zwei Sätze als doppelt.
AEHNLICH = 0.65
STELLEN = {"Alle", "LtStb", "S1", "S2", "S3", "S4", "S5", "S6", "Meldestelle", "Bauhof"}


def abschnitte(film):
    for p in film["intro"]:
        yield "intro", p["text"]
    yield from film["szenen"].items()
    for name, anim in film.get("animationen", {}).items():
        for p in anim["phasen"]:
            yield name, p["text"]


def worte(satz):
    return re.sub(r"\W+", " ", satz.lower()).split()


def doppelte(saetze):
    """Paare gleicher oder fast gleicher Sätze: [(Ähnlichkeit, Ort A, Ort B)]."""
    treffer = []
    for i, (ort_a, a) in enumerate(saetze):
        for ort_b, b in saetze[:i]:
            m = difflib.SequenceMatcher(None, worte(a), worte(b), autojunk=False)
            if m.real_quick_ratio() >= AEHNLICH and m.quick_ratio() >= AEHNLICH and m.ratio() >= AEHNLICH:
                treffer.append((round(m.ratio(), 2), ort_b + ": " + b, ort_a + ": " + a))
    return treffer


class Texte(unittest.TestCase):
    def test_no_duplicate_sentences_in_all_videos(self):
        saetze = [(film + "/" + ort, s) for film, f in FILME.items() for ort, text in abschnitte(f) for s in sentences(text)]
        self.assertGreater(len(saetze), 400)
        self.assertEqual(doppelte(saetze), [])

    def test_duplicate_check_finds_reworded_copy(self):
        self.assertEqual(len(doppelte([("a", "Speichern legt den Eintrag im Geschäftsbuch an."), ("b", "Speichern legt den neuen Eintrag im Geschäftsbuch an.")])), 1)

    def test_no_duplicate_animation_titles(self):
        titel = [a["titel"] for f in FILME.values() for a in f.get("animationen", {}).values()]
        self.assertEqual(len(titel), len(set(titel)))

    def test_no_duplicate_catalog_descriptions(self):
        eintraege = KATALOG["themen"] + KATALOG["meldewege"]
        self.assertEqual(len(eintraege), 23)
        for feld in ("titel", "zustaendig", "lernziel", "zustaendigkeit_quelle"):
            werte = [e[feld] for e in eintraege]
            self.assertEqual(len(werte), len(set(werte)), feld)

    def test_films_match_catalog(self):
        self.assertEqual(set(FILME), {e["datei"] for e in KATALOG["themen"] + KATALOG["meldewege"]})

    def test_roles_are_known(self):
        for name, f in FILME.items():
            for p in f["intro"]:
                self.assertLessEqual(set(p["zeigt"]), STELLEN, name)
            for a in f.get("animationen", {}).values():
                self.assertLessEqual(set(a["rollen"]), STELLEN, name)

    def test_role_named_in_text_is_shown(self):
        # Nennt die Anfangsszene eine Stelle, muss das Bild sie in diesem Moment hervorheben.
        for name, f in FILME.items():
            for p in f["intro"]:
                genannt = set(re.findall(r"\bS[1-6]\b", p["text"]))
                if "Leiter des Stabes" in p["text"]:
                    genannt.add("LtStb")
                self.assertLessEqual(genannt, set(p["zeigt"]) | ({"LtStb", "S1", "S2", "S3", "S4", "S5", "S6"} if "Alle" in p["zeigt"] else set()), (name, p["text"]))

    def test_distribution_shows_exactly_the_named_recipients(self):
        # Früher zeigte ein Film S3, obwohl der Text S4 nannte.
        for name, f in FILME.items():
            verteilung = f.get("animationen", {}).get("distribute")
            if not verteilung:
                continue
            text = " ".join(p["text"] + " " + p["bild"] for p in verteilung["phasen"])
            sachgebiete = set(re.findall(r"\bS[1-6]\b", text))
            gezeigt = {r for r in verteilung["rollen"][1:] if r != "LtStb"}
            self.assertEqual(sachgebiete, gezeigt, name)

    def test_no_wrong_statements_from_earlier_versions(self):
        alles = " ".join(t for f in FILME.values() for _o, t in abschnitte(f))
        for falsch in ("In dieser Sequenz arbeitet", "Pegelstände nennt die Richtlinie nicht", "schwarzen Quadrate",
                       "Im Video bedient", "S3 hält damit den Bearbeitungsstand", "Meldet S4, dass eine Einheit"):
            self.assertNotIn(falsch, alles)


if __name__ == "__main__":
    unittest.main()
