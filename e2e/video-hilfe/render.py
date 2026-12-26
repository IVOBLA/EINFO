"""Combine screen recordings, German narration and WebVTT into local MP4s."""
import argparse
import json
import pathlib
import subprocess
import wave

CHAPTERS = (
    "01-anmeldung", "02-einsatzstellen", "03-abschnitte", "04-kraefte",
    "05-meldestelle", "06-scan", "07-sprache", "08-aufgaben", "09-lagekarte",
    "10-wetter-pegel", "11-protokolle", "12-postfach", "13-dateiablage",
    "14-kontakte", "15-stabsuebung", "16-stabsuebung-ohne-computer",
)

def run(*args):
    subprocess.run(args, check=True)

def probe(path):
    return json.loads(subprocess.check_output(
        ["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(path)]
    ))

def render(source, dest, chapter):
    source_dir = source.parent
    cues = json.loads(source.with_suffix(".json").read_text())
    duration = float(probe(source)["format"]["duration"])
    if not cues or duration <= 0:
        raise ValueError(f"{chapter}: keine Aufnahme/Cues")
    video_source = next(s for s in probe(source)["streams"] if s["codec_type"] == "video")
    if (video_source["width"], video_source["height"]) != (1920, 1080):
        raise ValueError(f"{chapter}: Aufnahme muss unverändert Full HD sein")
    narration = source_dir / "narration.wav"
    with wave.open(str(narration), "wb") as target:
        target.setnchannels(1)
        target.setsampwidth(2)
        target.setframerate(22050)
        samples = 0
        for cue in cues:
            with wave.open(str(source_dir / cue["wav"]), "rb") as part:
                if (part.getnchannels(), part.getsampwidth(), part.getframerate()) != (1, 2, 22050):
                    raise ValueError("Unerwartetes Audioformat")
                offset = round(cue["start"] * 22050 / 1000)
                if offset < samples:
                    raise ValueError("Überlappende Sprecherabschnitte")
                target.writeframes(b"\0\0" * (offset - samples))
                target.writeframes(part.readframes(part.getnframes()))
                samples = offset + part.getnframes()
        target.writeframes(b"\0\0" * max(0, round(duration * 22050) - samples))
    out = dest / (chapter + ".mp4")
    vtt = source.with_suffix(".vtt")
    run("ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(source),
        "-i", str(narration), "-i", str(vtt), "-map", "0:v:0", "-map", "1:a:0", "-map", "2:s:0",
        "-vf", "scale=1728:972,pad=1920:1080:96:0:color=0x10243a,setsar=1",
        "-c:v", "libx264", "-preset", "fast", "-crf", "24", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "80k", "-af", "apad", "-c:s", "mov_text",
        "-disposition:s:0", "0", "-metadata:s:a:0", "language=deu", "-metadata:s:s:0", "language=deu",
        "-movflags", "+faststart", "-t", str(duration), str(out))
    streams = probe(out)["streams"]
    video = next(s for s in streams if s["codec_type"] == "video")
    assert (video["width"], video["height"]) == (1920, 1080), chapter
    assert any(s["codec_type"] == "audio" for s in streams), chapter
    assert any(s["codec_type"] == "subtitle" for s in streams), chapter
    (dest / (chapter + ".vtt")).write_bytes(vtt.read_bytes())
    audit = [{k: c.get(k) for k in ("captureStart", "actionEnd", "start", "end", "sceneEnd", "text", "startUrl", "endUrl", "startRole", "endRole", "roleEvents", "after")} for c in cues]
    (dest / (chapter + ".scenes.json")).write_text(json.dumps(audit, ensure_ascii=False, indent=2))
    print(f"{chapter}: {duration:.1f} Sekunden mit deutscher Tonspur und Untertiteln", flush=True)

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("dest", type=pathlib.Path)
    parser.add_argument("--partial", action="store_true", help="Nur erfolgreiche Aufnahmen zur internen Prüfung")
    args = parser.parse_args()
    args.dest.mkdir(parents=True, exist_ok=True)
    missing = []
    for chapter in CHAPTERS:
        files = list(args.source.rglob(chapter + ".webm"))
        if len(files) != 1:
            missing.append(chapter)
            continue
        render(files[0], args.dest, chapter)
    if missing:
        print("Nicht aufgenommen: " + ", ".join(missing), flush=True)
        if not args.partial:
            raise SystemExit(1)
