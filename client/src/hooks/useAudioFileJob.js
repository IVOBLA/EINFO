// client/src/hooks/useAudioFileJob.js
//
// Audiodatei (Funk-Mitschnitt, Sprachmemo) hochladen und per Whisper in Text umwandeln lassen.
// Der Server arbeitet im Hintergrund; hier wird der Status abgefragt, bis der Text vorliegt.

import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 2000;

export default function useAudioFileJob({ maxMB = 50, enabled = true } = {}) {
  const [job, setJob] = useState(null);       // { id, name, status, progress, text, error }
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const timer = useRef(null);
  const alive = useRef(true);
  const idRef = useRef(null);

  const stopPolling = () => { clearTimeout(timer.current); timer.current = null; };

  const poll = useCallback((id) => {
    timer.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/speech/files/${id}`, { credentials: "include", cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!alive.current || idRef.current !== id) return;
        if (!res.ok || !data.ok) { setError(data.error || "Auftrag nicht mehr vorhanden"); setJob(null); idRef.current = null; return; }
        setJob(data.job);
        if (data.job.status === "done" || data.job.status === "error") return;
      } catch { /* kurzer Netzausfall: weiter versuchen */ }
      if (alive.current && idRef.current === id) poll(id);
    }, POLL_MS);
  }, []);

  const start = useCallback(async (file) => {
    setError((cur) => (cur.startsWith("Nur eine Datei") ? cur : ""));
    if (!file) return;
    if (file.size > maxMB * 1024 * 1024) { setError(`Datei zu groß (max. ${maxMB} MB)`); return; }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const res = await fetch("/api/speech/files", { method: "POST", credentials: "include", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        throw new Error(data.error || (res.status === 413 ? "Datei zu groß für den Server/Proxy (nginx client_max_body_size)" : `Fehler ${res.status}`));
      }
      idRef.current = data.job.id;
      setJob(data.job);
      poll(data.job.id);
    } catch (e) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  }, [maxMB, poll]);

  /** Abbrechen bzw. Ergebnis verwerfen (löscht den Auftrag am Server) */
  const discard = useCallback(() => {
    stopPolling();
    const id = idRef.current;
    idRef.current = null;
    setJob(null);
    if (id) fetch(`/api/speech/files/${id}`, { method: "DELETE", credentials: "include" }).catch(() => {});
  }, []);

  useEffect(() => () => { alive.current = false; stopPolling(); }, []);

  // Nach Seitenwechsel/Neuladen den laufenden oder fertigen Auftrag wieder aufnehmen (der Server arbeitet weiter)
  useEffect(() => {
    if (!enabled || idRef.current) return;
    let cancelled = false;
    fetch("/api/speech/files", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !alive.current || !d?.job || idRef.current) return;
        idRef.current = d.job.id;
        setJob(d.job);
        if (d.job.status !== "done" && d.job.status !== "error") poll(d.job.id);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enabled, poll]);

  const busy = uploading || (!!job && job.status !== "done" && job.status !== "error");
  return { job, uploading, busy, error, setError, clearError: () => setError(""), start, discard };
}
