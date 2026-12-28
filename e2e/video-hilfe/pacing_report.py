#!/usr/bin/env python3
"""Tempo-Prüfung fertiger Hilfevideos (Auftrag 2.2, gleichmäßiges Tempo).

Misst je Video:
  * Sprechrate je Satz (Wörter/s und Silben/s) aus den VTT-Untertiteln. Die
    Zeitstempel stammen aus der tatsächlichen Länge jedes synthetisierten Satzes
    (final_candidate.voice), sind also echte Messwerte, keine Schätzung.
  * Abweichung jedes Satzes vom Videomittel (Silben/s, weil deutsche
    Komposita die Wortrate verfälschen; Wörter/s wird zusätzlich ausgewiesen).
  * Stille ≥ 2,5 s (ffmpeg silencedetect auf der Tonspur).
  * Standbild ≥ 2,5 s im UI-Bereich (freezedetect) und davon die Zeit, in der
    gleichzeitig nichts gesagt wird.
  * Streckfaktor des Bildes je Szene, wenn das Szenenprotokoll (*.scenes.json)
    neben dem Video liegt (Feld visualSpeed, von final_candidate geschrieben).

Grenzwerte (Abnahmekriterien):
  * Streckfaktor 0,90 … 1,10
  * Sprechrate je Satz höchstens ±10 % vom Videomittel (Sätze ab 8 Silben)
  * keine Stille ≥ 2,5 s
  * Ton und Untertitel höchstens 0,12 s auseinander
  * keine Pause über 1,0 s innerhalb eines Satzes, auch nicht vor dem ersten Wort
  * kein Rauschstoß am Satzende außer nach Verschluss- und Zischlaut wie in „Platz“ (lautes, breitbandiges Geräusch, vom letzten Wort durch Stille getrennt)

Aufruf:
  python3 pacing_report.py <ordner-oder-mp4> … [--markdown bericht.md] [--json bericht.json] [--strict]
Mit --strict endet das Skript mit Exitcode 1, sobald ein Grenzwert verletzt ist.
"""
import argparse
import json
import re
import statistics
import subprocess
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from speech import spoken_syllables, spoken_text  # noqa: E402  gleiche Silbenzählung wie die Produktion

MAX_STRETCH = 0.10
MAX_RATE_DEVIATION = 0.10
MAX_SILENCE = 2.5
MAX_TONVERSATZ = 0.12
MAX_PAUSE_IM_SATZ = 1.0
MIN_SYLLABLES_FOR_RATE = 8
STAMP = re.compile(r"(\d\d):(\d\d):(\d\d)\.(\d{3}) --> (\d\d):(\d\d):(\d\d)\.(\d{3})")


def _sec(h, m, s, ms):
    return int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000


def parse_vtt(text):
    cues, lines = [], text.splitlines()
    for i, line in enumerate(lines):
        m = STAMP.search(line)
        if not m:
            continue
        body = []
        for nxt in lines[i + 1:]:
            if not nxt.strip():
                break
            body.append(nxt.strip())
        cues.append((_sec(*m.groups()[:4]), _sec(*m.groups()[4:]), " ".join(body)))
    return cues


def sentences_from_cues(cues):
    """Untertitelzeilen zu Sätzen zusammenfassen (Satzende . ! ?)."""
    out, cur = [], None
    for a, b, txt in cues:
        if cur is None:
            cur = [a, b, txt]
        else:
            cur[1], cur[2] = b, cur[2] + " " + txt
        if re.search(r"[.!?]\s*$", txt):
            out.append(tuple(cur))
            cur = None
    if cur:
        out.append(tuple(cur))
    return out


def _detect(cmd, start_key, end_key):
    err = subprocess.run(cmd, capture_output=True, text=True).stderr
    spans, start = [], None
    for line in err.splitlines():
        if start_key in line:
            start = float(re.search(start_key + r"\s*(-?[\d.]+)", line).group(1))
        elif end_key in line and start is not None:
            end = float(re.search(end_key + r"\s*(-?[\d.]+)", line).group(1))
            spans.append((round(start, 2), round(end, 2)))
            start = None
    return spans, start


