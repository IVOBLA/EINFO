import unittest
from final_candidate import ordered_scenes
from person_scenes import SCENES

def original(text):
    return ('source',0,1,text,{},'original')

class SceneOrder(unittest.TestCase):
    def test_paper(self):
        for stem in ('01-ms-eingang-papier','03-stabsstelle-ausgang-papier','05-ms-ausgang-papier'):
            originals=[original('Erfassen'),original('Mit Speichern'),original('Die Stabsstelle druckt die Meldung am Drucker aus.'),original('Erledigt')]
            r=ordered_scenes(stem,SCENES[stem],originals,'handoff','return')
            self.assertEqual([x[0] for x in r],['source','source','source','handoff','return','source'])
    def test_digital(self):
        for stem in ('02-ms-eingang-digital','04-stabsstelle-ausgang-digital','06-ms-ausgang-digital','07-stabspostfach-direkt-kommuniziert'):
            originals=[original('Erfassen'),original('Senden überträgt' if stem.startswith('07') else 'Mit Speichern'),original('Kontrolle')]
            r=ordered_scenes(stem,SCENES[stem],originals,'handoff','return')
            self.assertEqual([x[0] for x in r],['source','source','handoff','source'])
    def test_received_message_reaches_leader_first(self):
        spec=SCENES['05-meldestelle']
        self.assertEqual(spec[:3],('Meldestelle','LtStb','digital'))
        r=ordered_scenes('05-meldestelle',spec,[original('Mit Speichern')],'intro','control')
        self.assertIn('Leiter des Stabes kontrolliert',r[-1][3])
        self.assertIn('Leiter des Stabes',r[-1][4]['animationRoles'])
    def test_themes(self):
        for stem in SCENES:
            if stem.endswith(('-papier','-digital')) or stem.startswith('07-stabspostfach'):continue
            r=ordered_scenes(stem,SCENES[stem],[original('Bedienung')],'intro','control')
            self.assertEqual([x[0] for x in r],['source','control'])

if __name__=='__main__':unittest.main()
