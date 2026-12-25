import json
import unittest
from pathlib import Path
from final_candidate import role_spans
from person_scenes import FILME, ROLE_LABEL, namen, zustaendig
from speech import sentences

CATALOG = json.loads((Path(__file__).resolve().parents[2] / "docs" / "video-hilfe" / "katalog.json").read_text(encoding="utf-8"))
THEMES = {e["datei"]: e for e in CATALOG["themen"]}
ROUTES_CAT = {e["datei"]: e for e in CATALOG["meldewege"]}
ALIAS = {"alle": "Alle"}


class Roles(unittest.TestCase):
    def test_constant(self):
        self.assertEqual(role_spans({'role':'S2'},0,4),[(0,4,'Stabsfunktion: S2 – Lage')])
    def test_transition(self):
        meta={'startRole':'MS','endRole':'LTSTB','roleEvents':[{'ms':12000,'role':'NICHT_ANGEMELDET'},{'ms':12500,'role':'LTSTB'}]}
        self.assertEqual(role_spans(meta,10,5),[(0,2,'Stabsfunktion: Meldestelle'),(2,2.5,'Stabsfunktion: Anmeldung / Rollenwechsel'),(2.5,5,'Stabsfunktion: Leiter des Stabes')])
    def test_missing(self):
        with self.assertRaises(ValueError):role_spans({},0,1)
        with self.assertRaises(ValueError):role_spans({'startRole':'MS','endRole':'S2'},0,1)


class Responsibility(unittest.TestCase):
    """SKKM-Zuständigkeit am Videoanfang, mit Quelle im Katalog."""

    def test_every_film_has_responsibility_with_source(self):
        self.assertEqual(len(THEMES), 16)
        for name, e in {**THEMES, **ROUTES_CAT}.items():
            self.assertTrue(e.get("zustaendig"), name)
            self.assertTrue(e.get("zustaendigkeit_quelle"), name)
            self.assertIn(name, FILME)

    def test_catalog_roles_match_intro(self):
        for name, e in THEMES.items():
            self.assertEqual(zustaendig(name), tuple(ALIAS.get(r, r) for r in e["zustaendig_rollen"]), name)

    def test_views_used_by_several_staff_functions(self):
        for name in ("02-einsatzstellen", "03-abschnitte", "04-kraefte"):
            self.assertGreaterEqual(len(zustaendig(name)), 2, name)
            self.assertNotIn("Alle", zustaendig(name), name)

    def test_first_sentence_names_all_responsible_roles(self):
        for name, film in FILME.items():
            first = sentences(film["intro"][0]["text"])[0]
            for role in zustaendig(name):
                if role == "Alle":
                    self.assertRegex(first, r"\balle (Stabsfunktionen|Stabsstellen|Sachgebiete)\b", (name, first))
                else:
                    self.assertIn(ROLE_LABEL[role], first, (name, first))

    def test_level_gauges_belong_to_s2(self):
        # E-31, Teil C Nr. 6 (S. 36): Pegelstände gehören zur Übersicht über die allgemeine Lage (S2).
        self.assertIn("Pegelstände", THEMES["10-wetter-pegel"]["zustaendigkeit_quelle"])
        self.assertIn("Pegelstände beobachtet S2", FILME["10-wetter-pegel"]["intro"][0]["text"])

    def test_decisions_are_made_by_the_incident_commander(self):
        self.assertIn("Entscheidung des Einsatzleiters", FILME["11-protokolle"]["szenen"]["etb_eintrag"])

    def test_role_list(self):
        self.assertEqual(namen(("S1", "S3")), "S1 – Personal und S3 – Einsatz")
        self.assertEqual(namen(("Alle",)), "alle Stabsfunktionen")


if __name__ == '__main__':
    unittest.main()
