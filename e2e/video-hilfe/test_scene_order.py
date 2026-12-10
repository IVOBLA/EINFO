import unittest
from final_candidate import ordered_scenes, route_scenes
from person_scenes import SCENES, ROUTES, INTRO

def original(text, after=None):
    return ('source',0,1,text,({'after':after} if after else {}),'original')

def make(name):
    return 'anim-'+name

class RouteOrder(unittest.TestCase):
    def test_paper_incoming_ms_carries_and_returns(self):
        # Der Leiter arbeitet nur am Ausdruck: Hin- und Rückweg folgen direkt auf den Druck.
        r=route_scenes('Meldestelle-Eingang-LtStb-ohne-computer',[original('Erfassen'),original('Drucken',['handoff','return']),original('MS pflegt ein'),original('Erledigt','distribute'),original('Übersicht')],make)
        self.assertEqual([x[0] for x in r],['source','source','anim-handoff','anim-return','source','source','anim-distribute','source'])
        self.assertEqual(r[2][4]['animationRoles'],'Meldestelle → Leiter des Stabes')
        self.assertEqual(ROUTES['Meldestelle-Eingang-LtStb-ohne-computer']['handoff'][1],'Meldestelle')

    def test_staff_outgoing_paper_delivers_to_ms(self):
        # Der Leiter arbeitet am Zettel; S2 bringt ihn zur Meldestelle, die vervollständigt, übermittelt und austeilt.
        r=route_scenes('Stabsstelle-Ausgang-LtStb-ohne-computer',[original('Erfassen'),original('Drucken',['handoff','deliver']),original('MS vervollständigt'),original('Druck gesperrt','transmit'),original('Erledigt','distribute')],make)
        self.assertEqual([x[0] for x in r],['source','source','anim-handoff','anim-deliver','source','source','anim-transmit','source','anim-distribute'])
        self.assertIn('Meldestelle',r[3][4]['animationRoles'])

    def test_ms_outgoing_paper_transmits_before_done(self):
        r=route_scenes('Meldestelle-Ausgang-LtStb-ohne-computer',[original('Übersicht','deliver'),original('Einarbeiten'),original('Druck gesperrt','transmit'),original('Erledigt','distribute')],make)
        self.assertEqual([x[0] for x in r],['source','anim-deliver','source','source','anim-transmit','source','anim-distribute'])

    def test_no_print_by_ms_for_outgoing(self):
        # Ein Ausgang entsteht immer bei einer Stabsstelle: keine Meldestellen-Druckanimation in 05/06.
        for stem in ('Meldestelle-Ausgang-LtStb-ohne-computer','Meldestelle-Ausgang-LtStb-mit-computer'):
            self.assertFalse(any(v[0]=='to_leader' for v in ROUTES[stem].values()))

    def test_missing_or_duplicate_marker_fails(self):
        with self.assertRaises(ValueError):
            route_scenes('Stabsstelle-Ausgang-LtStb-ohne-computer',[original('Drucken','handoff')],make)
        with self.assertRaises(ValueError):
            route_scenes('Meldestelle-Eingang-LtStb-mit-computer',[original('A','digital'),original('B','digital')],make)
        with self.assertRaises(ValueError):
            route_scenes('Meldestelle-Eingang-LtStb-mit-computer',[original('A','unbekannt')],make)

    def test_themes_start_with_intro_and_have_no_closing_animation(self):
        for stem in SCENES:
            if stem in ROUTES:continue
            r=ordered_scenes(stem,SCENES[stem],[original('Bedienung'),original('Weiter')],'intro')
            self.assertEqual(r,['intro',original('Bedienung'),original('Weiter')])

class Distribution(unittest.TestCase):
    def test_distribution_after_done(self):
        for stem in ('Meldestelle-Eingang-LtStb-ohne-computer','Meldestelle-Eingang-LtStb-mit-computer','Stabsstelle-Ausgang-LtStb-ohne-computer','Meldestelle-Ausgang-LtStb-ohne-computer','Meldestelle-Ausgang-LtStb-mit-computer','Stabsstelle-Ausgang-Direkt-Email-computer'):
            self.assertEqual(ROUTES[stem]['distribute'][0],'distribute',stem)
        self.assertNotIn('distribute',ROUTES['Stabsstelle-Ausgang-LtStb-mit-computer'])

    def test_stabsuebung_shows_handover_and_distribution(self):
        self.assertEqual(set(ROUTES['15-stabsuebung']),{'digital','distribute'})
        self.assertEqual(ROUTES['15-stabsuebung']['distribute'][1][1],('Leiter des Stabes','S2','S3','S4'))

class Intro(unittest.TestCase):
    def test_every_video_has_intro_with_responsibility(self):
        self.assertEqual(len(INTRO),22)
        for stem,(role,kind,title,speech) in INTRO.items():
            self.assertTrue(speech and title and role,stem)
            for word in ('simul','fiktiv','Übung:','Test'):
                self.assertNotIn(word,speech,stem)
