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
DURATION=18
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

def ease(t,a,b):
    q=max(0,min(1,(t-a)/(b-a)))
    return q*q*(3-2*q)

def office_desk(d,x,y,role,computer=True):
    rect(d,(x-165,y,x+165,y+28),'#9aaab7',r=6)
    d.line([(x-125,y+28),(x-125,y+135)],fill='#637c8b',width=12)
    d.line([(x+125,y+28),(x+125,y+135)],fill='#637c8b',width=12)
    if computer:
        rect(d,(x-82,y-104,x+38,y-17),'#456779',r=8)
        rect(d,(x-71,y-94,x+27,y-30),'#e1f1f3',r=5)
        d.line([(x-22,y-18),(x-22,y-4)],fill='#456779',width=10)
        d.line([(x-48,y-4),(x+6,y-4)],fill='#456779',width=8)
    text(d,(x,y-145),role,32,bold=True)

def walker(d,x,y,phase,direction=1,walking=True,paper=False,color='#365f80',gesture=0,seated=False):
    """Original flat editorial character, articulated limbs and distinct profiles."""
    other=color=='#557e79'
    skin='#ae7156' if other else '#efb18d'
    shade='#94533d' if other else '#cf896c'
    hair='#29334e' if other else '#514478'
    shirt='#999ce5' if other else '#efc34d'
    pants='#3289ae' if other else '#435a84'
    stride=math.sin(phase*math.tau)*42 if walking else 0
    y-=abs(math.sin(phase*math.tau))*6 if walking else 0
    def P(a,b): return (x+direction*a,y+b)
    def poly(points,fill): d.polygon([P(a,b) for a,b in points],fill=fill)
    def stroke(points,fill,width): d.line([P(a,b) for a,b in points],fill=fill,width=width,joint='curve')
    def oval(a,b,c,e,fill):
        q=P(a,b);r=P(c,e);d.ellipse((min(q[0],r[0]),q[1],max(q[0],r[0]),r[1]),fill=fill)
    oval(-57,228,65,242,'#d4d8e6')
    if seated:
        rect(d,(x-65,y+105,x+28,y+190),'#a6a8cc',r=20)
        stroke([(-12,176),(-12,226)],'#777d9e',10)
    for off,swing in [(-18,-stride),(19,stride)]:
        knee=(off+48,174) if seated else (off+swing*.55,181)
        foot=(off+48,225) if seated else (off+swing,225)
        stroke([(off,138),knee,foot],pants,29)
        stroke([foot,(foot[0]+22,foot[1])],'#29334e',16)
    if not other:
        oval(-48,-35,31,76,hair)
        poly([(-43,5),(-55,52),(-35,79),(17,65),(32,15)],hair)
    # Tapered shoulders and waist, neck and asymmetric facial profile.
    poly([(-15,36),(17,36),(22,66),(-19,66)],shade)
    poly([(-21,57),(-44,66),(-56,100),(-39,145),(45,145),(49,96),(29,65)],shirt)
    stroke([(-18,60),(2,72),(20,61)],'#fff0d6' if not other else '#c6c6f4',3)
    oval(-33,-39,36,47,skin)
    poly([(28,-5),(43,12),(30,17)],skin)
    oval(-38,1,-20,22,skin)
    if other:
        poly([(-35,-29),(-40,-39),(-23,-47),(25,-47),(36,-34),(33,-6),(23,-22),(-24,-22)],hair)
    else:
        poly([(-38,-19),(-35,-35),(-12,-44),(17,-42),(34,-29),(34,-15),(15,-25),(-5,-13),(-22,6),(-34,3)],hair)
    stroke([(5,-11),(17,-13)],hair,3)
    oval(9,-5,15,2,'#30324a')
    stroke([(13,24),(22,27),(30,23)],shade,3)
    if not other:
        oval(1,-11,24,10,'#fff0dd')
        oval(3,-9,22,8,skin);oval(10,-4,15,2,'#30324a')
        stroke([(-20,-2),(2,-2)],'#fff0dd',3)
    for side in (-1,1):
        reach=56+40*gesture if side==direction else -30-stride*.35
        hand=(reach,103-22*gesture if side==direction else 135)
        shoulder=(30 if side==direction else -35,79)
        elbow=(44 if side==direction else -48,112)
        stroke([shoulder,elbow],shirt,25)
        stroke([elbow,hand],skin,17)
        oval(hand[0]-10,hand[1]-9,hand[0]+10,hand[1]+9,skin)
        if paper and side==direction:
            poly([(reach-12,hand[1]-43),(reach+33,hand[1]-38),(reach+36,hand[1]+19),(reach-10,hand[1]+15)],'#fff8e4')
            for dy in (-25,-14,-3):stroke([(reach-4,hand[1]+dy),(reach+25,hand[1]+dy+3)],'#8d92a9',2)

