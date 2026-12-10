"""Original, topic-specific animated teaching scenes; no product screenshots or controls.

Each scene depicts a fictitious operational situation, with a moving handoff or
inspection gesture. Use only at the corresponding narrated transition.
"""
import argparse
import math
from pathlib import Path
import subprocess
from PIL import Image, ImageDraw, ImageFont

W,H=1920,1080
FPS=15
DURATION=8
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
BOLD='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
# (scene, role on left/right, context object, factual action, result)
SCENES={
 '01-anmeldung':('S4','Stabsmitarbeiter','login','Persönliche Anmeldung','Eigene Zuständigkeit prüfen'),
 '02-einsatzstellen':('Meldestelle','S2','radio','Einsatzmeldung aufnehmen','Lageinformation weitergeben'),
 '03-abschnitte':('S3','Abschnittsleitung','map','Führungsorganisation gliedern','Abschnitt zuordnen'),
 '04-kraefte':('S1','S2','truck','Personal und Fahrzeuge erfassen','Kräfteübersicht abstimmen'),
 '05-meldestelle':('Meldestelle','S2','paper','Meldung erfassen und weiterleiten','Sachgebiet informieren'),
 '06-scan':('Meldestelle','Meldestelle','scan','Papiermeldung digital erfassen','Original und Erkennung vergleichen'),
 '07-sprache':('Meldestelle','Meldestelle','mic','Information diktieren','Transkription fachlich prüfen'),
 '08-aufgaben':('S3','S4','checklist','Auftrag an zuständige Stelle','Durchführung kontrollieren'),
 '09-lagekarte':('S2','S3','map','Lage räumlich darstellen','Gemeinsames Lagebild prüfen'),
 '10-wetter-pegel':('S2','Einsatzleitung','water','Messwerte beobachten','Auswirkungen fachlich beurteilen'),
 '11-protokolle':('Meldestelle','S3','books','Meldung und Ereignis dokumentieren','Geschäftsbuch und ETB unterscheiden'),
 '12-postfach':('S6','Empfänger','mail','E-Mail vorbereiten und übermitteln','Versand dokumentieren'),
 '13-dateiablage':('S3','S6','folder','Unterlage einem Vorgang zuordnen','Berechtigte Ablage sicherstellen'),
 '14-kontakte':('S6','Ansprechstelle','phone','Kontaktstelle überprüfen','Kommunikationsweg sicherstellen'),
 '15-stabsuebung':('Einsatzleitung','Sachgebiet','checklist','Auftrag und Lage abstimmen','Durchführung rückmelden'),
 '01-ms-eingang-papier':('Meldestelle','LtStb','paper','Papiermeldung vorlegen','Auszeichnung und Weiterleitung'),
 '02-ms-eingang-digital':('Meldestelle','LtStb','digital','Eingang zur Bestätigung vorlegen','Digitale Bestätigung prüfen'),
 '03-stabsstelle-ausgang-papier':('S2','LtStb','paper','Ausgang zur Abzeichnung vorlegen','Genehmigtes Original weitergeben'),
 '04-stabsstelle-ausgang-digital':('S2','LtStb','digital','Ausgang digital vorlegen','Bestätigung vor Abfertigung'),
 '05-ms-ausgang-papier':('Meldestelle','LtStb','paper','Ausgang zur Abzeichnung vorlegen','Übermittlung getrennt veranlassen'),
 '06-ms-ausgang-digital':('Meldestelle','LtStb','digital','Ausgang digital vorlegen','Übermittlung getrennt veranlassen'),
 '07-stabspostfach-direkt-kommuniziert':('S6','Empfänger','mail','E-Mail direkt übermitteln','Protokollvermerk kontrollieren'),
}

def font(size,bold=False): return ImageFont.truetype(BOLD if bold else FONT,size)
def rect(d,xy,fill,outline=None,width=1,r=18): d.rounded_rectangle(xy,radius=r,fill=fill,outline=outline,width=width)
def text(d,xy,s,size=36,fill='#17364b',bold=False,anchor='mm'): d.text(xy,s,font=font(size,bold),fill=fill,anchor=anchor)
def person(d,x,y,role,flip,phase):
    navy='#21475e'; skin='#e6b38d'; hair='#47372e'
    # Desk, seated staff member, head, body, articulated arm.
    rect(d,(x-175,y+205,x+175,y+230),'#b2c4cd',r=6)
    d.line([(x-125,y+230),(x-125,y+340)],fill='#586e7b',width=12)
    d.line([(x+125,y+230),(x+125,y+340)],fill='#586e7b',width=12)
    rect(d,(x-70,y+80,x+70,y+220),navy,r=34)
    d.ellipse((x-55,y-26,x+55,y+84),fill=skin)
    d.pieslice((x-60,y-38,x+60,y+55),180,360,fill=hair)
    d.ellipse((x+flip*18-4,y+24,x+flip*18+4,y+32),fill='#263746')
    d.arc((x-16,y+28,x+21,y+60),0,100,fill='#a15f52',width=3)
    arm=(x+flip*(90+45*phase),y+170-30*phase)
    d.line([(x+flip*50,y+110),(x+flip*83,y+155),arm],fill=navy,width=32,joint='curve')
    d.ellipse((arm[0]-15,arm[1]-15,arm[0]+15,arm[1]+15),fill=skin)
    text(d,(x,y+375),role,32,bold=True)

