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
# Gerenderte Länge: länger als jede Bewegung, damit der Schnitt das Bild nie strecken muss,
# um einen längeren Sprechertext abzudecken (Auftrag 2.2: Streckfaktor höchstens ±10 %).
RENDER_SECONDS=36
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
BOLD='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
# (scene, role on left/right, context object, factual action, result)
SCENES={
 '01-anmeldung':('S4','Stabsmitarbeiter','login','Persönliche Anmeldung','Eigene Zuständigkeit prüfen'),
 '02-einsatzstellen':('Meldestelle','S2','radio','Einsatzmeldung aufnehmen','Lageinformation weitergeben'),
 '03-abschnitte':('S3','S2','map','Führungsorganisation gliedern','Gliederung in der Lageübersicht abbilden'),
 '04-kraefte':('S1','S2','truck','Personal und Fahrzeuge erfassen','Kräfteübersicht abstimmen'),
 '05-meldestelle':('Meldestelle','LtStb','digital','Meldung erfassen und dem Leiter vorlegen','Empfängerzuordnung durch den Leiter kontrollieren'),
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
 'Meldestelle-Eingang-LtStb-ohne-computer':('Meldestelle','LtStb','paper','Eingang dem Leiter vorlegen','Vermerk einarbeiten und verteilen'),
 'Meldestelle-Eingang-LtStb-mit-computer':('Meldestelle','LtStb','digital','Eingang zur Bestätigung vorlegen','Digitale Bestätigung prüfen'),
 'Stabsstelle-Ausgang-LtStb-ohne-computer':('S2','LtStb','paper','Ausgang zur Abzeichnung vorlegen','Genehmigtes Original weitergeben'),
 'Stabsstelle-Ausgang-LtStb-mit-computer':('S2','LtStb','digital','Ausgang digital vorlegen','Bestätigung vor Abfertigung'),
 'Meldestelle-Ausgang-LtStb-ohne-computer':('S2','Meldestelle','paper','Abgezeichneten Ausgang übergeben','Ausgang übermitteln und abschließen'),
 'Meldestelle-Ausgang-LtStb-mit-computer':('Meldestelle','Empfänger','phone','Bestätigten Ausgang übermitteln','Ausgang übermitteln und abschließen'),
 'Stabsstelle-Ausgang-Direkt-Email-computer':('S6','Empfänger','mail','E-Mail direkt übermitteln','Protokollvermerk kontrollieren'),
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

def staff(d,x,ground,role,phase=0,walking=False,seated=0,direction=1,reach=0,paper=False,phone=False):
    """Frontal, friendly staff characters in the established ESAS office style."""
    palette={'Meldestelle':('#128b8c','#9a4e3a','#edb78f'),'S1':('#8a5a8f','#3d2f28','#e8b48f'),'S3':('#b5643a','#2f2a26','#d9a27e'),'LtStb':('#244966','#9a9c9b','#e3b18e'),'S2':('#3e6994','#43382f','#d4a17d'),'S4':('#527d6c','#6a503b','#ebba99'),'S6':('#347c97','#684a35','#e4b18e')}
    shirt,hair,skin=palette.get(role,('#3b7996','#554033','#e4b18e'))
    navy='#23394e'; dark='#172b3b'; face='#80553d'
    bob=abs(math.sin(phase*math.tau))*8 if walking else 0
    base=ground-bob; head=base-342+seated*28
    def p(a,b):return (x+a,head+b)
    def line(points,fill,width):d.line([p(a,b) for a,b in points],fill=fill,width=width,joint='curve')
    def oval(a,b,c,e,fill):d.ellipse((x+a,head+b,x+c,head+e),fill=fill)
    def poly(points,fill):d.polygon([p(a,b) for a,b in points],fill=fill)
    d.ellipse((x-78,ground-10,x+78,ground+7),fill='#c7d2d7')
    if seated>.3:
        rect(d,(x-75,base-110,x+48,base-83),'#9aaab0',r=12)
        d.line((x-58,base-83,x-58,ground-14),fill='#748a96',width=11)
    stride=math.sin(phase*math.tau)*50 if walking else 0
    for side in (-1,1):
        hip=(side*24,210)
        knee=(side*24+direction*48*seated+side*stride*.48,265-seated*35)
        foot=(side*24+direction*47*seated+side*stride,base-head-12)
        line([hip,knee,foot],navy,32)
        line([foot,(foot[0]+direction*19,foot[1]+1)],dark,20)
    if role=='Meldestelle':
        oval(-61,9,-18,105,hair)
    oval(-44,-3,44,74,skin)
    oval(-52,22,-35,45,skin);oval(35,22,52,45,skin)
    poly([(-16,62),(16,62),(20,92),(-20,92)],skin)
    poly([(-24,82),(-54,89),(-66,117),(-55,211),(55,211),(62,120),(48,91),(22,82),(0,96)],shirt)
    poly([(-20,84),(0,98),(19,84),(7,82),(0,89),(-8,82)],'#dce8e7')
    rect(d,(x+18,head+121,x+37,head+136),'#dbe9e9',r=3)
    # Hair silhouette, full eyes and a friendly face, rather than a side-profile icon.
    if role=='LtStb':
        poly([(-45,20),(-43,-3),(-22,-17),(24,-17),(45,0),(44,20)],hair)
    else:
        poly([(-45,20),(-39,-6),(-16,-17),(24,-17),(44,0),(47,20)],hair)
    for ex in (-16,16):oval(ex-4,31,ex+4,39,dark)
    d.arc((x-15,head+35,x+15,head+64),10,170,fill=face,width=3)
    if role=='LtStb':
        for ex in (-17,17):d.rounded_rectangle((x+ex-13,head+25,x+ex+13,head+46),radius=5,outline='#587280',width=3)
        line([(-4,34),(4,34)],'#587280',3)
    active=direction
    for side in (-1,1):
        swing=side*stride*.32
        shoulder=(side*49,107)
        elbow=(side*60,150)
        hand=(side*52+swing,204)
        if side==active:
            elbow=(side*(62+reach*12),150-reach*12)
            hand=(side*(53+reach*45),204-reach*47)
            if phone:elbow=(side*71,139);hand=(side*48,37)
        line([shoulder,elbow],shirt,31);line([elbow,hand],skin,23)
        oval(hand[0]-11,hand[1]-11,hand[0]+11,hand[1]+11,skin)
        if phone and side==active:
            rect(d,(x+hand[0]-11,head+hand[1]-28,x+hand[0]+11,head+hand[1]+22),dark,r=6)
        if paper and side==active:
            xx,yy=p(hand[0]+side*12,hand[1])
            rect(d,(xx-22,yy-35,xx+22,yy+40),'#fffdf5','#82969f',2,3)
            for k in range(3):d.line((xx-14,yy-20+11*k,xx+14,yy-20+11*k),fill='#90a7ad',width=2)
    label={'LtStb':'Leiter des Stabes'}.get(role,role)
    width=max(85,int(font(23,True).getlength(label))+18)
    rect(d,(x-width//2,ground+12,x+width//2,ground+50),'#eef3f4',r=12)
    text(d,(x,ground+31),label,23,bold=True)


def desk(d,x,y,role,screen=True,active=False,half=220):
    rect(d,(x-half,y,x+half,y+23),'#b68b65',r=8)
    for a in (-(half-35),half-35):rect(d,(x+a-10,y+20,x+a+10,y+153),'#78909c',r=4)
    if screen:
        rect(d,(x-62,y-148,x+78,y-36),'#17384c',r=9)
        rect(d,(x-51,y-138,x+67,y-47),'#badce6',r=4)
        for k in range(3):d.line((x-36,y-118+k*20,x+48,y-118+k*20),fill='#769fae',width=3)
        d.line((x+8,y-35,x+8,y-7),fill='#78909c',width=11)
        rect(d,(x-23,y-13,x+40,y-5),'#78909c',r=4)
        rect(d,(x-120,y-6,x-47,y+1),'#78909c',r=3)
        if active:
            d.line([(x-32,y-95),(x-12,y-75),(x+34,y-121)],fill='#138b75',width=8,joint='curve')
    text(d,(x,y+40),role.upper(),24,bold=True)


def frame(spec,t,review=False,header='ANIMIERTE SZENE'):
    left,right,kind,action,result=spec
    im=Image.new('RGB',(W,H),'#f5f6f3');d=ImageDraw.Draw(im)
    d.rectangle((0,0,W,136),fill='#17364b')
    text(d,(48,44),result if review else action,47,'#ffffff',True,'lm')
    text(d,(48,99),header+'  ·  Fiktiver Übungsstab',27,'#badce6',False,'lm')
    # One continuous office with the window, wall chart, skirting and floor.
    rect(d,(58,188,340,445),'#d4e6ec','#bed0d5',4,15)
    d.rectangle((78,207,320,425),fill='#e8f4f6')
    d.line((199,208,199,425),fill='#b2cdd8',width=7);d.line((78,316,320,316),fill='#b2cdd8',width=7)
    rect(d,(1585,194,1855,420),'#e1e9e3','#bdccd0',4,15)
    for k in range(4):d.line((1608,228+k*42,1831,228+k*42),fill='#b1c8b7',width=4)
    d.line([(1627,214),(1729,398),(1830,250)],fill='#8ab6c3',width=7,joint='curve')
    d.rectangle((0,765,W,1080),fill='#dce4e8')
    d.rectangle((0,752,W,765),fill='#b8c8cf')
    ground=905
    paper_route=kind=='paper' and right=='LtStb'
    if paper_route:
        desk(d,475,710,'Meldestelle' if review else left,True,t<2)
        desk(d,1450,710,'Leiter des Stabes',False)
        desk(d,915,720,'Drucker',False)
        printer(d,915,663,not review and t<6.2)
        if review:
            x=1330-1065*ease(t,3,13)
            staff(d,1540,ground,'LtStb',t,seated=1,direction=-1,reach=1-ease(t,1,3),paper=t<1.5)
            staff(d,545,ground,'Meldestelle',t,seated=1,direction=-1,reach=ease(t,13,15),paper=t>=15)
            staff(d,1330-985*ease(t,3,13),ground,left,t*1.35,walking=3<t<13,direction=-1 if t<13 else 1,reach=1 if t<3 else ease(t,13,15),paper=1.5<=t<15)
            stage='Bearbeitete Meldung übernehmen und zurückbringen'
        else:
            x=265+560*ease(t,2.7,6)+515*ease(t,7,12)
            staff(d,1540,ground,'LtStb',t,seated=1,direction=-1,reach=1.2*ease(t,12,14),paper=t>=14)
            staff(d,x,ground,left,t*1.35,walking=2.7<t<6 or 7<t<12,seated=1-ease(t,1.8,2.7),direction=1,reach=.85*(1-ease(t,1.8,2.7))+ease(t,5.5,6.3)*(1-ease(t,6.7,7))+1.2*ease(t,12,14),paper=6.3<=t<14)
            stage='Ausdruck liegt bereit' if t<2.7 else 'Ausdruck abholen' if t<7 else 'Zum Leiter gehen' if t<12 else 'Meldung übergeben und abzeichnen lassen'
    elif kind in ('digital','mail'):
        desk(d,430,710,left,True,not review and t>3)
        desk(d,1490,710,right,True,t>8)
        staff(d,265,ground,left,t,seated=1,direction=1,reach=.65+.2*math.sin(t*7))
        staff(d,1655,ground,right,t,seated=1,direction=-1,reach=.65+.2*math.sin(t*7))
        # A visible electronic state change, not a fictional paper delivery.
        if t>7: text(d,(960,515),'Elektronischen Status prüfen' if review else 'Digitaler Zugang zur Meldung',37,'#187970',True)
        stage='Elektronischen Status kontrollieren' if review else 'Meldung elektronisch bearbeiten und übermitteln'
    elif kind in ('login','scan','mic','phone'):
        desk(d,800,710,left,True,t>7)
        staff(d,610,ground,left,t,seated=1,direction=1,reach=.75+.2*math.sin(t*6),paper=kind=='scan',phone=kind=='phone')
        obj(d,1050,615,kind,1)
        stage=result if review else action
    else:
        desk(d,380,710,left,True)
        desk(d,1540,710,right,True,t>10)
        staff(d,1540,ground,right,t,seated=1,direction=-1,reach=ease(t,10,13))
        x=375+955*ease(t,3,12)
        staff(d,x,ground,left,t*1.35,walking=3<t<12,seated=1-ease(t,2,3),direction=1,reach=ease(t,12,14),paper=kind in ('paper','checklist','books','folder'))
        obj(d,960,485,kind)
        stage=result if review else action
    rect(d,(52,979,1868,1051),'#edf3f4',r=20)
    text(d,(80,1015),stage,35,'#17364b',True,'lm')
    return im

# Meldeweg-Animationen: Name -> (Art, Träger, Titel, Sprechertext, Rollen für die Kennzeichnung).
# Die Aufnahme markiert mit after('<Name>'), nach welcher Bedienszene die Animation folgt.
# Ein Ausgang entsteht immer bei einer Stabsstelle; die Meldestelle druckt nur Eingänge vor „Erledigt“.
ROUTES={
 'Meldestelle-Eingang-LtStb-ohne-computer':{
  'handoff':('to_leader','Meldestelle','Eingang dem Leiter vorlegen','Die Meldestelle holt den Ausdruck vom Drucker. Der Mitarbeiter geht damit zum Leiter des Stabes und legt ihm die Meldung zur Kontrolle vor. Erst danach wird sie weiterbearbeitet. So bleibt jede eingehende Meldung unter seiner Kontrolle.','Meldestelle → Leiter des Stabes'),
  'return':('back_to_desk','Meldestelle','Kontrolle am Ausdruck','Der Leiter des Stabes kontrolliert den Ausdruck, ergänzt Empfänger und Inhalt handschriftlich und zeichnet ab. Der Mitarbeiter der Meldestelle geht mit dem Ausdruck an seinen Arbeitsplatz zurück. Die Änderungen stehen bis dahin nur auf dem Papier.','Leiter des Stabes → Meldestelle'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S2', 'S3', 'S4')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S2', 'S3', 'S4'])),},
 'Meldestelle-Eingang-LtStb-mit-computer':{
  'digital':('digital',('Meldestelle','LtStb'),'Eingang elektronisch vorlegen','Die gespeicherte Meldung ist sofort für den Leiter des Stabes und die markierten Sachgebiete sichtbar. Ein Papiertransport ist nicht erforderlich.','Meldestelle → Leiter des Stabes'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S2', 'S3', 'S4')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S2', 'S3', 'S4'])),},
 'Stabsstelle-Ausgang-LtStb-ohne-computer':{
  'handoff':('to_leader','S2','Ausgang zur Abzeichnung vorlegen','Der Mitarbeiter von S2 holt den Ausdruck vom Drucker. Er geht damit zum Leiter des Stabes und legt ihm den Ausgang auf Papier vor. Der Leiter prüft Inhalt, Empfänger und betroffene Sachgebiete direkt am Ausdruck.','S2 – Lage → Leiter des Stabes'),
  'deliver':('deliver_ms','S2','Kontrolle am Ausdruck und Übergabe','Der Leiter des Stabes kontrolliert den Ausdruck, ergänzt das betroffene Sachgebiet handschriftlich und zeichnet ab. Der Mitarbeiter von S2 bringt den Zettel zur Meldestelle. Dort wird der Ausgang vervollständigt.','Leiter des Stabes → S2 – Lage → Meldestelle'),
  'transmit':('phone','Meldestelle','Ausgang an den Empfänger übermitteln','Die Meldestelle übermittelt den Ausgang über den von ihr ergänzten Kanal, hier telefonisch, an den Bauhof Musterort.','Meldestelle → externer Empfänger'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S4')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S4'])),},
 'Stabsstelle-Ausgang-LtStb-mit-computer':{
  'digital':('digital',('S2','LtStb'),'Ausgang elektronisch vorlegen','Der gespeicherte Ausgang ist sofort für den Leiter des Stabes sichtbar. Er kontrolliert und bestätigt ihn elektronisch.','S2 – Lage → Leiter des Stabes')},
 'Meldestelle-Ausgang-LtStb-ohne-computer':{
  'deliver':('deliver_ms','S2','Abgezeichneten Ausgang übergeben','Der Mitarbeiter von S2 übernimmt beim Leiter des Stabes den abgezeichneten Ausdruck und bringt ihn persönlich zur Meldestelle. Ab hier übernimmt die Meldestelle Übermittlung und Abschluss. Sie arbeitet mit dem abgezeichneten Zettel weiter.','Leiter des Stabes → S2 – Lage → Meldestelle'),
  'transmit':('phone','Meldestelle','Ausgang an den Empfänger übermitteln','Die Meldestelle übermittelt den Ausgang über den vorgesehenen Kanal, hier telefonisch, an den Bauhof Musterort.','Meldestelle → externer Empfänger'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S3')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S3'])),},
 'Meldestelle-Ausgang-LtStb-mit-computer':{
  'transmit':('phone','Meldestelle','Bestätigten Ausgang übermitteln','Die Meldestelle übermittelt den bestätigten Ausgang über den von ihr ergänzten Kanal, hier telefonisch, an den Bauhof Musterort.','Meldestelle → externer Empfänger'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S4')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S4'])),},
 'Stabsstelle-Ausgang-Direkt-Email-computer':{
  'mail':('mail',('S6','Empfänger'),'E-Mail direkt übermitteln','Die E-Mail wurde versendet. Der zugehörige Protokollausgang dokumentiert die direkte Kommunikation.','S6 – Kommunikation → externer Empfänger'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes',)),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein Blatt und ein Archivexemplar. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an die Empfänger aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes'])),},
 # Themenfilm 15: durchgängige Stabsarbeit (Eingang digital, Auftrag, Verteilung, Lage, Aufgaben, ETB)
 '15-stabsuebung':{
  'digital':('digital',('Meldestelle','LtStb'),'Eingang elektronisch vorlegen','Die gespeicherte Meldung ist sofort für den Leiter des Stabes sichtbar. Er öffnet sie an seinem Arbeitsplatz, ein Papiertransport ist nicht erforderlich.','Meldestelle → Leiter des Stabes'),
  'distribute':('distribute',('Meldestelle',('Leiter des Stabes', 'S2', 'S3', 'S4')),'Ausdrucke austeilen','Mit Erledigt druckt ESAS für jeden Empfänger unter Ergeht an ein eigenes Blatt. Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie an den Leiter des Stabes, S2, S3 und S4 aus. Das Archivexemplar bleibt bei der Meldestelle.','Meldestelle → '+' · '.join(['Leiter des Stabes', 'S2', 'S3', 'S4'])),},
}

