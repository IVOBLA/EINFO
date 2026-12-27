"""Animierte Zwischenszenen der Hilfevideos: Zuständigkeit am Anfang und Wege der Meldungen.

Der Sprechertext (sprechertexte.json) ist führend. Jede Szene besteht aus Phasen; eine Phase gehört zu genau
einem Textabschnitt und beginnt, wenn dieser gesprochen wird. Die Bewegung läuft immer in Originalgeschwindigkeit
und wartet danach, bis der nächste Textabschnitt beginnt. So passt das Bild zum Text, nicht umgekehrt.
"""
import argparse
import json
import math
from functools import lru_cache
from pathlib import Path
import subprocess
from speech import PAUSEN, estimated_seconds
from PIL import Image, ImageDraw, ImageFont

W,H=1920,1080
FPS=15
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'
BOLD='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
FILME=json.loads(Path(__file__).with_name('sprechertexte.json').read_text(encoding='utf-8'))['filme']
ROLE_LABEL={'S1':'S1 – Personal','S2':'S2 – Lage','S3':'S3 – Einsatz','S4':'S4 – Versorgung','S5':'S5 – Öffentlichkeitsarbeit','S6':'S6 – Kommunikation','LtStb':'Leiter des Stabes','Meldestelle':'Meldestelle','Alle':'alle Stabsfunktionen'}
STAB=('LtStb','S1','S2','S3','S4','S5','S6','Meldestelle')
# Name der Animation -> Bewegungsart. Animationen ohne Weg (elektronisch, Telefon) laufen als Daueranimation.
ART={'handoff':'vorlegen','return':'zurueck','deliver':'uebergeben','distribute':'verteilen','digital':'elektronisch','mail':'email','transmit':'telefon'}

def font(size,bold=False): return ImageFont.truetype(BOLD if bold else FONT,size)

def rect(d,xy,fill,outline=None,width=1,r=18): d.rounded_rectangle(xy,radius=r,fill=fill,outline=outline,width=width)

def text(d,xy,s,size=36,fill='#17364b',bold=False,anchor='mm'): d.text(xy,s,font=font(size,bold),fill=fill,anchor=anchor)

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

def printer(d,x,y,printing):
    rect(d,(x-104,y-62,x+104,y+43),'#7a8e9b',r=12)
    rect(d,(x-71,y-94,x+71,y-46),'#c6d5dc',r=7)
    rect(d,(x-68,y-24,x+68,y+4),'#344c5b',r=5)
    if printing:
        rect(d,(x-61,y-8,x+61,y+66),'#fff','#879ba6',2,3)
        for k in range(3): d.line([(x-42,y+10+15*k),(x+42,y+10+15*k)],fill='#8aa0ac',width=3)
    text(d,(x,y-125),'Drucker',32,bold=True)

def staff(d,x,ground,role,phase=0,walking=False,seated=0,direction=1,reach=0,paper=False,phone=False,schild=True):
    """Frontal, friendly staff characters in the established ESAS office style."""
    palette={'Meldestelle':('#128b8c','#9a4e3a','#edb78f'),'S1':('#8a5a8f','#3d2f28','#e8b48f'),'S3':('#b5643a','#2f2a26','#d9a27e'),'LtStb':('#244966','#9a9c9b','#e3b18e'),'S2':('#3e6994','#43382f','#d4a17d'),'S5':('#a3476b','#2f2a26','#e6b795'),'S4':('#527d6c','#6a503b','#ebba99'),'S6':('#347c97','#684a35','#e4b18e')}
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
    if not schild:return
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
    if role:text(d,(x,y+40),role.upper(),24,bold=True)


def bewegung(name,empfaenger=0):
    """Mindestdauer je Phase in Sekunden (natürliche Bewegungsdauer)."""
    return {'vorlegen':(4.9,5.6,0.5),'zurueck':(2.0,6.4),'uebergeben':(2.0,8.2,0.5),'verteilen':(4.3,0.6+1.75*empfaenger,3.4),
            'elektronisch':(2.6,1.0),'email':(2.6,1.0),'telefon':(3.0,)}[ART[name]]

