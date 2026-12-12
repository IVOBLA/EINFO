import json
import re
import unittest
from pathlib import Path
from final_candidate import role_spans, intro_scene
from person_scenes import INTRO, ROLE_LABEL, intro_frame, intro_roles_label
from speech import sentences

CATALOG = json.loads((Path(__file__).resolve().parents[2] / "docs" / "video-hilfe" / "katalog.json").read_text(encoding="utf-8"))
THEMES = {e["datei"]: e for e in CATALOG["themen"]}
ROUTES_CAT = {e["datei"]: e for e in CATALOG["meldewege"]}
ALIAS = {"alle": "Alle"}


class Roles(unittest.TestCase):
    def test_constant(self):
        self.assertEqual(role_spans({'role':'S2'},0,4),[(0,4,'S2 – Lage')])
    def test_transition(self):
        meta={'startRole':'MS','endRole':'LTSTB','roleEvents':[{'ms':12000,'role':'NICHT_ANGEMELDET'},{'ms':12500,'role':'LTSTB'}]}
        self.assertEqual(role_spans(meta,10,5),[(0,2,'Meldestelle'),(2,2.5,'Anmeldung / Rollenwechsel'),(2.5,5,'Leiter des Stabes')])
    def test_missing(self):
        with self.assertRaises(ValueError):role_spans({},0,1)
        with self.assertRaises(ValueError):role_spans({'startRole':'MS','endRole':'S2'},0,1)


class Responsibility(unittest.TestCase):
    """Auftrag 2.1: SKKM-Zuständigkeit am Videoanfang, mit Quelle im Katalog."""

    def test_every_theme_has_responsibility_with_source(self):
        self.assertEqual(len(THEMES), 15)
        for name, e in {**THEMES, **ROUTES_CAT}.items():
            self.assertTrue(e.get("zustaendig"), name)
            self.assertTrue(e.get("zustaendigkeit_quelle"), name)
            self.assertIn(name, INTRO, name)

    def test_catalog_roles_match_intro(self):
        for name, e in THEMES.items():
            roles = tuple(ALIAS.get(r, r) for r in e["zustaendig_rollen"])
            self.assertEqual(INTRO[name][0], roles, name)

    def test_views_used_by_several_staff_functions(self):
        for name in ("02-einsatzstellen", "03-abschnitte", "04-kraefte"):
            self.assertGreaterEqual(len(INTRO[name][0]), 2, name)
            self.assertNotIn("Alle", INTRO[name][0], name)

    def test_first_sentence_names_all_responsible_roles(self):
        for name, (roles, _kind, _title, speech) in INTRO.items():
            first = sentences(speech)[0]
            for role in roles:
                if role == "Alle":
                    self.assertRegex(first, r"\balle (Stabsfunktionen|Stabsstellen|Sachgebiete)\b", (name, first))
                else:
                    self.assertIn(ROLE_LABEL[role], first, (name, first))

    def test_multi_role_intro_says_what_each_role_does_and_who_operates(self):
        for name in ("02-einsatzstellen", "03-abschnitte", "04-kraefte", "11-protokolle"):
            roles, _k, _t, speech = INTRO[name]
            rest = " ".join(sentences(speech)[1:])
            for role in roles:
                short = "Meldestelle" if role == "Meldestelle" else role
                self.assertRegex(rest, rf"\b{short}\b", (name, role))
            self.assertRegex(speech, r"Im Video bedient (S\d|der Leiter des Stabes)", name)

    def test_unclear_source_claims_no_role(self):
        # Pegel ist in den Quellen nicht geregelt: Katalog vermerkt es, das Video behauptet keine Rolle dafür.
        self.assertIn("nicht eindeutig", THEMES["10-wetter-pegel"]["zustaendigkeit_quelle"])
        self.assertIn("nicht ausdrücklich", INTRO["10-wetter-pegel"][3])

    def test_intro_scene_label_lists_all_roles(self):
        meta = intro_scene("04-kraefte", lambda: "x")[4]
        self.assertEqual(meta["animationRoles"], "Zuständig: S1 – Personal und S3 – Einsatz")
        self.assertEqual(intro_roles_label(("Alle",)), "alle Stabsfunktionen")

    def test_intro_frames_render_for_all_videos(self):
        for name in INTRO:
            img = intro_frame(name, 2.0)
            self.assertEqual(img.size, (1920, 1080), name)


if __name__ == '__main__':
    unittest.main()
