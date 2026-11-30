// client/src/components/AudioFileImport.jsx
//
// Audiodatei -> Text zum Übernehmen. Zwei Teile, damit die Textarea den Button in der Werkzeugleiste
// und das Ergebnis unter dem Feld platzieren kann:
//   <AudioFileButton job={...} />   Button "Audiodatei"
//   <AudioFilePanel job={...} onInsert={fn} />   Status / Ergebnis (bearbeitbar) mit "Übernehmen"
import React, { useRef, useState } from "react";

const ACCEPT = "audio/*,.wav,.mp3,.m4a,.aac,.ogg,.oga,.opus,.flac,.wma,.amr,.3gp,.mp4,.webm,.mka,.caf";
const AUDIO_EXT = /\.(wav|mp3|m4a|aac|ogg|oga|opus|flac|wma|amr|3gp|mp4|webm|mka|caf)$/i;

/** Ist die Datei (z. B. per Drag & Drop) eine Audiodatei? Der Server prüft zusätzlich selbst. */
export function isAudioFile(file) {
  return !!file && ((file.type || "").startsWith("audio/") || AUDIO_EXT.test(file.name || ""));
}

/** Zieht der Benutzer Dateien (nicht Text) über das Feld? */
export function dragHasFiles(e) {
  return Array.from(e.dataTransfer?.types || []).includes("Files");
}

export function AudioFileButton({ audio, disabled = false }) {
  const input = useRef(null);
  return (
    <>
      <input
        ref={input} type="file" accept={ACCEPT} hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) audio.start(f); }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={audio.busy || disabled}
        title={disabled ? "Whisper-Dienst läuft derzeit nicht" : "Audiodatei (Funk-Mitschnitt, Sprachmemo) in Text umwandeln – oder Datei auf das Feld ziehen"}
        className="flex items-center gap-1 rounded border border-gray-300 bg-white px-2 py-0.5 text-xs text-gray-700 hover:bg-gray-100 disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true"><path d="M12 3 7 8h3v6h4V8h3l-5-5zM5 18v3h14v-3H5z" /></svg>
        Audiodatei
      </button>
    </>
  );
}

const fmtSec = (s) => (s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")} min` : `${Math.round(s)} s`);

export function AudioFilePanel({ audio, onInsert }) {
  const { job, uploading, error } = audio;
  const [text, setText] = useState("");
  const [shownFor, setShownFor] = useState(null);
  // Ergebnis einmal je Auftrag in das bearbeitbare Feld übernehmen
  if (job?.status === "done" && shownFor !== job.id) { setShownFor(job.id); setText(job.text || ""); }

  if (!uploading && !job && !error) return null;

  const progress = job?.status === "transcribing" && job.progress?.total
    ? ` – Abschnitt ${Math.min(job.progress.done + 1, job.progress.total)} von ${job.progress.total}` : "";
  const label = uploading ? "Datei wird hochgeladen …"
    : job?.status === "queued" ? "In Warteschlange …"
    : job?.status === "converting" ? "Datei wird umgewandelt …"
    : job?.status === "transcribing" ? `Text wird erkannt${progress}`
    : "";

  return (
    <div className="mt-2 rounded border border-gray-300 bg-gray-50 p-2 text-sm" role="status">
      {error && (
        <div className="text-red-700">{error} <button type="button" className="underline" onClick={audio.clearError}>ok</button></div>
      )}
      {(uploading || (job && job.status !== "done" && job.status !== "error")) && (
        <div className="flex items-center gap-3">
          <span className="animate-pulse">{job?.name ? `${job.name}: ` : ""}{label}</span>
          {!uploading && <button type="button" className="rounded border px-2 py-0.5 text-xs" onClick={audio.discard}>Abbrechen</button>}
        </div>
      )}
      {job?.status === "error" && (
        <div className="text-red-700">{job.name}: {job.error} <button type="button" className="underline" onClick={audio.discard}>ok</button></div>
      )}
      {job?.status === "done" && (
        <div className="grid gap-2">
          <div className="text-xs text-gray-600">
            Ergebnis aus „{job.name}“{job.seconds ? ` (${fmtSec(job.seconds)})` : ""} – bitte prüfen, bei Bedarf bearbeiten:
          </div>
          <textarea
            className="w-full rounded border px-2 py-1 text-[14px] leading-relaxed" rows={Math.min(14, Math.max(4, Math.ceil(text.length / 90)))}
            value={text} onChange={(e) => setText(e.target.value)}
          />
          <div className="flex gap-2">
            <button type="button" className="rounded border border-blue-600 bg-blue-600 px-3 py-1 text-white disabled:opacity-50"
              disabled={!text.trim()} onClick={() => { onInsert(text.trim()); audio.discard(); }}>
              In Protokoll übernehmen
            </button>
            <button type="button" className="rounded border px-3 py-1" onClick={audio.discard}>Verwerfen</button>
          </div>
          {!text.trim() && <div className="text-xs text-amber-800">Es wurde keine Sprache erkannt.</div>}
        </div>
      )}
    </div>
  );
}
