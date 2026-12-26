import unittest
from pathlib import Path
from final_candidate import film_scenes, pruefe_texte
from person_scenes import FILME, ART, bewegung, route_frame, intro_frame, intro_personen, ohne_computer, STAB


MELDEWEGE = (Path(__file__).resolve().parents[1] / 'meldewege' / 'meldewege.spec.mjs').read_text(encoding='utf-8')


def original(text, after=None):
    return {'art': 'aufnahme', 'quelle': 'source', 'start': 0, 'laenge': 1, 'text': text, 'meta': {'after': after} if after else {}}


def folge(stem, *szenen):
    return [s.get('name') or 'bild' for s in film_scenes(stem, list(szenen))]


class RouteOrder(unittest.TestCase):
    def test_every_film_starts_with_responsibility(self):
        for stem in FILME:
            if not FILME[stem].get('animationen'):
                self.assertEqual(folge(stem, original('Bedienung')), ['intro', 'bild'])

    def test_paper_incoming_ms_carries_and_returns(self):
        # Der Leiter arbeitet nur am Ausdruck: Hin- und Rückweg folgen direkt auf den Druck.
        self.assertEqual(folge('Meldestelle-Eingang-LtStb-ohne-computer', original('Erfassen'), original('Drucken', ['handoff', 'return']), original('Einarbeiten'), original('Gesperrt', 'distribute'), original('Liste')),
                         ['intro', 'bild', 'bild', 'handoff', 'return', 'bild', 'bild', 'distribute', 'bild'])

    def test_missing_or_duplicate_marker_fails(self):
        with self.assertRaises(ValueError):
            folge('Stabsstelle-Ausgang-LtStb-ohne-computer', original('Drucken', 'handoff'))
        with self.assertRaises(ValueError):
            folge('Meldestelle-Eingang-LtStb-mit-computer', original('A', 'digital'), original('B', 'digital'))
        with self.assertRaises(ValueError):
            folge('Meldestelle-Eingang-LtStb-mit-computer', original('A', 'unbekannt'))

    def test_recording_must_match_script(self):
        stem = '07-sprache'
        texte = list(FILME[stem]['szenen'].values())
        pruefe_texte(stem, [original(t) for t in texte])
        with self.assertRaises(ValueError):
            pruefe_texte(stem, [original(t) for t in texte[:-1]])
        with self.assertRaises(ValueError):
            pruefe_texte(stem, [original(t) for t in reversed(texte)])

    def test_outgoing_is_forwarded_only_after_approval(self):
        # Vorgabe des Anwenders: Der Leiter bestätigt jeden Ausgang, bevor die Meldestelle ihn weiterleitet.
        # Einzige Ausnahme ist die direkte Kommunikation durch ein Sachgebiet selbst.
        # Ohne Computer zählt dazu auch die Rückfrage von ESAS: „Ok“ kommt vor dem Anruf.
        freigabe = {'Stabsstelle-Ausgang-LtStb-ohne-computer': ('done(m,n,true)', 'erledigt'),
                    'Meldestelle-Ausgang-LtStb-ohne-computer': ('done(m,n,true)', 'erledigt'),
                    'Meldestelle-Ausgang-LtStb-mit-computer': ("review(m,n,'kontrolle',false,true)", 'kontrolle')}
        self.assertEqual(set(freigabe), {stem for stem, f in FILME.items() if 'transmit' in f.get('animationen', {})})
        for stem, (aufruf, szene) in freigabe.items():
            ablauf = MELDEWEGE.split(f"label==='{stem}'")[1].split('else', 1)[0]
            self.assertIn(aufruf, ablauf.split("after('transmit')")[0], stem)
            self.assertRegex(FILME[stem]['szenen'][szene], 'Abzeichnung|unbestätigt', stem)
        self.assertIn('Nur bei dieser direkten Kommunikation', FILME['Stabsstelle-Ausgang-Direkt-Email-computer']['intro'][1]['text'])

    def test_s1_assigns_staging_only_after_arrival(self):
        # Vorgabe des Anwenders vom 26.12.2026: S1 besetzt Bereitstellungsraum und Reserve, aber erst nach dem Eintreffen.
        schritte = list(FILME['04-kraefte']['szenen'])
        self.assertLess(schritte.index('eingetroffen'), schritte.index('ziehen'))
        self.assertIn('S1', FILME['04-kraefte']['szenen']['ziehen'])
        self.assertIn('Kontaktdaten', FILME['14-kontakte']['szenen']['kachel'])
        self.assertIn('S6', FILME['03-abschnitte']['szenen']['ergebnis'])

    def test_no_print_by_ms_for_outgoing(self):
        # Ein Ausgang entsteht immer bei einer Stabsstelle: keine Vorlage durch die Meldestelle.
        for stem in ('Meldestelle-Ausgang-LtStb-ohne-computer', 'Meldestelle-Ausgang-LtStb-mit-computer'):
            self.assertNotIn('handoff', FILME[stem]['animationen'])


class Animation(unittest.TestCase):
    def test_every_animation_has_movement_and_text_per_phase(self):
        for stem, f in FILME.items():
            for name, a in f.get('animationen', {}).items():
                self.assertIn(name, ART, stem)
                self.assertGreaterEqual(len(bewegung(name, len(a['rollen']) - 1)), len(a['phasen']), (stem, name))
                for i in range(len(a['phasen'])):
                    self.assertEqual(route_frame(stem, name, i, 2.0, 2.0).size, (1920, 1080))

    def test_intro_shows_named_staff_functions(self):
        for stem in FILME:
            leute = intro_personen(stem)
            self.assertTrue(leute, stem)
            if 'Alle' in FILME[stem]['intro'][0]['zeigt']:
                self.assertEqual(tuple(leute), STAB, stem)  # „alle Stabsfunktionen“ heißt auch S4, S5, Leiter und Meldestelle
            self.assertEqual(intro_frame(stem, 0, 1.0).size, (1920, 1080))

    def test_leader_without_computer_has_no_screen(self):
        # Der Sprecher sagt „ohne Computer“, also darf dort keiner stehen.
        for stem in FILME:
            self.assertEqual(ohne_computer(stem, 'LtStb'), 'ohne-computer' in stem, stem)
            self.assertFalse(ohne_computer(stem, 'Meldestelle'))

    def test_highlight_follows_text(self):
        # Zwei Phasen mit verschiedenen Rollen ergeben verschiedene Bilder.
        self.assertNotEqual(intro_frame('04-kraefte', 1, 1.0).tobytes(), intro_frame('04-kraefte', 2, 1.0).tobytes())


if __name__ == '__main__':
    unittest.main()
