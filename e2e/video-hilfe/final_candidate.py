"""Create final-review candidates from successful, timing-audited ESAS workprints.

These are candidates, never automatically approved or copied to published media.
Piper uses an explicitly supplied local German neural voice model; no remote speech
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
from person_scenes import SCENES, ROUTES, INTRO, ROLE_LABEL, RENDER_SECONDS, DURATION as ANIMATION_DURATION, render as animation, render_route, render_intro, intro_roles_label
from speech import sentences, spoken_text, spoken_syllables, TARGET_SPS

FPS=15
RATE=24000

def run(*args, **kwargs):
    subprocess.run(args,check=True,**kwargs)

def duration(path):
    return float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',str(path)]))

def probe(path):
    return json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',str(path)]))['streams']

# Einheitliche Sprechrate: Piper spricht kurze Sätze und Abkürzungen trotz fester
# length-scale merklich langsamer (Messung 11.12.2026: ±20–30 % je Satz). Jeder Satz
# wird daher nach der Synthese gemessen und bei Abweichung über RATE_TOLERANCE mit
# angepasster length-scale neu synthetisiert (Piper-eigene Dauersteuerung, kein atempo).
LENGTH_SCALE = 1.40
LENGTH_SCALE_RANGE = (1.0, 2.0)
RATE_TOLERANCE = 0.05
MIN_SYLLABLES_FOR_RATE = 6
SENTENCE_PAUSE = 0.35
# Stummer Nachlauf nach dem letzten Wort einer Szene.
TAIL = 0.65
# Bildstreckung höchstens ±10 % (Auftrag 2.2).
MAX_STRETCH = 0.10
# Natürliche Bewegungsdauer der Personenanimationen (Sekunden auf der Animationsuhr).
# Animationen ohne Eintrag sind Daueranimationen (Arbeiten am Computer) und laufen in Originalgeschwindigkeit.
MOTION_SECONDS = {'to_leader': 16.2, 'back_to_desk': 16.2, 'deliver_ms': 16.2, 'distribute': 15.2}
MIN_SECONDS = {'intro': 6.0, 'digital': 8.5, 'mail': 8.5, 'phone': 8.5}

def chunks(text):
    result=[]
    part=''
    for word in text.split():
        if part and len(part+' '+word)>72:
            result.append(part);part=''
        part=(part+' '+word).strip()
    if part: result.append(part)
    return result

LEAD_SILENCE=0.45

def synthesize(sentence,model,raw,normalized,scale):
    run('piper','--model',str(model),'--length-scale',str(scale),'--output-file',str(raw),input=(spoken_text(sentence)+'\n').encode())
    run('ffmpeg','-v','error','-y','-i',str(raw),'-af','silenceremove=start_periods=1:start_duration=0.05:start_threshold=-48dB:start_silence=0.08,areverse,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-48dB:start_silence=0.12,areverse','-ar',str(RATE),'-ac','1',str(normalized))
    with wave.open(str(normalized),'rb') as clip:
        return clip.getnframes()/RATE

def calibrated_scale(scale,seconds,syllables):
    """length-scale, mit der der Satz die Zielrate TARGET_SPS erreicht (Dauer ~ length-scale)."""
    rate=syllables/max(seconds,1e-3)
    lo,hi=LENGTH_SCALE_RANGE
    return round(min(hi,max(lo,scale*rate/TARGET_SPS)),3)

def voice(text,model,folder):
    captions=[]; dest=folder/'spoken.wav';count=0;rates=[]
    phrases=sentences(text)
    with wave.open(str(dest),'wb') as audio:
        audio.setparams((1,2,RATE,0,'NONE','not compressed'))
        # Stiller Vorlauf: Player und AAC-Grenzen schneiden sonst die ersten Silben ab.
        lead=round(LEAD_SILENCE*RATE);audio.writeframes(b'\0\0'*lead);count+=lead
        for i,sentence in enumerate(phrases):
            raw=folder/f'raw-{i}.wav'; normalized=folder/f'normalized-{i}.wav'
            syl=spoken_syllables(sentence);scale=LENGTH_SCALE
            seconds=synthesize(sentence,model,raw,normalized,scale)
            # Höchstens zwei Korrekturen; sehr kurze Sätze sind zu ungenau messbar.
            for _ in range(2):
                if syl<MIN_SYLLABLES_FOR_RATE or abs(syl/seconds/TARGET_SPS-1)<=RATE_TOLERANCE:break
                new=calibrated_scale(scale,seconds,syl)
                if new==scale:break
                scale=new;seconds=synthesize(sentence,model,raw,normalized,scale)
            rates.append({'satz':sentence,'silben':syl,'sekunden':round(seconds,3),'lengthScale':scale,'silbenProSekunde':round(syl/max(seconds,1e-3),2)})
            with wave.open(str(normalized),'rb') as clip:
                start=count/RATE;n=clip.getnframes();audio.writeframes(clip.readframes(n));count+=n
            # Caption subdivision is display-only, after sentence synthesis.
            # Intra-sentence cue boundaries are estimates based on text length.
            parts=chunks(sentence);weights=[len(part) for part in parts];total=sum(weights);elapsed=0
            for part,weight in zip(parts,weights):
                a=start+(n/RATE)*elapsed/total;elapsed+=weight
                b=start+(n/RATE)*elapsed/total
                captions.append((a,b,part))
            if i+1<len(phrases):
                pause=round(SENTENCE_PAUSE*RATE)
                audio.writeframes(b'\0\0'*pause);count+=pause
        if not captions:raise ValueError('Kein Sprechertext')
    voice.rates=rates
    return dest,captions,count/RATE

def stamp(sec):
    ms=round(sec*1000);return f'{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}'

def ass_stamp(sec):
    c=round(sec*100);return f'{c//360000}:{c//6000%60:02}:{c//100%60:02}.{c%100:02}'

ROLE_NAMES = {"MS":"Meldestelle","LTSTB":"Leiter des Stabes","S1":"S1 – Personal","S2":"S2 – Lage","S3":"S3 – Einsatz","S4":"S4 – Versorgung","S5":"S5 – Öffentlichkeitsarbeit","S6":"S6 – Kommunikation","EL":"Einsatzleiter","NICHT_ANGEMELDET":"Anmeldung / Rollenwechsel"}

ARTICLES={'Meldestelle':'die Meldestelle','Leiter des Stabes':'der Leiter des Stabes','Einsatzleiter':'der Einsatzleiter'}

def with_article(name):
    return ARTICLES.get(name,name)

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
        if at>cursor: spans.append((cursor,at,role_name(role)))
        role=event["role"];cursor=at
    if meta.get("endRole") and role != meta["endRole"]:
        raise ValueError("Rollenzeitnachweis stimmt nicht mit Endrolle überein")
    if cursor<total: spans.append((cursor,total,role_name(role)))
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
        lines.append(f'Dialogue: 1,{ass_stamp(a)},{ass_stamp(b)},Role,,0,0,0,,Stabsfunktion: {role}')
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
            if actor != previous_actor and name.casefold() not in text.casefold():
                text=f'In dieser Sequenz arbeitet {with_article(name)}. '+text
        previous_actor=actor
        if not text or not 0<=start<end<=total:raise ValueError(f'Ungültige Szene {source}: {c}')
        scenes.append((source,start,end-start,text,c,'original'))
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
    return min(length,max(2.5,spoken+0.65,safe+0.9,last_event+0.9))

# Meldewege nach dem ersten Papierfilm (Meldestelle-Eingang-LtStb-ohne-computer): Wiederholungen kürzen.
SHORTENED_ROUTES=('Meldestelle-Eingang-LtStb-mit-computer','Stabsstelle-Ausgang-LtStb-ohne-computer',
    'Stabsstelle-Ausgang-LtStb-mit-computer','Meldestelle-Ausgang-LtStb-ohne-computer','Meldestelle-Ausgang-LtStb-mit-computer')

def shorten_repetition(stem,text):
    if stem not in SHORTENED_ROUTES:
        return text
    # The first paper film teaches the full list and status conventions.
    # Other examples retain the changed condition and actual UI evidence.
    text=text.replace(' Gelb steht für neue oder geänderte Meldungen, hellrot für priorisierte ungesehene Meldungen. Die Kurzinfo zeigt Bearbeiter und Änderungsdetails.','')
    text=text.replace(' Damit wird der aktuelle Änderungsstand für diesen Benutzer in diesem Browser als gesehen gespeichert. Nach der Rückkehr entfällt die Markierung; eine neue Änderung kann sie erneut auslösen.',' Dadurch wird die Meldung als gesehen markiert.')
    text=text.replace(' Über der Protokollnummer können Sie zusätzliche Statusinformationen abrufen.','')
    text=text.replace(' Sie müssen diese nicht selbst eingeben. Kontrollieren Sie danach die Meldungsübersicht: Der gespeicherte Text muss dort mit der neuen Nummer erscheinen.','')
    return text

def animation_plan(spoken,meta):
    """Länge und Streckfaktor einer Personenanimation.

    Rückgabe (Quellsekunden, Streckfaktor, Bildlänge). Streckfaktor 1 = Originaltempo;
    >1 langsamer, <1 schneller; immer innerhalb ±MAX_STRETCH. Ist der Sprechertext
    länger als die Bewegung, läuft die Animation in ihrer Ruhephase weiter (Personen
    arbeiten am Computer) statt eines eingefrorenen Bildes; ist er kürzer, endet das Bild
    mit der Bewegung (statische Prüfung: Text deckt die Bewegung ab, test_pacing)."""
    mode=meta.get('animationMode') or meta.get('animationKind')
    target=spoken+TAIL
    natural=MOTION_SECONDS.get(mode)
    if natural:
        speed=min(1+MAX_STRETCH,max(1-MAX_STRETCH,target/natural))
        visual=max(target,natural*speed)
    else:
        speed=1.0
        visual=max(target,MIN_SECONDS.get(mode,6.0))
    source=visual/speed
    if source>RENDER_SECONDS:
        raise ValueError(f'Sprechertext zu lang für die Animation ({spoken:.1f} s): {mode}')
    return round(source,3),round(speed,4),round(visual,3)

def animation_length(length,spoken,text,meta):
    """Bildlänge einer Animation (Kompatibilität; siehe animation_plan)."""
    return animation_plan(spoken,meta)[2]

def encode(source,start,length,text,kind,model,folder,meta=None):
    folder.mkdir(); audio,caps,spoken=voice(text,model,folder);rates=getattr(voice,'rates',[])
    if kind=='animation':
        length,speed,visual_length=animation_plan(spoken,meta or {})
    else:
        length=visual_limit(source,start,length,spoken,meta or {});speed=1.0;visual_length=length
    total=math.ceil(max(visual_length,spoken+TAIL)*FPS)/FPS
    frozen=max(0.0,total-visual_length)
    roles=role_spans(meta or {},start,total) if kind=='original' else [(0,total,meta['animationRoles'])] if meta and meta.get('animationRoles') else []
    subs=folder/'captions.ass';ass_file(subs,caps,roles)
    # The workprint is already 1920x1080 with a fixed 1728x972 UI area.
    # The animation is separately reduced to exactly the same area, leaving
    # the identical 108 px caption strip. The UI is never scaled or accelerated;
    # animations at most ±10 % (animation_plan).
    geo='scale=1728:972,pad=1920:1080:96:0:color=0x10243a,' if kind=='animation' else ''
    vf=f'trim=duration={length},setpts=(PTS-STARTPTS)*{speed},{geo}setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration={frozen+1},ass={subs}'
    out=folder/'part.mp4'
    run('ffmpeg','-v','error','-y','-ss',str(start),'-i',str(source),'-i',str(audio),'-map','0:v:0','-map','1:a:0','-sn','-vf',vf,'-af','apad','-t',str(total),'-c:v','libx264','-preset','veryfast','-crf','24','-pix_fmt','yuv420p','-threads','2','-filter_threads','1','-c:a','aac','-ar',str(RATE),'-ac','1',str(out))
    actual=duration(out)
    pacing={'spoken':round(spoken,3),'lead':LEAD_SILENCE,'visualSpeed':speed,'frozenSpeech':round(frozen,3),'sentences':rates}
    return out,actual,caps,roles,pacing

def route_scenes(stem,originals,make):
    """Meldewegfilm: Bedienszenen in Aufnahmereihenfolge; nach jeder mit after markierten
    Szene folgt genau die benannte Personenanimation. Keine Animation ohne Marker, keine doppelt."""
    routes=ROUTES[stem];used=[];out=[]
    for scene in originals:
        out.append(scene)
        names=(scene[4] or {}).get('after') or []
        for name in ([names] if isinstance(names,str) else names):
            if name not in routes:raise ValueError(f'Unbekannte Animation {name} in {stem}')
            if name in used:raise ValueError(f'Animation {name} doppelt in {stem}')
            used.append(name)
            mode,carrier,_title,speech,roles=routes[name]
            kind='paper' if mode in ('to_leader','back_to_desk','deliver_ms') else mode
            out.append((make(name),0,ANIMATION_DURATION,speech,{'animationKind':kind,'animationMode':mode,'animationRoles':roles},'animation'))
    missing=[n for n in routes if n not in used]
    if missing:raise ValueError(f'Animation ohne Bedienbezug in {stem}: {missing}')
    return out

def intro_scene(stem,make):
    roles,kind,title,speech=INTRO[stem]
    return (make(),0,ANIMATION_DURATION,speech,{'animationKind':kind,'animationMode':'intro','animationRoles':'Zuständig: '+intro_roles_label(roles)},'animation')

def ordered_scenes(stem,spec,originals,intro,closing=None):
    """Themenfilm: Anfangsanimation mit der laut SKKM zuständigen Stelle, danach die Bedienung (keine Schlussanimation)."""
    return [intro]+list(originals)

def candidate(source,dest,model):
    stem=source.stem; spec=SCENES[stem]
    video=next(s for s in probe(source) if s['codec_type']=='video')
    if (video['width'],video['height'])!=(1920,1080):raise ValueError(f'Keine Full-HD-Aufnahme: {source}')
    result=dest/(stem+'.mp4');vtt=['WEBVTT',''];audit=[];offset=0
    with tempfile.TemporaryDirectory() as temp:
        root=Path(temp);parts=[]
        intro=intro_scene(stem,lambda:render_intro(root,stem))
        if stem in ROUTES:
            scenes=[intro]+route_scenes(stem,scene_list(source),lambda name:render_route(root,stem,name))
        else:
            scenes=ordered_scenes(stem,spec,scene_list(source),intro)
        for i,(src,start,length,text,meta,kind) in enumerate(scenes):
            if kind=='original':text=shorten_repetition(stem,text)
            part,seconds,caps,roles,pacing=encode(src,start,length,text,kind,model,root/str(i),meta);parts.append(part)
            for a,b,txt in caps:vtt += [f'{stamp(offset+a)} --> {stamp(offset+b)}',txt,'']
            audit.append({'kind':kind,'start':offset,'end':offset+seconds,'speech':text,'sourceStart':start,'sourceDuration':length,'sourceMetadata':meta,'roleSpans':roles,**pacing})
            offset+=seconds
        concat=root/'parts.txt';concat.write_text(''.join(f"file '{p}'\n" for p in parts))
        run('ffmpeg','-v','error','-y','-f','concat','-safe','0','-i',str(concat),'-c','copy','-movflags','+faststart',str(result))
    result.with_suffix('.vtt').write_text('\n'.join(vtt)+'\n')
    result.with_suffix('.scenes.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2))
    run('ffmpeg','-v','error','-xerror','-i',str(result),'-map','0:v','-map','0:a','-f','null','-')
    streams={s['codec_type']:s for s in probe(result)}
    assert (streams['video']['width'],streams['video']['height'])==(1920,1080) and streams['audio']['codec_name']=='aac'
    return {'name':result.name,'duration':duration(result),'sha256':hashlib.sha256(result.read_bytes()).hexdigest(),'status':'Sichtprüfung ausstehend'}

def main():
    p=argparse.ArgumentParser();p.add_argument('source',type=Path);p.add_argument('dest',type=Path);p.add_argument('--model',type=Path,required=True);a=p.parse_args();a.dest.mkdir(parents=True,exist_ok=True)
    files=sorted(f for f in a.source.rglob('*.mp4') if f.stem in SCENES)
    if not files:raise SystemExit('Keine Originalaufnahmen vorhanden')
    reports=[]
    for source in files:
        report=candidate(source,a.dest,a.model);reports.append(report);print(json.dumps(report,ensure_ascii=False),flush=True)
    (a.dest/'candidate-report.json').write_text(json.dumps(reports,ensure_ascii=False,indent=2))
    (a.dest/'SHA256SUMS').write_text(''.join(f"{r['sha256']}  {r['name']}\n" for r in reports))
if __name__=='__main__':main()
