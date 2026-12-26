#!/usr/bin/env python3
"""Geprüfte Prüfkandidaten als Hilfevideos übernehmen (reproduzierbar).

Kopiert MP4/VTT der Produktionsläufe nach docs/video-hilfe/videos, führt die
automatischen Prüfungen erneut aus, schreibt SHA256SUMS, Übersicht (README),
einen Prüfbericht je Video und erzeugt die drei ZIP-Pakete.

Die fachliche und audiovisuelle Bewertung stammt aus --review (JSON je Datei);
ein Video ohne Bewertung „freigegeben“ wird nicht übernommen.

Beispiel:
  python3 e2e/video-hilfe/publish_release.py --candidates review/x \
    --review review.json --themes-run 123 --meldewege-run 456 --commit abc1234 --zip-out dist
"""
import argparse
import hashlib
import json
import re
import shutil
import subprocess
import zipfile
from pathlib import Path

from make_posters import make_poster

ROOT = Path(__file__).resolve().parents[2]
DOCS = ROOT / "docs" / "video-hilfe"
VIDEOS = DOCS / "videos"
REPORTS = DOCS / "pruefberichte"


def run(*cmd):
    return subprocess.run(cmd, capture_output=True, text=True)


def probe(path):
    out = run("ffprobe", "-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height",
              "-of", "json", str(path))
    return json.loads(out.stdout)


def checks(mp4):
    info = probe(mp4)
    streams = {s["codec_type"]: s for s in info["streams"]}
    video, audio = streams.get("video", {}), streams.get("audio", {})
    decode = run("ffmpeg", "-v", "error", "-i", str(mp4), "-f", "null", "-")
    black = run("ffmpeg", "-v", "info", "-i", str(mp4), "-vf", "blackdetect=d=0.5:pix_th=0.10", "-an", "-f", "null", "-")
    loud = run("ffmpeg", "-v", "info", "-i", str(mp4), "-vn", "-af", "ebur128", "-f", "null", "-")
    lufs = re.findall(r"I:\s+(-?[\d.]+) LUFS", loud.stderr)
    vtt = mp4.with_suffix(".vtt").read_text(encoding="utf-8")
    stamps = re.findall(r"(\d\d):(\d\d):(\d\d)\.(\d{3}) --> (\d\d):(\d\d):(\d\d)\.(\d{3})", vtt)
    sec = lambda h, m, s, ms: int(h) * 3600 + int(m) * 60 + int(s) + int(ms) / 1000
    cues = [(sec(*c[:4]), sec(*c[4:])) for c in stamps]
    vtt_ok = vtt.startswith("WEBVTT") and bool(cues) and all(b > a for a, b in cues) and all(
        cues[i][0] >= cues[i - 1][0] for i in range(1, len(cues)))
    words = len(re.sub(r".*-->.*|WEBVTT", "", vtt).split())
    duration = float(info["format"]["duration"])
    result = {
        "H.264-Video": video.get("codec_name") == "h264",
        "AAC-Audio": audio.get("codec_name") == "aac",
        "Full HD 1920×1080": (video.get("width"), video.get("height")) == (1920, 1080),
        "Vollständige Dekodierung ohne Fehler": decode.returncode == 0 and not decode.stderr.strip(),
        "Gültige VTT-Untertitel": vtt_ok,
        "Keine schwarzen Bilder (≥ 0,5 s)": "black_start" not in black.stderr,
    }
    return result, {"Dauer": duration, "Lautheit": float(lufs[-1]) if lufs else None,
                    "Wörter pro Minute": round(words / duration * 60), "Untertitelzeilen": len(cues)}


def scene_summary(mp4):
    path = mp4.with_suffix(".scenes.json")
    scenes = json.loads(path.read_text(encoding="utf-8"))
    roles, animations = [], []
    for s in scenes:
        meta = s.get("sourceMetadata") or {}
        if s["kind"] == "animation":
            animations.append(meta.get("animationRoles", ""))
            continue
        for span in s.get("roleSpans", []):
            name = " ".join(str(span[2]).split())
            if name and name != "Anmeldung / Rollenwechsel" and (not roles or roles[-1] != name):
                roles.append(name)
    return roles, animations, scenes