def obj(d,x,y,kind,scale=1):
    # Cohesive instructional object illustrations, deliberately not a software mockup.
    def box(a,b,c,e,fill='#fff',outline='#4c7388',r=9): rect(d,(x+a,y+b,x+c,y+e),fill,outline,3,r)
    def line(points,fill='#4c7388',width=5): d.line([(x+a,y+b) for a,b in points],fill=fill,width=width,joint='curve')
    if kind in ('paper','checklist','books','digital','login'):
        box(-82,-96,82,96,'#fff');
        for k in range(4): line([(-55,-52+k*30),(50,-52+k*30)],width=5)
        if kind in ('digital','login'): box(-100,-115,100,115,'#edf5f8');box(-74,-84,74,60,'#fff');line([(-35,80),(35,80)])
        if kind=='checklist':
            for k in range(3): line([(-60,-48+k*36),(-48,-34+k*36),(-30,-57+k*36)],'#168475',6)
        if kind=='books': box(0,-62,100,120,'#e1e9ed');line([(20,-30),(80,-30)])
    elif kind=='mail':
        box(-110,-65,110,65,'#fff');line([(-105,-60),(0,15),(105,-60)],width=6);line([(-105,60),(-32,-7)]);line([(105,60),(32,-7)])
    elif kind=='mic':
        box(-42,-100,42,38,'#294c61');line([(-57,0),(-57,42),(0,72),(57,42),(57,0)],'#4c7388',7);line([(0,72),(0,100),(-35,100),(35,100)],'#4c7388',7)
    elif kind in ('radio','phone'):
        box(-48,-70,48,100,'#294c61');line([(30,-70),(30,-120)],width=10);box(-29,-40,29,5,'#c7e4ea');line([(-24,40),(24,40)],'#fff',7)
    elif kind=='map':
        box(-120,-95,120,95,'#dfeee8');line([(-110,65),(-50,-45),(5,30),(55,-60),(112,20)],'#6e9aaf',7)
        for a,b in [(-50,-45),(5,30),(55,-60)]: d.ellipse((x+a-10,y+b-10,x+a+10,y+b+10),fill='#db6e53')
    elif kind=='truck':
        box(-110,-45,60,55,'#c85142');box(60,-10,112,55,'#cf5e4d');box(70,0,100,20,'#d5e9f0')
        for a in [-70,75]:d.ellipse((x+a-19,y+44,x+a+19,y+82),fill='#294c61')
    elif kind=='scan':
        box(-110,-50,110,70,'#d4e2e8');box(-88,-70,88,10,'#fff');line([(-75,18),(75,18)],'#168475',8)
    elif kind=='water':
        box(-100,-85,100,85,'#d9eef4');
        for level in [-25,5,35]:line([(a,level+int(9*math.sin(a/24))) for a in range(-85,86,8)],'#397ea0',5)
        line([(68,-68),(68,70)],'#234d61',6)
        for a in range(-60,71,20):line([(68,a),(85,a)],'#234d61',3)
    elif kind=='folder':
        box(-110,-50,110,72,'#e5b55d','#a97d37');box(-105,-75,-15,-40,'#e5b55d','#a97d37');box(-70,-95,70,30,'#fff');line([(-48,-60),(48,-60)])

def frame(spec,t,review=False):
    left,right,kind,action,result=spec
    if review: action=result
    im=Image.new('RGB',(W,H),'#e9eff2');d=ImageDraw.Draw(im)
    rect(d,(96,66,1824,1038),'#f8fafb',r=32)
    rect(d,(96,66,1824,202),'#17364b',r=30)
    text(d,(156,114),'ESAS · Fiktive Stabsübung',34,'#c8dce5',True,'lm')
    text(d,(156,165),action,48,'#ffffff',True,'lm')
    # Individual actions must never imply credential or device handoff.
    if review:
        person(d,710,395,right,1,min(1,max(0,t/2)))
        obj(d,1050,507,kind)
        if t>=2.5:
            d.ellipse((1180,435,1250,505),fill='#168475')
            d.line([(1195,472),(1211,487),(1234,453)],fill='white',width=8,joint='curve')
    elif kind=='login' or left==right:
        person(d,710,395,left,1,min(1,max(0,t/2)))
        obj(d,1050,507,kind)
        if t>=4.8:
            d.ellipse((1180,435,1250,505),fill='#168475')
            d.line([(1195,472),(1211,487),(1234,453)],fill='white',width=8,joint='curve')
    else:
        person(d,442,395,left,1,min(1,max(0,t/2)))
        person(d,1478,395,right,-1,min(1,max(0,(t-3)/2)))
        phase=max(0,min(1,(t-1.6)/3.2)); ease=phase*phase*(3-2*phase)
        x=int(660+600*ease);y=507-int(48*math.sin(math.pi*phase))
        d.line([(650,630),(1270,630)],fill='#b5cbd5',width=6)
        d.polygon([(1270,630),(1242,615),(1242,645)],fill='#b5cbd5')
        obj(d,x,y,kind)
    rect(d,(300,855,1620,954),'#dbece8' if t>=4.8 else '#e4eef2',r=24)
    text(d,(960,905),result,42,'#155b54' if t>=4.8 else '#17364b',True)
    return im

def render(out,stem,spec,review=False):
    target=out/(stem+('-kontrolle' if review else '')+'.mp4')
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for i in range(DURATION*FPS):p.stdin.write(frame(spec,i/FPS,review).tobytes())
        p.stdin.close()
        if p.wait()!=0:raise RuntimeError(stem)
    return target

def main():
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--chapter',choices=SCENES);p.add_argument('--both',action='store_true');args=p.parse_args();args.output.mkdir(parents=True,exist_ok=True)
    for key,spec in SCENES.items():
        if args.chapter and key!=args.chapter:continue
        print(render(args.output,key,spec),flush=True)
        if args.both: print(render(args.output,key,spec,review=True),flush=True)
if __name__=='__main__':main()
