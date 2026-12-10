import unittest
from final_candidate import ordered_scenes, route_scenes
from person_scenes import SCENES, ROUTES

def original(text, after=None):
    return ('source',0,1,text,({'after':after} if after else {}),'original')

def make(name):
    return 'anim-'+name

class RouteOrder(unittest.TestCase):
    def test_paper_incoming_ms_carries_and_returns(self):
        # Der Leiter arbeitet nur am Ausdruck: Hin- und Rückweg folgen direkt auf den Druck.
        r=route_scenes('01-ms-eingang-papier',[original('Erfassen'),original('Drucken',['handoff','return']),original('MS pflegt ein'),original('Erledigt','distribute'),original('Übersicht')],make)
        self.assertEqual([x[0] for x in r],['source','source','anim-handoff','anim-return','source','source','anim-distribute','source'])
        self.assertEqual(r[2][4]['animationRoles'],'Meldestelle → Leiter des Stabes')
        self.assertEqual(ROUTES['01-ms-eingang-papier']['handoff'][1],'Meldestelle')

    def test_staff_outgoing_paper_delivers_to_ms(self):
        # Der Leiter arbeitet am Zettel; S2 bringt ihn zur Meldestelle, die vervollständigt, übermittelt und austeilt.
        r=route_scenes('03-stabsstelle-ausgang-papier',[original('Erfassen'),original('Drucken',['handoff','deliver']),original('MS vervollständigt'),original('Druck gesperrt','transmit'),original('Erledigt','distribute')],make)
        self.assertEqual([x[0] for x in r],['source','source','anim-handoff','anim-deliver','source','source','anim-transmit','source','anim-distribute'])
        self.assertIn('Meldestelle',r[3][4]['animationRoles'])

    def test_ms_outgoing_paper_transmits_before_done(self):
        r=route_scenes('05-ms-ausgang-papier',[original('Übersicht','deliver'),original('Einarbeiten'),original('Druck gesperrt','transmit'),original('Erledigt')],make)
        self.assertEqual([x[0] for x in r],['source','anim-deliver','source','source','anim-transmit','source'])

    def test_no_print_by_ms_for_outgoing(self):
        # Ein Ausgang entsteht immer bei einer Stabsstelle: keine Meldestellen-Druckanimation in 05/06.
        for stem in ('05-ms-ausgang-papier','06-ms-ausgang-digital'):
            self.assertFalse(any(v[0]=='to_leader' for v in ROUTES[stem].values()))

    def test_missing_or_duplicate_marker_fails(self):
        with self.assertRaises(ValueError):
            route_scenes('03-stabsstelle-ausgang-papier',[original('Drucken','handoff')],make)
        with self.assertRaises(ValueError):
            route_scenes('02-ms-eingang-digital',[original('A','digital'),original('B','digital')],make)
        with self.assertRaises(ValueError):
            route_scenes('02-ms-eingang-digital',[original('A','unbekannt')],make)

    def test_received_message_reaches_leader_first(self):
        spec=SCENES['05-meldestelle']
        self.assertEqual(spec[:3],('Meldestelle','LtStb','digital'))
        r=ordered_scenes('05-meldestelle',spec,[original('Mit Speichern')],'intro','control')
        self.assertIn('Leiter des Stabes kontrolliert',r[-1][3])
        self.assertIn('Leiter des Stabes',r[-1][4]['animationRoles'])

    def test_themes(self):
        for stem in SCENES:
            if stem in ROUTES:continue
            r=ordered_scenes(stem,SCENES[stem],[original('Bedienung')],'intro','control')
            self.assertEqual([x[0] for x in r],['source','control'])

if __name__=='__main__':
    unittest.main()

class Distribution(unittest.TestCase):
    def test_distribution_after_done(self):
        for stem in ('01-ms-eingang-papier','02-ms-eingang-digital','03-stabsstelle-ausgang-papier','06-ms-ausgang-digital','07-stabspostfach-direkt-kommuniziert'):
            self.assertEqual(ROUTES[stem]['distribute'][0],'distribute',stem)
        self.assertNotIn('distribute',ROUTES['04-stabsstelle-ausgang-digital'])