def _office(d,title):
    d.rectangle((0,0,W,136),fill='#17364b')
    text(d,(48,44),title,47,'#ffffff',True,'lm')
    text(d,(48,99),'ANIMIERTER MELDEWEG  ·  Fiktiver Übungsstab',27,'#badce6',False,'lm')
    rect(d,(58,188,340,445),'#d4e6ec','#bed0d5',4,15)
    d.rectangle((78,207,320,425),fill='#e8f4f6')
    d.line((199,208,199,425),fill='#b2cdd8',width=7);d.line((78,316,320,316),fill='#b2cdd8',width=7)
    rect(d,(1585,194,1855,420),'#e1e9e3','#bdccd0',4,15)
    for k in range(4):d.line((1608,228+k*42,1831,228+k*42),fill='#b1c8b7',width=4)
    d.line([(1627,214),(1729,398),(1830,250)],fill='#8ab6c3',width=7,joint='curve')
    d.rectangle((0,765,W,1080),fill='#dce4e8')
    d.rectangle((0,752,W,765),fill='#b8c8cf')

def _layout(carrier):
    """Feste Stationen je Meldeweg, in beiden Animationen eines Films identisch."""
    if carrier=='Meldestelle':
        return {'half':220,'desks':[(475,'Meldestelle')],'printer':915,'leader_desk':1450,'leader_seat':1540,
                'seat':{'Meldestelle':265},'pickup':825,'stand':1340,'ms_seat':None}
    return {'half':165,'desks':[(300,'Meldestelle'),(760,carrier)],'printer':1180,'leader_desk':1620,'leader_seat':1710,
            'seat':{carrier:600},'pickup':1090,'stand':1505,'ms_seat':380,'ms_handover':545}

