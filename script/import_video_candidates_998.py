"""Import only the pinned successful production runs into PR 998."""
import hashlib
import json
import re
import shutil
import subprocess
from pathlib import Path

root = Path("docs/video-hilfe/videos")
durations = {}
for group, expected, target, run in (
    ("themen", 15, root, 48499349374),
    ("meldewege", 7, root / "meldewege", 48499349379),
):
    files = sorted(Path("incoming", group).rglob("*.mp4"))
    assert len(files) == expected
    assert len({p.name for p in files}) == expected
    assert {p.name for p in files} == {p.name for p in target.glob("*.mp4")}
    sums = []
    for p in files:
        result = next(r for r in json.loads((p.parent / "candidate-report.json").read_text()) if r["name"] == p.name)
        assert hashlib.sha256(p.read_bytes()).hexdigest() == result["sha256"]
        probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_format", "-show_streams", "-of", "json", str(p)]))
        video = next(s for s in probe["streams"] if s["codec_type"] == "video")
        assert (video["width"], video["height"]) == (1920, 1080)
        assert any(s["codec_type"] == "audio" for s in probe["streams"])
        assert abs(float(probe["format"]["duration"]) - result["duration"]) < .01
        subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-threads", "2", "-i", str(p), "-f", "null", "-"], check=True)
        for ext in (".mp4", ".vtt"):
            src = p.with_suffix(ext)
            shutil.copy2(src, target / src.name)
            sums.append(f"{hashlib.sha256(src.read_bytes()).hexdigest()}  {src.name}")
        seconds = round(result["duration"])
        durations[p.name] = f"{seconds // 60}:{seconds % 60:02}"
    (target / "SHA256SUMS").write_text("\n".join(sorted(sums)) + "\n")
    readme = target / "README.md"
    old = readme.read_text()
    rows = []
    for line in old.splitlines():
        if line.startswith("|") and (m := re.search(r"\(([^()]+\.mp4)\)", line)):
            name = m.group(1)
            line = re.sub(r"\|\s*\d+:\d\d\s*\|", f"| {durations[name]} |", line)
            line = re.sub(r"\[\d+\]\(https://github.com/IVOBLA/EINFO/actions/runs/\d+\)", f"[{run}](https://github.com/IVOBLA/EINFO/actions/runs/{run})", line)
        rows.append(line)
    title = rows[0]
    table = "\n".join(line for line in rows if line.startswith("|"))
    readme.write_text(title + "\n\n**Aktuelle neuronale Prüfkandidaten (f9c51dc), technisch geprüft; vollständige audiovisuelle Freigabe offen.**\n\n"
      + "Full HD, echte ESAS-Aufnahmen, separate VTT-Dateien und SHA256SUMS. Keine Anwendungsintegration.\n\n"
      + table + f"\n\n[Produktionslauf {run}](https://github.com/IVOBLA/EINFO/actions/runs/{run}).\n")
    if group == "themen":
        with readme.open("a") as f:
            f.write("\n[Sieben Meldewegfilme](meldewege/README.md)\n")

overview = root.parent / "README.md"
text = overview.read_text()
text = re.sub(r"(\[MP4\]\(videos/([^()]+\.mp4)\) · )\d+:\d\d", lambda m: m[1]+durations[m[2]], text)
text = text.replace("Die verlinkten MP4-Dateien sind die bisherigen Vorversionen.", "Die verlinkten MP4-Dateien sind die aktuellen technisch geprüften neuronalen Prüfkandidaten aus dem Produktionsstand f9c51dc; die vollständige audiovisuelle Freigabe bleibt offen.")
text = text.replace("Die bisherigen MP4/VTT bleiben bis zur tatsächlichen Neuaufnahme und fachlichen Abnahme erhalten. Die überarbeiteten Aufnahme- und Render-Skripte sind keine Behauptung, dass die 22 fertigen Filme bereits neu erstellt wurden.", "Die 22 neuen MP4/VTT wurden als technisch geprüfte Prüfkandidaten übernommen. Eine vollständige audiovisuelle Abnahme ist noch offen.")
overview.write_text(text)