def mmss(seconds):
    return f"{int(seconds) // 60}:{int(seconds) % 60:02d}"


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--candidates", type=Path, required=True)
    p.add_argument("--review", type=Path, required=True)
    p.add_argument("--themes-run", required=True)
    p.add_argument("--meldewege-run", required=True)
    p.add_argument("--commit", required=True)
    p.add_argument("--zip-out", type=Path, required=True)
    p.add_argument("--only", nargs="*", default=None,
                   help="nur diese Videos austauschen; alle anderen bleiben unverändert im Repository")
    a = p.parse_args()
    release_path = DOCS / "release.json"
    release = json.loads(release_path.read_text(encoding="utf-8")) if release_path.exists() else {}
    catalog = json.loads((DOCS / "katalog.json").read_text(encoding="utf-8"))
    review = json.loads(a.review.read_text(encoding="utf-8"))
    found = {f.stem: f for f in a.candidates.rglob("*.mp4")}
    REPORTS.mkdir(parents=True, exist_ok=True)
    groups = {"themen": (VIDEOS, a.themes_run), "meldewege": (VIDEOS / "meldewege", a.meldewege_run)}
    rows = {"themen": [], "meldewege": []}
    for group in ("themen", "meldewege"):
        entries = catalog[group]
        target, run_id = groups[group]
        for e in entries:
            name = e["datei"]
            if a.only is not None and name not in a.only:
                kept = target / (name + ".mp4")
                if not kept.exists() or name not in release:
                    raise SystemExit(f"Unverändertes Video ohne Herkunftsnachweis: {name}")
                if not kept.with_suffix(".jpg").exists():
                    make_poster(kept)
                rows[group].append((e, float(probe(kept)["format"]["duration"]), name, target.relative_to(DOCS)))
                continue
            src = found.get(name)
            if not src:
                raise SystemExit(f"Kandidat fehlt: {name}")
            r = review.get(name)
            if not r or r.get("status") != "freigegeben":
                raise SystemExit(f"Nicht freigegeben: {name}")
            result, values = checks(src)
            if not all(result.values()):
                raise SystemExit(f"Technische Prüfung fehlgeschlagen: {name}: {result}")
            roles, animations, scenes = scene_summary(src)
            for ext in (".mp4", ".vtt"):
                shutil.copyfile(src.with_suffix(ext), target / (name + ext))
            # Nachkontrolle: im Repository liegt wirklich der geprüfte Kandidat (Auftrag 2.6/3).
            copied = target / (name + ".mp4")
            if sha(copied) != sha(src) or abs(float(probe(copied)["format"]["duration"]) - values["Dauer"]) > 0.01:
                raise SystemExit(f"Übernommene Datei weicht vom Kandidaten ab: {name}")
            # Vorschaubild für den Demomodus aus der ersten Bedienszene (kein weißes Bild).
            poster = make_poster(src, target / (name + ".jpg"))
            rel = target.relative_to(DOCS)
            report = [f"# Prüfbericht – {e['titel']}", "",
                      f"* Datei: `{rel}/{name}.mp4` (Untertitel `{name}.vtt`)",
                      f"* SHA256: `{sha(src)}`",
                      f"* Produktion: Commit `{a.commit}`, Lauf [{run_id}](https://github.com/IVOBLA/EINFO/actions/runs/{run_id})",
                      f"* Laufzeit: {mmss(values['Dauer'])} · Lautheit {values['Lautheit']} LUFS · {values['Wörter pro Minute']} Wörter/min · {values['Untertitelzeilen']} Untertitelzeilen",
                      f"* Zuständigkeit: {e['zustaendig']}", f"* Quelle der Zuständigkeit: {e.get('zustaendigkeit_quelle', 'nicht angegeben')}",
                      f"* Lernziel: {e['lernziel']}", f"* Vorschaubild: `{name}.jpg` bei {poster['zeit']} s", "",
                      "## Technische Prüfung (automatisch)", ""]
            report += [f"- [x] {k}" for k in result]
            report += ["", "## Rollen und Animationen (Szenenprotokoll)", "",
                       "* Angemeldete Rollen in Reihenfolge: " + " → ".join(roles),
                       "* Personenanimationen: " + ("; ".join(animations) if animations else "keine"),
                       f"* Szenen: {len(scenes)}", "",
                       "## Fachliche Prüfung", "", r["fachlich"], "",
                       "## Audiovisuelle Prüfung", "", r["audiovisuell"], "",
                       f"**Status: {r['status']}** ({r.get('pruefer', 'Sichtprüfung anhand Standbildern, Szenenprotokoll und Audioanalyse')})", ""]
            (REPORTS / f"{name}.md").write_text("\n".join(report), encoding="utf-8")
            release[name] = {"commit": a.commit, "run": run_id, "sha256": sha(src)}
            rows[group].append((e, values["Dauer"], name, rel))
    for group, (target, run_id) in groups.items():
        sums = "".join(f"{sha(f)}  {f.name}\n" for f in sorted(target.glob("*.mp4")) + sorted(target.glob("*.vtt")) + sorted(target.glob("*.jpg")))
        (target / "SHA256SUMS").write_text(sums, encoding="utf-8")
    def table(group):
        out = ["| Nr. | Titel | Zuständigkeit | Lernziel | Laufzeit | Datei | Prüfbericht |", "|---|---|---|---|---:|---|---|"]
        for i, (e, dur, name, rel) in enumerate(rows[group], 1):
            sub = "" if group == "themen" else "meldewege/"
            # Nr. aus der Katalogreihenfolge: Meldewege tragen sprechende Namen ohne Nummer.
            out.append(f"| {i:02d} | {e['titel']} | {e['zustaendig']} | {e['lernziel']} | {mmss(dur)} | "
                       f"[{name}.mp4]({sub}{name}.mp4) · [VTT]({sub}{name}.vtt) | [Bericht](../pruefberichte/{name}.md) |")
        return out
    release_path.write_text(json.dumps(release, ensure_ascii=False, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    commits = sorted({v["commit"] for v in release.values()})
    readme = ["# ESAS-Hilfevideos – 16 Themen und 7 Meldewege", "",
              f"Geprüfte Fassung (Produktionen {', '.join('`'+c+'`' for c in commits)}; Commit und Lauf je Video im Prüfbericht "
              "und in `../release.json`). Full HD, H.264/AAC, separate VTT-Untertitel, Prüfsummen in `SHA256SUMS`. Nur fiktive Übungsdaten.", "",
              "## Themenvideos", ""] + table("themen") + ["", "## Meldewegvideos", ""] + table("meldewege") + [
              "", "Neuerstellung: Workflows `einfo-video-hilfe.yml` und `einfo-meldewege-aufnahmen.yml`, Übernahme mit "
              "`e2e/video-hilfe/publish_release.py`.", ""]
    (VIDEOS / "README.md").write_text("\n".join(readme), encoding="utf-8")
    (VIDEOS / "meldewege" / "README.md").write_text("\n".join(["# Meldewegvideos", "", "Übersicht und Prüfberichte: [../README.md](../README.md)", ""] + [
        l.replace("](meldewege/", "](").replace("](../pruefberichte/", "](../../pruefberichte/") for l in table("meldewege")]) + "\n", encoding="utf-8")
    a.zip_out.mkdir(parents=True, exist_ok=True)
    packs = {"ESAS_Hilfevideos_Themen.zip": ["themen"], "ESAS_Hilfevideos_Meldewege.zip": ["meldewege"],
             "ESAS_Hilfevideos_Gesamt.zip": ["themen", "meldewege"]}
    for zname, gs in packs.items():
        with zipfile.ZipFile(a.zip_out / zname, "w", zipfile.ZIP_STORED) as z:
            z.write(VIDEOS / "README.md", "README.md")
            for g in gs:
                for e, _d, name, rel in rows[g]:
                    folder = "Themen" if g == "themen" else "Meldewege"
                    for ext in (".mp4", ".vtt"):
                        z.write(DOCS / rel / (name + ext), f"{folder}/{name}{ext}")
                    z.write(REPORTS / f"{name}.md", f"{folder}/Pruefberichte/{name}.md")
        with zipfile.ZipFile(a.zip_out / zname) as z:
            if z.testzip() is not None:
                raise SystemExit(f"ZIP defekt: {zname}")
    print(json.dumps({g: len(r) for g, r in rows.items()}))


if __name__ == "__main__":
    main()