def route_frame(mode,carrier,title,t):
    im=Image.new('RGB',(W,H),'#f5f6f3');d=ImageDraw.Draw(im);_office(d,title);ground=905
    L=_layout(carrier);half=L['half']
    for x,role in L['desks']:
        desk(d,x,710,role,True,role==carrier and mode=='back_to_desk' and t>15,half=half)
    desk(d,L['leader_desk'],710,'Leiter des Stabes',False,half=half)
    desk(d,L['printer'],720,'Drucker',False,half=min(half,190))
    printer(d,L['printer'],663,mode=='to_leader' and t<6.2)
    seat=L['seat'][carrier];pickup,stand,lead=L['pickup'],L['stand'],L['leader_seat']
    if L['ms_seat'] is not None:
        handover=mode=='deliver_ms'
        staff(d,L['ms_seat'],ground,'Meldestelle',t,seated=1,direction=1,reach=ease(t,13,15) if handover else .55+.15*math.sin(t*5),paper=handover and t>=15)
    if mode=='to_leader':
        x=seat+(pickup-seat)*ease(t,2.7,6)+(stand-pickup)*ease(t,7,12)
        staff(d,lead,ground,'LtStb',t,seated=1,direction=-1,reach=1.2*ease(t,12,14),paper=t>=14)
        staff(d,x,ground,carrier,t*1.35,walking=2.7<t<6 or 7<t<12,seated=1-ease(t,1.8,2.7),direction=1,
              reach=.85*(1-ease(t,1.8,2.7))+ease(t,5.5,6.3)*(1-ease(t,6.7,7))+1.2*ease(t,12,14),paper=6.3<=t<14)
        stage='Ausdruck liegt bereit' if t<2.7 else 'Ausdruck abholen' if t<7 else 'Zum Leiter des Stabes gehen' if t<12 else 'Meldung zur Kontrolle vorlegen'
    elif mode=='back_to_desk':
        # 0–4,5 s: Der Leiter prüft, schreibt und zeichnet am Ausdruck ab; danach Rückgabe und Rückweg.
        x=stand+(seat-stand)*ease(t,5.5,13.5)
        writing=t<4.5
        staff(d,lead,ground,'LtStb',t,seated=1,direction=-1,reach=(.55+.25*math.sin(t*9)) if writing else 1.1*(1-ease(t,4.5,5.5)),paper=t<5)
        staff(d,x,ground,carrier,t*1.35,walking=5.5<t<13.5,seated=ease(t,13.5,14.8),direction=-1 if t<13.5 else 1,
              reach=ease(t,4.3,5) if t<5.5 else .8*ease(t,14.8,16),paper=5<=t<16)
        stage='Leiter kontrolliert, ergänzt und zeichnet ab' if t<5 else 'Zurück zum Arbeitsplatz' if t<13.5 else 'Änderungen in ESAS einpflegen'
    elif mode=='deliver_ms':
        # 0–4,5 s: Der Leiter kontrolliert, ergänzt und zeichnet am Ausdruck ab; danach bringt S2 den Zettel zur Meldestelle.
        target=L['ms_handover'];x=stand+(target-stand)*ease(t,5.5,13.5)
        writing=t<4.5
        staff(d,lead,ground,'LtStb',t,seated=1,direction=-1,reach=(.55+.25*math.sin(t*9)) if writing else 1.1*(1-ease(t,4.5,5.5)),paper=t<5)
        staff(d,x,ground,carrier,t*1.35,walking=5.5<t<13.5,direction=-1,reach=ease(t,4.3,5) if t<5.5 else ease(t,13.5,15),paper=5<=t<15)
        stage='Leiter kontrolliert, ergänzt und zeichnet ab' if t<5 else 'Zur Meldestelle bringen' if t<13.5 else 'An die Meldestelle übergeben'
    else:raise ValueError(mode)
    rect(d,(52,979,1868,1051),'#edf3f4',r=20)
    text(d,(80,1015),stage,35,'#17364b',True,'lm')
    return im

