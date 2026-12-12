#!/usr/bin/env python3
"""Vorschaubilder (Poster) für das Auswahlfenster im Demomodus.

Bisher zeigte der Client das Bild bei 3 s (`#t=3`). Dort steht entweder die
Anfangsanimation oder eine fast leere, weiße Ansicht (leere Meldeübersicht,
leeres Formular), daher die „weißen“ Karten. Hier wird stattdessen aus der
ersten Bedienszene nach der Anfangsanimation das Bild mit dem meisten Inhalt
gewählt und als <name>.jpg neben das Video gelegt (640×360). Der Server liefert
es als `poster` aus.

Auswahl: Kandidaten alle 1,5 s im Bereich [Szenenbeginn + 1,5 s, + 15 s];
Bewertung = Kantenanteil im UI-Bereich; ein Bild gilt als „leer“, wenn mehr als
92 % des UI-Bereichs nahezu weiß sind, und wird verworfen.

Aufruf: python3 make_posters.py <video.mp4|ordner> …
"""
import json
import subprocess
import sys
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageFilter, ImageStat

UI_CROP = "crop=1728:972:96:0"
WHITE_LIMIT = 0.92


def grab(mp4, t, width=320):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", str(mp4), "-frames:v", "1",
                          "-vf", f"{UI_CROP},scale={width}:-2", "-f", "image2pipe", "-vcodec", "png", "-"],
                         capture_output=True).stdout
    return Image.open(BytesIO(raw)).convert("RGB") if raw else None


def white_share(img):
    g = img.convert("L")
    hist = g.histogram()
    return sum(hist[240:]) / max(1, sum(hist))


def score(img):
    if img is None or white_share(img) > WHITE_LIMIT:
        return -1.0
    return ImageStat.Stat(img.convert("L").filter(ImageFilter.FIND_EDGES)).mean[0]


def duration(mp4):
    return float(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                                          "-of", "csv=p=0", str(mp4)]))


def first_scene_start(mp4):
    """Beginn der ersten Bedienszene laut Szenenprotokoll; ohne Protokoll 0."""
    scenes = mp4.with_suffix(".scenes.json")
    if scenes.exists():
        for s in json.loads(scenes.read_text(encoding="utf-8")):
            if s.get("kind") == "original":
                return float(s["start"])
    return 0.0


def best_time(mp4):
    start, end = first_scene_start(mp4), duration(mp4)
    times = [start + 1.5 + 1.5 * i for i in range(10)]
    times = [t for t in times if t < end - 0.5] or [min(end / 3, start + 1.5)]
    scored = [(score(grab(mp4, t)), t) for t in times]
    best = max(scored)
    if best[0] < 0:  # alles leer: weiter hinten im Film suchen
        later = [(score(grab(mp4, t)), t) for t in [end * f for f in (0.3, 0.45, 0.6, 0.75)]]
        best = max(later + [best])
    return best[1], best[0]


def make_poster(mp4, target=None):
    mp4 = Path(mp4)
    target = Path(target) if target else mp4.with_suffix(".jpg")
    t, s = best_time(mp4)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", f"{t:.2f}", "-i", str(mp4), "-frames:v", "1",
                    "-vf", f"{UI_CROP},scale=640:360", "-q:v", "3", str(target)], check=True)
    return {"video": mp4.stem, "zeit": round(t, 2), "inhalt": round(s, 2), "datei": target.name}


def main():
    files = []
    for arg in sys.argv[1:]:
        p = Path(arg)
        files += sorted(p.glob("*.mp4")) if p.is_dir() else [p]
    for f in files:
        print(json.dumps(make_poster(f), ensure_ascii=False))


if __name__ == "__main__":
    main()
