"""Render timestamped original ESAS screenshots into reviewable working films."""
import argparse
import json
import pathlib
import subprocess
import tempfile
import wave

from render import probe, run

WPM = 105
READ_PAUSE_MS = 4000
GEOMETRY = "scale=1728:972,pad=1920:1080:96:0:color=0x10243a,setsar=1"


def timestamp(ms):
    ms = round(ms)
    return f"{ms//3600000:02}:{ms//60000%60:02}:{ms//1000%60:02}.{ms%1000:03}"


def frame_durations(times, duration):
    if not times or any(a > b for a, b in zip(times, times[1:])):
        raise ValueError("Non-monotonic or missing frame timestamps")
    if times[0] < 0 or duration < times[-1]:
        raise ValueError("Invalid frame interval")
    # The first image also covers the interval before the first CDP event.
    boundaries = [0, *times[1:], duration]
    return [b-a for a,b in zip(boundaries,boundaries[1:])]


def captions(text, start, end):
    groups = []
    for word in text.split():
        if not groups or len(groups[-1] + " " + word) > 76:
            groups.append(word)
        else:
            groups[-1] += " " + word
    total = sum(map(len, groups))
    offset = 0
    for group in groups:
        a = start + (end-start)*offset/total
        offset += len(group)
        b = start + (end-start)*offset/total
        yield f"{timestamp(a)} --> {timestamp(b)}\n{group}\n"


def render_manifest(manifest, dest):
    cues = json.loads(manifest.read_text())
    if not cues:
        raise ValueError("Empty manifest")
    dest.mkdir(parents=True, exist_ok=True)
    name = manifest.parent.name
    with tempfile.TemporaryDirectory() as tmp:
        temp = pathlib.Path(tmp)
        segments = []
        subtitles = ["WEBVTT\n"]
        audit = []
        elapsed = 0
        for i, cue in enumerate(cues):
            frames = sorted((manifest.parent / f"{i:02}").glob("*.jpg"))
            if len(frames) != cue["frames"] or len(frames) != len(cue["frameTimes"]):
                raise ValueError(f"{name}: frame count mismatch in scene {i}")
            if cue["viewport"] != {"width":1920,"height":1080}:
                raise ValueError("Unexpected capture geometry")
            audio = temp / f"{i}.wav"
            run("espeak-ng","-v","de","-s",str(WPM),"-w",str(audio),cue["speech"])
            with wave.open(str(audio)) as wav:
                spoken = round(1000 * wav.getnframes()/wav.getframerate())
            duration = max(cue["durationMs"], spoken + READ_PAUSE_MS, cue["frameTimes"][-1] + READ_PAUSE_MS)
            lengths = frame_durations(cue["frameTimes"], duration)
            listing = temp / f"{i}.ffconcat"
            # Paths originate from numbered local files, not user-provided manifest paths.
            # Quote apostrophes for ffconcat.
            lines = ["ffconcat version 1.0"]
            for frame, length in zip(frames, lengths):
                if not length:
                    continue
                escaped = str(frame.resolve()).replace("'", "'\\''")
                lines += [f"file '{escaped}'", f"duration {length/1000:.3f}"]
            escaped = str(frames[-1].resolve()).replace("'", "'\\''")
            lines.append(f"file '{escaped}'")
            listing.write_text("\n".join(lines)+"\n")
            segment = temp / f"{i}.mp4"
            run("ffmpeg","-v","error","-y","-f","concat","-safe","0","-i",str(listing),
                "-i",str(audio),"-vf",GEOMETRY+",fps=25","-c:v","libx264","-preset","fast",
                "-crf","23","-pix_fmt","yuv420p","-c:a","aac","-ar","48000","-ac","1",
                "-af","apad","-t",str(duration/1000),str(segment))
            segments.append(segment)
            subtitles.extend(captions(cue["speech"],elapsed,elapsed+spoken))
            audit.append({"startMs":elapsed,"endMs":elapsed+duration,"speech":cue["speech"],
                          "role":cue.get("role"),"startUrl":cue.get("startUrl"),"endUrl":cue.get("endUrl"),"after":cue.get("after"),
                          "sourceFrames":len(frames),"sourceDurationMs":cue["durationMs"],"captureActionEndMs":cue["frameTimes"][-1]})
            elapsed += duration
        concat = temp / "parts.txt"
        concat.write_text("".join(f"file '{segment}'\n" for segment in segments))
        out = dest / (name+".mp4")
        # No embedded captions: external VTT is optional and cannot obscure the
        # default playback. Final production may burn captions into the lower band.
        run("ffmpeg","-v","error","-y","-f","concat","-safe","0","-i",str(concat),
            "-c","copy","-movflags","+faststart",str(out))
        streams = probe(out)["streams"]
        video = next(s for s in streams if s["codec_type"] == "video")
        assert (video["width"], video["height"]) == (1920,1080)
        assert any(s["codec_type"] == "audio" for s in streams)
        (dest / (name+".vtt")).write_text("\n".join(subtitles))
        (dest / (name+".scenes.json")).write_text(json.dumps(audit,ensure_ascii=False,indent=2))
        print(f"{name}: {elapsed/1000:.1f}s, {len(audit)} scenes",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source",type=pathlib.Path)
    parser.add_argument("dest",type=pathlib.Path)
    args = parser.parse_args()
    manifests = list(args.source.rglob("cues.json"))
    if not manifests:
        raise SystemExit("No successful recordings")
    for manifest in manifests:
        render_manifest(manifest,args.dest)