def distribute_frame(title,recipients,t):
    """Die Meldestelle holt die Ausdrucke vom Drucker und teilt sie nacheinander an die Empfänger aus."""
    im=Image.new('RGB',(W,H),'#f5f6f3');d=ImageDraw.Draw(im);_office(d,title);ground=905
    ms_desk,prn=320,690;n=len(recipients)
    xs=[960+round(i*(1680-960)/(n-1)) for i in range(n)] if n>1 else [1320]
    half=min(150,int((xs[1]-xs[0])/2-20)) if n>1 else 170
    desk(d,ms_desk,710,'Meldestelle',True,False,half=150)
    desk(d,prn,720,'Drucker',False,half=150)
    printer(d,prn,663,t<3)
    seg=(14.5-4.5)/n
    reached=[4.5+(i+1)*seg-1.2 for i in range(n)]
    for i,(x,r) in enumerate(zip(xs,recipients)):
        role={'Leiter des Stabes':'LtStb'}.get(r,r)
        desk(d,x,710,r,False,half=half)
        got=t>=reached[i]+.6
        staff(d,x+60,ground,role,t,seated=1,direction=-1,reach=ease(t,reached[i],reached[i]+.6)*(1-ease(t,reached[i]+1,reached[i]+1.6)),paper=got)
    # Weg: Platz → Drucker → Empfänger nacheinander
    pts=[(0,ms_desk-170),(2,ms_desk-170),(4,prn-60)]
    for i,x in enumerate(xs):pts.append((reached[i]-.2,x-95));pts.append((reached[i]+.9,x-95))
    x=pts[0][1];walking=False
    for (t0,x0),(t1,x1) in zip(pts,pts[1:]):
        if t0<=t<=t1:
            x=x0+(x1-x0)*ease(t,t0,t1);walking=abs(x1-x0)>1
            break
        if t>t1:x=x1
    near=any(abs(t-(r+.3))<.6 for r in reached)
    staff(d,x,ground,'Meldestelle',t*1.35,walking=walking and not near,seated=1-ease(t,1.2,2),direction=1,
          reach=1 if near else (.8*ease(t,3.6,4.2)*(1-ease(t,4.3,4.6)) if t<4.6 else 0),paper=4.2<=t<reached[-1]+.6)
    stage='Ausdrucke liegen bereit' if t<2 else 'Ausdrucke abholen' if t<4.5 else 'Ausdrucke an die Empfänger austeilen' if t<reached[-1]+.6 else 'Alle Empfänger haben ihr Exemplar'
    rect(d,(52,979,1868,1051),'#edf3f4',r=20)
    text(d,(80,1015),stage,35,'#17364b',True,'lm')
    return im