def printer(d,x,y,printing):
    rect(d,(x-104,y-62,x+104,y+43),'#7a8e9b',r=12)
    rect(d,(x-71,y-94,x+71,y-46),'#c6d5dc',r=7)
    rect(d,(x-68,y-24,x+68,y+4),'#344c5b',r=5)
    if printing:
        rect(d,(x-61,y-8,x+61,y+66),'#fff','#879ba6',2,3)
        for k in range(3): d.line([(x-42,y+10+15*k),(x+42,y+10+15*k)],fill='#8aa0ac',width=3)
    text(d,(x,y-125),'Drucker',32,bold=True)

def frame(spec,t,review=False):
    left,right,kind,action,result=spec
    if review: action=result
    im=Image.new('RGB',(W,H),'#e9eff2');d=ImageDraw.Draw(im)
    rect(d,(96,66,1824,1038),'#f8fafb',r=32)
    rect(d,(96,66,1824,202),'#17364b',r=30)
    text(d,(156,114),'ESAS · Fiktive Stabsübung',34,'#c8dce5',True,'lm')
    text(d,(156,165),action,48,'#ffffff',True,'lm')
    # Stable office layout with a walkable aisle; not a simulated ESAS UI.
    d.rectangle((145,260,1775,806),fill='#edf3f5')
    d.rectangle((145,675,1775,806),fill='#dce7eb')
    for x in range(150,1775,170): d.line([(x,675),(x,806)],fill='#cbd9df',width=2)
    office_desk(d,370,475,left)
    if left!=right: office_desk(d,1530,475,right)
    paper_route=kind=='paper' and right=='LtStb'
    if paper_route:
        printer(d,950,570,1.3<=t<5.8)
        # Print, walk to printer, pick up sheet, walk to leader, hand over.
        if not review:
            x=370+480*ease(t,2.5,5.5)+440*ease(t,6.5,12.0)
            direction=1; moving=2.5<t<5.5 or 6.5<t<12.0
            carrying=5.8<=t<14.0; gesture=ease(t,12,14) if t>=12 else ease(t,5.3,5.8)*(1-ease(t,5.8,6.5))
            stage='Ausdruck abholen' if t<6.5 else 'Meldung zum Leiter der Stabsarbeit bringen' if t<12 else 'Meldung persönlich übergeben'
        else:
            x=1290-920*ease(t,2.4,12.0);direction=-1;moving=2.4<t<12.0;carrying=True;gesture=1-ease(t,1.4,2.4)
            stage='Bearbeitete Papiermeldung zurückbringen'
        if left!=right: walker(d,1540,523,t,-1,False,not review and t>=14,'#557e79',ease(t,12,14),seated=True)
        walker(d,x,523+40*(1-ease(t,1.6,2.5) if not review else ease(t,12,13)),t*1.6,direction,moving,carrying,gesture=gesture,seated=(t<1.6 and not review) or (review and t>13))
    elif kind=='digital' or kind=='mail':
        # The document moves electronically; people consult in person, but
        # electronic confirmation and physical delivery are not conflated.
        walker(d,370,523,t,1,False,color='#365f80',gesture=ease(t,1,2),seated=True)
        if left!=right: walker(d,1530,523,t,-1,False,color='#557e79',gesture=ease(t,6,8),seated=True)
        x=580+760*ease(t,2.0,6.8); obj(d,x,365,kind)
        stage='Elektronisch übermitteln' if not review else 'Elektronischen Status kontrollieren'
    elif left!=right and kind!='login':
        # For other topics show staff bringing the relevant information to
        # the receiving workplace instead of sliding an icon between desks.
        x=(1430-1060*ease(t,2,9)) if review else (370+1060*ease(t,2,9))
        direction=-1 if review else 1
        walker(d,1530 if not review else 370,475,t,-direction,False,color='#557e79',gesture=ease(t,9,10))
        walker(d,x,523,t*1.6,direction,2<t<9,paper=kind in ('paper','checklist','books','folder'),gesture=ease(t,9,10))
        obj(d,950,365,kind);stage=result if review else action
    else:
        walker(d,370,523,t,1,False,gesture=ease(t,1,3))
        obj(d,950,440,kind);stage=result if review else action
    rect(d,(260,855,1660,954),'#dbece8' if t>=10 else '#e4eef2',r=24)
    text(d,(960,905),stage,37,'#155b54' if t>=10 else '#17364b',True)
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
