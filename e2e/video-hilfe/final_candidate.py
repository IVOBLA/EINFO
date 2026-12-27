"""Create final-review candidates from successful, timing-audited ESAS workprints.

These are candidates, never automatically approved or copied to published media.
The narration uses an explicitly supplied local neural voice model (stimme.py); no remote speech
service receives the exercise content. All source video timestamps are preserved.
"""
import argparse
import hashlib
from io import BytesIO
from PIL import Image, ImageStat
import json
import math
from pathlib import Path
import re
import subprocess
import tempfile
import wave

import numpy as np

from person_scenes import FILME, ROLE_LABEL, phasendauer, intro_frame, render_phasen, route_frame
from speech import PAUSEN, TARGET_SPS, pause_nach, sentences, spoken_syllables
from stimme import STARTWERTE, Stimme

FPS=15

def run(*args, **kwargs):
    subprocess.run(args,check=True,**kwargs)

def duration(path):
    return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(path)]))

def probe(path):
    return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(path)]))['streams']

# Einheitliche Sprechrate in Silben je Sekunde ohne Sprechpausen im Satz (Schulungsfilme: rund ein Fünftel langsamer als das
# natürliche Tempo der Stimme, Vorgabe des Anwenders). Das Stimmmodell selbst wird nur leicht gebremst: Unter Tempo 0,85
# wiederholt es vereinzelt Wörter oder schweigt mitten im Satz. Den Rest übernimmt dehnen() bei gleicher Tonhöhe.
TARGET_RATE=TARGET_SPS
MODELL_RATE=4.5
TEMPO=0.92
TEMPO_RANGE=(0.88,1.15)
DEHNUNG_RANGE=(1.0,1.4)
RATE_TOLERANCE=0.06
MIN_SYLLABLES_FOR_RATE=8
# Pausen im Satz: Ein Komma darf nachklingen, länger soll der Sprecher mitten im Satz nicht schweigen.
MAX_SATZPAUSE=0.6
LEISE_DB=-42
# Satzteile: Pausen ab AB_PAUSE (kürzere sind Verschlusslaute) werden auf SATZTEIL_PAUSE verlängert.
AB_PAUSE=0.2
SATZTEIL_PAUSE=0.45
# Stummer Vorlauf (Player und AAC-Grenzen schneiden sonst die ersten Silben ab) und Nachlauf je Szene.
LEAD_SILENCE=PAUSEN['vorlauf']
TAIL=PAUSEN['nachlauf']
# Trittschall weg, gleichbleibende Lautheit; der Ton wird nicht beschleunigt oder gebremst.
TON='highpass=f=70,volume=-3dB,alimiter=limit=0.9:level=false,apad'

def chunks(text):
    result=[]
    part=''
    for word in text.split():
        if part and len(part+' '+word)>72:
            result.append(part);part=''
        part=(part+' '+word).strip()
    if part: result.append(part)
    return result