def route_still(stem,name,t):
    mode,carrier,title,_speech,_roles=ROUTES[stem][name]
    if mode in ('to_leader','back_to_desk','deliver_ms'):return route_frame(mode,carrier,title,t)
    if mode=='digital':return frame((carrier[0],carrier[1],'digital',title,title),t,False,'ANIMIERTER MELDEWEG')
    if mode=='mail':return frame((carrier[0],carrier[1],'mail',title,title),t,False,'ANIMIERTER MELDEWEG')
    if mode=='phone':return frame((carrier,'Empfänger','phone',title,title),t,False,'ANIMIERTER MELDEWEG')
    if mode=='distribute':return distribute_frame(title,carrier[1],t)
    raise ValueError(mode)

def render_route(out,stem,name):
    target=out/f'{stem}-{name}.mp4'
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for i in range(RENDER_SECONDS*FPS):p.stdin.write(route_still(stem,name,i/FPS).tobytes())
        p.stdin.close()
        if p.wait()!=0:raise RuntimeError(target)
    return target

# Anfangsanimation je Video: alle laut SKKM-Richtlinie bzw. ÖBFV-Behelf E-31 zuständigen Stellen am Computer,
# mit dem Sprechertext zur Zuständigkeit. Der erste Satz nennt alle zuständigen Stellen.
# (Video -> (Rollen, Symbol, Titel, Sprechertext)); Quellen je Video in docs/video-hilfe/katalog.json (zustaendigkeit_quelle).
INTRO={
 '01-anmeldung':(('Alle',),'login','Anmeldung und Navigation','Die Anmeldung betrifft alle Stabsfunktionen. Jede Stabsfunktion meldet sich persönlich an und arbeitet nur in ihrer eigenen Rolle. Benutzer und Rechte richtet der Administrator ein.'),
 '02-einsatzstellen':(('S2','S3'),'map','Einsatzstellenübersicht','Mit der Einsatzstellenübersicht arbeiten S2 – Lage und S3 – Einsatz. S2 bezeichnet jede Gefahren-, Schadens- und Einsatzstelle eindeutig und hält ihren Stand mit Uhrzeit und Änderungen aktuell. S3 stellt die laufenden Einsätze dar und teilt den Einsatzstellen die Kräfte zu. So steht es im ÖBFV-Behelf E-31 und in der SKKM-Richtlinie. Im Video bedient S2 die Übersicht.'),
 '03-abschnitte':(('S2','S3'),'map','Einsatzstellen und Abschnitte','Mit Einsatzstellen und Abschnitten arbeiten S2 – Lage und S3 – Einsatz. S2 führt in der Einsatzstellenübersicht den Stand je Einsatzstelle und je Abschnitt. S3 plant die Durchführung und teilt die Kräfte den Abschnitten und Einsatzstellen zu; die Bezeichnungen müssen mit der Einsatzstellenübersicht übereinstimmen. Im Video bedient S2 das Board.'),
 '04-kraefte':(('S1','S3'),'truck','Fahrzeuge und Mannschaft','Mit Fahrzeugen und Mannschaft arbeiten S1 – Personal und S3 – Einsatz. S1 führt die Stärkeübersicht: wie viele Kräfte zu welchem Zeitpunkt im Einsatz stehen und welche frei sind. S3 teilt die Kräfte den Einsatzstellen und Abschnitten zu; Kräfteeinteilung und Stärkeübersicht müssen übereinstimmen. Im Video bedient S2 das Board, weil ESAS die Bearbeitung standardmäßig S2 freigibt.'),
 '05-meldestelle':(('Meldestelle',),'digital','Meldestelle – eingehende Meldung','Für eingehende Meldungen ist die Meldestelle zuständig. Laut ÖBFV-Behelf E-31 nimmt sie alle eingehenden Informationen entgegen, trägt sie ins Geschäftsbuch ein, legt sie dem Leiter des Stabes vor und verteilt sie danach an die Sachgebiete.'),
 '06-scan':(('Meldestelle',),'scan','Meldezettel scannen','Für eingescannte Meldezettel ist die Meldestelle zuständig. Laut ÖBFV-Behelf E-31 verschriftlicht sie eingehende Informationen; sie prüft die erkannten Angaben gegen das Original und erfasst sie im Geschäftsbuch.'),
 '07-sprache':(('Meldestelle',),'mic','Spracheingabe','Für diktierte Meldungen ist die Meldestelle zuständig, weil sie eingehende Informationen verschriftlicht. Sie prüft den erkannten Text vor dem Speichern.'),
 '08-aufgaben':(('Alle',),'checklist','Aufgabenübersicht','Die Aufgabenübersicht nutzen alle Sachgebiete für ihre eigenen Aufträge. Laut SKKM-Richtlinie ist S3 – Einsatz für die Aufträge federführend. Jedes Sachgebiet führt seine Aufträge in der eigenen Übersicht und meldet die Erledigung zurück.'),
 '09-lagekarte':(('S2',),'map','Karte und Einsatzposition','Für die Lagekarte ist S2 – Lage zuständig. Laut SKKM-Richtlinie führt S2 die Lagekarte, in der Gefahren und Schäden verortet werden, und hält sie aktuell.'),
 '10-wetter-pegel':(('S2',),'water','Wetterinformationen und Pegel','Für Wetterinformationen ist S2 – Lage zuständig. Laut SKKM-Richtlinie ist die Wetterlage Teil der allgemeinen Lage, die S2 beurteilt. Pegelstände nennt die Richtlinie nicht ausdrücklich; sie fließen hier als Teil der Lage ein.'),
 '11-protokolle':(('Meldestelle','S3'),'books','Geschäftsbuch und Einsatztagebuch','Mit den Protokollen arbeiten die Meldestelle und S3 – Einsatz. Die Meldestelle führt das Geschäftsbuch: jeder Ein- und Ausgang erhält eine Geschäftszahl mit Uhrzeit und Absender. S3 führt das Einsatztagebuch mit Entscheidungen, Aufträgen und Lagemeldungen; für den einzelnen Eintrag ist das federführende Sachgebiet verantwortlich. Im Video bedient der Leiter des Stabes die Ansicht.'),
 '12-postfach':(('Alle',),'mail','E-Mail-Postfach','Das Postfach nutzen alle Stabsstellen; jede ist für ihre eigenen E-Mails verantwortlich. Laut SKKM-Richtlinie organisiert S6 – Kommunikation die Kommunikation des Stabes.'),
 '13-dateiablage':(('Alle',),'folder','Dateiablage','Die Dateiablage nutzen alle Stabsstellen. Jede legt dort ihre eigenen Unterlagen ab und ist für sie verantwortlich.'),
 '14-kontakte':(('S6',),'phone','Kontakte','Für die Kontakte ist S6 – Kommunikation zuständig. Laut ÖBFV-Behelf E-31 führt S6 das Kommunikationsverzeichnis; die übrigen Stabsstellen nutzen es für ihre Arbeit.'),
 '15-stabsuebung':(('Alle',),'checklist','Durchgängige Stabsübung','Die Stabsübung betrifft alle Stabsfunktionen. Laut SKKM-Richtlinie leitet der Leiter des Stabes die Stabsarbeit; Meldestelle und Sachgebiete erfassen Meldungen, verteilen sie, erteilen Aufträge, führen das Lagebild und dokumentieren im Einsatztagebuch.'),
 'Meldestelle-Eingang-LtStb-ohne-computer':(('Meldestelle',),'paper','Meldestelle – Eingang ohne Computer','Für eingehende Meldungen ist die Meldestelle zuständig. Laut ÖBFV-Behelf E-31 erfasst sie jede eingehende Meldung, legt sie dem Leiter des Stabes zur Kontrolle vor und verteilt sie danach an die Sachgebiete.'),
 'Meldestelle-Eingang-LtStb-mit-computer':(('Meldestelle',),'digital','Meldestelle – Eingang mit Computer','Für eingehende Meldungen ist die Meldestelle zuständig. Der Leiter des Stabes kontrolliert und bestätigt sie in ESAS, danach verteilt die Meldestelle die Ausdrucke.'),
 'Stabsstelle-Ausgang-LtStb-ohne-computer':(('S2',),'paper','Stabsstelle – Ausgang ohne Computer','Ein Ausgang entsteht immer bei einer Stabsstelle, hier S2 – Lage. Der Leiter des Stabes kontrolliert und zeichnet ab; die Meldestelle vervollständigt, übermittelt und verteilt.'),
 'Stabsstelle-Ausgang-LtStb-mit-computer':(('S2',),'digital','Stabsstelle – Ausgang mit Computer','Ein Ausgang entsteht immer bei einer Stabsstelle, hier S2 – Lage. Der Leiter des Stabes kontrolliert und bestätigt ihn; das betroffene Sachgebiet ergänzt nur er.'),
 'Meldestelle-Ausgang-LtStb-ohne-computer':(('Meldestelle',),'paper','Meldestelle – Ausgang ohne Computer','Für die Übermittlung eines abgezeichneten Ausgangs nach außen ist die Meldestelle zuständig. Laut ÖBFV-Behelf E-31 fertigt sie genehmigte Ausgänge ab, trägt sie ins Geschäftsbuch ein und verteilt die Ausdrucke.'),
 'Meldestelle-Ausgang-LtStb-mit-computer':(('Meldestelle',),'digital','Meldestelle – Ausgang mit Computer','Für die Übermittlung eines bestätigten Ausgangs ist die Meldestelle zuständig. Sie ergänzt den Kanal, übermittelt, schließt ab und verteilt die Ausdrucke.'),
 'Stabsstelle-Ausgang-Direkt-Email-computer':(('S6',),'mail','Stabsstelle – Ausgang per E-Mail','Jede Stabsstelle kann aus ihrem Postfach direkt kommunizieren, hier S6 – Kommunikation. Die Meldestelle schließt den so entstandenen Protokolleintrag ab und verteilt die Ausdrucke.'),
}
ROLE_LABEL={'S1':'S1 – Personal','S2':'S2 – Lage','S3':'S3 – Einsatz','S4':'S4 – Versorgung','S5':'S5 – Öffentlichkeitsarbeit','S6':'S6 – Kommunikation','LtStb':'Leiter des Stabes','Meldestelle':'Meldestelle','Alle':'alle Stabsfunktionen'}