MAX_ZUEGIG=1.15  # schneller soll niemand durch das Büro gehen
MAX_GEMAECHLICH=1.35  # Schulungsfilm: Bei längerem Text dürfen sich die Personen mehr Zeit lassen
@lru_cache(maxsize=None)
def phasendauer(stem,name):
    """Mindestdauer je Phase, an den Text angepasst: Die Bewegung dauert so lange wie die Erklärung, in natürlichen Grenzen."""
    anim=FILME[stem]['animationen'][name];dauer=[]
    for i,(b,p) in enumerate(zip(bewegung(name,len(anim['rollen'])-1),anim['phasen'])):
        text_s=estimated_seconds(p['text'],lead=PAUSEN['vorlauf'] if i==0 else 0)
        dauer.append(min(b*MAX_GEMAECHLICH,max(b/MAX_ZUEGIG,text_s)))
    return tuple(dauer)

def schild(d,x,y,label,aktiv=True,size=26):
    w=int(font(size,True).getlength(label))+36
    rect(d,(x-w//2,y,x+w//2,y+size+22),'#e67e22' if aktiv else '#17364b',r=12)
    text(d,(x,y+size//2+11),label,size,'#ffffff',True)

_HINTERGRUND={}
def buero(titel,zeile):
    """Büro mit Kopfzeile; einmal gezeichnet und danach kopiert."""
    if (titel,zeile) not in _HINTERGRUND:
        im=Image.new('RGB',(W,H),'#f5f6f3');d=ImageDraw.Draw(im)
        d.rectangle((0,0,W,136),fill='#17364b')
        text(d,(48,44),titel,47,'#ffffff',True,'lm')
        text(d,(48,99),zeile,27,'#badce6',False,'lm')
        rect(d,(58,188,340,445),'#d4e6ec','#bed0d5',4,15)
        d.rectangle((78,207,320,425),fill='#e8f4f6')
        d.line((199,208,199,425),fill='#b2cdd8',width=7);d.line((78,316,320,316),fill='#b2cdd8',width=7)
        d.rectangle((0,765,W,1080),fill='#dce4e8');d.rectangle((0,752,W,765),fill='#b8c8cf')
        _HINTERGRUND[titel,zeile]=im
    im=_HINTERGRUND[titel,zeile].copy()
    return im,ImageDraw.Draw(im)

def fusszeile(d,inhalt):
    rect(d,(52,979,1868,1051),'#edf3f4',r=20)
    text(d,(80,1015),inhalt,35,'#17364b',True,'lm')

# --- Anfangsanimation: Zuständigkeit -------------------------------------------------------------------------

def zustaendig(stem):
    """Zuständige Stellen = die im ersten Satz genannten."""
    return tuple(FILME[stem]['intro'][0]['zeigt'])

def namen(rollen):
    n=[ROLE_LABEL.get(r,r) for r in rollen]
    return n[0] if len(n)==1 else ', '.join(n[:-1])+' und '+n[-1]

def intro_personen(stem):
    gezeigt=[r for p in FILME[stem]['intro'] for r in p['zeigt']]
    return list(STAB) if 'Alle' in gezeigt else [r for r in STAB if r in gezeigt]

def ohne_computer(stem,rolle):
    return stem.endswith('-ohne-computer') and rolle=='LtStb'

def intro_frame(stem,phase,t):
    """Alle im Text genannten Stellen am Arbeitsplatz; hervorgehoben ist, von wem gerade gesprochen wird."""
    film=FILME[stem];genannt=film['intro'][phase]['zeigt']
    im,d=buero(film['titel'],'ESAS-HILFEVIDEO  ·  Zuständigkeit nach SKKM-Richtlinie und ÖBFV-Behelf E-31')
    leute=intro_personen(stem);n=len(leute);ground=905
    aktiv=lambda r:r in genannt or 'Alle' in genannt
    if n<=4:
        mitte=[960] if n==1 else [300+round(i*1240/(n-1)) for i in range(n)] if n>2 else [560,1310]
        for i,(x,r) in enumerate(zip(mitte,leute)):
            papier=ohne_computer(stem,r)
            desk(d,x+80,710,'',not papier,aktiv(r) and t>.6,half=min(200,150 if n==4 else 190))
            if papier:  # wer ohne Computer arbeitet, hat den Ausdruck vor sich liegen
                d.polygon([(x+30,708),(x+58,676),(x+150,676),(x+128,708)],fill='#fffdf5',outline='#82969f')
                for k in range(3):d.line((x+60-k*8,684+k*7,x+138-k*7,684+k*7),fill='#90a7ad',width=2)
            staff(d,x-85,ground,r,t+i*.4,seated=1,direction=1,reach=(.7+.18*math.sin(t*7+i*1.7)) if aktiv(r) else .5,schild=False)
            schild(d,x,480,ROLE_LABEL[r],aktiv(r),28)
        obj(d,1420 if n==1 else 960 if n!=3 else 960,600 if n==1 else 330,film['symbol'],1.1)
    else:
        xs=[960-805+round(i*1610/(n-1)) for i in range(n)]
        for i,(x,r) in enumerate(zip(xs,leute)):
            staff(d,x,ground+10,r,t+i*.3,seated=1,direction=1 if i%2 else -1,reach=(.45+.15*math.sin(t*6+i)) if aktiv(r) else .1,schild=False)
        # gemeinsamer Stabstisch vor den Personen
        rect(d,(40,792,1880,822),'#b68b65',r=8);d.rectangle((60,822,1860,930),fill='#c9a27c')
        for i,(x,r) in enumerate(zip(xs,leute)):
            if ohne_computer(stem,r):  # Ausdruck statt Bildschirm
                d.polygon([(x-40,800),(x-24,768),(x+48,768),(x+32,800)],fill='#fffdf5',outline='#82969f')
                for k in range(3):d.line((x-16-k*4,776+k*7,x+36-k*4,776+k*7),fill='#90a7ad',width=2)
            else:rect(d,(x-46,742,x+46,794),'#456779',r=6);rect(d,(x-8,762,x+8,774),'#badce6',r=4)
            schild(d,x,508 if r not in('LtStb',) else 508,{'LtStb':'Leiter','Meldestelle':'Meldestelle'}.get(r,r),aktiv(r),26)
        obj(d,960,330,film['symbol'],1)
    fusszeile(d,'Zuständig: '+namen(genannt) if phase==0 else namen(genannt) if genannt else 'Administrator')
    return im

# --- Wege der Meldungen --------------------------------------------------------------------------------------

def _stationen(traeger):
    """Feste Arbeitsplätze, in allen Animationen eines Films gleich."""
    if traeger=='Meldestelle':
        return {'half':210,'tische':[(470,'Meldestelle')],'drucker':930,'leiter':1540,'platz':265,'am_drucker':815,'beim_leiter':1345,'ms':None}
    return {'half':165,'tische':[(300,'Meldestelle'),(760,traeger)],'drucker':1180,'leiter':1710,'platz':600,'am_drucker':1070,'beim_leiter':1510,'ms':380,'bei_ms':555}

def _weg(art,anim,phase,m,t,traeger):
    """Papierweg zwischen Arbeitsplatz, Drucker, Leiter des Stabes und Meldestelle."""
    im,d=buero(anim['titel'],'ANIMIERTER MELDEWEG  ·  Übungsstab');g=905;L=_stationen(traeger)
    for x,_r in L['tische']:desk(d,x,710,'',True,False,half=L['half'])
    desk(d,L['leiter']-90,710,'',False,half=L['half']);desk(d,L['drucker'],720,'',False,half=160)
    printer(d,L['drucker'],663,art=='vorlegen' and phase==0 and m<4.2)
    bild={'gehen':False,'sitzt':0,'dir':1,'reach':0,'papier':False}
    leiter_papier=False;leiter_reach=.15;ms_papier=False;ms_reach=.55+.12*math.sin(t*5)
    if art=='vorlegen':
        if phase==0:
            x=L['platz']+(L['am_drucker']-L['platz'])*ease(m,1.1,3.9)
            bild.update(sitzt=1-ease(m,.2,1.1),gehen=1.1<m<3.9,reach=ease(m,3.8,4.3) if m>3.8 else 0,papier=m>4.3)
        elif phase==1:
            x=L['am_drucker']+(L['beim_leiter']-L['am_drucker'])*ease(m,.2,4.2)
            bild.update(gehen=.2<m<4.2,reach=.35+.75*ease(m,4.2,5),papier=m<5.1)
            leiter_papier=m>=5.1;leiter_reach=1.1*ease(m,4.4,5.1)
        else:
            x=L['beim_leiter'];leiter_papier=True;leiter_reach=.7+.05*math.sin(t*2)
    else:
        ziel=L['platz'] if art=='zurueck' else L['bei_ms']
        if phase==0:
            # Der Leiter schreibt am Blatt, bis der Text zu Ende gesprochen ist.
            x=L['beim_leiter'];leiter_papier=True;leiter_reach=.6+.22*math.sin(t*9);bild.update(dir=1)
        elif phase==1:
            ende=6.0 if art=='zurueck' else 6.6
            x=L['beim_leiter']+(ziel-L['beim_leiter'])*ease(m,1.1,ende)
            bild.update(gehen=1.1<m<ende,dir=1 if m<1.1 else -1,papier=m>.6,reach=1.1*ease(m,.1,.6) if m<1.1 else .35)
            leiter_papier=m<=.6;leiter_reach=1.1*(1-ease(m,.6,1.1))
            if art=='uebergeben' and m>ende:
                bild.update(reach=1.1*ease(m,ende,ende+.7),papier=m<ende+.8);ms_papier=m>=ende+.8;ms_reach=1.1*ease(m,ende+.2,ende+.8)
        else:
            x=ziel;bild.update(dir=-1);ms_papier=True;ms_reach=.8+.05*math.sin(t*3)
    if L['ms'] is not None:staff(d,L['ms'],g,'Meldestelle',t,seated=1,direction=1,reach=ms_reach,paper=ms_papier,schild=False)
    staff(d,L['leiter'],g,'LtStb',t,seated=1,direction=-1,reach=leiter_reach,paper=leiter_papier,schild=False)
    staff(d,x,g,traeger,t*1.35,walking=bild['gehen'],seated=bild['sitzt'],direction=bild['dir'],reach=bild['reach'],paper=bild['papier'],schild=False)
    aktiv_leiter=(art=='vorlegen' and phase==2) or (art!='vorlegen' and phase==0)
    schild(d,L['leiter'],470,'Leiter des Stabes',aktiv_leiter)
    if L['ms'] is not None:schild(d,L['ms']-60,470,'Meldestelle',art=='uebergeben' and phase==2)
    schild(d,x,415 if abs(x-L['leiter'])<290 or L['ms'] is not None and abs(x-L['ms'])<290 else 470,ROLE_LABEL.get(traeger,traeger),not aktiv_leiter and not(art=='uebergeben' and phase==2))
    fusszeile(d,anim['phasen'][phase]['bild'])
    return im

def _verteilen(anim,phase,m,t):
    """Meldestelle holt die Ausdrucke, teilt sie aus und legt das Archivblatt an ihrem Platz ab."""
    im,d=buero(anim['titel'],'ANIMIERTER MELDEWEG  ·  Übungsstab');g=905
    leute=anim['rollen'][1:];n=len(leute);tisch,drucker,platz=330,720,150
    xs=[1360] if n==1 else [1080+round(i*620/(n-1)) for i in range(n)]
    half=170 if n==1 else min(150,int((xs[1]-xs[0])/2-8))
    if n==4:xs=[1010+round(i*240) for i in range(4)];half=100
    desk(d,tisch,710,'',True,False,half=150);desk(d,drucker,720,'',False,half=150);printer(d,drucker,663,phase==0 and m<3.4)
    schritt=1.75
    def erreicht(i):return .5+schritt*i+.8
    start=drucker-100
    halt=[x-105 for x in xs]
    if phase==0:x=platz+(start-platz)*ease(m,1.0,3.2);gehen=1.0<m<3.2
    elif phase==1:
        x,gehen=start,False
        for i,h in enumerate(halt):
            von=start if i==0 else halt[i-1];a=.1+schritt*i if i else .1;b=erreicht(i)-.1
            if m>=a:x=von+(h-von)*ease(m,a,b);gehen=a<m<b
    else:x=halt[-1]+(platz-halt[-1])*ease(m,.2,3.0);gehen=.2<m<3.0
    for i,(px,r) in enumerate(zip(xs,leute)):
        hat=phase==2 or phase==1 and m>=erreicht(i)+.45
        desk(d,px,710,'',False,half=half)
        staff(d,px+30,g,r,t+i*.4,seated=1,direction=-1,reach=1.0*(ease(m,erreicht(i),erreicht(i)+.4)-ease(m,erreicht(i)+.6,erreicht(i)+1)) if phase==1 else .15,paper=hat,schild=False)
    gibt=phase==1 and any(abs(m-(erreicht(i)+.3))<.4 for i in range(n))
    abgelegt=phase==2 and m>3.2
    staff(d,x,g,'Meldestelle',t*1.35,walking=gehen,seated=1-ease(m,.2,1.0) if phase==0 else ease(m,3.0,3.6) if phase==2 else 0,
          direction=-1 if phase==2 and m<3.0 else 1,reach=1 if gibt else ease(m,3.2,3.7) if phase==0 else .3,paper=(phase==0 and m>3.7) or phase==1 or (phase==2 and not abgelegt),schild=False)
    if abgelegt:obj(d,tisch+95,650,'folder',1)
    for i,(px,r) in enumerate(zip(xs,leute)):
        schild(d,px+30,470,{'LtStb':'Leiter'}.get(r,r) if n>2 else ROLE_LABEL.get(r,r),phase==1 and abs(m-(erreicht(i)+.3))<.75)
    schild(d,x,415,'Meldestelle',phase!=1 or not gibt)
    fusszeile(d,anim['phasen'][phase]['bild'])
    return im

def _elektronisch(anim,phase,m,t,email=False):
    """Meldung oder E-Mail wandert von Bildschirm zu Bildschirm, niemand trägt Papier."""
    im,d=buero(anim['titel'],'ANIMIERTER MELDEWEG  ·  Übungsstab');g=905;a,b=anim['rollen']
    desk(d,440,710,'',True,phase==1 or m>.5);desk(d,1480,710,'',True,phase==1)
    staff(d,265,g,a,t,seated=1,direction=1,reach=.65+.18*math.sin(t*6) if phase==0 else .4,schild=False)
    staff(d,1660,g,b,t,seated=1,direction=-1,reach=.65+.18*math.sin(t*6+1) if phase==1 or m>2.4 else .3,schild=False)
    q=1 if phase else ease(m,.5,2.4)
    d.line([(560,560),(960,430),(1360,560)],fill='#9fc1cc',width=6,joint='curve')
    x=560+800*q;y=560-130*math.sin(math.pi*q) if q<1 else 560
    if q<1:obj(d,x,y-20,'mail' if email else 'paper')
    elif email:obj(d,960,330,'books')
    else:
        rect(d,(1360,430,1600,520),'#fff8dc','#d9a400',4,12);text(d,(1480,475),'neue Meldung' if phase==0 else 'in Prüfung',28,'#7a5b00',True)
    schild(d,265,470,ROLE_LABEL.get(a,a),phase==0 if not email else phase==1);schild(d,1660,470 if email else 370,ROLE_LABEL.get(b,b),phase==1 if not email else phase==0)
    fusszeile(d,anim['phasen'][phase]['bild'])
    return im

def _telefon(anim,phase,m,t):
    """Telefonat der Meldestelle mit der Gegenstelle; die Sprechblase wechselt."""
    im,d=buero(anim['titel'],'ANIMIERTER MELDEWEG  ·  Übungsstab');g=905
    desk(d,560,710,'',True,False);desk(d,1400,710,'',False)
    staff(d,390,g,'Meldestelle',t,seated=1,direction=1,reach=.5,phone=True,schild=False)
    staff(d,1575,g,'Bauhof',t,seated=1,direction=-1,reach=.5,phone=True,schild=False)
    dran=int(t/2.4)%2
    d.line([(700,470),(1260,470)],fill='#9fc1cc',width=6)
    for k in range(3):
        q=(t*.6+k/3)%1;x=700+560*(q if dran==0 else 1-q);d.ellipse((x-10,460,x+10,480),fill='#e67e22')
    bx=700 if dran==0 else 1260
    rect(d,(bx-120,330,bx+120,420),'#ffffff','#4c7388',4,20)
    for k in range(3):d.ellipse((bx-50+k*50-9,366,bx-50+k*50+9,384),fill='#4c7388')
    schild(d,390,470,'Meldestelle',dran==0);schild(d,1575,470,'Bauhof Musterort',dran==1)
    fusszeile(d,anim['phasen'][phase]['bild'])
    return im

def route_frame(stem,name,phase,m,t):
    """Bild einer Animation: m = Sekunden seit Phasenbeginn (Bewegung), t = laufende Zeit (Ruhebewegung)."""
    anim=FILME[stem]['animationen'][name];art=ART[name]
    m*=bewegung(name,len(anim['rollen'])-1)[phase]/phasendauer(stem,name)[phase]
    if art in('vorlegen','zurueck','uebergeben'):
        return _weg(art,anim,phase,m,t,'S2' if 'S2' in anim['rollen'] else 'Meldestelle')
    if art=='verteilen':return _verteilen(anim,phase,m,t)
    if art=='telefon':return _telefon(anim,phase,m,t)
    return _elektronisch(anim,phase,m,t,art=='email')

def render_phasen(target,zeichne,starts,dauer):
    """Bildfolge genau in der Länge des Tons; starts = Beginn jedes Textabschnitts in Sekunden."""
    cmd=['ffmpeg','-hide_banner','-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-an','-c:v','libx264','-preset','veryfast','-crf','20','-pix_fmt','yuv420p','-threads','2','-movflags','+faststart',str(target)]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as p:
        for i in range(math.ceil(dauer*FPS)+1):
            t=i/FPS;phase=max([0]+[k for k,s in enumerate(starts) if t>=s])
            p.stdin.write(zeichne(phase,t-(starts[phase] if phase else 0),t).tobytes())
        p.stdin.close()
        if p.wait()!=0:raise RuntimeError(target)
    return target

def main():
    p=argparse.ArgumentParser(description='Standbilder aller Animationen zur Sichtprüfung');p.add_argument('output',type=Path);a=p.parse_args();a.output.mkdir(parents=True,exist_ok=True)
    for stem,film in FILME.items():
        for i in range(len(film['intro'])):intro_frame(stem,i,1.5).resize((960,540)).save(a.output/f'{stem}-intro-{i}.jpg')
        for name,anim in film.get('animationen',{}).items():
            for i in range(len(anim['phasen'])):
                for m in (1.5,5.0):route_frame(stem,name,i,m,m).resize((960,540)).save(a.output/f'{stem}-{name}-{i}-{int(m)}.jpg')
if __name__=='__main__':main()
