"""Spricht die Sprechertexte und legt sie geprüft in sprache/ ab. Nur nötig, wenn sich in sprechertexte.json etwas ändert.

Einrichtung (Python 3.12, keine Grafikkarte nötig, 8 GB Arbeitsspeicher; je Sekunde Ton rund 4 Sekunden Rechenzeit auf zwei Kernen):
  pip install qwen-tts==0.1.1 sherpa-onnx==2.0.4 praat-parselmouth soundfile
  export MALLOC_ARENA_MAX=2 ONEDNN_PRIMITIVE_CACHE_CAPACITY=64 LRU_CACHE_CAPACITY=64     # sonst wächst der Speicherbedarf laufend
  Spracherkennung: https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2

Ablauf:
  python sprache_erzeugen.py sprechen <arbeitsordner>                       # spricht alle noch fehlenden Absätze
  python sprache_erzeugen.py sprechen <arbeitsordner> --startwert 11 --absatz <Schlüssel> …   # weitere Fassung einzelner Absätze
  python sprache_erzeugen.py ablegen <arbeitsordner> --erkennung <Ordner>   # wählt, prüft, entfernt Atemgeräusche, schreibt sprache/

Warum so:
* Das Modell spricht eine ganze Szene am Stück, dann hängt die Satzmelodie zusammen. Danach wird an den Satzpausen geteilt.
* sprache/stimmvorlage.wav ist die vom Anwender gewählte, künstlich erzeugte Stimme (Hörprobe 3 vom 28.12.2026), auf 82 % verlangsamt.
  Mit der schnelleren Vorlage verschluckt das Modell Wörter und Satzenden.
* Atemgeräusche werden auf Vorgabe des Anwenders stumm geschaltet: in Pausen an Satzzeichen, am Anfang und am Ende.
Welche Fassung besser betont ist, kann die Prüfung nicht beurteilen, das hört der Anwender.
"""
import argparse
import difflib
import hashlib
import json
import re
import subprocess
import tempfile
from pathlib import Path

import numpy as np

from final_candidate import sprechzeit
from speech import sentences, spoken_syllables, spoken_text
from stimme import ORDNER, RATE

TEXTE = Path(__file__).with_name("sprechertexte.json")
VORLAGE = ORDNER / "stimmvorlage.wav"
VORLAGE_TEXT = ("Nach dem Klick auf Login öffnet sich die Aufgabenübersicht Ihrer Stabsstelle, hier jene von S vier, Versorgung. Prüfen Sie "
                "links oben, ob die richtige Rolle angezeigt wird. S eins führt die Kräfteübersicht: Wer steht im Einsatz, wer ist noch frei, "
                "und wo ist eine Ablöse nötig? Auch Bereitstellungsraum und Reserve besetzt S eins.")
MODELL = "Qwen/Qwen3-TTS-12Hz-1.7B-Base"
SPRECHPEGEL = 0.115     # Effektivwert der Sprache, gleich für alle Filme
MIN_VERSTANDEN = 0.97   # darunter braucht der Absatz eine weitere Fassung
LUECKE, LAUT = 8, -30   # Verschluss im Wort („Sp“, „xt“) dauert höchstens 80 ms, der Laut dahinter ist lauter als ein Atemzug
ABSTAND = 0.3           # Stille zwischen zwei Sätzen in der Tondatei
ZAHLEN = {w: str(z) for z, w in enumerate("null eins zwei drei vier fünf sechs sieben acht neun zehn elf zwölf dreizehn vierzehn fünfzehn".split())}
ZAHLEN |= {"megabyte": "mb", "ii": "2", "iii": "3", "iv": "4", "vi": "6"}   # Schreibweisen der Spracherkennung, z. B. „S II“


def filme():
    return json.loads(TEXTE.read_text(encoding="utf-8"))["filme"]


def absaetze(film):
    """Gesprochene Absätze eines Films: Einleitung, jede Szene, jede Animation."""
    return ([" ".join(p["text"] for p in film["intro"])] + list(film["szenen"].values())
            + [" ".join(p["text"] for p in a["phasen"]) for a in film.get("animationen", {}).values()])


def schluessel(absatz):
    return hashlib.sha1(absatz.encode()).hexdigest()[:12]


# --- Sprechen -----------------------------------------------------------------------------------------------------------------------