def intro_roles_label(roles):
    names=[ROLE_LABEL.get(r,r) for r in roles]
    return names[0] if len(names)==1 else ', '.join(names[:-1])+' und '+names[-1]

def intro_frame(stem,t):
    """Anfangsanimation: je zuständiger Stelle eine Person am Computer mit Rollenbezeichnung."""
    roles,kind,title,_speech=INTRO[stem]
    im=Image.new('RGB',(W,H),'#f5f6f3');d=ImageDraw.Draw(im)
    d.rectangle((0,0,W,136),fill='#17364b')
    text(d,(48,44),title,47,'#ffffff',True,'lm')
    text(d,(48,99),'ESAS-HILFEVIDEO  ·  Zuständigkeit nach SKKM-Richtlinie und ÖBFV-Behelf E-31',27,'#badce6',False,'lm')
    rect(d,(58,188,340,445),'#d4e6ec','#bed0d5',4,15)
    d.rectangle((78,207,320,425),fill='#e8f4f6')
    d.line((199,208,199,425),fill='#b2cdd8',width=7);d.line((78,316,320,316),fill='#b2cdd8',width=7)
    d.rectangle((0,765,W,1080),fill='#dce4e8');d.rectangle((0,752,W,765),fill='#b8c8cf')
    ground=905
    people=['S1','S2','S3','S6'] if roles==('Alle',) else list(roles)
    n=len(people)
    if n==1:
        desk(d,930,710,ROLE_LABEL.get(people[0],people[0]),True,t>1.5)
        staff(d,650,ground,people[0],t,seated=1,direction=1,reach=.7+.18*math.sin(t*7))
        obj(d,1400,560,kind,1.1)
    else:
        # Arbeitsplätze gleichmäßig verteilt; jede Person arbeitet am eigenen Computer (phasenversetzt).
        span=1380 if n>2 else 1000
        xs=[960-span//2+round(i*span/(n-1)) for i in range(n)]
        half=min(200,span//(2*(n-1))-50)
        for i,(x,role) in enumerate(zip(xs,people)):
            desk(d,x+60,710,'',True,t>1.5+i*.6,half=half)
            staff(d,x-95,ground,role,t+i*.4,seated=1,direction=1,reach=.7+.18*math.sin(t*7+i*1.7))
            # Namensschild über dem Arbeitsplatz: gut lesbar, von keiner Figur verdeckt.
            label=ROLE_LABEL.get(role,role);w=24*len(label)//1+40
            rect(d,(x-w//2,470,x+w//2,522),'#17364b',r=12)
            text(d,(x,496),label,30,'#ffffff',True)
        if n==2: obj(d,960,330,kind,.9)
    rect(d,(52,979,1868,1051),'#edf3f4',r=20)
    text(d,(80,1015),'Zuständig: '+intro_roles_label(roles),35,'#17364b',True,'lm')
    return im

def render_intro(out,stem):
    target=out/f'{stem}-intro.mp4'
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for i in range(RENDER_SECONDS*FPS):p.stdin.write(intro_frame(stem,i/FPS).tobytes())
        p.stdin.close()
        if p.wait()!=0:raise RuntimeError(target)
    return target

def render(out,stem,spec,review=False):
    target=out/(stem+('-kontrolle' if review else '')+'.mp4')
    header='ANIMIERTER MELDEWEG' if stem in ROUTES else 'ANIMIERTE SZENE'
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for i in range(RENDER_SECONDS*FPS):p.stdin.write(frame(spec,i/FPS,review,header).tobytes())
        p.stdin.close()
        if p.wait()!=0:raise RuntimeError(stem)
    return target

def main():
    p=argparse.ArgumentParser();p.add_argument('output',type=Path);p.add_argument('--chapter',choices=SCENES);p.add_argument('--both',action='store_true');args=p.parse_args();args.output.mkdir(parents=True,exist_ok=True)
    for key,spec in SCENES.items():
        if args.chapter and key!=args.chapter:continue
        print(render(args.output,key,spec),flush=True)
        if args.both: print(render(args.output,key,spec,review=True),flush=True)
        for name in ROUTES.get(key,{}):print(render_route(args.output,key,name),flush=True)
if __name__=='__main__':main()
