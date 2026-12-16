import unittest
from unittest.mock import patch
from final_candidate import visual_limit,shorten_repetition,animation_length,animation_plan,MAX_STRETCH,MOTION_SECONDS,TAIL,LEAD_SILENCE
from person_scenes import ROUTES,INTRO,RENDER_SECONDS
from speech import estimated_seconds

class PacingTest(unittest.TestCase):
    def test_paper_animation_is_not_cut_before_handoff(self):
        # Die Übergabe (Bewegung bis 16,2 s) wird höchstens um 10 % gestaucht, nie abgeschnitten.
        source,speed,visual=animation_plan(10,{'animationMode':'to_leader'})
        self.assertGreaterEqual(source,16.2)
        self.assertAlmostEqual(speed,0.9)
    def test_digital_animation_protects_speech(self):
        self.assertEqual(animation_length(18,11,'Digital',{'animationKind':'digital','animationMode':'digital'}),11.65)
    def test_stretch_never_exceeds_ten_percent(self):
        for mode in list(MOTION_SECONDS)+['intro','digital','mail','phone']:
            for spoken in (2,5,8,11,14,17,20,25,30):
                source,speed,visual=animation_plan(spoken,{'animationMode':mode})
                self.assertLessEqual(abs(speed-1),MAX_STRETCH+1e-9,(mode,spoken))
                self.assertGreaterEqual(visual,spoken+TAIL-1e-9)
                self.assertLessEqual(source,RENDER_SECONDS)
    def test_intro_no_longer_accelerated(self):
        # Früher: 18-s-Intro auf 6 s gestaucht (Faktor 3). Jetzt Originaltempo.
        self.assertEqual(animation_plan(5,{'animationMode':'intro'})[1],1.0)
    def test_animation_speech_covers_motion(self):
        # Keine Stille ≥ 2,5 s: der Sprechertext jeder Bewegungsanimation füllt die Bewegung.
        for stem,routes in ROUTES.items():
            for name,(mode,_c,_t,speech,_r) in routes.items():
                if mode not in MOTION_SECONDS:continue
                spoken=estimated_seconds(speech)
                _source,_speed,visual=animation_plan(spoken,{'animationMode':mode})
                self.assertLess(visual-spoken,2.5-0.4,(stem,name,round(spoken,1)))
    def test_intro_speech_fits_render(self):
        for stem,(_r,_k,_t,speech) in INTRO.items():
            animation_plan(estimated_seconds(speech)*1.15,{'animationMode':'intro'})
    def test_exact_capture_end(self):
        self.assertAlmostEqual(visual_limit('source',20,30,10,{'captureActionEndMs':15000}),15.9)
    def test_speech_must_finish(self):
        self.assertAlmostEqual(visual_limit('source',20,30,15,{'captureActionEndMs':2000}),15.65)
    def test_actual_role_change_preserved(self):
        self.assertAlmostEqual(visual_limit('source',20,30,6,{'actionEnd':25000,'roleEvents':[{'ms':40000}]}),20.9)
    @patch('final_candidate.stable_tail_start',return_value=None)
    def test_live_picture_not_trimmed(self,_):
        self.assertEqual(visual_limit('source',0,30,8,{}),30)
    @patch('final_candidate.stable_tail_start',return_value=9)
    def test_frozen_tail_only(self,_):
        self.assertAlmostEqual(visual_limit('source',0,30,6,{}),9.9)
    def test_status_basics_preserved_in_first_film(self):
        t='Öffnen Sie die Meldung. Über der Protokollnummer können Sie zusätzliche Statusinformationen abrufen.'
        self.assertEqual(shorten_repetition('Meldestelle-Eingang-LtStb-ohne-computer',t),t)
        self.assertEqual(shorten_repetition('Meldestelle-Eingang-LtStb-mit-computer',t),'Öffnen Sie die Meldung.')
if __name__=='__main__':unittest.main()