def silences(mp4, duration):
    spans, open_start = _detect(["ffmpeg", "-hide_banner", "-nostats", "-i", str(mp4), "-vn",
                                 "-af", f"silencedetect=noise=-45dB:d={MAX_SILENCE}", "-f", "null", "-"],
                                "silence_start:", "silence_end:")
    if open_start is not None and duration - open_start >= MAX_SILENCE:
        spans.append((round(open_start, 2), round(duration, 2)))
    return spans


def freezes(mp4, duration):
    # Nur der UI-Bereich (1728×972 oben links ab x=96); das untere Band mit
    # Untertitel und Rollenanzeige ändert sich auch bei stehendem Bild.
    spans, open_start = _detect(["ffmpeg", "-hide_banner", "-nostats", "-i", str(mp4), "-an",
                                 "-vf", f"crop=1728:972:96:0,fps=5,scale=320:180,freezedetect=n=-55dB:d={MAX_SILENCE}",
                                 "-f", "null", "-"], "freeze_start:", "freeze_end:")
    if open_start is not None and duration - open_start >= MAX_SILENCE:
        spans.append((round(open_start, 2), round(duration, 2)))
    return spans


def tonspur(mp4, rate=22050):
    roh = subprocess.run(["ffmpeg", "-v", "error", "-i", str(mp4), "-vn", "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(roh, np.float32)


def zischt_am_ende(satz):
    """Endet der Satz auf Verschluss- und Zischlaut („Platz“, „sechs“, „nichts“), klingt das wie ein Rauschstoß, gehört aber zum Wort."""
    return bool(re.search(r"(z|x|[ckpt]s|chs|[cs]?ch?t|st)\W*$", spoken_text(satz).lower()))


def rauschstoesse(audio, enden, rate=22050):
    """Satzenden, an denen nach dem letzten Wort noch ein lautes Rauschen kommt.

    Ein Stoß ist 0,05–0,2 s lang, höchstens 12 dB leiser als die Sprache, bis zum Ende breitbandig (viele Nulldurchgänge) und
    durch mindestens 30 ms Stille vom letzten Wort getrennt. Ein auslautendes t, s oder ch ist leiser oder hängt am Wort,
    eine letzte Silbe wie in „Kommunikation“ endet stimmhaft."""
    n = rate // 100
    k = len(audio) // n
    if not k:
        return []
    rahmen = audio[:k * n].reshape(k, n)
    pegel = 20 * np.log10(np.sqrt((rahmen ** 2).mean(1)) + 1e-9)
    nulldurchgang = (np.diff(np.signbit(rahmen), axis=1) != 0).mean(1)
    sprache = np.percentile(pegel[pegel > -60], 90) if (pegel > -60).any() else 0
    laut = pegel > sprache - 25
    funde = []
    for ende in enden:
        i = min(k, int(ende * rate / n) + 12)
        grenze = max(0, i - 60)
        while i > grenze and not laut[i - 1]:
            i -= 1
        j = i
        while j > grenze and laut[j - 1]:
            j -= 1
        if (5 <= i - j <= 20 and j >= 3 and not laut[j - 3:j].any() and pegel[j:i].mean() > sprache - 12
                and nulldurchgang[j:i].mean() > 0.15 and nulldurchgang[(i + j) // 2:i].mean() > 0.1):
            funde.append(round(j * n / rate, 2))
    return funde


def tonversatz(audio, saetze, rate=22050):
    """Größter Abstand (s) zwischen Untertitelbeginn und Toneinsatz, Median über je drei Sätze am Anfang und am Ende."""
    still = np.abs(audio) < 1e-4
    kanten = np.flatnonzero(np.diff(np.concatenate([[0], still.astype(np.int8), [0]])))
    einsatz = np.array([b / rate for a, b in zip(kanten[::2], kanten[1::2]) if b - a > 0.3 * rate])
    if not len(einsatz) or not saetze:
        return 0.0
    ab = [float(einsatz[np.abs(einsatz - s).argmin()] - s) for s in saetze]
    return round(max((float(np.median(x)) for x in (ab[:3], ab[-3:])), key=abs), 3)


def pausen_im_satz(audio, saetze, rate=22050):
    """Sätze (Beginn, Ende), in denen der Sprecher länger als MAX_PAUSE_IM_SATZ schweigt: Liste aus (Beginn, Pause)."""
    n = rate // 100
    k = len(audio) // n
    leise = 20 * np.log10(np.sqrt((audio[:k * n].reshape(k, n) ** 2).mean(1)) + 1e-9) < -42
    funde = []
    for a, b in saetze:
        laengste = lauf = 0
        for x in leise[int(a * 100):int(b * 100)]:
            lauf = lauf + 1 if x else 0
            laengste = max(laengste, lauf)
        if laengste / 100 > MAX_PAUSE_IM_SATZ:
            funde.append((a, laengste / 100))
    return funde


def overlap(a, b):
    total = 0.0
    for s1, e1 in a:
        for s2, e2 in b:
            total += max(0.0, min(e1, e2) - max(s1, s2))
    return round(total, 2)


def duration_of(mp4):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", str(mp4)]))


def analyse(mp4):
    mp4 = Path(mp4)
    dur = duration_of(mp4)
    cues = parse_vtt(mp4.with_suffix(".vtt").read_text(encoding="utf-8"))
    sents = sentences_from_cues(cues)
    rows = []
    for a, b, txt in sents:
        words, syl, length = len(txt.split()), spoken_syllables(txt), max(b - a, 1e-3)
        rows.append({"start": round(a, 2), "end": round(b, 2), "text": txt, "words": words,
                     "wps": round(words / length, 2), "sps": round(syl / length, 2), "syllables": syl})
    # Mit Szenenprotokoll zählt die in der Produktion gemessene Rate (ohne Sprechpausen im Satz).
    scenes_file = mp4.with_suffix(".scenes.json")
    if scenes_file.exists():
        gemessen = [x for s in json.loads(scenes_file.read_text(encoding="utf-8")) for x in s.get("sentences", [])]
        if len(gemessen) == len(rows):
            for row, x in zip(rows, gemessen):
                row["sps"], row["syllables"] = x["silbenProSekunde"], x["silben"]
    measured = [r for r in rows if r["syllables"] >= MIN_SYLLABLES_FOR_RATE]
    mean_sps = statistics.fmean(r["sps"] for r in measured) if measured else 0
    mean_wps = statistics.fmean(r["wps"] for r in measured) if measured else 0
    for r in rows:
        r["deviation"] = round(r["sps"] / mean_sps - 1, 3) if mean_sps else 0
    sil, frz = silences(mp4, dur), freezes(mp4, dur)
    scenes = []
    if scenes_file.exists():
        for i, s in enumerate(json.loads(scenes_file.read_text(encoding="utf-8"))):
            length = s["end"] - s["start"]
            spoken = s.get("spoken")
            scene_sil = [x for x in sil if s["start"] - 0.05 <= x[0] < s["end"]]
            scenes.append({"nr": i + 1, "kind": s["kind"], "start": round(s["start"], 2), "length": round(length, 2),
                           "spoken": spoken, "ratio": round(spoken / length, 2) if spoken else None,
                           "lead": s.get("lead"), "tail": round(length - spoken - (s.get("lead") or 0), 2) if spoken else None,
                           "visualSpeed": s.get("visualSpeed", 1.0 if s["kind"] == "original" else None),
                           "frozenSpeech": s.get("frozenSpeech"), "silences": scene_sil})
    violations = []
    for r in measured:
        if abs(r["deviation"]) > MAX_RATE_DEVIATION:
            violations.append(f"Sprechrate {r['deviation']:+.0%} bei {r['start']:.1f} s: „{r['text'][:60]}“")
    for a, b in sil:
        violations.append(f"Stille {b - a:.1f} s bei {a:.1f}–{b:.1f} s")
    ton = tonspur(mp4)
    versatz = tonversatz(ton, [r["start"] for r in rows])
    if abs(versatz) > MAX_TONVERSATZ:
        violations.append(f"Ton und Untertitel laufen auseinander: {versatz:+.2f} s")
    stoesse = rauschstoesse(ton, [r["end"] for r in rows if not zischt_am_ende(r["text"])])
    for t in stoesse:
        violations.append(f"Rauschstoß am Satzende bei {t:.1f} s")
    for a, pause in pausen_im_satz(ton, [(r["start"], r["end"]) for r in rows]):
        violations.append(f"Pause von {pause:.1f} s im Satz bei {a:.1f} s")
    for s in scenes:
        v = s["visualSpeed"]
        if v is None:
            violations.append(f"Szene {s['nr']}: Streckfaktor fehlt im Szenenprotokoll")
        elif abs(v - 1) > MAX_STRETCH + 1e-9:
            violations.append(f"Szene {s['nr']} ({s['kind']}): Bild gestreckt/gestaucht um Faktor {v:.2f}")
    return {"video": mp4.stem, "duration": round(dur, 2), "sentences": rows, "meanSps": round(mean_sps, 2),
            "meanWps": round(mean_wps, 2),
            "maxDeviation": round(max((abs(r["deviation"]) for r in measured), default=0), 3),
            "silences": sil, "noiseBursts": stoesse, "audioOffset": versatz, "freezes": frz, "frozenSilent": overlap(sil, frz), "scenes": scenes,
            "violations": violations}


def markdown(results):
    out = ["# Tempo-Prüfung", "",
           f"Grenzwerte: Streckfaktor ±{MAX_STRETCH:.0%}, Sprechrate je Satz ±{MAX_RATE_DEVIATION:.0%} vom Videomittel "
           f"(Silben/s, Sätze ab {MIN_SYLLABLES_FOR_RATE} Silben), keine Stille ≥ {MAX_SILENCE} s, kein Rauschstoß am Satzende.", "",
           "| Video | Dauer | Wörter/s | Silben/s | max. Abw. | Stille ≥ 2,5 s | Standbild ≥ 2,5 s | still & stumm | Streckfaktor min–max | Befund |",
           "|---|---:|---:|---:|---:|---:|---:|---:|---|---|"]
    for r in results:
        speeds = [s["visualSpeed"] for s in r["scenes"] if s["visualSpeed"] is not None]
        stretch = f"{min(speeds):.2f}–{max(speeds):.2f}" if speeds else "kein Szenenprotokoll"
        out.append(f"| {r['video']} | {r['duration']:.1f} s | {r['meanWps']:.2f} | {r['meanSps']:.2f} | {r['maxDeviation']:.0%} | "
                   f"{len(r['silences'])} | {len(r['freezes'])} | {r['frozenSilent']:.1f} s | {stretch} | "
                   f"{'OK' if not r['violations'] else str(len(r['violations'])) + ' Abweichung(en)'} |")
    for r in results:
        out += ["", f"## {r['video']}", ""]
        if r["scenes"]:
            out += ["| Szene | Art | Beginn | Länge | Sprechdauer | Sprechen/Szene | Stille danach | Streckfaktor |",
                    "|---:|---|---:|---:|---:|---:|---:|---:|"]
            for s in r["scenes"]:
                out.append(f"| {s['nr']} | {s['kind']} | {s['start']:.1f} | {s['length']:.1f} | "
                           f"{s['spoken'] if s['spoken'] is not None else '–'} | {s['ratio'] if s['ratio'] is not None else '–'} | "
                           f"{s['tail'] if s['tail'] is not None else '–'} | {s['visualSpeed'] if s['visualSpeed'] is not None else '–'} |")
            out.append("")
        out += ["| Beginn | Wörter/s | Silben/s | Abw. | Satz |", "|---:|---:|---:|---:|---|"]
        for s in r["sentences"]:
            out.append(f"| {s['start']:.1f} | {s['wps']:.2f} | {s['sps']:.2f} | {s['deviation']:+.0%} | {s['text'][:90]} |")
        out += ["", "Befunde: " + ("keine" if not r["violations"] else "")] + [f"- {v}" for v in r["violations"]]
    return "\n".join(out) + "\n"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("paths", nargs="+", type=Path)
    p.add_argument("--markdown", type=Path)
    p.add_argument("--json", type=Path)
    p.add_argument("--strict", action="store_true")
    a = p.parse_args()
    files = []
    for path in a.paths:
        files += sorted(path.rglob("*.mp4")) if path.is_dir() else [path]
    files = [f for f in files if f.with_suffix(".vtt").exists() and not f.stem.endswith("-intro")]
    if not files:
        raise SystemExit("Keine Videos mit Untertiteln gefunden")
    results = [analyse(f) for f in files]
    if a.markdown:
        a.markdown.write_text(markdown(results), encoding="utf-8")
    if a.json:
        a.json.write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf-8")
    bad = [r for r in results if r["violations"]]
    for r in results:
        print(f"{r['video']}: {'OK' if not r['violations'] else '; '.join(r['violations'][:4])}")
    if a.strict and bad:
        sys.exit(1)


if __name__ == "__main__":
    main()