def sparsam(modell, vorlage_codes, vorlauf=40):
    """Hält den Speicherbedarf bei rund 6 GB und spart die halbe Rechenzeit, der Ton bleibt derselbe.

    Das Paket rechnet sonst zu jedem Absatz auch die ganze Stimmvorlage in Ton um und schneidet sie wieder weg. Der Dekoder schaut nur kurz
    zurück, 40 Codes genügen. Die Encoder sind nach dem Einlesen der Vorlage überflüssig."""
    import torch
    ton = modell.model.speech_tokenizer
    for teil, name in ((ton.model, "encoder"), (modell.model, "speaker_encoder")):
        setattr(teil, name, None)
    for teil in (modell.model, ton.model):      # aus der eingeblendeten Modelldatei in den Arbeitsspeicher, sonst wird ständig nachgeladen
        for w in [*teil.parameters(), *teil.buffers()]:
            w.data = w.data.clone()
    dekodieren, weg = ton.decode, vorlage_codes - vorlauf

    def kurz(liste):
        fertig = []
        for e in liste:
            codes = e["audio_codes"]
            x, rate = dekodieren([{"audio_codes": codes[weg:]}])
            fertig.append(np.concatenate([np.zeros(round(weg * len(x[0]) / (codes.shape[0] - weg)), x[0].dtype), x[0]]))
        return fertig, rate
    ton.decode = kurz


def sprechen(arbeit, modellname, startwert, nur, stapel):
    import soundfile as sf
    import torch
    from qwen_tts import Qwen3TTSModel
    offen = [a for f in filme().values() for a in absaetze(f)]
    offen = [a for a in dict.fromkeys(offen) if (not nur or schluessel(a) in nur) and not (arbeit / f"{schluessel(a)}_{startwert}.wav").exists()]
    if not offen:
        return print("Alles gesprochen")
    offen.sort(key=len)     # ähnlich lange Absätze gemeinsam
    modell = Qwen3TTSModel.from_pretrained(modellname, device_map="cpu", dtype=torch.bfloat16, attn_implementation="sdpa")
    vorlage = modell.create_voice_clone_prompt(ref_audio=str(VORLAGE), ref_text=VORLAGE_TEXT)
    sparsam(modell, vorlage[0].ref_code.shape[0])
    for i in range(0, len(offen), stapel):
        teil = offen[i:i + stapel]
        torch.manual_seed(startwert)
        ton, rate = modell.generate_voice_clone(text=[spoken_text(a) for a in teil], language=["German"] * len(teil),
                                                voice_clone_prompt=vorlage * len(teil), max_new_tokens=700)
        for a, x in zip(teil, ton):
            sf.write(arbeit / f"{schluessel(a)}_{startwert}.wav", x, rate)
        print(f"{i + len(teil)}/{len(offen)} gesprochen", flush=True)


# --- Prüfen, Atem entfernen, teilen ---------------------------------------------------------------------------------------------------

def glatt(text):
    """Vergleichsform: nur Buchstaben und Ziffern, Zahlwörter als Ziffern, buchstabierte Abkürzungen zusammengezogen."""
    worte = [ZAHLEN.get(w, w) for w in re.sub(r"[^a-zäöüß0-9 ]", " ", text.lower()).split()]
    return "".join(worte).replace("ß", "ss")