def sprechzeit(audio,rate):
    """Sekunden, in denen tatsächlich gesprochen wird (Pausen im Satz ab 0,12 s zählen nicht)."""
    n=max(1,rate//100);fenster=np.abs(audio[:len(audio)//n*n].astype(np.int32)).reshape(-1,n).max(axis=1)>260
    pause=0;lauf=0
    for laut in list(fenster)+[True]:
        if laut:
            if lauf>=12:pause+=lauf
            lauf=0
        else:lauf+=1
    return max(0.1,(len(fenster)-pause)/100)

def laengste_pause(audio,rate):
    """Längste leise Stelle im Satz in Sekunden, auch vor dem ersten Wort (Pegel unter LEISE_DB)."""
    n=max(1,rate//100);r=np.sqrt((audio[:len(audio)//n*n].astype(np.float32).reshape(-1,n)**2).mean(axis=1))/32767
    laengste=lauf=0
    for leise in 20*np.log10(r+1e-9)<LEISE_DB:
        lauf=lauf+1 if leise else 0
        laengste=max(laengste,lauf)
    return laengste/100

def dehnen(audio,rate,faktor):
    """Verlängert die Sprache um den Faktor, Tonhöhe und Klang bleiben (WSOLA, ffmpeg atempo)."""
    if faktor<=1.005:return audio
    r=subprocess.run(['ffmpeg','-v','error','-f','s16le','-ar',str(rate),'-ac','1','-i','-','-af',f'atempo={1/faktor:.5f}','-f','s16le','-'],
        input=audio.astype('<i2').tobytes(),capture_output=True,check=True)
    return np.frombuffer(r.stdout,'<i2').astype(np.int16)

def pausen_verlaengern(audio,rate):
    """Sprechpausen an Komma und Doppelpunkt auf SATZTEIL_PAUSE verlängern, damit die Gliederung des Satzes hörbar wird."""
    n=max(1,rate//100);k=len(audio)//n
    leise=20*np.log10(np.sqrt((audio[:k*n].astype(np.float32).reshape(k,n)**2).mean(axis=1))/32767+1e-9)<LEISE_DB
    teile=[];ab=0;i=0
    while i<k:
        j=i
        while j<k and leise[j]:j+=1
        if i>0 and j<k and AB_PAUSE<=(j-i)/100<SATZTEIL_PAUSE:
            mitte=(i+j)//2*n;teile+=[audio[ab:mitte],np.zeros(round((SATZTEIL_PAUSE-(j-i)/100)*rate),np.int16)];ab=mitte
        i=max(j,i+1)
    return np.concatenate(teile+[audio[ab:]])

def satz_sprechen(stimme,satz):
    """Spricht den Satz und bringt ihn auf die Zielrate.

    Verworfen werden Versuche, die stark von MODELL_RATE abweichen oder mitten im Satz schweigen; dann folgt ein anderes Tempo,
    danach der nächste Startwert."""
    n=spoken_syllables(satz);lang=n>=MIN_SYLLABLES_FOR_RATE;beste=None
    for startwert in STARTWERTE:
        tempo=TEMPO
        for _ in range(4):
            audio=stimme.sprechen(satz,tempo,startwert);rate=n/sprechzeit(audio,stimme.rate);pause=laengste_pause(audio,stimme.rate)
            # Zu schnell ist kein Fehler, solange dehnen() den Rest schafft; zu langsam lässt sich nicht ausgleichen.
            dehnung=min(DEHNUNG_RANGE[1],max(DEHNUNG_RANGE[0],rate/TARGET_RATE)) if lang else MODELL_RATE/TARGET_RATE
            abweichung=abs(rate/dehnung/TARGET_RATE-1) if lang else 0.0
            note=(pause>MAX_SATZPAUSE,abweichung>RATE_TOLERANCE,abs(rate/MODELL_RATE-1) if lang else 0.0)
            if beste is None or note<beste[0]:beste=(note,audio,rate,tempo,startwert,pause,dehnung)
            if note[:2]==(False,False) and (note[2]<=0.08 or tempo in TEMPO_RANGE):break
            neu=round(min(TEMPO_RANGE[1],max(TEMPO_RANGE[0],tempo*MODELL_RATE/rate)),3) if lang else tempo
            tempo=round(tempo+.03,3) if neu==tempo else neu
        if beste[0][:2]==(False,False):break
    _note,audio,rate,tempo,startwert,pause,dehnung=beste
    audio=pausen_verlaengern(dehnen(audio,stimme.rate,dehnung),stimme.rate)
    # Sprechrate: im natürlichen Tempo gemessen und um die Dehnung verringert.
    return audio,{'satz':satz,'silben':n,'sekunden':round(len(audio)/stimme.rate,3),'tempo':tempo,'startwert':startwert,'dehnung':round(dehnung,3),'pause':round(pause,2),'silbenProSekunde':round(rate/dehnung,2)}

def voice(phasen,stimme,dest,mindest=()):
    """Vertont die Textabschnitte nacheinander.

    mindest: natürliche Bewegungsdauer je Phase; ist der Text kürzer, folgt eine Pause, damit die Bewegung
    vor dem nächsten Abschnitt fertig ist. Rückgabe: Untertitel, Dauer, Phasenbeginn, Messwerte je Satz."""
    rate=stimme.rate;teile=[np.zeros(round(LEAD_SILENCE*rate),np.int16)];n=len(teile[0]);captions=[];starts=[];raten=[]
    for k,text in enumerate(phasen):
        starts.append(0.0 if k==0 else n/rate);beginn=n
        saetze=sentences(text)
        for i,satz in enumerate(saetze):
            if i:
                teile.append(np.zeros(round(pause_nach(saetze[i-1])*rate),np.int16));n+=len(teile[-1])
            audio,messwert=satz_sprechen(stimme,satz);raten.append(messwert)
            start=n/rate;dauer=len(audio)/rate;teile.append(audio);n+=len(audio)
            # Untertitelzeilen innerhalb eines Satzes: Grenzen nach Textlänge geschätzt.
            zeilen=chunks(satz);summe=sum(map(len,zeilen));bisher=0
            for zeile in zeilen:
                a=start+dauer*bisher/summe;bisher+=len(zeile);captions.append((a,start+dauer*bisher/summe,zeile))
        if k+1<len(phasen):
            ende=max(n+round(pause_nach(saetze[-1])*rate),(beginn if k else 0)+round((mindest[k] if k<len(mindest) else 0)*rate))
            teile.append(np.zeros(ende-n,np.int16));n=ende
    if not captions:raise ValueError('Kein Sprechertext')
    with wave.open(str(dest),'wb') as out:
        out.setparams((1,2,rate,0,'NONE','not compressed'));out.writeframes(np.concatenate(teile).tobytes())
    letzte=(starts[-1] if len(starts)>1 else 0)+(mindest[len(phasen)-1] if len(mindest)>=len(phasen) else 0)
    return captions,n/rate,starts,raten,letzte

def stamp(sec):
    ms=round(sec*1000);return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}'

def ass_stamp(sec):
    c=round(sec*100);return f'{c//360000}:{c//6000%60:02}:{c//100%60:02}.{c%100:02}'

ROLE_NAMES = {"MS":"Meldestelle","LTSTB":"Leiter des Stabes","S1":"S1 – Personal","S2":"S2 – Lage","S3":"S3 – Einsatz","S4":"S4 – Versorgung","S5":"S5 – Öffentlichkeitsarbeit","S6":"S6 – Kommunikation","EL":"Einsatzleiter","NICHT_ANGEMELDET":"Anmeldung / Rollenwechsel"}

# So muss der Sprechertext eine Rolle beim Rollenwechsel nennen.
KURZNAMEN={'Meldestelle':'Meldestelle','Leiter des Stabes':'Leiter'}

def role_name(role):
    return ROLE_NAMES.get(str(role).upper(), str(role))

def role_spans(meta,start,total):
    role=meta.get("role") or meta.get("startRole")
    if not role: raise ValueError("Keine nachgewiesene Aufnahmerolle")
    if meta.get("startRole") != meta.get("endRole") and not meta.get("role") and not meta.get("roleEvents"):
        raise ValueError("Rollenwechsel ohne Zeitnachweis")
    spans=[]; cursor=0
    for event in meta.get("roleEvents") or []:
        at=max(0,min(total,event["ms"]/1000-start))
        if at>cursor: spans.append((cursor,at,'Stabsfunktion: '+role_name(role)))
        role=event["role"];cursor=at
    if meta.get("endRole") and role != meta["endRole"]:
        raise ValueError("Rollenzeitnachweis stimmt nicht mit Endrolle überein")
    if cursor<total: spans.append((cursor,total,'Stabsfunktion: '+role_name(role)))
    return spans

def ass_file(path,captions,roles=()):
    header='''[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,DejaVu Sans,34,&H00FFFFFF,&H00FFFFFF,&H0010243A,&H0010243A,0,0,0,0,100,100,0,0,1,0,0,2,110,110,18,1
Style: Role,DejaVu Sans,26,&H00FFFFFF,&H00FFFFFF,&H0010243A,&H0010243A,-1,0,0,0,100,100,0,0,1,0,0,2,110,110,66,1
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
'''
    lines=[]
    for a,b,txt in captions:
        txt=txt.replace('\\','').replace('{','(').replace('}',')')
        lines.append(f'Dialogue: 0,{ass_stamp(a)},{ass_stamp(b)},Caption,,0,0,0,,{txt}')
    for a,b,role in roles:
        lines.append(f'Dialogue: 1,{ass_stamp(a)},{ass_stamp(b)},Role,,0,0,0,,{role}')
    path.write_text(header+'\n'.join(lines)+'\n')

def first_visible_ui(source):
    # Older chapter-15 workprints include a blank browser before the form opens.
    # Inspect the actual UI area, not the surrounding dark caption strip.
    for i in range(25):
        t=i/10
        raw=subprocess.check_output(['ffmpeg','-v','error','-ss',str(t),'-i',str(source),'-frames:v','1','-vf','crop=1728:972:96:0,scale=160:90','-f','image2pipe','-vcodec','png','-'])
        if raw and ImageStat.Stat(Image.open(BytesIO(raw)).convert('L')).stddev[0]>3:
            return t
    raise ValueError(f'Kein sichtbarer Start der Übungsaufnahme: {source}')

def scene_list(source):
    meta=source.with_suffix('.scenes.json')
    data=json.loads(meta.read_text()); total=duration(source)
    if not data:raise ValueError(f'Keine Szenendaten: {source}')
    scenes=[]
    previous_actor=None
    for i,c in enumerate(data):
        start=float(c.get('captureStart', first_visible_ui(source)*1000 if i == 0 and source.stem == '15-stabsuebung' and 'captureStart' not in c else c.get('startMs',c.get('start',-1))))/1000
        end=float(c.get('endMs',c.get('sceneEnd',-1)))/1000
        if i+1<len(data):
            following=data[i+1]; next_start=float(following.get('captureStart',following.get('startMs',following.get('start',-1))))/1000
            end=min(end,next_start)
        end=min(end,total)
        text=c.get('speech',c.get('text',''))
        actor=c.get('role') or c.get('endRole') or c.get('startRole')
        if actor and actor != 'NICHT_ANGEMELDET':
            name=role_name(actor)
            kurz=KURZNAMEN.get(name,name.split(' ')[0])
            if previous_actor and actor != previous_actor and kurz not in text:
                raise ValueError(f'{source.stem}: Text nennt beim Rollenwechsel {name} nicht: {text[:60]}')
        previous_actor=actor
        if not text or not 0<=start<end<=total:raise ValueError(f'Ungültige Szene {source}: {c}')
        scenes.append({'art':'aufnahme','quelle':source,'start':start,'laenge':end-start,'text':text,'meta':c})
    return scenes


def stable_tail_start(source,start,length):
    # Only a final continuously frozen stretch may be shortened. A small
    # threshold tolerates codec noise; any significant change ends a freeze.
    result=subprocess.run(['ffmpeg','-hide_banner','-nostats','-ss',str(start),'-i',str(source),
        '-t',str(length),'-an','-vf','fps=5,scale=320:180,freezedetect=n=-55dB:d=1.5',
        '-threads','1','-f','null','-'],capture_output=True,text=True,check=True)
    frozen=None
    for line in result.stderr.splitlines():
        if 'freeze_start:' in line:
            frozen=float(line.rsplit('freeze_start:',1)[1].strip())
        elif 'freeze_end:' in line:
            frozen=None
    return frozen

def leerer_anfang(source,start,laenge,hoechstens=2.0):
    """Dauer des leeren weißen Bildes am Szenenanfang: Die Aufnahme läuft schon, während der Browser die erste Seite lädt."""
    r=subprocess.run(['ffmpeg','-v','error','-ss',str(start),'-i',str(source),'-t',str(min(hoechstens,laenge)),
        '-vf',f'fps={FPS},crop=1728:880:96:0,scale=96:54','-pix_fmt','gray','-f','rawvideo','-'],capture_output=True,check=True)
    bilder=np.frombuffer(r.stdout,np.uint8).reshape(-1,54*96)
    leer=next((i for i,b in enumerate(bilder) if b.std()>1.5),0)
    return leer/FPS

def visual_limit(source,start,length,spoken,meta):
    # CDP captures have exact frame timing; other recordings are shortened
    # only if the final image remains frozen. Never remove role changes.
    last_event=max([0]+[e['ms']/1000-start for e in meta.get('roleEvents',[])])
    action_end=meta.get('captureActionEndMs')
    if action_end is not None:
        safe=float(action_end)/1000
    elif meta.get('actionEnd') is not None:
        safe=float(meta['actionEnd'])/1000-start
    else:
        freeze=stable_tail_start(source,start,length)
        if freeze is None:return length
        safe=freeze
    return min(length,max(2.5,spoken+TAIL,safe+0.9,last_event+0.9))

def encode(scene,stem,stimme,folder):
    folder.mkdir();audio=folder/'sprache.wav'
    if scene['art']=='aufnahme':
        caps,spoken,_s,rates,_l=voice([scene['text']],stimme,audio);source,start,length,meta=scene['quelle'],scene['start'],scene['laenge'],scene['meta']
        length=visual_limit(source,start,length,spoken,meta);total=math.ceil(max(length,spoken+TAIL)*FPS)/FPS
        roles=role_spans(meta,start,total);geo=''
    else:
        caps,spoken,starts,rates,letzte=voice(scene['phasen'],stimme,audio,scene['mindest'])
        total=length=math.ceil(max(spoken+TAIL,letzte)*FPS)/FPS;start=0
        source=render_phasen(folder/'bild.mp4',scene['zeichne'],starts,total)
        roles=[(0,total,scene['rollen'])] if scene['rollen'] else []
        # Animationen auf dieselbe Bildfläche wie die Bedienung (1728 × 972), darunter bleibt die Untertitelzone.
        geo='scale=1728:972,pad=1920:1080:96:0:color=0x10243a,'
    subs=folder/'captions.ass';ass_file(subs,caps,roles);frozen=max(0.0,total-length)
    vf=f'trim=duration={length},setpts=PTS-STARTPTS,{geo}setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration={frozen+1},ass={subs}'
    out=folder/'part.mov'  # Ton unkomprimiert: AAC je Szene fügt an jeder Naht Füllproben ein (Versatz, Knacken)
    run('ffmpeg','-v','error','-y','-ss',str(start),'-i',str(source),'-i',str(audio),'-map','0:v:0','-map','1:a:0','-sn','-vf',vf,'-af',TON,'-t',str(total),'-c:v','libx264','-preset','veryfast','-crf','23','-pix_fmt','yuv420p','-threads','2','-filter_threads','1','-c:a','pcm_s16le','-ar','48000','-ac','1',str(out))
    # visualSpeed bleibt 1: weder Bedienung noch Animation wird gestreckt oder gestaucht.
    assert abs(duration(out)-total)<0.01,(stem,duration(out),total)
    return out,total,caps,roles,{'spoken':round(spoken,3),'lead':LEAD_SILENCE,'visualSpeed':1.0,'frozenSpeech':round(frozen,3),'sentences':rates}

def intro_scene(stem):
    film=FILME[stem]
    return {'art':'animation','name':'intro','phasen':[p['text'] for p in film['intro']],'mindest':(),
            'zeichne':lambda phase,m,t:intro_frame(stem,phase,t),'rollen':''}  # Zuständigkeit steht schon im Bild

def route_scene(stem,name):
    anim=FILME[stem]['animationen'][name]
    return {'art':'animation','name':name,'phasen':[p['text'] for p in anim['phasen']],'mindest':phasendauer(stem,name),
            'zeichne':lambda phase,m,t:route_frame(stem,name,phase,m,t),'rollen':' → '.join(ROLE_LABEL.get(r,r) for r in anim['rollen'][:1])+' → '+' · '.join(ROLE_LABEL.get(r,r) for r in anim['rollen'][1:]) if len(anim['rollen'])>1 else ROLE_LABEL[anim['rollen'][0]]+' → externer Empfänger'}

def film_scenes(stem,originals):
    """Anfangsanimation, dann die Bedienung in Aufnahmereihenfolge; nach jeder mit after markierten Szene
    folgt genau die benannte Animation. Keine Animation ohne Marker, keine doppelt."""
    vorhanden=FILME[stem].get('animationen',{});used=[];out=[intro_scene(stem)]
    for scene in originals:
        out.append(scene)
        names=(scene['meta'] or {}).get('after') or []
        for name in ([names] if isinstance(names,str) else names):
            if name not in vorhanden:raise ValueError(f'Unbekannte Animation {name} in {stem}')
            if name in used:raise ValueError(f'Animation {name} doppelt in {stem}')
            used.append(name);out.append(route_scene(stem,name))
    missing=[n for n in vorhanden if n not in used]
    if missing:raise ValueError(f'Animation ohne Bedienbezug in {stem}: {missing}')
    return out

def pruefe_texte(stem,originals):
    """Jeder Text aus sprechertexte.json kommt genau einmal vor, und nichts anderes wird gesprochen."""
    soll=list(FILME[stem]['szenen'].values());ist=[s['text'] for s in originals]
    if soll!=ist:
        raise ValueError(f'{stem}: Aufnahme und sprechertexte.json stimmen nicht überein (fehlend: {[t[:50] for t in soll if t not in ist]}, zusätzlich: {[t[:50] for t in ist if t not in soll]})')

def candidate(source,dest,stimme):
    stem=source.stem
    video=next(s for s in probe(source) if s['codec_type']=='video')
    if (video['width'],video['height'])!=(1920,1080):raise ValueError(f'Keine Full-HD-Aufnahme: {source}')
    originals=scene_list(source);pruefe_texte(stem,originals)
    for s in originals:
        if s['meta'].get('startUrl')=='about:blank':
            leer=leerer_anfang(s['quelle'],s['start'],s['laenge']);s['start']+=leer;s['laenge']-=leer
    result=dest/(stem+'.mp4');vtt=['WEBVTT',''];audit=[];offset=0
    with tempfile.TemporaryDirectory() as temp:
        root=Path(temp);parts=[]
        for i,scene in enumerate(film_scenes(stem,originals)):
            part,seconds,caps,roles,pacing=encode(scene,stem,stimme,root/str(i));parts.append(part)
            for a,b,txt in caps:vtt += [f'{stamp(offset+a)} --> {stamp(offset+b)}',txt,'']
            aufnahme=scene['art']=='aufnahme'
            audit.append({'kind':'original' if aufnahme else 'animation','name':None if aufnahme else scene['name'],'start':offset,'end':offset+seconds,
                          'speech':scene['text'] if aufnahme else ' '.join(scene['phasen']),'sourceStart':scene.get('start',0),'sourceDuration':scene.get('laenge'),'sourceMetadata':scene.get('meta'),'roleSpans':roles,**pacing})
            offset+=seconds
        concat=root/'parts.txt';concat.write_text(''.join(f"file '{p}'\n" for p in parts))
        run('ffmpeg','-v','error','-y','-f','concat','-safe','0','-i',str(concat),'-c:v','copy','-c:a','aac','-b:a','112k','-movflags','+faststart',str(result))
    result.with_suffix('.vtt').write_text('\n'.join(vtt)+'\n')
    result.with_suffix('.scenes.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2))
    run('ffmpeg','-v','error','-xerror','-i',str(result),'-map','0:v','-map','0:a','-f','null','-')
    streams={s['codec_type']:s for s in probe(result)}
    assert (streams['video']['width'],streams['video']['height'])==(1920,1080) and streams['audio']['codec_name']=='aac'
    return {'name':result.name,'duration':duration(result),'sha256':hashlib.sha256(result.read_bytes()).hexdigest(),'status':'Sichtprüfung ausstehend'}

def main():
    p=argparse.ArgumentParser();p.add_argument('source',type=Path);p.add_argument('dest',type=Path);p.add_argument('--model',type=Path,required=True);a=p.parse_args();a.dest.mkdir(parents=True,exist_ok=True)
    files=sorted(f for f in a.source.rglob('*.mp4') if f.stem in FILME)
    if not files:raise SystemExit('Keine Originalaufnahmen vorhanden')
    stimme=Stimme(a.model);reports=[]
    for source in files:
        report=candidate(source,a.dest,stimme);reports.append(report);print(json.dumps(report,ensure_ascii=False),flush=True)
    (a.dest/'candidate-report.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2))
    (a.dest/'SHA256SUMS').write_text(''.join(f"{r['sha256']}  {r['name']}\n" for r in reports))
if __name__=='__main__':main()