class Erkennung:
    def __init__(self, ordner):
        import sherpa_onnx
        o = Path(ordner)
        self.r = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(o / "encoder.int8.onnx"), decoder=str(o / "decoder.int8.onnx"), joiner=str(o / "joiner.int8.onnx"),
            tokens=str(o / "tokens.txt"), model_type="nemo_transducer", num_threads=2)

    def worte(self, x, rate):
        """Erkannter Text und Wörter mit Beginn in Sekunden."""
        s = self.r.create_stream()
        s.accept_waveform(rate, np.concatenate([np.zeros(rate // 4), x, np.zeros(rate // 3)]).astype(np.float32))
        self.r.decode_stream(s)
        worte = []
        for z, t in zip(s.result.tokens, s.result.timestamps):
            if z.startswith(" ") or not worte:
                worte.append([z.strip(), t - .25])
            else:
                worte[-1][0] += z
        return s.result.text, worte


def verstanden(absatz, text):
    return difflib.SequenceMatcher(None, glatt(spoken_text(absatz)), glatt(text), autojunk=False).ratio()


def stimmspur(x, rate):
    """Pegel (dB) und Stimmhaftigkeit je 10 ms."""
    import parselmouth
    n = rate // 100
    k = len(x) // n
    db = 20 * np.log10(np.sqrt((x[:k * n].reshape(k, n) ** 2).mean(1)) + 1e-7)
    p = parselmouth.Sound(x, rate).to_pitch_ac(time_step=.01, pitch_floor=65, pitch_ceiling=350, voicing_threshold=.5)
    v = np.array([(p.get_value_at_time((i + .5) * .01) or 0) > 0 for i in range(k)]) & (db > -45)
    for i in range(1, k - 1):   # einzelne Ausreißer im Atemgeräusch
        if v[i] and not v[max(0, i - 2):i].any() and not v[i + 1:i + 3].any():
            v[i] = False
    return db, v


def anlaut(wort):
    """So lange (s) kann ein Wort vor dem ersten stimmhaften Laut dauern."""
    w = wort.lower()
    return .34 if re.match(r"sch|st|sp", w) else .20 if re.match(r"z|f|v|ch|pf|tr|pr|kr|fr", w) else .16 if w[0] == "s" else .11 if w[0] in "hptkbdg" else .05


def auslaut(wort):
    return .36 if re.search(r"[szxftdkgpbßh]$", re.sub(r"[^a-zäöüß]", "", wort.lower())) else .12


def zuordnen(teile, worte):
    """Beginn (s) der Teile 1… im Ton: nächstliegende erkannte Wortgrenze nach der Buchstabenzahl."""
    laenge = np.cumsum([len(glatt(t)) or 1 for t in teile])
    pos = np.cumsum([0] + [len(glatt(w)) for w, _ in worte])
    return [worte[min(int(np.abs(pos - l * pos[-1] / laenge[-1]).argmin()), len(worte) - 1)][1] for l in laenge[:-1]]


def ohne_atem(x, rate, worte, text):
    """Schaltet in Sprechpausen alles zwischen Wortende und nächstem Wortanlaut stumm."""
    db, v = stimmspur(x, rate)
    x, n, w = x.copy(), rate // 100, text.split()

    def stumm(a, b):
        if b - a >= 4:
            i, j = a * n, min(b * n, len(x))
            f = min(int(.012 * rate), (j - i) // 2)
            huelle = np.zeros(j - i)
            huelle[:f], huelle[-f:] = np.linspace(1, 0, f), np.linspace(0, 1, f)
            x[i:j] *= huelle

    def ende(p, q, wort):
        k, e = p + 3, min(q, p + int(auslaut(wort) * 100))
        while k < e and (db[k] > -42 or db[k:min(e, k + LUECKE)].max() > LAUT):
            k += 1
        return k

    def beginn(p, q, wort):
        k, e = q - 3, max(p, q - int(anlaut(wort) * 100))
        while k > e and (db[k - 1] > -46 or db[max(e, k - LUECKE):k].max() > LAUT):
            k -= 1
        return k

    erster = next(i for i in range(len(v)) if v[i:i + 3].all())
    letzter = max(i for i in range(3, len(v) + 1) if v[i - 3:i].all())
    stumm(0, beginn(0, erster, w[0]))
    stumm(ende(letzter, len(v), w[-1]), len(v))
    for i, t in enumerate(zuordnen(w, worte)):
        if w[i][-1] not in ",.:;?!":
            continue
        bester, k, bis = (0, 0), max(0, int((t - .6) * 100)), min(len(v), int((t + .15) * 100))
        while k < bis:
            if v[k]:
                k += 1
                continue
            p = q = k
            while p > 0 and not v[p - 1]:
                p -= 1
            while q < len(v) and not v[q]:
                q += 1
            bester, k = max(bester, (p, q), key=lambda r: r[1] - r[0]), q + 1
        if bester[1] - bester[0] >= 12:
            stumm(ende(*bester, w[i]), beginn(*bester, w[i + 1]))
    return x


def teilen(x, rate, worte, saetze):
    """Teilt den Absatz in der Mitte der stillsten Stelle zwischen zwei Sätzen."""
    b = int(.06 * rate)
    pegel = np.sqrt(np.convolve(x ** 2, np.ones(b) / b, "same"))
    schnitte = [0]
    for t in zuordnen([spoken_text(s) for s in saetze], worte):
        a = int(max(0, t - .75) * rate)
        fenster = pegel[a:int((t + .08) * rate)]
        schnitte.append(a + int(np.median(np.flatnonzero(fenster <= max(fenster.min() * 2, 1e-5)))))
    return [x[a:b] for a, b in zip(schnitte, schnitte[1:] + [len(x)])]


def beschneiden(x, rate):
    laut = np.flatnonzero(np.abs(x) > .006)
    return x[max(0, laut[0] - int(.05 * rate)):laut[-1] + int(.12 * rate)]


def fassung(arbeit, absatz, erkennung):
    """Beste gesprochene Fassung: vollständig verstanden, Satzenden gesprochen, nicht gehetzt."""
    import soundfile as sf
    beste = None
    for datei in sorted(arbeit.glob(schluessel(absatz) + "_*.wav"), key=lambda p: int(p.stem.split("_")[1])):
        x, rate = sf.read(datei)
        assert rate == RATE, datei
        text, worte = erkennung.worte(x, rate)
        sauber = ohne_atem(x, rate, worte, spoken_text(absatz))
        q = min(verstanden(absatz, text), verstanden(absatz, erkennung.worte(sauber, rate)[0]))   # vor und nach dem Entfernen des Atems
        enden = min(0, sum(w[-1:] in ".!?" for w, _ in worte) - len(sentences(absatz)))
        tempo = spoken_syllables(absatz) / sprechzeit((x * 32767).astype(np.int16), rate)
        note = q + .03 * enden - .04 * max(0, tempo - 5)
        if beste is None or note > beste["note"]:
            beste = {"note": note, "x": sauber, "worte": worte, "text": text, "verstanden": q, "enden": enden, "tempo": tempo,
                     "startwert": int(datei.stem.split("_")[1])}
    return beste


def ablegen(arbeit, erkennungsordner, nur_filme):
    erkennung, index, schwach = Erkennung(erkennungsordner), {}, []
    ziel = ORDNER / "index.json"
    if nur_filme and ziel.exists():
        index = {s: e for s, e in json.loads(ziel.read_text(encoding="utf-8"))["saetze"].items() if e["film"] not in nur_filme}
    for name, film in filme().items():
        if nur_filme and name not in nur_filme:
            continue
        stuecke = []
        for absatz in absaetze(film):
            f = fassung(arbeit, absatz, erkennung)
            if f is None:
                raise SystemExit(f"{name}: nicht gesprochen: {absatz[:70]}")
            hinweis = "" if f["verstanden"] >= MIN_VERSTANDEN and not f["enden"] else "  << prüfen"
            if hinweis:
                schwach.append(schluessel(absatz))
            print(f"{name} {schluessel(absatz)} Startwert {f['startwert']} verstanden {f['verstanden']:.3f} "
                  f"Satzenden {f['enden']} Tempo {f['tempo']:.1f}{hinweis}" + (f"\n   soll {spoken_text(absatz)}\n   ist  {f['text']}" if hinweis else ""), flush=True)
            saetze = sentences(absatz)
            stuecke += zip(saetze, map(lambda t: beschneiden(t, RATE), teilen(f["x"], RATE, f["worte"], saetze)))
        alles = np.concatenate([t for _, t in stuecke])
        verstaerkung = SPRECHPEGEL / np.sqrt((alles[np.abs(alles) > .01] ** 2).mean())
        still, pos, teile = np.zeros(round(ABSTAND * RATE)), ABSTAND, [np.zeros(round(ABSTAND * RATE))]
        for satz, t in stuecke:
            index[satz] = {"film": name, "von": round(pos, 4), "bis": round(pos + len(t) / RATE, 4)}
            teile += [np.clip(t * verstaerkung, -.99, .99), still]
            pos += len(t) / RATE + ABSTAND
        with tempfile.NamedTemporaryFile(suffix=".s16") as roh:
            roh.write((np.concatenate(teile) * 32767).astype("<i2").tobytes())
            roh.flush()
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE), "-ac", "1", "-i", roh.name, "-c:a", "libopus",
                            "-b:a", "64k", "-application", "audio", "-map_metadata", "-1", "-fflags", "+bitexact", str(ORDNER / (name + ".opus"))], check=True)
    ziel.write_text(json.dumps({"beschreibung": "Sätze der Sprechertexte in den Tondateien (Sekunden). Erzeugt von sprache_erzeugen.py.",
                                "modell": MODELL, "saetze": index}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(index)} Sätze abgelegt. Absätze zum Nachsprechen: {' '.join(schwach) or 'keine'}")


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("schritt", choices=("sprechen", "ablegen"))
    p.add_argument("arbeit", type=Path)
    p.add_argument("--modell", default=MODELL, help="Modellname oder lokaler Ordner")
    p.add_argument("--stapel", type=int, default=3, help="Absätze gleichzeitig; mehr braucht mehr Arbeitsspeicher")
    p.add_argument("--startwert", type=int, default=7)
    p.add_argument("--absatz", nargs="*", default=[], help="nur diese Absätze (Schlüssel aus der Ausgabe von ablegen)")
    p.add_argument("--erkennung", type=Path)
    p.add_argument("--film", nargs="*", default=[], help="nur diese Filme ablegen")
    a = p.parse_args()
    a.arbeit.mkdir(parents=True, exist_ok=True)
    if a.schritt == "sprechen":
        sprechen(a.arbeit, a.modell, a.startwert, set(a.absatz), a.stapel)
    else:
        if not a.erkennung:
            p.error("--erkennung fehlt")
        ablegen(a.arbeit, a.erkennung, set(a.film))


if __name__ == "__main__":
    main()
